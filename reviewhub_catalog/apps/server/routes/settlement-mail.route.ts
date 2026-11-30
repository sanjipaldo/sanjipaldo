import { Hono, type Context } from "hono";
import { z } from "zod";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { DatabaseError } from "../_core/db";
import { adminRoute } from "../_core/route-helpers";
import { getSettlementMailStatus, previewSettlementMail, runSettlementMail, saveSettlementMailSettings } from "../services/settlement-mail";

// 정산일 아침 8시 공급사 자동 메일 API (/api/settlement-mail) — services/settlement-mail.ts
// - GET  /cron            : Vercel Cron 전용(Authorization: Bearer CRON_SECRET). 매일 한국 오전 8시(vercel.json "0 23 * * *").
// - GET  /admin           : 관리자 — 켜짐/꺼짐 · 보내는 주소 · 오늘 보낼 공급사와 상태 · 최근 실행
// - GET  /admin/preview   : 관리자 — 메일 미리보기(?supplier=이름, 없으면 예시)
// - PUT  /admin/settings  : 관리자 — 자동 메일 켜기·끄기 {enabled}
// - POST /admin/send      : 관리자 — 지금 보내기 {suppliers?, resend?}(아직 안 보낸 곳만, resend는 고른 공급사만 다시)
export const settlementMailRouter = new Hono();

function failure(c: Context, error: unknown) {
  if (error instanceof DatabaseError) {
    const status = [400, 404, 409, 503].includes(error.status) ? error.status as 400 | 404 | 409 | 503 : 502;
    return c.json(apiFailure(status === 503 ? "SERVICE_UNAVAILABLE" : error.code, error.message), status);
  }
  throw error;
}

function sameSecret(given: string, expected: string) {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < given.length; index += 1) diff |= given.charCodeAt(index) ^ expected.charCodeAt(index);
  return diff === 0;
}

const adminName = (c: Context) => {
  const user = c.var.user;
  return user?.username || user?.email || "admin";
};

settlementMailRouter.get("/cron", async (c) => {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return c.json(apiFailure("CRON_NOT_CONFIGURED", "CRON_SECRET이 설정되지 않았습니다."), 503);
  if (!sameSecret(c.req.header("Authorization") ?? "", `Bearer ${secret}`)) {
    return c.json(apiFailure("UNAUTHORIZED", "Unauthorized"), 401);
  }
  try {
    const result = await runSettlementMail({ trigger: "cron" });
    return c.json(apiSuccess({ date: result.date, targets: result.targets, sent: result.sent, failed: result.failed, noEmail: result.noEmail, leftover: result.leftover, off: Boolean(result.off), busy: result.busy }));
  } catch (error) {
    console.error("[settlement-mail] cron failed", error instanceof Error ? error.message : error);
    return failure(c, error);
  }
});

settlementMailRouter.get("/admin", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getSettlementMailStatus()));
  } catch (error) {
    return failure(c, error);
  }
});

settlementMailRouter.get("/admin/preview", adminRoute, async (c) => {
  const supplier = c.req.query("supplier")?.trim() || null;
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await previewSettlementMail(supplier)));
  } catch (error) {
    return failure(c, error);
  }
});

const SettingsSchema = z.object({ enabled: z.boolean() });

settlementMailRouter.put("/admin/settings", adminRoute, async (c) => {
  const parsed = SettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("VALIDATION_ERROR", "켜기·끄기 값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveSettlementMailSettings(parsed.data.enabled, adminName(c))));
  } catch (error) {
    return failure(c, error);
  }
});

const SendSchema = z.object({
  suppliers: z.array(z.string().trim().min(1).max(200)).max(300).optional(),
  resend: z.boolean().optional()
});

settlementMailRouter.post("/admin/send", adminRoute, async (c) => {
  const parsed = SendSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("VALIDATION_ERROR", "보낼 공급사를 확인해 주세요."), 400);
  if (parsed.data.resend && !parsed.data.suppliers?.length) {
    return c.json(apiFailure("VALIDATION_ERROR", "다시 보낼 공급사를 골라 주세요."), 400);
  }
  try {
    const result = await runSettlementMail({ trigger: "admin", by: adminName(c), suppliers: parsed.data.suppliers, resend: parsed.data.resend });
    if (result.busy) return c.json(apiFailure("CONFLICT", result.note ?? "다른 곳에서 정산 메일을 보내는 중이에요."), 409);
    return c.json(apiSuccess(result));
  } catch (error) {
    return failure(c, error);
  }
});
