// 카톡 상품 안내 이미지(2026-12-28 관리자 요청 — 다른 회사가 오픈채팅 단톡방에 날마다 올리는 "상품 안내" 이미지(표지 + 품절·재입고 ·
// 가격 인상·인하 목록)를 두고푸드 모양으로 · 격주마다(2026-12-30부터 매주 월요일) 잘 팔리는 상품(TOP 10)도 함께 · MD가 관리자 공지·팝업 > '품절·가격 카톡'에서
// 이미지를 받아(ZIP) 압축을 풀고 카톡으로 바로 보내게 · 마스터 관리자가 모두 관리).
// 서버(services/kakao-cardnews.ts)는 고른 날짜의 품절·재입고·신규·가격 인상·인하와 주간 TOP 10을 빠짐없이 주고, 화면(pages/admin/
// KakaoCardnews.tsx)이 설정(뺄 카테고리·상품 · TOP 10·신규 넣기 · 맨 아래 안내 글)을 적용해 이 파일의 규칙으로 쪽을 나눈 뒤 캔버스로 PNG를 그립니다.
// 쪽 나누기·쪽 번호·파일 이름·칸 크기는 서버 테스트와 화면이 같은 값을 쓰도록 여기에 둡니다.
import { isNoticeDayKey, kakaoNoticeDayText } from "./kakao-notices";
import {
  PICK_ROUND_DAYS,
  activePickRound,
  isPickIssueId,
  pickDaysBetween,
  pickIdAddDays,
  pickWeekdayOf,
  type PickDelivery,
  type PickGroupKey,
  type PickIssue
} from "./monthly-picks";

export type CardnewsStockSection = "soldOut" | "restocked" | "newProducts";
export type CardnewsPriceSection = "up" | "down";
export type CardnewsSection = CardnewsStockSection | CardnewsPriceSection | "picks";

export const CARDNEWS_STOCK_SECTIONS: readonly CardnewsStockSection[] = ["soldOut", "restocked", "newProducts"];
export const CARDNEWS_PRICE_SECTIONS: readonly CardnewsPriceSection[] = ["up", "down"];

export const CARDNEWS_SECTION_LABELS: Record<CardnewsSection, string> = {
  soldOut: "품절",
  restocked: "재입고·판매 재개",
  newProducts: "신규 상품",
  up: "가격 인상",
  down: "가격 인하",
  picks: "주간 인기 TOP 10"
};

/** 품절·재입고·신규 한 줄 */
export type CardnewsItem = {
  /** "상품 id|옵션 id"(옵션이 아니면 "상품 id|") */
  key: string;
  productId: string;
  categoryId: string | null;
  /** 지금 상품명(옵션은 "상품명 · 옵션명") */
  name: string;
  imageUrl: string | null;
  /** 지금 가격(수강생 단가, 없으면 일반공급가) — 품절은 null */
  price: number | null;
};

export type CardnewsPriceChange = { oldPrice: number; newPrice: number };

/** 가격 인상·인하 한 줄 — 가격변동 공지 엑셀(카톡 공지용)과 같은 기준(그날 처음 값 → 마지막 값 · 제자리면 뺌) */
export type CardnewsPriceRow = {
  key: string;
  productId: string;
  categoryId: string | null;
  name: string;
  imageUrl: string | null;
  direction: CardnewsPriceSection;
  /** 수강생 단가(바뀌지 않았으면 null) */
  aPrice: CardnewsPriceChange | null;
  /** 일반공급가(바뀌지 않았으면 null) */
  generalPrice: CardnewsPriceChange | null;
};

export type CardnewsPickStatus = "on_sale" | "season_ended" | "sold_out";

export type CardnewsPick = {
  rank: number;
  productId: string;
  categoryId: string | null;
  name: string;
  imageUrl: string | null;
  /** 수강생 단가(없으면 일반공급가) — 옵션이 여럿이면 가장 낮은 값부터 */
  price: number;
  optionCount: number;
  delivery: PickDelivery;
  status: CardnewsPickStatus;
  /** 추천 까닭 글자(예: "최근 7일 판매 1위") */
  reasons: string[];
};

export type CardnewsPickGroup = { key: PickGroupKey; label: string; items: CardnewsPick[] };

export type CardnewsPicks = {
  /** issue = 관리자가 게시한 회차 · auto = 최근 7일 판매로 고른 자동 추천(공개 /pick과 같은 상품) */
  mode: "issue" | "auto";
  roundId: string | null;
  /** "12.28(월) ~ 1.3(일)"(회차 기간) · 자동이면 판매 순위를 센 최근 7일 */
  period: string;
  /** TOP 10을 넣는 월요일의 기준(YYYYMMDD) — 이날부터 회차 길이(PICK_ROUND_DAYS, 2026-12-30부터 7일)마다 = 매주 월요일 */
  anchor: string;
  groups: CardnewsPickGroup[];
};

export type CardnewsCategory = { id: string; name: string };

export type CardnewsPicksMode = "round" | "always" | "off";
export const CARDNEWS_PICKS_MODES: readonly CardnewsPicksMode[] = ["round", "always", "off"];
export const CARDNEWS_PICKS_MODE_LABELS: Record<CardnewsPicksMode, string> = {
  round: "매주 월요일(회차 시작일)에만",
  always: "날마다",
  off: "넣지 않음"
};

export type CardnewsSettings = {
  /** 주간 TOP 10 쪽을 언제 넣는지(화면에서 이번 한 번만 켜고 끌 수 있음) */
  picksMode: CardnewsPicksMode;
  /** 그날 새로 등록한 상품 칸을 넣는지 */
  includeNew: boolean;
  /** 모든 이미지에서 뺄 카테고리(대표 카테고리) */
  excludeCategoryIds: string[];
  /** 모든 이미지에서 뺄 상품 */
  excludeProductIds: string[];
  /** 이미지 맨 아래 안내 글 한 줄(예: "※ 리뷰 택배 서비스 제외") */
  footerNote: string;
};

export type CardnewsSavedSettings = CardnewsSettings & {
  /** 마지막으로 저장한 때(저장한 적 없으면 null) — 저장할 때 함께 보내 다른 관리자가 먼저 바꿨는지 확인 */
  updatedAt: string | null;
  updatedBy: string | null;
};

export const CARDNEWS_EXCLUDE_MAX = 300;
export const CARDNEWS_FOOTER_MAX = 60;

export const DEFAULT_CARDNEWS_SETTINGS: CardnewsSettings = {
  picksMode: "round",
  includeNew: true,
  excludeCategoryIds: [],
  excludeProductIds: [],
  footerNote: ""
};

export type KakaoCardnewsView = {
  /** 오늘(한국 날짜 YYYY-MM-DD) */
  today: string;
  /** 고른 날짜 */
  day: string;
  /** 고를 수 있는 날짜(오늘부터 지난 3일 — 품절·가격 카톡 글과 같은 4일) */
  days: string[];
  soldOut: CardnewsItem[];
  restocked: CardnewsItem[];
  newProducts: CardnewsItem[];
  up: CardnewsPriceRow[];
  down: CardnewsPriceRow[];
  /** 주간 TOP 10(불러오지 못했으면 null) */
  picks: CardnewsPicks | null;
  /** 뺄 카테고리 고르기(사용 중인 카테고리 + 이날 목록에 나온 카테고리) */
  categories: CardnewsCategory[];
  settings: CardnewsSavedSettings;
  /** 설정에서 뺀 상품의 이름(DB센터에 있는 상품만 — 화면의 '뺄 상품' 칩) */
  excludedProducts: CardnewsCategory[];
  /** 가격 회원 잠금이 걸렸는지 — 이미지에는 가격이 들어가므로 보낼 곳 안내 */
  membersOnly: boolean;
  generatedAt: string;
};

// ── 설정 ────────────────────────────────────────────────────────────
function idList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (seen.size >= CARDNEWS_EXCLUDE_MAX) break;
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (id && id.length <= 80) seen.add(id);
  }
  return [...seen];
}

/** 맨 아래 안내 글: 한 줄 · 60자까지(이모지가 반으로 잘리지 않게 글자 단위) */
export function cleanCardnewsFooter(value: unknown) {
  if (typeof value !== "string") return "";
  const line = value.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return Array.from(line).slice(0, CARDNEWS_FOOTER_MAX).join("").trim();
}

export function normalizeCardnewsSettings(input: unknown): CardnewsSettings {
  const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const mode = value.picksMode;
  return {
    picksMode: typeof mode === "string" && (CARDNEWS_PICKS_MODES as readonly string[]).includes(mode) ? mode as CardnewsPicksMode : DEFAULT_CARDNEWS_SETTINGS.picksMode,
    includeNew: typeof value.includeNew === "boolean" ? value.includeNew : DEFAULT_CARDNEWS_SETTINGS.includeNew,
    excludeCategoryIds: idList(value.excludeCategoryIds),
    excludeProductIds: idList(value.excludeProductIds),
    footerNote: cleanCardnewsFooter(value.footerNote)
  };
}

export function sameCardnewsSettings(first: CardnewsSettings, second: CardnewsSettings) {
  const a = normalizeCardnewsSettings(first);
  const b = normalizeCardnewsSettings(second);
  const sameList = (x: string[], y: string[]) => x.length === y.length && [...x].sort().join("\n") === [...y].sort().join("\n");
  return a.picksMode === b.picksMode
    && a.includeNew === b.includeNew
    && a.footerNote === b.footerNote
    && sameList(a.excludeCategoryIds, b.excludeCategoryIds)
    && sameList(a.excludeProductIds, b.excludeProductIds);
}

// ── 주간 TOP 10 넣는 날(2026-12-30 전에는 격주) ─────────────────────────
/** "2026-12-28" → "20261228" */
export function cardnewsDayId(day: string) {
  return isNoticeDayKey(day) ? day.replace(/-/g, "") : "";
}

function dayOfId(id: string) {
  return `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`;
}

/** TOP 10을 처음 넣기 시작한 월요일(2026-12-28) — 게시한 추천 회차가 하나도 없을 때 이날부터 7일마다(매주 월요일) */
export const CARDNEWS_PICKS_EPOCH = "20261228";

/**
 * TOP 10을 넣는 월요일의 기준: 오늘이 든 게시 회차(시작 월요일) → 오늘 전에 시작한 가장 늦은 게시 회차 → 가장 이른 앞날 게시 회차 →
 * 2026-12-28. 관리자 추천 상품 화면의 '다음 보내는 날'(회차 시작 + 7일)과 같은 월요일이 됩니다(주간 회차라 모든 월요일).
 */
export function cardnewsPicksAnchor(issues: ReadonlyArray<Pick<PickIssue, "id" | "published">>, today: string) {
  const mondays = issues.filter((issue) => issue.published && isPickIssueId(issue.id) && pickWeekdayOf(issue.id) === 1);
  const active = activePickRound([...mondays], today);
  if (active) return active.id;
  const past = mondays.filter((issue) => issue.id <= today).sort((a, b) => b.id.localeCompare(a.id))[0];
  if (past) return past.id;
  const future = mondays.filter((issue) => issue.id > today).sort((a, b) => a.id.localeCompare(b.id))[0];
  return future?.id ?? CARDNEWS_PICKS_EPOCH;
}

/** TOP 10을 넣는 날인지 — 기준 월요일(anchor)부터 회차 길이(7일)마다 돌아오는 월요일 = 매주 월요일 */
export function isCardnewsPicksDay(day: string, anchor: string) {
  const id = cardnewsDayId(day);
  if (!id || !isPickIssueId(anchor) || pickWeekdayOf(id) !== 1) return false;
  const gap = pickDaysBetween(anchor, id);
  return Number.isFinite(gap) && ((gap % PICK_ROUND_DAYS) + PICK_ROUND_DAYS) % PICK_ROUND_DAYS === 0;
}

/** 그날 또는 그 뒤 첫 TOP 10 날(다음 월요일, YYYY-MM-DD, 날짜가 틀리면 "") */
export function nextCardnewsPicksDay(day: string, anchor: string) {
  const id = cardnewsDayId(day);
  if (!id || !isPickIssueId(anchor)) return "";
  for (let offset = 0; offset < PICK_ROUND_DAYS; offset += 1) {
    const candidate = dayOfId(pickIdAddDays(id, offset));
    if (isCardnewsPicksDay(candidate, anchor)) return candidate;
  }
  return "";
}

/** 그날 이미지에 TOP 10을 넣는지(저장한 설정 기준 — 화면에서 이번만 바꿀 수 있음) */
export function cardnewsPicksDefault(day: string, picks: Pick<CardnewsPicks, "anchor"> | null, mode: CardnewsPicksMode) {
  if (!picks || mode === "off") return false;
  return mode === "always" || isCardnewsPicksDay(day, picks.anchor);
}

// ── 설정 적용 ───────────────────────────────────────────────────────
export type CardnewsContent = {
  day: string;
  soldOut: CardnewsItem[];
  restocked: CardnewsItem[];
  newProducts: CardnewsItem[];
  up: CardnewsPriceRow[];
  down: CardnewsPriceRow[];
  /** 넣을 TOP 10(뺀 상품을 빼고 순위를 다시 매김 · 넣지 않으면 null) */
  picks: CardnewsPicks | null;
  footerNote: string;
};

type CardnewsSource = Pick<KakaoCardnewsView, "day" | "soldOut" | "restocked" | "newProducts" | "up" | "down" | "picks">;

/** 뺄 카테고리·상품을 모든 칸(TOP 10 포함)에서 빼고, 신규·TOP 10 넣기를 적용합니다. */
export function applyCardnewsSettings(view: CardnewsSource, settings: CardnewsSettings, options: { includePicks: boolean }): CardnewsContent {
  const clean = normalizeCardnewsSettings(settings);
  const categories = new Set(clean.excludeCategoryIds);
  const products = new Set(clean.excludeProductIds);
  const keep = (item: { productId: string; categoryId: string | null }) => !products.has(item.productId) && !(item.categoryId && categories.has(item.categoryId));
  let picks: CardnewsPicks | null = null;
  if (options.includePicks && view.picks) {
    const groups = view.picks.groups
      .map((group) => ({ ...group, items: group.items.filter(keep).map((item, index) => ({ ...item, rank: index + 1 })) }))
      .filter((group) => group.items.length > 0);
    if (groups.length > 0) picks = { ...view.picks, groups };
  }
  return {
    day: view.day,
    soldOut: view.soldOut.filter(keep),
    restocked: view.restocked.filter(keep),
    newProducts: clean.includeNew ? view.newProducts.filter(keep) : [],
    up: view.up.filter(keep),
    down: view.down.filter(keep),
    picks,
    footerNote: clean.footerNote
  };
}

export type CardnewsCounts = Record<CardnewsStockSection | CardnewsPriceSection, number> & { changes: number; picks: number };

export function cardnewsCounts(content: Pick<CardnewsContent, CardnewsStockSection | CardnewsPriceSection | "picks">): CardnewsCounts {
  const counts = {
    soldOut: content.soldOut.length,
    restocked: content.restocked.length,
    newProducts: content.newProducts.length,
    up: content.up.length,
    down: content.down.length
  };
  return {
    ...counts,
    changes: counts.soldOut + counts.restocked + counts.newProducts + counts.up + counts.down,
    picks: content.picks ? content.picks.groups.reduce((sum, group) => sum + group.items.length, 0) : 0
  };
}

// ── 쪽 크기·칸 크기(화면 그리기와 같은 값) ──────────────────────────
export const CARDNEWS_PAGE = { width: 1080, height: 1440 } as const;

export const CARDNEWS_LAYOUT = {
  /** 목록 쪽 본문 위·아래(머리 띠 128 + 연두 줄 8 아래 · 바닥 글 위) */
  bodyTop: 160,
  bodyBottom: 1336,
  /** 칸 제목 띠 · 띠 아래 간격 · 같은 쪽 칸 사이 */
  bar: 84,
  barGap: 14,
  sectionGap: 34,
  /** 줄 높이 */
  stockRow: 64,
  priceRow: 76,
  pickRow: 104
} as const;

const BODY_HEIGHT = CARDNEWS_LAYOUT.bodyBottom - CARDNEWS_LAYOUT.bodyTop;

/** 가격 인상·인하 한 쪽 줄 수(14) — 넘치면 쪽마다 고르게 나눔(예: 50줄 → 13 · 13 · 12 · 12) */
export const CARDNEWS_PRICE_ROWS_PER_PAGE = Math.floor((BODY_HEIGHT - CARDNEWS_LAYOUT.bar - CARDNEWS_LAYOUT.barGap) / CARDNEWS_LAYOUT.priceRow);
/** 품절·재입고·신규가 한 쪽에 칸 하나만 있을 때 줄 수 */
export const CARDNEWS_STOCK_ROWS_PER_PAGE = Math.floor((BODY_HEIGHT - CARDNEWS_LAYOUT.bar - CARDNEWS_LAYOUT.barGap) / CARDNEWS_LAYOUT.stockRow);

// ── 쪽 나누기 ───────────────────────────────────────────────────────
export type CardnewsStockBlock = {
  section: CardnewsStockSection;
  /** 이 쪽에 그릴 줄(from 포함 · to 빼고) */
  from: number;
  to: number;
  total: number;
  /** 앞 쪽에서 이어지는 칸 */
  continued: boolean;
};

export type CardnewsPageSpec =
  | { kind: "cover" }
  | { kind: "stock"; blocks: CardnewsStockBlock[] }
  | { kind: "price"; section: CardnewsPriceSection; from: number; to: number; total: number }
  | { kind: "picks"; group: PickGroupKey };

export type CardnewsPlannedPage = CardnewsPageSpec & {
  /** 1부터(표지 = 1) */
  number: number;
  /** ZIP 안 파일 이름 — 숫자로 시작해 압축을 풀면 보내는 순서대로 놓임(영문·숫자만: 압축 프로그램마다 한글 이름이 깨지지 않게) */
  fileName: string;
};

export type CardnewsPlan = {
  pages: CardnewsPlannedPage[];
  /** 칸마다 처음 쪽·끝 쪽 */
  sections: Partial<Record<CardnewsSection, { first: number; last: number }>>;
};

/** n줄을 쪽마다 max줄 아래로 고르게 나눔: [시작, 끝) 목록 */
export function balancedChunks(count: number, max: number): Array<[number, number]> {
  if (count <= 0 || max <= 0) return [];
  const pages = Math.ceil(count / max);
  const base = Math.floor(count / pages);
  const extra = count % pages;
  const chunks: Array<[number, number]> = [];
  let at = 0;
  for (let page = 0; page < pages; page += 1) {
    const size = base + (page < extra ? 1 : 0);
    chunks.push([at, at + size]);
    at += size;
  }
  return chunks;
}

function pageSlug(spec: CardnewsPageSpec) {
  if (spec.kind === "cover") return "cover";
  if (spec.kind === "stock") return "stock";
  if (spec.kind === "price") return spec.section === "up" ? "price-up" : "price-down";
  return `top10-${spec.group}`;
}

/**
 * 표지 → 품절·재입고·신규(이어 붙임, 칸 제목 아래 2줄이 안 들어가면 다음 쪽 · 넘치면 다음 쪽에 "(이어서)") → 가격 인상 → 가격 인하(각각 새 쪽부터,
 * 쪽마다 14줄 아래로 고르게) → TOP 10(묶음마다 한 쪽).
 */
export function planCardnewsPages(content: Pick<CardnewsContent, CardnewsStockSection | CardnewsPriceSection | "picks">): CardnewsPlan {
  const L = CARDNEWS_LAYOUT;
  const specs: CardnewsPageSpec[] = [{ kind: "cover" }];
  let blocks: CardnewsStockBlock[] = [];
  let used = 0;
  const flush = () => {
    if (blocks.length > 0) specs.push({ kind: "stock", blocks });
    blocks = [];
    used = 0;
  };
  for (const section of CARDNEWS_STOCK_SECTIONS) {
    const total = content[section].length;
    let at = 0;
    while (at < total) {
      const gap = blocks.length > 0 ? L.sectionGap : 0;
      const fit = Math.floor((BODY_HEIGHT - used - gap - L.bar - L.barGap) / L.stockRow);
      if (blocks.length > 0 && fit < Math.min(2, total - at)) {
        flush();
        continue;
      }
      const take = Math.max(1, Math.min(fit, total - at));
      blocks.push({ section, from: at, to: at + take, total, continued: at > 0 });
      used += gap + L.bar + L.barGap + take * L.stockRow;
      at += take;
      if (at < total) flush();
    }
  }
  flush();
  for (const section of CARDNEWS_PRICE_SECTIONS) {
    const total = content[section].length;
    for (const [from, to] of balancedChunks(total, CARDNEWS_PRICE_ROWS_PER_PAGE)) specs.push({ kind: "price", section, from, to, total });
  }
  if (content.picks) {
    for (const group of content.picks.groups) if (group.items.length > 0) specs.push({ kind: "picks", group: group.key });
  }
  const digits = Math.max(2, String(specs.length).length);
  const pages: CardnewsPlannedPage[] = specs.map((spec, index) => ({
    ...spec,
    number: index + 1,
    fileName: `${String(index + 1).padStart(digits, "0")}_${pageSlug(spec)}.png`
  }));
  const sections: CardnewsPlan["sections"] = {};
  const mark = (section: CardnewsSection, number: number) => {
    const range = sections[section];
    sections[section] = range ? { first: Math.min(range.first, number), last: Math.max(range.last, number) } : { first: number, last: number };
  };
  for (const page of pages) {
    if (page.kind === "stock") for (const block of page.blocks) mark(block.section, page.number);
    else if (page.kind === "price") mark(page.section, page.number);
    else if (page.kind === "picks") mark("picks", page.number);
  }
  return { pages, sections };
}

// ── 글자 ────────────────────────────────────────────────────────────
export function cardnewsWon(value: number) {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

/** +1,000원 · −1,000원(빼기는 긴 줄표 U+2212) */
export function cardnewsDiffText(change: CardnewsPriceChange) {
  const diff = change.newPrice - change.oldPrice;
  return `${diff > 0 ? "+" : diff < 0 ? "\u2212" : ""}${Math.abs(diff).toLocaleString("ko-KR")}원`;
}

/** 줄에서 차이를 보여 줄 가격: 수강생 단가가 바뀌었으면 그것(0원 끝이면 일반공급가가 바뀌었을 때 일반공급가), 아니면 일반공급가 */
export function cardnewsMainChange(row: Pick<CardnewsPriceRow, "aPrice" | "generalPrice">): { field: "aPrice" | "generalPrice"; change: CardnewsPriceChange } | null {
  const usable = (change: CardnewsPriceChange | null) => Boolean(change && change.oldPrice > 0 && change.newPrice > 0);
  if (row.aPrice && (usable(row.aPrice) || !row.generalPrice)) return { field: "aPrice", change: row.aPrice };
  if (row.generalPrice) return { field: "generalPrice", change: row.generalPrice };
  return row.aPrice ? { field: "aPrice", change: row.aPrice } : null;
}

/** 인상·인하: 바뀐 칸이 모두 오르면 인상 · 모두 내리면 인하 · 엇갈리면 차이를 보여 줄 가격(위)으로 — 제자리면 null */
export function cardnewsDirectionOf(row: Pick<CardnewsPriceRow, "aPrice" | "generalPrice">): CardnewsPriceSection | null {
  const changes = [row.aPrice, row.generalPrice].filter((change): change is CardnewsPriceChange => Boolean(change && change.newPrice !== change.oldPrice));
  if (changes.length === 0) return null;
  if (changes.every((change) => change.newPrice > change.oldPrice)) return "up";
  if (changes.every((change) => change.newPrice < change.oldPrice)) return "down";
  const main = cardnewsMainChange(row);
  return main && main.change.newPrice !== main.change.oldPrice ? (main.change.newPrice > main.change.oldPrice ? "up" : "down") : null;
}

/** "A · B · C 외 39종" */
export function cardnewsSampleNames(items: ReadonlyArray<{ name: string }>, max = 3) {
  const names = items.slice(0, max).map((item) => item.name);
  const rest = items.length - names.length;
  return rest > 0 ? `${names.join(" · ")} 외 ${rest.toLocaleString("ko-KR")}종` : names.join(" · ");
}

/** "12월 28일(월)" */
export function cardnewsDayText(day: string) {
  return kakaoNoticeDayText(day);
}

/** 내려받는 ZIP 이름 — "두고푸드_상품안내_12월28일.zip" */
export function cardnewsZipName(day: string) {
  if (!isNoticeDayKey(day)) return "두고푸드_상품안내.zip";
  const [, month, date] = day.split("-").map(Number);
  return `두고푸드_상품안내_${month}월${date}일.zip`;
}

/** 한 장 내려받을 때 이름 — "두고푸드_상품안내_12월28일_01_cover.png" */
export function cardnewsImageName(day: string, page: Pick<CardnewsPlannedPage, "fileName">) {
  return `${cardnewsZipName(day).replace(/\.zip$/, "")}_${page.fileName}`;
}

/** 미리보기 이름표 — "표지" · "품절 · 재입고·판매 재개" · "가격 인상 1~14 / 42" · "TOP 10 · 농·축·수산물" */
export function cardnewsPageLabel(page: CardnewsPlannedPage, picks?: Pick<CardnewsPicks, "groups"> | null) {
  if (page.kind === "cover") return "표지";
  if (page.kind === "stock") {
    return Array.from(new Set(page.blocks.map((block) => CARDNEWS_SECTION_LABELS[block.section]))).join(" · ");
  }
  if (page.kind === "price") return `${CARDNEWS_SECTION_LABELS[page.section]} ${page.from + 1}~${page.to} / ${page.total}`;
  const label = picks?.groups.find((group) => group.key === page.group)?.label ?? "";
  return label ? `TOP 10 · ${label}` : "TOP 10";
}
