// 2026-11-30 관리자 요청 — "DB센터랑 발주오라랑 카테고리가 한두 개 달라(발주오라에는 브랜드별이 있음). DB센터에도 발주오라와 똑같이
// 카테고리를 맞추고, 상품도 브랜드별로 들어가는 것까지 똑같이. 한 상품이 국내/해외 건강식품과 브랜드별 두 카테고리에 있을 수 있으니
// DB센터도 여러 카테고리에 넣고 전체 상품에서는 하나로 보이게": 발주오라 카테고리와 똑같이 맞추기(migration 040).
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BaljuoraProductSnapshot } from "@repo/shared/baljuora-sync";
import { buildCategoryTreeIndex, editorCategoryChips, linksAfterPrimaryChange, linksFromEditorChips, planCategoryMirror, productInCategory, productLinksFromBaljuora } from "@repo/shared/category-tree";
import { buildCategoryTreePlan, categorySetMatches, flattenBaljuoraCategories } from "@repo/shared/baljuora-sync";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "baljuora-category-align-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const TREE = [
  { id: "bj-farm", name: "🥕 농산", children: [{ id: "bj-fruit", name: "과일류", children: [] }, { id: "bj-veg", name: "채소류", children: [] }] },
  { id: "bj-health", name: "💊 건강식품", children: [] },
  { id: "bj-ovs", name: "✈️ 해외 건강식품", children: [{ id: "bj-ca", name: "캐나다 건강식품", children: [] }] },
  { id: "bj-gift", name: "🎁 선물 세트", children: [] },
  {
    id: "bj-brand",
    name: "🌏 브랜드별",
    children: [
      { id: "bj-brand-kr", name: "국내 건강식품", children: [{ id: "bj-kd", name: "광동365", children: [] }, { id: "bj-enb", name: "ENB", children: [] }] },
      { id: "bj-brand-ovs", name: "해외 건강식품", children: [{ id: "bj-now", name: "나우푸드", children: [] }] }
    ]
  }
];
const FLAT = flattenBaljuoraCategories(TREE);

describe("카테고리 트리·여러 카테고리 공용 규칙", () => {
  const roots = [
    { id: "r-farm", name: "🥕 농산", sortOrder: 10 },
    { id: "r-health", name: "💊 국내 건강식품", sortOrder: 60 },
    { id: "r-brand", name: "🌏 브랜드별", sortOrder: 80 }
  ];
  const subs = [
    { id: "s-fruit", categoryId: "r-farm", parentId: null, name: "과일류", sortOrder: 0 },
    { id: "s-kr", categoryId: "r-brand", parentId: null, name: "국내 건강식품", sortOrder: 0 },
    { id: "s-kd", categoryId: "r-brand", parentId: "s-kr", name: "광동365", sortOrder: 0 }
  ];
  const index = buildCategoryTreeIndex(roots, subs);

  it("3단계 트리 경로·1차를 만들고, 상품은 대표 카테고리 또는 함께 넣은 카테고리(그 위 칸 포함)로 찾습니다", () => {
    expect(index.nodes.get("s-kd")).toMatchObject({ rootId: "r-brand", parentId: "s-kr", depth: 3, path: "🌏 브랜드별 > 국내 건강식품 > 광동365" });
    const vita = { categoryId: "r-health", categoryLinks: ["r-health", "s-kd"] };
    expect(productInCategory(index, vita, "r-health")).toBe(true);
    expect(productInCategory(index, vita, "r-brand")).toBe(true);
    expect(productInCategory(index, vita, "s-kr")).toBe(true);
    expect(productInCategory(index, vita, "r-farm")).toBe(false);
    // 함께 넣은 카테고리가 없는 상품은 예전처럼 대표 카테고리 하나
    expect(productInCategory(index, { categoryId: "r-farm" }, ["r-farm"])).toBe(true);
    expect(productInCategory(index, { categoryId: "r-farm" }, ["s-fruit"])).toBe(false);
  });

  it("상품 창: 칩에서 대표 카테고리를 빼고 보여 주고, 저장 때 대표 카테고리 아래 칸이 없으면 1차 자체를 함께 넣음 · 대표 카테고리를 바꾸면 예전 대표 아래 칸을 뺌", () => {
    expect(editorCategoryChips({ categoryId: "r-health", categoryLinks: ["r-health", "s-kd"] })).toEqual(["s-kd"]);
    expect(linksFromEditorChips(index, "r-health", ["s-kd"])).toEqual(["r-health", "s-kd"]);
    expect(linksFromEditorChips(index, "r-farm", ["s-fruit", "s-kd"])).toEqual(["s-fruit", "s-kd"]);
    expect(linksFromEditorChips(index, "r-farm", [])).toEqual([]);
    expect(linksAfterPrimaryChange(index, ["s-fruit", "s-kd"], "r-farm", "r-health")).toEqual(["r-health", "s-kd"]);
    expect(linksAfterPrimaryChange(index, [], "r-farm", "r-health")).toEqual([]);
  });

  it("발주오라 카테고리 묶음 비교: 같은 묶음·DB센터가 위 카테고리면 같음, 브랜드가 하나 빠지거나 더 있으면 다름", () => {
    expect(categorySetMatches(["bj-health", "bj-kd"], ["bj-kd", "bj-health"], FLAT)).toBe(true);
    expect(categorySetMatches(["bj-fruit"], ["bj-farm"], FLAT)).toBe(true);
    expect(categorySetMatches(["bj-farm"], ["bj-fruit"], FLAT)).toBe(false);
    expect(categorySetMatches(["bj-health"], ["bj-health", "bj-kd"], FLAT)).toBe(false);
    expect(categorySetMatches(["bj-health", "bj-kd"], ["bj-health"], FLAT)).toBe(false);
    expect(categorySetMatches(undefined, ["bj-health"], FLAT)).toBe(true);
  });

  it("DB센터 → 발주오라 카테고리 보내기 계획: 3차(2차 아래) 칸은 2차로 보지 않고 위 2차의 발주오라 카테고리 아래로(브랜드별 아래는 그대로 뺌)", () => {
    const plan = buildCategoryTreePlan({
      doogoCategories: [{ id: "c-farm", name: "🥕 농산", sortOrder: 1 }, { id: "c-brand", name: "🌏 브랜드별", sortOrder: 9 }],
      subcategories: [
        { id: "s-fruit", categoryId: "c-farm", parentId: null, name: "과일류" },
        { id: "s-citrus", categoryId: "c-farm", parentId: "s-fruit", name: "감귤류" },
        { id: "s-new", categoryId: "c-farm", parentId: null, name: "견과류" },
        { id: "s-nut", categoryId: "c-farm", parentId: "s-new", name: "호두" },
        { id: "s-kr", categoryId: "c-brand", parentId: null, name: "국내 건강식품" },
        { id: "s-kd", categoryId: "c-brand", parentId: "s-kr", name: "광동365" }
      ],
      baljuoraCategories: FLAT,
      categoryMap: { "c-farm": "bj-farm", "c-brand": "bj-brand" },
      subcategoryMap: { "s-fruit": "bj-fruit", "s-kr": "bj-brand-kr", "s-kd": "bj-kd" },
      excludeNames: ["브랜드별"]
    });
    expect(plan.ops).toEqual([
      { type: "add", level: 2, ref: "s:s-new", name: "견과류", doogoId: "s-new", parentBaljuoraId: "bj-farm", parentRef: null },
      { type: "add", level: 3, ref: "s:s-citrus", name: "감귤류", doogoId: "s-citrus", parentBaljuoraId: "bj-fruit", parentRef: null },
      { type: "add", level: 3, ref: "s:s-nut", name: "호두", doogoId: "s-nut", parentBaljuoraId: null, parentRef: "s:s-new" }
    ]);
    expect(plan.notes).toEqual([]);
  });

  it("트리 맞추기 계획: 이름 같은 1차는 연결(이름이 다르면 바꿈), 없는 칸은 위 칸부터 만들고, 다른 자리에 연결된 칸은 옮김, DB센터에만 있는 칸은 그대로", () => {
    const plan = planCategoryMirror({
      baljuoraCategories: FLAT,
      roots: [
        { id: "c-farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 10, isActive: true },
        { id: "c-food", name: "🥫 식품", shippingType: "domestic", sortOrder: 50, isActive: true },
        { id: "c-health", name: "💊 건강식품", shippingType: "domestic", sortOrder: 60, isActive: true },
        { id: "c-ovs", name: "✈️ 해외 건강식품", shippingType: "overseas", sortOrder: 70, isActive: true },
        { id: "c-gift", name: "🎁 선물세트", shippingType: "domestic", sortOrder: 40, isActive: true },
        { id: "c-etc", name: "📦 기타", shippingType: "domestic", sortOrder: 99999, isActive: true }
      ],
      subcategories: [{ id: "s-old-fruit", categoryId: "c-food", parentId: null, name: "과일", sortOrder: 0 }],
      categoryMap: { "c-farm": "bj-farm" },
      subcategoryMap: { "s-old-fruit": "bj-fruit" }
    });
    expect(plan.nodeFor).toMatchObject({ "bj-farm": "c-farm", "bj-health": "c-health", "bj-ovs": "c-ovs", "bj-gift": "c-gift", "bj-fruit": "s-old-fruit", "bj-brand": "new:bj-brand", "bj-kd": "new:bj-kd" });
    expect(plan.renames).toEqual([
      { doogoId: "s-old-fruit", depth: 2, from: "과일", to: "과일류", baljuoraId: "bj-fruit" },
      { doogoId: "c-gift", depth: 1, from: "🎁 선물세트", to: "🎁 선물 세트", baljuoraId: "bj-gift" }
    ]);
    expect(plan.moves).toEqual([{ doogoId: "s-old-fruit", name: "과일", fromPath: "🥫 식품 > 과일", toPath: "🥕 농산 > 과일류", baljuoraId: "bj-fruit", parent: "c-farm" }]);
    expect(plan.creates.map((create) => [create.ref, create.depth, create.name, create.parent])).toEqual([
      ["new:bj-veg", 2, "채소류", "c-farm"],
      ["new:bj-ca", 2, "캐나다 건강식품", "c-ovs"],
      ["new:bj-brand", 1, "🌏 브랜드별", null],
      ["new:bj-brand-kr", 2, "국내 건강식품", "new:bj-brand"],
      ["new:bj-kd", 3, "광동365", "new:bj-brand-kr"],
      ["new:bj-enb", 3, "ENB", "new:bj-brand-kr"],
      ["new:bj-brand-ovs", 2, "해외 건강식품", "new:bj-brand"],
      ["new:bj-now", 3, "나우푸드", "new:bj-brand-ovs"]
    ]);
    expect(plan.links.categoryMap).toEqual({ "c-health": "bj-health", "c-ovs": "bj-ovs", "c-gift": "bj-gift" });
    // '📦 기타'는 연결도 목록도 하지 않고, 발주오라에 없는 1차(식품)는 그대로
    expect(plan.doogoOnly.map((item) => item.path)).toEqual(["🥫 식품"]);
    // 상품: 브랜드별(제외한 1차)이 아닌 첫 카테고리의 1차가 대표 카테고리
    const rootOf = (node: string) => (node.startsWith("new:") ? (node === "new:bj-kd" ? "new:bj-brand" : null) : node === "s-old-fruit" ? "c-farm" : node);
    expect(productLinksFromBaljuora(["bj-kd", "bj-health"], plan.nodeFor, rootOf, new Set(["bj-brand", "bj-brand-kr", "bj-kd"]))).toEqual({ links: ["new:bj-kd", "c-health"], primary: "c-health", unknown: [] });
    expect(productLinksFromBaljuora(["bj-kd", "bj-x"], plan.nodeFor, rootOf, new Set(["bj-kd"]))).toEqual({ links: ["new:bj-kd"], primary: null, unknown: ["bj-x"] });
  });
});

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sync_jobs", "baljuora_sync_store", "external_product_links", "product_categories"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM subcategories");
  await executeSql("DELETE FROM products WHERE productCode LIKE 'CA-%'");
  await executeSql("DELETE FROM categories WHERE name LIKE '%브랜드별%'");
  await executeSql("UPDATE categories SET name = '🎁 선물세트' WHERE id = 'cat-domestic-gift'");
});

const insert = (id: string, code: string, name: string, categoryId: string, shippingType = "domestic") => executeSql(
  "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isSeasonEnded, isAlwaysOnSale, displayOrder) VALUES (?, ?, ?, NULL, '테스트농원', 9000, 12000, 12000, 15000, 'fixed', ?, ?, 1, 0, 0, 1, 1)",
  [id, code, name, shippingType, categoryId]
);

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
  const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  return { status: res.status };
}

function snapshot(partial: Partial<BaljuoraProductSnapshot> & { id: string }): BaljuoraProductSnapshot {
  return { kind: "product", code: null, name: "", supplyPrice: 12000, consumerPrice: 15000, purchaseCost: 9000, groupPrice: null, imageUrls: [], isVisible: true, isSoldOut: false, updatedAt: "2026-11-30T00:00:00Z", categoryIds: [], ...partial };
}

async function compare(admin: string, snapshots: BaljuoraProductSnapshot[]) {
  const created = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
  expect(created.ok).toBe(true);
  await runner(created.data.code);
  const res = await runner(created.data.code, "/results", { final: true, categories: TREE, snapshots });
  expect(res.status).toBe(200);
}

const SNAPSHOTS = () => [
  snapshot({ id: "bj-p-vita", code: "CA-VITA", name: "광동 비타500", categoryIds: ["bj-health", "bj-kd"] }),
  snapshot({ id: "bj-p-fruit", code: "CA-FRUIT", name: "감귤 5kg", categoryIds: ["bj-fruit"] }),
  snapshot({ id: "bj-p-enb", code: "CA-ENB", name: "ENB 비타민", categoryIds: ["bj-enb"] }),
  snapshot({ id: "bj-p-now", code: "CA-NOW", name: "나우푸드 오메가3", categoryIds: ["bj-ca", "bj-now"] }),
  snapshot({ id: "bj-p-apple", code: "CA-APPLE", name: "사과 3kg", categoryIds: ["bj-farm"] })
];

async function seed(admin: string) {
  await insert("ca-vita", "CA-VITA", "광동 비타500", "cat-domestic-health");
  // DB센터에서는 '식품'에 잘못 들어 있던 감귤(발주오라는 농산 > 과일류)
  await insert("ca-fruit", "CA-FRUIT", "감귤 5kg", "cat-domestic-food");
  await insert("ca-enb", "CA-ENB", "ENB 비타민", "cat-domestic-health");
  await insert("ca-now", "CA-NOW", "나우푸드 오메가3", "cat-overseas-health", "overseas");
  await insert("ca-apple", "CA-APPLE", "사과 3kg", "cat-domestic-farm");
  await insert("ca-dbonly", "CA-DBONLY", "DB센터에만 있는 상품", "cat-domestic-farm");
  // 예전에 '식품' 아래 만들어 발주오라 과일류와 연결해 둔 2차 카테고리(자리·이름이 발주오라와 다름)
  await executeSql("INSERT INTO subcategories (id, categoryId, name, sortOrder, isActive) VALUES ('sub-old-fruit', 'cat-domestic-food', '과일', 0, 1)");
  await compare(admin, SNAPSHOTS());
  const saved = await api(admin, "/api/baljuora/admin/settings", "PUT", { subcategoryMap: { "sub-old-fruit": "bj-fruit" } });
  expect(saved.ok).toBe(true);
}

type Preview = {
  ready: boolean;
  compared: boolean;
  tree: { creates: Array<{ path: string; depth: number; shippingType: string | null }>; renames: Array<{ from: string; to: string }>; moves: Array<{ fromPath: string; toPath: string }>; doogoOnly: string[] };
  products: { linked: number; known: number; change: number; linksChange: number; primaryMove: number; brandOnly: number; multi: number; samples: Array<{ name: string; from: string[]; to: string[]; primaryFrom: string | null; primaryTo: string | null }> };
  pending: number;
  last: { totals: Record<string, number> } | null;
};

const linksOf = async (productId: string) => (await executeSql("SELECT categoryId, subcategoryId FROM product_categories WHERE productId = ? ORDER BY sortOrder", [productId])).rows.map((row) => String(row.subcategoryId || row.categoryId));
const subId = async (name: string, parentName?: string) => {
  const rows = (await executeSql("SELECT s.id, s.parentId, p.name AS parentName FROM subcategories s LEFT JOIN subcategories p ON p.id = s.parentId WHERE s.name = ?", [name])).rows;
  const match = rows.find((row) => (parentName ? row.parentName === parentName : !row.parentId)) ?? rows[0];
  return match ? String(match.id) : null;
};

describe("발주오라 카테고리와 똑같이 맞추기(API)", () => {
  it("미리보기 → 맞추기: 브랜드별 3단계까지 DB센터에 만들고, 상품 카테고리(여러 개)·대표 카테고리를 발주오라와 같게, 다음 비교에 카테고리 차이 없음", async () => {
    const admin = await adminToken();
    await seed(admin);

    const preview = await api<Preview>(admin, "/api/baljuora/admin/categories/align");
    expect(preview.status).toBe(200);
    expect(preview.data).toMatchObject({ ready: true, compared: true });
    expect(preview.data.tree.creates.map((item) => item.path)).toEqual([
      "🥕 농산 > 채소류",
      "✈️ 해외 건강식품 > 캐나다 건강식품",
      "🌏 브랜드별",
      "🌏 브랜드별 > 국내 건강식품",
      "🌏 브랜드별 > 국내 건강식품 > 광동365",
      "🌏 브랜드별 > 국내 건강식품 > ENB",
      "🌏 브랜드별 > 해외 건강식품",
      "🌏 브랜드별 > 해외 건강식품 > 나우푸드"
    ]);
    expect(preview.data.tree.renames).toEqual(expect.arrayContaining([{ from: "🎁 선물세트", to: "🎁 선물 세트", depth: 1 }, { from: "과일", to: "과일류", depth: 2 }]));
    expect(preview.data.tree.moves).toEqual([{ name: "과일", fromPath: "🥫 식품 > 과일", toPath: "🥕 농산 > 과일류" }]);
    expect(preview.data.products).toMatchObject({ linked: 5, known: 5, change: 5, linksChange: 5, primaryMove: 1, brandOnly: 1, multi: 2 });
    const fruit = preview.data.products.samples.find((sample) => sample.name === "감귤 5kg")!;
    expect(fruit).toMatchObject({ from: ["🥫 식품"], to: ["🥕 농산 > 과일류"], primaryFrom: "🥫 식품", primaryTo: "🥕 농산" });
    // 미리보기는 아무것도 바꾸지 않음
    expect(await linksOf("ca-vita")).toEqual([]);
    expect((await executeSql("SELECT count(*) AS n FROM categories WHERE name LIKE '%브랜드별%'")).rows[0].n).toBe(0);

    const run = await api<{ done: boolean; preview: Preview }>(admin, "/api/baljuora/admin/categories/align/run", "POST", {});
    expect(run.status).toBe(200);
    expect(run.data.done).toBe(true);
    expect(run.data.preview.pending).toBe(0);
    expect(run.data.preview.last?.totals).toMatchObject({ createdCategories: 8, renamed: 2, moved: 1, primaryMoved: 1, linksChanged: 5, failed: 0 });

    // 카테고리: 브랜드별 1차(국내) + 3단계, 옮긴 과일류, 이름 바꾼 선물 세트
    const brand = (await executeSql("SELECT id, shippingType FROM categories WHERE name = '🌏 브랜드별'")).rows[0];
    expect(brand.shippingType).toBe("domestic");
    const kd = await subId("광동365", "국내 건강식품");
    const enb = await subId("ENB", "국내 건강식품");
    const now = await subId("나우푸드", "해외 건강식품");
    const canada = await subId("캐나다 건강식품");
    expect((await executeSql("SELECT categoryId, parentId, name FROM subcategories WHERE id = 'sub-old-fruit'")).rows[0]).toMatchObject({ categoryId: "cat-domestic-farm", parentId: null, name: "과일류" });
    expect((await executeSql("SELECT name FROM categories WHERE id = 'cat-domestic-gift'")).rows[0].name).toBe("🎁 선물 세트");

    // 상품: 여러 카테고리 · 대표 카테고리
    expect(await linksOf("ca-vita")).toEqual(["cat-domestic-health", kd]);
    expect(await linksOf("ca-fruit")).toEqual(["sub-old-fruit"]);
    expect(await linksOf("ca-enb")).toEqual([enb]);
    expect(await linksOf("ca-now")).toEqual([canada, now]);
    expect(await linksOf("ca-apple")).toEqual(["cat-domestic-farm"]);
    expect(await linksOf("ca-dbonly")).toEqual([]);
    const primary = async (id: string) => (await executeSql("SELECT categoryId FROM products WHERE id = ?", [id])).rows[0].categoryId;
    expect(await primary("ca-fruit")).toBe("cat-domestic-farm");
    // 브랜드별에만 있는 상품·배송유형이 다른 상품은 대표 카테고리 그대로
    expect(await primary("ca-enb")).toBe("cat-domestic-health");
    expect(await primary("ca-now")).toBe("cat-overseas-health");
    // 대표 카테고리를 옮겨도 가격변동 이력은 남기지 않음(quiet)
    expect((await executeSql("SELECT count(*) AS n FROM price_histories WHERE productId = 'ca-fruit'")).rows[0].n).toBe(0);

    // 같은 발주오라 값으로 다시 비교해도 카테고리 차이는 없음
    await compare(admin, SNAPSHOTS());
    const changes = await api<{ items: Array<{ productId: string; diffs: Array<{ field: string }> }> }>(admin, "/api/baljuora/admin/changes");
    const categoryDiffs = changes.data.items.filter((item) => item.diffs.some((diff) => diff.field === "category")).map((item) => item.productId);
    expect(categoryDiffs).toEqual([]);

    // 다시 눌러도 할 일 없음
    const again = await api<Preview>(admin, "/api/baljuora/admin/categories/align");
    expect(again.data.pending).toBe(0);
    expect(again.data.tree.creates).toEqual([]);

    // 관리자 상품 목록·공개 단가표: 함께 넣은 카테고리와 2·3차 카테고리를 줌
    const adminProducts = await api<{ products: Array<{ id: string; categoryLinks?: string[] }>; subcategories: Array<{ id: string; parentId: string | null }> }>(admin, "/api/catalog/admin/products");
    expect(adminProducts.data.products.find((product) => product.id === "ca-vita")?.categoryLinks).toEqual(["cat-domestic-health", kd]);
    expect(adminProducts.data.products.find((product) => product.id === "ca-dbonly")?.categoryLinks).toBeUndefined();
    expect(adminProducts.data.subcategories.find((sub) => sub.id === kd)?.parentId).toBeTruthy();
    // 공개 단가표도 함께 넣은 카테고리·2·3차 카테고리를 줌(화면이 거르기·아래 칸 버튼에 씀)
    const publicRes = await app.fetch(new Request("http://localhost/api/catalog"));
    const publicData = ((await publicRes.json()) as { data: { products: Array<{ id: string; categoryLinks?: string[] }>; subcategories: Array<{ id: string; parentId: string | null }> } }).data;
    expect(publicData.products.find((product) => product.id === "ca-vita")?.categoryLinks).toEqual(["cat-domestic-health", kd]);
    expect(publicData.subcategories.some((sub) => sub.id === kd && sub.parentId)).toBe(true);
    const summary = await api<{ categories: Array<{ id: string; productCount: number; primaryCount: number }>; subcategories: Array<{ id: string; productCount: number }> }>(admin, "/api/catalog/admin/categories/summary");
    const brandRow = summary.data.categories.find((category) => category.id === brand.id)!;
    // 브랜드별: 비타500·ENB·나우푸드(대표 카테고리가 아니어도 셈), 상품마다 한 번
    expect(brandRow).toMatchObject({ productCount: 3, primaryCount: 0 });
    expect(summary.data.subcategories.find((sub) => sub.id === kd)?.productCount).toBe(1);
  });

  it("맞춘 뒤 동기화: 발주오라에서 브랜드를 바꾸면 '발주오라에서 바뀜' → 가져오기로 함께 넣은 카테고리가 바뀌고, DB센터에서 브랜드를 더하면 'DB센터에서 바뀜' → 묶음 그대로 보냄", async () => {
    const admin = await adminToken();
    await seed(admin);
    const run = await api<{ done: boolean }>(admin, "/api/baljuora/admin/categories/align/run", "POST", {});
    expect(run.data.done).toBe(true);
    const kd = await subId("광동365", "국내 건강식품");
    const enb = await subId("ENB", "국내 건강식품");

    // 1) 발주오라에서 비타500 브랜드를 광동365 → ENB로
    const changed = SNAPSHOTS().map((item) => (item.id === "bj-p-vita" ? { ...item, categoryIds: ["bj-health", "bj-enb"] } : item));
    await compare(admin, changed);
    let changes = await api<{ items: Array<{ productId: string; diffs: Array<{ field: string; direction: string; doogo: string | null; baljuora: string | null }> }> }>(admin, "/api/baljuora/admin/changes");
    const vitaDiff = changes.data.items.find((item) => item.productId === "ca-vita")?.diffs.find((diff) => diff.field === "category");
    expect(vitaDiff).toMatchObject({ direction: "pull", doogo: "bj-health,bj-kd", baljuora: "bj-health,bj-enb" });
    const pulled = await api<{ updated: number; skipped: unknown[] }>(admin, "/api/baljuora/admin/pull", "POST", { productIds: ["ca-vita"], onlyPulled: true });
    expect(pulled.data).toMatchObject({ updated: 1, skipped: [] });
    expect(await linksOf("ca-vita")).toEqual(["cat-domestic-health", enb]);
    changes = await api(admin, "/api/baljuora/admin/changes");
    expect(changes.data.items.find((item) => item.productId === "ca-vita")?.diffs.some((diff) => diff.field === "category") ?? false).toBe(false);

    // 2) DB센터 상품 창에서 ENB 비타민에 광동365를 더함(대표 카테고리 💊 건강식품은 그대로 → 저장 값 = 대표 + 칩)
    const product = (await api<{ products: Array<Record<string, unknown>> }>(admin, "/api/catalog/admin/products")).data.products.find((item) => item.id === "ca-enb")!;
    const saved = await api<{ categoryLinks: string[]; categoryLinksWarning: string | null }>(admin, "/api/catalog/admin/products/ca-enb", "PUT", {
      productCode: product.productCode, name: product.name, costPrice: product.costPrice, aPrice: product.aPrice, generalPrice: product.generalPrice,
      salePrice: product.salePrice, salePriceMode: product.salePriceMode, shippingType: product.shippingType, categoryId: product.categoryId,
      isAlwaysOnSale: true, isVisible: true, isSoldOut: false, categoryLinks: ["cat-domestic-health", enb, kd]
    });
    expect(saved.ok).toBe(true);
    expect(saved.data.categoryLinks).toEqual(["cat-domestic-health", enb, kd]);
    changes = await api(admin, "/api/baljuora/admin/changes");
    const enbDiff = changes.data.items.find((item) => item.productId === "ca-enb")?.diffs.find((diff) => diff.field === "category");
    expect(enbDiff).toMatchObject({ direction: "push", doogo: "bj-health,bj-enb,bj-kd", baljuora: "bj-enb" });
    const push = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "push", productIds: ["ca-enb"] });
    expect(push.ok).toBe(true);
    const plan = (await (await app.fetch(new Request(`http://localhost/api/baljuora/runner/${push.data.code}`))).json()) as { data: { plan: { items: Array<{ fields: string[]; values: { categoryId: string | null; categoryIds: string[]; categoryExact?: boolean } }> } } };
    const item = plan.data.plan.items[0];
    expect(item.fields).toContain("category");
    expect(item.values).toMatchObject({ categoryId: "bj-health", categoryIds: ["bj-health", "bj-enb", "bj-kd"], categoryExact: true });

    // 3) 대표 카테고리를 바꾸면 예전 대표 카테고리 칸은 빠지고 새 대표 카테고리가 들어감(브랜드는 그대로)
    const moved = await api(admin, "/api/catalog/admin/products/ca-enb", "PUT", {
      productCode: product.productCode, name: product.name, costPrice: product.costPrice, aPrice: product.aPrice, generalPrice: product.generalPrice,
      salePrice: product.salePrice, salePriceMode: product.salePriceMode, shippingType: product.shippingType, categoryId: "cat-domestic-food",
      isAlwaysOnSale: true, isVisible: true, isSoldOut: false
    });
    expect(moved.ok).toBe(true);
    expect(await linksOf("ca-enb")).toEqual(["cat-domestic-food", enb, kd]);
  });

  it("비교 전이면 400, 로그인 없으면 401", async () => {
    const admin = await adminToken();
    const before = await api<Preview>(admin, "/api/baljuora/admin/categories/align");
    expect(before.data.compared).toBe(false);
    const run = await api(admin, "/api/baljuora/admin/categories/align/run", "POST", {});
    expect(run.status).toBe(400);
    const anonymous = await app.fetch(new Request("http://localhost/api/baljuora/admin/categories/align"));
    expect(anonymous.status).toBe(401);
  });
});

// 미리보기 배포는 운영 DB를 같이 쓰고 migration 040은 운영 배포 때만 적용됩니다: 040 칸·표가 없는 DB에서도 화면·저장이 예전처럼 동작해야 합니다.
describe("migration 040 전 DB(3차 칸·상품 여러 카테고리 표 없음)", () => {
  it("상품 목록·공개 단가표·카테고리 화면·2차 카테고리 만들기·상품 저장은 그대로, 여러 카테고리 저장은 안내, 맞추기는 409", async () => {
    const { resetCategoryTreeReadyForTest } = await import("../services/category-links");
    const admin = await adminToken();
    await insert("ca-old", "CA-OLD", "예전 DB 상품", "cat-domestic-farm");
    await executeSql("DROP INDEX IF EXISTS idx_subcategories_parent");
    await executeSql("ALTER TABLE subcategories DROP COLUMN parentId");
    await executeSql("DROP TABLE IF EXISTS product_categories");
    resetCategoryTreeReadyForTest();
    try {
      const products = await api<{ products: Array<{ id: string; categoryLinks?: string[] }>; subcategories: unknown[] }>(admin, "/api/catalog/admin/products");
      expect(products.status).toBe(200);
      expect(products.data.products.find((product) => product.id === "ca-old")?.categoryLinks).toBeUndefined();
      const publicCatalog = await app.fetch(new Request("http://localhost/api/catalog"));
      expect(publicCatalog.status).toBe(200);
      const summary = await api<{ ready: boolean; categories: Array<{ id: string; productCount: number }> }>(admin, "/api/catalog/admin/categories/summary");
      expect(summary.data.ready).toBe(false);
      expect(summary.data.categories.find((category) => category.id === "cat-domestic-farm")?.productCount).toBeGreaterThan(0);
      const sub = await api<{ subcategory: { id: string; parentId: string | null } }>(admin, "/api/catalog/admin/subcategories", "POST", { categoryId: "cat-domestic-farm", name: "과일류" });
      expect(sub.status).toBe(201);
      expect(sub.data.subcategory.parentId).toBeNull();
      const third = await api(admin, "/api/catalog/admin/subcategories", "POST", { categoryId: "cat-domestic-farm", name: "감귤", parentId: sub.data.subcategory.id });
      expect(third.status).toBe(409);
      const renamed = await api(admin, `/api/catalog/admin/subcategories/${sub.data.subcategory.id}`, "PUT", { name: "과일" });
      expect(renamed.status).toBe(200);
      const saved = await api<{ categoryLinksWarning: string | null }>(admin, "/api/catalog/admin/products/ca-old", "PUT", {
        productCode: "CA-OLD", name: "예전 DB 상품 고침", costPrice: 9000, aPrice: 12000, generalPrice: 12000, salePrice: 15000, salePriceMode: "fixed",
        shippingType: "domestic", categoryId: "cat-domestic-food", isAlwaysOnSale: true, isVisible: true, isSoldOut: false, categoryLinks: ["cat-domestic-food"]
      });
      expect(saved.status).toBe(200);
      expect(saved.data.categoryLinksWarning).toContain("DB 업데이트(040)");
      const preview = await api<{ ready: boolean }>(admin, "/api/baljuora/admin/categories/align");
      expect(preview.data.ready).toBe(false);
      const run = await api(admin, "/api/baljuora/admin/categories/align/run", "POST", {});
      expect(run.status).toBe(409);
      const removed = await api(admin, `/api/catalog/admin/subcategories/${sub.data.subcategory.id}`, "DELETE");
      expect(removed.status).toBe(200);
    } finally {
      resetCategoryTreeReadyForTest();
    }
  });
});
