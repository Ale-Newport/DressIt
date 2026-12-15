import { Linking, Platform } from 'react-native';
import Purchases from 'react-native-purchases';
import RevenueCatUI, { PAYWALL_RESULT } from 'react-native-purchases-ui';

import { track } from './analytics';

/**
 * RevenueCat (App Store subscriptions). It only sells and restores: whether the user has Premium is
 * what the server says (GET /v1/me/plan, kept in step by RevenueCat's webhook).
 */
const KEY = Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY?.trim() || null : null;
export const PURCHASES_ENABLED = !!KEY;

/** undefined: not configured yet; null: signed out (RevenueCat's anonymous user). */
let appUserId: string | null | undefined;

/** RevenueCat's app user id is the DressIt user id (`user.id`), the one the server's webhook reads. */
export async function setPurchasesUser(userId: string | null): Promise<void> {
  if (!KEY || userId === (appUserId ?? null)) return;
  try {
    if (userId && appUserId === undefined) Purchases.configure({ apiKey: KEY, appUserID: userId });
    else if (userId) await Purchases.logIn(userId);
    else if (appUserId) await Purchases.logOut();
    appUserId = userId;
  } catch {
    // Store unreachable: the next sign-in tries again; the server's plan is unaffected.
  }
}

/** A paywall exists only with a key and a current offering set up in RevenueCat: never prices of our own. */
export async function paywallAvailable(): Promise<boolean> {
  if (!KEY || !appUserId) return false;
  try {
    return !!(await Purchases.getOfferings()).current;
  } catch {
    return false;
  }
}

export type PaywallOutcome = 'purchased' | 'restored' | 'cancelled' | 'unavailable' | 'error';

/** RevenueCat's native paywall (designed in its dashboard). */
export async function presentPaywall(source: string): Promise<PaywallOutcome> {
  track('paywall_viewed', { source });
  if (!(await paywallAvailable())) return 'unavailable';
  let productId: string | undefined;
  try {
    const result = await RevenueCatUI.presentPaywall({
      callbacks: { onPurchaseCompleted: ({ storeTransaction }) => (productId = storeTransaction.productIdentifier) },
    });
    track('paywall_closed');
    if (result === PAYWALL_RESULT.PURCHASED) {
      track('purchase_completed', { product_id: productId });
      return 'purchased';
    }
    if (result === PAYWALL_RESULT.RESTORED) {
      track('restore_completed');
      return 'restored';
    }
    return result === PAYWALL_RESULT.ERROR ? 'error' : 'cancelled';
  } catch {
    return 'error';
  }
}

/** Asks the App Store for this Apple ID's purchases; the server hears about them through the webhook. */
export async function restorePurchases(): Promise<void> {
  if (!KEY || !appUserId) throw new Error('RevenueCat not configured');
  await Purchases.restorePurchases();
  track('restore_completed');
}

/** Apple's subscription management (cancel, change plan). */
export async function manageSubscriptions(): Promise<void> {
  if (KEY && appUserId) {
    try {
      await Purchases.showManageSubscriptions();
      return;
    } catch {
      // Fall back to the App Store page.
    }
  }
  await Linking.openURL('https://apps.apple.com/account/subscriptions');
}
