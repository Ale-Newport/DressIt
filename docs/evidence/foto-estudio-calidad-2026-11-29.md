# Evidencia: calidad de la foto de estudio (2026-11-29, tarde)

Tras probar la 0.2.0 en el iPhone: la foto de estudio salía mucho más rápida, pero **bastante peor**. Aquí,
calidad no es resolución, sino **fidelidad**: el color exacto, las mezclas de color del hilo, los
estampados, los logotipos y el texto, la forma y el realismo de la prenda de la foto original.

Resumen:

- **Qué falló en la 0.2.0**: la vista previa exprés (576×720, 2 pasos, referencia de 0,2 MP y un prompt con
  solo el nombre) se aceptaba como foto final cuando pasaba las comprobaciones. Las comprobaciones no ven
  letras deformadas ni tonos cambiados. Así salían el texto ilegible, el punto aplanado, los tonos
  cambiados (el cárdigan, marrón anaranjado) y el ante convertido en cuero.
- **Ahora hay dos fotos**: la **vista previa** sigue llegando en segundos, etiquetada como tal. La **foto
  final** se hace siempre aparte, en alta calidad, y sustituye sola a la vista previa cuando pasa las
  comprobaciones.
- **Las dos son más rápidas que en la 0.2.0**, porque la GPU ya no cambia de modelo con penalización (ver el
  punto 3).

## 1. Tiempos de extremo a extremo (camino del iPhone)

Las mismas fotos que en [foto-estudio-5s-2026-11-29.md](foto-estudio-5s-2026-11-29.md), más una camiseta
con texto pequeño. Se suben una tras otra por la URL pública del túnel, como lo hace la app. Script:
`services/api/scripts/latency-e2e.ts`. Datos: [foto-estudio-calidad-2026-11-29-e2e.json](foto-estudio-calidad-2026-11-29-e2e.json).

| Etapa (desde que se pulsa) | 0.1 (antes) p50 / p95 | 0.2.0 p50 / p95 | **Ahora p50 / p95** |
|---|---|---|---|
| Vista previa de estudio en la app | — | 12,3 s / 13,0 s | **9,5 s / 10,5 s** |
| Foto final comprobada | 69,9 s / 167 s | 39,1 s / 112 s (era la vista previa) | **54,8 s / 74,8 s** |
| Prendas con foto final lista | 8/8 | 8/8 | 9/9 (1 con un segundo intento) |

Las fotos reales de esta medida, por fila (foto original | vista previa | foto final):
[generacion/calidad-e2e-2026-11-29.jpg](generacion/calidad-e2e-2026-11-29.jpg). La vista previa añadió un
estampado al cuello de la camiseta blanca lisa, oscureció el cárdigan y escribió mal «VACCINATED»; la
final los corrige. La gorra conserva su azul violáceo, la camiseta de la lista es sin mangas y azul marino,
y las zapatillas siguen siendo de ante con la firma dorada (en la lengüeta, que la foto no enseña, klein
pone un emblema dorado inventado).

Desglose de un intento de la foto final (campo `timings` de cada intento del trabajo; medianas):

| Paso | Tiempo |
|---|---|
| Descripción completa de la prenda (VLM, una vez, tras la vista previa) | 5,6 s |
| klein 832×1040, 3 pasos, foto 0,8 MP + primer plano 0,4 MP | 23,4 s |
| Comprobación de visión (CPU: recorte, color, textura, OCR) | 9,2 s |
| VLM: qué prenda muestra la foto (en paralelo con la comprobación) | 2,2 s |
| VLM: ¿es esta prenda? (largo, corte, detalles) | 3,9 s |

## 2. Banco de calidad: qué se probó y qué se eligió

Seis prendas difíciles: una gorra con logo bordado, un cárdigan de hilo jaspeado con cuello alto, una
sudadera con texto japonés e inglés, unas zapatillas de ante con firma dorada, una camiseta con una lista
manuscrita y un polo con logo. Todas con la misma semilla, comparadas con la foto original al 100 %.
Datos: [foto-estudio-calidad-2026-11-29-banco.json](foto-estudio-calidad-2026-11-29-banco.json).

| Variante | p50 | Resultado |
|---|---|---|
| 0.1: 832×1040, 4 pasos, referencia 0,5 MP, prompt con descripción | 22,7 s | Texto con fallos («COME COOKIS»); el cuello alto del cárdigan sale de pico |
| 0.2.0 publicada: 576×720, 2 pasos, 0,2 MP, solo el nombre | 5,0 s | Texto ilegible, tonos cambiados, ante liso |
| Referencia 0,8 MP y un prompt «copia» sin palabras de color | 25,1 s | Inventa desgaste: gorra desteñida, «C» naranja, zapatillas marmoladas |
| **Prompt fiel**, 0,8 MP | 24,5 s | Bien, pero simplifica el cuello del cárdigan y añade una mancha roja a la camiseta |
| Prompt fiel, 0,8 MP **+ primer plano de la prenda 0,4 MP**, 4 pasos | 30,8 s | El más fiel |
| **Lo mismo con 3 pasos (elegida para la foto final)** | **23,8 s** | Igual que con 4 pasos a simple vista; texto correcto |
| Lo mismo con 2 pasos | 16,9 s | El texto pequeño se deforma («CHECK ᴌECY», «SODNLE CIDUKE») |
| 3 pasos sin primer plano | 19,0 s | «VACCIATED»; cuello del cárdigan simplificado |
| 3 pasos a 704×880 | 20,5 s | Bien, algo menos de detalle |
| Vista previa: 0.2.0 + prompt fiel | 5,1 s | Igual que la 0.2.0 |
| **Vista previa: + referencia 0,4 MP (elegida)** | **6,3 s** | Forma y texto algo mejores; los tonos siguen sin ser exactos |

Lo que decide la fidelidad:

- **El prompt**: las palabras de color de la descripción («in a solid tan colour») hacen que klein pinte un
  color plano de catálogo sobre un hilo jaspeado. Quitar todos los colores tampoco funciona: la «C» roja de
  la gorra salía naranja, y si se mencionan «desteñido» o «lavado» klein los inventa. El prompt fiel conserva la descripción
  sin «solid/plain/uniform» y pide copiar los colores y sus mezclas, los logotipos, las letras, los
  estampados, las costuras y los botones **tal como se ven en la foto**, sin añadir desgaste, manchas ni
  texturas que la foto no muestra.
- **La referencia grande (0,8 MP)**: con 0,2-0,5 MP klein no lee las letras pequeñas.
- **El primer plano de la prenda** (su recorte a resolución completa) como segunda referencia: aporta el
  punto del cárdigan, el cuello, la firma de las zapatillas y el texto bien escrito.
- **3 pasos**: con 2, las letras pequeñas se deforman; con 4, no se gana nada visible y cuesta 7 s más.

Comparativas (de izquierda a derecha: foto original | 0.1 | 0.2.0 | vista previa nueva | foto final nueva):

- [generacion/calidad-antes-ahora-2026-11-29.jpg](generacion/calidad-antes-ahora-2026-11-29.jpg)
- [generacion/calidad-detalle-2026-11-29.jpg](generacion/calidad-detalle-2026-11-29.jpg): el texto y el
  punto al 100 % (foto original | 0.2.0 | foto final nueva).

## 3. El cuello de botella escondido: la memoria de la GPU

klein (~17 GB) y el VLM (~20 GB) comparten un proceso y la GPU. Sin límite de memoria fija, macOS sacaba de
la memoria de la GPU el modelo que llevaba un rato parado:

| Llamada | Sin límite | Con `mx.set_wired_limit` (40 GB) |
|---|---|---|
| VLM justo después de una foto de klein | 10,3 s | **2,1 s** |
| klein justo después del VLM (vista previa) | 9,5 s | **6,4 s** |
| VLM con el VLM ya activo | 2,0 s | 2,0 s |

Cada foto pasa 3-4 veces de un modelo a otro (nombre → vista previa → descripción → foto final →
comprobaciones), así que esto solo ahorra ~15 s por prenda. Se configura con `MLX_WIRED_GB` en el servidor MLX (0 = como
antes). Quedan libres ~24 GB para macOS, la API, la visión y Postgres.

## 4. Comprobaciones que fallaban con fotos buenas

Al copiar mejor la prenda, dos comprobaciones rechazaban fotos correctas, y cada rechazo cuesta otro
intento de ~35 s:

- **«Texto añadido» en el cárdigan**: la foto final reproduce la etiqueta cosida del bajo, y el VLM la
  contaba como letras nuevas. Ahora la pregunta `lettering` excluye las etiquetas pequeñas de talla,
  cuidado o marca. Antes hacían falta 3 intentos (186 s); ahora basta con 1 (55 s).
- **«El texto no se conserva» en la camiseta de la lista**: EasyOCR lee la letra manuscrita de la foto
  generada con confianza de 0,05-0,4, y el filtro de 0,35 la descartaba. Las palabras de la foto original
  siguen exigiendo confianza; en la foto generada se buscan entre todas las líneas leídas. Un texto
  deformado sigue sin coincidir (prueba en `services/vision/tests/test_catalog_check.py`).
- La foto final se amplía ×2 antes de comprobarla (como en la 0.2.0), para que el OCR lea las letras pequeñas.

## 5. Límites que quedan

- **No es < 5 s**: la vista previa tarda ~9,5 s en llegar; la foto final, ~55 s (75 s con un segundo intento). En este M2 Max klein no
  baja de ~6 s ni siquiera con 2 pasos (ver [foto-estudio-5s-2026-11-29.md](foto-estudio-5s-2026-11-29.md)).
- **La vista previa no es fiel en tonos ni en texto pequeño**: con 2 pasos no da para más. Por eso va
  etiquetada y nunca se queda como foto final.
- **Hilos jaspeados**: la foto final se acerca al tono, pero simplifica algo la mezcla de colores del
  cárdigan.
- **Texto pequeño**: puede salir alguna letra mal («KISS UUDER»). La comprobación de OCR acepta palabras
  con alguna letra distinta y pide que se encuentren al menos la mitad de las palabras.
- **Fotos con dominante de color** (la gorra fotografiada con luz azulada): klein copia el color de la
  foto, que puede no ser el real de la prenda.
- La medida es de un Mac con la GPU libre; con macOS indexando (`mediaanalysisd`) o un simulador
  arrancado, todo tarda más.
