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
