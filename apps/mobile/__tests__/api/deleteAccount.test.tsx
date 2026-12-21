import type { UserDto } from '@dressit/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

const mockDel = jest.fn(async () => undefined);
const mockGet = jest.fn();
jest.mock('@/api/client', () => ({ api: { del: (...a: unknown[]) => mockDel(...(a as [])), get: (...a: unknown[]) => mockGet(...(a as [])), post: jest.fn() } }));
const mockSignIn = jest.fn();
jest.mock('expo-apple-authentication', () => ({ signInAsync: (...a: unknown[]) => mockSignIn(...a) }));

import { useDeleteAccount } from '@/api/hooks/me';
import { qk } from '@/api/keys';

async function run(authProviders: UserDto['authProviders'] | undefined, password?: string): Promise<boolean> {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
  if (authProviders) qc.setQueryData(qk.me, { id: 'u1', authProviders } as Partial<UserDto>);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const { result } = await renderHook(() => useDeleteAccount(), { wrapper });
  let deleted = false;
  await act(async () => {
    deleted = await result.current.mutateAsync(password);
  });
  return deleted;
}

beforeEach(() => {
  mockDel.mockClear();
  mockGet.mockReset();
  mockSignIn.mockReset();
});

describe('deleting the account (DELETE /v1/me)', () => {
  it('sends the password of an email account and asks Apple nothing', async () => {
    await expect(run(['password'], 'secreta-123')).resolves.toBe(true);
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(mockDel).toHaveBeenCalledWith('/v1/me', { password: 'secreta-123' });
  });

  it('confirms an Apple-only account with a fresh Apple authorization code, so the server can revoke it', async () => {
    mockSignIn.mockResolvedValue({ authorizationCode: 'c-123' });
    await expect(run(['apple'])).resolves.toBe(true);
    expect(mockDel).toHaveBeenCalledWith('/v1/me', { confirm: true, appleAuthorizationCode: 'c-123' });
  });

  it('sends the password and the Apple code for an account that has both', async () => {
    mockSignIn.mockResolvedValue({ authorizationCode: 'c-9' });
    await expect(run(['password', 'apple'], 'secreta-123')).resolves.toBe(true);
    expect(mockDel).toHaveBeenCalledWith('/v1/me', { password: 'secreta-123', appleAuthorizationCode: 'c-9' });
  });

  it('deletes nothing when the user closes Apple’s sheet', async () => {
    mockSignIn.mockRejectedValue(Object.assign(new Error('cancelled'), { code: 'ERR_REQUEST_CANCELED' }));
    await expect(run(['apple'])).resolves.toBe(false);
    expect(mockDel).not.toHaveBeenCalled();
  });

  it('still deletes an Apple account when Apple is unavailable (the server logs the missing revocation)', async () => {
    mockSignIn.mockRejectedValue(Object.assign(new Error('boom'), { code: 'ERR_REQUEST_UNKNOWN' }));
    await expect(run(['apple'])).resolves.toBe(true);
    expect(mockDel).toHaveBeenCalledWith('/v1/me', { confirm: true });
  });

  it('asks the server how the account signs in when the cached user does not say', async () => {
    mockGet.mockResolvedValue({ id: 'u1', authProviders: ['apple'] });
    mockSignIn.mockResolvedValue({ authorizationCode: 'c-1' });
    await expect(run(undefined)).resolves.toBe(true);
    expect(mockGet).toHaveBeenCalledWith('/v1/me');
    expect(mockDel).toHaveBeenCalledWith('/v1/me', { confirm: true, appleAuthorizationCode: 'c-1' });
  });
});
