// 공급사 가입(2026-12-17, 공개 — 로그인 없음): '공급사 계약서 전달' 메일(2026-12-29 전 이름 '입점 축하 메일')의 링크(/supplier/join#t=…)로 들어온 공급사가
// 원하는 아이디·비밀번호를 정하면 그대로 공급사 센터 계정이 됩니다. 토큰은 # 뒤에 있어 화면이 본문으로만 보냅니다(주소·기록에 남지 않게 POST).
// 2026-12-29 관리자 요청: 가입할 때 정산 계좌·은행·세금계산서 이메일·사업자 정보와 사업자등록증·통장 사본까지 모두 받습니다 —
// 서류는 서류마다 먼저 올리고(`POST /documents/:kind`, Vercel 요청 크기 한도 4.5MB) 마지막에 아이디·비밀번호와 글자 칸을 함께 보냅니다.
// 가입 전에 계약서 전체를 읽어 볼 수 있게 `POST /contract`(서명 없음) · 1단계에서 아이디를 쓸 수 있는지 `POST /username`.
import { Hono, type Context } from "hono";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { DatabaseError } from "../_core/db";
import { checkJoinUsername, completeSupplierJoin, getSupplierJoin, joinSupplierOf, uploadJoinDocument } from "../services/supplier-onboarding";
import { supplierContractPreview } from "../services/supply-contract";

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

// 1단계 '다음': 아이디를 쓸 수 있는지(쓸 수 있는 링크가 있을 때만)
supplierJoinRouter.post("/username", async (c) => {
  c.header("Cache-Control", "no-store");
  const body = await c.req.json().catch(() => null) as { token?: unknown; username?: unknown } | null;
  try {
    return c.json(apiSuccess({ check: await checkJoinUsername(body?.token, body?.username) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 가입 전 계약서 미리 보기(지금 거래 조건으로 채운 계약서 · 서명은 로그인한 뒤)
supplierJoinRouter.post("/contract", async (c) => {
  c.header("Cache-Control", "no-store");
  const body = await c.req.json().catch(() => null) as { token?: unknown } | null;
  try {
    const join = await joinSupplierOf(body?.token);
    return c.json(apiSuccess({ contract: await supplierContractPreview(join.supplierId) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 서류 사진(사업자등록증 · 통장 사본): JPG·PNG, 5MB 미만, PDF 안 됨 — multipart `token` + `file`, 공개 주소 없이 저장
supplierJoinRouter.post("/documents/:kind", async (c) => {
  c.header("Cache-Control", "no-store");
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  try {
    return c.json(apiSuccess({ document: await uploadJoinDocument(form?.get("token"), c.req.param("kind"), file instanceof File ? file : null) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierJoinRouter.post("/", async (c) => {
  c.header("Cache-Control", "no-store");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return c.json(apiFailure("INVALID_INPUT", "아이디와 비밀번호를 써 주세요."), 400);
  try {
    return c.json(apiSuccess(await completeSupplierJoin(body)), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});
