import type { LiveOffer } from '@/lib/liveCatalog';
import { brandIn, brandSearch, offerCondition, shopBrands, sizeInTitle, sortedOffers } from '@/lib/shopBrands';

const offer = (variantId: string, condition: LiveOffer['condition'], title = 'Abrigo Zara') =>
  ({ variantId, condition, title, shopId: 'gid://shopify/Shop/93162373446' } as LiveOffer);

it('recognizes the six brands as words including alternative Pull&Bear spellings', () => {
  for (const brand of shopBrands) expect(brandIn('Pantalón ' + brand.toLowerCase())).toBe(brand);
  for (const name of ['Pull and Bear', 'pull bear', 'Pull&amp;Bear', 'PullBear']) expect(brandIn(name)).toBe('Pull&Bear');
  expect(brandIn('Zaragoza')).toBeUndefined();
  expect(brandIn('Mangos')).toBeUndefined();
});

it('checks seller, title and condition even when Shop ignores the brand or filters', () => {
  const request = brandSearch('camisas Zara', { brand: 'Zara', resale: false });
  expect(request.query).toBe('New with tags Zara camisas');
  const item = offer('coat', 'tagged', 'New with tags Zara Coat S');
  expect(request.matches(item)).toBe(true);
  expect(request.matches({ ...item, shopId: 'gid://shopify/Shop/1' })).toBe(false);
  expect(request.matches({ ...item, title: 'New with tags Zaragosa S' })).toBe(false);
  expect(request.matches({ ...item, condition: 'used' })).toBe(false);
  expect(request.matches({ ...item, condition: 'unknown' })).toBe(false);
  expect(brandSearch('Mango', { brand: 'Mango', resale: false }).matches({ ...item, title: 'Mango Brasil', condition: 'new' })).toBe(false);
});

it('treats a resale feed and explicit pre-owned status conservatively', () => {
  expect(offerCondition('gid://shopify/Shop/107304878419', 'Seller', 'Nike', ['new'])).toBe('used');
  expect(offerCondition('id', 'Seller', 'Nike', ['new', 'secondhand'])).toBe('used');
  expect(offerCondition('id', 'Seller', 'Nike', undefined)).toBe('unknown');
  expect(offerCondition('id', 'Seller', 'New with tags Nike', ['new'])).toBe('tagged');
  expect(offerCondition('id', 'Seller', 'Nike', ['new'])).toBe('new');
});

it('preserves order within each condition across pages and never leaks unknown items into new-only', () => {
  const a = offer('a', 'used'), b = offer('b', 'tagged'), c = offer('c', 'unknown'), d = offer('d', 'new');
  expect(sortedOffers([a, b, c, a, d], false)).toEqual([b, d, a, c]);
  expect(sortedOffers([a, b, c, a, d], true)).toEqual([b, d]);
  expect(sortedOffers([a, c], true)).toEqual([]);
});

it('preserves explicit title sizes without mistaking product codes or prices for sizes', () => {
  expect(sizeInTitle(offer('a', 'tagged', 'Zara Coat S'))).toBe('S');
  expect(sizeInTitle(offer('b', 'tagged', 'Mango Jeans UK 8'))).toBe('UK 8');
  expect(sizeInTitle(offer('c', 'tagged', 'Zara Coat - Size 13-14 - New with Tags'))).toBe('13-14');
  expect(sizeInTitle(offer('d', 'tagged', 'Zara Z1975'))).toBeUndefined();
});
