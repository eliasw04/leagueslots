// Build links: only server-made codes open, and they show exactly the rolled build.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { RULES } from '../lib/config.js';
import { call } from './helpers.js';

const goldChance = RULES.goldChance;
before(async () => { setDbForTests(await createMemoryDb()); RULES.goldChance = 1; });
after(() => { RULES.goldChance = goldChance; });

test('static data carries champion titles and classes for the result headline', async () => {
  const r = await call('GET', 'static', { lang: 'de' });
  const ahri = r.body.champions.find((c) => c.id === 'Ahri');
  assert.equal(typeof ahri.title, 'string'); // the trimmed test fixtures have no titles; Data Dragon does
  assert.ok(ahri.tags.includes('Mage'));
});

test('a rolled Gold build can be shared and opened again, with a skill to max', async () => {
  const roll = await call('POST', 'spin', { body: { mode: 'solo', positions: ['MIDDLE'] }, ip: '10.7.0.1' });
  const { spin } = roll.body;
  assert.equal(spin.spinType, 'gold');
  assert.match(spin.build.skill, /^[QWER]( > [QWER]){2,3}$/);
  assert.ok(spin.share);

  const opened = await call('GET', `build/${spin.share}`);
  assert.equal(opened.status, 200);
  assert.equal(opened.body.spin.champion.id, spin.champion.id);
  assert.equal(opened.body.spin.position, 'MIDDLE');
  assert.deepEqual(opened.body.spin.build.core.map((i) => i.id), spin.build.core.map((i) => i.id));
  assert.equal(opened.body.spin.build.keystone.name, spin.build.keystone.name);
  assert.equal(opened.body.spin.build.skill, spin.build.skill);

  const team = await call('POST', 'spin', { body: { mode: 'team', size: 3 }, ip: '10.7.0.2' });
  for (const s of team.body.slots) assert.equal((await call('GET', `build/${s.share}`)).body.spin.champion.id, s.champion.id);
});

test('forged or broken build links are refused', async () => {
  const { spin } = (await call('POST', 'spin', { body: { mode: 'solo' }, ip: '10.7.0.3' })).body;
  const [body, sig] = spin.share.split('.');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  payload.b.co = [3031, 3031, 3031]; // swap in other items
  const forged = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
  assert.equal((await call('GET', `build/${forged}`)).status, 400);
  assert.equal((await call('GET', 'build/not-a-code')).status, 400);
  assert.equal((await call('GET', `build/${body}`)).status, 400, 'missing signature');
});
