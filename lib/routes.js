// API route table. Every handler receives a ctx and returns { status, body, cookies?, headers?, redirect? }.
import { timingSafeEqual } from 'node:crypto';
import { config, isProd, publicConfig, LOCALES, POSITIONS, RULES } from './config.js';
import { getDb } from './db.js';
import { HttpError, json, rateLimit } from './http.js';
import { getCore, getLocaleNames, img } from './ddragon.js';
import { getPools, resolveBuild, buildView, guideView, gameData } from './gamedata.js';
import { adminLogin, adminLogout, requireAdmin, adminData, savePools, saveFunbuilds, saveStdbuilds, resetOverride } from './admin.js';
import { runPatchCheck } from './patchcheck.js';
import { shareCode, readShare } from './share.js';
import { mapThemeInfo, runMapCheck, setMapMode, mapAdminView } from './maptheme.js';
import { rollSolo, rollTeam, rollPlan, rollRoles, rollTeamRoles, rollTeamPlans, freshGold, cleanExclude, narrowPools } from './spin.js';
import { goldFor, goldDoneOf } from './gold.js';
import { secureRandom } from './security.js';
import { withRiotPolicy, RIOT_POLICY } from './riot.js';
import { rsoLogin, rsoCallback, devLink, logout, requireUser } from './auth.js';
import {
  tryCreateChallenge, countGoldDrawn, openChallenge, syncUser, syncAll, abandon, challengeView,
  resolveChallenge, trackingAvailable,
} from './challenges.js';
import { evaluate } from './verify.js';
import { simulateMatch } from './devsim.js';
import {
  userStats, rankOf, leaderboard, collection, championDetail, publicProfile, updateSettings,
  exportData, deleteAccount, slugFor, currentSeason, seasonStanding, achievementsFor,
} from './community.js';
import { friendsOverview, sendRequest, respondRequest, cancelRequest, removeFriend, incomingCount } from './friends.js';
import { linkStatus, createLink, revokeLink, overlay, devStreamGame } from './stream.js';
import { createRoom, joinRoom, leaveRoom, kickMember, setRoomSize, spinRoom, roomView, roomPulse } from './rooms.js';

const CACHE_STATIC = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Without a secret, cron only runs in development.
function cronAuthorized(header) {
  if (!config.cronSecret) return !isProd;
  const a = Buffer.from(String(header || ''));
  const b = Buffer.from(`Bearer ${config.cronSecret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function championOut(champ, lang) {
  const names = await getLocaleNames(lang);
  const { version } = await getCore();
  return { id: champ.id, key: champ.key, name: names.champions[champ.id] || champ.name, img: img.champion(version, champ.id) };
}

// Pools and fun builds in effect (admin version if saved). Without a database the files in data/ are used.
async function currentGameData() {
  try { return await gameData(await getDb()); } catch { return gameData(null); }
}

// A challenge (or a roll) with the standard build of each of its picks: the champion's and, with Plan B, the
// alternatives'.
function withGuides(view, gd, core, names) {
  if (!view || !view.champion) return view; // (a "Role only" challenge names no champion: nothing to look up)
  const guide = (v) => ({ ...v, guide: guideView(gd, core, names, { championId: v.champion.id, position: v.position, spinType: v.spinType }) });
  return { ...guide(view), plan: (view.plan || []).map(guide) };
}

async function mePayload(ctx, user, { sync = true, manual = false } = {}) {
  const db = await getDb();
  let syncInfo = {};
  if (sync) {
    try { syncInfo = await syncUser(db, user, { manual }); }
    catch (err) { console.error('[sync]', err.message); syncInfo = { error: err.status === 429 ? 'riot_rate_limited' : 'sync_failed' }; }
  }
  const fresh = (await db.query('SELECT * FROM users WHERE id = $1', [user.id])).rows[0];
  const core = await getCore();
  const { version } = core;
  const names = await getLocaleNames(ctx.lang);
  const gd = await currentGameData();
  // a challenge as the browser gets it, with the operator's standard build as a tip (normal spins)
  const challengeOut = (row) => withGuides(challengeView(row, names, version), gd, core, names);
  const stats = await userStats(db, fresh.id);
  const rank = fresh.public_profile ? await rankOf(db, fresh.id) : null;
  const season = await currentSeason(db);
  const standing = await seasonStanding(db, fresh, season.id);
  const achievements = (await achievementsFor(db, fresh.id)).filter((a) => a.unlocked).map((a) => a.id);
  const friendRequests = await incomingCount(db, fresh.id);
  const open = await openChallenge(db, fresh.id);
  const recent = open ? null : (await db.query(
    `SELECT * FROM challenges WHERE user_id = $1 AND status IN ('completed', 'failed', 'expired')
     AND resolved_at > now() - interval '48 hours' ORDER BY resolved_at DESC LIMIT 1`, [fresh.id])).rows[0];
  // Was this completion the first unlock of the champion (colour) or its first Gold?
  let unlock = null;
  if (recent?.status === 'completed' && recent.champion_id) { // (a "Role only" win unlocks no champion)
    const prev = (await db.query(
      `SELECT COUNT(*)::int AS any, COUNT(*) FILTER (WHERE spin_type = 'gold')::int AS gold FROM challenges
       WHERE user_id = $1 AND champion_id = $2 AND status = 'completed' AND resolved_at < $3`,
      [fresh.id, recent.champion_id, recent.resolved_at])).rows[0];
    if (recent.spin_type === 'gold' && prev.gold === 0) unlock = 'gold';
    else if (prev.any === 0) unlock = 'normal';
  }
  return {
    user: {
      gameName: fresh.game_name, tagLine: fresh.tag_line, slug: slugFor(fresh),
      icon: fresh.profile_icon_id != null ? img.profileIcon(version, fresh.profile_icon_id) : null,
      platform: fresh.platform, publicProfile: fresh.public_profile, publicHistory: fresh.public_history,
      isTest: fresh.is_test, trackingAvailable: trackingAvailable(fresh),
    },
    stats, rank,
    season: { id: season.id, endsAt: season.endsAt, points: standing.points, rank: standing.rank },
    achievements,
    friendRequests,
    goldTracker: { drawn: fresh.gold_spins_drawn, completed: stats.goldWins },
    challenge: challengeOut(open),
    recent: recent ? { ...challengeOut(recent), unlock } : null,
    cooldownUntil: fresh.next_scored_spin_at && new Date(fresh.next_scored_spin_at) > new Date() ? fresh.next_scored_spin_at : null,
    sync: { reason: syncInfo.reason || null, error: syncInfo.error || null },
  };
}

const routes = [
  ['GET', 'config', async () => {
    // The map theme comes from the database (admin choice, game-file check); without one the calendar decides.
    const map = await getDb().then((db) => mapThemeInfo(db)).catch(() => mapThemeInfo(null));
    return json({ ...publicConfig(), mapTheme: map.theme }, 200, { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300' } });
  }],

  ['GET', 'static', async (ctx) => {
    const core = await getCore();
    const names = await getLocaleNames(ctx.lang);
    const gd = await currentGameData();
    const pools = getPools(core, gd.pools, gd.key);
    return json({
      version: core.version,
      positions: POSITIONS,
      champions: core.champions.map((c) => ({ id: c.id, key: c.key, name: names.champions[c.id] || c.name, title: names.titles?.[c.id] || '', tags: c.tags || [] })),
      pools: Object.fromEntries(POSITIONS.map((p) => [p, pools[p].map((c) => c.id)])),
    }, 200, { headers: { 'Cache-Control': CACHE_STATIC } });
  }],

  ['POST', 'spin', async (ctx) => {
    rateLimit(`spin:${ctx.ip}`, 40, 60_000);
    const core = await getCore();
    const gd = await currentGameData();
    // The visitor's own pool: champions they took out are left out of this roll (see spin.js). The list is used for
    // this roll and kept nowhere.
    const exclude = cleanExclude(ctx.body.exclude, core);
    const pools = narrowPools(getPools(core, gd.pools, gd.key), exclude);
    const names = await getLocaleNames(ctx.lang);
    const view = (champ) => ({ id: champ.id, key: champ.key, name: names.champions[champ.id] || champ.name, img: img.champion(core.version, champ.id) });

    // One pick as the browser gets it: the roll itself, or one of the alternatives that come with "2nd Role".
    // gold: which Fun Builds are left for the player (see gold.js); without an account, all of them.
    const anyGold = goldFor(gd.funbuilds, null);
    const fun = (spinType, champion, position, gold = anyGold) => (spinType === 'gold' ? resolveBuild(gold.pick(champion, position, secureRandom), position, core) : null);
    const pickOut = (x, spinType) => ({
      position: x.position, spinType, champion: view(x.champion), build: buildView(x.build, names, core.version),
      share: shareCode({ championId: x.champion.id, position: x.position, spinType, build: x.build }),
    });

    if (ctx.body.mode === 'team') {
      // Roles only (the team's choice): no champions, nothing to play for.
      if (ctx.body.roleOnly) {
        return json({
          mode: 'team', roleOnly: true, practice: { reason: 'role_only' },
          slots: rollTeamRoles({ pools, size: Number(ctx.body.size), positions: ctx.body.positions, second: Boolean(ctx.body.planB), rng: secureRandom }),
        });
      }
      const slots = rollTeam({ pools, size: Number(ctx.body.size), rng: secureRandom, positions: ctx.body.positions });
      // "2nd Role" for a duo: each of the two gets a second role and reserves
      const plans = ctx.body.planB && slots.length === 2 ? rollTeamPlans({ pools, positions: ctx.body.positions, slots, rng: secureRandom }) : [];
      return json({
        mode: 'team',
        practice: { reason: 'local_team' },
        slots: slots.map((s, i) => withGuides({
          seat: s.seat, ...pickOut({ ...s, build: fun(s.spinType, s.champion, s.position) }, s.spinType),
          plan: (plans[i] || []).map((a) => ({ slot: a.slot, ...pickOut({ ...a, build: fun(s.spinType, a.champion, a.position) }, s.spinType) })),
        }, gd, core, names)),
      });
    }

    // A role only (the player's choice): no champion. For a linked player it is a small challenge all the same:
    // a win on the rolled role (with "2nd Role": on either of the two) brings RULES.points.role. Only a roll from
    // enough roles counts (RULES.roleOnlyMinRoles): from fewer, the role is partly the player's own choice.
    if (ctx.body.roleOnly) {
      const spin = rollRoles({ pools, positions: ctx.body.positions, second: Boolean(ctx.body.planB), rng: secureRandom });
      const user = await ctx.user();
      let practice = { reason: 'not_linked' };
      let challenge = null;
      if (user) {
        const wanted = Array.isArray(ctx.body.positions) ? new Set(ctx.body.positions.filter((x) => POSITIONS.includes(x))).size : 0;
        if ((wanted || POSITIONS.length) < RULES.roleOnlyMinRoles) practice = { reason: 'role_pool', needed: RULES.roleOnlyMinRoles };
        else {
          const r = await tryCreateChallenge(await getDb(), user, {
            roll: { spinType: 'role', position: spin.position }, build: null, alts: spin.second ? [{ slot: 'b', position: spin.second }] : null,
          });
          if (r.challenge) { challenge = challengeView(r.challenge, names, core.version); practice = null; }
          else practice = r.practice;
        }
      }
      return json({ mode: 'solo', roleOnly: true, spin, scored: Boolean(challenge), practice, challenge });
    }

    const rolled = rollSolo({ pools, positions: ctx.body.positions, rng: secureRandom });
    const user = await ctx.user();
    const db = user ? await getDb() : null;
    // A Gold Spin for a linked player: a Fun Build they have won already does not come again. The roll stays gold
    // (the chance of Gold is untouched); the champion is one that still has a Fun Build left for this player.
    const mine = user && rolled.spinType === 'gold' ? goldFor(gd.funbuilds, (await goldDoneOf(db, [user.id])).get(user.id)) : null;
    const gold = mine || anyGold;
    const roll = mine ? freshGold({ roll: rolled, pools, open: mine.open, rng: secureRandom }) : rolled;
    // "2nd Role" (the player's choice): a second role and reserve champions, rolled here like the roll itself.
    // A Gold Spin is gold for all of them: each comes with its own Fun Build.
    const build = fun(roll.spinType, roll.champion, roll.position, gold);
    const alts = (ctx.body.planB ? rollPlan({ pools, positions: ctx.body.positions, main: roll, rng: secureRandom, prefer: mine?.open || null }) : [])
      .map((a) => ({ ...a, build: fun(roll.spinType, a.champion, a.position, gold) }));
    let challenge = null;
    let practice = { reason: 'not_linked' };
    if (user) {
      if (roll.spinType === 'gold') await countGoldDrawn(db, user.id);
      // A roll from a narrowed pool is a practice roll (RULES.ownPoolScored): the champion was partly the player's
      // choice, and points are for what the full pool brings.
      const r = exclude && !RULES.ownPoolScored ? { practice: { reason: 'own_pool' } } : await tryCreateChallenge(db, user, { roll, build, alts });
      if (r.challenge) { challenge = withGuides(challengeView(r.challenge, names, core.version), gd, core, names); practice = null; }
      else practice = r.practice;
    }
    return json({
      mode: 'solo',
      spin: withGuides({ ...pickOut({ ...roll, build }, roll.spinType), plan: alts.map((a) => ({ slot: a.slot, ...pickOut(a, roll.spinType) })) }, gd, core, names),
      scored: Boolean(challenge), practice, challenge,
    });
  }],

  // A shared build link (/b/<code>): shows the build only; never a challenge or points.
  ['GET', 'build/:code', async (ctx) => {
    rateLimit(`build:${ctx.ip}`, 60, 60_000);
    const core = await getCore();
    const names = await getLocaleNames(ctx.lang);
    const s = readShare(ctx.params.code, core);
    const gd = await currentGameData();
    return json({
      spin: {
        position: s.position, spinType: s.spinType, share: ctx.params.code,
        guide: guideView(gd, core, names, { championId: s.champion.id, position: s.position, spinType: s.spinType }),
        champion: { id: s.champion.id, key: s.champion.key, name: names.champions[s.champion.id] || s.champion.name, img: img.champion(core.version, s.champion.id) },
        build: buildView(s.build, names, core.version),
      },
    });
  }],

  ['GET', 'me', async (ctx) => {
    const user = await ctx.user();
    if (!user) return json({ user: null });
    return json(await mePayload(ctx, user));
  }],

  ['POST', 'challenges/refresh', async (ctx) => {
    const user = await requireUser(ctx);
    rateLimit(`refresh:${user.id}`, 6, 60_000);
    return json(await mePayload(ctx, user, { manual: true }));
  }],

  ['POST', 'challenges/abandon', async (ctx) => {
    const user = await requireUser(ctx);
    const db = await getDb();
    // A game that is already played decides the challenge first: a loss stays a loss and cannot be given up.
    // So the check runs now in any case (no throttle), and giving up waits while it cannot be done: Riot did not
    // answer, or a game that was played is not out at Riot yet.
    const before = await openChallenge(db, user.id);
    if (before) {
      let check;
      try { check = await syncUser(db, user, { force: true }); } catch (err) {
        console.error('[sync]', err.message);
        throw new HttpError(503, 'riot_unavailable', 'The games could not be checked. Try again shortly.');
      }
      if (check.pending) throw new HttpError(409, 'match_pending', 'A game is still being published by Riot. Try again in a few minutes.');
    }
    const decided = before && !(await openChallenge(db, user.id));
    if (!decided) await abandon(db, user);
    return json(await mePayload(ctx, user, { sync: false }));
  }],

  ['PATCH', 'me/settings', async (ctx) => {
    const user = await requireUser(ctx);
    await updateSettings(await getDb(), user, ctx.body);
    return json(await mePayload(ctx, user, { sync: false }));
  }],

  ['GET', 'me/export', async (ctx) => {
    const user = await requireUser(ctx);
    const data = await exportData(await getDb(), user);
    return json(data, 200, { headers: { 'Content-Disposition': 'attachment; filename="leagueslots-data.json"' } });
  }],

  ['DELETE', 'me', async (ctx) => {
    const user = await requireUser(ctx);
    await deleteAccount(await getDb(), user);
    return logout(ctx);
  }],

  // Streamer mode: the player's secret link for the stream overlay (see stream.js).
  ['GET', 'me/stream', async (ctx) => json(await linkStatus(await getDb(), await requireUser(ctx)))],
  ['POST', 'me/stream', async (ctx) => {
    const user = await requireUser(ctx);
    rateLimit(`streamlink:${user.id}`, 10, 60 * 60_000);
    return json(await createLink(await getDb(), user));
  }],
  ['DELETE', 'me/stream', async (ctx) => json(await revokeLink(await getDb(), await requireUser(ctx)))],
  // What the overlay shows. No sign-in: the link is the key.
  ['GET', 'overlay/:token', async (ctx) => {
    rateLimit(`overlay:${ctx.ip}`, 30, 60_000);
    return json(await overlay(await getDb(), ctx.params.token));
  }],

  ['GET', 'collection', async (ctx) => {
    const user = await ctx.user();
    const db = user ? await getDb() : null;
    const data = await collection(db, user?.id || null, ctx.lang);
    return json({ ...data, guest: !user });
  }],

  ['GET', 'collection/:id', async (ctx) => {
    const user = await requireUser(ctx);
    return json(await championDetail(await getDb(), user.id, ctx.params.id, ctx.lang));
  }],

  ['GET', 'leaderboard', async (ctx) => {
    const user = await ctx.user();
    const period = ctx.query.period === 'season' ? 'season' : 'all';
    const group = ctx.query.group === 'friends' ? 'friends' : 'global';
    return json(await leaderboard(await getDb(), user, ctx.lang, { period, group, season: ctx.query.season || null }));
  }],

  ['GET', 'friends', async (ctx) => {
    const user = await requireUser(ctx);
    return json(await friendsOverview(await getDb(), user));
  }],
  ['POST', 'friends/requests', async (ctx) => {
    const user = await requireUser(ctx);
    return json(await sendRequest(await getDb(), user, { riotId: ctx.body.riotId, slug: ctx.body.slug }));
  }],
  ['POST', 'friends/requests/:slug/accept', async (ctx) => json(await respondRequest(await getDb(), await requireUser(ctx), ctx.params.slug, true))],
  ['POST', 'friends/requests/:slug/decline', async (ctx) => json(await respondRequest(await getDb(), await requireUser(ctx), ctx.params.slug, false))],
  ['DELETE', 'friends/requests/:slug', async (ctx) => json(await cancelRequest(await getDb(), await requireUser(ctx), ctx.params.slug))],
  ['DELETE', 'friends/:slug', async (ctx) => json(await removeFriend(await getDb(), await requireUser(ctx), ctx.params.slug))],

  ['GET', 'profile/:slug', async (ctx) => {
    const user = await ctx.user();
    return json(await publicProfile(await getDb(), ctx.params.slug, user, ctx.lang));
  }],

  ['GET', 'auth/login', (ctx) => rsoLogin(ctx)],
  ['GET', 'auth/callback', (ctx) => rsoCallback(ctx)],
  ['POST', 'auth/logout', (ctx) => logout(ctx)],
  ['POST', 'auth/dev-link', (ctx) => { rateLimit(`devlink:${ctx.ip}`, 10, 60_000); return devLink(ctx); }],

  // DEVELOPMENT ONLY: simulate a finished match for the open challenge through the real verifier.
  ['POST', 'dev/simulate', async (ctx) => {
    if (isProd) throw new HttpError(404, 'not_found');
    const user = await requireUser(ctx);
    const db = await getDb();
    const ch = await openChallenge(db, user.id);
    if (!ch) throw new HttpError(409, 'no_open_challenge');
    const core = await getCore();
    const { match, timeline } = simulateMatch({ challenge: ch, user, core, opts: ctx.body });
    const ev = evaluate({ challenge: ch, match, puuid: user.puuid, timeline, items: core.items });
    if (ev.outcome === 'completed' || ev.outcome === 'failed') {
      const done = await resolveChallenge(db, ch, match.metadata.matchId, ev);
      // with streamer mode on, the made-up game shows in the test player's overlay too
      if (user.is_test) await devStreamGame(db, user, { matchId: match.metadata.matchId, champion: done?.champion_id || 'Garen', result: ev.outcome === 'completed' ? 'win' : 'loss' });
    }
    return json(await mePayload(ctx, user, { sync: false }));
  }],

  // DEVELOPMENT ONLY: a made-up game for the test player's stream overlay.
  ['POST', 'dev/stream-game', async (ctx) => {
    if (isProd) throw new HttpError(404, 'not_found');
    const user = await requireUser(ctx);
    const game = await devStreamGame(await getDb(), user, ctx.body);
    if (!game) throw new HttpError(409, 'no_stream_link');
    return json(game);
  }],

  ['POST', 'admin/login', (ctx) => adminLogin(ctx)],
  ['POST', 'admin/logout', () => adminLogout()],
  ['GET', 'admin/data', async (ctx) => { requireAdmin(ctx); return json(await adminData(await getDb())); }],
  ['PUT', 'admin/pools', async (ctx) => { requireAdmin(ctx); return json(await savePools(await getDb(), ctx.body.pools)); }],
  ['PUT', 'admin/funbuilds', async (ctx) => { requireAdmin(ctx); return json(await saveFunbuilds(await getDb(), ctx.body.funbuilds)); }],
  ['PUT', 'admin/stdbuilds', async (ctx) => { requireAdmin(ctx); return json(await saveStdbuilds(await getDb(), ctx.body.changes)); }],
  ['DELETE', 'admin/overrides/:key', async (ctx) => { requireAdmin(ctx); return json(await resetOverride(await getDb(), ctx.params.key)); }],
  ['POST', 'admin/patch-check', async (ctx) => {
    requireAdmin(ctx);
    const db = await getDb();
    const result = await runPatchCheck(db);
    await runMapCheck(db, { force: true });
    return json({ ...result, map: await mapAdminView(db) });
  }],
  ['PUT', 'admin/map-theme', async (ctx) => {
    requireAdmin(ctx);
    const db = await getDb();
    await setMapMode(db, String(ctx.body.mode || ''));
    return json(await mapAdminView(db));
  }],
  ['GET', 'cron/patch-check', async (ctx) => {
    if (!cronAuthorized(ctx.headers.authorization)) throw new HttpError(401, 'unauthorized');
    const db = await getDb();
    const result = await runPatchCheck(db, { notify: true });
    await runMapCheck(db, { force: true, notify: true }).catch((err) => console.error('[map-check]', err.message));
    return json(result);
  }],

  ['GET', 'cron/sync', async (ctx) => {
    if (!cronAuthorized(ctx.headers.authorization)) throw new HttpError(401, 'unauthorized');
    const db = await getDb();
    // (the daily job may wait a little for Riot, within its own time limit)
    const result = await withRiotPolicy(RIOT_POLICY.cron, () => syncAll(db));
    // Daily during the holiday weeks: is the winter map (still) in the game?
    await runMapCheck(db, { notify: true }).catch((err) => console.error('[map-check]', err.message));
    return json(result);
  }],

  ['POST', 'rooms', async (ctx) => {
    rateLimit(`room:${ctx.ip}`, 10, 60 * 60_000);
    const user = await ctx.user();
    return json(await createRoom(await getDb(), { displayName: ctx.body.displayName, size: ctx.body.size, user }));
  }],
  ['GET', 'rooms/:code', async (ctx) => json(await roomView(await getDb(), ctx.params.code, ctx.roomToken, ctx.lang))],
  // The small shared signal for idle pages: the same for every member, so the CDN answers most of these.
  ['GET', 'rooms/:code/pulse', async (ctx) => {
    rateLimit(`pulse:${ctx.ip}`, 60, 60_000);
    return json(await roomPulse(await getDb(), ctx.params.code), 200, { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=8' } });
  }],
  ['POST', 'rooms/:code/join', async (ctx) => {
    rateLimit(`join:${ctx.ip}`, 20, 60_000);
    const user = await ctx.user();
    return json(await joinRoom(await getDb(), ctx.params.code, { displayName: ctx.body.displayName, user, token: ctx.roomToken }));
  }],
  ['POST', 'rooms/:code/leave', async (ctx) => json(await leaveRoom(await getDb(), ctx.params.code, ctx.roomToken))],
  // (the host only: takes another member out of the room)
  ['POST', 'rooms/:code/kick', async (ctx) => {
    rateLimit(`kick:${ctx.ip}`, 30, 60_000);
    return json(await kickMember(await getDb(), ctx.params.code, ctx.roomToken, { seat: ctx.body.seat, name: ctx.body.name }));
  }],
  ['POST', 'rooms/:code/size', async (ctx) => json(await setRoomSize(await getDb(), ctx.params.code, ctx.roomToken, ctx.body.size))],
  ['POST', 'rooms/:code/spin', async (ctx) => {
    rateLimit(`roomspin:${ctx.params.code}`, 12, 60_000);
    return json(await spinRoom(await getDb(), ctx.params.code, ctx.roomToken, ctx.body.positions, { planB: Boolean(ctx.body.planB), roleOnly: Boolean(ctx.body.roleOnly) }));
  }],
].map(([method, pattern, handler]) => ({ method, parts: pattern.split('/'), handler }));

export function matchRoute(method, path) {
  const parts = path.split('/').filter(Boolean);
  let methodMismatch = false;
  for (const r of routes) {
    if (r.parts.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      if (r.parts[i].startsWith(':')) {
        // (an address with a broken % escape names nothing)
        try { params[r.parts[i].slice(1)] = decodeURIComponent(parts[i]); } catch { ok = false; break; }
      } else if (r.parts[i] !== parts[i]) { ok = false; break; }
    }
    if (!ok) continue;
    if (r.method !== method) { methodMismatch = true; continue; }
    return { handler: r.handler, params };
  }
  return methodMismatch ? { methodNotAllowed: true } : null;
}

export const pickLang = (value) => (LOCALES[String(value || '').slice(0, 2)] ? String(value).slice(0, 2) : 'en');
