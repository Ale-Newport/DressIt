/**
 * Screen smoke tests: render the main tab screens against responses recorded
 * from the real local API (`__tests__/api-fixtures`, anonymised) and check that
 * real data — not error states — is shown. Network is mocked at `fetch`.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastProvider } from '@/components/ui';
import { ThemeProvider } from '@/theme';

import gaps from '../api-fixtures/gaps.json';
import garments from '../api-fixtures/garments.json';
import home from '../api-fixtures/home.json';
import me from '../api-fixtures/me.json';
import outfitsSaved from '../api-fixtures/outfits-saved.json';
import recommendations from '../api-fixtures/recommendations.json';
import retailers from '../api-fixtures/retailers.json';
import sections from '../api-fixtures/sections.json';
import spaces from '../api-fixtures/spaces.json';
import stats from '../api-fixtures/stats.json';
import tags from '../api-fixtures/tags.json';

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true, setParams: jest.fn(), dismiss: jest.fn() };

jest.mock('expo-router', () => ({
  ...require('../routerMocks').routerComponents(() => mockRouter),
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

jest.mock('@shopify/flash-list', () => {
  const { FlatList } = require('react-native');
  return { FlashList: FlatList };
});

const ROUTES: Array<[RegExp, unknown]> = [
  [/\/v1\/me$/, me],
  [/\/v1\/home$/, home],
  [/\/v1\/outfits\/recommendations$/, recommendations],
  [/\/v1\/outfits\?/, outfitsSaved],
  [/\/v1\/garments(\?|$)/, garments],
  [/\/v1\/wardrobe\/stats$/, stats],
  [/\/v1\/shopping\/sections/, sections],
  [/\/v1\/shopping\/gaps$/, gaps],
  [/\/v1\/spaces$/, spaces],
  [/\/v1\/tags$/, tags],
  [/\/v1\/retailers$/, retailers],
  [/\/v1\/imports/, []],
];

const requested: string[] = [];

beforeAll(() => {
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    const hit = ROUTES.find(([re]) => re.test(url));
    if (!hit) return new Response(JSON.stringify({ error: { code: 'not_found', message: `Sin fixture: ${url}` } }), { status: 404 });
    return new Response(JSON.stringify(hit[1]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
});

// Some screens override the default gcTime (e.g. the on-device summary).
// Dispose the cache after unmount instead of keeping a 30-minute timer alive.
let mountedClient: QueryClient | undefined;
afterEach(() => {
  mountedClient?.clear();
  mountedClient = undefined;
});

async function renderScreen(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  mountedClient = client;
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <ThemeProvider>
        <QueryClientProvider client={client}>
          <ToastProvider>{ui}</ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('main screens render real API data', () => {
  it('Inicio shows the greeting, weather and the recommended outfits', async () => {
    const Home = require('@/app/(app)/(tabs)/(hoy)/index').default;
    await renderScreen(<Home />);
    await waitFor(() => expect(screen.getByTestId('home-outfit-0')).toBeOnTheScreen(), { timeout: 5000 });
    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(screen.getByTestId('weather-credit')).toBeOnTheScreen();
    expect(requested.some((u) => u.includes('/v1/outfits/recommendations'))).toBe(true);
  });

  it('keeps the store directory usable when the container allowance is exhausted', async () => {
    const Home = require('@/app/(app)/(tabs)/(hoy)/index').default;
    const original = globalThis.fetch;
    const offline = jest.fn(async () => new Response(JSON.stringify({ error: { code: 'budget_paused', message: 'En pausa' } }), { status: 503 }));
    globalThis.fetch = offline as unknown as typeof fetch;
    try {
      await renderScreen(<Home />);
      await fireEvent.press(await screen.findByTestId('home-stores'));
      expect(mockRouter.push).toHaveBeenCalledWith('/shop/stores');
      expect(screen.getByText('En pausa')).toBeOnTheScreen();
      expect(JSON.stringify(offline.mock.calls)).not.toContain('outfits/recommendations');
    } finally {
      globalThis.fetch = original;
    }
  });

  it('opens brand offers in the app, retaining web stores and individual product links', async () => {
    const Stores = require('@/app/(app)/shop/stores').default;
    await renderScreen(<Stores />);
    await fireEvent.changeText(screen.getByTestId('stores-query'), 'zara');
    await fireEvent.press(screen.getByTestId('store-Zara'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/shop/live', params: { store: 'Zara' } });
    await fireEvent.changeText(screen.getByTestId('stores-query'), 'stradivarius');
    await fireEvent.press(screen.getByTestId('store-Stradivarius'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/import/browser', params: { url: 'https://www.stradivarius.com/es/' } });
    await fireEvent.press(screen.getByTestId('stores-picks'));
    await fireEvent.changeText(screen.getByTestId('stores-query'), 'club nike');
    await fireEvent.press(screen.getByTestId('store-Nike'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/import/browser', params: { url: expect.stringContaining('https://www.nike.com/es/t/') } });
  });

  it('Armario lists the garments', async () => {
    const Armario = require('@/app/(app)/(tabs)/armario/index').default;
    await renderScreen(<Armario />);
    const first = (garments as { items: Array<{ id: string }> }).items[0]!;
    await waitFor(() => expect(screen.getByTestId(`garment-tile-${first.id}`)).toBeOnTheScreen(), { timeout: 5000 });
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('keeps the web directory when Shop is down and local sections are empty', async () => {
    const Descubrir = require('@/app/(app)/(tabs)/descubrir/index').default;
    await renderScreen(<Descubrir />);
    await screen.findByText(/no podemos consultar Shop/);
    await fireEvent.press(screen.getByTestId('discover-stores'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/shop/stores');
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('opens native offers for a verified seller instead of the browser', async () => {
    const Stores = require('@/app/(app)/shop/stores').default;
    await renderScreen(<Stores />);
    await fireEvent.press(screen.getByTestId('stores-live'));
    await fireEvent.changeText(screen.getByTestId('stores-query'), 'scalpers');
    await fireEvent.press(screen.getByTestId('store-Scalpers'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/shop/live', params: { store: 'Scalpers' } });
  });

  it('shows native prices and sizes and checks a new selection without opening a website', async () => {
    const Live = require('@/app/(app)/shop/live').default;
    const original = globalThis.fetch;
    const requests: string[] = [];
    const searched: (string[] | undefined)[] = [];
    globalThis.fetch = jest.fn(async (_url, init) => {
      const { name, arguments: { catalog } } = JSON.parse(init.body).params;
      requests.push(name);
      if (name === 'search_catalog') searched.push(catalog.filters?.shops);
      const size = catalog.selected?.[0]?.label ?? 'S';
      const product = {
        id: 'p1', title: 'Polo con rayas',
        options: [{ name: 'Size', values: [{ label: 'S' }, { label: 'M' }] }],
        variants: [{
          id: 'v' + size, seller: { id: 'gid://shopify/Shop/3', name: 'Tienda', url: 'https://tienda.example' },
          media: [{ type: 'image', url: 'https://cdn.shopify.com/s/files/polo.jpg' }],
          url: 'https://tienda.example/products/polo', price: { amount: size === 'M' ? 2345 : 2100, currency: 'EUR' },
          availability: { available: true }, options: [{ name: 'Size', label: size }],
        }],
      };
      return new Response(JSON.stringify({ result: { structuredContent: name === 'search_catalog' ? { products: [product] } : { product } } }));
    }) as unknown as typeof fetch;
    try {
      mockRouter.push.mockClear();
      await renderScreen(<Live />);
      await fireEvent.press(await screen.findByTestId('offer-vS'));
      await screen.findByText(/21,00.*Disponible/);
      await fireEvent.press(screen.getByTestId('option-Size-M'));
      await screen.findByText(/23,45.*Disponible/);
      // Nothing chosen: the connected shops in one search, and any other shop in a second one.
      expect(requests).toEqual(['search_catalog', 'search_catalog', 'get_product', 'get_product']);
      const { connectedIds } = require('@/lib/storefronts');
      expect(searched).toEqual([connectedIds, undefined]);
      expect(mockRouter.push).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('keeps the international shipping notice visible in the outlet detail after verifying stock', async () => {
    const { OfferDetails } = require('@/components/shop/LiveCatalog');
    const original = globalThis.fetch;
    const productId = 'gid://shopify/Product/99', variantId = 'gid://shopify/ProductVariant/100';
    const shopId = 'gid://shopify/Shop/94792384812';
    const url = 'https://beyondbrands.shop/products/top', image = 'https://cdn.shopify.com/s/files/top.jpg';
    globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({ data: {
      shop: { id: shopId, name: 'BeyondBrands.Shop', primaryDomain: { host: 'beyondbrands.shop' } },
      product: { id: productId, title: 'Bershka Top', vendor: 'Bershka', onlineStoreUrl: url, availableForSale: true,
        featuredImage: { url: image }, options: [{ name: 'Size', values: ['S'] }],
        variant: { id: variantId, availableForSale: true, selectedOptions: [{ name: 'Size', value: 'S' }],
          price: { currencyCode: 'USD', amount: '33' } } },
    } }))) as unknown as typeof fetch;
    try {
      await renderScreen(<OfferDetails offer={{
        productId, variantId, shopId, url, image, seller: 'BeyondBrands.Shop', title: 'Bershka Top',
        selected: [{ name: 'Size', label: 'S' }], options: [], cents: 3300, currency: 'USD',
        condition: 'new', available: true, direct: { store: 'beyond', brand: 'Bershka', resale: false },
      }} close={jest.fn()} />);
      await screen.findByText(/Disponible/);
      expect(screen.getByText('Outlet · USD')).toBeOnTheScreen();
      expect(screen.getByText(/Líbano/)).toBeOnTheScreen();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('sorts independent offers, hides second hand and retains the official link', async () => {
    const Live = require('@/app/(app)/shop/live').default;
    const original = globalThis.fetch;
    globalThis.fetch = jest.fn(async (_url, init) => {
      if (String(_url).endsWith('/graphql.json')) {
        const [api, host, id] = [
          ['beyondbrands', 'beyondbrands.shop', '94792384812'], ['orarua', 'orarua.com', '55613030728'],
          ['second-life-fashion', 'secondlifefashion.de', '9861890084'], ['rewearsh', 'rewearsh.com', '88043585873'],
          ['stateside-es', 'stateside.es', '88153456987'], ['wowconcept', 'wowconcept.com', '69925929207'],
          ['deportes-base', 'base.net', '89390874958'], ['92pwnr-de', 'refurbish-kleidung.de', '107304878419'],
        ].find(([prefix]) => String(_url).includes('//' + prefix))!;
        return new Response(JSON.stringify({ data: {
          shop: { id: 'gid://shopify/Shop/' + id, name: api, primaryDomain: { host } },
          products: { nodes: [], pageInfo: { hasNextPage: false } },
        } }));
      }
      const { filters } = JSON.parse(init.body).params.arguments.catalog;
      const isUsed = filters?.shops?.includes('gid://shopify/Shop/107304878419');
      const id = isUsed ? '107304878419' : '88153456987';
      const products = filters ? [{
        id: 'p' + id, title: isUsed ? 'Nike Air usada' : 'Nike Air nueva',
        variants: [{
          id: 'v' + id, seller: { id: 'gid://shopify/Shop/' + id, name: 'Vendedor', url: 'https://tienda.example' },
          media: [{ type: 'image', url: 'https://cdn.shopify.com/s/files/item.jpg' }],
          url: 'https://tienda.example/products/shoes', price: { amount: 4900, currency: 'EUR' },
          availability: { available: true }, condition: ['new'],
        }],
      }] : [];
      return new Response(JSON.stringify({ result: { structuredContent: { products } } }));
    }) as unknown as typeof fetch;
    try {
      await renderScreen(<Live />);
      for (const brand of ['Zara', 'Bershka', 'Pull&Bear', 'Mango', 'Nike', 'Adidas']) {
        await fireEvent.press(screen.getByTestId('shop-brand-' + brand));
        expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/shop/live', params: { store: brand } });
      }
      await fireEvent.changeText(screen.getByTestId('live-input'), 'Nike');
      await fireEvent.press(screen.getByTestId('live-submit'));
      await screen.findByText('Segunda mano');
      expect(screen.getAllByTestId(/^offer-/).map(node => node.props.testID)).toEqual(['offer-v88153456987', 'offer-v107304878419']);
      await fireEvent.press(screen.getByTestId('shop-new-only'));
      await waitFor(() => expect(screen.queryByText('Segunda mano')).toBeNull());
      expect(screen.getByText('Nueva')).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('shop-new-only'));
      await screen.findByText('Segunda mano');
      await fireEvent.press(screen.getByTestId('live-fallback'));
      expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/import/browser', params: { url: 'https://www.nike.com/es/' } });
    } finally {
      globalThis.fetch = original;
    }
  });

  it('Perfil shows the account', async () => {
    const Perfil = require('@/app/(app)/profile/index').default;
    await renderScreen(<Perfil />);
    await waitFor(() => expect(screen.getByText((me as { displayName: string }).displayName)).toBeOnTheScreen(), { timeout: 5000 });
    expect(screen.getByTestId('perfil-logout')).toBeOnTheScreen();
  });

  it('Estadísticas renders the wardrobe stats', async () => {
    const Stats = require('@/app/(app)/wardrobe/stats').default;
    await renderScreen(<Stats />);
    await waitFor(() => expect(screen.queryByTestId('skeleton')).toBeNull(), { timeout: 5000 });
    expect(screen.queryByTestId('error-state')).toBeNull();
  });
});
