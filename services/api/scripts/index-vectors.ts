import { createDb } from '../src/db/index.ts';
import { VisionClient } from '../src/modules/vision/client.ts';
import { indexVectors } from '../src/modules/catalog/vectors.ts';
import { loadConfig } from '../src/config.ts';
const cfg = loadConfig();
const { db } = createDb(cfg.DATABASE_URL, 2);
try {
  const vision = new VisionClient(cfg.VISION_SERVICE_URL, cfg.VISION_TIMEOUT_MS);
  console.log(await indexVectors(db, vision, cfg.LINK_IMPORT_USER_AGENT, Number(process.argv[2] ?? 128), Number(process.argv[3] ?? 10)));
} finally {
  await db.destroy();
}
