#!/usr/bin/env node
/**
 * End-to-end check of a deployed DressIt backend (docs/neon.md, "Pruebas"): the real Worker, containers, Neon
 * and R2, with two throw-away accounts that it deletes at the end.
 *
 *   node scripts/cloud/smoke.mjs [https://dressit-api-staging.anewportd.workers.dev] [photo.jpg]
 *   SMOKE_LOGIN_EMAIL=… SMOKE_LOGIN_PASSWORD=… node scripts/cloud/smoke.mjs   # also checks an existing account
 *   SMOKE_FULL=0 …    # skips recognition and the studio photo
 *   SMOKE_ARCHIVE=1 … # verify the Met index and measure authenticated search with a disposable tester
 *
 * Exits non-zero on the first failed check. Prints timings, never tokens or passwords.
 */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const BASE = (process.argv[2] ?? process.env.SMOKE_URL ?? 'https://dressit-api-staging.anewportd.workers.dev').replace(/\/+$/, '');
// This test uploads to R2. Never implicitly use a wardrobe or evidence photo.
async function testImage() {
  if (process.argv[3]) return readFile(process.argv[3]);
  const sharp = createRequire(new URL('../../services/api/package.json', import.meta.url))('sharp');
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1000">
    <rect width="900" height="1000" fill="#faf8ef"/>
    <path fill="#2253ad" d="M350 102 Q450 175 550 102 L720 165 853 369 704 443 650 380 669 907 Q460 930 231 907 L250 380 196 443 47 369 180 165Z"/>
    <path fill="#15396e" d="M350 102 Q450 175 550 102 Q450 300 350 102"/>
    <path stroke="#eee" stroke-width="16" d="M250 408H650 M249 449H651 M247 490H653"/>
    <path stroke="#799abb" fill="none" stroke-width="3" d="M233 886 Q450 907 667 886 M335 106 Q450 339 565 106"/>
  </svg>`)).jpeg().toBuffer();
}
const FULL = process.env.SMOKE_FULL !== '0';
const t0 = Date.now();
let passed = 0;
const secs = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
const accounts = [];
function check(ok, what, detail = '') {
  if (!ok) {
    console.error(`✗ ${what} ${detail}`);
    throw new Error('smoke failed');
  }
  passed++;
  console.log(`✓ ${what} (${secs()})`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, { token, body, form, timeout = 120_000, retries = 3 } = {}) {
  for (let i = 0; ; i++) {
    try {
      const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
      const res = await fetch(`${BASE}${path}`, { method, headers, body: form ?? (body ? JSON.stringify(body) : undefined), signal: AbortSignal.timeout(timeout) });
      // 503 while a container starts: wait and repeat (the app does the same).
      if (res.status === 503 && i < retries && !path.includes('/password/forgot')) {
        await res.body?.cancel();
        await sleep(10_000);
        continue;
      }
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {}
      return { status: res.status, json, text };
    } catch (e) {
      if (i >= retries) throw e;
      await sleep(5_000);
    }
  }
}

/** A JWT-shaped token nobody signed (header and payload built here, so no token literal sits in the repo). */
const unsignedJwt = () => `${Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url')}.${Buffer.from('{}').toString('base64url')}.${'x'.repeat(40)}`;
const email = (tag) => `smoke-${tag}-${Date.now()}@example.invalid`;
const PASSWORD = `Smoke-${randomBytes(18).toString('base64url')}-pw1`;

async function register(tag) {
  const r = await call('POST', '/v1/auth/register', { body: { email: email(tag), password: PASSWORD, displayName: `Smoke ${tag}`, acceptTerms: true } });
  check(r.status === 201, `register ${tag}`, r.text.slice(0, 200));
  const u = { token: r.json.tokens.accessToken, refresh: r.json.tokens.refreshToken, id: r.json.user.id, email: r.json.user.email };
  accounts.push(u);
  return u;
}

try {
const edge = await call('GET', '/_edge/health');
check(edge.status === 200, 'Worker answers');
for (const path of ['/health', '/wp-login.php']) check((await call('GET', path)).status === 404, `${path} does not wake the API`);
const api = await call('POST', '/v1/auth/login', { body: { email: 'smoke@example.invalid', password: 'x' }, timeout: 120_000, retries: 8 });
check(api.status === 401, 'API answers', api.json?.error?.code);

const a = await register('a');
const b = await register('b');
if (process.env.SMOKE_ARCHIVE === '1') {
  const hidden = await call('GET', '/internal/catalog');
  check(hidden.status === 404, 'catalog operations private');
  const brands = await call('GET', '/v1/catalog/suggestions?q=Nik', { token: b.token });
  check(brands.status === 200 && brands.json.some((item) => item.brand === 'Nike'), 'archive brand autocomplete');
  process.env.API_PUBLIC_URL = BASE;
  process.env.CATALOG_BENCH_TOKEN = b.token;
  await import('../../services/api/scripts/bench-archive.ts');
  delete process.env.CATALOG_BENCH_TOKEN;
}
const me = await call('GET', '/v1/me', { token: a.token });
check(me.status === 200 && me.json.id === a.id && me.json.authProviders?.includes('password'), 'GET /v1/me (Neon, RLS scope)');
const home = await call('GET', '/v1/home', { token: a.token });
check(home.status === 200 && home.json?.garmentCount === 0, 'Today opens with an empty wardrobe');
for (const path of ['/v1/retailers', '/v1/shopping/sections', '/v1/shopping/gaps']) {
  const page = await call('GET', path, { token: a.token });
  check(page.status === 200 && Array.isArray(page.json), 'Shop ' + path);
}
const login = await call('POST', '/v1/auth/login', { body: { email: a.email, password: PASSWORD } });
check(login.status === 200, 'login with password');
const bad = await call('POST', '/v1/auth/login', { body: { email: a.email, password: 'wrong-password-123' } });
check(bad.status === 401, 'wrong password refused');
const rot = await call('POST', '/v1/auth/refresh', { body: { refreshToken: a.refresh } });
check(rot.status === 200, 'refresh token rotates');
const reuse = await call('POST', '/v1/auth/refresh', { body: { refreshToken: a.refresh } });
check(reuse.status === 401, 'reused refresh token refused');
a.token = rot.json.accessToken;
const forgot = await call('POST', '/v1/auth/password/forgot', { body: { email: a.email } });
check(forgot.status === 202 || (forgot.status === 503 && forgot.text.includes('mail_unavailable')), `password recovery endpoint (${forgot.status === 202 ? 'email sent' : 'mail not configured: 503'})`);
const apple = await call('POST', '/v1/auth/apple', { body: { identityToken: unsignedJwt(), rawNonce: 'n'.repeat(32), acceptTerms: true } });
check(apple.status === 401, 'forged Apple token refused');
const plan = await call('GET', '/v1/me/plan', { token: a.token });
check(plan.status === 200, 'plan (RevenueCat state in Postgres)');

// Wardrobe: manual garment, edit, isolation, delete.
const g = await call('POST', '/v1/garments', { token: a.token, body: { name: 'Camiseta smoke', subcategory: 'camiseta', colors: [{ hex: '#ffffff' }] } });
check(g.status === 201, 'create garment', g.text.slice(0, 200));
const updatedHome = await call('GET', '/v1/home', { token: a.token });
check(updatedHome.status === 200 && updatedHome.json?.garmentCount === 1, 'Today reflects the first garment');
const edit = await call('PATCH', `/v1/garments/${g.json.id}`, { token: a.token, body: { name: 'Camiseta smoke editada' } });
check(edit.status === 200 && edit.json.name === 'Camiseta smoke editada', 'edit garment');
const steal = await call('GET', `/v1/garments/${g.json.id}`, { token: b.token });
check(steal.status === 404, "another user cannot read the garment (RLS)");
const stealEdit = await call('PATCH', `/v1/garments/${g.json.id}`, { token: b.token, body: { name: 'hack' } });
check(stealEdit.status === 404 || stealEdit.status === 403, 'another user cannot edit it');
const listB = await call('GET', '/v1/garments', { token: b.token });
check(listB.status === 200 && JSON.stringify(listB.json).indexOf(g.json.id) === -1, "it is not in the other user's list");

// Photo upload to R2, signed URL, isolation of the image.
const form = new FormData();
form.append('kind', 'garment_photo');
form.append('file', new Blob([await testImage()], { type: 'image/jpeg' }), 'photo.jpg');
const up = await call('POST', '/v1/uploads', { token: a.token, form, timeout: 120_000 });
check(up.status === 201, 'upload photo (R2)', up.text.slice(0, 200));

if (FULL) {
  // The studio photo (it starts during recognition) needs the "Imágenes generadas con IA" consent.
  check((await call('PUT', '/v1/me/consents/ai_image_generation', { token: a.token, body: { granted: true } })).status === 200, 'grant AI images consent');
  const job = await call('POST', '/v1/imports/photos', { token: a.token, body: { imageIds: [up.json.imageId], mode: 'single', source: 'gallery' } });
  check(job.status === 202, 'start recognition');
  let j = job.json;
  const deadline = Date.now() + 10 * 60_000;
  while (!['needs_review', 'completed', 'failed'].includes(j.status) && Date.now() < deadline) {
    await sleep(5_000);
    j = (await call('GET', `/v1/imports/${j.id}`, { token: a.token })).json;
  }
  check(j.status === 'needs_review' || j.status === 'completed', `recognition finished: ${j.status}`, j.error ?? '');
  const det = j.detections[0];
  check(!!det, 'a garment was detected');
  if (det.cutout?.url) {
    const img = await fetch(det.cutout.url, { signal: AbortSignal.timeout(30_000) });
    const bytes = await img.arrayBuffer();
    check(img.ok && bytes.byteLength > 0 && (img.headers.get('content-type') ?? '').startsWith('image/'), 'signed image URL serves the image');
    const u = new URL(det.cutout.url);
    u.searchParams.set('u', b.id);
    const denied = await fetch(u, { signal: AbortSignal.timeout(30_000) });
    await denied.body?.cancel();
    check(denied.status === 401, 'the URL with another user id is refused');
    u.searchParams.delete('sig');
    const unsigned = await fetch(u, { signal: AbortSignal.timeout(30_000) });
    await unsigned.body?.cancel();
    check(unsigned.status >= 400, 'unsigned image URL refused');
  }
  // Like the app: when the model is not sure of the type, the user picks it (here: what the model guessed, or a T-shirt).
  const acc = await call('POST', `/v1/imports/${j.id}/detections/${det.id}/accept`, { token: a.token, body: { overrides: { subcategory: det.predicted?.subcategory?.value ?? 'camiseta' } } });
  check(acc.status === 200, 'accept detection → garment', acc.text.slice(0, 200));
  const photo = await call('POST', `/v1/garments/${acc.json.id}/catalog-photo`, { token: a.token, body: { mode: 'generate', force: true } });
  check(photo.status === 202, 'studio photo requested');
  let p = photo.json;
  const until = Date.now() + 10 * 60_000;
  while (!['ready', 'needs_user', 'failed', 'confirmed', 'dismissed'].includes(p?.status) && Date.now() < until) {
    await sleep(5_000);
    p = (await call('GET', `/v1/garments/${acc.json.id}/catalog-photo`, { token: a.token })).json;
  }
  const gen = p?.generation ?? {};
  console.log(`  studio photo: ${p?.status} · ${p?.message ?? ''}`);
  check(['ready', 'needs_user', 'confirmed'].includes(p?.status) && !gen.skipped && !/activa|ningún generador|No se ha podido generar/.test(p?.message ?? ''), `studio photo generation: ${p?.status}`, JSON.stringify(p ?? {}).slice(0, 400));
  const rec = await call('POST', '/v1/outfits/recommendations', { token: a.token, body: { count: 2 } });
  check(rec.status === 200 || rec.status === 400, `outfit recommendations answer (${rec.status})`);
}

const del = await call('DELETE', `/v1/garments/${g.json.id}`, { token: a.token });
check(del.status === 204 || del.status === 200, 'delete garment');

// An account brought over from the Mac: sign in and read its wardrobe and one image from R2.
if (process.env.SMOKE_LOGIN_EMAIL && process.env.SMOKE_LOGIN_PASSWORD) {
  const l = await call('POST', '/v1/auth/login', { body: { email: process.env.SMOKE_LOGIN_EMAIL, password: process.env.SMOKE_LOGIN_PASSWORD } });
  check(l.status === 200, 'migrated account signs in with its old password');
  const list = await call('GET', '/v1/garments?limit=5', { token: l.json.tokens.accessToken });
  const items = list.json?.items ?? list.json ?? [];
  check(list.status === 200 && items.length > 0, `migrated wardrobe readable (${items.length} garments in the first page)`);
  const url = items.find((x) => x.image?.url)?.image?.url;
  if (url) check((await fetch(url)).ok, 'migrated image served from R2');
  await call('POST', '/v1/auth/logout', { body: { refreshToken: l.json.tokens.refreshToken } });
}

for (const u of [a, b]) {
  const r = await call('DELETE', '/v1/me', { token: u.token, body: { password: PASSWORD } });
  check(r.status === 204, `delete account ${u.email.split('-')[1]}`);
  u.deleted = true;
}
const gone = await call('POST', '/v1/auth/login', { body: { email: a.email, password: PASSWORD } });
check(gone.status === 401, 'deleted account cannot sign in');
console.log(`\n${passed} checks passed against ${BASE} in ${secs()}`);
} catch (e) {
  // Never leave test accounts (or their photos in R2) behind.
  for (const u of accounts.filter((x) => !x.deleted)) await call('DELETE', '/v1/me', { token: u.token, body: { password: PASSWORD } }).catch(() => {});
  if (e.message !== 'smoke failed') console.error(e);
  process.exit(1);
}
