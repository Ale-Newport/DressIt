import { afterEach, describe, expect, it, vi } from 'vitest';
import { GpuArbiter, type GpuSide } from '../../src/modules/catalog-photo/gpu.ts';
import { GPU_TURNS } from '../../src/modules/catalog-photo/service.ts';

/** A call that runs until `finish()` is called, recording when it starts in `events`. */
function pending(events: string[], name: string) {
  let finish!: () => void;
  const done = new Promise<void>((r) => (finish = r));
  return { fn: async () => { events.push(`start ${name}`); await done; events.push(`end ${name}`); return name; }, finish };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function arbiter(events: string[], fail: GpuSide | null = null, limit?: Partial<Record<GpuSide, number>>) {
  const logs: string[] = [];
  const gpu = new GpuArbiter({
    limit,
    release: {
      mlx: async () => { events.push('release mlx'); if (fail === 'mlx') throw new Error('down'); },
      comfy: async () => { events.push('release comfy'); },
    },
    log: (m) => logs.push(m),
  });
  return { gpu, logs };
}

describe('GPU shared by the MLX server and the max-quality ComfyUI', () => {
  it('first frees the other server (it may hold models from before an API restart), then runs calls for the holder at once, together', async () => {
    const events: string[] = [];
    const { gpu } = arbiter(events);
    expect(gpu.holder).toBe(null);
    const a = pending(events, 'mlx-a');
    const b = pending(events, 'mlx-b');
    const pa = gpu.use('mlx', a.fn);
    const pb = gpu.use('mlx', b.fn);
    await tick();
    await tick();
    expect(events).toEqual(['release comfy', 'start mlx-a', 'start mlx-b']);
    const c = pending(events, 'mlx-c');
    const pc = gpu.use('mlx', c.fn);
    await tick();
    expect(events.at(-1)).toBe('start mlx-c');
    a.finish();
    b.finish();
    c.finish();
    expect(await Promise.all([pa, pb, pc])).toEqual(['mlx-a', 'mlx-b', 'mlx-c']);
    expect(events.filter((e) => e.startsWith('release'))).toEqual(['release comfy']);
  });

  it('hands the GPU to ComfyUI only after the MLX calls end and MLX has freed its models, and back again', async () => {
    const events: string[] = [];
    const { gpu } = arbiter(events);
    const m1 = pending(events, 'mlx-1');
    const c1 = pending(events, 'comfy-1');
    const m2 = pending(events, 'mlx-2');
    await gpu.use('mlx', async () => undefined);
    events.splice(0);
    const p1 = gpu.use('mlx', m1.fn);
    await tick();
    const pc = gpu.use('comfy', c1.fn);
    await tick();
    // A new MLX call arriving while ComfyUI waits goes after it (ComfyUI is not starved).
    const p2 = gpu.use('mlx', m2.fn);
    await tick();
    expect(events).toEqual(['start mlx-1']);
    m1.finish();
    await p1;
    await tick();
    expect(events).toEqual(['start mlx-1', 'end mlx-1', 'release mlx', 'start comfy-1']);
    expect(gpu.holder).toBe('comfy');
    c1.finish();
    await pc;
    await tick();
    expect(events.slice(4)).toEqual(['end comfy-1', 'release comfy', 'start mlx-2']);
    m2.finish();
    await p2;
    expect(gpu.holder).toBe('mlx');
  });

  it('serves every waiting max-quality photo in the same turn (one model load for all)', async () => {
    const events: string[] = [];
    const { gpu } = arbiter(events);
    const c1 = pending(events, 'comfy-1');
    const c2 = pending(events, 'comfy-2');
    const p1 = gpu.use('comfy', c1.fn);
    const p2 = gpu.use('comfy', c2.fn);
    await tick();
    await tick();
    expect(events).toEqual(['release mlx', 'start comfy-1', 'start comfy-2']);
    c1.finish();
    c2.finish();
    await Promise.all([p1, p2]);
    expect(events.filter((e) => e.startsWith('release'))).toEqual(['release mlx']);
  });

  it('does not let a queue of max-quality photos starve the MLX calls waiting for them', async () => {
    const events: string[] = [];
    const { gpu } = arbiter(events);
    const c1 = pending(events, 'comfy-1');
    const m1 = pending(events, 'mlx-1');
    const c2 = pending(events, 'comfy-2');
    const p1 = gpu.use('comfy', c1.fn);
    await tick();
    await tick();
    const pm = gpu.use('mlx', m1.fn);
    await tick();
    const p2 = gpu.use('comfy', c2.fn);
    await tick();
    expect(events).toEqual(['release mlx', 'start comfy-1']);
    c1.finish();
    await p1;
    await tick();
    expect(events.slice(2)).toEqual(['end comfy-1', 'release comfy', 'start mlx-1']);
    m1.finish();
    await pm;
    await tick();
    expect(events.slice(5)).toEqual(['end mlx-1', 'release mlx', 'start comfy-2']);
    c2.finish();
    await p2;
  });

  it('lets in one MLX call at a time when limited, in order, so each one’s timeout starts when it runs', async () => {
    const events: string[] = [];
    const { gpu } = arbiter(events, null, { mlx: 1 });
    const a = pending(events, 'mlx-a');
    const b = pending(events, 'mlx-b');
    const c = pending(events, 'mlx-c');
    const pa = gpu.use('mlx', a.fn);
    const pb = gpu.use('mlx', b.fn);
    const pc = gpu.use('mlx', c.fn);
    await tick();
    await tick();
    expect(events).toEqual(['release comfy', 'start mlx-a']);
    a.finish();
    await pa;
    await tick();
    expect(events.slice(2)).toEqual(['end mlx-a', 'start mlx-b']);
    b.finish();
    await pb;
    await tick();
    c.finish();
    await pc;
    expect(events.slice(4)).toEqual(['end mlx-b', 'start mlx-c', 'end mlx-c']);
  });

  it('keeps going when freeing a side fails, and a call that throws still gives the GPU back', async () => {
    const events: string[] = [];
    const { gpu, logs } = arbiter(events, 'mlx');
    await gpu.use('mlx', async () => undefined);
    events.splice(0);
    await expect(gpu.use('comfy', async () => { throw new Error('ComfyUI crashed'); })).rejects.toThrow('ComfyUI crashed');
    expect(logs.some((l) => l.includes('freeing mlx failed'))).toBe(true);
    const m = await gpu.use('mlx', async () => 'ok');
    expect(m).toBe('ok');
    expect(events).toEqual(['release mlx', 'release comfy']);
  });
});

describe('the MLX grace: the steps of a standard photo under way are not cut by a max-quality photo', () => {
  afterEach(() => vi.useRealTimers());
  function graced(events: string[]) {
    return new GpuArbiter({
      limit: { mlx: 1, comfy: 1 },
      grace: { mlx: 60_000 },
      linger: 5_000,
      release: {
        mlx: async () => { events.push('release mlx'); },
        comfy: async () => { events.push('release comfy'); },
      },
    });
  }

  it('lets the photo’s next MLX step go first, and hands the GPU over once the MLX server has been idle for a moment', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const gpu = graced(events);
    await gpu.use('mlx', async () => undefined);
    events.splice(0);
    const step1 = pending(events, 'mlx-1');
    const p1 = gpu.use('mlx', step1.fn);
    await vi.advanceTimersByTimeAsync(0);
    const qwen = pending(events, 'comfy');
    const pc = gpu.use('comfy', qwen.fn);
    step1.finish();
    await p1;
    // The photo's next step comes 2 s later (work off the GPU in between): it still goes first.
    await vi.advanceTimersByTimeAsync(2_000);
    const step2 = pending(events, 'mlx-2');
    const p2 = gpu.use('mlx', step2.fn);
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual(['start mlx-1', 'end mlx-1', 'start mlx-2']);
    step2.finish();
    await p2;
    await vi.advanceTimersByTimeAsync(4_990);
    expect(events.at(-1)).toBe('end mlx-2');
    await vi.advanceTimersByTimeAsync(10);
    expect(events.slice(4)).toEqual(['release mlx', 'start comfy']);
    // While Qwen draws, a new MLX call waits for it: ComfyUI has no grace.
    const step3 = pending(events, 'mlx-3');
    const p3 = gpu.use('mlx', step3.fn);
    await vi.advanceTimersByTimeAsync(0);
    expect(events.at(-1)).toBe('start comfy');
    qwen.finish();
    await pc;
    await vi.advanceTimersByTimeAsync(0);
    expect(events.slice(6)).toEqual(['end comfy', 'release comfy', 'start mlx-3']);
    step3.finish();
    await p3;
  });

  it('but the max-quality photo waits no longer than the grace, however many MLX calls come', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const gpu = graced(events);
    await gpu.use('mlx', async () => undefined);
    events.splice(0);
    const call = (i: number) => gpu.use('mlx', async () => {
      events.push(`mlx ${i}`);
      await new Promise((r) => setTimeout(r, 10_000));
    });
    const calls = [call(0)];
    await vi.advanceTimersByTimeAsync(0);
    const qwen = pending(events, 'comfy');
    const pc = gpu.use('comfy', qwen.fn);
    for (let i = 1; i < 9; i++) calls.push(call(i));
    // Calls of 10 s one after another: the ones that start within the 60 s grace run first.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events).toEqual(['mlx 0', 'mlx 1', 'mlx 2', 'mlx 3', 'mlx 4', 'mlx 5', 'release mlx', 'start comfy']);
    qwen.finish();
    await pc;
    await vi.advanceTimersByTimeAsync(30_000);
    await Promise.all(calls);
    expect(events.slice(8)).toEqual(['end comfy', 'release comfy', 'mlx 6', 'mlx 7', 'mlx 8']);
  });

  it('a max-quality photo with nothing else on the MLX server waits only the moment of idleness', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const gpu = graced(events);
    await gpu.use('mlx', async () => undefined);
    events.splice(0);
    const qwen = pending(events, 'comfy');
    const pc = gpu.use('comfy', qwen.fn);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(events).toEqual(['release mlx', 'start comfy']);
    qwen.finish();
    await pc;
  });
});

describe('the turns as production sets them (GPU_TURNS)', () => {
  afterEach(() => vi.useRealTimers());

  it('a standard photo’s retry, after the vision check (10-20 s on the CPU), still goes before a waiting max-quality photo', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const gpu = new GpuArbiter({
      ...GPU_TURNS,
      release: { mlx: async () => { events.push('release mlx'); }, comfy: async () => { events.push('release comfy'); } },
    });
    await gpu.use('mlx', async () => undefined);
    events.splice(0);
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // The attempt: klein (30 s), then the naming (3 s) alongside the vision check (20 s, off the GPU).
    const photo = (async () => {
      await gpu.use('mlx', async () => { events.push('klein 1'); await sleep(30_000); });
      await Promise.all([gpu.use('mlx', async () => { events.push('naming'); await sleep(3_000); }), sleep(20_000)]);
      await gpu.use('mlx', async () => { events.push('klein 2 (retry)'); await sleep(30_000); });
    })();
    await vi.advanceTimersByTimeAsync(10_000);
    const qwen = gpu.use('comfy', async () => { events.push('qwen'); });
    await vi.advanceTimersByTimeAsync(80_000);
    await photo;
    await vi.advanceTimersByTimeAsync(GPU_TURNS.linger);
    await qwen;
    expect(events).toEqual(['klein 1', 'naming', 'klein 2 (retry)', 'release mlx', 'qwen']);
  });
});
