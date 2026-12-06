// 매출 분석(2026-12-07 관리자 요청 "통계 메뉴에 하나 더 — 월별·일별·지정 기간별로, 막대·선 그래프로 작년 대비·전월 대비 성장하는지 ·
// 상품을 더 넣을지, 공급사를 더 넣을지, 더 싸게 할지 방향을 잡는 데이터" + 운영 홈 '일별 매출 현황'):
// 공용 규칙(묶음·견줄 날짜·증감률·기간·방향 잡기 문구)과 GET /api/baljuora/admin/sales/analysis(테스트용 임시 DB에 판매 줄을 직접 넣음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  EMPTY_METRICS,
  analysisHints,
  analysisPresetRange,
  bucketCompareSpans,
  bucketLabel,
  changeRate,
  clampAnalysisRange,
  listBuckets,
  rangeCompareSpans,
  shiftMonths,
  shiftYear,
  type AnalysisMetrics,
  type AnalysisSnapshot
} from "@repo/shared/sales-analysis";
import { addDays, nextMonthKey, seoulDateKey, weekStartOf } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "sales-analysis-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

describe("매출 분석 공용 규칙", () => {
  it("묶음 나누기: 주는 월요일부터, 월은 1일부터 — 기간으로 잘린 첫·끝 묶음은 '일부'", () => {
    expect(listBuckets("2026-11-30", "2026-12-07", "week")).toEqual([
      { key: "2026-11-30", start: "2026-11-30", end: "2026-12-06", partial: false },
      { key: "2026-12-07", start: "2026-12-07", end: "2026-12-07", partial: true }
    ]);
    expect(listBuckets("2026-11-15", "2026-12-07", "month")).toEqual([
      { key: "2026-11", start: "2026-11-15", end: "2026-11-30", partial: true },
      { key: "2026-12", start: "2026-12-01", end: "2026-12-07", partial: true }
    ]);
    expect(listBuckets("2026-12-05", "2026-12-07", "day").map((bucket) => bucket.key)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(bucketLabel({ key: "2026-12-07", start: "2026-12-07", end: "2026-12-07" }, "day")).toBe("12/07(월)");
    expect(bucketLabel({ key: "2026-11-30", start: "2026-11-30", end: "2026-12-06" }, "week")).toBe("11/30~12/06");
  });

  it("견줄 날짜: 온전한 달은 온전한 달끼리, 이번 달 지금까지는 같은 날짜만큼(전월·작년), 주는 52주 전(같은 요일)", () => {
    expect(bucketCompareSpans({ key: "2026-11", start: "2026-11-01", end: "2026-11-30", partial: false }, "month")).toEqual({
      previous: { start: "2026-10-01", end: "2026-10-31" },
      lastYear: { start: "2025-11-01", end: "2025-11-30" }
    });
    expect(bucketCompareSpans({ key: "2026-12", start: "2026-12-01", end: "2026-12-07", partial: true }, "month")).toEqual({
      previous: { start: "2026-11-01", end: "2026-11-07" },
      lastYear: { start: "2025-12-01", end: "2025-12-07" }
    });
    expect(bucketCompareSpans({ key: "2026-11-30", start: "2026-11-30", end: "2026-12-06", partial: false }, "week")).toEqual({
      previous: { start: "2026-11-23", end: "2026-11-29" },
      lastYear: { start: "2025-12-01", end: "2025-12-07" }
    });
    expect(bucketCompareSpans({ key: "2026-12-07", start: "2026-12-07", end: "2026-12-07", partial: false }, "day")).toEqual({
      previous: { start: "2026-12-06", end: "2026-12-06" },
      lastYear: { start: "2025-12-07", end: "2025-12-07" }
    });
    expect(shiftMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(shiftYear("2028-02-29", "day")).toBe("2027-02-28");
    // 고른 기간 전체: 바로 앞 같은 길이(12개월) · 작년 같은 기간
    expect(rangeCompareSpans("2026-01-01", "2026-12-07", "month", 12)).toEqual({
      previous: { start: "2025-01-01", end: "2025-12-07" },
      lastYear: { start: "2025-01-01", end: "2025-12-07" }
    });
    expect(rangeCompareSpans("2026-11-08", "2026-12-07", "day", 30).previous).toEqual({ start: "2026-10-09", end: "2026-11-07" });
  });

  it("증감률·기간 단추·기간 정리(끝은 오늘까지 · 묶음 수 상한)", () => {
    expect(changeRate(110, 100)).toBe(10);
    expect(changeRate(23000, 10000)).toBe(130);
    expect(changeRate(90, 100)).toBe(-10);
    expect(changeRate(5, 0)).toBeNull();
    expect(changeRate(5, null)).toBeNull();
    expect(analysisPresetRange("w12", "2026-12-07")).toEqual({ from: "2026-09-21", to: "2026-12-07" });
    expect(analysisPresetRange("m12", "2026-12-07")).toEqual({ from: "2026-01-01", to: "2026-12-07" });
    expect(analysisPresetRange("ytd", "2026-12-07")).toEqual({ from: "2026-01-01", to: "2026-12-07" });
    expect(analysisPresetRange("d7", "2026-12-07")).toEqual({ from: "2026-12-01", to: "2026-12-07" });
    expect(clampAnalysisRange("day", "2026-12-09", "2026-12-01", "2026-12-07")).toEqual({ from: "2026-12-01", to: "2026-12-07", trimmed: false });
    const trimmed = clampAnalysisRange("day", "2024-01-01", "2026-12-07", "2026-12-07");
    expect(trimmed).toEqual({ from: addDays("2026-12-07", -399), to: "2026-12-07", trimmed: true });
    expect(clampAnalysisRange("month", "2020-01-01", "2026-12-07", "2026-12-07")).toEqual({ from: "2024-01-01", to: "2026-12-07", trimmed: true });
  });
});

describe("방향 잡기 참고 문구", () => {
  const metrics = (partial: Partial<AnalysisMetrics>): AnalysisMetrics => ({ ...EMPTY_METRICS, ...partial });
  const snapshot = (partial: Partial<AnalysisSnapshot> & { metrics: AnalysisMetrics }): AnalysisSnapshot => ({
    gross: partial.metrics.pay, orderedQuantity: Math.max(1, partial.metrics.quantity), buyers: 10, products: 20, suppliers: 5, newBuyers: 0, newProducts: 0, newProductNet: 0, topSuppliers: [], ...partial
  });

  it("매출·매출처가 함께 줄면: 매출이 줄고 있어요 + 주문하는 매출처가 줄었어요(재주문 안내·영업이 먼저)", () => {
    const current = snapshot({ metrics: metrics({ pay: 700_000, payCount: 70, net: 700_000, quantity: 70, purchase: 600_000 }), buyers: 6 });
    const previous = snapshot({ metrics: metrics({ pay: 1_000_000, payCount: 100, net: 1_000_000, quantity: 100, purchase: 860_000 }), buyers: 8 });
    const hints = analysisHints({ current, previous, lastYear: metrics({ net: 500_000 }), catalog: null });
    expect(hints[0]).toMatchObject({ key: "trend", tone: "down", title: "매출이 줄고 있어요" });
    expect(hints[0].text).toContain("▼ 30%");
    expect(hints[0].text).toContain("작년 같은 기간보다 ▲ 40%");
    expect(hints.find((hint) => hint.key === "buyers")).toMatchObject({ tone: "warn", title: "주문하는 매출처가 줄었어요" });
  });

  it("공개 상품이 잘 팔리고 매출이 늘면 '상품을 더 넣어 볼 때' · 상위 3곳 몰림 · 취소·반품이 많으면 알림", () => {
    const current = snapshot({
      metrics: metrics({ pay: 1_100_000, payCount: 120, refund: 110_000, net: 990_000, quantity: 120, purchase: 850_000 }),
      suppliers: 4,
      newProducts: 3,
      newProductNet: 200_000,
      topSuppliers: [{ name: "봄날농원", net: 500_000 }, { name: "바다수산", net: 200_000 }, { name: "산골버섯", net: 100_000 }]
    });
    const previous = snapshot({ metrics: metrics({ pay: 900_000, payCount: 100, refund: 20_000, net: 880_000, quantity: 100, purchase: 760_000 }) });
    const hints = analysisHints({ current, previous, lastYear: null, catalog: { visible: 50, soldVisible: 30 } });
    expect(hints[0]).toMatchObject({ key: "trend", tone: "up" });
    const products = hints.find((hint) => hint.key === "products")!;
    expect(products).toMatchObject({ tone: "up", title: "등록한 상품이 잘 팔려요 — 상품을 더 넣어 볼 때" });
    expect(products.text).toContain("50개 중 30개(60%)");
    expect(products.text).toContain("처음 팔린 상품 3개가 순매출의 20.2%");
    expect(hints.find((hint) => hint.key === "suppliers")).toMatchObject({ tone: "warn", title: "매출이 공급사 몇 곳에 몰려 있어요" });
    expect(hints.find((hint) => hint.key === "suppliers")!.text).toContain("80.8%");
    expect(hints.find((hint) => hint.key === "refund")).toMatchObject({ tone: "warn", title: "취소·반품이 많아요" });
  });

  it("단가는 오르고 수량이 줄면 가격 검토 · 마진율이 2%p 넘게 줄면 알림 · 안 팔리는 상품이 많으면 정리 먼저", () => {
    const current = snapshot({ metrics: metrics({ pay: 1_000_000, payCount: 80, net: 1_000_000, quantity: 80, purchase: 900_000 }), gross: 960_000, orderedQuantity: 80 });
    const previous = snapshot({ metrics: metrics({ pay: 1_000_000, payCount: 100, net: 1_000_000, quantity: 100, purchase: 870_000 }), gross: 1_000_000, orderedQuantity: 100 });
    const hints = analysisHints({ current, previous, lastYear: null, catalog: { visible: 100, soldVisible: 20 } });
    expect(hints.find((hint) => hint.key === "price")).toMatchObject({ tone: "warn", title: "단가는 오르고 판매 수량은 줄었어요" });
    expect(hints.find((hint) => hint.key === "margin")).toMatchObject({ tone: "warn", title: "마진율이 줄었어요" });
    expect(hints.find((hint) => hint.key === "products")).toMatchObject({ tone: "warn", title: "안 팔리는 상품이 많아요" });
  });

  it("이전·작년 기간이 자료 중간부터면(일부 자료) 늘었다·줄었다로 견주지 않음", () => {
    // 이전 기간은 자료가 절반만 있어 순매출이 반쪽 — 그대로 견주면 ▲ 100%처럼 크게 늘어난 것으로 보임
    const current = snapshot({ metrics: metrics({ pay: 1_000_000, payCount: 100, net: 1_000_000, quantity: 100, purchase: 860_000 }), buyers: 20 });
    const previous = snapshot({ metrics: metrics({ pay: 500_000, payCount: 50, net: 500_000, quantity: 50, purchase: 430_000 }), buyers: 8 });
    const lastYear = metrics({ net: 300_000 });
    const plain = analysisHints({ current, previous, lastYear, catalog: null });
    expect(plain[0]).toMatchObject({ tone: "up", title: "매출이 늘고 있어요" });
    const hints = analysisHints({ current, previous, lastYear, catalog: null, previousPartial: true, lastYearPartial: true });
    expect(hints[0]).toMatchObject({ key: "trend", tone: "info", title: "이전 기간은 자료가 일부만 있어요" });
    expect(hints[0].text).toContain("1,000,000원");
    expect(hints[0].text).not.toContain("작년 같은 기간보다");
    expect(hints.find((hint) => hint.key === "buyers")).toBeUndefined();
    // 작년만 일부면 이전 기간과는 견주고 작년 문구만 뺌
    const yoyPartial = analysisHints({ current, previous, lastYear, catalog: null, lastYearPartial: true });
    expect(yoyPartial[0]).toMatchObject({ tone: "up", title: "매출이 늘고 있어요" });
    expect(yoyPartial[0].text).not.toContain("작년 같은 기간보다");
  });

  it("이전 기간 자료가 없으면 비교 대신 안내, 판매가 없으면 문구 없음", () => {
    const current = snapshot({ metrics: metrics({ pay: 50_000, payCount: 3, net: 50_000, quantity: 3 }) });
    expect(analysisHints({ current, previous: null, lastYear: null, catalog: null })[0]).toMatchObject({ key: "trend", tone: "info", title: "견줄 이전 기간 자료가 없어요" });
    expect(analysisHints({ current: snapshot({ metrics: EMPTY_METRICS }), previous: null, lastYear: null, catalog: null })).toEqual([]);
  });
});

// ── API ─────────────────────────────────────────────────────────────

const today = seoulDateKey();
const month = today.slice(0, 7);
const lastMonthSameDay = shiftMonths(today, -1);
const lastYearSameDay = shiftYear(today, "day");
const longAgo = shiftMonths(today, -30);

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sync_jobs", "baljuora_sync_store", "baljuora_sales_lines", "baljuora_buyers"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM products WHERE id LIKE 'sa-%'");
  // 처음 설치 때 들어간 예시 상품은 지운 상품으로(공개 상품 수를 이 파일 상품만으로 — 테스트용 임시 DB)
  await executeSql("UPDATE products SET deletedAt = COALESCE(deletedAt, '2000-01-01T00:00:00.000Z'), isVisible = 0 WHERE id NOT LIKE 'sa-%'");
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

const product = (id: string, name: string, visible: boolean) => executeSql(
  "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, displayOrder, createdAt) VALUES (?, ?, ?, NULL, '봄날농원', 8000, 10000, 10000, NULL, 'autonomous', 'domestic', 'cat-domestic-farm', ?, 0, 0, 1, 1, ?)",
  [id, id.toUpperCase(), name, visible ? 1 : 0, `${today}T00:00:00.000Z`]
);

type Line = { date: string; status?: string; productId: string | null; productName: string; supplier: string; seller: string; quantity: number; net: number; price: number; cost: number; ship?: number; purchaseShip?: number };
const line = (id: string, value: Line) => executeSql(
  "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, baljuoraProductId, productName, supplierName, sellerId, sellerName, quantity, netQuantity, unitPrice, unitCost, amount, costAmount, salesShippingFee, purchaseShippingFee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  [id, `o-${id}`, value.date, value.status ?? "delivered", value.productId, `bj-${id}`, value.productName, value.supplier, value.seller, value.seller, value.quantity, value.net, value.price, value.cost, value.price * value.net, value.cost * value.net, value.ship ?? 0, value.purchaseShip ?? 0]
);

// 오늘: 봄날농원 사과(셀러 s1, 2개 · 배송비 3,000) + 바다수산 꼬막(셀러 s2, 전량 반품) · 주문대기·취소 줄(매출 아님)
// 지난달 같은 날: 봄날농원 사과(s1) · 작년 같은 날: 봄날농원 배(s3, 숨긴 상품) · 30개월 전: 자료가 시작된 날(셀러 s9)
async function seed() {
  await product("sa-apple", "부사 사과 5kg", true);
  await product("sa-cockle", "벌교 새꼬막 3kg", true);
  await product("sa-pear", "신고 배 7.5kg", false);
  await product("sa-unsold", "햇 감귤 10kg", true);
  await line("t-1", { date: today, productId: "sa-apple", productName: "부사 사과 5kg", supplier: "봄날농원", seller: "s1", quantity: 2, net: 2, price: 10000, cost: 8000, ship: 3000, purchaseShip: 3000 });
  await line("t-2", { date: today, productId: "sa-cockle", productName: "벌교 새꼬막 3kg", supplier: "바다수산", seller: "s2", quantity: 1, net: 0, price: 5000, cost: 4000 });
  await line("t-3", { date: today, status: "pending", productId: "sa-apple", productName: "부사 사과 5kg", supplier: "봄날농원", seller: "s4", quantity: 9, net: 9, price: 10000, cost: 8000 });
  await line("t-4", { date: today, status: "cancelled", productId: "sa-apple", productName: "부사 사과 5kg", supplier: "봄날농원", seller: "s4", quantity: 9, net: 0, price: 10000, cost: 8000 });
  await line("m-1", { date: lastMonthSameDay, productId: "sa-apple", productName: "부사 사과 5kg", supplier: "봄날농원", seller: "s1", quantity: 1, net: 1, price: 10000, cost: 8000 });
  await line("y-1", { date: lastYearSameDay, productId: "sa-pear", productName: "신고 배 7.5kg", supplier: "봄날농원", seller: "s3", quantity: 1, net: 1, price: 7000, cost: 6000 });
  await line("z-1", { date: longAgo, productId: null, productName: "옛날 상품", supplier: "옛날농원", seller: "s9", quantity: 1, net: 1, price: 1000, cost: 900 });
}

type Metrics = AnalysisMetrics;
type AnalysisResponse = {
  unit: string; from: string; to: string; requestedTo: string; hasData: boolean; lite: boolean;
  coverage: { first: string | null; last: string | null; syncedThrough: string | null };
  rows: Array<{ key: string; start: string; end: string; partial: boolean; metrics: Metrics; previous?: Metrics | null; lastYear?: Metrics | null; previousCoverage?: string; lastYearCoverage?: string; indicators?: { buyers: number; products: number; suppliers: number; newBuyers: number; newProducts: number; topSuppliers: Array<{ name: string; net: number }> } }>;
  totals?: { current: Metrics; previous: Metrics | null; lastYear: Metrics | null; previousCoverage: string; lastYearCoverage: string };
  snapshots?: { current: AnalysisSnapshot; previous: AnalysisSnapshot | null };
  catalog?: { visible: number; soldVisible: number };
};

describe("GET /api/baljuora/admin/sales/analysis", () => {
  it("일별: 결제 = 매출 + 배송비 · 환불 = 취소·반품 · 순매출 = 실매출(판매 현황과 같은 규칙), 주문대기·취소 줄은 빼고 전일·작년 같은 날과 견줌", async () => {
    const admin = await adminToken();
    await seed();
    const res = await api<AnalysisResponse>(admin, `/api/baljuora/admin/sales/analysis?unit=day&from=${addDays(today, -6)}&to=${today}`);
    expect(res.status).toBe(200);
    expect(res.data.rows).toHaveLength(7);
    const last = res.data.rows.at(-1)!;
    expect(last.key).toBe(today);
    expect(last.metrics).toEqual({ pay: 28000, payCount: 2, refund: 5000, refundCount: 1, net: 23000, purchase: 19000, quantity: 2 });
    expect(last.previous).toEqual(EMPTY_METRICS);
    expect(last.lastYear?.net).toBe(7000);
    expect(last.lastYearCoverage).toBe("full");
    expect(res.data.coverage).toEqual({ first: longAgo, last: today, syncedThrough: today });
    // 판매 현황 합계와 같은 숫자
    const summary = await api<{ totals: { amount: number; returnAmount: number; orders: number } }>(admin, `/api/baljuora/admin/sales/summary?from=${today}&to=${today}`);
    expect([summary.data.totals.amount, summary.data.totals.returnAmount, summary.data.totals.orders]).toEqual([last.metrics.net, last.metrics.refund, last.metrics.payCount]);
  });

  it("월별: 이번 달(지금까지)은 지난달·작년 같은 날짜만큼과 견주고, 기간 전체는 바로 앞 12개월·작년과 견줌 + 방향 잡기 지표", async () => {
    const admin = await adminToken();
    await seed();
    const from = `${nextMonthKey(month, -11)}-01`;
    const res = await api<AnalysisResponse>(admin, `/api/baljuora/admin/sales/analysis?unit=month&from=${from}&to=${today}`);
    expect(res.status).toBe(200);
    expect(res.data.rows).toHaveLength(12);
    const current = res.data.rows.at(-1)!;
    expect(current.key).toBe(month);
    expect(current.metrics.net).toBe(23000);
    expect(current.previous?.net).toBe(10000);
    expect(current.lastYear?.net).toBe(7000);
    expect(changeRate(current.metrics.net, current.previous?.net)).toBe(130);
    const lastMonthRow = res.data.rows.find((row) => row.key === lastMonthSameDay.slice(0, 7))!;
    expect(lastMonthRow.metrics.net).toBe(10000);

    expect(res.data.totals?.current).toMatchObject({ pay: 38000, payCount: 3, refund: 5000, refundCount: 1, net: 33000 });
    expect(res.data.totals?.previous?.net).toBe(7000);
    expect(res.data.totals?.lastYear?.net).toBe(7000);
    expect([res.data.totals?.previousCoverage, res.data.totals?.lastYearCoverage]).toEqual(["full", "full"]);

    // 방향 잡기: 주문한 매출처 2곳(s1·s2, 둘 다 이 기간에 처음) · 판매 상품 2개(처음 팔림 2개, 그 순매출 33,000) · 공급사 2곳(순매출 있는 곳은 봄날농원)
    expect(res.data.snapshots?.current).toMatchObject({ buyers: 2, products: 2, suppliers: 2, newBuyers: 2, newProducts: 2, newProductNet: 33000, topSuppliers: [{ name: "봄날농원", net: 33000 }] });
    expect(res.data.snapshots?.previous).toMatchObject({ buyers: 1, products: 1, suppliers: 1, topSuppliers: [{ name: "봄날농원", net: 7000 }] });
    // 공개 상품 3개(사과·꼬막·감귤) 중 이 기간에 팔린 것 2개(숨긴 배·지운 예시 상품은 빼고)
    expect(res.data.catalog).toEqual({ visible: 3, soldVisible: 2 });
    expect(current.indicators).toMatchObject({ buyers: 2, products: 2, suppliers: 2 });
    // 참고 문구도 이 숫자로 만들어짐
    const hints = analysisHints({ current: res.data.snapshots!.current, previous: res.data.snapshots!.previous, lastYear: res.data.totals!.lastYear, catalog: res.data.catalog! });
    expect(hints[0]).toMatchObject({ key: "trend", tone: "up" });
  });

  it("주별: SQL 주 묶음(월요일)이 화면 묶음과 같고, 처음 주문한 매출처는 그 주에 첫 주문한 곳만", async () => {
    const admin = await adminToken();
    await seed();
    const monday = weekStartOf(today);
    const res = await api<AnalysisResponse>(admin, `/api/baljuora/admin/sales/analysis?unit=week&from=${addDays(monday, -7)}&to=${today}`);
    const last = res.data.rows.at(-1)!;
    expect(last.key).toBe(monday);
    // s1은 지난달에 처음 주문해 이 주에는 '처음'이 아님 → 처음 주문한 곳은 s2 하나
    expect(last.indicators).toMatchObject({ buyers: 2, products: 2, suppliers: 2, newBuyers: 1, newProducts: 1 });
    expect(last.metrics.net).toBe(23000);
  });

  it("마지막 주문 동기화 뒤 날짜: 분석은 동기화한 날까지로 자르고(requestedTo는 그대로), 운영 홈 칸(lite)은 오늘 줄까지 날짜별 금액만", async () => {
    const admin = await adminToken();
    await seed();
    const yesterday = addDays(today, -1);
    await executeSql("INSERT INTO baljuora_sync_store (key, value) VALUES ('sales_state', ?)", [JSON.stringify({ at: `${yesterday}T03:00:00.000Z`, jobId: "j-1", start: `${month}-01`, end: yesterday, complete: true, lines: 10, buyers: 3, error: null })]);
    const analysis = await api<AnalysisResponse>(admin, `/api/baljuora/admin/sales/analysis?unit=day&from=${addDays(today, -6)}&to=${today}`);
    expect([analysis.data.to, analysis.data.requestedTo, analysis.data.coverage.syncedThrough]).toEqual([yesterday, today, yesterday]);
    expect(analysis.data.rows.at(-1)!.key).toBe(yesterday);
    const lite = await api<AnalysisResponse>(admin, `/api/baljuora/admin/sales/analysis?unit=day&from=${addDays(today, -29)}&to=${today}&lite=1`);
    expect(lite.data.lite).toBe(true);
    expect(lite.data.rows).toHaveLength(30);
    expect(lite.data.rows.at(-1)).toMatchObject({ key: today, metrics: { pay: 28000, payCount: 2, refund: 5000, refundCount: 1, net: 23000 } });
    expect(lite.data.totals).toBeUndefined();
  });

  it("판매가 없으면 hasData false · 로그인 없으면 401 · 작년 주문까지 불러오기(판매 작업 24개월, 25개월은 거절)", async () => {
    const admin = await adminToken();
    const empty = await api<AnalysisResponse>(admin, "/api/baljuora/admin/sales/analysis?unit=month");
    expect(empty.status).toBe(200);
    expect(empty.data.hasData).toBe(false);
    expect(empty.data.rows.length).toBe(12);
    const anonymous = await app.fetch(new Request("http://localhost/api/baljuora/admin/sales/analysis?unit=day"));
    expect(anonymous.status).toBe(401);
    const job = await api<{ job: { salesRange?: { start: string; end: string } | null } }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "sales", months: 24 });
    expect(job.status).toBe(200);
    expect(job.data.job.salesRange).toEqual({ start: `${nextMonthKey(month, -23)}-01`, end: today });
    const tooLong = await api(admin, "/api/baljuora/admin/jobs", "POST", { type: "sales", months: 25 });
    expect(tooLong.status).toBe(400);
  });
});
