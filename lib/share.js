// Build links (/b/<code>): a compact, signed snapshot of one roll (champion, position, spin type, build).
// Only the server creates codes, so nobody can pass off a made-up build as a LeagueSlots roll.
// Opening a link only shows the build; it never creates a challenge or points.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config, POSITIONS } from './config.js';
import { HttpError } from './http.js';

const MAX_LENGTH = 2000;
const SKILL = /^[QWER]( > [QWER]){0,3}$/;
const sign = (body) => createHmac('sha256', `share:${config.sessionSecret}`).update(body).digest('base64url').slice(0, 22);
const bad = () => new HttpError(400, 'invalid_build_link', 'This build link is broken or outdated.');

// build: the resolved build snapshot as stored with a challenge or room spin (not the localized view).
export function shareCode({ championId, position, spinType, build }) {
  if (!config.sessionSecret || !championId) return null;
  const ids = (list) => (list || []).map((it) => it.ids?.[0]).filter((v) => v != null);
  const payload = { c: championId, p: position, t: spinType };
  if (build) {
    payload.b = {
      n: build.name, g: build.generated ? 1 : 0, sk: build.skill || undefined,
      k: build.keystone?.id, s: build.secondaryStyle?.id, sp: (build.spells || []).map((s) => s.key),
      co: ids(build.core), op: ids(build.optional), si: ids(build.situational), bo: ids(build.boots), m: build.minCore,
      by: build.by ? [build.by.author || '', build.by.source || '', build.by.url || '', build.by.patch || ''] : undefined,
    };
  }
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body)}`;
}

// Whose idea a build is, as carried in a link: [author, source, url, patch]. Only a plain https link is taken.
function readCredit(v) {
  if (!Array.isArray(v)) return null;
  const [author, source, url, patch] = v.map((x) => (typeof x === 'string' ? x : ''));
  if (!author && !source) return null;
  return { author: author.slice(0, 40) || null, source: source.slice(0, 40) || null, url: url.startsWith('https://') && url.length <= 300 ? url : null, patch: patch.slice(0, 12) || null };
}

// Turns a code back into a build snapshot, using the current patch for names and pictures.
export function readShare(code, core) {
  if (typeof code !== 'string' || code.length > MAX_LENGTH || !config.sessionSecret) throw bad();
  const [body, mac = ''] = code.split('.');
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(body || ''));
  if (!body || a.length !== b.length || !timingSafeEqual(a, b)) throw bad();
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { throw bad(); }
  const champion = core.championById.get(p?.c);
  if (!champion || !POSITIONS.includes(p.p) || !['normal', 'gold'].includes(p.t)) throw bad();

  let build = null;
  if (p.b && typeof p.b === 'object') {
    const item = (id) => (core.items[id] ? { name: core.items[id].name, ids: [Number(id)], gold: core.items[id].gold } : null);
    const list = (v) => (Array.isArray(v) ? v.slice(0, 12).map(item).filter(Boolean) : []);
    const rune = (id) => core.runeById.get(Number(id));
    const ks = rune(p.b.k);
    const primary = ks && !ks.style ? rune(ks.styleId) : null;
    const secondary = rune(p.b.s);
    const coreItems = list(p.b.co);
    build = {
      name: String(p.b.n || '').slice(0, 60),
      generated: Boolean(p.b.g),
      skill: typeof p.b.sk === 'string' && SKILL.test(p.b.sk) ? p.b.sk : null,
      keystone: ks && !ks.style ? { id: ks.id, name: ks.name, icon: ks.icon, styleId: ks.styleId } : null,
      primaryStyle: primary ? { id: primary.id, name: primary.name, icon: primary.icon } : null,
      secondaryStyle: secondary?.style ? { id: secondary.id, name: secondary.name, icon: secondary.icon } : null,
      spells: (Array.isArray(p.b.sp) ? p.b.sp.slice(0, 2) : []).map((k) => core.spellByKey.get(Number(k))).filter(Boolean)
        .map((s) => ({ key: s.key, id: s.id, name: s.name, image: s.image })),
      core: coreItems,
      optional: list(p.b.op),
      situational: list(p.b.si),
      boots: list(p.b.bo),
      minCore: Math.max(1, Math.min(Number(p.b.m) || 1, coreItems.length || 1)),
      by: readCredit(p.b.by),
    };
  }
  return { champion, position: p.p, spinType: p.t, build };
}
