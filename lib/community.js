// Collection, leaderboards (all time, monthly seasons, friends), public profiles, achievements and privacy.
import { isProd } from './config.js';
import { getCore, getLocaleNames, img } from './ddragon.js';
import { HttpError } from './http.js';
import { computeAchievements } from './achievements.js';
import { friendIdsOf, relation } from './friends.js';
import { slugFor, parseSlug, findBySlug } from './users.js';
import { gameData, getPools } from './gamedata.js';
import { goldDoneOf, goldBuildsOf } from './gold.js';

export { slugFor, parseSlug, findBySlug };

// Test accounts (development links) never appear in production listings.
const TEST_FILTER = isProd ? 'AND NOT u.is_test' : '';

export async function userStats(db, userId) {
  const { rows } = await db.query(
    `SELECT
       (SELECT COALESCE(SUM(points), 0)::int FROM point_events WHERE user_id = $1) AS points,
       (SELECT COUNT(*)::int FROM challenges WHERE user_id = $1 AND status = 'completed' AND spin_type = 'normal') AS normal_wins,
       (SELECT COUNT(*)::int FROM challenges WHERE user_id = $1 AND status = 'completed' AND spin_type = 'gold') AS gold_wins,
       (SELECT COUNT(DISTINCT champion_id)::int FROM challenges WHERE user_id = $1 AND status = 'completed') AS champions,
       (SELECT COUNT(DISTINCT champion_id)::int FROM challenges WHERE user_id = $1 AND status = 'completed' AND spin_type = 'gold') AS gold_champions`,
    [userId]);
  const r = rows[0];
  return { points: r.points, normalWins: r.normal_wins, goldWins: r.gold_wins, champions: r.champions, goldChampions: r.gold_champions };
}

// Seasons are calendar months in German time.
const TZ = 'Europe/Berlin';
const seasonOf = (col) => `to_char(${col} AT TIME ZONE '${TZ}', 'YYYY-MM')`;
// A season as a time range, [start, end). Filtered like this (and not as seasonOf(created_at) = ...) the index on
// point_events.created_at is used, and only that month is read.
const seasonStart = (s) => `(to_date(${s}, 'YYYY-MM')::timestamp AT TIME ZONE '${TZ}')`;
const seasonEnd = (s) => `((to_date(${s}, 'YYYY-MM') + interval '1 month') AT TIME ZONE '${TZ}')`;
const inSeason = (col, s) => `${col} >= ${seasonStart(s)} AND ${col} < ${seasonEnd(s)}`;
const SEASON_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function currentSeason(db) {
  const { rows } = await db.query(`SELECT ${seasonOf('now()')} AS id, ${seasonEnd(seasonOf('now()'))} AS ends_at`);
  return { id: rows[0].id, endsAt: rows[0].ends_at };
}

// The latest twelve seasons with points. Each step asks the index for the newest entry before the month found last,
// so only twelve entries are read, not every booking ever made.
async function seasonList(db, current) {
  const { rows } = await db.query(
    `WITH RECURSIVE s(t) AS (
       SELECT max(created_at) FROM point_events
       UNION ALL
       SELECT (SELECT max(created_at) FROM point_events WHERE created_at < date_trunc('month', s.t AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')
       FROM s WHERE s.t IS NOT NULL)
     SELECT ${seasonOf('t')} AS id FROM s WHERE t IS NOT NULL LIMIT 12`);
  return [...new Set([current, ...rows.map((r) => r.id)])].sort().reverse().slice(0, 12);
}

// Ranking over one scope: public players (global) or a list of user ids (friends), all time or one season.
// Players with the same points share their place (rank: 1, 1, 1, 4, ...), as they do for the season podium. Within
// a place the list goes by Gold wins, then by who joined first (pos).
function rankingQuery({ period, season, ids }) {
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  const scope = ids ? `u.id = ANY(${p(ids)}::uuid[]) ${TEST_FILTER}` : `u.public_profile ${TEST_FILTER}`;
  // (a season's wins are its point entries, dated like them by the time of the game; the global season board lists
  // only players with points in it, friends always see each other)
  const range = period === 'season' ? `WHERE ${inSeason('created_at', p(season))}` : '';
  const join = period === 'season' && !ids ? 'JOIN' : 'LEFT JOIN';
  const sql = `
  WITH pts AS (
    SELECT user_id, SUM(points)::int AS points,
      COUNT(*) FILTER (WHERE reason = 'normal_win')::int AS normal_wins, COUNT(*) FILTER (WHERE reason = 'gold_win')::int AS gold_wins
    FROM point_events ${range} GROUP BY user_id),
  ranked AS (
    SELECT u.id, u.game_name, u.tag_line, u.profile_icon_id, u.is_test,
      COALESCE(p.points, 0) AS points, COALESCE(p.normal_wins, 0) AS normal_wins, COALESCE(p.gold_wins, 0) AS gold_wins,
      RANK() OVER (ORDER BY COALESCE(p.points, 0) DESC)::int AS rank,
      ROW_NUMBER() OVER (ORDER BY COALESCE(p.points, 0) DESC, COALESCE(p.gold_wins, 0) DESC, u.created_at ASC)::int AS pos,
      COUNT(*) OVER ()::int AS total
    FROM users u ${join} pts p ON p.user_id = u.id
    WHERE ${scope})`;
  return { sql, params, p };
}

const entry = (r, version, meId) => ({
  rank: r.rank,
  gameName: r.game_name,
  tagLine: r.tag_line,
  slug: slugFor(r),
  icon: r.profile_icon_id != null ? img.profileIcon(version, r.profile_icon_id) : null,
  points: r.points,
  normalWins: r.normal_wins,
  goldWins: r.gold_wins,
  champions: r.champions,
  goldChampions: r.gold_champions,
  isTest: r.is_test,
  isMe: r.id === meId,
});

// Players with more points than `points` (a SQL expression) among the public ones: a place is 1 + that.
const aboveSql = (points, where = '') => `(SELECT COUNT(*)::int FROM (
    SELECT pe.user_id FROM point_events pe ${where} GROUP BY pe.user_id HAVING SUM(pe.points) > ${points}) t
  JOIN users u ON u.id = t.user_id WHERE u.public_profile ${TEST_FILTER})`;

// One player's standing, in one query: points all time and this season, and the places among public players (null
// while the player is not on the public board). Only the player's own points are summed up for the season; the
// count of those above reads the bookings of this month alone.
export async function standingOf(db, user) {
  const listed = Boolean(user.public_profile) && !(isProd && user.is_test);
  const { rows } = await db.query(
    `WITH s AS (SELECT ${seasonOf('now()')} AS id),
     season AS (SELECT id, ${seasonStart('id')} AS starts, ${seasonEnd('id')} AS ends FROM s),
     mine AS (
       SELECT COALESCE(SUM(points), 0)::int AS total,
              COALESCE(SUM(points) FILTER (WHERE created_at >= (SELECT starts FROM season)), 0)::int AS season
       FROM point_events WHERE user_id = $1)
     SELECT season.id, season.ends, mine.total, mine.season,
       ${listed ? aboveSql('mine.total') : 'NULL::int'} AS above_all,
       ${listed ? `CASE WHEN mine.season > 0 THEN ${aboveSql('mine.season', 'WHERE pe.created_at >= season.starts AND pe.created_at < season.ends')} END` : 'NULL::int'} AS above_season
     FROM season, mine`, [user.id]);
  const r = rows[0];
  return {
    points: r.total,
    rank: r.above_all == null ? null : r.above_all + 1,
    season: { id: r.id, endsAt: r.ends, points: r.season, rank: r.above_season == null ? null : r.above_season + 1 },
  };
}

export async function leaderboard(db, me, lang, { period = 'all', group = 'global', season = null } = {}) {
  const { version } = await getCore();
  const names = await getLocaleNames(lang);
  const current = await currentSeason(db);
  if (period === 'season' && !SEASON_RE.test(String(season || ''))) season = current.id;
  let ids = null;
  if (group === 'friends') {
    if (!me) throw new HttpError(401, 'not_signed_in');
    ids = [me.id, ...(await friendIdsOf(db, me.id))];
  }
  const q = rankingQuery({ period, season, ids });
  const [{ rows }, recent, seasons] = await Promise.all([
    db.query(`${q.sql} SELECT * FROM ranked WHERE pos <= 100 OR id = ${q.p(me?.id || null)} ORDER BY pos`, q.params),
    db.query(
      `SELECT c.champion_id, c.champion_name, c.position, c.resolved_at, c.build->>'name' AS build_name,
              u.game_name, u.tag_line, u.profile_icon_id
       FROM challenges c JOIN users u ON u.id = c.user_id
       WHERE c.status = 'completed' AND c.spin_type = 'gold' AND u.public_profile ${TEST_FILTER}
       ORDER BY c.resolved_at DESC LIMIT 8`),
    seasonList(db, current.id),
  ]);
  // The collection columns (all time) only for the players shown: counted over their own challenges, not everyone's.
  const counts = new Map();
  if (period !== 'season' && rows.length) {
    const c = await db.query(
      `SELECT user_id, COUNT(DISTINCT champion_id)::int AS champions,
         COUNT(DISTINCT champion_id) FILTER (WHERE spin_type = 'gold')::int AS gold_champions
       FROM challenges WHERE user_id = ANY($1::uuid[]) AND status = 'completed' GROUP BY user_id`, [rows.map((r) => r.id)]);
    for (const r of c.rows) counts.set(r.user_id, r);
  }
  for (const r of rows) {
    r.champions = period === 'season' ? null : counts.get(r.id)?.champions ?? 0;
    r.gold_champions = period === 'season' ? null : counts.get(r.id)?.gold_champions ?? 0;
  }
  const mine = rows.find((r) => me && r.id === me.id);
  return {
    period,
    group,
    season: period === 'season'
      ? { id: season, current: season === current.id, endsAt: season === current.id ? current.endsAt : null, list: seasons }
      : { id: current.id, current: true, endsAt: current.endsAt, list: seasons },
    total: rows[0]?.total ?? 0,
    entries: rows.filter((r) => r.pos <= 100).map((r) => entry(r, version, me?.id)),
    me: me ? (mine ? { ...entry(mine, version, me.id), listed: mine.pos <= 100 } : { private: group === 'global' && !me.public_profile, points: 0 }) : null,
    friendCount: ids ? ids.length - 1 : undefined,
    recentGold: recent.rows.map((r) => ({
      gameName: r.game_name, tagLine: r.tag_line, slug: slugFor(r),
      icon: r.profile_icon_id != null ? img.profileIcon(version, r.profile_icon_id) : null,
      champion: { id: r.champion_id, name: names.champions[r.champion_id] || r.champion_name, img: img.champion(version, r.champion_id) },
      position: r.position, buildName: r.build_name, at: r.resolved_at,
    })),
  };
}

// Top-3 finishes in finished seasons. A player's place is 1 + the public players with more points that month, so
// everyone on the same points shares it: five players level at the top all stand on the podium. It is compared
// against public players, so the badge does not depend on whether the player is public right now. Only the months
// the player has points in are read (each through the index on created_at).
async function podiumsFor(db, userId) {
  const { rows } = await db.query(
    `WITH mine AS (
       SELECT ${seasonOf('created_at')} AS season, SUM(points) AS pts FROM point_events
       WHERE user_id = $1 AND created_at < ${seasonStart(seasonOf('now()'))} GROUP BY 1),
     bounds AS (SELECT season, pts, ${seasonStart('season')} AS starts, ${seasonEnd('season')} AS ends FROM mine)
     SELECT b.season, b.ends AS at, 1 + (SELECT COUNT(*) FROM (
         SELECT pe.user_id FROM point_events pe JOIN users u ON u.id = pe.user_id
         WHERE pe.created_at >= b.starts AND pe.created_at < b.ends AND pe.user_id <> $1 AND u.public_profile ${TEST_FILTER}
         GROUP BY pe.user_id HAVING SUM(pe.points) > b.pts) o)::int AS rank
     FROM bounds b`, [userId]);
  return rows.filter((r) => r.rank <= 3).map((r) => ({ season: r.season, rank: r.rank, at: r.at }));
}

export async function achievementsFor(db, userId) {
  const core = await getCore();
  const { rows } = await db.query(
    `SELECT status, spin_type, position, champion_id, team, points, resolved_at FROM challenges
     WHERE user_id = $1 AND status IN ('completed', 'failed') ORDER BY resolved_at`, [userId]);
  return computeAchievements(rows, {
    classOf: (id) => core.championById.get(id)?.tags?.[0] || null,
    podiums: await podiumsFor(db, userId),
  });
}

async function completedByChampion(db, userId) {
  const { rows } = await db.query(
    `SELECT champion_id,
       COUNT(*) FILTER (WHERE spin_type = 'normal')::int AS normal_done,
       COUNT(*) FILTER (WHERE spin_type = 'gold')::int AS gold_done,
       MIN(resolved_at) AS first_done, COALESCE(SUM(points), 0)::int AS points
     FROM challenges WHERE user_id = $1 AND status = 'completed' GROUP BY champion_id`, [userId]);
  return new Map(rows.map((r) => [r.champion_id, r]));
}

// Every current champion (new releases appear automatically via Data Dragon).
export async function collection(db, userId, lang) {
  const core = await getCore();
  const names = await getLocaleNames(lang);
  const done = userId ? await completedByChampion(db, userId) : new Map();
  const champions = core.champions.map((c) => {
    const d = done.get(c.id);
    return {
      id: c.id,
      name: names.champions[c.id] || c.name,
      img: img.champion(core.version, c.id),
      state: d ? (d.gold_done > 0 ? 'gold' : 'normal') : 'none',
      goldDone: d?.gold_done || 0, // (how often a Gold Spin was won with this champion; shown in its gold badge from 2 on)
    };
  }).sort((a, b) => a.name.localeCompare(b.name, lang));
  const total = champions.length;
  const completed = champions.filter((c) => c.state !== 'none').length;
  const gold = champions.filter((c) => c.state === 'gold').length;
  return {
    version: core.version,
    champions,
    stats: {
      total, completed, gold,
      completedPct: total ? Math.round((completed / total) * 1000) / 10 : 0,
      goldPct: total ? Math.round((gold / total) * 1000) / 10 : 0,
    },
  };
}

export async function championDetail(db, userId, championId, lang) {
  const core = await getCore();
  const champ = core.championById.get(championId);
  if (!champ) throw new HttpError(404, 'unknown_champion');
  const names = await getLocaleNames(lang);
  const d = (await completedByChampion(db, userId)).get(championId);
  // the champion's Fun Builds: how many there are and how many of them are won (a won one does not come again)
  const gd = await gameData(db);
  const won = (await goldDoneOf(db, [userId])).get(userId).get(championId);
  const goldBuilds = goldBuildsOf(champ, getPools(core, gd.pools, gd.key), gd.funbuilds, won);
  const { rows } = await db.query(
    `SELECT spin_type, position, status, points, resolved_at, build->>'name' AS build_name
     FROM challenges WHERE user_id = $1 AND champion_id = $2 AND status IN ('completed', 'failed')
     ORDER BY resolved_at DESC LIMIT 10`, [userId, championId]);
  return {
    id: champ.id,
    name: names.champions[champ.id] || champ.name,
    img: img.champion(core.version, champ.id),
    state: d ? (d.gold_done > 0 ? 'gold' : 'normal') : 'none',
    wins: d ? d.normal_done + d.gold_done : 0,
    normalDone: d?.normal_done || 0,
    goldDone: d?.gold_done || 0,
    goldBuilds,
    points: d?.points || 0,
    firstDone: d?.first_done || null,
    history: rows.map((r) => ({ spinType: r.spin_type, position: r.position, status: r.status, points: r.points, at: r.resolved_at, buildName: r.build_name })),
  };
}

export async function publicProfile(db, slug, viewer, lang) {
  const user = await findBySlug(db, slug);
  const isOwner = Boolean(user && viewer && user.id === viewer.id);
  // Accepted friends may open each other's profile even when it is not public; that is what both agreed to.
  const friendship = user && viewer && !isOwner ? await relation(db, viewer, user) : null;
  const visible = user && (user.public_profile || isOwner || friendship === 'friends');
  if (!visible || (isProd && user.is_test && !isOwner)) throw new HttpError(404, 'profile_not_found');
  const core = await getCore();
  const names = await getLocaleNames(lang);
  // (the parts of the page do not depend on each other: asked for side by side, they share the waiting)
  const [stats, standing, achievements, done, fun, h] = await Promise.all([
    userStats(db, user.id),
    standingOf(db, user),
    achievementsFor(db, user.id),
    completedByChampion(db, user.id),
    db.query(
      `SELECT champion_id, champion_name, position, resolved_at, build->>'name' AS build_name
       FROM challenges WHERE user_id = $1 AND status = 'completed' AND spin_type = 'gold'
       ORDER BY resolved_at DESC LIMIT 12`, [user.id]),
    user.public_history || isOwner ? db.query(
      `SELECT champion_id, champion_name, position, spin_type, status, points, resolved_at
       FROM challenges WHERE user_id = $1 AND status IN ('completed', 'failed', 'expired')
       ORDER BY resolved_at DESC LIMIT 20`, [user.id]) : null,
  ]);
  const champions = [...done.entries()].map(([id, d]) => ({
    id, name: names.champions[id] || core.championById.get(id)?.name || id,
    img: img.champion(core.version, id), state: d.gold_done > 0 ? 'gold' : 'normal',
  })).sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name, lang) : a.state === 'gold' ? -1 : 1));
  const history = h ? h.rows.map((r) => ({
    champion: { id: r.champion_id, name: names.champions[r.champion_id] || r.champion_name, img: img.champion(core.version, r.champion_id) },
    position: r.position, spinType: r.spin_type, status: r.status, points: r.points, at: r.resolved_at,
  })) : null;
  return {
    gameName: user.game_name, tagLine: user.tag_line, slug: slugFor(user),
    icon: user.profile_icon_id != null ? img.profileIcon(core.version, user.profile_icon_id) : null,
    isOwner, isPublic: user.public_profile, isTest: user.is_test, rank: standing.rank, stats,
    season: standing.season,
    achievements, friendship,
    collection: { total: core.champions.length, completed: stats.champions, gold: stats.goldChampions, champions },
    funBuilds: fun.rows.map((r) => ({
      champion: { id: r.champion_id, name: names.champions[r.champion_id] || r.champion_name, img: img.champion(core.version, r.champion_id) },
      position: r.position, buildName: r.build_name, at: r.resolved_at,
    })),
    history,
  };
}

export async function updateSettings(db, user, body) {
  const fields = [];
  const values = [user.id];
  if (typeof body.publicProfile === 'boolean') { values.push(body.publicProfile); fields.push(`public_profile = $${values.length}`); }
  if (typeof body.publicHistory === 'boolean') { values.push(body.publicHistory); fields.push(`public_history = $${values.length}`); }
  if (!fields.length) throw new HttpError(400, 'nothing_to_update');
  const { rows } = await db.query(`UPDATE users SET ${fields.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, values);
  return rows[0];
}

// GDPR: export everything stored about the player. Only secrets are left out: the hashes of the session and room
// keys and of the stream link (they are no data about the player, and they could only be misused).
export async function exportData(db, user) {
  const q = async (sql) => (await db.query(sql, [user.id])).rows;
  const [account] = await q(
    `SELECT id, puuid, game_name, tag_line, riot_id_at, platform, region, profile_icon_id, public_profile, public_history,
       gold_spins_drawn, next_scored_spin_at, last_sync_at, is_test, created_at, updated_at FROM users WHERE id = $1`);
  const challenges = await q('SELECT * FROM challenges WHERE user_id = $1 ORDER BY created_at');
  const points = await q('SELECT * FROM point_events WHERE user_id = $1 ORDER BY created_at');
  // the games looked at for the challenges, with what came of each (also those that did not count)
  const checkedMatches = await q('SELECT match_id, outcome, checked_at FROM seen_matches WHERE user_id = $1 ORDER BY checked_at');
  const friends = await q(
    `SELECT u.game_name, u.tag_line, f.created_at FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END
     WHERE f.user_a = $1 OR f.user_b = $1 ORDER BY f.created_at`);
  const friendRequests = await q(
    `SELECT CASE WHEN r.from_user = $1 THEN 'sent' ELSE 'received' END AS direction, u.game_name, u.tag_line, r.created_at
     FROM friend_requests r JOIN users u ON u.id = CASE WHEN r.from_user = $1 THEN r.to_user ELSE r.from_user END
     WHERE r.from_user = $1 OR r.to_user = $1 ORDER BY r.created_at`);
  // where the player is signed in (each session: since when, until when)
  const sessions = await q('SELECT created_at, expires_at FROM sessions WHERE user_id = $1 ORDER BY created_at');
  // the team rooms the player sits in, with the name shown there
  const roomSeats = await q(
    `SELECT m.room_id AS room, m.display_name, m.seat, (r.host_member_id = m.id) AS host, m.joined_at, m.last_seen_at,
       r.size AS room_size, r.created_at AS room_created_at, r.expires_at AS room_expires_at
     FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = $1 ORDER BY m.joined_at`);
  const [streamLink = null] = await q(
    `SELECT created_at, session_started_at, last_seen_at, last_refresh_at, tier, division, lp, base_score, drift_since,
       session_base_score FROM stream_links WHERE user_id = $1`);
  const streamGames = await q('SELECT match_id, queue_id, champion_id, win, ended_at, lp_delta, counted FROM stream_games WHERE user_id = $1 ORDER BY ended_at');
  return {
    exportedAt: new Date().toISOString(),
    account: account || null,
    challenges, points, checkedMatches, friends, friendRequests, sessions, roomSeats, streamLink, streamGames,
  };
}

export async function deleteAccount(db, user) {
  // Team rooms the player sits in carry the Riot ID as the seat's name, also in the room's last roll: the player
  // leaves them first (the host's seat passes on; an empty room goes).
  const seats = (await db.query('SELECT id, room_id FROM room_members WHERE user_id = $1', [user.id])).rows;
  for (const seat of seats) {
    const room = (await db.query('SELECT host_member_id, last_spin FROM rooms WHERE id = $1', [seat.room_id])).rows[0];
    await db.query('DELETE FROM room_members WHERE id = $1', [seat.id]);
    if (!room) continue;
    const rest = (await db.query('SELECT id FROM room_members WHERE room_id = $1 ORDER BY seat', [seat.room_id])).rows;
    if (!rest.length) { await db.query('DELETE FROM rooms WHERE id = $1', [seat.room_id]); continue; }
    const spin = room.last_spin;
    if (spin?.slots?.some((s) => s.memberId === seat.id)) {
      spin.slots = spin.slots.map((s) => (s.memberId === seat.id ? { ...s, memberId: null, memberName: null } : s));
    }
    await db.query('UPDATE rooms SET host_member_id = $2, last_spin = $3::jsonb, updated_at = now() WHERE id = $1',
      [seat.room_id, room.host_member_id === seat.id ? rest[0].id : room.host_member_id, spin ? JSON.stringify(spin) : null]);
  }
  await db.query('DELETE FROM users WHERE id = $1', [user.id]);
}
