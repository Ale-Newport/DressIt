/**
 * The values the owner sets before launch (docs/web.md). They are read at build time, so the pages are
 * complete without JavaScript.
 */

/**
 * The app's public App Store page. Empty while the app is only on TestFlight: the site then says
 * "Próximamente en el App Store" and shows no Apple badge (Apple licenses the badge only for apps that are
 * available on the App Store). Once it is public, set it and add Apple's badge file at APP_STORE_BADGE.
 */
export const APP_STORE_URL = '';

/** Apple's official Spanish "Descargar en el App Store" badge, added unmodified by the owner (docs/web.md). */
export const APP_STORE_BADGE = '/badges/download-on-the-app-store-es.svg';

/** Canonical origin, used for canonical links, share tags and the sitemap. */
export const SITE_URL = 'https://ale-newport.github.io/DressIt';

/** Support and privacy address. Empty renders a visible placeholder on every page that names it. */
export const CONTACT_EMAIL = '';

/**
 * Pre-launch: false asks search engines not to crawl the site (robots.txt says `Disallow: /`); public/_headers
 * also sends `X-Robots-Tag: noindex`. Set true AND delete that header line once the owner has filled the
 * company data and a lawyer has cleared the legal drafts (docs/web.md, "Antes de quitar el noindex").
 */
export const SEARCH_INDEXING = false;

/** Shown in the legal pages next to "Última actualización". */
export const LEGAL_UPDATED = '9 de diciembre de 2026';

export const ROUTES = ['/', '/faq/', '/support/', '/contact/', '/subscriptions/', '/privacy/', '/terms/', '/delete-account/', '/credits/'] as const;
