import { ApiError } from '@/api/client';

export type PlanBlock = { kind: 'premium'; feature: string; message: string } | { kind: 'quota'; feature: string; limit: number; message: string };

/**
 * The server's "this is part of Premium" (402 premium_required) or "this month's allowance is spent"
 * (429 quota_exceeded) answers; null for anything else, including the plain 429 rate limit.
 */
export function planBlockOf(err: unknown): PlanBlock | null {
  if (!(err instanceof ApiError)) return null;
  const details = (err.details ?? {}) as { feature?: unknown; limit?: unknown };
  const feature = typeof details.feature === 'string' ? details.feature : '';
  if (err.status === 402 && err.code === 'premium_required') return { kind: 'premium', feature, message: err.message };
  if (err.status === 429 && err.code === 'quota_exceeded') return { kind: 'quota', feature, limit: typeof details.limit === 'number' ? details.limit : 0, message: err.message };
  return null;
}
