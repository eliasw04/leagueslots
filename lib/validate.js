// Checks pools and fun builds against a Data Dragon patch. Used by the admin page (before saving),
// the weekly patch check and `npm run validate-data`.
import { POSITIONS } from './config.js';
import { norm } from './ddragon.js';
import { getPools, rawBuildFor, resolveBuild, FALLBACK_POSITION } from './gamedata.js';

// The data is stored in the database and read for every spin, so its shape and size are limited.
const LIMITS = { text: 60, skill: 30, list: 12, curated: 300, themes: 50, bytes: 256 * 1024 };
const THEME_KEY = /^[a-z0-9_-]{2,40}$/;
const LISTS = ['core', 'optional', 'situational', 'boots'];

export function validateGameData(core, { pools, funbuilds }) {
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

  // Every champion that can be rolled must get a complete build on each of its positions.
  if (!problems.length) {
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
