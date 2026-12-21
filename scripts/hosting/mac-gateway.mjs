// The private VPC service points only to this loopback port. Never route arbitrary
// hosts, /v1/release, operator paths or the legacy discovery tunnel.
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { socketPath } from './staging-api.mjs';

const paths = {
  ai: ['edit', 'tryon', 'tryon/check', 'describe', 'garments', 'identify', 'verify', 'restore'],
  vision: ['analyze', 'segment/points', 'matte', 'compare', 'catalog/check', 'embed/image', 'embed/text', 'ocr'],
};

// Forward the user's own bearer token, never the gateway credential. A fixed
// socket avoids exposing the API to the LAN or forwarding to a recycled TCP port.
function staging(req, res, path, socket) {
  if (!/^(?:\/health|\/v1\/[^?#\\]+)(?:\?[^#]*)?$/.test(path) ||
      !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return res.writeHead(404).end();
  const headers = { host: 'dressit-api-staging.anewportd.workers.dev' };
  for (const [from, to] of [['x-dressit-user', 'authorization'], ['x-dressit-ip', 'cf-connecting-ip'],
    ['content-type', 'content-type'], ['user-agent', 'user-agent'], ['content-length', 'content-length']]) {
    if (req.headers[from]) headers[to] = req.headers[from];
  }
  const proxy = request({ socketPath: socket, path, method: req.method, headers, agent: false }, (upstream) => {
    res.setHeader('x-dressit-origin', 'staging');
    for (const key of ['content-type', 'content-disposition', 'retry-after', 'x-content-type-options', 'x-frame-options', 'content-security-policy']) {
      if (upstream.headers[key]) res.setHeader(key, upstream.headers[key]);
    }
    res.writeHead(upstream.statusCode);
    upstream.on('error', () => res.destroy());
    upstream.pipe(res);
  });
  proxy.setTimeout(105_000, () => proxy.destroy());
  proxy.on('error', () => res.headersSent ? res.destroy() : res.writeHead(502).end());
  res.on('close', () => proxy.destroy());
  req.pipe(proxy);
}

export function gateway(secret, send = fetch, socket = socketPath) {
  if (!secret || secret.length < 32) throw Error('Missing or weak Mac secret');
  const expected = Buffer.from('Bearer ' + secret);
  return createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const fail = (status) => res.writeHead(status).end();
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return fail(401);
    if (req.url.startsWith('/staging/')) return staging(req, res, req.url.slice('/staging'.length), socket);
    const match = /^\/(ai|vision)(\/[^?]*)(\?.*)?$/.exec(req.url);
    if (!match) return fail(404);
    const [, target, path, query = ''] = match;
    const allowed = req.method === 'GET' ? path === '/health' :
      req.method === 'POST' && paths[target].some((p) => path === '/v1/' + p);
    if (!allowed) return fail(404);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 40_000_000) return fail(413);
        chunks.push(chunk);
      }
      const port = target === 'ai' ? 8189 : 8001;
      const upstream = await send('http://127.0.0.1:' + port + path + query, {
        method: req.method, redirect: 'manual', signal: AbortSignal.timeout(110_000),
        headers: { 'content-type': req.headers['content-type'] ?? 'application/json' },
        body: size ? Buffer.concat(chunks) : undefined,
      });
      const data = Buffer.from(await upstream.arrayBuffer());
      for (const key of ['content-type', 'x-generation-seconds', 'x-model', 'x-timings']) {
        const value = upstream.headers.get(key);
        if (value) res.setHeader(key, value);
      }
      res.setHeader('x-dressit-length', data.length);
      res.writeHead(upstream.status).end(data);
    } catch {
      fail(502);
    }
  });
}

if (import.meta.main) {
  const state = join(homedir(), 'Library/Application Support/DressIt');
  const server = gateway(readFileSync(join(state, 'mac-secret'), 'utf8').trim());
  server.listen(8190, '127.0.0.1', () => {
    const child = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--protocol', 'quic', 'run',
      '--token-file', join(state, 'mac-tunnel-token')], { stdio: 'inherit' });
    child.on('exit', (code) => process.exit(code ?? 1));
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  });
}
