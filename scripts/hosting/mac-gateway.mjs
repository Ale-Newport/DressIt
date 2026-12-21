// The private VPC service points only to this loopback port. Never route arbitrary
// hosts, /v1/release, the app API, or the legacy discovery tunnel.
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

const paths = {
  ai: ['edit', 'tryon', 'tryon/check', 'describe', 'garments', 'identify', 'verify', 'restore'],
  vision: ['analyze', 'segment/points', 'matte', 'compare', 'catalog/check', 'embed/image', 'embed/text', 'ocr'],
};

export function gateway(secret, send = fetch) {
  if (!secret || secret.length < 32) throw Error('Missing or weak Mac secret');
  const expected = Buffer.from('Bearer ' + secret);
  return createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const fail = (status) => res.writeHead(status).end();
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return fail(401);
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
