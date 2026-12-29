// 공급사 입점 시스템화(2026-12-17 관리자 요청 "공급사가 점점 많아져 한 사람이 운영할 수 있게"):
// ① 입점 승인 → 공급사 메일로 '입점 축하' + 아이디·비밀번호를 직접 만드는 링크(14일)
// ② 그 아이디로 처음 들어오면 입점 정보를 모두 받음: 사업자등록증(사진) · 고객센터 번호 · 사업자등록번호 · 대표자 ·
//    세금계산서 받을 이메일 · 사업장 주소 · 업태 · 종목 · 휴대폰 번호 · 회사 홈페이지(없으면 비움) · 정산 계좌(은행·계좌번호·예금주) · 통장 사본(사진)
//    서류는 JPG·PNG만, 5MB보다 작게(PDF는 받지 않음 — 사진이나 화면 캡처로)
// ③ 처음 들어오면 메뉴마다 사용법 둘러보기(다시 보기 가능)
// ④ 2026-12-29 관리자 요청 "입점하고 싶은 업체에 URL — 아이디·비밀번호 + 정산 계좌·은행·세금계산서 이메일 + 사업자등록증·통장 사본을
//    다 넣어야 입점 · MD가 '공급사 계약서 전달'을 누르면 메일 · 가입 뒤 로그인하면 적은 정보가 자동으로 채워지고 계약서에 서명해야 최종 승인":
//    가입 링크 화면에서 ②의 정보·서류를 모두 받고(`SupplierJoinView`·`SupplierJoinInput`), 첫 로그인에 '맞는지 확인'(prefilledAt → confirmedAt)
//    → 공급 계약서 서명 → 튜토리얼
// 화면(공급사 센터·관리자)과 서버가 같은 검사 규칙을 씁니다.
import type { SupplyContractTerms } from "./supply-contract";

export const SUPPLIER_JOIN_LINK_DAYS = 14;
/** 직접 만드는 비밀번호: 8자 이상 + 영문·숫자 섞기(관리자가 만들어 주는 계정보다 엄격하게) */
export const SUPPLIER_JOIN_PASSWORD_MIN = 8;

export const SUPPLIER_DOC_KINDS = ["businessLicense", "bankbook"] as const;
export type SupplierDocKind = (typeof SUPPLIER_DOC_KINDS)[number];
export const SUPPLIER_DOC_LABELS: Record<SupplierDocKind, string> = { businessLicense: "사업자등록증", bankbook: "통장 사본" };
/** 5MB "미만" — 5MB 딱 맞는 파일도 받지 않음 */
export const SUPPLIER_DOC_MAX_BYTES = 5 * 1024 * 1024;
export const SUPPLIER_DOC_TYPES = ["image/jpeg", "image/png"] as const;
export const SUPPLIER_DOC_ACCEPT = ".jpg,.jpeg,.png,image/jpeg,image/png";
export const SUPPLIER_DOC_RULE_TEXT = "JPG·PNG 파일만, 5MB보다 작게 올려 주세요. PDF는 올릴 수 없어요 — 사진으로 찍거나 화면을 캡처해서 올려 주세요.";

export function isSupplierDocKind(value: unknown): value is SupplierDocKind {
  return typeof value === "string" && (SUPPLIER_DOC_KINDS as readonly string[]).includes(value);
}

export function fileSizeText(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(Math.floor((bytes / (1024 * 1024)) * 10) / 10).toFixed(1)}MB`;
}

/** 올리기 전에 고른 파일 확인(화면) · 받은 파일 확인(서버). 문제가 없으면 null */
export function supplierDocProblem(file: { name?: string | null; type?: string | null; size: number }) {
  const name = (file.name ?? "").toLowerCase();
  const type = (file.type ?? "").toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) {
    return "PDF는 올릴 수 없어요. JPG·PNG 파일만 가능해요 — 사진으로 찍거나 화면을 캡처해서 올려 주세요.";
  }
  const typeOk = (SUPPLIER_DOC_TYPES as readonly string[]).includes(type) || (!type && /\.(jpe?g|png)$/.test(name));
  if (!typeOk) return "JPG·PNG 파일만 올릴 수 있어요.";
  if (!Number.isFinite(file.size) || file.size <= 0) return "빈 파일이에요. 다른 파일을 골라 주세요.";
  if (file.size >= SUPPLIER_DOC_MAX_BYTES) return `5MB보다 작은 파일만 올릴 수 있어요(고른 파일 ${fileSizeText(file.size)}).`;
  return null;
}

/** 파일 머리(매직 바이트)로 진짜 JPG·PNG인지(이름만 바꾼 PDF 등을 막음) */
export function sniffImageType(bytes: Uint8Array): "image/jpeg" | "image/png" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  return null;
}

// ── 입점 정보(글자 칸) ──────────────────────────────────────────────
export const SUPPLIER_INFO_FIELDS = ["representative", "bizType", "bizItem", "address", "csPhone", "mobile", "taxEmail", "homepage"] as const;
export type SupplierInfoField = (typeof SUPPLIER_INFO_FIELDS)[number];
export const SUPPLIER_INFO_LABELS: Record<SupplierInfoField, string> = {
  representative: "대표자",
  bizType: "업태",
  bizItem: "종목",
  address: "사업장 주소",
  csPhone: "고객센터 번호",
  mobile: "휴대폰 번호",
  taxEmail: "세금계산서 받을 이메일",
  homepage: "회사 홈페이지"
};
/** 비워 둘 수 있는 칸(없는 업체가 많음) */
export const SUPPLIER_INFO_OPTIONAL: readonly SupplierInfoField[] = ["homepage"];
const MAX_LENGTH: Record<SupplierInfoField, number> = { representative: 40, bizType: 60, bizItem: 100, address: 200, csPhone: 20, mobile: 20, taxEmail: 120, homepage: 300 };

export type SupplierOnboardingInfo = Record<SupplierInfoField, string>;

export function emptyOnboardingInfo(): SupplierOnboardingInfo {
  return { representative: "", bizType: "", bizItem: "", address: "", csPhone: "", mobile: "", taxEmail: "", homepage: "" };
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** 전화번호를 보기 좋게: 01012345678 → 010-1234-5678 · 15881234 → 1588-1234 · 0212345678 → 02-1234-5678 */
export function formatPhoneNumber(value: string) {
  const digits = value.replace(/\D/g, "");
  if (/^1[5-9]\d{6}$/.test(digits)) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  if (digits.startsWith("02")) {
    if (digits.length === 9) return `02-${digits.slice(2, 5)}-${digits.slice(5)}`;
    if (digits.length === 10) return `02-${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length === 12 && digits.startsWith("050")) return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
  return value.trim();
}

/** 홈페이지 주소 정리: 앞에 https:// 붙이기(없으면). 이상한 주소면 null */
export function normalizeHomepageUrl(value: string): string | null {
  const text = value.trim();
  if (!text) return "";
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".") || /\s/.test(text)) return null;
    const path = url.pathname === "/" ? "" : url.pathname;
    return `${url.protocol}//${url.host}${path}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** 칸 하나 확인 → { value, error } (value는 저장할 모양) */
export function checkOnboardingField(field: SupplierInfoField, raw: unknown): { value: string; error: string | null } {
  const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  const label = SUPPLIER_INFO_LABELS[field];
  if (!text) {
    return SUPPLIER_INFO_OPTIONAL.includes(field) ? { value: "", error: null } : { value: "", error: `${label}을(를) 써 주세요.` };
  }
  if (text.length > MAX_LENGTH[field]) return { value: text, error: `${label}은(는) ${MAX_LENGTH[field]}자까지 쓸 수 있어요.` };
  if (field === "csPhone" || field === "mobile") {
    const digits = text.replace(/\D/g, "");
    if (/[^\d\s()+-]/.test(text) || digits.length < 8 || digits.length > 12) return { value: text, error: `${label}를 숫자로 다시 확인해 주세요(예: ${field === "mobile" ? "010-1234-5678" : "1588-1234"}).` };
    if (field === "mobile" && !/^01[016789]/.test(digits)) return { value: text, error: "휴대폰 번호는 010으로 시작하는 번호를 써 주세요." };
    return { value: formatPhoneNumber(text), error: null };
  }
  if (field === "taxEmail") {
    const email = text.replace(/\s/g, "").toLowerCase();
    return EMAIL_PATTERN.test(email) ? { value: email, error: null } : { value: text, error: "이메일 주소를 다시 확인해 주세요(예: tax@company.co.kr)." };
  }
  if (field === "homepage") {
    const url = normalizeHomepageUrl(text);
    return url === null ? { value: text, error: "홈페이지 주소를 다시 확인해 주세요(예: www.company.co.kr). 없으면 비워 두세요." } : { value: url, error: null };
  }
  return { value: text, error: null };
}

/** 입점 정보 글자 칸 모두 확인 */
export function cleanOnboardingInfo(input: Partial<Record<SupplierInfoField, unknown>> | null | undefined) {
  const value = emptyOnboardingInfo();
  const errors: Partial<Record<SupplierInfoField, string>> = {};
  for (const field of SUPPLIER_INFO_FIELDS) {
    const checked = checkOnboardingField(field, input?.[field]);
    value[field] = checked.value;
    if (checked.error) errors[field] = checked.error;
  }
  return { value, errors, ok: Object.keys(errors).length === 0 };
}

// ── 화면 응답 ───────────────────────────────────────────────────────
export type SupplierDocView = { kind: SupplierDocKind; name: string; type: string; size: number; uploadedAt: string };
export type SupplierOnboardingMissing = SupplierInfoField | SupplierDocKind | "businessNumber" | "bank";
export const SUPPLIER_ONBOARDING_MISSING_LABELS: Record<SupplierOnboardingMissing, string> = {
  ...SUPPLIER_INFO_LABELS,
  ...SUPPLIER_DOC_LABELS,
  businessNumber: "사업자등록번호",
  bank: "정산 계좌"
};

export type SupplierOnboardingView = {
  supplierName: string;
  info: SupplierOnboardingInfo;
  businessNumber: string | null;
  bank: { bankName: string; accountNumber: string; accountHolder: string } | null;
  docs: Partial<Record<SupplierDocKind, SupplierDocView>>;
  /** 아직 없는 칸(비어 있으면 입점 정보가 다 모임) */
  missing: SupplierOnboardingMissing[];
  /** true = 가입 링크(입점 축하 메일 · 2026-12-29부터 '공급사 계약서 전달' 메일)로 아이디를 만든 공급사 → 다 낼 때까지 닫을 수 없는 창. false = 예전부터 쓰던 공급사 → '나중에 하기' 가능 */
  required: boolean;
  submittedAt: string | null;
  updatedAt: string | null;
  /** 튜토리얼(사용법 둘러보기)을 끝낸(또는 건너뛴) 때 */
  tourDoneAt: string | null;
  /** 2026-12-29: 가입 화면에서 입점 정보·서류를 모두 받은 때(첫 로그인에 '맞는지 확인' 창) */
  prefilledAt: string | null;
  /** 첫 로그인에 가입 때 적은 정보를 확인(저장)한 때 — prefilledAt이 있고 이것이 없으면 확인 창부터 */
  confirmedAt: string | null;
};

/** 가입 때 받은 정보를 첫 로그인에 확인해야 하는지 */
export function onboardingNeedsConfirm(view: Pick<SupplierOnboardingView, "prefilledAt" | "confirmedAt"> | null | undefined) {
  return Boolean(view?.prefilledAt && !view.confirmedAt);
}

/** 빠진 칸 목록(서버 · 화면 같은 규칙) */
export function onboardingMissing(input: {
  info: Partial<SupplierOnboardingInfo> | null | undefined;
  businessNumberOk: boolean;
  bankOk: boolean;
  docs: Partial<Record<SupplierDocKind, unknown>> | null | undefined;
}): SupplierOnboardingMissing[] {
  const missing: SupplierOnboardingMissing[] = [];
  if (!input.businessNumberOk) missing.push("businessNumber");
  for (const field of SUPPLIER_INFO_FIELDS) {
    if (SUPPLIER_INFO_OPTIONAL.includes(field)) continue;
    if (checkOnboardingField(field, input.info?.[field] ?? "").error) missing.push(field);
  }
  if (!input.bankOk) missing.push("bank");
  for (const kind of SUPPLIER_DOC_KINDS) if (!input.docs?.[kind]) missing.push(kind);
  return missing;
}

// ── 공급사 계약서 전달 메일(가입 링크) 상태 — 2026-12-29 전 이름 '입점 축하 메일' ────────
export type SupplierInviteStatus = "none" | "sent" | "failed" | "expired" | "used";
export const SUPPLIER_INVITE_STATUS_LABELS: Record<SupplierInviteStatus, string> = {
  none: "보내지 않음",
  sent: "계약서 전달함 · 가입 기다리는 중",
  failed: "메일 보내지 못함",
  expired: "링크 기간 지남",
  used: "공급사가 가입했어요"
};
export type SupplierInviteView = {
  status: SupplierInviteStatus;
  email: string | null;
  sentAt: string | null;
  sentBy: string | null;
  expiresAt: string | null;
  usedAt: string | null;
  username: string | null;
  sendCount: number;
};

/** 가입 화면에 미리 채우는 값(입점 신청·공급사 관리에 이미 있는 것만 · 계좌는 넣지 않음) */
export type SupplierJoinPrefill = { info: SupplierOnboardingInfo; businessNumber: string };

/** 공급사 가입 화면(아이디·비밀번호 + 입점 정보·서류, 2026-12-29)이 받는 상태 */
export type SupplierJoinView =
  | {
      status: "ok";
      supplierName: string;
      expiresAt: string;
      emailHint: string | null;
      suggestion: string;
      /** 이 링크로 이미 올린 서류(화면을 새로 열어도 다시 올리지 않게) */
      docs: Partial<Record<SupplierDocKind, SupplierDocView>>;
      prefill: SupplierJoinPrefill;
      /** 서명할 공급 계약서의 거래 조건(가입 화면 · 미리 보기) — 서버가 못 읽으면 null(조건 칸만 빼고 가입은 그대로) */
      terms: SupplyContractTerms | null;
    }
  | { status: "used"; supplierName: string; username: string | null }
  | { status: "expired" | "replaced" | "invalid" | "disabled" | "stopped" };

/** POST /api/supplier-join 본문(2026-12-29부터 입점 정보·정산 계좌까지 — 서류는 먼저 /documents/:kind로) */
export type SupplierJoinInput = Partial<Record<SupplierInfoField, string>> & {
  token: string;
  username: string;
  password: string;
  businessNumber?: string;
  bankName?: string;
  accountNumber?: string;
  accountHolder?: string;
};

/** "doogofood@gmail.com" → "do••••••@gmail.com"(화면에 보여 줄 때) */
export function maskEmail(email: string | null | undefined) {
  if (!email) return null;
  const [name, domain] = email.split("@");
  if (!name || !domain) return null;
  return `${name.slice(0, 2)}${"•".repeat(Math.max(2, Math.min(6, name.length - 2)))}@${domain}`;
}

/** 직접 만드는 비밀번호 확인 */
export function joinPasswordProblem(password: string, username = "") {
  if (password.length < SUPPLIER_JOIN_PASSWORD_MIN) return `비밀번호는 ${SUPPLIER_JOIN_PASSWORD_MIN}자 이상으로 만들어 주세요.`;
  if (password.length > 128) return "비밀번호는 128자까지 쓸 수 있어요.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "비밀번호에 영문과 숫자를 함께 넣어 주세요.";
  if (username && password.toLowerCase().includes(username.toLowerCase())) return "비밀번호에 아이디를 넣지 말아 주세요.";
  return null;
}

/** 아이디 확인(공급사 계정 규칙: 영문 소문자·숫자·밑줄·마침표 3~30자) */
export function joinUsernameProblem(username: string) {
  if (!/^[a-z0-9_.]{3,30}$/.test(username)) return "아이디는 영문 소문자·숫자·밑줄(_)·마침표(.)로 3~30자 써 주세요.";
  return null;
}
