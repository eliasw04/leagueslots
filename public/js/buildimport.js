// Turns a builds file taken from a statistics site into LeagueSlots' standard builds: one build per champion and
// role, with the site's figures and where they come from. No page and no network in here, so it can be tested.
//
// The format read (the owner's export, one entry per champion):
//   { meta: { source: "op.gg (Ranked Solo/Duo, Emerald+, Global)", patch: "26.23 …", generated: "2026-12-02" },
//     champions: [{ name, roles: [{ role: "TOP|JUNGLE|MID|ADC|SUPPORT", roleRate, winRate, pickRate, sourceUrl,
//       builds: [{ label, runes: { keystone, primary[3], secondaryTree, secondary[2], shards[3], pick }, skillMax: "Q>E>W",
//                  summoners[2], starter[], boots, core[], corePick, coreWinRate, fourth[] }, …],
//       otherCores: [{ items[], pick, winRate }] }] }] }
// builds[0] is the most played build of the role and becomes the standard build; further builds (another damage
// type) and the other cores are kept as alternatives.

const POSITION = { TOP: 'TOP', JUNGLE: 'JUNGLE', JGL: 'JUNGLE', MID: 'MIDDLE', MIDDLE: 'MIDDLE', ADC: 'BOTTOM', BOT: 'BOTTOM', BOTTOM: 'BOTTOM', SUPPORT: 'UTILITY', SUP: 'UTILITY', UTILITY: 'UTILITY' };
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const rate = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v * 100) / 100 : undefined);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const MAX_ALTS = 5;

// "op.gg (Ranked Solo/Duo, Emerald+, Global)" → the site's name and the sample it stands for
function readSource(source) {
  const m = String(source || '').trim().match(/^([^()]+?)\s*(?:\((.+)\))?$/);
  const raw = text(m?.[1] || '', 40);
  return { name: /^op\.gg$/i.test(raw) ? 'OP.GG' : raw, scope: text(m?.[2] || '', 80) };
}

// boughtAs: grown items by the name they are bought under (normalised name → name), from the server.
// champions: optional list of known champion names, to store builds under the name Riot uses.
export function convertBuildsFile(file, { boughtAs = {}, champions = [] } = {}) {
  if (!file || typeof file !== 'object' || !Array.isArray(file.champions)) throw new Error('unknown_format');
  const meta = file.meta && typeof file.meta === 'object' ? file.meta : {};
  const source = readSource(meta.source);
  if (!source.name) throw new Error('no_source');
  const patch = String(meta.patch || '').match(/\d+\.\d+/)?.[0] || '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(meta.generated || '')) ? meta.generated : '';
  const known = new Map(champions.map((n) => [norm(n), n]));

  const renamed = new Map();
  const item = (name) => {
    const bought = boughtAs[norm(name)];
    if (!bought) return String(name);
    renamed.set(String(name), bought);
    return bought;
  };
  const items = (list) => [...new Set((Array.isArray(list) ? list : []).filter((n) => typeof n === 'string' && n).map(item))];
  const names = (list, max) => (Array.isArray(list) ? list : []).filter((n) => typeof n === 'string' && n).slice(0, max);

  const builds = {};
  const skipped = [];
  const unknownChampions = [];
  let roles = 0;
  for (const c of file.champions) {
    if (!c || typeof c.name !== 'string') continue;
    const champion = champions.length ? known.get(norm(c.name)) : c.name;
    if (!champion) { unknownChampions.push(c.name); continue; }
    for (const r of Array.isArray(c.roles) ? c.roles : []) {
      const position = POSITION[String(r?.role || '').toUpperCase()];
      const main = Array.isArray(r?.builds) ? r.builds[0] : null;
      const core = items(main?.core);
      if (!position || !core.length) { skipped.push(`${c.name} ${r?.role ?? '?'}`); continue; }
      const page = main.runes && typeof main.runes === 'object' ? main.runes : {};
      const b = {};
      if (page.keystone) b.keystone = String(page.keystone);
      if (page.secondaryTree) b.secondary = String(page.secondaryTree);
      const spells = names(main.summoners, 2);
      if (spells.length) b.spells = spells;
      const skill = String(main.skillMax || '').toUpperCase().match(/[QWER]/g);
      if (skill) b.skill = skill.slice(0, 4).join(' > ');
      b.core = core;
      if (main.boots) b.boots = items([main.boots]);
      const starter = items(main.starter).slice(0, 6);
      if (starter.length) b.starter = starter;
      const fourth = items(main.fourth).filter((n) => !core.includes(n)).slice(0, 6);
      if (fourth.length) b.fourth = fourth;
      const runes = {};
      if (names(page.primary, 3).length) runes.primary = names(page.primary, 3);
      if (names(page.secondary, 2).length) runes.secondary = names(page.secondary, 2);
      if (names(page.shards, 3).length) runes.shards = names(page.shards, 3);
      if (Object.keys(runes).length) b.runes = runes;

      // alternatives: the role's other builds (another damage type) first, then the other common cores
      const alts = [];
      const same = (list) => list.length === core.length && list.every((n, i) => n === core[i]);
      const addAlt = (list, pick, win, label) => {
        const its = items(list).slice(0, 6);
        if (!its.length || same(its) || alts.length >= MAX_ALTS || alts.some((a) => a.items.join('|') === its.join('|'))) return;
        const alt = { items: its };
        if (text(label, 20)) alt.label = text(label, 20);
        if (rate(pick) !== undefined) alt.pick = rate(pick);
        if (rate(win) !== undefined) alt.win = rate(win);
        alts.push(alt);
      };
      for (const other of r.builds.slice(1)) addAlt(other?.core, other?.corePick, other?.coreWinRate, other?.label);
      for (const other of Array.isArray(r.otherCores) ? r.otherCores : []) addAlt(other?.items, other?.pick, other?.winRate);
      if (alts.length) b.alts = alts;

      const stats = {};
      for (const [key, value] of [['roleRate', r.roleRate], ['winRate', r.winRate], ['pickRate', r.pickRate], ['corePick', main.corePick], ['coreWin', main.coreWinRate], ['runePick', page.pick]]) {
        if (rate(value) !== undefined) stats[key] = rate(value);
      }
      if (Object.keys(stats).length) b.stats = stats;

      b.src = { name: source.name };
      if (typeof r.sourceUrl === 'string' && r.sourceUrl.startsWith('https://') && r.sourceUrl.length <= 300) b.src.url = r.sourceUrl;
      if (source.scope) b.src.scope = source.scope;
      if (patch) b.src.patch = patch;
      if (date) b.src.date = date;

      builds[champion] = builds[champion] || {};
      builds[champion][position] = b;
      roles += 1;
    }
  }
  return {
    builds,
    info: { source: source.name, scope: source.scope, patch, date, champions: Object.keys(builds).length, roles, renamed: [...renamed.entries()], skipped, unknownChampions },
  };
}
