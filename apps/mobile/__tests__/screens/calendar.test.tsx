/**
 * The outfit calendar screen against a mocked API (`fetch`): loading, the avatar banner, looks on the
 * avatar (worn solid, planned faded, pending shimmer), the garment fallback, the day sheet and its actions.
 */
import type { CalendarDayDto, CalendarLookDto, CalendarLooksResponse } from '@dressit/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastProvider } from '@/components/ui';
import { addDays, rangeDays, today as deviceToday } from '@/lib/dates';
import { ThemeProvider } from '@/theme';

import { garment, outfit } from '../fixtures';

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true, setParams: jest.fn(), dismiss: jest.fn() };

jest.mock('expo-router', () => ({
  ...require('../routerMocks').routerComponents(() => mockRouter),
  useRouter: () => mockRouter,
  router: mockRouter,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
  useFocusEffect: () => {},
}));

jest.mock('react-native-gesture-handler', () => {
  const RN = require('react-native');
  return { GestureDetector: ({ children }: { children: ReactElement }) => children, usePanGesture: () => ({}), ScrollView: RN.ScrollView, GestureHandlerRootView: RN.View };
});

const TODAY = deviceToday();
const img = (id: string) => ({ id, url: `https://api.test/v1/images/${id}?v=original`, thumbUrl: `https://api.test/v1/images/${id}?v=thumb`, width: 300, height: 720, isCutout: true, license: 'user_owned' as const, attribution: null });
const withImages = (id: string, name: string | null = null) =>
  outfit({
    id,
    name,
    items: [
      { slot: 'base', garment: garment({ id: `${id}-top`, name: 'Camisa Oxford', image: img(`${id}-top-img`) }), candidateProduct: null },
      { slot: 'bottom', garment: garment({ id: `${id}-bottom`, name: 'Vaquero', category: 'bottom', subcategory: 'vaquero', image: img(`${id}-bottom-img`) }), candidateProduct: null },
    ],
  });

function look(outfitId: string, over: Partial<CalendarLookDto> = {}): CalendarLookDto {
  return { outfitId, planId: null, usageId: null, outfit: withImages(outfitId, `Look ${outfitId}`), render: { status: 'none', image: null, generationId: null, error: null }, ...over };
}

type Scenario = { avatarReady: boolean; render: CalendarLookDto['render']; pending: number };
let scenario: Scenario;
let calendarResponse: Promise<void> | undefined;
const calls: Array<{ method: string; url: string; body?: unknown }> = [];

/** Today worn, tomorrow planned, yesterday a garment logged alone. */
function calendarFor(from: string, to: string): CalendarLooksResponse {
  const days: CalendarDayDto[] = rangeDays(from, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1).map((date) => ({ date, worn: [], wornGarments: [], planned: [], events: [] }));
  for (const d of days) {
    if (d.date === TODAY) d.worn = [look('worn', { usageId: 'u1', render: scenario.render })];
    if (d.date === addDays(TODAY, 1)) {
      d.planned = [look('plan', { planId: 'p1', render: scenario.render })];
      d.events = [{ id: 'e1', source: 'manual', title: 'Cena con amigos', occasion: 'cena', startsAt: `${d.date}T19:30:00Z`, endsAt: null, isOutdoor: false, locationName: null }];
    }
    if (d.date === addDays(TODAY, -1)) d.wornGarments = [garment({ id: 'loose', name: 'Jersey gris', image: img('loose-img') })];
  }
  return {
    from,
    to,
    today: TODAY,
    days,
    stats: { streak: 7, bestStreak: 12, loggedToday: true, loggedThisMonth: 5, mostWorn: null },
    avatar: scenario.avatarReady ? { ready: true, missing: null, rendering: true } : { ready: false, missing: 'photo', rendering: false },
    pending: scenario.pending,
  };
}

beforeEach(() => {
  calendarResponse = undefined;
  calls.length = 0;
  mockRouter.push.mockClear();
  scenario = { avatarReady: false, render: { status: 'none', image: null, generationId: null, error: null }, pending: 0 };
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push({ method, url: url.pathname + url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.pathname === '/v1/calendar/looks') {
      if (calendarResponse) await calendarResponse;
      return json(calendarFor(url.searchParams.get('from')!, url.searchParams.get('to')!));
    }
    if (url.pathname.endsWith('/wear')) return json(withImages('plan'));
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.pathname === '/v1/weather/day') return json({ error: { code: 'bad_request', message: 'Configura tu ciudad.' } }, 400);
    return json({ error: { code: 'not_found', message: `Sin fixture: ${url.pathname}` } }, 404);
  }) as unknown as typeof fetch;
});

async function renderScreen(ui: ReactElement) {
  // No garbage-collection timers (a settled mutation would otherwise keep Jest alive for 5 minutes).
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

const Calendar = () => {
  const Screen = require('@/app/(app)/(tabs)/calendario/index').default;
  return <Screen />;
};

describe('calendar screen', () => {
  it('shows the streak, the month and, without an avatar, the garments and an invitation to create it', async () => {
    // Keep the response pending until the loading state has actually been observed.
    let release!: () => void;
    calendarResponse = new Promise<void>((resolve) => { release = resolve; });
    await renderScreen(<Calendar />);
    expect(screen.getByTestId('calendar-skeleton')).toBeOnTheScreen();
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByTestId(`calendar-day-${TODAY}`)).toBeOnTheScreen());
    expect(screen.getByTestId('calendar-streak-count')).toHaveTextContent('7');
    expect(screen.getByTestId('calendar-avatar-banner')).toBeOnTheScreen();
    fireEvent.press(screen.getByTestId('calendar-avatar-setup'));
    expect(mockRouter.push).toHaveBeenCalledWith('/profile/avatar');
    // No avatar image: the look is drawn with the garment cut-outs.
    expect(screen.getByTestId(`calendar-day-${TODAY}-look-doll`)).toBeOnTheScreen();
    expect(screen.getByTestId(`calendar-day-${TODAY}`).props.accessibilityLabel).toMatch(/look puesto: Look worn/);
    // Requests the whole month grid, and prefetches the neighbours without starting renders.
    const gets = calls.filter((c) => c.url.startsWith('/v1/calendar/looks'));
    expect(gets.some((c) => !c.url.includes('render=0'))).toBe(true);
    await waitFor(() => expect(calls.filter((c) => c.url.includes('render=0'))).toHaveLength(2));
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('shows the looks on the avatar: worn solid, planned with the dashed mark, a shimmer while being prepared', async () => {
    scenario = { avatarReady: true, render: { status: 'pending', image: { ...img('render-1'), generatedBy: 'FLUX.2 klein 4B (MLX)' }, generationId: 'j1', error: null }, pending: 1 };
    await renderScreen(<Calendar />);
    await waitFor(() => expect(screen.getByTestId(`calendar-day-${TODAY}-look-image`)).toBeOnTheScreen());
    expect(screen.queryByTestId('calendar-avatar-banner')).toBeNull();
    expect(screen.getByTestId(`calendar-day-${TODAY}-look-pending`)).toBeOnTheScreen();
    const tomorrow = addDays(TODAY, 1);
    if (tomorrow.slice(0, 7) === TODAY.slice(0, 7)) {
      expect(screen.getByTestId(`calendar-day-${tomorrow}-planned`)).toBeOnTheScreen();
      expect(screen.getByTestId(`calendar-day-${tomorrow}`).props.accessibilityLabel).toMatch(/look planificado: Look plan, preparando la imagen/);
    }
    // The cell uses the small stored thumbnail, cached by image id.
    const image = screen.getByTestId(`calendar-day-${TODAY}-look-image`);
    expect(JSON.stringify(image.props.source)).toContain('v=thumb');
  });

  it('switches to the week list and opens a day: mark the planned look as worn', async () => {
    scenario = { avatarReady: true, render: { status: 'ready', image: img('render-2'), generationId: 'j2', error: null }, pending: 0 };
    await renderScreen(<Calendar />);
    await waitFor(() => expect(screen.getByTestId(`calendar-day-${TODAY}`)).toBeOnTheScreen());
    fireEvent.press(screen.getByTestId('calendar-view-week'));
    await waitFor(() => expect(screen.getByTestId('calendar-week')).toBeOnTheScreen());
    const tomorrow = addDays(TODAY, 1);
    // Tomorrow may be in next week (today is Sunday): go there.
    if (!screen.queryByTestId(`calendar-day-${tomorrow}`)) fireEvent.press(screen.getByTestId('calendar-next'));
    await waitFor(() => expect(screen.getByTestId(`calendar-day-${tomorrow}`)).toBeOnTheScreen());
    expect(screen.getByText(/Cena con amigos/)).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId(`calendar-day-${tomorrow}`));
    await waitFor(() => expect(screen.getByTestId('calendar-sheet')).toBeOnTheScreen());
    expect(screen.getByTestId('calendar-sheet-figure-image')).toBeOnTheScreen();
    expect(screen.getByTestId('calendar-sheet-events')).toBeOnTheScreen();
    // A future day can't be marked as worn yet; it can be changed or removed.
    expect(screen.queryByTestId('calendar-sheet-wear')).toBeNull();
    fireEvent.press(screen.getByTestId('calendar-sheet-remove'));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/v1/planner/p1')).toBe(true));
  });

  it('logs a past planned look as worn from the day sheet', async () => {
    scenario = { avatarReady: true, render: { status: 'ready', image: img('render-3'), generationId: 'j3', error: null }, pending: 0 };
    // Yesterday planned and not logged: "¿te lo pusiste?"
    const original = calendarFor;
    const yesterday = addDays(TODAY, -1);
    (globalThis.fetch as jest.Mock).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      calls.push({ method, url: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.pathname === '/v1/calendar/looks') {
        const data = original(url.searchParams.get('from')!, url.searchParams.get('to')!);
        for (const d of data.days) if (d.date === yesterday) d.planned = [look('missed', { planId: 'p9', render: scenario.render })];
        return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/wear')) return new Response(JSON.stringify(withImages('missed')), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ error: { code: 'not_found', message: 'x' } }), { status: 404 });
    });
    await renderScreen(<Calendar />);
    if (yesterday.slice(0, 7) !== TODAY.slice(0, 7)) fireEvent.press(screen.getByTestId('calendar-prev'));
    await waitFor(() => expect(screen.getByTestId(`calendar-day-${yesterday}`)).toBeOnTheScreen());
    fireEvent.press(screen.getByTestId(`calendar-day-${yesterday}`));
    await waitFor(() => expect(screen.getByTestId('calendar-sheet-wear')).toBeOnTheScreen());
    fireEvent.press(screen.getByTestId('calendar-sheet-wear'));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/v1/outfits/missed/wear')).toBe(true));
    expect(calls.find((c) => c.url === '/v1/outfits/missed/wear')!.body).toEqual({ date: yesterday });
  });

  it('shows an error with a retry when the calendar cannot load', async () => {
    (globalThis.fetch as jest.Mock).mockImplementation(async () => new Response(JSON.stringify({ error: { code: 'internal', message: 'Ha ocurrido un error inesperado.' } }), { status: 500 }));
    await renderScreen(<Calendar />);
    await waitFor(() => expect(screen.getByTestId('error-state')).toBeOnTheScreen(), { timeout: 8000 });
  });
});
