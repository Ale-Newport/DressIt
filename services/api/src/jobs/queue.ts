/**
 * Background jobs. Production: BullMQ on Redis (retries with backoff, separate
 * worker process: `pnpm dev:worker`). Development/tests: an in-process queue with
 * the same semantics so the API works without a separate worker.
 */
import { Queue, Worker, type ConnectionOptions } from 'bullmq';

export interface ImageAnalysisJob {
  importJobId: string;
  userId: string;
}

export interface AttemptInfo {
  attempt: number;
  isLastAttempt: boolean;
}

export type JobProcessor = (job: ImageAnalysisJob, attempt: AttemptInfo) => Promise<void>;

/** Image generation (studio photo, avatar render): slow and GPU-bound, its own queue. */
export interface GenerationJob {
  generationId: string;
  userId: string;
}
export type GenerationProcessor = (job: GenerationJob, attempt: AttemptInfo) => Promise<void>;
const GENERATION_QUEUE = 'image-generation';
const GENERATION_ATTEMPTS = 2;

/** Catalogue photo of a garment: reverse image search + generative packshot (network/GPU-bound). */
export interface CatalogPhotoJob {
  catalogPhotoId: string;
  userId: string;
  /** The quality asked for (absent: standard). Each quality has its own lane: see CATALOG_LANES. */
  quality?: 'standard' | 'max';
}
export type CatalogPhotoProcessor = (job: CatalogPhotoJob, attempt: AttemptInfo) => Promise<void>;
type CatalogLane = 'standard' | 'max';
/**
 * Catalogue photos run in two lanes: standard ones (about a minute, CATALOG_PHOTO_CONCURRENCY at a time)
 * and max-quality ones (minutes each, one at a time, as the GPU draws one Qwen photo at a time). A
 * wardrobe imported in max quality then never holds the slots of other users' standard photos.
 */
const CATALOG_LANES: Record<CatalogLane, string> = { standard: 'catalog-photo', max: 'catalog-photo-max' };
const laneOf = (job: CatalogPhotoJob): CatalogLane => (job.quality === 'max' ? 'max' : 'standard');
const CATALOG_ATTEMPTS = 2;

const MAX_ATTEMPTS = 5;

export interface JobQueue {
  enqueueImageAnalysis(job: ImageAnalysisJob): Promise<void>;
  startWorker(processor: JobProcessor, concurrency?: number): Promise<void>;
  enqueueGeneration(job: GenerationJob): Promise<void>;
  startGenerationWorker(processor: GenerationProcessor): Promise<void>;
  enqueueCatalogPhoto(job: CatalogPhotoJob): Promise<void>;
  startCatalogPhotoWorker(processor: CatalogPhotoProcessor, concurrency?: number): Promise<void>;
  close(): Promise<void>;
  readonly mode: 'bullmq' | 'inline';
}

const QUEUE = 'image-analysis';

export class BullJobQueue implements JobQueue {
  readonly mode = 'bullmq' as const;
  private readonly queue: Queue;
  private worker: Worker | null = null;
  private generationQueue: Queue | null = null;
  private generationWorker: Worker | null = null;
  private readonly catalogQueues: Partial<Record<CatalogLane, Queue>> = {};
  private readonly catalogWorkers: Worker[] = [];
  private readonly connection: ConnectionOptions;
  constructor(redisUrl: string) {
    const u = new URL(redisUrl);
    this.connection = { host: u.hostname, port: Number(u.port || 6379), ...(u.password ? { password: decodeURIComponent(u.password) } : {}), maxRetriesPerRequest: null };
    this.queue = new Queue(QUEUE, { connection: this.connection });
  }
  async enqueueImageAnalysis(job: ImageAnalysisJob) {
    await this.queue.add('analyze', job, {
      jobId: job.importJobId,
      attempts: MAX_ATTEMPTS,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }
  async startWorker(processor: JobProcessor, concurrency = 2) {
    this.worker = new Worker(
      QUEUE,
      async (j) => processor(j.data as ImageAnalysisJob, { attempt: j.attemptsMade + 1, isLastAttempt: j.attemptsMade + 1 >= (j.opts.attempts ?? MAX_ATTEMPTS) }),
      { connection: this.connection, concurrency },
    );
  }
  private genQueue(): Queue {
    this.generationQueue ??= new Queue(GENERATION_QUEUE, { connection: this.connection });
    return this.generationQueue;
  }
  async enqueueGeneration(job: GenerationJob) {
    await this.genQueue().add('generate', job, {
      jobId: job.generationId,
      attempts: GENERATION_ATTEMPTS,
      backoff: { type: 'fixed', delay: 15_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }
  async startGenerationWorker(processor: GenerationProcessor) {
    // One at a time: a single GPU (or Apple Silicon) renders one image at once.
    this.generationWorker = new Worker(
      GENERATION_QUEUE,
      async (j) => processor(j.data as GenerationJob, { attempt: j.attemptsMade + 1, isLastAttempt: j.attemptsMade + 1 >= (j.opts.attempts ?? GENERATION_ATTEMPTS) }),
      { connection: this.connection, concurrency: 1, lockDuration: 10 * 60_000 },
    );
  }
  async enqueueCatalogPhoto(job: CatalogPhotoJob) {
    const lane = laneOf(job);
    const queue = (this.catalogQueues[lane] ??= new Queue(CATALOG_LANES[lane], { connection: this.connection }));
    await queue.add('catalog-photo', job, {
      jobId: `${job.catalogPhotoId}-${Date.now()}`,
      attempts: CATALOG_ATTEMPTS,
      backoff: { type: 'fixed', delay: 20_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }
  async startCatalogPhotoWorker(processor: CatalogPhotoProcessor, concurrency = 2) {
    for (const lane of ['standard', 'max'] as const) {
      this.catalogWorkers.push(
        new Worker(
          CATALOG_LANES[lane],
          async (j) => processor(j.data as CatalogPhotoJob, { attempt: j.attemptsMade + 1, isLastAttempt: j.attemptsMade + 1 >= (j.opts.attempts ?? CATALOG_ATTEMPTS) }),
          { connection: this.connection, concurrency: lane === 'max' ? 1 : concurrency, lockDuration: 20 * 60_000 },
        ),
      );
    }
  }
  async close() {
    await this.worker?.close();
    await this.generationWorker?.close();
    for (const w of this.catalogWorkers) await w.close();
    await this.queue.close();
    await this.generationQueue?.close();
    for (const q of Object.values(this.catalogQueues)) await q.close();
  }
}

/** In-process queue with retries; used in tests and single-process development. */
export class InlineJobQueue implements JobQueue {
  readonly mode = 'inline' as const;
  private processor: JobProcessor | null = null;
  private generationProcessor: GenerationProcessor | null = null;
  private catalogProcessor: CatalogPhotoProcessor | null = null;
  /** Generation runs one job at a time, like the real worker. */
  private generationChain: Promise<void> = Promise.resolve();
  /** Catalogue photos run in their lane (CATALOG_LANES), in order: standard ones CATALOG_PHOTO_CONCURRENCY at a time. */
  private readonly catalogLanes: Record<CatalogLane, { limit: number; running: number; waiting: Array<() => void> }> = {
    standard: { limit: 1, running: 0, waiting: [] },
    max: { limit: 1, running: 0, waiting: [] },
  };
  /** Photo analyses, a few at a time like the Redis worker (each one holds database connections and calls the vision and AI services). */
  private readonly analysisLane: { limit: number; running: number; waiting: Array<() => void> } = { limit: 2, running: 0, waiting: [] };
  private readonly pending = new Set<Promise<void>>();
  private readonly retries: number;
  constructor(retries = 2) {
    this.retries = retries;
  }
  async enqueueImageAnalysis(job: ImageAnalysisJob) {
    const run = async () => {
      for (let attempt = 0; attempt <= this.retries; attempt++) {
        try {
          if (!this.processor) return;
          await this.processor(job, { attempt: attempt + 1, isLastAttempt: attempt >= this.retries });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
        }
      }
    };
    const p = this.slot(this.analysisLane, run).finally(() => this.pending.delete(p));
    this.pending.add(p);
  }
  async startWorker(processor: JobProcessor, concurrency = 2) {
    this.processor = processor;
    this.analysisLane.limit = Math.max(1, concurrency);
  }
  async enqueueGeneration(job: GenerationJob) {
    const run = async () => {
      for (let attempt = 0; attempt < GENERATION_ATTEMPTS; attempt++) {
        try {
          if (!this.generationProcessor) return;
          await this.generationProcessor(job, { attempt: attempt + 1, isLastAttempt: attempt + 1 >= GENERATION_ATTEMPTS });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    };
    const p = (this.generationChain = this.generationChain.then(run, run)).finally(() => this.pending.delete(p));
    this.pending.add(p);
  }
  async startGenerationWorker(processor: GenerationProcessor) {
    this.generationProcessor = processor;
  }
  async enqueueCatalogPhoto(job: CatalogPhotoJob) {
    const run = async () => {
      for (let attempt = 0; attempt < CATALOG_ATTEMPTS; attempt++) {
        try {
          if (!this.catalogProcessor) return;
          await this.catalogProcessor(job, { attempt: attempt + 1, isLastAttempt: attempt + 1 >= CATALOG_ATTEMPTS });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    };
    const p = this.slot(this.catalogLanes[laneOf(job)], run).finally(() => this.pending.delete(p));
    this.pending.add(p);
  }
  private async slot(lane: { limit: number; running: number; waiting: Array<() => void> }, run: () => Promise<void>): Promise<void> {
    if (lane.running < lane.limit) lane.running++;
    else await new Promise<void>((r) => lane.waiting.push(r));
    try {
      await run();
    } finally {
      // Hand the slot to the next job waiting, if any.
      const next = lane.waiting.shift();
      if (next) next();
      else lane.running--;
    }
  }
  async startCatalogPhotoWorker(processor: CatalogPhotoProcessor, concurrency = 1) {
    this.catalogProcessor = processor;
    this.catalogLanes.standard.limit = Math.max(1, concurrency);
  }
  /** Test helper: wait for all in-flight jobs. */
  async drain() {
    while (this.pending.size) await Promise.all([...this.pending]);
  }
  async close() {
    await this.drain();
  }
}
