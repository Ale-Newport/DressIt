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
