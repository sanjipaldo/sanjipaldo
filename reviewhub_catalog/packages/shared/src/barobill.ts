// 바로빌(전자세금계산서 대행) 연동 공용 규칙(2026-12-10 관리자 요청 "바로빌을 이용해서, 우리가 세금계산서 발행을 하면 자동으로
// 바로빌을 연동해서 나갈 수 있게"). 서버(services/barobill*.ts)와 화면(pages/admin/tax-invoice-barobill.tsx)이 같이 씁니다.
// 바로빌 API 문서: https://dev.barobill.co.kr/docs (SOAP · 시험 서버 testws.baroservice.com / 운영 서버 ws.baroservice.com).
//  · 연동인증키(CERTKEY)는 서버 환경 변수(BAROBILL_CERT_KEY)에만 둡니다 — 화면·DB·기록에 넣지 않음.
//  · 시험(test)·운영(live)은 서버 환경 변수 BAROBILL_ENV로 정합니다(화면에서 바꾸지 않음 — 운영 발행을 실수로 켜지 않게).

import type { TaxInvoiceKind, TaxInvoiceSide, TaxRefundHold } from "./tax-invoice-records";

export const BAROBILL_ENVS = ["test", "live"] as const;
export type BarobillEnv = (typeof BAROBILL_ENVS)[number];
export const BAROBILL_ENV_LABELS: Record<BarobillEnv, string> = { test: "시험(테스트 서버)", live: "운영(실제 발행)" };
export const BAROBILL_ENV_HINTS: Record<BarobillEnv, string> = {
  test: "바로빌 시험 서버예요. 발행해도 국세청으로 가지 않고 실제 돈도 들지 않아요(바로빌이 시험용 잔액 10,000원을 넣어 둬요). 받는 사람 메일은 아래 '시험 발행 받는 메일'로 바꿔 보내요.",
  live: "바로빌 운영 서버예요. 발행하면 실제 세금계산서가 나가고, 국세청에는 바로빌 '국세청 전송설정'대로 전송돼요."
};

export function isBarobillEnv(value: unknown): value is BarobillEnv {
  return BAROBILL_ENVS.includes(value as BarobillEnv);
}

/** 바로빌 화면 바로 열기(GetBaroBillURL의 TOGO 코드 — 열린 주소는 60초 안에 써야 하고, 바로빌 아이디로 로그인된 채 열려요) */
export const BAROBILL_PAGES = ["CERT", "CHRG", "NTSOPT", "TI_SALESBOX", "POINT"] as const;
export type BarobillPage = (typeof BAROBILL_PAGES)[number];
export const BAROBILL_PAGE_LABELS: Record<BarobillPage, string> = {
  CERT: "공동인증서 등록",
  CHRG: "충전하기",
  NTSOPT: "국세청 전송설정",
  TI_SALESBOX: "바로빌 매출 목록",
  POINT: "사용 내역"
};

export function isBarobillPage(value: unknown): value is BarobillPage {
  return BAROBILL_PAGES.includes(value as BarobillPage);
}

// ─── 설정(관리자 화면에서 저장 — 비밀 값 없음) ─────────────────────────────────────────────
export type BarobillSettings = {
  /** 두고홀딩스 바로빌 회원 아이디(세금계산서 공급자 ContactID · 바로빌 화면 열기) — 대소문자 구분, 20자까지 */
  userId: string;
  /** 세금계산서 공급자 담당자명(바로빌 필수 칸 — 비우면 공급자 정보의 대표자 성명) */
  contactName: string;
  /** 담당자 전화(선택) */
  contactPhone: string;
  /** 시험(test) 발행 때 받는 사람 메일 대신 받을 메일(시험 서버도 거래처에 실제로 메일을 보내서 — 비우면 공급자 정보 이메일) */
  testEmail: string;
};

export const DEFAULT_BAROBILL_SETTINGS: BarobillSettings = { userId: "", contactName: "", contactPhone: "", testEmail: "" };

export const BAROBILL_USER_ID_PATTERN = /^[A-Za-z0-9._@-]{1,20}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 제어 문자(줄바꿈 등)는 공백으로 — 바로빌 요청·화면에 그대로 가지 않게 */
function text(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  let out = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? " " : char;
  }
  return out.trim().slice(0, max);
}

/** 저장할 수 있게 다듬기(잘못된 칸은 problems로) */
export function cleanBarobillSettings(input: unknown): { settings: BarobillSettings; problems: string[] } {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const settings: BarobillSettings = {
    userId: text(source.userId, 40).replace(/\s+/g, ""),
    contactName: text(source.contactName, 100),
    contactPhone: text(source.contactPhone, 20).replace(/[^0-9-]/g, ""),
    testEmail: text(source.testEmail, 100)
  };
  const problems: string[] = [];
  if (settings.userId && !BAROBILL_USER_ID_PATTERN.test(settings.userId)) problems.push("바로빌 아이디는 영문·숫자·._@- 20자까지예요.");
  if (settings.testEmail && !EMAIL_PATTERN.test(settings.testEmail)) problems.push("시험 발행 받는 메일 주소를 확인해 주세요.");
  return { settings, problems };
}

/** 저장된 값 읽기(모르는 값은 버림) */
export function readBarobillSettingsValue(value: unknown): BarobillSettings {
  const { settings } = cleanBarobillSettings(value);
  return {
    ...settings,
    userId: BAROBILL_USER_ID_PATTERN.test(settings.userId) ? settings.userId : "",
    testEmail: EMAIL_PATTERN.test(settings.testEmail) ? settings.testEmail : ""
  };
}

// ─── 관리번호(MgtKey/MgtNum): 연동사가 정하는 24자 이내 고유 번호(회원사 안에서 겹치면 안 됨) ───────────
/** 세금계산서 기록 id(UUID)로 만든 관리번호 — "DG" + 영문·숫자 22자(취소·거부된 번호는 다시 못 쓰므로 새 기록은 새 번호) */
export function barobillMgtKey(recordId: string, prefix = "DG") {
  const body = recordId.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  return `${prefix}${body}`.slice(0, 24);
}

// ─── 바로빌 계정(아이디): 회원사(사업자) 아래 계정 — 시험 서버와 운영 서버는 회원 정보(DB)가 따로라 아이디가 다를 수 있음 ───────
// (2026-12-10 운영 확인: 운영 아이디 doogobiz로 시험 서버 화면을 열면 -24005 "사업자번호와 아이디가 맞지 않습니다")
export type BarobillAccount = { id: string; name: string };
export type BarobillAccountPick = {
  /** 바로빌에 실제로 보낼 아이디(맞는 계정이 없으면 null) */
  userId: string | null;
  /**
   * exact = 저장한 아이디 그대로 · case = 대소문자만 달라 바로빌 쪽 글자로 · test = 시험 서버에 저장한 아이디가 없어 시험 서버 계정을 대신 씀 ·
   * none = 맞는 계정 없음 · unknown = 계정 목록을 못 읽어 저장한 아이디 그대로
   */
  how: "exact" | "case" | "test" | "none" | "unknown";
};

/** 저장한 바로빌 아이디(운영 기준)와 이 환경의 계정 목록으로 실제로 쓸 아이디를 고름 */
export function pickBarobillUserId(env: BarobillEnv, savedId: string, accounts: BarobillAccount[] | null): BarobillAccountPick {
  const saved = savedId.trim();
  if (!accounts) return { userId: saved || null, how: "unknown" };
  if (saved) {
    const exact = accounts.find((account) => account.id === saved);
    if (exact) return { userId: exact.id, how: "exact" };
    const loose = accounts.find((account) => account.id.toLowerCase() === saved.toLowerCase());
    if (loose) return { userId: loose.id, how: "case" };
  }
  if (env === "test" && accounts.length > 0) return { userId: accounts[0]!.id, how: "test" };
  return { userId: null, how: "none" };
}

// ─── 오류 코드(바로빌은 실패를 음수 5자리로 돌려줌) ──────────────────────────────────────────
const ERROR_TEXT: Record<number, string> = {
  [-10000]: "바로빌 서버에서 알 수 없는 오류가 났어요. 잠시 뒤 다시 해 보고, 계속되면 바로빌(1544-9256)에 문의해 주세요.",
  [-10001]: "이 연동인증키에 두고홀딩스(공급자 사업자번호)가 연결되어 있지 않아요. 바로빌 개발자센터 › 파트너 콘솔에서 회원사로 추가해 주세요.",
  [-10002]: "연동인증키를 찾을 수 없어요. 시험용·운영용 키가 바뀌지 않았는지(BAROBILL_ENV와 맞는 키인지) 확인해 주세요.",
  [-10003]: "바로빌 연동 서비스가 점검 중이에요. 잠시 뒤 다시 해 주세요.",
  [-10007]: "바로빌에서 이 기능을 쓸 수 없어요.",
  [-10008]: "날짜 형식이 잘못되었어요.",
  [-11001]: "공급자 바로빌 아이디가 맞지 않아요. '바로빌 연결' 칸의 바로빌 아이디(대소문자 구분)를 확인해 주세요.",
  [-11002]: "공급자 정보가 없어요.",
  [-11003]: "공급받는자 정보가 없어요.",
  [-11005]: "발행 방향이 잘못되었어요.",
  [-11006]: "공급가액이 잘못되었어요.",
  [-11007]: "영수/청구 구분이 잘못되었어요.",
  [-11009]: "문서 형태(세금계산서/계산서)가 잘못되었어요.",
  [-11010]: "과세 형태가 잘못되었어요.",
  [-11011]: "공급자 관리번호가 잘못되었어요.",
  [-11013]: "관리번호가 이미 쓰였어요(같은 번호로 등록된 세금계산서가 바로빌에 있어요).",
  [-11015]: "합계 금액이 잘못되었어요.",
  [-11016]: "세액이 잘못되었어요.",
  [-11019]: "계산서 형태와 과세 형태가 맞지 않아요.",
  [-11020]: "작성일자가 아직 오지 않은 날이라 발행할 수 없어요. 그 달이 끝난 뒤 발행해 주세요.",
  [-11022]: "작성일자 모양(YYYYMMDD)이 잘못되었어요.",
  [-11024]: "관리번호가 이미 쓰였어요(같은 번호로 등록된 세금계산서가 바로빌에 있어요).",
  [-11101]: "공급자(두고) 사업자등록번호가 잘못되었어요.",
  [-11104]: "공급자(두고) 주소가 비었거나 잘못되었어요. '공급자(두고푸드) 정보'의 주소를 확인해 주세요.",
  [-11107]: "공급자 담당자명이 비었거나 잘못되었어요. '바로빌 연결' 칸의 담당자명을 확인해 주세요.",
  [-11108]: "공급자(두고) 이메일이 비었거나 잘못되었어요. '공급자(두고푸드) 정보'의 이메일을 확인해 주세요.",
  [-11110]: "공급자와 공급받는자의 사업자등록번호가 같아요.",
  [-11201]: "공급받는자 사업자등록번호가 잘못되었어요. 매출처(셀러) 정보를 확인해 주세요.",
  [-11204]: "공급받는자 주소가 비었거나 잘못되었어요. 매출처(셀러) 정보에 사업장 주소를 넣어 주세요.",
  [-11207]: "공급받는자 담당자명(대표자)이 비었거나 잘못되었어요. 매출처(셀러) 정보를 확인해 주세요.",
  [-11208]: "공급받는자 이메일 모양이 잘못되었어요. 매출처(셀러) 정보를 확인해 주세요.",
  [-11814]: "품목의 공급일자가 작성일자와 다른 달이에요.",
  [-24001]: "공급자 사업자번호와 바로빌 아이디가 맞지 않아요. '바로빌 연결' 칸의 '바로빌 아이디' 줄을 확인해 주세요.",
  [-24005]: "사업자번호와 바로빌 아이디가 맞지 않아요. 시험 서버와 운영 서버는 회원 정보가 따로라 아이디가 다를 수 있어요 — '바로빌 연결' 칸의 '바로빌 아이디' 줄을 확인해 주세요.",
  [-26000]: "이미 발행했거나 임시저장 상태가 아니라 발행할 수 없어요.",
  [-26001]: "이 환경(시험/운영)의 바로빌에 공동인증서가 등록되어 있지 않아요. '공동인증서 등록'에서 등록해 주세요.",
  [-26002]: "바로빌에 등록된 공동인증서가 만료됐어요. 새 인증서를 등록해 주세요.",
  [-26003]: "바로빌에 등록된 공동인증서가 갱신·재발급·비밀번호 변경으로 폐기됐어요. 다시 등록해 주세요.",
  [-26004]: "바로빌 과금에 실패했어요.",
  [-26006]: "바로빌 충전 잔액이 부족해요. '충전하기'에서 충전해 주세요.",
  [-26009]: "바로빌에서 처리하지 못했어요.",
  [-26011]: "바로빌 연동사 충전 잔액이 부족해요. '충전하기'에서 충전해 주세요.",
  [-26012]: "발급 기한이 지나 가산세가 예상돼요. 그래도 발급하려면 '가산세가 있어도 발급'을 골라 주세요.",
  [-26013]: "과세기간이 끝났거나 발행 대상이 아니에요.",
  [-26014]: "바로빌 과금 코드를 찾지 못했어요. 바로빌(1544-9256)에 문의해 주세요.",
  [-25102]: "관리번호가 잘못되었어요.",
  [-31002]: "국세청으로 전송할 수 없는 상태예요.",
  [-31100]: "이 환경(시험/운영)의 바로빌에 공동인증서가 등록되어 있지 않아요. '공동인증서 등록'에서 등록해 주세요.",
  [-32001]: "사업자번호가 올바르지 않아요."
};

export function barobillErrorText(code: number, fallback?: string | null) {
  return ERROR_TEXT[code] ?? (fallback && fallback.trim() ? `${fallback.trim()} (바로빌 오류 ${code})` : `바로빌 오류 ${code}`);
}

export function knownBarobillError(code: number) {
  return Object.prototype.hasOwnProperty.call(ERROR_TEXT, code);
}

// ─── 세금계산서 상태(바로빌 BarobillState · 국세청 전송 NTSSendState · 전송 결과) ─────────────────
export const BAROBILL_STATE_LABELS: Record<number, string> = {
  1000: "임시저장",
  2010: "발급예정 승인대기",
  2011: "발급예정 승인완료",
  2020: "역발행요청 발급대기",
  3011: "발급예정 발급완료",
  3014: "발급완료",
  3021: "역발행요청 발급완료",
  4012: "발급예정 거부",
  4022: "역발행요청 거부",
  5013: "발급예정 취소",
  5023: "역발행요청 취소",
  5031: "발급취소"
};

export const NTS_SEND_STATE_LABELS: Record<number, string> = { 1: "국세청 전송 전", 2: "국세청 전송 대기", 3: "국세청 전송 중", 4: "국세청 전송 완료", 5: "국세청 전송 실패" };

export const NTS_RESULT_TEXT: Record<string, string> = {
  SUC001: "성공",
  SYN002: "공급자 전자서명 오류",
  SYN003: "승인번호 형식 오류",
  SYN004: "전자세금계산서 구조 오류",
  ERR001: "공급자 사업자번호 오류(국세청 미등록 사업자)",
  ERR002: "공급받는자 사업자번호 오류(국세청 미등록 사업자)",
  ERR003: "수탁자 사업자번호 오류",
  ERR004: "전송일시 오류",
  ERR005: "발급일시 오류",
  ERR006: "작성일자 오류(과세기간 밖이거나 발급일 뒤)",
  ERR007: "공급가액·세액 부호 오류",
  ERR008: "코드 유형 오류",
  ERR009: "폐업 사업자 발급 오류",
  ERR010: "국세청 등록번호 오류",
  ERR011: "당초 승인번호 오류",
  ERR999: "기타 오류"
};

export function barobillStateText(state: number | null | undefined) {
  if (state === null || state === undefined) return "-";
  return BAROBILL_STATE_LABELS[state] ?? `상태 ${state}`;
}

export function ntsSendStateText(state: number | null | undefined, result?: string | null) {
  if (state === null || state === undefined) return "-";
  const base = NTS_SEND_STATE_LABELS[state] ?? `국세청 상태 ${state}`;
  return state === 5 && result ? `${base} · ${NTS_RESULT_TEXT[result] ?? result}` : base;
}

// ─── 2단계: 바로빌 발행(매출처 세금계산서·계산서) — 서버 services/barobill-issue.ts · 화면 tax-invoice-barobill-issue.tsx ─────────
// 바로빌 TaxInvoice 칸 값(문서 세금계산서-API 객체 정보): 세금계산서 형태 1 세금계산서 · 2 계산서 / 과세형태 1 과세 · 3 면세 / 영수 1 · 청구 2
export function barobillInvoiceType(kind: TaxInvoiceKind) {
  return kind === "exempt" ? 2 : 1;
}
export function barobillTaxType(kind: TaxInvoiceKind) {
  return kind === "exempt" ? 3 : 1;
}
export function barobillPurposeType(receiptType: string | null | undefined) {
  return receiptType === "02" ? 2 : 1;
}

/**
 * 운영 발행 관리번호: 첫 발행 = "DG" + 기록 id 22자(barobillMgtKey) · 취소한 뒤 다시 발행 = "DR" + 두 자리 차례 + 기록 id 20자
 * (취소·거부된 관리번호는 다시 쓸 수 없어서). 시험 서버는 기록을 만들지 않아 "DT" + 무작위 22자(서버).
 */
export function barobillRecordMgtKey(recordId: string, attempt = 1) {
  if (attempt <= 1) return barobillMgtKey(recordId);
  const body = recordId.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  return `DR${String(Math.min(Math.max(Math.floor(attempt), 2), 99)).padStart(2, "0")}${body}`.slice(0, 24);
}

/** 바로빌 발행 한 장의 결과: 발행됨 · 실패(바로빌이 거절) · 모름(응답을 못 받음 — 상태 확인으로 알아냄) · 취소 */
export type BarobillDocResult = "issued" | "failed" | "unknown" | "cancelled";
export type BarobillDocView = {
  mgtKey: string;
  attempt: number;
  env: BarobillEnv;
  side: TaxInvoiceSide;
  kind: TaxInvoiceKind;
  month: string;
  partnerKey: string;
  partnerName: string;
  businessNumber: string | null;
  /** 운영 발행만 세금계산서 기록과 이어짐(시험 서버 발행은 기록을 바꾸지 않음) */
  recordId: string | null;
  supply: number;
  tax: number;
  total: number;
  writeDate: string;
  receiptType: "01" | "02";
  /** 바로빌이 세금계산서 메일을 보낸 곳(시험 서버는 '시험 발행 받는 메일') */
  email: string | null;
  createdAt: string;
  createdBy: string | null;
  result: BarobillDocResult;
  code: number | null;
  message: string | null;
  state: number | null;
  ntsState: number | null;
  /** 국세청 승인번호(전송 완료 뒤) */
  ntsSendKey: string | null;
  ntsResult: string | null;
  ntsSendDT: string | null;
  ntsResultDT: string | null;
  issueDT: string | null;
  checkedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  /** 수정세금계산서면 당초 세금계산서·수정 사유(2026-12-11) — 기록(recordId)과는 잇지 않음(당초 기록의 승인번호를 덮지 않게) */
  modify?: BarobillModifyInfo | null;
};

// ─── 수정세금계산서(2026-12-11 관리자 요청 "국세청 발행을 했는데 수정 계산서 발급을 해야 한다면, 수정 계산서 발급으로") ───────────
// 바로빌 문서(세금계산서를 잘못 발급한 경우): 국세청 전송 뒤에는 취소가 안 되고 수정세금계산서를 발급. 일반 발행과 같은 RegistAndIssueTaxInvoice에
// 수정사유(ModifyCode) + 비고1(Remark1) = 당초 국세청 승인번호. 당초 세금계산서가 바로빌로 낸 것이어야 함(-11323). 내국신용장 사후개설(5)은 쓰지 않음.
export const BAROBILL_MODIFY_CODES = ["1", "2", "3", "4", "6"] as const;
export type BarobillModifyCode = (typeof BAROBILL_MODIFY_CODES)[number];
/** 수정세금계산서 한 장의 몫: 당초분 취소(−) · 올바른 세금계산서(+, 착오·정정) · 늘거나 준 금액(공급가액 변동·환입) */
export type BarobillModifyPart = "cancel" | "correct" | "delta";
export type BarobillModifyInfo = {
  code: BarobillModifyCode;
  part: BarobillModifyPart;
  /** 당초 세금계산서(바로빌 관리번호 · 국세청 승인번호 · 기록) */
  originalMgtKey: string;
  originalNtsSendKey: string;
  recordId: string | null;
  /** 한 번에 낸 묶음(착오·정정은 2장) */
  batchId: string;
};
export type BarobillModifyReason = {
  label: string;
  /** 언제 고르는지 */
  hint: string;
  /** 무엇을 몇 장 내는지 */
  how: string;
  /** 작성일자: 당초와 같게(original) · 그 일이 생긴 날(event) */
  date: "original" | "event";
  /** 금액 칸: 없음(당초 그대로) · 늘거나 준 금액(+/−) · 돌려받은 금액(−로 나감) */
  amount: "none" | "signed" | "minus";
};
export const BAROBILL_MODIFY_REASONS: Record<BarobillModifyCode, BarobillModifyReason> = {
  "1": { label: "기재사항 착오·정정", hint: "상호·주소·대표자·품목·금액을 잘못 적었을 때(매출처 정보를 고친 뒤)", how: "당초분 취소(−) 1장 + 지금 정보로 올바른 세금계산서 1장 = 2장 · 작성일자는 당초와 같아요", date: "original", amount: "none" },
  "2": { label: "공급가액 변동", hint: "발행한 뒤 금액이 늘거나 줄었을 때(취소·에누리·추가 주문)", how: "늘거나 준 금액만큼 1장(+ 또는 −) · 작성일자는 금액이 바뀐 날이에요", date: "event", amount: "signed" },
  "3": { label: "재화의 환입(반품)", hint: "공급한 상품이 반품됐을 때", how: "반품된 금액만큼 (−) 1장 · 작성일자는 반품된 날이에요", date: "event", amount: "minus" },
  "4": { label: "계약의 해제", hint: "거래가 취소돼 공급하지 않았을 때", how: "당초분 전액 (−) 1장 · 작성일자는 계약을 해제한 날이에요", date: "event", amount: "none" },
  "6": { label: "착오에 의한 이중발급", hint: "같은 세금계산서를 두 번 냈거나, 면세를 과세로(과세를 면세로) 잘못 냈을 때", how: "당초분 전액 (−) 1장 · 작성일자는 당초와 같아요", date: "original", amount: "none" }
};
export function isBarobillModifyCode(value: unknown): value is BarobillModifyCode {
  return typeof value === "string" && (BAROBILL_MODIFY_CODES as readonly string[]).includes(value);
}
export const BAROBILL_MODIFY_PART_LABELS: Record<BarobillModifyPart, string> = { cancel: "당초분 취소(−)", correct: "올바른 세금계산서(+)", delta: "늘거나 준 금액" };

/** 발주오라가 처리한 취소·반품 하나(처리한 날 YYYY-MM-DD · 금액 = 상품 + 배송비 환불 − 회수비 · 종류 cancel/return/exchange) */
export type BarobillCsEvent = { date: string; amount: number; type: string };

/**
 * 수정세금계산서 작성일자 기본값과 안내(2026-12-11 관리자 결정 — 달을 넘긴 취소·반품은 지금처럼 주문한 달 세금계산서에서 빼고,
 * 그 달을 이미 냈으면 수정세금계산서로 고침). 환입·공급가액 변동·계약의 해제의 작성일자는 그 일이 생긴 날이라, 당초(또는 마지막 수정세금계산서)
 * 작성일자 뒤에 발주오라가 처리한 취소·반품이 있으면 작성일자 기본값 = 그중 마지막 처리일(오늘 기본값이면 늦게 낼 때 다른 부가세 신고 기간에
 * 들어갈 수 있음). 처리한 달이 둘 이상이면 달마다 나눠 내라고 알리고, 모두 반품인데 '공급가액 변동'을 골랐으면 '재화의 환입'을 알려 줍니다.
 * handledUntil·minDate·today는 YYYY-MM-DD. 처리한 취소·반품이 없으면 예전처럼 오늘.
 */
export function barobillModifyEventHints(input: { events: BarobillCsEvent[]; handledUntil: string; minDate: string; today: string; code: BarobillModifyCode }) {
  const after = input.events
    .filter((event) => /^\d{4}-\d{2}-\d{2}$/.test(event.date) && event.date > input.handledUntil && event.date <= input.today && Math.round(event.amount) !== 0)
    .sort((first, second) => first.date.localeCompare(second.date));
  if (after.length === 0) return { writeDate: input.today, warnings: [] as string[], events: after };
  const last = after[after.length - 1]!.date;
  const writeDate = last < input.minDate ? input.minDate : last;
  const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
  const dayText = (date: string) => `${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))}`;
  const typeText = (type: string) => (type === "cancel" ? "취소" : type === "exchange" ? "교환" : "반품");
  const warnings: string[] = [];
  if (BAROBILL_MODIFY_REASONS[input.code].date === "event") {
    const shown = after.slice(-3).map((event) => `${dayText(event.date)} ${typeText(event.type)} ${won(event.amount)}`).join(" · ");
    warnings.push(`발주오라가 취소·반품을 처리한 날: ${shown}${after.length > 3 ? ` 외 ${after.length - 3}건` : ""} — 작성일자 기본값을 처리한 날(${Number(writeDate.slice(5, 7))}월 ${Number(writeDate.slice(8, 10))}일)로 맞췄어요.`);
  }
  const months = new Map<string, number>();
  for (const event of after) months.set(event.date.slice(0, 7), (months.get(event.date.slice(0, 7)) ?? 0) + event.amount);
  if (months.size > 1) {
    const names = [...months.keys()].map((month) => `${Number(month.slice(5, 7))}월`);
    warnings.push(`취소·반품을 처리한 달이 ${names.join("·")}로 나뉘어 있어요 — 작성일자가 다른 달이면 부가세 신고 기간이 달라질 수 있으니 달마다 금액을 나눠 따로 내 주세요(${[...months].map(([month, sum]) => `${Number(month.slice(5, 7))}월 ${won(sum)}`).join(" · ")}).`);
  }
  if (input.code === "2" && after.every((event) => event.type === "return")) warnings.push("모두 반품이에요 — 수정 사유는 '재화의 환입(반품)'이 더 맞아요.");
  return { writeDate, warnings, events: after };
}

/** 수정세금계산서 관리번호 = "DM" + 두 자리 차례 + 당초 관리번호 끝 20자(24자 · 당초 하나에 99장까지) */
export function barobillModifyMgtKey(originalMgtKey: string, seq: number) {
  const body = originalMgtKey.replace(/[^0-9A-Za-z]/g, "").toUpperCase().slice(-20);
  return `DM${String(Math.min(Math.max(Math.floor(seq), 1), 99)).padStart(2, "0")}${body}`.slice(0, 24);
}

/** 당초 세금계산서 + 살아 있는 수정세금계산서(발행·결과 모름 — 실패·취소 뺌)를 더한 지금 금액 */
export function barobillNetAmounts(original: Pick<BarobillDocView, "supply" | "tax" | "total">, modifications: Array<Pick<BarobillDocView, "supply" | "tax" | "total" | "result" | "state">>) {
  const alive = modifications.filter((doc) => doc.result === "issued" || doc.result === "unknown").filter((doc) => doc.state !== 5031);
  return alive.reduce((sum, doc) => ({ supply: sum.supply + doc.supply, tax: sum.tax + doc.tax, total: sum.total + doc.total }), { supply: original.supply, tax: original.tax, total: original.total });
}

export type BarobillModifyLine = {
  part: BarobillModifyPart;
  writeDate: string;
  supply: number;
  tax: number;
  total: number;
  itemCount: number;
  itemSummary: string | null;
  /** 공급받는자(착오·정정의 올바른 세금계산서는 지금 매출처 정보) */
  buyerName: string;
  businessNumber: string | null;
};

export type BarobillModifyPreviewView = {
  env: BarobillEnv;
  side: TaxInvoiceSide;
  month: string;
  code: BarobillModifyCode;
  original: {
    mgtKey: string;
    kind: TaxInvoiceKind;
    partnerName: string;
    businessNumber: string | null;
    writeDate: string;
    receiptType: "01" | "02";
    supply: number;
    tax: number;
    total: number;
    ntsSendKey: string | null;
  };
  /** 당초 + 이미 낸 수정세금계산서 */
  net: { supply: number; tax: number; total: number };
  /** 지금 판매로 다시 계산한 그 기간 세금계산서(판매가 없어졌으면 null) */
  current: { supply: number; tax: number; total: number } | null;
  /** 이번에 낼 수정세금계산서(착오·정정은 2장) */
  lines: BarobillModifyLine[];
  sendTo: string | null;
  /** 이 까닭으로 낼 수 없음 */
  blocked: string | null;
  warnings: string[];
  /** 칸 기본값: 금액(지금 계산 − 지금 금액) · 작성일자(당초 뒤에 발주오라가 처리한 취소·반품이 있으면 그 마지막 처리일, 없으면 오늘) */
  defaults: { amount: number; writeDate: string };
  /** 작성일자로 고를 수 있는 날(당초 작성일자 ~ 오늘, YYYY-MM-DD) */
  minDate: string;
  maxDate: string;
};

export type BarobillModifyIssueView = {
  env: BarobillEnv;
  batchId: string;
  outcomes: BarobillIssueOutcome[];
  docs: BarobillDocsView;
};

export type BarobillDocStage = {
  key: "waiting" | "sending" | "done" | "nts_failed" | "cancelled" | "failed" | "unknown";
  label: string;
  tone: "ok" | "warn" | "fail" | "idle";
  /** 국세청 전송 전이라 발행 취소할 수 있음 */
  cancellable: boolean;
  /** 더 바뀌지 않음(상태 확인을 안 해도 됨) */
  final: boolean;
};

/** 화면 한 줄 상태(바로빌 문서 상태조회 안내 그대로: 발급완료 3014 + 국세청 1 전송 전 = 취소 가능 · 2·3 전송 중 · 4 완료 · 5 실패 · 5031 취소) */
export function barobillDocStage(doc: Pick<BarobillDocView, "result" | "state" | "ntsState" | "ntsResult">): BarobillDocStage {
  if (doc.result === "failed") return { key: "failed", label: "발행 실패", tone: "fail", cancellable: false, final: true };
  if (doc.result === "cancelled" || doc.state === 5031) return { key: "cancelled", label: "발행 취소", tone: "idle", cancellable: false, final: true };
  if (doc.state === null || doc.state === undefined) return { key: "unknown", label: "확인 필요", tone: "warn", cancellable: false, final: false };
  if (doc.ntsState === 4) return { key: "done", label: "국세청 전송 완료", tone: "ok", cancellable: false, final: true };
  if (doc.ntsState === 5) return { key: "nts_failed", label: `국세청 전송 실패${doc.ntsResult ? ` · ${NTS_RESULT_TEXT[doc.ntsResult] ?? doc.ntsResult}` : ""}`, tone: "fail", cancellable: false, final: true };
  if (doc.ntsState === 2 || doc.ntsState === 3) return { key: "sending", label: "국세청 전송 중", tone: "warn", cancellable: false, final: false };
  if (doc.state !== 3014) return { key: "unknown", label: barobillStateText(doc.state), tone: "warn", cancellable: false, final: false };
  return { key: "waiting", label: "발행 완료 · 국세청 전송 전", tone: "ok", cancellable: true, final: false };
}

/**
 * 발행 한 장의 결과(화면 진행 칸): issued 발행됨 · failed 바로빌이 거절 · skipped 보내지 않음(이미 발행·주소 없음 등) ·
 * unknown 응답을 못 받음('상태 새로 확인'으로 알아냄). late = 기한이 지나 가산세 예상(-26012, '가산세가 있어도 발급'으로 다시)
 */
export type BarobillIssueResult = "issued" | "failed" | "skipped" | "unknown";
export type BarobillIssueOutcome = {
  kind: TaxInvoiceKind;
  partnerKey: string;
  partnerName: string;
  result: BarobillIssueResult;
  ok: boolean;
  mgtKey: string | null;
  code: number | null;
  message: string;
  late: boolean;
  /** 매출처 기간 발행이면 그 기간 */
  range?: { from: string; to: string } | null;
};

/** 발행 전 확인 창(미리보기) 한 줄 — 바로빌에 묻지 않고 지금 계산·기록·지난 발행으로 */
export type BarobillPreviewItem = {
  kind: TaxInvoiceKind;
  partnerKey: string;
  partnerName: string;
  businessNumber: string | null;
  supply: number;
  tax: number;
  total: number;
  writeDate: string;
  receiptType: "01" | "02";
  itemCount: number;
  itemSummary: string | null;
  /** 세금계산서 메일이 갈 곳(시험 서버는 '시험 발행 받는 메일' — 거래처 메일로 보내지 않음) */
  sendTo: string | null;
  /** 거래처(셀러) 메일 */
  buyerEmail: string | null;
  /** 이 까닭으로 보내지 않음(이미 발행·주소 없음·작성일자 전 등) */
  blocked: string | null;
  warnings: string[];
  /** 같은 거래처·종류의 가장 최근 바로빌 발행(이 환경) */
  lastDoc: BarobillDocView | null;
  /** 매출처: 이 세금계산서가 덮는 판매 기간(작성일자 = 끝날) */
  range?: { from: string; to: string } | null;
  /** 정산서 판매 수수료처럼 따로 적어 둔 설명 */
  note?: string | null;
  /** 해외 상품 줄 수(계산서로 넣은 것) */
  overseas?: number;
  /** 매출처: 이 세금계산서에서 뺀 발주오라 처리 전 취소·반품(2026-12-24) */
  refundHold?: TaxRefundHold | null;
};

export type BarobillPreviewView = {
  env: BarobillEnv;
  side: TaxInvoiceSide;
  month: string;
  writeDate: string | null;
  /** 공급자(두고) 정보에 모자란 것 — 있으면 발행 못 함 */
  supplierProblems: string[];
  /** 운영 서버인데 세금계산서 기록 표가 없을 때(운영 배포 전) */
  notReady: string | null;
  items: BarobillPreviewItem[];
  /** 고른 것 중 이번 계산에 없는 것(까닭과 함께) */
  notFound: number;
  missing?: Array<{ kind: TaxInvoiceKind; partnerKey: string; partnerName: string; reason: string }>;
  /** 보낼 수 있는 장 수 */
  issuable: number;
  testEmail: string | null;
  /** 매출처: 이번 달(진행 중) · 이번에 낼 수 있는 마지막 날 */
  inProgress?: boolean;
  limitDate?: string | null;
};

/** 바로빌 발행 내역(이 환경·이 달) */
export type BarobillDocsView = {
  env: BarobillEnv;
  side: TaxInvoiceSide;
  month: string;
  docs: BarobillDocView[];
  checkedAt: string | null;
  /** 아직 끝나지 않은 발행이 있고 확인한 지 10분이 지남 — 화면이 저절로 '상태 새로 확인' */
  needsCheck: boolean;
};

export type BarobillIssueView = {
  env: BarobillEnv;
  batchId: string;
  outcomes: BarobillIssueOutcome[];
  /** 시간이 모자라 이번에 보내지 못한 것(화면이 이어서 부름) */
  remaining: Array<{ kind: TaxInvoiceKind; partnerKey: string }>;
  docs: BarobillDocsView;
};

// ─── 연결 상태(화면 '바로빌 연결' 칸) ─────────────────────────────────────────────────────────
export type BarobillCheck = { ok: boolean; code: number | null; message: string };
export type BarobillNtsOption = {
  /** 1 = 발급 다음 영업일 오후 2시 자동 전송 · 2 = 발급 즉시 전송 */
  taxation: number;
  taxationLateAllowed: boolean;
  exemption: number;
  exemptionLateAllowed: boolean;
};

export type BarobillStatusView = {
  env: BarobillEnv;
  /** 서버에 연동인증키(BAROBILL_CERT_KEY)가 있는지 — 값은 보내지 않음 */
  keyReady: boolean;
  /** 공급자(두고홀딩스) 사업자번호(공급자 정보 · 숫자만) */
  corpNum: string;
  settings: BarobillSettings;
  /** 연결 확인에 앞서 채워야 할 것(연동인증키·사업자번호·바로빌 아이디 등) */
  problems: string[];
  checkedAt: string | null;
  /** 연동인증키 + 회원사 연결(충전 잔액 조회로 확인) */
  connection: BarobillCheck | null;
  balance: number | null;
  certificate: (BarobillCheck & { expireDate: string | null }) | null;
  ntsOption: BarobillNtsOption | null;
  /** 이 환경(시험/운영) 바로빌에서 두고 사업자 아래 계정(아이디·이름) — 못 읽었으면 null */
  accounts: BarobillAccount[] | null;
  /** 바로빌 아이디 확인 — 실제로 쓸 아이디(userId)와 찾은 방법(how) */
  account: (BarobillCheck & BarobillAccountPick) | null;
  /** 모두 준비되어 발행할 수 있는지 */
  ready: boolean;
};

/**
 * 운영 서버 국세청 전송 시점 안내(바로빌 '국세청 전송설정' 그대로) — 2026-12-11 두고 계정은 '발급 즉시 전송'이라
 * 예전 문구 '다음 영업일 오후 2시'가 틀렸음. 전송 뒤에는 발행 취소가 안 되고 수정세금계산서로 고침.
 */
export function barobillNtsSendNote(option: BarobillNtsOption | null): string {
  if (!option) return "국세청에는 바로빌 '국세청 전송설정'대로 전송돼요 — 국세청에 전송되기 전에만 발행 취소할 수 있고, 그 뒤에는 수정세금계산서로 고쳐요.";
  if (option.taxation === 2 && option.exemption === 2) return "국세청에는 발급 즉시 전송돼요 — 전송된 뒤에는 발행 취소가 안 되니, 틀리면 수정세금계산서로 고쳐요.";
  if (option.taxation === 1 && option.exemption === 1) return "국세청에는 다음 영업일 오후 2시에 전송돼요 — 그 전에는 '바로빌 발행 내역'에서 발행 취소할 수 있어요.";
  return `국세청 전송: 세금계산서(과세) ${ntsOptionText(option.taxation)} · 계산서(면세) ${ntsOptionText(option.exemption)} — 국세청에 전송되기 전에만 발행 취소할 수 있어요.`;
}

export function ntsOptionText(value: number) {
  return value === 2 ? "발급 즉시 전송" : value === 1 ? "다음 영업일 오후 2시 자동 전송" : `설정 ${value}`;
}
