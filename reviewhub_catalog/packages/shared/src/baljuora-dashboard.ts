/**
 * 발주오라 대시보드 숫자와 DB센터 판매 숫자 맞추기(2026-11-27 관리자 신고 "주문 동기화를 최신으로 했는데 나도건강 금액이 발주오라 대시보드와
 * 다르다 — 발주오라 102건 4,257,500 · DB센터 110건 385만원. 주문 동기화를 누르면 대시보드의 최근 7일 주문 현황·기간별 매출·매출처 TOP 5·
 * 상품별 매출까지 다 가져와 똑같이").
 *
 * 발주오라 대시보드는 '주문일자 기준 · 배송비 포함'으로 세고(화면 글자), DB센터는 배송비를 빼고 주문(orderId) 수를 셌습니다.
 * 책갈피(1.11.0)가 주문 동기화 때 발주오라 대시보드와 같은 API(statistics/…)를 읽어 보내면, 서버가
 *  ① 그 숫자를 그대로 보여 주고(아래 parse…) ② DB센터가 주문 줄로 계산하는 기준(SalesBasis)을 발주오라 숫자와 가장 많이 맞는 것으로 고릅니다
 *     (calibrateSalesBasis — 발주오라 응답 칸 이름·계산법이 공개되지 않아, 가능한 기준을 모두 계산해 맞춰 봄).
 *
 * 2026-11-29 관리자 신고 "동기화를 했는데 가격·매출·주문수가 발주오라 월별 통계와 싹 다 틀리다(발주오라 11월 주문건수 413 · 실매출 12,041,497,
 * DB센터 372건 · 10,886,227원)": 운영 기록으로 본 발주오라 통계 응답 칸(summary-by-period·top-sellers·top-products 공통)은
 * totalCount(주문건수) · totalCs(취소/반품건수) · salesAmount(매출 a) · salesShippingFeeAmount(매출배송비 b) · salesCsAmount(매출 취소/반품 c) ·
 * salesVoucherAmount(매출전표 d) · actualSalesAmount(실매출 = a+b−c+d) · purchaseAmount(e) · purchaseShippingFeeAmount(f) · purchaseCsAmount(g) ·
 * purchaseVoucherAmount(h) · actualPurchaseAmount(실매입 = e+f−g+h) · totalmargin(마진) · targetText(매출처·상품 이름)입니다.
 * 예전에는 기간별 매출을 salesAmount(취소 전 매출 a)로 읽어 기준을 '배송비 뺌'으로 잘못 골랐고, 매출처·상품 TOP은 이름(targetText)을 못 읽었습니다.
 * DB센터 판매 줄로는 a = 공급가 × 주문 수량(취소 전) · b = 매출 배송비 · c = 공급가 × 취소·반품 수량(+ 전량 취소·반품 줄의 배송비 — 'netShipRefund')로
 * 같은 숫자를 계산하고, 주문건수는 취소·반품 줄도 셉니다(lines "all").
 *
 * 2026-11-29 3차(관리자 신고 "배포 뒤에도 취소·반품 −1,402,725 · DB센터 1,424,395, 실매출·실매입·마진이 다르다"): 발주오라 c·g는 줄마다
 * 취소·반품·교환 요청(csRequests)의 금액(returnTotalSupplyPrice)과 배송비 환불 − 회수비로 계산합니다(전량 취소라도 배송비를 다 돌려주지 않음).
 * 책갈피 1.13.0이 그 요청을 그대로 보내고(@repo/shared/baljuora-sales `csAmountsOf`), 금액 기준 'exact'는 그 금액이 있는 줄은 발주오라 금액으로,
 * 없는 줄(예전 동기화)은 netShip과 같게 계산합니다.
 */
import { DEFAULT_CS_RULE, csRequestAmounts, csRequestCounts, csRequestDate, csRuleCandidates, sameCsRule, type BaljuoraCsRequest, type CsRule } from "./baljuora-sales";
import { addDays, monthRange, nextMonthKey } from "./supplier-portal";

// ─── DB센터 계산 기준 ─────────────────────────────────────────────────────────

export type SalesBasis = {
  // 주문대기(입금 전) 줄도 매출로 셀지
  pending: boolean;
  // net = 남은 수량이 있는 줄만(전량 취소·반품 처리된 줄은 뺌) · all = 매출 상태 줄 모두
  lines: "net" | "all";
  // 주문건 = 주문 상품 줄 수(lines) 또는 주문(orderId) 수(orders)
  count: "lines" | "orders";
  // 금액 = 공급가 × 남은 수량 + 매출 배송비(netShip = 발주오라 실매출 a+b−c) · 공급가 × 남은 수량(net) · 공급가 × 주문 수량 + 매출 배송비(grossShip) ·
  //        netShip에서 전량 취소·반품된 줄의 배송비도 뺌(netShipRefund — 발주오라가 취소·반품에 배송비 환불을 넣을 때) ·
  //        exact = 발주오라 취소·반품 요청 금액(c·g)을 그대로(책갈피 1.13.0, 없는 줄은 netShip)
  amount: "netShip" | "net" | "grossShip" | "netShipRefund" | "exact";
};

const SALES_AMOUNTS = ["exact", "netShip", "net", "grossShip", "netShipRefund"] as const;

// 발주오라 월별 통계와 같게(2026-11-29): 주문건수 = 취소·반품 줄도 센 주문 상품 줄 수 · 실매출 = 매출 + 매출배송비 − 매출 취소/반품(발주오라 금액) · 주문대기 뺌
export const DEFAULT_SALES_BASIS: SalesBasis = { pending: false, lines: "all", count: "lines", amount: "exact" };
// 2026-11-27 전 DB센터 계산(배송비 뺌 · 주문 수 · 남은 수량 0인 줄의 주문도 셈)
export const LEGACY_SALES_BASIS: SalesBasis = { pending: false, lines: "all", count: "orders", amount: "net" };

export function sameBasis(first: SalesBasis, second: SalesBasis) {
  return first.pending === second.pending && first.lines === second.lines && first.count === second.count && first.amount === second.amount;
}

/** 맞춰 볼 기준 전부(기본 기준이 맨 앞 — 점수가 같으면 앞의 것) */
export function salesBasisCandidates(): SalesBasis[] {
  const list: SalesBasis[] = [DEFAULT_SALES_BASIS];
  for (const pending of [false, true]) {
    for (const lines of ["net", "all"] as const) {
      for (const count of ["lines", "orders"] as const) {
        for (const amount of SALES_AMOUNTS) {
          const basis = { pending, lines, count, amount };
          if (!list.some((item) => sameBasis(item, basis))) list.push(basis);
        }
      }
    }
  }
  return list;
}

export function cleanSalesBasis(value: unknown): SalesBasis | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.pending !== "boolean") return null;
  if (record.lines !== "net" && record.lines !== "all") return null;
  if (record.count !== "lines" && record.count !== "orders") return null;
  if (!(SALES_AMOUNTS as readonly unknown[]).includes(record.amount)) return null;
  return { pending: record.pending, lines: record.lines, count: record.count, amount: record.amount as SalesBasis["amount"] };
}

/** 화면에 보여 줄 기준 설명 */
export function describeSalesBasis(basis: SalesBasis) {
  return [
    basis.amount === "net" ? "배송비 뺌"
      : basis.amount === "netShipRefund" ? "배송비 포함(전량 취소·반품 줄 배송비는 뺌)"
        : basis.amount === "grossShip" ? "배송비 포함 · 취소·반품 안 뺌"
          : basis.amount === "exact" ? "배송비 포함 · 취소·반품은 발주오라 금액 그대로"
            : "배송비 포함",
    basis.count === "lines" ? "주문 상품 줄 수" : "주문 수",
    basis.lines === "net" ? "전량 취소·반품 줄 뺌" : "취소·반품 줄도 셈",
    basis.pending ? "주문대기 포함" : "주문대기 뺌"
  ].join(" · ");
}

// 계산에 쓰는 주문 줄(baljuora_sales_lines 일부 칸)
export type DashboardSalesLine = {
  id: string;
  orderId: string | null;
  saleDate: string;
  status: string | null;
  sellerName: string | null;
  productName: string;
  quantity: number;
  netQuantity: number;
  unitPrice: number;
  amount: number;
  costAmount: number | null;
  salesShippingFee: number;
  purchaseShippingFee: number;
  // 매입원가(1개, 주문 때 값) — 발주오라 매입(e)·매입 취소/반품(g)을 나눠 볼 때만 씀
  unitCost?: number | null;
  // 2026-11-29 3차(책갈피 1.13.0, migration 039): 발주오라 취소·반품 요청 금액(상품 + 배송비 환불 − 회수비)과 그중 배송비, 주문 상태.
  // null·undefined = 그 줄의 요청을 아직 읽지 않음(예전 동기화) → exact 기준도 netShip처럼 계산
  csSales?: number | null;
  csSalesShipping?: number | null;
  csPurchase?: number | null;
  csPurchaseShipping?: number | null;
  orderStatus?: string | null;
  // 2026-11-29 4차: 발주오라 취소·반품 요청 그대로(csJson) — 취소·반품 규칙(CsRule)이 기본과 다를 때 다시 계산. null·undefined = 읽지 않음
  cs?: BaljuoraCsRequest[] | null;
  // 판매 줄 표에는 없고 취소·반품 요청만 읽어 둔 저번달 앞 달 주문 줄(처리일 기준 규칙에서만 씀) · 그 요청을 셀 수 있는 첫날
  priorOnly?: boolean;
  csCountFrom?: string | null;
};

/** 발주오라 취소·반품 요청 금액을 읽은 줄인지 */
export function hasExactCs(line: Pick<DashboardSalesLine, "csSales">): line is Pick<DashboardSalesLine, "csSales"> & { csSales: number } {
  return typeof line.csSales === "number" && Number.isFinite(line.csSales);
}

const ALWAYS_EXCLUDED = ["deleted", "cancelled", "canceled"];

/** 이 줄이 매출·주문건에 들어가는지 */
export function lineCounts(line: Pick<DashboardSalesLine, "status" | "netQuantity">, basis: SalesBasis) {
  const status = String(line.status ?? "").trim().toLowerCase();
  if (ALWAYS_EXCLUDED.includes(status)) return false;
  if (status === "pending" && !basis.pending) return false;
  if (basis.lines === "net" && !(line.netQuantity > 0)) return false;
  return true;
}

export function lineSalesAmount(line: Pick<DashboardSalesLine, "amount" | "quantity" | "unitPrice" | "salesShippingFee" | "netQuantity"> & Partial<Pick<DashboardSalesLine, "csSales">>, basis: SalesBasis) {
  if (basis.amount === "net") return line.amount;
  if (basis.amount === "grossShip") return line.quantity * line.unitPrice + line.salesShippingFee;
  if (basis.amount === "netShipRefund") return line.amount + (line.netQuantity > 0 ? line.salesShippingFee : 0);
  // 발주오라 실매출 = 매출(a) + 매출배송비(b) − 매출 취소/반품(c, 발주오라 요청 금액)
  if (basis.amount === "exact" && hasExactCs(line)) return line.quantity * line.unitPrice + line.salesShippingFee - line.csSales;
  return line.amount + line.salesShippingFee;
}

/** 전량 취소·반품된 줄의 배송비를 취소·반품(환불)으로 보는 기준인지 — 공급사 정산 배송비도 같은 규칙 */
export function refundsShippingOnFullCs(basis: SalesBasis) {
  return basis.amount === "netShipRefund";
}

/** 공급사 정산·거래명세서 배송비 규칙: 발주오라 요청 금액(exact) · 전량 취소·반품 줄 배송비 0원(refund) · 그대로(plain) */
export type SettlementShippingMode = "exact" | "refund" | "plain";

export function settlementShippingModeOf(basis: SalesBasis): SettlementShippingMode {
  return basis.amount === "exact" ? "exact" : refundsShippingOnFullCs(basis) ? "refund" : "plain";
}

/** 매입원가(1개) — 칸이 없으면 매입 금액 ÷ 남은 수량 */
function unitCostOf(line: Pick<DashboardSalesLine, "costAmount" | "netQuantity"> & Partial<Pick<DashboardSalesLine, "unitCost">>) {
  if (typeof line.unitCost === "number") return line.unitCost;
  return line.netQuantity > 0 && line.costAmount !== null ? line.costAmount / line.netQuantity : 0;
}

/** 매입 = 매입원가 × 남은 수량 + 매입 배송비(발주오라 실매입 e+f−g, netShipRefund면 전량 취소·반품 줄 배송비 뺌, exact면 발주오라 매입 취소/반품 금액) */
export function linePurchaseAmount(line: Pick<DashboardSalesLine, "costAmount" | "purchaseShippingFee"> & Partial<Pick<DashboardSalesLine, "netQuantity" | "quantity" | "unitCost" | "csPurchase">>, basis?: SalesBasis) {
  if (basis?.amount === "exact" && typeof line.csPurchase === "number" && typeof line.quantity === "number" && typeof line.unitCost === "number") {
    return Math.round(line.quantity * line.unitCost) + line.purchaseShippingFee - line.csPurchase;
  }
  const shipping = basis && refundsShippingOnFullCs(basis) && line.netQuantity !== undefined && !(line.netQuantity > 0) ? 0 : line.purchaseShippingFee;
  return (line.costAmount ?? 0) + shipping;
}

export type DashboardPeriodKey = "today" | "yesterday" | "thisMonth" | "lastMonth";
export type DashboardRange = { key: DashboardPeriodKey; label: string; from: string; to: string };
export const DASHBOARD_PERIOD_LABELS: Record<DashboardPeriodKey, string> = { today: "오늘", yesterday: "어제", thisMonth: "이번달", lastMonth: "저번달" };

/** 발주오라 대시보드 '기간별 매출'의 네 기간(주문일, 한국 날짜) */
export function dashboardRanges(today: string): DashboardRange[] {
  const month = today.slice(0, 7);
  const last = monthRange(nextMonthKey(month, -1));
  const yesterday = addDays(today, -1);
  return [
    { key: "today", label: DASHBOARD_PERIOD_LABELS.today, from: today, to: today },
    { key: "yesterday", label: DASHBOARD_PERIOD_LABELS.yesterday, from: yesterday, to: yesterday },
    { key: "thisMonth", label: DASHBOARD_PERIOD_LABELS.thisMonth, from: `${month}-01`, to: today },
    { key: "lastMonth", label: DASHBOARD_PERIOD_LABELS.lastMonth, from: last.start, to: last.end }
  ];
}

function inRange(line: Pick<DashboardSalesLine, "saleDate">, from: string, to: string) {
  return line.saleDate >= from && line.saleDate <= to;
}

function orderKey(line: Pick<DashboardSalesLine, "orderId" | "id">) {
  return line.orderId || line.id;
}

export function nameKey(value: string | null | undefined) {
  return String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

export type OurSummary = { sales: number; purchase: number; margin: number; orders: number; quantity: number };

export function summarizeLines(lines: DashboardSalesLine[], basis: SalesBasis, from: string, to: string, rule: CsRule = DEFAULT_CS_RULE): OurSummary {
  let sales = 0;
  let purchase = 0;
  let quantity = 0;
  const orders = new Set<string>();
  let lineCount = 0;
  for (const line of lines) {
    if (line.priorOnly || !inRange(line, from, to) || !lineCounts(line, basis)) continue;
    sales += lineSalesAmount(line, basis);
    purchase += linePurchaseAmount(line, basis);
    quantity += line.netQuantity;
    lineCount += 1;
    orders.add(orderKey(line));
  }
  for (const delta of csRuleDeltas(lines, basis, rule)) {
    if (delta.date < from || delta.date > to) continue;
    sales += delta.sales;
    purchase += delta.purchase;
  }
  return { sales, purchase, margin: sales - purchase, orders: basis.count === "lines" ? lineCount : orders.size, quantity };
}

// ─── 취소·반품 규칙(2026-11-29 4차) ───────────────────────────────────────────

/** 실매출(sales)·실매입(purchase)에 더할 값 — 날짜(date)가 기간 안이면 그 기간에 더함 */
export type CsRuleDelta = { line: DashboardSalesLine; date: string; sales: number; purchase: number };

/**
 * 취소·반품 규칙(@repo/shared/baljuora-sales CsRule)이 기본(주문일 · 완료된 요청 · 교환 포함 · 매출로 세는 줄)과 다를 때 실매출·실매입에 더할 값.
 * 기본 계산(그 줄의 주문일에 저장된 발주오라 금액 csSales·csPurchase를 뺌 — 판매 현황 SQL도 같음)을 되돌리고 규칙대로 다시 뺍니다.
 * 금액 기준이 exact가 아니거나 규칙이 기본이면 빈 목록. 요청을 읽지 않은 줄(예전 동기화)은 그대로 둡니다.
 */
export function csRuleDeltas(lines: DashboardSalesLine[], basis: SalesBasis, rule: CsRule): CsRuleDelta[] {
  if (basis.amount !== "exact" || sameCsRule(rule, DEFAULT_CS_RULE)) return [];
  const deltas: CsRuleDelta[] = [];
  for (const line of lines) {
    if (!Array.isArray(line.cs)) continue;
    // 판매 줄 표에 없는 앞 달 줄은 처리일 기준 규칙에서만, 셀 수 있는 날부터
    if (line.priorOnly && rule.date === "order") continue;
    if (!line.priorOnly && !hasExactCs(line)) continue;
    const exactPurchase = typeof line.unitCost === "number" && (line.priorOnly || typeof line.csPurchase === "number");
    if (!line.priorOnly && lineCounts(line, basis)) {
      const purchase = exactPurchase ? line.csPurchase ?? 0 : 0;
      if (line.csSales !== 0 || purchase !== 0) deltas.push({ line, date: line.saleDate, sales: line.csSales as number, purchase });
    }
    const status = String(line.status ?? "").trim().toLowerCase();
    if (!(rule.lines === "any" ? status !== "deleted" : lineCounts(line, basis))) continue;
    for (const request of line.cs) {
      if (!csRequestCounts(request, rule)) continue;
      const date = csRequestDate(request, rule, line.saleDate);
      if (line.priorOnly && line.csCountFrom && date < line.csCountFrom) continue;
      const one = csRequestAmounts(request, line.unitPrice, line.unitCost ?? null);
      deltas.push({ line, date, sales: -(one.salesGoods + one.salesShipping), purchase: exactPurchase ? -(one.purchaseGoods + one.purchaseShipping) : 0 });
    }
  }
  return deltas;
}

/** 서버 기록용 규칙 이름("order/done/ex/counted") */
export function csRuleKey(rule: CsRule) {
  return `${rule.date}/${rule.status}/${rule.exchange ? "ex" : "noEx"}/${rule.lines}`;
}

// orders = 기준(basis.count)대로 센 주문건수(주문 상품 줄 수 또는 주문 수) · quantity = 남은 수량 합 · amount = 실매출.
// lines·distinct·grossQuantity = 상품별 매출 '주문' 숫자를 발주오라와 같은 방식으로 고를 때 쓰는 값(주문 상품 줄 수·주문 수·주문 수량 합)
export type OurRankRow = { name: string; orders: number; quantity: number; amount: number; lines?: number; distinct?: number; grossQuantity?: number };

function rankBy(lines: DashboardSalesLine[], basis: SalesBasis, from: string, to: string, nameOf: (line: DashboardSalesLine) => string | null, rule: CsRule = DEFAULT_CS_RULE) {
  const groups = new Map<string, { name: string; orders: Set<string>; lines: number; quantity: number; grossQuantity: number; amount: number }>();
  for (const line of lines) {
    if (line.priorOnly || !inRange(line, from, to) || !lineCounts(line, basis)) continue;
    const name = nameOf(line);
    const key = nameKey(name);
    if (!key) continue;
    const group = groups.get(key) ?? { name: String(name).replace(/\s+/g, " ").trim(), orders: new Set<string>(), lines: 0, quantity: 0, grossQuantity: 0, amount: 0 };
    group.orders.add(orderKey(line));
    group.lines += 1;
    group.quantity += line.netQuantity;
    group.grossQuantity += line.quantity;
    group.amount += lineSalesAmount(line, basis);
    groups.set(key, group);
  }
  // 취소·반품 규칙: 그 매출처·상품이 이 기간에 있을 때만 더함(앞 달 주문의 취소·반품만 있는 매출처는 순위에 없음)
  for (const delta of csRuleDeltas(lines, basis, rule)) {
    if (delta.date < from || delta.date > to) continue;
    const group = groups.get(nameKey(nameOf(delta.line)));
    if (group) group.amount += delta.sales;
  }
  return new Map<string, OurRankRow>([...groups].map(([key, group]) => [key, {
    name: group.name,
    orders: basis.count === "lines" ? group.lines : group.orders.size,
    quantity: group.quantity,
    amount: group.amount,
    lines: group.lines,
    distinct: group.orders.size,
    grossQuantity: group.grossQuantity
  }]));
}

// 상품별 매출 '주문' 숫자(2026-11-30 운영 확인: 발주오라 top-products의 totalCount는 주문 상품 줄 수가 아니라 주문 수량 합 —
// 천마 70ml 30포 12,500원 × 88개 + 배송비 26줄 = 1,178,000원으로 정확히 같음). 매출처 TOP·기간별 매출의 주문건수는 그대로 줄 수.
// 발주오라가 다른 방식으로 바꿔도 맞도록, 줄 수·주문 수·남은 수량·주문 수량 중 발주오라 숫자와 가장 많이 같은 것을 고릅니다(같으면 기준의 주문건수).
export type ProductCountMeasure = "basis" | "lines" | "orders" | "quantity" | "grossQuantity";
const PRODUCT_COUNT_MEASURES: ProductCountMeasure[] = ["basis", "lines", "orders", "quantity", "grossQuantity"];

export function productCountOf(row: OurRankRow, measure: ProductCountMeasure) {
  switch (measure) {
    case "lines": return row.lines ?? row.orders;
    case "orders": return row.distinct ?? row.orders;
    case "quantity": return row.quantity;
    case "grossQuantity": return row.grossQuantity ?? row.quantity;
    default: return row.orders;
  }
}

export function productCountMeasure(rows: OfficialProduct[], map: Map<string, OurRankRow>): ProductCountMeasure {
  let best: ProductCountMeasure = "basis";
  let bestScore = -1;
  for (const measure of PRODUCT_COUNT_MEASURES) {
    let score = 0;
    for (const row of rows) {
      if (row.quantity !== null || row.orders === undefined || row.orders === null) continue;
      const mine = map.get(nameKey(row.name));
      if (mine && productCountOf(mine, measure) === row.orders) score += 1;
    }
    if (score > bestScore) {
      best = measure;
      bestScore = score;
    }
  }
  return best;
}

/** 상품별 매출 '주문' 숫자를 고른 방식으로 바꾼 DB센터 상품 순위(그 밖의 칸은 그대로) */
export function productRanksWithMeasure(rows: OfficialProduct[], map: Map<string, OurRankRow>) {
  const measure = productCountMeasure(rows, map);
  const adjusted = new Map<string, OurRankRow>([...map].map(([key, row]) => [key, { ...row, orders: productCountOf(row, measure) }]));
  return { measure, map: adjusted };
}

const PRODUCT_COUNT_TEXT: Record<ProductCountMeasure, string> = {
  basis: "주문건수(기준과 같음)",
  lines: "주문 상품 줄 수",
  orders: "주문 수",
  quantity: "판매 수량(취소·반품 뺌)",
  grossQuantity: "주문 수량(개)"
};

export function describeProductCount(measure: ProductCountMeasure) {
  return PRODUCT_COUNT_TEXT[measure];
}

export function sellersBy(lines: DashboardSalesLine[], basis: SalesBasis, from: string, to: string, rule: CsRule = DEFAULT_CS_RULE) {
  return rankBy(lines, basis, from, to, (line) => line.sellerName, rule);
}

export function productsBy(lines: DashboardSalesLine[], basis: SalesBasis, from: string, to: string, rule: CsRule = DEFAULT_CS_RULE) {
  return rankBy(lines, basis, from, to, (line) => line.productName, rule);
}

// ─── 발주오라 대시보드 응답 읽기 ───────────────────────────────────────────────
// 발주오라 화면 코드에서 확인한 주소: statistics/recent-orders · statistics/summary-by-period · statistics/top-sellers · statistics/top-products.
// 응답 칸 이름은 공개되지 않아(대시보드 화면 코드는 로그인해야 받음) 흔한 칸 이름 → 칸 이름 모양 → 숫자 크기 순서로 찾습니다.
// 못 읽은 칸은 null로 두고 서버 기록에 응답 구조(칸 이름만)를 남깁니다.

export const DASHBOARD_ENDPOINTS = ["statistics/recent-orders", "statistics/summary-by-period", "statistics/top-sellers", "statistics/top-products"] as const;
export type DashboardEndpoint = (typeof DASHBOARD_ENDPOINTS)[number];

export type DashboardResponse = {
  endpoint: DashboardEndpoint;
  params: Record<string, string>;
  fromPage: boolean;
  status: number;
  data?: unknown;
  error?: string | null;
};

export type BaljuoraDashboardRaw = { at: string; jobId: string | null; page: string | null; responses: DashboardResponse[] };

export type OfficialRecentItem = { key: string; label: string; count: number };
// 발주오라 통계 한 줄(월별 통계·기간별 매출·TOP 공통 칸): orders = 주문건수(totalCount) · cs = 취소/반품건수 · gross = 매출(a) · shipping = 매출배송비(b) ·
// csAmount = 매출 취소/반품(c, 양수로) · voucher = 매출전표(d) · purchaseGross·purchaseShipping·purchaseCs·purchaseVoucher = 매입 e·f·g·h
export type OfficialStats = {
  orders: number | null;
  cs: number | null;
  gross: number | null;
  shipping: number | null;
  csAmount: number | null;
  voucher: number | null;
  purchaseGross: number | null;
  purchaseShipping: number | null;
  purchaseCs: number | null;
  purchaseVoucher: number | null;
};
export type OfficialPeriodRow = { key: DashboardPeriodKey; label: string; sales: number | null; purchase: number | null; margin: number | null } & Partial<OfficialStats>;
export type OfficialRankPeriod = { key: "thisMonth" | "lastMonth" | "custom"; from: string; to: string; label: string };
export type OfficialSeller = { name: string; orders: number | null; amount: number | null };
// 발주오라 상품별 매출은 수량 칸 없이 주문건수(totalCount)만 줘서 orders로 둡니다(그때 quantity는 null).
export type OfficialProduct = { name: string; quantity: number | null; amount: number | null; orders?: number | null };

export type BaljuoraDashboardView = {
  at: string;
  recentOrders: { items: OfficialRecentItem[] } | null;
  periods: OfficialPeriodRow[] | null;
  topSellers: { period: OfficialRankPeriod; rows: OfficialSeller[] } | null;
  topProducts: { period: OfficialRankPeriod; rows: OfficialProduct[] } | null;
  errors: Array<{ endpoint: string; status: number; message: string }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** 숫자 또는 숫자 글자("4,257,500", "4257500원") */
export function dashboardNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const text = value.replace(/[,\s원건개]/g, "");
    if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

const LIST_KEYS = ["items", "data", "list", "rows", "results", "content", "sellers", "products", "ranking", "rankings", "top", "records"];

function findArray(value: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 3) return null;
  for (const key of LIST_KEYS) if (Array.isArray(value[key])) return value[key] as unknown[];
  for (const key of Object.keys(value)) {
    const found = findArray(value[key], depth + 1);
    if (found && found.some(isRecord)) return found;
  }
  return null;
}

const ID_LIKE = /(^id$|Id$|^no$|^rank|^index$|^order$|^seq|^sort|^position$|code$)/i;

function numbersOf(record: Record<string, unknown>) {
  return Object.entries(record)
    .filter(([key]) => !ID_LIKE.test(key))
    .map(([key, value]) => [key, dashboardNumber(value)] as const)
    .filter((entry): entry is readonly [string, number] => entry[1] !== null);
}

function pickNumber(record: Record<string, unknown>, preferred: string[], pattern: RegExp, avoid?: RegExp): { key: string; value: number } | null {
  const lower = new Map(Object.keys(record).map((key) => [key.toLowerCase(), key]));
  for (const name of preferred) {
    const key = lower.get(name.toLowerCase());
    if (!key) continue;
    const value = dashboardNumber(record[key]);
    if (value !== null) return { key, value };
  }
  for (const [key, value] of numbersOf(record)) {
    if (pattern.test(key) && !(avoid && avoid.test(key))) return { key, value };
  }
  return null;
}

function pickName(record: Record<string, unknown>, preferred: string[], nested: string[]): string | null {
  const lower = new Map(Object.keys(record).map((key) => [key.toLowerCase(), key]));
  for (const name of preferred) {
    const key = lower.get(name.toLowerCase());
    if (key && typeof record[key] === "string" && String(record[key]).trim()) return String(record[key]).replace(/\s+/g, " ").trim();
  }
  for (const name of nested) {
    const key = lower.get(name.toLowerCase());
    const inner = key ? record[key] : undefined;
    if (isRecord(inner)) {
      const found = pickName(inner, preferred.concat(["companyName", "name", "title"]), []);
      if (found) return found;
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (/name|title|label/i.test(key) && typeof value === "string" && value.trim()) return value.replace(/\s+/g, " ").trim();
  }
  return null;
}

const COUNT_KEYS = ["orderCount", "orders", "orderCnt", "totalOrderCount", "orderItemCount", "itemCount", "orderItems", "count", "cnt"];
const COUNT_PATTERN = /(order|count|cnt|건)/i;
const QUANTITY_KEYS = ["quantity", "salesQuantity", "totalQuantity", "qty", "soldQuantity", "salesCount", "sumQuantity", "count"];
const QUANTITY_PATTERN = /(quantity|qty|count|cnt|sold|판매량|수량)/i;
const AMOUNT_KEYS = ["totalAmount", "amount", "totalSalesAmount", "salesAmount", "totalPrice", "totalSales", "sales", "revenue", "sum", "total"];
const AMOUNT_PATTERN = /(amount|total|sales|revenue|price|sum|금액)/i;
const COUNTISH = /(count|cnt|quantity|qty)/i;

// 발주오라 통계 응답의 정해진 칸 이름(운영 기록 2026-11-29)
const STAT_FIELDS: Record<keyof OfficialStats, string> = {
  orders: "totalCount",
  cs: "totalCs",
  gross: "salesAmount",
  shipping: "salesShippingFeeAmount",
  csAmount: "salesCsAmount",
  voucher: "salesVoucherAmount",
  purchaseGross: "purchaseAmount",
  purchaseShipping: "purchaseShippingFeeAmount",
  purchaseCs: "purchaseCsAmount",
  purchaseVoucher: "purchaseVoucherAmount"
};

/** 발주오라 통계 칸(actualSalesAmount 등)이 있는 응답인지 */
export function isBaljuoraStatsRecord(record: unknown): record is Record<string, unknown> {
  return isRecord(record) && ("actualSalesAmount" in record || "totalmargin" in record) && "salesAmount" in record;
}

/** 발주오라 통계 칸 읽기(취소/반품 금액은 화면처럼 음수로 와도 양수로) */
export function readOfficialStats(record: Record<string, unknown>): OfficialStats & { sales: number | null; purchase: number | null; margin: number | null } {
  const stats = {} as OfficialStats;
  for (const [field, key] of Object.entries(STAT_FIELDS) as Array<[keyof OfficialStats, string]>) {
    const value = dashboardNumber(record[key]);
    stats[field] = value === null ? null : field === "csAmount" || field === "purchaseCs" ? Math.abs(value) : value;
  }
  const sales = dashboardNumber(record.actualSalesAmount);
  const purchase = dashboardNumber(record.actualPurchaseAmount);
  const margin = dashboardNumber(record.totalmargin);
  return {
    ...stats,
    sales: sales ?? (stats.gross === null ? null : stats.gross + (stats.shipping ?? 0) - (stats.csAmount ?? 0) + (stats.voucher ?? 0)),
    purchase: purchase ?? (stats.purchaseGross === null ? null : stats.purchaseGross + (stats.purchaseShipping ?? 0) - (stats.purchaseCs ?? 0) + (stats.purchaseVoucher ?? 0)),
    margin: margin ?? (sales !== null && purchase !== null ? sales - purchase : null)
  };
}

function rankRow(record: Record<string, unknown>, kind: "seller" | "product") {
  // 발주오라 매출처 TOP·상품별 매출: 이름 targetText · 주문건수 totalCount · 실매출 actualSalesAmount
  if (isBaljuoraStatsRecord(record) && typeof record.targetText === "string" && record.targetText.trim()) {
    const stats = readOfficialStats(record);
    return { name: record.targetText.replace(/\s+/g, " ").trim(), small: stats.orders, large: stats.sales, statsShape: true };
  }
  const name = kind === "seller"
    ? pickName(record, ["sellerName", "sellerCompanyName", "companyName", "buyerName", "storeName", "shopName", "name"], ["seller", "buyer", "sellerTarget", "store", "shop"])
    : pickName(record, ["productName", "name", "title"], ["product", "item"]);
  const first = kind === "seller" ? pickNumber(record, COUNT_KEYS, COUNT_PATTERN, /(amount|price|sales|revenue|sum)/i) : pickNumber(record, QUANTITY_KEYS, QUANTITY_PATTERN, /(amount|price|sales|revenue|sum)/i);
  const amount = pickNumber(record, AMOUNT_KEYS, AMOUNT_PATTERN, COUNTISH);
  let small = first && (!amount || first.key !== amount.key) ? first.value : null;
  let large = amount && (!first || first.key !== amount.key) ? amount.value : null;
  // 칸 이름으로 못 찾으면 숫자 크기로: 작은 정수 = 건수·수량, 큰 수 = 금액
  if (small === null || large === null) {
    const values = numbersOf(record).map(([, value]) => value).sort((a, b) => a - b);
    if (values.length >= 2) {
      if (small === null) small = values[0];
      if (large === null) large = values[values.length - 1];
    }
  }
  return { name, small, large, statsShape: false };
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}/;

/** 매출처 TOP·상품별 매출 요청 조건 → 기간(조건이 없으면 대시보드처럼 이번달) */
export function rankPeriodOf(params: Record<string, string>, today: string): OfficialRankPeriod {
  const dates = Object.entries(params).filter(([, value]) => DATE_KEY.test(value)).map(([key, value]) => ({ key: key.toLowerCase(), value: value.slice(0, 10) }));
  const start = dates.find((item) => /start|from|begin/.test(item.key))?.value;
  const end = dates.find((item) => /end|to|until/.test(item.key))?.value;
  if (start && end) return { key: "custom", from: start, to: end, label: `${start} ~ ${end}` };
  const ranges = dashboardRanges(today);
  const text = Object.values(params).join(" ");
  if (/(last|prev|previous|before|저번|지난)/i.test(text)) {
    const range = ranges.find((item) => item.key === "lastMonth") as DashboardRange;
    return { key: "lastMonth", from: range.from, to: range.to, label: "저번달" };
  }
  const range = ranges.find((item) => item.key === "thisMonth") as DashboardRange;
  return { key: "thisMonth", from: range.from, to: range.to, label: "이번달" };
}

export function parseTopRows(data: unknown, kind: "seller"): OfficialSeller[] | null;
export function parseTopRows(data: unknown, kind: "product"): OfficialProduct[] | null;
export function parseTopRows(data: unknown, kind: "seller" | "product"): Array<OfficialSeller | OfficialProduct> | null {
  const list = findArray(data);
  if (!list) return null;
  const rows = list.filter(isRecord).map((record) => rankRow(record, kind)).filter((row) => row.name);
  if (rows.length === 0) return null;
  return kind === "seller"
    ? rows.map((row) => ({ name: row.name as string, orders: row.small, amount: row.large }))
    : rows.map((row) => row.statsShape ? { name: row.name as string, quantity: null, orders: row.small, amount: row.large } : { name: row.name as string, quantity: row.small, amount: row.large });
}

const PERIOD_PATTERNS: Array<[DashboardPeriodKey, RegExp]> = [
  ["yesterday", /yesterday|어제/i],
  ["today", /today|오늘|^day$|^daily$/i],
  ["lastMonth", /(last|prev|previous|before)[_\s-]?month|lastmonth|저번\s*달|지난\s*달/i],
  ["thisMonth", /(this|current|cur)[_\s-]?month|thismonth|이번\s*달|^month$|^monthly$/i]
];

function periodKeyOf(text: string): DashboardPeriodKey | null {
  for (const [key, pattern] of PERIOD_PATTERNS) if (pattern.test(text)) return key;
  return null;
}

function periodValues(record: Record<string, unknown>): { sales: number | null; purchase: number | null; margin: number | null } & Partial<OfficialStats> {
  // 발주오라 통계 칸(운영 기록): 실매출·실매입·마진과 월별 통계 칸 모두
  if (isBaljuoraStatsRecord(record)) return readOfficialStats(record);
  let sales = pickNumber(record, ["sales", "salesAmount", "sale", "saleAmount", "revenue", "totalSales", "sellAmount", "salesTotal", "매출"], /(sale|revenue|sell|매출)/i, /(count|cnt|quantity)/i)?.value ?? null;
  let purchase = pickNumber(record, ["purchase", "purchaseAmount", "purchases", "cost", "costAmount", "buy", "buyAmount", "purchaseTotal", "매입"], /(purchase|cost|buy|매입)/i, /(count|cnt|quantity)/i)?.value ?? null;
  let margin = pickNumber(record, ["margin", "marginAmount", "profit", "profitAmount", "grossProfit", "마진"], /(margin|profit|마진)/i)?.value ?? null;
  if (sales !== null && purchase !== null && margin === null) margin = sales - purchase;
  if (sales !== null && margin !== null && purchase === null) purchase = sales - margin;
  if (purchase !== null && margin !== null && sales === null) sales = purchase + margin;
  // 칸 이름으로 못 찾으면: 세 숫자 중 '큰 수 − 가운데 = 작은 수'면 매출·매입·마진
  if (sales === null || purchase === null || margin === null) {
    const values = numbersOf(record).map(([, value]) => value).sort((a, b) => b - a);
    if (values.length === 3 && values[0] - values[1] === values[2]) [sales, purchase, margin] = values;
  }
  return { sales, purchase, margin };
}

export function parsePeriods(data: unknown): OfficialPeriodRow[] | null {
  const found = new Map<DashboardPeriodKey, OfficialPeriodRow>();
  const add = (key: DashboardPeriodKey | null, record: unknown) => {
    if (!key || found.has(key) || !isRecord(record)) return;
    const values = periodValues(record);
    if (values.sales === null && values.purchase === null && values.margin === null) return;
    found.set(key, { key, label: DASHBOARD_PERIOD_LABELS[key], ...values });
  };
  const visit = (value: unknown, depth: number) => {
    if (depth > 3) return;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (!isRecord(item)) continue;
        const label = ["period", "type", "key", "name", "label", "range", "title", "구분"].map((key) => item[key]).find((text) => typeof text === "string") as string | undefined;
        add(label ? periodKeyOf(label) : null, item);
      }
      return;
    }
    if (!isRecord(value)) return;
    for (const [key, inner] of Object.entries(value)) {
      const period = periodKeyOf(key);
      if (period && isRecord(inner)) add(period, inner);
      else if (isRecord(inner) || Array.isArray(inner)) visit(inner, depth + 1);
    }
  };
  visit(data, 0);
  if (found.size === 0) return null;
  return (["today", "yesterday", "thisMonth", "lastMonth"] as const).map((key) => found.get(key)).filter((row): row is OfficialPeriodRow => Boolean(row));
}

const RECENT_KEYS: Array<{ key: string; label: string; pattern: RegExp }> = [
  { key: "pending", label: "주문대기", pattern: /^(pending|wait|waiting|orderwait|beforepayment|unpaid|paymentpending|paymentwait|주문대기)/ },
  { key: "accepted", label: "주문접수", pattern: /^(accepted|accept|received|receipt|orderreceived|confirmed|주문접수)/ },
  { key: "purchased", label: "발주완료", pattern: /^(purchased|purchase|ordered|purchasecompleted|placed|발주완료)/ },
  { key: "preparing", label: "배송준비중", pattern: /^(preparing|prepare|ready|readytoship|shippingready|배송준비)/ },
  { key: "shipping", label: "배송중", pattern: /^(shipping|shipped|intransit|indelivery|delivering|배송중)/ },
  { key: "delivered", label: "배송완료", pattern: /^(delivered|deliverycompleted|completed|complete|배송완료)/ },
  { key: "total", label: "전체주문", pattern: /^(total|all|totalorders|totalorder|allorders|전체)/ },
  { key: "cancelled", label: "취소", pattern: /^(cancel|cancelled|canceled|cancellation|취소)/ },
  { key: "returned", label: "반품", pattern: /^(return|returned|returns|반품)/ },
  { key: "exchanged", label: "교환", pattern: /^(exchange|exchanged|exchanges|교환)/ }
];

function recentKeyOf(raw: string) {
  // 발주오라 주문 상태 값(orders/items status)은 pending·accepted·purchased·preparing·shipping·delivered(DB센터 ORDER_STATUS_ORDER와 같음).
  // 운영 응답(2026-11-29): totalOrderItemCount·pendingOrderItemCount…deliveredOrderItemCount·csCancelCount·csReturnCount·csExchangeCount
  const base = raw.toLowerCase().replace(/[^a-z가-힣]/g, "");
  const trimmed = base.replace(/(counts|count|cnt|orders|order)$/, "") || base;
  for (const text of [trimmed, trimmed.replace(/^(orders?|status)/, ""), trimmed.replace(/^cs/, ""), base]) {
    if (!text) continue;
    const found = RECENT_KEYS.find((item) => item.pattern.test(text));
    if (found) return found;
  }
  return null;
}

export function parseRecentOrders(data: unknown): { items: OfficialRecentItem[] } | null {
  const found = new Map<string, OfficialRecentItem>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 3) return;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (!isRecord(item)) continue;
        const status = ["status", "key", "type", "name", "label", "code"].map((key) => item[key]).find((text) => typeof text === "string") as string | undefined;
        const count = pickNumber(item, ["count", "cnt", "total", "value", "orderCount"], /(count|cnt|total|value)/i);
        const match = status ? recentKeyOf(status) : null;
        if (match && count && !found.has(match.key)) found.set(match.key, { key: match.key, label: match.label, count: count.value });
      }
      return;
    }
    if (!isRecord(value)) return;
    for (const [key, inner] of Object.entries(value)) {
      const number = dashboardNumber(inner);
      if (number !== null) {
        const match = recentKeyOf(key);
        if (match && !found.has(match.key)) found.set(match.key, { key: match.key, label: match.label, count: number });
      } else if (isRecord(inner) || Array.isArray(inner)) visit(inner, depth + 1);
    }
  };
  visit(data, 0);
  if (found.size === 0) return null;
  return { items: RECENT_KEYS.map((item) => found.get(item.key)).filter((item): item is OfficialRecentItem => Boolean(item)) };
}

/** 저장해 둔 발주오라 대시보드 응답 → 화면에 보여 줄 숫자 */
export function parseBaljuoraDashboard(raw: BaljuoraDashboardRaw, today: string): BaljuoraDashboardView {
  const ok = (endpoint: DashboardEndpoint) => raw.responses.filter((item) => item.endpoint === endpoint && item.status >= 200 && item.status < 300);
  const recent = ok("statistics/recent-orders")[0];
  const periods = ok("statistics/summary-by-period")[0];
  // 매출처·상품: 대시보드가 부른 조건이 여러 개면 이번달을 먼저
  const pickRank = (endpoint: DashboardEndpoint) => {
    const list = ok(endpoint).map((item) => ({ item, period: rankPeriodOf(item.params, today) }));
    return list.find((entry) => entry.period.key === "thisMonth") ?? list[0] ?? null;
  };
  const sellers = pickRank("statistics/top-sellers");
  const productsRank = pickRank("statistics/top-products");
  const sellerRows = sellers ? parseTopRows(sellers.item.data, "seller") : null;
  const productRows = productsRank ? parseTopRows(productsRank.item.data, "product") : null;
  return {
    at: raw.at,
    recentOrders: recent ? parseRecentOrders(recent.data) : null,
    periods: periods ? parsePeriods(periods.data) : null,
    topSellers: sellers && sellerRows ? { period: sellers.period, rows: sellerRows } : null,
    topProducts: productsRank && productRows ? { period: productsRank.period, rows: productRows } : null,
    errors: raw.responses.filter((item) => item.status < 200 || item.status >= 300).map((item) => ({ endpoint: item.endpoint, status: item.status, message: String(item.error ?? "").slice(0, 200) }))
  };
}

// ─── 기준 고르기 ──────────────────────────────────────────────────────────────

export type BasisScore = { basis: SalesBasis; score: number; total: number; sellers: number; periods: number; products: number };

/** 한 기준·취소·반품 규칙으로 발주오라 숫자와 같은 칸 수(매출처 TOP·기간별 실매출·주문건수·실매입·상품 TOP) */
export function scoreSalesBasis(lines: DashboardSalesLine[], view: BaljuoraDashboardView, basis: SalesBasis, today: string, rule: CsRule = DEFAULT_CS_RULE): BasisScore {
  const ranges = dashboardRanges(today);
  let score = 0;
  let total = 0;
  let sellers = 0;
  let periods = 0;
  let productsMatched = 0;
  if (view.topSellers) {
    const ours = sellersBy(lines, basis, view.topSellers.period.from, view.topSellers.period.to, rule);
    for (const row of view.topSellers.rows) {
      const mine = ours.get(nameKey(row.name));
      if (row.orders !== null) { total += 1; if (mine && mine.orders === row.orders) { score += 1; sellers += 1; } }
      if (row.amount !== null) { total += 1; if (mine && mine.amount === row.amount) { score += 1; sellers += 1; } }
    }
  }
  if (view.periods) {
    for (const row of view.periods) {
      const range = ranges.find((item) => item.key === row.key);
      if (!range) continue;
      const mine = withOfficialVouchers(summarizeLines(lines, basis, range.from, range.to, rule), row);
      // 실매출·주문건수·실매입(발주오라 월별 통계·기간별 매출과 같은 칸, 발주오라 전표는 그대로 더함)
      if (row.sales !== null) { total += 1; if (mine.sales === row.sales) { score += 1; periods += 1; } }
      if (row.orders !== undefined && row.orders !== null) { total += 1; if (mine.orders === row.orders) { score += 1; periods += 1; } }
      if (row.orders !== undefined && row.purchase !== null) { total += 1; if (mine.purchase === row.purchase) { score += 1; periods += 1; } }
    }
  }
  if (view.topProducts) {
    const ours = productsBy(lines, basis, view.topProducts.period.from, view.topProducts.period.to, rule);
    for (const row of view.topProducts.rows) {
      const mine = ours.get(nameKey(row.name));
      if (row.quantity !== null) { total += 1; if (mine && mine.quantity === row.quantity) { score += 1; productsMatched += 1; } }
      if (row.orders !== undefined && row.orders !== null) { total += 1; if (mine && mine.orders === row.orders) { score += 1; productsMatched += 1; } }
      if (row.amount !== null) { total += 1; if (mine && mine.amount === row.amount) { score += 1; productsMatched += 1; } }
    }
  }
  return { basis, score, total, sellers, periods, products: productsMatched };
}

/** 발주오라 대시보드 숫자와 가장 많이 같은 DB센터 계산 기준(같은 점수면 기본 기준). 맞춰 볼 숫자가 없으면 null. */
export function calibrateSalesBasis(lines: DashboardSalesLine[], view: BaljuoraDashboardView, today: string): BasisScore | null {
  let best: BasisScore | null = null;
  for (const basis of salesBasisCandidates()) {
    const result = scoreSalesBasis(lines, view, basis, today);
    if (result.total === 0) return null;
    if (!best || result.score > best.score) best = result;
  }
  return best;
}

export type CsRuleScore = { rule: CsRule; score: number; total: number };

/**
 * 취소·반품 규칙 고르기(2026-11-29 4차): 고른 기준(exact)에서 규칙마다 발주오라 숫자와 같은 칸 수를 세어 가장 많은 것(같으면 기본 규칙).
 * 서버 기록용으로 규칙마다 이번달·저번달 매출 취소/반품(c)·매입 취소/반품(g)도 돌려줍니다.
 */
export function calibrateCsRule(lines: DashboardSalesLine[], view: BaljuoraDashboardView, basis: SalesBasis, today: string) {
  if (basis.amount !== "exact") return null;
  const ranges = dashboardRanges(today);
  const month = (key: DashboardPeriodKey) => ranges.find((item) => item.key === key) as DashboardRange;
  let best: CsRuleScore | null = null;
  const candidates: Array<{ rule: string; score: number; thisMonth: [number, number]; lastMonth: [number, number] }> = [];
  for (const rule of csRuleCandidates()) {
    const result = scoreSalesBasis(lines, view, basis, today, rule);
    if (result.total === 0) return null;
    const stat = (key: DashboardPeriodKey) => {
      const item = lineStats(lines, basis, month(key).from, month(key).to, rule);
      return [item.csAmount, item.purchaseCs] as [number, number];
    };
    candidates.push({ rule: csRuleKey(rule), score: result.score, thisMonth: stat("thisMonth"), lastMonth: stat("lastMonth") });
    if (!best || result.score > best.score) best = { rule, score: result.score, total: result.total };
  }
  return { best, candidates };
}

/** 서버 기록용: 기간마다 발주오라 숫자와 DB센터 계산(이 기준) — 차이가 남으면 어느 칸이 얼마나 다른지 */
export function periodCheck(lines: DashboardSalesLine[], view: BaljuoraDashboardView, basis: SalesBasis, today: string, rule: CsRule = DEFAULT_CS_RULE) {
  const ranges = dashboardRanges(today);
  return (view.periods ?? []).map((row) => {
    const range = ranges.find((item) => item.key === row.key) as DashboardRange;
    const mine = withOfficialVouchers(ourPeriod(lines, basis, range.from, range.to, rule), row);
    return {
      key: row.key,
      official: { sales: row.sales, orders: row.orders ?? null, cs: row.cs ?? null, gross: row.gross ?? null, shipping: row.shipping ?? null, csAmount: row.csAmount ?? null, purchase: row.purchase, purchaseGross: row.purchaseGross ?? null, purchaseShipping: row.purchaseShipping ?? null, purchaseCs: row.purchaseCs ?? null, margin: row.margin },
      ours: { sales: mine.sales, orders: mine.orders, cs: mine.csLines, gross: mine.gross, shipping: mine.shipping, csAmount: mine.csAmount, purchase: mine.purchase, purchaseGross: mine.purchaseGross, purchaseShipping: mine.purchaseShipping, purchaseCs: mine.purchaseCs, margin: mine.margin }
    };
  });
}

/** 서버 기록용: 매출처·상품 TOP 줄마다 발주오라 ↔ DB센터(주문건수·실매출) — 매출처는 순번만, 상품은 이름 앞 16자 */
export function rankCheck(lines: DashboardSalesLine[], view: BaljuoraDashboardView, basis: SalesBasis, rule: CsRule = DEFAULT_CS_RULE) {
  const sellerMap = view.topSellers ? sellersBy(lines, basis, view.topSellers.period.from, view.topSellers.period.to, rule) : null;
  const productMap = view.topProducts ? productsBy(lines, basis, view.topProducts.period.from, view.topProducts.period.to, rule) : null;
  return {
    sellers: (view.topSellers?.rows ?? []).map((row, index) => {
      const mine = sellerMap?.get(nameKey(row.name));
      return { i: index + 1, official: [row.orders, row.amount], ours: mine ? [mine.orders, mine.amount] : null };
    }),
    // 상품: [주문 상품 줄 수, 실매출, 주문 수, 남은 수량, 주문 수량] — 발주오라 '주문' 숫자가 어느 것과 같은지 확인용
    products: (view.topProducts?.rows ?? []).map((row) => {
      const mine = productMap?.get(nameKey(row.name));
      return { name: row.name.slice(0, 16), official: [row.orders ?? null, row.amount], ours: mine ? [mine.lines ?? mine.orders, mine.amount, mine.distinct ?? null, mine.quantity, mine.grossQuantity ?? null] : null };
    }),
    productCount: view.topProducts && productMap ? productCountMeasure(view.topProducts.rows, productMap) : null
  };
}

export type OurLineStats = { gross: number; shipping: number; csAmount: number; csLines: number; purchaseGross: number; purchaseShipping: number; purchaseCs: number };

/**
 * 발주오라 월별 통계 칸으로 나눈 DB센터 계산: 매출(a)·매출배송비(b)·매출 취소/반품(c)·취소·반품 줄 수 · 매입(e)·매입배송비(f)·매입 취소/반품(g).
 * 환불 기준(netShipRefund)이면 전량 취소·반품된 줄의 배송비를 c·g에 넣습니다(b·f는 모든 줄의 배송비).
 */
export function lineStats(lines: DashboardSalesLine[], basis: SalesBasis, from: string, to: string, rule: CsRule = DEFAULT_CS_RULE): OurLineStats {
  const stats: OurLineStats = { gross: 0, shipping: 0, csAmount: 0, csLines: 0, purchaseGross: 0, purchaseShipping: 0, purchaseCs: 0 };
  const refund = refundsShippingOnFullCs(basis);
  const exact = basis.amount === "exact";
  for (const line of lines) {
    if (line.priorOnly || !inRange(line, from, to) || !lineCounts(line, basis)) continue;
    const returned = Math.max(0, line.quantity - line.netQuantity);
    const fullCs = !(line.netQuantity > 0);
    const unitCost = unitCostOf(line);
    stats.gross += line.quantity * line.unitPrice;
    stats.shipping += line.salesShippingFee;
    stats.csAmount += exact && hasExactCs(line) ? line.csSales : returned * line.unitPrice + (refund && fullCs ? line.salesShippingFee : 0);
    if (returned > 0) stats.csLines += 1;
    stats.purchaseGross += Math.round(line.quantity * unitCost);
    stats.purchaseShipping += line.purchaseShippingFee;
    stats.purchaseCs += exact && typeof line.csPurchase === "number" && typeof line.unitCost === "number"
      ? line.csPurchase
      : Math.round(returned * unitCost) + (refund && fullCs ? line.purchaseShippingFee : 0);
  }
  // 취소·반품 규칙: 실매출에 더한 값만큼 c가 줄어듦(실매입·g도 같음)
  for (const delta of csRuleDeltas(lines, basis, rule)) {
    if (delta.date < from || delta.date > to) continue;
    stats.csAmount -= delta.sales;
    stats.purchaseCs -= delta.purchase;
  }
  return stats;
}

/** 기간 안에서 발주오라 취소·반품 요청 금액을 읽은 줄 수(화면: '발주오라 금액 그대로' / '추정') */
export function exactCsCoverage(lines: DashboardSalesLine[], basis: SalesBasis, from: string, to: string) {
  let counted = 0;
  let exact = 0;
  for (const line of lines) {
    if (line.priorOnly || !inRange(line, from, to) || !lineCounts(line, basis)) continue;
    counted += 1;
    if (hasExactCs(line)) exact += 1;
  }
  return { lines: counted, exact };
}

export type OurPeriod = OurSummary & OurLineStats;

// 발주오라 전표(매출전표 d · 매입전표 h)는 주문 줄이 아니라 발주오라에서 직접 넣는 금액이라 DB센터가 계산할 수 없습니다
// (2026-11-30 운영 확인: 저번달 실매입·마진만 3,500원 달랐고 매입·매입 배송비·매입 취소/반품은 모두 같음 = 매입전표).
// 실매출·실매입·마진은 그 기간 발주오라 전표를 그대로 더해 견줍니다(화면에는 전표 줄이 '발주오라에서만'으로 따로 보임).
export function withOfficialVouchers<T extends { sales: number; purchase: number; margin: number }>(mine: T, row: Partial<OfficialStats>): T {
  const salesVoucher = row.voucher ?? 0;
  const purchaseVoucher = row.purchaseVoucher ?? 0;
  if (!salesVoucher && !purchaseVoucher) return mine;
  const sales = mine.sales + salesVoucher;
  const purchase = mine.purchase + purchaseVoucher;
  return { ...mine, sales, purchase, margin: sales - purchase };
}

/** 한 기간의 DB센터 계산(실매출·실매입·마진·주문건수 + 월별 통계 칸) */
export function ourPeriod(lines: DashboardSalesLine[], basis: SalesBasis, from: string, to: string, rule: CsRule = DEFAULT_CS_RULE): OurPeriod {
  return { ...summarizeLines(lines, basis, from, to, rule), ...lineStats(lines, basis, from, to, rule) };
}

// ─── 화면: 발주오라 숫자 ↔ DB센터 계산 ─────────────────────────────────────────

export type DashboardCompare = {
  periods: Array<OfficialPeriodRow & { ours: OurPeriod }>;
  sellers: Array<OfficialSeller & { ours: OurRankRow | null }>;
  // imageUrl = DB센터 상품 이미지(판매 줄의 연결 상품, 서버가 붙임 — 없으면 상자 그림)
  products: Array<OfficialProduct & { ours: OurRankRow | null; imageUrl?: string | null }>;
  // 상품별 매출 '주문' 숫자를 센 방식(발주오라와 가장 많이 같은 것)
  productCount?: ProductCountMeasure;
};

export function compareDashboard(lines: DashboardSalesLine[], view: BaljuoraDashboardView, basis: SalesBasis, today: string, rule: CsRule = DEFAULT_CS_RULE): DashboardCompare {
  const ranges = dashboardRanges(today);
  const periods = (view.periods ?? []).map((row) => {
    const range = ranges.find((item) => item.key === row.key) as DashboardRange;
    return { ...row, ours: withOfficialVouchers(ourPeriod(lines, basis, range.from, range.to, rule), row) };
  });
  const sellerMap = view.topSellers ? sellersBy(lines, basis, view.topSellers.period.from, view.topSellers.period.to, rule) : new Map<string, OurRankRow>();
  const productRanks = view.topProducts
    ? productRanksWithMeasure(view.topProducts.rows, productsBy(lines, basis, view.topProducts.period.from, view.topProducts.period.to, rule))
    : { measure: "basis" as ProductCountMeasure, map: new Map<string, OurRankRow>() };
  return {
    periods,
    sellers: (view.topSellers?.rows ?? []).map((row) => ({ ...row, ours: sellerMap.get(nameKey(row.name)) ?? null })),
    products: (view.topProducts?.rows ?? []).map((row) => ({ ...row, ours: productRanks.map.get(nameKey(row.name)) ?? null })),
    productCount: productRanks.measure
  };
}

/** 응답 구조(칸 이름·형식만, 값 없음) — 서버 기록용 */
export function dashboardShape(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return value.length === 0 ? "array(0)" : ["array", dashboardShape(value[0], depth + 1)];
  if (isRecord(value)) {
    if (depth > 3) return "object";
    const shape: Record<string, unknown> = {};
    for (const key of Object.keys(value).slice(0, 60)) shape[key] = dashboardShape(value[key], depth + 1);
    return shape;
  }
  return value === null ? "null" : typeof value;
}
