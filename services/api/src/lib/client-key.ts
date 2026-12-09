/**
 * Who a request counts against for rate limiting: the verified account, or else the client's address as
 * Cloudflare reports it. Nothing the client chooses: an Authorization header that does not verify, or an
 * X-Forwarded-For header, does not make a new key.
 */
import type { FastifyRequest } from 'fastify';
import type { AppContext } from '../context.ts';

/** An address as a rate-limit key: IPv4 as is, IPv6 by its /64 (one subscriber's whole prefix). */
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
 * The client's address: the one Cloudflare puts in cf-connecting-ip (it overwrites any value the client
 * sent, both at the Worker and through a tunnel), or the socket's when the request did not come through it.
 */
export function clientIp(req: FastifyRequest): string {
  const cf = req.headers['cf-connecting-ip'];
  return ipKey((Array.isArray(cf) ? cf[0] : cf) ?? req.socket.remoteAddress ?? 'unknown');
}

export function rateLimitKey(ctx: Pick<AppContext, 'supabase' | 'tokens'>) {
  return async (req: FastifyRequest): Promise<string> => {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      const token = header.slice(7).trim();
      try {
        return `u:${ctx.supabase ? (await ctx.supabase.verify(token)).id : await ctx.tokens.verifyAccess(token)}`;
      } catch {
        // not a valid session: counted by address
      }
    }
    return `ip:${clientIp(req)}`;
  };
}
