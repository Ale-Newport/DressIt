# API HTTP `/v1`

Base URL local: `http://localhost:3000` (configurable con `API_PORT`). Tipos TypeScript en
[`packages/shared/src/api.ts`](../packages/shared/src/api.ts). Documentación OpenAPI generada en
tiempo de ejecución: `GET /docs` (Swagger UI) y `GET /docs/json`.

Autenticación: `Authorization: Bearer <accessToken>` (JWT, 15 min). El `refreshToken` rota en cada
uso (`POST /v1/auth/refresh`). Errores: `ApiError` con `error.code` estable y `error.message` en
español apto para mostrar.

| Método | Ruta | Cuerpo / query | Respuesta |
|---|---|---|---|
| POST | `/v1/auth/register` | `RegisterRequest` | `AuthResponse` |
| POST | `/v1/auth/login` | `LoginRequest` | `AuthResponse` |
| POST | `/v1/auth/refresh` | `{ refreshToken }` | `AuthTokens` |
| POST | `/v1/auth/logout` | `{ refreshToken }` | `204` |
| POST | `/v1/auth/apple` | `{ identityToken, rawNonce, fullName?, acceptTerms? }` | `AuthResponse` |
| POST | `/v1/auth/password/forgot` | `{ email }` | `202 { sent: true }`, exista o no la cuenta |
| POST | `/v1/auth/password/reset` | `{ email, code, password }` (código de 6 cifras) | `AuthResponse` |
| GET | `/v1/me` | – | `UserDto` |
| GET | `/v1/me/plan` | – | Plan y uso del mes ([suscripciones.md](suscripciones.md)) |
| PATCH | `/v1/me` | `{ displayName?, timezone? }` | `UserDto` |
| PUT | `/v1/me/location` | `{ name, lat, lon, countryCode }` | `UserDto` (coordenadas redondeadas a 2 decimales) |
| GET / PUT | `/v1/me/preferences` | `PreferencesDto` (PUT acepta parcial) | `PreferencesDto` |
| POST | `/v1/me/onboarding/complete` | – | `UserDto` |
| POST | `/v1/me/onboarding/restart` | – | `UserDto` |
| GET | `/v1/me/consents` | – | `ConsentDto[]` |
| PUT | `/v1/me/consents/:kind` | `{ granted: boolean }` | `ConsentDto` |
| GET | `/v1/me/style-profile` | – | `StyleProfileDto` |
| GET | `/v1/me/export` | – | JSON con todos los datos del usuario (RGPD art. 20) |
| DELETE | `/v1/me` | `{ password }` | `204` (borrado definitivo de datos y ficheros) |
| POST | `/v1/me/delete` | `{ password }` | Igual que `DELETE /v1/me` (para proxies que descartan el cuerpo en DELETE) |
| GET | `/v1/geo/search` | `?q=Madrid` | `GeoSearchResult[]` |
| GET | `/v1/home` | – | `HomeResponse` |
| GET | `/v1/garments` | `GarmentListQuery` | `Paginated<GarmentDto>` |
| POST | `/v1/garments` | `GarmentWriteDto` (requiere `category`, `subcategory`) | `GarmentDetailDto` |
| GET | `/v1/garments/:id` | – | `GarmentDetailDto` |
| PATCH | `/v1/garments/:id` | `GarmentWriteDto` | `GarmentDetailDto` |
| DELETE | `/v1/garments/:id` | – | `204` |
| POST | `/v1/garments/bulk` | `BulkGarmentUpdate` | `{ updated: number }` |
| POST | `/v1/garments/:id/status` | `StatusChangeRequest` | `GarmentDetailDto` |
| POST | `/v1/garments/:id/wear` | `WearRequest` | `GarmentDetailDto` |
| GET | `/v1/garments/:id/similar` | – | `{ items: Array<{ garment: GarmentDto, score: number, reason: string }> }` |
| GET | `/v1/wardrobe/stats` | – | `WardrobeStatsDto` |
| GET / POST | `/v1/spaces` | `{ name, kind }` | `SpaceDto[]` / `SpaceDto` |
| PATCH / DELETE | `/v1/spaces/:id` | `{ name?, kind?, position? }` | `SpaceDto` / `204` |
| GET | `/v1/tags` | – | `Array<{ id, name, count }>` |
| POST | `/v1/uploads` | multipart `file` + campo `kind: UploadKind` | `UploadResponse` |
| GET | `/v1/images/:id` | `?v=original|cutout|thumb&exp=…&sig=…` (URL firmada) | binario |
| POST | `/v1/imports/photos` | `PhotoImportRequest` | `ImportJobDto` |
| GET | `/v1/imports` | `?status=needs_review` | `ImportJobDto[]` |
| GET | `/v1/imports/:jobId` | – | `ImportJobDto` |
| POST | `/v1/imports/:jobId/detections/:detectionId/accept` | `AcceptDetectionRequest` | `GarmentDetailDto` |
| POST | `/v1/imports/:jobId/detections/:detectionId/reject` | – | `DetectionDto` |
| POST | `/v1/imports/:jobId/retry` | – | `ImportJobDto` (30 por hora) |
| POST | `/v1/imports/:jobId/accept-all` | – | `{ accepted: number, garmentIds: string[] }` |
| GET / POST | `/v1/imports/:jobId/detections/:detectionId/recut` | POST: `{ points: [x, y, 1\|0][] }` (0–1; 1 = prenda; 1–20 puntos) | GET: `ImageRefDto` de la foto original · POST: `ImageRefDto` del nuevo recorte (pasa a ser el de la detección) |
| GET / POST | `/v1/garments/:id/recut` | igual | Igual; el nuevo recorte pasa a ser la foto principal y los anteriores se conservan |
| GET | `/v1/catalog-photos/status` | – | `CatalogPhotoServiceStatusDto` (buscadores y generadores configurados, credenciales que faltan por nombre, límites) |
| POST / GET | `/v1/garments/:id/catalog-photo` | POST: `CatalogPhotoRequest` (`mode?: auto\|search\|generate`, `force?`) | `CatalogPhotoDto` (202) / `CatalogPhotoDto \| null` (el último). Ver [foto-catalogo.md](foto-catalogo.md) |
| GET | `/v1/catalog-photos/:id` | – | `CatalogPhotoDto`: estado y etapa, original, oficial verificada (evidencias), alternativas, foto generada con su control, intentos, buscadores consultados |
| POST | `/v1/catalog-photos/:id/choose` | `CatalogPhotoChoiceRequest` (`choice: official\|generated\|original`, `matchId?`, `acceptWarnings?`) | `CatalogPhotoDto` (actualiza la foto principal; las fotos del usuario se conservan) |
| GET | `/v1/generation/status` | – | `GenerationServiceStatusDto` (incluye `tryon`; `studio` = workflow de packshot instalado) |
| PUT | `/v1/garments/:id/primary-image` | `{ imageId }` | `204` |
| GET / PUT / DELETE | `/v1/me/avatar` | PUT: `AvatarProfileRequest` | `AvatarProfileDto` (con `bases`) / `204` |
| POST | `/v1/me/avatar/bases` | `AvatarBaseRequest` (`view`, `background`) | `AvatarBaseResponse` (201 frontal lista; 202 vista generada, con su trabajo) |
| POST / GET | `/v1/outfits/:id/avatar` | POST: `AvatarRenderRequest` (`baseId?`, `method?`) | `GenerationJobDto` (202, con `method` y `progress`) / `GenerationJobDto[]` |
| GET | `/v1/generations/:id` | – | `GenerationJobDto` |
| POST | `/v1/imports/link` | `LinkImportRequest` | `ImportedProductDto` |
| POST | `/v1/imports/link/capture` | `PageCaptureRequest` | `ImportedProductDto` |
| GET | `/v1/imports/link/:id` | – | `ImportedProductDto` |
| POST | `/v1/imports/link/:id/to-wardrobe` | `LinkToWardrobeRequest` | `GarmentDetailDto` |
| POST | `/v1/imports/link/:id/to-wishlist` | – | `WishlistItemDto` |
| POST | `/v1/imports/text` | `ReceiptTextImportRequest` | `ReceiptImportResult` |
| GET | `/v1/weather/day` | `?date=YYYY-MM-DD` | `DayWeatherDto` |
| POST | `/v1/outfits/recommendations` | `RecommendationRequest` | `RecommendationResponse` |
| GET | `/v1/outfits` | `?filter=saved|favorites|all` | `OutfitDto[]` |
| POST | `/v1/outfits` | `ManualOutfitRequest` | `OutfitDto` |
| GET / DELETE | `/v1/outfits/:id` | – | `OutfitDto` / `204` |
| GET | `/v1/outfits/:id/alternatives` | `?slot=bottom` | `AlternativesResponse` |
| POST | `/v1/outfits/:id/swap` | `SwapRequest` | `OutfitDto` |
| POST | `/v1/outfits/:id/feedback` | `FeedbackRequest` | `OutfitDto` |
| POST | `/v1/outfits/:id/wear` | `WearRequest` | `OutfitDto` |
| GET | `/v1/history` | `?from&to` | `UsageHistoryDto[]` |
| DELETE | `/v1/history/:id` | – | `204` (deshace un uso apuntado) |
| GET | `/v1/calendar/looks` | `?from&to` | Conjunto de cada día, puesto o planificado |
| GET / POST | `/v1/events` | `?from&to` / `CalendarEventWrite` | `CalendarEventDto[]` / `CalendarEventDto` |
| PATCH / DELETE | `/v1/events/:id` | `CalendarEventWrite` | `CalendarEventDto` / `204` |
| POST | `/v1/events/sync-device` | `DeviceCalendarSyncRequest` | `{ upserted: number, removed: number }` |
| GET | `/v1/planner` | `?from&to` | `PlannerDayDto[]` |
| POST | `/v1/planner` | `PlanWrite` | `PlanDto` |
| PATCH | `/v1/planner/:id` | `Partial<PlanWrite>` (mover = cambiar `date`/`position`) | `PlanDto` |
| DELETE | `/v1/planner/:id` | – | `204` |
| POST | `/v1/planner/suggest-week` | `SuggestWeekRequest` | `PlannerDayDto[]` |
| GET / POST | `/v1/trips` | – / `TripRequest` | `TripDto[]` / `TripDto` |
| GET / DELETE | `/v1/trips/:id` | – | `TripDto` / `204` |
| PATCH | `/v1/trips/:id/packing/:garmentId` | `{ packed: boolean }` | `TripDto` |
| GET | `/v1/catalog/suggestions` | `?q=` | Sugerencias mientras se escribe |
| GET | `/v1/retailers` | – | `RetailerIntegrationDto[]` (incluye `catalogSources[]`: estado de cada feed/API oficial, ver [comercios.md](comercios.md)) |
| GET | `/v1/catalog/search` | `CatalogSearchQuery` | `Paginated<ProductSummaryDto>` |
| GET | `/v1/catalog/products/:id` | – | `ProductSummaryDto` |
| GET | `/v1/shopping/sections` | `?sections=para_ti,completa_armario` | `ShoppingSectionDto[]` |
| GET | `/v1/shopping/gaps` | – | `WardrobeGapDto[]` |
| POST | `/v1/shopping/simulate` | `SimulationRequest` | `SimulationResponse` |
| POST | `/v1/shopping/visual-search` | `VisualSearchRequest` | `VisualSearchResponse` |
| POST | `/v1/shopping/outbound` | `{ product: { kind, id }, context?: string }` | `OutboundLinkResponse` |
| GET / POST | `/v1/wishlist` | – / `{ product: { kind, id }, note? }` | `WishlistItemDto[]` / `WishlistItemDto` |
| DELETE | `/v1/wishlist/:id` | – | `204` |
| POST | `/v1/wishlist/:id/owned` | `LinkToWardrobeRequest` | `GarmentDetailDto` (solo tras confirmar que lo posee; sale de la lista) |
| POST | `/v1/assistant/messages` | `AssistantMessageRequest` | `AssistantMessageResponse` |
| POST | `/v1/webhooks/revenuecat` | evento de RevenueCat, con su secreto en `Authorization` | – |
| GET | `/health`, `/ready` | – | estado del servicio y dependencias (en la nube el Worker no las publica) |
| GET / POST | `/internal/catalog`, `/internal/catalog/sync` | – | Estado y sincronización de los catálogos (con `METRICS_TOKEN`) |
| GET | `/metrics` | – | métricas Prometheus (latencias, errores, costes) |
