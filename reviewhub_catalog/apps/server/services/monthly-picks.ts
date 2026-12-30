// 주간 추천 상품(2026-12-25 관리자 요청 — 오픈채팅 단톡방에 보내는 '두고푸드 PICK' 링크, 같은 날 두 번째 요청으로 2주에 한 번
// 월요일에 보내는 격주 회차 → 2026-12-30 "매주 월요일 오전(점심 전)에 보내는 주 단위로": 회차 = 월요일 ~ 그 주 일요일 7일, 공용 규칙은
// packages/shared/src/monthly-picks.ts). 2026-12-26부터 묶음마다 TOP 10
// (PICK_PER_GROUP). 같은 날 세 번째 요청으로 묶음 3개(농·축·수산물 / 가공식품 / 건강식품) — 예전 회차의 '가공·건강식품' 상품은
// 지금 카테고리로 다시 나눠 보여 주고(getPublicPicks), 카드마다 국내 배송 / 해외 배송(delivery — 상품·카테고리 배송 유형)을 붙입니다.
// - 저장: baljuora_sync_store "monthly_picks" = { issues: PickIssue[] } — 새 표·마이그레이션 없이 씁니다(팝업과 같은 방식:
//   읽은 때(updatedAt)가 그대로일 때만 쓰고, 아니면 다시 읽어 다시 적용).
// - 상품 정보는 공개 단가표가 만들어 둔 응답(publicCatalogBody, 단가표 버전마다 한 번 만듦)을 그대로 씁니다 — 노출·삭제·가격·
//   품절·옵션 묶음이 공개 단가표와 늘 같고, 숨긴 상품·원가는 들어오지 않습니다.
// - 판매: 주문 동기화로 가져온 판매 줄(잘 팔리는 순 자동 진열과 같은 셈 loadProductSalesStats) — 최근 7일(오늘 포함, 판매 순위·
//   추천 까닭 '최근 7일 판매 N위'), 최근 2주(오늘 포함 14일 — 그 앞 7일 판매를 점수에 조금 넣어 한 주 주문이 적어도 순위가 덜 흔들리게).
//   가격 인하: 최근 30일 일반공급가 변경 이력. 같은 서버에서 10분 기억합니다.
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncStore, categories as categoriesTable, priceHistories, products as productsTable } from "../db/schema";
import {
  PICK_DEFAULT_TITLE,
  PICK_GROUPS,
  PICK_GROUP_KEYS,
  PICK_ISSUE_LIMIT,
  PICK_PER_GROUP,
  PICK_RANK_LABEL_LIMIT,
  PICK_RECENT_ISSUES,
  PICK_ROUND_DAYS,
  activePickRound,
  isPickGroupKey,
  isPickIssueId,
  normalizePickIssueInput,
  pickDayText,
  pickDeliveryOf,
  pickGroupOfCategory,
  pickIssueIdOf,
  pickReasonLabel,
  pickRoundPeriodText,
  pickSubtitleOf,
  type PickAdminView,
  type PickCandidate,
  type PickDelivery,
  type PickGroupKey,
  type PickIssue,
  type PickIssueItem,
  type PickIssueSummary,
  type PickProductBrief,
  type PickReason,
  type PublicPickItem,
  type PublicPicksView
} from "@repo/shared/monthly-picks";
import { isMonthInSeason, seasonApplies, supplyStatus, type SupplyStatus } from "@repo/shared/supply-status";
import { cardnewsPicksAnchor, type CardnewsPicks } from "@repo/shared/kakao-cardnews";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import type { AutoOrderStat } from "@repo/shared/auto-display-order";
import { autoOrderPeriod, loadProductSalesStats } from "./auto-display-order";
import { publicCatalogBody } from "./catalog-version";
import { lockCatalogData } from "./price-lock";

export const MONTHLY_PICKS_KEY = "monthly_picks";
const WRITE_TRIES = 4;
const STATS_MS = 10 * 60_000;
const ISSUE_CACHE_MS = 20_000;
const PRICE_DROP_DAYS = 30;
// 점수에 넣는 판매 기간: 최근 7일(회차 하나 PICK_ROUND_DAYS) + 그 앞 7일까지 = 14일(2026-12-30 주간 회차 — 순위·까닭은 최근 7일)
const SCORE_SALES_DAYS = 14;
const CANDIDATE_LIMIT = 40;
const SEARCH_LIMIT = 40;
// 자동 추천은 한 카테고리에서 묶음 수의 절반까지(TOP 10이면 5개 — 예: 농산만 10개가 되지 않게) — 모자라면 채움.
// 이 몫으로 먼저 고르는 상품은 추천 까닭(판매 순위 10위 안 · 가격 인하 · 제철)이 있는 상품만(까닭 칩이 빈 카드가 TOP 10에 끼지 않게)
const AUTO_PER_CATEGORY = Math.ceil(PICK_PER_GROUP / 2);

// ── 공개 단가표 응답에서 쓰는 칸 ─────────────────────────────────────
type CatalogProduct = {
  id: string;
  name: string;
  imageUrl: string | null;
  categoryId: string;
  generalPrice: number;
  aPrice: number;
  salePrice?: number | null;
  isSoldOut: boolean;
  isSeasonEnded?: boolean;
  isAlwaysOnSale?: boolean;
  saleStartMonth: number | null;
  saleEndMonth: number | null;
  shippingPolicyId?: string | null;
  options?: Array<{ isSoldOut: boolean; aPrice?: number; generalPrice?: number }>;
  [key: string]: unknown;
};
type CatalogGroup = { id: string; name: string; imageUrl: string | null; categoryId: string | null; productIds: string[]; [key: string]: unknown };
type CatalogCategory = { id: string; name: string; [key: string]: unknown };
type CatalogPolicy = { id: string; [key: string]: unknown };
type CatalogParts = { categories: CatalogCategory[]; products: CatalogProduct[]; groups: CatalogGroup[]; shippingPolicies: CatalogPolicy[] };

let parsedCatalog: { body: string; data: CatalogParts } | null = null;

async function catalogParts(): Promise<CatalogParts> {
  const body = await publicCatalogBody();
  if (parsedCatalog && parsedCatalog.body === body) return parsedCatalog.data;
  const parsed = JSON.parse(body) as { data?: Partial<CatalogParts> };
  const data: CatalogParts = {
    categories: Array.isArray(parsed.data?.categories) ? parsed.data.categories : [],
    products: Array.isArray(parsed.data?.products) ? parsed.data.products : [],
    groups: Array.isArray(parsed.data?.groups) ? parsed.data.groups : [],
    shippingPolicies: Array.isArray(parsed.data?.shippingPolicies) ? parsed.data.shippingPolicies : []
  };
  parsedCatalog = { body, data };
  return data;
}

// ── 판매·가격 인하(10분 기억) ────────────────────────────────────────
type PickStats = {
  today: string;
  twoWeekFrom: string;
  weekFrom: string;
  twoWeek: Map<string, AutoOrderStat>;
  week: Map<string, AutoOrderStat>;
  // 상품 id → 최근 30일 안 처음 바꾸기 전 일반공급가
  before: Map<string, number>;
};

let statsCache: { key: string; at: number; promise: Promise<PickStats> } | null = null;

function addDays(key: string, days: number) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function loadPriceBefore(today: string) {
  const since = addDays(today, -PRICE_DROP_DAYS);
  const rows = await getDb().select({ productId: priceHistories.productId, oldPrice: priceHistories.oldPrice, changedAt: priceHistories.changedAt })
    .from(priceHistories)
    .where(and(eq(priceHistories.field, "generalPrice"), isNull(priceHistories.optionId), sql`${priceHistories.changedAt} >= ${since}`));
  const first = new Map<string, { at: string; price: number }>();
  for (const row of rows) {
    if (!row.productId || typeof row.oldPrice !== "number" || row.oldPrice <= 0) continue;
    const at = String(row.changedAt ?? "");
    const seen = first.get(row.productId);
    if (!seen || at < seen.at) first.set(row.productId, { at, price: row.oldPrice });
  }
  return new Map([...first].map(([productId, value]) => [productId, value.price]));
}

async function loadPickStats(now: number): Promise<PickStats> {
  const today = seoulDateKey(new Date(now));
  if (statsCache && statsCache.key === today && now - statsCache.at < STATS_MS) return statsCache.promise;
  // 판매 순위는 회차 하나(7일)와 같은 길이 · 점수에는 그 앞 7일까지(14일) — 달력 달이 아니라 오늘부터 거꾸로 세어 달이 바뀐 첫날에도 비지 않게
  const weekFrom = autoOrderPeriod(PICK_ROUND_DAYS, today).from;
  const twoWeekFrom = autoOrderPeriod(SCORE_SALES_DAYS, today).from;
  const promise = Promise.all([
    loadProductSalesStats(twoWeekFrom, today),
    loadProductSalesStats(weekFrom, today),
    loadPriceBefore(today)
  ]).then(([twoWeek, week, before]) => ({ today, twoWeekFrom, weekFrom, twoWeek, week, before }));
  statsCache = { key: today, at: now, promise };
  promise.catch(() => { if (statsCache?.promise === promise) statsCache = null; });
  return promise;
}

// ── 카드(옵션 묶음이면 카드 하나) ────────────────────────────────────
type PickCard = {
  key: string;
  group: CatalogGroup | null;
  name: string;
  categoryId: string;
  categoryName: string;
  pickGroup: PickGroupKey | null;
  // 국내 배송 / 해외 배송(옵션 하나라도 해외 배송 상품이거나 카테고리가 해외면 해외 배송)
  delivery: PickDelivery;
  options: CatalogProduct[];
  index: number;
  imageUrl: string | null;
  status: SupplyStatus;
  onSale: CatalogProduct[];
  // 가장 잘 팔린 판매중 옵션(자동 추천·후보의 상품 id) · 화면 가격 기준(판매중 옵션 중 가장 낮은 일반공급가)
  rep: CatalogProduct;
  basis: CatalogProduct;
  // 최근 7일 주문·수량(순위) · 최근 2주 주문(점수에 그 앞 7일을 조금)
  weekOrders: number;
  weekQuantity: number;
  twoWeekOrders: number;
  previousPrice: number | null;
  inSeason: boolean;
  weekRank: number | null;
  score: number;
};

type PickContext = {
  parts: CatalogParts;
  stats: PickStats;
  // 제철·판매기간 판단에 쓰는 오늘의 달(1~12)
  month: number;
  cards: PickCard[];
  byProduct: Map<string, PickCard>;
};

function studentPrice(product: Pick<CatalogProduct, "aPrice" | "generalPrice">) {
  return typeof product.aPrice === "number" && product.aPrice > 0 ? product.aPrice : product.generalPrice;
}

function buildContext(parts: CatalogParts, stats: PickStats, month: number): PickContext {
  const categoryNames = new Map(parts.categories.map((category) => [category.id, category.name]));
  const categoryShipping = new Map(parts.categories.map((category) => [category.id, category.shippingType]));
  const byId = new Map(parts.products.map((product) => [product.id, product]));
  const groupOf = new Map<string, CatalogGroup>();
  for (const group of parts.groups) {
    for (const productId of group.productIds ?? []) if (!groupOf.has(productId)) groupOf.set(productId, group);
  }
  const statusOf = (product: CatalogProduct) => supplyStatus(product, seasonApplies(product, categoryNames.get(product.categoryId)), month);
  const twoWeekOf = (product: CatalogProduct) => stats.twoWeek.get(product.id) ?? null;
  const weekOf = (product: CatalogProduct) => stats.week.get(product.id) ?? null;
  const cards: PickCard[] = [];
  const byKey = new Map<string, PickCard>();
  const byProduct = new Map<string, PickCard>();
  parts.products.forEach((product, index) => {
    const group = groupOf.get(product.id) ?? null;
    const key = group ? `group:${group.id}` : product.id;
    const existing = byKey.get(key);
    if (existing) {
      byProduct.set(product.id, existing);
      return;
    }
    const options = group ? group.productIds.map((id) => byId.get(id)).filter((item): item is CatalogProduct => Boolean(item)) : [product];
    if (options.length === 0) options.push(product);
    const categoryId = group?.categoryId || product.categoryId;
    const categoryName = categoryNames.get(categoryId) ?? categoryNames.get(product.categoryId) ?? "";
    const statuses = options.map(statusOf);
    const status: SupplyStatus = statuses.includes("on_sale") ? "on_sale" : statuses.includes("season_ended") ? "season_ended" : "sold_out";
    const onSale = options.filter((option, at) => statuses[at] === "on_sale" && option.generalPrice > 0);
    const pool = onSale.length > 0 ? onSale : options;
    // 최근 2주 + 최근 7일 × 2 = 최근 7일 × 3 + 그 앞 7일(점수와 같은 무게)
    const weight = (option: CatalogProduct) => (twoWeekOf(option)?.orders ?? 0) + 2 * (weekOf(option)?.orders ?? 0);
    const rep = pool.reduce((best, option) => {
      const diff = weight(option) - weight(best);
      if (diff !== 0) return diff > 0 ? option : best;
      return option.generalPrice > 0 && (best.generalPrice <= 0 || option.generalPrice < best.generalPrice) ? option : best;
    }, pool[0]);
    const basis = pool.reduce((lowest, option) => option.generalPrice > 0 && (lowest.generalPrice <= 0 || option.generalPrice < lowest.generalPrice) ? option : lowest, pool[0]);
    const before = stats.before.get(basis.id);
    const previousPrice = typeof before === "number" && basis.generalPrice > 0 && before > basis.generalPrice ? before : null;
    const seasonal = seasonApplies(rep, categoryNames.get(rep.categoryId)) && !rep.isAlwaysOnSale && Boolean(rep.saleStartMonth && rep.saleEndMonth);
    const wholeYear = seasonal && ((rep.saleStartMonth! === 1 && rep.saleEndMonth! === 12) || rep.saleEndMonth! === rep.saleStartMonth! - 1);
    const inSeason = seasonal && !wholeYear && isMonthInSeason(month, rep.saleStartMonth, rep.saleEndMonth);
    const card: PickCard = {
      key,
      group,
      name: group?.name || product.name,
      categoryId,
      categoryName,
      pickGroup: pickGroupOfCategory(categoryName),
      delivery: pickDeliveryOf({
        productShippingType: options.some((option) => option.shippingType === "overseas") ? "overseas" : rep.shippingType,
        categoryShippingType: categoryShipping.get(categoryId) ?? categoryShipping.get(product.categoryId),
        categoryName
      }),
      options,
      index,
      imageUrl: group?.imageUrl || rep.imageUrl || options.find((option) => option.imageUrl)?.imageUrl || null,
      status,
      onSale,
      rep,
      basis,
      weekOrders: options.reduce((sum, option) => sum + (weekOf(option)?.orders ?? 0), 0),
      weekQuantity: options.reduce((sum, option) => sum + (weekOf(option)?.quantity ?? 0), 0),
      twoWeekOrders: options.reduce((sum, option) => sum + (twoWeekOf(option)?.orders ?? 0), 0),
      previousPrice,
      inSeason,
      weekRank: null,
      score: 0
    };
    // 점수 = 최근 7일 주문 × 3 + 그 앞 7일 주문(= 최근 2주 + 최근 7일 × 2) + 가격 인하 3 + 제철 1
    card.score = card.twoWeekOrders + 2 * card.weekOrders + (previousPrice ? 3 : 0) + (inSeason ? 1 : 0);
    cards.push(card);
    byKey.set(key, card);
    for (const option of options) if (!byProduct.has(option.id)) byProduct.set(option.id, card);
    byProduct.set(product.id, card);
  });
  // 순위: 같은 묶음(농·축·수산물 / 가공식품 / 건강식품) 판매중 카드끼리 최근 7일 주문 수(같으면 수량 → 최근 2주 주문 → 진열 순서)
  for (const groupKey of PICK_GROUP_KEYS) {
    const pool = cards.filter((card) => card.pickGroup === groupKey && card.onSale.length > 0);
    const byWeek = pool.filter((card) => card.weekOrders > 0)
      .sort((a, b) => b.weekOrders - a.weekOrders || b.weekQuantity - a.weekQuantity || b.twoWeekOrders - a.twoWeekOrders || a.index - b.index);
    byWeek.forEach((card, at) => { card.weekRank = at + 1; });
  }
  return { parts, stats, month, cards, byProduct };
}

function reasonsOf(card: PickCard, month: number): PickReason[] {
  const reasons: PickReason[] = [];
  if (card.weekRank && card.weekRank <= PICK_RANK_LABEL_LIMIT) reasons.push({ kind: "week_rank", label: pickReasonLabel("week_rank", card.weekRank) });
  if (card.previousPrice) reasons.push({ kind: "price_down", label: pickReasonLabel("price_down") });
  if (card.inSeason) reasons.push({ kind: "in_season", label: pickReasonLabel("in_season", month) });
  return reasons.slice(0, 3);
}

function byScore(a: PickCard, b: PickCard) {
  return b.score - a.score || b.weekOrders - a.weekOrders || b.twoWeekOrders - a.twoWeekOrders || a.index - b.index;
}

function rankedPool(context: PickContext, groupKey: PickGroupKey) {
  return context.cards.filter((card) => card.pickGroup === groupKey && card.onSale.length > 0).sort(byScore);
}

/**
 * 자동 추천 TOP 10: 점수(최근 7일 주문 × 3 + 그 앞 7일 주문 + 가격 인하·제철) 순, 사진 있고 추천 까닭이 있는 상품 · 한 카테고리 절반(5개)까지 →
 * 모자라면 사진 있는 상품으로 채움(카테고리 상관없이 점수 순) → 그래도 모자라면 아무 상품.
 * 고른 뒤 다시 점수 순으로 줄 세워 01~10위가 점수 순서와 같게 합니다.
 * (2026-12-26 미리보기: 카테고리 몫 때문에 판매 순위 10위 밖 상품이 까닭 칩 없이 8~10위에 들어가던 것 — 이제 그 자리는 까닭이 있는 상품이 채움)
 */
function autoPicks(context: PickContext, groupKey: PickGroupKey): PickCard[] {
  const pool = rankedPool(context, groupKey);
  const chosen: PickCard[] = [];
  const perCategory = new Map<string, number>();
  const passes: Array<(card: PickCard) => boolean> = [
    (card) => Boolean(card.imageUrl) && (perCategory.get(card.categoryName) ?? 0) < AUTO_PER_CATEGORY && reasonsOf(card, context.month).length > 0,
    (card) => Boolean(card.imageUrl),
    () => true
  ];
  for (const pass of passes) {
    for (const card of pool) {
      if (chosen.length >= PICK_PER_GROUP) break;
      if (chosen.includes(card) || !pass(card)) continue;
      chosen.push(card);
      perCategory.set(card.categoryName, (perCategory.get(card.categoryName) ?? 0) + 1);
    }
  }
  return chosen.sort(byScore);
}

function candidateOf(card: PickCard, month: number): PickCandidate | null {
  if (!card.pickGroup) return null;
  return {
    productId: card.rep.id,
    cardKey: card.key,
    name: card.name,
    optionCount: card.options.length,
    imageUrl: card.imageUrl,
    categoryId: card.categoryId,
    categoryName: card.categoryName,
    group: card.pickGroup,
    delivery: card.delivery,
    generalPrice: card.basis.generalPrice,
    studentPrice: studentPrice(card.basis),
    status: card.status,
    weekOrders: card.weekOrders,
    twoWeekOrders: card.twoWeekOrders,
    weekRank: card.weekRank,
    previousPrice: card.previousPrice,
    inSeason: card.inSeason,
    reasons: reasonsOf(card, month),
    score: card.score
  };
}

async function loadContext(now: number) {
  const [parts, stats] = await Promise.all([catalogParts(), loadPickStats(now)]);
  const month = Number(stats.today.slice(5, 7));
  return buildContext(parts, stats, month);
}

// ── 저장 ─────────────────────────────────────────────────────────────
type StoreRow = { issues: PickIssue[]; updatedAt: string | null };

function cleanStored(value: unknown): PickIssue | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!isPickIssueId(raw.id)) return null;
  const items: PickIssueItem[] = [];
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      const item = entry as Record<string, unknown> | null;
      if (!item || typeof item.productId !== "string" || !item.productId) continue;
      if (!isPickGroupKey(item.group)) continue;
      if (items.some((other) => other.productId === item.productId)) continue;
      items.push({ productId: item.productId, group: item.group, note: typeof item.note === "string" ? item.note : "" });
    }
  }
  return {
    id: raw.id,
    title: typeof raw.title === "string" && raw.title ? raw.title : PICK_DEFAULT_TITLE,
    subtitle: pickSubtitleOf(typeof raw.subtitle === "string" ? raw.subtitle : ""),
    items,
    published: raw.published === true,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    publishedAt: typeof raw.publishedAt === "string" && raw.publishedAt ? raw.publishedAt : null,
    updatedBy: typeof raw.updatedBy === "string" && raw.updatedBy ? raw.updatedBy : null
  };
}

function isMissingStore(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((message) => message.includes("no such table") && message.includes("baljuora_sync_store"));
}

async function readRow(): Promise<StoreRow> {
  try {
    const row = (await getDb().select({ value: baljuoraSyncStore.value, updatedAt: baljuoraSyncStore.updatedAt })
      .from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, MONTHLY_PICKS_KEY)).limit(1))[0];
    if (!row) return { issues: [], updatedAt: null };
    let parsed: { issues?: unknown } | null = null;
    try {
      parsed = JSON.parse(row.value) as { issues?: unknown } | null;
    } catch {
      parsed = null;
    }
    const issues = Array.isArray(parsed?.issues) ? parsed.issues.map(cleanStored).filter((issue): issue is PickIssue => issue !== null) : [];
    return { issues: sortIssues(issues), updatedAt: row.updatedAt };
  } catch (error) {
    if (isMissingStore(error)) return { issues: [], updatedAt: null };
    throw error;
  }
}

function sortIssues(issues: PickIssue[]) {
  return [...issues].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

let issueCache: { at: number; promise: Promise<PickIssue[]> } | null = null;

function cachedIssues(now = Date.now()) {
  if (issueCache && now - issueCache.at < ISSUE_CACHE_MS) return issueCache.promise;
  const promise = readRow().then((row) => row.issues);
  issueCache = { at: now, promise };
  promise.catch(() => { if (issueCache?.promise === promise) issueCache = null; });
  return promise;
}

/** 시험에서 쓰기: 같은 서버 기억을 비움 */
export function resetMonthlyPicksForTest() {
  issueCache = null;
  statsCache = null;
  parsedCatalog = null;
}

async function writeIssues<T>(change: (issues: PickIssue[]) => { issues: PickIssue[]; result: T }): Promise<T> {
  for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
    const row = await readRow();
    const { issues, result } = change(row.issues.map((issue) => ({ ...issue, items: issue.items.map((item) => ({ ...item })) })));
    const value = JSON.stringify({ issues: sortIssues(issues).slice(0, PICK_ISSUE_LIMIT) });
    let updatedAt = new Date().toISOString();
    if (row.updatedAt && updatedAt <= row.updatedAt) updatedAt = new Date(Date.parse(row.updatedAt) + 1).toISOString();
    const db = getDb();
    if (row.updatedAt === null) {
      const inserted = await db.insert(baljuoraSyncStore).values({ key: MONTHLY_PICKS_KEY, value, updatedAt }).onConflictDoNothing().returning({ key: baljuoraSyncStore.key });
      if (inserted.length > 0) {
        issueCache = null;
        return result;
      }
      continue;
    }
    const updated = await db.update(baljuoraSyncStore).set({ value, updatedAt })
      .where(and(eq(baljuoraSyncStore.key, MONTHLY_PICKS_KEY), eq(baljuoraSyncStore.updatedAt, row.updatedAt)))
      .returning({ key: baljuoraSyncStore.key });
    if (updated.length > 0) {
      issueCache = null;
      return result;
    }
  }
  throw new DatabaseError("DATABASE_QUERY_FAILED", "다른 곳에서 추천 상품을 고치는 중이에요. 잠시 후 다시 저장해 주세요.", 409);
}

function invalid(message: string): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, 400);
}

function notFound(): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", "추천 회차를 찾지 못했어요. 화면을 새로 고쳐 주세요.", 404);
}

// ── 공개 ─────────────────────────────────────────────────────────────
function summaryOf(issue: PickIssue): PickIssueSummary {
  return { id: issue.id, title: issue.title, publishedAt: issue.publishedAt };
}

type PublicPicks = PublicPicksView<CatalogProduct, CatalogGroup, CatalogCategory, CatalogPolicy>;

function assemble(context: PickContext, picks: Array<{ card: PickCard; productId: string; group: PickGroupKey; note: string }>) {
  const sections = PICK_GROUP_KEYS.map((groupKey) => {
    const items: PublicPickItem[] = picks.filter((pick) => pick.group === groupKey).map((pick, at) => ({
      productId: pick.productId,
      group: groupKey,
      rank: at + 1,
      note: pick.note,
      reasons: reasonsOf(pick.card, context.month),
      previousPrice: pick.card.previousPrice,
      status: pick.card.status,
      delivery: pick.card.delivery
    }));
    return { key: groupKey, label: PICK_GROUPS[groupKey].label, lead: PICK_GROUPS[groupKey].lead, items };
  });
  const productMap = new Map<string, CatalogProduct>();
  const groupMap = new Map<string, CatalogGroup>();
  for (const pick of picks) {
    for (const option of pick.card.options) productMap.set(option.id, option);
    if (pick.card.group) groupMap.set(pick.card.group.id, pick.card.group);
  }
  const products = [...productMap.values()];
  const policyIds = new Set(products.map((product) => product.shippingPolicyId).filter((id): id is string => Boolean(id)));
  return {
    sections,
    products,
    groups: [...groupMap.values()],
    categories: context.parts.categories,
    shippingPolicies: context.parts.shippingPolicies.filter((policy) => policyIds.has(policy.id))
  };
}

type ChosenPick = { card: PickCard; productId: string; group: PickGroupKey; note: string };

/** 회차 상품(공개 단가표에 없는 상품 뺌 · 지금 카테고리 묶음 · 묶음마다 TOP 10) → 보여 줄 상품이 없으면 최근 7일 판매로 고른 자동 추천 */
function picksOf(issue: PickIssue | null, context: PickContext): { mode: "issue" | "auto"; picks: ChosenPick[] } {
  const picks: ChosenPick[] = [];
  if (issue) {
    for (const item of issue.items) {
      const card = context.byProduct.get(item.productId);
      if (!card || picks.some((pick) => pick.card === card)) continue;
      // 묶음은 지금 카테고리로(2026-12-26 세 번째 — 예전 회차의 '가공·건강식품' 상품이 가공식품 / 건강식품으로 나뉨) · 묶음마다 TOP 10까지
      const group = card.pickGroup ?? item.group;
      if (picks.filter((pick) => pick.group === group).length >= PICK_PER_GROUP) continue;
      picks.push({ card, productId: item.productId, group, note: item.note });
    }
  }
  if (issue && picks.length > 0) return { mode: "issue", picks };
  const auto: ChosenPick[] = [];
  for (const groupKey of PICK_GROUP_KEYS) {
    for (const card of autoPicks(context, groupKey)) auto.push({ card, productId: card.rep.id, group: groupKey, note: "" });
  }
  return { mode: "auto", picks: auto };
}

/**
 * 공개 화면 응답. set이 있으면 그 회차(게시한 것만, preview면 게시 전도 — 카톡으로 보낸 주소는 기간이 지나도 늘 그 회차) → 없으면
 * 오늘이 든 게시 회차(시작 월요일 ~ 그 주 일요일, 앞날 회차는 그 월요일부터) → 그것도 없으면 최근 7일 판매로 고른 자동 추천.
 * 주소의 회차를 못 찾았을 때도 메뉴와 같은 것을 보여 줍니다. 회차 상품 중 공개 단가표에 없는 상품(숨김·삭제)은 뺍니다.
 */
export async function getPublicPicks(options: { set?: string | null; preview?: boolean; now?: number } = {}): Promise<PublicPicks> {
  const now = options.now ?? Date.now();
  const today = pickIssueIdOf(new Date(now));
  const requested = isPickIssueId(options.set) ? options.set : null;
  const [issues, context] = await Promise.all([cachedIssues(now), loadContext(now)]);
  let issue: PickIssue | null = null;
  let fallback = Boolean(options.set) && !requested;
  if (requested) {
    const found = issues.find((item) => item.id === requested) ?? null;
    if (found && (found.published || options.preview)) issue = found;
    else fallback = true;
  }
  if (!issue) issue = activePickRound(issues, today);
  const { mode, picks } = picksOf(issue, context);
  const parts = assemble(context, picks);
  const shown = mode === "issue" ? issue : null;
  return {
    mode,
    issue: shown ? { ...summaryOf(shown), subtitle: shown.subtitle, updatedAt: shown.updatedAt, published: shown.published } : null,
    requested,
    fallback: fallback || (Boolean(issue) && mode === "auto"),
    title: shown?.title || PICK_DEFAULT_TITLE,
    subtitle: pickSubtitleOf(shown?.subtitle),
    generatedAt: new Date(now).toISOString(),
    sections: parts.sections,
    products: parts.products,
    groups: parts.groups,
    categories: parts.categories,
    shippingPolicies: parts.shippingPolicies,
    // '지난 추천'은 시작한 게시 회차만(앞날 회차는 그 월요일부터)
    issues: issues.filter((item) => item.published && item.id <= today).slice(0, PICK_RECENT_ISSUES).map(summaryOf)
  };
}

/**
 * 카톡 상품 안내 이미지(2026-12-28, 관리자 공지·팝업 > '품절·가격 카톡')의 주간 TOP 10 — 공개 /pick 메뉴와 같은 상품(오늘이 든 게시 회차 →
 * 없으면 자동 추천). 가격은 공개 단가표의 수강생 단가(없으면 일반공급가 · 옵션이 여럿이면 판매중 옵션 중 가장 낮은 값부터), 원가는 넣지 않습니다.
 * anchor = TOP 10을 넣는 월요일의 기준(cardnewsPicksAnchor — 2026-12-30부터 매주 월요일). 자동 추천 기간은 판매 순위를 센 최근 7일.
 */
export async function getPickBriefs(now = Date.now()): Promise<CardnewsPicks> {
  const today = pickIssueIdOf(new Date(now));
  const [issues, context] = await Promise.all([cachedIssues(now), loadContext(now)]);
  const issue = activePickRound(issues, today);
  const { mode, picks } = picksOf(issue, context);
  const groups = PICK_GROUP_KEYS.map((key) => ({
    key,
    label: PICK_GROUPS[key].label,
    items: picks.filter((pick) => pick.group === key).map((pick, at) => ({
      rank: at + 1,
      productId: pick.productId,
      categoryId: pick.card.categoryId || null,
      name: pick.card.name,
      imageUrl: pick.card.imageUrl,
      price: studentPrice(pick.card.basis),
      optionCount: pick.card.options.length,
      delivery: pick.card.delivery,
      status: pick.card.status,
      reasons: reasonsOf(pick.card, context.month).map((reason) => reason.label)
    }))
  }));
  const shown = mode === "issue" ? issue : null;
  const idOf = (day: string) => day.replace(/-/g, "");
  return {
    mode,
    roundId: shown?.id ?? null,
    period: shown ? pickRoundPeriodText(shown.id) : `${pickDayText(idOf(context.stats.weekFrom))} ~ ${pickDayText(idOf(context.stats.today))}`,
    anchor: cardnewsPicksAnchor(issues, today),
    groups
  };
}

/** 가격 잠금: 상품 가격 0 · 내리기 전 가격 숨김(공개 단가표와 같은 규칙) */
export function lockPicksView(view: PublicPicks): PublicPicks {
  const locked = lockCatalogData({ products: view.products });
  return {
    ...view,
    products: locked.products ?? [],
    sections: view.sections.map((section) => ({ ...section, items: section.items.map((item) => ({ ...item, previousPrice: null })) })),
    pricesLocked: true
  };
}

// ── 관리자 ───────────────────────────────────────────────────────────
async function briefsFor(context: PickContext, issues: PickIssue[]) {
  const ids = [...new Set(issues.flatMap((issue) => issue.items.map((item) => item.productId)))];
  const briefs: Record<string, PickProductBrief> = {};
  const missing: string[] = [];
  const byId = new Map(context.parts.products.map((product) => [product.id, product]));
  for (const productId of ids) {
    const card = context.byProduct.get(productId);
    const product = byId.get(productId);
    if (!card || !product) {
      missing.push(productId);
      continue;
    }
    briefs[productId] = {
      productId,
      name: card.name,
      imageUrl: card.imageUrl,
      categoryName: card.categoryName,
      group: card.pickGroup,
      status: card.status,
      generalPrice: card.basis.generalPrice,
      studentPrice: studentPrice(card.basis),
      optionCount: card.options.length
    };
  }
  for (let start = 0; start < missing.length; start += 200) {
    const part = missing.slice(start, start + 200);
    const rows = await getDb().select({
      id: productsTable.id,
      name: productsTable.name,
      imageUrl: productsTable.imageUrl,
      generalPrice: productsTable.generalPrice,
      aPrice: productsTable.aPrice,
      categoryName: categoriesTable.name
    }).from(productsTable).leftJoin(categoriesTable, eq(categoriesTable.id, productsTable.categoryId)).where(inArray(productsTable.id, part));
    for (const row of rows) {
      briefs[row.id] = {
        productId: row.id,
        name: row.name,
        imageUrl: row.imageUrl ?? null,
        categoryName: row.categoryName ?? "",
        group: pickGroupOfCategory(row.categoryName),
        status: "hidden",
        generalPrice: row.generalPrice ?? 0,
        studentPrice: studentPrice({ aPrice: row.aPrice ?? 0, generalPrice: row.generalPrice ?? 0 }),
        optionCount: 1
      };
    }
  }
  for (const productId of missing) {
    if (!briefs[productId]) {
      briefs[productId] = { productId, name: "지운 상품", imageUrl: null, categoryName: "", group: null, status: "hidden", generalPrice: 0, studentPrice: 0, optionCount: 1 };
    }
  }
  return briefs;
}

export async function getPicksAdmin(now = Date.now()): Promise<PickAdminView> {
  const [row, context] = await Promise.all([readRow(), loadContext(now)]);
  const candidates = {} as Record<PickGroupKey, PickCandidate[]>;
  const auto = {} as Record<PickGroupKey, string[]>;
  for (const groupKey of PICK_GROUP_KEYS) {
    const autoCards = autoPicks(context, groupKey);
    // 자동 추천이 후보 40개 밖이어도(앞 순위에 사진 없는 상품이 많을 때) 관리자 화면이 이름·사진을 알게 후보 끝에 붙임
    const shown = rankedPool(context, groupKey).slice(0, CANDIDATE_LIMIT);
    for (const card of autoCards) if (!shown.includes(card)) shown.push(card);
    candidates[groupKey] = shown.map((card) => candidateOf(card, context.month)).filter((item): item is PickCandidate => item !== null);
    auto[groupKey] = autoCards.map((card) => card.rep.id);
  }
  return {
    issues: row.issues,
    products: await briefsFor(context, row.issues),
    candidates,
    auto,
    today: pickIssueIdOf(new Date(now)),
    generatedAt: new Date(now).toISOString(),
    sales: { twoWeekFrom: context.stats.twoWeekFrom, weekFrom: context.stats.weekFrom, to: context.stats.today }
  };
}

function searchKey(value: string) {
  return value.toLowerCase().replace(/\s+/g, "");
}

/** 이름(옵션 이름 포함)·카테고리로 찾기 — 판매중이 아닌 상품도 보여 주고(상태 표시) 해외직구는 뺌 */
export async function searchPickCandidates(query: string, now = Date.now()): Promise<PickCandidate[]> {
  const key = searchKey(query.slice(0, 60));
  if (!key) return [];
  const context = await loadContext(now);
  const found = context.cards.filter((card) => card.pickGroup && (
    searchKey(card.name).includes(key) || searchKey(card.categoryName).includes(key) || card.options.some((option) => searchKey(option.name).includes(key))
  ));
  found.sort((a, b) => Number(b.onSale.length > 0) - Number(a.onSale.length > 0) || byScore(a, b));
  return found.slice(0, SEARCH_LIMIT).map((card) => candidateOf(card, context.month)).filter((item): item is PickCandidate => item !== null);
}

// keepId: 고치는 회차의 지금 번호(월요일 회차 전에 만든 월요일이 아닌 회차도 날짜를 그대로 두면 저장됨)
function checkInput(input: unknown, now: number, keepId: string | null = null) {
  const checked = normalizePickIssueInput(input, pickIssueIdOf(new Date(now)), { keepId });
  if (!checked.ok) invalid(checked.message);
  return checked.value;
}

export async function createPickIssue(input: unknown, by: string | null, now = Date.now()) {
  const value = checkInput(input, now);
  const at = new Date(now).toISOString();
  return writeIssues((issues) => {
    if (issues.some((issue) => issue.id === value.id)) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "같은 월요일에 시작하는 회차가 이미 있어요. 그 회차를 고치거나 다른 월요일을 골라 주세요.", 409);
    }
    const issue: PickIssue = { ...value, createdAt: at, updatedAt: at, publishedAt: value.published ? at : null, updatedBy: by };
    return { issues: [issue, ...issues], result: issue };
  });
}

export async function updatePickIssue(id: string, input: unknown, by: string | null, now = Date.now()) {
  if (!isPickIssueId(id)) notFound();
  const raw = input && typeof input === "object" ? { id, ...(input as Record<string, unknown>) } : input;
  const value = checkInput(raw, now, id);
  const at = new Date(now).toISOString();
  return writeIssues((issues) => {
    const current = issues.find((issue) => issue.id === id);
    if (!current) notFound();
    if (value.id !== id && issues.some((issue) => issue.id === value.id)) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "같은 월요일에 시작하는 회차가 이미 있어요. 다른 월요일을 골라 주세요.", 409);
    }
    const next: PickIssue = {
      ...current,
      ...value,
      updatedAt: at,
      updatedBy: by,
      publishedAt: value.published ? current.publishedAt ?? at : null
    };
    return { issues: issues.map((issue) => (issue.id === id ? next : issue)), result: next };
  });
}

export async function setPickIssuePublished(id: string, published: boolean, by: string | null, now = Date.now()) {
  if (!isPickIssueId(id)) notFound();
  const at = new Date(now).toISOString();
  return writeIssues((issues) => {
    const current = issues.find((issue) => issue.id === id);
    if (!current) notFound();
    const next: PickIssue = { ...current, published, publishedAt: published ? current.publishedAt ?? at : null, updatedAt: at, updatedBy: by };
    return { issues: issues.map((issue) => (issue.id === id ? next : issue)), result: next };
  });
}

export async function deletePickIssue(id: string) {
  if (!isPickIssueId(id)) notFound();
  return writeIssues((issues) => {
    if (!issues.some((issue) => issue.id === id)) notFound();
    return { issues: issues.filter((issue) => issue.id !== id), result: { id } };
  });
}
