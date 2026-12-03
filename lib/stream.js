// Streamer mode: a stream overlay (OBS browser source) with the player's rank, the games of the running session and
// the league points won or lost with each. OBS cannot sign in, so each player gets one secret link; it can be
// replaced or switched off at any time and shows nothing but rank and games, which Riot publishes anyway.
//
// Riot hands out the current league points only, never the change per game. The standing is therefore noted and
// compared after each game: the difference belongs to the one Solo/Duo game that ended in between. If that cannot
// be told (two games between two looks, or the difference has the wrong sign) the game shows no number; the
// session total is always the difference between now and the start of the session.
import { isProd, RULES } from './config.js';
import { riot } from './riot.js';
import { getCore, img } from './ddragon.js';
import { newToken, sha256 } from './security.js';
import { HttpError } from './http.js';
import { syncUser, trackingAvailable } from './challenges.js';

export const STREAM = {
  sessionGapHours: Number(process.env.STREAM_SESSION_GAP_HOURS || 2), // closed for longer than this: a new session
  refreshSeconds: 60,       // Riot is asked at most this often per player
  pollSeconds: 30,          // how often the overlay asks this server
  gamesShown: 6,
  matchBudget: 4,           // games fetched from Riot per refresh
  pendingMinutes: 15,       // how long a game waits for its league points to arrive
  driftMinutes: 20,         // a change no game took (a dodge, decay) is dropped after this
  soloQueue: 420,
};

/* ---------- the standing as one number ---------- */
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND'];
const APEX = ['MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIVISIONS = ['IV', 'III', 'II', 'I'];
const APEX_BASE = TIERS.length * 400;

// Below Master every division is 100 points and points carry over on promotion; from Master on the points simply
// count up. So a win that promotes (Gold I 90 → Platinum IV 12) is the same +22 as any other.
export function ladderScore(s) {
  if (!s?.tier || !Number.isFinite(Number(s.lp))) return null;
  const tier = String(s.tier).toUpperCase();
  if (APEX.includes(tier)) return APEX_BASE + Number(s.lp);
  const t = TIERS.indexOf(tier);
  const d = DIVISIONS.indexOf(String(s.division || '').toUpperCase());
  if (t < 0 || d < 0) return null;
  return t * 400 + d * 100 + Number(s.lp);
}

// (development test data only: the standing after a change of points)
export function fromScore(score, apex = 'MASTER') {
  const n = Math.max(0, Math.round(score));
  if (n >= APEX_BASE) return { tier: APEX.includes(apex) ? apex : 'MASTER', division: 'I', lp: n - APEX_BASE };
  return { tier: TIERS[Math.floor(n / 400)], division: DIVISIONS[Math.floor((n % 400) / 100)], lp: n % 100 };
}

const soloEntry = (entries) => {
  const e = (Array.isArray(entries) ? entries : []).find((x) => x?.queueType === 'RANKED_SOLO_5x5');
  return e?.tier ? { tier: String(e.tier).toUpperCase(), division: String(e.rank || 'I').toUpperCase(), lp: Number(e.leaguePoints) || 0 } : null;
};

/* ---------- the link (signed-in player) ---------- */
export async function linkStatus(db, user) {
  const row = (await db.query('SELECT created_at FROM stream_links WHERE user_id = $1', [user.id])).rows[0];
  return { active: Boolean(row), createdAt: row?.created_at || null, live: trackingAvailable(user) };
}

// A new link. One that existed stops working; the session and its games stay.
export async function createLink(db, user) {
  const token = newToken(24);
  await db.query(
    `INSERT INTO stream_links (user_id, token_hash) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now()`, [user.id, sha256(token)]);
  return { ...(await linkStatus(db, user)), token };
}

// Switching off removes the link and what was noted for it.
export async function revokeLink(db, user) {
  await db.query('DELETE FROM stream_games WHERE user_id = $1', [user.id]);
  await db.query('DELETE FROM stream_links WHERE user_id = $1', [user.id]);
  return linkStatus(db, user);
}

/* ---------- the overlay ---------- */
const gap = () => `make_interval(mins => ${Math.round(STREAM.sessionGapHours * 60)})`;

async function findLink(db, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{24,64}$/.test(token)) return null;
  const { rows } = await db.query(
    `SELECT l.*, to_jsonb(u.*) AS u FROM stream_links l JOIN users u ON u.id = l.user_id WHERE l.token_hash = $1`, [sha256(token)]);
  return rows[0] || null;
}

async function noteGame(db, userId, g) {
  await db.query(
    `INSERT INTO stream_games (user_id, match_id, queue_id, champion_id, win, ended_at, lp_delta, counted)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (user_id, match_id) DO NOTHING`,
    [userId, g.matchId, g.queueId, g.championId, g.win, g.endedAt, g.lpDelta ?? null, g.counted !== false]);
}

// Asks Riot for the standing and for games that ended since the session began, and gives the one game that ended
// in between the change of league points.
async function refresh(db, user, link) {
  const core = await getCore();
  const byKey = new Map(core.champions.map((c) => [Number(c.key), c.id]));
  const sessionStart = new Date(link.session_started_at).getTime();

  const ids = (await riot.matchIds(user.region, user.puuid, { startTime: Math.floor(sessionStart / 1000) - 90 * 60, count: 10 })) || [];
  const known = ids.length
    ? new Set((await db.query('SELECT match_id FROM stream_games WHERE user_id = $1 AND match_id = ANY($2::text[])', [user.id, ids])).rows.map((r) => r.match_id))
    : new Set();
  let budget = STREAM.matchBudget;
  for (const matchId of [...ids].reverse()) { // oldest first
    if (known.has(matchId)) continue;
    if (budget-- <= 0) break;
    const match = await riot.match(user.region, matchId);
    if (!match) break; // not published yet: no newer game before it
    const me = match.info?.participants?.find((p) => p.puuid === user.puuid);
    const ended = match.info?.gameEndTimestamp || ((match.info?.gameStartTimestamp || 0) + (match.info?.gameDuration || 0) * 1000);
    const counted = Boolean(me) && RULES.allowedQueues.includes(match.info.queueId) && match.info.gameDuration >= RULES.minGameSeconds
      && !me.gameEndedInEarlySurrender && ended >= sessionStart;
    await noteGame(db, user.id, {
      matchId, queueId: Number(match.info?.queueId) || 0, championId: byKey.get(Number(me?.championId)) || String(me?.championName || '?'),
      win: Boolean(me?.win), endedAt: new Date(ended || Date.now()), counted,
    });
  }

  const now = soloEntry(await riot.leagueEntries(user.platform, user.puuid));
  const score = ladderScore(now);
  let base = link.base_score;
  let drift = link.drift_since;
  if (score === null) { base = null; drift = null; }
  else if (base === null || base === undefined) { base = score; drift = null; }
  else if (score !== base) {
    const pending = (await db.query(
      `SELECT match_id, win FROM stream_games WHERE user_id = $1 AND counted AND queue_id = $2 AND lp_delta IS NULL
       AND ended_at >= $3 AND ended_at > now() - make_interval(mins => $4::int)`,
      [user.id, STREAM.soloQueue, link.session_started_at, STREAM.pendingMinutes])).rows;
    const diff = score - base;
    if (pending.length === 1 && (diff > 0) === pending[0].win) {
      await db.query('UPDATE stream_games SET lp_delta = $3 WHERE user_id = $1 AND match_id = $2', [user.id, pending[0].match_id, diff]);
      base = score; drift = null;
    } else if (pending.length) { base = score; drift = null; } // cannot be told apart: these games stay without a number
    else if (!drift) drift = new Date(); // the game may not be published yet: wait for it
    else if (Date.now() - new Date(drift).getTime() > STREAM.driftMinutes * 60_000) { base = score; drift = null; }
  } else drift = null;

  await db.query(
    `UPDATE stream_links SET tier = $2, division = $3, lp = $4, base_score = $5, drift_since = $6,
       session_base_score = COALESCE(session_base_score, $7) WHERE user_id = $1`,
    [user.id, now?.tier || null, now?.division || null, now?.lp ?? null, base, drift, score]);
}

// GET /api/overlay/:token – what the overlay shows. Public by design (the link is the key).
export async function overlay(db, token) {
  const found = await findLink(db, token);
  // (test players are development data and never shown on the live site)
  if (!found || (isProd && found.u.is_test)) throw new HttpError(404, 'stream_link_invalid');
  const user = found.u;

  // The overlay asking is what keeps a session alive: after a long break the next call begins a new one.
  let link = (await db.query(
    `UPDATE stream_links SET
       session_started_at = CASE WHEN last_seen_at IS NULL OR session_started_at IS NULL OR last_seen_at < now() - ${gap()} THEN now() ELSE session_started_at END,
       session_base_score = CASE WHEN last_seen_at IS NULL OR session_started_at IS NULL OR last_seen_at < now() - ${gap()} THEN NULL ELSE session_base_score END,
       last_seen_at = now()
     WHERE user_id = $1 RETURNING *`, [user.id])).rows[0];

  const live = trackingAvailable(user);
  if (live) {
    const claim = await db.query(
      `UPDATE stream_links SET last_refresh_at = now()
       WHERE user_id = $1 AND (last_refresh_at IS NULL OR last_refresh_at < now() - make_interval(secs => $2::int)) RETURNING user_id`,
      [user.id, STREAM.refreshSeconds]);
    if (claim.rowCount) {
      // an open challenge is decided here too, so its sign appears without the site being open
      try { await syncUser(db, user); } catch (err) { console.error('[stream] sync', err.message); }
      try { await refresh(db, user, link); } catch (err) { console.error('[stream] refresh', err.message); }
      link = (await db.query('SELECT * FROM stream_links WHERE user_id = $1', [user.id])).rows[0];
    }
  }

  const games = (await db.query(
    `SELECT g.match_id, g.champion_id, g.win, g.lp_delta, g.queue_id, g.ended_at,
       (SELECT c.spin_type FROM challenges c WHERE c.user_id = g.user_id AND c.match_id = g.match_id AND c.status = 'completed' LIMIT 1) AS mark
     FROM stream_games g WHERE g.user_id = $1 AND g.counted AND g.ended_at >= $2 ORDER BY g.ended_at DESC`,
    [user.id, link.session_started_at])).rows;
  const { version } = await getCore();
  const score = ladderScore(link);
  return {
    player: {
      gameName: user.game_name, tagLine: user.tag_line,
      icon: user.profile_icon_id != null ? img.profileIcon(version, user.profile_icon_id) : null,
    },
    rank: score === null ? null : { tier: link.tier, division: APEX.includes(link.tier) ? null : link.division, lp: link.lp },
    games: games.slice(0, STREAM.gamesShown).map((g) => ({
      champion: g.champion_id, img: img.champion(version, g.champion_id), win: g.win, lp: g.lp_delta, mark: g.mark || null,
    })),
    session: {
      startedAt: link.session_started_at,
      wins: games.filter((g) => g.win).length,
      losses: games.filter((g) => !g.win).length,
      lp: score !== null && link.session_base_score !== null && link.session_base_score !== undefined ? score - link.session_base_score : null,
    },
    live,
    test: Boolean(user.is_test), // development test data: the overlay says so
    pollSeconds: STREAM.pollSeconds,
  };
}

/* ---------- DEVELOPMENT ONLY ---------- */
// Notes a made-up game for a test player's overlay (never on the live site; the overlay labels it as test data).
// opts: result 'win' | 'loss', champion (Data Dragon id), lp (points won or lost), queueId, matchId,
//   rank { tier, division, lp } – sets the standing before the game.
export async function devStreamGame(db, user, opts = {}) {
  if (isProd || !user.is_test) throw new HttpError(404, 'not_found');
  const link = (await db.query('SELECT * FROM stream_links WHERE user_id = $1', [user.id])).rows[0];
  if (!link) return null;
  const core = await getCore();
  const win = opts.result !== 'loss';
  const queueId = Number(opts.queueId) || STREAM.soloQueue;
  const champion = core.champions.find((c) => c.id === opts.champion) || core.champions[Math.floor(Math.random() * core.champions.length)];
  const given = opts.rank && ladderScore(opts.rank) !== null ? ladderScore(opts.rank) : null;
  const before = given ?? ladderScore(link) ?? ladderScore({ tier: 'GOLD', division: 'IV', lp: 37 });
  const ranked = queueId === STREAM.soloQueue;
  const asked = Math.abs(Math.round(Number(opts.lp)));
  const delta = ranked ? (win ? 1 : -1) * (asked >= 1 && asked <= 99 ? asked : (win ? 21 : 18)) : null;
  const after = fromScore(before + (delta || 0), String(opts.rank?.tier || link.tier || '').toUpperCase());
  const started = link.session_started_at || new Date();
  await noteGame(db, user.id, {
    matchId: String(opts.matchId || `DEV_STREAM_${Date.now()}_${Math.floor(Math.random() * 1e6)}`), queueId, championId: champion.id, win,
    endedAt: new Date(), lpDelta: delta,
  });
  await db.query(
    `UPDATE stream_links SET tier = $2, division = $3, lp = $4, base_score = $5,
       session_started_at = COALESCE(session_started_at, $6), session_base_score = COALESCE(session_base_score, $7),
       last_seen_at = COALESCE(last_seen_at, now()) WHERE user_id = $1`, // (a session of its own if the overlay was never open)
    [user.id, after.tier, after.division, after.lp, ladderScore(after), started, before]);
  return { champion: champion.id, win, lp: delta };
}
