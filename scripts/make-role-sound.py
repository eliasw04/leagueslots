# Builds the sounds of the role roulette, entirely from mathematics like the champion reel's roll sound
# (scripts/make-roll-sound.py): the same ratchet, and a short deep hit for the moment the role locks in.
# No recording and no part of any other sound is used.
#
# The file is a strip of single sounds that the page plays one at a time (public/js/sound.js, ROLE):
#   six ratchet ticks, one per slot of 0.34 s, each with its main click 0.045 s into the slot,
#   then the hit, 1.3 s long.
#
# Usage (needs numpy):  python3 scripts/make-role-sound.py out.wav
#   then:               ffmpeg -i out.wav -codec:a libmp3lame -q:a 3 public/assets/sounds/role-roll.mp3
import sys
import wave
import numpy as np

SR = 44100
FIRST = 0.05     # the first slot starts here
SLOT = 0.34
TICKS = 6
LEAD = 0.045     # from the start of a slot to its main click
HIT_AT = FIRST + TICKS * SLOT + 0.06
HIT_LEN = 1.3
N = int(round((HIT_AT + HIT_LEN + 0.05) * SR))
rng = np.random.default_rng(20261202)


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
# The ratchet (the same small metal pawl as in make-roll-sound.py)
# ---------------------------------------------------------------------------------------------------------------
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


def put(x, at, level, pan=0.0):
    i = int(round(at * SR))
    n = min(len(x), N - i)
    dry[i:i + n, 0] += x[:n] * level * (1 - pan)
    dry[i:i + n, 1] += x[:n] * level * (1 + pan)


# One tick is a small burst of clicks, like a pawl running over a few teeth: (seconds from the tick, level).
# The roulette's wheel is smaller than the reel's, so the burst is shorter; the first tick starts on its main
# click, which the page uses to line the sounds up.
PAWL = [(-0.026, 0.5), (-0.012, 0.42), (0.0, 1.0), (0.027, 0.78), (0.058, 0.55), (0.081, 0.3)]

for k in range(TICKS):
    T = FIRST + k * SLOT + LEAD
    for off, level in PAWL:
        main = off == 0
        if k == 0 and off < 0:
            continue
        at = T + off + (0 if main else rng.normal(0, 0.0025))
        lv = 0.5 * level * (1 if main else min(np.exp(rng.normal(0, 0.18)), 0.86 / level))
        put(click(rng.uniform(0.005, 0.0065)), at, lv, rng.normal(0, 0.07))
        put(click(0.002), at + rng.uniform(0.0095, 0.012), lv * 0.3, rng.normal(0, 0.07))   # a small bounce

# A small room around it: every click leaves a short tail.
ROOM = 0.012
tail = int(0.22 * SR)
tt = np.arange(tail) / SR
shared = unit(band(noise(tail), 1500, 9000))
room = np.zeros((N, 2))
D = np.fft.rfft(dry.mean(1), N + tail)
for ch in (0, 1):
    ir = (0.95 * shared + 0.14 * unit(band(noise(tail), 1500, 9000))) * np.exp(-tt / 0.028) * ROOM
    ir[: int(0.002 * SR)] = 0
    room[:, ch] = np.fft.irfft(D * np.fft.rfft(ir, N + tail), N + tail)[:N]
out = dry + room
# every tick ends inside its slot
for k in range(TICKS):
    a, b = int((FIRST + (k + 1) * SLOT - 0.03) * SR), int((FIRST + (k + 1) * SLOT) * SR)
    out[a:b] *= np.linspace(1, 0, b - a)[:, None]
out[int(HIT_AT * SR) - int(0.06 * SR):int(HIT_AT * SR)] = 0

# ---------------------------------------------------------------------------------------------------------------
# The hit: the role locks in. A latch, and at once a deep, short boom (the reel's reveal is its big brother).
# ---------------------------------------------------------------------------------------------------------------
i0 = int(round(HIT_AT * SR))
m = int(HIT_LEN * SR)
t = np.arange(m) / SR
loud = np.interp(t, [0, .004, .03, .08, .16, .30, .50, .80, 1.10, 1.26], [0, .7, 1.0, .9, .5, .3, .17, .07, .015, 0])
BANDS = [(22, 60), (60, 120), (120, 200), (200, 500), (500, 1000), (1000, 2000), (2000, 4000), (4000, 8000), (8000, 14000)]
WIDTH = [0.55, 0.5, 0.6, 0.62, 0.7, 0.55, 0.45, 0.38, 0.3]
BOOM = [.36, .27, .13, .075, .045, .035, .045, .04, .005]
OUT = [.22, .40, .20, .11, .05, .015, .004, .001, 0]
TONES = [(33, 41, 49.5, 58), (72, 86, 99, 117), (133, 156, 178)]  # its own low notes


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
    share = np.interp(t, [0, .18, .6], [BOOM[b], BOOM[b], OUT[b]])
    g = np.sqrt(share) * loud
    mid += g * carrier(b)
    side += g * WIDTH[b] * carrier(b, tones=False)
# the punch: a low note that drops
punch = np.sin(2 * np.pi * (46 * t + (118 - 46) * 0.05 * (1 - np.exp(-t / 0.05)))) * np.exp(-t / 0.1) * np.minimum(1, t / 0.004)
mid += 0.6 * punch
seg = slice(int(0.01 * SR), int(0.30 * SR))
gain = 10 ** (-11.5 / 20) / np.sqrt((mid[seg] ** 2).mean())
out[i0:i0 + m, 0] += gain * (mid + side)
out[i0:i0 + m, 1] += gain * (mid - side)
latch = click(0.004)
out[i0:i0 + len(latch)] += (0.42 * latch)[:, None]

# soft limit instead of clipping
knee, top = 0.8, 0.92
over = np.abs(out) > knee
out = np.where(over, np.sign(out) * (knee + (top - knee) * np.tanh((np.abs(out) - knee) / (top - knee))), out)

pcm = np.clip(np.round(out * 32767 + rng.uniform(-0.5, 0.5, out.shape)), -32768, 32767).astype('<i2')
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
mono = np.abs(out.mean(1))
first = np.argmax(mono > 0.25 * mono[: int(0.3 * SR)].max()) / SR
print(sys.argv[1], f'{N / SR:.3f} s | first main click heard at {first:.4f} s | hit at {HIT_AT:.3f} s')
