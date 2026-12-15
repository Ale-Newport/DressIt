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
- **Medido en staging** (9 de diciembre de 2026, una foto de una chaqueta de punto, contenedores despiertos):
  reconocer la prenda, 27–46 s, y con ella aparece la vista previa exprés; la foto final se ve como vista
  previa a los ~72 s y queda comprobada a los ~95 s (la comprobación de fidelidad, ~23 s en la CPU de la nube,
  ya no se espera para verla). La generación sola, 7–13 s en Workers AI.
- **El servicio de visión atiende una petición cada vez.** Con dos a la vez la memoria llegó a 11,0 GiB de 12 y
  el análisis tardó ~100 s en vez de 7. Bajar más los tiempos pide más CPU (o GPU) para visión y para la API
  (la API tiene media vCPU y pasa ~24 s de cada importación en trabajo propio, probablemente procesando imágenes).
- **Arranque en frío**: tras 20 minutos sin uso, el contenedor de visión tarda unos **70 s** en tener sus
  modelos en memoria (medido en staging; pico de 5 GiB de sus 12). Las peticiones esperan a que termine. La
  API despierta en unos 7 s. La primera importación tras un rato sin uso tarda por tanto un minuto más.
- No se ha llegado a menos de 5 s por foto: la generación sola ya ronda los 3,5 s en Workers AI.

## Escala

- **Una sola instancia de la API**: la cola de trabajos va dentro del proceso. Para pasar de un contenedor
  habría que volver a una cola compartida (Redis o Cloudflare Queues).
- Una instancia de visión y otra del servidor de IA: con muchas fotos a la vez esperan turno
  (`CATALOG_PHOTO_CONCURRENCY=4`).

## Sin probar todavía (necesitan cuentas o gasto que no se han autorizado)

- Producción en Cloudflare. **Staging sí está desplegado y probado** (9 de diciembre de 2026): Worker, los tres
  contenedores, Supabase (Frankfurt; hoy la base está en Neon, también en Fráncfort, [neon.md](neon.md)) y R2
  (UE), con una prueba de humo de 18 comprobaciones que pasa en frío y
  en caliente (cuenta, sesión, permisos de la Data API, subida a R2, reconocimiento, foto de estudio con
  Workers AI, enlaces firmados y borrado de la cuenta). El despliegue desde GitHub Actions no se ha ejecutado.
- La migración de los datos del Mac a Neon y la copia de las imágenes existentes a R2 están documentadas en
  [neon.md](neon.md), con sus resultados.
- RevenueCat, PostHog y Sentry: la integración tiene pruebas unitarias, pero sin claves no se ha visto un
  evento real.
- Sign in with Apple, el paywall y el restablecimiento de contraseña en un dispositivo.
- El correo con el código para restablecer la contraseña: Cloudflare Email Service no está configurado
  (necesita un dominio de envío), así que la API responde 503 y la app pide al usuario que escriba a soporte.
