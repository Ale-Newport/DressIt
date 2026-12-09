import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.ts';

// Production settings: the rate limiter is on (the rest of the suite runs without it).
describe('rate limits cannot be dodged by changing headers', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await setupApp({ NODE_ENV: 'production', LINK_IMPORT_ALLOW_PRIVATE: 'false' });
  });
  afterAll(async () => t.close());

  it('the login limit (10/min) holds with a new Authorization and X-Forwarded-For on every try', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { authorization: `Bearer random-${i}-${Math.random()}`, 'x-forwarded-for': `6.6.6.${i}`, 'cf-connecting-ip': '198.51.100.20' },
        payload: { email: 'nobody@example.test', password: 'wrong-password' },
      });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it('another address has its own allowance', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'cf-connecting-ip': '198.51.100.21' }, payload: { email: 'nobody@example.test', password: 'wrong-password' } });
    expect(res.statusCode).toBe(401);
  });
});
