import { decodeProtectedHeader, decodeJwt, exportPKCS8, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { appleClientSecret, revokeAppleAuthorization } from '../../src/lib/apple-revoke.ts';

async function cfg() {
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  return { APPLE_TEAM_ID: 'TEAM123456', APPLE_SIGNIN_KEY_ID: 'KEY1234567', APPLE_SIGNIN_PRIVATE_KEY: await exportPKCS8(privateKey), APPLE_CLIENT_ID: 'com.example.dressit' };
}

describe('Sign in with Apple revocation at account deletion', () => {
  it('signs the client secret the way Apple expects', async () => {
    const c = await cfg();
    const jwt = await appleClientSecret(c, 1_800_000_000);
    expect(decodeProtectedHeader(jwt)).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(decodeJwt(jwt)).toEqual({ iss: 'TEAM123456', iat: 1_800_000_000, exp: 1_800_000_300, aud: 'https://appleid.apple.com', sub: 'com.example.dressit' });
  });

  it('exchanges the code and revokes the refresh token', async () => {
    const calls: Array<{ path: string; form: URLSearchParams }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      const form = new URLSearchParams(String(init.body));
      calls.push({ path: new URL(url).pathname, form });
      if (url.endsWith('/auth/token')) return Response.json({ refresh_token: 'r-token', access_token: 'a-token' });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    expect(await revokeAppleAuthorization(await cfg(), 'code-1', fetcher)).toBe('revoked');
    expect(calls.map((c) => c.path)).toEqual(['/auth/token', '/auth/revoke']);
    expect(calls[0]!.form.get('code')).toBe('code-1');
    expect(calls[0]!.form.get('grant_type')).toBe('authorization_code');
    expect(calls[1]!.form.get('token')).toBe('r-token');
    expect(calls[1]!.form.get('token_type_hint')).toBe('refresh_token');
    expect(calls[1]!.form.get('client_id')).toBe('com.example.dressit');
  });

  it('does nothing without the key and reports a refused code without throwing', async () => {
    let called = false;
    const never = (async () => ((called = true), new Response(null))) as unknown as typeof fetch;
    expect(await revokeAppleAuthorization({ APPLE_TEAM_ID: undefined, APPLE_SIGNIN_KEY_ID: undefined, APPLE_SIGNIN_PRIVATE_KEY: undefined, APPLE_CLIENT_ID: undefined }, 'c', never)).toBe('not-configured');
    expect(called).toBe(false);
    const refused = (async () => Response.json({ error: 'invalid_grant' }, { status: 400 })) as unknown as typeof fetch;
    expect(await revokeAppleAuthorization(await cfg(), 'old-code', refused)).toBe('failed');
  });
});
