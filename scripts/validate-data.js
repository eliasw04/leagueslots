// Checks data/pools.json and data/funbuilds.json against the CURRENT patch from Riot Data Dragon.
// Run after every League patch:  npm run validate-data
// (The admin page and the weekly patch check run the same checks on the version saved in the admin area.)
import './env.js';

const { getCore } = await import('../lib/ddragon.js');
const { funbuildData, poolsData } = await import('../lib/gamedata.js');
const { validateGameData } = await import('../lib/validate.js');

const core = await getCore();
const { problems, newChampions } = validateGameData(core, { pools: poolsData, funbuilds: funbuildData });
console.log(`Patch ${core.version}: ${core.champions.length} champions, ${Object.keys(core.items).length} Summoner's Rift items.`);
for (const c of newChampions) console.log(`  • ${c.name} is in no pool yet – rolled as ${c.position} until you add it`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`  • [${p.area}] ${p.message}`);
  process.exit(1);
}
console.log(newChampions.length ? 'Pools need an update for the new champions.' : 'All pools and fun builds are valid.');
