import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Config } from '../config.ts';
import { AppError } from './errors.ts';

export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  /** Deletes every object whose key starts with `prefix` (a user's folder when the account is deleted). */
  deletePrefix(prefix: string): Promise<void>;
  readonly kind: 'local' | 's3';
}

class LocalStorage implements Storage {
  readonly kind = 'local' as const;
  private readonly root: string;
  constructor(dir: string) {
    this.root = resolve(dir);
  }
  private path(key: string) {
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error('Clave de almacenamiento no válida');
    return p;
  }
  async put(key: string, body: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body, { mode: 0o600 });
  }
  async get(key: string) {
    try {
      return await readFile(this.path(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }
  async deletePrefix(prefix: string) {
    if (!prefix.endsWith('/')) throw new Error('El prefijo debe ser una carpeta');
    await rm(this.path(prefix.slice(0, -1)), { recursive: true, force: true });
  }
}

class S3Storage implements Storage {
  readonly kind = 's3' as const;
  private readonly client: S3Client;
  private readonly cfg: Config;
  private readonly r2: boolean;
  constructor(cfg: Config) {
    this.cfg = cfg;
    this.r2 = !!cfg.S3_ENDPOINT?.includes('.r2.cloudflarestorage.com');
    this.client = new S3Client({
      region: cfg.S3_REGION,
      ...(cfg.S3_ENDPOINT ? { endpoint: cfg.S3_ENDPOINT } : {}),
      forcePathStyle: cfg.S3_FORCE_PATH_STYLE,
      ...(cfg.S3_ACCESS_KEY_ID && cfg.S3_SECRET_ACCESS_KEY
        ? { credentials: { accessKeyId: cfg.S3_ACCESS_KEY_ID, secretAccessKey: cfg.S3_SECRET_ACCESS_KEY } }
        : {}),
    });
  }
  async put(key: string, body: Buffer, contentType: string) {
    await this.reserve(body.length);
    await this.client.send(
      // R2 encrypts every object at rest and has no SSE header to ask for it.
      new PutObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: key, Body: body, ContentType: contentType, ...(this.r2 ? {} : { ServerSideEncryption: 'AES256' as const }) }),
    );
  }
  /** Bytes in the bucket: counted at most once an hour (a few list calls), plus what was stored since. */
  private used: { bytes: number; at: number } | null = null;
  private async reserve(bytes: number): Promise<void> {
    const max = this.cfg.S3_MAX_BYTES;
    if (!max) return;
    if (!this.used || Date.now() - this.used.at > 3_600_000) this.used = { bytes: await this.bucketBytes(), at: Date.now() };
    if (this.used.bytes + bytes > max) {
      throw new AppError(507, 'storage_full', 'El almacenamiento de imágenes de DressIt está lleno este mes. Inténtalo más adelante.');
    }
    this.used.bytes += bytes;
  }
  private async bucketBytes(): Promise<number> {
    let total = 0;
    let token: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.cfg.S3_BUCKET, ContinuationToken: token, MaxKeys: 1000 }));
      for (const o of page.Contents ?? []) total += o.Size ?? 0;
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return total;
  }
  async get(key: string) {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: key }));
      return r.Body ? Buffer.from(await r.Body.transformToByteArray()) : null;
    } catch (e) {
      if ((e as { name?: string }).name === 'NoSuchKey') return null;
      throw e;
    }
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: key }));
  }
  async deletePrefix(prefix: string) {
    if (!prefix.endsWith('/')) throw new Error('El prefijo debe ser una carpeta');
    let token: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.cfg.S3_BUCKET, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }));
      const keys = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
      if (keys.length) await this.client.send(new DeleteObjectsCommand({ Bucket: this.cfg.S3_BUCKET, Delete: { Objects: keys, Quiet: true } }));
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }
}

export function createStorage(cfg: Config): Storage {
  return cfg.STORAGE_DRIVER === 's3' ? new S3Storage(cfg) : new LocalStorage(cfg.STORAGE_LOCAL_DIR);
}
