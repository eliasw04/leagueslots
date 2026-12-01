# Builds the winter stage: an aerial picture of the real winter map, laid in perspective on the top of the floating
# island of the stage artwork. The walls, the cliffs, the sky and the crystal of the red base stay from the artwork
# (in its winter grade, with its snow tinted like the snow on the field); the field with its lanes, jungle and bases, the blue nexus included, is the real map.
#
# Usage (needs numpy and Pillow):
#   python3 scripts/make-winter-rift.py map-south.png winter-base.jpg      # the artwork under snow: the surroundings
#   python3 scripts/make-winter-stage.py winter-base.jpg winter-map.png public/assets/rift/rift-winter.jpg
# where winter-map.png is the aerial picture (see public/assets/rift/SOURCE.md). Then raise the ?v= of the picture
# in public/js/stage.js (ART).
#
# The script also prints where the lanes, the jungle and the role badges end up on the stage: that is the WINTER
# geometry in public/js/positions.js. With another picture of the map, measure REAL (and, if the camera is another
# one, the lanes) anew, run the script and copy the printed geometry over.
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

base_path, real_path, out_path = sys.argv[1:4]
K = 1.25                             # the stage picture is 1600×900; coordinates on the artwork are in its 1280×720
W, H = int(1280 * K), int(720 * K)
SS = 2                               # the warp is rendered at twice that and scaled down, so nothing shimmers

# ---------------------------------------------------------------------------------------------------------------
# Measured by hand
# ---------------------------------------------------------------------------------------------------------------
# The field in the aerial picture (pixels of the 3840×2160 picture): its four corners, as if its wall had no cut
# corners (top left, top right, bottom right, bottom left) ...
REAL = [[920, 97], [2962, 70], [3362, 2035], [449, 2045]]
# ... and where they belong on the island of the artwork (inside its walls).
ART = [[408, 197], [835, 196], [885, 472], [324, 478]]
# The top of the island in the artwork: what the real map covers. Along the bottom it runs over the painted wall top
# to the outer edge of the island, so the wall of the real map is the rim there (the painted one is pale snow).
SURFACE = [[440, 197], [700, 195], [838, 196], [842, 236], [878, 432], [877, 458], [866, 476], [700, 481], [520, 484], [432, 487], [336, 488], [350, 400], [396, 240], [420, 208]]
# What stays from the artwork inside that: the crystal of the red base.
KEEP = [[[786, 190], [788, 212], [800, 221], [822, 221], [836, 212], [838, 190]]]
# The wall around the real field (its corners at the top left and bottom right are cut); along the bottom the wall
# itself is part of it. In the picture's pixels.
FIELD = [[1140, 95], [2962, 70], [3010, 440], [3140, 770], [3245, 1459], [3215, 1640], [3100, 1800], [2930, 1990], [2890, 2085], [2000, 2105], [505, 2125], [575, 1650], [650, 1210], [700, 1000], [880, 260]]
# The painted tower under the blue corner of the island (it carries the corner; the real base is on top). It is
# taken back into the dark: as pale snow it looked like a piece cut out next to the real map.
TOWER = [[282, 404], [346, 404], [340, 480], [452, 480], [452, 566], [282, 566]]
TOWER_TINT = [0.26, 0.3, 0.34]
# The nexus of the blue base in the picture.
NEXUS = [720, 1810]
BEAM_TOP = 196                       # above this line of the artwork the painted beam of light goes on
# The middle of the lanes from the blue base to the red one, the two jungle areas between them, and the places of
# the role badges. In the picture's pixels.
LANES = {
    'TOP': [[800, 1230], [850, 900], [925, 520], [985, 330], [1090, 215], [1300, 180], [1950, 165], [2400, 150]],
    'MIDDLE': [[1330, 1310], [1560, 1140], [1950, 870], [2190, 680], [2420, 500]],
    'BOTTOM': [[1450, 1900], [2000, 1905], [2700, 1895], [2940, 1840], [3070, 1700], [3090, 1450], [3030, 1150], [2975, 850], [2945, 600]],
}
JUNGLE = [
    [[980, 1120], [1010, 700], [1060, 420], [1180, 290], [1500, 270], [2250, 250], [2330, 420], [2300, 500], [2120, 610], [1880, 790], [1620, 980], [1420, 1130], [1250, 1180]],
    [[1500, 1290], [1700, 1150], [1980, 950], [2260, 740], [2470, 600], [2850, 640], [2870, 900], [2930, 1200], [2970, 1500], [2920, 1700], [2700, 1790], [2000, 1800], [1560, 1790], [1500, 1740], [1470, 1400]],
]
BADGES = {'TOP': [1040, 270], 'JUNGLE': [1330, 760], 'MIDDLE': [1950, 870], 'UTILITY': [2480, 1900], 'BOTTOM': [3040, 1760]}
# The grade of the field, so it sits in the night scene: less blue glare, a touch more contrast.
SATURATION, CONTRAST, LIFT, EDGE_SHADOW = 0.74, 1.08, -0.025, 0.34
SURROUND_SNOW = 0.9                 # the snow of the surroundings, compared with the snow on the field (1 = as bright)


def homography(src, dst):
    """3×3 matrix that takes src points to dst points."""
    A = []; b = []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    h = np.linalg.solve(np.array(A, float), np.array(b, float))
    return np.append(h, 1).reshape(3, 3)


to_art = homography(REAL, ART)


def art(p):
    """A point of the aerial picture → where it is on the artwork."""
    v = to_art @ np.array([p[0], p[1], 1.0])
    return (v[0] / v[2], v[1] / v[2])


def mask(polys, blur, cut=()):
    m = Image.new('L', (W * 2, H * 2), 0); d = ImageDraw.Draw(m)
    for p in polys: d.polygon([(x * K * 2, y * K * 2) for x, y in p], fill=255)
    for p in cut: d.polygon([(x * K * 2, y * K * 2) for x, y in p], fill=0)
    return m.resize((W, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(blur * K))


# --- the real map in the perspective of the island (PIL wants the map from output pixels to input pixels) ---
real = Image.open(real_path).convert('RGB')
Hinv = homography([(x * K * SS, y * K * SS) for x, y in ART], REAL)
coeffs = (Hinv / Hinv[2, 2]).flatten()[:8]
warped = real.transform((W * SS, H * SS), Image.PERSPECTIVE, tuple(coeffs), Image.BICUBIC).resize((W, H), Image.LANCZOS)

base = Image.open(base_path).convert('RGB').resize((W, H), Image.LANCZOS)
surface = mask([SURFACE], 0.8, KEEP)

# --- its grade ---
a = np.asarray(warped).astype(np.float32) / 255
L = (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2])[..., None]
warm = np.clip((a[..., 0] - a[..., 2]) * 3, 0, 1)[..., None]            # torches and fires keep their colour
g = L + (a - L) * (SATURATION + (1.15 - SATURATION) * warm)
g = np.clip((g - 0.42) * CONTRAST + 0.42 + LIFT, 0, 1)
# the walls of the island cast a soft shadow on the edge of the field
edge = np.asarray(mask([SURFACE], 5.5)).astype(np.float32) / 255
shade = 1 - EDGE_SHADOW * (1 - np.clip((edge - 0.5) * 2, 0, 1)) ** 1.5
g = g * shade[..., None]
# what lies outside the wall of the real field (beyond its cut corners) is rock in the dark
inside = np.asarray(mask([[art(p) for p in FIELD]], 1.6)).astype(np.float32)[..., None] / 255
rock = (g.mean(-1, keepdims=True) * 0.34) * np.array([0.8, 0.9, 1.05], np.float32)
g = g * inside + rock * (1 - inside)
warped = Image.fromarray((g * 255 + 0.5).astype(np.uint8))

# --- the surroundings take the colours of the field ---
# The artwork under snow is white, the real map is a blue night: next to it the white wall tops and the tower look
# cut out. So the snow of the surroundings gets the colour the snow has on the field (measured, not guessed): the
# brighter a spot (the more snow), the more; dark rock stays as it is, and so does the red of the crystal.
b0 = np.asarray(base).astype(np.float32) / 255
Lb = 0.299 * b0[..., 0] + 0.587 * b0[..., 1] + 0.114 * b0[..., 2]
on = (np.asarray(surface).astype(np.float32) / 255 > 0.95) & (inside[..., 0] > 0.95)
Lf = 0.299 * g[..., 0] + 0.587 * g[..., 1] + 0.114 * g[..., 2]
field_snow = g[on & (Lf > np.percentile(Lf[on], 85))].mean(0)            # the snow on the field
base_snow = b0[(Lb > 0.72) & ~on].mean(0)                                 # the snow on the walls
tint = np.clip(field_snow / base_snow * SURROUND_SNOW, 0, 1.05)
snowy = np.clip((Lb - 0.16) / (0.56 - 0.16), 0, 1)
snowy = (snowy * snowy * (3 - 2 * snowy))[..., None]
red = np.clip((b0[..., 0] - np.maximum(b0[..., 1], b0[..., 2])) * 5, 0, 1)[..., None]
b0 = b0 * (1 - snowy * (1 - red)) + b0 * tint * snowy * (1 - red)
print('snow on the field', np.round(field_snow, 2), '| snow on the walls', np.round(base_snow, 2), '| tint', np.round(tint, 2), file=sys.stderr)

# --- the painted tower under the corner stands in the dark, so the real base carries the eye ---
dim = np.asarray(mask([TOWER], 3)).astype(np.float32)[..., None] / 255
base = Image.fromarray((np.clip(b0 * (1 - dim) + b0 * np.array(TOWER_TINT, np.float32) * dim, 0, 1) * 255 + 0.5).astype(np.uint8))
out = Image.composite(warped, base, surface)

# --- the real nexus of the blue base glows, and the beam of light of the artwork rises from it ---
nx, ny = (v * K for v in art(NEXUS))
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
on_field = np.asarray(surface).astype(np.float32)[..., None] / 255
r2 = ((xx - nx) / (19 * K)) ** 2 + ((yy - ny) / (10 * K)) ** 2          # flat on the ground: wider than high
light = (np.exp(-r2 * 1.6) * 0.5 + np.exp(-r2 * 9) * 0.5)[..., None]
# The painted beam goes on above the island; over the field it is drawn anew, from the nexus up to where the
# painted one takes over (found in the artwork: the brightest blue column just above the island).
b0 = np.asarray(base).astype(np.float32) / 255
top = int(BEAM_TOP * K)
row = b0[top - int(6 * K):top, int(nx - 30 * K):int(nx + 30 * K)].mean(0)
bx = int(nx - 30 * K) + float(np.argmax(row[:, 2] - row[:, 0] * 0.5))
t = np.clip((ny - yy) / max(1.0, ny - top), 0, 1)                         # 0 at the nexus, 1 at the top of the island
cx = nx + (bx - nx) * t
column = ((yy <= ny) & (yy >= top - 2 * K)).astype(np.float32)
d = (xx - cx) / K
beam = (np.exp(-(d / 1.5) ** 2) * 0.62 + np.exp(-(d / 5.5) ** 2) * 0.2) * (0.95 - 0.3 * t) * column
light = np.clip(light + beam[..., None], 0, 1) * on_field
o = np.asarray(out).astype(np.float32) / 255
o = 1 - (1 - o) * (1 - light * np.array([0.6, 0.92, 1.0], np.float32))   # screen: light is added, nothing is covered
out = Image.fromarray((np.clip(o, 0, 1) * 255 + 0.5).astype(np.uint8))

out.save(out_path, 'JPEG', quality=84, optimize=True, progressive=True)
print(out_path, out.size)

# --- the geometry for public/js/positions.js (WINTER): badges in % of the artwork, paths in artwork pixels / 8 ---
u = lambda p: f'{art(p)[0] / 8:.1f} {art(p)[1] / 8:.1f}'
print('\nconst WINTER = {\n  ANCHOR: {')
for k in ('TOP', 'JUNGLE', 'MIDDLE', 'UTILITY', 'BOTTOM'):
    print(f'    {k}: [{round(art(BADGES[k])[0] / 12.8, 1)}, {round(art(BADGES[k])[1] / 7.2, 1)}],')
print('  },\n  LANE: {')
for k in ('TOP', 'MIDDLE', 'BOTTOM', 'UTILITY'):
    print(f"    {k}: 'M" + ' L'.join(u(p) for p in LANES['BOTTOM' if k == 'UTILITY' else k]) + "',")
print('  },\n  JUNGLE_GROUND: [')
for poly in JUNGLE:
    print("    'M" + ' L'.join(u(p) for p in poly) + " Z',")
print('  ],\n  laneWidth: 4.2,\n};')
