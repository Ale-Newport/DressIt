/**
 * What the looks, calendar, planner, trips and event screens do when they are used: what reaches the API
 * and what the user sees, also when it fails. The day is fixed to the one the answers were recorded on.
 */
import type { CalendarDayDto, CalendarLookDto, CalendarLooksResponse, GarmentDto, OutfitDto, PlannerDayDto, RecommendationResponse, TripDto } from '@dressit/shared';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, type AlertButton, FlatList, StyleSheet } from 'react-native';

import { DayContent } from '@/components/planner/DayContent';
import { rangeDays, today } from '@/lib/dates';
import { ThemeProvider } from '@/theme';

import { Failure, ids, mockRouter, recorded, renderScreen, requests, sent, settled as fetched, voiceOverProblems } from '../screenHarness';

jest.mock('expo-router', () => require('../screenHarness').mockExpoRouter());
const mockGate = { allow: jest.fn(() => true), handleError: jest.fn(() => false), openPaywall: jest.fn() };
jest.mock('@/state/premium', () => ({ usePremiumGate: () => mockGate }));

// The screens are big and these files run in parallel: on a busy machine a second is not enough.
configure({ asyncUtilTimeout: 5000 });
jest.setTimeout(20_000);

const TODAY = '2026-12-25';
const REC = 'POST /v1/outfits/recommendations';
const recommendations = recorded[REC] as unknown as RecommendationResponse;
const [lookA, lookB] = recommendations.outfits as [OutfitDto, OutfitDto];
const garments = (recorded['/v1/garments?limit=12'] as unknown as { items: GarmentDto[] }).items;
const trip = (recorded['/v1/trips'] as unknown as TripDto[])[0]!;
const planned = (recorded['/v1/planner?from=2026-12-22&to=2027-01-04'] as unknown as PlannerDayDto[]).find((d) => d.date === '2026-12-26')!;
const plan = planned.plans[0]!;
const down = (message: string) => new Failure(500, 'internal', message);

/** Nothing loading, and the answers already drawn. */
async function settled() {
  await fetched();
  await act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
}
const load = (route: string) => require(`../../src/app/(app)/${route}`).default as () => React.JSX.Element;
async function open(route: string, opts: Parameters<typeof renderScreen>[1] = {}) {
  const Screen = load(route);
  await renderScreen(<Screen />, opts);
  await settled();
}
const press = async (id: string) => fireEvent.press(await screen.findByTestId(id, { includeHiddenElements: true }));
const toast = (message: string | RegExp) => waitFor(() => expect(within(screen.getByTestId('toast')).getByText(message)).toBeOnTheScreen());
/** Keeps the requests whose URL contains `part` on their way until the returned function is called. */
function hold(part: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const answer = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (String(input).includes(part)) await gate;
    return answer(input, init);
  }) as typeof fetch;
  return () => act(async () => { release(); });
}

let alert: jest.SpyInstance;
beforeAll(() => {
  // Only the date is fixed: requests, animations and waits keep the real timers.
  jest.useFakeTimers({
    now: new Date(2026, 11, 25, 10, 0),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
});
afterAll(() => { jest.useRealTimers(); });
beforeEach(() => {
  mockGate.allow.mockReset().mockReturnValue(true);
  mockGate.handleError.mockReset().mockReturnValue(false);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });
/** Accepts the system alert on screen. */
const confirm = () => act(async () => { (alert.mock.lastCall![2] as AlertButton[]).find((b) => b.style === 'destructive')!.onPress!(); });

describe('Hoy', () => {
  const HOME = '(tabs)/(hoy)/index';
  const openHome = async (answers: Record<string, unknown> = {}) => {
    await open(HOME, { answers });
    await screen.findByTestId('home-outfit-0-wear');
    await settled();
  };

  it('logs a look as worn today, and says so when it could not', async () => {
    await openHome({ [`POST /v1/outfits/${lookA.id}/wear`]: down('No se ha podido anotar.') });
    await press('home-outfit-0-wear');
    await toast('No se ha podido anotar.');
    expect(sent(`POST /v1/outfits/${lookA.id}/wear`)[0]!.body).toEqual({ date: TODAY });
    expect(screen.getByTestId('home-outfit-0-wear')).toBeEnabled();
  });

  it('starts from the first look when the occasion changes', async () => {
    const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    await openHome();
    await fireEvent(screen.getByTestId('home-outfit-0'), 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 5000, y: 0 } } });
    await press('home-occasion-cena');
    await waitFor(() => expect(sent(REC).at(-1)!.body).toMatchObject({ date: TODAY, occasion: 'cena' }));
    expect(scroll).toHaveBeenCalledWith({ offset: 0, animated: false });
  });

  it('opens the swap sheet on a part the look has, and swaps once', async () => {
    const asked: string[] = [];
    const alternatives = recorded[`/v1/outfits/${ids.outfit}/alternatives?slot=base`] as unknown as { alternatives: Array<{ garment: GarmentDto }> };
    const list = (_: unknown, url: URL) => { asked.push(url.searchParams.get('slot')!); return alternatives; };
    const noCoat = { ...lookB, items: lookB.items.filter((i) => i.slot !== 'outer') };
    await openHome({
      [REC]: { ...recommendations, outfits: [lookA, noCoat] },
      [`GET /v1/outfits/${lookA.id}/alternatives`]: list,
      [`GET /v1/outfits/${lookB.id}/alternatives`]: list,
      [`POST /v1/outfits/${lookB.id}/swap`]: down('Esa prenda no está disponible.'),
    });
    await press('home-outfit-0-swap');
    await press('alt-slot-outer');
    await settled();
    await press('alternatives-sheet-close');
    asked.length = 0;

    await press('home-outfit-1-swap');
    await settled();
    expect(asked).toEqual([lookB.items[0]!.slot]);
    const release = hold('/swap');
    await press(`alt-${alternatives.alternatives[0]!.garment.id}`);
    await settled();
    await press(`alt-${alternatives.alternatives[0]!.garment.id}`);
    await release();
    await waitFor(() => expect(screen.getAllByText('Esa prenda no está disponible.').length).toBeGreaterThan(0));
    expect(sent(`POST /v1/outfits/${lookB.id}/swap`)).toHaveLength(1);

    // The failure belongs to that look, not to the next one opened.
    await press('alternatives-sheet-close');
    await press('home-outfit-0-swap');
    await settled();
    expect(within(screen.getByTestId('alternatives-sheet')).queryByText('Esa prenda no está disponible.')).toBeNull();
  });

  it('discards a look with its reasons', async () => {
    await openHome({ [`POST /v1/outfits/${lookA.id}/feedback`]: { ...lookA, status: 'rejected' } });
    // On the last look: the dots must still mark one when there is one look less.
    await fireEvent(screen.getByTestId('home-outfit-0'), 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 3 * 760, y: 0 } } });
    await press('home-outfit-0-reject');
    expect(voiceOverProblems()).toEqual([]);
    await press('reject-reason-colores');
    await press('reject-submit');
    await waitFor(() => expect(screen.queryByTestId('reject-sheet')).toBeNull());
    expect(sent(`POST /v1/outfits/${lookA.id}/feedback`)[0]!.body).toEqual({ action: 'reject', reasons: ['colores'] });
    expect(screen.queryAllByTestId(/^home-outfit-\d$/)).toHaveLength(recommendations.outfits.length - 1);
    const dots = screen.getByLabelText('Look 3 de 3').children as unknown as Array<{ props: { style: unknown } }>;
    expect(dots.map((d) => StyleSheet.flatten(d.props.style as never) as { width: number }).map((d) => d.width)).toEqual([6, 6, 16]);
  });

  it('marks a dirty garment and asks for looks without it', async () => {
    const garment = lookA.items[0]!.garment!;
    await openHome({ [`POST /v1/garments/${garment.id}/status`]: { ...garment, status: 'laundry' } });
    await press('home-outfit-0-more');
    await press(`home-unavailable-pick-${garment.id}`);
    expect(voiceOverProblems()).toEqual([]);
    const release = hold('/status');
    await press('home-unavailable-laundry');
    await settled();
    await press('home-unavailable-stored');
    await release();
    await waitFor(() => expect(sent(REC).at(-1)!.body).toMatchObject({ exclude: [garment.id] }));
    expect(sent(`POST /v1/garments/${garment.id}/status`).map((r) => r.body)).toEqual([expect.objectContaining({ status: 'laundry' })]);
  });
});

describe('Calendario', () => {
  const CALENDAR = '(tabs)/calendario/index';
  const asLook = (outfit: OutfitDto, over: Partial<CalendarLookDto>): CalendarLookDto => ({ outfitId: outfit.id, planId: null, usageId: null, outfit, render: { status: 'none', image: null, generationId: null, error: null }, ...over });
  /** Any range asked for, empty but for `edit`. */
  const days = (edit: (day: CalendarDayDto) => void = () => {}) => (_: unknown, url: URL): CalendarLooksResponse => {
    const from = url.searchParams.get('from')!;
    const to = url.searchParams.get('to')!;
    const list = rangeDays(from, 42).filter((d) => d <= to).map((date): CalendarDayDto => ({ date, worn: [], wornGarments: [], planned: [], events: [] }));
    list.forEach(edit);
    return { from, to, today: TODAY, days: list, stats: { streak: 0, bestStreak: 0, loggedToday: false, loggedThisMonth: 0, mostWorn: null }, avatar: { ready: false, missing: 'photo', rendering: false }, pending: 0 };
  };

  it('comes back from the week to the month it was showing', async () => {
    await open(CALENDAR, { answers: { 'GET /v1/calendar/looks': days() } });
    // November 2026 starts on a Sunday: its first week starts in October.
    await press('calendar-prev');
    expect(screen.getByTestId('calendar-title')).toHaveTextContent('Noviembre de 2026');
    await press('calendar-view-week');
    await press('calendar-view-month');
    expect(screen.getByTestId('calendar-title')).toHaveTextContent('Noviembre de 2026');
  });

  it('offers Premium instead of an error when the week suggestions are not in the plan', async () => {
    const locked = new Failure(402, 'premium_required', 'Forma parte de Premium.');
    await open(CALENDAR, { answers: { 'GET /v1/calendar/looks': days(), 'POST /v1/planner/suggest-week': locked } });
    mockGate.handleError.mockReturnValue(true);
    await press('calendar-suggest');
    await waitFor(() => expect(mockGate.handleError).toHaveBeenCalledWith(expect.objectContaining({ status: 402 }), 'planner'));
    expect(sent('POST /v1/planner/suggest-week')[0]!.body).toEqual({ from: TODAY, days: 10 });
    expect(screen.queryByTestId('toast')).toBeNull();
    mockGate.allow.mockReturnValue(false);
    await press('calendar-suggest');
    expect(sent('POST /v1/planner/suggest-week')).toHaveLength(1);
  });

  it('stays on the look just marked as worn, and does not remove it before knowing its id', async () => {
    const looks = [asLook({ ...lookA, name: 'Primero' }, { planId: 'p1' }), asLook({ ...lookB, name: 'Segundo' }, { planId: 'p2' })];
    await open(CALENDAR, { answers: { 'GET /v1/calendar/looks': days((d) => { if (d.date === TODAY) d.planned = looks; }), [`POST /v1/outfits/${lookB.id}/wear`]: lookB } });
    await press(`calendar-day-${TODAY}`);
    await press('calendar-sheet-look-1');
    // The read after logging never arrives: the look only has its provisional id.
    hold('/calendar/looks');
    await press('calendar-sheet-wear');
    await toast('Apuntado. ¡Racha al día!');
    const hero = within(screen.getByTestId('calendar-sheet-hero'));
    expect(hero.getByText('Segundo')).toBeOnTheScreen();
    expect(sent(`POST /v1/outfits/${lookB.id}/wear`)[0]!.body).toEqual({ date: TODAY });
    await press('calendar-sheet-remove');
    expect(requests.filter((r) => r.call.startsWith('DELETE'))).toEqual([]);
  });

  it('goes back to the look that could not be marked as worn', async () => {
    const looks = [asLook({ ...lookA, name: 'Primero' }, { planId: 'p1' }), asLook({ ...lookB, name: 'Segundo' }, { planId: 'p2' })];
    await open(CALENDAR, { answers: { 'GET /v1/calendar/looks': days((d) => { if (d.date === TODAY) d.planned = looks; }), [`POST /v1/outfits/${lookB.id}/wear`]: down('No se ha podido anotar.') } });
    await press(`calendar-day-${TODAY}`);
    await press('calendar-sheet-look-1');
    await press('calendar-sheet-wear');
    await toast('No se ha podido anotar.');
    expect(within(screen.getByTestId('calendar-sheet-hero')).getByText('Segundo')).toBeOnTheScreen();
  });

  it('changes a planned look for a suggestion of that day', async () => {
    await open(CALENDAR, { answers: { 'GET /v1/calendar/looks': days((d) => { if (d.date === TODAY) d.planned = [asLook(lookA, { planId: 'p1' })]; }), 'PATCH /v1/planner/p1': plan } });
    await press(`calendar-day-${TODAY}`);
    await press('calendar-sheet-change');
    await settled();
    expect(screen.queryByTestId(`calendar-pick-${lookA.id}`)).toBeNull();
    await press(`calendar-pick-${lookB.id}`);
    await waitFor(() => expect(sent('PATCH /v1/planner/p1')[0]!.body).toEqual({ outfitId: lookB.id }));
  });
});

describe('Asistente', () => {
  it('keeps the message that failed, retries it and follows the same conversation', async () => {
    const answer = recorded['POST /v1/assistant/messages'] as unknown as { conversationId: string };
    let fail = true;
    await open('assistant', { answers: { 'POST /v1/assistant/messages': () => (fail ? down('El estilista no responde.') : answer) } });
    await fireEvent.changeText(screen.getByTestId('assistant-input'), '  Algo para una cena ');
    await press('assistant-send');
    expect(await screen.findByText(/El estilista no responde\./)).toBeOnTheScreen();
    fail = false;
    await fireEvent.press(screen.getByTestId(/^assistant-retry-/));
    await screen.findByTestId('assistant-last-reply');
    expect(screen.getAllByText('Algo para una cena')).toHaveLength(1);
    expect(screen.queryByTestId(/^assistant-retry-/)).toBeNull();
    await press('assistant-chip-0');
    await waitFor(() => expect(sent('POST /v1/assistant/messages')).toHaveLength(3));
    const bodies = sent('POST /v1/assistant/messages').map((r) => r.body as { text: string; conversationId?: string });
    expect(bodies.slice(0, 2).map((b) => b.text)).toEqual(['Algo para una cena', 'Algo para una cena']);
    expect(bodies[2]!.conversationId).toBe(answer.conversationId);
  });
});

describe('Conjuntos', () => {
  const stars = () => screen.getByTestId('outfit-detail-rating').props.accessibilityValue.now;

  it('takes the stars back when the rating was not saved', async () => {
    await open('outfit/[id]', { params: { id: ids.outfit }, answers: { [`POST /v1/outfits/${ids.outfit}/feedback`]: down('No se ha guardado.') } });
    await press('outfit-detail-rating-4');
    await toast('No se ha guardado.');
    expect(sent(`POST /v1/outfits/${ids.outfit}/feedback`)[0]!.body).toEqual({ action: 'rate', rating: 4 });
    expect(stars()).toBe(0);
  });

  it('saves only the star VoiceOver stops on', async () => {
    await open('outfit/[id]', { params: { id: ids.outfit }, answers: { [`POST /v1/outfits/${ids.outfit}/feedback`]: recorded[`/v1/outfits/${ids.outfit}`] } });
    for (let i = 0; i < 4; i++) await fireEvent(screen.getByTestId('outfit-detail-rating'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(stars()).toBe(4);
    await waitFor(() => expect(sent(`POST /v1/outfits/${ids.outfit}/feedback`)).toHaveLength(1));
    expect(sent(`POST /v1/outfits/${ids.outfit}/feedback`)[0]!.body).toEqual({ action: 'rate', rating: 4 });
  });

  it('plans the look for the day chosen', async () => {
    await open('outfit/[id]', { params: { id: ids.outfit }, answers: { 'POST /v1/planner': plan } });
    await press('outfit-detail-plan');
    await press('outfit-detail-plan-pick');
    await toast('Planificado para el viernes, 25 de diciembre');
    expect(sent('POST /v1/planner')[0]!.body).toEqual({ date: TODAY, outfitId: ids.outfit });
  });

  it('deletes the look only after confirming, and leaves the screen', async () => {
    await open('outfit/[id]', { params: { id: ids.outfit }, answers: { [`DELETE /v1/outfits/${ids.outfit}`]: {} } });
    await press('outfit-detail-delete');
    expect(sent(`DELETE /v1/outfits/${ids.outfit}`)).toHaveLength(0);
    await confirm();
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    // It is gone: asking for it again would show "ya no existe" on the way out.
    expect(sent(`GET /v1/outfits/${ids.outfit}`)).toHaveLength(1);
  });

  it('builds a look by hand; a search for one part does not filter the next', async () => {
    const top = garments.find((g) => g.category === 'top')!;
    const bottom = { ...top, id: '11111111-1111-4111-8111-111111111111', name: 'Vaquero recto', category: 'bottom' as const, subcategory: 'vaquero' };
    const searches: Array<string | null> = [];
    await open('outfit/builder', {
      answers: {
        'GET /v1/garments': (_: unknown, url: URL) => {
          searches.push(url.searchParams.get('q'));
          return { items: [url.searchParams.get('category') === 'bottom' ? bottom : top], nextCursor: null, total: 1 };
        },
        'POST /v1/outfits': lookA,
      },
    });
    expect(screen.getByTestId('outfit-builder-save')).toBeDisabled();
    await press('builder-slot-base-choose');
    await fireEvent.changeText(screen.getByTestId('garment-picker-search'), 'camisa');
    await waitFor(() => expect(searches).toContain('camisa'));
    await fireEvent.press(await screen.findByTestId(`garment-picker-item-${top.id}`));
    await press('builder-slot-bottom-choose');
    expect(screen.getByTestId('garment-picker-search').props.value).toBe('');
    await fireEvent.press(await screen.findByTestId(`garment-picker-item-${bottom.id}`));
    await fireEvent.changeText(screen.getByTestId('outfit-builder-name'), ' Lunes ');
    await press('outfit-builder-save');
    await screen.findByTestId('outfit-builder-result');
    expect(sent('POST /v1/outfits')[0]!.body).toEqual({ name: 'Lunes', items: [{ slot: 'base', garmentId: top.id }, { slot: 'bottom', garmentId: bottom.id }] });
  });

  it('compares with another look, never with itself', async () => {
    await open('outfit/compare', { params: { a: ids.outfit } });
    await press('compare-pick-b');
    await settled();
    expect(screen.queryByTestId(`compare-picker-item-${ids.outfit}`)).toBeNull();
    await press(`compare-picker-item-${ids.outfit2}`);
    expect(mockRouter.setParams).toHaveBeenCalledWith({ b: ids.outfit2 });
  });

  it('saves a suggestion and asks for different ones', async () => {
    await open('looks', { answers: { [`POST /v1/outfits/${lookA.id}/feedback`]: down('No se ha guardado.') } });
    await press(`outfit-${lookA.id}-save`);
    await toast('No se ha guardado.');
    expect(sent(`POST /v1/outfits/${lookA.id}/feedback`)[0]!.body).toEqual({ action: 'save' });
    await press('outfits-regenerate');
    await waitFor(() => expect(sent(REC).at(-1)!.body).toEqual({ date: TODAY, count: 4, seed: expect.any(Number) }));
  });

  it('reads the history by whole months, two more each time', async () => {
    const asked: string[] = [];
    await open('history', { answers: { 'GET /v1/history': (_: unknown, url: URL) => { asked.push(`${url.searchParams.get('from')} ${url.searchParams.get('to')}`); return []; } } });
    await press('history-load-more');
    await settled();
    expect(asked).toEqual([`2026-11-01 ${TODAY}`, `2026-09-01 ${TODAY}`]);
  });
});

describe('Planificador', () => {
  const DELETE = `DELETE /v1/planner/${plan.id}`;
  const nextWeek = '2026-12-26';

  it('plans from the month: the look picker waits until the day sheet is gone', async () => {
    await open('planner', { answers: { 'POST /v1/planner': plan } });
    await press('planner-view-month');
    await settled();
    await press(`planner-month-${nextWeek}`);
    expect(voiceOverProblems()).toEqual([]);
    await press(`planner-plan-${nextWeek}`);
    // iOS shows one modal at a time: with the day still up, the picker would never appear.
    await waitFor(() => expect(screen.queryByTestId('planner-day-sheet')).toBeNull());
    await fireEvent.press(await screen.findByTestId(`planner-outfit-picker-item-${ids.outfit2}`));
    await toast(/^Planificado para el sábado, 26 de diciembre/);
    expect(sent('POST /v1/planner')[0]!.body).toEqual({ date: nextWeek, outfitId: ids.outfit2, position: 1 });
  });

  it('moves a plan without dragging, also from the month', async () => {
    await open('planner', { answers: { [`PATCH /v1/planner/${plan.id}`]: down('No se ha podido mover.') } });
    await press('planner-view-month');
    await settled();
    await press(`planner-month-${nextWeek}`);
    await press(`plan-card-${plan.id}-move`);
    await waitFor(() => expect(screen.queryByTestId('planner-day-sheet')).toBeNull());
    await screen.findByTestId('planner-move-sheet');
    expect(voiceOverProblems()).toEqual([]);
    await press('planner-move-2026-12-27');
    await toast('No se ha podido mover.');
    expect(sent(`PATCH /v1/planner/${plan.id}`)[0]!.body).toEqual({ date: '2026-12-27' });
  });

  it('removes a plan once, however many times it is tapped, and again after a failure', async () => {
    let fail = true;
    await open('planner', { answers: { [DELETE]: () => (fail ? down('No se ha podido quitar.') : {}) } });
    await press(`plan-card-${plan.id}-remove`);
    await toast('No se ha podido quitar.');
    fail = false;
    await press(`plan-card-${plan.id}-remove`);
    await toast('Quitado del plan');
    // The recorded days still have the plan, as between the deletion and the reload.
    await press(`plan-card-${plan.id}-remove`);
    expect(sent(DELETE)).toHaveLength(2);
  });

  it('suggests only what is left of the week', async () => {
    await open('planner', { answers: { 'POST /v1/planner/suggest-week': [] } });
    await press('planner-suggest-week');
    await toast(/^Semana sugerida/);
    expect(sent('POST /v1/planner/suggest-week')[0]!.body).toEqual({ from: TODAY, days: 3 });
  });

  it('shows "Todo el día" by the hour of the phone, not the UTC one', async () => {
    const event = (id: string, start: Date, end: Date | null) => ({ id, source: 'device' as const, title: id, occasion: null, startsAt: start.toISOString(), endsAt: end?.toISOString() ?? null, isOutdoor: null, locationName: null });
    const noop = () => {};
    // July: outside UTC in every Spanish time zone.
    const day: PlannerDayDto = { date: '2026-07-15', plans: [], conflicts: [], events: [event('Feria', new Date(2026, 6, 15, 0, 0), new Date(2026, 6, 15, 23, 59)), event('Cena', new Date(2026, 6, 15, 21, 0), null)] };
    await render(<ThemeProvider><DayContent date={day.date} day={day} onOpen={noop} onMoveTo={noop} onRemove={noop} onPlan={noop} onAddEvent={noop} /></ThemeProvider>);
    expect(screen.getByTestId('planner-event-Feria').props.accessibilityLabel).toBe('Todo el día, Feria');
    expect(screen.getByTestId('planner-event-Cena').props.accessibilityLabel).toBe('21:00, Cena');
  });
});

describe('Viajes', () => {
  it('says that an item was not ticked although another one was ticked after it', async () => {
    const [first, second] = trip.packingList.map((p) => p.garment.id) as [string, string];
    const path = (id: string) => `/v1/trips/${trip.id}/packing/${id}`;
    await open('trips/[id]', { params: { id: trip.id }, answers: { [`PATCH ${path(first)}`]: down('No se ha guardado.'), [`PATCH ${path(second)}`]: trip } });
    const release = hold(path(first));
    await press(`trip-pack-${first}`);
    await press(`trip-pack-${second}`);
    await waitFor(() => expect(sent(`PATCH ${path(second)}`)[0]?.body).toEqual({ packed: true }));
    await release();
    await toast('No se ha guardado.');
    expect(screen.getByTestId(`trip-pack-${first}`)).not.toBeChecked();
  });

  it('prepares a trip with everything written, also the plan not added yet', async () => {
    await open('trips/new', { answers: { 'POST /v1/trips': trip } });
    await press('trip-new-submit');
    expect(screen.getByText('Elige un destino de la lista.')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('trip-new-destination'), 'Lisboa');
    await fireEvent.press(await screen.findByTestId('trip-new-geo-0'));
    await press('trip-new-start');
    await press('trip-new-start-pick');
    await press('trip-new-end');
    await press('trip-new-end-pick');
    await press('trip-new-activity-cena');
    await fireEvent.changeText(screen.getByTestId('trip-new-custom-activity'), 'senderismo ');
    await press('trip-new-submit');
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/trips/[id]', params: { id: trip.id } }));
    expect(sent('POST /v1/trips')).toHaveLength(1);
    expect(sent('POST /v1/trips')[0]!.body).toMatchObject({ destinationName: 'Lisboa, Distrito de Lisboa', startDate: TODAY, endDate: TODAY, activities: ['cena', 'senderismo'], luggage: 'cabina' });
  });

  it('never sends more plans than a trip admits', async () => {
    await open('trips/new', { answers: { 'POST /v1/trips': trip } });
    for (const chip of screen.getAllByTestId(/^trip-new-activity-/)) await fireEvent.press(chip);
    expect(screen.getAllByTestId(/^trip-new-activity-/).filter((c) => c.props.accessibilityState.checked)).toHaveLength(10);
  });

  it('deletes a trip after confirming, and says so when it fails', async () => {
    await open('trips/index', { answers: { [`DELETE /v1/trips/${trip.id}`]: down('No se ha podido eliminar.') } });
    await press(`trip-${trip.id}-delete`);
    expect(sent(`DELETE /v1/trips/${trip.id}`)).toHaveLength(0);
    await confirm();
    await toast('No se ha podido eliminar.');
    expect(screen.getByTestId(`trip-${trip.id}`)).toBeOnTheScreen();
  });
});

describe('Evento nuevo', () => {
  it('sends the local hours as an instant, and keeps the form when it fails', async () => {
    let fail = true;
    await open('events/new', { params: { date: '2026-12-31' }, answers: { 'POST /v1/events': () => (fail ? down('No se ha guardado el evento.') : {}) } });
    await press('event-new-save');
    expect(screen.getByText('Escribe un título para el evento.')).toBeOnTheScreen();
    expect(sent('POST /v1/events')).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId('event-new-title'), ' Cena de empresa ');
    await press('event-new-save');
    expect(await screen.findByText('No se ha guardado el evento.')).toBeOnTheScreen();
    expect(mockRouter.back).not.toHaveBeenCalled();
    fail = false;
    await press('event-new-save');
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
    expect(sent('POST /v1/events')[1]!.body).toEqual({
      title: 'Cena de empresa',
      occasion: null,
      startsAt: new Date(2026, 11, 31, 9, 0).toISOString(),
      endsAt: new Date(2026, 11, 31, 10, 0).toISOString(),
      isOutdoor: false,
      locationName: null,
    });
  });
});

it('runs on the recorded day', () => {
  expect(today()).toBe(TODAY);
});
