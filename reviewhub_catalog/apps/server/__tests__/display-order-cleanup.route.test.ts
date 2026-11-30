// 2026-11-30 관리자 요청 —
// ① "잘 판매되는 순으로 진열 · 농수산물 우선 · 관리자 진열에서 잘 나가는 순 자동 진열 버튼을 분류 순으로"(잘 팔리는 순 자동 진열)
// ② "발주오라에는 기타 카테고리가 없다 — DB센터 국내배송 기타·해외배송 기타를 아예 삭제하고 발주오라랑 카테고리가 동일한지 체크"(DB센터에만 있는 카테고리 정리)
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_AUTO_ORDER_SETTINGS, defaultCategoryOrder, normalizeAutoOrderSettings, planAutoDisplayOrder, resolveCategoryOrder, type AutoOrderProduct } from "@repo/shared/auto-display-order";
import type { BaljuoraProductSnapshot } from "@repo/shared/baljuora-sync";
import { seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "display-order-cleanup-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { finalizeSalesSync } = await import("../services/baljuora-sales");
const { createCategoryFallback } = await import("../services/category-fallback");

const CATS = [
  { id: "food", name: "🥫 식품", shippingType: "domestic", sortOrder: 50 },
  { id: "sea", name: "🐟 수산", shippingType: "domestic", sortOrder: 20 },
  { id: "etc", name: "📦 기타", shippingType: "domestic", sortOrder: 99999 },
  { id: "ovs", name: "✈️ 해외 건강식품", shippingType: "overseas", sortOrder: 5 },
  { id: "farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 10 },
  { id: "health", name: "💊 건강식품", shippingType: "domestic", sortOrder: 60 }
];

const item = (id: string, categoryId: string, displayOrder: number, extra: Partial<AutoOrderProduct> = {}): AutoOrderProduct => ({
  id, name: id, categoryId, isVisible: true, isSoldOut: false, isAlwaysOnSale: true, saleStartMonth: null, saleEndMonth: null, displayOrder, ...extra
});
const stat = (orders: number, quantity = orders, amount = orders * 1000) => ({ orders, quantity, amount, sellers: 1 });

describe("잘 팔리는 순 자동 진열 공용 규칙", () => {
  it("기본 분류 순서는 농산 → 수산(농수산물 먼저) → 카테고리 순서(국내·해외 섞임 = 발주오라 순서) → 📦 기타, 저장한 순서가 있으면 먼저(없는 카테고리는 무시)", () => {
    expect(defaultCategoryOrder(CATS)).toEqual(["farm", "sea", "ovs", "food", "health", "etc"]);
    expect(resolveCategoryOrder(CATS, ["health", "gone", "sea"])).toEqual(["health", "sea", "farm", "ovs", "food", "etc"]);
    expect(normalizeAutoOrderSettings({ periodDays: 15, metric: "best", categoryOrder: ["a", "a", 3, " b "], unavailableLast: false })).toEqual({ periodDays: 30, metric: "orders", categoryOrder: ["a", "b"], unavailableLast: false, autoAfterSync: false });
    expect(normalizeAutoOrderSettings({ periodDays: 90, metric: "amount", autoAfterSync: true }).periodDays).toBe(90);
  });

  it("분류 안에서는 잘 팔리는 순 · 판매중 먼저 · 판매 없는 상품은 지금 순서 · 옵션 묶음은 판매를 더해 한 덩어리 · 숨김은 맨 뒤 · 바뀐 상품만", () => {
    const products = [
      item("food-a", "food", 10),
      item("farm-slow", "farm", 20),
      item("farm-none1", "farm", 30),
      item("farm-best", "farm", 40),
      item("farm-soldout", "farm", 50, { isSoldOut: true }),
      item("sea-a", "sea", 60),
      item("farm-none2", "farm", 70),
      item("hidden-x", "farm", 80, { isVisible: false }),
      item("g-1", "health", 90),
      item("g-2", "health", 100),
      item("health-solo", "health", 110),
      // 제철 카테고리(농산)인데 판매기간이 없고 상시 판매도 아님 → 시즌 종료 → 판매중 뒤
      item("farm-season", "farm", 120, { isAlwaysOnSale: false })
    ];
    const stats = { "farm-slow": stat(2), "farm-best": stat(9), "farm-soldout": stat(50), "farm-season": stat(30), "food-a": stat(100), "g-1": stat(3), "g-2": stat(3), "health-solo": stat(5) };
    const plan = planAutoDisplayOrder({ products, categories: CATS, stats, groups: [{ id: "grp", productIds: ["g-2", "g-1"] }], settings: DEFAULT_AUTO_ORDER_SETTINGS, month: 11 });
    expect(plan.order).toEqual(["farm-best", "farm-slow", "farm-none1", "farm-none2", "farm-soldout", "farm-season", "sea-a", "food-a", "g-1", "g-2", "health-solo", "hidden-x"]);
    // 진열순서 = (순서 + 1) × 10, 이미 같은 상품은 바꾸지 않음
    expect(plan.changes).toEqual([
      { id: "farm-best", displayOrder: 10 },
      { id: "farm-none2", displayOrder: 40 },
      { id: "farm-season", displayOrder: 60 },
      { id: "sea-a", displayOrder: 70 },
      { id: "food-a", displayOrder: 80 },
      // g-1·g-2·health-solo는 이미 90·100·110이라 그대로
      { id: "hidden-x", displayOrder: 120 }
    ]);
    expect(plan).toMatchObject({ visible: 11, hidden: 1, unavailable: 2 });
    expect(plan.categories.map((category) => [category.name, category.products, category.selling, category.unavailable])).toEqual([["🥕 농산", 6, 4, 2], ["🐟 수산", 1, 0, 0], ["🥫 식품", 1, 1, 0], ["💊 건강식품", 3, 3, 0]]);
    expect(plan.categories[0].top[0]).toMatchObject({ productId: "farm-best", from: 4, to: 1, stat: { orders: 9 } });
    expect(plan.categories[3].top[0]).toMatchObject({ productId: "g-1", groupSize: 2, stat: { orders: 6 } });

    // 품절·시즌종료를 뒤로 보내지 않으면 판매만 보고, 기준을 판매 금액으로 바꾸면 금액 순
    const mixed = planAutoDisplayOrder({ products, categories: CATS, stats, groups: [], settings: { ...DEFAULT_AUTO_ORDER_SETTINGS, unavailableLast: false }, month: 11 });
    expect(mixed.order.slice(0, 3)).toEqual(["farm-soldout", "farm-season", "farm-best"]);
    const byAmount = planAutoDisplayOrder({ products, categories: CATS, stats: { "sea-a": stat(1, 1, 999_000), "food-a": stat(100, 100, 1000) }, groups: [], settings: { ...DEFAULT_AUTO_ORDER_SETTINGS, metric: "amount", categoryOrder: ["food", "sea"] }, month: 11 });
    expect(byAmount.order.slice(0, 2)).toEqual(["food-a", "sea-a"]);
  });

  it("📦 기타를 지운 뒤 카테고리를 모르는 새 상품: 이름이 같은 상품 → 같은 공급사 → 남은 기타 → 그 배송유형의 첫 카테고리", () => {
    const categories = CATS.map((category) => ({ ...category, isActive: true }));
    const rows = [
      { name: "대봉 곶감 선물세트 3kg", supplierName: null, shippingType: "domestic", categoryId: "food" },
      { name: "고등어 한손", supplierName: "바다상회", shippingType: "domestic", categoryId: "sea" },
      { name: "오징어 1kg", supplierName: "바다상회", shippingType: "domestic", categoryId: "sea" }
    ];
    const pick = createCategoryFallback(categories, rows);
    expect(pick({ name: "대봉 곶감 선물세트 1.8kg", shippingType: "domestic" })).toEqual({ categoryId: "food", reason: "sameName" });
    expect(pick({ name: "갈치", supplierName: "바다상회", shippingType: "domestic" })).toEqual({ categoryId: "sea", reason: "sameSupplier" });
    expect(pick({ name: "처음 보는 상품", shippingType: "domestic" })).toEqual({ categoryId: "etc", reason: "etc" });
    const withoutEtc = createCategoryFallback(categories.filter((category) => category.id !== "etc"), rows);
    expect(withoutEtc({ name: "처음 보는 상품", shippingType: "domestic" })).toEqual({ categoryId: "farm", reason: "first" });
    expect(withoutEtc({ name: "처음 보는 영양제", shippingType: "overseas" })).toEqual({ categoryId: "ovs", reason: "first" });
    expect(createCategoryFallback(categories, rows, { guessOnly: true })({ name: "처음 보는 상품", shippingType: "domestic" })).toBeNull();
  });
});

// ─── API ─────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  await applyMigrations();
});

const clearTables = async () => {
  for (const table of ["product_categories", "subcategories", "external_product_links", "baljuora_sync_jobs", "baljuora_sync_store", "baljuora_sales_lines", "product_options", "price_histories", "catalog_activity_logs", "product_group_items", "product_groups", "product_extras", "products", "categories"]) {
    try {
      await executeSql(`DELETE FROM ${table}`);
    } catch {
      // 표가 없는 DB(테스트 마이그레이션 차이)면 건너뜀
    }
  }
};

beforeEach(async () => {
  await resetDatabase();
  await clearTables();
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function api<T>(admin: string | null, path: string, method = "GET", body?: unknown) {
  const init: RequestInit = body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = admin ? await fetchWithAuth(app, admin, path, init) : await app.fetch(new Request(`http://localhost${path}`, init));
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

const addCategory = (id: string, name: string, shippingType: string, sortOrder: number) => executeSql("INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES (?, ?, ?, ?, 1)", [id, name, shippingType, sortOrder]);
const addProduct = (input: { id: string; code?: string; name: string; categoryId: string; shippingType?: string; supplier?: string | null; visible?: boolean; alwaysOnSale?: boolean; displayOrder?: number }) => executeSql(
  "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, displayOrder) VALUES (?, ?, ?, NULL, ?, 9000, 12000, 12000, 15000, 'fixed', ?, ?, ?, 0, 0, ?, ?)",
  [input.id, input.code ?? input.id.toUpperCase(), input.name, input.supplier ?? null, input.shippingType ?? "domestic", input.categoryId, input.visible === false ? 0 : 1, input.alwaysOnSale === false ? 0 : 1, input.displayOrder ?? 1000]
);
let lineSeq = 0;
const addSale = (productId: string, orders: number, quantity = 1, jobId: string | null = null) => {
  const today = seoulDateKey();
  const statements = [];
  for (let index = 0; index < orders; index += 1) {
    lineSeq += 1;
    statements.push(executeSql(
      "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, quantity, netQuantity, unitPrice, amount, sellerId, syncJobId) VALUES (?, ?, ?, 'delivered', ?, ?, ?, ?, 10000, ?, ?, ?)",
      [`line-${lineSeq}`, `order-${lineSeq}`, today, productId, productId, quantity, quantity, quantity * 10000, `seller-${index % 3}`, jobId]
    ));
  }
  return Promise.all(statements);
};
const orderOf = async () => (await executeSql("SELECT id FROM products WHERE deletedAt IS NULL ORDER BY displayOrder, updatedAt DESC")).rows.map((row) => String(row.id));

type AutoView = { settings: { periodDays: number; metric: string; autoAfterSync: boolean }; categories: Array<{ id: string; name: string }>; plan: { changed: number; visible: number; hidden: number; selling: number; categories: Array<{ name: string; top: Array<{ productId: string }> }> }; sales: { lines: number }; last: { trigger: string; changed: number } | null };

describe("잘 팔리는 순 자동 진열(API)", () => {
  async function seed() {
    await addCategory("c-farm", "🥕 농산", "domestic", 10);
    await addCategory("c-sea", "🐟 수산", "domestic", 20);
    await addCategory("c-food", "🥫 식품", "domestic", 50);
    await addCategory("c-ovs", "✈️ 해외 건강식품", "overseas", 70);
    // 지금 진열순서: 식품(젓갈)이 맨 위 — 관리자 화면 캡처처럼
    await addProduct({ id: "p-jeot", name: "백명란젓파지 400g", categoryId: "c-food", displayOrder: 10 });
    await addProduct({ id: "p-crab", name: "삼점암꽃게장", categoryId: "c-food", displayOrder: 20 });
    await addProduct({ id: "p-apple", name: "부사 사과 5kg", categoryId: "c-farm", displayOrder: 30 });
    await addProduct({ id: "p-pear", name: "신고배 7.5kg", categoryId: "c-farm", displayOrder: 40 });
    await addProduct({ id: "p-squid", name: "오징어 1kg", categoryId: "c-sea", displayOrder: 50 });
    await addProduct({ id: "p-vita", name: "캐나다 비타민", categoryId: "c-ovs", shippingType: "overseas", displayOrder: 60 });
    await addProduct({ id: "p-hidden", name: "숨긴 상품", categoryId: "c-farm", visible: false, displayOrder: 5 });
    await addSale("p-pear", 6);
    await addSale("p-apple", 2);
    await addSale("p-crab", 9);
    await addSale("p-jeot", 1);
    await addSale("p-vita", 20);
  }

  it("미리보기는 바꾸지 않고, '이 순서로 진열하기'를 누르면 농산 → 수산 → 식품 순 · 분류 안 잘 팔리는 순으로 공개 단가표에 보임", async () => {
    const admin = await adminToken();
    await seed();
    const before = await orderOf();
    const preview = await api<AutoView>(admin, "/api/catalog/admin/products/display-order/auto");
    expect(preview.ok).toBe(true);
    expect(preview.data.categories.map((category) => category.name)).toEqual(["🥕 농산", "🐟 수산", "🥫 식품", "✈️ 해외 건강식품"]);
    expect(preview.data.plan).toMatchObject({ visible: 6, hidden: 1, selling: 5 });
    expect(preview.data.plan.categories[0].top.map((top) => top.productId)).toEqual(["p-pear", "p-apple"]);
    expect(preview.data.sales.lines).toBe(38);
    expect(await orderOf()).toEqual(before);

    const applied = await api<{ last: { changed: number; trigger: string } }>(admin, "/api/catalog/admin/products/display-order/auto", "POST", { periodDays: 30, metric: "orders" });
    expect(applied.ok).toBe(true);
    expect(applied.data.last.trigger).toBe("admin");
    expect(await orderOf()).toEqual(["p-pear", "p-apple", "p-squid", "p-crab", "p-jeot", "p-vita", "p-hidden"]);
    const publicCatalog = await api<{ products: Array<{ id: string }> }>(null, "/api/catalog");
    expect(publicCatalog.data.products.map((product) => product.id)).toEqual(["p-pear", "p-apple", "p-squid", "p-crab", "p-jeot", "p-vita"]);

    // 분류 순서를 바꾸면(식품 먼저) 그 순서로
    await api(admin, "/api/catalog/admin/products/display-order/auto", "POST", { categoryOrder: ["c-food"] });
    expect((await orderOf()).slice(0, 2)).toEqual(["p-crab", "p-jeot"]);
    const saved = await api<AutoView>(admin, "/api/catalog/admin/products/display-order/auto");
    expect(saved.data.last).toMatchObject({ trigger: "admin" });
  });

  it("'주문 동기화가 끝날 때마다 자동으로 다시 진열'을 켜면 판매를 끝까지 받은 뒤 다시 진열(설정 저장은 공개 단가표 바뀜 표시를 적지 않음)", async () => {
    const admin = await adminToken();
    await seed();
    await api(admin, "/api/catalog/admin/products/display-order/auto", "POST", {});
    const versionBefore = (await api<{ version: string }>(null, "/api/catalog/version")).data;
    const toggled = await api<{ settings: { autoAfterSync: boolean } }>(admin, "/api/catalog/admin/products/display-order/auto/settings", "PUT", { autoAfterSync: true });
    expect(toggled.data.settings.autoAfterSync).toBe(true);
    expect((await api<{ version: string }>(null, "/api/catalog/version")).data).toEqual(versionBefore);

    // 새 주문 동기화: 이번에는 사과가 가장 많이 팔림(같은 작업의 줄만 남음)
    const today = seoulDateKey();
    await addSale("p-apple", 12, 1, "job-sync");
    await addSale("p-squid", 3, 1, "job-sync");
    await finalizeSalesSync({ jobId: "job-sync", start: today, end: today, complete: true, lines: 15, buyers: 0, error: null });
    expect((await orderOf()).slice(0, 3)).toEqual(["p-apple", "p-pear", "p-squid"]);
    const view = await api<AutoView>(admin, "/api/catalog/admin/products/display-order/auto");
    expect(view.data.last?.trigger).toBe("sync");

    // 끄면 다음 동기화에서는 그대로
    await api(admin, "/api/catalog/admin/products/display-order/auto/settings", "PUT", { autoAfterSync: false });
    await addSale("p-pear", 30, 1, "job-sync-2");
    await finalizeSalesSync({ jobId: "job-sync-2", start: today, end: today, complete: true, lines: 30, buyers: 0, error: null });
    expect((await orderOf())[0]).toBe("p-apple");
  });

  it("로그인 없으면 401, 잘못된 본문은 400", async () => {
    expect((await api(null, "/api/catalog/admin/products/display-order/auto")).status).toBe(401);
    const admin = await adminToken();
    expect((await api(admin, "/api/catalog/admin/products/display-order/auto", "POST", [1, 2])).status).toBe(400);
  });
});

// 발주오라 카테고리 트리(📦 기타 없음)
const TREE = [
  { id: "bj-farm", name: "🥕 농산", children: [{ id: "bj-fruit", name: "과일류", children: [] }] },
  { id: "bj-sea", name: "🐟 수산", children: [] },
  { id: "bj-food", name: "🥫 식품", children: [] },
  { id: "bj-health", name: "💊 건강식품", children: [] },
  { id: "bj-ovs", name: "✈️ 해외 건강식품", children: [] },
  { id: "bj-brand", name: "🌏 브랜드별", children: [{ id: "bj-brand-kr", name: "국내 건강식품", children: [{ id: "bj-kd", name: "광동365", children: [] }] }] }
];

function snapshot(partial: Partial<BaljuoraProductSnapshot> & { id: string }): BaljuoraProductSnapshot {
  return { kind: "product", code: null, name: "", supplyPrice: 12000, consumerPrice: 15000, purchaseCost: 9000, groupPrice: null, imageUrls: [], isVisible: true, isSoldOut: false, updatedAt: "2026-11-30T00:00:00Z", categoryIds: [], ...partial };
}

async function runner(code: string, path = "", body?: unknown) {
  const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  return { status: res.status };
}

async function compare(admin: string, snapshots: BaljuoraProductSnapshot[]) {
  const created = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
  expect(created.ok).toBe(true);
  await runner(created.data.code);
  expect((await runner(created.data.code, "/results", { final: true, categories: TREE, snapshots })).status).toBe(200);
}

type CleanupView = {
  compare: { compared: boolean; same: boolean; doogoOnly: Array<{ path: string; reserved: boolean; products: number }>; baljuoraOnly: string[]; productDiffs: number };
  candidates: Array<{ id: string; name: string; shippingType: string; reserved: boolean; products: number }>;
  subcategories: Array<{ id: string; path: string; products: number }>;
  targets: Array<{ id: string; name: string }>;
  products: Array<{ id: string; from: string; suggestion: { to: string | null; why: string }; seasonRisk: boolean }>;
};

describe("DB센터에만 있는 카테고리 정리 · 발주오라와 같은지 확인(API)", () => {
  async function seed(admin: string) {
    await addCategory("c-farm", "🥕 농산", "domestic", 10);
    await addCategory("c-sea", "🐟 수산", "domestic", 20);
    await addCategory("c-food", "🥫 식품", "domestic", 50);
    await addCategory("c-health", "💊 건강식품", "domestic", 60);
    await addCategory("c-brand", "🌏 브랜드별", "domestic", 120);
    await addCategory("c-kit", "🧺 꾸러미", "domestic", 130);
    await addCategory("c-etc-d", "📦 기타", "domestic", 99999);
    await addCategory("c-ovs", "✈️ 해외 건강식품", "overseas", 70);
    await addCategory("c-etc-o", "📦 기타", "overseas", 99999);
    await executeSql("INSERT INTO subcategories (id, categoryId, parentId, name, sortOrder, isActive) VALUES ('s-fruit', 'c-farm', NULL, '과일류', 0, 1), ('s-old', 'c-farm', NULL, '옛날 과일', 1, 1), ('s-brand-kr', 'c-brand', NULL, '국내 건강식품', 0, 1), ('s-kd', 'c-brand', 's-brand-kr', '광동365', 0, 1)");
    // 📦 기타(국내) 안 상품
    await addProduct({ id: "e-fruit", code: "E-FRUIT", name: "감귤 5kg", categoryId: "c-etc-d" });
    await addProduct({ id: "e-brand", code: "E-BRAND", name: "광동365 녹차 카테킨 60정", categoryId: "c-etc-d" });
    await addProduct({ id: "e-gotgam", name: "대봉 곶감 선물세트 1.8kg", categoryId: "c-etc-d" });
    await addProduct({ id: "e-fish", name: "갈치 한 마리", categoryId: "c-etc-d", supplier: "바다상회" });
    await addProduct({ id: "e-unknown", name: "처음 보는 상품", categoryId: "c-etc-d", visible: false });
    await addProduct({ id: "e-season", name: "청도 반시 2kg", categoryId: "c-etc-d", alwaysOnSale: false });
    // 비슷한 상품(이름·공급사)
    await addProduct({ id: "f-gotgam", name: "대봉 곶감 선물세트 3kg", categoryId: "c-food" });
    await addProduct({ id: "s-fish", name: "고등어 한손", categoryId: "c-sea", supplier: "바다상회" });
    await addProduct({ id: "a-season", name: "청도 반시 5kg", categoryId: "c-farm" });
    await addProduct({ id: "a-apple", name: "부사 사과 5kg", categoryId: "c-farm" });
    await executeSql("INSERT INTO product_categories (productId, categoryId, subcategoryId, sortOrder, source) VALUES ('a-apple', 'c-farm', 's-old', 0, 'admin')");
    // 발주오라에 없는 1차(🧺 꾸러미) 안 상품
    await addProduct({ id: "k-kit", name: "제철 꾸러미", categoryId: "c-kit" });
    await compare(admin, [
      snapshot({ id: "bj-p-fruit", code: "E-FRUIT", name: "감귤 5kg", categoryIds: ["bj-fruit"] }),
      snapshot({ id: "bj-p-brand", code: "E-BRAND", name: "광동365 녹차 카테킨 60정", categoryIds: ["bj-kd"] }),
      // 발주오라에만 있는 상품(카테고리 없음) — 기타를 지운 뒤 가져올 때 갈 곳 확인
      snapshot({ id: "bj-only", code: "BJ-ONLY-1", name: "발주오라에만 있는 상품", categoryIds: [] })
    ]);
  }

  it("비교 → 기타 상품 옮길 곳 제안 → 옮기기 → 기타(국내·해외)·꾸러미·옛날 과일 지우기 → 맞추기 뒤 발주오라와 똑같음", async () => {
    const admin = await adminToken();
    await seed(admin);
    const view = await api<CleanupView>(admin, "/api/catalog/admin/categories/cleanup");
    expect(view.ok).toBe(true);
    expect(view.data.compare.compared).toBe(true);
    expect(view.data.compare.same).toBe(false);
    expect(view.data.compare.doogoOnly.map((item) => [item.path, item.reserved, item.products])).toEqual([
      ["📦 기타", true, 6],
      ["📦 기타", true, 0],
      ["🥕 농산 > 옛날 과일", false, 1],
      ["🧺 꾸러미", false, 1]
    ]);
    expect(view.data.candidates.map((item) => [item.id, item.reserved, item.products])).toEqual([["c-etc-d", true, 6], ["c-etc-o", true, 0], ["c-kit", false, 1]]);
    expect(view.data.subcategories).toEqual([{ id: "s-old", path: "🥕 농산 > 옛날 과일", products: 1 }]);
    expect(view.data.targets.map((target) => target.id)).toEqual(expect.arrayContaining(["c-farm", "c-sea", "c-food", "c-health", "c-brand", "c-ovs"]));
    expect(view.data.targets.map((target) => target.id)).not.toContain("c-etc-d");
    const suggestion = Object.fromEntries(view.data.products.map((product) => [product.id, [product.suggestion.to, product.suggestion.why, product.seasonRisk]]));
    expect(suggestion).toEqual({
      "e-fruit": ["c-farm", "baljuora", false],
      "e-brand": ["c-brand", "baljuoraBrand", false],
      "e-gotgam": ["c-food", "sameName", false],
      "e-fish": ["c-sea", "sameSupplier", false],
      "e-unknown": [null, "pick", false],
      "e-season": ["c-farm", "sameName", true],
      "k-kit": [null, "pick", false]
    });

    // 직접 고른 곳 + 제안 그대로. 해외 카테고리로는 못 옮김(배송유형 다름)
    const moves = view.data.products.map((product) => ({ productId: product.id, categoryId: product.suggestion.to ?? "c-food" }));
    const wrong = await api<{ failed: Array<{ error: string }> }>(admin, "/api/catalog/admin/categories/cleanup/move", "POST", { moves: [{ productId: "e-unknown", categoryId: "c-ovs" }] });
    expect(wrong.data.failed[0].error).toContain("배송유형");
    const moved = await api<{ moved: number; keptOnSale: number; failed: unknown[] }>(admin, "/api/catalog/admin/categories/cleanup/move", "POST", { moves, keepOnSale: true });
    expect(moved.data).toMatchObject({ moved: 7, keptOnSale: 1, failed: [] });
    const season = (await executeSql("SELECT categoryId, isAlwaysOnSale FROM products WHERE id = 'e-season'")).rows[0];
    expect([season.categoryId, Number(season.isAlwaysOnSale)]).toEqual(["c-farm", 1]);
    // 가격변동·활동 기록 없음
    expect(Number((await executeSql("SELECT count(*) AS c FROM price_histories WHERE productId LIKE 'e-%'")).rows[0].c)).toBe(0);

    const finished = await api<{ deleted: Array<{ name: string }>; subDeleted: Array<{ path: string }>; blocked: unknown[] }>(admin, "/api/catalog/admin/categories/cleanup/finish", "POST", { categoryIds: ["c-etc-d", "c-etc-o", "c-kit", "c-farm"], subcategoryIds: ["s-old", "s-fruit"] });
    expect(finished.data.deleted.map((item) => item.name)).toEqual(["📦 기타", "📦 기타", "🧺 꾸러미"]);
    expect(finished.data.subDeleted.map((item) => item.path)).toEqual(["🥕 농산 > 옛날 과일"]);
    // 발주오라에 있는 카테고리(농산·과일류)는 지우지 않음
    expect(finished.data.blocked).toHaveLength(2);
    expect((await executeSql("SELECT count(*) AS c FROM categories WHERE name LIKE '%기타%'")).rows[0].c).toBe(0);
    // 옛날 과일에 넣었던 사과는 위 칸(농산)에 남음
    expect((await executeSql("SELECT categoryId, subcategoryId FROM product_categories WHERE productId = 'a-apple'")).rows.map((row) => [row.categoryId, row.subcategoryId])).toEqual([["c-farm", ""]]);

    // 상품 카테고리까지 발주오라와 맞추면(맞추기 버튼) 똑같음
    for (let round = 0; round < 10; round += 1) {
      const step = await api<{ done: boolean }>(admin, "/api/baljuora/admin/categories/align/run", "POST", {});
      expect(step.ok).toBe(true);
      if (step.data.done) break;
    }
    const after = await api<CleanupView>(admin, "/api/catalog/admin/categories/cleanup");
    expect(after.data.compare).toMatchObject({ same: true, doogoOnly: [], baljuoraOnly: [], productDiffs: 0 });
    expect(after.data.candidates).toEqual([]);

    // 기타를 지운 뒤 발주오라에만 있는 상품을 가져와도 기타를 다시 만들지 않음(국내 첫 카테고리로)
    const pulled = await api<{ created: number; failed: unknown[] }>(admin, "/api/baljuora/admin/pull", "POST", { baljuoraIds: ["bj-only"] });
    expect(pulled.data).toMatchObject({ created: 1, failed: [] });
    expect((await executeSql("SELECT c.name FROM products p JOIN categories c ON c.id = p.categoryId WHERE p.productCode = 'BJ-ONLY-1'")).rows[0].name).toBe("🥕 농산");
    expect((await executeSql("SELECT count(*) AS c FROM categories WHERE name LIKE '%기타%'")).rows[0].c).toBe(0);
  });

  it("상품이 남은 카테고리는 지우지 않고 이유를 알려 줌 · 비교 전에는 📦 기타만 지울 수 있음 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    await addCategory("c-farm", "🥕 농산", "domestic", 10);
    await addCategory("c-kit", "🧺 꾸러미", "domestic", 130);
    await addCategory("c-etc-d", "📦 기타", "domestic", 99999);
    await addProduct({ id: "e-1", name: "기타 상품", categoryId: "c-etc-d" });
    const view = await api<CleanupView>(admin, "/api/catalog/admin/categories/cleanup");
    expect(view.data.compare.compared).toBe(false);
    expect(view.data.candidates.map((item) => item.id)).toEqual(["c-etc-d"]);
    const blocked = await api<{ deleted: unknown[]; blocked: Array<{ reason: string }> }>(admin, "/api/catalog/admin/categories/cleanup/finish", "POST", { categoryIds: ["c-etc-d", "c-kit"] });
    expect(blocked.data.deleted).toEqual([]);
    expect(blocked.data.blocked.map((item) => item.reason)).toEqual(["상품 1개가 아직 이 카테고리에 있어요.", "발주오라 카테고리를 아직 읽지 않아 📦 기타만 지울 수 있어요."]);
    expect((await api(admin, "/api/catalog/admin/categories/cleanup/move", "POST", { moves: [] })).status).toBe(400);
    expect((await api(null, "/api/catalog/admin/categories/cleanup")).status).toBe(401);
  });
});


// ─── 운영 배포 때 1회: 📦 기타·💊 국내 건강식품 지우기 · 💊 건강식품 → 🚚 국내 건강식품 · 발주오라 최종 순서 ───
const { runCategoryCleanupTask } = await import("../services/category-deploy-task");
const { runOnce } = await import("../services/deploy-tasks");

// 발주오라 최종 트리(관리자 화면 캡처 순서): 식자재 → 농산 → 수산 → 축산 → 선물세트 → 식품 → 김치류 → 🚚 국내 건강식품 → ✈️ 해외 건강식품 → 🌍 브랜드별 → 🛒 해외직구
const FINAL_TREE = [
  { id: "bj-ing", name: "🥦 식자재", children: [] },
  { id: "bj-farm", name: "🥕 농산", children: [{ id: "bj-fruit", name: "과일류", children: [] }] },
  { id: "bj-sea", name: "🐟 수산", children: [] },
  { id: "bj-meat", name: "🥩 축산", children: [] },
  { id: "bj-gift", name: "🎁 선물세트", children: [] },
  { id: "bj-food", name: "🥫 식품", children: [] },
  { id: "bj-kim", name: "🥬 김치류", children: [] },
  { id: "bj-health", name: "🚚 국내 건강식품", children: [] },
  { id: "bj-ovs", name: "✈️ 해외 건강식품", children: [] },
  { id: "bj-brand", name: "🌍 브랜드별", children: [{ id: "bj-brand-kr", name: "국내 건강식품", children: [{ id: "bj-kd", name: "광동365", children: [] }] }] },
  { id: "bj-direct", name: "🛒 해외직구", children: [] }
];

describe("운영 배포 때 1회: 기타·국내 건강식품 지우기 · 이름 바꾸기 · 발주오라 순서(카테고리 정리)", () => {
  async function seedProductionLike(admin: string) {
    // 운영 공개 자료(2026-11-30)와 같은 1차 카테고리·순서
    for (const [id, name, shippingType, sortOrder] of [
      ["c-farm", "🥕 농산", "domestic", 10], ["c-sea", "🐟 수산", "domestic", 20], ["c-meat", "🥩 축산", "domestic", 30], ["c-gift", "🎁 선물세트", "domestic", 40],
      ["c-food", "🥫 식품", "domestic", 50], ["c-kr", "💊 국내 건강식품", "domestic", 60], ["c-ing", "🥦 식자재", "domestic", 80], ["c-kim", "🥬 김치류", "domestic", 90],
      ["c-health", "💊 건강식품", "domestic", 110], ["c-brand", "🌍 브랜드별", "domestic", 120], ["c-etc-d", "📦 기타", "domestic", 99999],
      ["c-ovs", "✈️ 해외 건강식품", "overseas", 70], ["c-direct", "🛒 해외직구", "overseas", 100], ["c-etc-o", "📦 기타", "overseas", 99999]
    ] as const) await addCategory(id, name, shippingType, sortOrder);
    await executeSql("INSERT INTO subcategories (id, categoryId, parentId, name, sortOrder, isActive) VALUES ('s-fruit', 'c-farm', NULL, '과일류', 0, 1), ('s-brand-kr', 'c-brand', NULL, '국내 건강식품', 0, 1), ('s-kd', 'c-brand', 's-brand-kr', '광동365', 0, 1)");
    await addProduct({ id: "k-hongsam", name: "홍삼진액고 500g 2병", categoryId: "c-kr" });
    await executeSql("INSERT INTO product_categories (productId, categoryId, subcategoryId, sortOrder, source) VALUES ('k-hongsam', 'c-kr', '', 0, 'admin')");
    await addProduct({ id: "e-gift", name: "(본) 대봉 곶감 선물세트 (24개입) 1.8kg 내외", categoryId: "c-etc-d", alwaysOnSale: false });
    await addProduct({ id: "e-brand", code: "E-BRAND", name: "광동365 녹차 카테킨 60정", categoryId: "c-etc-d" });
    await addProduct({ id: "e-season", name: "청도 반시 2kg", categoryId: "c-etc-d", alwaysOnSale: false });
    await addProduct({ id: "a-season", name: "청도 반시 5kg", categoryId: "c-farm" });
    await addProduct({ id: "e-hidden", name: "처음 보는 상품", categoryId: "c-etc-d", visible: false });
    await addProduct({ id: "o-vita", name: "처음 보는 해외 영양제", categoryId: "c-etc-o", shippingType: "overseas", visible: false });
    // 판매 줄(주문 동기화 때 그때 상품 카테고리를 적어 둠): 지울 카테고리 줄은 상품의 새 카테고리로, 상품이 없는 줄·다른 카테고리 줄은 그대로
    for (const [id, productId, categoryId] of [["l-hongsam", "k-hongsam", "c-kr"], ["l-gift", "e-gift", "c-etc-d"], ["l-gone", null, "c-etc-d"], ["l-farm", "a-season", "c-farm"]] as const) {
      await executeSql("INSERT INTO baljuora_sales_lines (id, saleDate, productId, productName, categoryId, quantity, netQuantity, unitPrice, amount) VALUES (?, '2026-11-20', ?, ?, ?, 1, 1, 1000, 1000)", [id, productId, id, categoryId]);
    }
    // 예전 맞추기에서 발주오라 건강식품과 연결된 1차(관리자가 발주오라 이름을 🚚 국내 건강식품으로 바꿈)
    expect((await api(admin, "/api/baljuora/admin/settings", "PUT", { categoryMap: { "c-health": "bj-health" } })).ok).toBe(true);
    const created = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
    await runner(created.data.code);
    expect((await runner(created.data.code, "/results", { final: true, categories: FINAL_TREE, snapshots: [snapshot({ id: "bj-p-brand", code: "E-BRAND", name: "광동365 녹차 카테킨 60정", categoryIds: ["bj-kd"] })] })).status).toBe(200);
  }

  it("💊 건강식품 → 🚚 국내 건강식품, 💊 국내 건강식품·📦 기타(국내·해외)의 상품을 옮기고 지움, 1차 순서 = 발주오라, 다시 돌지 않음", async () => {
    const admin = await adminToken();
    await seedProductionLike(admin);
    const before = await api<CleanupView & { compare: { reorders: Array<{ name: string }>; renames: Array<{ from: string; to: string }> } }>(admin, "/api/catalog/admin/categories/cleanup");
    // 비교: 발주오라와 순서·이름이 다르고 DB센터에만 있는 카테고리(📦 기타 둘 + 건강식품 1차 하나)가 있음.
    // (발주오라 이름이 '🚚 국내 건강식품'이라 비교 때 이름으로 '💊 국내 건강식품'도 이어질 수 있음 — 정리 작업이 그 1차를 지우면 사라짐)
    expect(before.data.compare.same).toBe(false);
    expect(before.data.compare.reorders.length).toBeGreaterThan(5);
    expect(before.data.compare.doogoOnly.filter((item) => item.reserved)).toHaveLength(2);
    expect(before.data.compare.doogoOnly).toHaveLength(3);

    const first = await runOnce("test-category-cleanup", () => runCategoryCleanupTask("test"));
    expect(first.result).toContain("done:");
    const result = JSON.parse(String(first.result).replace(/^done: /, ""));
    expect(result).toMatchObject({ renamed: true, merged: 1, failed: [], blocked: [], salesLines: 2 });
    expect(Object.fromEntries((await executeSql("SELECT id, categoryId FROM baljuora_sales_lines")).rows.map((row) => [row.id, row.categoryId]))).toEqual({ "l-hongsam": "c-health", "l-gift": "c-gift", "l-gone": "c-etc-d", "l-farm": "c-farm" });
    expect(result.etcMoved).toEqual({ "🎁 선물세트": 1, "🌍 브랜드별": 1, "🥕 농산": 1, "🥫 식품": 1, "✈️ 해외 건강식품": 1 });
    expect(result.deleted).toEqual(["💊 국내 건강식품", "📦 기타(국내)", "📦 기타(해외)"]);
    const categoryRows = (await executeSql("SELECT id, name, sortOrder FROM categories ORDER BY sortOrder")).rows.map((row) => [row.id, row.name, Number(row.sortOrder)]);
    expect(categoryRows).toEqual([
      ["c-ing", "🥦 식자재", 10], ["c-farm", "🥕 농산", 20], ["c-sea", "🐟 수산", 30], ["c-meat", "🥩 축산", 40], ["c-gift", "🎁 선물세트", 50], ["c-food", "🥫 식품", 60],
      ["c-kim", "🥬 김치류", 70], ["c-health", "🚚 국내 건강식품", 80], ["c-ovs", "✈️ 해외 건강식품", 90], ["c-brand", "🌍 브랜드별", 100], ["c-direct", "🛒 해외직구", 110]
    ]);
    const placed = Object.fromEntries((await executeSql("SELECT id, categoryId, isAlwaysOnSale FROM products")).rows.map((row) => [row.id, [row.categoryId, Number(row.isAlwaysOnSale)]]));
    expect(placed).toEqual({
      "k-hongsam": ["c-health", 1], "e-gift": ["c-gift", 1], "e-brand": ["c-brand", 1], "e-season": ["c-farm", 1], "a-season": ["c-farm", 1], "e-hidden": ["c-food", 1], "o-vita": ["c-ovs", 1]
    });
    // 홍삼진액고를 넣어 두었던 💊 국내 건강식품 자리는 🚚 국내 건강식품으로
    expect((await executeSql("SELECT categoryId, subcategoryId FROM product_categories WHERE productId = 'k-hongsam'")).rows.map((row) => [row.categoryId, row.subcategoryId])).toEqual([["c-health", ""]]);
    // 가격변동 기록 없음 · 다시 부르면 돌지 않음
    expect(Number((await executeSql("SELECT count(*) AS c FROM price_histories")).rows[0].c)).toBe(0);
    expect(await runOnce("test-category-cleanup", () => runCategoryCleanupTask("test"))).toEqual({ task: "test-category-cleanup", skipped: "already done" });

    // 남은 차이는 상품 카테고리(광동365 브랜드) → 맞추기 뒤 발주오라와 똑같음(순서까지)
    for (let round = 0; round < 10; round += 1) {
      const step = await api<{ done: boolean }>(admin, "/api/baljuora/admin/categories/align/run", "POST", {});
      if (step.data.done) break;
    }
    const after = await api<CleanupView & { compare: { reorders: unknown[]; renames: unknown[] } }>(admin, "/api/catalog/admin/categories/cleanup");
    expect(after.data.compare).toMatchObject({ same: true, doogoOnly: [], renames: [], reorders: [], productDiffs: 0 });
  });

  it("발주오라에서 순서를 바꾸면 '발주오라와 똑같이 맞추기'가 DB센터 순서도 바꿈(1차 (순서 + 1) × 10 · 2차 같은 위 칸 아래 순서)", async () => {
    const admin = await adminToken();
    await addCategory("c-farm", "🥕 농산", "domestic", 10);
    await addCategory("c-sea", "🐟 수산", "domestic", 20);
    await addCategory("c-ovs", "✈️ 해외 건강식품", "overseas", 30);
    await executeSql("INSERT INTO subcategories (id, categoryId, parentId, name, sortOrder, isActive) VALUES ('s-a', 'c-farm', NULL, '과일류', 0, 1), ('s-b', 'c-farm', NULL, '채소류', 1, 1)");
    const tree = [
      { id: "b-ovs", name: "✈️ 해외 건강식품", children: [] },
      { id: "b-farm", name: "🥕 농산", children: [{ id: "b-veg", name: "채소류", children: [] }, { id: "b-fruit", name: "과일류", children: [] }] },
      { id: "b-sea", name: "🐟 수산", children: [] }
    ];
    const created = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
    await runner(created.data.code);
    await runner(created.data.code, "/results", { final: true, categories: tree, snapshots: [] });
    const preview = await api<{ tree: { reorders: Array<{ name: string; from: number; to: number }> } }>(admin, "/api/baljuora/admin/categories/align");
    expect(preview.data.tree.reorders.map((item) => [item.name, item.from, item.to])).toEqual([["✈️ 해외 건강식품", 30, 10], ["🥕 농산", 10, 20], ["🥕 농산 > 채소류", 1, 0], ["🥕 농산 > 과일류", 0, 1], ["🐟 수산", 20, 30]]);
    for (let round = 0; round < 5; round += 1) {
      const step = await api<{ done: boolean }>(admin, "/api/baljuora/admin/categories/align/run", "POST", {});
      if (step.data.done) break;
    }
    expect((await executeSql("SELECT id FROM categories ORDER BY sortOrder")).rows.map((row) => row.id)).toEqual(["c-ovs", "c-farm", "c-sea"]);
    expect((await executeSql("SELECT id FROM subcategories ORDER BY sortOrder")).rows.map((row) => row.id)).toEqual(["s-b", "s-a"]);
  });

  it("배포 전에 맞추기로 💊 국내 건강식품 이름이 먼저 🚚 국내 건강식품이 됐어도 💊 건강식품 칸을 남겨 합침(아래 칸·넣은 카테고리 그대로) · 다시 돌려도 그대로", async () => {
    await addCategory("c-kr", "🚚 국내 건강식품", "domestic", 60);
    await addCategory("c-health", "💊 건강식품", "domestic", 110);
    await addCategory("c-food", "🥫 식품", "domestic", 50);
    await executeSql("INSERT INTO subcategories (id, categoryId, parentId, name, sortOrder, isActive) VALUES ('s-red', 'c-kr', NULL, '홍삼', 0, 1)");
    await addProduct({ id: "k-hongsam", name: "홍삼진액고 500g 2병", categoryId: "c-kr" });
    // 대표 카테고리는 다른 1차인데 그 아래 칸에도 넣어 둔 상품
    await addProduct({ id: "f-honey", name: "아카시아꿀 1kg", categoryId: "c-food" });
    await executeSql("INSERT INTO product_categories (productId, categoryId, subcategoryId, sortOrder, source) VALUES ('k-hongsam', 'c-kr', 's-red', 0, 'admin'), ('f-honey', 'c-food', '', 0, 'admin'), ('f-honey', 'c-kr', 's-red', 1, 'admin')");
    await addProduct({ id: "h-vita", name: "비타민C 1000 120정", categoryId: "c-health" });
    await addProduct({ id: "h-omega", name: "rTG 오메가3 60캡슐", categoryId: "c-health" });

    const revision = async () => (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'catalog_revision'")).rows[0]?.value ?? null;
    expect(await revision()).toBeNull();
    const result = await runCategoryCleanupTask("test");
    expect(result).toMatchObject({ renamed: true, merged: 1, deleted: ["🚚 국내 건강식품"], failed: [], blocked: [] });
    // 공개 단가표가 바뀐 카테고리를 바로 다시 받게 바뀜 표시를 올림
    const bumped = await revision();
    expect(bumped).not.toBeNull();
    expect((await executeSql("SELECT id, name, sortOrder FROM categories ORDER BY sortOrder")).rows.map((row) => [row.id, row.name, Number(row.sortOrder)])).toEqual([["c-food", "🥫 식품", 60], ["c-health", "🚚 국내 건강식품", 80]]);
    expect(Object.fromEntries((await executeSql("SELECT id, categoryId FROM products")).rows.map((row) => [row.id, row.categoryId]))).toEqual({ "k-hongsam": "c-health", "f-honey": "c-food", "h-vita": "c-health", "h-omega": "c-health" });
    expect((await executeSql("SELECT categoryId FROM subcategories WHERE id = 's-red'")).rows[0].categoryId).toBe("c-health");
    const links = (await executeSql("SELECT productId, categoryId, subcategoryId FROM product_categories ORDER BY productId, sortOrder")).rows.map((row) => [row.productId, row.categoryId, row.subcategoryId]);
    expect(links).toEqual([["f-honey", "c-food", ""], ["f-honey", "c-health", "s-red"], ["k-hongsam", "c-health", "s-red"]]);

    const again = await runCategoryCleanupTask("test");
    expect(again).toMatchObject({ renamed: false, merged: 0, deleted: [], reordered: 0, etcMoved: {} });
    expect(await revision()).toBe(bumped);
  });
});
