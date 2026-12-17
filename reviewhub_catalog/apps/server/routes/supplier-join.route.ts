// 공급사 아이디·비밀번호 만들기(2026-12-17, 공개 — 로그인 없음): 입점 축하 메일의 링크(/supplier/join#t=…)로 들어온 공급사가
// 원하는 아이디·비밀번호를 정하면 그대로 공급사 센터 계정이 됩니다. 토큰은 # 뒤에 있어 화면이 본문으로만 보냅니다(주소·기록에 남지 않게 POST).
import { Hono, type Context } from "hono";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { DatabaseError } from "../_core/db";
import { completeSupplierJoin, getSupplierJoin } from "../services/supplier-onboarding";

export const isPublic = true;
export const supplierJoinRouter = new Hono();

function errorResponse(c: Context, error: unknown) {
  if (error instanceof DatabaseError) {
    const status = [400, 403, 404, 409, 503].includes(error.status) ? error.status as 400 | 403 | 404 | 409 | 503 : 502;
    return c.json(apiFailure(status === 503 ? "SERVICE_UNAVAILABLE" : error.code, error.message), status);
  }
  throw error;
}

supplierJoinRouter.post("/info", async (c) => {
  c.header("Cache-Control", "no-store");
  const body = await c.req.json().catch(() => null) as { token?: unknown } | null;
  try {
    return c.json(apiSuccess({ join: await getSupplierJoin(body?.token) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierJoinRouter.post("/", async (c) => {
  c.header("Cache-Control", "no-store");
  const body = await c.req.json().catch(() => null) as { token?: unknown; username?: unknown; password?: unknown } | null;
  if (!body) return c.json(apiFailure("INVALID_INPUT", "아이디와 비밀번호를 써 주세요."), 400);
  try {
    return c.json(apiSuccess(await completeSupplierJoin({ token: body.token, username: body.username, password: body.password })), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});
