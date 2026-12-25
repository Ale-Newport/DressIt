# Condom report: DressIt

9 de diciembre de 2026 · modo: completo (seguridad y legal) · revisado por Claude con la skill Condom, rama
`claude/dressit-0.2-rediseno` (worktree `dressit-cloud`)

> 17-12-2026: PostHog se quitó del proyecto. Los hallazgos A2 y W2, que lo citan, quedan como historia.

> Esto es una primera revisión automática, no asesoramiento legal ni una prueba de penetración. Dice qué se
> ha revisado, qué se ha encontrado y qué no se ha mirado. Lo marcado **abogado** necesita uno.

> **Actualización del 15 de diciembre de 2026**: la base de datos pasó de Supabase a Neon (UE, Fráncfort) y
> Supabase Auth ya no se usa: las cuentas vuelven a ser de la propia API ([docs/neon.md](docs/neon.md)). Se han
> actualizado el perfil y las tareas pendientes; los hallazgos que nombran Supabase (B2, B17 y «Revisado y
> bien») describen el estado del 9 de diciembre.

## Lo que haría daño primero (después de los arreglos)

1. **Publicar sin los datos del titular y sin revisar los textos legales.** La web y las páginas legales
   tienen marcadores visibles (titular, NIF, dirección, correo, plazos, contratos de encargo). Publicadas así
   incumplen la LSSI (art. 10) y el RGPD (art. 13), y App Review las rechaza. Ahora la web no se indexa hasta
   que se quite el `noindex`. → **tú + abogado**.
2. **La nube aún no se ha probado con cuentas reales.** Correo de recuperación de contraseña, webhook de RevenueCat,
   restauración de copias, normalización de rutas en el borde de Cloudflare: todo está escrito y probado en
   local, nada contra los servicios reales. → **tú** das acceso; después se prueba.
3. **Contratos de encargo y plazos de conservación sin confirmar** con Cloudflare, Neon (Databricks), RevenueCat
   y Sentry. → **tú** (aceptarlos en cada panel) y **abogado**.

**Recuento** (42 hallazgos, todos con su prueba): 8 altos, 18 medios, 14 bajos y 2 sin gravedad (un fallo
de despliegue y otro de compilación). Están arreglados y vueltos a probar todos los que dependían del código.
Lo que queda abierto depende de ti, de un abogado o de servicios aún sin desplegar.

**No te aplica todavía**: la normativa de EE. UU. (CCPA, COPPA, BIPA) mientras la app no se distribuya allí,
la Ley Europea de Accesibilidad como microempresa, y el banner de cookies de la web, porque la web no pone
ninguna. Más abajo, en «No te aplica todavía», están los motivos.

## Haz esto ahora (tú)

- [ ] **Nada que rotar**: no se ha encontrado ninguna clave real expuesta ni en el código ni en el historial.
- [ ] Rellenar los datos del titular y el correo de contacto (`apps/web/src/config.ts` y páginas legales), y
      después quitar el `noindex` (`docs/web.md`, «Antes de quitar el noindex»).
- [ ] Publicar la web y poner su dirección en `EXPO_PUBLIC_SITE_URL` antes de enviar una build a revisión
      (sin ella la app no enlaza privacidad ni condiciones; `testflight.sh` avisa).
- [ ] Aceptar o firmar el contrato de encargo (DPA) con Cloudflare, Neon (Databricks), RevenueCat y Sentry.
- [ ] Sentry: plazo de conservación (región: UE).
- [ ] Cloudflare Email Service: dominio de envío para los códigos de recuperación de contraseña. Hasta
      entonces la API responde 503 y la app pide escribir a soporte.
- [ ] RevenueCat: el paywall con precio, periodo, renovación automática y enlaces a condiciones y privacidad;
      la cabecera del webhook; `REVENUECAT_SECRET_KEY`.
- [ ] Secretos de Sign in with Apple (`APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_PRIVATE_KEY`) para revocar la
      autorización al borrar una cuenta.
- [ ] Cloudflare: notificaciones de gasto; comprobar que los buckets de R2 no son públicos; la regla de ciclo
      de vida de `dressit-backups` (comando en `docs/legal-pendiente.md`).
- [ ] Después del primer despliegue: `curl` a `/%6Detrics`, `//docs` y `/READY` contra el Worker (deben dar 404).
- [ ] Una restauración de prueba de la copia nocturna en un proyecto de staging.
- [ ] GitHub: protección de push contra secretos y revisores obligatorios en el entorno `production`.
- [ ] Al pasar a la nube: parar el túnel rápido del Mac (hoy expone la API del Mac con registro abierto).
- [ ] Decidir: ¿se aceptan compras de sandbox en producción
      (`REVENUECAT_ACCEPT_SANDBOX`, hoy sí, porque App Review compra en sandbox)?
- [ ] Abogado: lista completa en `docs/legal-pendiente.md` (fotos de cara y cuerpo para el avatar y si hace
      falta una evaluación de impacto, edad mínima, art. 50 de la Ley de IA, encargados, portabilidad).

## La app (perfil)

| Hecho | Valor | De dónde |
| --- | --- | --- |
| Producto | Armario digital para iOS: fotos de ropa, outfits, calendario, maletas, probador con avatar, estilista | `apps/mobile`, `services/api` |
| Pila | Expo SDK 58 / React Native 0.88 · API Fastify en Cloudflare Containers · visión (Python) y servidor de IA en contenedores · Workers AI | `infra/cloudflare`, `services/*` |
| Datos | Neon Postgres (UE, Fráncfort) con RLS por usuario; imágenes en R2 (jurisdicción UE) | `docs/cloud.md` |
| Acceso | Cuentas propias de la API: correo y contraseña (argon2id), Sign in with Apple verificado por la API, JWT de 15 min y tokens de refresco rotatorios | `services/api/src/modules/auth` |
| Dinero | Suscripción Premium con RevenueCat (compras dentro de la app de Apple). El servidor decide el plan | `docs/suscripciones.md` |
| Datos personales | Correo, nombre, fotos de prendas, fotos propias (cara y cuerpo) para el avatar con consentimiento, ubicación aproximada (~1 km), eventos del calendario con consentimiento, historial de compras | `docs/app-store.md` §2 |
| Terceros | Cloudflare (alojamiento, Workers AI), Neon (Databricks), RevenueCat, Sentry UE, Apple, Open-Meteo | código y `docs/legal-pendiente.md` |
| IA | Fotos de catálogo y probador generados con IA, marcados como tales | `services/imagegen`, `services/api/src/modules/catalog-photo` |
| Web | Página de presentación estática en Cloudflare Pages con páginas legales | `apps/web` |

**Supuestos** (nadie estaba para responder; se toma la opción prudente): usuarios en España y la UE, así que
aplican el RGPD y la LOPDGDD; menores de 14 no deberían usarla, y la edad mínima la decide el propietario; el
responsable es una persona física hasta que diga lo contrario; aún no hay ingresos ni usuarios públicos
(solo TestFlight); no se ha probado nada contra servicios en producción porque la nube aún no está desplegada.

## Seguridad: backend (revisado, arreglado y vuelto a probar)

Cada arreglo se probó igual: la prueba falla con el código anterior y pasa con el nuevo.

| # | Hallazgo | Estado | Gravedad | Arreglo |
| --- | --- | --- | --- | --- |
| B1 | Los límites de peticiones se saltaban cambiando una cabecera (`x-forwarded-for`) | CONFIRMADO → arreglado | Alta | `f7d4af5` |
| B2 | En modo Supabase seguían abiertos el registro y el inicio de sesión propios de la API (cuentas sin pasar por Supabase) | CONFIRMADO → arreglado | Alta | `34dc8e3` |
| B3 | La vista previa exprés de foto de estudio no contaba en la cuota ni en el tope de gasto (IA gratis sin límite) | CONFIRMADO → arreglado | Alta | `c73e00c` |
| B4 | Los renders del calendario daban el probador Premium a cuentas gratuitas, sin cuota | CONFIRMADO → arreglado | Alta | `e2d8a6c` |
| B5 | Un robots.txt preparado congelaba la API (expresión regular exponencial) | CONFIRMADO → arreglado | Alta | `b94f0ed` |
| B6 | Un texto pegado de ~50 KB bloqueaba la API ~2 s por petición | CONFIRMADO → arreglado | Alta | `33ea60d` |
| B7 | La importación por enlace llegaba a hosts internos escritos con punto final (`ai.internal.`) | CONFIRMADO → arreglado | Alta | `14fd9e6` |
| B8 | Cualquier evento del webhook de RevenueCat (o de otro producto) podía activar Premium | CONFIRMADO → arreglado | Media | `b1211fe` |
| B9 | Peticiones en paralelo superaban las cuotas mensuales | CONFIRMADO → arreglado | Media | `a9bf80c` |
| B10 | Sin tope mensual duro para Workers AI | CONFIRMADO → arreglado (tope en el Worker: 75 $ producción, 10 $ staging) | Media | `30767f3` |
| B11 | Importación de fotos sin límite diario ni de concurrencia | CONFIRMADO → arreglado (300/día, 2 a la vez) | Media | `24ca70a` |
| B12 | `/docs` y `/metrics` públicos; el Worker comparaba rutas sin decodificar | CONFIRMADO → arreglado | Media | `27cf10b` |
| B13 | Imágenes enormes (bombas de descompresión) y TIFF aceptados | CONFIRMADO → arreglado | Media | `035f2a5`, `b06e4aa` |
| B14 | Acciones de GitHub sin fijar a un commit; token con permisos por defecto | CONFIRMADO → arreglado | Media | `aba4b72` |
| B15 | La auditoría de dependencias nunca fallaba; `cross-spawn` crítico vía Expo CLI | CONFIRMADO → arreglado | Media | `abf60f3` |
| B16 | Postgres, Redis y MinIO de desarrollo abiertos a la red local con contraseñas públicas | CONFIRMADO → arreglado | Media | `ab7ac0b` |
| B17 | La copia nocturna no guardaba las cuentas (`auth.users`): una restauración dejaría a todos sin acceso a sus datos | CONFIRMADO → arreglado (sin probar contra Supabase) | Media | `eb47359` |
| B18 | La contraseña de la cuenta de demostración podía acabar en una build de la tienda | CONFIRMADO en un export de prueba → arreglado. La build de TestFlight del 29-11 probablemente no la lleva: el script quitaba las variables y no hay `.env` en la app | Media | `7a6664c` |
| B19 | `.gitignore` no cubría `.env.local`, `.dev.vars` ni claves `.p8` | CONFIRMADO → arreglado | Baja | `48c22c3` |
| B20 | El texto leído de una foto entraba sin filtrar en el prompt de la IA | CONFIRMADO → arreglado | Baja | `0a0f3c3` |
| B21 | La imagen Docker de la API no arrancaba (fallo de despliegue, no de seguridad) | CONFIRMADO → arreglado | — | `bb7ddc0` |

**Revisado y bien (backend)**: RLS forzado en todas las tablas de usuario y acceso por id comprobado contra el
dueño; el rol `anon`/`authenticated` de Supabase no tiene permisos en `public` (migración 0007); verificación de
tokens de Supabase por JWKS; webhook de RevenueCat con cabecera Authorization comparada en tiempo constante;
el plan solo lo decide el servidor; URLs de imágenes firmadas y caducadas; subida de imágenes con tipo real
comprobado; SSRF bloqueado a redes privadas en la importación por enlace; ningún secreto en el repositorio ni en
su historial (gitleaks); los contenedores de visión e IA no salen a Internet ni tienen credenciales de
Cloudflare.

## Seguridad y privacidad: app iOS (`apps/mobile`)

| # | Hallazgo | Estado | Gravedad | Arreglo y prueba |
| --- | --- | --- | --- | --- |
| A1 | La app no enlazaba la política de privacidad ni las condiciones de uso (App Review 3.1.2 y 5.1.1; RGPD art. 13) | CONFIRMADO → arreglado. Los enlaces dependen de `EXPO_PUBLIC_SITE_URL` | Alta | `a455d5a`, pruebas de los enlaces |
| A2 | PostHog recibía el id de cuenta y el del dispositivo aunque el usuario no aceptara la analítica (el SDK pide los feature flags en `identify` aunque esté en opt-out) | CONFIRMADO en el código del SDK; sin captura de red → arreglado: sin cliente hasta el consentimiento | Media | `4491c88`; las pruebas fallan con el código anterior |
| A3 | Los interruptores de IA del onboarding venían activados (no es un consentimiento válido: TJUE C-673/17 Planet49) y los textos no nombraban a Cloudflare ni a Anthropic | CONFIRMADO → arreglado | Media | `14c9463`; la prueba de pantalla falla con el código anterior |
| A4 | La app pedía los logotipos de las marcas al servicio de favicons de Google (IP del usuario a Google; caso Google Fonts, LG München 2022) | CONFIRMADO → arreglado: se muestran las iniciales | Media | `6c08f31` |
| A5 | El consentimiento de imágenes con IA nombraba a FASHN y fal.ai, que la nube no usa; Premium prometía la máxima calidad | CONFIRMADO → arreglado; versión del consentimiento 2026-12 | Media | `365ad52` |
| A6 | Borrar una cuenta con Apple no revocaba la autorización de Sign in with Apple (requisito de Apple) | CONFIRMADO → arreglado | Media | `36b99c1`, `0896604`; las pruebas fallan con el gancho anterior |
| A7 | Sentry enviaba trazas de rendimiento del 20 % de las sesiones sin consentimiento | PROBABLE → arreglado: solo fallos | Baja | `bf8cbda` |
| A8 | Al cerrar sesión o borrar la cuenta quedaban en el teléfono borradores, imágenes en caché, fotos y la exportación; al reinstalar, la sesión volvía (llavero) | CONFIRMADO → arreglado | Baja | `e2f62a2` |
| A9 | El manifiesto de privacidad no declaraba los datos recogidos ni el motivo 1C8F.1 | CONFIRMADO → arreglado | Baja | `bf8cbda`, comprobado con `expo config` |
| A10 | Las builds de tienda llevaban ajustes de red de desarrollo y el texto «En desarrollo…» | CONFIRMADO → arreglado (`DRESSIT_STORE_BUILD`) | Baja | `bf8cbda`, comprobado con `expo config` |
| A11 | Enlaces de servidores y de búsquedas abiertos sin comprobar el esquema (podían abrir otra app) | PROBABLE → arreglado: solo http(s) | Baja | `4bc6d8a` |
| A12 | La app no compilaba en iOS: RevenueCat 12 solo se instala con Swift Package Manager | CONFIRMADO → arreglado con 11.1.1 | — (bloqueaba la build) | `7b6af7e`, build de simulador correcta |

**Revisado y bien (app)**: todas las variables `EXPO_PUBLIC_*` son públicas por diseño (ninguna clave
secreta en la app ni en su historial); el plan Premium lo decide el servidor, que devuelve 402 en las cinco
funciones de pago; las sesiones van en el llavero (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`) y el cierre de
sesión revoca el token en el servidor; el enlace de restablecer contraseña usa PKCE; la analítica solo admite
eventos y propiedades de una lista y descarta URLs, correos, tokens y base64; Sentry no manda capturas de
pantalla, jerarquía de vistas ni datos personales; las fotos se recodifican sin EXIF ni GPS; las imágenes
generadas llevan una etiqueta visible y una marca EXIF; borrado de cuenta, restaurar compras y gestionar la
suscripción están en la app; los textos de permisos coinciden con su uso; la ubicación es reducida y redondeada
a ~1 km; el inicio de sesión de demostración solo existe en builds de desarrollo (`7a6664c`).

## Seguridad y legal: web (`apps/web`)

| # | Hallazgo | Estado | Gravedad / exposición | Arreglo |
| --- | --- | --- | --- | --- |
| W1 | Al fusionar en `main` se publicaría la web con los datos del titular como marcadores, y se indexaría (LSSI art. 10) | PROBABLE → mitigado: `noindex` y `Disallow` hasta que rellenes los datos | Media (abierto: tú) | `32362e0` |
| W2 | La página de borrado decía que no queda nada; quedan PostHog (si se aceptó), Sentry y los registros de compra | PROBABLE → arreglado: lo que queda, con plazos como marcadores | Media | `00d0808` |
| W3 | Privacidad: el nombre de la ciudad lo calcula Apple, no el iPhone; la exportación no incluye las fotos; los DPA se daban por firmados | CONFIRMADO → arreglado | Baja–Media | `00d0808` |
| W4 | «Nunca te propone algo casi igual» no es cierto (avisa) | CONFIRMADO → arreglado | Baja | `00d0808` |
| W5 | Las imágenes derivadas de fotos CC BY-SA no decían su licencia una por una | PROBABLE → arreglado (17 créditos) | Baja | `00d0808` |
| W6 | El paquete quitaba el aviso MIT de three.js | CONFIRMADO → arreglado en /credits/ | Baja | `00d0808` |
| W7 | Contorno de foco de 2,7:1 sobre fondo oscuro (WCAG 1.4.11) | PROBABLE → arreglado | Baja | `32362e0` |
| W8 | Enlace invisible del hero que seguía recibiendo el foco y los clics | PROBABLE → arreglado (`inert`) | Baja | `32362e0` |
| W9 | Sin HSTS; CSP con `style-src 'unsafe-inline'` | CONFIRMADO → arreglado; 0 violaciones de CSP en Chromium | Baja | `32362e0` |

**Revisado y bien (web)**: URLs limpias para las 7 páginas pedidas y un 404; sin enlace inventado a la App
Store ni botón de descarga («Próximamente en el App Store» como texto); sin precios; marcadores visibles y
aviso de borrador en las páginas legales; sin terceros (fuentes alojadas en la web, sin cookies, sin
analítica, sin peticiones de red); three.js sin `eval` ni WebAssembly; `lang="es"`, un h1 por página, enlace
para saltar al contenido, textos alternativos, contraste ≥ 4,55:1, sin animación 3D con «reducir movimiento»;
licencias de texturas (CC0) y fuentes (OFL) correctas.

## Legal

### Te aplica ahora
| Norma | Por qué | Estado |
| --- | --- | --- |
| RGPD y LOPDGDD | Usuarios en España y la UE; fotos, ubicación, calendario | Consentimientos por función, sin casillas premarcadas, borrado y exportación en la app. Pendiente: DPA, plazos, revisión de los borradores, evaluación de impacto de las fotos del avatar (**abogado**) |
| ePrivacy / LSSI art. 22.2 | Acceso al dispositivo (analítica) | La analítica solo arranca con consentimiento (A2). La web no usa cookies |
| LSSI art. 10 | Web comercial | Faltan los datos del titular (W1) → **tú** |
| Normas de App Store (3.1.2, 4.8, 5.1.1, 5.1.2) | App con suscripción e IA | Enlaces legales (A1), borrado con revocación de Apple (A6), consentimientos que nombran a los proveedores (A3); falta el paywall de RevenueCat con sus avisos → **tú** |
| Ley de IA de la UE, art. 50 (transparencia) | Genera imágenes de personas y prendas | Etiqueta visible y marca en los metadatos. Confirmar el alcance con el **abogado** |
| Consumo (TRLGDCU) | Venta a consumidores | Las condiciones de la suscripción son un borrador → **abogado** |

### No te aplica todavía
| Norma | Por qué no | Qué lo cambiaría |
| --- | --- | --- |
| CCPA/CPRA (California) | Sin presencia en EE. UU. y por debajo de sus umbrales | Distribuir en EE. UU. y superar 25 M$ de ingresos o 100 000 residentes |
| COPPA | No está dirigida a menores de 13 | Publicarla en EE. UU. para niños, o saber que la usan menores de 13 |
| BIPA (Illinois), por las fotos de cara | No se distribuye en EE. UU. | Publicarla en la App Store de EE. UU. con el avatar → **abogado** antes |
| Ley Europea de Accesibilidad | Microempresa (menos de 10 personas y menos de 2 M€) | Crecer por encima de esos umbrales |
| Banner de cookies en la web | La web no pone cookies ni usa almacenamiento | Añadir analítica o terceros a la web |

### No se puede saber
| Pregunta | Por qué importa |
| --- | --- |
| ¿Persona física o empresa? ¿Qué edad mínima? | Datos del titular (LSSI), condiciones, consentimiento de menores (14 años en España) |
| ¿En qué países se publica? | Decide si entran la normativa de EE. UU. y BIPA |
| ¿Qué claves opcionales habrá en producción (SerpApi, Google Vision, Lykdat, Anthropic)? | Cada una es un destinatario más que nombrar en la política |

## No revisado

| Qué | Por qué |
| --- | --- |
| La nube en marcha (Worker, contenedores, Neon, R2, RevenueCat) | No está desplegada: necesita tus cuentas y tu autorización de gasto |
| La web publicada (cabeceras reales, redirecciones) | No está desplegada; se probó la build local con sus cabeceras |
| La app en un simulador: VoiceOver, Dynamic Type, flujo completo | El panel del simulador necesita tu permiso y no llegó. La build de depuración compila |
| Captura de red de PostHog con el consentimiento denegado | Se probó leyendo el SDK y con pruebas; no hubo proxy |
| Paneles de Neon, RevenueCat, PostHog y Sentry | Sin acceso |
| Prueba de penetración profesional | Fuera del alcance; recomendable antes de manejar datos a escala |

## Revisión del código nuevo (25 de diciembre de 2026)

Lo escrito después del 9 de diciembre: 230 tiendas, importación rápida, looks del calendario, turnos de la GPU y
el Mac como servidor preferente. Cinco fallos confirmados, arreglados y con su test:

| # | Gravedad | Fallo | Arreglo |
|---|---|---|---|
| N1 | Alta | Cualquier petición sin sesión (un escáner pidiendo `/wp-login.php`) despertaba el contenedor de la API; repetida, agotaba las horas del mes y dejaba la app parada hasta el día 1 | El Worker comprueba sesión, enlace firmado o secreto del webhook antes de arrancar nada (`infra/cloudflare/src/admission.ts`) |
| N2 | Alta | La búsqueda por foto y el recorte manual esperaban a Vision con una conexión de la base abierta: 10 a la vez dejaban la API sin responder a nadie | Vision se llama fuera de la transacción; cada cuenta ocupa como mucho 4 de las 10 conexiones (`lib/user-turns.ts`) |
| N3 | Media | Una petición mal formada (400/422) hacía creer que el Mac estaba caído y se repetía en la nube, de pago | Esa respuesta es definitiva; el recorte exige al menos un punto de la prenda |
| N4 | Media | Borrar la prenda, el conjunto o la importación devolvía el cupo mensual de fotos y probador | El uso se anota al borrar (`billing.keepingUsage`) |
| N5 | Baja | Al cerrar sesión quedaban en el teléfono las fotos elegidas para subir y sus recortes | Se borran esas dos carpetas |

Queda abierto: iniciar sesión, registrarse y recuperar la contraseña siguen despertando la API, porque no pueden
llevar sesión; con el límite por IP y el tope mensual no hay coste extra, pero alguien insistente puede gastar horas.
No hay tope de almacenamiento por usuario. No demostrado: cancelar una importación en el instante en que se guarda
su primera foto podría dejar un archivo suelto en R2.

## Registro de arreglos

Cada arreglo de código tiene su commit; donde se indica, la prueba nueva falla con el código anterior y pasa
con el nuevo. Pruebas al terminar: API 193 unitarias más las de integración afectadas; app 179 (27
ficheros); web 20; visión pytest; build de depuración de iOS correcta.

## Sigue abierto
- Todo lo de «Haz esto ahora».
- Repetir las comprobaciones del Info.plist y el manifiesto sobre la primera build de tienda (Xcode →
  Archive → Generate Privacy Report) y buscar `service_role|sk_` y cadenas de conexión `postgres://` en su `main.jsbundle`.
- Mejoras opcionales: mostrar logotipos de marca servidos por la propia API; borrar también el cliente en
  RevenueCat al borrar una cuenta; deduplicar subidas por sha256.
