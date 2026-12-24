/**
 * 발주오라 매출처 정산(매출처관리대장의 달 합계) ↔ DB센터 매출처 세금계산서 맞춰 보기
 * (2026-12-11 관리자 요청 "내가 DB센터에서 세금계산서를 발행하니, 잘못 계산되면 세금으로 손해 — 10월부터 발주오라와 금액이 같은지 다시 확인").
 *
 * - 책갈피(1.23.0)가 주문 동기화·전체 동기화 때 발주오라 정산 > 매출처 정산(`merchant/settlements/sellers?startDate&endDate`)을 달마다 읽어
 *   매출처마다 판매·취소/반품·전표·합계를 보냅니다(매입처 쪽 `merchant/settlements/suppliers`와 같은 모양 — 칸 이름은 운영 진단으로 확인).
 * - 발주오라 매출처관리대장은 주문을 주문한 날에, 취소·반품을 **처리한 날**에 적습니다(운영 기록: 발주오라 통계의 취소·반품 = 처리일 기준).
 *   DB센터 세금계산서는 주문한 달에 남은 수량으로 계산해, 달을 넘긴 취소·반품은 달마다 금액이 다를 수 있습니다(합계는 같음).
 *   이 차이와 발주오라에만 있는 매출전표를 매출처마다 풀어 보여 줍니다.
 */

/** DB센터에서 매출처 세금계산서를 계산하는 첫 달(두고푸드 발주오라 판매 시작) */
export const TAX_SALES_START_MONTH = "2026-10";
export const TAX_SALES_START_DATE = `${TAX_SALES_START_MONTH}-01`;

/** 부가세 신고 기간(1~6월 · 7~12월)의 첫날 */
export function vatPeriodStart(date: string): string {
  const year = date.slice(0, 4);
  return Number(date.slice(5, 7)) <= 6 ? `${year}-01-01` : `${year}-07-01`;
}

/**
 * 주문 동기화가 세금계산서 때문에 늘 다시 읽는 첫날: 지금 부가세 신고 기간의 첫날 — 지난 기간 확정 신고(1월·7월 25일) 전이면 지난 기간 첫날.
 * 시작 달(2026-10) 앞은 읽지 않습니다. 그래서 10월 주문을 12월·1월에 취소·반품해도 DB센터가 다시 읽어 세금계산서·비교에 반영합니다.
 */
export function taxSyncStart(today: string): string {
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8, 10));
  let start = vatPeriodStart(today);
  if ((month === 1 || month === 7) && day <= 25) {
    const year = Number(today.slice(0, 4));
    start = month === 1 ? `${year - 1}-07-01` : `${year}-01-01`;
  }
  return start < TAX_SALES_START_DATE ? TAX_SALES_START_DATE : start;
}

/** 다음 달(YYYY-MM) */
function nextMonthOf(month: string) {
  const year = Number(month.slice(0, 4));
  const value = Number(month.slice(5, 7));
  return value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, "0")}`;
}

/** 매출처 정산을 읽을 달: start~end가 걸친 달(시작 달 2026-10 앞은 뺌) — 최근 limit개월까지 */
export function sellerSettlementMonths(start: string, end: string, limit = 12): string[] {
  let month = start.slice(0, 7) < TAX_SALES_START_MONTH ? TAX_SALES_START_MONTH : start.slice(0, 7);
  const last = end.slice(0, 7);
  const list: string[] = [];
  for (let guard = 0; month <= last && guard < 120; guard += 1) {
    list.push(month);
    month = nextMonthOf(month);
  }
  return list.slice(-limit);
}

/** 발주오라 매출처 정산 한 줄(책갈피가 보낸 값을 서버가 정리한 것 — 금액만, 연락처·주소·계좌는 받지 않음) */
export type SellerSettlementRow = {
  id: string;
  name: string;
  businessNumber: string | null;
  /** 주문(신규주문) 합계 */
  sales: number | null;
  /** 취소·반품 합계(발주오라가 주는 부호 그대로) */
  cs: number | null;
  /** 매출전표 합계 */
  voucher: number | null;
  /** 발주오라 매출 합계 칸(있으면) */
  total: number | null;
  /** 입금 합계(참고만) */
  payment: number | null;
};

export type SellerSettlementMonth = {
  month: string;
  from: string;
  to: string;
  at: string;
  jobId: string | null;
  complete: boolean;
  error: string | null;
  rows: SellerSettlementRow[];
  /** 발주오라 응답 칸 이름(값 없음) — 칸을 못 읽었을 때 확인용 */
  fields: string[];
};

/** 발주오라 매출 합계(전표 포함): 합계 칸 → 없으면 판매 − 취소·반품(부호와 상관없이 뺌) + 전표. 아무 금액도 없으면 null */
export function sellerSettlementTotal(row: Pick<SellerSettlementRow, "sales" | "cs" | "voucher" | "total">): number | null {
  if (row.total !== null && Number.isFinite(row.total)) return Math.round(row.total);
  if (row.sales === null && row.cs === null && row.voucher === null) return null;
  return Math.round((row.sales ?? 0) - Math.abs(row.cs ?? 0) + (row.voucher ?? 0));
}

/** 매출처 이름 비교(띄어쓰기·기호·(주)·㈜·주식회사 무시) */
export function sellerNameKey(value: string | null | undefined) {
  return String(value ?? "").toLowerCase().replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").replace(/[^0-9a-z가-힣]/g, "");
}

// ─── 비교 결과(서버 → 세금계산서 화면) ───────────────────────────────────────────────

/** 차이를 설명하는 판매 줄 하나(달을 넘긴 취소·반품) */
export type SellerCheckSample = { orderDate: string; csDate: string; productName: string; amount: number; type: string };

/** 차이 까닭: csEarlier = 앞 달 주문을 이번 달에 취소·반품(발주오라는 이번 달에서 뺌 · DB센터 세금계산서는 주문한 달에서 뺌)
 *  csLater = 이번 달 주문을 다음 달 뒤에 취소·반품(발주오라는 그 달에서 뺌 · DB센터 세금계산서는 이번 달에서 뺌)
 *  voucher = 발주오라 매출전표(DB센터에 없음) · pending = 주문대기(DB센터는 매출로 세지 않음) · legacy = 취소·반품 날짜를 모르는 예전 줄 */
export type SellerCheckReason =
  | { kind: "csEarlier"; amount: number; count: number; samples: SellerCheckSample[] }
  | { kind: "csLater"; amount: number; count: number; samples: SellerCheckSample[] }
  | { kind: "voucher"; amount: number }
  | { kind: "pending"; amount: number; count: number }
  /** 발주오라 처리 전 취소·반품 — 발주오라는 아직 매출로 셈, DB센터 세금계산서는 환불할 것이라 뺌(2026-12-24) */
  | { kind: "refundHold"; amount: number; count: number; refunded: number }
  | { kind: "legacy"; count: number };

export type SellerCheckStatus = "same" | "explained" | "differs" | "onlyBaljuora" | "onlyDoogo";

export const SELLER_CHECK_STATUS_LABELS: Record<SellerCheckStatus, string> = {
  same: "발주오라와 같음",
  explained: "차이 까닭 확인됨",
  differs: "확인 필요",
  onlyBaljuora: "DB센터에 판매 없음",
  onlyDoogo: "발주오라 정산에 없음"
};

export type SellerCheckRow = {
  buyerKey: string;
  name: string;
  /** 발주오라 매출처 정산 줄(없으면 null) */
  baljuora: { sales: number | null; cs: number | null; voucher: number | null; total: number } | null;
  /** DB센터 판매 줄을 발주오라처럼(주문 = 주문한 달 · 취소·반품 = 처리한 달) 더한 것 — 전표 뺌 */
  ledger: number;
  /** DB센터 세금계산서(지금 계산, 과세 + 면세 합계 — 주문한 달에 남은 수량) */
  invoice: number;
  /** 발주오라 합계 − DB센터 세금계산서 */
  diff: number;
  /** 발주오라 판매·취소/반품(전표 뺌) = DB센터 판매 줄(발주오라 방식) — 판매 자료가 빠짐없이 같은지 */
  dataMatch: boolean | null;
  status: SellerCheckStatus;
  reasons: SellerCheckReason[];
};

export type SellerCheckView = {
  month: string;
  /** 발주오라 매출처 정산을 읽은 때(없으면 아직 안 읽음) */
  readAt: string | null;
  complete: boolean;
  error: string | null;
  /** 판매·합계 칸을 읽었는지(false면 칸 이름이 달라 금액을 못 읽음) */
  fieldsOk: boolean;
  /** 이 달이 마지막 주문 동기화 기간 안인지(밖이면 발주오라에서 바뀐 취소·반품이 아직 안 들어왔을 수 있음) */
  syncCovers: boolean;
  lastSync: { at: string; start: string; end: string; complete: boolean } | null;
  rows: SellerCheckRow[];
  totals: { baljuora: number; ledger: number; invoice: number; voucher: number; buyers: number; same: number; explained: number; differs: number };
};

/** 차이 까닭 한 줄(화면 글자) */
export function sellerCheckReasonText(reason: SellerCheckReason, month: string): string {
  const monthNumber = Number(month.slice(5, 7));
  const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
  switch (reason.kind) {
    case "csEarlier":
      return `앞 달 주문을 ${monthNumber}월에 취소·반품 ${reason.count}건 ${won(reason.amount)} — 발주오라는 ${monthNumber}월에서 빼고, DB센터 세금계산서는 주문한 달에서 빼요`;
    case "csLater":
      return `${monthNumber}월 주문을 다음 달 뒤에 취소·반품 ${reason.count}건 ${won(reason.amount)} — 발주오라는 처리한 달에서 빼고, DB센터 세금계산서는 ${monthNumber}월에서 빼요(${monthNumber}월분을 이미 냈으면 '발행 완료'에서 수정세금계산서 — 작성일자는 처리한 날)`;
    case "voucher":
      return `발주오라 매출전표 ${reason.amount > 0 ? "+" : ""}${won(reason.amount)} — DB센터 세금계산서에는 없어요(발주오라에서 무슨 전표인지 확인해 주세요)`;
    case "pending":
      return `주문대기 ${reason.count}줄 ${won(reason.amount)} — 발주오라는 셈, DB센터는 주문접수 뒤에 세요`;
    case "refundHold":
      return `발주오라 처리 전 취소·반품 ${reason.count}건 ${won(reason.amount)}${reason.refunded > 0 ? `(그중 ${reason.refunded}건은 DB센터에서 이미 환불)` : ""} — 발주오라는 아직 매출로 세고, DB센터 세금계산서는 환불할 것이라 빼요`;
    case "legacy":
      return `예전 동기화로 받은 줄 ${reason.count}개는 취소·반품 날짜를 몰라 주문한 달로 셌어요(주문 동기화를 한 번 더 하면 맞춰져요)`;
  }
}
