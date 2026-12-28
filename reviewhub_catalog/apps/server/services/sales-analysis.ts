// 매출 분석(2026-12-07 관리자 요청 "통계 메뉴에 하나 더 — 월별·일별·지정 기간별로, 막대·선 그래프로 작년 대비·전월 대비 쇼핑몰이 성장하는지
// 떨어지는지 · 상품을 더 넣을지, 공급사를 더 넣을지, 더 싸게 할지 방향을 잡는 데이터" + 운영 홈에 넣을 '일별 매출 현황'):
// 주문 동기화로 받은 판매 줄(baljuora_sales_lines)을 일·주·월로 묶어 결제·환불·순매출·건수를 내고, 묶음마다 바로 앞 기간·작년 같은 기간과 견줍니다.
// 금액 규칙은 판매 현황과 같습니다(basisSql + 취소·반품 규칙 고칠 값): 결제 = 순매출 + 환불(= 매출 + 배송비), 환불 = 취소·반품, 순매출 = 발주오라 실매출.
// 방향 잡기 지표: 주문한 매출처·판매 상품·판매가 있는 공급사 수, 처음 주문한 매출처·처음 팔린 상품, 상위 공급사, 평균 판매 단가, 공개 상품 중 팔린 비율.
// 읽기만 합니다.
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { describeSalesBasis } from "@repo/shared/baljuora-dashboard";
import {
  DEFAULT_ANALYSIS_PRESET,
  EMPTY_METRICS,
  analysisPresetRange,
  bucketCompareSpans,
  bucketKeyOf,
  clampAnalysisRange,
  isAnalysisUnit,
  listBuckets,
  monthlySalesThrough,
  monthlySalesTotalSpans,
  monthlySalesYears,
  pickMonthlySalesYear,
  planMonthlySales,
  rangeCompareSpans,
  sumDaily,
  type AnalysisBucket,
  type AnalysisMetrics,
  type AnalysisSnapshot,
  type AnalysisUnit,
  type MonthlySalesCoverage,
  type MonthlySalesRow,
  type MonthlySalesView
} from "@repo/shared/sales-analysis";
import { isDateKey, seoulDateKey } from "@repo/shared/supplier-portal";
import { getDb } from "../_core/db";
import { baljuoraSalesLines, products } from "../db/schema";
import { basisSql, getSalesSyncState, guarded, salesCsDeltas, type BasisSql, type CsDeltaRow } from "./baljuora-sales";
import { csRuleOf, getSalesBasis } from "./sales-basis";
import { salesCsColumnsReady } from "./sales-line-columns";

type Span = { start: string; end: string };
/** 견줄 기간의 자료: full = 다 있음 · partial = 첫 판매 줄이 그 기간 중간 · none = 그 기간은 자료 전(모름) */
export type AnalysisCoverage = "full" | "partial" | "none";

export type AnalysisIndicators = {
  buyers: number;
  products: number;
  suppliers: number;
  newBuyers: number;
  newProducts: number;
  gross: number;
  orderedQuantity: number;
  topSuppliers: Array<{ name: string; net: number }>;
};

export type SalesAnalysisRow = AnalysisBucket & {
  metrics: AnalysisMetrics;
  previous: AnalysisMetrics | null;
  lastYear: AnalysisMetrics | null;
  previousSpan: Span;
  lastYearSpan: Span;
  previousCoverage: AnalysisCoverage;
  lastYearCoverage: AnalysisCoverage;
  indicators: AnalysisIndicators;
};

const L = baljuoraSalesLines;
const UNASSIGNED = "(공급사 미지정)";
// 판매 현황 공급사 순위·취소·반품 고칠 값(supplierGroupKey)과 같은 열쇠
const supplierKeySql = sql<string>`coalesce(nullif(trim(${L.supplierName}), ''), ${UNASSIGNED})`;
const buyerKeySql = sql<string>`coalesce(${L.sellerId}, ${L.sellerName}, '')`;
// 취소·반품 고칠 값(delta.productKey)과 같은 열쇠
const productKeySql = sql<string>`coalesce(${L.productId}, ${L.baljuoraProductId}, ${L.productName})`;

function bucketSql(unit: AnalysisUnit) {
  if (unit === "day") return sql<string>`${L.saleDate}`;
  // SQLite: 'weekday 0' = 그날 또는 다음 일요일 → 6일 빼면 그 주 월요일(shared weekStartOf와 같음)
  if (unit === "week") return sql<string>`date(${L.saleDate}, 'weekday 0', '-6 days')`;
  return sql<string>`substr(${L.saleDate}, 1, 7)`;
}

function coverageOf(span: Span, first: string | null): AnalysisCoverage {
  if (first === null || span.end < first) return "none";
  return span.start < first ? "partial" : "full";
}

const num = (value: unknown) => Number(value ?? 0);

/** 날짜별 결제·환불·순매출·건수(취소·반품 규칙 고칠 값까지) */
async function dailyMetrics(b: BasisSql, deltas: CsDeltaRow[], start: string, end: string) {
  const rows = await getDb().select({
    date: L.saleDate,
    net: b.amount,
    refund: b.csAmount,
    payCount: b.orders,
    refundCount: b.csLines,
    purchase: b.purchase,
    quantity: b.quantity
  }).from(L).where(and(gte(L.saleDate, start), lte(L.saleDate, end), b.status)).groupBy(L.saleDate);
  const daily = new Map<string, AnalysisMetrics>();
  for (const row of rows) {
    const net = num(row.net);
    const refund = num(row.refund);
    daily.set(row.date, { pay: net + refund, payCount: num(row.payCount), refund, refundCount: num(row.refundCount), net, purchase: num(row.purchase), quantity: num(row.quantity) });
  }
  // 취소·반품 규칙이 기본과 다르면(판매 현황과 같게) 순매출 += 값, 환불 −= 값 — 결제는 그대로
  for (const delta of deltas) {
    if (delta.date < start || delta.date > end) continue;
    const day = daily.get(delta.date) ?? { ...EMPTY_METRICS };
    daily.set(delta.date, { ...day, net: day.net + delta.sales, refund: day.refund - delta.sales, purchase: day.purchase + delta.purchase });
  }
  return daily;
}

function topSuppliersOf(nets: Map<string, number>) {
  return [...nets.entries()]
    .filter(([name, net]) => name !== UNASSIGNED && net > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, net]) => ({ name, net }));
}

const EMPTY_INDICATORS: AnalysisIndicators = { buyers: 0, products: 0, suppliers: 0, newBuyers: 0, newProducts: 0, gross: 0, orderedQuantity: 0, topSuppliers: [] };

export async function getSalesAnalysis(input: { unit?: string | null; from?: string | null; to?: string | null; lite?: boolean }) {
  return guarded(async () => {
    const db = getDb();
    const today = seoulDateKey();
    const unit: AnalysisUnit = isAnalysisUnit(input.unit) ? input.unit : "day";
    const preset = analysisPresetRange(DEFAULT_ANALYSIS_PRESET[unit], today);
    const [{ basis, stored }, withCs, sync, coverageRows] = await Promise.all([
      getSalesBasis(),
      salesCsColumnsReady(),
      getSalesSyncState(),
      db.select({ first: sql<string | null>`min(${L.saleDate})`, last: sql<string | null>`max(${L.saleDate})` }).from(L)
    ]);
    const first = coverageRows[0]?.first ?? null;
    const last = coverageRows[0]?.last ?? null;
    // 마지막 주문 동기화가 읽은 날까지만 자료가 있습니다(그 뒤 날짜는 0이 아니라 '아직 안 불러옴').
    const syncedThrough = sync?.end && isDateKey(sync.end) ? sync.end : last;
    const requested = clampAnalysisRange(unit, isDateKey(input.from) ? input.from : preset.from, isDateKey(input.to) ? input.to : preset.to, today);
    const requestedTo = requested.to;
    // 분석(비교)은 동기화한 날까지로 자릅니다 — 안 불러온 날을 0으로 세면 '줄었다'로 보이므로. 운영 홈 칸(lite)은 오늘 줄도 그대로 보여 줍니다.
    const to = !input.lite && syncedThrough && syncedThrough < requested.to && syncedThrough >= requested.from ? syncedThrough : requested.to;
    const from = requested.from;
    const buckets = listBuckets(from, to, unit);
    const b = basisSql(basis, withCs);
    const csRule = csRuleOf(stored);
    const base = {
      unit,
      from,
      to,
      requestedTo,
      today,
      trimmed: requested.trimmed,
      hasData: first !== null,
      coverage: { first, last, syncedThrough },
      sync,
      basisText: describeSalesBasis(basis)
    };

    if (input.lite) {
      const deltas = await salesCsDeltas(basis, csRule, withCs, from, to);
      const daily = await dailyMetrics(b, deltas, from, to);
      return { ...base, lite: true as const, rows: buckets.map((bucket) => ({ ...bucket, metrics: sumDaily(daily, bucket.start, bucket.end) })) };
    }

    const rowSpans = buckets.map((bucket) => bucketCompareSpans(bucket, unit));
    const rangeSpans = rangeCompareSpans(from, to, unit, buckets.length);
    let earliest = from;
    for (const span of [rangeSpans.previous, rangeSpans.lastYear, ...rowSpans.flatMap((spans) => [spans.previous, spans.lastYear])]) {
      if (span.start < earliest) earliest = span.start;
    }
    const deltas = await salesCsDeltas(basis, csRule, withCs, earliest, to);
    const daily = await dailyMetrics(b, deltas, earliest, to);
    const metricsOf = (span: Span) => (coverageOf(span, first) === "none" ? null : sumDaily(daily, span.start, span.end));

    const bucketExpr = bucketSql(unit);
    const inRange = and(gte(L.saleDate, from), lte(L.saleDate, to), b.status);
    const previousSpan = rangeSpans.previous;
    const previousCovered = coverageOf(previousSpan, first) !== "none";
    const inPrevious = and(gte(L.saleDate, previousSpan.start), lte(L.saleDate, previousSpan.end), b.status);
    const aggregate = { buyers: b.buyers, products: b.products, suppliers: b.suppliers, gross: b.gross, orderedQuantity: b.orderedQuantity };
    const [bucketRows, bucketSupplierRows, firstBuyerRows, firstProductRows, productNetRows, currentRows, previousRows, previousSupplierRows, visibleRows, soldRows] = await Promise.all([
      db.select({ key: bucketExpr, ...aggregate }).from(L).where(inRange).groupBy(bucketExpr),
      db.select({ key: bucketExpr, name: supplierKeySql, net: b.amount }).from(L).where(inRange).groupBy(bucketExpr, supplierKeySql),
      // 처음 주문한 날·처음 팔린 날은 모든 자료에서(자료가 있는 첫 기간은 모두 '처음'으로 보일 수 있음 — 화면에 안내)
      db.select({ key: buyerKeySql, first: sql<string>`min(${L.saleDate})` }).from(L).where(and(b.status, b.counted)).groupBy(buyerKeySql),
      db.select({ key: productKeySql, first: sql<string>`min(${L.saleDate})` }).from(L).where(and(b.status, b.counted)).groupBy(productKeySql),
      db.select({ key: productKeySql, net: b.amount }).from(L).where(inRange).groupBy(productKeySql),
      db.select(aggregate).from(L).where(inRange),
      previousCovered ? db.select(aggregate).from(L).where(inPrevious) : Promise.resolve([]),
      previousCovered ? db.select({ name: supplierKeySql, net: b.amount }).from(L).where(inPrevious).groupBy(supplierKeySql) : Promise.resolve([]),
      db.select({ count: sql<number>`count(*)` }).from(products).where(and(isNull(products.deletedAt), eq(products.isVisible, true))),
      db.select({ count: sql<number>`count(distinct ${L.productId})` }).from(L).innerJoin(products, eq(products.id, L.productId))
        .where(and(inRange, b.counted, isNull(products.deletedAt), eq(products.isVisible, true)))
    ]);

    // 묶음마다 공급사 순매출(취소·반품 고칠 값 포함)
    const supplierNets = new Map<string, Map<string, number>>();
    const addSupplier = (key: string, name: string, net: number) => {
      const map = supplierNets.get(key) ?? new Map<string, number>();
      map.set(name, (map.get(name) ?? 0) + net);
      supplierNets.set(key, map);
    };
    for (const row of bucketSupplierRows) addSupplier(String(row.key), String(row.name), num(row.net));
    const productNets = new Map(productNetRows.map((row) => [String(row.key), num(row.net)]));
    const previousNets = new Map(previousSupplierRows.map((row) => [String(row.name), num(row.net)]));
    for (const delta of deltas) {
      if (delta.date >= from && delta.date <= to) {
        addSupplier(bucketKeyOf(delta.date, unit), delta.supplierKey, delta.sales);
        productNets.set(delta.productKey, (productNets.get(delta.productKey) ?? 0) + delta.sales);
      } else if (previousCovered && delta.date >= previousSpan.start && delta.date <= previousSpan.end) {
        previousNets.set(delta.supplierKey, (previousNets.get(delta.supplierKey) ?? 0) + delta.sales);
      }
    }

    // 처음 주문한 매출처·처음 팔린 상품: 묶음마다 · 고른 기간 · 바로 앞 기간
    const newBuyersBy = new Map<string, number>();
    const newProductsBy = new Map<string, number>();
    let newBuyers = 0;
    let newProducts = 0;
    let newProductNet = 0;
    let previousNewBuyers = 0;
    let previousNewProducts = 0;
    for (const row of firstBuyerRows) {
      if (!row.key || !row.first) continue;
      if (row.first >= from && row.first <= to) {
        newBuyers += 1;
        const key = bucketKeyOf(row.first, unit);
        newBuyersBy.set(key, (newBuyersBy.get(key) ?? 0) + 1);
      } else if (row.first >= previousSpan.start && row.first <= previousSpan.end) previousNewBuyers += 1;
    }
    for (const row of firstProductRows) {
      if (!row.key || !row.first) continue;
      if (row.first >= from && row.first <= to) {
        newProducts += 1;
        newProductNet += productNets.get(String(row.key)) ?? 0;
        const key = bucketKeyOf(row.first, unit);
        newProductsBy.set(key, (newProductsBy.get(key) ?? 0) + 1);
      } else if (row.first >= previousSpan.start && row.first <= previousSpan.end) previousNewProducts += 1;
    }

    const indicatorsBy = new Map<string, AnalysisIndicators>();
    for (const row of bucketRows) {
      const key = String(row.key);
      indicatorsBy.set(key, {
        buyers: num(row.buyers),
        products: num(row.products),
        suppliers: num(row.suppliers),
        newBuyers: newBuyersBy.get(key) ?? 0,
        newProducts: newProductsBy.get(key) ?? 0,
        gross: num(row.gross),
        orderedQuantity: num(row.orderedQuantity),
        topSuppliers: topSuppliersOf(supplierNets.get(key) ?? new Map())
      });
    }

    const allCurrentNets = new Map<string, number>();
    for (const map of supplierNets.values()) for (const [name, net] of map) allCurrentNets.set(name, (allCurrentNets.get(name) ?? 0) + net);
    const currentMetrics = sumDaily(daily, from, to);
    const currentAgg = currentRows[0];
    const current: AnalysisSnapshot = {
      metrics: currentMetrics,
      gross: num(currentAgg?.gross),
      orderedQuantity: num(currentAgg?.orderedQuantity),
      buyers: num(currentAgg?.buyers),
      products: num(currentAgg?.products),
      suppliers: num(currentAgg?.suppliers),
      newBuyers,
      newProducts,
      newProductNet,
      topSuppliers: topSuppliersOf(allCurrentNets)
    };
    const previousAgg = previousRows[0];
    const previous: AnalysisSnapshot | null = previousCovered ? {
      metrics: sumDaily(daily, previousSpan.start, previousSpan.end),
      gross: num(previousAgg?.gross),
      orderedQuantity: num(previousAgg?.orderedQuantity),
      buyers: num(previousAgg?.buyers),
      products: num(previousAgg?.products),
      suppliers: num(previousAgg?.suppliers),
      newBuyers: previousNewBuyers,
      newProducts: previousNewProducts,
      newProductNet: 0,
      topSuppliers: topSuppliersOf(previousNets)
    } : null;

    const rows: SalesAnalysisRow[] = buckets.map((bucket, index) => ({
      ...bucket,
      metrics: sumDaily(daily, bucket.start, bucket.end),
      previous: metricsOf(rowSpans[index].previous),
      lastYear: metricsOf(rowSpans[index].lastYear),
      previousSpan: rowSpans[index].previous,
      lastYearSpan: rowSpans[index].lastYear,
      previousCoverage: coverageOf(rowSpans[index].previous, first),
      lastYearCoverage: coverageOf(rowSpans[index].lastYear, first),
      indicators: indicatorsBy.get(bucket.key) ?? EMPTY_INDICATORS
    }));

    return {
      ...base,
      lite: false as const,
      rows,
      totals: {
        current: currentMetrics,
        previous: metricsOf(rangeSpans.previous),
        lastYear: metricsOf(rangeSpans.lastYear),
        previousSpan: rangeSpans.previous,
        lastYearSpan: rangeSpans.lastYear,
        previousCoverage: coverageOf(rangeSpans.previous, first),
        lastYearCoverage: coverageOf(rangeSpans.lastYear, first)
      },
      snapshots: { current, previous },
      catalog: { visible: num(visibleRows[0]?.count), soldVisible: num(soldRows[0]?.count) }
    };
  });
}

// 판매 현황 '월별 매출'(2026-12-28 관리자 요청 "여기에 월별로 매출표가 나왔으면 좋겠어. 월별로 증가 추이를 보기 위함이니까, 년도 / 월별로 그래프(바) 형태로"):
// 고른 해 1월~12월 순매출(판매 현황 판매 금액과 같은 실매출 — basisSql + 취소·반품 규칙 고칠 값)과 전월·작년 같은 달.
// 지금 달은 지금까지 날짜만큼끼리(12월 1~28일 ↔ 11월 1~28일 · 작년 12월 1~28일), 마지막 주문 동기화 뒤 날짜는 0원이 아니라 '아직 안 불러옴'.
// 날짜별 금액은 작년 1월 1일 ~ 센 마지막 날을 한 번만 읽습니다(매출 분석 전체 계산보다 가벼움). 읽기만 합니다.
export async function getSalesMonthly(input: { year?: string | null }): Promise<MonthlySalesView> {
  return guarded(async () => {
    const db = getDb();
    const today = seoulDateKey();
    const [{ basis, stored }, withCs, sync, coverageRows] = await Promise.all([
      getSalesBasis(),
      salesCsColumnsReady(),
      getSalesSyncState(),
      db.select({ first: sql<string | null>`min(${L.saleDate})`, last: sql<string | null>`max(${L.saleDate})` }).from(L)
    ]);
    const first = coverageRows[0]?.first ?? null;
    const last = coverageRows[0]?.last ?? null;
    const syncedThrough = sync?.end && isDateKey(sync.end) ? sync.end : last;
    const through = monthlySalesThrough(today, syncedThrough);
    const years = monthlySalesYears(first, today);
    const year = pickMonthlySalesYear(input.year ?? null, years);
    const plan = planMonthlySales({ year, today, through, first });
    const totalSpans = monthlySalesTotalSpans(year, through, first);

    const from = `${year - 1}-01-01`;
    const yearEnd = `${year}-12-31`;
    const to = through < yearEnd ? through : yearEnd;
    let daily = new Map<string, AnalysisMetrics>();
    if (first !== null && from <= to) {
      const deltas = await salesCsDeltas(basis, csRuleOf(stored), withCs, from, to);
      daily = await dailyMetrics(basisSql(basis, withCs), deltas, from, to);
    }
    const sumOf = (span: Span | null, coverage: MonthlySalesCoverage) => (span && coverage !== "none" ? sumDaily(daily, span.start, span.end) : null);

    const rows: MonthlySalesRow[] = plan.map((row) => {
      const counted = row.state === "done" || row.state === "partial";
      return {
        ...row,
        metrics: counted ? sumOf({ start: row.start, end: row.end }, row.coverage) : null,
        previous: counted ? sumOf(row.previousSpan, row.previousCoverage) : null,
        lastYear: counted ? sumOf(row.lastYearSpan, row.lastYearCoverage) : null
      };
    });
    return {
      year,
      years,
      today,
      through,
      hasData: first !== null,
      coverage: { first, last, syncedThrough },
      basisText: describeSalesBasis(basis),
      rows,
      total: {
        current: sumOf(totalSpans.currentSpan, totalSpans.currentCoverage),
        currentSpan: totalSpans.currentSpan,
        currentCoverage: totalSpans.currentCoverage,
        lastYear: sumOf(totalSpans.lastYearSpan, totalSpans.lastYearCoverage),
        lastYearSpan: totalSpans.lastYearSpan,
        lastYearCoverage: totalSpans.lastYearCoverage
      }
    };
  });
}
