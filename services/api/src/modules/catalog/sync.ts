import { sql } from 'kysely';
import type { AppContext } from '../../context.ts';
import { runIngestJob } from './ingest.ts';
import { merchantFeeds } from './sources/merchant.ts';
import { indexVectors } from './vectors.ts';
import type { IngestJob } from './sources/types.ts';

export async function syncCatalog(ctx: AppContext) {
  const { db, cfg } = ctx;
  const failures: string[] = [];
  // Public displays stop at the deadline even if maintenance is delayed.
  await sql`delete from catalog_products where not is_active and archive_until <= now()`.execute(db);
  await sql`delete from catalog_semantics s where not exists(select 1 from catalog_products where semantic_key=s.key)`.execute(db);
  await sql`update catalog_sync_runs set status='failed',finished_at=now(),error='Interrumpida' where status='running' and started_at<now()-interval '6 hours'`.execute(db);
  for (const f of merchantFeeds(cfg.CATALOG_FEEDS)) {
    if (f.retailer === 'met_archive') throw new Error('Reserved source');
    await db
      .insertInto('retailers')
      .values({ id: f.retailer, name: f.name, domains: [new URL(f.website).hostname], website_url: f.website })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  const jobs = new Map<string, IngestJob[]>();
  for (const s of ctx.catalog.sources) {
    if (s.missing().length) continue;
    try {
      for (const job of await s.jobs()) {
        const key = job.provider + ':' + job.retailerId;
        const list = jobs.get(key) ?? [];
        list.push(job);
        jobs.set(key, list);
      }
    } catch {
      failures.push(s.id);
      await db.insertInto('catalog_sync_runs').values({ source: s.id, status: 'failed', error: 'Error de descubrimiento', finished_at: new Date() }).execute();
    }
  }
  // Multiple feeds for one advertiser form ONE snapshot. Any download failure aborts it.
  for (const [key, list] of jobs) {
    const result = await runIngestJob(db, {
      ...list[0]!,
      label: key,
      partial: list.some((j) => j.partial),
      fetch: async () => {
        const downloads: Awaited<ReturnType<IngestJob['fetch']>>[] = [];
        for (const job of list) {
          const data = await job.fetch();
          if (!data.products.length) throw new Error('Feed vacío');
          downloads.push(data);
        }
        return { incomplete: downloads.some((d) => d.incomplete), products: downloads.flatMap((d) => d.products), warnings: downloads.flatMap((d) => d.warnings) };
      },
    });
    if (!result.ok) failures.push(key);
  }
  const vectors = await indexVectors(db, ctx.vision, cfg.LINK_IMPORT_USER_AGENT);
  if (vectors.failedImages) failures.push('images');
  return { sources: jobs.size, failures, vectors };
}
