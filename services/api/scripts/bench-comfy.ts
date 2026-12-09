/**
 * Qwen-Image-Edit-2511 (Q4_K_M GGUF + Lightning 4-step LoRA, ComfyUI) on the photo benchmark, with the
 * same prompts as a klein run, to compare a larger local editor's fidelity and time.
 *
 *   node --env-file=../../.env scripts/bench-comfy.ts <prompt-run> <out-name> [id …]
 *
 * Needs ComfyUI at IMAGEGEN_COMFY_URL (services/imagegen/run.sh) and enough memory: stop the MLX server
 * first (services/imagegen/bench/exp-server.sh is for MLX experiments; here use launchctl bootout).
 * Reads BENCH_DIR/runs/<prompt-run>/<id>.txt (the prompt klein got), writes BENCH_DIR/runs/<out-name>/<id>-studio.png.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComfyGenerator } from '../src/modules/imagegen/generator.ts';
import { cropAround } from '../src/modules/catalog-photo/service.ts';

const [promptRun, outName, ...only] = process.argv.slice(2);
if (!promptRun || !outName) throw new Error('usage: bench-comfy.ts <prompt-run> <out-name> [id …]');
const BENCH = process.env.BENCH_DIR ?? join(import.meta.dirname, '../../../bench-data/alta29');
const comfy = new ComfyGenerator({ url: process.env.IMAGEGEN_COMFY_URL ?? 'http://127.0.0.1:8188', timeoutMs: 30 * 60_000, studioWorkflow: 'packshot', avatarWorkflow: 'avatar' });
const out = join(BENCH, 'runs', outName);
mkdirSync(out, { recursive: true });
const ids = only.length ? only : readdirSync(join(BENCH, 'orig')).filter((f) => f.endsWith('.jpg')).map((f) => f.replace(/\.jpg$/, '')).sort();
const timings: Record<string, { wallS: number }> = existsSync(join(out, 'timings.json')) ? JSON.parse(readFileSync(join(out, 'timings.json'), 'utf8')) : {};
for (const id of ids) {
  const promptFile = join(BENCH, 'runs', promptRun, `${id}.txt`);
  if (!existsSync(promptFile)) continue;
  const prompt = readFileSync(promptFile, 'utf8');
  const photo = await cropAround(readFileSync(join(BENCH, 'orig', `${id}.jpg`)), null);
  const t0 = performance.now();
  const image = await comfy.run('packshot', { INPUT_IMAGE: photo }, { PROMPT: prompt, SEED: 1234, WIDTH: 832, HEIGHT: 1040 });
  const wall = (performance.now() - t0) / 1000;
  writeFileSync(join(out, `${id}-studio.png`), image);
  timings[id] = { wallS: Math.round(wall * 10) / 10 };
  writeFileSync(join(out, 'timings.json'), JSON.stringify(timings, null, 1));
  console.log(id, `${wall.toFixed(1)} s`);
}
