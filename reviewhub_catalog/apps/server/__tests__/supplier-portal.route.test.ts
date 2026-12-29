// 공급사 센터(2026-11-20): 마스터가 만든 공급사 계정으로 로그인 → 자기 상품만 보기 → 변경·신규 등록 요청 →
// 마스터 승인/반려 → 판매·정산 계산. 관리자 API 인증은 그대로(공급사 계정은 관리자 API를 못 씀).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, nextMonthKey, seoulDateKey, weekStartOf } from "@repo/shared/supplier-portal";

// 상품 저장·승인은 기존 저장 함수(db.transaction)를 그대로 씁니다. :memory: DB는 트랜잭션이 새 연결을 열면
// 내용이 사라지므로, 이 파일만 임시 파일 DB를 씁니다(운영 원격 DB에서는 트랜잭션이 정상 동작).
process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "supplier-portal-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const CATEGORY = "cat-domestic-farm";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM supplier_requests");
  await executeSql("DELETE FROM supplier_sales");
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM supplier_settlements");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'supplier_bank_accounts') OR key LIKE 'supplier_paid:%' OR key LIKE 'supplier_goods_invoice:%'");
  await executeSql("DELETE FROM supplier_accounts");
  await executeSql("DELETE FROM price_histories WHERE productId IN ('p-a1', 'p-a2', 'p-b1')");
  await executeSql("DELETE FROM product_options WHERE productId IN ('p-a1', 'p-a2', 'p-b1')");
  await executeSql("DELETE FROM catalog_activity_logs WHERE productId IN ('p-a1', 'p-a2', 'p-b1')");
  await executeSql("DELETE FROM products WHERE id IN ('p-a1', 'p-a2', 'p-b1') OR supplierName IN ('봄날농원(테스트)', '이웃농장(테스트)', '봄날농원 리뉴얼', '가을농장(테스트)')");
  await executeSql("DELETE FROM suppliers WHERE id IN ('sup-a', 'sup-b', 'sup-c')");
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-a', '봄날농원(테스트)', 1), ('sup-b', '이웃농장(테스트)', 1)");
  const insert = "INSERT INTO products (id, productCode, name, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'domestic', ?, 1, 0, 1, ?)";
  await executeSql(insert, ["p-a1", "TST-A1", "봄날 사과 5kg", "봄날농원(테스트)", 20000, 24000, 26000, 39000, "fixed", CATEGORY, 1]);
  await executeSql(insert, ["p-a2", "TST-A2", "봄날 배 7.5kg", "봄날농원(테스트)", 30000, 35000, 38000, null, "autonomous", CATEGORY, 2]);
  await executeSql(insert, ["p-b1", "TST-B1", "이웃 감귤 3kg", "이웃농장(테스트)", 9000, 11000, 12000, null, "autonomous", CATEGORY, 3]);
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
}

async function createAccount(admin: string, supplierId = "sup-a", username = "sup", password = "sup") {
  const res = await fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${supplierId}/account`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password })
  });
  return res;
}

async function signIn(username: string, password: string) {
  const res = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ username, password })
  }));
  return { res, token: res.headers.get("set-auth-token") };
}

async function supplierToken(admin: string) {
  expect((await createAccount(admin)).status).toBe(201);
  const { token } = await signIn("sup", "sup");
  expect(token).toBeTruthy();
  return token!;
}

async function postJson(token: string, path: string, body: unknown) {
  return fetchWithAuth(app, token, path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("공급사 계정", () => {
  it("마스터가 sup / sup 계정을 만들면 그 아이디로 로그인해 공급사 정보를 봅니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const me = await fetchWithAuth(app, token, "/api/supplier/me");
    expect(me.status).toBe(200);
    const body = await json<{ supplier: { name: string }; account: { username: string; commissionRate: number; settlementCycle: string } }>(me);
    expect(body.data.supplier.name).toBe("봄날농원(테스트)");
    expect(body.data.account).toMatchObject({ username: "sup", commissionRate: 10, settlementCycle: "monthly" });
    // 대문자로 쳐도 같은 아이디로 로그인됩니다.
    expect((await signIn("SUP", "sup")).token).toBeTruthy();
    // 같은 아이디는 다시 못 만듭니다.
    expect((await createAccount(admin, "sup-b", "sup", "abcd")).status).toBe(409);
  });

  it("로그인 없으면 401, 공급사 계정이 아니면 403, 공급사 계정은 관리자 API를 못 씁니다", async () => {
    expect((await app.fetch(new Request("http://localhost/api/supplier/me"))).status).toBe(401);
    const someone = await signUpAndGetToken(app);
    expect((await fetchWithAuth(app, someone.token, "/api/supplier/me")).status).toBe(403);
    const admin = await adminToken();
    const token = await supplierToken(admin);
    expect((await fetchWithAuth(app, token, "/api/catalog/admin/products")).status).toBe(403);
    expect((await fetchWithAuth(app, token, "/api/catalog/admin/supplier-requests")).status).toBe(403);
  });

  it("계정을 멈추면 바로 로그아웃되고, 비밀번호를 바꾸면 예전 로그인이 끊깁니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const put = (body: unknown) => fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-a/account", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await put({ password: "newpass99" })).status).toBe(200);
    expect((await fetchWithAuth(app, token, "/api/supplier/me")).status).toBe(401);
    expect((await signIn("sup", "sup")).token).toBeFalsy();
    const fresh = (await signIn("sup", "newpass99")).token!;
    expect((await fetchWithAuth(app, fresh, "/api/supplier/me")).status).toBe(200);
    expect((await put({ isActive: false })).status).toBe(200);
    const again = (await signIn("sup", "newpass99")).token!;
    const blocked = await fetchWithAuth(app, again, "/api/supplier/me");
    expect(blocked.status).toBe(403);
    // 계정 삭제
    expect((await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-a/account", { method: "DELETE" })).status).toBe(200);
    expect((await signIn("sup", "newpass99")).token).toBeFalsy();
  });

  it("관리자 공급사 목록에 계정과 연결된 상품 수가 함께 옵니다", async () => {
    const admin = await adminToken();
    await createAccount(admin);
    const res = await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers");
    const body = await json<{ accounts: Array<{ supplierId: string; username: string }>; productCounts: Record<string, number>; portalReady: boolean }>(res);
    expect(body.data.portalReady).toBe(true);
    expect(body.data.accounts).toEqual([expect.objectContaining({ supplierId: "sup-a", username: "sup" })]);
    expect(body.data.productCounts["봄날농원(테스트)"]).toBe(2);
  });
});

describe("공급사 상품과 변경 요청", () => {
  it("자기 상품만 보이고, 두고푸드 판매가(수강생 단가·일반공급가)는 보내지 않습니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const res = await fetchWithAuth(app, token, "/api/supplier/products");
    const body = await json<{ products: Array<Record<string, unknown>> }>(res);
    expect(body.data.products.map((item) => item.id)).toEqual(["p-a1", "p-a2"]);
    expect(body.data.products[0]).toMatchObject({ costPrice: 20000, salePrice: 39000, salePriceMode: "fixed" });
    expect(body.data.products[0]).not.toHaveProperty("aPrice");
    expect(body.data.products[0]).not.toHaveProperty("generalPrice");
  });

  it("수정 요청은 승인 전까지 상품을 바꾸지 않고, 승인하면 반영(가격 이력 기록)됩니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const first = await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a1", changes: { costPrice: 21000, isSoldOut: false, name: "봄날 사과 5kg" } });
    expect(first.status).toBe(201);
    const created = await json<{ request: { id: string; changes: Record<string, unknown> } }>(first);
    // 그대로인 값(상품명·판매 상태)은 요청에 넣지 않습니다.
    expect(created.data.request.changes).toEqual({ costPrice: 21000 });
    // 같은 상품에 다시 보내면 대기 중인 요청을 새 내용으로 바꿉니다.
    const second = await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a1", changes: { costPrice: 22000, isSoldOut: true }, note: "원물 시세 상승" });
    expect(second.status).toBe(200);
    const product = await executeSql("SELECT costPrice, isSoldOut, aPrice FROM products WHERE id = 'p-a1'");
    expect(product.rows[0]).toMatchObject({ costPrice: 20000, isSoldOut: 0 });

    const list = await json<{ requests: Array<{ id: string; status: string; changes: Record<string, unknown>; current: { aPrice: number } }>; counts: Record<string, number> }>(
      await fetchWithAuth(app, admin, "/api/catalog/admin/supplier-requests?status=pending")
    );
    expect(list.data.counts.pending).toBe(1);
    expect(list.data.requests[0].changes).toEqual({ costPrice: 22000, isSoldOut: true });
    expect(list.data.requests[0].current.aPrice).toBe(24000);
    const summary = await json<{ pending: number }>(await fetchWithAuth(app, admin, "/api/catalog/admin/supplier-requests/summary"));
    expect(summary.data.pending).toBe(1);

    const approve = await postJson(admin, `/api/catalog/admin/supplier-requests/${list.data.requests[0].id}/approve`, { aPrice: 26500 });
    expect(approve.status).toBe(200);
    const after = await executeSql("SELECT costPrice, isSoldOut, aPrice, generalPrice, isVisible FROM products WHERE id = 'p-a1'");
    expect(after.rows[0]).toMatchObject({ costPrice: 22000, isSoldOut: 1, aPrice: 26500, generalPrice: 26000, isVisible: 1 });
    const history = await executeSql("SELECT field, changedBy FROM price_histories WHERE productId = 'p-a1' ORDER BY field");
    expect(history.rows.map((row) => row.field)).toEqual(expect.arrayContaining(["aPrice", "costPrice"]));
    expect(String(history.rows[0].changedBy)).toContain("공급사 요청(봄날농원(테스트))");
    // 이미 처리한 요청은 다시 승인할 수 없습니다.
    expect((await postJson(admin, `/api/catalog/admin/supplier-requests/${list.data.requests[0].id}/approve`, {})).status).toBe(409);
    const mine = await json<{ requests: Array<{ status: string }> }>(await fetchWithAuth(app, token, "/api/supplier/requests"));
    expect(mine.data.requests[0].status).toBe("approved");
  });

  it("다른 공급사 상품은 요청할 수 없고, 바뀐 값이 없으면 보내지 않습니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    expect((await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-b1", changes: { costPrice: 1 } })).status).toBe(404);
    expect((await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a2", changes: { costPrice: 30000 } })).status).toBe(400);
    // 권장 판매가를 지정으로 바꾸면 금액이 꼭 있어야 합니다.
    expect((await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a2", changes: { salePriceMode: "fixed" } })).status).toBe(400);
  });

  it("품절 요청은 관리자 요약에 따로 세고(재입고·깨진 요청은 빼고) 최근 요청을 보여 주며, 승인하면 바로 품절이 되고 숫자가 줄어요(2026-12-29)", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    type Summary = { pending: number; soldOut: number; soldOutLatest: Array<{ id: string; supplierName: string; productName: string; requestedAt: string; withOtherChanges: boolean }> };
    const summary = async () => (await json<Summary>(await fetchWithAuth(app, admin, "/api/catalog/admin/supplier-requests/summary"))).data;
    expect(await summary()).toMatchObject({ pending: 0, soldOut: 0, soldOutLatest: [] });

    // 내 상품 '품절 요청' 버튼과 같은 요청
    expect((await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a1", changes: { isSoldOut: true }, note: "품절 요청(내 상품 버튼)" })).status).toBe(201);
    // 이미 품절인 상품의 재입고 요청은 세지 않음
    await executeSql("UPDATE products SET isSoldOut = 1 WHERE id = 'p-a2'");
    expect((await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a2", changes: { isSoldOut: false } })).status).toBe(201);
    // 저장된 내용이 깨진 요청이 있어도 요약은 그대로
    await executeSql("INSERT INTO supplier_requests (id, supplierId, supplierName, productId, productName, kind, status, changes) VALUES ('req-broken', 'sup-a', '봄날농원(테스트)', 'p-a1', '깨진 요청', 'update', 'pending', '{not json')");
    const first = await summary();
    expect(first.pending).toBe(3);
    expect(first.soldOut).toBe(1);
    expect(first.soldOutLatest).toEqual([expect.objectContaining({ supplierName: "봄날농원(테스트)", productName: "봄날 사과 5kg", withOtherChanges: false })]);
    expect(Number.isNaN(Date.parse(first.soldOutLatest[0].requestedAt))).toBe(false);

    // 같은 상품에 다른 변경을 함께 보내면 한 요청으로 바뀌고 '다른 변경도 함께'
    expect((await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a1", changes: { isSoldOut: true, costPrice: 21000 } })).status).toBe(200);
    const second = await summary();
    expect(second.soldOut).toBe(1);
    expect(second.soldOutLatest[0]).toMatchObject({ id: first.soldOutLatest[0].id, withOtherChanges: true });

    // 승인하면 상품이 품절로 바뀌고 품절 요청 숫자가 0
    expect((await postJson(admin, `/api/catalog/admin/supplier-requests/${first.soldOutLatest[0].id}/approve`, {})).status).toBe(200);
    expect((await executeSql("SELECT isSoldOut FROM products WHERE id = 'p-a1'")).rows[0]).toMatchObject({ isSoldOut: 1 });
    expect(await summary()).toMatchObject({ pending: 2, soldOut: 0, soldOutLatest: [] });

    // 관리자 로그인 없이는 못 봄 · 공급사 계정도 못 봄
    expect((await app.fetch(new Request("http://localhost/api/catalog/admin/supplier-requests/summary"))).status).toBe(401);
    expect((await fetchWithAuth(app, token, "/api/catalog/admin/supplier-requests/summary")).status).toBe(403);
  });

  it("신규 등록 요청은 상품코드·카테고리를 넣고 승인하면 상품이 생기고, 반려하면 사유가 공급사에게 보입니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const res = await postJson(token, "/api/supplier/requests", {
      kind: "create",
      changes: { name: "봄날 샤인머스캣 2kg", costPrice: 25000, salePriceMode: "fixed", salePrice: 45000, isAlwaysOnSale: false, saleStartMonth: 8, saleEndMonth: 11, categoryId: CATEGORY, description: "당도 18브릭스 이상" }
    });
    expect(res.status).toBe(201);
    const id = (await json<{ request: { id: string } }>(res)).data.request.id;
    expect((await postJson(admin, `/api/catalog/admin/supplier-requests/${id}/approve`, {})).status).toBe(400);
    const approve = await postJson(admin, `/api/catalog/admin/supplier-requests/${id}/approve`, { productCode: "TST-NEW1", aPrice: 29000, generalPrice: 31000 });
    expect(approve.status).toBe(200);
    const created = await executeSql("SELECT name, supplierName, costPrice, aPrice, salePrice, salePriceMode, saleStartMonth, notes, isVisible FROM products WHERE productCode = 'TST-NEW1'");
    expect(created.rows[0]).toMatchObject({ name: "봄날 샤인머스캣 2kg", supplierName: "봄날농원(테스트)", costPrice: 25000, aPrice: 29000, salePrice: 45000, salePriceMode: "fixed", saleStartMonth: 8, isVisible: 1 });
    expect(String(created.rows[0].notes)).toContain("당도 18브릭스");
    // 승인된 신규 상품은 공급사 상품 목록에도 보입니다.
    const products = await json<{ products: Array<{ productCode: string }> }>(await fetchWithAuth(app, token, "/api/supplier/products"));
    expect(products.data.products.map((item) => item.productCode)).toContain("TST-NEW1");
    await executeSql("DELETE FROM products WHERE productCode = 'TST-NEW1'");

    const second = await json<{ request: { id: string } }>(await postJson(token, "/api/supplier/requests", { kind: "create", changes: { name: "봄날 홍시", costPrice: 15000 } }));
    expect((await postJson(admin, `/api/catalog/admin/supplier-requests/${second.data.request.id}/reject`, { reason: "상세 이미지가 필요해요" })).status).toBe(200);
    const mine = await json<{ requests: Array<{ id: string; status: string; reviewNote: string | null }> }>(await fetchWithAuth(app, token, "/api/supplier/requests"));
    expect(mine.data.requests.find((item) => item.id === second.data.request.id)).toMatchObject({ status: "rejected", reviewNote: "상세 이미지가 필요해요" });
  });

  // 2026-12-24 관리자 요청: 상품코드는 임시로 만들어 승인 → DB센터 마스터 상품 → 상품 동기화로 발주오라 신규 상품
  it("신규 등록 요청은 상품코드를 비워 두고 승인해도 PD 코드를 만들어 마스터 상품으로 등록하고, 발주오라 준비 상태를 알려 줍니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const create = (name: string) => postJson(token, "/api/supplier/requests", { kind: "create", changes: { name, costPrice: 39000, salePriceMode: "fixed", salePrice: 60000, categoryId: CATEGORY } });
    const first = (await json<{ request: { id: string } }>(await create("봄날 PDRN 스킨"))).data.request.id;
    const second = (await json<{ request: { id: string } }>(await create("봄날 PDRN 크림"))).data.request.id;

    // 이 공급사 상품이 아직 발주오라와 연결되지 않았으면 목록이 0개로 알려 줍니다(상품 동기화에서 '새 매입처 상품'으로 빠짐)
    type ListView = { requests: Array<{ id: string; baljuora: { supplierName: string; linked: number } | null }> };
    const before = await json<ListView>(await fetchWithAuth(app, admin, "/api/catalog/admin/supplier-requests"));
    expect(before.data.requests.find((item) => item.id === first)?.baljuora).toEqual({ supplierName: "봄날농원(테스트)", linked: 0 });

    // 수강생 단가·일반공급가가 없으면 승인하지 않습니다(상품코드는 없어도 됨)
    const noPrice = await postJson(admin, `/api/catalog/admin/supplier-requests/${first}/approve`, { productCode: "" });
    expect(noPrice.status).toBe(400);
    expect((await json(noPrice)).error?.message).toContain("수강생 단가");

    type Approved = { request: { status: string; productId: string }; product: { productCode: string; supplierName: string; isVisible: boolean; baljuoraLinked: number } };
    const approve = await postJson(admin, `/api/catalog/admin/supplier-requests/${first}/approve`, { productCode: "", aPrice: 43400, generalPrice: 48800 });
    expect(approve.status).toBe(200);
    const result = await json<Approved>(approve);
    expect(result.data.request.status).toBe("approved");
    expect(result.data.product).toMatchObject({ supplierName: "봄날농원(테스트)", isVisible: true, baljuoraLinked: 0 });
    expect(result.data.product.productCode).toMatch(/^PD\d{13}$/);
    const row = await executeSql("SELECT productCode, name, supplierName, costPrice, aPrice, generalPrice, isVisible FROM products WHERE id = ?", [result.data.request.productId]);
    expect(row.rows[0]).toMatchObject({ productCode: result.data.product.productCode, name: "봄날 PDRN 스킨", supplierName: "봄날농원(테스트)", costPrice: 39000, aPrice: 43400, generalPrice: 48800, isVisible: 1 });

    // 같은 공급사 상품이 발주오라와 연결돼 있으면(비교로 이어진 연결) 그 수를 알려 주고, 두 번째 승인 코드는 첫 번째와 겹치지 않습니다
    await executeSql("DELETE FROM external_product_links WHERE productId IN ('p-a1', 'p-a2', 'p-b1')");
    await executeSql(
      "INSERT INTO external_product_links (id, provider, externalProductId, externalProductCode, productId, syncStatus, rawSnapshot, lastPulledAt) VALUES ('sup-link-a1', 'baljuora', 'bj-a1', 'TST-A1', 'p-a1', 'imported', ?, '2026-12-01T00:00:00Z'), ('sup-link-b1', 'baljuora', 'bj-b1', 'TST-B1', 'p-b1', 'imported', ?, '2026-12-01T00:00:00Z')",
      [JSON.stringify({ snapshot: { id: "bj-a1", code: "TST-A1", name: "봄날 사과 5kg" }, baseline: null }), JSON.stringify({ snapshot: { id: "bj-b1", code: "TST-B1", name: "이웃 감귤 3kg" }, baseline: null })]
    );
    const after = await json<ListView>(await fetchWithAuth(app, admin, "/api/catalog/admin/supplier-requests"));
    expect(after.data.requests.find((item) => item.id === second)?.baljuora).toEqual({ supplierName: "봄날농원(테스트)", linked: 1 });
    // 같은 시각의 코드가 이미 있으면(지운 상품 포함 · 대소문자 무시) 1ms씩 옮겨 새 코드를 만듭니다
    const { newSupplierProductCode } = await import("../services/supplier-portal");
    await executeSql("UPDATE products SET productCode = ? WHERE id = ?", ["pd1790000000000", result.data.request.productId]);
    expect(await newSupplierProductCode(1790000000000)).toBe("PD1790000000001");
    const secondApprove = await json<Approved>(await postJson(admin, `/api/catalog/admin/supplier-requests/${second}/approve`, { aPrice: 43400, generalPrice: 48800, isVisible: false }));
    expect(secondApprove.data.product).toMatchObject({ isVisible: false, baljuoraLinked: 1 });
    expect(secondApprove.data.product.productCode).toMatch(/^PD\d{13}$/);
    const codes = await executeSql("SELECT productCode FROM products WHERE supplierName = '봄날농원(테스트)' AND name LIKE '봄날 PDRN%'");
    expect(new Set(codes.rows.map((item) => item.productCode)).size).toBe(2);
    await executeSql("DELETE FROM external_product_links WHERE id IN ('sup-link-a1', 'sup-link-b1')");
  });

  it("공급사가 대기 중인 요청을 취소할 수 있습니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const id = (await json<{ request: { id: string } }>(await postJson(token, "/api/supplier/requests", { kind: "update", productId: "p-a2", changes: { isSoldOut: true } }))).data.request.id;
    expect((await postJson(token, `/api/supplier/requests/${id}/cancel`, {})).status).toBe(200);
    expect((await postJson(token, `/api/supplier/requests/${id}/cancel`, {})).status).toBe(409);
  });

  it("공급사 이름을 바꿔도 상품 연결이 유지됩니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const res = await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-a", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "봄날농원 리뉴얼", isActive: true }) });
    expect(res.status).toBe(200);
    const products = await json<{ products: Array<{ id: string }> }>(await fetchWithAuth(app, token, "/api/supplier/products"));
    expect(products.data.products.map((item) => item.id)).toEqual(["p-a1", "p-a2"]);
  });
});

// 판매·정산은 발주오라 판매 줄(baljuora_sales_lines, 정산 장부)로 계산합니다(2026-11-25).
async function saleLine(id: string, values: { saleDate: string; supplierName?: string; productId?: string | null; productName: string; quantity: number; netQuantity?: number; unitPrice: number; unitCost?: number | null; purchaseShippingFee?: number; salesShippingFee?: number; status?: string }) {
  const net = values.netQuantity ?? values.quantity;
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, supplierName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, `o-${id}`, values.saleDate, values.status ?? "delivered", values.productId ?? null, values.productName, values.supplierName ?? "봄날농원(테스트)", values.quantity, net, values.unitPrice, values.unitCost ?? null, values.unitPrice * net, values.salesShippingFee ?? 0, values.purchaseShippingFee ?? 0]
  );
}

async function putSettlement(admin: string, supplierId: string, body: unknown) {
  return fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${supplierId}/settlement`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("공급사 판매·정산", () => {
  it("판매수수료 방식: 이번 달 판매·반품·순위·수수료·배송비와 다음 달 1~3일 입금일·수수료 청구를 계산합니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    await saleLine("s1", { saleDate: "2026-10-31", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 10, unitPrice: 20000 });
    await saleLine("s2", { saleDate: "2026-11-02", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 5, netQuantity: 4, unitPrice: 20000 });
    await saleLine("s3", { saleDate: "2026-11-02", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 6, unitPrice: 30000, purchaseShippingFee: 3000 });
    await saleLine("s4", { saleDate: "2026-11-03", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 2, unitPrice: 30000, status: "pending" });
    await saleLine("s5", { saleDate: "2026-11-02", supplierName: "이웃농장(테스트)", productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 99, unitPrice: 10000 });
    const res = await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11");
    const body = await json<{
      type: string;
      totals: { saleAmount: number; returnAmount: number; netAmount: number; goodsAmount: number; shippingFee: number; payoutAmount: number; commission: number; netIncome: number };
      ranking: Array<{ productName: string; netAmount: number; returnQuantity: number; imageUrl: string | null }>;
      settlements: Array<{ payoutStart: string; payoutEnd: string; netAmount: number; payoutAmount: number }>;
      payoutDays: Array<{ date: string; amount: number }>;
      days: Array<{ date: string }>;
      fees: Array<{ month: string; commission: number; payoutStart: string; payoutEnd: string }>;
    }>(res);
    expect(body.data.type).toBe("commission");
    // 주문대기(s4)·다른 공급사(s5)는 빼고, 배송비는 100% 입금에 더함
    expect(body.data.totals).toMatchObject({ saleAmount: 280000, returnAmount: 20000, netAmount: 260000, goodsAmount: 260000, shippingFee: 3000, payoutAmount: 263000, commission: 26000, netIncome: 237000 });
    expect(body.data.ranking.map((item) => item.productName)).toEqual(["봄날 배 7.5kg", "봄날 사과 5kg"]);
    expect(body.data.ranking[1]).toMatchObject({ netAmount: 80000, returnQuantity: 1 });
    expect(body.data.settlements).toEqual([expect.objectContaining({ payoutStart: "2026-12-01", payoutEnd: "2026-12-03", netAmount: 260000, payoutAmount: 263000 })]);
    // 정산은 2026년 11월 1일 판매분부터(2026-12-01 관리자 요청) — 10월 판매분(s1)의 입금일(11/1~3)·10월 판매 수수료는 보이지 않음
    expect(body.data.payoutDays).toEqual([]);
    expect(body.data.days.map((day) => day.date)).toEqual(["2026-11-02"]);
    // 판매 수수료: 이번 달 판매분 → 다음 달 1~3일 두고푸드로
    expect(body.data.fees).toEqual([
      expect.objectContaining({ month: "2026-11", commission: 26000, payoutStart: "2026-12-01", payoutEnd: "2026-12-03" })
    ]);
    // 12월 달력에는 11월 판매분 입금일(12/1~3)이 찍히고, 수수료는 지난달(11월)·이번 달(12월) 판매분
    const december = await json<{ payoutDays: Array<{ date: string; amount: number }>; fees: Array<{ month: string; commission: number }> }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-12"));
    expect(december.data.payoutDays).toEqual([expect.objectContaining({ date: "2026-12-01", amount: 263000 })]);
    expect(december.data.fees.map((fee) => [fee.month, fee.commission])).toEqual([["2026-11", 26000], ["2026-12", 0]]);
  });

  it("주 정산이면 월~일 판매분을 다음 주 월요일에 입금합니다", async () => {
    const admin = await adminToken();
    await createAccount(admin);
    await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-a/account", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settlementCycle: "weekly", commissionRate: 7 }) });
    const token = (await signIn("sup", "sup")).token!;
    await saleLine("w1", { saleDate: "2026-11-18", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 20000 });
    const body = await json<{ cycle: string; commissionRate: number; settlements: Array<{ start: string; payoutStart: string; netAmount: number; commission: number }> }>(
      await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11")
    );
    expect(body.data.cycle).toBe("weekly");
    const week = body.data.settlements.find((item) => item.start === "2026-11-16");
    expect(week).toMatchObject({ payoutStart: "2026-11-23", netAmount: 40000, commission: 2800 });
  });

  it("매일 정산(입금 확인 후 출고, 2026-11-26): 그날 판매분을 그날 입금하고, 판매 수수료는 다음 달 1~3일 한 달 판매 대금(배송비 제외) 기준", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const saved = await json<{ settlement: { type: string; cycle: string; commissionRate: number; explicit: boolean } }>(await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 10, cycle: "daily" }));
    expect(saved.data.settlement).toMatchObject({ type: "commission", cycle: "daily", commissionRate: 10, explicit: true });
    // 공급사 센터 계정의 지급 주기도 매일 정산으로 맞춤
    const list = await json<{ accounts: Array<{ supplierId: string; settlementCycle: string }> }>(await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers"));
    expect(list.data.accounts.find((item) => item.supplierId === "sup-a")?.settlementCycle).toBe("daily");

    await saleLine("dd1", { saleDate: "2026-11-24", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 20000, purchaseShippingFee: 3000 });
    await saleLine("dd2", { saleDate: "2026-11-25", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 1, unitPrice: 30000 });
    await saleLine("dd3", { saleDate: "2026-11-25", supplierName: "이웃농장(테스트)", productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 2, unitPrice: 10000 });

    // 공급사 센터: 판매가 있는 날마다 정산, 입금일 = 판매일
    const sales = await json<{
      cycle: string;
      settlements: Array<{ start: string; end: string; payoutStart: string; payoutEnd: string; payoutAmount: number; commission: number }>;
      payoutDays: Array<{ date: string; endDate: string; amount: number }>;
      fees: Array<{ month: string; netAmount: number; commission: number; payoutStart: string }>;
    }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11"));
    expect(sales.data.cycle).toBe("daily");
    expect(sales.data.settlements.map((item) => [item.start, item.end, item.payoutStart, item.payoutAmount, item.commission])).toEqual([
      ["2026-11-24", "2026-11-24", "2026-11-24", 43000, 4000],
      ["2026-11-25", "2026-11-25", "2026-11-25", 30000, 3000]
    ]);
    expect(sales.data.payoutDays.map((item) => [item.date, item.endDate, item.amount])).toEqual([["2026-11-24", "2026-11-24", 43000], ["2026-11-25", "2026-11-25", 30000]]);
    // 판매 수수료: 배송비를 뺀 한 달 판매 대금 70,000원 × 10% → 다음 달 1~3일
    expect(sales.data.fees.find((fee) => fee.month === "2026-11")).toMatchObject({ netAmount: 70000, commission: 7000, payoutStart: "2026-12-01" });

    // 관리자 '매일 정산 지급' 탭: 그날 판매분 → 그날 지급(물품 대금 + 배송비)
    const day = await json<{
      kind: string;
      payoutFrom: string;
      payoutTo: string;
      rows: Array<{ supplierName: string; cycle: string; goodsAmount: number; shippingFee: number; payoutAmount: number; status: string }>;
      otherCycle: { suppliers: number; byCycle: Record<string, { suppliers: number; payoutAmount: number }> };
    }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=daily&period=2026-11-24"));
    expect(day.data).toMatchObject({ kind: "daily", payoutFrom: "2026-11-24", payoutTo: "2026-11-24" });
    expect(day.data.rows.map((row) => [row.supplierName, row.cycle, row.goodsAmount, row.shippingFee, row.payoutAmount, row.status])).toEqual([["봄날농원(테스트)", "daily", 40000, 3000, 43000, "pending"]]);
    // 주 정산(기본값) 이웃농장은 매일 정산 탭에 없고 다른 지급 주기 안내로만
    const nextDay = await json<{ rows: Array<{ supplierName: string }>; otherCycle: { byCycle: Record<string, { suppliers: number; payoutAmount: number }> } }>(
      await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=daily&period=2026-11-25")
    );
    expect(nextDay.data.rows.map((row) => row.supplierName)).toEqual(["봄날농원(테스트)"]);
    expect(nextDay.data.otherCycle.byCycle.weekly).toEqual({ suppliers: 1, payoutAmount: 20000 });
    // 주 정산 탭에는 매일 정산 공급사가 나오지 않음
    const week = await json<{ rows: Array<{ supplierName: string }>; otherCycle: { byCycle: Record<string, { suppliers: number }> } }>(
      await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=weekly&period=2026-11-23")
    );
    expect(week.data.rows.map((row) => row.supplierName)).toEqual(["이웃농장(테스트)"]);
    expect(week.data.otherCycle.byCycle.daily).toMatchObject({ suppliers: 1 });

    // 지급 완료(지급 대기 → 지급 완료만, 날짜 형식 검사) → 기록 열쇠 "d:<판매일>"
    const put = (body: unknown) => fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await put({ supplierName: "봄날농원(테스트)", kind: "daily", period: "2026-11", status: "paid" })).status).toBe(400);
    expect((await put({ supplierName: "봄날농원(테스트)", kind: "daily", period: "2026-11-24", status: "done" })).status).toBe(400);
    expect((await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=daily&period=2026-11-31")).status).toBe(400);
    expect((await put({ supplierName: "봄날농원(테스트)", kind: "daily", period: "2026-11-24", status: "paid" })).status).toBe(200);
    expect((await executeSql("SELECT status, payoutAmount FROM supplier_settlements WHERE month = 'd:2026-11-24'")).rows[0]).toMatchObject({ status: "paid", payoutAmount: 43000 });
    // 지급한 뒤 들어온 주문 → '금액이 바뀜'
    await saleLine("dd4", { saleDate: "2026-11-24", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 20000 });
    const after = await json<{ rows: Array<{ payoutAmount: number; status: string; changedAfterRecord: boolean; recorded: { payoutAmount: number } | null }> }>(
      await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=daily&period=2026-11-24")
    );
    expect(after.data.rows[0]).toMatchObject({ payoutAmount: 63000, status: "paid", changedAfterRecord: true, recorded: { payoutAmount: 43000 } });
    // 공급사 센터에도 그날 입금 완료
    const again = await json<{ payoutDays: Array<{ date: string; state: { status: string } | null }> }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11"));
    expect(again.data.payoutDays.find((item) => item.date === "2026-11-24")?.state?.status).toBe("paid");
    // 판매 수수료 탭은 지급 주기와 상관없이 판매수수료 공급사 모두(배송비 뺀 판매 대금 × 수수료율)
    const fee = await json<{ rows: Array<{ supplierName: string; goodsAmount: number; commission: number }> }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=fee&period=2026-11"));
    expect(fee.data.rows.find((row) => row.supplierName === "봄날농원(테스트)")).toMatchObject({ goodsAmount: 90000, commission: 9000 });
    // 대시보드: 오늘 판매분을 오늘 입금(다음 정산 = 오늘)
    const dashboard = await json<{ upcomingSettlement: { cycle: string; start: string; payoutStart: string } }>(await fetchWithAuth(app, token, "/api/supplier/dashboard"));
    expect(dashboard.data.upcomingSettlement).toMatchObject({ cycle: "daily", start: seoulDateKey(), payoutStart: seoulDateKey() });
  });

  it("매일 정산 탭: 기본은 오늘, 최근 14일 중 지급 대기인 날을 알려 주고 지급하면 빠집니다", async () => {
    const admin = await adminToken();
    await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 10, cycle: "daily" });
    const today = seoulDateKey();
    const yesterday = addDays(today, -1);
    await saleLine("pd1", { saleDate: yesterday, productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 25000 });
    await saleLine("pd2", { saleDate: addDays(today, -20), productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 25000 });
    await saleLine("pd3", { saleDate: yesterday, supplierName: "이웃농장(테스트)", productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 10000 });
    const view = async () => json<{ period: string; pendingDays: Array<{ date: string; suppliers: number; payoutAmount: number }> }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=daily"));
    const first = await view();
    expect(first.data.period).toBe(today);
    // 14일보다 오래된 날·주 정산 공급사는 세지 않음
    expect(first.data.pendingDays).toEqual([{ date: yesterday, suppliers: 1, payoutAmount: 25000 }]);
    const res = await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supplierName: "봄날농원(테스트)", kind: "daily", period: yesterday, status: "paid" }) });
    expect(res.status).toBe(200);
    expect((await view()).data.pendingDays).toEqual([]);
  });

  it("일반 도매(매입) 방식: 원가 × 수량 + 배송비를 주 정산으로, 수수료 없음 — 공급사 화면에는 두고푸드 판매가가 오지 않습니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    // 정산 방식 저장(관리자만, 잘못된 값은 400). 계정 수수료율·주기도 같은 값으로 맞춤
    expect((await putSettlement(token, "sup-a", { type: "wholesale", cycle: "weekly" })).status).toBe(403);
    expect((await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "yearly" })).status).toBe(400);
    expect((await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 150, cycle: "weekly" })).status).toBe(400);
    const saved = await json<{ settlement: { type: string; cycle: string; explicit: boolean } }>(await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "weekly" }));
    expect(saved.data.settlement).toMatchObject({ type: "wholesale", cycle: "weekly", explicit: true });
    const list = await json<{ settlements: Record<string, { type: string; cycle: string; explicit: boolean }>; accounts: Array<{ supplierId: string; settlementCycle: string }> }>(await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers"));
    expect(list.data.settlements["sup-a"]).toMatchObject({ type: "wholesale", cycle: "weekly", explicit: true });
    expect(list.data.settlements["sup-b"]).toMatchObject({ type: "commission", commissionRate: 10, cycle: "weekly", explicit: false });
    expect(list.data.accounts.find((item) => item.supplierId === "sup-a")?.settlementCycle).toBe("weekly");

    // 두고푸드 판매가 26,000원 · 원가 20,000원(발주오라 매입원가) / 원가가 없으면 DB센터 원가(배 30,000원) / 둘 다 없으면 '원가 모름'
    await saleLine("d1", { saleDate: "2026-11-18", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 3, netQuantity: 2, unitPrice: 26000, unitCost: 20000, purchaseShippingFee: 4000, salesShippingFee: 5000 });
    await saleLine("d2", { saleDate: "2026-11-19", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 1, unitPrice: 38000, unitCost: null });
    await saleLine("d3", { saleDate: "2026-11-19", productId: null, productName: "모르는 상품", quantity: 1, unitPrice: 9000, unitCost: null });
    const res = await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11");
    const text = await res.clone().text();
    const body = await json<{
      type: string;
      totals: { saleAmount: number; returnAmount: number; netAmount: number; goodsAmount: number; shippingFee: number; payoutAmount: number; commission: number; costMissing: number };
      settlements: Array<{ start: string; payoutStart: string; payoutAmount: number; commission: number; costMissing: number }>;
      ranking: Array<{ productName: string; amount: number; netAmount: number }>;
      fees: unknown[];
    }>(res);
    expect(body.data.type).toBe("wholesale");
    expect(body.data.totals).toMatchObject({ saleAmount: 90000, returnAmount: 20000, netAmount: 70000, goodsAmount: 70000, shippingFee: 4000, payoutAmount: 74000, commission: 0, costMissing: 1 });
    expect(body.data.settlements.find((item) => item.start === "2026-11-16")).toMatchObject({ payoutStart: "2026-11-23", payoutAmount: 74000, commission: 0, costMissing: 1 });
    expect(body.data.ranking.find((item) => item.productName === "봄날 사과 5kg")).toMatchObject({ amount: 60000, netAmount: 40000 });
    expect(body.data.fees).toEqual([]);
    // 두고푸드 판매가(26,000·52,000·38,000원)는 공급사 응답에 없음
    for (const price of ["26000", "52000", "78000", "38000"]) expect(text).not.toContain(price);

    const me = await json<{ settlement: { type: string; cycle: string } }>(await fetchWithAuth(app, token, "/api/supplier/me"));
    expect(me.data.settlement).toMatchObject({ type: "wholesale", cycle: "weekly" });
    const dashboard = await json<{ settlement: { type: string }; fees: unknown[]; sales: { totals: { netAmount: number } } }>(await fetchWithAuth(app, token, "/api/supplier/dashboard"));
    expect(dashboard.data.settlement.type).toBe("wholesale");
    expect(dashboard.data.fees).toEqual([]);
  });
});

// 판매·정산 달력 날짜 '세부내역 보기'(2026-11-26 관리자 요청): 그날 어떤 상품이 얼마(단가)에 몇 개 팔려 합계가 됐는지, 반품·배송비까지.
type DayDetailBody = {
  date: string;
  type: string;
  lines: Array<{ productName: string; unitPrice: number | null; quantity: number; returnQuantity: number; saleAmount: number; returnAmount: number; netAmount: number; shippingFee: number; costMissing: boolean }>;
  totals: { date: string; saleAmount: number; saleQuantity: number; returnAmount: number; returnQuantity: number; orderCount: number; netAmount: number; goodsAmount: number; shippingFee: number; payoutAmount: number; costMissing: number };
};
const lineRow = (line: DayDetailBody["lines"][number]) => [line.productName, line.unitPrice, line.quantity, line.returnQuantity, line.saleAmount, line.returnAmount, line.netAmount, line.shippingFee, line.costMissing];

describe("지급 완료 때 실제로 보낸 금액(2026-11-30 '입금한 금액과 지급 합계가 달라 재무 회계를 맞춰 달라')", () => {
  it("입금액·입금일을 적으면 계산과의 차이·다음 정산의 지난 차이·공급사 센터 입금 금액이 맞춰지고, 되돌리면 지웁니다", async () => {
    const admin = await adminToken();
    await createAccount(admin);
    await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-a/account", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settlementCycle: "weekly", commissionRate: 10 }) });
    const token = (await signIn("sup", "sup")).token!;
    // 11/23~11/29 판매분: 20,000 × 2 + 매입 배송비 3,500 = 43,500 · 다음 주 판매분 10,000
    await saleLine("pw1", { saleDate: "2026-11-24", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 20000, purchaseShippingFee: 3500 });
    await saleLine("pw2", { saleDate: "2026-12-01", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 10000 });
    type PaidRow = { supplierName: string; status: string; payoutAmount: number; memo: string | null; paid: { amount: number; paidOn: string | null; recordedPayout: number; diff: number; entered: boolean } | null; carryBefore: number };
    type View = { rows: PaidRow[]; totals: { paidAmount: number; paidDiff: number } };
    const week = async (period: string) => (await json<View>(await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements?kind=weekly&period=${period}`))).data;
    const put = (body: Record<string, unknown>) => fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supplierName: "봄날농원(테스트)", kind: "weekly", period: "2026-11-23", ...body }) });

    const before = (await week("2026-11-23")).rows[0];
    expect(before).toMatchObject({ status: "pending", payoutAmount: 43500, paid: null, carryBefore: 0 });

    // 잘못된 입금일·음수는 400
    expect((await put({ status: "paid", paidAmount: 40000, paidOn: "2026-13-01" })).status).toBe(400);
    expect((await put({ status: "paid", paidAmount: -1 })).status).toBe(400);

    // 3,500원 덜 보냄
    const saved = await json<{ state: { status: string; paidAmount: number | null; paidOn: string | null; payoutAmount: number } }>(await put({ status: "paid", paidAmount: 40000, paidOn: "2026-11-30", memo: "40,000원 11/30 입금" }));
    expect(saved.data.state).toMatchObject({ status: "paid", paidAmount: 40000, paidOn: "2026-11-30", payoutAmount: 43500 });
    const after = await week("2026-11-23");
    expect(after.rows[0]).toMatchObject({ status: "paid", memo: "40,000원 11/30 입금", paid: { amount: 40000, paidOn: "2026-11-30", recordedPayout: 43500, diff: -3500, entered: true } });
    expect(after.totals).toMatchObject({ paidAmount: 40000, paidDiff: -3500 });

    // 메모만 고쳐도 입금 기록은 그대로, 입금액만 고치면 그때 계산(43,500)은 그대로
    await put({ status: "paid", memo: "통장 확인" });
    expect((await week("2026-11-23")).rows[0].paid).toMatchObject({ amount: 40000, diff: -3500 });
    await put({ status: "paid", paidAmount: 43000 });
    expect((await week("2026-11-23")).rows[0].paid).toMatchObject({ amount: 43000, paidOn: "2026-11-30", recordedPayout: 43500, diff: -500 });

    // 다음 주 정산에 지난 차이(−500)가 보임
    expect((await week("2026-11-30")).rows[0]).toMatchObject({ status: "pending", carryBefore: -500 });

    // 공급사 센터: 입금 완료 기간은 실제로 보낸 금액
    const sales = await json<{ settlements: Array<{ start: string; payoutAmount: number; state: { status: string; paidAmount: number | null } | null }>; payoutDays: Array<{ date: string; amount: number; payoutAmount: number }> }>(
      await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11")
    );
    expect(sales.data.settlements.find((item) => item.start === "2026-11-23")).toMatchObject({ payoutAmount: 43500, state: { status: "paid", paidAmount: 43000 } });
    expect(sales.data.payoutDays.find((item) => item.date === "2026-11-30")).toMatchObject({ amount: 43000, payoutAmount: 43500 });
    // 메모는 두고푸드 마스터만(2026-11-30): 관리자 목록에는 있고 공급사 센터 응답(판매·정산·대시보드)에는 없음
    expect((await week("2026-11-23")).rows[0].memo).toBe("통장 확인");
    const salesText = JSON.stringify(sales.data);
    expect(salesText).not.toContain("통장 확인");
    expect(salesText).not.toContain("40,000원 11/30 입금");
    const dashboard = await fetchWithAuth(app, token, "/api/supplier/dashboard");
    expect(dashboard.status).toBe(200);
    expect(await dashboard.text()).not.toContain("통장 확인");

    // 지급 대기로 되돌리면 입금 기록도 지움
    await put({ status: "pending" });
    expect((await week("2026-11-23")).rows[0]).toMatchObject({ status: "pending", paid: null });
    expect((await week("2026-11-30")).rows[0].carryBefore).toBe(0);
    // 입금액 없이 지급 완료(예전처럼)면 계산한 지급 합계를 보낸 것으로 봄
    await put({ status: "paid" });
    expect((await week("2026-11-23")).rows[0].paid).toMatchObject({ amount: 43500, diff: 0, entered: false });
  });
});

describe("오늘 지급할 것 · 물품 대금 세금계산서(2026-11-30 '오늘 처리해야 할 지급 N건 · 송금하면 세금계산서 발행 대기 → 발행 완료')", () => {
  const putSettlementState = (admin: string, body: Record<string, unknown>) =>
    fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  type DueItem = {
    kind: string; period: string; start: string; end: string; payoutFrom: string; payoutTo: string; due: "today" | "overdue";
    supplierName: string; supplierId: string | null; type: string; goodsAmount: number; shippingFee: number; payoutAmount: number; costAmount: number;
    carry: number; suggested: number; account: { bankName: string; accountNumber: string; accountHolder: string } | null;
  };
  type Totals = { count: number; amount: number; suggested: number };
  type DueBody = { today: string; items: DueItem[]; totals: { today: Totals; overdue: Totals } };
  const dueList = async (admin: string) => (await json<DueBody>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/due"))).data;

  it("매일·주·월 정산을 오늘 날짜로 모아 오늘 지급할 것·밀린 지급·지난 차이·입금 계좌를 보여 주고, 지급 완료하면 빠집니다", async () => {
    const admin = await adminToken();
    await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-c', '가을농장(테스트)', 1)");
    await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 10, cycle: "daily" });
    await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly" });
    await putSettlement(admin, "sup-c", { type: "wholesale", cycle: "monthly" });
    const today = seoulDateKey();
    const thisMonday = weekStartOf(today);
    const lastMonth = nextMonthKey(today.slice(0, 7), -1);
    // 매일 정산(봄날): 오늘 25,000 · 이틀 전 20,000 + 배송비 3,000 · 사흘 전 30,000(29,000만 보냄 → 지난 차이 −1,000) · 20일 전(14일 밖)
    await saleLine("due-a1", { saleDate: today, productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 25000 });
    await saleLine("due-a2", { saleDate: addDays(today, -2), productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 10000, purchaseShippingFee: 3000 });
    await saleLine("due-a3", { saleDate: addDays(today, -3), productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 30000 });
    await saleLine("due-a4", { saleDate: addDays(today, -20), productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 9000 });
    // 주 정산(이웃): 지난주 24,000 → 이번 주 월요일 지급 · 이번 주 판매분은 아직
    await saleLine("due-b1", { saleDate: addDays(thisMonday, -5), supplierName: "이웃농장(테스트)", productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 2, unitPrice: 12000 });
    await saleLine("due-b2", { saleDate: today, supplierName: "이웃농장(테스트)", productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 12000 });
    // 월 정산 · 일반 도매(가을): 지난달 원가 5,000 × 3 = 15,000 → 이번 달 1~3일 · 이번 달 판매분은 아직
    await saleLine("due-c1", { saleDate: `${lastMonth}-15`, supplierName: "가을농장(테스트)", productName: "가을 고구마 5kg", quantity: 3, unitPrice: 6000, unitCost: 5000 });
    await saleLine("due-c2", { saleDate: today, supplierName: "가을농장(테스트)", productName: "가을 고구마 5kg", quantity: 1, unitPrice: 6000, unitCost: 5000 });
    expect((await putSettlementState(admin, { supplierName: "봄날농원(테스트)", kind: "daily", period: addDays(today, -3), status: "paid", paidAmount: 29000 })).status).toBe(200);
    const bank = await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/bank-account", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supplierId: "sup-a", bankName: "하나은행", accountNumber: "123-456789-01234", accountHolder: "봄날농원" })
    });
    expect(bank.status).toBe(200);

    const first = await dueList(admin);
    expect(first.today).toBe(today);
    const weekDue = thisMonday === today ? "today" : "overdue";
    const monthDue = Number(today.slice(8, 10)) <= 3 ? "today" : "overdue";
    // 지난 차이(−1,000)는 봄날의 가장 오래된 지급 건(이틀 전 판매분)에서 한 번만 정리
    expect(first.items.map((item) => [item.supplierName, item.kind, item.period, item.due, item.payoutAmount, item.carry, item.suggested])).toEqual(expect.arrayContaining([
      ["봄날농원(테스트)", "daily", today, "today", 25000, 0, 25000],
      ["봄날농원(테스트)", "daily", addDays(today, -2), "overdue", 23000, -1000, 24000],
      ["이웃농장(테스트)", "weekly", addDays(thisMonday, -7), weekDue, 24000, 0, 24000],
      ["가을농장(테스트)", "monthly", lastMonth, monthDue, 15000, 0, 15000]
    ]));
    expect(first.items).toHaveLength(4);
    // 오늘 지급할 것이 먼저, 그다음 밀린 지급
    const dues = first.items.map((item) => item.due);
    expect(dues).toEqual([...dues].sort((a, b) => (a === b ? 0 : a === "today" ? -1 : 1)));
    const sum = (due: string) => first.items.filter((item) => item.due === due).reduce((total, item) => ({ count: total.count + 1, amount: total.amount + item.payoutAmount, suggested: total.suggested + item.suggested }), { count: 0, amount: 0, suggested: 0 });
    expect(first.totals).toEqual({ today: sum("today"), overdue: sum("overdue") });
    // 입금 계좌(관리자만) · 일반 도매는 원가 합계 · 지급 기간
    const spring = first.items.find((item) => item.period === today)!;
    expect(spring).toMatchObject({ supplierId: "sup-a", type: "commission", payoutFrom: today, payoutTo: today, account: { bankName: "하나은행", accountNumber: "123-456789-01234", accountHolder: "봄날농원" } });
    expect(first.items.find((item) => item.kind === "weekly")).toMatchObject({ start: addDays(thisMonday, -7), end: addDays(thisMonday, -1), payoutFrom: thisMonday, account: null });
    expect(first.items.find((item) => item.kind === "monthly")).toMatchObject({ type: "wholesale", goodsAmount: 15000, costAmount: 15000, payoutFrom: `${today.slice(0, 7)}-01`, payoutTo: `${today.slice(0, 7)}-03` });

    // 지급 완료하면 목록에서 빠짐(입금액을 적어도, 적지 않아도) — 오늘 판매분에 1,000원 더 보내 지난 차이를 먼저 정리한 경우
    expect((await putSettlementState(admin, { supplierName: "봄날농원(테스트)", kind: "daily", period: today, status: "paid", paidAmount: 26000 })).status).toBe(200);
    expect((await putSettlementState(admin, { supplierName: "이웃농장(테스트)", kind: "weekly", period: addDays(thisMonday, -7), status: "paid" })).status).toBe(200);
    const after = await dueList(admin);
    expect(after.items.map((item) => [item.supplierName, item.period])).toEqual(expect.arrayContaining([["봄날농원(테스트)", addDays(today, -2)], ["가을농장(테스트)", lastMonth]]));
    expect(after.items).toHaveLength(2);
    // 사흘 전 −1,000 + 오늘 +1,000 = 0 → 이틀 전 판매분은 계산한 23,000원 그대로(두 번 정리하지 않음)
    expect(after.items.find((item) => item.period === addDays(today, -2))).toMatchObject({ carry: 0, suggested: 23000 });

    // 로그인 없으면 401
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/settlements/due"))).status).toBe(401);
  });

  it("지급 완료하면 '세금계산서 발행 대기' → 공급사가 '발행했어요' → 두고푸드가 확인하면 '발행 완료', 지급을 되돌리면 지웁니다", async () => {
    const admin = await adminToken();
    await createAccount(admin);
    await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-a/account", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settlementCycle: "weekly", commissionRate: 10 }) });
    const token = (await signIn("sup", "sup")).token!;
    await saleLine("gi1", { saleDate: "2026-11-24", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 20000, purchaseShippingFee: 3500 });
    type Invoice = { status: string; amount: number; approvalNo: string | null; issuedOn: string | null; reportedAt: string | null; confirmedAt: string | null } | null;
    const adminRow = async () => (await json<{ rows: Array<{ supplierName: string; status: string; goodsInvoice: Invoice }> }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=weekly&period=2026-11-23"))).data.rows[0];
    const supplierView = async () => (await json<{ settlements: Array<{ start: string; goodsInvoice: Invoice }> }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11"))).data.settlements.find((item) => item.start === "2026-11-23");
    const confirm = (body: Record<string, unknown>) => fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/goods-invoice", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supplierName: "봄날농원(테스트)", kind: "weekly", period: "2026-11-23", ...body })
    });
    const report = (body: Record<string, unknown>) => postJson(token, "/api/supplier/settlements/goods-invoice", { start: "2026-11-23", ...body });

    // 지급 대기 기간: 세금계산서 상태 없음, 확인·발행 알림은 409
    expect((await adminRow()).goodsInvoice).toBeNull();
    expect((await supplierView())?.goodsInvoice).toBeNull();
    expect((await confirm({ status: "confirmed" })).status).toBe(409);
    const early = await report({});
    expect(early.status).toBe(409);
    expect((await json<unknown>(early)).error?.message).toBe("두고푸드가 입금한 뒤에 세금계산서 발행을 알려 주세요.");

    // 43,000원 입금 → 발행 대기(금액 = 실제로 보낸 금액)
    expect((await putSettlementState(admin, { supplierName: "봄날농원(테스트)", kind: "weekly", period: "2026-11-23", status: "paid", paidAmount: 43000, paidOn: "2026-11-30" })).status).toBe(200);
    expect((await adminRow()).goodsInvoice).toMatchObject({ status: "waiting", amount: 43000, approvalNo: null });
    expect((await supplierView())?.goodsInvoice).toMatchObject({ status: "waiting", amount: 43000 });

    // 공급사: 잘못된 승인번호·기간 첫날이 아닌 날짜는 400
    expect((await report({ approvalNo: "abc" })).status).toBe(400);
    expect((await postJson(token, "/api/supplier/settlements/goods-invoice", { start: "2026-11-24" })).status).toBe(400);
    const reported = await json<{ goodsInvoice: Invoice }>(await report({ approvalNo: "20261130-41000012-34567890", issuedOn: "2026-11-30" }));
    expect(reported.data.goodsInvoice).toMatchObject({ status: "reported", amount: 43000, approvalNo: "20261130-41000012-34567890", issuedOn: "2026-11-30" });
    expect((await adminRow()).goodsInvoice).toMatchObject({ status: "reported", approvalNo: "20261130-41000012-34567890" });

    // 세금계산서 메뉴 매입처 '공급사 물품 대금 세금계산서 받기'(2026-12-10): 그 달(입금한 날)에 보낸 판매 대금마다 받았는지 · 다른 달 확인 전
    type Receipts = { month: string; rows: Array<{ supplierName: string; kind: string; period: string; start: string; end: string; paidOn: string | null; info: Invoice }>; totals: { count: number; amount: number; waiting: number; reported: number; confirmed: number }; open: { count: number; amount: number; oldest: string | null; months: string[] } };
    const receipts = async (month: string) => (await json<Receipts>(await fetchWithAuth(app, admin, `/api/baljuora/admin/tax-invoices/goods?month=${month}`))).data;
    const nov = await receipts("2026-11");
    expect(nov.rows).toEqual([expect.objectContaining({ supplierName: "봄날농원(테스트)", kind: "weekly", period: "2026-11-23", start: "2026-11-23", end: "2026-11-29", paidOn: "2026-11-30", info: expect.objectContaining({ status: "reported", amount: 43000 }) })]);
    expect(nov.totals).toEqual({ count: 1, amount: 43000, waiting: 0, reported: 1, confirmed: 0 });
    expect(nov.open).toEqual({ count: 1, amount: 43000, oldest: "2026-11-30", months: ["2026-11"] });
    const dec = await receipts("2026-12");
    expect(dec.rows).toEqual([]);
    expect(dec.open.count).toBe(1);
    expect((await fetchWithAuth(app, admin, "/api/baljuora/admin/tax-invoices/goods?month=2026-1")).status).toBe(400);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/tax-invoices/goods?month=2026-11"))).status).toBe(401);

    // 두고푸드 확인 → 발행 완료(승인번호 그대로), 공급사가 다시 알려도 완료 그대로
    expect((await confirm({ status: "confirmed", approvalNo: "12" })).status).toBe(400);
    const confirmed = await json<{ goodsInvoice: Invoice }>(await confirm({ status: "confirmed" }));
    expect(confirmed.data.goodsInvoice).toMatchObject({ status: "confirmed", approvalNo: "20261130-41000012-34567890", issuedOn: "2026-11-30" });
    expect(confirmed.data.goodsInvoice?.confirmedAt).toBeTruthy();
    expect((await json<{ goodsInvoice: Invoice }>(await report({}))).data.goodsInvoice?.status).toBe("confirmed");
    expect((await supplierView())?.goodsInvoice).toMatchObject({ status: "confirmed", amount: 43000 });
    expect((await receipts("2026-11")).totals).toMatchObject({ reported: 0, confirmed: 1 });
    expect((await receipts("2026-11")).open.count).toBe(0);

    // 되돌리기(발행 대기) → 다시 확인(공급사 알림 없이 두고푸드가 홈택스에서 보고 바로 확인)
    expect((await json<{ goodsInvoice: Invoice }>(await confirm({ status: "waiting" }))).data.goodsInvoice).toMatchObject({ status: "waiting", approvalNo: null });
    expect((await json<{ goodsInvoice: Invoice }>(await confirm({ status: "confirmed", issuedOn: "2026-12-01" }))).data.goodsInvoice).toMatchObject({ status: "confirmed", approvalNo: null, issuedOn: "2026-12-01" });

    // 지급 대기로 되돌리면 세금계산서 상태도 지움 → 다시 지급하면 발행 대기부터
    await putSettlementState(admin, { supplierName: "봄날농원(테스트)", kind: "weekly", period: "2026-11-23", status: "pending" });
    expect((await adminRow()).goodsInvoice).toBeNull();
    await putSettlementState(admin, { supplierName: "봄날농원(테스트)", kind: "weekly", period: "2026-11-23", status: "paid" });
    expect((await adminRow()).goodsInvoice).toMatchObject({ status: "waiting", amount: 43500 });

    // 판매 수수료 탭은 이 기능이 아님(400) · 로그인 없으면 401 · 공급사 계정은 관리자 확인 API를 못 씀(403)
    expect((await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/goods-invoice", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supplierName: "봄날농원(테스트)", kind: "fee", period: "2026-11", status: "confirmed" }) })).status).toBe(400);
    expect((await app.fetch(new Request("http://localhost/api/supplier/settlements/goods-invoice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ start: "2026-11-23" }) }))).status).toBe(401);
    expect((await fetchWithAuth(app, token, "/api/baljuora/admin/settlements/goods-invoice", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supplierName: "봄날농원(테스트)", kind: "weekly", period: "2026-11-23", status: "confirmed" }) })).status).toBe(403);
  });
  it("공급사 대시보드에 최근 입금 완료 기간의 '세금계산서 발행할 것'이 보이고, 지급 주기를 바꾼 뒤에도 예전 기간을 알릴 수 있어요", async () => {
    const admin = await adminToken();
    await createAccount(admin);
    await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-a/account", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settlementCycle: "weekly", commissionRate: 10 }) });
    const token = (await signIn("sup", "sup")).token!;
    const today = seoulDateKey();
    const lastWeek = addDays(weekStartOf(today), -7);
    const oldMonth = nextMonthKey(today.slice(0, 7), -4);
    await saleLine("todo1", { saleDate: addDays(lastWeek, 1), productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 20000 });
    expect((await putSettlementState(admin, { supplierName: "봄날농원(테스트)", kind: "weekly", period: lastWeek, status: "paid", paidAmount: 20000 })).status).toBe(200);
    // 4달 전 기간(최근 3달 밖)은 보이지 않음 — 정산 시작일(2026-11-01) 전 기간은 아예 기록하지 않음(400)
    expect((await putSettlementState(admin, { supplierName: "봄날농원(테스트)", kind: "monthly", period: oldMonth, status: "paid" })).status).toBe(oldMonth < "2026-11" ? 400 : 200);
    type Todo = Array<{ cycle: string; start: string; end: string; goodsInvoice: { status: string; amount: number } | null }>;
    const todo = async () => (await json<{ goodsInvoiceTodo: Todo }>(await fetchWithAuth(app, token, "/api/supplier/dashboard"))).data.goodsInvoiceTodo;
    expect(await todo()).toEqual([expect.objectContaining({ cycle: "weekly", start: lastWeek, end: addDays(lastWeek, 6), goodsInvoice: expect.objectContaining({ status: "waiting", amount: 20000 }) })]);

    // 매일 정산으로 바꾼 뒤: 주기 없이 알리면 지금 주기(매일)의 그날 기록을 찾아 409, 그 기간의 주기(weekly)를 함께 보내면 알림
    await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 10, cycle: "daily" });
    expect((await postJson(token, "/api/supplier/settlements/goods-invoice", { start: lastWeek })).status).toBe(409);
    expect((await postJson(token, "/api/supplier/settlements/goods-invoice", { start: lastWeek, cycle: "yearly" })).status).toBe(400);
    const reported = await json<{ goodsInvoice: { status: string } | null }>(await postJson(token, "/api/supplier/settlements/goods-invoice", { start: lastWeek, cycle: "weekly" }));
    expect(reported.data.goodsInvoice?.status).toBe("reported");
    expect((await todo())[0]?.goodsInvoice?.status).toBe("reported");

    // 두고푸드가 확인하면 할 일에서 빠짐
    const confirmed = await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/goods-invoice", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supplierName: "봄날농원(테스트)", kind: "weekly", period: lastWeek, status: "confirmed" })
    });
    expect(confirmed.status).toBe(200);
    expect(await todo()).toEqual([]);
  });
});

describe("공급사 판매·정산 날짜 세부내역", () => {
  it("일반 도매: 공급가(원가) × 수량·반품·배송비로 그날 합계를 나누어 보여 주고, 두고푸드 판매가는 보내지 않습니다", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    expect((await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "weekly" })).status).toBe(200);
    // 11/18: 사과(원가 20,000원) 3개 중 1개 반품 + 배송비 4,000원 · 같은 사과가 다른 원가(21,000원)로 1개 ·
    // 배(발주오라 원가 없음 → DB센터 원가 30,000원) · 원가를 모르는 상품. 두고푸드 판매가는 26,170 · 38,170 · 9,370원
    await saleLine("dl1", { saleDate: "2026-11-18", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 3, netQuantity: 2, unitPrice: 26170, unitCost: 20000, purchaseShippingFee: 4000, salesShippingFee: 5000 });
    await saleLine("dl2", { saleDate: "2026-11-18", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 26170, unitCost: 21000 });
    await saleLine("dl3", { saleDate: "2026-11-18", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 1, unitPrice: 38170, unitCost: null });
    await saleLine("dl4", { saleDate: "2026-11-18", productId: null, productName: "모르는 상품", quantity: 1, unitPrice: 9370, unitCost: null });
    // 다른 날 · 다른 공급사 · 주문대기는 빠짐
    await saleLine("dl5", { saleDate: "2026-11-19", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 7, unitPrice: 26170, unitCost: 20000 });
    await saleLine("dl6", { saleDate: "2026-11-18", supplierName: "이웃농장(테스트)", productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 5, unitPrice: 12170, unitCost: 9000 });
    await saleLine("dl7", { saleDate: "2026-11-18", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 4, unitPrice: 26170, unitCost: 20000, status: "pending" });

    const res = await fetchWithAuth(app, token, "/api/supplier/sales/day?date=2026-11-18");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.clone().text();
    const body = await json<DayDetailBody>(res);
    expect(body.data).toMatchObject({ date: "2026-11-18", type: "wholesale" });
    // 상품 + 원가별로 나누고, 반품 뺀 공급 금액이 큰 순서
    expect(body.data.lines.map(lineRow)).toEqual([
      ["봄날 사과 5kg", 20000, 3, 1, 60000, 20000, 40000, 4000, false],
      ["봄날 배 7.5kg", 30000, 1, 0, 30000, 0, 30000, 0, false],
      ["봄날 사과 5kg", 21000, 1, 0, 21000, 0, 21000, 0, false],
      ["모르는 상품", null, 1, 0, 0, 0, 0, 0, true]
    ]);
    // 합계 = 공급 금액(반품 뺌) 91,000원 + 배송비 4,000원
    expect(body.data.totals).toMatchObject({ saleAmount: 111000, returnAmount: 20000, netAmount: 91000, goodsAmount: 91000, shippingFee: 4000, payoutAmount: 95000, costMissing: 1, saleQuantity: 6, returnQuantity: 1, orderCount: 4 });
    expect(body.data.lines.reduce((sum, line) => sum + line.netAmount, 0)).toBe(body.data.totals.netAmount);
    expect(body.data.lines.reduce((sum, line) => sum + line.shippingFee, 0)).toBe(body.data.totals.shippingFee);
    // 달력 날짜 카드(월 판매 내역의 그날)와 같은 금액
    const month = await json<{ days: Array<Record<string, unknown>> }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11"));
    expect(body.data.totals).toMatchObject(month.data.days.find((day) => day.date === "2026-11-18")!);
    // 두고푸드 판매가(단가·판매 금액)와 다른 공급사 판매는 응답에 없음
    for (const hidden of ["26170", "52340", "78510", "38170", "9370", "12170", "이웃 감귤"]) expect(text).not.toContain(hidden);

    // 판매 없는 날은 빈 목록 · 0원
    const empty = await json<DayDetailBody>(await fetchWithAuth(app, token, "/api/supplier/sales/day?date=2026-11-20"));
    expect(empty.data.lines).toEqual([]);
    expect(empty.data.totals).toMatchObject({ saleAmount: 0, netAmount: 0, shippingFee: 0, payoutAmount: 0 });
  });

  it("판매수수료: 판매 단가 × 수량, 반품 뺀 판매 대금 + 배송비 = 그날 정산 금액", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    await saleLine("dc1", { saleDate: "2026-11-02", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 5, netQuantity: 4, unitPrice: 20000 });
    await saleLine("dc2", { saleDate: "2026-11-02", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 6, unitPrice: 30000, purchaseShippingFee: 3000 });
    const body = await json<DayDetailBody>(await fetchWithAuth(app, token, "/api/supplier/sales/day?date=2026-11-02"));
    expect(body.data.type).toBe("commission");
    expect(body.data.lines.map(lineRow)).toEqual([
      ["봄날 배 7.5kg", 30000, 6, 0, 180000, 0, 180000, 3000, false],
      ["봄날 사과 5kg", 20000, 5, 1, 100000, 20000, 80000, 0, false]
    ]);
    expect(body.data.totals).toMatchObject({ saleAmount: 280000, returnAmount: 20000, netAmount: 260000, goodsAmount: 260000, shippingFee: 3000, payoutAmount: 263000, costMissing: 0 });
  });

  it("날짜가 틀리면 400, 로그인 없으면 401, 공급사 계정이 아니면 403", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    for (const bad of ["2026-11-31", "2026-13-01", "11/18", "2026-11-1", ""]) {
      expect((await fetchWithAuth(app, token, `/api/supplier/sales/day?date=${encodeURIComponent(bad)}`)).status).toBe(400);
    }
    expect((await fetchWithAuth(app, token, "/api/supplier/sales/day")).status).toBe(400);
    expect((await app.fetch(new Request("http://localhost/api/supplier/sales/day?date=2026-11-18"))).status).toBe(401);
    expect((await fetchWithAuth(app, admin, "/api/supplier/sales/day?date=2026-11-18")).status).toBe(403);
  });
});

// 주 정산 기간 월~일 / 화~월(2026-12-02 관리자 요청 "대현 주정산이 화~월인데 DB센터는 월~일이라 금액이 안 맞아요 — 공급사마다 고르게")
describe("주 정산 기간 화~월(공급사마다 월~일 / 화~월)", () => {
  const putState = (admin: string, body: Record<string, unknown>) =>
    fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  type WeekRow = { supplierName: string; weekStart: string; period: string; periodStart: string; periodEnd: string; payoutFrom: string; payoutTo: string; goodsAmount: number; payoutAmount: number; status: string; otherWeek: { weekStart: string; period: string; status: string } | null };
  const weekRows = async (admin: string, period: string) => (await json<{ period: string; rows: WeekRow[] }>(await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements?kind=weekly&period=${period}`))).data;
  const NEIGHBOR = "이웃농장(테스트)";

  it("화~월 공급사는 화~월 판매분을 다음 주 화요일에 — 관리자 정산 표·지급 기록·거래명세서·공급사 센터·판매 수수료 주별 몫이 같은 기간", async () => {
    const admin = await adminToken();
    await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 10, cycle: "weekly" });
    const saved = await json<{ settlement: { cycle: string; weekStart: string } }>(await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "tue" }));
    expect(saved.data.settlement).toMatchObject({ cycle: "weekly", weekStart: "tue" });
    // 잘못된 값은 400(2026-12-07부터 수~화 "wed" … 일~토 "sun"도 받음 — 아래 '시작 요일 7가지'), 공급사 목록 응답에도 주 정산 기간
    expect((await putSettlement(admin, "sup-b", { type: "commission", cycle: "weekly", weekStart: "xyz" })).status).toBe(400);
    const list = await json<{ settlements: Record<string, { weekStart: string }> }>(await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers"));
    expect(list.data.settlements["sup-b"].weekStart).toBe("tue");
    expect(list.data.settlements["sup-a"].weekStart).toBe("mon");

    // 봄날(월~일): 11.16(월) 20,000 · 11.22(일) 10,000 → 11.16~11.22, 11.23(월) 지급
    await saleLine("tw-a1", { saleDate: "2026-11-16", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 20000 });
    await saleLine("tw-a2", { saleDate: "2026-11-22", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 10000 });
    // 이웃(화~월): 11.16(월) 10,000은 앞 주(11.10~11.16) · 11.17(화) 20,000 + 11.23(월) 5,000 → 11.17~11.23, 11.24(화) 지급 · 11.24(화) 7,000은 다음 주
    await saleLine("tw-b1", { saleDate: "2026-11-16", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 10000 });
    await saleLine("tw-b2", { saleDate: "2026-11-17", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 2, unitPrice: 10000, purchaseShippingFee: 3000 });
    await saleLine("tw-b3", { saleDate: "2026-11-23", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 5000 });
    await saleLine("tw-b4", { saleDate: "2026-11-24", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 7000 });

    const week = await weekRows(admin, "2026-11-16");
    expect(week.period).toBe("2026-11-16");
    const spring = week.rows.find((row) => row.supplierName === "봄날농원(테스트)")!;
    const neighbor = week.rows.find((row) => row.supplierName === NEIGHBOR)!;
    expect(spring).toMatchObject({ weekStart: "mon", period: "2026-11-16", periodStart: "2026-11-16", periodEnd: "2026-11-22", payoutFrom: "2026-11-23", goodsAmount: 30000, payoutAmount: 30000 });
    expect(neighbor).toMatchObject({ weekStart: "tue", period: "2026-11-17", periodStart: "2026-11-17", periodEnd: "2026-11-23", payoutFrom: "2026-11-24", payoutTo: "2026-11-24", goodsAmount: 25000, payoutAmount: 28000, status: "pending", otherWeek: null });
    // 앞 주 묶음(11.9)에는 이웃의 11.10~11.16(10,000)
    expect((await weekRows(admin, "2026-11-09")).rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ period: "2026-11-10", periodEnd: "2026-11-16", goodsAmount: 10000 });

    // 화면이 고른 주(월요일)로 보내도 이웃은 화요일 기간에 기록, 화요일로 보내도 같음
    expect((await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-16", status: "paid", paidAmount: 28000, paidOn: "2026-11-24" })).status).toBe(200);
    const recorded = await executeSql("SELECT month FROM supplier_settlements WHERE supplierName = ?", [NEIGHBOR]);
    expect(JSON.stringify(recorded)).toContain("w:2026-11-17");
    expect(JSON.stringify(recorded)).not.toContain("w:2026-11-16");
    expect((await weekRows(admin, "2026-11-16")).rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ status: "paid", period: "2026-11-17" });

    // 거래명세서: 화요일 기간 = 11.17~11.23 · 11.24(화) 지급 · 지급 합계와 같음, 월요일 기간은 400(이웃은 화~월)
    const invoice = await json<{ start: string; end: string; payoutStart: string; settings: { weekStart: string }; settlement: { payoutAmount: number; matches: boolean } }>(
      await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements/invoice?kind=weekly&period=2026-11-17&supplier=${encodeURIComponent(NEIGHBOR)}`)
    );
    expect(invoice.data).toMatchObject({ start: "2026-11-17", end: "2026-11-23", payoutStart: "2026-11-24", settings: { weekStart: "tue" }, settlement: { payoutAmount: 28000, matches: true } });
    expect((await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements/invoice?kind=weekly&period=2026-11-16&supplier=${encodeURIComponent(NEIGHBOR)}`)).status).toBe(400);

    // 공급사 센터(이웃): 11월 정산 기간은 모두 화요일 시작 · 입금일은 모두 화요일
    expect((await createAccount(admin, "sup-b", "nbfarm", "nbfarm")).status).toBe(201);
    const token = (await signIn("nbfarm", "nbfarm")).token!;
    const sales = await json<{ settings: { weekStart: string }; settlements: Array<{ start: string; end: string; payoutStart: string; payoutAmount: number }>; payoutDays: Array<{ date: string }> }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11"));
    expect(sales.data.settings.weekStart).toBe("tue");
    expect(sales.data.settlements.map((item) => item.start)).toEqual(["2026-10-27", "2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"]);
    expect(sales.data.settlements.find((item) => item.start === "2026-11-17")).toMatchObject({ end: "2026-11-23", payoutStart: "2026-11-24", payoutAmount: 28000 });
    expect(sales.data.payoutDays.map((item) => item.date)).toEqual(["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"]);
    // 공급사 '세금계산서 발행했어요': 화요일 기간은 받고, 월요일(이웃 기간이 아님)은 400
    expect((await postJson(token, "/api/supplier/settlements/goods-invoice", { start: "2026-11-16" })).status).toBe(400);
    expect((await postJson(token, "/api/supplier/settlements/goods-invoice", { start: "2026-11-17" })).status).toBe(200);

    // 판매 수수료(영업 대행) 정산서의 주별 몫도 화~월로 나눔(달 밖 날은 뺌)
    const { feePeriodShares } = await import("../services/settlement-mail");
    expect((await feePeriodShares(NEIGHBOR, "2026-11", 10, "tue")).map((item) => [item.start, item.end, item.goodsAmount])).toEqual([
      ["2026-11-10", "2026-11-16", 10000],
      ["2026-11-17", "2026-11-23", 25000],
      ["2026-11-24", "2026-11-30", 7000]
    ]);
  });

  it("월~일로 지급 완료한 주는 화~월로 바꾼 뒤에도 '오늘 지급할 것'에 다시 뜨지 않고, 정산 표에 예전 기록을 알려 줍니다", async () => {
    const admin = await adminToken();
    await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly" });
    const monday = weekStartOf(seoulDateKey());
    // 두 주 전 토요일 판매분 12,000원: 월~일이면 (월요일 − 14) 주 → (월요일 − 7)에 지급
    await saleLine("ow-b1", { saleDate: addDays(monday, -9), supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 12000 });
    const dueOf = async () => (await json<{ items: Array<{ supplierName: string; period: string; payoutFrom: string }> }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/due"))).data.items.filter((item) => item.supplierName === NEIGHBOR);
    expect((await dueOf()).map((item) => [item.period, item.payoutFrom])).toEqual([[addDays(monday, -14), addDays(monday, -7)]]);
    expect((await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: addDays(monday, -14), status: "paid", paidAmount: 12000 })).status).toBe(200);
    expect(await dueOf()).toEqual([]);

    // 화~월로 바꾸면 같은 판매분은 (월요일 − 13)~(월요일 − 7) 화~월 기간 — 월~일로 이미 지급했으니 다시 지급할 것으로 띄우지 않음
    expect((await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "tue" })).status).toBe(200);
    expect(await dueOf()).toEqual([]);
    const row = (await weekRows(admin, addDays(monday, -14))).rows.find((item) => item.supplierName === NEIGHBOR)!;
    expect(row).toMatchObject({ weekStart: "tue", period: addDays(monday, -13), status: "pending", otherWeek: { weekStart: "mon", period: addDays(monday, -14), status: "paid" } });
  });

  it("화~월로 남긴 기록은 월~일로 바꾼 뒤에도 그 기록만 고치고, 기록 없는 화요일 기간은 400(월요일 기간으로 몰래 바꾸지 않음)", async () => {
    const admin = await adminToken();
    await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "tue" });
    expect((await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-17", status: "paid" })).status).toBe(200);
    expect((await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "mon" })).status).toBe(200);
    // 예전 화~월 기록(11.17)은 그 기록 그대로 고침
    expect((await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-17", status: "pending" })).status).toBe(200);
    const records = JSON.stringify(await executeSql("SELECT month, status FROM supplier_settlements WHERE supplierName = ?", [NEIGHBOR]));
    expect(records).toContain("w:2026-11-17");
    expect(records).not.toContain("w:2026-11-16");
    // 기록 없는 화요일 기간은 400 — 이 공급사는 이제 월~일
    const rejected = await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-24", status: "paid" });
    expect(rejected.status).toBe(400);
    expect(JSON.stringify(await rejected.json())).toContain("월~일");
    expect(JSON.stringify(await executeSql("SELECT month FROM supplier_settlements WHERE supplierName = ?", [NEIGHBOR]))).not.toMatch(/w:2026-11-2[34]/);
  });
});

// 2026-12-07 관리자 요청(MD 카톡 "대현은 매주 화~월 — 12월 1일~12월 7일인데 공급사 정산은 11.30~12.6 판매분으로 일괄 조회돼요. 달력을 넣어 고를 수 있게"
// + "대현 외 다른 공급사도 다 그렇게"): 주 정산 시작 요일 7가지 · 달력으로 고른 기간 정산 조회
describe("주 정산 시작 요일 7가지(수~화 … 일~토)", () => {
  const putState = (admin: string, body: Record<string, unknown>) =>
    fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  type WeekRow = { supplierName: string; weekStart: string; period: string; periodStart: string; periodEnd: string; payoutFrom: string; payoutTo: string; goodsAmount: number; shippingFee: number; payoutAmount: number; status: string; otherWeek: { weekStart: string; period: string; status: string } | null };
  const weekRows = async (admin: string, period: string) => (await json<{ period: string; rows: WeekRow[] }>(await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements?kind=weekly&period=${period}`))).data;
  const NEIGHBOR = "이웃농장(테스트)";
  const SPRING = "봄날농원(테스트)";

  it("수~화 공급사는 수~화 판매분을 다음 주 수요일에, 일~토 공급사는 일~토 판매분을 다음 주 일요일에 — 같은 주 묶음(월요일) 표·기록·거래명세서", async () => {
    const admin = await adminToken();
    const saved = await json<{ settlement: { weekStart: string } }>(await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "wed" }));
    expect(saved.data.settlement.weekStart).toBe("wed");
    expect((await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "sun" })).status).toBe(200);
    const list = await json<{ settlements: Record<string, { weekStart: string }> }>(await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers"));
    expect([list.data.settlements["sup-b"].weekStart, list.data.settlements["sup-a"].weekStart]).toEqual(["wed", "sun"]);

    // 이웃(수~화): 11.17(화)은 앞 기간(11.11~11.17) · 11.18(수) 20,000 + 배송비 3,000 + 11.24(화) 5,000 → 11.18~11.24, 11.25(수) 지급 · 11.25(수)는 다음 기간
    await saleLine("wd-b1", { saleDate: "2026-11-17", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 10000 });
    await saleLine("wd-b2", { saleDate: "2026-11-18", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 2, unitPrice: 10000, purchaseShippingFee: 3000 });
    await saleLine("wd-b3", { saleDate: "2026-11-24", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 5000 });
    await saleLine("wd-b4", { saleDate: "2026-11-25", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 7000 });
    // 봄날(일~토): 11.21(토)은 앞 기간(11.15~11.21) · 11.22(일) 30,000 + 11.28(토) 4,000 → 11.22~11.28, 11.29(일) 지급
    await saleLine("wd-a1", { saleDate: "2026-11-21", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 9000 });
    await saleLine("wd-a2", { saleDate: "2026-11-22", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 30000 });
    await saleLine("wd-a3", { saleDate: "2026-11-28", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 4000 });

    const week = await weekRows(admin, "2026-11-16");
    expect(week.rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ weekStart: "wed", period: "2026-11-18", periodStart: "2026-11-18", periodEnd: "2026-11-24", payoutFrom: "2026-11-25", goodsAmount: 25000, shippingFee: 3000, payoutAmount: 28000, otherWeek: null });
    expect(week.rows.find((row) => row.supplierName === SPRING)).toMatchObject({ weekStart: "sun", period: "2026-11-22", periodStart: "2026-11-22", periodEnd: "2026-11-28", payoutFrom: "2026-11-29", goodsAmount: 34000, payoutAmount: 34000 });
    // 다른 요일 날짜로 열어도 그 주 월요일 묶음
    expect((await weekRows(admin, "2026-11-19")).period).toBe("2026-11-16");
    // 앞 주 묶음(11.9)에는 이웃 11.11~11.17 · 봄날 11.15~11.21
    const before = await weekRows(admin, "2026-11-09");
    expect(before.rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ period: "2026-11-11", periodEnd: "2026-11-17", goodsAmount: 10000 });
    expect(before.rows.find((row) => row.supplierName === SPRING)).toMatchObject({ period: "2026-11-15", periodEnd: "2026-11-21", goodsAmount: 9000 });

    // 화면이 주 묶음 월요일로 보내도 이웃은 수요일 기간에 기록
    expect((await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-16", status: "paid", paidAmount: 28000, paidOn: "2026-11-25" })).status).toBe(200);
    const recorded = JSON.stringify(await executeSql("SELECT month FROM supplier_settlements WHERE supplierName = ?", [NEIGHBOR]));
    expect(recorded).toContain("w:2026-11-18");
    expect(recorded).not.toContain("w:2026-11-16");
    // 기록 없는 다른 요일(목요일) 기간은 400 — 이 공급사는 수~화
    const rejected = await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-19", status: "paid" });
    expect(rejected.status).toBe(400);
    expect(JSON.stringify(await rejected.json())).toContain("수~화");

    // 거래명세서: 수요일 기간 = 11.18~11.24 · 11.25(수) 지급, 화요일 기간은 400
    const invoice = await json<{ start: string; end: string; payoutStart: string; settings: { weekStart: string }; settlement: { payoutAmount: number; matches: boolean } }>(
      await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements/invoice?kind=weekly&period=2026-11-18&supplier=${encodeURIComponent(NEIGHBOR)}`)
    );
    expect(invoice.data).toMatchObject({ start: "2026-11-18", end: "2026-11-24", payoutStart: "2026-11-25", settings: { weekStart: "wed" }, settlement: { payoutAmount: 28000, matches: true } });
    expect((await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements/invoice?kind=weekly&period=2026-11-17&supplier=${encodeURIComponent(NEIGHBOR)}`)).status).toBe(400);

    // 공급사 센터(봄날, 일~토): 정산 기간은 모두 일요일 시작 · 입금일도 일요일
    expect((await createAccount(admin, "sup-a", "springsun", "springsun")).status).toBe(201);
    const token = (await signIn("springsun", "springsun")).token!;
    const sales = await json<{ settings: { weekStart: string }; settlements: Array<{ start: string; end: string; payoutStart: string; payoutAmount: number }> }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11"));
    expect(sales.data.settings.weekStart).toBe("sun");
    expect(sales.data.settlements.find((item) => item.start === "2026-11-22")).toMatchObject({ end: "2026-11-28", payoutStart: "2026-11-29", payoutAmount: 34000 });
    expect(sales.data.settlements.every((item) => new Date(`${item.start}T00:00:00Z`).getUTCDay() === 0)).toBe(true);
  });

  it("월~일로 지급 완료한 주는 목~수로 바꾼 뒤에도(반 넘게 겹치는 기간) '오늘 지급할 것'에 다시 뜨지 않고 예전 기록을 알려 줍니다", async () => {
    const admin = await adminToken();
    await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly" });
    const monday = weekStartOf(seoulDateKey());
    // 두 주 전 토요일 판매분 12,000원: 월~일이면 (월요일 − 14) 주 → (월요일 − 7)에 지급
    await saleLine("th-b1", { saleDate: addDays(monday, -9), supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 12000 });
    const dueOf = async () => (await json<{ items: Array<{ supplierName: string; period: string }> }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements/due"))).data.items.filter((item) => item.supplierName === NEIGHBOR);
    expect((await dueOf()).map((item) => item.period)).toEqual([addDays(monday, -14)]);
    expect((await putState(admin, { supplierName: NEIGHBOR, kind: "weekly", period: addDays(monday, -14), status: "paid", paidAmount: 12000 })).status).toBe(200);
    expect(await dueOf()).toEqual([]);
    // 목~수로 바꾸면 같은 판매분은 (월요일 − 11)~(월요일 − 5) — 월~일 기간(월요일 − 14)과 4일 겹쳐 이미 지급한 것으로 봄
    expect((await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "thu" })).status).toBe(200);
    expect(await dueOf()).toEqual([]);
    const row = (await weekRows(admin, addDays(monday, -14))).rows.find((item) => item.supplierName === NEIGHBOR)!;
    expect(row).toMatchObject({ weekStart: "thu", period: addDays(monday, -11), status: "pending", otherWeek: { weekStart: "mon", period: addDays(monday, -14), status: "paid" } });
  });
});

describe("공급사 정산 '기간 직접 고르기'(달력)", () => {
  const putState = (admin: string, body: Record<string, unknown>) =>
    fetchWithAuth(app, admin, "/api/baljuora/admin/settlements", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  type RangePeriod = { kind: string; period: string; start: string; end: string; payoutFrom: string; whole: boolean; status: string; paidAmount: number | null };
  type RangeRow = {
    supplierName: string; cycle: string; weekStart: string; goodsAmount: number; shippingFee: number; payoutAmount: number; commission: number;
    match: RangePeriod | null; periods: RangePeriod[]; daily: { days: number; paid: number } | null;
    days: Array<{ date: string; goodsAmount: number; shippingFee: number; payoutAmount: number }>;
  };
  type RangeBody = {
    requestedFrom: string; requestedTo: string; from: string; to: string; days: number; clampedStart: boolean; clampedEnd: boolean;
    rangeWeekStart: string | null; rangeMonth: string | null; rows: RangeRow[];
    totals: { suppliers: number; goodsAmount: number; shippingFee: number; payoutAmount: number; matched: number };
    weekStarts: Array<{ weekStart: string; suppliers: number; names: string[] }>; cycles: { weekly: number; monthly: number; daily: number };
  };
  const range = (admin: string, from: string, to: string) => fetchWithAuth(app, admin, `/api/baljuora/admin/settlements/range?from=${from}&to=${to}`);
  const NEIGHBOR = "이웃농장(테스트)";
  const SPRING = "봄날농원(테스트)";

  it("대현처럼 화~월 공급사에 화~월(11.17~11.23)을 고르면 그 공급사 정산 기간과 같아 지급 상태가 보이고, 월~일 공급사는 같은 날짜로 조회만 — 날짜별 합 = 공급사 합", async () => {
    const admin = await adminToken();
    await putSettlement(admin, "sup-a", { type: "commission", commissionRate: 10, cycle: "weekly", weekStart: "tue" });
    await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "weekly" });
    // 봄날(화~월): 11.16(월)은 앞 기간 · 11.17(화) 20,000 + 배송비 3,000 · 11.23(월) 5,000 · 11.24(화)는 다음 기간
    await saleLine("rg-a1", { saleDate: "2026-11-16", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 10000 });
    await saleLine("rg-a2", { saleDate: "2026-11-17", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 20000, purchaseShippingFee: 3000 });
    await saleLine("rg-a3", { saleDate: "2026-11-23", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 5000 });
    await saleLine("rg-a4", { saleDate: "2026-11-24", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 7000 });
    // 이웃(월~일): 11.16(월) 10,000 · 11.17(화) 4,000 · 11.22(일) 6,000 · 11.23(월) 8,000
    for (const [id, date, price] of [["rg-b1", "2026-11-16", 10000], ["rg-b2", "2026-11-17", 4000], ["rg-b3", "2026-11-22", 6000], ["rg-b4", "2026-11-23", 8000]] as const) {
      await saleLine(id, { saleDate: date, supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: price });
    }

    const body = (await json<RangeBody>(await range(admin, "2026-11-17", "2026-11-23"))).data;
    expect(body).toMatchObject({ from: "2026-11-17", to: "2026-11-23", days: 7, clampedStart: false, clampedEnd: false, rangeWeekStart: "tue", rangeMonth: null });
    const spring = body.rows.find((row) => row.supplierName === SPRING)!;
    const neighbor = body.rows.find((row) => row.supplierName === NEIGHBOR)!;
    expect(spring).toMatchObject({ cycle: "weekly", weekStart: "tue", goodsAmount: 25000, shippingFee: 3000, payoutAmount: 28000 });
    expect(spring.match).toMatchObject({ kind: "weekly", period: "2026-11-17", start: "2026-11-17", end: "2026-11-23", payoutFrom: "2026-11-24", whole: true, status: "pending", paidAmount: null });
    expect(spring.days.map((day) => [day.date, day.payoutAmount])).toEqual([["2026-11-17", 23000], ["2026-11-23", 5000]]);
    // 월~일 공급사: 같은 날짜 판매분 18,000원 · 정산 기간과 다름(걸친 기간 11.16~11.22 · 11.23~11.29)
    expect(neighbor).toMatchObject({ weekStart: "mon", goodsAmount: 18000, payoutAmount: 18000, match: null });
    expect(neighbor.periods.map((period) => [period.period, period.whole])).toEqual([["2026-11-16", false], ["2026-11-23", false]]);
    for (const row of body.rows) expect(row.days.reduce((sum, day) => sum + day.payoutAmount, 0)).toBe(row.payoutAmount);
    expect(body.totals).toMatchObject({ suppliers: 2, goodsAmount: 43000, shippingFee: 3000, payoutAmount: 46000, matched: 1 });
    expect(body.weekStarts).toEqual([{ weekStart: "mon", suppliers: 1, names: [NEIGHBOR] }, { weekStart: "tue", suppliers: 1, names: [SPRING] }]);
    expect(body.cycles).toMatchObject({ weekly: 2, monthly: 0, daily: 0 });

    // 주 정산 표(11.16 묶음)의 봄날 줄과 같은 금액 → 지급 완료하면 기간 조회에도 지급 완료·입금액
    const week = (await json<{ rows: Array<{ supplierName: string; payoutAmount: number }> }>(await fetchWithAuth(app, admin, "/api/baljuora/admin/settlements?kind=weekly&period=2026-11-16"))).data;
    expect(week.rows.find((row) => row.supplierName === SPRING)?.payoutAmount).toBe(spring.payoutAmount);
    expect((await putState(admin, { supplierName: SPRING, kind: "weekly", period: "2026-11-16", status: "paid", paidAmount: 28000, paidOn: "2026-11-24" })).status).toBe(200);
    const after = (await json<RangeBody>(await range(admin, "2026-11-17", "2026-11-23"))).data;
    expect(after.rows.find((row) => row.supplierName === SPRING)?.match).toMatchObject({ status: "paid", paidAmount: 28000 });
    // 조회만 — 기록은 바뀌지 않음(봄날 1건뿐)
    expect((await executeSql("SELECT supplierName, month FROM supplier_settlements")).rows).toHaveLength(1);
  });

  it("월 1일~말일·매일 정산 하루를 고르면 그 정산 기간과 같고, 정산 시작일 전·오늘 뒤는 잘라 계산 · 잘못된 기간 400 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "monthly" });
    await putSettlement(admin, "sup-b", { type: "commission", commissionRate: 10, cycle: "daily" });
    await saleLine("rm-a1", { saleDate: "2026-11-03", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 26000, unitCost: 20000 });
    await saleLine("rm-b1", { saleDate: "2026-11-05", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 12000 });
    await saleLine("rm-b2", { saleDate: "2026-11-06", supplierName: NEIGHBOR, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 1, unitPrice: 8000 });

    const month = (await json<RangeBody>(await range(admin, "2026-11-01", "2026-11-30"))).data;
    expect(month.rangeMonth).toBe("2026-11");
    expect(month.rows.find((row) => row.supplierName === SPRING)).toMatchObject({ cycle: "monthly", goodsAmount: 40000, payoutAmount: 40000, match: { kind: "monthly", period: "2026-11", status: "pending" } });
    // 매일 정산 공급사: 여러 날이면 날짜 수(지급 완료 수)만, 하루를 고르면 그날 정산 기간
    expect((await putState(admin, { supplierName: NEIGHBOR, kind: "daily", period: "2026-11-05", status: "paid", paidAmount: 12000 })).status).toBe(200);
    expect(month.rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ cycle: "daily", payoutAmount: 20000, match: null, periods: [] });
    const again = (await json<RangeBody>(await range(admin, "2026-11-01", "2026-11-30"))).data;
    expect(again.rows.find((row) => row.supplierName === NEIGHBOR)?.daily).toEqual({ days: 2, paid: 1 });
    const oneDay = (await json<RangeBody>(await range(admin, "2026-11-05", "2026-11-05"))).data;
    expect(oneDay.rows.find((row) => row.supplierName === NEIGHBOR)?.match).toMatchObject({ kind: "daily", period: "2026-11-05", status: "paid", paidAmount: 12000 });

    // 정산 시작일(11.1) 전은 빼고 계산, 오늘 뒤는 오늘까지
    const today = seoulDateKey();
    const clamped = (await json<RangeBody>(await range(admin, "2026-10-20", addDays(today, 3)))).data;
    expect(clamped).toMatchObject({ requestedFrom: "2026-10-20", from: "2026-11-01", to: today, clampedStart: true, clampedEnd: true });
    // 판매 줄이 없는 기간은 빈 목록
    expect((await json<RangeBody>(await range(admin, "2026-11-20", "2026-11-21"))).data.rows).toEqual([]);

    for (const [from, to] of [["2026-11-10", "2026-11-09"], ["2026-11-31", "2026-12-01"], ["11/01", "11/30"], ["", "2026-11-30"]]) {
      expect((await range(admin, from, to)).status).toBe(400);
    }
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/settlements/range?from=2026-11-01&to=2026-11-30"))).status).toBe(401);
    const someone = await signUpAndGetToken(app);
    expect((await range(someone.token, "2026-11-01", "2026-11-30")).status).toBe(403);
  });
});
