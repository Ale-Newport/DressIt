import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createStorage } from '../../src/lib/storage.ts';

/** S3_MAX_BYTES: past the cap no new object is stored (R2 bills storage above its free 10 GB). */
function storage(maxBytes: number, inBucket: number) {
  const cfg = loadConfig({ ...process.env, STORAGE_DRIVER: 's3', S3_BUCKET: 'b', S3_MAX_BYTES: String(maxBytes) });
  const s = createStorage(cfg);
  const sent: string[] = [];
  (s as unknown as { client: { send: (c: { constructor: { name: string } }) => Promise<unknown> } }).client = {
    send: async (c) => {
      sent.push(c.constructor.name);
      return c.constructor.name === 'ListObjectsV2Command' ? { Contents: [{ Size: inBucket }], IsTruncated: false } : {};
    },
  };
  return { s, sent };
}

describe('image storage cap', () => {
  it('stores while under the cap, counting what it stored, then refuses with 507', async () => {
    const { s, sent } = storage(1000, 900);
    await s.put('a', Buffer.alloc(60), 'image/jpeg');
    await expect(s.put('b', Buffer.alloc(60), 'image/jpeg')).rejects.toMatchObject({ statusCode: 507, code: 'storage_full' });
    expect(sent).toEqual(['ListObjectsV2Command', 'PutObjectCommand']); // the bucket is counted once, not per image
  });
  it('has no cap when S3_MAX_BYTES is 0', async () => {
    const { s, sent } = storage(0, 10 ** 12);
    await s.put('a', Buffer.alloc(60), 'image/jpeg');
    expect(sent).toEqual(['PutObjectCommand']);
  });
});
