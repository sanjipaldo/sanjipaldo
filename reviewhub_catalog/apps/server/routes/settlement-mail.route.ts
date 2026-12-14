import { Hono, type Context } from "hono";
import { z } from "zod";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { DatabaseError } from "../_core/db";
import { adminRoute } from "../_core/route-helpers";
import { isDateKey } from "@repo/shared/supplier-portal";
import { downloadProblemPage, settlementDownloadFile, settlementDownloadPage } from "../services/settlement-download";
import { getSettlementMailHistoryItem, listSettlementMailHistory } from "../services/settlement-mail-history";
import { getSettlementMailStatus, previewSettlementMail, runSettlementMail, saveFeeAccount, saveSettlementMailSettings } from "../services/settlement-mail";
import { syncPurchaseReconcile } from "../services/purchase-reconcile";

// 정산일 아침 8시 공급사 자동 메일 API (/api/settlement-mail) — services/settlement-mail.ts
// - GET  /cron            : Vercel Cron 전용(Authorization: Bearer CRON_SECRET). 매일 한국 오전 8시(vercel.json "0 23 * * *").
//                           정산 메일 다음에 통장 출금·받은 세금계산서 가져오기(2026-12-14 services/purchase-reconcile.ts — Vercel 예약 작업을 늘리지 않으려고
//                           같은 시각에 함께, 하나가 실패해도 다른 하나는 함 · 바로빌 홈택스 수집은 새벽 4~6시라 8시면 전날 것까지 들어와 있음)
// - GET  /admin           : 관리자 — 켜짐/꺼짐 · 보내는 주소 · 오늘 보낼 공급사와 상태 · 최근 실행
// - GET  /admin/preview   : 관리자 — 메일 미리보기(?supplier=이름, 없으면 예시 · &mail=fee면 판매 수수료 청구서)
// - PUT  /admin/settings  : 관리자 — 자동 메일 켜기·끄기 {enabled?, feeEnabled?}(feeEnabled = 판매 수수료 청구 메일)
// - PUT  /admin/fee-account : 관리자 — 판매 수수료 입금 계좌 {bankName, accountNumber, accountHolder} 또는 {clear: true}
// - POST /admin/send      : 관리자 — 지금 보내기 {suppliers?, resend?, mail?}(아직 안 보낸 곳만, resend는 고른 공급사만 다시, mail = settlement|fee)
// - GET  /admin/history   : 관리자 — 정산서 발송내역(?from&to=YYYY-MM-DD 보낸 날 · q 검색 · kind=all|settlement|fee · status=all|sent|failed · page · size)
// - GET  /admin/history/:id : 관리자 — 발송내역 한 통(받는 주소 · 금액 내역 · 보낸 메일 그대로) — services/settlement-mail-history.ts
// - GET  /download        : 공급사 — 메일의 '정산서 다운로드 받기'(?t=서명한 링크, 로그인 없음) → PDF·엑셀 고르는 화면 — services/settlement-download.ts
// - GET  /download/file   : 공급사 — 거래명세서 파일(?t&n=정산 기간 순번&format=pdf|xlsx)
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
  // 서버 함수는 60초에 끊김 — 출금 대조 가져오기는 이 요청이 시작한 뒤 55초 안에 끝내고, 정산 메일이 오래 걸려 시간이 모자라면 건너뜀(화면을 열 때 가져옴)
  const requestStarted = Date.now();
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return c.json(apiFailure("CRON_NOT_CONFIGURED", "CRON_SECRET이 설정되지 않았습니다."), 503);
  if (!sameSecret(c.req.header("Authorization") ?? "", `Bearer ${secret}`)) {
    return c.json(apiFailure("UNAUTHORIZED", "Unauthorized"), 401);
  }
  const reconcile = async () => {
    try {
      const state = await syncPurchaseReconcile({ trigger: "cron", deadline: requestStarted + 55_000 });
      return { withdrawals: state.bank?.rows ?? null, invoices: state.invoices?.rows ?? null, autoConfirmed: state.autoConfirmed, bankOk: state.bank?.ok ?? false, invoicesOk: state.invoices?.ok ?? false };
    } catch (error) {
      console.error("[purchase-reconcile] cron failed", error instanceof Error ? error.message : error);
      return { failed: true };
    }
  };
  try {
    const result = await runSettlementMail({ trigger: "cron" });
    const reconciled = await reconcile();
    return c.json(apiSuccess({ date: result.date, targets: result.targets, sent: result.sent, failed: result.failed, noEmail: result.noEmail, leftover: result.leftover, fee: result.fee ?? null, off: Boolean(result.off), busy: result.busy, reconcile: reconciled }));
  } catch (error) {
    console.error("[settlement-mail] cron failed", error instanceof Error ? error.message : error);
    await reconcile();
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
  const kind = c.req.query("mail") === "fee" ? "fee" : "settlement";
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await previewSettlementMail(supplier, undefined, kind)));
  } catch (error) {
    return failure(c, error);
  }
});

const SettingsSchema = z.object({ enabled: z.boolean().optional(), feeEnabled: z.boolean().optional() })
  .refine((value) => value.enabled !== undefined || value.feeEnabled !== undefined);

settlementMailRouter.put("/admin/settings", adminRoute, async (c) => {
  const parsed = SettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("VALIDATION_ERROR", "켜기·끄기 값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveSettlementMailSettings(parsed.data, adminName(c))));
  } catch (error) {
    return failure(c, error);
  }
});

const FeeAccountSchema = z.union([
  z.object({ clear: z.literal(true) }),
  z.object({ bankName: z.string().trim().min(1).max(30), accountNumber: z.string().trim().min(6).max(40), accountHolder: z.string().trim().min(1).max(40) })
]);

// 판매 수수료 입금 계좌((주) 두고홀딩스) — 판매 수수료 청구서에 그대로 적혀 나갑니다. 서버 기록에는 계좌를 남기지 않습니다.
settlementMailRouter.put("/admin/fee-account", adminRoute, async (c) => {
  const parsed = FeeAccountSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("VALIDATION_ERROR", "은행 · 계좌번호 · 예금주를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveFeeAccount("clear" in parsed.data ? null : parsed.data, adminName(c))));
  } catch (error) {
    return failure(c, error);
  }
});

const SendSchema = z.object({
  suppliers: z.array(z.string().trim().min(1).max(200)).max(300).optional(),
  resend: z.boolean().optional(),
  mail: z.enum(["settlement", "fee"]).optional()
});

settlementMailRouter.post("/admin/send", adminRoute, async (c) => {
  const parsed = SendSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("VALIDATION_ERROR", "보낼 공급사를 확인해 주세요."), 400);
  if (parsed.data.resend && !parsed.data.suppliers?.length) {
    return c.json(apiFailure("VALIDATION_ERROR", "다시 보낼 공급사를 골라 주세요."), 400);
  }
  try {
    const result = await runSettlementMail({ trigger: "admin", by: adminName(c), suppliers: parsed.data.suppliers, resend: parsed.data.resend, mail: parsed.data.mail });
    if (result.busy) return c.json(apiFailure("CONFLICT", result.note ?? "다른 곳에서 정산 메일을 보내는 중이에요."), 409);
    return c.json(apiSuccess(result));
  } catch (error) {
    return failure(c, error);
  }
});

// ── 정산서 발송내역(관리자 메뉴 '정산서 발송내역', 2026-12-01) ─────────────────
const HistoryQuery = z.object({
  from: z.string().refine(isDateKey).optional(),
  to: z.string().refine(isDateKey).optional(),
  q: z.string().max(100).optional(),
  kind: z.enum(["all", "settlement", "fee"]).optional(),
  status: z.enum(["all", "sent", "failed"]).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  size: z.coerce.number().int().min(5).max(100).optional()
});

settlementMailRouter.get("/admin/history", adminRoute, async (c) => {
  const raw = Object.fromEntries(Object.entries(c.req.query()).filter(([, value]) => value !== ""));
  const parsed = HistoryQuery.safeParse(raw);
  if (!parsed.success) return c.json(apiFailure("VALIDATION_ERROR", "날짜·검색 조건을 확인해 주세요."), 400);
  if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) {
    return c.json(apiFailure("VALIDATION_ERROR", "시작 날짜가 끝 날짜보다 늦어요."), 400);
  }
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await listSettlementMailHistory(parsed.data)));
  } catch (error) {
    return failure(c, error);
  }
});

settlementMailRouter.get("/admin/history/:id", adminRoute, async (c) => {
  const id = c.req.param("id");
  if (!id || id.length > 80) return c.json(apiFailure("VALIDATION_ERROR", "발송내역을 찾지 못했어요."), 400);
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getSettlementMailHistoryItem(id)));
  } catch (error) {
    return failure(c, error);
  }
});

// ── 공급사 정산서 다운로드(메일 링크 · 로그인 없음) ─────────────────────────
// 서명한 링크(메일에 적힌 공급사 · 정산 기간만)로만 열리고, 열기만 하고 바꾸는 것은 없습니다(메일 앱 링크 검사에도 안전).
// 주소에 링크 열쇠가 들어 있어 저장·검색·다른 사이트로 넘기기(Referer)를 막습니다.
function noStore(c: Context) {
  c.header("Cache-Control", "private, no-store");
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Referrer-Policy", "no-referrer");
}

settlementMailRouter.get("/download", async (c) => {
  noStore(c);
  try {
    const page = await settlementDownloadPage(c.req.query("t"));
    return c.html(page.html, page.status);
  } catch (error) {
    console.error("[settlement-mail] download page failed", error instanceof DatabaseError ? error.code : "error");
    const page = downloadProblemPage("failed");
    return c.html(page.html, page.status);
  }
});

const FileQuery = z.object({ n: z.coerce.number().int().min(0).max(20), format: z.enum(["pdf", "xlsx"]) });

settlementMailRouter.get("/download/file", async (c) => {
  noStore(c);
  const parsed = FileQuery.safeParse({ n: c.req.query("n") ?? "0", format: c.req.query("format") });
  if (!parsed.success) {
    const page = downloadProblemPage("bad");
    return c.html(page.html, page.status);
  }
  try {
    const file = await settlementDownloadFile(c.req.query("t"), parsed.data.n, parsed.data.format);
    if (file.error) {
      const page = downloadProblemPage(file.error);
      return c.html(page.html, page.status);
    }
    return c.body(file.bytes as unknown as ArrayBuffer, 200, {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="${file.fallbackName}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`
    });
  } catch (error) {
    console.error("[settlement-mail] download file failed", error instanceof DatabaseError ? error.code : "error");
    const page = downloadProblemPage("failed");
    return c.html(page.html, page.status);
  }
});
