import { directory, selection, storefronts } from '@/lib/storefronts';
import retailers from '../api-fixtures/retailers.json';

it('includes every existing commercial integration, with distinct HTTPS destinations', () => {
  const links = directory('', false);
  expect(new Set(links.map((entry) => entry.url)).size).toBe(links.length);
  for (const { retailer, domains } of retailers) {
    const url = links.find((item) => item.store === retailer.name)!.url;
    expect(domains.some((d) => ('.' + new URL(url).hostname).endsWith('.' + d))).toBe(true);
  }
  for (const { url, store } of [...links, ...selection]) {
    expect(new URL(url).protocol).toBe('https:');
    expect(new URL(url).host).toBe(new URL(storefronts[store]).host);
  }
});

it('matches accents and punctuation without confusing a listing with a product', () => {
  expect(directory('pull bear', false)[0].store).toBe('Pull&Bear');
  expect(directory('adOlfo dominguez', false)[0].store).toBe('Adolfo Domínguez');
  expect(directory('sudaderas', true)[0].collection).toBe(true);
  expect(directory('camiseta nike', true)[0].collection).toBeFalsy();
});
