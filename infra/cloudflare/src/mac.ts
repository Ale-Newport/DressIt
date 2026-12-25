import { visionModelsLoaded } from './routing.ts';

type Target = 'ai' | 'vision';
type Gateway = Pick<Fetcher, 'fetch'>;
type Config = { MAC_GATEWAY?: Gateway; MAC_SECRET?: string };
type Probe = { until: number; health: string | null };

// Only plain data may outlive a Workers request. Never share a response stream or an
// in-flight fetch across isolates' request contexts.
const probes = new WeakMap<Gateway, Partial<Record<Target, Probe>>>();
const TTL = 5000;

/** What the service answers to a request that is wrong whoever serves it: final, not a sign that the Mac is down. */
const REFUSED = new Set([400, 413, 415, 422]);

async function local(gateway: Gateway, secret: string, path: string, timeout: number, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('authorization', 'Bearer ' + secret);
  const response = await gateway.fetch('http://dressit-mac' + path, {
    ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(timeout),
  });
  // Wait for the last byte before committing the response. A lost tunnel can fail
  // *after* status 200. The gateway reports the length independently of HTTP framing.
  const bytes = await response.arrayBuffer();
  const length = response.headers.get('x-dressit-length');
  if ((response.status !== 200 && !(init.method && REFUSED.has(response.status))) || !bytes.byteLength || length !== String(bytes.byteLength)) throw Error('Mac unavailable');
  return { bytes, headers: response.headers, status: response.status };
}

export async function macFirst(
  target: Target, request: Request, env: Config, cloud: (request: Request) => Promise<Response>,
): Promise<Response> {
  const { MAC_GATEWAY: gateway, MAC_SECRET: secret } = env;
  if (!gateway || !secret) return cloud(request);
  const url = new URL(request.url);
  const cache = probes.get(gateway) ?? {};
  probes.set(gateway, cache);
  let body: ArrayBuffer | null = null;
  try {
    let probe = cache[target];
    if (!probe || probe.until <= Date.now()) {
      const result = await local(gateway, secret, '/' + target + '/health', 900);
      const health = new TextDecoder().decode(result.bytes);
      const status = JSON.parse(health);
      // MLX loads lazily on the Mac. Vision preloads in the background.
      const ready = target === 'ai'
        ? status.ok === true
        : status.status === 'ok' && Object.keys(status.models ?? {}).length > 0 && visionModelsLoaded(status);
      if (!ready) throw Error('Mac not ready');
      probe = cache[target] = { until: Date.now() + TTL, health };
    }
    if (!probe.health) return cloud(request);
    if (request.method === 'GET' && url.pathname === '/health') {
      return new Response(probe.health, { headers: { 'content-type': 'application/json' } });
    }
    const headers = new Headers();
    const type = request.headers.get('content-type');
    if (type) headers.set('content-type', type); // includes multipart boundary
    body = request.body ? await request.arrayBuffer() : null;
    const timeout = target === 'vision' ? 90_000 : ['/v1/describe', '/v1/identify', '/v1/tryon/check'].includes(url.pathname) ? 20_000 : 100_000;
    const result = await local(gateway, secret, '/' + target + url.pathname + url.search, timeout, {
      method: request.method, headers, body,
    });
    const output = new Headers();
    for (const key of ['content-type', 'x-generation-seconds', 'x-model', 'x-timings']) {
      const value = result.headers.get(key);
      if (value) output.set(key, value);
    }
    return new Response(result.bytes, { status: result.status, headers: output });
  } catch {
    cache[target] = { until: Date.now() + TTL, health: null };
    // Never log a photo, URL parameters, or the secret. Retry exactly once via
    // the original DO, with its normal budget checks and no Mac headers.
    return cloud(body === null ? request : new Request(request.url, { method: request.method, headers: request.headers, body }));
  }
}
