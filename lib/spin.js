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

// Plan B for a solo roll: what to play when champion select does not go by plan.
//   b   a second role with its own champion (one does not always get the first role one queues for);
//   a2  a reserve champion for the first role, b2 one for the second (a champion may be banned or taken).
// The second role comes from the chosen roles; with only one chosen, from all the others. All champions differ.
// main: the roll itself ({ position, champion }). → [{ slot, position, champion }] in the order a2, b, b2;
// a slot is left out where a pool has nobody left for it.
export function rollPlan({ pools, positions, main, rng }) {
  const others = POSITIONS.filter((p) => p !== main.position && pools[p]?.length);
  const chosen = (Array.isArray(positions) ? positions : []).filter((p) => others.includes(p));
  const from = chosen.length ? chosen : others;
  const used = new Set([main.champion.id]);
  const draw = (position) => {
    const free = (pools[position] || []).filter((c) => !used.has(c.id));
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
