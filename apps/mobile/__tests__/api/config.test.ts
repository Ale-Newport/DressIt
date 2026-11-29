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
