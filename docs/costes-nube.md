# Costes de DressIt en la nube

Estimación del 9 de diciembre de 2026 con los precios publicados ese día; la base de datos, actualizada el 15
de diciembre de 2026 (paso de Supabase a Neon, [neon.md](neon.md)). Lo único de pago activado es Cloudflare
Workers Paid (5 $/mes), que ya estaba antes de la mudanza porque los contenedores lo necesitan. Las cifras en dólares son las de cada proveedor; los impuestos no están incluidos.

## 1. Qué cuesta una generación

Una «generación» es una foto de estudio o una prueba en el probador. En la nube se hace con Workers AI
(Cloudflare) y con los contenedores de visión y del servidor de IA.

| Parte | Cálculo | Coste por generación |
| --- | --- | --- |
| Edición FLUX.2 klein 4B | 832×1040 = 6 teselas de salida × 0,000287 $ + 2 de entrada × 0,000059 $ = 0,00184 $; unas 2,3 ediciones por foto (vista exprés, foto final y reintentos) | 0,0042 $ |
| Modelo de visión Qwen3.8-27B | ~1.500 tokens de entrada × 0,45 $/M + ~150 de salida × 3,20 $/M = 0,00116 $; unas 4 llamadas (identificar, describir, comprobar) | 0,0046 $ |
| Contenedor de visión (standard-4) | CPU activa ~30 vCPU·s × 0,00002 $ + memoria mientras trabaja ~45 s × 12 GiB × 0,0000025 $ | 0,0020 $ |
| R2 | 4 escrituras (clase A, 4,50 $/millón) + ~2 MB guardados | < 0,0001 $ |
| **Total** | | **≈ 0,011 $** |

Workers AI regala 10.000 neuronas al día (unos 0,11 $ diarios, 3,30 $ al mes), que se descuentan de lo
anterior; lo que pase de ahí se cobra en Workers Paid (el Worker lo limita con `AI_MONTHLY_BUDGET_CENTS`, §4).

## 2. Coste fijo mensual

| Servicio | Plan | Al mes |
| --- | --- | --- |
| Cloudflare Workers Paid | Ya activado. Obligatorio para Containers; incluye 10 M de peticiones, 25 GiB·h de memoria, 375 vCPU·min y 200 GB·h de disco | 5 $ |
| Contenedor de la API (standard-1, 4 GiB) | Se duerme tras 30 min sin peticiones; 0,038 $ por hora despierto | 9 $ (8 h al día) – 27 $ (24 h) |
| Contenedor de visión (standard-4, 12 GiB) | Se duerme tras 20 min sin uso; 0,113 $ por hora despierto | 14 $ (4 h al día) – 81 $ (24 h) |
| Servidor de IA (basic, 1 GiB) | Solo hace de intermediario; 0,010 $ por hora | 2 $ – 7 $ |
| Neon Postgres | Free: 1 GB por proyecto, 100 CU·h por proyecto al mes, 5 GB de salida por proyecto al mes, 6 h de historial para restaurar (como mucho 1 GB de cambios), hasta 2 CU, 10 ramas; se duerme tras 5 min sin uso (no se puede desactivar) | 0 $ |
| Cloudflare Email Service | Incluido en Workers Paid: 3.000 correos al mes; después 0,35 $ por cada 1.000. Aún sin configurar (necesita un dominio de envío) | 0 $ |
| R2 | Gratis: 10 GB·mes, 1 M de operaciones de clase A y 10 M de clase B al mes, salida gratis; hoy hay 1,3 GB de imágenes | 0 $ |
| PostHog | 1 M de eventos al mes gratis | 0 $ |
| Sentry | Developer gratis (5.000 errores, 1 usuario); Team 29 $ | 0 $ |
| RevenueCat | Gratis hasta 2.500 $ de ingresos al mes; después el 1 % | 0 $ |
| Apple Developer Program | 99 $ al año, ya pagado | — |

- **Antes del lanzamiento** (poco uso, Neon Free): unos **10–20 $/mes**.
- **En el lanzamiento** (contenedores despiertos varias horas al día): unos **55–70 $/mes**. Cálculo del 9 de
  diciembre, que incluía 25 $ de Supabase Pro que ya no se pagan.
- **Peor caso** (todo despierto las 24 h): unos **145 $/mes**.

## 3. Por volumen

Coste variable (§1) más el fijo de lanzamiento (~60 $) o el del peor caso (~145 $):

| Generaciones al mes | Variable | Total con el fijo | Por generación |
| --- | --- | --- | --- |
| 1.000 | 11 $ | 71 $ | 0,071 $ |
| 10.000 | 110 $ | 170 $ – 255 $ | 0,017 $ – 0,026 $ |
| 100.000 | 1.100 $ | 1.245 $ (+ un plan de pago de Neon si la base pasa de los límites de Free) | 0,012 $ |

### Para igualar la calidad del Mac (opcional, por autorizar)

Workers AI hace las fotos algo peor que el Mac en letras y logotipos, y se niega a dibujar prendas con
marca ([evidence/cloud-benchmark-2026-12.md](evidence/cloud-benchmark-2026-12.md)). Con klein 4B en un
proveedor de GPU con los ajustes del Mac, la edición costaría unos 0,004–0,007 $ en vez de 0,0018 $. Esta
cifra hay que confirmarla con el proveedor que se elija.

| Generaciones al mes | Variable (Workers AI) | Variable (klein en GPU externa) |
| --- | --- | --- |
| 1.000 | 11 $ | ~16 $ |
| 10.000 | 110 $ | ~160 $ |
| 100.000 | 1.100 $ | ~1.600 $ |

La foto de máxima calidad (Qwen-Image-Edit) cuesta unos 0,02–0,03 $ por imagen en RunPod o Replicate.
Solo tendría sentido para Premium.

## 4. Límites de gasto (topes: nada se cobra por encima de lo incluido)

Lo único que se paga es la cuota fija de **Workers Paid (5 $/mes)**. Todo lo demás para al llegar a lo que
incluye ese plan o a la capa gratuita, en vez de cobrar el exceso. Al parar, la app lo dice (503
`budget_paused`, 507 `storage_full`, o la foto de estudio se queda con su recorte); nadie pierde datos.

| Servicio | Tope | Quién lo hace cumplir | Qué pasa al llegar |
| --- | --- | --- | --- |
| Contenedores (API, visión, IA) | Lo incluido en Workers Paid: 25 GiB-h de memoria, 375 vCPU-min, 200 GB-h de disco al mes (`CONTAINER_EXTRA_BUDGET_CENTS` = 0) | El Worker: cada contenedor apunta su tiempo encendido cada minuto, con la CPU contada como si fuera al 100 % (cuenta de más, nunca de menos) | Se apaga y no vuelve a arrancar hasta el día 1 (UTC). Toda la app queda en pausa |
| Workers AI | Las 10.000 neuronas gratis al día (≈ 11 ¢): `AI_DAILY_BUDGET_CENTS` = 10, y `AI_MONTHLY_BUDGET_CENTS` = 300 de respaldo | El Worker, antes de cada llamada, con su coste estimado | Sin fotos de estudio ni reconocimiento por IA hasta el día siguiente |
| R2 (imágenes) | 8 GB (`S3_MAX_BYTES`); los 10 GB gratis son de toda la cuenta | La API cuenta el bucket una vez por hora | No se guardan imágenes nuevas (507) |
| Workers y Durable Objects | Límite de gasto de Cloudflare (Billing → Spend Management) a 0 $ | Cloudflare | Cloudflare bloquea las peticiones hasta el siguiente periodo |
| Neon Free | Sin excesos posibles | Neon | Suspende el cómputo o bloquea escrituras hasta el mes siguiente |
| Sentry Developer / PostHog Free | Sin excesos sin tarjeta | Sentry / PostHog | Dejan de guardar eventos ese mes |
| GitHub Actions | Repositorio público: minutos gratis | GitHub | — |

**Cuánto da lo incluido de contenedores.** Lo primero que se agota es la CPU del contenedor de visión
(4 vCPU): unos 90 minutos encendido al mes. Cada sesión de importar prendas lo tiene encendido el tiempo de
trabajo más 5 minutos; el de la API (4 GiB), 10 minutos tras la última petición. Con pocos testers alcanza;
si se queda corto, subir `CONTAINER_EXTRA_BUDGET_CENTS` permite un gasto extra fijo (por ejemplo 500 = 5 $
al mes) y luego vuelve a parar.

Otros límites que no son de gasto: por usuario y mes, Free 30 fotos de estudio y 0 pruebas; Premium 600
fotos y 150 pruebas (`FREE_*`/`PREMIUM_*_PER_MONTH`); 300 peticiones por minuto por IP en el borde.
`CATALOG_MONTHLY_BUDGET_CENTS` sigue limitando las fotos de estudio.
