/**
 * Build-time HTML: the shared header and footer and the values from config.ts are written into every page by
 * the Vite plugin in vite.config.ts, so all text works without JavaScript. Markers: <!-- @name -->.
 */
import { RAIL, STUDIO } from './home-data.ts';
import { railHtml } from './hero/rail.ts';
import { APP_STORE_BADGE, APP_STORE_URL, CONTACT_EMAIL, LEGAL_UPDATED, ROUTES, SEARCH_INDEXING, SITE_URL } from './config.ts';

export interface SiteConfig {
  appStoreUrl: string;
  badge: string;
  email: string;
  updated: string;
  siteUrl: string;
  /** false: robots.txt disallows everything and every page carries a noindex meta tag (pre-launch). */
  indexing: boolean;
  /**
   * Path the site is served under, with slashes at both ends: `/` on its own domain, `/DressIt/` on GitHub
   * Pages. Page links are written with it; Vite's `base` does the same for assets.
   */
  base?: string;
}

export const siteConfig: SiteConfig = {
  appStoreUrl: APP_STORE_URL,
  badge: APP_STORE_BADGE,
  email: CONTACT_EMAIL,
  updated: LEGAL_UPDATED,
  siteUrl: SITE_URL,
  indexing: SEARCH_INDEXING,
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The download call to action: Apple's badge once the app is public, a plain notice before. */
export function storeCta(c: SiteConfig): string {
  if (!c.appStoreUrl) return '<p class="store-soon"><span class="store-soon__dot" aria-hidden="true"></span>Próximamente en el App Store</p>';
  return `<a class="store-badge" href="${esc(c.appStoreUrl)}" rel="noopener"><img src="${esc(c.badge)}" alt="Descargar en el App Store" width="150" height="50"></a>`;
}

export function email(c: SiteConfig): string {
  if (!c.email) return '<span class="placeholder">[CORREO DE CONTACTO PENDIENTE]</span>';
  return `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`;
}

export function sitemap(c: SiteConfig): string {
  const urls = ROUTES.map((r) => `  <url><loc>${c.siteUrl}${r}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robots(c: SiteConfig): string {
  if (!c.indexing) {
    return '# Pre-launch: no crawling until the company data is filled and a lawyer has cleared the legal drafts.\n# Remove together with X-Robots-Tag in _headers (SEARCH_INDEXING in src/config.ts, docs/web.md).\nUser-agent: *\nDisallow: /\n';
  }
  return `User-agent: *\nAllow: /\n\nSitemap: ${c.siteUrl}/sitemap.xml\n`;
}

/** The home page's studio photos (made by the app, src/home-data.ts), 4:5 tiles with their names. */
export function studioGrid(items: typeof STUDIO = STUDIO): string {
  return items
    .map((t) => `<li><span class="tile"><img src="/img/studio/${t.id}.webp" alt="" width="${t.w}" height="${t.h}" loading="lazy" decoding="async"></span><span class="tile__name">${esc(t.name)}</span></li>`)
    .join('');
}

/** Replaces every <!-- @name --> marker; partials come from src/partials/<name>.html. */
export function renderPage(html: string, c: SiteConfig, partial: (name: string) => string, path: string): string {
  const values: Record<string, () => string> = {
    store: () => storeCta(c),
    email: () => email(c),
    updated: () => esc(c.updated),
    site: () => c.siteUrl,
    canonical: () => `${c.siteUrl}${path}`,
    robots: () => (c.indexing ? '' : '<meta name="robots" content="noindex">'),
    rail: () => railHtml(RAIL),
    'rail-height': () => String(Math.max(...RAIL.map((g) => Math.max(g.side.h, g.front.h)))),
    'rail-count': () => String(RAIL.length),
    'studio-grid': () => studioGrid(),
    yes: () => '<svg class="yes" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m4.5 10.5 3.5 3.5 7.5-8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="sr-only">Incluido</span>',
    no: () => '<span class="no" aria-hidden="true">—</span><span class="sr-only">No incluido</span>',
  };
  let out = html;
  // Partials first: they may contain value markers themselves.
  for (let i = 0; i < 3 && /<!-- @[a-z-]+ -->/.test(out); i++) {
    out = out.replace(/<!-- @([a-z-]+) -->/g, (_m, name: string) => (values[name] ? values[name]() : partial(name)));
  }
  // Mark the current page in the navigation.
  out = out.replace(new RegExp(`(<a [^>]*href="${path.replace(/[/]/g, '\\/')}")`, 'g'), '$1 aria-current="page"');
  // Page links under the base path (assets are Vite's job).
  const base = c.base ?? '/';
  return base === '/' ? out : out.replace(/(<a\b[^>]*?\shref=")\/(?!\/)/g, `$1${base}`);
}
