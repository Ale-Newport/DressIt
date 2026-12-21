# DressIt en la nube

Mientras haya cuota para los contenedores, Cloudflare puede servir la API, la visión y la generación
de imágenes sin el Mac. Si se agota, TestFlight depende del [respaldo del Mac](#respaldo-de-la-api-de-testflight).
Los datos están en Neon Postgres (UE, Fráncfort) y las imágenes en R2 (UE).
Véanse [costes](costes-nube.md), [limitaciones](limitaciones-nube.md) y [migración a Neon](neon.md).

## El Mac como destino preferente

El Worker prueba el Mac por separado para `ai.internal` y `vision.internal`. Si falta el binding privado
`MAC_GATEWAY` o el secreto `MAC_SECRET`, usa los contenedores de siempre. Consulta `/health` con un límite
de 900 ms y guarda el resultado 5 s por servicio en cada instancia del Worker. MLX carga al primer uso.
Vision debe haber terminado de precargar sus modelos. Un error HTTP, un corte de la respuesta o un timeout
invalida esa ruta y repite la petición completa por el contenedor original, con sus topes habituales.
Puede haber trabajo duplicado si la conexión se cae después de dibujar. El respaldo también puede fallar
por falta de presupuesto, arranque en frío o vencimiento del plazo de la API.

El servicio privado [Workers VPC](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/)
`dressit-mac` apunta al túnel con nombre del mismo nombre y a `127.0.0.1:8190`. La dirección es estable
y no hay DNS público. VPC es gratuito durante la beta. Revisar el precio antes de que termine.
La pasarela exige el secreto incluso para salud, admite las rutas de inferencia y el respaldo opcional de staging. Nunca lo entrega
a MLX, Vision ni los contenedores. Las llamadas directas locales siguen limitadas a loopback.

Para reinstalar, con los entornos y pesos ya presentes, Node 24+, cloudflared y Wrangler autenticado,
ejecutar desde la raíz `python3 scripts/hosting/install-mac.py ACCOUNT_ID TUNNEL_UUID`.
Con `--tunnel-only` mantiene intactos MLX y Vision. Instala agentes de sesión con arranque automático.
El instalador antiguo `dressit-host.sh install` sustituye el túnel por el de la API pública, que es otro modo.
Verificar con `wrangler tunnel info dressit-mac` y `launchctl list | grep com.dressit`.

El token del conector y la clave aleatoria de 256 bits se guardan por separado en
`~/Library/Application Support/DressIt/`, con permisos 0600. Solo con autorización para desplegar,
desde `infra/cloudflare`, registrar la clave con
`wrangler secret put MAC_SECRET < "$HOME/Library/Application Support/DressIt/mac-secret"`
(añadir `--env staging` para ese entorno) y desplegar el Worker correspondiente. Cambiar secretos
puede publicar una versión. Nunca registrar el token del conector en el Worker. Para volver a usar
solo la nube, retirar el binding o la clave en el siguiente despliegue.

## Respaldo de la API de TestFlight

Cuando el contador mensual impide iniciar el contenedor de API, el Worker puede entregar la
petición al Mac. Solo admite el host HTTPS de staging, `/health` y `/v1/`, después de comprobar el
límite de peticiones. El cron, la administración y producción quedan fuera. Sin túnel, secreto o
servicio de staging persiste el 503. Una petición a la API no se repite al perder la conexión,
porque podría haber modificado datos o rotado una sesión. El contador y las condiciones de cobro
se mantienen. Con cupo vuelve a utilizarse el contenedor.

Se requiere autorización para activar el servicio y desplegar el Worker. El agente opcional
`com.dressit.staging-api` se instala con `python3 scripts/hosting/install-mac.py --staging-api-only`
si el túnel ya está instalado. Se reinicia la pasarela y el agente nuevo escucha únicamente en
`~/Library/Application Support/DressIt/staging.sock`. Utiliza las variables de staging de Wrangler,
los secretos del Llavero de staging para Neon y R2, y claves de firma propias con permisos 0600.
No lee el fichero de desarrollo. Al cambiar de origen, los tokens de acceso se renuevan con la sesión
de Neon. Los enlaces firmados de imágenes en caché pueden requerir actualizar la vista. Vision y MLX
se consultan en loopback mientras la cuota de contenedores está agotada. El Mac debe estar conectado
y despierto para esta modalidad. El agente omite la recuperación automática de trabajos anteriores
para no duplicar tareas de la nube. El despliegue exclusivo de Worker puede conservar las imágenes
anteriores con `--containers-rollout none`. Antes de dar por buena una prueba comprobar la salud de
la API, el inicio autenticado y las rutas de operador bloqueadas.

Desde la raíz, `node scripts/cloud/smoke.mjs` prueba staging con dos cuentas desechables y una
camiseta sintética generada en memoria. Una imagen explícita como segundo argumento se sube a R2.
Con `SMOKE_FULL=0` se comprueban Inicio, Tienda, permisos y subida sin ejecutar los modelos.
La prueba admite `503 mail_unavailable` si falta el envío de correo. En ese caso no se puede
recuperar la contraseña por correo aunque el resto de las comprobaciones pase.

## 1. Arquitectura

```
App iOS ──HTTPS──▶ Worker dressit-api (Cloudflare, workers.dev) ── límite 300 peticiones/min por IP
                     │
                     ├─▶ contenedor Api (services/api, Fastify, standard-1, una instancia)
                     │     ├─ http://vision.internal ─▶ Mac o contenedor Vision (services/vision, CPU, standard-4, sin Internet)
                     │     ├─ http://ai.internal ─────▶ Mac o contenedor AiServer (services/imagegen en modo nube, basic, sin Internet)
                     │     │                                └─ http://workers-ai.internal ─▶ binding de Workers AI
                     │     ├─ Neon Postgres (pooler, RLS por usuario, rol dressit_app)
                     │     ├─ R2 dressit-images (API S3, jurisdicción UE)
                     │     └─ RevenueCat, Open-Meteo, tiendas
                     └─ cron diario 04:17 UTC, solo producción: /ready (recupera trabajos interrumpidos)

App iOS ──▶ API: cuentas propias (correo y contraseña argon2id, Sign in with Apple verificado por la API con las
            claves públicas de Apple), token de acceso JWT de 15 min y tokens de refresco rotatorios en Postgres
App iOS ──▶ RevenueCat (compras) ──webhook──▶ /v1/webhooks/revenuecat → plan en Postgres
```

- **Ningún contenedor tiene un token de Cloudflare.** El Worker intercepta las llamadas a los hosts
  `.internal` y las reenvía. Workers AI solo acepta los modelos configurados (`CF_EDIT_MODEL`,
  `CF_VLM_MODEL`).
- **Mínimo privilegio**: el contenedor de visión solo recibe sus variables `VISION_*`, el servidor de IA
  solo los nombres de sus modelos, y solo la API sale a Internet (`infra/cloudflare/src/routing.ts`).
- **Una instancia de la API**: la cola de trabajos va dentro del proceso (sin Redis), y al arrancar se
  recuperan los trabajos interrumpidos. Con dos instancias los trabajos se duplicarían.
- **Plan Free/Premium**: lo decide el servidor ([suscripciones.md](suscripciones.md)).
- **Neon se duerme** tras 5 min sin uso (plan Free) y tarda ~1 s en despertar: la API reintenta la conexión
  mientras tanto.
- **Recuperar la contraseña**: un código de 6 cifras por correo, válido 15 min y con 5 intentos. El correo sale
  del Worker por Cloudflare Email Service (binding `send_email` `EMAIL`, variables `MAIL_FROM`/`MAIL_URL`),
  que **aún no está configurado** (necesita un dominio de envío en Cloudflare): hasta entonces la API responde
  503 y la app pide al usuario que escriba a soporte.

## 2. Lo que necesita tu cuenta (una vez)

| Paso | Dónde | Por qué no lo hace el repositorio |
| --- | --- | --- |
| Activar Workers Paid (5 $/mes) | Cloudflare → Workers → Plans | Es un gasto: necesita tu autorización |
| Activar R2 y crear `dressit-images`, `dressit-images-staging` y `dressit-backups` con jurisdicción UE: `npx wrangler r2 bucket create dressit-images --jurisdiction eu` | Cloudflare | R2 pide un método de pago |
| Token de R2 limitado a esos buckets (Object Read & Write) | Cloudflare → R2 → API tokens | Es una credencial |
| Proyecto Neon en AWS eu-central-1 (Fráncfort), plan Free, con los roles `dressit_owner` y `dressit_app` ([neon.md](neon.md)) | neon.tech | Cuenta |
| Clave de Sign in with Apple (.p8) e ID del equipo: solo para revocar la autorización de Apple al eliminar una cuenta (iniciar sesión no necesita Services ID) | Apple Developer | Credenciales de Apple |
| Dominio de envío en Cloudflare Email Service para los códigos de recuperación de contraseña | Cloudflare | Dominio y configuración de la cuenta |
| RevenueCat: proyecto, app iOS, entitlement `premium`, productos de App Store Connect y webhook a `https://dressit-api.anewportd.workers.dev/v1/webhooks/revenuecat` con una cabecera Authorization | RevenueCat + App Store Connect | Precios y productos los decides tú |
| Sentry (región UE): proyecto creado (`alejandro-newport/dressit`) | sentry.io | Hecho |
| Notificaciones de gasto | Cloudflare → Notifications | [costes-nube.md §4](costes-nube.md) |

## 3. Secretos

En Cloudflare (`cd infra/cloudflare && npx wrangler secret put <NOMBRE> [--env staging]`); nunca en git ni en
la app:

| Secreto | Valor |
| --- | --- |
| `DATABASE_URL` | Neon, host del pooler (`…-pooler….neon.tech`), rol `dressit_app` (contraseña propia, sin BYPASSRLS) |
| `JWT_SECRET`, `IMAGE_URL_SECRET` | 48 bytes aleatorios cada uno (`openssl rand -base64 48`) |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | El token de R2 |
| `REVENUECAT_WEBHOOK_AUTH` | La cabecera Authorization que pongas en el webhook (24 caracteres o más) |
| `REVENUECAT_SECRET_KEY` | `sk_…` de RevenueCat (opcional: el webhook lee entonces el estado del cliente en RevenueCat) |
| `APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_PRIVATE_KEY` | Clave de Sign in with Apple (.p8) del equipo: al eliminar una cuenta se revoca la autorización de Apple, como exige Apple |
| `SENTRY_DSN` | DSN del proyecto de backend (opcional) |
| `OPEN_METEO_API_KEY` | Obligatoria para el uso comercial de Open-Meteo |

En GitHub (entornos `staging`, `production` y `backup`): `CLOUDFLARE_API_TOKEN` (solo «Workers Scripts:
Edit», «Containers: Edit» y «Workers AI: Read»), `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_ADMIN_URL` y
`BACKUP_DB_URL` (las dos: conexión directa a Neon como `dressit_owner`) y el token de R2 de copias (ver los
workflows).

En la app solo van claves públicas: la clave pública de iOS de RevenueCat y el
DSN de Sentry (`apps/mobile/.env.example`).

## 4. Desplegar

- **Staging**: cada push a `main` que toque el backend, cuando la variable del repositorio
  `CLOUD_DEPLOY_ENABLED` vale `true` (`.github/workflows/deploy-cloud.yml`). Aplica las migraciones, despliega
  y hace una prueba de humo.
- **Producción**: Actions → Deploy cloud → `production`. Conviene proteger ese entorno con revisores
  obligatorios.
- Desde el Mac también se puede: `cd infra/cloudflare && npx wrangler deploy --env staging`. Hace falta Docker
  con `buildx`, porque las imágenes se construyen para linux/amd64. Así se desplegó staging el 9 de diciembre
  de 2026; lo que hizo falta está en «Desplegar desde el Mac» más abajo.

### Desplegar desde el Mac

- **Docker**: colima sirve (emula amd64 con QEMU). Hace falta el plugin `docker-buildx` (`brew install
  docker-buildx`) y, si quedó la configuración de Docker Desktop (`"credsStore": "desktop"`), un
  `DOCKER_CONFIG` propio con `{"cliPluginsExtraDirs":["/opt/homebrew/lib/docker/cli-plugins"]}` y
  `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock`.
- **La imagen de visión no sube con `docker push`**: sus capas grandes (1–1,7 GB) fallan contra
  `registry.cloudflare.com` con `use of closed network connection`, cada vez en una capa distinta, aunque
  capas de prueba de 0,7 y 1,1 GB subieron bien solas. Funciona subirla antes desde macOS en trozos de 50 MB
  con [regclient](https://regclient.org/) y credenciales de una hora; después `wrangler deploy` encuentra las
  capas y solo publica:

  ```bash
  docker build --platform linux/amd64 --provenance=false --build-arg PRELOAD_MODELS=true \
    -f services/vision/Dockerfile -t dressit-vision services/vision
  docker save dressit-vision -o /tmp/vision.tar
  regctl registry set registry.cloudflare.com --blob-chunk 52428800 --blob-max 52428800
  (cd infra/cloudflare && npx wrangler containers registries credentials registry.cloudflare.com \
    --expiration-minutes 60 --push --pull --json) | python3 -c "import json,sys;print(json.load(sys.stdin)['password'],end='')" \
    | regctl registry login registry.cloudflare.com -u v1 --pass-stdin
  regctl image import registry.cloudflare.com/<cuenta>/dressit-api-staging-vision-base:prep /tmp/vision.tar
  (cd infra/cloudflare && npx wrangler deploy --env staging)
  ```

  En GitHub Actions no se ha probado: si falla igual, el mismo paso sirve en el workflow.
- **No borres las imágenes locales que construye wrangler** (`dressit-api-staging-*-base:wrangler-…`): con ellas
  se va la caché de Docker, el siguiente `wrangler deploy` vuelve a descargar los modelos (~8 min), la capa
  sale distinta y su `docker push` falla. Si pasa, para el despliegue, sube esa imagen con `regctl image
  import` como arriba (`docker save` de la imagen `wrangler-…`) y vuelve a desplegar.
- **Lo que el contenedor de visión necesita en la nube** (lo pone el Worker): `HF_HUB_OFFLINE=1`, porque no
  tiene Internet y, sin esa variable, cada carga de modelo pregunta antes a huggingface.co; con conexiones que
  se quedan colgadas, CLIP tardó 589 s y falló, y así moría la primera petición tras cada arranque en frío.
  También `VISION_PRELOAD=all`: el Worker no le pasa peticiones hasta que `/health` dice que los modelos están
  cargados, y se las pasa de una en una. `/health` informa además de la memoria del contenedor.
- **Secretos de staging**: `npx wrangler deploy --env staging --secrets-file <json>` los sube con el
  despliegue (se suman a los que ya hay). Las contraseñas de la base de datos y la clave de R2 de staging
  están en el Llavero del Mac, servicio `dressit-staging` (`neon-db-owner`,
  `neon-db-dressit-app`, `r2-access-key-id`, `r2-secret-access-key`); no hay copia en ningún fichero.
- **Base de datos de staging**: proyecto de Neon `dressit-staging` (id `lucky-dawn-64857394`, AWS
  eu-central-1, Postgres 17, plan Free), base `dressit`. Las migraciones y las copias van por la conexión
  directa como `dressit_owner` (dueño de las tablas, con BYPASSRLS, solo para eso); la API entra por el host
  del pooler como `dressit_app` (sin BYPASSRLS). Detalles en [neon.md](neon.md).

## 5. Mudanza desde el Mac

El paso a paso de la mudanza a Neon (datos y copia de imágenes a R2), la vuelta atrás y sus resultados están
en [neon.md](neon.md). En resumen, con la API del Mac parada, para que nada cambie durante la copia:

```bash
launchctl bootout gui/$(id -u)/com.dressit.api           # para la API del Mac (no borra nada)
STRICT=1 scripts/cloud/backup.sh                          # copia verificada → ~/DressIt-backups/<fecha>
TARGET_DB_URL="$(security find-generic-password -s dressit-staging -a neon-db-owner -w)" scripts/cloud/migrate-db.sh
(cd services/api && STORAGE_DIR=$PWD/storage S3_ENDPOINT=https://<cuenta>.eu.r2.cloudflarestorage.com S3_BUCKET=dressit-images \
  S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… node scripts/cloud-migrate-storage.ts --apply)
```

- `migrate-db.sh` no escribe en una base que ya tenga usuarios. Copia todo en una sola transacción y
  compara las tablas fila a fila.
- `TARGET_DB_URL` es la conexión directa (sin pooler) a Neon como `dressit_owner`.
- Las cuentas conservan su id y su contraseña: siguen siendo cuentas de la propia API, en las tablas de
  Postgres.
- Las imágenes conservan sus claves. Cada objeto se comprueba por tamaño y MD5.
- Después, la app de TestFlight apunta a la nube (`apps/mobile/scripts/testflight.sh`).

**Vuelta atrás**: la base y las imágenes del Mac no se tocan. Basta con arrancar de nuevo la API del Mac
(`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dressit.api.plist`) y publicar una build que
apunte a ella. Lo que se haya escrito en la nube entretanto se puede traer de vuelta con `pg_dump` desde
Neon. Más detalle en [neon.md](neon.md).

## 6. Copias de seguridad

- **Neon Free**: historial de 6 h para restaurar a un momento dado (no son copias diarias).
- **Copia propia cada noche** (`.github/workflows/backup-cloud.yml`): `pg_dump` cifrado con `age` antes de
  salir del runner y subido a `dressit-backups` (R2), con una regla de ciclo de vida que borra las copias a
  los 35 días. La clave privada de `age` la guardas tú fuera de línea; sin ella nadie puede leer las copias.
- **Imágenes**: R2 replica los datos dentro de la jurisdicción UE. Para una copia en otro sitio, ejecuta
  `scripts/cloud/backup.sh` contra una sincronización local.
- **Cada noche se guarda un archivo**: `dressit-<fecha>.dump.age`, el esquema `public` entero, cuentas
  incluidas (ya no hay una copia aparte de las cuentas). `BACKUP_DB_URL` es la conexión directa a Neon como
  `dressit_owner`, para que `pg_dump` lea todas las filas pese a RLS.
- **Restaurar** en un proyecto nuevo:
  `age -d -i clave.txt dressit-….dump.age > copia.dump && pg_restore --no-owner -d <url> copia.dump`.
  Haz una restauración de prueba en una rama o un proyecto de staging antes de depender de ella. `backup.sh` comprueba cada copia local restaurándola en una base temporal.

## 7. Observabilidad

- Worker: logs y trazas de Cloudflare (`observability.enabled`).
- API: Sentry si hay `SENTRY_DSN`. Los datos personales se eliminan antes de enviar
  ([privacidad-seguridad.md](privacidad-seguridad.md)).
- `/metrics`, `/docs` y `/ready` no se publican: el Worker los bloquea (con la ruta ya decodificada) y la API
  solo abre `/metrics` y `/docs` a peticiones locales en desarrollo o con `METRICS_TOKEN` (secreto opcional
  para un Prometheus externo: `Authorization: Bearer <token>`).
