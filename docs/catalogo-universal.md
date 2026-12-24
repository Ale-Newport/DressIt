# DressIt · Catálogo y archivo de moda

## Prendas a la venta en la app

En **Tienda** puedes buscar una prenda o marca, o entrar en **Tiendas y marcas → En la app** para navegar por vendedor. La lupa abre la búsqueda de prendas. La búsqueda avanzada y el archivo mantienen sus fuentes propias. La selección de enlaces abre páginas de las tiendas.

El móvil consulta [Shop MCP de Shopify](https://shopify.dev/docs/agents/shop-mcp) directamente, sin iniciar sesión en Shop. Sigue el [protocolo de búsqueda](https://shop.dev/docs/quickstart) para España en EUR. El listado general puede incluir otros vendedores de la marca buscada. En cada tienda se filtra por identificador de vendedor y se descartan respuestas de otro vendedor aunque el servicio ignore el filtro. Cada tienda abre una categoría de ejemplo, no un inventario completo.

### Ampliación del 24 de diciembre de 2026

El directorio pasa de 170 a 348 destinos y de 50 a **230 tiendas con prendas dentro de la app**. 221 se consultan en Shop y 9 en su propia Storefront API (Bimani, Eastpak, Kelme, Kipling, Levante UD, Merkal, Motel Rocks, Napapijri y Twinset). Entre las nuevas: Nude Project, HOFF, Real Madrid, FC Barcelona, Real Betis, Sevilla FC, Athletic Club, Misako, Marypaz, Lola Casademunt, Kappa, Superga, New Era, Champion, Dickies y Karl Lagerfeld.

- En la comprobación en vivo, con el código de la app, 230 de 231 tiendas devolvieron ofertas y una variante confirmada. La que falló (Herschel) se retiró.
- **30 marcas a través de tiendas multimarca** (Puma, ASICS, Converse, Levi's, The North Face, Tommy Hilfiger, Ralph Lauren, Superdry…), con el vendedor identificado.
- Sin tienda elegida, la búsqueda mira primero en todas las conectadas con una sola consulta (~0,4 s) y después en el resto de Shop.
- Están en [connectedStores.ts](../apps/mobile/src/lib/connectedStores.ts): dominio, identificador y consulta de ejemplo.
- **Siguen solo como web**: las que no publican su catálogo por estas vías, como la web propia de Zara, H&M, El Corte Inglés, Zalando, Skechers, Vans, New Balance o Desigual. Sus datos dependen de un acuerdo o de una red de afiliación ([guía](conectar-tiendas.md)).

### Cobertura comprobada el 21 de diciembre de 2026

El directorio reunía 170 destinos. Había 50 tiendas que venden directamente, seis marcas que se consultan a través de otros vendedores y 114 destinos que mantienen el navegador integrado. Las primeras páginas de prueba de las 50 tiendas dieron 498 ofertas con foto y precio, 482 con opciones de talla.

**Zara, Bershka, Pull&Bear, Mango, Nike y Adidas** se abren desde Tienda, la búsqueda por nombre y el directorio. La ficha identifica al vendedor y la pantalla de marca conserva el enlace a la web oficial. Los resultados son ofertas parciales. La cobertura depende del inventario de cada vendedor.

El móvil combina Shop con consultas públicas de la [Storefront API de Shopify](https://shopify.dev/docs/api/storefront/2026-07) dirigidas a vendedores concretos. Al acercarse al final de la lista, la app pide la página siguiente de cada fuente que aún tiene resultados. «Ver más prendas» permite avanzar también si una página se queda vacía tras los filtros. Cada fuente tiene su propio cursor. Los errores parciales permiten reintentar sin ocultar las demás ofertas. Dos tallas de un producto del mismo vendedor cuentan como una sola ficha.

Las prendas de venta minorista, los excedentes y la reventa sin estrenar con etiqueta preceden a la segunda mano. «Solo nuevas» oculta las de segunda mano y las de estado desconocido. La preferencia se guarda en el dispositivo.

- Shop usa listas de vendedores y comprueba la marca en el título. En reventa exige estado nuevo y mención explícita de la etiqueta.
- Second Life Fashion exige marca y estado en la descripción de la pieza individual. Se descartan conjuntos y se distingue «como nuevo» de «sin estrenar con etiqueta». Refurbish Kleidung solo aporta segunda mano.
- Rewear comprueba la marca de la variante, el estado y las existencias. Orarua exige etiqueta y coincidencia de talla entre descripción y variante.
- Base, Stateside y WOW Concept se filtran por fabricante. [BeyondBrands](https://beyondbrands.shop/) vende excedentes en USD. La app muestra la moneda original y advierte que su [política de envío](https://beyondbrands.shop/policies/shipping-policy) solo detalla el Líbano. No se presupone entrega en España.
- Los conectores están en [directCatalog.ts](../apps/mobile/src/lib/directCatalog.ts) y [shopBrands.ts](../apps/mobile/src/lib/shopBrands.ts). Las webs oficiales siguen accesibles desde cada marca.

Muestra para España del 21 de diciembre de 2026. Se agotaron los cursores anteriores de Shop y se consultaron hasta cinco páginas por fuente adicional, sin imponer ese límite en la app. Cada fila cuenta fichas disponibles con imagen y precio, sin duplicar tallas. Las cifras dependen del inventario y de los índices de búsqueda del momento.

| Marca | Antes, nuevas | Ahora, EUR | Outlet, USD | Ahora, total sin segunda mano |
|---|---:|---:|---:|---:|
| Zara | 13 | 67 | 16 | 83 |
| Bershka | 0 | 6 | 31 | 37 |
| Pull&Bear | 0 | 3 | 12 | 15 |
| Mango | 2 | 18 | 0 | 18 |
| Nike | 17 | 272 | 5 | 277 |
| Adidas | 12 | 372 | 4 | 376 |
| Total | 44 | 738 | 68 | 806 |

La comprobación incluyó una ficha por fuente y marca con resultados, y una URL de imagen por marca y moneda disponible. El recuento no certifica el estado físico, la autenticidad, la entrega ni la disponibilidad de todas las tallas.

- La tarjeta refleja una variante del listado. Las opciones de talla no garantizan existencias. La ficha consulta de nuevo el producto y mantiene las demás opciones al cambiar una. Solo confirma una combinación si coinciden producto, vendedor y opciones. Los gastos de envío y la compra se consultan en la tienda.
- Shop y las tiendas consultadas mediante Shopify reciben las búsquedas enviadas, identificadores públicos y opciones de producto. Las fotos proceden del CDN de Shopify. El cliente no adjunta la sesión de DressIt, el armario ni fotos del usuario. La caché de consultas de Shop se excluye de la persistencia y las fotos usan la caché en memoria. La consulta no importa productos ni concede derechos para reutilizar las imágenes.
- Para ampliar el directorio, verifica el dominio y el identificador con `search_catalog`, repite la búsqueda por vendedor y valida `get_product` con las opciones devueltas. Añade la URL pública a `storefronts` y la consulta verificada a `liveStores` en [el directorio móvil](../apps/mobile/src/lib/storefronts.ts). Si la tienda no devuelve artículos propios se conserva solo la web.

## Archivo y ofertas indexadas en el servidor

Corte de staging del 18 de diciembre de 2026. [Panel filtrable](catalogo.html) · [Matriz con permisos y periodos](coverage-es.csv) · [Código de los adaptadores](../services/api/src/modules/catalog/sources).

## Qué se puede buscar

En Tienda, abre **Explorar el archivo** o **Búsqueda avanzada**. También se llega desde Añadir prenda. Prueba «Nike Shox R4», «1978.175.2» o «Adidas 1972». En Filtros, **Con foto** limita la selección a prendas con fotografía autorizada. **Por significado** activa la búsqueda vectorial. Si el modelo está frío, tarda más que la búsqueda de texto. En la ficha puedes guardar, combinar y confirmar la importación al armario. Para las fichas sin clasificación hay que indicar el tipo de prenda.

| Indicador de staging | Resultado |
| --- | ---: |
| Fichas con identificador de objeto distinto | 8.830 |
| Ofertas activas de tiendas | 0 |
| Atribuciones de fabricante, diseñador o casa | 1.031 |
| Marcas prioritarias con alguna ficha | 26 de 120 |
| Fichas atribuidas a esas 26 | 2.508 |
| Imágenes distintas descargadas para calcular su vector | 304 |
| Fotos de las 120 prioritarias | 1 |
| Vectores de texto distintos para las 8.830 fichas | 6.622 |

La [colección de The Met](https://www.metmuseum.org/es/hubs/open-access) documenta objetos históricos. La referencia es el número de inventario del museo. La fecha describe la pieza y puede ser aproximada. No demuestra distribución en España ni disponibilidad en tiendas. Las filas «otra atribución» incluyen talleres e individuos. Se conserva la primera atribución a casa, fabricante o autor material, con un conjunto limitado de diseñadores acreditados en solitario y alias revisados. Los créditos originales permiten auditar cada asociación. Por ejemplo, Gianni Versace se mantiene separado de Versace. Los nombres que coinciden con una prioridad son una medida de cobertura parcial, sujeta a posibles homónimos.

El [CSV del museo](https://github.com/metmuseum/openaccess) aporta datos CC0. Para las fotos se cruza con [el índice de imágenes publicado por el museo](https://huggingface.co/datasets/metmuseum/openaccess/blob/main/README.md) por ID y número de inventario, comprobando dominio público y origen de la URL. La consulta individual se detuvo ante un HTTP 403. No se copian fotos a R2 ni se muestran logos. La imagen del armario queda enlazada a su origen y puede dejar de estar accesible. La matriz conserva fechas discontinuas y la última carga en UTC. Una fila pendiente tiene cero registros. Ninguna fuente acredita una colección comercial completa.

## Selección y acceso en España

Las prioridades combinan la petición inicial, la presencia en directorios españoles, los grupos comerciales y la información publicada de compradores. Hay 120 marcas candidatas y 7 distribuidores. [Worldpanel recogido por Modaes](https://www.modaes.com/empresas/el-low-cost-asienta-su-reinado-en-espana-primark-lefties-y-shein-aranan-compradores) respalda la prioridad de varias cadenas. [BrandZ](https://www.kantar.com/Campaigns/BrandZ/Spain) mide valor de marca. Ninguna serie consultada proporciona una clasificación homogénea por compradores de las 120 marcas. El orden del registro no representa un ranking.

Se encontraron 79 de las marcas en uno o varios directorios de El Corte Inglés o Zalando, incluyendo líneas deportivas. La columna de evidencia remite a las fuentes siguientes. Un directorio, una web de marca o una página de grupo solo acredita la mención o presencia que figura allí. Los dominios son candidatos. La [auditoría previa de 21 comercios](research/integraciones-comerciales.md) y las [vías comerciales](comercios.md) recogen los accesos investigados. Falta confirmar individualmente las condiciones de acceso de los demás. No se autoriza extracción ni uso de fotografías comerciales por encontrar una página pública.

- [ECI mujer](https://www.elcorteingles.es/moda-mujer/marcas/)
- [ECI hombre](https://www.elcorteingles.es/moda-hombre/marcas/)
- [ECI deportes](https://www.elcorteingles.es/deportes/marcas/)
- [ECI infantil](https://www.elcorteingles.es/moda-infantil/marcas/)
- [Zalando](https://www.zalando.es/marcas/)
- [Worldpanel](https://www.modaes.com/empresas/el-low-cost-asienta-su-reinado-en-espana-primark-lefties-y-shein-aranan-compradores)
- [Inditex](https://www.inditex.com/itxcomweb/api/media/35ce364e-3fbd-4d0c-9342-c89264f930a8/Cuentasconsolidadasprimersemestre2025.pdf?t=1773393113466#page=11)
- [Tendam](https://www.tendam.es/historia/)
- [Decathlon](https://saladeprensa.decathlon.es/wp-content/uploads/2019/11/marcas_web.pdf#page=1)
- [Calzedonia Group](https://www.calzedoniagroup.com/mediaObject/images/report-sostenibilita/Sustainability-report-2022---calzedonia-group/original/Sustainability%2Breport%2B2022%2B-%2Bcalzedonia%2Bgroup.pdf#page=4)
- [H&M Group](https://hmgroup.com/about-us/markets-and-expansion/)
- [Modaes](https://www.modaes.com/global/back-stage/the-2026-fashion-map-spains-fashion-kings)
- [Kiabi](https://www.kiabi.es/tiendas.html)
- [C&A](https://www.c-and-a.com/stores/es-es/index.html)
- [Uniqlo](https://faq-es.uniqlo.com/pkb_Home_UQ_ES?fs=RelatedArticle&id=kA0Vh0000001MEG&l=es)
- [Patagonia](https://eu.patagonia.com/es/es/store-locator/)
- [Purificación García](https://purificaciongarcia.com/es/es/legal-es)
- [Yamamay](https://www.yamamay.com/es-es/pages/condiciones-de-venta)
- [Rip Curl](https://eu-help.ripcurl.com/en/support/solutions/articles/51000530429-can-i-have-my-order-shipped-internationally-)
- [LVMH](https://www.lvmh.com/en/our-maisons/fashion-leather-good)
- [Hermès](https://www.hermes.com/es/es/find-store/espana/madrid/)
- [Yves Saint Laurent](https://www.ysl.com/es-es/stores/calle-serrano-70-31162)
- [Brooks Brothers](https://www.brooksbrothers.eu/es-es/)
- [Hoss Intropia en Tendam](https://www.tendam.es/marcas/hoss-intropia/)

## Fuentes, permisos y operación

El servidor aprovecha Cloudflare Workers, Containers, R2 y PostgreSQL en Neon, que sustituyó a Supabase en [la migración del proyecto](neon.md). Se usa el servicio de visión existente con Marqo FashionSigLIP y pgvector. No se ha añadido un servicio de pago.

1. Para oferta actual, la primera vía es una cuenta aprobada de [Awin](https://help.awin.com/developers/docs/product-feed-publisher-guide-intro) con permisos de los anunciantes o [Rakuten](https://developers.rakutenadvertising.com/guides/product_search). Se conservan CJ y Tradedoubler. [Altas y nombres de secretos](conectar-tiendas.md). Awin descubre los feeds de anunciantes activos con correspondencia conocida. [Admitad](https://support.mitgo.com/hc/en-us/articles/33313608414226-Product-feed-what-it-is-and-how-to-export-it-for-your-website) permite exportar CSV y XML en programas con feed. [Daisycon](https://faq-publisher.daisycon.com/hc/en-us/articles/204990231-How-to-use-Daisycon-s-product-feeds) exige aprobación del medio por campaña. Ambas vías requieren un feed compatible autorizado o un futuro adaptador. No hay cuentas comerciales conectadas en este despliegue.
2. Para entregas directas, configurar **CATALOG_FEEDS** como secreto del Worker con una matriz JSON. Cada entrada requiere `retailer` único de hasta 40 letras minúsculas, dígitos o guiones bajos, `name`, `website` y `url` HTTPS, y `grant` con el identificador del acuerdo. Reservar `met_archive` al museo. `images` vale false por defecto. Activarlo solo si el permiso cubre la presentación, el uso en el armario y el procesamiento visual. `archiveDays` va de 0 a 3650 y exige derecho de conservación para todos los campos e imágenes. `mode` por defecto es `delta`. Solo un catálogo completo debe declarar `snapshot`. El identificador del acuerdo lo verifica el operador, el software comprueba que exista. La retirada de un permiso requiere retirar también las fichas y referencias afectadas. Borrar la credencial por sí solo no revoca los datos existentes.
3. Los formatos comerciales son XML RSS/Atom, CSV, TSV o JSON plano con campos de [Google Merchant](https://support.google.com/merchants/answer/7052112), incluidos id, title, link, brand, gtin, mpn, item_group_id, size, color, material, price, availability, image_link y los campos opcionales season y collection. El límite del lector genérico es 25 MB. Para fuentes mayores hace falta segmentación. Las variantes conservan talla, SKU y GTIN. La coincidencia entre ofertas requiere GTIN válido de producto. Las ofertas sin identificador fiable quedan separadas.
4. En staging el Worker programa la sincronización a las **04:37 UTC**. Se protege `POST /internal/catalog/sync` con **CATALOG_SYNC_TOKEN** aleatorio en los secretos. El Worker impide el acceso público a rutas internas. Las instancias de API se seleccionan con `API_INSTANCE` para permitir que una versión anterior termine las solicitudes durante cambios de imagen. Cambiar este valor al desplegar una imagen que deba entrar en servicio inmediatamente. Los límites de gasto existentes se mantienen.
5. La tarea agrupa por proveedor y tienda, escribe lotes de 400 y evita repetir observaciones sin cambios. Un fallo, una fuente vacía o una descarga marcada parcial impiden inferir retiradas de ese lote. Solo los cortes completos retiran ausencias. Se ocultan al expirar y se purgan en el mantenimiento posterior. Una reaparición con la misma clave recupera la ficha conservada. Las redes con cliente HTTP limitado reintentan errores transitorios. El lector genérico se reintenta en la siguiente ejecución. La tarea completa hasta 128 textos y 10 URLs pendientes por ejecución. La primera indexación se adelantó con el modelo local. Es una cola de trabajo acotada por consulta, sin servicio de colas independiente. Escalar a millones requiere validar tiempos, caudal de vectores y paginación.
6. El [flujo de GitHub](../.github/workflows/deploy-cloud.yml) inicializa una base vacía y prepara una actualización mensual desde ambas publicaciones del Met el día 1 a las 03:13 UTC. Requiere que el flujo esté en la rama predeterminada, `CLOUD_DEPLOY_ENABLED=true` y los secretos del entorno. La rama local aún no lo activa. Si el volumen desciende inesperadamente, el flujo falla antes de publicar. Se conservan metadatos CC0 anteriores y se actualizan permisos de fotos al renovar el índice.
7. `GET /internal/catalog` en la API interna devuelve ejecuciones recientes y cobertura, con la protección de `METRICS_TOKEN` en producción. Los errores generan registros y fallos del cron. El [panel HTML](catalogo.html) es una instantánea sin credenciales, no un monitor en vivo. No hay avisos a terceros. Desde la raíz, con Node 24 y las variables de base correspondientes, se puede reproducir el proceso.

```sh
node services/api/src/db/migrate.ts
node services/api/scripts/index-archive.ts --initial
node services/api/scripts/index-vectors.ts 128 10
node services/api/scripts/catalog-coverage.ts
```

## Decisiones de búsqueda

El buscador anterior consultaba productos vigentes. Se añadieron alcance de archivo, texto completo en español, trigramas, claves de variante, fechas relativas, precios en euros y filtros. La corrección es aproximada. La búsqueda semántica compara texto con texto. No hay reconocimiento independiente de logotipos ni garantía de distinguir colecciones o colores por foto. El hash solo indica identidad de archivo. La compra de una pieza histórica se bloquea también en el servidor. La app usa Expo y controles SwiftUI en iOS, manteniendo las pantallas y la navegación de React Native. Las búsquedas recientes y guardadas son locales y se limpian al cerrar sesión.

El asistente usa el armario y las preferencias para reordenar un conjunto limitado de candidatos, sin comisión como señal. Las prendas confirmadas pasan por el servicio habitual del armario, disponible para combinaciones y calendario. No se validó una recomendación de compra con inventario vivo ni una conversación completa sobre todas las consultas propuestas.

- [Crawlee](https://github.com/apify/crawlee), [Scrapy](https://github.com/scrapy/scrapy) y [scrapy-playwright](https://github.com/scrapy-plugins/scrapy-playwright) sirven para automatizar la extracción. No conceden derechos de reutilización. [Wayback](https://github.com/internetarchive/wayback) permite localizar capturas. Tampoco acredita derechos sobre catálogos archivados. Las importaciones por enlace siguen siendo privadas. En segunda mano, [eBay](https://developer.ebay.com/api-docs/buy/static/buy-requirements.html) requiere acceso de producción. No se activó una fuente sin acuerdo.
- [FashionCLIP](https://github.com/patrickjohncyh/fashion-clip) es una alternativa al modelo instalado. [DeepFashion2](https://github.com/switchablenorms/DeepFashion2) y [Fashionpedia](https://github.com/cvdfoundation/fashionpedia) no se usaron como inventario comercial ni para redistribuir fotos. [Smithsonian](https://www.si.edu/openaccess/faq) permite estudiar otra ampliación con medios CC0 individualizados.
- [pgvector](https://github.com/pgvector/pgvector) mantiene datos y vectores en la misma base. [Qdrant](https://github.com/qdrant/qdrant) y [Meilisearch](https://github.com/meilisearch/meilisearch) supondrían replicar parte del índice y operar servicios adicionales. No hay mediciones que justifiquen migrar.

## Comprobaciones del 18 de diciembre

Las páginas del museo, las referencias de inventario y las etiquetas de archivo se contrastaron en los ejemplos enlazados. Las pruebas de ingestión con productos sintéticos se ejecutan únicamente con PostgreSQL de pruebas. No se mezclan con el archivo ni con las métricas de staging.

| Caso solicitado | Resultado |
| --- | --- |
| Zara actual y retirada | Los dos filtros devolvieron cero. Pendiente de fuente. |
| Pull&Bear por fotografía | Cero fichas con foto. Sin prueba de identificación. |
| Bershka por descripción | «Chaqueta marrón efecto piel» con marca devolvió cero. |
| Mango por filtros | Beige y hasta 50 € devolvió cero. |
| Levi’s por referencia | [Vaqueros de 1978](https://www.metmuseum.org/art/collection/search/92173), 1978.175.2, en primera posición. Es un número del museo, no demuestra el modelo 501. |
| Adidas por fotografía | [Zapatillas de 1972](https://www.metmuseum.org/art/collection/search/116104), 1975.102a, b, localizadas por texto. Sin foto con permiso para verificar identificación. |
| Nike de temporadas anteriores | [Shox R4 de 2000](https://www.metmuseum.org/art/collection/search/84167) y [zapatillas de 1996](https://www.metmuseum.org/art/collection/search/79555) en primera posición. |
| El Corte Inglés multimarca | El filtro de tienda devolvió cero. Los directorios solo se usaron para investigar la distribución. |
| Prenda antigua | [Abrigo atribuido a Brooks Brothers](https://www.metmuseum.org/art/collection/search/91909), C.I.62.1, 1860–65. Verificados enlace, bloqueo de venta, guardado, nombre editado, talla M, foto, lana y seda, registro de uso y aparición en el calendario de un tester desechable. No se ha verificado una compra personal de hace años. |
| Mismo producto en varias tiendas | Prueba automatizada con dos ofertas controladas, GTIN, tallas, cambios de precio, retirada y reaparición. Sin caso comercial real. |

### Cómo repetir las mediciones

- `SMOKE_ARCHIVE=1 SMOKE_FULL=0 node scripts/cloud/smoke.mjs` crea y elimina testers de prueba en staging. Comprueba acceso, aislamiento, R2, autocompletado y rutas internas. El [banco de texto](../services/api/scripts/bench-archive.ts) repite en serie seis consultas veinte veces. El reloj mide HTTPS hasta leer la respuesta JSON con la API activa. Excluye el arranque del contenedor, la carga de imágenes y el cálculo semántico.
- `node scripts/cloud/catalog-flow.mjs` comprueba los huecos, mide veinte consultas semánticas, añade el abrigo al armario de un tester temporal, comprueba el calendario y compara la foto idéntica con 304 candidatos. Elimina la cuenta al terminar.
- `node services/api/scripts/bench-visual.ts`, con conexión al catálogo y al servicio de visión local, toma veinte fotos CC0 espaciadas por ID. Verifica el hash del original, reduce el ancho a un máximo de 400 píxeles y recomprime en JPEG con calidad 72. Después de segmentación y búsqueda por vector sin coincidencia por hash, 19 de 20 quedaron en primera posición y 19 de 20 entre las primeras cinco. Falló 2009.300.3107a–c. Esto solo mide recuperación de una misma fotografía con cambios de resolución y compresión.
- Pasaron 309 pruebas de API, 22 de Cloudflare y 173 de móvil. El lint del móvil ejecuta TypeScript. Se verificó en el simulador iPhone 17 Pro la navegación por Tienda, el archivo y el resultado de Nike Shox. El flujo de calendario se verificó por API. Falta la prueba física en iPhone.
- Se ajustó la prueba de foto de estudio para admitir una vista previa final ya publicada del gorro correcto. Sigue rechazando la vista previa descartada del abrigo. Jest se ejecutó en serie con salida forzada.

La primera medición semántica de 20 peticiones dio p95 de 31,9 s. La primera carga de modelos llegó a superar dos minutos. Para consultas con coincidencias indexadas, la versión final combina la coincidencia de texto con la distancia al promedio de hasta 48 vectores del mismo modelo. Para un fichero idéntico reutiliza el vector almacenado. Una consulta libre sin coincidencias o una foto nueva aún requiere ejecutar el modelo. No se ha medido concurrencia ni rendimiento con millones de fichas.

### Resultado final en staging

La versión de Cloudflare `1caa1393-3e44-44fe-947d-e2a93939d6ba` pasó los 24 controles del 18 de diciembre y la prueba de armario, foto y calendario. Los testers desechables se eliminaron al terminar. La comprobación inicial de arranque de la API tardó 17,2 s y se mide por separado.

| Peticiones HTTPS secuenciales con el índice cargado | p50 | p95 | Máximo |
| --- | ---: | ---: | ---: |
| Texto, 6 consultas × 20 repeticiones | 85 ms | 156 ms | 360 ms |
| Semántica con ejemplos indexados, 4 consultas × 5 repeticiones | 147 ms | 218 ms | 232 ms |

Las seis consultas de texto devolvieron la referencia esperada en primera posición en los 120 intentos. En la primera repetición de «vestido de fiesta», «zapatillas», «vaqueros» y «abrigo de lana» los tres primeros títulos de cada consulta correspondieron a su tipo de prenda. El p95 inferior a un segundo solo se ha demostrado en esta muestra, con coincidencias ya indexadas y sin carga de imagen. Las consultas abiertas que requieren inferencia y el inicio en frío pueden tardar minutos.
