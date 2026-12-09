/**
 * One GPU, two model servers that do not fit in memory together on this 64 GB Mac: the MLX server
 * (FLUX.2 klein + the vision-language model, ~36 GB) and ComfyUI with Qwen-Image-Edit-2511 (~22 GB), which
 * makes the max-quality studio photo. The API hands the GPU to one of them at a time:
 *
 * - a call for the server that holds the GPU starts at once (MLX: one at a time, as the server works);
 * - a call for the other one waits until the holder's calls have finished; then the holder frees its
 *   models (MLX: POST /v1/release, they load again on its next call in ~5 s; ComfyUI: POST /free) and the
 *   GPU changes hands;
 * - while the other side is waiting, new calls for the holder wait too, so neither side starves: a burst
 *   of MLX calls cannot keep a max-quality photo waiting forever, nor a queue of max-quality photos the
 *   MLX calls (each switch serves every call waiting for that side);
 * - except within the holder's grace (MLX only): a standard photo is several MLX calls in a row (naming
 *   the garment, the preview, the photo, its checks), so once a max-quality photo waits, the MLX server
 *   still takes new calls for a while, and the GPU changes hands when it has been idle for a moment or
 *   the grace has run out. Otherwise a max-quality photo would cut in between two of those calls, and
 *   the standard photo would wait minutes more for each one;
 * - when the API starts, either server may still hold its models (the API restarted, they did not), so
 *   the first call frees the other server before it runs.
 *
 * In-process: the API is the only client of both servers in production (the benchmark scripts are not,
 * and must not run while it works).
 */
export type GpuSide = 'mlx' | 'comfy';

export interface GpuArbiterOptions {
  /** Frees the side's models before the GPU changes hands; a failure is logged and the switch goes on. */
  release: Record<GpuSide, () => Promise<void>>;
  /**
   * Most calls of a side running at once (default: no limit). The MLX server works one call at a time:
   * letting in one at a time keeps a call's timeout from running out while it waits in the server's queue
   * (after a max-quality photo, every MLX call that waited for it would start at once).
   */
  limit?: Partial<Record<GpuSide, number>>;
  /**
   * How long a side keeps taking new calls once the other one is waiting, in ms (default 0: it stops at
   * once). The other side waits at most this long, plus the end of the calls under way.
   */
  grace?: Partial<Record<GpuSide, number>>;
  /** Within the grace, how long an idle holder waits for its next call before the GPU changes hands (ms). */
  linger?: number;
  log?: (message: string) => void;
}

export class GpuArbiter {
  /** null until the first call: after an API restart, either server may still hold its models. */
  private holderSide: GpuSide | null = null;
  private active = 0;
  private readonly waiting: Record<GpuSide, Array<() => void>> = { mlx: [], comfy: [] };
  private switching = false;
  /** When the side that does not hold the GPU started waiting for it; null: it is not waiting. */
  private contestedSince: number | null = null;
  private lingerTimer: ReturnType<typeof setTimeout> | null = null;
  private lingered = false;
  private readonly opts: GpuArbiterOptions;

  constructor(opts: GpuArbiterOptions) {
    this.opts = opts;
  }

  /** The side that holds the GPU now (or is about to, while a switch is under way); null before the first call. */
  get holder(): GpuSide | null {
    return this.holderSide;
  }

  /** Runs `fn` once `side` holds the GPU; the GPU is kept until it settles. */
  async use<T>(side: GpuSide, fn: () => Promise<T>): Promise<T> {
    await this.acquire(side);
    try {
      return await fn();
    } finally {
      this.active--;
      this.next();
    }
  }

  private acquire(side: GpuSide): Promise<void> {
    if (!this.switching && this.holderSide === side && !this.waiting.mlx.length && !this.waiting.comfy.length && this.room(side)) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      if (this.holderSide && side !== this.holderSide && !this.switching) this.contestedSince ??= Date.now();
      this.waiting[side].push(resolve);
      this.next();
    });
  }

  private room(side: GpuSide): boolean {
    return this.active < (this.opts.limit?.[side] ?? Infinity);
  }

  /** Lets in whoever comes next once nothing holds the GPU. */
  private next(): void {
    if (this.switching) return;
    const from = this.holderSide;
    if (from && !this.waiting[other(from)].length) {
      this.admit(from);
      return;
    }
    if (from && this.graceLeft(from) > 0) {
      // The other side waits, but the holder may finish what it is doing first.
      if (this.admit(from) || this.active > 0) return this.stopLinger();
      if (!this.lingered) return this.startLinger(from);
    }
    if (this.active > 0) return;
    const to: GpuSide | null = from ? other(from) : this.waiting.mlx.length ? 'mlx' : this.waiting.comfy.length ? 'comfy' : null;
    if (!to) return;
    const freeing = other(to);
    this.stopLinger();
    this.switching = true;
    const t0 = Date.now();
    const waited = from && this.contestedSince !== null ? `, ${to} waited ${Math.round((t0 - this.contestedSince) / 1000)} s` : '';
    void this.opts
      .release[freeing]()
      .catch((e: unknown) => this.opts.log?.(`gpu: freeing ${freeing} failed: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        this.holderSide = to;
        this.switching = false;
        // Calls for the side just freed that arrived meanwhile start waiting now.
        this.contestedSince = this.waiting[freeing].length ? Date.now() : null;
        this.opts.log?.(`gpu: ${from ?? 'start'} → ${to}${waited}, ${freeing} freed in ${Date.now() - t0} ms (${this.waiting[to].length} waiting)`);
        if (!this.admit(to)) this.next();
      });
  }

  /** How much longer `side` may keep taking calls while the other side waits (ms). */
  private graceLeft(side: GpuSide): number {
    const grace = this.opts.grace?.[side] ?? 0;
    return this.contestedSince === null ? grace : grace - (Date.now() - this.contestedSince);
  }

  private startLinger(side: GpuSide): void {
    this.lingerTimer ??= setTimeout(() => {
      this.lingerTimer = null;
      this.lingered = true;
      this.next();
    }, Math.max(0, Math.min(this.opts.linger ?? 0, this.graceLeft(side))));
  }

  private stopLinger(): void {
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    this.lingerTimer = null;
    this.lingered = false;
  }

  /** Lets in the side's waiting calls, as many as its limit allows; returns how many. */
  private admit(side: GpuSide): number {
    let n = 0;
    while (this.waiting[side].length && this.room(side)) {
      this.active++;
      n++;
      this.waiting[side].shift()!();
    }
    return n;
  }
}

const other = (side: GpuSide): GpuSide => (side === 'mlx' ? 'comfy' : 'mlx');
