/**
 * Who may wake the API's container. Its running time counts against a monthly allowance (4 GiB, 10 idle
 * minutes per start): a scanner asking for `/wp-login.php` every few minutes would use it up and pause the
 * app until the 1st. So the Worker checks, before anything starts, what the API will check again: a session
 * for the account's routes, a signature for an image, the secret for the webhook. Signing in needs no
 * session and still wakes it.
 */
const SIGN_IN = new Set(['/v1/auth/register', '/v1/auth/login', '/v1/auth/refresh', '/v1/auth/logout', '/v1/auth/apple', '/v1/auth/password/forgot', '/v1/auth/password/reset']);

export type Admission = 'yes' | 'unauthorized' | 'not_found';

const encoder = new TextEncoder();

function base64url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function signedBy(secret: string, message: string, signature: string): Promise<boolean> {
  const bytes = base64url(signature);
  if (!bytes) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(message));
}

/** The API's access token (services/api/src/lib/tokens.ts): HS256, not expired. */
async function hasSession(authorization: string | null, secret: string, now: number): Promise<boolean> {
  const [header, payload, signature, extra] = authorization?.startsWith('Bearer ') ? authorization.slice(7).split('.') : [];
  if (!header || !payload || !signature || extra !== undefined) return false;
  try {
    const read = (part: string) => JSON.parse(new TextDecoder().decode(base64url(part) ?? undefined)) as Record<string, unknown>;
    if (read(header).alg !== 'HS256') return false;
    const { exp } = read(payload);
    if (typeof exp !== 'number' || exp * 1000 <= now) return false;
  } catch {
    return false;
  }
  return signedBy(secret, `${header}.${payload}`, signature);
}

/** A signed image link (services/api/src/lib/signing.ts), not expired. */
async function hasImageLink(url: URL, id: string, secret: string, now: number): Promise<boolean> {
  const q = (name: string) => url.searchParams.get(name) ?? '';
  const exp = Number(q('exp'));
  return exp * 1000 >= now && signedBy(secret, `${q('u')}:${id}:${q('v')}:${exp}`, q('sig'));
}

export async function admission(request: Request, env: Record<string, unknown>, now = Date.now()): Promise<Admission> {
  const url = new URL(request.url);
  const path = decodeURIComponent(url.pathname); // publicRoute has refused malformed ones
  if (!path.startsWith('/v1/')) return 'not_found';
  if (SIGN_IN.has(path)) return request.method === 'POST' ? 'yes' : 'not_found';
  const check = async (secret: unknown, valid: (secret: string) => Promise<boolean> | boolean): Promise<Admission> =>
    // A secret this Worker does not have: the API decides.
    typeof secret !== 'string' || !secret || (await valid(secret)) ? 'yes' : 'unauthorized';
  if (path === '/v1/webhooks/revenuecat') return check(env.REVENUECAT_WEBHOOK_AUTH, (s) => request.headers.get('authorization') === s);
  const image = /^\/v1\/images\/([^/]+)$/.exec(path);
  if (image) return check(env.IMAGE_URL_SECRET, (s) => hasImageLink(url, image[1]!, s, now));
  return check(env.JWT_SECRET, (s) => hasSession(request.headers.get('authorization'), s, now));
}
