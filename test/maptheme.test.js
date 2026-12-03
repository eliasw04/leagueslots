// Map theme: the calendar, the game-file signal, the admin override.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryDb, setDbForTests } from '../lib/db.js';
import { config } from '../lib/config.js';
import { setWebhookFetch } from '../lib/patchcheck.js';
import { decideTheme, checkMapSignal, runMapCheck, mapThemeInfo, setMapFetch, invalidateMapTheme } from '../lib/maptheme.js';
import { call } from './helpers.js';

const at = (iso) => new Date(`${iso}T12:00:00Z`);
const signal = (over = {}) => ({ okAt: over.at || '2026-12-10T12:00:00Z', winter: [], seenSeason: null, ...over });

test('without a signal the calendar decides: 1 December to 6 January', () => {
  assert.equal(decideTheme({ now: at('2026-11-30') }).theme, 'classic');
  assert.deepEqual(decideTheme({ now: at('2026-12-01') }), { theme: 'winter', reason: 'dates' });
  assert.equal(decideTheme({ now: at('2027-01-06') }).theme, 'winter');
  assert.equal(decideTheme({ now: at('2027-01-07') }).theme, 'classic');
  assert.equal(decideTheme({ now: at('2026-07-15') }).theme, 'classic');
});

test('the game decides when its files show a winter map', () => {
  // in the game before 1 December → winter starts early
  assert.deepEqual(decideTheme({ now: at('2026-11-20'), signal: signal({ okAt: '2026-11-20T05:00:00Z', winter: ['Winter_SR'], seenSeason: '2026' }) }), { theme: 'winter', reason: 'game' });
  // gone again before 6 January → back to the classic map right away
  assert.deepEqual(decideTheme({ now: at('2026-12-28'), signal: signal({ okAt: '2026-12-28T05:00:00Z', seenSeason: '2026' }) }), { theme: 'classic', reason: 'game_ended' });
  // still in the game after 6 January → winter stays, at most until the end of January
  assert.equal(decideTheme({ now: at('2027-01-20'), signal: signal({ okAt: '2027-01-20T05:00:00Z', winter: ['Winter_SR'], seenSeason: '2026' }) }).theme, 'winter');
  assert.equal(decideTheme({ now: at('2027-02-03'), signal: signal({ okAt: '2027-02-03T05:00:00Z', winter: ['Winter_SR'], seenSeason: '2026' }) }).theme, 'classic');
  // last year's winter map says nothing about this year
  assert.deepEqual(decideTheme({ now: at('2027-12-05'), signal: signal({ okAt: '2027-12-05T05:00:00Z', seenSeason: '2026' }) }), { theme: 'winter', reason: 'dates' });
  // an old look at the files is not trusted
  assert.equal(decideTheme({ now: at('2026-12-28'), signal: signal({ okAt: '2026-12-05T05:00:00Z', seenSeason: '2026' }) }).reason, 'dates');
});

test('the admin choice wins', () => {
  assert.deepEqual(decideTheme({ mode: 'classic', now: at('2026-12-24') }), { theme: 'classic', reason: 'manual' });
  assert.deepEqual(decideTheme({ mode: 'winter', now: at('2026-07-01'), signal: signal() }), { theme: 'winter', reason: 'manual' });
  // the themed maps only ever come up because the operator picked them, whatever the season or the game says
  assert.deepEqual(decideTheme({ mode: 'bloodmoon', now: at('2026-12-24'), signal: signal({ okAt: '2026-12-24T05:00:00Z', winter: ['Winter_SR'], seenSeason: '2026' }) }), { theme: 'bloodmoon', reason: 'manual' });
  assert.deepEqual(decideTheme({ mode: 'highnoon', now: at('2026-07-01') }), { theme: 'highnoon', reason: 'manual' });
  assert.deepEqual(decideTheme({ mode: 'katarina', now: at('2026-07-01') }), { theme: 'katarina', reason: 'manual' });
  assert.equal(decideTheme({ mode: 'summer', now: at('2026-07-01') }).theme, 'classic', 'an unknown mode is no mode');
});

// --- reading the game files ---
let db;
let files; // what the mirror answers: { skins } | { status } | Error
const requests = [];
const sent = [];
const webhookUrl = config.patchWebhookUrl;

before(async () => {
  db = await createMemoryDb();
  setDbForTests(db);
  setMapFetch(async (url, init) => {
    requests.push(init?.headers || {});
    if (files instanceof Error) throw files;
    if (files.status) return new Response(null, { status: files.status });
    const body = JSON.stringify({ '{a1}': { characters: ['x'], mapSkins: files.skins.map((s) => `Maps/Shipping/Map11/MapSkins/${s}`), InitialVisibilityMask: 1 } });
    return new Response(body, { headers: { 'last-modified': files.modified || 'Tue, 01 Dec 2026 00:59:16 GMT' } });
  });
  setWebhookFetch(async (url, init) => { sent.push(JSON.parse(init.body).content); return new Response(null, { status: 204 }); });
  config.patchWebhookUrl = 'https://example.invalid/webhook';
});
after(() => { setMapFetch(null); config.patchWebhookUrl = webhookUrl; });

test('the daily check follows the winter map in and out of the game', async () => {
  // Summer: nothing is fetched.
  files = { skins: ['Default', 'Bloom'] };
  assert.equal(await checkMapSignal(db, { now: at('2026-07-01') }), null);
  assert.equal(requests.length, 0);

  // 2 December, no winter map in the files: the calendar says winter.
  let info = await runMapCheck(db, { now: at('2026-12-02'), notify: true });
  assert.deepEqual([info.theme, info.reason], ['winter', 'dates']);
  assert.deepEqual(info.signal.skins, ['Default', 'Bloom']);
  assert.equal(sent.length, 0, 'nothing changed, nothing to report');

  // Riot ships the winter map.
  files = { skins: ['Default', 'Bloom', 'Winter_SR'], modified: 'Wed, 09 Dec 2026 01:00:00 GMT' };
  info = await runMapCheck(db, { now: at('2026-12-09'), notify: true });
  assert.deepEqual([info.theme, info.reason], ['winter', 'game']);
  assert.deepEqual(info.signal.added, ['Winter_SR']);
  assert.match(sent.at(-1), /Winter_SR/);

  // Unchanged files answer 304 and keep the result.
  files = { status: 304 };
  info = await runMapCheck(db, { now: at('2026-12-10') });
  assert.equal(requests.at(-1)['If-Modified-Since'], 'Wed, 09 Dec 2026 01:00:00 GMT');
  assert.deepEqual([info.theme, info.reason, info.signal.error], ['winter', 'game', null]);

  // The mirror is down: the last result stays, the error is noted.
  files = new Error('connect ETIMEDOUT');
  info = await runMapCheck(db, { now: at('2026-12-11') });
  assert.deepEqual([info.theme, info.reason], ['winter', 'game']);
  assert.match(info.signal.error, /ETIMEDOUT/);

  // The winter map leaves the game on 29 December: the classic map is back at once, and the operator is told.
  files = { skins: ['Default', 'Bloom'], modified: 'Tue, 29 Dec 2026 01:00:00 GMT' };
  info = await runMapCheck(db, { now: at('2026-12-29'), notify: true });
  assert.deepEqual([info.theme, info.reason], ['classic', 'game_ended']);
  assert.deepEqual(info.signal.removed, ['Winter_SR']);
  assert.match(sent.at(-1), /normale Karte ist wieder aktiv/);
});

test('a broken file never changes the map', async () => {
  const before = await mapThemeInfo(db, { now: at('2026-12-30'), fresh: true });
  setMapFetch(async () => new Response('{"nothing":"here"}'));
  const info = await runMapCheck(db, { now: at('2026-12-30'), force: true });
  assert.equal(info.theme, before.theme);
  assert.match(info.signal.error, /not found/);
});

test('the site config carries the theme, and the admin can set it', async () => {
  invalidateMapTheme();
  const login = await call('POST', 'admin/login', { body: { password: 'admin-test-password' }, ip: '10.9.1.1' });
  const admin = login.setCookie.map((c) => c.split(';')[0]).find((c) => c.startsWith('ls_admin='));
  assert.equal((await call('PUT', 'admin/map-theme', { body: { mode: 'winter' } })).status, 401, 'admins only');

  for (const mode of ['winter', 'classic', 'bloodmoon', 'highnoon', 'katarina']) {
    const set = await call('PUT', 'admin/map-theme', { cookie: admin, body: { mode } });
    assert.deepEqual([set.body.mode, set.body.theme, set.body.reason], [mode, mode, 'manual']);
    assert.equal((await call('GET', 'config')).body.mapTheme, mode);
  }
  assert.equal((await call('PUT', 'admin/map-theme', { cookie: admin, body: { mode: 'summer' } })).status, 400);
  const auto = await call('PUT', 'admin/map-theme', { cookie: admin, body: { mode: 'auto' } });
  assert.equal(auto.body.mode, 'auto');
  assert.ok(['winter', 'classic'].includes((await call('GET', 'config')).body.mapTheme));
  assert.equal((await call('GET', 'admin/data', { cookie: admin })).body.map.mode, 'auto');
});
