// Player lookup helpers shared by profiles and friends.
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
  const { rows } = await db.query(
    `SELECT * FROM users WHERE lower(game_name) = lower($1) AND lower(tag_line) = lower($2) LIMIT 1`,
    [gameName, tagLine]);
  return rows[0] || null;
}

export async function findBySlug(db, slug) {
  const parsed = parseSlug(slug);
  return parsed ? findByRiotId(db, parsed.gameName, parsed.tagLine) : null;
}
