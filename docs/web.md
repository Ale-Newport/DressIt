# Sitio web público (apps/web)

La web de DressIt: la portada con el perchero de ropa, soporte, preguntas frecuentes, suscripciones y las
páginas legales que pide el App Store (privacidad, condiciones, eliminar la cuenta). Estática, varias
páginas, en español. Lo que queda por cerrar con un abogado: [legal-pendiente.md](legal-pendiente.md).

| Ruta | Para qué |
|---|---|
| `/` | Portada |
| `/faq/`, `/support/`, `/contact/` | Ayuda |
| `/subscriptions/` | Planes, renovación, cancelación y reembolsos (enlace para App Store Connect) |
| `/privacy/` | Política de privacidad (URL de privacidad de App Store Connect) |
| `/terms/` | Condiciones de uso (EULA propio, si se usa) |
| `/delete-account/` | Cómo borrar la cuenta (lo exige Apple para apps con registro) |
| `/credits/` | Autores y licencias de fotos y tipografías |

## Ejecutar

```bash
pnpm install                          # desde la raíz del repo
pnpm --filter @dressit/web dev        # http://localhost:5173
pnpm --filter @dressit/web build      # -> apps/web/dist
pnpm --filter @dressit/web preview    # sirve dist en http://localhost:4173
pnpm --filter @dressit/web typecheck
pnpm --filter @dressit/web test
```

Vite + TypeScript, sin framework. Las cabeceras, el pie y los valores de `src/config.ts` se escriben en el
HTML al construir (marcadores `<!-- @nombre -->`, `src/site.ts`), así que todo el texto se lee sin
JavaScript. La portada abre con un perchero de fotos reales de ropa en percha, de perfil; al pasar el
ratón (o tocar en el móvil) la prenda gira de frente y su percha se balancea. El perchero se escribe al
construir (`src/hero/rail.ts`, datos en `src/home-data.ts`) y gira solo con CSS; `src/hero/rail-client.ts`
añade el toque, las flechas y el pie con el nombre. Con «reducir movimiento» la prenda cambia sin giro ni
balanceo.

## Desplegar

GitHub Pages, en https://ale-newport.github.io/DressIt/, con
[`.github/workflows/web.yml`](../.github/workflows/web.yml):

- Un pull request que toca `apps/web/**` comprueba tipos, pasa las pruebas y construye. No publica.
- Un push a `main` que toca `apps/web/**` hace lo mismo y publica `apps/web/dist` en Pages. No usa
  secretos: el trabajo de publicar tiene solo los permisos `pages: write` e `id-token: write`.
- También se puede lanzar a mano (*Actions → Website → Run workflow* sobre `main`).

La web vive bajo `/DressIt/`, no en la raíz del dominio. El workflow construye con `SITE_BASE=/DressIt/`
(Vite antepone esa ruta a imágenes, tipografías y scripts; `renderPage` a los enlaces entre páginas) y
`SITE_URL=https://ale-newport.github.io/DressIt` (URL canónicas, `sitemap.xml`, imagen para compartir). En
local, `pnpm --filter @dressit/web dev` sigue sirviendo en `/`.

Lo que GitHub Pages no hace y Cloudflare Pages sí:

- **No envía cabeceras propias.** `public/_headers` (CSP estricta, HSTS, caché larga de `/assets/*`,
  `X-Robots-Tag`) se copia pero no se aplica. HTTPS sí lo pone GitHub.
- **`robots.txt` no cuenta bajo `/DressIt/`**: los buscadores solo lo leen en la raíz del dominio. Por eso,
  mientras `SEARCH_INDEXING` sea `false`, cada página lleva `<meta name="robots" content="noindex">`.

Dominio propio (opcional): *Settings → Pages → Custom domain* en GitHub. Después construye con
`SITE_BASE=/` y el nuevo `SITE_URL` (en el workflow y en `src/config.ts`).

## Alojamiento: GitHub Pages y la alternativa

La web se publica en GitHub Pages por decisión del propietario (9/12/2026). Las Políticas de uso aceptable
de GitHub, §10 «Advertising on GitHub», piden que el foco principal de lo publicado, Pages incluido, no sea
la publicidad (https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies).
Como página del proyecto de código abierto que enlaza su repositorio encaja; si la web pasa a ser sobre todo
promoción de la app de pago, conviene moverla a Cloudflare Pages (el resto de DressIt ya corre en
Cloudflare, aplica `_headers` y tiene un plan gratuito suficiente):

1. `npx wrangler pages project create dressit-web --production-branch main`.
2. Un token de API con *Account → Cloudflare Pages → Edit*, guardado en GitHub como `CLOUDFLARE_API_TOKEN`
   y `CLOUDFLARE_ACCOUNT_ID`.
3. En `web.yml`, construir sin `SITE_BASE` y cambiar el trabajo `deploy` por
   `wrangler pages deploy apps/web/dist --project-name dressit-web --branch main`
   (`cloudflare/wrangler-action`).

## Antes de quitar el noindex

Mientras los textos legales sean un borrador, la web pide a los buscadores que no la rastreen ni la
indexen: `public/_headers` envía `X-Robots-Tag: noindex` en todas las rutas y `robots.txt` dice
`Disallow: /` (`SEARCH_INDEXING = false` en `src/config.ts`). Las páginas se siguen viendo con normalidad,
también las URL de privacidad y soporte para App Store Connect.

Quita las dos cosas a la vez, y solo cuando:

1. Hayas rellenado los datos de empresa (razón social, NIF, domicilio, el titular del «©» del pie) y
   `CONTACT_EMAIL`, sin que quede ningún marcador pendiente: después de `pnpm --filter @dressit/web build`,
   `grep -rl 'class="placeholder"' apps/web/dist` no debe devolver nada.
2. Un abogado haya revisado los borradores ([legal-pendiente.md](legal-pendiente.md)) y hayas quitado el
   aviso `<!-- @draft -->` de las páginas.

Entonces borra la línea `X-Robots-Tag: noindex` de `public/_headers` y pon `SEARCH_INDEXING = true` en
`src/config.ts`. `robots.txt` volverá a permitir todo y a enlazar el `sitemap.xml`.

## Cuando la app se publique en el App Store

1. Descarga el distintivo oficial en español («Descargar en el App Store», negro, SVG) de Apple Marketing
   Tools, https://toolbox.marketingtools.apple.com/, y guárdalo **sin modificar** como
   `apps/web/public/badges/download-on-the-app-store-es.svg`. Normas:
   https://developer.apple.com/app-store/marketing/guidelines/ (solo para apps ya disponibles, altura
   mínima 40 px, sin redibujar ni recolorear; la web lo muestra a 50 px).
2. En `apps/web/src/config.ts`, pon `APP_STORE_URL` (será `https://apps.apple.com/app/id6840602163` si el
   id de App Store Connect no cambia).
3. Revisa los textos que hablan de la fase de pruebas: busca «fase de pruebas» y «Próximamente» en
   `apps/web`.

Mientras `APP_STORE_URL` esté vacío, los botones dicen «Próximamente en el App Store» y no hay distintivo
ni lista de espera.

Otros valores de `src/config.ts`: `CONTACT_EMAIL` (vacío = aparece `[CORREO DE CONTACTO PENDIENTE]` en
todas las páginas) y `LEGAL_UPDATED`, la fecha de las páginas legales.

## Cambiar capturas e imágenes

Las imágenes están en `apps/web/public/img/` en WebP y salen de `docs/evidence/` (capturas de la app y
pruebas de generación). Solo se usan imágenes propias de la app; nunca fotos de tiendas.

- Capturas (`screen-*.webp`): captura del simulador o del iPhone, 598×1300 o proporción 9:19,5, sin
  barras de herramientas de desarrollo, con la cuenta de capturas (`SCREENS_ACCOUNT_*` en `.env`) y solo
  prendas con su foto de estudio elegida: ningún recorte de la foto original en pantalla.
  `sips -z 1300 598 captura.png --out c.png && cwebp -q 80 c.png -o apps/web/public/img/screen-inicio-tiempo.webp`.
  Si cambian las prendas que se ven, actualiza su entrada en `/credits/`.
  El marco del iPhone se dibuja con CSS (`.phone`), no hay imágenes de dispositivos de Apple.
- Antes y después y probador (`cardigan-*`, `vaquero-*`, `probador-*`): recortes de
  `docs/evidence/generacion/`.
- Fotos de estudio de «Del perchero a tu bolsillo» (`img/studio/`): las fotos de estudio que la app hizo
  para la cuenta de capturas, sin fondo, en WebP. Tamaños y nombres en `src/home-data.ts` (`STUDIO`).
- Perchero (`img/rail/<prenda>-side.webp` y `-front.webp`): fotos de cada prenda en percha, de perfil y de
  frente, hechas con el mismo generador de fotos de estudio (FLUX.2 klein 4B en el servidor MLX) a partir
  de las fotos con licencia abierta del conjunto de pruebas, recortadas con el servicio de visión
  (`/v1/matte` con `studio=true`, más el gancho recuperado del fondo) y a la misma altura las dos vistas.
  Se guardan al doble de su tamaño en CSS; `RAIL` en `src/home-data.ts` lleva el tamaño y la posición
  del gancho de cada vista.
- Si una imagen nueva parte de una foto de terceros, añade su autor y licencia en `/credits/`.
- La imagen para compartir (`og.jpg`, 1200×630) es un recorte del perchero en una captura de la portada a
  1440×1000 con «reducir movimiento».

Las tipografías (Instrument Sans e Instrument Serif, OFL) se sirven desde el propio dominio.

## Sin cookies

La web no instala cookies, no usa analítica ni publicidad y no carga nada de otros dominios: tipografías,
imágenes y scripts se sirven desde el propio sitio. Por eso no necesita aviso de cookies (art. 22.2 LSSI:
solo exige consentimiento para cookies no exentas). Si algún día se añade analítica (incluida Cloudflare
Web Analytics), hay que revisar la política de privacidad y, si usa cookies o identificadores, el aviso.
