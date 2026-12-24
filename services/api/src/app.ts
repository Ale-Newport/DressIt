import {syncCatalog} from './modules/catalog/sync.ts';
import { flushSentry, initSentry, reportError } from './lib/sentry.ts';
import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { rateLimitKey } from './lib/client-key.ts';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { Config } from './config.ts';
import type { AppContext } from './context.ts';
import { createDb } from './db/index.ts';
import { AppError } from './lib/errors.ts';
import { httpDuration, registry } from './lib/metrics.ts';
import { UrlSigner } from './lib/signing.ts';
import { createStorage } from './lib/storage.ts';
import { TokenService } from './lib/tokens.ts';
import { BullJobQueue, InlineJobQueue, type JobQueue } from './jobs/queue.ts';
import { createImageGenerator } from './modules/imagegen/generator.ts';
import { TryonClient } from './modules/imagegen/tryon.ts';
import { prepareLooks } from './modules/calendar/looks.ts';
import { processGeneration } from './modules/imagegen/service.ts';
import { createCatalogPhotoProviders, processCatalogPhoto, recoverInterruptedJobs } from './modules/catalog-photo/service.ts';
import { processImageAnalysis } from './modules/imports/photo-pipeline.ts';
import { VisionClient } from './modules/vision/client.ts';
import { WeatherService } from './modules/weather/service.ts';
import { createCatalogProviders } from './modules/catalog/providers.ts';
import { syncRetailers } from './modules/retail/sync.ts';
import { routes } from './routes.ts';

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}

export interface BuildOptions {
  cfg: Config;
  queue?: JobQueue;
  /** Start the job processor inside the API process (dev/tests). */
  inlineWorker?: boolean;
  /** Benches and second instances: leave the running API's interrupted jobs alone. */
  skipRecovery?: boolean;
  overrides?: Partial<AppContext>;
}

export async function buildApp(opts: BuildOptions): Promise<{ app: FastifyInstance; ctx: AppContext; close: () => Promise<void> }> {
  const { cfg } = opts;
  initSentry(cfg);
  const { db, pool } = createDb(cfg.DATABASE_URL);
  const queue = opts.queue ?? (opts.inlineWorker ? new InlineJobQueue() : new BullJobQueue(cfg.REDIS_URL));
  const imagegen = opts.overrides?.imagegen ?? createImageGenerator(cfg);
  const ctx: AppContext = {
    cfg,
    db,
    storage: createStorage(cfg),
    signer: new UrlSigner(cfg.IMAGE_URL_SECRET, cfg.API_PUBLIC_URL),
    tokens: new TokenService(cfg.JWT_SECRET),
    vision: new VisionClient(cfg.VISION_SERVICE_URL, cfg.VISION_TIMEOUT_MS),
    weather: new WeatherService(db, cfg.OPEN_METEO_API_KEY),
    queue,
    catalog: createCatalogProviders(cfg),
    imagegen,
    tryon: cfg.TRYON_SERVICE_URL ? new TryonClient(cfg.TRYON_SERVICE_URL, cfg.TRYON_TIMEOUT_MS) : null,
    catalogPhoto: createCatalogPhotoProviders(cfg, imagegen),
    ...opts.overrides,
  };
  if (opts.inlineWorker) {
    await queue.startWorker((job, attempt) => processImageAnalysis(ctx, job, attempt), cfg.IMPORT_ANALYSIS_CONCURRENCY);
    await queue.startGenerationWorker(async (job, attempt) => {
      await processGeneration(ctx, job, attempt);
      if (job.background) prepareLooks(ctx, job.userId); // the calendar's next look
    });
    await queue.startCatalogPhotoWorker(async (job, attempt) => {
      await processCatalogPhoto(ctx, job, attempt);
      prepareLooks(ctx, job.userId); // looks that were waiting for this garment's photo
    }, cfg.CATALOG_PHOTO_CONCURRENCY);
    // In-memory queue: jobs interrupted by the last stop are lost with it (the test suite starts empty).
    if (queue.mode === 'inline' && cfg.NODE_ENV !== 'test' && !opts.skipRecovery) await recoverInterruptedJobs(ctx).catch(() => undefined);
  }
  await syncRetailers(ctx.db);

  const app = Fastify({
    logger: cfg.NODE_ENV === 'test' ? false : { level: cfg.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie', 'body.password', 'body.refreshToken'] },
    bodyLimit: 2 * 1024 * 1024,
    // The client address comes from Cloudflare's cf-connecting-ip (lib/client-key.ts), never X-Forwarded-For.
    trustProxy: false,
    genReqId: () => crypto.randomUUID(),
  });

  // Operator endpoints (/docs, /metrics): checked on the matched route, so no spelling of the path gets
  // past it. Open to a request made on this machine or its network in development; through Cloudflare
  // (the Worker or the Mac's tunnel) or in production only with METRICS_TOKEN.
  const opsToken = cfg.METRICS_TOKEN ? createHash('sha256').update(`Bearer ${cfg.METRICS_TOKEN}`).digest() : null;
  app.addHook('onRequest', async (req) => {
    const route = req.routeOptions.url ?? '';
    if (route !== '/internal/catalog' && route !== '/metrics' && route !== '/docs' && !route.startsWith('/docs/')) return;
    if (opsToken && timingSafeEqual(opsToken, createHash('sha256').update(req.headers.authorization ?? '').digest())) return;
    const viaInternet = req.headers['cf-connecting-ip'] !== undefined || req.headers['cf-ray'] !== undefined;
    if (cfg.NODE_ENV === 'production' || viaInternet) throw new AppError(404, 'not_found', 'Ruta no encontrada.');
  });

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } });
  await app.register(cors, { origin: cfg.NODE_ENV === 'production' ? false : true });
  // Rate limiting is always on outside the automated test suite (which creates many users per minute).
  if (cfg.NODE_ENV !== 'test') await app.register(rateLimit, { max: 300, timeWindow: '1 minute', keyGenerator: rateLimitKey(ctx) });
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 10 } });
  await app.register(swagger, {
    openapi: {
      info: { title: 'DressIt API', version: '0.1.0', description: 'API del armario digital, estilista IA y personal shopper. Contrato de tipos: packages/shared/src/api.ts' },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.decorateRequest('userId', '');
  app.addHook('onResponse', async (req, reply) => {
    httpDuration.observe({ method: req.method, route: req.routeOptions.url ?? 'unknown', status: String(reply.statusCode) }, reply.elapsedTime / 1000);
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string; validation?: unknown }, req, reply) => {
    if (err instanceof AppError) {
      if (err.statusCode >= 500) req.log.warn({ err, details: err.details }, err.message);
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message, ...(err.details && err.statusCode < 500 ? { details: err.details } : {}) } });
    }
    if (err.statusCode === 429) return reply.status(429).send({ error: { code: 'rate_limited', message: 'Demasiadas peticiones. Espera un momento.' } });
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') return reply.status(413).send({ error: { code: 'file_too_large', message: 'La imagen supera el tamaño máximo (15 MB).' } });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: { code: err.code ?? 'bad_request', message: 'Petición no válida.' } });
    req.log.error({ err }, 'Unhandled error');
    reportError(err, { userId: req.userId || undefined, route: req.routeOptions.url, method: req.method });
    return reply.status(500).send({ error: { code: 'internal', message: 'Ha ocurrido un error inesperado. Inténtalo de nuevo.' } });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'not_found', message: 'Ruta no encontrada.' } }));

  const requireAuth = async (req: FastifyRequest, _reply: FastifyReply) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new AppError(401, 'unauthorized', 'Necesitas iniciar sesión.');
    req.userId = await ctx.tokens.verifyAccess(header.slice(7));
  };

  app.get('/health', async () => ({ status: 'ok', time: new Date().toISOString() }));
  app.get('/ready', async (_req, reply) => {
    const checks: Record<string, string> = {};
    try {
      await pool.query('select 1');
      checks.database = 'ok';
    } catch {
      checks.database = 'error';
    }
    const vision = await ctx.vision.health();
    checks.vision = vision ? `ok (${vision.backend ?? 'desconocido'})` : 'no disponible';
    checks.queue = queue.mode;
    checks.storage = ctx.storage.kind;
    return reply.status(checks.database === 'ok' ? 200 : 503).send({ status: checks.database === 'ok' ? 'ok' : 'degraded', checks });
  });
  let syncing = false;
  app.post('/internal/catalog/sync', async (req, reply) => {
    const digest = (s: string) => createHash('sha256').update(s).digest();
    if (!cfg.CATALOG_SYNC_TOKEN || !timingSafeEqual(digest(req.headers.authorization ?? ''), digest('Bearer ' + cfg.CATALOG_SYNC_TOKEN)))
      throw new AppError(404, 'not_found', 'Ruta no encontrada.');
    if (syncing) return reply.status(409).send({ busy: true });
    syncing = true;
    try {
      const report = await syncCatalog(ctx);
      if (report.failures.length) req.log.error(report, 'Fuentes de catálogo con errores');
      return reply.status(report.failures.length ? 503 : 200).send(report);
    } finally {
      syncing = false;
    }
  });
  app.get('/internal/catalog', async () => ({
    runs: await ctx.db
      .selectFrom('catalog_sync_runs')
      .select(['status', 'started_at', 'finished_at', 'integration_id', 'stats'])
      .orderBy('started_at', 'desc')
      .limit(100)
      .execute(),
    coverage: (
      await pool.query(`select brand,retailer_id,count(*) filter(where is_active) as current,count(*) filter(where not is_active) as archived,
      max(last_seen_at) as last_seen,count(e.product_id) as images_indexed from catalog_products p left join product_embeddings e on e.product_id=p.id
      where p.is_active or p.archive_until>now() group by brand,retailer_id order by brand`)
    ).rows,
  }));
  app.get('/metrics', async (_req, reply) => reply.type(registry.contentType).send(await registry.metrics()));

  await routes(app, ctx, requireAuth);

  const close = async () => {
    await flushSentry();
    await app.close();
    await queue.close();
    await db.destroy();
  };
  return { app, ctx, close };
}
