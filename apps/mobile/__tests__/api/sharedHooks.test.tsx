/** Hooks that several screens share: what the cache keeps while requests overlap, fail or withdraw data. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

jest.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0, getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

import { useSetConsent } from '@/api/hooks/me';
import { useHistory } from '@/api/hooks/outfits';
import { useTogglePacked } from '@/api/hooks/planner';
import { qk } from '@/api/keys';

/** Requests under way, answered by the test in the order it wants. */
let waiting: Array<{ url: string; answer: (status: number, body: unknown) => void }>;
beforeEach(() => {
  waiting = [];
  globalThis.fetch = jest.fn(
    (input: RequestInfo | URL) =>
      new Promise<Response>((resolve) =>
        waiting.push({ url: String(input), answer: (status, body) => resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })) }),
      ),
  ) as unknown as typeof fetch;
});
const request = async (part: string) => {
  await waitFor(() => expect(waiting.some((w) => w.url.includes(part))).toBe(true));
  return waiting.splice(waiting.findIndex((w) => w.url.includes(part)), 1)[0]!;
};

function setup<T, P>(use: (props: P) => T, initialProps: P) {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { qc, rendered: renderHook(use, { wrapper, initialProps }) };
}

const trip = (packed: Record<string, boolean>) => ({ id: 't1', packingList: Object.entries(packed).map(([id, p]) => ({ garment: { id }, packed: p })) });

it('an item that could not be ticked leaves the ones ticked meanwhile as they are', async () => {
  const { qc, rendered } = setup(() => useTogglePacked('t1'), undefined);
  const { result } = await rendered;
  const ticked = () => Object.fromEntries((qc.getQueryData(qk.trips.detail('t1')) as ReturnType<typeof trip>).packingList.map((p) => [p.garment.id, p.packed]));
  qc.setQueryData(qk.trips.detail('t1'), trip({ shirt: false, shoes: false }));
  await act(async () => {
    result.current.mutateAsync({ garmentId: 'shirt', packed: true }).catch(() => {});
    result.current.mutateAsync({ garmentId: 'shoes', packed: true }).catch(() => {});
  });
  const shirt = await request('/packing/shirt');
  const shoes = await request('/packing/shoes');
  await act(async () => shoes.answer(200, trip({ shirt: false, shoes: true })));
  await waitFor(() => expect(ticked()).toEqual({ shirt: true, shoes: true })); // the shirt is still being saved
  await act(async () => shirt.answer(400, { error: { code: 'bad_request', message: 'No' } }));
  await waitFor(() => expect(ticked()).toEqual({ shirt: false, shoes: true }));
});

it('the history stays on screen while a longer period loads', async () => {
  const { rendered } = setup(({ from }: { from: string }) => useHistory(from, '2026-12-31'), { from: '2026-11-01' });
  const { result, rerender } = await rendered;
  const first = await request('from=2026-11-01');
  await act(async () => first.answer(200, [{ id: 'h1' }]));
  await waitFor(() => expect(result.current.data).toEqual([{ id: 'h1' }]));
  await rerender({ from: '2026-09-01' });
  await request('from=2026-09-01');
  expect(result.current.data).toEqual([{ id: 'h1' }]);
});

it('withdrawing a consent drops what the app kept of its data; granting it does not', async () => {
  const { qc, rendered } = setup(() => useSetConsent(), undefined);
  const { result } = await rendered;
  const avatar = ['me', 'avatar'];
  const events = qk.events('2026-12-01', '2026-12-31');
  const answer = async (kind: 'avatar' | 'calendar', granted: boolean) => {
    await act(async () => void result.current.mutateAsync({ kind, granted }));
    const r = await request(`/consents/${kind}`);
    await act(async () => r.answer(200, { kind, granted, version: '1', updatedAt: null }));
  };
  qc.setQueryData(avatar, { bases: [1] });
  qc.setQueryData(events, [{ id: 'e1' }]);
  await answer('avatar', true);
  expect(qc.getQueryData(avatar)).toEqual({ bases: [1] });
  await answer('avatar', false);
  await waitFor(() => expect(qc.getQueryData(avatar)).toBeUndefined());
  expect(qc.getQueryState(events)?.isInvalidated).toBe(false);
  await answer('calendar', false);
  await waitFor(() => expect(qc.getQueryState(events)?.isInvalidated).toBe(true));
});
