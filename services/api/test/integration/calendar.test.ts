import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, drainCalendarWork, resetCalendarState } from '../../src/modules/calendar/looks.ts';
import { catalogState, fakeEmbed, multipart, registerUser, setupApp, testImage, type TestApp } from './helpers.ts';

let t: TestApp;
beforeAll(async () => {
  t = await setupApp();
});
afterAll(async () => {
  await t?.close();
});
beforeEach(() => {
  resetCalendarState();
  catalogState.mlxTryon = null;
  catalogState.mlxTryonCalls = [];
});

type Auth = Record<string, string>;
const consent = (auth: Auth, kind: string, granted = true) => t.app.inject({ method: 'PUT', url: `/v1/me/consents/${kind}`, headers: auth, payload: { granted } });

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: t.adminUrl });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Photo → import → accepted garments with a cutout, like the app does. */
async function digitise(auth: Auth, color: { r: number; g: number; b: number }): Promise<Array<{ id: string }>> {
  const up = multipart(await testImage(color), { kind: 'garment_photo' });
  const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...auth, ...up.headers }, payload: up.payload })).json();
  const job = (await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: auth, payload: { imageIds: [img.imageId], mode: 'multi', source: 'camera' } })).json();
  await t.queue.drain();
  const done = (await t.app.inject({ method: 'GET', url: `/v1/imports/${job.id}`, headers: auth })).json();
  const out = [];
  for (const d of done.detections) out.push((await t.app.inject({ method: 'POST', url: `/v1/imports/${job.id}/detections/${d.id}/accept`, headers: auth, payload: {} })).json());
  return out;
}

async function outfit(auth: Auth, items: Array<[string, string]>): Promise<string> {
  const r = await t.app.inject({ method: 'POST', url: '/v1/outfits', headers: auth, payload: { items: items.map(([slot, garmentId]) => ({ slot, garmentId })) } });
  return r.json().id;
}

const looks = async (auth: Auth, from: string, to: string, extra = '') => t.app.inject({ method: 'GET', url: `/v1/calendar/looks?from=${from}&to=${to}${extra}`, headers: auth });
const todayOf = async (auth: Auth) => (await looks(auth, '2026-01-01', '2026-01-01')).json().today as string;

describe('visual outfit calendar', () => {
  it('shows worn and planned looks per day, streaks, and undoes a logged wear', async () => {
    const u = await registerUser(t);
    const today = await todayOf(u.auth);
    const [top, bottom] = await digitise(u.auth, { r: 120, g: 120, b: 120 });
    const a = await outfit(u.auth, [['base', top!.id], ['bottom', bottom!.id]]);
    const b = await outfit(u.auth, [['base', top!.id]]);

    // Empty range: no looks, no avatar yet.
    const empty = (await looks(u.auth, today, addDays(today, 6))).json();
    expect(empty.days).toHaveLength(7);
    expect(empty).toMatchObject({ pending: 0, avatar: { ready: false, missing: 'photo' }, stats: { streak: 0, loggedThisMonth: 0, mostWorn: null } });

    // Planned today (then worn), planned tomorrow, a garment worn alone yesterday.
    await t.app.inject({ method: 'POST', url: '/v1/planner', headers: u.auth, payload: { date: today, outfitId: a } });
    await t.app.inject({ method: 'POST', url: '/v1/planner', headers: u.auth, payload: { date: addDays(today, 1), outfitId: b } });
    expect((await t.app.inject({ method: 'POST', url: `/v1/outfits/${a}/wear`, headers: u.auth, payload: { date: today } })).statusCode).toBe(200);
    await t.app.inject({ method: 'POST', url: `/v1/garments/${top!.id}/wear`, headers: u.auth, payload: { date: addDays(today, -1) } });

    const res = await looks(u.auth, addDays(today, -1), addDays(today, 1));
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const [yesterday, day, tomorrow] = body.days;
    expect(day).toMatchObject({ date: today, worn: [{ outfitId: a, planId: null, render: { status: 'none', image: null } }], planned: [] });
    expect(day.worn[0].usageId).toEqual(expect.any(String));
    expect(day.worn[0].outfit.items).toHaveLength(2);
    expect(tomorrow).toMatchObject({ worn: [], planned: [{ outfitId: b, usageId: null, planId: expect.any(String) }] });
    expect(yesterday).toMatchObject({ worn: [], wornGarments: [{ id: top!.id }] });
    expect(body.stats).toMatchObject({ streak: 2, loggedToday: true, mostWorn: { garment: { id: top!.id } } });
    expect(body.stats.loggedThisMonth).toBe(today.slice(8) === '01' ? 1 : 2);

    // Undo today's wear: the plan shows again, the counters follow, and it can't be undone twice.
    const before = (await t.app.inject({ method: 'GET', url: `/v1/garments/${bottom!.id}`, headers: u.auth })).json();
    expect(before.wearCount).toBe(1);
    const del = await t.app.inject({ method: 'DELETE', url: `/v1/history/${day.worn[0].usageId}`, headers: u.auth });
    expect(del.statusCode).toBe(204);
    const after = (await looks(u.auth, today, today)).json().days[0];
    expect(after).toMatchObject({ worn: [], planned: [{ outfitId: a }] });
    const g = (await t.app.inject({ method: 'GET', url: `/v1/garments/${bottom!.id}`, headers: u.auth })).json();
    expect(g).toMatchObject({ wearCount: 0, lastWornOn: null });
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/history/${day.worn[0].usageId}`, headers: u.auth })).statusCode).toBe(404);

    // Another user can neither see nor delete it.
    const other = await registerUser(t, 'Otra');
    const theirs = (await looks(other.auth, addDays(today, -1), addDays(today, 1))).json();
    expect(theirs.days.every((d: { worn: unknown[]; planned: unknown[]; wornGarments: unknown[] }) => !d.worn.length && !d.planned.length && !d.wornGarments.length)).toBe(true);
    const yesterdayWear = await admin(async (c) => (await c.query('select id from outfit_usage_history where user_id = $1 and worn_on = $2', [u.id, yesterday.date])).rows[0].id as string);
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/history/${yesterdayWear}`, headers: other.auth })).statusCode).toBe(404);
    expect((await looks(u.auth, yesterday.date, yesterday.date)).json().days[0].wornGarments).toHaveLength(1);

    // Bounded ranges.
    expect((await looks(u.auth, today, addDays(today, 63))).statusCode).toBe(400);
    expect((await looks(u.auth, today, addDays(today, -1))).statusCode).toBe(400);
  });

  it('renders the looks on the avatar in the background, one at a time, cuts them out once and reuses them', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'avatar');
    await consent(u.auth, 'ai_image_generation');
    const up = async (kind: string, color: { r: number; g: number; b: number }) => {
      const m = multipart(await testImage(color), { kind });
      return (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...m.headers }, payload: m.payload })).json().imageId as string;
    };
    await t.app.inject({ method: 'PUT', url: '/v1/me/avatar', headers: u.auth, payload: { faceImageId: await up('self_face', { r: 200, g: 170, b: 150 }), bodyImageId: await up('self_body', { r: 235, g: 230, b: 225 }), attestedSelf: true, attestedAdult: true } });
    const today = await todayOf(u.auth);
    const [top, bottom] = await digitise(u.auth, { r: 120, g: 120, b: 120 });
    const a = await outfit(u.auth, [['base', top!.id], ['bottom', bottom!.id]]);
    const b = await outfit(u.auth, [['bottom', bottom!.id], ['base', top!.id]]);
    await t.app.inject({ method: 'POST', url: '/v1/planner', headers: u.auth, payload: { date: addDays(today, 2), outfitId: a } });
    await t.app.inject({ method: 'POST', url: '/v1/planner', headers: u.auth, payload: { date: today, outfitId: b } });

    // Renderer down: the looks are shown as garments, nothing pending, nothing queued.
    let body = (await looks(u.auth, today, addDays(today, 6))).json();
    expect(body).toMatchObject({ pending: 0, avatar: { ready: true, missing: null, rendering: false } });
    await drainCalendarWork();
    expect(catalogState.mlxTryonCalls).toHaveLength(0);

    // Renderer up (the fake render is recognised as both garments by the fidelity gate).
    catalogState.mlxTryon = await sharp({ create: { width: 320, height: 480, channels: 3, background: { r: 60, g: 60, b: 60 } } }).png().toBuffer();
    await admin((c) => c.query('update garment_embeddings set embedding = $1::vector where garment_id = any($2)', [`[${fakeEmbed(catalogState.mlxTryon!).join(',')}]`, [top!.id, bottom!.id]]));
    resetCalendarState();

    // A prefetch (render=0) reads without queuing anything.
    expect((await looks(u.auth, today, addDays(today, 6), '&render=0')).json().pending).toBe(2);
    await drainCalendarWork();
    expect(await jobCount(u.id)).toBe(0);

    body = (await looks(u.auth, today, addDays(today, 6))).json();
    expect(body.pending).toBe(2);
    expect(body.days[0].planned[0].render).toMatchObject({ status: 'pending', image: null });
    await drainCalendarWork();
    // Today's look first; when it is finished it is cut out and the next one follows, with nobody asking again.
    for (let i = 0; i < 4; i++) {
      await t.queue.drain();
      await drainCalendarWork();
    }
    const jobs = await admin((c) => c.query("select outfit_id, method, input->>'source' as source from generation_jobs where user_id = $1 order by created_at", [u.id]));
    expect(jobs.rows).toEqual([b, a].map((outfit_id) => ({ outfit_id, method: 'fast', source: 'calendar' })));

    body = (await looks(u.auth, today, addDays(today, 6))).json();
    expect(body.pending).toBe(0);
    const lookA = body.days[2].planned[0].render;
    const lookB = body.days[0].planned[0].render;
    for (const look of [lookA, lookB]) {
      expect(look).toMatchObject({ status: 'ready', error: null, image: { isCutout: true, generatedBy: 'FLUX.2 klein 4B (MLX)' } });
      expect(look.image.thumbUrl).toMatch(/v=thumb/);
    }
    expect(catalogState.mlxTryonCalls).toHaveLength(2);

    // The stored thumbnail: transparent WebP, ~360 px tall; the large one for the day detail.
    const thumb = await t.app.inject({ method: 'GET', url: lookA.image.thumbUrl.replace(/^https?:\/\/[^/]+/, '') });
    expect(thumb.headers['content-type']).toBe('image/webp');
    expect(await sharp(thumb.rawPayload).metadata()).toMatchObject({ format: 'webp', height: 360, hasAlpha: true });
    const large = await t.app.inject({ method: 'GET', url: lookA.image.url.replace(/^https?:\/\/[^/]+/, '') });
    expect((await sharp(large.rawPayload).metadata()).height).toBeGreaterThan(360);

    // Opening the calendar again regenerates nothing and returns the same images.
    const again = (await looks(u.auth, today, addDays(today, 6))).json();
    await drainCalendarWork();
    await t.queue.drain();
    expect(await jobCount(u.id)).toBe(2);
    expect(again.days[2].planned[0].render.image.id).toBe(lookA.image.id);

    // Regenerating a look keeps the previous image while the new one is made.
    await admin((c) =>
      c.query("insert into generation_jobs (user_id, kind, outfit_id, avatar_base_id, method, status) select user_id, 'avatar', outfit_id, avatar_base_id, 'fast', 'queued' from generation_jobs where user_id = $1 and outfit_id = $2 limit 1", [u.id, a]),
    );
    const regen = (await looks(u.auth, today, addDays(today, 6))).json();
    expect(regen.pending).toBe(1);
    expect(regen.days[2].planned[0].render).toMatchObject({ status: 'pending', image: { id: lookA.image.id } });

    // Withdrawing the avatar consent deletes the renders and their cut-outs.
    await consent(u.auth, 'avatar', false);
    expect(await admin(async (c) => (await c.query("select count(*)::int as n from garment_images where user_id = $1 and kind = 'avatar_render'", [u.id])).rows[0].n)).toBe(0);
    expect((await looks(u.auth, today, addDays(today, 6))).json()).toMatchObject({ pending: 0, avatar: { ready: false, missing: 'photo' } }); // the photos went with it
  });
});

describe('looks made before the calendar is opened', () => {
  /** A user with an avatar and a garment, and a renderer whose image passes for that garment. */
  async function dressed() {
    const u = await registerUser(t);
    await consent(u.auth, 'avatar');
    await consent(u.auth, 'ai_image_generation');
    const up = async (kind: string) => {
      const m = multipart(await testImage({ r: 220, g: 210, b: 200 }), { kind });
      return (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...m.headers }, payload: m.payload })).json().imageId as string;
    };
    await t.app.inject({ method: 'PUT', url: '/v1/me/avatar', headers: u.auth, payload: { faceImageId: await up('self_face'), bodyImageId: await up('self_body'), attestedSelf: true, attestedAdult: true } });
    const [top] = await digitise(u.auth, { r: 120, g: 120, b: 120 });
    await t.queue.drain();
    await drainCalendarWork();
    resetCalendarState();
    catalogState.mlxTryon = await sharp({ create: { width: 320, height: 480, channels: 3, background: { r: 60, g: 60, b: 60 } } }).png().toBuffer();
    await admin((c) => c.query('update garment_embeddings set embedding = $1::vector where garment_id = $2', [`[${fakeEmbed(catalogState.mlxTryon!).join(',')}]`, top!.id]));
    return { u, top: top!, today: await todayOf(u.auth), plan: await outfit(u.auth, [['base', top!.id]]) };
  }
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await drainCalendarWork();
      await t.queue.drain();
    }
  };

  it('planning an outfit renders and cuts out its look: the first visit already shows it', async () => {
    const { u, today, plan } = await dressed();
    await t.app.inject({ method: 'POST', url: '/v1/planner', headers: u.auth, payload: { date: addDays(today, 1), outfitId: plan } });
    await settle();
    const body = (await looks(u.auth, today, addDays(today, 6), '&render=0')).json();
    expect(body.pending).toBe(0);
    expect(body.days[1].planned[0].render).toMatchObject({ status: 'ready', image: { isCutout: true } });
  });

  it('a look waits for the final photo of a garment just added, and one planned far away for the calendar', async () => {
    const { u, top, today, plan } = await dressed();
    await admin((c) => c.query("insert into catalog_photo_jobs (user_id, garment_id, source_image_id, trigger, mode, status) select user_id, id, primary_image_id, 'import', 'auto', 'generating' from garments where id = $1", [top.id]));
    await t.app.inject({ method: 'POST', url: `/v1/outfits/${plan}/wear`, headers: u.auth, payload: { date: today } });
    await settle();
    expect(await jobCount(u.id)).toBe(0);
    expect((await looks(u.auth, today, today, '&render=0')).json().days[0].worn[0].render).toMatchObject({ status: 'pending', image: null });

    await admin((c) => c.query("update catalog_photo_jobs set status = 'ready' where garment_id = $1", [top.id]));
    await looks(u.auth, today, today);
    await settle();
    expect(await jobCount(u.id)).toBe(1);

    const far = await outfit(u.auth, [['mid', top.id]]);
    await t.app.inject({ method: 'POST', url: '/v1/planner', headers: u.auth, payload: { date: addDays(today, 20), outfitId: far } });
    await settle();
    expect(await jobCount(u.id)).toBe(1);
  });
});

async function jobCount(userId: string): Promise<number> {
  return admin(async (c) => (await c.query("select count(*)::int as n from generation_jobs where user_id = $1 and kind = 'avatar'", [userId])).rows[0].n);
}
