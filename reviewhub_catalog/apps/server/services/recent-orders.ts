/**
 * 최근 7일 주문 현황(DB센터 계산) — 운영 홈·판매 현황 '발주오라 대시보드' 칸 · 주문 동기화 요약 · 최근 주문 목록 팝업이 같이 씁니다.
 *
 * 2026-11-29 3차(관리자 신고 "발주오라 주문대기 6·주문접수 2·배송완료 89 · DB센터 9·12·77, 전체 127 · 128"): 차이 13줄이 그 기간의
 * 취소 처리 13건과 같았습니다. 발주오라는 전량 취소된 상품 줄을 그 줄의 멈춘 상태(주문대기·주문접수)가 아니라 주문의 상태로 셉니다.
 * 셀 상태 규칙(@repo/shared/baljuora-sales `effectiveOrderStatuses`)은 주문 동기화 때 발주오라 숫자와 가장 많이 맞는 것을 고릅니다(sales-basis).
 *
 * 2026-11-29 4차: 그 뒤에도 발주오라 배송완료가 12줄 많아 '최근 7일'의 시작(기간 후보 RecentWindowKind — 오늘 포함 7일·8일·UTC 0시·7×24시간)도
 * 같은 때 함께 고릅니다. 기간이 주문 시각(since)으로 정해지면 주문 시각이 그 뒤인 줄만 셉니다.
 */
import { and, gte, lte } from "drizzle-orm";
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_ORDER,
  csHasDoneCancel,
  effectiveOrderStatuses,
  inRecentWindow,
  orderLineHasCs,
  orderStatusBucket,
  recentWindowOf,
  type RecentStatusLine,
  type RecentStatusRule,
  type RecentWindowKind
} from "@repo/shared/baljuora-sales";
import { addDays } from "@repo/shared/supplier-portal";
import { getDb } from "../_core/db";
import { baljuoraSalesLines } from "../db/schema";
import { salesCsColumnsReady } from "./sales-line-columns";

export type RecentOrderStatus = {
  from: string;
  to: string;
  // 상태가 취소인 줄을 뺀 주문 상품 줄 수(발주오라 대시보드 '전체주문')
  total: number;
  orders: number;
  // 취소로 센 줄(상태가 취소 · 규칙 "cs"/"order"면 주문 전체가 취소된 줄)
  cancelled: number;
  // 취소·반품 처리가 있는 줄(상태 취소 포함)
  csLines: number;
  byStatus: Array<{ status: string; label: string; lines: number }>;
  // 셀 상태 규칙(cs = 전량 취소 줄은 주문 상태로 · hide = 전량 취소·반품 줄 뺌 · order = 모든 줄 주문 상태 · item = 줄 상태 그대로)
  rule: RecentStatusRule;
  // 기간 후보와 주문 시각 시작(있으면 주문 시각이 그 뒤인 줄만)
  window?: RecentWindowKind;
  since?: string | null;
};

export type RecentWindowRange = { from: string; to: string; since: string | null };

/** 최근 N일(오늘 포함, 주문일 한국 날짜) */
export function recentWindow(days: number, today: string): RecentWindowRange {
  return { from: addDays(today, -(Math.max(1, days) - 1)), to: today, since: null };
}

/** 기간 후보의 범위(at = 발주오라 숫자를 읽은 때 — 오늘 날짜가 정해진 기록이면 그날 기준) */
export function recentRangeOf(kind: RecentWindowKind, at: Date | string | number, days = 7): RecentWindowRange {
  return recentWindowOf(kind, at, days);
}

export type RecentLine = RecentStatusLine & { saleDate: string; orderedAt: string | null };

/** 기간 안 주문 상품 줄(상태·수량·주문·주문 시각 — 039 칸이 있으면 주문 상태·완료된 취소 요청 여부도) */
export async function loadRecentLines(from: string, to: string): Promise<RecentLine[]> {
  const L = baljuoraSalesLines;
  const fields = { id: L.id, orderId: L.orderId, saleDate: L.saleDate, orderedAt: L.orderedAt, status: L.status, quantity: L.quantity, netQuantity: L.netQuantity };
  const where = and(gte(L.saleDate, from), lte(L.saleDate, to));
  const db = getDb();
  const rows = await salesCsColumnsReady()
    ? (await db.select({ ...fields, orderStatus: L.orderStatus, csJson: L.csJson }).from(L).where(where)).map(({ csJson, ...row }) => ({ ...row, csCancel: csHasDoneCancel(csJson) }))
    : (await db.select(fields).from(L).where(where)).map((row) => ({ ...row, orderStatus: null as string | null, csCancel: null as boolean | null }));
  return rows.map((row) => ({ ...row, quantity: Number(row.quantity ?? 0), netQuantity: Number(row.netQuantity ?? 0) }));
}

/** 줄을 발주오라 주문 관리 탭처럼 상태별로 셉니다(셀 상태 = 규칙에 따라, since가 있으면 주문 시각이 그 뒤인 줄만). */
export function countRecentOrders(all: RecentLine[], rule: RecentStatusRule, range: RecentWindowRange, window?: RecentWindowKind): RecentOrderStatus {
  const { from, to, since } = range;
  const lines = all.filter((line) => inRecentWindow(line, range));
  const statusOf = effectiveOrderStatuses(lines, rule);
  const counts = new Map<string, number>();
  const orders = new Set<string>();
  let csLines = 0;
  for (const line of lines) {
    const bucket = orderStatusBucket(statusOf.get(line.id) ?? line.status);
    if (!bucket) continue;
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    if (orderLineHasCs(line.status, line.quantity, line.netQuantity)) csLines += 1;
    if (bucket !== "cancelled") orders.add(line.orderId ?? line.id);
  }
  const keys = [...ORDER_STATUS_ORDER, ...(counts.get("other") ? ["other" as const] : [])];
  const byStatus = keys.map((status) => ({ status, label: ORDER_STATUS_LABELS[status], lines: counts.get(status) ?? 0 }));
  return { from, to, total: byStatus.reduce((sum, item) => sum + item.lines, 0), orders: orders.size, cancelled: counts.get("cancelled") ?? 0, csLines, byStatus, rule, ...(window ? { window } : {}), since };
}

// 발주오라 '최근 7일간 주문 현황'에서 DB센터와 맞춰 보는 칸(전체주문 + 상태 6칸, 취소·반품·교환 접수는 비교 안 함)
export const RECENT_FLOW_KEYS = ["total", ...ORDER_STATUS_ORDER] as const;

/** 발주오라 숫자와 같은 칸 수 */
export function recentMatchScore(official: Array<{ key: string; count: number }>, ours: RecentOrderStatus) {
  const oursByKey = new Map<string, number>(ours.byStatus.map((item) => [item.status, item.lines]));
  oursByKey.set("total", ours.total);
  let score = 0;
  let total = 0;
  for (const item of official) {
    if (!(RECENT_FLOW_KEYS as readonly string[]).includes(item.key)) continue;
    total += 1;
    if (oursByKey.get(item.key) === item.count) score += 1;
  }
  return { score, total };
}
