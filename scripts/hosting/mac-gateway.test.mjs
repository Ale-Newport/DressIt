import { test } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { gateway } from './mac-gateway.mjs';

test('private gateway authenticates every request, restricts destinations and strips credentials', async (t) => {
  const key = 'x'.repeat(48);
  const hits = [];
  const server = gateway(key, async (url, opts) => {
    hits.push([url, opts.headers, opts.body?.toString()]);
    return new Response('ok');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const headers = { authorization: 'Bearer ' + key };
  for (const path of ['/ai/health', '/vision/health', '/ai/v1/edit', '/vision/v1/analyze']) {
    const method = path.endsWith('health') ? 'GET' : 'POST';
    for (const authorization of ['', 'Bearer ' + 'y'.repeat(48)]) {
      assert.equal((await fetch(base + path, { method, headers: { authorization } })).status, 401);
    }
  }
  for (const path of ['/ai/v1/release', '/vision/v1/edit', '//example.org', '/api/health']) {
    assert.equal((await fetch(base + path, { method: 'POST', headers })).status, 404);
  }
  assert.equal(hits.length, 0);
  const type = 'multipart/form-data; boundary=example';
  const reply = await fetch(base + '/vision/v1/matte?a=b', { method: 'POST', headers: { ...headers, 'content-type': type }, body: 'test' });
  assert.equal(reply.headers.get('x-dressit-length'), '2');
  await fetch(base + '/ai/health', { headers });
  assert.deepEqual(hits, [
    ['http://127.0.0.1:8001/v1/matte?a=b', { 'content-type': type }, 'test'],
    ['http://127.0.0.1:8189/health', { 'content-type': 'application/json' }, undefined],
  ]);
});

test('staging forwards only authorized API paths and preserves the user identity and response', async (t) => {
  const { createServer } = await import('node:http');
  const { stagingSettings } = await import('./staging-api.mjs');
  assert.equal(stagingSettings().S3_BUCKET, 'dressit-images-staging');
  const socket = '/tmp/dressit-test-' + crypto.randomUUID();
  const secret = 's'.repeat(48);
  const hits = [];
  const api = createServer(async (req, res) => {
    const data = [];
    for await (const chunk of req) data.push(chunk);
    hits.push([req.method, req.url, req.headers.authorization, req.headers['cf-connecting-ip'], Buffer.concat(data).toString()]);
    res.writeHead(201, { 'content-type': 'application/json' }).end('{}');
  });
  api.listen(socket);
  await once(api, 'listening');
  t.after(() => api.close());
  const proxy = gateway(secret, fetch, socket);
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => proxy.close());
  const base = 'http://127.0.0.1:' + proxy.address().port + '/staging';
  const headers = { authorization: 'Bearer ' + secret, 'x-dressit-user': 'Bearer tester', 'x-dressit-ip': '192.0.2.1' };
  assert.equal((await fetch(base + '/health')).status, 401);
  assert.equal((await fetch(base + '/internal/catalog', { headers })).status, 404);
  const response = await fetch(base + '/v1/me?q=x', { method: 'PATCH', body: 'data', headers });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('x-dressit-origin'), 'staging');
  assert.equal(await response.text(), '{}');
  assert.deepEqual(hits, [['PATCH', '/v1/me?q=x', 'Bearer tester', '192.0.2.1', 'data']]);
});
