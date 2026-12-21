/** Sign in with Apple and password recovery against the DressIt API (/v1/auth/*): what is sent, what is kept. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

const mockKeychain = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: jest.fn(async (k: string) => mockKeychain.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockKeychain.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockKeychain.delete(k)),
}));
jest.mock('@/lib/nonce', () => ({ appleNonce: jest.fn(async () => ({ raw: 'raw-nonce-0123456789', hashed: 'hashed-nonce' })) }));
const mockSignIn = jest.fn();
jest.mock('expo-apple-authentication', () => ({
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  signInAsync: (...a: unknown[]) => mockSignIn(...a),
}));

import { api } from '@/api/client';
import { useAppleSignIn, useRequestPasswordReset, useResetPassword } from '@/api/hooks/auth';
import { qk } from '@/api/keys';

const USER = { id: 'u1', email: 'lucia@example.test', displayName: 'Lucía', authProviders: ['apple'] };
const AUTH = { user: USER, tokens: { accessToken: 'acc-1', refreshToken: 'ref-1', expiresIn: 900 } };

let calls: Array<{ path: string; body: unknown; auth?: string }>;
let respond: (path: string) => Response;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(async () => {
  mockKeychain.clear();
  mockSignIn.mockReset();
  calls = [];
  respond = () => json(200, AUTH);
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined, auth: (init?.headers as Record<string, string>)?.Authorization });
    return respond(path);
  }) as unknown as typeof fetch;
  await api.clearSession('logout');
});

function hook<T>(use: () => T) {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { qc, rendered: renderHook(use, { wrapper }) };
}

describe('useAppleSignIn', () => {
  it('gives Apple the hashed nonce, the API the raw one, and opens the session', async () => {
    mockSignIn.mockResolvedValue({ identityToken: 'id-token', authorizationCode: 'c', fullName: { givenName: 'Lucía', familyName: 'Pérez' } });
    const { qc, rendered } = hook(() => useAppleSignIn());
    const { result } = await rendered;
    const events: string[] = [];
    const off = api.onSessionChange((e) => events.push(e));
    let ok = false;
    await act(async () => {
      ok = await result.current.mutateAsync();
    });
    off();
    expect(ok).toBe(true);
    expect(mockSignIn).toHaveBeenCalledWith(expect.objectContaining({ nonce: 'hashed-nonce' }));
    expect(calls).toEqual([
      { path: '/v1/auth/apple', body: { identityToken: 'id-token', rawNonce: 'raw-nonce-0123456789', acceptTerms: true, fullName: 'Lucía Pérez' }, auth: undefined },
    ]);
    expect(await api.getStoredTokens()).toMatchObject({ accessToken: 'acc-1', refreshToken: 'ref-1' });
    expect(qc.getQueryData(qk.me)).toEqual(USER);
    expect(events).toEqual(['started']);
  });

  it('sends no name when Apple does not share it (every sign-in after the first)', async () => {
    mockSignIn.mockResolvedValue({ identityToken: 'id-token', fullName: { givenName: null, familyName: null } });
    const { result } = await hook(() => useAppleSignIn()).rendered;
    await act(async () => {
      await result.current.mutateAsync();
    });
    expect(calls[0]!.body).toEqual({ identityToken: 'id-token', rawNonce: 'raw-nonce-0123456789', acceptTerms: true });
  });

  it('does nothing when the user closes Apple’s sheet', async () => {
    mockSignIn.mockRejectedValue(Object.assign(new Error('cancelled'), { code: 'ERR_REQUEST_CANCELED' }));
    const { result } = await hook(() => useAppleSignIn()).rendered;
    let ok = true;
    await act(async () => {
      ok = await result.current.mutateAsync();
    });
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
    expect(await api.hasSession()).toBe(false);
  });

  it('shows the server’s reason when it refuses the account, and stays signed out', async () => {
    mockSignIn.mockResolvedValue({ identityToken: 'id-token' });
    respond = () => json(409, { error: { code: 'conflict', message: 'Ya existe una cuenta con ese correo. Inicia sesión con tu contraseña.' } });
    const { result } = await hook(() => useAppleSignIn()).rendered;
    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toMatchObject({ status: 409, message: 'Ya existe una cuenta con ese correo. Inicia sesión con tu contraseña.' });
    });
    expect(await api.hasSession()).toBe(false);
  });
});

describe('password recovery with an emailed code', () => {
  it('asks for the code without a session token', async () => {
    respond = () => json(202, { sent: true });
    const { result } = await hook(() => useRequestPasswordReset()).rendered;
    await act(async () => {
      await result.current.mutateAsync('lucia@example.test');
    });
    expect(calls).toEqual([{ path: '/v1/auth/password/forgot', body: { email: 'lucia@example.test' }, auth: undefined }]);
  });

  it('reports mail_unavailable when the server cannot send email', async () => {
    respond = () => json(503, { error: { code: 'mail_unavailable', message: 'Ahora mismo no podemos enviar correos.' } });
    const { result } = await hook(() => useRequestPasswordReset()).rendered;
    await act(async () => {
      await expect(result.current.mutateAsync('lucia@example.test')).rejects.toMatchObject({ status: 503, code: 'mail_unavailable' });
    });
  });

  it('signs in with the code and the new password', async () => {
    const { qc, rendered } = hook(() => useResetPassword());
    const { result } = await rendered;
    await act(async () => {
      await result.current.mutateAsync({ email: 'lucia@example.test', code: '123456', password: 'nueva-clave-1' });
    });
    expect(calls).toEqual([{ path: '/v1/auth/password/reset', body: { email: 'lucia@example.test', code: '123456', password: 'nueva-clave-1' }, auth: undefined }]);
    expect(await api.getStoredTokens()).toMatchObject({ accessToken: 'acc-1' });
    expect(qc.getQueryData(qk.me)).toEqual(USER);
  });

  it('keeps the user signed out when the code is wrong', async () => {
    respond = () => json(400, { error: { code: 'bad_request', message: 'El código no es correcto o ha caducado. Pide uno nuevo.' } });
    const { result } = await hook(() => useResetPassword()).rendered;
    await act(async () => {
      await expect(result.current.mutateAsync({ email: 'lucia@example.test', code: '000000', password: 'nueva-clave-1' })).rejects.toMatchObject({ status: 400 });
    });
    expect(await api.hasSession()).toBe(false);
  });
});
