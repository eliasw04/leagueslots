// Original, stylised three-lane battlefield (not Riot artwork), in a classic and a winter look.
// If RIFT_IMAGE_URL points to a map image you may use (e.g. licensed artwork), it is shown instead.

const LANES = ['M9 87 L7 7 L87 9', 'M13 87 L87 13', 'M13 91 L93 93 L91 13'];
const RIVER = 'M10 16 C26 26 34 38 50 50 C66 62 74 74 90 84';
const BLUE_TURRETS = [[7.6, 62], [7.4, 38], [30, 70], [39, 61], [38, 92.4], [62, 92.8]];
const RED_TURRETS = [[38, 7.6], [62, 7.4], [61, 39], [70, 30], [92.4, 62], [92.8, 38]];
const CAMPS = [[22, 47], [33, 58], [44, 75], [27, 79], [78, 53], [67, 42], [56, 25], [73, 21], [48, 66], [52, 34]];
const JUNGLE = {
  blue: [[24, 46], [31, 60], [43, 73], [20, 76], [36, 82], [16, 56]],
  red: [[76, 54], [69, 40], [57, 27], [80, 24], [64, 18], [84, 44]],
  top: [[22, 24], [30, 17], [17, 31]],
  bot: [[78, 76], [70, 83], [83, 69]],
};

const blobs = (pts, r) => pts.map(([x, y], i) => `<ellipse cx="${x}" cy="${y}" rx="${r + (i % 3)}" ry="${r - 1 + (i % 2)}" transform="rotate(${(i * 37) % 180} ${x} ${y})"/>`).join('');

// Small deterministic random generator, so the forest looks the same on every visit.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function riftSvg(theme = 'classic') {
  return theme === 'winter' ? winterSvg() : classicSvg();
}

function classicSvg() {
  const turret = (x, y, c) => `<rect x="${x - 0.9}" y="${y - 0.9}" width="1.8" height="1.8" rx=".4" transform="rotate(45 ${x} ${y})" fill="${c}" opacity=".7"/>`;
  return `
<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <radialGradient id="rg-ground" cx="50%" cy="50%" r="72%">
      <stop offset="0" stop-color="#173530"/><stop offset=".55" stop-color="#0e231f"/><stop offset="1" stop-color="#081512"/>
    </radialGradient>
    <linearGradient id="rg-river" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1f6a7a"/><stop offset=".5" stop-color="#1a5664"/><stop offset="1" stop-color="#1f6a7a"/>
    </linearGradient>
    <filter id="rg-blur" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="1.3"/></filter>
    <filter id="rg-soft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation=".7"/></filter>
    <filter id="rg-noise">
      <feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="2" seed="11"/>
      <feColorMatrix values="0 0 0 0 .06  0 0 0 0 .14  0 0 0 0 .12  0 0 0 .5 0"/>
    </filter>
  </defs>
  <rect width="100" height="100" fill="url(#rg-ground)"/>
  <g fill="#050d0b" opacity=".78" filter="url(#rg-soft)">
    ${blobs(JUNGLE.blue, 5)}${blobs(JUNGLE.red, 5)}${blobs(JUNGLE.top, 4)}${blobs(JUNGLE.bot, 4)}
  </g>
  <path d="${RIVER}" stroke="url(#rg-river)" stroke-width="10" fill="none" opacity=".55" stroke-linecap="round" filter="url(#rg-blur)"/>
  <path d="${RIVER}" stroke="#5ccfe0" stroke-width=".3" fill="none" opacity=".22"/>
  <circle cx="33" cy="33" r="4.3" fill="#04100f" stroke="#7d6bb0" stroke-opacity=".35" stroke-width=".5"/>
  <circle cx="67" cy="67" r="4.3" fill="#04100f" stroke="#e0a25a" stroke-opacity=".35" stroke-width=".5"/>
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    ${LANES.map((d) => `<path d="${d}" stroke="#bda97a" stroke-opacity=".17" stroke-width="4.4"/>`).join('')}
    ${LANES.map((d) => `<path d="${d}" stroke="#efe0b6" stroke-opacity=".07" stroke-width="1.1"/>`).join('')}
  </g>
  <g>${CAMPS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".7" fill="#c89b3c" opacity=".45"/>`).join('')}</g>
  <circle cx="8.5" cy="91.5" r="9.5" fill="#5ccfe0" opacity=".09"/>
  <circle cx="8.5" cy="91.5" r="4.6" fill="none" stroke="#5ccfe0" stroke-opacity=".5" stroke-width=".6"/>
  <circle cx="91.5" cy="8.5" r="9.5" fill="#ff5a68" opacity=".08"/>
  <circle cx="91.5" cy="8.5" r="4.6" fill="none" stroke="#ff5a68" stroke-opacity=".42" stroke-width=".6"/>
  ${BLUE_TURRETS.map(([x, y]) => turret(x, y, '#5ccfe0')).join('')}
  ${RED_TURRETS.map(([x, y]) => turret(x, y, '#ff5a68')).join('')}
  <rect width="100" height="100" filter="url(#rg-noise)" opacity=".6"/>
</svg>`;
}

// Snowy Rift at dusk: snow fields, snow-capped pines, a frozen river, warm lanterns and a few presents.
function winterSvg() {
  const r = rng(20261201);
  // Pine trees clustered in the jungle areas (skipping lanes, river and bases).
  const trees = [];
  const clusters = [...JUNGLE.blue, ...JUNGLE.red, ...JUNGLE.top, ...JUNGLE.bot, [12, 46], [88, 54], [46, 12], [54, 88], [44, 30], [56, 70]];
  for (const [cx, cy] of clusters) {
    const n = 4 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) {
      const x = cx + (r() - 0.5) * 9;
      const y = cy + (r() - 0.5) * 9;
      const onLane = x < 11 || y < 11 || x > 89 || y > 89 || Math.abs(x - (100 - y)) < 7;
      const onRiver = Math.abs(y - (x * 0.92 + 5)) < 6.5 && x > 8 && x < 92;
      const nearBase = Math.hypot(x - 8.5, y - 91.5) < 15 || Math.hypot(x - 91.5, y - 8.5) < 15;
      if (!onLane && !onRiver && !nearBase) trees.push([x, y, 0.75 + r() * 0.6]);
    }
  }
  trees.sort((a, b) => a[1] - b[1]); // back to front
  const pine = ([x, y, s]) => `
    <g transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${s.toFixed(2)})">
      <ellipse cx=".35" cy=".55" rx="1.7" ry=".55" fill="#5d7784" opacity=".35"/>
      <path d="M0 -3.1 L1.55 .1 L.7 .1 L1.9 1.3 L-1.9 1.3 L-.7 .1 L-1.55 .1 Z" fill="#1f4038"/>
      <path d="M0 -3.1 L.95 -1.1 L.35 -1.35 L0 -.95 L-.4 -1.3 L-.95 -1.1 Z" fill="#f3f9fb"/>
      <path d="M-1.25 .1 L-.7 .1 L-.15 .45 L.5 .1 L1.25 .1 L.7 -.4 L-.7 -.4 Z" fill="#e8f2f5" opacity=".9"/>
      <rect x="-.22" y="1.3" width=".44" height=".55" fill="#4a3a2c"/>
    </g>`;
  // Warm lanterns along the river crossings and around both bases.
  const lanterns = [[22, 31], [33, 44], [44, 53.5], [56, 49], [67, 58], [78, 71], [14, 80], [20, 86], [80, 14], [86, 20]];
  const lantern = ([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="url(#wr-glow)"/><circle cx="${x}" cy="${y}" r=".38" fill="#ffe2a3"/>`;
  // Presents near the bases (own design, simple boxes with ribbons).
  const gift = (x, y, c, k) => `
    <g transform="translate(${x} ${y})">
      <rect x="-.9" y="-.9" width="1.8" height="1.8" rx=".2" fill="${c}"/>
      <rect x="-.17" y="-.9" width=".34" height="1.8" fill="${k}"/><rect x="-.9" y="-.17" width="1.8" height=".34" fill="${k}"/>
      <path d="M0 -.9 C-.6 -1.6 -1.1 -1.1 0 -.9 C.6 -1.6 1.1 -1.1 0 -.9" fill="none" stroke="${k}" stroke-width=".22"/>
    </g>`;
  const base = (x, y, c, glow) => `
    <circle cx="${x}" cy="${y}" r="11" fill="url(#${glow})"/>
    <circle cx="${x}" cy="${y}" r="4.8" fill="#e4eff3" stroke="${c}" stroke-width=".7"/>
    <circle cx="${x}" cy="${y}" r="3.4" fill="none" stroke="#b9cbd3" stroke-width=".35" stroke-dasharray=".9 .7"/>
    <g transform="translate(${x} ${y})">
      <path d="M0 -2.6 L1.5 -.3 L0 2.1 L-1.5 -.3 Z" fill="${c}"/>
      <path d="M0 -2.6 L1.5 -.3 L0 .2 Z" fill="#ffffff" opacity=".45"/>
      <ellipse cx="0" cy="-2.15" rx=".8" ry=".3" fill="#ffffff"/>
    </g>`;
  const turret = (x, y, c) => `
    <g transform="translate(${x} ${y})">
      <rect x="-.95" y="-.95" width="1.9" height="1.9" rx=".4" transform="rotate(45)" fill="#2b4450"/>
      <rect x="-.95" y="-.95" width="1.9" height="1.9" rx=".4" transform="rotate(45)" fill="none" stroke="${c}" stroke-width=".35" opacity=".85"/>
      <ellipse cx="0" cy="-.85" rx=".9" ry=".38" fill="#f5fbfd"/>
    </g>`;
  // Glints on the ice: short, slightly tilted highlights along the river.
  const glints = [];
  for (let i = 0; i < 11; i++) {
    const t = 0.06 + i * 0.085 + (r() - 0.5) * 0.03;
    const x = 10 + t * 80 + (r() - 0.5) * 3;
    const y = 16 + t * 68 + (r() - 0.5) * 3;
    glints.push(`<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(1.4 + r() * 2.2).toFixed(2)}" ry="${(0.22 + r() * 0.2).toFixed(2)}" transform="rotate(${(36 + (r() - 0.5) * 14).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`);
  }
  // Hairline cracks in the ice.
  const cracks = [];
  for (let i = 0; i < 14; i++) {
    const t = 0.08 + i * 0.065;
    const x = 10 + t * 80;
    const y = 16 + t * 68 + (r() - 0.5) * 4;
    cracks.push(`M${x.toFixed(1)} ${y.toFixed(1)} l${((r() - 0.5) * 4).toFixed(2)} ${((r() - 0.5) * 3).toFixed(2)} l${((r() - 0.5) * 3).toFixed(2)} ${((r() - 0.5) * 3).toFixed(2)}`);
  }
  return `
<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <radialGradient id="wr-ground" cx="50%" cy="46%" r="76%">
      <stop offset="0" stop-color="#e6eff2"/><stop offset=".5" stop-color="#c9d9df"/><stop offset=".85" stop-color="#9db3bd"/><stop offset="1" stop-color="#7f97a3"/>
    </radialGradient>
    <linearGradient id="wr-ice" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8fcbdc"/><stop offset=".5" stop-color="#bfe7f1"/><stop offset="1" stop-color="#8fcbdc"/>
    </linearGradient>
    <radialGradient id="wr-glow">
      <stop offset="0" stop-color="#ffd48a" stop-opacity=".85"/><stop offset=".45" stop-color="#ffb85c" stop-opacity=".28"/><stop offset="1" stop-color="#ffb85c" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="wr-base-blue"><stop offset="0" stop-color="#7fe3f0" stop-opacity=".55"/><stop offset="1" stop-color="#7fe3f0" stop-opacity="0"/></radialGradient>
    <radialGradient id="wr-base-red"><stop offset="0" stop-color="#ff8a7a" stop-opacity=".5"/><stop offset="1" stop-color="#ff8a7a" stop-opacity="0"/></radialGradient>
    <filter id="wr-blur" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="1"/></filter>
    <filter id="wr-soft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="1.4"/></filter>
    <filter id="wr-sparkle">
      <feTurbulence type="fractalNoise" baseFrequency="2.2" numOctaves="1" seed="7"/>
      <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 9 -7.4"/>
    </filter>
    <filter id="wr-grain">
      <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="3"/>
      <feColorMatrix values="0 0 0 0 .35  0 0 0 0 .45  0 0 0 0 .52  0 0 0 .22 0"/>
    </filter>
  </defs>
  <rect width="100" height="100" fill="url(#wr-ground)"/>
  <rect width="100" height="100" filter="url(#wr-grain)"/>
  <g fill="#8aa3af" opacity=".38" filter="url(#wr-soft)">
    ${blobs(JUNGLE.blue, 5)}${blobs(JUNGLE.red, 5)}${blobs(JUNGLE.top, 4)}${blobs(JUNGLE.bot, 4)}
  </g>
  <path d="${RIVER}" stroke="#7fa6b4" stroke-width="12.5" fill="none" opacity=".45" stroke-linecap="round" filter="url(#wr-blur)"/>
  <path d="${RIVER}" stroke="url(#wr-ice)" stroke-width="9.5" fill="none" opacity=".95" stroke-linecap="round"/>
  <g fill="#ffffff" opacity=".7">${glints.join('')}</g>
  <path d="${cracks.join(' ')}" stroke="#ffffff" stroke-width=".18" fill="none" opacity=".75"/>
  <circle cx="33" cy="33" r="4.4" fill="#6f8c99" stroke="#a796d8" stroke-opacity=".55" stroke-width=".5"/>
  <ellipse cx="33" cy="31.6" rx="3.4" ry="1.4" fill="#f1f7f9" opacity=".7"/>
  <circle cx="67" cy="67" r="4.4" fill="#6f8c99" stroke="#f0b26a" stroke-opacity=".6" stroke-width=".5"/>
  <ellipse cx="67" cy="65.6" rx="3.4" ry="1.4" fill="#f1f7f9" opacity=".7"/>
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    ${LANES.map((d) => `<path d="${d}" stroke="#93aab4" stroke-opacity=".55" stroke-width="4.6"/>`).join('')}
    ${LANES.map((d) => `<path d="${d}" stroke="#b4c6ce" stroke-opacity=".6" stroke-width="2.4"/>`).join('')}
    ${LANES.map((d) => `<path d="${d}" stroke="#f7fbfc" stroke-opacity=".35" stroke-width=".35"/>`).join('')}
  </g>
  <g>${trees.map(pine).join('')}</g>
  <g>${CAMPS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".75" fill="#c89b3c" opacity=".8"/>`).join('')}</g>
  ${base(8.5, 91.5, '#2fa9bd', 'wr-base-blue')}
  ${base(91.5, 8.5, '#d9564f', 'wr-base-red')}
  ${gift(15.5, 84.5, '#c8453f', '#f0c766')}${gift(17.8, 86.6, '#2b8a6a', '#f3f7f8')}${gift(13.7, 87.1, '#2c6fa8', '#f0c766')}
  ${gift(84.5, 15.5, '#2b8a6a', '#f0c766')}${gift(82.2, 13.4, '#c8453f', '#f3f7f8')}${gift(86.3, 12.9, '#7a4fb0', '#f0c766')}
  ${BLUE_TURRETS.map(([x, y]) => turret(x, y, '#2fa9bd')).join('')}
  ${RED_TURRETS.map(([x, y]) => turret(x, y, '#d9564f')).join('')}
  <g>${lanterns.map(lantern).join('')}</g>
  <rect width="100" height="100" filter="url(#wr-sparkle)" opacity=".55"/>
</svg>
<div class="snow" aria-hidden="true"></div><div class="snow far" aria-hidden="true"></div>`;
}

// src: optional licensed map image (RIFT_IMAGE_URL); without it the original SVG map stays.
export function enhanceRift(riftEl, src) {
  if (!src) return;
  const img = new Image();
  img.className = 'rift-img';
  img.alt = '';
  img.onload = () => {
    riftEl.querySelector('svg')?.remove();
    riftEl.prepend(img);
  };
  img.src = src;
}

// Which map to show: the winter map from 1 December to 6 January, otherwise the classic one.
// ?map=winter or ?map=classic overrides it (handy for testing).
export function mapTheme(now = new Date()) {
  const q = new URLSearchParams(location.search).get('map');
  if (q === 'classic' || q === 'winter') return q;
  const month = now.getMonth(); // 0 = January
  return month === 11 || (month === 0 && now.getDate() <= 6) ? 'winter' : 'classic';
}
