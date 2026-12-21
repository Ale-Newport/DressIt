/**
 * Perfil: the «Fotos de catálogo» setting (standard or max-quality studio photos). It only exists on a
 * server that hosts the max-quality model, and it is saved in the user's preferences.
 */
import type { CatalogPhotoServiceStatusDto, PreferencesDto } from '@dressit/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastProvider } from '@/components/ui';
import { ThemeProvider } from '@/theme';

import me from '../api-fixtures/me.json';

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true, setParams: jest.fn(), dismiss: jest.fn() };
jest.mock('expo-router', () => ({
  ...require('../routerMocks').routerComponents(() => mockRouter),
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

const PREFS: PreferencesDto = {
  preferredStyles: [],
  favoriteColors: [],
  avoidedColors: [],
  fitPreferences: {},
  sizes: {},
  favoriteBrands: [],
  budget: { minEur: null, maxEur: null },
  sustainability: { secondHand: false, prioritizeSustainable: false },
  usualContexts: [],
  priorities: { comfort: 1 / 3, elegance: 1 / 3, practicality: 1 / 3 },
  dayWindow: { start: '08:00', end: '20:00' },
  temperatureSensitivity: 0,
  studioPhotoQuality: 'standard',
};

const status = (maxQuality: Partial<NonNullable<CatalogPhotoServiceStatusDto['maxQuality']>>): CatalogPhotoServiceStatusDto => ({
  auto: true,
  search: [],
  generation: [],
  webImages: 'link_preview',
  limits: { searchesPerDay: 40, generationsPerDay: 20, monthlyBudgetCents: 0, maxAttempts: 3 },
  maxQuality: { configured: true, available: true, model: 'Qwen-Image-Edit-2511', minutes: 5, ...maxQuality },
});

let photoStatus: CatalogPhotoServiceStatusDto;
let prefs: PreferencesDto;
const calls: Array<{ method: string; url: string; body: unknown }> = [];

beforeEach(() => {
  calls.length = 0;
  prefs = { ...PREFS };
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url, body });
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (/\/v1\/me$/.test(url)) return ok(me);
    if (/\/v1\/catalog-photos\/status$/.test(url)) return ok(photoStatus);
    if (/\/v1\/me\/preferences$/.test(url)) {
      if (method === 'PUT') prefs = { ...prefs, ...(body as Partial<PreferencesDto>) };
      return ok(prefs);
    }
    return new Response(JSON.stringify({ error: { code: 'not_found', message: `Sin fixture: ${method} ${url}` } }), { status: 404 });
  }) as unknown as typeof fetch;
});

async function renderScreen(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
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

const Perfil = () => {
  const Screen = require('@/app/(app)/profile/index').default;
  return <Screen />;
};

describe('Perfil: catalogue photo quality', () => {
  it('does not show the setting on a server without the max-quality model', async () => {
    photoStatus = status({ configured: false, available: false, model: null });
    await renderScreen(<Perfil />);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/v1/catalog-photos/status'))).toBe(true));
    await waitFor(() => expect(screen.getByTestId('perfil-logout')).toBeOnTheScreen());
    expect(screen.queryByTestId('perfil-photo-quality')).toBeNull();
    // Nothing to bind: the preferences are not even fetched for it.
    expect(calls.some((c) => c.url.endsWith('/v1/me/preferences'))).toBe(false);
  });

  it('shows the user’s choice with what it costs in time, and saves «Máxima calidad»', async () => {
    photoStatus = status({});
    await renderScreen(<Perfil />);
    expect(await screen.findByTestId('perfil-photo-quality')).toBeOnTheScreen();
    expect(screen.getByText(/unos 5 min por prenda/)).toBeOnTheScreen();
    expect(screen.queryByTestId('perfil-photo-quality-unavailable')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('perfil-photo-quality-standard')).toHaveProp('accessibilityState', { selected: true }));
    await fireEvent.press(screen.getByTestId('perfil-photo-quality-max'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ studioPhotoQuality: 'max' }));
    await waitFor(() => expect(screen.getByTestId('perfil-photo-quality-max')).toHaveProp('accessibilityState', { selected: true }));
  });

  it('warns when the server hosts it but cannot make it right now', async () => {
    photoStatus = status({ available: false });
    await renderScreen(<Perfil />);
    expect(await screen.findByTestId('perfil-photo-quality-unavailable')).toBeOnTheScreen();
    expect(screen.getByText(/se harán en estándar/)).toBeOnTheScreen();
  });
});
