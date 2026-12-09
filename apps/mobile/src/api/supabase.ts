import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { AppState } from 'react-native';

import type { ExternalAuth } from './client';
import { createChunkedSecureStore } from './secureStorage';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
const STORAGE_KEY = 'dressit.supabase.v1';
const storage = createChunkedSecureStore();

/**
 * Supabase Auth (store builds). Null without its config, i.e. local development against the Mac API,
 * which keeps its own `/v1/auth/*` accounts. PKCE: reset links carry a one-time code, never tokens.
 */
export const supabase =
  SUPABASE_URL && KEY
    ? createClient(SUPABASE_URL, KEY, {
        auth: { storage, storageKey: STORAGE_KEY, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false, flowType: 'pkce' },
      })
    : null;

/** Where the reset-password email sends the user back (src/app/auth/reset.tsx). */
export const RESET_REDIRECT = 'dressit://auth/reset';

if (supabase) {
  // Refresh tokens only while the app is in the foreground (Supabase's advice for React Native).
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}

let leaving = false;

/** The API client's view of the Supabase session (client.ts). */
export const supabaseAuth: ExternalAuth | null = supabase && {
  // Offline-friendly: a stored session counts even if its access token has expired meanwhile.
  hasSession: async () => (await storage.getItem(STORAGE_KEY)) !== null,
  async getAccessToken() {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  },
  async refresh() {
    const { data, error } = await supabase.auth.refreshSession();
    if (error && isAuthRetryableFetchError(error)) throw error; // offline: keep the session
    return data.session?.access_token ?? null;
  },
  async signOut() {
    leaving = true;
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } finally {
      leaving = false;
    }
  },
  onSignedOut(listener) {
    // supabase-js ends the session by itself when its refresh token is rejected.
    supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && !leaving) listener();
    });
  },
};
