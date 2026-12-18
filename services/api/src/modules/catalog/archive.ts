import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { Database } from '../../db/index.ts';
import { inferMaterials, inferSubcategory } from '../retail/categorize.ts';

interface ArchiveItem {
  id: number;
  ref: string;
  brand: string;
  title: string;
  date: string;
  material: string;
  credits: string;
  roles: string;
  url: string;
  image?: string;
}

/** CC0 collection metadata. An accession number is never a merchant SKU. */
export async function importArchive(db: Database) {
  const data = await readFile(new URL('../../../data/met.jsonl', import.meta.url), 'utf8');
  const digest = createHash('sha256').update(data).digest('hex');
  return db.transaction().execute(async (tx) => {
    await sql`select pg_advisory_xact_lock(805731)`.execute(tx);
    const source = 'met:cc0:' + digest;
    const last = await tx
      .selectFrom('catalog_sync_runs')
      .select('source')
      .where('source', 'like', 'met:cc0:%')
      .where('status', '=', 'completed')
      .orderBy('finished_at', 'desc')
      .executeTakeFirst();
    if (last?.source === source) return 0;
    await tx
      .insertInto('retailers')
      .values({ id: 'met_archive', name: 'The Met · Costume Institute', website_url: 'https://www.metmuseum.org/', domains: ['metmuseum.org'], country_codes: ['US'] })
      .onConflict((oc) => oc.doNothing())
      .execute();
    const lines = data.trim().split('\n');
    const now = new Date();
    // Replace only the museum's photo links. Recheck rights against the current
    // bulk export and retain computed vectors only while the same photo is licensed.
    await sql`delete from product_images i using catalog_products p
      where p.id=i.product_id and p.retailer_id='met_archive'`.execute(tx);
    for (let i = 0; i < lines.length; i += 500) {
      const records = lines.slice(i, i + 500).map((line) => {
        const a = JSON.parse(line) as ArchiveItem;
        if (a.url !== 'https://www.metmuseum.org/art/collection/search/' + a.id || (a.image && !a.image.startsWith('https://images.metmuseum.org/')))
          throw new Error('Invalid Met record');
        const kind = inferSubcategory(a.title);
        return { ...a, category: kind?.category, subcategory: kind?.subcategory, materials: inferMaterials(a.material) };
      });
      await sql`with src as (
        select * from jsonb_to_recordset(${JSON.stringify(records)}::jsonb)
        as x(id text, ref text, brand text, title text, date text, material text, credits text, roles text, url text, image text, category text, subcategory text, materials text[])
      ), upserted as (
        insert into catalog_products(retailer_id, external_id, title, brand, reference, season, composition, description, category, subcategory, materials, product_url, is_active, archive_until, market, last_seen_at)
        select 'met_archive',id,left(title,300),brand,ref,date,material,credits || ' (' || roles || ')',category,subcategory,materials,url,false,'infinity','US',${now} from src
        on conflict (retailer_id,external_id) do update set
          title=excluded.title,brand=excluded.brand,reference=excluded.reference,season=excluded.season,composition=excluded.composition,
          description=excluded.description,category=excluded.category,subcategory=excluded.subcategory,materials=excluded.materials,
          product_url=excluded.product_url,last_seen_at=excluded.last_seen_at
        returning id, external_id
      ) insert into product_images(product_id,url,license,attribution)
        select u.id,s.image,'licensed','The Metropolitan Museum of Art · CC0' from src s join upserted u on u.external_id=s.id
        where s.image is not null on conflict do nothing`.execute(tx);
    }
    await sql`delete from product_embeddings e using catalog_products p
      where p.id=e.product_id and p.retailer_id='met_archive' and not exists
      (select 1 from product_images i where i.product_id=e.product_id and i.url=e.image_url and i.license='licensed')`.execute(tx);
    await tx
      .insertInto('catalog_sync_runs')
      .values({ source, status: 'completed', finished_at: new Date(), stats: JSON.stringify({ records: lines.length }) })
      .execute();
    return lines.length;
  });
}
