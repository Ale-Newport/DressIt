import { searchDirect, type DirectSource } from '@/lib/directCatalog';
import { checkVariant } from '@/lib/liveCatalog';
import { sortedOffers } from '@/lib/shopBrands';

const signal = new AbortController().signal;
const original = globalThis.fetch;
const mock = jest.fn();
beforeEach(() => { globalThis.fetch = mock; });
afterEach(() => { mock.mockReset(); globalThis.fetch = original; });

const shop = { id: 'gid://shopify/Shop/9861890084', primaryDomain: { host: 'secondlifefashion.de' }, name: 'Second Life' };
const source: DirectSource = { store: 'secondLife', brand: 'Bershka', resale: false };
const variant = {
  id: 'gid://shopify/ProductVariant/98', availableForSale: true, price: { currencyCode: 'EUR', amount: '16.99' },
  selectedOptions: [{ name: 'Title', value: 'Default Title' }],
};
const item = {
  id: 'gid://shopify/Product/99', title: 'Bershka Top', vendor: 'Second Life',
  description: 'Marke: Bershka Zustand: neu mit Etikett - Dieser Artikel ist neu, ungetragen und noch mit Original Etikett Angegebene Größe: XS Länge: 46cm',
  featuredImage: { url: 'https://cdn.shopify.com/s/files/top.jpg' }, availableForSale: true,
  onlineStoreUrl: 'https://secondlifefashion.de/products/top', options: [{ name: 'Title', values: ['Default Title'] }], variant,
};
const response = (data: unknown) => mock.mockResolvedValueOnce({ ok: true, json: async () => ({ data }) });
function page(nodes: unknown[], endCursor?: string, seller = shop) {
  response({ shop: seller, products: { nodes, pageInfo: { hasNextPage: !!endCursor, endCursor } } });
}
const browse = (cursor?: string) => searchDirect('Bershka', source, cursor, signal);

it('reads successive public pages, keeps single-item sizes as labels and stops repeated cursors', async () => {
  page([], 'abc');
  expect((await browse()).next).toBe('abc');
  page([item], 'abc');
  const result = await browse('abc');
  expect(result.next).toBeUndefined();
  expect(result.warning).toBe(true);
  expect(result.offers[0]).toMatchObject({ condition: 'tagged', declaredSize: 'XS', cents: 1699, options: [] });
  const [url, init] = mock.mock.calls[1];
  expect(url).toBe('https://second-life-fashion.myshopify.com/api/2026-07/graphql.json');
  expect(init.credentials).toBe('omit');
  expect(init.headers).not.toHaveProperty('Authorization');
  expect(JSON.parse(init.body).variables).toEqual({ after: 'abc', query: 'available_for_sale:true AND title:"Bershka" AND "neu mit Etikett"' });
});

it('limits both listing images and requests the original when opening the item', async () => {
  page([item]);
  const { offers } = await browse();
  const listing = JSON.parse(mock.mock.calls[0][1].body).query;
  expect(listing.match(/url\(transform:/g)).toHaveLength(2);
  response({ shop, product: item });
  await checkVariant(offers[0], offers[0].selected, signal);
  expect(JSON.parse(mock.mock.calls[1][1].body).query).not.toContain('transform:');
});

it('does not promote bundles, other brands, like-new, zero-price, unavailable or unsafe offers', async () => {
  const used = { ...item, description: 'Marke: Bershka Zustand: neuwertig - gut' };
  const collection = [
    { ...item, description: 'Dieses Outfit besteht aus ' + item.description },
    { ...item, description: item.description.replace('Bershka', 'Zara') }, used,
    { ...item, variant: { ...variant, price: { amount: '0.00', currencyCode: 'EUR' } } },
    { ...item, variant: { ...variant, price: { amount: '29', currencyCode: 'USD' } } },
    { ...item, variant: { ...variant, availableForSale: false } }, { ...item, availableForSale: false },
    { ...item, onlineStoreUrl: 'https://secondlifefashion.de.example.org/products/top' },
    { ...item, featuredImage: { url: 'https://cdn.shopify.com.evil.example/top.jpg' } },
  ];
  page(collection);
  expect((await browse()).offers).toEqual([]);
  page([used, item]);
  const result = await searchDirect('Bershka', { ...source, resale: true }, undefined, signal);
  expect(result.offers.map(o => o.condition)).toEqual(['used']);
});

it('rechecks the selected combination and rejects substitutions or seller changes', async () => {
  const base = { name: 'Base', id: 'gid://shopify/Shop/89390874958', primaryDomain: { host: 'base.net' } };
  const shoe = { ...item, title: 'Air', vendor: 'Nike', onlineStoreUrl: 'https://base.net/products/air',
    options: [{ name: 'Talla', values: ['39', '40'] }], variant: { ...variant, selectedOptions: [{ name: 'Talla', value: '39' }] } };
  page([shoe, { ...shoe, title: 'Libro Nike', vendor: 'Taschen' }], undefined, base);
  const { offers } = await searchDirect('Nike', { store: 'base', brand: 'Nike', resale: false }, undefined, signal);
  expect(offers).toHaveLength(1);
  expect(offers[0].condition).toBe('new');
  const selection = [{ name: 'Talla', label: '40' }];
  response({ shop: base, product: { ...shoe, variant: { ...variant, price: { currencyCode: 'EUR', amount: '49.9' },
    selectedOptions: [{ name: 'Talla', value: '40' }], id: 'gid://shopify/ProductVariant/111', availableForSale: false } } });
  expect(await checkVariant(offers[0], selection, signal)).toMatchObject({ cents: 4990, available: false });
  response({ shop: base, product: shoe });
  await expect(checkVariant(offers[0], selection, signal)).rejects.toThrow();
  page([item], undefined, base);
  await expect(browse()).rejects.toThrow();
  expect(sortedOffers([...offers, { ...offers[0], variantId: 'other-size' }], true)).toEqual(offers);
});

it('requires explicit outlet condition, selected brand and stock for Pull&Bear', async () => {
  const outlet = { name: 'Rewear', id: 'gid://shopify/Shop/88043585873', primaryDomain: { host: 'rewearsh.com' } };
  const shirt = { ...item, title: 'Top', description: 'CONDITION: NEW WITH ORIGINAL TAGS', onlineStoreUrl: 'https://rewearsh.com/products/top',
    variant: { ...variant, selectedOptions: [{ name: 'BRAND', value: 'Pull & Bear' }] } };
  page([shirt, { ...shirt, availableForSale: false }, { ...shirt, description: 'like new' }, { ...shirt, variant }], undefined, outlet);
  const result = await searchDirect('Pull & Bear', { store: 'rewear', brand: 'Pull&Bear', resale: false }, undefined, signal);
  expect(result.offers.map(o => o.condition)).toEqual(['tagged']);
  expect(JSON.parse(mock.mock.calls[0][1].body).variables.query).toBe('Pull&Bear');
});

it('keeps international overstock in USD and rejects mixed currency data', async () => {
  const seller = { name: 'BeyondBrands.Shop', id: 'gid://shopify/Shop/94792384812', primaryDomain: { host: 'beyondbrands.shop' } };
  const top = { ...item, vendor: 'Bershka', onlineStoreUrl: 'https://beyondbrands.shop/products/top' };
  page([top, { ...top, variant: { ...variant, price: { currencyCode: 'USD', amount: '33.0' } } }], undefined, seller);
  const { offers } = await searchDirect('Bershka', { ...source, store: 'beyond' }, undefined, signal);
  expect(offers).toHaveLength(1);
  expect(offers[0]).toMatchObject({ currency: 'USD', cents: 3300, condition: 'new' });
});

it('skips conflicting single-size descriptions in tagged Spanish stock', async () => {
  const seller = { name: 'Orarua', id: 'gid://shopify/Shop/55613030728', primaryDomain: { host: 'orarua.com' } };
  const top = { ...item, vendor: 'Zara', onlineStoreUrl: 'https://orarua.com/products/top',
    variant: { ...variant, selectedOptions: [{ name: 'Tamaño', value: 'S' }] } };
  page(['S', 'XS', 'M'].map(size => ({ ...top, description: 'Medidas:Talla: ' + size + 'Cintura: 35 cm Condición: Nuevo con etiqueta' })), undefined, seller);
  const { offers } = await searchDirect('Zara', { ...source, brand: 'Zara', store: 'orarua' }, undefined, signal);
  expect(offers.map(o => o.condition)).toEqual(['tagged']);
});

it("reads a brand's own shop in Spanish, everything in it new, on any of its language paths", async () => {
  const own = { id: 'gid://shopify/Shop/75062706427', primaryDomain: { host: 'www.napapijri.com' }, name: 'Napapijri' };
  const jacket = { ...item, title: 'Chaqueta Rainforest', vendor: 'Napapijri', description: '', onlineStoreUrl: 'https://www.napapijri.com/es-es/products/chaqueta' };
  page([jacket, { ...jacket, onlineStoreUrl: 'https://www.napapijri.com.evil.example/products/x' }, { ...jacket, onlineStoreUrl: 'https://www.napapijri.com/es-es/pages/products/x' }], 'next', own);
  const { offers, next } = await searchDirect('chaqueta', { store: 'napapijri', resale: false }, undefined, signal);
  expect(offers).toHaveLength(1);
  expect(offers[0]).toMatchObject({ condition: 'new', seller: 'Napapijri', cents: 1699 });
  expect(next).toBe('next');
  const sent = JSON.parse(mock.mock.calls[0][1].body);
  expect(sent.query).toContain('country:ES, language:ES');
  expect(sent.variables.query).toBe('chaqueta');
  // A size is checked in the same language, or its options would not match.
  response({ shop: own, product: jacket });
  await checkVariant(offers[0], offers[0].selected, signal);
  expect(JSON.parse(mock.mock.calls[1][1].body).query).toContain('country:ES, language:ES');
});
