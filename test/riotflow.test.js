// The Riot flow at its edges: a game still running at the deadline, giving up after a played game, Riot being slow
// or busy, renamed players, and the month a win belongs to.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch, RIOT_POLICY } from '../lib/riot.js';
import { syncAll } from '../lib/challenges.js';
import { findByRiotId } from '../lib/users.js';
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
  const r = await call('POST', 'auth/dev-link', { body: { riotId: `${name}#EUW`, platform: 'euw1' }, ip: `10.7.0.${++linked}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { cookie: sessionCookie(r), puuid };
}
const unthrottle = () => db.query('UPDATE users SET last_sync_at = NULL');
const roll = (cookie) => call('POST', 'spin', { cookie, body: { mode: 'solo' } });
const played = (puuid, ch, extra = {}) => participant({ puuid, championKey: ch.champion.key, position: ch.position, ...extra });
// the challenge's deadline passed `mins` minutes ago
const lapse = (puuid, mins) => db.query(
  `UPDATE challenges SET created_at = now() - make_interval(hours => 24, mins => $2::int), expires_at = now() - make_interval(mins => $2::int)
   WHERE status = 'active' AND user_id = (SELECT id FROM users WHERE puuid = $1)`, [puuid, mins]);
const statusOf = async (puuid) => (await db.query(
  `SELECT c.status FROM challenges c JOIN users u ON u.id = c.user_id WHERE u.puuid = $1 ORDER BY c.created_at DESC LIMIT 1`, [puuid])).rows[0]?.status;

test('a game begun before the deadline and still running then counts once Riot has it', async () => {
  const a = await link('Lategame');
  const ch = (await roll(a.cookie)).body.challenge;
  await lapse(a.puuid, 5);
  riotState.matchIds[a.puuid] = []; // the game is still running: Riot lists nothing yet
  await unthrottle();
  const during = await call('GET', 'me', { cookie: a.cookie });
  assert.ok(during.body.challenge, 'the challenge waits for the game');
  // 30 minutes later the game is over and out: begun ten minutes before the deadline, and won
  riotState.matchIds[a.puuid] = ['EUW1_RUNNING'];
  riotState.matches.EUW1_RUNNING = match({ id: 'EUW1_RUNNING', start: Date.now() - 15 * 60_000, minutes: 35, me: played(a.puuid, ch) });
  await unthrottle();
  const after = await call('POST', 'challenges/refresh', { cookie: a.cookie });
  assert.equal(after.body.recent.status, 'completed');
  assert.equal(after.body.stats.points, 50);
});

test('giving up checks the games first, even right after another check: a loss stays a loss', async () => {
  const a = await link('Sorelosr');
  const ch = (await roll(a.cookie)).body.challenge;
  riotState.matchIds[a.puuid] = ['EUW1_LOST'];
  riotState.matches.EUW1_LOST = match({ id: 'EUW1_LOST', start: Date.now() + 1000, me: played(a.puuid, ch, { win: false }) });
  await db.query(`UPDATE users SET last_sync_at = now() WHERE puuid = $1`, [a.puuid]); // a check ran a moment ago
  const r = await call('POST', 'challenges/abandon', { cookie: a.cookie });
  assert.equal(r.status, 200);
  assert.equal(await statusOf(a.puuid), 'failed');
  assert.equal(r.body.cooldownUntil, null, 'no pause: nothing was given up');
});

test('giving up waits while Riot cannot be asked, or a played game is not out yet', async () => {
  const a = await link('Waiter');
  await roll(a.cookie);
  // Riot does not answer
  setRiotFetch(async () => new Response('{}', { status: 503 }), async () => {});
  let r = await call('POST', 'challenges/abandon', { cookie: a.cookie });
  setRiotFetch(mock.fetch, async () => {});
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'riot_unavailable');
  assert.equal(await statusOf(a.puuid), 'active');
  // a game is listed but not published yet
  riotState.matchIds[a.puuid] = ['EUW1_NOTYET'];
  r = await call('POST', 'challenges/abandon', { cookie: a.cookie });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'match_pending');
  assert.equal(await statusOf(a.puuid), 'active');
});

test('after the deadline the challenge can be ended at once, without a pause', async () => {
  const a = await link('Ender');
  await roll(a.cookie);
  await lapse(a.puuid, 10);
  const r = await call('POST', 'challenges/abandon', { cookie: a.cookie });
  assert.equal(r.status, 200);
  assert.equal(await statusOf(a.puuid), 'expired');
  assert.equal(r.body.cooldownUntil, null);
  assert.equal((await roll(a.cookie)).body.scored, true);
});

test('a page does not wait for a busy or silent Riot', async () => {
  const a = await link('Patient');
  await roll(a.cookie);
  // busy: no waiting at all between tries
  let slept = 0;
  setRiotFetch(async () => new Response('{}', { status: 429, headers: { 'retry-after': '8' } }), async (ms) => { slept += ms; });
  await unthrottle();
  let r = await call('GET', 'me', { cookie: a.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.body.sync.error, 'riot_rate_limited');
  assert.equal(slept, 0);
  // silent: the call is given up after its time
  const keep = RIOT_POLICY.page.timeoutMs;
  RIOT_POLICY.page.timeoutMs = 200;
  setRiotFetch(() => new Promise(() => {}), async () => {});
  await unthrottle();
  const t0 = Date.now();
  r = await call('GET', 'me', { cookie: a.cookie });
  RIOT_POLICY.page.timeoutMs = keep;
  setRiotFetch(mock.fetch, async () => {});
  assert.equal(r.status, 200);
  assert.equal(r.body.sync.error, 'sync_failed');
  assert.ok(Date.now() - t0 < 2000, `answered after ${Date.now() - t0} ms`);
});

test('the daily check tidies up first and leaves players for the next run when its time is up', async () => {
  const a = await link('Lastrun');
  await roll(a.cookie);
  const user = (await db.query('SELECT id FROM users WHERE puuid = $1', [a.puuid])).rows[0];
  await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('old-session', $1, now() - interval '1 day')`, [user.id]);
  const out = await syncAll(db, { budgetMs: -1 });
  assert.ok(out.skipped >= 1);
  assert.equal(out.resolved, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM sessions WHERE token_hash = 'old-session'`)).rows[0].n, 0);
});

test('a Riot ID belongs to whoever holds it now', async () => {
  const old = await link('Foo', 'PUUID-FOOOLD');
  // the first Foo renames to Bar in the Riot client; somebody else takes Foo#EUW and links
  riotState.accounts['bar#euw'] = { puuid: 'PUUID-FOOOLD', gameName: 'Bar', tagLine: 'EUW' };
  const now = await link('Foo', 'PUUID-FOONEW');
  const named = (await db.query(`SELECT puuid, game_name FROM users WHERE puuid LIKE 'PUUID-FOO%' ORDER BY puuid`)).rows;
  assert.deepEqual(named.map((r) => `${r.puuid}:${r.game_name}`), ['PUUID-FOONEW:Foo', 'PUUID-FOOOLD:Bar']);
  assert.equal((await findByRiotId(db, 'foo', 'euw')).puuid, 'PUUID-FOONEW');
  const own = await call('GET', 'profile/Foo-EUW', { cookie: now.cookie });
  assert.equal(own.body.isOwner, true);

  // Riot does not know the old account any more: the name still goes to the one who holds it now
  await db.query(`UPDATE users SET game_name = 'Foo' WHERE puuid = 'PUUID-FOOOLD'`);
  await db.query(`UPDATE users SET riot_id_at = now() - interval '2 days' WHERE puuid = 'PUUID-FOOOLD'`);
  assert.equal((await findByRiotId(db, 'Foo', 'EUW')).puuid, 'PUUID-FOONEW');

  // a player who renames is seen under the new name after their next check (at most once a day)
  riotState.accounts['baz#euw'] = { puuid: 'PUUID-FOOOLD', gameName: 'Baz', tagLine: 'EUW' };
  await roll(old.cookie);
  await unthrottle();
  await call('GET', 'me', { cookie: old.cookie });
  assert.equal((await db.query(`SELECT game_name FROM users WHERE puuid = 'PUUID-FOOOLD'`)).rows[0].game_name, 'Baz');
});

test('points count for the time the game was played, not the time it was checked', async () => {
  const a = await link('Monthend');
  const ch = (await roll(a.cookie)).body.challenge;
  await db.query(`UPDATE challenges SET created_at = now() - interval '5 hours' WHERE status = 'active' AND user_id = (SELECT id FROM users WHERE puuid = $1)`, [a.puuid]);
  const start = Date.now() - 4 * 3600_000; // played four hours ago, checked only now
  riotState.matchIds[a.puuid] = ['EUW1_EARLIER'];
  riotState.matches.EUW1_EARLIER = match({ id: 'EUW1_EARLIER', start, me: played(a.puuid, ch) });
  await unthrottle();
  await call('POST', 'challenges/refresh', { cookie: a.cookie });
  const pe = (await db.query(`SELECT created_at FROM point_events WHERE match_id = 'EUW1_EARLIER'`)).rows[0];
  assert.ok(Math.abs(new Date(pe.created_at).getTime() - start) < 2000, `booked at ${pe.created_at}`);
});
