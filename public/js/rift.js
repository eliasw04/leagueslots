// Original, stylised three-lane battlefield (not Riot artwork), shown until the shaded official map is ready.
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

export function riftSvg() {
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
