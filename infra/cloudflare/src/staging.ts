import { publicRoute } from './routing.ts';

interface StagingConfig {
  MAC_GATEWAY?: Pick<Fetcher, 'fetch'>;
  MAC_SECRET?: string;
  SENTRY_ENVIRONMENT?: unknown;
  API_PUBLIC_URL?: unknown;
}

/** Without a container: it has refused to start, or the session is not one it signed (`unrecognised`). Never replay a mutation or a refresh. */
export async function stagingOverflow(env: StagingConfig, request: Request, body: ArrayBuffer | null): Promise<Response | null> {
  const { MAC_GATEWAY: gateway, MAC_SECRET: secret } = env;
  if (!gateway || !secret || env.SENTRY_ENVIRONMENT !== 'staging' ||
      env.API_PUBLIC_URL !== 'https://dressit-api-staging.anewportd.workers.dev') return null;
  const url = new URL(request.url);
  if (url.origin !== env.API_PUBLIC_URL || publicRoute(url.pathname) !== 'api' ||
      !(url.pathname === '/health' || url.pathname.startsWith('/v1/'))) return null;
  const headers = new Headers({ authorization: 'Bearer ' + secret });
  for (const [source, dest] of [
    ['authorization', 'x-dressit-user'], ['cf-connecting-ip', 'x-dressit-ip'],
    ['content-type', 'content-type'], ['user-agent', 'user-agent'],
  ] as const) {
    const value = request.headers.get(source);
    if (value) headers.set(dest, value);
  }
  try {
    const res = await gateway.fetch('http://dressit-mac/staging' + url.pathname + url.search, {
      method: request.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(110_000),
    });
    if (res.headers.get('x-dressit-origin') !== 'staging') return null;
    const out = new Headers({ 'cache-control': 'private, no-store' });
    for (const key of ['content-type', 'content-disposition', 'retry-after', 'x-content-type-options', 'x-frame-options', 'content-security-policy']) {
      const value = res.headers.get(key);
      if (value) out.set(key, value);
    }
    return new Response(res.body, { status: res.status, headers: out });
  } catch {
    return null;
  }
}

/**
 * A session or an image link this Worker cannot check. The Mac's API signs with its own keys and attends staging
 * while the container allowance is used up, so in staging it decides; anywhere else the answer is 401. Neither
 * way starts a container.
 */
export async function unrecognised(env: StagingConfig, request: Request): Promise<Response> {
  const body = request.body ? await request.arrayBuffer() : null;
  return (await stagingOverflow(env, request, body))
    ?? Response.json({ error: { code: 'unauthorized', message: 'Necesitas iniciar sesión.' } }, { status: 401 });
}
