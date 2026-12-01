// Sounds: the champion roll is a sample (assets/sounds/champion-roll.mp3); everything else is synthesized here.
import { store } from './util.js';

let ctx = null;
let noiseBuf = null;
let whooshBuf = null;
let revIR = null;
let enabled = store.get('ls_sound', true);

export const soundOn = () => enabled;
export function setSound(on) { enabled = on; store.set('ls_sound', on); if (!on) stopRoll(); }

function audio() {
  if (!enabled) return null;
  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (ctx.state === 'suspended') ctx.resume();
  decodeRoll(ctx);
  return ctx;
}
export const unlockAudio = () => { audio(); };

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
  s.connect(hp).connect(pk).connect(g).connect(c.destination); s.start(t); s.stop(t + 0.016);
  const o = c.createOscillator(); const og = c.createGain(); o.type = 'sine';
  const pf = 2100 * (0.95 + Math.random() * 0.1);
  o.frequency.setValueAtTime(pf, t); o.frequency.exponentialRampToValueAtTime(pf * 0.78, t + 0.018);
  og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.18, t + 0.0008); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.022);
  o.connect(og).connect(c.destination); o.start(t); o.stop(t + 0.025);
}

// Soft landing when the position is decided.
export function land() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.18);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.28, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.32);
  [880, 1318.5].forEach((f, i) => {
    const s = c.createOscillator(); const sg = c.createGain(); s.type = 'triangle'; s.frequency.value = f;
    const st = t + 0.02 + i * 0.05;
    sg.gain.setValueAtTime(0.0001, st); sg.gain.exponentialRampToValueAtTime(0.06, st + 0.01); sg.gain.exponentialRampToValueAtTime(0.0001, st + 0.5);
    s.connect(sg).connect(c.destination); s.start(st); s.stop(st + 0.55);
  });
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
  const wet = c.createGain(); wet.gain.value = 0.28; verb.connect(wet).connect(c.destination);
  const ws = c.createBufferSource(); ws.buffer = whooshBuf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(6500, hit);
  const wg = c.createGain(); wg.gain.setValueAtTime(0.0001, t); wg.gain.exponentialRampToValueAtTime(0.28, hit - 0.01); wg.gain.exponentialRampToValueAtTime(0.0001, hit + 0.04);
  ws.connect(bp).connect(wg); wg.connect(c.destination); wg.connect(verb); ws.start(t); ws.stop(hit + 0.05);
  const th = c.createOscillator(); const tg = c.createGain(); th.type = 'sine';
  th.frequency.setValueAtTime(130, hit); th.frequency.exponentialRampToValueAtTime(55, hit + 0.25);
  tg.gain.setValueAtTime(0.0001, hit); tg.gain.exponentialRampToValueAtTime(0.35, hit + 0.005); tg.gain.exponentialRampToValueAtTime(0.0001, hit + 0.3);
  th.connect(tg).connect(c.destination); th.start(hit); th.stop(hit + 0.32);
  [[1046.5, 0.1], [2093, 0.06], [2888, 0.05], [4259, 0.03], [5651, 0.02]].forEach(([f, a], j) => {
    const o = c.createOscillator(); const o2 = c.createOscillator(); const g = c.createGain();
    o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f; o2.detune.value = 7;
    const st = hit + j * 0.012;
    g.gain.setValueAtTime(0.0001, st); g.gain.exponentialRampToValueAtTime(a, st + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, st + 1.0);
    o.connect(g); o2.connect(g); g.connect(c.destination); g.connect(verb);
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
  bo.connect(bg).connect(c.destination); bo.start(t); bo.stop(t + 1.4);
  [261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
    const d = i * 0.08; const o = c.createOscillator(); const o2 = c.createOscillator(); const g = c.createGain();
    o.type = 'triangle'; o2.type = 'sawtooth'; o2.detune.value = 8; o.frequency.value = f; o2.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.9);
    o.connect(g); o2.connect(g); g.connect(c.destination); o.start(t + d); o2.start(t + d); o.stop(t + d + 0.95); o2.stop(t + d + 0.95);
  });
  for (let j = 0; j < 24; j++) {
    const dd = 0.4 + j * 0.05; const so = c.createOscillator(); const sg = c.createGain();
    so.type = 'triangle'; so.frequency.value = 1200 + Math.random() * 2400;
    sg.gain.setValueAtTime(0.0001, t + dd); sg.gain.exponentialRampToValueAtTime(0.08, t + dd + 0.01); sg.gain.exponentialRampToValueAtTime(0.0001, t + dd + 0.2);
    so.connect(sg).connect(c.destination); so.start(t + dd); so.stop(t + dd + 0.22);
  }
}

// Role lock-in: short punchy thump with a dusty click.
export function impact() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator(); const g = c.createGain(); o.type = 'sine';
  o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.22);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.32);
  const s = c.createBufferSource(); s.buffer = noise(c);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
  const ng = c.createGain(); ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(0.22, t + 0.003); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  s.connect(lp).connect(ng).connect(c.destination); s.start(t); s.stop(t + 0.1);
}

// Card flip: a quick airy "fwip".
export function flip() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const s = c.createBufferSource(); s.buffer = noise(c);
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
  bp.frequency.setValueAtTime(900, t); bp.frequency.exponentialRampToValueAtTime(4000, t + 0.09);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
  s.connect(bp).connect(g).connect(c.destination); s.start(t); s.stop(t + 0.1);
}

// Short vibration on phones that support it (follows the sound setting).
export function buzz(pattern) {
  try { if (enabled && navigator.vibrate) navigator.vibrate(pattern); } catch { /* not supported */ }
}

// Role roulette: a soft pluck that climbs a pentatonic ladder as the roulette slows down (u: 0 → 1).
const LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
export function note(u) {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const step = LADDER[Math.min(LADDER.length - 1, Math.max(0, Math.floor(u * LADDER.length)))];
  const o = c.createOscillator(); const g = c.createGain(); o.type = 'triangle';
  o.frequency.value = 392 * Math.pow(2, step / 12);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.24);
}

// The final bolt: a bright crack, then a short roll of thunder.
export function zap() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  const o = c.createOscillator(); const g = c.createGain(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(2600, t); o.frequency.exponentialRampToValueAtTime(180, t + 0.14);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.13, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.18);
  const n = Math.floor(c.sampleRate * 0.9);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.2);
  const s = c.createBufferSource(); s.buffer = buf;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass';
  lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(140, t + 0.8);
  const ng = c.createGain(); ng.gain.value = 0.28;
  s.connect(lp).connect(ng).connect(c.destination); s.start(t + 0.03); s.stop(t + 0.95);
}

// Gold glitter over the roll sample's reveal (the full fanfare is only used when the sample is not playing).
export function sparkle() {
  const c = audio(); if (!c) return;
  const t = c.currentTime;
  for (let j = 0; j < 26; j++) {
    const dd = 0.12 + j * 0.05; const so = c.createOscillator(); const sg = c.createGain();
    so.type = 'triangle'; so.frequency.value = 1400 + Math.random() * 2600;
    sg.gain.setValueAtTime(0.0001, t + dd); sg.gain.exponentialRampToValueAtTime(0.07, t + dd + 0.01); sg.gain.exponentialRampToValueAtTime(0.0001, t + dd + 0.22);
    so.connect(sg).connect(c.destination); so.start(t + dd); so.stop(t + dd + 0.24);
  }
}

/* ---------- the champion roll sample ---------- */
// A ratchet rattling fast, five slowing clunks, a pause, then the reveal (timeline in reel.js). The file is
// fetched when the play page opens and decoded once sound is unlocked; the reels run by its clock.
const ROLL_URL = '/assets/sounds/champion-roll.mp3';
export const REVEAL_AT = 6.065; // where the reveal starts in the file (seconds)
let rollBytes = null;  // Promise<ArrayBuffer | null>
let rollBuffer = null;
let rollShift = 0;     // this browser's decoder offset in seconds, measured on the reveal
let decoding = false;
let current = null;    // the sample that is playing

export function preloadRoll() {
  if (!rollBytes) rollBytes = fetch(ROLL_URL).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
  if (ctx) decodeRoll(ctx);
}

function decodeRoll(c) {
  if (rollBuffer || decoding || !rollBytes) return;
  decoding = true;
  rollBytes.then((bytes) => {
    if (!bytes) { rollBytes = null; return null; }
    // decodeAudioData takes the buffer away, so it gets a copy
    return new Promise((resolve, reject) => { c.decodeAudioData(bytes.slice(0), resolve, reject); });
  }).then((buf) => {
    if (!buf) return;
    rollShift = measureShift(buf);
    rollBuffer = buf;
  }).catch(() => { /* the built-in ticks are used instead */ }).finally(() => { decoding = false; });
}

// MP3 decoders differ by a few milliseconds at the start. The reveal is a sharp onset, so it shows the offset.
function measureShift(buf) {
  const a = buf.getChannelData(0);
  const b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a;
  const v = (i) => Math.abs(a[i] + b[i]) / 2;
  let peak = 0;
  for (let i = 0; i < a.length; i++) { const x = v(i); if (x > peak) peak = x; }
  for (let i = Math.floor(5.6 * buf.sampleRate); i < a.length; i++) {
    if (v(i) > peak * 0.12) { const shift = i / buf.sampleRate - 6.0647; return Math.abs(shift) < 0.08 ? shift : 0; }
  }
  return 0;
}

// Starts the sample (from: seconds into the file). Returns null if it cannot play right now: sound off, not
// loaded yet, or the browser has not unlocked audio.
export function playRoll({ from = 0 } = {}) {
  const c = audio();
  if (!c || !rollBuffer || c.state !== 'running') return null;
  stopRoll();
  const src = c.createBufferSource(); src.buffer = rollBuffer;
  const g = c.createGain(); g.gain.value = 0.75;
  src.connect(g).connect(c.destination);
  const t0 = c.currentTime + 0.03;
  const offset = from + rollShift; // a negative offset means: start a moment later instead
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

// Seconds since the roll started: by the sound while it plays, so picture and sound stay together, otherwise by
// the wall clock.
// The audio clock itself moves in steps (a few milliseconds in most browsers, 20 ms and more in Safari on iPad
// and iPhone), which makes anything that follows it directly stutter. So the reel runs on the smooth wall clock
// and is only kept in line with the sound: `lead` is how far the sound is ahead of the wall clock, read at the
// moments the audio clock steps. If the audio clock stalls (the browser suspended audio), the wall clock goes on
// alone.
export function rollClock(sample) {
  const p0 = performance.now();
  if (!sample) return () => (performance.now() - p0) / 1000;
  let lead = null; let lastAudio = -Infinity; let lastStep = p0; let alone = false; let out = 0;
  return () => {
    const now = performance.now();
    const wall = (now - p0) / 1000;
    if (!alone) {
      const a = sample.time();
      if (a > lastAudio) {
        // Just after a step the audio clock is exact; between steps it lags. So the largest lead seen is the
        // true one: follow it up quickly, and come down only when the sound is clearly behind (a glitch).
        const d = a - wall;
        if (lead === null) lead = d;
        else if (d > lead) lead += (d - lead) * 0.5;
        else if (d < lead - 0.03) lead += (d - lead + 0.03) * 0.1;
        lastAudio = a; lastStep = now;
      } else if (now - lastStep > 300) alone = true;
    }
    out = Math.max(out, wall + (lead ?? 0)); // never backwards
    return out;
  };
}
