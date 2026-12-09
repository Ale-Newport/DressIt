import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { scrubEvent, scrubText } from '../../src/lib/sentry.ts';

describe('backend error reports carry no personal data or secrets', () => {
  it('removes emails, tokens, keys, signed URL parameters and connection strings', () => {
    const s = scrubText(
      'fail for ana@example.com GET /v1/images/abc?v=1&u=42&exp=99&sig=deadbeef Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc sb_secret_abcdefgh123 postgres://dressit_app:pw@db/x',
    );
    expect(s).not.toMatch(/ana@example|deadbeef|eyJhbGci|sb_secret_abc|:pw@/);
    expect(s).toContain('<email>');
    expect(s).toContain('sig=<redacted>');
  });

  it('keeps only the method, the path and the user id of the request', () => {
    const e = scrubEvent({
      type: undefined,
      request: { method: 'POST', url: 'https://api/v1/me?token=x', data: { password: 'p' }, headers: { authorization: 'Bearer t' }, cookies: { a: 'b' } },
      user: { id: 'u1', email: 'ana@example.com', ip_address: '1.2.3.4' },
      extra: { body: 'x' },
      breadcrumbs: [{ message: 'ana@example.com' }],
      exception: { values: [{ value: 'boom ana@example.com', stacktrace: { frames: [{ vars: { password: 'p' } }] } }] },
    } as ErrorEvent);
    expect(e.request).toEqual({ method: 'POST', url: 'https://api/v1/me' });
    expect(e.user).toEqual({ id: 'u1' });
    expect(e.extra).toBeUndefined();
    expect(e.breadcrumbs).toBeUndefined();
    expect(e.exception?.values?.[0]?.value).toBe('boom <email>');
    expect(e.exception?.values?.[0]?.stacktrace?.frames?.[0]?.vars).toBeUndefined();
  });
});
