import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.ts';

// With Supabase Auth the API's own sign-up and login must not be reachable by any spelling of the path.
describe('Supabase mode: the local account routes are gone', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await setupApp({ AUTH_PROVIDER: 'supabase', SUPABASE_URL: 'https://example.supabase.co' });
  });
  afterAll(async () => t.close());

  const payload = { email: 'nobody@example.test', password: 'x', displayName: 'X', acceptTerms: true };
  for (const url of ['/v1/auth/login', '/v1/%61uth/login', '/v1/auth/%72egister', '/v1/%61uth/register', '/v1/auth/refresh']) {
    it(`${url} → 410`, async () => {
      const res = await t.app.inject({ method: 'POST', url, payload });
      expect(res.statusCode).toBe(410);
      expect(res.json().error.code).toBe('auth_moved');
    });
  }

  it('creates no local identity', async () => {
    const pg = await import('pg');
    const c = new pg.default.Client({ connectionString: t.adminUrl });
    await c.connect();
    const { rows } = await c.query(`select count(*)::int as n from auth_identities where subject = 'nobody@example.test'`);
    await c.end();
    expect(rows[0].n).toBe(0);
  });
});
