// Challenge lifecycle, automatic match sync and point awards.
import { config, RULES } from './config.js';
import { riot } from './riot.js';
import { getCore, img } from './ddragon.js';
import { evaluate, pointsFor, rolesOf } from './verify.js';
import { buildView } from './gamedata.js';
import { HttpError } from './http.js';
import { shareCode } from './share.js';
import { refreshRiotId } from './users.js';

// A challenge runs out 24 hours after the roll. A game begun within that time still counts, also when it ends (and
// is looked at) later. Riot lists a game only once it is over, so after the deadline the challenge waits a while
// (RULES.expiryGraceMinutes) for a game that may still be running: it is closed as expired once all its games were
// checked after that, or six hours after the deadline at the latest, should that check never come.
export async function expireStale(db, userId) {
  await db.query(
    `UPDATE challenges SET status = 'expired', resolved_at = now()
     WHERE user_id = $1 AND expires_at < now() AND (
       (status = 'active' AND (last_checked_at >= expires_at + make_interval(mins => $2::int) OR expires_at < now() - interval '6 hours')) OR
       (status = 'checking' AND expires_at < now() - interval '6 hours'))`, [userId, RULES.expiryGraceMinutes]);
}

export async function openChallenge(db, userId) {
  await expireStale(db, userId);
  const { rows } = await db.query(`SELECT * FROM challenges WHERE user_id = $1 AND status IN ('active', 'checking') LIMIT 1`, [userId]);
  return rows[0] || null;
}

const reload = async (db, id) => (await db.query('SELECT * FROM challenges WHERE id = $1', [id])).rows[0] || null;

// Creates a scoreable challenge if the player is allowed one; otherwise the roll is a practice spin.
// alts (Plan B, solo): [{ slot, position, champion, build }] – what else the challenge may be played with.
// A "Role only" roll: roll = { spinType: 'role', position } without a champion; its second role ("2nd Role")
// comes as alts = [{ slot: 'b', position }].
// The player's row is locked while this is decided, and the pause after giving up is read from the database then
// and there: a roll sent together with a give-up (see abandon), or two rolls at once, are handled one after the
// other, each seeing what the other did.
export async function tryCreateChallenge(db, user, { roll, build, roomId = null, alts = null }) {
  try {
    return await db.tx(async (t) => {
      const me = (await t.query(
        `SELECT next_scored_spin_at, (next_scored_spin_at > now()) AS pausing FROM users WHERE id = $1 FOR UPDATE`, [user.id])).rows[0];
      if (!me) return { practice: { reason: 'not_linked' } }; // (the account was deleted meanwhile)
      if (await openChallenge(t, user.id)) return { practice: { reason: 'open_challenge' } };
      if (me.pausing) return { practice: { reason: 'cooldown', until: new Date(me.next_scored_spin_at).toISOString() } };
      const { rows } = await t.query(
        `INSERT INTO challenges (user_id, room_id, team, spin_type, champion_id, champion_key, champion_name, position, build, status, expires_at, alts)
         VALUES ($1, $2, $2::text IS NOT NULL, $3, $4, $5, $6, $7, $8::jsonb, 'active', now() + make_interval(hours => $9::int), $10::jsonb)
         RETURNING *`,
        [user.id, roomId, roll.spinType, roll.champion?.id ?? null, roll.champion?.key ?? null, roll.champion?.name ?? null, roll.position,
          build ? JSON.stringify(build) : null, RULES.challengeTtlHours,
          alts?.length ? JSON.stringify(alts.map((a) => (a.champion ? {
            slot: a.slot, position: a.position, champion: { id: a.champion.id, key: a.champion.key, name: a.champion.name }, build: a.build || null,
          } : { slot: a.slot, position: a.position }))) : null]);
      return { challenge: rows[0] };
    });
  } catch (err) {
    if (String(err.code) === '23505') return { practice: { reason: 'open_challenge' } };
    throw err;
  }
}

export async function countGoldDrawn(db, userId) {
  await db.query('UPDATE users SET gold_spins_drawn = gold_spins_drawn + 1 WHERE id = $1', [userId]);
}

// Giving up: the challenge ends and scored rolls pause for a while, in one step (see tryCreateChallenge).
// After the deadline (while the challenge only waits for a game that may still be running) it is ended as expired,
// with no pause: the time was up anyway.
export async function abandon(db, user) {
  const id = await db.tx(async (t) => {
    await t.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const { rows } = await t.query(
      `UPDATE challenges SET status = CASE WHEN expires_at < now() THEN 'expired' ELSE 'abandoned' END, resolved_at = now()
       WHERE user_id = $1 AND status = 'active' RETURNING id, status`, [user.id]);
    if (!rows.length) return null;
    if (rows[0].status === 'abandoned') {
      await t.query(`UPDATE users SET next_scored_spin_at = now() + make_interval(mins => $2::int) WHERE id = $1`,
        [user.id, RULES.abandonCooldownMinutes]);
    }
    return rows[0].id;
  });
  if (!id) throw new HttpError(409, 'nothing_to_abandon', 'No active challenge, or a match is being checked.');
  return reload(db, id);
}

async function markSeen(db, userId, matchId, outcome) {
  await db.query(
    `INSERT INTO seen_matches (user_id, match_id, outcome) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, match_id) DO UPDATE SET outcome = EXCLUDED.outcome, checked_at = now()`,
    [userId, matchId, outcome]);
}

export async function resolveChallenge(db, ch, matchId, ev) {
  const points = pointsFor(ch.spin_type, ev.outcome);
  const result = { outcome: ev.outcome, checks: ev.checks, match: ev.base, points, evaluatedAt: new Date().toISOString() };
  // Decided through Plan B: what was played becomes the challenge's champion (so the collection, the history and
  // the rankings name the champion the game was won with), and the first pick is kept among the alternatives.
  let now = { id: ch.champion_id, key: ch.champion_key, name: ch.champion_name, position: ch.position, build: ch.build, alts: ch.alts || null };
  const played = ev.pick && ev.pick.slot !== 'a' ? (ch.alts || []).find((a) => a.slot === ev.pick.slot) : null;
  if (played && ch.spin_type === 'role') {
    // decided on the second role: that is the role the challenge was played on; the first is kept beside it
    result.via = { slot: 'b', why: null, first: { position: ch.position }, stoodFor: null };
    now = { id: null, key: null, name: null, position: played.position, build: null, alts: [{ slot: 'a', position: ch.position }] };
  } else if (played) {
    // first: the champion the roll named. stoodFor: the champion a reserve was played instead of (the first of its role).
    const before = ev.pick.slot === 'a2' ? { id: ch.champion_id, name: ch.champion_name } : ch.alts.find((a) => a.slot === 'b')?.champion;
    result.via = {
      slot: ev.pick.slot, why: ev.pick.why || null, first: { id: ch.champion_id, name: ch.champion_name, position: ch.position },
      stoodFor: ev.pick.slot.endsWith('2') && before ? { id: before.id, name: before.name } : null,
    };
    now = {
      ...played.champion, position: played.position, build: played.build || null,
      alts: [
        { slot: 'a', position: ch.position, champion: { id: ch.champion_id, key: ch.champion_key, name: ch.champion_name }, build: ch.build || null },
        ...ch.alts.filter((a) => a.slot !== ev.pick.slot),
      ],
    };
  }
  try {
    return await db.tx(async (t) => {
      const upd = await t.query(
        `UPDATE challenges SET status = $2, resolved_at = now(), match_id = $3, result = $4::jsonb, points = $5,
           pending_match_id = NULL, last_checked_at = now(),
           champion_id = $6, champion_key = $7, champion_name = $8, position = $9, build = $10::jsonb, alts = $11::jsonb
         WHERE id = $1 AND status IN ('active', 'checking') RETURNING *`,
        [ch.id, ev.outcome, matchId, JSON.stringify(result), points,
          now.id, now.key, now.name, now.position, now.build ? JSON.stringify(now.build) : null, now.alts ? JSON.stringify(now.alts) : null]);
      if (!upd.rowCount) return null;
      if (points > 0) {
        // (the points belong to the time of the game, not of its check: a win on the last evening of a month that
        // is only checked the next morning counts for the month it was played in)
        const playedAt = Number(ev.base?.gameStart);
        await t.query(
          `INSERT INTO point_events (user_id, challenge_id, match_id, points, reason, created_at)
           VALUES ($1, $2, $3, $4, $5, LEAST(now(), COALESCE(to_timestamp($6::double precision / 1000), now())))`,
          [ch.user_id, ch.id, matchId, points, ch.spin_type === 'gold' ? 'gold_win' : ch.spin_type === 'role' ? 'role_win' : 'normal_win',
            Number.isFinite(playedAt) && playedAt > 0 ? playedAt : null]);
      }
      await t.query(
        `INSERT INTO seen_matches (user_id, match_id, outcome) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, match_id) DO UPDATE SET outcome = EXCLUDED.outcome, checked_at = now()`,
        [ch.user_id, matchId, ev.outcome]);
      return upd.rows[0];
    }) || reload(db, ch.id);
  } catch (err) {
    // The same match can never score twice for one player (unique indexes).
    if (String(err.code) === '23505') { await markSeen(db, ch.user_id, matchId, 'duplicate'); return reload(db, ch.id); }
    throw err;
  }
}

export const trackingAvailable = (user) =>
  config.riotApiEnabled && Boolean(user.region) && !String(user.puuid).startsWith('TEST-');

// How long a game may stay unpublished at Riot before the check stops waiting for it.
const UNPUBLISHED_WAIT_MS = 30 * 60_000;

// Checks the player's newest matches for the open challenge. Throttled per player; force: now in any case (a
// give-up waits for it). pending in the answer: not every game could be looked at yet (one is not out at Riot yet,
// or there were more than one check takes), so nothing may be concluded from "nothing found".
export async function syncUser(db, user, { manual = false, force = false } = {}) {
  // (read without closing it: a challenge past its deadline gets one last look at its games first, see expireStale)
  let ch = (await db.query(`SELECT * FROM challenges WHERE user_id = $1 AND status IN ('active', 'checking') LIMIT 1`, [user.id])).rows[0];
  if (!ch) return { challenge: null, synced: false };
  if (!trackingAvailable(user)) {
    // nothing can be checked (and nothing waited for): a challenge past its deadline has simply run out
    await db.query(
      `UPDATE challenges SET status = 'expired', resolved_at = now(), last_checked_at = now()
       WHERE id = $1 AND status = 'active' AND expires_at < now()`, [ch.id]);
    return { challenge: await openChallenge(db, user.id), synced: false, reason: 'tracking_unavailable' };
  }
  // One check at a time per player. The slot is claimed in the database, so requests arriving together do not
  // all go and ask Riot.
  const throttle = force ? 0 : manual ? RULES.manualRefreshThrottleSeconds : RULES.userSyncThrottleSeconds;
  const claim = await db.query(
    `UPDATE users SET last_sync_at = now()
     WHERE id = $1 AND (last_sync_at IS NULL OR last_sync_at <= now() - make_interval(secs => $2::double precision)) RETURNING id`,
    [user.id, throttle]);
  if (!claim.rowCount) return { challenge: ch, synced: false, reason: 'throttled' };
  // (once a day the Riot ID is asked for again: players rename, and the old name may go to somebody else)
  await refreshRiotId(db, user);

  const core = await getCore();
  const startTime = Math.floor(new Date(ch.created_at).getTime() / 1000);
  const ids = (await riot.matchIds(user.region, user.puuid, { startTime, count: 20 })) || [];
  const ordered = [...ids].reverse(); // oldest first: the first qualifying game decides
  const known = ordered.length
    ? (await db.query('SELECT match_id, outcome, checked_at FROM seen_matches WHERE user_id = $1 AND match_id = ANY($2::text[])', [user.id, ordered])).rows
    : [];
  const seen = new Set(known.filter((r) => r.outcome !== 'unpublished').map((r) => r.match_id));
  const waitingSince = new Map(known.filter((r) => r.outcome === 'unpublished').map((r) => [r.match_id, new Date(r.checked_at).getTime()]));

  let budget = 6;
  let complete = true; // every game so far was looked at
  for (const matchId of ordered) {
    if (seen.has(matchId)) continue;
    if (budget-- <= 0) { complete = false; break; }
    const match = await riot.match(user.region, matchId);
    if (!match) {
      // Riot has not published this game yet. No newer game may decide before it (the first game decides), so
      // the check stops here and goes on next time. A game that stays missing is given up on after a while.
      const since = waitingSince.get(matchId);
      if (since && Date.now() - since > UNPUBLISHED_WAIT_MS) { await markSeen(db, user.id, matchId, 'ignored:unpublished'); continue; }
      if (!since) {
        await db.query(`INSERT INTO seen_matches (user_id, match_id, outcome) VALUES ($1, $2, 'unpublished') ON CONFLICT (user_id, match_id) DO NOTHING`, [user.id, matchId]);
      }
      complete = false;
      break;
    }
    let ev = evaluate({ challenge: ch, match, puuid: user.puuid, items: core.items });
    if (ev.outcome === 'needs_timeline') {
      const timeline = await riot.timeline(user.region, matchId);
      if (!timeline) {
        await db.query(
          `UPDATE challenges SET status = 'checking', pending_match_id = $2, last_checked_at = now()
           WHERE id = $1 AND status IN ('active', 'checking')`, [ch.id, matchId]);
        return { challenge: await reload(db, ch.id), synced: true, pending: true };
      }
      ev = evaluate({ challenge: ch, match, puuid: user.puuid, timeline, items: core.items });
    }
    if (ev.outcome === 'irrelevant') { await markSeen(db, user.id, matchId, `ignored:${ev.reason}`); continue; }
    ch = await resolveChallenge(db, ch, matchId, ev);
    return { challenge: ch, synced: true, resolved: true };
  }
  // Nothing decided. Only a check that looked at every game counts as "checked after the waiting time", which is
  // what lets a challenge past its deadline be closed as expired (see expireStale).
  await db.query(
    `UPDATE challenges SET last_checked_at = ${complete ? 'now()'
      : 'LEAST(now(), expires_at + make_interval(mins => $2::int) - interval \'1 second\')'} WHERE id = $1`,
    complete ? [ch.id] : [ch.id, RULES.expiryGraceMinutes]);
  await expireStale(db, user.id);
  return { challenge: await reload(db, ch.id), synced: true, pending: !complete };
}

// Background sync for all players with open challenges (cron). The job has a time limit of its own (the function
// ends after 30 s): the tidying up comes first, and no further player is started once `budgetMs` is used up.
export async function syncAll(db, { limit = 25, budgetMs = 20_000 } = {}) {
  const until = Date.now() + budgetMs;
  await db.query(`DELETE FROM rooms WHERE expires_at < now()`);
  await db.query(`DELETE FROM sessions WHERE expires_at < now()`);
  const { rows } = await db.query(
    `SELECT u.* FROM users u
     WHERE EXISTS (SELECT 1 FROM challenges c WHERE c.user_id = u.id AND c.status IN ('active', 'checking'))
     ORDER BY u.last_sync_at NULLS FIRST LIMIT $1`, [limit]);
  const out = { users: rows.length, resolved: 0, errors: 0, skipped: 0 };
  for (const [i, user] of rows.entries()) {
    if (Date.now() > until) { out.skipped = rows.length - i; break; } // (the rest waits for the next run)
    try {
      const r = await syncUser(db, user);
      if (r.resolved) out.resolved += 1;
    } catch (err) {
      out.errors += 1;
      console.error('[sync]', user.id, err.message);
      if (err.status === 429 || err.budget) { out.skipped = rows.length - i - 1; break; } // (Riot is busy, or the time is up)
    }
  }
  return out;
}

export function displayStatus(row) {
  if (row.status === 'active') return row.last_checked_at ? 'waiting' : 'active';
  return row.status;
}

// Item names inside the stored verification report, shown in the player's language.
function localizeResult(result, names) {
  if (!result?.checks || !names?.items) return result || null;
  const item = (x) => (x && names.items[x.id] ? { ...x, name: names.items[x.id] } : x);
  return {
    ...result,
    checks: result.checks.map((c) => {
      if (!c.data) return c;
      if (c.id === 'order') return { ...c, data: { ...c.data, first: item(c.data.first) } };
      if (c.id === 'core') return { ...c, data: { ...c.data, items: (c.data.items || []).map(item) } };
      if (c.id === 'identity') return { ...c, data: { ...c.data, legendary: (c.data.legendary || []).map(item) } };
      return c;
    }),
  };
}

export function challengeView(row, names, version) {
  if (!row) return null;
  const champion = (c) => ({ id: c.id, key: c.key, name: names?.champions?.[c.id] || c.name, img: img.champion(version, c.id) });
  // Plan B: what else the challenge may be played with (while it is open), each like a small roll of its own
  const plan = (Array.isArray(row.alts) ? row.alts : []).filter((a) => a?.champion).map((a) => ({
    slot: a.slot, position: a.position, spinType: row.spin_type, champion: champion(a.champion),
    build: buildView(a.build, names, version),
    share: shareCode({ championId: a.champion.id, position: a.position, spinType: row.spin_type, build: a.build }),
  }));
  const via = row.result?.via || null; // decided through Plan B: which pick, and the champion it stood in for
  if (row.spin_type === 'role') {
    // A "Role only" challenge: roles and no champion. While it is open, `second` is the second role that counts
    // as well; once decided, `position` is the role it was played on.
    const open = row.status === 'active' || row.status === 'checking';
    return {
      id: row.id, spinType: 'role', position: row.position, second: open ? rolesOf(row)[1] || null : null,
      status: displayStatus(row), champion: null, build: null, share: null, plan: [],
      createdAt: row.created_at, expiresAt: row.expires_at, resolvedAt: row.resolved_at, lastCheckedAt: row.last_checked_at,
      points: row.points, result: row.result || null, roomId: row.room_id,
      via: via && { slot: via.slot, why: null, first: via.first || null, stoodFor: null },
    };
  }
  return {
    id: row.id,
    spinType: row.spin_type,
    position: row.position,
    status: displayStatus(row),
    champion: {
      id: row.champion_id, key: row.champion_key,
      name: names?.champions?.[row.champion_id] || row.champion_name,
      img: img.champion(version, row.champion_id),
    },
    build: buildView(row.build, names, version),
    share: shareCode({ championId: row.champion_id, position: row.position, spinType: row.spin_type, build: row.build }),
    createdAt: row.created_at, expiresAt: row.expires_at, resolvedAt: row.resolved_at,
    lastCheckedAt: row.last_checked_at,
    points: row.points,
    result: localizeResult(row.result, names),
    roomId: row.room_id,
    plan,
    via: via && {
      slot: via.slot, why: via.why || null,
      first: via.first ? { ...via.first, name: names?.champions?.[via.first.id] || via.first.name } : null,
      stoodFor: via.stoodFor ? { ...via.stoodFor, name: names?.champions?.[via.stoodFor.id] || via.stoodFor.name } : null,
    },
  };
}
