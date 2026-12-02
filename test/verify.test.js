// Match verification: normal challenges, Gold Spin fun builds, ignored matches.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { getCore } from '../lib/ddragon.js';
import { rawBuildFor, resolveBuild } from '../lib/gamedata.js';
import { evaluate, pointsFor, purchaseHistory, picksOf } from '../lib/verify.js';
import { participant, match, timeline } from './helpers.js';

const PUUID = 'PUUID-VERIFY';
let core;
let teemo;
let build;

const createdAt = () => new Date(Date.now() - 60_000).toISOString();
const normalChallenge = (champ, position) => ({
  spin_type: 'normal', champion_id: champ.id, champion_key: champ.key, position, created_at: createdAt(), build: null,
});
const goldChallenge = () => ({
  spin_type: 'gold', champion_id: teemo.id, champion_key: teemo.key, position: 'TOP', created_at: createdAt(), build,
});
// A participant that follows the Gold Spin build's spells and runes.
const goldPlayer = (extra) => participant({
  puuid: PUUID, championKey: teemo.key, position: 'TOP',
  spells: build.spells.map((s) => s.key), keystone: build.keystone.id, primaryStyle: build.keystone.styleId,
  subStyle: build.secondaryStyle.id, ...extra,
});
const coreId = (i) => build.core[i].ids[0];
const nonBuildLegendaries = () => {
  const ids = new Set([...build.core, ...build.optional, ...build.situational].flatMap((x) => x.ids));
  return Object.values(core.items).filter((it) => it.isLegendary && !ids.has(it.id) && it.gold >= 2800).map((it) => it.id);
};
const check = (ev, id) => ev.checks.find((c) => c.id === id);

before(async () => {
  core = await getCore();
  teemo = core.championById.get('Teemo');
  build = resolveBuild(rawBuildFor(teemo), 'TOP', core);
});

describe('build snapshot', () => {
  test('curated Teemo build resolves completely against the patch', () => {
    assert.deepEqual(build.unresolved, []);
    assert.equal(build.core.length, 3);
    assert.ok(build.keystone && build.secondaryStyle);
    assert.equal(build.spells.length, 2);
  });
});

describe('ignored matches (challenge stays open)', () => {
  const ahri = () => core.championById.get('Ahri');
  test('other queue (e.g. ARAM)', () => {
    const me = participant({ puuid: PUUID, championKey: ahri().key, position: 'MIDDLE' });
    assert.equal(evaluate({ challenge: normalChallenge(ahri(), 'MIDDLE'), match: match({ me, queueId: 450 }), puuid: PUUID }).reason, 'queue');
  });
  test('remake shorter than 5 minutes and early surrender', () => {
    const ch = normalChallenge(ahri(), 'MIDDLE');
    const me = participant({ puuid: PUUID, championKey: ahri().key, position: 'MIDDLE' });
    assert.equal(evaluate({ challenge: ch, match: match({ me, minutes: 3 }), puuid: PUUID }).reason, 'remake');
    const ff = participant({ puuid: PUUID, championKey: ahri().key, position: 'MIDDLE', earlySurrender: true });
    assert.equal(evaluate({ challenge: ch, match: match({ me: ff, minutes: 12 }), puuid: PUUID }).reason, 'remake');
  });
  test('game started before the spin cannot count retroactively', () => {
    const me = participant({ puuid: PUUID, championKey: ahri().key, position: 'MIDDLE' });
    const ev = evaluate({ challenge: normalChallenge(ahri(), 'MIDDLE'), match: match({ me, start: Date.now() - 3_600_000 }), puuid: PUUID });
    assert.equal(ev.outcome, 'irrelevant');
    assert.equal(ev.reason, 'before_spin');
  });
  test('a game on a different champion is ignored', () => {
    const me = participant({ puuid: PUUID, championKey: core.championById.get('Annie').key, position: 'MIDDLE' });
    assert.equal(evaluate({ challenge: normalChallenge(ahri(), 'MIDDLE'), match: match({ me }), puuid: PUUID }).reason, 'other_champion');
  });
  test('player not in the match', () => {
    const me = participant({ puuid: 'SOMEONE-ELSE', championKey: ahri().key, position: 'MIDDLE' });
    assert.equal(evaluate({ challenge: normalChallenge(ahri(), 'MIDDLE'), match: match({ me }), puuid: PUUID }).reason, 'not_in_match');
  });
});

describe('normal spin', () => {
  const garen = () => core.championById.get('Garen');
  test('win with the right champion on the right position completes (+50)', () => {
    const me = participant({ puuid: PUUID, championKey: garen().key, position: 'TOP' });
    const ev = evaluate({ challenge: normalChallenge(garen(), 'TOP'), match: match({ me }), puuid: PUUID });
    assert.equal(ev.outcome, 'completed');
    assert.equal(pointsFor('normal', ev.outcome), 50);
  });
  test('loss fails and gives 0 points', () => {
    const me = participant({ puuid: PUUID, championKey: garen().key, position: 'TOP', win: false });
    const ev = evaluate({ challenge: normalChallenge(garen(), 'TOP'), match: match({ me }), puuid: PUUID });
    assert.equal(ev.outcome, 'failed');
    assert.equal(check(ev, 'win').ok, false);
    assert.equal(pointsFor('normal', ev.outcome), 0);
  });
  test('wrong position fails and reports the played position', () => {
    const me = participant({ puuid: PUUID, championKey: garen().key, position: 'MIDDLE' });
    const ev = evaluate({ challenge: normalChallenge(garen(), 'TOP'), match: match({ me }), puuid: PUUID });
    assert.equal(ev.outcome, 'failed');
    assert.deepEqual(check(ev, 'position').data, { expected: 'TOP', actual: 'MIDDLE' });
  });
});

describe('Plan B', () => {
  const champ = (id) => core.championById.get(id);
  const alt = (slot, id, position, altBuild = null) => ({ slot, position, champion: { id: champ(id).id, key: champ(id).key, name: champ(id).name }, build: altBuild });
  // Garen top; reserve Darius. Second role: Lulu support; reserve Nami.
  const planned = () => ({ ...normalChallenge(champ('Garen'), 'TOP'), alts: [alt('a2', 'Darius', 'TOP'), alt('b', 'Lulu', 'UTILITY'), alt('b2', 'Nami', 'UTILITY')] });
  const play = (id, position, extra = {}) => participant({ puuid: PUUID, championKey: champ(id).key, position, ...extra });

  test('the champion of the second role counts on that role, and only there', () => {
    const ev = evaluate({ challenge: planned(), match: match({ me: play('Lulu', 'UTILITY') }), puuid: PUUID });
    assert.equal(ev.outcome, 'completed');
    assert.deepEqual(ev.pick, { slot: 'b', why: null });
    const off = evaluate({ challenge: planned(), match: match({ me: play('Lulu', 'TOP') }), puuid: PUUID });
    assert.equal(off.outcome, 'failed');
    assert.deepEqual(check(off, 'position').data, { expected: 'UTILITY', actual: 'TOP' });
  });

  test('the first champion still counts as before', () => {
    const ev = evaluate({ challenge: planned(), match: match({ me: play('Garen', 'TOP') }), puuid: PUUID });
    assert.equal(ev.outcome, 'completed');
    assert.deepEqual(ev.pick, { slot: 'a', why: null });
  });

  test('a reserve played although the first champion was free is ignored, like any other champion', () => {
    const ev = evaluate({ challenge: planned(), match: match({ me: play('Darius', 'TOP') }), puuid: PUUID });
    assert.deepEqual([ev.outcome, ev.reason], ['irrelevant', 'reserve_not_needed']);
  });

  test('a reserve counts when the first champion was banned', () => {
    const ev = evaluate({ challenge: planned(), match: match({ me: play('Darius', 'TOP'), bans: [champ('Garen').key] }), puuid: PUUID });
    assert.equal(ev.outcome, 'completed');
    assert.deepEqual(ev.pick, { slot: 'a2', why: 'banned' });
    const lost = evaluate({ challenge: planned(), match: match({ me: play('Darius', 'TOP', { win: false }), bans: [champ('Garen').key] }), puuid: PUUID });
    assert.equal(lost.outcome, 'failed');
  });

  test('a reserve counts when somebody else played the first champion', () => {
    const mate = evaluate({ challenge: planned(), match: match({ me: play('Nami', 'UTILITY'), mate: champ('Lulu').key, queueId: 480 }), puuid: PUUID });
    assert.deepEqual([mate.outcome, mate.pick], ['completed', { slot: 'b2', why: 'taken' }]);
    const draft = evaluate({ challenge: planned(), match: match({ me: play('Nami', 'UTILITY'), opponent: champ('Lulu').key, queueId: 420 }), puuid: PUUID });
    assert.deepEqual([draft.outcome, draft.pick], ['completed', { slot: 'b2', why: 'taken' }]);
  });

  test('without a draft an opponent on the first champion does not stop the player from picking it', () => {
    const ev = evaluate({ challenge: planned(), match: match({ me: play('Nami', 'UTILITY'), opponent: champ('Lulu').key, queueId: 480 }), puuid: PUUID });
    assert.deepEqual([ev.outcome, ev.reason], ['irrelevant', 'reserve_not_needed']);
  });

  test('a ban of the other role\'s champion does not open this role\'s reserve', () => {
    const ev = evaluate({ challenge: planned(), match: match({ me: play('Darius', 'TOP'), bans: [champ('Lulu').key] }), puuid: PUUID });
    assert.equal(ev.outcome, 'irrelevant');
  });

  test('Gold Spin: the pick that is played is checked against its own Fun Build', () => {
    const lulu = resolveBuild(rawBuildFor(champ('Lulu'), undefined, 'UTILITY'), 'UTILITY', core);
    const challenge = { ...goldChallenge(), alts: [alt('b', 'Lulu', 'UTILITY', lulu)] };
    const follow = play('Lulu', 'UTILITY', { spells: lulu.spells.map((s) => s.key), keystone: lulu.keystone.id, primaryStyle: lulu.keystone.styleId, subStyle: lulu.secondaryStyle.id });
    const ev = evaluate({ challenge, match: match({ me: follow }), puuid: PUUID });
    assert.equal(ev.outcome, 'needs_timeline');
    assert.deepEqual(ev.pick, { slot: 'b', why: null });
    const own = play('Lulu', 'UTILITY', { spells: [1, 3], keystone: 1, primaryStyle: 1, subStyle: 1 });
    const failed = evaluate({ challenge, match: match({ me: own }), puuid: PUUID });
    assert.equal(failed.outcome, 'failed');
    assert.equal(check(failed, 'keystone').ok, false);
  });

  test('picksOf lists the champion first and leaves out what is not an alternative', () => {
    assert.deepEqual(picksOf(planned()).map((x) => `${x.slot}:${x.champion.id}`), ['a:Garen', 'a2:Darius', 'b:Lulu', 'b2:Nami']);
    assert.deepEqual(picksOf(normalChallenge(champ('Garen'), 'TOP')).map((x) => x.slot), ['a']);
  });
});

describe('Gold Spin fun build', () => {
  test('the timeline is only requested after champion, position, win, spells and runes pass', () => {
    const ev = evaluate({ challenge: goldChallenge(), match: match({ me: goldPlayer() }), puuid: PUUID });
    assert.equal(ev.outcome, 'needs_timeline');
    const lost = evaluate({ challenge: goldChallenge(), match: match({ me: goldPlayer({ win: false }) }), puuid: PUUID });
    assert.equal(lost.outcome, 'failed');
    const wrongSpells = evaluate({ challenge: goldChallenge(), match: match({ me: goldPlayer({ spells: [4, 7] }) }), puuid: PUUID });
    assert.equal(wrongSpells.outcome, 'failed');
    assert.equal(check(wrongSpells, 'spells').ok, false);
    const wrongRunes = evaluate({ challenge: goldChallenge(), match: match({ me: goldPlayer({ subStyle: 8300 }) }), puuid: PUUID });
    assert.equal(check(wrongRunes, 'secondary').ok, false);
  });

  test('following the build in a full-length game completes (+200, not +250)', () => {
    const items = [coreId(0), coreId(1), coreId(2)];
    const me = goldPlayer({ items, gold: 13_500 });
    const ev = evaluate({ challenge: goldChallenge(), match: match({ me, minutes: 32 }), timeline: timeline(items.map((id) => ['buy', id])), puuid: PUUID, items: core.items });
    assert.equal(ev.outcome, 'completed', JSON.stringify(ev.checks));
    assert.equal(pointsFor('gold', ev.outcome), 200);
  });

  test('a standard build never earns Gold', () => {
    const items = nonBuildLegendaries().slice(0, 3);
    const me = goldPlayer({ items, gold: 13_500 });
    const ev = evaluate({ challenge: goldChallenge(), match: match({ me, minutes: 32 }), timeline: timeline(items.map((id) => ['buy', id])), puuid: PUUID, items: core.items });
    assert.equal(ev.outcome, 'failed');
    assert.equal(check(ev, 'core').ok, false);
    assert.equal(check(ev, 'identity').ok, false);
    assert.equal(check(ev, 'order').ok, false);
  });

  test('an early win (20 min, 2 core items) is not penalised', () => {
    const items = [coreId(0), coreId(1)];
    const me = goldPlayer({ items, gold: 500 + 390 * 20 });
    const ev = evaluate({ challenge: goldChallenge(), match: match({ me, minutes: 20 }), timeline: timeline(items.map((id) => ['buy', id])), puuid: PUUID, items: core.items });
    assert.equal(ev.outcome, 'completed', JSON.stringify(check(ev, 'core')));
    assert.equal(check(ev, 'core').data.required, 2);
  });

  test('a half-built last core item counts in short games but not in long ones', () => {
    const second = core.items[coreId(1)];
    const comps = second.from.slice().sort((a, b) => core.items[b].gold - core.items[a].gold);
    const half = [];
    let g = 0;
    for (const c of comps) { if (g >= second.gold / 2) break; half.push(c); g += core.items[c].gold; }
    assert.ok(g >= second.gold / 2, 'components worth at least half the item');
    const items = [coreId(0), ...half];
    const short = evaluate({
      challenge: goldChallenge(), match: match({ me: goldPlayer({ items, gold: 8300 }), minutes: 20 }),
      timeline: timeline([coreId(0), ...half].map((id) => ['buy', id])), puuid: PUUID, items: core.items,
    });
    assert.equal(short.outcome, 'completed', JSON.stringify(check(short, 'core')));
    const long = evaluate({
      challenge: goldChallenge(), match: match({ me: goldPlayer({ items, gold: 16_000 }), minutes: 38 }),
      timeline: timeline([coreId(0), ...half].map((id) => ['buy', id])), puuid: PUUID, items: core.items,
    });
    assert.equal(long.outcome, 'failed');
  });

  test('sold core items still count; undone purchases do not', () => {
    const tl = timeline([['buy', coreId(0)], ['buy', coreId(1)], ['sell', coreId(0)], ['buy', coreId(2)], ['undo', coreId(2)]]);
    const { purchases, sold } = purchaseHistory(tl, 1);
    assert.deepEqual(purchases.map((p) => p.itemId), [coreId(0), coreId(1)]);
    assert.deepEqual(sold.map((s) => s.itemId), [coreId(0)]);
    const me = goldPlayer({ items: [coreId(1)], gold: 8300 });
    const ev = evaluate({ challenge: goldChallenge(), match: match({ me, minutes: 20 }), timeline: tl, puuid: PUUID, items: core.items });
    assert.equal(check(ev, 'core').data.completed, 2);
    assert.equal(ev.outcome, 'completed');
  });

  test('starting with a non-build legendary fails the build order', () => {
    const off = nonBuildLegendaries()[0];
    const items = [off, coreId(0), coreId(1), coreId(2)];
    const me = goldPlayer({ items, gold: 16_000 });
    const ev = evaluate({ challenge: goldChallenge(), match: match({ me, minutes: 36 }), timeline: timeline(items.map((id) => ['buy', id])), puuid: PUUID, items: core.items });
    assert.equal(check(ev, 'order').ok, false);
    assert.equal(ev.outcome, 'failed');
  });
});
