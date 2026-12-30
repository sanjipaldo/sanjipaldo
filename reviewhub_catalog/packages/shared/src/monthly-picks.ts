// 주간 추천 상품(처음 이름 '이번 달 추천 상품' → '격주 추천 상품' → 2026-12-30부터 '주간 추천 상품'. 2026-12-25 관리자 요청 — "JBTM PICK처럼 두고푸드 DB센터에도 추천 상품. 오픈채팅 단톡방에 카톡으로 링크를
// 보내면, 누르면 지금 가장 좋은 가격으로 가장 잘 팔리는 상품을 농·축·수산물 3개 + 가공·건강식품 3개로 보여 주게" → 같은 날
// 두 번째 요청 "격주 단위로 — 2주 단위로 메시지를 (매주) 월요일에 보내게" → 2026-12-26 "여기서 TOP 10을 — 카테고리는 똑같이
// 농축수산물 / 건강식품(가공식품) 2개로": 묶음마다 TOP 10, 01~10위 → 같은 날 세 번째 "농축수산물 / 가공식품 / 건강식품 세 가지로 나누고,
// TOP 10은 회원 가입한 사람만 · 건강식품은 국내/해외 배송을 정확하게": 묶음 3개(fresh · processed · health) · 카드마다 배송(delivery))
// → 2026-12-30 "2주마다 말고 매주 월요일 오전(점심 전)에 보내는 주 단위로": 회차 7일(PICK_ROUND_DAYS) · 이름 '주간 추천' · 자동 추천은 최근 7일 판매 순위.
// - 회차(issue) = 매주 월요일 오전(점심 전)에 카톡으로 보내는 추천 하나. 회차 번호 = 시작 월요일 날짜(YYYYMMDD), 주소 /pick?set=YYYYMMDD.
//   회차는 그 월요일부터 그 주 일요일까지 7일(PICK_ROUND_DAYS) 동안 추천 메뉴에 보입니다. 예전(격주) 회차도 저장된 그대로 이 규칙으로
//   보여 줍니다(회차에는 기간을 저장하지 않음 — 시작 월요일만).
// - 회차에는 상품 id·메모만 저장하고 가격·품절·사진·추천 까닭(최근 7일 판매 순위 등)은 열 때마다 지금 값으로 보여 줍니다.
// - /pick(메뉴)은 오늘이 들어 있는 게시 회차(activePickRound), 없으면 최근 7일 판매로 고른 자동 추천을 보여 줍니다.
import { plainCategoryName, type SupplyStatus } from "./supply-status";

export type PickGroupKey = "fresh" | "processed" | "health";
export const PICK_GROUP_KEYS: readonly PickGroupKey[] = ["fresh", "processed", "health"];

export function isPickGroupKey(value: unknown): value is PickGroupKey {
  return typeof value === "string" && (PICK_GROUP_KEYS as readonly string[]).includes(value);
}
// 묶음마다 TOP 10(2026-12-26 — 그 전 회차는 3개씩이고 그대로 보입니다)
export const PICK_PER_GROUP = 10;
// 저장해 두는 회차 수(넘으면 오래된 회차부터 지움) · 공개 화면 '지난 추천'에 보이는 수
export const PICK_ISSUE_LIMIT = 60;
export const PICK_RECENT_ISSUES = 6;
export const PICK_TITLE_MAX = 60;
export const PICK_SUBTITLE_MAX = 140;
export const PICK_NOTE_MAX = 60;
export const PICK_PATH = "/pick";

// 2026-12-26 세 번째 요청부터 묶음 3개(그 전 회차의 'processed' 가공·건강식품 상품은 지금 카테고리로 다시 나눠 보여 줌 — 서버 getPublicPicks)
export const PICK_GROUPS: Record<PickGroupKey, { label: string; lead: string }> = {
  fresh: { label: "농·축·수산물", lead: "산지에서 바로 보내는 신선 상품" },
  processed: { label: "가공식품", lead: "꾸준히 다시 찾는 가공식품" },
  health: { label: "건강식품", lead: "국내·해외 건강식품을 함께 골랐어요 · 카드마다 국내 배송/해외 배송 표시" }
};

export const PICK_DEFAULT_TITLE = "지금 가장 잘 나가는 상품만 골랐어요";
// 기본 소개 글에는 개수를 넣지 않습니다(2026-12-26 TOP 10 — 덜 고른 회차·숨김 상품이 빠진 회차·예전 3개 회차도 어긋나지 않게,
// 묶음마다 몇 개인지는 바로 아래 칩 "농·축·수산물 TOP 10"이 실제 수로 보여 줌). 비워 두고 저장하면 이 글이 회차에 저장됩니다.
// 2026-12-26 세 번째 요청 "TOP 10만 격주로 우리가 추천해 준다는 형태로" → '2주마다 … 골라 드리는 추천'(머리 칸 작은 글 '격주 추천 TOP 10'과 함께).
// 2026-12-30 주간 회차 → '매주 월요일 … 골라 드리는 추천'(머리 칸 작은 글 '주간 추천 TOP 10').
export const PICK_DEFAULT_SUBTITLE = "두고푸드가 매주 월요일 판매 기록과 지금 공급가로 골라 드리는 추천이에요. 농·축·수산물 · 가공식품 · 건강식품 인기 순위를 확인해 보세요.";
// 예전 기본 소개 글(비워 두고 저장한 회차에 그대로 들어 있음) — 보여 줄 때 지금 기본 글로 바꿉니다(묶음 이름·보내는 주기가 바뀌어서)
export const PICK_PREVIOUS_DEFAULT_SUBTITLES: readonly string[] = [
  "두고푸드 판매 기록과 지금 공급가로 고른 추천이에요. 농·축·수산물 3가지, 가공·건강식품 3가지를 확인해 보세요.",
  "두고푸드 판매 기록과 지금 공급가로 고른 추천이에요. 농·축·수산물과 가공·건강식품 인기 순위를 확인해 보세요.",
  "두고푸드가 2주마다 판매 기록과 지금 공급가로 골라 드리는 추천이에요. 농·축·수산물 · 가공식품 · 건강식품 인기 순위를 확인해 보세요."
];

/** 회차 소개 글 — 비었거나 예전 기본 글이면 지금 기본 글 */
export function pickSubtitleOf(subtitle?: string | null) {
  const value = subtitle?.trim() ?? "";
  return !value || PICK_PREVIOUS_DEFAULT_SUBTITLES.includes(value) ? PICK_DEFAULT_SUBTITLE : value;
}

// 농·축·수산물 = 농산·수산·축산·선물세트(과일 선물세트). 해외직구(생활용품)는 추천하지 않습니다. 건강식품 = 이름에 '건강식품'이 든
// 카테고리(🚚 국내 건강식품 · ✈️ 해외 건강식품 · 예전 💊 건강식품 — 상품 정보 칸 과세 규칙 product-extras.ts와 같은 찾기). 나머지는 가공식품.
const FRESH_CATEGORY_NAMES = new Set(["농산", "수산", "축산", "선물세트"]);
const EXCLUDED_CATEGORY_NAMES = new Set(["해외직구"]);

function compactName(name?: string | null) {
  return String(name ?? "").normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "");
}

export function pickGroupOfCategory(categoryName?: string | null): PickGroupKey | null {
  const name = plainCategoryName(categoryName);
  if (!name || EXCLUDED_CATEGORY_NAMES.has(name)) return null;
  if (FRESH_CATEGORY_NAMES.has(name)) return "fresh";
  return compactName(name).includes("건강식품") ? "health" : "processed";
}

// ── 배송(국내/해외) ─────────────────────────────────────────────────
// 2026-12-26 "건강식품은 국내·해외가 같이 TOP 10 — 해외 배송인지 국내 배송인지 정확하게": 상품 배송유형(products.shippingType —
// 발주오라 배송유형과 같은 칸)이 해외이거나, 카테고리 배송유형(categories.shippingType)이 해외이거나, 카테고리 이름이 '해외 …'(✈️ 해외 건강식품)면 해외 배송.
export type PickDelivery = "domestic" | "overseas";
export const PICK_DELIVERY_LABELS: Record<PickDelivery, string> = { domestic: "국내 배송", overseas: "해외 배송" };

export function pickDeliveryOf(input: { productShippingType?: unknown; categoryShippingType?: unknown; categoryName?: string | null }): PickDelivery {
  if (input.productShippingType === "overseas" || input.categoryShippingType === "overseas") return "overseas";
  return compactName(plainCategoryName(input.categoryName)).startsWith("해외") ? "overseas" : "domestic";
}

// ── 회차 ─────────────────────────────────────────────────────────────
export type PickIssueItem = { productId: string; group: PickGroupKey; note: string };
export type PickIssue = {
  id: string;
  title: string;
  subtitle: string;
  items: PickIssueItem[];
  published: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  updatedBy: string | null;
};
export type PickIssueValue = Pick<PickIssue, "id" | "title" | "subtitle" | "items" | "published">;

/** 한국 날짜 → 회차 번호(YYYYMMDD) */
export function pickIssueIdOf(value: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(value).replace(/-/g, "");
}

export function isPickIssueId(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 20261225 → "2026년 12월 25일" */
export function pickIssueDateText(id: string) {
  if (!isPickIssueId(id)) return "";
  return `${id.slice(0, 4)}년 ${Number(id.slice(4, 6))}월 ${Number(id.slice(6, 8))}일`;
}

// ── 주간 회차(월요일 ~ 그 주 일요일, 2026-12-30부터 — 그 전에는 격주 14일) ──────────
export const PICK_ROUND_DAYS = 7;
export const PICK_MONDAY_MESSAGE = "회차는 월요일에 시작해요. 월요일 날짜를 골라 주세요(예: 2026-12-28).";
const DAY_MS = 86_400_000;
const WEEKDAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

function idTime(id: string) {
  return Date.UTC(Number(id.slice(0, 4)), Number(id.slice(4, 6)) - 1, Number(id.slice(6, 8)));
}

function idOfTime(time: number) {
  const date = new Date(time);
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
}

/** 20261228 + 7 → 20270104(잘못된 번호면 "") */
export function pickIdAddDays(id: string, days: number) {
  return isPickIssueId(id) ? idOfTime(idTime(id) + days * DAY_MS) : "";
}

/** 0 = 일요일, 1 = 월요일 … 6 = 토요일(잘못된 번호면 -1) */
export function pickWeekdayOf(id: string) {
  return isPickIssueId(id) ? new Date(idTime(id)).getUTCDay() : -1;
}

export function isPickMonday(id: string) {
  return pickWeekdayOf(id) === 1;
}

/** 그날이 든 주의 월요일(그날이 월요일이면 그날) */
export function pickMondayOf(id: string) {
  const weekday = pickWeekdayOf(id);
  return weekday < 0 ? "" : pickIdAddDays(id, -((weekday + 6) % 7));
}

/** 그날 또는 그 뒤 첫 월요일 */
export function pickMondayOnOrAfter(id: string) {
  const weekday = pickWeekdayOf(id);
  return weekday < 0 ? "" : pickIdAddDays(id, (8 - weekday) % 7);
}

/** from → to 날 수(같은 날 0, 지난날이면 음수, 잘못된 번호면 NaN) */
export function pickDaysBetween(from: string, to: string) {
  return isPickIssueId(from) && isPickIssueId(to) ? Math.round((idTime(to) - idTime(from)) / DAY_MS) : Number.NaN;
}

/** 두 회차 기간(각 7일)이 겹치는지 — 월요일 회차끼리는 겹치지 않고, 예전 월요일이 아닌 회차만 겹칠 수 있음 */
export function pickRoundsOverlap(a: string, b: string) {
  return isPickIssueId(a) && isPickIssueId(b) && a <= pickIdAddDays(b, PICK_ROUND_DAYS - 1) && b <= pickIdAddDays(a, PICK_ROUND_DAYS - 1);
}

/** 회차 마지막 날(시작 월요일 + 6일 = 그 주 일요일) */
export function pickRoundEnd(id: string) {
  return pickIdAddDays(id, PICK_ROUND_DAYS - 1);
}

/** 20261228 → short "12.28(월)" · long "12월 28일(월)" */
export function pickDayText(id: string, style: "short" | "long" = "short") {
  if (!isPickIssueId(id)) return "";
  const month = Number(id.slice(4, 6));
  const day = Number(id.slice(6, 8));
  const weekday = WEEKDAY_NAMES[pickWeekdayOf(id)];
  return style === "long" ? `${month}월 ${day}일(${weekday})` : `${month}.${day}(${weekday})`;
}

/** 회차 기간: short "12.28(월) ~ 1.3(일)" · long "12월 28일(월) ~ 1월 3일(일)" */
export function pickRoundPeriodText(id: string, style: "short" | "long" = "short") {
  if (!isPickIssueId(id)) return "";
  return `${pickDayText(id, style)} ~ ${pickDayText(pickRoundEnd(id), style)}`;
}

/** 오늘이 그 회차 기간(시작 월요일 ~ 그 주 일요일) 안인지 */
export function isPickRoundActive(id: string, today: string) {
  return isPickIssueId(id) && isPickIssueId(today) && id <= today && today <= pickRoundEnd(id);
}

/** 오늘 추천 메뉴에 보일 회차 = 기간 안 게시 회차 중 가장 늦게 시작한 것(앞날 회차는 시작일부터) */
export function activePickRound<T extends Pick<PickIssue, "id" | "published">>(issues: T[], today: string): T | null {
  let best: T | null = null;
  for (const issue of issues) {
    if (!issue.published || !isPickRoundActive(issue.id, today)) continue;
    if (!best || issue.id > best.id) best = issue;
  }
  return best;
}

/**
 * 다음에 보낼 월요일(매주 월요일) = 지금 회차 시작 다음 날부터 첫 월요일 — 월요일 회차면 시작 + 7일(다음 주 월요일), 예전('이번 달'
 * 때)에 만든 월요일이 아닌 회차면 그 기간 안의 다음 월요일(월요일을 건너뛰지 않음). 지금 회차가 없으면 오늘(월요일) 또는 다음 월요일.
 */
export function nextPickRoundStart<T extends Pick<PickIssue, "id" | "published">>(issues: T[], today: string) {
  const active = activePickRound(issues, today);
  return pickMondayOnOrAfter(active ? pickIdAddDays(active.id, 1) : today);
}

/** 새 회차 기본 날짜 = 다음에 보낼 월요일부터 한 주씩, 아직 회차가 없는 첫 월요일 */
export function newPickRoundId<T extends Pick<PickIssue, "id" | "published">>(issues: T[], today: string) {
  const taken = new Set(issues.map((issue) => issue.id));
  let id = nextPickRoundStart(issues, today);
  for (let guard = 0; guard < PICK_ISSUE_LIMIT && taken.has(id); guard += 1) id = pickIdAddDays(id, PICK_ROUND_DAYS);
  return id;
}

export function pickPagePath(id?: string | null) {
  return id && isPickIssueId(id) ? `${PICK_PATH}?set=${id}` : PICK_PATH;
}

// 카톡 단톡방에 보내는 링크는 늘 운영 주소(관리자가 미리보기 배포·로컬에서 복사해도 같게)
export const PICK_SITE_ORIGIN = "https://doogofood.site";
export function pickShareUrl(id?: string | null) {
  return `${PICK_SITE_ORIGIN}${pickPagePath(id)}`;
}

/** 20261225 ↔ "2026-12-25"(날짜 입력 칸) */
export function pickIssueInputValue(id: string) {
  return isPickIssueId(id) ? `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}` : "";
}

function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "";
}

export type PickIssueCheck = { ok: true; value: PickIssueValue } | { ok: false; message: string };

/**
 * 관리자가 보낸 회차 정리·검사(같은 상품 두 번 · 묶음마다 PICK_PER_GROUP(10)개 넘음 · 상품 없음 · 월요일이 아닌 날은 거절).
 * 날짜를 안 주면 이번 주 월요일. keepId = 고치는 회차의 지금 번호 — 월요일 회차 전에 만든 월요일이 아닌 회차도 날짜를 바꾸지 않으면 그대로 둡니다.
 */
export function normalizePickIssueInput(input: unknown, today: string = pickIssueIdOf(), options: { keepId?: string | null } = {}): PickIssueCheck {
  if (!input || typeof input !== "object") return { ok: false, message: "추천 내용을 확인해 주세요." };
  const raw = input as Record<string, unknown>;
  const id = raw.id === undefined || raw.id === null || raw.id === "" ? pickMondayOf(today) : String(raw.id).replace(/-/g, "").trim();
  if (!isPickIssueId(id)) return { ok: false, message: "회차 날짜를 확인해 주세요(예: 2026-12-28)." };
  if (!isPickMonday(id) && id !== options.keepId) return { ok: false, message: PICK_MONDAY_MESSAGE };
  if (typeof raw.title === "string" && raw.title.trim().length > PICK_TITLE_MAX) return { ok: false, message: `제목은 ${PICK_TITLE_MAX}자까지 쓸 수 있어요.` };
  if (typeof raw.subtitle === "string" && raw.subtitle.trim().length > PICK_SUBTITLE_MAX) return { ok: false, message: `소개 글은 ${PICK_SUBTITLE_MAX}자까지 쓸 수 있어요.` };
  if (!Array.isArray(raw.items)) return { ok: false, message: "추천할 상품을 골라 주세요." };
  const items: PickIssueItem[] = [];
  const seen = new Set<string>();
  const counts: Record<PickGroupKey, number> = { fresh: 0, processed: 0, health: 0 };
  for (const entry of raw.items) {
    if (!entry || typeof entry !== "object") return { ok: false, message: "추천할 상품을 다시 골라 주세요." };
    const item = entry as Record<string, unknown>;
    const productId = typeof item.productId === "string" ? item.productId.trim() : "";
    const group = isPickGroupKey(item.group) ? item.group : null;
    if (!productId || productId.length > 80 || !group) return { ok: false, message: "추천할 상품을 다시 골라 주세요." };
    if (seen.has(productId)) return { ok: false, message: "같은 상품을 두 번 골랐어요." };
    if (typeof item.note === "string" && item.note.trim().length > PICK_NOTE_MAX) return { ok: false, message: `한 줄 메모는 ${PICK_NOTE_MAX}자까지 쓸 수 있어요.` };
    counts[group] += 1;
    if (counts[group] > PICK_PER_GROUP) return { ok: false, message: `${PICK_GROUPS[group].label}은 ${PICK_PER_GROUP}개까지 고를 수 있어요.` };
    seen.add(productId);
    items.push({ productId, group, note: text(item.note, PICK_NOTE_MAX) });
  }
  if (items.length === 0) return { ok: false, message: "추천할 상품을 한 개 이상 골라 주세요." };
  return {
    ok: true,
    value: {
      id,
      title: text(raw.title, PICK_TITLE_MAX) || PICK_DEFAULT_TITLE,
      subtitle: text(raw.subtitle, PICK_SUBTITLE_MAX) || PICK_DEFAULT_SUBTITLE,
      items,
      published: raw.published !== false
    }
  };
}

// ── 추천 까닭(열 때마다 지금 판매로) ──────────────────────────────────
// 2026-12-30 주간 회차부터 판매 순위는 최근 7일 하나(예전 '최근 2주 판매 N위' two_week_rank는 없앰)
export type PickReasonKind = "week_rank" | "price_down" | "in_season";
export type PickReason = { kind: PickReasonKind; label: string };
// 순위 표시는 묶음 안 10위까지만
export const PICK_RANK_LABEL_LIMIT = 10;

export function pickReasonLabel(kind: PickReasonKind, value = 0) {
  if (kind === "week_rank") return `최근 7일 판매 ${value}위`;
  if (kind === "price_down") return "가격 인하";
  return `${value}월 제철`;
}

// ── 공개 응답 ────────────────────────────────────────────────────────
export type PublicPickItem = {
  // 관리자가 고른(자동 추천은 가장 잘 팔린 판매중) 상품. 옵션 묶음이면 카드 하나에 옵션 모두
  productId: string;
  group: PickGroupKey;
  rank: number;
  note: string;
  reasons: PickReason[];
  // 최근 30일 안 가격을 내린 상품의 내리기 전 일반공급가(가격 잠금이면 null)
  previousPrice: number | null;
  status: SupplyStatus;
  // 국내 배송 / 해외 배송(2026-12-26 — 예전 응답에는 없음)
  delivery?: PickDelivery;
};
export type PublicPickSection = { key: PickGroupKey; label: string; lead: string; items: PublicPickItem[] };
export type PickIssueSummary = { id: string; title: string; publishedAt: string | null };
export type PublicPicksView<TProduct = unknown, TGroup = unknown, TCategory = unknown, TPolicy = unknown> = {
  mode: "issue" | "auto";
  issue: (PickIssueSummary & { subtitle: string; updatedAt: string; published: boolean }) | null;
  // 주소에 적힌 회차(없거나 잘못되면 null) · 그 회차를 찾지 못해 다른 것을 보여 주는지
  requested: string | null;
  fallback: boolean;
  title: string;
  subtitle: string;
  generatedAt: string;
  sections: PublicPickSection[];
  products: TProduct[];
  groups: TGroup[];
  categories: TCategory[];
  shippingPolicies: TPolicy[];
  issues: PickIssueSummary[];
  pricesLocked?: boolean;
};

// ── 관리자 응답 ──────────────────────────────────────────────────────
export type PickCandidate = {
  productId: string;
  cardKey: string;
  name: string;
  optionCount: number;
  imageUrl: string | null;
  categoryId: string;
  categoryName: string;
  group: PickGroupKey;
  generalPrice: number;
  studentPrice: number;
  status: SupplyStatus;
  // 최근 7일(오늘 포함) 판매 · 최근 2주(오늘 포함 14일 — 그 전 7일 판매를 점수에 조금 넣으려고) 판매, 순위는 최근 7일 주문 수로
  // (2026-12-30 주간 회차부터 — 그 전에는 최근 2주 순위 twoWeekRank가 먼저였음)
  weekOrders: number;
  twoWeekOrders: number;
  weekRank: number | null;
  previousPrice: number | null;
  inSeason: boolean;
  reasons: PickReason[];
  score: number;
  delivery?: PickDelivery;
};
export type PickProductBrief = {
  productId: string;
  name: string;
  imageUrl: string | null;
  categoryName: string;
  group: PickGroupKey | null;
  // 공개 단가표에 없으면 hidden(숨김·삭제) — 공개 화면에서 빠집니다
  status: SupplyStatus | "hidden";
  generalPrice: number;
  studentPrice: number;
  optionCount: number;
};
export type PickAdminView = {
  issues: PickIssue[];
  products: Record<string, PickProductBrief>;
  candidates: Record<PickGroupKey, PickCandidate[]>;
  auto: Record<PickGroupKey, string[]>;
  today: string;
  generatedAt: string;
  // 판매를 센 기간: 최근 7일 weekFrom ~ to(순위·까닭) · 그 앞 7일까지 twoWeekFrom ~ to(점수에 조금)
  sales: { twoWeekFrom: string; weekFrom: string; to: string };
  // 공개 /pick이 회원 전용인지(2026-12-26 세 번째 요청 — 관리자 > 셀러 회원 잠금 '추천 상품', 관리자 API만 채움)
  membersOnly?: boolean;
};

/** 카톡 글에 묶음마다 보여 줄 상품 수(2026-12-28 관리자 요청 "카톡에는 3개씩만, 그 밑은 점점으로 링크 더보기로 유도") */
export const PICK_SHARE_SHOW = 3;

/** 카톡 글에서 묶음 3위 밑 줄 — "… 4~10위는 아래 링크에서 더보기"(넷째만 남으면 "… 4위는 …") */
export function pickShareMoreLine(total: number, shown = PICK_SHARE_SHOW) {
  if (total <= shown) return null;
  const from = shown + 1;
  return `… ${from === total ? `${from}위` : `${from}~${total}위`}는 아래 링크에서 더보기`;
}

/**
 * 카톡 단톡방에 붙여 넣을 글(상품 이름 + 링크). period = 회차 기간("12.28(월) ~ 1.3(일)") 또는 오늘("12.25(금)"), names는 묶음 순서대로.
 * 묶음 머리는 "■ 농·축·수산물 TOP 10"(고른 수 그대로 — 예전 3개 회차는 TOP 3). 상품 이름은 묶음마다 3개까지(PICK_SHARE_SHOW)만 넣고
 * 그 밑 줄 "… 4~10위는 아래 링크에서 더보기"로 링크를 누르게 함(2026-12-28 관리자 요청 — 글이 너무 길지 않게, 전체 TOP 10은 /pick에서).
 * 회원 전용(membersOnly)이면 끝 줄이 "▶ 회원 로그인하고 가격·옵션·배송 확인"(2026-12-26 세 번째 요청 — 가입 유도).
 */
export function pickShareText(input: { title: string; period: string; url: string; names: Partial<Record<PickGroupKey, string[]>>; membersOnly?: boolean }) {
  const lines = [`[두고푸드 PICK] ${input.period} 추천 상품`, input.title];
  for (const key of PICK_GROUP_KEYS) {
    const names = (input.names[key] ?? []).filter(Boolean);
    if (names.length === 0) continue;
    lines.push("", `■ ${PICK_GROUPS[key].label} TOP ${names.length}`);
    names.slice(0, PICK_SHARE_SHOW).forEach((name, index) => lines.push(`${index + 1}. ${name}`));
    const more = pickShareMoreLine(names.length);
    if (more) lines.push(more);
  }
  lines.push("", input.membersOnly ? "▶ 회원 로그인하고 가격·옵션·배송 확인" : "▶ 가격·옵션·배송 확인", input.url);
  return lines.join("\n");
}
