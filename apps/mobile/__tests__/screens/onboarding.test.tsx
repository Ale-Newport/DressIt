/**
 * Onboarding flow: step navigation (next/back/skip), partial saves, resume from the progress kept
 * on the device, the AI consent mapping and the finish. Network is mocked at `fetch`.
 */
import type { ConsentDto, ConsentKind, PreferencesDto } from '@dressit/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { progressKey } from '@/components/onboarding/progress';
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

jest.mock('react-native-gesture-handler', () => ({ GestureDetector: ({ children }: { children: ReactElement }) => children, usePanGesture: () => ({}) }));

const KEY = progressKey((me as { id: string }).id);
const DEFAULT_PREFS: PreferencesDto = {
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

let prefs: PreferencesDto;
let consents: ConsentDto[];
let calls: Array<{ method: string; path: string; body: unknown }>;

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(async () => {
  prefs = { ...DEFAULT_PREFS };
  consents = [];
  calls = [];
  await AsyncStorage.clear();
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const path = url.pathname;
    calls.push({ method, path, body });
    if (path === '/v1/me' && method === 'GET') return json(me);
    if (path === '/v1/me/preferences') {
      if (method === 'PUT') prefs = { ...prefs, ...(body as Partial<PreferencesDto>) };
      return json(prefs);
    }
    if (path === '/v1/me/consents') return json(consents);
    const consent = /^\/v1\/me\/consents\/(\w+)$/.exec(path);
    if (consent && method === 'PUT') {
      const c: ConsentDto = { kind: consent[1] as ConsentKind, granted: (body as { granted: boolean }).granted, version: '1', updatedAt: new Date().toISOString() };
      consents = [...consents.filter((x) => x.kind !== c.kind), c];
      return json(c);
    }
    if (path === '/v1/me/onboarding/complete') return json({ ...me, onboardingCompleted: true });
    if (path === '/v1/me/avatar') return json({ face: null, body: null, attestedSelf: false, attestedAdult: false, ready: false, updatedAt: null, bases: [] });
    if (path === '/v1/geo/search') return json([]);
    return json({ error: { code: 'not_found', message: `Sin fixture: ${path}` } }, 404);
  }) as unknown as typeof fetch;
});

const putsTo = (path: string) => calls.filter((c) => c.method === 'PUT' && c.path === path);

async function saveStep(step: string, extra: Record<string, unknown> = {}) {
  await AsyncStorage.setItem(KEY, JSON.stringify({ v: 1, step, draft: {}, dirty: [], ai: null, savedAt: '2026-11-29T10:00:00.000Z', ...extra }));
}

async function renderOnboarding() {
  const Onboarding = require('@/app/onboarding/index').default;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  client.setQueryData(['me'], me);
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <ThemeProvider>
        <QueryClientProvider client={client}>
          <ToastProvider>
            <Onboarding />
          </ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('onboarding flow', () => {
  it('starts with the style photos, saves the answer when continuing and keeps it when going back', async () => {
    await renderOnboarding();
    expect(await screen.findByTestId('onboarding-step-styles')).toBeOnTheScreen();
    expect(screen.getByTestId('onboarding-progress')).toHaveAccessibilityValue({ min: 1, max: 11, now: 1 });

    await fireEvent.press(screen.getByTestId('pref-style-casual'));
    expect(screen.getByTestId('pref-style-casual')).toBeChecked();

    await fireEvent.press(screen.getByTestId('onboarding-next'));
    expect(await screen.findByTestId('onboarding-step-colors')).toBeOnTheScreen();
    await waitFor(() => expect(putsTo('/v1/me/preferences')).toEqual([expect.objectContaining({ body: { preferredStyles: ['casual'] } })]));

    // The step is remembered on the device.
    await waitFor(async () => expect(JSON.parse((await AsyncStorage.getItem(KEY))!)).toMatchObject({ step: 'colors', draft: { preferredStyles: ['casual'] } }));

    await fireEvent.press(screen.getByTestId('onboarding-back'));
    expect(await screen.findByTestId('onboarding-step-styles')).toBeOnTheScreen();
    expect(screen.getByTestId('pref-style-casual')).toBeChecked();
  });

  it('"Saltar" moves on without sending anything', async () => {
    await renderOnboarding();
    await screen.findByTestId('onboarding-step-styles');
    await fireEvent.press(screen.getByTestId('onboarding-skip'));
    expect(await screen.findByTestId('onboarding-step-colors')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('onboarding-skip'));
    expect(await screen.findByTestId('onboarding-step-fit')).toBeOnTheScreen();
    expect(putsTo('/v1/me/preferences')).toEqual([]);
  });

  it('resumes on the saved step with the saved answers and retries the unsaved ones', async () => {
    await saveStep('brands', { draft: { favoriteBrands: ['Zara', 'Mi Marca'] }, dirty: ['favoriteBrands'] });
    await renderOnboarding();
    expect(await screen.findByTestId('onboarding-step-brands')).toBeOnTheScreen();
    expect(screen.getByTestId('brand-zara')).toBeChecked();
    expect(screen.getByTestId('brand-mimarca')).toBeChecked();
    expect(screen.getByTestId('onboarding-progress')).toHaveAccessibilityValue({ min: 1, max: 11, now: 5 });

    await fireEvent.press(screen.getByTestId('brand-mango'));
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    expect(await screen.findByTestId('onboarding-step-budget')).toBeOnTheScreen();
    await waitFor(() => expect(putsTo('/v1/me/preferences')[0]?.body).toEqual({ favoriteBrands: ['Zara', 'Mi Marca', 'Mango'] }));
  });

  it('adds a brand that is not in the list', async () => {
    await saveStep('brands');
    await renderOnboarding();
    await screen.findByTestId('onboarding-step-brands');
    await fireEvent.changeText(screen.getByTestId('pref-brand-input'), 'Sita Murt');
    await fireEvent.press(screen.getByTestId('pref-brand-add'));
    expect(screen.getByTestId('brand-sitamurt')).toBeChecked();
  });

  it('sizes are picked on the ruler and saved', async () => {
    await saveStep('sizes');
    await renderOnboarding();
    await screen.findByTestId('onboarding-step-sizes');
    expect(screen.getByTestId('size-top-value')).toHaveTextContent('Sin indicar');
    // The ruler marks are hidden from screen readers (the ruler is one adjustable element).
    await fireEvent.press(screen.getByTestId('size-top-M', { includeHiddenElements: true }));
    expect(screen.getByTestId('size-top-value')).toHaveTextContent('M');
    await fireEvent(screen.getByTestId('size-shoes'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(screen.getByTestId('size-shoes-value')).toHaveTextContent('34');
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() => expect(putsTo('/v1/me/preferences')[0]?.body).toEqual({ sizes: { top: 'M', shoes: '34' } }));
  });

  it('budget range moves by stops and shows a readable label', async () => {
    await saveStep('budget');
    await renderOnboarding();
    await screen.findByTestId('onboarding-step-budget');
    expect(screen.getByTestId('budget-label')).toHaveTextContent('Cualquier precio');
    await fireEvent(screen.getByTestId('budget-slider-high'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(screen.getByTestId('budget-label')).toHaveTextContent('Hasta 400 €');
    await fireEvent(screen.getByTestId('budget-slider-low'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(screen.getByTestId('budget-label')).toHaveTextContent('10 € – 400 €');
  });

  it('the AI step starts with nothing selected; its main button grants what it names (external search stays off)', async () => {
    await saveStep('ai');
    await renderOnboarding();
    expect(await screen.findByTestId('onboarding-step-ai')).toBeOnTheScreen();
    for (const kind of ['photo_processing', 'ai_image_generation', 'avatar', 'visual_search_external']) {
      expect(screen.getByTestId(`ai-consent-${kind}`).props.value).toBe(false);
    }
    expect(screen.queryByTestId('onboarding-next')).toBeNull();
    expect(screen.getByTestId('onboarding-ai-accept')).toHaveTextContent('Activar reconocimiento, fotos de estudio y avatar');

    await fireEvent.press(screen.getByTestId('onboarding-ai-accept'));
    expect(await screen.findByTestId('onboarding-step-avatar')).toBeOnTheScreen();
    const granted = calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/v1/me/consents/'));
    expect(granted.map((c) => [c.path.split('/').pop(), c.body])).toEqual([
      ['photo_processing', { granted: true }],
      ['ai_image_generation', { granted: true }],
      ['avatar', { granted: true }],
    ]);
  });

  it('only the switches the user turns on are granted; "Ahora no" withdraws earlier grants', async () => {
    await saveStep('ai');
    await renderOnboarding();
    await screen.findByTestId('onboarding-step-ai');
    await fireEvent(screen.getByTestId('ai-consent-photo_processing'), 'valueChange', true);
    await fireEvent(screen.getByTestId('ai-consent-avatar'), 'valueChange', true);
    // Without image generation the try-on (avatar) can't work either.
    expect(screen.getByTestId('ai-consent-avatar').props.value).toBe(false);
    expect(screen.getByTestId('onboarding-ai-accept')).toHaveTextContent('Sí, activar');
    await fireEvent.press(screen.getByTestId('onboarding-ai-accept'));
    await screen.findByTestId('onboarding-step-avatar');
    expect(calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/v1/me/consents/')).map((c) => c.path.split('/').pop())).toEqual(['photo_processing']);

    // Back to the AI step and decline: what was granted is withdrawn.
    await fireEvent.press(screen.getByTestId('onboarding-back'));
    await screen.findByTestId('onboarding-step-ai');
    calls = [];
    await fireEvent.press(screen.getByTestId('onboarding-skip'));
    await screen.findByTestId('onboarding-step-avatar');
    expect(calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body])).toEqual([['/v1/me/consents/photo_processing', { granted: false }]]);
  });

  it('finishes: saves pending answers, completes onboarding and clears the saved progress', async () => {
    await saveStep('done', { draft: { preferredStyles: ['minimalista'] }, dirty: ['preferredStyles'] });
    await renderOnboarding();
    expect(await screen.findByTestId('onboarding-done')).toBeOnTheScreen();
    expect(screen.getByText('Todo listo, Lucía')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('onboarding-finish'));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/v1/me/onboarding/complete')).toBe(true));
    expect(putsTo('/v1/me/preferences')[0]?.body).toEqual({ preferredStyles: ['minimalista'] });
    await waitFor(async () => expect(await AsyncStorage.getItem(KEY)).toBeNull());
  });
});
