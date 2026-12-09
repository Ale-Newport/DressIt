import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { scrubBreadcrumb, scrubEvent } from './scrub';

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim();
const ENVIRONMENT = process.env.EXPO_PUBLIC_APP_ENV?.trim() || 'development';

/**
 * Crash and error reports (off without a DSN). No PII: no screenshots, view hierarchy or replay, the
 * user is only its id, and every event and breadcrumb goes through the scrubber (src/lib/scrub.ts).
 */
export function initSentry(): void {
  if (!DSN) return;
  const cfg = Constants.expoConfig;
  const build = Platform.OS === 'ios' ? cfg?.ios?.buildNumber : cfg?.android?.versionCode?.toString();
  Sentry.init({
    dsn: DSN,
    environment: ENVIRONMENT,
    release: `${cfg?.version ?? '0.0.0'}+${build ?? '0'}`,
    dist: build,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    // Crash reports only: no performance traces (product telemetry would need the analytics consent).
    tracesSampleRate: 0,
    integrations: [Sentry.expoRouterIntegration()],
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
}

export function setSentryUser(id: string | null): void {
  if (DSN) Sentry.setUser(id ? { id } : null);
}
