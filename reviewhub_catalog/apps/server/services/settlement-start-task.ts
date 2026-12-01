// 정산 시작일 정리(운영 배포 때 1회, 2026-12-01 관리자 요청 "10월 작업꺼는 DB를 없애주고, 정산 첫 시작은 2026년 11월부터 —
// 10월·9월…1월은 안 보이게"): 정산 시작일(2026-11-01) 전에 끝나는 정산 기간의 기록을 지웁니다.
//  - supplier_settlements: 지급(주 "w:" · 월 "YYYY-MM" · 매일 "d:")·판매 수수료("fee:")·수수료 세금계산서("inv:") 상태·메모
//  - baljuora_sync_store: 입금 기록 "supplier_paid:<기록 열쇠>|<공급사>" · 물품 대금 세금계산서 "supplier_goods_invoice:<기록 열쇠>|<공급사>"
// 11월 1일이 든 주(10.26~11.1, "w:2026-10-26")는 11월 판매분이 들어 있어 지우지 않습니다.
// 발주오라 판매 줄(baljuora_sales_lines)은 지우지 않습니다 — 10월에 주문해 11월에 취소·반품한 금액이 11월 정산에 들어가야 하고
// (발주오라 매입처관리대장과 같게), 판매 현황에서도 씁니다. 정산 화면은 판매 줄이 있어도 11월 1일 전 기록을 보여 주지 않습니다.
// 서버 기록에는 지운 수와 기간 열쇠만 남깁니다(공급사 이름·금액·메모 없음).
import { inArray, like, or } from "drizzle-orm";
import { SUPPLIER_GOODS_INVOICE_KEY_PREFIX, SUPPLIER_PAID_KEY_PREFIX, SETTLEMENT_START_DATE, addDays, monthRange } from "@repo/shared/supplier-portal";
import { getDb } from "../_core/db";
import { baljuoraSyncStore, supplierSettlements } from "../db/schema";

/** 정산 기록 열쇠가 정산 시작일 전에 끝나는 기간인지(주 = 월요일 + 6일, 매일 = 그날, 월·수수료·세금계산서 = 그 달 말일) */
export function recordKeyBeforeStart(key: string, start = SETTLEMENT_START_DATE) {
  const week = /^w:(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (week) return addDays(week[1], 6) < start;
  const day = /^d:(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (day) return day[1] < start;
  const month = /^(?:fee:|inv:)?(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(key);
  if (month) return monthRange(month[1]).end < start;
  return false;
}

function storeRecordKey(storeKey: string) {
  const prefix = storeKey.startsWith(SUPPLIER_PAID_KEY_PREFIX) ? SUPPLIER_PAID_KEY_PREFIX : storeKey.startsWith(SUPPLIER_GOODS_INVOICE_KEY_PREFIX) ? SUPPLIER_GOODS_INVOICE_KEY_PREFIX : null;
  if (!prefix) return null;
  const rest = storeKey.slice(prefix.length);
  const cut = rest.indexOf("|");
  return cut < 0 ? null : rest.slice(0, cut);
}

function chunk<T>(items: T[], size: number) {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += size) parts.push(items.slice(index, index + size));
  return parts;
}

/** 정산 시작일 전 정산 기록 지우기 — { records, paid, goodsInvoices, periods } */
export async function runSettlementStartCleanup(start = SETTLEMENT_START_DATE) {
  const db = getDb();
  const records = await db.select({ id: supplierSettlements.id, month: supplierSettlements.month }).from(supplierSettlements);
  const oldRecords = records.filter((row) => recordKeyBeforeStart(row.month, start));
  for (const part of chunk(oldRecords.map((row) => row.id), 200)) await db.delete(supplierSettlements).where(inArray(supplierSettlements.id, part));
  const storeRows = await db.select({ key: baljuoraSyncStore.key }).from(baljuoraSyncStore)
    .where(or(like(baljuoraSyncStore.key, `${SUPPLIER_PAID_KEY_PREFIX}%`), like(baljuoraSyncStore.key, `${SUPPLIER_GOODS_INVOICE_KEY_PREFIX}%`)));
  const oldStore = storeRows.filter((row) => {
    const recordKey = storeRecordKey(row.key);
    return recordKey !== null && recordKeyBeforeStart(recordKey, start);
  });
  for (const part of chunk(oldStore.map((row) => row.key), 200)) await db.delete(baljuoraSyncStore).where(inArray(baljuoraSyncStore.key, part));
  const periods = [...new Set([...oldRecords.map((row) => row.month), ...oldStore.map((row) => storeRecordKey(row.key) ?? "")].filter(Boolean))].sort();
  const result = {
    start,
    records: oldRecords.length,
    paid: oldStore.filter((row) => row.key.startsWith(SUPPLIER_PAID_KEY_PREFIX)).length,
    goodsInvoices: oldStore.filter((row) => row.key.startsWith(SUPPLIER_GOODS_INVOICE_KEY_PREFIX)).length,
    periods: periods.slice(0, 60)
  };
  console.info(`[settlement-start] deleted ${JSON.stringify(result)}`);
  return result;
}
