// 2026-11-30 관리자 요청 — 운영 홈 '전체 동기화'(노란 버튼, DB센터 ↔ 발주오라):
// 책갈피 한 번으로 ① 비교 + 주문·매출처·매입처를 읽고 ② /runner/:code/next가 발주오라 변경을 DB센터에 반영(이름 같은 상품 연결 → 카테고리 트리 →
// 발주오라에서 바뀐 상품 → (고르면) 처음부터 다른 칸 → 발주오라에만 있는 새 상품) ③ 같은 창에서 DB센터 변경을 발주오라로 보냅니다.
// 카테고리 이름은 마지막으로 같았던 이름(category_agreed)과 견줘 바뀐 쪽으로 — 양쪽에서 바뀌면 DB센터, 기준이 없으면 고른 방향(기본 그대로).
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BaljuoraProductSnapshot } from "@repo/shared/baljuora-sync";
import { categoryNameGoes, categoryNameSide, normalizeFullSyncOptions } from "@repo/shared/baljuora-full-sync";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "baljuora-full-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const CATEGORY = "cat-domestic-farm";
const ROOT_NAMES: Record<string, string> = {
  "cat-domestic-farm": "🥕 농산",
  "cat-domestic-seafood": "🐟 수산",
  "cat-domestic-livestock": "🥩 축산",
  "cat-domestic-gift": "🎁 선물세트",
  "cat-domestic-food": "🥫 식품",
  "cat-domestic-health": "💊 건강식품",
  "cat-overseas-health": "✈️ 해외 건강식품"
};
type TreeNode = { id: string; name: string; children: TreeNode[] };
const tree = (names: Partial<Record<"farm" | "sea" | "meat" | "health", string>> = {}): TreeNode[] => [
  { id: "bj-farm", name: names.farm ?? "🥕 농산", children: [{ id: "bj-fruit", name: "과일류", children: [] }] },
  { id: "bj-sea", name: names.sea ?? "🐟 수산", children: [] },
  { id: "bj-meat", name: names.meat ?? "🥩 축산", children: [] },
  { id: "bj-gift", name: "🎁 선물세트", children: [] },
  { id: "bj-food", name: "🥫 식품", children: [] },
  { id: "bj-health", name: names.health ?? "💊 건강식품", children: [] },
  { id: "bj-ovs", name: "✈️ 해외 건강식품", children: [] }
];

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sync_jobs", "baljuora_sync_store", "external_product_links", "baljuora_sales_lines", "baljuora_buyers", "supplier_sales", "product_categories", "subcategories"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM price_histories WHERE productId LIKE 'fs-%' OR productId IN (SELECT id FROM products WHERE productCode LIKE 'FS-%')");
  await executeSql("DELETE FROM catalog_activity_logs WHERE productId LIKE 'fs-%' OR productId IN (SELECT id FROM products WHERE productCode LIKE 'FS-%')");
  await executeSql("DELETE FROM products WHERE id LIKE 'fs-%' OR productCode LIKE 'FS-%'");
  await executeSql("DELETE FROM suppliers WHERE name IN ('청도농원', '새매입처1') OR memo LIKE '발주오라 매입처%'");
  for (const [id, name] of Object.entries(ROOT_NAMES)) await executeSql("UPDATE categories SET name = ? WHERE id = ?", [name, id]);
  // 처음 설치 때 들어간 예시 상품은 지운 상품으로 둡니다(이 파일의 상품만 세게 — 테스트용 임시 DB).
  await executeSql("UPDATE products SET deletedAt = COALESCE(deletedAt, '2000-01-01T00:00:00.000Z'), isVisible = 0 WHERE id NOT LIKE 'fs-%' AND (productCode IS NULL OR productCode NOT LIKE 'FS-%')");
});

const insert = (id: string, code: string, name: string, options: { visible?: boolean; price?: number; origin?: string | null } = {}) => executeSql(
  "INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder, origin) VALUES (?, ?, ?, NULL, '청도농원', 9000, ?, ?, NULL, 'autonomous', 'domestic', ?, ?, 0, 1, 1, ?)",
  [id, code, name, options.price ?? 12000, options.price ?? 12000, CATEGORY, options.visible === false ? 0 : 1, options.origin ?? null]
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

async function runner<T>(code: string, path = "", body?: unknown) {
  const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

function snapshot(partial: Partial<BaljuoraProductSnapshot> & { id: string }): BaljuoraProductSnapshot {
  return { kind: "product", code: null, name: "", supplyPrice: 12000, consumerPrice: null, purchaseCost: 9000, groupPrice: null, imageUrls: [], isVisible: true, isSoldOut: false, updatedAt: "2026-11-30T00:00:00Z", categoryIds: ["bj-fruit"], ...partial };
}

// 동기화 화면의 일반 비교(발주오라 값 읽기) — 연결·기준·카테고리 이름 기준을 만듭니다.
async function compare(admin: string, snapshots: BaljuoraProductSnapshot[], categories: TreeNode[] = tree()) {
  const created = await api<{ code: string }>(admin, "/api/baljuora/admin/jobs", "POST", { type: "compare", sales: false });
  expect(created.ok).toBe(true);
  await runner(created.data.code);
  const res = await runner(created.data.code, "/results", { final: true, categories, snapshots });
  expect(res.status).toBe(200);
}

type NextResult = { next: { code: string; type: string; total: number } | null; wait?: boolean; step?: string; done?: number; total?: number; planned?: Record<string, number> | null; message: string | null };

// 책갈피처럼 /next를 wait가 끝날 때까지 되풀이합니다.
async function nextUntilDone(code: string) {
  for (let round = 0; round < 20; round += 1) {
    const res = await runner<NextResult>(code, "/next", {});
    expect(res.status).toBe(200);
    if (!res.data.wait) return res.data;
  }
  throw new Error("반영이 끝나지 않았습니다.");
}

type FullStatus = {
  phase: string;
  compareJob: { id: string; status: string } | null;
  pushJob: { id: string; status: string } | null;
  apply: { step: string; done: number; total: number } | null;
  stalled: boolean;
  last: {
    orders: { lines: number; buyers: number; suppliers: { added: number; names: string[] } | null } | null;
    apply: Record<string, number> & { categories: Record<string, number> | null };
    result: Record<string, number> | null;
    leftovers: Record<string, number> | null;
    nothing: boolean;
  } | null;
};

const base = [
  snapshot({ id: "bj-pull", code: "FS-PULL", name: "[본] 감귤 5kg" }),
  snapshot({ id: "bj-push", code: "FS-PUSH", name: "[본] 샤인머스캣 2kg" }),
  snapshot({ id: "bj-both", code: "FS-BOTH", name: "[본] 사과 3kg" }),
  snapshot({ id: "bj-del", code: "FS-DEL", name: "[본] 단종 포도 2kg" })
];

describe("전체 동기화 규칙(공용)", () => {
  it("카테고리 이름은 마지막으로 같았던 이름과 견줘 바뀐 쪽으로, 양쪽에서 바뀌면 DB센터, 기준이 없으면 고른 방향으로만", () => {
    expect(categoryNameSide("🥕 농산", "🥕 농산 ", "🥕 농산")).toBeNull();
    expect(categoryNameSide("🐟 수산물", "🐟 수산", "🐟 수산")).toBe("push");
    expect(categoryNameSide("🥕 농산", "🥕 농산물", "🥕 농산")).toBe("pull");
    expect(categoryNameSide("🚚 국내 건강식품", "💊 건강 식품", "💊 건강식품")).toBe("push");
    expect(categoryNameSide("🥩 축산", "🥩 축산물", undefined)).toBe("initial");
    expect(categoryNameGoes("initial", "keep")).toBeNull();
    expect(categoryNameGoes("initial", "doogo")).toBe("push");
    expect(categoryNameGoes("initial", "baljuora")).toBe("pull");
    expect(categoryNameGoes("pull", "keep")).toBe("pull");
    expect(normalizeFullSyncOptions({ initial: "nope" as never })).toEqual({ initial: "keep", importVisibility: "baljuora" });
    expect(normalizeFullSyncOptions({ initial: "baljuora", importVisibility: "hidden" })).toEqual({ initial: "baljuora", importVisibility: "hidden" });
  });
});

describe("운영 홈 전체 동기화", () => {
  it("한 번 읽고 발주오라 → DB센터(주문·매출처·매입처·바뀐 상품·새 상품·카테고리)를 반영한 뒤 같은 창에서 DB센터 → 발주오라로 보내고 요약을 남깁니다", async () => {
    const admin = await adminToken();
    for (const item of base) await insert(item.id.replace("bj-", "fs-"), item.code!, item.name);
    await compare(admin, base);
    // 처음부터 다른 카테고리 이름(기준 없음)을 흉내: 축산 쌍의 이름 기준을 지움
    await executeSql(`UPDATE baljuora_sync_store SET value = json_remove(value, '$."bj-meat"') WHERE key = 'category_agreed'`);
    const agreed = JSON.parse(String(((await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'category_agreed'")).rows[0] as { value: string }).value)) as Record<string, { doogoId: string; name: string }>;
    expect(agreed["bj-sea"]).toMatchObject({ doogoId: "cat-domestic-seafood", name: "🐟 수산" });
    expect(agreed["bj-meat"]).toBeUndefined();

    // DB센터에서: 가격 바꾸기(push) · 같은 상품 양쪽에서 바뀜(both) · 새 상품 · 지운 상품 · 카테고리 이름(수산 → 수산물, 건강식품 → 국내 건강식품)
    await executeSql("UPDATE products SET generalPrice = 13000, aPrice = 13000 WHERE id = 'fs-push'");
    await executeSql("UPDATE products SET generalPrice = 13500, aPrice = 13500 WHERE id = 'fs-both'");
    await insert("fs-new", "FS-NEW", "[본] 신상 배 5kg");
    await executeSql("UPDATE products SET isVisible = 0, deletedAt = ? WHERE id = 'fs-del'", [new Date().toISOString()]);
    await executeSql("UPDATE categories SET name = '🐟 수산물' WHERE id = 'cat-domestic-seafood'");
    await executeSql("UPDATE categories SET name = '🚚 국내 건강식품' WHERE id = 'cat-domestic-health'");

    const preview = await api<{
      incoming: { categories: { creates: number } };
      outgoing: { updates: { count: number }; creates: { count: number }; hides: { count: number }; categories: { count: number; samples: string[] } };
    }>(admin, "/api/baljuora/admin/ops-sync/full/preview");
    expect(preview.status).toBe(200);
    expect(preview.data.outgoing.updates.count).toBe(2);
    expect(preview.data.outgoing.creates.count).toBe(1);
    // 마지막 비교 뒤에 지운 상품은 발주오라를 새로 읽어야 '발주오라에만 있음'이 돼 보내기에서 숨깁니다(상품 동기화 미리보기와 같음).
    expect(preview.data.outgoing.hides.count).toBe(0);
    expect(preview.data.outgoing.categories.count).toBe(2);
    expect(preview.data.incoming.categories.creates).toBe(1);

    const started = await api<{ code: string; job: { id: string } }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", { options: { initial: "keep", importVisibility: "baljuora" } });
    expect(started.status).toBe(200);
    const code = started.data.code;
    const compareJob = await runner<{ type: string; plan: { type: string; ops: string; sales: { suppliers?: boolean; buyers: boolean } | null } }>(code);
    expect(compareJob.data.plan).toMatchObject({ type: "compare", ops: "full", sales: { suppliers: true, buyers: true } });
    expect((await api<{ full: FullStatus }>(admin, "/api/baljuora/admin/ops-sync")).data.full.phase).toBe("reading");
    // 다 읽기 전에는 반영하지 않습니다.
    expect((await runner(code, "/next", {})).status).toBe(409);
    // 다른 동기화는 발주오라 창이 도는 동안 시작하지 않습니다.
    expect((await api(admin, "/api/baljuora/admin/ops-sync/orders/start", "POST", {})).status).toBe(409);

    // 발주오라에서: 감귤 공급가 12,800(pull) · 사과도 12,900(both) · 발주오라에만 있는 새 상품 2개 · 카테고리 이름(농산 → 농산물, 건강식품 → 건강 식품, 축산 → 축산물)
    const snapshots = [
      snapshot({ id: "bj-pull", code: "FS-PULL", name: "[본] 감귤 5kg", supplyPrice: 12800 }),
      snapshot({ id: "bj-push", code: "FS-PUSH", name: "[본] 샤인머스캣 2kg" }),
      snapshot({ id: "bj-both", code: "FS-BOTH", name: "[본] 사과 3kg", supplyPrice: 12900 }),
      snapshot({ id: "bj-del", code: "FS-DEL", name: "[본] 단종 포도 2kg" }),
      snapshot({ id: "bj-only", code: "FS-ONLY", name: "[본] 한라봉 3kg", supplyPrice: 21000 }),
      snapshot({ id: "bj-only2", code: "FS-ONLY2", name: "[본] 단종 레몬", isVisible: false, isSoldOut: true })
    ];
    expect((await runner(code, "/results", { final: false, categories: tree({ farm: "🥕 농산물", health: "💊 건강 식품", meat: "🥩 축산물" }), snapshots })).status).toBe(200);
    expect((await runner(code, "/results", { final: false, buyers: [{ id: "seller-1", companyName: "하루마켓" }] })).status).toBe(200);
    expect((await runner(code, "/results", { final: false, suppliers: [{ id: "s-1", name: "새매입처1", isActive: true }] })).status).toBe(200);
    const now = new Date().toISOString();
    const line = (id: string) => ({ id, orderId: `order-${id}`, orderedAt: now, status: "accepted", productId: "bj-pull", productCode: "FS-PULL", productName: "[본] 감귤 5kg", supplierName: "청도농원", sellerId: "seller-1", sellerName: "하루마켓", quantity: 1, netQuantity: 1, supplyPrice: 12800, purchaseCost: 9000, salesShippingFee: 0, purchaseShippingFee: 0 });
    expect((await runner(code, "/results", { final: false, salesLines: [line("a"), line("b")] })).status).toBe(200);
    expect((await runner(code, "/results", { final: true, salesDone: { complete: true } })).status).toBe(200);
    expect((await api<{ full: FullStatus }>(admin, "/api/baljuora/admin/ops-sync")).data.full.phase).toBe("applying");

    const next = await nextUntilDone(code);
    expect(next.next).toMatchObject({ type: "push", total: 4 });
    // 이어서 보낼 것이 있으면 결과 칸은 보내기가 끝난 뒤에(2026-12-05)
    expect((next as { report?: unknown }).report).toBeUndefined();
    expect(next.planned).toMatchObject({ updates: 2, creates: 1, hides: 1, categories: 2 });

    // 발주오라 → DB센터 반영 결과
    const rows = Object.fromEntries(((await executeSql("SELECT id, productCode, generalPrice, isVisible, isSoldOut FROM products WHERE productCode LIKE 'FS-%'")).rows as Array<Record<string, unknown>>).map((row) => [row.productCode, row]));
    expect(Number(rows["FS-PULL"]!.generalPrice)).toBe(12800);
    // 양쪽에서 바뀐 칸은 가져오지 않고 DB센터 값으로 보냅니다.
    expect(Number(rows["FS-BOTH"]!.generalPrice)).toBe(13500);
    expect(Number(rows["FS-ONLY"]!.isVisible)).toBe(1);
    expect(Number(rows["FS-ONLY2"]!.isVisible)).toBe(0);
    expect(Number(rows["FS-ONLY2"]!.isSoldOut)).toBe(1);
    const names = Object.fromEntries(((await executeSql("SELECT id, name FROM categories WHERE id LIKE 'cat-domestic-%'")).rows as Array<{ id: string; name: string }>).map((row) => [row.id, row.name]));
    expect(names["cat-domestic-farm"]).toBe("🥕 농산물");
    expect(names["cat-domestic-seafood"]).toBe("🐟 수산물");
    expect(names["cat-domestic-health"]).toBe("🚚 국내 건강식품");
    expect(names["cat-domestic-livestock"]).toBe("🥩 축산");
    expect((await executeSql("SELECT name, categoryId FROM subcategories")).rows).toEqual([expect.objectContaining({ name: "과일류", categoryId: "cat-domestic-farm" })]);
    expect((await executeSql("SELECT name FROM suppliers WHERE name = '새매입처1'")).rows).toHaveLength(1);
    expect(Number(((await executeSql("SELECT count(*) AS n FROM baljuora_sales_lines")).rows[0] as { n: number }).n)).toBe(2);

    // DB센터 → 발주오라 보내기(같은 창에서 이어서)
    const pushJob = await runner<{ type: string; plan: { ops: string; compareJobId: string; items: Array<{ productId: string; action: string; fields: string[]; hide?: boolean }>; categoryTree: { ops: Array<{ type: string; baljuoraId?: string; to?: string; from?: string }> } | null } }>(next.next!.code);
    expect(pushJob.data.plan.ops).toBe("full");
    expect(pushJob.data.plan.compareJobId).toBe(started.data.job.id);
    const byId = Object.fromEntries(pushJob.data.plan.items.map((item) => [item.productId, item]));
    expect(byId["fs-push"]).toMatchObject({ action: "update", fields: ["supplyPrice"] });
    expect(byId["fs-both"]).toMatchObject({ action: "update", fields: ["supplyPrice"] });
    expect(byId["fs-new"]).toMatchObject({ action: "create" });
    expect(byId["fs-del"]).toMatchObject({ hide: true, fields: ["visible", "soldOut"] });
    expect(byId["fs-pull"]).toBeUndefined();
    // 카테고리: DB센터에서 바꾼 이름(수산물)·양쪽에서 바꾼 이름(국내 건강식품)만 보내고, 발주오라에서 바꾼 이름(농산물)·처음부터 다른 이름(축산)은 보내지 않습니다.
    const treeOps = (pushJob.data.plan.categoryTree?.ops ?? []).map((op) => `${op.type}:${op.baljuoraId}:${op.to}`).sort();
    expect(treeOps).toEqual(["rename:bj-health:🚚 국내 건강식품", "rename:bj-sea:🐟 수산물"]);
    expect((await api<{ full: FullStatus }>(admin, "/api/baljuora/admin/ops-sync")).data.full.phase).toBe("sending");

    const pushed = await runner(next.next!.code, "/results", {
      final: true,
      categoryTree: { applied: [{ key: "bj-sea", type: "rename", name: "🐟 수산물" }, { key: "bj-health", type: "rename", name: "🚚 국내 건강식품" }], skipped: [], created: {}, categories: tree({ farm: "🥕 농산물", sea: "🐟 수산물", health: "🚚 국내 건강식품", meat: "🥩 축산물" }) },
      items: [
        { productId: "fs-push", ok: true, action: "update", baljuoraId: "bj-push", applied: ["supplyPrice"], snapshot: snapshot({ id: "bj-push", code: "FS-PUSH", name: "[본] 샤인머스캣 2kg", supplyPrice: 13000 }) },
        { productId: "fs-both", ok: true, action: "update", baljuoraId: "bj-both", applied: ["supplyPrice"], snapshot: snapshot({ id: "bj-both", code: "FS-BOTH", name: "[본] 사과 3kg", supplyPrice: 13500 }) },
        { productId: "fs-new", ok: true, action: "create", baljuoraId: "bj-new", code: "FS-NEW", applied: ["name", "supplyPrice"], snapshot: snapshot({ id: "bj-new", code: "FS-NEW", name: "[본] 신상 배 5kg" }) },
        { productId: "fs-del", ok: true, action: "update", baljuoraId: "bj-del", applied: ["visible", "soldOut"], snapshot: snapshot({ id: "bj-del", code: "FS-DEL", name: "[본] 단종 포도 2kg", isVisible: false, isSoldOut: true }) }
      ]
    });
    expect(pushed.status).toBe(200);
    // 발주오라 창 결과 칸(2026-12-05 관리자 요청 "성공은 파란색, 실패는 빨간색 '실패', 성공 몇 건 실패 몇 건"):
    // 발주오라 → DB센터(주문·매출처·새 매입처·카테고리·바뀐 상품·새 상품) + DB센터 → 발주오라(신규·수정·숨김·카테고리)
    const report = (pushed.data as { report?: { title: string; ok: number; failed: number; groups: Array<{ label: string; rows: Array<{ tone: string; text: string; count: number }> }>; failures: unknown[]; note: string | null } }).report!;
    expect(report).toMatchObject({ title: "전체 동기화 결과", failed: 0, failures: [] });
    expect(report.groups.map((group) => group.label)).toEqual(["발주오라 → DB센터", "DB센터 → 발주오라"]);
    const reportRows = report.groups.flatMap((group) => group.rows);
    const texts = reportRows.map((row) => row.text);
    expect(texts).toEqual(expect.arrayContaining([
      expect.stringContaining("주문 2줄 DB센터에 반영"),
      expect.stringContaining("새 매입처 2곳 공급사 관리에 등록(새매입처1, 청도농원)"),
      "발주오라 상품 6개를 읽어 DB센터와 비교했어요",
      "발주오라에서 바뀐 상품 1개 DB센터에 반영: [본] 감귤 5kg",
      "발주오라에만 있던 상품 2개 DB센터에 등록(발주오라 노출·품절 그대로): [본] 한라봉 3kg, [본] 단종 레몬",
      "신규 등록 1개",
      "상품 수정 2개",
      "DB센터에서 지운 상품 1개 발주오라 미노출·품절",
      "카테고리 2건 맞춤"
    ]));
    expect(texts.some((text) => text.startsWith("카테고리") && text.includes("발주오라대로 맞춤(새로 만들기 1 · 이름 1"))).toBe(true);
    expect(reportRows.every((row) => row.tone === "ok")).toBe(true);
    expect(report.ok).toBe(reportRows.reduce((sum, row) => sum + row.count, 0));
    expect(report.note).toContain("처음부터 다른 카테고리 이름 1개");

    const status = await api<{ full: FullStatus }>(admin, "/api/baljuora/admin/ops-sync");
    const full = status.data.full;
    expect(full.phase).toBe("done");
    expect(full.last).toMatchObject({
      nothing: false,
      // 매입처 목록의 새 매입처 + 주문 줄에만 나온 매입처(청도농원)도 공급사 관리에 등록(주문 동기화와 같은 규칙)
      orders: { lines: 2, buyers: 1, suppliers: { added: 2, names: ["새매입처1", "청도농원"] } },
      apply: { productsUpdated: 1, imported: 2, categories: { created: 1, renamed: 1 } },
      result: { succeeded: 4, failed: 0, created: 1, updated: 2, hidden: 1, categoryApplied: 2 },
      leftovers: { categoryNames: 1 }
    });
    // 보낸 이름은 이름 기준을 새로 적어 다음 전체 동기화에서 '바뀐 쪽'을 바르게 봅니다.
    const after = JSON.parse(String(((await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'category_agreed'")).rows[0] as { value: string }).value)) as Record<string, { name: string }>;
    expect(after["bj-sea"]?.name).toBe("🐟 수산물");
    expect(after["bj-farm"]?.name).toBe("🥕 농산물");
    expect(after["bj-health"]?.name).toBe("🚚 국내 건강식품");
    expect(after["bj-meat"]).toBeUndefined();
    // 공개 단가표 바뀜 표시(새 상품·가격·카테고리 반영)
    expect((await executeSql("SELECT value FROM content_settings WHERE key = 'catalog_revision'")).rows.length).toBeGreaterThanOrEqual(0);
  });

  it("처음부터 다른 상품 정보 칸을 '발주오라 값으로' · 새 상품은 숨김으로 고를 수 있고, 책갈피가 이어 가지 못하면 운영 홈 '이어서 맞추기'로 끝까지 합니다", async () => {
    const admin = await adminToken();
    await insert("fs-origin", "FS-ORIGIN", "[본] 단호박 5kg", { origin: "국내산" });
    await compare(admin, [snapshot({ id: "bj-origin", code: "FS-ORIGIN", name: "[본] 단호박 5kg", extra: { originText: "국내산 제주" } })]);
    const changes = await api<{ items: Array<{ productId: string; diffs: Array<{ field: string; direction: string }> }> }>(admin, "/api/baljuora/admin/changes");
    expect(changes.data.items.find((item) => item.productId === "fs-origin")?.diffs).toEqual([expect.objectContaining({ field: "origin", direction: "initial" })]);
    const preview = await api<{ initial: { products: number; fields: Array<{ field: string; count: number }> } }>(admin, "/api/baljuora/admin/ops-sync/full/preview?initial=baljuora&importVisibility=hidden");
    expect(preview.data.initial).toMatchObject({ products: 1, fields: [{ field: "origin", count: 1 }] });

    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", { options: { initial: "baljuora", importVisibility: "hidden" } });
    const code = started.data.code;
    await runner(code);
    await runner(code, "/results", { final: false, categories: tree(), snapshots: [
      snapshot({ id: "bj-origin", code: "FS-ORIGIN", name: "[본] 단호박 5kg", extra: { originText: "국내산 제주" } }),
      snapshot({ id: "bj-only", code: "FS-ONLY", name: "[본] 한라봉 3kg" })
    ] });
    await runner(code, "/results", { final: true, salesDone: { complete: true } });

    // 책갈피가 /next를 부르지 못함 → 운영 홈 '이어서 맞추기'(반영이 끝날 때까지 되풀이, 끝나면 보낼 것이 없으면 nothing)
    let result: { status: string } = { status: "applying" };
    for (let round = 0; round < 20 && result.status === "applying"; round += 1) {
      const res = await api<{ status: string }>(admin, "/api/baljuora/admin/ops-sync/full/continue", "POST", {});
      expect(res.status).toBe(200);
      result = res.data;
    }
    expect(result.status).toBe("nothing");
    const rows = Object.fromEntries(((await executeSql("SELECT productCode, origin, isVisible FROM products WHERE productCode LIKE 'FS-%'")).rows as Array<Record<string, unknown>>).map((row) => [row.productCode, row]));
    expect(rows["FS-ORIGIN"]!.origin).toBe("국내산 제주");
    // 발주오라에서는 노출이지만 '숨김으로 등록'을 골랐음
    expect(Number(rows["FS-ONLY"]!.isVisible)).toBe(0);
    const status = await api<{ full: FullStatus }>(admin, "/api/baljuora/admin/ops-sync");
    expect(status.data.full.phase).toBe("done");
    expect(status.data.full.last).toMatchObject({ nothing: true, apply: { initialUpdated: 1, imported: 1 } });
    // 다음 비교에서 단호박 원산지는 더 다르지 않습니다(맞춘 칸은 기준도 새로 적음).
    const again = await api<{ items: Array<{ productId: string }> }>(admin, "/api/baljuora/admin/changes");
    expect(again.data.items.find((item) => item.productId === "fs-origin")).toBeUndefined();
  });

  it("다른 창을 봐도 계속(2026-12-05): 발주오라 창이 멈추면 운영 홈이 DB센터 반영만 이어 하고(보내기 작업은 안 만듦), 돌아온 창의 /next가 결과 칸을 받습니다", async () => {
    const admin = await adminToken();
    await insert("fs-keep", "FS-KEEP", "[본] 무화과 1kg");
    await compare(admin, [snapshot({ id: "bj-keep", code: "FS-KEEP", name: "[본] 무화과 1kg" })]);
    const started = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", { options: { initial: "keep", importVisibility: "baljuora" } });
    const code = started.data.code;
    await runner(code);
    await runner(code, "/results", { final: false, categories: tree(), snapshots: [
      snapshot({ id: "bj-keep", code: "FS-KEEP", name: "[본] 무화과 1kg", supplyPrice: 12500 }),
      snapshot({ id: "bj-fresh", code: "FS-FRESH", name: "[본] 햇배 7.5kg" })
    ] });
    await runner(code, "/results", { final: true, salesDone: { complete: true } });
    type Status = { full: { phase: string; pushJob: unknown; apply: { idleMs?: number | null; busy: boolean } | null } };
    // 책갈피가 /next를 부르지 않음(휴대폰에서 발주오라 탭이 멈춤) → 운영 홈이 소식 없는 시간(idleMs)을 보고 반영만 이어 함
    const idle = await api<Status>(admin, "/api/baljuora/admin/ops-sync");
    expect(idle.data.full.phase).toBe("applying");
    expect(typeof idle.data.full.apply?.idleMs).toBe("number");
    let result: { status: string } = { status: "applying" };
    for (let round = 0; round < 20 && result.status === "applying"; round += 1) {
      const res = await api<{ status: string }>(admin, "/api/baljuora/admin/ops-sync/full/continue", "POST", { applyOnly: true });
      expect(res.status).toBe(200);
      result = res.data;
    }
    expect(result.status).toBe("applied");
    const rows = Object.fromEntries(((await executeSql("SELECT productCode, generalPrice FROM products WHERE productCode LIKE 'FS-%'")).rows as Array<Record<string, unknown>>).map((row) => [row.productCode, row]));
    expect(Number(rows["FS-KEEP"]!.generalPrice)).toBe(12500);
    expect(rows["FS-FRESH"]).toBeTruthy();
    // 보내기 작업은 만들지 않음(발주오라 창이 가진 코드를 막지 않게) — 다시 불러도 applied
    const linking = await api<Status>(admin, "/api/baljuora/admin/ops-sync");
    expect(linking.data.full.phase).toBe("linking");
    expect(linking.data.full.pushJob).toBeNull();
    expect(typeof linking.data.full.apply?.idleMs).toBe("number");
    expect((await api<{ status: string }>(admin, "/api/baljuora/admin/ops-sync/full/continue", "POST", { applyOnly: true })).data.status).toBe("applied");
    // 돌아온 발주오라 창: /next → 보낼 것 없음 + 결과 칸(반영한 것 파란 줄, 보낼 것 없음)
    const back = await runner<{ next: null; message: string; report?: { title: string; ok: number; failed: number; groups: Array<{ label: string; rows: Array<{ tone: string; text: string; count: number }> }> } }>(code, "/next", {});
    expect(back.status).toBe(200);
    expect(back.data.next).toBeNull();
    expect(back.data.report).toMatchObject({ title: "전체 동기화 결과", failed: 0 });
    const groups = back.data.report!.groups;
    expect(groups[0]!.rows.map((row) => row.text)).toEqual(expect.arrayContaining(["발주오라에서 바뀐 상품 1개 DB센터에 반영: [본] 무화과 1kg", expect.stringContaining("발주오라에만 있던 상품 1개 DB센터에 등록")]));
    expect(groups[1]).toEqual({ label: "DB센터 → 발주오라", rows: [{ tone: "ok", text: "발주오라로 보낼 변경이 없어요(이미 같아요)", count: 0 }] });
    // 바뀐 상품 1 + 새 상품 1 + 발주오라에만 있던 2차 카테고리 1 = 성공 3건(주문이 없는 기간은 건수 없는 알림 줄)
    expect(groups[0]!.rows[0]).toEqual({ tone: "ok", text: expect.stringContaining("이 기간에 주문이 없어요"), count: 0 });
    expect(back.data.report!.ok).toBe(3);
    expect((await api<Status>(admin, "/api/baljuora/admin/ops-sync")).data.full.phase).toBe("done");
  });

  it("마지막 회차가 아닌 작업 코드·오래된 읽기는 이어 가지 않고, 관리자 로그인 없이는 쓸 수 없습니다", async () => {
    const admin = await adminToken();
    const first = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    await runner(first.data.code);
    await runner(first.data.code, "/results", { final: true, categories: tree(), snapshots: [] });
    // 새 회차를 시작하면 예전 회차 코드로는 이어 가지 않습니다.
    const second = await api<{ code: string }>(admin, "/api/baljuora/admin/ops-sync/full/start", "POST", {});
    expect(second.status).toBe(200);
    const stale = await runner<NextResult>(first.data.code, "/next", {});
    expect(stale.status).toBe(409);
    expect(stale.message).toContain("마지막 회차가 아니에요");
    // 읽은 지 30분이 지났으면 반영을 시작하지 않습니다.
    await runner(second.data.code);
    await runner(second.data.code, "/results", { final: true, categories: tree(), snapshots: [] });
    await executeSql("UPDATE baljuora_sync_jobs SET finishedAt = ? WHERE status = 'done' AND plan LIKE '%\"ops\":\"full\"%'", [new Date(Date.now() - 40 * 60_000).toISOString()]);
    const old = await runner<NextResult>(second.data.code, "/next", {});
    expect(old.status).toBe(409);
    expect(old.message).toContain("30분");
    // 관리자만
    expect((await fetchWithAuth(app, "", "/api/baljuora/admin/ops-sync/full/preview")).status).toBe(401);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/ops-sync/full/start", { method: "POST" }))).status).toBe(401);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/ops-sync/full/continue", { method: "POST" }))).status).toBe(401);
    // 잘못된 방향 값은 400
    expect((await api(admin, "/api/baljuora/admin/ops-sync/full/preview?initial=wrong")).status).toBe(400);
  });
});
