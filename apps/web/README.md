# @dressit/web

DressIt's public website: the home page with the 3D wardrobe, support, FAQ, subscriptions, and the legal
pages the App Store needs (privacy, terms, account deletion). Static, multi-page, Spanish.

```bash
pnpm --filter @dressit/web dev        # http://localhost:5173
pnpm --filter @dressit/web build      # -> apps/web/dist
pnpm --filter @dressit/web preview
pnpm --filter @dressit/web typecheck
pnpm --filter @dressit/web test
```

Everything you are likely to change is in [`src/config.ts`](src/config.ts): the App Store URL, the
contact email, the site URL, the date on the legal pages and `SEARCH_INDEXING` (off before launch, together
with `X-Robots-Tag: noindex` in `public/_headers`; see "Antes de quitar el noindex" in docs/web.md).
Full guide (deploying, screenshots, the hosting decision): [`docs/web.md`](../../docs/web.md).

## The App Store badge

While `APP_STORE_URL` is empty the site says "Próximamente en el App Store" and shows no Apple badge
(Apple only allows the badge for apps that are available on the App Store).

When the app is published:

1. Download the official Spanish badge, **"Descargar en el App Store"**, black, SVG, from Apple Marketing
   Tools: https://toolbox.marketingtools.apple.com/ (guidelines:
   https://developer.apple.com/app-store/marketing/guidelines/).
2. Save it unmodified as `public/badges/download-on-the-app-store-es.svg`. Do not redraw, recolour,
   crop or animate it; it is shown at 50 px high, above Apple's 40 px minimum, with clear space around it.
3. Set `APP_STORE_URL` in `src/config.ts` and rebuild.

## Layout

- `index.html`, `<route>/index.html`, `404.html`: the pages. Shared parts and values are written in at
  build time from `<!-- @name -->` markers (`src/site.ts`, `src/partials/`), so every page reads without
  JavaScript.
- `src/hero/`: the 3D rail. `cloth.ts` is the Verlet cloth, `garments.ts` the five patterns and their
  painted details, `scene.ts` the three.js scene, pointer and scroll. It only loads on desktop-class
  devices (`canRunLiveHero` in `src/main.ts`); everyone else gets `public/hero-poster*.webp`, a still of
  the same scene.
- `public/img/`: app screenshots and evidence images, from `docs/evidence/`.
- `public/textures/`: CC0 fabric textures, see `LICENSES.md` there.
