/** What leaves the device in a crash report: no tokens, signed-URL queries, request bodies, base64 blobs or emails. */
import { scrubBreadcrumb, scrubEvent } from '@/lib/scrub';

const JWT = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiI0MiJ9.c2lnbmF0dXJl';
const SIGNED = 'https://dressit-api.anewportd.workers.dev/v1/files/u/abc/g1.webp?u=0b6f3c1e-9d4e-4f7a-8f1a-2c3d4e5f6a7b&sig=deadbeef';
const BLOB = `data:image/jpeg;base64,${'/9j/4AAQSkZJRgABAQ'.repeat(20)}`;

describe('scrubEvent', () => {
  it('drops the Authorization header, cookies, the body and the query string of the request', () => {
    const out = scrubEvent({
      request: {
        url: SIGNED,
        method: 'POST',
        headers: { Authorization: `Bearer ${JWT}`, Accept: 'application/json' },
        data: '{"password":"una-clave-larga"}',
        cookies: { sb: 'x' },
        query_string: 'u=0b6f&sig=deadbeef',
      },
    });
    expect(out.request).toEqual({ url: 'https://dressit-api.anewportd.workers.dev/v1/files/u/abc/g1.webp', method: 'POST', headers: { Accept: 'application/json' } });
  });

  it('redacts emails, tokens, signed URLs and base64 blobs in messages and extras', () => {
    const out = scrubEvent({
      message: `Login failed for lucia@example.test with ${JWT}`,
      exception: { values: [{ type: 'ApiError', value: `GET ${SIGNED} failed`, stacktrace: { frames: [{ filename: 'app:///main.jsbundle', function: 'request' }] } }] },
      extra: { image: BLOB, nested: { accessToken: 'abc', refresh_token: 'def', note: 'Bearer abc.def.ghi' } },
      user: { id: 'u1', email: 'lucia@example.test', ip_address: '10.0.0.1' },
    });
    expect(out.message).toBe('Login failed for [email] with [token]');
    expect(out.exception.values[0]!.value).toBe('GET https://dressit-api.anewportd.workers.dev/v1/files/u/abc/g1.webp failed');
    expect(out.exception.values[0]!.stacktrace).toEqual({ frames: [{ filename: 'app:///main.jsbundle', function: 'request' }] });
    expect(out.extra).toEqual({ image: '[base64]', nested: { note: 'Bearer [token]' } });
    expect(out.user).toEqual({ id: 'u1' });
  });

  it('keeps ordinary diagnostics as they are', () => {
    const event = { message: 'Network request failed', tags: { route: '/garment/:id' }, contexts: { app: { app_version: '0.2.0' } } };
    expect(scrubEvent(structuredClone(event))).toEqual(event);
  });
});

describe('scrubBreadcrumb', () => {
  it('strips queries from fetch breadcrumbs and redacts their messages', () => {
    const out = scrubBreadcrumb({ category: 'fetch', data: { method: 'GET', url: SIGNED, status_code: 200 }, message: `opened ${BLOB} for ana@x.es` });
    expect(out).toEqual({
      category: 'fetch',
      data: { method: 'GET', url: 'https://dressit-api.anewportd.workers.dev/v1/files/u/abc/g1.webp', status_code: 200 },
      message: 'opened [base64] for [email]',
    });
  });

  it('drops request and response bodies a breadcrumb may carry', () => {
    expect(scrubBreadcrumb({ category: 'xhr', data: { url: 'https://api.test/v1/auth/login', body: '{"password":"x"}', response: '{"accessToken":"y"}' } })).toEqual({
      category: 'xhr',
      data: { url: 'https://api.test/v1/auth/login' },
    });
  });
});
