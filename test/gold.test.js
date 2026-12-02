// Gold Spins and the collection: a Fun Build a player has won does not come again for that champion; with no
// other Fun Build left, the champion no longer comes as a Gold Spin for that player. The chance of Gold stays.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch } from '../lib/riot.js';
import { getCore } from '../lib/ddragon.js';
import { getPools, rawBuildsFor, rawBuildFor, resolveBuild, buildId, gameData, invalidateGameData, funbuildData } from '../lib/gamedata.js';
import { goldFor, goldDoneOf, goldBuildsOf } from '../lib/gold.js';
import { freshGold, rollPlan, rollTeamPlans } from '../lib/spin.js';
import { setSetting, deleteSetting } from '../lib/settings.js';
import { secureRandom } from '../lib/security.js';
import { RULES } from '../lib/config.js';
import { call, sessionCookie, riotMock } from './helpers.js';

let db;
let riotState;
let core;
let pools;
let gd;
const goldChance = RULES.goldChance;

before(async () => {
  db = await createMemoryDb();
  setDbForTests(db);
  const mock = riotMock();
  riotState = mock.state;
  setRiotFetch(mock.fetch, async () => {});
  core = await getCore();
  invalidateGameData();
  gd = await gameData(db);
  pools = getPools(core, gd.pools, gd.key);
});
after(() => { RULES.goldChance = goldChance; invalidateGameData(); });

async function link(riotId, puuid) {
  const [gameName, tagLine] = riotId.split('#');
  riotState.accounts[riotId.toLowerCase()] = { puuid, gameName, tagLine };
  const r = await call('POST', 'auth/dev-link', { body: { riotId, platform: 'euw1' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { cookie: sessionCookie(r), user: (await db.query('SELECT * FROM users WHERE puuid = $1', [puuid])).rows[0] };
}

// A Gold challenge the player has won, written straight into the database.
let wins = 0;
async function won(user, champion, position, raw, funbuilds = gd.funbuilds) {
  const build = resolveBuild(raw || rawBuildFor(champion, funbuilds, position), position, core);
  await db.query(
    `INSERT INTO challenges (user_id, spin_type, champion_id, champion_key, champion_name, position, build, status, expires_at, resolved_at, match_id, points)
     VALUES ($1, 'gold', $2, $3, $4, $5, $6::jsonb, 'completed', now() + interval '1 day', now(), $7, 200)`,
    [user.id, champion.id, champion.key, champion.name, position, JSON.stringify(build), `TEST_${++wins}`]);
}
const doneOf = async (user) => (await goldDoneOf(db, [user.id])).get(user.id);

test('a build keeps its identity from the game data into the challenge', () => {
  const teemo = core.championById.get('Teemo');
  const raw = rawBuildFor(teemo, funbuildData, 'TOP');
  assert.equal(buildId(resolveBuild(raw, 'TOP', core)), buildId(raw));
  // a generated build is the same build on every role (only the spells differ: Smite in the jungle)
  const plain = core.champions.find((c) => rawBuildsFor(c, funbuildData, 'TOP')[0].generated);
  assert.equal(buildId(rawBuildFor(plain, funbuildData, 'JUNGLE')), buildId(rawBuildFor(plain, funbuildData, 'TOP')));
  assert.notEqual(buildId({ name: 'Shroom Fortress', generated: false }), buildId({ name: 'Shroom Fortress', generated: true }));
  assert.equal(buildId({ name: '  AP  Meteor ' }), buildId({ name: 'ap meteor' }));
});

test('a champion with two Fun Builds: the won one does not come again, then none is left', () => {
  const ahri = core.championById.get('Ahri');
  const base = { keystone: 'Electrocute', secondary: 'Domination', spells: ['Flash', 'Ignite'], core: ["Rabadon's Deathcap"], optional: [], situational: [], boots: [] };
  const fb = { ...funbuildData, curated: { ...funbuildData.curated, Ahri: { ...base, name: 'First Idea' }, 'Ahri 2': { ...base, champion: 'Ahri', name: 'Second Idea' } } };
  assert.equal(rawBuildsFor(ahri, fb, 'MIDDLE').length, 2);

  const nothing = goldFor(fb, null);
  assert.equal(nothing.left(ahri, 'MIDDLE').length, 2);
  const seen = new Set();
  for (let i = 0; i < 60; i++) seen.add(nothing.pick(ahri, 'MIDDLE', secureRandom).name);
  assert.deepEqual([...seen].sort(), ['First Idea', 'Second Idea'], 'without a win both builds come');

  const one = goldFor(fb, new Map([['Ahri', new Set([buildId({ name: 'First Idea' })])]]));
  assert.equal(one.open(ahri, 'MIDDLE'), true);
  for (let i = 0; i < 40; i++) assert.equal(one.pick(ahri, 'MIDDLE', secureRandom).name, 'Second Idea');

  const both = goldFor(fb, new Map([['Ahri', new Set([buildId({ name: 'First Idea' }), buildId({ name: 'Second Idea' })])]]));
  assert.equal(both.open(ahri, 'MIDDLE'), false);
  assert.ok(both.pick(ahri, 'MIDDLE', secureRandom).name, 'asked all the same (everything is won), a build still comes');
  // somebody else's champion is not touched
  assert.equal(both.open(core.championById.get('Teemo'), 'TOP'), true);

  const count = (set) => goldBuildsOf(ahri, pools, fb, set);
  assert.deepEqual(count(undefined), { total: 2, done: 0, left: 2 });
  assert.deepEqual(count(new Set([buildId({ name: 'Second Idea' })])), { total: 2, done: 1, left: 1 });
  assert.deepEqual(count(new Set([buildId({ name: 'Second Idea' }), buildId({ name: 'First Idea' }), buildId({ name: 'An Old One' })])), { total: 2, done: 2, left: 0 });
});

test('freshGold: only a Gold Spin with a won build changes its champion, and only to one that is left', () => {
  const top = pools.TOP;
  const [a, b, c] = top;
  const openOnly = (...ids) => (champion) => ids.includes(champion.id);
  const normal = { position: 'TOP', champion: a, spinType: 'normal' };
  assert.equal(freshGold({ roll: normal, pools, open: openOnly(b.id), rng: secureRandom }), normal, 'a Normal Spin is left alone');
  const fine = { position: 'TOP', champion: b, spinType: 'gold' };
  assert.equal(freshGold({ roll: fine, pools, open: openOnly(b.id), rng: secureRandom }), fine, 'a Gold Spin with a build left stays');
  const stale = { position: 'TOP', champion: a, spinType: 'gold' };
  const picked = new Set();
  for (let i = 0; i < 200; i++) {
    const r = freshGold({ roll: stale, pools, open: openOnly(b.id, c.id), rng: secureRandom });
    assert.equal(r.spinType, 'gold');
    assert.equal(r.position, 'TOP');
    picked.add(r.champion.id);
  }
  assert.deepEqual([...picked].sort(), [b.id, c.id].sort(), 'each champion that is left can come');
  // with every build on the role won the roll stays (a build comes again rather than Gold going away)
  assert.equal(freshGold({ roll: stale, pools, open: () => false, rng: secureRandom }), stale);
  // a team: a champion another seat has is not taken
  for (let i = 0; i < 50; i++) assert.equal(freshGold({ roll: stale, pools, open: openOnly(b.id, c.id), rng: secureRandom, used: new Set([b.id]) }).champion.id, c.id);
  // no account: nothing to go by
  assert.equal(freshGold({ roll: stale, pools, open: null, rng: secureRandom }), stale);
});

test('2nd Role in a Gold Spin: the other picks are champions with a build left, where there are any', () => {
  const main = { position: 'TOP', champion: pools.TOP[0], spinType: 'gold' };
  const keep = new Set([pools.TOP[3].id, pools.TOP[4].id, pools.MIDDLE[5].id, pools.MIDDLE[6].id, pools.MIDDLE[7].id]);
  const prefer = (champion) => keep.has(champion.id);
  for (let i = 0; i < 80; i++) {
    const plan = rollPlan({ pools, positions: ['TOP', 'MIDDLE'], main, rng: secureRandom, prefer });
    assert.deepEqual(plan.map((a) => a.slot), ['a2', 'b', 'b2']);
    assert.ok(plan.every((a) => keep.has(a.champion.id)), JSON.stringify(plan.map((a) => a.champion.id)));
    assert.equal(new Set([main.champion.id, ...plan.map((a) => a.champion.id)]).size, 4);
  }
  // nobody left to prefer: the picks come as before
  const any = rollPlan({ pools, positions: ['TOP', 'MIDDLE'], main, rng: secureRandom, prefer: () => false });
  assert.equal(any.length, 3);
  // a duo: each seat by its own player
  const slots = [main, { position: 'JUNGLE', champion: pools.JUNGLE[0], spinType: 'normal' }];
  for (let i = 0; i < 40; i++) {
    const [first, second] = rollTeamPlans({ pools, positions: ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM'], slots, rng: secureRandom, prefers: [(champion, position) => position !== 'TOP' || keep.has(champion.id), null] });
    assert.ok(keep.has(first.find((a) => a.slot === 'a2').champion.id));
    assert.equal(second.length, 3);
  }
});

test('API: Gold stays as likely, but a champion whose Fun Build is won no longer comes as Gold', async () => {
  const { cookie, user } = await link('Goldie#EUW', 'PUUID-GOLD');
  const keep = pools.TOP[7];
  for (const c of pools.TOP) if (c.id !== keep.id) for (const raw of rawBuildsFor(c, gd.funbuilds, 'TOP')) await won(user, c, 'TOP', raw);
  const done = await doneOf(user);
  assert.equal(done.size, pools.TOP.length - 1);
  const mine = goldFor(gd.funbuilds, done);

  RULES.goldChance = 1; // every roll is a Gold Spin
  for (let i = 0; i < 14; i++) {
    const r = await call('POST', 'spin', { cookie, ip: `10.7.0.${i}`, body: { mode: 'solo', positions: ['TOP'], planB: i % 2 === 0 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.spin.spinType, 'gold');
    assert.equal(r.body.spin.champion.id, keep.id, 'the one champion on Top whose Fun Build is not won yet');
    assert.ok(r.body.spin.build?.name);
    for (const a of r.body.spin.plan) {
      assert.equal(a.spinType, 'gold');
      // on Top nobody else is left (the reserve is any other champion); on the second role everybody with a build left
      if (a.position !== 'TOP') assert.ok(mine.open(core.championById.get(a.champion.id), a.position), `${a.champion.id} on ${a.position} has a build left`);
      else assert.notEqual(a.champion.id, keep.id);
    }
  }
  // a guest is not held to anybody's collection
  const guests = new Set();
  for (let i = 0; i < 40; i++) guests.add((await call('POST', 'spin', { ip: `10.8.0.${i}`, body: { mode: 'solo', positions: ['TOP'] } })).body.spin.champion.id);
  assert.ok(guests.size > 5);

  // the chance of Gold is the rule's, whatever is won: with Normal Spins only, nothing turns gold or changes
  RULES.goldChance = 0;
  const normals = new Set();
  for (let i = 0; i < 40; i++) {
    const r = await call('POST', 'spin', { cookie, ip: `10.9.0.${i}`, body: { mode: 'solo', positions: ['TOP'] } });
    assert.equal(r.body.spin.spinType, 'normal');
    normals.add(r.body.spin.champion.id);
  }
  assert.ok(normals.size > 5, 'Normal Spins still roll every champion');

  // the last one won as well: Gold still comes (a build comes again rather than Gold going away)
  for (const raw of rawBuildsFor(keep, gd.funbuilds, 'TOP')) await won(user, keep, 'TOP', raw);
  RULES.goldChance = 1;
  const again = new Set();
  for (let i = 0; i < 30; i++) {
    const r = await call('POST', 'spin', { cookie, ip: `10.10.0.${i}`, body: { mode: 'solo', positions: ['TOP'] } });
    assert.equal(r.body.spin.spinType, 'gold');
    again.add(r.body.spin.champion.id);
  }
  assert.ok(again.size > 5);
  RULES.goldChance = 0;
});

test('API: a second Fun Build brings the champion back as Gold, with that build; the collection counts', async () => {
  const { cookie, user } = await link('Twice#EUW', 'PUUID-TWICE');
  const ahri = core.championById.get('Ahri');
  const base = { keystone: 'Electrocute', secondary: 'Domination', spells: ['Flash', 'Ignite'], core: ["Rabadon's Deathcap", "Zhonya's Hourglass"], optional: ['Void Staff'], situational: [], boots: ["Sorcerer's Shoes"], minCore: 1 };
  const fb = JSON.parse(JSON.stringify(gd.funbuilds));
  fb.curated.Ahri = { ...base, name: 'First Idea' };
  await setSetting(db, 'funbuilds', fb);
  invalidateGameData();
  try {
    const one = await gameData(db);
    assert.equal(rawBuildsFor(ahri, one.funbuilds, 'MIDDLE').length, 1);
    // everybody on Mid is won, Ahri with her only build too
    for (const c of pools.MIDDLE) for (const raw of rawBuildsFor(c, one.funbuilds, 'MIDDLE')) await won(user, c, 'MIDDLE', raw, one.funbuilds);
    let detail = await call('GET', 'collection/Ahri', { cookie });
    assert.equal(detail.body.goldBuilds.done, detail.body.goldBuilds.total);
    assert.equal(detail.body.goldBuilds.left, 0);

    // the owner stores a second Fun Build for Ahri: she is the one champion on Mid with something left
    fb.curated['Ahri 2'] = { ...base, champion: 'Ahri', name: 'Second Idea', core: ["Luden's Companion", 'Shadowflame'] };
    await setSetting(db, 'funbuilds', fb);
    invalidateGameData();
    detail = await call('GET', 'collection/Ahri', { cookie });
    assert.deepEqual(detail.body.goldBuilds, { total: 2, done: 1, left: 1 });
    RULES.goldChance = 1;
    for (let i = 0; i < 12; i++) {
      const r = await call('POST', 'spin', { cookie, ip: `10.11.0.${i}`, body: { mode: 'solo', positions: ['MIDDLE'] } });
      assert.equal(r.body.spin.spinType, 'gold');
      assert.equal(r.body.spin.champion.id, 'Ahri');
      assert.equal(r.body.spin.build.name, 'Second Idea', 'never the build that is won already');
    }
    RULES.goldChance = 0;

    // won as well: the badge counts both
    await won(user, ahri, 'MIDDLE', rawBuildsFor(ahri, (await gameData(db)).funbuilds, 'MIDDLE').find((b) => b.name === 'Second Idea'));
    const col = await call('GET', 'collection', { cookie });
    const tile = col.body.champions.find((c) => c.id === 'Ahri');
    assert.equal(tile.state, 'gold');
    assert.equal(tile.goldDone, 2);
    detail = await call('GET', 'collection/Ahri', { cookie });
    assert.deepEqual(detail.body.goldBuilds, { total: 2, done: 2, left: 0 });
    assert.equal(detail.body.goldDone, 2);
  } finally {
    RULES.goldChance = 0;
    await deleteSetting(db, 'funbuilds');
    invalidateGameData();
  }
});

test('rooms: a linked member\'s Gold seat follows their collection, the others roll as ever', async () => {
  const { cookie, user } = await link('Roomie#EUW', 'PUUID-ROOMIE');
  const keepTop = pools.TOP[2];
  const keepJungle = pools.JUNGLE.find((c) => c.id !== keepTop.id && !pools.TOP.some((t) => t.id === c.id));
  for (const [position, keep] of [['TOP', keepTop], ['JUNGLE', keepJungle]]) {
    for (const c of pools[position]) if (c.id !== keep.id && c.id !== keepTop.id && c.id !== keepJungle.id) for (const raw of rawBuildsFor(c, gd.funbuilds, position)) await won(user, c, position, raw);
  }
  const mine = goldFor(gd.funbuilds, await doneOf(user));
  const room = await call('POST', 'rooms', { cookie, body: { size: 2 } });
  const { code, token } = room.body;
  const mate = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Mate' } });
  RULES.goldChance = 1;
  try {
    for (let i = 0; i < 10; i++) {
      await db.query('UPDATE users SET next_scored_spin_at = NULL');
      const spun = await call('POST', `rooms/${code}/spin`, { roomToken: token, ip: `10.12.0.${i}`, body: { positions: ['TOP', 'JUNGLE'], planB: i % 2 === 0 } });
      assert.equal(spun.status, 200, JSON.stringify(spun.body));
      const view = await call('GET', `rooms/${code}`, { roomToken: mate.body.token, ip: `10.13.0.${i}` });
      const slots = view.body.lastSpin.slots;
      assert.equal(new Set(slots.map((s) => s.champion.id)).size, 2);
      const seat = slots.find((s) => s.memberName === 'Roomie#EUW');
      assert.equal(seat.spinType, 'gold');
      assert.ok(mine.open(core.championById.get(seat.champion.id), seat.position), `${seat.champion.id} on ${seat.position} has a build left for the member`);
      assert.ok([keepTop.id, keepJungle.id].includes(seat.champion.id));
    }
  } finally {
    RULES.goldChance = 0;
  }
});
