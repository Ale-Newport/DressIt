import { afterEach, describe, expect, it, vi } from 'vitest';
import { macFirst } from '../src/mac.ts';
import { containerEnv } from '../src/routing.ts';

const secret = 'test-secret';
function response(body: string, length = body.length) {
  return new Response(body, { headers: { 'x-dressit-length': String(length), 'x-model': 'local' } });
}
const health = () => response('{"ok":true,"loaded":false}');
const request = () => new Request('http://ai.internal/v1/edit?a=b', {
  method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=F', 'x-custom': 'cloud only' },
  body: new Uint8Array([0, 1, 255]),
});
const fallback = () => vi.fn(async (r: Request) => new Response(await r.arrayBuffer()));
function setup(send: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const mock = vi.fn(send);
  const env = { MAC_GATEWAY: { fetch: mock as unknown as Fetcher['fetch'] }, MAC_SECRET: secret };
  const cloud = fallback();
  return { mock, cloud, route: (r = request(), target: 'ai' | 'vision' = 'ai') => macFirst(target, r, env, cloud) };
}
afterEach(() => vi.useRealTimers());

describe('Mac first', () => {
  it('uses the private binding even on lazy MLX, authenticates the probe and the job, and caches health per service', async () => {
    vi.useFakeTimers();
    const { route, cloud, mock } = setup((url) => url.endsWith('health') ? health() : response('photo'));
    expect(await (await route()).text()).toBe('photo');
    const again = await route();
    expect(again.headers.get('x-model')).toBe('local');
    expect(mock).toHaveBeenCalledTimes(3);
    for (const [, init] of mock.mock.calls) {
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + secret);
      expect(new Headers(init.headers).has('x-custom')).toBe(false);
      expect(init.redirect).toBe('manual');
    }
    expect(mock.mock.calls[1]![0]).toBe('http://dressit-mac/ai/v1/edit?a=b');
    expect(cloud).not.toHaveBeenCalled();
    await route(new Request('http://vision.internal/health'), 'vision');
    expect(cloud).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5100);
    await route(new Request('http://ai.internal/health'));
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it('accepts a ready Vision service and keeps the multipart boundary', async () => {
    const { route, mock, cloud } = setup((url) => url.endsWith('health') ? response('{"status":"ok","models":{"clip":true,"easyocr":false}}') : response('{}'));
    await route(new Request('http://vision.internal/v1/matte', request()), 'vision');
    expect(new Headers(mock.mock.calls[1]![1].headers).get('content-type')).toContain('boundary=F');
    expect(cloud).not.toHaveBeenCalled();
  });

  it.each(['offline', 'wrong secret', 'unhealthy'])('caches a failed probe (%s) and retries after expiry', async (failure) => {
    vi.useFakeTimers();
    const { route, mock, cloud } = setup(() => {
      if (failure === 'offline') throw Error();
      return failure === 'wrong secret' ? new Response(null, { status: 401 }) : response('{"ok":false}');
    });
    await route();
    await route();
    expect(mock).toHaveBeenCalledTimes(1);
    expect(cloud).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(5100);
    await route();
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it.each(['network', 'mid-body', 'truncated', 'unauthorised', 'server error'])('replays once on %s and invalidates health', async (failure) => {
    const { route, mock, cloud } = setup((url) => {
      if (url.endsWith('health')) return health();
      if (failure === 'network') throw Error('disconnected');
      if (failure === 'mid-body') return new Response(new ReadableStream({
        start(c) { c.enqueue(new Uint8Array([1])); },
        pull(c) { c.error(Error('disconnected')); },
      }));
      if (failure === 'truncated') return response('half', 8);
      return new Response(null, { status: failure === 'unauthorised' ? 403 : 500 });
    });
    const result = await route();
    expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([0, 1, 255]);
    expect(cloud).toHaveBeenCalledTimes(1);
    const replay = cloud.mock.calls[0]![0];
    expect(replay.url).toBe(request().url);
    expect(replay.headers.has('authorization')).toBe(false);
    expect(replay.headers.get('x-custom')).toBe('cloud only');
    await route();
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it.each([400, 413, 415, 422])('passes on a refusal (%i) without waking the cloud or giving up on the Mac', async (status) => {
    const { route, mock, cloud } = setup((url) => (url.endsWith('health') ? health() : new Response('{"detail":"no"}', { status, headers: { 'x-dressit-length': '15' } })));
    const result = await route();
    expect(result.status).toBe(status);
    expect(await result.text()).toBe('{"detail":"no"}');
    await route();
    expect(cloud).not.toHaveBeenCalled();
    expect(mock).toHaveBeenCalledTimes(3); // one probe, two jobs
  });

  it('keeps secrets out of all containers and falls back without configuration', async () => {
    for (const name of ['api', 'vision', 'ai'] as const) expect(containerEnv(name, { MAC_SECRET: secret })).not.toHaveProperty('MAC_SECRET');
    const cloud = fallback();
    await macFirst('ai', request(), {}, cloud);
    expect(cloud).toHaveBeenCalledOnce();
  });
});
