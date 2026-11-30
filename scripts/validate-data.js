// Checks data/pools.json and data/funbuilds.json against the CURRENT patch from Riot Data Dragon.
// Run after every League patch:  npm run validate-data
// Reports champions missing from all pools, unknown names and fun-build items/runes/spells that no longer exist.
import './env.js';

const { getCore } = await import('../lib/ddragon.js');
const { getPools, rawBuildFor, resolveBuild, funbuildData, poolsData, FALLBACK_POSITION } = await import('../lib/gamedata.js');
const { POSITIONS } = await import('../lib/config.js');
const { norm } = await import('../lib/ddragon.js');

const core = await getCore();
const problems = [];
const warn = (msg) => problems.push(msg);

// Pools
for (const pos of POSITIONS) {
  for (const name of poolsData[pos] || []) if (!core.championByNorm.get(norm(name))) warn(`pools.json ${pos}: unknown champion "${name}"`);
}
const listed = new Set(POSITIONS.flatMap((p) => (poolsData[p] || []).map((n) => core.championByNorm.get(norm(n))?.id)));
for (const c of core.champions) {
  if (!listed.has(c.id)) warn(`pools.json: ${c.name} (new champion?) is missing – rolled as ${FALLBACK_POSITION[c.tags?.[0]] || 'TOP'} until you add it`);
}
const pools = getPools(core);

// Curated builds reference real champions
for (const name of Object.keys(funbuildData.curated)) if (!core.championByNorm.get(norm(name))) warn(`funbuilds.json curated: unknown champion "${name}"`);

// Every build that can be rolled resolves on this patch
const seen = new Set();
for (const pos of POSITIONS) {
  for (const champ of pools[pos]) {
    const b = resolveBuild(rawBuildFor(champ), pos, core);
    for (const u of b.unresolved) {
      const key = `${b.theme || champ.name}:${u}`;
      if (seen.has(key)) continue;
      seen.add(key);
      warn(`funbuilds.json ${b.theme ? `theme "${b.theme}"` : `curated "${champ.name}"`}: "${u}" does not exist on patch ${core.version}`);
    }
  }
}

console.log(`Patch ${core.version}: ${core.champions.length} champions, ${Object.keys(core.items).length} Summoner's Rift items.`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`  • ${p}`);
  process.exit(1);
}
console.log('All pools and fun builds are valid.');
