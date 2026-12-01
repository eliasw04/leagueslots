// The rolled position as light on the map: the ground of the lane glows (for the jungle: the areas between the
// lanes), and the rest of the map dims. Everything here is a still picture; whatever moves (fading in, flashing
// during the roulette, the light spreading) is done with opacity and clip-path on the whole element.
// `geo` is the geometry of the map on the stage (see positions.js).

const VIEW = 'viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden="true"';
let serial = 0;

const shapes = (position, geo) => (position === 'JUNGLE' ? geo.JUNGLE_GROUND : [geo.LANE[position]]);

// The part of the picture a blur has to cover: the shapes plus some room around them (x, y, width, height).
function region(paths, pad) {
  const n = paths.join(' ').match(/-?\d+(\.\d+)?/g).map(Number);
  let x0 = 160; let y0 = 90; let x1 = 0; let y1 = 0;
  for (let i = 0; i + 1 < n.length; i += 2) {
    x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i]);
    y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1]);
  }
  const r = (v) => Math.round(v * 10) / 10;
  return `filterUnits="userSpaceOnUse" x="${r(x0 - pad)}" y="${r(y0 - pad)}" width="${r(x1 - x0 + 2 * pad)}" height="${r(y1 - y0 + 2 * pad)}"`;
}

// A lane's band is drawn four times, each a little shorter than the one before, so both ends fade out.
const FADE = [[0, 100], [3.5, 96.5], [7, 93], [10.5, 89.5]];
const stroked = (d, cls) => FADE.map(([a, b]) => `<path class="${cls}" d="${d}" pathLength="100" stroke-dasharray="${b - a} 100" stroke-dashoffset="${-a}"/>`).join('');

// The lit ground of one position: for a lane a wide band over the whole path and a narrow, brighter one along its
// middle; for the jungle its two areas. Blurred, so nothing has an edge.
export function laneLight(geo, position, kind = 'normal', cls = '') {
  const id = `lane-soft-${++serial}`;
  const jungle = position === 'JUNGLE';
  const ground = jungle
    ? geo.JUNGLE_GROUND.map((d) => `<path class="area" d="${d}"/>`).join('')
    : stroked(geo.LANE[position], 'band') + stroked(geo.LANE[position], 'hot');
  return `<svg class="lanelight ${kind === 'gold' ? 'gold' : ''} ${cls}" data-pos="${position}" style="--lane:${geo.laneWidth}" ${VIEW}>
    <defs><filter id="${id}" ${region(shapes(position, geo), 6)}><feGaussianBlur stdDeviation="${jungle ? 1.1 : 0.8}"/></filter></defs>
    <g filter="url(#${id})">${ground}</g></svg>`;
}

// The shade over the rest of the map: dark everywhere except around the lit ground of `positions`. Light spills
// a little over the edges of a lane; the jungle keeps a sharper edge, so the lanes between its areas stay dark.
export function laneShade(geo, positions) {
  if (!positions.length) return '';
  const id = `lane-shade-${++serial}`;
  const list = [...new Set(positions.map((p) => (p === 'UTILITY' ? 'BOTTOM' : p)))];
  const lanes = list.filter((p) => p !== 'JUNGLE');
  const holes = [];
  if (lanes.length) {
    holes.push(`<filter id="${id}-l" ${region(lanes.map((p) => geo.LANE[p]), 14)}><feGaussianBlur stdDeviation="2.6"/></filter>
      <g filter="url(#${id}-l)" fill="none" stroke="#000" stroke-width="${(geo.laneWidth * 2.2).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round">${lanes.map((p) => `<path d="${geo.LANE[p]}"/>`).join('')}</g>`);
  }
  if (list.includes('JUNGLE')) {
    holes.push(`<filter id="${id}-j" ${region(geo.JUNGLE_GROUND, 8)}><feGaussianBlur stdDeviation="1.2"/></filter>
      <g filter="url(#${id}-j)" fill="#000">${geo.JUNGLE_GROUND.map((d) => `<path d="${d}"/>`).join('')}</g>`);
  }
  return `<svg ${VIEW}>
    <defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="90"><rect width="160" height="90" fill="#fff"/>${holes.join('')}</mask></defs>
    <rect class="shade" width="160" height="90" mask="url(#${id})"/></svg>`;
}
