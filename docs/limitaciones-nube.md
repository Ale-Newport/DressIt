# Limitaciones conocidas de DressIt en la nube (9 de diciembre de 2026)

Cada punto dice qué se ha medido y qué falta por comprobar.

## Calidad de la foto de estudio

- **Algo peor que el Mac**: nota global 5,10 frente a 5,44, y 3,62 frente a 5,05 en letras y logotipos
  (prueba ciega con ALTA, [evidence/cloud-benchmark-2026-12.md](evidence/cloud-benchmark-2026-12.md)).
  La causa es que Workers AI reduce las referencias por debajo de 512 px y fija 4 pasos.
- **Prendas con marca sin foto de estudio**: Workers AI rechaza las imágenes que reproducen un logotipo
  (unas 4 de cada 29 prendas de ALTA). La prenda se queda con el recorte de la foto del usuario y no se
  paga ningún intento más.
- **Sin foto de máxima calidad**: Qwen-Image-Edit necesita una GPU que Cloudflare no ofrece. En la nube la
  opción Premium «máxima calidad» no está disponible (`maxQuality` del servidor vale `null`) hasta que se
  autorice un proveedor de GPU ([costes-nube.md](costes-nube.md)).
- La solución es la misma para todo lo anterior: klein 4B con los ajustes del Mac en una GPU externa,
  pendiente de tu autorización.

## Tiempos

- La foto de estudio tarda 7,5 s de mediana y 14,3 s en el p95 (generación). Si hay que probar una
  segunda semilla, unos 15 s.
- **Arranque en frío**: tras 20 minutos sin uso, el contenedor de visión tarda en despertar mientras carga
  ~2 GB de modelos (calculado hasta 3 minutos; sin medir en Cloudflare). La API, tras 30 minutos, hasta un minuto.
- No se ha llegado a menos de 5 s por foto: la generación sola ya ronda los 3,5 s en Workers AI.

## Escala

- **Una sola instancia de la API**: la cola de trabajos va dentro del proceso. Para pasar de un contenedor
  habría que volver a una cola compartida (Redis o Cloudflare Queues).
- Una instancia de visión y otra del servidor de IA: con muchas fotos a la vez esperan turno
  (`CATALOG_PHOTO_CONCURRENCY=4`).

## Sin probar todavía (necesitan cuentas o gasto que no se han autorizado)

- El despliegue en Cloudflare. El Worker compila y sus pruebas pasan, pero el contenedor no se ha construido
  porque el Docker de este Mac no tiene `buildx`. Se construirá en GitHub Actions.
- Supabase real: la migración se probó en un Postgres local configurado como Supabase. La importación de
  hashes argon2id en Supabase Auth está documentada por Supabase, pero no se ha probado.
- R2 real: la copia de imágenes no se ha ejecutado contra un bucket.
- RevenueCat, PostHog y Sentry: la integración tiene pruebas unitarias, pero sin claves no se ha visto un
  evento real.
- Sign in with Apple, el paywall y el restablecimiento de contraseña en un dispositivo.
