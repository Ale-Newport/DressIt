# Evidencia: velocidad de la foto de estudio y de las mudas (2026-12-24)

Mac de desarrollo (M2 Max, 64 GB) compartido con otros proyectos: la carga fue de 280-364 en la línea base y
de 24-142 en las medidas nuevas. **Parte de la mejora frente a la línea base se debe a esa menor carga**; las
comparaciones hechas en la misma tanda se indican. Una sola pasada por foto, sin repeticiones.

## De principio a fin (API y servidor de imagen nuevos, una prenda cada vez)

| | Foto | Antes | Ahora |
|---|---|---:|---:|
| Primera foto de estudio en pantalla | 01 / 05 / 09 | 21,5 / 13,3 / 20,6 s | 6,6 / 6,6 / 6,3 s |
| | 12 / 16 / 20 | — | 5,8 / 5,2 / 5,7 s |
| Foto final comprobada | 01 / 05 / 09 | 104,9 / 70,2 / 84,2 s | 55,5 / 60,8 / 67,1 s |
| | 12 / 16 / 20 | — | 46,8 / 43,4 / 45,5 s |

Las 6 finales salieron al primer intento. **El objetivo de menos de 3 s no se cumple en el servidor**: nombrar la
prenda cuesta 1,2-1,4 s y dibujar 2 pasos 3,3-5 s en esta GPU. Los primeros segundos los cubre el recorte que
hace el propio iPhone. Una foto final sigue en 24-35 s de dibujo más 7-15 s de comprobación.

## Qué lo acelera

- **Turnos en la GPU** (`services/imagegen/mlx/turns.py`): nombrar y la primera foto pasan por delante, también
  entre dos pasos de una foto larga. Una foto final interrumpida sale idéntica (diferencia máxima 0 por
  píxel). Nombrar mientras se dibuja una final: hasta 9,6 s, porque espera a que acabe el paso en curso.
- **Tamaño de la primera foto**: 576×720 5,7-5,9 s · 512×640 4,9 s · **448×560 3,3 s** (misma tanda). Con 448 la
  prenda se reconoce y las letras pequeñas se deforman; la final las corrige.
- **La descripción larga empieza con la foto**, no al llegar su trabajo a la cola.
- **La app empieza al tocar la foto**, antes de «Listo»: subida, recorte, nombre y dibujo ya están en marcha.

## Color de la primera foto

El vistazo rápido llamaba «blanca» a una camiseta beige, «verde claro» a un chándal oliva y «azul» a una camisa
marino, y con 2 pasos klein pinta la palabra que lee y no la foto que ve. Sin las palabras de color en la
instrucción, las 8 prendas probadas quedaron más cerca del tono de la foto (a ojo). Dibujar sin nombre alguno conserva el color,
pero convirtió 4 de 8 prendas en otra cosa (unas zapatillas en una camisa). La foto final conserva los colores
en su instrucción: usa la descripción completa y ya los respetaba.

## Mudas (prendas puestas sobre la persona)

Personas ficticias generadas para la prueba, 3-4 prendas reales, misma semilla:

| Ajuste | Tiempo | Resultado |
|---|---:|---|
| 4 pasos (antes) | 24,3 s | Prendas reconocibles y cara conservada |
| **3 pasos (ahora)** | **18,9 s** | Igual a la vista, en las 2 personas |
| 2 pasos, 0,25-0,35 MP | 7-10 s | Con la segunda persona, 4 de 5 con pantalón doble o corto: descartado |
| 3 pasos sin color en las etiquetas | 20 s | Tono más fiel, pero un pantalón largo salió corto: descartado |

Por eso no hay vista previa rápida de una muda: el calendario las prepara por adelantado en segundo plano.
El control detectó el pantalón corto, pero dio por buenos los dobles.

**Recorte del avatar.** El modelo dejaba objetos de la habitación junto a la persona (una maceta en 1 de 2
pruebas), y todas las mudas los heredaban. `keep_subject` deja solo a la persona. También se aplica al recortar
cada muda: sobre una hecha con la base antigua quitó la maceta y conservó toda la persona, así que las mudas
nuevas del calendario salen limpias. La imagen del avatar ya guardada conserva el defecto hasta que se cambie la foto de
cuerpo entero.

## Recorrido en la app (simulador, compilación Release, carga del Mac 100-490)

- Al tocar una foto en el selector, el servidor empieza sin pulsar «Listo»; al quitarla, su trabajo se cancela
  (en 1,1 s) y al pulsar «Cancelar» también.
- Seis fotos reales importadas: las seis con foto de estudio, ninguna con error. Primera foto en 10-20 s con el
  Mac a esa carga (5-6 s con menos, ver arriba); las cinco finales esperadas quedaron confirmadas en 2-5 min
  mientras el mismo Mac compilaba la app y pasaba las pruebas.
- Dos mudas reales en el calendario: 35 s la primera, con el avatar incluido, y 94 s la segunda.
- Corregido al verlo: la lista del armario se desplazaba y escondía las prendas nuevas bajo la cabecera; la vista
  previa aún sin recortar salía como un recuadro dentro de la ficha (ahora la llena, en JPEG); «Vista previa»
  tapaba «IA»; y «Hoy» seguía diciendo hasta 10 min que no había ropa tras la primera importación.
- Sin probar aquí: la cámara (el simulador no tiene) y el recorte en el propio iPhone.
