/**
 * Copies the API's local image folder to the R2 bucket with the same keys (docs/cloud.md, "Migración"),
 * and proves the copy: every object's size and MD5 (R2's ETag for a single-part upload) must equal the
 * local file's.
 *
 *   STORAGE_DIR=services/api/storage S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com S3_BUCKET=dressit-images \
 *   S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… node scripts/cloud-migrate-storage.ts            # dry run
 *   … node scripts/cloud-migrate-storage.ts --apply                                              # copy + verify
 *   … node scripts/cloud-migrate-storage.ts --verify                                             # verify only
 *
 * Safe to run again: an object already there with the same content is not sent twice. Uploads carry
 * Content-MD5, so R2 rejects a body damaged on the way.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--verify') ? 'verify' : 'dry-run';
const dir = process.env.STORAGE_DIR ?? join(import.meta.dirname, '..', 'storage');
const bucket = process.env.S3_BUCKET;
const endpoint = process.env.S3_ENDPOINT;
if (!bucket || !endpoint || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) {
  console.error('Faltan S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID y S3_SECRET_ACCESS_KEY');
  process.exit(1);
}
const s3 = new S3Client({
  region: process.env.S3_REGION ?? 'auto',
  endpoint,
  forcePathStyle: true,
  // The SDK would add its own CRC32 next to Content-MD5, and R2 accepts only one checksum per upload.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY },
});

const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', json: 'application/json' };
const typeOf = (key: string) => TYPES[key.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

async function* files(root: string): AsyncGenerator<string> {
  for (const e of await readdir(root, { withFileTypes: true })) {
    const p = join(root, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (e.isFile() && e.name !== '.DS_Store') yield p;
  }
}

async function remote(key: string): Promise<{ size: number; etag: string } | null> {
  try {
    const h = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { size: h.ContentLength ?? -1, etag: (h.ETag ?? '').replaceAll('"', '') };
  } catch (e) {
    if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

const counts = { total: 0, bytes: 0, same: 0, copied: 0, missing: 0, different: 0, errors: 0 };
async function one(path: string) {
  const key = relative(dir, path).split(sep).join('/');
  const body = await readFile(path);
  const md5 = createHash('md5').update(body).digest();
  counts.total++;
  counts.bytes += body.length;
  try {
    const there = await remote(key);
    if (there && there.size === body.length && there.etag === md5.toString('hex')) return void counts.same++;
    if (mode !== 'apply') return void (there ? counts.different++ : counts.missing++);
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: typeOf(key), ContentMD5: md5.toString('base64') }));
    const after = await remote(key);
    if (!after || after.size !== body.length || after.etag !== md5.toString('hex')) throw new Error('verificación fallida');
    counts.copied++;
  } catch (e) {
    counts.errors++;
    console.error(key, (e as Error).message);
  }
}

// A few uploads at a time.
const queue: Promise<void>[] = [];
for await (const f of files(dir)) {
  queue.push(one(f));
  if (queue.length >= 8) await Promise.all(queue.splice(0));
}
await Promise.all(queue);
console.log(`${mode}: ${counts.total} archivos (${(counts.bytes / 2 ** 30).toFixed(2)} GiB) en ${dir} → ${bucket}`, counts);
const incomplete = counts.errors + (mode === 'apply' ? 0 : counts.missing + counts.different);
if (mode !== 'dry-run' && incomplete) process.exit(1);
