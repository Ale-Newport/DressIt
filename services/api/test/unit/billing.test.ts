import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from 'jose';
import { describe, expect, it } from 'vitest';
import type { AppContext } from '../../src/context.ts';
import { APPLE_ISSUER, verifyAppleIdentityToken } from '../../src/lib/apple-signin.ts';
import { createHash } from 'node:crypto';
import { eventUserId, eventUserIds, fetchSubscriber, handleRevenueCatWebhook, isActive, stateFromEvent } from '../../src/modules/billing/service.ts';

const USER = '0b6c2a3e-6a43-4c55-9a5c-2f1d0c8b7e11';
const NOW = Date.parse('2026-12-09T12:00:00Z');
const day = 86_400_000;

describe('subscription state', () => {
  it('stays Premium for a few hours after the period ends (late renewal webhook)', () => {
    const s = { active: true, expires_at: new Date(NOW - 3600_000), will_renew: true };
    expect(isActive(s, NOW)).toBe(true);
    expect(isActive({ ...s, expires_at: new Date(NOW - 7 * 3600_000) }, NOW)).toBe(false);
    expect(isActive({ ...s, active: false, expires_at: new Date(NOW + day) }, NOW)).toBe(false);
    expect(isActive(null, NOW)).toBe(false);
  });

  it('reads the DressIt account id from the app user id, the original id or an alias', () => {
    expect(eventUserId({ app_user_id: USER })).toBe(USER);
    expect(eventUserId({ app_user_id: '$RCAnonymousID:abc', aliases: ['$RCAnonymousID:abc', USER] })).toBe(USER);
    expect(eventUserId({ app_user_id: '$RCAnonymousID:abc' })).toBeNull();
    const OTHER = '22222222-2222-4222-8222-222222222222';
    expect(eventUserIds({ type: 'TRANSFER', transferred_from: [USER, '$RCAnonymousID:x'], transferred_to: [OTHER] })).toEqual([USER, OTHER]);
  });

  it('turns events into a state: purchase, cancellation, refund, expiration, other entitlement', () => {
    const base = { app_user_id: USER, expiration_at_ms: NOW + 30 * day, product_id: 'p', store: 'APP_STORE', entitlement_ids: ['premium'] };
    expect(stateFromEvent({ ...base, type: 'INITIAL_PURCHASE' }, NOW)).toMatchObject({ active: true, willRenew: true });
    expect(stateFromEvent({ ...base, type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE' }, NOW)).toMatchObject({ active: true, willRenew: false });
    expect(stateFromEvent({ ...base, type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT' }, NOW)).toMatchObject({ active: false });
    expect(stateFromEvent({ ...base, type: 'EXPIRATION', expiration_at_ms: NOW - day }, NOW)).toMatchObject({ active: false, willRenew: false });
    expect(stateFromEvent({ ...base, type: 'INITIAL_PURCHASE', entitlement_ids: ['other'] }, NOW)).toMatchObject({ active: false });
    // An event without the entitlement list (experiments, invoices, virtual currency…) grants nothing.
    for (const entitlement_ids of [undefined, null, []]) expect(stateFromEvent({ ...base, type: 'INITIAL_PURCHASE', entitlement_ids }, NOW)).toMatchObject({ active: false });
  });

  it("acts on RevenueCat's own record of the customer", async () => {
    const calls: string[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push(`${url} ${(init.headers as Record<string, string>).authorization}`);
      return Response.json({
        subscriber: {
          entitlements: { premium: { expires_date: new Date(NOW + day).toISOString(), product_identifier: 'monthly' } },
          subscriptions: { monthly: { unsubscribe_detected_at: '2026-12-01T00:00:00Z', store: 'app_store' } },
        },
      });
    }) as unknown as typeof fetch;
    const s = await fetchSubscriber('sk_test', USER, fetcher, NOW);
    expect(s).toMatchObject({ active: true, willRenew: false, productId: 'monthly', store: 'app_store' });
    expect(calls).toEqual([`https://api.revenuecat.com/v1/subscribers/${USER} Bearer sk_test`]);
  });
});

/** Just enough of the database for the webhook: billing_events and the apply_subscription call. */
function fakeCtx(cfg: Partial<AppContext['cfg']>) {
  const events = new Set<string>();
  const applied: unknown[][] = [];
  const query = (id: string) => ({ executeTakeFirst: async () => (events.has(id) ? { id } : undefined) });
  const trx = {
    insertInto: () => ({
      values: (v: { id: string }) => ({
        onConflict: () => ({
          returning: () => ({
            executeTakeFirst: async () => {
              if (events.has(v.id)) return undefined;
              events.add(v.id);
              return { id: v.id };
            },
          }),
        }),
      }),
    }),
    // kysely's sql`...`.execute(trx) calls trx.getExecutor(); this fake records the parameters instead.
    getExecutor: () => ({
      transformQuery: (q: unknown) => q,
      compileQuery: (q: unknown) => q,
      executeQuery: async (q: { parameters?: { value?: unknown }[] }) => {
        applied.push((q.parameters ?? []).map((p) => p.value));
        return { rows: [] };
      },
      adapter: {},
      plugins: [],
    }),
  };
  const db = {
    selectFrom: () => ({ select: () => ({ where: (_c: string, _o: string, id: string) => query(id) }) }),
    transaction: () => ({ execute: async <T>(fn: (t: typeof trx) => Promise<T>) => fn(trx) }),
  };
  return { ctx: { cfg: { REVENUECAT_WEBHOOK_AUTH: 'Bearer hook-secret', REVENUECAT_ACCEPT_SANDBOX: false, ...cfg }, db } as unknown as AppContext, events, applied };
}

describe('RevenueCat webhook', () => {
  const event = { id: 'evt-1', type: 'INITIAL_PURCHASE', app_user_id: USER, expiration_at_ms: Date.now() + 30 * day, entitlement_ids: ['premium'], environment: 'PRODUCTION' };

  it('refuses a request without the configured authorization header', async () => {
    const { ctx } = fakeCtx({});
    await expect(handleRevenueCatWebhook(ctx, undefined, { event })).rejects.toMatchObject({ statusCode: 401 });
    await expect(handleRevenueCatWebhook(ctx, 'Bearer wrong-secret', { event })).rejects.toMatchObject({ statusCode: 401 });
    const { ctx: unconfigured } = fakeCtx({ REVENUECAT_WEBHOOK_AUTH: undefined });
    await expect(handleRevenueCatWebhook(unconfigured, 'Bearer hook-secret', { event })).rejects.toMatchObject({ statusCode: 503 });
  });

  it('applies each delivery once', async () => {
    const { ctx, applied } = fakeCtx({});
    expect(await handleRevenueCatWebhook(ctx, 'Bearer hook-secret', { event })).toEqual({ applied: true });
    expect(await handleRevenueCatWebhook(ctx, 'Bearer hook-secret', { event })).toEqual({ applied: false });
    expect(applied).toHaveLength(1);
    expect(applied[0]?.[0]).toBe(USER);
    expect(applied[0]?.[1]).toBe(true);
  });

  it('ignores sandbox purchases when this server is set not to accept them', async () => {
    const { ctx, applied } = fakeCtx({});
    expect(await handleRevenueCatWebhook(ctx, 'Bearer hook-secret', { event: { ...event, id: 'evt-s', environment: 'SANDBOX' } })).toEqual({ applied: false });
    expect(applied).toHaveLength(0);
  });
});

describe('Sign in with Apple identity tokens', () => {
  const clientId = 'com.alejandronewport.dressit';
  const rawNonce = 'n'.repeat(32);
  const hashed = createHash('sha256').update(rawNonce).digest('hex');
  async function setup() {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
    const keys = createLocalJWKSet({ keys: [jwk] });
    const sign = (claims: Record<string, unknown>, { issuer = APPLE_ISSUER, audience = clientId, key = privateKey } = {}) =>
      new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience(audience).setSubject('001234.apple').setExpirationTime('10m').sign(key);
    return { keys, sign };
  }

  it("accepts Apple's token for this app with the right nonce", async () => {
    const { keys, sign } = await setup();
    const token = await sign({ nonce: hashed, email: 'Ana@Example.com', email_verified: 'true' });
    expect(await verifyAppleIdentityToken(token, rawNonce, clientId, keys)).toEqual({ subject: '001234.apple', email: 'ana@example.com', emailVerified: true });
  });

  it('refuses another nonce, another app, another issuer and a foreign key', async () => {
    const { keys, sign } = await setup();
    await expect(verifyAppleIdentityToken(await sign({ nonce: hashed }), 'x'.repeat(32), clientId, keys)).rejects.toMatchObject({ statusCode: 401 });
    await expect(verifyAppleIdentityToken(await sign({ nonce: hashed }, { audience: 'com.other.app' }), rawNonce, clientId, keys)).rejects.toMatchObject({ statusCode: 401 });
    await expect(verifyAppleIdentityToken(await sign({ nonce: hashed }, { issuer: 'https://evil.example' }), rawNonce, clientId, keys)).rejects.toMatchObject({ statusCode: 401 });
    const other = await generateKeyPair('RS256');
    await expect(verifyAppleIdentityToken(await sign({ nonce: hashed }, { key: other.privateKey }), rawNonce, clientId, keys)).rejects.toMatchObject({ statusCode: 401 });
  });
});
