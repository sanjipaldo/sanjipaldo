// 클로브 발행 요청 링크(2026-12-05 두 번째 요청 "클로브(MCP가 연결돼 있음)를 통해 세금계산서를 발행하게").
// 클로브에는 DB센터 서버가 부를 수 있는 공개 API·웹훅이 없고, 발행은 관리자가 연결한 Claude가 클로브 MCP로 합니다
// (preview_issue_tax_invoices로 미리보기 → 관리자에게 공급자·공급받는자·작성일·품목·금액·이메일을 보여 확인 → issue_tax_invoices).
// 그래서 DB센터는 발행할 세금계산서를 '클로브 발행 대기'로 기록하고, Claude가 읽을 서명 링크(로그인 없음 · 72시간)를 만듭니다.
//  · 읽기 링크(read): 그 묶음의 세금계산서를 클로브 칸 그대로(JSON) — 읽기만, 바꾸는 것 없음(메신저 링크 미리보기에도 안전)
//  · 완료 링크(done, 읽기 링크 안에만 있음): Claude가 클로브에서 발행한 건마다 열면 DB센터 기록이 '발행 완료'(승인번호 있으면 함께)
// 토큰 = base64url(JSON {v, b 묶음 id, x 만료 초}) + "." + HMAC-SHA256. 열쇠 = BETTER_AUTH_SECRET에서 용도마다 따로 만든 값
// (배포된 서버에 그 환경 변수가 없으면 링크를 만들지 않음 — 코드에 있는 기본값으로는 서명하지 않음, 정산서 다운로드 링크와 같은 규칙).
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../_core/env";

/** 읽기 링크를 쓸 수 있는 시간 · 완료 링크는 그보다 하루 더(국세청 전송이 늦게 끝나는 경우) */
export const CLOBE_REQUEST_HOURS = 72;
export const CLOBE_DONE_EXTRA_HOURS = 24;
const SITE_URL = "https://doogofood.site";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ClobeTokenPurpose = "read" | "done";
export type ClobeTokenRead = { ok: true; batchId: string; expiresAt: string } | { ok: false; reason: "invalid" | "expired" | "disabled" };

function tokenKey(purpose: ClobeTokenPurpose): Buffer | null {
  const configured = process.env.BETTER_AUTH_SECRET?.trim();
  if (!configured && (process.env.VERCEL_ENV || process.env.NODE_ENV === "production")) return null;
  const secret = configured || env.BETTER_AUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`doogo-tax-invoice-clobe-${purpose}-v1`).digest();
}

export function clobeRequestEnabled() {
  return tokenKey("read") !== null;
}

/** 묶음 id → 서명한 토큰(열쇠가 없으면 null). expiresAt = 만료 시각(ms) */
export function createClobeToken(batchId: string, purpose: ClobeTokenPurpose, expiresAtMs: number) {
  const key = tokenKey(purpose);
  if (!key || !UUID.test(batchId)) return null;
  const expires = Math.floor(expiresAtMs / 1000);
  const payload = Buffer.from(JSON.stringify({ v: 1, b: batchId, x: expires })).toString("base64url");
  const signature = createHmac("sha256", key).update(payload).digest("base64url");
  return { token: `${payload}.${signature}`, expiresAt: new Date(expires * 1000).toISOString() };
}

export function readClobeToken(token: string | null | undefined, purpose: ClobeTokenPurpose, now = Date.now()): ClobeTokenRead {
  const key = tokenKey(purpose);
  if (!key) return { ok: false, reason: "disabled" };
  if (!token || token.length > 600) return { ok: false, reason: "invalid" };
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "invalid" };
  const expected = createHmac("sha256", key).update(parts[0]).digest();
  const given = Buffer.from(parts[1], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "invalid" };
  let data: { v?: unknown; b?: unknown; x?: unknown };
  try {
    data = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (data.v !== 1 || typeof data.b !== "string" || !UUID.test(data.b) || typeof data.x !== "number") return { ok: false, reason: "invalid" };
  if (data.x * 1000 < now) return { ok: false, reason: "expired" };
  return { ok: true, batchId: data.b, expiresAt: new Date(data.x * 1000).toISOString() };
}

/**
 * 링크 앞부분: 운영은 늘 https://doogofood.site(요청 Host 머리글을 믿지 않음),
 * 로컬·미리보기는 그 화면 주소(관리자가 연 주소 — http(s)://호스트[:포트]만).
 */
export function clobeLinkBase(origin: string | null | undefined) {
  if (process.env.VERCEL_ENV === "production") return SITE_URL;
  try {
    const url = new URL(String(origin ?? ""));
    if (url.protocol === "https:" || url.protocol === "http:") return `${url.protocol}//${url.host}`;
  } catch {
    // 아래 기본값
  }
  return SITE_URL;
}

export const CLOBE_REQUEST_PATH = "/api/tax-invoices/clobe";
export const CLOBE_DONE_PATH = "/api/tax-invoices/clobe/done";
