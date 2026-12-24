// 매출처(위탁셀러) 환불 송금(2026-12-17 관리자 요청 "매출처가 발주오라에서 취소 요청 → 주문 동기화로 DB센터에 모이면, 환불 건을
// 은행에서 하나하나 송금하는 게 너무 귀찮다 — 바로빌 송금이 있으면 DB센터에 붙여 달라"):
// - 바로빌은 계좌 '조회'만 되고 송금(이체) API가 없어요(바로빌 개발 문서 34개 확인). 은행 API·지급대행(토스페이먼츠·포트원 등)은 별도 계약이 필요해요.
// - 그래서 DB센터가 할 수 있는 것: 환불할 것 모으기(매출처별 금액) → 매출처 환불 계좌 기억 → 대량이체 엑셀(한 번에 올리기) 또는 한 건씩 복사 →
//   '송금했어요' → 바로빌로 가져온 통장 출금에서 같은 금액·받는 분을 찾아 '통장 확인'(출금 대조에도 '매출처 환불'로 저절로)
// 환불 금액 = 발주오라 취소·반품 요청의 매출 금액(상품 금액 + 배송비 환불 − 회수비, 발주오라 주문 관리 화면과 같은 계산 csRequestAmounts)
import type { SupplierBankAccount } from "./supplier-invoice";

export const REFUND_TYPES = ["cancel", "return"] as const;
export type RefundType = (typeof REFUND_TYPES)[number];
export const REFUND_TYPE_LABELS: Record<RefundType, string> = { cancel: "취소", return: "반품" };

/** todo 송금할 것(발주오라 처리 완료) · waiting 발주오라 처리 전(접수만) · sent 송금했어요 · confirmed 통장에서 확인 · skipped 송금 안 함(예치금 등) */
export const REFUND_STATUSES = ["todo", "waiting", "sent", "confirmed", "skipped"] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  todo: "송금할 것",
  waiting: "발주오라 처리 전",
  sent: "송금했어요",
  confirmed: "통장 확인",
  skipped: "송금 안 함"
};

export const REFUND_TABS = ["todo", "waiting", "sent", "all"] as const;
export type RefundTab = (typeof REFUND_TABS)[number];
export const REFUND_TAB_LABELS: Record<RefundTab, string> = { todo: "송금할 것", waiting: "발주오라 처리 전", sent: "송금 · 확인", all: "전체" };

/** 기본으로 보는 기간(오늘 포함 60일) · 한 번에 볼 수 있는 가장 긴 기간 */
export const REFUND_DEFAULT_DAYS = 60;
export const REFUND_MAX_DAYS = 370;
/** 통장 출금을 찾는 범위: 송금했어요 날 하루 전 ~ 7일 뒤 */
export const REFUND_MATCH_BEFORE_DAYS = 1;
export const REFUND_MATCH_AFTER_DAYS = 7;

export type RefundItemView = {
  /** 줄 id + 요청 접수 시각 + 종류 */
  key: string;
  lineId: string;
  orderId: string | null;
  saleDate: string;
  productName: string;
  supplierName: string | null;
  type: RefundType;
  /** 발주오라 요청 상태: received 접수 · confirmed 처리 완료 */
  csStatus: string | null;
  quantity: number;
  requestedAt: string | null;
  confirmedAt: string | null;
  /** 환불 금액 = 상품 + 배송비(환불 − 회수비) */
  amount: number;
  goods: number;
  shipping: number;
  status: RefundStatus;
  transferId: string | null;
  skippedReason: string | null;
};

export type RefundAccountView = SupplierBankAccount & { updatedAt: string | null };

export type RefundSellerView = {
  sellerKey: string;
  sellerName: string;
  account: RefundAccountView | null;
  items: RefundItemView[];
  todoAmount: number;
  todoCount: number;
  waitingAmount: number;
  waitingCount: number;
  sentAmount: number;
  sentCount: number;
};

export type RefundBankMatch = { id: string; date: string; amount: number; name: string | null };

/**
 * 송금 기록을 펼쳤을 때 한 줄(2026-12-24 관리자 요청 "열었을 때 언제 무슨 제품으로 자세하게") — '송금했어요' 때 적어 둔 것,
 * 그 전에 만든 기록은 주문 줄(발주오라 취소·반품 요청)에서 다시 찾아요.
 */
export type RefundTransferItemView = {
  key: string;
  type: RefundType;
  productName: string;
  quantity: number;
  amount: number;
  goods: number;
  shipping: number;
  /** 발주오라 취소·반품 요청 시각 · 처리 시각 */
  requestedAt: string | null;
  confirmedAt: string | null;
  /** 주문일 */
  saleDate: string;
  supplierName: string | null;
  orderId: string | null;
};

/** 여러 매출처를 한 번에 '송금했어요'(2026-12-24 "전체를 선택해서 한 번에") — 한 번에 고를 수 있는 가장 많은 건수 */
export const REFUND_BULK_MAX_ITEMS = 1000;

export type RefundTransferView = {
  id: string;
  sellerKey: string;
  sellerName: string;
  amount: number;
  date: string;
  itemKeys: string[];
  /** 펼쳤을 때 보일 요청들(itemKeys 순서) · 주문 줄에서 찾지 못한 건수 */
  items: RefundTransferItemView[];
  missingItems: number;
  /** "농협은행 ···1234 (예금주 …)" — 계좌번호 전체는 남기지 않음 */
  accountLabel: string | null;
  memo: string | null;
  by: string | null;
  at: string;
  status: "sent" | "confirmed";
  bankMatch: RefundBankMatch | null;
};

export type SellerRefundsView = {
  from: string;
  to: string;
  tab: RefundTab;
  sellers: RefundSellerView[];
  totals: { todoAmount: number; todoCount: number; todoSellers: number; waitingAmount: number; waitingCount: number; sentAmount: number; sentCount: number; confirmedCount: number; missingAccounts: number };
  transfers: RefundTransferView[];
  /** 취소·반품 요청을 읽은 주문 줄이 있는지(039 전 DB거나 아직 주문 동기화를 안 했으면 false) */
  csReady: boolean;
  /** 바로빌 통장 출금 표가 있는지(045) */
  bankReady: boolean;
  /** 마지막으로 통장 출금을 가져온 때(출금 대조와 같은 기록) */
  bankSyncedAt: string | null;
};

/**
 * 환불 건 열쇠 = 주문 줄 id | 요청 접수 시각(없으면 #순번 — cleanCsRequests로 정리한 목록의 순번) | 종류.
 * 환불 송금 표시(seller_refund_marks)와 세금계산서(환불한 요청 빼기, 2026-12-24)가 같은 열쇠를 씁니다.
 */
export function refundItemKey(lineId: string, at: string | null, index: number, type: RefundType) {
  return `${lineId}|${at ?? `#${index}`}|${type}`;
}

/** 대량이체 파일의 '받는 분 통장 표시'(대부분 은행 7자 안팎) · '내 통장 표시' */
export function refundRecipientMemo() {
  return "두고푸드환불";
}
export function refundMyMemo(sellerName: string) {
  return `환불${sellerName.replace(/\s+/g, "").replace(/\(주\)|㈜|주식회사/g, "")}`.slice(0, 10);
}

/** 날짜 칸 확인(YYYY-MM-DD) */
export function isRefundDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function refundDaysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function shiftRefundDate(date: string, days: number) {
  const time = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

/** 이름 비교용(통장 받는 분 ↔ 예금주): 띄어쓰기·괄호·(주) 빼고 */
export function refundNameKey(value: string | null | undefined) {
  return String(value ?? "").replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").replace(/[\s()（）.,·-]/g, "").toLowerCase();
}
