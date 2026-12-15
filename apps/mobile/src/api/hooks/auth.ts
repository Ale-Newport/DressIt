import type { AppleSignInRequest, AuthResponse, LoginRequest, RegisterRequest } from '@dressit/shared';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import * as AppleAuthentication from 'expo-apple-authentication';

import i18n from '@/i18n';
import { appleNonce } from '@/lib/nonce';

import { ApiError, api } from '../client';
import { qk } from '../keys';

/**
 * Accounts live in the DressIt API (`/v1/auth/*`): email + password or Sign in with Apple. Every way in
 * answers an {@link AuthResponse}; the tokens go to the Keychain and the user to the cache.
 */
async function enter(qc: QueryClient, res: AuthResponse): Promise<void> {
  qc.setQueryData(qk.me, res.user);
  await api.setSession(res.tokens);
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: LoginRequest) => enter(qc, await api.post<AuthResponse>('/v1/auth/login', body, { auth: false })),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: RegisterRequest) => enter(qc, await api.post<AuthResponse>('/v1/auth/register', body, { auth: false })),
  });
}

/**
 * Sign in with Apple. Apple gets the SHA-256 of a fresh nonce and the API the raw one, so an intercepted
 * identity token cannot be replayed. The button sits next to the terms notice, so a first sign-in (which
 * creates the account) accepts them. Resolves false when the user closes Apple's sheet.
 */
export function useAppleSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<boolean> => {
      const nonce = await appleNonce();
      let credential: AppleAuthentication.AppleAuthenticationCredential;
      try {
        credential = await AppleAuthentication.signInAsync({
          requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
          nonce: nonce.hashed,
        });
      } catch (e) {
        if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return false;
        throw new ApiError(0, 'apple_failed', i18n.t('auth:errors.apple'));
      }
      if (!credential.identityToken) throw new ApiError(0, 'apple_failed', i18n.t('auth:errors.apple'));
      // Apple shares the name only on the first authorization.
      const fullName = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(' ').trim();
      const body: AppleSignInRequest = { identityToken: credential.identityToken, rawNonce: nonce.raw, acceptTerms: true, ...(fullName ? { fullName } : {}) };
      await enter(qc, await api.post<AuthResponse>('/v1/auth/apple', body, { auth: false }));
      return true;
    },
  });
}

/**
 * Asks the API to email a 6-digit code. It answers the same whether or not the address has an account;
 * 503 `mail_unavailable` while the server cannot send email (the screen then points to Soporte).
 */
export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: async (email: string) => {
      await api.post<{ sent: true }>('/v1/auth/password/forgot', { email }, { auth: false });
    },
  });
}

/** The emailed code plus a new password: the API signs this device in and every other session out. */
export function useResetPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { email: string; code: string; password: string }) =>
      enter(qc, await api.post<AuthResponse>('/v1/auth/password/reset', body, { auth: false })),
  });
}

/** Revokes the session server-side (best effort) and wipes local session + cache. */
export async function logout(clear: () => void) {
  const stored = await api.getStoredTokens();
  if (stored?.refreshToken) {
    try {
      await api.post<void>('/v1/auth/logout', { refreshToken: stored.refreshToken }, { auth: false, timeoutMs: 8000 });
    } catch {
      // Offline logout still clears the device session.
    }
  }
  clear();
  await api.clearSession('logout');
}
