import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().default(3000),
  API_PUBLIC_URL: z.string().url().default('http://localhost:3000'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().optional(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  IMAGE_URL_SECRET: z.string().min(32, 'IMAGE_URL_SECRET debe tener al menos 32 caracteres'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./storage'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('eu-south-2'),
  S3_BUCKET: z.string().default('dressit-images'),
  /** Hard cap on the bucket's size: past it no new image is stored (R2 bills storage above its free 10 GB). 0: none. */
  S3_MAX_BYTES: z.coerce.number().int().min(0).default(0),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool,
  VISION_SERVICE_URL: z.string().default('http://localhost:8001'),
  VISION_TIMEOUT_MS: z.coerce.number().default(120_000),
  // Image generation (catalogue packshots, avatar renders) through a ComfyUI server. Empty = disabled.
  IMAGEGEN_COMFY_URL: z.string().optional(),
  /** Local studio-photo server without ComfyUI (services/imagegen/mlx, FLUX.2 klein in MLX). */
  IMAGEGEN_MLX_URL: z.string().optional(),
  IMAGEGEN_TIMEOUT_MS: z.coerce.number().default(15 * 60_000),
  /** Workflow reported as the garment-photo model in GET /v1/generation/status (the catalogue packshot). */
  IMAGEGEN_STUDIO_WORKFLOW: z.string().default('packshot-fast'),
  IMAGEGEN_AVATAR_WORKFLOW: z.string().default('avatar'),
  // Dedicated try-on service (services/tryon). Empty = only the joint (generative) method.
  TRYON_SERVICE_URL: z.string().optional(),
  TRYON_STEPS: z.coerce.number().int().min(4).max(50).default(20),
  TRYON_TIMEOUT_MS: z.coerce.number().default(10 * 60_000),
  /** Default try-on method when both are available (chosen from the benchmark in docs/probador-virtual.md). */
  AVATAR_METHOD: z.enum(['fast', 'sequential', 'joint']).default('fast'),
  // Gate on the worn garments (Sapiens2 regions vs the real garment): calibrated in docs/probador-virtual.md.
  TRYON_MIN_SIMILARITY: z.coerce.number().default(0.6),
  TRYON_MAX_DELTA_E: z.coerce.number().default(15),
  // Avatar renders: minimum mean similarity of the outfit's garments found in the render. Only a
  // filter for gross failures: on worn garments the detector is too weak to judge details (a good
  // and a wrong render both scored ~0.66 on 2026-11-24); the user judges the result next to the outfit.
  IMAGEGEN_AVATAR_MIN_SIMILARITY: z.coerce.number().default(0.5),
  // --- Catalogue photo (docs/foto-catalogo.md): reverse image search first, generative packshot second.
  /** Start the catalogue photo of every new detection automatically (false: only on request). */
  CATALOG_PHOTO_AUTO: z
    .string()
    .optional()
    .transform((v) => v === undefined || v === 'true' || v === '1'),
  /**
   * Import detection by the local vision-language model (IMAGEGEN_MLX_URL): it finds and describes each
   * garment as ONE item in the whole photo and the vision service segments its boxes; the vision
   * detector is used when it is off or unavailable.
   */
  IMPORT_VLM_DETECTION: z
    .string()
    .optional()
    .transform((v) => v === undefined || v === 'true' || v === '1'),
  /** Which photo variants are searched: the garment crop, the whole photo, or both. */
  CATALOG_SEARCH_QUERIES: z.string().default('crop,full'),
  /** Google Lens through SerpApi (https://serpapi.com/google-lens-api). */
  SERPAPI_API_KEY: z.string().optional(),
  SERPAPI_COUNTRY: z.string().default('es'),
  SERPAPI_HL: z.string().default('es'),
  SERPAPI_COST_CENTS: z.coerce.number().default(2.5),
  /** Google Cloud Vision Web Detection (https://docs.cloud.google.com/vision/docs/detecting-web). */
  GOOGLE_CLOUD_VISION_API_KEY: z.string().optional(),
  GOOGLE_CLOUD_VISION_COST_CENTS: z.coerce.number().default(0.35),
  /** Lykdat Global Search (https://apidocs.lykdat.com/). */
  LYKDAT_API_KEY: z.string().optional(),
  LYKDAT_COST_CENTS: z.coerce.number().default(1.67),
  /** Verified-match thresholds (FashionSigLIP similarity with the user's garment). */
  OFFICIAL_PHOTO_EXACT_SIMILARITY: z.coerce.number().default(0.86),
  OFFICIAL_PHOTO_POSSIBLE_SIMILARITY: z.coerce.number().default(0.78),
  /** Store photos found on the web (not in a licensed feed): link_preview = shown to the owner by
   *  reference from the store (never copied, with attribution); none = only used to identify the product. */
  OFFICIAL_PHOTO_WEB_IMAGES: z.enum(['link_preview', 'none']).default('link_preview'),
  /** Generators in order of preference; the first configured is primary, the next ones fallbacks. */
  PACKSHOT_PROVIDERS: z.string().default('fashn,fal,mlx'),
  /** FASHN Agent Images (https://docs.fashn.ai/api-reference/agent-images). */
  FASHN_API_KEY: z.string().optional(),
  FASHN_GENERATION_MODE: z.enum(['fast', 'balanced', 'quality']).default('balanced'),
  FASHN_RESOLUTION: z.enum(['1k', '2k', '3k', '4k']).default('1k'),
  FASHN_CENTS_PER_CREDIT: z.coerce.number().default(7.5),
  /** fal.ai queue API with Qwen-Image-Edit-2511 (https://fal.ai/models/fal-ai/qwen-image-edit-2511). */
  FAL_KEY: z.string().optional(),
  FAL_PACKSHOT_MODEL: z.string().default('fal-ai/qwen-image-edit-2511'),
  FAL_COST_CENTS: z.coerce.number().default(3.5),
  /** ComfyUI workflow (IMAGEGEN_COMFY_URL) for the local/self-hosted packshot. */
  IMAGEGEN_PACKSHOT_WORKFLOW: z.string().default('packshot'),
  /** `studio`: studio photo from the original, light grey background, cutout afterwards (2026-11-25); `packshot`: the earlier white packshot prompt. */
  CATALOG_STUDIO_PROMPT: z.enum(['studio', 'packshot']).default('studio'),
  /**
   * Daily generation attempts per user on this server's own free generators (MLX, ComfyUI): enough to
   * import a whole wardrobe at once (~100 garments with retries) while keeping one user from
   * monopolising the GPU. Paid providers are bounded by CATALOG_DAILY_GENERATIONS_PER_USER.
   */
  CATALOG_DAILY_LOCAL_GENERATIONS_PER_USER: z.coerce.number().int().min(1).default(300),
  PACKSHOT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
  /**
   * The max-quality studio photo (2026-12): Qwen-Image-Edit-2511 (GGUF Q4_K_M + Lightning 4 steps) in a ComfyUI
   * at this URL, for the users who choose it (preference studioPhotoQuality = max, or one garment on
   * request). The best quality measured against ALTA, +0.86 per photo over klein in a blind comparison, but
   * ~170-240 s per image (docs/evidence/alta-benchmark-2026-12.md). Its ~22 GB do not fit next to the MLX
   * server's ~36 GB on a 64 GB Mac: the API hands the GPU to one at a time (catalog-photo/gpu.ts). Empty:
   * the mode does not exist on this server.
   */
  PACKSHOT_MAX_QUALITY_URL: z.string().optional(),
  PACKSHOT_MAX_QUALITY_WORKFLOW: z.string().default('packshot'),
  /** Attempts with the max-quality model; a photo that still fails a serious check is made again with klein. */
  PACKSHOT_MAX_QUALITY_ATTEMPTS: z.coerce.number().int().min(1).max(3).default(1),
  /**
   * What one max-quality photo takes from upload to final photo, told to the user (measured through the API:
   * docs/evidence/alta-benchmark-2026-12.md, §6). Twice this is ComfyUI's time limit for one photo.
   */
  PACKSHOT_MAX_QUALITY_MINUTES: z.coerce.number().int().min(1).max(30).default(5),
  /**
   * The vision-language model's second look at each studio photo (length, cut, other garments added; 4-7 s
   * of GPU per attempt after the photo). Off: the vision service's garment detector looks for added garments
   * on the CPU while the model names the photo, and the softer findings verify gave no longer send photos back.
   */
  PACKSHOT_VLM_VERIFY: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  /**
   * The checks' codes that send a studio photo back for another attempt: only serious failures (another
   * kind of item, other garments or a person in it, no studio background, the garment cut off). Softer ones
   * (colour, texture, text, symmetry, details) are recorded and the photo is kept: in a blind comparison on
   * 29 photos, the first attempt alone was judged as good as the best of up to three, which took twice as
   * long (docs/evidence/alta-benchmark-2026-12.md).
   */
  PACKSHOT_RETRY_ON: z
    .string()
    .default('identity,type,extra_garment,multiple,worn,background,cropped')
    .transform((v) => new Set(v.split(',').map((s) => s.trim()).filter(Boolean))),
  /**
   * Express studio photo (2026-11-29): as soon as a photo of ONE garment is imported, FLUX.2 klein makes a
   * studio photo of it with a generic prompt while the garment is being recognised, so the app shows it
   * within seconds (labelled as a preview until the checks pass). Off: the photo is made after detection.
   */
  EXPRESS_STUDIO: z
    .string()
    .optional()
    .transform((v) => v === undefined || v === 'true' || v === '1'),
  /**
   * The express preview (shown within seconds, labelled as a preview): 448×560, 2 steps, 0.15 MP reference,
   * ~3.3 s on an M2 Max (576×720 with 0.4 MP: ~5.8 s, with better small lettering). It only has to be
   * recognised in a wardrobe tile until the final photo replaces it, so speed wins. Never kept as the final
   * photo: small lettering, knit texture and exact shades suffer at 2 steps
   * (docs/evidence/foto-estudio-calidad-2026-11-29.md, docs/evidence/velocidad-2026-12-24.md).
   */
  MLX_EXPRESS_SIZE: z
    .string()
    .regex(/^\d{3,4}x\d{3,4}$/)
    .default('448x560'),
  MLX_EXPRESS_STEPS: z.coerce.number().int().min(1).max(8).default(2),
  MLX_EXPRESS_REFERENCE_MP: z.coerce.number().min(0.05).max(1).default(0.15),
  /**
   * The final studio photo: size, steps, size of the user's photo as reference and of the garment's own
   * close-up as a second reference (0 = none). 832×1040, 3 steps, 0.8 + 0.4 MP: ~24 s on an M2 Max, with
   * the lettering, logos and details of 4 steps (~31 s); 2 steps garble small lettering, and without the
   * close-up klein misspells text and simplifies collars. Chosen on detail crops at 100 % in
   * docs/evidence/foto-estudio-calidad-2026-11-29.md.
   */
  MLX_STUDIO_SIZE: z
    .string()
    .regex(/^\d{3,4}x\d{3,4}$/)
    .default('832x1040'),
  MLX_STUDIO_STEPS: z.coerce.number().int().min(1).max(8).default(3),
  MLX_STUDIO_REFERENCE_MP: z.coerce.number().min(0.05).max(1.2).default(0.8),
  MLX_STUDIO_DETAIL_MP: z.coerce.number().min(0).max(1).default(0.4),
  PACKSHOT_TIMEOUT_MS: z.coerce.number().default(15 * 60_000),
  /** Cost control: per-user daily limits and a monthly budget (cents) for all paid providers together. */
  CATALOG_DAILY_SEARCHES_PER_USER: z.coerce.number().int().default(40),
  CATALOG_DAILY_GENERATIONS_PER_USER: z.coerce.number().int().default(20),
  CATALOG_MONTHLY_BUDGET_CENTS: z.coerce.number().default(5000),
  /** Cost of one studio photo on the AI server, in cents (0 on the Mac; the cloud pays Workers AI per call, docs/costes-nube.md). */
  IMAGEGEN_MLX_COST_CENTS: z.coerce.number().min(0).default(0),
  IMAGEGEN_MLX_LABEL: z.string().default('MLX (este Mac)'),
  CATALOG_SEARCH_CACHE_DAYS: z.coerce.number().int().default(30),
  CATALOG_PHOTO_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  /** Photos one user can import per UTC day, and how many photo analyses run at once. */
  IMPORT_PHOTOS_PER_DAY: z.coerce.number().int().min(1).default(300),
  IMPORT_ANALYSIS_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  OPEN_METEO_API_KEY: z.string().optional(),
  // --- Accounts and plans (docs/cloud.md, docs/suscripciones.md)
  /**
   * Password-reset emails: POSTed as JSON {to, subject, text} to MAIL_URL (in the cloud, http://mail.internal,
   * which the Worker hands to Cloudflare Email Service). Empty: no reset emails (the API answers 503).
   */
  MAIL_URL: z.string().url().optional(),
  MAIL_FROM: z.string().optional(),
  /** Bearer token that opens /metrics and /docs from outside (Prometheus); without it they are local-only in development. */
  METRICS_TOKEN: z.string().min(24).optional(),
  /** Sign in with Apple key (.p8): revokes the user's Apple authorization when the account is deleted. */
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_SIGNIN_KEY_ID: z.string().optional(),
  APPLE_SIGNIN_PRIVATE_KEY: z.string().optional(),
  APPLE_CLIENT_ID: z.string().optional(),
  /** Free/Premium limits enforced (the cloud); off on development servers, where everything stays open. */
  BILLING_ENFORCED: bool,
  FREE_STUDIO_PHOTOS_PER_MONTH: z.coerce.number().int().min(0).default(30),
  PREMIUM_STUDIO_PHOTOS_PER_MONTH: z.coerce.number().int().min(0).default(600),
  FREE_TRYONS_PER_MONTH: z.coerce.number().int().min(0).default(0),
  PREMIUM_TRYONS_PER_MONTH: z.coerce.number().int().min(0).default(150),
  /** Exact Authorization header value configured for the RevenueCat webhook. */
  REVENUECAT_WEBHOOK_AUTH: z.string().min(24).optional(),
  /** RevenueCat secret API key (sk_…): the webhook then reads the customer's state from RevenueCat itself. */
  REVENUECAT_SECRET_KEY: z.string().optional(),
  /** Sandbox purchases unlock Premium (TestFlight and App Review buy in the sandbox); turn off only if needed. */
  REVENUECAT_ACCEPT_SANDBOX: z
    .string()
    .optional()
    .transform((v) => v === undefined || v === 'true' || v === '1'),
  /** Backend error reporting (Sentry). Empty: off. */
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().default('development'),
  LINK_IMPORT_USER_AGENT: z.string().default('DressItLinkPreview/0.1 (+https://github.com/Ale-Newport/DressIt)'),
  LINK_IMPORT_TIMEOUT_MS: z.coerce.number().default(10_000),
  LINK_IMPORT_MAX_BYTES: z.coerce.number().default(3_000_000),
  PRICE_FRESHNESS_HOURS: z.coerce.number().default(24),
  CATALOG_FEEDS: z.string().optional(),
  CATALOG_SYNC_TOKEN: z.string().min(32).optional(),
  AWIN_PUBLISHER_ID: z.string().optional(),
  AWIN_PRODUCTDATA_API_KEY: z.string().optional(),
  AWIN_FEED_URLS: z.string().optional(),
  AWIN_API_TOKEN: z.string().optional(),
  AWIN_ADVERTISERS: z.string().optional(),
  AWIN_FEED_LOCALE: z.string().regex(/^[a-z]{2}_[A-Z]{2}$/).default('es_ES'),
  RAKUTEN_CLIENT_ID: z.string().optional(),
  RAKUTEN_CLIENT_SECRET: z.string().optional(),
  RAKUTEN_ACCOUNT_ID: z.string().optional(),
  RAKUTEN_ADVERTISERS: z.string().optional(),
  TRADEDOUBLER_PRODUCTS_TOKEN: z.string().optional(),
  TRADEDOUBLER_FEEDS: z.string().optional(),
  CJ_PERSONAL_ACCESS_TOKEN: z.string().optional(),
  CJ_COMPANY_ID: z.string().optional(),
  CJ_WEBSITE_ID: z.string().optional(),
  CJ_ADVERTISERS: z.string().optional(),
  EBAY_CLIENT_ID: z.string().optional(),
  EBAY_CLIENT_SECRET: z.string().optional(),
  EBAY_MARKETPLACE_ID: z.string().default('EBAY_ES'),
  EBAY_EPN_CAMPAIGN_ID: z.string().optional(),
  INDITEX_CLIENT_ID: z.string().optional(),
  INDITEX_CLIENT_SECRET: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ASSISTANT_LLM_MODEL: z.string().default('claude-sonnet-5-5'),
  /** Test-only: allow fetching from private addresses (fixture servers on localhost). */
  LINK_IMPORT_ALLOW_PRIVATE: bool,
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuración inválida:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.LINK_IMPORT_ALLOW_PRIVATE) {
    throw new Error('LINK_IMPORT_ALLOW_PRIVATE no puede activarse en producción');
  }
  return parsed.data;
}
