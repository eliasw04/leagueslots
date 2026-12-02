// Admin area: password login, editing pools, fun builds and standard builds with validation, reset, patch check + webhook.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests, getDb } from '../lib/db.js';
import { config } from '../lib/config.js';
import { setWebhookFetch } from '../lib/patchcheck.js';
import { getCore } from '../lib/ddragon.js';
import { gameData, guideView, invalidateGameData } from '../lib/gamedata.js';
import { setSetting, deleteSetting } from '../lib/settings.js';
import { call } from './helpers.js';
import { convertBuildsFile, convertFunBuildsFile } from '../public/js/buildimport.js';
import { curatedFor, rawBuildFor, funbuildData } from '../lib/gamedata.js';
import { RULES } from '../lib/config.js';

let admin; // cookie header
const adminCookie = (r) => r.setCookie.map((c) => c.split(';')[0]).find((c) => c.startsWith('ls_admin=')) || null;

before(async () => {
  setDbForTests(await createMemoryDb());
});

test('admin login: wrong password is refused, the right one opens the admin data', async () => {
  assert.equal((await call('GET', 'admin/data')).status, 401);
  const wrong = await call('POST', 'admin/login', { body: { password: 'nope' }, ip: '10.9.0.1' });
  assert.equal(wrong.status, 401);
  const ok = await call('POST', 'admin/login', { body: { password: 'admin-test-password' }, ip: '10.9.0.2' });
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie.join(';'), /SameSite=Strict/);
  admin = adminCookie(ok);
  const data = await call('GET', 'admin/data', { cookie: admin });
  assert.equal(data.status, 200);
  assert.equal(data.body.source.pools, 'file');
  assert.ok(data.body.options.items.some((i) => i.name === "Rabadon's Deathcap"));
  assert.ok(data.body.options.keystones.includes('Electrocute'));
});

test('login attempts are rate limited per IP', async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await call('POST', 'admin/login', { body: { password: 'x' }, ip: '10.9.9.9' });
  assert.equal(last.status, 429);
});

test('pools: invalid names are rejected, valid changes apply to rolling, reset restores the files', async () => {
  const data = (await call('GET', 'admin/data', { cookie: admin })).body;
  const bad = structuredClone(data.pools);
  bad.MIDDLE.push('Not A Champion');
  const refused = await call('PUT', 'admin/pools', { cookie: admin, body: { pools: bad } });
  assert.equal(refused.status, 400);
  assert.ok(refused.body.problems.some((p) => p.message.includes('Not A Champion')));

  const next = structuredClone(data.pools);
  next.MIDDLE = next.MIDDLE.filter((n) => n !== 'Ahri');
  if (!next.TOP.includes('Ahri')) next.TOP.push('Ahri');
  const saved = await call('PUT', 'admin/pools', { cookie: admin, body: { pools: next } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.source.pools, 'admin');
  const st = await call('GET', 'static');
  assert.ok(st.body.pools.TOP.includes('Ahri'));
  assert.ok(!st.body.pools.MIDDLE.includes('Ahri'));

  const reset = await call('DELETE', 'admin/overrides/pools', { cookie: admin });
  assert.equal(reset.body.source.pools, 'file');
  assert.ok((await call('GET', 'static')).body.pools.MIDDLE.includes('Ahri'));
});

test('fun builds: unknown items are rejected with the exact problem', async () => {
  const data = (await call('GET', 'admin/data', { cookie: admin })).body;
  const fb = structuredClone(data.funbuilds);
  fb.curated.Ahri = { name: 'Test Build', keystone: 'Electrocute', secondary: 'Domination', spells: ['Flash', 'Ignite'], core: ['Imaginary Blade'], optional: [], situational: [], boots: [] };
  const refused = await call('PUT', 'admin/funbuilds', { cookie: admin, body: { funbuilds: fb } });
  assert.equal(refused.status, 400);
  assert.ok(refused.body.problems.some((p) => p.message.includes('Imaginary Blade')));
  fb.curated.Ahri.core = ["Rabadon's Deathcap"];
  fb.curated.Ahri.secondary = 'Precision';
  const saved = await call('PUT', 'admin/funbuilds', { cookie: admin, body: { funbuilds: fb } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body.problems));
  assert.equal(saved.body.funbuilds.curated.Ahri.name, 'Test Build');

  // Malformed or oversized data never reaches the database.
  const bad = structuredClone(fb);
  bad.curated.Ahri.optional = 'Void Staff';
  bad.themes['Bad Key!'] = structuredClone(bad.themes.apnuke);
  const shape = await call('PUT', 'admin/funbuilds', { cookie: admin, body: { funbuilds: bad } });
  assert.equal(shape.status, 400);
  assert.ok(shape.body.problems.some((p) => p.message.startsWith('Ahri:')));
  assert.ok(shape.body.problems.some((p) => p.message.includes('Bad Key!')));
  // without the rules for generated builds most champions would have no build: refused, and nothing breaks
  const noPolicy = await call('PUT', 'admin/funbuilds', { cookie: admin, body: { funbuilds: { ...structuredClone(fb), policy: {} } } });
  assert.equal(noPolicy.status, 400);
  assert.ok(noPolicy.body.problems.some((p) => p.message.startsWith('Policy AD')));
  const huge = structuredClone(fb);
  huge.curated.Ahri.name = 'x'.repeat(300_000);
  assert.equal((await call('PUT', 'admin/funbuilds', { cookie: admin, body: { funbuilds: huge } })).status, 413, 'request body limit');
  await call('DELETE', 'admin/overrides/funbuilds', { cookie: admin });
});

test('patch check: stores the result and only notifies the webhook when something needs attention', async () => {
  const sent = [];
  setWebhookFetch(async (url, init) => { sent.push(JSON.parse(init.body).content); return new Response(null, { status: 204 }); });
  config.patchWebhookUrl = 'https://example.invalid/webhook';
  config.cronSecret = 'cron-secret';
  try {
    const manual = await call('POST', 'admin/patch-check', { cookie: admin });
    assert.equal(manual.body.ok, true, JSON.stringify(manual.body));
    assert.equal((await call('GET', 'admin/data', { cookie: admin })).body.patchCheck.version, manual.body.version);
    assert.equal((await call('GET', 'cron/patch-check')).status, 401);
    await call('GET', 'cron/patch-check', { headers: { authorization: 'Bearer cron-secret' } });
    assert.equal(sent.length, 0, 'nothing to report');

    // A champion missing from every pool is reported.
    const data = (await call('GET', 'admin/data', { cookie: admin })).body;
    const pools = structuredClone(data.pools);
    for (const pos of Object.keys(pools)) pools[pos] = pools[pos].filter((n) => n !== 'Zaahen');
    assert.equal((await call('PUT', 'admin/pools', { cookie: admin, body: { pools } })).status, 200);
    const cron = await call('GET', 'cron/patch-check', { headers: { authorization: 'Bearer cron-secret' } });
    assert.equal(cron.body.ok, false);
    assert.deepEqual(cron.body.newChampions.map((c) => c.name), ['Zaahen']);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Zaahen/);
  } finally {
    config.patchWebhookUrl = '';
    config.cronSecret = '';
  }
});

const putStd = (changes) => call('PUT', 'admin/stdbuilds', { cookie: admin, body: { changes } });
const AHRI_MID = { keystone: 'Electrocute', secondary: 'Sorcery', spells: ['Flash', 'Ignite'], skill: 'Q > W > E', core: ["Luden's Echo", 'Shadowflame', "Rabadon's Deathcap"], boots: ["Sorcerer's Shoes"] };

test('standard builds: only sound builds are saved, and they show next to normal rolls as a tip', async () => {
  assert.equal((await call('PUT', 'admin/stdbuilds', { body: { changes: {} } })).status, 401);
  for (const [changes, expected] of [
    [{ Ahri: { MIDDLE: { ...AHRI_MID, core: ['Imaginary Blade'] } } }, 'Imaginary Blade'],
    [{ Ahri: { MIDDLE: { keystone: 'Electrocute' } } }, 'at least one core item'],
    [{ Ahri: { MIDDLE: { ...AHRI_MID, keystone: 'No Such Rune' } } }, 'No Such Rune'],
    [{ Ahri: { SHOP: AHRI_MID } }, 'unknown position'],
    [{ 'Not A Champion': { MIDDLE: AHRI_MID } }, 'Not A Champion'],
    [{ Ahri: { MIDDLE: { ...AHRI_MID, optional: 'Void Staff' } } }, 'Ahri (MIDDLE)'],
  ]) {
    const refused = await putStd(changes);
    assert.equal(refused.status, 400, JSON.stringify(changes));
    assert.ok(refused.body.problems.some((p) => p.area === 'stdbuilds' && p.message.includes(expected)), `${expected}: ${JSON.stringify(refused.body.problems)}`);
  }
  assert.equal((await putStd('nope')).status, 400);
  assert.equal((await putStd({ Ahri: 'nope' })).status, 400);
  assert.deepEqual((await call('GET', 'admin/data', { cookie: admin })).body.stdbuilds.builds, {}, 'nothing was saved');

  // Items alone are enough; runes, spells and the skill order are optional. Names are stored as Riot writes them.
  const saved = await putStd({ ahri: { MIDDLE: AHRI_MID }, Garen: { TOP: { core: ['Lich Bane'], optional: [] } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body.problems));
  assert.deepEqual(saved.body.stdbuilds.builds, { Ahri: { MIDDLE: AHRI_MID }, Garen: { TOP: { core: ['Lich Bane'] } } });
  assert.equal(saved.body.source.stdbuilds, 'admin');

  // Rolls: with Ahri as the only mid laner (the others move to top, so none falls back to mid by its class),
  // roll mid until a normal spin comes up.
  const pools = structuredClone(saved.body.pools);
  pools.TOP = [...new Set([...pools.TOP, ...pools.MIDDLE.filter((n) => n !== 'Ahri')])];
  pools.MIDDLE = ['Ahri'];
  assert.equal((await call('PUT', 'admin/pools', { cookie: admin, body: { pools } })).status, 200);
  const rollMid = async (tag) => {
    for (let i = 0; i < 60; i++) {
      const r = await call('POST', 'spin', { body: { mode: 'solo', positions: ['MIDDLE'] }, ip: `10.8.${tag}.${i}` });
      assert.equal(r.status, 200);
      assert.equal(r.body.spin.champion.id, 'Ahri');
      if (r.body.spin.spinType === 'normal') return r.body.spin;
      assert.equal(r.body.spin.guide, null, 'a gold spin has its fun build and no tip');
    }
    throw new Error('no normal spin in 60 rolls');
  };
  const normal = await rollMid(0);
  assert.equal(normal.build, null, 'a normal spin still has no build to fulfil');
  assert.deepEqual(normal.guide.core.map((i) => i.name), AHRI_MID.core);
  assert.ok(normal.guide.core[0].img.includes('ddragon.leagueoflegends.com'));
  assert.equal(normal.guide.keystone.name, 'Electrocute');
  assert.equal(normal.guide.secondaryStyle.name, 'Sorcery');
  assert.deepEqual(normal.guide.spells.map((x) => x.name), ['Flash', 'Ignite']);
  // Flash is shown on the left, however the build lists its spells
  assert.equal((await putStd({ Ahri: { MIDDLE: { ...AHRI_MID, spells: ['Ignite', 'Flash'] } } })).status, 200);
  assert.deepEqual((await rollMid(2)).guide.spells.map((x) => x.name), ['Flash', 'Ignite']);
  assert.equal(normal.guide.skill, 'Q > W > E');
  assert.deepEqual(normal.guide.boots.map((i) => i.name), ["Sorcerer's Shoes"]);
  // the shared link of that roll shows the tip as well
  const shared = await call('GET', `build/${normal.share}`);
  assert.deepEqual(shared.body.spin.guide.core.map((i) => i.name), AHRI_MID.core);
  // team rolls: the tip for the role that has one, nothing for a role without
  const team = await call('POST', 'spin', { body: { mode: 'team', size: 2, positions: ['MIDDLE', 'JUNGLE'] }, ip: '10.8.9.1' });
  const mid = team.body.slots.find((x) => x.position === 'MIDDLE');
  if (mid.spinType === 'normal') assert.deepEqual(mid.guide.core.map((i) => i.name), AHRI_MID.core); else assert.equal(mid.guide, null);
  assert.equal(team.body.slots.find((x) => x.position === 'JUNGLE').guide, null);

  // Removing a build: the roll shows the links only, as before.
  const removed = await putStd({ Ahri: { MIDDLE: null }, Garen: { TOP: null } });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.stdbuilds.builds, {});
  assert.equal((await rollMid(1)).guide, null);
  await call('DELETE', 'admin/overrides/pools', { cookie: admin });
});

test('standard builds: an item that left the game is reported by the patch check and simply not shown', async () => {
  const db = await getDb();
  await setSetting(db, 'stdbuilds', { builds: { Ahri: { MIDDLE: { core: ['Removed Item', "Rabadon's Deathcap"] }, TOP: { core: ['Removed Item'] } } } });
  invalidateGameData();
  try {
    const check = await call('POST', 'admin/patch-check', { cookie: admin });
    assert.equal(check.body.ok, false);
    assert.deepEqual(check.body.problems.map((p) => p.area), ['stdbuilds', 'stdbuilds']);
    assert.ok(check.body.problems.every((p) => p.message.includes('Removed Item')));

    // The broken tip stands in nobody's way: pools and other standard builds can still be saved.
    const data = (await call('GET', 'admin/data', { cookie: admin })).body;
    assert.equal((await call('PUT', 'admin/pools', { cookie: admin, body: { pools: data.pools } })).status, 200);
    assert.equal((await putStd({ Garen: { TOP: { core: ['Lich Bane'] } } })).status, 200);

    const core = await getCore();
    const gd = await gameData(db, { fresh: true });
    const tip = (position, spinType = 'normal') => guideView(gd, core, null, { championId: 'Ahri', position, spinType });
    assert.deepEqual(tip('MIDDLE').core.map((i) => i.name), ["Rabadon's Deathcap"], 'what is left is shown');
    assert.equal(tip('TOP'), null, 'nothing left, nothing shown');
    assert.equal(tip('MIDDLE', 'gold'), null);
  } finally {
    await deleteSetting(db, 'stdbuilds');
    await call('DELETE', 'admin/overrides/pools', { cookie: admin });
    invalidateGameData();
  }
});

// A builds file as the owner exports it from a statistics site (two roles, the first with a second build).
const BUILDS_FILE = {
  meta: { source: 'op.gg (Ranked Solo/Duo, Emerald+, Global)', patch: '26.23 (op.gg label 16.23)', generated: '2026-12-02' },
  champions: [{
    id: 'ahri', name: 'Ahri',
    roles: [{
      role: 'MID', roleRate: 100, winRate: 51.4, pickRate: 11.2, sourceUrl: 'https://www.op.gg/champions/ahri/build/mid?tier=emerald_plus',
      builds: [{
        label: 'AP',
        runes: { pick: 61.5, primaryTree: 'Domination', keystone: 'Electrocute', primary: ['Taste of Blood', 'Sixth Sense', 'Ultimate Hunter'], secondaryTree: 'Sorcery', secondary: ['Manaflow Band', 'Transcendence'], shards: ['Adaptive Force', 'Adaptive Force', 'Health Scaling'] },
        skillMax: 'Q>W>E', summoners: ['Flash', 'Ignite'], starter: ["Doran's Ring", 'Health Potion'], boots: "Sorcerer's Shoes",
        core: ["Luden's Echo", 'Shadowflame', "Seraph's Embrace"], corePick: 13.2, coreWinRate: 52.8, fourth: ["Rabadon's Deathcap", 'Shadowflame'],
      }, { label: 'AD', core: ['Lich Bane', 'Void Staff'], corePick: 4.5, coreWinRate: 49.9 }],
      otherCores: [{ pick: 7.3, winRate: 54.5, items: ["Luden's Echo", 'Shadowflame', "Rabadon's Deathcap"] }, { pick: 1, winRate: 50, items: ["Luden's Echo", 'Shadowflame', "Seraph's Embrace"] }],
    }, { role: 'SUPPORT', roleRate: 3, winRate: 47, pickRate: 0.2, builds: [{ runes: { keystone: 'Electrocute' }, core: ['Shadowflame'] }], otherCores: [] }],
  }, { name: 'Somebody Else', roles: [{ role: 'TOP', builds: [{ core: ['Shadowflame'] }] }] }, { name: 'Garen', roles: [{ role: 'TOP', builds: [{ core: [] }] }] }],
};

test('builds file: converted to standard builds, with the figures and their source', async () => {
  const core = await getCore();
  const { builds, info } = convertBuildsFile(BUILDS_FILE, { boughtAs: Object.fromEntries(core.boughtAs), champions: core.champions.map((c) => c.name) });
  assert.deepEqual(Object.keys(builds), ['Ahri']);
  assert.deepEqual(Object.keys(builds.Ahri), ['MIDDLE', 'UTILITY'], 'the roles under the names the game uses');
  const mid = builds.Ahri.MIDDLE;
  assert.equal(mid.keystone, 'Electrocute');
  assert.equal(mid.secondary, 'Sorcery');
  assert.equal(mid.skill, 'Q > W > E');
  assert.deepEqual(mid.core, ["Luden's Echo", 'Shadowflame', "Archangel's Staff"], 'a grown item under the name it is bought as');
  assert.deepEqual(info.renamed, [["Seraph's Embrace", "Archangel's Staff"]]);
  assert.deepEqual(mid.fourth, ["Rabadon's Deathcap"], 'what is in the core already is no choice for the fourth item');
  assert.deepEqual(mid.boots, ["Sorcerer's Shoes"]);
  assert.deepEqual(mid.runes, { primary: ['Taste of Blood', 'Sixth Sense', 'Ultimate Hunter'], secondary: ['Manaflow Band', 'Transcendence'], shards: ['Adaptive Force', 'Adaptive Force', 'Health Scaling'] });
  assert.deepEqual(mid.alts, [{ items: ['Lich Bane', 'Void Staff'], label: 'AD', pick: 4.5, win: 49.9 }, { items: ["Luden's Echo", 'Shadowflame', "Rabadon's Deathcap"], pick: 7.3, win: 54.5 }], 'the other build first; the main core is not repeated');
  assert.deepEqual(mid.stats, { roleRate: 100, winRate: 51.4, pickRate: 11.2, corePick: 13.2, coreWin: 52.8, runePick: 61.5 });
  assert.deepEqual(mid.src, { name: 'OP.GG', url: 'https://www.op.gg/champions/ahri/build/mid?tier=emerald_plus', scope: 'Ranked Solo/Duo, Emerald+, Global', patch: '26.23', date: '2026-12-02' });
  assert.deepEqual(info.unknownChampions, ['Somebody Else']);
  assert.deepEqual(info.skipped, ['Garen TOP'], 'a role without a core is left out');
  assert.equal(info.roles, 2);
  assert.throws(() => convertBuildsFile({ builds: [] }), /unknown_format/);
  assert.throws(() => convertBuildsFile({ champions: [] }), /no_source/, 'a file that does not say where it is from is not taken');

  // the converted builds pass the server's check and are stored as they are
  const saved = await putStd(builds);
  assert.equal(saved.status, 200, JSON.stringify(saved.body.problems));
  assert.deepEqual(saved.body.stdbuilds.builds.Ahri.MIDDLE, mid);
  assert.equal(saved.body.options.boughtAs.muramana, 'Manamune');

  // what the player gets: the whole page, the figures and the source
  const db = await getDb();
  const tip = guideView(await gameData(db, { fresh: true }), core, null, { championId: 'Ahri', position: 'MIDDLE', spinType: 'normal' });
  assert.deepEqual(tip.runes.primary.map((r) => r.name), ['Taste of Blood', 'Sixth Sense', 'Ultimate Hunter']);
  assert.ok(tip.runes.primary[0].img.includes('perk-images'));
  assert.deepEqual(tip.runes.shards.map((x) => x.name), ['Adaptive Force', 'Adaptive Force', 'Health Scaling']);
  assert.ok(tip.runes.shards[0].img.endsWith('StatModsAdaptiveForceIcon.png'));
  assert.deepEqual(tip.starter.map((i) => i.name), ["Doran's Ring", 'Health Potion']);
  assert.deepEqual(tip.fourth.map((i) => i.name), ["Rabadon's Deathcap"]);
  assert.deepEqual(tip.alts.map((a) => [a.label, a.items.length, a.pick, a.win]), [['AD', 2, 4.5, 49.9], [null, 3, 7.3, 54.5]]);
  assert.deepEqual(tip.stats, mid.stats);
  assert.equal(tip.src.name, 'OP.GG');

  // only sound extras are saved
  for (const [extra, expected] of [
    [{ runes: { primary: ['No Such Rune'] } }, 'No Such Rune'],
    [{ runes: { shards: ['Luck'] } }, 'Luck'],
    [{ starter: ['Imaginary Potion'] }, 'Imaginary Potion'],
    [{ alts: [{ items: ['Imaginary Blade'] }] }, 'Imaginary Blade'],
    [{ alts: [{ items: [] }] }, 'expected form'],
    [{ stats: { winRate: 140 } }, 'expected form'],
    [{ src: { name: 'OP.GG', url: 'javascript:alert(1)' } }, 'expected form'],
    [{ src: { name: 'OP.GG', date: 'yesterday' } }, 'expected form'],
  ]) {
    const refused = await putStd({ Ahri: { MIDDLE: { core: ['Shadowflame'], ...extra } } });
    assert.equal(refused.status, 400, JSON.stringify(extra));
    assert.ok(refused.body.problems.some((p) => p.message.includes(expected)), `${expected}: ${JSON.stringify(refused.body.problems)}`);
  }

  // a later patch: the builds stay, and the check says that a fresh import is due
  const check = await call('POST', 'admin/patch-check', { cookie: admin });
  assert.deepEqual(check.body.outdatedBuilds, [], 'builds of the current patch are up to date');
  await setSetting(db, 'stdbuilds', { builds: { Ahri: { MIDDLE: { ...mid, src: { ...mid.src, patch: '26.22' } } } } });
  invalidateGameData();
  const later = await call('POST', 'admin/patch-check', { cookie: admin });
  assert.deepEqual(later.body.outdatedBuilds, [{ patch: '26.22', n: 1 }]);
  assert.equal(later.body.ok, true, 'that is a reminder, not a problem');
  await deleteSetting(db, 'stdbuilds');
  invalidateGameData();
});

// Fun builds as the owner exports them from community guides: two for one champion, made for certain roles.
const FUN_FILE = {
  meta: { generated: '2026-12-02' },
  builds: [
    { name: 'Onhit Diana', champion: 'Diana', roles: ['TOP', 'JUNGLE', 'MID'], patch: '26.23', idea: 'On-Hit-Items auf Dianas Passive.', author: 'Mr.FLB', sourceUrl: 'https://funleaguebuilds.de/guide.html?id=onhit-diana', id: 'onhit-diana',
      runes: { keystone: 'Electrocute', secondaryTree: 'Resolve' }, summoners: ['Flash', 'Ignite'], skillMax: 'Q>W>E', boots: "Sorcerer's Shoes",
      items: ['Lich Bane', 'Shadowflame', "Rabadon's Deathcap", 'Void Staff', 'Muramana'], situational: ['Void Staff', "Zhonya's Hourglass"] },
    { name: 'The Solar Eclipse Duo', champion: 'Diana', roles: ['ADC', 'SUPPORT'], patch: '26.16', author: 'Mr.FLB', sourceUrl: 'https://funleaguebuilds.de/guide.html?id=the-solar-eclipse-duo', id: 'the-solar-eclipse-duo',
      runes: { keystone: 'Electrocute', secondaryTree: 'Sorcery' }, summoners: ['Flash', 'Ignite'], skillMax: 'Q>W>E', boots: "Sorcerer's Shoes", items: ['Shadowflame', 'Lich Bane'], situational: [] },
    { name: 'Half a Guide', champion: 'Ahri', roles: ['MID'], partial: true, runes: { keystone: null }, summoners: null, items: ['Shadowflame'], author: 'somebody', sourceUrl: 'https://en.koreanbuilds.net/champion/Ahri' },
  ],
};

test('fun builds file: only the champions in it are touched; builds made for certain roles come up there', async () => {
  const core = await getCore();
  const { entries, info } = convertFunBuildsFile(FUN_FILE, { boughtAs: Object.fromEntries(core.boughtAs), champions: core.champions.map((c) => c.name) });
  assert.deepEqual(entries.map((e) => e.key), ['Diana', 'Diana/the-solar-eclipse-duo'], 'a second build of a champion gets a key of its own');
  assert.deepEqual(info.incomplete, ['Half a Guide'], 'a guide without keystone and spells cannot be a challenge');
  const [onhit, duo] = entries.map((e) => e.build);
  assert.deepEqual(onhit, {
    name: 'Onhit Diana', keystone: 'Electrocute', secondary: 'Resolve', spells: ['Flash', 'Ignite'], skill: 'Q > W > E',
    core: ['Lich Bane', 'Shadowflame', "Rabadon's Deathcap"], optional: ['Void Staff', 'Manamune'], situational: ["Zhonya's Hourglass"], boots: ["Sorcerer's Shoes"], minCore: 1,
    roles: ['TOP', 'JUNGLE', 'MIDDLE'], by: { author: 'Mr.FLB', source: 'FunLeagueBuilds', url: 'https://funleaguebuilds.de/guide.html?id=onhit-diana', patch: '26.23' }, idea: 'On-Hit-Items auf Dianas Passive.',
  }, 'three core items, the rest optional; a grown item as it is bought; no item twice');
  assert.equal(duo.champion, 'Diana');
  assert.deepEqual(duo.roles, ['BOTTOM', 'UTILITY']);
  assert.throws(() => convertFunBuildsFile({ champions: [] }), /unknown_format/);

  // merged the way the admin page does it: Diana's builds are set, everybody else's stay
  const data = (await call('GET', 'admin/data', { cookie: admin })).body;
  const fb = structuredClone(data.funbuilds);
  for (const e of entries) fb.curated[e.key] = e.build;
  const saved = await call('PUT', 'admin/funbuilds', { cookie: admin, body: { funbuilds: fb } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body.problems));
  assert.equal(saved.body.funbuilds.curated.Teemo.name, funbuildData.curated.Teemo.name);
  assert.ok(saved.body.options.itemNames.includes("Mejai's Soulstealer"), 'the page knows every buyable item, not only the big ones');

  // which build a Gold Spin gets
  const diana = core.championById.get('Diana');
  const teemo = core.championById.get('Teemo');
  const now = saved.body.funbuilds;
  assert.deepEqual(curatedFor(diana, now, 'JUNGLE').map((b) => b.name), ['Onhit Diana']);
  assert.deepEqual(curatedFor(diana, now, 'UTILITY').map((b) => b.name), ['The Solar Eclipse Duo']);
  assert.equal(rawBuildFor(diana, now, 'JUNGLE').name, 'Onhit Diana');
  assert.equal(rawBuildFor(teemo, now, 'JUNGLE').name, funbuildData.curated.Teemo.name, 'a build without roles fits every position');
  const now2 = structuredClone(now);
  now2.curated['Diana/3'] = { ...onhit, champion: 'Diana', name: 'Second Jungle Idea' };
  assert.deepEqual(new Set([0, 0.49, 0.5, 0.99].map((x) => rawBuildFor(diana, now2, 'JUNGLE', () => x).name)), new Set(['Onhit Diana', 'Second Jungle Idea']), 'several for one position: one of them by chance');
  const only = structuredClone(now);
  delete only.curated.Diana;
  assert.equal(rawBuildFor(diana, only, 'JUNGLE').generated, true, 'no build for this position: the generated one, as for champions without a hand-made build');

  // a real Gold Spin: Diana in the jungle gets the build made for it, with its credit, also behind the shared link
  const pools = structuredClone(data.pools);
  pools.TOP = [...new Set([...pools.TOP, ...pools.JUNGLE.filter((n) => n !== 'Diana')])];
  pools.JUNGLE = ['Diana'];
  assert.equal((await call('PUT', 'admin/pools', { cookie: admin, body: { pools } })).status, 200);
  const chance = RULES.goldChance;
  RULES.goldChance = 1;
  try {
    const r = await call('POST', 'spin', { body: { mode: 'solo', positions: ['JUNGLE'] }, ip: '10.7.0.1' });
    assert.equal(r.body.spin.spinType, 'gold');
    assert.equal(r.body.spin.build.name, 'Onhit Diana');
    assert.deepEqual(r.body.spin.build.spells.map((x) => x.name), ['Flash', 'Smite'], 'in the jungle Smite takes a spell slot, as for every fun build; Flash is shown on the left');
    assert.deepEqual(r.body.spin.build.by, onhit.by);
    assert.equal(r.body.spin.build.idea, onhit.idea);
    const shared = await call('GET', `build/${r.body.spin.share}`);
    assert.deepEqual(shared.body.spin.build.by, onhit.by, 'the credit travels with the link');
    assert.equal(shared.body.spin.build.name, 'Onhit Diana');
  } finally {
    RULES.goldChance = chance;
  }

  // only sound extras are saved
  for (const [extra, expected] of [[{ roles: ['SHOP'] }, 'expected form'], [{ by: { author: 'x', url: 'javascript:alert(1)' } }, 'expected form'], [{ idea: 'x'.repeat(300) }, 'expected form'], [{ champion: 'Nobody', name: 'Ghost' }, 'unknown champion']]) {
    const bad = structuredClone(now);
    bad.curated['Diana/x'] = { ...onhit, champion: 'Diana', ...extra };
    const refused = await call('PUT', 'admin/funbuilds', { cookie: admin, body: { funbuilds: bad } });
    assert.equal(refused.status, 400, JSON.stringify(extra));
    assert.ok(refused.body.problems.some((p) => p.message.includes(expected)), `${expected}: ${JSON.stringify(refused.body.problems)}`);
  }
  await call('DELETE', 'admin/overrides/funbuilds', { cookie: admin });
  await call('DELETE', 'admin/overrides/pools', { cookie: admin });
});

