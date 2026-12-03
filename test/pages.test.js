// Parts of the page that can be checked without a browser: files that have to stay in step, and code of the page
// that does not touch the page itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getCore } from '../lib/ddragon.js';
import { itemSet } from '../public/js/itemset.js';
import { LANGS } from '../public/js/i18n.js';

const pub = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

test('the page for an address that leads nowhere is the page itself', () => {
  // Vercel answers an unknown address with public/404.html (status 404). It is a copy of index.html, so the visitor
  // gets the menu, their language and a way back; the page then shows "not found" (routeOf in public/js/app.js).
  assert.equal(pub('404.html'), pub('index.html'), 'public/404.html must be a copy of public/index.html');
  assert.match(pub('robots.txt'), /^Sitemap: https:\/\/\S+\/sitemap\.xml$/m);
  for (const path of ['/play', '/collection', '/leaderboard', '/privacy', '/impressum']) assert.ok(pub('sitemap.xml').includes(`${path}</loc>`), path);
});

test('item set for the League client: the shape the client reads, real item ids, nothing without items', async () => {
  const core = await getCore();
  const ids = Object.keys(core.items).slice(0, 12);
  const item = (id) => ({ id: Number(id), name: core.items[id].name, img: 'x', gold: 1 });
  const label = (part) => `[${part}]`;
  const ahri = core.championById.get('Ahri');
  // a Gold Spin: its Fun Build
  const gold = itemSet({
    spinType: 'gold', position: 'MIDDLE', champion: { id: 'Ahri', key: ahri.key, name: 'Ahri' },
    build: { core: ids.slice(0, 3).map(item), optional: [item(ids[3])], situational: [], boots: [item(ids[4])] },
  }, { label, positionName: 'Mid' });
  assert.deepEqual(Object.keys(gold), ['title', 'associatedMaps', 'associatedChampions', 'blocks']);
  assert.equal(gold.title, 'LeagueSlots - Ahri (Mid)');
  assert.deepEqual(gold.associatedMaps, [11]);
  assert.deepEqual(gold.associatedChampions, [Number(ahri.key)]);
  assert.deepEqual(gold.blocks.map((b) => b.type), ['[core]', '[boots]', '[optional]'], 'empty blocks are left out');
  assert.deepEqual(gold.blocks[0].items, ids.slice(0, 3).map((id) => ({ id: String(id), count: 1 })), 'core items in their order, ids as text');
  for (const b of gold.blocks) for (const it of b.items) assert.ok(core.items[it.id], `item ${it.id} exists`);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(gold)));
  // a normal spin: the recommended build, with what a statistics import adds; the champion's number from the game data
  const normal = itemSet({
    spinType: 'normal', position: 'MIDDLE', champion: { id: 'Ahri', name: 'Ahri' },
    guide: { core: ids.slice(0, 2).map(item), starter: [item(ids[5])], fourth: [item(ids[6]), item(ids[7])], boots: [], optional: [], situational: [], alts: [{ items: ids.slice(8, 11).map(item) }, { items: [] }] },
  }, { label, positionName: 'Mid', championKey: ahri.key });
  assert.deepEqual(normal.blocks.map((b) => b.type), ['[starter]', '[core]', '[fourth]', '[alt] 1']);
  assert.deepEqual(normal.associatedChampions, [Number(ahri.key)]);
  // nothing to hand over: a normal spin without a recommended build, a gold spin whose build is missing
  assert.equal(itemSet({ spinType: 'normal', position: 'TOP', champion: { id: 'Ahri', name: 'Ahri' }, guide: null }, { label, positionName: 'Top' }), null);
  assert.equal(itemSet({ spinType: 'gold', position: 'TOP', champion: { id: 'Ahri', name: 'Ahri' }, build: null, guide: { core: [item(ids[0])] } }, { label, positionName: 'Top' }), null);
  // a champion number that is not one is left out, not made up
  assert.deepEqual(itemSet({ spinType: 'gold', position: 'TOP', champion: { id: 'X', name: 'X' }, build: { core: [item(ids[0])] } }, { label, positionName: 'Top' }).associatedChampions, []);
});

test('translations: one file per language, no text without an English one, the same blanks to fill', async () => {
  const { default: en } = await import('../public/js/i18n/en.js');
  const blanks = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  assert.deepEqual(LANGS.map((l) => l.code), ['en', 'de', 'es', 'fr', 'zh', 'ja', 'ko']);
  for (const { code } of LANGS.filter((l) => l.code !== 'en')) {
    const { default: dict } = await import(`../public/js/i18n/${code}.js`);
    assert.ok(Object.keys(dict).length > 300, `${code}: the file is there`);
    for (const [key, text] of Object.entries(dict)) {
      assert.ok(Object.hasOwn(en, key), `${code}: "${key}" has no English text (English is what a missing text falls back to)`);
      assert.equal(typeof text, 'string', `${code}: "${key}"`);
      // a blank the English text does not have would be shown as it is written, braces and all
      for (const b of blanks(text).split(',').filter(Boolean)) assert.ok(blanks(en[key]).split(',').includes(b), `${code}: "${key}" fills {${b}}, which the English text does not have`);
    }
  }
});

test('sharper pictures: the large champion picture from the square one, and the stage pictures the page asks for exist', async () => {
  const { largePic, picSet } = await import('../public/js/util.js');
  const square = (id) => `https://ddragon.leagueoflegends.com/cdn/16.23.1/img/champion/${id}.png`;
  assert.equal(largePic(square('Ahri')), 'https://ddragon.leagueoflegends.com/cdn/img/champion/tiles/Ahri_0.jpg');
  // Riot keeps this one picture under its old spelling
  assert.equal(largePic(square('Fiddlesticks')), 'https://ddragon.leagueoflegends.com/cdn/img/champion/tiles/FiddleSticks_0.jpg');
  // anything that is not a champion's square picture has no larger one, and gets no second address
  for (const other of ['/assets/logo.svg', 'https://ddragon.leagueoflegends.com/cdn/16.23.1/img/item/1001.png', '', null]) {
    assert.equal(largePic(other), null);
    assert.equal(picSet(other), '');
  }
  assert.match(picSet(square('Ahri')), /^ srcset="[^"]+Ahri\.png 1x, [^"]+tiles\/Ahri_0\.jpg 2x"$/);
  // every stage picture named in stage.js is a file, in the size its name says
  const stage = readFileSync(new URL('../public/js/stage.js', import.meta.url), 'utf8');
  const files = [...stage.matchAll(/'(\/assets\/rift\/[\w-]+\.jpg)\?v=\d+'/g)].map((m) => m[1]);
  assert.equal(files.length, 4);
  for (const file of files) {
    const bytes = readFileSync(new URL(`../public${file}`, import.meta.url));
    // a JPEG's size stands in its frame header (marker FFC0 or FFC2: height, then width)
    let at = 2; let size = null;
    while (at < bytes.length && !size) {
      const marker = bytes[at + 1]; const len = bytes.readUInt16BE(at + 2);
      if (marker === 0xc0 || marker === 0xc2) size = [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
      at += 2 + len;
    }
    assert.deepEqual(size, /3840/.test(file) ? [3840, 2160] : [2560, 1440], file);
  }
});
