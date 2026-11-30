// Collection, leaderboard, public profiles and privacy.
import { isProd } from './config.js';
import { getCore, getLocaleNames, img } from './ddragon.js';
import { HttpError } from './http.js';

// Test accounts (development links) never appear in production listings.
const TEST_FILTER = isProd ? 'AND NOT u.is_test' : '';

export const slugFor = (u) => `${encodeURIComponent(u.game_name)}-${encodeURIComponent(u.tag_line)}`;

export function parseSlug(slug) {
  let s;
  try { s = decodeURIComponent(String(slug || '')); } catch { return null; }
  const i = s.lastIndexOf('-');
  if (i <= 0 || i === s.length - 1) return null;
  return { gameName: s.slice(0, i), tagLine: s.slice(i + 1) };
}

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

const RANKED_SQL = `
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
                                  COALESCE(c.champions, 0) DESC, u.created_at ASC)::int AS rank
    FROM users u LEFT JOIN pts p ON p.user_id = u.id LEFT JOIN cs c ON c.user_id = u.id
    WHERE u.public_profile ${TEST_FILTER})`;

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
  const { rows } = await db.query(`${RANKED_SQL} SELECT rank FROM ranked WHERE id = $1`, [userId]);
  return rows[0]?.rank ?? null;
}

export async function leaderboard(db, me, lang) {
  const { version } = await getCore();
  const names = await getLocaleNames(lang);
  const { rows } = await db.query(`${RANKED_SQL} SELECT * FROM ranked WHERE rank <= 100 OR id = $1 ORDER BY rank`, [me?.id || null]);
  const total = (await db.query(`SELECT COUNT(*)::int AS n FROM users u WHERE u.public_profile ${TEST_FILTER}`)).rows[0].n;
  const recent = await db.query(
    `SELECT c.champion_id, c.champion_name, c.position, c.resolved_at, c.build->>'name' AS build_name,
            u.game_name, u.tag_line, u.profile_icon_id
     FROM challenges c JOIN users u ON u.id = c.user_id
     WHERE c.status = 'completed' AND c.spin_type = 'gold' AND u.public_profile ${TEST_FILTER}
     ORDER BY c.resolved_at DESC LIMIT 8`);
  const entries = rows.map((r) => entry(r, version, me?.id));
  return {
    total,
    entries: entries.filter((e) => e.rank <= 100),
    me: me ? (entries.find((e) => e.isMe) || { private: !me.public_profile }) : null,
    recentGold: recent.rows.map((r) => ({
      gameName: r.game_name, tagLine: r.tag_line, slug: slugFor(r),
      icon: r.profile_icon_id != null ? img.profileIcon(version, r.profile_icon_id) : null,
      champion: { id: r.champion_id, name: names.champions[r.champion_id] || r.champion_name, img: img.champion(version, r.champion_id) },
      position: r.position, buildName: r.build_name, at: r.resolved_at,
    })),
  };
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
    points: d?.points || 0,
    firstDone: d?.first_done || null,
    history: rows.map((r) => ({ spinType: r.spin_type, position: r.position, status: r.status, points: r.points, at: r.resolved_at, buildName: r.build_name })),
  };
}

export async function findBySlug(db, slug) {
  const parsed = parseSlug(slug);
  if (!parsed) return null;
  const { rows } = await db.query(
    `SELECT * FROM users WHERE lower(game_name) = lower($1) AND lower(tag_line) = lower($2) LIMIT 1`,
    [parsed.gameName, parsed.tagLine]);
  return rows[0] || null;
}

export async function publicProfile(db, slug, viewer, lang) {
  const user = await findBySlug(db, slug);
  const isOwner = Boolean(user && viewer && user.id === viewer.id);
  if (!user || (!user.public_profile && !isOwner) || (isProd && user.is_test && !isOwner)) throw new HttpError(404, 'profile_not_found');
  const core = await getCore();
  const names = await getLocaleNames(lang);
  const stats = await userStats(db, user.id);
  const rank = user.public_profile ? await rankOf(db, user.id) : null;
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
      champion: { id: r.champion_id, name: names.champions[r.champion_id] || r.champion_name, img: img.champion(core.version, r.champion_id) },
      position: r.position, spinType: r.spin_type, status: r.status, points: r.points, at: r.resolved_at,
    }));
  }
  return {
    gameName: user.game_name, tagLine: user.tag_line, slug: slugFor(user),
    icon: user.profile_icon_id != null ? img.profileIcon(core.version, user.profile_icon_id) : null,
    isOwner, isPublic: user.public_profile, isTest: user.is_test, rank, stats,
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
  const { id, puuid, game_name, tag_line, platform, region, public_profile, public_history, gold_spins_drawn, created_at } = user;
  return { exportedAt: new Date().toISOString(), account: { id, puuid, game_name, tag_line, platform, region, public_profile, public_history, gold_spins_drawn, created_at }, challenges, points };
}

export async function deleteAccount(db, user) {
  await db.query('DELETE FROM users WHERE id = $1', [user.id]);
}
