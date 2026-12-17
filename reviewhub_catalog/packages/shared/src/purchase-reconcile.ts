// 통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서 대조(2026-12-14 관리자 요청 "공급사에 돈을 보내면 공급사가 세금계산서를 발행해 줘야 하는데
// 깜빡하는 경우가 있어 — 통장에서 출금할 때마다 그 거래의 세금계산서를 받았는지 DB센터에서 대조"). 서버(services/purchase-reconcile.ts)와
// 화면(관리자 메뉴 '출금 대조' pages/admin/PurchaseReconcileAdmin.tsx — 같은 날 두 번째 요청으로 세금계산서 메뉴에서 따로 뺌)이 같이 쓰는
// 규칙입니다. 값을 바꾸지 않고 짝만 짓습니다. 달마다·공급사마다 합계는 아래 3)(reconcilePieces · reconcileMonthRows · reconcileSupplierRows).
//
// 1) 출금 → 어느 공급사·어느 정산 지급인지
//    · 관리자가 정한 것(공급사 아님 / 이 공급사) → 같은 받는 분 규칙(다음부터도) → 받는 분 글자에 공급사 이름·예금주·대표자 이름이 있음
//    · 그 공급사의 지급 기록 중 금액이 같고(±10원) 날짜가 가까운 것(입금일 ±7일, 입금일을 모르면 판매 기간 끝 ~ 60일 뒤)
//    · 이름으로 못 찾으면 금액·날짜가 같은 지급 기록이 하나뿐일 때(입금일 ±3일) · 대량이체(한 줄 출금 = 같은 날 지급 기록 여러 개의 합)
//    · 공급사는 알지만 지급 기록이 없으면 '지급 기록 없음'(통장 출금 자체를 받을 세금계산서로 봄) · 모르면 '확인 필요'
// 2) 받아야 할 것(지급 기록 · 지급 기록 없는 공급사 출금) → 공급사 사업자번호로 받은 세금계산서·계산서
//    · 공급사가 알려 준 승인번호와 같음 → 금액이 같은 한 장 → 같은 날 두 장(과세 세금계산서 + 면세 계산서) 합 → 같은 달 합계가 같음
//      → 달을 넘겨 여러 번 보낸 돈 = 한 장 · 한 번 보낸 돈 = 여러 장(150일 안, 2026-12-15 네 번째 요청 — 석 달 치 월세 한 장 등)
//    · 남은 것: 그 달에 받은 것이 있으면 '금액 다름', 없으면 기한(공급한 달 다음 달 10일 — 입금일 + 7일이 더 늦으면 그날) 전 '기다리는 중', 지나면 '미발행'
// 2026-12-15 두 번째 요청: 대조 시작 2026-08-01(RECONCILE_START_DATE — 공급사 정산 시작 2026-11-01과 따로) · 출금 정하기에
// '매출처(위탁셀러) 환불'(위탁셀러가 주문했다가 두고홀딩스가 돌려준 돈 — 공급사 지급 아님과 같이 대조에서 빼고 따로 셈, ignoreReason "refund")
import { supplierNameKey } from "./baljuora-sales";

/** 공급가액·세액 반올림 차이까지 같은 금액으로 봄(원) */
export const RECONCILE_AMOUNT_TOLERANCE = 10;
/** 출금 ↔ 지급 기록: 입금일과 출금일 차이(일) */
export const RECONCILE_PAID_DAYS = 7;
/** 이름 없이 금액·날짜로만 짝지을 때 입금일 차이(일) */
export const RECONCILE_AMOUNT_ONLY_DAYS = 3;
/** 여러 번 보낸 돈 ↔ 세금계산서 한 장(또는 한 번 보낸 돈 ↔ 여러 장)을 합으로 맞출 때 거슬러 보는 날(석 달 치 월세 등) */
export const RECONCILE_MULTI_DAYS = 150;

/** 출금 대조를 시작하는 날. 이 날부터 통장 출금을 가져와 대조하고(받은 세금계산서는 한 달 전부터) 달 목록도 이 달부터예요.
 *  2026-12-15 두 번째 요청으로 8월 1일("두고푸드 사업을 8월부터"), 같은 날 네 번째 요청("1월부터 쭉 보이게 — 그래야 정산이 정확")으로
 *  2026년 1월 1일. 바로빌은 한 번에 200일까지라 앞쪽은 서버가 한 번 나눠 채우고(services/purchase-reconcile.ts 예전 기간 채우기),
 *  바로빌에 없는 통장 내역(계좌 등록 석 달 전보다 앞 · 바로빌에 없는 계좌)은 '예전 내역 올리기'(reconcile-import.ts)로 넣어요.
 *  공급사 정산 기록(지급)은 정산 시작(2026-11-01)부터만 있어서 그 전 공급사 출금은 '지급 기록 없음' — 출금 금액으로 그 공급사 세금계산서와 맞춥니다. */
export const RECONCILE_START_DATE = "2026-01-01";

/** 공급사 지급이 아닌 출금의 까닭: other = 공급사 지급 아님(임대료·카드값·세금·월급…) · refund = 매출처(위탁셀러) 환불(2026-12-15) */
export type ReconcileIgnoreReason = "other" | "refund";
export const RECONCILE_IGNORE_REASON_LABELS: Record<ReconcileIgnoreReason, string> = {
  other: "공급사 지급 아님",
  refund: "매출처(위탁셀러) 환불"
};

export type ReconcileDecision = { kind: "ignore" } | { kind: "refund" } | { kind: "supplier"; supplierName: string; refs: string[] };
export type CounterpartyRule =
  | { kind: "ignore"; by?: string | null; at?: string | null }
  | { kind: "refund"; by?: string | null; at?: string | null }
  | { kind: "supplier"; supplierName: string; by?: string | null; at?: string | null };
/** 출금 정하기(POST …/reconcile/decide) — clear = 원래대로(저절로 대조) */
export const RECONCILE_DECISION_KINDS = ["ignore", "refund", "supplier", "clear"] as const;
export type ReconcileDecisionKind = typeof RECONCILE_DECISION_KINDS[number];

export type ReconcileWithdrawalInput = {
  id: string;
  date: string;
  time: string;
  amount: number;
  /** 은행이 준 글자들(비고1·비고2·거래 구분·메모) — 받는 분 이름이 여기 들어옴 */
  parts: string[];
  /** 같은 받는 분 규칙 열쇠(counterpartyKeyOf) */
  counterpartyKey: string;
  decision: ReconcileDecision | null;
};

export type GoodsInvoiceMark = { status: "waiting" | "reported" | "confirmed"; approvalNo: string | null; issuedOn: string | null; confirmedBy: string | null };

export type ReconcilePayoutInput = {
  supplierName: string;
  recordKey: string;
  kind: "weekly" | "monthly" | "daily";
  period: string;
  start: string;
  end: string;
  paidOn: string | null;
  /** 실제로 보낸 금액(입금 기록) — 적지 않았으면 지급 합계 */
  amount: number;
  /** 세금계산서 금액으로 볼 수 있는 값(보낸 금액·지급 합계·판매 금액) */
  amounts: number[];
  goodsInvoice: GoodsInvoiceMark;
};

export type ReconcileSupplierInput = {
  name: string;
  /** 사업자등록번호 숫자(모르면 "") */
  businessNumber: string;
  /** 통장 받는 분 글자와 견줄 이름(공급사 이름·정산 계좌 예금주·대표자) */
  names: string[];
  /**
   * 공급사 관리에 없고 받은 매입 세금계산서의 발행처로만 아는 곳(2026-12-16 — `invoiceIssuerSuppliers`). 이름은 더 엄격하게 맞추고
   * (짧은 이름은 받는 분 글자와 똑같을 때만 · '카카오페이'가 '카카오'로 잡히지 않게), 통장 출금이 하나라도 붙은 발행처만 세금계산서를 짝지어요.
   */
  fromInvoices?: boolean;
};

export type ReconcileInvoiceInput = {
  ntsSendKey: string;
  corpNum: string;
  corpName: string;
  writeDate: string;
  issueDate: string | null;
  taxType: number;
  supplyAmount: number;
  taxAmount: number;
  totalAmount: number;
  modifyCode: string;
  itemName: string | null;
};

export type WithdrawalStatus = "linked" | "no_record" | "unknown" | "ignored";
export type WithdrawalHow = "decision" | "rule" | "name" | "amount" | "bulk";
export type ReconcileInvoiceStatus = "received" | "partial" | "waiting" | "missing";
export type InvoiceMatchHow = "approval" | "exact" | "pair" | "month" | "multi" | "manual";

export const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalStatus, string> = {
  linked: "지급 기록과 맞음",
  no_record: "지급 기록 없음",
  unknown: "확인 필요",
  ignored: "공급사 지급 아님"
};

export const WITHDRAWAL_HOW_LABELS: Record<WithdrawalHow, string> = {
  decision: "직접 정함",
  rule: "같은 받는 분 규칙",
  name: "받는 분 이름",
  amount: "금액·날짜",
  bulk: "대량이체 합계"
};

export const RECONCILE_INVOICE_STATUS_LABELS: Record<ReconcileInvoiceStatus, string> = {
  received: "세금계산서 받음",
  partial: "금액 다름",
  waiting: "기다리는 중",
  missing: "미발행"
};

export const INVOICE_MATCH_HOW_LABELS: Record<InvoiceMatchHow, string> = {
  approval: "공급사가 알려 준 승인번호",
  exact: "금액이 같은 한 장",
  pair: "과세 + 면세 두 장 합",
  month: "그 달 합계",
  multi: "여러 번·여러 장 합계",
  manual: "직접 발행 확인"
};

export type ObligationInvoice = {
  status: ReconcileInvoiceStatus;
  how: InvoiceMatchHow | null;
  /** 짝지은 세금계산서 승인번호(같은 달 합계·금액 다름이면 그 달 세금계산서 모두) */
  keys: string[];
  /** 짝지은 세금계산서 합계(금액 다름이면 그 달 받은 합계) */
  received: number;
  /** 같은 달 다른 지급과 세금계산서를 함께 봄(월 합계·금액 다름) */
  shared: boolean;
};

export type ObligationResult = {
  /** 지급 기록: `${공급사}|${기록 열쇠}` · 지급 기록 없는 출금: `tx:${출금 id}` */
  id: string;
  source: "payout" | "bank";
  supplierName: string;
  payout: ReconcilePayoutInput | null;
  withdrawalIds: string[];
  amount: number;
  amounts: number[];
  start: string;
  end: string;
  paidOn: string | null;
  deadline: string;
  invoice: ObligationInvoice;
};

export type WithdrawalResult = ReconcileWithdrawalInput & {
  status: WithdrawalStatus;
  how: WithdrawalHow | null;
  supplierName: string | null;
  /** 받는 분 이름이 비슷한 공급사(확인 필요일 때 고를 수 있게) */
  candidates: string[];
  obligationIds: string[];
  /** 공급사 지급 아님(status ignored)의 까닭 — 다른 상태는 null */
  ignoreReason: ReconcileIgnoreReason | null;
};

export type InvoiceResult = ReconcileInvoiceInput & { supplierName: string | null; obligationIds: string[] };

export type ReconcileResult = { withdrawals: WithdrawalResult[]; obligations: ObligationResult[]; invoices: InvoiceResult[] };

// ── 날짜·금액 ────────────────────────────────────────────────────────────────────

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function daysBetweenDates(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function nextMonthOf(month: string) {
  const [year, mm] = month.split("-").map(Number);
  return mm === 12 ? `${year + 1}-01` : `${year}-${String(mm + 1).padStart(2, "0")}`;
}

/** 세금계산서를 받아야 하는 날: 공급한 달(판매 기간 끝)의 다음 달 10일 — 입금일 + 7일이 더 늦으면 그날 */
export function invoiceDeadline(end: string, paidOn: string | null) {
  const tenth = `${nextMonthOf(end.slice(0, 7))}-10`;
  const grace = addDays(paidOn ?? end, RECONCILE_PAID_DAYS);
  return tenth >= grace ? tenth : grace;
}

export function sameAmount(a: number, b: number) {
  return Math.abs(Math.round(a) - Math.round(b)) <= RECONCILE_AMOUNT_TOLERANCE;
}

function anySameAmount(value: number, amounts: number[]) {
  return amounts.some((amount) => amount > 0 && sameAmount(value, amount));
}

export function digitsOnly(value: string | null | undefined) {
  return String(value ?? "").replace(/\D/g, "");
}

/**
 * 국세청 승인번호 비교 열쇠: 영문·숫자만(소문자로). 승인번호는 24자리 = 작성일자 8 + 8 + 끝 8자리인데 끝 8자리에 영문 소문자가
 * 섞일 수 있어요(예: 20251222-41000061-a7kxbqzd — 2026-12-15 클로브 매입 298장 중 149장). 숫자만 남기면 다른 장과 겹치거나 못 맞춤.
 */
export function approvalKey(value: string | null | undefined) {
  return String(value ?? "").toLowerCase().replace(/[^0-9a-z]/g, "");
}

/** 국세청 승인번호 보기 좋게(24자리면 8-8-8) */
export function formatApprovalNo(value: string) {
  const key = approvalKey(value);
  return key.length === 24 ? `${key.slice(0, 8)}-${key.slice(8, 16)}-${key.slice(16)}` : value;
}

/** 같은 받는 분 규칙 열쇠: 비고 글자를 다듬고(띄어쓰기·기호·(주) 등 무시) 숫자는 뺌(날짜·번호가 섞여도 같은 받는 분) */
export function counterpartyKeyOf(parts: Array<string | null | undefined>) {
  return parts.map((part) => supplierNameKey(part).replace(/\d+/g, "")).filter((key) => key.length >= 2).join("|").slice(0, 120);
}

// ── 1) 출금 → 공급사·지급 기록 ────────────────────────────────────────────────────

function payoutId(payout: Pick<ReconcilePayoutInput, "supplierName" | "recordKey">) {
  return `${payout.supplierName}|${payout.recordKey}`;
}

/**
 * 이름 맞추기용 열쇠(2026-12-16 다섯 번째 — 관리자 "4~6월이 왜 안 뜨지"): 기업은행 거래내역은 '（주）가나'·'주식회사가나다（Ａ'처럼
 * 전각 글자를 써서 '(주)'가 지워지지 않고 '주가나'가 되어 발행처 '주식회사 가나'(2글자 '가나' — 받는 분 칸과 똑같아야 맞음)와 안 맞았어요.
 * 전각·호환 글자를 보통 글자로(NFKC) 바꾼 뒤 다듬어요. 같은 받는 분 규칙 열쇠(counterpartyKeyOf)는 이미 저장한 규칙이 그대로 맞게 바꾸지 않아요.
 */
function nameMatchKey(value: string | null | undefined) {
  return supplierNameKey(String(value ?? "").normalize("NFKC"));
}

/** 받는 분 글자에 이름이 보이는 공급사(가장 길게 맞은 것들) */
export function nameCandidates(parts: string[], suppliers: ReconcileSupplierInput[]): string[] {
  const whole = nameMatchKey(parts.join(" "));
  const partKeys = parts.map((part) => nameMatchKey(part)).filter(Boolean);
  if (!whole) return [];
  let best = 0;
  const scored: Array<{ name: string; score: number; issuer: boolean }> = [];
  for (const supplier of suppliers) {
    let score = 0;
    // 발행처(공급사 관리에 없음)는 4글자 이상만 글자 속에서 찾고, 2~3글자 이름(대표자 이름 · '카카오' 같은 짧은 상호)은 받는 분 칸과 똑같을 때만
    const strict = supplier.fromInvoices === true;
    const inside = strict ? 4 : 3;
    for (const name of supplier.names) {
      const key = nameMatchKey(name);
      if (key.length >= inside && whole.includes(key)) score = Math.max(score, key.length * 2);
      else if (key.length >= 2 && key.length < inside && partKeys.includes(key)) score = Math.max(score, key.length * 2);
      // 은행이 받는 분 이름을 잘라 보여 준 경우(예: '농업회사법인봄날농' ⊂ '농업회사법인봄날농원')
      for (const partKey of partKeys) if (partKey.length >= inside && key.includes(partKey)) score = Math.max(score, partKey.length);
    }
    if (score > 0) {
      scored.push({ name: supplier.name, score, issuer: strict });
      best = Math.max(best, score);
    }
  }
  const top = scored.filter((item) => item.score === best);
  // 같은 점수면 공급사 관리 공급사 먼저(상호가 같은 다른 사업자 발행처는 뒤로 — 2026-12-16)
  const registered = top.filter((item) => !item.issuer);
  return (registered.length > 0 ? registered : top).map((item) => item.name);
}

/** 바로빌 계좌 하나의 빈 앞 기간 — from = 바로빌이 준 가장 이른 출금 날(그 전 출금은 '예전 내역 올리기'로 채움) */
export type ReconcileBankGap = { bankName: string; tail: string; from: string };

/** 받은 매입 세금계산서 한 장에서 발행처 정보만 */
export type ReconcileIssuerInput = { corpNum: string; corpName: string | null; ceo: string | null; writeDate: string };

/**
 * 법인 사업자등록번호인지(가운데 두 자리 81~88 — 영리법인 본점·지점·비영리법인·국가·외국법인). 2026-12-16 다섯 번째: 법인 발행처의 대표자 이름은
 * 출금 주인을 찾는 이름에 넣지 않아요 — 법인에 보내는 돈은 통장에 법인 이름으로 찍히고, 대표자 이름으로 나간 돈은 가수금 반환 같은
 * 개인 거래였어요(예: 관계사 대표에게 보낸 '○○○가수금리턴'). 개인 사업자(01~80·89~99)는 통장에 대표자 이름이 찍히는 일이 많아 그대로 넣어요.
 */
export function isCorporateBusinessNumber(value: string | null | undefined) {
  const number = digitsOnly(value);
  if (number.length !== 10) return false;
  const kind = Number(number.slice(3, 5));
  return kind >= 81 && kind <= 88;
}

const issuerLabel = (name: string | null, corpNum: string) => {
  const clean = String(name ?? "").replace(/\s+/g, " ").trim();
  return clean.length >= 2 ? clean.slice(0, 60) : `${corpNum.slice(0, 3)}-${corpNum.slice(3, 5)}-${corpNum.slice(5)}`;
};

/**
 * 출금 대조에 쓸 공급사 목록(2026-12-16 관리자 "1월부터 6월까지 아직 아무것도 안 들어간다 — 올린 세금계산서 보고 작업"): 예전에는 공급사 관리에
 * 등록한 공급사로만 출금 주인을 찾아서, 발주오라 도매몰 전(1~10월) 거래처에 보낸 돈은 세금계산서를 올려도 '모르는 출금'으로 남았어요.
 *  · 공급사 관리의 공급사는 그대로 + 같은 사업자등록번호로 받은 세금계산서의 상호·대표자를 받는 분 이름으로 더함(정식 상호가 통장에 찍힐 때 · 대표자는 개인 사업자만)
 *  · 공급사 관리에 사업자등록번호가 없는 공급사는 이름이 같은(띄어쓰기·(주) 무시) 발행처의 번호를 씀
 *  · 그 밖의 발행처는 `fromInvoices`로 더함(이름 = 최근 세금계산서의 상호 · 같은 이름이 이미 있으면 뒤에 사업자등록번호)
 *  · skipNameKeys(영구 삭제한 공급사 이름 열쇠)와 같은 발행처는 넣지 않음
 */
export function invoiceIssuerSuppliers(issuers: ReconcileIssuerInput[], suppliers: ReconcileSupplierInput[], options: { skipNameKeys?: Set<string> } = {}): ReconcileSupplierInput[] {
  const result = suppliers.map((supplier) => ({ ...supplier, names: [...supplier.names] }));
  const byNumber = new Map<string, ReconcileSupplierInput>();
  for (const supplier of result) {
    const number = digitsOnly(supplier.businessNumber);
    if (number.length === 10 && !byNumber.has(number)) byNumber.set(number, supplier);
  }
  // 발행처마다 최근 세금계산서의 상호·대표자
  const latest = new Map<string, ReconcileIssuerInput>();
  for (const issuer of issuers) {
    const number = digitsOnly(issuer.corpNum);
    if (number.length !== 10) continue;
    const before = latest.get(number);
    if (!before || issuer.writeDate > before.writeDate || (!before.corpName && issuer.corpName)) latest.set(number, { ...issuer, corpNum: number });
  }
  const addName = (supplier: ReconcileSupplierInput, name: string | null) => {
    const clean = String(name ?? "").trim();
    if (clean.length >= 2 && !supplier.names.some((item) => supplierNameKey(item) === supplierNameKey(clean))) supplier.names.push(clean);
  };
  // 개인 사업자만 대표자 이름을 받는 분 이름으로(위 isCorporateBusinessNumber)
  const addCeo = (supplier: ReconcileSupplierInput, issuer: ReconcileIssuerInput) => {
    if (!isCorporateBusinessNumber(issuer.corpNum)) addName(supplier, issuer.ceo);
  };
  const usedNames = new Set(result.map((supplier) => supplier.name));
  const numberless = new Map<string, ReconcileSupplierInput[]>();
  for (const supplier of result) {
    if (digitsOnly(supplier.businessNumber).length === 10) continue;
    const key = supplierNameKey(supplier.name);
    if (key) numberless.set(key, [...(numberless.get(key) ?? []), supplier]);
  }
  for (const [number, issuer] of [...latest.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const known = byNumber.get(number);
    if (known) {
      addName(known, issuer.corpName);
      addCeo(known, issuer);
      continue;
    }
    const key = supplierNameKey(issuer.corpName);
    const twins = key ? numberless.get(key) ?? [] : [];
    if (twins.length === 1) {
      twins[0].businessNumber = number;
      byNumber.set(number, twins[0]);
      numberless.delete(key);
      addCeo(twins[0], issuer);
      continue;
    }
    if (key && options.skipNameKeys?.has(key)) continue;
    let name = issuerLabel(issuer.corpName, number);
    if (usedNames.has(name)) name = `${name} (${number.slice(0, 3)}-${number.slice(3, 5)}-${number.slice(5)})`;
    usedNames.add(name);
    const supplier: ReconcileSupplierInput = { name, businessNumber: number, names: [], fromInvoices: true };
    addName(supplier, issuer.corpName);
    addCeo(supplier, issuer);
    result.push(supplier);
    byNumber.set(number, supplier);
  }
  return result;
}

function paidDateFits(withdrawalDate: string, payout: ReconcilePayoutInput, days: number) {
  if (payout.paidOn) return Math.abs(daysBetweenDates(payout.paidOn, withdrawalDate)) <= days;
  return withdrawalDate >= payout.start && withdrawalDate <= addDays(payout.end, 60);
}

function dateGap(withdrawalDate: string, payout: ReconcilePayoutInput) {
  return Math.abs(daysBetweenDates(payout.paidOn ?? payout.end, withdrawalDate));
}

/** 합이 target(±10원)이 되는 2개 이상 묶음(작은 묶음부터, 최대 maxItems개) — 없으면 null */
export function findSubsetSum<T>(items: T[], amountOf: (item: T) => number, target: number, maxItems = 8): T[] | null {
  const pool = items.filter((item) => amountOf(item) > 0).slice(0, 18);
  if (pool.length < 2) return null;
  const sorted = [...pool].sort((a, b) => amountOf(b) - amountOf(a));
  let found: T[] | null = null;
  let steps = 0;
  const search = (start: number, chosen: T[], sum: number) => {
    if (found || steps++ > 50_000) return;
    if (chosen.length >= 2 && sameAmount(sum, target)) {
      found = [...chosen];
      return;
    }
    if (chosen.length >= maxItems || sum > target + RECONCILE_AMOUNT_TOLERANCE) return;
    for (let index = start; index < sorted.length; index += 1) {
      chosen.push(sorted[index]);
      search(index + 1, chosen, sum + amountOf(sorted[index]));
      chosen.pop();
      if (found) return;
    }
  };
  search(0, [], 0);
  return found;
}

// ── 2) 받아야 할 것 → 세금계산서 ─────────────────────────────────────────────────

function windowFits(obligation: Pick<ObligationResult, "start" | "end" | "paidOn">, writeDate: string) {
  return writeDate >= addDays(obligation.start, -10) && writeDate <= addDays(obligation.paidOn ?? obligation.end, 45);
}

const HOW_RANK: Record<ReconcileInvoiceStatus, number> = { missing: 0, waiting: 1, partial: 2, received: 3 };

/** 여러 지급(대량이체 한 줄)의 세금계산서 상태를 하나로: 가장 나쁜 상태 · 금액 합 */
export function combineInvoiceStatus(items: Array<Pick<ObligationResult, "amount" | "invoice" | "deadline">>) {
  if (items.length === 0) return null;
  const worst = [...items].sort((a, b) => HOW_RANK[a.invoice.status] - HOW_RANK[b.invoice.status])[0];
  const keys = [...new Set(items.flatMap((item) => item.invoice.keys))];
  return {
    status: worst.invoice.status,
    how: worst.invoice.how,
    expected: items.reduce((sum, item) => sum + item.amount, 0),
    received: items.some((item) => item.invoice.shared) ? Math.max(...items.map((item) => item.invoice.received)) : items.reduce((sum, item) => sum + item.invoice.received, 0),
    keys,
    deadline: items.map((item) => item.deadline).sort()[items.length - 1]
  };
}

export function reconcilePurchases(input: {
  today: string;
  withdrawals: ReconcileWithdrawalInput[];
  payouts: ReconcilePayoutInput[];
  suppliers: ReconcileSupplierInput[];
  invoices: ReconcileInvoiceInput[];
  rules: Record<string, CounterpartyRule>;
}): ReconcileResult {
  const suppliersByName = new Map(input.suppliers.map((supplier) => [supplier.name, supplier]));
  const payoutsBySupplier = new Map<string, ReconcilePayoutInput[]>();
  for (const payout of input.payouts) {
    const list = payoutsBySupplier.get(payout.supplierName) ?? [];
    list.push(payout);
    payoutsBySupplier.set(payout.supplierName, list);
  }
  const payoutById = new Map(input.payouts.map((payout) => [payoutId(payout), payout]));
  const linkedTo = new Map<string, string[]>(); // 지급 기록 id → 출금 id
  const results = new Map<string, WithdrawalResult>();
  const ordered = [...input.withdrawals].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id));

  const free = (payout: ReconcilePayoutInput) => !linkedTo.has(payoutId(payout));
  const settle = (withdrawal: ReconcileWithdrawalInput, status: WithdrawalStatus, how: WithdrawalHow | null, supplierName: string | null, payouts: ReconcilePayoutInput[], candidates: string[] = [], ignoreReason: ReconcileIgnoreReason = "other") => {
    for (const payout of payouts) linkedTo.set(payoutId(payout), [...(linkedTo.get(payoutId(payout)) ?? []), withdrawal.id]);
    results.set(withdrawal.id, { ...withdrawal, status, how, supplierName, candidates, obligationIds: payouts.map(payoutId), ignoreReason: status === "ignored" ? ignoreReason : null });
  };
  const pickPayout = (withdrawal: ReconcileWithdrawalInput, names: string[], days: number) => {
    const options = names.flatMap((name) => payoutsBySupplier.get(name) ?? [])
      .filter((payout) => free(payout) && anySameAmount(withdrawal.amount, [payout.amount]) && paidDateFits(withdrawal.date, payout, days))
      .sort((a, b) => dateGap(withdrawal.date, a) - dateGap(withdrawal.date, b));
    return options[0] ?? null;
  };
  const pickBulk = (withdrawal: ReconcileWithdrawalInput, pool: ReconcilePayoutInput[]) => findSubsetSum(pool, (payout) => payout.amount, withdrawal.amount);

  // 1단계: 관리자가 정한 것 · 같은 받는 분 규칙 · 받는 분 이름
  type Pending = { withdrawal: ReconcileWithdrawalInput; names: string[]; fixed: boolean; how: WithdrawalHow };
  const pending: Pending[] = [];
  for (const withdrawal of ordered) {
    const decision = withdrawal.decision;
    if (decision?.kind === "ignore" || decision?.kind === "refund") {
      settle(withdrawal, "ignored", "decision", null, [], [], decision.kind === "refund" ? "refund" : "other");
      continue;
    }
    if (decision?.kind === "supplier") {
      const refs = decision.refs.map((ref) => payoutById.get(ref)).filter((payout): payout is ReconcilePayoutInput => Boolean(payout));
      if (refs.length > 0) settle(withdrawal, "linked", "decision", decision.supplierName, refs);
      else pending.push({ withdrawal, names: [decision.supplierName], fixed: true, how: "decision" });
      continue;
    }
    const rule = withdrawal.counterpartyKey ? input.rules[withdrawal.counterpartyKey] : undefined;
    if (rule?.kind === "ignore" || rule?.kind === "refund") {
      settle(withdrawal, "ignored", "rule", null, [], [], rule.kind === "refund" ? "refund" : "other");
      continue;
    }
    if (rule?.kind === "supplier") {
      pending.push({ withdrawal, names: [rule.supplierName], fixed: true, how: "rule" });
      continue;
    }
    pending.push({ withdrawal, names: nameCandidates(withdrawal.parts, input.suppliers), fixed: false, how: "name" });
  }

  // 2단계: 공급사를 아는(또는 이름이 보이는) 출금 → 그 공급사 지급 기록
  const nameless: ReconcileWithdrawalInput[] = [];
  for (const item of pending) {
    if (item.names.length === 0) {
      nameless.push(item.withdrawal);
      continue;
    }
    const one = pickPayout(item.withdrawal, item.names, RECONCILE_PAID_DAYS);
    if (one) {
      settle(item.withdrawal, "linked", item.how, one.supplierName, [one]);
      continue;
    }
    const pool = item.names.flatMap((name) => payoutsBySupplier.get(name) ?? []).filter((payout) => free(payout) && paidDateFits(item.withdrawal.date, payout, RECONCILE_PAID_DAYS));
    const bulk = pickBulk(item.withdrawal, pool);
    if (bulk) {
      const names = [...new Set(bulk.map((payout) => payout.supplierName))];
      settle(item.withdrawal, "linked", item.how === "name" ? "bulk" : item.how, names.length === 1 ? names[0] : null, bulk);
      continue;
    }
    if (item.fixed || item.names.length === 1) settle(item.withdrawal, "no_record", item.how, item.names[0], []);
    else settle(item.withdrawal, "unknown", null, null, [], item.names);
  }

  // 3단계: 이름이 안 보이는 출금 — 금액·날짜가 같은 지급 기록이 하나뿐이면 그것
  const leftover: ReconcileWithdrawalInput[] = [];
  for (const withdrawal of nameless) {
    const options = input.payouts.filter((payout) => free(payout) && payout.paidOn !== null && sameAmount(withdrawal.amount, payout.amount)
      && Math.abs(daysBetweenDates(payout.paidOn, withdrawal.date)) <= RECONCILE_AMOUNT_ONLY_DAYS);
    if (options.length === 1) settle(withdrawal, "linked", "amount", options[0].supplierName, [options[0]]);
    else leftover.push(withdrawal);
  }
  // 4단계: 대량이체 — 같은 날(±2일) 지급 기록 여러 개의 합
  for (const withdrawal of leftover) {
    const pool = input.payouts.filter((payout) => free(payout) && payout.paidOn !== null && Math.abs(daysBetweenDates(payout.paidOn, withdrawal.date)) <= 2);
    const bulk = pickBulk(withdrawal, pool);
    if (bulk) {
      const names = [...new Set(bulk.map((payout) => payout.supplierName))];
      settle(withdrawal, "linked", "bulk", names.length === 1 ? names[0] : null, bulk);
    } else {
      settle(withdrawal, "unknown", null, null, []);
    }
  }

  // ── 받아야 할 것: 지급 기록 + 지급 기록 없는 공급사 출금 ──
  const obligations: ObligationResult[] = input.payouts.map((payout) => ({
    id: payoutId(payout),
    source: "payout",
    supplierName: payout.supplierName,
    payout,
    withdrawalIds: linkedTo.get(payoutId(payout)) ?? [],
    amount: payout.amount,
    amounts: [...new Set([payout.amount, ...payout.amounts].filter((amount) => amount > 0))],
    start: payout.start,
    end: payout.end,
    paidOn: payout.paidOn,
    deadline: invoiceDeadline(payout.end, payout.paidOn),
    invoice: { status: "waiting", how: null, keys: [], received: 0, shared: false }
  }));
  for (const withdrawal of results.values()) {
    if (withdrawal.status !== "no_record" || !withdrawal.supplierName) continue;
    const id = `tx:${withdrawal.id}`;
    withdrawal.obligationIds = [id];
    obligations.push({
      id,
      source: "bank",
      supplierName: withdrawal.supplierName,
      payout: null,
      withdrawalIds: [withdrawal.id],
      amount: withdrawal.amount,
      amounts: [withdrawal.amount],
      start: withdrawal.date,
      end: withdrawal.date,
      paidOn: withdrawal.date,
      deadline: invoiceDeadline(withdrawal.date, withdrawal.date),
      invoice: { status: "waiting", how: null, keys: [], received: 0, shared: false }
    });
  }

  // ── 세금계산서 짝짓기(공급사 사업자번호로) ──
  // 발행처로만 아는 곳(fromInvoices)은 통장 출금이 하나라도 그곳으로 정해졌을 때만 — 카드로 낸 광고비처럼 통장 출금이 없는 곳의 세금계산서는
  // 예전처럼 어느 공급사에도 붙이지 않아요(공급사 표·달마다 대조에 '보낸 돈 없음' 줄이 쌓이지 않게)
  const attributed = new Set<string>();
  for (const withdrawal of results.values()) if (withdrawal.supplierName) attributed.add(withdrawal.supplierName);
  const supplierOfCorp = new Map<string, string>();
  for (const supplier of input.suppliers) {
    if (supplier.fromInvoices && !attributed.has(supplier.name)) continue;
    const number = digitsOnly(supplier.businessNumber);
    if (number.length === 10 && !supplierOfCorp.has(number)) supplierOfCorp.set(number, supplier.name);
  }
  const invoiceResults: InvoiceResult[] = input.invoices.map((invoice) => ({ ...invoice, supplierName: supplierOfCorp.get(digitsOnly(invoice.corpNum)) ?? null, obligationIds: [] }));
  const invoicesBySupplier = new Map<string, InvoiceResult[]>();
  for (const invoice of invoiceResults) {
    if (!invoice.supplierName) continue;
    const list = invoicesBySupplier.get(invoice.supplierName) ?? [];
    list.push(invoice);
    invoicesBySupplier.set(invoice.supplierName, list);
  }
  const obligationsBySupplier = new Map<string, ObligationResult[]>();
  for (const obligation of obligations) {
    const list = obligationsBySupplier.get(obligation.supplierName) ?? [];
    list.push(obligation);
    obligationsBySupplier.set(obligation.supplierName, list);
  }

  for (const [supplierName, owed] of obligationsBySupplier) {
    const invoices = (invoicesBySupplier.get(supplierName) ?? []).sort((a, b) => a.writeDate.localeCompare(b.writeDate) || a.ntsSendKey.localeCompare(b.ntsSendKey));
    const used = new Set<string>();
    const sortedOwed = [...owed].sort((a, b) => a.end.localeCompare(b.end) || (a.paidOn ?? "").localeCompare(b.paidOn ?? "") || a.id.localeCompare(b.id));
    const assign = (obligation: ObligationResult, picked: InvoiceResult[], how: InvoiceMatchHow, shared = false) => {
      for (const invoice of picked) {
        used.add(invoice.ntsSendKey);
        invoice.obligationIds.push(obligation.id);
      }
      obligation.invoice = { status: "received", how, keys: picked.map((invoice) => invoice.ntsSendKey), received: picked.reduce((sum, invoice) => sum + invoice.totalAmount, 0), shared };
    };
    const open = () => sortedOwed.filter((obligation) => obligation.invoice.how === null);
    const unused = () => invoices.filter((invoice) => !used.has(invoice.ntsSendKey));

    // ① 공급사가 알려 준 승인번호
    for (const obligation of open()) {
      const approval = approvalKey(obligation.payout?.goodsInvoice.approvalNo);
      if (approval.length < 10) continue;
      const found = unused().find((invoice) => approvalKey(invoice.ntsSendKey) === approval);
      if (found) assign(obligation, [found], "approval");
    }
    // ② 금액이 같은 한 장(작성일자가 판매 기간 끝에 가장 가까운 것)
    for (const obligation of open()) {
      const options = unused().filter((invoice) => windowFits(obligation, invoice.writeDate) && anySameAmount(invoice.totalAmount, obligation.amounts))
        .sort((a, b) => Math.abs(daysBetweenDates(obligation.end, a.writeDate)) - Math.abs(daysBetweenDates(obligation.end, b.writeDate)));
      if (options[0]) assign(obligation, [options[0]], "exact");
    }
    // ③ 두 장 합(과세 세금계산서 + 면세 계산서처럼)
    for (const obligation of open()) {
      const pool = unused().filter((invoice) => windowFits(obligation, invoice.writeDate));
      let pair: InvoiceResult[] | null = null;
      for (let i = 0; i < pool.length && !pair; i += 1) {
        for (let j = i + 1; j < pool.length && !pair; j += 1) {
          if (anySameAmount(pool[i].totalAmount + pool[j].totalAmount, obligation.amounts)) pair = [pool[i], pool[j]];
        }
      }
      if (pair) assign(obligation, pair, "pair");
    }
    // ④ 같은 달 합계(여러 번 보낸 것을 한 달 치로 모아 발행)
    const monthsOwed = new Map<string, ObligationResult[]>();
    for (const obligation of open()) monthsOwed.set(obligation.end.slice(0, 7), [...(monthsOwed.get(obligation.end.slice(0, 7)) ?? []), obligation]);
    for (const [month, group] of monthsOwed) {
      const monthInvoices = unused().filter((invoice) => invoice.writeDate.slice(0, 7) === month);
      if (monthInvoices.length === 0) continue;
      const owedTotal = group.reduce((sum, obligation) => sum + obligation.amount, 0);
      const gotTotal = monthInvoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0);
      if (!sameAmount(owedTotal, gotTotal)) continue;
      for (const invoice of monthInvoices) used.add(invoice.ntsSendKey);
      for (const obligation of group) {
        for (const invoice of monthInvoices) invoice.obligationIds.push(obligation.id);
        obligation.invoice = { status: "received", how: "month", keys: monthInvoices.map((invoice) => invoice.ntsSendKey), received: gotTotal, shared: group.length > 1 };
      }
    }
    // ④-2 달을 넘겨 모아 발행(2026-12-15 네 번째 요청 — 1월부터 대조하니 석 달 치 월세를 한 장으로, 주마다 보낸 돈을 다음 달 초 지급까지
    //     한 장으로 받은 경우가 보임): 세금계산서 한 장 = 작성일자 150일 전 ~ 10일 뒤에 보낸 돈 여러 번의 합(오래된 것부터)
    for (const invoice of unused()) {
      const pool = open()
        .filter((obligation) => obligation.end >= addDays(invoice.writeDate, -RECONCILE_MULTI_DAYS) && obligation.end <= addDays(invoice.writeDate, 10))
        .sort((a, b) => a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
      const group = findSubsetSum(pool, (obligation) => obligation.amount, invoice.totalAmount);
      if (!group) continue;
      used.add(invoice.ntsSendKey);
      for (const obligation of group) {
        invoice.obligationIds.push(obligation.id);
        obligation.invoice = { status: "received", how: "multi", keys: [invoice.ntsSendKey], received: invoice.totalAmount, shared: true };
      }
    }
    // ④-3 한 번 보낸 돈 = 그 전 150일 ~ 45일 뒤 세금계산서 여러 장의 합(밀린 몇 달 치를 한 번에 보낸 경우)
    for (const obligation of open()) {
      const pool = unused().filter((invoice) => invoice.writeDate >= addDays(obligation.end, -RECONCILE_MULTI_DAYS) && invoice.writeDate <= addDays(obligation.paidOn ?? obligation.end, 45));
      const picked = findSubsetSum(pool, (invoice) => invoice.totalAmount, obligation.amount);
      if (picked) assign(obligation, picked, "multi");
    }
    // ⑤ 직접 '발행 확인'한 것(홈택스에서 못 찾았어도 받은 것으로)
    for (const obligation of open()) {
      if (obligation.payout?.goodsInvoice.status === "confirmed") obligation.invoice = { status: "received", how: "manual", keys: [], received: 0, shared: false };
    }
    // ⑥ 그 달에 받은 것이 있는데 금액이 다름 · ⑦ 없음 → 기한 전 기다리는 중 / 지나면 미발행
    for (const obligation of open()) {
      const month = obligation.end.slice(0, 7);
      const monthInvoices = unused().filter((invoice) => invoice.writeDate.slice(0, 7) === month || windowFits(obligation, invoice.writeDate));
      if (monthInvoices.length > 0) {
        for (const invoice of monthInvoices) if (!invoice.obligationIds.includes(obligation.id)) invoice.obligationIds.push(obligation.id);
        obligation.invoice = { status: "partial", how: null, keys: monthInvoices.map((invoice) => invoice.ntsSendKey), received: monthInvoices.reduce((sum, invoice) => sum + invoice.totalAmount, 0), shared: true };
      } else {
        obligation.invoice = { status: input.today > obligation.deadline ? "missing" : "waiting", how: null, keys: [], received: 0, shared: false };
      }
    }
  }

  const withdrawals = input.withdrawals.map((withdrawal) => results.get(withdrawal.id)!).filter(Boolean);
  return { withdrawals, obligations, invoices: invoiceResults };
}

// ── 3) 월별 · 공급사별 대조('출금 대조' 메뉴 — 2026-12-14 두 번째 요청 "메뉴를 따로 만들어서 실시간 월별로 쭉 대조 —
//       통장 출금 금액 = 공급사(매입처)한테 받은 세금계산서") ─────────────────────────────────────────
// 출금 한 줄을 받아야 할 것(지급 기록 · 지급 기록 없는 출금)마다 나눈 '조각'으로 셉니다. 한 금액을 두 번 세지 않아요.
//  · 보낸 돈: 출금 금액을 그 출금이 맞은 지급들의 금액 비율로 나눔(대량이체 한 줄 = 여러 공급사·여러 지급)
//  · 받은 세금계산서: 세금계산서 한 장 금액을 그 장을 쓰는 지급들 금액 비율로 나누고(같은 달 합계·금액 다름은 여러 지급이 함께 씀),
//    그 지급의 몫을 그 지급을 보낸 출금들에 보낸 금액 비율로 나눔(한 지급을 두 번에 나눠 보낸 경우)
//  · 직접 '발행 확인'(홈택스 자료로 못 찾음)은 받을 금액을 받은 것으로 세고 따로(manual) 표시
//  · 달 = 출금한 날의 달 · 확인 필요·공급사 지급 아님 출금은 보낸 돈에 넣지 않고 따로 셈
//  · 통장 내역 전 지급(2026-12-15 — 바로빌 계좌조회를 등록한 날부터만 출금이 있어서): 통장 출금과 맞추지 못한 지급 기록 중
//    통장 출금이 있는 첫날(bankCoverageStart) 전 것은 그 지급 기록 금액을 보낸 돈으로 셈(조각 source "payout", 달 = 입금일의 달).
//    통장 내역이 하나도 없으면 지급 기록 모두를 그렇게 셈. 첫날 뒤의 것만 '통장 출금에서 못 찾은 지급'

export type ReconcileAmount = { count: number; amount: number };

export type ReconcilePiece = {
  /** 출금 id · 통장 내역 전 지급은 `pay:${지급 id}` */
  withdrawalId: string;
  /** bank = 통장 출금 · payout = 통장 내역 전이라 공급사 정산 지급 기록으로 셈 */
  source: "bank" | "payout";
  date: string;
  /** 출금한 달(지급 기록은 입금일의 달) */
  month: string;
  /** supplier 공급사 지급 · unknown 확인 필요 · ignored 공급사 지급 아님 · refund 매출처(위탁셀러) 환불 */
  kind: "supplier" | "unknown" | "ignored" | "refund";
  /** 공급사(확인 필요·공급사 지급 아님은 null) */
  supplierName: string | null;
  obligationId: string | null;
  status: ReconcileInvoiceStatus | null;
  /** 직접 '발행 확인'으로 받은 것으로 셈(세금계산서 자료 없음) */
  manual: boolean;
  /** 이 조각의 출금 금액(원, 나눠서 소수가 될 수 있음 — 합칠 때 반올림) */
  sent: number;
  /** 이 조각에 맞춘 세금계산서 금액 */
  received: number;
  deadline: string | null;
};

/** total을 weights 비율로(모두 0이면 똑같이) */
function shareOut(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((acc, weight) => acc + Math.max(0, weight), 0);
  if (sum <= 0) return weights.map(() => total / weights.length);
  return weights.map((weight) => (total * Math.max(0, weight)) / sum);
}

/** 통장 출금 내역이 있는 첫날(가져온 출금 중 가장 이른 날 · 없으면 null). 이 날 전 지급 기록은 통장과 맞춰 볼 수 없어 지급 기록으로 셈 */
export function bankCoverageStart(withdrawals: Array<Pick<ReconcileWithdrawalInput, "date">>): string | null {
  let first: string | null = null;
  for (const withdrawal of withdrawals) if (first === null || withdrawal.date < first) first = withdrawal.date;
  return first;
}

/** 지급의 날(입금일 — 모르면 판매 기간 끝) */
const obligationDate = (obligation: Pick<ObligationResult, "paidOn" | "end">) => obligation.paidOn ?? obligation.end;

/** 통장 출금과 맞추지 못한 지급 기록 중 통장 내역 전 것(bankFrom 전 · 통장 내역이 없으면 모두) — 보낸 돈으로 셈 */
export function isPayoutBeforeBank(obligation: Pick<ObligationResult, "source" | "withdrawalIds" | "paidOn" | "end">, bankFrom: string | null) {
  return obligation.source === "payout" && obligation.withdrawalIds.length === 0 && (bankFrom === null || obligationDate(obligation) < bankFrom);
}

/** 보낸 돈 조각들 — bankFrom = 통장 출금이 있는 첫날(bankCoverageStart, 없으면 null) */
export function reconcilePieces(result: ReconcileResult, bankFrom: string | null): ReconcilePiece[] {
  const obligationById = new Map(result.obligations.map((obligation) => [obligation.id, obligation]));
  // 지급(받아야 할 것)마다 받은 세금계산서 금액 — 한 장은 그 장을 쓰는 지급들에 금액 비율로
  const obligationReceived = new Map<string, number>();
  for (const invoice of result.invoices) {
    const users = [...new Set(invoice.obligationIds)]
      .map((id) => obligationById.get(id))
      .filter((obligation): obligation is ObligationResult => Boolean(obligation)
        && (obligation!.invoice.status === "received" || obligation!.invoice.status === "partial")
        && obligation!.invoice.keys.includes(invoice.ntsSendKey));
    const shares = shareOut(invoice.totalAmount, users.map((obligation) => obligation.amount));
    users.forEach((obligation, index) => obligationReceived.set(obligation.id, (obligationReceived.get(obligation.id) ?? 0) + shares[index]));
  }
  for (const obligation of result.obligations) {
    if (obligation.invoice.status === "received" && obligation.invoice.how === "manual") obligationReceived.set(obligation.id, obligation.amount);
  }

  const pieces: ReconcilePiece[] = [];
  type Raw = { withdrawal: WithdrawalResult; obligation: ObligationResult; sent: number };
  const byObligation = new Map<string, Raw[]>();
  for (const withdrawal of result.withdrawals) {
    const month = withdrawal.date.slice(0, 7);
    if (withdrawal.status === "ignored" || withdrawal.status === "unknown") {
      const kind = withdrawal.status === "unknown" ? "unknown" : withdrawal.ignoreReason === "refund" ? "refund" : "ignored";
      pieces.push({ withdrawalId: withdrawal.id, source: "bank", date: withdrawal.date, month, kind, supplierName: null, obligationId: null, status: null, manual: false, sent: withdrawal.amount, received: 0, deadline: null });
      continue;
    }
    const owed = [...new Set(withdrawal.obligationIds)].map((id) => obligationById.get(id)).filter((obligation): obligation is ObligationResult => Boolean(obligation));
    if (owed.length === 0) {
      // 지급을 찾지 못한 공급사 출금(규칙상 생기지 않음) — 보낸 돈으로만
      pieces.push({ withdrawalId: withdrawal.id, source: "bank", date: withdrawal.date, month, kind: "supplier", supplierName: withdrawal.supplierName, obligationId: null, status: "waiting", manual: false, sent: withdrawal.amount, received: 0, deadline: null });
      continue;
    }
    const sents = shareOut(withdrawal.amount, owed.map((obligation) => obligation.amount));
    owed.forEach((obligation, index) => {
      const list = byObligation.get(obligation.id) ?? [];
      list.push({ withdrawal, obligation, sent: sents[index] });
      byObligation.set(obligation.id, list);
    });
  }
  for (const [id, group] of byObligation) {
    const obligation = group[0].obligation;
    const received = shareOut(obligationReceived.get(id) ?? 0, group.map((raw) => raw.sent));
    group.forEach((raw, index) => pieces.push({
      withdrawalId: raw.withdrawal.id,
      source: "bank",
      date: raw.withdrawal.date,
      month: raw.withdrawal.date.slice(0, 7),
      kind: "supplier",
      supplierName: obligation.supplierName,
      obligationId: id,
      status: obligation.invoice.status,
      manual: obligation.invoice.how === "manual",
      sent: raw.sent,
      received: received[index],
      deadline: obligation.deadline
    }));
  }
  // 통장 내역 전 지급 — 지급 기록 금액을 보낸 돈으로(한 지급 = 한 조각)
  for (const obligation of result.obligations) {
    if (!isPayoutBeforeBank(obligation, bankFrom)) continue;
    const date = obligationDate(obligation);
    pieces.push({
      withdrawalId: `pay:${obligation.id}`,
      source: "payout",
      date,
      month: date.slice(0, 7),
      kind: "supplier",
      supplierName: obligation.supplierName,
      obligationId: obligation.id,
      status: obligation.invoice.status,
      manual: obligation.invoice.how === "manual",
      sent: obligation.amount,
      received: obligationReceived.get(obligation.id) ?? 0,
      deadline: obligation.deadline
    });
  }
  return pieces.sort((a, b) => a.date.localeCompare(b.date) || a.withdrawalId.localeCompare(b.withdrawalId) || (a.obligationId ?? "").localeCompare(b.obligationId ?? ""));
}

/** 나쁜 것부터: 미발행 → 금액 다름 → 기다리는 중 → 받음 */
export const RECONCILE_STATUS_ORDER: ReconcileInvoiceStatus[] = ["missing", "partial", "waiting", "received"];

export type ReconcileTally = {
  /** 공급사에 보낸 돈(출금 수 · 금액 — 통장 내역 전 지급은 지급 기록 수 · 금액) */
  sent: ReconcileAmount;
  /** sent 중 통장 내역 전이라 지급 기록으로 센 것 */
  fromPayouts: ReconcileAmount;
  /** 보낸 돈에 맞춘 세금계산서 금액(직접 발행 확인은 받을 금액으로) */
  received: number;
  /** received − sent(−면 덜 받음) */
  diff: number;
  /** received 중 직접 '발행 확인'으로 센 금액 */
  manual: number;
  /** 세금계산서 상태마다 보낸 돈(수 = 그 상태가 있는 출금 수) */
  statuses: Record<ReconcileInvoiceStatus, ReconcileAmount>;
  /** 아직 안 온 것(기다리는 중·미발행) 중 가장 이른 기한 */
  deadline: string | null;
};

function emptyStatuses(): Record<ReconcileInvoiceStatus, ReconcileAmount> {
  return { missing: { count: 0, amount: 0 }, partial: { count: 0, amount: 0 }, waiting: { count: 0, amount: 0 }, received: { count: 0, amount: 0 } };
}

function amountOfPieces(pieces: ReconcilePiece[]): ReconcileAmount {
  return { count: new Set(pieces.map((piece) => piece.withdrawalId)).size, amount: Math.round(pieces.reduce((sum, piece) => sum + piece.sent, 0)) };
}

/** 공급사 지급 조각들 → 보낸 돈 · 받은 세금계산서 · 차이 · 상태별 */
export function tallyReconcile(pieces: ReconcilePiece[]): ReconcileTally {
  const supplierPieces = pieces.filter((piece) => piece.kind === "supplier");
  const sent = amountOfPieces(supplierPieces);
  const received = Math.round(supplierPieces.reduce((sum, piece) => sum + piece.received, 0));
  const statuses = emptyStatuses();
  for (const status of RECONCILE_STATUS_ORDER) statuses[status] = amountOfPieces(supplierPieces.filter((piece) => piece.status === status));
  const open = supplierPieces.filter((piece) => (piece.status === "waiting" || piece.status === "missing") && piece.deadline).map((piece) => piece.deadline!).sort();
  return {
    sent,
    fromPayouts: amountOfPieces(supplierPieces.filter((piece) => piece.source === "payout")),
    received,
    diff: received - sent.amount,
    manual: Math.round(supplierPieces.filter((piece) => piece.manual).reduce((sum, piece) => sum + piece.received, 0)),
    statuses,
    deadline: open[0] ?? null
  };
}

/** 받은 세금계산서가 지급과 맞았는지(맞은 지급이 하나라도 있으면) */
function invoiceLinked(invoice: InvoiceResult, obligationById: Map<string, ObligationResult>) {
  return invoice.obligationIds.some((id) => obligationById.get(id)?.invoice.status === "received");
}

export type ReconcileInvoiceTally = ReconcileAmount & {
  /** 짝을 못 찾은 것(맞는 출금·지급이 없음) */
  unmatched: ReconcileAmount;
};

/** 못 받은 돈 = 보낸 돈 − 받은 세금계산서(0 아래면 0) · '받음'은 0(금액을 ±10원까지 같게 보고 맞춘 것이라 몇 원 남아도 못 받은 돈이
 *  아님) — 공급사 표 · 숫자 카드 · 달마다 대조 줄이 함께 씀(2026-12-15 월별 정리 때 화면에서 옮김) */
export function reconcileOwedOf(row: Pick<ReconcileTally, "sent" | "received"> & { status: ReconcileInvoiceStatus | null }) {
  return row.status === "received" ? 0 : Math.max(0, row.sent.amount - row.received);
}

/** 그 기간을 공급사마다 센 것 — 그 기간만 골랐을 때 숫자 카드('세금계산서 못 받은 돈'·'기한 지남')와 상태 탭 수와 같음 */
export type ReconcileSupplierCounts = {
  /** 그 기간 공급사에 보낸 돈이 있는 공급사 수 */
  count: number;
  /** 가장 나쁜 세금계산서 상태마다 공급사 수 */
  statuses: Record<ReconcileInvoiceStatus, number>;
  /** 못 받은 돈이 있는 공급사 수 · 금액(공급사마다 reconcileOwedOf) */
  owed: ReconcileAmount;
  /** 기한 지난(미발행) 돈이 있는 공급사 수 · 그 보낸 돈 */
  late: ReconcileAmount;
};

/** 공급사 지급 조각들 → 공급사마다 상태·못 받은 돈을 세어 합침(reconcileSupplierRows와 같은 묶음·규칙) */
export function supplierCountsOf(pieces: ReconcilePiece[]): ReconcileSupplierCounts {
  const bySupplier = new Map<string, ReconcilePiece[]>();
  for (const piece of pieces) {
    if (piece.kind !== "supplier" || !piece.supplierName) continue;
    bySupplier.set(piece.supplierName, [...(bySupplier.get(piece.supplierName) ?? []), piece]);
  }
  const counts: ReconcileSupplierCounts = { count: 0, statuses: { missing: 0, partial: 0, waiting: 0, received: 0 }, owed: { count: 0, amount: 0 }, late: { count: 0, amount: 0 } };
  for (const list of bySupplier.values()) {
    const tally = tallyReconcile(list);
    const status = RECONCILE_STATUS_ORDER.find((item) => tally.statuses[item].count > 0) ?? null;
    if (!status) continue;
    counts.count += 1;
    counts.statuses[status] += 1;
    const owed = reconcileOwedOf({ ...tally, status });
    if (owed > 0) counts.owed = { count: counts.owed.count + 1, amount: counts.owed.amount + owed };
    if (tally.statuses.missing.count > 0) counts.late = { count: counts.late.count + 1, amount: counts.late.amount + tally.statuses.missing.amount };
  }
  return counts;
}

export type ReconcileMonthRow = ReconcileTally & {
  month: string;
  /** 그 달을 공급사마다 센 것(2026-12-15 '달마다 대조' 줄 — 그 달을 고르면 보이는 숫자 카드·상태 탭과 같음) */
  supplierCounts: ReconcileSupplierCounts;
  /** 그 달 통장 출금 전체(공급사 지급 · 확인 필요 · 공급사 지급 아님 · 매출처 환불) — 달마다 대조 판 아래 '총 출금' */
  withdrawals: ReconcileAmount;
  /**
   * 그 달 통장 입금 전체(2026-12-16 관리자 "그 달 총 입금금액 · 총 출금금액 두 줄로 — 더 깔끔하게 처리") — 바로빌 계좌조회 입금 + 올린 통장 파일의
   * 입금(같은 입금은 한 번, withoutDuplicateImports). 출금 대조(공급사 지급 ↔ 세금계산서)에는 쓰지 않고 통장 내역이 다 들어왔는지 은행 거래내역과
   * 견줘 보는 데만 씀
   */
  deposits: ReconcileAmount;
  unknown: ReconcileAmount;
  /** 공급사 지급 아님(임대료·카드값… — 매출처 환불은 빼고) */
  ignored: ReconcileAmount;
  /** 매출처(위탁셀러) 환불로 정한 출금(2026-12-15) */
  refunds: ReconcileAmount;
  /** 지급 완료로 적었는데 통장 출금에서 못 찾은 지급(입금일이 그 달 — 통장 출금이 있는 첫날부터의 것만) */
  payoutsWithoutBank: ReconcileAmount;
  /** 그 달 작성일자 공급사 세금계산서(참고 — 보낸 돈과 맞춘 것은 received) */
  invoices: ReconcileInvoiceTally;
};

export type ReconcileSupplierRow = ReconcileTally & {
  supplierName: string;
  /** 공급사 관리에 없고 받은 세금계산서의 발행처 이름으로 출금을 찾은 곳(2026-12-16) */
  fromInvoices: boolean;
  /** 사업자등록번호("123-45-67890", 없으면 null — 2026-12-15 한 표 화면의 검색·이름 밑 글자) */
  businessNumber: string | null;
  /** 가장 나쁜 세금계산서 상태(그 기간 보낸 돈이 없으면 null) */
  status: ReconcileInvoiceStatus | null;
  noBusinessNumber: boolean;
  payoutsWithoutBank: ReconcileAmount;
  invoices: ReconcileInvoiceTally;
};

function invoiceTally(invoices: InvoiceResult[], obligationById: Map<string, ObligationResult>): ReconcileInvoiceTally {
  const unmatched = invoices.filter((invoice) => !invoiceLinked(invoice, obligationById));
  const total = (list: InvoiceResult[]) => list.reduce((sum, invoice) => sum + invoice.totalAmount, 0);
  return { count: invoices.length, amount: total(invoices), unmatched: { count: unmatched.length, amount: total(unmatched) } };
}

/** 지급 완료로 적었는데 통장 출금에서 못 찾은 지급 — 통장 출금이 있는 첫날(bankFrom)부터의 것만(그 전은 지급 기록으로 셈) */
function payoutsWithoutBankOf(result: ReconcileResult, bankFrom: string | null) {
  if (bankFrom === null) return [];
  return result.obligations.filter((obligation) => obligation.source === "payout" && obligation.withdrawalIds.length === 0 && obligationDate(obligation) >= bankFrom);
}

const obligationMonth = (obligation: Pick<ObligationResult, "paidOn" | "end">) => obligationDate(obligation).slice(0, 7);

function amountOfObligations(list: ObligationResult[]): ReconcileAmount {
  return { count: list.length, amount: list.reduce((sum, obligation) => sum + obligation.amount, 0) };
}

/** 통장 줄(입금 또는 출금 한 가지) → 달마다 줄 수 · 금액(2026-12-16 달마다 대조 판 '총 입금') */
export function bankMonthTotals(rows: Array<{ transDate: string; amount: number }>): Map<string, ReconcileAmount> {
  const totals = new Map<string, ReconcileAmount>();
  for (const row of rows) {
    const month = row.transDate.slice(0, 7);
    const total = totals.get(month) ?? { count: 0, amount: 0 };
    totals.set(month, { count: total.count + 1, amount: total.amount + row.amount });
  }
  return totals;
}

/** 달마다(months 순서 그대로) 보낸 돈 ↔ 받은 세금계산서. deposits = 달마다 통장 입금(bankMonthTotals — 없으면 0) */
export function reconcileMonthRows(result: ReconcileResult, pieces: ReconcilePiece[], months: string[], options: { bankFrom: string | null; deposits?: Map<string, ReconcileAmount> }): ReconcileMonthRow[] {
  const obligationById = new Map(result.obligations.map((obligation) => [obligation.id, obligation]));
  const withoutBank = payoutsWithoutBankOf(result, options.bankFrom);
  return months.map((month) => {
    const here = pieces.filter((piece) => piece.month === month);
    return {
      month,
      ...tallyReconcile(here),
      supplierCounts: supplierCountsOf(here),
      withdrawals: amountOfPieces(here.filter((piece) => piece.source === "bank")),
      deposits: options.deposits?.get(month) ?? { count: 0, amount: 0 },
      unknown: amountOfPieces(here.filter((piece) => piece.kind === "unknown")),
      ignored: amountOfPieces(here.filter((piece) => piece.kind === "ignored")),
      refunds: amountOfPieces(here.filter((piece) => piece.kind === "refund")),
      payoutsWithoutBank: amountOfObligations(withoutBank.filter((obligation) => obligationMonth(obligation) === month)),
      invoices: invoiceTally(result.invoices.filter((invoice) => invoice.supplierName && invoice.writeDate.slice(0, 7) === month), obligationById)
    };
  });
}

/** 그 기간 공급사마다 — 미발행 → 금액 다름 → 기다리는 중 → 받음 → 보낸 돈 없음, 같으면 차이가 큰 것 · 이름 순.
 *  months = 한 달("2026-12") 또는 여러 달(2026-12-15 한 표 화면의 '모든 달' — 정산 시작 달 ~ 이번 달) */
export function reconcileSupplierRows(result: ReconcileResult, pieces: ReconcilePiece[], months: string | string[], options: { bankFrom: string | null; noBusinessNumber: (supplierName: string) => boolean; businessNumberOf?: (supplierName: string) => string | null; fromInvoices?: (supplierName: string) => boolean }): ReconcileSupplierRow[] {
  const obligationById = new Map(result.obligations.map((obligation) => [obligation.id, obligation]));
  const period = new Set(Array.isArray(months) ? months : [months]);
  const piecesBy = new Map<string, ReconcilePiece[]>();
  for (const piece of pieces) {
    if (!period.has(piece.month) || piece.kind !== "supplier" || !piece.supplierName) continue;
    piecesBy.set(piece.supplierName, [...(piecesBy.get(piece.supplierName) ?? []), piece]);
  }
  const withoutBankBy = new Map<string, ObligationResult[]>();
  for (const obligation of payoutsWithoutBankOf(result, options.bankFrom)) {
    if (!period.has(obligationMonth(obligation))) continue;
    withoutBankBy.set(obligation.supplierName, [...(withoutBankBy.get(obligation.supplierName) ?? []), obligation]);
  }
  const invoicesBy = new Map<string, InvoiceResult[]>();
  for (const invoice of result.invoices) {
    if (!invoice.supplierName || !period.has(invoice.writeDate.slice(0, 7))) continue;
    invoicesBy.set(invoice.supplierName, [...(invoicesBy.get(invoice.supplierName) ?? []), invoice]);
  }
  const names = [...new Set([...piecesBy.keys(), ...withoutBankBy.keys(), ...invoicesBy.keys()])];
  const rank = (status: ReconcileInvoiceStatus | null) => (status ? RECONCILE_STATUS_ORDER.indexOf(status) : RECONCILE_STATUS_ORDER.length);
  return names.map((supplierName) => {
    const tally = tallyReconcile(piecesBy.get(supplierName) ?? []);
    const status = RECONCILE_STATUS_ORDER.find((item) => tally.statuses[item].count > 0) ?? null;
    return {
      supplierName,
      fromInvoices: options.fromInvoices?.(supplierName) ?? false,
      businessNumber: options.businessNumberOf?.(supplierName) ?? null,
      ...tally,
      status,
      noBusinessNumber: options.noBusinessNumber(supplierName),
      payoutsWithoutBank: amountOfObligations(withoutBankBy.get(supplierName) ?? []),
      invoices: invoiceTally(invoicesBy.get(supplierName) ?? [], obligationById)
    };
  }).sort((a, b) => rank(a.status) - rank(b.status) || Math.abs(b.diff) - Math.abs(a.diff) || a.supplierName.localeCompare(b.supplierName, "ko"));
}

// ── 화면 응답(GET /api/baljuora/admin/tax-invoices/reconcile?month) ─────────────────────────────
// 2026-12-15 관리자 요청("클로브처럼 원페이지로 — 출금했으면 공급사한테 세금계산서를 받았냐 안 받았냐")으로 '출금 대조' 화면을 공급사 한
// 표로 바꾸며 month=all(정산 시작 달 ~ 이번 달)과 목록 고르기를 더했습니다. 목록(출금·통장에서 못 찾은 지급·받은 세금계산서)은
//  · supplier=공급사 → 그 공급사 것만(표에서 공급사를 펼칠 때)
//  · list=unknown | ignored → 그 상태 출금만(받은 세금계산서·못 찾은 지급은 빈 목록 — 표 화면이 늘 부름)
//    2026-12-15 두 번째: ignored = 공급사 지급 아님(매출처 환불은 빼고) · refund = 매출처(위탁셀러) 환불 ·
//    decided = 고친 출금(직접 정함 + 같은 받는 분 규칙으로 정해진 것 — 최근 고친 것부터, '원래대로'로 되돌림)
//  · 둘 다 없으면 예전처럼 그 기간 전부. 출금은 최근 것부터 RECONCILE_LIST_LIMIT 줄까지(withdrawalsTotal = 자르기 전 수)

/** 출금 대조 시작 달(RECONCILE_START_DATE) ~ 이번 달 모두 */
export const RECONCILE_ALL_MONTHS = "all";
export type ReconcileListKind = "all" | "unknown" | "ignored" | "refund" | "decided";
export const RECONCILE_LIST_KINDS: ReconcileListKind[] = ["all", "unknown", "ignored", "refund", "decided"];
/** 출금 목록 최대 줄 수(서버 응답이 너무 커지지 않게) */
export const RECONCILE_LIST_LIMIT = 500;
/** 달 목록(대조 시작 달 → 이번 달) 최대 달 수 — 공용 monthsBetween 기본 36개월이면 2029년부터 2026년이 빠져 연도 보기(2026-12-17)에서 지난해가 사라짐 → 10년 */
export const RECONCILE_MONTHS_LIMIT = 120;

export type ReconcileSyncPart = { ok: boolean; error: string | null; rows: number; from: string | null; to: string | null; partial: boolean };

export type ReconcileSyncState = {
  at: string | null;
  env: "test" | "live" | null;
  trigger: string | null;
  /** 바로빌 계좌조회(rows = 출금 줄 수 · deposits = 입금 줄 수 — 2026-12-17부터 입금도 함께 가져옴) — 계좌는 은행 이름·끝 4자리만 */
  bank: (ReconcileSyncPart & { accounts: Array<{ bankName: string; tail: string; alias: string }>; deposits?: number }) | null;
  /** 바로빌 홈택스 매입 세금계산서·계산서 */
  invoices: ReconcileSyncPart | null;
  /** 이번에 홈택스 자료로 '발행 확인'을 저절로 한 정산 수(운영 서버만) */
  autoConfirmed: number;
};

export type ReconcileInvoiceBrief = { key: string; writeDate: string; total: number; taxType: number; corpName: string };

export type ReconcileInvoiceSummary = {
  status: ReconcileInvoiceStatus;
  how: InvoiceMatchHow | null;
  /** 받아야 할 금액 · 짝지은(또는 그 달 받은) 세금계산서 합계 */
  expected: number;
  received: number;
  deadline: string;
  invoices: ReconcileInvoiceBrief[];
};

export type ReconcilePayoutBrief = { id: string; supplierName: string; kind: "weekly" | "monthly" | "daily"; period: string; start: string; end: string; amount: number; paidOn: string | null };

/** 이 출금의 받는 분에 걸린 같은 받는 분 규칙 — count = 이 규칙으로 정해진 출금 수(가져온 모든 달 · 직접 정한 출금은 빼고) */
export type ReconcileRuleBrief = { kind: "ignore" | "refund" | "supplier"; supplierName: string | null; by: string | null; at: string | null; count: number };

export type ReconcileWithdrawalRow = {
  id: string;
  date: string;
  time: string;
  amount: number;
  /** 은행 이름 · 계좌 끝 4자리 */
  account: string;
  /** 은행이 준 받는 분·적요 글자 */
  text: string;
  status: WithdrawalStatus;
  how: WithdrawalHow | null;
  supplierName: string | null;
  candidates: string[];
  /** 관리자가 직접 정함(공급사 아님·매출처 환불·공급사 지정) — '원래대로'로 되돌릴 수 있음 */
  decided: boolean;
  /** 직접 정한 사람·때(decided일 때만) */
  decidedBy: string | null;
  decidedAt: string | null;
  /** 공급사 지급 아님(status ignored)의 까닭 — other 공급사 지급 아님 · refund 매출처(위탁셀러) 환불 · 다른 상태는 null */
  ignoreReason: ReconcileIgnoreReason | null;
  /** 이 받는 분에 걸린 같은 받는 분 규칙(없으면 null) */
  rule: ReconcileRuleBrief | null;
  /** 같은 받는 분 규칙을 걸 수 있는지(받는 분 글자가 있음) */
  rulable: boolean;
  payouts: ReconcilePayoutBrief[];
  invoice: ReconcileInvoiceSummary | null;
  /** 이 공급사는 사업자등록번호가 없어 세금계산서를 찾을 수 없음 */
  noBusinessNumber: boolean;
  /** 이 출금에 맞춘 세금계산서 금액(월별·공급사별 대조와 같은 셈 — 공급사 지급이 아니면 0) */
  received: number;
  /** 공급사마다 몫(대량이체로 여러 공급사에 한 번에 보낸 출금만 2개 이상) */
  shares: Array<{ supplierName: string; sent: number; received: number }>;
};

export type ReconcilePayoutRow = ReconcilePayoutBrief & { invoice: ReconcileInvoiceSummary; noBusinessNumber: boolean };

export type ReconcileSupplierInvoiceRow = {
  key: string;
  writeDate: string;
  issueDate: string | null;
  supplierName: string;
  corpName: string;
  total: number;
  supply: number;
  tax: number;
  taxType: number;
  modified: boolean;
  itemName: string | null;
  late: boolean;
  linked: boolean;
};

/** 출금 정하기 응답 — action = 방금 바꾼 것을 되돌리는 열쇠(POST …/reconcile/undo, 바뀐 것이 없으면 null · 하루 동안) */
export type ReconcileDecideResult = { id: string; decision: ReconcileDecisionKind; supplierName: string | null; remembered: boolean; autoConfirmed: number; action: string | null };
export type ReconcileUndoResult = { id: string; autoConfirmed: number };

/** 고친 출금이 언제 정해졌는지(직접 정함 → 그때 · 같은 받는 분 규칙 → 규칙을 만든 때 · 저절로 대조한 출금은 null) — 최근 고친 것부터 줄 세울 때 */
export function fixedAtOf(row: Pick<ReconcileWithdrawalRow, "decidedAt" | "how" | "rule">): string | null {
  if (row.how === "decision") return row.decidedAt;
  return row.how === "rule" ? row.rule?.at ?? null : null;
}

export type PurchaseReconcileView = {
  /** "YYYY-MM" 또는 "all"(출금 대조 시작 달 ~ 이번 달) */
  month: string;
  /** 목록을 고른 방법(위 '화면 응답' 설명) */
  list: ReconcileListKind;
  supplier: string | null;
  /** 출금 목록을 자르기 전 수(withdrawals는 최근 것부터 RECONCILE_LIST_LIMIT 줄까지) */
  withdrawalsTotal: number;
  env: "test" | "live";
  /** migration 045 표가 있음(없으면 운영 배포 전) */
  ready: boolean;
  sync: ReconcileSyncState;
  /** 30분 넘게 가져오지 않음 → 화면이 가져오기를 한 번 부름 */
  stale: boolean;
  barobill: { ready: boolean; problem: string | null };
  /** 이 환경에 가져온 출금이 있음(없으면 '통장에서 못 찾은 지급'을 보여 주지 않음) */
  hasBankData: boolean;
  /** 통장 출금이 있는 첫날(없으면 null) — 이 날 전 지급은 지급 기록으로 셈(2026-12-15) */
  bankFrom: string | null;
  /**
   * 바로빌 계좌 중 앞 기간 통장 내역이 빈 계좌(2026-12-16 관리자 "8월 데이터를 안 가져온다" — 하나은행은 바로빌이 9월 2일부터만 줌).
   * 다른 계좌(기업은행) 엑셀을 올려 bankFrom이 1월이 돼도 이 계좌 앞 출금은 빠져 있을 수 있어 계좌마다 알려 줌(`bankHistoryGaps`)
   */
  bankGaps: ReconcileBankGap[];
  /**
   * 입금을 함께 넣기 전(2026-12-16 전)에 올린 통장 파일 기록 수(지우지 않은 것) — 그 파일은 출금만 넣어서 그 기간 '총 입금'이 비어 있음.
   * 같은 파일을 다시 올리면 입금이 채워져요(출금은 이미 있어 건너뜀). 달마다 대조 판 아래 안내 글을 고르는 데 씀
   */
  bankImportsWithoutDeposits: number;
  /** 받은 세금계산서(홈택스 매입)를 한 장이라도 가져옴 — 없으면 바로빌이 아직 모으기 전일 수 있어 화면이 안내 */
  hasInvoiceData: boolean;
  totals: {
    withdrawals: number;
    withdrawalAmount: number;
    linked: number;
    noRecord: number;
    unknown: number;
    /** 공급사 지급 아님(매출처 환불은 빼고) */
    ignored: number;
    /** 매출처(위탁셀러) 환불 */
    refunds: number;
    /** 고친 출금(직접 정함 + 같은 받는 분 규칙) */
    decided: number;
    received: number;
    partial: number;
    waiting: number;
    missing: number;
    missingAmount: number;
  };
  withdrawals: ReconcileWithdrawalRow[];
  payoutsWithoutBank: ReconcilePayoutRow[];
  /** 통장 내역 전 지급(지급 기록으로 셈) — 목록과 같이 supplier= 또는 list=all일 때만 */
  payoutsBeforeBank: ReconcilePayoutRow[];
  supplierInvoices: ReconcileSupplierInvoiceRow[];
  otherInvoices: { count: number; amount: number };
  /** 모든 달: 기한이 지났는데 세금계산서가 없는 것 */
  open: { missing: number; missingAmount: number; months: string[] };
  suppliers: string[];
  /** 달마다(정산 시작 달 ~ 이번 달, 최근 달 먼저): 공급사에 보낸 돈 ↔ 받은 세금계산서('출금 대조' 메뉴) */
  months: ReconcileMonthRow[];
  /** 고른 기간(한 달 또는 모든 달) 공급사마다(미발행 → 금액 다름 → 기다리는 중 → 받음 순) */
  bySupplier: ReconcileSupplierRow[];
};
