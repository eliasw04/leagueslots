// Admin area (/admin): edit champion pools, fun builds and standard builds, run the patch check. Protected by ADMIN_PASSWORD;
// a signed, HttpOnly, SameSite=Strict cookie keeps the admin signed in for 8 hours.
import { createHash, timingSafeEqual } from 'node:crypto';
import { config, isProd, POSITIONS } from './config.js';
import { cookie, clearCookie, HttpError, rateLimit } from './http.js';
import { signValue, verifyValue } from './security.js';
import { getCore, norm } from './ddragon.js';
import { gameData, invalidateGameData, STD_STATS } from './gamedata.js';
import { validateGameData, validateStdbuilds } from './validate.js';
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
    stdbuilds: data.stdbuilds,
    source: data.source,
    updatedAt: data.updatedAt,
    patchCheck: await getSetting(db, 'patch_check'),
    webhook: Boolean(config.patchWebhookUrl),
    map: await mapAdminView(db),
    options: {
      champions: core.champions.map((c) => ({ id: c.id, name: c.name, tags: c.tags })),
      items: [...items.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')),
      // every item that can be bought (the list above, which the form suggests, has the big ones and the boots only)
      itemNames: [...new Set([...core.itemIdsByNorm.values()].map((ids) => core.items[ids[0]]?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en')),
      keystones: [...core.keystones.values()].map((k) => k.name).sort(),
      styles: [...core.styles.values()].map((s) => s.name).sort(),
      spells: [...core.spells.values()].map((s) => s.name).sort(),
      positions: POSITIONS,
      // for importing builds from a statistics site: grown items by the name they are bought under
      boughtAs: Object.fromEntries([...core.boughtAs.entries()].map(([grown, bought]) => [grown, bought])),
    },
  };
}

async function validated(db, change) {
  const core = await getCore();
  const current = await gameData(db, { fresh: true });
  const next = { pools: current.pools, funbuilds: current.funbuilds, ...change };
  // (standard builds are tips only and are saved on their own: a broken one does not block pools or fun builds)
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

// Standard builds, entered by hand: one per champion and position. The page sends only what changed
// ({ "<champion>": { "<POSITION>": build | null } }, null removes a build), so a save stays small, and only the
// builds being saved have to be sound: one that a later patch broke does not stand in the way of the others.
const STD_LISTS = ['core', 'optional', 'situational', 'boots', 'starter', 'fourth'];
// One build as it is stored: only the fields a standard build has, empty ones left out.
function cleanStdBuild(raw) {
  const b = {};
  if (raw.keystone) b.keystone = raw.keystone;
  if (raw.secondary) b.secondary = raw.secondary;
  if (raw.spells?.length) b.spells = raw.spells;
  if (raw.skill) b.skill = raw.skill;
  for (const l of STD_LISTS) if (raw[l]?.length) b[l] = raw[l];
  if (raw.runes) {
    const r = {};
    for (const k of ['primary', 'secondary', 'shards']) if (raw.runes[k]?.length) r[k] = raw.runes[k];
    if (Object.keys(r).length) b.runes = r;
  }
  if (raw.alts?.length) {
    b.alts = raw.alts.map((a) => ({ ...(a.label ? { label: a.label } : {}), items: a.items, ...(a.pick !== undefined ? { pick: a.pick } : {}), ...(a.win !== undefined ? { win: a.win } : {}) }));
  }
  if (raw.stats) {
    const s = {};
    for (const k of STD_STATS) if (raw.stats[k] !== undefined) s[k] = raw.stats[k];
    if (Object.keys(s).length) b.stats = s;
  }
  if (raw.src) {
    b.src = { name: raw.src.name };
    for (const k of ['url', 'scope', 'patch', 'date']) if (raw.src[k]) b.src[k] = raw.src[k];
  }
  return b;
}
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export async function saveStdbuilds(db, changes) {
  if (!isObject(changes) || Object.values(changes).some((byPosition) => !isObject(byPosition))) throw new HttpError(400, 'invalid_data');
  const core = await getCore();
  const set = {};
  for (const [name, byPosition] of Object.entries(changes)) {
    const kept = Object.fromEntries(Object.entries(byPosition).filter(([, raw]) => raw !== null));
    if (Object.keys(kept).length) set[name] = kept;
  }
  const problems = validateStdbuilds(core, { builds: set });
  if (problems.length) throw new HttpError(400, 'invalid_data', 'Please fix the listed problems.', { problems });

  const current = (await gameData(db, { fresh: true })).stdbuilds.builds;
  const next = JSON.parse(JSON.stringify(current));
  for (const [name, byPosition] of Object.entries(changes)) {
    const key = Object.keys(next).find((k) => norm(k) === norm(name)) || core.championByNorm.get(norm(name))?.name || name;
    const entry = next[key] || {};
    for (const [pos, raw] of Object.entries(byPosition)) {
      if (raw === null) { delete entry[pos]; continue; }
      entry[pos] = cleanStdBuild(raw);
    }
    if (Object.keys(entry).length) next[key] = entry; else delete next[key];
  }
  if (validateStdbuilds(core, { builds: next }).some((p) => p.message.includes('too large'))) throw new HttpError(400, 'invalid_data', 'The standard builds are too large.');
  await setSetting(db, 'stdbuilds', { builds: next });
  invalidateGameData();
  return adminData(db);
}

export async function resetOverride(db, key) {
  if (!['pools', 'funbuilds'].includes(key)) throw new HttpError(404, 'not_found');
  await deleteSetting(db, key);
  invalidateGameData();
  return adminData(db);
}
