# Winter grade of the Summoner's Rift client artwork: snow on the ground and trees, a frozen river, a cold sky.
# Usage (needs numpy and Pillow): python3 scripts/make-winter-rift.py map-south.png public/assets/rift/rift-winter.jpg
# map-south.png is the original from the League client (see public/assets/rift/SOURCE.md).
# Works per pixel from hue/saturation/brightness classes with soft transitions, so the painting's shading stays.
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
a = np.asarray(im).astype(np.float32) / 255.0
r, g, b = a[..., 0], a[..., 1], a[..., 2]
mx = a.max(-1); mn = a.min(-1); d = mx - mn
L = 0.299 * r + 0.587 * g + 0.114 * b
s = np.where(mx > 1e-5, d / np.maximum(mx, 1e-5), 0)
h = np.zeros_like(mx)
m = d > 1e-5
rc = np.where(m, (mx - r) / np.maximum(d, 1e-5), 0)
gc = np.where(m, (mx - g) / np.maximum(d, 1e-5), 0)
bc = np.where(m, (mx - b) / np.maximum(d, 1e-5), 0)
h = np.where(mx == r, bc - gc, np.where(mx == g, 2.0 + rc - bc, 4.0 + gc - rc))
h = (h / 6.0) % 1.0 * 360.0

def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)

def trap(x, a0, a1, b0, b1):  # 0 → 1 between a0..a1, 1 → 0 between b0..b1
    return smooth(a0, a1, x) * (1 - smooth(b0, b1, x))

def ramp(x, stops):
    xs = np.array([p[0] for p in stops], dtype=np.float32)
    cols = np.array([p[1] for p in stops], dtype=np.float32) / 255.0
    return np.stack([np.interp(x, xs, cols[:, i]) for i in range(3)], -1)

def poly_mask(polys, blur):
    m = Image.new('L', im.size, 0)
    dr = ImageDraw.Draw(m)
    for pts in polys:
        dr.polygon(pts, fill=255)
    return np.asarray(m.filter(ImageFilter.GaussianBlur(blur))).astype(np.float32) / 255.0

# Where the land is (artwork pixels): the island's top surface, the grassy ledges below it, the firs at the corner.
ISLAND = [(423, 191), (700, 183), (706, 185), (846, 185), (848, 238), (885, 440), (881, 463), (866, 478), (521, 480), (500, 500), (440, 525), (350, 525), (337, 470), (344, 410), (357, 400), (402, 216)]
LEDGES = [[(135, 455), (235, 465), (290, 540), (300, 610), (290, 680), (240, 720), (120, 720), (110, 600)],
          [(430, 540), (500, 555), (520, 640), (430, 650)], [(800, 478), (872, 470), (880, 512), (800, 515)]]
m_island = poly_mask([ISLAND], 3)
m_land = np.maximum(m_island, poly_mask(LEDGES, 6))
m_crystal = poly_mask([[(785, 130), (845, 130), (850, 212), (780, 212)]], 5)

SNOW = [(0.00, (8, 16, 32)), (0.10, (40, 58, 92)), (0.22, (104, 130, 170)), (0.36, (166, 190, 222)), (0.55, (214, 228, 246)), (0.8, (238, 245, 253)), (1.0, (250, 252, 255))]
ICE = [(0.00, (8, 24, 44)), (0.18, (30, 84, 124)), (0.32, (74, 150, 196)), (0.46, (128, 198, 232)), (0.62, (176, 226, 246)), (1.0, (226, 246, 255))]
PINE = [(0.00, (4, 10, 18)), (0.10, (10, 30, 42)), (0.20, (22, 56, 70)), (0.32, (46, 92, 104)), (1.0, (90, 140, 150))]

sat = smooth(0.14, 0.30, s) * smooth(0.05, 0.13, L)   # hue means nothing in grey or near-black pixels
w_y = trap(h, 22, 36, 66, 84) * sat * m_land          # olive ground → snow
w_g = trap(h, 66, 84, 150, 168) * sat * m_land        # vegetation → snowy firs
w_t = trap(h, 150, 168, 200, 216) * sat               # teal: water / mist / glow
w_r = (1 - trap(h, 8, 24, 336, 350)) * smooth(0.35, 0.6, s) * m_crystal  # the red crystal keeps its colour

# ground: bright, cool snow; keep the painted shading
ground = ramp(np.clip(L * 1.28 + 0.08, 0, 1), SNOW)
# vegetation: lit sides carry snow, shaded sides stay dark pine
ledge = np.clip(m_land - m_island, 0, 1)                # the ledges lie in shadow: snow settles on darker tones there
snowy = smooth(0.15, 0.34, L) * (1 - ledge) + smooth(0.07, 0.2, L) * ledge
snow_tone = (L * 1.7 + 0.06) * (1 - ledge) + (L * 1.05 + 0.02) * ledge   # ...and stays dim, away from the light
veg = ramp(np.clip(L * 1.05, 0, 1), PINE) * (1 - snowy)[..., None] + ramp(np.clip(snow_tone, 0, 1), SNOW) * snowy[..., None]
# teal: bright = frozen water, dark = cold mist
icy = smooth(0.20, 0.34, L) * m_island
cold = np.stack([L * 0.55, L * 0.86, L * 1.22], -1)
teal = cold * (1 - icy)[..., None] + ramp(np.clip(L * 1.12, 0, 1), ICE) * icy[..., None]
# everything else: a cold night grade (stone, clouds, rock)
grey = np.stack([L * 0.78, L * 0.94, L * 1.2], -1)
frost = smooth(0.36, 0.62, L) * (1 - sat) * m_island  # pale stone tops get a touch of frost
other = a * 0.3 + grey * 0.7
other = other * (1 - 0.5 * frost[..., None]) + ramp(np.clip(L * 1.25, 0, 1), SNOW) * (0.5 * frost[..., None])

w_sum = np.clip(w_y + w_g + w_t, 0, 1)
res = (ground * w_y[..., None] + veg * w_g[..., None] + teal * w_t[..., None]) + other * (1 - w_sum)[..., None]
res = res * (1 - w_r[..., None]) + a * w_r[..., None]

# fine sparkle on snow, a touch of contrast
rng = np.random.default_rng(7)
noise = rng.random(L.shape).astype(np.float32)
snow_amount = np.clip(w_y + w_g * snowy, 0, 1) * smooth(0.3, 0.6, res.mean(-1))
res += (smooth(0.99, 1.0, noise) * 0.2 * snow_amount)[..., None]
res = np.clip((res - 0.5) * 1.06 + 0.5, 0, 1)

outim = Image.fromarray((res * 255 + 0.5).astype(np.uint8))
outim = outim.filter(ImageFilter.UnsharpMask(radius=1.2, percent=50, threshold=2))
outim.save(out, 'JPEG', quality=82, optimize=True, progressive=True)
print(out, outim.size)
