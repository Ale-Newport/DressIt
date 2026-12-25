import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expressStudio } from '../../src/modules/catalog-photo/service.ts';
import { hasQuota } from '../../src/modules/billing/service.ts';
import { withUser } from '../../src/db/index.ts';
import { addDays, drainCalendarWork, resetCalendarState } from '../../src/modules/calendar/looks.ts';
import { catalogState, multipart, registerUser, setupApp, testImage, type TestApp } from './helpers.ts';

/** DressIt Free and Premium as the cloud runs them: billing enforced, the plan set only by RevenueCat's webhook. */
const HOOK = 'Bearer integration-webhook-secret-0123456789';
let t: TestApp;
beforeAll(async () => {
  t = await setupApp({ BILLING_ENFORCED: 'true', REVENUECAT_WEBHOOK_AUTH: HOOK, FREE_STUDIO_PHOTOS_PER_MONTH: '1' });
});
afterAll(async () => {
  await t?.close();
});

type Auth = Record<string, string>;
const plan = async (auth: Auth) => (await t.app.inject({ method: 'GET', url: '/v1/me/plan', headers: auth })).json();
const consent = (auth: Auth, kind: string) => t.app.inject({ method: 'PUT', url: `/v1/me/consents/${kind}`, headers: auth, payload: { granted: true } });
const hook = (event: Record<string, unknown>, authorization = HOOK) => t.app.inject({ method: 'POST', url: '/v1/webhooks/revenuecat', headers: { authorization }, payload: { api_version: '1.0', event } });
const suggestWeek = (auth: Auth) => t.app.inject({ method: 'POST', url: '/v1/planner/suggest-week', headers: auth, payload: { from: new Date().toISOString().slice(0, 10), days: 3 } });

async function importPhoto(auth: Auth) {
  const up = multipart(await testImage({ r: 60, g: 90, b: 140 }), { kind: 'garment_photo' });
  const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...auth, ...up.headers }, payload: up.payload })).json();
  const job = (await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: auth, payload: { imageIds: [img.imageId], mode: 'single', source: 'camera' } })).json();
  await t.queue.drain();
  return (await t.app.inject({ method: 'GET', url: `/v1/imports/${job.id}`, headers: auth })).json() as { id: string; detections: Array<{ id: string; catalogPhoto: { id: string } | null }> };
}

async function asAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: t.adminUrl });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

describe('DressIt Free', () => {
  it('reports the plan and keeps Premium features closed', async () => {
    const u = await registerUser(t);
    expect(await plan(u.auth)).toMatchObject({
      plan: 'free',
      premiumUntil: null,
      usage: { studioPhoto: { used: 0, limit: 1 }, tryOn: { used: 0, limit: 0 } },
      features: { tryOn: false, maxQualityPhoto: false, weekPlanner: false, tripCapsules: false, advancedStylist: false },
    });
    const week = await suggestWeek(u.auth);
    expect(week.statusCode).toBe(402);
    expect(week.json()).toMatchObject({ error: { code: 'premium_required', details: { feature: 'weekPlanner' } } });
    expect((await t.app.inject({ method: 'POST', url: '/v1/assistant/messages', headers: u.auth, payload: { text: 'Qué me pongo hoy' } })).statusCode).toBe(402);
  });

  it('counts studio photos per month and stops making them past the allowance', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.outputs = [await sharp({ create: { width: 448, height: 560, channels: 3, background: { r: 60, g: 90, b: 140 } } }).png().toBuffer()];
    const first = await importPhoto(u.auth);
    expect(first.detections[0]!.catalogPhoto).not.toBeNull();
    expect((await plan(u.auth)).usage.studioPhoto).toEqual({ used: 1, limit: 1 });
    // The allowance is spent: the next import keeps the user's own cutout, with no automatic photo.
    const second = await importPhoto(u.auth);
    expect(second.detections[0]!.catalogPhoto).toBeNull();
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${second.id}/detections/${second.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json();
    const generate = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'generate' } });
    expect(generate.statusCode).toBe(429);
    expect(generate.json()).toMatchObject({ error: { code: 'quota_exceeded', details: { feature: 'studioPhoto', limit: 1 } } });
    // Searching for the official photo makes no image: not counted, still allowed.
    expect((await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'search' } })).statusCode).toBe(202);
    await t.queue.drain();
  });

  it('does not give a studio photo back when its garment or its import is deleted', async () => {
    const solid = () => sharp({ create: { width: 448, height: 560, channels: 3, background: { r: 60, g: 90, b: 140 } } }).png().toBuffer();
    const kept = { used: 1, limit: 1 };
    for (const remove of ['garment', 'import'] as const) {
      const u = await registerUser(t);
      await consent(u.auth, 'ai_image_generation');
      catalogState.outputs = [await solid()];
      const imp = await importPhoto(u.auth);
      expect((await plan(u.auth)).usage.studioPhoto, remove).toEqual(kept);
      let url = `/v1/imports/${imp.id}`;
      if (remove === 'garment') url = `/v1/garments/${(await t.app.inject({ method: 'POST', url: `${url}/detections/${imp.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json().id}`;
      expect((await t.app.inject({ method: 'DELETE', url, headers: u.auth })).statusCode).toBe(204);
      expect((await plan(u.auth)).usage.studioPhoto, remove).toEqual(kept);
      expect((await importPhoto(u.auth)).detections[0]!.catalogPhoto, remove).toBeNull();
    }
  });

  it('counts the first studio photo of an import taken back before its garment existed', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    const up = multipart(await testImage({ r: 60, g: 90, b: 140 }), { kind: 'garment_photo' });
    const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...up.headers }, payload: up.payload })).json();
    const importing = async (input: object) => {
      const id = (await asAdmin((c) => c.query(`insert into import_jobs (user_id, kind, status, input, total) values ($1, 'image_analysis', 'processing', $2, 1) returning id`, [u.id, JSON.stringify(input)]))).rows[0].id;
      expect((await t.app.inject({ method: 'DELETE', url: `/v1/imports/${id}`, headers: u.auth })).statusCode).toBe(204);
      return (await plan(u.auth)).usage.studioPhoto.used;
    };
    expect(await importing({ imageIds: [] })).toBe(0);
    expect(await importing({ imageIds: [img.imageId], preview: { imageId: img.imageId, name: 'Camiseta' } })).toBe(1);
  });
});

describe('RevenueCat webhook', () => {
  it('refuses deliveries without the configured authorization', async () => {
    const u = await registerUser(t);
    const event = { id: `evt-${u.id}-x`, type: 'INITIAL_PURCHASE', app_user_id: u.id, expiration_at_ms: Date.now() + 30 * 86_400_000, entitlement_ids: ['premium'], environment: 'PRODUCTION' };
    expect((await hook(event, 'Bearer not-the-secret')).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/v1/webhooks/revenuecat', payload: { event } })).statusCode).toBe(401);
    expect((await plan(u.auth)).plan).toBe('free');
  });

  it('turns Premium on once per event, only for that user, and off when it expires', async () => {
    const u = await registerUser(t);
    const other = await registerUser(t);
    const until = Date.now() + 30 * 86_400_000;
    const purchase = { id: `evt-${u.id}-1`, type: 'INITIAL_PURCHASE', app_user_id: u.id, product_id: 'dressit.premium.monthly', store: 'APP_STORE', expiration_at_ms: until, entitlement_ids: ['premium'], environment: 'PRODUCTION' };
    expect((await hook(purchase)).json()).toEqual({ applied: true });
    expect((await hook(purchase)).json()).toEqual({ applied: false }); // RevenueCat's retry of the same delivery
    expect(await plan(u.auth)).toMatchObject({ plan: 'premium', premiumUntil: new Date(until).toISOString(), willRenew: true, usage: { studioPhoto: { limit: 600 }, tryOn: { limit: 150 } }, features: { tryOn: true, weekPlanner: true } });
    expect((await suggestWeek(u.auth)).statusCode).not.toBe(402);
    expect((await plan(other.auth)).plan).toBe('free');
    expect(await asAdmin(async (c) => (await c.query('select plan from users where id = $1', [u.id])).rows[0]!.plan)).toBe('premium');

    const cancel = { ...purchase, id: `evt-${u.id}-2`, type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE' };
    await hook(cancel);
    expect(await plan(u.auth)).toMatchObject({ plan: 'premium', willRenew: false });

    const expired = { ...purchase, id: `evt-${u.id}-3`, type: 'EXPIRATION', expiration_at_ms: Date.now() - 86_400_000 };
    await hook(expired);
    expect(await plan(u.auth)).toMatchObject({ plan: 'free', features: { weekPlanner: false } });
    expect((await suggestWeek(u.auth)).statusCode).toBe(402);
  });

  it('accepts sandbox purchases (TestFlight, App Review) marked as such, and ignores unknown accounts', async () => {
    const u = await registerUser(t);
    const base = { type: 'INITIAL_PURCHASE', expiration_at_ms: Date.now() + 86_400_000, entitlement_ids: ['premium'] };
    expect((await hook({ ...base, id: `evt-${u.id}-sb`, app_user_id: u.id, environment: 'SANDBOX' })).json()).toEqual({ applied: true });
    expect((await plan(u.auth)).plan).toBe('premium');
    expect(await asAdmin(async (c) => (await c.query('select environment from subscriptions where user_id = $1', [u.id])).rows[0]!.environment)).toBe('SANDBOX');
    const stranger = { ...base, id: `evt-${u.id}-st`, app_user_id: '7d3f6f9e-0000-4000-8000-000000000000', environment: 'PRODUCTION' };
    expect((await hook(stranger)).statusCode).toBe(200);
    expect(await asAdmin(async (c) => (await c.query('select count(*)::int as n from subscriptions where user_id = $1', [stranger.app_user_id])).rows[0]!.n)).toBe(0);
  });
});

describe('account deletion', () => {
  it("removes every file under the user's folder, not only the garment photos", async () => {
    const u = await registerUser(t);
    await t.ctx.storage.put(`u/${u.id}/look-1/look.webp`, Buffer.from('x'), 'image/webp');
    const folder = join(t.storageDir, 'u', u.id);
    expect(existsSync(folder)).toBe(true);
    expect((await t.app.inject({ method: 'DELETE', url: '/v1/me', headers: u.auth, payload: { password: 'contraseña-segura-1' } })).statusCode).toBe(204);
    expect(existsSync(folder)).toBe(false);
    expect(readdirSync(join(t.storageDir, 'u')).includes(u.id)).toBe(false);
  });
});

describe('express studio preview (one paid AI call per import in the cloud)', () => {
  it('stops at the monthly allowance and counts its real cost against the budget', async () => {
    const u = await registerUser(t);
    expect((await consent(u.auth, 'ai_image_generation')).statusCode).toBeLessThan(300);
    const photo = await testImage({ r: 60, g: 90, b: 140 });
    const up = multipart(photo, { kind: 'garment_photo' });
    const { imageId } = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...up.headers }, payload: up.payload })).json();
    let calls = 0;
    const out = await testImage({ r: 220, g: 220, b: 220 });
    const ai = {
      id: 'mlx',
      configured: true,
      estimatedCostCents: 0.9,
      expressCanvas: { width: 64, height: 80 },
      quickName: async () => ({ name: 'Blue T-shirt', nameEs: 'Camiseta azul', category: 'top', whole: true }),
      generate: async () => ((calls += 1), { image: out, model: 'klein', costCents: 0.9 }),
      garments: async () => null,
    };
    const withAi = (cfg: Record<string, unknown> = {}) => ({ ...t.ctx, cfg: { ...t.ctx.cfg, EXPRESS_STUDIO: true, CATALOG_STUDIO_PROMPT: 'studio', ...cfg }, catalogPhoto: { ...t.ctx.catalogPhoto, vlm: ai, generators: [ai] } }) as never;
    const mlxCost = async () => asAdmin(async (c) => Number((await c.query(`select coalesce(sum(cost_cents), 0) as c from external_api_usage where user_id = $1 and provider = 'mlx'`, [u.id])).rows[0]!.c));

    // Over the global monthly budget: no call at all.
    expect(await expressStudio(withAi({ CATALOG_MONTHLY_BUDGET_CENTS: 0.5 }), u.id, photo, imageId)).toBeNull();
    expect(calls).toBe(0);
    // Within it: one call, recorded at its cost.
    expect(await expressStudio(withAi(), u.id, photo, imageId)).not.toBeNull();
    expect(calls).toBe(1);
    expect(await mlxCost()).toBeCloseTo(0.9);
    // The import uses this month's only Free studio photo: no further preview is generated.
    await importPhoto(u.auth);
    expect((await plan(u.auth)).usage.studioPhoto).toEqual({ used: 1, limit: 1 });
    expect(await expressStudio(withAi(), u.id, photo, imageId)).toBeNull();
    expect(calls).toBe(1);
  });
});

describe('calendar try-on renders', () => {
  it('are Premium like the try-on button: a Free calendar queues none', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'avatar');
    await consent(u.auth, 'ai_image_generation');
    const up = async (kind: string, color: { r: number; g: number; b: number }) => {
      const m = multipart(await testImage(color), { kind });
      return (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...m.headers }, payload: m.payload })).json().imageId as string;
    };
    await t.app.inject({ method: 'PUT', url: '/v1/me/avatar', headers: u.auth, payload: { faceImageId: await up('self_face', { r: 200, g: 170, b: 150 }), bodyImageId: await up('self_body', { r: 235, g: 230, b: 225 }), attestedSelf: true, attestedAdult: true } });
    const photo = multipart(await testImage({ r: 120, g: 120, b: 120 }), { kind: 'garment_photo' });
    const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...photo.headers }, payload: photo.payload })).json();
    const job = (await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: u.auth, payload: { imageIds: [img.imageId], mode: 'multi', source: 'camera' } })).json();
    await t.queue.drain();
    const done = (await t.app.inject({ method: 'GET', url: `/v1/imports/${job.id}`, headers: u.auth })).json();
    const garments = [];
    for (const d of done.detections) garments.push((await t.app.inject({ method: 'POST', url: `/v1/imports/${job.id}/detections/${d.id}/accept`, headers: u.auth, payload: {} })).json());
    const outfit = (await t.app.inject({ method: 'POST', url: '/v1/outfits', headers: u.auth, payload: { items: [{ slot: 'base', garmentId: garments[0].id }] } })).json().id;
    const looks = (today: string) => t.app.inject({ method: 'GET', url: `/v1/calendar/looks?from=${today}&to=${addDays(today, 6)}`, headers: u.auth });
    const today = (await t.app.inject({ method: 'GET', url: '/v1/calendar/looks?from=2026-01-01&to=2026-01-01', headers: u.auth })).json().today as string;
    await t.app.inject({ method: 'POST', url: '/v1/planner', headers: u.auth, payload: { date: today, outfitId: outfit } });
    catalogState.mlxTryon = await sharp({ create: { width: 320, height: 480, channels: 3, background: { r: 60, g: 60, b: 60 } } }).png().toBuffer();
    resetCalendarState();
    const renders = async () => asAdmin(async (c) => (await c.query(`select count(*)::int as n from generation_jobs where user_id = $1 and kind = 'avatar'`, [u.id])).rows[0]!.n);
    try {
      expect((await looks(today)).statusCode).toBe(200);
      await drainCalendarWork();
      expect(await renders()).toBe(0);
      // Premium: the same calendar renders today's look.
      await hook({ id: `evt-${u.id}-cal`, type: 'INITIAL_PURCHASE', app_user_id: u.id, expiration_at_ms: Date.now() + 86_400_000, entitlement_ids: ['premium'], environment: 'PRODUCTION' });
      resetCalendarState();
      await looks(today);
      await drainCalendarWork();
      expect(await renders()).toBe(1);
    } finally {
      catalogState.mlxTryon = null;
    }
  });
});

describe('monthly allowances under parallel requests', () => {
  it('two requests at once cannot both take the last studio photo', async () => {
    const u = await registerUser(t);
    const m = multipart(await testImage({ r: 10, g: 200, b: 10 }), { kind: 'garment_photo' });
    const { imageId } = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...m.headers }, payload: m.payload })).json();
    // What every caller does: check the allowance, then insert the job that uses it, in one transaction.
    const take = () =>
      withUser(t.ctx.db, u.id, async (trx) => {
        if (!(await hasQuota(t.ctx, trx, 'studioPhoto')).ok) return false;
        await new Promise((r) => setTimeout(r, 150));
        await trx.insertInto('catalog_photo_jobs').values({ user_id: u.id, source_image_id: imageId, trigger: 'manual', mode: 'generate', status: 'ready' }).execute();
        return true;
      });
    expect((await Promise.all([take(), take(), take()])).filter(Boolean)).toHaveLength(1);
    expect((await plan(u.auth)).usage.studioPhoto).toEqual({ used: 1, limit: 1 });
  });
});

describe('RevenueCat events that are not purchases', () => {
  it('grant nothing, and a transfer takes Premium from the account it left', async () => {
    const u = await registerUser(t);
    for (const type of ['EXPERIMENT_ENROLLMENT', 'INVOICE_ISSUANCE', 'VIRTUAL_CURRENCY_TRANSACTION', 'SUBSCRIBER_ALIAS']) {
      expect((await hook({ id: `evt-${u.id}-${type}`, type, app_user_id: u.id, environment: 'PRODUCTION' })).json()).toEqual({ applied: false });
    }
    // A purchase whose product is not attached to the premium entitlement grants nothing either.
    await hook({ id: `evt-${u.id}-noent`, type: 'INITIAL_PURCHASE', app_user_id: u.id, expiration_at_ms: Date.now() + 86_400_000, environment: 'PRODUCTION' });
    expect((await plan(u.auth)).plan).toBe('free');
    await hook({ id: `evt-${u.id}-buy`, type: 'INITIAL_PURCHASE', app_user_id: u.id, expiration_at_ms: Date.now() + 86_400_000, entitlement_ids: ['premium'], environment: 'PRODUCTION' });
    expect((await plan(u.auth)).plan).toBe('premium');
    const other = await registerUser(t);
    expect((await hook({ id: `evt-${u.id}-tr`, type: 'TRANSFER', transferred_from: [u.id], transferred_to: [other.id], environment: 'PRODUCTION' })).json()).toEqual({ applied: true });
    expect((await plan(u.auth)).plan).toBe('free');
  });
});
