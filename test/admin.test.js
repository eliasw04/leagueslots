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

