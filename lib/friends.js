// Friends: a player sends a request (by Riot ID or from a profile), the other accepts or declines.
// Only accepted friends see each other in the friends ranking.
import { isProd } from './config.js';
import { getCore, img } from './ddragon.js';
import { HttpError, rateLimit, str } from './http.js';
import { findByRiotId, findBySlug, slugFor } from './users.js';

const pair = (x, y) => (x < y ? [x, y] : [y, x]);

export async function friendIdsOf(db, userId) {
  const { rows } = await db.query(
    `SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS id FROM friendships WHERE user_a = $1 OR user_b = $1`, [userId]);
  return rows.map((r) => r.id);
}

// none | outgoing | incoming | friends (from the viewer's side)
export async function relation(db, me, other) {
  if (!me || !other || me.id === other.id) return null;
  const [a, b] = pair(me.id, other.id);
  if ((await db.query('SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2', [a, b])).rowCount) return 'friends';
  const { rows } = await db.query(
    'SELECT from_user FROM friend_requests WHERE (from_user = $1 AND to_user = $2) OR (from_user = $2 AND to_user = $1)', [me.id, other.id]);
  if (rows.some((r) => r.from_user === me.id)) return 'outgoing';
  if (rows.length) return 'incoming';
  return 'none';
}

async function makeFriends(db, x, y) {
  const [a, b] = pair(x, y);
  await db.tx(async (t) => {
    await t.query('INSERT INTO friendships (user_a, user_b) VALUES ($1, $2) ON CONFLICT DO NOTHING', [a, b]);
    await t.query('DELETE FROM friend_requests WHERE (from_user = $1 AND to_user = $2) OR (from_user = $2 AND to_user = $1)', [x, y]);
  });
}

async function target(db, { riotId, slug }) {
  let other;
  if (slug) other = await findBySlug(db, slug);
  else {
    const v = str(riotId, { max: 40, min: 3, field: 'riotId' });
    const m = v.match(/^(.{2,22})#([A-Za-z0-9]{2,5})$/);
    if (!m) throw new HttpError(400, 'invalid_riot_id', 'Use the format Name#TAG');
    other = await findByRiotId(db, m[1].trim(), m[2]);
  }
  if (!other || (isProd && other.is_test)) throw new HttpError(404, 'player_not_found');
  return other;
}

export async function sendRequest(db, me, body) {
  rateLimit(`friendreq:${me.id}`, 20, 60 * 60_000);
  const other = await target(db, body);
  if (other.id === me.id) throw new HttpError(400, 'cannot_add_self');
  const rel = await relation(db, me, other);
  if (rel === 'friends') return { status: 'friends' };
  // They already asked us: asking back accepts.
  if (rel === 'incoming') { await makeFriends(db, me.id, other.id); return { status: 'friends' }; }
  const open = (await db.query('SELECT COUNT(*)::int AS n FROM friend_requests WHERE from_user = $1', [me.id])).rows[0].n;
  if (open >= 50) throw new HttpError(429, 'too_many_requests');
  await db.query('INSERT INTO friend_requests (from_user, to_user) VALUES ($1, $2) ON CONFLICT DO NOTHING', [me.id, other.id]);
  return { status: 'outgoing' };
}

export async function respondRequest(db, me, slug, accept) {
  const other = await findBySlug(db, slug);
  if (!other) throw new HttpError(404, 'player_not_found');
  if (accept) {
    const exists = await db.query('SELECT 1 FROM friend_requests WHERE from_user = $1 AND to_user = $2', [other.id, me.id]);
    if (!exists.rowCount) throw new HttpError(404, 'no_request');
    await makeFriends(db, me.id, other.id);
    return { status: 'friends' };
  }
  await db.query('DELETE FROM friend_requests WHERE from_user = $1 AND to_user = $2', [other.id, me.id]);
  return { status: 'none' };
}

export async function cancelRequest(db, me, slug) {
  const other = await findBySlug(db, slug);
  if (other) await db.query('DELETE FROM friend_requests WHERE from_user = $1 AND to_user = $2', [me.id, other.id]);
  return { status: 'none' };
}

export async function removeFriend(db, me, slug) {
  const other = await findBySlug(db, slug);
  if (other) {
    const [a, b] = pair(me.id, other.id);
    await db.query('DELETE FROM friendships WHERE user_a = $1 AND user_b = $2', [a, b]);
  }
  return { status: 'none' };
}

export async function incomingCount(db, userId) {
  return (await db.query('SELECT COUNT(*)::int AS n FROM friend_requests WHERE to_user = $1', [userId])).rows[0].n;
}

export async function friendsOverview(db, me) {
  const { version } = await getCore();
  const person = (r) => ({
    gameName: r.game_name, tagLine: r.tag_line, slug: slugFor(r),
    icon: r.profile_icon_id != null ? img.profileIcon(version, r.profile_icon_id) : null,
    points: r.points ?? undefined, at: r.at,
  });
  const testFilter = isProd ? 'AND NOT u.is_test' : '';
  const friends = await db.query(
    `SELECT u.game_name, u.tag_line, u.profile_icon_id, f.created_at AS at,
       (SELECT COALESCE(SUM(points), 0)::int FROM point_events WHERE user_id = u.id) AS points
     FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END
     WHERE (f.user_a = $1 OR f.user_b = $1) ${testFilter} ORDER BY lower(u.game_name)`, [me.id]);
  const incoming = await db.query(
    `SELECT u.game_name, u.tag_line, u.profile_icon_id, r.created_at AS at FROM friend_requests r JOIN users u ON u.id = r.from_user
     WHERE r.to_user = $1 ${testFilter} ORDER BY r.created_at DESC`, [me.id]);
  const outgoing = await db.query(
    `SELECT u.game_name, u.tag_line, u.profile_icon_id, r.created_at AS at FROM friend_requests r JOIN users u ON u.id = r.to_user
     WHERE r.from_user = $1 ${testFilter} ORDER BY r.created_at DESC`, [me.id]);
  return { friends: friends.rows.map(person), incoming: incoming.rows.map(person), outgoing: outgoing.rows.map(person) };
}
