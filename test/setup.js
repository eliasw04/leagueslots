// Loaded before every test file (node --import ./test/setup.js --test …).
// Offline Data Dragon snapshot, in-memory database, fake Riot API key (all Riot calls are mocked).
import { fileURLToPath } from 'node:url';

process.env.APP_ENV = 'development';
process.env.DDRAGON_CACHE_DIR = fileURLToPath(new URL('./fixtures/ddragon', import.meta.url));
process.env.PGLITE_DIR = ':memory:';
process.env.RIOT_API_KEY = 'RGAPI-test-only';
process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
process.env.GOLD_CHANCE = '0.1';
process.env.ADMIN_PASSWORD = 'admin-test-password';
delete process.env.PATCH_WEBHOOK_URL;
delete process.env.DATABASE_URL;
delete process.env.DATABASE_URL_POOLED;
delete process.env.POSTGRES_URL;
delete process.env.CRON_SECRET;
delete process.env.RSO_CLIENT_ID;
delete process.env.RSO_CLIENT_SECRET;

// Never touch the network from tests.
const { setDdragonFetch } = await import('../lib/ddragon.js');
setDdragonFetch(async (url) => { throw new Error(`network disabled in tests: ${url}`); });
const { setRiotFetch } = await import('../lib/riot.js');
setRiotFetch(async (url) => { throw new Error(`unmocked Riot call: ${url}`); }, async () => {});
