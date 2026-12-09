/** Analytics send only the allowlisted events and properties, never anything that identifies a person. */
import { sanitizeEvent, screenName } from '@/lib/analytics';

describe('sanitizeEvent', () => {
  it('refuses events that are not on the list', () => {
    expect(sanitizeEvent('user_signed_in', { email: 'ana@example.test' })).toBeNull();
    expect(sanitizeEvent('$identify')).toBeNull();
  });

  it('keeps only the properties the event allows', () => {
    expect(sanitizeEvent('garment_capture_completed', { duration_ms: 5400, count: 3, email: 'ana@example.test', garmentId: 'g1' })).toEqual({ duration_ms: 5400, count: 3 });
    expect(sanitizeEvent('outfit_created', { outfitId: 'o1' })).toEqual({});
  });

  it('drops values that look like a URL, an email, a token or base64', () => {
    expect(sanitizeEvent('ai_generation_failed', { kind: 'https://api.test/v1/files/x.webp?sig=1', error_code: 'ana@example.test', duration_ms: 1200 })).toEqual({ duration_ms: 1200 });
    expect(sanitizeEvent('paywall_viewed', { source: 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiI0MiJ9.sig' })).toEqual({});
    expect(sanitizeEvent('purchase_completed', { product_id: 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbg==' })).toEqual({});
    expect(sanitizeEvent('ai_generation_failed', { kind: 'catalog_photo', error_code: 'quota_exceeded', duration_ms: Number.NaN })).toEqual({ kind: 'catalog_photo', error_code: 'quota_exceeded' });
  });

  it('keeps ordinary values', () => {
    expect(sanitizeEvent('purchase_completed', { product_id: 'dressit_premium_monthly' })).toEqual({ product_id: 'dressit_premium_monthly' });
    expect(sanitizeEvent('navigation_error', { route: '/garment/:id' })).toEqual({ route: '/garment/:id' });
  });
});

describe('screenName', () => {
  it('replaces ids in the path with :id', () => {
    expect(screenName('/garment/0b6f3c1e-9d4e-4f7a-8f1a-2c3d4e5f6a7b')).toBe('/garment/:id');
    expect(screenName('/capture/review/1234')).toBe('/capture/review/:id');
    expect(screenName('/trips/kq3Zt9xYbR2mW8vLp4Hc')).toBe('/trips/:id');
  });

  it('leaves named routes alone', () => {
    expect(screenName('/')).toBe('/');
    expect(screenName('/outfit/builder')).toBe('/outfit/builder');
    expect(screenName('/profile/style-profile')).toBe('/profile/style-profile');
  });
});

describe('trackGeneration', () => {
  const RUNNING = new Set(['queued', 'generating']);
  const OK = new Set(['ready']);
  const job = (status: string, finishedAt: string | null = null) => ({ id: 'j1', status, createdAt: '2026-12-09T10:00:00.000Z', finishedAt });

  async function load() {
    const capture = jest.fn();
    let mod!: typeof import('@/lib/analytics');
    jest.isolateModules(() => {
      process.env.EXPO_PUBLIC_POSTHOG_KEY = 'phc_test';
      jest.doMock('posthog-react-native', () => ({ __esModule: true, default: jest.fn(() => ({ capture, optIn: jest.fn(async () => {}) })) }));
      mod = require('@/lib/analytics');
    });
    delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
    await mod.setAnalyticsConsent(true);
    return { capture, trackGeneration: mod.trackGeneration };
  }

  it('reports a job polling saw finish, with its duration, once', async () => {
    const { capture, trackGeneration } = await load();
    trackGeneration('catalog_photo', job('generating'), job('ready', '2026-12-09T10:00:12.500Z'), RUNNING, OK);
    trackGeneration('catalog_photo', job('generating'), job('ready', '2026-12-09T10:00:12.500Z'), RUNNING, OK);
    expect(capture.mock.calls).toEqual([['ai_generation_succeeded', { kind: 'catalog_photo', duration_ms: 12_500 }]]);
  });

  it('reports a failure with its status as the error code', async () => {
    const { capture, trackGeneration } = await load();
    trackGeneration('tryon', job('queued'), job('failed', '2026-12-09T10:01:00.000Z'), RUNNING, OK);
    expect(capture.mock.calls).toEqual([['ai_generation_failed', { kind: 'tryon', duration_ms: 60_000, error_code: 'failed' }]]);
  });

  it('ignores jobs that were already finished, still running or first seen', async () => {
    const { capture, trackGeneration } = await load();
    trackGeneration('catalog_photo', job('ready'), job('ready'), RUNNING, OK);
    trackGeneration('catalog_photo', job('queued'), job('generating'), RUNNING, OK);
    trackGeneration('catalog_photo', undefined, job('ready'), RUNNING, OK);
    expect(capture).not.toHaveBeenCalled();
  });
});

describe('consent', () => {
  function fresh() {
    const ctor = jest.fn();
    const client = { capture: jest.fn(), identify: jest.fn(), reset: jest.fn(), optIn: jest.fn(async () => {}), optOut: jest.fn(async () => {}), screen: jest.fn() };
    let mod!: typeof import('@/lib/analytics');
    jest.isolateModules(() => {
      process.env.EXPO_PUBLIC_POSTHOG_KEY = 'phc_test';
      jest.doMock('posthog-react-native', () => ({
        __esModule: true,
        default: jest.fn((...a: unknown[]) => {
          ctor(...a);
          return client;
        }),
      }));
      mod = require('@/lib/analytics');
    });
    delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
    return { ctor, client, mod };
  }

  it('creates no PostHog client and sends nothing for a signed-in user who has not consented', async () => {
    const { ctor, mod } = fresh();
    mod.identifyAnalytics('user-1');
    mod.trackScreen('/armario');
    mod.track('outfit_created');
    await mod.setAnalyticsConsent(false);
    expect(ctor).not.toHaveBeenCalled();
  });

  it('identifies only after consent, without remote feature flags, and forgets the identity when consent is withdrawn', async () => {
    const { ctor, client, mod } = fresh();
    mod.identifyAnalytics('user-1');
    await mod.setAnalyticsConsent(true);
    expect(ctor).toHaveBeenCalledTimes(1);
    expect(ctor.mock.calls[0][1]).toMatchObject({ disableRemoteFeatureFlags: true, preloadFeatureFlags: false });
    expect(client.identify).toHaveBeenCalledWith('user-1');
    await mod.setAnalyticsConsent(false);
    expect(client.optOut).toHaveBeenCalled();
    expect(client.reset).toHaveBeenCalled();
    mod.track('outfit_created');
    expect(client.capture).not.toHaveBeenCalled();
  });
});
