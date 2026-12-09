# Textos legales de la web: lo que falta y lo que debe revisar un abogado

Estado a 9 de diciembre de 2026. Las páginas legales de la web (`apps/web`) son un **borrador**: cada una
lleva el aviso «Borrador pendiente de revisión jurídica» y los datos que faltan aparecen resaltados entre
corchetes. Antes de publicar la app hay que completar la sección 1, revisar la 2 y quitar el aviso
(`<!-- @draft -->` en `privacy/`, `terms/`, `subscriptions/` y `delete-account/`). Mientras tanto la web pide
a los buscadores que no la indexen (`X-Robots-Tag: noindex` y `robots.txt` con `Disallow: /`); cómo quitarlo:
[web.md, «Antes de quitar el noindex»](web.md#antes-de-quitar-el-noindex).

Páginas: `/privacy/`, `/terms/`, `/subscriptions/`, `/delete-account/`, `/contact/`, `/credits/`.

## 1. Datos pendientes (marcadores visibles)

| Marcador | Dónde | Qué poner |
|---|---|---|
| `[RAZÓN SOCIAL PENDIENTE]` | privacy, terms, contact | Nombre de la persona física o sociedad titular |
| `[NIF PENDIENTE]` | privacy, terms, contact | NIF o CIF |
| `[DOMICILIO PENDIENTE]` | privacy, terms, contact | Domicilio a efectos de notificaciones |
| `[DATOS REGISTRALES, SI PROCEDEN]` | terms | Registro Mercantil, si es sociedad (art. 10 LSSI) |
| «© 2026 DressIt» (sin marcador) | pie de todas las páginas (`src/partials/footer.html`) | El titular del copyright: tu nombre o el de tu empresa, el mismo que en App Store Connect. «DressIt» es solo el nombre de la app |
| `[CORREO DE CONTACTO PENDIENTE]` | todas las páginas | `CONTACT_EMAIL` en `apps/web/src/config.ts` |
| `[DELEGADO DE PROTECCIÓN DE DATOS…]` | privacy | Contacto del DPD si se designa; si no es obligatorio, quitar la frase |
| `[EDAD MÍNIMA PENDIENTE: 14 AÑOS…]` | privacy, terms | Edad mínima. Propuesta: 14 años (art. 7 LOPDGDD). La app no comprueba la edad hoy |
| `[CONFIRMAR: FRÁNCFORT O PARÍS]` | privacy | Región real del proyecto de Supabase |
| `[REGIÓN DE SENTRY PENDIENTE…]` | privacy | Región de la organización de Sentry (UE `de.sentry.io` o EE. UU.) |
| `[CONFIRMAR: CONTRATO DE ENCARGO (DPA) ACEPTADO O FIRMADO CON CADA PROVEEDOR]` | privacy, antes de la tabla de proveedores | Que hay DPA con Supabase, Cloudflare, RevenueCat, PostHog y Sentry. Unos quedan aceptados con las condiciones del servicio y otros hay que firmarlos o generarlos desde su panel: compruébalo en cada uno y guarda la copia |
| `[CONFIRMAR]` (×5) | privacy, tabla de proveedores | Garantía de cada transferencia: CCT firmadas en el DPA de Supabase, Cloudflare, RevenueCat, PostHog y Sentry, y si están adheridos al Marco de Privacidad de Datos UE-EE. UU. |
| `[CONFIRMAR SI ESTÁN EN FUNCIONAMIENTO…]` | privacy | Si «Buscar mis prendas en Internet» (Google Lens vía SerpApi, Google Cloud Vision, Lykdat) o «Asistente con IA externa» funcionan en producción. Si es así, añadir cada proveedor a la tabla con país y garantías |
| `[PLAZO PENDIENTE; OBJETIVO TÉCNICO: 30 DÍAS]` | privacy | Conservación de conversaciones del asistente y sugerencias no guardadas. **La purga de 30 días no está implementada** (está en el roadmap, `docs/privacidad-seguridad.md`) |
| `[CONFIRMAR PLAZOS DE POSTHOG Y SENTRY]` | privacy | Retención configurada en cada proyecto. Borrar la cuenta no borra nada en PostHog ni en Sentry (`deleteAccount` no los llama): sus eventos e informes, con el id de la cuenta, duran hasta ese plazo |
| `[CONFIRMAR PLAZO DE POSTHOG]`, `[CONFIRMAR PLAZO DE SENTRY]` | delete-account, «Qué queda durante un tiempo» | Los mismos plazos que la fila anterior |
| `[CONFIRMAR PLAZO DE REVENUECAT]` | privacy, delete-account | Cuánto conserva RevenueCat el cliente y sus compras tras borrar la cuenta (`deleteAccount` no lo borra en RevenueCat), y cuánto hay que guardar los datos de facturación por obligaciones fiscales |
| `[CONFIRMAR LA RETENCIÓN DE LAS COPIAS PROPIAS DE SUPABASE]` | privacy, delete-account | Las copias nocturnas propias (`.github/workflows/backup-cloud.yml`, en `dressit-backups/db/`) se borran a los 35 días **solo si existe la regla de ciclo de vida, que ningún script crea**. Créala una vez (tú; necesita tu cuenta de Cloudflare): `npx wrangler r2 bucket lifecycle add dressit-backups expire-db db/ --expire-days 35 --jurisdiction eu` (sintaxis de wrangler 4.172: `<bucket> <nombre> <prefijo>`; `--jurisdiction eu` porque el bucket se creó en la UE) y compruébala con `npx wrangler r2 bucket lifecycle list dressit-backups --jurisdiction eu`. Falta además la retención de las copias de Supabase según el plan |
| `[CONFIRMAR QUE NO SE ACTIVA CLOUDFLARE WEB ANALYTICS…]` | privacy | Que el proyecto de Pages no tenga Web Analytics activado |
| `[CIFRAS DE LOS LÍMITES MENSUALES PENDIENTES DE PUBLICAR]` | subscriptions | Si se publican las cifras. Valores por defecto del código: gratis 30 fotos de estudio al mes; Premium 600 fotos y 150 pruebas del probador (variables de entorno, `docs/suscripciones.md`) |
| `[DERECHO DE DESISTIMIENTO EN CONTENIDOS DIGITALES…]` | terms | Redacción del desistimiento (arts. 102-103 TRLGDCU) en compras gestionadas por Apple |
| `[REVISAR ALCANCE DE USO DE LAS IMÁGENES GENERADAS]` | terms | Qué puede hacer el usuario con las fotos de estudio y del probador |
| `[CLÁUSULA DE RESPONSABILIDAD…]` | terms | Limitación de responsabilidad compatible con la normativa de consumidores |
| `[REVISAR CON LOS TÉRMINOS MÍNIMOS DE APPLE PARA EULA PROPIO]` | terms | Si se usa EULA propio, incluir los términos mínimos de Apple; si no, usar el EULA estándar de Apple y enlazarlo en App Store Connect |
| `[SISTEMA DE RESOLUCIÓN DE CONFLICTOS…]` | terms | Adhesión a arbitraje de consumo, si la hay (la plataforma ODR de la UE ya no existe) |

## 2. Afirmaciones que debe aprobar un abogado

Política de privacidad (`/privacy/`):

1. Las bases legales de cada finalidad (tabla «Para qué los usamos»): contrato para el armario y las
   propuestas; consentimiento para el análisis de fotos, las imágenes con IA, el avatar, la ubicación, el
   calendario, la importación de tickets, la analítica y las comunicaciones; interés legítimo para fallos
   y seguridad.
2. Que el análisis de fotos (recorte, reconocimiento de prendas) se base en consentimiento y no en el
   contrato, siendo la función principal de la app. Así está implementado hoy (consentimiento
   `photo_processing`).
3. Que las fotos del avatar (cara y cuerpo entero) **no** son datos biométricos del art. 9 RGPD porque no se
   usan para identificar a nadie. Revisar si hace falta una evaluación de impacto (EIPD).
4. «Ninguna decisión automatizada produce efectos jurídicos» (art. 22 RGPD).
5. Cloudflare Workers AI como encargado: la web cita que Cloudflare no usa el contenido procesado en
   Workers AI para entrenar modelos y no conserva entradas ni salidas cuando ya no hacen falta (documentación
   de Cloudflare, consultada el 9 de diciembre de 2026). Confirmar que el DPA de Cloudflare lo recoge y que
   no se activa AI Gateway con registro o caché.
6. Apple como responsable independiente para las compras y «Iniciar sesión con Apple».
7. Open-Meteo: se le envían coordenadas aproximadas sin datos identificativos y se trata como no
   encargado. Confirmar.
8. Plazo de respuesta a los derechos (un mes) y la reclamación ante la AEPD.
9. «Si algún día quisiéramos usar tus fotos para mejorar nuestros modelos, te pediríamos un consentimiento
   específico antes.»
10. Apple Intelligence en el dispositivo: los datos no salen del iPhone por esa función.

- **10b.** Nombre de la ciudad: la app usa el geocodificador de iOS (`Location.reverseGeocodeAsync`, CLGeocoder), que
  envía las coordenadas ya redondeadas a los servidores de Apple. La web lo cuenta en «Ubicación» y en el
  párrafo de Apple, con Apple como responsable independiente. Confirmar ese papel.
- **10c.** Terceras personas: la app guarda a quién has prestado una prenda (`garment_availability.lent_to`,
  texto libre, normalmente un nombre). Es un dato de otra persona y la política no lo menciona: decidir si
  hay que nombrarlo o limitar el campo.
- **10d.** Copias de seguridad en GitHub: `pg_dump` se ejecuta en un runner de GitHub Actions
  (`.github/workflows/backup-cloud.yml`) y la copia existe sin cifrar en ese runner hasta que `age` la
  cifra. GitHub (Microsoft, EE. UU.) recibe así datos personales por un momento y no figura en la política
  ni en la tabla de proveedores. Decidir si es encargado o subencargado, si basta su DPA y cómo se
  nombra.
- **10e.** Búsqueda en Internet y asistente externo: SerpApi (Google Lens), Google Cloud Vision, Lykdat y
  Anthropic solo reciben datos si sus claves (`SERPAPI_API_KEY`, `GOOGLE_CLOUD_VISION_API_KEY`,
  `LYKDAT_API_KEY`, `ANTHROPIC_API_KEY`) están puestas como secretos del Worker en producción. No están en
  la lista de secretos de `docs/cloud.md`, y `ANTHROPIC_API_KEY` hoy solo está declarada (ningún código la
  usa). Si alguna se pone, añadir ese proveedor a la política y a la tabla, con país y garantías.
- **10f.** Exportar datos: el archivo JSON no incluye las fotos, solo su clave de almacenamiento. La web ya lo
  dice. Revisar si la portabilidad (art. 20 RGPD) obliga a entregar también las fotos que subió el usuario.

Condiciones (`/terms/`) y suscripciones (`/subscriptions/`):

11. Renovación automática y cancelación con 24 horas de antelación (texto alineado con las normas de
    Apple 3.1.2). Que el aviso de cambio de precio lo gestiona Apple.
12. Que no se pueden hacer reembolsos de compras de la App Store y se remiten a Apple.
13. Ley española y fuero del domicilio del consumidor.
14. La cláusula de uso aceptable y la de suspensión de cuentas.
15. Que la licencia que el usuario concede sobre sus fotos se limita a prestar el servicio.

Eliminar la cuenta (`/delete-account/`):

16. Que el borrado es inmediato y definitivo en nuestra base de datos (así lo hace `deleteAccount`: borra las
    filas en cascada, los archivos de R2 y el usuario de Supabase Auth, y revoca la autorización de Apple) y
    que allí solo queda una anotación del borrado sin datos que identifiquen. La sección «Qué queda durante
    un tiempo» dice lo que no se borra en ese momento: las copias de seguridad (35 días), los eventos de
    PostHog y los informes de Sentry con el id de la cuenta, y el registro de compras de Apple y RevenueCat.
    `deleteAccount` no pide a PostHog, Sentry ni RevenueCat que borren nada: decidir si hay que añadirlo
    (sus API lo permiten) o si basta con esos plazos.
17. **Iniciar sesión con Apple**: hecho. Al borrar la cuenta, la app envía un código de autorización nuevo
    y la API revoca la autorización de Apple (REST `auth/revoke`), como pide Apple (commits `36b99c1` y
    `0896604`). Falta probarlo en un dispositivo con una cuenta de Apple real.
18. Borrado a petición por correo cuando el usuario no puede entrar: definir cómo se verifica la
    identidad.

Créditos e imágenes (`/credits/`):

19. Las capturas y los ejemplos de la web muestran prendas de fotos de terceros con licencia CC BY 2.0,
    CC BY-SA 2.0/4.0, CC BY 4.0, CC0 y dominio público (conjunto de pruebas
    `services/vision/eval/manifest.csv`), procesadas por la app. `/credits/` atribuye ahora cada imagen de la
    web a su foto de origen (autor, licencia, enlace y qué se cambió) y dice con qué licencia se comparte
    cada imagen que deriva de una foto CC BY-SA (camiseta blanca `ov_white_t_shirt_00`, jersey
    `wm_sweaters_09`, falda `ov_pleated_skirt_05`), además de la lista completa del conjunto. Las fuentes se
    sacaron de `docs/evidence/` y de comparar las imágenes; la camiseta blanca se atribuye a
    `ov_white_t_shirt_00` por descarte (es la única camiseta blanca lisa con cuello de pico del conjunto):
    confírmalo. Como título se usa el id del conjunto, no el título original de Flickr o Commons (CC BY 2.0
    pide el título «si se facilita»). `public/img/screen-armario*.webp` se publican pero ninguna página
    los usa: bórralos o atribúyelos. Revisar: (a) si una foto de estudio generada a partir de una foto
    CC BY-SA es una obra derivada que obliga a compartirla con la misma licencia (la web dice que sí se
    comparte así), y si en una captura de pantalla basta con licenciar así la prenda; (b) si su uso en una
    web comercial respeta las licencias; (c) si conviene sustituirlas por fotos propias de la ropa del
    titular antes del lanzamiento, lo más seguro.
20. La persona del probador es una imagen sintética creada con IA para las pruebas (`docs/evidence/generacion/probador-api-2026-11-28.jpg`).
    La web la etiqueta «Persona creada con IA». No consta con qué herramienta ni con qué modelo se creó, ni
    con qué indicaciones. Confirmar que no parte de la foto de una persona real y que la licencia de esa
    herramienta permite usar el resultado en una web comercial.
21. Marcas de Apple: la web usa «App Store», «iPhone» y «Apple» como texto y dice que son marcas de Apple. El
    distintivo oficial solo se mostrará cuando la app esté publicada (normas de Apple Marketing).

Web en general:

22. «Este sitio no usa cookies ni rastreadores» y la ausencia de aviso de cookies (art. 22.2 LSSI). Cierto
    mientras no se añada analítica: comprobado en el navegador (sin cookies, sin peticiones a otros
    dominios).
23. Aviso legal (art. 10 LSSI): los datos del titular están en `/contact/` y en las condiciones. Decidir si
    hace falta una página «Aviso legal» propia.

## 3. Coherencia con la app

- La app enlaza las condiciones y la privacidad al registrarse («Al continuar con Apple aceptas las
  condiciones de uso y la política de privacidad»). Cuando la web esté publicada, apuntar esos enlaces y los
  de App Store Connect (URL de privacidad, de soporte y EULA) a `/privacy/`, `/support/` y `/terms/`.
- El paywall de RevenueCat debe enlazar las condiciones y la privacidad (norma 3.1.2 de Apple).
- Hecho: la lista de Premium de la app solo incluye «Fotos de catálogo de máxima calidad» cuando el
  servidor la ofrece, y en la nube no la ofrece (`docs/limitaciones-nube.md`; commit `365ad52`). La web
  no la anuncia.
- Hecho: el consentimiento «Imágenes generadas con IA» de la app nombra ya Cloudflare Workers AI, que es lo
  que usa la nube, en lugar de FASHN y fal.ai (commit `365ad52`, `apps/mobile/src/i18n/es/profile.ts`). El
  código de la API aún admite FASHN y fal.ai (`FASHN_API_KEY`, `FAL_KEY`), pero la nube no los configura:
  si algún día se configuran, añadirlos a la política y al consentimiento.
