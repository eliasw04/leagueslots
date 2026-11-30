// Creates or updates the database schema (safe to run repeatedly). Usage: npm run migrate
import './env.js';

const { getDb } = await import('../lib/db.js');
const { config } = await import('../lib/config.js');

try {
  await getDb(); // connects and applies lib/schema.sql
  console.log(`Database ready (${config.databaseUrl ? 'DATABASE_URL' : `embedded development database in ${config.pgliteDir}`}).`);
  process.exit(0);
} catch (err) {
  console.error('Migration failed:', err.message);
  process.exit(1);
}
