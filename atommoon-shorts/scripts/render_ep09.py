"""EP09 '선물 받고 함박웃음' Short -- a healing cut in the EP01 style with Korean + English captions for viewers
around the world: a smile-delivery hook -> the new toy from Mom & Dad -> '고마워요!' big smile (again in slow
motion, warm glow) -> 2x tour of the toy -> tiny busy fingers -> his real babbling = 'thank you' -> a message to
viewers -> a letter card to Mom & Dad.

usage: render_ep09.py SCRATCH SRC.mp4 OUT.mp4|STILLS_DIR [--stills t1,t2,...]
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

# edit decision list: (out_start, out_end, src_start, speed, kind, camera keys [(out_t, cx, cy, z)])
EDL = [
    (0.0, 2.5, 3.6, 1, "crop", [(0.0, 420, 960, 1.3), (2.5, 410, 950, 1.42)]),
    (2.5, 5.0, 0.0, 1, "crop", [(2.5, 450, 1000, 1.25), (5.0, 450, 990, 1.3)]),
    (5.0, 6.5, 2.5, 1, "crop", [(5.0, 430, 980, 1.3), (6.5, 410, 960, 1.4)]),
    (6.5, 8.9, 4.0, 0.5, "crop", [(6.5, 380, 880, 1.6), (8.9, 360, 860, 1.9)]),
    (8.9, 10.3, 5.2, 1, "crop", [(8.9, 420, 960, 1.35), (10.3, 430, 970, 1.3)]),
    (10.3, 14.3, 6.6, 2, "crop", [(10.3, 480, 1000, 1.25), (14.3, 480, 1000, 1.25)]),
    (14.3, 18.3, 15.0, 2, "crop", [(14.3, 500, 1000, 1.2), (16.3, 520, 1050, 1.08), (18.3, 540, 1100, 1.0)]),
    (18.3, 21.3, 23.0, 1, "crop", [(18.3, 560, 1150, 1.05), (21.3, 560, 1150, 1.1)]),
    (21.3, 24.3, 38.0, 1, "crop", [(21.3, 540, 1100, 1.0), (24.3, 520, 1080, 1.06)]),
    (24.3, 27.3, 4.5, 0, "card", None),
]
MAIN_T = 27.3
OUTRO_T = MAIN_T
TOTAL_N = int(round((MAIN_T + 2.8) * FPS))
THANKS_T = 5.0                          # looks up with the big smile: '고마워요!'
SLOW = (6.5, 8.9)
BABBLE = [22.3, 23.6]                   # his real babbling (src 39.0, 40.3)
BURSTS = []

# (start, end, korean, english)
CAPTIONS = [
    (2.5, 5.0, "아빠 엄마가 사준 [새 장난감] 🎁", "A new toy from Mom & Dad 🎁"),
    (5.0, 6.5, "아빠 엄마, [고마워요]! 😆", "Thank you, Mom & Dad!"),
    (6.5, 8.9, "[함박웃음] 슬로우로 한 번 더 💛", "That smile, in slow motion 💛"),
    (8.9, 10.3, "보기만 해도 힐링… 🥹", "Instant healing…"),
    (10.3, 12.3, "구슬도 돌려보고~ 🌀", "Spinning the beads~"),
    (12.3, 14.3, "버튼도 눌러보고~ 🎵", "Pressing the buttons~"),
    (14.3, 16.3, "톱니바퀴도 빙글빙글 ⚙️", "Round and round go the gears"),
    (16.3, 18.3, "선물이 너무 좋아요 💛", "I love my present!"),
    (18.3, 21.3, "고사리 손으로 [꼼지락] 🤏", "Tiny busy fingers 🤏"),
    (21.3, 22.9, "옹알옹알~ (번역: [고마워요]!)", "Baby talk for 'Thank you!'"),
    (22.9, 24.3, "이 웃음이 여러분께도 닿기를 💛", "May this smile brighten your day 💛"),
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




# ---------------------------------------------------------------- sprites (EP01 look, warm)
HOOK = [text_line("오늘 하루 지친 당신에게", 88), text_line("[함박웃음] 배달 왔어요 💛", 100)]
HOOK_EN = text_line("A big smile, delivered to you 💛", 52, fill=(255, 245, 220), sw=6)
HOOK_Y = (1360, 1500)

def caption_img(ko, en, size=84, max_w=960):
    im = text_line(ko, size)
    while im.width > max_w and size > 64:
        size -= 4; im = text_line(ko, size)
    e = text_line(en, 48, fill=(255, 245, 220), sw=6)
    while e.width > max_w:
        e = text_line(en, int(48 * max_w / e.width), fill=(255, 245, 220), sw=6)
    return stack([im, e], gap=-26)
CAP_IMG = [caption_img(ko, en) for _, _, ko, en in CAPTIONS]
CAP_Y = 1370

def title_pill():
    size = 62
    while True:
        t = text_line("선물 받고 [함박웃음] 8개월 아기 💛", size, fill=NAVY, hl=(232, 74, 95), stroke=WHITE, sw=0)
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
SLOWMO = pill("🐢 슬로우 모션", 40, (255, 77, 109, 230), WHITE, 72)
BURST = {}

rng = random.Random(21)
AMBIENT = []
_t = 0.3
while _t < MAIN_T:
    AMBIENT.append(dict(t0=_t, x=rng.uniform(70, 1010), v=rng.uniform(120, 220), s=rng.uniform(40, 64),
                        wob=rng.uniform(14, 30), fq=rng.uniform(0.5, 1.2), ph=rng.uniform(0, 6.28), e=rng.choice("💛🤍✨")))
    _t += rng.uniform(0.5, 0.9)
SPARK = emoji_img("✨", 90)
HEART_BIG = emoji_img("💛", 150)
HEARTS = [emoji_img(e, 70) for e in "💛🧡🤍💖"]
GIFT = emoji_img("🎁", 140)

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

# letter card pieces
INK = (70, 62, 84)
CARD_HEAD = text_line("💌 To. 아빠 엄마", 62, fill=NAVY, stroke=WHITE, sw=0, shadow=False)
CARD_ROWS = [text_line(c, 62, fill=INK, stroke=WHITE, sw=0, path=PEN, shadow=False) for c in
             ["새 장난감 정말 고마워요!", "매일매일 이렇게 웃을게요 😆", "보는 분들도 모두 행복하세요 🌈", "From. 승유 💛"]]
CARD_EN = text_line("Thank you, Mom & Dad! - Seungyu", 40, fill=(150, 140, 170), stroke=WHITE, sw=0, path=PEN, shadow=False)

def seal():
    """Round '고마워요' heart seal."""
    R = 118
    im = Image.new("RGBA", (2 * R + 20, 2 * R + 20), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    red = (232, 74, 95)
    d.ellipse([10, 10, 2 * R + 9, 2 * R + 9], outline=red, width=12, fill=(255, 255, 255, 70))
    d.ellipse([34, 34, 2 * R - 15, 2 * R - 15], outline=red, width=4)
    t = text_line("고마워요", 56, fill=red, stroke=WHITE, sw=0, shadow=False)
    hrt = emoji_img("💛", 54)
    im.alpha_composite(t, (R + 10 - t.width // 2, R - 4 - t.height // 2))
    im.alpha_composite(hrt, (R + 10 - hrt.width // 2, R + 30))
    return im
SEAL = seal()


# ---------------------------------------------------------------- views
def crop_view(frame, cx, cy, z, out_w=W, out_h=H):
    h = SH / z; w = h * out_w / out_h
    if w > SW: w = SW; h = w * out_h / out_w
    x0 = min(max(cx - w / 2, 0), SW - w); y0 = min(max(cy - h / 2, 0), SH - h)
    im = frame.resize((out_w, out_h), Image.LANCZOS, box=(x0, y0, x0 + w, y0 + h))
    return im.filter(ImageFilter.UnsharpMask(radius=2, percent=40, threshold=2))

def burst_zoom(t):
    z = 1.0
    for tb, _, _ in BURSTS:
        if tb - 0.08 <= t <= tb + 1.4:
            k = ease_out((t - tb + 0.08) / 0.16) * (1 - smooth((t - tb - 0.8) / 0.6))
            z = max(z, 1 + 0.16 * k)
    return z

def shake(t):
    dx = dy = 0.0
    for tb, _, _ in BURSTS:
        dt = t - tb
        if 0 <= dt <= 0.45:
            amp = 12 * math.exp(-dt / 0.12)
            dx += amp * math.sin(2 * math.pi * 17 * dt); dy += amp * math.cos(2 * math.pi * 13 * dt)
    return dx, dy



def in_slow(t):
    return SLOW[0] <= t < SLOW[1]

def overlays(img, t):
    for b in AMBIENT:                                    # slow floating hearts
        dt = t - b["t0"]
        if dt < 0: continue
        y = 1980 - b["v"] * dt
        if y < 420: continue
        x = b["x"] + b["wob"] * math.sin(b["fq"] * 2 * math.pi * dt + b["ph"])
        a = min(1, dt / 0.6) * min(1, (y - 420) / 300) * 0.5
        put(img, scaled(emoji_img(b["e"], int(b["s"])), 1, a), x, y)
    dt = t - 2.5                                          # the gift pops in
    if 0 <= dt <= 1.4:
        s = ease_out_back(dt / 0.3) * (1 + 0.06 * math.sin(dt * 10))
        put(img, scaled(GIFT, max(0.05, s), 1 - clamp01((dt - 1.1) / 0.3), rot=10 * math.sin(dt * 6)), 860, 780)
    for tb in (THANKS_T, SLOW[0] + 0.9):                  # heart bursts on the smile
        dt = t - tb
        if 0 <= dt <= 1.2:
            put(img, scaled(HEART_BIG, 0.3 + 0.9 * ease_out_back(dt / 0.3), 1 - clamp01((dt - 0.8) / 0.4)), 820, 640 - 60 * dt)
            for k in range(8):
                ang = -math.pi / 2 + (k - 3.5) * 0.42
                r = 90 + 420 * ease_out(dt / 0.9)
                put(img, scaled(HEARTS[k % 4], 0.6 + 0.4 * ease_out_back(dt / 0.3), 1 - clamp01((dt - 0.7) / 0.5)),
                    540 + r * math.cos(ang) * 1.2, 900 + r * math.sin(ang) * 0.8)
    for tb in BABBLE:                                     # babble -> little speech hearts
        dt = t - tb
        if 0 <= dt <= 0.9:
            for k in range(3):
                kt = dt - 0.12 * k
                if kt < 0: continue
                put(img, scaled(HEARTS[k], 0.5 + 0.5 * ease_out_back(kt / 0.3), 1 - clamp01((kt - 0.6) / 0.3)),
                    430 + 120 * k, 760 - 200 * ease_out(kt / 0.8))
    return img

def chrome(img, t, seg, captions=True):
    """Hook (KO + EN), title pill, speed badges and bilingual captions."""
    if t < 2.6:
        out = clamp01((t - 2.35) / 0.2)
        for k, (line, y) in enumerate(zip(HOOK, HOOK_Y)):
            lt = t - 0.1 - 0.35 * k
            if lt < 0: continue
            s = (0.3 + 0.7 * ease_out_back(lt / 0.3)) * (1 + 0.03 * math.sin(lt * 6))
            put(img, scaled(line, s * (1 - 0.3 * out), 1 - out), 540, y - 140 * out)
        lt = t - 0.8
        if lt > 0:
            put(img, scaled(HOOK_EN, 1, clamp01(lt / 0.3) * (1 - out)), 540, 1630 - 140 * out)
    if t >= 2.2:
        k = ease_out_back((t - 2.2) / 0.45)
        put(img, TITLE, 540, -120 + (250 + 120) * k)
        put(img, scaled(TITLE_TAG, 1, clamp01((t - 2.5) / 0.3)), 540, 358)
    if seg[3] == 2:
        a = clamp01((t - seg[0]) / 0.2) * clamp01((seg[1] - t) / 0.15)
        put(img, scaled(SPEED, 1, a), 920, 470)
    if in_slow(t):
        a = clamp01((t - SLOW[0]) / 0.2) * clamp01((SLOW[1] - t) / 0.15)
        put(img, scaled(SLOWMO, 1, a), 880, 470)
    if not captions:
        return
    for (a, b, *_), cap in zip(CAPTIONS, CAP_IMG):
        if a <= t < b:
            lt, rem = t - a, b - t
            s = 0.6 + 0.4 * ease_out_back(lt / 0.28)
            al = clamp01(lt / 0.1)
            if rem < 0.12:
                al *= rem / 0.12
            put(img, scaled(cap, s, al), 540, CAP_Y)

def warm(img, glow=0.16):
    """Healing look: a soft bloom and a touch of warmth."""
    soft = img.filter(ImageFilter.GaussianBlur(14))
    img = Image.blend(img, soft, glow)
    r, g, b = img.split()
    r = r.point(lambda v: min(255, int(v * 1.035 + 3)))
    b = b.point(lambda v: int(v * 0.965))
    return Image.merge("RGB", (r, g, b))

def draw_crop(frame, t, seg):
    cx, cy, z = keyed(seg[5], t)
    lt = t - seg[0]
    z *= 1 + 0.05 * (1 - ease_out(lt / 0.3)) if seg[0] > 0 else 1      # gentle settle on every cut
    img = warm(crop_view(frame, cx, cy, z), 0.26 if in_slow(t) else 0.14)
    overlays(img, t)
    chrome(img, t, seg)
    return img

_card = {}
def draw_card(frame, t, seg):
    """Freeze on the big smile with a letter to Mom & Dad: lines write in, then the heart seal lands."""
    lt = t - seg[0]
    if "bg" not in _card:
        bg = crop_view(frame, 420, 960, 1.3).filter(ImageFilter.GaussianBlur(20))
        _card["bg"] = Image.blend(bg, Image.new("RGB", (W, H), (70, 40, 60)), 0.4)
        card = Image.new("RGBA", (940, 1040), (0, 0, 0, 0)); d = ImageDraw.Draw(card)
        d.rounded_rectangle([0, 0, 939, 1039], radius=26, fill=(255, 250, 240, 255), outline=(255, 190, 200), width=8)
        d.rounded_rectangle([0, 0, 939, 120], radius=26, fill=(255, 214, 222))
        d.rectangle([0, 90, 939, 120], fill=(255, 214, 222))
        card.alpha_composite(CARD_HEAD, ((940 - CARD_HEAD.width) // 2, (120 - CARD_HEAD.height) // 2 + 4))
        photo = frame.resize((330, 400), Image.LANCZOS, box=(150, 600, 530, 1060))
        ph = Image.new("RGBA", (350, 420), WHITE); ph.paste(warm(photo, 0.1), (10, 10))
        card.alpha_composite(with_shadow(ph.rotate(-3, resample=Image.BICUBIC, expand=True), 6, 8, 110), (285, 140))
        for k in range(4):
            y = 690 + 74 * k
            d.line([(60, y), (880, y)], fill=(240, 226, 220), width=3)
        card.alpha_composite(CARD_EN, (940 - CARD_EN.width - 40, 960))
        _card["card"] = card
    img = _card["bg"].copy()
    card = _card["card"].copy()
    for k, row in enumerate(CARD_ROWS):
        rt = lt - 0.35 - 0.32 * k
        if rt > 0:                                       # each line 'writes' in left to right
            w = int(row.width * clamp01(rt / 0.35))
            if w > 2:
                card.alpha_composite(row.crop((0, 0, w, row.height)), (70, 618 + 74 * k))
    st = lt - 1.9
    if st > 0:
        s = 2.0 - 1.0 * ease_out(st / 0.18)
        sp = scaled(SEAL, s, clamp01(st / 0.1), rot=-12)
        card.alpha_composite(sp, (int(790 - sp.width / 2), int(880 - sp.height / 2)))
    cs = 1.15 - 0.15 * ease_out_back(lt / 0.4)
    put(img, scaled(with_shadow(card, 16, 20, 170), cs, rot=-2 + 2 * (1 - smooth(lt / 0.5))), 540, 1020)
    if lt < 0.3:
        img = Image.blend(img, Image.new("RGB", (W, H), (255, 245, 235)), 0.7 * (1 - lt / 0.3))
    chrome(img, t, seg, captions=False)
    return img

def draw_outro(last, t):
    dt = t - OUTRO_T
    base = last.filter(ImageFilter.GaussianBlur(18 * smooth(dt / 0.4))) if dt > 0 else last
    k = smooth(dt / 0.4)
    img = Image.blend(base, Image.new("RGB", (W, H), (14, 26, 70)), 0.58 * k)
    for j in range(12):
        y = (1900 - ((dt * 160 + j * 170) % 1700))
        x = 90 + (j * 83) % 900 + 18 * math.sin(dt * 2 + j)
        put(img, scaled(emoji_img("✨" if j % 2 else "🎵", 40 + (j * 7) % 26), 1, 0.45 * k), x, y)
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
    vf = tf + "hqdn3d=1.5:1.5:3:3,eq=saturation=1.1:contrast=1.04"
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

