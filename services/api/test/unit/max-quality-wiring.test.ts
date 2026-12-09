import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { InlineJobQueue } from '../../src/jobs/queue.ts';
import { ComfyError } from '../../src/modules/imagegen/comfy.ts';
import { DisabledGenerator, type ImageGenerator } from '../../src/modules/imagegen/generator.ts';
import { ComfyPackshot } from '../../src/modules/catalog-photo/generate.ts';
import { createCatalogPhotoProviders } from '../../src/modules/catalog-photo/service.ts';

/**
 * The max-quality photo as production builds it (createCatalogPhotoProviders): the real ComfyUI and MLX
 * clients and the GPU arbiter, against a fake ComfyUI and a fake MLX server over HTTP.
 */
function fakeServers() {
  const events: string[] = [];
  let finishQwen!: () => void;
  const qwenDone = new Promise<void>((r) => (finishQwen = r));
  let qwenFinished = false;
  void qwenDone.then(() => (qwenFinished = true));
  const prompts = new Map<string, { kind: 'qwen' | 'barrier'; clientId: string }>();
  let freed = false;
  const fetcher = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    if (u.host === 'mlx.test') {
      if (u.pathname === '/health') return Response.json({ ok: true });
      events.push(`mlx ${u.pathname}`);
      if (u.pathname === '/v1/identify') return Response.json({ name: 'Blue Cotton T-Shirt', colour: 'blue', category: 'top' });
      return Response.json({});
    }
    // ComfyUI
    if (u.pathname === '/system_stats') return Response.json({});
    if (u.pathname === '/upload/image') {
      const fd = init.body as FormData;
      return Response.json({ name: (fd.get('image') as File).name, subfolder: '', type: fd.get('type') });
    }
    if (u.pathname === '/prompt') {
      const body = JSON.parse(String(init.body)) as { prompt: Record<string, { class_type: string }>; client_id: string };
      const kind = Object.values(body.prompt).some((n) => n.class_type === 'EmptyImage') ? 'barrier' : 'qwen';
      const id = `${kind}-${prompts.size + 1}`;
      prompts.set(id, { kind, clientId: body.client_id });
      events.push(`comfy ${kind}`);
      return Response.json({ prompt_id: id });
    }
    if (u.pathname.startsWith('/history/')) {
      const id = u.pathname.slice('/history/'.length);
      const p = prompts.get(id)!;
      const done = p.kind === 'qwen' ? qwenFinished : freed;
      return Response.json(done ? { [id]: { status: { completed: true }, outputs: { '27': { images: [{ filename: `${id}.png`, subfolder: '', type: 'temp' }] } } } } : {});
    }
    if (u.pathname === '/view') return new Response(new Uint8Array([1, 2, 3]));
    if (u.pathname === '/queue' && method === 'GET') return Response.json({ queue_running: [], queue_pending: [] });
    if (u.pathname === '/free') {
      events.push('comfy free');
      setTimeout(() => {
        freed = true;
        events.push('comfy memory freed');
      }, 30);
      return new Response('');
    }
    return Response.json({});
  }) as typeof fetch;
  return { fetcher, events, finishQwen, prompts };
}

const env = {
  DATABASE_URL: 'postgres://x',
  JWT_SECRET: 'x'.repeat(40),
  IMAGE_URL_SECRET: 'y'.repeat(40),
  IMAGEGEN_MLX_URL: 'http://mlx.test',
  PACKSHOT_PROVIDERS: 'mlx',
  PACKSHOT_MAX_QUALITY_URL: 'http://comfy.test',
};

describe('max quality as production wires it', () => {
  it('holds an MLX call made while Qwen draws until ComfyUI has really freed its memory', async () => {
    const s = fakeServers();
    const providers = createCatalogPhotoProviders(loadConfig(env), new DisabledGenerator(), s.fetcher);
    const max = providers.maxQuality!;
    expect(await max.available()).toBe(true);
    const photo = max.generate({ photo: Buffer.from('photo'), mime: 'image/png', prompt: { prompt: 'p', negative: '', style: 's', version: 'v' }, seed: 1, width: 832, height: 1040 });
    await new Promise((r) => setTimeout(r, 20));
    // The MLX server freed its models first; now an MLX call (another user's import) arrives.
    const named = providers.vlm!.identify(Buffer.from('studio'));
    await new Promise((r) => setTimeout(r, 20));
    expect(s.events).toEqual(['mlx /v1/release', 'comfy qwen']);
    s.finishQwen();
    expect((await photo).image).toEqual(Buffer.from([1, 2, 3]));
    expect(await named).toMatchObject({ name: 'Blue Cotton T-Shirt' });
    expect(s.events).toEqual(['mlx /v1/release', 'comfy qwen', 'comfy free', 'comfy barrier', 'comfy memory freed', 'comfy barrier', 'mlx /v1/identify']);
    expect([...s.prompts.values()].every((p) => p.clientId.startsWith('dressit-max:'))).toBe(true);
  });
});

describe('a ComfyUI that stalls or fails', () => {
  const failing = (error: ComfyError): ImageGenerator => ({
    info: async () => ({ available: true, studio: true, avatar: false, reason: null, models: { studio: 'qwen', avatar: null } }),
    avatar: async () => Buffer.alloc(0),
    runWorkflow: async () => Buffer.alloc(0),
    run: async () => {
      throw error;
    },
    hasWorkflow: () => true,
    workflowModel: () => 'qwen',
    free: async () => {
      throw new ComfyError('El generador de imágenes no responde.', true);
    },
  });
  const input = { photo: Buffer.from('p'), mime: 'image/png', prompt: { prompt: 'p', negative: '', style: 's', version: 'v' }, seed: 1, width: 832, height: 1040 };

  it('is not offered for a while after a timeout, so the next photos do not take the GPU from the MLX server for nothing', async () => {
    const max = new ComfyPackshot(failing(new ComfyError('La generación ha tardado demasiado.', true)), 'packshot', true, { cooldownMs: 60_000 });
    expect(await max.available()).toBe(true);
    await expect(max.generate(input)).rejects.toThrow(/demasiado/);
    expect(await max.available()).toBe(false);
  });

  it('nor after it could not free its memory', async () => {
    const max = new ComfyPackshot(failing(new ComfyError('x', false)), 'packshot', true, { cooldownMs: 60_000 });
    await expect(max.release()).rejects.toThrow(/no responde/);
    expect(await max.available()).toBe(false);
  });

  it('but a ComfyUI that is not running yet (the API started first) is offered as soon as it answers', async () => {
    let up = false;
    const gen = failing(new ComfyError('x', false));
    gen.info = async () => ({ available: up, studio: up, avatar: false, reason: null, models: { studio: 'qwen', avatar: null } });
    const max = new ComfyPackshot(gen, 'packshot', true, { cooldownMs: 60_000 });
    await expect(max.release()).rejects.toThrow(/no responde/);
    up = true;
    expect(await max.available()).toBe(true);
  });

  it('nor after it rejects a photo (a model missing after an update would fail every one)', async () => {
    const max = new ComfyPackshot(failing(new ComfyError('El generador de imágenes respondió 400: value_not_in_list', false)), 'packshot', true, { cooldownMs: 60_000 });
    await expect(max.generate(input)).rejects.toThrow(/400/);
    expect(await max.available()).toBe(false);
  });
});

describe('the in-process job queue', () => {
  it('runs catalogue photos with the configured concurrency, in order', async () => {
    const q = new InlineJobQueue();
    const events: string[] = [];
    const finish = new Map<string, () => void>();
    await q.startCatalogPhotoWorker(async (job) => {
      events.push(`start ${job.catalogPhotoId}`);
      await new Promise<void>((r) => finish.set(job.catalogPhotoId, r));
      events.push(`end ${job.catalogPhotoId}`);
    }, 2);
    for (const id of ['a', 'b', 'c']) await q.enqueueCatalogPhoto({ catalogPhotoId: id, userId: 'u' });
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual(['start a', 'start b']);
    finish.get('b')!();
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual(['start a', 'start b', 'end b', 'start c']);
    finish.get('a')!();
    finish.get('c')!();
    await q.drain();
  });

  it('runs max-quality photos in their own lane, one at a time, so they never hold the standard ones’ slots', async () => {
    const q = new InlineJobQueue();
    const events: string[] = [];
    const finish = new Map<string, () => void>();
    await q.startCatalogPhotoWorker(async (job) => {
      events.push(`start ${job.catalogPhotoId}`);
      await new Promise<void>((r) => finish.set(job.catalogPhotoId, r));
    }, 2);
    // A wardrobe imported in max quality, then another user's standard photos.
    for (const id of ['max1', 'max2', 'max3']) await q.enqueueCatalogPhoto({ catalogPhotoId: id, userId: 'u1', quality: 'max' });
    for (const id of ['std1', 'std2']) await q.enqueueCatalogPhoto({ catalogPhotoId: id, userId: 'u2', quality: 'standard' });
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual(['start max1', 'start std1', 'start std2']);
    finish.get('max1')!();
    await new Promise((r) => setTimeout(r, 5));
    expect(events.at(-1)).toBe('start max2');
    for (const id of ['std1', 'std2', 'max2']) finish.get(id)!();
    await new Promise((r) => setTimeout(r, 5));
    finish.get('max3')!();
    await q.drain();
    expect(events).toEqual(['start max1', 'start std1', 'start std2', 'start max2', 'start max3']);
  });
});
