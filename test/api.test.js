// End-to-end API flows against an in-memory Postgres with a mocked Riot API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch } from '../lib/riot.js';
import { getCore } from '../lib/ddragon.js';
import { rawBuildFor, resolveBuild, gameData, invalidateGameData } from '../lib/gamedata.js';
import { setSetting, deleteSetting } from '../lib/settings.js';
import { tryCreateChallenge } from '../lib/challenges.js';
import { config, RULES } from '../lib/config.js';
import { call, sessionCookie, riotMock, participant, match, timeline } from './helpers.js';

let db;
let riotState;
let core;
let tester; // session cookie of a linked player
const goldChance = RULES.goldChance;

before(async () => {
  db = await createMemoryDb();
  setDbForTests(db);
  const mock = riotMock();
  riotState = mock.state;
  setRiotFetch(mock.fetch, async () => {});
  core = await getCore();
  RULES.goldChance = 0; // deterministic normal spins; Gold Spins are created explicitly below
});
after(() => { RULES.goldChance = goldChance; });

async function link(riotId, puuid) {
  const [gameName, tagLine] = riotId.split('#');
  riotState.accounts[riotId.toLowerCase()] = { puuid, gameName, tagLine };
  const r = await call('POST', 'auth/dev-link', { body: { riotId, platform: 'euw1' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return sessionCookie(r);
}
const unthrottle = () => db.query('UPDATE users SET last_sync_at = NULL');
const userRow = async (puuid) => (await db.query('SELECT * FROM users WHERE puuid = $1', [puuid])).rows[0];

test('public config and static game data', async () => {
  const cfg = await call('GET', 'config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.body.env, 'development');
  assert.equal(cfg.body.rules.points.normal, 50);
  assert.equal(cfg.body.rules.points.gold, 200);
  const st = await call('GET', 'static');
  assert.equal(st.body.champions.length, core.champions.length);
  assert.deepEqual(Object.keys(st.body.pools), ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']);
});

test('guests can roll but never score', async () => {
  const r = await call('POST', 'spin', { body: { mode: 'solo' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.scored, false);
  assert.equal(r.body.practice.reason, 'not_linked');
  assert.ok(r.body.spin.champion.img.includes('ddragon.leagueoflegends.com'));
  assert.equal((await call('GET', 'me')).body.user, null);
});

test('cross-site state changes are rejected', async () => {
  const r = await call('POST', 'spin', { body: { mode: 'solo' }, origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'bad_origin');
});

test('normal challenge: one open challenge, verified win, +50, leaderboard opt-in', async () => {
  tester = await link('Tester#EUW', 'PUUID-A');
  const me = await call('GET', 'me', { cookie: tester });
  assert.equal(me.body.user.gameName, 'Tester');
  assert.equal(me.body.user.trackingAvailable, true);
  assert.match(me.body.user.icon, /profileicon\/29\.png$/);

  const spin = await call('POST', 'spin', { cookie: tester, body: { mode: 'solo', positions: ['MIDDLE'] } });
  assert.equal(spin.body.scored, true);
  const ch = spin.body.challenge;
  assert.equal(ch.status, 'active');
  assert.equal(ch.position, 'MIDDLE');

  const again = await call('POST', 'spin', { cookie: tester, body: { mode: 'solo' } });
  assert.equal(again.body.scored, false);
  assert.equal(again.body.practice.reason, 'open_challenge');

  riotState.matchIds['PUUID-A'] = ['EUW1_100'];
  riotState.matches.EUW1_100 = match({ id: 'EUW1_100', me: participant({ puuid: 'PUUID-A', championKey: ch.champion.key, position: 'MIDDLE' }) });
  await unthrottle();
  const done = await call('POST', 'challenges/refresh', { cookie: tester });
  assert.equal(done.status, 200);
  assert.equal(done.body.challenge, null);
  assert.equal(done.body.recent.status, 'completed');
  assert.equal(done.body.recent.points, 50);
  assert.equal(done.body.recent.unlock, 'normal');
  assert.equal(done.body.stats.points, 50);
  assert.ok(!riotState.calls.some((p) => p.endsWith('/timeline')), 'normal spins never need the timeline');

  const ledger = (await db.query('SELECT reason, points, match_id FROM point_events')).rows;
  assert.deepEqual(ledger, [{ reason: 'normal_win', points: 50, match_id: 'EUW1_100' }]);

  let lb = await call('GET', 'leaderboard', { cookie: tester });
  assert.equal(lb.body.entries.length, 0, 'not public before consent');
  assert.equal(lb.body.me.private, true);
  await call('PATCH', 'me/settings', { cookie: tester, body: { publicProfile: true } });
  lb = await call('GET', 'leaderboard');
  assert.equal(lb.body.entries[0].gameName, 'Tester');
  assert.equal(lb.body.entries[0].points, 50);
  assert.equal(lb.body.entries[0].rank, 1);

  const profile = await call('GET', 'profile/Tester-EUW');
  assert.equal(profile.body.stats.points, 50);
  assert.equal(profile.body.history, null, 'history stays private unless enabled');
  const col = await call('GET', 'collection', { cookie: tester });
  assert.equal(col.body.champions.find((c) => c.id === ch.champion.id).state, 'normal');
  assert.equal(col.body.stats.completed, 1);
});

test('a match counts once, and games before the spin never count', async () => {
  const spin = await call('POST', 'spin', { cookie: tester, body: { mode: 'solo', positions: ['MIDDLE'] } });
  const ch = spin.body.challenge;
  assert.ok(ch);
  const old = participant({ puuid: 'PUUID-A', championKey: ch.champion.key, position: 'MIDDLE' });
  riotState.matches.EUW1_099 = match({ id: 'EUW1_099', me: old, start: Date.now() - 2 * 3_600_000 });
  riotState.matchIds['PUUID-A'] = ['EUW1_100', 'EUW1_099'];
  await unthrottle();
  const r = await call('POST', 'challenges/refresh', { cookie: tester });
  assert.equal(r.body.challenge.status, 'waiting');
  assert.equal(r.body.stats.points, 50);
  await assert.rejects(
    db.query(`INSERT INTO point_events (user_id, match_id, points, reason) SELECT id, 'EUW1_100', 50, 'normal_win' FROM users WHERE puuid = 'PUUID-A'`),
    'the ledger refuses a second award for the same match');
});

test('giving up pauses scored spins for 10 minutes', async () => {
  const r = await call('POST', 'challenges/abandon', { cookie: tester });
  assert.equal(r.status, 200);
  assert.ok(r.body.cooldownUntil);
  const spin = await call('POST', 'spin', { cookie: tester, body: { mode: 'solo' } });
  assert.equal(spin.body.scored, false);
  assert.equal(spin.body.practice.reason, 'cooldown');
  await db.query(`UPDATE users SET next_scored_spin_at = NULL WHERE puuid = 'PUUID-A'`);
});

test('Gold Spin: fun build checked from the timeline, +200, gold collection', async () => {
  const user = await userRow('PUUID-A');
  const teemo = core.championById.get('Teemo');
  const build = resolveBuild(rawBuildFor(teemo), 'TOP', core);
  const created = await tryCreateChallenge(db, user, { roll: { spinType: 'gold', champion: teemo, position: 'TOP' }, build });
  assert.ok(created.challenge);

  const items = build.core.map((c) => c.ids[0]);
  const me = participant({
    puuid: 'PUUID-A', championKey: teemo.key, position: 'TOP', items, gold: 13_500,
    spells: build.spells.map((s) => s.key), keystone: build.keystone.id, primaryStyle: build.keystone.styleId, subStyle: build.secondaryStyle.id,
  });
  riotState.matches.EUW1_200 = match({ id: 'EUW1_200', me, minutes: 31 });
  riotState.matchIds['PUUID-A'] = ['EUW1_200', 'EUW1_100', 'EUW1_099'];

  // Timeline not published yet → the challenge waits in "Checking Match" and is retried.
  await unthrottle();
  let r = await call('POST', 'challenges/refresh', { cookie: tester });
  assert.equal(r.body.challenge.status, 'checking');

  riotState.timelines.EUW1_200 = timeline(items.map((id) => ['buy', id]));
  await unthrottle();
  r = await call('POST', 'challenges/refresh', { cookie: tester });
  assert.equal(r.body.recent.status, 'completed', JSON.stringify(r.body.recent?.result?.checks));
  assert.equal(r.body.recent.points, 200);
  assert.equal(r.body.recent.unlock, 'gold');
  assert.equal(r.body.stats.points, 250);
  assert.equal(r.body.goldTracker.completed, 1);
  const ids = r.body.recent.result.checks.map((c) => c.id);
  assert.deepEqual(ids, ['champion', 'position', 'win', 'spells', 'keystone', 'secondary', 'core', 'identity', 'order']);

  const col = await call('GET', 'collection', { cookie: tester });
  assert.equal(col.body.champions.find((c) => c.id === 'Teemo').state, 'gold');
  const detail = await call('GET', 'collection/Teemo', { cookie: tester });
  assert.equal(detail.body.goldDone, 1);
  assert.equal(detail.body.points, 200);
  const lb = await call('GET', 'leaderboard');
  assert.equal(lb.body.recentGold[0].champion.id, 'Teemo');
  assert.equal(lb.body.entries[0].goldWins, 1);
});

test('Plan B: rolled on request, kept with the challenge, and the game counts for what was played', async () => {
  // guests get a Plan B too (a practice roll); without the request there is none
  const plain = await call('POST', 'spin', { body: { mode: 'solo', positions: ['TOP', 'UTILITY'] } });
  assert.deepEqual(plain.body.spin.plan, []);
  const guest = await call('POST', 'spin', { body: { mode: 'solo', positions: ['TOP', 'UTILITY'], planB: true } });
  assert.deepEqual(guest.body.spin.plan.map((a) => a.slot), ['a2', 'b', 'b2']);
  assert.equal(guest.body.scored, false);
  for (const a of guest.body.spin.plan) {
    assert.ok(a.champion.name && a.champion.img && a.share, 'an alternative is a pick of its own, with picture and build link');
    assert.equal(a.spinType, guest.body.spin.spinType);
  }

  const cookie = await link('Planner#EUW', 'PUUID-PLAN');
  const spin = await call('POST', 'spin', { cookie, body: { mode: 'solo', positions: ['TOP', 'UTILITY'], planB: true } });
  assert.equal(spin.body.scored, true);
  const ch = spin.body.challenge;
  const slot = (name) => ch.plan.find((a) => a.slot === name);
  assert.deepEqual(ch.plan.map((a) => a.slot), ['a2', 'b', 'b2']);
  assert.equal(slot('a2').position, ch.position);
  assert.notEqual(slot('b').position, ch.position);
  assert.deepEqual(spin.body.spin.plan.map((a) => a.champion.id), ch.plan.map((a) => a.champion.id), 'the roll and its challenge show the same plan');
  const me = await call('GET', 'me', { cookie });
  assert.deepEqual(me.body.challenge.plan.map((a) => a.champion.id), ch.plan.map((a) => a.champion.id), 'the plan is still there on the next visit');

  // game 1: the reserve of the second role although its first champion was free → ignored, the challenge stays open
  const b = slot('b'); const b2 = slot('b2');
  riotState.matchIds['PUUID-PLAN'] = ['EUW1_P1'];
  riotState.matches.EUW1_P1 = match({ id: 'EUW1_P1', me: participant({ puuid: 'PUUID-PLAN', championKey: b2.champion.key, position: b2.position }) });
  await unthrottle();
  const open = await call('POST', 'challenges/refresh', { cookie });
  assert.equal(open.body.challenge.status, 'waiting');
  // game 2: the same reserve, the first champion of that role banned → it counts
  riotState.matchIds['PUUID-PLAN'] = ['EUW1_P2', 'EUW1_P1'];
  riotState.matches.EUW1_P2 = match({ id: 'EUW1_P2', start: Date.now() + 5000, me: participant({ puuid: 'PUUID-PLAN', championKey: b2.champion.key, position: b2.position }), bans: [b.champion.key] });
  await unthrottle();
  const done = await call('POST', 'challenges/refresh', { cookie });
  assert.equal(done.body.challenge, null);
  const recent = done.body.recent;
  assert.equal(recent.status, 'completed');
  assert.equal(recent.points, 50);
  assert.equal(recent.champion.id, b2.champion.id, 'the challenge now names the champion the game was won with');
  assert.equal(recent.position, b2.position);
  assert.deepEqual(recent.via, {
    slot: 'b2', why: 'banned', first: { id: ch.champion.id, name: ch.champion.name, position: ch.position },
    stoodFor: { id: b.champion.id, name: b.champion.name },
  });
  assert.ok(recent.plan.some((a) => a.slot === 'a' && a.champion.id === ch.champion.id), 'the first pick is kept among the alternatives');
  assert.equal(recent.unlock, 'normal');
  const col = await call('GET', 'collection', { cookie });
  assert.equal(col.body.champions.find((c) => c.id === b2.champion.id).state, 'normal', 'the collection gets the champion that was played');
  assert.equal(col.body.champions.find((c) => c.id === ch.champion.id).state, 'none');
  const ledger = (await db.query(`SELECT points, match_id FROM point_events WHERE match_id LIKE 'EUW1_P%'`)).rows;
  assert.deepEqual(ledger, [{ points: 50, match_id: 'EUW1_P2' }]);
});

test('Plan B in the development simulator: second role, reserve after a ban', async () => {
  const cookie = await link('Simmer#EUW', 'TEST-SIM');
  const spin = await call('POST', 'spin', { cookie, body: { mode: 'solo', planB: true } });
  const b = spin.body.challenge.plan.find((a) => a.slot === 'b');
  const viaB = await call('POST', 'dev/simulate', { cookie, body: { result: 'win', play: 'b' } });
  assert.equal(viaB.body.recent.status, 'completed');
  assert.equal(viaB.body.recent.champion.id, b.champion.id);
  assert.equal(viaB.body.recent.via.slot, 'b');

  const next = await call('POST', 'spin', { cookie, body: { mode: 'solo', planB: true } });
  const a2 = next.body.challenge.plan.find((a) => a.slot === 'a2');
  const free = await call('POST', 'dev/simulate', { cookie, body: { result: 'win', play: 'a2' } });
  assert.ok(free.body.challenge, 'the reserve without a ban decides nothing');
  const banned = await call('POST', 'dev/simulate', { cookie, body: { result: 'win', play: 'a2', blocked: 'banned' } });
  assert.equal(banned.body.recent.champion.id, a2.champion.id);
  assert.deepEqual([banned.body.recent.via.slot, banned.body.recent.via.why], ['a2', 'banned']);
});

test('a role only: no champion, never a challenge', async () => {
  const guest = await call('POST', 'spin', { body: { mode: 'solo', roleOnly: true, positions: ['TOP', 'MIDDLE'], planB: true } });
  assert.equal(guest.status, 200);
  assert.equal(guest.body.roleOnly, true);
  assert.deepEqual([guest.body.spin.position, guest.body.spin.second].sort(), ['MIDDLE', 'TOP']);
  assert.equal(guest.body.spin.champion, undefined);
  const one = await call('POST', 'spin', { body: { mode: 'solo', roleOnly: true, positions: ['JUNGLE'] } });
  assert.deepEqual(one.body.spin, { position: 'JUNGLE', second: null });

  const cookie = await link('Roler#EUW', 'PUUID-ROLE');
  const linked = await call('POST', 'spin', { cookie, body: { mode: 'solo', roleOnly: true } });
  assert.equal(linked.body.scored, false);
  assert.equal((await call('GET', 'me', { cookie })).body.challenge, null, 'a role alone is nothing to play for');
});

test('roles only for a team: on this device and in a room, no champions and never a challenge', async () => {
  // on this device
  const trio = await call('POST', 'spin', { body: { mode: 'team', size: 3, roleOnly: true, positions: ['TOP', 'JUNGLE', 'UTILITY'] } });
  assert.equal(trio.status, 200);
  assert.equal(trio.body.roleOnly, true);
  assert.deepEqual(trio.body.slots.map((x) => x.position).sort(), ['JUNGLE', 'TOP', 'UTILITY']);
  assert.ok(trio.body.slots.every((x) => x.champion === undefined && x.second === null));
  const duo = await call('POST', 'spin', { body: { mode: 'team', size: 2, roleOnly: true, planB: true } });
  assert.equal(new Set(duo.body.slots.flatMap((x) => [x.position, x.second])).size, 4);
  assert.equal((await call('POST', 'spin', { body: { mode: 'team', size: 4, roleOnly: true, positions: ['TOP', 'MIDDLE'] } })).body.error, 'not_enough_positions');
  // without the switch a team rolls champions as before
  assert.ok((await call('POST', 'spin', { body: { mode: 'team', size: 3 } })).body.slots.every((x) => x.champion?.id));

  // in a room: the host's choice; every member sees the roles, a linked member gets no challenge
  const cookie = await link('RoleHost#EUW', 'PUUID-ROLEHOST');
  const room = await call('POST', 'rooms', { cookie, body: { size: 2 } });
  const { code, token } = room.body;
  const mate = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Mate' } });
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: mate.body.token, body: { roleOnly: true } })).status, 403, 'only the host rolls');
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { roleOnly: true, planB: true } })).status, 200);
  const view = await call('GET', `rooms/${code}`, { roomToken: mate.body.token });
  const spin = view.body.lastSpin;
  assert.equal(spin.roleOnly, true);
  assert.deepEqual(spin.slots.map((x) => x.memberName), ['RoleHost#EUW', 'Mate']);
  assert.deepEqual(spin.slots.map((x) => x.mine), [false, true]);
  assert.equal(new Set(spin.slots.flatMap((x) => [x.position, x.second])).size, 4);
  assert.ok(spin.slots.every((x) => x.champion === undefined && x.build === undefined));
  assert.equal((await call('GET', 'me', { cookie })).body.challenge, null, 'roles alone are nothing to play for');
  // the next roll with champions replaces it
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: token, body: {} })).status, 200);
  const next = (await call('GET', `rooms/${code}`, { roomToken: mate.body.token })).body.lastSpin;
  assert.equal(next.roleOnly, undefined);
  assert.equal(next.seq, spin.seq + 1);
  assert.ok(next.slots.every((x) => x.champion.id));
});

test('own pool: the roll leaves out what the visitor took out, and is a practice roll', async () => {
  const cfg = await call('GET', 'config');
  assert.equal(cfg.body.rules.minPoolPerRole, RULES.minPoolPerRole);
  const pools = (await call('GET', 'static')).body.pools;
  const keep = new Set(Object.values(pools).flatMap((ids) => ids.slice(0, 6)));
  const exclude = [...new Set(Object.values(pools).flat())].filter((id) => !keep.has(id));
  for (let i = 0; i < 12; i++) {
    const solo = await call('POST', 'spin', { body: { mode: 'solo', planB: true, exclude } });
    assert.equal(solo.status, 200, JSON.stringify(solo.body));
    for (const x of [solo.body.spin, ...solo.body.spin.plan]) assert.ok(keep.has(x.champion.id), `${x.champion.id} was taken out`);
    assert.equal(solo.body.practice.reason, 'not_linked');
  }
  const team = await call('POST', 'spin', { body: { mode: 'team', size: 5, exclude } });
  assert.equal(team.status, 200);
  for (const x of team.body.slots) assert.ok(keep.has(x.champion.id));
  // nonsense, and a list that would empty a role, get a "no"
  assert.equal((await call('POST', 'spin', { body: { mode: 'solo', exclude: 'Ahri' } })).status, 400);
  const emptied = await call('POST', 'spin', { body: { mode: 'solo', exclude: pools.UTILITY } });
  assert.equal(emptied.status, 400);
  assert.equal(emptied.body.error, 'pool_too_small');

  // a linked player: from a narrowed pool there is no challenge and so no points (RULES.ownPoolScored) ...
  const cookie = await link('Picky#EUW', 'PUUID-PICKY');
  const narrowed = await call('POST', 'spin', { cookie, body: { mode: 'solo', exclude } });
  assert.equal(narrowed.body.scored, false);
  assert.equal(narrowed.body.practice.reason, 'own_pool');
  assert.ok(keep.has(narrowed.body.spin.champion.id));
  assert.equal((await call('GET', 'me', { cookie })).body.challenge, null);
  // ... with the full pool there is one, as always (an empty list is the full pool)
  const full = await call('POST', 'spin', { cookie, body: { mode: 'solo', exclude: [] } });
  assert.equal(full.body.scored, true);
  // ... and the operator may decide otherwise
  await db.query("UPDATE challenges SET status = 'abandoned', resolved_at = now() WHERE status IN ('active', 'checking')");
  await db.query('UPDATE users SET next_scored_spin_at = NULL');
  RULES.ownPoolScored = true;
  try {
    const scored = await call('POST', 'spin', { cookie, body: { mode: 'solo', exclude } });
    assert.equal(scored.body.scored, true, JSON.stringify(scored.body.practice));
    assert.ok(keep.has(scored.body.challenge.champion.id));
  } finally { RULES.ownPoolScored = false; }
});

test('2nd Role for a duo: on this device and in a room', async () => {
  const local = await call('POST', 'spin', { body: { mode: 'team', size: 2, planB: true } });
  assert.equal(local.status, 200);
  const roles = [];
  for (const s of local.body.slots) {
    assert.deepEqual(s.plan.map((a) => a.slot), ['a2', 'b', 'b2']);
    roles.push(s.position, s.plan[1].position);
    for (const a of s.plan) assert.ok(a.champion.img && a.share && 'guide' in a);
  }
  assert.equal(new Set(roles).size, 4);
  // only a duo gets it: three players have no four spare roles
  const trio = await call('POST', 'spin', { body: { mode: 'team', size: 3, planB: true } });
  assert.ok(trio.body.slots.every((s) => s.plan.length === 0));
  const plain = await call('POST', 'spin', { body: { mode: 'team', size: 2 } });
  assert.ok(plain.body.slots.every((s) => s.plan.length === 0));

  // in a room a linked member's challenge carries the plan
  const cookie = await link('Duoer#EUW', 'PUUID-DUO');
  const room = await call('POST', 'rooms', { cookie, body: { size: 2 } });
  const { code, token } = room.body;
  const mate = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Mate' } });
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { planB: true } })).status, 200);
  const view = await call('GET', `rooms/${code}`, { roomToken: mate.body.token });
  const slots = view.body.lastSpin.slots;
  assert.ok(slots.every((s) => s.plan.length === 3 && s.plan.every((a) => a.champion.name && a.share)));
  assert.equal(new Set(slots.flatMap((s) => [s.position, s.plan[1].position])).size, 4);
  const me = await call('GET', 'me', { cookie });
  assert.equal(me.body.challenge.roomId, code);
  assert.deepEqual(me.body.challenge.plan.map((a) => a.slot), ['a2', 'b', 'b2']);
  const mine = slots.find((s) => s.mine === false && s.memberName === 'Duoer#EUW') || slots.find((s) => s.memberName === 'Duoer#EUW');
  assert.deepEqual(me.body.challenge.plan.map((a) => a.champion.id), mine.plan.map((a) => a.champion.id), 'the challenge and the room show the same plan');
  // without the option the room rolls as before
  await db.query(`UPDATE users SET next_scored_spin_at = NULL`);
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: token, body: {} })).status, 200);
  const again = await call('GET', `rooms/${code}`, { roomToken: mate.body.token });
  assert.ok(again.body.lastSpin.slots.every((s) => s.plan.length === 0));
});

test('team rolls respect the chosen roles', async () => {
  const duo = await call('POST', 'spin', { body: { mode: 'team', size: 2, positions: ['BOTTOM', 'UTILITY'] } });
  assert.equal(duo.status, 200);
  assert.deepEqual(duo.body.slots.map((s) => s.position).sort(), ['BOTTOM', 'UTILITY']);
  const tooFew = await call('POST', 'spin', { body: { mode: 'team', size: 3, positions: ['TOP'] } });
  assert.equal(tooFew.status, 400);
  assert.equal(tooFew.body.error, 'not_enough_positions');
});

test('team rooms: host-only spin, unique seats, linked members get their own challenge', async () => {
  const host = await call('POST', 'rooms', { body: { displayName: 'Host', size: 3 } });
  assert.equal(host.status, 200);
  const { code, token: hostToken } = host.body;
  const linked = await call('POST', `rooms/${code}/join`, { cookie: tester, body: {} });
  const buddy = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Buddy' } });
  assert.equal(linked.status, 200);
  assert.equal(buddy.status, 200);

  const denied = await call('POST', `rooms/${code}/spin`, { roomToken: buddy.body.token });
  assert.equal(denied.status, 403);
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: hostToken })).status, 200);

  const view = await call('GET', `rooms/${code}`, { roomToken: buddy.body.token });
  const slots = view.body.lastSpin.slots;
  assert.equal(slots.length, 3);
  assert.equal(new Set(slots.map((s) => s.position)).size, 3);
  assert.equal(new Set(slots.map((s) => s.champion.id)).size, 3);
  const mine = slots.find((s) => s.memberName === 'Tester#EUW');
  assert.equal(mine.scored, true);
  assert.equal(slots.find((s) => s.memberName === 'Buddy').practiceReason, 'not_linked');
  const me = await call('GET', 'me', { cookie: tester });
  assert.equal(me.body.challenge.roomId, code);

  await call('POST', `rooms/${code}/join`, { body: { displayName: 'Four' } });
  await call('POST', `rooms/${code}/join`, { body: { displayName: 'Five' } });
  const full = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Six' } });
  assert.equal(full.status, 409);
  assert.equal(full.body.error, 'room_full');
});

test('team rooms: the host takes a member out; nobody else can, and not themselves', async () => {
  const host = await call('POST', 'rooms', { body: { displayName: 'Host', size: 3 }, ip: '10.0.9.1' });
  const { code, token: hostToken } = host.body;
  const mara = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Mara' } });
  const jonas = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Jonas' } });
  const view = async (token) => (await call('GET', `rooms/${code}`, { roomToken: token })).body;
  const seatOf = async (name) => (await view(hostToken)).members.find((m) => m.name === name).seat;
  const before = (await call('GET', `rooms/${code}/pulse`)).body.v;

  // a member cannot take anybody out, a stranger cannot either, and the host not themselves
  assert.equal((await call('POST', `rooms/${code}/kick`, { roomToken: mara.body.token, body: { seat: await seatOf('Jonas'), name: 'Jonas' } })).status, 403);
  assert.equal((await call('POST', `rooms/${code}/kick`, { body: { seat: await seatOf('Jonas'), name: 'Jonas' } })).status, 403);
  const self = await call('POST', `rooms/${code}/kick`, { roomToken: hostToken, body: { seat: await seatOf('Host'), name: 'Host' } });
  assert.equal(self.status, 400);
  assert.equal(self.body.error, 'cannot_kick_self');
  // nonsense, and a seat that is not that player's (any more), change nothing
  assert.equal((await call('POST', `rooms/${code}/kick`, { roomToken: hostToken, body: { seat: 'x', name: 'Mara' } })).status, 400);
  assert.equal((await call('POST', `rooms/${code}/kick`, { roomToken: hostToken, body: {} })).status, 400);
  const wrong = await call('POST', `rooms/${code}/kick`, { roomToken: hostToken, body: { seat: await seatOf('Mara'), name: 'Jonas' } });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.error, 'member_changed');
  assert.equal((await view(hostToken)).members.length, 3);

  // the host takes Mara out: she is gone for everybody, her key to the room no longer works
  const out = await call('POST', `rooms/${code}/kick`, { roomToken: hostToken, body: { seat: await seatOf('Mara'), name: 'Mara' } });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual((await view(jonas.body.token)).members.map((m) => m.name), ['Host', 'Jonas']);
  const hers = await view(mara.body.token);
  assert.equal(hers.you, null, 'she sees the room as a visitor would');
  assert.notEqual((await call('GET', `rooms/${code}/pulse`)).body.v, before, 'pages that only watch the signal notice it');
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: mara.body.token })).status, 403);
  // the host can still roll, and the roll is for those who are left
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: hostToken })).status, 200);
  assert.deepEqual((await view(hostToken)).lastSpin.slots.map((s) => s.memberName).filter(Boolean).sort(), ['Host', 'Jonas']);
  // with the invite link she can join again, like anybody (nothing is kept about it)
  const back = await call('POST', `rooms/${code}/join`, { roomToken: mara.body.token, body: { displayName: 'Mara' } });
  assert.equal(back.status, 200);
  assert.equal((await view(back.body.token)).you.isHost, false);
  assert.equal((await view(hostToken)).members.length, 3);
});

test('team rooms: two rolls arriving together do not overwrite each other', async () => {
  const cookie = await link('Racer#EUW', 'PUUID-RACER');
  const host = await call('POST', 'rooms', { body: { displayName: 'Host', size: 2 } });
  const { code, token } = host.body;
  await call('POST', `rooms/${code}/join`, { cookie, body: {} });
  // the host's second tab, or a request sent again
  const answers = await Promise.all([1, 2].map(() => call('POST', `rooms/${code}/spin`, { roomToken: token, body: {} })));
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409]);
  assert.equal(answers.find((r) => r.status === 409).body.error, 'room_spinning');
  // the room shows the roll the member has to play
  const spin = (await call('GET', `rooms/${code}`, { roomToken: token })).body.lastSpin;
  assert.equal(spin.seq, 1);
  const seat = spin.slots.find((s) => s.memberName === 'Racer#EUW');
  const ch = (await call('GET', 'me', { cookie })).body.challenge;
  assert.equal(seat.scored, true);
  assert.deepEqual([seat.champion.id, seat.position], [ch.champion.id, ch.position]);
  // a roll that was never finished (the server stopped mid-way) holds the room only for a short while
  await db.query(`UPDATE rooms SET spinning_until = now() + interval '30 seconds' WHERE id = $1`, [code]);
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: token, body: {} })).status, 409);
  await db.query(`UPDATE rooms SET spinning_until = now() - interval '1 second' WHERE id = $1`, [code]);
  const next = await call('POST', `rooms/${code}/spin`, { roomToken: token, body: {} });
  assert.equal(next.status, 200);
  assert.equal((await call('GET', `rooms/${code}`, { roomToken: token })).body.lastSpin.seq, next.body.seq);
  // a roll that fails lets go of the room at once
  const bad = await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { positions: ['TOP'] } });
  assert.equal(bad.status, 400);
  const shown = (await call('POST', `rooms/${code}/spin`, { roomToken: token, body: {} })).body.seq;
  // a page rolls in place of the roll it shows: a second tab that has not shown the newest roll yet, or a request
  // sent again after it went through, is refused also when it comes a moment later
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { seen: shown } })).status, 200);
  const late = await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { seen: shown } });
  assert.equal(late.status, 409);
  assert.equal(late.body.error, 'room_spinning');
  assert.equal((await call('GET', `rooms/${code}`, { roomToken: token })).body.lastSpin.seq, shown + 1);
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { seen: shown + 1 } })).status, 200);
  // the first roll of a room replaces nothing
  const fresh = await call('POST', 'rooms', { body: { displayName: 'Host', size: 2 } });
  assert.equal((await call('POST', `rooms/${fresh.body.code}/spin`, { roomToken: fresh.body.token, body: { seen: 0 } })).status, 200);
});

test('background sync endpoint requires the cron secret when one is set', async () => {
  config.cronSecret = 'cron-test-secret';
  try {
    assert.equal((await call('GET', 'cron/sync')).status, 401);
    assert.equal((await call('GET', 'cron/sync', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const ok = await call('GET', 'cron/sync', { headers: { authorization: 'Bearer cron-test-secret' } });
    assert.equal(ok.status, 200);
    assert.equal(typeof ok.body.users, 'number');
  } finally {
    config.cronSecret = '';
  }
});

test('privacy: data export and full account deletion', async () => {
  const exp = await call('GET', 'me/export', { cookie: tester });
  assert.match(exp.headers['content-disposition'], /attachment/);
  assert.equal(exp.body.account.puuid, 'PUUID-A');
  assert.ok(exp.body.account.riot_id_at && exp.body.account.last_sync_at);
  assert.ok(exp.body.points.length >= 2);
  // also the games that were looked at, where the player is signed in, and the rooms they sit in
  assert.ok(exp.body.checkedMatches.length >= 2);
  assert.ok(exp.body.checkedMatches.every((m) => m.match_id && m.outcome && m.checked_at));
  assert.ok(exp.body.sessions.length >= 1 && exp.body.sessions.every((s) => s.created_at && s.expires_at));
  const seat = exp.body.roomSeats.find((s) => s.display_name === 'Tester#EUW');
  assert.ok(seat && seat.room && seat.joined_at);
  // never a secret: no key hashes, no session cookie
  const text = JSON.stringify(exp.body);
  assert.ok(!text.includes('token_hash'));
  assert.ok(!text.includes(tester.split('=')[1].split(';')[0]));
  const { id } = await userRow('PUUID-A');
  const del = await call('DELETE', 'me', { cookie: tester });
  assert.equal(del.status, 200);
  assert.equal((await call('GET', 'me', { cookie: tester })).body.user, null);
  // (other players of this test run keep theirs)
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM point_events WHERE user_id = $1`, [id])).rows[0].n, 0);
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM challenges WHERE user_id = $1`, [id])).rows[0].n, 0);
  assert.equal((await call('GET', 'leaderboard')).body.entries.length, 0);
});

test('sign-in marker: set next to the session, readable by the page, gone after signing out', async () => {
  riotState.accounts['marker#euw'] = { puuid: 'PUUID-MARKER', gameName: 'Marker', tagLine: 'EUW' };
  const r = await call('POST', 'auth/dev-link', { body: { riotId: 'Marker#EUW', platform: 'euw1' } });
  const session = r.setCookie.find((c) => c.startsWith('ls_session='));
  const marker = r.setCookie.find((c) => c.startsWith('ls_in='));
  assert.match(session, /HttpOnly/, 'the session stays out of reach of scripts');
  assert.ok(marker.startsWith('ls_in=1;') && !/HttpOnly/.test(marker), 'the marker can be read by the page');
  assert.ok(!marker.includes(session.split(';')[0].split('=')[1]), 'and it carries nothing of the session');
  assert.equal((await call('GET', 'me', { cookie: 'ls_in=1' })).body.user, null, 'the marker alone signs nobody in');
  const out = await call('POST', 'auth/logout', { cookie: sessionCookie(r) });
  assert.ok(out.setCookie.some((c) => c.startsWith('ls_in=;') && /Max-Age=0/.test(c)));
  assert.ok(out.setCookie.some((c) => c.startsWith('ls_session=;') && /Max-Age=0/.test(c)));
});

test('rooms: the shared signal changes exactly when something a member can see changes', async () => {
  const host = await call('POST', 'rooms', { body: { displayName: 'Host', size: 2 } });
  const { code, token } = host.body;
  const pulse = async () => { const r = await call('GET', `rooms/${code}/pulse`); assert.equal(r.status, 200); return r; };
  const first = await pulse();
  assert.match(first.headers['cache-control'], /public/);
  assert.match(first.headers['cache-control'], /s-maxage=8/, 'the CDN may share it between the members for a few seconds');
  assert.deepEqual(Object.keys(first.body), ['v'], 'it says nothing about the room but its version');
  const view = await call('GET', `rooms/${code}`, { roomToken: token });
  assert.equal(view.body.v, first.body.v, 'the full room carries the same version');
  assert.equal((await pulse()).body.v, first.body.v, 'asking changes nothing');

  const seen = new Set([first.body.v]);
  const changed = async (what) => { const v = (await pulse()).body.v; assert.ok(!seen.has(v), `${what} shows in the signal`); seen.add(v); };
  const buddy = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Buddy' } });
  await changed('a player joining');
  await call('POST', `rooms/${code}/size`, { roomToken: token, body: { size: 3 } });
  await changed('a new size');
  await call('POST', `rooms/${code}/spin`, { roomToken: token });
  await changed('a roll');
  await call('POST', `rooms/${code}/leave`, { roomToken: buddy.body.token });
  await changed('a player leaving');

  // a member who has just been heard from counts as present, also when their page only checks in now and then
  const members = (await call('GET', `rooms/${code}`, { roomToken: token })).body.members;
  assert.equal(members.find((m) => m.name === 'Host').online, true);
  await db.query(`UPDATE room_members SET last_seen_at = now() - interval '60 seconds' WHERE room_id = $1`, [code]);
  assert.equal((await call('GET', `rooms/${code}`)).body.members[0].online, true, 'a minute of silence is still present');
  await db.query(`UPDATE room_members SET last_seen_at = now() - interval '3 minutes' WHERE room_id = $1`, [code]);
  assert.equal((await call('GET', `rooms/${code}`)).body.members[0].online, false);

  assert.equal((await call('GET', 'rooms/ZZZZZZ/pulse')).status, 404);
});

test('game data: kept between rolls, and a database that does not answer changes nothing', async (t) => {
  await setSetting(db, 'stdbuilds', { builds: { Ahri: { MIDDLE: { core: ["Rabadon's Deathcap"] } } } });
  invalidateGameData();
  let asked = 0;
  let down = false;
  const watched = { query: (...a) => { asked += 1; if (down) throw new Error('connection refused'); return db.query(...a); } };
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    const good = await gameData(watched);
    assert.ok(good.stdbuilds.builds.Ahri, 'the saved version is read');
    await gameData(watched); await gameData(watched);
    assert.equal(asked, 1, 'further rolls do not ask the database');
    t.mock.timers.tick(9 * 60_000);
    await gameData(watched);
    assert.equal(asked, 1, 'for ten minutes');
    t.mock.timers.tick(2 * 60_000);
    await gameData(watched);
    assert.equal(asked, 2, 'then it is read again');

    // the database stops answering: the last good data stays, and it is asked again soon
    down = true;
    t.mock.timers.tick(11 * 60_000);
    const stale = await gameData(watched);
    assert.ok(stale.stdbuilds.builds.Ahri, 'not swapped for the files');
    assert.equal(asked, 3);
    await gameData(watched);
    assert.equal(asked, 3, 'not on every roll');
    assert.ok((await gameData(null)).stdbuilds.builds.Ahri, 'nor without a database connection at all');
    t.mock.timers.tick(31_000);
    down = false;
    assert.ok((await gameData(watched)).stdbuilds.builds.Ahri);
    assert.equal(asked, 4, 'but again after half a minute');
    // the admin page always reads the database itself and is told when that fails
    down = true;
    await assert.rejects(() => gameData(watched, { fresh: true }), /connection refused/);
    // an instance that has never read the database starts from the files
    invalidateGameData();
    assert.deepEqual((await gameData(watched)).stdbuilds.builds, {});
  } finally {
    t.mock.timers.reset();
    await deleteSetting(db, 'stdbuilds');
    invalidateGameData();
  }
});

