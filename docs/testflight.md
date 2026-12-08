# Probar DressIt en el iPhone con TestFlight

DressIt necesita su backend encendido. Los modelos de imagen (FLUX.2 klein 4B y Qwen3.5-35B-A3B,
unos 36 GB de memoria unificada) solo caben en un Mac con Apple Silicon y 64 GB. Por eso el backend
se queda en este Mac como servicio de inicio de sesión, y un túnel de Cloudflare lo publica por HTTPS
para que la app de TestFlight lo use desde cualquier red. Todo es gratis.

## Qué servidor usa cada parte de la app

| Parte de la app | Servidores | Modelos |
|---|---|---|
| Cuenta, armario, conjuntos, planificador, tiendas | API (:3000), PostgreSQL 17 + pgvector, Redis | — |
| Importar fotos de ropa: detectar y recortar cada prenda | API, visión (:8001), MLX (:8189) | Qwen3.5-35B-A3B 4-bit (detecta y describe), rembg isnet, SAM 2.1 small, Marqo FashionSigLIP |
| Foto de estudio de cada prenda (vista previa a los ~12 s, final comprobada a los ~40 s) | API, MLX, visión | FLUX.2 klein 4B fp16, 576×720 y 2 pasos; Qwen3.5 la nombra y la verifica; BiRefNet lite y FashionSigLIP comprueban fidelidad |
| Foto de estudio en **máxima calidad** (opcional, Perfil → Fotos de catálogo; unos 5 min por prenda) | API, ComfyUI (:8188), MLX, visión | Qwen-Image-Edit-2511 GGUF Q4_K_M + Lightning 4 pasos; el MLX la nombra y la comprueba |
| Probador rápido (tú con el conjunto, 17-23 s) | API, MLX, visión | FLUX.2 klein 4B; Qwen3.5 comprueba las prendas |
| Tiempo para sugerir conjuntos | Open-Meteo (externo, gratis sin clave para uso no comercial) | — |
| Asistente de chat | API de Anthropic (de pago) | Sin `ANTHROPIC_API_KEY` no está disponible |

ComfyUI se aloja solo para la foto de estudio en máxima calidad (`PACKSHOT_MAX_QUALITY_URL`), que cada
usuario elige: sus otros workflows y FASHN VTON siguen sin usarse (más de 30 s por imagen), así que la app
no ofrece el método "en una pasada" ni las vistas generadas del avatar. ComfyUI con Qwen-Image-Edit (~22 GB)
y el servidor MLX (~36 GB) no caben a la vez en los 64 GB de este Mac: la API les da la GPU por turnos y
cada uno descarga sus modelos antes de que trabaje el otro (`services/api/src/modules/catalog-photo/gpu.ts`).

## 1. Backend en este Mac

```bash
scripts/hosting/dressit-host.sh install
```

Crea seis servicios de `launchd` (en `~/Library/LaunchAgents/com.dressit.*.plist`), cinco si ComfyUI no está
instalado (para la foto en máxima calidad, antes: `services/imagegen/setup.sh qwen`, unos 23 GB). Arrancan al
iniciar sesión y se reinician solos si se caen:

- `com.dressit.vision`: servicio de visión en 127.0.0.1:8001, en la CPU (`VISION_DEVICE=cpu`: en la GPU frenaba a klein a la mitad);
- `com.dressit.mlx`: servidor MLX en 127.0.0.1:8189;
- `com.dressit.comfy`: ComfyUI en 127.0.0.1:8188, para la foto en máxima calidad (en reposo, ~0,5 GB y ningún modelo cargado). Con él, el servidor MLX no carga sus modelos al arrancar, sino cuando la API le da la GPU (`MLX_PRELOAD=0`);
- `com.dressit.api`: API en :3000, con el procesador de trabajos dentro, migra la base de datos al arrancar;
- `com.dressit.tunnel`: `cloudflared`, que publica la API por HTTPS;
- `com.dressit.awake`: `caffeinate`, para que el Mac no se duerma mientras está enchufado.

PostgreSQL y Redis siguen siendo los servicios de Homebrew.

**En un Mac que ya tenía los servicios**, añade o actualiza solo los que cambian, por ejemplo para el modo de
máxima calidad:

```bash
scripts/hosting/dressit-host.sh install comfy mlx
```

```bash
launchctl kickstart -k gui/$(id -u)/com.dressit.api
```

Un `install` sin nombres reinstala también el túnel, y un *quick tunnel* nuevo cambia la URL pública.

Otros comandos:

```bash
scripts/hosting/dressit-host.sh status
```

```bash
scripts/hosting/dressit-host.sh url
```

```bash
scripts/hosting/dressit-host.sh logs api
```

```bash
scripts/hosting/dressit-host.sh uninstall
```

Los registros están en `~/Library/Logs/DressIt/`. La API lee el `.env` del repositorio. El script
`scripts/hosting/run-api.sh` cambia solo `API_PUBLIC_URL` (la URL del túnel, para los enlaces firmados
de las imágenes), deja vacíos `IMAGEGEN_COMFY_URL` y `TRYON_SERVICE_URL` y, si ComfyUI está instalado, apunta
`PACKSHOT_MAX_QUALITY_URL` a él. Para quitar el modo de máxima calidad, pon `PACKSHOT_MAX_QUALITY_URL=` (vacío)
en el `.env` y reinicia la API.

**Condiciones del Mac**:

- enchufado a la corriente;
- con la sesión iniciada;
- con la tapa abierta, o cerrada con una pantalla externa conectada.

Con la tapa cerrada y sin pantalla externa, macOS se duerme aunque `caffeinate` esté activo. Tras
reiniciar, los servicios vuelven al iniciar sesión. Para que vuelvan solos, activa el inicio de sesión
automático en Ajustes del Sistema → Usuarios y grupos.

### URL pública

Por defecto el túnel es un *quick tunnel* de Cloudflare: no necesita cuenta, pero su dirección
`https://….trycloudflare.com` cambia cada vez que `cloudflared` arranca de nuevo, por ejemplo al
reiniciar el Mac. El servicio guarda la dirección nueva en
`~/Library/Application Support/DressIt/public-url` y reinicia la API con ella.

**La app encuentra sola la dirección nueva** (desde el 29/11/2026). Cada vez que cambia, el servicio del
túnel la publica en un gist secreto de GitHub (`scripts/hosting/publish-discovery.sh`), que contiene
solo `{"apiUrl": "https://….trycloudflare.com"}`. Las versiones de TestFlight llevan la dirección de
ese gist (`EXPO_PUBLIC_DISCOVERY_URL`) y lo leen al abrirse, al volver al primer plano y cuando el
servidor deja de responder (Cloudflare contesta 530 cuando el túnel ya no existe). Si la dirección del
gist responde a `/health`, la app pasa a usarla **sin cerrar la sesión**: es el mismo servidor.

```bash
scripts/hosting/dressit-host.sh discovery
```

Crea el gist la primera vez (con la cuenta de `gh`; su id queda en
`~/Library/Application Support/DressIt/discovery-gist`) y publica la URL actual. `status` muestra lo
que contiene. GitHub guarda en caché el archivo 5 minutos; la app lo pide con un parámetro único para
saltarse esa caché.

Si algo falla, el cambio manual sigue disponible: en la pantalla de bienvenida, toca "Servidor: … ·
Cambiar", pega la dirección nueva y toca "Probar y guardar". Al cambiar de servidor a mano se cierra la
sesión.

**URL fija** (recomendado si vas a probar varios días): crea un túnel con nombre en tu cuenta de
Cloudflare. Necesita un dominio gestionado en Cloudflare.

1. En el panel de Cloudflare, ve a Zero Trust → Networks → Tunnels y crea un túnel de tipo `cloudflared`.
2. Añádele un *public hostname*, por ejemplo `api.tudominio.com`, que apunte a `http://localhost:3000`.
3. Copia el token del túnel.
4. Crea `~/Library/Application Support/DressIt/host.env` con estas dos líneas:

   ```
   PUBLIC_URL=https://api.tudominio.com
   CLOUDFLARE_TUNNEL_TOKEN=<token>
   ```

5. Ejecuta `scripts/hosting/dressit-host.sh restart`.

Después compila otra versión, o cambia el servidor en la app.

### Seguridad

La API queda accesible desde Internet. Todo exige iniciar sesión, salvo `/health`, `/ready`, el
registro, el inicio de sesión y las imágenes con enlace firmado. Cualquiera que conozca la URL puede crear una cuenta y usar los modelos del Mac. La URL del
quick tunnel es aleatoria, así que no la publiques.

## 2. App para App Store Connect

```bash
apps/mobile/scripts/testflight.sh
```

El script prepara y firma la app en este Mac, sin EAS:

1. Genera el proyecto iOS con `expo prebuild`:
   - bundle id `com.alejandronewport.dressit`;
   - extensión de compartir `com.alejandronewport.dressit.share-extension`;
   - App Group `group.com.alejandronewport.dressit`;
   - `EXPO_PUBLIC_API_URL`, la URL pública del túnel;
   - `EXPO_PUBLIC_SERVER_SWITCH=1`;
   - `EXPO_PUBLIC_DISCOVERY_URL`, la dirección del gist de descubrimiento (`dressit-host.sh discovery-url`);
   - número de build `yyDDDHHMM`, que crece en cada build.
2. Compila el archivo Release con firma automática del equipo `SM3MGV3PY8`, con la cuenta de Apple
   que tiene Xcode. Xcode registra los identificadores y el App Group, y crea los perfiles.
3. Exporta un `.ipa` para App Store Connect en `apps/mobile/build-testflight/`.

La carpeta `ios/` de desarrollo (`com.dressit.app`, la que usa el simulador) se aparta durante la
compilación y vuelve a su sitio al terminar.

Para subirla, ejecuta lo siguiente:

```bash
apps/mobile/scripts/testflight.sh --upload
```

### Lo que ya está configurado (2026-11-29)

En developer.apple.com:

- el App Group `group.com.alejandronewport.dressit`, asignado a `com.alejandronewport.dressit` y a
  `com.alejandronewport.dressit.share-extension`. Xcode registra los identificadores desde la línea de
  comandos, pero no el App Group: si cambias de bundle id, hay que registrarlo y asignarlo a mano en
  Identifiers.

En App Store Connect:

- la app "DressIt" (SKU `dressit-ios`, español de España);
- el grupo interno de TestFlight "Equipo", con distribución automática y la cuenta titular como
  tester.

Así, cada `--upload` llega solo a tu iPhone tras el procesado, que tarda de 5 a 30 minutos. El cifrado
ya está declarado (`ITSAppUsesNonExemptEncryption = false`), así que TestFlight no pregunta por él.

**Pruebas externas** (otras personas sin cuenta en tu equipo): Apple revisa la primera build. Pide una
cuenta de demostración, que puede ser la de `DEMO_ACCOUNT_EMAIL` del `.env`. Para publicar en el App
Store de la UE, App Store Connect pide además declarar la condición de comerciante (Reglamento de
Servicios Digitales).

Instala la app TestFlight en el iPhone con el mismo Apple ID, acepta la invitación que llega por correo
e instala DressIt.
