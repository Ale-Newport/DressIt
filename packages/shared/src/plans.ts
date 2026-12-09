/**
 * DressIt Free and DressIt Premium. The server decides (GET /v1/me/plan, kept in step with RevenueCat by
 * its webhook): the app only shows what the server answers, so changing local state unlocks nothing.
 */
export type Plan = 'free' | 'premium';

/** What costs AI time and is therefore counted per month. */
export type MeteredFeature = 'studioPhoto' | 'tryOn';

/** Features only Premium includes (the app shows the paywall for them; the API answers 402 to Free). */
export type PremiumFeature = 'tryOn' | 'maxQualityPhoto' | 'weekPlanner' | 'tripCapsules' | 'advancedStylist';

export const PREMIUM_FEATURES: readonly PremiumFeature[] = ['tryOn', 'maxQualityPhoto', 'weekPlanner', 'tripCapsules', 'advancedStylist'];

/** RevenueCat entitlement that means Premium. */
export const PREMIUM_ENTITLEMENT = 'premium';

export interface PlanStatusDto {
  plan: Plan;
  /** ISO date the paid period ends (renews or expires then); null on Free. */
  premiumUntil: string | null;
  /** True when the subscription will not renew (cancelled, still active until premiumUntil). */
  willRenew: boolean | null;
  /** Monthly allowance and use in the current calendar month (UTC). */
  usage: Record<MeteredFeature, { used: number; limit: number }>;
  features: Record<PremiumFeature, boolean>;
}
