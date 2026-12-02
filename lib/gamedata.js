// Champion pools, fun builds and standard builds, resolved against the current Data Dragon patch.
import { readFileSync } from 'node:fs';
import { POSITIONS } from './config.js';
import { norm, img } from './ddragon.js';

const read = (file) => JSON.parse(readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8'));
const POOLS_RAW = read('pools.json').pools;
const FUNBUILDS = read('funbuilds.json');

const poolCache = new Map();

// New champions that are not in pools.json yet are rollable right away, on a position guessed from their class.
export const FALLBACK_POSITION = { Marksman: 'BOTTOM', Support: 'UTILITY', Mage: 'MIDDLE', Assassin: 'MIDDLE', Fighter: 'TOP', Tank: 'TOP' };

// { TOP: [champion, …], … } with champions as { id, key, name, tags, info }.
// raw: position → champion names (pools.json, or the admin's version); key identifies that version for the cache.
export function getPools(core, raw = POOLS_RAW, key = 'file') {
  const cacheKey = `${core.version}|${key}`;
  if (poolCache.has(cacheKey)) return poolCache.get(cacheKey);
  const pools = {};
  const unknown = [];
  for (const pos of POSITIONS) {
    pools[pos] = [];
    for (const name of raw[pos] || []) {
      const champ = core.championByNorm.get(norm(name));
      if (champ) pools[pos].push(champ); else unknown.push(`${pos}:${name}`);
    }
  }
  if (unknown.length) console.warn('[pools] unknown champion names:', unknown.join(', '));
  const pooled = new Set(POSITIONS.flatMap((p) => pools[p].map((c) => c.id)));
  const auto = [];
  for (const champ of core.champions) {
    if (pooled.has(champ.id)) continue;
    const pos = FALLBACK_POSITION[champ.tags?.[0]] || 'TOP';
    pools[pos].push(champ);
    auto.push(`${champ.name} → ${pos}`);
  }
  if (auto.length) console.warn('[pools] not in pools.json yet, rolled by class:', auto.join(', '));
  if (poolCache.size > 20) poolCache.clear();
  poolCache.set(cacheKey, pools);
  return pools;
}

// Deterministic RNG so a champion always gets the same generated build.
function seededRng(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededPick(list, count, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, count);
}

// The hand-made fun builds of a champion. A build is stored under the champion's name; a second one for the same
// champion under any other key, with the champion named inside ({ champion: 'Diana', … }). A build may say which
// positions it is made for (roles); without roles it fits every position. For a position, the builds made for it
// come first; only if there is none do the ones for every position apply.
export function curatedFor(champ, data = FUNBUILDS, position = null) {
  const mine = Object.entries(data.curated || {}).filter(([key, b]) => norm(b?.champion || key) === norm(champ.name)).map(([, b]) => b);
  if (!position) return mine;
  const made = mine.filter((b) => b.roles?.length && b.roles.includes(position));
  return made.length ? made : mine.filter((b) => !b.roles?.length);
}

// Every fun build a champion can get on a position (raw, name-based): the hand-made ones for that position, or,
// where there is none, the one generated from a theme that fits the champion's damage type but is NOT the class's
// usual build.
export function rawBuildsFor(champ, data = FUNBUILDS, position = null) {
  const made = curatedFor(champ, data, position);
  if (made.length) return made.map((b) => ({ ...b, generated: false }));
  const rng = seededRng(champ.id);
  const type = (champ.info?.magic || 0) > (champ.info?.attack || 0) ? 'AP' : 'AD';
  const byClass = data.policy[type];
  const themes = byClass[champ.tags?.[0]] || byClass.Fighter || Object.values(byClass)[0];
  const themeKey = themes[Math.floor(rng() * themes.length)];
  const theme = data.themes[themeKey];
  return [{
    name: theme.name,
    theme: themeKey,
    keystone: theme.keystone,
    secondary: theme.secondary,
    spells: theme.spells,
    core: seededPick(theme.core, 3, rng),
    optional: seededPick(theme.optional, 3, rng),
    situational: theme.situational,
    boots: theme.boots,
    minCore: 1,
    generated: true,
    skill: seededPick(['Q', 'W', 'E'], 3, rng).join(' > '), // drawn last, so the items above stay the same
  }];
}

// One of them: by chance if there are several (and a source of chance is given), otherwise the first.
export function rawBuildFor(champ, data = FUNBUILDS, position = null, pickRng = null) {
  const all = rawBuildsFor(champ, data, position);
  return all[all.length > 1 && pickRng ? Math.floor(pickRng() * all.length) : 0];
}

// What makes two fun builds of a champion "the same build": its name, and whether it is hand-made or generated.
// Works on a raw build and on the snapshot frozen with a challenge alike. (A hand-made build that is renamed, or
// one added later, is a new build; items or runes changed under the same name are not.)
export const buildId = (build) => `${build?.generated ? 'g' : 'c'}:${String(build?.name || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')}`;

function spellsForPosition(spells, position) {
  const list = spells.filter((s) => norm(s) !== 'smite');
  if (position === 'JUNGLE') return ['Smite', list[0] || 'Flash'];
  const out = [...new Set(list)];
  while (out.length < 2) out.push(out.includes('Flash') ? 'Ignite' : 'Flash');
  return out.slice(0, 2);
}

// Flash is shown on the left, where players have it; the other spell follows. (Only the order on the page: a
// challenge checks which two spells were taken, not on which key. Applied to the view as well, so challenges
// and build links made before this show it the same way.)
const flashFirst = (spells) => [...spells].sort((a, b) => Number(b.id === 'SummonerFlash') - Number(a.id === 'SummonerFlash'));

// Frozen, ID-based requirements stored with the challenge. Verification only ever uses this snapshot.
// partial (standard builds): runes and spells may be left out; only what is filled in has to exist.
export function resolveBuild(raw, position, core, { partial = false } = {}) {
  const unresolved = [];
  const resolveItems = (names = []) => names.map((name) => {
    const ids = core.itemIdsByNorm.get(norm(name));
    if (!ids?.length) { unresolved.push(name); return null; }
    const gold = Math.max(...ids.map((id) => core.items[id]?.gold || 0));
    return { name: core.items[ids[0]]?.name || name, ids, gold };
  }).filter(Boolean);

  const ks = core.keystones.get(norm(raw.keystone));
  if (!ks && !(partial && !raw.keystone)) unresolved.push(raw.keystone);
  const primary = ks ? core.runeById.get(ks.styleId) : null;
  const secondary = core.styles.get(norm(raw.secondary));
  if (!secondary && !(partial && !raw.secondary)) unresolved.push(raw.secondary);
  const wanted = partial && !(raw.spells || []).length ? [] : spellsForPosition(raw.spells || [], position);
  const spells = flashFirst(wanted.map((name) => {
    const s = core.spells.get(norm(name));
    if (!s) { unresolved.push(name); return null; }
    return { key: s.key, id: s.id, name: s.name, image: s.image };
  }).filter(Boolean));

  const coreItems = resolveItems(raw.core);
  return {
    name: raw.name,
    generated: Boolean(raw.generated),
    theme: raw.theme || null,
    skill: raw.skill || null,
    keystone: ks ? { id: ks.id, name: ks.name, icon: ks.icon, styleId: ks.styleId } : null,
    primaryStyle: primary ? { id: primary.id, name: primary.name, icon: primary.icon } : null,
    secondaryStyle: secondary ? { id: secondary.id, name: secondary.name, icon: secondary.icon } : null,
    spells,
    core: coreItems,
    optional: resolveItems(raw.optional),
    situational: resolveItems(raw.situational),
    boots: resolveItems(raw.boots),
    minCore: Math.max(1, Math.min(raw.minCore || 1, coreItems.length || 1)),
    // whose idea the build is (a community guide: author, site, link, the guide's patch) and what it is about
    by: raw.by && (raw.by.author || raw.by.source) ? { author: raw.by.author || null, source: raw.by.source || null, url: raw.by.url || null, patch: raw.by.patch || null } : null,
    idea: raw.idea || null,
    patch: core.version,
    unresolved,
  };
}

// Localized view of a build snapshot for the browser.
export function buildView(build, names, version) {
  if (!build) return null;
  const item = (it) => ({ id: it.ids[0], name: names?.items?.[it.ids[0]] || it.name, img: img.item(version, it.ids[0]), gold: it.gold });
  return {
    name: build.name,
    generated: build.generated,
    skill: build.skill,
    keystone: build.keystone && { name: names?.runes?.[build.keystone.id] || build.keystone.name, img: img.rune(build.keystone.icon) },
    primaryStyle: build.primaryStyle && { name: names?.runes?.[build.primaryStyle.id] || build.primaryStyle.name, img: img.rune(build.primaryStyle.icon) },
    secondaryStyle: build.secondaryStyle && { name: names?.runes?.[build.secondaryStyle.id] || build.secondaryStyle.name, img: img.rune(build.secondaryStyle.icon) },
    spells: flashFirst(build.spells).map((s) => ({ name: names?.spells?.[s.key] || s.name, img: img.spell(version, s.image) })),
    core: build.core.map(item),
    optional: build.optional.map(item),
    situational: build.situational.map(item),
    boots: build.boots.map(item),
    minCore: build.minCore,
    by: build.by || null,
    idea: build.idea || null,
  };
}

// Standard builds: the operator's own recommendation per champion and position, entered by hand in the admin
// page ({ builds: { "<champion name>": { "<POSITION>": raw build } } }). They are shown next to a normal roll as
// a tip and are never part of a challenge: a normal spin counts with any build.
export const NO_STDBUILDS = { builds: {} };
// A standard build may also carry the whole rune page, the items to start with, choices for the fourth item,
// other common cores, and, where it was taken over from a statistics site, that site's figures with their source
// (name, link, sample, patch, date). The stat shards are not part of Riot's rune file; these are their names.
const SHARD_ICON = {
  'Adaptive Force': 'StatModsAdaptiveForceIcon', 'Attack Speed': 'StatModsAttackSpeedIcon', 'Ability Haste': 'StatModsCDRScalingIcon',
  'Move Speed': 'StatModsMovementSpeedIcon', 'Health Scaling': 'StatModsHealthScalingIcon', Health: 'StatModsHealthPlusIcon',
  'Tenacity and Slow Resist': 'StatModsTenacityIcon',
};
export const SHARDS = Object.keys(SHARD_ICON);
export const STD_STATS = ['roleRate', 'winRate', 'pickRate', 'corePick', 'coreWin', 'runePick'];

// (looked up on every roll and on every poll of a room: the table is indexed once per version of the data)
const stdIndex = new WeakMap();
export function rawStandardFor(champ, position, data) {
  const table = data?.builds;
  if (!table) return null;
  let index = stdIndex.get(table);
  if (!index) {
    index = new Map(Object.entries(table).map(([name, byPosition]) => [norm(name), byPosition]));
    stdIndex.set(table, index);
  }
  return index.get(norm(champ.name))?.[position] || null;
}

// The standard build for one roll, for the browser. Parts that are not filled in, or that left the game with a
// patch, are simply not shown (the patch check reports them); without a core item there is nothing to show.
export function guideView(gd, core, names, { championId, position, spinType }) {
  if (spinType !== 'normal') return null;
  const champ = core.championById.get(championId);
  const raw = champ ? rawStandardFor(champ, position, gd?.stdbuilds) : null;
  if (!raw) return null;
  const b = resolveBuild({ ...raw, name: '', minCore: 1 }, position, core, { partial: true });
  if (!b.core.length) return null;
  const view = buildView(b, names, core.version);
  const item = (name) => {
    const id = core.itemIdsByNorm.get(norm(name))?.[0];
    return id ? { id, name: names?.items?.[id] || core.items[id]?.name || name, img: img.item(core.version, id), gold: core.items[id]?.gold || 0 } : null;
  };
  const items = (list) => (Array.isArray(list) ? list.map(item).filter(Boolean) : []);
  const rune = (name) => {
    const r = core.runeByNorm.get(norm(name));
    return r ? { name: names?.runes?.[r.id] || r.name, img: img.rune(r.icon) } : null;
  };
  const runes = (list) => (Array.isArray(list) ? list.map(rune).filter(Boolean) : []);
  view.starter = items(raw.starter);
  view.fourth = items(raw.fourth);
  view.runes = raw.runes ? { primary: runes(raw.runes.primary), secondary: runes(raw.runes.secondary), shards: (raw.runes.shards || []).filter((s) => SHARDS.includes(s)).map((s) => ({ name: s, img: img.rune(`perk-images/StatMods/${SHARD_ICON[s]}.png`) })) } : null;
  view.alts = (Array.isArray(raw.alts) ? raw.alts : []).map((a) => ({ label: a.label || null, items: items(a.items), pick: a.pick ?? null, win: a.win ?? null })).filter((a) => a.items.length);
  view.stats = raw.stats || null;
  view.src = raw.src || null;
  return view;
}

export const funbuildData = FUNBUILDS;
export const poolsData = POOLS_RAW;

// Pools, fun builds and standard builds in effect: the admin's saved version (database) or the files in data/.
// Every server instance keeps them for ten minutes: rolling then needs no database at all, and with few visitors
// the database gets to sleep in between (it is billed by the hour it is awake). Saving in the admin page clears
// the cache of the instance that saved; another instance may show the change up to ten minutes later.
const KEEP_MS = 10 * 60_000;
const RETRY_MS = 30_000; // after a read that failed: the last good data stays, and the database is asked again soon
let effective = null;    // { until, data, fromDb }
export function invalidateGameData() { effective = null; }

export async function gameData(db, { fresh = false } = {}) {
  if (!fresh && effective && Date.now() < effective.until) return effective.data;
  const data = { pools: POOLS_RAW, funbuilds: FUNBUILDS, stdbuilds: NO_STDBUILDS, key: 'file', source: { pools: 'file', funbuilds: 'file' }, updatedAt: null };
  // No database at hand, or it does not answer (asleep, busy): what the admin saved must not be swapped for the
  // files because of that. The last good data stays in use; only an instance that has none starts from the files.
  const makeDo = () => {
    if (effective?.fromDb) { effective.until = Date.now() + RETRY_MS; return effective.data; }
    effective = { until: Date.now() + RETRY_MS, data, fromDb: false };
    return data;
  };
  if (!db) return fresh ? data : makeDo();
  let rows;
  try {
    ({ rows } = await db.query(`SELECT key, value, updated_at FROM app_settings WHERE key IN ('pools', 'funbuilds', 'stdbuilds')`));
  } catch (err) {
    if (fresh) throw err;
    console.error('[gamedata] database did not answer:', err.message);
    return makeDo();
  }
  const keyParts = [];
  for (const r of rows) {
    if (r.key === 'pools') data.pools = r.value;
    if (r.key === 'funbuilds') data.funbuilds = r.value;
    if (r.key === 'stdbuilds') data.stdbuilds = r.value?.builds ? r.value : NO_STDBUILDS;
    data.source[r.key] = 'admin';
    keyParts.push(`${r.key}@${new Date(r.updated_at).getTime()}`);
    if (!data.updatedAt || new Date(r.updated_at) > new Date(data.updatedAt)) data.updatedAt = r.updated_at;
  }
  if (keyParts.length) data.key = keyParts.sort().join('|');
  effective = { until: Date.now() + KEEP_MS, data, fromDb: true };
  return data;
}
