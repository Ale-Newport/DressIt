/** Staging only. Temporary synthetic tester, real CC0 garment, no generated images or retail events outside DressIt. */
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
const base = 'https://dressit-api-staging.anewportd.workers.dev/v1';
let token;
async function api(path, body, status = 200, method = body ? 'POST' : 'GET') {
  const form = body instanceof FormData;
  const res = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(form ? {} : { 'content-type': 'application/json' }) },
    body: form ? body : JSON.stringify(body),
  });
  assert.equal(res.status, status, path + ' returned HTTP ' + res.status);
  return status === 204 ? null : res.json();
}
const password = randomBytes(24).toString('hex') + '-X1';
const user = await api('/auth/register', { email: 'smoke-archive-' + Date.now() + '@example.invalid', password, acceptTerms: true, displayName: 'Smoke archive' }, 201);
token = user.tokens.accessToken;
try {
  for (const filters of [
    { brand: 'Zara', scope: 'current' },
    { brand: 'Zara', scope: 'archive' },
    { brand: 'Pull&Bear', withImage: true },
    { brand: 'Bershka', q: 'chaqueta marrón efecto piel' },
    { brand: 'Mango', color: 'beige', maxPrice: 50 },
    { brand: 'Adidas', withImage: true },
    { retailer: 'elcorteingles' },
  ]) {
    const { items } = await api('/catalog/search?' + new URLSearchParams({ scope: 'all', ...filters }));
    console.log(filters, items.length, 'on first page');
  }
  const times = [];
  for (let i = 0; i < 20; i++) {
    const q = ['vestido de fiesta', 'zapatillas', 'vaqueros', 'abrigo de lana'][i % 4];
    const start = performance.now();
    const { items } = await api('/catalog/search?' + new URLSearchParams({ scope: 'archive', semantic: true, q }));
    times.push(performance.now() - start);
    if (i < 4)
      console.log(
        q,
        items.slice(0, 3).map((item) => item.title),
      );
  }
  times.sort((a, b) => a - b);
  console.log('Semantic search, ms', { n: times.length, p50: times[9], p95: times[18], max: times[19] });
  const item = (await api('/catalog/search?scope=archive&withImage=true&q=C.I.62.1')).items.find((x) => x.reference === 'C.I.62.1');
  assert.equal(item.brand, 'Brooks Brothers');
  assert.equal(item.productUrl, 'https://www.metmuseum.org/art/collection/search/91909');
  assert.equal(new URL(item.image.url).origin, 'https://images.metmuseum.org');
  const product = { kind: 'catalog', id: item.id };
  await api('/shopping/outbound', { product }, 404);
  const wished = await api('/wishlist', { product }, 201);
  const own = await api('/wishlist/' + wished.id + '/owned', { size: 'M', overrides: { name: 'Abrigo de archivo', subcategory: 'abrigo' } }, 201);
  assert.equal(own.image.url, item.image.url);
  assert.equal(own.size, 'M');
  assert.equal(own.name, 'Abrigo de archivo');
  assert(own.notes.includes(item.reference));
  console.log(own.brand, own.name, own.size, own.notes, own.materials);
  const outfit = await api('/outfits', { items: [{ slot: 'outer', garmentId: own.id }] }, 201);
  const date = new Date().toISOString().slice(0, 10);
  await api('/outfits/' + outfit.id + '/wear', { date });
  const calendar = await api('/calendar/looks?render=0&from=' + date + '&to=' + date);
  assert.equal(calendar.days[0].worn[0].outfitId, outfit.id);
  console.log('Outfit visible in calendar');
  const blob = await (await fetch(item.image.url)).blob();
  const form = new FormData();
  form.append('kind', 'visual_search');
  form.append('file', blob, 'abrigo.jpg');
  const up = await api('/uploads', form, 201);
  const matches = await api('/shopping/visual-search', { imageId: up.imageId });
  assert.equal(matches.results[0].product.id, item.id);
  assert.equal(matches.results[0].match, 'exact');
  console.log('Top 1 by identical photo', item.reference, matches.searchedProducts);
} finally {
  await api('/me', { password }, 204, 'DELETE');
  console.log('Disposable tester removed');
}
