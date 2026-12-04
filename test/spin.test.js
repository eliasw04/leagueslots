// Rolling rules and game data integrity.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { getCore, patchName } from '../lib/ddragon.js';
import { patchName as patchNameInBrowser } from '../public/js/util.js';
import { getPools, rawBuildFor, resolveBuild, funbuildData } from '../lib/gamedata.js';
import { rollSolo, rollTeam, rollPlan, rollRoles, rollTeamRoles, rollTeamPlans, rollSpinType, cleanExclude, narrowPools } from '../lib/spin.js';
import { secureRandom } from '../lib/security.js';
import { POSITIONS, RULES } from '../lib/config.js';

let core;
let pools;
before(async () => {
  core = await getCore();
  pools = getPools(core);
});

describe('spins', () => {
  test('solo rolls only use the selected positions and that position\'s pool', () => {
    for (let i = 0; i < 400; i++) {
      const r = rollSolo({ pools, positions: ['JUNGLE', 'UTILITY'], rng: secureRandom });
      assert.ok(['JUNGLE', 'UTILITY'].includes(r.position));
      assert.ok(pools[r.position].some((c) => c.id === r.champion.id));
    }
  });

  test('unknown positions are rejected', () => {
    assert.throws(() => rollSolo({ pools, positions: ['SHOP'], rng: secureRandom }), /Select at least one position/);
  });

  test('team rolls: unique positions and unique champions for every size', () => {
    for (const size of [2, 3, 4, 5]) {
      for (let i = 0; i < 300; i++) {
        const team = rollTeam({ pools, size, rng: secureRandom });
        assert.equal(team.length, size);
        assert.equal(new Set(team.map((s) => s.position)).size, size);
        assert.equal(new Set(team.map((s) => s.champion.id)).size, size);
        for (const s of team) assert.ok(pools[s.position].some((c) => c.id === s.champion.id));
      }
    }
    assert.throws(() => rollTeam({ pools, size: 6, rng: secureRandom }));
  });

  test('team rolls can be limited to chosen roles', () => {
    for (let i = 0; i < 200; i++) {
      const duo = rollTeam({ pools, size: 2, rng: secureRandom, positions: ['BOTTOM', 'UTILITY'] });
      assert.deepEqual(duo.map((s) => s.position).sort(), ['BOTTOM', 'UTILITY']);
      const trio = rollTeam({ pools, size: 2, rng: secureRandom, positions: ['TOP', 'JUNGLE', 'MIDDLE'] });
      assert.ok(trio.every((s) => ['TOP', 'JUNGLE', 'MIDDLE'].includes(s.position)));
    }
    assert.throws(() => rollTeam({ pools, size: 3, rng: secureRandom, positions: ['TOP', 'MIDDLE'] }), /at least 3 roles/);
    assert.throws(() => rollTeam({ pools, size: 1, rng: secureRandom }));
  });

  test('Plan B: a second role from the chosen ones, a reserve per role, four different champions', () => {
    for (let i = 0; i < 400; i++) {
      const main = rollSolo({ pools, positions: ['JUNGLE', 'UTILITY'], rng: secureRandom });
      const plan = rollPlan({ pools, positions: ['JUNGLE', 'UTILITY'], main, rng: secureRandom });
      assert.deepEqual(plan.map((a) => a.slot), ['a2', 'b', 'b2']);
      const [a2, b, b2] = plan;
      const second = main.position === 'JUNGLE' ? 'UTILITY' : 'JUNGLE';
      assert.equal(a2.position, main.position);
      assert.equal(b.position, second);
      assert.equal(b2.position, second);
      assert.equal(new Set([main, ...plan].map((x) => x.champion.id)).size, 4);
      for (const x of plan) assert.ok(pools[x.position].some((c) => c.id === x.champion.id), `${x.champion.id} is in the ${x.position} pool`);
    }
  });

  test('Plan B: with one role chosen the second role is any other one', () => {
    const seen = new Set();
    for (let i = 0; i < 300; i++) {
      const main = rollSolo({ pools, positions: ['MIDDLE'], rng: secureRandom });
      const b = rollPlan({ pools, positions: ['MIDDLE'], main, rng: secureRandom }).find((a) => a.slot === 'b');
      assert.notEqual(b.position, 'MIDDLE');
      seen.add(b.position);
    }
    assert.equal(seen.size, 4, 'every other role turns up');
  });

  test('Plan B: a pool with nobody left gives no reserve, and never the same champion twice', () => {
    const one = (id) => [core.championById.get(id)];
    const tiny = { TOP: one('Garen'), JUNGLE: one('Garen'), MIDDLE: [], BOTTOM: [], UTILITY: [] };
    const main = { position: 'TOP', champion: core.championById.get('Garen') };
    assert.deepEqual(rollPlan({ pools: tiny, positions: ['TOP', 'JUNGLE'], main, rng: secureRandom }), []);
    const two = { ...tiny, JUNGLE: [core.championById.get('Garen'), core.championById.get('Amumu')] };
    assert.deepEqual(rollPlan({ pools: two, positions: ['TOP', 'JUNGLE'], main, rng: secureRandom }).map((a) => `${a.slot}:${a.champion.id}`), ['b:Amumu']);
  });

  test('a role only: one of the chosen roles, and with a second one, two different ones', () => {
    const seen = new Set();
    for (let i = 0; i < 300; i++) {
      const one = rollRoles({ pools, positions: ['TOP', 'BOTTOM'], rng: secureRandom });
      assert.ok(['TOP', 'BOTTOM'].includes(one.position));
      assert.equal(one.second, null);
      const two = rollRoles({ pools, positions: ['TOP', 'BOTTOM'], second: true, rng: secureRandom });
      assert.deepEqual([two.position, two.second].sort(), ['BOTTOM', 'TOP']);
      const single = rollRoles({ pools, positions: ['MIDDLE'], second: true, rng: secureRandom });
      assert.equal(single.position, 'MIDDLE');
      assert.notEqual(single.second, 'MIDDLE');
      seen.add(single.second);
    }
    assert.equal(seen.size, 4, 'with one role chosen the second is any other one');
    assert.throws(() => rollRoles({ pools, positions: ['SHOP'], rng: secureRandom }), /Select at least one position/);
  });

  test('roles only for a team: every seat a different role, no champion; a duo with a second role has four different ones', () => {
    const ALL = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
    const firstOfSeat0 = new Set();
    for (let i = 0; i < 300; i++) {
      for (const size of [2, 3, 4, 5]) {
        const team = rollTeamRoles({ pools, size, rng: secureRandom });
        assert.deepEqual(team.map((x) => x.seat), [...Array(size).keys()]);
        assert.equal(new Set(team.map((x) => x.position)).size, size, 'no role twice');
        assert.ok(team.every((x) => ALL.includes(x.position) && x.second === null && !('champion' in x)));
      }
      firstOfSeat0.add(rollTeamRoles({ pools, size: 5, rng: secureRandom })[0].position);
      // the chosen roles are kept to
      const three = rollTeamRoles({ pools, size: 3, positions: ['TOP', 'MIDDLE', 'UTILITY'], rng: secureRandom });
      assert.deepEqual(three.map((x) => x.position).sort(), ['MIDDLE', 'TOP', 'UTILITY']);
      // "2nd Role" is a duo's: four different roles; the second ones come from the chosen roles while there are any
      const duo = rollTeamRoles({ pools, size: 2, positions: ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM'], second: true, rng: secureRandom });
      assert.deepEqual(duo.flatMap((x) => [x.position, x.second]).sort(), ['BOTTOM', 'JUNGLE', 'MIDDLE', 'TOP']);
      const narrow = rollTeamRoles({ pools, size: 2, positions: ['TOP', 'JUNGLE', 'MIDDLE'], second: true, rng: secureRandom });
      const roles = narrow.flatMap((x) => [x.position, x.second]);
      assert.equal(new Set(roles).size, 4);
      assert.ok(['TOP', 'JUNGLE', 'MIDDLE'].every((p) => roles.includes(p)), 'the chosen roles are used up before any other');
      // a larger team has no second roles, whatever is asked
      assert.ok(rollTeamRoles({ pools, size: 3, second: true, rng: secureRandom }).every((x) => x.second === null));
    }
    assert.equal(firstOfSeat0.size, 5, 'every role can fall to the first seat');
    assert.throws(() => rollTeamRoles({ pools, size: 3, positions: ['TOP', 'MIDDLE'], rng: secureRandom }), /Select at least 3 roles/);
    assert.throws(() => rollTeamRoles({ pools, size: 6, rng: secureRandom }), (e) => e.code === 'invalid_size');
  });

  test('2nd Role for a duo: four different roles and eight different champions', () => {
    for (let i = 0; i < 300; i++) {
      const slots = rollTeam({ pools, size: 2, rng: secureRandom });
      const plans = rollTeamPlans({ pools, slots, rng: secureRandom });
      assert.equal(plans.length, 2);
      const roles = [];
      const champions = [];
      slots.forEach((main, k) => {
        assert.deepEqual(plans[k].map((a) => a.slot), ['a2', 'b', 'b2']);
        const [a2, b, b2] = plans[k];
        assert.equal(a2.position, main.position);
        assert.equal(b2.position, b.position);
        roles.push(main.position, b.position);
        champions.push(main.champion.id, ...plans[k].map((a) => a.champion.id));
        for (const x of plans[k]) assert.ok(pools[x.position].some((c) => c.id === x.champion.id));
      });
      assert.equal(new Set(roles).size, 4, 'whichever of their roles the two get, they never collide');
      assert.equal(new Set(champions).size, 8);
    }
    // the second roles come from the chosen roles as long as there are any left
    for (let i = 0; i < 100; i++) {
      const chosen = ['TOP', 'JUNGLE', 'MIDDLE', 'UTILITY'];
      const slots = rollTeam({ pools, size: 2, rng: secureRandom, positions: chosen });
      const plans = rollTeamPlans({ pools, positions: chosen, slots, rng: secureRandom });
      for (const plan of plans) assert.ok(chosen.includes(plan.find((a) => a.slot === 'b').position));
    }
  });

  test('Gold Spins are rare (10 %)', () => {
    assert.equal(rollSpinType(() => 0.05), 'gold');
    assert.equal(rollSpinType(() => 0.5), 'normal');
    let gold = 0;
    const n = 20_000;
    for (let i = 0; i < n; i++) if (rollSpinType(secureRandom) === 'gold') gold++;
    assert.ok(Math.abs(gold / n - 0.1) < 0.015, `gold rate ${gold / n}`);
  });

  test('server randomness stays in [0, 1)', () => {
    for (let i = 0; i < 5000; i++) {
      const v = secureRandom();
      assert.ok(v >= 0 && v < 1);
    }
  });
});

describe('game data', () => {
  test('every current champion can be rolled on at least one position', () => {
    const pooled = new Set(POSITIONS.flatMap((p) => pools[p].map((c) => c.id)));
    const missing = core.champions.filter((c) => !pooled.has(c.id)).map((c) => c.name);
    assert.deepEqual(missing, []);
  });

  test('a brand-new champion is rollable before pools.json is updated', () => {
    const newcomer = { id: 'Newcomer', key: 9999, name: 'Newcomer', tags: ['Marksman'], info: { attack: 8, magic: 2 } };
    const fake = { ...core, version: 'test-newcomer', champions: [...core.champions, newcomer] };
    const p = getPools(fake);
    assert.ok(p.BOTTOM.some((c) => c.id === 'Newcomer'));
    const b = resolveBuild(rawBuildFor(newcomer), 'BOTTOM', core);
    assert.deepEqual(b.unresolved, []);
  });

  test('every Gold Spin build resolves to real items, runes and spells', () => {
    const problems = [];
    for (const pos of POSITIONS) {
      for (const champ of pools[pos]) {
        const b = resolveBuild(rawBuildFor(champ), pos, core);
        if (b.unresolved.length) problems.push(`${champ.name}/${pos}: ${b.unresolved.join(', ')}`);
        if (b.core.length < 1 || !b.keystone || !b.secondaryStyle || b.spells.length !== 2) problems.push(`${champ.name}/${pos}: incomplete`);
        if (pos === 'JUNGLE' && !b.spells.some((s) => s.id === 'SummonerSmite')) problems.push(`${champ.name}: jungle without Smite`);
        if (pos !== 'JUNGLE' && b.spells.some((s) => s.id === 'SummonerSmite')) problems.push(`${champ.name}/${pos}: Smite outside jungle`);
      }
    }
    assert.deepEqual(problems, []);
  });

  test('generated builds never use the class\'s standard build', () => {
    const STANDARD = {
      AD: { Marksman: 'crit', Assassin: 'lethality', Fighter: 'juggernaut', Tank: 'tank', Support: 'lethality' },
      AP: { Mage: 'apnuke', Assassin: 'apnuke', Fighter: 'apbruiser', Tank: 'burntank' },
    };
    for (const [type, byClass] of Object.entries(STANDARD)) {
      for (const [cls, standard] of Object.entries(byClass)) {
        assert.ok(!funbuildData.policy[type][cls].includes(standard), `${type} ${cls} may roll ${standard}`);
      }
    }
    const jinx = rawBuildFor(core.championById.get('Jinx'));
    assert.notEqual(jinx.theme, 'crit');
  });
});

test('the patch is shown under its official name, not under the version of the data files', () => {
  for (const name of [patchName, patchNameInBrowser]) {
    assert.equal(name('16.23.1'), '26.23');   // 2026: the data files say season 16
    assert.equal(name('15.1.1'), '25.1');     // 2025: the first year named this way
    assert.equal(name('16.3.1'), '26.3');     // single-digit patches are not padded
    assert.equal(name('14.24.1'), '14.24');   // older patches keep their name
    assert.equal(name(''), '');
    assert.equal(name(undefined), '');
  }
  assert.equal(patchName(core.version), '26.23');
});

// A visitor's own pool: champions they took out do not come, and no role is emptied.
test('own pool: excluded champions never come, on any kind of roll', () => {
  // everybody but the first six of each role is taken out (a champion in two roles is out of both)
  const keep = new Set(POSITIONS.flatMap((p) => pools[p].slice(0, 6).map((c) => c.id)));
  const exclude = cleanExclude(core.champions.map((c) => c.id).filter((id) => !keep.has(id)), core);
  const mine = narrowPools(pools, exclude);
  for (const p of POSITIONS) {
    assert.ok(mine[p].length >= RULES.minPoolPerRole);
    assert.ok(mine[p].every((c) => keep.has(c.id)));
  }
  for (let i = 0; i < 300; i++) {
    const solo = rollSolo({ pools: mine, rng: secureRandom });
    const plan = rollPlan({ pools: mine, main: solo, rng: secureRandom });
    const team = rollTeam({ pools: mine, size: 5, rng: secureRandom });
    for (const x of [solo, ...plan, ...team]) assert.ok(keep.has(x.champion.id), `${x.champion.id} was taken out`);
    assert.equal(new Set(team.map((x) => x.champion.id)).size, 5);
  }
  assert.equal(pools.TOP.length > mine.TOP.length, true, 'the full pools are not touched');
});

test('own pool: no role is emptied, and only a list of champion ids is taken', () => {
  assert.equal(cleanExclude(undefined, core), null);
  assert.equal(cleanExclude([], core), null);
  assert.equal(cleanExclude(['NotAChampion'], core), null, 'a champion that is gone is ignored');
  assert.equal(narrowPools(pools, null), pools);
  for (const bad of ['Ahri', { Ahri: true }, [1, 2], [null], ['x'.repeat(41)], new Array(501).fill('Ahri')]) {
    assert.throws(() => cleanExclude(bad, core), /not valid/);
  }
  // one role left with fewer than the minimum: refused
  const supports = pools.UTILITY.map((c) => c.id);
  assert.throws(() => narrowPools(pools, cleanExclude(supports.slice(0, supports.length - (RULES.minPoolPerRole - 1)), core)), /at least/);
  const ok = narrowPools(pools, cleanExclude(supports.slice(0, supports.length - RULES.minPoolPerRole), core));
  assert.equal(ok.UTILITY.length, RULES.minPoolPerRole);
});
