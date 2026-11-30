"""EP09 audio (healing): a gentle music-box lullaby -- soft ukulele arpeggios, a glockenspiel melody, warm pad
and a light shaker, no drums -- under the toy's own soft rattles; it opens up for the 'thank you' smile, goes
dreamy in the slow motion and dips for his real babbling ('thank you' in baby talk). Soft gift/heart chimes,
letter-card dings + a gentle seal, and a warm ending chord.

usage: audio_ep09.py SRC.mp4 OUT_RAW.wav
"""
import subprocess, sys, wave
import numpy as np
from scipy.signal import butter, sosfilt

SRC, OUT = sys.argv[1], sys.argv[2]
SR = 48000
MAIN_T, TOTAL = 27.3, 30.1
N = int(TOTAL * SR)
BPM = 92; BEAT = 60 / BPM; BAR = 4 * BEAT
rng = np.random.default_rng(10)
THANKS, CARD = 5.0, 24.3
SLOW = (6.5, 8.9)
EDL = [(0.0, 2.5, 3.6, 1), (2.5, 5.0, 0.0, 1), (5.0, 6.5, 2.5, 1), (6.5, 8.9, 4.0, 0.5), (8.9, 10.3, 5.2, 1),
       (10.3, 14.3, 6.6, 2), (14.3, 18.3, 15.0, 2), (18.3, 21.3, 23.0, 1), (21.3, 24.3, 38.0, 1)]
BABBLE = [(38.95, 39.5), (40.25, 41.0)]     # his voice, clip time

def note_hz(name):
    names = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}
    return 440 * 2 ** ((names[name[:-1]] + 12 * (int(name[-1]) + 1) - 69) / 12)

def env(n, a=0.005, d=0.3):
    t = np.arange(n) / SR
    e = np.exp(-t / d); na = max(1, int(a * SR)); e[:na] *= np.linspace(0, 1, na)
    return e

def bp(x, lo, hi):
    return sosfilt(butter(2, [lo, hi], 'bp', fs=SR, output='sos'), x)

def pluck(f, dur):
    n = int(dur * SR); p = int(SR / f)
    buf = sosfilt(butter(1, min(0.99, 2 * f * 5 / SR), output='sos'), rng.uniform(-1, 1, p)); out = np.zeros(n)
    for i in range(n):
        out[i] = buf[i % p]; buf[i % p] = 0.996 * 0.5 * (buf[i % p] + buf[(i + 1) % p])
    return out * env(n, 0.002, 0.9)
_pc = {}
def pluck_c(f, dur):
    k = (round(f, 2), dur)
    if k not in _pc: _pc[k] = pluck(f, dur)
    return _pc[k]

def glock(f, dur):
    n = int(dur * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t / 0.15)
            + 0.15 * np.sin(2 * np.pi * f * 5.40 * t) * np.exp(-t / 0.06)) * env(n, 0.002, 0.55)

def bass(f, dur):
    n = int(dur * SR); t = np.arange(n) / SR
    e = env(n, 0.01, 0.6); rel = min(n, int(0.04 * SR)); e[-rel:] *= np.linspace(1, 0, rel)
    return (np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t)) * e

def kick():
    n = int(0.25 * SR); t = np.arange(n) / SR
    return np.sin(2 * np.pi * np.cumsum(50 + 90 * np.exp(-t / 0.03)) / SR) * env(n, 0.001, 0.09)

def hat(dec=0.03):
    n = int(0.12 * SR)
    return sosfilt(butter(4, 7000, 'hp', fs=SR, output='sos'), rng.uniform(-1, 1, n)) * env(n, 0.001, dec)

def snap():
    n = int(0.2 * SR)
    return bp(rng.uniform(-1, 1, n), 1200, 4000) * env(n, 0.001, 0.05)

class Track:
    def __init__(self): self.L = np.zeros(N); self.R = np.zeros(N)
    def add(self, t, sig, gain=1.0, pan=0.0):
        i = int(t * SR); j = min(N, i + len(sig))
        if i < 0 or i >= N: return
        self.L[i:j] += sig[:j - i] * gain * np.sqrt(0.5 * (1 - pan))
        self.R[i:j] += sig[:j - i] * gain * np.sqrt(0.5 * (1 + pan))


def pad(freqs, dur):
    n = int(dur * SR); tt = np.arange(n) / SR
    s = sum(np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(2 * np.pi * f * 1.003 * tt) for f in freqs) / len(freqs)
    e = np.minimum(1, tt / 0.6) * np.minimum(1, (dur - tt) / 0.6)
    return s * e

def shaker():
    n = int(0.09 * SR)
    return sosfilt(butter(2, [4000, 9000], 'bp', fs=SR, output='sos'), rng.uniform(-1, 1, n)) * np.sin(np.pi * np.arange(n) / n) ** 2

CH = {'C': ['C4', 'E4', 'G4', 'C5'], 'G': ['B3', 'D4', 'G4', 'B4'], 'Am': ['A3', 'C4', 'E4', 'A4'], 'F': ['A3', 'C4', 'F4', 'A4']}
PADV = {'C': ['C3', 'G3', 'E4'], 'G': ['G2', 'D3', 'B3'], 'Am': ['A2', 'E3', 'C4'], 'F': ['F2', 'C3', 'A3']}
PROG = ['C', 'G', 'Am', 'F']
MEL = [[(0, 'E5', 1), (1, 'G5', 1), (2, 'C6', 1.5), (3.5, 'B5', .5)],
       [(0, 'B5', 1), (1, 'A5', .5), (1.5, 'G5', .5), (2, 'D5', 2)],
       [(0, 'C5', 1), (1, 'E5', 1), (2, 'A5', 1.5), (3.5, 'G5', .5)],
       [(0, 'F5', 1), (1, 'E5', .5), (1.5, 'D5', .5), (2, 'C5', 2)]]
mus = Track()
for b in range(int(np.ceil(MAIN_T / BAR))):
    t0 = b * BAR; ch = PROG[b % 4]
    notes = CH[ch]
    for e8 in range(8):                                     # rolling ukulele arpeggio
        nm = notes[[0, 1, 2, 3, 2, 1, 2, 3][e8]]
        mus.add(t0 + e8 * BEAT / 2, pluck_c(note_hz(nm), 1.4), 0.12 if e8 % 2 else 0.16, pan=-0.3)
    mus.add(t0, pad([note_hz(n) for n in PADV[ch]], BAR + 0.4), 0.05)
    mus.add(t0, bass(note_hz(PADV[ch][0]), BAR * 0.9), 0.14)
    if b >= 1:
        for e8 in range(8):
            mus.add(t0 + e8 * BEAT / 2, shaker(), 0.05 if e8 % 2 else 0.035, pan=0.4)
        for pos, nm, d in MEL[b % 4]:                       # music-box melody
            mus.add(t0 + pos * BEAT, glock(note_hz(nm), d * BEAT + 0.8), 0.13, pan=0.25)

t = np.arange(N) / SR
g = np.full(N, 0.85)
g = np.maximum(g, np.clip(1 - np.abs(t - THANKS - 0.8) / 1.0, 0, 1) * 1.0)   # opens up on the thank-you smile
k = np.clip(np.minimum((t - SLOW[0] + 0.1) / 0.2, (SLOW[1] - t) / 0.2), 0, 1)
mus_slow = k                                                  # dreamy in slow motion: soften the highs
for o0, o1, s0, sp in EDL:                                    # dip for his babbling
    if sp != 1: continue
    for a0, a1 in BABBLE:
        if s0 <= a0 < s0 + (o1 - o0):
            q0, q1 = o0 + a0 - s0, o0 + a1 - s0
            kk = np.clip(np.minimum((t - q0 + 0.12) / 0.12, (q1 + 0.15 - t) / 0.15), 0, 1)
            g = np.minimum(g, 1 - 0.6 * kk)
g *= np.clip(t / 0.4, 0, 1) * np.clip((MAIN_T - t) / 0.4, 0, 1)
lpL = sosfilt(butter(2, 2200, 'lp', fs=SR, output='sos'), mus.L); lpR = sosfilt(butter(2, 2200, 'lp', fs=SR, output='sos'), mus.R)
mus.L = (mus.L * (1 - mus_slow) + lpL * mus_slow) * g
mus.R = (mus.R * (1 - mus_slow) + lpR * mus_slow) * g

end = Track()
for k_, nm in enumerate(['C4', 'E4', 'G4', 'C5', 'E5', 'G5']):
    end.add(MAIN_T + k_ * 0.06, pluck(note_hz(nm), 2.6), 0.16, pan=-0.3 + 0.12 * k_)
end.add(MAIN_T, pad([note_hz('C3'), note_hz('G3'), note_hz('E4')], 2.8), 0.06)
for i, nm in enumerate(['C6', 'E6', 'G6', 'C7']):
    end.add(MAIN_T + 0.2 + i * 0.12, glock(note_hz(nm), 1.8), 0.1, pan=0.3)

sfx = Track()
def pop():
    n = int(0.18 * SR); tt = np.arange(n) / SR
    return np.sin(2 * np.pi * np.cumsum(380 + 900 * np.exp(-tt / 0.03)) / SR) * env(n, 0.001, 0.06)
def whoosh(dur=0.4, up=True):
    n = int(dur * SR); x = rng.uniform(-1, 1, n); out = np.zeros(n)
    for i in range(0, n, 512):
        fr = i / n if up else 1 - i / n
        fc = 400 + 5000 * fr
        out[i:i + 512] = bp(x[i:i + 512], fc * 0.6, min(fc * 1.6, 20000))
    return out * np.sin(np.pi * np.arange(n) / n) ** 1.5
def click():
    n = int(0.05 * SR)
    return sosfilt(butter(2, 2500, 'hp', fs=SR, output='sos'), rng.uniform(-1, 1, n)) * env(n, 0.0005, 0.008)


def blip(f=1800):
    n = int(0.07 * SR); tt = np.arange(n) / SR
    return np.sin(2 * np.pi * np.cumsum(f + 900 * tt / 0.07) / SR) * env(n, 0.001, 0.025)
def thump():
    n = int(0.3 * SR); tt = np.arange(n) / SR
    low = np.sin(2 * np.pi * np.cumsum(70 + 110 * np.exp(-tt / 0.02)) / SR) * env(n, 0.001, 0.09)
    hit = bp(rng.uniform(-1, 1, n), 200, 2500) * env(n, 0.0005, 0.02)
    return low + 0.5 * hit




def brass(f, dur):
    """Simple bright 'fanfare' tone: a few saw-ish harmonics with a soft attack."""
    n = int(dur * SR); tt = np.arange(n) / SR
    s = sum(np.sin(2 * np.pi * f * h * tt) / h for h in range(1, 7))
    e = np.minimum(1, tt / 0.03) * np.exp(-tt / (dur * 0.8)); rel = min(n, int(0.05 * SR)); e[-rel:] *= np.linspace(1, 0, rel)
    return sosfilt(butter(2, 5000, 'lp', fs=SR, output='sos'), s * e)

def square(f, dur):
    n = int(dur * SR); tt = np.arange(n) / SR
    return np.sign(np.sin(2 * np.pi * f * tt)) * env(n, 0.002, dur * 0.6) * 0.5
def boing():
    n = int(0.55 * SR); tt = np.arange(n) / SR
    f = 180 + 160 * np.sin(2 * np.pi * 10 * tt) * np.exp(-tt / 0.2) + 120 * tt
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.003, 0.22)
def bubble(f0=500):
    n = int(0.12 * SR); tt = np.arange(n) / SR
    return np.sin(2 * np.pi * np.cumsum(f0 + 1600 * tt / 0.12) / SR) * env(n, 0.002, 0.04)


def chime(notes, gap=0.07, g=0.1, pan=0.2):
    out = np.zeros(int((len(notes) * gap + 1.2) * SR))
    for i, nm in enumerate(notes):
        s = glock(note_hz(nm), 1.1); j = int(i * gap * SR); out[j:j + len(s)] += s
    return out

for i, nm in enumerate(['G5', 'C6', 'E6']):
    sfx.add(0.1 + i * 0.1, glock(note_hz(nm), 1.2), 0.1)
sfx.add(2.35, whoosh(0.35), 0.1)
sfx.add(2.5, pop(), 0.16); sfx.add(2.55, chime(['C6', 'E6', 'G6']), 0.9)          # the gift
sfx.add(THANKS, chime(['G5', 'C6', 'E6', 'G6', 'C7']), 1.1, pan=-0.2)           # thank-you hearts
sfx.add(SLOW[0] - 0.1, whoosh(0.6, up=False), 0.07)
sfx.add(SLOW[0] + 0.9, chime(['E6', 'G6', 'C7'], 0.12), 0.9, pan=0.3)
for tc in (10.3, 14.3, 18.3, 21.3):
    sfx.add(tc - 0.1, whoosh(0.25), 0.05)
for i, nm in enumerate(['E6', 'G6', 'C7', 'E7']):                                 # letter lines
    sfx.add(CARD + 0.35 + 0.32 * i, glock(note_hz(nm), 0.9), 0.09)
sfx.add(CARD - 0.15, whoosh(0.4), 0.1)
sfx.add(CARD + 1.9, pop(), 0.12); sfx.add(CARD + 1.92, chime(['C6', 'E6', 'G6', 'C7'], 0.06), 0.9)   # heart seal
sfx.add(MAIN_T + 1.4, click(), 0.5); sfx.add(MAIN_T + 1.4, pop(), 0.2)

# the clip's own sound on the 1x pieces: soft toy rattles + his babbling (lifted)
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", SRC, "-vn", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"],
                     capture_output=True, check=True).stdout
clip = sosfilt(butter(2, 110, 'hp', fs=SR, output='sos'), np.frombuffer(raw, np.int16).astype(float) / 32768)
room = Track()
for o0, o1, s0, sp in EDL:
    if sp != 1: continue
    a_ = clip[int(s0 * SR):int((s0 + o1 - o0) * SR)].copy()
    m = len(a_); a_ *= np.minimum(1, np.minimum(np.arange(m) / (0.03 * SR), (m - np.arange(m)) / (0.05 * SR)))
    room.add(o0, a_, 1.0)
mus_rms = np.sqrt(np.mean(((mus.L + mus.R) / 2)[int(3 * SR):int(5 * SR)] ** 2))
bab = [room.L[int((o0 + a0 - s0) * SR):int((o0 + a1 - s0) * SR)] for o0, o1, s0, sp in EDL if sp == 1
       for a0, a1 in BABBLE if s0 <= a0 < s0 + (o1 - o0)]
gr = mus_rms * 1.5 / (np.sqrt(np.mean(np.concatenate(bab) ** 2)) + 1e-9) / np.sqrt(0.5)
mask = np.full(N, 0.45)                       # the toy's rattles stay soft; his voice comes forward
for o0, o1, s0, sp in EDL:
    if sp != 1: continue
    for a0, a1 in BABBLE:
        if s0 <= a0 < s0 + (o1 - o0):
            q0, q1 = o0 + a0 - s0, o0 + a1 - s0
            mask = np.maximum(mask, np.clip(np.minimum((t - q0 + 0.1) / 0.05, (q1 + 0.15 - t) / 0.1), 0, 1))
room.L *= gr * mask; room.R *= gr * mask
print("room gain", round(20 * np.log10(gr), 1), "dB")

L_ = mus.L + end.L + sfx.L + room.L; R_ = mus.R + end.R + sfx.R + room.R
hp2 = butter(2, 45, 'hp', fs=SR, output='sos'); L_ = sosfilt(hp2, L_); R_ = sosfilt(hp2, R_)
x = np.stack([L_, R_], 1)
x *= np.clip((TOTAL - t) / 0.8, 0, 1)[:, None]
x = x / (np.abs(x).max() + 1e-9) * 0.6
with wave.open(OUT, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
print("ok", N / SR, "s")
