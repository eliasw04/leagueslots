// Database access. Production: PostgreSQL via DATABASE_URL (Neon, Supabase, Vercel Postgres, ...).
// Development and tests: embedded PostgreSQL (PGlite), same SQL dialect.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { config, isProd } from './config.js';

const here = dirname(fileURLToPath(import.meta.url));

const MIGRATIONS = [
  { version: 1, file: 'schema.sql' },
  { version: 2, file: 'schema-2.sql' },
  { version: 3, file: 'schema-3.sql' },
  { version: 4, file: 'schema-4.sql' },
  { version: 5, file: 'schema-5.sql' },
  { version: 6, file: 'schema-6.sql' },
];

function normalize(result) {
  return {
    rows: result.rows || [],
    rowCount: result.rowCount ?? result.affectedRows ?? (result.rows ? result.rows.length : 0),
  };
}

function wrapPg(pool) {
  return {
    kind: 'pg',
    async query(text, params) { return normalize(await pool.query(text, params)); },
    async exec(text) { await pool.query(text); },
    async tx(fn) {
      const client = await pool.connect();
      // A checked-out connection is not covered by the pool's 'error' listener. If it drops mid-transaction, the
      // running query fails anyway (and so does the transaction); this listener keeps the process from crashing.
      const lost = (err) => console.error('[db] connection lost during a transaction:', err.message);
      client.on('error', lost);
      try {
        await client.query('BEGIN');
        const out = await fn({ query: async (t, p) => normalize(await client.query(t, p)) });
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.removeListener('error', lost);
        client.release();
      }
    },
    async close() { await pool.end(); },
  };
}

function wrapPglite(pg) {
  return {
    kind: 'pglite',
    async query(text, params) { return normalize(await pg.query(text, params)); },
    async exec(text) { await pg.exec(text); },
    async tx(fn) {
      return pg.transaction(async (t) => fn({ query: async (q, p) => normalize(await t.query(q, p)) }));
    },
    async close() { await pg.close(); },
  };
}

async function migrate(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const { rows } = await db.query('SELECT version FROM schema_migrations');
  const done = new Set(rows.map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    const sql = readFileSync(join(here, m.file), 'utf8');
    await db.tx(async (t) => {
      await t.query('SELECT pg_advisory_xact_lock(424242)');
      const again = await t.query('SELECT 1 FROM schema_migrations WHERE version = $1', [m.version]);
      if (again.rowCount) return;
      for (const stmt of splitSql(sql)) await t.query(stmt);
      await t.query('INSERT INTO schema_migrations(version) VALUES ($1)', [m.version]);
    });
  }
}

// Splits a schema file into single statements. Comments are removed first (they may contain semicolons).
// Our schema has no functions and no string literals containing "--" or ";".
export function splitSql(sql) {
  return sql
    .split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
    .split(';').map((s) => s.trim()).filter(Boolean);
}

let dbPromise = null;

export function getDb() {
  if (!dbPromise) dbPromise = open().catch((err) => { dbPromise = null; throw err; });
  return dbPromise;
}

async function open() {
  let db;
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
    // A connection that waits in the pool can be closed by the database side (Neon suspends, the pooler recycles
    // it). The pool reports that as an 'error' event; unheard, it would end the whole server process.
    pool.on('error', (err) => console.error('[db] idle connection lost:', err.message));
    db = wrapPg(pool);
  } else if (!isProd) {
    const { PGlite } = await import('@electric-sql/pglite');
    if (config.pgliteDir !== ':memory:') {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(dirname(config.pgliteDir), { recursive: true }); // PGlite only creates the last folder
    }
    const pg = new PGlite(config.pgliteDir === ':memory:' ? undefined : config.pgliteDir);
    await pg.waitReady;
    db = wrapPglite(pg);
  } else {
    const err = new Error('Database is not configured (set DATABASE_URL).');
    err.status = 503;
    err.code = 'db_not_configured';
    throw err;
  }
  await migrate(db);
  return db;
}

// Test helper: a fresh in-memory database.
export async function createMemoryDb() {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  await pg.waitReady;
  const db = wrapPglite(pg);
  await migrate(db);
  return db;
}

export function setDbForTests(db) {
  dbPromise = Promise.resolve(db);
}
