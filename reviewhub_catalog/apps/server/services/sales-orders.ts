/**
 * 최근 주문 목록(2026-11-29 관리자 요청 "최근 7일간 주문 현황 버튼을 누르면 어떤 상품이 어떻게 배송되고 있고, 누구한테 가고 있는지 —
 * 날짜·상품을 탭으로"): 주문 동기화로 받은 주문 상품 줄(`baljuora_sales_lines`)을 발주오라 주문 관리처럼 상태별로 보여 줍니다.
 * 받는 사람 이름·연락처·주소·송장번호는 DB센터에 저장하지 않아(개인 정보) '누구한테'는 주문한 매출처(셀러)로 보여 줍니다. 읽기만 합니다.
 * 상태별 숫자는 운영 홈·판매 현황 '최근 7일간 주문 현황'(recentOrderStatus)과 같은 규칙입니다 — 취소·반품 처리가 있어도 줄의 상태대로 세고,
 * 2026-11-29 3차부터 전량 취소된 줄은 발주오라처럼 주문의 상태로 셉니다(셀 상태 규칙은 주문 동기화 때 발주오라 숫자로 고른 것 — getRecentRule).
 * 그래서 같은 주문의 다른 상품을 따라 셀 줄을 알려면 검색과 상관없이 기간 안 줄을 모두 보고, 탭·검색·쪽 나누기는 그다음에 합니다.
 *
 * 2026-12-08 관리자 요청("최근 7일간 주문 현황을 누르면 팝업 대신 아래로 펼쳐지게 · 공급사 버전도 — 공급사는 자기네가 공급한 상품의 판매 내용만"):
 * 공급사 센터도 같은 규칙으로 셉니다(listSupplierOrders · supplierRecentOrders). 셀 상태는 기간 안 모든 줄로 정하고(같은 주문의 다른 공급사 상품을
 * 따라가는 규칙이 운영 홈 숫자와 같게) 그다음 **로그인한 공급사 이름(매입처)으로 서버가 거릅니다** — 공급사 화면은 이름을 보내지 않습니다.
 * 공급사에게는 매출처(셀러) 이름·두고푸드가 받은 배송비를 보내지 않고, 금액은 정산 방식대로(판매수수료 = 판매 단가 × 남은 수량,
 * 일반 도매 = 공급가(원가) × 남은 수량 — 두고푸드 판매가는 보내지 않음), 배송비는 공급사 매입 배송비입니다.
 */
import { and, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { ORDER_STATUS_LABELS, ORDER_STATUS_ORDER, csHasDoneCancel, effectiveOrderStatuses, inRecentWindow, orderLineHasCs, orderStatusBucket } from "@repo/shared/baljuora-sales";
import { orderNumberOf } from "@repo/shared/supplier-invoice";
import { addDays, seoulDateKey, type SupplierSettlementType } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSalesLines, products } from "../db/schema";
import { getSalesSyncState, isMissingSalesTable } from "./baljuora-sales";
import { recentRangeOf } from "./recent-orders";
import { getRecentRule, getRecentSettings } from "./sales-basis";
import { salesCsColumnsReady } from "./sales-line-columns";
import { settlementStartDate } from "./supplier-settlement";

export const SALES_ORDER_TABS = ["all", ...ORDER_STATUS_ORDER, "cancelled", "cs", "other"] as const;
export type SalesOrderTab = (typeof SALES_ORDER_TABS)[number];

export type SalesOrderItem = {
  id: string;
  orderNumber: string;
  saleDate: string;
  orderedAt: string | null;
  status: string | null;
  statusKey: string;
  statusLabel: string;
  productName: string;
  productCode: string | null;
  productId: string | null;
  imageUrl: string | null;
  sellerName: string | null;
  supplierName: string | null;
  quantity: number;
  netQuantity: number;
  // 취소·반품 처리된 수량(상태가 취소면 주문 수량 전부)
  csQuantity: number;
  unitPrice: number;
  // 공급가 × 남은 수량
  amount: number;
  salesShippingFee: number;
};

export type SalesOrderList = {
  from: string;
  to: string;
  // 주문 시각 시작(발주오라 '최근 7일'이 시각으로 정해질 때 — 2026-11-29 4차)
  since: string | null;
  status: SalesOrderTab;
  q: string;
  counts: Record<SalesOrderTab, number>;
  total: number;
  page: number;
  size: number;
  pages: number;
  items: SalesOrderItem[];
};

/** 공급사 센터 주문 한 줄(2026-12-08): 매출처(셀러)·공급사 이름·두고푸드가 받은 배송비 없음, 금액은 정산 방식대로 */
export type SupplierOrderItem = {
  id: string;
  orderNumber: string;
  saleDate: string;
  orderedAt: string | null;
  statusKey: string;
  statusLabel: string;
  productName: string;
  imageUrl: string | null;
  quantity: number;
  netQuantity: number;
  csQuantity: number;
  // 판매수수료 = 판매 단가 · 일반 도매 = 공급가(원가, 모르면 null)
  unitPrice: number | null;
  // 단가 × 남은 수량(일반 도매인데 공급가를 모르면 null)
  amount: number | null;
  // 공급사 매입 배송비(주문에 붙은 그대로)
  shippingFee: number;
};

export type SupplierOrderList = Omit<SalesOrderList, "items"> & { type: SupplierSettlementType; items: SupplierOrderItem[] };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

const L = baljuoraSalesLines;

type LightLine = { id: string; orderId: string | null; saleDate: string; orderedAt: string | null; status: string | null; orderStatus: string | null; supplierName: string | null; quantity: number; netQuantity: number; csCancel: boolean | null };
type Bucket = ReturnType<typeof orderStatusBucket>;

/** 이 줄이 탭에 들어가는지(bucket = 셀 상태 칸, 취소·반품 처리는 줄 자체의 상태·수량으로) */
function inTab(tab: SalesOrderTab, bucket: Bucket, line: Pick<LightLine, "status" | "quantity" | "netQuantity">) {
  if (!bucket) return false;
  if (tab === "all") return bucket !== "cancelled";
  if (tab === "cs") return bucket === "cancelled" || orderLineHasCs(line.status, line.quantity, line.netQuantity);
  return bucket === tab;
}

/** 검색: 관리자 = 상품명·매출처·공급사·상품코드 · 공급사 센터 = 상품명·상품코드(매출처 이름으로는 찾지 않음) */
function searchWhere(q: string, productOnly = false): SQL | undefined {
  if (!q) return undefined;
  const haystack = productOnly
    ? sql`lower(coalesce(${L.productName}, '') || ' ' || coalesce(${L.productCode}, ''))`
    : sql`lower(coalesce(${L.productName}, '') || ' ' || coalesce(${L.sellerName}, '') || ' ' || coalesce(${L.supplierName}, '') || ' ' || coalesce(${L.productCode}, ''))`;
  return sql`instr(${haystack}, ${q.toLowerCase()}) > 0`;
}

export function parseSalesOrderQuery(input: { status?: string | null; from?: string | null; to?: string | null; since?: string | null; q?: string | null; page?: string | null; size?: string | null }) {
  const status = (SALES_ORDER_TABS as readonly string[]).includes(String(input.status ?? "all")) ? (String(input.status ?? "all") as SalesOrderTab) : null;
  if (!status) throw new DatabaseError("DATABASE_QUERY_FAILED", "주문 상태를 확인해 주세요.", 400);
  const today = seoulDateKey();
  const to = input.to ? String(input.to) : today;
  const from = input.from ? String(input.from) : addDays(to, -6);
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw new DatabaseError("DATABASE_QUERY_FAILED", "기간을 확인해 주세요.", 400);
  if (addDays(from, MAX_DAYS) < to) throw new DatabaseError("DATABASE_QUERY_FAILED", "기간은 1년 안으로 골라 주세요.", 400);
  const page = Math.max(1, Math.floor(Number(input.page ?? 1)) || 1);
  const size = Math.min(100, Math.max(5, Math.floor(Number(input.size ?? 20)) || 20));
  const q = String(input.q ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const sinceTime = input.since ? Date.parse(String(input.since)) : NaN;
  if (input.since && !Number.isFinite(sinceTime)) throw new DatabaseError("DATABASE_QUERY_FAILED", "기간을 확인해 주세요.", 400);
  const since = Number.isFinite(sinceTime) ? new Date(sinceTime).toISOString() : null;
  return { status, from, to, since, page, size, q };
}
export type SalesOrderQuery = ReturnType<typeof parseSalesOrderQuery>;

type Selection = { counts: Record<SalesOrderTab, number>; total: number; page: number; pages: number; pageIds: string[]; bucketOf: Map<string, Bucket> };

/**
 * 기간 안 줄을 셀 상태로 나누고 탭마다 센 뒤, 고른 탭·검색·쪽에 맞는 줄 id를 고릅니다.
 * supplierName을 주면(공급사 센터) 셀 상태는 기간 안 모든 줄로 정한 다음 그 공급사 줄만 남깁니다.
 */
async function selectOrderLines(input: SalesOrderQuery, scope: { supplierName?: string } = {}): Promise<Selection> {
  const db = getDb();
  const range = and(gte(L.saleDate, input.from), lte(L.saleDate, input.to));
  const lightFields = { id: L.id, orderId: L.orderId, saleDate: L.saleDate, orderedAt: L.orderedAt, status: L.status, supplierName: L.supplierName, quantity: L.quantity, netQuantity: L.netQuantity };
  const [withCs, rule] = await Promise.all([salesCsColumnsReady(), getRecentRule()]);
  const lightRows = withCs
    ? (await db.select({ ...lightFields, orderStatus: L.orderStatus, csJson: L.csJson }).from(L).where(range)).map(({ csJson, ...row }) => ({ ...row, csCancel: csHasDoneCancel(csJson) }))
    : (await db.select(lightFields).from(L).where(range)).map((row) => ({ ...row, orderStatus: null as string | null, csCancel: null as boolean | null }));
  const window = { from: input.from, to: input.to, since: input.since };
  const lines: LightLine[] = lightRows.map((row) => ({ ...row, quantity: Number(row.quantity ?? 0), netQuantity: Number(row.netQuantity ?? 0) })).filter((line) => inRecentWindow(line, window));
  const statusOf = effectiveOrderStatuses(lines, rule);
  const supplier = scope.supplierName === undefined ? null : scope.supplierName.trim();
  const productOnly = supplier !== null;
  const matched = input.q ? new Set((await db.select({ id: L.id }).from(L).where(and(range, searchWhere(input.q, productOnly)))).map((row) => row.id)) : null;
  const counts = Object.fromEntries(SALES_ORDER_TABS.map((tab) => [tab, 0])) as Record<SalesOrderTab, number>;
  const bucketOf = new Map<string, Bucket>();
  const selected: LightLine[] = [];
  for (const line of lines) {
    if (supplier !== null && String(line.supplierName ?? "").trim() !== supplier) continue;
    if (matched && !matched.has(line.id)) continue;
    const bucket = orderStatusBucket(statusOf.get(line.id) ?? line.status);
    bucketOf.set(line.id, bucket);
    if (!bucket) continue;
    for (const tab of SALES_ORDER_TABS) if (inTab(tab, bucket, line)) counts[tab] += 1;
    if (inTab(input.status, bucket, line)) selected.push(line);
  }
  const total = counts[input.status];
  const pages = Math.max(1, Math.ceil(total / input.size));
  const page = Math.min(input.page, pages);
  // 주문 시각 늦은 순(같으면 주문일 늦은 순 → 줄 id)
  selected.sort((a, b) => (b.orderedAt ?? "").localeCompare(a.orderedAt ?? "") || b.saleDate.localeCompare(a.saleDate) || a.id.localeCompare(b.id));
  const pageIds = selected.slice((page - 1) * input.size, page * input.size).map((line) => line.id);
  return { counts, total, page, pages, pageIds, bucketOf };
}

/** 취소·반품 처리된 수량(셀 상태가 취소거나 줄 상태가 취소면 주문 수량 전부) */
function csQuantityOf(bucket: string, status: string | null, quantity: number, netQuantity: number) {
  if (bucket === "cancelled" || orderStatusBucket(status) === "cancelled") return quantity;
  return orderLineHasCs(status, quantity, netQuantity) ? Math.max(0, quantity - netQuantity) : 0;
}

function missingTable(error: unknown): never {
  if (isMissingSalesTable(error)) throw new DatabaseError("DATABASE_QUERY_FAILED", "DB 업데이트(036 판매·매출처 표)가 아직 적용되지 않았습니다. 운영 배포 후 사용할 수 있어요.", 503);
  throw error;
}

/** 기간 안 주문 상품 줄 목록(상태 탭·검색·쪽 나누기) + 탭마다 줄 수 */
export async function listSalesOrders(input: SalesOrderQuery): Promise<SalesOrderList> {
  try {
    const db = getDb();
    const { counts, total, page, pages, pageIds, bucketOf } = await selectOrderLines(input);
    const fetched = pageIds.length === 0 ? [] : await db.select({
      id: L.id,
      orderId: L.orderId,
      saleDate: L.saleDate,
      orderedAt: L.orderedAt,
      status: L.status,
      productName: L.productName,
      productCode: L.productCode,
      productId: L.productId,
      sellerName: L.sellerName,
      supplierName: L.supplierName,
      quantity: L.quantity,
      netQuantity: L.netQuantity,
      unitPrice: L.unitPrice,
      amount: L.amount,
      salesShippingFee: L.salesShippingFee
    }).from(L).where(inArray(L.id, pageIds));
    const byId = new Map(fetched.map((row) => [row.id, row]));
    const rows = pageIds.map((id) => byId.get(id)).filter((row): row is (typeof fetched)[number] => Boolean(row));
    const productIds = [...new Set(rows.map((row) => row.productId).filter((id): id is string => Boolean(id)))];
    const images = productIds.length > 0 ? await db.select({ id: products.id, imageUrl: products.imageUrl }).from(products).where(inArray(products.id, productIds)) : [];
    const imageById = new Map(images.map((row) => [row.id, row.imageUrl]));
    const items = rows.map((row): SalesOrderItem => {
      const quantity = Number(row.quantity ?? 0);
      const netQuantity = Number(row.netQuantity ?? 0);
      const bucket = bucketOf.get(row.id) ?? orderStatusBucket(row.status) ?? "other";
      return {
        id: row.id,
        orderNumber: orderNumberOf(row.orderId ?? row.id),
        saleDate: row.saleDate,
        orderedAt: row.orderedAt,
        status: row.status,
        statusKey: bucket,
        statusLabel: ORDER_STATUS_LABELS[bucket],
        productName: row.productName,
        productCode: row.productCode,
        productId: row.productId,
        imageUrl: row.productId ? imageById.get(row.productId) ?? null : null,
        sellerName: row.sellerName,
        supplierName: row.supplierName,
        quantity,
        netQuantity,
        csQuantity: csQuantityOf(bucket, row.status, quantity, netQuantity),
        unitPrice: Number(row.unitPrice ?? 0),
        amount: Number(row.amount ?? 0),
        salesShippingFee: Number(row.salesShippingFee ?? 0)
      };
    });
    return { from: input.from, to: input.to, since: input.since, status: input.status, q: input.q, counts, total, page, size: input.size, pages, items };
  } catch (error) {
    return missingTable(error);
  }
}

/** 공급사 센터에 보이는 첫날(정산 시작일 — 그 앞 주문은 공급사 화면에 보이지 않음, supplier-portal 판매·정산과 같음) */
function supplierQuery(input: SalesOrderQuery): SalesOrderQuery | null {
  const start = settlementStartDate();
  if (input.to < start) return null;
  return input.from < start ? { ...input, from: start } : input;
}

function emptyCounts() {
  return Object.fromEntries(SALES_ORDER_TABS.map((tab) => [tab, 0])) as Record<SalesOrderTab, number>;
}

/** 공급사 센터 주문 목록(자기 공급사 줄만 — supplier.name은 서버가 로그인한 공급사 계정으로 정함) */
export async function listSupplierOrders(input: SalesOrderQuery, supplier: { name: string; type: SupplierSettlementType }): Promise<SupplierOrderList> {
  try {
    const query = supplierQuery(input);
    if (!query) return { from: input.from, to: input.to, since: input.since, status: input.status, q: input.q, counts: emptyCounts(), total: 0, page: 1, size: input.size, pages: 1, type: supplier.type, items: [] };
    const db = getDb();
    const { counts, total, page, pages, pageIds, bucketOf } = await selectOrderLines(query, { supplierName: supplier.name });
    const wholesale = supplier.type === "wholesale";
    const fetched = pageIds.length === 0 ? [] : await db.select({
      id: L.id,
      orderId: L.orderId,
      saleDate: L.saleDate,
      orderedAt: L.orderedAt,
      status: L.status,
      productName: L.productName,
      imageUrl: products.imageUrl,
      quantity: L.quantity,
      netQuantity: L.netQuantity,
      unitPrice: L.unitPrice,
      // 공급가(원가): 주문에 적힌 매입원가 → 없으면 상품 원가(정산 장부와 같은 규칙)
      unitCost: sql<number | null>`coalesce(nullif(${L.unitCost}, 0), nullif(${products.costPrice}, 0))`,
      purchaseShippingFee: L.purchaseShippingFee
    }).from(L).leftJoin(products, eq(products.id, L.productId)).where(inArray(L.id, pageIds));
    const byId = new Map(fetched.map((row) => [row.id, row]));
    const items = pageIds.map((id) => byId.get(id)).filter((row): row is (typeof fetched)[number] => Boolean(row)).map((row): SupplierOrderItem => {
      const quantity = Number(row.quantity ?? 0);
      const netQuantity = Number(row.netQuantity ?? 0);
      const bucket = bucketOf.get(row.id) ?? orderStatusBucket(row.status) ?? "other";
      const cost = row.unitCost === null || row.unitCost === undefined ? null : Number(row.unitCost);
      const unitPrice = wholesale ? cost : Number(row.unitPrice ?? 0);
      return {
        id: row.id,
        orderNumber: orderNumberOf(row.orderId ?? row.id),
        saleDate: row.saleDate,
        orderedAt: row.orderedAt,
        statusKey: bucket,
        statusLabel: ORDER_STATUS_LABELS[bucket],
        productName: row.productName,
        imageUrl: row.imageUrl ?? null,
        quantity,
        netQuantity,
        csQuantity: csQuantityOf(bucket, row.status, quantity, netQuantity),
        unitPrice,
        amount: unitPrice === null ? (netQuantity > 0 ? null : 0) : unitPrice * netQuantity,
        shippingFee: Number(row.purchaseShippingFee ?? 0)
      };
    });
    return { from: query.from, to: query.to, since: query.since, status: query.status, q: query.q, counts, total, page, size: query.size, pages, type: supplier.type, items };
  } catch (error) {
    return missingTable(error);
  }
}

export type SupplierRecentOrders = {
  from: string;
  to: string;
  since: string | null;
  // 탭마다 줄 수(all = 취소를 뺀 전체주문 · cs = 취소·반품 처리된 줄)
  counts: Record<SalesOrderTab, number>;
  // 두고푸드가 주문을 마지막으로 불러온 때(이 숫자의 기준 시각)
  syncedAt: string | null;
};

/** 공급사 센터 '최근 7일간 주문 현황' 숫자(운영 홈과 같은 기간 규칙·셀 상태 규칙, 자기 공급사 줄만) */
export async function supplierRecentOrders(supplierName: string, now: Date = new Date()): Promise<SupplierRecentOrders> {
  try {
    const [settings, sync] = await Promise.all([getRecentSettings(), getSalesSyncState().catch(() => null)]);
    const range = recentRangeOf(settings.window, now);
    const query = supplierQuery({ status: "all", from: range.from, to: range.to, since: range.since, page: 1, size: 5, q: "" });
    const counts = query ? (await selectOrderLines(query, { supplierName })).counts : emptyCounts();
    return { from: query?.from ?? range.from, to: range.to, since: range.since, counts, syncedAt: sync?.at ?? null };
  } catch (error) {
    return missingTable(error);
  }
}
