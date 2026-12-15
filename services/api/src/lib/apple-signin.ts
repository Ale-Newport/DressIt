/**
 * Sign in with Apple, checked by the API itself (no third-party identity service): the app sends the identity
 * token Apple gave it and the raw nonce whose SHA-256 it passed to Apple. The token must be signed by Apple
 * (keys at appleid.apple.com/auth/keys, cached), issued for this app's bundle id and carry that nonce, so a
 * token taken from another app or replayed with another nonce is rejected.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { unauthorized } from './errors.ts';

export const APPLE_ISSUER = 'https://appleid.apple.com';

export interface AppleIdentity {
  /** Apple's stable user id for this team (`sub`). */
  subject: string;
  /** Lower-cased; may be a private relay address. Empty when Apple did not include it. */
  email: string;
  emailVerified: boolean;
}

let defaultKeys: JWTVerifyGetKey | null = null;
function appleKeys(): JWTVerifyGetKey {
  defaultKeys ??= createRemoteJWKSet(new URL(`${APPLE_ISSUER}/auth/keys`), { cacheMaxAge: 60 * 60_000, cooldownDuration: 30_000 });
  return defaultKeys;
}

const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');

export async function verifyAppleIdentityToken(token: string, rawNonce: string, clientId: string, keys: JWTVerifyGetKey = appleKeys()): Promise<AppleIdentity> {
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(token, keys, { issuer: APPLE_ISSUER, audience: clientId, algorithms: ['RS256'] }));
  } catch {
    throw unauthorized('No se ha podido verificar el inicio de sesión con Apple.');
  }
  const expected = Buffer.from(sha256Hex(rawNonce));
  const got = Buffer.from(typeof payload.nonce === 'string' ? payload.nonce : '');
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) throw unauthorized('No se ha podido verificar el inicio de sesión con Apple.');
  if (typeof payload.sub !== 'string' || !payload.sub) throw unauthorized();
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  // Apple sends email_verified as a boolean or as the string "true".
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  return { subject: payload.sub, email, emailVerified };
}
