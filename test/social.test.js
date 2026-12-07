// Achievements, monthly seasons and friend requests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { computeAchievements } from '../lib/achievements.js';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { setRiotFetch } from '../lib/riot.js';
import { RULES } from '../lib/config.js';
import { call, sessionCookie, riotMock } from './helpers.js';

const day = (n) => new Date(Date.UTC(2026, 10, n, 12)).toISOString();
const won = (n, champion_id, position, extra = {}) => ({ status: 'completed', spin_type: 'normal', champion_id, position, team: false, points: 50, resolved_at: day(n), ...extra });
const lost = (n) => ({ status: 'failed', spin_type: 'normal', champion_id: 'Ahri', position: 'MIDDLE', team: false, points: 0, resolved_at: day(n) });

test('achievements unlock from verified challenges, with dates and progress', () => {
  const classes = { Garen: 'Fighter', Ahri: 'Mage', Zed: 'Assassin', Leona: 'Tank', Jinx: 'Marksman', Lulu: 'Support' };
  const list = computeAchievements([
    won(1, 'Garen', 'TOP'),
    lost(2),
    won(3, 'Ahri', 'MIDDLE', { spin_type: 'gold', points: 200 }),
    won(4, 'Zed', 'JUNGLE', { team: true }),
    won(5, 'Jinx', 'BOTTOM'),
    won(6, 'Lulu', 'UTILITY'),
  ], { classOf: (id) => classes[id] });
  const by = Object.fromEntries(list.map((a) => [a.id, a]));
  assert.equal(by.first_win.unlocked, true);
  assert.equal(by.first_win.at, day(1));
  assert.equal(by.first_gold.at, day(3));
  assert.equal(by.team_win.at, day(4));
  assert.equal(by.all_roles.at, day(6), 'fifth position on day 6');
  assert.equal(by.streak_3.at, day(5), 'three wins in a row after the loss on day 2');
  assert.equal(by.all_classes.unlocked, false);
  assert.equal(by.all_classes.progress, 5);
  assert.equal(by.collector_10.progress, 5);
  assert.equal(by.points_1000.progress, 400);
  assert.equal(by.season_podium.unlocked, false);
});

test('a loss resets the streak', () => {
  const list = computeAchievements([won(1, 'A', 'TOP'), won(2, 'B', 'TOP'), lost(3), won(4, 'C', 'TOP'), won(5, 'D', 'TOP')]);
  const streak = list.find((a) => a.id === 'streak_3');
  assert.equal(streak.unlocked, false);
  assert.equal(streak.progress, 2);
});

test('season podiums count as achievements', () => {
  const list = computeAchievements([], { podiums: [{ season: '2026-10', rank: 2, at: day(1) }] });
  assert.equal(list.find((a) => a.id === 'season_podium').unlocked, true);
});

// --- API: seasons and friends ---
let db;
let riotState;
const goldChance = RULES.goldChance;

before(async () => {
  db = await createMemoryDb();
  setDbForTests(db);
  const mock = riotMock();
  riotState = mock.state;
  setRiotFetch(mock.fetch, async () => {});
  RULES.goldChance = 0;
});
after(() => { RULES.goldChance = goldChance; });

async function link(riotId, puuid) {
  const [gameName, tagLine] = riotId.split('#');
  riotState.accounts[riotId.toLowerCase()] = { puuid, gameName, tagLine };
  const r = await call('POST', 'auth/dev-link', { body: { riotId, platform: 'euw1' }, ip: `10.1.0.${Object.keys(riotState.accounts).length}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return sessionCookie(r);
}

// Completed challenge + point booking at a given time, as the verifier would write them.
async function award(puuid, points, at, champion = 'Garen', position = 'TOP') {
  const user = (await db.query('SELECT id FROM users WHERE puuid = $1', [puuid])).rows[0];
  const ch = (await db.query(
    `INSERT INTO challenges (user_id, spin_type, champion_id, champion_key, champion_name, position, status, created_at, expires_at, resolved_at, match_id, points)
     VALUES ($1, $2, $3, 86, $3, $4, 'completed', $5::timestamptz - interval '1 hour', $5::timestamptz + interval '1 day', $5, $6, $7) RETURNING id`,
    [user.id, points === 200 ? 'gold' : 'normal', champion, position, at, `M_${puuid}_${at}`, points])).rows[0];
  await db.query(`INSERT INTO point_events (user_id, challenge_id, match_id, points, reason, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [user.id, ch.id, `M_${puuid}_${at}`, points, points === 200 ? 'gold_win' : 'normal_win', at]);
}

test('monthly season ranking only counts this month', async () => {
  const anna = await link('Anna#EUW', 'P-ANNA');
  const ben = await link('Ben#EUW', 'P-BEN');
  for (const c of [anna, ben]) await call('PATCH', 'me/settings', { cookie: c, body: { publicProfile: true } });
  const now = new Date().toISOString();
  const lastYear = new Date(Date.now() - 400 * 86_400_000).toISOString();
  await award('P-ANNA', 200, lastYear, 'Ahri', 'MIDDLE');
  await award('P-ANNA', 200, new Date(Date.now() - 380 * 86_400_000).toISOString(), 'Zed', 'MIDDLE');
  await award('P-BEN', 50, now);

  const all = await call('GET', 'leaderboard?period=all');
  assert.deepEqual(all.body.entries.map((e) => [e.gameName, e.points]), [['Anna', 400], ['Ben', 50]]);
  const season = await call('GET', 'leaderboard?period=season');
  assert.equal(season.body.period, 'season');
  assert.deepEqual(season.body.entries.map((e) => [e.gameName, e.points]), [['Ben', 50]]);
  assert.ok(season.body.season.endsAt);
  assert.ok(season.body.season.list.length >= 1);

  const me = await call('GET', 'me', { cookie: ben });
  assert.equal(me.body.season.points, 50);
  assert.equal(me.body.season.rank, 1);
  assert.ok(me.body.achievements.includes('first_win'));

  // Anna won last year's season with 400 points → podium badge.
  const profile = await call('GET', 'profile/Anna-EUW');
  const podium = profile.body.achievements.find((a) => a.id === 'season_podium');
  assert.equal(podium.unlocked, true);
});

test('friends: request, accept, ranking, remove', async () => {
  const anna = await link('Anna#EUW', 'P-ANNA');
  const ben = await link('Ben#EUW', 'P-BEN');
  const cara = await link('Cara#EUW', 'P-CARA'); // private, never asked
  await award('P-CARA', 50, new Date().toISOString());

  // Friends ranking without friends: only me.
  let board = await call('GET', 'leaderboard?group=friends', { cookie: anna });
  assert.deepEqual(board.body.entries.map((e) => e.gameName), ['Anna']);
  assert.equal((await call('GET', 'leaderboard?group=friends')).status, 401, 'guests have no friends ranking');

  assert.equal((await call('POST', 'friends/requests', { cookie: anna, body: { riotId: 'Nobody#EUW' } })).status, 404);
  assert.equal((await call('POST', 'friends/requests', { cookie: anna, body: { riotId: 'Anna#EUW' } })).status, 400);
  const sent = await call('POST', 'friends/requests', { cookie: anna, body: { riotId: 'ben#euw' } });
  assert.equal(sent.body.status, 'outgoing');

  let benView = await call('GET', 'me', { cookie: ben });
  assert.equal(benView.body.friendRequests, 1);
  const overview = await call('GET', 'friends', { cookie: ben });
  assert.equal(overview.body.incoming[0].gameName, 'Anna');
  const profileSeenByBen = await call('GET', 'profile/Anna-EUW', { cookie: ben });
  assert.equal(profileSeenByBen.body.friendship, 'incoming');

  // Not friends yet → not in the ranking.
  board = await call('GET', 'leaderboard?group=friends', { cookie: anna });
  assert.deepEqual(board.body.entries.map((e) => e.gameName), ['Anna']);

  const accepted = await call('POST', `friends/requests/${encodeURIComponent('Anna-EUW')}/accept`, { cookie: ben });
  assert.equal(accepted.body.status, 'friends');
  benView = await call('GET', 'me', { cookie: ben });
  assert.equal(benView.body.friendRequests, 0);

  board = await call('GET', 'leaderboard?group=friends', { cookie: anna });
  assert.deepEqual(board.body.entries.map((e) => e.gameName).sort(), ['Anna', 'Ben']);
  assert.ok(!board.body.entries.some((e) => e.gameName === 'Cara'), 'strangers never appear');

  // Asking someone who already asked you accepts automatically.
  await call('POST', 'friends/requests', { cookie: cara, body: { riotId: 'Ben#EUW' } });
  const mutual = await call('POST', 'friends/requests', { cookie: ben, body: { slug: 'Cara-EUW' } });
  assert.equal(mutual.body.status, 'friends');
  assert.equal((await call('GET', 'profile/Cara-EUW', { cookie: ben })).status, 200, 'friends may open a private profile');
  assert.equal((await call('GET', 'profile/Cara-EUW', { cookie: anna })).status, 404, 'everyone else may not');
  assert.equal((await call('GET', 'profile/Cara-EUW')).status, 404);

  await call('DELETE', `friends/${encodeURIComponent('Ben-EUW')}`, { cookie: anna });
  board = await call('GET', 'leaderboard?group=friends', { cookie: anna });
  assert.deepEqual(board.body.entries.map((e) => e.gameName), ['Anna']);

  const exp = await call('GET', 'me/export', { cookie: ben });
  assert.deepEqual(exp.body.friends.map((f) => f.game_name), ['Cara']);
});

test('players level on points share their place, and all of them get the season podium', async () => {
  // last month: Gold at the top, five players level behind, one further down
  const now = new Date();
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12));
  const season = at.toISOString().slice(0, 7);
  const later = (h) => new Date(at.getTime() + h * 3600_000).toISOString();
  const names = ['Top', 'Lev1', 'Lev2', 'Lev3', 'Lev4', 'Lev5', 'Low'];
  const cookies = {};
  for (const n of names) {
    cookies[n] = await link(`${n}#EUW`, `P-${n.toUpperCase()}`);
    await call('PATCH', 'me/settings', { cookie: cookies[n], body: { publicProfile: true } });
  }
  await award('P-TOP', 200, later(0));
  for (const [i, n] of names.slice(1, 6).entries()) { await award(`P-${n.toUpperCase()}`, 50, later(i + 1)); await award(`P-${n.toUpperCase()}`, 50, later(i + 10)); }
  await award('P-LOW', 50, later(20));

  const board = await call('GET', `leaderboard?period=season&season=${season}`);
  assert.deepEqual(board.body.entries.map((e) => [e.gameName, e.rank]),
    [['Top', 1], ['Lev1', 2], ['Lev2', 2], ['Lev3', 2], ['Lev4', 2], ['Lev5', 2], ['Low', 7]]);
  for (const n of names) {
    const podium = (await call('GET', `profile/${n}-EUW`)).body.achievements.find((a) => a.id === 'season_podium');
    assert.equal(podium.unlocked, n !== 'Low', `${n}: podium ${podium.unlocked}`);
  }
  const me = (await call('GET', 'me', { cookie: cookies.Lev4 })).body;
  assert.ok(me.achievements.includes('season_podium'));

  // this month and all time the same: the same points, the same place
  for (const n of ['Lev1', 'Lev2']) await award(`P-${n.toUpperCase()}`, 50, new Date().toISOString());
  const month = (await call('GET', 'leaderboard?period=season')).body.entries;
  const place = (list, n) => list.find((e) => e.gameName === n).rank;
  assert.equal(place(month, 'Lev1'), place(month, 'Lev2'));
  const lev1 = (await call('GET', 'me', { cookie: cookies.Lev1 })).body;
  const lev2 = (await call('GET', 'me', { cookie: cookies.Lev2 })).body;
  assert.equal(lev1.season.rank, place(month, 'Lev1'));
  assert.equal(lev2.season.rank, lev1.season.rank);
  const all = (await call('GET', 'leaderboard?period=all')).body.entries;
  assert.equal(lev1.rank, place(all, 'Lev1'));
  assert.equal(lev2.rank, lev1.rank);
  assert.equal(place(all, 'Lev3'), place(all, 'Lev5'));
  assert.ok(all.every((e, i) => i === 0 || e.rank >= all[i - 1].rank), 'places only go down the list');
  assert.ok(all.every((e) => e.rank === 1 + all.filter((o) => o.points > e.points).length), 'a place is 1 + the players with more points');
});
