// 카톡 상품 안내 이미지 그리기(2026-12-28 관리자 요청 — 다른 회사가 오픈채팅 단톡방에 올리는 "상품 안내" 이미지를 두고푸드 모양으로).
// 공용 규칙(packages/shared/src/kakao-cardnews.ts)이 나눈 쪽(표지 · 품절·재입고·신규 · 가격 인상·인하 · 주간 TOP 10 — 2026-12-30 전에는 격주)을
// 1080×1440 PNG로 그립니다. 글꼴은 Pretendard(OFL-1.1, public/assets/fonts/pretendard), 로고는 public/assets/brand.
// ▲▼는 글꼴에 없어 선으로 그립니다. 다른 곳의 상품 사진은 관리자 API(/catalog/admin/kakao-cardnews/image)로 받아 그립니다
// (다른 곳 사진을 캔버스에 바로 그리면 브라우저가 PNG 저장을 막음).
import { apiFetch } from "@/lib/api";
import {
  CARDNEWS_LAYOUT,
  CARDNEWS_PAGE,
  CARDNEWS_SECTION_LABELS,
  cardnewsDayText,
  cardnewsDiffText,
  cardnewsMainChange,
  cardnewsSampleNames,
  cardnewsWon,
  type CardnewsContent,
  type CardnewsItem,
  type CardnewsPick,
  type CardnewsPickGroup,
  type CardnewsPicks,
  type CardnewsPlan,
  type CardnewsPlannedPage,
  type CardnewsPriceRow,
  type CardnewsPriceSection,
  type CardnewsStockSection
} from "@repo/shared/kakao-cardnews";
import { PICK_DELIVERY_LABELS } from "@repo/shared/monthly-picks";

export type CardnewsRenderJob = {
  content: CardnewsContent;
  plan: CardnewsPlan;
  /** 오늘(한국 날짜 YYYY-MM-DD) — 고른 날이 오늘이면 표지 제목이 "오늘의 상품 변동" */
  today: string;
};

export type CardnewsRenderedPage = {
  page: CardnewsPlannedPage;
  blob: Blob;
  /** 미리보기·저장 주소(URL.createObjectURL) — 다 쓰면 revokeCardnewsPages */
  url: string;
};

export type CardnewsRenderOptions = {
  signal?: AbortSignal;
  /** 한 쪽을 다 그릴 때마다(미리보기를 먼저 보여 주기) */
  onPage?: (page: CardnewsRenderedPage, done: number, total: number) => void;
};

type ListSection = CardnewsStockSection | CardnewsPriceSection;
type Weight = 500 | 700 | 800;
type Drawable = HTMLImageElement | HTMLCanvasElement | ImageBitmap;
type Ctx = CanvasRenderingContext2D;
type SymbolKind = "cross" | "restock" | "sparkle" | "up" | "down";
type Tone = { main: string; pale: string };
type Assets = { logo: Drawable | null; trophy: Drawable | null; thumbs: Map<string, Drawable | null> };

const W = CARDNEWS_PAGE.width;
const H = CARDNEWS_PAGE.height;
const L = CARDNEWS_LAYOUT;
const BODY_H = L.bodyBottom - L.bodyTop;
const X0 = 48;
const X1 = W - 48;
const HEADER_H = 128;
const STRIPE_H = 8;

const INK = "#1a1d17";
const MUTED = "#5a6155";
const FAINT = "#8a9184";
const PAGE_BG = "#f4f8f0";
const BRAND_DEEP = "#0d5c3d";
const BRAND = "#138a5b";
const LIME = "#9fe870";
const PALE_GREEN = "#e2f6d5";
const ZEBRA = "#f7faf3";

const TONES: Record<ListSection, Tone> = {
  soldOut: { main: "#3f4650", pale: "#eef0f3" },
  restocked: { main: "#138a5b", pale: "#e4f5ec" },
  newProducts: { main: "#e8590c", pale: "#fff0e4" },
  up: { main: "#e03131", pale: "#ffeceb" },
  down: { main: "#1c64f2", pale: "#e8f0ff" }
};

const SYMBOLS: Record<ListSection, SymbolKind> = { soldOut: "cross", restocked: "restock", newProducts: "sparkle", up: "up", down: "down" };
const RANK_COLORS = ["#f5b301", "#9aa6b2", "#cd7f32"];

const FONT_FAMILY = "DoogoCard";
const FONT_STACK = `${FONT_FAMILY}, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
const FONT_FILES: ReadonlyArray<readonly [string, string]> = [
  ["500", "/assets/fonts/pretendard/Pretendard-Medium.subset.woff2"],
  ["700", "/assets/fonts/pretendard/Pretendard-Bold.subset.woff2"],
  ["800", "/assets/fonts/pretendard/Pretendard-ExtraBold.subset.woff2"]
];
/** 글자 가운데(cy)에서 기준선까지 — 한글·숫자가 줄 가운데 오게 */
const BASELINE_SHIFT = 0.36;

const LOGO_URL = "/assets/brand/doogo-food-logo-white.png";
const TROPHY_URL = "/assets/icons3d/trophy.webp";
const IMAGE_TIMEOUT_MS = 8000;
const IMAGE_CONCURRENCY = 4;
const IMAGE_CACHE_MAX = 120;
const THUMB_PX = 160;

// ── 표지에 쓰는 값(그림 없이 시험할 수 있게 따로) ─────────────────────
export type CardnewsCoverCard = {
  section: ListSection;
  count: number;
  /** "A · B · C 외 39종" */
  sample: string;
  /** 앞 상품 이름 3개까지 — 표지에는 이름이 중간에 잘리지 않게 들어가는 만큼만 */
  names: string[];
  /** "3쪽" · "3~4쪽"(없으면 "") */
  pages: string;
};

function pageRangeText(range: { first: number; last: number } | undefined) {
  if (!range) return "";
  return range.first === range.last ? `${range.first}쪽` : `${range.first}~${range.last}쪽`;
}

/** 표지 카드: 쪽 순서대로 품절 → 재입고·판매 재개 → 신규 상품(있을 때만) → 가격 인상 → 가격 인하 */
export function cardnewsCoverCards(content: Pick<CardnewsContent, ListSection>, plan: Pick<CardnewsPlan, "sections">): CardnewsCoverCard[] {
  const order: ListSection[] = ["soldOut", "restocked", "newProducts", "up", "down"];
  return order
    .filter((section) => section !== "newProducts" || content.newProducts.length > 0)
    .map((section) => {
      const items = (content[section] as ReadonlyArray<{ name: string }>).map((item) => ({ name: item.name.trim() }));
      return {
        section,
        count: items.length,
        sample: items.length > 0 ? cardnewsSampleNames(items, 3) : "",
        names: items.slice(0, 3).map((item) => item.name),
        pages: items.length > 0 ? pageRangeText(plan.sections[section]) : ""
      };
    });
}

/** 바뀐 상품 수(한 상품이 재입고되고 가격도 바뀌면 한 번만) */
export function cardnewsUniqueCount(content: Pick<CardnewsContent, ListSection>) {
  const keys = new Set<string>();
  for (const section of ["soldOut", "restocked", "newProducts", "up", "down"] as const) {
    for (const item of content[section] as ReadonlyArray<{ key: string }>) keys.add(item.key);
  }
  return keys.size;
}

/** TOP 10 쪽 오른쪽 위 글자: 게시한 회차는 기간, 자동 추천은 "최근 7일 판매 기준"(2026-12-30 주간 회차부터 — 그 전 '최근 2주') */
export function cardnewsPicksPeriodText(picks: Pick<CardnewsPicks, "mode" | "period">) {
  return picks.mode === "auto" ? "최근 7일 판매 기준" : picks.period;
}

/** TOP 10 줄의 칩: 건강식품은 국내·해외 배송을 늘, 다른 묶음은 해외 배송일 때만 + 추천 까닭 2개 */
export function cardnewsPickChips(groupKey: CardnewsPickGroup["key"], pick: Pick<CardnewsPick, "delivery" | "reasons">) {
  const chips: Array<{ text: string; color: string; bg: string }> = [];
  if (groupKey === "health" || pick.delivery === "overseas") {
    const overseas = pick.delivery === "overseas";
    chips.push({ text: PICK_DELIVERY_LABELS[pick.delivery], color: overseas ? TONES.down.main : TONES.restocked.main, bg: overseas ? TONES.down.pale : TONES.restocked.pale });
  }
  for (const reason of pick.reasons.slice(0, 2)) chips.push({ text: reason, color: MUTED, bg: "#eef1ea" });
  return chips;
}

// ── 글꼴 ────────────────────────────────────────────────────────────
let fontsReady: Promise<number> | null = null;

/** 두고푸드 이미지 글꼴(Pretendard 500·700·800)을 한 번만 불러옴 — 못 불러오면 기기 글꼴로 그림(다음에 다시 시도) */
export function ensureCardnewsFonts(): Promise<number> {
  if (fontsReady) return fontsReady;
  const loading = (async () => {
    if (typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts) return 0;
    const results = await Promise.allSettled(FONT_FILES.map(async ([weight, file]) => {
      const face = new FontFace(FONT_FAMILY, `url(${file}) format("woff2")`, { weight, style: "normal" });
      await face.load();
      document.fonts.add(face);
    }));
    return results.filter((result) => result.status === "fulfilled").length;
  })();
  fontsReady = loading;
  void loading.then((count) => {
    if (count === 0 && fontsReady === loading) fontsReady = null;
  });
  return loading;
}

// ── 취소·시간 제한 ──────────────────────────────────────────────────
function abortError() {
  return new DOMException("이미지 만들기를 멈췄어요.", "AbortError");
}

export function isCardnewsAbort(error: unknown) {
  return Boolean(error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError");
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

/** 취소되면 기다리지 않고 멈춤(불러오던 사진은 끝까지 받아 다음에 다시 씀) */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

// ── 그림 불러오기 ───────────────────────────────────────────────────
const imageCache = new Map<string, Promise<Drawable | null>>();

function cachedImage(key: string, load: () => Promise<Drawable | null>) {
  const hit = imageCache.get(key);
  if (hit) {
    imageCache.delete(key);
    imageCache.set(key, hit);
    return hit;
  }
  const promise = load().catch(() => null);
  imageCache.set(key, promise);
  void promise.then((value) => {
    // 못 받은 사진은 1분 뒤 다시 받아 봄
    if (!value) setTimeout(() => {
      if (imageCache.get(key) === promise) imageCache.delete(key);
    }, 60_000);
  });
  while (imageCache.size > IMAGE_CACHE_MAX) {
    const oldest = imageCache.keys().next().value;
    if (oldest === undefined) break;
    imageCache.delete(oldest);
  }
  return promise;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
}

function sizeOf(image: Drawable) {
  if (typeof HTMLImageElement !== "undefined" && image instanceof HTMLImageElement) return { width: image.naturalWidth, height: image.naturalHeight };
  return { width: image.width, height: image.height };
}

/** 이 사이트 주소(또는 data·blob)면 바로 그려도 저장이 막히지 않음 */
function isDirectImageUrl(url: string) {
  if (/^(data|blob):/i.test(url)) return true;
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

async function decodeBlob(blob: Blob): Promise<Drawable> {
  if (typeof createImageBitmap === "function") return createImageBitmap(blob);
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = await loadImageElement(objectUrl);
    if (typeof image.decode === "function") await image.decode().catch(() => undefined);
    return image;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function loadProductSource(url: string): Promise<Drawable | null> {
  if (isDirectImageUrl(url)) return withTimeout(loadImageElement(url), IMAGE_TIMEOUT_MS);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
  try {
    const response = await apiFetch(`/catalog/admin/kakao-cardnews/image?u=${encodeURIComponent(url)}`, { silent: true, signal: controller.signal });
    if (!response.ok) return null;
    return await decodeBlob(await response.blob());
  } finally {
    clearTimeout(timer);
  }
}

/** 상품 사진 → 160×160 정사각형(가운데를 채워 자름) — 큰 사진을 그대로 들고 있지 않게 */
async function loadThumb(url: string): Promise<Drawable | null> {
  const source = await loadProductSource(url);
  if (!source) return null;
  try {
    const { width, height } = sizeOf(source);
    if (!width || !height) return null;
    const canvas = document.createElement("canvas");
    canvas.width = THUMB_PX;
    canvas.height = THUMB_PX;
    const c = canvas.getContext("2d");
    if (!c) return null;
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, THUMB_PX, THUMB_PX);
    const scale = Math.max(THUMB_PX / width, THUMB_PX / height);
    const w = width * scale;
    const h = height * scale;
    c.imageSmoothingQuality = "high";
    c.drawImage(source, (THUMB_PX - w) / 2, (THUMB_PX - h) / 2, w, h);
    return canvas;
  } finally {
    if ("close" in source && typeof source.close === "function") source.close();
  }
}

async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function loadAssets(job: CardnewsRenderJob): Promise<Assets> {
  const groupsWithPage = new Set(job.plan.pages.flatMap((page) => (page.kind === "picks" ? [page.group] : [])));
  const urls = Array.from(new Set((job.content.picks?.groups ?? [])
    .filter((group) => groupsWithPage.has(group.key))
    .flatMap((group) => group.items.map((item) => (item.imageUrl ?? "").trim()))
    .filter(Boolean)));
  const [logo, trophy, thumbList] = await Promise.all([
    cachedImage(`static:${LOGO_URL}`, () => loadImageElement(LOGO_URL)),
    groupsWithPage.size > 0 ? cachedImage(`static:${TROPHY_URL}`, () => loadImageElement(TROPHY_URL)) : Promise.resolve(null),
    mapLimit(urls, IMAGE_CONCURRENCY, (url) => cachedImage(`thumb:${url}`, () => loadThumb(url)))
  ]);
  return { logo, trophy, thumbs: new Map(urls.map((url, index) => [url, thumbList[index] ?? null])) };
}

// ── 그리기 도우미 ───────────────────────────────────────────────────
function setFont(ctx: Ctx, weight: Weight, size: number) {
  ctx.font = `${weight} ${size}px ${FONT_STACK}`;
}

function measure(ctx: Ctx, text: string) {
  return ctx.measureText(text).width;
}

type TextStyle = { weight: Weight; size: number; color: string; align?: CanvasTextAlign };

/** cy = 글자 가운데 높이 · 돌려주는 값 = 글자 폭 */
function drawText(ctx: Ctx, text: string, x: number, cy: number, style: TextStyle) {
  setFont(ctx, style.weight, style.size);
  ctx.fillStyle = style.color;
  ctx.textAlign = style.align ?? "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, cy + style.size * BASELINE_SHIFT);
  return measure(ctx, text);
}

/** 폭이 넘치면 "…"(글자 단위 — 이모지가 반으로 잘리지 않게, 글꼴은 미리 정해 둠) */
function ellipsize(ctx: Ctx, text: string, maxWidth: number) {
  if (measure(ctx, text) <= maxWidth) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(ctx, `${chars.slice(0, mid).join("").trimEnd()}…`) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return low > 0 ? `${chars.slice(0, low).join("").trimEnd()}…` : "…";
}

/** 가장 큰 글자 크기(max → min) · 그래도 넘치면 min 크기로 "…" */
function fitFont(ctx: Ctx, text: string, weight: Weight, max: number, min: number, maxWidth: number) {
  for (let size = max; size >= min; size -= 1) {
    setFont(ctx, weight, size);
    if (measure(ctx, text) <= maxWidth) return { size, text, fits: true };
  }
  setFont(ctx, weight, min);
  return { size: min, text: ellipsize(ctx, text, maxWidth), fits: false };
}

/** 띄어쓰기에서 먼저 줄을 바꾸고, 한 낱말이 너무 길면 글자 단위로 — 마지막 줄이 넘치면 "…"(글꼴은 미리 정해 둠) */
function wrapLines(ctx: Ctx, text: string, maxWidth: number, maxLines: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/(\s+)/).filter(Boolean)) {
    const space = /^\s+$/.test(word);
    if (space) {
      if (line) line += " ";
      continue;
    }
    if (measure(ctx, line + word) <= maxWidth) {
      line += word;
      continue;
    }
    if (line.trim()) {
      lines.push(line.trim());
      line = "";
    }
    if (measure(ctx, word) <= maxWidth) {
      line = word;
      continue;
    }
    let piece = "";
    for (const char of Array.from(word)) {
      if (piece && measure(ctx, piece + char) > maxWidth) {
        lines.push(piece);
        piece = char;
      } else piece += char;
    }
    line = piece;
  }
  if (line.trim()) lines.push(line.trim());
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(ctx, lines.slice(maxLines - 1).join(" "), maxWidth);
  return kept;
}

function roundRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillRound(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, color: string) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function strokeRound(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, color: string, width: number) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function fillCircle(ctx: Ctx, cx: number, cy: number, r: number, color: string) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function withShadow(ctx: Ctx, blur: number, offsetY: number, alpha: number, draw: () => void) {
  ctx.save();
  ctx.shadowColor = `rgba(17, 40, 24, ${alpha})`;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = offsetY;
  draw();
  ctx.restore();
}

/** ▲(up) · ▼ — 글꼴에 없는 글자라 선으로 */
function drawTriangle(ctx: Ctx, cx: number, cy: number, size: number, up: boolean, color: string) {
  const w = size;
  const h = size * 0.82;
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1, size * 0.14);
  ctx.beginPath();
  if (up) {
    ctx.moveTo(cx, cy - h / 2);
    ctx.lineTo(cx + w / 2, cy + h / 2);
    ctx.lineTo(cx - w / 2, cy + h / 2);
  } else {
    ctx.moveTo(cx, cy + h / 2);
    ctx.lineTo(cx + w / 2, cy - h / 2);
    ctx.lineTo(cx - w / 2, cy - h / 2);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** → */
function drawArrow(ctx: Ctx, x: number, cy: number, length: number, color: string) {
  const head = Math.min(10, length * 0.42);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, cy);
  ctx.lineTo(x + length - head * 0.7, cy);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + length, cy);
  ctx.lineTo(x + length - head, cy - head * 0.62);
  ctx.lineTo(x + length - head, cy + head * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** › */
function drawChevron(ctx: Ctx, cx: number, cy: number, size: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, size * 0.32);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.3, cy - size * 0.6);
  ctx.lineTo(cx + size * 0.3, cy);
  ctx.lineTo(cx - size * 0.3, cy + size * 0.6);
  ctx.stroke();
  ctx.restore();
}

function drawCheck(ctx: Ctx, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, r * 0.22);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.42, cy + r * 0.02);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.34);
  ctx.lineTo(cx + r * 0.46, cy - r * 0.3);
  ctx.stroke();
  ctx.restore();
}

/** 칸 그림(흰 동그라미 안) — 품절 ×, 재입고 돌아가는 화살표, 신규 반짝, 인상 ▲, 인하 ▼ */
function drawSymbol(ctx: Ctx, kind: SymbolKind, cx: number, cy: number, r: number, color: string) {
  if (kind === "up" || kind === "down") {
    drawTriangle(ctx, cx, kind === "up" ? cy - r * 0.04 : cy + r * 0.04, r * 0.82, kind === "up", color);
    return;
  }
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (kind === "cross") {
    const s = r * 0.34;
    ctx.lineWidth = Math.max(2, r * 0.2);
    ctx.beginPath();
    ctx.moveTo(cx - s, cy - s);
    ctx.lineTo(cx + s, cy + s);
    ctx.moveTo(cx + s, cy - s);
    ctx.lineTo(cx - s, cy + s);
    ctx.stroke();
  } else if (kind === "restock") {
    const rr = r * 0.44;
    ctx.lineWidth = Math.max(2, r * 0.17);
    const start = -Math.PI * 0.3;
    const end = start + Math.PI * 1.55;
    ctx.beginPath();
    ctx.arc(cx, cy, rr, start, end);
    ctx.stroke();
    const ex = cx + rr * Math.cos(end);
    const ey = cy + rr * Math.sin(end);
    const tx = -Math.sin(end);
    const ty = Math.cos(end);
    const nx = Math.cos(end);
    const ny = Math.sin(end);
    const head = r * 0.3;
    ctx.beginPath();
    ctx.moveTo(ex + tx * head, ey + ty * head);
    ctx.lineTo(ex + nx * head * 0.72, ey + ny * head * 0.72);
    ctx.lineTo(ex - nx * head * 0.72, ey - ny * head * 0.72);
    ctx.closePath();
    ctx.fill();
  } else {
    const s = r * 0.58;
    const k = s * 0.26;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + k, cy - k);
    ctx.lineTo(cx + s, cy);
    ctx.lineTo(cx + k, cy + k);
    ctx.lineTo(cx, cy + s);
    ctx.lineTo(cx - k, cy + k);
    ctx.lineTo(cx - s, cy);
    ctx.lineTo(cx - k, cy - k);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawTrophy(ctx: Ctx, image: Drawable | null, x: number, y: number, size: number) {
  if (image) {
    ctx.drawImage(image, x, y, size, size);
    return;
  }
  const cx = x + size / 2;
  ctx.save();
  ctx.fillStyle = "#f5b301";
  ctx.strokeStyle = "#f5b301";
  ctx.beginPath();
  ctx.moveTo(x + size * 0.24, y + size * 0.14);
  ctx.lineTo(x + size * 0.76, y + size * 0.14);
  ctx.quadraticCurveTo(x + size * 0.75, y + size * 0.58, cx, y + size * 0.6);
  ctx.quadraticCurveTo(x + size * 0.25, y + size * 0.58, x + size * 0.24, y + size * 0.14);
  ctx.fill();
  ctx.lineWidth = size * 0.07;
  ctx.beginPath();
  ctx.arc(x + size * 0.24, y + size * 0.3, size * 0.11, Math.PI * 0.5, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + size * 0.76, y + size * 0.3, size * 0.11, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.stroke();
  ctx.fillRect(cx - size * 0.05, y + size * 0.58, size * 0.1, size * 0.17);
  roundRectPath(ctx, x + size * 0.3, y + size * 0.74, size * 0.4, size * 0.13, size * 0.04);
  ctx.fill();
  ctx.restore();
}

/** 알약 모양 글자 칸 — 돌려주는 값 = 폭 */
function drawPill(ctx: Ctx, text: string, x: number, cy: number, options: { size: number; color: string; bg: string; align?: "left" | "right"; padX?: number; weight?: Weight }) {
  const weight = options.weight ?? 700;
  const padX = options.padX ?? 12;
  setFont(ctx, weight, options.size);
  const w = Math.ceil(measure(ctx, text)) + padX * 2;
  const h = Math.round(options.size * 1.6);
  const left = options.align === "right" ? x - w : x;
  fillRound(ctx, left, cy - h / 2, w, h, h / 2, options.bg);
  drawText(ctx, text, left + padX, cy, { weight, size: options.size, color: options.color });
  return w;
}

/** 줄 번호(1부터 이어짐) */
function drawIndexBadge(ctx: Ctx, index: number, x: number, cy: number, tone: Tone) {
  const text = index.toLocaleString("ko-KR");
  setFont(ctx, 800, 19);
  const w = Math.max(40, Math.ceil(measure(ctx, text)) + 20);
  fillRound(ctx, x, cy - 16, w, 32, 16, tone.pale);
  drawText(ctx, text, x + w / 2, cy, { weight: 800, size: 19, color: tone.main, align: "center" });
}

/** 상품 이름: 한 줄(27 → 23px)에 안 들어가면 두 줄(22px) */
function drawNameBlock(ctx: Ctx, name: string, x: number, cy: number, maxWidth: number) {
  const single = fitFont(ctx, name, 700, 27, 23, maxWidth);
  if (single.fits) {
    drawText(ctx, name, x, cy, { weight: 700, size: single.size, color: INK });
    return;
  }
  setFont(ctx, 700, 22);
  const lines = wrapLines(ctx, name, maxWidth, 2);
  if (lines.length === 1) {
    drawText(ctx, lines[0], x, cy, { weight: 700, size: 22, color: INK });
    return;
  }
  drawText(ctx, lines[0], x, cy - 13.5, { weight: 700, size: 22, color: INK });
  drawText(ctx, lines[1], x, cy + 13.5, { weight: 700, size: 22, color: INK });
}

// ── 머리 · 바닥 ─────────────────────────────────────────────────────
function drawHeader(ctx: Ctx, content: CardnewsContent, assets: Assets) {
  ctx.fillStyle = BRAND_DEEP;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, HEADER_H);
  ctx.clip();
  fillCircle(ctx, W - 64, -44, 156, "rgba(159, 232, 112, 0.11)");
  fillCircle(ctx, W - 236, HEADER_H + 34, 84, "rgba(255, 255, 255, 0.05)");
  ctx.restore();
  ctx.fillStyle = LIME;
  ctx.fillRect(0, HEADER_H, W, STRIPE_H);

  const cy = HEADER_H / 2;
  let x = X0;
  if (assets.logo) {
    const { width, height } = sizeOf(assets.logo);
    const logoH = 56;
    const logoW = height ? Math.round((width * logoH) / height) : 160;
    ctx.drawImage(assets.logo, x, cy - logoH / 2, logoW, logoH);
    x += logoW;
  } else {
    x += drawText(ctx, "DOOGO FOOD", x, cy, { weight: 800, size: 34, color: "#ffffff" });
  }
  x += 26;
  ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
  ctx.fillRect(x, cy - 22, 2, 44);
  x += 28;
  x += drawText(ctx, cardnewsDayText(content.day), x, cy, { weight: 800, size: 40, color: LIME });
  drawText(ctx, " 상품 안내", x, cy, { weight: 700, size: 40, color: "#ffffff" });
}

type LegendItem = { kind: "up" | "down" | "text"; text: string };

function legendWidth(ctx: Ctx, items: LegendItem[], size: number) {
  setFont(ctx, 500, size);
  const separator = measure(ctx, "  ·  ");
  return items.reduce((sum, item, index) => sum + (index ? separator : 0) + (item.kind === "text" ? 0 : size * 0.7 + 6) + measure(ctx, item.text), 0);
}

function drawLegend(ctx: Ctx, items: LegendItem[], from: number, to: number, cy: number) {
  let shown = items;
  while (shown.length > 0) {
    for (let size = 20; size >= 16; size -= 1) {
      const width = legendWidth(ctx, shown, size);
      if (width > to - from) continue;
      let x = from + (to - from - width) / 2;
      shown.forEach((item, index) => {
        if (index) x += drawText(ctx, "  ·  ", x, cy, { weight: 500, size, color: "#b7bdb2" });
        if (item.kind !== "text") {
          const tone = item.kind === "up" ? TONES.up : TONES.down;
          drawTriangle(ctx, x + size * 0.35, cy, size * 0.6, item.kind === "up", tone.main);
          x += size * 0.7 + 6;
        }
        x += drawText(ctx, item.text, x, cy, { weight: 500, size, color: MUTED });
      });
      return;
    }
    shown = shown.slice(0, -1);
  }
}

function drawFooter(ctx: Ctx, content: CardnewsContent, page: CardnewsPlannedPage, total: number, legend: LegendItem[]) {
  const top = L.bodyBottom;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, top, W, H - top);
  ctx.fillStyle = "#dfe7d8";
  ctx.fillRect(0, top, W, 2);
  const note = content.footerNote.trim();
  const lineCy = note ? top + 74 : top + 53;
  if (note) {
    const fit = fitFont(ctx, note, 500, 22, 16, X1 - X0);
    drawText(ctx, fit.text, W / 2, top + 32, { weight: 500, size: fit.size, color: MUTED, align: "center" });
  }
  const leftW = drawText(ctx, "doogofood.site", X0, lineCy, { weight: 800, size: 24, color: BRAND_DEEP });
  const totalText = ` / ${total}`;
  const totalW = drawText(ctx, totalText, X1, lineCy, { weight: 500, size: 24, color: FAINT, align: "right" });
  const numberW = drawText(ctx, String(page.number), X1 - totalW, lineCy, { weight: 800, size: 26, color: INK, align: "right" });
  if (legend.length > 0) drawLegend(ctx, legend, X0 + leftW + 28, X1 - totalW - numberW - 28, lineCy);
}

// ── 표지 ────────────────────────────────────────────────────────────
function dayMonthText(day: string) {
  const [, month, date] = day.split("-").map(Number);
  return month && date ? `${month}월 ${date}일` : day;
}

function emptyText(section: ListSection, when: string) {
  if (section === "soldOut") return `${when} 품절된 상품이 없어요`;
  if (section === "restocked") return `${when} 다시 파는 상품이 없어요`;
  if (section === "newProducts") return `${when} 새로 등록한 상품이 없어요`;
  if (section === "up") return `${when} 가격이 오른 상품이 없어요`;
  return `${when} 가격이 내린 상품이 없어요`;
}

/** 표지 카드 이름 줄: 상품 이름이 중간에 잘리지 않게 3 → 2 → 1개 + "외 N종" · 한 이름도 안 들어가면 그 이름만 줄이고 "외 N종"은 남김 */
function coverSampleLines(ctx: Ctx, card: CardnewsCoverCard, maxWidth: number, maxLines: number) {
  setFont(ctx, 500, 25);
  const restText = (take: number) => (card.count - take > 0 ? ` 외 ${(card.count - take).toLocaleString("ko-KR")}종` : "");
  for (let take = Math.min(3, card.names.length); take >= 1; take -= 1) {
    const text = `${card.names.slice(0, take).join(" · ")}${restText(take)}`;
    const lines = wrapLines(ctx, text, maxWidth, 99);
    if (lines.length <= maxLines) return lines;
  }
  const suffix = restText(1);
  return [`${ellipsize(ctx, card.names[0] ?? "", maxWidth - measure(ctx, suffix))}${suffix}`];
}

function drawCoverCard(ctx: Ctx, card: CardnewsCoverCard, when: string, y: number, h: number) {
  const tone = TONES[card.section];
  const empty = card.count === 0;
  const x = X0;
  const w = X1 - X0;
  const leftW = 300;
  withShadow(ctx, 18, 6, 0.08, () => fillRound(ctx, x, y, w, h, 24, "#ffffff"));
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 24);
  ctx.clip();
  ctx.fillStyle = empty ? tone.pale : tone.main;
  ctx.fillRect(x, y, leftW, h);
  ctx.restore();
  if (empty) strokeRound(ctx, x + 1, y + 1, w - 2, h - 2, 23, "#e4e9df", 2);

  const cy = y + h / 2;
  const fg = empty ? tone.main : "#ffffff";
  const labelCy = cy - 27;
  const r = 18;
  fillCircle(ctx, x + 28 + r, labelCy, r, empty ? tone.main : "#ffffff");
  drawSymbol(ctx, SYMBOLS[card.section], x + 28 + r, labelCy, r, empty ? "#ffffff" : tone.main);
  const labelX = x + 28 + r * 2 + 12;
  const label = fitFont(ctx, CARDNEWS_SECTION_LABELS[card.section], 700, 26, 19, x + leftW - 18 - labelX);
  drawText(ctx, label.text, labelX, labelCy, { weight: 700, size: label.size, color: fg });
  const countCy = cy + 22;
  const numberW = drawText(ctx, card.count.toLocaleString("ko-KR"), x + 28, countCy, { weight: 800, size: 58, color: fg });
  drawText(ctx, "종", x + 28 + numberW + 6, countCy + 7, { weight: 700, size: 30, color: fg });

  const rx = x + leftW + 32;
  const rw = x + w - 32 - rx;
  if (empty) {
    const fit = fitFont(ctx, emptyText(card.section, when), 500, 26, 20, rw);
    drawText(ctx, fit.text, rx, cy, { weight: 500, size: fit.size, color: FAINT });
    return;
  }
  const lineH = 35;
  const lines = coverSampleLines(ctx, card, rw, h >= 150 ? 2 : 1);
  const pillH = 40;
  const blockH = lines.length * lineH + 12 + pillH;
  let ty = cy - blockH / 2 + lineH / 2;
  for (const line of lines) {
    drawText(ctx, line, rx, ty, { weight: 500, size: 25, color: INK });
    ty += lineH;
  }
  if (card.pages) {
    const pillCy = ty - lineH / 2 + 12 + pillH / 2;
    const text = `${card.pages}에서 확인`;
    setFont(ctx, 700, 22);
    const pw = Math.ceil(measure(ctx, text)) + 16 + 30;
    fillRound(ctx, rx, pillCy - pillH / 2, pw, pillH, pillH / 2, tone.pale);
    drawText(ctx, text, rx + 16, pillCy, { weight: 700, size: 22, color: tone.main });
    drawChevron(ctx, rx + pw - 17, pillCy, 9, tone.main);
  }
}

function drawSummaryPill(ctx: Ctx, content: CardnewsContent, when: string, y: number, h: number) {
  const unique = cardnewsUniqueCount(content);
  const hasPrice = content.up.length + content.down.length > 0;
  const text = unique === 0
    ? `${when} 바뀐 상품이 없어요`
    : hasPrice
      ? `전체 ${unique.toLocaleString("ko-KR")}종 · 변경 전·후 가격 및 차이 수록`
      : `전체 ${unique.toLocaleString("ko-KR")}종`;
  setFont(ctx, 700, 26);
  const w = Math.min(X1 - X0, Math.ceil(measure(ctx, text)) + 32 + 28 + 12 + 34);
  const x = (W - w) / 2;
  const cy = y + h / 2;
  fillRound(ctx, x, y, w, h, h / 2, PALE_GREEN);
  fillCircle(ctx, x + 32 + 14, cy, 14, BRAND);
  drawCheck(ctx, x + 32 + 14, cy, 14, "#ffffff");
  drawText(ctx, text, x + 32 + 28 + 12, cy, { weight: 700, size: 26, color: "#054d28" });
}

function drawPicksBanner(ctx: Ctx, picks: CardnewsPicks, range: { first: number; last: number }, assets: Assets, y: number, h: number) {
  withShadow(ctx, 20, 8, 0.14, () => fillRound(ctx, X0, y, X1 - X0, h, 28, BRAND_DEEP));
  ctx.save();
  roundRectPath(ctx, X0, y, X1 - X0, h, 28);
  ctx.clip();
  fillCircle(ctx, X1 - 70, y + 6, 120, "rgba(159, 232, 112, 0.13)");
  ctx.restore();
  const icon = 80;
  drawTrophy(ctx, assets.trophy, X0 + 28, y + (h - icon) / 2, icon);
  const tx = X0 + 28 + icon + 22;
  drawText(ctx, "주간 인기 TOP 10", tx, y + h / 2 - 20, { weight: 800, size: 36, color: LIME });
  const pageText = `${pageRangeText(range)}에서 확인`;
  setFont(ctx, 700, 24);
  const pw = Math.ceil(measure(ctx, pageText)) + 20 + 34;
  const px = X1 - 28 - pw;
  fillRound(ctx, px, y + h / 2 - 25, pw, 50, 25, "rgba(255, 255, 255, 0.15)");
  drawText(ctx, pageText, px + 20, y + h / 2, { weight: 700, size: 24, color: "#ffffff" });
  drawChevron(ctx, px + pw - 20, y + h / 2, 9, "#ffffff");
  const groups = picks.groups.map((group) => group.label).join(" · ");
  const fit = fitFont(ctx, `${groups} · 묶음마다 TOP 10`, 500, 24, 18, px - 20 - tx);
  drawText(ctx, fit.text, tx, y + h / 2 + 22, { weight: 500, size: fit.size, color: "rgba(255, 255, 255, 0.86)" });
}

function drawCover(ctx: Ctx, job: CardnewsRenderJob, assets: Assets) {
  const { content, plan, today } = job;
  const when = content.day === today ? "오늘" : "이날";
  const top = L.bodyTop;
  const title = content.day === today ? "오늘의 상품 변동" : `${dayMonthText(content.day)} 상품 변동`;
  const titleFit = fitFont(ctx, title, 800, 66, 48, X1 - X0);
  const titleW = Math.min(measure(ctx, titleFit.text), X1 - X0);
  fillRound(ctx, X0 - 6, top + 52, titleW + 12, 24, 8, "rgba(159, 232, 112, 0.78)");
  drawText(ctx, titleFit.text, X0, top + 46, { weight: 800, size: titleFit.size, color: INK });
  const picksIncluded = Boolean(content.picks && plan.sections.picks);
  drawText(ctx, picksIncluded ? "바뀐 상품과 주간 인기 TOP 10을 한눈에 확인하세요" : "바뀐 상품을 한눈에 확인하세요", X0, top + 116, { weight: 500, size: 28, color: MUTED });

  const cards = cardnewsCoverCards(content, plan);
  const areaTop = top + 168;
  const areaBottom = L.bodyBottom - 28;
  const pillH = 64;
  const bannerH = 132;
  const gap = 18;
  const fixed = 28 + pillH + (picksIncluded ? 24 + bannerH : 0);
  const cardH = Math.min(172, Math.floor((areaBottom - areaTop - fixed - gap * (cards.length - 1)) / cards.length));
  const groupH = cards.length * cardH + gap * (cards.length - 1) + fixed;
  let y = areaTop + Math.max(0, Math.floor((areaBottom - areaTop - groupH) / 2));
  for (const card of cards) {
    drawCoverCard(ctx, card, when, y, cardH);
    y += cardH + gap;
  }
  y += 28 - gap;
  drawSummaryPill(ctx, content, when, y, pillH);
  y += pillH;
  if (picksIncluded && content.picks && plan.sections.picks) drawPicksBanner(ctx, content.picks, plan.sections.picks, assets, y + 24, bannerH);
}

// ── 목록 쪽 ─────────────────────────────────────────────────────────
function topPad(used: number) {
  return Math.max(0, Math.min(22, Math.floor((BODY_H - used) / 2)));
}

function rangeText(from: number, to: number, total: number) {
  return to - from < total ? `${from + 1}~${to} / ${total}` : `${total.toLocaleString("ko-KR")}종`;
}

function drawBar(ctx: Ctx, y: number, section: ListSection, continued: boolean, right: string) {
  const tone = TONES[section];
  fillRound(ctx, X0, y, X1 - X0, L.bar, 18, tone.main);
  const cy = y + L.bar / 2;
  fillCircle(ctx, X0 + 26 + 22, cy, 22, "#ffffff");
  drawSymbol(ctx, SYMBOLS[section], X0 + 48, cy, 22, tone.main);
  let x = X0 + 26 + 44 + 16;
  x += drawText(ctx, CARDNEWS_SECTION_LABELS[section], x, cy, { weight: 800, size: 34, color: "#ffffff" });
  if (continued) drawText(ctx, " (이어서)", x, cy + 1, { weight: 500, size: 24, color: "rgba(255, 255, 255, 0.8)" });
  drawText(ctx, right, X1 - 28, cy, { weight: 700, size: 28, color: "#ffffff", align: "right" });
}

function drawRowsBox(ctx: Ctx, y: number, count: number, rowH: number, drawRow: (rowY: number, index: number) => void) {
  const h = count * rowH;
  withShadow(ctx, 14, 4, 0.06, () => fillRound(ctx, X0, y, X1 - X0, h, 18, "#ffffff"));
  ctx.save();
  roundRectPath(ctx, X0, y, X1 - X0, h, 18);
  ctx.clip();
  for (let index = 0; index < count; index += 1) {
    const rowY = y + index * rowH;
    if (index % 2 === 1) {
      ctx.fillStyle = ZEBRA;
      ctx.fillRect(X0, rowY, X1 - X0, rowH);
    }
    drawRow(rowY, index);
  }
  ctx.restore();
  strokeRound(ctx, X0 + 0.75, y + 0.75, X1 - X0 - 1.5, h - 1.5, 18, "#e2e8dc", 1.5);
}

function drawStockRow(ctx: Ctx, section: CardnewsStockSection, item: CardnewsItem, index: number, y: number, h: number) {
  const cy = y + h / 2;
  const tone = TONES[section];
  const left = X0 + 20;
  const right = X1 - 22;
  drawIndexBadge(ctx, index, left, cy, tone);
  const nameX = left + 70;
  let nameRight = right;
  if (section === "soldOut") {
    nameRight = right - drawPill(ctx, "품절", right, cy, { size: 20, color: tone.main, bg: tone.pale, align: "right", padX: 14 }) - 28;
  } else if (item.price !== null) {
    nameRight = right - drawText(ctx, cardnewsWon(item.price), right, cy, { weight: 800, size: 27, color: tone.main, align: "right" }) - 36;
  }
  const fit = fitFont(ctx, item.name, 700, 27, 21, nameRight - nameX);
  drawText(ctx, fit.text, nameX, cy, { weight: 700, size: fit.size, color: INK });
}

function drawStockPage(ctx: Ctx, page: Extract<CardnewsPlannedPage, { kind: "stock" }>, content: CardnewsContent) {
  const used = page.blocks.reduce((sum, block, index) => sum + (index ? L.sectionGap : 0) + L.bar + L.barGap + (block.to - block.from) * L.stockRow, 0);
  let y = L.bodyTop + topPad(used);
  page.blocks.forEach((block, index) => {
    if (index) y += L.sectionGap;
    drawBar(ctx, y, block.section, block.continued, rangeText(block.from, block.to, block.total));
    y += L.bar + L.barGap;
    const items = content[block.section].slice(block.from, block.to);
    drawRowsBox(ctx, y, items.length, L.stockRow, (rowY, row) => drawStockRow(ctx, block.section, items[row], block.from + row + 1, rowY, L.stockRow));
    y += items.length * L.stockRow;
  });
}

const PRICE_SIZES = [
  { name: 25, old: 21, now: 27, chip: 21 },
  { name: 24, old: 19, now: 24, chip: 19 }
] as const;
type PriceSizes = (typeof PRICE_SIZES)[number];
/** 한 쪽 안에서 같은 칸 자리: 예전 가격 폭 · 바뀐 가격 폭 · 차이 칩 폭(가장 긴 것) */
type PriceColumns = { sizes: PriceSizes; oldW: number; nowW: number; chipW: number; tri: number };

const PRICE_ARROW_W = 24;
const PRICE_NAME_X = X0 + 20 + 70;
const PRICE_RIGHT = X1 - 22;

function priceColumnsFor(ctx: Ctx, rows: CardnewsPriceRow[], sizes: PriceSizes): PriceColumns {
  const tri = Math.round(sizes.chip * 0.6);
  let oldW = 0;
  let nowW = 0;
  let diffW = 0;
  for (const row of rows) {
    const change = cardnewsMainChange(row)?.change;
    if (!change) continue;
    setFont(ctx, 500, sizes.old);
    oldW = Math.max(oldW, measure(ctx, cardnewsWon(change.oldPrice)));
    setFont(ctx, 800, sizes.now);
    nowW = Math.max(nowW, measure(ctx, cardnewsWon(change.newPrice)));
    setFont(ctx, 700, sizes.chip);
    diffW = Math.max(diffW, measure(ctx, cardnewsDiffText(change)));
  }
  return { sizes, oldW: Math.ceil(oldW), nowW: Math.ceil(nowW), chipW: Math.ceil(18 + tri + 7 + diffW + 18), tri };
}

/** 둘째 줄(예전 가격 → 바뀐 가격 … 칩)이 안 들어가면 한 단계 작은 글자 */
function priceColumnsOf(ctx: Ctx, rows: CardnewsPriceRow[]): PriceColumns {
  const big = priceColumnsFor(ctx, rows, PRICE_SIZES[0]);
  const width = big.oldW + 14 + PRICE_ARROW_W + 14 + big.nowW + 24 + big.chipW;
  return PRICE_NAME_X + width <= PRICE_RIGHT ? big : priceColumnsFor(ctx, rows, PRICE_SIZES[1]);
}

/** 줄 아래 작은 글자: 수강생 단가로 보여 주는데 일반공급가도 바뀌었으면 함께 · 일반공급가로 보여 주면 그렇다고 */
export function cardnewsPriceSecondLine(row: Pick<CardnewsPriceRow, "aPrice" | "generalPrice">, field: "aPrice" | "generalPrice") {
  if (field === "generalPrice") return "일반공급가 기준";
  const general = row.generalPrice;
  if (general && general.newPrice !== general.oldPrice) return `일반공급가 ${cardnewsWon(general.oldPrice)} → ${cardnewsWon(general.newPrice)}`;
  return null;
}

/** 가격 줄(두 줄): 위 = 상품 이름(넓게) · 아래 = 예전 가격 → 바뀐 가격 (일반공급가 글자) …… 차이 칩 — 칸 자리는 쪽마다 같음 */
function drawPriceRow(ctx: Ctx, section: CardnewsPriceSection, row: CardnewsPriceRow, index: number, y: number, h: number, cols: PriceColumns) {
  const cy = y + h / 2;
  const tone = TONES[section];
  drawIndexBadge(ctx, index, X0 + 20, cy, tone);
  const nameX = PRICE_NAME_X;
  const right = PRICE_RIGHT;
  const main = cardnewsMainChange(row);
  if (!main) {
    drawNameBlock(ctx, row.name, nameX, cy, right - nameX);
    return;
  }
  const { sizes } = cols;
  const line1 = cy - 16;
  const line2 = cy + 17;
  const name = fitFont(ctx, row.name, 700, sizes.name, sizes.name - 4, right - nameX);
  drawText(ctx, name.text, nameX, line1, { weight: 700, size: name.size, color: INK });

  const change = main.change;
  const diff = change.newPrice - change.oldPrice;
  const chipTone = diff > 0 ? TONES.up : diff < 0 ? TONES.down : tone;
  drawText(ctx, cardnewsWon(change.oldPrice), nameX, line2, { weight: 500, size: sizes.old, color: FAINT });
  const arrowX = nameX + cols.oldW + 14;
  drawArrow(ctx, arrowX, line2, PRICE_ARROW_W, "#9aa394");
  const nowX = arrowX + PRICE_ARROW_W + 14;
  drawText(ctx, cardnewsWon(change.newPrice), nowX, line2, { weight: 800, size: sizes.now, color: chipTone.main });

  // 차이 칩: 폭은 쪽마다 같게 · 세모 + 글자를 가운데로
  const chipH = sizes.chip + 14;
  const chipX = right - cols.chipW;
  fillRound(ctx, chipX, line2 - chipH / 2, cols.chipW, chipH, chipH / 2, chipTone.pale);
  const diffText = cardnewsDiffText(change);
  setFont(ctx, 700, sizes.chip);
  const mark = diff === 0 ? 0 : cols.tri + 7;
  const innerX = chipX + (cols.chipW - mark - measure(ctx, diffText)) / 2;
  if (diff !== 0) drawTriangle(ctx, innerX + cols.tri / 2, line2, cols.tri, diff > 0, chipTone.main);
  drawText(ctx, diffText, innerX + mark, line2, { weight: 700, size: sizes.chip, color: chipTone.main });

  const second = cardnewsPriceSecondLine(row, main.field);
  if (second) {
    const subX = nowX + cols.nowW + 22;
    const subMax = chipX - 18 - subX;
    if (subMax >= 80) {
      const sub = fitFont(ctx, second, 500, 18, 15, subMax);
      drawText(ctx, sub.text, subX, line2 + 1, { weight: 500, size: sub.size, color: MUTED });
    }
  }
}

function drawPricePage(ctx: Ctx, page: Extract<CardnewsPlannedPage, { kind: "price" }>, content: CardnewsContent) {
  const rows = content[page.section].slice(page.from, page.to);
  const used = L.bar + L.barGap + rows.length * L.priceRow;
  let y = L.bodyTop + topPad(used);
  drawBar(ctx, y, page.section, page.from > 0, rangeText(page.from, page.to, page.total));
  y += L.bar + L.barGap;
  const cols = priceColumnsOf(ctx, rows);
  drawRowsBox(ctx, y, rows.length, L.priceRow, (rowY, row) => drawPriceRow(ctx, page.section, rows[row], page.from + row + 1, rowY, L.priceRow, cols));
}

// ── 주간 TOP 10 쪽 ──────────────────────────────────────────────────
function drawPicksBar(ctx: Ctx, y: number, label: string, period: string, assets: Assets) {
  fillRound(ctx, X0, y, X1 - X0, L.bar, 18, BRAND_DEEP);
  const cy = y + L.bar / 2;
  drawTrophy(ctx, assets.trophy, X0 + 20, cy - 27, 54);
  let x = X0 + 20 + 54 + 14;
  x += drawText(ctx, "주간 인기 TOP 10", x, cy, { weight: 800, size: 32, color: LIME });
  x += drawText(ctx, "  ·  ", x, cy, { weight: 500, size: 28, color: "rgba(255, 255, 255, 0.55)" });
  const periodW = drawText(ctx, period, X1 - 28, cy, { weight: 500, size: 22, color: "rgba(255, 255, 255, 0.8)", align: "right" });
  const fit = fitFont(ctx, label, 700, 30, 22, X1 - 28 - periodW - 20 - x);
  drawText(ctx, fit.text, x, cy, { weight: 700, size: fit.size, color: "#ffffff" });
}

function drawRankBadge(ctx: Ctx, rank: number, cx: number, cy: number) {
  const medal = RANK_COLORS[rank - 1];
  fillCircle(ctx, cx, cy, 22, medal ?? "#eef4e8");
  drawText(ctx, String(rank), cx, cy, { weight: 800, size: medal ? 24 : 22, color: medal ? "#ffffff" : BRAND_DEEP, align: "center" });
}

function drawThumb(ctx: Ctx, image: Drawable | null | undefined, x: number, y: number, size: number) {
  ctx.save();
  roundRectPath(ctx, x, y, size, size, 14);
  ctx.clip();
  ctx.fillStyle = "#eef2ea";
  ctx.fillRect(x, y, size, size);
  if (image) {
    ctx.drawImage(image, x, y, size, size);
  } else {
    // 사진 없음: 산·해 그림
    const cx = x + size / 2;
    const cy = y + size / 2;
    const s = size * 0.2;
    ctx.strokeStyle = "#bcc6b4";
    ctx.fillStyle = "#bcc6b4";
    ctx.lineWidth = 3;
    roundRectPath(ctx, cx - s * 1.3, cy - s, s * 2.6, s * 2, 6);
    ctx.stroke();
    fillCircle(ctx, cx + s * 0.55, cy - s * 0.35, s * 0.28, "#bcc6b4");
    ctx.beginPath();
    ctx.moveTo(cx - s * 1.05, cy + s * 0.75);
    ctx.lineTo(cx - s * 0.3, cy - s * 0.05);
    ctx.lineTo(cx + s * 0.25, cy + s * 0.45);
    ctx.lineTo(cx + s * 0.6, cy + s * 0.15);
    ctx.lineTo(cx + s * 1.05, cy + s * 0.75);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  strokeRound(ctx, x + 0.5, y + 0.5, size - 1, size - 1, 14, "rgba(0, 0, 0, 0.07)", 1);
}

function drawPickRow(ctx: Ctx, groupKey: CardnewsPickGroup["key"], pick: CardnewsPick, y: number, h: number, assets: Assets) {
  const cy = y + h / 2;
  const left = X0 + 20;
  const right = X1 - 22;
  drawRankBadge(ctx, pick.rank, left + 22, cy);
  const thumb = 80;
  const thumbX = left + 44 + 16;
  drawThumb(ctx, pick.imageUrl ? assets.thumbs.get(pick.imageUrl.trim()) : null, thumbX, cy - thumb / 2, thumb);
  const textX = thumbX + thumb + 20;

  const status = pick.status === "sold_out"
    ? { text: "품절", color: TONES.soldOut.main, bg: TONES.soldOut.pale }
    : pick.status === "season_ended"
      ? { text: "시즌 종료", color: MUTED, bg: "#eef1ea" }
      : null;
  const priceText = `${cardnewsWon(pick.price)}${pick.optionCount > 1 ? "~" : ""}`;
  const sub = status ? null : pick.optionCount > 1 ? `옵션 ${pick.optionCount}개` : null;
  const twoLines = Boolean(status || sub);
  let columnW = drawText(ctx, priceText, right, twoLines ? cy - 15 : cy, { weight: 800, size: 30, color: status ? FAINT : BRAND, align: "right" });
  if (status) columnW = Math.max(columnW, drawPill(ctx, status.text, right, cy + 22, { size: 18, color: status.color, bg: status.bg, align: "right" }));
  else if (sub) columnW = Math.max(columnW, drawText(ctx, sub, right, cy + 21, { weight: 500, size: 19, color: FAINT, align: "right" }));
  const textW = right - columnW - 24 - textX;

  const chips = cardnewsPickChips(groupKey, pick);
  setFont(ctx, 700, 25);
  let lines = wrapLines(ctx, pick.name, textW, 2);
  if (lines.length === 1 && chips.length === 0) {
    const fit = fitFont(ctx, pick.name, 700, 27, 23, textW);
    drawText(ctx, fit.text, textX, cy, { weight: 700, size: fit.size, color: INK });
    return;
  }
  const lineH = 31;
  const chipH = 30;
  if (chips.length === 0) {
    lines = lines.slice(0, 2);
    drawText(ctx, lines[0], textX, cy - lineH / 2, { weight: 700, size: 25, color: INK });
    if (lines[1]) drawText(ctx, lines[1], textX, cy + lineH / 2, { weight: 700, size: 25, color: INK });
    return;
  }
  const blockH = lines.length * lineH + 8 + chipH;
  let ty = cy - blockH / 2 + lineH / 2;
  for (const line of lines) {
    drawText(ctx, line, textX, ty, { weight: 700, size: 25, color: INK });
    ty += lineH;
  }
  const chipCy = ty - lineH / 2 + 8 + chipH / 2;
  let cx = textX;
  for (const chip of chips) {
    setFont(ctx, 700, 18);
    const w = Math.ceil(measure(ctx, chip.text)) + 24;
    if (cx + w > textX + textW) break;
    drawPill(ctx, chip.text, cx, chipCy, { size: 18, color: chip.color, bg: chip.bg });
    cx += w + 8;
  }
}

function drawPicksPage(ctx: Ctx, page: Extract<CardnewsPlannedPage, { kind: "picks" }>, content: CardnewsContent, assets: Assets) {
  const picks = content.picks;
  const group = picks?.groups.find((item) => item.key === page.group);
  if (!picks || !group) return;
  const items = group.items.slice(0, Math.floor((BODY_H - L.bar - L.barGap) / L.pickRow));
  const used = L.bar + L.barGap + items.length * L.pickRow;
  let y = L.bodyTop + topPad(used);
  drawPicksBar(ctx, y, group.label, cardnewsPicksPeriodText(picks), assets);
  y += L.bar + L.barGap;
  drawRowsBox(ctx, y, items.length, L.pickRow, (rowY, row) => drawPickRow(ctx, group.key, items[row], rowY, L.pickRow, assets));
}

// ── 쪽 하나 · 모두 ──────────────────────────────────────────────────
const PRICE_LEGEND: LegendItem[] = [
  { kind: "up", text: "인상" },
  { kind: "down", text: "인하" },
  { kind: "text", text: "수강생 단가 기준" }
];
const PICKS_LEGEND: LegendItem[] = [
  { kind: "text", text: "수강생 단가 기준" },
  { kind: "text", text: "~ 표시: 옵션 중 가장 낮은 가격" }
];

function drawPage(ctx: Ctx, page: CardnewsPlannedPage, job: CardnewsRenderJob, assets: Assets, total: number) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = PAGE_BG;
  ctx.fillRect(0, 0, W, H);
  drawHeader(ctx, job.content, assets);
  let legend: LegendItem[] = [];
  if (page.kind === "cover") {
    drawCover(ctx, job, assets);
    if (total > 1) legend = [{ kind: "text", text: "옆으로 넘겨 품목을 확인하세요" }];
  } else if (page.kind === "stock") {
    drawStockPage(ctx, page, job.content);
    if (page.blocks.some((block) => block.section !== "soldOut")) legend = [{ kind: "text", text: "가격은 수강생 단가 기준" }];
  } else if (page.kind === "price") {
    drawPricePage(ctx, page, job.content);
    legend = PRICE_LEGEND;
  } else {
    drawPicksPage(ctx, page, job.content, assets);
    legend = PICKS_LEGEND;
  }
  drawFooter(ctx, job.content, page, total, legend);
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("이미지를 PNG로 만들지 못했어요."))), "image/png");
  });
}

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function revokeCardnewsPages(pages: ReadonlyArray<Pick<CardnewsRenderedPage, "url">>) {
  for (const page of pages) URL.revokeObjectURL(page.url);
}

/**
 * 쪽마다 1080×1440 PNG를 차례로 그립니다(쪽 사이마다 화면에 차례를 넘겨 멈춘 것처럼 보이지 않게).
 * 취소(signal)하면 AbortError를 던지고, 그때까지 만든 미리보기 주소는 지웁니다.
 */
export async function renderCardnewsPages(job: CardnewsRenderJob, options: CardnewsRenderOptions = {}): Promise<CardnewsRenderedPage[]> {
  const { signal, onPage } = options;
  throwIfAborted(signal);
  const [, assets] = await raceAbort(Promise.all([ensureCardnewsFonts(), loadAssets(job)]), signal);
  throwIfAborted(signal);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이 브라우저에서는 이미지를 그릴 수 없어요. 크롬·사파리·삼성 인터넷 최신 버전에서 열어 주세요.");
  const total = job.plan.pages.length;
  const pages: CardnewsRenderedPage[] = [];
  try {
    for (const page of job.plan.pages) {
      throwIfAborted(signal);
      drawPage(ctx, page, job, assets, total);
      const blob = await canvasToPng(canvas);
      throwIfAborted(signal);
      const rendered: CardnewsRenderedPage = { page, blob, url: URL.createObjectURL(blob) };
      pages.push(rendered);
      onPage?.(rendered, pages.length, total);
      await nextTick();
    }
    return pages;
  } catch (error) {
    revokeCardnewsPages(pages);
    throw error;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
