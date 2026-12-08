// 공급사 센터 주문 현황·판매 현황(2026-12-08 관리자 요청 "최근 7일간 주문 현황 공급사 버전 · 판매 현황 공급사 버전 — 해당 공급사가 공급한 상품의
// 판매 내용만, 마스터는 다 보이게"): 서버가 로그인한 공급사 이름(매입처)으로만 거르는지, 매출처(셀러) 이름·두고푸드 판매가(일반 도매)를 보내지 않는지,
// 운영 홈과 같은 상태 규칙으로 세는지 봅니다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "supplier-orders-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const CATEGORY = "cat-domestic-farm";
const A = "봄날농원(테스트)";
const B = "이웃농장(테스트)";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM supplier_settlements");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'sales_basis', 'sales_sync_state')");
  await executeSql("DELETE FROM supplier_accounts");
  await executeSql("DELETE FROM products WHERE id IN ('p-a1', 'p-a2', 'p-b1')");
  await executeSql("DELETE FROM suppliers WHERE id IN ('sup-a', 'sup-b')");
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-a', ?, 1), ('sup-b', ?, 1)", [A, B]);
  const insert = "INSERT INTO products (id, productCode, name, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder, imageUrl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'domestic', ?, 1, 0, 1, ?, ?)";
  await executeSql(insert, ["p-a1", "TST-A1", "봄날 사과 5kg", A, 20000, 24000, 26500, 39000, "fixed", CATEGORY, 1, "https://img.test/apple.jpg"]);
  await executeSql(insert, ["p-a2", "TST-A2", "봄날 배 7.5kg", A, 30000, 35000, 38000, null, "autonomous", CATEGORY, 2, null]);
  await executeSql(insert, ["p-b1", "TST-B1", "이웃 감귤 3kg", B, 9000, 11000, 12000, null, "autonomous", CATEGORY, 3, null]);
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
}

async function signIn(username: string, password: string) {
  const res = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: JSON.stringify({ username, password })
  }));
  return res.headers.get("set-auth-token");
}

async function supplierToken(admin: string, supplierId = "sup-a", username = "sup") {
  const res = await fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${supplierId}/account`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password: username })
  });
  expect(res.status).toBe(201);
  const token = await signIn(username, username);
  expect(token).toBeTruthy();
  return token!;
}

async function putSettlement(admin: string, supplierId: string, body: unknown) {
  const res = await fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${supplierId}/settlement`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
}

type Line = { saleDate: string; supplierName?: string; productId?: string | null; productName: string; quantity: number; netQuantity?: number; unitPrice: number; unitCost?: number | null; purchaseShippingFee?: number; salesShippingFee?: number; status?: string; sellerName?: string; orderId?: string; orderedAt?: string };

async function saleLine(id: string, values: Line) {
  const net = values.netQuantity ?? values.quantity;
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, orderedAt, status, productId, productName, supplierName, sellerName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, values.orderId ?? `o-${id}`, values.saleDate, values.orderedAt ?? null, values.status ?? "delivered", values.productId ?? null, values.productName, values.supplierName ?? A, values.sellerName ?? "나도건강", values.quantity, net, values.unitPrice, values.unitCost ?? null, values.unitPrice * net, values.salesShippingFee ?? 0, values.purchaseShippingFee ?? 0]
  );
}

type Counts = Record<string, number>;
type SupplierItem = Record<string, unknown> & { productName: string; statusKey: string; quantity: number; netQuantity: number; csQuantity: number; unitPrice: number | null; amount: number | null; shippingFee: number; imageUrl: string | null };

/** 오늘 포함 최근 7일 안 줄: 봄날농원 6줄(배송중 2 · 배송완료 1(일부 반품) · 주문대기 1 · 발주완료 1 · 취소 1) + 이웃농장 3줄(배송중) */
async function seedRecent() {
  const today = seoulDateKey();
  const yesterday = addDays(today, -1);
  await saleLine("a1", { saleDate: today, orderedAt: `${today}T03:00:00.000Z`, status: "shipping", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 26500, unitCost: 20000, purchaseShippingFee: 3000, salesShippingFee: 3500, sellerName: "티젠", orderId: "o-shared" });
  await saleLine("a2", { saleDate: yesterday, orderedAt: `${yesterday}T05:00:00.000Z`, status: "shipping", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 1, unitPrice: 38000, unitCost: null, purchaseShippingFee: 0 });
  await saleLine("a3", { saleDate: yesterday, orderedAt: `${yesterday}T02:00:00.000Z`, status: "delivered", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 3, netQuantity: 2, unitPrice: 26500, unitCost: 20000 });
  await saleLine("a4", { saleDate: today, orderedAt: `${today}T06:00:00.000Z`, status: "pending", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 26500, unitCost: 20000 });
  await saleLine("a5", { saleDate: addDays(today, -2), status: "purchased", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 1, unitPrice: 38000, unitCost: 30000 });
  await saleLine("a6", { saleDate: addDays(today, -3), status: "cancelled", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, netQuantity: 0, unitPrice: 26500, unitCost: 20000 });
  for (const id of ["b1", "b2", "b3"]) {
    await saleLine(id, { saleDate: today, orderedAt: `${today}T04:00:00.000Z`, status: "shipping", supplierName: B, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 5, unitPrice: 12000, unitCost: 9000, sellerName: "티젠", orderId: id === "b1" ? "o-shared" : undefined });
  }
  // 8일 전 줄은 최근 7일이 아님
  await saleLine("a-old", { saleDate: addDays(today, -8), status: "delivered", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 9, unitPrice: 26500 });
  return { today, from: addDays(today, -6) };
}

describe("공급사 최근 7일간 주문 현황", () => {
  it("자기 공급사 줄만 운영 홈과 같은 상태 규칙으로 셉니다(다른 공급사·7일 밖 줄은 없음)", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const { today, from } = await seedRecent();
    const res = await fetchWithAuth(app, token, "/api/supplier/orders/recent");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json<{ from: string; to: string; since: string | null; counts: Counts; syncedAt: string | null; type: string }>(res);
    expect(body.data).toMatchObject({ from, to: today, since: null, type: "commission" });
    // 전체주문 = 취소를 뺀 5줄 · 배송중 2(이웃농장 3줄은 안 셈) · 취소·반품 = 취소 1 + 일부 반품 1
    expect(body.data.counts).toMatchObject({ all: 5, pending: 1, accepted: 0, purchased: 1, preparing: 0, shipping: 2, delivered: 1, cancelled: 1, cs: 2 });
    // 이웃농장 계정은 자기 3줄만
    const other = await supplierToken(admin, "sup-b", "nbfarm");
    const theirs = await json<{ counts: Counts }>(await fetchWithAuth(app, other, "/api/supplier/orders/recent"));
    expect(theirs.data.counts).toMatchObject({ all: 3, shipping: 3, cs: 0 });
    // 관리자 운영 홈 목록은 모든 공급사(매출처·공급사 이름 포함) 그대로
    const adminList = await json<{ counts: Counts; items: Array<{ sellerName: string | null; supplierName: string | null }> }>(await fetchWithAuth(app, admin, `/api/baljuora/admin/sales/orders?status=shipping&from=${from}&to=${today}`));
    expect(adminList.data.counts.shipping).toBe(5);
    expect(adminList.data.items.map((item) => item.supplierName).sort()).toEqual([A, A, B, B, B].sort());
    expect(adminList.data.items.some((item) => item.sellerName === "티젠")).toBe(true);
  });

  it("목록: 판매수수료 = 판매 단가 × 남은 수량 · 배송비 = 공급사 매입 배송비 · 매출처(셀러)·공급사 이름·두고푸드가 받은 배송비는 보내지 않아요 · 상품명으로만 찾아요", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    const { today, from } = await seedRecent();
    const res = await fetchWithAuth(app, token, `/api/supplier/orders?status=shipping&from=${from}&to=${today}&size=20`);
    expect(res.status).toBe(200);
    const body = await json<{ type: string; counts: Counts; total: number; items: SupplierItem[] }>(res);
    expect(body.data.type).toBe("commission");
    expect(body.data.total).toBe(2);
    // 주문 시각 늦은 순
    expect(body.data.items.map((item) => item.productName)).toEqual(["봄날 사과 5kg", "봄날 배 7.5kg"]);
    expect(body.data.items[0]).toMatchObject({ statusKey: "shipping", statusLabel: "배송중", quantity: 2, netQuantity: 2, csQuantity: 0, unitPrice: 26500, amount: 53000, shippingFee: 3000, imageUrl: "https://img.test/apple.jpg" });
    expect(String(body.data.items[0].orderNumber)).toMatch(/^[0-9A-Z]{6}$/);
    for (const item of body.data.items) {
      expect(item).not.toHaveProperty("sellerName");
      expect(item).not.toHaveProperty("supplierName");
      expect(item).not.toHaveProperty("salesShippingFee");
    }
    const text = JSON.stringify(body.data);
    expect(text).not.toContain("티젠");
    expect(text).not.toContain("나도건강");
    expect(text).not.toContain(B);
    // 취소·반품 탭: 취소 줄(주문 수량 전부) + 일부 반품 줄
    const cs = await json<{ items: SupplierItem[] }>(await fetchWithAuth(app, token, `/api/supplier/orders?status=cs&from=${from}&to=${today}`));
    expect(cs.data.items.map((item) => [item.statusKey, item.quantity, item.csQuantity, item.amount])).toEqual(expect.arrayContaining([["cancelled", 1, 1, 0], ["delivered", 3, 1, 53000]]));
    // 매출처 이름으로는 찾지 않고(0건), 상품명으로 찾아요
    const bySeller = await json<{ total: number }>(await fetchWithAuth(app, token, `/api/supplier/orders?status=all&from=${from}&to=${today}&q=${encodeURIComponent("티젠")}`));
    expect(bySeller.data.total).toBe(0);
    const byName = await json<{ total: number; counts: Counts }>(await fetchWithAuth(app, token, `/api/supplier/orders?status=all&from=${from}&to=${today}&q=${encodeURIComponent("배")}`));
    expect(byName.data.total).toBe(2);
    // 공급사 이름을 쿼리로 넘겨도 무시(다른 공급사 줄은 안 보임)
    const sneaky = await json<{ total: number }>(await fetchWithAuth(app, token, `/api/supplier/orders?status=shipping&from=${from}&to=${today}&supplier=${encodeURIComponent(B)}`));
    expect(sneaky.data.total).toBe(2);
    // 잘못된 상태·기간
    expect((await fetchWithAuth(app, token, "/api/supplier/orders?status=nope")).status).toBe(400);
    expect((await fetchWithAuth(app, token, `/api/supplier/orders?from=${today}&to=${from}`)).status).toBe(400);
  });

  it("일반 도매 공급사: 단가·금액 = 공급가(원가) — 주문 매입원가 → 없으면 상품 원가, 두고푸드 판매가는 응답 어디에도 없어요", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "monthly" });
    const { today, from } = await seedRecent();
    const recent = await json<{ type: string }>(await fetchWithAuth(app, token, "/api/supplier/orders/recent"));
    expect(recent.data.type).toBe("wholesale");
    const body = await json<{ type: string; items: SupplierItem[] }>(await fetchWithAuth(app, token, `/api/supplier/orders?status=all&from=${from}&to=${today}`));
    expect(body.data.type).toBe("wholesale");
    const apple = body.data.items.find((item) => item.productName === "봄날 사과 5kg" && item.statusKey === "shipping")!;
    expect(apple).toMatchObject({ unitPrice: 20000, amount: 40000 });
    // 주문에 매입원가가 없는 배 → 상품 원가 30,000원
    const pear = body.data.items.find((item) => item.productName === "봄날 배 7.5kg" && item.statusKey === "shipping")!;
    expect(pear).toMatchObject({ unitPrice: 30000, amount: 30000 });
    const text = JSON.stringify(body.data);
    expect(text).not.toContain("26500");
    expect(text).not.toContain("38000");
    expect(text).not.toContain("53000");
  });

  it("로그인 없음 401 · 공급사 계정이 아니면 403", async () => {
    const admin = await adminToken();
    for (const path of ["/api/supplier/orders/recent", "/api/supplier/orders", "/api/supplier/sales/status"]) {
      expect((await app.fetch(new Request(`http://localhost${path}`))).status).toBe(401);
      expect((await fetchWithAuth(app, admin, path)).status).toBe(403);
    }
  });
});

describe("공급사 판매 현황(주문일 기준)", () => {
  async function seedNovember() {
    await saleLine("n0", { saleDate: "2026-10-31", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 10, unitPrice: 20000, unitCost: 15000 });
    await saleLine("n1", { saleDate: "2026-11-03", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 2, unitPrice: 20000, unitCost: 15000, purchaseShippingFee: 3000 });
    await saleLine("n2", { saleDate: "2026-11-04", productId: "p-a2", productName: "봄날 배 7.5kg", quantity: 1, unitPrice: 30000, unitCost: 22000 });
    await saleLine("n3", { saleDate: "2026-11-05", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 3, netQuantity: 2, unitPrice: 20000, unitCost: 15000 });
    await saleLine("n4", { saleDate: "2026-11-05", productId: "p-a1", productName: "봄날 사과 5kg", quantity: 1, unitPrice: 20000, status: "pending" });
    await saleLine("n5", { saleDate: "2026-11-03", supplierName: B, productId: "p-b1", productName: "이웃 감귤 3kg", quantity: 50, unitPrice: 12000, unitCost: 9000 });
  }

  it("판매수수료: 합계·날짜별·상품별(자기 상품만, 주문대기·정산 시작일 앞 줄은 빼고), 기간은 92일까지", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    await seedNovember();
    const res = await fetchWithAuth(app, token, "/api/supplier/sales/status?from=2026-10-25&to=2026-11-30");
    expect(res.status).toBe(200);
    const body = await json<{
      from: string;
      to: string;
      type: string;
      totals: { saleAmount: number; returnAmount: number; netAmount: number; quantity: number; returnQuantity: number; netQuantity: number; lines: number; orders: number; shippingFee: number; costMissing: number };
      days: Array<{ date: string; netAmount: number; lines: number }>;
      products: Array<{ productName: string; netAmount: number; netQuantity: number; returnQuantity: number; lines: number; imageUrl: string | null }>;
      productCount: number;
    }>(res);
    // 정산 시작일(11-01) 앞 10월 줄은 공급사 화면에 없음
    expect(body.data).toMatchObject({ from: "2026-11-01", to: "2026-11-30", type: "commission" });
    expect(body.data.totals).toMatchObject({ saleAmount: 130000, returnAmount: 20000, netAmount: 110000, quantity: 6, returnQuantity: 1, netQuantity: 5, lines: 3, orders: 3, shippingFee: 3000, costMissing: 0 });
    expect(body.data.days).toHaveLength(30);
    expect(body.data.days.find((day) => day.date === "2026-11-03")).toMatchObject({ netAmount: 40000, lines: 1 });
    expect(body.data.days.find((day) => day.date === "2026-11-05")).toMatchObject({ netAmount: 40000, lines: 1 });
    expect(body.data.products.map((item) => [item.productName, item.netAmount, item.netQuantity, item.returnQuantity, item.lines])).toEqual([["봄날 사과 5kg", 80000, 4, 1, 2], ["봄날 배 7.5kg", 30000, 1, 0, 1]]);
    expect(body.data.products[0].imageUrl).toBe("https://img.test/apple.jpg");
    expect(body.data.productCount).toBe(2);
    expect(JSON.stringify(body.data)).not.toContain("이웃 감귤");
    // 기간 92일 넘음 · 거꾸로
    expect((await fetchWithAuth(app, token, "/api/supplier/sales/status?from=2026-11-01&to=2027-02-15")).status).toBe(400);
    expect((await fetchWithAuth(app, token, "/api/supplier/sales/status?from=2026-11-30&to=2026-11-01")).status).toBe(400);
  });

  it("일반 도매: 금액은 공급가(원가) × 수량 — 두고푸드 판매가 합계는 보내지 않아요", async () => {
    const admin = await adminToken();
    const token = await supplierToken(admin);
    await putSettlement(admin, "sup-a", { type: "wholesale", cycle: "monthly" });
    await seedNovember();
    const body = await json<{ type: string; totals: { saleAmount: number; returnAmount: number; netAmount: number }; products: Array<{ productName: string; saleAmount: number; netAmount: number }> }>(
      await fetchWithAuth(app, token, "/api/supplier/sales/status?from=2026-11-01&to=2026-11-30")
    );
    expect(body.data.type).toBe("wholesale");
    // 원가: 2 × 15,000 + 22,000 + 3 × 15,000 = 97,000 · 반품 15,000 → 82,000
    expect(body.data.totals).toMatchObject({ saleAmount: 97000, returnAmount: 15000, netAmount: 82000 });
    expect(body.data.products.map((item) => [item.productName, item.netAmount])).toEqual([["봄날 사과 5kg", 60000], ["봄날 배 7.5kg", 22000]]);
    const text = JSON.stringify(body.data);
    // 판매수수료였다면 판매 130,000원 · 순 110,000원
    expect(text).not.toContain("130000");
    expect(text).not.toContain("110000");
  });
});
