// 이번 달 추천 상품(2026-12-25 관리자 요청 — "JBTM PICK처럼 두고푸드 DB센터에도 '이번 달 추천 상품'. 오픈채팅 단톡방에
// 일주일에 한 번 카톡으로 링크를 보내면, 누르면 지금 가장 좋은 가격으로 가장 잘 팔리는·이번 달 가장 잘 팔리는 상품을
// 농·축·수산물 3개 + 가공·건강식품 3개로 보여 주게").
// - 회차(issue) = 카톡으로 보낼 때마다 하나, 주소 /pick?set=YYYYMMDD. 관리자가 상품과 한 줄 메모를 고르고 게시합니다.
// - 회차에는 상품 id·메모만 저장하고 가격·품절·사진·추천 까닭(이번 달 판매 순위 등)은 열 때마다 지금 값으로 보여 줍니다.
// - /pick(메뉴)은 이번 달에 게시한 가장 최근 회차, 없으면 지금 판매로 고른 자동 추천을 보여 줍니다.
import { plainCategoryName, type SupplyStatus } from "./supply-status";

export type PickGroupKey = "fresh" | "processed";
export const PICK_GROUP_KEYS: readonly PickGroupKey[] = ["fresh", "processed"];
export const PICK_PER_GROUP = 3;
// 저장해 두는 회차 수(넘으면 오래된 회차부터 지움) · 공개 화면 '지난 추천'에 보이는 수
export const PICK_ISSUE_LIMIT = 60;
export const PICK_RECENT_ISSUES = 6;
export const PICK_TITLE_MAX = 60;
export const PICK_SUBTITLE_MAX = 140;
export const PICK_NOTE_MAX = 60;
export const PICK_PATH = "/pick";

export const PICK_GROUPS: Record<PickGroupKey, { label: string; lead: string }> = {
  fresh: { label: "농·축·수산물", lead: "산지에서 바로 보내는 신선 상품" },
  processed: { label: "가공·건강식품", lead: "꾸준히 다시 찾는 가공식품·건강식품" }
};

export const PICK_DEFAULT_TITLE = "지금 가장 잘 나가는 상품만 골랐어요";
export const PICK_DEFAULT_SUBTITLE = "두고푸드 판매 기록과 지금 공급가로 고른 추천이에요. 농·축·수산물 3가지, 가공·건강식품 3가지를 확인해 보세요.";

// 농·축·수산물 = 농산·수산·축산·선물세트(과일 선물세트). 해외직구(생활용품)는 추천하지 않습니다. 나머지는 가공·건강식품.
const FRESH_CATEGORY_NAMES = new Set(["농산", "수산", "축산", "선물세트"]);
const EXCLUDED_CATEGORY_NAMES = new Set(["해외직구"]);

export function pickGroupOfCategory(categoryName?: string | null): PickGroupKey | null {
  const name = plainCategoryName(categoryName);
  if (!name || EXCLUDED_CATEGORY_NAMES.has(name)) return null;
  return FRESH_CATEGORY_NAMES.has(name) ? "fresh" : "processed";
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

/** 20261225 → 12 */
export function pickIssueMonth(id: string) {
  return isPickIssueId(id) ? Number(id.slice(4, 6)) : 0;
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

/** 관리자가 보낸 회차 정리·검사(같은 상품 두 번 · 묶음마다 3개 넘음 · 상품 없음은 거절) */
export function normalizePickIssueInput(input: unknown, today: string = pickIssueIdOf()): PickIssueCheck {
  if (!input || typeof input !== "object") return { ok: false, message: "추천 내용을 확인해 주세요." };
  const raw = input as Record<string, unknown>;
  const id = raw.id === undefined || raw.id === null || raw.id === "" ? today : String(raw.id).replace(/-/g, "").trim();
  if (!isPickIssueId(id)) return { ok: false, message: "회차 날짜를 확인해 주세요(예: 2026-12-25)." };
  if (typeof raw.title === "string" && raw.title.trim().length > PICK_TITLE_MAX) return { ok: false, message: `제목은 ${PICK_TITLE_MAX}자까지 쓸 수 있어요.` };
  if (typeof raw.subtitle === "string" && raw.subtitle.trim().length > PICK_SUBTITLE_MAX) return { ok: false, message: `소개 글은 ${PICK_SUBTITLE_MAX}자까지 쓸 수 있어요.` };
  if (!Array.isArray(raw.items)) return { ok: false, message: "추천할 상품을 골라 주세요." };
  const items: PickIssueItem[] = [];
  const seen = new Set<string>();
  const counts: Record<PickGroupKey, number> = { fresh: 0, processed: 0 };
  for (const entry of raw.items) {
    if (!entry || typeof entry !== "object") return { ok: false, message: "추천할 상품을 다시 골라 주세요." };
    const item = entry as Record<string, unknown>;
    const productId = typeof item.productId === "string" ? item.productId.trim() : "";
    const group = item.group === "fresh" || item.group === "processed" ? item.group : null;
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

/** 게시한 회차 중 가장 최근(번호가 큰) 것. month("YYYYMM")를 주면 그 달 회차만 */
export function latestPublishedIssue<T extends Pick<PickIssue, "id" | "published">>(issues: T[], month?: string): T | null {
  let best: T | null = null;
  for (const issue of issues) {
    if (!issue.published) continue;
    if (month && !issue.id.startsWith(month)) continue;
    if (!best || issue.id > best.id) best = issue;
  }
  return best;
}

// ── 추천 까닭(열 때마다 지금 판매로) ──────────────────────────────────
export type PickReasonKind = "month_rank" | "week_rank" | "price_down" | "in_season";
export type PickReason = { kind: PickReasonKind; label: string };
// 순위 표시는 묶음 안 10위까지만
export const PICK_RANK_LABEL_LIMIT = 10;

export function pickReasonLabel(kind: PickReasonKind, value = 0) {
  if (kind === "month_rank") return `이번 달 판매 ${value}위`;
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
  month: number;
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
  monthOrders: number;
  monthQuantity: number;
  weekOrders: number;
  monthRank: number | null;
  weekRank: number | null;
  previousPrice: number | null;
  inSeason: boolean;
  reasons: PickReason[];
  score: number;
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
  month: number;
  generatedAt: string;
  sales: { monthFrom: string; weekFrom: string; to: string };
};

/** 카톡 단톡방에 붙여 넣을 글(상품 이름 + 링크). names는 묶음 순서대로 */
export function pickShareText(input: { title: string; month: number; url: string; names: Record<PickGroupKey, string[]> }) {
  const lines = [`[두고푸드 PICK] ${input.month}월 추천 상품`, input.title];
  for (const key of PICK_GROUP_KEYS) {
    const names = input.names[key].filter(Boolean);
    if (names.length === 0) continue;
    lines.push("", `■ ${PICK_GROUPS[key].label}`);
    names.forEach((name, index) => lines.push(`${index + 1}. ${name}`));
  }
  lines.push("", "▶ 가격·옵션·배송 확인", input.url);
  return lines.join("\n");
}
