import type { CalendarDayDto, CalendarLookDto, CalendarLooksResponse, GenerationJobDto, OutfitDto, PlanDto, PlannerDayDto, RecommendationResponse } from '@dressit/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../client';
import { qk } from '../keys';

/** While a look's image is being prepared on the server, the calendar refreshes this often. */
export const CALENDAR_POLL_MS = 5000;

export function calendarPollInterval(data: CalendarLooksResponse | undefined): number | false {
  return data && data.pending > 0 ? CALENDAR_POLL_MS : false;
}

/** `render: false` reads without starting renders on the server (used to prefetch neighbouring periods). */
export function fetchCalendarLooks(from: string, to: string, render = true) {
  return api.get<CalendarLooksResponse>('/v1/calendar/looks', { from, to, render: render ? undefined : 0 });
}

/**
 * The looks of a range on the user's avatar. Images are made and stored on the server once; while some
 * are still being prepared (`pending`), the query polls.
 */
export function useCalendarLooks(from: string, to: string) {
  return useQuery({
    queryKey: qk.calendar.looks(from, to),
    queryFn: () => fetchCalendarLooks(from, to),
    staleTime: 30_000,
    refetchInterval: (q) => calendarPollInterval(q.state.data),
  });
}

export function prefetchCalendarLooks(qc: QueryClient, from: string, to: string) {
  return qc.prefetchQuery({ queryKey: qk.calendar.looks(from, to), queryFn: () => fetchCalendarLooks(from, to, false), staleTime: 60_000 });
}

/** Everything a change to plans or wear history shows up in. */
export function invalidateCalendar(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: qk.calendar.all });
  qc.invalidateQueries({ queryKey: ['planner'] });
  qc.invalidateQueries({ queryKey: ['history'] });
  qc.invalidateQueries({ queryKey: qk.home });
}

/** Applies a change to one day in every cached calendar range (optimistic updates). */
function patchDay(qc: QueryClient, date: string, fn: (day: CalendarDayDto) => CalendarDayDto) {
  qc.setQueriesData<CalendarLooksResponse>({ queryKey: qk.calendar.all }, (data) =>
    data && 'days' in data ? { ...data, days: data.days.map((d) => (d.date === date ? fn(d) : d)) } : data,
  );
}

async function optimistic(qc: QueryClient, date: string, fn: (day: CalendarDayDto) => CalendarDayDto) {
  await qc.cancelQueries({ queryKey: qk.calendar.all });
  const snapshots = qc.getQueriesData<CalendarLooksResponse>({ queryKey: qk.calendar.all });
  patchDay(qc, date, fn);
  return { snapshots };
}

function rollback(qc: QueryClient, ctx: { snapshots: Array<[readonly unknown[], CalendarLooksResponse | undefined]> } | undefined) {
  ctx?.snapshots.forEach(([key, data]) => qc.setQueryData(key, data));
}

/** Plans a look for a day, or replaces the planned one (`planId`). */
export function usePlanLook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, outfitId, planId }: { date: string; outfitId: string; planId?: string | null }) =>
      planId ? api.patch<PlanDto>(`/v1/planner/${planId}`, { outfitId }) : api.post<PlanDto>('/v1/planner', { date, outfitId }),
    onSettled: () => invalidateCalendar(qc),
  });
}

/**
 * Logs a look as worn that day (wear history; the stylist learns from it). `replaceUsageId` swaps a look
 * already logged that day for this one.
 */
export function useWearLook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ outfitId, date, replaceUsageId }: { outfitId: string; date: string; replaceUsageId?: string | null }) => {
      const outfit = await api.post<OutfitDto>(`/v1/outfits/${outfitId}/wear`, { date });
      if (replaceUsageId) await api.del<void>(`/v1/history/${replaceUsageId}`);
      return outfit;
    },
    onMutate: ({ outfitId, date }) =>
      optimistic(qc, date, (day) => {
        const look = day.planned.find((l) => l.outfitId === outfitId);
        if (!look) return day;
        const worn: CalendarLookDto = { ...look, planId: null, usageId: look.usageId ?? 'pending' };
        return { ...day, worn: [worn, ...day.worn], planned: day.planned.filter((l) => l.outfitId !== outfitId) };
      }),
    onError: (_e, _v, ctx) => rollback(qc, ctx),
    onSettled: () => {
      invalidateCalendar(qc);
      qc.invalidateQueries({ queryKey: qk.garments.all });
      qc.invalidateQueries({ queryKey: qk.stats });
      qc.invalidateQueries({ queryKey: qk.outfits.all });
    },
  });
}

/** Removes a look from a day: the logged wear (`usageId`) or the plan (`planId`). */
export function useRemoveLook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ usageId, planId }: { date: string; usageId?: string | null; planId?: string | null }) =>
      usageId ? api.del<void>(`/v1/history/${usageId}`) : api.del<void>(`/v1/planner/${planId}`),
    onMutate: ({ date, usageId, planId }) =>
      optimistic(qc, date, (day) => ({
        ...day,
        worn: usageId ? day.worn.filter((l) => l.usageId !== usageId) : day.worn,
        planned: planId && !usageId ? day.planned.filter((l) => l.planId !== planId) : day.planned,
      })),
    onError: (_e, _v, ctx) => rollback(qc, ctx),
    onSettled: (_d, _e, vars) => {
      invalidateCalendar(qc);
      if (vars.usageId) {
        qc.invalidateQueries({ queryKey: qk.garments.all });
        qc.invalidateQueries({ queryKey: qk.stats });
      }
    },
  });
}

/** A new image of a look on the avatar (fast try-on from the same frontal base). */
export function useRegenerateLook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (outfitId: string) => api.post<GenerationJobDto>(`/v1/outfits/${outfitId}/avatar`, { method: 'fast' }),
    onSuccess: (_job, outfitId) => {
      qc.invalidateQueries({ queryKey: qk.calendar.all });
      qc.invalidateQueries({ queryKey: ['generation', 'avatar', outfitId] });
    },
  });
}

/** One look per free day from `from` (≤ 14 days) using each day's forecast and events. */
export function useSuggestLooks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { from: string; days: number }) => api.post<PlannerDayDto[]>('/v1/planner/suggest-week', body, { timeoutMs: 60_000 }),
    onSuccess: () => invalidateCalendar(qc),
  });
}

/** Looks the stylist suggests for a day (its weather and, if any, its event). Not under `calendar`: changes to the calendar must not ask for new ones. */
export function useDaySuggestions(date: string, eventId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['calendar-suggestions', date, eventId ?? ''] as const,
    queryFn: () => api.post<RecommendationResponse>('/v1/outfits/recommendations', { date, count: 4, ...(eventId ? { eventId } : {}) }, { timeoutMs: 45_000 }),
    enabled,
    staleTime: 10 * 60_000,
  });
}
