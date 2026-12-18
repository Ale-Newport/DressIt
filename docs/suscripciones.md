# DressIt Free y DressIt Premium

El plan lo decide el servidor y la app solo lo muestra. Cambiar algo en la app no desbloquea nada: cada
función Premium se comprueba en la API, que responde 402 o 429.

## Qué incluye cada plan

| | Free | Premium |
| --- | --- | --- |
| Armario, organización, outfits básicos, calendario, tiempo | Sí | Sí |
| Fotos de estudio con IA al mes | 30 (`FREE_STUDIO_PHOTOS_PER_MONTH`) | 600 (`PREMIUM_STUDIO_PHOTOS_PER_MONTH`) |
| Probador virtual (pruebas al mes) | No (0) | 150 (`PREMIUM_TRYONS_PER_MONTH`) |
| Foto de máxima calidad | No | Sí, donde el servidor la ofrece (hoy no en la nube) |
| Planificar la semana (calendario inteligente completo) | No | Sí |
| Maletas de viaje | No | Sí |
| Estilista conversacional | No | Sí |

Los límites son variables de entorno: se cambian sin publicar la app. Al pasar a Free nada se borra: solo
se cierran las funciones de Premium. Una búsqueda de la foto oficial no cuenta como foto de estudio, y una
foto que falla tampoco.

**Precios**: no hay ninguno en el código. Los define App Store Connect y la app muestra los que devuelve
StoreKit a través de RevenueCat. Sin productos configurados no se ofrece ninguna compra.

## Cómo llega el plan al servidor

1. La app inicia sesión en RevenueCat con el id de la cuenta de DressIt (`app_user_id`; no cambió al pasar de Supabase a Neon).
2. Al comprar, renovar, cancelar, reembolsar o caducar, RevenueCat llama a `POST /v1/webhooks/revenuecat`
   con la cabecera Authorization configurada (`REVENUECAT_WEBHOOK_AUTH`, comparada en tiempo constante).
3. Cada evento se aplica una sola vez (`billing_events`) y solo cuentan los de suscripción (compra,
   renovación, cancelación, caducidad, reembolso, transferencia…): un evento de experimento, factura o
   moneda virtual no cambia nada. Si está `REVENUECAT_SECRET_KEY` (recomendado), el servidor consulta a
   RevenueCat el estado del cliente, como aconseja su documentación; si no, lo deduce del evento y solo da
   Premium si el evento nombra el entitlement `premium`. Una transferencia (restaurar en otra cuenta) quita
   Premium a la cuenta de origen; sin la clave, la de destino lo recibe con el siguiente evento.
4. `apply_subscription()` (SECURITY DEFINER) guarda el estado en `subscriptions` y `users.plan`. La API
   no tiene permiso para escribir en esas tablas de ninguna otra forma.
5. `GET /v1/me/plan` devuelve el plan, el uso del mes y qué funciones están abiertas.

- Una renovación que llega tarde no quita Premium en el momento en que vence el periodo: hay 6 horas de
  margen.
- Las compras de sandbox (TestFlight, revisión de App Store) se aceptan y se guardan marcadas como
  `SANDBOX`. Se pueden rechazar con `REVENUECAT_ACCEPT_SANDBOX=false`.
- `BILLING_ENFORCED=true` en producción. En staging (TestFlight) está en `false` desde el 18-12-2026 para que los
  testers usen las funciones Premium mientras no haya RevenueCat: tampoco hay cupos por usuario, solo los topes de
  gasto ([costes-nube.md §4](costes-nube.md)). En un servidor de desarrollo todo está abierto.

## Respuestas de la API

- `402 premium_required` con `details.feature`: la app abre el paywall de esa función.
- `429 quota_exceeded` con `details.feature` y `details.limit`: se ha gastado lo del mes.

## Configurar (requiere tu cuenta)

App Store Connect: grupo de suscripción y productos (mensual o anual, prueba gratuita si la quieres).
RevenueCat: entitlement `premium` con esos productos, offering por defecto, webhook a la API y la clave
pública de iOS en `EXPO_PUBLIC_REVENUECAT_IOS_KEY`. Pasos completos en [cloud.md](cloud.md).
