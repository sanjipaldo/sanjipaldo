// 바로빌(전자세금계산서 대행) 연동 공용 규칙(2026-12-10 관리자 요청 "바로빌을 이용해서, 우리가 세금계산서 발행을 하면 자동으로
// 바로빌을 연동해서 나갈 수 있게"). 서버(services/barobill*.ts)와 화면(pages/admin/tax-invoice-barobill.tsx)이 같이 씁니다.
// 바로빌 API 문서: https://dev.barobill.co.kr/docs (SOAP · 시험 서버 testws.baroservice.com / 운영 서버 ws.baroservice.com).
//  · 연동인증키(CERTKEY)는 서버 환경 변수(BAROBILL_CERT_KEY)에만 둡니다 — 화면·DB·기록에 넣지 않음.
//  · 시험(test)·운영(live)은 서버 환경 변수 BAROBILL_ENV로 정합니다(화면에서 바꾸지 않음 — 운영 발행을 실수로 켜지 않게).

export const BAROBILL_ENVS = ["test", "live"] as const;
export type BarobillEnv = (typeof BAROBILL_ENVS)[number];
export const BAROBILL_ENV_LABELS: Record<BarobillEnv, string> = { test: "시험(테스트 서버)", live: "운영(실제 발행)" };
export const BAROBILL_ENV_HINTS: Record<BarobillEnv, string> = {
  test: "바로빌 시험 서버예요. 발행해도 국세청으로 가지 않고 실제 돈도 들지 않아요(바로빌이 시험용 잔액 10,000원을 넣어 둬요). 받는 사람 메일은 아래 '시험 발행 받는 메일'로 바꿔 보내요.",
  live: "바로빌 운영 서버예요. 발행하면 실제 세금계산서가 나가고 다음 영업일 오후 2시에 국세청으로 전송돼요."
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

export function ntsOptionText(value: number) {
  return value === 2 ? "발급 즉시 전송" : value === 1 ? "다음 영업일 오후 2시 자동 전송" : `설정 ${value}`;
}
