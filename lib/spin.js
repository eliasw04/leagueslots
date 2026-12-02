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
