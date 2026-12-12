// Match verification. Pure functions: (challenge, match-v5, timeline-v5) -> transparent report.
import { RULES, POSITIONS } from './config.js';

const irrelevant = (reason) => ({ outcome: 'irrelevant', reason, checks: [] });

// match-v5: gameDuration is in seconds when gameEndTimestamp exists, in milliseconds in older payloads.
export function gameDurationSeconds(info) {
  if (!info) return 0;
  return info.gameEndTimestamp ? info.gameDuration : Math.round(info.gameDuration / 1000);
}

export const findParticipant = (match, puuid) => match?.info?.participants?.find((p) => p.puuid === puuid) || null;

// Purchase history from the timeline. Undone purchases are removed; sold items stay "bought".
export function purchaseHistory(timeline, participantId) {
  const events = [];
  for (const frame of timeline?.info?.frames || []) {
    for (const e of frame.events || []) {
      if (e.participantId === participantId && (e.type === 'ITEM_PURCHASED' || e.type === 'ITEM_SOLD' || e.type === 'ITEM_UNDO')) events.push(e);
    }
  }
  events.sort((a, b) => a.timestamp - b.timestamp);
  const purchases = [];
  const sold = [];
  const removeLast = (list, itemId) => {
    for (let i = list.length - 1; i >= 0; i--) if (list[i].itemId === itemId) { list.splice(i, 1); return; }
  };
  for (const e of events) {
    if (e.type === 'ITEM_PURCHASED') purchases.push({ itemId: e.itemId, ts: e.timestamp });
    else if (e.type === 'ITEM_SOLD') sold.push({ itemId: e.itemId, ts: e.timestamp });
    else if (e.type === 'ITEM_UNDO') {
      if (e.beforeId) removeLast(purchases, e.beforeId); // undid a purchase
      if (e.afterId) removeLast(sold, e.afterId);        // undid a sale
    }
  }
  return { purchases, sold };
}

export function analyzeBuild({ build, participant, timeline, items, rules = RULES }) {
  const { purchases, sold } = purchaseHistory(timeline, participant.participantId);
  const finalInv = [0, 1, 2, 3, 4, 5, 6].map((i) => participant[`item${i}`]).filter((id) => id > 0);
  const owned = new Set([...purchases.map((x) => x.itemId), ...finalInv]);
  const idsOf = (list) => new Set(list.flatMap((x) => x.ids));
  const buildIds = new Set([...idsOf(build.core), ...idsOf(build.optional), ...idsOf(build.situational)]);

  const core = build.core.map((c) => {
    if (c.ids.some((id) => owned.has(id))) return { name: c.name, id: c.ids[0], done: true, progress: 1 };
    const comps = new Set(c.ids.flatMap((id) => items[id]?.components || []));
    const compGold = finalInv.filter((id) => comps.has(id)).reduce((s, id) => s + (items[id]?.gold || 0), 0);
    return { name: c.name, id: c.ids[0], done: false, progress: c.gold ? Math.min(0.99, compGold / c.gold) : 0 };
  });
  const completed = core.filter((c) => c.done).length;
  const partial = core.filter((c) => !c.done && c.progress >= 0.5).length;
  const extras = [...build.optional, ...build.situational].filter((it) => it.ids.some((id) => owned.has(id))).length;

  const gold = participant.goldEarned || 0;
  const avgCore = build.core.length ? build.core.reduce((s, c) => s + c.gold, 0) / build.core.length : 3000;
  const affordable = Math.floor(Math.max(0, gold - rules.build.reservedGold) / avgCore);
  const required = Math.max(build.minCore, Math.min(build.core.length, affordable));
  const score = completed + 0.5 * partial + 0.5 * extras;
  // One half-built core item may stand in for the last missing one (game ended before it was finished).
  const coreOk = completed >= build.minCore && score + 0.5 >= required;

  const legendary = [];
  for (const id of [...purchases.map((x) => x.itemId), ...finalInv]) {
    if (items[id]?.isLegendary && !legendary.includes(id)) legendary.push(id);
  }
  const inBuild = legendary.filter((id) => buildIds.has(id)).length;
  const ratio = legendary.length ? inBuild / legendary.length : 0;
  const identityOk = legendary.length > 0 && ratio >= rules.build.identityRatio;
  const first = legendary.length ? legendary[0] : null;
  const orderOk = first !== null && buildIds.has(first);

  return {
    coreOk, identityOk, orderOk,
    data: {
      gold, required, completed, partial, extras, score, minCore: build.minCore, core,
      legendary: legendary.map((id) => ({ id, name: items[id]?.name || String(id), inBuild: buildIds.has(id), sold: sold.some((s) => s.itemId === id) })),
      ratio: Math.round(ratio * 100) / 100,
      first: first === null ? null : { id: first, name: items[first]?.name || String(first) },
    },
  };
}

// What a challenge may be played with: its champion (slot 'a') and, with Plan B, the alternatives.
//   b   the second role with its own champion: counts when that role was played;
//   a2  the reserve of the first role, b2 the reserve of the second: count only when the champion they stand in
//       for could not be played in that game (see unavailable).
export function picksOf(challenge) {
  const main = {
    slot: 'a', position: challenge.position, build: challenge.build || null,
    champion: { id: challenge.champion_id, key: challenge.champion_key, name: challenge.champion_name },
  };
  const alts = Array.isArray(challenge.alts) ? challenge.alts.filter((a) => a && a.champion && a.slot !== 'a') : [];
  return [main, ...alts.map((a) => ({ slot: a.slot, position: a.position, build: a.build || null, champion: a.champion }))];
}

// The roles of a "Role only" challenge: the rolled one and, with "2nd Role", the second.
export function rolesOf(challenge) {
  const second = (Array.isArray(challenge.alts) ? challenge.alts : []).find((a) => a && a.slot === 'b' && !a.champion)?.position;
  return [challenge.position, ...(second ? [second] : [])];
}

// Queues with a draft: nobody can pick a champion that somebody else in the game has, on either team.
const DRAFT_QUEUES = [400, 420, 440];

// Why a champion could not be played in this game: 'banned' (by either team), 'taken' (somebody else played it:
// a team mate in any queue, an opponent only where there is a draft), or null (it was free).
// (Match data with parts missing never opens a reserve: no ban list means no ban, and without team numbers
// nobody counts as a team mate.)
export function unavailable(info, championKey, puuid) {
  if ((info.teams || []).some((team) => (team?.bans || []).some((b) => b?.championId === championKey))) return 'banned';
  const players = (info.participants || []).filter(Boolean);
  const me = players.find((x) => x.puuid === puuid);
  const draft = DRAFT_QUEUES.includes(info.queueId);
  const mate = (x) => me?.teamId != null && x.teamId === me.teamId;
  return players.some((x) => x.puuid !== puuid && x.championId === championKey && (draft || mate(x))) ? 'taken' : null;
}

// Evaluate one finished match against a challenge.
// outcome: irrelevant (ignore match, keep waiting) | needs_timeline | completed | failed
// pick: what was played, { slot, why } – why a reserve counted ('banned' | 'taken'), else null.
export function evaluate({ challenge, match, puuid, timeline = null, items = {}, rules = RULES }) {
  const info = match?.info;
  const p = findParticipant(match, puuid);
  if (!info || !p) return irrelevant('not_in_match');
  if (!rules.allowedQueues.includes(info.queueId)) return irrelevant('queue');
  const duration = gameDurationSeconds(info);
  if (duration < rules.minGameSeconds || p.gameEndedInEarlySurrender) return irrelevant('remake');
  const started = info.gameStartTimestamp || info.gameCreation;
  if (!started || started < new Date(challenge.created_at).getTime()) return irrelevant('before_spin');
  // (a game counts when it began before the challenge ran out, whenever it is looked at)
  if (challenge.expires_at && started > new Date(challenge.expires_at).getTime()) return irrelevant('after_deadline');
  const actualPos = p.teamPosition || p.individualPosition || '';
  const base = {
    matchId: match.metadata?.matchId || null,
    queueId: info.queueId,
    durationSeconds: duration,
    gameStart: started,
    kda: [p.kills || 0, p.deaths || 0, p.assists || 0],
    goldEarned: p.goldEarned || 0,
  };
  // "Role only": there is no champion to tell the challenge's game by. It is the first game on the rolled role
  // (or, with "2nd Role", on the second one): won, the challenge is done; lost, it is over. A game on another
  // role is ignored like a game on another champion is for the others, and so is one whose role Riot does not
  // name (it computes the role from how the game went, and now and then leaves it empty).
  if (challenge.spin_type === 'role') {
    if (!POSITIONS.includes(actualPos)) return irrelevant('position_unknown');
    const roles = rolesOf(challenge);
    const at = roles.indexOf(actualPos);
    if (at < 0) return irrelevant('other_position');
    const checks = [
      { id: 'position', ok: true, data: { expected: actualPos, actual: actualPos } },
      { id: 'win', ok: Boolean(p.win) },
    ];
    return { outcome: p.win ? 'completed' : 'failed', checks, base: { ...base, championKey: p.championId ?? null }, pick: { slot: at === 0 ? 'a' : 'b', why: null } };
  }
  const picks = picksOf(challenge);
  const played = picks.find((x) => x.champion.key === p.championId);
  if (!played) return irrelevant('other_champion');
  // A reserve stands in for the first champion of its role. Played although that one was free, the game is not
  // the challenge's game: it is ignored like a game on any other champion.
  let why = null;
  if (played.slot === 'a2' || played.slot === 'b2') {
    const first = picks.find((x) => x.slot === played.slot[0]);
    why = first ? unavailable(info, first.champion.key, puuid) : null;
    if (!why) return irrelevant('reserve_not_needed');
  }
  const pick = { slot: played.slot, why };

  const checks = [
    { id: 'champion', ok: true },
    { id: 'position', ok: actualPos === played.position, data: { expected: played.position, actual: POSITIONS.includes(actualPos) ? actualPos : null } },
    { id: 'win', ok: Boolean(p.win) },
  ];

  if (challenge.spin_type === 'gold' && played.build) {
    const b = played.build;
    const have = [p.summoner1Id, p.summoner2Id];
    checks.push({ id: 'spells', ok: b.spells.every((s) => have.includes(s.key)), data: { required: b.spells.map((s) => s.key), actual: have } });
    const styles = p.perks?.styles || [];
    const primary = styles.find((s) => s.description === 'primaryStyle') || styles[0];
    const sub = styles.find((s) => s.description === 'subStyle') || styles[1];
    const keystone = primary?.selections?.[0]?.perk ?? null;
    checks.push({ id: 'keystone', ok: !b.keystone || keystone === b.keystone.id, data: { required: b.keystone?.id ?? null, actual: keystone } });
    checks.push({ id: 'secondary', ok: !b.secondaryStyle || sub?.style === b.secondaryStyle.id, data: { required: b.secondaryStyle?.id ?? null, actual: sub?.style ?? null } });

    // Lost games or wrong spells/runes fail without downloading the (large) timeline.
    if (checks.every((c) => c.ok)) {
      if (!timeline) return { outcome: 'needs_timeline', checks, base, pick };
      const a = analyzeBuild({ build: b, participant: p, timeline, items, rules });
      checks.push({ id: 'core', ok: a.coreOk, data: { required: a.data.required, completed: a.data.completed, partial: a.data.partial, extras: a.data.extras, score: a.data.score, minCore: a.data.minCore, gold: a.data.gold, items: a.data.core } });
      checks.push({ id: 'identity', ok: a.identityOk, data: { ratio: a.data.ratio, needed: rules.build.identityRatio, legendary: a.data.legendary } });
      checks.push({ id: 'order', ok: a.orderOk, data: { first: a.data.first } });
    }
  }

  return { outcome: checks.every((c) => c.ok) ? 'completed' : 'failed', checks, base, pick };
}

export const pointsFor = (spinType, outcome, rules = RULES) =>
  (outcome === 'completed' ? (rules.points[spinType] ?? rules.points.normal) : 0);
