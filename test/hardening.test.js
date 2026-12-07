// What a code review found at the edges: things that could be done on purpose to get around a rule, and things
// that went wrong when requests arrived together, late, or made no sense.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch } from '../lib/riot.js';
import { getCore } from '../lib/ddragon.js';
import { safeReturn } from '../lib/auth.js';
import { evaluate } from '../lib/verify.js';
import { RULES } from '../lib/config.js';
import { call, sessionCookie, riotMock, participant, match } from './helpers.js';

let db;
let riotState;
let core;
const goldChance = RULES.goldChance;

before(async () => {
  db = await createMemoryDb();
  setDbForTests(db);
  const mock = riotMock();
  riotState = mock.state;
  setRiotFetch(mock.fetch, async () => {});
  core = await getCore();
  RULES.goldChance = 0;
});
after(() => { RULES.goldChance = goldChance; });

let linked = 0;
async function link(name) {
  const puuid = `PUUID-${name.toUpperCase()}`;
  riotState.accounts[`${name}#euw`.toLowerCase()] = { puuid, gameName: name, tagLine: 'EUW' };
  const r = await call('POST', 'auth/dev-link', { body: { riotId: `${name}#EUW`, platform: 'euw1' }, ip: `10.1.0.${++linked}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { cookie: sessionCookie(r), puuid };
}
const unthrottle = () => db.query('UPDATE users SET last_sync_at = NULL');
const roll = (cookie, body = {}) => call('POST', 'spin', { cookie, body: { mode: 'solo', ...body } });
const played = (puuid, ch, extra = {}) => participant({ puuid, championKey: ch.champion.key, position: ch.position, ...extra });

test('a roll sent together with a give-up does not get around the pause', async () => {
  const { cookie } = await link('Racer');
  assert.equal((await roll(cookie)).body.scored, true);
  const [gaveUp, rolled] = await Promise.all([call('POST', 'challenges/abandon', { cookie }), roll(cookie)]);
  assert.equal(gaveUp.status, 200);
  assert.equal(rolled.body.scored, false, 'the roll that came with the give-up is a practice roll');
  const me = await call('GET', 'me', { cookie });
  assert.equal(me.body.challenge, null);
  assert.ok(me.body.cooldownUntil, 'the pause is running');
  assert.equal((await roll(cookie)).body.practice.reason, 'cooldown');

  // the other way round: the roll is handled first and meets the challenge that is still open
  await db.query(`UPDATE users SET next_scored_spin_at = NULL`);
  assert.equal((await roll(cookie)).body.scored, true);
  const [again] = await Promise.all([roll(cookie), call('POST', 'challenges/abandon', { cookie })]);
  assert.equal(again.body.scored, false);
  assert.equal((await call('GET', 'me', { cookie })).body.challenge, null);
});

test('a game played before the deadline counts when it is only looked at after it', async () => {
  const lapse = (puuid) => db.query(
    `UPDATE challenges SET created_at = now() - interval '24 hours 5 minutes', expires_at = now() - interval '5 minutes'
     WHERE status = 'active' AND user_id = (SELECT id FROM users WHERE puuid = $1)`, [puuid]);
  const pastGrace = (puuid) => db.query(
    `UPDATE challenges SET created_at = now() - make_interval(hours => 24, mins => $2::int + 5),
       expires_at = now() - make_interval(mins => $2::int + 5)
     WHERE status = 'active' AND user_id = (SELECT id FROM users WHERE puuid = $1)`, [puuid, RULES.expiryGraceMinutes]);

  const a = await link('Latecomer');
  const chA = (await roll(a.cookie)).body.challenge;
  await lapse(a.puuid);
  riotState.matchIds[a.puuid] = ['EUW1_LATE'];
  riotState.matches.EUW1_LATE = match({ id: 'EUW1_LATE', start: Date.now() - 2 * 3600_000, me: played(a.puuid, chA) });
  await unthrottle();
  const won = await call('POST', 'challenges/refresh', { cookie: a.cookie });
  assert.equal(won.body.recent.status, 'completed');
  assert.equal(won.body.recent.points, 50);

  // no game: the challenge waits a while for one that may still be running (Riot lists a game only once it is
  // over), and runs out once its games were looked at after that
  const b = await link('Sleeper');
  await roll(b.cookie);
  await lapse(b.puuid);
  await unthrottle();
  const waiting = await call('POST', 'challenges/refresh', { cookie: b.cookie });
  assert.ok(waiting.body.challenge, 'still open shortly after the deadline');
  await pastGrace(b.puuid);
  await unthrottle();
  const none = await call('POST', 'challenges/refresh', { cookie: b.cookie });
  assert.equal(none.body.challenge, null);
  assert.equal(none.body.recent.status, 'expired');

  // a game that began after the deadline does not count
  const c = await link('Toolate');
  const chC = (await roll(c.cookie)).body.challenge;
  await pastGrace(c.puuid);
  riotState.matchIds[c.puuid] = ['EUW1_AFTER'];
  riotState.matches.EUW1_AFTER = match({ id: 'EUW1_AFTER', start: Date.now() - 60_000, minutes: 25, me: played(c.puuid, chC) });
  await unthrottle();
  const late = await call('POST', 'challenges/refresh', { cookie: c.cookie });
  assert.equal(late.body.recent.status, 'expired');
  assert.equal(late.body.stats.points, 0);

  // a challenge past its deadline still makes way for a new roll when nobody ever looks at its games: six hours later
  const d = await link('Away');
  await roll(d.cookie);
  await lapse(d.puuid);
  assert.equal((await roll(d.cookie)).body.practice.reason, 'open_challenge', 'the last look at its games is still to come');
  await db.query(`UPDATE challenges SET expires_at = now() - interval '7 hours' WHERE status = 'active' AND user_id = (SELECT id FROM users WHERE puuid = $1)`, [d.puuid]);
  assert.equal((await roll(d.cookie)).body.scored, true);
});

test('requests arriving together make one check at Riot, not one each', async () => {
  const { cookie } = await link('Hammer');
  await roll(cookie);
  await unthrottle();
  riotState.calls.length = 0;
  await Promise.all(Array.from({ length: 8 }, () => call('GET', 'me', { cookie })));
  assert.equal(riotState.calls.filter((p) => p.endsWith('/ids')).length, 1);
});

test('a lost game cannot be turned into a give-up', async () => {
  const { cookie, puuid } = await link('Loser');
  const ch = (await roll(cookie)).body.challenge;
  riotState.matchIds[puuid] = ['EUW1_LOST'];
  riotState.matches.EUW1_LOST = match({ id: 'EUW1_LOST', me: played(puuid, ch, { win: false }) });
  await unthrottle();
  const r = await call('POST', 'challenges/abandon', { cookie });
  assert.equal(r.status, 200);
  assert.equal(r.body.recent.status, 'failed');
  assert.equal(r.body.cooldownUntil, null, 'nothing was given up, so nothing pauses');
});

test('a game Riot has not published yet holds back the newer ones: the first game decides', async () => {
  const { cookie, puuid } = await link('Waiter');
  const ch = (await roll(cookie)).body.challenge;
  riotState.matchIds[puuid] = ['EUW1_NEW', 'EUW1_OLD']; // newest first, as Riot lists them
  riotState.matches.EUW1_NEW = match({ id: 'EUW1_NEW', start: Date.now() + 3600_000, me: played(puuid, ch) });
  await unthrottle();
  const waiting = await call('POST', 'challenges/refresh', { cookie });
  assert.ok(waiting.body.challenge, 'the newer win does not decide while the older game is missing');
  riotState.matches.EUW1_OLD = match({ id: 'EUW1_OLD', me: played(puuid, ch, { win: false }) });
  await unthrottle();
  const decided = await call('POST', 'challenges/refresh', { cookie });
  assert.equal(decided.body.recent.status, 'failed');

  // a game that stays missing is given up on after half an hour
  const other = await link('Patient');
  const ch2 = (await roll(other.cookie)).body.challenge;
  riotState.matchIds[other.puuid] = ['EUW1_NEW2', 'EUW1_GONE'];
  riotState.matches.EUW1_NEW2 = match({ id: 'EUW1_NEW2', me: played(other.puuid, ch2) });
  await unthrottle();
  assert.ok((await call('POST', 'challenges/refresh', { cookie: other.cookie })).body.challenge);
  await db.query(`UPDATE seen_matches SET checked_at = now() - interval '31 minutes' WHERE match_id = 'EUW1_GONE'`);
  await unthrottle();
  assert.equal((await call('POST', 'challenges/refresh', { cookie: other.cookie })).body.recent.status, 'completed');
});

test('the way back after signing in stays on this site', () => {
  for (const ok of ['/play', '/collection?filter=gold', '/room/ABC123', '/profile/Some%20One-EUW']) assert.equal(safeReturn(ok), ok);
  for (const bad of ['//evil.example', '/\\evil.example/x', '/\t/evil.example', '/\n/evil.example', 'https://evil.example', 'play', '/a b', `/${'a'.repeat(300)}`, undefined, 7]) {
    assert.equal(safeReturn(bad), '/play', JSON.stringify(bad));
  }
});

test('requests that make no sense get a "no", not a server error', async () => {
  assert.equal((await call('POST', 'spin', { body: null })).status, 400);
  assert.equal((await call('POST', 'spin', { body: 7 })).status, 400);
  assert.equal((await call('GET', 'profile/%')).status, 404);
  assert.equal((await call('GET', 'profile/a%00-b')).status, 404);
  const room = await call('POST', 'rooms', { body: { displayName: { toString: 1 }, size: 3 } });
  assert.equal(room.status, 400);
});

test('match data with parts missing never opens a reserve, and never stops the check', () => {
  const champ = (id) => core.championById.get(id);
  const alt = (slot, id, position) => ({ slot, position, champion: { id, key: champ(id).key, name: champ(id).name }, build: null });
  const challenge = {
    spin_type: 'normal', champion_id: 'Garen', champion_key: champ('Garen').key, champion_name: 'Garen', position: 'TOP', build: null,
    created_at: new Date(Date.now() - 60_000).toISOString(), alts: [alt('a2', 'Darius', 'TOP')],
  };
  const me = () => participant({ puuid: 'P', championKey: champ('Darius').key, position: 'TOP' });
  // no team numbers, an opponent on the first champion, a queue without a draft: nobody is a team mate
  const bare = match({ me: me(), opponent: champ('Garen').key, queueId: 480 });
  for (const p of bare.info.participants) delete p.teamId;
  assert.equal(evaluate({ challenge, match: bare, puuid: 'P' }).reason, 'reserve_not_needed');
  // holes in the lists
  const holes = match({ me: me(), queueId: 420 });
  holes.info.teams = [null, { bans: [null, { championId: -1 }] }, {}];
  holes.info.participants.push(null);
  assert.equal(evaluate({ challenge, match: holes, puuid: 'P' }).reason, 'reserve_not_needed');
});

test('rooms: after somebody left, everybody is still told which pick is theirs', async () => {
  const anna = await call('POST', 'rooms', { body: { displayName: 'Anna', size: 3 } });
  const { code } = anna.body;
  const ben = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Ben' } });
  const cleo = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Cleo' } });
  await call('POST', `rooms/${code}/leave`, { roomToken: ben.body.token });
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: anna.body.token })).status, 200);
  for (const [name, token] of [['Anna', anna.body.token], ['Cleo', cleo.body.token]]) {
    const view = await call('GET', `rooms/${code}`, { roomToken: token });
    const mine = view.body.lastSpin.slots.filter((s) => s.mine);
    assert.deepEqual(mine.map((s) => s.memberName), [name]);
  }
  const visitor = await call('GET', `rooms/${code}`);
  assert.equal(visitor.body.lastSpin.slots.some((s) => s.mine), false);
  // two people taking a seat at the same moment both get one
  const [x, y] = await Promise.all([call('POST', `rooms/${code}/join`, { body: { displayName: 'Xaver' } }), call('POST', `rooms/${code}/join`, { body: { displayName: 'Yuki' } })]);
  assert.deepEqual([x.status, y.status], [200, 200]);
  const seats = (await call('GET', `rooms/${code}`)).body.members.map((m) => m.seat);
  assert.equal(new Set(seats).size, seats.length);
});

test('deleting an account takes the player out of team rooms, name included', async () => {
  const { cookie } = await link('Leaver');
  const room = await call('POST', 'rooms', { cookie, body: { size: 2 } });
  const { code } = room.body;
  const guest = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Stays' } });
  assert.equal((await call('POST', `rooms/${code}/spin`, { roomToken: room.body.token })).status, 200);
  assert.equal((await call('DELETE', 'me', { cookie })).status, 200);
  const view = await call('GET', `rooms/${code}`, { roomToken: guest.body.token });
  assert.equal(view.status, 200);
  assert.ok(!JSON.stringify(view.body).includes('Leaver'), 'the Riot ID is gone from the room');
  assert.equal(view.body.you.isHost, true, 'the seat of the host passed on');
  // a room that only the deleted player sat in goes with them
  const solo = await link('Alone');
  const own = await call('POST', 'rooms', { cookie: solo.cookie, body: { size: 2 } });
  await call('DELETE', 'me', { cookie: solo.cookie });
  assert.equal((await call('GET', `rooms/${own.body.code}`)).status, 404);
});
