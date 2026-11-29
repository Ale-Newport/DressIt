# Evidencia: foto de estudio en segundos (2026-11-29)

Encargo: de la foto de una prenda a su foto de estudio en **menos de 5 s**, sin perder fidelidad
(colores, estampados, logotipos, forma), medido de verdad (p50/p95) y desde el camino del iPhone.

> **Corrección (29/11, tarde)**: en esta versión, la foto exprés podía quedarse como foto final y la
> calidad cayó (texto ilegible, tonos cambiados). Ahora la vista previa nunca es la final: la final se hace
> aparte, en alta calidad. Tiempos y comparativas nuevas en
> [foto-estudio-calidad-2026-11-29.md](foto-estudio-calidad-2026-11-29.md).

Resumen honesto:

- **No se llega a 5 s para la foto de estudio** en este Mac (M2 Max). La foto de estudio aparece en la app
  a los **12,3 s (p50) / 13,0 s (p95)**, frente a **69,9 s / 167 s** antes. La foto final comprobada, a los
  **39 s (p50) / 112 s (p95)**, frente a 70 s / 167 s.
- **En el primer segundo** la app ya muestra la prenda: en el iPhone se recorta con Vision (iOS 17+,
  sin red) mientras sube la foto. Es una vista previa local, etiquetada como tal.
- **El cuello de botella es la GPU**: FLUX.2 klein necesita ~2 s por paso de difusión a 576×720 en un
  M2 Max con la GPU libre (≈5 s la imagen con 2 pasos), y la GPU la comparten klein, el VLM y, hasta hoy,
  el servicio de visión; además macOS la usa a ratos (`mediaanalysisd`, Spotlight). Con competencia, la
  misma imagen tarda 8-10 s.

## 1. Tiempos de extremo a extremo (camino del iPhone)

8 fotos de una prenda (polo, camiseta, sudadera, vaqueros, zapatillas, bolso, cárdigan, gorra), una
tras otra, por la URL pública del túnel de Cloudflare, como sube la app (2048 px, JPEG 82), con la
cuenta de pruebas `latency-bench@example.test`. Script: `services/api/scripts/latency-e2e.ts`.

| Etapa (desde que se pulsa) | Antes p50 | Antes p95 | **Ahora p50** | **Ahora p95** |
|---|---|---|---|---|
| Subida de la foto | 0,27 s | 0,53 s | 0,29 s | 0,49 s |
| Prenda reconocida | 10,2 s | 51,7 s | 12,4 s | 13,0 s |
| **Primera foto de estudio en la app** | 69,9 s | 167,2 s | **12,3 s** | **13,0 s** |
| Foto final comprobada | 69,9 s | 167,2 s | 39,1 s | 112,2 s |
| Prendas con foto «lista» | 8/8 | | 8/8 | |

Datos: [foto-estudio-5s-2026-11-29-antes.json](foto-estudio-5s-2026-11-29-antes.json),
[foto-estudio-5s-2026-11-29-despues.json](foto-estudio-5s-2026-11-29-despues.json).

Desglose de la foto exprés en el servidor (campo `generation.preview` del trabajo):

| Paso | Con visión en la GPU | Con visión en la CPU (actual) |
|---|---|---|
| Nombre rápido de la prenda (VLM, 512 px) | 7,7 s | 1,7 s |
| klein 576×720, 2 pasos | 9,4 s | 8,7 s (5,0 s con la GPU libre) |
| Total hasta guardarla | 17,6 s | 11,0 s |

El servicio de visión (SAM, FashionSigLIP, rembg) pasa a la CPU (`VISION_DEVICE=cpu` en el servicio
de `launchd`): trabaja a la vez que klein sin quitarle GPU. El análisis de una foto tarda 3-6 s en CPU,
en paralelo con la foto exprés, así que no alarga el camino.

## 2. Barrido de resoluciones y pasos (calidad frente a tiempo)

12 fotos (camiseta gráfica, vaqueros, zapatillas, cartera estampada, sudadera con texto, cazadora
vaquera, gorra con logo, cárdigan, botines, falda…), mismo prompt de estudio y misma semilla, servidor
MLX en producción. Script: `services/api/scripts/speed-bench.ts`. Datos:
[foto-estudio-5s-2026-11-29-barrido.json](foto-estudio-5s-2026-11-29-barrido.json).

| Configuración | p50 | p95 |
|---|---|---|
| 832×1040, referencia 0,5 MP, 4 pasos (anterior) | 22,6 s | 29,5 s |
| 512×640, 0,25 MP, 3 pasos | 8,5 s | 11,3 s |
| 512×640, 0,25 MP, 2 pasos | 5,5 s | 8,1 s |
| **576×720, 0,2 MP, 2 pasos (elegida)** | **5,5 s** | **7,4 s** |
| 512×640, 0,15 MP, 2 pasos | 4,6 s | 6,5 s |
| 448×560, 0,15 MP, 2 pasos | 3,9 s | 7,4 s |

Con 2 pasos el aspecto es el mismo que con 4 en estas prendas (texto japonés de la sudadera, lista de la
camiseta, hojas de la cartera, logo de la gorra, ochos del cárdigan); a 448×560 el texto pequeño empieza a
deformarse. Comparativa: [generacion/estudio-2-pasos-2026-11-29.jpg](generacion/estudio-2-pasos-2026-11-29.jpg).

Otras pruebas:

- **Prompt sin rellenar a 512 tokens** (el codificador de texto rellena siempre hasta 512 y el
  transformador los procesa en cada paso): mismo aspecto, ~0,4 s menos por imagen. Activado (`pad_text:
  false`).
- **Prompt genérico, sin nombrar la prenda** (para empezar antes de reconocerla): **no sirve**. klein
  compone un conjunto entero alrededor (vaqueros con camisa vaquera, sombrero y zapatillas):
  [generacion/prompt-generico-falla-2026-11-29.jpg](generacion/prompt-generico-falla-2026-11-29.jpg). Por eso
  el VLM nombra antes la prenda con una pregunta corta (~1 s).
- **Caché de las referencias** (`use_kv_cache` de mflux): solo existe para FLUX.2 klein 9B-KV, no para el 4B.
- **Compilar el denoiser**: mflux no lo compila en M1/M2 a propósito.
- **Hilos de la visión en CPU** (4 en vez de todos): sin efecto medible con el ruido de fondo de macOS.

## 3. Qué se cambió

- `services/imagegen/mlx/server.py`: `/v1/edit` acepta `pad_text`; `/v1/identify` con `photo: true` nombra
  la prenda principal de la foto del usuario (inglés y español); `/v1/garments` con `fast: true`, una
  detección corta (descripción de una frase y los atributos que usan las comprobaciones).
- `services/api/src/modules/catalog-photo/service.ts`: `expressStudio` (nombre rápido → klein → fondo
  transparente → ampliada ×2), guardada como `preview` del trabajo; el trabajo la comprueba como primer
  intento y solo genera otra si falla; la foto que pasa se aplica sola a la prenda (la del usuario se
  conserva). Las demás fotos de estudio usan también 576×720, 2 pasos, 0,2 MP (`MLX_STUDIO_*`).
- `services/api/src/modules/imports/photo-pipeline.ts`: en importaciones de una prenda por foto, la foto
  exprés y el análisis de visión van en paralelo.
- Al arrancar, la API cierra o reanuda los trabajos que un reinicio dejó a medias (había 74 «generando»
  desde el 25/11 que nunca iban a terminar).
- App: importación rápida (las fotos van directas al armario, sin pantallas de subida ni revisión), recorte
  en el iPhone al instante, etiqueta «Vista previa» hasta que la foto se comprueba.

## 4. Ejemplos reales

[generacion/expres-foto-vista-previa-final-2026-11-29.jpg](generacion/expres-foto-vista-previa-final-2026-11-29.jpg):
por fila, la foto original | la vista previa exprés (a los ~12 s) | la foto final comprobada.

- Polo, zapatillas, bolso rojo: fieles en forma, color y logotipos.
- Cárdigan: la vista previa sale algo más oscura; la final, más cerca del tono real.
- Sudadera: la vista previa pierde la palabra «VACCINATED» y la final la escribe mal («VACCINIHED»): el
  texto pequeño sigue siendo el punto débil de klein 4B.
- Vaqueros: la vista previa es fiel (rectos); los reintentos acabaron en unos vaqueros más anchos y
  cortos. Las comprobaciones automáticas no siempre eligen la mejor imagen.

## 5. Qué haría falta para bajar de 5 s

- **Otra GPU**: con una GPU de centro de datos (A100/H100) klein 4B hace 2 pasos a 576×720 en menos de
  1 s; en este M2 Max no baja de ~5 s.
- **Nombre desde el iPhone**: Apple Intelligence (iOS 27) puede nombrar la prenda en el teléfono mientras
  sube la foto y ahorrar ~1,5 s del servidor; no está hecho.
- **448×560**: ~1,5 s menos, a costa del texto pequeño.
