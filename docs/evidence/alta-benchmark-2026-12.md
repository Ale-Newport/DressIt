# Evidencia: DressIt frente a ALTA en 29 prendas (diciembre de 2026)

Encargo: igualar o superar la foto de catálogo de ALTA en las 29 prendas del PDF del dueño
(`Prendas_Antes_y_Despues_29.pdf`), con todo local y gratis, sin simuladores iOS, y con un objetivo de
menos de 5 s p95 por imagen final.

Los datos de trabajo (fotos del dueño, resultados de ALTA, salidas de cada variante, pares ciegos, veredictos)
están en `bench-data/` en el Mac, **fuera de git** a propósito: son fotos personales y resultados de un
tercero. Aquí quedan los scripts, las métricas y las conclusiones; las imágenes se regeneran con los scripts.

## Resumen

| Objetivo | Resultado | ¿Cumplido? |
|---|---|---|
| Igualar o superar la calidad de ALTA en las 29 prendas | 3 jueces ciegos por caso, al mismo tamaño: DressIt 5,26 y ALTA 5,18 de nota global; casos 17 a 12; diferencia +0,09 con un intervalo del 95 % de −0,64 a +0,77 | **Igualada, no superada de forma demostrable** |
| Mejorar sobre el punto de partida | +0,07 de nota global, casos 15-13; color +0,49 y estampado +0,64; fotos listas sin preguntar al usuario: 20 → 27 de 29 | Sí, en color, estampado y reintentos |
| ≤ 5 s p95 por imagen final | Foto final de principio a fin: 70 s de mediana y 184 s de p95 con el Mac cargado; solo la generación, 25-35 s. Por debajo de 5 s nada se acerca a ALTA: 512×640 en 2 pasos (4,8 / 5,4 s solo la generación) queda −1,00 por caso por debajo de ALTA, y el LoRA Sprint en 1 paso (4,1 / 4,5 s), −2,10 | **No** (§9) |
| Todo gratis, local y con licencia comercial | Sí: klein 4B y Qwen3.5 (Apache 2.0) en el Mac; sin APIs de pago ni cuotas | Sí |
| Sin simuladores iOS | Ninguno abierto. La app solo cambia por el modo de máxima calidad (§11), y se compiló para TestFlight sin simulador | Sí |

**Qué cambia en producción**: solo se repite la foto por fallos graves; el OCR solo se compara cuando puede
pedir otro intento; el VLM nombra los tonos sin «taupe» ni «greige»; la segunda mirada del VLM y el recorte de Apple
Vision quedan como opciones apagadas. Todo lo demás que se probó (balance de blancos previo, pegar el texto
real, caché KV, decodificador pequeño, resoluciones bajas, otros prompts, destilación a 1-2 pasos con el LoRA Sana-Sprint) se midió y se
descartó: o no mejoraba o perdía calidad.

**La única opción local que mejora la calidad** es Qwen-Image-Edit-2511 (Apache 2.0): frente a ALTA, +0,83 por
caso (de −0,10 a +1,72; casos 17-12), y frente a la foto de klein de producción, +0,86 (de +0,15 a +1,60; casos
18-11). Pero tarda 170 s de mediana y 239 s de p95 por imagen, solo la generación, y no cabe en memoria junto
a producción. Por decisión del dueño es un **modo opcional de máxima calidad** (§6): la API reparte la GPU entre
los dos servidores, y la foto final llega en unos 5 minutos de principio a fin (4,3-6,5 min en las tres últimas
pruebas). Mientras Qwen dibuja, las demás fotos esperan a que acabe la foto en marcha: hasta unos 4-5
minutos.

**Lo que sigue sin resolver** (§10): texto y logotipos deformados (como en ALTA), forma y detalles algo por
debajo de ALTA por errores de descripción del VLM, la prenda equivocada en fotos con varias prendas en modo
de una prenda, la mejor opción de calidad (Qwen-Image-Edit) solo como modo opcional, porque tarda minutos, y el tiempo: en este Mac, cada paso de difusión a la resolución que iguala a ALTA ya cuesta 5 s
o más.

## 1. Auditoría

**Hardware**: MacBook Pro M2 Max (12 núcleos de CPU, 38 de GPU), 64 GB de memoria unificada, macOS 27.2.
Durante las pruebas el Mac tenía otras cargas que no eran nuestras, vistas con `top` y `ps` pero no guardadas (Spotlight indexando, Unity y tests .NET de
otro proyecto, sincronización de iCloud, 7-14 GB de swap): los tiempos absolutos de esta sesión son peores que
los del 29/11 con la máquina libre, y se comparan siempre variantes medidas en las mismas condiciones.

**Proceso de partida** (0.2.0 + correcciones del 29/11): nombre rápido con el VLM (Qwen3.5-35B-A3B, 4 bits,
mlx-vlm) → vista previa exprés con FLUX.2 klein 4B (576×720, 2 pasos) → descripción completa con el VLM → foto
final con klein 4B (832×1040, 3 pasos, la foto a 0,8 MP + un primer plano de la prenda a 0,4 MP) → comprobación
del servicio de visión (recorte con BiRefNet-lite en CPU, color, clasificadores, OCR, detector de prendas añadidas)
→ el VLM nombra lo que muestra la foto y la compara con la prenda → hasta 3 intentos con correcciones.

**Modelos en el disco y licencias** (comprobadas en las fuentes; detalle en el informe de licencias del flujo
de análisis):

| Modelo | Licencia | Uso comercial |
|---|---|---|
| FLUX.2 klein 4B (y Base 4B, VAE, Small Decoder) | Apache 2.0 | Sí |
| FLUX.2 klein 9B / 9B-KV / Base 9B | FLUX Non-Commercial | **No**: descartado |
| Qwen-Image-Edit 2509/2511, LoRA Lightning (lightx2v) | Apache 2.0 | Sí |
| Qwen3.5-35B-A3B / 9B / 4B, Qwen2.5-VL-7B, Gemma 4 | Apache 2.0 | Sí |
| BiRefNet | MIT (datos de entrenamiento DIS5K: solo investigación) | Dudoso: ver §12 |
| Apple Vision (VNGenerateForegroundInstanceMaskRequest) | API del sistema | Sí, sin pesos de terceros |
| FLUX.1 Kontext dev, OmniGen2 (por su Qwen2.5-VL-3B) | No comerciales | **No** |
| radames/FLUX.2-klein-Sana-Sprint (LoRA de 1-2 pasos) | Apache 2.0 | Sí |

## 2. Qué hace ALTA (análisis de los 29 casos)

Análisis caso a caso por un panel de agentes (detalle en `bench-data/alta29/analysis-synthesis.json`):

- **Formato**: recorte transparente encajado sin margen en un cuadrado; el gris `#565656` del PDF es la tarjeta
  de la app, no parte de la imagen. Los resultados del PDF tienen solo **337×337 px**.
- **Presentación**: maniquí invisible de frente para camisetas, camisas, sudaderas y chaquetas (con plantillas
  compartidas: las camisetas distintas solapan un 94-97 %); vista plana de frente para pantalones; zapatillas
  siempre en par, en tres cuartos, puntera a la izquierda.
- **Color**: neutraliza la luz cálida de casa y aclara mucho (de mediana +15 L\*, hasta +50 en prendas blancas).
- **Fallos**: texto y logotipos deformados en al menos 15 de 29 (ZARA → «ZAPA», «Calxin Klein»); detalles
  inventados por la categoría (cordones y etiqueta del cuello en 04, franja en el bajo en 01, tacos de fútbol en 08,
  corchetes y capucha desmontable en 25); rasgos propios perdidos (las hebillas laterales del chino 11); color
  equivocado en algunos (vaqueros 13 aclarados, camisa 20 de marino a celeste); recortes con restos (arcos de
  la percha en 14, 16, 17, 22).
- Según lo publicado, ALTA busca primero la foto oficial del producto y solo si no la encuentra genera; en
  estas 29 solo la 10 (Jordan 1) parece una foto oficial o casi.

## 3. Método de evaluación

- **Jueces ciegos**: para cada caso, dos o tres agentes independientes (se indica en cada comparación) ven la foto original y dos imágenes A/B al
  mismo tamaño y sobre el mismo gris (orden aleatorio, clave guardada aparte). Puntúan de 0 a 10 color, texto y
  logotipos, forma, detalles, textura, estampado, realismo y presentación, una nota global, inventos y pérdidas,
  y eligen ganador. Frente a ALTA, a 337 px (su tamaño); entre variantes nuestras, a 640 px. Scripts:
  `services/imagegen/bench/alta.py` (pares), `judged.py` (decodificación).
- **Métricas automáticas** (`metrics.py`): ΔE2000 del color medio frente al de ALTA, distancia de paleta e IoU
  de la silueta. Ojo: el ΔE frente a ALTA no coincide con lo que prefieren los jueces (ver A3 en §5).
- **Misma postproducción**: cada variante se recorta con el mismo recorte y la misma corrección de color que la
  app (`recut.py` llama a la comprobación de estudio del servicio de visión). Una comparación con recortes
  distintos dio 41 a 11 por un halo blanco, y 24 a 21 al repetirla con el mismo recorte: sin esto, los jueces
  premian el recorte y no la generación.

## 4. Punto de partida frente a ALTA

Proceso de partida (`baseline`: la 0.2.0 con las correcciones del 29/11, ejecutada de principio a fin por la
API sobre las 29 fotos), 2 jueces por caso, a 337 px:

| | Global | Color | Texto y logos | Forma | Detalles | Textura | Estampado | Realismo | Presentación | Inventos/imagen |
|---|---|---|---|---|---|---|---|---|---|---|
| ALTA | **5,22** | 6,27 | 3,89 | 6,59 | 5,89 | 6,16 | 5,45 | 6,47 | 6,53 | 2,48 |
| DressIt (partida) | 5,02 | 6,04 | 3,90 | 5,96 | 5,56 | 6,34 | 6,09 | **7,34** | **7,76** | 2,45 |

ALTA ganó 31 juicios y DressIt 27 (casos: ALTA 13, DressIt 11, empate 5). Ganábamos en realismo,
presentación, estampado y textura; perdíamos en forma, detalles y color. En texto y logotipos los dos están
igual de mal (3,9 sobre 10). Las causas, caso a caso:

- **Descripciones del VLM equivocadas** que klein obedece: ante en lugar de piel sintética (01), la capucha
  no vista (04), «taupe» que klein dibuja gris (15, 17, 24).
- **Colores oscuros agrisados** y prendas oscuras aclaradas.
- **Zapatos**: el dueño se quejaba de pares solapados; ya se corrigió el 29/11 (par separado, punteras
  hacia la cámara). Frente a la pose de ALTA (tres cuartos), nuestra pose gana 12 a 2 juicios (§5, A5).
- **Reintentos**: 9 de 29 acababan preguntando al usuario tras 3 intentos (con la versión final, que solo repite por fallos graves, 2; §6).

## 5. Experimentos

Todas las variantes se generaron con la misma semilla (1234), sobre las 29 fotos salvo donde se indica el número de casos, y se recortaron igual que en la app
(`recut.py`). Los tiempos son de la generación sola, medidos por el servidor MLX (`x-generation-seconds`, `bench-variants.ts`), con el Mac
cargado por otros procesos; cada comparación se hizo en las mismas condiciones.

### A. Procesamiento clásico

| # | Experimento | Medida | Resultado | Decisión |
|---|---|---|---|---|
| A1 | Balance de blancos de la foto antes de generar (`wb.py`: gris del fondo y recorte) | ciego frente a la misma variante sin él, 29 casos | 4,73 frente a 4,56, casos 10-9-10: empate | No adoptado |
| A2 | Pegar el texto y los logotipos de la foto real sobre la generada (`transfer.py`: alineado y mezcla) | inspección de 6 casos con texto | el texto de una foto de casa tiene menos resolución: queda borroso y deja manchas | Descartado |
| A3 | Corrección de color tras generar (la que ya hace la comprobación) | ΔE2000 frente a ALTA | se mantiene; el ΔE frente a ALTA no predice lo que prefieren los jueces (ALTA aclara +15 L\*) | Se mantiene |
| A4 | Recorte con Apple Vision en el Neural Engine (`apple_mask.py`) en lugar de BiRefNet en la CPU | 29 recortes frente a BiRefNet; ciego de la versión que lo usaba | 0,7 s frente a 4-7 s, pero bordes en escalera y partes blancas perdidas (puntera de unas Jordan, raya de unas Vans); los jueces bajaron realismo (6,62 frente a 7,26) y presentación (6,90 frente a 7,67) | **Opcional, apagado** (`VISION_STUDIO_MATTE_APPLE`) |
| A5 | Pose de los zapatos como ALTA (tres cuartos) | ciego, 5 pares | la nuestra gana 12-2 | Se mantiene la nuestra |

### B. Modelos generativos locales

| # | Experimento | Tiempo p50 / p95 | Calidad (ciego) | Decisión |
|---|---|---|---|---|
| B1 | klein 4B, 832×1040, 3 pasos, foto a 0,8 MP + primer plano a 0,4 MP (`q-current`, la de producción) | 35,3 / 45,6 s | referencia | **Se mantiene** |
| B2 | Igual con una sola referencia de 0,6 MP recortada al 8 % y un prompt que pide luz de estudio neutra, para aclarar como ALTA (`q-light-crop`) | 19,3 / 25,5 s | 5,08 frente a 5,11 de B1; B1 gana 14 casos a 7, sobre todo en texto (3,67 frente a 3,06) | No adoptado: pierde letras |
| B3 | Un intento frente a la mejor de hasta 3 (proceso completo) | foto final de principio a fin: p95 de 146,8 a 63,6 s; la mediana, de 58,6 a 54,3 s | 5,12 frente a 5,12 | **Adoptado**: solo se reintenta por fallos graves |
| B4 | Rápidas: 640×800 2 pasos / 512×640 2 pasos / 448×560 2 pasos / 448×560 1 paso sin descripción | 8,5 / 4,8 / 4,8 / 2,4 s (p95 8,8 / 5,4 / 5,3 / 2,5 s) | 512×640: 4,40 frente a 5,40 de ALTA; ALTA gana 19 casos a 7 (texto 2,70, forma 5,48) | Descartadas como foto final |
| B5 | Nombres de color sin «taupe», «greige» ni «khaki» en el VLM (`garments.py`) | igual | color 6,40 frente a 6,03 en el ciego de la versión que lo usa | **Adoptado** |
| B6 | Describir la prenda sobre un recorte en vez de la foto entera | igual | cambia 9 nombres, sin mejora clara (09 pasa de «Special Edition» a «Samba», ninguno es «Spezial») | No adoptado |
| B6b | Prompt del VLM sin «mauve» y con una pista para distinguir piel lisa de ante (`desc-hue2`, solo las descripciones) | igual | 01 sigue siendo «ante»; 15 pasa a «morado apagado» y 24 a «gris parduzco»: peor | Descartado sin generar |
| B7 | LoRA Sana-Sprint de klein (radames/FLUX.2-klein-Sana-Sprint, destilación a 1-2 pasos, Apache 2.0), con una referencia recortada como B2 | 512×640 1 paso 2,9 / 3,0 s · 640×800 1 paso 4,1 / 4,5 s · 640×800 2 pasos 8,0 / 8,9 s · 832×1040 2 pasos 16,0 / 16,9 s | 640×800 1 paso frente a ALTA (337 px, 2 jueces): 3,53 frente a 5,63, ALTA gana 23 casos a 5, −2,10 por caso (de −2,82 a −1,37): peor que B4. 832×1040 2 pasos frente a B1 (640 px): 4,36 frente a 5,21, B1 gana 18 a 7, −0,84 (de −1,41 a −0,31); texto 2,62 frente a 3,98. Con 1 paso las letras salen dobles («RATIO 17:1»), la insignia CK y las tiras de las Samba se emborronan | Descartado |
| B8 | Qwen-Image-Edit-2511 (Q4_K_M + LoRA Lightning de 4 pasos, ComfyUI) | 169,5 / 239,3 s (29 casos; 4 pasos de unos 39 s cada uno; el servidor MLX parado para que quepa en memoria) | Frente a ALTA (337 px, 3 jueces): 5,75 frente a 4,92, casos 17-12, +0,83 por caso (de −0,10 a +1,72). Frente a B1 (640 px, 3 jueces): 5,66 frente a 4,80, casos 18-11, +0,86 (de +0,15 a +1,60): mejor en color, forma, detalles y presentación, peor en textura. Detalle en §6 | **La mejor calidad medida, no por defecto**: unas 34-48 veces el objetivo de 5 s y unos 22 GB más de memoria. Desde el 8/12, modo opcional de máxima calidad (§6) |

Descartados sin probar por licencia: FLUX.2 klein 9B, FLUX.1 Kontext dev y OmniGen2 (no comerciales).

### C. Híbrido

La versión final ya es híbrida: el VLM describe la prenda (forma, color de cada parte, textura, texto),
klein la dibuja con la foto y un primer plano como referencias, y después la comprobación recorta, iguala el
color medio con la foto real y vuelve a nombrar lo que muestra. Lo probado para ir más allá (A2: pegar el
texto real; A1: corregir la luz antes) no mejoró el resultado.

### D. Búsqueda visual local

La app ya busca primero la foto oficial (como ALTA): FashionSigLIP sobre catálogos autorizados (feeds de
afiliación) más tres buscadores web. Los tres buscadores web son de pago o con cuota (SerpApi, Google Cloud
Vision, Lykdat), así que quedan fuera de este encargo. El buscador local no cuesta nada, pero hoy su catálogo
está vacío (`catalog_products`: 0 filas): solo encuentra lo que haya en los feeds conectados. Descargar fotos
de tiendas para montar un índice propio no es viable (derechos de las fotos y condiciones de uso de las
webs). Sin un catálogo con licencia, la búsqueda local no puede dar la foto oficial de estas 29 prendas.

### E. Entrenamiento propio

No se ha entrenado nada. Un LoRA de klein para «foto de casa → foto de estudio» necesita pares con
derechos de uso, y no los hay:

- los resultados de ALTA no se pueden usar (sin derechos);
- las 29 fotos y las 15 de control son de evaluación;
- no hay un conjunto de pares con licencia comercial.

Lo viable sería generar pares sintéticos: fotos de producto con licencia, «estropeadas» como una foto de casa
(arrugas, luz cálida, fondo), y entrenar con ellas. Eso son días de GPU en el M2 Max y un conjunto de fotos de
partida con licencia que hoy no existe. La destilación sí se probó, con un LoRA ya entrenado (B7).

### F. Optimización extrema

| # | Experimento | Medida | Resultado | Decisión |
|---|---|---|---|---|
| F1 | Caché KV de las referencias (`use_kv_cache` de mflux) | 10 casos | 13,9 s frente a 18,1 s (−23 %), pero pierde detalles: el parche de Levi's, la insignia CK, la palabra «Workflow» | Descartado |
| F2 | Sin `mx.compile` | 5 casos | 17,1 s frente a 16,6 s | Se mantiene compilado |
| F3 | Decodificador pequeño de FLUX.2 (Apache 2.0) | 8 casos, tiempo por etapa | decodifica en 1,31 s frente a 1,32 s: sin ganancia en este Mac | No adoptado |
| F4 | Cuantización de klein (8 y 4 bits; medido el 27/11) | mediana | 16 s frente a 14 s en fp16 y menos fiel | Se mantiene fp16 |
| F5 | Comprobación: perfil por etapas (`timings` en `/v1/catalog/check`) | 29 casos | recorte BiRefNet 4-7 s, detector de prendas añadidas ~4 s y OCR ~10 s en la CPU | OCR solo si su código puede pedir otro intento |
| F6 | La segunda mirada del VLM (verify), en paralelo con la comprobación en vez de después | código | solo cuenta con verify encendido (F7); el VLM ya nombraba la foto (identify) en paralelo con la comprobación en el punto de partida | Adoptado, sin efecto mientras verify esté apagado |
| F7 | Segunda mirada del VLM (verify) | e2e | 4,2-6,8 s de mediana por intento, en serie tras la foto | Opcional (`PACKSHOT_VLM_VERIFY`), apagado |
| F8 | Recorte con Apple Vision (A4) | 29 casos | 0,70 s frente a 4,24 s de BiRefNet (medianas): unos 3,5 s menos por intento, peor borde | Opcional, apagado |

## 6. La versión final frente a ALTA y frente al punto de partida

**Qué cambia en la app** (todo en el servidor; el modo de máxima calidad, al final de esta sección, sí cambia la
app):

1. Solo se repite la foto por fallos graves: otra prenda, prendas añadidas, varias, puesta, sin fondo de
   estudio o cortada (`PACKSHOT_RETRY_ON`). Los fallos menores (color, textura, texto, simetría, detalles)
   se anotan y la foto se queda (B3). Antes, 9 de 29 prendas acababan preguntando al usuario; ahora, 2.
2. La segunda mirada del VLM (verify) queda opcional y apagada (F7); si se enciende, corre en paralelo con la
   comprobación (F6). Mientras, el detector de prendas añadidas del servicio de visión busca prendas de más.
   El OCR solo se compara si su código puede pedir otro intento (F5).
3. El VLM nombra el tono sin «taupe», «greige» ni «khaki» (B5).
4. El recorte sigue siendo BiRefNet: Apple Vision queda como opción apagada (A4).

**Calidad**, 3 jueces por caso, a 337 px frente a ALTA y a 640 px frente al punto de partida:

| | Global | Color | Texto y logos | Forma | Detalles | Textura | Estampado | Realismo | Presentación | Inventos/imagen |
|---|---|---|---|---|---|---|---|---|---|---|
| ALTA | 5,18 | 6,13 | **3,89** | **6,48** | **5,87** | 6,10 | 5,59 | 6,39 | 6,46 | **2,48** |
| DressIt final | **5,26** | **6,40** | 3,69 | 6,03 | 5,50 | **6,51** | **6,65** | **7,45** | **7,52** | 2,72 |

Juicios: DressIt 50, ALTA 37. Casos (mayoría de jueces): DressIt 17, ALTA 12. Por caso, la diferencia media
es de +0,09 puntos con un intervalo de confianza del 95 % de −0,64 a +0,77 (bootstrap), y el test de signos
da p = 0,46. Es decir, **la calidad es equivalente a la de ALTA, no mejor de forma demostrable**. El punto de
partida estaba en −0,20 (de −1,10 a +0,66; casos 11-13, 5 empates); la versión rápida de 512 px, en −1,00 (de −1,72 a
−0,28; casos 7-19, 3 empates), que sí es peor.

| | Global | Color | Texto y logos | Forma | Detalles | Textura | Estampado | Realismo | Presentación | Inventos/imagen |
|---|---|---|---|---|---|---|---|---|---|---|
| Punto de partida | 5,16 | 6,02 | **3,54** | 6,62 | 5,72 | 6,59 | 5,75 | 7,40 | 7,64 | **2,36** |
| DressIt final | **5,23** | **6,51** | 3,35 | 6,66 | 5,70 | 6,67 | **6,39** | 7,39 | 7,54 | 2,54 |

Frente al punto de partida: casos 15-13 (1 empate), +0,07 por caso (de −0,40 a +0,54). Mejora el color
(+0,49) y el estampado (+0,64); el resto queda igual. La mediana del ΔE2000 del color medio frente a ALTA baja de 8,4 a 6,4, pero caso a caso empeora en 19 y mejora en 10: el ΔE frente a ALTA no mide la fidelidad (A3).

**Dónde gana DressIt**: realismo y presentación (+1,1 sobre ALTA), estampado, textura y color. Ejemplos: la
camiseta con el texto «RATIO 17:1» (14), la camiseta marrón (17), la camisa de rayas (19), las zapatillas Samba (08).
Además, la foto mide 832×1040 frente a los 337 px de ALTA.

**Dónde pierde**: forma, detalles, texto e inventos. Los fallos grandes vienen de la descripción del VLM, que
klein obedece:

- 01: ante en lugar de piel sintética (3,0 frente a 7,0);
- 06: cuello camisero en vez del cuello alto de punto, más una insignia inventada en la manga;
- 24: tapeta con corchetes y franjas anchas en un plumífero de franjas estrechas;
- 10: lengüeta lisa en vez de acolchada.

En texto y logotipos los dos fallan (≤ 3,9 sobre 10: «ZNBA», «SOUIND MCEHNE»).

### La opción de más calidad: Qwen-Image-Edit-2511 (modo opcional de máxima calidad)

Qwen-Image-Edit-2511 (20 000 millones de parámetros, Apache 2.0) en ComfyUI, GGUF Q4_K_M con el LoRA
Lightning de 4 pasos, a 832×1040, con el mismo prompt que klein y la foto como única referencia
(`scripts/bench-comfy.ts`). Se recortó con la misma comprobación que el resto. 3 jueces por caso:

| | Global | Color | Texto y logos | Forma | Detalles | Textura | Estampado | Realismo | Presentación | Inventos/imagen |
|---|---|---|---|---|---|---|---|---|---|---|
| ALTA (337 px) | 4,92 | 5,91 | 3,65 | **6,53** | 5,65 | 6,20 | 5,75 | 6,36 | 6,37 | 2,54 |
| Qwen-Image-Edit (337 px) | **5,75** | **6,78** | **4,32** | 6,50 | **5,90** | 6,31 | **6,59** | **7,25** | **7,75** | 2,53 |
| klein de producción, B1 (640 px) | 4,80 | 6,11 | 3,45 | 6,19 | 5,41 | **6,61** | **6,09** | 6,74 | 6,94 | 2,91 |
| Qwen-Image-Edit (640 px) | **5,66** | **6,79** | **3,86** | **6,74** | **5,97** | 5,87 | 5,74 | 6,80 | **7,48** | 2,93 |

- **Frente a ALTA**: juicios 54-32, casos 17-12, +0,83 por caso (de −0,10 a +1,72). La prueba de rangos de
  Wilcoxon da p ≈ 0,05 y el test de signos no es significativo. Es decir, **probablemente mejor que ALTA, sin
  llegar a demostrarlo**: el intervalo aún incluye el cero.
- **Frente a la foto de klein de producción** (B1): juicios 53-34, casos 18-11, +0,86 (de +0,15 a +1,60). Por caso,
  la mediana es +0,33: la media sube por unos pocos casos con mucha ventaja, como las chanclas 28 (+6,2),
  el calzoncillo 29 (+4,7) y el plumífero 24 (+4,0).
- **Frente a la versión final completa** (con comprobación y reintentos), comparando caso a caso su ventaja
  sobre la misma imagen de ALTA: +0,74 (de +0,03 a +1,49), 19 casos a favor y 9 en contra.
- **Dónde gana**: color (por ejemplo, el plumífero marrón 24 y la cazadora color arena 06), detalles y
  presentación frente a los dos; forma frente a klein (frente a ALTA empata).
- **Dónde falla**: la cazadora 01 sale de motorista (cremallera asimétrica, solapas y hombreras inventadas);
  las Samba Spezial 09 pierden el verde y las letras doradas; las Vans 26 pierden la rejilla y llevan
  tiradores blancos inventados. La textura queda algo peor que con klein.
- **Tiempo y memoria**: 169,5 s de mediana y 239,3 s de p95 por imagen, solo la generación (29 casos). En el
  registro de ComfyUI (las 21 imágenes de la segunda tanda) cada paso tarda 37-51 s, con una mediana de 39 s. Ocupa unos 22 GB, así que
  en este Mac no cabe junto al servidor de klein y el VLM: para medirlo hubo que pararlo.

**Decisión**: no se activa por defecto. Es unas 34-48 veces el objetivo de 5 s y unas 6-8 veces la regla anterior de 30 s
por imagen, y no cabe en memoria con producción. El dueño decidió ofrecerlo como **modo opcional de máxima
calidad** (8/12/2026): cada usuario lo elige en Perfil → Fotos de catálogo, o para una prenda desde su tarjeta.
Cómo funciona: [foto-catalogo.md](../foto-catalogo.md), «Máxima calidad, opcional».

**De principio a fin por la API** (§13, paso 8), con el turno de GPU entre ComfyUI y el servidor MLX: 3 fotos en
máxima calidad (24, 28 y 05) en una cuenta de pruebas y, 100 s después, 2 en estándar (06 y 10) en otra. El Mac
tenía otras cargas: un juego de Unity a pantalla completa y pruebas de Xcode de otro proyecto. Tiempo de la
subida a la foto final lista:

| Prueba | Máxima calidad, mediana / máximo (3 fotos) | Solo Qwen, por foto | Estándar a la vez (2 fotos) | Swap máximo |
|---|---|---|---|---|
| 1, antes de esperar a que ComfyUI libere la memoria | 352 / 365 s | 219-282 s | 334 y 356 s | 39,3 GB (partía de 25,9) |
| 2, esperando a que ComfyUI libere la memoria | 321 / 331 s | 215-228 s | 505 y 321 s | 28,6 GB (partía de 27,2) |
| 3, y el MLX acaba primero lo que tiene a medias (hasta 2 min; cede tras 5 s sin trabajo) | 316 / 327 s | 208-222 s | 249 y 315 s | 27,9 GB (partía de 24,5) |
| 4, versión final: cede tras 20 s sin trabajo | 292 / 388 s | 205-226 s | 288 y 74 s | 21,4 GB (partía de 20,3) |

- **Memoria**: en la prueba 1, ComfyUI respondió a `/free` en 7 ms, pero soltó sus ~17 GB unos 20 s después.
  Para entonces el MLX ya había vuelto a cargar 20 GB, y el *swap* subió de 25,9 a 39,3 GB. Desde la prueba 2, la
  API espera a que ComfyUI libere la memoria de verdad (5-10 s en cada cambio) antes de darle la GPU al MLX, y
  el *swap* no subió más de 1,4 GB (prueba 2), 3,4 GB (prueba 3) y 1,1 GB (prueba 4) sobre el de partida.
- **Las fotos estándar de otros usuarios esperan** a que acabe la foto de Qwen en marcha, que no se puede
  interrumpir. En la prueba 1 tardaron 334 y 356 s, en vez de alrededor de un minuto. En la prueba 2, una foto
  de Qwen se coló entre dos pasos de la 06 (nombrar la prenda, la vista previa, la foto y sus comprobaciones
  son llamadas al MLX seguidas), que esperó dos fotos de Qwen en lugar de una: 505 s. Desde la prueba 3, cuando
  llega una foto de Qwen, el MLX sigue atendiendo llamadas hasta 2 minutos y le cede la GPU en cuanto lleva un
  rato sin trabajo. En la prueba 3, ese rato era de 5 s, y cada foto estándar esperó una sola foto de Qwen
  (138 y 207 s) y después se hizo de una vez (55-60 s). Una revisión posterior vio que 5 s no bastan: entre un
  intento y su repetición, la comprobación de visión trabaja en la CPU 10-20 s, y Qwen podía colarse ahí. En
  la versión final son 20 s (prueba 4): la 06 esperó la foto de Qwen en marcha y se hizo en 288 s, y la 10 se
  hizo entera en el turno del MLX, en 74 s, como sin máxima calidad. A cambio, las fotos de máxima calidad
  esperan más: 5-41 s cada una en la prueba 3 y 20-120 s en la 4, donde la 28 esperó los 2 minutos enteros y
  llegó a 388 s.
- **Las comprobaciones de la foto de Qwen** (nombrarla y compararla con la original) tardaron 35-40 s cada una
  en la prueba 1 y 15-24 s en las pruebas 2 a 4. Incluyen esperar el turno de GPU y volver a cargar los modelos
  del MLX.
- Las 12 fotos de Qwen de las cuatro pruebas pasaron la comprobación al primer intento. Por calidad, se parecen a
  las de la comparación ciega de arriba (mismo modelo y prompt). Las de la prueba 3 se revisaron a ojo: la
  camisa vaquera 05 conserva el índigo oscuro, los bolsillos y la etiqueta de CK, y las chanclas 28 llevan
  «THE NORTH FACE» bien escrito (en la vista previa exprés, la camisa salía azul claro y el texto, invertido).
  No se juzgaron a ciegas otra vez.

## 7. Tiempos por etapa (p50 / p95)

Percentiles por rango más cercano, como `latency-e2e.ts`. De principio a fin por la API, una foto tras otra, como un usuario que añade una prenda (`latency-e2e.ts`;
tabla con `latency_table.py`). Durante la ejecución final el Mac tenía otras cargas: el juego AFTERFALL
abierto (GPU), compilaciones de .NET al 100 % de dos núcleos, iCloud y 11,5 GB de swap. Por eso la misma
generación tardó 34,5 s de mediana frente a 25-29 s en las ejecuciones anteriores.

| Etapa | Partida p50 / p95 | Final p50 / p95 |
|---|---|---|
| Subida | 0,3 / 0,4 s | 0,1 / 0,2 s |
| Primera foto (vista previa exprés) en pantalla | 10,1 / 12,2 s | 11,5 / 22,3 s |
| Foto final (o la pregunta al usuario) | 58,6 / 146,8 s | 70,4 / 184,3 s |
| Generación de klein, por intento | 25,0 / 30,5 s | 34,5 / 46,0 s |
| Comprobación (servicio de visión), por intento | 10,1 / 14,0 s | 11,8 / 20,2 s |
| El VLM nombra la foto, por intento (en paralelo) | 2,2 / 2,7 s | 3,4 / 12,2 s |
| Segunda mirada del VLM, por intento | 4,2 / 5,2 s | (apagada) |
| Intentos por prenda | 1,69 | 1,17 |
| Fotos listas sin preguntar | 20 de 29 | 27 de 29 |

Con el recorte de Apple Vision y la segunda mirada del VLM (la variante descartada en A4), la comprobación
bajaba a 2,0 s y la foto final a 54,3 / 63,6 s, con la máquina algo menos cargada. El recorte rápido se paga
en calidad.

Dentro de una generación de klein (cabecera `x-timings` del servidor MLX, 832×1040, una referencia de 0,6 MP como en B2, Mac
cargado): la preparación tarda 0,05 s, cada paso de difusión 5-6 s (el primero incluye codificar el prompt y
las referencias) y decodificar la VAE 1,3 s.

## 8. Fotos de control (fuera de las 29)

15 fotos con licencia abierta (Flickr y Wikimedia Commons, CC BY, CC BY-SA y CC0) del conjunto de evaluación
del servicio de visión (`services/vision/eval/manifest.csv`, con autor y licencia de cada una), que no se
usaron en este encargo para ajustar nada. Siete son de la parte `calib` de ese conjunto, con la que antes de
este encargo se calibraron los umbrales de FashionSigLIP del servicio de visión. Pasaron por el mismo proceso final de principio a fin, en modo de una prenda.
Sin ALTA con la que comparar, dos jueces puntuaron cada resultado de 0 a 10 frente a la foto original
(juicio absoluto: la misma escala que se aplicó a las 29).

| | Global | Color | Texto y logos | Forma | Detalles | Textura | Estampado | Realismo | Presentación | Aceptables |
|---|---|---|---|---|---|---|---|---|---|---|
| Las 29 del PDF (final) | 4,46 | 6,05 | 2,71 | 6,17 | 4,59 | 6,03 | 5,60 | 6,52 | 6,88 | 4 de 29 |
| ALTA en las 29 | 4,23 | 5,71 | 3,14 | 6,43 | 4,93 | 4,98 | 5,00 | 5,57 | 4,26 | 3 de 29 |
| Las 15 de control (final) | 3,97 | 5,08 | 4,14 | 5,10 | 4,08 | 5,12 | 6,00 | 6,33 | 6,07 | 1 de 15 |

(«Aceptable»: algún juez la daría por buena como foto de tienda. El juicio absoluto no compara con otra imagen y
su escala no tiene anclas: las notas salen más bajas que en la comparación a ciegas y no se mezclan con ellas. ALTA se juzgó a su tamaño,
337 px, y eso le resta en textura, realismo y presentación: esta tabla no sustituye a la comparación a ciegas
al mismo tamaño de §6.)

Las fotos de control son más difíciles que las del PDF: hay prendas puestas, unas encima de otras, y fotos
de conjunto. En modo de una prenda, el proceso elige él solo qué prenda de la foto fotografiar, y en cuatro de
las quince eligió **otra**:

- ov_backpack_16 (foto plana de un conjunto): las zapatillas en lugar de la mochila;
- ov_denim_skirt_11: los zapatos en lugar de la falda vaquera;
- ov_cardigan_13: el jersey azul de debajo en lugar de la chaqueta de punto camel;
- ov_leather_jacket_04: el vestido de debajo en lugar de la cazadora de piel.

Dos de ellas (04 y 16) son fotos de conjunto del modo «varias prendas» de la app, que aquí no se usó. Aun así
es una limitación real: en modo de una prenda, el servicio de visión elige la prenda principal de la foto
sin preguntar cuál, y con prendas superpuestas a veces no es la que el usuario quería.

Sin esos cuatro, las otras once tienen 5,14 de nota global, más que las 29 del PDF (4,46). Tiempos (la máquina igual de
cargada): foto final 121,6 / 205,4 s, generación 31,2 / 36,0 s, comprobación 13,6 / 35,3 s; 13 de 15 listas
sin preguntar, 1,40 intentos por foto.

## 9. El objetivo de 5 s: dónde está el límite

**No se cumple.** Ninguna configuración que iguale la calidad de ALTA baja de 5 s en este Mac. Las cuentas:

- La foto final a la calidad que iguala a ALTA (832×1040, 3 pasos, dos referencias) tarda 25-35 s **solo en
  generarse**. Cada paso de difusión cuesta en el M2 Max entre 5 s (una referencia de 0,6 MP) y 8-10 s (las
  dos referencias de producción), según la carga: **un solo paso a esa resolución ya llega o supera los 5 s**.
- Para bajar de 5 s hay que ir a 512×640 con 2 pasos (4,8 s de mediana y 5,4 s de p95, solo la generación).
  Su calidad es claramente peor que la de ALTA: 4,40 frente a 5,40, y ALTA gana 19 casos a 7 (§6). Sigue sin
  contar la descripción del VLM (4-15 s), la comprobación (2-12 s) ni la transferencia al iPhone.
- Lo más rápido medido: 448×560, 1 paso, sin descripción, 2,4 s solo la generación. Es una foto genérica.
- Destilación (B7): el LoRA Sana-Sprint deja 640×800 en 1 paso en 4,1 s de mediana y 4,5 s de p95 (solo la
  generación), pero es mucho peor que ALTA (−2,10 por caso; ALTA gana 23 casos a 5): letras dobles, logotipos
  y tiras emborronados. Con 2 pasos a 832×1040 tarda 16 s y sigue por debajo de la versión de producción.
- La opción de más calidad, Qwen-Image-Edit (§6), va en sentido contrario: 170 s de mediana por imagen. Sus 4
  pasos tardan 39 s cada uno, y para 5 s cada paso tendría que ir unas 30 veces más rápido. Una versión en MLX
  (mflux la incluye) no se midió: necesita descargar 58 GB de pesos (según la documentación de mflux), y ni duplicando la velocidad cambiaría la conclusión.
- La caché KV (−23 %) pierde detalles, y el decodificador pequeño y la cuantización no aceleran (§5, F).
- La vista previa exprés (576×720, 2 pasos) llega en 10-11 s de mediana desde la subida. Se marca como vista
  previa y nunca se queda como foto final: en la 0.2.0 eso fue lo que empeoró la calidad.

**Qué haría falta para 5 s con esta calidad**: unas 6-10 veces más cálculo por paso que una GPU de M2 Max.
Eso es una GPU de servidor (clase H100) o una generación de chips de Apple con mucha más GPU. La otra vía
sería un modelo destilado a 1 paso que conserve letras y tejidos con licencia comercial: la destilación que hay para klein 4B
(B7) no los conserva. Según lo publicado, ALTA busca primero la foto oficial y genera en la nube; su tiempo de respuesta no
se ha podido medir aquí.

## 10. Limitaciones que siguen abiertas

- **Calidad: igual que ALTA, no mejor de forma demostrable.** DressIt gana en realismo, presentación,
  estampado, textura y color; ALTA sigue por delante en forma, detalles, texto y en inventar menos. Ninguno de
  los dos es aceptable como foto de tienda en la mayoría de prendas según el juicio absoluto (§8).
- **La mejor calidad medida es solo opcional**: Qwen-Image-Edit supera a la foto de klein de producción
  (+0,86, de +0,15 a +1,60) y probablemente a ALTA (+0,83, de −0,10 a +1,72), pero tarda unos 3 minutos por
  imagen y no cabe en memoria junto a klein y el VLM. Es un modo de máxima calidad que cada usuario elige: unos
  5 minutos por foto de principio a fin, y mientras dibuja, las fotos de los demás esperan su turno, hasta
  unos 4-5 minutos (§6).
- **Texto y logotipos**: siguen deformados (3,69 sobre 10; ALTA 3,89). Pegar el texto real de la foto (A2) no
  funciona con fotos de casa: su resolución es menor que la de la foto generada.
- **Descripciones del VLM**: los fallos grandes vienen de lo que el VLM describe y klein dibuja: ante en lugar
  de piel sintética (01), un cuello que no es (06), corchetes y franjas anchas en un plumífero de franjas
  estrechas (24), un malva que sale morado (15). Dos correcciones del prompt (B6b) no lo arreglaron.
- **Elección de la prenda en modo de una prenda**: con prendas superpuestas o fotos de conjunto, el proceso
  puede fotografiar otra prenda (4 de 15 fotos de control).
- **Velocidad**: el objetivo de 5 s p95 no se cumple (§9). La foto final tarda 70 s de mediana y 184 s de p95
  de principio a fin con el Mac cargado; solo la generación, 25-35 s.
- **Mediciones con el Mac cargado** por procesos ajenos (Unity y .NET de otro proyecto, iCloud, swap): los
  tiempos absolutos son peores que con la máquina libre. Las comparaciones entre variantes se hicieron en las
  mismas condiciones, pero los p95 dependen de esa carga.
- **Búsqueda de la foto oficial**: sin un catálogo con licencia, el buscador local no encuentra nada (D).
- **Sin entrenamiento propio** (E): no hay pares con derechos.
- **Licencia de BiRefNet**: el código es MIT, pero sus datos de entrenamiento (DIS5K) son solo para
  investigación. La alternativa sin esa duda (Apple Vision) recorta peor (A4).

## 11. iPhone y TestFlight

Los cambios de la comparación con ALTA (§5-§10) están en el servidor (API, servicio de visión, servidor MLX):
la app instalada usa el proceso final en cuanto añade una prenda. El modo de máxima calidad (§6) sí cambia la
app: el ajuste en Perfil → Fotos de catálogo, el botón «Máxima calidad» de cada prenda y el aviso cuando la
foto no se pudo hacer así. Por eso hay una compilación nueva de TestFlight. Una app anterior sigue funcionando
con este servidor, y la nueva con un servidor anterior (sin el modo). Los servicios del Mac (`com.dressit.*`,
con `com.dressit.comfy` nuevo) ya ejecutan el código final. No se abrió ningún simulador iOS, y la app nueva
no se ha probado a mano en el iPhone: sus pantallas están cubiertas por las pruebas de Jest. Los tiempos de §6
y §7 son de la API del Mac (subida → foto final lista); el tiempo hasta verla en el iPhone añade la descarga
por el túnel, que no se midió en esta sesión.

## 12. Licencias, datos y costes

- Todo se ejecutó en el Mac, sin ninguna API de pago, cuota ni prueba gratuita: klein y el VLM en MLX,
  Qwen-Image-Edit en ComfyUI, el servicio de visión en la CPU. Los jueces ciegos son agentes de esta sesión.
- Modelos usados en producción: FLUX.2 klein 4B y Qwen3.5-35B-A3B (Apache 2.0), FashionSigLIP, Grounding
  DINO y SAM 2.1 small (Apache 2.0), EasyOCR (Apache 2.0), BiRefNet-lite y rembg con IS-Net (MIT y Apache
  2.0; los dos entrenados con DIS5K, que es solo para investigación: cuestión abierta, ya anotada en
  [vision.md](../vision.md)). Apple Vision es una API del sistema.
- No se entrenó nada. Ni las fotos del dueño ni los resultados de ALTA se usaron para ajustar modelos; en este
  encargo, las 15 fotos de control (§8) solo se usaron para medir.
- Las fotos y los resultados de ALTA están solo en `bench-data/` (fuera de git).

## 13. Cómo reproducir

```bash
# Desde la raíz del repositorio; los pasos que cambian de carpeta van entre paréntesis.
# 1. Variantes de klein directamente contra el servidor MLX (cada JSON de bench/variants/)
(cd services/api && node --env-file=../../.env scripts/bench-variants.ts ../imagegen/bench/variants/q-current.json)
# Opciones del modelo (decodificador pequeño, LoRA, caché KV): servidor de pruebas, y después el de launchd
services/imagegen/bench/exp-server.sh start MLX_LORA_PATHS=<ruta>   # … variantes …
services/imagegen/bench/exp-server.sh stop
# 2. Recortar como la app y medir
python3 services/imagegen/bench/recut.py <variante>
python3 services/imagegen/bench/metrics.py <variante> …
# 3. Pares ciegos (frente a ALTA a 337 px, o entre dos variantes a 640 px) y su clave
python3 services/imagegen/bench/alta.py blind <variante>
python3 services/imagegen/bench/alta.py pair <a> <b>
#    → flujo de jueces judges/blind-judge-pairs.js (args: root, dir, ids, judges) → veredictos → decodificar:
python3 services/imagegen/bench/judged.py bench-data/alta29/verdicts-<a>-vs-<b>.json --save <a>-vs-<b>
# 4. De principio a fin por la API (lo que espera el usuario), y tabla por etapas
(cd services/api && PHOTOS_DIR=../../bench-data/alta29/orig node --env-file=../../.env scripts/latency-e2e.ts http://127.0.0.1:3000 ../../bench-data/alta29/runs/final 01 02 …)
python3 services/imagegen/bench/latency_table.py baseline final
# 5. Recortes: Apple Vision frente a BiRefNet
(cd services/vision && uv run python ../imagegen/bench/matte_bench.py q-current)
# 6. Qwen-Image-Edit en ComfyUI con los prompts de una variante de klein. El script habla con ComfyUI
#    directamente, sin el turno de GPU de la API: parar antes el servidor MLX (no caben los dos). ComfyUI es el
#    servicio com.dressit.comfy desde el modo de máxima calidad (antes: services/imagegen/run.sh)
launchctl bootout gui/$(id -u)/com.dressit.mlx
(cd services/api && node --env-file=../../.env scripts/bench-comfy.ts q-current qwen-edit)
curl -s -X POST http://127.0.0.1:8188/free -d '{"unload_models":true,"free_memory":true}'
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dressit.mlx.plist
# 7. Juicio absoluto (§8): flujo judges/absolute-judge.js (args: items [{id, original, image}], judges) → tabla
python3 services/imagegen/bench/absolute_table.py bench-data/alta29/absolute-final.json final bench-data/alta29/absolute-alta.json alta bench-data/heldout/absolute-final.json control
# 8. Modo de máxima calidad de principio a fin por la API (con el turno de GPU), y otra cuenta en estándar a la vez
#    (el segundo, 100 s después del primero; memoria y swap muestreados cada 5 s con footprint y sysctl vm.swapusage)
(cd services/api && PHOTOS_DIR=../../bench-data/alta29/orig STUDIO_QUALITY=max node --env-file=../../.env scripts/latency-e2e.ts http://127.0.0.1:3000 ../../bench-data/max-quality-e2e/run4/max 24 28 05)
(cd services/api && BENCH_EMAIL=latency-bench-2@example.test PHOTOS_DIR=../../bench-data/alta29/orig STUDIO_QUALITY=standard node --env-file=../../.env scripts/latency-e2e.ts http://127.0.0.1:3000 ../../bench-data/max-quality-e2e/run4/standard-during 06 10)
```
