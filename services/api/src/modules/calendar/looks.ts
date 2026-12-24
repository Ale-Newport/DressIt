/**
 * Visual outfit calendar (`GET /v1/calendar/looks`): each day's look — worn (wear history) or planned
 * (planner) — shown on the user's own avatar.
 *
 * Identity. Every image is a fast try-on render (FLUX.2 klein, ../imagegen) of the SAME base: the frontal
 * avatar on the grey studio background (the user's real full-body photo, cut out), so face, body and
 * proportions are identical every day. A render is reused for the same outfit and base: opening the
 * calendar never regenerates anything.
 *
 * Background work, bounded (the GPU is one shared queue, ~20 s a render):
 * - Renders: only looks planned or worn in the range the app is showing that have no render for the
 *   current base; one at a time per user (nothing is queued while one of their renders is queued or
 *   running), nearest day first, at most AUTO_ATTEMPTS automatic tries per look and base and
 *   DAILY_AUTO_RENDERS a day. The app polls while something is pending; each poll queues the next one.
 * - Cut-outs: each finished render is matted once (vision `/v1/matte`) and cropped with a frame fixed per
 *   base (the person's box in the base plus a margin), so the figure has the same size and position every
 *   day, then stored as transparent WebP: ~360 px tall for the cells (`thumbUrl`) and ~1200 px for the
 *   day detail (`url`). They are `avatar_render` images whose parent is the render, so they are deleted
 *   with the avatar (consent withdrawn) like every other render.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { CalendarDayDto, CalendarLookDto, CalendarLookRenderDto, CalendarLooksResponse, CalendarStatsDto, GarmentDto, ImageRefDto, OutfitDto } from '@dressit/shared';
import { sql } from 'kysely';
import sharp from 'sharp';
import type { AppContext } from '../../context.ts';
import { withUser, type Tx } from '../../db/index.ts';
import { badRequest, notFound } from '../../lib/errors.ts';
import { localVlm } from '../catalog-photo/service.ts';
import { dHash } from '../images/service.ts';
import { createAvatarJob } from '../imagegen/service.ts';
import { hasQuota, planStatus } from '../billing/service.ts';
import { loadOutfitDtos, todayIn } from '../outfits/service.ts';
import { garmentSelect } from '../wardrobe/service.ts';
import { imageRef, toGarmentDto, type GarmentRow } from '../wardrobe/mappers.ts';
import { eventDto } from './service.ts';

const DAY_MS = 86_400_000;
export const MAX_SPAN_DAYS = 62;
/** The base every calendar look is rendered from. */
const BASE = { view: 'frontal', background: 'estudio_gris' } as const;
/** A queued or running render older than this was lost (the API restarted with the in-process queue). */
export const STALE_MS = 15 * 60_000;
/** Automatic tries per look and base; the user can always regenerate by hand. */
export const AUTO_ATTEMPTS = 2;
/** Wait before trying a look again automatically after a failed or discarded render. */
export const RETRY_AFTER_MS = 10 * 60_000;
/** Automatic calendar renders per user and day (manual ones are rate-limited by their own route). */
export const DAILY_AUTO_RENDERS = 40;
const COOLDOWN_MS = 10 * 60_000;
const CUTOUT_RETRY_MS = 2 * 60_000;
export const THUMB_HEIGHT = 360;
export const LARGE_HEIGHT = 1200;
/** Minimum width ÷ height of a look's frame (a standing person with some room for the arms). */
const FRAME_ASPECT = 0.4;
/** Slots that put a garment on the body (the try-on needs at least one). */
const BODY_SLOTS = new Set(['base', 'mid', 'outer', 'bottom', 'one_piece']);

export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY_MS);

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

/** Current and best runs of consecutive logged days. Today not being logged yet does not break the run. */
export function streaks(days: string[], today: string): { streak: number; best: number; loggedToday: boolean } {
  const set = new Set(days.filter((d) => d <= today));
  const loggedToday = set.has(today);
  let streak = 0;
  for (let d = loggedToday ? today : addDays(today, -1); set.has(d); d = addDays(d, -1)) streak++;
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of [...set].sort()) {
    run = prev && diffDays(prev, d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { streak, best, loggedToday };
}

/** Whether the try-on can dress the avatar with this outfit (same rules as the avatar render). */
export function canRenderOutfit(o: Pick<OutfitDto, 'items'>): boolean {
  const garments = o.items.filter((i) => i.garment);
  if (garments.some((i) => i.garment!.category === 'swimwear')) return false;
  return garments.some((i) => !!i.garment!.image && BODY_SLOTS.has(i.slot));
}

/** Render order: today first, then the nearest days; at the same distance the future (planned) one first. */
export function renderPriority(date: string, today: string): number {
  const d = diffDays(today, date);
  return Math.abs(d) * 2 + (d < 0 ? 1 : 0);
}

export interface RenderJob {
  id: string;
  status: string;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  result_image_id: string | null;
  error: string | null;
}

/** A queued or running job that is still alive (a job left behind by a restart stops counting). */
export function isLive(j: Pick<RenderJob, 'status' | 'created_at' | 'started_at'>, now: number): boolean {
  if (j.status === 'queued') return now - j.created_at.getTime() < STALE_MS;
  if (j.status === 'running') return now - (j.started_at ?? j.created_at).getTime() < STALE_MS;
  return false;
}

/**
 * State of a look's render from its jobs for the current base (newest first): the live job, the latest
 * finished render, and whether a new one may be queued automatically.
 */
export function renderState(jobs: RenderJob[], now: number, canAuto: boolean) {
  const active = jobs.find((j) => isLive(j, now)) ?? null;
  const done = jobs.find((j) => j.status === 'done' && j.result_image_id) ?? null;
  const tries = jobs.filter((j) => j.status !== 'done' && !isLive(j, now)).length;
  const latest = jobs[0] ?? null;
  const auto = canAuto && !active && !done && tries < AUTO_ATTEMPTS && (!latest || now - (latest.finished_at ?? latest.created_at).getTime() >= RETRY_AFTER_MS);
  return { active, done, auto, latest };
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Box of the opaque pixels of a raw RGBA buffer, ignoring specks: a row or column counts when at least
 * `minRun` of its pixels have alpha ≥ `threshold`. Null when nothing is opaque.
 */
export function alphaBox(raw: Uint8Array, width: number, height: number, threshold = 48, minRun = 3): Box | null {
  const rows = new Uint32Array(height);
  const cols = new Uint32Array(width);
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (raw[row + x * 4 + 3]! >= threshold) {
        rows[y]!++;
        cols[x]!++;
      }
    }
  }
  const first = (a: Uint32Array) => a.findIndex((n) => n >= minRun);
  const last = (a: Uint32Array) => a.findLastIndex((n) => n >= minRun);
  const top = first(rows);
  const left = first(cols);
  if (top < 0 || left < 0) return null;
  return { left, top, width: last(cols) - left + 1, height: last(rows) - top + 1 };
}

/** Frame around a standing person: 5 % of their height above, 2 % below, at least FRAME_ASPECT wide. May exceed the image. */
export function frameAround(p: Box): Box {
  const height = Math.round(p.height * 1.07);
  const width = Math.max(Math.round(p.width + p.height * 0.1), Math.round(height * FRAME_ASPECT));
  return { left: Math.round(p.left + p.width / 2 - width / 2), top: p.top - Math.round(p.height * 0.05), width, height };
}

/** The base's frame grown, centred on itself, to hold this render's person (a hat, a wide coat), never shrunk. */
export function fitFrame(frame: Box, person: Box): Box {
  const pad = Math.round(person.height * 0.02);
  const cx = frame.left + frame.width / 2;
  const top = Math.min(frame.top, person.top - pad);
  const bottom = Math.max(frame.top + frame.height, person.top + person.height + pad);
  const half = Math.max(frame.width / 2, cx - person.left + pad, person.left + person.width - cx + pad);
  return { left: Math.round(cx - half), top, width: Math.round(half * 2), height: bottom - top };
}

/** A frame in 0–1 coordinates of its image (renders keep the base's framing, maybe at another size). */
export type RelBox = { x: number; y: number; w: number; h: number };
const toRel = (b: Box, W: number, H: number): RelBox => ({ x: b.left / W, y: b.top / H, w: b.width / W, h: b.height / H });
const toPx = (r: RelBox, W: number, H: number): Box => ({ left: Math.round(r.x * W), top: Math.round(r.y * H), width: Math.round(r.w * W), height: Math.round(r.h * H) });

/**
 * The look images from a matte (RGBA PNG of the render): cropped to the frame (transparent padding where
 * the frame leaves the image), ~LARGE_HEIGHT and THUMB_HEIGHT px tall, WebP with alpha. `model` adds the
 * machine-readable AI marking to the large one (EU AI Act art. 50), like every generated image.
 */
export async function lookImages(mattePng: Buffer, frame: RelBox | null, model?: string): Promise<{ large: Buffer; thumb: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(mattePng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const person = alphaBox(data, W, H);
  if (!person) throw new Error('No se distingue a la persona en la imagen generada.');
  const box = frame ? fitFrame(toPx(frame, W, H), person) : frameAround(person);
  const ix = Math.max(0, box.left);
  const iy = Math.max(0, box.top);
  const iw = Math.min(W, box.left + box.width) - ix;
  const ih = Math.min(H, box.top + box.height) - iy;
  const piece = await sharp(data, { raw: { width: W, height: H, channels: 4 } }).extract({ left: ix, top: iy, width: iw, height: ih }).png().toBuffer();
  const framed = await sharp({ create: { width: box.width, height: box.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: piece, left: ix - box.left, top: iy - box.top }])
    .png()
    .toBuffer();
  const marked = model ? sharp(framed).withExif({ IFD0: { ImageDescription: `AI-generated image (${model}) - DressIt`, Software: 'DressIt' } }) : sharp(framed);
  const large = await marked.resize({ height: Math.min(LARGE_HEIGHT, box.height), withoutEnlargement: true }).webp({ quality: 86, alphaQuality: 90 }).toBuffer({ resolveWithObject: true });
  const thumb = await sharp(framed).resize({ height: Math.min(THUMB_HEIGHT, box.height), withoutEnlargement: true }).webp({ quality: 80, alphaQuality: 85 }).toBuffer();
  return { large: large.data, thumb, width: large.info.width, height: large.info.height };
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/** What the route starts in the background after answering. */
export interface CalendarWork {
  /** Looks to render, nearest day first (only the first is queued now). */
  renders: Array<{ outfitId: string; date: string }>;
  /** Finished renders without their cut-out yet. */
  cutouts: Array<{ renderId: string; baseImageId: string | null }>;
}

const NONE: CalendarLookRenderDto = { status: 'none', image: null, generationId: null, error: null };

export async function calendarLooks(ctx: AppContext, trx: Tx, userId: string, from: string, to: string, now = Date.now()): Promise<{ body: CalendarLooksResponse; work: CalendarWork }> {
  const span = diffDays(from, to);
  if (span < 0 || span > MAX_SPAN_DAYS) throw badRequest(`El rango del calendario debe ser de 0 a ${MAX_SPAN_DAYS} días.`);
  const user = await trx.selectFrom('users').select(['timezone']).where('id', '=', userId).executeTakeFirstOrThrow();
  const today = todayIn(user.timezone);

  const plans = await trx.selectFrom('outfit_plans').select(['id', 'plan_date', 'outfit_id']).where('plan_date', '>=', from).where('plan_date', '<=', to).orderBy('plan_date').orderBy('position').execute();
  const usage = await trx.selectFrom('outfit_usage_history').select(['id', 'worn_on', 'outfit_id', 'garment_ids']).where('worn_on', '>=', from).where('worn_on', '<=', to).orderBy('worn_on').orderBy('created_at', 'desc').execute();
  const events = await trx
    .selectFrom('calendar_events')
    .selectAll()
    .where('starts_at', '>=', new Date(`${from}T00:00:00Z`))
    .where('starts_at', '<', new Date(`${addDays(to, 1)}T00:00:00Z`))
    .orderBy('starts_at')
    .execute();

  const outfitIds = [...new Set([...plans.map((p) => p.outfit_id), ...usage.map((u) => u.outfit_id).filter((x): x is string => !!x)])];
  const outfits = new Map((await loadOutfitDtos(trx, ctx.signer, outfitIds)).map((o) => [o.id, o]));
  const looseIds = [...new Set(usage.filter((u) => !u.outfit_id).flatMap((u) => u.garment_ids))];
  const looseGarments = new Map<string, GarmentDto>();
  if (looseIds.length) for (const r of (await garmentSelect(trx).where('g.id', 'in', looseIds).execute()) as GarmentRow[]) looseGarments.set(r.id, toGarmentDto(r, ctx.signer));

  // The avatar: photo + attestations + both consents, and the base every look is rendered from.
  const profile = await trx.selectFrom('avatar_profiles').select(['body_image_id', 'attested_self', 'attested_adult']).executeTakeFirst();
  const photoOk = !!(profile?.body_image_id && profile.attested_self && profile.attested_adult);
  const consents = await trx.selectFrom('consents').select(['kind', 'granted']).where('kind', 'in', ['avatar', 'ai_image_generation']).orderBy('created_at', 'desc').execute();
  const granted = (k: string) => consents.find((c) => c.kind === k)?.granted === true;
  const consentOk = granted('avatar') && granted('ai_image_generation');
  const avatarReady = photoOk && consentOk;
  const base = avatarReady ? await trx.selectFrom('avatar_bases').select(['id', 'image_id', 'status']).where('view', '=', BASE.view).where('background', '=', BASE.background).executeTakeFirst() : undefined;
  const baseId = base?.status === 'ready' ? base.id : null;

  const jobs = baseId && outfitIds.length
    ? ((await trx
        .selectFrom('generation_jobs')
        .select(['id', 'outfit_id', 'status', 'created_at', 'started_at', 'finished_at', 'result_image_id', 'error'])
        .where('kind', '=', 'avatar')
        .where('avatar_base_id', '=', baseId)
        .where('outfit_id', 'in', outfitIds)
        .orderBy('created_at', 'desc')
        .execute()) as Array<RenderJob & { outfit_id: string | null }>)
    : [];
  const jobsByOutfit = new Map<string, RenderJob[]>();
  for (const j of jobs) if (j.outfit_id) jobsByOutfit.set(j.outfit_id, [...(jobsByOutfit.get(j.outfit_id) ?? []), j]);
  const resultIds = [...new Set(jobs.map((j) => j.result_image_id).filter((x): x is string => !!x))];
  const images = resultIds.length
    ? await trx
        .selectFrom('garment_images')
        .selectAll()
        .where('kind', '=', 'avatar_render')
        .where((eb) => eb.or([eb('id', 'in', resultIds), eb('parent_image_id', 'in', resultIds)]))
        .orderBy('created_at', 'desc')
        .execute()
    : [];
  const renders = new Map(images.filter((i) => !i.parent_image_id).map((i) => [i.id, i]));
  const cutouts = new Map<string, (typeof images)[number]>();
  for (const i of images) if (i.parent_image_id && !cutouts.has(i.parent_image_id)) cutouts.set(i.parent_image_id, i);

  // Renders are queued only when the avatar is ready, the renderer is up (checked once, cached) and the
  // daily allowance is not spent (otherwise looks would stay "pending" and the app poll all day).
  const rendererOk = avatarReady ? await rendererUp(ctx) : false;
  const needsRender = rendererOk && outfitIds.some((id) => !(jobsByOutfit.get(id) ?? []).some((j) => j.status === 'done' || isLive(j, now)));
  const allowance = needsRender ? DAILY_AUTO_RENDERS - (await autoRendersToday(trx, now)) : 0;
  const canAuto = needsRender && allowance > 0;
  // A garment just added still shows a provisional photo: its look waits for the final one, or it would
  // wear the wrong details for good (a look is rendered once).
  const unsettled = canAuto ? await garmentsBeingPhotographed(trx, now) : new Set<string>();
  const settled = (o: OutfitDto) => !o.items.some((i) => i.garment && unsettled.has(i.garment.id));

  const work: CalendarWork = { renders: [], cutouts: [] };
  const renderFor = new Map<string, CalendarLookRenderDto>();
  const nearest = new Map<string, string>();
  const pending = new Set<string>();
  const renderOf = (outfitId: string, date: string): CalendarLookRenderDto => {
    const prev = nearest.get(outfitId);
    if (!prev || renderPriority(date, today) < renderPriority(prev, today)) nearest.set(outfitId, date);
    const cached = renderFor.get(outfitId);
    if (cached) return cached;
    const outfit = outfits.get(outfitId)!;
    let dto = NONE;
    if (avatarReady) {
      const st = renderState(jobsByOutfit.get(outfitId) ?? [], now, canAuto && canRenderOutfit(outfit) && !onCooldown(outfitId, now));
      const doneId = st.done?.result_image_id ?? null;
      const cut = doneId ? cutouts.get(doneId) : undefined;
      const render = doneId ? renders.get(doneId) : undefined;
      let image: ImageRefDto | null = null;
      let cutting = false;
      if (cut) image = { ...imageRef(ctx.signer, userId, cut), isCutout: true };
      else if (render) {
        if (cutoutAllowed(render.id, now)) {
          cutting = true;
          work.cutouts.push({ renderId: render.id, baseImageId: base?.image_id ?? null });
        }
        // The render itself (studio background) only once cutting it out has failed: no flash before the cut-out.
        if (!cutting || cutoutFailed.has(render.id)) image = imageRef(ctx.signer, userId, render);
      }
      if (st.auto && settled(outfit)) work.renders.push({ outfitId, date });
      const status: CalendarLookRenderDto['status'] = st.active || st.auto || cutting ? 'pending' : image ? 'ready' : st.latest && st.latest.status !== 'done' ? 'failed' : 'none';
      dto = {
        status,
        image,
        generationId: (st.active ?? st.latest)?.id ?? null,
        error: status === 'failed' ? (st.latest?.error ?? 'No se ha podido preparar la imagen de este look.') : null,
      };
    }
    if (dto.status === 'pending') pending.add(outfitId);
    renderFor.set(outfitId, dto);
    return dto;
  };
  const look = (outfitId: string, date: string, ids: { planId?: string; usageId?: string }): CalendarLookDto => ({
    outfitId,
    planId: ids.planId ?? null,
    usageId: ids.usageId ?? null,
    outfit: outfits.get(outfitId)!,
    render: renderOf(outfitId, date),
  });

  const days: CalendarDayDto[] = [];
  for (let i = 0; i <= span; i++) {
    const date = addDays(from, i);
    const worn: CalendarLookDto[] = [];
    const wornGarments: GarmentDto[] = [];
    for (const u of usage.filter((x) => x.worn_on === date)) {
      if (u.outfit_id && outfits.has(u.outfit_id)) {
        if (!worn.some((w) => w.outfitId === u.outfit_id)) worn.push(look(u.outfit_id, date, { usageId: u.id }));
      } else if (!u.outfit_id) {
        for (const g of u.garment_ids) {
          const dto = looseGarments.get(g);
          if (dto && !wornGarments.some((w) => w.id === g)) wornGarments.push(dto);
        }
      }
    }
    const planned: CalendarLookDto[] = [];
    for (const p of plans.filter((x) => x.plan_date === date)) {
      if (!outfits.has(p.outfit_id) || worn.some((w) => w.outfitId === p.outfit_id) || planned.some((x) => x.outfitId === p.outfit_id)) continue;
      planned.push(look(p.outfit_id, date, { planId: p.id }));
    }
    days.push({ date, worn, wornGarments, planned, events: events.filter((e) => e.starts_at.toISOString().slice(0, 10) === date).map(eventDto) });
  }
  // Nearest day first (a look shown on several days counts at its nearest one).
  work.renders = work.renders.map((r) => ({ ...r, date: nearest.get(r.outfitId) ?? r.date })).sort((a, b) => renderPriority(a.date, today) - renderPriority(b.date, today));

  return {
    body: {
      from,
      to,
      today,
      days,
      stats: await calendarStats(ctx, trx, today),
      avatar: { ready: avatarReady, missing: !photoOk ? 'photo' : !consentOk ? 'consent' : null, rendering: rendererOk },
      pending: pending.size,
    },
    work,
  };
}

async function calendarStats(ctx: AppContext, trx: Tx, today: string): Promise<CalendarStatsDto> {
  const rows = await trx.selectFrom('outfit_usage_history').select('worn_on').distinct().where('worn_on', '<=', today).where('worn_on', '>', addDays(today, -400)).execute();
  const days = rows.map((r) => r.worn_on);
  const { streak, best, loggedToday } = streaks(days, today);
  const monthStart = `${today.slice(0, 7)}-01`;
  const top = await sql<{ gid: string; days: number }>`
    select g::text as gid, count(distinct h.worn_on)::int as days
    from outfit_usage_history h, unnest(h.garment_ids) as g
    where h.worn_on >= ${monthStart}::date and h.worn_on <= ${today}::date
    group by g order by days desc, g limit 1`.execute(trx);
  const best1 = top.rows[0];
  let mostWorn: CalendarStatsDto['mostWorn'] = null;
  if (best1 && best1.days >= 2) {
    const row = (await garmentSelect(trx).where('g.id', '=', best1.gid).executeTakeFirst()) as GarmentRow | undefined;
    if (row) mostWorn = { garment: toGarmentDto(row, ctx.signer), days: best1.days };
  }
  return { streak, bestStreak: best, loggedToday, loggedThisMonth: days.filter((d) => d >= monthStart).length, mostWorn };
}

// ---------------------------------------------------------------------------
// Background work: renders and cut-outs
// ---------------------------------------------------------------------------

const rendererCache = new Map<AppContext, { at: number; up: boolean }>();
/** The fast try-on (FLUX.2 klein in the local MLX server) answers its health check; cached 20 s. */
async function rendererUp(ctx: AppContext): Promise<boolean> {
  const hit = rendererCache.get(ctx);
  if (hit && Date.now() - hit.at < 20_000) return hit.up;
  const mlx = localVlm(ctx);
  const up = mlx ? await mlx.available().catch(() => false) : false;
  rendererCache.set(ctx, { at: Date.now(), up });
  return up;
}

/** Garments whose studio photo is still being made (a job left behind by a restart stops counting). */
async function garmentsBeingPhotographed(trx: Tx, now: number): Promise<Set<string>> {
  const rows = await trx
    .selectFrom('catalog_photo_jobs')
    .select('garment_id')
    .where('garment_id', 'is not', null)
    .where('status', 'in', ['queued', 'searching', 'generating'])
    .where('created_at', '>', new Date(now - STALE_MS))
    .execute();
  return new Set(rows.map((r) => r.garment_id!));
}

/** Calendar renders queued automatically for this user in the last 24 h. */
async function autoRendersToday(trx: Tx, now: number): Promise<number> {
  const r = await trx
    .selectFrom('generation_jobs')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('kind', '=', 'avatar')
    .where(sql<string>`input->>'source'`, '=', 'calendar')
    .where('created_at', '>', new Date(now - DAY_MS))
    .executeTakeFirst();
  return Number(r?.n ?? 0);
}

/** Looks whose render could not be queued (an outfit the try-on can't dress): left alone for a while. */
const cooldown = new Map<string, number>();
const onCooldown = (outfitId: string, now: number) => (cooldown.get(outfitId) ?? 0) > now;
const cutoutFailed = new Map<string, number>();
const cutoutAllowed = (renderId: string, now: number) => (cutoutFailed.get(renderId) ?? 0) <= now;
const scheduling = new Set<string>();
const cutting = new Set<string>();
const baseFrames = new Map<string, RelBox | null>();
const tasks = new Set<Promise<void>>();

/** Tests: forget the in-memory state (cooldowns, cached renderer status and frames). */
export function resetCalendarState() {
  rendererCache.clear();
  cooldown.clear();
  cutoutFailed.clear();
  baseFrames.clear();
}

/** Tests: wait for the background work started by the route. */
export async function drainCalendarWork() {
  while (tasks.size) await Promise.allSettled([...tasks]);
}

/** Starts (without waiting) the cut-outs of finished renders and the next render of this user. */
export function startCalendarWork(ctx: AppContext, userId: string, work: CalendarWork, onError: (e: unknown) => void = () => {}) {
  const run = (fn: () => Promise<void>) => {
    const p = fn().catch(onError);
    tasks.add(p);
    void p.finally(() => tasks.delete(p));
  };
  if (work.cutouts.length) run(() => makeCutouts(ctx, userId, work.cutouts));
  if (work.renders.length) run(() => scheduleRender(ctx, userId, work.renders));
}

/** The days whose looks are made ready before anyone opens the calendar: yesterday's wear and the coming week. */
const AHEAD = { before: 1, after: 7 };

/**
 * Makes the next look of this user's calendar ahead of time: called when an outfit is planned or worn, when a
 * look is finished (the next one follows) and when a garment gets its studio photo. Opening the calendar then
 * finds the looks made, instead of starting the first one. Returns at once; the renders give way on the GPU
 * to whatever someone is waiting for.
 */
export function prepareLooks(ctx: AppContext, userId: string, onError: (e: unknown) => void = () => {}): void {
  const p = (async () => {
    const work = await withUser(ctx.db, userId, async (trx) => {
      const user = await trx.selectFrom('users').select('timezone').where('id', '=', userId).executeTakeFirst();
      if (!user) return null;
      const today = todayIn(user.timezone);
      const [from, to] = [addDays(today, -AHEAD.before), addDays(today, AHEAD.after)];
      const any = await sql<{ any: boolean }>`select exists (select 1 from outfit_plans where plan_date between ${from}::date and ${to}::date) or exists (select 1 from outfit_usage_history where outfit_id is not null and worn_on between ${from}::date and ${to}::date) as any`.execute(trx);
      return any.rows[0]?.any ? (await calendarLooks(ctx, trx, userId, from, to)).work : null;
    });
    if (work) startCalendarWork(ctx, userId, work, onError);
  })().catch(onError);
  tasks.add(p);
  void p.finally(() => tasks.delete(p));
}

/** Queues the nearest look without a render, unless one of the user's renders is already queued or running. */
async function scheduleRender(ctx: AppContext, userId: string, candidates: CalendarWork['renders']) {
  if (scheduling.has(userId)) return;
  scheduling.add(userId);
  try {
    const next = candidates[0];
    if (!next) return;
    const jobId = await withUser(ctx.db, userId, async (trx) => {
      // One scheduler at a time per user, also across API processes.
      const lock = await sql<{ ok: boolean }>`select pg_try_advisory_xact_lock(hashtext(${`dressit-calendar:${userId}`})) as ok`.execute(trx);
      if (!lock.rows[0]?.ok) return null;
      const since = new Date(Date.now() - STALE_MS);
      const busy = await trx
        .selectFrom('generation_jobs')
        .select('id')
        .where('kind', '=', 'avatar')
        .where((eb) => eb.or([eb.and([eb('status', '=', 'queued'), eb('created_at', '>', since)]), eb.and([eb('status', '=', 'running'), eb(eb.fn.coalesce('started_at', 'created_at'), '>', since)])]))
        .executeTakeFirst();
      if (busy) return null;
      if ((await autoRendersToday(trx, Date.now())) >= DAILY_AUTO_RENDERS) return null;
      // Try-on is Premium and metered: without it the calendar shows the looks without renders.
      if (!(await planStatus(ctx, trx)).features.tryOn || !(await hasQuota(ctx, trx, 'tryOn')).ok) return null;
      try {
        const id = await createAvatarJob(ctx, trx, userId, next.outfitId, { method: 'fast' });
        await trx
          .updateTable('generation_jobs')
          .set({ input: sql`input || ${JSON.stringify({ source: 'calendar' })}::jsonb` })
          .where('id', '=', id)
          .where(sql<boolean>`not (input ? 'source')`)
          .execute();
        return id;
      } catch (e) {
        cooldown.set(next.outfitId, Date.now() + COOLDOWN_MS);
        throw e;
      }
    });
    if (jobId) await ctx.queue.enqueueGeneration({ generationId: jobId, userId, background: true }); // after commit
  } finally {
    scheduling.delete(userId);
  }
}

async function makeCutouts(ctx: AppContext, userId: string, items: CalendarWork['cutouts']) {
  for (const it of items.slice(0, 8)) {
    if (cutting.has(it.renderId)) continue;
    cutting.add(it.renderId);
    try {
      await makeLookCutout(ctx, userId, it.renderId, it.baseImageId);
    } catch (e) {
      cutoutFailed.set(it.renderId, Date.now() + CUTOUT_RETRY_MS);
      throw e;
    } finally {
      cutting.delete(it.renderId);
    }
  }
}

/** The person's frame in the base (null when it can't be matted: each render is then framed on its own). */
async function baseFrame(ctx: AppContext, base: { id: string; storage_key: string; mime: string } | undefined): Promise<RelBox | null> {
  if (!base) return null;
  if (baseFrames.has(base.id)) return baseFrames.get(base.id)!;
  let frame: RelBox | null = null;
  const bytes = await ctx.storage.get(base.storage_key);
  if (bytes) {
    const matte = await ctx.vision.matte(bytes, base.mime);
    const { data, info } = await sharp(Buffer.from(matte.png_base64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const person = alphaBox(data, info.width, info.height);
    if (person) frame = toRel(frameAround(person), info.width, info.height);
  }
  baseFrames.set(base.id, frame);
  return frame;
}

/** Cuts the person out of a finished render and stores the look images (once per render). */
export async function makeLookCutout(ctx: AppContext, userId: string, renderId: string, baseImageId: string | null): Promise<string | null> {
  const data = await withUser(ctx.db, userId, async (trx) => {
    const existing = await trx.selectFrom('garment_images').select('id').where('kind', '=', 'avatar_render').where('parent_image_id', '=', renderId).executeTakeFirst();
    if (existing) return null;
    const render = await trx.selectFrom('garment_images').select(['id', 'storage_key', 'mime', 'generated_by']).where('id', '=', renderId).where('kind', '=', 'avatar_render').executeTakeFirst();
    const base = baseImageId ? await trx.selectFrom('garment_images').select(['id', 'storage_key', 'mime']).where('id', '=', baseImageId).executeTakeFirst() : undefined;
    return render ? { render, base } : null;
  });
  if (!data) return null;
  const bytes = await ctx.storage.get(data.render.storage_key);
  if (!bytes) return null;
  const frame = await baseFrame(ctx, data.base).catch(() => null);
  const matte = await ctx.vision.matte(bytes, data.render.mime);
  const out = await lookImages(Buffer.from(matte.png_base64, 'base64'), frame, data.render.generated_by ?? 'desconocido');
  const id = randomUUID();
  const key = `u/${userId}/${id}/look.webp`;
  const thumbKey = `u/${userId}/${id}/thumb.webp`;
  const phash = await dHash(out.large);
  await ctx.storage.put(key, out.large, 'image/webp');
  await ctx.storage.put(thumbKey, out.thumb, 'image/webp');
  await withUser(ctx.db, userId, (trx) =>
    trx
      .insertInto('garment_images')
      .values({
        id,
        user_id: userId,
        kind: 'avatar_render',
        storage_key: key,
        thumb_storage_key: thumbKey,
        mime: 'image/webp',
        width: out.width,
        height: out.height,
        bytes: out.large.length,
        sha256: createHash('sha256').update(out.large).digest('hex'),
        phash,
        parent_image_id: renderId,
        generated_by: data.render.generated_by,
      })
      .execute(),
  );
  return id;
}

// ---------------------------------------------------------------------------
// Wear history
// ---------------------------------------------------------------------------

/** `DELETE /v1/history/:id`: undoes a logged wear (the garments' counters and last-worn date follow). */
export async function deleteWear(trx: Tx, id: string): Promise<void> {
  const row = await trx.deleteFrom('outfit_usage_history').where('id', '=', id).returning(['outfit_id', 'garment_ids']).executeTakeFirst();
  if (!row) throw notFound('Registro');
  if (row.garment_ids.length) {
    await trx
      .updateTable('garments')
      .set({
        wear_count: sql<number>`greatest(wear_count - 1, 0)`,
        last_worn_on: sql<string | null>`(select max(h.worn_on) from outfit_usage_history h where garments.id = any(h.garment_ids))`,
      })
      .where('id', 'in', row.garment_ids)
      .execute();
  }
  if (row.outfit_id) {
    const left = await trx.selectFrom('outfit_usage_history').select('id').where('outfit_id', '=', row.outfit_id).executeTakeFirst();
    if (!left) await trx.updateTable('outfits').set({ status: 'saved' }).where('id', '=', row.outfit_id).where('status', '=', 'worn').execute();
  }
}
