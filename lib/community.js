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
       (SELECT COUNT(*)::int FROM challenges WHERE user_id = $1 AND status = 'completed' AND spin_type = 'role') AS role_wins,
       (SELECT COUNT(DISTINCT champion_id)::int FROM challenges WHERE user_id = $1 AND status = 'completed') AS champions,
       (SELECT COUNT(DISTINCT champion_id)::int FROM challenges WHERE user_id = $1 AND status = 'completed' AND spin_type = 'gold') AS gold_champions`,
    [userId]);
  const r = rows[0];
  return { points: r.points, normalWins: r.normal_wins, goldWins: r.gold_wins, roleWins: r.role_wins, champions: r.champions, goldChampions: r.gold_champions };
}

// Seasons are calendar months in German time.
const TZ = 'Europe/Berlin';
const seasonOf = (col) => `to_char(${col} AT TIME ZONE '${TZ}', 'YYYY-MM')`;
const SEASON_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function currentSeason(db) {
  const { rows } = await db.query(
    `SELECT ${seasonOf('now()')} AS id, (date_trunc('month', now() AT TIME ZONE '${TZ}') + interval '1 month') AT TIME ZONE '${TZ}' AS ends_at`);
  return { id: rows[0].id, endsAt: rows[0].ends_at };
}

async function seasonList(db, current) {
  const { rows } = await db.query(`SELECT DISTINCT ${seasonOf('created_at')} AS id FROM point_events ORDER BY id DESC LIMIT 12`);
  return [...new Set([current, ...rows.map((r) => r.id)])].sort().reverse().slice(0, 12);
}

// Ranking over one scope: public players (global) or a list of user ids (friends), all time or one season.
function rankingQuery({ period, season, ids }) {
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  const scope = ids ? `u.id = ANY(${p(ids)}::uuid[]) ${TEST_FILTER}` : `u.public_profile ${TEST_FILTER}`;
  let sql;
  if (period === 'season') {
    const s = p(season);
    sql = `
  WITH pts AS (SELECT user_id, SUM(points)::int AS points FROM point_events WHERE ${seasonOf('created_at')} = ${s} GROUP BY user_id),
  cs AS (
    -- (a season's wins are its point entries, dated like them by the time of the game)
    SELECT user_id, COUNT(*) FILTER (WHERE reason = 'normal_win')::int AS normal_wins, COUNT(*) FILTER (WHERE reason = 'gold_win')::int AS gold_wins
    FROM point_events WHERE ${seasonOf('created_at')} = ${s} GROUP BY user_id),
  ranked AS (
    SELECT u.id, u.game_name, u.tag_line, u.profile_icon_id, u.is_test,
      COALESCE(p.points, 0) AS points, COALESCE(c.normal_wins, 0) AS normal_wins, COALESCE(c.gold_wins, 0) AS gold_wins,
      NULL::int AS champions, NULL::int AS gold_champions,
      ROW_NUMBER() OVER (ORDER BY COALESCE(p.points, 0) DESC, COALESCE(c.gold_wins, 0) DESC, u.created_at ASC)::int AS rank,
      COUNT(*) OVER ()::int AS total
    FROM users u ${ids ? 'LEFT' : ''} JOIN pts p ON p.user_id = u.id LEFT JOIN cs c ON c.user_id = u.id
    WHERE ${scope})`;
  } else {
    sql = `
  WITH pts AS (SELECT user_id, SUM(points)::int AS points FROM point_events GROUP BY user_id),
  cs AS (
    SELECT user_id,
      COUNT(*) FILTER (WHERE spin_type = 'normal')::int AS normal_wins,
      COUNT(*) FILTER (WHERE spin_type = 'gold')::int AS gold_wins,
      COUNT(DISTINCT champion_id)::int AS champions,
      COUNT(DISTINCT champion_id) FILTER (WHERE spin_type = 'gold')::int AS gold_champions
    FROM challenges WHERE status = 'completed' GROUP BY user_id),
  ranked AS (
    SELECT u.id, u.game_name, u.tag_line, u.profile_icon_id, u.is_test,
      COALESCE(p.points, 0) AS points, COALESCE(c.normal_wins, 0) AS normal_wins, COALESCE(c.gold_wins, 0) AS gold_wins,
      COALESCE(c.champions, 0) AS champions, COALESCE(c.gold_champions, 0) AS gold_champions,
      ROW_NUMBER() OVER (ORDER BY COALESCE(p.points, 0) DESC, COALESCE(c.gold_wins, 0) DESC,
                                  COALESCE(c.champions, 0) DESC, u.created_at ASC)::int AS rank,
      COUNT(*) OVER ()::int AS total
    FROM users u LEFT JOIN pts p ON p.user_id = u.id LEFT JOIN cs c ON c.user_id = u.id
    WHERE ${scope})`;
  }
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

export async function rankOf(db, userId) {
  const q = rankingQuery({ period: 'all' });
  const { rows } = await db.query(`${q.sql} SELECT rank FROM ranked WHERE id = ${q.p(userId)}`, q.params);
  return rows[0]?.rank ?? null;
}

// Season points of one player, and their rank among public players (null when not on the public board).
export async function seasonStanding(db, user, season) {
  const pts = await db.query(
    `SELECT COALESCE(SUM(points), 0)::int AS points FROM point_events WHERE user_id = $1 AND ${seasonOf('created_at')} = $2`, [user.id, season]);
  let rank = null;
  if (user.public_profile && pts.rows[0].points > 0) {
    const q = rankingQuery({ period: 'season', season });
    rank = (await db.query(`${q.sql} SELECT rank FROM ranked WHERE id = ${q.p(user.id)}`, q.params)).rows[0]?.rank ?? null;
  }
  return { points: pts.rows[0].points, rank };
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
  const { rows } = await db.query(`${q.sql} SELECT * FROM ranked WHERE rank <= 100 OR id = ${q.p(me?.id || null)} ORDER BY rank`, q.params);
  const recent = await db.query(
    `SELECT c.champion_id, c.champion_name, c.position, c.resolved_at, c.build->>'name' AS build_name,
            u.game_name, u.tag_line, u.profile_icon_id
     FROM challenges c JOIN users u ON u.id = c.user_id
     WHERE c.status = 'completed' AND c.spin_type = 'gold' AND u.public_profile ${TEST_FILTER}
     ORDER BY c.resolved_at DESC LIMIT 8`);
  const entries = rows.map((r) => entry(r, version, me?.id));
  const mine = entries.find((e) => e.isMe);
  return {
    period,
    group,
    season: period === 'season'
      ? { id: season, current: season === current.id, endsAt: season === current.id ? current.endsAt : null, list: await seasonList(db, current.id) }
      : { id: current.id, current: true, endsAt: current.endsAt, list: await seasonList(db, current.id) },
    total: rows[0]?.total ?? 0,
    entries: entries.filter((e) => e.rank <= 100),
    me: me ? (mine || { private: group === 'global' && !me.public_profile, points: 0 }) : null,
    friendCount: ids ? ids.length - 1 : undefined,
    recentGold: recent.rows.map((r) => ({
      gameName: r.game_name, tagLine: r.tag_line, slug: slugFor(r),
      icon: r.profile_icon_id != null ? img.profileIcon(version, r.profile_icon_id) : null,
      champion: { id: r.champion_id, name: names.champions[r.champion_id] || r.champion_name, img: img.champion(version, r.champion_id) },
      position: r.position, buildName: r.build_name, at: r.resolved_at,
    })),
  };
}

// Top-3 finishes in finished seasons. A player's own ranking is compared against public players, so the badge
// does not depend on whether the player is public right now.
async function podiumsFor(db, userId) {
  const { rows } = await db.query(
    `WITH mine AS (
       SELECT ${seasonOf('created_at')} AS season, SUM(points) AS pts FROM point_events WHERE user_id = $1 GROUP BY 1),
     others AS (
       SELECT ${seasonOf('pe.created_at')} AS season, pe.user_id, SUM(pe.points) AS pts
       FROM point_events pe JOIN users u ON u.id = pe.user_id
       WHERE pe.user_id <> $1 AND u.public_profile ${TEST_FILTER} GROUP BY 1, 2)
     SELECT m.season, 1 + COUNT(o.user_id) FILTER (WHERE o.pts > m.pts) AS rank,
       (to_date(m.season || '-01', 'YYYY-MM-DD') + interval '1 month')::timestamp AT TIME ZONE '${TZ}' AS at
     FROM mine m LEFT JOIN others o ON o.season = m.season
     WHERE m.season < ${seasonOf('now()')}
     GROUP BY m.season`, [userId]);
  return rows.filter((r) => Number(r.rank) <= 3).map((r) => ({ season: r.season, rank: Number(r.rank), at: r.at }));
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
     FROM challenges WHERE user_id = $1 AND status = 'completed' AND champion_id IS NOT NULL GROUP BY champion_id`, [userId]);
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
  const stats = await userStats(db, user.id);
  const rank = user.public_profile ? await rankOf(db, user.id) : null;
  const season = await currentSeason(db);
  const standing = await seasonStanding(db, user, season.id);
  const achievements = await achievementsFor(db, user.id);
  const done = await completedByChampion(db, user.id);
  const champions = [...done.entries()].map(([id, d]) => ({
    id, name: names.champions[id] || core.championById.get(id)?.name || id,
    img: img.champion(core.version, id), state: d.gold_done > 0 ? 'gold' : 'normal',
  })).sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name, lang) : a.state === 'gold' ? -1 : 1));
  const fun = await db.query(
    `SELECT champion_id, champion_name, position, resolved_at, build->>'name' AS build_name
     FROM challenges WHERE user_id = $1 AND status = 'completed' AND spin_type = 'gold'
     ORDER BY resolved_at DESC LIMIT 12`, [user.id]);
  let history = null;
  if (user.public_history || isOwner) {
    const h = await db.query(
      `SELECT champion_id, champion_name, position, spin_type, status, points, resolved_at
       FROM challenges WHERE user_id = $1 AND status IN ('completed', 'failed', 'expired')
       ORDER BY resolved_at DESC LIMIT 20`, [user.id]);
    history = h.rows.map((r) => ({
      // (a "Role only" challenge has no champion)
      champion: r.champion_id ? { id: r.champion_id, name: names.champions[r.champion_id] || r.champion_name, img: img.champion(core.version, r.champion_id) } : null,
      position: r.position, spinType: r.spin_type, status: r.status, points: r.points, at: r.resolved_at,
    }));
  }
  return {
    gameName: user.game_name, tagLine: user.tag_line, slug: slugFor(user),
    icon: user.profile_icon_id != null ? img.profileIcon(core.version, user.profile_icon_id) : null,
    isOwner, isPublic: user.public_profile, isTest: user.is_test, rank, stats,
    season: { id: season.id, endsAt: season.endsAt, points: standing.points, rank: standing.rank },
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

// GDPR: export everything stored about the player.
export async function exportData(db, user) {
  const challenges = (await db.query('SELECT * FROM challenges WHERE user_id = $1 ORDER BY created_at', [user.id])).rows;
  const points = (await db.query('SELECT * FROM point_events WHERE user_id = $1 ORDER BY created_at', [user.id])).rows;
  const friends = (await db.query(
    `SELECT u.game_name, u.tag_line, f.created_at FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END
     WHERE f.user_a = $1 OR f.user_b = $1`, [user.id])).rows;
  const friendRequests = (await db.query(
    `SELECT CASE WHEN r.from_user = $1 THEN 'sent' ELSE 'received' END AS direction, u.game_name, u.tag_line, r.created_at
     FROM friend_requests r JOIN users u ON u.id = CASE WHEN r.from_user = $1 THEN r.to_user ELSE r.from_user END
     WHERE r.from_user = $1 OR r.to_user = $1`, [user.id])).rows;
  const streamLink = (await db.query(
    'SELECT created_at, session_started_at, last_seen_at, tier, division, lp FROM stream_links WHERE user_id = $1', [user.id])).rows[0] || null;
  const streamGames = (await db.query('SELECT match_id, queue_id, champion_id, win, ended_at, lp_delta FROM stream_games WHERE user_id = $1 ORDER BY ended_at', [user.id])).rows;
  const { id, puuid, game_name, tag_line, platform, region, public_profile, public_history, gold_spins_drawn, created_at } = user;
  return {
    exportedAt: new Date().toISOString(),
    account: { id, puuid, game_name, tag_line, platform, region, public_profile, public_history, gold_spins_drawn, created_at },
    challenges, points, friends, friendRequests, streamLink, streamGames,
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
