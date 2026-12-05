import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "dm_admin";
const SESSION_HOURS = 12;

const DEV_USER = "admin";
const DEV_PASS = "doogo1234";

const isProd = process.env.NODE_ENV === "production";

function secretKey(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) {
    if (isProd) throw new Error("AUTH_SECRET(32자 이상)가 설정되지 않았어요.");
    return new TextEncoder().encode("dev-only-secret-doogo-media-change-me-0123456789");
  }
  return new TextEncoder().encode(s);
}

/** 관리자 계정 설정 상태 */
export function adminConfig(): { configured: boolean; usingDevDefault: boolean } {
  const hasEnv = Boolean(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD);
  if (hasEnv) return { configured: true, usingDevDefault: false };
  return { configured: !isProd, usingDevDefault: !isProd };
}

function digest(v: string) {
  return createHash("sha256").update(v).digest();
}

export function checkCredentials(username: string, password: string): boolean {
  const cfg = adminConfig();
  if (!cfg.configured) return false;
  const u = cfg.usingDevDefault ? DEV_USER : process.env.ADMIN_USERNAME!;
  const p = cfg.usingDevDefault ? DEV_PASS : process.env.ADMIN_PASSWORD!;
  const okU = timingSafeEqual(digest(username), digest(u));
  const okP = timingSafeEqual(digest(password), digest(p));
  return okU && okP;
}

export async function createSession(username: string) {
  const token = await new SignJWT({ sub: username, role: "admin" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secretKey());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function destroySession() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

export async function getSession(): Promise<{ username: string } | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey());
    if (payload.role !== "admin" || typeof payload.sub !== "string") return null;
    return { username: payload.sub };
  } catch {
    return null;
  }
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
