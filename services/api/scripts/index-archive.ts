import { createDb } from '../src/db/index.ts';
import { importArchive } from '../src/modules/catalog/archive.ts';
const { db } = createDb(process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL!, 1);
try {
  // A normal deployment must not replace a newer monthly import with the bundled snapshot.
  const seeded = process.argv.includes('--initial') && (await db.selectFrom('catalog_products').select('id').where('retailer_id', '=', 'met_archive').executeTakeFirst());
  console.log('The Met · CC0', seeded ? 0 : await importArchive(db));
} finally {
  await db.destroy();
}
