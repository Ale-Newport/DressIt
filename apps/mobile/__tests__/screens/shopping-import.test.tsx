/** Shopping and import screens: what each main action sends, and what the user sees when it fails. */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';

import { uploadImage } from '@/api/upload';
import { pickFromLibrary } from '@/lib/media';

import { Failure, ids, mockRouter, recorded, renderScreen, sent, settled, voiceOverProblems } from '../screenHarness';

jest.mock('expo-router', () => require('../screenHarness').mockExpoRouter());
jest.mock('@/lib/media', () => ({ takePhoto: jest.fn(), pickFromLibrary: jest.fn() }));
jest.mock('@/api/upload', () => ({ uploadImage: jest.fn() }));

let mockShare: Record<string, unknown>;
jest.mock('expo-share-intent', () => ({ useShareIntentContext: () => mockShare, getShareExtensionKey: () => 'dressitShareKey' }));

const mockInject = jest.fn();
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef((props: object, ref: unknown) => {
      React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInject, reload: jest.fn() }));
      return React.createElement(View, props);
    }),
  };
});

const open = async (route: string, opts?: Parameters<typeof renderScreen>[1]) => {
  const Screen = require(`../../src/app/(app)/${route}`).default;
  await renderScreen(<Screen />, opts);
  await settled();
  // The answer reaches the screen one timer after the query settles.
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};

/** Keeps one request waiting until the returned function is called. */
function hold(call: string) {
  const answer = globalThis.fetch;
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (`${init?.method ?? 'GET'} ${new URL(input).pathname}` === call) await gate;
    return answer(input, init);
  }) as typeof fetch;
  return () => act(async () => release());
}

const down = new Failure(500, 'internal', 'Algo ha ido mal.');
const DAY = 24 * 3600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const field = <T,>(value: T) => ({ value, verified: true, source: 'page_capture' });

const wish = (recorded['/v1/wishlist'] as Array<{ id: string; product: Record<string, unknown> }>)[0]!;
const garment = { ...(recorded[`/v1/garments/${ids.garment}`] as object), id: 'new-garment' };
const LINK = `/v1/imports/link/${ids.imported}`;
const imported = { ...(recorded[LINK] as Record<string, unknown>), verifiedAt: ago(60_000) };
const product = (id: string) => ({ ...wish.product, id, kind: 'catalog', title: `Prenda ${id}` });

beforeEach(() => {
  mockInject.mockClear();
  jest.mocked(pickFromLibrary).mockReset();
  jest.mocked(uploadImage).mockReset();
});
afterEach(() => jest.restoreAllMocks());

describe('search', () => {
  it('sends the words and the filters, with thousands in the price, and its filters work with VoiceOver', async () => {
    const urls: URL[] = [];
    await open('shop/search', { answers: { 'GET /v1/catalog/search': (_b: unknown, url: URL) => { urls.push(url); return { items: [], nextCursor: null }; } } });
    await fireEvent.changeText(screen.getByTestId('shop-search-input'), 'abrigo');
    await fireEvent.press(screen.getByTestId('shop-search-filters'));
    expect(voiceOverProblems()).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('filter-max-price'), '1.200');
    await fireEvent(screen.getByTestId('filter-in-stock-switch'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('shop-filters-apply'));
    await waitFor(() => expect(Object.fromEntries(urls.at(-1)!.searchParams)).toEqual({ q: 'abrigo', scope: 'all', maxPrice: '1200', inStock: 'true', limit: '30' }));
  });

  it('says that the next page failed and loads it on retry', async () => {
    let broken = true;
    await open('shop/search', {
      answers: {
        'GET /v1/catalog/search': (_b: unknown, url: URL) =>
          !url.searchParams.get('cursor') ? { items: [product('a')], nextCursor: '2' } : broken ? down : { items: [product('b')], nextCursor: null },
      },
    });
    await fireEvent(screen.getByTestId('search-product-a'), 'endReached');
    await screen.findByText('Algo ha ido mal.');
    expect(screen.getByTestId('search-product-a')).toBeOnTheScreen();
    broken = false;
    await fireEvent.press(screen.getByTestId('error-state-action'));
    await screen.findByTestId('search-product-b');
    expect(screen.queryByTestId('error-state')).toBeNull();
  });
});

describe('store offers', () => {
  it('does not show a price as current when the shop cannot confirm it', async () => {
    const offer = {
      id: 'p1', title: 'Polo con rayas', options: [{ name: 'Size', values: [{ label: 'S' }] }],
      variants: [{
        id: 'v1', seller: { id: 'gid://shopify/Shop/3', name: 'Tienda', url: 'https://tienda.example' },
        media: [{ type: 'image', url: 'https://cdn.shopify.com/s/files/polo.jpg' }], url: 'https://tienda.example/products/polo',
        price: { amount: 2100, currency: 'EUR' }, availability: { available: true }, options: [{ name: 'Size', label: 'S' }],
      }],
    };
    await open('shop/live', {
      answers: { 'POST /': (b: { params: { name: string } }) => (b.params.name === 'search_catalog' ? { result: { structuredContent: { products: [offer] } } } : down) },
    });
    await fireEvent.press(await screen.findByTestId('offer-v1'));
    await screen.findByText(/No se ha podido confirmar/);
    expect(screen.queryByText(/· Disponible/)).toBeNull();
    expect(voiceOverProblems()).toEqual([]);
    await fireEvent.press(screen.getByText('Ver la oferta inicial en la web'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/import/browser', params: { url: 'https://tienda.example/products/polo' } });
  });
});

describe('wishlist', () => {
  it('reports a removal that failed even when another one followed it', async () => {
    await open('shop/wishlist', {
      answers: {
        'GET /v1/wishlist': [{ ...wish, id: 'a' }, { ...wish, id: 'b' }],
        'DELETE /v1/wishlist/a': down,
        'DELETE /v1/wishlist/b': null,
      },
    });
    const release = hold('DELETE /v1/wishlist/a');
    await fireEvent.press(screen.getByTestId('wishlist-remove-a'));
    await fireEvent.press(screen.getByTestId('wishlist-remove-b'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/Quitado de tu lista/));
    await release();
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/Algo ha ido mal/));
  });

  it('takes an imported product off the list when the user already owns it', async () => {
    const owned = `POST /v1/wishlist/${wish.id}/owned`;
    let result: unknown = down;
    await open('shop/wishlist', { answers: { [owned]: () => result } });
    await fireEvent.press(screen.getByTestId(`wishlist-own-${wish.id}`));
    expect(voiceOverProblems()).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('own-size-input'), 'M');
    await fireEvent.press(screen.getByTestId('own-it-confirm'));
    await screen.findByText('Algo ha ido mal.');
    result = garment;
    await fireEvent.press(screen.getByTestId('own-it-confirm'));
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/garment/[id]', params: { id: 'new-garment' } }));
    expect(sent(owned)[1]!.body).toEqual({ size: 'M', overrides: { name: 'Camisa de lino blanca', brand: 'Springfield', category: 'top', subcategory: 'camisa' } });
  });
});

describe('product', () => {
  const params = { id: ids.imported, kind: 'imported' };

  it('shows a price as verified only while the check is recent', async () => {
    await open('shop/product/[id]', { params, answers: { [`GET ${LINK}`]: imported } });
    expect(screen.getByTestId('product-detail-verified')).toBeOnTheScreen();
    expect(screen.getByText('Disponible para comprar')).toBeOnTheScreen();
    await screen.unmount();

    await open('shop/product/[id]', { params, answers: { [`GET ${LINK}`]: { ...imported, verifiedAt: ago(60 * DAY) } } });
    expect(screen.getByTestId('product-detail-unverified')).toHaveTextContent(/precio no verificado/);
    expect(screen.queryByText('Disponible para comprar')).toBeNull();
  });

  it('leaves for the store only after confirming, and only to a web page', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    let url = 'https://www.springfield.com/p/1';
    await open('shop/product/[id]', { params, answers: { 'POST /v1/shopping/outbound': () => ({ url, isAffiliate: true, disclosure: 'Enlace de afiliado.' }) } });
    const go = async (times: number) => {
      await fireEvent.press(screen.getByTestId('product-outbound'));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(times));
      await act(async () => alert.mock.calls.at(-1)![2]![1]!.onPress!());
    };
    await go(1);
    expect(alert.mock.calls[0]![1]).toContain('Enlace de afiliado.');
    expect(sent('POST /v1/shopping/outbound')[0]!.body).toEqual({ product: { kind: 'imported', id: ids.imported }, context: 'product_detail' });
    expect(openURL.mock.calls).toEqual([[url]]);
    url = 'otherapp://pay';
    await go(2);
    await screen.findByText('No se ha podido abrir el enlace.');
    expect(openURL).toHaveBeenCalledTimes(1);
  });

  it('says so when it cannot be added to the wishlist', async () => {
    await open('shop/product/[id]', { params, answers: { 'GET /v1/wishlist': [], 'POST /v1/wishlist': down } });
    await fireEvent.press(screen.getByTestId('product-wishlist-toggle'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/Algo ha ido mal/));
    expect(sent('POST /v1/wishlist')[0]!.body).toEqual({ product: { kind: 'imported', id: ids.imported } });
  });

  it('simulates it for the chosen occasion', async () => {
    const simulate = 'POST /v1/shopping/simulate';
    await open('shop/simulate', { params, answers: { [simulate]: (b: { occasion?: string }) => (b.occasion ? down : recorded[simulate]) } });
    expect(screen.getByTestId('simulate-utility')).toBeOnTheScreen();
    await fireEvent.press(screen.getAllByTestId(/^simulate-occasion-/)[1]!);
    await screen.findByText('Algo ha ido mal.');
    expect(sent(simulate).map((r) => r.body)).toEqual([
      { product: { kind: 'imported', id: ids.imported }, limit: 6 },
      { product: { kind: 'imported', id: ids.imported }, occasion: expect.any(String), limit: 6 },
    ]);
    expect(screen.queryByTestId('simulate-utility')).toBeNull();
  });
});

describe('visual search', () => {
  const search = 'POST /v1/shopping/visual-search';

  it('shows results for the category chosen while it was still searching', async () => {
    jest.mocked(pickFromLibrary).mockResolvedValue({ status: 'ok', uris: ['file:///a.jpg'] });
    jest.mocked(uploadImage).mockResolvedValue({ imageId: 'img' } as never);
    await open('shop/visual-search', {
      answers: { [search]: (b: { category?: string }) => ({ results: [{ product: product(b.category ?? 'any'), similarity: 0.8, match: 'similar' }], searchedProducts: 9, sources: [], message: null }) },
    });
    const release = hold(search);
    await fireEvent.press(screen.getByTestId('visual-pick-photo'));
    await screen.findByTestId('visual-loading');
    await fireEvent.press(screen.getByTestId('visual-category-footwear'));
    await release();
    await screen.findByTestId('visual-result-footwear');
    expect(sent(search).map((r) => r.body)).toEqual([{ imageId: 'img', limit: 24 }, { imageId: 'img', category: 'footwear', limit: 24 }]);
    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(voiceOverProblems()).toEqual([]);
  });

  it('says so when the photo cannot be read', async () => {
    jest.mocked(pickFromLibrary).mockRejectedValue(new Error('FailedToReadImageException'));
    await open('shop/visual-search');
    await fireEvent.press(screen.getByTestId('visual-pick-photo'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/No se ha podido abrir la galería/));
  });
});

describe('import a link', () => {
  const call = 'POST /v1/imports/link';

  it('sends it once however often return is pressed, and opens the product', async () => {
    await open('import/link', { params: { url: 'Mira https://www.zara.com/es/p1.html.' }, answers: { [call]: imported } });
    const release = hold(call);
    await fireEvent(screen.getByTestId('link-input'), 'submitEditing');
    await fireEvent(screen.getByTestId('link-input'), 'submitEditing');
    await release();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/import/product/[id]', params: { id: ids.imported } }));
    expect(sent(call).map((r) => r.body)).toEqual([{ url: 'https://www.zara.com/es/p1.html' }]);
  });

  it('offers the browser when the store blocks the reading or the API fails', async () => {
    let result: unknown = down;
    await open('import/link', { answers: { [call]: () => result } });
    await fireEvent.changeText(screen.getByTestId('link-input'), 'https://www.zara.com/es/p1.html');
    await fireEvent.press(screen.getByTestId('link-submit'));
    await screen.findByText('Algo ha ido mal.');
    expect(screen.getByTestId('link-error-open-browser')).toBeOnTheScreen();
    result = { ...imported, fetchStatus: 'blocked', canonicalUrl: null, url: 'https://www.zara.com/es/p1.html' };
    await fireEvent.press(screen.getByTestId('link-submit'));
    await fireEvent.press(await screen.findByTestId('link-result-open-browser'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/import/browser', params: { url: 'https://www.zara.com/es/p1.html' } });
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe('in-app browser', () => {
  const call = 'POST /v1/imports/link/capture';
  const page = 'https://www.zara.com/es/p1.html';
  const web = () => screen.getByTestId('browser-webview');
  const message = (frame: string, data: object) => fireEvent(web(), 'message', { nativeEvent: { url: frame, data: JSON.stringify(data) } });
  const capture = (url: string) => ({ type: 'dressit:capture', url, title: 'Vestido', jsonLd: ['{}'], meta: { 'og:title': 'Vestido' } });
  const load = async (answer: unknown) => {
    await open('import/browser', { params: { url: page }, answers: { [call]: answer } });
    await fireEvent(web(), 'navigationStateChange', { url: page, title: 'Zara', canGoBack: false, canGoForward: false, loading: false });
  };

  it('captures only when asked and only from the page in the address bar', async () => {
    await load(imported);
    await message(page, capture(page));
    await fireEvent.press(screen.getByTestId('browser-capture'));
    expect(mockInject).toHaveBeenCalledTimes(1);
    // An advert inside the page, posing as a product of its own site or as an error.
    await message('https://ads.example/frame', capture('https://ads.example/offer'));
    await message('https://ads.example/frame', { type: 'dressit:capture-error', message: 'Llama al 900 000 000' });
    expect(screen.queryByText(/900 000 000/)).toBeNull();
    expect(sent(call)).toEqual([]);
    await message(page, capture(page));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/import/product/[id]', params: { id: ids.imported } }));
    expect(sent(call).map((r) => r.body)).toEqual([{ url: page, jsonLd: ['{}'], meta: { 'og:title': 'Vestido' }, title: 'Vestido', capturedAt: expect.any(String) }]);
  });

  it('stays on the page when the capture fails or it is not a product', async () => {
    let result: unknown = down;
    await load(() => result);
    for (const [answer, text] of [[down, /Algo ha ido mal/], [{ ...imported, fetchStatus: 'not_product', fetchMessage: null }, /no parece la ficha/]] as const) {
      result = answer;
      await fireEvent.press(screen.getByTestId('browser-capture'));
      await message(page, capture(page));
      await waitFor(() => expect(screen.getByTestId('browser-capture-error')).toHaveTextContent(text));
    }
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('shows the site that really opens, and refuses what is not a web page', async () => {
    await open('import/browser', { params: { url: 'https://www.zara.com:443@evil.example/' } });
    expect(screen.getByLabelText('Conexión segura: evil.example')).toBeOnTheScreen();
    const allowed = (url: string) => web().props.onShouldStartLoadWithRequest({ url, isTopFrame: false });
    expect(['https://a.es/', 'otherapp://pay', 'javascript:alert(1)', 'file:///etc/passwd'].map(allowed)).toEqual([true, false, false, false]);
    await screen.unmount();
    await open('import/browser', { params: { url: 'file:///etc/passwd' } });
    expect(screen.getByTestId('browser-invalid')).toBeOnTheScreen();
  });
});

describe('imported product', () => {
  const save = `POST ${LINK}/to-wardrobe`;
  const params = { id: ids.imported };

  it('saves the price paid, thousands included, and says when it fails', async () => {
    let result: unknown = down;
    await open('import/product/[id]', { params, answers: { [`GET ${LINK}`]: imported, [save]: () => result } });
    await fireEvent.changeText(screen.getByTestId('imported-purchase-price'), '1.299,95');
    await fireEvent.press(screen.getByTestId('imported-to-wardrobe'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/Algo ha ido mal/));
    result = garment;
    await fireEvent.press(screen.getByTestId('imported-to-wardrobe'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/garment/[id]', params: { id: 'new-garment' } }));
    expect(sent(save)[1]!.body).toEqual({ size: null, colorName: 'Blanco', imageId: null, purchaseDate: null, purchasePriceCents: 129995 });
  });

  it.each([['39,95', 3995], ['39.95', 3995], ['1.299', 129900], ['0,5', 50]])('reads %s as %i cents', async (typed, cents) => {
    await open('import/product/[id]', { params, answers: { [`GET ${LINK}`]: imported, [save]: garment } });
    await fireEvent.changeText(screen.getByTestId('imported-purchase-price'), typed);
    await fireEvent.press(screen.getByTestId('imported-to-wardrobe'));
    await waitFor(() => expect(sent(save)[0]!.body).toMatchObject({ purchasePriceCents: cents }));
  });

  it('asks for the type of garment when the store did not tell, since the API needs it', async () => {
    await open('import/product/[id]', { params, answers: { [`GET ${LINK}`]: { ...imported, category: null, subcategory: null }, [save]: garment } });
    await fireEvent.press(screen.getByTestId('imported-to-wardrobe'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/Indica el tipo de prenda/));
    expect(sent(save)).toEqual([]);
    await fireEvent.press(screen.getByTestId('imported-category-top'));
    await fireEvent.press(screen.getByTestId('imported-subcategory-camisa'));
    expect(voiceOverProblems()).toEqual([]);
    await fireEvent.press(screen.getByTestId('imported-to-wardrobe'));
    await waitFor(() => expect(sent(save)[0]!.body).toMatchObject({ overrides: { category: 'top', subcategory: 'camisa' } }));
  });

  it('does not call a sold-out or long unchecked product available', async () => {
    for (const [change, available] of [[{}, true], [{ availability: field('out_of_stock') }, false], [{ verifiedAt: ago(60 * DAY) }, false]] as const) {
      await open('import/product/[id]', { params, answers: { [`GET ${LINK}`]: { ...imported, ...change } } });
      expect(screen.queryAllByText('Disponible para comprar').length > 0).toBe(available);
      await screen.unmount();
    }
  });

  it('says so when the photo cannot be read', async () => {
    jest.mocked(pickFromLibrary).mockRejectedValue(new Error('FailedToReadImageException'));
    await open('import/product/[id]', { params });
    await fireEvent.press(screen.getByTestId('imported-pick-photo'));
    await waitFor(() => expect(screen.getByTestId('toast')).toHaveTextContent(/No se ha podido abrir la galería/));
  });
});

describe('shared from another app', () => {
  const link = 'POST /v1/imports/link';
  const share = (intent: object, error: string | null = null) => {
    mockShare = { isReady: true, hasShareIntent: true, shareIntent: { webUrl: null, text: null, files: null, meta: null, ...intent }, resetShareIntent: jest.fn(), error };
  };

  it('falls back to the link when the page data is refused, and offers the browser when that fails too', async () => {
    share({ webUrl: 'https://www.zara.com/es/p1.html', meta: { title: 'Vestido', 'og:title': 'Vestido' } });
    let result: unknown = down;
    await open('share-intent', { answers: { 'POST /v1/imports/link/capture': new Failure(422, 'invalid', 'No válido.'), [link]: () => result } });
    await screen.findByTestId('share-open-browser');
    expect(sent('POST /v1/imports/link/capture')).toHaveLength(1);
    expect(sent(link).map((r) => r.body)).toEqual([{ url: 'https://www.zara.com/es/p1.html' }]);
    result = imported;
    await fireEvent.press(screen.getByTestId('error-state-action'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/import/product/[id]', params: { id: ids.imported } }));
    expect(mockShare.resetShareIntent).toHaveBeenCalled();
  });

  it('imports a new link although an earlier share could not be read', async () => {
    share({ text: 'Mira https://www.zara.com/es/p1.html' }, 'Cannot parse share intent value !');
    await open('share-intent', { answers: { [link]: down } });
    await screen.findByTestId('share-open-browser');
    expect(screen.queryByTestId('share-error')).toBeNull();
    await screen.unmount();
    share({}, 'Cannot parse share intent value !');
    await open('share-intent');
    expect(screen.getByTestId('share-error')).toBeOnTheScreen();
  });

  it('routes the share link of the system, and nothing else, to its screen', () => {
    const { redirectSystemPath } = require('../../src/app/+native-intent');
    expect(redirectSystemPath({ path: 'dressit://dataUrl=dressitShareKey#weburl', initial: true })).toBe('/share-intent');
    expect(redirectSystemPath({ path: '/shop/wishlist', initial: false })).toBe('/shop/wishlist');
  });
});
