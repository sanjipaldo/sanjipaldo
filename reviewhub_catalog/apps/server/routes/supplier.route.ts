// 공급사 센터 API(/api/supplier/*, 2026-11-20). 마스터가 만든 공급사 계정으로 로그인한 사람만 씁니다.
// - 로그인 안 함 401, 공급사 계정이 아님 403, 멈춘 계정·사용 중지된 공급사 403
// - 자기 공급사(products.supplierName = 공급사 이름)의 상품·요청·판매 내역만 돌려줍니다.
//   주문 목록·최근 7일 주문 현황·판매 현황(2026-12-08)도 주문 줄의 공급사(매입처) 이름 = 로그인한 공급사 이름으로 서버가 거릅니다.
// - 상품을 직접 바꾸지 않고 변경 요청만 만듭니다(마스터 승인 후 반영).
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { addDays, isDateKey, isMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";
import { DatabaseError } from "../_core/db";
import {
  cancelSupplierRequest,
  changeSupplierPassword,
  createSupplierRequest,
  getSupplierContext,
  getSupplierDashboard,
  getSupplierSalesDay,
  getSupplierSalesMonth,
  getSupplierSalesStatus,
  SUPPLIER_SALES_STATUS_MAX_DAYS,
  listSupplierCategories,
  listSupplierProducts,
  listSupplierRequests,
  supplierProfile,
  supplierSettlementSettings,
  touchSupplierLogin,
  type SupplierContext,
  reportSupplierGoodsInvoice
} from "../services/supplier-portal";
import { listSupplierOrders, parseSalesOrderQuery, supplierRecentOrders } from "../services/sales-orders";
import { StorageError, storagePut } from "../services/s3_storage";
import { saveSupplierPayoutProfile, supplierPayoutProfile } from "../services/supplier-profile";
import { getSupplierOnboarding, markSupplierTourDone, readSupplierDocument, saveSupplierOnboarding, supplierDocumentHeaders, uploadSupplierDocument } from "../services/supplier-onboarding";
import { livePopups } from "../services/site-popups";
import { getSupplierContract, signSupplierContract, supplierContractSummary } from "../services/supply-contract";
import { SUPPLY_SIGNATURE_MAX_CHARS } from "@repo/shared/supply-contract";

declare module "hono" {
  interface ContextVariableMap {
    supplierContext: SupplierContext;
  }
}

export const supplierRouter = new Hono();

// 서명한 사람의 접속 주소(Vercel이 앞에 붙이는 x-forwarded-for 첫 값)
function clientIp(c: Context) {
  return c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip")?.trim() || null;
}

function errorResponse(c: Context, error: unknown) {
  if (error instanceof DatabaseError) {
    const status = [400, 403, 404, 409, 503].includes(error.status) ? error.status as 400 | 403 | 404 | 409 | 503 : 502;
    return c.json(apiFailure(status === 503 ? "SERVICE_UNAVAILABLE" : error.code, error.message), status);
  }
  throw error;
}

const supplierAuth: MiddlewareHandler = async (c, next) => {
  const user = c.var.user;
  if (!user) return c.json(apiFailure("UNAUTHORIZED", "로그인이 필요해요."), 401);
  let context: SupplierContext | null;
  try {
    context = await getSupplierContext(user.id);
  } catch (error) {
    return errorResponse(c, error);
  }
  if (!context) return c.json(apiFailure("FORBIDDEN", "공급사 계정이 아니에요. 두고푸드에서 받은 공급사 아이디로 로그인해 주세요."), 403);
  if (!context.account.isActive) return c.json(apiFailure("FORBIDDEN", "사용이 멈춘 계정이에요. 두고푸드에 문의해 주세요."), 403);
  if (!context.supplier.isActive) return c.json(apiFailure("FORBIDDEN", "거래가 중지된 공급사예요. 두고푸드에 문의해 주세요."), 403);
  c.set("supplierContext", context);
  c.header("Cache-Control", "no-store");
  await next();
};

// 팝업(2026-12-14): 공급사 센터에 들어올 때 띄울 팝업(관리자 > 팝업 관리에서 '공급사 센터'를 고른 것, 게시 중인 것만).
// 공급사에게만 보이는 내용이라 공개 응답(/api/catalog/popups)과 나눠 공급사 로그인 뒤에만 줍니다.
supplierRouter.get("/popups", supplierAuth, async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    return c.json(apiSuccess({ popups: await livePopups("supplier") }));
  } catch (error) {
    console.warn("[site-popups] supplier read failed", error instanceof Error ? error.message : String(error));
    return c.json(apiSuccess({ popups: [] }));
  }
});

supplierRouter.get("/me", supplierAuth, async (c) => {
  const context = c.var.supplierContext;
  await touchSupplierLogin(context.account.id).catch(() => undefined);
  // 정산 방식(판매수수료 · 일반 도매)과 지급 주기: 두고푸드 관리자가 공급사 관리에서 정합니다.
  // payout = 사업자등록번호 · 정산 계좌 · 빠진 칸(2026-11-27): 빠진 칸이 있으면 화면이 닫을 수 없는 입력 팝업을 띄웁니다.
  try {
    // onboarding = 입점 정보(2026-12-17): 빠진 칸이 있으면 입점 정보 창(축하 메일로 아이디를 만든 공급사는 닫을 수 없음) · 사용법 둘러보기 끝낸 때
    // contract = 공급 계약서 서명 상태(2026-12-29): mustSign이면 입점 정보 창의 '공급 계약서 서명' 단계를 마쳐야 최종 입점(닫을 수 없음)
    const settlementTask = supplierSettlementSettings(context);
    const [settlement, payout, onboarding, contract] = await Promise.all([
      settlementTask,
      supplierPayoutProfile(context),
      getSupplierOnboarding(context).catch((error) => {
        console.warn("[supplier] onboarding read failed", error instanceof Error ? error.message : String(error));
        return null;
      }),
      settlementTask.then((value) => supplierContractSummary(context, value)).catch((error) => {
        console.warn("[supplier] contract read failed", error instanceof Error ? error.message : String(error));
        return null;
      })
    ]);
    return c.json(apiSuccess({ ...supplierProfile(context), settlement, payout, onboarding, contract }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 사업자등록번호 · 정산 계좌 저장(필수 정보 팝업 · 내 정보, 2026-11-27). 바뀌면 관리자 화면에 '공급사가 변경' 알림이 남습니다.
const PayoutSchema = z.object({
  businessNumber: z.string().max(40),
  bankName: z.string().max(60),
  accountNumber: z.string().max(60),
  accountHolder: z.string().max(80)
});

supplierRouter.put("/payout", supplierAuth, async (c) => {
  const parsed = PayoutSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "사업자등록번호와 정산 계좌(은행·계좌번호·예금주)를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ payout: await saveSupplierPayoutProfile(c.var.supplierContext, parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 입점 정보(2026-12-17): 글자 칸 + 사업자등록번호 + 정산 계좌를 한 번에 저장(서류 사진 두 장이 먼저 올라가 있어야 함)
const OnboardingSchema = z.object({
  representative: z.string().max(200),
  bizType: z.string().max(200),
  bizItem: z.string().max(300),
  address: z.string().max(400),
  csPhone: z.string().max(60),
  mobile: z.string().max(60),
  taxEmail: z.string().max(200),
  homepage: z.string().max(400).optional().default(""),
  businessNumber: z.string().max(40),
  bankName: z.string().max(60),
  accountNumber: z.string().max(60),
  accountHolder: z.string().max(80)
});

supplierRouter.get("/onboarding", supplierAuth, async (c) => {
  try {
    return c.json(apiSuccess({ onboarding: await getSupplierOnboarding(c.var.supplierContext) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierRouter.put("/onboarding", supplierAuth, async (c) => {
  const parsed = OnboardingSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "입점 정보를 다시 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveSupplierOnboarding(c.var.supplierContext, parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 서류 사진(사업자등록증 · 통장 사본): JPG·PNG, 5MB 미만, PDF 안 됨 — 공개 주소 없이 저장
supplierRouter.post("/onboarding/documents/:kind", supplierAuth, async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  try {
    return c.json(apiSuccess({ document: await uploadSupplierDocument(c.var.supplierContext, c.req.param("kind"), file instanceof File ? file : null) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 올린 서류 다시 보기(자기 서류만) — 사진 내용을 직접 보냄(공개 주소 없음 · 캐시 안 함)
supplierRouter.get("/onboarding/documents/:kind", supplierAuth, async (c) => {
  try {
    const file = await readSupplierDocument(c.var.supplierContext.supplier.id, c.req.param("kind"), "supplier");
    return c.body(file.bytes, 200, supplierDocumentHeaders(file));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 사용법 둘러보기를 끝냄(다른 기기에서 다시 뜨지 않게)
supplierRouter.post("/onboarding/tour", supplierAuth, async (c) => {
  try {
    return c.json(apiSuccess(await markSupplierTourDone(c.var.supplierContext)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 두고푸드 물품 공급 계약서(2026-12-29): 지금 거래 조건으로 채운 계약서 · 내용 확인값 · 서명 상태 · 마지막 서명
supplierRouter.get("/contract", supplierAuth, async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    return c.json(apiSuccess(await getSupplierContract(c.var.supplierContext)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 서명: 직접 그린 서명(PNG) 또는 이름 입력 + 동의 문구 '이 공급사 계약서에 동의하였습니다'. 본 계약서의 확인값이 지금과 다르면 409.
// 서명 기록에는 접속 주소·브라우저 정보를 함께 남깁니다(계약서 제3조③에 적힌 대로 — 서버 로그에는 남기지 않음).
const ContractSignSchema = z.object({
  version: z.string().max(40),
  contentHash: z.string().max(128),
  signerName: z.string().max(200),
  signerTitle: z.string().max(200).nullable().optional(),
  signatureType: z.enum(["draw", "typed"]),
  signatureImage: z.string().max(SUPPLY_SIGNATURE_MAX_CHARS * 2).nullable().optional(),
  agreePhrase: z.string().max(200)
});
supplierRouter.post("/contract/sign", supplierAuth, async (c) => {
  const parsed = ContractSignSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "계약서 서명 내용을 확인해 주세요."), 400);
  try {
    const meta = { ip: clientIp(c), userAgent: c.req.header("user-agent")?.trim() || null };
    return c.json(apiSuccess(await signSupplierContract(c.var.supplierContext, parsed.data, meta)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierRouter.get("/dashboard", supplierAuth, async (c) => {
  try {
    return c.json(apiSuccess(await getSupplierDashboard(c.var.supplierContext)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierRouter.get("/products", supplierAuth, async (c) => {
  try {
    return c.json(apiSuccess(await listSupplierProducts(c.var.supplierContext)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierRouter.get("/categories", supplierAuth, async (c) => c.json(apiSuccess(await listSupplierCategories())));

supplierRouter.post("/products/image-upload", supplierAuth, async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json(apiFailure("INVALID_FILE", "상품 이미지를 골라 주세요."), 400);
  if (!["image/jpeg", "image/png"].includes(file.type)) return c.json(apiFailure("INVALID_FILE_TYPE", "상품 이미지는 JPG 또는 PNG만 올릴 수 있어요."), 400);
  if (file.size >= 5 * 1024 * 1024) return c.json(apiFailure("FILE_TOO_LARGE", "상품 이미지는 5MB보다 작아야 해요."), 400);
  try {
    const context = c.var.supplierContext;
    const safeName = file.name.replace(/[^\w.\-가-힣]/g, "_").slice(-80) || "image";
    const stored = await storagePut(`catalog/supplier-uploads/${context.supplier.id}/${Date.now()}-${safeName}`, new Uint8Array(await file.arrayBuffer()), file.type, { userId: context.account.userId });
    return c.json(apiSuccess({ file: stored }), 201);
  } catch (error) {
    if (error instanceof StorageError) return c.json(apiFailure(error.code, error.message), error.status as 400 | 404 | 502 | 503);
    throw error;
  }
});

const MonthNumber = z.number().int().min(1).max(12).nullable().optional();
const PriceNumber = z.number().int().min(0).max(100_000_000);
const ChangesSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  imageUrl: z.string().trim().max(2048).nullable().optional(),
  origin: z.string().trim().max(100).nullable().optional(),
  costPrice: PriceNumber.optional(),
  salePriceMode: z.enum(["autonomous", "fixed"]).optional(),
  salePrice: PriceNumber.nullable().optional(),
  isAlwaysOnSale: z.boolean().optional(),
  saleStartMonth: MonthNumber,
  saleEndMonth: MonthNumber,
  isSoldOut: z.boolean().optional(),
  shippingType: z.enum(["domestic", "overseas"]).optional(),
  categoryId: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional()
});
const RequestSchema = z.object({
  kind: z.enum(["update", "create"]),
  productId: z.string().trim().max(80).nullable().optional(),
  changes: ChangesSchema,
  note: z.string().trim().max(1000).nullable().optional()
});

supplierRouter.get("/requests", supplierAuth, async (c) => {
  try {
    return c.json(apiSuccess(await listSupplierRequests(c.var.supplierContext)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierRouter.post("/requests", supplierAuth, async (c) => {
  const parsed = RequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path.at(-1) ?? "");
    const labels: Record<string, string> = { name: "상품명", costPrice: "공급가", salePrice: "권장 판매가", saleStartMonth: "판매 시작월", saleEndMonth: "판매 종료월", origin: "원산지", description: "상품 설명", note: "요청 메모" };
    return c.json(apiFailure("INVALID_INPUT", labels[field] ? `'${labels[field]}' 칸을 확인해 주세요.` : "요청 내용을 확인해 주세요."), 400);
  }
  try {
    const result = await createSupplierRequest(c.var.supplierContext, parsed.data);
    return c.json(apiSuccess(result), result.replaced ? 200 : 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierRouter.post("/requests/:id/cancel", supplierAuth, async (c) => {
  try {
    return c.json(apiSuccess(await cancelSupplierRequest(c.var.supplierContext, c.req.param("id"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

supplierRouter.get("/sales", supplierAuth, async (c) => {
  const requested = c.req.query("month");
  const month = isMonthKey(requested) ? requested : seoulDateKey().slice(0, 7);
  try {
    return c.json(apiSuccess(await getSupplierSalesMonth(c.var.supplierContext, month)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 판매·정산 달력 날짜 '세부내역 보기'(2026-11-26): 그날 상품·단가별 수량·반품·배송비와 합계. 일반 도매는 공급가(원가)로만 보냅니다.
supplierRouter.get("/sales/day", supplierAuth, async (c) => {
  const date = c.req.query("date");
  if (!isDateKey(date)) return c.json(apiFailure("INVALID_INPUT", "날짜를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await getSupplierSalesDay(c.var.supplierContext, date)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 판매 현황(2026-12-08 관리자 요청 "공급사 버전 판매 현황 — 처리하는 건 없고 공급한 제품이 어떻게 되고 있는지만, 자기네 상품 판매 내용만"):
// 기간(92일 안, 기본 이번 달) 판매 합계·날짜별·상품별 — 주문일 기준, 금액은 정산 방식대로(일반 도매는 공급가로만).
supplierRouter.get("/sales/status", supplierAuth, async (c) => {
  const today = seoulDateKey();
  const from = c.req.query("from");
  const to = c.req.query("to");
  const start = isDateKey(from) ? from : `${today.slice(0, 7)}-01`;
  const end = isDateKey(to) ? to : today;
  if (start > end) return c.json(apiFailure("INVALID_INPUT", "기간을 확인해 주세요."), 400);
  if (addDays(start, SUPPLIER_SALES_STATUS_MAX_DAYS - 1) < end) return c.json(apiFailure("INVALID_INPUT", `기간은 ${SUPPLIER_SALES_STATUS_MAX_DAYS}일 안으로 골라 주세요.`), 400);
  try {
    return c.json(apiSuccess(await getSupplierSalesStatus(c.var.supplierContext, start, end, today)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 최근 7일간 주문 현황(2026-12-08): 상태 칸 숫자 · 기간 · 두고푸드가 주문을 불러온 때. 운영 홈과 같은 규칙으로 세고 자기 공급사 줄만.
supplierRouter.get("/orders/recent", supplierAuth, async (c) => {
  try {
    const context = c.var.supplierContext;
    const [recent, settings] = await Promise.all([supplierRecentOrders(context.supplier.name), supplierSettlementSettings(context)]);
    return c.json(apiSuccess({ ...recent, type: settings.type }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 주문 목록(상태 칸을 누르면 아래로 펼쳐지는 목록): 상태 탭 · 상품 검색 · 20줄씩. 공급사 이름은 받지 않고 로그인한 공급사로 거릅니다.
supplierRouter.get("/orders", supplierAuth, async (c) => {
  try {
    const query = parseSalesOrderQuery({ status: c.req.query("status"), from: c.req.query("from"), to: c.req.query("to"), since: c.req.query("since"), q: c.req.query("q"), page: c.req.query("page"), size: c.req.query("size") });
    const context = c.var.supplierContext;
    const settings = await supplierSettlementSettings(context);
    return c.json(apiSuccess(await listSupplierOrders(query, { name: context.supplier.name, type: settings.type })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 물품 대금 세금계산서 '발행했어요'(2026-11-30): 입금 완료한 정산 기간(start = 판매 기간 첫날, cycle = 그 기간의 지급 주기 — 없으면 지금 주기) · 승인번호·발행일은 선택
supplierRouter.post("/settlements/goods-invoice", supplierAuth, async (c) => {
  const parsed = z.object({
    start: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    cycle: z.enum(["weekly", "monthly", "daily"]).nullable().optional(),
    approvalNo: z.string().trim().max(40).nullable().optional(),
    issuedOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "세금계산서 발행 내용을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ goodsInvoice: await reportSupplierGoodsInvoice(c.var.supplierContext, parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

const PasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(1).max(128) });

supplierRouter.post("/password", supplierAuth, async (c) => {
  const parsed = PasswordSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "비밀번호를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await changeSupplierPassword(c.var.supplierContext, parsed.data.currentPassword, parsed.data.newPassword, c.var.session?.id)));
  } catch (error) {
    return errorResponse(c, error);
  }
});
