# Sitio web público (apps/web)

La web de DressIt: la portada con el armario en 3D, soporte, preguntas frecuentes, suscripciones y las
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
| `/credits/` | Autores y licencias de fotos, texturas y tipografías |

## Ejecutar

```bash
pnpm install                          # desde la raíz del repo
pnpm --filter @dressit/web dev        # http://localhost:5173
pnpm --filter @dressit/web build      # -> apps/web/dist
pnpm --filter @dressit/web preview    # sirve dist en http://localhost:4173
pnpm --filter @dressit/web typecheck
pnpm --filter @dressit/web test
```

Vite + TypeScript + three.js, sin framework. Las cabeceras, el pie y los valores de `src/config.ts` se
escriben en el HTML al construir (marcadores `<!-- @nombre -->`, `src/site.ts`), así que todo el texto se
lee sin JavaScript. El único JavaScript es la portada: el armario 3D se descarga solo en ordenadores con
WebGL2, más de 4 núcleos, una ventana de al menos 900×560 y sin «reducir movimiento». En móviles y en el
resto se ve `public/hero-poster.webp`, una imagen fija de la misma escena.

## Desplegar

Cloudflare Pages, proyecto `dressit-web`, con [`.github/workflows/web.yml`](../.github/workflows/web.yml):

- Un pull request que toca `apps/web/**` comprueba tipos, pasa las pruebas y construye. No despliega.
- Un push a `main` que toca `apps/web/**` hace lo mismo y publica `apps/web/dist` en producción con
  `wrangler pages deploy`.

Una sola vez (requiere tu cuenta de Cloudflare):

1. Crea el proyecto: `npx wrangler pages project create dressit-web --production-branch main`.
2. Crea un token de API con el permiso *Account → Cloudflare Pages → Edit*.
3. En GitHub, *Settings → Secrets and variables → Actions*, añade `CLOUDFLARE_API_TOKEN` y
   `CLOUDFLARE_ACCOUNT_ID`.
4. Dominio propio (opcional): en el proyecto de Pages, *Custom domains*. Después cambia `SITE_URL` en
   `src/config.ts`, que se usa en las URL canónicas, el `sitemap.xml` y la imagen para compartir.

`public/_headers` añade las cabeceras de seguridad y la caché larga de `/assets/*`:

- CSP estricta: solo recursos del propio dominio; los estilos solo en archivos `.css`
  (`style-src 'self'`), con los atributos `style="--w: …"` de las capturas permitidos
  (`style-src-attr 'unsafe-inline'`). Un `<style>` en línea quedaría bloqueado.
- HSTS de un año con `includeSubDomains` (sin `preload`). Con un dominio propio, todos sus subdominios
  tienen que servir HTTPS.
- `X-Robots-Tag: noindex` mientras la web sea un borrador (abajo, «Antes de quitar el noindex»).

Despliegue manual, si hace falta: `pnpm --filter @dressit/web build && npx wrangler pages deploy apps/web/dist --project-name dressit-web --branch main`.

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
  barras de herramientas de desarrollo. `cwebp -q 80 captura.png -o apps/web/public/img/screen-inicio-tiempo.webp`.
  El marco del iPhone se dibuja con CSS (`.phone`), no hay imágenes de dispositivos de Apple.
- Antes y después, probador y armario (`cardigan-*`, `vaquero-*`, `probador-*`, `tile-*`): recortes de
  `docs/evidence/generacion/`. Mantén las proporciones (las fichas del armario son 4:5).
- Si una imagen nueva parte de una foto de terceros, añade su autor y licencia en `/credits/`.
- La portada fija y la imagen para compartir se generan desde la propia escena: abre `/?still` (solo la
  escena, sin texto, a 1600×1200 con `deviceScaleFactor` 2 y viewport 800×600) y captura el canvas para
  `hero-poster.webp` (y su versión de 960 px), y la portada a 1440×756 reducida a 1200×630 para `og.jpg`.

Las texturas de tela son CC0 de ambientCG: [`public/textures/LICENSES.md`](../apps/web/public/textures/LICENSES.md).
Las tipografías (Instrument Sans e Instrument Serif, OFL) se sirven desde el propio dominio.

## Sin cookies

La web no instala cookies, no usa analítica ni publicidad y no carga nada de otros dominios: tipografías,
imágenes y scripts se sirven desde el propio sitio. Por eso no necesita aviso de cookies (art. 22.2 LSSI:
solo exige consentimiento para cookies no exentas). Si algún día se añade analítica (incluida Cloudflare
Web Analytics), hay que revisar la política de privacidad y, si usa cookies o identificadores, el aviso.

## Por qué Cloudflare Pages y no GitHub Pages

La web es sobre todo promoción de la app. Las Políticas de uso aceptable de GitHub, §10 «Advertising on
GitHub», dicen que *«the primary focus of the Content posted in or through your Account to the Service
should not be advertising or promotional marketing. This includes Content posted in or through Pages,
Packages, repositories, and all other parts of the Service»*
(https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies). Una web
comercial cuyo fin principal es promocionar una app de pago no encaja ahí. El resto de DressIt ya corre en
Cloudflare (Workers, R2), así que Pages añade un proveedor menos, tiene CDN, HTTPS, cabeceras propias con
`_headers`, previsualizaciones por rama y un plan gratuito suficiente para un sitio estático.
