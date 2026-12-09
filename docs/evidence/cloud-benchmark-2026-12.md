# La foto de estudio en la nube frente al Mac (ALTA, 9 de diciembre de 2026)

Pregunta: ¿la foto de estudio hecha con Workers AI (Cloudflare) es tan buena como la del Mac?
Respuesta corta: **es 4,7 veces más rápida pero algo peor**, sobre todo en letras y logotipos, y Workers AI
se niega a dibujar algunas prendas con marca. No cumple todavía «sin bajar la calidad» (ver §4).

## 1. Qué se comparó

- Las 29 fotos de ALTA (`bench-data/alta29/orig`, fuera de git), las mismas de
  [alta-benchmark-2026-12.md](alta-benchmark-2026-12.md).
- **Mac** (`q-current`): FLUX.2 klein 4B en MLX, 832×1040, 3 pasos, referencia de 0,8 MP y primer plano de
  0,4 MP, Qwen3.5-35B-A3B como modelo de visión y lenguaje.
- **Nube** (`cf-q-current`): el mismo servidor de IA (`services/imagegen/mlx/server.py`) con
  `AI_BACKEND=workers-ai`: `@cf/black-forest-labs/flux-2-klein-4b` (4 pasos fijos, referencias por debajo
  de 512×512, que es el límite del modelo en Workers AI) y `@cf/qwen/qwen3.8-27b`. Mismos prompts, misma
  semilla, mismo recorte posterior (`recut.py`, el de la app).
- Jueces ciegos: dos jueces independientes (editor de e-commerce y dueño de la prenda), la rúbrica de
  `bench/judges/blind-judge-pairs.js`, pares A/B al azar a 640 px; decodificado con `judged.py`.

## 2. Resultados

| | Mac (q-current) | Nube (cf-q-current) |
| --- | --- | --- |
| Fotos hechas | 29 / 29 | 26 / 29 (3 rechazadas por el filtro de Workers AI) |
| Generación p50 / p95 | 35,3 s / 45,6 s | **7,5 s / 14,3 s** |
| Nota global (0–10) | **5,44** | 5,10 |
| Letras y logotipos | **5,05** | 3,62 |
| Color | 5,85 | **6,25** |
| Forma / detalles | 6,58 / **6,44** | **6,69** / 6,10 |
| Estampado | **6,22** | 5,33 |
| Realismo / presentación | 7,60 / **8,40** | 7,60 / 8,25 |
| Juicios ganados (52) | **28** | 23 (1 empate) |
| Prendas ganadas por mayoría (26) | **12** | 9 (5 empates) |

Las diferencias se concentran en las prendas con texto: en 06, 15, 20, 21 y 22 la nube saca 1–3 en letras
y logotipos frente a 6–7 del Mac. La referencia reducida por debajo de 512×512 deja la letra pequeña
ilegible para el modelo. En prendas lisas la nube gana a menudo (02, 07, 12, 14, 17).

Veredictos: `bench-data/alta29/verdicts-q-current-vs-cf-q-current.json`.

## 3. El filtro de Workers AI

Workers AI rechaza la imagen generada («Your output has been flagged», código 3030) cuando reproduce el
logotipo de una marca de la referencia. Lo probamos aislando la causa (`AI_RUN_*`, 9 llamadas):

| Prenda | Con el logotipo en el prompt | Sin el logotipo | Sin la foto de referencia |
| --- | --- | --- | --- |
| 05 camisa vaquera con parche «CK» | rechazada | correcta | correcta |
| 29 calzoncillos con cinturilla «Calvin Klein» | rechazada | rechazada | correcta |
| 26 zapatillas con letras en el talón | rechazada | rechazada | correcta |

En la primera pasada se rechazaron 10 de 29 prendas, todas con marca visible. Una segunda semilla salvó 3
y una tercera salvó 1 (que tardó 33,8 s). Por eso el servidor prueba **dos semillas** y después responde
422. La API trata ese 422 como definitivo: la prenda se queda con el recorte de la foto del usuario y no se
paga ningún intento más. Con dos semillas quedan sin foto de estudio unas 4 de cada 29 prendas.

## 4. Qué haría falta para igualar al Mac

El modelo es el mismo. Lo que cambia es cómo lo sirve Workers AI: referencias de menos de 512 px, 4 pasos
fijos y un filtro de marcas. Para igualar al Mac hay que ejecutar klein 4B (Apache 2.0) con los ajustes
del Mac en una GPU sin ese filtro. Opciones, todas de pago y **pendientes de tu autorización**
([costes-nube.md](../costes-nube.md)):

1. Un proveedor serverless de klein 4B que acepte referencias de 0,8 MP (por ejemplo Runware, fal o
   Replicate). Hay que repetir esta misma prueba antes de cambiar.
2. Una GPU serverless propia (RunPod, Modal) con el servidor MLX portado a CUDA (diffusers). Es más trabajo
   y da control total.

Hasta entonces la nube usa Workers AI, y esta regresión queda documentada en
[limitaciones-nube.md](../limitaciones-nube.md).

## 5. Cómo reproducir

```bash
# Servidor de IA en modo nube (token de Workers AI con permiso «Workers AI: Read/Edit»)
(cd services/imagegen/mlx && AI_BACKEND=workers-ai AI_RUN_URL=https://api.cloudflare.com/client/v4/accounts/<cuenta>/ai/run \
  AI_RUN_TOKEN=<token> MLX_PORT=8290 python3 server.py)
(cd services/api && BENCH_DIR=$PWD/../../bench-data/alta29 IMAGEGEN_MLX_URL=http://127.0.0.1:8290 VISION_SERVICE_URL=http://localhost:8001 \
  node scripts/bench-variants.ts ../imagegen/bench/variants/cf-q-current.json)
python3 services/imagegen/bench/recut.py cf-q-current
python3 services/imagegen/bench/alta.py pair q-current cf-q-current
# jueces ciegos (rúbrica de judges/blind-judge-pairs.js) → verdicts-q-current-vs-cf-q-current.json
python3 services/imagegen/bench/judged.py bench-data/alta29/verdicts-q-current-vs-cf-q-current.json
```
