/**
 * Catalogue photo pipeline end to end (real API + PostgreSQL with RLS). Only the external services are
 * test doubles (helpers.ts): reverse-image search, packshot generator and the vision service.
 */
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MlxPackshot } from '../../src/modules/catalog-photo/generate.ts';
import { recoverInterruptedJobs } from '../../src/modules/catalog-photo/service.ts';
import { runRetention } from '../../src/modules/maintenance/retention.ts';
import { catalogState, fakeMlxFetch, multipart, registerUser, setupApp, startFixtureStore, testImage, visionState, type TestApp } from './helpers.ts';

let t: TestApp;
let store: Awaited<ReturnType<typeof startFixtureStore>>;
beforeAll(async () => {
  t = await setupApp();
  store = await startFixtureStore();
});
afterAll(async () => {
  await store?.close();
  await t?.close();
});
beforeEach(() => {
  Object.assign(catalogState, { results: [], searches: [], outputs: [], prompts: [], checks: [], failPresentation: 0, failFidelity: 0, presentationCode: undefined, fidelityCode: undefined, ocr: '', generatorAvailable: true, vlm: null, mlxEdit: null, mlxEditPrompts: [], maxAvailable: true, maxOutputs: [], maxPrompts: [], gpuEvents: [], studioMattes: 0, studioMatteDown: false, onCheck: undefined });
});

type Auth = Record<string, string>;
const BLUE = { r: 60, g: 90, b: 140 }; // same colour as the fixture store's product photo
const consent = (auth: Auth, kind: string, granted = true) => t.app.inject({ method: 'PUT', url: `/v1/me/consents/${kind}`, headers: auth, payload: { granted } });
const packshot = (rgb = BLUE) => sharp({ create: { width: 448, height: 560, channels: 3, background: rgb } }).png().toBuffer();

async function importPhoto(auth: Auth, color = BLUE) {
  const up = multipart(await testImage(color), { kind: 'garment_photo' });
  const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...auth, ...up.headers }, payload: up.payload })).json();
  const job = (await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: auth, payload: { imageIds: [img.imageId], mode: 'single', source: 'camera' } })).json();
  await t.queue.drain();
  return (await t.app.inject({ method: 'GET', url: `/v1/imports/${job.id}`, headers: auth })).json() as { id: string; detections: Array<{ id: string; catalogPhoto: { id: string; status: string; official: unknown; generated: unknown; generatedPassed: boolean } | null }> };
}

const getJob = async (auth: Auth, id: string) => (await t.app.inject({ method: 'GET', url: `/v1/catalog-photos/${id}`, headers: auth })).json();

/** The latest express preview stored for the user's import: its size and the opacity of a pixel. */
async function expressPreview(userId: string) {
  const key = await asAdmin(async (c) => (await c.query<{ storage_key: string }>(`select storage_key from garment_images where user_id = $1 and generated_by like '%exprés%' order by created_at desc`, [userId])).rows[0]!.storage_key);
  const { data, info } = await sharp((await t.ctx.storage.get(key))!).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, alpha: (x: number, y: number) => data[(y * info.width + x) * 4 + 3] };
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

describe('catalogue photo: configuration', () => {
  it('reports which providers are configured and the missing credentials (no secrets)', async () => {
    const u = await registerUser(t);
    const s = (await t.app.inject({ method: 'GET', url: '/v1/catalog-photos/status', headers: u.auth })).json();
    expect(s.search).toEqual(
      expect.arrayContaining([
        { id: 'catalog', label: 'Catálogos autorizados', configured: true, missing: [] },
        { id: 'serpapi_lens', label: 'Google Lens (SerpApi)', configured: true, missing: [] },
        { id: 'lykdat', label: 'Lykdat', configured: false, missing: ['LYKDAT_API_KEY'] },
      ]),
    );
    expect(s.generation).toEqual([
      { id: 'fal', label: 'fal.ai', model: 'fake-packshot', configured: true, available: true, missing: [] },
      { id: 'mlx', label: 'MLX (este Mac)', model: 'FLUX.2 klein 4B (MLX)', configured: true, available: false, missing: [] },
    ]);
    expect(s.limits).toMatchObject({ searchesPerDay: 40, generationsPerDay: 20, maxAttempts: 3 });
    // The max-quality photo (Qwen-Image-Edit in ComfyUI) is not one of the usual generators: a mode of its own.
    expect(s.maxQuality).toEqual({ configured: true, available: true, model: 'fake-qwen', minutes: 5 });
    expect(JSON.stringify(s)).not.toMatch(/key=|Bearer/);
  });
});

describe('catalogue photo: official store photo first', () => {
  it('finds the very same product online, verifies it and lets the user use it, keeping their photo', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'visual_search_external');
    await consent(u.auth, 'ai_image_generation');
    catalogState.ocr = 'Marca de Prueba';
    catalogState.results = [
      // The product page (the store's photo has the garment's colour) …
      { provider: 'serpapi_lens', query: 'crop', rank: 1, title: 'Camiseta Marca de Prueba azul', pageUrl: `${store.base}/es/p/gabardina`, imageUrl: `${store.base}/img/producto.jpg`, thumbnailUrl: null, source: 'Tienda', brand: null, price: { cents: 1995, currency: 'EUR' }, exactImage: false },
      // … and a lookalike of another colour, which must not be proposed.
      { provider: 'serpapi_lens', query: 'crop', rank: 2, title: 'Camiseta roja', pageUrl: `${store.base}/es/p/otra`, imageUrl: `${store.base}/img/roja.jpg`, thumbnailUrl: null, source: 'Otra', brand: null, price: null, exactImage: false },
    ];
    const imp = await importPhoto(u.auth);
    const det = imp.detections[0]!;
    expect(det.catalogPhoto).toMatchObject({ status: 'ready', official: { verdict: 'exact' }, generated: null });
    expect(catalogState.searches.sort()).toEqual(['crop', 'full']); // garment crop and whole photo
    const job = await getJob(u.auth, det.catalogPhoto!.id);
    expect(job.official).toMatchObject({ verdict: 'exact', usage: 'link_preview', price: { cents: 1995, currency: 'EUR' } });
    expect(job.official.evidence.join(' ')).toMatch(/marca/i);
    expect(job.recognised.text).toBe('Marca de Prueba');
    expect(job.alternatives).toHaveLength(0);
    expect(job.providers).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'serpapi_lens', status: 'ok' }), expect.objectContaining({ id: 'lykdat', status: 'not_configured' })]));
    expect(catalogState.prompts).toHaveLength(0); // a verified official photo: nothing generated
    // Chosen during the review → applied when the garment is created.
    expect((await t.app.inject({ method: 'POST', url: `/v1/catalog-photos/${job.id}/choose`, headers: u.auth, payload: { choice: 'official' } })).statusCode).toBe(200);
    const accepted = await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${det.id}/accept`, headers: u.auth, payload: {} });
    expect(accepted.statusCode, accepted.body).toBeLessThan(300);
    const garment = accepted.json();
    const detail = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json();
    // Shown by reference from the store (never copied), with its source; the user's cutout is kept.
    expect(detail.image).toMatchObject({ license: 'retailer_link_preview', url: `${store.base}/img/producto.jpg`, attribution: expect.stringMatching(/^Foto oficial de/) });
    expect(detail.images.some((i: { isCutout: boolean; license: string }) => i.isCutout && i.license === 'user_owned')).toBe(true);
    expect(detail.brand).toBe('Marca de Prueba');
    expect((await getJob(u.auth, job.id))).toMatchObject({ status: 'confirmed', choice: 'official', garmentId: garment.id });
  });

  it('never picks a merely similar product: without independent evidence it is only an alternative', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'visual_search_external');
    catalogState.results = [{ provider: 'serpapi_lens', query: 'crop', rank: 1, title: 'Camiseta azul', pageUrl: `${store.base}/es/p/parecida`, imageUrl: `${store.base}/img/producto.jpg`, thumbnailUrl: null, source: 'Tienda', brand: null, price: null, exactImage: false }];
    const imp = await importPhoto(u.auth);
    const job = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(job.official).toBeNull();
    expect(imp.detections[0]!.catalogPhoto!.official).toBeNull(); // the review queue never offers it as «Oficial»
    expect(job.alternatives).toEqual([expect.objectContaining({ verdict: 'possible', doubts: expect.arrayContaining([expect.stringMatching(/Solo hay parecido visual/)]) })]);
    // Without the AI consent nothing is generated; the alternatives are there to review and the user
    // is told how to get a studio photo.
    expect(job.status).toBe('ready');
    expect(job.message).toMatch(/Imágenes generadas con IA/);
    expect(catalogState.prompts).toHaveLength(0);
  });

  it('sends no photo outside without the visual-search consent, and caches what providers answered', async () => {
    const u = await registerUser(t);
    const imp = await importPhoto(u.auth);
    expect(catalogState.searches).toHaveLength(0);
    const job = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(job.providers).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'serpapi_lens', status: 'no_consent' })]));
    await consent(u.auth, 'visual_search_external');
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${imp.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json();
    const again = async () => {
      const r = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'search' } });
      expect(r.statusCode, r.body).toBe(202);
      await t.queue.drain();
      return getJob(u.auth, r.json().id);
    };
    await again();
    expect(catalogState.searches).toHaveLength(2);
    const second = await again();
    expect(catalogState.searches).toHaveLength(2); // same photo: answered from the cache, not paid twice
    expect(second.providers).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'serpapi_lens', status: 'cached' })]));
    // Withdrawing the consent forgets the cached answers.
    await consent(u.auth, 'visual_search_external', false);
    expect(await asAdmin(async (c) => (await c.query('select count(*)::int as n from visual_search_cache where user_id = $1', [u.id])).rows[0].n)).toBe(0);
  });

  it('respects the daily search limit', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'visual_search_external');
    await asAdmin((c) => c.query("insert into external_api_usage (user_id, provider, calls, cost_cents) values ($1, 'serpapi_lens', 40, 100)", [u.id]));
    const imp = await importPhoto(u.auth);
    expect(catalogState.searches).toHaveLength(0);
    const job = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(job.providers).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'serpapi_lens', status: 'limit', message: expect.stringMatching(/límite diario/) })]));
  });
});

describe('catalogue photo: AI packshot when there is no official photo', () => {
  it('keeps the first photo when the checks only find a soft problem, and uses it once the garment is added', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.failPresentation = 1; // sleeves not quite symmetric: recorded, not worth another attempt
    catalogState.outputs = [await packshot(), await packshot()];
    const imp = await importPhoto(u.auth);
    const det = imp.detections[0]!;
    expect(det.catalogPhoto).toMatchObject({ status: 'ready', generatedPassed: true });
    const job = await getJob(u.auth, det.catalogPhoto!.id);
    expect(job.attempts).toHaveLength(1);
    expect(job.attempts[0].check).toMatchObject({ passed: false, presentationPassed: false });
    expect(catalogState.prompts).toHaveLength(1);
    // Studio photo first (CATALOG_STUDIO_PROMPT=studio): the garment named, specialised for the
    // category, on light grey to be cut out afterwards.
    expect(catalogState.prompts[0]).toMatch(/^Professional e-commerce studio product photo of the exact /);
    expect(catalogState.prompts[0]).toMatch(/both sleeves unfolded and laid out symmetrically/);
    expect(catalogState.prompts[0]).toMatch(/very light grey \(almost white\) studio background/);
    expect(job.generated).toMatchObject({ generatedBy: 'fake-packshot', isCutout: true });
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${det.id}/accept`, headers: u.auth, payload: {} })).json();
    // The kept studio photo becomes the garment's photo with no extra tap.
    expect(await getJob(u.auth, job.id)).toMatchObject({ choice: 'generated', status: 'confirmed' });
    let detail = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json();
    expect(detail.image).toMatchObject({ id: job.generated.id, generatedBy: 'fake-packshot' });
    // The user can go back to their own photo.
    expect((await t.app.inject({ method: 'POST', url: `/v1/catalog-photos/${job.id}/choose`, headers: u.auth, payload: { choice: 'original' } })).json()).toMatchObject({ choice: 'original' });
    detail = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json();
    expect(detail.image.generatedBy).toBeUndefined();
    expect(detail.images.some((i: { isCutout: boolean; generatedBy?: string }) => i.isCutout && !i.generatedBy)).toBe(true); // original kept
    // Cost and usage are recorded per provider.
    const usage = await asAdmin(async (c) => (await c.query("select calls, cost_cents::float as cost from external_api_usage where user_id = $1 and provider = 'fal'", [u.id])).rows[0]);
    expect(usage).toEqual({ calls: 1, cost: 3.5 });
  });

  it('retries a serious failure with corrections until it passes', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.presentationCode = 'background'; // not a studio background: worth another attempt
    catalogState.failPresentation = 1;
    catalogState.outputs = [await packshot(), await packshot()];
    const imp = await importPhoto(u.auth);
    const job = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(job.attempts).toHaveLength(2);
    expect(job.attempts[0].check).toMatchObject({ passed: false, presentationPassed: false });
    expect(job.attempts[1].check).toMatchObject({ passed: true, similarity: 0.95 });
    expect(catalogState.prompts[0]).not.toMatch(/previous attempt|plain light grey studio background only/);
    expect(catalogState.prompts[1]).toMatch(/plain light grey studio background only/);
    expect(job.status).toBe('ready');
  });

  it('asks the user when every attempt draws another kind of item, and only uses it if they accept the warning', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.fidelityCode = 'type';
    catalogState.failFidelity = 3;
    catalogState.outputs = [await packshot({ r: 200, g: 30, b: 30 }), await packshot({ r: 200, g: 30, b: 30 }), await packshot({ r: 200, g: 30, b: 30 })];
    const imp = await importPhoto(u.auth);
    const det = imp.detections[0]!;
    const job = await getJob(u.auth, det.catalogPhoto!.id);
    expect(job.status).toBe('needs_user');
    expect(job.attempts).toHaveLength(3);
    expect(job.message).toMatch(/Tras 3 intentos.*otro tipo de prenda.*hacer otra foto/);
    expect(catalogState.prompts[2]).toMatch(/same type of garment/);
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${det.id}/accept`, headers: u.auth, payload: {} })).json();
    const refused = await t.app.inject({ method: 'POST', url: `/v1/catalog-photos/${job.id}/choose`, headers: u.auth, payload: { choice: 'generated' } });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.message).toMatch(/no ha superado/);
    expect((await t.app.inject({ method: 'POST', url: `/v1/catalog-photos/${job.id}/choose`, headers: u.auth, payload: { choice: 'generated', acceptWarnings: true } })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json().image.generatedBy).toBe('fake-packshot');
  });

  it('regenerates on request and reports a generator that is down', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.generatorAvailable = false;
    const imp = await importPhoto(u.auth);
    const job = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(job).toMatchObject({ status: 'needs_user', message: expect.stringMatching(/No hay ningún generador/) });
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${imp.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json();
    catalogState.generatorAvailable = true;
    catalogState.outputs = [await packshot(), await packshot()];
    const r = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'generate' } });
    expect(r.statusCode).toBe(202);
    // A double tap returns the same job and does not queue (nor pay) it twice.
    const twice = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'generate' } });
    expect(twice.json().id).toBe(r.json().id);
    await t.queue.drain();
    expect(catalogState.prompts).toHaveLength(1);
    const latest = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth })).json();
    expect(latest).toMatchObject({ id: r.json().id, status: 'ready', garmentId: garment.id, generated: { generatedBy: 'fake-packshot' } });
    // Searching again keeps the packshot already made (only that step is redone).
    const s2 = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'search' } });
    await t.queue.drain();
    expect(await getJob(u.auth, s2.json().id)).toMatchObject({ status: 'ready', generated: { id: latest.generated.id } });
  });

  it('a photo regenerated from the garment is described in full first, not drawn from its name alone', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${imp.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json();
    await t.queue.drain();
    // Named "blue and white high top sneakers" alone, klein drew navy canvas boots for white leather sneakers.
    catalogState.vlm = {
      garments: [{ box: [0.1, 0.1, 0.9, 0.9], name: 'Light Blue and White High-Top Sneakers', name_es: 'Zapatillas altas azul claro y blancas', description: 'A pair of high-top sneakers with a white leather toe box, light blue suede overlays and black laces.', category: 'footwear', visible: 'whole' }],
      identify: { name: 'Light Blue and White High-Top Sneakers', category: 'footwear' },
    };
    catalogState.prompts = [];
    catalogState.outputs = [await packshot()];
    const r = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'generate' } });
    await t.queue.drain();
    expect(catalogState.prompts[0]).toMatch(/exact light blue and white high-top sneakers from the reference photo: A pair of high-top sneakers with a white leather toe box, light blue suede overlays and black laces\./);
    // Seen from above: the pair side by side, never overlapping.
    expect(catalogState.prompts[0]).toMatch(/the pair placed side by side on their soles/);
    expect((await getJob(u.auth, r.json().id)).status).not.toBe('failed');
  });

  it('stops working on a rejected detection and purges what was never used', async () => {
    const u = await registerUser(t);
    const imp = await importPhoto(u.auth);
    const det = imp.detections[0]!;
    expect((await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${det.id}/reject`, headers: u.auth })).statusCode).toBeLessThan(300);
    expect((await getJob(u.auth, det.catalogPhoto!.id)).status).toBe('dismissed');
    await asAdmin((c) => c.query("update catalog_photo_jobs set finished_at = now() - interval '31 days' where id = $1", [det.catalogPhoto!.id]));
    await asAdmin(async (c) => {
      const report = await runRetention(c, t.ctx.storage);
      expect(report.catalog_photo_jobs).toBeGreaterThanOrEqual(1);
    });
    expect((await t.app.inject({ method: 'GET', url: `/v1/catalog-photos/${det.catalogPhoto!.id}`, headers: u.auth })).statusCode).toBe(404);
  });

  it('keeps every user’s catalogue photos private', async () => {
    const a = await registerUser(t);
    const b = await registerUser(t);
    const imp = await importPhoto(a.auth);
    const id = imp.detections[0]!.catalogPhoto!.id;
    expect((await t.app.inject({ method: 'GET', url: `/v1/catalog-photos/${id}`, headers: b.auth })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: `/v1/catalog-photos/${id}/choose`, headers: b.auth, payload: { choice: 'original' } })).statusCode).toBe(404);
  });
});

describe('catalogue photo: garments found by the vision-language model (as Alta does)', () => {
  it('imports each garment of the photo as one item with its shop name, and rebuilds a partly visible one whole', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = {
      garments: [
        { box: [0.03, 0, 0.9, 1], name: 'Red Hooded Sweatshirt', name_es: 'Sudadera con capucha roja', description: 'red cotton pullover hoodie with a dark grey lined hood, drawstrings and a kangaroo pocket', category: 'top', visible: 'partial' },
        { box: [0.38, 0.63, 0.78, 1], name: 'Plaid Mini Skirt', name_es: 'Falda mini de cuadros', description: 'navy and red tartan pleated mini skirt', category: 'bottom', visible: 'whole' },
      ],
      identify: { name: 'Red Hoodie', category: 'top' },
    };
    catalogState.outputs = [await packshot(), await packshot()];
    const up = multipart(await testImage(BLUE), { kind: 'garment_photo' });
    const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...up.headers }, payload: up.payload })).json();
    const job = (await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: u.auth, payload: { imageIds: [img.imageId], mode: 'multi', source: 'camera' } })).json();
    await t.queue.drain();
    const imp = (await t.app.inject({ method: 'GET', url: `/v1/imports/${job.id}`, headers: u.auth })).json();
    expect(imp.detections).toHaveLength(2);
    const [hoodie, skirt] = imp.detections;
    expect(hoodie.predicted).toMatchObject({ subcategory: { value: 'sudadera' }, vlm: { nameEs: 'Sudadera con capucha roja', visible: 'partial' } });
    // The classifier said "camiseta"; the model's name gives the type.
    expect(skirt.predicted).toMatchObject({ category: { value: 'bottom' }, subcategory: { value: 'falda' }, vlm: { name: 'Plaid Mini Skirt' } });
    expect(skirt.bbox).toEqual([0.38, 0.63, 0.78, 1]);
    // The studio photo is made from the description of the complete garment, completing what is hidden.
    const prompt = catalogState.prompts.find((p) => p.includes('red hooded sweatshirt'))!;
    expect(prompt).toMatch(/: red cotton pullover hoodie with a dark grey lined hood, drawstrings and a kangaroo pocket\./);
    expect(prompt).toMatch(/show the COMPLETE item/);
    const cp = await getJob(u.auth, hoodie.catalogPhoto.id);
    expect(cp.status).toBe('ready');
    expect(cp.message).toMatch(/la hemos completado/);
    // Accepting keeps the model's name.
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${skirt.id}/accept`, headers: u.auth, payload: {} })).json();
    expect((await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json()).toMatchObject({ name: 'Falda mini de cuadros', subcategory: 'falda' });
  });
  it('a studio photo that shows another kind of item is retried with a correction naming the garment', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = {
      garments: [{ box: [0.1, 0.1, 0.9, 0.9], name: 'Black Pointed Toe Heels', name_es: 'Salones negros', description: 'black leather pointed-toe stiletto pumps', category: 'footwear', visible: 'whole' }],
      identify: { name: 'Brown Leather Loafers', category: 'footwear' },
    };
    catalogState.outputs = [await packshot(), await packshot(), await packshot()];
    const imp = await importPhoto(u.auth);
    const cp = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(cp.attempts).toHaveLength(3);
    expect(cp.attempts[0].check).toMatchObject({ passed: false, fidelityPassed: false, reasons: expect.arrayContaining(['Muestra otra prenda (Brown Leather Loafers).']) });
    expect(catalogState.prompts[1]).toMatch(/drew a different kind of item\. It must be exactly this black pointed toe heels/);
    expect(cp.status).toBe('needs_user');
    expect(cp.message).toMatch(/Muestra otra prenda \(Brown Leather Loafers\)/);
  });
});

describe('catalogue photo: express studio photo at import (2026-11-29)', () => {
  // A studio photo as klein makes it, of an oval garment (the corners of its box are background).
  const ovalStudioPhoto = () =>
    sharp({ create: { width: 576, height: 720, channels: 3, background: '#e9e9e9' } })
      .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="448" height="560"><ellipse cx="224" cy="280" rx="224" ry="280" fill="rgb(60,90,140)"/></svg>'), left: 64, top: 80 }])
      .png()
      .toBuffer();

  it('overlaps OCR and the full description once with no official candidate and keeps the recognised text', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.ocr = 'REAL PRINT';
    catalogState.mlxEdit = await ovalStudioPhoto();
    catalogState.outputs = [await packshot()];
    const mlx = t.ctx.catalogPhoto.generators.find((g): g is MlxPackshot => g instanceof MlxPackshot)!;
    const describe = vi.spyOn(mlx, 'garments');
    const read = vi.spyOn(t.ctx.vision, 'ocr');
    try {
      const imp = await importPhoto(u.auth);
      const job = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
      expect(describe).toHaveBeenCalledTimes(1);
      expect(describe.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[0]!);
      expect(job.recognised.text).toContain('REAL PRINT');
      expect(catalogState.prompts[0]).toContain('REAL PRINT');
    } finally {
      describe.mockRestore();
      read.mockRestore();
    }
  });

  describe('from the moment the photo is picked', () => {
    /** An import whose cutting out is held until `cut()`: what the app sees meanwhile. */
    async function importing() {
      const u = await registerUser(t);
      await consent(u.auth, 'ai_image_generation');
      catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
      catalogState.mlxEdit = await ovalStudioPhoto();
      catalogState.outputs = [await packshot()];
      const real = t.ctx.vision.analyze.bind(t.ctx.vision);
      let cut!: () => void;
      const held = new Promise<void>((r) => (cut = r));
      const spy = vi.spyOn(t.ctx.vision, 'analyze').mockImplementation(async (...a) => (await held, real(...a)));
      const up = multipart(await testImage(BLUE), { kind: 'garment_photo' });
      const { imageId } = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...up.headers }, payload: up.payload })).json();
      const { id } = (await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: u.auth, payload: { imageIds: [imageId], mode: 'single', source: 'gallery' } })).json();
      const read = async () => (await t.app.inject({ method: 'GET', url: `/v1/imports/${id}`, headers: u.auth })).json();
      const stored = () => asAdmin(async (c) => (await c.query('select storage_key from garment_images where user_id = $1', [u.id])).rows.map((r) => r.storage_key as string));
      await vi.waitFor(async () => expect((await read()).preview).toBeTruthy(), { timeout: 5000 });
      return { u, id, read, stored, spy, cut: async () => (cut(), await t.queue.drain()) };
    }

    it('shows the first studio photo before the garment has been cut out', async () => {
      const i = await importing();
      try {
        expect(await i.read()).toMatchObject({ status: 'processing', detections: [], preview: { name: 'Blue Cotton T-Shirt', image: { url: expect.any(String), isCutout: false } } });
        await i.cut();
        // From then on, the garment carries it.
        const done = await i.read();
        expect(done).toMatchObject({ status: 'needs_review', preview: null });
        expect(done.detections).toHaveLength(1);
      } finally {
        await i.cut();
        i.spy.mockRestore();
      }
    });

    it('a photo taken back leaves nothing: no garment, no image, no file', async () => {
      const i = await importing();
      try {
        const files = await i.stored();
        expect(files.length).toBeGreaterThanOrEqual(2); // the photo and its first studio photo
        const other = await registerUser(t);
        expect((await t.app.inject({ method: 'DELETE', url: `/v1/imports/${i.id}`, headers: other.auth })).statusCode).toBe(404);
        expect((await t.app.inject({ method: 'DELETE', url: `/v1/imports/${i.id}`, headers: i.u.auth })).statusCode).toBe(204);
        await i.cut();
        expect(await i.read()).toMatchObject({ status: 'cancelled', detections: [], preview: null, error: null });
        expect(await i.stored()).toEqual([]);
        for (const f of files) expect(await t.ctx.storage.get(f)).toBeNull();
        expect((await t.app.inject({ method: 'DELETE', url: `/v1/imports/${i.id}`, headers: i.u.auth })).statusCode).toBe(204); // twice is fine
      } finally {
        await i.cut();
        i.spy.mockRestore();
      }
    });

    it('a photo already added is not taken back with its garment', async () => {
      const i = await importing();
      await i.cut();
      i.spy.mockRestore();
      await t.app.inject({ method: 'POST', url: `/v1/imports/${i.id}/accept-all`, headers: i.u.auth });
      expect((await t.app.inject({ method: 'DELETE', url: `/v1/imports/${i.id}`, headers: i.u.auth })).statusCode).toBe(400);
      expect((await i.stored()).length).toBeGreaterThan(0);
    });
  });

  it('shows an express preview within seconds, then makes the final photo at full quality and uses it with no extra tap', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    // A studio photo as klein makes it: the garment on a plain light grey background.
    catalogState.mlxEdit = await ovalStudioPhoto();
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const det = imp.detections[0] as unknown as { id: string; predicted: { vlm?: { name: string } }; catalogPhoto: { id: string } };
    // The quick look named the detection, and the express preview was drawn for that name.
    expect(det.predicted.vlm?.name).toBe('Blue Cotton T-Shirt');
    expect(catalogState.mlxEditPrompts).toHaveLength(1);
    // Without its colour: the photo says it better than a quick look at it.
    expect(catalogState.mlxEditPrompts![0]).toMatch(/exact cotton t-shirt from the reference photo/);
    const cp = await getJob(u.auth, det.catalogPhoto.id);
    // The preview is never the final photo: the final one was generated, checked and passed.
    expect(catalogState.prompts).toHaveLength(1);
    expect(cp.attempts).toHaveLength(1);
    expect(cp.attempts[0].model).not.toMatch(/exprés/);
    expect(cp).toMatchObject({ status: 'ready', preview: null });
    expect(cp.generated.generatedBy).toBe('fake-packshot');
    // The preview was shown cut out of its grey by the vision service's studio matte: the corners of the
    // oval garment's box are transparent.
    expect(catalogState.studioMattes).toBe(1);
    const preview = await expressPreview(u.id);
    expect(preview.alpha(8, 8)).toBe(0);
    expect(preview.alpha(preview.width >> 1, preview.height >> 1)).toBe(255);
    // Adding the garment uses the checked final photo at once (the user's own photo is kept).
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${det.id}/accept`, headers: u.auth, payload: {} })).json();
    const g = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json();
    expect(g.image.id).toBe(cp.generated.id);
    expect(g.studio ?? null).toBeNull();
    expect((await getJob(u.auth, det.catalogPhoto.id)).choice).toBe('generated');
  });

  it('shows the final photo as soon as it is drawn, as a preview while it is checked (2026-12-09)', async () => {
    // The check takes ~25 s on the cloud's CPU: the user should not wait for it to see the photo.
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.mlxEdit = await ovalStudioPhoto();
    catalogState.outputs = [await packshot()];
    const seen: Array<{ status: string; previewBy: string | null }> = [];
    catalogState.onCheck = async (kind) => {
      if (kind !== 'studio') return;
      const row = await asAdmin(async (c) => (await c.query<{ status: string; preview: string | null }>(`select status, generation->'preview'->>'imageId' as preview from catalog_photo_jobs where user_id = $1`, [u.id])).rows[0]!);
      const by = row.preview ? await asAdmin(async (c) => (await c.query<{ generated_by: string }>(`select generated_by from garment_images where id = $1`, [row.preview])).rows[0]?.generated_by ?? null) : null;
      seen.push({ status: row.status, previewBy: by });
    };
    const imp = await importPhoto(u.auth);
    // While the final photo was checked, the job showed that photo (not the express one), still as a preview.
    expect(seen).toEqual([{ status: 'generating', previewBy: 'fake-packshot' }]);
    // Once it passed, everything ends as before: the checked photo, no preview left.
    const cp = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(cp).toMatchObject({ status: 'ready', preview: null });
    expect(cp.generated.generatedBy).toBe('fake-packshot');
  });

  it('shows the preview uncut, on its grey, when the vision service cannot cut it out', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.mlxEdit = await ovalStudioPhoto();
    catalogState.outputs = [await packshot()];
    catalogState.studioMatteDown = true;
    await importPhoto(u.auth);
    expect(catalogState.studioMattes).toBe(1);
    const preview = await expressPreview(u.id);
    expect(preview.alpha(8, 8)).toBe(255); // the studio grey beside the oval
    expect(preview.width / preview.height).toBeCloseTo(4 / 5, 2); // whole, so that it fills its tile
    expect(preview.alpha(preview.width >> 1, preview.height >> 1)).toBe(255);
  });

  it('shows the express photo before it is cut out, and its cutout takes its place in the garment (2026-12-22)', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = { garments: [], identify: { name: 'Dark Green and Red Novelty Socks', category: 'footwear' } };
    catalogState.mlxEdit = await ovalStudioPhoto();
    catalogState.outputs = [await packshot()];
    visionState.subcategory = null; // the classifier has no socks
    // The cutout waits until the garment is in the wardrobe; the final photo, until the cutout is seen.
    let cutNow = () => {};
    let drawNow = () => {};
    const cutGate = new Promise<void>((r) => (cutNow = r));
    const drawGate = new Promise<void>((r) => (drawNow = r));
    const matte = t.ctx.vision.matte.bind(t.ctx.vision);
    const slowMatte = vi.spyOn(t.ctx.vision, 'matte').mockImplementation(async (...a) => (await cutGate, matte(...a)));
    const mlx = t.ctx.catalogPhoto.generators.find((g): g is MlxPackshot => g instanceof MlxPackshot)!;
    const garments = mlx.garments.bind(mlx);
    const slowDescribe = vi.spyOn(mlx, 'garments').mockImplementation(async (...a) => (await drawGate, garments(...a)));
    try {
      const up = multipart(await testImage(BLUE), { kind: 'garment_photo' });
      const img = (await t.app.inject({ method: 'POST', url: '/v1/uploads', headers: { ...u.auth, ...up.headers }, payload: up.payload })).json();
      const job = (await t.app.inject({ method: 'POST', url: '/v1/imports/photos', headers: u.auth, payload: { imageIds: [img.imageId], mode: 'single', source: 'camera' } })).json();
      const drained = t.queue.drain();
      await vi.waitFor(async () => expect((await t.app.inject({ method: 'GET', url: `/v1/imports/${job.id}`, headers: u.auth })).json().status).toBe('needs_review'), 10_000);
      // Socks named «footwear» used to stay pending («Revisa esta foto en Importaciones»).
      const added = (await t.app.inject({ method: 'POST', url: `/v1/imports/${job.id}/accept-all`, headers: u.auth })).json();
      expect(added.accepted).toBe(1);
      const shown = async () => (await t.app.inject({ method: 'GET', url: `/v1/garments/${added.garmentIds[0]}`, headers: u.auth })).json();
      const first = await shown();
      expect(first).toMatchObject({ subcategory: 'calcetines', category: 'accessory' });
      expect(first.image.generatedBy).toMatch(/exprés/);
      expect(first.image.isCutout).toBe(false); // on its grey, it fills the tile
      expect((await expressPreview(u.id)).alpha(8, 8)).toBe(255);
      cutNow();
      await vi.waitFor(async () => expect((await shown()).image.id).not.toBe(first.image.id), 10_000);
      expect((await shown()).image.generatedBy).toMatch(/exprés/);
      expect((await expressPreview(u.id)).alpha(8, 8)).toBe(0);
      drawNow();
      await drained;
      expect((await shown()).image.generatedBy).toBe('fake-packshot');
    } finally {
      cutNow();
      drawNow();
      slowMatte.mockRestore();
      slowDescribe.mockRestore();
      visionState.subcategory = 'camiseta';
    }
  });

  it('the garment keeps its express studio photo, cut out, when the final one cannot be made', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.mlxEdit = await ovalStudioPhoto();
    catalogState.outputs = []; // the generator has nothing to give
    const imp = await importPhoto(u.auth);
    expect(await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id)).toMatchObject({ status: expect.stringMatching(/failed|needs_user/), generated: null });
    const { garmentIds } = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/accept-all`, headers: u.auth })).json();
    const g = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garmentIds[0]}`, headers: u.auth })).json();
    expect(g.image.generatedBy).toMatch(/exprés/);
  });

  it('the same photo again gives its studio photo to a garment that has none, and only then', async () => {
    const u = await registerUser(t);
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.mlxEdit = await ovalStudioPhoto();
    catalogState.outputs = [await packshot(), await packshot()];
    const add = async () => {
      const imp = await importPhoto(u.auth);
      const { garmentIds } = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/accept-all`, headers: u.auth })).json();
      return (await t.app.inject({ method: 'GET', url: `/v1/garments/${garmentIds[0]}`, headers: u.auth })).json();
    };
    const plain = await add();
    expect(plain.image.generatedBy ?? null).toBeNull();
    await consent(u.auth, 'ai_image_generation');
    const studio = await add();
    expect(studio.id).toBe(plain.id);
    expect(studio.image.generatedBy).toBe('fake-packshot');
    expect(await add()).toMatchObject({ id: plain.id, image: { id: studio.image.id } });
  });

  it('without the AI-images consent nothing is generated at import', async () => {
    const u = await registerUser(t);
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.mlxEdit = await packshot();
    await importPhoto(u.auth);
    expect(catalogState.mlxEditPrompts).toHaveLength(0);
  });
});

describe('catalogue photo: one garment per photo, the same one for the crop, the name and the studio photo (2026-12-09)', () => {
  // A woman in a beanie and a trench coat: the quick look names the coat (and the preview draws it), the
  // vision service cut out the beanie.
  const beanie = { box: [0.3, 0.0, 0.7, 0.2], name: 'Black Knit Beanie', name_es: 'Gorro de punto negro', category: 'accessory', description: 'A black knit beanie.' };
  const coat = { box: [0.0, 0.25, 0.9, 1.0], name: 'Beige Trench Coat', name_es: 'Gabardina beige', category: 'outerwear', description: 'A beige double-breasted trench coat.' };
  const detection = async (auth: Auth, importId: string) =>
    (await t.app.inject({ method: 'GET', url: `/v1/imports/${importId}`, headers: auth })).json().detections[0] as { id: string; bbox: number[]; predicted: { vlm?: { name: string } } };
  const previewOf = (detectionId: string) => asAdmin(async (c) => (await c.query<{ p: unknown }>(`select generation->'preview' as p from catalog_photo_jobs where detection_id = $1`, [detectionId])).rows[0]?.p ?? null);
  beforeEach(() => Object.assign(visionState, { subcategory: 'gorro', category: 'accessory', analyses: [] }));
  afterEach(() => Object.assign(visionState, { subcategory: 'camiseta', category: undefined, analyses: undefined }));

  it('cuts out the garment the quick look named when the vision service cut out another one', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.vlm = { garments: [beanie, coat], identify: { name: coat.name, category: coat.category } };
    catalogState.mlxEdit = await packshot();
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const det = await detection(u.auth, imp.id);
    // Cut again from the coat's box: crop, name and preview are the coat.
    expect(visionState.analyses).toEqual([{ mode: 'single' }, { mode: 'multi', boxes: 1 }]);
    expect(det.bbox).toEqual(coat.box);
    expect(det.predicted.vlm?.name).toBe(coat.name);
    expect(catalogState.mlxEditPrompts![0]).toMatch(/exact trench coat/);
    expect(await previewOf(det.id)).toMatchObject({ name: coat.name });
  });

  it('drops the preview and the quick name when the model cannot box the named garment', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    const wholeBeanie = { ...beanie, box: [0.1, 0.1, 0.9, 0.9] };
    catalogState.vlm = { garments: [wholeBeanie], identify: { name: coat.name, category: coat.category } };
    catalogState.mlxEdit = await packshot();
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const det = await detection(u.auth, imp.id);
    // The beanie's crop keeps the beanie's name, and the coat's preview is not its studio photo.
    expect(visionState.analyses).toEqual([{ mode: 'single' }]);
    expect(det.predicted.vlm?.name).toBe(beanie.name);
    // Since 3349d5c the final generation can already have published its own preview.
    // The discarded express preview (the coat) must never be attached to the beanie.
    const preview = await previewOf(det.id);
    if (preview !== null) expect(preview).toMatchObject({ name: beanie.name, model: 'fake-packshot' });
    expect(catalogState.mlxEditPrompts![0]).toMatch(/exact trench coat/);
  });

  it('keeps the vision service’s cut-out when it is the kind of garment the quick look named', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    Object.assign(visionState, { subcategory: 'cardigan', category: 'top' });
    catalogState.vlm = { garments: [], identify: { name: 'Camel Cardigan', category: 'outerwear' } };
    catalogState.mlxEdit = await packshot();
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const det = await detection(u.auth, imp.id);
    expect(visionState.analyses).toEqual([{ mode: 'single' }]);
    expect(det.predicted.vlm?.name).toBe('Camel Cardigan');
    expect(await previewOf(det.id)).toMatchObject({ name: 'Camel Cardigan' });
  });
});

describe('catalogue photo: max quality (Qwen-Image-Edit-2511, 2026-12)', () => {
  const studioPhoto = async () =>
    sharp({ create: { width: 576, height: 720, channels: 3, background: '#e9e9e9' } })
      .composite([{ input: await packshot(), left: 64, top: 80 }])
      .png()
      .toBuffer();
  const setQuality = (auth: Auth, studioPhotoQuality: string) => t.app.inject({ method: 'PUT', url: '/v1/me/preferences', headers: auth, payload: { studioPhotoQuality } });

  it('is a preference of each user, standard unless they choose it', async () => {
    const u = await registerUser(t);
    expect((await t.app.inject({ method: 'GET', url: '/v1/me/preferences', headers: u.auth })).json().studioPhotoQuality).toBe('standard');
    expect((await setQuality(u.auth, 'max')).json().studioPhotoQuality).toBe('max');
    expect((await setQuality(u.auth, 'ultra')).statusCode).toBe(400);
    const other = await registerUser(t);
    expect((await t.app.inject({ method: 'GET', url: '/v1/me/preferences', headers: other.auth })).json().studioPhotoQuality).toBe('standard');
  });

  it('chosen, the final photo of an import is made by Qwen-Image-Edit with klein’s prompt, the GPU changes hands both ways, and it is used with no extra tap', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    await setQuality(u.auth, 'max');
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.mlxEdit = await studioPhoto(); // the express preview (klein, seconds) is still shown first
    catalogState.maxOutputs = [await packshot()];
    const enqueued = vi.spyOn(t.queue, 'enqueueCatalogPhoto');
    const imp = await importPhoto(u.auth);
    const det = imp.detections[0]!;
    const cp = await getJob(u.auth, det.catalogPhoto!.id);
    // In the max-quality lane of the queue, not in the standard photos' slots.
    expect(enqueued).toHaveBeenCalledWith({ catalogPhotoId: det.catalogPhoto!.id, userId: u.id, quality: 'max' });
    enqueued.mockRestore();
    expect(catalogState.mlxEditPrompts).toHaveLength(1);
    expect(catalogState.prompts).toHaveLength(0); // the usual generator was not needed
    expect(catalogState.maxPrompts).toHaveLength(1);
    expect(catalogState.maxPrompts![0]).toMatch(/exact blue cotton t-shirt from the reference photo/);
    expect(cp).toMatchObject({ status: 'ready', quality: 'max', generatedQuality: 'max', generated: { generatedBy: 'fake-qwen' } });
    expect(cp.attempts).toEqual([expect.objectContaining({ provider: 'comfy', model: 'fake-qwen', error: null })]);
    // MLX freed its models before Qwen ran, and ComfyUI freed its own before the MLX server named the photo.
    const ev = catalogState.gpuEvents!;
    const run = ev.indexOf('comfy run');
    expect(ev.lastIndexOf('release mlx', run)).toBeGreaterThan(-1);
    expect(ev.slice(ev.lastIndexOf('release mlx', run) + 1, run).filter((e) => e.startsWith('mlx '))).toEqual([]);
    expect(ev.indexOf('release comfy', run)).toBeGreaterThan(run);
    expect(ev.slice(run + 1, ev.indexOf('release comfy', run)).filter((e) => e.startsWith('mlx '))).toEqual([]);
    expect(ev.slice(ev.indexOf('release comfy', run))).toContain('mlx /v1/identify');
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${det.id}/accept`, headers: u.auth, payload: {} })).json();
    const g = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json();
    expect(g.image.id).toBe(cp.generated.id);
  });

  it('when Qwen-Image-Edit fails, the photo is made by the usual generator instead (never left without one)', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    await setQuality(u.auth, 'max');
    catalogState.maxOutputs = []; // it fails
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const cp = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(cp).toMatchObject({ status: 'ready', quality: 'max', generatedQuality: 'standard', generated: { generatedBy: 'fake-packshot' } });
    expect(cp.attempts.map((a: { provider: string; error: string | null }) => [a.provider, !!a.error])).toEqual([
      ['comfy', true],
      ['fal', false],
    ]);
    expect(cp.attempts[0].error).toMatch(/máxima calidad/);
  });

  it('makes only the first attempt with Qwen: a Qwen photo that fails a serious check is made again by the standard generator', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    await setQuality(u.auth, 'max');
    catalogState.fidelityCode = 'type';
    catalogState.failFidelity = 1;
    catalogState.maxOutputs = [await packshot(), await packshot()];
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const cp = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(cp.attempts.map((a: { provider: string }) => a.provider)).toEqual(['comfy', 'fal']);
    expect(catalogState.maxPrompts).toHaveLength(1);
    expect(cp).toMatchObject({ status: 'ready', quality: 'max', generatedQuality: 'standard', generated: { generatedBy: 'fake-packshot' } });
  });

  it('Qwen gets the very prompt klein would get, close-up sentence included (as measured against ALTA)', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    await setQuality(u.auth, 'max');
    catalogState.vlm = { garments: [], identify: { name: 'Blue Cotton T-Shirt', category: 'top' } };
    catalogState.maxOutputs = [await packshot()];
    // An MLX server that answers and sends klein a close-up of the garment (production settings).
    const healthy = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith('/health') ? Response.json({ ok: true }) : fakeMlxFetch(input, init)) as typeof fetch;
    const klein = new MlxPackshot({ url: 'http://mlx.test', timeoutMs: 5000, fetcher: healthy, studio: { width: 832, height: 1040, steps: 3, referenceMp: 1, detailMp: 1 } });
    const saved = t.ctx.catalogPhoto.generators;
    t.ctx.catalogPhoto.generators = [...saved.filter((g) => !(g instanceof MlxPackshot)), klein];
    try {
      const imp = await importPhoto(u.auth);
      const cp = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
      expect(cp).toMatchObject({ status: 'ready', generatedQuality: 'max' });
    } finally {
      t.ctx.catalogPhoto.generators = saved;
    }
    expect(catalogState.maxPrompts).toHaveLength(1);
    expect(catalogState.maxPrompts![0]).toMatch(/reference photos: the same hue/);
    expect(catalogState.maxPrompts![0]).toMatch(/The second reference image is a close-up of the same item/);
  });

  it('when it does not answer, standard photos are made as usual', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    await setQuality(u.auth, 'max');
    catalogState.maxAvailable = false;
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const cp = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(cp).toMatchObject({ status: 'ready', quality: 'max', generatedQuality: 'standard' });
    expect(catalogState.maxPrompts).toHaveLength(0);
    expect(catalogState.gpuEvents).not.toContain('release mlx');
  });

  it('a search alone («Buscar de nuevo») makes no photo: not a max-quality job, nor waiting in their lane', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    expect(await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id)).toMatchObject({ quality: 'standard', generatedQuality: 'standard' });
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${imp.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json();
    await setQuality(u.auth, 'max');
    const enqueued = vi.spyOn(t.queue, 'enqueueCatalogPhoto');
    const r = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'search' } });
    expect(r.statusCode, r.body).toBe(202);
    expect(enqueued).toHaveBeenCalledWith(expect.objectContaining({ catalogPhotoId: r.json().id, quality: 'standard' }));
    enqueued.mockRestore();
    await t.queue.drain();
    // It keeps the photo made before, and does not say that max quality failed.
    expect(await getJob(u.auth, r.json().id)).toMatchObject({ quality: 'standard', generatedQuality: 'standard' });
    expect(catalogState.maxPrompts ?? []).toHaveLength(0);
  });

  it('one garment at a time on request: made again in max quality, compared and chosen by the user', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const first = await getJob(u.auth, imp.detections[0]!.catalogPhoto!.id);
    expect(first).toMatchObject({ quality: 'standard', generatedQuality: 'standard' });
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${imp.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json();
    catalogState.maxOutputs = [await packshot()];
    const enqueued = vi.spyOn(t.queue, 'enqueueCatalogPhoto');
    const r = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'generate', quality: 'max' } });
    expect(r.statusCode).toBe(202);
    expect(r.json().quality).toBe('max');
    expect(enqueued).toHaveBeenCalledWith(expect.objectContaining({ catalogPhotoId: r.json().id, quality: 'max' }));
    enqueued.mockRestore();
    await t.queue.drain();
    const again = await getJob(u.auth, r.json().id);
    expect(again).toMatchObject({ status: 'ready', quality: 'max', generatedQuality: 'max', choice: null });
    // Made again on request: the garment keeps its photo until the user picks the new one.
    const g = (await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json();
    expect(g.image.id).toBe(first.generated.id);
    const chosen = (await t.app.inject({ method: 'POST', url: `/v1/catalog-photos/${again.id}/choose`, headers: u.auth, payload: { choice: 'generated' } })).json();
    expect(chosen.choice).toBe('generated');
    expect((await t.app.inject({ method: 'GET', url: `/v1/garments/${garment.id}`, headers: u.auth })).json().image.id).toBe(again.generated.id);
  });

  it('is refused where the server does not host it, and a «max» preference then makes standard photos', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    await setQuality(u.auth, 'max');
    catalogState.outputs = [await packshot()];
    const imp = await importPhoto(u.auth);
    const garment = (await t.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/detections/${imp.detections[0]!.id}/accept`, headers: u.auth, payload: {} })).json();
    const saved = t.ctx.catalogPhoto.maxQuality;
    t.ctx.catalogPhoto.maxQuality = null;
    try {
      const status = (await t.app.inject({ method: 'GET', url: '/v1/catalog-photos/status', headers: u.auth })).json();
      expect(status.maxQuality).toMatchObject({ configured: false, available: false });
      const r = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'generate', quality: 'max' } });
      expect(r.statusCode).toBe(400);
      catalogState.outputs = [await packshot()];
      const std = await t.app.inject({ method: 'POST', url: `/v1/garments/${garment.id}/catalog-photo`, headers: u.auth, payload: { mode: 'generate' } });
      expect(std.json().quality).toBe('standard');
      await t.queue.drain();
    } finally {
      t.ctx.catalogPhoto.maxQuality = saved;
    }
  });
});

describe('catalogue photo: jobs interrupted by a restart (in-process queue)', () => {
  it('closes old interrupted jobs with a message and puts recent ones back in the queue', async () => {
    const u = await registerUser(t);
    await consent(u.auth, 'ai_image_generation');
    catalogState.outputs = [await packshot(), await packshot(), await packshot()];
    const imp = await importPhoto(u.auth);
    const id = imp.detections[0]!.catalogPhoto!.id;
    // Two jobs "running" when the API stopped: one from yesterday, one from a minute ago, and one from
    // yesterday that was still waiting its turn (a long queue of max-quality photos).
    const [oldId, recentId, waitingId] = await asAdmin(async (c) => {
      const old = (await c.query(`insert into catalog_photo_jobs (user_id, source_image_id, cutout_image_id, trigger, mode, status, updated_at, created_at) select user_id, source_image_id, cutout_image_id, 'manual', 'generate', 'generating', now() - interval '1 day', now() - interval '1 day' from catalog_photo_jobs where id = $1 returning id`, [id])).rows[0].id as string;
      await c.query('alter table catalog_photo_jobs disable trigger catalog_photo_jobs_updated');
      await c.query(`update catalog_photo_jobs set updated_at = now() - interval '1 day' where id = $1`, [old]);
      await c.query('alter table catalog_photo_jobs enable trigger catalog_photo_jobs_updated');
      const recent = (await c.query(`insert into catalog_photo_jobs (user_id, source_image_id, cutout_image_id, trigger, mode, status) select user_id, source_image_id, cutout_image_id, 'manual', 'generate', 'generating' from catalog_photo_jobs where id = $1 returning id`, [id])).rows[0].id as string;
      const waiting = (await c.query(`insert into catalog_photo_jobs (user_id, source_image_id, cutout_image_id, trigger, mode, status, search) select user_id, source_image_id, cutout_image_id, 'manual', 'generate', 'queued', '{"input": {"quality": "max"}}'::jsonb from catalog_photo_jobs where id = $1 returning id`, [id])).rows[0].id as string;
      await c.query('alter table catalog_photo_jobs disable trigger catalog_photo_jobs_updated');
      await c.query(`update catalog_photo_jobs set updated_at = now() - interval '1 day' where id = $1`, [waiting]);
      await c.query('alter table catalog_photo_jobs enable trigger catalog_photo_jobs_updated');
      return [old, recent, waiting];
    });
    const enqueued = vi.spyOn(t.queue, 'enqueueCatalogPhoto');
    const res = await recoverInterruptedJobs(t.ctx);
    expect(res).toEqual({ requeued: 2, failed: 1 });
    // Each back in its own lane: the max-quality one in the max-quality lane.
    expect(enqueued).toHaveBeenCalledWith(expect.objectContaining({ catalogPhotoId: waitingId, quality: 'max' }));
    expect(enqueued).toHaveBeenCalledWith(expect.objectContaining({ catalogPhotoId: recentId, quality: 'standard' }));
    enqueued.mockRestore();
    await t.queue.drain();
    expect(await getJob(u.auth, oldId)).toMatchObject({ status: 'failed', message: expect.stringMatching(/Se interrumpió/) });
    // The recent one was taken by the worker again (its own result does not matter here).
    expect((await getJob(u.auth, recentId)).status).not.toMatch(/queued|searching|generating/);
    // The one that was only waiting was run, not closed by the restart (its own result does not matter here).
    const waiting = await getJob(u.auth, waitingId);
    expect(waiting.status).not.toMatch(/queued|searching|generating/);
    expect(waiting.message ?? '').not.toMatch(/Se interrumpió/);
    expect(await asAdmin(async (c) => (await c.query('select attempts from catalog_photo_jobs where id = $1', [waitingId])).rows[0].attempts)).toBeGreaterThan(0);
    expect(await asAdmin(async (c) => (await c.query('select attempts from catalog_photo_jobs where id = $1', [recentId])).rows[0].attempts)).toBeGreaterThan(0);
  });
});
