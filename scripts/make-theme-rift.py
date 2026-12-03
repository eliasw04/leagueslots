"""Winter, Blood Moon, High Noon and Katarina (in Bilgewater): the classic stage picture (rift.jpg, Riot's client
artwork) regraded, with details drawn onto it. Same proportions and geometry as rift.jpg, so everything on the stage
keeps its place (positions.js).
Usage (needs numpy and Pillow): python3 scripts/make-theme-rift.py public/assets/rift/rift.jpg public/assets/rift [theme ...]
Writes rift-winter.jpg, rift-bloodmoon.jpg, rift-highnoon.jpg and rift-katarina.jpg (1920 x 1080), or only the themes
named (winter, bloodmoon, highnoon, katarina). After a change raise their ?v= in public/js/stage.js.

How it works: hue, saturation and brightness say what a pixel is (forest, lane, river, the red crystal, the blue beam);
each class gets the theme's colours while the painting's own shading stays. The sky, what stands around the island and
the details on the field (lanterns, rails, a small train, blades) are drawn in the picture's own 1280 x 720 coordinates; K
scales them up. The field's corners (QUAD) give map coordinates, so lines can follow the lanes in perspective.
Everything is seeded: the same input gives the same picture."""
import importlib.util, os, random, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageChops

if len(sys.argv) < 3:
    sys.exit(__doc__)
K = 2
SRC0 = Image.open(sys.argv[1]).convert('RGB')
VW, VH = SRC0.size
W, H = VW * K, VH * K
A = np.asarray(SRC0.resize((W, H), Image.LANCZOS)).astype(np.float32) / 255
R, G, B = A[..., 0], A[..., 1], A[..., 2]
mx, mn = A.max(-1), A.min(-1)
S = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
dd = np.maximum(mx - mn, 1e-6)
HUE = np.where(mx == R, ((G - B) / dd) % 6, np.where(mx == G, (B - R) / dd + 2, (R - G) / dd + 4)) * 60
LUM = 0.299 * R + 0.587 * G + 0.114 * B
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) / K            # picture coordinates of every pixel

def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def arr(im): return np.asarray(im).astype(np.float32) / 255
def blur(m, r):
    return arr(Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r * K)))
def hexc(h):
    h = h.lstrip('#'); return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255
def ramp(t, stops):
    t = np.clip(t, 0, 1); xs = np.linspace(0, 1, len(stops)); cs = np.array([hexc(c) for c in stops])
    return np.stack([np.interp(t, xs, cs[:, i]) for i in range(3)], -1)
def screen(a, b): return 1 - (1 - np.clip(a, 0, 1)) * (1 - np.clip(b, 0, 1))
def over(o, mask, col, k=1.0):
    m = (np.clip(mask, 0, 1) * k)[..., None]; return o * (1 - m) + (hexc(col) if isinstance(col, str) else col) * m
def disc(cx, cy, r, soft=1.5): return np.clip((r - np.hypot(xx - cx, yy - cy)) / soft, 0, 1)
def lit(mask, col, r1=4, r2=16, k1=1.2, k2=.7):
    m = np.clip(mask + blur(mask, r1) * k1 + blur(mask, r2) * k2, 0, 1); return m[..., None] * (hexc(col) if isinstance(col, str) else col)
def canvas(mode='L'): return Image.new(mode, (W, H), 0)
def sp(pts): return [(x * K, y * K) for x, y in pts]
def poly(pts, soft=1.0):
    im = canvas(); ImageDraw.Draw(im).polygon(sp(pts), fill=255); return arr(im.filter(ImageFilter.GaussianBlur(soft * K)))
def fbm(seed, scales=(12, 28, 60, 130), weights=(.15, .25, .3, .3)):
    rng = np.random.default_rng(seed); out = np.zeros((H, W), np.float32)
    for s, w in zip(scales, weights):
        small = Image.fromarray(rng.random((VH // s + 2, VW // s + 2)).astype(np.float32), 'F'); out += np.asarray(small.resize((W, H), Image.BICUBIC)) * w
    return np.clip((out - out.min()) / (out.max() - out.min()), 0, 1)

def homography(src, dst):
    M = []
    for (x, y), (u, v) in zip(src, dst): M += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
    h = np.linalg.solve(np.array(M, np.float64), np.array([c for p in dst for c in p], np.float64)); return np.append(h, 1).reshape(3, 3)

# ---- the classic stage (rift.jpg, 1280 x 720): the field's corners and map coordinates for every pixel
QUAD = [(421, 190), (851, 184), (888, 481), (336, 481)]
UNIT = [(0, 0), (1, 0), (1, 1), (0, 1)]
TO_IMG = homography(UNIT, QUAD); TO_MAP = homography(QUAD, UNIT)
def P(u, v):
    x, y, w = TO_IMG @ np.array([u, v, 1.0]); return (x / w, y / w)
den = TO_MAP[2, 0] * xx + TO_MAP[2, 1] * yy + TO_MAP[2, 2]
U = (TO_MAP[0, 0] * xx + TO_MAP[0, 1] * yy + TO_MAP[0, 2]) / den
V = (TO_MAP[1, 0] * xx + TO_MAP[1, 1] * yy + TO_MAP[1, 2]) / den
ISLAND_PTS = [(423, 191), (700, 183), (706, 185), (846, 185), (848, 238), (885, 440), (881, 463), (866, 478), (521, 480), (500, 500), (440, 525), (350, 525), (337, 470), (344, 410), (357, 400), (402, 216)]
FIELD = poly(ISLAND_PTS, 1.5)
ISLE = poly([(215, 215), (420, 150), (760, 110), (900, 120), (960, 280), (1150, 420), (1220, 720), (110, 720), (130, 470), (230, 330)], 28)
BACK = np.clip(1 - ISLE * 1.5, 0, 1)
def band(x, lo, hi, soft): return np.clip((x - lo) / soft, 0, 1) * np.clip((hi - x) / soft, 0, 1)
LAND = np.maximum(FIELD, poly([(135, 455), (235, 465), (290, 540), (300, 610), (290, 680), (240, 720), (120, 720), (110, 600)], 5))
LAND = np.maximum(LAND, np.maximum(poly([(430, 540), (500, 555), (520, 640), (430, 650)], 5), poly([(800, 478), (872, 470), (880, 512), (800, 515)], 5)))
SATOK = smooth(.14, .30, S) * smooth(.05, .13, LUM)
TREES = blur(band(HUE, 66, 172, 14) * SATOK * LAND, .5)
SAND = blur(band(HUE, 22, 84, 12) * SATOK * FIELD * (1 - np.clip(TREES * 2, 0, 1)), .5)
WATER = blur(band(HUE, 150, 222, 14) * SATOK * smooth(.2, .34, blur(LUM, 1.6)) * FIELD, .5)
ENERGY = blur(band(HUE, 150, 230, 14) * SATOK * (1 - FIELD), .5)          # the blue beam and wisps around the island
CRYSTAL = blur(((HUE < 24) | (HUE > 336)) * smooth(.35, .6, S) * poly([(785, 130), (845, 130), (850, 212), (780, 212)], 4), .5)
ROCK = ISLE * (1 - FIELD) * smooth(.06, .35, LUM)
LIGHTS = np.zeros((H, W), np.float32)
def chaikin(pts, n=3):
    for _ in range(n):
        out = [pts[0]]
        for a, b in zip(pts, pts[1:]): out += [(a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25), (a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75)]
        pts = out + [pts[-1]]
    return pts
def stroke(uv, width, soft=.6, field=True):
    im = canvas(); ImageDraw.Draw(im).line(sp([P(u, v) for u, v in uv]), fill=255, width=max(1, int(round(width * K))), joint='curve')
    m = arr(im.filter(ImageFilter.GaussianBlur(soft * K))); return m * FIELD if field else m
def along(uv, step):
    out = []; carry = 0
    for a, b in zip(uv, uv[1:]):
        d = np.hypot(b[0] - a[0], b[1] - a[1]); t = carry
        while t < d: out.append((a[0] + (b[0] - a[0]) * t / d, a[1] + (b[1] - a[1]) * t / d, (b[0] - a[0]) / d, (b[1] - a[1]) / d)); t += step
        carry = t - d
    return out
def dots(points, r):
    im = canvas(); dr = ImageDraw.Draw(im)
    for u, v in points:
        x, y = P(u, v); q = r * (.75 + .5 * v); dr.ellipse(sp([(x - q, y - q), (x + q, y + q)]), fill=255)
    return arr(im.filter(ImageFilter.GaussianBlur(.5 * K))) * FIELD
def ring_uv(cu, cv, r, n=48): return [(cu + r * np.cos(a), cv + r * np.sin(a)) for a in np.linspace(0, 2 * np.pi, n + 1)]
def bars(uv, step, fn, width):
    im = canvas(); dr = ImageDraw.Draw(im)
    for i, (u, v, du, dv) in enumerate(along(uv, step)):
        h = fn(i); dr.line(sp([P(u - dv * h, v + du * h), P(u + dv * h, v - du * h)]), fill=255, width=int(width * K))
    return arr(im.filter(ImageFilter.GaussianBlur(.4 * K))) * FIELD
def scatter(rng, n, cols, size, region=None, y0=0, y1=None, streak=0):
    im = canvas('RGB'); dr = ImageDraw.Draw(im)
    for _ in range(n):
        x, y = rng.uniform(0, VW), rng.uniform(y0, y1 or VH); f = rng.uniform(.45, 1); c = tuple(int(v * 255 * f) for v in hexc(rng.choice(cols))); q = rng.uniform(.5, 1) * size
        if streak: dr.line(sp([(x, y), (x + streak * q, y + streak * q * .6)]), fill=c, width=max(1, int(q * K * .6)))
        else: dr.ellipse(sp([(x - q, y - q), (x + q, y + q)]), fill=c)
    L = arr(im); return L if region is None else L * region[..., None]
def rgb_glow(L, r, k): return np.clip(np.stack([blur(L[..., i], r) for i in range(3)], -1) * k, 0, 1)


# ---- the themes
TOP = chaikin([(.07, .8), (.05, .2), (.075, .09), (.2, .06), (.8, .062)])
BOT = chaikin([(.3, .945), (.82, .945), (.92, .92), (.955, .82), (.95, .25)])
MID = [(.2, .845), (.82, .225)]
ONLANE = smooth(.2, .45, blur(SAND, 2.5))
ONSAND = smooth(.35, .6, blur(SAND, 1.5))                      # lanterns and rails only where the painted lanes are
Vs = blur(mx, .5)
ENERGY = ENERGY * smooth(.3, .52, blur(mx, 1.2))                 # only the bright beam and wisps (dark sky has no true hue)

_far = np.clip(1 - ISLE * 1.3, 0, 1)                           # far from the island the source is coarse: read it softly
LUMS = LUM * (1 - _far) + blur(LUM, 5) * _far
def base(sky, gain=1.4, gamma=.9):
    return ramp(np.clip(LUMS * gain + .01, 0, 1) ** gamma, sky)
def paint(o, mask, stops, gain=1.2):
    m = np.clip(mask, 0, 1)[..., None]; return o * (1 - m) + ramp(np.clip(Vs * gain, 0, 1), stops) * m
def rim(o, lx, ly, col, reach=900, k=.6):
    fall = np.clip(1 - np.hypot(xx - lx, yy - ly) / reach, 0, 1) ** 1.4; return screen(o, (ROCK * fall * k)[..., None] * hexc(col))
def on_lane(u, v):
    x, y = P(u, v); return ONLANE[int(min(H - 1, max(0, y * K))), int(min(W - 1, max(0, x * K)))] > .5
def soft(im, r=.3): return arr(im.filter(ImageFilter.GaussianBlur(r * K)))
def circ(cu, cv, r, n=40): return [P(cu + r * np.cos(a), cv + r * np.sin(a)) for a in np.linspace(0, 2 * np.pi, n + 1)[:-1]]

def blood_moon():
    rng = random.Random(3); cx, cy, r = 985, 190, 140
    o = base(['#050203', '#1c090c', '#5e3d3b', '#f0dccf'])
    moon = disc(cx, cy, r, 1.6); tex = fbm(5, (6, 14, 34, 80), (.2, .3, .3, .2))
    body = moon[..., None] * ramp(np.clip(.55 + (tex - .5) * .9 - np.hypot(xx - cx + 48, yy - cy + 40) / 720, 0, 1), ['#4a0407', '#b01218', '#f0463c', '#ff8a6a'])
    o = screen(o, body * np.clip(BACK * 1.5 + .1, 0, 1)[..., None]); o = screen(o, (blur(moon, 72) * BACK * .9)[..., None] * hexc('#ff2a22'))
    cl = smooth(.5, .8, fbm(8, (30, 70, 160), (.3, .4, .3))) * np.clip(1 - np.abs(yy - 228) / 90, 0, 1) * BACK
    o = over(o, cl, '#1a0508', .7)
    st = scatter(rng, 340, ['#ffd9cc', '#ff8a7a'], .6, y1=380); o = screen(o, st * BACK[..., None] * .7)
    sil = canvas(); dsl = ImageDraw.Draw(sil)                 # tiered towers on the far cliffs
    for x0, by, levels, w0 in ((118, 372, 5, 34), (190, 396, 3, 26), (1170, 430, 4, 30)):
        for i in range(levels):
            w = w0 - i * 5; y = by - i * 24
            dsl.polygon(sp([(x0 - w, y), (x0 + w, y), (x0 + w * .5, y - 10), (x0 - w * .5, y - 10)]), fill=255); dsl.rectangle(sp([(x0 - w * .42, y - 24), (x0 + w * .42, y - 10)]), fill=255)
        dsl.line(sp([(x0, by - levels * 24), (x0, by - levels * 24 - 18)]), fill=255, width=2 * K)
    o = over(o, arr(sil.filter(ImageFilter.GaussianBlur(.5 * K))) * np.clip(BACK * 1.6, 0, 1), '#0e0305', .9)
    br = canvas(); dbr = ImageDraw.Draw(br); leaves = []      # a bare branch with red leaves in front
    def branch(x, y, ang, ln, wd, depth):
        x2, y2 = x + np.cos(ang) * ln, y + np.sin(ang) * ln; dbr.line(sp([(x, y), (x2, y2)]), fill=255, width=max(1, int(wd * K)))
        if depth == 0: leaves.append((x2, y2)); return
        for da in (rng.uniform(-.55, -.15), rng.uniform(.15, .6)): branch(x2, y2, ang + da, ln * rng.uniform(.62, .8), wd * .62, depth - 1)
    branch(-8, 30, .3, 120, 7, 5); branch(-8, 118, .05, 90, 5, 4)
    o = over(o, arr(br.filter(ImageFilter.GaussianBlur(.35 * K))), '#0a0203', .95)
    lv = canvas('RGB'); dlv = ImageDraw.Draw(lv)
    for x, y in leaves:
        for _ in range(3):
            q = rng.uniform(1.6, 3.6); ox, oy = rng.uniform(-7, 7), rng.uniform(-6, 7); dlv.ellipse(sp([(x + ox - q, y + oy - q * .6), (x + ox + q, y + oy + q * .6)]), fill=tuple(int(v * 255) for v in hexc(rng.choice(['#c8303a', '#8a1a24', '#e2423a']))))
    lv = arr(lv); o = np.where(lv.sum(-1, keepdims=True) > .05, lv, o)
    mist = (blur(np.clip((yy - 380) / 340, 0, 1) * (1 - ISLE), 30) * (.6 + .6 * fbm(12)))[..., None] * hexc('#6a0c14'); o = screen(o, mist * .6)
    o = rim(o, cx, cy, '#ff3a30', 950, .7)
    # the field: crimson forests, ash-pale lanes, a dark red river with the moon on it, lanterns along the lanes
    o = paint(o, SAND, ['#1c1210', '#5a4640', '#cdb8a8', '#f1e1d4'], 1.15)
    o = paint(o, TREES, ['#100305', '#4a0b12', '#a81e28', '#ff6a5a'], 1.35)
    o = paint(o, WATER, ['#1e0408', '#6a0c14', '#d8372f', '#ffb0a0'], 1.05)
    o = screen(o, (WATER * smooth(.5, .8, fbm(14, (3, 7, 16), (.4, .35, .25))) * np.clip(1.2 - np.hypot(U - .8, V - .3) * 1.6, 0, 1))[..., None] * hexc('#ff9a86') * .5)
    o = screen(o, (FIELD * np.clip(1.05 - np.hypot(U - 1, V) / 1.25, 0, 1))[..., None] * hexc('#7a1018') * .35)
    o = screen(o, (ENERGY[..., None] * hexc('#ff6a5a')) * .45)
    pts = [(u, v) for l, s in ((TOP, .052), (BOT, .052), (MID, .058)) for u, v, *_ in along(l, s)]
    o = screen(o, lit(dots(pts, 2.0) * ONLANE, '#ffb45a', 2.5, 9, 2.0, 1.2)); o = screen(o, (dots(pts, .8) * ONLANE)[..., None] * hexc('#fff3d0'))
    o = screen(o, lit(CRYSTAL, '#ff2a2a', 4, 14, .8, .7) * .6)
    pet = scatter(rng, 240, ['#ff5a5a', '#ff8a8a', '#d92f3c'], 1.9, streak=2.2); o = screen(o, pet * .9 + rgb_glow(pet, 1.6, .4))
    return o

def high_noon():
    rng = random.Random(5); cx, cy = 1035, 200
    o = base(['#080302', '#2c1108', '#8a4a22', '#ffe2b0'])
    sky = ((np.clip(1 - yy / 450, 0, 1) ** 1.2) * (.75 + .5 * fbm(41, (40, 90, 200), (.3, .4, .3))))[..., None] * ramp(1 - np.hypot(xx - cx, (yy - cy) * 1.4) / 1000, ['#4a0c05', '#a82c16', '#ff9a3a']) * BACK[..., None]; o = screen(o, sky * .9)
    sun = disc(cx, cy, 54, 2); o = screen(o, np.clip(sun[..., None] * hexc('#ffe7a8') + blur(sun, 26)[..., None] * hexc('#ffc86a') * 1.6 + blur(sun, 110)[..., None] * hexc('#ff7a1a') * 1.5, 0, 1) * np.clip(BACK * 1.6 + .25, 0, 1)[..., None])
    mesa = canvas(); dm = ImageDraw.Draw(mesa)                # table mountains on the horizon
    for x0, w, hgt in ((20, 190, 100), (250, 90, 150), (1140, 170, 80)):
        dm.polygon(sp([(x0 - 18, 340), (x0 + 8, 340 - hgt), (x0 + w * .3, 340 - hgt - 7), (x0 + w - 10, 340 - hgt + 4), (x0 + w + 22, 340)]), fill=255)
    o = over(o, arr(mesa.filter(ImageFilter.GaussianBlur(1.0 * K))) * BACK * np.clip((356 - yy) / 50, 0, 1), '#3a120a', .8)
    near = canvas(); dn = ImageDraw.Draw(near)                # cacti on the ledges, a wind pump and a water tower on the cliffs
    def cactus(x, y, s):
        dn.rounded_rectangle(sp([(x - 3 * s, y - 34 * s), (x + 3 * s, y)]), radius=3 * s * K, fill=255)
        for sgn, hh in ((-1, 20), (1, 26)):
            dn.rounded_rectangle(sp([(x + sgn * 9 * s - 2.2 * s, y - hh * s - 10 * s), (x + sgn * 9 * s + 2.2 * s, y - hh * s + 2 * s)]), radius=2 * s * K, fill=255)
            dn.rectangle(sp([(min(x, x + sgn * 9 * s), y - hh * s), (max(x, x + sgn * 9 * s), y - hh * s + 4 * s)]), fill=255)
    for x, y, s in ((172, 548, 1.5), (232, 596, 1.1), (262, 662, 1.3), (468, 596, .9), (836, 502, .6)): cactus(x, y, s)
    wx, wy = 1075, 388
    dn.line(sp([(wx - 13, wy), (wx, wy - 78), (wx + 13, wy)]), fill=255, width=2 * K); dn.line(sp([(wx - 9, wy - 26), (wx + 9, wy - 26)]), fill=255, width=K); dn.line(sp([(wx - 5, wy - 52), (wx + 5, wy - 52)]), fill=255, width=K)
    for a in np.linspace(0, np.pi, 7)[:-1]: dn.line(sp([(wx - 19 * np.cos(a), wy - 78 - 19 * np.sin(a)), (wx + 19 * np.cos(a), wy - 78 + 19 * np.sin(a))]), fill=255, width=K)
    dn.polygon(sp([(wx, wy - 78), (wx + 30, wy - 84), (wx + 30, wy - 72)]), fill=255)
    tx, ty = 292, 248
    dn.rectangle(sp([(tx - 17, ty - 68), (tx + 17, ty - 42)]), fill=255); dn.polygon(sp([(tx - 21, ty - 68), (tx + 21, ty - 68), (tx, ty - 84)]), fill=255)
    for sx in (-14, 14): dn.line(sp([(tx + sx, ty - 42), (tx + sx * 1.35, ty)]), fill=255, width=2 * K)
    dn.line(sp([(tx - 16, ty - 20), (tx + 16, ty - 20)]), fill=255, width=K); dn.line(sp([(tx - 14, ty - 42), (tx + 18, ty)]), fill=255, width=K)
    o = over(o, arr(near.filter(ImageFilter.GaussianBlur(.35 * K))), '#140805', .94)
    dust = (blur(np.clip((yy - 400) / 320, 0, 1) * (1 - ISLE), 32) * (.5 + .8 * fbm(44)))[..., None] * hexc('#a8521c'); o = screen(o, dust * .55)
    o = rim(o, cx, cy, '#ff8a2a', 950, .7)
    # the field: dusty lanes, scorched forests with embers in them, the river a stream of glowing rock, rails on mid
    o = paint(o, SAND, ['#3a2110', '#a8703c', '#f3cf96', '#fff0c8'], 1.2)
    o = paint(o, TREES, ['#0f0604', '#3a160a', '#8a3e14', '#e08a3a'], 1.3)
    o = paint(o, WATER, ['#2a0a02', '#b83a06', '#ff8a1a', '#fff0a8'], 1.15)
    crust = WATER * smooth(.52, .7, fbm(17, (3, 6, 14), (.4, .35, .25))); o = over(o, crust, '#1a0703', .75)      # dark crust on the glowing river
    o = screen(o, lit(WATER * (1 - crust), '#ff6a12', 5, 16, .5, .6) * .6)
    o = screen(o, (ENERGY[..., None] * hexc('#ff9a3a')) * .45)
    te = scatter(rng, 2600, ['#ffb347', '#ff7a1a', '#ffe08a'], .8) * (TREES * FIELD)[..., None]; o = screen(o, te + rgb_glow(te, 2, 1.0))
    n = np.array([1, 1]) / np.sqrt(2) * .012
    off = lambda s: [(MID[0][0] + n[0] * s, MID[0][1] + n[1] * s), (MID[1][0] + n[0] * s, MID[1][1] + n[1] * s)]
    o = over(o, stroke(MID, 9, 1.2) * ONSAND, '#6a4424', .35)
    o = over(o, bars(MID, .017, lambda i: .02, 1.6) * ONSAND, '#2a160a', .9)
    o = over(o, np.maximum(stroke(off(-1), 1.1, .3), stroke(off(1), 1.1, .3)) * ONSAND, '#e8d4b0')
    tu = [(.43 + i * .03, .615 - i * .03) for i in range(5)]   # a small train: four wagons and an engine with a lamp
    for i, (u, v) in enumerate(tu):
        q = .0125; car = poly([P(u - q - n[0], v + q - n[1]), P(u + q - n[0], v - q - n[1]), P(u + q + n[0], v - q + n[1]), P(u - q + n[0], v + q + n[1])], .35)
        o = over(o, car, '#1c0d08' if i < 4 else '#2e0f08', .97)
        roof = poly([P(u - q * .7 - n[0] * .45, v + q * .7 - n[1] * .45), P(u + q * .7 - n[0] * .45, v - q * .7 - n[1] * .45), P(u + q * .7 + n[0] * .45, v - q * .7 + n[1] * .45), P(u - q * .7 + n[0] * .45, v + q * .7 + n[1] * .45)], .3)
        o = over(o, roof, '#7a2a12' if i < 4 else '#b8501c', .9)
    hx, hy = P(tu[-1][0] + .018, tu[-1][1] - .018); o = screen(o, (disc(hx, hy, 1.6) + blur(disc(hx, hy, 3.5), 6) * 1.6)[..., None] * hexc('#fff0a8'))
    sm = np.zeros((H, W), np.float32)
    for i in range(8):
        x, y = P(tu[-1][0] - i * .03, tu[-1][1] + i * .03); sm = np.maximum(sm, blur(disc(x - i * 1.5, y - 8 - i * 5.5, 3 + i * 1.8), 2.5 + i * .8) * (1 - i / 9))
    o = screen(o, sm[..., None] * hexc('#c9a888') * .55)
    o = screen(o, lit(CRYSTAL, '#ff4a1a', 4, 14, .8, .7) * .6)
    emb = scatter(rng, 420, ['#ffb347', '#ff7a1a', '#ffe08a'], 1.2); o = screen(o, emb + rgb_glow(emb, 2.5, 1.1))
    return o

def katarina():
    """Katarina in Bilgewater: a harbour at night. A town piled up a headland with a light at its end, a ship before the
    moon, fog on the sea; the lanes are board walks, her blades stand in them, and a ship's wheel of blades lies where
    the middle lane crosses the river. No character, crest or skin artwork is drawn. Returns the finished picture."""
    IP = [(215, 215), (420, 150), (760, 110), (900, 120), (960, 280), (1150, 420), (1220, 720), (110, 720), (130, 470), (230, 330)]
    NEARISLE = np.clip(np.maximum(poly(IP, 40) * 1.7, np.exp(-((xx - 376) / 14) ** 2) * (yy < 480)), 0, 1)      # the wisps belong to the island, the beam to the base
    GLOW = ENERGY * NEARISLE
    LUMK = LUM * (1 - _far) + blur(LUM, 4) * _far
    def base_k(sky, gain=1.4, gamma=.9): return ramp(np.clip(LUMK * gain + .01, 0, 1) ** gamma, sky)
    def paint_k(o, mask, stops, gain=1.2, mul=None):
        m = np.clip(mask, 0, 1)[..., None]; c = ramp(np.clip(Vs * gain * (1 if mul is None else mul), 0, 1), stops); return o * (1 - m) + c * m

    HOR = 308                      # the horizon of the sea
    MX, MY, MR = 1012, 190, 54     # the moon
    FAR = np.clip(BACK * 1.6, 0, 1)
    FB = fbm(46, (40, 90, 200), (.3, .4, .3))
    BANK = smooth(.25, 1., (yy - HOR) / 150 + (FB - .5) * .7)      # the fog bank that takes the sea towards us
    SEA = np.clip(BACK * 1.15, 0, 1) ** 1.3 * (1 - BANK)
    WL = 350                       # where the headland on the left meets the water
    C = dict(sky=['#020706', '#081a15', '#27523f', '#cfe8d6'], moon='#dff5e6', mist='#2c6b56', sil='#030a08', sil2='#0a2019', amber='#ffb45a', amber_hot='#fff0cf',
             wood=['#0c0a09', '#30271f', '#66553f', '#b7a382'], trees=['#030806', '#0b2017', '#1c4d37', '#86c29a'], water=['#03100d', '#0c3b30', '#27997a', '#c8f6e0'],
             cloth='#17683f', cloth2='#0b3320', wrap='#2f9a62', steel='#e9f1ee', accent='#3be89f', hot='#e6fff0', sail='#0d2a22', sail_hi='#2f6350')

    def sky_and_sea(o, rng):
        cloudy = smooth(.1, .3, LUMK)                                                   # where the painting already has cloud
        near = np.clip(1 - np.hypot(xx - MX, yy - MY) / 620, 0, 1)
        o = screen(o, (cloudy * BACK * near ** 1.6)[..., None] * hexc('#6fc79c') * .45)   # the moon lights the clouds around it
        cl = fbm(71, (34, 70, 140, 260), (.15, .25, .3, .3)); wisps = smooth(.45, .95, cl) * np.clip((HOR + 20 - yy) / 200, 0, 1)
        o = screen(o, (wisps * BACK * (.05 + .42 * near ** 2))[..., None] * hexc('#9fdcbc'))
        o = screen(o, ((np.clip(1 - (HOR - yy) / 250, 0, 1) ** 2.2) * BACK * (yy < HOR + 2))[..., None] * hexc('#1c5140') * .9)
        st = scatter(rng, 520, ['#ffffff', '#d4f0e0', '#9fdcbc'], .55, y1=HOR - 8); o = screen(o, st * (BACK * (1 - cloudy * .9) * (1 - wisps * .8))[..., None] * .85)
        # the moon: seas on its face, darker towards the rim, a wide haze around it
        moon = disc(MX, MY, MR, 1.2); rr = np.hypot(xx - MX, yy - MY) / MR
        seas = smooth(.42, .7, fbm(5, (9, 18, 36), (.3, .35, .35))); fine = fbm(6, (2, 4, 8), (.3, .4, .3))
        face = ramp(np.clip(.93 - seas * .3 - (fine - .5) * .12 - np.clip(rr, 0, 1) ** 3 * .22 - np.hypot(xx - MX + 20, yy - MY + 18) / 900, 0, 1), ['#3f7a62', '#9fd3b8', '#f1fdf3'])
        o = screen(o, ((blur(moon, 16) * .75 + blur(moon, 70) * .95) * BACK)[..., None] * hexc('#56c391'))
        o = over(o, moon * FAR, face, 1.)
        o = over(o, moon * FAR * wisps, C['sky'][2], .3)                                   # a little cloud drifts across it
        o = screen(o, (np.clip(1 - np.abs(rr - 2.1) / .3, 0, 1) ** 2 * BACK * .03)[..., None] * hexc('#bff5dc'))   # the faint ring of a damp night
        # the sea: darker towards us, a road of moonlight on it, haze on the horizon
        sea = smooth(HOR - 1, HOR + 1, yy) * SEA; depth = np.clip((yy - HOR) / (VH - HOR), 0, 1)
        o = o * (1 - sea[..., None]) + ramp(depth ** .5, ['#1b6350', '#0a3329', '#041410']) * sea[..., None]
        r2 = np.random.default_rng(81); waves = np.zeros((H, W), np.float32)
        for rows, cols, lo, hi, wt in ((VH // 3, VW // 26, .68, .86, .5), (VH // 2, VW // 12, .72, .9, .45), (VH, VW // 7, .76, .92, .35)):      # long swells, short ripples
            nz = np.asarray(Image.fromarray(r2.random((rows, cols)).astype(np.float32), 'F').resize((W, H), Image.BICUBIC)); waves += smooth(lo, hi, nz) * wt
        waves *= sea * (.25 + .75 * (1 - depth) ** 1.5)
        road = np.exp(-((xx - MX) / (22 + np.maximum(yy - HOR, 0) * .55)) ** 2) * sea
        o = screen(o, (waves * (.1 + 1.8 * road))[..., None] * hexc('#c8f6dc') * .8); o = screen(o, (road * .18)[..., None] * hexc('#62c79a'))
        o = screen(o, (np.exp(-((yy - HOR) / 11) ** 2) * BACK)[..., None] * hexc('#3a8d70') * .5)
        return o

    def harbour(o, rng):
        """Left: a headland with a town piled up it and a light at its end. Right: a ship before the moon."""
        sil = canvas(); d = ImageDraw.Draw(sil); lights = canvas(); dl = ImageDraw.Draw(lights); cloth = canvas(); dc = ImageDraw.Draw(cloth); thin = canvas(); dt = ImageDraw.Draw(thin)
        sails = canvas(); ds = ImageDraw.Draw(sails); lamps = []; signs = []
        RX = [-10, 60, 120, 168, 200, 236, 284, 330, 384, 430]; RY = [324, 306, 288, 270, 258, 224, 198, 184, 180, 190]
        ridge = lambda x: np.interp(x, RX, RY)
        d.polygon(sp(list(zip(RX, RY)) + [(430, 480), (-10, 480)]), fill=255)
        roofs = []
        for i in range(48):
            x = rng.uniform(218, 414); lvl = rng.choice([0, 0, 1, 1, 2, 3]); w = rng.uniform(22, 42); h = rng.uniform(15, 28); yb = ridge(x + w / 2) + 3 - lvl * rng.uniform(16, 22)
            d.rectangle(sp([(x, yb - h), (x + w, yb)]), fill=255)
            px = x + w * rng.uniform(.25, .75); ph = rng.uniform(6, 12); d.polygon(sp([(x - 3, yb - h), (x + w + 3, yb - h), (px, yb - h - ph)]), fill=255); roofs.append((px, yb - h - ph))
            if rng.random() < .3: d.rectangle(sp([(x + w * .7, yb - h - ph - 3), (x + w * .7 + 3, yb - h)]), fill=255)            # a chimney
            if lvl:
                for sx in (x + 2, x + w - 2): dt.line(sp([(sx, yb), (sx + rng.uniform(-2, 2), ridge(sx) + 6)]), fill=255, width=K)
                dt.line(sp([(x + 2, yb + 5), (x + w - 2, yb + 12)]), fill=255, width=K)
            for _ in range(rng.choice([1, 1, 2, 3])):
                if rng.random() < .78:
                    wx_, wy_ = rng.uniform(x + 3, x + w - 6), rng.uniform(yb - h + 3, yb - 6); dl.rectangle(sp([(wx_, wy_), (wx_ + rng.uniform(2, 3.4), wy_ + rng.uniform(2.6, 4))]), fill=255)
        for x, hgt in ((258, 80), (312, 72), (392, 64)):                               # masts of ships laid up among the houses
            b = ridge(x) - 8; dt.line(sp([(x, b), (x, b - hgt)]), fill=255, width=K + 1)
            for f, wd in ((.45, 15), (.75, 10)): dt.line(sp([(x - wd, b - hgt * f), (x + wd, b - hgt * f + 1.5)]), fill=255, width=K)
            dt.line(sp([(x, b - hgt), (x - 16, b - hgt * .2)]), fill=255, width=1); dt.line(sp([(x, b - hgt), (x + 16, b - hgt * .2)]), fill=255, width=1)
            dc.polygon(sp([(x, b - hgt), (x + 15, b - hgt + 2.5), (x, b - hgt + 5.5)]), fill=255)
        cx_ = 346; b = ridge(cx_) - 20                                                 # a crane with its load
        dt.line(sp([(cx_, b + 14), (cx_, b - 52)]), fill=255, width=K + 2); dt.line(sp([(cx_ - 14, b - 40), (cx_ + 46, b - 68)]), fill=255, width=K + 1)
        dt.line(sp([(cx_, b - 52), (cx_ + 46, b - 68)]), fill=255, width=1); dt.line(sp([(cx_ + 46, b - 68), (cx_ + 46, b - 30)]), fill=255, width=1)
        d.rectangle(sp([(cx_ + 40, b - 30), (cx_ + 52, b - 20)]), fill=255)
        roofs.sort()
        for a, b_ in zip(roofs[::2], roofs[2::2]):                                      # strings of lanterns from roof to roof
            if not 20 < b_[0] - a[0] < 90: continue
            pts = [(a[0] + (b_[0] - a[0]) * s, a[1] + (b_[1] - a[1]) * s + 9 * 4 * s * (1 - s)) for s in np.linspace(0, 1, 13)]
            dt.line(sp(pts), fill=200, width=1); lamps += pts[2:-1:3]
        # the light at the end of the headland
        lx = 194; lb = ridge(lx) + 2
        d.polygon(sp([(lx - 7.5, lb), (lx + 7.5, lb), (lx + 4.6, lb - 60), (lx - 4.6, lb - 60)]), fill=255); d.rectangle(sp([(lx - 7, lb - 62), (lx + 7, lb - 60)]), fill=255)
        d.rectangle(sp([(lx - 4.4, lb - 69), (lx + 4.4, lb - 62)]), fill=255); d.polygon(sp([(lx - 6.5, lb - 69), (lx + 6.5, lb - 69), (lx, lb - 79)]), fill=255); lamps_far = [(lx, lb - 65.5)]
        d.rectangle(sp([(lx + 8, lb - 13), (lx + 24, lb)]), fill=255); d.polygon(sp([(lx + 6, lb - 13), (lx + 26, lb - 13), (lx + 16, lb - 20)]), fill=255); dl.rectangle(sp([(lx + 13, lb - 9), (lx + 16, lb - 5.5)]), fill=255)
        # a low cape far right
        CX = [1118, 1140, 1162, 1186, 1206, 1228, 1252, 1290]; CY = [306, 298, 292, 282, 276, 278, 286, 292]
        cape = canvas(); ImageDraw.Draw(cape).polygon(sp(list(zip(CX, CY)) + [(1290, 312), (1118, 312)]), fill=255)
        # the ship before the moon
        def ship(cx, wl, s, lit_=True):
            d.polygon(sp([(cx - 61 * s, wl - 25 * s), (cx - 55 * s, wl - 4 * s), (cx - 46 * s, wl + 1 * s), (cx + 40 * s, wl + 1 * s), (cx + 54 * s, wl - 8 * s), (cx + 67 * s, wl - 20 * s), (cx + 48 * s, wl - 15 * s),
                          (cx + 40 * s, wl - 12 * s), (cx - 30 * s, wl - 12 * s), (cx - 34 * s, wl - 22 * s), (cx - 45 * s, wl - 23 * s)]), fill=255)
            dt.line(sp([(cx + 60 * s, wl - 18 * s), (cx + 96 * s, wl - 31 * s)]), fill=255, width=max(1, int(K * s)))
            tops = []; deck = wl - 12 * s
            for mxo, mh, widths in ((-24, 82, (26, 20, 13)), (6, 108, (30, 24, 16)), (34, 78, (24, 18, 12))):
                x = cx + mxo * s; top = deck - mh * s; tops.append((x, top))
                dt.line(sp([(x, deck), (x, top)]), fill=255, width=max(2, int(1.6 * K * s)))
                ys = [deck - mh * s * f for f in (.38, .64, .86)]
                for yv, wd in zip(ys, widths): dt.line(sp([(x - wd * s, yv), (x + wd * s, yv)]), fill=255, width=max(1, int(1.2 * K * s)))
                for i, (yv, wd) in enumerate(zip(ys, widths)):                          # a sail under every yard, its foot arched
                    fy = (deck - mh * s * .09) if i == 0 else ys[i - 1] - 2.2 * s; fw = wd * .9 if i == 0 else widths[i - 1] * .96
                    foot = [(x + fw * s * f, fy - 3.2 * s * (1 - f * f)) for f in np.linspace(1, -1, 9)]
                    ds.polygon(sp([(x - wd * s, yv + 1 * s), (x + wd * s, yv + 1 * s)] + foot), fill=255)
                    if i == 0 and mxo == 6: signs.append((x, (yv + fy) / 2 - 1 * s, 8.5 * s))      # the main sail carries the sign
            (mzx, mzt), (mnx, mnt), (fx, ft) = tops
            ds.polygon(sp([(fx + 3 * s, ft + 12 * s), (cx + 93 * s, wl - 30 * s), (fx + 6 * s, deck - 14 * s)]), fill=255)              # the jib
            ds.polygon(sp([(fx + 3 * s, ft + 34 * s), (cx + 72 * s, wl - 23 * s), (fx + 6 * s, deck - 9 * s)]), fill=255)
            ds.polygon(sp([(mzx - 2 * s, mzt + 34 * s), (mzx - 31 * s, mzt + 26 * s), (mzx - 35 * s, wl - 30 * s), (mzx - 2 * s, wl - 27 * s)]), fill=255)   # the spanker
            for (x, top) in tops: dt.line(sp([(x, top), (cx - 58 * s, wl - 25 * s)]), fill=255, width=1); dt.line(sp([(x, top), (cx + 94 * s, wl - 30 * s)]), fill=255, width=1)
            dt.line(sp([tops[0], tops[1], tops[2]]), fill=255, width=1)
            dc.polygon(sp([(mnx, mnt - 9 * s), (mnx + 20 * s, mnt - 6 * s), (mnx + 9 * s, mnt - 4 * s), (mnx + 19 * s, mnt - 1 * s), (mnx, mnt - 1 * s)]), fill=255); dt.line(sp([(mnx, mnt), (mnx, mnt - 10 * s)]), fill=255, width=1)
            if lit_:
                for k in range(4): dl.rectangle(sp([(cx - 56 * s + k * 4.6 * s, wl - 18 * s), (cx - 53.4 * s + k * 4.6 * s, wl - 14.6 * s)]), fill=255)
                lamps.append((cx - 62 * s, wl - 29 * s)); lamps.append((cx + 62 * s, wl - 24 * s))
            return (cx, wl, s)
        ships = [ship(968, HOR + 17, 1.12)]
        foot = 1 - smooth(WL - 8, WL + 14, yy + (FB - .5) * 22)                          # the headland stands in the water
        town = np.maximum(soft(sil, .4), soft(thin, .28)) * FAR * np.where(xx < 600, foot, 1)
        solid = np.maximum(town, soft(cape, .5) * FAR)
        grainy = fbm(27, (3, 8, 20, 50), (.2, .3, .3, .2))
        shade = ramp(np.clip((yy - 80) / 300 + (grainy - .5) * .16, 0, 1), [C['sil2'], C['sil']])
        for cx, wl, s in ships:                                                         # the ships lie dark on the water
            o = over(o, blur(disc(cx - 4 * s, wl + 5 * s, 46 * s) * (np.abs(yy - wl - 6 * s) < 7 * s), 3) * FAR, '#020806', .7)
        o = over(o, blur(np.clip(1 - np.abs(yy - WL - 16) / 22, 0, 1) * (xx < 330), 4) * SEA, '#020806', .32)            # and so does the headland
        sm = soft(sails, .35) * FAR
        o = over(o, sm, ramp(np.clip(.2 + (yy - 200) / -260 + fbm(33) * .5, 0, 1), [C['sail'], C['sail_hi']]), .97)            # sails dark against the bright night
        sign = canvas(); dsi = ImageDraw.Draw(sign)
        for ex, ey, r in signs:
            for sg in (-1, 1): dsi.line(sp([(ex - r * .85 * sg, ey - r), (ex + r * .85 * sg, ey + r)]), fill=255, width=max(2, int(r * K * .16)))
            dsi.ellipse(sp([(ex - r * .5, ey - r * .5), (ex + r * .5, ey + r * .5)]), outline=255, width=max(2, int(r * K * .15)))
        o = over(o, soft(sign, .3) * sm, '#86cfa8', .62)                                                        # painted on the cloth
        o = over(o, solid, shade, .97)
        def rim(m, k): return np.clip(m - np.roll(m, (K, -2 * K), (0, 1)), 0, 1) * k                                          # the moon catches upper right edges
        falloff = np.clip(1 - np.hypot(xx - MX, yy - MY) / 1000, .12, 1)
        o = screen(o, ((rim(solid, .6) + rim(sm, .8)) * falloff)[..., None] * hexc('#a6e8c6') * .8)
        cm = soft(cloth, .3) * FAR; o = over(o, cm, C['cloth'], .95)
        L = arr(lights) * FAR; o = screen(o, (blur(L, 26) * 2.2)[..., None] * hexc('#7a4a22') * .6); o = screen(o, lit(L, C['amber'], 1.3, 5, 1.5, .9)); o = screen(o, L[..., None] * hexc(C['amber_hot']) * .7)
        lm = canvas(); dm = ImageDraw.Draw(lm)
        for x, y in lamps: dm.ellipse(sp([(x - 1.3, y - 1.3), (x + 1.3, y + 1.3)]), fill=255)
        LM = arr(lm) * FAR; o = screen(o, lit(LM, C['amber'], 2, 8, 2.0, 1.2)); o = screen(o, LM[..., None] * hexc(C['amber_hot']))
        for cx, wl, s in ships[:1]:                                                     # their lamps and windows on the water, broken by the waves
            ref = np.zeros((H, W), np.float32)
            for x0 in (cx - 62 * s, cx - 50 * s, cx + 62 * s):
                ref = np.maximum(ref, np.exp(-((xx - x0) / 2.2) ** 2) * np.clip(1 - (yy - wl) / 46, 0, 1) * (yy > wl + 2) * (np.sin(yy * 1.7 + x0) > -.2))
            o = screen(o, (blur(ref, .8) * FAR)[..., None] * hexc(C['amber']) * .7)
        for x, y in lamps_far:                                                          # the beams sweep out over the bay
            beam = np.clip(1 - np.abs(yy - y - np.abs(xx - x) * .05) / (1.2 + np.abs(xx - x) * .075), 0, 1) * np.clip(1 - np.abs(xx - x) / 180, 0, 1)
            glint = np.exp(-((xx - x) / 2.6) ** 2) * np.clip(1 - (yy - WL) / 60, 0, 1) * (yy > WL + 4) * (np.sin(yy * 1.9) > -.3)
            o = screen(o, (blur(glint, .9) * SEA)[..., None] * hexc('#fff3c4') * .55)
            o = screen(o, ((beam * .26 + disc(x, y, 2.6) + blur(disc(x, y, 5), 9) * 1.7) * FAR)[..., None] * hexc('#fff3c4'))
        gulls = canvas(); dg = ImageDraw.Draw(gulls)
        for _ in range(12):
            x, y = rng.choice([rng.uniform(140, 420), rng.uniform(900, 1160)]), rng.uniform(60, 190); q = rng.uniform(2.6, 5); a = rng.uniform(-.3, .3)
            dg.line(sp([(x - q, y - q * .4 + a * q), (x - q * .4, y - q * .15), (x, y), (x + q * .4, y - q * .2), (x + q, y - q * .45 - a * q)]), fill=255, width=K)
        o = over(o, soft(gulls, .3) * BACK, '#061310', .85)
        below = smooth(HOR - 4, HOR + 30, yy)
        o = screen(o, (BANK * BACK * below * (.3 + .7 * FB))[..., None] * hexc(C['mist']) * .5)                               # the fog bank, lit a little by the moon
        fog = (np.exp(-((yy - HOR - 8) / 26) ** 2) * (.45 + .8 * fbm(44, (30, 70, 160), (.3, .4, .3))) * BACK)[..., None] * hexc(C['mist']); o = screen(o, fog * .5)
        edge = poly(IP, 34); o = screen(o, (np.clip(edge * (1 - edge) * 4, 0, 1) * below * (.2 + .8 * fbm(63)))[..., None] * hexc(C['mist']) * .28)      # mist where the rock stands in the sea
        o = screen(o, (smooth(500, 720, yy) * (.25 + .75 * fbm(65, (30, 70, 150), (.3, .4, .3))))[..., None] * hexc(C['mist']) * .42)                 # mist climbs the foot of the rock
        fall = np.clip(1 - np.hypot(xx - MX, yy - MY) / 900, 0, 1) ** 1.4; o = screen(o, (ROCK * fall * .5)[..., None] * hexc('#86dab4'))      # moonlight on the rock faces
        return o

    def field(o, rng):
        # the lanes are board walks: planks across the way, each a little lighter or darker than the next
        midr = np.abs(U + V - 1.05) < .13; horr = (V < .15) | (V > .85)
        along_ = np.where(midr, (U - V) * 34, np.where(horr, U * 46, V * 46))
        tone = .86 + .28 * ((np.sin(np.floor(along_) * 12.9898) * 43758.5453) % 1)
        o = paint_k(o, SAND, C['wood'], 1.1, tone)
        joints = (np.abs(along_ % 1 - .5) > .43) * SAND; o = over(o, blur(joints, .25), C['wood'][0], .42)
        o = paint_k(o, TREES, C['trees'], 1.3)
        o = paint_k(o, WATER, C['water'], 1.08)
        o = screen(o, (WATER * smooth(.5, .8, fbm(64, (3, 7, 16), (.4, .35, .25))))[..., None] * hexc(C['hot']) * .34)
        stone = poly([(357, 398), (470, 390), (522, 455), (522, 482), (500, 502), (440, 528), (348, 528), (335, 470), (343, 410)], 2.5) * (1 - np.clip((SAND + TREES + WATER) * 2, 0, 1))
        o = over(o, stone, ramp(np.clip(Vs * 1.08, 0, 1), ['#040a08', '#12291f', '#3f725a', '#c4e8d2']), .72)             # our own base: old stone gone green
        o = screen(o, (FIELD * np.clip(1.15 - np.hypot(U - 1.05, V + .1) / 1.25, 0, 1))[..., None] * hexc('#2c7c5c') * .2)      # the moon lies on the field from the upper right
        o = screen(o, (GLOW[..., None] * hexc('#8ff2c8')) * .5)
        # the wall behind the field: poles with small pennants and strings of lanterns between them; long cloths on the wall in front
        cloth = canvas(); dc = ImageDraw.Draw(cloth); fold = canvas(); dfo = ImageDraw.Draw(fold); poles = canvas(); dp = ImageDraw.Draw(poles); mark = canvas(); dmk = ImageDraw.Draw(mark); lamps = []
        tops = []
        for x in range(446, 700, 36):
            y = 187 - (x - 446) * .012; dp.line(sp([(x, y), (x, y - 31)]), fill=255, width=K + 1); tops.append((x, y - 30))
            dc.polygon(sp([(x + 1, y - 30), (x + 13, y - 26.5), (x + 1, y - 22)]), fill=255)
        for a, b in zip(tops, tops[1:]):
            pts = [(a[0] + (b[0] - a[0]) * s, a[1] + 3 + (b[1] - a[1]) * s + 8 * 4 * s * (1 - s)) for s in np.linspace(0, 1, 13)]
            dp.line(sp(pts), fill=170, width=1); lamps += pts[3:-1:3]
        for x in (501, 556, 611, 666):
            dc.polygon(sp([(x - 7, 489), (x + 7, 489), (x + 7, 546), (x + 3.5, 541), (x, 547), (x - 3.5, 541), (x - 7, 546)]), fill=255); dfo.rectangle(sp([(x + 1, 489), (x + 7, 544)]), fill=255)
            dfo.rectangle(sp([(x - 7, 497), (x + 7, 499.5)]), fill=255); dfo.rectangle(sp([(x - 7, 532), (x + 7, 534.5)]), fill=255)
            for sg in (-1, 1): dmk.line(sp([(x - 4.4 * sg, 506), (x + 4.4 * sg, 526)]), fill=255, width=K + 1); dmk.line(sp([(x - 5.6 * sg, 510.5), (x - 2.2 * sg, 508.4)]), fill=255, width=K)   # the map's own sign: two crossed blades ...
            dmk.ellipse(sp([(x - 3.1, 512.9), (x + 3.1, 519.1)]), outline=255, width=K + 1)                                                    # ... in a ring
        cl = soft(cloth); o = over(o, arr(poles), '#0c0a08', .9); o = over(o, cl, C['cloth'], .96); o = over(o, arr(fold) * cl, C['cloth2'], .55); o = over(o, soft(mark, .25), '#cfe9d6', .8)
        # where the middle lane crosses the river: a ship's wheel whose spokes are blades; the Mid badge sits on its hub
        cu, cv = .508, .538; cx, cy = P(cu, cv)
        o = screen(o, (blur(disc(cx, cy, 36), 28) * FIELD)[..., None] * hexc(C['accent']) * .2)
        lightm = np.zeros((H, W), np.float32); darkm = np.zeros((H, W), np.float32)
        for a in np.linspace(0, 2 * np.pi, 9)[:-1] + .2:
            ca, sa = np.cos(a), np.sin(a); nx, ny = -sa, ca; q = lambda r, w: P(cu + r * ca + w * nx, cv + r * sa + w * ny)
            g = 1 if nx - ny > 0 else -1                                                                       # the half that faces the moon
            lightm = np.maximum(lightm, poly([q(.03, 0), q(.03, .0078 * g), q(.094, .0108 * g), q(.114, .006 * g), q(.148, 0)], .22))
            darkm = np.maximum(darkm, poly([q(.03, 0), q(.03, -.0078 * g), q(.094, -.0108 * g), q(.114, -.006 * g), q(.148, 0)], .22))
        blades = np.maximum(lightm, darkm) * FIELD; rgrad = np.clip(np.hypot(U - cu, V - cv) / .148, 0, 1)
        o = over(o, np.roll(blades, (2 * K, -2 * K), (0, 1)), '#020605', .5)                                    # their shadow, away from the moon
        o = over(o, darkm * FIELD, ramp(rgrad, ['#2f403a', '#5d7068']), .97); o = over(o, lightm * FIELD, ramp(rgrad, ['#7d928a', '#dfeae4']), .97)
        ringpts = [(cu + .09 * np.cos(a), cv + .09 * np.sin(a)) for a in np.linspace(0, 6.3, 60)]
        o = over(o, np.roll(stroke(ringpts, 4.4, .5), (2 * K, -K), (0, 1)), '#020605', .45)
        o = over(o, stroke(ringpts, 4.4, .35), ramp(np.clip(.5 + (U - cu) * 5 - (V - cv) * 4, 0, 1), ['#1e150e', '#553f2a', '#a3835a']), .98)
        o = over(o, stroke([(cu + .0935 * np.cos(a), cv + .0935 * np.sin(a)) for a in np.linspace(3.5, 6.1, 30)], .8, .3), '#e3cb9c', .55)
        hub = poly(circ(cu, cv, .027), .3) * FIELD; o = over(o, hub, '#34271a', .98); o = over(o, poly(circ(cu, cv, .012), .3) * FIELD, '#c2a56d', .92)
        studs = dots([(cu + .09 * np.cos(a), cv + .09 * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 9)[:-1] + .2], 1.25); o = over(o, studs, '#f3e6c4', .95)
        swirl = np.zeros((H, W), np.float32)
        for r_, a0, ln in ((.162, .3, 1.2), (.174, 2.5, 1.0), (.162, 3.5, 1.2), (.174, 5.6, 1.0)):
            swirl = np.maximum(swirl, stroke([(cu + r_ * np.cos(a), cv + r_ * np.sin(a)) for a in np.linspace(a0, a0 + ln, 26)], 1.0, .45))
        o = screen(o, lit(swirl, C['accent'], 2.5, 9, 1.0, .7) * .7)
        # cuts in the boards: quick crescents along the lanes
        for (u, v), a, ln in (((.36, .69), -.75, .075), ((.665, .375), -.8, .07), ((.055, .47), 1.4, .07), ((.46, .062), .1, .075), ((.6, .945), .05, .075), ((.953, .56), 1.5, .07)):
            p0 = (u - np.cos(a) * ln / 2, v - np.sin(a) * ln / 2); p2 = (u + np.cos(a) * ln / 2, v + np.sin(a) * ln / 2); pc = (u - np.sin(a) * ln * .32, v + np.cos(a) * ln * .32)
            arc = [((1 - s) ** 2 * p0[0] + 2 * s * (1 - s) * pc[0] + s * s * p2[0], (1 - s) ** 2 * p0[1] + 2 * s * (1 - s) * pc[1] + s * s * p2[1]) for s in np.linspace(0, 1, 22)]
            cut = np.maximum(stroke(arc, .8, .35), np.maximum(stroke(arc[4:18], 1.6, .4), stroke(arc[8:14], 2.4, .45)))
            o = screen(o, lit(cut, C['accent'], 2.5, 9, 1.1, .6) * .75); o = screen(o, (stroke(arc[5:17], .7, .3))[..., None] * hexc(C['hot']) * .8)
        # lantern posts beside the lanes, each with its pool of warm light on the boards
        post = canvas(); dpo = ImageDraw.Draw(post); glass = canvas(); dgl = ImageDraw.Draw(glass); pool = np.zeros((H, W), np.float32); n_posts = 0
        for u, v in ((.03, .34), (.03, .62), (.3, .025), (.62, .025), (.975, .4), (.975, .7), (.45, .975), (.72, .975), (.29, .71), (.43, .66), (.6, .41), (.74, .36)):
            x, y = P(u, v); s = .95 + .45 * v; n_posts += 1
            dpo.line(sp([(x, y), (x, y - 14 * s)]), fill=255, width=max(2, int(1.3 * s * K))); dpo.line(sp([(x, y - 14 * s), (x + 4 * s, y - 14 * s)]), fill=255, width=K)
            dpo.line(sp([(x, y - 10.5 * s), (x + 2.6 * s, y - 14 * s)]), fill=255, width=1)
            dgl.rectangle(sp([(x + 2.6 * s, y - 13.2 * s), (x + 5.6 * s, y - 8.8 * s)]), fill=255); lamps.append((x + 4.1 * s, y - 11 * s))
            pool = np.maximum(pool, poly(circ(u + .012, v, .042, 20), 3.2))
        o = screen(o, (pool * FIELD * np.clip(SAND * 1.2 + .06, 0, 1))[..., None] * hexc(C['amber']) * .3)
        o = over(o, soft(post, .25), '#0c0a08', .95)
        G = soft(glass, .25); o = screen(o, lit(G, C['amber'], 2.5, 10, 1.8, 1.2)); o = over(o, G, C['amber_hot'], .95)
        lm = canvas(); dm = ImageDraw.Draw(lm)
        for x, y in lamps[:len(lamps) - n_posts]: dm.ellipse(sp([(x - 1.2, y - 1.2), (x + 1.2, y + 1.2)]), fill=255)
        LM = arr(lm); o = screen(o, lit(LM, C['amber'], 2, 8, 2.0, 1.1)); o = screen(o, LM[..., None] * hexc(C['amber_hot']))
        # a boat with a lamp on the upper water
        wy, wx = np.nonzero((WATER > .6) & (U < .45) & (V < .5))
        if len(wx):
            bx, by = float(np.median(wx)) / K + 6, float(np.median(wy)) / K
            boat = canvas(); dbo = ImageDraw.Draw(boat); dbo.polygon(sp([(bx - 9, by - 1.5), (bx + 9, by - 1.5), (bx + 6.5, by + 2.6), (bx - 6.5, by + 2.6)]), fill=255)
            o = over(o, soft(boat, .3), '#1a120c', .96); o = over(o, soft(boat, .3) * (yy < by - .4), '#8a6a44', .8)
            o = screen(o, (disc(bx + 6, by - 4.5, 1.3) + blur(disc(bx + 6, by - 4.5, 3), 6) * 1.6)[..., None] * hexc(C['amber']))
            o = screen(o, (np.exp(-((xx - bx - 6) / 1.6) ** 2) * np.clip(1 - (yy - by - 3) / 16, 0, 1) * (yy > by + 3) * WATER)[..., None] * hexc(C['amber']) * .6)
        # her blades, thrown and left standing in the boards: a long shadow, a curved blade lit on the side of the moon, a brass guard, a wrapped grip
        lite = canvas(); dli = ImageDraw.Draw(lite); dark = canvas(); dda = ImageDraw.Draw(dark); grip = canvas(); dg = ImageDraw.Draw(grip); shade = canvas(); dsh = ImageDraw.Draw(shade); brass = canvas(); dbr = ImageDraw.Draw(brass); spots = []
        for lane, step, first in ((TOP, .23, .12), (BOT, .23, .16), (MID, .2, .1)):
            for u, v, *_ in along(lane, step)[1:]:
                if not on_lane(u, v) or np.hypot(u - cu, v - cv) < .21: continue
                x, y = P(u, v); s = 1.45 + .7 * v; lean = rng.uniform(-.3, .3); dx, dy = np.sin(lean), -np.cos(lean); nx, ny = -dy, dx; bend = rng.choice([-1, 1]) * 1.3
                cen = lambda tt: (x + dx * 11 * s * tt + nx * bend * s * np.sin(np.pi * tt * .9), y + dy * 11 * s * tt + ny * bend * s * np.sin(np.pi * tt * .9))
                wid = lambda tt: (.45 + 1.25 * tt) * s
                ts = np.linspace(0, 1, 9); mid_ = [cen(tt) for tt in ts]
                left = [(cen(tt)[0] - nx * wid(tt), cen(tt)[1] - ny * wid(tt)) for tt in ts]; right = [(cen(tt)[0] + nx * wid(tt), cen(tt)[1] + ny * wid(tt)) for tt in ts]
                dda.polygon(sp(left + mid_[::-1]), fill=255); dli.polygon(sp(mid_ + right[::-1]), fill=255); g = cen(1); e = (g[0] + dx * 5.2 * s, g[1] + dy * 5.2 * s)
                dsh.line(sp([(x, y), (x - 13 * s, y + 3.2 * s)]), fill=255, width=max(2, int(1.8 * s * K)))
                dbr.line(sp([(g[0] - nx * 3.3 * s, g[1] - ny * 3.3 * s), (g[0] + nx * 3.3 * s, g[1] + ny * 3.3 * s)]), fill=255, width=max(2, int(1.5 * s * K)))
                dbr.ellipse(sp([(e[0] - 1.25 * s, e[1] - 1.25 * s), (e[0] + 1.25 * s, e[1] + 1.25 * s)]), fill=255)
                dg.line(sp([g, e]), fill=255, width=max(2, int(1.7 * s * K))); spots.append((u, v))
        o = over(o, soft(shade, 1.1) * FIELD, '#030403', .5)
        o = screen(o, lit(dots(spots, 2.), C['accent'], 2.5, 8, .4, .25) * .35)
        o = over(o, soft(dark, .22) * FIELD, '#55695f', .98); o = over(o, soft(lite, .22) * FIELD, '#d6e2db', .98)
        o = over(o, soft(brass, .25) * FIELD, '#b8964e', .98); o = over(o, soft(grip, .25) * FIELD, C['wrap'], .98)
        o = screen(o, lit(CRYSTAL, '#ff2a2a', 4, 14, .8, .7) * .6)
        return o

    def finish(o, rng):
        o = np.nan_to_num(np.clip(o, 0, 1))
        lum = o @ np.array([.299, .587, .114], np.float32)
        bright = np.clip((lum - .62) / .38, 0, 1)[..., None] * o; o = screen(o, rgb_glow(bright, 9, .45))            # a soft bloom on what shines
        sh = np.clip(1 - lum * 2.2, 0, 1)[..., None]; hi = np.clip(lum * 1.6 - .6, 0, 1)[..., None]
        o = o * (1 - sh * .1) + hexc('#06201a') * sh * .1; o = o * (1 - hi * .06) + hexc('#fff0d8') * hi * .06        # cool shadows, warm lights
        o = np.clip((o - .5) * 1.06 + .5, 0, 1)
        vig = np.clip(1 - ((xx - VW / 2) ** 2 / (VW * .82) ** 2 + (yy - VH / 2) ** 2 / (VH * .92) ** 2), .3, 1)[..., None]
        o = np.clip(o, 0, 1) ** .96 * (.8 + .2 * vig)
        grain = np.random.default_rng(9).normal(0, .009, (H, W)).astype(np.float32)[..., None]; o = np.clip(np.nan_to_num(o + grain * (.4 + lum[..., None])), 0, 1)
        return Image.fromarray((o * 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(radius=1.2, percent=45, threshold=3))
    rng = random.Random(77)
    return finish(field(harbour(sky_and_sea(base_k(C['sky']), rng), rng), rng), rng)

def winter():
    """The winter Rift at night: the artwork under snow (the grade of make-winter-rift.py) with what the real winter
    map shows drawn onto it: the turrets along the three lanes with their fires, the inhibitors at the mouths of the
    bases, the lanes as trodden paths through the snow, the river frozen with cracks in the ice and the two pits in it,
    a cold sky with stars. The blue nexus with its beam and the red crystal are the artwork's own, so both bases match."""
    spec = importlib.util.spec_from_file_location('winter_grade', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make-winter-rift.py'))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    g = mod.grade(SRC0)
    o = arr(Image.fromarray((np.clip(g, 0, 1) * 255 + .5).astype(np.uint8)).resize((W, H), Image.LANCZOS))
    rng = random.Random(12)
    # night: the field is lit like the rest of the scene (the grade alone leaves it as bright as day)
    night = FIELD[..., None]
    o = o * (1 - night) + (o ** 1.12 * np.array([.78, .86, 1.0]) * .9) * night
    # the sky: a few stars and a faint cold glow above the clouds
    st = scatter(rng, 260, ['#ffffff', '#cfe6ff', '#9cc8ff'], .55, y1=330); o = screen(o, st * BACK[..., None] * .75)
    o = screen(o, (blur(np.clip(1 - yy / 260, 0, 1) * BACK, 40) * .22)[..., None] * hexc('#2a5aa0'))
    # the lanes: paths trodden into the snow, a little darker and greyer than the snow beside them, with ruts
    lane = blur(np.maximum.reduce([stroke(TOP, 9, 2), stroke(BOT, 9, 2), stroke(MID, 8, 2)]), 1.5)
    ruts = smooth(.55, .75, fbm(31, (2, 5, 12), (.5, .3, .2)))
    o = o * (1 - (lane * (.26 + .12 * ruts))[..., None] * np.array([1.0, .9, .72]))
    # the river: frozen, with cracks in the ice; the pits of Baron and the Dragon as dark stone rings in it
    cr = np.abs(fbm(33, (3, 6, 14), (.45, .35, .2)) - .5) < .012
    o = screen(o, (blur(cr.astype(np.float32), .35) * WATER * .35)[..., None] * hexc('#e8fbff'))
    for cu, cv in ((.33, .29), (.69, .67)):
        o = over(o, stroke(ring_uv(cu, cv, .055), 3.2, .7), '#1a2638', .85)
        o = screen(o, stroke(ring_uv(cu, cv - .006, .055), 1.0, .5)[..., None] * hexc('#9fc4e6') * .5)
    # turrets along every lane (blue side from the blue base, red side towards the red one) and the inhibitors
    def turret(u, v, fire):
        x, y = P(u, v); q = .7 + .5 * v                                       # nearer the bottom = nearer the camera
        im = canvas(); d = ImageDraw.Draw(im); d.rounded_rectangle(sp([(x - 2.6 * q, y - 9 * q), (x + 2.6 * q, y)]), radius=1.2 * q * K, fill=255)
        body = soft(im, .3)
        cap = canvas(); ImageDraw.Draw(cap).ellipse(sp([(x - 3 * q, y - 10.6 * q), (x + 3 * q, y - 8 * q)]), fill=255)
        light = canvas(); ImageDraw.Draw(light).ellipse(sp([(x - 1.5 * q, y - 13.5 * q), (x + 1.5 * q, y - 10.5 * q)]), fill=255)
        return body, soft(cap, .3), soft(light, .3), fire
    towers = []
    for lane_uv in (TOP, BOT, MID):
        pts = along(lane_uv, .004)
        n = len(pts)
        for f, fire in ((.07, '#7fd6ff'), (.2, '#ffb050'), (.34, '#ffb050'), (.66, '#ff8a3a'), (.8, '#ff8a3a'), (.93, '#ff6a4a')):
            u, v, *_ = pts[min(n - 1, int(f * n))]; towers.append(turret(u, v, fire))
    for body, cap, light, fire in towers:
        o = over(o, body, '#141b27', .95)
        o = over(o, cap, '#dfeaf8', .9)
        o = screen(o, lit(light, fire, 3, 12, 1.8, 1.2))
    # inhibitors: glowing rings where the lanes leave the bases (blue at the blue base, red at the red one)
    for lane_uv in (TOP, BOT, MID):
        pts = along(lane_uv, .004); n = len(pts)
        for f, col in ((.02, '#5cc8ff'), (.985, '#ff5a5a')):
            u, v, *_ = pts[min(n - 1, int(f * n))]
            core = stroke(ring_uv(u, v, .009, 20), 1.2, .5, field=False)
            o = screen(o, lit(core, col, 2.5, 9, 1.2, .8) * .65)
    # the blue base's beam and nexus and the red crystal: the artwork's own, a little brighter at night
    o = screen(o, lit(CRYSTAL, '#ff3a3a', 3, 12, .5, .4) * .2)
    o = screen(o, (ENERGY * np.clip(1 - FIELD, 0, 1))[..., None] * hexc('#6ad0ff') * .25)
    return o

THEMES = (('winter', winter), ('bloodmoon', blood_moon), ('highnoon', high_noon), ('katarina', katarina))
WANT = set(sys.argv[3:])
for name, fn in THEMES:
    if WANT and name not in WANT: continue
    o = fn()
    if isinstance(o, Image.Image): im = o                      # a theme that does its own finish
    else:
        o = np.clip(o, 0, 1)
        vig = np.clip(1 - ((xx - VW / 2) ** 2 / (VW * .8) ** 2 + (yy - VH / 2) ** 2 / (VH * .9) ** 2), .3, 1)[..., None]
        im = Image.fromarray((np.clip(o, 0, 1) ** .95 * (.8 + .2 * vig) * 255).astype(np.uint8)).filter(ImageFilter.UnsharpMask(radius=1.2, percent=40, threshold=3))
    out = f'{sys.argv[2].rstrip("/")}/rift-{name}.jpg'
    im.resize((1920, 1080), Image.LANCZOS).save(out, 'JPEG', quality=86, optimize=True, progressive=True)
    print(out)
