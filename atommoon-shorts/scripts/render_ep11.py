"""EP11 '청소 반장 승유 시즌2' Short -- the baby cleaner from EP04 is back with upgraded gear: a baby walker and a real
flat mop. Hook -> 'rag -> MOP, level up!' -> pacifier focus mode -> sweeping every corner (cleaning-progress gauge
fills with every stroke, sparkles where the mop passes) -> 'zone done, next zone!' (walker full throttle) -> a quick
break with the tray toys on the clock -> gear back in hand -> lifts the mop high: 'I declare cleaning DONE!' -> 탁!
drops it and clocks out without looking back (at 87%) -> today's cleaning work log card. EP01 look, KO + EN captions.

usage: render_ep11.py SCRATCH SRC.mp4 OUT.mp4|STILLS_DIR [--stills t1,t2,...]
"""
import math, random, subprocess, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

S, SRC, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
STILLS = None
if "--stills" in sys.argv:
    STILLS = [float(v) for v in sys.argv[sys.argv.index("--stills") + 1].split(",")]

W, H, FPS = 1080, 1920, 30
SW, SH = 1080, 2336
FONT = "/usr/share/fonts/truetype/nanum/NanumSquareRoundEB.ttf"
PEN = "/usr/share/fonts/truetype/nanum/NanumPen.ttf"
EMOJI = "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"
NAVY = (20, 36, 96)
YELLOW = (255, 216, 77)
WHITE = (255, 255, 255)
CORAL = (255, 77, 109)
DECODE = "hqdn3d=1.5:1.5:3:3,eq=saturation=1.12:contrast=1.04:gamma=1.03"

# edit decision list: (out_start, out_end, src_start, speed, kind, camera keys [(out_t, cx, cy, z)])
# (z <= 1.217 shows the full 1080 px source width)
EDL = [
    (0.0, 2.4, 0.0, 1, "crop", [(0.0, 520, 960, 1.3), (1.2, 540, 940, 1.26), (2.4, 560, 900, 1.24)]),   # hook
    (2.4, 5.0, 2.4, 1, "crop", [(2.4, 560, 900, 1.24), (5.0, 600, 980, 1.3)]),       # rag -> mop, level up
    (5.0, 7.4, 5.0, 1, "crop", [(5.0, 600, 1000, 1.34), (7.4, 560, 1060, 1.38)]),    # pacifier focus mode
    (7.4, 10.0, 7.4, 2, "crop", [(7.4, 540, 1080, 1.36), (10.0, 500, 1100, 1.36)]),  # every corner (2x)
    (10.0, 12.4, 14.6, 1, "crop", [(10.0, 520, 1100, 1.4), (12.4, 520, 1090, 1.46)]),  # wrist action
    (12.4, 15.0, 17.2, 2, "crop", [(12.4, 520, 1100, 1.4), (15.0, 520, 1100, 1.36)]),  # swish swish (2x)
    (15.0, 18.0, 22.6, 1, "crop", [(15.0, 540, 1110, 1.34), (16.6, 570, 1220, 1.28), (18.0, 600, 1330, 1.22)]),
    (18.0, 19.6, 26.4, 2, "crop", [(18.0, 520, 1260, 1.22), (19.6, 500, 1250, 1.24)]),  # break on the clock (2x)
    (19.6, 22.0, 29.6, 1, "crop", [(19.6, 480, 1250, 1.24), (22.0, 520, 1120, 1.22)]),  # gear back in hand
    (22.0, 24.6, 32.2, 1, "crop", [(22.0, 540, 1080, 1.22), (24.6, 560, 1080, 1.22)]),  # declaration
    (24.6, 27.2, 34.8, 1, "crop", [(24.6, 560, 1080, 1.22), (25.5, 570, 1050, 1.22), (27.2, 560, 1000, 1.24)]),
    (27.2, 30.2, 8.0, 0, "card", None),
]
MAIN_T = 30.2
OUTRO_T = MAIN_T
TOTAL_N = int(round((MAIN_T + 2.8) * FPS))
HOOK_END = 2.4

def src2out(ts):
    for o0, o1, s0, sp, kind, _ in EDL:
        if kind == "crop" and s0 <= ts < s0 + (o1 - o0) * sp:
            return o0 + (ts - s0) / sp
    return None

# mop strokes (clip time) and where the yellow pad was on the floor at that moment (clip pixels)
STROKES = [(3.0, 221, 1216), (4.27, 192, 1310), (5.2, 187, 1363), (5.67, 190, 1389), (7.07, 156, 1468),
           (7.67, 150, 1514), (8.2, 155, 1536), (9.47, 77, 1573), (10.0, 25, 1574), (10.8, 53, 1616),
           (11.6, 127, 1605), (15.2, 117, 1558), (16.93, 144, 1574), (18.4, 164, 1573), (19.4, 172, 1572),
           (20.67, 149, 1576), (21.8, 147, 1585), (22.33, 154, 1581)]
STROKE_OUT = [(src2out(s), x, y) for s, x, y in STROKES if src2out(s) is not None]
GAUGE_END = 87                           # he declares the job done at 87% ...
GAUGE = (2.4, 19.6)
BREAK = (18.0, 19.6)
DRIVE = (15.0, 18.0)
LIFT_T = 22.9                            # the mop goes up high (clip 33.3)
DROP_T, CLANG_T = 25.58, 25.82           # 탁! (clip 35.78 / 36.02)
STAMP_T = 26.05

BURSTS = [(2.55, "레벨 업!", (905, 830)), (8.7, "싹싹!", (210, 1130)), (15.25, "부릉!", (240, 780)),
          (LIFT_T, "번쩍!", (820, 600)), (DROP_T, "탁!", (850, 1100))]

# (start, end, korean, english)
CAPTIONS = [
    (2.4, 5.0, "손걸레 → [밀대] 장비 업그레이드 ⬆️", "Gear upgrade: rag → MOP ⬆️"),
    (5.0, 7.4, "쪽쪽이 물고 [집중 모드] 😤", "Pacifier in. Focus mode ON 😤"),
    (7.4, 10.0, "구석구석 [꼼꼼하게]~ ✨", "Every corner, spotless~ ✨"),
    (10.0, 12.4, "이 [손목 스냅] 보세요 💪", "Look at that wrist action 💪"),
    (12.4, 15.0, "여기도 싹싹~ 저기도 [싹싹]~ 🧽", "Swish here, swish there~ 🧽"),
    (15.0, 16.6, "이 구역 끝! [다음 구역]으로 🚗", "Zone done! Next zone 🚗"),
    (16.6, 18.0, "보행기 [풀악셀] 💨", "Full throttle! 💨"),
    (18.0, 19.6, "근무 중 [딴짓] 타임 🤭", "A little break on the clock 🤭"),
    (19.6, 22.0, "다시 [장비 장착]! 🔧", "Gear back in hand! 🔧"),
    (22.0, 24.6, "청소 끝을 [선언]합니다!! 🙌", "I hereby declare: cleaning DONE! 🙌"),
    (24.6, DROP_T, "그리고는…", "And then…"),
    (DROP_T, 27.2, "뒤도 안 돌아보고 [퇴근] 😎", "Clocked out. Didn't even look back 😎"),
]
# ---------------------------------------------------------------- helpers
def clamp01(x):
    return max(0.0, min(1.0, x))

def ease_out_back(x, s=1.9):
    x = clamp01(x) - 1
    return 1 + (s + 1) * x ** 3 + s * x ** 2

def smooth(x):
    x = clamp01(x)
    return x * x * (3 - 2 * x)

def ease_out(x):
    return 1 - (1 - clamp01(x)) ** 3

def lerp(a, b, k):
    return a + (b - a) * k

def keyed(keys, t):
    if t <= keys[0][0]: return keys[0][1:]
    for (t0, *a), (t1, *b) in zip(keys, keys[1:]):
        if t0 <= t <= t1:
            k = smooth((t - t0) / (t1 - t0))
            return [lerp(p, q, k) for p, q in zip(a, b)]
    return keys[-1][1:]

_font_cache = {}
def font(size, path=FONT):
    if (size, path) not in _font_cache:
        _font_cache[(size, path)] = ImageFont.truetype(path, size)
    return _font_cache[(size, path)]

_emoji_font = ImageFont.truetype(EMOJI, 109)
_emoji_cache = {}
def emoji_img(ch, size):
    key = (ch, size)
    if key not in _emoji_cache:
        im = Image.new("RGBA", (160, 160), (0, 0, 0, 0))
        ImageDraw.Draw(im).text((10, 10), ch, font=_emoji_font, embedded_color=True)
        im = im.crop(im.getbbox())
        sc = size / max(im.size)
        _emoji_cache[key] = im.resize((max(1, int(im.width * sc)), max(1, int(im.height * sc))), Image.LANCZOS)
    return _emoji_cache[key]

def is_emoji(ch):
    o = ord(ch)
    return o >= 0x1F000 or 0x2600 <= o <= 0x27BF or 0x2300 <= o <= 0x23FF or 0x2B00 <= o <= 0x2BFF

def runs(text):
    out, hl, buf = [], False, ""
    def flush():
        nonlocal buf
        if buf:
            out.append(("hl" if hl else "text", buf))
            buf = ""
    for ch in text:
        if ch == "️":
            continue
        if ch in "[]":
            flush(); hl = ch == "["
        elif is_emoji(ch):
            flush(); out.append(("emoji", ch))
        else:
            buf += ch
    flush()
    return out

def with_shadow(im, dy, blur, alpha):
    sh = Image.new("RGBA", (im.width + 4 * blur, im.height + 4 * blur + dy), (10, 16, 48, 0))
    a = im.getchannel("A").point(lambda v: v * alpha // 255)
    blk = Image.new("RGBA", im.size, (10, 16, 48, 255)); blk.putalpha(a)
    sh.alpha_composite(blk, (2 * blur, 2 * blur + dy))
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    sh.alpha_composite(im, (2 * blur, 2 * blur))
    return sh

def text_line(text, size, fill=WHITE, hl=YELLOW, stroke=NAVY, sw=None, path=FONT, shadow=True):
    sw = sw if sw is not None else max(4, size // 8)
    f = font(size, path)
    asc, desc = f.getmetrics()
    pad = sw + 16
    parts, x = [], 0
    for kind, s in runs(text):
        if kind == "emoji":
            em = emoji_img(s, int(size * (0.85 if path == PEN else 1.08)))
            parts.append((kind, em, x)); x += em.width + int(size * 0.08)
        else:
            parts.append((kind, s, x)); x += int(f.getlength(s))
    im = Image.new("RGBA", (int(x) + 2 * pad, asc + desc + 2 * pad), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    base = pad + asc
    for kind, s, px in parts:
        if kind == "emoji":
            mid = size * (0.36 if path == PEN else 0.42)
            im.alpha_composite(s, (int(pad + px), int(base - mid - s.height / 2)))
        else:
            d.text((pad + px, base), s, font=f, fill=hl if kind == "hl" else fill, anchor="ls",
                   stroke_width=sw, stroke_fill=stroke)
    return with_shadow(im, 7, 8, 150) if shadow else im

def stack(lines, gap=0):
    w = max(l.width for l in lines); h = sum(l.height for l in lines) + gap * (len(lines) - 1)
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0)); y = 0
    for l in lines:
        im.alpha_composite(l, ((w - l.width) // 2, y)); y += l.height + gap
    return im

def scaled(im, s, alpha=1.0, rot=0.0):
    if abs(s - 1) > 1e-3:
        im = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))), Image.BICUBIC)
    if rot:
        im = im.rotate(rot, resample=Image.BICUBIC, expand=True)
    if alpha < 0.999:
        im = im.copy(); im.putalpha(im.getchannel("A").point(lambda v: int(v * alpha)))
    return im

def put(canvas, im, cx, cy):
    canvas.paste(im, (int(cx - im.width / 2), int(cy - im.height / 2)), im)

def pill(text, size, bg, fg, h):
    t = text_line(text, size, fill=fg, stroke=bg[:3], sw=0, shadow=False)
    im = Image.new("RGBA", (t.width + 30, h + 20), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([10, 10, t.width + 20, h + 10], radius=h // 2, fill=bg)
    im.alpha_composite(t, (15, (h + 20 - t.height) // 2 + 2))
    return with_shadow(im, 6, 8, 120)




# ---------------------------------------------------------------- sprites (EP01 look)
HOOK = [text_line("청소하는 아기 [시즌2] 🧹", 100), text_line("이번엔 [장비빨]로 승부 😎", 92)]
HOOK_EN = text_line("The baby cleaner is back… with new gear 🧹", 50, fill=(220, 230, 255), sw=6)
HOOK_Y = (1360, 1500)

def caption_img(ko, en, size=84, max_w=960):
    im = text_line(ko, size)
    while im.width > max_w and size > 64:
        size -= 4; im = text_line(ko, size)
    e = text_line(en, 48, fill=(220, 230, 255), sw=6)
    while e.width > max_w:
        e = text_line(en, int(48 * max_w / e.width), fill=(220, 230, 255), sw=6)
    return stack([im, e], gap=-26)
CAP_IMG = [caption_img(ko, en) for _, _, ko, en in CAPTIONS]
CAP_Y = 1370

def title_pill():
    size = 62
    while True:
        t = text_line("청소 반장 승유 [시즌2] 🧹", size, fill=NAVY, hl=(232, 74, 95), stroke=WHITE, sw=0)
        if t.width + 60 <= 1000 or size <= 44: break
        size -= 2
    w, h = t.width + 20, int(size * 2)
    im = Image.new("RGBA", (w + 40, h + 40), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([20, 20, 20 + w, 20 + h], radius=h // 2, fill=(255, 255, 255, 240), outline=YELLOW, width=7)
    im.alpha_composite(t, ((im.width - t.width) // 2, (im.height - t.height) // 2 + 2))
    return with_shadow(im, 6, 8, 120), text_line("@아톰문 · 승유 성장일기", 38, sw=5)
TITLE, TITLE_TAG = title_pill()
SPEED = pill("⏩ 2배속", 40, (20, 36, 96, 220), WHITE, 72)
REST = pill("☕ 휴식 중", 40, (120, 80, 40, 225), WHITE, 72)

def burst(label):
    R = 210
    im = Image.new("RGBA", (2 * R + 40, 2 * R + 40), (0, 0, 0, 0))
    d = ImageDraw.Draw(im); c = R + 20
    pts = []
    for i in range(28):
        r = R if i % 2 == 0 else R * 0.66
        a = math.pi * 2 * i / 28 + 0.1
        pts.append((c + r * math.cos(a), c + r * math.sin(a)))
    d.polygon(pts, fill=YELLOW, outline=(255, 140, 40))
    d.line(pts + [pts[0]], fill=(255, 140, 40), width=8, joint="curve")
    n = len(label.replace(" ", ""))
    size = 150 if n <= 2 else (120 if n <= 3 else 96)
    t = text_line(label, size, fill=CORAL, stroke=WHITE, sw=14)
    while t.width > 2 * R * 0.86:
        size -= 6; t = text_line(label, size, fill=CORAL, stroke=WHITE, sw=14)
    im.alpha_composite(t, (c - t.width // 2, c - t.height // 2 - 6))
    return im
BURST = {label: burst(label) for _, label, _ in BURSTS}

# cleaning-progress gauge: every mop stroke pushes it up ... and it stops at 87%
GAUGE_LABEL = text_line("🧹 청소 진행률", 30, sw=0, shadow=False)
STEPS = [3, 4, 6, 5, 4, 6, 5, 7, 6, 5, 4, 5, 6, 5, 4, 5, 4, 3]
def gauge_level(t):
    lvl = 0.0
    for (to, _, _), st in zip(STROKE_OUT, STEPS):
        lvl += st * smooth((t - to + 0.05) / 0.35)
    return min(lvl * GAUGE_END / sum(STEPS[:len(STROKE_OUT)]), GAUGE_END)

_gauge = {}
def gauge_img(level):
    key = int(level)
    if key in _gauge: return _gauge[key]
    w, h = 350, 136
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=30, fill=(20, 36, 96, 215))
    im.alpha_composite(GAUGE_LABEL, ((w - GAUGE_LABEL.width) // 2, 2))
    bx, by, bw, bh = 22, 62, 196, 48
    d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=bh // 2, fill=(255, 255, 255, 60), outline=WHITE, width=5)
    fw = int((bw - 14) * level / 100)
    if fw > 14:
        col = (90, 200, 255) if level < 60 else (90, 225, 140)
        d.rounded_rectangle([bx + 7, by + 7, bx + 7 + fw, by + bh - 7], radius=(bh - 14) // 2, fill=col)
        if fw > 20:
            d.rounded_rectangle([bx + 12, by + 10, bx + 7 + fw - 4, by + 17], radius=4, fill=(255, 255, 255, 110))
    tx = text_line(f"{int(round(level))}%", 48, fill=YELLOW, sw=0, shadow=False)
    im.alpha_composite(tx, (bx + bw + 14, by + bh // 2 - tx.height // 2 + 2))
    _gauge[key] = with_shadow(im, 6, 8, 120)
    return _gauge[key]

rng = random.Random(11)
AMBIENT = []
_t = 0.3
while _t < MAIN_T:
    AMBIENT.append(dict(t0=_t, x=rng.uniform(70, 1010), v=rng.uniform(110, 200), s=rng.uniform(38, 60),
                        wob=rng.uniform(12, 28), fq=rng.uniform(0.5, 1.2), ph=rng.uniform(0, 6.28), e=rng.choice("🫧✨🫧")))
    _t += rng.uniform(0.6, 1.0)
SPARK = emoji_img("✨", 64)
PUFF = emoji_img("💨", 110)
NOTE = [emoji_img(e, 64) for e in "🎵🎶"]
PARTY = [emoji_img(e, 80) for e in "🎉✨🙌🎉✨"]
SWEAT = emoji_img("💦", 70)
SPARKS = [(rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(0.7, 1.2)) for _ in range(5)]

def kaltoe_stamp():
    """Red ink office stamp: 칼퇴 (clocked out on the dot) ... at 87%."""
    w, h = 470, 300
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    ink = (225, 40, 60)
    d.rounded_rectangle([8, 8, w - 9, h - 9], radius=28, outline=ink, width=14, fill=(255, 255, 255, 150))
    d.rounded_rectangle([30, 30, w - 31, h - 31], radius=18, outline=ink, width=4)
    t = text_line("칼퇴 😎", 120, fill=ink, stroke=WHITE, sw=0, shadow=False)
    im.alpha_composite(t, ((w - t.width) // 2, 34))
    s = text_line("청소 진행률 87%", 44, fill=ink, stroke=WHITE, sw=0, shadow=False)
    im.alpha_composite(s, ((w - s.width) // 2, h - s.height - 36))
    return im
KALTOE = kaltoe_stamp()
def icon_badge(size=470):
    ic = Image.open(f"{S}/icon/atommoon_icon_800.png").convert("RGBA").resize((size, size), Image.LANCZOS)
    m = Image.new("L", (size, size), 0); ImageDraw.Draw(m).ellipse([0, 0, size - 1, size - 1], fill=255)
    ic.putalpha(m)
    ring = Image.new("RGBA", (size + 28, size + 28), (0, 0, 0, 0))
    ImageDraw.Draw(ring).ellipse([0, 0, size + 27, size + 27], fill=WHITE)
    ring.alpha_composite(ic, (14, 14))
    return with_shadow(ring, 10, 14, 160)
ICON = icon_badge()
OUT_NAME = text_line("아톰문", 128, sw=14)
OUT_SUB = text_line("헬멧 쓴 아기 [승유]의 성장 일기", 50, sw=7)

def sub_button(on):
    w, h = 400, 128
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=h // 2, fill=(229, 229, 229) if on else (255, 0, 51))
    d.text((w / 2, h / 2 + 2), "구독중" if on else "구독", font=font(64), fill=(60, 60, 60) if on else WHITE, anchor="mm")
    return with_shadow(im, 8, 10, 140)
SUB_OFF, SUB_ON = sub_button(False), sub_button(True)
POINTER = emoji_img("👆", 120)
HEART = emoji_img("💛", 70)


# cleaning work log card pieces
CARD_HEAD = text_line("🧹 승유 청소 업무 일지", 60, fill=WHITE, stroke=NAVY, sw=0, shadow=False)
def _row(txt):
    size = 54
    im = text_line(txt, size, fill=NAVY, hl=(232, 74, 95), stroke=WHITE, sw=0, shadow=False)
    while im.width > 820:
        size -= 2; im = text_line(txt, size, fill=NAVY, hl=(232, 74, 95), stroke=WHITE, sw=0, shadow=False)
    return im
CARD_ROWS = [_row(c) for c in ["🧹 장비: [보행기 + 밀대] (업그레이드)", "✨ 청소 진행률: [87%]",
                                "🤭 근무 중 딴짓: [1회]", "😎 퇴근: [칼퇴] (뒤도 안 돌아봄)"]]
CARD_EN = text_line("Work log: 87% cleaned, 100% clocked out", 38, fill=(120, 130, 175), stroke=WHITE, sw=0,
                    path=PEN, shadow=False)

def seal():
    """Round red '참 잘했어요' (well done!) teacher stamp."""
    R = 118
    im = Image.new("RGBA", (2 * R + 20, 2 * R + 20), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    ink = (225, 40, 60)
    d.ellipse([10, 10, 2 * R + 9, 2 * R + 9], outline=ink, width=12, fill=(255, 255, 255, 70))
    d.ellipse([34, 34, 2 * R - 15, 2 * R - 15], outline=ink, width=4)
    t1 = text_line("참", 74, fill=ink, stroke=WHITE, sw=0, shadow=False)
    t2 = text_line("잘했어요", 50, fill=ink, stroke=WHITE, sw=0, shadow=False)
    im.alpha_composite(t1, (R + 10 - t1.width // 2, R - 30 - t1.height // 2))
    im.alpha_composite(t2, (R + 10 - t2.width // 2, R + 34 - t2.height // 2))
    return im
SEAL = seal()
def crop_view(frame, cx, cy, z, out_w=W, out_h=H):
    h = SH / z; w = h * out_w / out_h
    if w > SW: w = SW; h = w * out_h / out_w
    x0 = min(max(cx - w / 2, 0), SW - w); y0 = min(max(cy - h / 2, 0), SH - h)
    im = frame.resize((out_w, out_h), Image.LANCZOS, box=(x0, y0, x0 + w, y0 + h))
    return im.filter(ImageFilter.UnsharpMask(radius=2, percent=40, threshold=2))

def cam_box(cx, cy, z):
    h = SH / z; w = h * W / H
    if w > SW: w = SW; h = w * H / W
    x0 = min(max(cx - w / 2, 0), SW - w); y0 = min(max(cy - h / 2, 0), SH - h)
    return x0, y0, w, h

def to_out(sx, sy, cam):
    x0, y0, w, h = cam_box(*cam)
    return (sx - x0) * W / w, (sy - y0) * H / h

def burst_zoom(t):
    z = 1.0
    for tb, _, _ in BURSTS:
        if tb - 0.08 <= t <= tb + 1.4:
            k = ease_out((t - tb + 0.08) / 0.16) * (1 - smooth((t - tb - 0.8) / 0.6))
            z = max(z, 1 + 0.1 * k)
    return z

SHAKES = [(tb, 12) for tb, _, _ in BURSTS] + [(CLANG_T, 16), (STAMP_T + 0.16, 10)]
def shake(t):
    dx = dy = 0.0
    for tb, amp0 in SHAKES:
        dt = t - tb
        if 0 <= dt <= 0.45:
            amp = amp0 * math.exp(-dt / 0.12)
            dx += amp * math.sin(2 * math.pi * 17 * dt); dy += amp * math.cos(2 * math.pi * 13 * dt)
    return dx, dy

def overlays(img, t, cam):
    for b in AMBIENT:                                    # soap bubbles and sparkles drifting up
        dt = t - b["t0"]
        if dt < 0: continue
        y = 1980 - b["v"] * dt
        if y < 420: continue
        x = b["x"] + b["wob"] * math.sin(b["fq"] * 2 * math.pi * dt + b["ph"])
        a = min(1, dt / 0.6) * min(1, (y - 420) / 300) * 0.42
        put(img, scaled(emoji_img(b["e"], int(b["s"])), 1, a), x, y)
    if cam is not None:
        for to, px, py in STROKE_OUT:                     # sparkles where the mop just passed
            dt = t - to
            if 0 <= dt <= 0.9:
                ox, oy = to_out(px + 90, py, cam)
                for k, (fx, fy, sz) in enumerate(SPARKS):
                    kt = dt - 0.05 * k
                    if kt < 0: continue
                    s = sz * (0.3 + 0.7 * ease_out_back(kt / 0.25)) * (1 + 0.15 * math.sin(kt * 20))
                    put(img, scaled(SPARK, s, 1 - clamp01((kt - 0.55) / 0.3), rot=20 * math.sin(kt * 6 + k)),
                        ox + fx * 150, oy + fy * 60 - 40 * ease_out(kt / 0.8))
    if DRIVE[0] + 0.2 <= t < DRIVE[1]:                   # exhaust puffs: full throttle
        a = clamp01((t - DRIVE[0] - 0.2) / 0.2) * clamp01((DRIVE[1] - t) / 0.3)
        for k in range(4):
            pt = (t - DRIVE[0] + 0.25 * k) % 1.0
            side = -1 if k % 2 == 0 else 1
            x = 540 + side * (330 + 160 * pt)
            put(img, scaled(PUFF if side > 0 else PUFF.transpose(Image.FLIP_LEFT_RIGHT), 0.6 + 0.6 * pt,
                            a * (1 - pt) * 0.9), x, 1180 + 60 * pt - 30 * k % 60)
    if BREAK[0] <= t < BREAK[1] + 0.3:                   # music notes: playing with the tray toys
        for k in range(4):
            nt = (t - BREAK[0] - 0.3 * k)
            if nt < 0: continue
            nt %= 1.3
            a = (1 - clamp01((nt - 0.9) / 0.4)) * clamp01((BREAK[1] + 0.3 - t) / 0.3)
            put(img, scaled(NOTE[k % 2], 0.6 + 0.4 * ease_out(nt / 0.3), a, rot=15 * math.sin(nt * 5 + k)),
                220 + 90 * k + 30 * math.sin(nt * 4), 980 - 220 * nt)
    dt = t - LIFT_T                                       # confetti for the big declaration
    if 0 <= dt <= 1.5:
        for k in range(10):
            kt = dt - 0.04 * k
            if kt < 0: continue
            ang = -math.pi / 2 + (k - 4.5) * 0.3
            r = 80 + 420 * ease_out(kt / 1.0)
            put(img, scaled(PARTY[k % 5], 0.4 + 0.6 * ease_out_back(kt / 0.3), 1 - clamp01((kt - 1.0) / 0.4),
                            rot=25 * math.sin(kt * 6 + k)), 420 + r * math.cos(ang) * 1.2, 760 + r * math.sin(ang) * 0.75 + 200 * kt * kt)
    for tb, label, (bx, by) in BURSTS:
        dt = t - tb
        if -0.02 <= dt <= 0.95:
            s = 0.25 + 0.75 * ease_out_back(dt / 0.22)
            s *= 1 + 0.04 * math.sin(dt * 28) * math.exp(-dt * 4)
            a = 1 - clamp01((dt - 0.75) / 0.2)
            put(img, scaled(BURST[label], s * 0.72, a, rot=-8 + 6 * math.sin(dt * 9)), bx, by)
    dt = t - STAMP_T                                      # 칼퇴 stamp lands
    if 0 <= dt and t < MAIN_T - 3.0:
        s = 2.2 - 1.2 * ease_out(dt / 0.18)
        a = clamp01(dt / 0.08) * clamp01((MAIN_T - 3.0 - t) / 0.15)
        put(img, scaled(KALTOE, s * 0.92, a, rot=-9), 560, 600)
    return img

def chrome(img, t, seg, captions=True):
    """Hook (KO + EN), title pill, cleaning gauge, speed badge and bilingual captions."""
    if t < 2.6:
        out = clamp01((t - 2.15) / 0.2)
        for k, (line, y) in enumerate(zip(HOOK, HOOK_Y)):
            lt = t - 0.1 - 0.35 * k
            if lt < 0: continue
            s = (0.3 + 0.7 * ease_out_back(lt / 0.3)) * (1 + 0.03 * math.sin(lt * 6))
            put(img, scaled(line, s * (1 - 0.3 * out), 1 - out), 540, y - 140 * out)
        lt = t - 0.8
        if lt > 0:
            put(img, scaled(HOOK_EN, 1, clamp01(lt / 0.3) * (1 - out)), 540, 1630 - 140 * out)
    if t >= 2.0:
        k = ease_out_back((t - 2.0) / 0.45)
        put(img, TITLE, 540, -120 + (250 + 120) * k)
        put(img, scaled(TITLE_TAG, 1, clamp01((t - 2.3) / 0.3)), 540, 358)
    if not captions:
        return
    if GAUGE[0] <= t < GAUGE[1]:
        a = clamp01((t - GAUGE[0]) / 0.25) * clamp01((GAUGE[1] - t) / 0.2)
        cs = ease_out_back((t - GAUGE[0]) / 0.35)
        lvl = gauge_level(t)
        bump = 1
        for to, _, _ in STROKE_OUT:
            bump += 0.06 * math.exp(-((t - to - 0.2) / 0.1) ** 2)
        put(img, scaled(gauge_img(lvl), max(0.05, cs) * bump, a), 200, 485)
    if BREAK[0] <= t < BREAK[1]:
        a = clamp01((t - BREAK[0]) / 0.2) * clamp01((BREAK[1] - t) / 0.15)
        put(img, scaled(REST, ease_out_back((t - BREAK[0]) / 0.3), a), 880, 610)
    if seg[3] == 2:
        a = clamp01((t - seg[0]) / 0.2) * clamp01((seg[1] - t) / 0.15)
        put(img, scaled(SPEED, 1, a), 905, 485)
    for (a, b, ko, _), cap in zip(CAPTIONS, CAP_IMG):
        if a <= t < b:
            lt, rem = t - a, b - t
            s = 0.6 + 0.4 * ease_out_back(lt / 0.28)
            if "!" in ko:
                s *= 1 + 0.05 * math.sin(lt * 20) * math.exp(-lt * 3)
            al = clamp01(lt / 0.1)
            if rem < 0.12:
                al *= rem / 0.12
            put(img, scaled(cap, s, al), 540, CAP_Y)

def warm(img, glow=0.06):
    """Bright living-room look: a soft bloom and a touch of warmth."""
    soft = img.filter(ImageFilter.GaussianBlur(14))
    img = Image.blend(img, soft, glow)
    r, g, b = img.split()
    r = r.point(lambda v: min(255, int(v * 1.03 + 3)))
    b = b.point(lambda v: int(v * 0.98))
    return Image.merge("RGB", (r, g, b))

def draw_crop(frame, t, seg):
    cx, cy, z = keyed(seg[5], t)
    z *= burst_zoom(t)
    lt = t - seg[0]
    z *= 1 + 0.05 * (1 - ease_out(lt / 0.3)) if seg[0] > 0 else 1      # settle on every cut
    dx, dy = shake(t)
    cam = (cx + dx, cy + dy, z)
    img = warm(crop_view(frame, *cam))
    overlays(img, t, cam)
    chrome(img, t, seg)
    return img

_card = {}
def draw_card(frame, t, seg):
    """Freeze on him mopping with today's work log: rows pop in, then the '참 잘했어요' stamp lands."""
    lt = t - seg[0]
    if "bg" not in _card:
        bg = crop_view(frame, 560, 1080, 1.36).filter(ImageFilter.GaussianBlur(20))
        _card["bg"] = Image.blend(bg, Image.new("RGB", (W, H), (14, 26, 70)), 0.45)
        card = Image.new("RGBA", (940, 1040), (0, 0, 0, 0)); d = ImageDraw.Draw(card)
        d.rounded_rectangle([0, 0, 939, 1039], radius=26, fill=(255, 250, 240, 255), outline=YELLOW, width=8)
        d.rounded_rectangle([0, 0, 939, 120], radius=26, fill=NAVY)
        d.rectangle([0, 90, 939, 120], fill=NAVY)
        card.alpha_composite(CARD_HEAD, ((940 - CARD_HEAD.width) // 2, (120 - CARD_HEAD.height) // 2 + 4))
        photo = frame.resize((330, 400), Image.LANCZOS, box=PHOTO_BOX)
        ph = Image.new("RGBA", (350, 420), WHITE); ph.paste(warm(photo, 0.04), (10, 10))
        card.alpha_composite(with_shadow(ph.rotate(-3, resample=Image.BICUBIC, expand=True), 6, 8, 110), (240, 140))
        for k in range(4):
            y = 680 + 84 * k
            d.line([(60, y), (880, y)], fill=(232, 228, 240), width=3)
        card.alpha_composite(CARD_EN, (940 - CARD_EN.width - 40, 968))
        _card["card"] = card
    img = _card["bg"].copy()
    for b in AMBIENT[:14]:
        y = (1900 - (t * 90 + b["x"] * 1.3) % 1500)
        put(img, scaled(emoji_img(b["e"], int(b["s"])), 1, 0.35), b["x"], y)
    card = _card["card"].copy()
    for k, row in enumerate(CARD_ROWS):
        rt = lt - 0.35 - 0.3 * k
        if rt > 0:
            s = 0.4 + 0.6 * ease_out_back(rt / 0.25)
            r = scaled(row, s, clamp01(rt / 0.1))
            card.alpha_composite(r, (int(70 + row.width * (1 - s) / 2), int(640 + 84 * k - r.height / 2)))
    st = lt - 1.75
    if st > 0:
        s = 2.0 - 1.0 * ease_out(st / 0.18)
        sp = scaled(SEAL, s, clamp01(st / 0.1), rot=-12)
        card.alpha_composite(sp, (int(762 - sp.width / 2), int(420 - sp.height / 2)))
    cs = 1.15 - 0.15 * ease_out_back(lt / 0.4)
    put(img, scaled(with_shadow(card, 16, 20, 170), cs, rot=-2 + 2 * (1 - smooth(lt / 0.5))), 540, 1020)
    if lt < 0.3:
        img = Image.blend(img, Image.new("RGB", (W, H), (255, 250, 235)), 0.6 * (1 - lt / 0.3))
    chrome(img, t, seg, captions=False)
    return img
PHOTO_BOX = (390, 560, 910, 1190)

def draw_outro(last, t):
    dt = t - OUTRO_T
    base = last.filter(ImageFilter.GaussianBlur(18 * smooth(dt / 0.4))) if dt > 0 else last
    k = smooth(dt / 0.4)
    img = Image.blend(base, Image.new("RGB", (W, H), (14, 26, 70)), 0.58 * k)
    for j in range(12):
        y = (1900 - ((dt * 160 + j * 170) % 1700))
        x = 90 + (j * 83) % 900 + 18 * math.sin(dt * 2 + j)
        put(img, scaled(emoji_img("✨" if j % 2 else "🫧", 40 + (j * 7) % 26), 1, 0.45 * k), x, y)
    s = ease_out_back((dt - 0.12) / 0.45)
    if s > 0:
        put(img, scaled(ICON, max(0.05, s), rot=4 * math.sin(dt * 3)), 540, 690)
    s = ease_out_back((dt - 0.35) / 0.35)
    if s > 0:
        put(img, scaled(OUT_NAME, max(0.05, s)), 540, 1030)
    a = clamp01((dt - 0.5) / 0.3)
    if a > 0:
        put(img, scaled(OUT_SUB, 1, a), 540, 1140 + 20 * (1 - a))
    s = ease_out_back((dt - 0.65) / 0.35)
    tap = 1.4
    if s > 0:
        press = 1 - 0.12 * math.exp(-((dt - tap) / 0.07) ** 2)
        put(img, scaled(SUB_ON if dt >= tap else SUB_OFF, max(0.05, s) * press), 540, 1290)
    pa = clamp01((dt - 0.9) / 0.2) * (1 - clamp01((dt - tap - 0.5) / 0.3))
    if pa > 0:
        pk = smooth((dt - 0.95) / (tap - 0.95))
        put(img, scaled(POINTER, 1, pa), lerp(800, 600, pk), lerp(1520, 1370, pk))
    if dt >= tap:
        ht = dt - tap
        for j in range(6):
            spread = [0.0, 0.12, 0.25][j % 3]
            ang = math.pi + spread if j < 3 else -spread
            r = 170 + 230 * ease_out(ht / 0.8)
            put(img, scaled(HEART, 0.6 + 0.4 * ease_out(ht / 0.3), 1 - clamp01((ht - 0.7) / 0.4)),
                540 + r * math.cos(ang), 1290 + r * math.sin(ang))
    return img

# ---------------------------------------------------------------- io
def frames(start, dur, speed):
    if speed > 1:
        tf = "setpts=PTS/%d,fps=30," % speed
    elif speed < 1:
        tf = "setpts=%g*PTS,minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1," % (1 / speed)
    else:
        tf = "fps=30,"
    vf = tf + DECODE
    cmd = ["ffmpeg", "-v", "fatal", "-ss", f"{start:.3f}", "-t", f"{dur * speed + 0.3:.3f}", "-i", SRC,
           "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    n = SW * SH * 3
    while True:
        buf = p.stdout.read(n)
        if len(buf) < n: break
        yield Image.frombuffer("RGB", (SW, SH), buf, "raw", "RGB", 0, 1)
    p.stdout.close(); p.wait()

def main():
    want = None if STILLS is None else {int(round(s * FPS)): s for s in STILLS}
    enc = None
    if want is None:
        enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                                "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "slow", "-crf", "16",
                                "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709",
                                "-color_trc", "bt709", "-movflags", "+faststart", OUT], stdin=subprocess.PIPE)
    def emit(i, img):
        if want is None:
            enc.stdin.write(img.tobytes())
        elif i in want:
            img.save(f"{OUT}/still_{want[i]:05.2f}.jpg", quality=88)
    def needed(i):
        return want is None or i in want or i >= int(round(MAIN_T * FPS)) - 1
    i = 0
    last = None
    for seg in EDL:
        o0, o1, s0, speed, kind = seg[:5]
        n = int(round((o1 - o0) * FPS))
        if kind == "card":
            fr = next(frames(s0, 0.1, 1))
            for j in range(n):
                if needed(i):
                    last = draw_card(fr, i / FPS, seg); emit(i, last)
                i += 1
            continue
        j = 0
        for fr in frames(s0, o1 - o0, speed):
            if j >= n: break
            if needed(i):
                img = draw_crop(fr, i / FPS, seg); last = img
                emit(i, img)
            i += 1; j += 1
        while j < n:                       # pad if the decoder came up short
            if last is not None: emit(i, last)
            i += 1; j += 1
    while i < TOTAL_N:
        if needed(i):
            emit(i, draw_outro(last, i / FPS))
        i += 1
    if enc:
        enc.stdin.close(); enc.wait()
    print("frames", i)

main()

