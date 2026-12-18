/** Self-retrieval test on CC0 objects. Never upload customer images or use hash lookup for ranking. */
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createDb } from '../src/db/index.ts';
import { loadConfig } from '../src/config.ts';
import { safeFetch } from '../src/lib/safe-fetch.ts';
import { nearestProducts } from '../src/modules/catalog/service.ts';
import { VisionClient } from '../src/modules/vision/client.ts';

const cfg = loadConfig();
const { db } = createDb(cfg.DATABASE_URL, 1);
const vision = new VisionClient(cfg.VISION_SERVICE_URL, cfg.VISION_TIMEOUT_MS);
try {
  const rows = await db
    .selectFrom('product_embeddings as e')
    .innerJoin('catalog_products as p', 'p.id', 'e.product_id')
    .innerJoin('product_images as i', 'i.product_id', 'p.id')
    .select(['p.id', 'p.reference', 'i.url', 'e.image_sha256'])
    .where('p.retailer_id', '=', 'met_archive')
    .where('i.license', '=', 'licensed')
    .whereRef('i.url', '=', 'e.image_url')
    .orderBy('p.external_id')
    .execute();
  const n = Math.min(20, rows.length);
  assert(n > 0);
  let top1 = 0,
    top5 = 0;
  for (let i = 0; i < n; i++) {
    const row = rows[Math.floor((i * rows.length) / n)]!;
    assert(row.url.startsWith('https://images.metmuseum.org/'));
    const file = await safeFetch(row.url, {
      userAgent: cfg.LINK_IMPORT_USER_AGENT,
      timeoutMs: 12000,
      maxBytes: 8_000_000,
      respectRobots: false,
      accept: 'image/*',
      allowedContentTypes: /^image\//,
    });
    const sha = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
    assert.equal(sha(file.raw), row.image_sha256);
    const query = await sharp(file.raw).resize({ width: 400, withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
    assert.notEqual(sha(query), row.image_sha256);
    const { model, embedding } = await vision.embedImage(query, 'image/jpeg', { segment: true });
    const matches = await nearestProducts(db, embedding, 5, undefined, model);
    const rank = matches.filter((r) => r.cos >= 0.5).findIndex((r) => r.id === row.id) + 1;
    console.log(row.reference, rank || 'miss');
    if (rank === 1) top1++;
    if (rank > 0) top5++;
  }
  console.log({ pool: rows.length, n, top1, top5 });
} finally {
  await db.destroy();
}
