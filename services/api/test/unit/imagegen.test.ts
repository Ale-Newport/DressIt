import { describe, expect, it } from 'vitest';
import { ComfyClient, fillWorkflow, loadWorkflow } from '../../src/modules/imagegen/comfy.ts';
import { avatarFidelity, cosine } from '../../src/modules/imagegen/service.ts';
import { ComfyGenerator, workflowCanvas } from '../../src/modules/imagegen/generator.ts';
import { maskFor, sequentialPlan, stepKey, wornFidelity } from '../../src/modules/imagegen/avatar.ts';

const unit = (i: number, n = 8) => Array.from({ length: n }, (_, k) => (k === i ? 1 : 0));

describe('avatar fidelity gate', () => {
  it('needs every garment to be found in the render', () => {
    expect(avatarFidelity([unit(0), unit(1)], [unit(0), unit(1)], 0.7)).toMatchObject({ passed: true, similarity: 1 });
    expect(avatarFidelity([unit(0)], [unit(0), unit(1)], 0.7)).toMatchObject({ passed: false });
    expect(avatarFidelity([], [unit(0)], 0.7).reason).toMatch(/No se distinguen/);
    expect(cosine(unit(0), unit(0))).toBe(1);
  });
});

describe('ComfyUI workflows', () => {
  for (const name of ['packshot', 'packshot-fast', 'avatar', 'avatar-fast']) {
    it(`${name}: fills every placeholder with the right types`, () => {
      const values = { INPUT_IMAGE: 'in.png', FACE_IMAGE: 'f.jpg', BODY_IMAGE: 'b.jpg', OUTFIT_IMAGE: 'o.png', DESCRIPTION: 'jersey, camel', PROMPT: 'Transform…', SEED: 42, WIDTH: 896, HEIGHT: 1120 };
      const wf = fillWorkflow(loadWorkflow(name), values);
      const json = JSON.stringify(wf);
      expect(json).not.toMatch(/\{\{/);
      const seeds = Object.values(wf).flatMap((n) => [n.inputs.seed, n.inputs.noise_seed]).filter((v) => v !== undefined);
      expect(seeds).toEqual([42]);
      expect(Object.values(wf).some((n) => n.class_type === 'SaveImage' || n.class_type === 'PreviewImage')).toBe(true);
      // Every link points at an existing node.
      for (const node of Object.values(wf)) for (const v of Object.values(node.inputs)) if (Array.isArray(v) && typeof v[0] === 'string') expect(wf[v[0]]).toBeDefined();
    });
  }
  it('packshot-fast: fp16 compute, its own canvas, and no Qwen negative encoder pass', () => {
    const fast = loadWorkflow('packshot-fast');
    expect(Object.values(fast).find((n) => n.class_type === 'ModelComputeDtype')?.inputs.dtype).toBe('fp16');
    expect(workflowCanvas('packshot-fast')).toEqual({ width: 832, height: 1040 });
    // Qwen-Image-Edit, at the size it was measured at against ALTA (docs/evidence/alta-benchmark-2026-12.md).
    expect(workflowCanvas('packshot')).toEqual({ width: 832, height: 1040 });
    // cfg 1.0: the negative of the Qwen workflows is a zeroed copy, not a second 7B encoder pass.
    expect(Object.values(loadWorkflow('packshot')).filter((n) => n.class_type === 'TextEncodeQwenImageEditPlus')).toHaveLength(1);
  });
  it('refuses missing values and unsafe names', () => {
    expect(() => fillWorkflow(loadWorkflow('packshot'), { INPUT_IMAGE: 'x' })).toThrow(/Faltan valores/);
    expect(() => loadWorkflow('../secrets')).toThrow();
  });
});

describe('what the avatar shows', () => {
  it('keeps the outermost layer, bottom, shoes and one accessory (max 4)', async () => {
    const { visibleForAvatar } = await import('../../src/modules/imagegen/service.ts');
    const items = ['outer', 'mid', 'base', 'bottom', 'footwear', 'accessory:neck', 'accessory:head'].map((slot) => ({ slot }));
    const { shown, layered } = visibleForAvatar(items);
    expect(shown.map((i) => i.slot)).toEqual(['outer', 'bottom', 'footwear', 'accessory:head']);
    expect(layered.map((i) => i.slot)).toEqual(['mid', 'base']);
    expect(visibleForAvatar([{ slot: 'one_piece' }, { slot: 'footwear' }]).shown.map((i) => i.slot)).toEqual(['one_piece', 'footwear']);
  });
});

describe('fast one-pass try-on', () => {
  it('shows at most 4 pieces: outer layer, an inner layer under it, bottom and shoes', async () => {
    const { piecesForFastRender } = await import('../../src/modules/imagegen/service.ts');
    const slots = (xs: string[]) => piecesForFastRender(xs.map((slot) => ({ slot }))).map((i) => i.slot);
    expect(slots(['outer', 'base', 'bottom', 'footwear'])).toEqual(['outer', 'base', 'bottom', 'footwear']);
    expect(slots(['outer', 'mid', 'base', 'bottom', 'footwear', 'accessory:head'])).toEqual(['outer', 'bottom', 'footwear', 'accessory:head']);
    expect(slots(['base', 'bottom'])).toEqual(['base', 'bottom']);
  });
  it('names each garment by its image and keeps the person as in their photo', async () => {
    const { buildTryonPrompt } = await import('../../src/modules/imagegen/tryon-prompt.ts');
    const p = buildTryonPrompt(['black polo shirt', 'plaid pleated skirt']);
    expect(p).toMatch(/^The person from image 1 wearing this outfit: the black polo shirt shown in image 2; the plaid pleated skirt shown in image 3\. Take off every piece of clothing/);
    expect(p).toMatch(/the same face and facial features, hairstyle and hair colour, skin tone, body shape/);
  });
  it('names where bottoms, dresses and coats end (jeans came out as knee shorts over leggings)', async () => {
    const { tryonLabel } = await import('../../src/modules/imagegen/tryon-prompt.ts');
    expect(tryonLabel('light blue denim jeans', 'full', 'bottom')).toBe('light blue denim jeans (full length, down to the ankles)');
    expect(tryonLabel('denim shorts', 'upper-thigh', 'bottom')).toBe('denim shorts (very short, upper-thigh length)');
    expect(tryonLabel('floral dress', 'midi', 'one_piece')).toBe('floral dress (midi length, below the knee)');
    // Tops, shoes and unknown lengths keep their name.
    expect(tryonLabel('white t-shirt', 'hip', 'top')).toBe('white t-shirt');
    expect(tryonLabel('black polo', 'full', 'top')).toBe('black polo');
    expect(tryonLabel('plaid skirt', null, 'bottom')).toBe('plaid skirt');
  });
  it('looks at the legs again only for long trousers that nothing hides', async () => {
    const { legsCheck, reachesAnkles } = await import('../../src/modules/imagegen/tryon-prompt.ts');
    const jeans = { subcategory: 'vaquero', name: 'light blue denim jeans', length: 'full' };
    const tee = { subcategory: 'camiseta', name: 'white t-shirt', length: 'hip' };
    expect(legsCheck([tee, jeans])).toEqual({ labels: ['light blue denim jeans in one piece from the waist to the ankles', 'shorts, or a skirt, over other trousers'], expected: [true, false] });
    expect(legsCheck([tee, jeans, { subcategory: 'abrigo', name: 'camel coat' }])).toBeNull();
    expect(legsCheck([tee, { subcategory: 'falda', name: 'plaid skirt', length: 'mid-thigh' }])).toBeNull();
    // Without a length (quick imports), the type and the name tell.
    expect(reachesAnkles({ ...jeans, length: null })).toBe(true);
    expect(reachesAnkles({ ...jeans, length: 'knee' })).toBe(false);
    expect(reachesAnkles({ subcategory: 'vaquero', name: 'blue denim shorts' })).toBe(false);
    // The server cuts labels at 80 characters: the question must fit.
    expect(legsCheck([{ ...jeans, name: 'x'.repeat(80) }])!.labels[0]!.length).toBeLessThanOrEqual(80);
  });
});

describe('sequential try-on', () => {
  const p = (slot: string) => ({ slot, garmentId: slot, cutoutImageId: `c-${slot}`, label: slot });

  it('dresses inner to outer layers, then one pass for shoes and one accessory (hat first)', () => {
    const plan = sequentialPlan([p('outer'), p('footwear'), p('base'), p('accessory:bag'), p('bottom'), p('mid'), p('accessory:head')]);
    expect(plan.clothes.map((c) => c.slot)).toEqual(['bottom', 'base', 'mid', 'outer']);
    expect(plan.extras.map((c) => c.slot)).toEqual(['footwear', 'accessory:head']);
    // A bag is never tried on (it would need the whole arm and torso region).
    expect(sequentialPlan([p('base'), p('accessory:bag')]).extras).toEqual([]);
    expect(sequentialPlan([p('one_piece'), p('outer')]).clothes.map((c) => c.slot)).toEqual(['one_piece', 'outer']);
  });

  it('replaces the clothes of a region with its first garment and dresses later layers over it', () => {
    expect(maskFor([], 'bottom')).toBe(true);
    expect(maskFor([p('bottom')], 'base')).toBe(true);
    expect(maskFor([p('bottom'), p('base')], 'mid')).toBe(false);
    expect(maskFor([p('bottom'), p('base'), p('mid')], 'outer')).toBe(false);
    expect(maskFor([p('bottom')], 'outer')).toBe(true); // a jacket alone replaces whatever the photo shows
    expect(maskFor([], 'one_piece')).toBe(true);
  });

  it('keys each step by the base and the garments dressed so far, in order', () => {
    const a = stepKey('base', [p('bottom'), p('base')], 'fashn:20');
    expect(stepKey('base', [p('bottom'), p('base')], 'fashn:20')).toBe(a);
    expect(stepKey('base', [p('base'), p('bottom')], 'fashn:20')).not.toBe(a);
    expect(stepKey('otra', [p('bottom'), p('base')], 'fashn:20')).not.toBe(a);
    expect(stepKey('base', [p('bottom'), p('base')], 'fashn:30')).not.toBe(a);
    expect(stepKey('base', [p('bottom'), { ...p('base'), cutoutImageId: 'recortada-de-nuevo' }], 'fashn:20')).not.toBe(a);
  });

  it('rejects a render where a garment is missing or does not look like the real one', () => {
    const limits = { minSimilarity: 0.6, maxDeltaE: 15 };
    const ok = { label: 'camiseta, azul marino', slot: 'base', found: true, similarity: 0.8, deltaE: 6 };
    expect(wornFidelity([ok, { ...ok, label: 'vaquero', slot: 'bottom' }], limits)).toMatchObject({ passed: true, reason: null, similarity: 0.8, colorDeltaE: 6 });
    expect(wornFidelity([ok, { ...ok, label: 'vaquero', found: false, similarity: null, deltaE: null }], limits)).toMatchObject({ passed: false, reason: 'No se ve vaquero en la imagen generada.' });
    expect(wornFidelity([{ ...ok, deltaE: 22 }], limits).reason).toBe('La imagen generada no reproduce bien camiseta, azul marino.');
    expect(wornFidelity([{ ...ok, similarity: 0.4 }], limits).passed).toBe(false);
  });
});

describe('ComfyUI client timeouts', () => {
  const client = (running: string) => {
    const calls: string[] = [];
    const fetcher = (async (url: string | URL | Request, init: RequestInit = {}) => {
      const u = String(url);
      calls.push(`${init.method ?? 'GET'} ${u.replace('http://comfy', '')}${init.body && u.endsWith('/queue') ? ` ${String(init.body)}` : ''}`);
      if (u.endsWith('/prompt')) return new Response(JSON.stringify({ prompt_id: 'mine' }));
      if (u.includes('/history/')) return new Response('{}');
      if (u.endsWith('/queue') && (init.method ?? 'GET') === 'GET') return new Response(JSON.stringify({ queue_running: [[1, running]], queue_pending: [[2, 'mine']] }));
      return new Response('{}');
    }) as typeof fetch;
    return { c: new ComfyClient('http://comfy', fetcher), calls };
  };
  it('takes its own queued prompt out of the queue, never interrupting someone else’s', async () => {
    const { c, calls } = client('someone-else');
    await expect(c.run({}, 30, 5)).rejects.toThrow(/demasiado/);
    expect(calls).toContain('POST /queue {"delete":["mine"]}');
    expect(calls.some((x) => x.includes('/interrupt'))).toBe(false);
  });
  it('interrupts only when its own prompt is the one running', async () => {
    const { c, calls } = client('mine');
    await expect(c.run({}, 30, 5)).rejects.toThrow(/demasiado/);
    expect(calls).toContain('POST /interrupt');
  });
});

describe('ComfyUI freeing its memory', () => {
  it('returns only once the memory is freed, even when the worker had already taken the next prompt', async () => {
    // The worker frees memory between prompts, slowly. Here it had already taken the first prompt queued
    // after /free: that prompt ends first, and the memory is freed after it.
    let flagged = false;
    let freed = false;
    const prompts: string[] = [];
    const fetcher = (async (url: string | URL | Request) => {
      const u = String(url).replace('http://comfy', '');
      if (u === '/free') {
        flagged = true;
        return new Response('');
      }
      if (u === '/prompt') {
        prompts.push(`p${prompts.length + 1}`);
        return Response.json({ prompt_id: prompts.at(-1) });
      }
      if (u.startsWith('/history/')) {
        const id = u.slice('/history/'.length);
        if (id === 'p1' && flagged) setTimeout(() => (freed = true), 40);
        const done = id === 'p1' || freed;
        return Response.json(done ? { [id]: { status: { completed: true }, outputs: { '2': { images: [{ filename: 'b.png', subfolder: '', type: 'temp' }] } } } } : {});
      }
      if (u.startsWith('/view')) return new Response(new Uint8Array([1]));
      return new Response('{}');
    }) as typeof fetch;
    await new ComfyClient('http://comfy', fetcher).free();
    expect(freed).toBe(true);
    expect(prompts).toEqual(['p1', 'p2']);
  });

  it('first drops its own prompts left in the queue (an API restart, a timeout), never anyone else’s', async () => {
    const calls: string[] = [];
    const fetcher = (async (url: string | URL | Request, init: RequestInit = {}) => {
      const u = String(url).replace('http://comfy', '');
      const method = init.method ?? 'GET';
      if (method === 'POST' && (u === '/queue' || u === '/interrupt')) calls.push(`${u} ${String(init.body)}`);
      if (u === '/queue' && method === 'GET') {
        return Response.json({
          queue_running: [[1, 'old-max', {}, { client_id: 'dressit-max:1' }, []]],
          queue_pending: [[2, 'other', {}, { client_id: 'dressit:2' }, []], [3, 'old-max-2', {}, { client_id: 'dressit-max:3' }, []]],
        });
      }
      if (u === '/prompt') return Response.json({ prompt_id: 'b' });
      if (u.startsWith('/history/')) return Response.json({ b: { status: { completed: true }, outputs: { '2': { images: [{ filename: 'b.png', subfolder: '', type: 'temp' }] } } } });
      return new Response('{}');
    }) as typeof fetch;
    await new ComfyClient('http://comfy', fetcher, 'dressit-max').free();
    expect(calls).toEqual(['/queue {"delete":["old-max-2"]}', '/interrupt {"prompt_id":"old-max"}']);
  });
});

describe('users’ photos on ComfyUI’s disk', () => {
  it('uploads to its temp folder and blanks the photo and the result once the API has the result', async () => {
    const uploads: Array<{ name: string; type: string; bytes: number }> = [];
    let loaded = '';
    const fetcher = (async (url: string | URL | Request, init: RequestInit = {}) => {
      const u = String(url).replace('http://comfy', '');
      if (u === '/upload/image') {
        const fd = init.body as FormData;
        const image = fd.get('image') as File;
        uploads.push({ name: image.name, type: String(fd.get('type')), bytes: image.size });
        return Response.json({ name: image.name, subfolder: '', type: fd.get('type') });
      }
      if (u === '/prompt') {
        const wf = JSON.parse(String(init.body)).prompt as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
        loaded = String(Object.values(wf).find((n) => n.class_type === 'LoadImage')!.inputs.image);
        return Response.json({ prompt_id: 'p' });
      }
      if (u.startsWith('/history/')) return Response.json({ p: { status: { completed: true }, outputs: { '9': { images: [{ filename: 'dressit_packshot_00001_.png', subfolder: '', type: 'temp' }] } } } });
      if (u.startsWith('/view')) return new Response(new Uint8Array(5000));
      return new Response('{}');
    }) as typeof fetch;
    const gen = new ComfyGenerator({ url: 'http://comfy', timeoutMs: 5000, studioWorkflow: 'packshot', avatarWorkflow: 'avatar', fetcher });
    const out = await gen.run('packshot', { INPUT_IMAGE: Buffer.alloc(9000) }, { PROMPT: 'p', SEED: 7, WIDTH: 832, HEIGHT: 1040 });
    expect(out.length).toBe(5000);
    expect(loaded).toBe('dressit-packshot-input_image-7.png [temp]');
    expect(uploads[0]).toEqual({ name: 'dressit-packshot-input_image-7.png', type: 'temp', bytes: 9000 });
    const blanked = uploads.slice(1);
    expect(blanked.map((b) => `${b.type}/${b.name}`).sort()).toEqual(['temp/dressit-packshot-input_image-7.png', 'temp/dressit_packshot_00001_.png']);
    expect(blanked.every((b) => b.bytes < 100)).toBe(true);
  });

  it('the hosted packshot workflow keeps its result in the temp folder, not in output/', () => {
    const nodes = Object.values(loadWorkflow('packshot'));
    expect(nodes.some((n) => n.class_type === 'SaveImage')).toBe(false);
    expect(nodes.some((n) => n.class_type === 'PreviewImage')).toBe(true);
  });
});
