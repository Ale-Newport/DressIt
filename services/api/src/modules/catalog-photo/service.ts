/**
 * Catalogue photo of a garment ("foto de catálogo"). Asynchronous pipeline per garment/detection:
 *
 *  1. read the garment (labels, logos) with OCR → brand, text, reference codes;
 *  2. search the product: authorised catalogues (FashionSigLIP, no external call) and, with the
 *     `visual_search_external` consent, Google Lens (SerpApi), Cloud Vision Web Detection and Lykdat,
 *     each with the garment crop and the whole photo (cached per photo; daily limits and budget);
 *  3. verify the best candidates: download their photo (SSRF-safe), read the store page when allowed
 *     (structured data → more official photos, brand, colour), and compare every photo with the
 *     user's garment (vision /v1/catalog/check): exact (verified + independent evidence) or
 *     possible (shown to the user, never chosen automatically);
 *  4. with no usable exact official photo (or on request) generate a packshot from the user's photo
 *     with the configured models (FASHN → fal.ai → ComfyUI), check presentation AND fidelity, retry
 *     with corrections (up to PACKSHOT_MAX_ATTEMPTS) and ask the user when it still fails;
 *  5. the user compares original / official / generated and chooses; the wardrobe is updated and the
 *     user's own photos are kept.
 */
import { hasQuota, planStatus, requirePremium, requireQuota } from '../billing/service.ts';
import { createHash, randomUUID } from 'node:crypto';
import {
  getSubcategory,
  type CatalogAttemptDto,
  type CatalogCheckDto,
  type CatalogMatchDto,
  type CatalogPhotoChoiceRequest,
  type CatalogPhotoDto,
  type CatalogPhotoServiceStatusDto,
  type CatalogPhotoSummaryDto,
  type CatalogProviderStateDto,
  type OfficialPhotoUsage,
  type StudioPhotoQuality,
} from '@dressit/shared';
import { sql, type Selectable } from 'kysely';
import pg from 'pg';
import sharp from 'sharp';
import type { Config } from '../../config.ts';
import type { AppContext } from '../../context.ts';
import { parseVector, withUser, type Tx } from '../../db/index.ts';
import type { CatalogPhotoJobs } from '../../db/types.ts';
import { badRequest, notFound } from '../../lib/errors.ts';
import { businessEvents } from '../../lib/metrics.ts';
import { safeFetch } from '../../lib/safe-fetch.ts';
import type { AttemptInfo, CatalogPhotoJob } from '../../jobs/queue.ts';
import { nearestProducts } from '../catalog/service.ts';
import { dHash, loadImageBytes, storeCutout, storeGenerated } from '../images/service.ts';
import { ComfyGenerator, type ImageGenerator } from '../imagegen/generator.ts';
import { extractFromHtml } from '../retail/extract.ts';
import type { CatalogCheckResult } from '../vision/client.ts';
import { imageRef } from '../wardrobe/mappers.ts';
import { attributesOf, ComfyPackshot, createPackshotGenerators, GenerationError, MlxPackshot, type GarmentAttributes, type GarmentName, type PackshotGenerator, type StudioVerdict, type FoundGarment } from './generate.ts';
import { GpuArbiter } from './gpu.ts';
import { fixDarkGarmentTone } from './tone.ts';
import { judgeMatch, labelWords, mergeCandidates, recognise, textOnLabelMatches, type MergedCandidate, type Recognised } from './matching.ts';
import { buildPackshotPrompt, buildStudioPrompt, sameKindOfItem, withoutColours, type GarmentDescription } from './prompt.ts';
import { CloudVisionWeb, LykdatSearch, SearchError, SerpApiLens, type SearchProvider, type WebCandidate } from './search.ts';

export interface CatalogPhotoProviders {
  search: SearchProvider[];
  generators: PackshotGenerator[];
  /** The local MLX server's vision-language model (detects, names and describes garments). */
  vlm?: MlxPackshot;
  /** Qwen-Image-Edit-2511 in ComfyUI for the max-quality studio photo (PACKSHOT_MAX_QUALITY_URL); null: no such mode here. */
  maxQuality?: PackshotGenerator | null;
}

/** How the MLX server and the max-quality ComfyUI take turns on the GPU (gpu.ts). */
export const GPU_TURNS = {
  // One Qwen photo at a time: its time limit then covers only its own drawing. The MLX server gets every
  // call at once: it also works one at a time, but it knows which one is awaited most (mlx/turns.py).
  limit: { comfy: 1 },
  // A standard photo's MLX calls (naming it, the preview, the photo and its checks: about a minute) are not
  // cut by a max-quality photo, which waits at most 2 more minutes for them. The GPU changes hands after
  // 20 s without MLX work: between an attempt and its retry, the vision check runs on the CPU for 10-20 s
  // (p95 20 s, the naming running alongside).
  grace: { mlx: 120_000 },
  linger: 20_000,
} as const;

export function createCatalogPhotoProviders(cfg: Config, imagegen: ImageGenerator, fetcher?: typeof fetch): CatalogPhotoProviders {
  // The max-quality ComfyUI and the MLX server take turns on the GPU (gpu.ts): each frees its models
  // before the other one starts. Without the mode, nothing waits.
  let mlx: MlxPackshot | undefined;
  let maxQuality: ComfyPackshot | null = null;
  const gpu = cfg.PACKSHOT_MAX_QUALITY_URL
    ? new GpuArbiter({
        release: { mlx: async () => mlx?.release(), comfy: async () => maxQuality?.release() },
        ...GPU_TURNS,
        log: (m) => console.log(`[catalog-photo] ${m}`),
      })
    : null;
  if (cfg.PACKSHOT_MAX_QUALITY_URL) {
    if (cfg.IMAGEGEN_COMFY_URL && cfg.IMAGEGEN_COMFY_URL.replace(/\/$/, '') === cfg.PACKSHOT_MAX_QUALITY_URL.replace(/\/$/, '')) {
      console.warn('[catalog-photo] IMAGEGEN_COMFY_URL es el mismo ComfyUI que PACKSHOT_MAX_QUALITY_URL: sus workflows no esperan su turno de GPU y pueden cargar modelos junto al servidor MLX.');
    }
    // Its own time limit: a stalled ComfyUI holds the GPU (every MLX call waits) until it gives up.
    const timeoutMs = cfg.PACKSHOT_MAX_QUALITY_MINUTES * 2 * 60_000;
    const comfy = new ComfyGenerator({ url: cfg.PACKSHOT_MAX_QUALITY_URL, timeoutMs, studioWorkflow: cfg.PACKSHOT_MAX_QUALITY_WORKFLOW, avatarWorkflow: cfg.IMAGEGEN_AVATAR_WORKFLOW, fetcher, tag: 'dressit-max' });
    maxQuality = new ComfyPackshot(comfy, cfg.PACKSHOT_MAX_QUALITY_WORKFLOW, true, { gpu, requires: ['PACKSHOT_MAX_QUALITY_URL'], cooldownMs: 15 * 60_000 });
  }
  const generators = createPackshotGenerators(cfg, imagegen, fetcher, gpu);
  mlx = generators.find((g): g is MlxPackshot => g instanceof MlxPackshot) ?? (cfg.IMAGEGEN_MLX_URL ? new MlxPackshot({ url: cfg.IMAGEGEN_MLX_URL, timeoutMs: cfg.PACKSHOT_TIMEOUT_MS, fetcher, gpu }) : undefined);
  return {
    search: [
      new SerpApiLens({ apiKey: cfg.SERPAPI_API_KEY, country: cfg.SERPAPI_COUNTRY, hl: cfg.SERPAPI_HL, costCents: cfg.SERPAPI_COST_CENTS, fetcher }),
      new CloudVisionWeb({ apiKey: cfg.GOOGLE_CLOUD_VISION_API_KEY, costCents: cfg.GOOGLE_CLOUD_VISION_COST_CENTS, fetcher }),
      new LykdatSearch({ apiKey: cfg.LYKDAT_API_KEY, costCents: cfg.LYKDAT_COST_CENTS, fetcher }),
    ],
    generators,
    // The vision-language model (garment detection and names) whether or not MLX also generates.
    vlm: mlx,
    maxQuality,
  };
}

const ACTIVE = ['queued', 'searching', 'generating'] as const;
const CANVAS = { width: 896, height: 1120 }; // 4:5, ~1 MP
const VERIFY_MAX = 6;

type JobRow = Selectable<CatalogPhotoJobs>;

interface StoredMatch {
  id: string;
  provider: MergedCandidate['provider'];
  verdict: 'exact' | 'possible';
  title: string | null;
  brand: string | null;
  retailer: string | null;
  retailerId: string | null;
  domain: string | null;
  pageUrl: string | null;
  imageUrl: string;
  price: { cents: number; currency: string } | null;
  similarity: number;
  evidence: string[];
  doubts: string[];
  usage: OfficialPhotoUsage;
  studioLike: boolean;
  catalogProductId?: string;
}

interface StoredAttempt extends CatalogAttemptDto {
  codes: string[];
  /** What the vision-language model saw differ from the user's photo (English, for diagnosis). */
  problems?: string[];
  imageId?: string | null;
  /**
   * Milliseconds of each step of the attempt: drawing it (`generateMs`, the whole call: waiting for the GPU
   * included; `generatorMs`, what the generator itself reported), the vision check, the namer and the verifier.
   */
  timings?: { generateMs: number; generatorMs?: number; checkMs?: number; identifyMs?: number; verifyMs?: number };
}

interface GenerationState {
  attempts?: StoredAttempt[];
  passed?: boolean;
  model?: string | null;
  promptVersion?: string;
  skipped?: string | null;
  /** The garment's name from the local vision-language model, used in the prompt. */
  name?: GarmentName | null;
  /** Milliseconds the complete description took (after an express preview, which only had the name). */
  describeMs?: number;
  /** Whether every automatic check passed (`passed`: kept and applied, which soft failures allow). */
  checksPassed?: boolean;
  /** Express studio photo made at import (expressStudio), checked as the first attempt. */
  preview?: StoredPreview | null;
}

interface StoredPreview {
  imageId: string;
  model: string;
  /** From the photo's arrival to the stored image (quick name + generation). */
  ms: number;
  /** Generation alone, as the MLX server measured it. */
  generationMs: number | null;
  /** The quick look that named the garment, and the whole call to the generator (queue included). */
  nameMs?: number;
  editMs?: number;
  /** Cutting it out (vision service); absent when it is shown uncut. */
  cutMs?: number;
  name: string;
}

interface SearchState {
  providers?: CatalogProviderStateDto[];
  recognised?: Recognised;
}

interface JobInput {
  force?: boolean;
  pendingChoice?: CatalogPhotoChoiceRequest | null;
  /** Asked for when the job was created (the user's preference, or the request's); absent: standard. */
  quality?: StudioPhotoQuality;
}

const jobQuality = (row: Pick<JobRow, 'search'>): StudioPhotoQuality => ((row.search as { input?: JobInput } | null)?.input?.quality === 'max' ? 'max' : 'standard');

// ---------------------------------------------------------------------------
// Status, consent, limits
// ---------------------------------------------------------------------------

export async function catalogPhotoStatus(ctx: AppContext): Promise<CatalogPhotoServiceStatusDto> {
  const max = ctx.catalogPhoto.maxQuality ?? null;
  const gens = await Promise.all(
    ctx.catalogPhoto.generators.map(async (g) => ({ id: g.id, label: g.label, model: g.model, configured: g.configured, available: await g.available().catch(() => false), missing: g.configured ? [] : g.requires })),
  );
  return {
    auto: ctx.cfg.CATALOG_PHOTO_AUTO,
    search: [
      { id: 'catalog' as const, label: 'Catálogos autorizados', configured: true, missing: [] },
      ...ctx.catalogPhoto.search.map((s) => ({ id: s.id, label: s.label, configured: s.configured, missing: s.configured ? [] : s.requires })),
    ],
    generation: gens,
    webImages: ctx.cfg.OFFICIAL_PHOTO_WEB_IMAGES,
    limits: {
      searchesPerDay: ctx.cfg.CATALOG_DAILY_SEARCHES_PER_USER,
      generationsPerDay: ctx.cfg.CATALOG_DAILY_GENERATIONS_PER_USER,
      monthlyBudgetCents: ctx.cfg.CATALOG_MONTHLY_BUDGET_CENTS,
      maxAttempts: ctx.cfg.PACKSHOT_MAX_ATTEMPTS,
    },
    maxQuality: {
      configured: !!max,
      available: max ? await max.available().catch(() => false) : false,
      model: max?.model ?? null,
      minutes: ctx.cfg.PACKSHOT_MAX_QUALITY_MINUTES,
    },
  };
}

/** The user's choice for new studio photos (Perfil → Fotos de catálogo); standard where the server has no max quality. */
async function preferredQuality(ctx: AppContext, trx: Tx): Promise<StudioPhotoQuality> {
  if (!ctx.catalogPhoto.maxQuality) return 'standard';
  const p = await trx.selectFrom('user_preferences').select('studio_photo_quality').executeTakeFirst();
  if (p?.studio_photo_quality !== 'max') return 'standard';
  // A preference saved before the plan ended: standard photos until Premium again.
  return (await planStatus(ctx, trx)).features.maxQualityPhoto ? 'max' : 'standard';
}

async function consent(trx: Tx, kind: string): Promise<boolean> {
  const row = await trx.selectFrom('consents').select('granted').where('kind', '=', kind).orderBy('created_at', 'desc').limit(1).executeTakeFirst();
  return row?.granted === true;
}

/** Can this user spend one more paid call on `provider` today, within the monthly budget? */
async function allowance(ctx: AppContext, trx: Tx, kind: 'search' | 'generation', costCents: number, local = false): Promise<string | null> {
  if (costCents > 0) {
    const spent = Number((await sql<{ c: string }>`select external_api_month_cost() as c`.execute(trx)).rows[0]?.c ?? 0);
    if (spent + costCents > ctx.cfg.CATALOG_MONTHLY_BUDGET_CENTS) return 'Se ha alcanzado el presupuesto mensual de este servicio.';
  }
  // Paid generators share the cost-control limit; this server's own free ones (MLX, ComfyUI) a larger
  // one, so a whole wardrobe can be imported at once.
  const limit = kind === 'search' ? ctx.cfg.CATALOG_DAILY_SEARCHES_PER_USER : local ? ctx.cfg.CATALOG_DAILY_LOCAL_GENERATIONS_PER_USER : ctx.cfg.CATALOG_DAILY_GENERATIONS_PER_USER;
  const providers = kind === 'search' ? ['serpapi_lens', 'cloud_vision', 'lykdat'] : local ? ['mlx', 'comfy'] : ['fashn', 'fal'];
  const used = await trx.selectFrom('external_api_usage').select((eb) => eb.fn.coalesce(eb.fn.sum<number>('calls'), sql<number>`0`).as('n')).where('provider', 'in', providers).where('day', '=', sql<string>`current_date`).executeTakeFirst();
  if (Number(used?.n ?? 0) >= limit) return kind === 'search' ? 'Has llegado al límite diario de búsquedas de fotos oficiales.' : 'Has llegado al límite diario de fotos generadas.';
  return null;
}

async function recordUsage(ctx: AppContext, userId: string, provider: string, costCents: number) {
  await withUser(ctx.db, userId, (trx) =>
    trx
      .insertInto('external_api_usage')
      .values({ user_id: userId, provider, calls: 1, cost_cents: String(costCents) })
      .onConflict((oc) => oc.columns(['user_id', 'provider', 'day']).doUpdateSet({ calls: sql`external_api_usage.calls + 1`, cost_cents: sql`external_api_usage.cost_cents + ${costCents}` }))
      .execute(),
  );
}

// ---------------------------------------------------------------------------
// Express studio photo
// ---------------------------------------------------------------------------

export interface ExpressStudio {
  imageId: string;
  /** The main garment as the quick look named it (English for the editor, Spanish for the app). */
  name: GarmentName & { nameEs: string };
  /** On its studio grey, uncut: shown the moment it is drawn. */
  preview: StoredPreview;
  /** The same photo cut out (cutPreview puts it in the preview's place); null when it cannot be. */
  cut: Promise<{ image: Buffer; ms: number } | null>;
}

/** Larger stored copy of a fast studio photo (the generator works at ~0.4 MP): Lanczos ×2 and a light sharpen. */
export async function upscaleStudio(image: Buffer): Promise<Buffer> {
  const meta = await sharp(image).metadata();
  const w = meta.width ?? 0;
  if (!w || w >= 1000) return image;
  return sharp(image)
    .resize({ width: w * 2, kernel: 'lanczos3' })
    .sharpen({ sigma: 0.6 })
    .png()
    .toBuffer();
}

/**
 * A studio photo's plain background made transparent in a few milliseconds, for the vision-language
 * model's look at it (PACKSHOT_VLM_VERIFY). Flood fill from the borders over pixels close to the border's
 * median colour: a garment as light as that grey (white, cream) loses parts of itself, so nothing the
 * user sees is cut out this way (the express preview is cut by the vision service's matting model).
 */
export async function clearStudioBackground(image: Buffer, tolerance = 20): Promise<Buffer> {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const px = (i: number) => [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!] as const;
  const border: number[][] = [];
  for (let x = 0; x < w; x += 4) border.push([...px(x)], [...px((h - 1) * w + x)]);
  for (let y = 0; y < h; y += 4) border.push([...px(y * w)], [...px(y * w + w - 1)]);
  const median = [0, 1, 2].map((c) => border.map((b) => b[c]!).sort((a, b) => a - b)[border.length >> 1]!);
  const t2 = tolerance * tolerance;
  const isBg = (i: number) => {
    const dr = data[i * 4]! - median[0]!, dg = data[i * 4 + 1]! - median[1]!, db = data[i * 4 + 2]! - median[2]!;
    return dr * dr + dg * dg + db * db <= t2;
  };
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i] || !isBg(i)) continue;
    seen[i] = 1;
    data[i * 4 + 3] = 0;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < w * (h - 1)) stack.push(i + w);
  }
  // Soften the outline: a garment pixel next to the background keeps 60 % opacity.
  for (let i = 0; i < w * h; i++) {
    if (seen[i]) continue;
    const x = i % w;
    if ((x > 0 && seen[i - 1]) || (x < w - 1 && seen[i + 1]) || (i >= w && seen[i - w]) || (i < w * (h - 1) && seen[i + w])) data[i * 4 + 3] = 153;
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

/**
 * The express studio photo of a photo of ONE garment (import mode single), made the moment the photo
 * arrives so the app can show it within seconds: the local vision-language model names the garment from
 * a small copy (~1 s) and FLUX.2 klein draws it with the studio prompt for that name (~5 s). It is stored
 * as a preview: the catalogue-photo job then checks it as its first attempt and only generates again when
 * it fails. Null when it cannot be made (off, no consent for AI images, no MLX server, daily limit, not
 * clothing): the job then generates as before.
 */
export async function expressStudio(ctx: AppContext, userId: string, photo: Buffer, sourceImageId: string): Promise<ExpressStudio | null> {
  if (!ctx.cfg.EXPRESS_STUDIO || ctx.cfg.CATALOG_STUDIO_PROMPT !== 'studio') return null;
  const mlx = localVlm(ctx);
  const gen = ctx.catalogPhoto.generators.find((g) => g.id === 'mlx');
  if (!mlx || !gen) return null;
  // Free on the Mac, paid per call in the cloud: counted against the monthly budget like any generation.
  const cost = gen.estimatedCostCents;
  const t0 = Date.now();
  let web = false;
  const blocked = await withUser(ctx.db, userId, async (trx) => {
    if (!(await consent(trx, 'ai_image_generation'))) return 'no_consent';
    web = ctx.catalogPhoto.search.some((p) => p.configured) && (await consent(trx, 'visual_search_external'));
    // The preview is this import's studio photo: over the month's allowance the import keeps the cutout.
    if (!(await hasQuota(ctx, trx, 'studioPhoto')).ok) return 'quota';
    return allowance(ctx, trx, 'generation', cost, true);
  });
  if (blocked) return null;
  const small = await sharp(photo).rotate().resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const tName = Date.now();
  const name = await mlx.quickName(small);
  const nameMs = Date.now() - tName;
  // Without a preview the import waits for the slower detection: say why (it used to fail silently).
  const skip = (why: string) => (console.warn(`[catalog-photo] no express preview: ${why}`), null);
  if (!name) return skip(`the quick look named nothing in ${nameMs} ms`);
  if (!CATEGORIES.has(name.category === 'swimwear' ? 'top' : name.category)) return null;
  const desc: GarmentDescription = { category: name.category === 'swimwear' ? 'top' : name.category, subcategory: '', colors: [], pattern: null, materials: [], text: null, brand: null };
  const prompt = buildStudioPrompt(desc, { name: { name: withoutColours(name.name), category: name.category }, partial: !name.whole, fidelity: true });
  let out;
  const input = await studioInput(photo, null, false);
  const tEdit = Date.now();
  try {
    out = await mlx.generate({ photo: input, mime: 'image/jpeg', prompt, seed: Math.floor(Math.random() * 2 ** 31), ...mlx.expressCanvas }, { express: true });
  } catch (e) {
    return skip(`the generator failed after ${Date.now() - tEdit} ms (${e instanceof Error ? e.message : String(e)})`);
  }
  const editMs = Date.now() - tEdit;
  // A web search may find the shop's own photo, and then nothing is drawn: described only if it does not.
  if (!web && ctx.cfg.CATALOG_PHOTO_AUTO) describeAhead(mlx, sourceImageId, input);
  await recordUsage(ctx, userId, 'mlx', cost).catch(() => undefined);
  const model = `${out.model} · exprés`;
  // Cut out like every studio photo, by the matting model that cuts the final one: a colour flood fill from
  // the borders ate white and cream garments, as light as the studio grey, on every one of 8 previews of
  // white slides. It takes 5-13 s on the CPU, as long as the drawing, so the user sees the photo on its grey
  // meanwhile (2026-12-22); it stays uncut when the vision service cannot cut it.
  const tCut = Date.now();
  const cut = ctx.vision
    .matte(out.image, 'image/png', { studio: true })
    .then(async (m) => (m.coverage >= 0.01 ? { image: await upscaleStudio(Buffer.from(m.png_base64, 'base64')), ms: Date.now() - tCut } : null))
    .catch(() => null);
  const image = await upscaleStudio(out.image);
  const imageId = await withUser(ctx.db, userId, (trx) => storeGenerated(ctx, trx, userId, image, 'studio', { model, garmentId: null, parentImageId: sourceImageId, preview: true }));
  return { imageId, name, preview: { imageId, model, ms: Date.now() - t0, generationMs: out.seconds ? Math.round(out.seconds * 1000) : null, nameMs, editMs, name: name.name }, cut };
}

/**
 * The full descriptions started before their catalogue-photo job exists, by photo. The final photo waits for
 * its garment's description (4-20 s on the GPU), which used to start only once the vision service had cut
 * the garment out and the job had been queued: the GPU stood idle meanwhile. Kept in memory: imports and
 * catalogue photos run in the same process; anywhere else, the job asks for the description itself.
 */
const descriptionsAhead = new Map<string, Promise<FoundGarment[] | null>>();
const AHEAD_MS = 10 * 60_000;

function describeAhead(mlx: MlxPackshot, sourceImageId: string, photo: Buffer): void {
  const found = mlx.garments(photo);
  descriptionsAhead.set(sourceImageId, found);
  // Never read when the import finds no garment, or an official photo of it.
  setTimeout(() => descriptionsAhead.get(sourceImageId) === found && descriptionsAhead.delete(sourceImageId), AHEAD_MS).unref();
}

/** The import's express studio photo goes to the detection's catalogue-photo job, as its preview. */
export async function attachPreview(trx: Tx, catalogJobId: string, express: ExpressStudio): Promise<void> {
  await trx
    .updateTable('catalog_photo_jobs')
    .set({
      generation: JSON.stringify({ preview: express.preview } satisfies GenerationState),
      stage: JSON.stringify({ step: 2, total: 3, label: 'Comprobando la foto de estudio…' }),
    })
    .where('id', '=', catalogJobId)
    .execute();
}

/** Whether a final photo was drawn and checked. When none was (the generator went down), the preview is the studio photo there is. */
const judged = (gen: GenerationState): boolean => !!gen.attempts?.some((a) => a.check);

/**
 * Another image takes the place of the job's preview, on the garment too when the garment shows it. `onlyIf`:
 * only while that one is still the preview. The row is locked, so a garment being added at that moment
 * (linkDetectionToGarment) shows one or the other, never a preview nobody will replace.
 */
async function replacePreview(ctx: AppContext, userId: string, jobId: string, image: Buffer, info: Omit<StoredPreview, 'imageId'>, onlyIf?: string): Promise<StoredPreview | null> {
  return withUser(ctx.db, userId, async (trx) => {
    const source = await trx.selectFrom('catalog_photo_jobs').select('source_image_id').where('id', '=', jobId).where('status', 'in', [...ACTIVE, 'failed']).executeTakeFirst();
    if (!source) return null; // cancelled or finished meanwhile: nothing to show
    const imageId = await storeGenerated(ctx, trx, userId, image, 'studio', { model: info.model, garmentId: null, parentImageId: source.source_image_id, preview: true });
    const job = await trx.selectFrom('catalog_photo_jobs').select(['garment_id', 'generation']).where('id', '=', jobId).where('status', 'in', [...ACTIVE, 'failed']).forUpdate().executeTakeFirst();
    const previous = (job?.generation as GenerationState | null)?.preview ?? null;
    if (!job || (onlyIf && previous?.imageId !== onlyIf)) return previous;
    const next: StoredPreview = { imageId, ...info };
    await trx
      .updateTable('catalog_photo_jobs')
      .set({ generation: sql`coalesce(generation, '{}'::jsonb) || ${JSON.stringify({ preview: next })}::jsonb` })
      .where('id', '=', jobId)
      .execute();
    if (job.garment_id && previous) {
      await trx.updateTable('garments').set({ primary_image_id: imageId }).where('id', '=', job.garment_id).where('primary_image_id', '=', previous.imageId).execute();
    }
    return next;
  });
}

/** The express preview, shown on its grey, gives way to its cutout (unless the final photo is already shown). */
export async function cutPreview(ctx: AppContext, userId: string, jobId: string, express: ExpressStudio): Promise<void> {
  const cut = await express.cut;
  if (!cut) return;
  const { imageId, ...info } = express.preview;
  await replacePreview(ctx, userId, jobId, cut.image, { ...info, cutMs: cut.ms }, imageId);
}

// ---------------------------------------------------------------------------
// Creating jobs
// ---------------------------------------------------------------------------

async function busyJob(trx: Tx, by: { garmentId?: string; detectionId?: string }) {
  let q = trx.selectFrom('catalog_photo_jobs').select(['id', 'search']).where('status', 'in', [...ACTIVE]);
  if (by.garmentId) q = q.where('garment_id', '=', by.garmentId);
  if (by.detectionId) q = q.where('detection_id', '=', by.detectionId);
  return q.executeTakeFirst();
}

/** Automatic job for a new detection of a photo import. Returns null when nothing should run. */
export async function createForDetection(ctx: AppContext, trx: Tx, userId: string, detectionId: string): Promise<{ id: string; quality: StudioPhotoQuality } | null> {
  if (!ctx.cfg.CATALOG_PHOTO_AUTO) return null;
  const det = await trx.selectFrom('import_detections').select(['id', 'image_id', 'cutout_image_id', 'bbox', 'state']).where('id', '=', detectionId).executeTakeFirst();
  if (!det?.cutout_image_id || det.state !== 'pending') return null;
  if (await busyJob(trx, { detectionId })) return null;
  // Over this month's allowance the import keeps the user's own cutout: no automatic studio photo.
  if (!(await hasQuota(ctx, trx, 'studioPhoto')).ok) return null;
  const quality = await preferredQuality(ctx, trx);
  const row = await trx
    .insertInto('catalog_photo_jobs')
    .values({ user_id: userId, detection_id: det.id, source_image_id: det.image_id, cutout_image_id: det.cutout_image_id, bbox: det.bbox ? JSON.stringify(det.bbox) : null, trigger: 'import', mode: 'auto', search: JSON.stringify({ input: { quality } satisfies JobInput }) })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { id: row.id, quality };
}

/** `POST /v1/garments/:id/catalog-photo`: search and/or generate again for an existing garment. */
export async function createForGarment(ctx: AppContext, trx: Tx, userId: string, garmentId: string, opts: { mode?: 'auto' | 'search' | 'generate'; force?: boolean; quality?: StudioPhotoQuality } = {}): Promise<{ id: string; created: boolean; quality: StudioPhotoQuality }> {
  const g = await trx.selectFrom('garments').select(['id', 'primary_image_id', 'is_demo']).where('id', '=', garmentId).executeTakeFirst();
  if (!g) throw notFound('Prenda');
  const busy = await busyJob(trx, { garmentId });
  if (busy) return { id: busy.id, created: false, quality: jobQuality(busy) }; // already being prepared: not queued twice
  // The user's own cutout and the photo it came from (never a generated or store image).
  const cutout = await trx
    .selectFrom('garment_images')
    .select(['id', 'parent_image_id'])
    .where('garment_id', '=', garmentId)
    .where('kind', '=', 'cutout')
    .where('license', '=', 'user_owned')
    .where('generated_by', 'is', null)
    .orderBy(sql`(id = ${g.primary_image_id ?? '00000000-0000-0000-0000-000000000000'})`, 'desc')
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  const source = cutout?.parent_image_id
    ? { id: cutout.parent_image_id }
    : await trx.selectFrom('garment_images').select('id').where('garment_id', '=', garmentId).where('kind', '=', 'original').orderBy('created_at', 'desc').executeTakeFirst();
  if (!cutout || !source) throw badRequest('Esta prenda no tiene una foto tuya recortada. Añade una foto de la prenda primero.');
  const det = await trx.selectFrom('import_detections').select(['bbox']).where('cutout_image_id', '=', cutout.id).executeTakeFirst();
  const prev = await trx.selectFrom('catalog_photo_jobs').selectAll().where('garment_id', '=', garmentId).where('status', '!=', 'dismissed').orderBy('created_at', 'desc').executeTakeFirst();
  const mode = opts.mode ?? 'auto';
  if (opts.quality === 'max' && !ctx.catalogPhoto.maxQuality) throw badRequest('Este servidor no hace fotos de máxima calidad.');
  if (opts.quality === 'max') await requirePremium(ctx, trx, 'maxQualityPhoto');
  if (mode !== 'search') await requireQuota(ctx, trx, 'studioPhoto');
  // A search makes no photo: standard, so it does not wait in the max-quality lane of the queue.
  const quality: StudioPhotoQuality = mode === 'search' ? 'standard' : (opts.quality ?? (await preferredQuality(ctx, trx)));
  // A new job only redoes its own step: "generate again" keeps the official photos found before and
  // "search again" keeps the packshot already made.
  const prevSearch = (prev?.search ?? {}) as SearchState;
  const keepSearch = mode === 'generate' && prev;
  const keepGeneration = mode === 'search' && prev;
  const row = await trx
    .insertInto('catalog_photo_jobs')
    .values({
      user_id: userId,
      garment_id: garmentId,
      source_image_id: source.id,
      cutout_image_id: cutout.id,
      bbox: det?.bbox ? JSON.stringify(det.bbox) : null,
      trigger: prev ? 'regenerate' : 'manual',
      mode,
      search: JSON.stringify({ ...(keepSearch ? { providers: prevSearch.providers, recognised: prevSearch.recognised } : {}), input: { force: !!opts.force, quality } satisfies JobInput }),
      candidates: keepSearch ? JSON.stringify(prev.candidates) : '[]',
      official_match_id: keepSearch ? prev.official_match_id : null,
      official_image_id: keepSearch ? prev.official_image_id : null,
      generated_image_id: keepGeneration ? prev.generated_image_id : null,
      generation: keepGeneration ? JSON.stringify(prev.generation) : '{}',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { id: row.id, created: true, quality };
}

/** A detection became a garment: the job follows it, and a choice made in the review is applied. */
export async function linkDetectionToGarment(ctx: AppContext, trx: Tx, userId: string, detectionId: string, garmentId: string): Promise<void> {
  const job = await trx.selectFrom('catalog_photo_jobs').selectAll().where('detection_id', '=', detectionId).orderBy('created_at', 'desc').forUpdate().executeTakeFirst();
  if (!job) return;
  await trx.updateTable('catalog_photo_jobs').set({ garment_id: garmentId }).where('id', '=', job.id).execute();
  const gen = (job.generation as GenerationState) ?? {};
  const previewId = (ACTIVE as readonly string[]).includes(job.status) || (['failed', 'needs_user'].includes(job.status) && !judged(gen)) ? (gen.preview?.imageId ?? null) : null;
  const images = [job.generated_image_id, job.official_image_id, previewId].filter((x): x is string => !!x);
  if (images.length) await trx.updateTable('garment_images').set({ garment_id: garmentId }).where('id', 'in', images).execute();
  // While the express studio photo is being checked, the garment shows it (the app labels it a preview).
  if (previewId) await trx.updateTable('garments').set({ primary_image_id: previewId }).where('id', '=', garmentId).execute();
  const pending = (job.search as { input?: JobInput }).input?.pendingChoice;
  if (pending && (job.status === 'ready' || job.status === 'needs_user')) {
    // Adding the garment must not fail because the store photo could not be downloaded: the choice
    // stays pending on the garment's catalogue photo for the user to retry.
    await choose(ctx, trx, userId, job.id, pending).catch(() => undefined);
  } else if (!pending && job.status === 'ready' && gen.passed && job.generated_image_id && !job.official_match_id) {
    // A studio photo that passed every check becomes the garment's photo with no extra tap.
    await choose(ctx, trx, userId, job.id, { choice: 'generated' }).catch(() => undefined);
  }
}

/** The detection was rejected: nothing more is spent on it. */
export async function dismissForDetection(trx: Tx, detectionId: string): Promise<void> {
  await trx.updateTable('catalog_photo_jobs').set({ status: 'dismissed', finished_at: new Date() }).where('detection_id', '=', detectionId).where('status', 'in', [...ACTIVE, 'ready', 'needs_user']).execute();
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

const checkDto = (c: CatalogCheckResult | null | undefined): CatalogCheckDto | null =>
  c
    ? {
        passed: c.presentation.passed && c.fidelity.passed,
        presentationPassed: c.presentation.passed,
        fidelityPassed: c.fidelity.passed,
        similarity: c.fidelity.similarity,
        symmetry: c.presentation.symmetry,
        neat: c.presentation.neat,
        paletteDeltaE: c.fidelity.palette_emd,
        textMatch: c.fidelity.text_match,
        reasons: [...c.presentation.reasons, ...c.fidelity.reasons],
      }
    : null;

const matchDto = (m: StoredMatch): CatalogMatchDto => ({
  id: m.id,
  provider: m.provider,
  verdict: m.verdict,
  title: m.title,
  brand: m.brand,
  retailer: m.retailer,
  domain: m.domain,
  pageUrl: m.pageUrl,
  imageUrl: m.imageUrl,
  price: m.price,
  similarity: m.similarity,
  evidence: m.evidence,
  doubts: m.doubts,
  usage: m.usage,
  studioLike: m.studioLike,
});

async function imgRef(ctx: AppContext, trx: Tx, userId: string, id: string | null) {
  if (!id) return null;
  const img = await trx.selectFrom('garment_images').selectAll().where('id', '=', id).executeTakeFirst();
  return img ? imageRef(ctx.signer, userId, img) : null;
}

/** The express studio photo, only while the job is still checking it (afterwards `generated` is the result). */
async function previewRef(ctx: AppContext, trx: Tx, userId: string, row: JobRow) {
  if (!(ACTIVE as readonly string[]).includes(row.status)) return null;
  return imgRef(ctx, trx, userId, (row.generation as GenerationState)?.preview?.imageId ?? null);
}

/** A choice made in the review, before the garment exists (applied when it is created). */
const pendingChoice = (row: JobRow) => (row.search as { input?: JobInput }).input?.pendingChoice?.choice ?? null;

export async function jobDto(ctx: AppContext, trx: Tx, userId: string, row: JobRow): Promise<CatalogPhotoDto> {
  const matches = (row.candidates as unknown as StoredMatch[]) ?? [];
  const gen = (row.generation as GenerationState) ?? {};
  const search = (row.search as SearchState) ?? {};
  const official = matches.find((m) => m.id === row.official_match_id) ?? null;
  const attempts = gen.attempts ?? [];
  const best = attempts.find((a) => a.imageId && a.imageId === row.generated_image_id);
  return {
    id: row.id,
    garmentId: row.garment_id,
    detectionId: row.detection_id,
    status: row.status as CatalogPhotoDto['status'],
    stage: (ACTIVE as readonly string[]).includes(row.status) ? ((row.stage as CatalogPhotoDto['stage']) ?? null) : null,
    original: await imgRef(ctx, trx, userId, row.cutout_image_id),
    official: official ? matchDto(official) : null,
    alternatives: matches.filter((m) => m.id !== row.official_match_id).slice(0, 4).map(matchDto),
    generated: await imgRef(ctx, trx, userId, row.generated_image_id),
    preview: await previewRef(ctx, trx, userId, row),
    generatedCheck: best?.check ?? null,
    quality: jobQuality(row),
    generatedQuality: best ? (best.provider === 'comfy' ? 'max' : 'standard') : null,
    attempts: attempts.map(({ codes: _c, imageId: _i, ...a }) => a),
    providers: search.providers ?? [],
    recognised: { brand: search.recognised?.brand ?? null, text: search.recognised?.text ?? null, reference: search.recognised?.references?.[0] ?? null },
    choice: (row.choice ?? pendingChoice(row)) as CatalogPhotoDto['choice'],
    message: row.message,
    error: row.error,
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

export async function summaryDto(ctx: AppContext, trx: Tx, userId: string, row: JobRow): Promise<CatalogPhotoSummaryDto> {
  const matches = (row.candidates as unknown as StoredMatch[]) ?? [];
  // Only a verified official photo is offered as a one-tap choice in the review queue.
  const official = matches.find((m) => m.id === row.official_match_id) ?? null;
  return {
    id: row.id,
    status: row.status as CatalogPhotoSummaryDto['status'],
    stage: (ACTIVE as readonly string[]).includes(row.status) ? ((row.stage as CatalogPhotoSummaryDto['stage']) ?? null) : null,
    official: official && official.usage !== 'reference_only' ? { imageUrl: official.imageUrl, retailer: official.retailer, verdict: official.verdict } : null,
    generated: await imgRef(ctx, trx, userId, row.generated_image_id),
    preview: await previewRef(ctx, trx, userId, row),
    generatedPassed: (row.generation as GenerationState)?.passed === true,
    choice: (row.choice ?? pendingChoice(row)) as CatalogPhotoSummaryDto['choice'],
    message: row.message,
  };
}

export async function getJob(ctx: AppContext, trx: Tx, userId: string, id: string): Promise<CatalogPhotoDto> {
  const row = await trx.selectFrom('catalog_photo_jobs').selectAll().where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('Foto de catálogo');
  return jobDto(ctx, trx, userId, row);
}

export async function latestForGarment(ctx: AppContext, trx: Tx, userId: string, garmentId: string): Promise<CatalogPhotoDto | null> {
  const row = await trx.selectFrom('catalog_photo_jobs').selectAll().where('garment_id', '=', garmentId).where('status', '!=', 'dismissed').orderBy('created_at', 'desc').executeTakeFirst();
  return row ? jobDto(ctx, trx, userId, row) : null;
}

export async function summariesForDetections(ctx: AppContext, trx: Tx, userId: string, detectionIds: string[]): Promise<Map<string, CatalogPhotoSummaryDto>> {
  const out = new Map<string, CatalogPhotoSummaryDto>();
  if (!detectionIds.length) return out;
  const rows = await trx.selectFrom('catalog_photo_jobs').selectAll().where('detection_id', 'in', detectionIds).orderBy('created_at', 'desc').execute();
  for (const r of rows) if (r.detection_id && !out.has(r.detection_id)) out.set(r.detection_id, await summaryDto(ctx, trx, userId, r));
  return out;
}

// ---------------------------------------------------------------------------
// Choosing
// ---------------------------------------------------------------------------

async function storeOfficial(ctx: AppContext, trx: Tx, userId: string, garmentId: string | null, m: StoredMatch): Promise<string> {
  const attribution = `Foto oficial de ${m.retailer ?? m.domain ?? 'la tienda'}`;
  if (m.usage === 'link_preview') {
    // Shown by reference from the store (never copied): the row only records the link and its source.
    const id = randomUUID();
    await trx
      .insertInto('garment_images')
      .values({
        id,
        user_id: userId,
        garment_id: garmentId,
        kind: 'product_reference',
        storage_key: `remote:${createHash('sha256').update(m.imageUrl).digest('hex').slice(0, 32)}`,
        mime: 'image/remote',
        sha256: createHash('sha256').update(m.imageUrl).digest('hex'),
        license: 'retailer_link_preview',
        attribution,
        source_url: m.imageUrl,
      })
      .execute();
    return id;
  }
  // Licensed (authorised feed): a copy, and its cutout for flat lays.
  const res = await safeFetch(m.imageUrl, { userAgent: ctx.cfg.LINK_IMPORT_USER_AGENT, timeoutMs: ctx.cfg.LINK_IMPORT_TIMEOUT_MS, maxBytes: 8_000_000, allowedContentTypes: /^image\//, accept: 'image/*', allowPrivate: ctx.cfg.LINK_IMPORT_ALLOW_PRIVATE });
  const normalized = await sharp(res.raw).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  const thumb = await sharp(normalized.data).resize(480, 480, { fit: 'inside' }).webp({ quality: 82 }).toBuffer();
  const id = randomUUID();
  await ctx.storage.put(`u/${userId}/${id}/official.jpg`, normalized.data, 'image/jpeg');
  await ctx.storage.put(`u/${userId}/${id}/thumb.webp`, thumb, 'image/webp');
  await trx
    .insertInto('garment_images')
    .values({
      id,
      user_id: userId,
      garment_id: garmentId,
      kind: 'product_reference',
      storage_key: `u/${userId}/${id}/official.jpg`,
      thumb_storage_key: `u/${userId}/${id}/thumb.webp`,
      mime: 'image/jpeg',
      width: normalized.info.width,
      height: normalized.info.height,
      bytes: normalized.data.length,
      sha256: createHash('sha256').update(normalized.data).digest('hex'),
      phash: await dHash(normalized.data),
      license: 'retailer_licensed',
      attribution,
      source_url: m.pageUrl ?? m.imageUrl,
    })
    .execute();
  // Its cutout (same licence and attribution) is what flat lays and outfit canvases draw.
  try {
    const item = (await ctx.vision.analyze(normalized.data, 'image/jpeg', 'single', 1, { normalize: false })).items[0];
    if (item?.cutout_png_base64) {
      const cutoutId = await storeCutout(ctx, trx, userId, id, Buffer.from(item.cutout_png_base64, 'base64'));
      await trx.updateTable('garment_images').set({ garment_id: garmentId, license: 'retailer_licensed', attribution, source_url: m.pageUrl ?? m.imageUrl }).where('id', '=', cutoutId).execute();
      return cutoutId;
    }
  } catch {
    /* without the vision service the copy itself is used */
  }
  return id;
}

/** `POST /v1/catalog-photos/:id/choose`: the user's decision updates the garment (photos are kept). */
export async function choose(ctx: AppContext, trx: Tx, userId: string, jobId: string, body: CatalogPhotoChoiceRequest): Promise<CatalogPhotoDto> {
  const job = await trx.selectFrom('catalog_photo_jobs').selectAll().where('id', '=', jobId).executeTakeFirst();
  if (!job) throw notFound('Foto de catálogo');
  if ((ACTIVE as readonly string[]).includes(job.status)) throw badRequest('Todavía estamos preparando la foto de catálogo.');
  const matches = (job.candidates as unknown as StoredMatch[]) ?? [];
  const gen = (job.generation as GenerationState) ?? {};
  let primary: string | null = null;
  let officialImageId = job.official_image_id;
  let officialMatchId = job.official_match_id;
  if (body.choice === 'generated') {
    if (!job.generated_image_id) throw badRequest('No hay foto generada para esta prenda.');
    if (!gen.passed && !body.acceptWarnings) throw badRequest('La foto generada no ha superado todas las comprobaciones. Revisa los motivos y confirma si quieres usarla igualmente.');
    primary = job.generated_image_id;
  } else if (body.choice === 'official') {
    const m = matches.find((x) => x.id === (body.matchId ?? job.official_match_id));
    if (!m) throw badRequest('Esa foto oficial no es una coincidencia de esta prenda.');
    if (m.usage === 'reference_only') throw badRequest('Esta tienda no permite usar su foto: puedes abrir el producto en su web.');
    if (!job.garment_id) {
      // Still in review: remember the choice, applied when the garment is created.
      await trx.updateTable('catalog_photo_jobs').set({ search: JSON.stringify({ ...(job.search as object), input: { ...((job.search as { input?: JobInput }).input ?? {}), pendingChoice: body } }) }).where('id', '=', job.id).execute();
      return getJob(ctx, trx, userId, job.id);
    }
    if (officialMatchId !== m.id || !officialImageId) {
      officialImageId = await storeOfficial(ctx, trx, userId, job.garment_id, m);
      officialMatchId = m.id;
    }
    primary = officialImageId;
    // What the store says about the product fills only what the user had not set.
    const g = await trx.selectFrom('garments').select(['brand', 'model', 'source_url']).where('id', '=', job.garment_id).executeTakeFirst();
    await trx
      .updateTable('garments')
      .set({ brand: g?.brand ?? m.brand ?? (m.retailerId && m.retailer ? m.retailer : null), model: g?.model ?? m.title?.slice(0, 200) ?? null, source_url: g?.source_url ?? m.pageUrl })
      .where('id', '=', job.garment_id)
      .execute();
  } else {
    primary = job.cutout_image_id ?? job.source_image_id;
  }
  if (!job.garment_id) {
    await trx.updateTable('catalog_photo_jobs').set({ search: JSON.stringify({ ...(job.search as object), input: { ...((job.search as { input?: JobInput }).input ?? {}), pendingChoice: body } }) }).where('id', '=', job.id).execute();
    return getJob(ctx, trx, userId, job.id);
  }
  if (primary) {
    await trx.updateTable('garment_images').set({ garment_id: job.garment_id }).where('id', '=', primary).where('garment_id', 'is', null).execute();
    await trx.updateTable('garments').set({ primary_image_id: primary }).where('id', '=', job.garment_id).execute();
  }
  await trx
    .updateTable('catalog_photo_jobs')
    .set({ choice: body.choice, status: 'confirmed', official_image_id: officialImageId, official_match_id: officialMatchId, finished_at: job.finished_at ?? new Date() })
    .where('id', '=', job.id)
    .execute();
  businessEvents.inc({ event: 'catalog_photo_choice', outcome: body.choice });
  return getJob(ctx, trx, userId, job.id);
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

/**
 * Worker writes. They only apply while the job is still being worked on: a job the user dismissed
 * (detection rejected) or confirmed meanwhile is never overwritten.
 */
async function update(ctx: AppContext, userId: string, id: string, set: Record<string, unknown>): Promise<boolean> {
  // Objects/arrays go to jsonb columns; dates and SQL expressions (`sql\`…\``) pass through.
  const json = (v: unknown) => (v !== null && typeof v === 'object' && !(v instanceof Date) && !('toOperationNode' in v) ? JSON.stringify(v) : v);
  const r = await withUser(ctx.db, userId, (trx) =>
    trx
      .updateTable('catalog_photo_jobs')
      .set(Object.fromEntries(Object.entries(set).map(([k, v]) => [k, json(v)])) as never)
      .where('id', '=', id)
      .where('status', 'in', [...ACTIVE])
      .executeTakeFirst(),
  );
  return Number(r.numUpdatedRows) > 0;
}

async function stillWanted(ctx: AppContext, userId: string, id: string): Promise<boolean> {
  const r = await withUser(ctx.db, userId, (trx) => trx.selectFrom('catalog_photo_jobs').select('status').where('id', '=', id).executeTakeFirst());
  return !!r && r.status !== 'dismissed';
}

interface Material {
  job: JobRow;
  photo: Buffer;
  photoMime: string;
  cutout: Buffer;
  /** The garment's region of the photo (search query «crop», OCR). */
  crop: Buffer;
  generatorInput: Buffer;
  bbox: [number, number, number, number] | null;
  desc: GarmentDescription;
  embedding: number[] | null;
  consents: { external: boolean; generation: boolean };
  multiInPhoto: boolean;
  /** When no official photo can be found, describe on the GPU while the CPU reads labels. */
  descriptionTask?: Promise<{ value: Material['vlm']; ms: number }>;
  /** How the vision-language model saw this garment when it was imported (name, complete description, partly visible). */
  vlm: { name: string; nameEs: string; description: string; visible: 'whole' | 'partial'; category?: string; attributes?: GarmentAttributes | null } | null;
}

async function loadMaterial(ctx: AppContext, userId: string, id: string): Promise<Material | null> {
  return withUser(ctx.db, userId, async (trx) => {
    const job = await trx.selectFrom('catalog_photo_jobs').selectAll().where('id', '=', id).executeTakeFirst();
    if (!job || !job.cutout_image_id) return null;
    const photo = await loadImageBytes(ctx, trx, job.source_image_id);
    const cutoutRow = await trx.selectFrom('garment_images').select(['storage_key']).where('id', '=', job.cutout_image_id).executeTakeFirst();
    const cutout = cutoutRow ? await ctx.storage.get(cutoutRow.storage_key) : null;
    if (!cutout) return null;
    let desc: GarmentDescription;
    let embedding: number[] | null = null;
    if (job.garment_id) {
      const g = await trx.selectFrom('garments').selectAll().where('id', '=', job.garment_id).executeTakeFirstOrThrow();
      const colors = (g.colors as unknown as Array<{ family: string; share: number }>) ?? [];
      desc = { category: g.category, subcategory: g.subcategory, colors, pattern: g.pattern, materials: g.materials, text: null, brand: g.brand };
      const e = await trx.selectFrom('garment_embeddings').select(sql<string>`embedding::text`.as('e')).where('garment_id', '=', g.id).executeTakeFirst();
      embedding = parseVector(e?.e ?? null);
    } else {
      const d = await trx.selectFrom('import_detections').select(['predicted', sql<string>`embedding::text`.as('e')]).where('id', '=', job.detection_id!).executeTakeFirstOrThrow();
      const p = d.predicted as { category?: { value: string }; subcategory?: { value: string }; colors?: Array<{ family: string; share: number }>; pattern?: { value: string }; materials?: { value: string[] } };
      const sub = p.subcategory?.value ?? 'top';
      desc = { category: p.category?.value ?? getSubcategory(sub)?.category ?? 'top', subcategory: sub, colors: p.colors ?? [], pattern: p.pattern?.value ?? null, materials: p.materials?.value ?? [], text: null, brand: null };
      embedding = parseVector(d.e);
    }
    const siblings = await trx.selectFrom('import_detections').select('id').where('image_id', '=', job.source_image_id).execute();
    const bbox = (job.bbox as [number, number, number, number] | null) ?? null;
    const det = job.detection_id ? await trx.selectFrom('import_detections').select('predicted').where('id', '=', job.detection_id).executeTakeFirst() : undefined;
    const vlm = (det?.predicted as { vlm?: Material['vlm'] } | undefined)?.vlm ?? null;
    return {
      job,
      photo: photo.body,
      photoMime: photo.mime,
      cutout,
      crop: await cropAround(photo.body, bbox),
      // One garment in the photo: the generator sees the whole photo, so a part the background removal
      // missed (IS-Net sometimes drops outstretched sleeves) is not lost. Several garments: the region
      // of this one, with 8 % of context.
      generatorInput:
        ctx.cfg.CATALOG_STUDIO_PROMPT === 'studio'
          ? await studioInput(photo.body, bbox, siblings.length > 1)
          : siblings.length > 1
            ? await cropAround(photo.body, bbox)
            : await cropAround(photo.body, null),
      bbox,
      desc,
      embedding,
      consents: { external: await consent(trx, 'visual_search_external'), generation: await consent(trx, 'ai_image_generation') },
      multiInPhoto: siblings.length > 1,
      vlm: vlm?.name && vlm.description ? vlm : null,
    };
  });
}

/** The garment's region of the photo with 8 % context (what the generator and searches see). */
export async function cropAround(photo: Buffer, bbox: [number, number, number, number] | null, maxSide = 1536, context = 0.08): Promise<Buffer> {
  const img = sharp(photo).rotate();
  const meta = await img.metadata();
  const W = (meta.autoOrient?.width ?? meta.width) || 1;
  const H = (meta.autoOrient?.height ?? meta.height) || 1;
  let region = { left: 0, top: 0, width: W, height: H };
  if (bbox) {
    const [x0, y0, x1, y1] = bbox.every((v) => v <= 1.0001) ? [bbox[0] * W, bbox[1] * H, bbox[2] * W, bbox[3] * H] : bbox;
    const pw = (x1 - x0) * context;
    const ph = (y1 - y0) * context;
    const left = Math.max(0, Math.floor(x0 - pw));
    const top = Math.max(0, Math.floor(y0 - ph));
    region = { left, top, width: Math.max(1, Math.min(W, Math.ceil(x1 + pw)) - left), height: Math.max(1, Math.min(H, Math.ceil(y1 + ph)) - top) };
  }
  return sharp(photo).rotate().extract(region).resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
}

/**
 * What the studio generator sees: the whole photo when it holds one garment (nothing the detector
 * missed is lost); with several, this garment's region with 20 % context on each side (so the target
 * sits in the centre, which the prompt names, with enough surroundings to read its shape and light).
 */
export async function studioInput(photo: Buffer, bbox: [number, number, number, number] | null, multi: boolean): Promise<Buffer> {
  if (!multi || !bbox) return cropAround(photo, null);
  return cropAround(photo, bbox, 1536, 0.2);
}

/**
 * What the garment namer sees: the same view as the generator, with the detected garment inside a red
 * rectangle. A small vision-language model then names the right item even when the crop shows several
 * (a dress under a jacket, a skirt under a top), which it does not when only told "the centre item".
 */
export async function markGarment(photo: Buffer, bbox: [number, number, number, number] | null, multi: boolean, maxSide = 1024): Promise<Buffer> {
  const meta = await sharp(photo).rotate().metadata();
  const W = (meta.autoOrient?.width ?? meta.width) || 1;
  const H = (meta.autoOrient?.height ?? meta.height) || 1;
  if (!bbox) return sharp(photo).rotate().resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  const [x0, y0, x1, y1] = bbox.every((v) => v <= 1.0001) ? [bbox[0] * W, bbox[1] * H, bbox[2] * W, bbox[3] * H] : bbox;
  let region = { left: 0, top: 0, width: W, height: H };
  if (multi) {
    const pw = (x1 - x0) * 0.2;
    const ph = (y1 - y0) * 0.2;
    const left = Math.max(0, Math.floor(x0 - pw));
    const top = Math.max(0, Math.floor(y0 - ph));
    region = { left, top, width: Math.max(1, Math.min(W, Math.ceil(x1 + pw)) - left), height: Math.max(1, Math.min(H, Math.ceil(y1 + ph)) - top) };
  }
  const stroke = Math.max(3, Math.round(Math.max(region.width, region.height) / 150));
  const rect = `<svg xmlns="http://www.w3.org/2000/svg" width="${region.width}" height="${region.height}"><rect x="${x0 - region.left}" y="${y0 - region.top}" width="${x1 - x0}" height="${y1 - y0}" fill="none" stroke="#ff0000" stroke-width="${stroke}"/></svg>`;
  const marked = await sharp(photo).rotate().extract(region).composite([{ input: Buffer.from(rect) }]).png().toBuffer();
  return sharp(marked).resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
}

/**
 * Not enough information to rebuild the garment faithfully: it is cut by the frame on two or more
 * sides (the model would have to invent the missing parts) or the photo of it is tiny.
 */
export function insufficientPhoto(bbox: [number, number, number, number] | null, category: string, cutoutSize: { width: number; height: number }): string | null {
  if (Math.max(cutoutSize.width, cutoutSize.height) < 220) return 'La prenda sale muy pequeña en la foto: haz otra más cerca para reconstruirla sin inventar detalles.';
  if (!bbox || !['top', 'bottom', 'one_piece', 'outerwear'].includes(category)) return null;
  const edge = 0.006;
  const cut = [bbox[0] <= edge, bbox[1] <= edge, bbox[2] >= 1 - edge, bbox[3] >= 1 - edge].filter(Boolean).length;
  return cut >= 2 ? 'La prenda sale cortada por los bordes de la foto: haz otra con la prenda entera para no inventar las partes que no se ven.' : null;
}

/**
 * The in-process queue (one API process, jobs kept in memory) loses the jobs that were running when the
 * API stopped: they stayed "generating" forever, and the garment with them (74 such jobs on 2026-11-29,
 * the oldest from 25/11). At start, jobs still waiting their turn and recent running ones (≤ 2 h, someone
 * may be waiting) go back to the queue; older running ones are closed as failed with a message, so nothing
 * shows "Creando foto…" forever. A job that only waited is never failed: with max-quality photos (minutes
 * each) a whole wardrobe can wait longer than 2 h. Needs the
 * table owner's connection (DATABASE_ADMIN_URL): it looks at every user's jobs.
 */
export async function recoverInterruptedJobs(ctx: AppContext): Promise<{ requeued: number; failed: number }> {
  if (!ctx.cfg.DATABASE_ADMIN_URL) return { requeued: 0, failed: 0 };
  const client = new pg.Client({ connectionString: ctx.cfg.DATABASE_ADMIN_URL });
  await client.connect();
  try {
    const failed = await client.query(
      `update catalog_photo_jobs
          set status = 'failed', stage = null, finished_at = now(),
              error = 'Se interrumpió al reiniciarse el servidor.',
              message = 'Se interrumpió al reiniciarse el servidor. Vuelve a intentarlo desde la prenda.'
        where status in ('searching', 'generating') and updated_at < now() - interval '2 hours'`,
    );
    const recent = await client.query<{ id: string; user_id: string; search: JobRow['search'] }>(
      `update catalog_photo_jobs set status = 'queued', stage = '{"step": 0, "total": 3, "label": "En cola…"}'::jsonb
        where status in ('queued', 'searching', 'generating') returning id, user_id, search`,
    );
    for (const r of recent.rows) await ctx.queue.enqueueCatalogPhoto({ catalogPhotoId: r.id, userId: r.user_id, quality: jobQuality(r) });
    return { requeued: recent.rowCount ?? 0, failed: failed.rowCount ?? 0 };
  } finally {
    await client.end();
  }
}

/** Worker: one catalogue-photo job end to end. */
export async function processCatalogPhoto(ctx: AppContext, job: CatalogPhotoJob, attempt: AttemptInfo = { attempt: 1, isLastAttempt: true }): Promise<void> {
  // Atomic claim: only one worker takes a queued job (a stalled one is taken again after 20 min).
  const claimed = await withUser(ctx.db, job.userId, (trx) =>
    trx
      .updateTable('catalog_photo_jobs')
      .set({ attempts: sql`attempts + 1`, status: sql`case when mode = 'generate' then 'generating' else 'searching' end`, stage: JSON.stringify({ step: 1, total: 3, label: 'Preparando…' }) })
      .where('id', '=', job.catalogPhotoId)
      .where((eb) => eb.or([eb('status', '=', 'queued'), eb.and([eb('status', 'in', ['searching', 'generating']), eb('updated_at', '<', sql<Date>`now() - interval '20 minutes'`)])]))
      .returning('id')
      .executeTakeFirst(),
  );
  if (!claimed) return;
  try {
    await run(ctx, job.userId, job.catalogPhotoId);
  } catch (e) {
    const retryable = !(e instanceof GenerationError || e instanceof SearchError) || e.retryable;
    if (retryable && !attempt.isLastAttempt) {
      await update(ctx, job.userId, job.catalogPhotoId, { status: 'queued', stage: { step: 0, total: 3, label: 'Reintentando…' } });
      throw e;
    }
    await update(ctx, job.userId, job.catalogPhotoId, { status: 'failed', error: e instanceof Error ? e.message.slice(0, 300) : 'Error preparando la foto de catálogo.', finished_at: new Date() });
    businessEvents.inc({ event: 'catalog_photo', outcome: 'failed' });
  }
}

async function run(ctx: AppContext, userId: string, id: string) {
  const m = await loadMaterial(ctx, userId, id);
  if (!m) {
    await update(ctx, userId, id, { status: 'failed', error: 'La foto de la prenda ya no existe.', finished_at: new Date() });
    return;
  }
  const mode = m.job.mode as 'auto' | 'search' | 'generate';
  const providers: CatalogProviderStateDto[] = [];
  let recognised: Recognised = { brand: null, text: null, references: [] };
  let matches: StoredMatch[] = [];
  if (mode !== 'generate') {
    await update(ctx, userId, id, { status: 'searching', stage: { step: 1, total: 3, label: 'Buscando la foto oficial de la prenda…' } });
    ({ recognised, matches } = await searchOfficial(ctx, userId, m, providers));
  } else {
    recognised = ((m.job.search as SearchState).recognised as Recognised) ?? recognised;
    matches = (m.job.candidates as unknown as StoredMatch[]) ?? [];
    providers.push(...((m.job.search as SearchState).providers ?? []));
  }
  // Regenerating keeps the official photo the user may have confirmed before.
  const official = (mode === 'generate' ? matches.find((x) => x.id === m.job.official_match_id) : undefined) ?? pickOfficial(matches);
  await update(ctx, userId, id, { search: { ...(m.job.search as object), providers, recognised }, candidates: matches, official_match_id: official?.id ?? null });
  if (!(await stillWanted(ctx, userId, id))) return;

  const needGeneration = mode === 'generate' || (mode === 'auto' && !official);
  if (!needGeneration) {
    const message = official
      ? `Hemos encontrado tu prenda en ${official.retailer ?? official.domain ?? 'una tienda'}. Compárala con tu foto y confirma.`
      : matches.length
        ? 'Hay productos parecidos, pero ninguno verificado como el mismo. Revisa las alternativas.'
        : 'No hemos encontrado la foto oficial de esta prenda.';
    await update(ctx, userId, id, { status: 'ready', stage: null, message, finished_at: new Date() });
    businessEvents.inc({ event: 'catalog_photo', outcome: official ? 'official' : 'no_match' });
    await settleGarmentPhoto(ctx, userId, id, ((m.job.generation as GenerationState) ?? {}).preview?.imageId ?? null).catch(() => undefined);
    return;
  }
  await generate(ctx, userId, m, recognised, matches, official);
}

function pickOfficial(matches: StoredMatch[]): StoredMatch | null {
  const usable = matches.filter((x) => x.verdict === 'exact' && x.usage !== 'reference_only');
  usable.sort((a, b) => Number(b.studioLike) - Number(a.studioLike) || b.similarity - a.similarity);
  return usable[0] ?? null;
}

// --- search -----------------------------------------------------------------

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

async function searchOfficial(ctx: AppContext, userId: string, m: Material, providers: CatalogProviderStateDto[]): Promise<{ recognised: Recognised; matches: StoredMatch[] }> {
  let recognised: Recognised = { brand: null, text: null, references: [] };
  const all: WebCandidate[] = [];
  // 1) Authorised catalogues (licensed images, no external call).
  if (m.embedding) {
    const found = await withUser(ctx.db, userId, async (trx) => {
      const near = await nearestProducts(trx, m.embedding!, 8, m.desc.category);
      if (!near.length) return [];
      const rows = await trx
        .selectFrom('catalog_products as p')
        .innerJoin('retailers as r', 'r.id', 'p.retailer_id')
        .innerJoin('product_images as i', (j) => j.onRef('i.product_id', '=', 'p.id').on('i.license', '=', 'licensed'))
        .select(['p.id', 'p.title', 'p.brand', 'p.product_url', 'r.name as retailer', 'i.url as image_url', 'i.position'])
        .where('p.id', 'in', near.map((n) => n.id))
        .orderBy('i.position')
        .execute();
      return near
        .map((n, i) => {
          const r = rows.find((x) => x.id === n.id);
          return r
            ? ({ provider: 'catalog', query: 'catalog', rank: i + 1, title: r.title, pageUrl: r.product_url, imageUrl: r.image_url, thumbnailUrl: r.image_url, source: r.retailer, brand: r.brand, price: null, exactImage: false, catalogProductId: r.id } satisfies WebCandidate)
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => !!x);
    });
    all.push(...found);
    providers.push({ id: 'catalog', label: 'Catálogos autorizados', status: found.length ? 'ok' : 'no_results', message: found.length ? null : 'Sin productos parecidos en los catálogos conectados.' });
  }
  // The local catalogue needs only the embedding. With no candidates and no
  // permitted web search the automatic job will draw a studio photo. Overlap
  // its existing description with OCR, never speculate for search-only jobs.
  const web = m.consents.external && ctx.catalogPhoto.search.some((p) => p.configured);
  if (!all.length && !web && m.job.mode === 'auto' && m.consents.generation &&
      ctx.cfg.CATALOG_STUDIO_PROMPT === 'studio' && (!m.vlm || m.vlm.name === m.vlm.description) &&
      localVlm(ctx) && await stillWanted(ctx, userId, m.job.id)) {
    m.descriptionTask = timed(() => describeFully(ctx, m).catch(() => null));
  }
  try {
    recognised = recognise((await ctx.vision.ocr(m.crop, 'image/jpeg')).lines);
  } catch {
    /* OCR is a hint only */
  }
  // 2) Internet (reverse image search), with the user's consent.
  const queries = ctx.cfg.CATALOG_SEARCH_QUERIES.split(',').map((q) => q.trim()).filter((q): q is 'crop' | 'full' => q === 'crop' || q === 'full');
  for (const p of ctx.catalogPhoto.search) {
    if (!p.configured) {
      providers.push({ id: p.id, label: p.label, status: 'not_configured', message: `Falta ${p.requires.join(', ')} en el servidor.` });
      continue;
    }
    if (!m.consents.external) {
      providers.push({ id: p.id, label: p.label, status: 'no_consent', message: 'Activa «Buscar mis prendas en Internet» para usar este buscador.' });
      continue;
    }
    const states: string[] = [];
    for (const q of queries) {
      const image = q === 'crop' ? m.crop : m.photo;
      const key = `${p.id}:${q}:${sha(image)}`;
      const cached = await withUser(ctx.db, userId, (trx) =>
        trx.selectFrom('visual_search_cache').select(['response']).where('key', '=', key).where('created_at', '>', sql<Date>`now() - make_interval(days => ${ctx.cfg.CATALOG_SEARCH_CACHE_DAYS})`).executeTakeFirst(),
      );
      if (cached) {
        all.push(...((cached.response as { candidates?: WebCandidate[] }).candidates ?? []));
        states.push('cached');
        continue;
      }
      const blocked = await withUser(ctx.db, userId, (trx) => allowance(ctx, trx, 'search', p.costCents));
      if (blocked) {
        states.push(`limit:${blocked}`);
        continue;
      }
      try {
        let out;
        try {
          out = await p.search(image, { query: q, text: recognised.brand });
        } finally {
          // Counted even when the answer could not be used: the provider may have billed it.
          await recordUsage(ctx, userId, p.id, p.costCents);
        }
        all.push(...out.candidates);
        await withUser(ctx.db, userId, (trx) =>
          trx
            .insertInto('visual_search_cache')
            .values({ user_id: userId, key, provider: p.id, response: JSON.stringify({ candidates: out.candidates, hints: out.hints }) })
            .onConflict((oc) => oc.columns(['user_id', 'key']).doUpdateSet({ response: JSON.stringify({ candidates: out.candidates, hints: out.hints }), created_at: new Date() }))
            .execute(),
        );
        states.push(out.candidates.length ? 'ok' : 'no_results');
      } catch (e) {
        states.push(`error:${(e as Error).message}`);
      }
    }
    const err = states.find((s) => s.startsWith('error:'));
    const lim = states.find((s) => s.startsWith('limit:'));
    const status: CatalogProviderStateDto['status'] = states.includes('ok') ? 'ok' : states.includes('cached') ? 'cached' : err ? 'error' : lim ? 'limit' : 'no_results';
    providers.push({ id: p.id, label: p.label, status, message: status === 'error' ? err!.slice(6, 200) : status === 'limit' ? lim!.slice(6) : null });
  }
  const merged = mergeCandidates(all, recognised).slice(0, VERIFY_MAX);
  const matches: StoredMatch[] = [];
  for (const c of merged) {
    const verified = await verifyCandidate(ctx, m, c, recognised.text);
    if (verified) matches.push(verified);
  }
  matches.sort((a, b) => Number(b.verdict === 'exact') - Number(a.verdict === 'exact') || b.similarity - a.similarity);
  return { recognised, matches };
}

const fetchOpts = (cfg: Config, maxBytes: number) => ({ userAgent: cfg.LINK_IMPORT_USER_AGENT, timeoutMs: cfg.LINK_IMPORT_TIMEOUT_MS, maxBytes, allowPrivate: cfg.LINK_IMPORT_ALLOW_PRIVATE });

/** Downloads a candidate's photos, reads its store page when allowed and checks it against the garment. */
async function verifyCandidate(ctx: AppContext, m: Material, c: MergedCandidate, recognisedText: string | null): Promise<StoredMatch | null> {
  const images: string[] = [];
  if (c.imageUrl) images.push(c.imageUrl);
  let title = c.title;
  let brand = c.brand;
  // Store page: structured data gives the official photos (often the studio one), brand and colour.
  if (c.pageUrl && c.provider !== 'catalog') {
    try {
      const page = await safeFetch(c.pageUrl, { ...fetchOpts(ctx.cfg, ctx.cfg.LINK_IMPORT_MAX_BYTES), respectRobots: true });
      const x = extractFromHtml(page.body, page.finalUrl);
      if (!x.looksBlocked && x.isProductPage) {
        title = x.title?.value ?? title;
        brand = x.brand?.value ?? brand;
        for (const u of x.images?.value ?? []) if (!images.includes(u)) images.push(u);
      }
    } catch {
      /* many stores block server reads (robots/anti-bot): the search result's photo is used */
    }
  }
  if (!images.length && c.thumbnailUrl) images.push(c.thumbnailUrl);
  let best: { url: string; check: CatalogCheckResult } | null = null;
  for (const url of images.slice(0, 4)) {
    let bytes: Buffer;
    try {
      bytes = (await safeFetch(url, { ...fetchOpts(ctx.cfg, 8_000_000), allowedContentTypes: /^image\//, accept: 'image/*', respectRobots: false })).raw;
    } catch {
      continue;
    }
    let check: CatalogCheckResult;
    try {
      check = await ctx.vision.catalogCheck(m.cutout, bytes, { kind: 'official', category: m.desc.category, subcategory: m.desc.subcategory });
    } catch {
      continue;
    }
    const rank = (k: CatalogCheckResult) => k.fidelity.similarity + (studio(k) ? 0.05 : 0);
    if (!best || rank(check) > rank(best.check)) best = { url, check };
  }
  if (!best) return null;
  const f = best.check.fidelity;
  // The brand the store page declares must match the garment's brand or what its label says.
  const pageBrandMatch = !!brand && ((!!m.desc.brand && brand.toLowerCase().includes(m.desc.brand.toLowerCase())) || textOnLabelMatches(labelWords(recognisedText), `${brand} ${title ?? ''}`));
  const v = judgeMatch(
    { ...c, brandMatch: c.brandMatch || pageBrandMatch },
    { similarity: f.similarity, sameCategory: f.same_category, colorOk: !f.codes.includes('color'), textMatch: f.text_match, studioLike: studio(best.check) },
    { exact: ctx.cfg.OFFICIAL_PHOTO_EXACT_SIMILARITY, possible: ctx.cfg.OFFICIAL_PHOTO_POSSIBLE_SIMILARITY },
  );
  if (v.verdict === 'rejected') return null;
  return {
    id: sha(c.key).slice(0, 16),
    provider: c.provider,
    verdict: v.verdict,
    title,
    brand: brand ?? (c.retailerId ? c.retailerName : null),
    retailer: c.retailerName,
    retailerId: c.retailerId,
    domain: c.domain,
    pageUrl: c.pageUrl,
    imageUrl: best.url,
    price: c.price,
    similarity: Math.round(f.similarity * 1000) / 1000,
    evidence: v.evidence,
    doubts: v.doubts,
    usage: c.provider === 'catalog' ? 'licensed' : ctx.cfg.OFFICIAL_PHOTO_WEB_IMAGES === 'link_preview' ? 'link_preview' : 'reference_only',
    studioLike: studio(best.check),
    ...(c.catalogProductId ? { catalogProductId: c.catalogProductId } : {}),
  };
}

/** A catalogue-like photo: plain light background, the garment alone and whole, nobody wearing it. */
const studio = (k: CatalogCheckResult) => !k.presentation.codes.some((c) => ['background', 'cropped', 'worn', 'multiple'].includes(c));

// --- generation -------------------------------------------------------------

/** Stores a packshot for the garment the job belongs to *now* (the detection may have been accepted meanwhile). */
/**
 * The complete description of the garment by the local vision-language model (the same detection as a
 * multi-garment import: name, description of every part, length, sleeves, closures…), the item whose box
 * overlaps this garment's the most. Null when the model is unavailable or finds nothing.
 */
async function describeFully(ctx: AppContext, m: Material): Promise<NonNullable<Material['vlm']> | null> {
  const vlm = localVlm(ctx);
  if (!vlm) return null;
  const ahead = descriptionsAhead.get(m.job.source_image_id);
  descriptionsAhead.delete(m.job.source_image_id);
  const found = await (ahead ?? vlm.garments(m.multiInPhoto ? await studioInput(m.photo, null, false) : m.generatorInput));
  if (!found?.length) return null;
  const area = (b: [number, number, number, number]) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const overlap = (a: [number, number, number, number], b: [number, number, number, number]) => {
    const inter = area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
    return inter / (area(a) + area(b) - inter || 1);
  };
  const box = m.bbox && m.bbox.every((v) => v <= 1.0001) ? m.bbox : null;
  const best = [...found].sort((a, b) => (box ? overlap(b.box, box) - overlap(a.box, box) : area(b.box) - area(a.box)))[0]!;
  if (box && overlap(best.box, box) < 0.2 && m.multiInPhoto) return null;
  return { name: best.name, nameEs: best.nameEs, description: best.description, visible: best.visible, category: best.category, attributes: best.attributes ?? null };
}

/**
 * The garment's photo once its studio photo is settled (quick import: the garment exists while the
 * photo is being made). A studio photo that passed every check replaces it with no extra tap (the user's
 * own photo is kept and can be chosen back); otherwise an unchecked express preview shown meanwhile
 * gives way to the user's own photo, and the studio photo waits for the user in the garment's screen. With no
 * final photo to judge (`previewId` null: the generator failed) the garment keeps its preview.
 */
async function settleGarmentPhoto(ctx: AppContext, userId: string, jobId: string, previewId: string | null): Promise<void> {
  await withUser(ctx.db, userId, async (trx) => {
    const job = await trx.selectFrom('catalog_photo_jobs').selectAll().where('id', '=', jobId).executeTakeFirst();
    if (!job?.garment_id || job.choice) return;
    const gen = (job.generation as GenerationState) ?? {};
    // A photo made again on request is compared and chosen by the user; a garment's first one is applied.
    if (job.trigger !== 'regenerate' && job.status === 'ready' && gen.passed && job.generated_image_id && !job.official_match_id) {
      await choose(ctx, trx, userId, job.id, { choice: 'generated' });
      return;
    }
    if (previewId) {
      await trx
        .updateTable('garments')
        .set({ primary_image_id: job.cutout_image_id ?? job.source_image_id })
        .where('id', '=', job.garment_id)
        .where('primary_image_id', '=', previewId)
        .execute();
    }
  });
}

/**
 * A studio photo just drawn, shown at once as the job's preview while it is checked (~25 s on the cloud's
 * CPU, where the user used to wait for it): on its studio grey, uncut, as the app already shows a preview it
 * could not cut, and labelled a preview there. It replaces the express one, on the garment too when the
 * garment shows it (quick import). The checked photo, cut out and colour-matched, takes its place when it
 * passes; otherwise settleGarmentPhoto puts the user's photo back, as for any preview.
 */
async function showUnchecked(ctx: AppContext, userId: string, jobId: string, image: Buffer, model: string, previous: StoredPreview | null, info: Pick<StoredPreview, 'ms' | 'generationMs' | 'name'>): Promise<StoredPreview | null> {
  return (await replacePreview(ctx, userId, jobId, image, { model, ...info })) ?? previous;
}

async function storePackshot(ctx: AppContext, userId: string, jobId: string, m: Material, image: Buffer, model: string): Promise<string> {
  return withUser(ctx.db, userId, async (trx) => {
    const fresh = await trx.selectFrom('catalog_photo_jobs').select('garment_id').where('id', '=', jobId).executeTakeFirst();
    return storeGenerated(ctx, trx, userId, image, 'studio', { model, garmentId: fresh?.garment_id ?? m.job.garment_id, parentImageId: m.job.source_image_id });
  });
}

/** The instruction for the generator: studio photo first (default) or the earlier white packshot. */
function studioPrompt(ctx: AppContext, desc: GarmentDescription, multi: boolean, corrections: string[] = [], name: GarmentName | null = null, description: string | null = null, partial = false, fixes: string[] = [], traits: { length?: string | null; topHandle?: boolean | null; detailReference?: boolean } = {}) {
  // fidelity: colours, mixes of colours, prints and logos copied as the photo shows them (the final photo).
  if (ctx.cfg.CATALOG_STUDIO_PROMPT === 'studio') return buildStudioPrompt(desc, { multi, corrections, name, description, partial, fixes, fidelity: true, ...traits });
  const prompt = buildPackshotPrompt(desc, corrections);
  if (multi) prompt.prompt += ' The photograph shows several items: use ONLY this garment and ignore the others.';
  return prompt;
}

const CATEGORIES = new Set(['top', 'bottom', 'one_piece', 'outerwear', 'footwear', 'accessory']);

/**
 * Why a detected region is not rebuilt, from the namer's answer; null when it is. Only something that
 * is not clothing: a garment seen in part is completed from its description (see `partial`).
 */
export function unclearDetection(name: GarmentName): string | null {
  if (name.category === 'not_clothing') return 'Esto no parece una prenda ni un complemento. Si lo es, haz una foto de ella sola.';
  return null;
}

/**
 * What the check compares against. A studio photo is checked as such (cut out after generation, its
 * grey background allowed), and the expected type is the namer's when it gives one of ours: the
 * classifier took a plaid skirt for a scarf, and the generated skirt would then fail as "another type".
 */
export function checkTarget(ctx: Pick<AppContext, 'cfg'>, m: Pick<Material, 'desc'>, name: GarmentName | null): { kind: 'generated' | 'studio'; category: string | null; subcategory: string | null } {
  if (ctx.cfg.CATALOG_STUDIO_PROMPT !== 'studio') return { kind: 'generated', category: m.desc.category, subcategory: m.desc.subcategory };
  // The namer's six coarse categories and the app's taxonomy differ at the edges (a cardigan is a "top"
  // for the classifier and often "outerwear" for the namer; it has no "swimwear"). When they disagree,
  // one of the two is wrong and we cannot tell which: the type comparison is skipped (similarity,
  // colours, pattern and texture still apply) instead of failing every attempt on "type".
  if (name && CATEGORIES.has(name.category) && name.category !== m.desc.category) return { kind: 'studio', category: null, subcategory: null };
  // A type the vision service's classifier does not have (socks) cannot be compared either.
  if (getSubcategory(m.desc.subcategory)?.classified === false) return { kind: 'studio', category: null, subcategory: null };
  return { kind: 'studio', category: m.desc.category, subcategory: m.desc.subcategory };
}

/**
 * Socks, shoes, gloves and earrings come in twos. The vision service allows for it only when it is told
 * the category, which `checkTarget` leaves out for socks or when the two readings disagree: each good
 * photo of a pair was then drawn three times. Another garment in the photo has its own code.
 */
export function allowPair(check: CatalogCheckResult, m: Pick<Material, 'desc'>, name: Pick<GarmentName, 'category'> | null): CatalogCheckResult {
  const p = check.presentation;
  const at = p.codes.indexOf('multiple');
  if (at < 0 || (p.components ?? 0) > 2 || ![m.desc.category, name?.category].some((c) => c === 'footwear' || c === 'accessory')) return check;
  const codes = p.codes.filter((_, i) => i !== at);
  return { ...check, presentation: { ...p, codes, reasons: p.reasons.filter((_, i) => i !== at), passed: !codes.length } };
}

/**
 * Whether the garment's name says it is light (white, cream, light grey, beige…): its colour must not be
 * darkened to what a dim photo measures. "Light blue jeans" are light; "lightweight" says nothing.
 */
export function namedLight(name: string | null | undefined): boolean {
  if (!name) return false;
  const n = name.toLowerCase();
  if (/\b(black|navy|charcoal|dark|deep|midnight|espresso|chocolate|burgundy|maroon)\b/.test(n)) return false;
  return /\b(white|off-white|cream|ivory|ecru|light|pale|beige|oatmeal|sand|stone|bone|natural|pastel|silver)\b/.test(n);
}

/** A promise's value and how long it took (for the attempt's timings). */
async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t0 = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - t0 };
}

/** What a studio photo (or a cutout, laid on the studio grey) shows, named by the local vision-language model; null if unavailable. */
async function identifyShown(ctx: AppContext, image: Buffer): Promise<GarmentName | null> {
  const vlm = localVlm(ctx);
  if (!vlm) return null;
  const onGrey = await sharp(image).flatten({ background: '#e8e8e8' }).jpeg({ quality: 90 }).toBuffer().catch(() => null);
  return onGrey ? vlm.identify(onGrey) : null;
}

/**
 * The second look: the vision-language model compares the user's photo (the garment marked in red) with
 * the studio cutout and lists what differs (length, cut, invented laces or logos, a lost hood); null if
 * it cannot tell.
 */
async function verifyShown(ctx: AppContext, m: Material, name: GarmentName, partial: boolean, cutout: Buffer): Promise<StudioVerdict | null> {
  const vlm = localVlm(ctx);
  const original = attributesOf(m.vlm?.attributes);
  // Without the detection's attributes the server reads them from the marked photo, which needs a box.
  if (!vlm || (!original && m.multiInPhoto && !m.bbox)) return null;
  // The cutout itself (PNG with alpha): the server measures the item's shape on it (the length of shorts).
  const marked = await markGarment(m.photo, m.bbox, m.multiInPhoto).catch(() => null);
  // Cut by the top or bottom of the photo, its length was not seen (a trench coat framed at the hips).
  const lengthUnseen = !!m.bbox && (m.bbox[1] <= 0.01 || m.bbox[3] >= 0.99);
  return marked ? vlm.verify(marked, cutout, { name: name.name, category: name.category, partial, lengthUnseen, original }) : null;
}

/** The local MLX server, whose vision-language model finds, names and describes garments; null if not configured. */
export function localVlm(ctx: Pick<AppContext, 'catalogPhoto'>): MlxPackshot | null {
  const vlm = ctx.catalogPhoto.vlm ?? ctx.catalogPhoto.generators.find((g): g is MlxPackshot => g instanceof MlxPackshot);
  return vlm?.configured ? vlm : null;
}

/** The garment's shop-style name from the local MLX server's vision-language model, or null. */
async function nameGarment(ctx: AppContext, m: Material): Promise<GarmentName | null> {
  const namer = localVlm(ctx);
  // Several garments but no box (a garment re-cut by hand has no detection): nothing to point the
  // namer at, so the classifier's description is kept.
  if (!namer || (m.multiInPhoto && !m.bbox)) return null;
  try {
    return await namer.describe(await markGarment(m.photo, m.bbox, m.multiInPhoto));
  } catch {
    return null;
  }
}

/**
 * Worth another attempt, but no reason to leave the garment without its studio photo after the last one: it
 * is the user's garment (a pair of socks counted as "more than one item"). Another garment, or a person or
 * clothes added to it, still wait for the user.
 */
const PRESENTATION_ONLY = new Set(['multiple', 'background', 'cropped']);

async function generate(ctx: AppContext, userId: string, m: Material, recognised: Recognised, matches: StoredMatch[], official: StoredMatch | null) {
  const id = m.job.id;
  // The express preview, then each photo drawn here while it is checked (showUnchecked).
  let preview = ((m.job.generation as GenerationState) ?? {}).preview ?? null;
  const finish = async (status: 'ready' | 'needs_user', message: string, generation: GenerationState) => {
    // As stored, not as this job read it: the express preview is replaced by its cutout meanwhile.
    const row = await withUser(ctx.db, userId, (trx) => trx.selectFrom('catalog_photo_jobs').select('generation').where('id', '=', id).executeTakeFirst());
    preview = (row?.generation as GenerationState | null)?.preview ?? null;
    if (!(await update(ctx, userId, id, { status, stage: null, message, generation: { ...generation, preview }, finished_at: new Date() }))) return;
    businessEvents.inc({ event: 'catalog_photo', outcome: status });
    await settleGarmentPhoto(ctx, userId, id, judged(generation) ? (preview?.imageId ?? null) : null).catch(() => undefined);
  };
  const hasOfficial = !!official || matches.some((x) => x.usage !== 'reference_only');
  if (!m.consents.generation) {
    await finish(hasOfficial ? 'ready' : 'needs_user', `${hasOfficial ? 'Hay fotos de tienda para comparar. ' : ''}Para crear una foto de catálogo con IA, activa «Imágenes generadas con IA» en Privacidad.`, { skipped: 'no_consent' });
    return;
  }
  const meta = await sharp(m.cutout).metadata();
  const studio = ctx.cfg.CATALOG_STUDIO_PROMPT === 'studio';
  const forced = !!(m.job.search as { input?: JobInput }).input?.force;
  const cut = insufficientPhoto(m.bbox, m.desc.category, { width: meta.width ?? 0, height: meta.height ?? 0 });
  // The studio flow rebuilds a garment that is cut by the frame, small, worn or covered from its
  // description, as Alta does (a hoodie seen only by its hood comes out whole); the packshot flow asks
  // for another photo.
  const insufficient = studio || forced ? null : cut;
  if (insufficient) {
    await finish('needs_user', insufficient, { skipped: 'insufficient_photo' });
    return;
  }
  const available: PackshotGenerator[] = [];
  for (const g of ctx.catalogPhoto.generators) if (await g.available().catch(() => false)) available.push(g);
  // Max quality (asked for, and this server has it and it answers): Qwen-Image-Edit makes the first
  // attempt(s); a photo that still fails a serious check is made again by the usual generators.
  const maxGen = jobQuality(m.job) === 'max' && ctx.catalogPhoto.maxQuality && (await ctx.catalogPhoto.maxQuality.available().catch(() => false)) ? ctx.catalogPhoto.maxQuality : null;
  if (!available.length && !maxGen) {
    const missing = ctx.catalogPhoto.generators.filter((g) => !g.configured).flatMap((g) => g.requires);
    await finish(hasOfficial ? 'ready' : 'needs_user', `No hay ningún generador de imágenes disponible en el servidor${missing.length ? ` (faltan ${missing.join(', ')})` : ''}.`, { skipped: 'no_generator' });
    return;
  }
  const desc: GarmentDescription = { ...m.desc, brand: m.desc.brand ?? official?.brand ?? recognised.brand, text: recognised.text && recognised.text.length <= 40 ? recognised.text : null };
  // The garment as the vision-language model saw it: at import, in the whole photo (name, description
  // of the complete item, partly visible?), or now, from the marked region (~1 s). The editor draws
  // what the prompt names and describes, and the classifier's label is often wrong.
  // The express preview only needed the garment's name: the final photo needs the whole description
  // (closures, trims, prints, colour of every part) and the attributes the checks compare. So does a
  // photo regenerated from the garment (no detection): with its name alone ("blue and white high top
  // sneakers") klein drew navy canvas boots for white leather sneakers with light blue suede.
  let describeMs: number | undefined;
  if (studio && (!m.vlm || m.vlm.description === m.vlm.name)) {
    await update(ctx, userId, id, { status: 'generating', stage: { step: 2, total: 3, label: 'Estudiando cada detalle de tu prenda…' } });
    const description = await (m.descriptionTask ?? timed(() => describeFully(ctx, m).catch(() => null)));
    const full = description.value;
    describeMs = description.ms;
    if (full) {
      m.vlm = full;
      await withUser(ctx.db, userId, (trx) =>
        m.job.detection_id
          ? trx.updateTable('import_detections').set({ predicted: sql`jsonb_set(predicted, '{vlm}', ${JSON.stringify(full)}::jsonb)` }).where('id', '=', m.job.detection_id).execute()
          : Promise.resolve([]),
      ).catch(() => undefined);
    }
  }
  const name: GarmentName | null = !studio
    ? null
    : m.vlm
      ? { name: m.vlm.name, colour: '', category: m.vlm.category || m.desc.category, whole: m.vlm.visible !== 'partial' }
      : await nameGarment(ctx, m);
  const description = studio ? (m.vlm?.description ?? null) : null;
  // Part of the garment is hidden: cut by the frame (not merely small) or, as the model saw it, worn or covered.
  const partial = studio && ((!!cut && cut.includes('cortada')) || (!!name && !name.whole));
  const located = m.multiInPhoto && !!m.bbox; // several garments, and we know where this one is
  const unclear = !forced && name ? unclearDetection(name) : null;
  if (unclear) {
    await finish('needs_user', unclear, { skipped: 'insufficient_photo', name });
    return;
  }
  const prevAttempts = ((m.job.generation as GenerationState)?.attempts ?? []).length;
  const attempts: StoredAttempt[] = [];
  let corrections: string[] = [];
  let fixes: string[] = [];
  let best: { attempt: StoredAttempt; check: CatalogCheckResult; image: Buffer; model: string; score: number } | null = null;
  // Providers that cannot serve this job (a non-retryable error, a spent daily quota or budget).
  const unusable = new Set<PackshotGenerator['id']>();
  let unchecked: { image: Buffer; model: string; n: number; ms: number; provider: PackshotGenerator['id'] } | null = null;
  const total = ctx.cfg.PACKSHOT_MAX_ATTEMPTS;
  for (let n = 1; n <= total; n++) {
    if (!(await stillWanted(ctx, userId, id))) return;
    const maxTurn = !!maxGen && n <= ctx.cfg.PACKSHOT_MAX_QUALITY_ATTEMPTS && !unusable.has(maxGen.id);
    const pool = available.filter((g) => !unusable.has(g.id));
    if (!pool.length && !maxTurn) break;
    const [primary, fallback] = pool as [PackshotGenerator, PackshotGenerator | undefined];
    // The fallback provider (a larger model: Qwen-Image-Edit in ComfyUI behind klein in MLX) takes the
    // last attempt, and takes over at once when the small local model drew another kind of item: klein
    // does not know rare garments (it drew a tailcoat as a jacket with trousers, however described).
    // FASHN or fal.ai are no weaker than what follows them, so they keep their attempts.
    const escalate = !!fallback && (n === total || (primary.id === 'mlx' && corrections.includes('identity')));
    const gen = maxTurn ? maxGen! : escalate ? fallback! : primary;
    // The editor keeps drawing another item or other details (a tailcoat as a suit): the last attempt
    // cleans the garment's own cutout instead, which keeps its real shape. Not for a garment seen in part
    // (its cutout lacks what is hidden) nor when a hosted provider (FASHN, fal) is doing the work.
    // Only for an item nobody wears (laid out, hanging, displayed) and seen whole: the cutout of a worn
    // item is shaped by the body (socks and tights came out as lumpy tubes).
    const laidOut = attributesOf(m.vlm?.attributes)?.worn === false;
    // Only when it drew another kind of item: for details (a handle, a hatband) the restored cutouts were
    // no better in the blind check, and a cutout in pieces is refused by the server.
    let restoring = studio && gen.id === 'mlx' && n === total && n > 1 && !partial && !!name && laidOut && corrections.includes('identity');
    const label = maxTurn
      ? `Creando la foto en máxima calidad (unos ${ctx.cfg.PACKSHOT_MAX_QUALITY_MINUTES} min)…`
      : n === 1
        ? preview
          ? 'Creando la foto final en alta calidad…'
          : 'Creando la foto de estudio de tu prenda…'
        : `Mejorando la foto (intento ${n} de ${total})…`;
    await update(ctx, userId, id, { status: 'generating', stage: { step: 2, total: 3, label } });
    const blocked = await withUser(ctx.db, userId, (trx) => allowance(ctx, trx, 'generation', gen.estimatedCostCents, gen.id === 'mlx' || gen.id === 'comfy'));
    if (blocked) {
      // A paid provider's limit or budget does not stop the free local ones (they have their own quota).
      attempts.push({ n: prevAttempts + n, provider: gen.id, model: gen.model, ms: 0, check: null, error: blocked, codes: [] });
      unusable.add(gen.id);
      continue;
    }
    const traits = attributesOf(m.vlm?.attributes);
    // The garment's own region at full resolution as a second reference (MLX only): logos, lettering and
    // knit or weave read at the size they are drawn.
    const detail = gen instanceof MlxPackshot && gen.usesDetail && m.bbox ? await cropAround(m.photo, m.bbox, 1536, 0.04).catch(() => null) : null;
    // Qwen-Image-Edit gets the prompt klein's final photo gets, word for word, as it was measured against
    // ALTA (docs/evidence/alta-benchmark-2026-12.md): the sentence about a close-up included, though Qwen
    // is only given the photo. Without it, or with the close-up as a second image, it has not been measured.
    const mlxGen = available.find((g): g is MlxPackshot => g instanceof MlxPackshot);
    const asKlein = gen === maxGen && !!mlxGen?.usesDetail && !!m.bbox;
    const prompt = studioPrompt(ctx, desc, located, corrections, name, description, partial, fixes, { length: traits?.length ?? null, topHandle: traits ? traits.top_handle : null, detailReference: !!detail || asKlein });
    const t0 = Date.now();
    let out;
    try {
      const seed = Math.floor(Math.random() * 2 ** 31);
      // The express preview is never the final photo (it is smoother and loses fine detail): the final one
      // is made at full quality, with the garment's own close-up as a second reference for its details.
      out = restoring && gen instanceof MlxPackshot ? await gen.restore({ cutout: m.cutout, name: name!.name, description, seed }).catch(() => null) : null;
      if (!out) {
        restoring = false; // not restorable (a cutout in pieces): a normal attempt
        out = await gen.generate({ photo: m.generatorInput, mime: 'image/jpeg', prompt, seed, ...(gen.canvas ?? CANVAS), detail });
        // ×2 before the checks and storing: the OCR check cannot read small lettering at 832 px (a printed
        // checklist on a tee read as no text at all, and every attempt failed), and the app shows it full width.
        if (gen.id === 'mlx' || gen === maxGen) out = { ...out, image: await upscaleStudio(out.image) };
        await recordUsage(ctx, userId, gen.id, out.costCents);
        await update(ctx, userId, id, { cost_cents: sql`cost_cents + ${out.costCents}` });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message.slice(0, 300) : 'Error del generador.';
      attempts.push({ n: prevAttempts + n, provider: gen.id, model: gen.model, ms: Date.now() - t0, check: null, error: msg, codes: [] });
      if (!(e instanceof GenerationError) || !e.retryable) unusable.add(gen.id); // this one will not work: the others go on
      continue;
    }
    // Small models lift dark fabrics (a black polo comes out grey): bring them back to the photo's lightness.
    // (A studio photo is colour-matched on its cutout by the vision check instead: this fix assumes a white background.)
    const tone = ctx.cfg.CATALOG_STUDIO_PROMPT === 'studio' ? null : await fixDarkGarmentTone(m.cutout, out.image).catch(() => null);
    if (tone) out = { ...out, image: tone.image };
    const timings: NonNullable<StoredAttempt['timings']> = { generateMs: Date.now() - t0, ...(out.seconds ? { generatorMs: Math.round(out.seconds * 1000) } : {}) };
    if (studio) preview = await showUnchecked(ctx, userId, id, out.image, out.model, preview, { ms: Date.now() - t0, generationMs: timings.generatorMs ?? null, name: name?.name ?? preview?.name ?? '' }).catch(() => preview);
    await update(ctx, userId, id, { stage: { step: 3, total: 3, label: 'Comprobando que es fiel a tu prenda…' } });
    let check: CatalogCheckResult;
    const tCheck = Date.now();
    // What the studio photo shows, named by the vision-language model (GPU) while the vision service (CPU)
    // checks it: the photo is already on the studio grey the namer is shown cutouts on.
    const identifying = studio && name && !restoring ? timed(() => identifyShown(ctx, out.image).catch(() => null)) : null;
    // And whether it is THIS garment (length, cut, other garments added), on the studio photo cut out of its
    // plain grey in a few milliseconds: it no longer waits for the vision check's cutout (~9 s on the CPU).
    const verifying =
      studio && name && !restoring && ctx.cfg.PACKSHOT_VLM_VERIFY
        ? timed(async () => verifyShown(ctx, m, name, partial, await clearStudioBackground(out!.image)).catch(() => null))
        : null;
    try {
      // The OCR comparison (~10 s on the CPU) only feeds the 'text' code: read only if it can send the photo back.
      check = await ctx.vision.catalogCheck(m.cutout, out.image, { ...checkTarget(ctx, m, name), ocr: !!recognised.text && ctx.cfg.PACKSHOT_RETRY_ON.has('text'), partial, laidOut: laidOut && !m.multiInPhoto, light: namedLight(name?.name), extraCheck: !verifying });
    } catch {
      // The image is kept (it was paid for) but unverified: the user decides, nothing is regenerated.
      unchecked = { image: out.image, model: out.model, n: prevAttempts + n, ms: Date.now() - t0, provider: gen.id };
      break;
    }
    timings.checkMs = Date.now() - tCheck;
    check = allowPair(check, m, name);
    // Is it the same kind of item? The vision-language model names what the studio photo shows and it
    // is compared with the garment's name (black heels drawn as brown loafers, shorts drawn as jeans, a
    // tailcoat drawn as an overcoat). The colour-and-texture check cannot see that.
    let problems: string[] = [];
    // The restored photo is the garment's own cutout: it is this item by construction (the namer called
    // the real tailcoat "a jacket"), so only its presentation and colours are checked.
    if (studio && name && !restoring) {
      const named = identifying ? await identifying : null;
      const shown = named?.value ?? null;
      if (named) timings.identifyMs = named.ms;
      if (shown && sameKindOfItem(name.name, shown.name, { garment: m.desc.category, shown: shown.category }) === false) {
        check = { ...check, fidelity: { ...check.fidelity, passed: false, codes: [...check.fidelity.codes, 'identity'], reasons: [...check.fidelity.reasons, `Muestra otra prenda (${shown.name}).`] } };
      } else if (verifying) {
        // Same kind of item: does it look like THIS one (length, cut, details)? What differs goes, as
        // the look it must have, into the next attempt's prompt.
        const verified = await verifying;
        const verdict = verified.value;
        timings.verifyMs = verified.ms;
        if (verdict && !verdict.ok) {
          // Another kind of item, or a whole other garment drawn with it (a tailcoat as a suit with
          // trousers), counts as identity: only that sends the last attempt to the restored cutout.
          const identity = verdict.problems.some((p) => /^(another kind|tails missing|other garments added)/.test(p));
          check = { ...check, fidelity: { ...check.fidelity, passed: false, codes: [...check.fidelity.codes, identity ? 'identity' : 'details'], reasons: [...check.fidelity.reasons, identity ? 'Muestra otra prenda.' : 'No coincide del todo con tu prenda (forma, largo o detalles).'] } };
          fixes = verdict.fix ? [verdict.fix] : fixes;
        }
        problems = verdict?.problems ?? [];
      }
    }
    const codes = [...check.presentation.codes, ...check.fidelity.codes];
    const attemptRow: StoredAttempt = { n: prevAttempts + n, provider: gen.id, model: out.model, ms: Date.now() - t0, check: checkDto(check), error: null, codes, timings, ...(problems.length ? { problems } : {}) };
    attempts.push(attemptRow);
    // Fidelity failures weigh more than presentation ones: a pretty photo of another garment is worse.
    const score = (check.fidelity.passed ? 2 : 0) + (check.presentation.passed ? 1 : 0) + check.fidelity.similarity - 0.05 * codes.length;
    if (!best || score > best.score) best = { attempt: attemptRow, check, image: out.image, model: out.model, score };
    if (check.presentation.passed && check.fidelity.passed) break;
    // Only a serious failure is worth another attempt (PACKSHOT_RETRY_ON): softer ones are kept as they are.
    if (!codes.some((c) => ctx.cfg.PACKSHOT_RETRY_ON.has(c))) break;
    corrections = [...new Set([...corrections, ...codes])];
  }
  const allAttempts = [...((m.job.generation as GenerationState)?.attempts ?? []), ...attempts];
  if (unchecked && !best) {
    const imageId = await storePackshot(ctx, userId, id, m, unchecked.image, unchecked.model);
    const row: StoredAttempt = { n: unchecked.n, provider: unchecked.provider, model: unchecked.model, ms: unchecked.ms, check: null, error: 'No se ha podido comprobar la imagen (servicio de visión no disponible).', codes: [], imageId };
    if (await update(ctx, userId, id, { generated_image_id: imageId }))
      await finish('needs_user', 'Hemos creado la foto, pero no hemos podido comprobar que sea fiel a tu prenda. Revísala tú antes de usarla.', { attempts: [...allAttempts, row], passed: false, model: unchecked.model });
    return;
  }
  if (!best) {
    await finish(hasOfficial ? 'ready' : 'needs_user', `No se ha podido generar la foto: ${attempts.at(-1)?.error ?? 'error del generador'}`, { attempts: allAttempts, passed: false });
    return;
  }
  const checksPassed = best.check.presentation.passed && best.check.fidelity.passed;
  // Kept (and applied to the garment) unless a serious failure remains; what the checks saw stays recorded.
  // After the last attempt a photo of the right garment that is only badly presented is kept too.
  const passed = checksPassed || !best.attempt.codes.some((c) => ctx.cfg.PACKSHOT_RETRY_ON.has(c) && !PRESENTATION_ONLY.has(c));
  const cutoutPng = best.check.cutout_png_base64 ? Buffer.from(best.check.cutout_png_base64, 'base64') : best.image;
  const imageId = await storePackshot(ctx, userId, id, m, cutoutPng, best.model);
  best.attempt.imageId = imageId;
  const generation: GenerationState = { attempts: allAttempts, passed, checksPassed, model: best.model, promptVersion: studioPrompt(ctx, desc, located).version, name, ...(describeMs !== undefined ? { describeMs } : {}) };
  if (!(await update(ctx, userId, id, { generated_image_id: imageId }))) return; // dismissed meanwhile
  if (passed) {
    const completed = partial ? ' Parte de la prenda no se veía en tu foto: la hemos completado; comprueba que es como la tuya.' : '';
    await finish('ready', (official ? 'Tienes la foto oficial y una foto de estudio creada con IA: elige la que prefieras.' : 'Hemos creado una foto de estudio de tu prenda. Compárala con tu foto y confirma.') + completed, generation);
  } else {
    const reasons = [...best.check.presentation.reasons, ...best.check.fidelity.reasons];
    await finish('needs_user', `Tras ${attempts.length} intento${attempts.length === 1 ? '' : 's'}, la foto generada no es del todo fiel o no está bien colocada: ${reasons.join(' ')} Puedes reintentarlo, hacer otra foto (prenda extendida y con buena luz) o usarla igualmente.`, generation);
  }
}
