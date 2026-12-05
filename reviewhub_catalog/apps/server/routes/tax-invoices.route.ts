import { Hono, type Context } from "hono";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { DatabaseError } from "../_core/db";
import { clobeRequestView, markClobeIssued } from "../services/tax-invoice-records";

// 클로브 발행 요청 링크 API (/api/tax-invoices) — services/tax-invoice-records.ts · services/tax-invoice-clobe.ts
// 2026-12-05 두 번째 요청 "클로브(MCP 연결됨)를 통해 세금계산서를 발행": DB센터 서버는 클로브를 부를 수 없어,
// 관리자가 연결한 Claude가 이 링크를 읽고 클로브에서 미리보기 → 관리자 확인 → 발행 → 완료 링크로 DB센터에 적습니다.
// - GET  /clobe?t=서명      : 로그인 없음 · 읽기만 — 그 묶음의 세금계산서를 클로브 칸 그대로(JSON, 72시간)
// - GET  /clobe/done?t&id[&approval] : 로그인 없음 · 읽기 링크 안에만 있는 완료 링크 — 그 건을 '발행 완료'로(승인번호 있으면 함께)
// - POST /clobe/done {t, id, approval?} : 같은 일(POST를 쓸 수 있는 도구용)
// 관리자 API(/api/baljuora/admin/tax-invoices…)와 달리 세션이 없어도 되고, 링크의 서명이 권한입니다.
export const taxInvoicesRouter = new Hono();

function failure(c: Context, error: unknown) {
  if (error instanceof DatabaseError) {
    const status = [400, 403, 404, 409, 410, 503].includes(error.status) ? error.status as 400 | 403 | 404 | 409 | 410 | 503 : 502;
    return c.json(apiFailure(status === 503 ? "SERVICE_UNAVAILABLE" : error.code, error.message), status, { "Cache-Control": "no-store" });
  }
  throw error;
}

taxInvoicesRouter.get("/clobe", async (c) => {
  try {
    const view = await clobeRequestView(c.req.query("t"), new URL(c.req.url).origin);
    return c.json(apiSuccess(view), 200, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
  } catch (error) {
    return failure(c, error);
  }
});

taxInvoicesRouter.get("/clobe/done", async (c) => {
  try {
    const result = await markClobeIssued({ token: c.req.query("t"), id: c.req.query("id"), approval: c.req.query("approval") });
    return c.json(apiSuccess(result), 200, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
  } catch (error) {
    return failure(c, error);
  }
});

taxInvoicesRouter.post("/clobe/done", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { t?: unknown; id?: unknown; approval?: unknown } | null;
  try {
    const result = await markClobeIssued({
      token: typeof body?.t === "string" ? body.t : c.req.query("t"),
      id: typeof body?.id === "string" ? body.id : c.req.query("id"),
      approval: typeof body?.approval === "string" ? body.approval : c.req.query("approval")
    });
    return c.json(apiSuccess(result), 200, { "Cache-Control": "no-store" });
  } catch (error) {
    return failure(c, error);
  }
});
