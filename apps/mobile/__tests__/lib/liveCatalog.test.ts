import { checkVariant, searchShop, type LiveOffer } from '@/lib/liveCatalog';
import { liveStores } from '@/lib/storefronts';

const seller = { name: 'Ejemplo', id: 'gid://shopify/Shop/123', url: 'https://tienda.example' };
const options = [{ name: 'Color', label: 'Azul' }, { name: 'Size', label: 'M' }];
const variant = {
  id: 'v1', title: 'Polo', seller, price: { amount: 2990, currency: 'EUR' }, options,
  url: seller.url + '/products/polo?variant=1&utm_source=shop', availability: { available: true },
  media: [{ type: 'image', url: 'https://cdn.shopify.com/s/files/polo.jpg' }],
};
const product = {
  id: 'p1', variants: [variant],
  options: [{ name: 'Size', values: [{ label: 'M' }, { label: 'L' }] }],
};
const original = globalThis.fetch;
const signal = new AbortController().signal;
const mock = jest.fn();
beforeEach(() => { globalThis.fetch = mock; });
afterEach(() => { mock.mockReset(); globalThis.fetch = original; });
const answer = (data: unknown) => mock.mockResolvedValueOnce({ ok: true, json: async () => ({ result: { structuredContent: data } }) });
async function seed(): Promise<LiveOffer> {
  answer({ products: [product] });
  return (await searchShop('polo', seller.id, undefined, signal)).offers[0]!;
}

it('sends only public search parameters and follows the exact cursor', async () => {
  answer({ products: [product], pagination: { has_next_page: true, cursor: 'next' } });
  const result = await searchShop('polo', seller.id, 'prev', signal);
  const [url, init] = mock.mock.calls[0];
  expect(url).toBe('https://mcp.shop.com/');
  expect(init.credentials).toBe('omit');
  expect(init.headers).not.toHaveProperty('Authorization');
  expect(JSON.parse(init.body).params.arguments.catalog).toEqual({
    context: { address_country: 'ES', currency: 'EUR' }, query: 'polo', filters: { shops: [seller.id] },
    pagination: { limit: 10, cursor: 'prev' },
  });
  expect(result.next).toBe('next');
  expect(result.offers[0]).toMatchObject({ title: 'Polo', url: variant.url, cents: 2990, seller: seller.name, selected: options });
});

it('rejects untrusted images, invalid links, wrong currencies, empty records and other sellers', async () => {
  const variants = [
    null, {}, { ...variant, seller: { ...seller, id: 'gid://shopify/Shop/456' } },
    { ...variant, price: { amount: 1990, currency: 'USD' } }, { ...variant, availability: { available: false } },
    { ...variant, media: [{ type: 'image', url: 'https://cdn.shopify.com.evil.example/a' }] },
    { ...variant, url: 'https://tienda.example@somewhere.example/' }, { ...variant, url: 'javascript:go()' },
  ];
  answer({ products: [{ ...product, variants }], messages: [{ type: 'warning', code: 'shop_filter_unresolved' }] });
  expect(await searchShop('polo', seller.id, undefined, signal)).toMatchObject({ offers: [], warning: true });
});

it('checks price and availability for exactly the requested size and colour', async () => {
  const item = await seed();
  const selected = [options[0]!, { name: 'Size', label: 'L' }];
  answer({ product: { ...product, variants: [{ ...variant, id: 'v2', options: selected,
    price: { amount: 3199, currency: 'EUR' }, availability: { available: false } }] } });
  expect(await checkVariant(item, selected, signal)).toMatchObject({ cents: 3199, available: false });
  expect(JSON.parse(mock.mock.calls[1][1].body).params.arguments.catalog).toMatchObject({ id: 'p1', selected, filters: { shops: [seller.id] } });
  answer({ product });
  await expect(checkVariant(item, selected, signal)).rejects.toThrow();
  answer({ product: { ...product, id: 'another' } });
  await expect(checkVariant(item, options, signal)).rejects.toThrow();
});

it('distinguishes upstream errors and cancellations from empty results', async () => {
  mock.mockResolvedValueOnce({ ok: false, status: 429 });
  await expect(searchShop('polo', undefined, undefined, signal)).rejects.toThrow();
  mock.mockResolvedValueOnce({ ok: true, json: async () => ({ result: { isError: true } }) });
  await expect(searchShop('polo', undefined, undefined, signal)).rejects.toThrow();
  const controller = new AbortController();
  mock.mockImplementationOnce((_, init) => new Promise((_resolve, reject) =>
    init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
  const pending = searchShop('polo', undefined, undefined, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow('aborted');
});

it('uses distinct seller IDs for verified stores', () => {
  const stores = Object.values(liveStores);
  const ids = stores.map(store => store.id ?? store.direct);
  expect(new Set(ids).size).toBe(ids.length);
  // Each one is read one way: through Shop, or from its own storefront.
  expect(stores.every(store => !store.id !== !store.direct && store.query)).toBe(true);
  expect(liveStores.Scalpers).toBeDefined();
  expect(liveStores.Zara).toBeUndefined();
});

it('looks in all the connected shops with one search, and only accepts their offers', async () => {
  const other = { ...variant, id: 'v9', seller: { ...seller, id: 'gid://shopify/Shop/9', url: 'https://otra.example' }, url: 'https://otra.example/products/polo' };
  answer({ products: [product, { id: 'p9', variants: [other] }] });
  const { offers } = await searchShop('polo', [seller.id, 'gid://shopify/Shop/5'], undefined, signal);
  expect(JSON.parse(mock.mock.calls[0][1].body).params.arguments.catalog.filters).toEqual({ shops: [seller.id, 'gid://shopify/Shop/5'] });
  expect(offers.map(o => o.variantId)).toEqual(['v1']);
});
