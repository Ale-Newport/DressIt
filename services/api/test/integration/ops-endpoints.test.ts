import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.ts';

const TOKEN = 'metrics-token-for-tests-0123456789';
const viaCloudflare = { 'cf-connecting-ip': '203.0.113.9', 'cf-ray': '8f00000000000000-MAD' };

describe('/docs and /metrics are for operators only', () => {
  let dev: TestApp;
  beforeAll(async () => {
    dev = await setupApp({ METRICS_TOKEN: TOKEN });
  });
  afterAll(async () => dev.close());

  it('answer a request made on this machine in development', async () => {
    expect((await dev.app.inject({ url: '/metrics' })).statusCode).toBe(200);
    expect((await dev.app.inject({ url: '/docs/json' })).statusCode).toBe(200);
  });

  for (const url of ['/metrics', '/%6detrics', '/docs', '/docs/json', '/%64ocs/json', '/docs/static/index.html']) {
    it(`${url} through Cloudflare → 404`, async () => {
      expect((await dev.app.inject({ url, headers: viaCloudflare })).statusCode).toBe(404);
    });
  }

  it('open through Cloudflare with the token, not with a wrong one', async () => {
    expect((await dev.app.inject({ url: '/metrics', headers: { ...viaCloudflare, authorization: `Bearer ${TOKEN}` } })).statusCode).toBe(200);
    expect((await dev.app.inject({ url: '/metrics', headers: { ...viaCloudflare, authorization: `Bearer ${TOKEN}x` } })).statusCode).toBe(404);
  });

  it('closed in production without the token, even locally', async () => {
    await dev.close();
    dev = await setupApp({ NODE_ENV: 'production', LINK_IMPORT_ALLOW_PRIVATE: 'false' });
    expect((await dev.app.inject({ url: '/metrics' })).statusCode).toBe(404);
    expect((await dev.app.inject({ url: '/docs/json' })).statusCode).toBe(404);
    expect((await dev.app.inject({ url: '/health' })).statusCode).toBe(200);
  });
});
