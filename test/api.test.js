// End-to-end API flows against an in-memory Postgres with a mocked Riot API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch } from '../lib/riot.js';
import { getCore } from '../lib/ddragon.js';
import { rawBuildFor, resolveBuild } from '../lib/gamedata.js';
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
  assert.equal(exp.body.account.puuid, 'PUUID-A');
  assert.ok(exp.body.points.length >= 2);
  const del = await call('DELETE', 'me', { cookie: tester });
  assert.equal(del.status, 200);
  assert.equal((await call('GET', 'me', { cookie: tester })).body.user, null);
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM point_events`)).rows[0].n, 0);
  assert.equal((await call('GET', 'leaderboard')).body.entries.length, 0);
});
