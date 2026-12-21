/** The Worker's decisions that need no Cloudflare runtime (unit-tested in test/routing.test.ts). */

export type ServiceName = 'api' | 'vision' | 'ai';

/**
 * The request as a container receives it: same method, path, query, headers and body, over plain HTTP.
 * Cloudflare refuses `https://` between a Worker and its container (the link is already private), and the
 * public request arrives as https.
 */
export function containerRequest(request: Request): Request {
  const url = new URL(request.url);
  if (url.protocol === 'http:') return request;
  url.protocol = 'http:';
  return new Request(url, request);
}

/**
 * What the public Worker does with a path: its own health check, refuse it, or pass it to the API.
 * Matched on the decoded path, as the API's router sees it (`/%6detrics` is `/metrics`). The API checks
 * its operator endpoints again on the matched route.
 */
export function publicRoute(pathname: string): 'health' | 'blocked' | 'api' {
  let path: string;
  try {
    path = decodeURIComponent(pathname).replace(/\/{2,}/g, '/').toLowerCase();
  } catch {
    return 'blocked'; // malformed escapes: the API would refuse them anyway
  }
  if (path === '/_edge/health') return 'health';
  // Operator-only endpoints never leave Cloudflare. /ready wakes every container (the vision one is the
  // largest): only the daily cron calls it, from inside.
  const operator = ['/metrics', '/docs', '/internal', '/ready'];
  if (operator.some((p) => path === p || path.startsWith(`${p}/`) || (p === '/docs' && path.startsWith(p)))) return 'blocked';
  return 'api';
}

const NAME = /^[A-Z][A-Z0-9_]*$/;
/** Variables only the AI server needs (the API never sees them). */
const AI_ONLY = new Set(['CF_EDIT_MODEL', 'CF_VLM_MODEL', 'CF_EXTRA_MODELS', 'AI_CONCURRENCY']);

/**
 * Environment of each container, built from the Worker's variables and secrets. Least privilege: the API
 * gets the application's configuration and secrets; the vision service only its VISION_* settings; the AI
 * server only its model names. Fixed values wire the services together through the `.internal` hosts.
 */
export function containerEnv(service: ServiceName, env: Record<string, unknown>): Record<string, string> {
  const vars = Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string' && NAME.test(e[0]));
  if (service === 'vision') {
    return {
      ...Object.fromEntries(vars.filter(([k]) => k.startsWith('VISION_'))),
      VISION_PORT: '8001',
      VISION_DEVICE: 'cpu',
      // It has no Internet and its models are baked into the image. Without this every model load first asks
      // huggingface.co for updates: with connections that hang, CLIP alone took 589 s and then failed, which
      // is how the first request after each cold start died. Offline, the three models load in 18 s.
      HF_HUB_OFFLINE: '1',
    };
  }
  if (service === 'ai') {
    return {
      ...Object.fromEntries(vars.filter(([k]) => AI_ONLY.has(k))),
      AI_BACKEND: 'workers-ai',
      AI_RUN_URL: 'http://workers-ai.internal',
      AI_RUN_TOKEN: 'binding', // the intercept is the authentication: nothing else reaches that host
      MLX_HOST: '0.0.0.0',
      MLX_PORT: '8189',
    };
  }
  return {
    ...Object.fromEntries(vars.filter(([k]) => !AI_ONLY.has(k) && k !== 'MAC_SECRET')),
    API_PORT: '3000',
    VISION_SERVICE_URL: 'http://vision.internal',
    IMAGEGEN_MLX_URL: 'http://ai.internal',
    // Jobs run inside the API process (no Redis): interrupted ones are recovered when it starts again.
    WORKER_MODE: 'inline',
  };
}

/** Only the models the AI server is configured for can be run through the Worker's binding. */
export function isAllowedModel(model: string, env: Record<string, unknown>): boolean {
  const allowed = [env.CF_EDIT_MODEL, env.CF_VLM_MODEL, ...String(env.CF_EXTRA_MODELS ?? '').split(',')]
    .filter((m): m is string => typeof m === 'string')
    .map((m) => m.trim())
    .filter(Boolean);
  return allowed.includes(model);
}

/**
 * Estimated cost of one Workers AI call, in cents (docs/costes-nube.md): a FLUX.2 klein edit at the largest
 * canvas (832×1040: 6 output tiles × 0.0287 ¢ + 2 input tiles × 0.0059 ¢ ≈ 0.18 ¢) and a Qwen VLM call
 * (~1,500 tokens in, ~150 out ≈ 0.12 ¢). Overridable per model; the Cloudflare bill is the real figure.
 */
export function aiCallCostCents(model: string, env: Record<string, unknown>): number {
  const num = (v: unknown, fallback: number) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback);
  if (model === env.CF_EDIT_MODEL) return num(env.CF_EDIT_COST_CENTS, 0.19);
  if (model === env.CF_VLM_MODEL) return num(env.CF_VLM_COST_CENTS, 0.12);
  return num(env.CF_OTHER_COST_CENTS, 0.2);
}

/** Can one more call of `cents` be made this month? A budget of 0 (unset) means no cap. */
export function withinBudget(spentCents: number, cents: number, budgetCents: number): boolean {
  return !(budgetCents > 0) || spentCents + cents <= budgetCents;
}

/** The per-IP limit's key: IPv4 as is, IPv6 by its /64 (a subscriber gets a whole prefix). Same rule as the API's. */
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => (Number.parseInt(g, 16) || 0).toString(16))
    .join(':')}::/64`;
}

/**
 * At most `max` requests at once; the rest wait in arrival order. A freed slot is handed straight to the next
 * waiter, so a request arriving at that moment cannot slip in ahead of it and go over the limit.
 */
export class Slots {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }

  async acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active--;
  }
}

/**
 * Whether the vision service has its models in memory, from its /health answer. It starts with VISION_PRELOAD=all,
 * which loads all of them but OCR in the background; a request sent before that would load them itself and, in
 * the cloud, the vision container died doing so on its first request after every cold start.
 */
export function visionModelsLoaded(health: unknown): boolean {
  const models = (health as { models?: Record<string, boolean> } | null)?.models;
  if (!models) return false;
  return Object.entries(models).every(([name, loaded]) => loaded || name === 'easyocr');
}

/** Provisioned size of each container instance type (developers.cloudflare.com/containers/platform-details/limits). */
export const INSTANCE_SIZES = {
  lite: { vcpu: 1 / 16, memGiB: 0.25, diskGB: 2 },
  basic: { vcpu: 1 / 4, memGiB: 1, diskGB: 4 },
  'standard-1': { vcpu: 1 / 2, memGiB: 4, diskGB: 8 },
  'standard-2': { vcpu: 1, memGiB: 6, diskGB: 12 },
  'standard-3': { vcpu: 2, memGiB: 8, diskGB: 16 },
  'standard-4': { vcpu: 4, memGiB: 12, diskGB: 20 },
} as const;
export type InstanceType = keyof typeof INSTANCE_SIZES;

/** A month of container use, in the units Cloudflare bills: GiB-seconds, vCPU-seconds, GB-seconds. */
export interface ContainerUsage {
  memGiBs: number;
  vcpuS: number;
  diskGBs: number;
}

/** `seconds` of one running instance added to `usage`. CPU is counted as fully used (it is billed on active use only). */
export function addContainerTime(usage: ContainerUsage, instance: InstanceType, seconds: number): ContainerUsage {
  const s = INSTANCE_SIZES[instance];
  return { memGiBs: usage.memGiBs + s.memGiB * seconds, vcpuS: usage.vcpuS + s.vcpu * seconds, diskGBs: usage.diskGBs + s.diskGB * seconds };
}

/**
 * What `usage` costs above what Workers Paid includes each month (25 GiB-h memory, 375 vCPU-min, 200 GB-h
 * disk), in cents, at Cloudflare's December 2026 prices (developers.cloudflare.com/containers/pricing).
 */
export function containerOverageCents(usage: ContainerUsage): number {
  const over = (used: number, included: number) => Math.max(0, used - included);
  return (over(usage.memGiBs, 25 * 3600) * 0.0000025 + over(usage.vcpuS, 375 * 60) * 0.00002 + over(usage.diskGBs, 200 * 3600) * 0.00000007) * 100;
}

/** Whether a month's container use stays within the included amounts plus `allowedCents` of extra spend. */
export function containersWithinBudget(usage: ContainerUsage, allowedCents: number): boolean {
  const over = (used: number, included: number) => used > included;
  if (!(allowedCents > 0)) return !over(usage.memGiBs, 25 * 3600) && !over(usage.vcpuS, 375 * 60) && !over(usage.diskGBs, 200 * 3600);
  return containerOverageCents(usage) <= allowedCents;
}
