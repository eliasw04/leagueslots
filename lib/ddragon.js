// Riot Data Dragon: official static game data (champions, items, runes, summoner spells).
// Cached in memory; refreshed when Riot publishes a new patch.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config, LOCALES } from './config.js';

export const DDRAGON = 'https://ddragon.leagueoflegends.com';

let fetchImpl = (url) => fetch(url);
const cache = new Map();

export function setDdragonFetch(fn) {
  fetchImpl = fn;
  cache.clear();
}

// The patch as Riot names it. Riot's data files still count seasons ("16.23.1" in 2026), while the official name
// has carried the year since 2025 ("26.23"): season 15 was 2025. The third number is the build of the data files.
export function patchName(version) {
  const m = /^(\d+)\.(\d+)/.exec(String(version || ''));
  if (!m) return String(version || '');
  const season = Number(m[1]);
  return `${season >= 15 ? season + 10 : season}.${Number(m[2])}`;
}

export const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

function localFileFor(path) {
  // /api/versions.json -> versions.json ; /cdn/<v>/data/<loc>/<file>.json -> <file>_<loc>.json
  if (path === '/api/versions.json') return 'versions.json';
  const m = path.match(/\/data\/([a-z]{2}_[A-Z]{2})\/(\w+)\.json$/);
  return m ? `${m[2]}_${m[1]}.json` : null;
}

async function getJson(path) {
  if (config.ddragonCacheDir) {
    const file = localFileFor(path);
    if (file) {
      try { return JSON.parse(await readFile(join(config.ddragonCacheDir, file), 'utf8')); } catch { /* fall back to network */ }
    }
  }
  const res = await fetchImpl(`${DDRAGON}${path}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Data Dragon ${path}: HTTP ${res.status}`);
  return res.json();
}

// A value that has run out is still served while the new one is fetched (Data Dragon can be slow; requests should
// not wait for it). Only a value that was never loaded is waited for, or one asked for with `wait` (the patch check).
async function cached(key, ttlMs, loader, { wait = false } = {}) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  if (hit?.pending) return 'value' in hit && !wait ? hit.value : hit.pending;
  const pending = loader().then((value) => {
    cache.set(key, { at: Date.now(), value });
    return value;
  }).catch((err) => {
    if (hit?.value) { cache.set(key, { at: Date.now() - ttlMs + 60_000, value: hit.value }); return hit.value; }
    cache.delete(key);
    throw err;
  });
  cache.set(key, { ...(hit || {}), pending });
  if (hit && 'value' in hit && !wait) { pending.catch(() => {}); return hit.value; }
  return pending;
}

// fresh: the newest patch, even if that means waiting for Data Dragon (the patch check wants to see a new patch).
export async function getVersion({ fresh = false } = {}) {
  return cached('version', 60 * 60 * 1000, async () => {
    const versions = await getJson('/api/versions.json');
    return versions[0];
  }, { wait: fresh });
}

function flattenFrom(items, id, seen = new Set()) {
  const it = items[id];
  if (!it || !it.from) return seen;
  for (const c of it.from) {
    if (seen.has(c)) continue;
    seen.add(c);
    flattenFrom(items, c, seen);
  }
  return seen;
}

// Core (English) data used for rolling, build resolution and match verification.
export async function getCore({ fresh = false } = {}) {
  const version = await getVersion({ fresh });
  return cached(`core:${version}`, 24 * 60 * 60 * 1000, async () => {
    const base = `/cdn/${version}/data/en_US`;
    const [champJson, itemJson, runeJson, spellJson] = await Promise.all([
      getJson(`${base}/champion.json`), getJson(`${base}/item.json`),
      getJson(`${base}/runesReforged.json`), getJson(`${base}/summoner.json`),
    ]);

    const champions = Object.values(champJson.data).map((c) => ({
      id: c.id, key: Number(c.key), name: c.name, tags: c.tags, info: c.info,
    })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    const championById = new Map(champions.map((c) => [c.id, c]));
    const championByKey = new Map(champions.map((c) => [c.key, c]));
    const championByNorm = new Map(champions.map((c) => [norm(c.name), c]));

    const items = {};
    const itemIdsByNorm = new Map();
    // Items that cannot be bought but grow out of one that can (Muramana out of Manamune): build sites list the
    // grown form, a shopping list needs the one in the shop. Riot names it as the item's "special recipe".
    const boughtAs = new Map();
    for (const [id, it] of Object.entries(itemJson.data)) {
      if (!it.maps || !it.maps['11']) continue;
      if (it.gold?.purchasable === false && it.specialRecipe && itemJson.data[it.specialRecipe]?.name) boughtAs.set(norm(it.name), itemJson.data[it.specialRecipe].name);
      const tags = it.tags || [];
      const total = it.gold?.total || 0;
      const into = it.into || [];
      const isBoots = tags.includes('Boots');
      const isMisc = tags.includes('Consumable') || tags.includes('Trinket') || (tags.includes('Lane') && total < 600);
      const completed = into.length === 0 || total >= 2600;
      items[id] = {
        id: Number(id), name: it.name, gold: total, from: (it.from || []).map(Number), into: into.map(Number), tags,
        isBoots, isLegendary: completed && !isBoots && !isMisc && total >= 2000,
      };
      if (it.gold?.purchasable === false) continue;
      const k = norm(it.name);
      if (!itemIdsByNorm.has(k)) itemIdsByNorm.set(k, []);
      itemIdsByNorm.get(k).push(Number(id));
    }
    for (const id of Object.keys(items)) items[id].components = [...flattenFrom(itemJson.data, id)].map(Number);

    const styles = new Map();
    const keystones = new Map();
    const runeById = new Map();
    const runeByNorm = new Map(); // every rune of a tree by its name (the keystones too)
    for (const st of runeJson) {
      styles.set(norm(st.name), { id: st.id, name: st.name, icon: st.icon });
      runeById.set(st.id, { id: st.id, name: st.name, icon: st.icon, style: true });
      st.slots.forEach((slot, si) => slot.runes.forEach((r) => {
        runeById.set(r.id, { id: r.id, name: r.name, icon: r.icon, styleId: st.id });
        runeByNorm.set(norm(r.name), { id: r.id, name: r.name, icon: r.icon, styleId: st.id, slot: si });
        if (si === 0) keystones.set(norm(r.name), { id: r.id, name: r.name, icon: r.icon, styleId: st.id });
      }));
    }

    const spells = new Map();
    const spellByKey = new Map();
    for (const s of Object.values(spellJson.data)) {
      if (!(s.modes || []).includes('CLASSIC')) continue;
      const entry = { key: Number(s.key), id: s.id, name: s.name, image: s.image?.full || `${s.id}.png` };
      spells.set(norm(s.name), entry);
      spellByKey.set(entry.key, entry);
    }

    return {
      version, champions, championById, championByKey, championByNorm,
      items, itemIdsByNorm, boughtAs, styles, keystones, runeById, runeByNorm, spells, spellByKey,
    };
  });
}

// Localized display names (champions, items, runes, spells) for one UI language.
export async function getLocaleNames(lang) {
  const loc = LOCALES[lang] || LOCALES.en;
  const version = await getVersion();
  return cached(`names:${version}:${loc}`, 24 * 60 * 60 * 1000, async () => {
    const base = `/cdn/${version}/data/${loc}`;
    const [c, i, r, s] = await Promise.all([
      getJson(`${base}/champion.json`), getJson(`${base}/item.json`).catch(() => null),
      getJson(`${base}/runesReforged.json`).catch(() => null), getJson(`${base}/summoner.json`).catch(() => null),
    ]);
    const champions = {};
    const titles = {};
    for (const ch of Object.values(c.data)) { champions[ch.id] = ch.name; titles[ch.id] = ch.title; }
    const items = {};
    if (i) for (const [id, it] of Object.entries(i.data)) items[id] = it.name;
    const runes = {};
    if (r) for (const st of r) {
      runes[st.id] = st.name;
      for (const slot of st.slots) for (const rr of slot.runes) runes[rr.id] = rr.name;
    }
    const spells = {};
    if (s) for (const sp of Object.values(s.data)) spells[sp.key] = sp.name;
    return { champions, titles, items, runes, spells };
  });
}

export const img = {
  champion: (v, id) => `${DDRAGON}/cdn/${v}/img/champion/${id}.png`,
  item: (v, id) => `${DDRAGON}/cdn/${v}/img/item/${id}.png`,
  spell: (v, file) => `${DDRAGON}/cdn/${v}/img/spell/${file}`,
  rune: (icon) => `${DDRAGON}/cdn/img/${icon}`,
  profileIcon: (v, id) => `${DDRAGON}/cdn/${v}/img/profileicon/${id}.png`,
};
