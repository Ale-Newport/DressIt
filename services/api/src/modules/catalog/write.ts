import { canonicalBrand } from './brands.ts';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { colorFamilyFromText } from '@dressit/shared';
import type { Database, Tx } from '../../db/index.ts';
import { inferMaterials, inferSubcategory } from '../retail/categorize.ts';
import type { FeedProduct, Provenance } from './sources/types.ts';

export function validGtin(raw?: string | null) {
  if (!raw || !/^(?:\d{8}|\d{12,14})$/.test(raw) || /^0+$/.test(raw)) return null;
  const sum = [...raw].reverse().reduce((n, d, i) => n + Number(d) * (i % 2 ? 3 : 1), 0);
  return sum % 10 ? null : raw.padStart(14, '0');
}

export function webUrl(value: string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

export async function upsertFeedProducts(
  db: Database | Tx,
  retailerId: string,
  integrationId: string | null,
  network: string,
  products: FeedProduct[],
  sponsored = false,
  source: Provenance = 'feed',
  now = new Date(),
) {
  const needEmbedding: { id: string; imageUrl: string }[] = [];
  const unique = [...new Map(products.map((p) => [p.externalId, p])).values()];
  for (let start = 0; start < unique.length; start += 400) {
    const batch = unique.slice(start, start + 400).map((p) => {
      if (!webUrl(p.productUrl) || !p.externalId.trim() || !p.title.trim()) throw new Error('Producto sin URL, título o identificador válido');
      const kind = inferSubcategory(p.title, p.category);
      const color = colorFamilyFromText(p.colorName) ?? colorFamilyFromText(p.title);
      const gtin = validGtin(p.gtin);
      const images = [...new Set(p.imageUrls.filter(webUrl))].slice(0, 12);
      const variants = p.variants ?? (p.sizes.length ? p.sizes : [{ label: null, available: p.inStock }]).map((s) => ({ ...s, sku: p.externalId, gtin: p.gtin }));
      const sizes = variants.map((s) => ({ ...s, label: s.label?.trim().toUpperCase() || null, gtin: validGtin(s.gtin) }));
      return {
        eid: p.externalId,
        title: p.title.trim().slice(0, 300),
        brand: canonicalBrand(p.brand),
        description: p.description,
        category: kind?.category,
        sub: kind?.subcategory,
        color: p.colorName,
        family: color,
        materials: inferMaterials(p.material, p.title, p.description),
        url: p.productUrl,
        quality: (p.priceCents ? 0.3 : 0) + (images.length ? 0.3 : 0) + (kind ? 0.2 : 0) + (color ? 0.2 : 0),
        ref: p.reference ?? p.externalId,
        season: p.season,
        collection: p.collection,
        audience: p.gender,
        composition: p.material,
        identity_key: gtin ? 'gtin:' + gtin : null,
        hash: createHash('sha256')
          .update(JSON.stringify({ ...p, updatedAt: null, sponsored, network }))
          .digest('hex'),
        price: p.priceCents,
        orig: p.originalPriceCents,
        currency: p.currency.toUpperCase(),
        stock: p.inStock === true ? 'in_stock' : p.inStock === false ? 'out_of_stock' : 'unknown',
        images,
        sizes,
        aff: p.affiliateUrl && webUrl(p.affiliateUrl) ? p.affiliateUrl : null,
      };
    });
    const write = async (tx: Tx) => {
      // Compare before writing. Refresh timestamps for unchanged offers, skip dependent writes.
      const rows = await sql<{ id: string; eid: string; changed: boolean; image: string | null; embedded: string | null }>`
      with src as (select * from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) as x(
        eid text,title text,brand text,description text,category text,sub text,color text,family text,materials text[],
        url text,quality numeric,ref text,season text,collection text,audience text,composition text,identity_key text,hash text,
        price int,orig int,currency text,stock text,images text[],sizes jsonb,aff text)),
      old as materialized (select p.external_id,p.content_hash,p.is_active from catalog_products p join src s on s.eid=p.external_id where p.retailer_id=${retailerId}),
      written as (
        insert into catalog_products(retailer_id,integration_id,external_id,title,brand,description,category,subcategory,color_name,color_family,
          materials,product_url,is_sponsored,data_quality,last_seen_at,last_verified_at,reference,season,collection,audience,composition,identity_key,content_hash,currency)
        select ${retailerId},${integrationId},eid,title,brand,description,category,sub,color,family,materials,url,${sponsored},quality,${now},${now},
          ref,season,collection,audience,composition,identity_key,hash,currency from src
        on conflict(retailer_id,external_id) do update set integration_id=excluded.integration_id,title=excluded.title,brand=excluded.brand,
          description=excluded.description,category=excluded.category,subcategory=excluded.subcategory,color_name=excluded.color_name,
          color_family=excluded.color_family,materials=excluded.materials,product_url=excluded.product_url,is_sponsored=excluded.is_sponsored,
          data_quality=excluded.data_quality,last_seen_at=excluded.last_seen_at,last_verified_at=excluded.last_verified_at,
          reference=excluded.reference,season=excluded.season,collection=excluded.collection,audience=excluded.audience,
          composition=excluded.composition,identity_key=excluded.identity_key,content_hash=excluded.content_hash,currency=excluded.currency,
          is_active=true,retired_at=null,archive_until=null returning id,external_id
      ), joined as (
        select w.id,s.*,o.content_hash is distinct from s.hash or o.is_active is not true as changed
          from written w join src s on s.eid=w.external_id left join old o using(external_id)
      ), prices as (
        insert into product_prices(product_id,price_cents,original_price_cents,currency,source,observed_at)
        select id,price,orig,currency,${source},${now} from joined j where changed and price is not null and
          (select row(pp.price_cents,pp.original_price_cents,pp.currency::text) from product_prices pp where pp.product_id=j.id order by observed_at desc limit 1)
          is distinct from row(j.price,j.orig,j.currency)
      ), availability as (
        insert into product_availability(product_id,availability,source,observed_at)
        select id,stock,${source},${now} from joined j where changed and
         (select availability from product_availability where product_id=j.id order by observed_at desc limit 1) is distinct from stock
      ) select j.id,eid,changed,images[1] as image,e.image_url as embedded from joined j left join product_embeddings e on e.product_id=j.id`.execute(tx);
      const changed = rows.rows.filter((r) => r.changed);
      const ids = changed.map((r) => r.id);
      const stale = rows.rows.filter((r) => r.embedded && r.image !== r.embedded).map((r) => r.id);
      if (stale.length) await tx.deleteFrom('product_embeddings').where('product_id', 'in', stale).execute();
      if (ids.length) {
        await tx.deleteFrom('product_variants').where('product_id', 'in', ids).execute();
        await tx.deleteFrom('product_images').where('product_id', 'in', ids).execute();
        await tx.deleteFrom('affiliate_links').where('product_id', 'in', ids).execute();
        const byId = new Map(batch.map((p) => [p.eid, p]));
        const items = changed.map((r) => ({ id: r.id, p: byId.get(r.eid)! }));
        const variants = items.flatMap(({ id, p }) =>
          p.sizes.map((s, i) => ({
            product_id: id,
            external_variant_id: p.eid + ':' + i,
            sku: s.sku,
            gtin: s.gtin,
            size_label: s.label,
            available: s.available,
            color_name: p.color,
          })),
        );
        const images = items.flatMap(({ id, p }) => p.images.map((url, position) => ({ product_id: id, url, position, license: 'licensed', attribution: p.brand })));
        const links = items.flatMap(({ id, p }) => (p.aff ? [{ product_id: id, url: p.aff, network }] : []));
        for (let i = 0; i < variants.length; i += 2000)
          await tx
            .insertInto('product_variants')
            .values(variants.slice(i, i + 2000))
            .execute();
        if (images.length) await tx.insertInto('product_images').values(images).execute();
        if (links.length) await tx.insertInto('affiliate_links').values(links).execute();
      }
      for (const r of rows.rows) if (r.image && r.image !== r.embedded) needEmbedding.push({ id: r.id, imageUrl: r.image });
    };
    if (db.isTransaction) await write(db as Tx);
    else await db.transaction().execute(write);
  }
  return { upserted: unique.length, needEmbedding };
}
