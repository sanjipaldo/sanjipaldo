// 2026-11-30 관리자 요청 — 발주오라 묶음상품 ↔ DB센터 옵션 묶음:
// ① 옵션 묶음 관리 '발주오라 묶음 읽고 비교'(비교 작업 + 묶음상품) → 저장한 묶음·자동 묶음과 발주오라 묶음을 짝지어 같음/다름/없음/발주오라에만 있음
// ② '자동 묶음 모두 저장'(이대로 저장과 같게, 똑같은 발주오라 묶음은 바로 연결) ③ '발주오라로 보내기'(없는 묶음 새로 등록 · 고른 묶음 DB센터대로)
// ④ 결과(연결 기록·발주오라 묶음 기록) ⑤ 운영 홈 상품 동기화가 같은 작업에서 새로 등록한 상품이 든 묶음·DB센터에서 바꾼 묶음을 함께 보냄.
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BaljuoraProductSnapshot } from "@repo/shared/baljuora-sync";
import { bundlePushAction, compareBundles } from "@repo/shared/baljuora-bundles";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "baljuora-bundles-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const CATEGORY = "cat-domestic-farm";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sync_jobs", "baljuora_sync_store", "external_product_links", "product_group_items", "product_groups", "product_categories"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM content_settings WHERE key = 'product_group_exclusions'");
  await executeSql("DELETE FROM price_histories WHERE productId LIKE 'bb-%'");
  await executeSql("DELETE FROM catalog_activity_logs WHERE productId LIKE 'bb-%'");
  await executeSql("DELETE FROM products WHERE id LIKE 'bb-%'");
  // 처음 설치 때 들어간 예시 상품은 지운 상품으로 둡니다(이 파일의 상품만 — 테스트용 임시 DB).
  await executeSql("UPDATE products SET deletedAt = COALESCE(deletedAt, '2000-01-01T00:00:00.000Z'), isVisible = 0 WHERE id NOT LIKE 'bb-%'");
});

const insert = (id: string, name: string, price: number, image: string | null = null) => executeSql(
  "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES (?, ?, ?, ?, '청도농원', 9000, ?, ?, NULL, 'autonomous', 'domestic', ?, 1, 0, 1, 1)",
  [id, id.toUpperCase(), name, image, price, price, CATEGORY]
);

async function seedProducts() {
  await insert("bb-a1", "[본] 벌교 새꼬막 대 1kg", 7000);
  await insert("bb-a2", "[본] 벌교 새꼬막 중 1kg", 5000);
  await insert("bb-a3", "[본] 벌교 새꼬막 소 1kg", 3000);
  await insert("bb-s1", "[본] 설향 딸기 500g", 15000);
  await insert("bb-s2", "[본] 설향 딸기 800g", 23000);
  await insert("bb-g1", "[제] 감귤 3kg", 9000);
  await insert("bb-g2", "[제] 감귤 5kg", 14000);
  // 발주오라에 아직 없는 상품(상품 동기화가 새로 등록)
  await insert("bb-n1", "[본] 부사 사과 2kg", 12000, "https://doogofood.test/apple-2.jpg");
  await insert("bb-n2", "[본] 부사 사과 5kg", 26000, "https://doogofood.test/apple-5.jpg");
}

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

async function runner<T>(code: string, path = "", body?: unknown) {
  const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

function snapshot(id: string, name: string, extra: Partial<BaljuoraProductSnapshot> = {}): BaljuoraProductSnapshot {
  return { id: `bj-${id}`, kind: "product", code: `BB-${id.toUpperCase()}`, name, supplyPrice: 10000, consumerPrice: null, purchaseCost: 9000, groupPrice: null, imageUrls: [`https://files.baljuora.com/${id}.jpg`], isVisible: true, isSoldOut: false, updatedAt: "2026-11-30T00:00:00Z", categoryIds: ["bj-sea"], ...extra };
}

const linked = () => [
  snapshot("a1", "[본] 벌교 새꼬막 대 1kg"),
  snapshot("a2", "[본] 벌교 새꼬막 중 1kg"),
  snapshot("a3", "[본] 벌교 새꼬막 소 1kg"),
  snapshot("s1", "[본] 설향 딸기 500g", { categoryIds: ["bj-fruit"] }),
  snapshot("s2", "[본] 설향 딸기 800g", { categoryIds: ["bj-fruit"] }),
  snapshot("g1", "[제] 감귤 3kg", { categoryIds: ["bj-fruit"] }),
  snapshot("g2", "[제] 감귤 5kg", { categoryIds: ["bj-fruit"] })
];
const categories = [{ id: "bj-farm", name: "🥕 농산", children: [{ id: "bj-fruit", name: "과일류", children: [] }] }, { id: "bj-sea", name: "🐟 수산", children: [] }];
const bundlesOf = () => [
  { id: "bd-straw", name: "[본] 설향 딸기 (2개)", imageUrl: "https://files.baljuora.com/straw.jpg", categoryIds: ["bj-fruit"], productIds: ["bj-s2", "bj-s1"], isVisible: true, updatedAt: "2026-11-01T00:00:00Z" },
  { id: "bd-gyul", name: "[제] 감귤 세트", imageUrl: null, categoryIds: ["bj-fruit"], productIds: ["bj-g1"], isVisible: true, updatedAt: "2026-11-01T00:00:00Z" },
  { id: "bd-other", name: "로얄 파이토젠", imageUrl: null, productIds: [], isVisible: true, updatedAt: "2026-11-01T00:00:00Z" }
];

type Overview = {
  read: { count: number; complete: boolean } | null;
  counts: Record<string, number>;
  groups: Array<{ id: string; auto: boolean; name: string; status: string; change: string | null; linked: boolean; bundle: { id: string; name: string } | null; unregistered: Array<{ name: string }>; added: Array<{ id: string; name: string }>; removed: Array<{ id: string }>; nameDiffers: boolean; orderDiffers: boolean; autoAction: string | null }>;
  baljuoraOnly: Array<{ id: string; name: string }>;
  lastPush: { created: number; updated: number; failed: number } | null;
};
const byName = (overview: Overview, name: string) => overview.groups.find((group) => group.name === name)!;

// 옵션 묶음 관리 '발주오라 묶음 읽고 비교': 비교 작업(상품 + 묶음상품)을 책갈피처럼 끝냅니다.
async function readBundles(admin: string, bundles = bundlesOf(), snapshots = linked()) {
  const started = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/bundles/read", "POST", {});
  expect(started.status).toBe(200);
  const job = await runner<{ plan: { type: string; bundles: { relations: string }; sales: unknown } }>(started.data.code);
  expect(job.data.plan).toMatchObject({ type: "compare", bundles: { relations: "all" }, sales: null });
  expect((await runner(started.data.code, "/results", { final: false, categories, snapshots })).status).toBe(200);
  expect((await runner(started.data.code, "/results", { final: false, bundles })).status).toBe(200);
  expect((await runner(started.data.code, "/results", { final: true, bundlesDone: { complete: true, error: null } })).status).toBe(200);
  return started.data;
}

describe("공용 규칙: 묶음 짝짓기", () => {
  it("겹치는 상품이 많으면 짝, 연결 기록이 먼저, 이름만 같아도 약한 짝, 겹치기만 하면 overlap", () => {
    const groups = [
      { id: "g-same", name: "딸기", items: [{ productId: "p1", baljuoraId: "b1" }, { productId: "p2", baljuoraId: "b2" }] },
      { id: "g-part", name: "감귤", items: [{ productId: "p3", baljuoraId: "b3" }, { productId: "p4", baljuoraId: "b4" }, { productId: "p5", baljuoraId: "b5" }, { productId: "p6", baljuoraId: "b6" }] },
      { id: "g-name", name: "사과 선물", items: [{ productId: "p7", baljuoraId: null }] },
      { id: "g-miss", name: "꼬막", items: [{ productId: "p8", baljuoraId: "b8" }] }
    ];
    const bundles = [
      { id: "B-straw", name: "딸기 (2개)", imageUrl: null, isVisible: true, productIds: ["b2", "b1"] },
      { id: "B-gyul", name: "감귤 소포장", imageUrl: null, isVisible: true, productIds: ["b3"] },
      { id: "B-apple", name: "사과선물", imageUrl: null, isVisible: true, productIds: ["x1"] }
    ];
    const { comparisons, baljuoraOnly } = compareBundles(groups, bundles, {});
    const get = (id: string) => comparisons.find((item) => item.groupId === id)!;
    expect(get("g-same")).toMatchObject({ bundleId: "B-straw", status: "same", orderDiffers: true, nameDiffers: false });
    // 4개 중 1개만 겹침(자카드 0.25) → 짝 아님, 겹침
    expect(get("g-part")).toMatchObject({ bundleId: null, status: "overlap", overlaps: [{ bundleId: "B-gyul", shared: 1 }] });
    expect(get("g-name")).toMatchObject({ bundleId: "B-apple", status: "differs", unregistered: ["p7"], change: "initial" });
    expect(get("g-miss")).toMatchObject({ bundleId: null, status: "missing" });
    expect(baljuoraOnly).toEqual([{ bundleId: "B-gyul", overlaps: [{ groupId: "g-part", shared: 1 }] }]);
    expect(bundlePushAction(get("g-miss"))).toBe("create");
    expect(bundlePushAction(get("g-part"))).toBeNull();
    expect(bundlePushAction(get("g-part"), { create: true })).toBe("create");
    expect(bundlePushAction(get("g-name"))).toBeNull();
    expect(bundlePushAction(get("g-name"), { adopt: true })).toBe("update");
    // 연결 기록: 마지막으로 같았던 값 → DB센터에서 바꾸면 doogo(저절로 고침), 발주오라에서 바꾸면 baljuora(관리자가 고를 때만)
    const base = { doogoName: "딸기", doogoIds: ["b1", "b2"], baljuoraName: "딸기 (2개)", baljuoraIds: ["b2", "b1"], image: null, at: "x" };
    const linkedGroups = [{ ...groups[0], items: [...groups[0].items, { productId: "p9", baljuoraId: "b9" }] }];
    const doogo = compareBundles(linkedGroups, bundles, { "g-same": { baljuoraId: "B-straw", base, linkedAt: "x" } }).comparisons[0];
    expect(doogo).toMatchObject({ status: "differs", change: "doogo", added: ["b9"], linked: true });
    expect(bundlePushAction(doogo)).toBe("update");
    const baljuora = compareBundles([groups[0]], [{ ...bundles[0], productIds: ["b2"] }], { "g-same": { baljuoraId: "B-straw", base, linkedAt: "x" } }).comparisons[0];
    expect(baljuora).toMatchObject({ status: "differs", change: "baljuora", added: ["b1"] });
    expect(bundlePushAction(baljuora)).toBeNull();
    // 양쪽 다 그대로면(발주오라가 순서만 바꿔 저장) 같음
    expect(compareBundles([groups[0]], [bundles[0]], { "g-same": { baljuoraId: "B-straw", base, linkedAt: "x" } }).comparisons[0].status).toBe("same");
  });
});

describe("발주오라 묶음상품 ↔ 옵션 묶음(2026-11-30)", () => {
  it("읽고 비교 → 자동 묶음 모두 저장 → 발주오라로 보내기 → 결과 → 다시 같음", async () => {
    await seedProducts();
    const admin = await adminToken();
    expect((await api(admin, "/api/baljuora/admin/bundles/push", "POST", {})).status).toBe(400); // 읽기 전에는 보내지 않음
    await readBundles(admin);

    let overview = (await api<Overview>(admin, "/api/baljuora/admin/bundles")).data;
    expect(overview.read).toMatchObject({ count: 3, complete: true });
    expect(overview.groups.every((group) => group.auto)).toBe(true);
    expect(byName(overview, "[본] 벌교 새꼬막")).toMatchObject({ status: "missing", bundle: null });
    expect(byName(overview, "[본] 설향 딸기")).toMatchObject({ status: "same", bundle: { id: "bd-straw" }, orderDiffers: true });
    expect(byName(overview, "[제] 감귤")).toMatchObject({ status: "differs", change: "initial", bundle: { id: "bd-gyul" }, nameDiffers: true, added: [{ id: "bj-g2", name: "[제] 감귤 5kg" }] });
    expect(byName(overview, "[본] 부사 사과")).toMatchObject({ status: "missing", unregistered: [{ name: "[본] 부사 사과 2kg" }, { name: "[본] 부사 사과 5kg" }] });
    expect(overview.baljuoraOnly.map((bundle) => bundle.name)).toEqual(["로얄 파이토젠"]);
    expect(overview.counts).toMatchObject({ auto: 4, saved: 0, autoSame: 1, baljuoraOnly: 1 });

    // 자동 묶음 모두 저장(이대로 저장과 같게 — 옵션은 일반공급가 낮은 순, 옵션 이름·이미지는 비움)
    const saved = await api<{ saved: number; products: number }>(admin, "/api/catalog/admin/groups/save-auto", "POST", {});
    expect(saved.data).toMatchObject({ saved: 4, products: 9 });
    const items = await executeSql("SELECT g.name AS name, i.productId AS productId, i.optionLabel AS optionLabel FROM product_group_items i JOIN product_groups g ON g.id = i.groupId WHERE g.name = '[본] 벌교 새꼬막' ORDER BY i.sortOrder");
    expect(items.rows.map((row) => (row as { productId: string }).productId)).toEqual(["bb-a3", "bb-a2", "bb-a1"]);
    expect(items.rows.every((row) => (row as { optionLabel: string | null }).optionLabel === null)).toBe(true);
    const suggestions = await api<{ suggestions: unknown[] }>(admin, "/api/catalog/admin/groups/suggestions");
    expect(suggestions.data.suggestions).toEqual([]);

    overview = (await api<Overview>(admin, "/api/baljuora/admin/bundles")).data;
    expect(overview.counts).toMatchObject({ saved: 4, auto: 0, same: 1, differs: 1, missing: 2, unregistered: 1, willCreate: 1, willUpdate: 0 });
    // 똑같은 발주오라 묶음은 저장하자마자 연결(다음 비교에서 순서가 달라도 같음)
    expect(byName(overview, "[본] 설향 딸기")).toMatchObject({ status: "same", linked: true });
    expect(byName(overview, "[본] 벌교 새꼬막")).toMatchObject({ status: "missing", autoAction: "create" });
    expect(byName(overview, "[제] 감귤")).toMatchObject({ status: "differs", autoAction: null });

    // 발주오라로 보내기: 없는 묶음만 저절로(사과는 상품이 발주오라에 없어 빠짐, 감귤은 관리자가 고를 때만)
    const pushed = await api<{ code: string; job: { id: string }; counts: { bundleCreates: number; bundleUpdates: number; bundleLeftovers: Record<string, number> } }>(admin, "/api/baljuora/admin/bundles/push", "POST", {});
    expect(pushed.status).toBe(200);
    expect(pushed.data.counts).toMatchObject({ bundleCreates: 1, bundleUpdates: 0, bundleLeftovers: { unregistered: 1, manual: 1 } });
    const job = await runner<{ plan: { items: unknown[]; bundlesOnly: boolean; bundleSample: string; bundleItems: Array<Record<string, any>> } }>(pushed.data.code);
    expect(job.data.plan).toMatchObject({ items: [], bundlesOnly: true, bundleSample: "bd-straw" });
    const [create] = job.data.plan.bundleItems;
    const sea = byName(overview, "[본] 벌교 새꼬막");
    expect(create).toMatchObject({ groupId: sea.id, action: "create", baljuoraId: null, name: "[본] 벌교 새꼬막", categoryIds: ["bj-sea"], image: { value: "https://files.baljuora.com/a3.jpg" } });
    expect(create.products.map((entry: { baljuoraId: string }) => entry.baljuoraId)).toEqual(["bj-a3", "bj-a2", "bj-a1"]);

    // 책갈피 결과: 새 묶음 bd-new-1 → 연결·발주오라 묶음 기록
    const results = await runner(pushed.data.code, "/results", {
      final: true,
      items: [],
      bundleResults: [{ groupId: sea.id, ok: true, baljuoraId: "bd-new-1", sentIds: ["bj-a3", "bj-a2", "bj-a1"], applied: ["name", "products", "category", "image"], snapshot: { id: "bd-new-1", name: "[본] 벌교 새꼬막", imageUrl: "https://files.baljuora.com/a3.jpg", productIds: ["bj-a1", "bj-a2", "bj-a3"], isVisible: true } }]
    });
    expect(results.status).toBe(200);
    const finished = await api<{ job: { status: string; summary: { bundles: Record<string, number> }; progress: { message: string } } }>(admin, `/api/baljuora/admin/jobs/${pushed.data.job.id}`);
    expect(finished.data.job).toMatchObject({ status: "done", summary: { bundles: { total: 1, created: 1, updated: 0, failed: 0 } } });
    expect(finished.data.job.progress.message).toContain("묶음상품 새로 등록 1개");

    overview = (await api<Overview>(admin, "/api/baljuora/admin/bundles")).data;
    // 발주오라가 순서를 바꿔 저장해도(저장된 순서가 기준) 같음
    expect(byName(overview, "[본] 벌교 새꼬막")).toMatchObject({ status: "same", linked: true, bundle: { id: "bd-new-1" } });
    expect(overview.lastPush).toMatchObject({ created: 1, updated: 0, failed: 0 });

    // 감귤: 관리자가 'DB센터대로 맞추기'를 고르면 발주오라 묶음을 고침(이름·상품)
    const gyul = byName(overview, "[제] 감귤");
    const adopt = await api<{ code: string }>(admin, "/api/baljuora/admin/bundles/push", "POST", { adopt: [gyul.id] });
    const adoptJob = await runner<{ plan: { bundleItems: Array<Record<string, any>> } }>(adopt.data.code);
    expect(adoptJob.data.plan.bundleItems).toEqual([expect.objectContaining({ groupId: gyul.id, action: "update", baljuoraId: "bd-gyul", sendName: true, sendProducts: true, categoryIds: null, image: null })]);
  });

  it("다시 읽을 때 발주오라에서 지운 묶음·DB센터에서 푼 묶음의 연결은 지우고, 다음 비교에서 바뀐 쪽을 압니다", async () => {
    await seedProducts();
    const admin = await adminToken();
    await readBundles(admin);
    await api(admin, "/api/catalog/admin/groups/save-auto", "POST", {});
    let overview = (await api<Overview>(admin, "/api/baljuora/admin/bundles")).data;
    const straw = byName(overview, "[본] 설향 딸기");
    expect(straw.linked).toBe(true);
    // 발주오라에서 직원이 딸기 묶음에서 상품을 하나 뺌 → 다시 읽으면 '발주오라에서 바뀜'(저절로 덮어쓰지 않음)
    await readBundles(admin, bundlesOf().map((bundle) => bundle.id === "bd-straw" ? { ...bundle, productIds: ["bj-s1"], updatedAt: "2026-11-30T10:00:00Z" } : bundle));
    overview = (await api<Overview>(admin, "/api/baljuora/admin/bundles")).data;
    expect(byName(overview, "[본] 설향 딸기")).toMatchObject({ status: "differs", change: "baljuora", autoAction: null, added: [{ id: "bj-s2" }] });
    // 발주오라에서 딸기 묶음을 지우면 연결이 풀리고 '발주오라에 없음'(다시 등록 대상)
    await readBundles(admin, bundlesOf().filter((bundle) => bundle.id !== "bd-straw"));
    overview = (await api<Overview>(admin, "/api/baljuora/admin/bundles")).data;
    expect(byName(overview, "[본] 설향 딸기")).toMatchObject({ status: "missing", linked: false });
  });

  it("운영 홈 상품 동기화: 같은 작업에서 새로 등록하는 상품이 든 묶음과 DB센터에서 바꾼 연결 묶음을 함께 보냅니다", async () => {
    await seedProducts();
    const admin = await adminToken();
    await readBundles(admin);
    await api(admin, "/api/catalog/admin/groups/save-auto", "POST", {});
    const overview = (await api<Overview>(admin, "/api/baljuora/admin/bundles")).data;
    // DB센터에서 딸기 묶음에 새 상품(발주오라에 이미 있는 상품)을 넣음 → DB센터에서 바꿈
    await insert("bb-s3", "[본] 설향 딸기 1kg", 30000);
    const straw = byName(overview, "[본] 설향 딸기");
    expect((await api(admin, "/api/catalog/admin/groups/assign", "POST", { productIds: ["bb-s3"], groupId: straw.id })).status).toBe(200);

    const preview = await api<{ bundles: { count: number; creates: number; updates: number } }>(admin, "/api/baljuora/admin/ops-sync/products/preview");
    // 미리보기 때는 새 딸기 상품이 아직 발주오라에 없어 이번에 함께 등록할 상품으로 셈(딸기 묶음은 고치기)
    expect(preview.data.bundles).toMatchObject({ count: 3, creates: 2, updates: 1 });

    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/products/start", "POST", { options: { updates: false, hides: false, categories: false } });
    expect(started.status).toBe(200);
    const compare = await runner<{ plan: { bundles: { relations: string; known: Record<string, string> } } }>(started.data.code);
    expect(compare.data.plan.bundles).toMatchObject({ relations: "changed", known: { "bd-straw": "2026-11-01T00:00:00Z" } });
    await runner(started.data.code, "/results", { final: false, categories, snapshots: [...linked(), snapshot("s3", "[본] 설향 딸기 1kg", { categoryIds: ["bj-fruit"] })] });
    // 바뀌지 않은 묶음은 상품을 다시 읽지 않음(cached → 예전 상품 목록)
    await runner(started.data.code, "/results", { final: false, bundles: bundlesOf().map((bundle) => ({ ...bundle, productIds: undefined, cached: true })) });
    await runner(started.data.code, "/results", { final: true, bundlesDone: { complete: true, error: null } });
    const next = await runner<{ next: { code: string; type: string } | null; planned: Record<string, number> | null }>(started.data.code, "/next", {});
    expect(next.data.next?.type).toBe("push");
    expect(next.data.planned).toMatchObject({ creates: 2, bundles: 3 });
    const push = await runner<{ plan: { items: Array<{ productId: string; action: string }>; bundleItems: Array<Record<string, any>> } }>(next.data.next!.code);
    expect(push.data.plan.items.map((item) => [item.productId, item.action])).toEqual([["bb-n1", "create"], ["bb-n2", "create"]]);
    const bundleByName = new Map(push.data.plan.bundleItems.map((item) => [item.name, item]));
    // 사과: 같은 작업에서 등록하는 상품(baljuoraId null)·이미지·카테고리는 등록한 상품에서
    expect(bundleByName.get("[본] 부사 사과")).toMatchObject({ action: "create", categoryFromProduct: "bb-n1", image: { fromProduct: "bb-n1" } });
    expect(bundleByName.get("[본] 부사 사과")!.products.map((entry: { productId: string; baljuoraId: string | null }) => [entry.productId, entry.baljuoraId])).toEqual([["bb-n1", null], ["bb-n2", null]]);
    expect(bundleByName.get("[본] 벌교 새꼬막")).toMatchObject({ action: "create" });
    // 딸기: DB센터에서 상품을 넣음 → 고치기(상품만)
    expect(bundleByName.get("[본] 설향 딸기")).toMatchObject({ action: "update", baljuoraId: "bd-straw", sendName: false, sendProducts: true });
    expect(bundleByName.get("[본] 설향 딸기")!.products.map((entry: { baljuoraId: string }) => entry.baljuoraId)).toEqual(["bj-s1", "bj-s2", "bj-s3"]);
    // 감귤(처음부터 다름)은 저절로 보내지 않음
    expect(bundleByName.has("[제] 감귤")).toBe(false);
  });

  it("관리자 로그인이 없으면 401", async () => {
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/bundles"))).status).toBe(401);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/bundles/read", { method: "POST" }))).status).toBe(401);
    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/groups/save-auto", { method: "POST" }))).status).toBe(401);
  });
});
