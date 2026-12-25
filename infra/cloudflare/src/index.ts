/**
 * DressIt on Cloudflare: the public HTTPS front door and the three services, each in its own container.
 *
 *   app ──HTTPS──▶ Worker (this file) ──▶ Api container (services/api, Fastify)
 *                                           │ http://vision.internal ──▶ Mac or Vision container (services/vision, CPU)
 *                                           │ http://ai.internal ──────▶ Mac or AiServer container (services/imagegen, cloud mode)
 *                                                                          │ http://workers-ai.internal ──▶ Workers AI binding
 *
 * The containers never hold a Cloudflare token: their calls to the `.internal` hosts are intercepted by
 * this Worker (interceptOutboundHttp), which forwards them to the other container or to its own AI
 * binding. Only the Api container reaches the Internet (Neon Postgres, R2, weather, stores).
 */
import { stagingOverflow } from './staging.ts';
import { macFirst } from './mac.ts';
import { admission } from './admission.ts';
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { addContainerTime, aiCallCostCents, containerEnv, containerRequest, containersWithinBudget, ipKey, isAllowedModel, publicRoute, Slots, visionModelsLoaded, withinBudget, type ContainerUsage, type InstanceType, type ServiceName } from './routing.ts';

export interface Env {
  MAC_GATEWAY?: Fetcher;
  MAC_SECRET?: string;
  AI: Ai;
  API: DurableObjectNamespace<Api>;
  VISION: DurableObjectNamespace<Vision>;
  AI_SERVER: DurableObjectNamespace<AiServer>;
  PUBLIC_LIMIT: RateLimit;
  /** Every other variable and secret (strings) is configuration handed to the containers by containerEnv(). */
  [key: string]: unknown;
}

interface Spec {
  port: number;
  instance: InstanceType;
  internet: boolean;
  /** How long the container keeps running after its last request (background jobs included). */
  idleMs: number;
  /** How long a cold start may take before the request fails (the vision service loads ~2 GB of models). */
  bootMs: number;
  /** Requests the container gets at once; the rest wait their turn here. Unset: no limit. */
  concurrency?: number;
  /** Whether its /health answer means it can take requests. Unset: any 200. */
  ready?: (health: unknown) => boolean;
}

const SPECS: Record<ServiceName, Spec> = {
  // Idle times are short on purpose: a sleeping container costs nothing, and its running time counts against
  // the monthly container cap (containerBudgetCents).
  api: { port: 3000, instance: 'standard-1', internet: true, idleMs: 10 * 60_000, bootMs: 60_000 },
  // One request at a time. With two (an import's analysis beside its express photo's cut-out) staging peaked at
  // 11.0 GiB of the container's 12 and the analysis took ~100 s instead of 7; one at a time, 5 GiB. The memory
  // peak is logged (reportMemory). It waits for its models (`ready`): loading them inside a request is slow.
  vision: { port: 8001, instance: 'standard-4', internet: false, idleMs: 5 * 60_000, bootMs: 360_000, concurrency: 1, ready: visionModelsLoaded },
  ai: { port: 8189, instance: 'basic', internet: false, idleMs: 5 * 60_000, bootMs: 60_000 },
};

/** Extra spend on containers allowed each month beyond what Workers Paid includes; 0 (the default) allows none. */
const containerBudgetCents = (env: Env) => Number(env.CONTAINER_EXTRA_BUDGET_CENTS ?? 0) || 0;
/** Where the month's container time is added up (one object, so charges never race). */
const meter = (env: Env) => env.AI_SERVER.getByName('meter');
const METER_TICK_MS = 60_000;

/** One service container behind a Durable Object: started on the first request, health-checked, kept warm while used. */
abstract class Service extends DurableObject<Env> {
  protected abstract readonly name: ServiceName;
  private booting: Promise<void> | null = null;
  private slots: Slots | null = null;
  private memoryReportedAt = 0;

  override async fetch(request: Request): Promise<Response> {
    // The body is read before waiting for a cold start (minutes for the vision container): a request stream
    // held that long arrives used. Bodies here are JSON or one photo (a few MB), and a retry needs a copy.
    const body = request.body ? await request.arrayBuffer() : null;
    const forContainer = () => containerRequest(new Request(request.url, { method: request.method, headers: request.headers, body }));
    if (!this.ctx.container?.running && !(await meter(this.env).containersAllowed(containerBudgetCents(this.env)))) {
      if (this.name === 'api') {
        const response = await stagingOverflow(this.env, request, body);
        if (response) return response;
      }
      console.warn(`${this.name}: monthly container allowance used up, not starting`);
      return Response.json(
        { error: { code: 'budget_paused', message: 'DressIt ha llegado a su límite de uso de este mes y está en pausa hasta el día 1.' } },
        { status: 503 },
      );
    }
    this.slots ??= new Slots(SPECS[this.name].concurrency ?? Infinity);
    await this.slots.acquire();
    try {
      return await this.forward(request, forContainer);
    } finally {
      this.slots.release();
    }
  }

  private async forward(request: Request, forContainer: () => Request): Promise<Response> {
    await this.ready();
    const port = this.ctx.container!.getTcpPort(SPECS[this.name].port);
    try {
      const res = await port.fetch(forContainer());
      this.ctx.waitUntil(this.reportMemory(port));
      return res;
    } catch (e) {
      // The process died or restarted under us: wait until it answers its health check again (it may be running
      // and not listening yet), then retry once.
      const state = this.ctx.container!.running ? 'still running' : 'stopped';
      console.error(`${this.name}: ${request.method} ${new URL(request.url).pathname} failed (${e instanceof Error ? e.message : String(e)}; container ${state}); retrying once`);
      await this.ready(true);
      return port.fetch(forContainer());
    }
  }

  /** The vision service's memory peak, at most once a minute while it is used (its /health has it). */
  private async reportMemory(port: Fetcher): Promise<void> {
    if (!SPECS[this.name].ready || Date.now() - this.memoryReportedAt < 60_000) return;
    this.memoryReportedAt = Date.now();
    const health = await port
      .fetch('http://container/health')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    const memory = (health as { memory?: unknown } | null)?.memory;
    if (memory) console.log(`${this.name}: memory ${JSON.stringify(memory)}`);
  }

  /** `recheck`: wait for the health check even if the container is running (after a failed request). */
  private ready(recheck = false): Promise<void> {
    const c = this.ctx.container;
    if (!c) throw new Error(`no container configured for ${this.name}`);
    if (c.running && !this.booting && !recheck) return Promise.resolve();
    this.booting ??= this.boot().finally(() => {
      this.booting = null;
    });
    return this.booting;
  }

  private async boot(): Promise<void> {
    const c = this.ctx.container!;
    const spec = SPECS[this.name];
    if (!c.running) {
      c.start({ image: c.images.base, instance: spec.instance, enableInternet: spec.internet, env: containerEnv(this.name, this.env) });
      // Running time is charged to the monthly meter once a minute by alarm() until the container stops.
      if (!(await this.ctx.storage.get<number>('tick'))) await this.ctx.storage.put('tick', Date.now());
      await this.ctx.storage.setAlarm(Date.now() + METER_TICK_MS);
      // Why a container stopped (out of memory, a crash) is otherwise nowhere to be seen from here: a request
      // it was serving only gets "Network connection lost". Shown by `wrangler tail` and the Worker's logs.
      const started = Date.now();
      const after = () => `${Math.round((Date.now() - started) / 1000)} s`;
      c.monitor().then(
        () => console.log(`${this.name}: container exited after ${after()}`),
        (e: unknown) => console.error(`${this.name}: container stopped after ${after()}: ${e instanceof Error ? e.message : String(e)}`),
      );
      await this.intercepts();
    }
    await c.setInactivityTimeout(spec.idleMs);
    const port = c.getTcpPort(spec.port);
    const started = Date.now();
    const deadline = started + spec.bootMs;
    let reported = 0;
    let last = 'not listening';
    for (let wait = 250; Date.now() < deadline; wait = Math.min(wait * 2, 3000)) {
      try {
        const res = await port.fetch('http://container/health');
        const health: unknown = res.ok ? await res.json().catch(() => null) : null;
        // The vision service reports its models and its container's memory (cgroup): logged while it loads,
        // since a container that dies here leaves no other trace.
        const { models, memory } = (health ?? {}) as { models?: Record<string, boolean>; memory?: unknown };
        last = res.ok ? `models ${models ? Object.values(models).filter(Boolean).length + '/' + Object.keys(models).length : '?'}, memory ${JSON.stringify(memory ?? null)}` : `health ${res.status}`;
        if (res.ok && (!spec.ready || spec.ready(health))) {
          if (memory) console.log(`${this.name}: ready after ${Math.round((Date.now() - started) / 1000)} s, ${last}`);
          return;
        }
      } catch {
        // not listening yet
      }
      if (Date.now() - reported > 30_000) {
        reported = Date.now();
        if (Date.now() - started > 5_000) console.log(`${this.name}: starting, ${Math.round((Date.now() - started) / 1000)} s, ${last}`);
      }
      await new Promise((r) => setTimeout(r, wait));
    }
    throw new Error(`${this.name} not ready in ${spec.bootMs / 1000} s (${last})`);
  }

  /**
   * Charges the time since the last tick to the month's container meter. Once the allowance is used up the
   * container is stopped (requests then get 503 budget_paused until the 1st). A stopped container is charged
   * up to this tick, at most a minute too much: the meter only ever counts high.
   */
  override async alarm(): Promise<void> {
    const c = this.ctx.container;
    const tick = await this.ctx.storage.get<number>('tick');
    if (!c || !tick) return;
    const now = Date.now();
    const ok = await meter(this.env).chargeContainer(SPECS[this.name].instance, (now - tick) / 1000, containerBudgetCents(this.env));
    if (c.running && ok) {
      await this.ctx.storage.put('tick', now);
      await this.ctx.storage.setAlarm(now + METER_TICK_MS);
      return;
    }
    await this.ctx.storage.delete('tick');
    if (c.running) {
      console.warn(`${this.name}: monthly container allowance used up, stopping the container`);
      await c.destroy();
    }
  }

  /** Where this container's calls to the `.internal` hosts go. */
  protected async intercepts(): Promise<void> {}
}

export class Api extends Service {
  protected readonly name = 'api';
  protected override async intercepts() {
    const c = this.ctx.container!;
    await c.interceptOutboundHttp('vision.internal', this.ctx.exports.Internal({ props: { target: 'vision' } }));
    await c.interceptOutboundHttp('ai.internal', this.ctx.exports.Internal({ props: { target: 'ai' } }));
    await c.interceptOutboundHttp('mail.internal', this.ctx.exports.Internal({ props: { target: 'mail' } }));
  }
}

export class Vision extends Service {
  protected readonly name = 'vision';
}

export class AiServer extends Service {
  protected readonly name = 'ai';
  protected override async intercepts() {
    await this.ctx.container!.interceptOutboundHttp('workers-ai.internal', this.ctx.exports.Internal({ props: { target: 'workers-ai' } }));
  }

  /**
   * The hard monthly cap on Workers AI: every call is charged its estimated cost here (one Durable Object,
   * so calls never race) before it runs, and refused once the month's budget would be passed. Whatever the
   * API counts or misses, no call reaches Workers AI past AI_MONTHLY_BUDGET_CENTS.
   */
  async spend(cents: number, budgetCents: number, dailyBudgetCents = 0): Promise<{ ok: boolean; spentCents: number }> {
    const now = new Date().toISOString();
    const key = `ai-spend:${now.slice(0, 7)}`;
    const dayKey = `ai-spend-day:${now.slice(0, 10)}`;
    const spent = (await this.ctx.storage.get<number>(key)) ?? 0;
    const spentToday = (await this.ctx.storage.get<number>(dayKey)) ?? 0;
    if (!withinBudget(spent, cents, budgetCents) || !withinBudget(spentToday, cents, dailyBudgetCents)) return { ok: false, spentCents: spent };
    await this.ctx.storage.put({ [key]: spent + cents, [dayKey]: spentToday + cents });
    return { ok: true, spentCents: spent + cents };
  }

  /** The month's container time so far (on the `meter` object only). */
  private async containerUsage(): Promise<[string, ContainerUsage]> {
    const key = `containers:${new Date().toISOString().slice(0, 7)}`;
    return [key, (await this.ctx.storage.get<ContainerUsage>(key)) ?? { memGiBs: 0, vcpuS: 0, diskGBs: 0 }];
  }

  /** Adds `seconds` of one instance to the month; false once the month is past its allowance. */
  async chargeContainer(instance: InstanceType, seconds: number, allowedCents: number): Promise<boolean> {
    const [key, usage] = await this.containerUsage();
    const next = addContainerTime(usage, instance, Math.max(0, seconds));
    await this.ctx.storage.put(key, next);
    return containersWithinBudget(next, allowedCents);
  }

  async containersAllowed(allowedCents: number): Promise<boolean> {
    return containersWithinBudget((await this.containerUsage())[1], allowedCents);
  }
}

/** Handles the containers' calls to the `.internal` hosts (never reachable from the Internet). */
export class Internal extends WorkerEntrypoint<Env, { target: 'vision' | 'ai' | 'workers-ai' | 'mail' }> {
  override async fetch(request: Request): Promise<Response> {
    switch (this.ctx.props.target) {
      case 'vision':
        return macFirst('vision', request, this.env, (r) => this.env.VISION.getByName('main').fetch(r));
      case 'ai':
        return macFirst('ai', request, this.env, (r) => this.env.AI_SERVER.getByName('main').fetch(r));
      case 'workers-ai':
        return runModel(this.env, request);
      case 'mail':
        return sendMail(this.env, request);
    }
  }
}

/**
 * POST http://mail.internal {from, to, subject, text}: the API's password-reset emails, sent with Cloudflare
 * Email Service through a `send_email` binding named EMAIL (docs/neon.md, "Correo"). Without the binding
 * (no sending domain configured yet) it answers 503 and the API tells the user to write to support.
 */
async function sendMail(env: Env, request: Request): Promise<Response> {
  const email = env.EMAIL as { send?: (m: { from: string; to: string; subject: string; text: string }) => Promise<unknown> } | undefined;
  if (request.method !== 'POST' || typeof email?.send !== 'function') return new Response('mail not configured', { status: 503 });
  const m = (await request.json()) as { from?: string; to?: string; subject?: string; text?: string };
  if (!m.from || !m.to || !m.subject || !m.text || m.from !== env.MAIL_FROM) return new Response('bad mail', { status: 400 });
  try {
    await email.send({ from: m.from, to: m.to, subject: m.subject, text: m.text });
    return new Response(null, { status: 202 });
  } catch (e) {
    console.error(`mail: send failed (${e instanceof Error ? e.message : String(e)})`);
    return new Response('send failed', { status: 502 });
  }
}

/**
 * POST http://workers-ai.internal/<model id> → the REST API's envelope {success, result | errors}, so the
 * AI server talks to this binding exactly as it talks to api.cloudflare.com when run on a laptop.
 */
async function runModel(env: Env, request: Request): Promise<Response> {
  const model = decodeURIComponent(new URL(request.url).pathname.slice(1));
  if (request.method !== 'POST' || !isAllowedModel(model, env)) return Response.json({ success: false, errors: [{ message: 'model not allowed' }] }, { status: 403 });
  const budget = Number(env.AI_MONTHLY_BUDGET_CENTS ?? 0);
  const daily = Number(env.AI_DAILY_BUDGET_CENTS ?? 0);
  const charge = await env.AI_SERVER.getByName('main').spend(aiCallCostCents(model, env), Number.isFinite(budget) ? budget : 0, Number.isFinite(daily) ? daily : 0);
  if (!charge.ok) {
    console.warn(`Workers AI: daily or monthly budget reached (${charge.spentCents.toFixed(1)} ¢ this month), call refused`);
    return Response.json({ success: false, errors: [{ message: 'monthly AI budget reached' }] }, { status: 402 }); // final: not retried
  }
  const type = request.headers.get('content-type') ?? '';
  try {
    const input = type.startsWith('multipart/form-data') ? { multipart: { body: request.body, contentType: type } } : await request.json();
    const result = await env.AI.run(model as Parameters<Ai['run']>[0], input as never);
    return Response.json({ success: true, result });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Same codes as the REST API: a filtered output is the caller's to retry with another seed (400).
    const status = /flagged|3030/i.test(message) ? 400 : /capacity|rate|429|3040/i.test(message) ? 429 : 502;
    return Response.json({ success: false, errors: [{ message }] }, { status });
  }
}

// A new instance name drains the previous release without cancelling active requests.
// Cron and public traffic must use the same API instance.
function apiInstance(env: Env) {
  return env.API.getByName(typeof env.API_INSTANCE === 'string' ? env.API_INSTANCE : 'main');
}

export default {
  async fetch(request, env): Promise<Response> {
    const route = publicRoute(new URL(request.url).pathname);
    if (route === 'health') return Response.json({ status: 'ok', edge: true, time: new Date().toISOString() });
    if (route === 'blocked') return Response.json({ error: { code: 'not_found', message: 'Ruta no encontrada.' } }, { status: 404 });
    const { success } = await env.PUBLIC_LIMIT.limit({ key: ipKey(request.headers.get('cf-connecting-ip') ?? 'unknown') });
    if (!success)
      return Response.json({ error: { code: 'rate_limited', message: 'Demasiadas peticiones. Espera un momento.' } }, { status: 429, headers: { 'retry-after': '60' } });
    const admitted = await admission(request, env);
    if (admitted === 'not_found') return Response.json({ error: { code: 'not_found', message: 'Ruta no encontrada.' } }, { status: 404 });
    if (admitted === 'unauthorized') return Response.json({ error: { code: 'unauthorized', message: 'Necesitas iniciar sesión.' } }, { status: 401 });
    try {
      return await apiInstance(env).fetch(request);
    } catch (e) {
      console.error('api container unavailable', e);
      return Response.json(
        { error: { code: 'unavailable', message: 'DressIt se está iniciando. Inténtalo de nuevo en unos segundos.' } },
        { status: 503, headers: { 'retry-after': '5' } },
      );
    }
  },

  /**
   * Daily: wakes the API once, so its start-up recovers interrupted jobs. The health check
   * touches Neon, which resumes for it and suspends again after 5 idle minutes (a few CU-minutes a month).
   */
  async scheduled(_event, env): Promise<void> {
    // The catalogue job already checks Postgres. Don't wake Vision just for a staging health check.
    const res = env.SENTRY_ENVIRONMENT === 'staging' ? null : await apiInstance(env).fetch('http://dressit.internal/ready');
    if (typeof env.CATALOG_SYNC_TOKEN === 'string' && env.CATALOG_SYNC_TOKEN) {
      const sync = await apiInstance(env).fetch('http://dressit.internal/internal/catalog/sync', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + env.CATALOG_SYNC_TOKEN },
      });
      if (!sync.ok) throw new Error('catalog sync: HTTP ' + sync.status);
    }
    if (res && !res.ok) throw new Error(`daily check: /ready answered ${res.status}`);
  },
} satisfies ExportedHandler<Env>;
