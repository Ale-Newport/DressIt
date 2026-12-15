# DressIt en Neon (diciembre de 2026)

PostgreSQL dejó Supabase y está en **Neon (plan Free, 0 $)**. Supabase Auth desapareció: las cuentas vuelven a ser
de la propia API. Todo lo demás (Worker y contenedores de Cloudflare, R2, Workers AI, RevenueCat, PostHog,
Sentry) sigue igual. Resultados de la migración y de las pruebas: [§6](#6-resultados).

## 1. Qué cambió y por qué

| Pieza | Antes | Ahora | Por qué |
| --- | --- | --- | --- |
| Base de datos | Supabase `dressit-staging` (Fráncfort, Free, **pausado**) | Neon `dressit-staging` (`lucky-dawn-64857394`, AWS eu-central-1 Fráncfort, Postgres 17, base `dressit`) | Supabase Free solo permite 2 proyectos activos |
| Cuentas | Supabase Auth (correo, Apple) verificado por JWKS | La API: correo + contraseña (argon2id), JWT de 15 min + refresh rotatorio en Postgres, Sign in with Apple verificado por la API | Ver «Por qué no Neon Auth» |
| Recuperar contraseña | Enlace de Supabase | Código de 6 cifras por correo, 15 min, 5 intentos (`/v1/auth/password/forgot` y `/reset`) | Sin Supabase |
| Data API / Realtime / Storage / Edge Functions | No se usaban (Data API cerrada a `anon` en la migración 0007) | Nada que sustituir | — |
| Imágenes | R2 (UE) | R2 (UE), mismas claves | Ya estaba fuera de Supabase |
| App iOS | `@supabase/supabase-js` | Solo la API de DressIt; ninguna credencial de base de datos en el binario | Seguridad |

**Por qué no Neon Auth (Managed Better Auth).** Se evaluó con la guía oficial de Neon (skill `neon-auth`,
docs/auth/migrate/from-supabase): *los hashes de contraseña no se pueden transferir* y *no promete conservar los
ids de usuario*. DressIt tiene que conservar ambos (cuentas del Mac con argon2id; el id de usuario es el
`app_user_id` de RevenueCat y la clave de todas las filas con RLS). Además su cliente (`@neon/auth`) está pensado
para web (cookies, popup en iframe) y no hay SDK nativo de Swift/React Native soportado. La API ya tenía cuentas
propias probadas (las del Mac y la build de TestFlight las usan), así que es la «integración segura
equivalente»: mismas tablas (`users`, `auth_identities`, `auth_sessions`), mismos ids y contraseñas, cero
servicios nuevos y sin consumo de MAU.

**Sign in with Apple** sin Services ID ni secreto: la app pide a Apple un token con el SHA-256 de un nonce
aleatorio, y la API comprueba firma (claves públicas de Apple), emisor, audiencia (`APPLE_CLIENT_ID` = bundle id)
y nonce (`src/lib/apple-signin.ts`). Un Apple id ya vinculado entra en su cuenta; un correo verificado que ya
tiene cuenta con contraseña se vincula a ella (mismo id); si no, se crea la cuenta. La clave `.p8` solo hace
falta para revocar la autorización al borrar la cuenta (como antes).

**Correo de recuperación.** La API lo manda a `http://mail.internal`; el Worker lo entrega a Cloudflare Email
Service (binding `send_email` llamado `EMAIL`). **No está activado**: hace falta un dominio de envío dado de alta
en Email Service (no hay dominio propio en la cuenta). Hasta entonces la API responde `503 mail_unavailable` y la
app indica escribir a Soporte. Coste: 3.000 correos/mes incluidos en Workers Paid. Pasos en §7.

## 2. Arquitectura

```
App iOS ──HTTPS──▶ Worker dressit-api-staging (workers.dev) ──▶ contenedor Api (Fastify)
                                                                 ├─ Neon Postgres (pooler, rol dressit_app, RLS por usuario)
                                                                 ├─ R2 dressit-images-staging (UE)
                                                                 ├─ http://vision.internal ─▶ contenedor Vision (CPU)
                                                                 ├─ http://ai.internal ─────▶ contenedor AiServer ─▶ Workers AI
                                                                 └─ http://mail.internal ───▶ Email Service (sin activar)
App iOS ──▶ RevenueCat ──webhook──▶ /v1/webhooks/revenuecat → plan en Postgres (id de usuario de DressIt)
```

- **Roles**: `dressit_owner` (dueño de las tablas, BYPASSRLS de Neon; solo migraciones, copias y verificación)
  y `dressit_app` (la API, sin BYPASSRLS, contraseña aleatoria fijada por SQL). Las 58 políticas RLS y las 39
  tablas con RLS forzada son las de las migraciones 0001–0008.
- **Conexiones**: la API usa el host `-pooler` (PgBouncer en modo transacción; `withUser` usa `set_config(...,
  true)`, válido en ese modo). Pool de 10, conexiones inactivas cerradas a los 30 s (Neon puede suspender), un
  `pool.on('error')` para que un corte de una conexión inactiva no tumbe el proceso, y `connect()` reintenta los
  errores transitorios con 0,5/1/2/4 s (Neon reanuda en ~1 s). Las consultas nunca se repiten.
- **Scale-to-zero**: Neon suspende a los 5 min sin consultas. Nada despierta la base sin uso: no hay sondeos,
  la cola va en memoria, el cron diario de producción solo comprueba `/ready` (unos minutos-CU al mes) y la
  copia nocturna (GitHub Actions) ~1 min. Staging no tiene cron.
- **Secretos**: solo en Cloudflare (`DATABASE_URL`) y en el Llavero del Mac, servicio `dressit-staging`:
  `neon-db-owner` (directa, dueño), `neon-db-dressit-app` (pooler, API), `r2-access-key-id`,
  `r2-secret-access-key`. La CLI `neon` reutiliza la sesión OAuth existente (`~/.config/neon`).

## 3. Migración de datos

Origen real: el Postgres del Mac (las cuentas y armarios que usa TestFlight). El proyecto de Supabase solo tenía
datos de las pruebas de staging y está pausado (§5).

```bash
# 1. Esquema + datos, en una transacción, verificados tabla a tabla (hash de cada fila)
SOURCE_DB_URL=postgres:///dressit \
TARGET_DB_URL="$(security find-generic-password -s dressit-staging -a neon-db-owner -w)" \
scripts/cloud/migrate-db.sh
# 2. Imágenes a R2 con las mismas claves (tamaño y MD5 de cada objeto); se puede repetir
(cd services/api && S3_ENDPOINT=https://334b560a97dbbc60f3732af65dd9748b.eu.r2.cloudflarestorage.com \
  S3_BUCKET=dressit-images-staging S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… node scripts/cloud-migrate-storage.ts --apply)
# 3. Prueba de extremo a extremo
node scripts/cloud/smoke.mjs
```

- `migrate-db.sh` no necesita superusuario (Neon no lo da): quita las claves foráneas durante la carga
  (`garments` y `garment_images` se apuntan mutuamente) y las vuelve a crear al final de la misma transacción, lo
  que comprueba todas las filas; desactiva solo los triggers de usuario para que `updated_at` no cambie.
- Los ids de usuario no cambian, así que RevenueCat (`app_user_id`), las rutas de R2 (`u/<id>/…`) y las URLs de
  imagen firmadas (se firman al pedirlas, con el id de imagen) siguen valiendo.
- Cuentas de un backup de Supabase Auth: `auth.users.encrypted_password` (bcrypt) puede copiarse en
  `auth_identities.password_hash` con el mismo id; la API acepta bcrypt y lo cambia por argon2id en el primer
  inicio de sesión. Las de Apple se vinculan solas por el correo verificado (o importando `auth.identities`
  `provider = 'apple'` como `auth_identities(provider 'apple', subject = sub)`).

## 4. Vuelta atrás

Nada del Mac se borra ni se modifica: su base `dressit` y `services/api/storage` quedan como estaban.

1. `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dressit.api.plist` y lo mismo con
   `com.dressit.tunnel.plist` (el túnel vuelve a publicar su URL en el gist de descubrimiento).
2. Lo escrito en Neon desde el corte se puede traer con `pg_dump --data-only` desde `neon-db-owner`.
3. Código: revertir el merge de `claude/neon-migration`; el Worker anterior se recupera con
   `npx wrangler rollback --env staging` (versión anterior al 15 de diciembre).
4. Neon guarda 6 h de historial: `neon branches restore` deja la base como estaba en cualquier punto de ese plazo.

## 5. Supabase `dressit-staging`

Sigue **pausado y sin borrar**. Su copia solo se descarga desde el panel (la API de gestión no lista copias de un
proyecto pausado y la API de la plataforma no acepta el token de la CLI). Cómo hacerlo: §7.

**Es seguro borrarlo cuando** (a) hayas descargado su copia (`~/DressIt-backups/supabase-dressit-staging/`) y se
haya comprobado que no tiene cuentas reales que no estén ya en Neon, y (b) la app de TestFlight lleve unos días
funcionando contra Neon sin incidencias. Hasta entonces no ocupa plaza activa (está pausado).

## 6. Resultados (15 de diciembre de 2026)

| Prueba | Resultado |
| --- | --- |
| Esquema en Neon (migraciones 0001–0008) | Igual al del Mac salvo 0007 (suscripciones, que el Mac no tenía) y 0008; 58 políticas RLS, 39 tablas con RLS forzada, mismas extensiones (vector, pgcrypto, citext, pg_trgm, unaccent) |
| Copia de datos Mac → Neon (ensayo en la rama `ensayo`, ya borrada) | **52 tablas y 10.678 filas idénticas** (hash de cada fila), 31 s |
| **Corte definitivo** (15 dic., 10:30 UTC, con `com.dressit.api` y `com.dressit.tunnel` parados) | Copia final a `main`: **52 tablas y 10.678 filas idénticas**; imágenes: 4.096 ya idénticas en R2; gist de descubrimiento → `https://dressit-api-staging.anewportd.workers.dev` |
| Cuenta migrada (la de demostración del Mac) | Entra con su contraseña de siempre, ve su armario y sus fotos salen de R2 |
| Imágenes Mac → R2 `dressit-images-staging` | **4.096 de 4.096** objetos (1,38 GiB), tamaño y MD5 comprobados, 0 errores |
| Despliegue del Worker de staging (versión `61c50df0`) | Correcto; secretos `SUPABASE_*` borrados; `DATABASE_URL` → Neon |
| `node scripts/cloud/smoke.mjs` contra el backend real | **33/33**: registro, login, contraseña errónea, rotación y reutilización del refresh, recuperación (503 sin correo), token de Apple falso rechazado, plan, crear/editar/borrar prenda, aislamiento entre usuarios (lectura, edición, listado), subida a R2, reconocimiento, URL firmada (válida, con otro usuario, sin firma), foto de estudio generada con Workers AI y comprobada, recomendaciones, borrado de cuentas |
| Tiempos | En frío 200 s hasta el reconocimiento (arranque del contenedor de visión); en caliente 24–74 s la prueba completa; Neon reanuda sin errores visibles |
| Tests | API 304/305 (el fallo, `catalog-photo` «drops the preview…», ya fallaba en `main`); app 184/184; Worker 19/19; shared 20/20; motor 24/24; web 12/12; typecheck de todo el monorepo |
| Build iOS | Archive y exportación firmada (`build-testflight/DressIt.ipa`, build 263490945) correctos; el bundle solo contiene la URL del Worker (ni Supabase, ni túnel, ni credenciales de base de datos); **no subida** |
| Independencia del Mac | La API y el túnel del Mac están parados; la build de TestFlight anterior (con descubrimiento) pasa al Worker al leer el gist; la nueva apunta a él directamente. Siguen encendidos en el Mac `vision`, `mlx` y `comfy`, que ya no usa nadie: se pueden parar |

## 7. Lo que queda en tus manos

1. **Corte del Mac: hecho** el 15 de diciembre (ver §6). Nota: al iniciar la API en Neon se siembran los 29
   comercios; antes de la copia final hubo que vaciar esas tablas de referencia y la auditoría de las cuentas de
   prueba (ninguna tabla de usuarios tenía filas). Para volver al Mac: §4.
2. **Copia de Supabase**: en https://supabase.com/dashboard/project/nxsghtkpskmveuttbont (inicia sesión) →
   el proyecto pausado muestra *Download backups* → descarga la copia de base de datos más reciente y guárdala en
   `~/DressIt-backups/supabase-dressit-staging/`. Con ella se comprueba si tenía alguna cuenta real (§3 explica
   cómo importarla conservando ids y contraseñas).
3. **Correo de recuperación**: un dominio propio dado de alta en Cloudflare Email Service; después
   `"send_email": [{ "name": "EMAIL" }]` en `wrangler.jsonc` y las variables `MAIL_URL=http://mail.internal/send` y
   `MAIL_FROM=DressIt <no-reply@tu-dominio>`.
4. **Subir la build a TestFlight**: `apps/mobile/scripts/testflight.sh --upload` (distribuye a tu grupo «Equipo»).
5. Lo pendiente de antes y ajeno a esta migración (claves de RevenueCat, PostHog y Sentry, Sign in with Apple
   `.p8` para revocar): [CONDOM-REPORT.md](../CONDOM-REPORT.md).
