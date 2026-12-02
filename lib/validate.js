// Checks pools, fun builds and standard builds against a Data Dragon patch. Used by the admin page (before
// saving), the weekly patch check and `npm run validate-data`.
import { POSITIONS } from './config.js';
import { norm } from './ddragon.js';
import { getPools, rawBuildFor, resolveBuild, FALLBACK_POSITION } from './gamedata.js';

// The data is stored in the database and read for every spin, so its shape and size are limited.
const LIMITS = { text: 60, skill: 30, list: 12, curated: 300, themes: 50, bytes: 256 * 1024 };
const THEME_KEY = /^[a-z0-9_-]{2,40}$/;
const LISTS = ['core', 'optional', 'situational', 'boots'];
// Standard builds: one per champion and position at most, so the whole table stays well below these limits.
const STD_LIMITS = { champions: 400, bytes: 600 * 1024 };
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// Standard builds (the operator's tips for normal spins): known champions and positions, at least one core item,
// and everything that is filled in has to exist on this patch.
export function validateStdbuilds(core, stdbuilds) {
  const problems = [];
  const add = (message) => problems.push({ area: 'stdbuilds', message });
  const table = stdbuilds?.builds;
  if (!isObject(table)) { add('Standard builds are missing.'); return problems; }
  if (Object.keys(table).length > STD_LIMITS.champions || JSON.stringify(table).length > STD_LIMITS.bytes) { add('The standard builds are too large.'); return problems; }
  const text = (v) => v === undefined || (typeof v === 'string' && v.length <= LIMITS.text);
  const seen = new Set();
  for (const [name, byPosition] of Object.entries(table)) {
    const who = String(name).slice(0, LIMITS.text);
    const champ = core.championByNorm.get(norm(name));
    if (!champ) add(`Standard build for unknown champion "${who}".`);
    else if (seen.has(champ.id)) add(`${who}: listed twice.`);
    else seen.add(champ.id);
    if (!isObject(byPosition)) { add(`${who}: builds are missing.`); continue; }
    for (const [pos, raw] of Object.entries(byPosition)) {
      const label = `${who} (${String(pos).slice(0, 20)})`;
      if (!POSITIONS.includes(pos)) { add(`${label}: unknown position.`); continue; }
      const shapeOk = isObject(raw) && text(raw.keystone) && text(raw.secondary)
        && (raw.skill === undefined || (typeof raw.skill === 'string' && raw.skill.length <= LIMITS.skill))
        && (raw.spells === undefined || (Array.isArray(raw.spells) && raw.spells.length <= 2 && raw.spells.every((v) => typeof v === 'string' && v.length <= LIMITS.text)))
        && LISTS.every((l) => raw[l] === undefined || (Array.isArray(raw[l]) && raw[l].length <= LIMITS.list
          && raw[l].every((v) => typeof v === 'string' && v.length <= LIMITS.text)));
      if (!shapeOk) { add(`${label}: two spells and at most ${LIMITS.list} items per list.`); continue; }
      if (!raw.core?.length) { add(`${label}: at least one core item is required.`); continue; }
      const b = resolveBuild({ ...raw, name: '', minCore: 1 }, pos, core, { partial: true });
      for (const u of b.unresolved) add(`${label}: "${u}" does not exist on patch ${core.version}.`);
    }
  }
  return problems;
}

export function validateGameData(core, { pools, funbuilds, stdbuilds }) {
  const problems = [];
  const add = (area, message) => problems.push({ area, message });
  if (JSON.stringify({ pools, funbuilds }).length > LIMITS.bytes) add('funbuilds', 'The data is too large.');

  // Pools: known names, and every champion listed somewhere.
  if (!pools || typeof pools !== 'object') add('pools', 'Pools are missing.');
  const listed = new Set();
  for (const pos of POSITIONS) {
    const names = pools?.[pos];
    if (!Array.isArray(names)) { add('pools', `${pos}: list is missing.`); continue; }
    if (!names.length) add('pools', `${pos}: no champions.`);
    for (const name of names) {
      const champ = core.championByNorm.get(norm(name));
      if (champ) listed.add(champ.id); else add('pools', `${pos}: unknown champion "${name}".`);
    }
  }
  const newChampions = core.champions
    .filter((c) => !listed.has(c.id))
    .map((c) => ({ id: c.id, name: c.name, position: FALLBACK_POSITION[c.tags?.[0]] || 'TOP' }));

  // Fun builds: the structure, then every item, rune and spell on this patch.
  const fb = funbuilds || {};
  if (!fb.curated || !fb.themes || !fb.policy) add('funbuilds', 'Fun builds need curated, themes and policy.');
  const checkRaw = (label, raw, position = 'TOP') => {
    if (!raw?.name || !Array.isArray(raw.core) || !raw.core.length) { add('funbuilds', `${label}: name and at least one core item are required.`); return; }
    const shapeOk = typeof raw.name === 'string' && raw.name.length <= LIMITS.text
      && (raw.skill === undefined || (typeof raw.skill === 'string' && raw.skill.length <= LIMITS.skill))
      && Array.isArray(raw.spells) && raw.spells.length <= 2
      && [raw.keystone, raw.secondary, ...raw.spells].every((v) => v === undefined || (typeof v === 'string' && v.length <= LIMITS.text))
      && LISTS.every((l) => raw[l] === undefined || (Array.isArray(raw[l]) && raw[l].length <= LIMITS.list
        && raw[l].every((v) => typeof v === 'string' && v.length <= LIMITS.text)));
    if (!shapeOk) { add('funbuilds', `${label}: name up to ${LIMITS.text} characters, two spells, at most ${LIMITS.list} items per list.`); return; }
    const b = resolveBuild({ ...raw, minCore: raw.minCore || 1 }, position, core);
    for (const u of b.unresolved) add('funbuilds', `${label}: "${u}" does not exist on patch ${core.version}.`);
  };
  if (Object.keys(fb.curated || {}).length > LIMITS.curated) add('funbuilds', `At most ${LIMITS.curated} hand-made builds.`);
  if (Object.keys(fb.themes || {}).length > LIMITS.themes) add('funbuilds', `At most ${LIMITS.themes} themes.`);
  for (const key of Object.keys(fb.themes || {})) {
    if (!THEME_KEY.test(key)) add('funbuilds', `Theme key "${key.slice(0, 40)}": use 2–40 characters a–z, 0–9, _ or -.`);
  }
  for (const [name, raw] of Object.entries(fb.curated || {})) {
    if (!core.championByNorm.get(norm(name))) add('funbuilds', `Curated build for unknown champion "${name}".`);
    checkRaw(name, raw);
  }
  for (const [key, theme] of Object.entries(fb.themes || {})) checkRaw(`Theme ${key}`, theme);
  for (const type of ['AD', 'AP']) {
    for (const [cls, themes] of Object.entries(fb.policy?.[type] || {})) {
      if (!Array.isArray(themes) || !themes.length) add('funbuilds', `Policy ${type} ${cls}: no themes.`);
      for (const t of themes || []) if (!fb.themes?.[t]) add('funbuilds', `Policy ${type} ${cls}: unknown theme "${t}".`);
    }
  }

  if (stdbuilds !== undefined) problems.push(...validateStdbuilds(core, stdbuilds));

  // Every champion that can be rolled must get a complete build on each of its positions.
  if (!problems.some((p) => p.area !== 'stdbuilds')) {
    const rolled = getPools(core, pools, `validate:${Date.now()}`);
    for (const pos of POSITIONS) {
      for (const champ of rolled[pos]) {
        const b = resolveBuild(rawBuildFor(champ, fb), pos, core);
        if (b.unresolved.length || !b.core.length || !b.keystone || !b.secondaryStyle || b.spells.length !== 2) {
          add('funbuilds', `${champ.name} (${pos}): incomplete build (${b.unresolved.join(', ') || 'missing parts'}).`);
        }
      }
    }
  }
  return { problems, newChampions };
}
