/**
 * Studio-photo variants on a photo benchmark, straight against the running MLX server (no queue, no
 * checks), to compare generation settings fairly: same photos, same descriptions, same seed.
 *
 *   node --env-file=../../.env scripts/bench-variants.ts <variant.json> [id …]
 *
 * <variant.json>: { "name": "k832s3", "width": 832, "height": 1040, "steps": 3, "referenceMp": 0.8,
 *   "detailMp": 0.4, "seed": 1234, "photoDir": "orig", "prompt": { …buildStudioPrompt options… },
 *   "replace": [["from", "to"]] }
 * Photos come from BENCH_DIR (default bench-data/alta29)/<photoDir>/<id>.jpg; each photo's garment is
 * described once by the VLM (as the final photo's job does) and cached in BENCH_DIR/desc/<id>.json.
 * Writes BENCH_DIR/runs/<name>/<id>.png (cut out like the app's studio photos), <id>.txt (prompt) and
 * timings.json (generation seconds as the server reports them, and wall time).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { MlxPackshot } from '../src/modules/catalog-photo/generate.ts';
import { buildStudioPrompt } from '../src/modules/catalog-photo/prompt.ts';
import { clearStudioBackground, cropAround } from '../src/modules/catalog-photo/service.ts';

const [variantFile, ...only] = process.argv.slice(2);
if (!variantFile) throw new Error('usage: bench-variants.ts <variant.json> [id …]');
const v = JSON.parse(readFileSync(variantFile, 'utf8')) as {
  name: string;
  width: number;
  height: number;
  steps: number;
  referenceMp: number;
  detailMp?: number;
  seed?: number;
  photoDir?: string;
  prompt?: Record<string, unknown>;
  replace?: Array<[string, string]>;
  /** Descriptions from another cache folder (desc-<descTag>), made from the garment's region (its box plus descCrop context) when descCrop is set. */
  descTag?: string;
  descCrop?: number;
  descFromPhoto?: boolean;
  /** No name and no description in the prompt (no vision-language model on the path): only the category. */
  anonymous?: boolean;
  /** Only (re)describe the photos into desc-<descTag>; generate nothing. */
  describeOnly?: boolean;
  /** The main reference is the garment's own region (its box plus this much context) instead of the whole photo. */
  refCrop?: number;
  /** Extra fields for the MLX server's /v1/edit (e.g. { "kv_cache": true }). */
  server?: Record<string, unknown>;
};
const BENCH = process.env.BENCH_DIR ?? join(import.meta.dirname, '../../../bench-data/alta29');
const MLX = process.env.IMAGEGEN_MLX_URL ?? 'http://127.0.0.1:8189';
const mlx = new MlxPackshot({ url: MLX, timeoutMs: 600_000 });
const out = join(BENCH, 'runs', v.name);
mkdirSync(out, { recursive: true });
const DESC = join(BENCH, v.descTag ? `desc-${v.descTag}` : 'desc');
mkdirSync(DESC, { recursive: true });
const ids = only.length ? only : readdirSync(join(BENCH, 'orig')).filter((f) => f.endsWith('.jpg')).map((f) => f.replace(/\.jpg$/, '')).sort();
const area = (b: number[]) => Math.max(0, b[2]! - b[0]!) * Math.max(0, b[3]! - b[1]!);
/** The studio photo cut out by the vision service's matting model (as the app's studio photos are), else by flood fill. */
async function cutout(image: Buffer): Promise<Buffer> {
  const vision = process.env.VISION_SERVICE_URL;
  if (vision) {
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(image)], { type: 'image/png' }), 'studio.png');
    const r = await fetch(`${vision}/v1/matte`, { method: 'POST', body: fd }).catch(() => null);
    if (r?.ok) return Buffer.from(((await r.json()) as { png_base64: string }).png_base64, 'base64');
  }
  return sharp(await clearStudioBackground(image)).png().toBuffer();
}
const timings: Record<string, { generationS: number | null; wallS: number; stages?: unknown }> = existsSync(join(out, 'timings.json')) ? JSON.parse(readFileSync(join(out, 'timings.json'), 'utf8')) : {};

for (const id of ids) {
  const original = readFileSync(join(BENCH, 'orig', `${id}.jpg`));
  const photo = v.photoDir && v.photoDir !== 'orig' ? readFileSync(join(BENCH, v.photoDir, `${id}.jpg`)) : original;
  const descFile = join(DESC, `${id}.json`);
  if (!existsSync(descFile)) {
    // From the garment's region: its box from the default description (the import's detection).
    const box = v.descCrop !== undefined && existsSync(join(BENCH, 'desc', `${id}.json`)) ? (JSON.parse(readFileSync(join(BENCH, 'desc', `${id}.json`), 'utf8')) as { box: [number, number, number, number] }).box : null;
    // descFromPhoto: described from the variant's own photo (e.g. white-balanced), not the original.
    const source = v.descFromPhoto ? photo : original;
    const view = box ? await cropAround(source, box, 1536, v.descCrop) : await cropAround(source, null);
    const t = performance.now();
    const found = (await mlx.garments(view)) ?? [];
    const best = [...found].sort((a, b) => area(b.box) - area(a.box))[0] ?? null;
    // A description made on the crop keeps the box of the whole photo (references are cut from it).
    writeFileSync(descFile, JSON.stringify(best ? { ...best, ...(box ? { box } : {}), describeMs: Math.round(performance.now() - t) } : null, null, 1));
  }
  if (v.describeOnly) {
    console.log(id, (JSON.parse(readFileSync(descFile, 'utf8')) as { name?: string } | null)?.name);
    continue;
  }
  const d = JSON.parse(readFileSync(descFile, 'utf8')) as { box: [number, number, number, number]; name: string; description: string; category: string; visible: string; attributes?: { length?: string; top_handle?: boolean } } | null;
  if (!d) {
    console.log(id, 'nothing found');
    continue;
  }
  const cat = d.category === 'swimwear' ? 'top' : d.category;
  const p = buildStudioPrompt(
    { category: cat, subcategory: '', colors: [], pattern: null, materials: [], text: null, brand: null },
    { name: v.anonymous ? null : { name: d.name, category: d.category }, description: v.anonymous ? null : d.description, partial: d.visible === 'partial', length: d.attributes?.length ?? null, topHandle: d.attributes?.top_handle ?? null, fidelity: true, detailReference: !!v.detailMp, ...(v.prompt ?? {}) },
  );
  for (const [a, b] of v.replace ?? []) p.prompt = p.prompt.replaceAll(a, b);
  writeFileSync(join(out, `${id}.txt`), p.prompt);
  const input = v.refCrop !== undefined ? await cropAround(photo, d.box, 1536, v.refCrop) : await cropAround(photo, null);
  const detail = v.detailMp ? await cropAround(photo, d.box, 1536, 0.04) : null;
  const t0 = performance.now();
  const res = await fetch(`${MLX}/v1/edit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: input.toString('base64'), prompt: p.prompt, seed: v.seed ?? 1234, width: v.width, height: v.height, steps: v.steps, reference_mp: v.referenceMp, pad_text: false, ...(detail ? { detail: detail.toString('base64'), detail_mp: v.detailMp } : {}), ...(v.server ?? {}) }),
  });
  const wall = (performance.now() - t0) / 1000;
  if (!res.ok) {
    console.log(id, 'error', res.status, (await res.text()).slice(0, 200));
    continue;
  }
  const image = Buffer.from(await res.arrayBuffer());
  const gen = Number(res.headers.get('x-generation-seconds'));
  writeFileSync(join(out, `${id}-studio.png`), image);
  writeFileSync(join(out, `${id}.png`), await cutout(image));
  const stages = res.headers.get('x-timings');
  timings[id] = { generationS: Number.isFinite(gen) ? gen : null, wallS: Math.round(wall * 100) / 100, ...(stages ? { stages: JSON.parse(stages) } : {}) };
  writeFileSync(join(out, 'timings.json'), JSON.stringify(timings, null, 1));
  console.log(id, d.name, `${wall.toFixed(1)} s`);
}
const g = Object.values(timings).map((t) => t.generationS ?? t.wallS).sort((a, b) => a - b);
const q = (p: number) => g[Math.min(g.length - 1, Math.ceil(p * g.length) - 1)];
console.log(`${v.name}: n=${g.length} p50 ${q(0.5)?.toFixed(1)} s, p95 ${q(0.95)?.toFixed(1)} s`);
