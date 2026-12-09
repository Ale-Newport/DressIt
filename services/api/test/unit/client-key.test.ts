import { describe, expect, it } from 'vitest';
import { ipKey, rateLimitKey } from '../../src/lib/client-key.ts';
import { TokenService } from '../../src/lib/tokens.ts';

const req = (headers: Record<string, string>, remote = '10.0.0.7') => ({ headers, socket: { remoteAddress: remote } }) as never;

describe('rate-limit keys', () => {
  it('group IPv6 by /64 and keep IPv4 as is', () => {
    expect(ipKey('203.0.113.9')).toBe('203.0.113.9');
    expect(ipKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:db8:1:2::1')).toBe(ipKey('2001:0db8:0001:0002:ffff::9'));
    expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
  });

  it('use the verified account, whatever the spelling of its token', async () => {
    const tokens = new TokenService('t'.repeat(48));
    const key = rateLimitKey({ supabase: null, tokens } as never);
    const token = await tokens.signAccess('11111111-1111-4111-8111-111111111111');
    expect(await key(req({ authorization: `Bearer ${token}` }))).toBe('u:11111111-1111-4111-8111-111111111111');
    expect(await key(req({ authorization: `Bearer ${token} ` }))).toBe('u:11111111-1111-4111-8111-111111111111');
  });

  it('count invalid tokens and forwarded-for headers by the address Cloudflare reports', async () => {
    const key = rateLimitKey({ supabase: null, tokens: new TokenService('t'.repeat(48)) } as never);
    const cf = { 'cf-connecting-ip': '198.51.100.4' };
    const keys = new Set(await Promise.all(Array.from({ length: 5 }, (_, i) => key(req({ ...cf, authorization: `Bearer junk${i}`, 'x-forwarded-for': `6.6.6.${i}` })))));
    expect([...keys]).toEqual(['ip:198.51.100.4']);
    expect(await key(req({}))).toBe('ip:10.0.0.7');
  });
});
