/**
 * Personal data never leaves the device in crash reports or analytics: tokens, the query of signed image
 * URLs (`?u=<userId>&sig=…`), request bodies, base64 images and emails.
 */

const DATA_URI = /data:[\w.+-]+\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g;
const BEARER = /\bBearer\s+[^\s"']+/gi;
const JWT = /\beyJ[\w-]*\.[\w-]+\.[\w-]*/g;
const URL_QUERY = /\b([a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BASE64 = /[A-Za-z0-9+/_-]{100,}={0,2}/g;

export function redact(s: string): string {
  return s
    .replace(DATA_URI, '[base64]')
    .replace(BEARER, 'Bearer [token]')
    .replace(JWT, '[token]')
    .replace(URL_QUERY, '$1')
    .replace(EMAIL, '[email]')
    .replace(BASE64, '[base64]');
}

/** For analytics properties, which are dropped rather than redacted: any URL, email, token or base64-like run. */
const SENSITIVE = /[a-z][a-z0-9+.-]*:\/\/|[^\s@]+@[^\s@]+\.[a-z]{2,}|\beyJ[\w-]*\.|\bbearer\s|[A-Za-z0-9+/_=-]{40,}/i;
export const looksSensitive = (s: string) => SENSITIVE.test(s);

/** Keys whose values are secrets or bodies, wherever they appear. */
const DROP = /^(authorization|cookies?|set-cookie|password|secret|token|(access|refresh|id)_?token|query_string|body|response)$/i;
/** Left as they are: symbolication needs file names and debug ids untouched. */
const KEEP = new Set(['stacktrace', 'debug_meta', 'sdk']);

function scrub(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redact(value);
  if (!value || typeof value !== 'object') return value;
  if (depth > 12) return undefined;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (DROP.test(k)) continue;
    out[k] = KEEP.has(k) ? v : scrub(v, depth + 1);
  }
  return out;
}

/** Sentry `beforeSend`: the request keeps only its URL (no query), method and harmless headers; the user only its id. */
export function scrubEvent<T extends object>(event: T): T {
  const out = scrub(event) as T & { request?: { data?: unknown }; user?: { id?: unknown } };
  if (out.request) delete out.request.data;
  if (out.user) out.user = { id: out.user.id };
  return out;
}

/** Sentry `beforeBreadcrumb`. */
export function scrubBreadcrumb<T extends object>(breadcrumb: T): T {
  return scrub(breadcrumb) as T;
}
