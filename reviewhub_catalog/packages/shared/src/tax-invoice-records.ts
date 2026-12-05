// 세금계산서 메뉴(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 — 위에 매출처·매입처, 버튼을 누르면 발행, 기록, 몇 월부터 몇 월까지").
// 서버(services/tax-invoice-records.ts)와 화면(pages/admin/TaxInvoiceAdmin.tsx)이 같이 쓰는 이름·규칙.

export const TAX_INVOICE_SIDES = ["sales", "purchase"] as const;
export type TaxInvoiceSide = (typeof TAX_INVOICE_SIDES)[number];
export const TAX_INVOICE_KINDS = ["taxable", "exempt", "commission"] as const;
export type TaxInvoiceKind = (typeof TAX_INVOICE_KINDS)[number];
export const TAX_INVOICE_STATUSES = ["prepared", "issued", "cancelled"] as const;
export type TaxInvoiceStatus = (typeof TAX_INVOICE_STATUSES)[number];

export const TAX_INVOICE_SIDE_LABELS: Record<TaxInvoiceSide, string> = { sales: "매출처", purchase: "매입처" };
export const TAX_INVOICE_SIDE_HINTS: Record<TaxInvoiceSide, string> = { sales: "셀러에게 보내는 세금계산서·계산서", purchase: "공급사에게 보내는 판매 수수료 세금계산서" };
export const TAX_INVOICE_KIND_LABELS: Record<TaxInvoiceKind, string> = { taxable: "세금계산서(과세)", exempt: "계산서(면세)", commission: "판매 수수료 세금계산서" };
export const TAX_INVOICE_STATUS_LABELS: Record<TaxInvoiceStatus, string> = { prepared: "홈택스 올리기 전", issued: "발행 완료", cancelled: "취소" };

// 한 번에 볼 수 있는 기간(달 수)
export const TAX_INVOICE_RANGE_LIMIT = 36;

export function isTaxInvoiceMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function shiftMonth(month: string, delta: number) {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1 + delta;
  const nextYear = year + Math.floor(index / 12);
  const nextMonth = ((index % 12) + 12) % 12;
  return `${nextYear}-${String(nextMonth + 1).padStart(2, "0")}`;
}

/** from ~ to(둘 다 포함) 달 목록. 거꾸로 주면 바꿔서, 너무 길면 to에서 거꾸로 limit달. */
export function monthsBetween(from: string, to: string, limit = TAX_INVOICE_RANGE_LIMIT): string[] {
  if (!isTaxInvoiceMonth(from) || !isTaxInvoiceMonth(to)) return [];
  const [start, end] = from <= to ? [from, to] : [to, from];
  const list: string[] = [];
  for (let month = end; month >= start && list.length < limit; month = shiftMonth(month, -1)) list.push(month);
  return list.reverse();
}

export function taxInvoiceMonthLabel(month: string) {
  return isTaxInvoiceMonth(month) ? `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월` : month;
}

/** 사업자등록번호 보기(숫자 10자리면 123-45-67890) */
export function formatTaxBusinessNumber(value: string | null | undefined) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}` : digits || "-";
}

export type TaxInvoiceRecordView = {
  id: string;
  batchId: string;
  side: TaxInvoiceSide;
  kind: TaxInvoiceKind;
  month: string;
  partnerKey: string;
  partnerName: string;
  businessNumber: string | null;
  ceoName: string | null;
  email: string | null;
  writeDate: string | null;
  receiptType: "01" | "02" | null;
  supplyAmount: number;
  taxAmount: number;
  totalAmount: number;
  itemSummary: string | null;
  status: TaxInvoiceStatus;
  method: string;
  fileName: string | null;
  issuedAt: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
};

export type TaxInvoiceMonthTotals = { count: number; issued: number; prepared: number; supply: number; tax: number; total: number };

export function emptyTaxInvoiceTotals(): TaxInvoiceMonthTotals {
  return { count: 0, issued: 0, prepared: 0, supply: 0, tax: 0, total: 0 };
}
