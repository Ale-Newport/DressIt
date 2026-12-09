/**
 * Revokes a user's Sign in with Apple authorization when the account is deleted, as Apple requires of apps
 * that offer Sign in with Apple. The app asks Apple for a fresh authorization code at deletion and sends it;
 * the server exchanges it for a refresh token and revokes that token (Sign in with Apple REST API).
 *
 * Needs the Sign in with Apple key (.p8) of the team: APPLE_TEAM_ID, APPLE_SIGNIN_KEY_ID,
 * APPLE_SIGNIN_PRIVATE_KEY and APPLE_CLIENT_ID (the app's bundle id). Without them nothing is revoked.
 */
import { importPKCS8, SignJWT } from 'jose';
import type { Config } from '../config.ts';

const APPLE = 'https://appleid.apple.com';

type AppleConfig = Pick<Config, 'APPLE_TEAM_ID' | 'APPLE_SIGNIN_KEY_ID' | 'APPLE_SIGNIN_PRIVATE_KEY' | 'APPLE_CLIENT_ID'>;

export function appleRevocationConfigured(cfg: AppleConfig): boolean {
  return !!(cfg.APPLE_TEAM_ID && cfg.APPLE_SIGNIN_KEY_ID && cfg.APPLE_SIGNIN_PRIVATE_KEY && cfg.APPLE_CLIENT_ID);
}

/** The client secret Apple expects: a short-lived ES256 JWT signed with the team's Sign in with Apple key. */
export async function appleClientSecret(cfg: AppleConfig, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = await importPKCS8(cfg.APPLE_SIGNIN_PRIVATE_KEY!.replace(/\\n/g, '\n'), 'ES256');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: cfg.APPLE_SIGNIN_KEY_ID! })
    .setIssuer(cfg.APPLE_TEAM_ID!)
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .setAudience(APPLE)
    .setSubject(cfg.APPLE_CLIENT_ID!)
    .sign(key);
}

async function post(path: string, form: Record<string, string>, fetcher: typeof fetch): Promise<Response> {
  return fetcher(`${APPLE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000),
  });
}

export type AppleRevocation = 'revoked' | 'not-configured' | 'failed';

/** Exchanges the authorization code and revokes the resulting refresh token. Never throws. */
export async function revokeAppleAuthorization(cfg: AppleConfig, authorizationCode: string, fetcher: typeof fetch = fetch): Promise<AppleRevocation> {
  if (!appleRevocationConfigured(cfg)) return 'not-configured';
  try {
    const secret = await appleClientSecret(cfg);
    const base = { client_id: cfg.APPLE_CLIENT_ID!, client_secret: secret };
    const tokenRes = await post('/auth/token', { ...base, code: authorizationCode, grant_type: 'authorization_code' }, fetcher);
    if (!tokenRes.ok) return 'failed';
    const tokens = (await tokenRes.json()) as { refresh_token?: string; access_token?: string };
    const token = tokens.refresh_token ?? tokens.access_token;
    if (!token) return 'failed';
    const revoke = await post('/auth/revoke', { ...base, token, token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token' }, fetcher);
    return revoke.ok ? 'revoked' : 'failed';
  } catch {
    return 'failed';
  }
}
