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

// Evaluate one finished match against a challenge.
// outcome: irrelevant (ignore match, keep waiting) | needs_timeline | completed | failed
export function evaluate({ challenge, match, puuid, timeline = null, items = {}, rules = RULES }) {
  const info = match?.info;
  const p = findParticipant(match, puuid);
  if (!info || !p) return irrelevant('not_in_match');
  if (!rules.allowedQueues.includes(info.queueId)) return irrelevant('queue');
  const duration = gameDurationSeconds(info);
  if (duration < rules.minGameSeconds || p.gameEndedInEarlySurrender) return irrelevant('remake');
  const started = info.gameStartTimestamp || info.gameCreation;
  if (!started || started < new Date(challenge.created_at).getTime()) return irrelevant('before_spin');
  if (p.championId !== challenge.champion_key) return irrelevant('other_champion');

  const actualPos = p.teamPosition || p.individualPosition || '';
  const base = {
    matchId: match.metadata?.matchId || null,
    queueId: info.queueId,
    durationSeconds: duration,
    gameStart: started,
    kda: [p.kills || 0, p.deaths || 0, p.assists || 0],
    goldEarned: p.goldEarned || 0,
  };
  const checks = [
    { id: 'champion', ok: true },
    { id: 'position', ok: actualPos === challenge.position, data: { expected: challenge.position, actual: POSITIONS.includes(actualPos) ? actualPos : null } },
    { id: 'win', ok: Boolean(p.win) },
  ];

  if (challenge.spin_type === 'gold') {
    const b = challenge.build;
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
      if (!timeline) return { outcome: 'needs_timeline', checks, base };
      const a = analyzeBuild({ build: b, participant: p, timeline, items, rules });
      checks.push({ id: 'core', ok: a.coreOk, data: { required: a.data.required, completed: a.data.completed, partial: a.data.partial, extras: a.data.extras, score: a.data.score, minCore: a.data.minCore, gold: a.data.gold, items: a.data.core } });
      checks.push({ id: 'identity', ok: a.identityOk, data: { ratio: a.data.ratio, needed: rules.build.identityRatio, legendary: a.data.legendary } });
      checks.push({ id: 'order', ok: a.orderOk, data: { first: a.data.first } });
    }
  }

  return { outcome: checks.every((c) => c.ok) ? 'completed' : 'failed', checks, base };
}

export const pointsFor = (spinType, outcome, rules = RULES) =>
  (outcome === 'completed' ? (spinType === 'gold' ? rules.points.gold : rules.points.normal) : 0);
