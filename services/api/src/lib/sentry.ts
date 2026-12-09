/**
 * Backend error reporting (Sentry), only when SENTRY_DSN is set. Only unexpected errors (HTTP 500) are
 * sent, with the user's id and the route; never request bodies, headers, query strings, emails, tokens,
 * signed image URLs or images (docs/privacidad-seguridad.md).
 */
import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';
import type { Config } from '../config.ts';

const SECRETS = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<email>'],
  [/\b(sig|token|exp|u|apikey|key|password)=[^&\s"']+/gi, '$1=<redacted>'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer <redacted>'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, '<jwt>'],
  [/\b(sk|sb_secret|sb_publishable|rcb|appl)_[A-Za-z0-9_]{8,}/g, '<key>'],
  [/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgres://<redacted>'],
] as const;

/** Text with emails, tokens, keys, signed URL parameters and connection strings removed. */
export function scrubText(s: string): string {
  return SECRETS.reduce((acc, [re, to]) => acc.replace(re, to), s);
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) event.request = { method: event.request.method, url: event.request.url ? scrubText(event.request.url.split('?')[0]!) : undefined };
  event.user = event.user?.id ? { id: String(event.user.id) } : undefined;
  delete event.extra;
  delete event.breadcrumbs;
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value);
    for (const f of ex.stacktrace?.frames ?? []) delete f.vars;
  }
  return event;
}

let enabled = false;

export function initSentry(cfg: Pick<Config, 'SENTRY_DSN' | 'SENTRY_ENVIRONMENT'>): void {
  if (!cfg.SENTRY_DSN || enabled) return;
  Sentry.init({
    dsn: cfg.SENTRY_DSN,
    environment: cfg.SENTRY_ENVIRONMENT,
    // Collect nothing about the request or the user on its own (scrubEvent also strips it).
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, databaseQueryData: false, stackFrameVariables: false },
    // Only what this file reports: no automatic HTTP/database instrumentation, no tracing.
    defaultIntegrations: false,
    integrations: [Sentry.linkedErrorsIntegration()],
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeSend: (event) => scrubEvent(event),
  });
  enabled = true;
}

export function reportError(err: unknown, where: { userId?: string; route?: string; method?: string }): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (where.userId) scope.setUser({ id: where.userId });
    if (where.route) scope.setTag('route', where.route);
    if (where.method) scope.setTag('method', where.method);
    Sentry.captureException(err);
  });
}

export async function flushSentry(): Promise<void> {
  if (enabled) await Sentry.flush(2000);
}
