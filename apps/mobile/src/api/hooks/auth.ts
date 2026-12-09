import type { AuthResponse, LoginRequest, RegisterRequest, UserDto } from '@dressit/shared';
import { type AuthError, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import * as AppleAuthentication from 'expo-apple-authentication';

import i18n from '@/i18n';
import { appleNonce } from '@/lib/nonce';

import { ApiError, api, NETWORK_ERROR_MESSAGE } from '../client';
import { qk } from '../keys';
import { RESET_REDIRECT, supabase } from '../supabase';

/** Sign in with Apple and password reset need Supabase Auth; local development uses the API's own accounts. */
export const SUPABASE_AUTH = !!supabase;

const AUTH_ERRORS: Record<string, string> = {
  invalid_credentials: 'invalidCredentials',
  email_not_confirmed: 'emailNotConfirmed',
  user_already_exists: 'emailTaken',
  email_exists: 'emailTaken',
  weak_password: 'weakPassword',
  same_password: 'samePassword',
  over_request_rate_limit: 'rateLimited',
  over_email_send_rate_limit: 'rateLimited',
  otp_expired: 'linkExpired',
  flow_state_expired: 'linkExpired',
  flow_state_not_found: 'linkExpired',
  bad_code_verifier: 'linkExpired',
};

/** Supabase Auth errors as the app's ApiError with a Spanish message. */
function authError(error: AuthError): ApiError {
  if (isAuthRetryableFetchError(error)) return new ApiError(0, 'network_error', NETWORK_ERROR_MESSAGE);
  const key = AUTH_ERRORS[error.code ?? ''] ?? 'generic';
  return new ApiError(error.status ?? 0, error.code ?? 'auth_error', i18n.t(`auth:errors.${key}` as 'auth:errors.generic'));
}

/**
 * Opens the DressIt session for the Supabase user just signed in: the first `/v1/me` of a new user
 * creates its account (name from `user_metadata.full_name`). Fails (and signs out) when the API refuses.
 */
async function enter(qc: QueryClient): Promise<void> {
  try {
    qc.setQueryData(qk.me, await api.get<UserDto>('/v1/me'));
  } catch (e) {
    await api.clearSession('logout');
    throw e;
  }
  await api.setSession();
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: LoginRequest) => {
      if (!supabase) {
        const res = await api.post<AuthResponse>('/v1/auth/login', body, { auth: false });
        await api.setSession(res.tokens);
        qc.setQueryData(qk.me, res.user);
        return;
      }
      const { error } = await supabase.auth.signInWithPassword(body);
      if (error) throw authError(error);
      await enter(qc);
    },
  });
}

/** Resolves `confirmEmail: true` when Supabase asks the user to confirm the address before signing in. */
export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: RegisterRequest): Promise<{ confirmEmail: boolean }> => {
      if (!supabase) {
        const res = await api.post<AuthResponse>('/v1/auth/register', body, { auth: false });
        await api.setSession(res.tokens);
        qc.setQueryData(qk.me, res.user);
        return { confirmEmail: false };
      }
      const { data, error } = await supabase.auth.signUp({ email: body.email, password: body.password, options: { data: { full_name: body.displayName } } });
      if (error) throw authError(error);
      if (!data.session) return { confirmEmail: true };
      await enter(qc);
      return { confirmEmail: false };
    },
  });
}

/** Sign in with Apple (Supabase only). Resolves false when the user closes Apple's sheet. */
export function useAppleSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<boolean> => {
      if (!supabase) return false;
      const nonce = await appleNonce();
      let credential: AppleAuthentication.AppleAuthenticationCredential;
      try {
        credential = await AppleAuthentication.signInAsync({
          requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
          nonce: nonce.hashed,
        });
      } catch (e) {
        if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return false;
        throw e;
      }
      if (!credential.identityToken) throw new ApiError(0, 'apple_failed', i18n.t('auth:errors.generic'));
      const { error } = await supabase.auth.signInWithIdToken({ provider: 'apple', token: credential.identityToken, nonce: nonce.raw });
      if (error) throw authError(error);
      // Apple shares the name only on the first sign-in: keep it, and refresh so the token the API
      // reads when it creates the account already carries it.
      const fullName = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(' ');
      if (fullName) {
        await supabase.auth.updateUser({ data: { full_name: fullName } });
        await supabase.auth.refreshSession();
      }
      await enter(qc);
      return true;
    },
  });
}

/** Sends Supabase's reset email; its link opens `dressit://auth/reset`. */
export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: async (email: string) => {
      const { error } = await supabase!.auth.resetPasswordForEmail(email, { redirectTo: RESET_REDIRECT });
      if (error) throw authError(error);
    },
  });
}

/** The reset link's one-time code becomes a session (PKCE, same device that asked for the email). */
export async function exchangeResetCode(code: string): Promise<void> {
  const { error } = await supabase!.auth.exchangeCodeForSession(code);
  if (error) throw authError(error);
}

/** Sets the new password on the recovery session, then opens the app with it. */
export function useSetNewPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (password: string) => {
      const { error } = await supabase!.auth.updateUser({ password });
      if (error) throw authError(error);
      await enter(qc);
    },
  });
}

/** Revokes the session server-side (best effort) and wipes local session + cache. */
export async function logout(clear: () => void) {
  const stored = supabase ? null : await api.getStoredTokens();
  if (stored?.refreshToken) {
    try {
      await api.post<void>('/v1/auth/logout', { refreshToken: stored.refreshToken }, { auth: false, timeoutMs: 8000 });
    } catch {
      // Offline logout still clears the device session.
    }
  }
  clear();
  // With Supabase, signOut({ scope: 'local' }) revokes this device's refresh token too.
  await api.clearSession('logout');
}
