"""EP10 audio (잠 안 자는 아기): a party-groove hook under his big laugh -> a music-box lullaby ('asleep'...) ->
'!' -> a sneaky tiptoe theme (pizzicato bass + snaps, cute siren on '탈출 감지!') for the escape -> the bouncy
EP01 ukulele party for party mode -> tape-stop + thump on the 털썩, boing on the 발라당, power-up for 'still fully
charged' -> a lullaby under the bedtime report card -> warm ending chord. His real squeals/laughs are lifted on
every 1x piece and the music ducks under them.

usage: audio_ep10.py SRC.mp4 OUT_RAW.wav
"""
import subprocess, sys, wave
import numpy as np
from scipy.signal import butter, sosfilt, sosfilt_zi

SRC, OUT = sys.argv[1], sys.argv[2]
SR = 48000
MAIN_T, TOTAL = 31.0, 33.8
N = int(TOTAL * SR)
rng = np.random.default_rng(10)
EDL = [(0.0, 2.4, 14.0, 1), (2.4, 4.7, 0.0, 2), (4.7, 7.7, 4.7, 1), (7.7, 10.1, 7.7, 1), (10.1, 13.1, 10.3, 1),
       (13.1, 15.7, 16.8, 1), (15.7, 18.1, 19.4, 2), (18.1, 21.5, 24.2, 1), (21.5, 25.5, 27.6, 1),
       (25.5, 27.5, 31.5, 0.5), (27.5, 28.0, 32.5, 1)]
VOICES = [(0.55, 0.85), (5.25, 5.5), (9.05, 9.75), (10.55, 10.85), (11.85, 12.25), (12.65, 13.15), (13.55, 13.75),
          (14.05, 15.25), (16.05, 16.6), (17.35, 17.65), (18.85, 19.25), (24.25, 25.0), (28.05, 28.4),
          (29.25, 31.05), (32.55, 32.95)]       # his squeals and laughs, clip time
MOVE_T, SIREN, PLOP_T, ROLL_T, CARD = 4.75, 5.2, 25.8, 26.8, 28.0
SNEAK = (5.0, 18.1); PARTY = [(0.0, 2.4), (18.1, 26.2)]; TAPE = (25.5, 25.95)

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
    return s * np.minimum(1, tt / 0.4) * np.minimum(1, (dur - tt) / 0.5)

def pizz(f, dur=0.3):
    n = int(dur * SR); tt = np.arange(n) / SR
    s = np.sin(2 * np.pi * f * tt) + 0.5 * np.sin(4 * np.pi * f * tt) + 0.25 * np.sin(6 * np.pi * f * tt)
    return s * np.minimum(1, tt / 0.003) * np.exp(-tt / 0.11)

def gate(t, a, b, fade=0.05):
    return np.clip(np.minimum((t - a) / fade, (b - t) / fade), 0, 1)

t = np.arange(N) / SR

# party groove (EP01 family): 120 BPM, C-Am-F-G, ukulele strums, bass, kick/snap/hats, glock melody
CHORDS = {'C': ['C4', 'E4', 'G4', 'C5'], 'Am': ['A3', 'C4', 'E4', 'A4'], 'F': ['F3', 'A3', 'C4', 'F4'], 'G': ['G3', 'B3', 'D4', 'G4']}
ROOT = {'C': 'C2', 'Am': 'A1', 'F': 'F2', 'G': 'G2'}
PROG = ['C', 'Am', 'F', 'G']
PHRASE = [
    [(0, 'E5', .5), (.5, 'G5', .5), (1, 'A5', .5), (1.5, 'G5', .5), (2, 'E5', 1), (3, 'C5', .5), (3.5, 'D5', .5)],
    [(0, 'E5', .5), (.5, 'E5', .5), (1, 'D5', .5), (1.5, 'C5', .5), (2, 'A4', 1.5)],
    [(0, 'F5', .5), (.5, 'A5', .5), (1, 'C6', .5), (1.5, 'A5', .5), (2, 'G5', 1), (3, 'F5', .5), (3.5, 'E5', .5)],
    [(0, 'D5', .5), (.5, 'E5', .5), (1, 'G5', 1), (2, 'B4', .5), (2.5, 'D5', .5), (3, 'G5', 1)]]
party = Track()
def party_from(t_start, t_end):
    beat = 0.5; bar = 2.0
    for b in range(int(np.ceil((t_end - t_start) / bar))):
        t0 = t_start + b * bar; ch = PROG[b % 4]
        for pos, g_, up in [(0, 1.0, False), (1.5, 0.75, True), (2.5, 0.8, False), (3.0, 0.6, True), (3.5, 0.7, False)]:
            notes = CHORDS[ch][::-1] if up else CHORDS[ch]
            for k, nm in enumerate(notes):
                party.add(t0 + pos * beat + k * 0.011, pluck_c(note_hz(nm), 1.2), 0.22 * g_, pan=-0.35)
        for pos in (0, 2):
            party.add(t0 + pos * beat, bass(note_hz(ROOT[ch]) * 2, beat * 1.8), 0.32)
        for pos in (0, 2.5):
            party.add(t0 + pos * beat, kick(), 0.5)
        for pos in (1, 3):
            party.add(t0 + pos * beat, snap(), 0.35, pan=0.15)
        for e in range(8):
            party.add(t0 + e * beat / 2, hat(0.025 if e % 2 else 0.04), 0.10 if e % 2 else 0.16, pan=0.4)
        for pos, nm, d in PHRASE[b % 4]:
            party.add(t0 + pos * beat, glock(note_hz(nm), d * beat + 0.6), 0.2, pan=0.3)
for a, b in PARTY:
    party_from(a, b)
pg = np.maximum(gate(t, -1, PARTY[0][1] + 0.05, 0.12), gate(t, PARTY[1][0] - 0.02, 40, 0.03))
party.L *= pg; party.R *= pg
# tape stop on the 털썩: playback rate slides 1 -> 0, then silence
i0, i1 = int(TAPE[0] * SR), int(TAPE[1] * SR)
x = np.linspace(0, 1, i1 - i0)
pos = i0 + np.cumsum((1 - x) ** 1.6)
for ch_ in (party.L, party.R):
    seg = np.interp(pos, np.arange(N), ch_) * (1 - x ** 3)
    ch_[i0:i1] = seg; ch_[i1:] = 0

# music-box lullaby ('asleep')
lull = Track()
for i, nm in enumerate(['E6', 'C6', 'G5', 'C6', 'E6', 'G6']):
    lull.add(2.45 + 0.38 * i, glock(note_hz(nm), 1.3), 0.17, pan=0.2)
lull.add(2.4, pad([note_hz('C3'), note_hz('G3'), note_hz('E4')], 2.4), 0.05)
lull.L *= gate(t, 2.35, MOVE_T, 0.05); lull.R *= gate(t, 2.35, MOVE_T, 0.05)

# sneaky tiptoe theme for the escape: 104 BPM, A minor, pizzicato bass + snaps + plinks
sneak = Track()
BEAT_S = 60 / 104; BAR_S = 4 * BEAT_S
BASSLINE = [['A3', None, 'E4', None, 'A3', 'C4', 'D#4', 'E4'], ['F3', None, 'C4', None, 'E3', 'G#3', 'B3', 'E4']]
PLINK = [[(1.5, 'E6'), (3.5, 'C6')], [(1.5, 'D#6'), (3.0, 'E6'), (3.5, 'B5')]]
for b in range(int(np.ceil((SNEAK[1] - SNEAK[0]) / BAR_S))):
    t0 = SNEAK[0] + b * BAR_S
    for e, nm in enumerate(BASSLINE[b % 2]):
        if nm: sneak.add(t0 + e * BEAT_S / 2, pizz(note_hz(nm)), 0.3, pan=-0.15)
    for pos in (0, 2):
        sneak.add(t0 + pos * BEAT_S, bass(note_hz(BASSLINE[b % 2][0][:-1] + '2'), BEAT_S * 0.5), 0.3)
    for pos in (1, 3):
        sneak.add(t0 + pos * BEAT_S, snap(), 0.42, pan=0.2)
    for e in range(8):
        sneak.add(t0 + e * BEAT_S / 2, hat(0.015), 0.08, pan=0.4)
    for pos, nm in PLINK[b % 2]:
        sneak.add(t0 + pos * BEAT_S, glock(note_hz(nm), 0.35), 0.16, pan=-0.2)
sg = gate(t, SNEAK[0], SNEAK[1] + 0.05, 0.08)
sneak.L *= sg; sneak.R *= sg

# lullaby under the bedtime report card
cardm = Track()
for i, (ch, notes) in enumerate([('C', ['C5', 'E5', 'G5', 'E5']), ('G', ['B4', 'D5', 'G5', 'D5']),
                                 ('Am', ['A4', 'C5', 'E5', 'C5'])]):
    for k, nm in enumerate(notes):
        cardm.add(CARD + 0.1 + i * 1.0 + k * 0.25, glock(note_hz(nm), 1.0), 0.09, pan=0.2)
    cardm.add(CARD + i * 1.0, pluck_c(note_hz(CHORDS[ch][0]), 1.2), 0.12, pan=-0.3)
cardm.add(CARD, pad([note_hz('C3'), note_hz('G3'), note_hz('E4')], 3.1), 0.05)

end = Track()
for k_, nm in enumerate(['C4', 'E4', 'G4', 'C5', 'E5', 'G5']):
    end.add(MAIN_T + k_ * 0.05, pluck(note_hz(nm), 2.4), 0.18, pan=-0.3 + 0.12 * k_)
end.add(MAIN_T, pad([note_hz('C3'), note_hz('G3'), note_hz('E4')], 2.7), 0.06)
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


def chime(notes, gap=0.07):
    out = np.zeros(int((len(notes) * gap + 1.2) * SR))
    for i, nm in enumerate(notes):
        s = glock(note_hz(nm), 1.1); j = int(i * gap * SR); out[j:j + len(s)] += s
    return out
def siren(dur=1.3):
    n = int(dur * SR); tt = np.arange(n) / SR
    f = np.where((tt // 0.2) % 2 == 0, 980.0, 740.0)
    s = np.sin(2 * np.pi * np.cumsum(f) / SR) + 0.3 * np.sin(4 * np.pi * np.cumsum(f) / SR)
    return bp(s, 500, 3000) * np.minimum(1, tt / 0.03) * np.minimum(1, (dur - tt) / 0.25)
def glide(f0, f1, dur, vib=0.0):
    n = int(dur * SR); tt = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (tt / dur) * (1 + vib * np.sin(2 * np.pi * 7 * tt))
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.minimum(1, tt / 0.02) * np.minimum(1, (dur - tt) / 0.08)

sfx.add(0.08, chime(['G6', 'C7']), 0.2)
sfx.add(2.25, whoosh(0.3, up=False), 0.12)
sfx.add(MOVE_T, blip(700), 0.35); sfx.add(MOVE_T + 0.1, blip(1100), 0.35); sfx.add(MOVE_T + 0.02, pop(), 0.12)
sfx.add(SIREN, siren(1.3), 0.13); sfx.add(SIREN, pop(), 0.18)
sfx.add(8.0, glide(300, 900, 0.25), 0.12); sfx.add(8.0, pop(), 0.18)                         # 영차!
sfx.add(9.3, pop(), 0.16); sfx.add(9.32, chime(['E6', 'G6']), 0.2)                           # 꺄아!
for tc in (10.1, 13.1, 15.7, 21.5):
    sfx.add(tc - 0.08, whoosh(0.22), 0.06)
sfx.add(18.0, whoosh(0.35), 0.12)
sfx.add(18.2, pop(), 0.16)                                                                   # 꺄!
sfx.add(19.3, whoosh(0.5, up=True), 0.1)                                                     # charging the camera
sfx.add(22.0, pop(), 0.16); sfx.add(22.02, chime(['C6', 'E6', 'G6']), 0.18)                   # 깔깔!
for k in range(5):
    sfx.add(24.3 + 0.06 * k, bubble(500 + 120 * k), 0.12, pan=-0.4 + 0.2 * k)
sfx.add(PLOP_T, thump(), 0.75); sfx.add(PLOP_T + 0.02, boing(), 0.1)                         # 털썩!
sfx.add(PLOP_T + 0.15, glide(1500, 500, 0.6, 0.02), 0.06)                                     # dizzy
sfx.add(ROLL_T, boing(), 0.22); sfx.add(ROLL_T, whoosh(0.3), 0.1)                            # 발라당!
for i, nm in enumerate(['C5', 'E5', 'G5', 'C6', 'E6', 'G6']):                                 # recharge ⚡
    sfx.add(ROLL_T + 0.1 + 0.07 * i, glock(note_hz(nm), 0.6), 0.12, pan=0.3)
sfx.add(ROLL_T + 0.55, brass(note_hz('C5'), 0.35), 0.08); sfx.add(ROLL_T + 0.55, brass(note_hz('G5'), 0.35), 0.06)
sfx.add(CARD - 0.12, whoosh(0.4), 0.1)
for k in range(4):                                                                           # report rows
    sfx.add(CARD + 0.35 + 0.3 * k, glock(note_hz(['E6', 'G6', 'C7', 'E7'][k]), 0.8), 0.09)
    sfx.add(CARD + 0.35 + 0.3 * k, pop(), 0.06)
sfx.add(CARD + 1.75, thump(), 0.22); sfx.add(CARD + 1.77, chime(['C6', 'E6', 'G6', 'C7'], 0.06), 0.22)   # 잘 자요 stamp
sfx.add(MAIN_T + 1.4, click(), 0.5); sfx.add(MAIN_T + 1.4, pop(), 0.2)

# the clip's own sound on the 1x pieces: his squeals and laughs lifted, the room kept low
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", SRC, "-vn", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"],
                     capture_output=True, check=True).stdout
clip = sosfilt(butter(2, 110, 'hp', fs=SR, output='sos'), np.frombuffer(raw, np.int16).astype(float) / 32768)
room = Track()
vmask = np.zeros(N)
for o0, o1, s0, sp in EDL:
    if sp != 1: continue
    a_ = clip[int(s0 * SR):int((s0 + o1 - o0) * SR)].copy()
    m = len(a_); a_ *= np.minimum(1, np.minimum(np.arange(m) / (0.03 * SR), (m - np.arange(m)) / (0.05 * SR)))
    room.add(o0, a_, 1.0)
    for a0, a1 in VOICES:
        if a1 > s0 and a0 < s0 + (o1 - o0):
            q0, q1 = o0 + max(a0, s0) - s0, o0 + min(a1, s0 + o1 - o0) - s0
            vmask = np.maximum(vmask, np.clip(np.minimum((t - q0 + 0.08) / 0.05, (q1 + 0.15 - t) / 0.12), 0, 1))
music_bed = party.L + party.R + lull.L + lull.R + sneak.L + sneak.R
mus_rms = np.sqrt(np.mean((music_bed / 2)[int(5.5 * SR):int(15 * SR)] ** 2))
vs = (room.L * vmask)[vmask > 0.9]
gr = mus_rms * 1.7 / (np.sqrt(np.mean(vs ** 2)) + 1e-9) / np.sqrt(0.5)
gr = min(gr, 10 ** (20 / 20))
mask = 0.35 + 0.65 * vmask
room.L *= gr * mask; room.R *= gr * mask
# keep his loudest laughs from towering over the rest: a slow, gentle compressor on the clip track only
lp = butter(2, 12, 'lp', fs=SR, output='sos')
envr = np.sqrt(np.maximum(sosfilt(lp, room.L ** 2), 1e-12))
thr = mus_rms * 2.4
cg = np.minimum(1, (thr / envr) ** 0.65)
sm = butter(1, 8, 'lp', fs=SR, output='sos')
cg = sosfilt(sm, cg, zi=sosfilt_zi(sm) * cg[0])[0]      # start from steady state (no fade-in dip)
room.L *= cg; room.R *= cg
print("room gain", round(20 * np.log10(gr), 1), "dB; max comp", round(20 * np.log10(cg.min() + 1e-9), 1), "dB")

duck = 1 - 0.5 * vmask                                       # music steps back under his voice
mL = (party.L + lull.L + sneak.L) * duck + cardm.L + end.L
mR = (party.R + lull.R + sneak.R) * duck + cardm.R + end.R
L_ = mL + sfx.L + room.L; R_ = mR + sfx.R + room.R
hp2 = butter(2, 45, 'hp', fs=SR, output='sos'); L_ = sosfilt(hp2, L_); R_ = sosfilt(hp2, R_)
x = np.stack([L_, R_], 1)
x *= np.clip((TOTAL - t) / 0.8, 0, 1)[:, None]
x = x / (np.abs(x).max() + 1e-9) * 0.6
with wave.open(OUT, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
print("ok", N / SR, "s")
