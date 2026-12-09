/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { ROUTES } from './src/config.ts';
import { renderPage, robots, siteConfig, sitemap } from './src/site.ts';

const root = import.meta.dirname;
// GitHub Pages serves the site under /DressIt/ (.github/workflows/web.yml sets both); locally it is /.
const base = process.env.SITE_BASE ?? '/';
const config = { ...siteConfig, siteUrl: process.env.SITE_URL ?? siteConfig.siteUrl, base };
const pages = Object.fromEntries(ROUTES.map((r) => [r === '/' ? 'home' : r.slice(1, -1), resolve(root, `.${r}index.html`)]));
pages['404'] = resolve(root, '404.html');

/** Shared header/footer and config values, written into the HTML at build and dev time (src/site.ts). */
function site(): Plugin {
  const partial = (name: string) => readFileSync(resolve(root, `src/partials/${name}.html`), 'utf8');
  return {
    name: 'dressit-site',
    transformIndexHtml: {
      order: 'pre',
      handler: (html, ctx) => renderPage(html, config, partial, ctx.path.replace(/index\.html$/, '').replace(/\.html$/, '')),
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap(config) });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots(config) });
    },
  };
}

export default defineConfig({
  appType: 'mpa',
  base,
  plugins: [site()],
  build: {
    rollupOptions: { input: pages },
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
  },
  test: { include: ['src/**/*.test.ts'] },
});
