// Which map the stage shows: the winter Rift while League's holiday map is around, the classic one otherwise.
//
// Riot has no official signal for "which map is live". What exists: every patch ships the list of Summoner's
// Rift map variants ("map skins") in the game files. A daily check reads that list (through CommunityDragon,
// the public mirror of the game files) during the holiday weeks:
//   - a winter variant is in the game            → winter map
//   - it was there this season and is gone again → back to the classic map right away
//   - no signal (never shipped, source down)     → the calendar decides: 1 December – 6 January
// The admin page can override all of this (winter / classic / automatic), and it can put up one of the two
// themed maps instead (Blood Moon, High Noon): those never come on their own, only when the operator picks them.
import { config } from './config.js';
import { getSetting, setSetting } from './settings.js';
import { HttpError } from './http.js';
import { notifyWebhook } from './patchcheck.js';

const SOURCE = 'https://raw.communitydragon.org/latest/game/data/maps/shipping/map11/map11.bin.json';
const WINTER = /winter|snow|holiday|xmas|christmas/i;
const DAY = 86_400_000;
const MODES = ['auto', 'winter', 'classic', 'bloodmoon', 'highnoon', 'katarina'];
const MAP_NAMES = { winter: 'Die Winterkarte ist jetzt aktiv.', classic: 'Die normale Karte ist wieder aktiv.', bloodmoon: 'Die Blood-Moon-Karte ist jetzt aktiv.', highnoon: 'Die High-Noon-Karte ist jetzt aktiv.', katarina: 'Die Katarina-Karte ist jetzt aktiv.' };

let fetchImpl = (url, init) => fetch(url, init);
export function setMapFetch(fn) { fetchImpl = fn || ((url, init) => fetch(url, init)); }

// The winter of 2026/27 is season "2026".
export const seasonId = (now) => String(now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1);
const monthDay = (now) => (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
export const inDateWindow = (now) => { const v = monthDay(now); return v >= 1201 || v <= 106; };   // 1 Dec – 6 Jan
export const inSignalWindow = (now) => { const v = monthDay(now); return v >= 1115 || v <= 131; }; // 15 Nov – 31 Jan

// Pure decision, so it can be tested with any date and signal.
export function decideTheme({ mode = 'auto', signal = null, now = new Date() } = {}) {
  if (mode !== 'auto' && MODES.includes(mode)) return { theme: mode, reason: 'manual' };
  const usable = Boolean(signal?.okAt) && now - new Date(signal.okAt) < 10 * DAY;
  if (usable && inSignalWindow(now)) {
    if (signal.winter?.length) return { theme: 'winter', reason: 'game' };
    if (signal.seenSeason === seasonId(now)) return { theme: 'classic', reason: 'game_ended' };
  }
  return { theme: inDateWindow(now) ? 'winter' : 'classic', reason: 'dates' };
}

const clean = (v) => { const o = { ...(v || {}) }; delete o._updatedAt; return o; };

// Reads the list of map variants from the current game files. Outside the holiday weeks nothing is fetched
// unless `force` is set (admin page, weekly patch check).
export async function checkMapSignal(db, { now = new Date(), force = false } = {}) {
  const prev = clean(await getSetting(db, 'map_signal'));
  if (!force && !inSignalWindow(now)) return prev.checkedAt ? prev : null;
  const stamp = now.toISOString();
  let next;
  try {
    const headers = prev.lastModified && Array.isArray(prev.skins) ? { 'If-Modified-Since': prev.lastModified } : {};
    const res = await fetchImpl(SOURCE, { headers, signal: AbortSignal.timeout(12_000) });
    let skins = prev.skins;
    let lastModified = prev.lastModified || null;
    if (res.status !== 304) {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (Number(res.headers.get('content-length') || 0) > 60_000_000) throw new Error('file too large');
      const text = await res.text();
      const m = text.match(/"mapSkins"\s*:\s*(\[[^\]]{0,20000}\])/);
      if (!m) throw new Error('map variant list not found');
      skins = [...new Set(JSON.parse(m[1]).map((s) => String(s).split('/').pop().replace(/[^\w-]/g, '').slice(0, 60)).filter(Boolean))].slice(0, 300);
      if (!skins.length) throw new Error('map variant list is empty');
      lastModified = res.headers.get('last-modified');
    }
    const known = Array.isArray(prev.skins);
    const winter = skins.filter((n) => WINTER.test(n));
    next = {
      skins, winter, lastModified, okAt: stamp, checkedAt: stamp, error: null,
      seenSeason: winter.length ? seasonId(now) : prev.seenSeason || null,
      added: known ? skins.filter((n) => !prev.skins.includes(n)) : [],
      removed: known ? prev.skins.filter((n) => !skins.includes(n)) : [],
    };
  } catch (err) {
    next = { ...prev, checkedAt: stamp, error: String(err?.message || err).slice(0, 200), added: [], removed: [] };
  }
  await setSetting(db, 'map_signal', next);
  cache = null;
  return next;
}

// The theme in effect, cached briefly per server instance. Without a database the calendar decides.
let cache = null;
export function invalidateMapTheme() { cache = null; }

export async function mapThemeInfo(db, { now = new Date(), fresh = false } = {}) {
  // (kept for ten minutes per server instance, like the game data: with few visitors the database can sleep)
  if (!fresh && cache && now.getTime() - cache.at < 600_000 && now.getTime() >= cache.at) return cache.info;
  let mode = 'auto';
  let signal = null;
  if (db) {
    const { rows } = await db.query(`SELECT key, value FROM app_settings WHERE key IN ('map_theme', 'map_signal')`);
    for (const r of rows) {
      if (r.key === 'map_theme' && MODES.includes(r.value?.mode)) mode = r.value.mode;
      if (r.key === 'map_signal') signal = r.value;
    }
  }
  const info = { mode, ...decideTheme({ mode, signal, now }), signal };
  cache = { at: now.getTime(), info };
  return info;
}

export async function setMapMode(db, mode) {
  if (!MODES.includes(mode)) throw new HttpError(400, 'invalid_mode');
  await setSetting(db, 'map_theme', { mode });
  cache = null;
}

// The check as the cron jobs and the admin page run it. With `notify`, a change of the map (or of the game's
// list of variants) is posted to the webhook, so the operator hears about it.
export async function runMapCheck(db, { now = new Date(), force = false, notify = false } = {}) {
  const before = (await mapThemeInfo(db, { now, fresh: true })).theme;
  const signal = await checkMapSignal(db, { now, force });
  const after = await mapThemeInfo(db, { now, fresh: true });
  if (notify && (before !== after.theme || signal?.added?.length || signal?.removed?.length)) {
    const lines = ['LeagueSlots Karte:'];
    if (before !== after.theme) lines.push(MAP_NAMES[after.theme] || MAP_NAMES.classic);
    if (signal?.added?.length) lines.push(`Neue Karten-Variante(n) im Spiel: ${signal.added.join(', ')}`);
    if (signal?.removed?.length) lines.push(`Aus dem Spiel entfernt: ${signal.removed.join(', ')}`);
    lines.push(`${config.baseUrl}/admin`);
    await notifyWebhook(lines).catch((err) => console.error('[map-check] webhook failed:', err.message));
  }
  return after;
}

// For the admin page: the decision and what the last look at the game files found.
export async function mapAdminView(db) {
  const info = await mapThemeInfo(db, { fresh: true });
  const s = info.signal;
  return {
    mode: info.mode, theme: info.theme, reason: info.reason,
    signal: s ? {
      checkedAt: s.checkedAt || null, okAt: s.okAt || null, error: s.error || null, winter: s.winter || [],
      added: s.added || [], removed: s.removed || [], variants: (s.skins || []).length,
    } : null,
  };
}
