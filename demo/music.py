"""Synthesises a warm, quiet ambient bed. No samples, so there is nothing to license.
usage: python3 music.py SECONDS OUT.wav"""
import sys
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

SR = 48000
dur, out = float(sys.argv[1]), sys.argv[2]
n = int(SR * dur)
rng = np.random.default_rng(7)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
CHORDS = [[48, 55, 64, 67, 74], [45, 52, 60, 67, 71], [41, 53, 60, 64, 69], [43, 50, 59, 64, 69]]
BAR = 7.0
mix = np.zeros((n, 2))

def add(sig, at, pan):
    i = int(at * SR)
    if i >= n: return
    sig = sig[: n - i]
    mix[i:i + len(sig), 0] += sig * np.cos(pan * np.pi / 2)
    mix[i:i + len(sig), 1] += sig * np.sin(pan * np.pi / 2)

for k in range(int(dur / BAR) + 1):
    chord = CHORDS[k % 4]
    L = BAR + 3.5
    t = np.arange(int(L * SR)) / SR
    env = np.clip(t / 2.8, 0, 1) ** 1.5 * np.clip((L - t) / 3.5, 0, 1) ** 1.5
    for j, m in enumerate(chord):                       # soft pad, two detuned layers
        for d, pan in ((-0.04, 0.25), (0.05, 0.75)):
            f = hz(m + d); ph = rng.uniform(0, 6.28)
            s = np.sin(2 * np.pi * f * t + ph) + 0.28 * np.sin(4 * np.pi * f * t) + 0.09 * np.sin(6 * np.pi * f * t)
            add(s * env * (0.085 if j else 0.12), k * BAR, pan)
    if k:                                               # sparse bell notes, a school bell far away
        for b, idx in ((0.0, 3), (1.75, 4), (3.5, 2), (5.25, 3)):
            m = chord[idx] + 12
            t2 = np.arange(int(3.2 * SR)) / SR
            s = np.sin(2 * np.pi * hz(m) * t2) + 0.35 * np.sin(2 * np.pi * hz(m) * 2.76 * t2) * np.exp(-t2 * 6)
            add(s * np.exp(-t2 * 1.7) * np.clip(t2 / 0.012, 0, 1) * 0.07, k * BAR + b, rng.uniform(0.3, 0.7))

wet = np.zeros_like(mix)                                # simple echo space
for d, g in ((0.23, 0.30), (0.41, 0.22), (0.67, 0.15), (1.05, 0.09)):
    i = int(d * SR); wet[i:] += mix[:-i][:, ::-1] * g
mix = sosfilt(butter(2, 3800, fs=SR, output="sos"), mix + wet, axis=0)
fade = np.minimum(np.clip(np.arange(n) / SR / 3, 0, 1), np.clip((dur - np.arange(n) / SR) / 5, 0, 1))
mix *= (np.sin(fade * np.pi / 2) ** 2)[:, None]
mix *= 0.32 / np.abs(mix).max()
wavfile.write(out, SR, (mix * 32767).astype(np.int16))
