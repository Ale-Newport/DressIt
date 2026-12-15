# @dressit/mobile

App iOS/Android de DressIt (Expo SDK 58 + Expo Router).

Documentación completa (arquitectura, cómo ejecutar en simulador y dispositivo, tests, E2E, extensión de compartir y limitaciones): [docs/mobile.md](../../docs/mobile.md).

## Servicios y variables de entorno

Copia [`.env.example`](.env.example) a `.env.local` (ignorado por git). Cada servicio se apaga solo si falta su clave:

- **API**: `EXPO_PUBLIC_API_URL`; vacío = API local (simulador `localhost:3000`, dispositivo la IP del Mac). TestFlight usa el Worker de staging en Cloudflare.
- **Cuentas** en la API de DressIt (`/v1/auth/*`): email/contraseña, Sign in with Apple (`/v1/auth/apple`, con nonce) y recuperación de contraseña con un código de 6 cifras por correo (pantalla `src/app/(auth)/reset.tsx`). Los tokens (acceso + refresco rotatorio) se guardan en el Keychain (`src/api/tokens.ts`). Las builds de TestFlight apuntan por defecto a `https://dressit-api-staging.anewportd.workers.dev`.
- **RevenueCat** (`EXPO_PUBLIC_REVENUECAT_IOS_KEY`): solo vende y restaura; quién es Premium lo dice el servidor (`GET /v1/me/plan`). Sin clave u oferta, «Premium estará disponible pronto».
- **PostHog** (`EXPO_PUBLIC_POSTHOG_KEY`, UE): nada se envía sin el consentimiento `analytics`; solo los eventos de `src/lib/analytics.ts`.
- **Sentry** (`EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_APP_ENV`): sin PII ni capturas; todo pasa por `src/lib/scrub.ts`.

Símbolos de Sentry (dSYM y source maps): exporta `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` y `SENTRY_PROJECT` antes de `expo prebuild` / `scripts/testflight.sh`, o pon `auth.token` en `ios/sentry.properties` (ignorado por git). Sin token, la subida queda desactivada y el build no falla.
