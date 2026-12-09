# @dressit/mobile

App iOS/Android de DressIt (Expo SDK 58 + Expo Router).

Documentación completa (arquitectura, cómo ejecutar en simulador y dispositivo, tests, E2E, extensión de compartir y limitaciones): [docs/mobile.md](../../docs/mobile.md).

## Servicios y variables de entorno

Copia [`.env.example`](.env.example) a `.env.local` (ignorado por git). Cada servicio se apaga solo si falta su clave:

- **API**: `EXPO_PUBLIC_API_URL`; vacío = API local (simulador `localhost:3000`, dispositivo la IP del Mac). TestFlight usa el Worker de Cloudflare.
- **Supabase Auth** (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`): email/contraseña, Sign in with Apple y recuperación de contraseña (`dressit://auth/reset`). La sesión se guarda en el Keychain en trozos (`src/api/secureStorage.ts`). Sin claves, el flujo antiguo `/v1/auth/*`.
- **RevenueCat** (`EXPO_PUBLIC_REVENUECAT_IOS_KEY`): solo vende y restaura; quién es Premium lo dice el servidor (`GET /v1/me/plan`). Sin clave u oferta, «Premium estará disponible pronto».
- **PostHog** (`EXPO_PUBLIC_POSTHOG_KEY`, UE): nada se envía sin el consentimiento `analytics`; solo los eventos de `src/lib/analytics.ts`.
- **Sentry** (`EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_APP_ENV`): sin PII ni capturas; todo pasa por `src/lib/scrub.ts`.

Símbolos de Sentry (dSYM y source maps): exporta `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` y `SENTRY_PROJECT` antes de `expo prebuild` / `scripts/testflight.sh`, o pon `auth.token` en `ios/sentry.properties` (ignorado por git). Sin token, la subida queda desactivada y el build no falla.
