// 위탁셀러 일반 회원가입(2026-12-20 관리자 요청 "카카오 회원가입은 개발(설정)이 필요하니 일반 회원가입으로 — 아이디·비밀번호 /
// 이메일 / 성함 / 핸드폰 번호만 받고 간편 회원가입도"). 가입 창(화면)과 가입·로그인 API(서버)가 같은 규칙을 씁니다.
// - 아이디 회원은 seller_members.provider = "local", providerId = 아이디(소문자)입니다(같은 아이디는 표의 고유 색인이 막음).
// - 비밀번호는 서버가 scrypt로 바꿔 저장하고(services/seller-passwords.ts) 원문은 어디에도 남기지 않습니다.
// - 카카오 간편 가입은 그대로 두고, 카카오 키가 있을 때만 가입 창에 버튼이 보입니다.

export const SELLER_LOCAL_PROVIDER = "local";
export const SELLER_KAKAO_PROVIDER = "kakao";

export const SELLER_USERNAME_MIN = 4;
export const SELLER_USERNAME_MAX = 20;
export const SELLER_PASSWORD_MIN = 8;
export const SELLER_PASSWORD_MAX = 64;
export const SELLER_NAME_MAX = 30;
export const SELLER_EMAIL_MAX = 100;
/** 비밀번호를 이만큼 잇달아 틀리면 잠깐 로그인을 막습니다. */
export const SELLER_LOGIN_MAX_FAILS = 5;
export const SELLER_LOGIN_LOCK_MINUTES = 10;
/** 비밀번호 찾기(2026-12-24): 재설정 메일의 링크를 이만큼(분) 동안 한 번만 쓸 수 있어요. 링크 화면 주소. */
export const SELLER_RESET_LINK_MINUTES = 30;
export const SELLER_RESET_PATH = "/account/reset";

/**
 * 관리자 '비밀번호 초기화'(2026-12-24 두 번째 요청 "초기화하면 임시 비밀번호가 나오고, 해당 메일로도 전송"):
 * 임시 비밀번호를 만든 뒤 회원 이메일로 보낸 결과.
 * sent 보냄 · no-email 가입한 이메일 없음 · unconfigured 메일 발송 설정 없음 · blocked 이용이 막힌 회원(보내지 않음)
 * · limited 이 회원에게 1시간에 보낼 수 있는 수를 넘음 · failed 보내다 실패
 */
export type SellerTempMailStatus = "sent" | "no-email" | "unconfigured" | "blocked" | "limited" | "failed";
export const SELLER_TEMP_MAIL_STATUSES: SellerTempMailStatus[] = ["sent", "no-email", "unconfigured", "blocked", "limited", "failed"];

/** 관리자 비밀번호 초기화 응답: 임시 비밀번호는 이 응답에서 한 번만 보여 주고 서버에는 해시만 남깁니다. */
export type SellerTempPasswordView = {
  username: string;
  password: string;
  mail: { status: SellerTempMailStatus; email: string | null };
};

// 두고푸드를 흉내 낼 수 있는 아이디는 막습니다.
const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "root", "master", "manager", "operator", "system", "support", "staff", "help", "official",
  "doogo", "doogofood", "doogohub", "doogoclass", "baljuora", "seller", "supplier", "test", "guest", "null", "undefined"
]);

/** 아이디: 앞뒤 빈칸을 빼고 소문자로(대문자로 써도 같은 아이디) */
export function cleanSellerUsername(input: unknown): string {
  return String(input ?? "").trim().toLowerCase().slice(0, 40);
}

export function sellerUsernameProblem(username: string): string | null {
  if (!username) return "아이디를 써 주세요.";
  if (!/^[a-z0-9_]+$/.test(username)) return "아이디는 영문 소문자·숫자·밑줄(_)만 쓸 수 있어요.";
  if (username.length < SELLER_USERNAME_MIN || username.length > SELLER_USERNAME_MAX) return `아이디는 ${SELLER_USERNAME_MIN}~${SELLER_USERNAME_MAX}자로 써 주세요.`;
  if (RESERVED_USERNAMES.has(username) || username.startsWith("admin") || username.startsWith("doogo")) return "쓸 수 없는 아이디예요. 다른 아이디로 해 주세요.";
  return null;
}

export function sellerPasswordProblem(password: string, username = ""): string | null {
  if (!password) return "비밀번호를 써 주세요.";
  if (/\s/.test(password)) return "비밀번호에는 빈칸을 쓸 수 없어요.";
  if (password.length < SELLER_PASSWORD_MIN) return `비밀번호는 ${SELLER_PASSWORD_MIN}자 이상으로 해 주세요.`;
  if (password.length > SELLER_PASSWORD_MAX) return `비밀번호는 ${SELLER_PASSWORD_MAX}자까지 쓸 수 있어요.`;
  const kinds = [/[a-zA-Z]/, /\d/, /[^a-zA-Z\d]/].filter((pattern) => pattern.test(password)).length;
  if (kinds < 2) return "영문·숫자·특수문자 중 두 가지 이상을 섞어 주세요.";
  if (username && password.toLowerCase().includes(username)) return "비밀번호에 아이디를 넣지 말아 주세요.";
  return null;
}

/** 성함: 빈칸 여러 개는 하나로 */
export function cleanSellerName(input: unknown): string {
  return String(input ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
}

export function sellerNameProblem(name: string): string | null {
  if (!name) return "성함을 써 주세요.";
  if (name.length > SELLER_NAME_MAX) return `성함은 ${SELLER_NAME_MAX}자까지 쓸 수 있어요.`;
  if (/[<>{}[\]\\/@#$%^*=+|~`"]/.test(name) || /[\u0000-\u001f]/.test(name)) return "성함을 다시 확인해 주세요.";
  return null;
}

export function cleanSellerEmail(input: unknown): string {
  return String(input ?? "").trim().toLowerCase().slice(0, 200);
}

export function sellerEmailProblem(email: string): string | null {
  if (!email) return "이메일을 써 주세요.";
  if (email.length > SELLER_EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return "이메일 주소를 다시 확인해 주세요.";
  return null;
}

/** 휴대폰 번호 숫자만 */
export const sellerPhoneDigits = (input: unknown) => String(input ?? "").replace(/\D/g, "").slice(0, 20);

export function sellerPhoneProblem(input: unknown): string | null {
  const digits = sellerPhoneDigits(input);
  if (!digits) return "휴대폰 번호를 써 주세요.";
  if (!/^01[016789]\d{7,8}$/.test(digits) || (digits.startsWith("010") && digits.length !== 11)) return "휴대폰 번호를 다시 확인해 주세요(예: 010-1234-5678).";
  return null;
}

/** 저장·보여 줄 모양 "010-1234-5678"(011 등 10자리는 "011-123-4567") */
export function sellerPhoneText(input: unknown): string {
  const digits = sellerPhoneDigits(input);
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  return digits;
}

/** 휴대폰 번호 칸에 쓰는 동안 가운데 줄을 넣어 줍니다(010은 3-4-4, 나머지는 10자리까지 3-3-4). */
export function formatPhoneTyping(input: string): string {
  const digits = input.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 3) return digits;
  const long = digits.startsWith("010") || digits.length === 11;
  const middle = long ? 4 : 3;
  if (digits.length <= 3 + middle) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 3 + middle)}-${digits.slice(3 + middle)}`;
}

export type SellerSignupInput = {
  username: string;
  password: string;
  name: string;
  email: string;
  phone: string;
  // [필수] 만 14세 이상 · 이용약관 · 개인정보 수집·이용, [선택] 마케팅 정보 수신
  age14: boolean;
  terms: boolean;
  privacy: boolean;
  marketing: boolean;
};

export type SellerSignupField = "username" | "password" | "name" | "email" | "phone" | "consent";

/** 가입 칸 검사 — 처음 걸린 칸과 문구(화면은 그 칸 아래에, 서버는 400으로). 비밀번호 확인 칸은 화면만 봅니다. */
export function sellerSignupProblem(input: SellerSignupInput): { field: SellerSignupField; message: string } | null {
  const username = cleanSellerUsername(input.username);
  const checks: Array<[SellerSignupField, string | null]> = [
    ["username", sellerUsernameProblem(username)],
    ["password", sellerPasswordProblem(input.password, username)],
    ["name", sellerNameProblem(cleanSellerName(input.name))],
    ["phone", sellerPhoneProblem(input.phone)],
    ["email", sellerEmailProblem(cleanSellerEmail(input.email))],
    ["consent", input.age14 && input.terms && input.privacy ? null : "[필수] 항목(만 14세 이상 · 이용약관 · 개인정보 수집·이용)에 동의해 주세요."]
  ];
  const found = checks.find(([, message]) => message);
  return found ? { field: found[0], message: found[1] as string } : null;
}

/** 화면에 부를 이름: 성함 → 닉네임(카카오) → "셀러 회원" */
export function sellerDisplayName(member: { name?: string | null; nickname?: string | null } | null | undefined): string {
  return member?.name?.trim() || member?.nickname?.trim() || "셀러 회원";
}
