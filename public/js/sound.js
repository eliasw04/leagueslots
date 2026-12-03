// Sounds: the champion roll and the role roulette are samples (assets/sounds/); everything else is synthesized here.
import { store } from './util.js';

let ctx = null;
let noiseBuf = null;
let whooshBuf = null;
let revIR = null;
let enabled = store.get('ls_sound', true);

export const soundOn = () => enabled;
export function setSound(on) { enabled = on; store.set('ls_sound', on); if (!on) { stopRoll(); stopRole(); } }

function audio() {
  if (!enabled) return null;
  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (ctx.state === 'suspended') ctx.resume();
  decode(ROLL, ctx);
  decode(ROLE, ctx);
  return ctx;
}
export const unlockAudio = () => { audio(); };

// Everything is heard through one volume. On a desktop (a mouse, with speakers or headphones) the sounds were too
// loud next to whatever else is playing there; phones and tablets keep the full level.
// The player sets it with a slider (settings, in the menu bar) from 0 to 100. The slider starts at 50, and 50 is
// the level the site has always had: a fifth of the full level on a desktop. 100 is twice that.
const DESKTOP_VOLUME = 0.2;
const onDesktop = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const VOLUME_START = 50;
const clampVolume = (v) => (Number.isFinite(Number(v)) ? Math.min(100, Math.max(0, Math.round(Number(v)))) : VOLUME_START);
let volume = clampVolume(store.get('ls_volume', VOLUME_START));
const level = () => (onDesktop() ? DESKTOP_VOLUME : 1) * (volume / VOLUME_START);
let master = null;
let limiter = null;
// Above the full level (a phone with the slider past the middle) the sound goes through a limiter, so that it gets
// louder without crackling; up to the full level it goes straight to the speakers, as it always did.
function wire(c) {
  master.disconnect();
  if (level() > 1) {
    if (!limiter || limiter.context !== c) {
      limiter = c.createDynamicsCompressor();
      limiter.threshold.value = -3; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.12;
      limiter.connect(c.destination);
    }
    master.connect(limiter);
  } else master.connect(c.destination);
}
function speakers(c) {
  if (!master || master.context !== c) {
    master = c.createGain();
    master.gain.value = level();
    wire(c);
  }
  return master;
}
export const getVolume = () => volume;
export function setVolume(value) {
  volume = clampVolume(value);
  store.set('ls_volume', volume);
  if (!master) return;
  wire(master.context);
  master.gain.setTargetAtTime(level(), master.context.currentTime, 0.015);
}

function noise(c) {
  if (!noiseBuf) {
    const n = Math.floor(c.sampleRate * 0.1);
    noiseBuf = c.createBuffer(1, n, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

// Crisp, dry ratchet click for every item passing the marker.
export function tick() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const s = c.createBufferSource(); s.buffer = noise(c);
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
  const pk = c.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 4800; pk.Q.value = 2; pk.gain.value = 9;
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.6, t + 0.0004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);
  s.connect(hp).connect(pk).connect(g).connect(speakers(c)); s.start(t); s.stop(t + 0.016);
  const o = c.createOscillator(); const og = c.createGain(); o.type = 'sine';
  const pf = 2100 * (0.95 + Math.random() * 0.1);
  o.frequency.setValueAtTime(pf, t); o.frequency.exponentialRampToValueAtTime(pf * 0.78, t + 0.018);
  og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.18, t + 0.0008); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.022);
  o.connect(og).connect(speakers(c)); o.start(t); o.stop(t + 0.025);
}

// Champion reveal: rising airy whoosh, soft thump, shimmering chime with reverb tail.
export function reveal() {
  const c = audio(); if (!c) return;
  const t = c.currentTime; const hit = t + 0.2;
  if (!whooshBuf) {
    const n = Math.floor(c.sampleRate * 0.4); whooshBuf = c.createBuffer(1, n, c.sampleRate);
    const d = whooshBuf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }
  if (!revIR) {
    const m = Math.floor(c.sampleRate * 1.8); revIR = c.createBuffer(2, m, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const r = revIR.getChannelData(ch); for (let i = 0; i < m; i++) r[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / m, 3); }
  }
  const verb = c.createConvolver(); verb.buffer = revIR;
  const wet = c.createGain(); wet.gain.value = 0.28; verb.connect(wet).connect(speakers(c));
  const ws = c.createBufferSource(); ws.buffer = whooshBuf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(6500, hit);
  const wg = c.createGain(); wg.gain.setValueAtTime(0.0001, t); wg.gain.exponentialRampToValueAtTime(0.28, hit - 0.01); wg.gain.exponentialRampToValueAtTime(0.0001, hit + 0.04);
  ws.connect(bp).connect(wg); wg.connect(speakers(c)); wg.connect(verb); ws.start(t); ws.stop(hit + 0.05);
  const th = c.createOscillator(); const tg = c.createGain(); th.type = 'sine';
  th.frequency.setValueAtTime(130, hit); th.frequency.exponentialRampToValueAtTime(55, hit + 0.25);
  tg.gain.setValueAtTime(0.0001, hit); tg.gain.exponentialRampToValueAtTime(0.35, hit + 0.005); tg.gain.exponentialRampToValueAtTime(0.0001, hit + 0.3);
  th.connect(tg).connect(speakers(c)); th.start(hit); th.stop(hit + 0.32);
  [[1046.5, 0.1], [2093, 0.06], [2888, 0.05], [4259, 0.03], [5651, 0.02]].forEach(([f, a], j) => {
    const o = c.createOscillator(); const o2 = c.createOscillator(); const g = c.createGain();
    o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f; o2.detune.value = 7;
    const st = hit + j * 0.012;
    g.gain.setValueAtTime(0.0001, st); g.gain.exponentialRampToValueAtTime(a, st + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, st + 1.0);
    o.connect(g); o2.connect(g); g.connect(speakers(c)); g.connect(verb);
    o.start(st); o2.start(st); o.stop(st + 1.05); o2.stop(st + 1.05);
  });
}

// Gold Spin: bass boom, triumphant rising chord, long shimmer.
export function gold() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const bo = c.createOscillator(); const bg = c.createGain(); bo.type = 'sine';
  bo.frequency.setValueAtTime(110, t); bo.frequency.exponentialRampToValueAtTime(55, t + 1.2);
  bg.gain.setValueAtTime(0.0001, t); bg.gain.exponentialRampToValueAtTime(0.32, t + 0.05); bg.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
  bo.connect(bg).connect(speakers(c)); bo.start(t); bo.stop(t + 1.4);
  [261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
    const d = i * 0.08; const o = c.createOscillator(); const o2 = c.createOscillator(); const g = c.createGain();
    o.type = 'triangle'; o2.type = 'sawtooth'; o2.detune.value = 8; o.frequency.value = f; o2.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.9);
    o.connect(g); o2.connect(g); g.connect(speakers(c)); o.start(t + d); o2.start(t + d); o.stop(t + d + 0.95); o2.stop(t + d + 0.95);
  });
  for (let j = 0; j < 24; j++) {
    const dd = 0.4 + j * 0.05; const so = c.createOscillator(); const sg = c.createGain();
    so.type = 'triangle'; so.frequency.value = 1200 + Math.random() * 2400;
    sg.gain.setValueAtTime(0.0001, t + dd); sg.gain.exponentialRampToValueAtTime(0.08, t + dd + 0.01); sg.gain.exponentialRampToValueAtTime(0.0001, t + dd + 0.2);
    so.connect(sg).connect(speakers(c)); so.start(t + dd); so.stop(t + dd + 0.22);
  }
}

// Role lock-in while the sample is not loaded: short punchy thump with a dusty click.
export function impact() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator(); const g = c.createGain(); o.type = 'sine';
  o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.22);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(g).connect(speakers(c)); o.start(t); o.stop(t + 0.32);
  const s = c.createBufferSource(); s.buffer = noise(c);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
  const ng = c.createGain(); ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(0.22, t + 0.003); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  s.connect(lp).connect(ng).connect(speakers(c)); s.start(t); s.stop(t + 0.1);
}

// Card flip: a quick airy "fwip".
export function flip() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const s = c.createBufferSource(); s.buffer = noise(c);
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
  bp.frequency.setValueAtTime(900, t); bp.frequency.exponentialRampToValueAtTime(4000, t + 0.09);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
  s.connect(bp).connect(g).connect(speakers(c)); s.start(t); s.stop(t + 0.1);
}

// Short vibration on phones that support it (follows the sound setting).
export function buzz(pattern) {
  try { if (enabled && navigator.vibrate) navigator.vibrate(pattern); } catch { /* not supported */ }
}

// The final bolt while the sample is not loaded: a bright crack, then a short roll of thunder.
export function zap() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator(); const g = c.createGain(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(2600, t); o.frequency.exponentialRampToValueAtTime(180, t + 0.14);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.13, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  o.connect(g).connect(speakers(c)); o.start(t); o.stop(t + 0.18);
  const n = Math.floor(c.sampleRate * 0.9);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.2);
  const s = c.createBufferSource(); s.buffer = buf;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(140, t + 0.8);
  const ng = c.createGain(); ng.gain.value = 0.28;
  s.connect(lp).connect(ng).connect(speakers(c)); s.start(t + 0.03); s.stop(t + 0.95);
}

// Gold glitter over the roll sample's reveal (the full fanfare is only used when the sample is not playing).
export function sparkle() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  for (let j = 0; j < 26; j++) {
    const dd = 0.12 + j * 0.05; const so = c.createOscillator(); const sg = c.createGain();
    so.type = 'triangle'; so.frequency.value = 1400 + Math.random() * 2600;
    sg.gain.setValueAtTime(0.0001, t + dd); sg.gain.exponentialRampToValueAtTime(0.07, t + dd + 0.01); sg.gain.exponentialRampToValueAtTime(0.0001, t + dd + 0.22);
    so.connect(sg).connect(speakers(c)); so.start(t + dd); so.stop(t + dd + 0.24);
  }
}

/* ---------- samples ---------- */
// The files are fetched and decoded when the play page opens. MP3 decoders differ by a few milliseconds at the
// start, so each file has a sharp onset at a known time that shows this browser's offset.
const sample = (url, onset) => ({ url, onset, bytes: null, buffer: null, shift: 0, decoding: false });
// A ratchet that ticks ever more slowly, a pause, then the reveal (timeline in reel.js); the reels run by its clock.
const ROLL = sample('/assets/sounds/champion-roll.mp3', { from: 5.6, level: 0.12, at: 6.0647 });
export const REVEAL_AT = 6.065; // where the reveal starts in the file (seconds)
// The role roulette: six ratchet ticks, one per slot, and the hit when the role locks in (scripts/make-role-sound.py).
const ROLE = sample('/assets/sounds/role-roll.mp3', { from: 0, to: 0.3, level: 0.25, at: 0.0952 });
const ROLE_FIRST = 0.05; const ROLE_SLOT = 0.34; const ROLE_TICKS = 6; const ROLE_LEAD = 0.045;
const ROLE_HIT = 2.15; const ROLE_HIT_LEN = 1.3;
let current = null;    // the roll sample that is playing

// Decoding does not have to wait for the first tap: an offline context may do it right away, so the samples are
// ready for the very first roll.
function decoder() {
  if (ctx) return ctx;
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  try { return Offline ? new Offline(2, 1, 44100) : null; } catch { return null; }
}

export function preloadRoll() {
  for (const s of [ROLL, ROLE]) {
    if (!s.bytes) s.bytes = fetch(s.url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    const c = decoder();
    if (c) decode(s, c);
  }
}

function decode(s, c) {
  if (s.buffer || s.decoding || !s.bytes) return;
  s.decoding = true;
  s.bytes.then((bytes) => {
    if (!bytes) { s.bytes = null; return null; }
    // decodeAudioData takes the buffer away, so it gets a copy
    return new Promise((resolve, reject) => { c.decodeAudioData(bytes.slice(0), resolve, reject); });
  }).then((buf) => {
    if (!buf) return;
    s.shift = measureShift(buf, s.onset);
    s.buffer = buf;
  }).catch(() => { /* the built-in sounds are used instead */ }).finally(() => { s.decoding = false; });
}

// How much later (or earlier) than `at` the onset is found in the decoded file.
function measureShift(buf, { from, to, level, at }) {
  const a = buf.getChannelData(0);
  const b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a;
  const v = (i) => Math.abs(a[i] + b[i]) / 2;
  const i0 = Math.floor(from * buf.sampleRate);
  const i1 = Math.min(a.length, to ? Math.floor(to * buf.sampleRate) : a.length);
  let peak = 0;
  for (let i = i0; i < i1; i++) { const x = v(i); if (x > peak) peak = x; }
  for (let i = i0; i < i1; i++) {
    if (v(i) > peak * level) { const shift = i / buf.sampleRate - at; return Math.abs(shift) < 0.08 ? shift : 0; }
  }
  return 0;
}

// Starts the sample (from: seconds into the file). Returns null if it cannot play right now: sound off, not
// loaded yet, or the browser has not unlocked audio.
export function playRoll({ from = 0 } = {}) {
  const c = audio();
  if (!c || !ROLL.buffer || c.state !== 'running') return null;
  stopRoll();
  const src = c.createBufferSource(); src.buffer = ROLL.buffer;
  const g = c.createGain(); g.gain.value = 0.75;
  src.connect(g).connect(speakers(c));
  const t0 = c.currentTime + 0.03;
  const offset = from + ROLL.shift; // a negative offset means: start a moment later instead
  src.start(t0 + Math.max(0, -offset), Math.max(0, offset));
  const latency = Math.min(0.3, c.outputLatency || c.baseLatency || 0); // what is heard lags the audio clock
  const sample = {
    // Where the sound is right now as it is heard, in seconds of the file.
    time: () => c.currentTime - t0 - latency + from,
    stop(fade = 0.06) {
      if (current === sample) current = null;
      try { g.gain.setTargetAtTime(0, c.currentTime, fade / 3); src.stop(c.currentTime + fade * 2); } catch { /* already stopped */ }
    },
  };
  src.onended = () => { if (current === sample) current = null; };
  current = sample;
  return sample;
}
export function stopRoll() { current?.stop(); }

/* ---------- the role roulette ---------- */
// One ratchet tick per hop, scheduled on the audio clock at once (times: seconds from now, the last one is the
// final hop). The wheel is smaller than the champion reel's: its ticks are a little higher and lighter, and they
// grow heavier as it slows down. Returns null if the sample cannot play (then the built-in tick is used).
let roleTicking = null;
export function roleTicks(times) {
  const c = audio();
  if (!c || !ROLE.buffer || c.state !== 'running') return null;
  stopRole();
  const t0 = c.currentTime + 0.02;
  const total = times[times.length - 1] || 1;
  const out = c.createGain(); out.gain.value = 0.9; out.connect(speakers(c));
  const sources = [];
  let last = -1;
  for (const at of times) {
    let v = Math.floor(Math.random() * (ROLE_TICKS - 1));
    if (v >= last) v++;          // never the same tick twice in a row
    last = v;
    const u = Math.min(1, at / total); // 0 → 1 as the wheel slows down
    const rate = 1.16 - 0.12 * u;
    const src = c.createBufferSource(); src.buffer = ROLE.buffer; src.playbackRate.value = rate;
    const g = c.createGain(); g.gain.value = 0.6 + 0.4 * u;
    src.connect(g).connect(out);
    // the main click lands on the hop; the small clicks before it get as much room as there is
    const lead = Math.min(ROLE_LEAD / rate, Math.max(0, t0 + at - c.currentTime - 0.005));
    const slot = ROLE_FIRST + v * ROLE_SLOT + ROLE.shift;
    const offset = Math.max(0, slot + ROLE_LEAD - lead * rate);
    src.start(t0 + at - lead, offset, Math.max(0.02, slot + ROLE_SLOT - 0.005 - offset));
    sources.push(src);
  }
  const ticking = {
    stop() {
      if (roleTicking === ticking) roleTicking = null;
      try { out.gain.setTargetAtTime(0, c.currentTime, 0.012); } catch { /* closed */ }
      for (const src of sources) { try { src.stop(c.currentTime + 0.06); } catch { /* already over */ } }
    },
  };
  roleTicking = ticking;
  return ticking;
}
export function stopRole() { roleTicking?.stop(); }

// The role locks in: a latch and a short, deep boom. `light` for the quick roulettes of a team roll. Returns false
// if the sample cannot play (then the built-in sounds are used).
let lastHit = -1;
export function roleHit({ light = false } = {}) {
  const c = audio();
  if (!c || !ROLE.buffer || c.state !== 'running') return false;
  const t = c.currentTime;
  if (t - lastHit < 0.12) return true; // several roles locking in at the same moment are one hit
  lastHit = t;
  const src = c.createBufferSource(); src.buffer = ROLE.buffer;
  const g = c.createGain(); g.gain.value = light ? 0.45 : 0.62; // the champion's reveal stays the loudest moment
  if (light) g.gain.setTargetAtTime(0, t + 0.25, 0.12); // shorter, so it is over before the next one
  src.connect(g).connect(speakers(c));
  src.start(t, Math.max(0, ROLE_HIT + ROLE.shift), ROLE_HIT_LEN);
  return true;
}

// Seconds since the roll started: by the sound while it plays, so picture and sound stay together, otherwise by
// the wall clock.
// The audio clock itself moves in steps (a few milliseconds in most browsers, 20 ms and more in Safari on iPad
// and iPhone), which makes anything that follows it directly stutter. So the reel runs on the smooth wall clock
// and is only kept in line with the sound: `lead` is how far the sound is ahead of the wall clock, read at the
// moments the audio clock steps. If the audio clock stalls (the browser suspended audio), the wall clock goes on
// alone.
//
// The clock is asked once per frame, with the frame's own time (see wallClock in reel.js): the reel is placed by
// that even time, not by the moment the code happens to run. And a corrected `lead` is not jumped to: the reel
// closes the gap over the next frames, a few per cent faster or slower, so no single frame moves visibly more.
export function rollClock(sample) {
  const p0 = performance.now();
  if (!sample) return (frame = performance.now()) => Math.max(0, (frame - p0) / 1000);
  let lead = null; let used = null; let lastAudio = -Infinity; let lastStep = p0; let alone = false; let out = 0; let prev = null;
  return (frame = performance.now()) => {
    const now = performance.now(); // the audio clock is read now, so it is compared with now
    if (!alone) {
      const a = sample.time();
      if (a > lastAudio) {
        // Just after a step the audio clock is exact; between steps it lags. So the largest lead seen is the
        // true one: follow it up quickly, and come down only when the sound is clearly behind (a glitch).
        const d = a - (now - p0) / 1000;
        if (lead === null) lead = d;
        else if (d > lead) lead += (d - lead) * 0.5;
        else if (d < lead - 0.03) lead += (d - lead + 0.03) * 0.1;
        lastAudio = a; lastStep = now;
      } else if (now - lastStep > 300) alone = true;
    }
    const dt = prev === null ? 0 : Math.min(0.1, Math.max(0, (frame - prev) / 1000));
    prev = frame;
    if (used === null) used = lead ?? 0;
    else if (lead !== null) {
      const gap = lead - used;
      if (Math.abs(gap) > 0.08) used = lead;                       // far apart (the sound stalled): one cut
      else used += Math.max(-dt * 0.06, Math.min(dt * 0.06, gap)); // else at most 6 % faster or slower
    }
    out = Math.max(out, (frame - p0) / 1000 + used); // never backwards
    return out;
  };
}
