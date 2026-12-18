/** Authenticated HTTP benchmark, with no network lookups or image loading during timed searches. */
import assert from 'node:assert/strict';
const base = process.env.API_PUBLIC_URL!;
const token = process.env.CATALOG_BENCH_TOKEN!;
const cases = [
  ['Nike Shox R4', '2002.163a, b'],
  ["Levi's 1978.175.2", '1978.175.2'],
  ['1978.175.2', '1978.175.2'],
  ['Zapatillas Nike de 1996', '1997.170.3a, b'],
  ['Adidas 1972', '1975.102a, b'],
  ['Brooks Brothers C.I.62.1', 'C.I.62.1'],
];
async function search(q: string, semantic = false) {
  const params = new URLSearchParams({ scope: 'archive', q, semantic: String(semantic) });
  const res = await fetch(base + '/v1/catalog/search?' + params, { headers: { authorization: 'Bearer ' + token } });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { items: Array<{ historical: boolean; reference: string; brand: string; title: string; season: string }> };
  assert(data.items.every((p) => p.historical));
  return data.items;
}
const times: number[] = [];
let correct = 0;
for (let i = 0; i < 120; i++) {
  const [q, ref] = cases[i % cases.length]!;
  const start = performance.now();
  const items = await search(q!);
  times.push(performance.now() - start);
  if (items[0]?.reference === ref) correct++;
  if (i < cases.length) console.log(q, items.length, items[0]?.brand, items[0]?.reference, items[0]?.title);
}
times.sort((a, b) => a - b);
console.log({ n: times.length, p50: times[59], p95: times[113], max: times.at(-1), correct });
console.log(
  'semantic',
  (await search('vestido de fiesta', true)).slice(0, 3).map((i) => [i.brand, i.title]),
);
assert.equal(correct, times.length);
assert(times[113]! < 1000);
