import "server-only";
import { clientIp, rateLimit } from "./ratelimit";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function clean(v: unknown, max = 500): string {
  if (typeof v !== "string") return "";
  // 제어 문자 제거 (줄바꿈·탭은 유지)
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
}

export function isDate(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status });
}

/**
 * 스팸 1차 차단: 숨은 입력칸(website)이 채워졌거나, 화면을 연 지 1.5초도 안 돼 제출하면 봇으로 봐요.
 * 봇에게는 성공처럼 응답하고 저장하지 않아요.
 */
export function looksLikeBot(website: unknown, startedAt: unknown): boolean {
  if (typeof website === "string" && website.trim() !== "") return true;
  const t = Number(startedAt);
  if (Number.isFinite(t) && t > 0 && Date.now() - t < 1500) return true;
  return false;
}

export function limitOrError(req: Request, bucket: string, limit = 8, windowMs = 10 * 60 * 1000): Response | null {
  const ip = clientIp(req);
  if (!rateLimit(`${bucket}:${ip}`, limit, windowMs)) {
    return json({ ok: false, error: "요청이 너무 많아요. 잠시 후 다시 시도해 주세요." }, 429);
  }
  return null;
}
