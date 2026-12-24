// 발주오라 판매·매출처(2026-11-23, 관리자 요청 "1차 개발"): 책갈피가 보내는 주문 줄·매출처 모양과 홈택스 일괄발급 엑셀 만들기.
// - 매출로 치는 주문: 주문대기(입금 전)·삭제·취소 상태는 뺍니다. 취소·반품 수량은 발주오라가 준 남은 수량(netQuantity)으로 이미 빠져 있습니다.
// - 홈택스 양식: 관리자가 올려 준 홈택스 "엑셀 업로드 양식"(전자세금계산서-일반 59칸 / 전자계산서-일반 54칸)과 칸·글자를 똑같이 맞춥니다.
//   모든 칸은 글자(텍스트)로 넣고(양식이 전부 텍스트 형식, '10000.0' 같은 소수 표기는 오류), 7행부터 최대 100건입니다.
//   양식 안내: "발급가능한 파일 확장자는 XLS, XLSX 입니다."
// - 월 합계로 매출처마다 1장(과세 → 세금계산서, 면세 → 계산서). 작성일자는 그 달 말일, 품목은 4줄까지(많으면 "OO 외 N건").

export const SALES_EXCLUDED_STATUSES = ["pending", "deleted", "cancelled", "canceled"];

/** 매출로 치는 주문 상태인지(주문대기·삭제·취소는 아님) */
export function isRevenueStatus(status: string | null | undefined) {
  const value = String(status ?? "").trim().toLowerCase();
  return !SALES_EXCLUDED_STATUSES.includes(value);
}

/** 발주오라 시각(ISO, UTC) → 한국 날짜 YYYY-MM-DD. 이미 날짜만 있으면 그대로. */
export function seoulDateOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const time = Date.parse(text);
  if (!Number.isFinite(time)) return null;
  return new Date(time + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 책갈피가 보내는 주문 상품 줄(받는 사람 이름·연락처는 보내지 않음) */
export type BaljuoraSalesLineInput = {
  id: string;
  orderId: string | null;
  orderedAt: string | null;
  status: string | null;
  productId: string | null;
  productCode: string | null;
  productName: string;
  supplierId: string | null;
  supplierName: string | null;
  sellerId: string | null;
  sellerName: string | null;
  quantity: number;
  netQuantity: number;
  supplyPrice: number;
  purchaseCost: number | null;
  salesShippingFee: number;
  purchaseShippingFee: number;
  // 2026-11-29 3차(책갈피 1.13.0): 주문(order)의 상태와 취소·반품·교환 요청(csRequests). 예전 책갈피면 없음(undefined).
  orderStatus?: string | null;
  cs?: BaljuoraCsRequest[] | null;
  // 2026-12-01(책갈피 1.17.0): 발주 시각(ISO)과 발주오라가 발주 시각 칸을 줬는지(칸이 있는데 비어 있으면 아직 발주 전). 예전 책갈피면 없음.
  purchasedAt?: string | null;
  purchaseKnown?: boolean;
};

// ─── 발주 시각(2026-12-01 관리자 요청 "발주일 기준으로 주 정산 맞추는 것도 진행해줘", migration 042, 책갈피 1.17.0) ──────────
// 발주오라 매입처관리대장은 '발주'를 주문한 때가 아니라 발주한 때(상세내역 '발주일자' · 회계코드)에 적습니다
// (예: 11월 1일(일) 주문 → 11월 2일(월) 오전 9시 발주 → 11월 2일 · 11월 2일이 든 주). 공급사 정산 장부도 같은 날로 셉니다.
// 판매 줄 칸 purchasedAt: ISO 시각 = 발주한 때 · "none" = 발주오라가 발주 시각 칸을 줬는데 비어 있음(아직 발주 전) · null = 모름(예전 동기화 줄)
export const PURCHASE_NOT_YET = "none";
// 발주 전 상태(발주오라 주문대기·주문접수)
const PRE_PURCHASE_STATUSES = ["pending", "accepted"];

/** 책갈피가 보낸 발주 시각 → 판매 줄에 저장할 값(ISO로 맞춤 — 기간 거르기를 글자 비교로 함) */
export function purchaseColumnValue(purchasedAt: unknown, known: unknown): string | null {
  if (typeof purchasedAt === "string" && purchasedAt.trim()) {
    const time = Date.parse(purchasedAt.trim());
    if (Number.isFinite(time)) return new Date(time).toISOString();
  }
  return known === true ? PURCHASE_NOT_YET : null;
}

/** 아직 발주하지 않은 줄인지: 발주오라가 발주 시각 칸을 줬는데 비어 있고 상태도 발주 전(주문대기·주문접수) */
export function notYetPurchased(line: { purchasedAt?: string | null; status?: string | null }) {
  return line.purchasedAt === PURCHASE_NOT_YET && PRE_PURCHASE_STATUSES.includes(String(line.status ?? "").trim().toLowerCase());
}

/**
 * 정산 장부 '발주'가 들어가는 날(한국 날짜): 발주 시각 → 아직 발주 전이면 null(발주오라 매입처관리대장에 아직 없음)
 * → 모르면 주문일(예전 동기화 줄 · 발주 시각 칸이 비었는데 상태는 발주 뒤인 줄). 발주 시각이 주문일보다 앞이면(있을 수 없음) 주문일.
 */
export function purchaseEntryDate(line: { purchasedAt?: string | null; status?: string | null; saleDate: string }): string | null {
  const date = line.purchasedAt && line.purchasedAt !== PURCHASE_NOT_YET ? seoulDateOf(line.purchasedAt) : null;
  if (date) return date < line.saleDate ? line.saleDate : date;
  if (notYetPurchased(line)) return null;
  return line.saleDate;
}

/** 한국 날짜 하루의 시작 시각(ISO, UTC) — 발주 시각 칸을 기간으로 거를 때 */
export function seoulDayStartIso(date: string) {
  return new Date(Date.parse(`${date}T00:00:00+09:00`)).toISOString();
}

/**
 * 발주오라 취소·반품·교환 요청(2026-11-29 3차, 관리자 신고 "DB센터 취소·반품 1,424,395 · 발주오라 −1,402,725 — 동기화가 발주오라 DB를
 * 그대로 가져와 똑같이"): 발주오라 주문 상품 줄의 csRequests 칸 그대로(발주오라 주문 관리 화면이 CS 줄을 만드는 공개 화면 코드 6598 확인).
 *   type   csType: cancel(취소)·return(반품)·exchange(교환)
 *   status received(접수)·confirmed(완료) — 남은 수량(effectiveQuantity)은 완료된 요청만 뺍니다
 *   quantity csQuantity · at createdAt
 *   supply   returnTotalSupplyPrice(매출 취소/반품 금액, 없으면 공급가 × CS 수량)
 *   purchase returnTotalPurchaseCost(매입 취소/반품 금액, 없으면 매입원가 × CS 수량)
 *   salesShip·salesCollect       returnSalesShippingFee(매출 배송비 환불)·collectionSalesShippingFee(회수비)
 *   purchaseShip·purchaseCollect returnPurchaseShippingFee·collectionPurchaseShippingFee(매입)
 * 발주오라 화면 규칙: 취소 = 배송비 환불만, 반품·교환 = 환불 − 회수비. 그래서 전량 취소된 줄이라도 배송비를 모두 돌려주지는 않습니다
 * (예전 DB센터는 '전량 취소·반품 줄의 배송비를 모두 환불'로 짐작해 11월 매출 취소/반품이 21,670원 많았음).
 */
export type BaljuoraCsRequest = {
  type: string | null;
  status: string | null;
  quantity: number;
  at: string | null;
  supply: number | null;
  purchase: number | null;
  salesShip: number | null;
  salesCollect: number | null;
  purchaseShip: number | null;
  purchaseCollect: number | null;
  // 2026-11-29 4차(책갈피 1.13.1): 처리(완료)한 때 confirmedAt — 예전 책갈피 기록은 없음(undefined·null)
  confirmedAt?: string | null;
};

export type CsAmounts = {
  // 매출 취소/반품(c) = 상품 금액 + 배송비(환불 − 회수비)
  salesGoods: number;
  salesShipping: number;
  // 매입 취소/반품(g)
  purchaseGoods: number;
  purchaseShipping: number;
  quantity: number;
  count: number;
};

const CS_DONE_STATUSES = ["confirmed", "completed", "complete", "done"];
const CS_MAX_REQUESTS = 30;

function csMoney(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
  if (!Number.isFinite(number)) return null;
  return Math.round(Math.max(-1_000_000_000, Math.min(1_000_000_000, number)));
}

function csText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  return text ? text.slice(0, max) : null;
}

/** 책갈피가 보낸 csRequests 정리(배열이 아니면 null = 읽지 못함, 빈 배열 = 요청 없음) */
export function cleanCsRequests(raw: unknown): BaljuoraCsRequest[] | null {
  if (!Array.isArray(raw)) return null;
  const list: BaljuoraCsRequest[] = [];
  for (const item of raw.slice(0, CS_MAX_REQUESTS)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const quantity = csMoney(record.quantity);
    list.push({
      type: csText(record.type, 20),
      status: csText(record.status, 20),
      quantity: quantity === null ? 0 : Math.max(0, Math.min(1_000_000, quantity)),
      at: typeof record.at === "string" && record.at.trim() ? record.at.trim().slice(0, 40) : null,
      supply: csMoney(record.supply),
      purchase: csMoney(record.purchase),
      salesShip: csMoney(record.salesShip),
      salesCollect: csMoney(record.salesCollect),
      purchaseShip: csMoney(record.purchaseShip),
      purchaseCollect: csMoney(record.purchaseCollect),
      confirmedAt: typeof record.confirmedAt === "string" && record.confirmedAt.trim() ? record.confirmedAt.trim().slice(0, 40) : null
    });
  }
  return list;
}

/** 완료된(남은 수량에서 빠진) 취소·반품·교환 요청인지 */
export function csRequestDone(request: Pick<BaljuoraCsRequest, "status">) {
  return CS_DONE_STATUSES.includes(String(request.status ?? "").trim().toLowerCase());
}

/**
 * 한 주문 상품 줄의 취소·반품 금액(발주오라 주문 관리 화면과 같은 계산). 기본은 완료된 요청만(all이면 접수된 요청도 — 서버 기록에서 견줘 봄).
 * unitCost를 모르면 매입 금액 칸이 없는 요청의 매입 상품 금액은 0원입니다.
 */
export function csAmountsOf(requests: BaljuoraCsRequest[], unitPrice: number, unitCost: number | null, options: { all?: boolean } = {}): CsAmounts {
  const amounts: CsAmounts = { salesGoods: 0, salesShipping: 0, purchaseGoods: 0, purchaseShipping: 0, quantity: 0, count: 0 };
  for (const request of requests) {
    if (!options.all && !csRequestDone(request)) continue;
    if (options.all && csRequestWithdrawn(request)) continue;
    const one = csRequestAmounts(request, unitPrice, unitCost);
    amounts.count += 1;
    amounts.quantity += request.quantity;
    amounts.salesGoods += one.salesGoods;
    amounts.salesShipping += one.salesShipping;
    amounts.purchaseGoods += one.purchaseGoods;
    amounts.purchaseShipping += one.purchaseShipping;
  }
  return amounts;
}

/** 거절·철회·삭제된 요청(접수된 요청까지 셀 때도 빼는 것) */
export function csRequestWithdrawn(request: Pick<BaljuoraCsRequest, "status">) {
  return /^(rejected|withdrawn|cancelled|canceled|deleted)$/.test(String(request.status ?? "").trim().toLowerCase());
}

/**
 * 아직 발주오라가 처리(완료)하지 않은 취소·반품 요청(2026-12-24 관리자 요청 "환불하면 세금계산서를 낼 이유가 없다 — (주) 두고홀딩스가 환불한 것을
 * 세금계산서로 내면 잘못 발행"): 철회·거절되지 않았고 완료 전인 취소·반품(교환은 돈이 오가지 않아 뺌). 완료된 요청은 csSalesAmount로 이미 빠져
 * 있어 여기에 넣지 않아요. index = cleanCsRequests 목록의 순번(환불 송금 열쇠 refundItemKey와 같음).
 */
export function openRefundRequests(requests: BaljuoraCsRequest[]) {
  const open: Array<{ request: BaljuoraCsRequest; index: number; type: "cancel" | "return" }> = [];
  requests.forEach((request, index) => {
    const type = String(request.type ?? "").trim().toLowerCase();
    if ((type === "cancel" || type === "return") && !csRequestDone(request) && !csRequestWithdrawn(request)) open.push({ request, index, type });
  });
  return open;
}

/** 요청 하나의 금액(취소 = 배송비 환불만, 반품·교환 = 환불 − 회수비, 상품 금액 칸이 없으면 공급가·매입원가 × CS 수량) */
export function csRequestAmounts(request: BaljuoraCsRequest, unitPrice: number, unitCost: number | null) {
  const type = String(request.type ?? "").toLowerCase();
  const salesGoods = request.supply ?? Math.round(unitPrice * request.quantity);
  const purchaseGoods = request.purchase ?? Math.round((unitCost ?? 0) * request.quantity);
  let salesShipping = 0;
  let purchaseShipping = 0;
  if (type === "cancel") {
    salesShipping = request.salesShip ?? 0;
    purchaseShipping = request.purchaseShip ?? 0;
  } else if (type === "return" || type === "exchange") {
    salesShipping = (request.salesShip ?? 0) - (request.salesCollect ?? 0);
    purchaseShipping = (request.purchaseShip ?? 0) - (request.purchaseCollect ?? 0);
  }
  return { salesGoods, salesShipping, purchaseGoods, purchaseShipping };
}

/**
 * 발주오라 매출·매입 취소/반품(c·g)을 어느 기간에 어떤 요청으로 넣는지(2026-11-29 4차, 관리자 신고 "상품·주문 동기화를 완벽하게 했는데도
 * 이번달 취소·반품 발주오라 −1,402,725 · DB센터 1,378,525, 매입 −1,287,750 · 1,267,750, 저번달도 다름"): 책갈피 1.13.0으로 이번달 줄 414개의
 * 요청을 모두 읽었는데 이번달 c가 24,200원(g 20,000원) 적고 저번달은 11,400원(8,150원) 많았습니다(주문건수·취소/반품건수·매출·배송비·매입은 같음).
 * 발주오라 통계가 요청을 어떻게 세는지는 공개되지 않아 — 주문일 기준인지 접수일·처리일 기준인지, 완료 전(접수) 요청·교환·주문대기 줄의 취소도
 * 넣는지 — 가능한 규칙을 모두 계산해 주문 동기화 때 발주오라 숫자(기간별 실매출·실매입, 매출처·상품 TOP)와 가장 많이 맞는 것을 고릅니다
 * (sales-basis `cs`, 같은 점수면 기본 규칙). 공급사 정산·거래명세서는 이 규칙과 상관없이 주문일 기준 완료된 요청 그대로입니다.
 *   date     order = 그 줄의 주문일 · created = 요청 접수일(createdAt) · confirmed = 처리일(confirmedAt, 없으면 접수일)
 *   status   done = 완료된 요청만 · all = 접수만 된 요청도
 *   exchange 교환 요청 금액도 넣을지
 *   lines    counted = 매출로 세는 줄만(주문대기·취소·삭제 줄 뺌) · any = 주문대기·취소 줄의 요청도(삭제 줄만 뺌)
 */
export type CsRule = { date: "order" | "created" | "confirmed"; status: "done" | "all"; exchange: boolean; lines: "counted" | "any" };
export const DEFAULT_CS_RULE: CsRule = { date: "order", status: "done", exchange: true, lines: "counted" };
const CS_RULE_DATES = ["order", "created", "confirmed"] as const;

export function sameCsRule(first: CsRule, second: CsRule) {
  return first.date === second.date && first.status === second.status && first.exchange === second.exchange && first.lines === second.lines;
}

/** 맞춰 볼 규칙 전부(기본 규칙이 맨 앞 — 점수가 같으면 앞의 것) */
export function csRuleCandidates(): CsRule[] {
  const list: CsRule[] = [DEFAULT_CS_RULE];
  for (const date of CS_RULE_DATES) {
    for (const status of ["done", "all"] as const) {
      for (const exchange of [true, false]) {
        for (const lines of ["counted", "any"] as const) {
          const rule = { date, status, exchange, lines };
          if (!list.some((item) => sameCsRule(item, rule))) list.push(rule);
        }
      }
    }
  }
  return list;
}

export function cleanCsRule(value: unknown): CsRule | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (!(CS_RULE_DATES as readonly unknown[]).includes(record.date)) return null;
  if (record.status !== "done" && record.status !== "all") return null;
  if (typeof record.exchange !== "boolean") return null;
  if (record.lines !== "counted" && record.lines !== "any") return null;
  return { date: record.date as CsRule["date"], status: record.status, exchange: record.exchange, lines: record.lines };
}

/** 화면 설명("취소·반품: 주문일 기준 · 완료된 요청 · 교환 포함") */
export function describeCsRule(rule: CsRule) {
  return [
    rule.date === "order" ? "주문일 기준" : rule.date === "created" ? "취소·반품 접수일 기준" : "취소·반품 처리일 기준",
    rule.status === "done" ? "완료된 요청" : "접수된 요청도",
    rule.exchange ? "교환 포함" : "교환 뺌",
    ...(rule.lines === "any" ? ["주문대기 줄의 취소도"] : [])
  ].join(" · ");
}

/** 이 규칙으로 세는 요청인지(상태·교환) */
export function csRequestCounts(request: BaljuoraCsRequest, rule: CsRule) {
  if (rule.status === "done" ? !csRequestDone(request) : csRequestWithdrawn(request)) return false;
  if (!rule.exchange && String(request.type ?? "").toLowerCase() === "exchange") return false;
  return true;
}

/** 이 규칙에서 요청 금액이 들어가는 날(한국 날짜) — 날짜를 모르면 주문일 */
export function csRequestDate(request: BaljuoraCsRequest, rule: CsRule, orderDate: string) {
  if (rule.date === "order") return orderDate;
  const at = rule.date === "confirmed" ? request.confirmedAt || request.at : request.at;
  return seoulDateOf(at) ?? orderDate;
}

/** 책갈피가 보내는 매출처(셀러) 회원(계좌·비밀번호·사업자등록증 파일은 보내지 않음) */
export type BaljuoraBuyerInput = {
  id: string;
  companyName: string;
  representativeName: string | null;
  businessNumber: string | null;
  businessType: string | null;
  businessCategory: string | null;
  email: string | null;
  phone: string | null;
  managerName: string | null;
  zipCode: string | null;
  address: string | null;
  addressDetail: string | null;
  groupId: string | null;
  groupName: string | null;
  status: string | null;
  orderAcceptType: string | null;
  username: string | null;
  lastLoginAt: string | null;
  joinedAt: string | null;
};

/**
 * 책갈피가 보내는 발주오라 매입처(거래처 관리 > 매입처, GET merchant/suppliers — 발주오라 화면 코드 getMerchantSuppliers 확인, 2026-11-27).
 * 운영 홈 '주문 동기화'가 DB센터 공급사 관리에 없는 매입처를 새로 등록할 때 씁니다. 계좌·비밀번호·서류 파일은 보내지 않습니다.
 */
export type BaljuoraSupplierInput = {
  id: string;
  name: string;
  representativeName: string | null;
  businessNumber: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  // 발주오라에서 쓰는 매입처인지(모르면 null — 쓰는 것으로 봄)
  isActive: boolean | null;
};
export const MAX_SUPPLIERS_PER_POST = 2000;

/** 매입처 이름 비교: 띄어쓰기·기호·(주)·㈜·주식회사·(유)·유한회사는 무시합니다(책갈피 supplierNameKey와 같은 규칙). */
export function supplierNameKey(value: string | null | undefined) {
  return String(value ?? "").toLowerCase().replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").replace(/[^0-9a-z가-힣]/g, "");
}

/**
 * 발주오라 주문 상품 줄 상태(발주오라 주문 관리 탭과 같은 이름·순서, 화면 코드의 주문 상태 값 확인 2026-11-27).
 * 발주오라 대시보드 '최근 7일간 주문 현황'처럼 취소·반품 처리가 있어도 줄의 상태(배송완료 등)로 세고(2026-11-29 — 예전에는 남은 수량 0인 줄을
 * 취소로 빼서 배송완료·전체주문이 발주오라보다 적었음), 상태가 취소(cancelled)인 줄만 따로 셉니다. 삭제(deleted)는 세지 않습니다.
 * 취소·반품 처리된 줄(수량보다 남은 수량이 적음)은 `orderLineHasCs`로 따로 셉니다.
 */
export const ORDER_STATUS_ORDER = ["pending", "accepted", "purchased", "preparing", "shipping", "delivered"] as const;
export type OrderStatusKey = (typeof ORDER_STATUS_ORDER)[number];
export const ORDER_STATUS_LABELS: Record<OrderStatusKey | "cancelled" | "other", string> = {
  pending: "주문대기",
  accepted: "주문접수",
  purchased: "발주완료",
  preparing: "배송준비중",
  shipping: "배송중",
  delivered: "배송완료",
  cancelled: "취소",
  other: "기타"
};

/** 주문 상품 줄 하나가 어느 칸으로 세어지는지(삭제는 null, 취소·반품 처리가 있어도 상태대로) */
export function orderStatusBucket(status: string | null | undefined): OrderStatusKey | "cancelled" | "other" | null {
  const value = String(status ?? "").trim().toLowerCase();
  if (value === "deleted") return null;
  if (value === "cancelled" || value === "canceled") return "cancelled";
  return (ORDER_STATUS_ORDER as readonly string[]).includes(value) ? value as OrderStatusKey : "other";
}

/** 취소·반품 처리가 있는 주문 상품 줄(상태가 취소이거나 남은 수량이 주문 수량보다 적음) */
export function orderLineHasCs(status: string | null | undefined, quantity: number, netQuantity: number) {
  return orderStatusBucket(status) === "cancelled" || (quantity > 0 && netQuantity < quantity);
}

/**
 * 최근 7일 주문 현황을 어느 상태로 셀지(2026-11-29 3차, 관리자 신고 "발주오라 주문대기 6·주문접수 2·배송완료 89 · DB센터 9·12·77,
 * 전체 127 · 128"): 차이 13줄이 그 기간 취소 처리 13건과 같았습니다 — 발주오라는 전량 취소된 상품 줄의 상태가 취소한 때(주문대기·주문접수)에
 * 멈춰 있어도 그 줄을 **주문(order)의 상태**로 셉니다(같은 주문의 다른 상품이 배송완료면 배송완료, 주문 전체가 취소면 세지 않음).
 *  - "cs"(기본): 남은 수량이 있는 줄은 줄의 상태, 전량 취소·반품된 줄만 주문 상태(책갈피 1.13.0이 보낸 orderStatus) → 없으면 같은 주문의
 *    남은 줄 상태(가장 많이 진행된 것) → 남은 줄도 없으면 출고 전 취소(발주오라 취소 요청, 모르면 줄 상태가 주문대기~배송준비중)는 주문 전체가
 *    취소된 것으로(전체주문에서 빠짐), 배송 뒤 반품은 줄 상태 그대로
 *  - "order": 모든 줄을 주문 상태로(주문 상태를 모르면 "cs"와 같음)
 *  - "item": 줄의 상태 그대로(2026-11-29 2차까지)
 * 발주오라 숫자와 가장 많이 맞는 것을 주문 동기화 때 고릅니다(sales-basis `recentRule`, 같은 점수면 앞의 것).
 *
 * 2026-11-29 4차: 1.13.0 동기화 뒤 기록으로 보니 그 13줄은 같은 주문의 다른 상품이 없는 줄이었고(규칙 cs가 13줄을 모두 뺌), 발주오라에만 있는
 * 배송완료 12줄은 기간 차이였습니다(아래 RecentWindowKind). 발주오라 주문 관리 목록이 전량 취소·반품된 줄을 숨기는 것과 같은
 *  - "hide": 남은 수량이 없는 줄(전량 취소·반품)은 모두 빼고, 나머지는 줄 상태 그대로
 * 를 후보에 더했습니다(지금 숫자로는 cs와 같고, 같은 주문에 남은 상품이 있거나 배송 뒤 전량 반품된 줄이 생기면 달라짐 — 주문 동기화 때마다 다시 고름,
 * 같은 점수면 cs).
 */
export type RecentStatusRule = "hide" | "cs" | "order" | "item";
export const RECENT_STATUS_RULES: RecentStatusRule[] = ["cs", "hide", "order", "item"];

export function cleanRecentRule(value: unknown): RecentStatusRule | null {
  return (RECENT_STATUS_RULES as unknown[]).includes(value) ? value as RecentStatusRule : null;
}

// csCancel: 완료된 발주오라 취소(cancel) 요청이 있는지(true) · 요청은 읽었는데 취소는 없음(false = 반품·교환) · 모름(null, 예전 동기화)
export type RecentStatusLine = { id: string; orderId: string | null; status: string | null; orderStatus?: string | null; quantity: number; netQuantity: number; csCancel?: boolean | null };

// 출고 전 상태(이때 전량 취소·반품 처리된 줄은 취소로 봄)
const PRE_SHIPMENT_STATUSES = ["pending", "accepted", "purchased", "preparing"];

function statusRank(status: string | null | undefined) {
  return (ORDER_STATUS_ORDER as readonly string[]).indexOf(String(status ?? "").trim().toLowerCase());
}

/** 저장된 취소·반품 요청(csJson)에 완료된 취소 요청이 있는지(읽지 못한 줄은 null) */
export function csHasDoneCancel(json: string | null | undefined): boolean | null {
  if (!json) return null;
  try {
    const list = cleanCsRequests(JSON.parse(json));
    if (!list) return null;
    return list.some((request) => request.type === "cancel" && csRequestDone(request));
  } catch {
    return null;
  }
}

/** 줄마다 최근 7일 주문 현황에서 셀 상태(줄 id → 상태, 세는 칸은 orderStatusBucket) */
export function effectiveOrderStatuses(lines: RecentStatusLine[], rule: RecentStatusRule): Map<string, string | null> {
  const result = new Map<string, string | null>();
  if (rule === "item") {
    for (const line of lines) result.set(line.id, line.status);
    return result;
  }
  if (rule === "hide") {
    for (const line of lines) {
      const own = String(line.status ?? "").trim().toLowerCase();
      const fullCs = line.quantity > 0 && !(line.netQuantity > 0);
      result.set(line.id, own !== "deleted" && fullCs ? "cancelled" : line.status);
    }
    return result;
  }
  // 같은 주문의 남은 줄(남은 수량 > 0, 상태가 6단계 중 하나) 중 가장 많이 진행된 상태
  const active = new Map<string, string>();
  for (const line of lines) {
    if (!line.orderId || !(line.netQuantity > 0)) continue;
    const rank = statusRank(line.status);
    if (rank < 0) continue;
    const current = active.get(line.orderId);
    if (current === undefined || statusRank(current) < rank) active.set(line.orderId, String(line.status).trim().toLowerCase());
  }
  for (const line of lines) {
    const own = String(line.status ?? "").trim().toLowerCase();
    const orderStatus = String(line.orderStatus ?? "").trim().toLowerCase() || null;
    if (own === "deleted") { result.set(line.id, own); continue; }
    if (rule === "order" && orderStatus) { result.set(line.id, orderStatus); continue; }
    const fullCs = line.quantity > 0 && !(line.netQuantity > 0);
    if (!fullCs) { result.set(line.id, line.status); continue; }
    const follow = orderStatus || (line.orderId ? active.get(line.orderId) : undefined);
    if (follow) { result.set(line.id, follow); continue; }
    const cancelled = line.csCancel === true || (line.csCancel !== false && PRE_SHIPMENT_STATUSES.includes(own));
    result.set(line.id, cancelled ? "cancelled" : line.status);
  }
  return result;
}

/**
 * '최근 7일'을 어디부터 셀지(2026-11-29 4차): 1.13.0 동기화 뒤에도 발주오라 배송완료가 DB센터보다 12줄 많았고(13:31·16:32 두 번 모두 12줄),
 * 나머지 칸은 같았습니다 — 발주오라가 DB센터(오늘 포함 7일, 한국 날짜)보다 앞쪽(오래된, 대부분 배송완료) 줄을 더 셉니다. 발주오라 서버의 기간 계산이
 * 공개되지 않아 후보를 모두 세어 주문 동기화 때 발주오라 7칸(전체·상태 6칸)과 가장 많이 맞는 것을 고릅니다(sales-basis `recentWindow`).
 *   kst7    오늘 포함 7일(한국 날짜) — 2026-11-29 3차까지
 *   kst8    오늘 포함 8일(한국 날짜, 오늘 − 7일 0시부터)
 *   utc7    발주오라를 읽은 때 − 7일의 UTC 0시(한국 9시)부터
 *   rolling 발주오라를 읽은 때 − 7×24시간부터
 * since가 있으면 주문 시각(orderedAt)이 그 뒤인 줄만(주문 시각을 모르는 줄은 날짜로만) 셉니다.
 */
export type RecentWindowKind = "kst7" | "kst8" | "utc7" | "rolling";
export const RECENT_WINDOWS: RecentWindowKind[] = ["kst7", "kst8", "utc7", "rolling"];

export function cleanRecentWindow(value: unknown): RecentWindowKind | null {
  return (RECENT_WINDOWS as unknown[]).includes(value) ? value as RecentWindowKind : null;
}

function shiftDateKey(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** 기간 후보 → 주문일(한국 날짜) from~to + 주문 시각 since(ISO, 없으면 null). at = 발주오라 숫자를 읽은 때(또는 지금). */
export function recentWindowOf(kind: RecentWindowKind, at: Date | string | number, days = 7): { from: string; to: string; since: string | null } {
  const time = at instanceof Date ? at.getTime() : typeof at === "number" ? at : Date.parse(at);
  const now = Number.isFinite(time) ? time : Date.now();
  const to = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
  const span = Math.max(1, Math.round(days));
  if (kind === "kst7") return { from: shiftDateKey(to, -(span - 1)), to, since: null };
  if (kind === "kst8") return { from: shiftDateKey(to, -span), to, since: null };
  const start = kind === "utc7"
    ? Date.parse(`${new Date(now - span * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`)
    : now - span * 86_400_000;
  return { from: new Date(start + 9 * 3600_000).toISOString().slice(0, 10), to, since: new Date(start).toISOString() };
}

/** 이 줄이 기간 안인지(since가 있으면 주문 시각으로도) */
export function inRecentWindow(line: { saleDate?: string | null; orderedAt?: string | null }, window: { from: string; to: string; since: string | null }) {
  const date = line.saleDate ?? seoulDateOf(line.orderedAt ?? null);
  if (!date || date < window.from || date > window.to) return false;
  if (!window.since || !line.orderedAt) return true;
  const ordered = Date.parse(line.orderedAt);
  return !Number.isFinite(ordered) || ordered >= Date.parse(window.since);
}

/** 화면 설명 */
export function describeRecentWindow(kind: RecentWindowKind) {
  return kind === "kst7" ? "오늘 포함 7일" : kind === "kst8" ? "오늘 포함 8일(7일 전 0시부터)" : kind === "utc7" ? "7일 전 오전 9시부터" : "발주오라를 읽은 때부터 7×24시간";
}

/** DB센터에서 고칠 수 있는 세금계산서용 매출처 칸 */
export const BUYER_OVERRIDE_FIELDS = ["companyName", "representativeName", "businessNumber", "businessType", "businessCategory", "email", "address", "addressDetail"] as const;
export type BuyerOverrideField = (typeof BUYER_OVERRIDE_FIELDS)[number];
export type BuyerOverrides = Partial<Record<BuyerOverrideField, string>>;
export const BUYER_FIELD_LABELS: Record<BuyerOverrideField, string> = {
  companyName: "상호",
  representativeName: "대표자",
  businessNumber: "사업자등록번호",
  businessType: "업태",
  businessCategory: "종목",
  email: "세금계산서 이메일",
  address: "사업장 주소",
  addressDetail: "상세 주소"
};

// ─── 홈택스 일괄발급 양식 ─────────────────────────────────────────────────────

export type HometaxKind = "taxable" | "exempt";
export const HOMETAX_KIND_LABELS: Record<HometaxKind, string> = { taxable: "세금계산서(과세)", exempt: "계산서(면세)" };
export const HOMETAX_MAX_ROWS = 100;
export const HOMETAX_DATA_START_ROW = 7;
export const HOMETAX_SHEET_NAME = "엑셀업로드양식";

const TAX_INVOICE_TITLE = "엑셀 업로드 양식(전자세금계산서-일반(영세율)) - 100건 이하";
const TAX_INVOICE_HEADERS = [
  "전자(세금)계산서 종류\n(01:일반, 02:영세율)",
  "작성일자",
  "공급자 등록번호\n(\"-\" 없이 입력)",
  "공급자\n 종사업장번호",
  "공급자 상호",
  "공급자 성명",
  "공급자 사업장주소",
  "공급자 업태",
  "공급자 종목",
  "공급자 이메일",
  "공급받는자 등록번호\n(\"-\" 없이 입력)",
  "공급받는자 \n종사업장번호",
  "공급받는자 상호 ",
  "공급받는자 성명",
  "공급받는자 사업장주소",
  "공급받는자 업태",
  "공급받는자 종목",
  "공급받는자 이메일1",
  "공급받는자 이메일2",
  "공급가액\n합계",
  "세액\n합계",
  "비고",
  "일자1\n(2자리, 작성년월 제외)",
  "품목1",
  "규격1",
  "수량1",
  "단가1",
  "공급가액1",
  "세액1",
  "품목비고1",
  "일자2\n(2자리, 작성년월 제외)",
  "품목2",
  "규격2",
  "수량2",
  "단가2",
  "공급가액2",
  "세액2",
  "품목비고2",
  "일자3\n(2자리, 작성년월 제외)",
  "품목3",
  "규격3",
  "수량3",
  "단가3",
  "공급가액3",
  "세액3",
  "품목비고3",
  "일자4\n(2자리, 작성년월 제외)",
  "품목4",
  "규격4",
  "수량4",
  "단가4",
  "공급가액4",
  "세액4",
  "품목비고4",
  "현금",
  "수표",
  "어음",
  "외상미수금",
  "영수(01),\n청구(02)",
];
const TAX_INVOICE_REQUIRED = [0, 1, 2, 4, 5, 10, 12, 13, 19, 20, 22, 27, 28, 58];
const TAX_INVOICE_WIDTHS = [5006, 2446, 3726, 3271, 3271, 2759, 6115, 2759, 2759, 4437, 4721, 3100, 3726, 3726, 5233, 3726, 3726, 4465, 5034, 2446, 1934, 1280, 2872, 2759, 3527, 1564, 1678, 2446, 1934, 2360, 2844, 2759, 3527, 1507, 1678, 2446, 1934, 2360, 2759, 2588, 2986, 1507, 1678, 2446, 1934, 2360, 2645, 2588, 2986, 1507, 1678, 2446, 1934, 2360, 2190, 1934, 2190, 2588, 2247];
const TAX_INVOICE_HEIGHTS = [630, 840, 900, 1920, 1695, 930, 480];
const TAX_INVOICE_INTRO = [
  "○ 필수항목(주황색)은 반드시 입력하셔야 합니다.\n     > 아래 '항목설명' 및 '올바른 예시' 시트를 참고하여 작성하시기 바랍니다.",
  "○ 임의로 양식을 변경[행 또는 열 추가 삭제 등]하는 경우 발급시 오류가 발생할 수 있으므로, 정해진 양식으로 작성하시기 바랍니다\n     > 실제 업로드할 DATA는 7행부터 입력하여야 하며, 최대 100건까지 입력이 가능합니다.(100건 초과 자료는 처리 안되며, 발급은 최대 50건씩 처리가능합니다)",
  "     > 거래한 재화 또는 용역에 맞는 전자(세금)계산서 종류코드(01, 02)를 정확히 입력하셔야 합니다.\n     > 품목은 1건 이상 입력해야 합니다.\n     > 공급받는자 등록번호는 사업자등록번호, 주민등록번호를 입력할 수 있습니다. \n        외국인의 경우 공급받는자 등록번호(C열)에 '9999999999999'를 입력하시고, 비고란(N열)에  외국인등록번호 또는 여권번호를 입력하시기 바랍니다.\n     > 마지막 열(오른쪽 끝)의 '영수(01), 청구(02)'는 필수 항목이니 누락하지 마시기 바랍니다.(영수 : 대가를 받은 경우, 청구 : 대가를 아직 못 받은 경우)",
  "○ 처음 사용자께서는 '올바른 예시' 시트에 있는 내용을 복사ᆞ붙여넣기 하신 후 내용을 수정하시면 오류 없이 쉽게 발급하실 수 있습니다.\n     > 오류발생시 '잘못된 예시' 시트에 있는 내용들을 참고하시면 대표적인 오류 원인을 확인할 수 있습니다. \n○ 발급가능한 파일 확장자는 XLS, XLSX 입니다.\n○ 일괄발급에 도움을 받고자 하시면 국세상담센터(국번없이 126번→ 1번 → 2번)로 문의주시기 바랍니다.",
];
const INVOICE_TITLE = "엑셀 업로드 양식(전자계산서-일반)";
const INVOICE_HEADERS = [
  "전자(세금)계산서 종류\n(05::일반)",
  "작성일자",
  "공급자 등록번호\n(\"-\" 없이 입력)",
  "공급자\n 종사업장번호",
  "공급자 상호",
  "공급자 성명",
  "공급자 사업장주소",
  "공급자 업태",
  "공급자 종목",
  "공급자 이메일",
  "공급받는자 등록번호\n(\"-\" 없이 입력)",
  "공급받는자 \n종사업장번호",
  "공급받는자 상호",
  "공급받는자 성명",
  "공급받는자 사업장주소",
  "공급받는자 업태",
  "공급받는자 종목",
  "공급받는자 이메일1",
  "공급받는자 이메일2",
  "공급가액\n합계",
  "비고",
  "일자1\n(2자리, 작성년월 제외)",
  "품목1",
  "규격1",
  "수량1",
  "단가1",
  "공급가액1",
  "품목비고1",
  "일자2\n(2자리, 작성년월 제외)",
  "품목2",
  "규격2",
  "수량2",
  "단가2",
  "공급가액2",
  "품목비고2",
  "일자3\n(2자리, 작성년월 제외)",
  "품목3",
  "규격3",
  "수량3",
  "단가3",
  "공급가액3",
  "품목비고3",
  "일자4\n(2자리, 작성년월 제외)",
  "품목4",
  "규격4",
  "수량4",
  "단가4",
  "공급가액4",
  "품목비고4",
  "현금",
  "수표",
  "어음",
  "외상미수금",
  "영수(01),\n청구(02)",
];
const INVOICE_REQUIRED = [0, 1, 2, 4, 5, 10, 12, 13, 19, 21, 26, 53];
const INVOICE_WIDTHS = [5006, 2446, 3726, 3271, 3271, 2759, 6115, 2759, 2759, 4437, 4721, 3100, 3726, 3726, 5233, 3726, 3726, 4465, 5034, 2446, 1280, 2872, 2759, 3527, 1564, 1678, 2446, 2360, 2844, 2759, 3527, 1507, 1678, 2446, 2360, 2759, 2588, 2986, 1507, 1678, 2446, 2360, 2645, 2588, 2986, 1507, 1678, 2446, 2360, 2190, 1934, 2190, 2588, 2247];
const INVOICE_HEIGHTS = [630, 885, 900, 2025, 1740, 930, 480];
const INVOICE_INTRO = [
  "○ 필수항목(주황색)은 반드시 입력하셔야 합니다.\n     > 아래 '항목설명' 및 '올바른 예시' 시트를 참고하여 작성하시기 바랍니다.",
  "○ 임의로 양식을 변경[행 또는 열 추가 삭제 등]하는 경우 발급시 오류가 발생할 수 있으므로, 정해진 양식으로 작성하시기 바랍니다\n     > 실제 업로드할 DATA는 7행부터 입력하여야 하며, 최대 100건까지 입력이 가능합니다.(100건 초과 자료는 처리 안되며, 발급은 최대 50건씩 처리가능합니다)",
  "     > 거래한 재화 또는 용역에 맞는 전자(세금)계산서 종류코드(05)를 정확히 입력하셔야 합니다.\n     > 품목은 1건 이상 입력해야 합니다.\n     > 공급받는자 등록번호는 사업자등록번호, 주민등록번호를 입력할 수 있습니다. \n        외국인의 경우 공급받는자 등록번호(C열)에 '9999999999999'를 입력하시고, 비고란(N열)에  외국인등록번호 또는 여권번호를 입력하시기 바랍니다.\n     > 마지막 열(오른쪽 끝)의 '영수(01), 청구(02)'는 필수 항목이니 누락하지 마시기 바랍니다.(영수 : 대가를 받은 경우, 청구 : 대가를 아직 못 받은 경우)",
  "○ 처음 사용자께서는 '올바른 예시' 시트에 있는 내용을 복사ᆞ붙여넣기 하신 후 내용을 수정하시면 오류 없이 쉽게 발급하실 수 있습니다.\n     > 오류발생시 '잘못된 예시' 시트에 있는 내용들을 참고하시면 대표적인 오류 원인을 확인할 수 있습니다. \n○ 발급가능한 파일 확장자는 XLS, XLSX 입니다.\n○ 일괄발급에 도움을 받고자 하시면 국세상담센터(국번없이 126번→ 1번 → 2번)로 문의주시기 바랍니다.",
];

export const HOMETAX_LAYOUT: Record<HometaxKind, { title: string; headers: string[]; required: number[]; widths: number[]; heights: number[]; intro: string[]; typeCode: string }> = {
  taxable: { title: TAX_INVOICE_TITLE, headers: TAX_INVOICE_HEADERS, required: TAX_INVOICE_REQUIRED, widths: TAX_INVOICE_WIDTHS, heights: TAX_INVOICE_HEIGHTS, intro: TAX_INVOICE_INTRO, typeCode: "01" },
  exempt: { title: INVOICE_TITLE, headers: INVOICE_HEADERS, required: INVOICE_REQUIRED, widths: INVOICE_WIDTHS, heights: INVOICE_HEIGHTS, intro: INVOICE_INTRO, typeCode: "05" }
};

export type HometaxSupplier = {
  businessNumber: string;
  branchNumber: string;
  companyName: string;
  ceoName: string;
  address: string;
  businessType: string;
  businessItem: string;
  email: string;
};

export type HometaxSettings = {
  supplier: HometaxSupplier;
  /** 과세 상품 금액(발주오라 공급가)에 부가세가 들어 있는지. 들어 있으면 공급가액 = 금액 ÷ 1.1 */
  vatIncluded: boolean;
  /** 영수(01: 대가를 받은 경우) · 청구(02: 아직 못 받은 경우) */
  receiptType: "01" | "02";
  /** 매출처가 낸 배송비를 품목 "배송비"로 넣을지 */
  includeShipping: boolean;
  /** 판매 수수료(두고푸드 → 공급사 세금계산서)에 부가세가 들어 있는지. 기본 true: 수수료 = 공급사가 보낼 금액, 공급가액 = ÷ 1.1 */
  commissionVatIncluded: boolean;
};

export const DEFAULT_HOMETAX_SETTINGS: HometaxSettings = {
  supplier: { businessNumber: "", branchNumber: "", companyName: "", ceoName: "", address: "", businessType: "", businessItem: "", email: "" },
  vatIncluded: true,
  receiptType: "01",
  includeShipping: true,
  commissionVatIncluded: true
};

export type HometaxBuyer = {
  key: string;
  name: string;
  businessNumber: string;
  companyName: string;
  ceoName: string;
  address: string;
  businessType: string;
  businessItem: string;
  email: string;
};

export type HometaxSaleLine = {
  buyerKey: string;
  productKey: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  /** 세금계산서에 넣는 배송비 — 취소·반품 배송비 환불(− 회수비)을 뺀 값(netSalesShippingFee, 2026-12-11). 다른 줄의 환불을 받아 0원보다 작을 수 있음 */
  shippingFee: number;
  isTaxable: boolean;
  /** 해외 상품(🛒 해외직구·✈️ 해외 건강식품) — 과세 여부와 상관없이 계산서(면세)로 넣은 줄(2026-12-10) */
  overseas?: boolean;
};

/**
 * 세금계산서에 넣을 한 판매 줄의 배송비(2026-12-11 관리자 신고 — 씽포유: 47,500원 주문을 100% 환불했는데 배송비 3,500원이
 * '발행할 것'에 남아 세금계산서까지 나감). 상품 금액(공급가 × 남은 수량)은 취소·반품 수량이 빠져 0원이 되는데 배송비는 주문 때 값 그대로
 * 더하고 있었습니다. 발주오라 매출처관리대장처럼 취소·반품 요청의 배송비 환불(반품·교환은 환불 − 회수비, migration 039 csSalesShipping)을
 * 뺍니다. 그 칸을 모르면(예전 책갈피로 받은 줄 · 039 전 DB) 전량 취소·반품된 줄(남은 수량 0)의 배송비는 0원(공급사 정산 refund 규칙과 같음).
 * 같은 주문의 다른 줄에서 환불될 수 있어 0원 아래로 자르지 않고, 세금계산서 한 장(매출처·과세 구분) 합계에서 자릅니다(buildHometaxInvoices).
 */
export function netSalesShippingFee(line: { salesShippingFee: number | null | undefined; netQuantity: number | null | undefined; csSalesShipping?: number | null }) {
  const fee = Number(line.salesShippingFee) || 0;
  if (line.csSalesShipping !== null && line.csSalesShipping !== undefined && Number.isFinite(Number(line.csSalesShipping))) return Math.round(fee - Number(line.csSalesShipping));
  return (Number(line.netQuantity) || 0) > 0 ? fee : 0;
}

/**
 * 세금계산서에 넣을 한 판매 줄의 상품 금액(2026-12-11 세금계산서 점검 — "발주오라와 금액이 같아야 세금으로 손해가 없다").
 * 발주오라 취소·반품 요청 금액을 아는 줄(migration 039 csSalesAmount)은 발주오라 실매출처럼 공급가 × 주문 수량 − 요청의 상품 환불 금액
 * (부분 환불·금액을 고친 환불까지 발주오라 금액 그대로 — 운영 기록에서 이 계산이 발주오라 11·12월 취소/반품 금액과 1원까지 같음),
 * 모르는 예전 줄은 저장된 금액(공급가 × 남은 수량). 0원 아래로 내려가지 않습니다.
 */
export function taxSaleGoodsAmount(line: { unitPrice: number | null | undefined; quantity: number | null | undefined; amount: number | null | undefined; csSalesAmount?: number | null; csSalesShipping?: number | null }) {
  if (line.csSalesAmount !== null && line.csSalesAmount !== undefined && Number.isFinite(Number(line.csSalesAmount))) {
    const refund = Number(line.csSalesAmount) - (Number(line.csSalesShipping) || 0);
    return Math.max(0, Math.round((Number(line.unitPrice) || 0) * (Number(line.quantity) || 0) - refund));
  }
  return Math.round(Number(line.amount) || 0);
}

/** 판매 줄 → 세금계산서 매출처 열쇠(발주오라 매출처 id → 없으면 같은 상호의 매출처 → 그래도 없으면 매출처 id 또는 "name:상호") */
export function hometaxBuyerKeyOf(buyers: Map<string, HometaxBuyer>, sellerId: string | null | undefined, sellerName: string | null | undefined) {
  const nameKey = `name:${sellerName ?? ""}`;
  if (sellerId && buyers.has(sellerId)) return sellerId;
  if (buyers.has(nameKey)) return (buyers.get(nameKey) as HometaxBuyer).key;
  return sellerId ?? nameKey;
}

export type HometaxItem = { day: string; name: string; spec: string; quantity: number | null; unitPrice: number | null; supply: number; tax: number; note: string };
export type HometaxInvoice = {
  kind: HometaxKind;
  buyerKey: string;
  buyer: HometaxBuyer;
  writeDate: string;
  items: HometaxItem[];
  supplyTotal: number;
  taxTotal: number;
  grossTotal: number;
  productCount: number;
  shippingTotal: number;
};
export type HometaxSkip = { buyerKey: string; buyerName: string; kind: HometaxKind; grossTotal: number; reasons: string[] };

/** 숫자만 남긴 사업자등록번호(주민번호 13자리 포함) */
export function normalizeBusinessNumber(value: string | null | undefined) {
  return String(value ?? "").replace(/\D/g, "");
}

/** 홈택스 길이 기준(영문·숫자 1byte, 한글 2byte)으로 자르기 */
export function hometaxBytes(text: string) {
  let bytes = 0;
  for (const char of text) bytes += char.charCodeAt(0) < 128 ? 1 : 2;
  return bytes;
}

export function truncateHometax(text: string | null | undefined, maxBytes: number) {
  const clean = String(text ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (hometaxBytes(clean) <= maxBytes) return clean;
  let out = "";
  let bytes = 0;
  for (const char of clean) {
    const size = char.charCodeAt(0) < 128 ? 1 : 2;
    if (bytes + size > maxBytes) break;
    out += char;
    bytes += size;
  }
  return out.trim();
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 부가세 나누기: 포함이면 공급가액 = round(금액 ÷ 1.1), 세액 = 금액 − 공급가액. 별도면 세액 = round(금액 × 10%). */
export function splitVat(gross: number, vatIncluded: boolean) {
  const amount = Math.round(gross);
  if (vatIncluded) {
    const supply = Math.round((amount * 10) / 11);
    return { supply, tax: amount - supply };
  }
  return { supply: amount, tax: Math.round(amount / 10) };
}

export function lastDayOfMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

export function hometaxSupplierProblems(supplier: HometaxSupplier) {
  const problems: string[] = [];
  if (normalizeBusinessNumber(supplier.businessNumber).length !== 10) problems.push("공급자(두고푸드) 사업자등록번호 10자리");
  if (!supplier.companyName.trim()) problems.push("공급자 상호");
  if (!supplier.ceoName.trim()) problems.push("공급자 대표자 성명");
  if (supplier.email.trim() && !EMAIL_PATTERN.test(supplier.email.trim())) problems.push("공급자 이메일 형식");
  return problems;
}

export function hometaxBuyerProblems(buyer: Pick<HometaxBuyer, "businessNumber" | "companyName" | "ceoName">) {
  const problems: string[] = [];
  const number = normalizeBusinessNumber(buyer.businessNumber);
  if (number.length !== 10 && number.length !== 13) problems.push(number ? "사업자등록번호 자릿수(10자리)" : "사업자등록번호 없음");
  if (!buyer.companyName.trim()) problems.push("상호 없음");
  if (!buyer.ceoName.trim()) problems.push("대표자 성명 없음");
  return problems;
}

type ProductSum = { key: string; name: string; quantity: number; amount: number; unitPrices: Set<number> };

function itemFor(kind: HometaxKind, day: string, name: string, gross: number, quantity: number | null, unitPrice: number | null, vatIncluded: boolean, maxNameBytes = 100): HometaxItem {
  const { supply, tax } = kind === "taxable" ? splitVat(gross, vatIncluded) : { supply: Math.round(gross), tax: 0 };
  let unit: number | null = null;
  if (quantity && unitPrice !== null) {
    const unitSupply = kind === "taxable" ? splitVat(unitPrice, vatIncluded).supply : unitPrice;
    // 수량 × 단가가 공급가액과 딱 맞을 때만 단가를 적습니다(부가세 나누기 반올림으로 어긋나면 비움).
    if (unitSupply * quantity === supply) unit = unitSupply;
  }
  return { day, name: truncateHometax(name, maxNameBytes), spec: "", quantity: quantity && quantity > 0 ? quantity : null, unitPrice: unit, supply, tax, note: "" };
}

/**
 * 그 달 판매 줄 → 매출처·과세구분별 월 합계 세금계산서/계산서.
 * writeDay(2026-12-10 기간 발행): 작성일자·품목 날짜를 그 달 이 날로(기간 끝날 — 없으면 말일). 판매 줄은 부르는 쪽이 그 기간으로 골라 넘깁니다.
 */
export function buildHometaxInvoices(input: { month: string; lines: HometaxSaleLine[]; buyers: Map<string, HometaxBuyer>; settings: Pick<HometaxSettings, "vatIncluded" | "includeShipping">; writeDay?: number }) {
  const lastDay = lastDayOfMonth(input.month);
  const day = String(input.writeDay && input.writeDay >= 1 && input.writeDay <= lastDay ? Math.floor(input.writeDay) : lastDay).padStart(2, "0");
  const writeDate = `${input.month.replace("-", "")}${day}`;
  const groups = new Map<string, { kind: HometaxKind; buyerKey: string; products: Map<string, ProductSum>; shipping: number }>();
  for (const line of input.lines) {
    const kind: HometaxKind = line.isTaxable ? "taxable" : "exempt";
    const groupKey = `${kind}|${line.buyerKey}`;
    const group = groups.get(groupKey) ?? { kind, buyerKey: line.buyerKey, products: new Map<string, ProductSum>(), shipping: 0 };
    if (line.amount > 0 || line.quantity > 0) {
      const product = group.products.get(line.productKey) ?? { key: line.productKey, name: line.productName, quantity: 0, amount: 0, unitPrices: new Set<number>() };
      product.quantity += Math.max(0, line.quantity);
      product.amount += Math.max(0, line.amount);
      if (line.quantity > 0) product.unitPrices.add(line.unitPrice);
      group.products.set(line.productKey, product);
    }
    // 취소·반품 배송비 환불을 뺀 배송비(줄마다 0원 아래일 수 있음 — 같은 주문 다른 줄의 환불) → 한 장 합계에서 0원 아래를 자름
    if (input.settings.includeShipping) group.shipping += Number(line.shippingFee) || 0;
    groups.set(groupKey, group);
  }
  const taxable: HometaxInvoice[] = [];
  const exempt: HometaxInvoice[] = [];
  const skipped: HometaxSkip[] = [];
  for (const group of groups.values()) {
    group.shipping = Math.max(0, group.shipping);
    const products = [...group.products.values()].filter((product) => product.amount > 0).sort((first, second) => second.amount - first.amount || first.name.localeCompare(second.name, "ko"));
    const productGross = products.reduce((sum, product) => sum + product.amount, 0);
    const grossTotal = productGross + group.shipping;
    if (grossTotal <= 0) continue;
    const buyer = input.buyers.get(group.buyerKey);
    const problems = buyer ? hometaxBuyerProblems(buyer) : ["발주오라 매출처 정보를 아직 가져오지 않았습니다"];
    if (!buyer || problems.length > 0) {
      skipped.push({ buyerKey: group.buyerKey, buyerName: buyer?.name || group.buyerKey.replace(/^name:/, ""), kind: group.kind, grossTotal, reasons: problems });
      continue;
    }
    const items: HometaxItem[] = [];
    const productSlots = group.shipping > 0 ? 3 : 4;
    if (products.length <= productSlots) {
      for (const product of products) items.push(itemFor(group.kind, day, product.name, product.amount, product.quantity, product.unitPrices.size === 1 ? [...product.unitPrices][0] : null, input.settings.vatIncluded));
    } else {
      const shown = products.slice(0, productSlots - 1);
      const rest = products.slice(productSlots - 1);
      for (const product of shown) items.push(itemFor(group.kind, day, product.name, product.amount, product.quantity, product.unitPrices.size === 1 ? [...product.unitPrices][0] : null, input.settings.vatIncluded));
      const suffix = ` 외 ${rest.length - 1}건`;
      const base = truncateHometax(rest[0].name, 100 - hometaxBytes(suffix));
      items.push(itemFor(group.kind, day, `${base}${suffix}`, rest.reduce((sum, product) => sum + product.amount, 0), null, null, input.settings.vatIncluded));
    }
    if (group.shipping > 0) items.push(itemFor(group.kind, day, "배송비", group.shipping, null, null, input.settings.vatIncluded));
    const invoice: HometaxInvoice = {
      kind: group.kind,
      buyerKey: group.buyerKey,
      buyer,
      writeDate,
      items,
      supplyTotal: items.reduce((sum, item) => sum + item.supply, 0),
      taxTotal: items.reduce((sum, item) => sum + item.tax, 0),
      grossTotal,
      productCount: products.length,
      shippingTotal: group.shipping
    };
    (group.kind === "taxable" ? taxable : exempt).push(invoice);
  }
  const byAmount = (first: HometaxInvoice, second: HometaxInvoice) => second.grossTotal - first.grossTotal || first.buyer.companyName.localeCompare(second.buyer.companyName, "ko");
  taxable.sort(byAmount);
  exempt.sort(byAmount);
  skipped.sort((first, second) => second.grossTotal - first.grossTotal);
  return { taxable, exempt, skipped, writeDate };
}

const text = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(Math.round(value)));

/** 홈택스 양식 한 줄(세금계산서 59칸 / 계산서 54칸)의 글자 값 */
export function hometaxRowCells(kind: HometaxKind, invoice: HometaxInvoice, supplier: HometaxSupplier, receiptType: "01" | "02") {
  const emailBytes = kind === "taxable" ? 40 : 50;
  const buyerEmail = EMAIL_PATTERN.test(invoice.buyer.email.trim()) ? truncateHometax(invoice.buyer.email.trim(), emailBytes) : "";
  const supplierEmail = EMAIL_PATTERN.test(supplier.email.trim()) ? truncateHometax(supplier.email.trim(), emailBytes) : "";
  const cells: string[] = [
    HOMETAX_LAYOUT[kind].typeCode,
    invoice.writeDate,
    normalizeBusinessNumber(supplier.businessNumber),
    normalizeBusinessNumber(supplier.branchNumber).slice(0, 4),
    truncateHometax(supplier.companyName, 70),
    truncateHometax(supplier.ceoName, 30),
    truncateHometax(supplier.address, 150),
    truncateHometax(supplier.businessType, 40),
    truncateHometax(supplier.businessItem, 60),
    supplierEmail,
    normalizeBusinessNumber(invoice.buyer.businessNumber),
    "",
    truncateHometax(invoice.buyer.companyName, 70),
    truncateHometax(invoice.buyer.ceoName, 30),
    truncateHometax(invoice.buyer.address, 150),
    truncateHometax(invoice.buyer.businessType, 40),
    truncateHometax(invoice.buyer.businessItem, 60),
    buyerEmail,
    "",
    text(invoice.supplyTotal)
  ];
  if (kind === "taxable") cells.push(text(invoice.taxTotal));
  cells.push("");
  for (let index = 0; index < 4; index += 1) {
    const item = invoice.items[index];
    if (!item) {
      cells.push(...Array.from({ length: kind === "taxable" ? 8 : 7 }, () => ""));
      continue;
    }
    cells.push(item.day, item.name, truncateHometax(item.spec, 60), text(item.quantity), text(item.unitPrice), text(item.supply));
    if (kind === "taxable") cells.push(text(item.tax));
    cells.push(truncateHometax(item.note, 100));
  }
  cells.push("", "", "", "", receiptType);
  return cells;
}
