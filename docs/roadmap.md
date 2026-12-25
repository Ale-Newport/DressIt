# Roadmap

Estado a 2026-12-25. ✅ hecho y probado · 🟡 parcial · ⏳ pendiente.

## Fase 1 — Investigación y arquitectura ✅
Tecnologías y licencias ([research/stack-tecnologico.md](research/stack-tecnologico.md)), competidores
([research/competidores.md](research/competidores.md)), integraciones comerciales verificadas
([research/integraciones-comerciales.md](research/integraciones-comerciales.md)), arquitectura, modelo de
datos y ADRs.

## Fase 2 — App y armario digital
- ✅ Backend, base de datos con RLS, autenticación, preferencias, consentimientos, exportación y borrado.
- ✅ Subida de fotos (EXIF eliminado), pipeline asíncrono, revisión, lote, duplicados (exactos, casi
  idénticos, similares), organización, estadísticas, coste por uso, espacios, etiquetas, edición masiva.
- ✅ Visión: detección multi-prenda, recorte sin fondo, atributos con confianza y abstención, colores CIELAB, embeddings 768-d, OCR; evaluado con fotos reales ([vision.md](vision.md)).
- ✅ Recorte en el iPhone (iOS 17, `VNGenerateForegroundInstanceMaskRequest`) para previsualizar antes de subir; el definitivo lo hace el servidor. ⏳ En Android.
- ✅ Foto de estudio de cada prenda, con vista previa en segundos ([foto-catalogo.md](foto-catalogo.md)).
- ✅ Las fotos a medio subir se retoman al volver a abrir la app.
- 🟡 App móvil: ver [mobile.md](mobile.md).

## Fase 3 — Outfits y recomendaciones ✅
Motor de compatibilidad, generador, perfil personalizado, meteorología del día completo, recomendaciones
diarias, calendario, historial, feedback y aprendizaje, planificador con conflictos y semana sugerida,
viajes con cápsula y lista de equipaje.

## Fase 4 — Tiendas reales
- ✅ Importación por enlace (medida: 4 tiendas operativas desde servidor), captura en dispositivo
  (contrato y extracción), tickets/correos/etiquetas/EAN, lista de deseos, simulación antes de comprar,
  enlaces auténticos y de afiliado identificados, pipeline de feeds autorizados con frescura de precios.
- ✅ Prendas de 230 tiendas dentro de la app, consultadas en vivo ([catalogo-universal.md](catalogo-universal.md)).
- ⏳ Catálogos autorizados en el servidor (recomendaciones y búsqueda por foto): requieren aprobación (Awin: Decathlon ES, adidas ES, Nike; Rakuten: Mango;
  acuerdo con Inditex). En cuanto haya credenciales: `catalog:ingest`.
- ⏳ Adaptador eBay Browse (segunda mano) tras obtener licencia de producción.

## Fase 5 — Funciones avanzadas
- ✅ Estilista conversacional (reglas + herramientas reales), búsqueda visual sobre catálogos
  autorizados (pgvector), analítica del armario, viajes.
- ⏳ LLM opcional para el asistente con consentimiento `ai_assistant_external`.
- 🟡 Evaluación del ranking: hay un banco repetible de casos escritos a mano
  ([recomendaciones.md](recomendaciones.md#medida-de-calidad-2026-12-25)); falta calibrar los pesos con datos reales.
- ✅ Probador virtual sobre el avatar, siempre etiquetado como imagen de IA y nunca como simulación de talla
  ([probador-virtual.md](probador-virtual.md)).

## Fase 6 — Lanzamiento
- ✅ Tests (motor, API unitarios e integración contra PostgreSQL real), CI, Docker, documentación.
- ✅ Entorno de pruebas en la nube ([cloud.md](cloud.md), [neon.md](neon.md)) y builds de TestFlight ([testflight.md](testflight.md)).
- ✅ Suscripción Premium con RevenueCat implementada ([suscripciones.md](suscripciones.md)); en pruebas está abierta a todos.
- ⏳ Producción en la nube, revisión y textos legales, plan comercial meteorológico, pentest externo y ficha de la App Store.
