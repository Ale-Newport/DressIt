# Changelog

All notable changes to DressIt are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Photos survive the app being closed**: a photo being added is kept on the phone and picked up on the
  next start until its garment is in the wardrobe.
- **A repeatable measure of the stylist** (`pnpm --filter @dressit/stylist-engine quality`): 90 pairs of
  outfits and 20 rules (`docs/recomendaciones.md`).

- **Max-quality studio photos** (December 2026, optional). In Perfil → Fotos de catálogo a user can choose
  «Máxima calidad»: the final studio photo of each new garment is then made by Qwen-Image-Edit-2511 (GGUF
  Q4_K_M + Lightning 4 steps, in ComfyUI on the same Mac) instead of FLUX.2 klein. One garment can also be
  made again this way from its catalogue-photo card. This was the best quality measured against ALTA, but it
  takes minutes, not seconds: about 5 min per photo (4.3-6.5 min measured) from upload to final photo
  through the API on this Mac (`docs/evidence/alta-benchmark-2026-12.md`, §6). The express preview appears
  within seconds unless a max-quality photo is being drawn: while Qwen works, everything that needs the MLX
  server waits, including other users' previews and standard photos. A standard photo under way is not cut
  by a max-quality one: the MLX server keeps taking calls for up to 2 minutes once a Qwen photo is waiting,
  and hands the GPU over after 20 s without MLX work (between an attempt and its retry, the vision check
  runs on the CPU for 10-20 s). Max-quality photos run one at a time in a queue of their own
  (`catalog-photo-max`), so they never hold the standard photos' slots. A Qwen photo that fails a serious
  check, or a ComfyUI that does not answer, falls back to klein, and the app says so; after a timeout or any
  failure (a missing model, say) ComfyUI is not offered for 15 minutes. ComfyUI (~22 GB) and the MLX server
  (~36 GB) do not fit in memory together: the API gives the GPU to one at a time (`catalog-photo/gpu.ts`),
  and each frees its models before the other starts (MLX `POST /v1/release`; ComfyUI `/free`, waiting until
  its memory is really freed). Photos sent to ComfyUI go to its temp folder and are blanked as soon as the
  API has the result. The Mac hosts ComfyUI as `com.dressit.comfy`; on a Mac that already runs the services,
  `scripts/hosting/dressit-host.sh install comfy mlx` adds it (a plain `install` also reinstalls the tunnel,
  which changes the quick-tunnel URL).

- **Catalogue photo** (`docs/foto-catalogo.md`), replacing the studio photo. A home photo
  (wrinkled T-shirt on a bed, folded jeans, a worn jacket…) becomes a professional product photo,
  not just a cut-out:
  1. **Official photo first.** Reverse image search with the garment crop and with the whole photo,
     plus brand, label text and reference codes read by OCR:
     - Google Lens through SerpApi (direct upload, Spain/Spanish);
     - Google Cloud Vision Web Detection;
     - Lykdat;
     - FashionSigLIP over the authorised catalogues.

     The top candidates are downloaded (SSRF-safe), their store pages read when allowed, and each photo
     compared with the user's garment. A match is **exact** only with a close photo AND independent
     evidence (brand or reference on the label, the same image online, or two engines agreeing).
     Otherwise it is a **possible** match, shown with its doubts. Licensed photos are copied; photos
     found on the web are shown by reference from the store (never copied) with attribution
     (`OFFICIAL_PHOTO_WEB_IMAGES`).
  2. **Otherwise an AI packshot** (FASHN Agent Images → fal.ai Qwen-Image-Edit-2511 → our ComfyUI with
     Qwen-Image-Edit-2511, in that order of preference). It is generated from the user's photo on a new
     4:5 canvas with the owner's base prompt plus per-category instructions: sleeves symmetric, legs
     extended, collars and lapels in place, ghost mannequin for coats and dresses, product shots for
     shoes and bags.
  3. **Automatic check** (vision `POST /v1/catalog/check`), independent of how the garment is laid out:
     - presentation: plain background, whole garment, mirror symmetry, no tilt, one item, zero-shot
       "neat packshot" vs crumpled/folded/worn;
     - fidelity: type, FashionSigLIP, colour palette EMD after aligning lightness, plain vs patterned,
       LBP texture, label text.

     Failures are retried with corrections (up to 3 attempts, the last one with the fallback model),
     then the user is asked, with the reasons. A garment cut by the frame asks for another photo first.
  4. The app shows **original / official / generated** in the review queue and on the garment, and the
     user chooses; their photos are always kept.

  Asynchronous queue `catalog-photo`, per-photo response cache (30 days), per-user daily limits, a
  monthly budget across paid providers and per-job cost. New consent «Buscar mis prendas en Internet».
  Evidence with 8 real conditions and the app in the iOS Simulator in
  `docs/evidence/foto-catalogo-2026-11-24.md`. Fixed during the evaluation:
  - a packshot dressed as an outfit (an invented pair of trousers) is now rejected;
  - sunlit glare no longer counts as a lost colour;
  - the generator sees the whole photo when it holds one garment;
  - giving up on a slow ComfyUI prompt no longer interrupts other users' work.

- **Apple Intelligence on the iPhone** (local native module `dressit-intelligence`, all on device):
  the assistant's request is read by Apple's on-device model and sent as a grounded hint
  (`deviceIntent`); a wardrobe summary in Statistics; "Describe with Apple Intelligence" on a
  garment (iOS 27); instant background-removal previews with Vision while uploading. A switch in
  Privacy turns it off. Evaluation and limits in `docs/evidence/apple-intelligence-2026-11-24.md`.
- **Official catalog sources** (`services/api/src/modules/catalog/sources/`): adapters for Awin
  (feed list discovery + Enhanced JSONL API), Rakuten Advertising Product Search, Tradedoubler
  Products API and CJ Product Feed GraphQL, written against each network's public docs, with
  documented rate limits, `Retry-After` handling and `feed`/`api` provenance. Each one stays
  disabled until its credentials are set, and `GET /v1/retailers` reports `catalogSources` per store
  (`pending_credentials`, `configured`, `operational`, `error`, `unsupported`). New stores with
  verified programmes (Lefties, Bimba y Lola, JD Sports, Foot Locker, Sprinter…), an updated matrix
  in `docs/comercios.md` and a step-by-step guide for the owner in `docs/conectar-tiendas.md`.

- ~~Studio photos with generative AI~~ (from the cutout, same silhouette): replaced by the catalogue
  photo above.
- **Your avatar**: an optional onboarding step and *Perfil → Tu avatar* take a face and a
  full-body photo (own consent, "they are mine" and "I am 18+" confirmations); outfits can then
  be rendered on the user, shown next to the real outfit. Withdrawing the consent deletes the
  photos and every render. Every generated image is labelled in the app and in its EXIF
  (EU AI Act art. 50). Setup, models, measurements and limits in `docs/generacion-imagenes.md`.
- **Multi-garment virtual try-on** (`services/tryon`, FASHN VTON v1.5, Apache-2.0): the user's
  saved avatar is dressed one garment at a time — bottom or dress, then base, mid and outer layers —
  and shoes plus one accessory are added in a last Qwen-Image-Edit pass. The first garment of each
  body region replaces what the photo shows there (clothing mask from Sapiens2 body parsing, not
  FASHN's non-commercial parser); later layers are dressed over it. Every step is cached, so
  changing one garment only redoes the steps after it. Progress ("Paso 2 de 4 · Probando: …") is
  shown in the app, and the one-pass method stays available to choose.
- **Persistent avatar images**: the user's own full-body photo cut out on a studio background
  (grey, white, beige or their own), plus optional generated three-quarter and side views
  (Multiple-Angles LoRA), saved once and reused by every try-on; a new body photo replaces them.
- **Fidelity of worn garments**: try-on results are parsed (Sapiens2) and each visible garment is
  checked against the real one (FashionSigLIP similarity and CIEDE2000); renders that changed a
  garment are discarded with the reason in Spanish.
- **Detail fidelity for studio photos** (`POST /v1/compare` in the vision service): shape IoU,
  colour per zone on a 12×12 grid and texture SSIM after alignment. It now rejects a studio photo
  that changed the buttons, which the global embedding let through (`docs/evidence/catalogo-2026-11-24.md`).
- **Manual cutout correction**: "Corregir recorte" on a garment or on a detection in review; the
  user taps "es prenda" / "no es prenda" points on the original photo and SAM 2.1 re-segments it;
  "no es prenda" points also remove thin strands (hair, fingers) near them. Previous cutouts are
  kept in the garment's gallery.
- ~~Official store photo from connected catalogues~~: now part of the catalogue photo search.
- **Upright correction** of tops, bottoms, dresses and coats photographed at an angle (symmetry
  search, ±25°).

### Fixed

- **Store builds no longer ask for the local network**: expo-dev-client's keys for finding development servers
  stayed in the app's Info.plist. They are removed in `app.config.ts`, and `testflight.sh` refuses to export an
  app that carries them.
- **Seen in the simulator**: notices are shown above an open sheet (they were hidden behind it); a planned look
  whose garments have no photo is drawn as silhouettes instead of an empty space; sheets no longer leave an empty
  strip under them; the wardrobe summary no longer opens with «Soy estilista»; and with very large text the
  wardrobe, shop, outfits, statistics and «Hoy» stack instead of cutting words.

- **About 60 faults across the app's screens** (December 2026), found by testing each flow with failed
  requests, slow answers, repeated taps and VoiceOver: repeating calendar events lost all but one date, the
  import browser could show another site's address, "1.299" was read as 1,30 €, a product without a detected
  type could not be saved, 12-digit barcodes were not recognised, and very large text was cut off.
- **Recommendations**: breaches of the 20 rules went from 264 in 1,350 outfits to 54 in 1,323.
- **Fast try-on**: long trousers drawn short or doubled are now caught in 21 of 22 cases (10 before) and
  drawn again, with none of 23 good pictures rejected.
- **Main colour on import**: 46-47 of 47 photos (36 with the pixels alone).
- **Security**: requests without a valid session no longer wake the cloud API, one user can no longer hold
  every database connection, and deleting content no longer gives the month's quota back
  (`CONDOM-REPORT.md`).
- An imported product added to the wardrobe leaves the wishlist, and a price in another currency is no longer
  kept as the euros paid.
- The in-process job queue (used by the hosted Mac) ran catalogue photos one at a time and ignored
  `CATALOG_PHOTO_CONCURRENCY`; it now runs them two at a time, in order.
- After an API restart, catalogue jobs that had waited more than 2 hours in the queue without starting were
  closed as failed; now only interrupted jobs that were running are.

### Changed

- **Dependencies** (December 2026): Expo 58.1 with the versions it asks for, React Native 0.88.2, Fastify,
  sharp, wrangler, Vite, the vision service's libraries and the GitHub Actions. Held back: Node 26 (its image
  has no `corepack`), Reanimated 4.8 and Gesture Handler 3.5 (Expo 58 asks for earlier ones).
- **Flat lays at real-world scale**: a shared composer (`composeFlatLay`) places the outer layer
  over the bottom and accessories and shoes in a side column, using each cutout's real proportions
  and typical garment sizes, without overlaps, for whatever canvas size the app draws.
- **Garment photos**: cutouts are shown whole with breathing room and a soft shadow that follows
  their outline (iOS) in the wardrobe, outfits, garment detail, builder and review queue.

## [0.1.0] - 2026-11-24

First public version.

### Added

- **Mobile app (iOS/Android, Expo SDK 58)** in Spanish: sign-up and 8-step
  onboarding, wardrobe with search, filters, bulk edit, spaces and statistics,
  photo capture from camera or gallery in batches with a review queue, store
  link import and in-app page capture, daily outfits with swap and feedback,
  planner, trips, Discover, conversational stylist and privacy controls.
- **API** (Fastify, PostgreSQL + pgvector): row-level security on every personal
  table, rotating refresh tokens, asynchronous photo pipeline with duplicate
  detection, SSRF-safe product import with per-field provenance, Open-Meteo
  weather for the whole day, authorised affiliate-feed ingestion, purchase
  simulation, GDPR export and deletion, limited retention.
- **Recommendation engine**: deterministic outfit generation with CIELAB colour
  harmony, an ISO 9920 thermal model, a ranking model learnt from feedback, MMR
  diversity and traceable explanations; marginal-utility scoring for purchases.
- **Vision service**: garment detection, background removal, attributes with
  calibrated confidence and abstention, CIELAB colours, 768-d embeddings and OCR.
- Research, architecture decision records, a measured store-integration matrix
  and evidence for every claim in `docs/`.

### Known limitations

- No licensed retailer catalogue is connected yet: affiliate programmes must
  approve the project first. Discover says so instead of showing invented products.
- Server-side link import works for 4 of 19 measured stores; the rest are read
  from the page the user opens on their device.
- Not yet verified on a physical iPhone or on Android. See
  [`docs/limitaciones.md`](docs/limitaciones.md).

[Unreleased]: https://github.com/Ale-Newport/DressIt/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Ale-Newport/DressIt/releases/tag/v0.1.0
