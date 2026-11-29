/**
 * Pure logic of the outfit calendar (no React): periods and grids (weeks start on Monday), what each day
 * shows, the next day to plan, the visible month's summary and the looks to reuse.
 */
import type { CalendarAvatarStateDto, CalendarDayDto, CalendarLookDto, GarmentDto, OutfitDto, UsageHistoryDto } from '@dressit/shared';

import { addDays, addMonths, diffDays, endOfMonth, rangeDays, startOfMonth, startOfWeek } from '@/lib/dates';

export type CalendarView = 'month' | 'week';

/** Monday-first weekday keys (i18n `calendar:weekdays.*`). */
export const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** First day of the period that contains `date`: the 1st of its month, or the Monday of its week. */
export function periodStart(view: CalendarView, date: string): string {
  return view === 'month' ? startOfMonth(date) : startOfWeek(date);
}

/** The period `delta` months/weeks away. */
export function shiftPeriod(view: CalendarView, start: string, delta: number): string {
  return view === 'month' ? addMonths(start, delta) : addDays(start, delta * 7);
}

/**
 * The weeks shown for a month, Monday first: only the rows that contain days of the month (4–6 rows).
 * Days of the neighbouring months fill the first and last rows.
 */
export function monthWeeks(month: string): string[][] {
  const first = startOfMonth(month);
  const last = endOfMonth(month);
  const weeks: string[][] = [];
  for (let start = startOfWeek(first); start <= last; start = addDays(start, 7)) weeks.push(rangeDays(start, 7));
  return weeks;
}

/** The dates the API is asked for: the whole grid of the month, or the 7 days of the week. */
export function periodRange(view: CalendarView, start: string): { from: string; to: string; days: string[] } {
  const days = view === 'month' ? monthWeeks(start).flat() : rangeDays(startOfWeek(start), 7);
  return { from: days[0]!, to: days[days.length - 1]!, days };
}

export function isCurrentPeriod(view: CalendarView, start: string, today: string): boolean {
  return periodStart(view, today) === start;
}

export type DayState = 'worn' | 'garments' | 'planned' | 'missed' | 'empty';

export interface DayLook {
  state: DayState;
  /** The look shown in the cell (the latest worn one, else the first planned one). */
  look: CalendarLookDto | null;
  /** Garments logged on their own (when no look was logged). */
  garments: GarmentDto[];
}

/** What a day shows: what was worn (solid), else what is planned (faded; `missed` when the day has passed). */
export function dayLook(day: CalendarDayDto | undefined, today: string): DayLook {
  if (!day) return { state: 'empty', look: null, garments: [] };
  if (day.worn[0]) return { state: 'worn', look: day.worn[0], garments: [] };
  if (day.wornGarments.length) return { state: 'garments', look: null, garments: day.wornGarments };
  if (day.planned[0]) return { state: day.date < today ? 'missed' : 'planned', look: day.planned[0], garments: [] };
  return { state: 'empty', look: null, garments: [] };
}

export const isLogged = (day: CalendarDayDto | undefined) => !!day && (day.worn.length > 0 || day.wornGarments.length > 0);
export const hasLook = (day: CalendarDayDto | undefined) => isLogged(day) || (!!day && day.planned.length > 0);

/** The next day to plan: today or the first day after it, among `dates`, with nothing worn or planned. */
export function nextDayToPlan(dates: string[], byDate: Map<string, CalendarDayDto>, today: string): string | null {
  for (const d of dates) if (d >= today && !hasLook(byDate.get(d))) return d;
  return null;
}

/** Free days to ask the stylist for, from today (or the period's start) to its end, at most 14. */
export function suggestionWindow(dates: string[], byDate: Map<string, CalendarDayDto>, today: string): { from: string; days: number } | null {
  const free = dates.filter((d) => d >= today && !hasLook(byDate.get(d)));
  if (!free.length) return null;
  const from = free[0]!;
  const last = free[free.length - 1]!;
  return { from, days: Math.min(14, diffDays(from, last) + 1) };
}

export interface MonthSummary {
  /** Days of the month up to today with a logged look. */
  logged: number;
  /** Days of the month up to today (all of them for a past month, 0 for a future one). */
  elapsed: number;
  /** Days of the month from today on with a planned look. */
  planned: number;
}

export function monthSummary(days: CalendarDayDto[], month: string, today: string): MonthSummary {
  const key = month.slice(0, 7);
  const inMonth = days.filter((d) => d.date.slice(0, 7) === key);
  const first = startOfMonth(month);
  const last = endOfMonth(month);
  const elapsed = today < first ? 0 : today > last ? diffDays(first, last) + 1 : diffDays(first, today) + 1;
  return {
    logged: inMonth.filter((d) => d.date <= today && isLogged(d)).length,
    elapsed,
    planned: inMonth.filter((d) => d.date >= today && !isLogged(d) && d.planned.length > 0).length,
  };
}

/** Outfits already worn, for reuse: each once, most recently worn first, with that date. */
export function recentOutfits(history: UsageHistoryDto[], limit = 12): Array<{ outfit: OutfitDto; lastWorn: string }> {
  const seen = new Map<string, { outfit: OutfitDto; lastWorn: string }>();
  for (const h of [...history].sort((a, b) => b.wornOn.localeCompare(a.wornOn))) {
    if (h.outfit && !seen.has(h.outfit.id)) seen.set(h.outfit.id, { outfit: h.outfit, lastWorn: h.wornOn });
  }
  return [...seen.values()].slice(0, limit);
}

/** Pieces of a compact "paper doll" made of the garment cut-outs: upper, lower and shoes, top to bottom. */
export function dollPieces(outfit: Pick<OutfitDto, 'items'>): Array<{ slot: string; garment: GarmentDto }> {
  const by = (slot: string) => outfit.items.find((i) => i.slot === slot && i.garment?.image)?.garment ?? null;
  const upper = by('outer') ?? by('mid') ?? by('base');
  const upperSlot = by('outer') ? 'outer' : by('mid') ? 'mid' : 'base';
  const lower = by('one_piece') ?? by('bottom');
  const lowerSlot = by('one_piece') ? 'one_piece' : 'bottom';
  const out: Array<{ slot: string; garment: GarmentDto }> = [];
  if (lower && lowerSlot === 'one_piece') out.push({ slot: 'one_piece', garment: lower });
  else {
    if (upper) out.push({ slot: upperSlot, garment: upper });
    if (lower) out.push({ slot: 'bottom', garment: lower });
  }
  const shoes = by('footwear');
  if (shoes) out.push({ slot: 'footwear', garment: shoes });
  // Nothing on the body (accessories only): show whatever has a picture.
  if (!out.length) for (const i of outfit.items) if (i.garment?.image && out.length < 3) out.push({ slot: i.slot, garment: i.garment });
  return out;
}

/** Share of the figure's height for each piece of the paper doll. */
export function dollHeights(slots: string[]): number[] {
  const weight = (s: string) => (s === 'footwear' ? 0.16 : s === 'one_piece' ? 0.7 : s === 'bottom' ? 0.44 : s.startsWith('accessory') ? 0.2 : 0.38);
  const w = slots.map(weight);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((x) => x / total);
}

/** A new image of a look can be asked for once it has one (or the last try failed) and the renderer is up. */
export function canRegenerate(look: CalendarLookDto, avatar: CalendarAvatarStateDto | undefined): boolean {
  return !!avatar?.ready && avatar.rendering && (look.render.status === 'ready' || look.render.status === 'failed');
}
