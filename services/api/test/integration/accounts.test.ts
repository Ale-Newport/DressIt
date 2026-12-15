/**
 * Accounts after leaving Supabase Auth (docs/neon.md): Sign in with Apple checked by the API, recovery by
 * email code, bcrypt hashes imported from Supabase upgraded at sign-in, and deletion of Apple-only accounts.
 */
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appleSignIn, requestPasswordReset } from '../../src/modules/auth/service.ts';
import type { AppleIdentity } from '../../src/lib/apple-signin.ts';
import type { Mail } from '../../src/lib/mail.ts';
import { registerUser, setupApp, type TestApp } from './helpers.ts';

let t: TestApp;
beforeAll(async () => {
  t = await setupApp({ MAIL_URL: 'http://mail.internal/send', MAIL_FROM: 'DressIt <no-reply@example.test>', APPLE_CLIENT_ID: 'com.alejandronewport.dressit' });
});
afterAll(async () => t?.close());

/** JWT-shaped but signed by nobody (built here, so no token literal sits in the repo). */
const unsignedJwt = () => `${Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url')}.${Buffer.from('{}').toString('base64url')}.${'x'.repeat(40)}`;
const appleAs = (identity: AppleIdentity) => async () => identity;
const me = async (accessToken: string) => (await t.app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${accessToken}` } })).json();

describe('Sign in with Apple', () => {
  it('creates an account once (terms required), then signs in to the same one', async () => {
    const id = { subject: `apple-${Date.now()}`, email: `apple${Date.now()}@privaterelay.appleid.com`, emailVerified: true };
    const input = { identityToken: 'x'.repeat(40), rawNonce: 'n'.repeat(32), fullName: 'Ana Apple' };
    await expect(appleSignIn(t.ctx, input, undefined, appleAs(id))).rejects.toMatchObject({ statusCode: 409, code: 'terms_required' });
    const first = await appleSignIn(t.ctx, { ...input, acceptTerms: true }, undefined, appleAs(id));
    expect(first.user).toMatchObject({ displayName: 'Ana Apple', email: id.email, authProviders: ['apple'] });
    const again = await appleSignIn(t.ctx, input, undefined, appleAs(id));
    expect(again.user.id).toBe(first.user.id);
    expect((await me(again.tokens.accessToken)).id).toBe(first.user.id);
  });

  it('links Apple to the password account with the same verified email, keeping its id and data', async () => {
    const u = await registerUser(t);
    const r = await appleSignIn(t.ctx, { identityToken: 'x'.repeat(40), rawNonce: 'n'.repeat(32) }, undefined, appleAs({ subject: `apple-link-${Date.now()}`, email: u.email, emailVerified: true }));
    expect(r.user.id).toBe(u.id);
    expect(r.user.authProviders).toEqual(['apple', 'password']);
  });

  it('refuses an unverified email that belongs to a password account', async () => {
    const u = await registerUser(t);
    await expect(
      appleSignIn(t.ctx, { identityToken: 'x'.repeat(40), rawNonce: 'n'.repeat(32), acceptTerms: true }, undefined, appleAs({ subject: `apple-unv-${Date.now()}`, email: u.email, emailVerified: false })),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('rejects a token Apple did not sign (real verification on the route)', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/v1/auth/apple', payload: { identityToken: unsignedJwt(), rawNonce: 'n'.repeat(32), acceptTerms: true } });
    expect(r.statusCode).toBe(401);
  });

  it('deletes an Apple-only account with a confirmation instead of a password', async () => {
    const id = { subject: `apple-del-${Date.now()}`, email: '', emailVerified: false };
    const s = await appleSignIn(t.ctx, { identityToken: 'x'.repeat(40), rawNonce: 'n'.repeat(32), acceptTerms: true }, undefined, appleAs(id));
    const auth = { authorization: `Bearer ${s.tokens.accessToken}` };
    expect((await t.app.inject({ method: 'DELETE', url: '/v1/me', headers: auth, payload: {} })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'DELETE', url: '/v1/me', headers: auth, payload: { confirm: true } })).statusCode).toBe(204);
    expect((await t.app.inject({ method: 'GET', url: '/v1/me', headers: auth })).statusCode).not.toBe(200);
  });
});

describe('password recovery by email code', () => {
  it('emails a code that sets a new password once, and signs out the other sessions', async () => {
    const u = await registerUser(t);
    const sent: Mail[] = [];
    await requestPasswordReset(t.ctx, u.email.toUpperCase(), async (_cfg, m) => void sent.push(m));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(u.email);
    const code = /\b(\d{6})\b/.exec(sent[0]!.text)![1]!;
    const bad = await t.app.inject({ method: 'POST', url: '/v1/auth/password/reset', payload: { email: u.email, code: code === '000000' ? '111111' : '000000', password: 'otra-contraseña-2' } });
    expect(bad.statusCode).toBe(400);
    const ok = await t.app.inject({ method: 'POST', url: '/v1/auth/password/reset', payload: { email: u.email, code, password: 'otra-contraseña-2' } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().user.id).toBe(u.id);
    // the old refresh token no longer works, the code cannot be reused, the new password can sign in
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: u.tokens.refreshToken } })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/password/reset', payload: { email: u.email, code, password: 'tercera-contraseña-3' } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: u.email, password: 'otra-contraseña-2' } })).statusCode).toBe(200);
  });

  it('answers the same for an unknown address, and locks the code after 5 wrong tries', async () => {
    const sent: Mail[] = [];
    await requestPasswordReset(t.ctx, 'nadie@example.test', async (_c, m) => void sent.push(m));
    expect(sent).toHaveLength(0);
    const u = await registerUser(t);
    await requestPasswordReset(t.ctx, u.email, async (_c, m) => void sent.push(m));
    const code = /\b(\d{6})\b/.exec(sent[0]!.text)![1]!;
    const wrong = code === '999999' ? '999998' : '999999';
    for (let i = 0; i < 5; i++) await t.app.inject({ method: 'POST', url: '/v1/auth/password/reset', payload: { email: u.email, code: wrong, password: 'otra-contraseña-2' } });
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/password/reset', payload: { email: u.email, code, password: 'otra-contraseña-2' } })).statusCode).toBe(429);
  });

  it('says 503 mail_unavailable when this server cannot send email', async () => {
    const other = await setupApp();
    try {
      const r = await other.app.inject({ method: 'POST', url: '/v1/auth/password/forgot', payload: { email: 'a@example.test' } });
      expect(r.statusCode).toBe(503);
      expect(r.json().error?.code ?? r.json().code).toBe('mail_unavailable');
    } finally {
      await other.close();
    }
  });
});

describe('accounts imported from Supabase Auth', () => {
  it('signs in with the bcrypt hash and stores argon2id instead', async () => {
    const u = await registerUser(t);
    const admin = new pg.Client({ connectionString: t.adminUrl });
    await admin.connect();
    try {
      await admin.query(`update auth_identities set password_hash = $1 where user_id = $2`, [bcrypt.hashSync('clave-de-supabase-1', 10), u.id]);
      const r = await t.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: u.email, password: 'clave-de-supabase-1' } });
      expect(r.statusCode, r.body).toBe(200);
      const { rows } = await admin.query(`select password_hash from auth_identities where user_id = $1`, [u.id]);
      expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
      expect((await t.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: u.email, password: 'clave-de-supabase-1' } })).statusCode).toBe(200);
    } finally {
      await admin.end();
    }
  });
});
