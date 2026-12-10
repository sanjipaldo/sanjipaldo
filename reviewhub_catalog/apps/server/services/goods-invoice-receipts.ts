// 물품 대금 세금계산서 받기(2026-12-10 관리자 요청 "두고홀딩스가 매입처(공급사)에 돈을 보내면 매입처가 우리에게 세금계산서를 발행해 줌 —
// 우리가 돈을 보냈는데 세금계산서를 발행해 줬는지 안 해 줬는지 DB센터에서 다 확인할 수 있어야 돼"). 세금계산서 메뉴 매입처 탭 아래 칸.
//  · 도매 공급사: 판매 대금 = 원물 + 배송비를 보내면 그 금액으로 공급사가 우리에게 세금계산서·계산서를 냄
//  · 판매수수료 공급사: 판매 대금 전액을 먼저 보내면 그 금액으로 공급사가 우리에게 세금계산서를 냄(판매 수수료 세금계산서는 우리가 냄 — 위 칸)
// 공급사 정산에서 '지급 완료'(입금 기록)한 기간마다: 발행 대기 → 공급사가 공급사 센터에서 '발행했어요'(승인번호) → 두고푸드가 홈택스 매입에서 보고 '발행 확인'.
// 데이터는 공급사 정산과 같은 것(supplier_settlements · 입금 기록 supplier_paid:* · 물품 대금 세금계산서 supplier_goods_invoice:*)을 읽기만 합니다.
// 바뀌는 것은 '발행 확인'·'되돌리기'뿐이고, 그건 공급사 정산과 같은 API(PUT /admin/settlements/goods-invoice)를 씁니다.
// 홈택스 매입 세금계산서를 저절로 맞춰 보려면 바로빌 '홈택스 매입매출 조회'(월정액 · 홈택스 부서사용자 아이디 등록)가 따로 필요해 아직 붙이지 않았어요.
import { ne } from "drizzle-orm";
import { SUPPLIER_SETTLEMENT_TYPE_LABELS, seoulDateKey, type GoodsInvoiceView, type SupplierSettlementType } from "@repo/shared/supplier-portal";
import { isTaxInvoiceMonth } from "@repo/shared/tax-invoice-records";
import { DatabaseError, getDb } from "../_core/db";
import { supplierSettlements } from "../db/schema";
import { goodsInvoiceView, loadSettlementDirectory, payoutPeriodOfKey, payoutState, readGoodsInvoices, readPaidInfos } from "./supplier-settlement";

export type GoodsInvoiceReceiptRow = {
  supplierName: string;
  supplierType: SupplierSettlementType | null;
  typeLabel: string;
  /** 정산 기록(공급사 정산 '발행 확인' API에 그대로 넘김) */
  kind: "weekly" | "monthly" | "daily";
  period: string;
  recordKey: string;
  /** 판매 기간 */
  start: string;
  end: string;
  /** 보낸 날(입금일) · 보낸 지 며칠 */
  paidOn: string | null;
  daysSincePaid: number | null;
  info: GoodsInvoiceView;
};

export type GoodsInvoiceReceiptsView = {
  month: string;
  rows: GoodsInvoiceReceiptRow[];
  totals: { count: number; amount: number; waiting: number; reported: number; confirmed: number };
  /** 다른 달까지 모두: 아직 발행 확인 전인 것(발행 대기 + 공급사 발행 알림) */
  open: { count: number; amount: number; oldest: string | null; months: string[] };
};

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function kindOfKey(recordKey: string): { kind: GoodsInvoiceReceiptRow["kind"]; period: string } | null {
  if (/^w:\d{4}-\d{2}-\d{2}$/.test(recordKey)) return { kind: "weekly", period: recordKey.slice(2) };
  if (/^d:\d{4}-\d{2}-\d{2}$/.test(recordKey)) return { kind: "daily", period: recordKey.slice(2) };
  if (/^\d{4}-\d{2}$/.test(recordKey)) return { kind: "monthly", period: recordKey };
  return null;
}

/** 그 달에 보낸(입금한) 판매 대금마다 공급사 물품 대금 세금계산서를 받았는지 · 다른 달의 받지 못한 것 수 */
export async function listGoodsInvoiceReceipts(month: unknown): Promise<GoodsInvoiceReceiptsView> {
  if (!isTaxInvoiceMonth(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "달을 YYYY-MM 형식으로 골라 주세요.", 400);
  let records: Array<typeof supplierSettlements.$inferSelect> = [];
  try {
    records = await getDb().select().from(supplierSettlements).where(ne(supplierSettlements.status, "pending"));
  } catch (error) {
    if (!(error instanceof Error && /no such table/i.test(error.message))) throw error;
  }
  const payouts = records.flatMap((row) => {
    const key = kindOfKey(row.month);
    const period = key ? payoutPeriodOfKey(row.month) : null;
    return key && period ? [{ row, key, period }] : [];
  });
  const recordKeys = [...new Set(payouts.map((item) => item.row.month))];
  const [paidInfos, invoices, directory] = await Promise.all([readPaidInfos(recordKeys), readGoodsInvoices(recordKeys), loadSettlementDirectory()]);
  const today = seoulDateKey();
  const all = payouts.flatMap(({ row, key, period }) => {
    const id = `${row.supplierName}|${row.month}`;
    const state = payoutState(row, paidInfos.get(id) ?? null);
    const info = goodsInvoiceView(state, invoices.get(id) ?? null);
    if (!state || !info) return [];
    const paidOn = state.paidOn ?? (row.paidAt ?? row.doneAt ?? row.updatedAt ?? "").slice(0, 10) ?? null;
    const settings = directory.resolve(row.supplierName);
    const type = settings.registered ? settings.type : null;
    const item: GoodsInvoiceReceiptRow = {
      supplierName: row.supplierName,
      supplierType: type,
      typeLabel: type === "commission" ? `판매수수료 ${settings.commissionRate}%` : type ? SUPPLIER_SETTLEMENT_TYPE_LABELS[type] : "공급사",
      kind: key.kind,
      period: key.period,
      recordKey: row.month,
      start: period.start,
      end: period.end,
      paidOn: /^\d{4}-\d{2}-\d{2}$/.test(paidOn ?? "") ? paidOn : null,
      daysSincePaid: /^\d{4}-\d{2}-\d{2}$/.test(paidOn ?? "") ? Math.max(0, daysBetween(paidOn as string, today)) : null,
      info
    };
    return [item];
  });
  // 그 달 = 보낸 날(입금일)이 그 달 · 입금일을 모르면 판매 기간 끝날
  const rows = all
    .filter((item) => (item.paidOn ?? item.end).slice(0, 7) === month)
    .sort((first, second) => {
      const rank = { waiting: 0, reported: 1, confirmed: 2 } as const;
      return rank[first.info.status] - rank[second.info.status] || (first.paidOn ?? first.end).localeCompare(second.paidOn ?? second.end) || first.supplierName.localeCompare(second.supplierName, "ko");
    });
  const openAll = all.filter((item) => item.info.status !== "confirmed");
  const oldest = openAll.reduce<string | null>((min, item) => {
    const day = item.paidOn ?? item.end;
    return min === null || day < min ? day : min;
  }, null);
  return {
    month,
    rows,
    totals: {
      count: rows.length,
      amount: rows.reduce((sum, item) => sum + item.info.amount, 0),
      waiting: rows.filter((item) => item.info.status === "waiting").length,
      reported: rows.filter((item) => item.info.status === "reported").length,
      confirmed: rows.filter((item) => item.info.status === "confirmed").length
    },
    open: {
      count: openAll.length,
      amount: openAll.reduce((sum, item) => sum + item.info.amount, 0),
      oldest,
      months: [...new Set(openAll.map((item) => (item.paidOn ?? item.end).slice(0, 7)))].sort()
    }
  };
}
