# Fotos de estudio · diagnóstico inicial (6f73659)

Antes de abrir foto-catalogo y evidence revisé el flujo de importación, generación y validación y las parejas originales y finales históricas (29 de alta29 y 15 de heldout). Heldout queda cerrado para el desarrollo. Los resultados históricos no sustituyen la línea base de esta rama.

En alta29 la vista pequeña engaña. El 14 conserva la composición del gráfico pero las líneas interiores se vuelven trazos. El 18 mantiene las rayas pero cambia el dibujo encima. El 27 pasa de denim gris lavado a azul saturado. El 02 cambia el tono del borreguito y la caída. En el 19 queda una percha. La foto 29 doblada no permite inferir el largo con certeza. La luz cálida y el contraluz impiden certificar color físico exacto sin una referencia calibrada. En la reserva histórica incluso hay escenas donde sale otro artículo de la foto. Conviene distinguir errores de selección, invención y recorte.

El modelo regenera toda la prenda aunque esté entera y nítida. El segundo recorte reduce contexto pero no impone correspondencias. El ajuste Lab trata el conjunto de píxeles cromáticos como una distribución y deja fuera algunos grises. El aumento ×2 se vuelve a reducir a 1024 antes de la máscara. El tiempo total incluye nombrado, previa, descripción, edición, controles y posibles reintentos. Mis hipótesis, antes de consultar resultados previos, son las siguientes.

1. Conservar píxeles reales, corrigiendo solo iluminación de baja frecuencia y fondo si la silueta es apta. Para prendas colgadas, registrar localmente el estampado entre original y estudio y transferir solo zonas verificables. Rechazar deformaciones, duplicados y oclusiones.
2. Ajustar el color por materiales. Para tejido poco saturado que sale artificialmente vivo, reducir el exceso de croma sin mover la luminosidad, los ribetes o los logotipos. No imponer la dominante de la habitación.
3. Separar el coste de comprobación del de generación. Buscar trabajo redundante en la conversión de color, máscara, codificación y controles. Probar primero optimizaciones que dejen los mismos píxeles y mantengan los criterios de aceptación.
4. Si el coste está en el editor, evaluar el reparto del presupuesto de referencia entre imagen completa y detalle con la misma semilla. Una mejora de resolución por sí sola no cuenta.

Priorizar identidad, texto, color, tejido, forma y acabado limpio. Orden oculto por pareja, recortes 1:1, anotar preferencias antes de revelar, conservar los empates y los casos sin intervención. No ajustar con heldout.

Véase también la [última medición de extremo a extremo](#tercer-recorrido-completo).

## Contraste con la evidencia previa

Después del diagnóstico leí [el flujo](../foto-catalogo.md), [el banco ALTA](alta-benchmark-2026-12.md),
[el de la nube](cloud-benchmark-2026-12.md) y las pruebas de noviembre. Coincido en conservar el detalle
como segunda referencia y en no generalizar los atajos. Apple Vision perdió zonas blancas y dejó dientes
de sierra. La caché KV, las variantes de menos pasos y el adaptador Sprint ya tuvieron una comparación
desfavorable. Qwen-Image-Edit-2511 ganó en calidad, a unos 170 s por edición y con necesidad de liberar
memoria. Dejé esos experimentos fuera de esta ronda.

Dos matices cambian la decisión. Un intervalo de −0,64 a +0,77 en la diferencia con ALTA incluye
diferencias perceptibles en ambos sentidos. Tampoco una referencia generada y reducida a 337 px permite
certificar que una letra o un color coincidan con el original. Comparé contra la foto de entrada en cada
pareja. El balance de blancos global A1 y el pegado de parches RGB por OCR A2 ya se habían probado.
Quedaban por probar el exceso de saturación localizado en tejidos apagados y el traslado de la densidad
de tinta en un bloque completo con detalle fuente suficiente.

## Protocolo local

- Misma rama, M2 Max de 64 GB, servicios en loopback. Línea base con el código de foto de 6f73659 antes
  de los cambios en API y Vision. Dos recorridos en orden 02, 14, 18, 27, 05 y 20 de alta29, escogidos
  por los problemas anteriores. Base de datos local separada, sin búsqueda web. Se conservan todos
  los intentos, incluido el caso que pide revisión. Muestra pequeña e intencionada.
- La API de `services/api/scripts/latency-e2e.ts inproc` importa un JPEG de lado máximo 2048 y calidad 82.
  Se mide hasta la primera foto y hasta el estado terminal desde el inicio de la subida, con sondeo
  cada 250 ms. Se usa el percentil de rango más próximo del script, que para seis datos devuelve el
  tercero como p50 y el máximo como p95. La edición es `generatorMs` por intento.
- Las generaciones completas usan las semillas habituales, que varían. Para separar el efecto de los
  cambios, también apliqué cada alternativa a los **mismos píxeles** de la versión anterior. Los tiempos
  de un filtro sobre el PNG excluyen generación y recorte. Para los controles repetí la misma pareja de
  referencia y candidato, con la categoría indicada y el 27 marcado parcial y sin llevar puesto.
- En la inspección visual usé el original, A y B con orden al azar por caso, vista entera y ventana central
  de 384 × 384 a un píxel por píxel. Anoté preferencias antes de consultar la clave. Un solo evaluador
  que había visto las fotos y podía reconocer algunos efectos, sobre todo las perchas. Las repeticiones
  de una prenda no son votos independientes. No se puede inferir una tasa poblacional.
- Los originales, máscaras, PNG, tiempos individuales, claves y votos quedan en `bench-data/` fuera
  de Git. Para repetir con los pesos ya instalados y las máscaras en `<serie>/matte/<id>.png`, desde
  la raíz, se puede usar el siguiente comando. Cada salida requiere un nombre nuevo.

```sh
py=services/vision/.venv/bin/python
bench=services/imagegen/bench/faithfulness.py
"$py" "$bench" alta29 runs/final --out mac-nuevo
"$py" "$bench" alta29 runs/cf-q-current --out nube-nuevo
"$py" "$bench" alta29 ../mac-study/before --cutouts bench-data/mac-study/cutouts --out muestras
"$py" "$bench" alta29 ../mac-study/before --cutouts bench-data/mac-study/cutouts --relight --out luz
"$py" "$bench" alta29 ../mac-study/before --compare bench-data/mac-study/after --out recorridos
"$py" "$bench" heldout runs/final --out reserva-nueva
```

## Comparaciones sobre la misma salida

| Prueba | Resultado al 100 % | Decisión |
|---|---|---|
| Conservar el recorte real y compensar gradientes amplios de L* | 24–135 ms después del recorte. Preferí los detalles reales en 6/6 y la presentación generada en 6/6. Hay cinco perchas, falta parte de la manga del 14, el 20 pierde el interior del cuello y el 27 sigue doblado. | Solo banco |
| Trasladar la tinta oscura completa sobre tejido claro | La primera versión dejó manchas. La segunda recupera nombres y números del 14 pero también la perspectiva del pliegue. | Solo banco |
| Trasladar solo la letra pequeña por grupos de componentes | En el 14 preferí la letra transferida en las salidas histórica, nueva de referencia y de la nube. El título se conserva. Hay restos, líneas curvadas y caracteres cortados. Con el recorte de la API el detector se abstuvo. | Solo banco |
| Reducir el croma añadido por el editor | En las 29 salidas históricas del Mac preferí el ajuste en 02, 05, 15, 20 y 27. Las otras 24 quedaron idénticas. En las seis recién medidas lo preferí en 02, 20 y 27, sin cambio en las otras tres. | Activado en estudio |
| Mismo ajuste sobre los PNG históricos de Cloudflare | Preferí el ajuste en 02, 15, 20 y 27. Otras 22 imágenes idénticas, tres sin resultado disponible. | Compatible con Vision CPU. Sin inferencia remota ni medida de latencia de nube |

Las pruebas históricas usan una máscara del sujeto principal y prueban el filtro directamente. La API
filtra además por visibilidad. En las seis nuevas repetí el cálculo con los recortes de importación reales.
El 02 quedó igual que con la máscara del sujeto, en 20 y 27 hubo como máximo uno y dos niveles RGB de
diferencia entre ambas formas de medir el original. Las guardas de producción admiten el 27 porque
ambos clasificadores indican una parte de abajo, aparece sola y el descriptor marca que nadie la lleva.
No se infiere la longitud real de las perneras.

### Controles repetidos en Vision

| Caso | Tiempo anterior → nuevo | Detección de prendas extra | Distancia de paletas anterior → nueva | Avisos |
|---|---|---|---|---|
| 18 | 30,90 → 37,49 s | 12,67 → 6,99 s | 6,928 → 6,928 | falsa falda en ambos |
| 27 | 29,69 → 19,16 s | 13,78 → 6,70 s | 11,383 → 5,599 | ninguno |
| 02 | 29,48 → 20,72 s | 11,72 → 7,21 s | 10,568 → 8,594 | color en ambos |

En otra pasada caliente los tres controles nuevos tardaron 26,61 s (18), 25,38 s (27) y 24,19 s (02).
El primer control nuevo cargó prototipos en frío (13,3 s en la etapa de presentación). La máscara del
02 y 27 coincidió píxel a píxel. En 18 cambió un nivel de alfa en un píxel de 765 576, compatible con
redondeo al cambiar el paralelismo. La distancia es el transporte entre paletas del control de DressIt,
menor es mejor. Mide cercanía a la foto doméstica, con sus sombras y dominante de luz.

No se retiran verificaciones. La API puede solapar descripción y OCR si no encuentra candidatos
autorizados y no hay búsqueda externa disponible con consentimiento. Vision reutiliza la representación
de la misma vista sobre blanco, guarda solo los prototipos de texto fijo y evita preparar PNG, colores
y calidad de las detecciones auxiliares. El Mac usa cuatro hilos OpenMP al igual que el contenedor.

## Resultado de los dos recorridos iniciales

[Tiempos por imagen e intento, en milisegundos](mac-fidelidad-2026-12.json). La carga del Mac fluctuó
mucho durante las pruebas, con presión de memoria y procesos concurrentes que se dejaron intactos.
Los 14, 55 y 9,5 s de referencia del propietario no se reprodujeron. El motor y los parámetros de
generación y de vista previa se mantuvieron. Atribuirles toda la diferencia de tiempo sería incorrecto.

| Métrica | Antes | Después |
|---|---:|---:|
| Edición p50, ocho intentos por versión | 38,74 s | 33,41 s |
| Control p50 por intento | 31,42 s | 20,86 s |
| Control p95 | 34,32 s | 35,88 s |
| Primera foto p50 | 28,53 s | 20,69 s |
| Final p50 | 123,88 s | 75,90 s |
| Final p95 | 268,59 s | 192,79 s |
| Listas automáticamente | 5/6 | 6/6 |
| Preferencia visual entre generaciones | 1 | 4 |

Empate en 14, por la tipografía inventada en las dos. Empeoró su tiempo (116,69 → 192,79 s) por
un recorte que obligó a repetir. Preferí el 18 anterior por el estampado pese al falso positivo.
Pasó de tres intentos a dos, el primero nuevo también se rechazó por encuadre. En el control sobre el
mismo PNG se sigue detectando la falsa falda. En 02, 05, 20 y 27 preferí las nuevas, especialmente el
lavado del denim. Los parches, botones, bordados y dobleces siguen sin reproducirse exactamente.
La aceptación automática mide el flujo, no garantiza identidad.

### Reserva y decisión

Una vez fijado el método, apliqué las tres variantes de color y tinta a las 15 salidas históricas de
heldout con máscaras obtenidas en el Mac. Cero intervenciones, 15 PNG sin cambios de píxeles por variante.
No había pares distintos que votar. La reserva no confirma generalización del beneficio ni cubre una
nueva generación completa. Los fallos históricos de selección de prenda siguen fuera del alcance.
No se cambió ningún umbral a partir de la reserva.

Se activan la reducción selectiva de croma y el ahorro de trabajo en el flujo de estudio. El ajuste
aislado sí cuesta tiempo (87–311 ms en los tres recortes nuevos afectados, incluido arranque de OpenCV),
menor que el ahorro observado de los controles. Las dos transferencias y el recorte real quedan fuera
del servicio. La mejora no depende de más resolución ni de descargar un modelo.

### Modelos y despliegue

Se mantienen [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) y
[Qwen3.5-35B-A3B](https://huggingface.co/Qwen/Qwen3.5-35B-A3B), ambos Apache 2.0, y el recorte
[BiRefNet lite](https://huggingface.co/ZhengPeng7/BiRefNet_lite) con licencia MIT. Se conserva
la [salvedad del proyecto sobre los datos DIS5K de los recortadores](../adr/0004-vision.md).
No se contrató ningún servicio, no se cargaron fotos a la nube y no se desplegó el Worker. El coste
y el tiempo de conmutación real por el túnel aún no se han medido.

## Segunda ronda · controles simultáneos

**Hipótesis.** En estudio el detector de prendas añadidas recibe el
mismo archivo que el recortador. Ninguna de sus entradas depende del resultado de BiRefNet. Ambos
modelos tienen bloqueos separados. Se pueden ejecutar simultáneamente en este Mac, a costa de
superponer parte de sus necesidades de CPU y RAM.

En una prueba local con los modelos calientes, fijé el archivo generado y el recorte de cada prenda,
alternando qué variante corría primero. Comparé el contenido de la respuesta completa excluidos
los tiempos. En las seis parejas coincidieron los bytes del PNG, el encuadre, las puntuaciones y los
veredictos. Esta prueba aísla los controles sin volver a generar la imagen.

| ID | Control secuencial (s) | Control concurrente (s) | Ahorro (s) |
|---|---:|---:|---:|
| 18 | 17,195 | 11,977 | 5,218 |
| 27 | 16,927 | 12,705 | 4,222 |
| 02 | 18,576 | 12,497 | 6,079 |
| 14 | 17,793 | 12,951 | 4,842 |
| 20 | 17,338 | 12,399 | 4,939 |
| 05 | 18,359 | 12,393 | 5,966 |
| p50 por rango | 17,338 | 12,399 | 4,939 |

El ensayo alternado utilizó un hilo auxiliar reutilizado. El servicio crea el hilo por petición y lo
espera incluso si falla el recorte, dentro del límite de concurrencia. Tras reiniciar solo Vision,
repetí por HTTP los casos 18, 27 y 02. La primera llamada del 18 durante la precarga tardó 33,12 s.
En caliente tardaron 11,76 / 11,71 / 12,05 s, con píxeles y controles idénticos a los secuenciales.
Las pruebas miden una petición cada vez. No se ha medido el caudal con varios usuarios.

El instalador configura `VISION_STUDIO_PARALLEL_CHECKS=1` solo en el Mac. Si falta categoría, la
interpretación de las detecciones espera a la clasificación. Si el VLM se encarga de buscar prendas extra, no se lanza el detector.
`extra_garments_wait` mide la espera restante, no el trabajo total del detector. El contenedor conserva
la ejecución secuencial por falta de medidas del pico de memoria. El banco indica la categoría
explícitamente. En una importación como la 05 los clasificadores pueden discrepar, en cuyo caso
la API la deja sin especificar.

Se puede repetir la comparación con el flujo integrado, sin guardar imágenes en el repositorio.
Desde la raíz, con pesos locales, ejecutar
`services/vision/.venv/bin/python services/vision/scripts/bench_studio_checks.py bench-data/mac-study/checks.json`.
El manifiesto local es una lista de objetos con `id`, `category`, `reference` (recorte real) y `candidate`
(entrada de estudio antes de recortar). Las rutas son relativas al manifiesto. Se pueden indicar
`subcategory`, `partial` y `laid_out`. El banco aborta si difieren los resultados.

### Color sobre los mismos píxeles

`faithfulness.py` también escribe `colour.json`. En todos los casos en que actuó el filtro disminuyó
la distancia entre las paletas. Se usó el mismo transporte con CIEDE2000 y compensación de luminosidad
del control, comparando siempre con el original. Estas medias son condicionales a la intervención.

| Serie | Cambios / disponibles | Distancia media sin ajuste | Con ajuste |
|---|---:|---:|---:|
| Recorte de importación, primera tanda | 3/6 | 9,78 | 6,15 |
| Mac histórico | 5/29 | 9,95 | 6,24 |
| Cloudflare histórico | 4/26 | 10,61 | 6,82 |

Son doce comparaciones sobre cinco prendas distintas. El mayor cambio de histograma de textura
entre salida anterior y corregida fue 0,000096 (χ² de patrones binarios locales), con alfa idéntico.
Es un control de que no se alteró sustancialmente la textura al ajustar el color. No mide la exactitud
de las letras ni reconstruye detalles del tejido ausentes en la generación.

### Texto y prendas añadidas

- Ensayé rectificar por separado las tres columnas de texto del 14, delimitando cada una por espacios
  en blanco y corrigiendo la inclinación con la proyección horizontal de la tinta. En los dos recorridos
  iniciales preferí la nueva letra a la generada en la inspección a ciegas al 100 %. Recuperé la primera
  línea y las últimas cifras que cortaba la transferencia en bloque. Algunas palabras siguen borrosas
  o truncadas por el pliegue original. Solo se activó en esa prenda de las seis, en 58 y 67 ms, y se abstuvo
  en las 29 históricas, las 26 de nube y, al comprobar la variante ya fijada, las 15 de reserva. Sin
  ajustes con la reserva. Se reproduce con `--columns --cutouts bench-data/mac-study/cutouts` sobre
  `../mac-study/before` o `../mac-study/after`. Sigue siendo experimental.
- En el 18, la región del supuesto faldón cubre el torso de una camiseta. El detector propone
  «t - shirt jumpsuit» y el clasificador de esa región devuelve falda. Las máscaras del torso y mangas
  se solapan poco. Descartar predicciones por solapamiento también podría ocultar dos prendas reales.
  Frente a F7, que evaluaba todas las fotos, probé el verificador de MLX como segunda opinión solo
  sobre este conflicto. Aceptó las tres versiones individuales del 18 y detectó las tres composiciones
  de control con pantalón, vaquero o segunda camiseta. Tardó 16,42 s en frío y 4,35–4,81 s en caliente.
  Es una sola camiseta y los controles son montajes. No se cambia el rechazo automático ni se añade
  ese coste en producción.

## Tercer recorrido completo

El tercer recorrido repitió las seis importaciones de extremo a extremo. Los recortes reales de
las seis entradas coincidieron byte por byte en los tres recorridos. La salida del editor varía con
la semilla. Cada recorrido sumó ocho intentos. El tercero tenía MLX y Vision calientes, con una carga
del sistema inferior a la inicial. Los valores figuran como `parallel` en el JSON adjunto.

| Medida | Inicial | Color y ahorro de trabajo | Más controles paralelos |
|---|---:|---:|---:|
| Edición p50 | 38,74 s | 33,41 s | 30,21 s |
| Primera foto p50 | 28,53 s | 20,69 s | 19,70 s |
| Control p50 | 31,42 s | 20,86 s | 12,74 s |
| Final p50 | 123,88 s | 75,90 s | 74,27 s |
| Final p95 | 268,59 s | 192,79 s | 134,36 s |
| Listas automáticamente | 5/6 | 6/6 | 6/6 |

Frente a la inicial, revisión con A y B aleatorias y corte al 100 % del tercer recorrido. Preferí las
nuevas 02, 05, 20 y 27 por color y acabado, y la 14 inicial por la distribución de las letras y las
líneas menos duplicadas. Empate en la 18 entre un dibujo anterior más limpio y mejor caída de la
nueva. El orden estaba oculto, aunque el evaluador ya conocía los resultados iniciales. La 18 pasó
a la primera. Hubo un nuevo intento por encuadre en 14 y por una detección adicional en 05.
La 05 tardó 134,36 s, más que los 123,98 s iniciales. Un segundo dibujo puede consumir todo el
ahorro de los controles.

En este recorrido el detector todavía esperaba la clasificación cuando la API no podía indicar una
categoría (05). La última modificación separa la obtención de etiquetas de la comparación de categorías
para poder adelantar también ese trabajo. Los tiempos de la tabla son los medidos, sin descontar
ahorros estimados por ese cambio. Con `checks-unknown.json` y la categoría a `null`, repetí por
separado los dos intentos del 05. Pasaron de 18,14 a 12,39 s y de 17,82 a 12,56 s respectivamente.
Coincidieron los PNG y todas las decisiones, incluido el rechazo del primer intento.

### Encuadre con el mismo presupuesto de píxeles

Para comprobar si más margen lateral ayudaba a conservar los estampados sin aumentar el coste,
comparé el formato vertical (832 × 1040) con el cuadrado (928 × 928) en 14 y 18. Usé
`bench-variants.ts` con los mismos originales, detalles, instrucciones, tres pasos, semilla 1234
y referencias de 0,8 y 0,4 MP. Alterné el orden. El banco aplica la máscara de sujeto de
`/v1/matte`, distinta del recorte de estudio. Esta comparación no mide la tasa de reintentos.

| Prenda | Edición vertical | Edición cuadrada | Preferencia a ciegas al 100 % |
|---|---:|---:|---|
| 14 | 30,26 s | 30,11 s | Vertical, por la nitidez de la letra |
| 18 | 29,46 s | 29,98 s | Vertical, el cuadrado unió dos rayas cerca del hombro |

El margen extra no compensó la pérdida de detalle en estas dos fotos. Se mantiene el formato actual.
