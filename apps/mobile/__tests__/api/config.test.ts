import { normalizeApiUrl, probeServer } from '@/api/config';

describe('normalizeApiUrl', () => {
  it('accepts an https address, adding the scheme and dropping the trailing slash', () => {
    expect(normalizeApiUrl('  extension-orientation.trycloudflare.com/ ')).toBe('https://extension-orientation.trycloudflare.com');
    expect(normalizeApiUrl('HTTPS://Api.Example.com:8443/dressit/')).toBe('https://api.example.com:8443/dressit');
  });

  it('allows plain HTTP only on loopback, which App Transport Security also allows', () => {
    expect(normalizeApiUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeApiUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(normalizeApiUrl('http://192.168.1.20:3000')).toBeNull();
  });

  it('rejects what is not a server address', () => {
    expect(normalizeApiUrl('')).toBeNull();
    expect(normalizeApiUrl('not a url')).toBeNull();
    expect(normalizeApiUrl('ftp://example.com')).toBeNull();
    expect(normalizeApiUrl('https://example.com/?a=1')).toBeNull();
  });
});

describe('probeServer', () => {
  const reply = (status: number, body: unknown) => jest.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('is true only when /health answers like the DressIt API', async () => {
    const ok = reply(200, { status: 'ok' });
    expect(await probeServer('https://api.example.com', ok)).toBe(true);
    expect(ok).toHaveBeenCalledWith('https://api.example.com/health', expect.anything());
    expect(await probeServer('https://api.example.com', reply(200, { hello: 'world' }))).toBe(false);
    expect(await probeServer('https://api.example.com', reply(502, { status: 'ok' }))).toBe(false);
  });

  it('is false when the request fails', async () => {
    const down = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;
    expect(await probeServer('https://api.example.com', down)).toBe(false);
  });
});

describe('rediscoverServer', () => {
  const load = () => {
    process.env.EXPO_PUBLIC_SERVER_SWITCH = '1';
    process.env.EXPO_PUBLIC_DISCOVERY_URL = 'https://gist.example.com/raw/dressit-server.json';
    let mod: typeof import('@/api/config');
    jest.isolateModules(() => {
      mod = require('@/api/config');
    });
    return mod!;
  };
  afterEach(() => {
    delete process.env.EXPO_PUBLIC_SERVER_SWITCH;
    delete process.env.EXPO_PUBLIC_DISCOVERY_URL;
  });
  const fetchFor = (apiUrl: string, healthy = true) =>
    jest.fn(async (url: string) => {
      if (url.startsWith('https://gist.example.com/')) return new Response(JSON.stringify({ apiUrl }), { status: 200 });
      return new Response(JSON.stringify(healthy ? { status: 'ok' } : {}), { status: healthy ? 200 : 530 });
    }) as unknown as typeof fetch;

  it('moves to the address the discovery file names when it answers, keeping it like a manual choice', async () => {
    const cfg = load();
    const moved = jest.fn();
    cfg.onServerMoved(moved);
    const f = fetchFor('https://new-tunnel.trycloudflare.com/');
    await expect(cfg.rediscoverServer('https://old-tunnel.trycloudflare.com', f, 1_000_000)).resolves.toBe('https://new-tunnel.trycloudflare.com');
    expect(cfg.apiUrlOverride()).toBe('https://new-tunnel.trycloudflare.com');
    expect(moved).toHaveBeenCalledWith('https://new-tunnel.trycloudflare.com');
    // The CDN cache of the raw file is skipped.
    expect((f as jest.Mock).mock.calls[0][0]).toMatch(/dressit-server\.json\?ts=\d+$/);
  });

  it('stays when the file names the same address, an address that does not answer, or plain http', async () => {
    const cfg = load();
    expect(await cfg.rediscoverServer('https://same.trycloudflare.com', fetchFor('https://same.trycloudflare.com'), 1_000_000)).toBeNull();
    cfg.resetDiscoveryForTests();
    expect(await cfg.rediscoverServer('https://old.trycloudflare.com', fetchFor('https://dead.trycloudflare.com', false), 2_000_000)).toBeNull();
    cfg.resetDiscoveryForTests();
    expect(await cfg.rediscoverServer('https://old.trycloudflare.com', fetchFor('http://localhost:3000'), 3_000_000)).toBeNull();
  });

  it('asks at most once every 20 s', async () => {
    const cfg = load();
    const f = fetchFor('https://same.trycloudflare.com');
    await cfg.rediscoverServer('https://same.trycloudflare.com', f, 1_000_000);
    await cfg.rediscoverServer('https://same.trycloudflare.com', f, 1_010_000);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('leaves a server typed by hand alone at launch, but not when it stops answering', async () => {
    const cfg = load();
    await cfg.setApiUrlOverride('https://mine.example.com', 'manual');
    const f = fetchFor('https://new-tunnel.trycloudflare.com');
    expect(await cfg.rediscoverServer('https://mine.example.com', f, 5_000_000, { proactive: true })).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(await cfg.rediscoverServer('https://mine.example.com', f, 5_000_000)).toBe('https://new-tunnel.trycloudflare.com');
    expect(cfg.serverChosenByHand()).toBe(false);
  });

  it('treats a Cloudflare 530 or a non-JSON gateway error as nobody at that address', () => {
    const cfg = load();
    expect(cfg.isDeadAddress(530, 'text/html')).toBe(true);
    expect(cfg.isDeadAddress(502, 'text/html')).toBe(true);
    expect(cfg.isDeadAddress(503, 'application/json; charset=utf-8')).toBe(false);
    expect(cfg.isDeadAddress(500, 'text/html')).toBe(false);
  });
});
