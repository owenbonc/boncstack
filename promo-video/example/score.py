# /// script
# dependencies = ["numpy", "scipy", "soundfile"]
# ///
"""The film's sound: assets/audio/jazz.mp3 cut to the picture, and the effects placed on it. Run with `uv run score.py`."""
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, sosfilt

SR, LEN = 48000, 87.0
N = int(SR * LEN)
BEAT, FIRST = 0.6, 0.02  # the track is 100 BPM (felt as 200, swung) and its first beat is at 0.02 s
SLOW = 1.2               # film.js is written on a 0.5 s beat and played at 5/6 speed
rng = np.random.default_rng(7)
HERE = Path(__file__).parent / "assets/audio"
music, fx = np.zeros((N, 2)), np.zeros((N, 2))
time = np.arange(N) / SR
def filt(x, f, kind="low", order=2):
    return sosfilt(butter(order, f, kind, fs=SR, output="sos"), x, axis=0)
def read(path):
    x, sr = sf.read(path, always_2d=True)
    if sr != SR:
        i = np.arange(0, len(x), sr / SR); x = np.stack([np.interp(i, np.arange(len(x)), x[:, c]) for c in (0, -1)], 1)
    return x[:, [0, -1]]

# ---- the music ----
# The recording plays start to finish with one edit: the four bars before beat 72 come round again. The band
# plays the same four bars either side of it, so the join is the recording's own. Beats below count the edited track, and beat b falls on film beat
# b - 21. Its last break falls as "other" is deleted, the band comes in on "you'll want to use", and the band stops for
# the track's own sparse outro on 123, just before "Ceteris is" comes back. From there it slows down, evenly, to 80% by
# its last hit.
track = read(HERE / "jazz.mp3")
LEAD, SHIFT, SLOWS, HITS = 0.012, 21, 145, 159.83  # 12 ms ahead of the attack
AGAIN, FROM = 16, 72
cut, back, f = int((FROM * BEAT + FIRST - LEAD) * SR), int(AGAIN * BEAT * SR), int(0.03 * SR)
fade = np.linspace(0, 1, f)[:, None]
track = np.concatenate([track[:cut - f], track[cut - f:cut] * (1 - fade) + track[cut - back - f:cut - back] * fade, track[cut - back:]])
span, r = (HITS - SLOWS) * BEAT, 0.2
def outro(b):  # where the slowed track beat b lands, in film beats
    return SLOWS - SHIFT - (HITS - SLOWS) / r * np.log(1 - r * (b - SLOWS) / (HITS - SLOWS))
LOGO, LAST = outro(154), outro(HITS)
a, s = int(((SLOWS - SHIFT) * BEAT - LEAD) * SR), int((SLOWS * BEAT + FIRST - LEAD) * SR)
music[:a] = track[s - a:s]
# Overlap-add at a changing speed: each 43 ms window is taken where it best continues the one before it.
W, H, FIND = 2048, 1024, 480
win, src, out = np.hanning(W + 1)[:W, None], float(s), np.zeros((N - a + 3 * W, 2))
mono, at = np.pad(track.mean(1), (0, 6 * W)), s
track = np.pad(track, ((0, 6 * W), (0, 0)))
out[:H] = track[s:s + H] * (1 - win[:H])
for o in range(0, N - a, H):
    if o:
        want, lo = mono[at + H:at + H + W], int(src) - FIND
        room = np.lib.stride_tricks.sliding_window_view(mono[lo:lo + 2 * FIND + W], W)
        at = lo + int(np.argmax(room @ want / (np.linalg.norm(room, axis=1) + 1e-6)))
    out[o:o + W] += track[at:at + W] * win
    src += H * (1 - r * min(1, (src - s) / (span * SR)))
    if src > len(track) - 4 * W: break
music[a:] = out[:N - a]
def ride(points): return np.interp(time, [b * BEAT for b, _ in points], [v for _, v in points])[:, None]
door = filt(music, 420, "low", 4)                                                          # the band behind a door for the lock, until the figure
shut = ride([(91.6, 0), (93, 1), (98.95, 1), (98.97, 0)])
music = music * (1 - shut) + door * shut * 1.05

# The way out: the band eases down before it stops, its last chord rings over the gap in a hall. The
# hall keeps opening, so the last hit rings on instead of stopping.
music *= ride([(108, 1), (123, 0.76), (124.5, 1)])
t = np.arange(int(5 * SR)) / SR
hall = filt(filt(rng.normal(size=(len(t), 2)), 5200), 160, "high") * np.exp(-t / 0.75)[:, None] * np.minimum(1, t / 0.02)[:, None]
hall /= np.sqrt((hall ** 2).sum(0))
send = music * ride([(119, 0), (123, 1), (124, 0.4), (LAST - 0.5, 0.7), (LAST, 1)])
music += np.stack([fftconvolve(send[:, c], hall[:, c])[:N] for c in (0, 1)], 1) * 0.5

# ---- the effects, on film.js's clock ----
def load(n):
    x = read(HERE / "sfx" / f"{n}.mp3")
    return x / np.abs(x).max()
HIT = {"click": 0.05, "key-press": 0.07, "whoosh-short": 0.16, "whoosh": 0.16, "impact-bass-1": 0.05, "riser": 3.98}
S = {n: load(n) for n in HIT}
def hit(n, t, gain, rate=1.0, cut=None):  # its transient lands on t
    x, at, t = S[n], HIT[n], t * SLOW
    if rate != 1: x = np.stack([np.interp(np.arange(0, len(x), rate), np.arange(len(x)), x[:, c]) for c in (0, 1)], 1); at /= rate
    lead = int((at - t) * SR)
    if lead > 0: x, at = x[lead:], t
    if cut: n_ = int((at + cut) * SR); x = x[:n_] * np.minimum(1, (n_ - np.arange(len(x[:n_]))) / (0.03 * SR))[:, None]
    i = int(round((t - at) * SR)); n = min(len(x), N - i); fx[i:i + n] += x[:n] * gain

# Clicks only where a button is pressed.
for i in range(0, 10, 2): hit("key-press", 0.45 + i * 0.07, 0.09 + 0.02 * (i % 4 == 0), 1.2)
hit("key-press", 5.0, 0.12, 1.1); hit("key-press", 5.13, 0.10, 1.2); hit("whoosh-short", 5.4, 0.12); hit("whoosh", 7.6, 0.20)
for i in range(0, 38, 4): hit("key-press", 8.15 + i * 0.026, 0.08 + 0.02 * (i % 3), 1.25 + 0.05 * (i % 8) / 4)
for i in range(0, 42, 4): hit("key-press", 27.95 + i * 0.034, 0.08 + 0.02 * (i % 3), 1.25 + 0.05 * (i % 8) / 4)
hit("whoosh", 16.62, 0.18); hit("click", 20.5, 0.24); hit("click", 23.5, 0.34); hit("whoosh-short", 24.2, 0.12)
hit("click", 26.5, 0.24); hit("click", 31.0, 0.26); hit("click", 32.5, 0.24); hit("click", 36.5, 0.34); hit("whoosh-short", 36.95, 0.13)
hit("click", 40.0, 0.24); hit("click", 43.0, 0.28); hit("whoosh-short", 43.42, 0.13); hit("whoosh-short", 45.4, 0.12)
hit("click", 47.5, 0.50); hit("riser", 49.5, 0.09, cut=0.03); hit("impact-bass-1", 49.5, 0.14)
hit("whoosh", 52.22, 0.16); hit("click", 55.5, 0.24); hit("click", 57.5, 0.28); hit("click", 58.0, 0.28); hit("whoosh", 59.05, 0.20)
for i in range(0, 18, 3): hit("key-press", 59.95 + i * 0.035, 0.09, 1.25)
hit("whoosh-short", 65.85, 0.12); hit("whoosh-short", 69.12, 0.10); hit("impact-bass-1", LOGO / 2, 0.10); hit("impact-bass-1", LAST / 2, 0.08); hit("click", LAST / 2, 0.22)

mix = filt(music + fx, 30, "high") * np.interp(time, [0, 0.004, LEN - 1.2, LEN - 0.02], [0, 1, 1, 0])[:, None]
sf.write(HERE / "raw.wav", mix / np.abs(mix).max() * 0.9, SR, subtype="PCM_24")
