import PostHog from 'posthog-react-native';

import { looksSensitive } from './scrub';

/** Every event the app may send and the only properties each may carry. Anything else is dropped. */
const EVENTS = {
  onboarding_started: [],
  onboarding_completed: [],
  garment_capture_started: [],
  garment_capture_completed: ['duration_ms', 'count'],
  ai_generation_succeeded: ['kind', 'duration_ms'],
  ai_generation_failed: ['kind', 'duration_ms', 'error_code'],
  outfit_created: [],
  outfit_accepted: [],
  tryon_used: [],
  shop_recommendation_opened: [],
  paywall_viewed: ['source'],
  paywall_closed: [],
  purchase_completed: ['product_id'],
  restore_completed: [],
  navigation_error: ['route'],
} as const satisfies Record<string, readonly string[]>;

export type AnalyticsEvent = keyof typeof EVENTS;
type Props<E extends AnalyticsEvent> = Partial<Record<(typeof EVENTS)[E][number], string | number>>;

/** The event's allowed properties: finite numbers, booleans and short strings that are not a URL, email, token or base64. */
export function sanitizeEvent(event: string, props: Record<string, unknown> = {}): Record<string, string | number | boolean> | null {
  const allowed: readonly string[] | undefined = (EVENTS as Record<string, readonly string[]>)[event];
  if (!allowed) return null;
  const out: Record<string, string | number | boolean> = {};
  for (const key of allowed) {
    const v = props[key];
    if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') out[key] = v;
    else if (typeof v === 'string' && v.length <= 80 && !looksSensitive(v)) out[key] = v;
  }
  return out;
}

const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=.*\d)[A-Za-z0-9_-]{16,})$/i;

/** Expo Router pathname as a screen name: `/garment/0b6f…` → `/garment/:id`. */
export function screenName(pathname: string): string {
  return pathname
    .split('/')
    .map((seg) => (ID_SEGMENT.test(seg) ? ':id' : seg))
    .join('/');
}

const KEY = process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim();

/**
 * PostHog (EU). Nothing is sent until the user grants the `analytics` consent; no autocapture, no
 * session replay, no lifecycle events, no GeoIP; the person is only the DressIt user id.
 */
const posthog = KEY
  ? new PostHog(KEY, {
      host: 'https://eu.i.posthog.com',
      defaultOptIn: false,
      personProfiles: 'identified_only',
      disableGeoip: true,
      captureAppLifecycleEvents: false,
      enableSessionReplay: false,
    })
  : null;

let userId: string | null = null;

export function track<E extends AnalyticsEvent>(event: E, props?: Props<E>): void {
  const clean = sanitizeEvent(event, props);
  if (posthog && clean) posthog.capture(event, clean);
}

export function trackScreen(pathname: string): void {
  void posthog?.screen(screenName(pathname));
}

interface Job {
  id: string;
  status: string;
  createdAt: string;
  finishedAt: string | null;
}
const reported = new Set<string>();

/** An AI job that polling saw running and now finished: its outcome and duration, reported once. */
export function trackGeneration(kind: string, prev: Job | null | undefined, next: Job | null | undefined, running: ReadonlySet<string>, succeeded: ReadonlySet<string>): void {
  if (!prev || !next || prev.id !== next.id || !running.has(prev.status) || running.has(next.status) || reported.has(next.id)) return;
  reported.add(next.id);
  const duration_ms = next.finishedAt ? Date.parse(next.finishedAt) - Date.parse(next.createdAt) : undefined;
  if (succeeded.has(next.status)) track('ai_generation_succeeded', { kind, duration_ms });
  else track('ai_generation_failed', { kind, duration_ms, error_code: next.status });
}

/** Follows the server-side `analytics` consent. */
export async function setAnalyticsConsent(granted: boolean): Promise<void> {
  if (!posthog) return;
  if (!granted) return posthog.optOut();
  await posthog.optIn();
  if (userId) posthog.identify(userId);
}

/** The DressIt (Supabase) user id only: never the email or the name. Null on sign-out. */
export function identifyAnalytics(id: string | null): void {
  userId = id;
  if (!posthog) return;
  if (id) posthog.identify(id);
  else posthog.reset();
}
