/**
 * Speed and quality sweep of the studio photo on the running MLX server (services/imagegen/mlx/server.py):
 *
 *   node scripts/speed-bench.ts <out-dir> <config,config…> <photo-id> [photo-id …]
 *
 * Each config is `<width>x<height>@<reference megapixels>s<steps>`, e.g. `832x1040@0.5s4` (the current
 * default). Per photo it times the garment detection (`/v1/garments`, what the import does) once, builds
 * the same studio prompt as the API for the first item, generates it with every config (same seed) and
 * writes <out>/<photo>.jpg: the photo | one studio photo per config, labelled with its seconds; plus
 * <out>/times.json with p50/p95 per stage. MLX_URL overrides http://127.0.0.1:8189.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildStudioPrompt } from '../src/modules/catalog-photo/prompt.ts';
import { cropAround } from '../src/modules/catalog-photo/service.ts';

const [out = 'speed-bench', configs = '832x1040@0.5s4', ...ids] = process.argv.slice(2);
if (!ids.length) throw new Error('usage: speed-bench.ts <out-dir> <configs> <photo-id> […]');
const MLX = process.env.MLX_URL ?? 'http://127.0.0.1:8189';
const evalDir = join(import.meta.dirname, '../../vision/eval/images');
mkdirSync(out, { recursive: true });

interface Cfg {
  key: string;
  width: number;
  height: number;
  mp: number;
  steps: number;
}
const cfgs: Cfg[] = configs.split(',').map((c) => {
  const m = /^(\d+)x(\d+)@([\d.]+)s(\d+)$/.exec(c.trim());
  if (!m) throw new Error(`bad config ${c}`);
  return { key: c.trim(), width: Number(m[1]), height: Number(m[2]), mp: Number(m[3]), steps: Number(m[4]) };
});

const post = async (path: string, body: unknown) => {
  const t0 = performance.now();
  const res = await fetch(`${MLX}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(600_000) });
  const ms = performance.now() - t0;
  if (!res.ok) throw new Error(`${path} ${res.status} ${await res.text()}`);
  return { res, ms };
};

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]! : NaN;
};

const times: Record<string, number[]> = { detect: [] };
const genServer: Record<string, number[]> = {};
for (const c of cfgs) {
  times[c.key] = [];
  genServer[c.key] = [];
}
const rows: Array<Record<string, unknown>> = [];

for (const id of ids) {
  const photo = readFileSync(join(evalDir, `${id}.jpg`));
  const input = await cropAround(photo, null);
  const { res: dres, ms: detectMs } = await post('/v1/garments', { image: input.toString('base64') });
  const found = (await dres.json()) as { items: Array<{ name: string; description: string; category: string; visible: string; attributes?: Record<string, unknown> }>; seconds: number };
  times.detect!.push(detectMs);
  const item = found.items[0];
  if (!item) {
    console.log(`${id}: nothing detected (${(detectMs / 1000).toFixed(1)} s)`);
    continue;
  }
  const prompt = buildStudioPrompt(
    { category: item.category, subcategory: '', colors: [], pattern: null, materials: [], text: null, brand: null },
    { name: { name: item.name, category: item.category }, description: item.description, partial: item.visible === 'partial', length: (item.attributes?.length as string) ?? null, topHandle: (item.attributes?.top_handle as boolean) ?? null },
  ).prompt;
  const panels: Buffer[] = [];
  const H = 640;
  panels.push(await sharp(photo).rotate().resize({ height: H }).jpeg().toBuffer());
  const row: Record<string, unknown> = { id, name: item.name, detectMs: Math.round(detectMs), items: found.items.length };
  for (const c of cfgs) {
    const { res, ms } = await post('/v1/edit', { image: input.toString('base64'), prompt, seed: 1234, width: c.width, height: c.height, steps: c.steps, reference_mp: c.mp });
    const png = Buffer.from(await res.arrayBuffer());
    const server = Number(res.headers.get('x-generation-seconds') ?? 0) * 1000;
    times[c.key]!.push(ms);
    genServer[c.key]!.push(server);
    row[c.key] = Math.round(ms);
    writeFileSync(join(out, `${id}-${c.key.replace(/[@.]/g, '_')}.png`), png);
    const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="520" height="44"><rect width="520" height="44" fill="white"/><text x="10" y="30" font-family="Helvetica" font-size="24">${c.key} · ${(ms / 1000).toFixed(1)} s</text></svg>`);
    const img = await sharp(png).resize({ height: H }).toBuffer();
    const meta = await sharp(img).metadata();
    panels.push(await sharp(img).composite([{ input: await sharp(label).resize({ width: meta.width }).png().toBuffer(), top: 0, left: 0 }]).jpeg().toBuffer());
  }
  rows.push(row);
  console.log(JSON.stringify(row));
  const metas = await Promise.all(panels.map((p) => sharp(p).metadata()));
  const width = metas.reduce((s, m) => s + (m.width ?? 0) + 8, 0);
  let left = 0;
  const comp = panels.map((p, i) => {
    const o = { input: p, top: 0, left };
    left += (metas[i]!.width ?? 0) + 8;
    return o;
  });
  await sharp({ create: { width, height: H, channels: 3, background: '#ffffff' } }).composite(comp).jpeg({ quality: 85 }).toFile(join(out, `${id}.jpg`));
}

const summary = Object.fromEntries(
  Object.entries(times).map(([k, v]) => [k, { n: v.length, p50: Math.round(pct(v, 50)), p95: Math.round(pct(v, 95)), serverP50: genServer[k] ? Math.round(pct(genServer[k]!, 50)) : undefined }]),
);
writeFileSync(join(out, 'times.json'), JSON.stringify({ summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
