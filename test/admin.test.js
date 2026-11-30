// Admin area: password login, editing pools and fun builds with validation, reset, patch check + webhook.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { config } from '../lib/config.js';
import { setWebhookFetch } from '../lib/patchcheck.js';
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
