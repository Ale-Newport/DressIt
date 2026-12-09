import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

const mockSession = { current: null as null | { user: { app_metadata: Record<string, unknown> } } };
jest.mock('@/api/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: mockSession.current } }) } },
}));
const mockPost = jest.fn(async () => undefined);
jest.mock('@/api/client', () => ({ api: { post: (...a: unknown[]) => mockPost(...(a as [])), del: jest.fn() } }));
const mockSignIn = jest.fn();
jest.mock('expo-apple-authentication', () => ({ signInAsync: (...a: unknown[]) => mockSignIn(...a) }));

import { useDeleteAccount } from '@/api/hooks/me';

async function run(): Promise<boolean> {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const { result } = await renderHook(() => useDeleteAccount(), { wrapper });
  let deleted = false;
  await act(async () => {
    deleted = await result.current.mutateAsync(undefined);
  });
  return deleted;
}

beforeEach(() => {
  mockPost.mockClear();
  mockSignIn.mockReset();
});

describe('deleting a Supabase account', () => {
  it('sends a fresh Apple authorization code for an Apple account, so the server can revoke it', async () => {
    mockSession.current = { user: { app_metadata: { provider: 'apple', providers: ['apple'] } } };
    mockSignIn.mockResolvedValue({ authorizationCode: 'c-123' });
    await expect(run()).resolves.toBe(true);
    expect(mockPost).toHaveBeenCalledWith('/v1/me/delete', { confirm: true, appleAuthorizationCode: 'c-123' });
  });

  it('deletes nothing when the user closes Apple’s sheet', async () => {
    mockSession.current = { user: { app_metadata: { provider: 'apple' } } };
    mockSignIn.mockRejectedValue(Object.assign(new Error('cancelled'), { code: 'ERR_REQUEST_CANCELED' }));
    await expect(run()).resolves.toBe(false);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('asks Apple nothing for an email account', async () => {
    mockSession.current = { user: { app_metadata: { provider: 'email', providers: ['email'] } } };
    await expect(run()).resolves.toBe(true);
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(mockPost).toHaveBeenCalledWith('/v1/me/delete', { confirm: true });
  });
});
