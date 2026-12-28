// 발주오라 수동 동기화 API(/api/baljuora, 2026-11-22). 자세한 흐름은 services/baljuora-sync.ts 맨 위 설명을 봅니다.
// - /admin/*  : 관리자(로그인) — 상태·변경 목록·설정·작업 만들기/보기/취소·가져오기·이대로 두기
// - /runner/* : 발주오라 관리자 창의 책갈피 스크립트 — 10글자 작업 코드로만 접근(30분 만료, 작업에 든 상품만)
import { Hono, type Context } from "hono";
import { z } from "zod";
import { BALJUORA_RUNNER_HELLO_STATES, BALJUORA_SYNC_FIELDS } from "@repo/shared/baljuora-sync";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { DatabaseError } from "../_core/db";
import { getSellerRefunds, markRefundsSent, markRefundsSentBulk, markRefundsSkipped, refundBulkWorkbook, saveSellerRefundAccount, undoRefundTransfer } from "../services/seller-refunds";
import { adminRoute, publicRoute } from "../_core/route-helpers";
import {
  cancelBaljuoraJob,
  reissueBaljuoraJobCode,
  createBaljuoraJob,
  createDoogoCategoriesFromBaljuora,
  getBaljuoraJob,
  getBaljuoraOverview,
  getBaljuoraProductPrices,
  getBaljuoraReconcile,
  getRunnerBundleImage,
  getRunnerImage,
  ignoreBaljuoraDifferences,
  importBaljuoraSubcategories,
  ingestRunnerResults,
  linkSameNameProducts,
  listBaljuoraChanges,
  listLinkedProducts,
  listBaljuoraJobs,
  getBaljuoraProductOrder,
  pullFromBaljuora,
  recordRunnerHello,
  recordRunnerProgress,
  saveBaljuoraSettings,
  startRunnerJob
} from "../services/baljuora-sync";
import { getAlignOverview, runAlignStep } from "../services/baljuora-align";
import {
  buildFeeInvoiceFile,
  buildHometaxFile,
  getHometaxPreview,
  getHometaxSettings,
  getOfficialDashboard,
  getSalesDashboard,
  listBuyers,
  listDuePayouts,
  listSupplierSettlementRange,
  listSupplierSettlements,
  updateGoodsInvoice,
  markFeeInvoices,
  saveHometaxSettings,
  updateBuyer,
  updateSupplierSettlement,
  updateSupplierSettlementsBulk,
  getSettlementAdjust,
  saveSettlementAdjust,
  issueSupplierStatement,
  cancelSupplierStatement,
  getSettlementLedgerState,
  updateSettlementLedgerMode
} from "../services/baljuora-sales";
import { BUYER_OVERRIDE_FIELDS } from "@repo/shared/baljuora-sales";
import { getSalesAnalysis, getSalesMonthly } from "../services/sales-analysis";
import { SUPPLIER_SETTLEMENT_STATUSES } from "@repo/shared/supplier-portal";
import { BANK_ACCOUNT_LIMITS, invoiceFileName } from "@repo/shared/supplier-invoice";
import { getSupplierInvoice, saveSupplierBankAccount } from "../services/supplier-invoice";
import { buildSupplierInvoicePdf, buildSupplierInvoiceXlsx } from "../services/supplier-invoice-files";
import { catalogRevisionMiddleware } from "../services/catalog-version";
import { cancelCategoryAlign, getCategoryAlignPreview, runCategoryAlignStep } from "../services/baljuora-category-align";
import { listSalesOrders, parseSalesOrderQuery } from "../services/sales-orders";
import { applyDailySync, getDailySyncStatus } from "../services/baljuora-daily";
import { continueAllFromAdmin, continueProductSyncFromAdmin, getOpsSyncStatus, previewProductSync, startAllSync, startOrderSync, startProductSync } from "../services/baljuora-ops-sync";
import { cancelOpsSync, cancelSyncFromRunner, continueFullSyncFromAdmin, EMPTY_FULL_SYNC_STATUS, getFullSyncStatus, previewFullSync, runnerNext, startFullSync } from "../services/baljuora-full-sync";
import { runnerReport } from "../services/baljuora-sync-report";
import { cancelStatementFeeInvoice, getTaxInvoiceDetail, getTaxInvoiceMonth, issueStatementFeeInvoice, issueTaxInvoiceMonth, listTaxInvoiceRecords, revertTaxInvoiceIssued, setTaxInvoiceStatus, taxInvoiceBatchFile } from "../services/tax-invoice-records";
import { sendStatementMail } from "../services/settlement-mail";
import { getBundleOverview } from "../services/baljuora-bundles";
import { startBundlePush, startBundleRead } from "../services/baljuora-bundle-jobs";
import { getBaljuoraSyncTimes, recordBaljuoraPull } from "../services/baljuora-sync-times";
import { BAROBILL_PAGES } from "@repo/shared/barobill";
import { getBarobillPageUrl, getBarobillStatus, saveBarobillSettings } from "../services/barobill";
import { barobillDocUrl, cancelBarobillDoc, checkBarobillDocs, issueBarobillModify, issueWithBarobill, listBarobillDocs, previewBarobillIssue, previewBarobillModify } from "../services/barobill-issue";
import { listGoodsInvoiceReceipts } from "../services/goods-invoice-receipts";
import { decideWithdrawal, getPurchaseReconcile, getReconcileBarobillUrl, syncPurchaseReconcile, undoReconcileDecision } from "../services/purchase-reconcile";
import { RECONCILE_DECISION_KINDS } from "@repo/shared/purchase-reconcile";
import { RECONCILE_IMPORT_MAX_BYTES, RECONCILE_IMPORT_MAX_FILES } from "@repo/shared/reconcile-import";
import { importReconcileFiles, listReconcileImports, removeReconcileImport } from "../services/reconcile-import";
import { getSellerSettlementCheck } from "../services/seller-settlement";
import { BANK_LOG_MEMO_MAX } from "@repo/shared/bank-account-log";
import { getBankAccountBarobillUrl, getBankAccountLog, saveBankLogMemo } from "../services/bank-account-log";

export const baljuoraRouter = new Hono();
// 관리자 저장·책갈피 결과가 성공하면 공개 단가표 "바뀜 표시"를 새로 적습니다(services/catalog-version.ts).
baljuoraRouter.use("/admin/*", catalogRevisionMiddleware);
baljuoraRouter.use("/runner/:code/results", catalogRevisionMiddleware);

function errorResponse(c: Context, error: unknown) {
  if (error instanceof DatabaseError) {
    const status = [400, 403, 404, 409, 503].includes(error.status) ? error.status as 400 | 403 | 404 | 409 | 503 : 502;
    return c.json(apiFailure(status === 503 ? "SERVICE_UNAVAILABLE" : error.code, error.message), status);
  }
  throw error;
}

const FieldSchema = z.enum(BALJUORA_SYNC_FIELDS as [string, ...string[]]);
const ProductIdsSchema = z.array(z.string().trim().min(1).max(120)).max(2000);

// ─── 관리자 ───────────────────────────────────────────────────────────────────

baljuoraRouter.get("/admin/overview", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getBaljuoraOverview()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/changes", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listBaljuoraChanges()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 상품 수정 창: 마지막 비교·동기화 때 읽은 발주오라 가격(공급가·황금농부 그룹 공급가·매입원가)
// 동기화 화면 'DB센터 ↔ 발주오라 상품 수 맞춰 보기'(2026-11-27): 양쪽 전체·판매중·품절·노출 수와 차이 원인(마지막 비교 기준)
baljuoraRouter.get("/admin/reconcile", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getBaljuoraReconcile()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발주오라와 똑같이 맞추기(2026-11-27 관리자 요청 "발주오라 2,998개 전체를 DB센터로 — 판매중·품절·미노출·전체 수를 똑같이"):
// 할 일 수·마지막 결과(GET), 한 번 부를 때 40초씩 이어서 맞춤(POST, 화면이 done이 될 때까지 되풀이). 발주오라는 바꾸지 않습니다.
baljuoraRouter.get("/admin/align", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getAlignOverview()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/align/run", adminRoute, async (c) => {
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await runAlignStep({ budgetMs: 40_000, by: user?.username || user?.email || "admin", trigger: "admin" })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 상품 리스트 '발주오라 번호'(2026-11-27 관리자 요청 "줄 앞 숫자를 발주오라처럼"): DB센터 상품 id를 발주오라 상품 리스트 순서(등록일시 최신순)로.
// 화면이 지금 목록(검색·거르기 뒤) 안에서 (상품 수 − 순서)로 번호를 붙입니다. 읽기만 합니다.
baljuoraRouter.get("/admin/product-order", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getBaljuoraProductOrder()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 동기화 화면 '연결된 상품' 카드 팝업(2026-11-27): 연결된 상품을 20개씩(검색·다른 칸 있음/같음 거르기)
baljuoraRouter.get("/admin/linked", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listLinkedProducts({ page: Number(c.req.query("page") || 1), size: Number(c.req.query("size") || 20), q: c.req.query("q") ?? null, filter: c.req.query("filter") ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/products/:productId", adminRoute, async (c) => {
  const productId = c.req.param("productId").trim();
  if (!productId || productId.length > 120) return c.json(apiFailure("INVALID_INPUT", "상품 id를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await getBaljuoraProductPrices(productId)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.put("/admin/settings", adminRoute, async (c) => {
  const parsed = z.object({
    merchantSlug: z.string().trim().min(1).max(60).optional(),
    groupKeyword: z.string().trim().min(1).max(60).optional(),
    categoryMap: z.record(z.string().max(120), z.string().max(120)).optional(),
    shippingPolicyMap: z.record(z.string().max(120), z.string().max(120)).optional(),
    baljuoraCategoryMap: z.record(z.string().max(120), z.string().max(120)).optional(),
    subcategoryMap: z.record(z.string().max(120), z.string().max(120)).optional(),
    categoryTreeExclude: z.array(z.string().trim().min(1).max(50)).max(10).optional(),
    templateCode: z.string().trim().max(80).nullable().optional(),
    salesOnCompare: z.boolean().optional(),
    salesMonths: z.number().int().min(1).max(12).optional(),
    dailyRegisterNew: z.boolean().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "동기화 설정 값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ settings: await saveBaljuoraSettings(parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/jobs", adminRoute, async (c) => {
  const parsed = z.discriminatedUnion("type", [
    // sales: 비교 때 판매·매출처도 함께 읽을지(없으면 동기화 설정을 따름) · suppliers: 발주오라 매입처 목록도 읽어 DB센터 공급사 관리에 없는 곳을 등록(판매도 함께)
    z.object({ type: z.literal("compare"), sales: z.boolean().optional(), daily: z.boolean().optional(), suppliers: z.boolean().optional() }),
    // 판매·매출처만 읽기(이번 달 포함 최근 months개월 — 매출 분석의 작년 대비를 위해 24개월까지, 2026-12-07)
    z.object({ type: z.literal("sales"), months: z.number().int().min(1).max(24).optional() }),
    z.object({
      type: z.literal("push"),
      productIds: ProductIdsSchema,
      fieldsByProduct: z.record(z.string().max(120), z.array(FieldSchema).max(BALJUORA_SYNC_FIELDS.length)).optional(),
      // true: 상품이 없어도 DB센터 → 발주오라 상품 카테고리 맞추기(추가·이름 바꾸기)만 보냄
      categoryTree: z.boolean().optional()
    })
  ]).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || (parsed.data.type === "push" && parsed.data.productIds.length === 0 && !parsed.data.categoryTree)) return c.json(apiFailure("INVALID_INPUT", "동기화할 상품을 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    const input = parsed.data.type === "compare"
      ? { type: "compare" as const, sales: parsed.data.sales, daily: parsed.data.daily, suppliers: parsed.data.suppliers }
      : parsed.data.type === "sales"
        ? { type: "sales" as const, months: parsed.data.months }
        : { type: "push" as const, productIds: parsed.data.productIds, fieldsByProduct: parsed.data.fieldsByProduct as Record<string, Array<(typeof BALJUORA_SYNC_FIELDS)[number]>> | undefined, categoryTree: parsed.data.categoryTree };
    return c.json(apiSuccess(await createBaljuoraJob(input, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 아침 동기화(운영 홈 '발주오라 → DB센터 동기화', 2026-11-26): 상태(마지막 동기화 시각·지금 작업) · 시작(판매·주문·매출처 포함 비교 작업) · 반영(25개씩)
baljuoraRouter.get("/admin/daily", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getDailySyncStatus()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/daily/start", adminRoute, async (c) => {
  try {
    const status = await getDailySyncStatus();
    if (status.job && status.job.status === "running") return c.json(apiFailure("CONFLICT", "발주오라 창에서 이미 읽는 중이에요. 끝나면 DB센터에 이어서 반영해요."), 409);
    const user = c.var.currentUser;
    return c.json(apiSuccess(await createBaljuoraJob({ type: "compare", daily: true }, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/daily/apply", adminRoute, async (c) => {
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await applyDailySync(user?.username || user?.email || "아침 동기화")));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 운영 홈 동기화 버튼 2개(2026-11-27): 상태(버튼 밑 마지막 동기화·진행·최근 7일 주문 현황) · 주문 동기화 시작 ·
// 상품 동기화 미리보기(보낼 것 수)·시작(비교 → 책갈피가 이어서 보내기)·이어서 보내기(책갈피가 이어 가지 못했을 때)
baljuoraRouter.get("/admin/ops-sync", adminRoute, async (c) => {
  try {
    const base = await getOpsSyncStatus();
    // 전체 동기화(2026-11-30) 상태도 함께 — 동기화 표가 없으면(운영 배포 전) 빈 상태
    const full = base.ready ? await getFullSyncStatus().catch(() => EMPTY_FULL_SYNC_STATUS) : EMPTY_FULL_SYNC_STATUS;
    return c.json(apiSuccess({ ...base, full }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/ops-sync/orders/start", adminRoute, async (c) => {
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await startOrderSync(user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/ops-sync/products/preview", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await previewProductSync()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// fields·visibleSkip(2026-12-02 발주오라 동기화 화면 'DB센터 → 발주오라' + 고른 칸): 고른 칸만 DB센터 값으로 · 도매몰 노출을 맞추지 않을 상품
const ProductSyncOptionsSchema = z.object({
  updates: z.boolean(),
  creates: z.boolean(),
  hides: z.boolean(),
  categories: z.boolean(),
  bundles: z.boolean(),
  fields: z.array(FieldSchema).max(BALJUORA_SYNC_FIELDS.length).nullable(),
  visibleSkip: z.array(z.string().trim().min(1).max(120)).max(5000).nullable()
}).partial();

baljuoraRouter.post("/admin/ops-sync/products/start", adminRoute, async (c) => {
  const parsed = z.object({ options: ProductSyncOptionsSchema.optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "보낼 것을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    // fields는 FieldSchema(발주오라 동기화 칸 이름)로 검사했어요.
    return c.json(apiSuccess(await startProductSync((parsed.data.options ?? null) as Parameters<typeof startProductSync>[0], user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/ops-sync/products/continue", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await continueProductSyncFromAdmin()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 옵션 묶음 관리 '발주오라 묶음상품'(2026-11-30): 비교(저장한 묶음·자동 묶음 ↔ 발주오라 묶음상품) · 읽기 작업 · 묶음만 보내기 작업
baljuoraRouter.get("/admin/bundles", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getBundleOverview()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/bundles/read", adminRoute, async (c) => {
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await startBundleRead(user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

const GroupIdsSchema = z.array(z.string().trim().min(1).max(120)).max(2000);
baljuoraRouter.post("/admin/bundles/push", adminRoute, async (c) => {
  const parsed = z.object({ groupIds: GroupIdsSchema.optional(), adopt: GroupIdsSchema.optional(), create: GroupIdsSchema.optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "보낼 묶음을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await startBundlePush(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 운영 홈 '전체 동기화'(2026-11-30): 할 일 미리보기(고른 방향에 따라 수가 바뀜) · 시작(비교 + 주문·매출처·매입처 → 책갈피가 반영·보내기까지 이어 감) ·
// 이어서 맞추기(책갈피가 이어 가지 못했을 때 — 반영이 끝날 때까지 화면이 되풀이해 부르고, 끝나면 보내기 작업 코드)
const FullSyncOptionsSchema = z.object({ initial: z.enum(["keep", "doogo", "baljuora"]), importVisibility: z.enum(["baljuora", "hidden"]) }).partial();

baljuoraRouter.get("/admin/ops-sync/full/preview", adminRoute, async (c) => {
  const parsed = FullSyncOptionsSchema.safeParse({ initial: c.req.query("initial") || undefined, importVisibility: c.req.query("importVisibility") || undefined });
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "고른 방향을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await previewFullSync(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/ops-sync/full/start", adminRoute, async (c) => {
  const parsed = z.object({ options: FullSyncOptionsSchema.optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "고른 방향을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await startFullSync(parsed.data.options ?? null, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/ops-sync/full/continue", adminRoute, async (c) => {
  // applyOnly(2026-12-05): 발주오라 창이 멈췄을 때 운영 홈이 DB센터 반영만 저절로 이어 함(보내기 작업은 만들지 않음)
  const body = await c.req.json().catch(() => null) as { applyOnly?: unknown } | null;
  try {
    return c.json(apiSuccess(await continueFullSyncFromAdmin({ applyOnly: body?.applyOnly === true })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 운영 홈 '동기화 취소'(2026-12-05 관리자 요청): 주문·상품·전체 동기화를 어느 단계에서든(기다림·읽기·DB센터 반영·이어 가기·보내기) 멈춥니다.
// 이미 끝났으면 409, 이미 취소했으면 already. 공개 단가표 바뀜 표시는 올리지 않음(반영 중 취소면 반영한 만큼 서버가 직접 올림).
baljuoraRouter.post("/admin/ops-sync/cancel", adminRoute, async (c) => {
  const parsed = z.object({ kind: z.enum(["orders", "products", "full"]) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "취소할 동기화(주문·상품·전체)를 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await cancelOpsSync(parsed.data.kind, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// '주문 → 상품' 이어 하기(2026-11-30 같은 날 다른 작업 세션이 만든 첫 전체 동기화 — 운영 홈 버튼은 위 양방향 전체 동기화를 씀, API만 남김):
// 주문 동기화(발주오라 → DB센터) → 같은 창에서 상품 동기화(DB센터 → 발주오라). options = 상품 동기화에서 보낼 것.
baljuoraRouter.post("/admin/ops-sync/all/start", adminRoute, async (c) => {
  const parsed = z.object({ options: ProductSyncOptionsSchema.optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "보낼 것을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await startAllSync((parsed.data.options ?? null) as Parameters<typeof startAllSync>[0], user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 위 이어 하기의 주문 동기화는 끝났는데 책갈피가 상품 동기화로 이어 가지 못했을 때(창을 닫음 등): 상품 동기화 작업을 만들어 발주오라 창을 다시 엽니다.
baljuoraRouter.post("/admin/ops-sync/all/continue", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await continueAllFromAdmin()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/jobs", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ jobs: await listBaljuoraJobs(Number(c.req.query("limit") || 15)) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/jobs/:id", adminRoute, async (c) => {
  try {
    // ?light=1: 진행 중 2초마다 확인할 때(진행·요약만)
    return c.json(apiSuccess({ job: await getBaljuoraJob(c.req.param("id"), { light: c.req.query("light") === "1" }) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 작업 코드 다시 받기(기다리는 작업만): DB센터 화면을 새로 열어 코드가 안 보일 때
baljuoraRouter.post("/admin/jobs/:id/code", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await reissueBaljuoraJobCode(c.req.param("id"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/jobs/:id/cancel", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ job: await cancelBaljuoraJob(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/pull", adminRoute, async (c) => {
  const parsed = z.object({
    productIds: ProductIdsSchema.max(500).optional(),
    baljuoraIds: z.array(z.string().trim().min(1).max(80)).max(500).optional(),
    fields: z.array(FieldSchema).max(BALJUORA_SYNC_FIELDS.length).optional(),
    // '가져올 변경' 탭: 발주오라에서 바뀐 칸만. 없으면 '발주오라 기준 맞추기'(다른 칸 전부, fields로 고름)
    onlyPulled: z.boolean().optional(),
    // '상품 수 맞춰 보기'에서 발주오라에만 있는 상품을 한꺼번에 가져올 때: 진열순서 맨 뒤로
    placeAtEnd: z.boolean().optional()
  }).refine((value) => (value.productIds?.length ?? 0) + (value.baljuoraIds?.length ?? 0) > 0)
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "가져올 상품을 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await pullFromBaljuora(parsed.data as never, user?.username || user?.email || "admin")));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// '동기화' 칸 머리의 마지막 동기화 시각(2026-12-02). POST pull = 동기화 칸이 발주오라 → DB센터 반영을 마쳤음(바꿀 것이 없었던 회차도 —
// 상품을 맞춘 때는 /admin/pull이 이미 적음). 공개 단가표와 상관없는 기록이라 바뀜 표시를 올리지 않습니다(catalog-version.ts).
baljuoraRouter.get("/admin/sync-times", adminRoute, async (c) => c.json(apiSuccess(await getBaljuoraSyncTimes())));
baljuoraRouter.post("/admin/sync-times/pull", adminRoute, async (c) => {
  await recordBaljuoraPull("simple");
  return c.json(apiSuccess(await getBaljuoraSyncTimes()));
});

// 카테고리 맞추기: 연결되지 않은 발주오라 카테고리를 DB센터에 같은 이름으로 만들고 연결합니다(발주오라는 바꾸지 않음).
baljuoraRouter.post("/admin/categories/from-baljuora", adminRoute, async (c) => {
  const parsed = z.object({
    baljuoraCategoryIds: z.array(z.string().trim().min(1).max(80)).min(1).max(100),
    shippingType: z.enum(["domestic", "overseas"])
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "만들 발주오라 카테고리를 골라 주세요."), 400);
  try {
    return c.json(apiSuccess(await createDoogoCategoriesFromBaljuora(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 카테고리 트리 맞추기: 발주오라 2차 카테고리를 DB센터 2차 카테고리로 가져와 연결합니다(브랜드별 제외, 발주오라는 바꾸지 않음).
baljuoraRouter.post("/admin/categories/import-subcategories", adminRoute, async (c) => {
  const parsed = z.object({ baljuoraIds: z.array(z.string().trim().min(1).max(80)).max(300).optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "가져올 발주오라 카테고리를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await importBaljuoraSubcategories(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발주오라 카테고리와 똑같이 맞추기(2026-11-30, 발주오라 → DB센터): 미리보기(읽기만) · 맞추기(끝날 때까지 화면이 이어 부름) · 멈추기.
// 마지막 비교 때 읽은 발주오라 카테고리 트리(브랜드별 포함)를 DB센터에 만들고 연결 상품의 카테고리(여러 개)를 발주오라와 같게 합니다.
baljuoraRouter.get("/admin/categories/align", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getCategoryAlignPreview()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/categories/align/run", adminRoute, async (c) => {
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await runCategoryAlignStep({ budgetMs: 40_000, by: user?.username || user?.email || "admin" })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/categories/align/cancel", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await cancelCategoryAlign()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 같은 상품으로 연결(2026-11-27): 신규 등록 상품을 이름이 같은 발주오라 상품과 잇습니다(상품코드를 발주오라 코드로, 숨김 중복 상품은 삭제).
baljuoraRouter.post("/admin/link-same-name", adminRoute, async (c) => {
  const parsed = z.object({ productIds: ProductIdsSchema.min(1).max(100) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "연결할 상품을 골라 주세요."), 400);
  try {
    return c.json(apiSuccess(await linkSameNameProducts(parsed.data.productIds)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/ignore", adminRoute, async (c) => {
  const parsed = z.object({ productIds: ProductIdsSchema.min(1), fields: z.array(FieldSchema).max(BALJUORA_SYNC_FIELDS.length).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "상품을 골라 주세요."), 400);
  try {
    return c.json(apiSuccess(await ignoreBaljuoraDifferences(parsed.data.productIds, parsed.data.fields as never)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// ─── 판매·매출처·홈택스·공급사 정산(migration 036) ─────────────────────────────

const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

// 판매 현황: from~to(주문일) 합계·일별·상품/공급사/카테고리/매출처 순위, 오늘 판매
baljuoraRouter.get("/admin/sales/summary", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getSalesDashboard({ from: c.req.query("from") ?? null, to: c.req.query("to") ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 매출 분석(2026-12-07 관리자 요청 "월별·일별·지정 기간별로 작년 대비·전월 대비 성장하는지 · 상품·공급사·가격 방향을 잡는 데이터"):
// 일·주·월 묶음 결제·환불·순매출과 바로 앞 기간·작년 같은 기간 비교, 방향 잡기 지표. lite=1이면 날짜별 금액만(운영 홈 '일별 매출 현황'). 읽기만 합니다.
baljuoraRouter.get("/admin/sales/analysis", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getSalesAnalysis({ unit: c.req.query("unit") ?? null, from: c.req.query("from") ?? null, to: c.req.query("to") ?? null, lite: c.req.query("lite") === "1" })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 판매 현황 '월별 매출'(2026-12-28): 고른 해 1~12월 순매출 · 전월 · 작년 같은 달(지금 달은 같은 날짜만큼). 관리자만 · 읽기만 합니다.
baljuoraRouter.get("/admin/sales/monthly", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getSalesMonthly({ year: c.req.query("year") ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발주오라 대시보드 숫자(2026-11-27 관리자 요청 "주문 동기화를 누르면 대시보드의 최근 7일 주문 현황·기간별 매출·매출처 TOP 5·상품별 매출까지 똑같이"):
// 마지막 주문 동기화 때 책갈피가 읽은 발주오라 숫자 + 같은 기준으로 계산한 DB센터 숫자(맞는지 칸마다 비교). 읽기만 합니다.
baljuoraRouter.get("/admin/sales/official", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getOfficialDashboard()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 최근 주문 목록(2026-11-29 관리자 요청 "최근 7일간 주문 현황 버튼을 누르면 어떤 상품이 어떻게, 누구한테 배송되고 있는지 날짜·상품을 탭으로"):
// 주문 동기화로 받은 주문 상품 줄을 상태 탭·검색·쪽 나누기로. 받는 사람 정보·송장은 저장하지 않아 매출처(주문한 셀러)까지만. 읽기만 합니다.
baljuoraRouter.get("/admin/sales/orders", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    const query = parseSalesOrderQuery({ status: c.req.query("status"), from: c.req.query("from"), to: c.req.query("to"), since: c.req.query("since"), q: c.req.query("q"), page: c.req.query("page"), size: c.req.query("size") });
    return c.json(apiSuccess(await listSalesOrders(query)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/buyers", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listBuyers({ search: c.req.query("search") ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 매출처: 세금계산서용 칸 고치기(발주오라는 바꾸지 않음)·메모
baljuoraRouter.put("/admin/buyers/:id", adminRoute, async (c) => {
  const overrideShape = Object.fromEntries(BUYER_OVERRIDE_FIELDS.map((field) => [field, z.string().max(200).nullable().optional()]));
  const parsed = z.object({
    overrides: z.object(overrideShape).nullable().optional(),
    memo: z.string().max(500).nullable().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "매출처 정보를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await updateBuyer(c.req.param("id"), parsed.data as { overrides?: Record<string, string | null> | null; memo?: string | null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/hometax/settings", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ settings: await getHometaxSettings() }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.put("/admin/hometax/settings", adminRoute, async (c) => {
  const parsed = z.object({
    supplier: z.object({
      businessNumber: z.string().max(20).optional(),
      branchNumber: z.string().max(10).optional(),
      companyName: z.string().max(100).optional(),
      ceoName: z.string().max(60).optional(),
      address: z.string().max(200).optional(),
      businessType: z.string().max(80).optional(),
      businessItem: z.string().max(120).optional(),
      email: z.string().max(80).optional()
    }).optional(),
    vatIncluded: z.boolean().optional(),
    receiptType: z.enum(["01", "02"]).optional(),
    includeShipping: z.boolean().optional(),
    // 판매 수수료 세금계산서(두고푸드 → 공급사): 수수료에 부가세 포함(기본) / 별도
    commissionVatIncluded: z.boolean().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "홈택스 설정 값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ settings: await saveHometaxSettings(parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 홈택스 신고 미리보기: 그 달 매출처별 세금계산서(과세)·계산서(면세) 목록과 빠진 매출처
baljuoraRouter.get("/admin/hometax", adminRoute, async (c) => {
  const month = MonthSchema.safeParse(c.req.query("month"));
  if (!month.success) return c.json(apiFailure("INVALID_INPUT", "신고할 달을 골라 주세요."), 400);
  try {
    return c.json(apiSuccess(await getHometaxPreview(month.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 홈택스 일괄발급 엑셀(양식과 같은 칸, 100건씩 나눔)
baljuoraRouter.get("/admin/hometax/file", adminRoute, async (c) => {
  const month = MonthSchema.safeParse(c.req.query("month"));
  const kind = z.enum(["taxable", "exempt"]).safeParse(c.req.query("kind"));
  if (!month.success || !kind.success) return c.json(apiFailure("INVALID_INPUT", "달과 종류(세금계산서/계산서)를 골라 주세요."), 400);
  try {
    const file = await buildHometaxFile(month.data, kind.data, Number(c.req.query("part") || 1));
    return c.body(file.bytes, 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "Cache-Control": "no-store"
    });
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 여러 공급사 상태를 한 번에(판매 수수료 "한 번에 청구하기" 등)
baljuoraRouter.put("/admin/settlements/bulk", adminRoute, async (c) => {
  const parsed = z.object({
    kind: z.enum(["weekly", "monthly", "daily", "fee"]),
    period: z.string().trim().max(10),
    status: z.enum(SUPPLIER_SETTLEMENT_STATUSES as [string, ...string[]]),
    supplierNames: z.array(z.string().trim().min(1).max(120)).min(1).max(300)
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "바꿀 공급사와 상태를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await updateSupplierSettlementsBulk({ ...parsed.data, status: parsed.data.status as (typeof SUPPLIER_SETTLEMENT_STATUSES)[number] }, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 판매 수수료 세금계산서(두고푸드 → 공급사) 홈택스 일괄발급 엑셀. supplier를 주지 않으면 입금 확인 + 발행 전 공급사
baljuoraRouter.get("/admin/settlements/fee-invoice-file", adminRoute, async (c) => {
  const month = MonthSchema.safeParse(c.req.query("month"));
  if (!month.success) return c.json(apiFailure("INVALID_INPUT", "세금계산서를 낼 달을 골라 주세요."), 400);
  try {
    const names = (c.req.queries("supplier") ?? []).map((name) => name.trim()).filter(Boolean).slice(0, 300);
    const file = await buildFeeInvoiceFile(month.data, names.length > 0 ? names : null);
    return c.body(file.bytes, 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "X-Doogo-Invoice-Suppliers": encodeURIComponent(JSON.stringify(file.suppliers)),
      "Cache-Control": "no-store"
    });
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 홈택스에서 발행한 뒤 "발행 완료로 표시"(issued false = 되돌리기)
baljuoraRouter.post("/admin/settlements/fee-invoices", adminRoute, async (c) => {
  const parsed = z.object({
    month: MonthSchema,
    supplierNames: z.array(z.string().trim().min(1).max(120)).min(1).max(300),
    issued: z.boolean()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "달과 공급사를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await markFeeInvoices(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// ─── 세금계산서 메뉴(2026-12-05, 공급사·입점 > 세금계산서 — 위에 매출처·매입처, 원클릭 발행, 기록, 몇 월부터 몇 월까지) ─────────
// 매출처 = 셀러에게 보내는 세금계산서(과세)·계산서(면세), 매입처 = 공급사에게 보내는 판매 수수료 세금계산서. 발행은 바로빌(/tax-invoices/barobill/…,
// 2026-12-10 "클로브는 전부 삭제 — 바로빌 하나만") · 바로빌이 막힐 때만 홈택스 일괄발급 엑셀(/tax-invoices/issue). 공개 단가표 바뀜 표시는 올리지 않습니다(catalog-version).
baljuoraRouter.get("/admin/tax-invoices/month", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getTaxInvoiceMonth(c.req.query("side"), c.req.query("month"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 고른 것만(targets — 체크·단건). partnerKey는 다듬지 않음(기록·계산의 열쇠와 글자 그대로 맞춰야 함).
// to = 매출처 기간 발행의 끝날(2026-12-10 — 시작은 서버가 그 달에서 아직 발행하지 않은 첫날로 정함) · recordId = 되돌릴 기간 한 장
const TaxTargetSchema = z.object({
  kind: z.enum(["taxable", "exempt", "commission"]),
  partnerKey: z.string().min(1).max(200),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  recordId: z.string().trim().min(1).max(80).nullable().optional()
});
baljuoraRouter.post("/admin/tax-invoices/issue", adminRoute, async (c) => {
  const parsed = z.object({
    side: z.enum(["sales", "purchase"]),
    month: MonthSchema,
    targets: z.array(TaxTargetSchema).max(500).optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "매출처·매입처와 달, 고른 세금계산서를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await issueTaxInvoiceMonth(parsed.data.side, parsed.data.month, user?.username || user?.email || null, {
      targets: parsed.data.targets ?? null
    })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 거래처 팝업: 날짜별 판매·금액 계산·세금계산서 양식 미리보기(?side&month&partner=거래처 열쇠)
baljuoraRouter.get("/admin/tax-invoices/detail", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getTaxInvoiceDetail(c.req.query("side"), c.req.query("month"), c.req.query("partner"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/tax-invoices/file", adminRoute, async (c) => {
  const batch = z.string().uuid().safeParse(c.req.query("batch"));
  if (!batch.success) return c.json(apiFailure("INVALID_INPUT", "엑셀 묶음을 확인해 주세요."), 400);
  try {
    const file = await taxInvoiceBatchFile(batch.data, c.req.query("kind"), Number(c.req.query("part") ?? 1));
    return c.body(file.bytes, 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "Cache-Control": "no-store"
    });
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/status", adminRoute, async (c) => {
  const parsed = z.object({
    ids: z.array(z.string().trim().min(1).max(80)).min(1).max(500),
    status: z.enum(["prepared", "issued", "cancelled"]),
    issuedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    approvalNumber: z.string().trim().max(40).nullable().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "바꿀 세금계산서와 상태를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await setTaxInvoiceStatus(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발행 완료 되돌리기(2026-12-06 관리자 요청 "실수로 발행완료를 누르면 다시 발행할 수 없다 — 돌릴 수 있게"): 이번 달 발행 칸의 줄(거래처·종류)로.
// 기록이 발행 완료면 발행 전으로(recordId를 주면 그 기간 한 장만), 공급사 정산 화면에서만 표시한 판매 수수료는 그 표시를 지움. DB센터 표시만 바꿈.
baljuoraRouter.post("/admin/tax-invoices/revert", adminRoute, async (c) => {
  const parsed = z.object({
    side: z.enum(["sales", "purchase"]),
    month: MonthSchema,
    targets: z.array(TaxTargetSchema).min(1).max(500)
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "되돌릴 세금계산서(매출처·매입처, 달, 거래처)를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await revertTaxInvoiceIssued(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 바로빌 연결(2026-12-10 관리자 요청 "세금계산서 발행을 하면 자동으로 바로빌을 연동해서 나갈 수 있게" — 1단계 연결):
// 상태(읽기만 · ?refresh=1이면 1분 기억 없이 바로빌에 다시 물음) · 설정(바로빌 아이디·담당자·시험 발행 받는 메일 — 비밀 값 없음) ·
// 바로빌 화면 주소(공동인증서 등록·충전 등, 60초 안에 열어야 함). 연동인증키는 서버 환경 변수(BAROBILL_CERT_KEY)에만 있고 응답에 넣지 않습니다.
baljuoraRouter.get("/admin/tax-invoices/barobill", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getBarobillStatus({ refresh: c.req.query("refresh") === "1" })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.put("/admin/tax-invoices/barobill/settings", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return c.json(apiFailure("INVALID_INPUT", "바로빌 설정을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    await saveBarobillSettings(body, user?.username || user?.email || null);
    return c.json(apiSuccess(await getBarobillStatus()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/barobill/url", adminRoute, async (c) => {
  const parsed = z.object({ page: z.enum(BAROBILL_PAGES) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "열 바로빌 화면을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await getBarobillPageUrl(parsed.data.page)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 바로빌 발행(2026-12-10 — services/barobill-issue.ts): 매출처 세금계산서(과세)·계산서(면세)(기간 발행 to 포함) · 매입처 판매 수수료 세금계산서.
// 발행 전 확인(미리보기 — 바로빌에 묻지 않음) · 발행(한 번에 20초까지 · 나머지는 remaining) · 발행 내역 · 상태 새로 확인(국세청 전송·승인번호) ·
// 발행 취소(국세청 전송 전만) · 바로빌에서 보기(60초 주소). 시험 서버(BAROBILL_ENV=test)는 세금계산서 기록을 바꾸지 않고, 받는 사람 메일을 '시험 발행 받는 메일'로 바꿔 보냅니다.
const BarobillTargetsSchema = z.array(z.object({
  kind: z.enum(["taxable", "exempt", "commission"]),
  partnerKey: z.string().min(1).max(200),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
})).min(1).max(200);
const BarobillDocSchema = z.object({ side: z.enum(["sales", "purchase"]), month: MonthSchema, mgtKey: z.string().regex(/^[0-9A-Za-z]{1,24}$/) });
const actor = (c: Context) => {
  const user = c.var.currentUser;
  return user?.username || user?.email || null;
};

baljuoraRouter.post("/admin/tax-invoices/barobill/preview", adminRoute, async (c) => {
  const parsed = z.object({ side: z.enum(["sales", "purchase"]), month: MonthSchema, targets: BarobillTargetsSchema }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "바로빌로 발행할 세금계산서(매출처, 달, 거래처)를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await previewBarobillIssue(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/barobill/issue", adminRoute, async (c) => {
  const parsed = z.object({
    side: z.enum(["sales", "purchase"]),
    month: MonthSchema,
    targets: BarobillTargetsSchema,
    force: z.boolean().optional(),
    batchId: z.string().uuid().nullable().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "바로빌로 발행할 세금계산서(매출처, 달, 거래처)를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await issueWithBarobill(parsed.data, actor(c))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/tax-invoices/barobill/docs", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listBarobillDocs(c.req.query("side"), c.req.query("month"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/barobill/check", adminRoute, async (c) => {
  const parsed = z.object({ side: z.enum(["sales", "purchase"]), month: MonthSchema }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "매출처와 달을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await checkBarobillDocs(parsed.data, actor(c))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/barobill/cancel", adminRoute, async (c) => {
  const parsed = BarobillDocSchema.extend({ memo: z.string().max(200).nullable().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "취소할 바로빌 발행을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await cancelBarobillDoc(parsed.data, actor(c))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 수정세금계산서(2026-12-11): 국세청 전송이 끝난 바로빌 발행만 — 확인 창(미리보기) → 발행(착오·정정은 2장)
const BarobillModifySchema = BarobillDocSchema.extend({
  code: z.enum(["1", "2", "3", "4", "6"]),
  amount: z.number().int().min(-100_000_000_000).max(100_000_000_000).nullable().optional(),
  writeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
});

baljuoraRouter.post("/admin/tax-invoices/barobill/modify/preview", adminRoute, async (c) => {
  const parsed = BarobillModifySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "수정할 세금계산서와 수정 사유를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await previewBarobillModify(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/barobill/modify", adminRoute, async (c) => {
  const parsed = BarobillModifySchema.extend({ force: z.boolean().optional(), batchId: z.string().uuid().nullable().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "수정할 세금계산서와 수정 사유를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await issueBarobillModify(parsed.data, actor(c))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/barobill/doc-url", adminRoute, async (c) => {
  const parsed = BarobillDocSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "열 바로빌 발행을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await barobillDocUrl(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 물품 대금 세금계산서 받기(2026-12-10, 매입처 탭 — 그 달에 보낸 판매 대금마다 공급사가 우리에게 세금계산서를 냈는지, 읽기만).
// '발행 확인'·'되돌리기'는 공급사 정산과 같은 PUT /admin/settlements/goods-invoice
baljuoraRouter.get("/admin/tax-invoices/goods", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listGoodsInvoiceReceipts(c.req.query("month"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서 대조(2026-12-14 — services/purchase-reconcile.ts, 매입처 탭 '출금 대조' 칸).
// 그 달·모든 달(month=all) 대조(읽기만 — 목록은 supplier=그 공급사만 · list=unknown|ignored 그 출금만, 2026-12-15 한 표 화면) · 바로빌에서 지금 가져오기(통장 출금 · 홈택스 매입 세금계산서 — 운영 서버면 짝지어진 지급의 '발행 확인'을 저절로) ·
// 출금마다 '공급사 지급 아님' · '이 공급사' · 원래대로(+ 같은 받는 분은 다음부터도) · 바로빌 화면(계좌 등록 · 홈택스 매입 조회 신청, 60초 안에 열기).
baljuoraRouter.get("/admin/tax-invoices/reconcile", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getPurchaseReconcile(c.req.query("month"), { supplier: c.req.query("supplier"), list: c.req.query("list") })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/reconcile/sync", adminRoute, async (c) => {
  const parsed = z.object({ trigger: z.enum(["admin", "view"]).optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "가져오기 요청을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await syncPurchaseReconcile({ trigger: parsed.data.trigger ?? "admin" })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 2026-12-15 두 번째: 정하기에 '매출처(위탁셀러) 환불'(refund) · 방금 정한 것 되돌리기(undo — 정하기 응답의 action, 하루 동안)
baljuoraRouter.post("/admin/tax-invoices/reconcile/decide", adminRoute, async (c) => {
  const parsed = z.object({
    id: z.string().trim().min(3).max(120),
    decision: z.enum(RECONCILE_DECISION_KINDS),
    supplierName: z.string().trim().max(120).nullable().optional(),
    remember: z.boolean().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "출금과 정할 내용을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await decideWithdrawal(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/reconcile/undo", adminRoute, async (c) => {
  const parsed = z.object({ action: z.string().trim().min(8).max(80) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "되돌릴 것을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await undoReconcileDecision(parsed.data.action)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/reconcile/barobill-url", adminRoute, async (c) => {
  const parsed = z.object({ page: z.enum(["bank", "hometax"]) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "열 바로빌 화면을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await getReconcileBarobillUrl(parsed.data.page)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 출금 대조 '예전 내역 올리기'(2026-12-15 네 번째 요청 — services/reconcile-import.ts): 바로빌에 없는 예전 통장 출금·매입 세금계산서를 엑셀(.xlsx)·CSV로.
// apply 없음 = 미리보기(넣지 않음) · apply=1 = 새 줄만 넣기 · 올린 기록 목록 · 기록마다 지우기(관리자만, 공개 단가표 바뀜 표시 안 올림).
baljuoraRouter.post("/admin/tax-invoices/reconcile/import", adminRoute, async (c) => {
  const form = await c.req.formData().catch(() => null);
  // 2026-12-16: 같은 종류 파일 여러 개를 한 번에(file 칸 여러 개) · 홈택스 .xls 그대로
  const files = (form?.getAll("file") ?? []).flatMap((item) => (typeof item === "string" ? [] : [item]));
  if (!form || files.length === 0) return c.json(apiFailure("INVALID_FILE", "올릴 엑셀(.xlsx · .xls) 또는 CSV 파일을 골라 주세요."), 400);
  if (files.length > RECONCILE_IMPORT_MAX_FILES) return c.json(apiFailure("TOO_MANY_FILES", `파일은 한 번에 ${RECONCILE_IMPORT_MAX_FILES}개까지 올릴 수 있어요.`), 400);
  if (files.some((file) => file.size > RECONCILE_IMPORT_MAX_BYTES)) return c.json(apiFailure("FILE_TOO_LARGE", "파일은 5MB까지 올릴 수 있어요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await importReconcileFiles({
      files: await Promise.all(files.map(async (file) => ({ bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name || "" }))),
      apply: form.get("apply") === "1",
      by: user?.username || user?.email || null
    })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/tax-invoices/reconcile/imports", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listReconcileImports()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/tax-invoices/reconcile/imports/:id/remove", adminRoute, async (c) => {
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await removeReconcileImport(c.req.param("id"), user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 입/출금 계좌 조회(2026-12-15 — services/bank-account-log.ts, 관리자 메뉴 '입/출금 계좌 조회'). 바로빌 계좌조회에서 그 기간 입금·출금을 바로 읽음
// (DB에 저장 안 함 · 같은 기간 1분 안이면 같은 결과, fresh=1이면 10초 뒤부터 다시) · 거래마다 바로빌 메모 · 바로빌 화면(입출금내역 · 계좌 관리, 60초 안에 열기).
// 매출처(위탁셀러) 환불 송금(2026-12-17): 발주오라 취소·반품 요청 → 매출처별 환불 · 환불 계좌 · 송금했어요 · 통장 확인 · 대량이체 엑셀(관리자만)
baljuoraRouter.get("/admin/refunds", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    return c.json(apiSuccess(await getSellerRefunds({ from: c.req.query("from"), to: c.req.query("to"), tab: c.req.query("tab") })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.put("/admin/refunds/account", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json(apiFailure("INVALID_INPUT", "환불 계좌를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await saveSellerRefundAccount(body, user.username || user.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/refunds/sent", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json(apiFailure("INVALID_INPUT", "송금한 환불 건을 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await markRefundsSent(body, user.username || user.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 여러 매출처를 한 번에 '송금했어요'(2026-12-24 "전체를 선택해서 한 번에") — {keys, date?, memo?} · 매출처마다 송금 기록 하나
baljuoraRouter.post("/admin/refunds/sent-bulk", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json(apiFailure("INVALID_INPUT", "송금한 환불 건을 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await markRefundsSentBulk(body, user.username || user.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/refunds/skip", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json(apiFailure("INVALID_INPUT", "환불 건을 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await markRefundsSkipped(body, user.username || user.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/refunds/undo", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as { transferId?: unknown } | null;
  try {
    return c.json(apiSuccess(await undoRefundTransfer(body?.transferId)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/refunds/bulk-file", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as { keys?: unknown } | null;
  try {
    const file = await refundBulkWorkbook({ keys: body?.keys });
    return c.body(file.bytes as unknown as ArrayBuffer, 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="refund-bulk.xlsx"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "Cache-Control": "no-store"
    });
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/bank-account", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getBankAccountLog({ from: c.req.query("from"), to: c.req.query("to"), fresh: c.req.query("fresh") })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/bank-account/memo", adminRoute, async (c) => {
  const parsed = z.object({
    account: z.string().trim().regex(/^[0-9a-f]{16}$/),
    ref: z.string().trim().min(1).max(40),
    memo: z.string().max(BANK_LOG_MEMO_MAX * 2)
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "메모를 남길 거래와 메모를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveBankLogMemo(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/bank-account/barobill-url", adminRoute, async (c) => {
  const parsed = z.object({ page: z.enum(["log", "manage"]) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "열 바로빌 화면을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await getBankAccountBarobillUrl(parsed.data.page)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발주오라 매출처 정산과 비교(2026-12-11 세금계산서 점검 — 그 달 매출처마다 발주오라 합계 · DB센터 판매 줄 · 세금계산서와 차이 까닭, 읽기만)
baljuoraRouter.get("/admin/tax-invoices/baljuora-check", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getSellerSettlementCheck(c.req.query("month"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/admin/tax-invoices", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listTaxInvoiceRecords({
      from: c.req.query("from"),
      to: c.req.query("to"),
      side: c.req.query("side"),
      kind: c.req.query("kind"),
      status: c.req.query("status"),
      q: c.req.query("q"),
      page: c.req.query("page"),
      size: c.req.query("size")
    })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 거래명세서(정산 인보이스): 지급 탭(주·월·매일 정산)의 공급사 한 곳 — 판매 줄별 단가·수량·배송비와 합계, From(두고홀딩스)·To(공급사·입금 계좌).
const InvoiceQuerySchema = z.object({
  kind: z.enum(["weekly", "monthly", "daily"]),
  period: z.string().trim().min(7).max(10),
  supplier: z.string().trim().min(1).max(120)
});

function invoiceQuery(c: Context) {
  return InvoiceQuerySchema.safeParse({ kind: c.req.query("kind"), period: c.req.query("period"), supplier: c.req.query("supplier") });
}

baljuoraRouter.get("/admin/settlements/invoice", adminRoute, async (c) => {
  const parsed = invoiceQuery(c);
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공급사와 정산 기간을 확인해 주세요."), 400);
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getSupplierInvoice(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 거래명세서 내려받기: format = pdf(두고푸드 인보이스) · xlsx(발주서 예시와 같은 칸 + 합계)
baljuoraRouter.get("/admin/settlements/invoice/file", adminRoute, async (c) => {
  const parsed = invoiceQuery(c);
  const format = z.enum(["pdf", "xlsx"]).safeParse(c.req.query("format"));
  if (!parsed.success || !format.success) return c.json(apiFailure("INVALID_INPUT", "공급사·정산 기간·파일 종류(PDF/엑셀)를 확인해 주세요."), 400);
  try {
    const invoice = await getSupplierInvoice(parsed.data);
    const bytes = format.data === "pdf" ? await buildSupplierInvoicePdf(invoice) : await buildSupplierInvoiceXlsx(invoice);
    return c.body(bytes as unknown as ArrayBuffer, 200, {
      "Content-Type": format.data === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="doogo-invoice-${invoice.number}.${format.data}"; filename*=UTF-8''${encodeURIComponent(invoiceFileName(invoice, format.data))}`,
      "Cache-Control": "no-store"
    });
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 입금 계좌(거래명세서 To) 저장 — 세 칸을 모두 비우면 지웁니다. 공급사 관리에 등록된 공급사만.
baljuoraRouter.put("/admin/settlements/bank-account", adminRoute, async (c) => {
  const parsed = z.object({
    supplierId: z.string().trim().min(1).max(120),
    bankName: z.string().max(BANK_ACCOUNT_LIMITS.bankName * 2).optional().default(""),
    accountNumber: z.string().max(BANK_ACCOUNT_LIMITS.accountNumber * 2).optional().default(""),
    accountHolder: z.string().max(BANK_ACCOUNT_LIMITS.accountHolder * 2).optional().default("")
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "입금 계좌를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    const { supplierId, ...account } = parsed.data;
    return c.json(apiSuccess({ bank: await saveSupplierBankAccount(supplierId, account, user?.username || user?.email || null) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 오늘 지급할 것(2026-11-30): 매일·주·월 정산을 오늘 날짜 기준으로 — 오늘 지급할 것 · 밀린 지급, 공급사마다 금액·지난 정산 차이·입금 계좌
baljuoraRouter.get("/admin/settlements/due", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await listDuePayouts()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 정산 '기간 직접 고르기'(2026-12-07, 대현 화~월 12.1~12.7처럼 달력으로 고른 기간): 공급사마다 물품 대금·배송비·지급 합계 · 날짜별 내역 ·
// 그 기간이 공급사의 정산 기간과 같으면 지급 상태(읽기만 — 정산 기간은 2026-11-01부터, 92일까지)
baljuoraRouter.get("/admin/settlements/range", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await listSupplierSettlementRange({ from: c.req.query("from") ?? null, to: c.req.query("to") ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 물품 대금 세금계산서(공급사 → 두고푸드) 확인: status confirmed = 발행 완료, waiting = 발행 대기로 되돌림(지급 완료한 기간만)
baljuoraRouter.put("/admin/settlements/goods-invoice", adminRoute, async (c) => {
  const parsed = z.object({
    supplierName: z.string().trim().min(1).max(120),
    kind: z.enum(["weekly", "monthly", "daily"]),
    period: z.string().trim().max(10),
    status: z.enum(["confirmed", "waiting"]),
    approvalNo: z.string().trim().max(40).nullable().optional(),
    issuedOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "세금계산서 확인 내용을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess({ goodsInvoice: await updateGoodsInvoice(parsed.data, user?.username || user?.email || null) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 정산서 수정(2026-12-04): 지급 탭 공급사 한 곳의 DB센터 계산 · 발주오라 매입처관리대장 맞춤 · 고친 금액 · 매입처관리대장 줄
const AdjustQuerySchema = z.object({
  kind: z.enum(["weekly", "monthly", "daily"]),
  period: z.string().trim().min(7).max(10),
  supplierName: z.string().trim().min(1).max(120)
});

// 정산서 발급(2026-12-07): from·to를 주면 그 판매 기간으로 다시 센 미리보기(저장 안 함)
const DateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
baljuoraRouter.get("/admin/settlements/adjust", adminRoute, async (c) => {
  const parsed = AdjustQuerySchema.extend({ from: DateKeySchema.optional(), to: DateKeySchema.optional() }).safeParse({
    kind: c.req.query("kind"),
    period: c.req.query("period"),
    supplierName: c.req.query("supplier"),
    from: c.req.query("from") || undefined,
    to: c.req.query("to") || undefined
  });
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공급사와 정산 기간을 확인해 주세요."), 400);
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getSettlementAdjust(parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 고친 뒤 금액(물품 대금·배송비)과 이유 — 서버가 바꾼 금액만 저장. reset = 되돌리기(DB센터·발주오라 맞춤 금액으로)
baljuoraRouter.put("/admin/settlements/adjust", adminRoute, async (c) => {
  const parsed = AdjustQuerySchema.extend({
    goodsAmount: z.number().int().min(-10_000_000_000).max(10_000_000_000).optional(),
    shippingFee: z.number().int().min(-10_000_000_000).max(10_000_000_000).optional(),
    reason: z.string().max(600).optional(),
    reset: z.boolean().optional()
  }).refine((value) => value.reset === true || (value.goodsAmount !== undefined && value.shippingFee !== undefined))
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "고칠 금액(물품 대금·배송비)을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await saveSettlementAdjust(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 정산서 발급(2026-12-07 관리자 요청 "판매 날짜를 정산서 창에서 정하고 정산서 최종 발급 → 메일 → 판매 수수료 세금계산서"):
// 발급 = from~to가 이 정산 기록의 판매 기간이 됨(빠진 날은 다음 정산, 겹치는 날은 한 번만) · 금액을 고쳤으면 함께(이유 필수)
const StatementIssueSchema = AdjustQuerySchema.extend({
  from: DateKeySchema,
  to: DateKeySchema,
  payoutOn: DateKeySchema.nullable().optional(),
  goodsAmount: z.number().int().min(-10_000_000_000).max(10_000_000_000).nullable().optional(),
  shippingFee: z.number().int().min(-10_000_000_000).max(10_000_000_000).nullable().optional(),
  reason: z.string().max(600).nullable().optional(),
  note: z.string().max(600).nullable().optional()
});

baljuoraRouter.post("/admin/settlements/statement", adminRoute, async (c) => {
  const parsed = StatementIssueSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "정산서 판매 기간(시작일·끝날)을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await issueSupplierStatement(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/settlements/statement/cancel", adminRoute, async (c) => {
  const parsed = AdjustQuerySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공급사와 정산 기간을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await cancelSupplierStatement(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발급한 정산서를 공급사 메일로(거래명세서 PDF·엑셀 첨부 · 정산서 발송내역 · 정산일 아침 자동 메일은 다시 보내지 않음)
baljuoraRouter.post("/admin/settlements/statement/mail", adminRoute, async (c) => {
  const parsed = AdjustQuerySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공급사와 정산 기간을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await sendStatementMail(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 판매수수료 공급사: 발급한 정산서의 판매 수수료 세금계산서(두고푸드 → 공급사) — channel barobill(기록 → 화면이 바로빌 발행 창을 엶, 기본) · hometax(홈택스 엑셀)
baljuoraRouter.post("/admin/settlements/statement/fee", adminRoute, async (c) => {
  const parsed = AdjustQuerySchema.extend({ channel: z.enum(["barobill", "hometax"]).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공급사와 정산 기간을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await issueStatementFeeInvoice({ ...parsed.data, channel: parsed.data.channel ?? "barobill" }, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/admin/settlements/statement/fee/cancel", adminRoute, async (c) => {
  const parsed = AdjustQuerySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공급사와 정산 기간을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await cancelStatementFeeInvoice(parsed.data, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 정산서 금액 기준: baljuora = 발주오라 매입처관리대장에 맞춤(기본) · doogo = DB센터 계산 그대로 + 마지막으로 읽은 매입처관리대장 요약
baljuoraRouter.get("/admin/settlements/ledger", adminRoute, async (c) => {
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await getSettlementLedgerState()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.put("/admin/settlements/ledger", adminRoute, async (c) => {
  const parsed = z.object({ mode: z.enum(["baljuora", "doogo"]) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "정산서 금액 기준을 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await updateSettlementLedgerMode(parsed.data.mode, user?.username || user?.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 정산 목록: kind = weekly(주 정산 지급, period = 판매 주 월요일 YYYY-MM-DD) · monthly(월 정산 지급, YYYY-MM)
// · daily(매일 정산 지급, period = 판매일 YYYY-MM-DD, 비우면 오늘) · fee(판매 수수료 청구, YYYY-MM).
// 예전처럼 ?month=YYYY-MM만 주면 월 정산입니다. period를 비우면 지난주·지난달.
baljuoraRouter.get("/admin/settlements", adminRoute, async (c) => {
  const kind = c.req.query("kind");
  if (kind && !["weekly", "monthly", "daily", "fee"].includes(kind)) return c.json(apiFailure("INVALID_INPUT", "정산 종류를 확인해 주세요."), 400);
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await listSupplierSettlements({ kind: kind ?? null, period: c.req.query("period") ?? null, month: c.req.query("month") ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.put("/admin/settlements", adminRoute, async (c) => {
  const parsed = z.object({
    supplierName: z.string().trim().min(1).max(120),
    kind: z.enum(["weekly", "monthly", "daily", "fee"]).optional(),
    period: z.string().trim().max(10).optional(),
    month: MonthSchema.optional(),
    status: z.enum(SUPPLIER_SETTLEMENT_STATUSES as [string, ...string[]]),
    memo: z.string().max(500).nullable().optional(),
    // 지급 완료 때 실제로 보낸 금액·입금일(2026-11-30, 지급 탭만 — 수수료 탭은 무시)
    paidAmount: z.number().int().min(0).max(10_000_000_000).nullable().optional(),
    paidOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
  }).refine((value) => Boolean(value.period || value.month)).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "정산 상태를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    const state = await updateSupplierSettlement({ ...parsed.data, status: parsed.data.status as (typeof SUPPLIER_SETTLEMENT_STATUSES)[number] }, user?.username || user?.email || null);
    return c.json(apiSuccess({ state }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// ─── 책갈피 스크립트(발주오라 관리자 창) ─────────────────────────────────────────

const CodeSchema = z.string().trim().min(10).max(16);

baljuoraRouter.get("/runner/:code", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  if (!code.success) return c.json(apiFailure("INVALID_INPUT", "작업 코드를 확인해 주세요."), 400);
  try {
    // 책갈피 1.20.0부터 버전을 ?v=로 보냅니다(운영 기록 'runner start'에 남김, 숫자·점만).
    return c.json(apiSuccess(await startRunnerJob(code.data, { version: c.req.query("v") ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발주오라 창(책갈피 1.20.0)이 작업을 차지하지 않고 알려 오는 상태(2026-12-05 "동기화가 계속 돌아가는데 완료가 안 된다"):
// seen = 작업 코드를 받음(로그인 확인 중) · login = 발주오라 로그인 전이라 기다림 · queued = 그 창이 앞 작업을 마치는 중.
// 기다리는 작업에만 적고(작업은 그대로 '기다림'), 운영 홈이 그 상태로 안내합니다. 끝났거나 시작한 작업이면 상태만 돌려줍니다.
baljuoraRouter.post("/runner/:code/hello", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  const parsed = z.object({ state: z.enum(BALJUORA_RUNNER_HELLO_STATES), version: z.string().max(20).nullable().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!code.success || !parsed.success) return c.json(apiFailure("INVALID_INPUT", "발주오라 창 상태 형식이 올바르지 않습니다."), 400);
  try {
    return c.json(apiSuccess(await recordRunnerHello(code.data, { state: parsed.data.state, version: parsed.data.version ?? null })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/runner/:code/progress", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  const parsed = z.object({ done: z.number().min(0).max(1_000_000), total: z.number().min(0).max(1_000_000), message: z.string().max(500) }).safeParse(await c.req.json().catch(() => null));
  if (!code.success || !parsed.success) return c.json(apiFailure("INVALID_INPUT", "진행 상황 형식이 올바르지 않습니다."), 400);
  try {
    return c.json(apiSuccess(await recordRunnerProgress(code.data, parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.post("/runner/:code/results", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!code.success || !body || typeof body !== "object") return c.json(apiFailure("INVALID_INPUT", "결과 형식이 올바르지 않습니다."), 400);
  try {
    const saved = await ingestRunnerResults(code.data, {
      final: Boolean(body.final),
      error: typeof body.error === "string" ? body.error : null,
      diagnostics: body.diagnostics && typeof body.diagnostics === "object" ? body.diagnostics as Record<string, unknown> : null,
      categories: body.categories,
      // 발주오라 배송비 정책 목록(1.5.0부터, 서비스에서 칸을 정리함)
      shippingPolicies: Array.isArray(body.shippingPolicies) ? body.shippingPolicies : undefined,
      group: body.group === null ? null : body.group && typeof body.group === "object" ? body.group as { id: string; name: string } : undefined,
      snapshots: Array.isArray(body.snapshots) ? body.snapshots as never : undefined,
      items: Array.isArray(body.items) ? body.items as never : undefined,
      // 카테고리 트리 맞추기 결과(서비스에서 작업에 든 추가만 받고 칸을 정리함)
      categoryTree: body.categoryTree && typeof body.categoryTree === "object" ? body.categoryTree : undefined,
      // 판매·매출처(1.7.0, 서비스에서 칸을 정리함): 주문 상품 줄·매출처·상품 과세 여부·판매 읽기 끝
      salesLines: Array.isArray(body.salesLines) ? body.salesLines : undefined,
      buyers: Array.isArray(body.buyers) ? body.buyers : undefined,
      productTax: body.productTax && typeof body.productTax === "object" && !Array.isArray(body.productTax) ? body.productTax : undefined,
      salesDone: body.salesDone && typeof body.salesDone === "object" ? body.salesDone as { complete?: unknown; error?: unknown } : undefined,
      // 발주오라 매입처(1.10.0, 주문 동기화 — 서비스에서 칸을 정리함)와 읽지 못한 까닭
      suppliers: Array.isArray(body.suppliers) ? body.suppliers : undefined,
      supplierError: typeof body.supplierError === "string" ? body.supplierError : null,
      // 발주오라 대시보드 숫자(1.11.0, 주문 동기화 — 서비스에서 주소·칸을 정리함)
      dashboard: body.dashboard && typeof body.dashboard === "object" && !Array.isArray(body.dashboard) ? body.dashboard : undefined,
      // 앞 달 취소·반품 줄(1.13.1, 주문 동기화 — 서비스에서 줄을 정리함)
      priorCs: body.priorCs && typeof body.priorCs === "object" && !Array.isArray(body.priorCs) ? body.priorCs : undefined,
      // 발주오라 매입처관리대장(1.19.0, 정산서 금액 맞춤 — 서비스에서 칸을 정리함)
      supplierLedger: Array.isArray(body.supplierLedger) ? body.supplierLedger : undefined,
      supplierLedgerDone: body.supplierLedgerDone && typeof body.supplierLedgerDone === "object" && !Array.isArray(body.supplierLedgerDone) ? body.supplierLedgerDone : undefined,
      // 발주오라 매출처 정산(1.23.0, 세금계산서 점검 — 서비스에서 칸을 정리함)
      sellerSettlement: Array.isArray(body.sellerSettlement) ? body.sellerSettlement : undefined,
      // 발주오라 묶음상품(1.16.0 — 서비스에서 칸을 정리함): 비교 때 읽은 묶음 · 다 읽음 · 보내기 결과
      bundles: Array.isArray(body.bundles) ? body.bundles : undefined,
      bundlesDone: body.bundlesDone && typeof body.bundlesDone === "object" && !Array.isArray(body.bundlesDone) ? body.bundlesDone as { complete?: unknown; error?: unknown; shape?: unknown } : undefined,
      bundleResults: Array.isArray(body.bundleResults) ? body.bundleResults : undefined
    });
    // 동기화 결과 칸(2026-12-05): 마지막 결과면 발주오라 창 패널에 그릴 결과(성공·실패 건수와 줄)를 함께 돌려줍니다(못 만들면 없이).
    const report = body.final ? await runnerReport(code.data, "results").catch((error) => {
      console.warn(`[baljuora-sync] report failed ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }) : null;
    return c.json(apiSuccess(report ? { ...saved, report } : saved));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 운영 홈 상품 동기화(2026-11-27): 비교를 마친 책갈피가 같은 창에서 이어서 실행할 보내기 작업 코드를 받습니다(비교 작업 코드로만, 끝난 지 30분 안).
// 전체 동기화(2026-11-30)면 먼저 발주오라 변경을 DB센터에 반영하고(22초씩, { wait: true } — 책갈피가 다시 부름) 다 반영하면 보내기 작업 코드를 줍니다.
// '주문 → 상품' 이어 하기(then "products")를 마친 책갈피는 같은 창에서 이어서 실행할 상품 동기화(비교) 작업 코드를 받습니다(runnerNextJob).
baljuoraRouter.post("/runner/:code/next", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  if (!code.success) return c.json(apiFailure("INVALID_INPUT", "작업 코드를 확인해 주세요."), 400);
  try {
    const result = await runnerNext(code.data);
    // 더 이어 갈 작업도 기다릴 반영도 없으면(전체 동기화 반영만 · 상품 동기화 보낼 것 없음) 발주오라 창에 그릴 결과를 함께 줍니다(2026-12-05).
    const done = !result.next && !("wait" in result && result.wait);
    const report = done ? await runnerReport(code.data, "next").catch((error) => {
      console.warn(`[baljuora-sync] report failed ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }) : null;
    return c.json(apiSuccess(report ? { ...result, report } : result));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 발주오라 창 오른쪽 아래 '동기화 취소'(2026-12-05, 책갈피 1.21.0): 작업 코드로 그 작업을 멈춥니다(운영 홈 회차면 이어 가기·DB센터 반영·보내기까지).
// 끝난 작업도 200 + cancelled false + 까닭(책갈피가 문구만 보여 줌). 작업 코드는 SHA-256으로만 찾습니다(다른 작업은 건드리지 못함).
baljuoraRouter.post("/runner/:code/cancel", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  if (!code.success) return c.json(apiFailure("INVALID_INPUT", "작업 코드를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await cancelSyncFromRunner(code.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 묶음상품(1.16.0): 보내기 작업에 든 묶음의 DB센터 이미지(직접 올린 묶음 이미지만)
baljuoraRouter.get("/runner/:code/bundle-image/:groupId", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  if (!code.success) return c.json(apiFailure("INVALID_INPUT", "작업 코드를 확인해 주세요."), 400);
  try {
    const image = await getRunnerBundleImage(code.data, c.req.param("groupId"));
    return new Response(image.bytes, { headers: { "Content-Type": image.contentType, "Content-Disposition": `inline; filename="${image.fileName}"`, "X-File-Name": image.fileName, "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(c, error);
  }
});

baljuoraRouter.get("/runner/:code/image/:productId", publicRoute, async (c) => {
  const code = CodeSchema.safeParse(c.req.param("code"));
  if (!code.success) return c.json(apiFailure("INVALID_INPUT", "작업 코드를 확인해 주세요."), 400);
  try {
    const image = await getRunnerImage(code.data, c.req.param("productId"));
    return new Response(image.bytes, {
      headers: {
        "Content-Type": image.contentType,
        "Content-Disposition": `inline; filename="${image.fileName}"`,
        "X-File-Name": image.fileName,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return errorResponse(c, error);
  }
});
