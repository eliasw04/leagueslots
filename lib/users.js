// Player lookup helpers shared by profiles and friends, and keeping players' Riot IDs up to date.
import { config } from './config.js';
import { riot } from './riot.js';

export const slugFor = (u) => `${encodeURIComponent(u.game_name)}-${encodeURIComponent(u.tag_line)}`;

export function parseSlug(slug) {
  let s;
  try { s = decodeURIComponent(String(slug || '')); } catch { return null; }
  const i = s.lastIndexOf('-');
  if (i <= 0 || i === s.length - 1) return null;
  return { gameName: s.slice(0, i), tagLine: s.slice(i + 1) };
}

export async function findByRiotId(db, gameName, tagLine) {
  // (no Riot ID has control characters in it, and the database would refuse a NUL)
  if (typeof gameName !== 'string' || typeof tagLine !== 'string' || /[\u0000-\u001f\u007f]/.test(gameName + tagLine)) return null;
  // (should two players carry the same name, the one Riot confirmed it for most recently holds it: the other has
  // renamed since, see refreshRiotId)
  const { rows } = await db.query(
    `SELECT * FROM users WHERE lower(game_name) = lower($1) AND lower(tag_line) = lower($2)
     ORDER BY riot_id_at DESC NULLS LAST, updated_at DESC LIMIT 1`,
    [gameName, tagLine]);
  return rows[0] || null;
}

export async function findBySlug(db, slug) {
  const parsed = parseSlug(slug);
  return parsed ? findByRiotId(db, parsed.gameName, parsed.tagLine) : null;
}

// A player's Riot ID as Riot has it now, asked for by the PUUID (which never changes), at most once a day unless
// forced. Riot not answering changes nothing: it is asked again next time.
const RIOT_ID_TTL_MS = 24 * 3600_000;
export async function refreshRiotId(db, user, { force = false, depth = 0 } = {}) {
  if (!config.riotApiEnabled || !user?.region || String(user.puuid).startsWith('TEST-')) return user;
  if (!force && user.riot_id_at && Date.now() - new Date(user.riot_id_at).getTime() < RIOT_ID_TTL_MS) return user;
  let acc;
  try { acc = await riot.accountByPuuid(user.puuid, user.region); } catch { return user; }
  // (no answer about this account: its name stays as it is, unconfirmed; a newer holder of it comes first)
  if (!acc?.gameName || !acc?.tagLine) return user;
  const renamed = acc.gameName !== user.game_name || acc.tagLine !== user.tag_line;
  const { rows } = await db.query(
    `UPDATE users SET game_name = $2, tag_line = $3, riot_id_at = now()${renamed ? ', updated_at = now()' : ''}
     WHERE id = $1 RETURNING *`, [user.id, acc.gameName, acc.tagLine]);
  const fresh = rows[0] || user;
  if (renamed) await releaseRiotId(db, fresh, { depth });
  return fresh;
}

// This player holds their Riot ID now: anybody else still stored under it has renamed since (a Riot ID belongs to
// one account at a time) and is asked for their current one. Should Riot not answer, lookups by Riot ID still find
// the player who holds it now (see findByRiotId).
export async function releaseRiotId(db, user, { depth = 0 } = {}) {
  if (depth > 2) return; // (a chain of renames is followed a little way, never in a circle)
  const { rows } = await db.query(
    `SELECT * FROM users WHERE lower(game_name) = lower($1) AND lower(tag_line) = lower($2) AND id <> $3`,
    [user.game_name, user.tag_line, user.id]);
  for (const other of rows) await refreshRiotId(db, other, { force: true, depth: depth + 1 });
}
