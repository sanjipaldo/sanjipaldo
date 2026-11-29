/**
 * 최근 주문 목록(2026-11-29 관리자 요청 "최근 7일간 주문 현황 버튼을 누르면 어떤 상품이 어떻게 배송되고 있고, 누구한테 가고 있는지 —
 * 날짜·상품을 탭으로"): 주문 동기화로 받은 주문 상품 줄(`baljuora_sales_lines`)을 발주오라 주문 관리처럼 상태별로 보여 줍니다.
 * 받는 사람 이름·연락처·주소·송장번호는 DB센터에 저장하지 않아(개인 정보) '누구한테'는 주문한 매출처(셀러)로 보여 줍니다. 읽기만 합니다.
 * 상태별 숫자는 운영 홈·판매 현황 '최근 7일간 주문 현황'(recentOrderStatus)과 같은 규칙입니다 — 취소·반품 처리가 있어도 줄의 상태대로 셈.
 */
import { and, asc, desc, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { ORDER_STATUS_LABELS, ORDER_STATUS_ORDER, orderLineHasCs, orderStatusBucket } from "@repo/shared/baljuora-sales";
import { orderNumberOf } from "@repo/shared/supplier-invoice";
import { addDays, seoulDateKey } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSalesLines, products } from "../db/schema";
import { isMissingSalesTable } from "./baljuora-sales";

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
  status: SalesOrderTab;
  q: string;
  counts: Record<SalesOrderTab, number>;
  total: number;
  page: number;
  size: number;
  pages: number;
  items: SalesOrderItem[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

const L = baljuoraSalesLines;
const statusText = sql<string>`lower(trim(coalesce(${L.status}, '')))`;
const KNOWN = [...ORDER_STATUS_ORDER] as string[];
const CANCELLED = ["cancelled", "canceled"];

function tabWhere(tab: SalesOrderTab): SQL | undefined {
  const list = (values: string[]) => sql.join(values.map((value) => sql`${value}`), sql`, `);
  if (tab === "all") return sql`${statusText} NOT IN (${list(["deleted", ...CANCELLED])})`;
  if (tab === "cancelled") return sql`${statusText} IN (${list(CANCELLED)})`;
  if (tab === "cs") return sql`${statusText} <> 'deleted' AND (${statusText} IN (${list(CANCELLED)}) OR (${L.quantity} > 0 AND ${L.netQuantity} < ${L.quantity}))`;
  if (tab === "other") return sql`${statusText} NOT IN (${list(["deleted", ...CANCELLED, ...KNOWN])})`;
  return sql`${statusText} = ${tab}`;
}

function searchWhere(q: string): SQL | undefined {
  if (!q) return undefined;
  const haystack = sql`lower(coalesce(${L.productName}, '') || ' ' || coalesce(${L.sellerName}, '') || ' ' || coalesce(${L.supplierName}, '') || ' ' || coalesce(${L.productCode}, ''))`;
  return sql`instr(${haystack}, ${q.toLowerCase()}) > 0`;
}

export function parseSalesOrderQuery(input: { status?: string | null; from?: string | null; to?: string | null; q?: string | null; page?: string | null; size?: string | null }) {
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
  return { status, from, to, page, size, q };
}

/** 기간 안 주문 상품 줄 목록(상태 탭·검색·쪽 나누기) + 탭마다 줄 수 */
export async function listSalesOrders(input: ReturnType<typeof parseSalesOrderQuery>): Promise<SalesOrderList> {
  try {
    const db = getDb();
    const range = and(gte(L.saleDate, input.from), lte(L.saleDate, input.to), searchWhere(input.q));
    const grouped = await db.select({
      status: statusText,
      lines: sql<number>`count(*)`,
      cs: sql<number>`sum(case when ${L.quantity} > 0 and ${L.netQuantity} < ${L.quantity} then 1 else 0 end)`
    }).from(L).where(range).groupBy(statusText);
    const counts = Object.fromEntries(SALES_ORDER_TABS.map((tab) => [tab, 0])) as Record<SalesOrderTab, number>;
    for (const row of grouped) {
      const bucket = orderStatusBucket(row.status);
      if (!bucket) continue;
      const lines = Number(row.lines ?? 0);
      counts[bucket] += lines;
      if (bucket !== "cancelled") counts.all += lines;
      counts.cs += bucket === "cancelled" ? lines : Number(row.cs ?? 0);
    }
    const total = counts[input.status];
    const pages = Math.max(1, Math.ceil(total / input.size));
    const page = Math.min(input.page, pages);
    const rows = total === 0 ? [] : await db.select({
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
    }).from(L).where(and(range, tabWhere(input.status)))
      .orderBy(desc(L.orderedAt), desc(L.saleDate), asc(L.id))
      .limit(input.size).offset((page - 1) * input.size);
    const productIds = [...new Set(rows.map((row) => row.productId).filter((id): id is string => Boolean(id)))];
    const images = productIds.length > 0 ? await db.select({ id: products.id, imageUrl: products.imageUrl }).from(products).where(inArray(products.id, productIds)) : [];
    const imageById = new Map(images.map((row) => [row.id, row.imageUrl]));
    const items = rows.map((row): SalesOrderItem => {
      const quantity = Number(row.quantity ?? 0);
      const netQuantity = Number(row.netQuantity ?? 0);
      const bucket = orderStatusBucket(row.status) ?? "other";
      const cancelled = bucket === "cancelled";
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
        csQuantity: cancelled ? quantity : orderLineHasCs(row.status, quantity, netQuantity) ? Math.max(0, quantity - netQuantity) : 0,
        unitPrice: Number(row.unitPrice ?? 0),
        amount: Number(row.amount ?? 0),
        salesShippingFee: Number(row.salesShippingFee ?? 0)
      };
    });
    return { from: input.from, to: input.to, status: input.status, q: input.q, counts, total, page, size: input.size, pages, items };
  } catch (error) {
    if (isMissingSalesTable(error)) throw new DatabaseError("DATABASE_QUERY_FAILED", "DB 업데이트(036 판매·매출처 표)가 아직 적용되지 않았습니다. 운영 배포 후 사용할 수 있어요.", 503);
    throw error;
  }
}
