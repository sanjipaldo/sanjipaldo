import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { one, runBatch, runCount } from "./db";

export const SESSION_COOKIE = "dm_admin";
const SESSION_HOURS = 12;

const DEV_USER = "admin";
const DEV_PASS = "admin";

export const PASSWORD_MIN = 8;
export const RESET_MINUTES = 30;
export const CODE_MINUTES = 10;
const CODE_MAX_TRIES = 5;

const isProd = process.env.NODE_ENV === "production";

function secretBytes(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) {
    if (isProd) throw new Error("AUTH_SECRET(32자 이상)가 설정되지 않았어요.");
    return new TextEncoder().encode("dev-only-secret-doogo-media-change-me-0123456789");
  }
  return new TextEncoder().encode(s);
}

/* ───────── 환경 변수 계정 (처음 로그인용) ───────── */

function envCreds(): { username: string; password: string | null } {
  const u = (process.env.ADMIN_USERNAME || "").trim();
  const p = process.env.ADMIN_PASSWORD || "";
  if (u && p) return { username: u, password: p };
  if (!isProd) return { username: DEV_USER, password: DEV_PASS };
  return { username: u || DEV_USER, password: null };
}

/** 관리자 계정 설정 상태 (환경 변수 기준) */
export function adminConfig(): { configured: boolean; usingDevDefault: boolean } {
  const hasEnv = Boolean(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD);
  if (hasEnv) return { configured: true, usingDevDefault: false };
  return { configured: !isProd, usingDevDefault: !isProd };
}

/* ───────── 마스터 계정 (DB) ───────── */

type AccountRow = {
  password_hash: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  email_verified_at: string | null;
  pending_email: string | null;
  pending_code_hash: string | null;
  pending_expires_at: number | null;
  pending_attempts: number | null;
  session_version: number | null;
  password_changed_at: string | null;
};

export type AdminAccount = {
  username: string;
  name: string;
  phone: string;
  email: string;
  emailVerifiedAt: string | null;
  pendingEmail: string;
  pendingExpiresAt: number | null;
  hasStoredPassword: boolean;
  sessionVersion: number;
  passwordChangedAt: string | null;
};

async function readRow(): Promise<AccountRow | null> {
  return one<AccountRow>("SELECT * FROM admin_account WHERE id = 1");
}

const ENSURE_ROW = { sql: "INSERT OR IGNORE INTO admin_account (id) VALUES (1)" };

export async function getAccount(): Promise<AdminAccount> {
  const r = await readRow();
  return {
    username: envCreds().username,
    name: r?.name || "",
    phone: r?.phone || "",
    email: r?.email || "",
    emailVerifiedAt: r?.email_verified_at || null,
    pendingEmail: r?.pending_email || "",
    pendingExpiresAt: r?.pending_expires_at ? Number(r.pending_expires_at) : null,
    hasStoredPassword: Boolean(r?.password_hash),
    sessionVersion: Number(r?.session_version || 1),
    passwordChangedAt: r?.password_changed_at || null,
  };
}

/** 로그인할 수 있는 상태인지 (환경 변수 또는 저장된 비밀번호) */
export async function loginReady(): Promise<boolean> {
  if (adminConfig().configured) return true;
  return (await getAccount()).hasStoredPassword;
}

export async function saveProfile(name: string, phone: string) {
  await runBatch([ENSURE_ROW, { sql: "UPDATE admin_account SET name = ?, phone = ?, updated_at = datetime('now') WHERE id = 1", args: [name || null, phone || null] }]);
}

/* ───────── 비밀번호 ───────── */

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;

function scryptKey(pw: string, salt: Buffer, len: number, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(pw.normalize("NFC"), salt, len, { N, r, p, maxmem: 64 * 1024 * 1024 }, (e, key) => (e ? reject(e) : resolve(key))),
  );
}

async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptKey(pw, salt, 32, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

async function verifyHash(pw: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0) || N > 1 << 17 || r > 16 || p > 4) return false;
  const salt = Buffer.from(parts[4], "base64url");
  const want = Buffer.from(parts[5], "base64url");
  if (want.length < 16) return false;
  const got = await scryptKey(pw, salt, want.length, N, r, p);
  return timingSafeEqual(got, want);
}

function digest(v: string) {
  return createHash("sha256").update(v).digest();
}

/** 지금 비밀번호가 맞는지: 저장된 비밀번호가 있으면 그것, 없으면 환경 변수 */
export async function checkPassword(password: string): Promise<boolean> {
  const row = await readRow();
  if (row?.password_hash) return verifyHash(password, row.password_hash);
  const env = envCreds().password;
  if (env === null) return false;
  return timingSafeEqual(digest(password), digest(env));
}

export async function checkCredentials(username: string, password: string): Promise<boolean> {
  const okU = timingSafeEqual(digest(username.trim().toLowerCase()), digest(envCreds().username.toLowerCase()));
  const okP = await checkPassword(password);
  return okU && okP;
}

/** 새 비밀번호 규칙. 문제가 없으면 null */
export function passwordProblem(pw: string, confirm: string, username: string): string | null {
  if (pw.length < PASSWORD_MIN) return `새 비밀번호는 ${PASSWORD_MIN}자 이상으로 정해 주세요.`;
  if (pw.length > 128) return "새 비밀번호는 128자까지 쓸 수 있어요.";
  if (/^\s|\s$/.test(pw)) return "비밀번호 앞뒤에는 공백을 넣을 수 없어요.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "영문과 숫자를 함께 넣어 주세요.";
  if (pw.toLowerCase().includes(username.toLowerCase())) return "아이디가 들어간 비밀번호는 쓸 수 없어요.";
  if (pw !== confirm) return "새 비밀번호와 비밀번호 확인이 서로 달라요.";
  return null;
}

/** 비밀번호 저장 + 다른 기기 로그인 해제 + 남은 재설정 링크 무효화 */
export async function setPassword(pw: string) {
  const hash = await hashPassword(pw);
  await runBatch([
    ENSURE_ROW,
    {
      sql: "UPDATE admin_account SET password_hash = ?, session_version = session_version + 1, password_changed_at = datetime('now'), updated_at = datetime('now') WHERE id = 1",
      args: [hash],
    },
    { sql: "UPDATE admin_reset_tokens SET used_at = ? WHERE used_at IS NULL", args: [Date.now()] },
  ]);
}

/** 모든 기기의 로그인을 풀어요 (지금 기기는 refreshSession으로 다시 발급) */
export async function bumpSessionVersion() {
  await runBatch([ENSURE_ROW, { sql: "UPDATE admin_account SET session_version = session_version + 1, updated_at = datetime('now') WHERE id = 1" }]);
}

/* ───────── 비밀번호 재설정 링크 ───────── */

function sha256hex(v: string) {
  return createHash("sha256").update(v).digest("hex");
}

/** 새 재설정 토큰을 만들고 원문을 돌려줘요 (DB에는 해시만). 이전 링크는 무효 */
export async function createResetToken(): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  const now = Date.now();
  await runBatch([
    { sql: "UPDATE admin_reset_tokens SET used_at = ? WHERE used_at IS NULL", args: [now] },
    { sql: "DELETE FROM admin_reset_tokens WHERE expires_at < ?", args: [now - 7 * 86400_000] },
    { sql: "INSERT INTO admin_reset_tokens (token_hash, expires_at) VALUES (?, ?)", args: [sha256hex(raw), now + RESET_MINUTES * 60_000] },
  ]);
  return raw;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{30,100}$/;

export async function resetTokenValid(raw: string): Promise<boolean> {
  if (!TOKEN_RE.test(raw)) return false;
  const r = await one("SELECT id FROM admin_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?", [sha256hex(raw), Date.now()]);
  return Boolean(r);
}

/** 토큰을 한 번만 쓰도록 사용 처리. 내가 처리했으면 true */
export async function consumeResetToken(raw: string): Promise<boolean> {
  if (!TOKEN_RE.test(raw)) return false;
  const now = Date.now();
  const n = await runCount("UPDATE admin_reset_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?", [now, sha256hex(raw), now]);
  return n === 1;
}

/* ───────── 비밀번호 찾기 이메일 인증 ───────── */

function codeHash(email: string, code: string) {
  return createHmac("sha256", secretBytes()).update(`${email.toLowerCase()}:${code}`).digest("hex");
}

/** 인증번호(6자리)를 만들어 저장하고 원문을 돌려줘요 */
export async function startEmailVerification(email: string): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await runBatch([
    ENSURE_ROW,
    {
      sql: "UPDATE admin_account SET pending_email = ?, pending_code_hash = ?, pending_expires_at = ?, pending_attempts = 0, updated_at = datetime('now') WHERE id = 1",
      args: [email, codeHash(email, code), Date.now() + CODE_MINUTES * 60_000],
    },
  ]);
  return code;
}

export type VerifyResult = "ok" | "none" | "expired" | "wrong" | "locked";

export async function confirmEmailVerification(code: string): Promise<{ result: VerifyResult; left?: number; email?: string }> {
  const r = await readRow();
  if (!r?.pending_email || !r.pending_code_hash) return { result: "none" };
  if (!r.pending_expires_at || Number(r.pending_expires_at) < Date.now()) return { result: "expired" };
  const tries = Number(r.pending_attempts || 0);
  if (tries >= CODE_MAX_TRIES) return { result: "locked" };
  const ok = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(codeHash(r.pending_email, code)), Buffer.from(r.pending_code_hash));
  if (!ok) {
    await runBatch([{ sql: "UPDATE admin_account SET pending_attempts = COALESCE(pending_attempts, 0) + 1 WHERE id = 1" }]);
    const left = CODE_MAX_TRIES - tries - 1;
    return left <= 0 ? { result: "locked" } : { result: "wrong", left };
  }
  await runBatch([
    {
      sql: `UPDATE admin_account SET email = pending_email, email_verified_at = datetime('now'),
            pending_email = NULL, pending_code_hash = NULL, pending_expires_at = NULL, pending_attempts = 0, updated_at = datetime('now') WHERE id = 1`,
    },
  ]);
  return { result: "ok", email: r.pending_email };
}

export async function cancelEmailVerification() {
  await runBatch([{ sql: "UPDATE admin_account SET pending_email = NULL, pending_code_hash = NULL, pending_expires_at = NULL, pending_attempts = 0 WHERE id = 1" }]);
}

export async function removeRecoveryEmail() {
  await runBatch([{ sql: "UPDATE admin_account SET email = NULL, email_verified_at = NULL, updated_at = datetime('now') WHERE id = 1" }]);
}

/* ───────── 로그인 세션 ───────── */

async function issueCookie(username: string, sv: number) {
  const token = await new SignJWT({ sub: username, role: "admin", sv })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secretBytes());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

/** 로그인 성공 후 세션 발급 */
export async function createSession() {
  const acc = await getAccount();
  await issueCookie(acc.username, acc.sessionVersion);
}

/** 비밀번호를 바꾼 뒤 지금 기기의 로그인을 새 세션으로 이어줘요 */
export const refreshSession = createSession;

export async function destroySession() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

export type AdminSession = { username: string; name: string };

export async function getSession(): Promise<AdminSession | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  let sub: string;
  let sv: number;
  try {
    const { payload } = await jwtVerify(token, secretBytes());
    if (payload.role !== "admin" || typeof payload.sub !== "string") return null;
    sub = payload.sub;
    sv = typeof payload.sv === "number" ? payload.sv : 1;
  } catch {
    return null;
  }
  // 비밀번호를 바꾸면 session_version이 올라가 예전 로그인은 풀려요
  const acc = await getAccount();
  if (sub.toLowerCase() !== acc.username.toLowerCase() || sv !== acc.sessionVersion) return null;
  return { username: acc.username, name: acc.name };
}

/** 관리자 화면(서버 컴포넌트)용: 로그인 안 했으면 로그인 화면으로 */
export async function requireAdmin() {
  const s = await getSession();
  if (!s) redirect("/admin/login");
  return s;
}

/** 서버 액션·API용: 로그인 안 했으면 에러 */
export async function assertAdmin() {
  const s = await getSession();
  if (!s) throw new Error("UNAUTHORIZED");
  return s;
}
