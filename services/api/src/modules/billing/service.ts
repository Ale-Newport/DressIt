/**
 * DressIt Free and Premium (docs/suscripciones.md). The plan is what RevenueCat's webhook last wrote to
 * `subscriptions`: the app shows it and never decides it. Enforcement is on in the cloud
 * (BILLING_ENFORCED) and off on development servers, where every feature stays open.
 */
import { timingSafeEqual } from 'node:crypto';
import { PREMIUM_FEATURES, PREMIUM_ENTITLEMENT, type MeteredFeature, type PlanStatusDto, type PremiumFeature } from '@dressit/shared';
import { sql } from 'kysely';
import type { AppContext } from '../../context.ts';
import type { Tx } from '../../db/index.ts';
import { AppError, unauthorized, unavailable } from '../../lib/errors.ts';

/** A late renewal webhook does not take Premium away at the minute the period ends. */
const RENEWAL_GRACE_MS = 6 * 3600_000;

interface SubscriptionRow {
  active: boolean;
  expires_at: Date | null;
  will_renew: boolean | null;
}

async function subscription(trx: Tx): Promise<SubscriptionRow | null> {
  const r = await sql<SubscriptionRow>`select active, expires_at, will_renew from subscriptions limit 1`.execute(trx);
  return r.rows[0] ?? null;
}

export function isActive(s: SubscriptionRow | null, now = Date.now()): boolean {
  return !!s?.active && (s.expires_at === null || s.expires_at.getTime() + RENEWAL_GRACE_MS > now);
}

function limits(ctx: AppContext, premium: boolean): Record<MeteredFeature, number> {
  const c = ctx.cfg;
  return premium
    ? { studioPhoto: c.PREMIUM_STUDIO_PHOTOS_PER_MONTH, tryOn: c.PREMIUM_TRYONS_PER_MONTH }
    : { studioPhoto: c.FREE_STUDIO_PHOTOS_PER_MONTH, tryOn: c.FREE_TRYONS_PER_MONTH };
}

/** `external_api_usage.provider` of the uses whose job was deleted with its garment, outfit or import. */
const deletedUses = (feature: MeteredFeature) => `deleted:${feature}`;

/** Uses this calendar month (UTC) inside the user's RLS scope. A job that failed is not counted. */
async function used(trx: Tx, feature: MeteredFeature): Promise<number> {
  const kept = await sql<{ n: string }>`select coalesce(sum(calls), 0) as n from external_api_usage where provider = ${deletedUses(feature)} and day >= date_trunc('month', now() at time zone 'utc')::date`.execute(trx);
  const r =
    feature === 'studioPhoto'
      ? await sql<{ n: string }>`select count(*) as n from catalog_photo_jobs where mode <> 'search' and status <> 'failed' and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'`.execute(trx)
      : await sql<{ n: string }>`select count(*) as n from generation_jobs where kind = 'avatar' and status in ('queued', 'running', 'done') and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'`.execute(trx);
  return Number(r.rows[0]?.n ?? 0) + Number(kept.rows[0]?.n ?? 0);
}

/** Notes `n` uses of this month whose job no longer exists. */
export async function noteDeletedUses(trx: Tx, userId: string, feature: MeteredFeature, n: number): Promise<void> {
  if (n <= 0) return;
  await sql`insert into external_api_usage (user_id, provider, day, calls) values (${userId}, ${deletedUses(feature)}, (now() at time zone 'utc')::date, ${n})
    on conflict (user_id, provider, day) do update set calls = external_api_usage.calls + excluded.calls`.execute(trx);
}

/**
 * Runs a deletion that may take studio photos or try-ons with it (a garment, an outfit, an import) without
 * giving their uses back: importing, saving the picture and deleting it would make the allowance endless.
 */
export async function keepingUsage<T>(trx: Tx, userId: string, remove: () => Promise<T>): Promise<T> {
  const count = async () => ({ studioPhoto: await used(trx, 'studioPhoto'), tryOn: await used(trx, 'tryOn') });
  const before = await count();
  const result = await remove();
  const after = await count();
  for (const feature of ['studioPhoto', 'tryOn'] as const) await noteDeletedUses(trx, userId, feature, before[feature] - after[feature]);
  return result;
}

export async function planStatus(ctx: AppContext, trx: Tx): Promise<PlanStatusDto> {
  const s = await subscription(trx);
  const premium = !ctx.cfg.BILLING_ENFORCED || isActive(s);
  const lim = limits(ctx, premium);
  const [photos, tryOns] = await Promise.all([used(trx, 'studioPhoto'), used(trx, 'tryOn')]);
  return {
    plan: isActive(s) ? 'premium' : 'free',
    premiumUntil: isActive(s) && s?.expires_at ? s.expires_at.toISOString() : null,
    willRenew: isActive(s) ? (s?.will_renew ?? null) : null,
    usage: { studioPhoto: { used: photos, limit: lim.studioPhoto }, tryOn: { used: tryOns, limit: lim.tryOn } },
    features: Object.fromEntries(PREMIUM_FEATURES.map((f) => [f, premium])) as Record<PremiumFeature, boolean>,
  };
}

const FEATURE_NAMES: Record<PremiumFeature, string> = {
  tryOn: 'El probador virtual',
  maxQualityPhoto: 'La foto de máxima calidad',
  weekPlanner: 'Planificar la semana',
  tripCapsules: 'Las maletas de viaje',
  advancedStylist: 'El estilista conversacional',
};

/** 402 premium_required unless the user has Premium (or billing is not enforced on this server). */
export async function requirePremium(ctx: AppContext, trx: Tx, feature: PremiumFeature): Promise<void> {
  if (!ctx.cfg.BILLING_ENFORCED || isActive(await subscription(trx))) return;
  throw new AppError(402, 'premium_required', `${FEATURE_NAMES[feature]} es parte de DressIt Premium.`, { feature });
}

/** Whether one more use of a metered feature fits this month's allowance. */
export async function hasQuota(ctx: AppContext, trx: Tx, feature: MeteredFeature): Promise<{ ok: boolean; limit: number }> {
  if (!ctx.cfg.BILLING_ENFORCED) return { ok: true, limit: Number.POSITIVE_INFINITY };
  // Held until the caller's transaction ends, after it has inserted the job that uses the allowance:
  // parallel requests take turns instead of all counting the same number.
  await sql`select pg_advisory_xact_lock(hashtext(${`dressit-quota:${feature}:`} || app_current_user_id()::text))`.execute(trx);
  const limit = limits(ctx, isActive(await subscription(trx)))[feature];
  return { ok: (await used(trx, feature)) < limit, limit };
}

/** 429 quota_exceeded when this month's allowance is spent. */
export async function requireQuota(ctx: AppContext, trx: Tx, feature: MeteredFeature): Promise<void> {
  const q = await hasQuota(ctx, trx, feature);
  if (q.ok) return;
  const what = feature === 'studioPhoto' ? 'fotos de estudio' : 'pruebas en el probador';
  throw new AppError(429, 'quota_exceeded', `Has usado las ${q.limit} ${what} de este mes.`, { feature, limit: q.limit });
}

// --- RevenueCat webhook --------------------------------------------------------------------------

interface RevenueCatEvent {
  id?: string;
  type?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  expiration_at_ms?: number | null;
  product_id?: string;
  store?: string;
  environment?: string;
  cancel_reason?: string;
  entitlement_ids?: string[] | null;
  /** TRANSFER: the App User IDs the purchases moved from and to (a restore on another account). */
  transferred_from?: string[];
  transferred_to?: string[];
}

/**
 * Events that say something about a customer's subscription. The rest (TEST, experiment enrolments,
 * invoices, virtual currency, aliases) change nothing: some carry no entitlement list at all.
 */
const SUBSCRIPTION_EVENTS = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'CANCELLATION', 'UNCANCELLATION', 'NON_RENEWING_PURCHASE', 'SUBSCRIPTION_PAUSED', 'EXPIRATION', 'BILLING_ISSUE', 'PRODUCT_CHANGE', 'SUBSCRIPTION_EXTENDED', 'TEMPORARY_ENTITLEMENT_GRANT', 'REFUND_REVERSED', 'TRANSFER']);
const ENDED: SubscriptionState = { active: false, expiresAt: null, willRenew: false, productId: null, store: null };

export interface SubscriptionState {
  active: boolean;
  expiresAt: Date | null;
  willRenew: boolean | null;
  productId: string | null;
  store: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The DressIt user an event belongs to: the app logs in to RevenueCat with the account's id. */
export function eventUserId(e: RevenueCatEvent): string | null {
  return [e.app_user_id, e.original_app_user_id, ...(e.aliases ?? [])].find((id): id is string => typeof id === 'string' && UUID.test(id)) ?? null;
}

/** Every DressIt account an event is about: the buyer, or for a TRANSFER both sides. */
export function eventUserIds(e: RevenueCatEvent): string[] {
  if (e.type === 'TRANSFER') return [...new Set([...(e.transferred_from ?? []), ...(e.transferred_to ?? [])].filter((id) => UUID.test(id)))];
  const id = eventUserId(e);
  return id ? [id] : [];
}

/** Premium as an event alone says it (used when the REST API is not configured). */
export function stateFromEvent(e: RevenueCatEvent, now = Date.now()): SubscriptionState {
  const expiresAt = typeof e.expiration_at_ms === 'number' ? new Date(e.expiration_at_ms) : null;
  const refunded = e.type === 'CANCELLATION' && e.cancel_reason === 'CUSTOMER_SUPPORT';
  const ended = e.type === 'EXPIRATION' || refunded;
  // Only an event that names the premium entitlement grants it; one without the list grants nothing.
  const premium = Array.isArray(e.entitlement_ids) && e.entitlement_ids.includes(PREMIUM_ENTITLEMENT);
  return {
    active: premium && !ended && (expiresAt === null || expiresAt.getTime() > now),
    expiresAt,
    willRenew: e.type === 'CANCELLATION' || ended ? false : e.type === 'NON_RENEWING_PURCHASE' ? false : true,
    productId: e.product_id ?? null,
    store: e.store ?? null,
  };
}

/** RevenueCat's own record of the customer (v1 GET /subscribers), the state its docs recommend acting on. */
export async function fetchSubscriber(secretKey: string, userId: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<SubscriptionState> {
  const res = await fetcher(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
    headers: { authorization: `Bearer ${secretKey}`, accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw unavailable(`RevenueCat respondió ${res.status}`);
  const body = (await res.json()) as {
    subscriber?: {
      entitlements?: Record<string, { expires_date: string | null; product_identifier?: string }>;
      subscriptions?: Record<string, { unsubscribe_detected_at?: string | null; billing_issues_detected_at?: string | null; store?: string; refunded_at?: string | null }>;
    };
  };
  const ent = body.subscriber?.entitlements?.[PREMIUM_ENTITLEMENT];
  const expiresAt = ent?.expires_date ? new Date(ent.expires_date) : null;
  const sub = ent?.product_identifier ? body.subscriber?.subscriptions?.[ent.product_identifier] : undefined;
  return {
    active: !!ent && !sub?.refunded_at && (expiresAt === null || expiresAt.getTime() > now),
    expiresAt,
    willRenew: sub ? !sub.unsubscribe_detected_at && !sub.billing_issues_detected_at : null,
    productId: ent?.product_identifier ?? null,
    store: sub?.store ?? null,
  };
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** POST /v1/webhooks/revenuecat. Authenticated by the header value set in RevenueCat's dashboard. */
export async function handleRevenueCatWebhook(ctx: AppContext, authorization: string | undefined, body: unknown, fetcher: typeof fetch = fetch): Promise<{ applied: boolean }> {
  const expected = ctx.cfg.REVENUECAT_WEBHOOK_AUTH;
  if (!expected) throw unavailable('Los pagos no están configurados en este servidor.');
  if (!authorization || !sameSecret(authorization, expected)) throw unauthorized('Webhook no autorizado.');
  const e = ((body ?? {}) as { event?: RevenueCatEvent }).event;
  if (!e?.id || !e.type) throw new AppError(400, 'bad_request', 'Evento no válido.');
  if (e.environment === 'SANDBOX' && !ctx.cfg.REVENUECAT_ACCEPT_SANDBOX) return { applied: false };
  const users = SUBSCRIPTION_EVENTS.has(e.type) ? eventUserIds(e) : [];
  // Each delivery is applied once (RevenueCat retries until it gets a 200). RevenueCat is asked before the
  // transaction; the event is recorded in the same transaction as its effect, so a failure is retried.
  const seen = await ctx.db.selectFrom('billing_events').select('id').where('id', '=', e.id).executeTakeFirst();
  if (seen) return { applied: false };
  const key = ctx.cfg.REVENUECAT_SECRET_KEY;
  const states: Array<[string, SubscriptionState]> = [];
  for (const id of users) {
    if (key) states.push([id, await fetchSubscriber(key, id, fetcher)]);
    // Without the REST API a transfer is only safe one way: the accounts it left lose Premium.
    else if (e.type === 'TRANSFER') {
      if (e.transferred_from?.includes(id)) states.push([id, ENDED]);
    } else states.push([id, stateFromEvent(e)]);
  }
  const applied = await ctx.db.transaction().execute(async (trx) => {
    const fresh = await trx.insertInto('billing_events').values({ id: e.id!, user_id: users[0] ?? null, type: e.type! }).onConflict((oc) => oc.column('id').doNothing()).returning('id').executeTakeFirst();
    if (!fresh || !states.length) return false;
    for (const [id, s] of states) {
      await sql`select apply_subscription(${id}::uuid, ${s.active}, ${s.expiresAt}, ${s.willRenew}, ${s.productId}, ${s.store}, ${e.environment === 'SANDBOX' ? 'SANDBOX' : 'PRODUCTION'})`.execute(trx);
    }
    return true;
  });
  return { applied };
}
