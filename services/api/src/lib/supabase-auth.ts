import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { unauthorized, unavailable } from './errors.ts';

export interface SupabaseUser {
  id: string;
  email: string;
  displayName: string;
}

/**
 * Supabase Auth from the API's side: access tokens checked against the project's public signing keys
 * (ES256, JWKS cached up to 10 minutes as Supabase advises) and the admin call that deletes a user.
 * The secret key is only needed for that deletion.
 */
export class SupabaseAuth {
  private readonly url: string;
  private readonly secretKey: string | undefined;
  private readonly issuer: string;
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;
  constructor(url: string, secretKey?: string, jwks?: ReturnType<typeof createRemoteJWKSet>) {
    this.url = url.replace(/\/+$/, '');
    this.secretKey = secretKey;
    this.issuer = `${this.url}/auth/v1`;
    this.jwks = jwks ?? createRemoteJWKSet(new URL(`${this.issuer}/.well-known/jwks.json`), { cacheMaxAge: 10 * 60_000, cooldownDuration: 30_000 });
  }

  async verify(token: string): Promise<SupabaseUser> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.jwks, { issuer: this.issuer, audience: 'authenticated', algorithms: ['ES256', 'RS256'] }));
    } catch {
      throw unauthorized();
    }
    if (payload.role !== 'authenticated' || typeof payload.sub !== 'string') throw unauthorized();
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    const meta = (payload.user_metadata ?? {}) as Record<string, unknown>;
    const name = [meta.full_name, meta.name, meta.display_name].find((v): v is string => typeof v === 'string' && v.trim().length > 0);
    return { id: payload.sub, email, displayName: (name ?? email.split('@')[0] ?? 'DressIt').trim().slice(0, 80) || 'DressIt' };
  }

  /** Deletes the Supabase Auth user (sessions and refresh tokens go with it). */
  async deleteUser(id: string, fetcher: typeof fetch = fetch): Promise<void> {
    if (!this.secretKey) throw unavailable('Falta SUPABASE_SECRET_KEY para eliminar la cuenta de acceso.');
    const res = await fetcher(`${this.issuer}/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { apikey: this.secretKey, authorization: `Bearer ${this.secretKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok && res.status !== 404) throw unavailable(`Supabase Auth respondió ${res.status} al eliminar la cuenta.`);
  }
}
