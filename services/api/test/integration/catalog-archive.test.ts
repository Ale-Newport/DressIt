import { afterAll, beforeAll, expect, it } from 'vitest';
import { registerUser, setupApp, type TestApp } from './helpers.ts';
import { importArchive } from '../../src/modules/catalog/archive.ts';
import { runIngestJob } from '../../src/modules/catalog/ingest.ts';
import { parseMerchant } from '../../src/modules/catalog/sources/merchant.ts';
import { searchCatalog } from '../../src/modules/catalog/service.ts';
import { parseFashionQuery } from '../../src/modules/catalog/query.ts';
import { validGtin } from '../../src/modules/catalog/write.ts';
import { sql } from 'kysely';

let t: TestApp;
beforeAll(async () => {
  t = await setupApp();
});
afterAll(async () => {
  await t.close();
});

it('searches real archive records and rejects historical purchase links', async () => {
  const { db } = t.ctx;
  expect(await importArchive(db)).toBeGreaterThan(1000);
  expect(await importArchive(db)).toBe(0);
  const { auth } = await registerUser(t);
  const browse = await searchCatalog(db, { scope: 'archive', limit: 10 }, 24);
  expect(browse.items).toHaveLength(10);
  expect(browse.items.every((i) => i.historical && i.image?.url.startsWith('https://images.metmuseum.org/'))).toBe(true);
  const res = await t.app.inject({ method: 'GET', url: '/v1/catalog/search?scope=archive&q=Nike%20Shox%20R4', headers: auth });
  const item = res.json().items[0];
  expect(item).toMatchObject({ brand: 'Nike', historical: true, season: '2000', reference: '2002.163a, b', availability: 'unknown', price: null, image: null });
  await sql`insert into catalog_semantics(key,model,embedding)
    select semantic_key,'test',array_fill(1, array[768])::vector from catalog_products where id=${item.id}
    on conflict do nothing`.execute(db);
  const related = await searchCatalog(db, { scope: 'archive', q: 'Nike Shox', semantic: true }, 24, {
    embedText: async () => {
      throw new Error('Should reuse indexed vectors');
    },
  });
  expect(related.items[0]?.id).toBe(item.id);
  expect((await searchCatalog(db, { scope: 'current', q: 'Nike Shox' }, 24)).items).toHaveLength(0);
  expect((await t.app.inject({ method: 'POST', url: '/v1/shopping/outbound', headers: auth, payload: { product: { id: item.id, kind: 'catalog' } } })).statusCode).toBe(404);
  expect((await t.app.inject({ method: 'POST', url: '/internal/catalog/sync' })).statusCode).toBe(404);
});
it('normalizes merchant formats, keeps per-size codes, denies images unless authorized', () => {
  const text =
    '<rss><channel><item><g:id>XZ</g:id><title>Camisa</title><link>https://example.test/x</link><g:price>39,50 EUR</g:price><g:image_link>https://example.test/a.jpg</g:image_link></item></channel></rss>';
  expect(parseMerchant(text)[0]).toMatchObject({ priceCents: 3950, imageUrls: [] });
  expect(parseMerchant(text, true)[0]?.imageUrls).toHaveLength(1);
  expect(parseMerchant('id;title;link;price\nX;Camisa;https://example.test/1;24,90 EUR')[0]?.priceCents).toBe(2490);
  expect(() => parseMerchant('<!DOCTYPE item><item/>')).toThrow();
  expect(validGtin('4006381333931')).toBe('04006381333931');
  expect(validGtin('4006381333932')).toBeNull();
  expect(parseFashionQuery({ q: 'Camisa de lino beige por menos de 50 €' }).q.maxPrice).toBe(49.99);
  expect(parseFashionQuery({ q: 'Camiseta de hace dos años' }, 2026).q.season).toBe('2024');
});
it('retains permitted history, avoids phantom changes and merges GTIN offers', async () => {
  const db = t.ctx.db;
  const products = parseMerchant(
    JSON.stringify([
      { id: 'S', title: 'Camisa de lino', item_group_id: 'shirt', availability: 'in stock', gtin: '4006381333931', size: 'S', price: '35 EUR', link: 'https://example.test/s' },
      { id: 'L', title: 'Camisa de lino', item_group_id: 'shirt', availability: 'out of stock', size: 'L', price: '35 EUR', link: 'https://example.test/l' },
      { id: 'B', title: 'Cinturón', link: 'https://example.test/b' },
    ]),
  );
  const run = (retailerId: string, rows = products, partial = false) =>
    runIngestJob(db, {
      retailerId,
      partial,
      archiveDays: 7,
      sourceId: 'merchant',
      provider: 'merchant',
      network: 'merchant',
      label: 'test',
      provenance: 'feed',
      fetch: async () => ({ products: rows, warnings: [] }),
    });
  expect((await run('mango')).ok).toBe(true);
  await run('mango');
  const byStore = await searchCatalog(db, { q: 'camisa Mango', scope: 'current' }, 24);
  expect(byStore.items).toHaveLength(1);
  expect(byStore.items[0]).toMatchObject({ retailer: { id: 'mango' }, brand: null });
  expect((await searchCatalog(db, { brand: 'Mango', scope: 'current' }, 24)).items).toHaveLength(0);
  await run('adidas', products.slice(0, 1));
  const found = await searchCatalog(db, { q: '4006381333931' }, 24);
  expect(found.items).toHaveLength(1);
  expect(found.items[0]?.otherStores).toHaveLength(1);
  expect(found.items[0]?.sizes).toContainEqual({ label: 'L', available: false });
  const current = async () => searchCatalog(db, { retailer: 'mango', q: 'Camisa' }, 24);
  const id = (await current()).items[0]!.id;
  products[0]!.priceCents = 2999;
  await run('mango');
  expect(await db.selectFrom('product_prices').selectAll().where('product_id', '=', id).execute()).toHaveLength(2);
  expect((await run('mango', products.slice(1), true)).deactivated).toBe(0);
  expect((await run('mango', [])).ok).toBe(false);
  expect((await run('mango', products.slice(1))).deactivated).toBe(1);
  expect((await current()).items).toHaveLength(0);
  expect((await searchCatalog(db, { scope: 'archive', retailer: 'mango' }, 24)).items[0]).toMatchObject({ id, historical: true, availability: 'unknown' });
  await run('mango');
  expect((await current()).items[0]?.id).toBe(id);
});
