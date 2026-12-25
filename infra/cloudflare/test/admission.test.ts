import { describe, expect, it } from 'vitest';
import { admission } from '../src/admission.ts';

const HOST = 'https://api.example.com';
const env = { JWT_SECRET: 'j'.repeat(40), IMAGE_URL_SECRET: 'i'.repeat(40), REVENUECAT_WEBHOOK_AUTH: 'Bearer hook-secret' };
const ask = (path: string, headers: Record<string, string> = {}, method = 'GET', now?: number) => admission(new Request(HOST + path, { method, headers }), env, now);

// The API's own classes sign here, so the two copies of each check cannot drift apart. Imported by a computed
// path: they are Node code, and this project type-checks against the Worker's runtime.
const api = new URL('../../../services/api/src/lib', (import.meta as unknown as { url: string }).url).href;
const { TokenService } = (await import(`${api}/tokens.ts`)) as { TokenService: new (secret: string) => { signAccess(userId: string): Promise<string> } };
const { UrlSigner } = (await import(`${api}/signing.ts`)) as { UrlSigner: new (secret: string, base: string) => { sign(userId: string, imageId: string, variant: string): string } };

describe('who may wake the API', () => {
  it('no one without a session, a signature or a sign-in', async () => {
    for (const path of ['/', '/health', '/wp-login.php', '/.env', '/v2/me']) expect(await ask(path), path).toBe('not_found');
    for (const path of ['/v1/me', '/v1/nothing', '/v1/images/abc', '/v1/webhooks/revenuecat']) expect(await ask(path), path).toBe('unauthorized');
    expect(await ask('/v1/auth/login')).toBe('not_found');
  });

  it('a session the API signed, until it expires', async () => {
    const token = await new TokenService(env.JWT_SECRET).signAccess('6f1f7f5e-0000-4000-8000-000000000000');
    const authorization = `Bearer ${token}`;
    expect(await ask('/v1/me', { authorization })).toBe('yes');
    expect(await ask('/v1/me', { authorization }, 'GET', Date.now() + 16 * 60_000)).toBe('unauthorized');
    expect(await ask('/v1/me', { authorization: `Bearer ${await new TokenService('x'.repeat(40)).signAccess('u')}` })).toBe('unauthorized');
    const [, payload, signature] = token.split('.');
    const none = btoa('{"alg":"none"}').replace(/=/g, '');
    expect(await ask('/v1/me', { authorization: `Bearer ${none}.${payload}.${signature}` })).toBe('unauthorized');
    for (const junk of ['Bearer ', 'Bearer a.b.c', 'Bearer a.b.c.d', 'Basic abc', 'Bearer ñ.ñ.ñ']) expect(await admission({ url: `${HOST}/v1/me`, method: 'GET', headers: { get: () => junk } } as unknown as Request, env), junk).toBe('unauthorized');
  });

  it('a signed image link, for that image only and until it expires', async () => {
    const link = new UrlSigner(env.IMAGE_URL_SECRET, HOST).sign('user-1', 'image-1', 'thumb');
    const path = link.slice(HOST.length);
    expect(await ask(path)).toBe('yes');
    expect(await ask(path.replace('image-1', 'image-2'))).toBe('unauthorized');
    expect(await ask(path.replace('v=thumb', 'v=original'))).toBe('unauthorized');
    expect(await ask(path, {}, 'GET', Date.now() + 14 * 3600_000)).toBe('unauthorized');
  });

  it('signing in and the webhook', async () => {
    for (const path of ['/v1/auth/login', '/v1/auth/refresh', '/v1/auth/password/forgot']) expect(await ask(path, {}, 'POST'), path).toBe('yes');
    expect(await ask('/v1/webhooks/revenuecat', { authorization: 'Bearer hook-secret' }, 'POST')).toBe('yes');
    expect(await ask('/v1/webhooks/revenuecat', { authorization: 'Bearer other' }, 'POST')).toBe('unauthorized');
  });

  it('leaves the decision to the API when the Worker lacks the secret', async () => {
    expect(await admission(new Request(`${HOST}/v1/me`), {})).toBe('yes');
  });
});
