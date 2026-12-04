// Server-side rolling. The browser only animates towards the result it receives.
import { RULES, POSITIONS } from './config.js';
import { HttpError } from './http.js';

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

function shuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const rollSpinType = (rng) => (rng() < RULES.goldChance ? 'gold' : 'normal');

// A visitor's own pool: the champions they took out (in the pool drawer of the game page) are left out of the
// rolls made for them. The list comes with the request and is kept nowhere on the server.
//   exclude: what the browser sent. Anything but a list of champion ids is refused; ids the game data does not
//   know (a champion that is gone) are ignored. → a Set of ids, or null when nothing is taken out.
export function cleanExclude(exclude, core) {
  if (exclude === undefined || exclude === null) return null;
  if (!Array.isArray(exclude) || exclude.length > 500 || exclude.some((id) => typeof id !== 'string' || id.length > 40)) {
    throw new HttpError(400, 'invalid_exclude', 'The list of excluded champions is not valid.');
  }
  const known = new Set(core.champions.map((c) => c.id));
  const out = new Set(exclude.filter((id) => known.has(id)));
  return out.size ? out : null;
}

// The pools without those champions. Every role keeps at least RULES.minPoolPerRole champions (or all it has, where
// the operator's pool is smaller than that): a list that leaves fewer is refused. The page does not let it come to
// that, so this only meets requests that were put together by hand.
export function narrowPools(pools, exclude) {
  if (!exclude?.size) return pools;
  const out = {};
  for (const p of POSITIONS) {
    const all = pools[p] || [];
    out[p] = all.filter((c) => !exclude.has(c.id));
    if (out[p].length < Math.min(RULES.minPoolPerRole, all.length)) {
      throw new HttpError(400, 'pool_too_small', `Keep at least ${RULES.minPoolPerRole} champions per role.`);
    }
  }
  return out;
}

// One player: a position from the allowed set, a champion from that position's pool.
export function rollSolo({ pools, positions, rng }) {
  const allowed = (Array.isArray(positions) && positions.length ? positions : POSITIONS)
    .filter((p) => POSITIONS.includes(p) && pools[p]?.length);
  if (!allowed.length) throw new HttpError(400, 'no_positions', 'Select at least one position.');
  const position = pick(allowed, rng);
  return { position, champion: pick(pools[position], rng), spinType: rollSpinType(rng) };
}

// A Gold Spin for a player who has won Fun Builds already: the champion is one that still has a Fun Build the
// player has not won (open(champion, position) says so). Whether the roll is gold was decided before and stays as
// it is; only the champion may change, and by chance among those that are left, so each of them is as likely as
// the other. With none left on that role (the player has won them all), the roll stays as it is.
// used: champions that are spoken for (a team's other seats).
export function freshGold({ roll, pools, open, rng, used = null }) {
  if (roll.spinType !== 'gold' || !open || open(roll.champion, roll.position)) return roll;
  const left = (pools[roll.position] || []).filter((c) => c.id !== roll.champion.id && !used?.has(c.id) && open(c, roll.position));
  return left.length ? { ...roll, champion: pick(left, rng) } : roll;
}

// A role only, without a champion: one of the allowed roles and, with `second`, a second one that differs (from
// the chosen roles; with only one chosen, from all the others).
export function rollRoles({ pools, positions, second = false, rng }) {
  const allowed = (Array.isArray(positions) && positions.length ? positions : POSITIONS)
    .filter((p) => POSITIONS.includes(p) && pools[p]?.length);
  if (!allowed.length) throw new HttpError(400, 'no_positions', 'Select at least one position.');
  const position = pick(allowed, rng);
  if (!second) return { position, second: null };
  const chosen = allowed.filter((p) => p !== position);
  const from = chosen.length ? chosen : POSITIONS.filter((p) => p !== position && pools[p]?.length);
  return { position, second: from.length ? pick(from, rng) : null };
}

// "Role only" for a team of 2–5: every seat gets a different role, nobody a champion.
// positions (optional): the roles the team wants to play; at least `size` of them.
// second ("2nd Role", a duo): each of the two also gets a second role. All four differ; a second role comes from
// the chosen roles that are left, and with none of them left from all the others.
// → [{ seat, position, second }] (second: null without one)
export function rollTeamRoles({ pools, size, positions: wanted, second = false, rng }) {
  if (!RULES.teamSizes.includes(size)) throw new HttpError(400, 'invalid_size');
  const open = POSITIONS.filter((p) => pools[p]?.length);
  const allowed = Array.isArray(wanted) && wanted.length ? [...new Set(wanted)].filter((p) => open.includes(p)) : open;
  if (allowed.length < size) throw new HttpError(400, 'not_enough_positions', `Select at least ${size} roles.`);
  const firsts = shuffle(allowed, rng).slice(0, size);
  const taken = new Set(firsts);
  return firsts.map((position, seat) => {
    let other = null;
    if (second && size === 2) {
      const chosen = allowed.filter((p) => !taken.has(p));
      const from = chosen.length ? chosen : open.filter((p) => !taken.has(p));
      if (from.length) { other = pick(from, rng); taken.add(other); }
    }
    return { seat, position, second: other };
  });
}

// "2nd Role" (Plan B): what to play when champion select does not go by plan.
//   b   a second role with its own champion (one does not always get the first role one queues for);
//   a2  a reserve champion for the first role, b2 one for the second (a champion may be banned or taken).
// The second role comes from the chosen roles; with none of them left, from all the others.
// main: the roll itself ({ position, champion }). used: champions that are spoken for (the picks made here are
// added). taken: roles the second role must not be.
// prefer (optional, a Gold Spin): prefer(champion, position) – champions it holds for come first (those with a
// Fun Build the player has not won yet); only with none of them free does any other champion come.
// → [{ slot, position, champion }] in the order a2, b, b2; a slot is left out where a pool has nobody left for it.
function planFor({ pools, positions, main, used, taken, rng, prefer = null }) {
  const others = POSITIONS.filter((p) => !taken.has(p) && pools[p]?.length);
  const chosen = (Array.isArray(positions) ? positions : []).filter((p) => others.includes(p));
  const from = chosen.length ? chosen : others;
  const draw = (position) => {
    const all = (pools[position] || []).filter((c) => !used.has(c.id));
    const wanted = prefer ? all.filter((c) => prefer(c, position)) : [];
    const free = wanted.length ? wanted : all;
    if (!free.length) return null;
    const champion = pick(free, rng);
    used.add(champion.id);
    return champion;
  };
  const second = from.length ? pick(from, rng) : null;
  const b = second ? draw(second) : null;
  const a2 = draw(main.position);
  const b2 = b ? draw(second) : null;
  return [
    a2 && { slot: 'a2', position: main.position, champion: a2 },
    b && { slot: 'b', position: second, champion: b },
    b2 && { slot: 'b2', position: second, champion: b2 },
  ].filter(Boolean);
}

// For a solo roll: all four champions differ.
export function rollPlan({ pools, positions, main, rng, prefer = null }) {
  return planFor({ pools, positions, main, used: new Set([main.champion.id]), taken: new Set([main.position]), rng, prefer });
}

// For a duo (the two seats of a team roll): each player gets a second role and reserves. All four roles differ, so
// whichever of their roles the two end up with, they never collide; and all eight champions differ.
// prefers (optional): one `prefer` per seat (see planFor), or null for a seat without one.
// → one plan per seat, in the order of `slots`.
export function rollTeamPlans({ pools, positions, slots, rng, prefers = null }) {
  const used = new Set(slots.map((s) => s.champion.id));
  const taken = new Set(slots.map((s) => s.position));
  return slots.map((main, i) => {
    const plan = planFor({ pools, positions, main, used, taken, rng, prefer: prefers?.[i] || null });
    const second = plan.find((a) => a.slot === 'b');
    if (second) taken.add(second.position);
    return plan;
  });
}

// A team of 2–5: every seat gets a different position and a different champion.
// positions (optional): the roles the team wants to play; at least `size` of them.
export function rollTeam({ pools, size, rng, positions: wanted }) {
  if (!RULES.teamSizes.includes(size)) throw new HttpError(400, 'invalid_size');
  const allowed = Array.isArray(wanted) && wanted.length
    ? [...new Set(wanted)].filter((p) => POSITIONS.includes(p) && pools[p]?.length)
    : POSITIONS;
  if (allowed.length < size) throw new HttpError(400, 'not_enough_positions', `Select at least ${size} roles.`);
  const positions = shuffle(allowed, rng).slice(0, size);
  const used = new Set();
  return positions.map((position, seat) => {
    const candidates = pools[position].filter((c) => !used.has(c.id));
    if (!candidates.length) throw new HttpError(500, 'pool_exhausted');
    const champion = pick(candidates, rng);
    used.add(champion.id);
    return { seat, position, champion, spinType: rollSpinType(rng) };
  });
}
