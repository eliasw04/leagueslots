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

// A file of fun builds (community guides) becomes hand-made fun builds for Gold Spins:
//   { meta, builds: [{ name, champion, roles: ["JUNGLE", "MID"], patch: "26.18", idea, author, sourceUrl, partial,
//       runes: { keystone, secondaryTree, … }, summoners[2], skillMax: "W>Q>E", boots, items[], situational[] }] }
// The first three items are the core (they are what a Gold Spin checks), the rest of the item list is optional.
// A champion's first build is stored under the champion's name, further ones under "<champion>/<id>" with the
// champion named inside. A guide without keystone, second tree, two spells or items cannot be a challenge and is
// left out.
export function convertFunBuildsFile(file, { boughtAs = {}, champions = [] } = {}) {
  if (!file || typeof file !== 'object' || !Array.isArray(file.builds)) throw new Error('unknown_format');
  const known = new Map(champions.map((n) => [norm(n), n]));
  const item = (name) => boughtAs[norm(name)] || String(name);
  const items = (list) => [...new Set((Array.isArray(list) ? list : []).filter((n) => typeof n === 'string' && n).map(item))];
  const site = (url) => {
    try {
      const host = new URL(url).hostname.replace(/^www\./, '').replace(/^en\./, '');
      return host === 'funleaguebuilds.de' ? 'FunLeagueBuilds' : host.slice(0, 40);
    } catch { return ''; }
  };
  const entries = [];
  const incomplete = [];
  const unknownChampions = [];
  const perChampion = new Map();
  for (const g of file.builds) {
    if (!g || typeof g.champion !== 'string') continue;
    const champion = champions.length ? known.get(norm(g.champion)) : g.champion;
    if (!champion) { unknownChampions.push(g.champion); continue; }
    const page = g.runes && typeof g.runes === 'object' ? g.runes : {};
    const spells = (Array.isArray(g.summoners) ? g.summoners : []).filter((n) => typeof n === 'string' && n).slice(0, 2);
    const all = items(g.items);
    const name = text(g.name, 60);
    if (g.partial || !name || !page.keystone || !page.secondaryTree || spells.length !== 2 || !all.length) { incomplete.push(name || g.champion); continue; }
    const b = { name, keystone: String(page.keystone), secondary: String(page.secondaryTree), spells };
    const skill = String(g.skillMax || '').toUpperCase().match(/[QWER]/g);
    if (skill) b.skill = skill.slice(0, 4).join(' > ');
    b.core = all.slice(0, 3);
    b.optional = all.slice(3, 12);
    b.situational = items(g.situational).filter((n) => !all.includes(n)).slice(0, 12);
    b.boots = g.boots ? items([g.boots]) : [];
    b.minCore = 1;
    const roles = [...new Set((Array.isArray(g.roles) ? g.roles : []).map((r) => POSITION[String(r).toUpperCase()]).filter(Boolean))];
    if (roles.length) b.roles = roles;
    const url = typeof g.sourceUrl === 'string' && g.sourceUrl.startsWith('https://') && g.sourceUrl.length <= 300 ? g.sourceUrl : null;
    const by = {};
    if (text(g.author, 40)) by.author = text(g.author, 40);
    if (url && site(url)) { by.source = site(url); by.url = url; }
    if (/^\d+\.\d+$/.test(String(g.patch || ''))) by.patch = String(g.patch);
    if (by.author || by.source) b.by = by;
    if (text(g.idea, 240)) b.idea = text(g.idea, 240);
    const n = perChampion.get(champion) || 0;
    perChampion.set(champion, n + 1);
    const slug = String(g.id || g.name || n + 1).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || String(n + 1);
    if (n) b.champion = champion;
    entries.push({ key: n ? `${champion}/${slug}` : champion, champion, build: b });
  }
  const sources = [...new Set(entries.map((e) => e.build.by?.source).filter(Boolean))];
  return { entries, info: { builds: entries.length, champions: perChampion.size, sources, incomplete, unknownChampions } };
}
