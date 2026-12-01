# Builds LeagueSlots' own roll sound for the champion reel, entirely from mathematics: no recording and no part
# of any other sound is used. A ratchet ticks ever more slowly (one tick per card on the reel), then a pause, then
# a deep boom as the reveal. The tick times are the reel's timeline (public/js/reel.js), so picture and sound fit.
#
# Usage (needs numpy):  python3 scripts/make-roll-sound.py out.wav
#   then:               ffmpeg -i out.wav -codec:a libmp3lame -q:a 3 public/assets/sounds/champion-roll.mp3
import sys
import wave
import numpy as np

SR = 44100
N = 357651          # 8.11 s
REVEAL = 6.0647     # the reveal starts here (public/js/sound.js lines the sound up on this moment)
rng = np.random.default_rng(20261201)

# --- the reel's timeline (same formula as public/js/reel.js) ---
FIRST_TICK = 0.07
LATE_TICKS = [2.123, 2.275, 2.414, 2.566, 2.717, 2.891, 3.054, 3.206, 3.45, 3.741, 4.078, 4.526, 5.125]
EARLY_GAPS = 22
r = 2.3 ** (1 / (EARLY_GAPS - 1))
a = (LATE_TICKS[0] - FIRST_TICK) * (r - 1) / (r ** EARLY_GAPS - 1)
TICKS = [FIRST_TICK + a * (r ** k - 1) / (r - 1) for k in range(EARLY_GAPS)] + LATE_TICKS


def noise(n):
    return rng.normal(0, 1, n)


def band(x, lo, hi):
    """Keeps the frequencies between lo and hi (soft edges)."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = 1 / (1 + (lo / np.maximum(f, 1e-6)) ** 8) / (1 + (f / hi) ** 8)
    return np.fft.irfft(np.fft.rfft(x) * g, len(x))


def unit(x):
    return x / np.sqrt((x ** 2).mean())


def steady(x, window=0.08):
    """Evens out the loudness of x over time, so a loudness curve can be laid over it."""
    w = int(window * SR)
    c = np.cumsum(np.concatenate([[0], x ** 2]))
    i = np.arange(len(x))
    lo = np.maximum(0, i - w // 2)
    hi = np.minimum(len(x), i + w // 2)
    return x / np.sqrt(np.maximum((c[hi] - c[lo]) / (hi - lo), 1e-12))


# ---------------------------------------------------------------------------------------------------------------
# The ratchet
# ---------------------------------------------------------------------------------------------------------------
# What a small metal pawl sounds like: a short scrape of noise that rings in a few narrow bands.
RING = [(800, 160, 0.4), (1300, 260, 0.72), (1750, 300, 0.42), (2100, 400, 0.3), (3050, 280, 1.22), (3320, 240, 1.03),
        (4120, 320, 0.87), (4620, 320, 0.85), (5600, 520, 0.72), (6600, 480, 0.84), (7600, 650, 0.64), (9600, 1300, 0.55)]


def click(length=0.0052):
    n = int(0.03 * SR)
    t = np.arange(n) / SR
    f = np.fft.rfftfreq(n, 1 / SR)
    shape = np.zeros(len(f))
    for f0, width, amp in RING:
        f0 *= 1 + rng.normal(0, 0.006)
        shape += amp * (1 + rng.normal(0, 0.12)) / (1 + ((f - f0) / (0.7 * width)) ** 2)
    shape *= 1 / (1 + (500 / np.maximum(f, 1)) ** 4)
    x = np.fft.irfft(np.fft.rfft(noise(n)) * shape, n)
    env = np.minimum(1, t / 0.0004) * np.where(t < length, np.exp(-t / 0.011), np.exp(-length / 0.011) * np.exp(-(t - length) / 0.0013))
    x *= env
    return x / np.abs(x).max()


dry = np.zeros((N, 2))
ROOM = 0.012    # how much of a room the clicks ring in
WHIRR = 0.15    # how loud the fine teeth are


def put(x, at, level, pan=0.0):
    i = int(round(at * SR))
    if i < 0 or i >= N:
        return
    n = min(len(x), N - i)
    dry[i:i + n, 0] += x[:n] * level * (1 - pan)
    dry[i:i + n, 1] += x[:n] * level * (1 + pan)


# One tick is a small burst of clicks, like a pawl running over a few teeth: (seconds from the tick, level).
PAWL = [(-0.030, 0.6), (-0.020, 0.5), (-0.006, 0.4), (0.0, 1.0), (0.029, 0.82), (0.068, 0.72), (0.086, 0.36), (0.106, 0.32)]

for T in TICKS:
    strength = 0.5 * (1 + rng.normal(0, 0.1)) * np.interp(T, [0.07, 0.2, 2.0, 2.7], [0.7, 0.95, 0.95, 1.06])
    for off, level in PAWL:
        main = off == 0
        at = T + off + (-0.0015 if main else rng.normal(0, 0.003))
        lv = strength * level * (1 if main else min(np.exp(rng.normal(0, 0.2)), 0.86 / level))
        put(click(rng.uniform(0.005, 0.0065)), at, lv, rng.normal(0, 0.07))
        put(click(0.002), at + rng.uniform(0.0095, 0.012), lv * 0.3, rng.normal(0, 0.07))   # a small bounce

# The push that sets the wheel going: a short zip of fine teeth right at the start.
put(click(0.003), 0.014, 0.1)
at = 0.165
while at < 0.5:
    bell = np.exp(-((at - 0.31) / 0.095) ** 2)
    put(click(rng.uniform(0.002, 0.004)), at, 0.3 * bell * np.exp(rng.normal(0, 0.2)), rng.normal(0, 0.08))
    at += rng.uniform(0.003, 0.0055)

# While the wheel is fast, its fine teeth whirr softly between the ticks; the whirr thins out as it slows down.
at = 0.44
while at < 2.5:
    slow = np.interp(at, [0.44, 2.5], [1.0, 2.6])
    put(click(rng.uniform(0.002, 0.004)), at, WHIRR * np.interp(at, [0.44, 1.5, 2.5], [1.0, 0.9, 0.0]) * np.exp(rng.normal(0, 0.25)), rng.normal(0, 0.08))
    at += rng.uniform(0.003, 0.006) * slow

# A small room around it: every click leaves a short tail.
tail = int(0.22 * SR)
tt = np.arange(tail) / SR
room = np.zeros((N, 2))
shared = unit(band(noise(tail), 1500, 9000))
D = np.fft.rfft(dry.mean(1), N + tail)
for ch in (0, 1):
    ir = (0.95 * shared + 0.14 * unit(band(noise(tail), 1500, 9000))) * np.exp(-tt / 0.028) * ROOM
    ir[: int(0.002 * SR)] = 0
    room[:, ch] = np.fft.irfft(D * np.fft.rfft(ir, N + tail), N + tail)[:N]
out = dry + room

# The push itself: a short, low shove as the wheel is set going.
n = int(1.0 * SR)
tp = np.arange(n) / SR
shove = sum(np.sin(2 * np.pi * f0 * tp + rng.uniform(0, 2 * np.pi)) for f0 in (57, 62.5, 69, 74.5, 81))
shove = steady(np.sqrt(0.7) * unit(shove) + np.sqrt(0.3) * unit(band(noise(n), 50, 95)), 0.05)
shove *= np.interp(tp, [0, .04, .08, .12, .17, .21, .23, .26, .32, .42, .62, .8], [0, .16, .5, .42, .75, 1, .9, .3, .26, .12, .04, 0])
i = int(0.185 * SR)
out[i:i + n] += (0.2 * shove)[:, None]

# ---------------------------------------------------------------------------------------------------------------
# The reveal: a latch clicks, a breath of quiet, then a deep boom that swells and rolls out
# ---------------------------------------------------------------------------------------------------------------
i0 = int(round(REVEAL * SR))
m = N - i0
t = np.arange(m) / SR

# loudness over time (1 = loudest)
LOUD_T = [0, .12, .15, .17, .195, .22, .245, .27, .30, .36, .43, .50, .60, .70, .80, .90, .97, 1.03, 1.12, 1.22, 1.32, 1.42, 1.52, 1.65, 1.80, 1.95, 2.04]
LOUD = [.08, .085, .22, .5, .85, 1.08, 1.08, .72, .54, .42, .49, .47, .45, .50, .51, .48, .41, .30, .28, .20, .155, .10, .07, .037, .018, .006, 0]
loud = np.interp(t, LOUD_T, LOUD) * (1 + 0.05 * np.sin(2 * np.pi * 1.9 * t + 0.6))

# how the energy is spread over the frequency bands in each phase, and how wide each band sits in stereo
BANDS = [(22, 60), (60, 120), (120, 200), (200, 500), (500, 1000), (1000, 2000), (2000, 4000), (4000, 8000), (8000, 14000)]
WIDTH = [0.62, 0.5, 0.6, 0.62, 0.72, 0.55, 0.45, 0.38, 0.3]
PHASE_T = [0, .12, .19, .40, .56, 1.10, 1.45]
PHASES = {
    'quiet':   [.62, .08, .05, .05, .03, .05, .05, .07, 0],
    'boom':    [.43, .235, .11, .066, .038, .032, .05, .048, .006],
    'sustain': [.16, .37, .19, .12, .085, .055, .02, .012, .001],
    'out':     [.20, .40, .20, .12, .055, .02, .004, .001, 0],
}
ORDER = ['quiet', 'quiet', 'boom', 'boom', 'sustain', 'sustain', 'out']
TONES = [(29, 36.5, 44, 52.5), (66, 78, 91, 108), (127, 148, 171)]  # the boom's own low notes


def carrier(b, tones=True):
    lo, hi = BANDS[b]
    x = unit(band(noise(m), lo, hi))
    if tones and b < len(TONES):
        s = sum(np.sin(2 * np.pi * f * (1 + rng.normal(0, 0.004)) * t + rng.uniform(0, 2 * np.pi)) for f in TONES[b])
        x = np.sqrt(0.45) * x + np.sqrt(0.55) * unit(s)
    return steady(x, 0.09 if b == 0 else 0.06)


mid = np.zeros(m)
side = np.zeros(m)
for b in range(len(BANDS)):
    share = np.interp(t, PHASE_T, [PHASES[p][b] for p in ORDER])
    g = np.sqrt(share) * loud
    mid += g * carrier(b)
    side += g * WIDTH[b] * carrier(b, tones=False)

# the punch at the front of the boom: a low note that drops
tb = np.maximum(t - 0.16, 0)
punch = np.sin(2 * np.pi * (40 * tb + (95 - 40) * 0.07 * (1 - np.exp(-tb / 0.07)))) * np.exp(-tb / 0.11) * np.minimum(1, tb / 0.012)
mid += 0.45 * punch

# level: about −13 dBFS over the first second, as loud as a full-scale hit may be
seg = slice(int(0.035 * SR), int(0.935 * SR))
gain = 10 ** (-13.2 / 20) / np.sqrt((mid[seg] ** 2).mean())
out[i0:, 0] += gain * (mid + side)
out[i0:, 1] += gain * (mid - side)

# the latch that lets go, right on the reveal
latch = click(0.004)
for ch in (0, 1):
    n = len(latch)
    out[i0:i0 + n, ch] += 0.27 * latch
    out[i0:i0 + tail, ch] += 0.27 * 0.6 * np.convolve(latch, (0.95 * shared * np.exp(-tt / 0.028) * ROOM))[:tail]

# soft limit instead of clipping, short fades at both ends
knee, top = 0.82, 0.97
over = np.abs(out) > knee
out = np.where(over, np.sign(out) * (knee + (top - knee) * np.tanh((np.abs(out) - knee) / (top - knee))), out)
fade = int(0.012 * SR)
out[:fade] *= np.linspace(0, 1, fade)[:, None]
out[-fade:] *= np.linspace(1, 0, fade)[:, None]

pcm = np.clip(np.round(out * 32767 + rng.uniform(-0.5, 0.5, out.shape)), -32768, 32767).astype('<i2')
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print(sys.argv[1], f'{N / SR:.3f} s', len(TICKS), 'ticks')
