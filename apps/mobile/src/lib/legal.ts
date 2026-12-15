/**
 * The full legal texts live on the website (apps/web): /privacy/ and /terms/ (and the help page, /support/). Its address is set per build
 * (EXPO_PUBLIC_SITE_URL); nothing is invented here, and without it the app shows no link. App Store
 * builds need it: Apple asks subscription apps for working privacy and terms links in the binary.
 */
export type LegalPage = 'privacy' | 'terms' | 'subscriptions' | 'support';

export function legalUrl(page: LegalPage, site: string | null | undefined = process.env.EXPO_PUBLIC_SITE_URL): string | null {
  const base = site?.trim().replace(/\/+$/, '');
  if (!base || !/^https:\/\//i.test(base)) return null;
  return `${base}/${page}/`;
}
