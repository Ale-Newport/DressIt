import { parseFashionQuery } from './query.ts';
import type { VisionClient } from '../vision/client.ts';
import { sql, type Selectable } from 'kysely';
import { type CatalogSearchQuery, type Paginated, type ProductSummaryDto } from '@dressit/shared';
import type { Database, Tx } from '../../db/index.ts';
import { toVectorLiteral } from '../../db/index.ts';
import type { ImportedProducts } from '../../db/types.ts';
import { notFound } from '../../lib/errors.ts';
export { upsertFeedProducts } from './write.ts';
import { RETAILERS } from '../retail/registry.ts';

export interface CatalogRow {
  is_active: boolean;
  reference: string | null;
  season: string | null;
  collection: string | null;
  composition: string | null;
  other_stores: Array<{ id: string; name: string }> | null;
  id: string;
  retailer_id: string;
  retailer_name: string;
  group_name: string | null;
  title: string;
  brand: string | null;
  category: string | null;
  subcategory: string | null;
  color_name: string | null;
  color_family: string | null;
  product_url: string;
  is_sponsored: boolean;
  last_verified_at: Date | null;
  price_cents: number | null;
  original_price_cents: number | null;
  currency: string | null;
  availability: string | null;
  image_url: string | null;
  affiliate_url: string | null;
  sizes: Array<{ label: string; available: boolean | null }> | null;
  materials: string[];
  styles: string[];
}

export function catalogBase(db: Database | Tx, scope: CatalogSearchQuery['scope'] = 'current') {
  return db
    .selectFrom('catalog_products as p')
    .innerJoin('retailers as r', 'r.id', 'p.retailer_id')
    .select([
      'p.id',
      'p.is_active',
      'p.reference',
      'p.season',
      'p.collection',
      'p.composition',
      sql<Array<{
        id: string;
        name: string;
      }> | null>`(select json_agg(json_build_object('id',o.id,'name',shop.name)) from catalog_products o join retailers shop on shop.id=o.retailer_id where o.identity_key=p.identity_key and o.retailer_id<>p.retailer_id and o.is_active)`.as(
        'other_stores',
      ),
      'p.retailer_id',
      'r.name as retailer_name',
      'r.group_name',
      'p.title',
      'p.brand',
      'p.category',
      'p.subcategory',
      'p.color_name',
      'p.color_family',
      'p.product_url',
      'p.is_sponsored',
      'p.last_verified_at',
      'p.materials',
      'p.styles',
      sql<number | null>`(select price_cents from product_prices pp where pp.product_id = p.id order by observed_at desc limit 1)`.as('price_cents'),
      sql<number | null>`(select original_price_cents from product_prices pp where pp.product_id = p.id order by observed_at desc limit 1)`.as('original_price_cents'),
      sql<string | null>`(select currency from product_prices pp where pp.product_id = p.id order by observed_at desc limit 1)`.as('currency'),
      sql<string | null>`(select availability from product_availability pa where pa.product_id = p.id order by observed_at desc limit 1)`.as('availability'),
      sql<string | null>`(select url from product_images pi where pi.product_id = p.id and pi.license = 'licensed' order by position limit 1)`.as('image_url'),
      sql<string | null>`(select url from affiliate_links al where al.product_id = p.id limit 1)`.as('affiliate_url'),
      sql<Array<{
        label: string;
        available: boolean | null;
      }> | null>`(select json_agg(json_build_object('label', size_label, 'available', pv.available)) from product_variants pv where pv.product_id = p.id and size_label is not null)`.as(
        'sizes',
      ),
    ])
    .where(
      scope === 'current'
        ? sql<boolean>`p.is_active`
        : scope === 'archive'
          ? sql<boolean>`not p.is_active and p.archive_until>now()`
          : sql<boolean>`(p.is_active or p.archive_until>now())`,
    );
}

export function catalogDto(r: CatalogRow, freshnessHours: number): ProductSummaryDto {
  const verifiedAt = r.last_verified_at;
  const isStale = !r.is_active || !verifiedAt || Date.now() - verifiedAt.getTime() > freshnessHours * 3600_000;
  const price = r.price_cents !== null ? { cents: r.price_cents, currency: r.currency ?? 'EUR' } : null;
  const original = r.original_price_cents !== null && price && r.original_price_cents > price.cents ? { cents: r.original_price_cents, currency: price.currency } : null;
  return {
    id: r.id,
    kind: 'catalog',
    historical: !r.is_active,
    reference: r.reference,
    season: r.season,
    collection: r.collection,
    composition: r.composition,
    materials: r.materials,
    otherStores: r.other_stores ?? [],
    retailer: { id: r.retailer_id, name: r.retailer_name, group: r.group_name },
    brand: r.brand,
    title: r.title,
    category: (r.category as ProductSummaryDto['category']) ?? null,
    subcategory: r.subcategory,
    colorName: r.color_name,
    colorFamily: r.color_family,
    price,
    originalPrice: original,
    discountPercent: original && price ? Math.round((1 - price.cents / original.cents) * 100) : null,
    sizes: r.sizes ?? [],
    availability: isStale ? 'unknown' : ((r.availability as ProductSummaryDto['availability']) ?? 'unknown'),
    image: r.image_url
      ? {
          id: `${r.id}:img`,
          url: r.image_url,
          thumbUrl: r.image_url,
          width: null,
          height: null,
          isCutout: false,
          license: 'retailer_licensed',
          attribution: r.retailer_id === 'met_archive' ? 'The Metropolitan Museum of Art · CC0' : `Imagen: ${r.retailer_name}`,
        }
      : null,
    productUrl: r.product_url,
    verifiedAt: verifiedAt?.toISOString() ?? null,
    isStale,
    isSponsored: r.is_sponsored,
    isAffiliate: !!r.affiliate_url,
  };
}

/** Imported (link/capture) products as product summaries — always the user's own. */
export function importedSummary(row: Selectable<ImportedProducts>, freshnessHours: number): ProductSummaryDto {
  const d = row.data as Record<string, { value: unknown; source: string } | undefined>;
  const retailer = RETAILERS.find((r) => r.id === row.retailer_id);
  const price = (d.price?.value as { cents: number; currency: string } | undefined) ?? null;
  const orig = (d.originalPrice?.value as { cents: number; currency: string } | undefined) ?? null;
  const isStale = !row.verified_at || Date.now() - row.verified_at.getTime() > freshnessHours * 3600_000;
  const imgs = row.image_policy === 'none' ? [] : row.image_urls;
  return {
    id: row.id,
    kind: 'imported',
    retailer: retailer
      ? { id: retailer.id, name: retailer.name, group: retailer.group }
      : { id: 'desconocida', name: new URL(row.url).hostname.replace(/^www\./, ''), group: null },
    brand: (d.brand?.value as string) ?? null,
    title: (d.title?.value as string) ?? 'Producto sin título',
    category: (d.category?.value as ProductSummaryDto['category']) ?? null,
    subcategory: (d.subcategory?.value as string) ?? null,
    colorName: (d.colorName?.value as string) ?? null,
    colorFamily: (d.colorFamily?.value as string) ?? null,
    price,
    originalPrice: orig && price && orig.cents > price.cents ? orig : null,
    discountPercent: orig && price && orig.cents > price.cents ? Math.round((1 - price.cents / orig.cents) * 100) : null,
    sizes: ((d.sizes?.value as string[]) ?? []).map((label) => ({ label, available: null })),
    availability: (d.availability?.value as ProductSummaryDto['availability']) ?? 'unknown',
    image: imgs[0]
      ? {
          id: `${row.id}:0`,
          url: imgs[0],
          thumbUrl: imgs[0],
          width: null,
          height: null,
          isCutout: false,
          license: 'retailer_link_preview',
          attribution: retailer ? `Imagen: ${retailer.name}` : null,
        }
      : null,
    productUrl: row.canonical_url ?? row.url,
    verifiedAt: row.verified_at?.toISOString() ?? null,
    isStale,
    isSponsored: false,
    isAffiliate: false,
  };
}

export async function searchCatalog(db: Database | Tx, input: CatalogSearchQuery, freshnessHours: number, vision?: Pick<VisionClient, 'embedText'>): Promise<Paginated<ProductSummaryDto>> {
  const { q, text, raw } = parseFashionQuery(input);
  const limit = Math.min(Math.max(q.limit ?? 30, 1), 100);
  const offset = Math.max(0, Math.min(1000000, Number.parseInt(q.cursor ?? '0', 10) || 0));
  let query = catalogBase(db, q.scope);
  const exact = sql<boolean>`(lower(p.reference)=lower(${raw}) or lower(p.external_id)=lower(${raw}) or exists
      (select 1 from product_variants v where v.product_id=p.id and (lower(v.sku)=lower(${raw}) or v.gtin=${raw.padStart(14, '0')})))`;
  const terms = sql`plainto_tsquery('spanish',immutable_unaccent(${text}))`;
  let rank = sql<number>`ts_rank(p.search_document,${terms}) + case when ${exact} then 5 else 0 end + case when lower(p.brand)=lower(${raw}) then 2 else 0 end`;
  if (q.semantic && text && vision) {
    // Relevance feedback: use the centroid of indexed examples before starting
    // Vision. Keep model spaces separate and only use visible examples.
    const material: Record<string, string> = { lana: 'wool', algodon: 'cotton', lino: 'linen', seda: 'silk', cuero: 'leather' };
    const translated = text.replace(/\b(lana|algodon|lino|seda|cuero)\b/g, (w) => material[w]!);
    const alternate = sql`plainto_tsquery('spanish', immutable_unaccent(${translated}))`;
    const seed = query
      .clearSelect()
      .innerJoin('catalog_semantics as s', 's.key', 'p.semantic_key')
      .select(['s.model', 's.embedding'])
      .where(sql<boolean>`p.search_document @@ (${terms} || ${alternate})`)
      .orderBy(sql`ts_rank(p.search_document,${terms} || ${alternate})`, 'desc')
      .orderBy('p.id')
      .limit(48);
    const centroid = await db
      .selectFrom(seed.as('examples'))
      .select(['model', sql<string>`avg(embedding)::text`.as('vector')])
      .groupBy('model')
      .orderBy(sql`count(*)`, 'desc')
      .orderBy('model')
      .executeTakeFirst();
    const inferred = centroid ? null : await vision.embedText([text]);
    const v = centroid?.vector ?? toVectorLiteral(inferred!.embeddings[0]!);
    const model = centroid?.model ?? inferred!.model;
    query = query.innerJoin('catalog_semantics as sem', 'sem.key', 'p.semantic_key').where('sem.model', '=', model);
    rank = sql<number>`1-(sem.embedding <=> ${v}::vector) + ${rank} + case when p.search_document @@ (${terms} || ${alternate}) then 1 else 0 end`;
  } else if (text) {
    const fuzzy = text.length >= 4 && !/\d/.test(text) ? sql<boolean>`(${text} <% p.title or ${text} <% p.brand)` : sql<boolean>`false`;
    // A retailer can be known even when the publisher feed omits the brand.
    // Match store and item together without claiming the store manufactured it.
    const shops = RETAILERS.filter((r) => text.includes(r.name.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, ''))).map((r) => r.id);
    const storeMatch = shops.length
      ? sql<boolean>`(p.retailer_id in (${sql.join(shops)}) and (p.search_document || to_tsvector('spanish',immutable_unaccent(r.name))) @@ ${terms})`
      : sql<boolean>`false`;
    query = query.where(sql<boolean>`(${exact} or p.search_document @@ ${terms} or ${fuzzy} or ${storeMatch})`);
  }
  if (q.gender) query = query.where('p.audience', '=', q.gender);
  if (q.season) query = query.where('p.season', 'ilike', '%' + q.season.replace(/[%_]/g, '') + '%');
  if (q.collection) query = query.where('p.collection', 'ilike', '%' + q.collection.replace(/[%_]/g, '') + '%');
  if (q.withImage) query = query.where(sql<boolean>`exists(select 1 from product_images i where i.product_id=p.id and i.license='licensed')`);

  if (q.retailer) query = query.where('p.retailer_id', '=', q.retailer);
  if (q.brand) query = query.where('p.brand', 'ilike', `%${q.brand.replace(/[%_]/g, '')}%`);
  if (q.category) query = query.where('p.category', '=', q.category);
  if (q.subcategory) query = query.where('p.subcategory', '=', q.subcategory);
  if (q.color) query = query.where('p.color_family', '=', q.color);
  if (q.style) query = query.where(sql<boolean>`${q.style} = any(p.styles)`);
  if (q.size) query = query.where(sql<boolean>`exists (select 1 from product_variants pv where pv.product_id = p.id and lower(pv.size_label) = lower(${q.size}))`);
  const priceExpr = sql<number>`(select price_cents from product_prices pp where pp.product_id = p.id order by observed_at desc limit 1)`;
  if (q.minPrice !== undefined || q.maxPrice !== undefined) query = query.where('p.currency', '=', 'EUR');
  if (q.minPrice !== undefined) query = query.where(priceExpr, '>=', Math.round(q.minPrice * 100));
  if (q.maxPrice !== undefined) query = query.where(priceExpr, '<=', Math.round(q.maxPrice * 100));
  if (q.inStock)
    query = query.where(
      sql<boolean>`p.is_active and p.last_verified_at > now() - ${freshnessHours} * interval '1 hour' and (select availability from product_availability pa where pa.product_id = p.id order by observed_at desc limit 1) = 'in_stock'`,
    );
  // Choose one representative after applying filters. A cheaper or available offer may be
  // the only one satisfying the query. Never hide it behind a non-matching distributor.
  if (!q.retailer) {
    const filtered = query
      .clearSelect()
      .select(['p.id', 'p.identity_key'])
      .where('p.identity_key', 'is not', null)
      .distinctOn('p.identity_key')
      .orderBy('p.identity_key')
      .orderBy('p.is_active', 'desc')
      .orderBy(
        sql`case (select availability from product_availability where product_id=p.id order by observed_at desc limit 1) when 'in_stock' then 0 when 'out_of_stock' then 2 else 1 end`,
      )
      .orderBy(priceExpr, (ob) => ob.asc().nullsLast())
      .orderBy('p.id');
    query = query.where((eb) => eb.or([eb('p.identity_key', 'is', null), eb('p.id', 'in', db.selectFrom(filtered.as('matching')).select('matching.id'))]));
  }
  switch (q.sort) {
    case 'price_asc':
      query = query.orderBy(priceExpr, 'asc');
      break;
    case 'price_desc':
      query = query.orderBy(priceExpr, 'desc');
      break;
    case 'newest':
      query = query.orderBy('p.first_seen_at', 'desc');
      break;
    case 'discount':
      query = query.orderBy(
        sql`(select (original_price_cents - price_cents)::float / nullif(original_price_cents, 0) from product_prices pp where pp.product_id = p.id order by observed_at desc limit 1)`,
        (ob) => ob.desc().nullsLast(),
      );
      break;
    default:
      if (text) query = query.orderBy(rank, 'desc');
      query = query.orderBy('p.is_active', 'desc');
      if (q.scope && q.scope !== 'current' && !q.withImage)
        query = query.orderBy(sql`exists(select 1 from product_images i where i.product_id=p.id and i.license='licensed')`, 'desc');
      query = query.orderBy('p.data_quality', 'desc').orderBy('p.last_seen_at', 'desc');
  }
  const rows = (await query
    .orderBy('p.id')
    .limit(limit + 1)
    .offset(offset)
    .execute()) as CatalogRow[];
  return { items: rows.slice(0, limit).map((r) => catalogDto(r, freshnessHours)), nextCursor: rows.length > limit ? String(offset + limit) : null };
}

export async function getCatalogProduct(db: Database | Tx, id: string, freshnessHours: number): Promise<ProductSummaryDto> {
  const row = (await catalogBase(db, 'all').where('p.id', '=', id).executeTakeFirst()) as CatalogRow | undefined;
  if (!row) throw notFound('Producto');
  return catalogDto(row, freshnessHours);
}

export async function catalogSize(db: Database | Tx): Promise<number> {
  const r = await db
    .selectFrom('catalog_products')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('is_active', '=', true)
    .executeTakeFirst();
  return Number(r?.n ?? 0);
}

export async function nearestProducts(db: Database | Tx, embedding: number[], limit: number, category?: string, model?: string): Promise<Array<{ id: string; cos: number }>> {
  let q = db
    .selectFrom('product_embeddings as e')
    .innerJoin('catalog_products as p', 'p.id', 'e.product_id')
    .select(['e.product_id as id', sql<number>`1 - (e.embedding <=> ${toVectorLiteral(embedding)}::vector)`.as('cos')])
    .where(sql<boolean>`(p.is_active or p.archive_until>now())`);
  if (model) q = q.where('e.model', '=', model);
  if (category) q = q.where('p.category', '=', category);
  return q
    .orderBy(sql`e.embedding <=> ${toVectorLiteral(embedding)}::vector`)
    .limit(limit)
    .execute();
}
