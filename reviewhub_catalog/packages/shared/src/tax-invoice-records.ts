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

// 발행 방법(2026-12-05 두 번째 요청 "클로브(MCP 연결됨)를 통해 세금계산서를 발행"):
//  · hometax_file = 홈택스 일괄발급 엑셀(내려받아 홈택스에 올림) · clobe = 클로브 발행 요청(Claude가 클로브에서 미리보기 → 확인 → 발행)
//  · api = 전자세금계산서 대행사 직접 연결(예전 자리) · barobill = 바로빌로 발행(2026-12-10 바로빌 2단계 — 서버가 바로빌에 바로 발행, 운영 서버만 기록)
export const TAX_INVOICE_METHODS = ["hometax_file", "clobe", "api", "barobill"] as const;
export type TaxInvoiceMethod = (typeof TAX_INVOICE_METHODS)[number];
export const TAX_INVOICE_METHOD_LABELS: Record<TaxInvoiceMethod, string> = { hometax_file: "홈택스 엑셀", clobe: "클로브", api: "대행사", barobill: "바로빌" };
/** 발행 버튼이 받는 길(화면 '발행 방법') — barobill은 '/tax-invoices/issue'가 아니라 바로빌 발행 창(/tax-invoices/barobill/issue)으로 */
export const TAX_INVOICE_CHANNELS = ["clobe", "hometax", "barobill"] as const;
export type TaxInvoiceChannel = (typeof TAX_INVOICE_CHANNELS)[number];
export const TAX_INVOICE_CHANNEL_LABELS: Record<TaxInvoiceChannel, string> = { clobe: "클로브로 발행", hometax: "홈택스 엑셀", barobill: "바로빌로 발행" };

export function taxInvoiceMethodOf(value: unknown): TaxInvoiceMethod {
  return TAX_INVOICE_METHODS.includes(value as TaxInvoiceMethod) ? (value as TaxInvoiceMethod) : "hometax_file";
}

/** 상태 글자: 발행 전(prepared)은 길에 따라 '클로브 발행 대기' · '바로빌 발행 전'(실패·취소 뒤) · '홈택스 올리기 전' / 바로빌로 발행 완료면 '바로빌 발행' */
export function taxInvoiceStatusText(status: TaxInvoiceStatus | null, method?: string | null) {
  if (!status) return "아직 발행 전";
  const how = taxInvoiceMethodOf(method);
  if (status === "prepared") return how === "clobe" ? "클로브 발행 대기" : how === "barobill" ? "바로빌 발행 전" : TAX_INVOICE_STATUS_LABELS.prepared;
  if (status === "issued" && how === "barobill") return "바로빌 발행";
  return TAX_INVOICE_STATUS_LABELS[status];
}

/** 국세청 승인번호 모양(숫자·영문·하이픈 8~40자 — 보통 24자리 숫자, 하이픈 있게 적어도 받음) */
export function isTaxApprovalNumber(value: unknown): value is string {
  return typeof value === "string" && /^[0-9A-Za-z-]{8,40}$/.test(value.trim());
}

// ─── 클로브 발행 요청(클로브 MCP preview_issue_tax_invoices 칸 그대로) ─────────────────────────
export type ClobeTaxationType = "NORMAL" | "TAX_FREE";
export type ClobePurposeType = "RECEIPTS" | "BILLING";
/** 과세 세금계산서·판매 수수료 = NORMAL(과세) · 면세 계산서 = TAX_FREE */
export function clobeTaxationType(kind: TaxInvoiceKind): ClobeTaxationType {
  return kind === "exempt" ? "TAX_FREE" : "NORMAL";
}
/** 영수(01) = RECEIPTS · 청구(02) = BILLING */
export function clobePurposeType(receiptType: string | null | undefined): ClobePurposeType {
  return receiptType === "02" ? "BILLING" : "RECEIPTS";
}
/** 작성일자 YYYYMMDD → YYYY-MM-DD(이미 그 모양이면 그대로, 모르면 null) */
export function taxWriteDateIso(value: string | null | undefined) {
  const text = String(value ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}` : null;
}

export type ClobeInvoiceItem = { date: string; name: string; quantity?: number; unitPrice?: number; description?: string; supplyAmount: number; taxAmount: number; totalAmount: number };
export type ClobeInvoiceInput = { taxationType: ClobeTaxationType; purposeType: ClobePurposeType; writtenDate: string; items: ClobeInvoiceItem[]; remarks: string[] };
/** 클로브에 없는 공급받는자를 등록할 때(create_business_entity 칸 그대로) */
export type ClobeReceiverEntity = { businessRegNumber: string; name: string; representativeNames: string[]; taxInvoiceManagerEmails: string[]; address: string | null; businessType: string | null; businessItem: string | null };

/** 세금계산서 품목(홈택스 칸과 같음 — day = 그 달의 일) → 클로브 품목. 수량·단가는 있을 때만, 합계 = 공급가액 + 세액. */
export function clobeItemsOf(month: string, items: Array<{ day: string; name: string; spec?: string; quantity: number | null; unitPrice: number | null; supply: number; tax: number; note?: string }>): ClobeInvoiceItem[] {
  return items.map((item) => {
    const day = String(item.day ?? "").padStart(2, "0");
    const supply = Math.round(item.supply);
    const tax = Math.round(item.tax);
    const entry: ClobeInvoiceItem = { date: `${month}-${/^\d{2}$/.test(day) ? day : "01"}`, name: item.name, supplyAmount: supply, taxAmount: tax, totalAmount: supply + tax };
    if (item.quantity && item.quantity > 0) entry.quantity = item.quantity;
    if (item.unitPrice !== null && item.unitPrice !== undefined && item.unitPrice >= 0 && item.quantity) entry.unitPrice = item.unitPrice;
    const description = [item.spec, item.note].map((value) => String(value ?? "").trim()).filter(Boolean).join(" · ");
    if (description) entry.description = description.slice(0, 300);
    return entry;
  });
}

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
  approvalNumber: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
};

export type TaxInvoiceMonthTotals = { count: number; issued: number; prepared: number; supply: number; tax: number; total: number };

export function emptyTaxInvoiceTotals(): TaxInvoiceMonthTotals {
  return { count: 0, issued: 0, prepared: 0, supply: 0, tax: 0, total: 0 };
}

/** 발행할 거래처 하나(종류 + 거래처 열쇠) — 화면 체크·단건 발행 */
export type TaxInvoiceTarget = { kind: TaxInvoiceKind; partnerKey: string };
export const taxInvoiceTargetKey = (target: TaxInvoiceTarget) => `${target.kind}\u0000${target.partnerKey}`;

// ─── 거래처 상세 팝업(2026-12-05 두 번째 요청 "티젠아이를 누르면 며칠에 무엇을 샀고, 그래서 세금계산서가 얼마이고, 양식이 이렇게 나간다") ───
export type TaxInvoiceParty = { businessNumber: string; companyName: string; ceoName: string; address: string; businessType: string; businessItem: string; email: string };
export type TaxInvoiceDetailItem = { day: string; name: string; spec: string; quantity: number | null; unitPrice: number | null; supply: number; tax: number; note: string };
export type TaxInvoiceDetailInvoice = {
  kind: TaxInvoiceKind;
  supply: number;
  tax: number;
  total: number;
  /** 상품 금액 합(배송비 빼고) · 배송비 합 · 상품 가짓수 */
  productGross: number;
  shippingTotal: number;
  productCount: number;
  items: TaxInvoiceDetailItem[];
  receiptType: "01" | "02";
  status: TaxInvoiceStatus | null;
  method: TaxInvoiceMethod | null;
  recordId: string | null;
  issuedAt: string | null;
  approvalNumber: string | null;
  /** 기록한 뒤 금액이 바뀜(취소·반품) */
  changed: boolean;
};
export type TaxInvoiceDetailLine = {
  /** 매출처: taxable·exempt(그 줄이 들어간 세금계산서) · 매입처: order 판매 · cancel 취소 · return 반품 · exchange 교환 · cs 처리 */
  kind: string;
  name: string;
  orderNo: string | null;
  /** 주문 수량 · 남은 수량(취소·반품 뺌) */
  quantity: number;
  netQuantity: number;
  unitPrice: number;
  /** 매출처: 공급가 × 남은 수량 · 매입처: 판매 금액(취소·반품은 −) */
  amount: number;
  shippingFee: number;
};
export type TaxInvoiceDetailDay = { date: string; lines: TaxInvoiceDetailLine[]; amount: number; shippingFee: number };
export type TaxInvoiceDetailView = {
  side: TaxInvoiceSide;
  month: string;
  writeDate: string | null;
  supplier: TaxInvoiceParty;
  partner: TaxInvoiceParty & { key: string; name: string; problems: string[] };
  invoices: TaxInvoiceDetailInvoice[];
  days: TaxInvoiceDetailDay[];
  /** 줄이 너무 많아 다 보내지 않았으면 true */
  truncated: boolean;
  settings: { vatIncluded: boolean; includeShipping: boolean; commissionVatIncluded: boolean };
  /** 매입처(판매 수수료) 계산 */
  commission: { saleAmount: number; returnAmount: number; netAmount: number; rate: number; commission: number; paid: boolean } | null;
};
