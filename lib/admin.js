// Admin area (/admin): edit champion pools and fun builds, run the patch check. Protected by ADMIN_PASSWORD;
// a signed, HttpOnly, SameSite=Strict cookie keeps the admin signed in for 8 hours.
import { createHash, timingSafeEqual } from 'node:crypto';
import { config, isProd, POSITIONS } from './config.js';
import { cookie, clearCookie, HttpError, rateLimit } from './http.js';
import { signValue, verifyValue } from './security.js';
import { getCore, norm } from './ddragon.js';
import { gameData, invalidateGameData } from './gamedata.js';
import { validateGameData } from './validate.js';
import { getSetting, setSetting, deleteSetting } from './settings.js';
import { mapAdminView } from './maptheme.js';

const ADMIN_COOKIE = 'ls_admin';
const HOURS = 8;

export const adminEnabled = () => config.adminPassword.length >= (isProd ? 12 : 1);

export function adminLogin(ctx) {
  if (!adminEnabled()) throw new HttpError(503, 'admin_disabled', 'Set ADMIN_PASSWORD (at least 12 characters) to use the admin area.');
  rateLimit(`adminlogin:${ctx.ip}`, 5, 15 * 60_000);
  const given = createHash('sha256').update(String(ctx.body.password || '')).digest();
  const expected = createHash('sha256').update(config.adminPassword).digest();
  if (!timingSafeEqual(given, expected)) throw new HttpError(401, 'wrong_password', 'Wrong password.');
  const token = signValue({ admin: true }, HOURS * 3600);
  return { status: 200, body: { ok: true }, cookies: [cookie(ADMIN_COOKIE, token, { maxAge: HOURS * 3600, sameSite: 'Strict' })] };
}

export function adminLogout() {
  return { status: 200, body: { ok: true }, cookies: [clearCookie(ADMIN_COOKIE)] };
}

export function requireAdmin(ctx) {
  if (!adminEnabled()) throw new HttpError(503, 'admin_disabled', 'Set ADMIN_PASSWORD to use the admin area.');
  if (!verifyValue(ctx.cookies[ADMIN_COOKIE])?.admin) throw new HttpError(401, 'admin_required');
}

export async function adminData(db) {
  const core = await getCore();
  const data = await gameData(db, { fresh: true });
  const items = new Map();
  for (const it of Object.values(core.items)) {
    if ((it.isLegendary || it.isBoots) && !items.has(norm(it.name))) items.set(norm(it.name), { name: it.name, gold: it.gold, boots: it.isBoots });
  }
  return {
    version: core.version,
    pools: data.pools,
    funbuilds: data.funbuilds,
    source: data.source,
    updatedAt: data.updatedAt,
    patchCheck: await getSetting(db, 'patch_check'),
    webhook: Boolean(config.patchWebhookUrl),
    map: await mapAdminView(db),
    options: {
      champions: core.champions.map((c) => ({ id: c.id, name: c.name, tags: c.tags })),
      items: [...items.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')),
      keystones: [...core.keystones.values()].map((k) => k.name).sort(),
      styles: [...core.styles.values()].map((s) => s.name).sort(),
      spells: [...core.spells.values()].map((s) => s.name).sort(),
      positions: POSITIONS,
    },
  };
}

async function validated(db, change) {
  const core = await getCore();
  const current = await gameData(db, { fresh: true });
  const next = { pools: current.pools, funbuilds: current.funbuilds, ...change };
  const { problems } = validateGameData(core, next);
  if (problems.length) throw new HttpError(400, 'invalid_data', 'Please fix the listed problems.', { problems });
  return next;
}

export async function savePools(db, pools) {
  const clean = Object.fromEntries(POSITIONS.map((p) => [p, [...new Set((Array.isArray(pools?.[p]) ? pools[p] : []).map(String))]]));
  await validated(db, { pools: clean });
  await setSetting(db, 'pools', clean);
  invalidateGameData();
  return adminData(db);
}

export async function saveFunbuilds(db, funbuilds) {
  if (!funbuilds || typeof funbuilds !== 'object') throw new HttpError(400, 'invalid_data');
  const clean = { curated: funbuilds.curated || {}, themes: funbuilds.themes || {}, policy: funbuilds.policy || {} };
  await validated(db, { funbuilds: clean });
  await setSetting(db, 'funbuilds', clean);
  invalidateGameData();
  return adminData(db);
}

export async function resetOverride(db, key) {
  if (!['pools', 'funbuilds'].includes(key)) throw new HttpError(404, 'not_found');
  await deleteSetting(db, key);
  invalidateGameData();
  return adminData(db);
}
