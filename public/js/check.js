// The technical check (any page with ?check in its address): what this browser reports about itself, to find out
// why the page does not run well somewhere. It is only shown to the visitor (who can copy it); nothing is sent.
import { t } from './i18n.js';
import { esc, systemCalm, motionChoice, isLite } from './util.js';
import { modal } from './ui.js';

// The graphics chip the browser draws with. A software renderer (no chip) means that hardware acceleration is off
// or not available, and that everything moving on the page is drawn by the processor.
function graphics() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return { name: 'no WebGL', software: true };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return { name, software: /swiftshader|software|llvmpipe|basic render/i.test(name) };
  } catch { return { name: 'unknown', software: null }; }
}

// Pictures per second over two seconds, and how many of them came late (later than 24 ms after the one before:
// the same measure the champion reel uses to decide whether a device keeps up).
function frames(ms = 2000) {
  return new Promise((resolve) => {
    let first = null; let prev = null; let n = 0; let late = 0;
    const step = (now) => {
      if (first === null) first = now;
      else { n++; if (now - prev > 24) late++; }
      prev = now;
      if (now - first < ms) requestAnimationFrame(step);
      else resolve({ fps: n ? Math.round(n / ((now - first) / 1000)) : 0, late: n ? Math.round((late / n) * 100) : 0 });
    };
    requestAnimationFrame(step);
  });
}

export async function checkDialog() {
  // (measured first, on the page as it is: the dialog's own veil over the page would cost pictures)
  const f = await frames();
  const brands = navigator.userAgentData?.brands?.map((b) => `${b.brand} ${b.version}`).join(', ');
  const g = graphics();
  let plain = false;
  try { plain = sessionStorage.getItem('ls_reel_plain') === '1'; } catch { /* private mode */ }
  const rows = [
    ['Browser', brands || '-'],
    ['User agent', navigator.userAgent],
    ['System asks for less movement (prefers-reduced-motion)', systemCalm() ? 'YES' : 'no'],
    ['Animations on this page', motionChoice() === 'reduced' ? 'off (switched off behind the gear)' : motionChoice() === 'full' ? 'on (switched on behind the gear)' : 'on (no choice made)'],
    ['Graphics', `${g.name}${g.software ? '  → SOFTWARE rendering (hardware acceleration off?)' : ''}`],
    ['Pictures per second (measured before this window opened)', `${f.fps} (late: ${f.late} %)`],
    ['Drawing in this tab', isLite() ? 'LIGHTER (the device did not keep up)' : 'full'],
    ['Champion reel in this tab', plain ? 'PLAIN strip (the device did not keep up earlier)' : 'full'],
    ['Window', `${window.innerWidth} x ${window.innerHeight}, pixel ratio ${window.devicePixelRatio}`],
    ['Processor threads / memory', `${navigator.hardwareConcurrency || '?'} / ${navigator.deviceMemory ? `${navigator.deviceMemory} GB` : '?'}`],
    ['Tab visible', document.visibilityState],
  ];
  const text = () => rows.map(([k, v]) => `${k}: ${v}`).join('\n');
  const dlg = modal(`<h2>${esc(t('check.title'))}</h2>
    <p style="color:var(--fg-2);margin:0 0 14px">${esc(t('check.intro'))}</p>
    <pre id="check-out" style="white-space:pre-wrap;word-break:break-word;font:13.5px/1.5 ui-monospace,Menlo,Consolas,monospace;color:var(--fg);background:rgba(0,0,0,.25);border:1px solid var(--line-2);border-radius:10px;padding:12px 14px;margin:0 0 16px;max-height:52vh;overflow:auto"></pre>
    <button class="btn btn-gold" id="check-copy">${esc(t('check.copy'))}</button>`, { label: t('check.title') });
  const out = dlg.el.querySelector('#check-out');
  out.textContent = text();
  dlg.el.querySelector('#check-copy').addEventListener('click', async (e) => {
    const btn = e.currentTarget; // (kept before the await: e.currentTarget is empty once the event is over)
    try { await navigator.clipboard.writeText(text()); } catch { window.prompt(t('check.copy'), text()); return; }
    btn.textContent = t('check.copied');
  });
}
