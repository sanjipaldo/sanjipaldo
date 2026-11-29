/**
 * DB센터 판매 숫자 계산 기준(SalesBasis) — 판매 현황·운영 홈·매출처와 공급사 정산이 같이 씁니다.
 *
 * 2026-11-29 관리자 신고 "동기화를 했는데 가격·매출·주문수가 발주오라 월별 통계와 싹 다 틀리다 — 발주오라 = DB센터가 무조건 같아야
 * 공급사 정산에 빵구가 없다": 주문 동기화 때 책갈피가 읽어 온 발주오라 통계(statistics/summary-by-period 오늘·어제·이번달·저번달 = 월별 통계와
 * 같은 칸)와 판매 줄로 계산한 숫자가 가장 많이 같은 기준을 고릅니다(@repo/shared/baljuora-dashboard calibrateSalesBasis).
 * 예전(v1) 기준은 기간별 매출을 취소 전 매출(salesAmount)로 잘못 읽어 고른 것이라, 지금 판(SALES_BASIS_VERSION)이 아니면 저장된 발주오라 숫자·
 * 판매 줄로 다시 고릅니다(운영에서는 저장, 미리보기는 운영 DB를 같이 써서 이 서버 메모리에만).
 *
 * 2026-11-29 3차(v3): 금액 기준 'exact'(책갈피 1.13.0이 보낸 발주오라 취소·반품 요청 금액 그대로)를 더하고, 최근 7일 주문 현황을 셀 상태 규칙
 * (recentRule — 전량 취소된 줄을 주문 상태로 셀지)도 같은 때 발주오라 숫자와 맞춰 고릅니다.
 */
import { and, eq, gte, lte } from "drizzle-orm";
import {
  DEFAULT_SALES_BASIS,
  calibrateSalesBasis,
  cleanSalesBasis,
  dashboardRanges,
  exactCsCoverage,
  parseBaljuoraDashboard,
  periodCheck,
  settlementShippingModeOf,
  type BaljuoraDashboardRaw,
  type BaljuoraDashboardView,
  type BasisScore,
  type DashboardSalesLine,
  type SalesBasis,
  type SettlementShippingMode
} from "@repo/shared/baljuora-dashboard";
import { RECENT_STATUS_RULES, cleanRecentRule, type RecentStatusRule } from "@repo/shared/baljuora-sales";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { getDb } from "../_core/db";
import { baljuoraSalesLines, baljuoraSyncStore } from "../db/schema";
import { countRecentOrders, loadRecentLines, recentMatchScore, recentWindow } from "./recent-orders";
import { salesCsColumnsReady } from "./sales-line-columns";

export const STORE_DASHBOARD = "baljuora_dashboard";
export const STORE_SALES_BASIS = "sales_basis";
// v2(2026-11-29): 발주오라 통계 칸(실매출·주문건수·실매입)으로 맞춰 고른 기준 · v3(2026-11-29 3차): exact 기준 + 최근 7일 셀 상태 규칙
export const SALES_BASIS_VERSION = 3;
export const DEFAULT_RECENT_RULE: RecentStatusRule = "cs";

export type StoredBasis = {
  v?: number;
  basis: SalesBasis;
  at: string;
  jobId: string | null;
  score: number;
  total: number;
  sellers: number;
  periods: number;
  products: number;
  lazy?: boolean;
  // 최근 7일 주문 현황 셀 상태 규칙과 발주오라 숫자와 같은 칸 수
  recentRule?: RecentStatusRule;
  recentScore?: number;
  recentTotal?: number;
};

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function readStore<T>(key: string, fallback: T): Promise<T> {
  const rows = await getDb().select().from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1);
  return parseJson(rows[0]?.value, fallback);
}

async function writeStore(key: string, value: unknown) {
  const text = JSON.stringify(value);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

/** 마지막 주문 동기화 때 책갈피가 보낸 발주오라 대시보드 응답(없으면 null) */
export async function readDashboardRaw() {
  const value = await readStore<BaljuoraDashboardRaw | null>(STORE_DASHBOARD, null);
  return value && Array.isArray(value.responses) ? value : null;
}

/** 발주오라 숫자를 읽은 날(한국 날짜) — '오늘·이번달'은 이 날 기준 */
export function dashboardDay(raw: Pick<BaljuoraDashboardRaw, "at">) {
  const time = Date.parse(raw.at);
  return seoulDateKey(Number.isFinite(time) ? new Date(time) : new Date());
}

export function dashboardLineRange(day: string) {
  const ranges = dashboardRanges(day);
  return { from: ranges.find((item) => item.key === "lastMonth")!.from, to: day };
}

/** 기간 안 판매 줄(발주오라 숫자 맞춰 보기용 칸만 — 039 칸이 있으면 발주오라 취소·반품 요청 금액·주문 상태도) */
export async function loadDashboardLines(from: string, to: string): Promise<DashboardSalesLine[]> {
  const L = baljuoraSalesLines;
  const fields = {
    id: L.id,
    orderId: L.orderId,
    saleDate: L.saleDate,
    status: L.status,
    sellerName: L.sellerName,
    productName: L.productName,
    quantity: L.quantity,
    netQuantity: L.netQuantity,
    unitPrice: L.unitPrice,
    amount: L.amount,
    costAmount: L.costAmount,
    unitCost: L.unitCost,
    salesShippingFee: L.salesShippingFee,
    purchaseShippingFee: L.purchaseShippingFee
  };
  const where = and(gte(L.saleDate, from), lte(L.saleDate, to));
  const db = getDb();
  type Row = Awaited<ReturnType<typeof selectBase>>[number] & { orderStatus?: string | null; csSalesAmount?: number | null; csSalesShipping?: number | null; csPurchaseAmount?: number | null; csPurchaseShipping?: number | null };
  function selectBase() { return db.select(fields).from(L).where(where); }
  const rows: Row[] = await salesCsColumnsReady()
    ? await db.select({ ...fields, orderStatus: L.orderStatus, csSalesAmount: L.csSalesAmount, csSalesShipping: L.csSalesShipping, csPurchaseAmount: L.csPurchaseAmount, csPurchaseShipping: L.csPurchaseShipping }).from(L).where(where)
    : await selectBase();
  const numberOrNull = (value: unknown) => value === null || value === undefined ? null : Number(value);
  return rows.map((row) => ({
    id: row.id,
    orderId: row.orderId,
    saleDate: row.saleDate,
    status: row.status,
    sellerName: row.sellerName,
    productName: row.productName,
    quantity: Number(row.quantity ?? 0),
    netQuantity: Number(row.netQuantity ?? 0),
    unitPrice: Number(row.unitPrice ?? 0),
    amount: Number(row.amount ?? 0),
    costAmount: numberOrNull(row.costAmount),
    unitCost: numberOrNull(row.unitCost),
    salesShippingFee: Number(row.salesShippingFee ?? 0),
    purchaseShippingFee: Number(row.purchaseShippingFee ?? 0),
    orderStatus: row.orderStatus ?? null,
    csSales: numberOrNull(row.csSalesAmount),
    csSalesShipping: numberOrNull(row.csSalesShipping),
    csPurchase: numberOrNull(row.csPurchaseAmount),
    csPurchaseShipping: numberOrNull(row.csPurchaseShipping)
  }));
}

/** 최근 7일 주문 현황 셀 상태 규칙 고르기(발주오라 숫자와 가장 많이 같은 것, 같은 점수면 앞의 것 — 맞춰 볼 숫자가 없으면 null) */
async function chooseRecentRule(view: BaljuoraDashboardView, day: string) {
  const official = view.recentOrders?.items ?? [];
  if (official.length === 0) return null;
  const window = recentWindow(7, day);
  const lines = await loadRecentLines(window.from, window.to);
  let best: { rule: RecentStatusRule; score: number; total: number } | null = null;
  const candidates: Array<{ rule: RecentStatusRule; score: number; counts: Record<string, number> }> = [];
  for (const rule of RECENT_STATUS_RULES) {
    const ours = countRecentOrders(lines, rule, window.from, window.to);
    const { score, total } = recentMatchScore(official, ours);
    candidates.push({ rule, score, counts: Object.fromEntries([["total", ours.total], ...ours.byStatus.map((item) => [item.status, item.lines])]) });
    if (total > 0 && (!best || score > best.score)) best = { rule, score, total };
  }
  return { best, candidates, official: Object.fromEntries(official.map((item) => [item.key, item.count])) };
}

type RecentChoice = { rule: RecentStatusRule; score: number; total: number } | null;

/** 저장된 발주오라 숫자와 판매 줄로 기준 고르기 + 서버 기록(기간마다 발주오라 ↔ DB센터 칸별 숫자 · 최근 7일 규칙별 숫자) */
async function chooseBasis(raw: BaljuoraDashboardRaw, reason: string): Promise<{ best: BasisScore | null; recent: RecentChoice; day: string }> {
  const day = dashboardDay(raw);
  const view = parseBaljuoraDashboard(raw, day);
  const range = dashboardLineRange(day);
  const lines = await loadDashboardLines(range.from, range.to);
  const best = calibrateSalesBasis(lines, view, day);
  const recent = await chooseRecentRule(view, day);
  const thisMonth = dashboardRanges(day).find((item) => item.key === "thisMonth")!;
  console.log("[baljuora-sales] dashboard parsed", JSON.stringify({
    reason,
    jobId: raw.jobId,
    day,
    lines: lines.length,
    // 발주오라 취소·반품 요청 금액을 읽은 줄(책갈피 1.13.0 이후 동기화) — 이번달
    exactCs: best ? exactCsCoverage(lines, best.basis, thisMonth.from, thisMonth.to) : null,
    recent: view.recentOrders?.items.length ?? 0,
    periods: view.periods?.length ?? 0,
    sellers: view.topSellers?.rows.length ?? 0,
    products: view.topProducts?.rows.length ?? 0,
    errors: view.errors.length,
    basis: best ? { ...best.basis, score: best.score, total: best.total, sellers: best.sellers, periods: best.periods, products: best.products } : null,
    recentRule: recent ? { chosen: recent.best, official: recent.official, candidates: recent.candidates } : null,
    check: best ? periodCheck(lines, view, best.basis, day) : null
  }).slice(0, 8000));
  return { best, recent: recent?.best ?? null, day };
}

function storedFrom(best: BasisScore, recent: RecentChoice, jobId: string | null, lazy: boolean): StoredBasis {
  return {
    v: SALES_BASIS_VERSION,
    basis: best.basis,
    at: new Date().toISOString(),
    jobId,
    score: best.score,
    total: best.total,
    sellers: best.sellers,
    periods: best.periods,
    products: best.products,
    ...(recent ? { recentRule: recent.rule, recentScore: recent.score, recentTotal: recent.total } : {}),
    ...(lazy ? { lazy: true } : {})
  };
}

/** 주문 동기화가 끝난 뒤(같은 작업의 발주오라 숫자로) 기준을 골라 저장 */
export async function calibrateFromDashboard(jobId: string): Promise<BasisScore | null> {
  const raw = await readDashboardRaw();
  if (!raw || raw.jobId !== jobId) return null;
  const { best, recent } = await chooseBasis(raw, "sync");
  // 하나도 맞지 않으면(발주오라 응답을 잘못 읽었거나 판매 줄이 빠짐) 기준을 바꾸지 않습니다.
  if (!best || best.score === 0) return best;
  await writeStore(STORE_SALES_BASIS, storedFrom(best, recent, jobId, false));
  lazyCache = null;
  return best;
}

let lazyCache: { key: string; stored: StoredBasis | null } | null = null;

/** 예전 규칙으로 고른 기준이면 저장된 발주오라 숫자로 다시(같은 응답이면 메모리에 기억) */
async function lazyBasis(raw: BaljuoraDashboardRaw): Promise<StoredBasis | null> {
  const key = `${raw.jobId ?? ""}|${raw.at}`;
  if (lazyCache && lazyCache.key === key) return lazyCache.stored;
  const { best, recent } = await chooseBasis(raw, "recalculate");
  const stored = best && best.score > 0 ? storedFrom(best, recent, raw.jobId, true) : null;
  lazyCache = { key, stored };
  // 운영에서만 저장(미리보기는 운영 DB를 같이 써서 저장하지 않음)
  if (stored && process.env.VERCEL_ENV === "production") {
    try {
      await writeStore(STORE_SALES_BASIS, { ...stored, lazy: false });
    } catch (error) {
      console.error("[baljuora-sales] basis save failed", error instanceof Error ? error.message : String(error));
    }
  }
  return stored;
}

/** DB센터 판매 숫자 계산 기준(발주오라 숫자와 맞춰 고른 것, 없으면 기본 = 발주오라 월별 통계 방식) */
export async function getSalesBasis(): Promise<{ basis: SalesBasis; stored: StoredBasis | null }> {
  try {
    const stored = await readStore<StoredBasis | null>(STORE_SALES_BASIS, null);
    const basis = stored ? cleanSalesBasis(stored.basis) : null;
    if (basis && stored && stored.v === SALES_BASIS_VERSION) return { basis, stored };
    const raw = await readDashboardRaw();
    if (raw) {
      const fresh = await lazyBasis(raw);
      if (fresh) return { basis: fresh.basis, stored: fresh };
    }
    return { basis: DEFAULT_SALES_BASIS, stored: null };
  } catch {
    return { basis: DEFAULT_SALES_BASIS, stored: null };
  }
}

/** 최근 7일 주문 현황 셀 상태 규칙(주문 동기화 때 발주오라 숫자로 고른 것, 없으면 cs) */
export async function getRecentRule(): Promise<RecentStatusRule> {
  const { stored } = await getSalesBasis();
  return cleanRecentRule(stored?.recentRule) ?? DEFAULT_RECENT_RULE;
}

/**
 * 공급사 정산·거래명세서 배송비 규칙: exact = 발주오라 매입 취소·반품 요청의 배송비(환불 − 회수비)를 뺌(그 금액을 읽은 줄만, 039 칸이 있을 때) ·
 * refund = 전량 취소·반품된 줄 배송비 0원 · plain = 그대로.
 */
export async function settlementShippingMode(): Promise<SettlementShippingMode> {
  const { basis } = await getSalesBasis();
  const mode = settlementShippingModeOf(basis);
  if (mode === "exact" && !(await salesCsColumnsReady())) return "plain";
  return mode;
}

/** 테스트용 */
export function resetSalesBasisCacheForTest() {
  lazyCache = null;
}
