/**
 * What the user waits for, photo by photo, through a running API (the phone's path when given the public
 * tunnel URL): upload → garment recognised → first studio photo on screen → final (checked) studio photo.
 *
 *   node scripts/latency-e2e.ts <api-url> <out-dir> <photo-id> [photo-id …]
 *
 * One photo at a time, as a user adding a garment (mode single), polling every 250 ms. Writes
 * <out>/latency.json with the milliseconds of each stage per photo and p50/p95, and
 * <out>/<photo>.jpg: the photo | the first studio photo | the final one.
 * BENCH_EMAIL / BENCH_PASSWORD reuse one account (default: a fixed bench account, created once).
 * PHOTOS_DIR takes the <photo-id>.jpg files from another folder (default: services/vision/eval/images).
 * STUDIO_QUALITY=max|standard sets the account's catalogue-photo quality first (max: Qwen-Image-Edit).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const [api = 'http://127.0.0.1:3000', out = 'latency-e2e', ...ids] = process.argv.slice(2);
if (!ids.length) throw new Error('usage: latency-e2e.ts <api-url>|inproc <out-dir> <photo-id> […]');
mkdirSync(out, { recursive: true });
// `inproc`: this checkout's API (with its in-process job queue) on a free port, same database and model
// servers as the environment says (node --env-file=../../.env), without touching the running service.
let B = api;
let stop: (() => Promise<void>) | null = null;
if (api === 'inproc') {
  const { buildApp } = await import('../src/app.ts');
  const { loadConfig } = await import('../src/config.ts');
  const port = Number(process.env.BENCH_PORT ?? 3013);
  const built = await buildApp({ cfg: loadConfig({ ...process.env, LOG_LEVEL: 'warn', API_PORT: String(port), API_PUBLIC_URL: `http://127.0.0.1:${port}`, IMAGEGEN_COMFY_URL: '', TRYON_SERVICE_URL: '', PACKSHOT_PROVIDERS: process.env.PACKSHOT_PROVIDERS ?? 'mlx' }), inlineWorker: true, skipRecovery: true });
  B = await built.app.listen({ port, host: '127.0.0.1' });
  stop = built.close;
}
// PHOTOS_DIR: another folder of <id>.jpg photos (default: the vision eval set).
const evalDir = process.env.PHOTOS_DIR ?? join(import.meta.dirname, '../../vision/eval/images');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (r: Response): Promise<any> => {
  const b = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(b)}`);
  return b;
};
const email = process.env.BENCH_EMAIL ?? 'latency-bench@example.test';
const password = process.env.BENCH_PASSWORD ?? 'prueba-latencia-segura-1';
const post = (path: string, body: unknown, h: Record<string, string> = {}) =>
  fetch(`${B}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
const reg = await post('/v1/auth/register', { email, password, displayName: 'Latencia', acceptTerms: true });
const auth = reg.status === 409 ? await json(await post('/v1/auth/login', { email, password })) : await json(reg);
const H = { authorization: `Bearer ${auth.tokens.accessToken}` };
// A fresh session per photo: a slow run outlives the access token (~15 min).
const relogin = async () => {
  H.authorization = `Bearer ${(await json(await post('/v1/auth/login', { email, password }))).tokens.accessToken}`;
};
for (const kind of ['ai_image_generation', 'photo_processing'])
  await fetch(`${B}/v1/me/consents/${kind}`, { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ granted: true }) });
if (process.env.STUDIO_QUALITY)
  await json(await fetch(`${B}/v1/me/preferences`, { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ studioPhotoQuality: process.env.STUDIO_QUALITY }) }));

const pct = (xs: number[], p: number) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]! : null;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rows: Array<Record<string, unknown>> = [];

for (const id of ids) {
  await relogin();
  const file = readFileSync(join(evalDir, `${id}.jpg`));
  // As the app uploads garment photos (apps/mobile/src/api/upload.ts): longest side UPLOAD_MAX px, JPEG 82.
  const max = Number(process.env.UPLOAD_MAX ?? 2048);
  const body = await sharp(file).rotate().resize(max, max, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const t0 = performance.now();
  const fd = new FormData();
  fd.append('kind', 'garment_photo');
  fd.append('file', new Blob([body], { type: 'image/jpeg' }), `${id}.jpg`);
  const up = await json(await fetch(`${B}/v1/uploads`, { method: 'POST', headers: H, body: fd }));
  const tUpload = performance.now() - t0;
  const job = await json(await post('/v1/imports/photos', { imageIds: [up.imageId], mode: 'single', source: 'gallery' }, H));
  let tRecognised = NaN;
  let tFirst = NaN;
  let tFinal = NaN;
  let firstUrl: string | null = null;
  let finalUrl: string | null = null;
  let status = '';
  let name = '';
  let attempts: unknown[] = [];
  while (performance.now() - t0 < 10 * 60_000) {
    await sleep(250);
    const j = await json(await fetch(`${B}/v1/imports/${job.id}`, { headers: H }));
    const d = j.detections?.[0];
    if (Number.isNaN(tRecognised) && (j.status === 'needs_review' || j.status === 'completed') && d) tRecognised = performance.now() - t0;
    if (j.status === 'failed') {
      status = 'import_failed';
      break;
    }
    // The first studio photo is on the import before the garment is cut out, then on its catalogue photo.
    if (Number.isNaN(tFirst) && j.preview) {
      tFirst = performance.now() - t0;
      firstUrl = j.preview.image.url;
    }
    const cp = d?.catalogPhoto;
    if (!cp) continue;
    const preview = cp.preview?.url ?? null;
    if (Number.isNaN(tFirst) && (preview || cp.generated?.url)) {
      tFirst = performance.now() - t0;
      firstUrl = preview ?? cp.generated.url;
    }
    if (!['queued', 'searching', 'generating'].includes(cp.status)) {
      tFinal = performance.now() - t0;
      const full = await json(await fetch(`${B}/v1/catalog-photos/${cp.id}`, { headers: H }));
      finalUrl = full.generated?.url ?? null;
      status = full.status;
      name = d.predicted?.vlm?.name ?? d.predicted?.subcategory?.value ?? '';
      attempts = (full.attempts ?? []).map((a: { provider: string; model: string; ms: number; codes: string[]; error: string | null; timings?: unknown }) => ({ provider: a.provider, model: a.model, ms: a.ms, codes: a.codes, error: a.error, timings: a.timings }));
      break;
    }
  }
  const row = { id, name, status, uploadMs: Math.round(tUpload), recognisedMs: Math.round(tRecognised), firstPhotoMs: Math.round(tFirst), finalMs: Math.round(tFinal), attempts };
  rows.push(row);
  console.log(JSON.stringify(row));
  const H2 = 480;
  const panels = [await sharp(file).rotate().resize({ height: H2 }).jpeg().toBuffer()];
  for (const [u, kind] of [[firstUrl, 'first'], [finalUrl, 'final']] as const) {
    if (!u) continue;
    const r = await fetch(u, { headers: H });
    if (!r.ok) continue;
    const bytes = Buffer.from(await r.arrayBuffer());
    // The image exactly as the app receives it (a cutout with transparency), for comparisons.
    writeFileSync(join(out, `${id}-${kind}.png`), await sharp(bytes).png().toBuffer());
    panels.push(await sharp(bytes).resize({ height: H2 }).flatten({ background: '#ededeb' }).jpeg().toBuffer());
  }
  const widths = await Promise.all(panels.map(async (p) => (await sharp(p).metadata()).width!));
  let x = 0;
  const comp = panels.map((p, i) => {
    const c = { input: p, left: x, top: 0 };
    x += widths[i]! + 8;
    return c;
  });
  await sharp({ create: { width: x, height: H2, channels: 3, background: '#ffffff' } }).composite(comp).jpeg({ quality: 85 }).toFile(join(out, `${id}.jpg`));
}

const stage = (k: string) => rows.map((r) => r[k] as number);
const summary = Object.fromEntries(['uploadMs', 'recognisedMs', 'firstPhotoMs', 'finalMs'].map((k) => [k, { p50: pct(stage(k), 50), p95: pct(stage(k), 95), n: stage(k).filter(Number.isFinite).length }]));
// The public tunnel's address is not written down: the evidence files are published with the repository.
writeFileSync(join(out, 'latency.json'), JSON.stringify({ api: /^https?:\/\/(127\.0\.0\.1|localhost)/.test(B) ? B : 'public URL', summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
if (stop) await stop();
process.exit(0);
