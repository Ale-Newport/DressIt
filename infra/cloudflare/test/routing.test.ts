import { describe, expect, it } from 'vitest';
import { aiCallCostCents, containerEnv, containerRequest, ipKey, isAllowedModel, publicRoute, withinBudget } from '../src/routing.ts';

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
