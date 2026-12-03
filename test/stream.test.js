// Streamer mode: the secret overlay link, the session, and league points per game from the standing before and after.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch } from '../lib/riot.js';
import { ladderScore, fromScore } from '../lib/stream.js';
import { call, sessionCookie, riotMock, match, participant } from './helpers.js';

let db;
let mock;
const league = {}; // puuid → league entries, as Riot gives them
const PUUID = 'PUUID-STREAMER';
let seq = 0; // (games end one after the other)

before(async () => {
  db = await createMemoryDb();
  setDbForTests(db);
  mock = riotMock();
  mock.state.accounts['streamer#euw'] = { puuid: PUUID, gameName: 'Streamer', tagLine: 'EUW' };
  setRiotFetch(async (url) => {
    const p = decodeURIComponent(new URL(url).pathname);
    const m = p.match(/^\/lol\/league\/v4\/entries\/by-puuid\/(.+)$/);
    if (m) { mock.state.calls.push(p); return new Response(JSON.stringify(league[m[1]] || []), { status: 200 }); }
    return mock.fetch(url);
  }, async () => {});
});

const solo = (tier, rank, leaguePoints) => [{ queueType: 'RANKED_FLEX_SR', tier: 'IRON', rank: 'IV', leaguePoints: 1 }, { queueType: 'RANKED_SOLO_5x5', tier, rank, leaguePoints }];
const signIn = async (riotId, ip) => sessionCookie(await call('POST', 'auth/dev-link', { body: { riotId, platform: 'euw1' }, ip }));
// (the next look at the overlay asks Riot again, without waiting a minute)
const due = () => db.query('UPDATE stream_links SET last_refresh_at = NULL');
const played = (id, { win = true, queueId = 420, minutes = 28, championKey = 103 } = {}) => {
  mock.state.matches[id] = match({ id, queueId, minutes, start: Date.now() - minutes * 60_000 + 1500 + (seq++) * 10, me: participant({ puuid: PUUID, championKey, position: 'MIDDLE', win }) });
  mock.state.matchIds[PUUID] = [id, ...(mock.state.matchIds[PUUID] || [])];
};
const look = async (token) => { await due(); return call('GET', `overlay/${token}`, { ip: '10.9.9.9' }); };

test('the standing as one number: divisions are 100 points, a promotion carries the points over', () => {
  assert.equal(ladderScore({ tier: 'GOLD', division: 'I', lp: 90 }) + 22, ladderScore({ tier: 'PLATINUM', division: 'IV', lp: 12 }));
  assert.equal(ladderScore({ tier: 'DIAMOND', division: 'I', lp: 95 }) + 20, ladderScore({ tier: 'MASTER', division: 'I', lp: 15 }));
  assert.equal(ladderScore({ tier: 'GRANDMASTER', division: 'I', lp: 512 }) - ladderScore({ tier: 'MASTER', division: 'I', lp: 490 }), 22);
  assert.equal(ladderScore(null), null);
  assert.equal(ladderScore({ tier: 'WOOD', division: 'I', lp: 3 }), null);
  assert.deepEqual(fromScore(ladderScore({ tier: 'EMERALD', division: 'II', lp: 64 })), { tier: 'EMERALD', division: 'II', lp: 64 });
});

test('the link: only for signed-in players, shown once, replaced and switched off', async () => {
  assert.equal((await call('GET', 'me/stream')).status, 401);
  assert.equal((await call('POST', 'me/stream', { body: {} })).status, 401);
  const cookie = await signIn('Linker#EUW', '10.1.0.1');
  assert.deepEqual((await call('GET', 'me/stream', { cookie })).body, { active: false, createdAt: null, live: false });

  const first = (await call('POST', 'me/stream', { cookie, body: {} })).body;
  assert.match(first.token, /^[A-Za-z0-9_-]{24,64}$/);
  assert.equal(first.active, true);
  const stored = (await db.query('SELECT token_hash FROM stream_links')).rows.map((r) => r.token_hash);
  assert.ok(!stored.includes(first.token), 'only the hash is kept');
  assert.equal((await call('GET', 'me/stream', { cookie })).body.token, undefined, 'the link is not handed out again');
  assert.equal((await call('GET', `overlay/${first.token}`)).status, 200);

  const second = (await call('POST', 'me/stream', { cookie, body: {} })).body;
  assert.notEqual(second.token, first.token);
  assert.equal((await call('GET', `overlay/${first.token}`)).status, 404, 'the old link is dead');
  assert.equal((await call('GET', `overlay/${second.token}`)).status, 200);

  assert.equal((await call('DELETE', 'me/stream', { cookie })).body.active, false);
  assert.equal((await call('GET', `overlay/${second.token}`)).status, 404);
  assert.equal((await call('GET', 'overlay/not-a-link')).status, 404);
  assert.equal((await call('GET', `overlay/${'x'.repeat(40)}`)).status, 404);
});

test('league points per game come from the standing before and after', async () => {
  const cookie = await signIn('Streamer#EUW', '10.1.0.2');
  const { token } = (await call('POST', 'me/stream', { cookie, body: {} })).body;
  league[PUUID] = solo('GOLD', 'I', 80);

  // the stream begins: rank and league points, no games yet
  let v = (await look(token)).body;
  assert.deepEqual(v.rank, { tier: 'GOLD', division: 'I', lp: 80 });
  assert.deepEqual(v.games, []);
  assert.deepEqual({ wins: v.session.wins, losses: v.session.losses, lp: v.session.lp }, { wins: 0, losses: 0, lp: 0 });
  assert.equal(v.player.gameName, 'Streamer');
  assert.equal(v.live, true);

  // a win: +19
  played('EUW1_A', { win: true });
  league[PUUID] = solo('GOLD', 'I', 99);
  v = (await look(token)).body;
  assert.equal(v.games.length, 1);
  assert.deepEqual({ champion: v.games[0].champion, win: v.games[0].win, lp: v.games[0].lp, mark: v.games[0].mark }, { champion: 'Ahri', win: true, lp: 19, mark: null });
  assert.equal(v.session.lp, 19);

  // a win that promotes (Gold I 99 → Platinum IV 21) is +22
  played('EUW1_B', { win: true });
  league[PUUID] = solo('PLATINUM', 'IV', 21);
  v = (await look(token)).body;
  assert.equal(v.games[0].lp, 22);
  assert.deepEqual(v.rank, { tier: 'PLATINUM', division: 'IV', lp: 21 });

  // the game is published before the league points move: its number comes with the next look
  played('EUW1_C', { win: false });
  v = (await look(token)).body;
  assert.equal(v.games[0].win, false);
  assert.equal(v.games[0].lp, null);
  league[PUUID] = solo('PLATINUM', 'IV', 3);
  v = (await look(token)).body;
  assert.equal(v.games[0].lp, -18);

  // a normal game counts for the session, without league points; a remake does not count at all
  played('EUW1_D', { win: true, queueId: 400 });
  played('EUW1_E', { win: false, minutes: 3 });
  v = (await look(token)).body;
  assert.equal(v.games.length, 4);
  assert.equal(v.games[0].lp, null);
  assert.deepEqual({ wins: v.session.wins, losses: v.session.losses, lp: v.session.lp }, { wins: 3, losses: 1, lp: 23 });

  // two ranked games between two looks cannot be told apart: no number for either, the session total stays right
  played('EUW1_F', { win: true });
  played('EUW1_G', { win: true });
  league[PUUID] = solo('PLATINUM', 'IV', 44);
  v = (await look(token)).body;
  assert.deepEqual(v.games.slice(0, 2).map((g) => g.lp), [null, null]);
  assert.equal(v.session.lp, 64);
  assert.equal(v.games.length, 6, 'the six newest');
  assert.equal(v.session.wins, 5);

  // a game Riot was asked for is not asked for again
  const before = mock.state.calls.filter((c) => c.includes('/matches/EUW1_A')).length;
  await look(token);
  assert.equal(mock.state.calls.filter((c) => c.includes('/matches/EUW1_A')).length, before);
});

test('asking often does not ask Riot often', async () => {
  const token = (await call('POST', 'me/stream', { cookie: await signIn('Streamer#EUW', '10.1.0.3'), body: {} })).body.token;
  await look(token);
  const n = mock.state.calls.length;
  await call('GET', `overlay/${token}`, { ip: '10.9.9.8' });
  await call('GET', `overlay/${token}`, { ip: '10.9.9.8' });
  assert.equal(mock.state.calls.length, n);
});

test('a new session begins when the overlay was closed for a long time', async () => {
  const token = (await call('POST', 'me/stream', { cookie: await signIn('Streamer#EUW', '10.1.0.4'), body: {} })).body.token;
  let v = (await look(token)).body;
  const started = v.session.startedAt;
  // a short break (OBS reloads the source): the same session
  await db.query(`UPDATE stream_links SET last_seen_at = now() - interval '30 minutes'`);
  v = (await look(token)).body;
  assert.equal(v.session.startedAt, started);
  // closed since yesterday: the next stream starts at zero
  await db.query(`UPDATE stream_links SET last_seen_at = now() - interval '20 hours', session_started_at = session_started_at - interval '20 hours'`);
  await db.query(`UPDATE stream_games SET ended_at = ended_at - interval '20 hours'`);
  v = (await look(token)).body;
  assert.notEqual(v.session.startedAt, started);
  assert.deepEqual({ games: v.games.length, wins: v.session.wins, losses: v.session.losses, lp: v.session.lp }, { games: 0, wins: 0, losses: 0, lp: 0 });
});

test('a challenge won with a game puts its sign on that game', async () => {
  const cookie = await signIn('Streamer#EUW', '10.1.0.5');
  const token = (await call('POST', 'me/stream', { cookie, body: {} })).body.token;
  await look(token);
  const user = (await db.query('SELECT id FROM users WHERE puuid = $1', [PUUID])).rows[0];
  played('EUW1_GOLD', { win: true });
  played('EUW1_PLAIN', { win: true });
  for (const [matchId, spin] of [['EUW1_GOLD', 'gold'], ['EUW1_PLAIN', 'normal']]) {
    await db.query(
      `INSERT INTO challenges (user_id, spin_type, champion_id, champion_key, champion_name, position, status, expires_at, resolved_at, match_id)
       VALUES ($1, $2, 'Ahri', 103, 'Ahri', 'MIDDLE', 'completed', now() + interval '1 day', now(), $3)`, [user.id, spin, matchId]);
  }
  const v = (await look(token)).body;
  assert.deepEqual(v.games.slice(0, 2).map((g) => g.mark).sort(), ['gold', 'normal']);
});

test('test players: made-up games in development, labelled as test data', async () => {
  const cookie = await signIn('Tester#TEST', '10.1.0.6'); // (no Riot account behind it: a TEST player)
  assert.equal((await call('POST', 'dev/stream-game', { cookie, body: {} })).status, 409, 'no link yet');
  const { token, live } = (await call('POST', 'me/stream', { cookie, body: {} })).body;
  assert.equal(live, false);
  const n = mock.state.calls.length;
  await call('POST', 'dev/stream-game', { cookie, body: { result: 'win', champion: 'Ahri', lp: 22, rank: { tier: 'EMERALD', division: 'II', lp: 42 } } });
  await call('POST', 'dev/stream-game', { cookie, body: { result: 'loss', lp: 17 } });
  const v = (await call('GET', `overlay/${token}`)).body;
  assert.equal(v.test, true);
  assert.equal(v.live, false);
  assert.deepEqual(v.rank, { tier: 'EMERALD', division: 'II', lp: 47 });
  assert.deepEqual(v.games.map((g) => g.lp), [-17, 22]);
  assert.deepEqual({ wins: v.session.wins, losses: v.session.losses, lp: v.session.lp }, { wins: 1, losses: 1, lp: 5 });
  assert.equal(mock.state.calls.length, n, 'Riot is never asked about a test player');
});

test('the data export names the link and its games; deleting the account removes them', async () => {
  const cookie = await signIn('Streamer#EUW', '10.1.0.7');
  const data = (await call('GET', 'me/export', { cookie })).body;
  assert.ok(data.streamLink.created_at);
  assert.equal(data.streamLink.token_hash, undefined);
  assert.ok(data.streamGames.length >= 6);
  await call('DELETE', 'me', { cookie });
  assert.equal((await db.query('SELECT 1 FROM stream_links l JOIN users u ON u.id = l.user_id WHERE u.puuid = $1', [PUUID])).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM stream_games g JOIN users u ON u.id = g.user_id WHERE u.puuid = $1', [PUUID])).rowCount, 0);
});
