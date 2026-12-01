// 공급사 정산 '발주' = 발주일(2026-12-01 관리자 요청 "발주일 기준으로 주 정산 맞추는 것도 진행해줘"):
// 발주오라 매입처관리대장은 '발주'를 주문한 때가 아니라 발주한 때(상세내역 '발주일자' · 회계코드)에 적습니다 —
// 예: 11월 1일(일) 주문 → 11월 2일(월) 오전 9시 1분 발주, 11월 5일(목) 발주 → 11월 9일(월) 취소(관리자가 보낸 11월 엑셀과 같은 모양).
// DB센터 정산 장부도 발주 시각(책갈피 1.17.0이 읽은 발주오라 purhcasedAt → purchasedAt, migration 042)으로 셉니다.
// 공급사·상품 이름은 가짜이고 주문자·받는 사람 정보는 없습니다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { purchaseColumnValue, purchaseEntryDate } from "@repo/shared/baljuora-sales";
import { invoiceLineOrderNote } from "@repo/shared/supplier-invoice";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "settlement-purchase-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { resetSalesCsColumnsForTest } = await import("../services/sales-line-columns");

const WEEKLY = "발주주간상회(테스트)";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM supplier_settlements");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'sales_prior_cs') OR key LIKE 'supplier_paid:%'");
  await executeSql("DELETE FROM suppliers WHERE id = 'sup-weekly'");
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-weekly', ?, 1)", [WEEKLY]);
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function call<T>(token: string, path: string, method = "GET", body?: unknown) {
  const res = await fetchWithAuth(app, token, `/api/baljuora${path}`, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ...payload };
}

async function setSettlement(token: string, body: unknown) {
  const res = await fetchWithAuth(app, token, "/api/catalog/admin/suppliers/sup-weekly/settlement", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
}

/** 한국 시각 "2026-11-03 11:43" → ISO(UTC) */
const kst = (value: string) => new Date(`${value.replace(" ", "T")}:00+09:00`).toISOString();

type Line = {
  ordered: string; // 주문 시각(한국)
  purchased?: string | "none" | null; // 발주 시각(한국) · "none" = 아직 발주 전 · null/없음 = 모름(예전 줄)
  status?: string;
  quantity: number;
  cancelAt?: string; // 취소 처리 시각(한국)
};

const UNIT_COST = 10000;
const SHIP = 3000;

async function saleLine(id: string, line: Line) {
  const saleDate = line.ordered.slice(0, 10);
  const purchasedAt = line.purchased === undefined || line.purchased === null ? null : line.purchased === "none" ? "none" : kst(line.purchased);
  const cs = line.cancelAt ? [{ type: "cancel", status: "confirmed", quantity: line.quantity, at: kst(line.cancelAt), confirmedAt: kst(line.cancelAt), supply: 12000 * line.quantity, purchase: UNIT_COST * line.quantity, salesShip: SHIP, salesCollect: null, purchaseShip: SHIP, purchaseCollect: null }] : [];
  const net = line.cancelAt ? 0 : line.quantity;
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, orderedAt, status, productName, supplierName, sellerName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee, csJson, purchasedAt) VALUES (?, ?, ?, ?, ?, ?, ?, '테스트셀러', ?, ?, 12000, ?, ?, ?, ?, ?, ?)",
    [id, `o-${id}`, saleDate, kst(line.ordered), line.status ?? "delivered", `상품 ${id}`, WEEKLY, line.quantity, net, UNIT_COST, 12000 * net, SHIP, SHIP, JSON.stringify(cs), purchasedAt]
  );
}

// 11월 첫째·둘째 주(일반 도매, 원가 10,000원 · 매입 배송비 3,000원)
async function seedWeeks() {
  await saleLine("w1", { ordered: "2026-11-01 20:00", purchased: "2026-11-02 09:01", quantity: 1 }); // 일요일 주문 → 월요일 발주
  await saleLine("w2", { ordered: "2026-10-31 15:00", purchased: "2026-11-02 09:01", quantity: 2 }); // 정산 시작 전 주문 → 11월 발주
  await saleLine("w3", { ordered: "2026-11-05 09:00", purchased: "2026-11-05 09:31", quantity: 1, cancelAt: "2026-11-09 13:10" }); // 목요일 발주 → 다음 주 월요일 취소
  await saleLine("w4", { ordered: "2026-11-07 10:00", purchased: "2026-11-09 09:05", quantity: 2 }); // 토요일 주문 → 다음 주 월요일 발주
  await saleLine("w5", { ordered: "2026-11-08 18:00", purchased: "none", status: "accepted", quantity: 3 }); // 아직 발주 전(주문접수)
  await saleLine("w6", { ordered: "2026-11-04 11:00", purchased: "none", status: "accepted", quantity: 1, cancelAt: "2026-11-04 12:00" }); // 발주 전에 취소
  await saleLine("w7", { ordered: "2026-11-03 10:00", purchased: null, quantity: 1 }); // 발주 시각을 모르는 예전 줄 → 주문일
  await saleLine("w8", { ordered: "2026-11-30 20:00", purchased: "2026-12-01 09:00", quantity: 1 }); // 말일 주문 → 다음 달 1일 발주
}

function rowOf(data: { rows: Array<{ supplierName: string }> }) {
  return data.rows.find((row) => row.supplierName === WEEKLY) as unknown as { goodsAmount: number; shippingFee: number; payoutAmount: number; quantity: number } | undefined;
}

describe("공급사 정산 '발주' = 발주일(발주오라 매입처관리대장 발주일자와 같게)", () => {
  it("공용 규칙: 발주 시각 → 그 날(한국), 아직 발주 전이면 장부에 없음, 모르면 주문일 · 저장 값", () => {
    expect(purchaseEntryDate({ purchasedAt: kst("2026-11-02 09:01"), status: "purchased", saleDate: "2026-11-01" })).toBe("2026-11-02");
    // 한국 시각 자정 직후(UTC로는 전날)도 한국 날짜로
    expect(purchaseEntryDate({ purchasedAt: "2026-11-01T15:30:00.000Z", status: "delivered", saleDate: "2026-11-01" })).toBe("2026-11-02");
    expect(purchaseEntryDate({ purchasedAt: "none", status: "accepted", saleDate: "2026-11-08" })).toBeNull();
    // 발주 시각 칸이 비었는데 상태가 발주 뒤면(드묾) 빼지 않고 주문일로
    expect(purchaseEntryDate({ purchasedAt: "none", status: "shipping", saleDate: "2026-11-08" })).toBe("2026-11-08");
    expect(purchaseEntryDate({ purchasedAt: null, status: "accepted", saleDate: "2026-11-03" })).toBe("2026-11-03");
    // 저장 값: ISO로 맞춤 · 칸은 있는데 비면 none · 칸이 없으면(예전 책갈피) null
    expect(purchaseColumnValue("2026-11-02T09:01:23+09:00", true)).toBe("2026-11-02T00:01:23.000Z");
    expect(purchaseColumnValue(null, true)).toBe("none");
    expect(purchaseColumnValue("", false)).toBeNull();
    expect(purchaseColumnValue("이상한 값", true)).toBe("none");
    expect(invoiceLineOrderNote({ kind: "order", date: "2026-11-02", orderDate: "2026-11-01" })).toBe("11.1 주문");
    expect(invoiceLineOrderNote({ kind: "order", date: "2026-11-02", orderDate: "2026-11-02" })).toBeNull();
    expect(invoiceLineOrderNote({ kind: "cancel", date: "2026-11-09", orderDate: "2026-11-05" })).toBeNull();
  });

  it("주 정산: 일요일 주문은 월요일 발주 주로 · 발주 뒤 다음 주 취소는 두 주에 +/− · 발주 전 줄은 없음 · 예전 줄은 주문일", async () => {
    const admin = await adminToken();
    await setSettlement(admin, { type: "wholesale", cycle: "weekly" });
    await seedWeeks();

    // 10.26 주(11월 1일(일) 판매분): 11월 1일 주문은 11월 2일 발주라 이 주에는 없음(예전 주문일 계산이면 w1이 여기)
    const first = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-10-26");
    expect(first.status).toBe(200);
    expect(rowOf(first.data)).toBeUndefined();

    // 11.2 주: w1(11.1 주문) + w2(10.31 주문 — 정산 시작 전 주문이지만 11월 발주) + w3 발주 + w7(예전 줄, 11.3 주문일)
    const second = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-02");
    const week2 = rowOf(second.data)!;
    expect([week2.goodsAmount, week2.shippingFee, week2.payoutAmount, week2.quantity]).toEqual([50000, 12000, 62000, 5]);

    // 11.9 주: w4(11.7 토요일 주문 → 11.9 발주, 2만 + 배송비) − w3 취소(11.9 처리, 1만 + 배송비 환불) · w5(발주 전)·w6(발주 전 취소)는 없음
    const third = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    const week3 = rowOf(third.data)!;
    expect([week3.goodsAmount, week3.shippingFee, week3.payoutAmount]).toEqual([10000, 0, 10000]);

    // 11.30 주: w8(11.30 주문 → 12.1 발주)
    const last = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-30");
    expect(rowOf(last.data)!.payoutAmount).toBe(13000);

    // 거래명세서(11.2 주): 발주 줄 날짜 = 발주일, 주문일이 다르면 "11.1 주문" · 줄 합계 = 정산 금액
    const invoice = await call<any>(admin, `/admin/settlements/invoice?kind=weekly&period=2026-11-02&supplier=${encodeURIComponent(WEEKLY)}`);
    expect(invoice.status).toBe(200);
    expect(invoice.data.settlement).toMatchObject({ payoutAmount: 62000, matches: true });
    expect(invoice.data.lines.map((line: any) => [line.id, line.kind, line.date, line.orderDate, line.purchasedAt])).toEqual([
      ["w1", "order", "2026-11-02", "2026-11-01", kst("2026-11-02 09:01")],
      ["w2", "order", "2026-11-02", "2026-10-31", kst("2026-11-02 09:01")],
      ["w7", "order", "2026-11-03", "2026-11-03", null],
      ["w3", "order", "2026-11-05", "2026-11-05", kst("2026-11-05 09:31")]
    ]);
    // 엑셀: 판매일시(발주일자) 칸 = 발주 시각, 비고 = "11.1 주문"
    const xlsx = await fetchWithAuth(app, admin, `/api/baljuora/admin/settlements/invoice/file?kind=weekly&period=2026-11-02&supplier=${encodeURIComponent(WEEKLY)}&format=xlsx`);
    expect(xlsx.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await xlsx.arrayBuffer());
    const sheet = workbook.getWorksheet("거래명세서")!;
    expect([sheet.getCell("B12").value, sheet.getCell("G12").value]).toEqual(["2026-11-02 09:01", "11.1 주문"]);
    expect([sheet.getCell("B13").value, sheet.getCell("G13").value]).toEqual(["2026-11-02 09:01", "10.31 주문"]);
    // 발주 시각을 모르는 예전 줄은 주문 시각 · 비고 없음
    expect([sheet.getCell("B14").value, sheet.getCell("G14").value]).toEqual(["2026-11-03 10:00", ""]);
  });

  it("월 정산: 11월 = 11월에 발주한 것(10.31 주문 포함 · 11.30 주문 → 12.1 발주는 12월) · 판매 분석(수익 나눠 보기)은 주문일 그대로", async () => {
    const admin = await adminToken();
    await setSettlement(admin, { type: "wholesale", cycle: "monthly" });
    await seedWeeks();
    const november = await call<any>(admin, "/admin/settlements?kind=monthly&period=2026-11");
    const row = rowOf(november.data)!;
    // w1 1만 + w2 2만 + w3(발주 1만 − 취소 1만) + w4 2만 + w7 1만 = 6만 · 배송비 w1·w2·w4·w7 4건(w3는 취소로 환불)
    expect([row.goodsAmount, row.shippingFee, row.payoutAmount]).toEqual([60000, 12000, 72000]);
    const december = await call<any>(admin, "/admin/settlements?kind=monthly&period=2026-12");
    expect(rowOf(december.data)!.payoutAmount).toBe(13000);

    // 공급사 센터 날짜별 장부도 같은 날(11.2에 w1·w2)
    const created = await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-weekly/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "weekly", password: "weekly" }) });
    expect(created.status).toBe(201);
    const signIn = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ username: "weekly", password: "weekly" }) }));
    const token = signIn.headers.get("set-auth-token")!;
    const res = await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11");
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: any };
    expect(data.totals.payoutAmount).toBe(72000);
    const nov2 = data.days.find((day: any) => day.date === "2026-11-02");
    expect(nov2.saleQuantity).toBe(3);
    expect(data.days.some((day: any) => day.date === "2026-11-01" && day.saleQuantity > 0)).toBe(false);
  });

  it("주문 동기화: 책갈피가 보낸 발주 시각을 저장(ISO · 발주 전 none · 모르면 비움)하고, 다음에 모르는 값이 와도 지우지 않음", async () => {
    const admin = await adminToken();
    const created = await call<{ code: string; job: { id: string } }>(admin, "/admin/jobs", "POST", { type: "sales", months: 2 });
    expect(created.status).toBe(200);
    const start = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
    const plan = ((await start.json()) as { data: { plan: { purchases?: boolean } } }).data.plan;
    // 서버 계획: 발주일 기준으로도 한 번 더 읽음(기간 앞 주문 · 기간 안 발주)
    expect(plan.purchases).toBe(true);
    const base = { orderId: "o-x", status: "delivered", productId: "bj-x", productName: "사과 5kg", supplierName: WEEKLY, sellerName: "그린마켓", quantity: 1, netQuantity: 1, supplyPrice: 12000, purchaseCost: 10000, salesShippingFee: 3000, purchaseShippingFee: 3000, cs: [] };
    const post = async (body: Record<string, unknown>) => {
      const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
      expect(res.status).toBe(200);
    };
    await post({ final: false, salesLines: [
      { ...base, id: "p1", orderedAt: "2026-11-01T11:00:00.000Z", purchasedAt: "2026-11-02T09:01:23+09:00", purchaseKnown: true },
      { ...base, id: "p2", orderedAt: "2026-11-08T09:00:00.000Z", status: "accepted", purchasedAt: null, purchaseKnown: true },
      { ...base, id: "p3", orderedAt: "2026-11-03T01:00:00.000Z" }
    ] });
    const rows = await executeSql("SELECT id, purchasedAt FROM baljuora_sales_lines WHERE id IN ('p1', 'p2', 'p3') ORDER BY id");
    expect(rows.rows.map((row: any) => [row.id, row.purchasedAt])).toEqual([["p1", "2026-11-02T00:01:23.000Z"], ["p2", "none"], ["p3", null]]);
    // 같은 줄을 발주 시각 없이(예전 책갈피처럼) 다시 받아도 저장된 발주 시각은 그대로, 발주 전이던 줄이 발주되면 바뀜
    await post({ final: false, salesLines: [
      { ...base, id: "p1", orderedAt: "2026-11-01T11:00:00.000Z" },
      { ...base, id: "p2", orderedAt: "2026-11-08T09:00:00.000Z", status: "purchased", purchasedAt: "2026-11-09T00:05:00.000Z", purchaseKnown: true }
    ] });
    const again = await executeSql("SELECT id, purchasedAt, status FROM baljuora_sales_lines WHERE id IN ('p1', 'p2') ORDER BY id");
    expect(again.rows.map((row: any) => [row.id, row.purchasedAt, row.status])).toEqual([["p1", "2026-11-02T00:01:23.000Z", "delivered"], ["p2", "2026-11-09T00:05:00.000Z", "purchased"]]);
  });

  it("042 칸이 없는 DB(운영 배포 전 미리보기): 판매 줄은 발주 시각 없이 저장되고 공급사 정산은 예전처럼 주문일로 셈", async () => {
    const admin = await adminToken();
    await setSettlement(admin, { type: "wholesale", cycle: "weekly" });
    await executeSql("ALTER TABLE baljuora_sales_lines DROP COLUMN purchasedAt");
    resetSalesCsColumnsForTest();
    try {
      const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 2 });
      const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify({ final: false, salesLines: [
        { id: "q1", orderId: "o-q1", orderedAt: "2026-11-01T11:00:00.000Z", status: "delivered", productId: "bj-q", productName: "배 5kg", supplierName: WEEKLY, sellerName: "그린마켓", quantity: 1, netQuantity: 1, supplyPrice: 12000, purchaseCost: 10000, salesShippingFee: 3000, purchaseShippingFee: 3000, cs: [], purchasedAt: "2026-11-02T00:01:00.000Z", purchaseKnown: true }
      ] }) }));
      expect(res.status).toBe(200);
      const stored = await executeSql("SELECT id, saleDate FROM baljuora_sales_lines WHERE id = 'q1'");
      expect(stored.rows.map((row: any) => [row.id, row.saleDate])).toEqual([["q1", "2026-11-01"]]);
      // 발주 시각을 저장하지 못했으니 11월 1일(주문일)이 든 10.26 주로
      const week = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-10-26");
      expect(rowOf(week.data)!.payoutAmount).toBe(13000);
    } finally {
      await executeSql("ALTER TABLE baljuora_sales_lines ADD COLUMN purchasedAt TEXT");
      resetSalesCsColumnsForTest();
    }
  });
});
