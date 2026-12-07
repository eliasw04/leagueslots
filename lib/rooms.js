// Team rooms: shared rolls for 2–5 players, joined via invite link. Clients poll for updates: the full room while
// somebody is at the page, and only a small shared signal (roomPulse) once nobody has touched it for a while.
import { RULES } from './config.js';
import { getCore, getLocaleNames, img } from './ddragon.js';
import { getPools, resolveBuild, buildView, guideView, gameData } from './gamedata.js';
import { rollTeam, rollTeamRoles, rollTeamPlans, freshGold } from './spin.js';
import { goldFor, goldDoneOf } from './gold.js';
import { tryCreateChallenge, countGoldDrawn } from './challenges.js';
import { secureRandom, newToken, sha256, roomCode } from './security.js';
import { HttpError } from './http.js';
import { shareCode } from './share.js';

const CODE_RE = /^[A-Z0-9]{6}$/;

function cleanName(value) {
  const name = (typeof value === 'string' ? value : '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20);
  if (!name) throw new HttpError(400, 'invalid_name', 'Enter a name.');
  return name;
}

async function loadRoom(db, code) {
  if (!CODE_RE.test(String(code || ''))) throw new HttpError(404, 'room_not_found');
  const { rows } = await db.query('SELECT * FROM rooms WHERE id = $1 AND expires_at > now()', [code]);
  if (!rows[0]) throw new HttpError(404, 'room_not_found');
  return rows[0];
}

const members = async (db, code) =>
  (await db.query('SELECT * FROM room_members WHERE room_id = $1 ORDER BY seat', [code])).rows;

async function memberByToken(db, code, token) {
  if (!token) return null;
  const { rows } = await db.query('SELECT * FROM room_members WHERE room_id = $1 AND token_hash = $2', [code, sha256(token)]);
  return rows[0] || null;
}

// Everything a member can see change, in one short value: the roll shown, the size, the host, who is in the room.
// (Who is online right now is left out: it changes without anybody doing anything. The roll is the one kept with
// the room, not spin_seq: that number is taken when a roll begins, the roll itself is there a moment later.)
const roomVersion = (room, list) => sha256(JSON.stringify([room.last_spin?.seq ?? 0, room.size, room.host_member_id, list.map((m) => [m.id, m.seat, m.display_name])])).slice(0, 16);

// A member counts as present for this long after their last full poll. Idle pages still send one about every
// 45 seconds (public/js/play.js), so a player who merely watches stays "online".
const ONLINE_MS = 100_000;

// "Has anything changed?" for a page nobody has touched for a while. It needs no token and says nothing about the
// room but its version, so all members share one answer and the CDN may keep it for a few seconds.
export async function roomPulse(db, code) {
  const room = await loadRoom(db, code);
  return { v: roomVersion(room, await members(db, code)) };
}

async function touch(db, code) {
  await db.query(`UPDATE rooms SET updated_at = now(), expires_at = now() + make_interval(hours => $2::int) WHERE id = $1`, [code, RULES.roomTtlHours]);
}

async function addMember(db, code, { displayName, user }) {
  const list = await members(db, code);
  if (user) {
    const existing = list.find((m) => m.user_id === user.id);
    if (existing) {
      const token = newToken(24);
      await db.query('UPDATE room_members SET token_hash = $2, last_seen_at = now() WHERE id = $1', [existing.id, sha256(token)]);
      return { member: existing, token };
    }
  }
  if (list.length >= RULES.maxRoomMembers) throw new HttpError(409, 'room_full', 'This room is full.');
  const taken = new Set(list.map((m) => m.seat));
  let seat = 0;
  while (taken.has(seat)) seat += 1;
  const token = newToken(24);
  const name = user ? `${user.game_name}#${user.tag_line}` : cleanName(displayName);
  const { rows } = await db.query(
    `INSERT INTO room_members (room_id, user_id, display_name, token_hash, seat) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [code, user?.id || null, name, sha256(token), seat]);
  return { member: rows[0], token };
}

export async function createRoom(db, { displayName, size, user }) {
  const s = RULES.teamSizes.includes(Number(size)) ? Number(size) : 5;
  let code;
  for (let i = 0; i < 5; i++) {
    code = roomCode();
    const r = await db.query(
      `INSERT INTO rooms (id, size, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3::int))
       ON CONFLICT (id) DO NOTHING RETURNING id`, [code, s, RULES.roomTtlHours]);
    if (r.rowCount) break;
    code = null;
  }
  if (!code) throw new HttpError(503, 'room_code_exhausted');
  const { member, token } = await addMember(db, code, { displayName, user });
  await db.query('UPDATE rooms SET host_member_id = $2 WHERE id = $1', [code, member.id]);
  return { code, token };
}

export async function joinRoom(db, code, { displayName, user, token }) {
  await loadRoom(db, code);
  const already = await memberByToken(db, code, token);
  if (already) return { code, token };
  // Two people joining at the same moment may pick the same free seat; the second one is seated again.
  let out;
  for (let tries = 0; ; tries++) {
    try { out = await addMember(db, code, { displayName, user }); break; } catch (err) {
      if (String(err.code) !== '23505' || tries >= 3) throw err;
    }
  }
  await touch(db, code);
  return { code, token: out.token };
}

export async function leaveRoom(db, code, token) {
  const room = await loadRoom(db, code);
  const me = await memberByToken(db, code, token);
  if (!me) return { ok: true };
  await db.query('DELETE FROM room_members WHERE id = $1', [me.id]);
  if (room.host_member_id === me.id) {
    const rest = await members(db, code);
    if (rest.length) await db.query('UPDATE rooms SET host_member_id = $2 WHERE id = $1', [code, rest[0].id]);
    else await db.query('DELETE FROM rooms WHERE id = $1', [code]);
  }
  return { ok: true };
}

async function requireHost(db, code, token) {
  const room = await loadRoom(db, code);
  const me = await memberByToken(db, code, token);
  if (!me) throw new HttpError(403, 'not_a_member');
  if (room.host_member_id !== me.id) throw new HttpError(403, 'host_only', 'Only the host can do this.');
  return { room, me };
}

// The host takes a member out of the room: somebody who has gone without leaving and still holds a seat, or
// somebody who should not be there. The member is named as the room's view shows them, by seat and name (both, so
// that a seat which has changed hands in the meantime is not emptied by mistake). Their key to the room stops
// working at once. Nothing is kept about it: with the invite link they can join again like anybody else.
export async function kickMember(db, code, token, { seat, name } = {}) {
  const { me } = await requireHost(db, code, token);
  const n = Number(seat);
  if (!Number.isInteger(n) || n < 0 || typeof name !== 'string' || name.length > 60) throw new HttpError(400, 'invalid_member');
  if (n === me.seat) throw new HttpError(400, 'cannot_kick_self', 'To go yourself, leave the room.');
  const r = await db.query('DELETE FROM room_members WHERE room_id = $1 AND seat = $2 AND display_name = $3 RETURNING id', [code, n, name]);
  if (!r.rowCount) throw new HttpError(409, 'member_changed', 'This player is no longer in that seat.');
  await touch(db, code);
  return { ok: true };
}

export async function setRoomSize(db, code, token, size) {
  await requireHost(db, code, token);
  if (!RULES.teamSizes.includes(Number(size))) throw new HttpError(400, 'invalid_size');
  await db.query('UPDATE rooms SET size = $2, updated_at = now() WHERE id = $1', [code, Number(size)]);
  return { ok: true };
}

// planB ("2nd Role", the host's choice, for a duo): each of the two gets a second role and reserve champions, and
// a linked member's challenge may be played with them (see rollTeamPlans in spin.js and evaluate in verify.js).
// The room's roll is kept with the room and replaced by the next one.
//
// A roll holds the room while it is made: it takes the next number first, before anybody's challenge is created,
// and a second roll arriving meanwhile (a second tab, a retried request) is refused instead of overwriting it.
// Without that both took the same number, and the room showed one roll while the players had to play the other.
// A roll that never finishes (the server was stopped) lets go of the room after SPIN_HOLD_SECONDS, longer than any
// request may run.
// seen: the roll the host's page shows (its number). A roll replaces only that one: one sent from a second tab that
// has not shown the newest roll yet, or a request sent again after it went through, is refused as well, also when
// it arrives a moment after the other has finished. (A page that does not say what it shows is only held off while
// another roll is being made.)
const SPIN_HOLD_SECONDS = 40;

async function claimSpin(db, room, seen) {
  const { rows } = await db.query(
    `UPDATE rooms SET spin_seq = spin_seq + 1, spinning_until = now() + make_interval(secs => $3::int)
     WHERE id = $1 AND spin_seq = $2 AND (spinning_until IS NULL OR spinning_until < now())
       AND ($4::int IS NULL OR COALESCE((last_spin->>'seq')::int, 0) = $4::int)
     RETURNING spin_seq`,
    [room.id, room.spin_seq, SPIN_HOLD_SECONDS, Number.isInteger(seen) ? seen : null]);
  if (!rows[0]) throw new HttpError(409, 'room_spinning', 'A roll is being made in this room right now.');
  return rows[0].spin_seq;
}

async function keepSpin(db, code, spin) {
  const { rowCount } = await db.query(
    `UPDATE rooms SET last_spin = $3::jsonb, spinning_until = NULL, updated_at = now(),
       expires_at = now() + make_interval(hours => $4::int) WHERE id = $1 AND spin_seq = $2`,
    [code, spin.seq, JSON.stringify(spin), RULES.roomTtlHours]);
  if (!rowCount) throw new HttpError(409, 'room_spinning', 'A roll is being made in this room right now.');
  return { seq: spin.seq };
}

export async function spinRoom(db, code, token, positions, { seen = null, ...opts } = {}) {
  const { room } = await requireHost(db, code, token);
  const seq = await claimSpin(db, room, seen);
  try {
    return await makeSpin(db, code, room, seq, positions, opts);
  } catch (err) {
    // (nothing kept: the room is free again at once; a challenge already created for a player stays theirs)
    await db.query('UPDATE rooms SET spinning_until = NULL WHERE id = $1 AND spin_seq = $2', [code, seq]).catch(() => {});
    throw err;
  }
}

async function makeSpin(db, code, room, seq, positions, { planB = false, roleOnly = false }) {
  const core = await getCore();
  const gd = await gameData(db);
  const pools = getPools(core, gd.pools, gd.key);
  // "Role only" (the host's choice): every seat gets a role and nobody a champion, so there is nothing to play
  // for: no challenge, no Gold.
  if (roleOnly) {
    const list = await members(db, code);
    const slots = rollTeamRoles({ pools, size: room.size, positions, second: planB, rng: secureRandom }).map((s) => {
      const member = list[s.seat] || null;
      return { seat: s.seat, memberId: member?.id || null, memberName: member?.display_name || null, position: s.position, second: s.second };
    });
    return keepSpin(db, code, { seq, at: new Date().toISOString(), size: room.size, roleOnly: true, slots });
  }
  const rolled = rollTeam({ pools, size: room.size, rng: secureRandom, positions });
  const list = await members(db, code);
  // A Gold Spin for a linked member: a Fun Build they have won already does not come again (see gold.js). The
  // seat stays gold; its champion is one that still has a Fun Build left for that member and that no other seat has.
  const golden = rolled.filter((s) => s.spinType === 'gold' && list[s.seat]?.user_id).map((s) => list[s.seat].user_id);
  const done = await goldDoneOf(db, [...new Set(golden)]);
  const anyGold = goldFor(gd.funbuilds, null);
  const goldOf = (slot) => (slot.spinType === 'gold' && list[slot.seat]?.user_id ? goldFor(gd.funbuilds, done.get(list[slot.seat].user_id)) : null);
  const used = new Set(rolled.map((s) => s.champion.id));
  const slots = rolled.map((s) => {
    const mine = goldOf(s);
    const fresh = mine ? freshGold({ roll: s, pools, open: mine.open, rng: secureRandom, used }) : s;
    used.add(fresh.champion.id);
    return fresh;
  });
  const plans = planB && slots.length === 2
    ? rollTeamPlans({ pools, positions, slots, rng: secureRandom, prefers: slots.map((s) => goldOf(s)?.open || null) }) : [];
  const out = [];
  for (const [i, slot] of slots.entries()) {
    const member = list[slot.seat] || null;
    const gold = goldOf(slot) || anyGold;
    const fun = (champion, position) => (slot.spinType === 'gold' ? resolveBuild(gold.pick(champion, position, secureRandom), position, core) : null);
    const build = fun(slot.champion, slot.position);
    const plan = (plans[i] || []).map((a) => ({
      slot: a.slot, position: a.position, champion: { id: a.champion.id, key: a.champion.key, name: a.champion.name }, build: fun(a.champion, a.position),
    }));
    const entry = {
      seat: slot.seat,
      memberId: member?.id || null,
      memberName: member?.display_name || null,
      position: slot.position,
      spinType: slot.spinType,
      champion: { id: slot.champion.id, key: slot.champion.key, name: slot.champion.name },
      build,
      plan,
      scored: false,
      practiceReason: member ? (member.user_id ? null : 'not_linked') : 'open_seat',
    };
    if (member?.user_id) {
      const user = (await db.query('SELECT * FROM users WHERE id = $1', [member.user_id])).rows[0];
      if (user) {
        if (slot.spinType === 'gold') await countGoldDrawn(db, user.id);
        const r = await tryCreateChallenge(db, user, { roll: slot, build, roomId: code, alts: plan });
        if (r.challenge) { entry.scored = true; entry.challengeId = r.challenge.id; entry.practiceReason = null; }
        else entry.practiceReason = r.practice.reason;
      }
    }
    out.push(entry);
  }
  return keepSpin(db, code, { seq, at: new Date().toISOString(), size: room.size, slots: out });
}

export async function roomView(db, code, token, lang) {
  const room = await loadRoom(db, code);
  const me = await memberByToken(db, code, token);
  if (me) await db.query('UPDATE room_members SET last_seen_at = now() WHERE id = $1', [me.id]);
  const list = await members(db, code);
  const core = await getCore();
  const names = await getLocaleNames(lang);
  const gd = await gameData(db);
  const now = Date.now();
  const spin = room.last_spin;
  return {
    code: room.id,
    size: room.size,
    seq: spin?.seq ?? 0,
    v: roomVersion(room, list),
    you: me ? { seat: me.seat, isHost: room.host_member_id === me.id } : null,
    members: list.map((m) => ({
      seat: m.seat, name: m.display_name, linked: Boolean(m.user_id), isHost: room.host_member_id === m.id,
      online: now - new Date(m.last_seen_at).getTime() < ONLINE_MS,
    })),
    // (a "Role only" roll has roles and nothing else)
    lastSpin: spin?.roleOnly ? {
      seq: spin.seq, at: spin.at, size: spin.size, roleOnly: true,
      slots: spin.slots.map((s) => ({
        seat: s.seat, memberName: s.memberName, mine: Boolean(me && s.memberId && s.memberId === me.id), position: s.position, second: s.second || null,
      })),
    } : spin ? {
      seq: spin.seq, at: spin.at, size: spin.size,
      slots: spin.slots.map((s) => ({
        seat: s.seat, memberName: s.memberName, position: s.position, spinType: s.spinType,
        mine: Boolean(me && s.memberId && s.memberId === me.id), // (seat numbers have gaps once somebody has left)
        champion: { id: s.champion.id, name: names.champions[s.champion.id] || s.champion.name, img: img.champion(core.version, s.champion.id) },
        build: buildView(s.build, names, core.version),
        guide: guideView(gd, core, names, { championId: s.champion.id, position: s.position, spinType: s.spinType }),
        share: shareCode({ championId: s.champion.id, position: s.position, spinType: s.spinType, build: s.build }),
        // "2nd Role": the alternatives of this seat, each like a small roll of its own
        plan: (s.plan || []).map((a) => ({
          slot: a.slot, position: a.position, spinType: s.spinType,
          champion: { id: a.champion.id, name: names.champions[a.champion.id] || a.champion.name, img: img.champion(core.version, a.champion.id) },
          build: buildView(a.build, names, core.version),
          guide: guideView(gd, core, names, { championId: a.champion.id, position: a.position, spinType: s.spinType }),
          share: shareCode({ championId: a.champion.id, position: a.position, spinType: s.spinType, build: a.build }),
        })),
        scored: s.scored, practiceReason: s.practiceReason,
      })),
    } : null,
  };
}
