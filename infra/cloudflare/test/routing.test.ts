import { describe, expect, it } from 'vitest';
import { addContainerTime, aiCallCostCents, containerEnv, containerOverageCents, containersWithinBudget, containerRequest, ipKey, isAllowedModel, publicRoute, Slots, visionModelsLoaded, withinBudget } from '../src/routing.ts';

const env = {
  AI: {},
  DATABASE_URL: 'postgres://secret',
  JWT_SECRET: 'x'.repeat(40),
  VISION_TIMEOUT_MS: '120000',
  VISION_STUDIO_MATTE_APPLE: '0',
  CF_EDIT_MODEL: '@cf/black-forest-labs/flux-2-klein-4b',
  CF_VLM_MODEL: '@cf/qwen/qwen3.8-27b',
  lowercase_binding: 'ignored',
};

describe('publicRoute', () => {
  it('keeps operator endpoints private', () => {
    expect(publicRoute('/metrics')).toBe('blocked');
    expect(publicRoute('/docs/json')).toBe('blocked');
    expect(publicRoute('/internal/anything')).toBe('blocked');
    expect(publicRoute('/ready')).toBe('blocked');
  });
  it('matches the path the API router will see, not the raw one', () => {
    for (const p of ['/%6detrics', '/%64ocs/json', '//metrics', '/METRICS', '/%72eady', '/%69nternal/x', '/%E0%A4%A']) expect(publicRoute(p), p).toBe('blocked');
    expect(publicRoute('/v1/garments/%C3%B1')).toBe('api');
  });
  it('answers its own health check and passes the rest to the API', () => {
    expect(publicRoute('/_edge/health')).toBe('health');
    expect(publicRoute('/health')).toBe('api');
    expect(publicRoute('/v1/garments')).toBe('api');
  });
});

describe('containerEnv', () => {
  it('gives the vision service only its own settings, never the API secrets', () => {
    const v = containerEnv('vision', env);
    expect(v).not.toHaveProperty('DATABASE_URL');
    expect(v).not.toHaveProperty('JWT_SECRET');
    expect(v.VISION_STUDIO_MATTE_APPLE).toBe('0');
    expect(v.VISION_DEVICE).toBe('cpu');
  });
  it('keeps the vision service from looking for its models on the Internet it does not have', () => {
    // Without it every model load asks huggingface.co first: with connections that hang, CLIP alone took
    // 589 s and then failed; offline, all three load in 18 s from the weights baked into the image.
    expect(containerEnv('vision', env).HF_HUB_OFFLINE).toBe('1');
  });
  it('gives the AI server only its model names and the internal Workers AI host', () => {
    const a = containerEnv('ai', env);
    expect(Object.keys(a).sort()).toEqual(['AI_BACKEND', 'AI_RUN_TOKEN', 'AI_RUN_URL', 'CF_EDIT_MODEL', 'CF_VLM_MODEL', 'MLX_HOST', 'MLX_PORT']);
    expect(a.AI_RUN_URL).toBe('http://workers-ai.internal');
  });
  it('wires the API to the other containers and runs jobs inline', () => {
    const a = containerEnv('api', env);
    expect(a.DATABASE_URL).toBe('postgres://secret');
    expect(a.VISION_SERVICE_URL).toBe('http://vision.internal');
    expect(a.IMAGEGEN_MLX_URL).toBe('http://ai.internal');
    expect(a.WORKER_MODE).toBe('inline');
    expect(a).not.toHaveProperty('CF_EDIT_MODEL');
    expect(a).not.toHaveProperty('lowercase_binding');
  });
});

describe('isAllowedModel', () => {
  it('runs only the configured models', () => {
    expect(isAllowedModel('@cf/qwen/qwen3.8-27b', env)).toBe(true);
    expect(isAllowedModel('@cf/meta/llama-4-scout-17b-16e-instruct', env)).toBe(false);
    expect(isAllowedModel('@cf/meta/llama-4-scout-17b-16e-instruct', { ...env, CF_EXTRA_MODELS: ' @cf/meta/llama-4-scout-17b-16e-instruct ' })).toBe(true);
  });
});

describe('Workers AI monthly cap', () => {
  const models = { CF_EDIT_MODEL: '@cf/black-forest-labs/flux-2-klein-4b', CF_VLM_MODEL: '@cf/qwen/qwen3.8-27b' };
  it('charges each call its estimated cost, overridable per model', () => {
    expect(aiCallCostCents(models.CF_EDIT_MODEL, models)).toBe(0.19);
    expect(aiCallCostCents(models.CF_VLM_MODEL, models)).toBe(0.12);
    expect(aiCallCostCents(models.CF_VLM_MODEL, { ...models, CF_VLM_COST_CENTS: '0.3' })).toBe(0.3);
    expect(aiCallCostCents(models.CF_VLM_MODEL, { ...models, CF_VLM_COST_CENTS: 'nonsense' })).toBe(0.12);
  });
  it('refuses the call that would pass the budget; 0 means no cap', () => {
    expect(withinBudget(7499.9, 0.1, 7500)).toBe(true);
    expect(withinBudget(7499.9, 0.19, 7500)).toBe(false);
    expect(withinBudget(1e9, 0.19, 0)).toBe(true);
  });
});

describe('per-IP limit key', () => {
  it('groups IPv6 by /64', () => {
    expect(ipKey('2001:db8:1:2:aaaa::1')).toBe(ipKey('2001:db8:1:2:bbbb::2'));
    expect(ipKey('2001:db8:1:3::1')).not.toBe(ipKey('2001:db8:1:2::1'));
    expect(ipKey('198.51.100.4')).toBe('198.51.100.4');
  });
});

describe('containerRequest', () => {
  it('passes the public https request to the container over http, unchanged otherwise', async () => {
    const out = containerRequest(
      new Request('https://dressit-api-staging.example.workers.dev/v1/me/consents/photo_processing?x=1', {
        method: 'PUT',
        headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
        body: '{"granted":true}',
      }),
    );
    expect(out.url).toBe('http://dressit-api-staging.example.workers.dev/v1/me/consents/photo_processing?x=1');
    expect(out.method).toBe('PUT');
    expect(out.headers.get('authorization')).toBe('Bearer t');
    expect(await out.text()).toBe('{"granted":true}');
  });

  it('leaves an http request (the daily check, the health probe) as it is', () => {
    const req = new Request('http://dressit.internal/ready');
    expect(containerRequest(req)).toBe(req);
  });
});

describe('Slots', () => {
  it('lets in at most `max` at once, the rest in arrival order', async () => {
    const slots = new Slots(1);
    const order: string[] = [];
    const run = async (name: string, ms: number) => {
      await slots.acquire();
      order.push(`${name} in`);
      await new Promise((r) => setTimeout(r, ms));
      order.push(`${name} out`);
      slots.release();
    };
    await Promise.all([run('analyze', 20), run('matte', 1), run('check', 1)]);
    expect(order).toEqual(['analyze in', 'analyze out', 'matte in', 'matte out', 'check in', 'check out']);
  });

  it('never goes over `max` when a slot is handed over and a newcomer arrives at the same moment', async () => {
    const slots = new Slots(2);
    let inside = 0;
    let most = 0;
    const run = async () => {
      await slots.acquire();
      most = Math.max(most, ++inside);
      await new Promise((r) => setTimeout(r, Math.random() * 5));
      inside--;
      slots.release();
    };
    await Promise.all(Array.from({ length: 20 }, run));
    expect(most).toBe(2);
  });

  it('without a limit nobody waits', async () => {
    const slots = new Slots(Infinity);
    await Promise.all(Array.from({ length: 50 }, () => slots.acquire()));
  });
});

describe('visionModelsLoaded', () => {
  const models = { 'Marqo/marqo-fashionSigLIP': true, 'rembg:isnet-general-use': true, 'rembg:birefnet-general-lite': true, 'IDEA-Research/grounding-dino-tiny': true, 'facebook/sam2.1-hiera-small': true, easyocr: false };
  it('is ready once every preloaded model is in memory (OCR loads on first use)', () => {
    expect(visionModelsLoaded({ status: 'ok', models })).toBe(true);
  });
  it('waits while any of them is still loading', () => {
    expect(visionModelsLoaded({ status: 'ok', models: { ...models, 'rembg:birefnet-general-lite': false } })).toBe(false);
  });
  it('waits on a health answer without models', () => {
    expect(visionModelsLoaded({ status: 'ok' })).toBe(false);
    expect(visionModelsLoaded(null)).toBe(false);
  });
});

describe('container spend cap', () => {
  const zero = { memGiBs: 0, vcpuS: 0, diskGBs: 0 };
  it('counts an instance by its provisioned size', () => {
    expect(addContainerTime(zero, 'standard-4', 3600)).toEqual({ memGiBs: 12 * 3600, vcpuS: 4 * 3600, diskGBs: 20 * 3600 });
  });
  it('allows nothing beyond the included amounts by default', () => {
    // 375 vCPU-minutes is 93.75 minutes of a 4-vCPU instance: the first limit the vision container hits.
    expect(containersWithinBudget(addContainerTime(zero, 'standard-4', 93 * 60), 0)).toBe(true);
    expect(containersWithinBudget(addContainerTime(zero, 'standard-4', 94 * 60), 0)).toBe(false);
    expect(containerOverageCents(addContainerTime(zero, 'standard-4', 93 * 60))).toBe(0);
  });
  it('lets an explicit extra budget through, then stops', () => {
    const hour = addContainerTime(zero, 'standard-4', 3 * 3600); // 36 GiB-h, 720 vCPU-min, 60 GB-h
    const cents = containerOverageCents(hour);
    expect(cents).toBeCloseTo((11 * 3600 * 0.0000025 + 345 * 60 * 0.00002) * 100, 6);
    expect(containersWithinBudget(hour, Math.ceil(cents))).toBe(true);
    expect(containersWithinBudget(hour, Math.floor(cents))).toBe(false);
  });
});
