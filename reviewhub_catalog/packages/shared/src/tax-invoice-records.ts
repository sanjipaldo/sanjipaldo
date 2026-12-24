// 세금계산서 메뉴(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 — 위에 매출처·매입처, 버튼을 누르면 발행, 기록, 몇 월부터 몇 월까지").
// 서버(services/tax-invoice-records.ts)와 화면(pages/admin/TaxInvoiceAdmin.tsx)이 같이 쓰는 이름·규칙.

export const TAX_INVOICE_SIDES = ["sales", "purchase"] as const;
export type TaxInvoiceSide = (typeof TAX_INVOICE_SIDES)[number];
export const TAX_INVOICE_KINDS = ["taxable", "exempt", "commission"] as const;
export type TaxInvoiceKind = (typeof TAX_INVOICE_KINDS)[number];
export const TAX_INVOICE_STATUSES = ["prepared", "issued", "cancelled"] as const;
export type TaxInvoiceStatus = (typeof TAX_INVOICE_STATUSES)[number];

export const TAX_INVOICE_SIDE_LABELS: Record<TaxInvoiceSide, string> = { sales: "매출처", purchase: "매입처" };
export const TAX_INVOICE_SIDE_HINTS: Record<TaxInvoiceSide, string> = { sales: "셀러에게 보내는 세금계산서·계산서", purchase: "공급사 판매 수수료 세금계산서 · 물품 대금 세금계산서 받기" };
export const TAX_INVOICE_KIND_LABELS: Record<TaxInvoiceKind, string> = { taxable: "세금계산서(과세)", exempt: "계산서(면세)", commission: "판매 수수료 세금계산서" };
export const TAX_INVOICE_STATUS_LABELS: Record<TaxInvoiceStatus, string> = { prepared: "홈택스 올리기 전", issued: "발행 완료", cancelled: "취소" };

// 발행 방법: hometax_file = 홈택스 일괄발급 엑셀 · api = 전자세금계산서 대행사(예전 자리) · barobill = 바로빌로 발행(2026-12-10 바로빌 2단계 — 서버가 바로빌에 바로 발행,
// 운영 서버만 기록). clobe = 예전 클로브 발행 요청(2026-12-10 관리자 요청 "클로브 기능은 전부 삭제 — 바로빌 하나만"으로 없앴고, 예전 기록의 이름으로만 남음).
export const TAX_INVOICE_METHODS = ["hometax_file", "clobe", "api", "barobill"] as const;
export type TaxInvoiceMethod = (typeof TAX_INVOICE_METHODS)[number];
export const TAX_INVOICE_METHOD_LABELS: Record<TaxInvoiceMethod, string> = { hometax_file: "홈택스 엑셀", clobe: "클로브(예전)", api: "대행사", barobill: "바로빌" };

export function taxInvoiceMethodOf(value: unknown): TaxInvoiceMethod {
  return TAX_INVOICE_METHODS.includes(value as TaxInvoiceMethod) ? (value as TaxInvoiceMethod) : "hometax_file";
}

/** 상태 글자: 발행 전(prepared)은 길에 따라 '바로빌 발행 전'(실패·취소 뒤) · '홈택스 올리기 전' / 바로빌로 발행 완료면 '바로빌 발행' */
export function taxInvoiceStatusText(status: TaxInvoiceStatus | null, method?: string | null) {
  if (!status) return "아직 발행 전";
  const how = taxInvoiceMethodOf(method);
  if (status === "prepared") return how === "barobill" ? "바로빌 발행 전" : how === "clobe" ? "발행 전(예전 클로브 요청)" : TAX_INVOICE_STATUS_LABELS.prepared;
  if (status === "issued" && how === "barobill") return "바로빌 발행";
  return TAX_INVOICE_STATUS_LABELS[status];
}

/** 국세청 승인번호 모양(숫자·영문·하이픈 8~40자 — 보통 24자리 숫자, 하이픈 있게 적어도 받음) */
export function isTaxApprovalNumber(value: unknown): value is string {
  return typeof value === "string" && /^[0-9A-Za-z-]{8,40}$/.test(value.trim());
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
  /** 매출처 기간 발행(2026-12-10)이면 그 기간 */
  period?: { from: string; to: string } | null;
  /** 정산서 판매 수수료처럼 따로 적어 둔 설명 */
  note?: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
};

export type TaxInvoiceMonthTotals = { count: number; issued: number; prepared: number; supply: number; tax: number; total: number };

export function emptyTaxInvoiceTotals(): TaxInvoiceMonthTotals {
  return { count: 0, issued: 0, prepared: 0, supply: 0, tax: 0, total: 0 };
}

/**
 * 발행할 거래처 하나(종류 + 거래처 열쇠) — 화면 체크·단건 발행.
 * to(매출처만, YYYY-MM-DD) = 기간 발행의 끝날(2026-12-10 "바로바로 발행"): 시작은 서버가 정함(그 달에서 아직 발행하지 않은 첫날).
 * to가 없으면 지난달은 말일까지, 이번 달은 오늘까지.
 */
export type TaxInvoiceTarget = { kind: TaxInvoiceKind; partnerKey: string; to?: string | null; recordId?: string | null };
export const taxInvoiceTargetKey = (target: Pick<TaxInvoiceTarget, "kind" | "partnerKey">) => `${target.kind}\u0000${target.partnerKey}`;

// ─── 기간 발행(2026-12-10 관리자 요청 "12월 1일~11일까지 발행해 주면, 12일 결제건부터 이어서 쉽게 발행") ─────────────
// 부가가치세법(1역월 안에서 거래처별로 정한 기간의 합계 · 작성일자 = 기간 끝날)대로 한 달 안에서만 나눕니다.
// 기록(tax_invoice_records)의 거래처 열쇠 끝에 "#p:시작~끝"을 붙여 같은 달 같은 거래처의 세금계산서를 여러 장 둡니다(마이그레이션 없음).
// 그 달 전체(1일~말일) 한 장은 예전처럼 거래처 열쇠 그대로입니다.
const PERIOD_SUFFIX = /#p:(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2})$/;

export function isTaxDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** 그 달 첫날·말일(YYYY-MM-DD) */
export function taxMonthBounds(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** 하루 뒤·앞(YYYY-MM-DD) */
export function shiftTaxDate(day: string, delta: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** 기간 기록의 열쇠(그 달 전체면 거래처 열쇠 그대로) */
export function taxPeriodPartnerKey(baseKey: string, month: string, from: string, to: string) {
  const bounds = taxMonthBounds(month);
  return from === bounds.from && to === bounds.to ? baseKey : `${baseKey}#p:${from}~${to}`;
}

/** 기록의 거래처 열쇠 → 거래처 열쇠(기간 꼬리를 뗌) */
export function taxBaseKey(partnerKey: string) {
  return partnerKey.replace(PERIOD_SUFFIX, "");
}

/** 기록이 덮는 기간(기간 꼬리 → 그 기간, 없으면 그 달 전체) */
export function taxRecordRange(partnerKey: string, month: string) {
  const match = PERIOD_SUFFIX.exec(partnerKey);
  if (match && match[1]!.slice(0, 7) === month && match[2]!.slice(0, 7) === month && match[1]! <= match[2]!) return { from: match[1]!, to: match[2]!, period: true };
  return { ...taxMonthBounds(month), period: false };
}

/** "12월 1일 ~ 12월 11일"(같은 날이면 하루) */
export function taxRangeText(from: string, to: string) {
  const day = (value: string) => `${Number(value.slice(5, 7))}월 ${Number(value.slice(8, 10))}일`;
  return from === to ? day(from) : `${day(from)} ~ ${day(to)}`;
}

/** 발행 칸 줄의 기간 세금계산서 한 장(발행 완료한 기간·발행 전 기록) */
export type TaxInvoicePeriodView = {
  recordId: string;
  from: string;
  to: string;
  status: TaxInvoiceStatus;
  method: TaxInvoiceMethod;
  supply: number;
  tax: number;
  total: number;
  issuedAt: string | null;
  approvalNumber: string | null;
  /** 지금 그 기간 판매로 다시 계산한 금액(발행 뒤 취소·반품·늦게 들어온 주문으로 바뀌었는지) */
  currentTotal: number;
  changed: boolean;
};

/**
 * 세금계산서에서 뺀 '발주오라 처리 전' 취소·반품(2026-12-24 관리자 요청 "환불을 하면 세금계산서를 발행할 이유가 없다 — (주) 두고홀딩스가 환불한 것을
 * 세금계산서로 내면 잘못 발행"): count·amount = 뺀 요청 수·금액(상품 + 배송비 환불 − 회수비) · refundedCount·refundedAmount = 그중 DB센터 환불 송금에서
 * '송금했어요'·'송금 안 함(예치금 등)'으로 이미 돌려준 것. 발주오라가 처리한(완료) 취소·반품은 원래부터 빠져 있어 여기에 없어요.
 */
export type TaxRefundHold = {
  count: number;
  amount: number;
  refundedCount: number;
  refundedAmount: number;
  /** DB센터에서 '송금했어요'로 표시했는데 발주오라에서 철회·거절된 취소·반품(판매가 그대로라 세금계산서에 넣음 — 돌려받을지 확인할 것) */
  withdrawnSentCount?: number;
  withdrawnSentAmount?: number;
};

/** "처리 전 취소·반품 2건 · 30,000원 뺌(그중 1건 환불함)" */
export function taxRefundHoldText(hold: TaxRefundHold | null | undefined) {
  if (!hold || hold.count <= 0) return "";
  const won = `${Math.round(hold.amount).toLocaleString("ko-KR")}원`;
  return `처리 전 취소·반품 ${hold.count}건 · ${won} 뺌${hold.refundedCount > 0 ? `(그중 ${hold.refundedCount}건 환불함)` : ""}`;
}

// ─── 해외 상품(2026-12-10 관리자 요청 "🛒 해외직구 · ✈️ 해외 건강식품 상품은 과세 세금계산서가 아니라 전자계산서(면세)로") ───
// 그 카테고리(1차·2차·3차 어디든 이름이 같으면) 아래 상품의 판매 줄은 과세 여부와 상관없이 계산서(면세)로 냅니다.
// 이미 세금계산서를 낸 11월까지는 그대로 두고 12월 판매부터 씁니다(그 전 달을 바꾸면 발행 완료한 달에 새 계산서가 생겨 보임).
export const OVERSEAS_EXEMPT_FROM_MONTH = "2026-12";
export const OVERSEAS_EXEMPT_CATEGORY_LABELS = ["🛒 해외직구", "✈️ 해외 건강식품"] as const;
const OVERSEAS_CATEGORY_KEYS = new Set(["해외직구", "해외건강식품"]);

/** 카테고리 이름이 해외 상품 카테고리인지(이모지·띄어쓰기·기호 무시) */
export function isOverseasCategoryName(name: string | null | undefined) {
  const key = String(name ?? "").normalize("NFKC").replace(/[^0-9A-Za-z가-힣]/g, "");
  return OVERSEAS_CATEGORY_KEYS.has(key);
}

/** 그 달 판매에 해외 상품 규칙을 쓰는지 */
export function overseasExemptApplies(month: string) {
  return month >= OVERSEAS_EXEMPT_FROM_MONTH;
}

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
  /** 매출처: 이 세금계산서가 덮는 판매 기간(그 달 전체면 1일~말일) */
  range?: { from: string; to: string } | null;
  /** 매출처: 이 종류로 발행 완료한 기간들 */
  periods?: TaxInvoicePeriodView[];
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
  /** 매출처: 세금계산서에 넣는 배송비(취소·반품 배송비 환불 − 회수비를 뺀 값, 2026-12-11) */
  shippingFee: number;
  /** 매출처: 주문 때 배송비 — 취소·반품으로 shippingFee와 다를 때만(예: 3,500원 모두 환불 → shippingFee 0) */
  shippingCharged?: number;
  /** 매출처: 이 줄의 날짜를 이미 발행한 기간이 덮음 */
  issued?: boolean;
  /** 매출처: 해외 상품(계산서로 넣은 줄) */
  overseas?: boolean;
  /** 매출처: 이 줄에서 뺀 발주오라 처리 전 취소·반품(2026-12-24) — refunded = 그중 DB센터에서 환불한 요청 수 */
  refundHold?: { count: number; amount: number; refunded: number; withdrawnSent?: number } | null;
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
  /** 매출처: 이번 달(진행 중) · 이번에 낼 수 있는 마지막 날 */
  inProgress?: boolean;
  limitDate?: string | null;
};
