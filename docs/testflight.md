# Probar DressIt en el iPhone con TestFlight

Las builds usan el Worker de staging de DressIt. Las cuentas y los datos están en Neon y las
imágenes en R2. Comprobar tanto `/_edge/health` como `/health` en ese entorno. La primera ruta solo
prueba el Worker. Si la segunda devuelve `503 budget_paused`, el contenedor de la API ha agotado
su cupo. Volver a instalar la app no recupera el servicio. Véase el [respaldo opcional](cloud.md#respaldo-de-la-api-de-testflight).

En **Tienda → Ver las tiendas y marcas** se accede al directorio y a la selección de enlaces a
fichas y colecciones. El precio, las imágenes y las tallas aparecen en la página del comercio, que
puede pedir consentimiento, acceder con una cuenta o una comprobación adicional. El botón de
navegador externo permite abrirla fuera de la app. Para importar una prenda, abrir su ficha y usar
**Capturar**. La captura requiere la API y datos públicos legibles en la página. El directorio funciona
también si el servidor de DressIt falla y el usuario tiene sesión iniciada. No acredita acuerdos de
afiliación ni alimenta la búsqueda por fotografía o las recomendaciones. El archivo del museo sigue
separado de la oferta comercial.

## 1. App para App Store Connect

```bash
apps/mobile/scripts/testflight.sh
```

El script prepara y firma la app en este Mac, sin EAS:

1. Genera el proyecto iOS con `expo prebuild`:
   - bundle id `com.alejandronewport.dressit`;
   - extensión de compartir `com.alejandronewport.dressit.share-extension`;
   - App Group `group.com.alejandronewport.dressit`;
   - `EXPO_PUBLIC_API_URL`, por defecto el Worker de staging (`https://dressit-api-staging.anewportd.workers.dev`);
   - las claves públicas de RevenueCat y Sentry de `apps/mobile/.env.local`
     (ver `.env.example`; un servicio sin clave queda apagado);
   - `EXPO_PUBLIC_APP_ENV=production` y, con `SENTRY_AUTH_TOKEN`, la subida de símbolos (dSYM);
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
cuenta de demostración ([app-store.md](app-store.md)). Para publicar en el App
Store de la UE, App Store Connect pide además declarar la condición de comerciante (Reglamento de
Servicios Digitales).

Instala la app TestFlight en el iPhone con el mismo Apple ID, acepta la invitación que llega por correo
e instala DressIt.

## 2. Comprobar una build antes de subirla

- `/_edge/health` y `/health` de la API responden (`curl https://dressit-api-staging.anewportd.workers.dev/health`).
- En el simulador: iniciar sesión con Apple o con correo, importar una foto, abrir Premium (sin productos
  configurados, el paywall dice que todavía no está disponible) y eliminar una cuenta de prueba.
