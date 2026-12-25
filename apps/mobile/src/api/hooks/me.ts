import type {
  ConsentDto,
  ConsentKind,
  GeoSearchResult,
  LocationDto,
  PlanStatusDto,
  PreferencesDto,
  StyleProfileDto,
  UserDto,
} from '@dressit/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as AppleAuthentication from 'expo-apple-authentication';

import { api } from '../client';
import { qk } from '../keys';

export function useMe(enabled = true) {
  return useQuery({ queryKey: qk.me, queryFn: () => api.get<UserDto>('/v1/me'), enabled, staleTime: 5 * 60_000 });
}

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { displayName?: string; timezone?: string }) => api.patch<UserDto>('/v1/me', body),
    onSuccess: (user) => qc.setQueryData(qk.me, user),
  });
}

export function useSetLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (loc: LocationDto) =>
      api.put<UserDto>('/v1/me/location', {
        name: loc.name,
        // Privacy: never send more than 2 decimals (~1 km), even if the caller forgot.
        lat: roundCoord(loc.lat),
        lon: roundCoord(loc.lon),
        countryCode: loc.countryCode,
      }),
    onSuccess: (user) => {
      qc.setQueryData(qk.me, user);
      qc.invalidateQueries({ queryKey: qk.consents }); // choosing a place grants the location consent
      qc.invalidateQueries({ queryKey: qk.home });
      qc.invalidateQueries({ queryKey: ['weather'] });
      qc.invalidateQueries({ queryKey: ['recommendations'] });
    },
  });
}

export function roundCoord(v: number): number {
  return Math.round(v * 100) / 100;
}

export function usePreferences(enabled = true) {
  return useQuery({ queryKey: qk.preferences, queryFn: () => api.get<PreferencesDto>('/v1/me/preferences'), enabled });
}

export function useUpdatePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<PreferencesDto>) => api.put<PreferencesDto>('/v1/me/preferences', patch),
    onSuccess: (prefs) => {
      qc.setQueryData(qk.preferences, prefs);
      qc.invalidateQueries({ queryKey: ['recommendations'] });
      qc.invalidateQueries({ queryKey: ['shopping'] });
    },
  });
}

export function useCompleteOnboarding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<UserDto>('/v1/me/onboarding/complete'),
    onSuccess: (user) => qc.setQueryData(qk.me, user),
  });
}

/** Shows the onboarding again (Perfil): the root navigator switches to it once /me says so. */
export function useRestartOnboarding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<UserDto>('/v1/me/onboarding/restart'),
    onSuccess: (user) => qc.setQueryData(qk.me, user),
  });
}

export function useConsents(enabled = true) {
  return useQuery({ queryKey: qk.consents, queryFn: () => api.get<ConsentDto[]>('/v1/me/consents'), enabled });
}

export function useSetConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, granted }: { kind: ConsentKind; granted: boolean }) =>
      api.put<ConsentDto>(`/v1/me/consents/${kind}`, { granted }),
    onSuccess: (consent) => {
      qc.setQueryData<ConsentDto[]>(qk.consents, (prev) => {
        if (!prev) return [consent];
        const others = prev.filter((c) => c.kind !== consent.kind);
        return [...others, consent];
      });
      // Withdrawing a consent deletes its data on the server: what the app had of it goes too.
      if (consent.granted) return;
      const stale: Partial<Record<ConsentKind, ReadonlyArray<readonly string[]>>> = {
        location: [qk.me, ['weather'], qk.home],
        calendar: [['events'], ['planner'], qk.home],
        avatar: [['generation', 'avatar']],
      };
      if (consent.kind === 'avatar') qc.removeQueries({ queryKey: ['me', 'avatar'] });
      for (const queryKey of stale[consent.kind] ?? []) qc.invalidateQueries({ queryKey });
    },
  });
}

export function isConsentGranted(consents: ConsentDto[] | undefined, kind: ConsentKind): boolean {
  return !!consents?.find((c) => c.kind === kind)?.granted;
}

export function useStyleProfile() {
  return useQuery({ queryKey: qk.styleProfile, queryFn: () => api.get<StyleProfileDto>('/v1/me/style-profile') });
}

/** GDPR art. 20 export: returns the raw JSON payload as a string. */
export function useExportData() {
  return useMutation({
    mutationFn: async () => {
      const data = await api.get<unknown>('/v1/me/export', undefined, { timeoutMs: 60_000 });
      return JSON.stringify(data, null, 2);
    },
  });
}

/** Accounts with a password confirm deletion with it; Apple-only accounts confirm in the app (and with Apple). */
export const needsPasswordToDelete = (user: Pick<UserDto, 'authProviders'> | undefined) => user?.authProviders?.includes('password') ?? true;

/**
 * A fresh Sign in with Apple authorization code, so the server can revoke the app's access to the Apple ID
 * when the account is deleted (Apple requires it). 'cancelled' when the user closes Apple's sheet.
 */
async function appleCodeForDeletion(): Promise<string | null | 'cancelled'> {
  try {
    const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    return credential.authorizationCode ?? null;
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return 'cancelled';
    return null; // Apple unavailable: the account is still deleted; the server logs the missing revocation
  }
}

/**
 * DELETE /v1/me. Accounts with a password send it; accounts without one send `confirm: true`. Accounts that
 * use Sign in with Apple also send a fresh Apple authorization code for the revocation. Resolves false when
 * the user cancelled at Apple's sheet (nothing deleted).
 */
export function useDeleteAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (password?: string): Promise<boolean> => {
      // A cache from before `authProviders` existed does not say how the account signs in: ask.
      const cached = qc.getQueryData<UserDto>(qk.me);
      const user = cached?.authProviders ? cached : await api.get<UserDto>('/v1/me');
      const appleCode = user.authProviders?.includes('apple') ? await appleCodeForDeletion() : null;
      if (appleCode === 'cancelled') return false;
      await api.del<void>('/v1/me', {
        ...(needsPasswordToDelete(user) ? { password } : { confirm: true }),
        ...(appleCode ? { appleAuthorizationCode: appleCode } : {}),
      });
      return true;
    },
  });
}

/** Free or Premium, this month's usage and the renewal date: always the server's answer. */
export function usePlan(enabled = true) {
  return useQuery({ queryKey: qk.plan, queryFn: () => api.get<PlanStatusDto>('/v1/me/plan'), enabled, staleTime: 60_000 });
}

/** After a purchase or restore the server learns it from RevenueCat's webhook: ask again for up to ~10 s. */
export async function refreshPlanUntilPremium(qc: QueryClient): Promise<void> {
  for (let i = 0; i < 5; i++) {
    if (i) await new Promise((r) => setTimeout(r, 2500));
    try {
      const plan = await api.get<PlanStatusDto>('/v1/me/plan');
      qc.setQueryData(qk.plan, plan);
      if (plan.plan === 'premium') break;
    } catch {
      // Offline for a moment: try again.
    }
  }
  void qc.invalidateQueries({ queryKey: qk.me, exact: true });
}

export function useGeoSearch(q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: qk.geo(query),
    queryFn: ({ signal }) => api.get<GeoSearchResult[]>('/v1/geo/search', { q: query }, { signal }),
    enabled: query.length >= 2,
    staleTime: 24 * 60 * 60_000,
  });
}
