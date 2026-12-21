import { describe, expect, it, vi } from 'vitest';
import { stagingOverflow } from '../src/staging.ts';

const origin = 'https://dressit-api-staging.anewportd.workers.dev';
function setup() {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    new Response('denied', { status: 401, headers: { 'x-dressit-origin': 'staging', 'set-cookie': 'discard' } }));
  return { fetch, env: { MAC_GATEWAY: { fetch: fetch as unknown as Fetcher['fetch'] }, MAC_SECRET: 'test',
    SENTRY_ENVIRONMENT: 'staging', API_PUBLIC_URL: origin } };
}

describe('only staging can use the private API on container exhaustion', () => {
  it('isolates environments and keeps operator paths out', async () => {
    const { env, fetch } = setup();
    for (const path of ['/internal/catalog', '/ready', '/metrics', '/docs', '/v1/../internal', '/_edge/health']) {
      expect(await stagingOverflow(env, new Request(origin + path), null)).toBeNull();
    }
    const req = new Request(origin + '/v1/home');
    expect(await stagingOverflow({ ...env, SENTRY_ENVIRONMENT: 'production' }, req, null)).toBeNull();
    expect(await stagingOverflow({ ...env, MAC_SECRET: undefined }, req, null)).toBeNull();
    expect(await stagingOverflow(env, new Request('https://other.invalid/v1/home'), null)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps API errors separate from tunnel errors and discards forged headers', async () => {
    const { env, fetch } = setup();
    const req = new Request(origin + '/v1/me?q=2', { method: 'PATCH', headers: {
      authorization: 'Bearer account', 'x-dressit-user': 'fake', 'x-dressit-ip': 'fake', 'cf-connecting-ip': '192.0.2.1',
    } });
    const data = new TextEncoder().encode('{}').buffer;
    const result = await stagingOverflow(env, req, data);
    expect(result?.status).toBe(401);
    expect(result?.headers.has('set-cookie')).toBe(false);
    expect(await result?.text()).toBe('denied');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('http://dressit-mac/staging/v1/me?q=2');
    expect(init.body).toBe(data);
    expect(init.method).toBe('PATCH');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer test');
    expect(headers.get('x-dressit-user')).toBe('Bearer account');
    expect(headers.get('x-dressit-ip')).toBe('192.0.2.1');
  });

  it('does not retry a write even when the tunnel disconnects', async () => {
    const { env, fetch } = setup();
    fetch.mockRejectedValueOnce(new Error('disconnected'));
    const req = new Request(origin + '/v1/auth/refresh', { method: 'POST' });
    expect(await stagingOverflow(env, req, new ArrayBuffer(8))).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
