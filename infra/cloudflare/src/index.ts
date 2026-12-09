/**
 * DressIt on Cloudflare: the public HTTPS front door and the three services, each in its own container.
 *
 *   app ──HTTPS──▶ Worker (this file) ──▶ Api container (services/api, Fastify)
 *                                           │ http://vision.internal ──▶ Vision container (services/vision, CPU)
 *                                           │ http://ai.internal ──────▶ AiServer container (services/imagegen, cloud mode)
 *                                                                          │ http://workers-ai.internal ──▶ Workers AI binding
 *
 * The containers never hold a Cloudflare token: their calls to the `.internal` hosts are intercepted by
 * this Worker (interceptOutboundHttp), which forwards them to the other container or to its own AI
 * binding. Only the Api container reaches the Internet (Supabase, R2, weather, stores).
 */
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { aiCallCostCents, containerEnv, containerRequest, ipKey, isAllowedModel, publicRoute, withinBudget, type ServiceName } from './routing.ts';

export interface Env {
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
  instance: 'lite' | 'basic' | 'standard-1' | 'standard-2' | 'standard-3' | 'standard-4';
  internet: boolean;
  /** How long the container keeps running after its last request (background jobs included). */
  idleMs: number;
  /** How long a cold start may take before the request fails (the vision service loads ~2 GB of models). */
  bootMs: number;
}

const SPECS: Record<ServiceName, Spec> = {
  api: { port: 3000, instance: 'standard-1', internet: true, idleMs: 30 * 60_000, bootMs: 60_000 },
  vision: { port: 8001, instance: 'standard-4', internet: false, idleMs: 20 * 60_000, bootMs: 180_000 },
  ai: { port: 8189, instance: 'basic', internet: false, idleMs: 20 * 60_000, bootMs: 60_000 },
};

/** One service container behind a Durable Object: started on the first request, health-checked, kept warm while used. */
abstract class Service extends DurableObject<Env> {
  protected abstract readonly name: ServiceName;
  private booting: Promise<void> | null = null;

  override async fetch(request: Request): Promise<Response> {
    // The body is read before waiting for a cold start (minutes for the vision container): a request stream
    // held that long arrives used. Bodies here are JSON or one photo (a few MB), and a retry needs a copy.
    const body = request.body ? await request.arrayBuffer() : null;
    const forContainer = () => containerRequest(new Request(request.url, { method: request.method, headers: request.headers, body }));
    await this.ready();
    const port = this.ctx.container!.getTcpPort(SPECS[this.name].port);
    try {
      return await port.fetch(forContainer());
    } catch (e) {
      // The process died or restarted under us: wait until it answers its health check again (it may be running
      // and not listening yet), then retry once.
      const state = this.ctx.container!.running ? 'still running' : 'stopped';
      console.error(`${this.name}: ${request.method} ${new URL(request.url).pathname} failed (${e instanceof Error ? e.message : String(e)}; container ${state}); retrying once`);
      await this.ready(true);
      return port.fetch(forContainer());
    }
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
    const deadline = Date.now() + spec.bootMs;
    for (let wait = 250; Date.now() < deadline; wait = Math.min(wait * 2, 3000)) {
      try {
        const res = await port.fetch('http://container/health');
        if (res.ok) {
          // The vision service reports its container's real memory limit and peak (cgroup).
          const memory = ((await res.json().catch(() => null)) as { memory?: unknown } | null)?.memory;
          if (memory) console.log(`${this.name}: healthy, memory ${JSON.stringify(memory)}`);
          return;
        }
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, wait));
    }
    throw new Error(`${this.name} did not become healthy in ${spec.bootMs / 1000} s`);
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
  async spend(cents: number, budgetCents: number): Promise<{ ok: boolean; spentCents: number }> {
    const key = `ai-spend:${new Date().toISOString().slice(0, 7)}`;
    const spent = (await this.ctx.storage.get<number>(key)) ?? 0;
    if (!withinBudget(spent, cents, budgetCents)) return { ok: false, spentCents: spent };
    await this.ctx.storage.put(key, spent + cents);
    return { ok: true, spentCents: spent + cents };
  }
}

/** Handles the containers' calls to the `.internal` hosts (never reachable from the Internet). */
export class Internal extends WorkerEntrypoint<Env, { target: 'vision' | 'ai' | 'workers-ai' }> {
  override async fetch(request: Request): Promise<Response> {
    switch (this.ctx.props.target) {
      case 'vision':
        return this.env.VISION.getByName('main').fetch(request);
      case 'ai':
        return this.env.AI_SERVER.getByName('main').fetch(request);
      case 'workers-ai':
        return runModel(this.env, request);
    }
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
  const charge = await env.AI_SERVER.getByName('main').spend(aiCallCostCents(model, env), Number.isFinite(budget) ? budget : 0);
  if (!charge.ok) {
    console.warn(`Workers AI: monthly budget reached (${charge.spentCents.toFixed(1)} ¢ of ${budget} ¢), call refused`);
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

export default {
  async fetch(request, env): Promise<Response> {
    const route = publicRoute(new URL(request.url).pathname);
    if (route === 'health') return Response.json({ status: 'ok', edge: true, time: new Date().toISOString() });
    if (route === 'blocked') return Response.json({ error: { code: 'not_found', message: 'Ruta no encontrada.' } }, { status: 404 });
    const { success } = await env.PUBLIC_LIMIT.limit({ key: ipKey(request.headers.get('cf-connecting-ip') ?? 'unknown') });
    if (!success) return Response.json({ error: { code: 'rate_limited', message: 'Demasiadas peticiones. Espera un momento.' } }, { status: 429, headers: { 'retry-after': '60' } });
    try {
      return await env.API.getByName('main').fetch(request);
    } catch (e) {
      console.error('api container unavailable', e);
      return Response.json({ error: { code: 'unavailable', message: 'DressIt se está iniciando. Inténtalo de nuevo en unos segundos.' } }, { status: 503, headers: { 'retry-after': '5' } });
    }
  },

  /**
   * Daily: wakes the API once (its start-up recovers interrupted jobs and its health check touches the
   * database, which also keeps a Supabase Free project from pausing after 7 idle days).
   */
  async scheduled(_event, env): Promise<void> {
    const res = await env.API.getByName('main').fetch('http://dressit.internal/ready');
    if (!res.ok) throw new Error(`daily check: /ready answered ${res.status}`);
  },
} satisfies ExportedHandler<Env>;
