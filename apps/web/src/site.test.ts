import { describe, expect, it } from 'vitest';
import { canRunLiveHero } from './main.ts';
import { robots, renderPage, sitemap, storeCta, type SiteConfig } from './site.ts';

const base: SiteConfig = { appStoreUrl: '', badge: '/badges/b.svg', email: '', updated: '1 de enero', siteUrl: 'https://example.test', indexing: false };

describe('store call to action', () => {
  it('says "coming soon" with no Apple badge while the app is not public', () => {
    const html = storeCta(base);
    expect(html).toContain('Próximamente en el App Store');
    expect(html).not.toContain('<img');
  });
  it('shows the official badge linked to the App Store once the URL is set', () => {
    const html = storeCta({ ...base, appStoreUrl: 'https://apps.apple.com/app/id1' });
    expect(html).toContain('href="https://apps.apple.com/app/id1"');
    expect(html).toContain('src="/badges/b.svg"');
    expect(html).toContain('alt="Descargar en el App Store"');
  });
});

describe('renderPage', () => {
  const partial = (name: string) => (name === 'footer' ? '<a href="/faq/">FAQ</a> <!-- @email -->' : `[${name}]`);
  it('fills partials, nested markers and marks the current page', () => {
    const out = renderPage('<!-- @footer --> <!-- @updated --> <!-- @canonical -->', base, partial, '/faq/');
    expect(out).toContain('[CORREO DE CONTACTO PENDIENTE]');
    expect(out).toContain('1 de enero');
    expect(out).toContain('https://example.test/faq/');
    expect(out).toContain('<a href="/faq/" aria-current="page">');
    expect(out).not.toMatch(/<!-- @/);
  });
  it('writes page links under the base path, leaving external and protocol-relative links alone', () => {
    const html = '<a href="/">Inicio</a> <a class="x" href="/faq/">FAQ</a> <a href="//cdn.test/a">c</a> <a href="https://x.test/">x</a>';
    const out = renderPage(html, { ...base, base: '/DressIt/' }, partial, '/faq/');
    expect(out).toBe('<a href="/DressIt/">Inicio</a> <a class="x" href="/DressIt/faq/" aria-current="page">FAQ</a> <a href="//cdn.test/a">c</a> <a href="https://x.test/">x</a>');
  });
  it('asks search engines not to index the page until indexing is switched on', () => {
    expect(renderPage('<!-- @robots -->', base, partial, '/')).toBe('<meta name="robots" content="noindex">');
    expect(renderPage('<!-- @robots -->', { ...base, indexing: true }, partial, '/')).toBe('');
  });
  it('links the contact email once it is set', () => {
    expect(renderPage('<!-- @email -->', { ...base, email: 'hola@example.test' }, partial, '/')).toBe('<a href="mailto:hola@example.test">hola@example.test</a>');
  });
});

describe('sitemap', () => {
  it('lists every route on the site URL', () => {
    const xml = sitemap(base);
    expect(xml).toContain('<loc>https://example.test/</loc>');
    expect(xml).toContain('<loc>https://example.test/privacy/</loc>');
    expect(xml).toContain('<loc>https://example.test/delete-account/</loc>');
  });
});

describe('robots.txt', () => {
  it('asks every crawler to stay out before launch', () => {
    const txt = robots(base);
    expect(txt).toMatch(/^User-agent: \*\nDisallow: \/$/m);
    expect(txt).not.toContain('Sitemap:');
  });
  it('allows crawling and points to the sitemap once indexing is on', () => {
    expect(robots({ ...base, indexing: true })).toBe('User-agent: *\nAllow: /\n\nSitemap: https://example.test/sitemap.xml\n');
  });
});

describe('canRunLiveHero', () => {
  const laptop = { reducedMotion: false, cores: 10, width: 1440, height: 900, webgl2: true, saveData: false };
  it('runs on a laptop', () => expect(canRunLiveHero(laptop)).toBe(true));
  it.each([
    ['reduced motion', { reducedMotion: true }],
    ['a phone-sized viewport', { width: 390, height: 844 }],
    ['four cores or fewer', { cores: 4 }],
    ['no WebGL2', { webgl2: false }],
    ['data saver', { saveData: true }],
  ])('shows the poster with %s', (_name, over) => expect(canRunLiveHero({ ...laptop, ...over })).toBe(false));
});
