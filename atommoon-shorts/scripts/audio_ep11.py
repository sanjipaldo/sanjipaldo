"""EP11 audio (청소 반장 승유 시즌2): the bouncy EP01 ukulele groove for the cleaning shift, a swish + sparkle
'ting' on every mop stroke, an 8-bit level-up on '레벨 업!', an engine rev for 'full throttle', a lazy lounge for the
break on the clock, a brass fanfare when he lifts the mop ('cleaning DONE!'), a tape stop and a beat of silence
('그리고는…'), his real 탁! clatter lifted, then the school end-of-day bell (딩동댕동) for clocking out -> glock tune
under the work log card -> warm ending chord.

usage: audio_ep11.py SRC.mp4 OUT_RAW.wav
"""
import subprocess, sys, wave
import numpy as np
from scipy.signal import butter, sosfilt, sosfilt_zi

SRC, OUT = sys.argv[1], sys.argv[2]
SR = 48000
MAIN_T, TOTAL = 30.2, 33.0
N = int(TOTAL * SR)
rng = np.random.default_rng(11)
EDL = [(0.0, 2.4, 0.0, 1), (2.4, 5.0, 2.4, 1), (5.0, 7.4, 5.0, 1), (7.4, 10.0, 7.4, 2), (10.0, 12.4, 14.6, 1),
       (12.4, 15.0, 17.2, 2), (15.0, 18.0, 22.6, 1), (18.0, 19.6, 26.4, 2), (19.6, 22.0, 29.6, 1),
       (22.0, 24.6, 32.2, 1), (24.6, 27.2, 34.8, 1)]
EVENTS = [(35.7, 36.6)]                  # the mop clatter, clip time (lifted)
STROKES = [3.0, 4.27, 5.2, 5.67, 7.07, 7.67, 8.2, 9.47, 10.0, 10.8, 11.6, 15.2, 16.93, 18.4, 19.4, 20.67, 21.8, 22.33]
BREAK, LIFT_T, DROP_T, CLANG_T, STAMP_T, CARD = (18.0, 19.6), 22.9, 25.58, 25.82, 26.05, 27.2
GROOVE = [(0.0, 18.0), (19.6, 24.6)]; TAPE = (24.6, 25.0)

def src2out(ts):
    for o0, o1, s0, sp in EDL:
        if s0 <= ts < s0 + (o1 - o0) * sp:
            return o0 + (ts - s0) / sp
    return None
STROKE_OUT = [src2out(s) for s in STROKES if src2out(s) is not None]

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

for a, b in GROOVE:
    party_from(a, b)
pg = np.maximum(gate(t, -1, GROOVE[0][1] + 0.02, 0.15), gate(t, GROOVE[1][0] - 0.02, 40, 0.03))
party.L *= pg; party.R *= pg
# tape stop for '그리고는…': playback rate slides 1 -> 0, then silence
i0, i1 = int(TAPE[0] * SR), int(TAPE[1] * SR)
x = np.linspace(0, 1, i1 - i0)
pos = i0 + np.cumsum((1 - x) ** 1.6)
for ch_ in (party.L, party.R):
    seg = np.interp(pos, np.arange(N), ch_) * (1 - x ** 3)
    ch_[i0:i1] = seg; ch_[i1:] = 0

def epiano(f, dur):
    n = int(dur * SR); tt = np.arange(n) / SR
    s = np.sin(2 * np.pi * f * tt) + 0.2 * np.sin(4 * np.pi * f * tt) * np.exp(-tt / 0.3)
    return s * (1 + 0.15 * np.sin(2 * np.pi * 5 * tt)) * env(n, 0.006, 0.9)

# lazy lounge for the break on the clock: Fmaj7 -> Em7, soft brushes, a sleepy glock line
lounge = Track()
for i, notes in enumerate([['F3', 'A3', 'C4', 'E4'], ['E3', 'G3', 'B3', 'D4']]):
    for k, nm in enumerate(notes):
        lounge.add(BREAK[0] + 0.05 + 0.8 * i + 0.02 * k, epiano(note_hz(nm), 1.2), 0.13, pan=-0.2)
    lounge.add(BREAK[0] + 0.05 + 0.8 * i, bass(note_hz(notes[0][:-1] + '2'), 0.7), 0.25)
for e in range(8):
    lounge.add(BREAK[0] + 0.05 + 0.2 * e, hat(0.06), 0.05, pan=0.4)
for i, nm in enumerate(['A5', 'G5', 'E5', 'D5', 'E5']):
    lounge.add(BREAK[0] + 0.25 + 0.3 * i, glock(note_hz(nm), 0.7), 0.09, pan=0.3)
lg = gate(t, BREAK[0], BREAK[1] + 0.05, 0.06)
lounge.L *= lg; lounge.R *= lg

# glock tune under the work log card
cardm = Track()
for i, (ch, notes) in enumerate([('C', ['E5', 'G5', 'C6', 'G5']), ('F', ['F5', 'A5', 'C6', 'A5']),
                                 ('G', ['G5', 'B5', 'D6', 'B5'])]):
    for k, nm in enumerate(notes):
        cardm.add(CARD + 0.1 + i * 1.0 + k * 0.25, glock(note_hz(nm), 1.0), 0.14, pan=0.2)
    for k in range(2):
        cardm.add(CARD + i * 1.0 + 0.5 * k, pluck_c(note_hz(CHORDS[ch][0]), 1.0), 0.18, pan=-0.3)
    cardm.add(CARD + i * 1.0, bass(note_hz(ROOT[ch]) * 2, 0.9), 0.3)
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

def swish(dur=0.28):
    n = int(dur * SR); x = rng.uniform(-1, 1, n); out = np.zeros(n)
    for i in range(0, n, 256):
        fc = 6000 - 4800 * i / n
        out[i:i + 256] = bp(x[i:i + 256], fc * 0.5, min(fc * 1.5, 20000))
    return out * np.sin(np.pi * np.arange(n) / n) ** 2
def engine(dur=1.0):
    n = int(dur * SR); tt = np.arange(n) / SR
    f = 55 + 85 * np.minimum(1, tt / 0.35) ** 0.7 * (1 - 0.3 * np.maximum(0, tt - 0.5) / dur) + 6 * np.sin(2 * np.pi * 9 * tt)
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = sum(np.sin(ph * h) / h for h in range(1, 12)) * (1 + 0.4 * np.sin(2 * np.pi * 26 * tt))
    s = sosfilt(butter(2, 1400, 'lp', fs=SR, output='sos'), s)
    return s * np.minimum(1, tt / 0.03) * np.minimum(1, (dur - tt) / 0.3)
def levelup():
    out = np.zeros(int(0.7 * SR))
    for i, nm in enumerate(['C5', 'E5', 'G5', 'C6', 'E6', 'G6']):
        s = square(note_hz(nm), 0.12 if i < 5 else 0.35); j = int(i * 0.06 * SR); out[j:j + len(s)] += s
    return sosfilt(butter(2, 6000, 'lp', fs=SR, output='sos'), out)
def bell(f, dur=1.6):
    n = int(dur * SR); tt = np.arange(n) / SR
    s = (np.sin(2 * np.pi * f * tt) + 0.5 * np.sin(2 * np.pi * f * 2.0 * tt) * np.exp(-tt / 0.5)
         + 0.25 * np.sin(2 * np.pi * f * 3.01 * tt) * np.exp(-tt / 0.25))
    return s * env(n, 0.003, 0.8)
def cymbal(dur=1.2):
    n = int(dur * SR)
    return sosfilt(butter(2, 5000, 'hp', fs=SR, output='sos'), rng.uniform(-1, 1, n)) * env(n, 0.002, 0.35)

sfx.add(0.08, chime(['G6', 'C7']), 0.18)
sfx.add(2.25, whoosh(0.3, up=False), 0.12)
sfx.add(2.55, levelup(), 0.14); sfx.add(2.55, pop(), 0.16)                                   # 레벨 업!
for k, to in enumerate(STROKE_OUT):                                                          # every mop stroke
    sfx.add(to - 0.12, swish(0.3), 0.16, pan=-0.35)
    sfx.add(to + 0.05, glock(note_hz(['E7', 'G7', 'C7'][k % 3]), 0.5), 0.05, pan=-0.2)
for tc in (5.0, 10.0, 12.4, 15.0, 19.6, 22.0):
    sfx.add(tc - 0.08, whoosh(0.22), 0.06)
sfx.add(8.7, pop(), 0.18); sfx.add(8.72, swish(0.2), 0.14); sfx.add(8.9, swish(0.2), 0.14)    # 싹싹!
sfx.add(15.2, engine(1.1), 0.2); sfx.add(15.25, pop(), 0.16)                                  # 부릉!
for k in range(4):
    sfx.add(15.5 + 0.5 * k, whoosh(0.3, up=False), 0.05, pan=(-0.5 if k % 2 else 0.5))       # exhaust puffs
sfx.add(BREAK[0] - 0.05, glide(900, 300, 0.25), 0.08); sfx.add(BREAK[0], pop(), 0.12)        # break time
sfx.add(BREAK[1] - 0.15, whoosh(0.35), 0.1); sfx.add(BREAK[1], pop(), 0.14)                   # back to work
sfx.add(LIFT_T - 0.25, whoosh(0.3), 0.1); sfx.add(LIFT_T, pop(), 0.16)                        # 번쩍!
for nm, dt_, d_ in [('C5', 0, 0.16), ('E5', 0.16, 0.16), ('G5', 0.32, 0.16), ('C6', 0.5, 0.8)]:
    sfx.add(LIFT_T + dt_, brass(note_hz(nm), d_ + 0.1), 0.09)
    sfx.add(LIFT_T + dt_, brass(note_hz(nm) / 2, d_ + 0.1), 0.05)
sfx.add(LIFT_T + 0.5, cymbal(1.2), 0.08)
sfx.add(LIFT_T + 0.5, chime(['C7', 'E7', 'G7']), 0.1)
for k in range(5):
    sfx.add(LIFT_T + 0.1 + 0.05 * k, bubble(600 + 140 * k), 0.08, pan=-0.4 + 0.2 * k)
sfx.add(DROP_T, thump(), 0.3); sfx.add(DROP_T, pop(), 0.1)                                     # 탁!
sfx.add(CLANG_T, thump(), 0.2)
sfx.add(STAMP_T, thump(), 0.4); sfx.add(STAMP_T + 0.02, click(), 0.3)                          # 칼퇴 stamp
for i, nm in enumerate(['E5', 'C5', 'D5', 'G4']):                                             # 딩동댕동 (end of the day)
    sfx.add(STAMP_T + 0.2 + 0.28 * i, bell(note_hz(nm), 1.4 if i < 3 else 1.6), 0.2, pan=0.15)
sfx.add(CARD - 0.12, whoosh(0.4), 0.1)
for k in range(4):                                                                           # work log rows
    sfx.add(CARD + 0.35 + 0.3 * k, glock(note_hz(['E6', 'G6', 'C7', 'E7'][k]), 0.8), 0.09)
    sfx.add(CARD + 0.35 + 0.3 * k, pop(), 0.06)
sfx.add(CARD + 1.75, thump(), 0.22); sfx.add(CARD + 1.77, chime(['C6', 'E6', 'G6', 'C7'], 0.06), 0.2)   # 참 잘했어요
sfx.add(MAIN_T + 1.4, click(), 0.5); sfx.add(MAIN_T + 1.4, pop(), 0.2)

# the clip's own sound on the 1x pieces: a quiet room, and the real clatter of the mop lifted
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", SRC, "-vn", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"],
                     capture_output=True, check=True).stdout
clip = sosfilt(butter(2, 90, 'hp', fs=SR, output='sos'), np.frombuffer(raw, np.int16).astype(float) / 32768)
room = Track()
vmask = np.zeros(N)
for o0, o1, s0, sp in EDL:
    if sp != 1: continue
    a_ = clip[int(s0 * SR):int((s0 + o1 - o0) * SR)].copy()
    m = len(a_); a_ *= np.minimum(1, np.minimum(np.arange(m) / (0.03 * SR), (m - np.arange(m)) / (0.05 * SR)))
    room.add(o0, a_, 1.0)
    for a0, a1 in EVENTS:
        if a1 > s0 and a0 < s0 + (o1 - o0):
            q0, q1 = o0 + max(a0, s0) - s0, o0 + min(a1, s0 + o1 - o0) - s0
            vmask = np.maximum(vmask, np.clip(np.minimum((t - q0 + 0.05) / 0.03, (q1 + 0.15 - t) / 0.12), 0, 1))
music_bed = party.L + party.R
mus_rms = np.sqrt(np.mean((music_bed / 2)[int(3 * SR):int(14 * SR)] ** 2))
vs = (room.L * vmask)[vmask > 0.9]
gr = mus_rms * 1.0 / (np.sqrt(np.mean(vs ** 2)) + 1e-9) / np.sqrt(0.5)
gr = min(gr, 10 ** (24 / 20))
mask = 0.25 + 0.75 * vmask
room.L *= gr * mask; room.R *= gr * mask
print("room gain", round(20 * np.log10(gr), 1), "dB")

duck = 1 - 0.4 * vmask
mL = party.L * duck + lounge.L + cardm.L + end.L
mR = party.R * duck + lounge.R + cardm.R + end.R
L_ = mL + sfx.L + room.L; R_ = mR + sfx.R + room.R
hp2 = butter(2, 45, 'hp', fs=SR, output='sos'); L_ = sosfilt(hp2, L_); R_ = sosfilt(hp2, R_)
x = np.stack([L_, R_], 1)
x *= np.clip((TOTAL - t) / 0.8, 0, 1)[:, None]
x = x / (np.abs(x).max() + 1e-9) * 0.6
with wave.open(OUT, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
print("ok", N / SR, "s")
