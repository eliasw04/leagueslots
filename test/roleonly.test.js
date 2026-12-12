// "Role only" as a challenge: a roll of a role alone brings points for a win on that role. What Riot's match data
// can and cannot tell about the role, which game decides, and what keeps the points from being picked up cheaply.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch } from '../lib/riot.js';
import { evaluate, pointsFor } from '../lib/verify.js';
import { RULES } from '../lib/config.js';
import { call, sessionCookie, riotMock, participant, match } from './helpers.js';

let db;
let mock;
let riotState;
const goldChance = RULES.goldChance;

before(async () => {
  db = await createMemoryDb();
  setDbForTests(db);
  mock = riotMock();
  riotState = mock.state;
  setRiotFetch(mock.fetch, async () => {});
  RULES.goldChance = 0;
});
after(() => { RULES.goldChance = goldChance; setRiotFetch(mock.fetch, async () => {}); });

let linked = 0;
async function link(name, puuid = `PUUID-${name.toUpperCase()}`) {
  riotState.accounts[`${name}#euw`.toLowerCase()] = { puuid, gameName: name, tagLine: 'EUW' };
  const r = await call('POST', 'auth/dev-link', { body: { riotId: `${name}#EUW`, platform: 'euw1' }, ip: `10.8.0.${++linked}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { cookie: sessionCookie(r), puuid };
}
const unthrottle = () => db.query('UPDATE users SET last_sync_at = NULL');
const rollRole = (cookie, body = {}) => call('POST', 'spin', { cookie, body: { mode: 'solo', roleOnly: true, ...body } });
const refresh = async (cookie) => { await unthrottle(); return call('POST', 'challenges/refresh', { cookie }); };
// a game of this player on a role, with any champion (86)
const game = (puuid, id, position, { win = true, at = 60_000, ...more } = {}) =>
  match({ id, start: Date.now() + at, me: participant({ puuid, championKey: 86, position, win }), ...more });
const OTHER = (role, also = null) => ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].find((p) => p !== role && p !== also);

// ---------- the judging itself (pure) ----------

const roleChallenge = (more = {}) => ({
  spin_type: 'role', position: 'JUNGLE', alts: null, champion_id: null, champion_key: null,
  created_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), ...more,
});
const judged = (challenge, me, more = {}) => evaluate({ challenge, match: match({ start: Date.now(), me: { puuid: 'P', ...me }, ...more }), puuid: 'P' });

test('judging: a win on the rolled role is the challenge done, a loss on it is the challenge over', () => {
  const won = judged(roleChallenge(), participant({ puuid: 'P', championKey: 86, position: 'JUNGLE', win: true }));
  assert.equal(won.outcome, 'completed');
  assert.deepEqual(won.checks.map((c) => [c.id, c.ok]), [['position', true], ['win', true]]);
  assert.equal(pointsFor('role', won.outcome), 25);
  const lost = judged(roleChallenge(), participant({ puuid: 'P', championKey: 86, position: 'JUNGLE', win: false }));
  assert.equal(lost.outcome, 'failed');
  assert.equal(pointsFor('role', lost.outcome), 0);
  // the champion does not matter
  assert.equal(judged(roleChallenge(), participant({ puuid: 'P', championKey: 1, position: 'JUNGLE' })).outcome, 'completed');
  // the other kinds of challenge keep their points
  assert.equal(pointsFor('normal', 'completed'), 50);
  assert.equal(pointsFor('gold', 'completed'), 200);
});

test('judging: a game on another role, or one whose role Riot does not name, is not the challenge\'s game', () => {
  assert.equal(judged(roleChallenge(), participant({ puuid: 'P', championKey: 86, position: 'TOP', win: true })).reason, 'other_position');
  // even a lost game on another role changes nothing
  assert.equal(judged(roleChallenge(), participant({ puuid: 'P', championKey: 86, position: 'TOP', win: false })).outcome, 'irrelevant');
  // Riot computes the role from how the game went. Empty team position: the role of the player alone counts …
  const alone = { ...participant({ puuid: 'P', championKey: 86, position: 'JUNGLE' }), teamPosition: '' };
  assert.equal(judged(roleChallenge(), alone).outcome, 'completed');
  // … and with neither known ('' / 'Invalid'), nothing can be said: ignored, win or loss
  for (const win of [true, false]) {
    const unknown = { ...participant({ puuid: 'P', championKey: 86, position: 'JUNGLE', win }), teamPosition: '', individualPosition: 'Invalid' };
    assert.equal(judged(roleChallenge(), unknown).reason, 'position_unknown');
  }
  // where the two disagree, the team position is the one that counts (Riot's own advice)
  const swapped = { ...participant({ puuid: 'P', championKey: 86, position: 'JUNGLE' }), teamPosition: 'TOP', individualPosition: 'JUNGLE' };
  assert.equal(judged(roleChallenge(), swapped).reason, 'other_position');
});

test('judging: with "2nd Role" either of the two roles counts, and no third', () => {
  const two = roleChallenge({ alts: [{ slot: 'b', position: 'UTILITY' }] });
  const second = judged(two, participant({ puuid: 'P', championKey: 86, position: 'UTILITY' }));
  assert.equal(second.outcome, 'completed');
  assert.equal(second.pick.slot, 'b');
  assert.equal(judged(two, participant({ puuid: 'P', championKey: 86, position: 'JUNGLE' })).pick.slot, 'a');
  assert.equal(judged(two, participant({ puuid: 'P', championKey: 86, position: 'MIDDLE' })).reason, 'other_position');
});

test('judging: only real games on Summoner\'s Rift after the roll count', () => {
  const me = () => participant({ puuid: 'P', championKey: 86, position: 'JUNGLE' });
  for (const queueId of [450, 830, 870, 890, 1700, 0]) assert.equal(judged(roleChallenge(), me(), { queueId }).reason, 'queue', `queue ${queueId}`); // ARAM, bots, Arena, custom
  for (const queueId of [400, 420, 440, 480, 490]) assert.equal(judged(roleChallenge(), me(), { queueId }).outcome, 'completed', `queue ${queueId}`);
  assert.equal(judged(roleChallenge(), me(), { minutes: 4 }).reason, 'remake');
  assert.equal(judged(roleChallenge(), { ...me(), gameEndedInEarlySurrender: true }).reason, 'remake');
  // a game that began before the roll (the role was known already), and one begun after the deadline
  assert.equal(evaluate({ challenge: roleChallenge(), match: match({ start: Date.now() - 10 * 60_000, me: me() }), puuid: 'P' }).reason, 'before_spin');
  assert.equal(evaluate({ challenge: roleChallenge(), match: match({ start: Date.now() + 2 * 86_400_000, me: me() }), puuid: 'P' }).reason, 'after_deadline');
  assert.equal(evaluate({ challenge: roleChallenge(), match: match({ start: Date.now(), me: me() }), puuid: 'SOMEBODY-ELSE' }).reason, 'not_in_match');
});

// ---------- through the server, with Riot stood in for ----------

test('a linked player\'s roll of a role is a challenge: a win on that role brings 25 points, and no champion', async () => {
  const a = await link('Rolewin');
  const r = await rollRole(a.cookie);
  assert.equal(r.status, 200);
  assert.equal(r.body.scored, true);
  const ch = r.body.challenge;
  assert.equal(ch.spinType, 'role');
  assert.equal(ch.position, r.body.spin.position);
  assert.equal(ch.champion, null);
  riotState.matchIds[a.puuid] = ['EUW1_RW1'];
  riotState.matches.EUW1_RW1 = game(a.puuid, 'EUW1_RW1', ch.position);
  const done = await refresh(a.cookie);
  assert.equal(done.body.recent.status, 'completed');
  assert.equal(done.body.recent.points, 25);
  assert.equal(done.body.recent.spinType, 'role');
  assert.equal(done.body.stats.points, 25);
  assert.equal(done.body.stats.roleWins, 1);
  assert.equal(done.body.stats.champions, 0, 'no champion is unlocked by it');
  assert.ok(!done.body.unlock && !done.body.recent.unlock, 'nothing is unlocked');
  // the points are in the ranking like any others; the collection stays empty
  await call('PATCH', 'me/settings', { cookie: a.cookie, body: { publicProfile: true, publicHistory: true } });
  const board = await call('GET', 'leaderboard');
  assert.equal(board.body.entries.find((e) => e.gameName === 'Rolewin')?.points, 25);
  const col = await call('GET', 'collection', { cookie: a.cookie });
  assert.equal(col.body.champions.filter((c) => c.state !== 'none').length, 0);
  const profile = await call('GET', 'profile/Rolewin-EUW', { cookie: a.cookie });
  assert.equal(profile.status, 200);
  assert.deepEqual(profile.body.history.map((h) => [h.champion, h.spinType, h.status, h.points]), [[null, 'role', 'completed', 25]]);
});

test('the first game on the rolled role decides: a loss is 0 points, and a later win does not undo it', async () => {
  const a = await link('Rolefirst');
  const ch = (await rollRole(a.cookie)).body.challenge;
  // three games before the next check: one on another role (won), then a loss on the role, then a win on it
  riotState.matchIds[a.puuid] = ['EUW1_F3', 'EUW1_F2', 'EUW1_F1']; // (Riot lists the newest first)
  // (the games' times here lie a moment apart, so that the roll further down comes after all three)
  riotState.matches.EUW1_F1 = game(a.puuid, 'EUW1_F1', OTHER(ch.position), { at: 200 });
  riotState.matches.EUW1_F2 = game(a.puuid, 'EUW1_F2', ch.position, { win: false, at: 400 });
  riotState.matches.EUW1_F3 = game(a.puuid, 'EUW1_F3', ch.position, { win: true, at: 600 });
  const done = await refresh(a.cookie);
  assert.equal(done.body.recent.status, 'failed');
  assert.equal(done.body.recent.points, 0);
  assert.equal(done.body.recent.result.match.matchId, 'EUW1_F2');
  assert.equal(done.body.stats.points, 0);
  // a new roll afterwards cannot pick up the win that is already played, whichever role it brings
  await new Promise((r) => setTimeout(r, 900));
  const again = (await rollRole(a.cookie)).body;
  assert.equal(again.scored, true);
  const after = await refresh(a.cookie);
  assert.ok(after.body.challenge, 'still open: the old win began before this roll');
  assert.equal(after.body.stats.points, 0);
});

test('only a roll from all five roles counts; a roll from a chosen few is a practice roll', async () => {
  const a = await link('Rolepick');
  for (const positions of [['JUNGLE'], ['TOP', 'JUNGLE'], ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM']]) {
    const r = await rollRole(a.cookie, { positions });
    assert.equal(r.body.scored, false);
    assert.deepEqual(r.body.practice, { reason: 'role_pool', needed: 5 });
    assert.ok(positions.includes(r.body.spin.position));
  }
  assert.equal((await call('GET', 'me', { cookie: a.cookie })).body.challenge, null);
  // all five named one by one are all five
  const all = await rollRole(a.cookie, { positions: ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] });
  assert.equal(all.body.scored, true);
  // one challenge at a time: neither a second role roll nor a champion roll opens another
  assert.deepEqual((await rollRole(a.cookie)).body.practice, { reason: 'open_challenge' });
  const champ = await call('POST', 'spin', { cookie: a.cookie, body: { mode: 'solo' } });
  assert.equal(champ.body.scored, false);
  assert.equal(champ.body.practice.reason, 'open_challenge');
  // a visitor without a linked account rolls roles as before, for nothing
  const guest = await call('POST', 'spin', { body: { mode: 'solo', roleOnly: true } });
  assert.equal(guest.body.scored, false);
  assert.equal(guest.body.practice.reason, 'not_linked');
  assert.equal(guest.body.challenge, null);
});

test('"2nd Role": a win on the second role counts as well, and is noted as played there', async () => {
  const a = await link('Roletwo');
  const r = (await rollRole(a.cookie, { planB: true })).body;
  const ch = r.challenge;
  assert.equal(ch.second, r.spin.second);
  assert.notEqual(ch.second, ch.position);
  riotState.matchIds[a.puuid] = ['EUW1_T2', 'EUW1_T1'];
  riotState.matches.EUW1_T1 = game(a.puuid, 'EUW1_T1', OTHER(ch.position, ch.second), { at: 60_000 });   // a third role: ignored
  riotState.matches.EUW1_T2 = game(a.puuid, 'EUW1_T2', ch.second, { at: 40 * 60_000 });
  const done = await refresh(a.cookie);
  assert.equal(done.body.recent.status, 'completed');
  assert.equal(done.body.recent.points, 25);
  assert.equal(done.body.recent.position, ch.second, 'the role it was won on');
  assert.equal(done.body.recent.via.first.position, ch.position);
});

test('giving up a role challenge pauses like any other, and the made-up game of the development page works', async () => {
  const a = await link('Rolesim');
  const ch = (await rollRole(a.cookie)).body.challenge;
  riotState.matchIds[a.puuid] = [];
  const sim = await call('POST', 'dev/simulate', { cookie: a.cookie, body: { result: 'win' } });
  assert.equal(sim.status, 200, JSON.stringify(sim.body));
  assert.equal(sim.body.recent.status, 'completed');
  assert.equal(sim.body.recent.position, ch.position);
  assert.equal(sim.body.stats.points, 25);
  await rollRole(a.cookie);
  const wrong = await call('POST', 'dev/simulate', { cookie: a.cookie, body: { result: 'win', position: 'wrong' } });
  assert.ok(wrong.body.challenge, 'a game on another role leaves the challenge open');
  const gone = await call('POST', 'challenges/abandon', { cookie: a.cookie });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.equal((await rollRole(a.cookie)).body.practice.reason, 'cooldown');
});

test('in a room a linked member gets the role challenge, when the roles were rolled from all five', async () => {
  const host = await link('Rolehost');
  const room = await call('POST', 'rooms', { cookie: host.cookie, body: { size: 2 } });
  const { code, token } = room.body;
  const guest = await call('POST', `rooms/${code}/join`, { body: { displayName: 'Gast' } });
  // a narrowed choice of roles: nothing to play for
  await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { roleOnly: true, positions: ['TOP', 'JUNGLE', 'MIDDLE'] } });
  let view = (await call('GET', `rooms/${code}`, { roomToken: token })).body.lastSpin;
  assert.deepEqual(view.slots.map((s) => [s.scored, s.practiceReason]), [[false, 'role_pool'], [false, 'not_linked']]);
  assert.equal((await call('GET', 'me', { cookie: host.cookie })).body.challenge, null);
  // all roles: the linked host has a challenge, the guest without an account none
  await call('POST', `rooms/${code}/spin`, { roomToken: token, body: { roleOnly: true } });
  view = (await call('GET', `rooms/${code}`, { roomToken: guest.body.token })).body.lastSpin;
  assert.deepEqual(view.slots.map((s) => [s.scored, s.practiceReason]), [[true, null], [false, 'not_linked']]);
  const mine = (await call('GET', 'me', { cookie: host.cookie })).body.challenge;
  assert.equal(mine.spinType, 'role');
  assert.equal(mine.position, view.slots[0].position);
  assert.equal(mine.roomId, code);
});
