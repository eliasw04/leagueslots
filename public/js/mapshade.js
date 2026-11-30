// Shaded relief version of Summoner's Rift, computed in the browser from Riot's official layout
// (Data Dragon map11.png: lanes, jungle walls, river, bases). Walls become raised forest, the river ice or water;
// light comes from the top left, walls cast soft shadows. Two palettes: winter and classic.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// Separable box blur (in place), radius r, two passes ≈ gaussian.
function blur(src, size, r) {
  const tmp = new Float32Array(src.length);
  const pass = (from, to, horizontal) => {
    const win = r * 2 + 1;
    for (let a = 0; a < size; a++) {
      let sum = 0;
      const at = (b) => from[horizontal ? a * size + Math.min(size - 1, Math.max(0, b)) : Math.min(size - 1, Math.max(0, b)) * size + a];
      for (let b = -r; b <= r; b++) sum += at(b);
      for (let b = 0; b < size; b++) {
        to[horizontal ? a * size + b : b * size + a] = sum / win;
        sum += at(b + r + 1) - at(b - r);
      }
    }
  };
  for (let k = 0; k < 2; k++) { pass(src, tmp, true); pass(tmp, src, false); }
}

// Smooth value noise from a seeded grid.
function noiseField(size, cells, seed) {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const g = new Float32Array((cells + 1) * (cells + 1));
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const out = new Float32Array(size * size);
  const k = cells / size;
  for (let y = 0; y < size; y++) {
    const gy = y * k; const y0 = gy | 0; const fy = gy - y0; const sy = fy * fy * (3 - 2 * fy);
    for (let x = 0; x < size; x++) {
      const gx = x * k; const x0 = gx | 0; const fx = gx - x0; const sx = fx * fx * (3 - 2 * fx);
      const i = y0 * (cells + 1) + x0;
      const top = g[i] + (g[i + 1] - g[i]) * sx;
      const bot = g[i + cells + 1] + (g[i + cells + 2] - g[i + cells + 1]) * sx;
      out[y * size + x] = top + (bot - top) * sy;
    }
  }
  return out;
}

// Several octaves of value noise → organic texture without blocky cells.
function fbm(size, octaves, seed) {
  const out = new Float32Array(size * size);
  let total = 0;
  for (const [cells, weight] of octaves) {
    const f = noiseField(size, cells, seed + cells);
    for (let i = 0; i < out.length; i++) out[i] += f[i] * weight;
    total += weight;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

const PALETTES = {
  winter: {
    ground: [0.9, 0.94, 0.96], groundVar: 0.03,
    forest: [0.09, 0.21, 0.17], forestSnow: [0.95, 0.97, 0.98],
    water: [0.56, 0.79, 0.88], waterLight: [0.82, 0.94, 0.98],
    stone: [0.7, 0.77, 0.81], stoneDetail: 0.55,
    ambient: 0.56, shadow: 0.32, snowOnTrees: 0.9,
  },
  classic: {
    ground: [0.26, 0.34, 0.27], groundVar: 0.05,
    forest: [0.04, 0.11, 0.08], forestSnow: [0.16, 0.32, 0.2],
    water: [0.09, 0.34, 0.42], waterLight: [0.2, 0.52, 0.6],
    stone: [0.27, 0.33, 0.36], stoneDetail: 0.5,
    ambient: 0.48, shadow: 0.42, snowOnTrees: 0.7,
  },
};

export function shadeRift(img, theme = 'winter', size = 1024) {
  const P = PALETTES[theme] || PALETTES.winter;
  const S = size;
  const n = S * S;
  const canvas = document.createElement('canvas');
  canvas.width = S; canvas.height = S;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, S, S);
  const px = g.getImageData(0, 0, S, S).data;

  // Classify the layout: black = walls, blue = river, olive = lanes/paths, grey-blue = bases.
  const wall = new Float32Array(n); const water = new Float32Array(n); const path = new Float32Array(n);
  const h = new Float32Array(n); const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4] / 255; const gr = px[i * 4 + 1] / 255; const b = px[i * 4 + 2] / 255;
    const w = clamp01(1 - Math.max(r, gr, b) / 0.28);
    const wa = clamp01((b - r) * 3 - 0.35) * (1 - w);
    const pa = clamp01((Math.min(r, gr) - b) * 7) * (1 - w);
    wall[i] = w; water[i] = wa; path[i] = pa; lum[i] = 0.3 * r + 0.59 * gr + 0.11 * b;
    h[i] = w + (1 - w - wa - pa) * 0.32 + pa * 0.1 - wa * 0.08;
  }
  const scale = S / 512;
  const crowns = fbm(S, [[110, 0.6], [240, 0.3], [480, 0.1]], 7);
  const fine = fbm(S, [[300, 0.6], [600, 0.4]], 11);
  const coarse = fbm(S, [[12, 0.6], [28, 0.4]], 3);
  blur(h, S, Math.max(2, Math.round(3 * scale)));
  // Tree crowns: soft bumps on top of the walls, lit from the top left.
  for (let i = 0; i < n; i++) h[i] += wall[i] * (crowns[i] - 0.5) * 0.28;
  const hSoft = Float32Array.from(h);
  blur(hSoft, S, Math.max(4, Math.round(9 * scale)));

  const out = g.createImageData(S, S);
  const o = out.data;
  const L = [-0.55, -0.7, 0.9]; const ll = Math.hypot(...L); L[0] /= ll; L[1] /= ll; L[2] /= ll;
  const k = 9 * scale;              // relief strength
  const off = Math.round(7 * scale); // shadow offset (light from top left → shadows to bottom right)
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const xl = x > 0 ? i - 1 : i; const xr = x < S - 1 ? i + 1 : i;
      const yu = y > 0 ? i - S : i; const yd = y < S - 1 ? i + S : i;
      const nx = -(h[xr] - h[xl]) * k; const ny = -(h[yd] - h[yu]) * k;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const diffuse = clamp01((nx * L[0] + ny * L[1] + L[2]) * inv);
      // Soft cast shadow from higher ground towards the light.
      const sx = Math.max(0, x - off); const sy = Math.max(0, y - off);
      const caster = hSoft[sy * S + sx];
      const shadow = 1 - P.shadow * smooth(0.02, 0.35, caster - h[i]);
      // Ambient occlusion in narrow paths.
      const ao = 1 - 0.28 * clamp01((hSoft[i] - h[i]) * 2.2);

      const w = wall[i]; const wa = water[i]; const st = clamp01(1 - w - wa - path[i]);
      const gv = (coarse[i] - 0.5) * 2 * P.groundVar;
      let cr = (P.ground[0] + gv); let cg = (P.ground[1] + gv); let cb = (P.ground[2] + gv);
      // bases, keeping the structures drawn in the official layout
      const det = 1 + (lum[i] - 0.45) * P.stoneDetail * 2;
      cr += (P.stone[0] * det - cr) * st; cg += (P.stone[1] * det - cg) * st; cb += (P.stone[2] * det - cb) * st;
      // river: ice or water with lighter streaks
      const streak = smooth(0.5, 0.8, crowns[i] * 0.7 + coarse[i] * 0.45);
      const wr = P.water[0] + (P.waterLight[0] - P.water[0]) * streak;
      const wg = P.water[1] + (P.waterLight[1] - P.water[1]) * streak;
      const wb = P.water[2] + (P.waterLight[2] - P.water[2]) * streak;
      cr += (wr - cr) * wa; cg += (wg - cg) * wa; cb += (wb - cb) * wa;
      // forest on the walls, with snow (or lit leaves) on the sunny side of the treetops
      const snow = smooth(0.42, 0.78, diffuse * 0.9 + (crowns[i] - 0.5) * 0.5 + (fine[i] - 0.5) * 0.25) * P.snowOnTrees;
      const fr = P.forest[0] + (P.forestSnow[0] - P.forest[0]) * snow;
      const fg = P.forest[1] + (P.forestSnow[1] - P.forest[1]) * snow;
      const fb = P.forest[2] + (P.forestSnow[2] - P.forest[2]) * snow;
      cr += (fr - cr) * w; cg += (fg - cg) * w; cb += (fb - cb) * w;

      const light = (P.ambient + (1 - P.ambient) * diffuse * 1.15) * shadow * ao;
      const spec = wa * Math.pow(diffuse, 24) * 0.35;
      o[i * 4] = Math.min(255, (cr * light + spec) * 255);
      o[i * 4 + 1] = Math.min(255, (cg * light + spec) * 255);
      o[i * 4 + 2] = Math.min(255, (cb * light + spec) * 255);
      o[i * 4 + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return canvas;
}

// Loads the official layout for this patch, shades it, and returns an object URL (JPEG).
export async function shadedRiftUrl(version, theme, size) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = `https://ddragon.leagueoflegends.com/cdn/${version}/img/map/map11.png`;
  await img.decode();
  const canvas = shadeRift(img, theme, size);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return URL.createObjectURL(blob);
}
