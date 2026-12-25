import {
  getSubcategory,
  type DetectionDto,
  type GarmentWriteDto,
  type ImportJobDto,
  type PhotoImportRequest,
  type ReceiptImportResult,
  type ReceiptTextImportRequest,
} from '@dressit/shared';
import { sql, type Selectable } from 'kysely';
import type { AppContext } from '../../context.ts';
import { parseVector, toVectorLiteral, type Tx } from '../../db/index.ts';
import type { ImportDetections, ImportJobs } from '../../db/types.ts';
import { AppError, badRequest, notFound } from '../../lib/errors.ts';
import { businessEvents } from '../../lib/metrics.ts';
import { keepingUsage, noteDeletedUses } from '../billing/service.ts';
import { imageRef } from '../wardrobe/mappers.ts';
import { createGarment } from '../wardrobe/service.ts';
import { RETAILERS, retailerForHost } from '../retail/registry.ts';
import { inferSubcategory } from '../retail/categorize.ts';
import { parsePrice } from '../retail/extract.ts';
import { loadImageBytes } from '../images/service.ts';
import { fallbackSubcategory, importedSubcategory } from '../catalog-photo/prompt.ts';
import { dismissForDetection, linkDetectionToGarment, summariesForDetections } from '../catalog-photo/service.ts';

type Field<T> = { value: T; confidence: number; alternatives?: Array<{ value: T; confidence: number }> };
interface Predicted {
  category?: Field<string>;
  subcategory?: Field<string>;
  colors?: Array<{ hex: string; family: string; share: number }>;
  pattern?: Field<string>;
  materials?: Field<string[]>;
  styles?: Field<string[]>;
  seasons?: Field<string[]>;
  fit?: Field<string>;
  vlm?: { name: string; nameEs: string; description: string; visible: 'whole' | 'partial'; category?: string };
}

/**
 * The garment's name: the user's, or the vision-language model's shop-style name ("Sudadera con
 * capucha roja", capitalised). Not the model's when the user corrected the type: it would name the
 * type they just corrected (a "Bufanda de cuadros" saved as a skirt).
 */
export function acceptedName(p: Predicted, overrides: GarmentWriteDto): string | undefined {
  const proposed = p.vlm?.nameEs?.trim();
  const retyped = !!overrides.subcategory && overrides.subcategory !== p.subcategory?.value;
  const own = overrides.name?.trim();
  if (own && !(retyped && proposed && own.toLowerCase() === proposed.toLowerCase())) return own;
  if (!proposed || retyped) return undefined;
  return (proposed.charAt(0).toUpperCase() + proposed.slice(1)).slice(0, 80);
}

/** A URL without the sentence's trailing dots, commas or semicolons; linear (the regex this replaced was quadratic on a run of dots). */
export function trimTrailingPunctuation(u: string): string {
  let end = u.length;
  while (end > 0 && '.,;'.includes(u[end - 1]!)) end--;
  return u.slice(0, end);
}

export async function createPhotoImport(ctx: AppContext, trx: Tx, userId: string, body: PhotoImportRequest): Promise<string> {
  const ids = [...new Set(body.imageIds)];
  if (!ids.length || ids.length > 50) throw badRequest('Envía entre 1 y 50 fotos por lote.');
  const found = await trx.selectFrom('garment_images').select(['id', 'kind']).where('id', 'in', ids).execute();
  if (found.length !== ids.length || found.some((f) => f.kind !== 'original')) throw badRequest('Alguna foto no existe o no es una foto de prenda.');
  const consent = await trx.selectFrom('consents').select('granted').where('kind', '=', 'photo_processing').orderBy('created_at', 'desc').executeTakeFirst();
  if (consent && !consent.granted) throw badRequest('Has retirado el consentimiento para analizar tus fotos. Actívalo en Perfil → Privacidad para usar el reconocimiento automático.');
  // Every photo costs AI calls: a daily cap per user (a whole wardrobe fits), counted under a per-user lock
  // so parallel requests cannot all pass it.
  await sql`select pg_advisory_xact_lock(hashtext(${`dressit-imports:${userId}`}))`.execute(trx);
  const today = await trx
    .selectFrom('import_jobs')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('total'), sql<number>`0`).as('n'))
    .where('kind', '=', 'image_analysis')
    .where('created_at', '>=', sql<Date>`date_trunc('day', now(), 'UTC')`)
    .executeTakeFirst();
  const limit = ctx.cfg.IMPORT_PHOTOS_PER_DAY;
  if (Number(today?.n ?? 0) + ids.length > limit) throw new AppError(429, 'daily_limit', `Hoy ya has importado el máximo de ${limit} fotos. Podrás seguir mañana.`, { limit });
  const source = await trx.insertInto('import_sources').values({ user_id: userId, kind: body.source, detail: JSON.stringify({ count: ids.length, mode: body.mode }) }).returning('id').executeTakeFirstOrThrow();
  const job = await trx
    .insertInto('import_jobs')
    .values({ user_id: userId, source_id: source.id, kind: 'image_analysis', status: 'queued', total: ids.length, input: JSON.stringify({ imageIds: ids, mode: body.mode }) })
    .returning('id')
    .executeTakeFirstOrThrow();
  return job.id;
}

function detectionDto(
  ctx: AppContext,
  userId: string,
  d: Selectable<ImportDetections>,
  cutout: { id: string; width: number | null; height: number | null } | undefined,
  catalogPhoto: DetectionDto['catalogPhoto'] = null,
): DetectionDto {
  return {
    id: d.id,
    imageId: d.image_id,
    cutout: cutout ? imageRef(ctx.signer, userId, { ...cutout, kind: 'cutout', license: 'user_owned', attribution: null }) : null,
    bbox: (d.bbox as DetectionDto['bbox']) ?? null,
    state: d.state as DetectionDto['state'],
    garmentId: d.garment_id,
    predicted: d.predicted as DetectionDto['predicted'],
    duplicate: (d.duplicate as DetectionDto['duplicate']) ?? null,
    warnings: d.warnings,
    catalogPhoto,
  };
}

export async function jobDto(ctx: AppContext, trx: Tx, userId: string, job: Selectable<ImportJobs>): Promise<ImportJobDto> {
  const dets = await trx.selectFrom('import_detections').selectAll().where('job_id', '=', job.id).orderBy('created_at').execute();
  const cutoutIds = dets.map((d) => d.cutout_image_id).filter((x): x is string => !!x);
  const cutouts = cutoutIds.length ? await trx.selectFrom('garment_images').select(['id', 'width', 'height']).where('id', 'in', cutoutIds).execute() : [];
  const byId = new Map(cutouts.map((c) => [c.id, c]));
  const catalog = await summariesForDetections(ctx, trx, userId, dets.map((d) => d.id));
  const early = dets.length ? null : (job.input as { preview?: { imageId: string; name: string } }).preview;
  const drawn = early ? await trx.selectFrom('garment_images').selectAll().where('id', '=', early.imageId).executeTakeFirst() : undefined;
  return {
    id: job.id,
    kind: job.kind as ImportJobDto['kind'],
    status: job.status as ImportJobDto['status'],
    progress: job.total ? Math.round((job.processed / job.total) * 100) / 100 : 0,
    total: job.total,
    processed: job.processed,
    detections: dets.map((d) => detectionDto(ctx, userId, d, d.cutout_image_id ? byId.get(d.cutout_image_id) : undefined, catalog.get(d.id) ?? null)),
    preview: early && drawn ? { image: imageRef(ctx.signer, userId, drawn), name: early.name } : null,
    error: job.error,
    createdAt: job.created_at.toISOString(),
    updatedAt: job.updated_at.toISOString(),
  };
}

export async function getJob(trx: Tx, id: string) {
  const job = await trx.selectFrom('import_jobs').selectAll().where('id', '=', id).executeTakeFirst();
  if (!job) throw notFound('Importación');
  return job;
}

/**
 * An import the user takes back before adding anything (a photo tapped by mistake in the picker, whose
 * transformation had already started): it stops, and the photo goes with everything made from it. It still
 * counts for the day's limit. Returns the stored files, to delete once this is committed.
 */
export async function cancelImport(trx: Tx, userId: string, jobId: string): Promise<string[]> {
  const job = await trx.selectFrom('import_jobs').selectAll().where('id', '=', jobId).where('kind', '=', 'image_analysis').forUpdate().executeTakeFirst();
  if (!job) throw notFound('Importación');
  if (job.status === 'cancelled') return [];
  const added = await trx.selectFrom('import_detections').select('id').where('job_id', '=', jobId).where('state', '=', 'accepted').executeTakeFirst();
  if (added) throw badRequest('Esta foto ya está en tu armario: bórrala desde la prenda.');
  const hadPhoto = await trx.selectFrom('catalog_photo_jobs').select('id').where('detection_id', 'in', (eb) => eb.selectFrom('import_detections').select('id').where('job_id', '=', jobId)).executeTakeFirst();
  await trx.updateTable('import_jobs').set({ status: 'cancelled', error: null, completed_at: new Date() }).where('id', '=', jobId).execute();
  await trx.deleteFrom('import_detections').where('job_id', '=', jobId).execute();
  const ids = (job.input as { imageIds?: string[] }).imageIds ?? [];
  if (!ids.length) return [];
  // Not a photo that is also a garment's, or part of another import.
  const mine = await trx
    .selectFrom('garment_images as i')
    .select('i.id')
    .where('i.id', 'in', ids)
    .where('i.garment_id', 'is', null)
    .where((eb) => eb.not(eb.exists(eb.selectFrom('import_jobs as j').select('j.id').where('j.id', '!=', jobId).where('j.status', '!=', 'cancelled').where(sql<boolean>`j.input->'imageIds' ? i.id::text`))))
    .where((eb) => eb.not(eb.exists(eb.selectFrom('garment_images as c').select('c.id').whereRef('c.parent_image_id', '=', 'i.id').where('c.garment_id', 'is not', null))))
    .execute();
  if (!mine.length) return [];
  const own = mine.map((m) => m.id);
  const files = await trx.selectFrom('garment_images').select(['storage_key', 'thumb_storage_key']).where((eb) => eb.or([eb('id', 'in', own), eb('parent_image_id', 'in', own)])).execute();
  await keepingUsage(trx, userId, () => trx.deleteFrom('garment_images').where('id', 'in', own).execute()); // its cut-outs and previews go by cascade
  // Its first studio photo had been drawn and shown, but its job (what the allowance counts) did not exist yet.
  if ((job.input as { preview?: unknown }).preview && !hadPhoto) await noteDeletedUses(trx, userId, 'studioPhoto', 1);
  return files.flatMap((f) => [f.storage_key, f.thumb_storage_key]).filter((k): k is string => !!k);
}

async function refreshJobStatus(trx: Tx, jobId: string) {
  const pending = await trx.selectFrom('import_detections').select('id').where('job_id', '=', jobId).where('state', '=', 'pending').executeTakeFirst();
  if (!pending) await trx.updateTable('import_jobs').set({ status: 'completed', completed_at: new Date() }).where('id', '=', jobId).where('status', '=', 'needs_review').execute();
}

export async function acceptDetection(ctx: AppContext, trx: Tx, userId: string, jobId: string, detectionId: string, overrides: GarmentWriteDto = {}, guess?: string): Promise<string> {
  const job = await getJob(trx, jobId);
  const det = await trx.selectFrom('import_detections').selectAll().where('id', '=', detectionId).where('job_id', '=', jobId).executeTakeFirst();
  if (!det) throw notFound('Detección');
  if (det.state !== 'pending') throw badRequest('Esta detección ya se ha revisado.');
  const p = det.predicted as Predicted;
  const subcategory = overrides.subcategory ?? p.subcategory?.value ?? guess;
  if (!subcategory || !getSubcategory(subcategory)) throw badRequest('Indica qué tipo de prenda es: no lo hemos identificado con seguridad.');
  const source = job.source_id ? await trx.selectFrom('import_sources').select('kind').where('id', '=', job.source_id).executeTakeFirst() : undefined;
  const garmentSource = (source?.kind === 'camera' || source?.kind === 'gallery' || source?.kind === 'batch' ? source.kind : 'gallery') as 'camera' | 'gallery' | 'batch';
  const conf: Record<string, number> = {};
  if (!overrides.subcategory) conf.subcategory = p.subcategory?.confidence ?? GUESS_CONFIDENCE;
  if (!overrides.subcategory && p.category) conf.category = p.category.confidence;
  if (overrides.pattern === undefined && p.pattern) conf.pattern = p.pattern.confidence;
  if (!overrides.materials && p.materials) conf.materials = p.materials.confidence;
  if (!overrides.styles && p.styles) conf.styles = p.styles.confidence;
  if (!overrides.seasons && p.seasons) conf.seasons = p.seasons.confidence;
  if (overrides.fit === undefined && p.fit) conf.fit = p.fit.confidence;
  if (!overrides.colors && p.colors) conf.colors = 0.85;
  const garmentId = await createGarment(
    trx,
    userId,
    {
      ...overrides,
      name: acceptedName(p, overrides),
      subcategory,
      colors: overrides.colors ?? p.colors?.map((c) => ({ hex: c.hex, share: c.share })),
      // Null is the user's own answer ("none"): only what was not sent comes from the photo.
      pattern: overrides.pattern !== undefined ? overrides.pattern : (p.pattern?.value ?? null),
      materials: overrides.materials ?? p.materials?.value,
      styles: (overrides.styles ?? p.styles?.value) as GarmentWriteDto['styles'],
      seasons: (overrides.seasons ?? p.seasons?.value) as GarmentWriteDto['seasons'],
      fit: (overrides.fit !== undefined ? overrides.fit : (p.fit?.value ?? null)) as GarmentWriteDto['fit'],
      imageId: det.image_id,
    },
    { source: garmentSource, attributeSource: 'vision', confidence: conf },
  );
  if (det.cutout_image_id) {
    await trx.updateTable('garment_images').set({ garment_id: garmentId }).where('id', '=', det.cutout_image_id).execute();
    await trx.updateTable('garments').set({ primary_image_id: det.cutout_image_id }).where('id', '=', garmentId).execute();
  }
  const emb = parseVector(det.embedding);
  if (emb?.length === 768) {
    await trx
      .insertInto('garment_embeddings')
      .values({ garment_id: garmentId, user_id: userId, image_id: det.cutout_image_id ?? det.image_id, model: det.embedding_model ?? 'unknown', embedding: toVectorLiteral(emb) })
      .execute();
  }
  await trx.updateTable('import_detections').set({ state: 'accepted', garment_id: garmentId }).where('id', '=', det.id).execute();
  // The catalogue photo prepared during the review follows the garment (and a choice made there applies).
  await linkDetectionToGarment(ctx, trx, userId, det.id, garmentId);
  await refreshJobStatus(trx, jobId);
  businessEvents.inc({ event: 'garment_added', outcome: garmentSource });
  return garmentId;
}

export async function rejectDetection(trx: Tx, jobId: string, detectionId: string) {
  const r = await trx.updateTable('import_detections').set({ state: 'rejected' }).where('id', '=', detectionId).where('job_id', '=', jobId).where('state', '=', 'pending').returning('id').executeTakeFirst();
  if (!r) throw notFound('Detección pendiente');
  await dismissForDetection(trx, detectionId);
  await refreshJobStatus(trx, jobId);
}

/** The garment this very photo already gave, when it is still in the wardrobe and of the same category. */
async function sameGarment(trx: Tx, d: Selectable<ImportDetections>, category: string | undefined): Promise<string | null> {
  const dup = d.duplicate as { garmentId: string; kind: string } | null;
  if (dup?.kind !== 'exact_photo') return null;
  const g = await trx.selectFrom('garments').select(['id', 'category']).where('id', '=', dup.garmentId).where('status', '!=', 'retired').executeTakeFirst();
  return g && g.category === category ? g.id : null;
}

/** Of a type nobody recognised, given so that the garment can be added (the user can change it). */
const GUESS_CONFIDENCE = 0.3;

/**
 * Accepts all confident, non-duplicate detections of a batch; leaves the rest for manual review.
 *
 * An import of ONE photo leaves nothing behind: it is the quick import, where there is no review and a
 * garment left pending was shown to the user as a failed photo. A type nobody recognised is guessed (socks
 * the model called footwear), a garment that looks like another one is added all the same, and the very
 * same photo again gives the garment it already is.
 */
export async function acceptAll(ctx: AppContext, trx: Tx, userId: string, jobId: string): Promise<{ accepted: number; garmentIds: string[] }> {
  const job = await getJob(trx, jobId);
  const quick = job.total === 1;
  const dets = await trx.selectFrom('import_detections').selectAll().where('job_id', '=', jobId).where('state', '=', 'pending').execute();
  const ids: string[] = [];
  for (const d of dets) {
    const p = d.predicted as Predicted;
    if (!quick && (!p.subcategory || d.duplicate)) continue;
    const guess = p.subcategory?.value ?? (p.vlm && importedSubcategory(p.vlm.name, p.vlm.category)) ?? fallbackSubcategory(p.vlm?.category ?? p.category?.value);
    const same = await sameGarment(trx, d, getSubcategory(guess)?.category);
    if (same) {
      await trx.updateTable('import_detections').set({ state: 'accepted', garment_id: same }).where('id', '=', d.id).execute();
      // Adding the photo again is how one asks for the studio photo that failed the first time.
      const photo = await trx.selectFrom('catalog_photo_jobs').select('id').where('garment_id', '=', same).where('status', '!=', 'dismissed')
        .where((eb) => eb.or([eb('status', 'not in', ['failed', 'needs_user']), eb('generated_image_id', 'is not', null), eb('official_image_id', 'is not', null)])).executeTakeFirst();
      if (photo) await dismissForDetection(trx, d.id);
      else await linkDetectionToGarment(ctx, trx, userId, d.id, same);
      ids.push(same);
    } else ids.push(await acceptDetection(ctx, trx, userId, jobId, d.id, {}, guess));
  }
  await refreshJobStatus(trx, jobId);
  return { accepted: ids.length, garmentIds: ids };
}

// ---------------------------------------------------------------------------
// Receipts, e-mails, labels, screenshots (text recognised on-device or by OCR)
// ---------------------------------------------------------------------------

const EAN_RE = /\b(\d{13}|\d{8})\b/g;
const URL_RE = /https?:\/\/[^\s<>"')]+/gi;
const PRICE_RE = /(\d{1,4}(?:[.,]\d{2}))\s?(?:€|eur)/i;
const SIZE_RE = /\b(?:talla|size|t\.)\s*[:\-]?\s*(XXS|XS|S|M|L|XL|XXL|\d{2}(?:[.,]5)?)\b/i;
const ORDER_RE = /(?:pedido|order|n[.ºo°]*\s*de\s*pedido|ticket|factura)\s*[:#nº°.]*\s*([A-Z0-9-]{5,})/i;
const DATE_RE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/;

export function validEan(code: string): boolean {
  if (!/^\d{8}$|^\d{13}$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((a, d, i) => a + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export async function parseReceiptText(ctx: AppContext, trx: Tx, body: ReceiptTextImportRequest): Promise<ReceiptImportResult> {
  let text = body.text?.trim() ?? '';
  const warnings: string[] = [];
  if (!text && body.imageId) {
    const img = await loadImageBytes(ctx, trx, body.imageId);
    try {
      text = (await ctx.vision.ocr(img.body, img.mime)).text;
    } catch {
      warnings.push('El reconocimiento de texto no está disponible ahora; pega el texto o inténtalo más tarde.');
    }
  }
  if (!text) return { retailer: null, orderRef: null, purchaseDate: null, lines: [], productUrls: [], warnings: [...warnings, 'No hay texto que analizar.'] };
  text = text.slice(0, 50_000);
  const urls = [...new Set((text.match(URL_RE) ?? []).map(trimTrailingPunctuation))];
  const productUrls = urls.filter((u) => {
    try {
      return retailerForHost(new URL(u).hostname) !== null;
    } catch {
      return false;
    }
  });
  const lower = text.toLowerCase();
  const retailer = RETAILERS.find((r) => lower.includes(r.name.toLowerCase()) || r.domains.some((d) => lower.includes(d))) ?? (productUrls[0] ? retailerForHost(new URL(productUrls[0]).hostname) : null);
  const order = ORDER_RE.exec(text)?.[1] ?? null;
  const dm = DATE_RE.exec(text);
  let purchaseDate: string | null = null;
  if (dm) {
    const y = dm[3]!.length === 2 ? `20${dm[3]}` : dm[3]!;
    const iso = `${y}-${dm[2]!.padStart(2, '0')}-${dm[1]!.padStart(2, '0')}`;
    if (!Number.isNaN(Date.parse(iso))) purchaseDate = iso;
  }
  const lines: ReceiptImportResult['lines'] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length < 4) continue;
    const eans = [...line.matchAll(EAN_RE)].map((m) => m[1]!).filter(validEan);
    const guess = inferSubcategory(line);
    const price = PRICE_RE.exec(line);
    if (!guess && !eans.length) continue;
    const ean = eans[0] ?? null;
    let catalogProductId: string | null = null;
    if (ean) {
      const v = await trx.selectFrom('product_variants').select('product_id').where('gtin', '=', ean.padStart(13, '0')).executeTakeFirst();
      catalogProductId = v?.product_id ?? null;
    }
    lines.push({
      description: line.slice(0, 200),
      reference: /\b\d{4}\/\d{3}\/\d{3}\b/.exec(line)?.[0] ?? null,
      ean,
      size: SIZE_RE.exec(line)?.[1] ?? null,
      colorName: null,
      priceCents: price ? parsePrice(price[1]!) : null,
      productUrl: null,
      catalogProductId,
    });
  }
  if (!lines.length && !productUrls.length) warnings.push('No hemos reconocido artículos de ropa en el texto. Puedes añadirlos manualmente.');
  if (lines.some((l) => l.ean && !l.catalogProductId)) warnings.push('Algunos códigos EAN no están en los catálogos autorizados conectados; añade una foto para completarlos.');
  return { retailer: retailer ? { id: retailer.id, name: retailer.name, group: retailer.group } : null, orderRef: order, purchaseDate, lines: lines.slice(0, 60), productUrls: productUrls.slice(0, 30), warnings };
}
