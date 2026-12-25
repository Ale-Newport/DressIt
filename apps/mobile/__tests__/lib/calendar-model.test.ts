import type { CalendarDayDto, CalendarLookDto, CalendarLooksResponse, OutfitSlot, UsageHistoryDto } from '@dressit/shared';

import { calendarPollInterval } from '@/api/hooks/calendar';
import {
  canRegenerate,
  dayLook,
  dollHeights,
  dollPieces,
  isCurrentPeriod,
  monthSummary,
  monthWeeks,
  nextDayToPlan,
  periodRange,
  periodStart,
  recentOutfits,
  shiftPeriod,
  suggestionWindow,
} from '@/components/calendar/model';

import { garment, outfit } from '../fixtures';

const img = (id: string) => ({ id, url: `https://img/${id}`, thumbUrl: `https://img/${id}?t`, width: 100, height: 120, isCutout: true, license: 'user_owned' as const, attribution: null });

function look(outfitId: string, ids: Partial<CalendarLookDto> = {}): CalendarLookDto {
  return { outfitId, planId: null, usageId: null, outfit: outfit({ id: outfitId }), render: { status: 'none', image: null, generationId: null, error: null }, ...ids };
}

function day(date: string, over: Partial<CalendarDayDto> = {}): CalendarDayDto {
  return { date, worn: [], wornGarments: [], planned: [], events: [], ...over };
}

describe('calendar grid (weeks start on Monday)', () => {
  it('shows only the weeks that contain days of the month', () => {
    // November 2026 starts on a Sunday: its first row starts on Monday 26 October; 6 rows.
    const nov = monthWeeks('2026-11-01');
    expect(nov).toHaveLength(6);
    expect(nov[0]![0]).toBe('2026-10-26');
    expect(nov[0]![6]).toBe('2026-11-01');
    expect(nov[5]![0]).toBe('2026-11-30');
    // February 2021 starts on Monday and has 28 days: exactly 4 rows.
    expect(monthWeeks('2021-02-01')).toHaveLength(4);
    expect(monthWeeks('2021-02-01').flat()).toHaveLength(28);
  });

  it('asks the API for the whole grid of a month, or the 7 days of a week', () => {
    expect(periodRange('month', '2026-11-01')).toMatchObject({ from: '2026-10-26', to: '2026-12-06' });
    expect(periodRange('month', '2026-11-01').days).toHaveLength(42);
    const week = periodRange('week', '2026-11-23');
    expect(week).toMatchObject({ from: '2026-11-23', to: '2026-11-29' });
    expect(week.days).toHaveLength(7);
  });

  it('moves between periods across years', () => {
    expect(periodStart('month', '2026-11-29')).toBe('2026-11-01');
    expect(periodStart('week', '2026-11-29')).toBe('2026-11-23');
    expect(shiftPeriod('month', '2026-12-01', 1)).toBe('2027-01-01');
    expect(shiftPeriod('month', '2026-01-01', -1)).toBe('2025-12-01');
    expect(shiftPeriod('week', '2026-12-28', 1)).toBe('2027-01-04');
    expect(isCurrentPeriod('week', '2026-11-23', '2026-11-29')).toBe(true);
    expect(isCurrentPeriod('month', '2026-12-01', '2026-11-29')).toBe(false);
  });
});

describe('what a day shows', () => {
  const today = '2026-11-29';
  it('worn wins over planned; planned days that passed are "missed"; garments logged alone count', () => {
    expect(dayLook(day(today, { worn: [look('a')], planned: [look('b')] }), today)).toMatchObject({ state: 'worn', look: { outfitId: 'a' } });
    expect(dayLook(day('2026-11-30', { planned: [look('b')] }), today)).toMatchObject({ state: 'planned' });
    expect(dayLook(day('2026-11-28', { planned: [look('b')] }), today)).toMatchObject({ state: 'missed' });
    expect(dayLook(day('2026-11-28', { wornGarments: [garment()] }), today)).toMatchObject({ state: 'garments', look: null });
    expect(dayLook(undefined, today)).toMatchObject({ state: 'empty' });
  });

  it('finds the next day to plan and the free days to suggest', () => {
    const dates = ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'];
    const byDate = new Map([
      ['2026-11-29', day('2026-11-29', { worn: [look('a')] })],
      ['2026-11-30', day('2026-11-30', { planned: [look('b')] })],
    ]);
    expect(nextDayToPlan(dates, byDate, today)).toBe('2026-12-01');
    expect(suggestionWindow(dates, byDate, today)).toEqual({ from: '2026-12-01', days: 2 });
    expect(suggestionWindow(['2026-11-20'], new Map(), today)).toBeNull();
  });

  it('summarises the month: days logged out of the days gone, days planned ahead', () => {
    const days = [
      day('2026-10-31', { worn: [look('x')] }), // another month
      day('2026-11-01', { worn: [look('a')] }),
      day('2026-11-02', { wornGarments: [garment()] }),
      day('2026-11-03', { planned: [look('b')] }), // missed: not logged
      day('2026-11-29', { planned: [look('c')] }),
      day('2026-11-30', { planned: [look('d')] }),
    ];
    expect(monthSummary(days, '2026-11-01', today)).toEqual({ logged: 2, elapsed: 29, planned: 2 });
    expect(monthSummary(days, '2026-10-01', today).elapsed).toBe(31);
    expect(monthSummary([], '2026-12-01', today)).toEqual({ logged: 0, elapsed: 0, planned: 0 });
  });
});

describe('reuse and fallbacks', () => {
  it('offers each worn outfit once, most recently worn first', () => {
    const h = (id: string, wornOn: string, outfitId: string | null): UsageHistoryDto => ({ id, wornOn, outfit: outfitId ? outfit({ id: outfitId }) : null, garments: [], occasion: null });
    const recent = recentOutfits([h('1', '2026-11-20', 'a'), h('2', '2026-11-27', 'b'), h('3', '2026-11-28', 'a'), h('4', '2026-11-29', null)]);
    expect(recent.map((r) => [r.outfit.id, r.lastWorn])).toEqual([
      ['a', '2026-11-28'],
      ['b', '2026-11-27'],
    ]);
  });

  it('builds the paper doll from the garment cut-outs: outer layer over the bottom, then the shoes', () => {
    const o = outfit({
      items: [
        { slot: 'base', garment: garment({ id: 'tee', image: img('tee') }), candidateProduct: null },
        { slot: 'outer', garment: garment({ id: 'coat', category: 'outerwear', image: img('coat') }), candidateProduct: null },
        { slot: 'bottom', garment: garment({ id: 'jeans', category: 'bottom', image: img('jeans') }), candidateProduct: null },
        { slot: 'footwear', garment: garment({ id: 'shoes', category: 'footwear', image: img('shoes') }), candidateProduct: null },
        { slot: 'accessory:bag', garment: garment({ id: 'bag', category: 'accessory', image: img('bag') }), candidateProduct: null },
      ],
    });
    expect(dollPieces(o).map((p) => p.garment.id)).toEqual(['coat', 'jeans', 'shoes']);
    const dress = outfit({ items: [{ slot: 'one_piece', garment: garment({ id: 'dress', category: 'one_piece', image: img('dress') }), candidateProduct: null }] });
    expect(dollPieces(dress).map((p) => p.slot)).toEqual(['one_piece']);
    const heights = dollHeights(['outer', 'bottom', 'footwear']);
    expect(heights.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(heights[1]).toBeGreaterThan(heights[2]!);
    expect(dollPieces(outfit({ items: [] }))).toEqual([]);
  });

  it('never leaves the figure empty: a garment without a photo still has its place, but one with a photo goes first', () => {
    const item = (slot: OutfitSlot, id: string, photo = false) => ({ slot, garment: garment({ id, image: photo ? img(id) : null }), candidateProduct: null });
    expect(dollPieces(outfit({ items: [item('base', 'tee'), item('bottom', 'jeans'), item('footwear', 'shoes')] })).map((p) => p.garment.id)).toEqual(['tee', 'jeans', 'shoes']);
    expect(dollPieces(outfit({ items: [item('outer', 'coat'), item('base', 'tee', true)] })).map((p) => p.slot)).toEqual(['base']);
  });

  it('polls only while images are being prepared, and offers a new image only when it makes sense', () => {
    const res = (pending: number) => ({ pending }) as CalendarLooksResponse;
    expect(calendarPollInterval(res(2))).toBe(5000);
    expect(calendarPollInterval(res(0))).toBe(false);
    expect(calendarPollInterval(undefined)).toBe(false);
    const ready = look('a', { render: { status: 'ready', image: img('r'), generationId: 'j', error: null } });
    expect(canRegenerate(ready, { ready: true, missing: null, rendering: true })).toBe(true);
    expect(canRegenerate(ready, { ready: true, missing: null, rendering: false })).toBe(false);
    expect(canRegenerate(look('a', { render: { status: 'pending', image: null, generationId: 'j', error: null } }), { ready: true, missing: null, rendering: true })).toBe(false);
  });
});
