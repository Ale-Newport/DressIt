import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  AUTO_ATTEMPTS,
  RETRY_AFTER_MS,
  STALE_MS,
  THUMB_HEIGHT,
  alphaBox,
  canRenderOutfit,
  fitFrame,
  frameAround,
  lookImages,
  renderPriority,
  renderState,
  streaks,
  type RenderJob,
} from '../../src/modules/calendar/looks.ts';

describe('calendar streaks', () => {
  it('counts consecutive logged days up to today, or up to yesterday while today is not logged', () => {
    expect(streaks(['2026-11-29', '2026-11-28', '2026-11-27', '2026-11-25'], '2026-11-29')).toEqual({ streak: 3, best: 3, loggedToday: true });
    expect(streaks(['2026-11-28', '2026-11-27'], '2026-11-29')).toEqual({ streak: 2, best: 2, loggedToday: false });
    // Two days without logging break it.
    expect(streaks(['2026-11-27', '2026-11-26'], '2026-11-29').streak).toBe(0);
    // Across a month boundary, the best run of the year, and future days never count.
    expect(streaks(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-29', '2026-11-30'], '2026-11-29')).toEqual({ streak: 1, best: 4, loggedToday: true });
    expect(streaks([], '2026-11-29')).toEqual({ streak: 0, best: 0, loggedToday: false });
  });
});

describe('which looks get rendered first', () => {
  it('today first, then the nearest days, the future one first at the same distance', () => {
    const today = '2026-11-29';
    const order = ['2026-11-26', '2026-11-30', '2026-11-28', '2026-11-29', '2026-12-05'].sort((a, b) => renderPriority(a, today) - renderPriority(b, today));
    expect(order).toEqual(['2026-11-29', '2026-11-30', '2026-11-28', '2026-11-26', '2026-12-05']);
  });

  it('only outfits the try-on can dress: a garment with a picture on the body, no swimwear', () => {
    const img = { id: 'i', url: 'u', thumbUrl: 't', width: 1, height: 1, isCutout: true, license: 'user_owned' as const, attribution: null };
    const g = (category: string, image: typeof img | null = img) => ({ category, image }) as never;
    expect(canRenderOutfit({ items: [{ slot: 'base', garment: g('top'), candidateProduct: null }] })).toBe(true);
    expect(canRenderOutfit({ items: [{ slot: 'footwear', garment: g('footwear'), candidateProduct: null }] })).toBe(false);
    expect(canRenderOutfit({ items: [{ slot: 'base', garment: g('top', null), candidateProduct: null }] })).toBe(false);
    expect(canRenderOutfit({ items: [{ slot: 'one_piece', garment: g('swimwear'), candidateProduct: null }] })).toBe(false);
  });
});

describe('render state of a look', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const job = (status: string, minutesAgo: number, extra: Partial<RenderJob> = {}): RenderJob => ({
    id: `${status}-${minutesAgo}`,
    status,
    created_at: new Date(now - minutesAgo * 60_000),
    started_at: status === 'running' ? new Date(now - minutesAgo * 60_000) : null,
    finished_at: ['done', 'failed', 'rejected'].includes(status) ? new Date(now - minutesAgo * 60_000) : null,
    result_image_id: status === 'done' ? 'img' : null,
    error: status === 'failed' ? 'fallo' : null,
    ...extra,
  });

  it('queues a look without renders, and never one that has a render or a live job', () => {
    expect(renderState([], now, true)).toMatchObject({ auto: true, active: null, done: null });
    expect(renderState([], now, false).auto).toBe(false);
    expect(renderState([job('done', 60)], now, true)).toMatchObject({ auto: false, done: { id: 'done-60' } });
    expect(renderState([job('queued', 1)], now, true)).toMatchObject({ auto: false, active: { id: 'queued-1' } });
    // A newer render on its way keeps the previous image (regenerate).
    expect(renderState([job('running', 0), job('done', 60)], now, true)).toMatchObject({ active: { id: 'running-0' }, done: { id: 'done-60' } });
  });

  it('retries a failed render once, after a pause; a lost job (API restarted) counts as a try', () => {
    expect(renderState([job('failed', 2)], now, true).auto).toBe(false);
    expect(renderState([job('failed', RETRY_AFTER_MS / 60_000 + 1)], now, true).auto).toBe(true);
    expect(renderState([job('rejected', 30), job('failed', 60)], now, true).auto).toBe(AUTO_ATTEMPTS > 2);
    const lost = job('queued', STALE_MS / 60_000 + 1);
    expect(renderState([lost], now, true)).toMatchObject({ active: null, auto: true });
  });
});

describe('look framing', () => {
  /** A transparent canvas with an opaque "person" rectangle. */
  const person = (W: number, H: number, box: { left: number; top: number; width: number; height: number }) =>
    sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: { create: { width: box.width, height: box.height, channels: 4, background: { r: 200, g: 60, b: 60, alpha: 1 } } }, left: box.left, top: box.top }])
      .png()
      .toBuffer();

  it('finds the person and ignores specks', async () => {
    const png = await person(100, 200, { left: 30, top: 20, width: 40, height: 160 });
    const withSpeck = await sharp(png).composite([{ input: { create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }, left: 2, top: 2 }]).raw().toBuffer({ resolveWithObject: true });
    expect(alphaBox(withSpeck.data, 100, 200)).toEqual({ left: 30, top: 20, width: 40, height: 160 });
    const empty = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).raw().toBuffer();
    expect(alphaBox(empty, 10, 10)).toBeNull();
  });

  it('frames a standing person with room above and a minimum width, and grows (centred) for a hat', () => {
    const f = frameAround({ left: 40, top: 100, width: 120, height: 800 });
    expect(f).toEqual({ left: -71, top: 60, width: 342, height: 856 });
    const grown = fitFrame(f, { left: 40, top: 20, width: 120, height: 880 });
    expect(grown.top).toBeLessThan(f.top);
    expect(grown.left + grown.width / 2).toBeCloseTo(f.left + f.width / 2, 0);
    expect(fitFrame(f, { left: 50, top: 120, width: 100, height: 700 })).toEqual(f);
  });

  it('stores the same framing for every render of a base: transparent WebP, ~360 px tall thumbnail', async () => {
    const frame = { x: 0.1, y: 0.05, w: 0.8, h: 0.95 };
    const a = await lookImages(await person(400, 800, { left: 150, top: 80, width: 100, height: 680 }), frame, 'FLUX.2 klein 4B (MLX)');
    const b = await lookImages(await person(400, 800, { left: 140, top: 80, width: 120, height: 680 }), frame);
    const [ta, tb] = await Promise.all([sharp(a.thumb).metadata(), sharp(b.thumb).metadata()]);
    expect(ta).toMatchObject({ format: 'webp', height: THUMB_HEIGHT, hasAlpha: true });
    expect(tb.width).toBe(ta.width); // same frame → same size and position every day
    expect(a.height).toBe(760);
    const exif = (await sharp(a.large).metadata()).exif;
    expect(exif?.toString('latin1')).toMatch(/AI-generated image \(FLUX\.2 klein/);
    // Without a base frame, each render is framed on its own.
    const own = await lookImages(await person(400, 800, { left: 150, top: 80, width: 100, height: 680 }), null);
    expect(own.height).toBeGreaterThan(680);
  });
});
