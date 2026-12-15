import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import pg from 'pg';
import type { DB } from './types.ts';

// numeric → number, date → 'YYYY-MM-DD' string (no timezone shifts), vector → number[]
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number.parseFloat(v)));
pg.types.setTypeParser(1082, (v) => v);

export type Database = Kysely<DB>;
export type Tx = Transaction<DB>;
export type { DB };

/** Errors of a connection attempt that a moment later may succeed: Neon waking its compute, a dropped socket. */
export function isTransientConnectError(e: unknown): boolean {
  const err = e as { code?: string; message?: string };
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND', '57P01', '57P03', '08000', '08001', '08003', '08006'].includes(err?.code ?? '')) return true;
  return /timeout expired|Connection terminated|compute node|compute is (starting|suspended)|endpoint is disabled|too many connections/i.test(err?.message ?? '');
}

/**
 * pg.Pool whose connect() retries transient failures with backoff (0.5, 1, 2, 4 s: ~8 s in all), enough for
 * Neon to resume a suspended compute (usually < 1 s) without the request failing. Queries are never retried:
 * only getting a connection is, so nothing runs twice.
 */
class RetryingPool extends pg.Pool {
  override connect(...args: unknown[]): never {
    if (args.length) return (super.connect as (...a: unknown[]) => never)(...args);
    const attempt = async (n: number): Promise<pg.PoolClient> => {
      try {
        return await super.connect();
      } catch (e) {
        if (n >= 4 || !isTransientConnectError(e)) throw e;
        await new Promise((r) => setTimeout(r, 500 * 2 ** n));
        return attempt(n + 1);
      }
    };
    return attempt(0) as never;
  }
}

export function createDb(connectionString: string, max = 10): { db: Database; pool: pg.Pool } {
  // Idle connections close after 30 s, well before Neon suspends an idle compute (5 min), so the pool never
  // keeps the database awake and rarely holds a socket the suspension has cut.
  const pool = new RetryingPool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, keepAlive: true, application_name: 'dressit-api' });
  // A connection cut while idle (compute suspended or restarted) must not crash the process.
  pool.on('error', (e) => console.warn(`postgres: idle connection closed (${e.message})`));
  const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  return { db, pool };
}

/**
 * Runs `fn` in a transaction scoped to a user: sets `app.user_id` so that every
 * row-level-security policy applies. All access to personal data goes through here.
 */
export async function withUser<T>(db: Database, userId: string, fn: (trx: Tx) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.user_id', ${userId}, true)`.execute(trx);
    return fn(trx);
  });
}

export function toVectorLiteral(v: ArrayLike<number>): string {
  return `[${Array.from(v, (x) => (Number.isFinite(x) ? x : 0)).join(',')}]`;
}

export function parseVector(v: unknown): number[] | null {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(Number);
  if (typeof v === 'string') return v.slice(1, -1).split(',').filter(Boolean).map(Number);
  return null;
}

export { sql };
