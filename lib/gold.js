// Gold Spins and the collection: a Fun Build a player has already won with does not come again for that champion.
// With no other Fun Build left for a champion, it no longer comes as a Gold Spin at all for that player. How often
// Gold comes (RULES.goldChance) is not touched: a Gold Spin is still rolled as before, only the champion and the
// build behind it are taken from what the player has not won yet. All of this is decided on the server.
import { POSITIONS } from './config.js';
import { rawBuildsFor, buildId } from './gamedata.js';

// The Gold challenges players have completed: Map(userId → Map(championId → Set(buildId))).
export async function goldDoneOf(db, userIds) {
  const out = new Map(userIds.map((id) => [id, new Map()]));
  if (!userIds.length) return out;
  const { rows } = await db.query(
    `SELECT user_id, champion_id, build->>'name' AS name, COALESCE((build->>'generated')::boolean, false) AS generated
     FROM challenges WHERE user_id = ANY($1::uuid[]) AND status = 'completed' AND spin_type = 'gold' AND build IS NOT NULL`, [userIds]);
  for (const r of rows) {
    const mine = out.get(r.user_id);
    if (!mine.has(r.champion_id)) mine.set(r.champion_id, new Set());
    mine.get(r.champion_id).add(buildId(r));
  }
  return out;
}

// For one player (done: Map(championId → Set(buildId)), or null for somebody without an account):
//   left(champion, position)  the Fun Builds not won yet;
//   open(champion, position)  is there one?
//   pick(champion, position, rng)  one of them by chance; with none left (everything is won already, so a build
//                                  comes again), one of all.
export function goldFor(funbuilds, done) {
  const left = (champion, position) => {
    const all = rawBuildsFor(champion, funbuilds, position);
    const won = done?.get(champion.id);
    return won?.size ? all.filter((b) => !won.has(buildId(b))) : all;
  };
  return {
    left,
    open: (champion, position) => left(champion, position).length > 0,
    pick: (champion, position, rng) => {
      const fresh = left(champion, position);
      const from = fresh.length ? fresh : rawBuildsFor(champion, funbuilds, position);
      return from[from.length > 1 ? Math.floor(rng() * from.length) : 0];
    },
  };
}

// For the collection: how many different Fun Builds a champion has (over the roles it is rolled on) and how many
// of them the player has won. → { total, done, left }
export function goldBuildsOf(champion, pools, funbuilds, won) {
  const ids = new Set();
  for (const p of POSITIONS) {
    if (!pools[p]?.some((c) => c.id === champion.id)) continue;
    for (const b of rawBuildsFor(champion, funbuilds, p)) ids.add(buildId(b));
  }
  const done = [...ids].filter((id) => won?.has(id)).length;
  return { total: ids.size, done, left: ids.size - done };
}
