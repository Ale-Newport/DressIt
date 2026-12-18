import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { toVectorLiteral, type Database } from '../../db/index.ts';
import type { VisionClient } from '../vision/client.ts';
import { safeFetch } from '../../lib/safe-fetch.ts';

export async function indexVectors(db: Database, vision: VisionClient, userAgent: string, maxTexts = 128, maxImages = 10) {
  const { rows } = await sql<{ key: string; caption: string }>`
    select distinct on (semantic_key) semantic_key as key,
      left(coalesce(brand,'') || ' ' || title || ' ' || coalesce(color_name,'') || ' ' || coalesce(composition,''),290) as caption
    from catalog_products p where (is_active or archive_until>now())
      and not exists(select 1 from catalog_semantics s where s.key=p.semantic_key)
    order by semantic_key limit ${maxTexts}`.execute(db);
  for (let i = 0; i < rows.length; i += 32) {
    const batch = rows.slice(i, i + 32);
    const { model, embeddings } = await vision.embedText(batch.map((r) => r.caption));
    await sql`insert into catalog_semantics(key,model,embedding) values
      ${sql.join(batch.map(({ key }, j) => sql`(${key},${model},${toVectorLiteral(embeddings[j]!)}::vector)`))}
      on conflict do nothing`.execute(db);
  }
  const pending = await sql<{ url: string }>`
    select distinct pi.url from product_images pi join catalog_products p on pi.product_id=p.id
    where (p.is_active or p.archive_until>now()) and pi.license='licensed' and pi.position=0
      and not exists(select 1 from product_embeddings where product_id=p.id and image_url=pi.url)
    order by pi.url limit ${maxImages}`.execute(db);
  let images = 0;
  for (const { url } of pending.rows) {
    try {
      const file = await safeFetch(url, { userAgent, timeoutMs: 12000, maxBytes: 8_000_000, respectRobots: false, accept: 'image/*', allowedContentTypes: /^image\// });
      const sha = createHash('sha256').update(file.raw).digest('hex');
      const e = await vision.embedImage(file.raw, file.contentType);
      await sql`insert into product_embeddings(product_id,image_url,image_sha256,model,embedding)
        select product_id,url,${sha},${e.model},${toVectorLiteral(e.embedding)}::vector from product_images
        where url=${url} and license='licensed' and position=0 on conflict(product_id) do nothing`.execute(db);
      images++;
    } catch {
      /* A missing image must not stop the rest of a feed. Retry on the next run. */
    }
  }
  return { texts: rows.length, images, failedImages: pending.rows.length - images };
}
