// 2026-11-27 관리자 요청 두 가지:
//  ① "상품 리스트 줄 앞 숫자를 발주오라처럼 — 전체 상품에서 맨 위(최근 등록) 2998, 맨 아래 1 · 상품 숫자까지 똑같이"
//     → 비교 때 발주오라 등록일시·목록 순서를 기록(baljuora_order)하고 GET /api/baljuora/admin/product-order가 DB센터 상품을 그 순서로 돌려줌
//  ② "주문 동기화를 최신으로 했는데 나도건강 금액이 발주오라 대시보드(102건 4,257,500)와 다르다(DB센터 110건 385만원) — 주문 동기화를 누르면
//     대시보드의 최근 7일 주문 현황·기간별 매출·매출처 TOP 5·상품별 매출까지 똑같이"
//     → 책갈피(1.11.0)가 발주오라 대시보드 숫자(statistics/…)를 보내면 저장하고, DB센터 판매 계산 기준을 그 숫자와 맞춰 고름
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BaljuoraProductSnapshot } from "@repo/shared/baljuora-sync";
import { DEFAULT_SALES_BASIS, calibrateSalesBasis, csRuleDeltas, parseBaljuoraDashboard, parsePeriods, parseRecentOrders, parseTopRows, type DashboardSalesLine } from "@repo/shared/baljuora-dashboard";
import { DEFAULT_CS_RULE, cleanCsRule, csRequestCounts, csRequestDate, csRuleCandidates, describeCsRule, effectiveOrderStatuses, inRecentWindow, recentWindowOf, type BaljuoraCsRequest } from "@repo/shared/baljuora-sales";
import { addDays, nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "baljuora-numbers-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
// 이 파일의 시나리오는 주문 동기화 기간 = '판매 개월 수'(예전 규칙)로 짰습니다. 세금계산서 때문에 부가세 신고 기간 첫날부터 늘 다시 읽는
// 규칙(2026-12-11, taxSyncStart)은 seller-settlement.route.test.ts에서 따로 봅니다.
const { setTaxSyncStartForTest } = await import("../services/baljuora-sync");
setTaxSyncStartForTest("9999-12-31");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const CATEGORY = "cat-domestic-farm";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sync_jobs", "baljuora_sync_store", "external_product_links", "baljuora_sales_lines", "baljuora_buyers"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM products WHERE id LIKE 'nb-%'");
  // 처음 설치 때 들어간 예시 상품은 지운 상품으로 둡니다(이 파일의 상품 순서만 보게 — 테스트용 임시 DB).
  await executeSql("UPDATE products SET deletedAt = COALESCE(deletedAt, '2000-01-01T00:00:00.000Z'), isVisible = 0 WHERE id NOT LIKE 'nb-%'");
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function api<T>(admin: string, path: string, method = "GET", body?: unknown) {
  const res = await fetchWithAuth(app, admin, path, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

async function runner(code: string, path = "", body?: unknown) {
  const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}${path}`, body === undefined ? { headers: { origin: "https://console.baljuora.com" } } : { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json().catch(() => null) as { data?: { plan?: Record<string, unknown> } } | null };
}

// 발주오라 상품 id(UUIDv7): 앞 48비트 = 만든 시각(ms)
function v7(iso: string, tail: string) {
  const hex = Date.parse(iso).toString(16).padStart(12, "0");
  const rest = tail.padEnd(18, "0").slice(0, 18);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${rest.slice(0, 3)}-8${rest.slice(3, 6)}-${rest.slice(6, 18)}`;
}

const insert = (id: string, code: string, name: string, createdAt: string) => executeSql(
  "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, displayOrder, createdAt) VALUES (?, ?, ?, NULL, '청도농원', 9000, 12000, 12000, NULL, 'autonomous', 'domestic', ?, 1, 0, 0, 1, 1, ?)",
  [id, code, name, CATEGORY, createdAt]
);

function snapshot(partial: Partial<BaljuoraProductSnapshot> & { id: string }): BaljuoraProductSnapshot {
  return { kind: "product", code: null, name: "", supplyPrice: 12000, consumerPrice: null, purchaseCost: 9000, groupPrice: null, imageUrls: [], isVisible: true, isSoldOut: false, updatedAt: "2026-11-27T00:00:00Z", categoryIds: [], ...partial };
}

async function compare(admin: string, batches: BaljuoraProductSnapshot[][]) {
  const created = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
  expect(created.ok).toBe(true);
  await runner(created.data.code);
  for (let index = 0; index < batches.length; index += 1) {
    const res = await runner(created.data.code, "/results", { final: index === batches.length - 1, snapshots: batches[index], categories: index === 0 ? [] : undefined });
    expect(res.status).toBe(200);
  }
  return created.data.job.id;
}

const ORDER_PATH = "/api/baljuora/admin/product-order";
type Order = { ids: string[]; comparedAt: string | null; total: number; linked: number; exact: number };

describe("상품 리스트 발주오라 번호: 발주오라 상품 리스트 순서(등록일시 최신순)", () => {
  // 발주오라: 하이웰(1월, 가장 먼저 등록 = 1번) · 같은 때 대량 등록한 두 상품(3월, 목록에서 '나중 줄'이 먼저) · DB센터에만 있는 상품(2월 등록)
  const BJ_OLD = v7("2026-01-05T01:00:00.000Z", "aaa");
  const BJ_BULK_TOP = v7("2026-03-02T02:00:00.000Z", "000000000000000000");
  const BJ_BULK_NEXT = v7("2026-03-02T02:00:00.000Z", "fff");
  async function seed() {
    await insert("nb-old", "NB-OLD", "하이웰 프리미엄 비 프로폴리스 3200 250캡슐", "2026-11-27 05:00:00");
    await insert("nb-top", "NB-TOP", "네이처맥스 셀지에이트 리포좀 글루타치온C 7000 맥스 (3g*14포)", "2026-11-27 05:00:00");
    await insert("nb-next", "NB-NEXT", "[본] 감귤 5kg", "2026-11-27 05:00:00");
    await insert("nb-dbonly", "NB-DBONLY", "DB센터에만 있는 상품", "2026-02-10 00:00:00");
  }

  it("비교(책갈피 1.11.0)가 보낸 등록일시·목록 순서대로 — 같은 때 등록한 상품은 발주오라 목록 순서, DB센터에만 있는 상품은 등록일시로 끼움", async () => {
    const admin = await adminToken();
    await seed();
    // 두 번에 나눠 보내도 목록 순서(position)를 그대로 씁니다. 묶음 상품은 순서에 넣지 않음.
    const jobId = await compare(admin, [
      [
        snapshot({ id: BJ_BULK_TOP, code: "NB-TOP", name: "네이처맥스", createdAt: "2026-03-02T02:00:00.000Z", position: 0 }),
        snapshot({ id: BJ_BULK_NEXT, code: "NB-NEXT", name: "감귤", createdAt: "2026-03-02T02:00:00.000Z", position: 1 })
      ],
      [
        snapshot({ id: "bundle-1", kind: "bundle", code: "NB-BUNDLE", name: "묶음", createdAt: "2026-02-01T00:00:00.000Z", position: 2 }),
        snapshot({ id: BJ_OLD, code: "NB-OLD", name: "하이웰", createdAt: "2026-01-05T01:00:00.000Z", position: 3 })
      ]
    ]);
    const order = await api<Order>(admin, ORDER_PATH);
    expect(order.status).toBe(200);
    expect(order.data.ids).toEqual(["nb-top", "nb-next", "nb-dbonly", "nb-old"]);
    expect(order.data).toMatchObject({ total: 4, linked: 3, exact: 3 });
    expect(order.data.comparedAt).not.toBeNull();
    // 번호(화면): 전체 4개 → 맨 위 4, 맨 아래 1 — 발주오라처럼 '목록 상품 수 − 순서'
    expect(order.data.ids.map((id, index, list) => [id, list.length - index])).toEqual([["nb-top", 4], ["nb-next", 3], ["nb-dbonly", 2], ["nb-old", 1]]);
    // 순서 기록은 끝난 작업 기록에 남기지 않고 따로 저장(작업 기록이 커지지 않게)
    const job = await executeSql("SELECT results FROM baljuora_sync_jobs WHERE id = ?", [jobId]);
    expect(JSON.parse(String(job.rows[0]?.results)).order).toBeUndefined();
    const stored = await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'baljuora_order'");
    expect(Object.keys(JSON.parse(String(stored.rows[0]?.value)).items).sort()).toEqual([BJ_BULK_NEXT, BJ_BULK_TOP, BJ_OLD].sort());
  });

  it("아직 1.11.0으로 비교한 적이 없으면 발주오라 상품 id(UUIDv7)의 시각으로 계산하고, 예전 책갈피 비교도 도착 순서(= 목록 순서)를 씁니다", async () => {
    const admin = await adminToken();
    await seed();
    // 예전 책갈피(등록일시·순서 없음): 도착 순서 = 발주오라 목록 순서
    await compare(admin, [[
      snapshot({ id: BJ_BULK_TOP, code: "NB-TOP", name: "네이처맥스" }),
      snapshot({ id: BJ_BULK_NEXT, code: "NB-NEXT", name: "감귤" }),
      snapshot({ id: BJ_OLD, code: "NB-OLD", name: "하이웰" })
    ]]);
    expect((await api<Order>(admin, ORDER_PATH)).data.ids).toEqual(["nb-top", "nb-next", "nb-dbonly", "nb-old"]);
    // 순서 기록이 없으면(이번 배포 전 비교만 있음) UUIDv7 시각 → 같은 ms면 발주오라 상품 id 큰 순서
    await executeSql("DELETE FROM baljuora_sync_store WHERE key = 'baljuora_order'");
    const fallback = await api<Order>(admin, ORDER_PATH);
    expect(fallback.data.ids).toEqual(["nb-next", "nb-top", "nb-dbonly", "nb-old"]);
    expect(fallback.data).toMatchObject({ comparedAt: null, linked: 3, exact: 0 });
  });

  it("마지막 비교에 없던 발주오라 상품(발주오라에서 지움)과 이어진 상품은 DB센터 등록일시로 끼우고, 로그인 없으면 401", async () => {
    const admin = await adminToken();
    await seed();
    await compare(admin, [[
      snapshot({ id: BJ_BULK_TOP, code: "NB-TOP", name: "네이처맥스", createdAt: "2026-03-02T02:00:00.000Z", position: 0 }),
      snapshot({ id: BJ_BULK_NEXT, code: "NB-NEXT", name: "감귤", createdAt: "2026-03-02T02:00:00.000Z", position: 1 }),
      snapshot({ id: BJ_OLD, code: "NB-OLD", name: "하이웰", createdAt: "2026-01-05T01:00:00.000Z", position: 2 })
    ]]);
    // 다음 비교에서 하이웰이 발주오라에서 사라짐 → DB센터 등록일시(2026-11-27)로 맨 위
    await compare(admin, [[
      snapshot({ id: BJ_BULK_TOP, code: "NB-TOP", name: "네이처맥스", createdAt: "2026-03-02T02:00:00.000Z", position: 0 }),
      snapshot({ id: BJ_BULK_NEXT, code: "NB-NEXT", name: "감귤", createdAt: "2026-03-02T02:00:00.000Z", position: 1 })
    ]]);
    expect((await api<Order>(admin, ORDER_PATH)).data.ids).toEqual(["nb-old", "nb-top", "nb-next", "nb-dbonly"]);
    const anonymous = await app.fetch(new Request(`http://localhost${ORDER_PATH}`));
    expect(anonymous.status).toBe(401);
  });
});

// ─── 발주오라 대시보드 숫자 ────────────────────────────────────────────────────

const today = seoulDateKey();
const month = today.slice(0, 7);
const firstDay = `${month}-01`;
const at = (date: string, hour = 3) => `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`;
const seoulDateKeyOf = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);

function line(id: string, partial: Record<string, unknown>) {
  return { id, orderId: `o-${id}`, orderedAt: at(firstDay), status: "delivered", productId: "bj-tm", productCode: null, productName: "토종 천마 70ml 30포", supplierId: "bj-sup", supplierName: "지리산마천농협", sellerId: "s-nado", sellerName: "나도건강", quantity: 1, netQuantity: 1, supplyPrice: 10000, purchaseCost: 9000, salesShippingFee: 0, purchaseShippingFee: 0, ...partial };
}

// 나도건강: 주문 o-1(상품 2줄) · 주문 o-2(전량 반품 처리된 줄) · 티젠아이: 1줄 · 취소 1줄 · 주문대기 1줄
const LINES = [
  line("a-1", { orderId: "o-1", quantity: 2, netQuantity: 2, salesShippingFee: 3000, purchaseShippingFee: 3000 }),
  line("a-2", { orderId: "o-1", productId: "bj-msm", productName: "관절건강 MSM 30포", supplyPrice: 5000, purchaseCost: 4500 }),
  line("a-3", { orderId: "o-2", supplyPrice: 7000, netQuantity: 0, salesShippingFee: 3000 }),
  line("b-1", { orderId: "o-3", sellerId: "s-tzen", sellerName: "티젠아이", supplyPrice: 20000, purchaseCost: 18000, salesShippingFee: 4000, purchaseShippingFee: 4000 }),
  line("c-1", { orderId: "o-4", status: "cancelled", supplyPrice: 99000 }),
  line("d-1", { orderId: "o-5", status: "pending", supplyPrice: 55000 })
];

const BUYERS = [
  { id: "s-nado", companyName: "나도건강", representativeName: "나대표", businessNumber: "123-45-67890", status: "ACTIVE" },
  { id: "s-tzen", companyName: "티젠아이", representativeName: "티대표", businessNumber: "222-33-44444", status: "ACTIVE" }
];

// 발주오라 대시보드 응답(칸 이름은 흉내): 배송비 포함 · 주문 상품 줄 수(전량 반품 줄·취소·주문대기 뺌)
function dashboard(sellers: Array<{ sellerName: string; orderCount: number; totalAmount: number }>) {
  return {
    at: new Date().toISOString(),
    page: "/doogofood/dashboard",
    responses: [
      { endpoint: "statistics/recent-orders", params: {}, fromPage: true, status: 200, data: { pending: 1, accepted: 0, purchased: 0, preparing: 0, shipping: 1, delivered: 3, total: 4, cancelled: 1, returned: 0, exchanged: 0 } },
      { endpoint: "statistics/summary-by-period", params: {}, fromPage: true, status: 200, data: { thisMonth: { sales: 52000, purchase: 47500, margin: 4500 } } },
      { endpoint: "statistics/top-sellers", params: { limit: "5" }, fromPage: true, status: 200, data: sellers },
      { endpoint: "statistics/top-products", params: {}, fromPage: true, status: 404, error: "Not Found" },
      { endpoint: "orders/items", params: {}, fromPage: false, status: 200, data: { 아무것: 1 } }
    ]
  };
}

// 발주오라 통계 한 줄 — 운영 응답 칸 이름 그대로(2026-11-29 운영 기록: 월별 통계·기간별 매출·매출처/상품 TOP 공통)
type StatsInput = { count: number; cs: number; gross: number; shipping: number; csAmount: number; purchaseGross: number; purchaseShipping: number; purchaseCs: number; targetText?: string };
const ZERO_STATS: StatsInput = { count: 0, cs: 0, gross: 0, shipping: 0, csAmount: 0, purchaseGross: 0, purchaseShipping: 0, purchaseCs: 0 };
function stats(values: StatsInput) {
  const actualSales = values.gross + values.shipping - values.csAmount;
  const actualPurchase = values.purchaseGross + values.purchaseShipping - values.purchaseCs;
  return {
    ...(values.targetText ? { targetText: values.targetText } : {}),
    totalCount: values.count,
    totalCs: values.cs,
    salesAmount: values.gross,
    salesShippingFeeAmount: values.shipping,
    salesCsAmount: -values.csAmount,
    salesVoucherAmount: 0,
    actualSalesAmount: actualSales,
    purchaseAmount: values.purchaseGross,
    purchaseShippingFeeAmount: values.purchaseShipping,
    purchaseCsAmount: -values.purchaseCs,
    purchaseVoucherAmount: 0,
    actualPurchaseAmount: actualPurchase,
    totalmargin: actualSales - actualPurchase
  };
}

// 운영과 같은 모양의 발주오라 대시보드 응답(LINES는 모두 이번 달 1일 주문 — 오늘·어제가 1일이면 그날 숫자도 같음)
function realDashboard(input: { month: StatsInput; sellers: StatsInput[]; products: StatsInput[] }) {
  const yesterday = addDays(today, -1);
  return {
    at: new Date().toISOString(),
    page: "/doogofood/dashboard",
    responses: [
      { endpoint: "statistics/recent-orders", params: {}, fromPage: true, status: 200, data: { totalOrderItemCount: 4, pendingOrderItemCount: 1, acceptedOrderItemCount: 0, purchasedOrderItemCount: 0, preparingOrderItemCount: 0, shippingOrderItemCount: 0, deliveredOrderItemCount: 4, csCancelCount: 1, csExchangeCount: 0, csReturnCount: 1 } },
      { endpoint: "statistics/summary-by-period", params: {}, fromPage: true, status: 200, data: { today: stats(firstDay === today ? input.month : ZERO_STATS), yesterday: stats(firstDay === yesterday ? input.month : ZERO_STATS), thisMonth: stats(input.month), lastMonth: stats(ZERO_STATS) } },
      { endpoint: "statistics/top-sellers", params: { limit: "5" }, fromPage: true, status: 200, data: input.sellers.map(stats) },
      { endpoint: "statistics/top-products", params: { limit: "5" }, fromPage: true, status: 200, data: input.products.map(stats) }
    ]
  };
}

async function salesSync(admin: string, dashboardPayload: unknown, lines: unknown[] = LINES) {
  const created = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "sales", months: 2 });
  expect(created.ok).toBe(true);
  const start = await runner(created.data.code);
  // 판매 작업은 발주오라 대시보드 숫자도 읽으라고 알려 줌(책갈피 1.11.0)
  expect(start.body?.data?.plan).toMatchObject({ type: "sales", start: `${nextMonthKey(month, -1)}-01`, end: today, dashboard: true });
  await runner(created.data.code, "/results", { final: false, dashboard: dashboardPayload });
  await runner(created.data.code, "/results", { final: false, buyers: BUYERS });
  await runner(created.data.code, "/results", { final: false, salesLines: lines });
  await runner(created.data.code, "/results", { final: true, salesDone: { complete: true, error: null } });
  return created.data.job.id;
}

type Official = {
  available: boolean;
  view: { recentOrders: { items: Array<{ key: string; label: string; count: number }> } | null; periods: Array<{ key: string; sales: number | null; purchase: number | null; margin: number | null }> | null; topSellers: { period: { key: string }; rows: Array<{ name: string; orders: number | null; amount: number | null }> } | null; topProducts: unknown; errors: Array<{ endpoint: string; status: number }> };
  ours: {
    periods: Array<{ key: string; sales: number | null; orders?: number | null; cs?: number | null; gross?: number | null; shipping?: number | null; csAmount?: number | null; purchase: number | null; purchaseGross?: number | null; purchaseShipping?: number | null; purchaseCs?: number | null; margin: number | null; ours: { sales: number; purchase: number; margin: number; orders: number; csLines: number; gross: number; shipping: number; csAmount: number; purchaseGross: number; purchaseShipping: number; purchaseCs: number } }>;
    sellers: Array<{ name: string; orders: number | null; amount: number | null; ours: { orders: number; amount: number } | null }>;
    products: Array<{ name: string; quantity: number | null; orders?: number | null; amount: number | null; ours: { orders: number; quantity: number; amount: number } | null }>;
  };
  recentOurs: { total: number; cancelled: number; csLines: number } | null;
  basis: Record<string, unknown>;
  basisText: string;
  calibration: { score: number; total: number; v?: number; lazy?: boolean } | null;
};

type SalesSummaryView = {
  totals: { amount: number; orders: number; gross: number; shipping: number; returnAmount: number; csLines: number; purchase: number };
  official: { sales: number | null; orders?: number | null; cs?: number | null; gross?: number | null; shipping?: number | null; csAmount?: number | null; purchase: number | null; margin: number | null } | null;
  topBuyers: Array<{ name: string; amount: number; orders: number }>;
  basisText: string;
};

describe("발주오라 대시보드 숫자와 DB센터 판매 숫자 맞추기", () => {
  it("주문 동기화 때 읽은 대시보드 숫자를 그대로 보여 주고, 같은 기준(배송비 포함 · 주문 상품 줄 수)의 DB센터 계산과 칸마다 맞춰 봅니다", async () => {
    const admin = await adminToken();
    const before = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    // 기본 기준 = 발주오라 월별 통계 방식(2026-11-29): 주문건수는 취소·반품 줄도 셈
    expect(before.data).toMatchObject({ available: false, basisText: "배송비 포함 · 취소·반품은 발주오라 금액 그대로 · 주문 상품 줄 수 · 취소·반품 줄도 셈 · 주문대기 뺌" });

    // 이번 달(LINES, 취소 c-1·주문대기 d-1 뺌): 4줄(전량 반품 a-3 포함) · 매출 52,000 + 배송비 10,000 − 취소·반품 7,000 = 실매출 55,000 ·
    // 매입 49,500 + 매입 배송비 7,000 − 매입 취소·반품 9,000 = 실매입 47,500 · 마진 7,500
    // 나도건강 3줄(a-1 23,000 · a-2 5,000 · a-3 배송비 3,000) 31,000 · 티젠아이 1줄 24,000 · 토종 천마 3줄 50,000 · MSM 1줄 5,000
    await salesSync(admin, realDashboard({
      month: { count: 4, cs: 1, gross: 52000, shipping: 10000, csAmount: 7000, purchaseGross: 49500, purchaseShipping: 7000, purchaseCs: 9000 },
      sellers: [
        { targetText: "나도건강", count: 3, cs: 1, gross: 32000, shipping: 6000, csAmount: 7000, purchaseGross: 31500, purchaseShipping: 3000, purchaseCs: 9000 },
        { targetText: "티젠아이", count: 1, cs: 0, gross: 20000, shipping: 4000, csAmount: 0, purchaseGross: 18000, purchaseShipping: 4000, purchaseCs: 0 }
      ],
      products: [
        { targetText: "토종 천마 70ml 30포", count: 3, cs: 1, gross: 47000, shipping: 10000, csAmount: 7000, purchaseGross: 45000, purchaseShipping: 7000, purchaseCs: 9000 },
        { targetText: "관절건강 MSM 30포", count: 1, cs: 0, gross: 5000, shipping: 0, csAmount: 0, purchaseGross: 4500, purchaseShipping: 0, purchaseCs: 0 }
      ]
    }));
    const official = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    expect(official.status).toBe(200);
    expect(official.data.available).toBe(true);
    expect(official.data.basis).toEqual(DEFAULT_SALES_BASIS);
    // 매출처 4칸 + 기간(오늘·어제·이번달·저번달 × 실매출·주문건수·실매입) 12칸 + 상품 4칸 — 모두 같음
    expect(official.data.calibration).toMatchObject({ score: 20, total: 20, v: 4 });
    expect(official.data.view.recentOrders?.items.map((item) => [item.label, item.count])).toEqual([["주문대기", 1], ["주문접수", 0], ["발주완료", 0], ["배송준비중", 0], ["배송중", 0], ["배송완료", 4], ["전체주문", 4], ["취소", 1], ["반품", 1], ["교환", 0]]);
    expect(official.data.view.topSellers?.period.key).toBe("thisMonth");
    expect(official.data.ours.sellers.map((row) => [row.name, row.orders, row.ours?.orders, row.amount, row.ours?.amount])).toEqual([["나도건강", 3, 3, 31000, 31000], ["티젠아이", 1, 1, 24000, 24000]]);
    // 상품별 매출은 수량 칸 없이 주문건수(totalCount)
    expect(official.data.ours.products.map((row) => [row.name, row.quantity, row.orders, row.ours?.orders, row.amount, row.ours?.amount])).toEqual([["토종 천마 70ml 30포", null, 3, 3, 50000, 50000], ["관절건강 MSM 30포", null, 1, 1, 5000, 5000]]);
    // 기간별 매출: 발주오라 월별 통계 칸마다 DB센터 계산과 같음
    const thisMonth = official.data.ours.periods.find((row) => row.key === "thisMonth")!;
    expect(thisMonth).toMatchObject({ sales: 55000, orders: 4, cs: 1, gross: 52000, shipping: 10000, csAmount: 7000, purchase: 47500, purchaseGross: 49500, purchaseShipping: 7000, purchaseCs: 9000, margin: 7500 });
    expect(thisMonth.ours).toMatchObject({ sales: 55000, orders: 4, csLines: 1, gross: 52000, shipping: 10000, csAmount: 7000, purchase: 47500, purchaseGross: 49500, purchaseShipping: 7000, purchaseCs: 9000, margin: 7500 });
    expect(official.data.view.errors).toEqual([]);

    // 판매 현황: 발주오라 기간(이번 달)과 같으면 발주오라 숫자 그대로 + DB센터 계산도 같음, 매출처 순위도 같은 기준
    const summary = await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${firstDay}&to=${today}`);
    expect(summary.data.official).toMatchObject({ sales: 55000, orders: 4, cs: 1, gross: 52000, shipping: 10000, csAmount: 7000, purchase: 47500, margin: 7500 });
    expect(summary.data.totals).toMatchObject({ amount: 55000, orders: 4, gross: 52000, shipping: 10000, returnAmount: 7000, csLines: 1, purchase: 47500 });
    expect(summary.data.topBuyers.map((row) => [row.name, row.orders, row.amount])).toEqual([["나도건강", 3, 31000], ["티젠아이", 1, 24000]]);
    // 발주오라 기간이 아니면 발주오라 숫자 없음
    expect((await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${addDays(firstDay, -40)}&to=${addDays(firstDay, -35)}`)).data.official).toBeNull();
    // 운영 홈 주문 동기화 요약: 발주오라 대시보드 '최근 7일간 주문 현황' 그대로
    const ops = await api<{ orders: { official: { items: Array<{ key: string; count: number }> } | null } }>(admin, "/api/baljuora/admin/ops-sync");
    expect(ops.data.orders.official?.items.find((item) => item.key === "total")?.count).toBe(4);

    // 예전(v1) 규칙으로 고른 기준이 저장돼 있어도 저장된 발주오라 숫자로 다시 고릅니다(운영이 아니면 저장하지 않고 이 서버 메모리에만).
    await executeSql("UPDATE baljuora_sync_store SET value = ? WHERE key = 'sales_basis'", [JSON.stringify({ basis: { pending: false, lines: "net", count: "lines", amount: "netShip" }, at: "2026-11-29T03:24:00.000Z", jobId: null, score: 2, total: 4, sellers: 2, periods: 0, products: 0 })]);
    const relearned = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    expect(relearned.data.basis).toEqual(DEFAULT_SALES_BASIS);
    expect(relearned.data.calibration).toMatchObject({ v: 4, lazy: true, score: 20, total: 20 });
    const storedRow = (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'sales_basis'")).rows[0] as { value: string };
    expect(JSON.parse(storedRow.value).v).toBeUndefined();
  });

  it("상품별 매출: 발주오라 '주문' 숫자가 주문 수량 합이면 DB센터도 수량으로 맞춰 보고(2026-11-30 운영), 상품 사진(연결 상품 → 같은 이름 상품)을 붙입니다", async () => {
    const admin = await adminToken();
    // 토종 천마는 판매 줄이 연결된 DB센터 상품(baljuora-<발주오라 id>)에 사진, MSM은 연결이 없고 같은 이름 DB센터 상품에 사진
    const withImage = (id: string, name: string, imageUrl: string) => executeSql(
      "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, displayOrder, createdAt) VALUES (?, ?, ?, ?, '지리산마천농협', 9000, 12000, 12000, NULL, 'autonomous', 'domestic', ?, 1, 0, 0, 1, 1, ?)",
      [id, id.toUpperCase(), name, imageUrl, CATEGORY, at(firstDay)]
    );
    await withImage("baljuora-bj-tm", "토종 천마 70ml 30포", "https://img.example/tm.jpg");
    await withImage("p-msm", "관절건강 MSM 30포", "https://img.example/msm.jpg");
    try {
      // 토종 천마 판매 줄 3개(a-1 2개 · a-3 1개(전량 반품) · b-1 1개) → 주문 수량 4개 · 남은 수량 3개 · 줄 3개, 발주오라 '주문' 4 = 주문 수량
      await salesSync(admin, realDashboard({
        month: { count: 4, cs: 1, gross: 52000, shipping: 10000, csAmount: 7000, purchaseGross: 49500, purchaseShipping: 7000, purchaseCs: 9000 },
        sellers: [
          { targetText: "나도건강", count: 3, cs: 1, gross: 32000, shipping: 6000, csAmount: 7000, purchaseGross: 31500, purchaseShipping: 3000, purchaseCs: 9000 },
          { targetText: "티젠아이", count: 1, cs: 0, gross: 20000, shipping: 4000, csAmount: 0, purchaseGross: 18000, purchaseShipping: 4000, purchaseCs: 0 }
        ],
        products: [
          { targetText: "토종 천마 70ml 30포", count: 4, cs: 1, gross: 47000, shipping: 10000, csAmount: 7000, purchaseGross: 45000, purchaseShipping: 7000, purchaseCs: 9000 },
          { targetText: "관절건강 MSM 30포", count: 1, cs: 0, gross: 5000, shipping: 0, csAmount: 0, purchaseGross: 4500, purchaseShipping: 0, purchaseCs: 0 }
        ]
      }));
      const official = await api<Official & { productCountText: string | null; ours: Official["ours"] & { productCount: string; products: Array<{ imageUrl?: string | null }> } }>(admin, "/api/baljuora/admin/sales/official");
      expect(official.data.ours.productCount).toBe("grossQuantity");
      expect(official.data.productCountText).toBe("주문 수량(개)");
      expect(official.data.ours.products.map((row) => [row.name, row.orders, row.ours?.orders, row.amount, row.ours?.amount, row.imageUrl])).toEqual([
        ["토종 천마 70ml 30포", 4, 4, 50000, 50000, "https://img.example/tm.jpg"],
        ["관절건강 MSM 30포", 1, 1, 5000, 5000, "https://img.example/msm.jpg"]
      ]);
      // 매출처 TOP의 주문건수는 그대로 줄 수
      expect(official.data.ours.sellers.map((row) => [row.name, row.orders, row.ours?.orders])).toEqual([["나도건강", 3, 3], ["티젠아이", 1, 1]]);
    } finally {
      // 다른 테스트의 판매 줄이 이 상품과 이어지지 않게(beforeEach는 상품 표를 비우지 않음)
      await executeSql("DELETE FROM products WHERE id IN ('baljuora-bj-tm', 'p-msm')");
    }
  });

  it("발주오라 매입전표(주문 줄이 아닌 직접 넣은 금액)는 DB센터 실매입·마진 계산에 그대로 더해 견줍니다(2026-11-30 운영: 저번달 실매입만 3,500원 차이)", async () => {
    const admin = await adminToken();
    const payload = realDashboard({
      month: { count: 4, cs: 1, gross: 52000, shipping: 10000, csAmount: 7000, purchaseGross: 49500, purchaseShipping: 7000, purchaseCs: 9000 },
      sellers: [{ targetText: "나도건강", count: 3, cs: 1, gross: 32000, shipping: 6000, csAmount: 7000, purchaseGross: 31500, purchaseShipping: 3000, purchaseCs: 9000 }],
      products: []
    });
    // 이번달에 매입전표 −3,500원: 발주오라 실매입 47,500 → 44,000, 마진 7,500 → 11,000
    const period = payload.responses.find((item) => item.endpoint === "statistics/summary-by-period")!.data as Record<string, Record<string, number>>;
    period.thisMonth = { ...period.thisMonth, purchaseVoucherAmount: -3500, actualPurchaseAmount: period.thisMonth.actualPurchaseAmount - 3500, totalmargin: period.thisMonth.totalmargin + 3500 };
    await salesSync(admin, payload);
    const official = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    const thisMonth = official.data.ours.periods.find((row) => row.key === "thisMonth")!;
    expect(thisMonth).toMatchObject({ purchase: 44000, purchaseGross: 49500, purchaseShipping: 7000, purchaseCs: 9000, margin: 11000 });
    expect(thisMonth.ours).toMatchObject({ purchase: 44000, purchaseGross: 49500, purchaseShipping: 7000, purchaseCs: 9000, sales: 55000, margin: 11000 });
    // 기준 고르기에서도 전표를 더한 실매입이 같은 칸으로 셈(매출처 2칸 + 기간 12칸 모두 같음)
    expect(official.data.calibration).toMatchObject({ score: 14, total: 14 });
  });

  it("발주오라가 전량 취소·반품된 줄의 배송비를 취소/반품(환불)에 넣으면 그 기준을 골라, 공급사 정산·거래명세서 배송비도 같은 규칙으로 셉니다", async () => {
    const admin = await adminToken();
    // a-3(전량 반품)에 매입 배송비 2,500원 — 발주오라는 매출 배송비 3,000원·매입 배송비 2,500원을 취소/반품에 넣음
    const lines = LINES.map((item) => item.id === "a-3" ? { ...item, purchaseShippingFee: 2500 } : item);
    await salesSync(admin, realDashboard({
      month: { count: 4, cs: 1, gross: 52000, shipping: 10000, csAmount: 10000, purchaseGross: 49500, purchaseShipping: 9500, purchaseCs: 11500 },
      sellers: [
        { targetText: "나도건강", count: 3, cs: 1, gross: 32000, shipping: 6000, csAmount: 10000, purchaseGross: 31500, purchaseShipping: 5500, purchaseCs: 11500 },
        { targetText: "티젠아이", count: 1, cs: 0, gross: 20000, shipping: 4000, csAmount: 0, purchaseGross: 18000, purchaseShipping: 4000, purchaseCs: 0 }
      ],
      products: [
        { targetText: "토종 천마 70ml 30포", count: 3, cs: 1, gross: 47000, shipping: 10000, csAmount: 10000, purchaseGross: 45000, purchaseShipping: 9500, purchaseCs: 11500 },
        { targetText: "관절건강 MSM 30포", count: 1, cs: 0, gross: 5000, shipping: 0, csAmount: 0, purchaseGross: 4500, purchaseShipping: 0, purchaseCs: 0 }
      ]
    }), lines);
    const official = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    expect(official.data.basis).toEqual({ ...DEFAULT_SALES_BASIS, amount: "netShipRefund" });
    expect(official.data.basisText).toBe("배송비 포함(전량 취소·반품 줄 배송비는 뺌) · 주문 상품 줄 수 · 취소·반품 줄도 셈 · 주문대기 뺌");
    expect(official.data.calibration).toMatchObject({ score: 20, total: 20 });
    const thisMonth = official.data.ours.periods.find((row) => row.key === "thisMonth")!;
    expect(thisMonth.ours).toMatchObject({ sales: 52000, csAmount: 10000, purchase: 47500, purchaseShipping: 9500, purchaseCs: 11500, margin: 4500 });
    const summary = await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${firstDay}&to=${today}`);
    expect(summary.data.totals).toMatchObject({ amount: 52000, returnAmount: 10000, purchase: 47500 });

    // 공급사 정산·거래명세서: 전량 반품된 a-3의 매입 배송비 2,500원은 지급하지 않음(장부 = 거래명세서)
    const invoice = await api<{ totals: { shippingFee: number; goodsAmount: number }; settlement: { shippingFee: number; matches: boolean }; lines: Array<{ id: string; shippingFee: number }> }>(admin, `/api/baljuora/admin/settlements/invoice?kind=daily&period=${firstDay}&supplier=${encodeURIComponent("지리산마천농협")}`);
    expect(invoice.status).toBe(200);
    expect(invoice.data.totals.shippingFee).toBe(3000 + 4000);
    expect(invoice.data.settlement).toMatchObject({ shippingFee: 3000 + 4000, matches: true });
    expect(invoice.data.lines.find((item) => item.id === "a-3")?.shippingFee).toBe(0);
  });

  it("최근 주문 목록: 상태 탭(취소·반품이 있어도 상태대로)·취소·반품 탭·검색·쪽 나누기 — 받는 사람 정보 없이 매출처·공급사", async () => {
    const admin = await adminToken();
    const recentLine = (id: string, hour: number, partial: Record<string, unknown>) => line(id, { orderId: `o-${id}`, orderedAt: at(today, hour), ...partial });
    const recentLines = [
      recentLine("r-1", 1, { status: "pending" }),
      recentLine("r-2", 2, { status: "accepted", productId: "bj-msm", productName: "관절건강 MSM 30포", sellerId: "s-tzen", sellerName: "티젠아이" }),
      recentLine("r-3", 3, { status: "delivered", quantity: 2, netQuantity: 0, salesShippingFee: 3000 }),
      recentLine("r-4", 4, { status: "delivered", quantity: 3, netQuantity: 2 }),
      recentLine("r-5", 5, { status: "cancelled" }),
      recentLine("r-6", 6, { status: "shipping", supplierName: "김공장" }),
      recentLine("r-7", 7, { status: "delivered" }),
      recentLine("r-8", 8, { status: "delivered" }),
      recentLine("r-9", 9, { status: "delivered" }),
      line("r-old", { orderId: "o-old", orderedAt: at(addDays(today, -10)), status: "delivered" })
    ];
    await salesSync(admin, dashboard([]), recentLines);
    const from = addDays(today, -6);
    type List = { counts: Record<string, number>; total: number; page: number; pages: number; size: number; items: Array<{ id: string; orderNumber: string; statusKey: string; statusLabel: string; sellerName: string; supplierName: string; quantity: number; netQuantity: number; csQuantity: number; amount: number; salesShippingFee: number }> };
    const list = (query: string) => api<List>(admin, `/api/baljuora/admin/sales/orders?from=${from}&to=${today}&${query}`);

    const all = await list("status=all&size=5");
    expect(all.status).toBe(200);
    expect(all.data.counts).toMatchObject({ all: 8, pending: 1, accepted: 1, purchased: 0, preparing: 0, shipping: 1, delivered: 5, cancelled: 1, cs: 3, other: 0 });
    expect(all.data).toMatchObject({ total: 8, page: 1, pages: 2, size: 5 });
    // 새 주문 먼저(주문 시각 늦은 순), 취소 상태(r-5)는 전체에 없음
    expect(all.data.items.map((item) => item.id)).toEqual(["r-9", "r-8", "r-7", "r-6", "r-4"]);
    expect((await list("status=all&size=5&page=2")).data.items.map((item) => item.id)).toEqual(["r-3", "r-2", "r-1"]);
    expect(all.data.items[0]!.orderNumber).toMatch(/^[0-9A-Z]{6}$/);
    // 배송완료: 전량 반품된 r-3도 배송완료(취소·반품 2개 표시), 일부 반품 r-4는 남은 2개 금액
    const delivered = await list("status=delivered");
    expect(delivered.data.items.filter((item) => item.id === "r-3" || item.id === "r-4").map((item) => [item.id, item.statusLabel, item.quantity, item.csQuantity, item.amount])).toEqual([["r-4", "배송완료", 3, 1, 20000], ["r-3", "배송완료", 2, 2, 0]]);
    // 취소·반품: 상태가 취소인 줄 + 남은 수량이 적은 줄
    const cs = await list("status=cs");
    expect(cs.data.items.map((item) => [item.id, item.statusLabel, item.csQuantity])).toEqual([["r-5", "취소", 1], ["r-4", "배송완료", 1], ["r-3", "배송완료", 2]]);
    // 검색: 상품명·매출처·공급사
    const tzen = await list("status=all&q=" + encodeURIComponent("티젠"));
    expect(tzen.data.counts.all).toBe(1);
    expect(tzen.data.items.map((item) => [item.id, item.sellerName, item.supplierName])).toEqual([["r-2", "티젠아이", "지리산마천농협"]]);
    expect((await list("status=all&q=" + encodeURIComponent("김공장"))).data.items.map((item) => item.id)).toEqual(["r-6"]);
    // 받는 사람 이름·연락처·주소 칸은 보내지 않음
    expect(Object.keys(all.data.items[0]!).some((key) => /recipient|receiver|phone|address/i.test(key))).toBe(false);
    // 운영 홈 '최근 7일간 주문 현황'(DB센터 주문 줄)도 같은 규칙
    const ops = await api<{ orders: { recent: { total: number; cancelled: number; csLines: number; byStatus: Array<{ status: string; lines: number }> } | null } }>(admin, "/api/baljuora/admin/ops-sync");
    expect(ops.data.orders.recent).toMatchObject({ total: 8, cancelled: 1, csLines: 3 });
    expect(ops.data.orders.recent?.byStatus.find((item) => item.status === "delivered")?.lines).toBe(5);

    expect((await list("status=wrong")).status).toBe(400);
    expect((await api(admin, `/api/baljuora/admin/sales/orders?from=2026-13-01&to=${today}`)).status).toBe(400);
    const anonymous = await app.fetch(new Request(`http://localhost/api/baljuora/admin/sales/orders`));
    expect(anonymous.status).toBe(401);
  });

  it("발주오라가 다른 기준(배송비 뺌·주문 수)으로 세면 그 기준을 골라 판매 현황도 같은 숫자로 보여 줍니다", async () => {
    const admin = await adminToken();
    // 나도건강: 주문 o-1·o-2 = 2건, 배송비 뺀 금액 20,000 + 5,000 = 25,000 · 티젠아이 1건 20,000
    await salesSync(admin, dashboard([{ sellerName: "나도건강", orderCount: 2, totalAmount: 25000 }, { sellerName: "티젠아이", orderCount: 1, totalAmount: 20000 }]));
    const official = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    expect(official.data.basis).toMatchObject({ amount: "net" });
    expect(official.data.basisText.startsWith("배송비 뺌")).toBe(true);
    expect(official.data.ours.sellers.every((row) => row.ours?.amount === row.amount && row.ours?.orders === row.orders)).toBe(true);
    const summary = await api<{ topBuyers: Array<{ name: string; amount: number }> }>(admin, `/api/baljuora/admin/sales/summary?from=${firstDay}&to=${today}`);
    expect(summary.data.topBuyers.map((row) => [row.name, row.amount])).toEqual([["나도건강", 25000], ["티젠아이", 20000]]);
  });

  it("하나도 맞지 않으면(발주오라 응답을 잘못 읽음) 기준을 바꾸지 않습니다", async () => {
    const admin = await adminToken();
    await salesSync(admin, { at: new Date().toISOString(), page: null, responses: [{ endpoint: "statistics/top-sellers", params: {}, fromPage: false, status: 200, data: [{ sellerName: "나도건강", orderCount: 77, totalAmount: 1 }] }] });
    const official = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    expect(official.data.basis).toEqual(DEFAULT_SALES_BASIS);
    expect(official.data.calibration).toBeNull();
  });

  // ─── 2026-11-29 3차: 발주오라 취소·반품 요청 금액 그대로(책갈피 1.13.0, migration 039) ───────────────────────────
  // 운영 신고: 배포 뒤에도 매출 취소/반품 발주오라 −1,402,725 · DB센터 1,424,395(전량 취소 줄 배송비를 모두 환불로 짐작) — 발주오라는
  // 취소 요청마다 배송비 환불(returnSalesShippingFee)·회수비(collectionSalesShippingFee)를 따로 셉니다(전량 취소라도 배송비 일부만 환불).
  const cancelCs = (quantity: number, supply: number, purchase: number, salesShip: number, purchaseShip: number, status = "confirmed") => ({ type: "cancel", status, quantity, at: at(firstDay, 5), supply, purchase, salesShip, salesCollect: null, purchaseShip, purchaseCollect: null });
  const returnCs = (quantity: number, supply: number, purchase: number, ship: [number, number, number, number], status = "confirmed") => ({ type: "return", status, quantity, at: at(firstDay, 6), supply, purchase, salesShip: ship[0], salesCollect: ship[1], purchaseShip: ship[2], purchaseCollect: ship[3] });

  it("발주오라 취소·반품 요청 금액(배송비 환불·회수비)을 그대로 가져와 실매출·실매입·마진과 공급사 정산 배송비를 발주오라와 똑같이 맞춥니다", async () => {
    const admin = await adminToken();
    // x-2: 전량 취소인데 매출 배송비 3,000원 중 1,330원만 환불(매입 배송비 2,500원 중 1,000원) · x-3: 1개 반품(배송비 환불 = 회수비) ·
    // x-4: 반품 접수만(완료 전 — 남은 수량 그대로라 셈에 넣지 않음)
    const lines = [
      line("x-1", { orderId: "o-x1", quantity: 2, netQuantity: 2, salesShippingFee: 3000, purchaseShippingFee: 3000, orderStatus: "delivered", cs: [] }),
      line("x-2", { orderId: "o-x2", status: "accepted", supplyPrice: 7000, purchaseCost: 6000, netQuantity: 0, salesShippingFee: 3000, purchaseShippingFee: 2500, orderStatus: "cancelled", cs: [cancelCs(1, 7000, 6000, 1330, 1000)] }),
      line("x-3", { orderId: "o-x3", quantity: 3, netQuantity: 2, supplyPrice: 5000, purchaseCost: 4500, orderStatus: "delivered", cs: [returnCs(1, 5000, 4500, [3000, 3000, 2500, 2500])] }),
      line("x-4", { orderId: "o-x4", sellerId: "s-tzen", sellerName: "티젠아이", supplyPrice: 20000, purchaseCost: 18000, salesShippingFee: 4000, purchaseShippingFee: 4000, orderStatus: "delivered", cs: [returnCs(1, 20000, 18000, [0, 0, 0, 0], "received")] })
    ];
    // 매출 62,000 + 배송비 10,000 − 취소·반품(7,000 + 1,330 + 5,000 + 0) 13,330 = 실매출 58,670 ·
    // 매입 55,500 + 매입 배송비 9,500 − 매입 취소·반품(6,000 + 1,000 + 4,500 + 0) 11,500 = 실매입 53,500 · 마진 5,170
    const month = { count: 4, cs: 2, gross: 62000, shipping: 10000, csAmount: 13330, purchaseGross: 55500, purchaseShipping: 9500, purchaseCs: 11500 };
    await salesSync(admin, realDashboard({
      month,
      sellers: [
        { targetText: "나도건강", count: 3, cs: 2, gross: 42000, shipping: 6000, csAmount: 13330, purchaseGross: 37500, purchaseShipping: 5500, purchaseCs: 11500 },
        { targetText: "티젠아이", count: 1, cs: 0, gross: 20000, shipping: 4000, csAmount: 0, purchaseGross: 18000, purchaseShipping: 4000, purchaseCs: 0 }
      ],
      products: [{ targetText: "토종 천마 70ml 30포", ...month }]
    }), lines);
    // 저장: 요청 그대로(csJson) + 완료된 요청 금액
    const stored = (await executeSql("SELECT id, orderStatus, csJson, csSalesAmount, csSalesShipping, csPurchaseAmount, csPurchaseShipping FROM baljuora_sales_lines WHERE id LIKE 'x-%' ORDER BY id")).rows as unknown as Array<Record<string, unknown>>;
    expect(stored.map((row) => [row.id, row.orderStatus, row.csSalesAmount, row.csSalesShipping, row.csPurchaseAmount, row.csPurchaseShipping])).toEqual([
      ["x-1", "delivered", 0, 0, 0, 0],
      ["x-2", "cancelled", 8330, 1330, 7000, 1000],
      ["x-3", "delivered", 5000, 0, 4500, 0],
      ["x-4", "delivered", 0, 0, 0, 0]
    ]);
    expect(JSON.parse(String(stored[1]!.csJson))).toEqual([expect.objectContaining({ type: "cancel", status: "confirmed", quantity: 1, supply: 7000, salesShip: 1330, purchaseShip: 1000 })]);

    const official = await api<Official & { csCoverage: Record<string, { lines: number; exact: number }> }>(admin, "/api/baljuora/admin/sales/official");
    // 예전 짐작 기준(netShip 12,000 · netShipRefund 15,000)으로는 취소·반품이 맞지 않고, 발주오라 금액 그대로(exact)만 모두 같음
    expect(official.data.basis).toEqual(DEFAULT_SALES_BASIS);
    expect(official.data.basis.amount).toBe("exact");
    expect(official.data.calibration).toMatchObject({ v: 4, score: 18, total: 18 });
    const thisMonth = official.data.ours.periods.find((row) => row.key === "thisMonth")!;
    expect(thisMonth).toMatchObject({ sales: 58670, csAmount: 13330, purchase: 53500, purchaseCs: 11500, margin: 5170 });
    expect(thisMonth.ours).toMatchObject({ sales: 58670, orders: 4, csLines: 2, gross: 62000, shipping: 10000, csAmount: 13330, purchase: 53500, purchaseGross: 55500, purchaseShipping: 9500, purchaseCs: 11500, margin: 5170 });
    expect(official.data.csCoverage.thisMonth).toEqual({ lines: 4, exact: 4 });
    expect(official.data.ours.sellers.map((row) => [row.name, row.ours?.orders, row.ours?.amount])).toEqual([["나도건강", 3, 34670], ["티젠아이", 1, 24000]]);

    // 판매 현황 합계도 같은 금액
    const summary = await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${firstDay}&to=${today}`);
    expect(summary.data.totals).toMatchObject({ amount: 58670, returnAmount: 13330, purchase: 53500, orders: 4, csLines: 2 });

    // 공급사 정산·거래명세서 배송비 = 매입 배송비 − 발주오라 매입 배송비 환불(− 회수비): 3,000 + (2,500 − 1,000) + 0 + 4,000 = 8,500
    const invoice = await api<{ totals: { shippingFee: number }; settlement: { shippingFee: number; matches: boolean }; lines: Array<{ id: string; shippingFee: number }> }>(admin, `/api/baljuora/admin/settlements/invoice?kind=daily&period=${firstDay}&supplier=${encodeURIComponent("지리산마천농협")}`);
    expect(invoice.status).toBe(200);
    expect(invoice.data.totals.shippingFee).toBe(8500);
    expect(invoice.data.settlement).toMatchObject({ shippingFee: 8500, matches: true });
    // 2026-12-01부터 발주오라 매입처관리대장처럼: 발주 줄은 주문 때 배송비 그대로(2,500), 취소는 처리한 날 마이너스 줄(−1,000)
    expect(invoice.data.lines.find((item) => item.id === "x-2")?.shippingFee).toBe(2500);
    expect(invoice.data.lines.filter((item) => item.id.startsWith("x-2:")).map((item) => item.shippingFee)).toEqual([-1000]);
  });

  it("최근 7일 주문 현황: 전량 취소된 상품 줄은 발주오라처럼 주문 상태로 셉니다(같은 주문 남은 상품 · 주문 상태 · 출고 전 취소는 빠짐, 배송 뒤 반품은 그대로)", async () => {
    const admin = await adminToken();
    const recentLine = (id: string, hour: number, partial: Record<string, unknown>) => line(id, { orderId: `o-${id}`, orderedAt: at(today, hour), ...partial });
    const lines = [
      recentLine("q-1", 1, { orderId: "o-q1", status: "delivered", cs: [] }),
      // 같은 주문의 다른 상품이 배송완료 → 주문접수에 멈춘 취소 줄도 배송완료로
      recentLine("q-2", 2, { orderId: "o-q1", status: "accepted", netQuantity: 0, cs: [cancelCs(1, 10000, 9000, 0, 0)] }),
      // 주문 전체를 출고 전에 취소 → 세지 않음(취소)
      recentLine("q-3", 3, { status: "pending", netQuantity: 0, cs: [cancelCs(1, 10000, 9000, 0, 0)] }),
      // 배송 뒤 전량 반품 → 배송완료 그대로
      recentLine("q-4", 4, { status: "delivered", quantity: 2, netQuantity: 0, cs: [returnCs(2, 20000, 18000, [0, 0, 0, 0])] }),
      recentLine("q-5", 5, { status: "shipping", cs: [] }),
      // 책갈피 1.13.0이 보낸 주문 상태(배송완료)
      recentLine("q-6", 6, { status: "accepted", netQuantity: 0, orderStatus: "delivered", cs: [cancelCs(1, 10000, 9000, 0, 0)] })
    ];
    // 이번 달(주문대기 q-3 뺌) 5줄: 매출 60,000 − 취소·반품 40,000 = 실매출 20,000 · 매입 54,000 − 36,000 = 18,000
    const month = stats({ count: 5, cs: 3, gross: 60000, shipping: 0, csAmount: 40000, purchaseGross: 54000, purchaseShipping: 0, purchaseCs: 36000 });
    const payload = {
      at: new Date().toISOString(),
      page: "/doogofood/dashboard",
      responses: [
        { endpoint: "statistics/recent-orders", params: {}, fromPage: true, status: 200, data: { totalOrderItemCount: 5, pendingOrderItemCount: 0, acceptedOrderItemCount: 0, purchasedOrderItemCount: 0, preparingOrderItemCount: 0, shippingOrderItemCount: 1, deliveredOrderItemCount: 4, csCancelCount: 3, csExchangeCount: 0, csReturnCount: 1 } },
        { endpoint: "statistics/summary-by-period", params: {}, fromPage: true, status: 200, data: { today: month, yesterday: stats(ZERO_STATS), thisMonth: month, lastMonth: stats(ZERO_STATS) } }
      ]
    };
    await salesSync(admin, payload, lines);
    const official = await api<Official & { recentOurs: { total: number; cancelled: number; csLines: number; rule: string; byStatus: Array<{ status: string; lines: number }> } }>(admin, "/api/baljuora/admin/sales/official");
    expect(official.data.recentOurs).toMatchObject({ total: 5, cancelled: 1, csLines: 4, rule: "cs" });
    expect(Object.fromEntries(official.data.recentOurs.byStatus.map((item) => [item.status, item.lines]))).toMatchObject({ pending: 0, accepted: 0, purchased: 0, preparing: 0, shipping: 1, delivered: 4 });
    // 주문 동기화 때 발주오라 숫자로 고른 규칙(줄 상태 그대로면 주문대기 1 · 주문접수 2 · 배송완료 2 · 전체 6으로 달라짐)
    const basisRow = (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'sales_basis'")).rows[0] as { value: string };
    expect(JSON.parse(basisRow.value)).toMatchObject({ v: 4, recentRule: "cs", recentScore: 7, recentTotal: 7 });

    // 최근 주문 목록 팝업도 같은 규칙(배송완료 탭에 주문을 따라간 취소 줄 · 취소 탭에 주문 전체 취소)
    const from = addDays(today, -6);
    type List = { counts: Record<string, number>; items: Array<{ id: string; statusLabel: string; csQuantity: number }> };
    const list = (query: string) => api<List>(admin, `/api/baljuora/admin/sales/orders?from=${from}&to=${today}&${query}`);
    const all = await list("status=all");
    expect(all.data.counts).toMatchObject({ all: 5, pending: 0, accepted: 0, shipping: 1, delivered: 4, cancelled: 1, cs: 4 });
    const delivered = await list("status=delivered");
    expect(delivered.data.items.map((item) => [item.id, item.statusLabel, item.csQuantity])).toEqual([["q-6", "배송완료", 1], ["q-4", "배송완료", 2], ["q-2", "배송완료", 1], ["q-1", "배송완료", 0]]);
    expect((await list("status=cancelled")).data.items.map((item) => [item.id, item.statusLabel])).toEqual([["q-3", "취소"]]);
    // 검색으로 한 상품만 골라도 같은 주문의 다른 상품을 따라 셉니다
    const searched = await list("status=all&q=" + encodeURIComponent("천마"));
    expect(searched.data.counts.delivered).toBe(4);
  });

  it("4차: 발주오라가 취소·반품 금액을 접수한 달에 넣으면(주문일이 아니라) 그 규칙을 골라 이번달·저번달·판매 현황·매출처 금액을 똑같이 맞춥니다(앞 달 주문의 취소·반품 포함)", async () => {
    const admin = await adminToken();
    const lastMonth = nextMonthKey(month, -1);
    const priorMonth = nextMonthKey(month, -2);
    // L1: 저번달 주문인데 이번달 1일에 전량 반품(24,200원 · 매입 20,000원) · L2: 이번달 주문 · L3: 저번달 주문
    const lines = [
      line("r-1", { orderId: "o-r1", orderedAt: at(`${lastMonth}-15`), supplyPrice: 24200, purchaseCost: 20000, netQuantity: 0, cs: [{ type: "return", status: "confirmed", quantity: 1, at: at(firstDay, 5), confirmedAt: at(firstDay, 6), supply: 24200, purchase: 20000, salesShip: 0, salesCollect: 0, purchaseShip: 0, purchaseCollect: 0 }] }),
      line("r-2", { orderId: "o-r2", orderedAt: at(firstDay), quantity: 2, netQuantity: 2, cs: [] }),
      line("r-3", { orderId: "o-r3", orderedAt: at(`${lastMonth}-10`), supplyPrice: 15000, purchaseCost: 12000, cs: [] })
    ];
    // 앞 달(저번달 전 달) 주문 P1을 저번달 3일에 취소(9,800 + 배송비 3,000 = 12,800 · 매입 8,850 + 3,000 = 11,850) — 판매 줄 표에는 넣지 않음
    const prior = line("p-1", { orderId: "o-p1", orderedAt: at(`${priorMonth}-20`), supplyPrice: 9800, purchaseCost: 8850, salesShippingFee: 3000, purchaseShippingFee: 3000, netQuantity: 0, cs: [cancelCs(1, 9800, 8850, 3000, 3000)].map((item) => ({ ...item, at: at(`${lastMonth}-03`) })) });
    // 발주오라(접수한 달 기준): 이번달 c = L1 24,200 → 실매출 20,000 − 24,200 = −4,200 · 저번달 c = P1 12,800 → 39,200 − 12,800 = 26,400
    const thisMonthStats = stats({ count: 1, cs: 0, gross: 20000, shipping: 0, csAmount: 24200, purchaseGross: 18000, purchaseShipping: 0, purchaseCs: 20000 });
    const lastMonthStats = stats({ count: 2, cs: 1, gross: 39200, shipping: 0, csAmount: 12800, purchaseGross: 32000, purchaseShipping: 0, purchaseCs: 11850 });
    const payload = {
      at: new Date().toISOString(),
      page: "/doogofood/dashboard",
      responses: [{ endpoint: "statistics/summary-by-period", params: {}, fromPage: true, status: 200, data: { thisMonth: thisMonthStats, lastMonth: lastMonthStats } }]
    };
    const created = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "sales", months: 2 });
    const start = await runner(created.data.code);
    // 판매 작업은 앞 달 1일 ~ 기간 시작 전날 주문의 취소·반품도 읽으라고 알려 줌(책갈피 1.13.1)
    expect(start.body?.data?.plan).toMatchObject({ priorCs: { start: `${priorMonth}-01`, end: addDays(`${lastMonth}-01`, -1) } });
    await runner(created.data.code, "/results", { final: false, dashboard: payload });
    await runner(created.data.code, "/results", { final: false, buyers: BUYERS });
    await runner(created.data.code, "/results", { final: false, salesLines: lines });
    await runner(created.data.code, "/results", { final: false, priorCs: { start: `${priorMonth}-01`, end: addDays(`${lastMonth}-01`, -1), complete: true, lines: [prior, line("p-out", { orderedAt: at(firstDay), cs: [cancelCs(1, 1, 1, 0, 0)] })] } });
    await runner(created.data.code, "/results", { final: true, salesDone: { complete: true, error: null } });
    // 앞 달 줄은 판매 줄 표가 아니라 따로 저장(기간 밖 줄 p-out은 버림)
    expect(((await executeSql("SELECT count(*) AS n FROM baljuora_sales_lines WHERE id LIKE 'p-%'")).rows[0] as unknown as { n: number }).n).toBe(0);
    const priorRow = (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'sales_prior_cs'")).rows[0] as { value: string };
    expect(JSON.parse(priorRow.value).lines.map((item: { id: string }) => item.id)).toEqual(["p-1"]);

    const official = await api<Official & { csRuleText: string }>(admin, "/api/baljuora/admin/sales/official");
    expect(official.data.calibration).toMatchObject({ v: 4, cs: { date: "created", status: "done", exchange: true, lines: "counted" }, csScore: 6 });
    expect(official.data.csRuleText).toBe("취소·반품 접수일 기준 · 완료된 요청 · 교환 포함");
    const period = (key: string) => official.data.ours.periods.find((row) => row.key === key)!.ours;
    expect(period("thisMonth")).toMatchObject({ sales: -4200, orders: 1, csLines: 0, gross: 20000, csAmount: 24200, purchase: -2000, purchaseCs: 20000 });
    expect(period("lastMonth")).toMatchObject({ sales: 26400, orders: 2, csLines: 1, gross: 39200, csAmount: 12800, purchase: 20150, purchaseCs: 11850 });

    // 판매 현황 합계도 같은 규칙(이번 달 · 저번달)
    const thisSummary = await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${firstDay}&to=${today}`);
    expect(thisSummary.data.totals).toMatchObject({ amount: -4200, returnAmount: 24200, purchase: -2000, orders: 1 });
    expect(thisSummary.data.topBuyers.map((row) => [row.name, row.amount])).toEqual([["나도건강", -4200]]);
    const lastEnd = addDays(firstDay, -1);
    const lastSummary = await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${lastMonth}-01&to=${lastEnd}`);
    expect(lastSummary.data.totals).toMatchObject({ amount: 26400, returnAmount: 12800, purchase: 20150, orders: 2 });
    // 매출처 화면 이번 달 금액도 같은 규칙
    const buyers = await api<{ buyers: Array<{ id: string; monthAmount: number }> }>(admin, "/api/baljuora/admin/buyers");
    expect(buyers.data.buyers.find((row) => row.id === "s-nado")?.monthAmount).toBe(-4200);
    // 공급사 정산은 그대로 주문일 기준(완료된 요청 금액이 그 줄의 주문일에 빠짐)
    const ledger = await api<{ totals: { goods: number } }>(admin, `/api/baljuora/admin/settlements/invoice?kind=monthly&period=${lastMonth}&supplier=${encodeURIComponent("지리산마천농협")}`);
    expect(ledger.status).toBe(200);
  });

  it("4차: 발주오라가 완료 전(접수) 반품 금액도 취소·반품에 넣으면 그 규칙(주문일 · 접수된 요청도)을 고릅니다", async () => {
    const admin = await adminToken();
    const lines = [
      line("s-1", { orderId: "o-s1", quantity: 2, netQuantity: 2, cs: [] }),
      // 반품 접수만(남은 수량 그대로) — 발주오라는 금액 20,000원을 이번달 취소·반품에 넣음
      line("s-2", { orderId: "o-s2", supplyPrice: 20000, purchaseCost: 18000, cs: [returnCs(1, 20000, 18000, [0, 0, 0, 0], "received")] })
    ];
    const month4 = { count: 2, cs: 0, gross: 40000, shipping: 0, csAmount: 20000, purchaseGross: 36000, purchaseShipping: 0, purchaseCs: 18000 };
    await salesSync(admin, realDashboard({ month: month4, sellers: [{ targetText: "나도건강", ...month4 }], products: [] }), lines);
    const official = await api<Official>(admin, "/api/baljuora/admin/sales/official");
    expect(official.data.calibration).toMatchObject({ cs: { date: "order", status: "all", exchange: true, lines: "counted" } });
    expect(official.data.ours.periods.find((row) => row.key === "thisMonth")!.ours).toMatchObject({ sales: 20000, csAmount: 20000, purchase: 18000, purchaseCs: 18000 });
    expect(official.data.ours.sellers.map((row) => [row.name, row.ours?.amount])).toEqual([["나도건강", 20000]]);
    const summary = await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${firstDay}&to=${today}`);
    expect(summary.data.totals).toMatchObject({ amount: 20000, returnAmount: 20000, purchase: 18000 });
  });

  it("4차: 발주오라 '최근 7일'이 DB센터보다 하루 더 앞(7일 전 0시)부터면 그 기간을 골라 주문 현황·주문 목록을 똑같이 셉니다", async () => {
    const admin = await adminToken();
    const eighth = addDays(today, -7);
    const lines = [
      line("w-1", { orderId: "o-w1", orderedAt: at(today, 1), status: "shipping", cs: [] }),
      line("w-2", { orderId: "o-w2", orderedAt: at(addDays(today, -3), 1), status: "delivered", cs: [] }),
      // 8일째(오늘 − 7일, 한국 날짜) 배송완료 2줄
      line("w-3", { orderId: "o-w3", orderedAt: `${addDays(eighth, -1)}T16:30:00.000Z`, status: "delivered", cs: [] }),
      line("w-4", { orderId: "o-w4", orderedAt: `${eighth}T02:00:00.000Z`, status: "delivered", cs: [] })
    ];
    const payload = {
      at: new Date().toISOString(),
      page: "/doogofood/dashboard",
      responses: [
        { endpoint: "statistics/recent-orders", params: {}, fromPage: true, status: 200, data: { totalOrderItemCount: 4, pendingOrderItemCount: 0, acceptedOrderItemCount: 0, purchasedOrderItemCount: 0, preparingOrderItemCount: 0, shippingOrderItemCount: 1, deliveredOrderItemCount: 3, csCancelCount: 0, csExchangeCount: 0, csReturnCount: 0 } },
        // 기간별 매출(이번달 줄 수만 맞으면 됨 — 기준이 정해져야 최근 7일 규칙도 저장)
        { endpoint: "statistics/summary-by-period", params: {}, fromPage: true, status: 200, data: { thisMonth: stats({ ...ZERO_STATS, count: lines.filter((item) => String(item.orderedAt) >= `${firstDay}T00:00:00.000Z` || seoulDateKeyOf(String(item.orderedAt)) >= firstDay).length }) } }
      ]
    };
    await salesSync(admin, payload, lines);
    const official = await api<Official & { recentOurs: { from: string; total: number; window: string; since: string | null }; recentText: string }>(admin, "/api/baljuora/admin/sales/official");
    expect(official.data.recentOurs).toMatchObject({ from: eighth, total: 4, window: "kst8", since: null });
    expect(official.data.recentText).toBe("오늘 포함 8일(7일 전 0시부터)");
    const basisRow = (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'sales_basis'")).rows[0] as { value: string };
    expect(JSON.parse(basisRow.value)).toMatchObject({ recentWindow: "kst8", recentScore: 7, recentTotal: 7 });
    // 주문 목록 팝업(화면이 recentOurs.from·to로 엶)도 4줄
    const list = await api<{ counts: Record<string, number> }>(admin, `/api/baljuora/admin/sales/orders?status=all&from=${eighth}&to=${today}`);
    expect(list.data.counts).toMatchObject({ all: 4, shipping: 1, delivered: 3 });
    // 주문 시각으로 자르면(since) 그 뒤 줄만
    const since = await api<{ counts: Record<string, number>; since: string }>(admin, `/api/baljuora/admin/sales/orders?status=all&from=${eighth}&to=${today}&since=${encodeURIComponent(`${eighth}T00:00:00.000Z`)}`);
    expect(since.data).toMatchObject({ since: `${eighth}T00:00:00.000Z`, counts: { all: 3 } });
    expect((await api(admin, `/api/baljuora/admin/sales/orders?status=all&since=nope`)).status).toBe(400);
  });

  it("migration 039 전 DB(운영 DB를 같이 쓰는 미리보기)에서도 새 책갈피 판매 줄을 저장하고 예전 규칙으로 계산합니다", async () => {
    const admin = await adminToken();
    const { resetSalesCsColumnsForTest } = await import("../services/sales-line-columns");
    const columns = ["orderStatus", "csJson", "csSalesAmount", "csSalesShipping", "csPurchaseAmount", "csPurchaseShipping"];
    for (const column of columns) await executeSql(`ALTER TABLE baljuora_sales_lines DROP COLUMN ${column}`);
    resetSalesCsColumnsForTest();
    try {
      const lines = [
        line("y-1", { orderId: "o-y1", quantity: 2, netQuantity: 2, salesShippingFee: 3000, purchaseShippingFee: 3000, orderStatus: "delivered", cs: [] }),
        line("y-2", { orderId: "o-y2", status: "accepted", supplyPrice: 7000, purchaseCost: 6000, netQuantity: 0, salesShippingFee: 3000, purchaseShippingFee: 2500, orderStatus: "cancelled", cs: [cancelCs(1, 7000, 6000, 1330, 1000)] })
      ];
      await salesSync(admin, realDashboard({ month: { count: 2, cs: 1, gross: 27000, shipping: 6000, csAmount: 8330, purchaseGross: 24000, purchaseShipping: 5500, purchaseCs: 7000 }, sellers: [], products: [] }), lines);
      expect(((await executeSql("SELECT count(*) AS n FROM baljuora_sales_lines WHERE id LIKE 'y-%'")).rows[0] as unknown as { n: number }).n).toBe(2);
      const official = await api<Official>(admin, "/api/baljuora/admin/sales/official");
      expect(official.status).toBe(200);
      // 요청 금액이 없어 예전 규칙(공급가 × 취소·반품 수량) — 화면은 '다음 주문 동기화 때 발주오라 금액으로' 안내
      expect(official.data.ours.periods.find((row) => row.key === "thisMonth")!.ours.csAmount).toBe(7000);
      const summary = await api<SalesSummaryView>(admin, `/api/baljuora/admin/sales/summary?from=${firstDay}&to=${today}`);
      expect(summary.status).toBe(200);
      const invoice = await api<{ totals: { shippingFee: number } }>(admin, `/api/baljuora/admin/settlements/invoice?kind=daily&period=${firstDay}&supplier=${encodeURIComponent("지리산마천농협")}`);
      expect(invoice.status).toBe(200);
      expect((await api(admin, `/api/baljuora/admin/sales/orders?from=${addDays(today, -6)}&to=${today}&status=all`)).status).toBe(200);
    } finally {
      for (const column of columns) await executeSql(`ALTER TABLE baljuora_sales_lines ADD COLUMN ${column} ${column === "orderStatus" || column === "csJson" ? "TEXT" : "INTEGER"}`);
      resetSalesCsColumnsForTest();
    }
  });
});

describe("발주오라 대시보드 응답 읽기(공용 규칙)", () => {
  it("칸 이름이 달라도 흔한 이름·숫자 크기로 매출처·상품·기간·주문 현황을 읽습니다", () => {
    expect(parseTopRows({ items: [{ seller: { companyName: "나도건강" }, cnt: 102, sum: 4257500 }] }, "seller")).toEqual([{ name: "나도건강", orders: 102, amount: 4257500 }]);
    expect(parseTopRows([{ name: "로코상점", a: 44, b: 899800 }], "seller")).toEqual([{ name: "로코상점", orders: 44, amount: 899800 }]);
    expect(parseTopRows({ data: [{ productName: "토종 천마", salesQuantity: 85, totalAmount: "1,178,000" }] }, "product")).toEqual([{ name: "토종 천마", quantity: 85, amount: 1178000 }]);
    expect(parsePeriods([{ period: "TODAY", salesAmount: 219710, purchaseAmount: 213300 }, { period: "LAST_MONTH", revenue: 7249360, cost: 7085658, profit: 163702 }])).toEqual([
      { key: "today", label: "오늘", sales: 219710, purchase: 213300, margin: 6410 },
      { key: "lastMonth", label: "저번달", sales: 7249360, purchase: 7085658, margin: 163702 }
    ]);
    // 칸 이름을 몰라도 '큰 수 − 가운데 = 작은 수'면 매출·매입·마진
    expect(parsePeriods({ thisMonth: { x: 12020997, y: 11630220, z: 390777 } })?.[0]).toMatchObject({ sales: 12020997, purchase: 11630220, margin: 390777 });
    expect(parseRecentOrders({ statusCounts: { PURCHASED: 2, SHIPPING: 48, DELIVERED: 94 }, totalCount: 144, csCounts: { cancelCount: 26, returnCount: 0, exchangeCount: 0 } })?.items.map((item) => [item.label, item.count])).toEqual([["발주완료", 2], ["배송중", 48], ["배송완료", 94], ["전체주문", 144], ["취소", 26], ["반품", 0], ["교환", 0]]);
    expect(parseRecentOrders([{ status: "pending", count: 0 }, { status: "in_delivery", count: 48 }])?.items.map((item) => item.key)).toEqual(["pending", "shipping"]);
  });

  it("발주오라 운영 응답 칸(2026-11-29 운영 기록)을 그대로 읽습니다 — 11월 월별 통계·매출처/상품 TOP targetText·최근 7일 cs 칸", () => {
    // 관리자가 보낸 발주오라 월별 통계 2026-11
    const november = { totalCount: 413, totalCs: 41, salesAmount: 12240622, salesShippingFeeAmount: 1203600, salesCsAmount: -1402725, salesVoucherAmount: 0, actualSalesAmount: 12041497, purchaseAmount: 11811870, purchaseShippingFeeAmount: 1126600, purchaseCsAmount: -1287750, purchaseVoucherAmount: 0, actualPurchaseAmount: 11650720, totalmargin: 390777 };
    expect(parsePeriods({ today: { ...november, totalCount: 0 }, thisMonth: november })?.find((row) => row.key === "thisMonth")).toEqual({
      key: "thisMonth", label: "이번달", sales: 12041497, purchase: 11650720, margin: 390777,
      orders: 413, cs: 41, gross: 12240622, shipping: 1203600, csAmount: 1402725, voucher: 0, purchaseGross: 11811870, purchaseShipping: 1126600, purchaseCs: 1287750, purchaseVoucher: 0
    });
    expect(parseTopRows([{ ...november, targetText: "나도건강", totalCount: 102, actualSalesAmount: 4257500 }], "seller")).toEqual([{ name: "나도건강", orders: 102, amount: 4257500 }]);
    expect(parseTopRows([{ ...november, targetText: " 토종 천마  70ml 30포 ", totalCount: 85, actualSalesAmount: 1178000 }], "product")).toEqual([{ name: "토종 천마 70ml 30포", quantity: null, orders: 85, amount: 1178000 }]);
    expect(parseRecentOrders({ totalOrderItemCount: 124, pendingOrderItemCount: 0, acceptedOrderItemCount: 6, purchasedOrderItemCount: 2, preparingOrderItemCount: 0, shippingOrderItemCount: 30, deliveredOrderItemCount: 86, csCancelCount: 3, csExchangeCount: 1, csReturnCount: 9 })?.items.map((item) => [item.key, item.count])).toEqual([
      ["pending", 0], ["accepted", 6], ["purchased", 2], ["preparing", 0], ["shipping", 30], ["delivered", 86], ["total", 124], ["cancelled", 3], ["returned", 9], ["exchanged", 1]
    ]);
  });

  it("기준 고르기: 발주오라 숫자가 없으면 null", () => {
    const view = parseBaljuoraDashboard({ at: "2026-11-27T00:00:00.000Z", jobId: null, page: null, responses: [] }, "2026-11-27");
    expect(calibrateSalesBasis([], view, "2026-11-27")).toBeNull();
  });
});

describe("4차 공용 규칙: 취소·반품 규칙 · 최근 7일 기간", () => {
  const request = (partial: Partial<BaljuoraCsRequest>): BaljuoraCsRequest => ({ type: "return", status: "confirmed", quantity: 1, at: "2026-10-31T16:30:00.000Z", supply: 10000, purchase: 9000, salesShip: 0, salesCollect: 0, purchaseShip: 0, purchaseCollect: 0, ...partial });

  it("취소·반품 규칙 후보 24가지(기본 = 주문일 · 완료된 요청 · 교환 포함 · 매출로 세는 줄이 맨 앞) · 저장 값 정리 · 설명", () => {
    const list = csRuleCandidates();
    expect(list).toHaveLength(24);
    expect(list[0]).toEqual(DEFAULT_CS_RULE);
    expect(new Set(list.map((rule) => JSON.stringify(rule))).size).toBe(24);
    expect(cleanCsRule({ date: "confirmed", status: "all", exchange: false, lines: "any" })).toEqual({ date: "confirmed", status: "all", exchange: false, lines: "any" });
    expect(cleanCsRule({ date: "later", status: "all", exchange: false, lines: "any" })).toBeNull();
    expect(describeCsRule(DEFAULT_CS_RULE)).toBe("주문일 기준 · 완료된 요청 · 교환 포함");
    expect(describeCsRule({ date: "confirmed", status: "all", exchange: false, lines: "any" })).toBe("취소·반품 처리일 기준 · 접수된 요청도 · 교환 뺌 · 주문대기 줄의 취소도");
  });

  it("요청이 들어가는 날(한국 날짜)과 세는 요청: 접수일 · 처리일(없으면 접수일) · 완료/접수 · 거절·철회 · 교환", () => {
    // 10월 31일 16:30 UTC = 한국 11월 1일 01:30
    expect(csRequestDate(request({}), DEFAULT_CS_RULE, "2026-10-20")).toBe("2026-10-20");
    expect(csRequestDate(request({}), { ...DEFAULT_CS_RULE, date: "created" }, "2026-10-20")).toBe("2026-11-01");
    expect(csRequestDate(request({ confirmedAt: "2026-11-03T02:00:00.000Z" }), { ...DEFAULT_CS_RULE, date: "confirmed" }, "2026-10-20")).toBe("2026-11-03");
    expect(csRequestDate(request({ confirmedAt: null }), { ...DEFAULT_CS_RULE, date: "confirmed" }, "2026-10-20")).toBe("2026-11-01");
    expect(csRequestDate(request({ at: null }), { ...DEFAULT_CS_RULE, date: "created" }, "2026-10-20")).toBe("2026-10-20");
    expect(csRequestCounts(request({ status: "received" }), DEFAULT_CS_RULE)).toBe(false);
    expect(csRequestCounts(request({ status: "received" }), { ...DEFAULT_CS_RULE, status: "all" })).toBe(true);
    expect(csRequestCounts(request({ status: "rejected" }), { ...DEFAULT_CS_RULE, status: "all" })).toBe(false);
    expect(csRequestCounts(request({ type: "exchange" }), DEFAULT_CS_RULE)).toBe(true);
    expect(csRequestCounts(request({ type: "exchange" }), { ...DEFAULT_CS_RULE, exchange: false })).toBe(false);
  });

  it("규칙이 기본이거나 금액 기준이 exact가 아니면 고칠 값이 없고, 접수일 기준이면 주문일에서 되돌려 접수일에 뺍니다", () => {
    const base: DashboardSalesLine = { id: "l-1", orderId: "o-1", saleDate: "2026-10-20", status: "delivered", sellerName: "나도건강", productName: "천마", quantity: 1, netQuantity: 0, unitPrice: 10000, amount: 0, costAmount: 0, unitCost: 9000, salesShippingFee: 0, purchaseShippingFee: 0, csSales: 10000, csPurchase: 9000, cs: [request({})] };
    expect(csRuleDeltas([base], DEFAULT_SALES_BASIS, DEFAULT_CS_RULE)).toEqual([]);
    expect(csRuleDeltas([base], { ...DEFAULT_SALES_BASIS, amount: "netShip" }, { ...DEFAULT_CS_RULE, date: "created" })).toEqual([]);
    const deltas = csRuleDeltas([base], DEFAULT_SALES_BASIS, { ...DEFAULT_CS_RULE, date: "created" });
    expect(deltas.map((item) => [item.date, item.sales, item.purchase])).toEqual([["2026-10-20", 10000, 9000], ["2026-11-01", -10000, -9000]]);
    // 판매 줄 표에 없는 앞 달 줄: 주문일 기준 규칙에서는 쓰지 않고, 셀 수 있는 첫날 전 요청도 뺌
    const prior: DashboardSalesLine = { ...base, id: "p-1", saleDate: "2026-09-20", csSales: null, csPurchase: null, priorOnly: true, csCountFrom: "2026-11-02" };
    expect(csRuleDeltas([prior], DEFAULT_SALES_BASIS, { ...DEFAULT_CS_RULE, status: "all" })).toEqual([]);
    expect(csRuleDeltas([prior], DEFAULT_SALES_BASIS, { ...DEFAULT_CS_RULE, date: "created" })).toEqual([]);
    expect(csRuleDeltas([{ ...prior, csCountFrom: "2026-10-01" }], DEFAULT_SALES_BASIS, { ...DEFAULT_CS_RULE, date: "created" }).map((item) => [item.date, item.sales])).toEqual([["2026-11-01", -10000]]);
  });

  it("최근 7일 기간 후보: 오늘 포함 7일 · 8일 · 7일 전 UTC 0시 · 7×24시간(발주오라를 읽은 때 기준)", () => {
    const read = "2026-11-29T07:32:00.000Z";
    expect(recentWindowOf("kst7", read)).toEqual({ from: "2026-11-23", to: "2026-11-29", since: null });
    expect(recentWindowOf("kst8", read)).toEqual({ from: "2026-11-22", to: "2026-11-29", since: null });
    expect(recentWindowOf("utc7", read)).toEqual({ from: "2026-11-22", to: "2026-11-29", since: "2026-11-22T00:00:00.000Z" });
    expect(recentWindowOf("rolling", read)).toEqual({ from: "2026-11-22", to: "2026-11-29", since: "2026-11-22T07:32:00.000Z" });
    const window = recentWindowOf("utc7", read);
    expect(inRecentWindow({ saleDate: "2026-11-22", orderedAt: "2026-11-21T23:59:00.000Z" }, window)).toBe(false);
    expect(inRecentWindow({ saleDate: "2026-11-22", orderedAt: "2026-11-22T00:00:00.000Z" }, window)).toBe(true);
    expect(inRecentWindow({ saleDate: "2026-11-22", orderedAt: null }, window)).toBe(true);
    expect(inRecentWindow({ saleDate: "2026-11-21", orderedAt: null }, window)).toBe(false);
  });

  it("셀 상태 규칙 hide: 전량 취소·반품된 줄은 모두 빼고(같은 주문 남은 상품·배송 뒤 반품도) 나머지는 줄 상태 그대로", () => {
    const lines = [
      { id: "a", orderId: "o-1", status: "delivered", quantity: 1, netQuantity: 1 },
      { id: "b", orderId: "o-1", status: "accepted", quantity: 1, netQuantity: 0, csCancel: true },
      { id: "c", orderId: "o-2", status: "delivered", quantity: 2, netQuantity: 0, csCancel: false },
      { id: "d", orderId: "o-3", status: "deleted", quantity: 1, netQuantity: 0 }
    ];
    const hide = effectiveOrderStatuses(lines, "hide");
    expect([...hide]).toEqual([["a", "delivered"], ["b", "cancelled"], ["c", "cancelled"], ["d", "deleted"]]);
    const cs = effectiveOrderStatuses(lines, "cs");
    expect(cs.get("b")).toBe("delivered");
    expect(cs.get("c")).toBe("delivered");
  });
});
