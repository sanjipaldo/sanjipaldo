/**
 * DB센터 판매 숫자 계산 기준(SalesBasis) — 판매 현황·운영 홈·매출처와 공급사 정산이 같이 씁니다.
 *
 * 2026-11-29 관리자 신고 "동기화를 했는데 가격·매출·주문수가 발주오라 월별 통계와 싹 다 틀리다 — 발주오라 = DB센터가 무조건 같아야
 * 공급사 정산에 빵구가 없다": 주문 동기화 때 책갈피가 읽어 온 발주오라 통계(statistics/summary-by-period 오늘·어제·이번달·저번달 = 월별 통계와
 * 같은 칸)와 판매 줄로 계산한 숫자가 가장 많이 같은 기준을 고릅니다(@repo/shared/baljuora-dashboard calibrateSalesBasis).
 * 예전(v1) 기준은 기간별 매출을 취소 전 매출(salesAmount)로 잘못 읽어 고른 것이라, v2가 아니면 저장된 발주오라 숫자·판매 줄로 다시 고릅니다
 * (운영에서는 저장, 미리보기는 운영 DB를 같이 써서 이 서버 메모리에만).
 */
import { and, eq, gte, lte } from "drizzle-orm";
import {
  DEFAULT_SALES_BASIS,
  calibrateSalesBasis,
  cleanSalesBasis,
  dashboardRanges,
  parseBaljuoraDashboard,
  periodCheck,
  refundsShippingOnFullCs,
  type BaljuoraDashboardRaw,
  type BasisScore,
  type DashboardSalesLine,
  type SalesBasis
} from "@repo/shared/baljuora-dashboard";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { getDb } from "../_core/db";
import { baljuoraSalesLines, baljuoraSyncStore } from "../db/schema";

export const STORE_DASHBOARD = "baljuora_dashboard";
export const STORE_SALES_BASIS = "sales_basis";
// 2026-11-29: 발주오라 통계 칸(실매출·주문건수·실매입)으로 맞춰 고른 기준
export const SALES_BASIS_VERSION = 2;

export type StoredBasis = { v?: number; basis: SalesBasis; at: string; jobId: string | null; score: number; total: number; sellers: number; periods: number; products: number; lazy?: boolean };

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

/** 기간 안 판매 줄(발주오라 숫자 맞춰 보기용 칸만) */
export async function loadDashboardLines(from: string, to: string): Promise<DashboardSalesLine[]> {
  const L = baljuoraSalesLines;
  const rows = await getDb().select({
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
  }).from(L).where(and(gte(L.saleDate, from), lte(L.saleDate, to)));
  return rows.map((row) => ({ ...row, quantity: Number(row.quantity ?? 0), netQuantity: Number(row.netQuantity ?? 0), unitPrice: Number(row.unitPrice ?? 0), amount: Number(row.amount ?? 0), costAmount: row.costAmount === null ? null : Number(row.costAmount), unitCost: row.unitCost === null ? null : Number(row.unitCost), salesShippingFee: Number(row.salesShippingFee ?? 0), purchaseShippingFee: Number(row.purchaseShippingFee ?? 0) }));
}

/** 저장된 발주오라 숫자와 판매 줄로 기준 고르기 + 서버 기록(기간마다 발주오라 ↔ DB센터 칸별 숫자) */
async function chooseBasis(raw: BaljuoraDashboardRaw, reason: string): Promise<{ best: BasisScore | null; day: string }> {
  const day = dashboardDay(raw);
  const view = parseBaljuoraDashboard(raw, day);
  const range = dashboardLineRange(day);
  const lines = await loadDashboardLines(range.from, range.to);
  const best = calibrateSalesBasis(lines, view, day);
  console.log("[baljuora-sales] dashboard parsed", JSON.stringify({
    reason,
    jobId: raw.jobId,
    day,
    lines: lines.length,
    recent: view.recentOrders?.items.length ?? 0,
    periods: view.periods?.length ?? 0,
    sellers: view.topSellers?.rows.length ?? 0,
    products: view.topProducts?.rows.length ?? 0,
    errors: view.errors.length,
    basis: best ? { ...best.basis, score: best.score, total: best.total, sellers: best.sellers, periods: best.periods, products: best.products } : null,
    check: best ? periodCheck(lines, view, best.basis, day) : null
  }).slice(0, 6000));
  return { best, day };
}

function storedFrom(best: BasisScore, jobId: string | null, lazy: boolean): StoredBasis {
  return { v: SALES_BASIS_VERSION, basis: best.basis, at: new Date().toISOString(), jobId, score: best.score, total: best.total, sellers: best.sellers, periods: best.periods, products: best.products, ...(lazy ? { lazy: true } : {}) };
}

/** 주문 동기화가 끝난 뒤(같은 작업의 발주오라 숫자로) 기준을 골라 저장 */
export async function calibrateFromDashboard(jobId: string): Promise<BasisScore | null> {
  const raw = await readDashboardRaw();
  if (!raw || raw.jobId !== jobId) return null;
  const { best } = await chooseBasis(raw, "sync");
  // 하나도 맞지 않으면(발주오라 응답을 잘못 읽었거나 판매 줄이 빠짐) 기준을 바꾸지 않습니다.
  if (!best || best.score === 0) return best;
  await writeStore(STORE_SALES_BASIS, storedFrom(best, jobId, false));
  lazyCache = null;
  return best;
}

let lazyCache: { key: string; stored: StoredBasis | null } | null = null;

/** 예전 규칙으로 고른 기준이면 저장된 발주오라 숫자로 다시(같은 응답이면 메모리에 기억) */
async function lazyBasis(raw: BaljuoraDashboardRaw): Promise<StoredBasis | null> {
  const key = `${raw.jobId ?? ""}|${raw.at}`;
  if (lazyCache && lazyCache.key === key) return lazyCache.stored;
  const { best } = await chooseBasis(raw, "recalculate");
  const stored = best && best.score > 0 ? storedFrom(best, raw.jobId, true) : null;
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

/** 공급사 정산·거래명세서: 전량 취소·반품된 줄의 배송비를 빼는지(발주오라가 취소·반품에 배송비 환불을 넣을 때) */
export async function shippingRefundOnFullCs() {
  const { basis } = await getSalesBasis();
  return refundsShippingOnFullCs(basis);
}

/** 테스트용 */
export function resetSalesBasisCacheForTest() {
  lazyCache = null;
}
