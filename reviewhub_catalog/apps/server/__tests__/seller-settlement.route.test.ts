// 세금계산서 점검(2026-12-11 관리자 요청 "내가 DB센터에서 세금계산서를 발행하니, 잘못 계산되면 세금으로 손해 — 10월부터 발주오라와 금액이 같은지
// 다시 확인"): ① 주문 동기화가 부가세 신고 기간 첫날(2026-10 앞은 아님)부터 늘 다시 읽음 ② 책갈피 1.23.0이 읽은 발주오라 매출처 정산(매출처관리대장
// 달 합계)을 저장하고 세금계산서 화면에서 매출처마다 견줌(달을 넘긴 취소·반품 · 매출전표 · 주문대기 · 숫자가 다른 매출처) ③ 부분 환불은 발주오라 환불 금액 그대로.
// 발주오라는 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라·바로빌·국세청에 접속하지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { taxSaleGoodsAmount } from "@repo/shared/baljuora-sales";
import { sellerCheckReasonText, sellerSettlementMonths, sellerSettlementTotal, taxSyncStart, type SellerCheckView } from "@repo/shared/seller-settlement";
import { nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "seller-settlement-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { setTaxSyncStartForTest } = await import("../services/baljuora-sync");
const records = await import("../services/tax-invoice-records");

const SUPPLIER = { businessNumber: "111-22-33333", branchNumber: "", companyName: "두고푸드", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };
const today = seoulDateKey();
const thisMonth = today.slice(0, 7);
const lastMonth = nextMonthKey(thisMonth, -1);
const at = (date: string, hour = 3) => `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`;

function buyer(id: string, companyName: string, representativeName: string | null = "대표") {
  return { id, companyName, representativeName, businessNumber: `${id.length}234567890`.slice(0, 10), businessType: "도소매", businessCategory: "식품", email: `${id}@example.com`, phone: null, managerName: null, zipCode: null, address: "서울시", addressDetail: null, groupId: null, groupName: null, status: "ACTIVE", orderAcceptType: null, username: null, lastLoginAt: null, joinedAt: null };
}
const BUYERS = [buyer("s-green", "그린마켓"), buyer("s-health", "건강상회"), buyer("s-sea", "해변상점", null), buyer("s-same", "바른식당"), buyer("s-wait", "대기상점")];

function line(id: string, partial: Record<string, unknown>) {
  return { id, orderId: `o-${id}`, orderedAt: at(`${lastMonth}-05`), status: "delivered", orderStatus: "delivered", productId: "bj-apple", productCode: null, productName: "사과 5kg", supplierId: "bj-sup-1", supplierName: "봄날농원", sellerId: "s-green", sellerName: "그린마켓", quantity: 2, netQuantity: 2, supplyPrice: 26000, purchaseCost: 20000, salesShippingFee: 0, purchaseShippingFee: 0, cs: [], ...partial };
}
const returnCs = (date: string, quantity: number, supply: number, salesShip = 0, salesCollect = 0) => ({ type: "return", status: "confirmed", quantity, at: at(date, 1), confirmedAt: at(date, 2), supply, purchase: null, salesShip, salesCollect, purchaseShip: 0, purchaseCollect: 0 });

const LINES = [
  // 그린마켓: 지난달 사과 52,000 + 배송비 3,000 · 지난달 배 38,000(이번 달 1일 반품) · 이번 달 사과 26,000
  line("g-1", { salesShippingFee: 3000 }),
  line("g-2", { orderedAt: at(`${lastMonth}-20`), productId: "bj-pear", productName: "배 7kg", supplyPrice: 38000, purchaseCost: 30000, quantity: 1, netQuantity: 0, cs: [returnCs(`${thisMonth}-01`, 1, 38000)] }),
  line("g-3", { orderedAt: at(`${thisMonth}-01`), quantity: 1, netQuantity: 1 }),
  // 건강상회: 지난달 홍삼정 33,000 + 배송비 3,000(발주오라에는 매출전표 −13,800원이 더 있음)
  line("h-1", { orderedAt: at(`${lastMonth}-10`), productId: "bj-ginseng", productName: "홍삼정", supplyPrice: 33000, purchaseCost: 25000, quantity: 1, netQuantity: 1, salesShippingFee: 3000, sellerId: "s-health", sellerName: "건강상회", supplierName: "바다상회" }),
  // 해변상점: DB센터는 33,000인데 발주오라는 66,000(DB센터에 줄 하나가 빠진 경우)
  line("sea-1", { orderedAt: at(`${lastMonth}-12`), productId: "bj-ginseng", productName: "홍삼정", supplyPrice: 33000, purchaseCost: 25000, quantity: 1, netQuantity: 1, sellerId: "s-sea", sellerName: "해변상점", supplierName: "바다상회" }),
  // 바른식당: 발주오라와 같음
  line("same-1", { orderedAt: at(`${lastMonth}-15`), quantity: 1, netQuantity: 1, sellerId: "s-same", sellerName: "바른식당" }),
  // 대기상점: 배송 완료 10,000 + 주문대기 20,000(발주오라 매출처 정산은 주문대기도 셈)
  line("w-1", { orderedAt: at(`${lastMonth}-16`), productId: "bj-kale", productName: "케일", supplyPrice: 10000, quantity: 1, netQuantity: 1, sellerId: "s-wait", sellerName: "대기상점" }),
  line("w-2", { orderedAt: at(`${lastMonth}-17`), productId: "bj-kale", productName: "케일", supplyPrice: 20000, quantity: 1, netQuantity: 1, status: "pending", orderStatus: "pending", sellerId: "s-wait", sellerName: "대기상점" })
];

const row = (id: string, name: string, sales: number | null, cs: number | null, voucher: number | null, total: number | null) => ({ id, name, businessNumber: null, sales, cs, voucher, total, payment: 0 });
const LAST_ROWS = [
  row("s-green", "그린마켓", 93000, 0, 0, 93000),
  row("s-health", "건강상회", 36000, 0, -13800, 22200),
  row("s-sea", "해변상점", 66000, 0, 0, 66000),
  row("s-new", "새매장", 10000, 0, 0, 10000),
  row("s-same", "바른식당", 26000, 0, 0, 26000),
  row("s-wait", "대기상점", 30000, 0, 0, 30000)
];
const THIS_ROWS = [row("s-green", "그린마켓", 26000, -38000, 0, -12000)];
const FIELDS = ["underlyingBond", "salesAmount", "csAmount", "voucherAmount", "salesTotal", "totalPaymentAmount", "outstandingBond", "id", "status", "businessNumber", "companyName"];

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  records.resetTaxInvoiceRecordsForTest();
  setTaxSyncStartForTest("2026-10-01");
  for (const table of ["baljuora_sales_lines", "baljuora_buyers", "supplier_settlements", "supplier_sales", "external_product_links", "baljuora_sync_jobs", "baljuora_sync_store", "tax_invoice_records"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM suppliers WHERE id IN ('sup-spring', 'sup-sea')");
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-spring', '봄날농원', 1), ('sup-sea', '바다상회', 1)");
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function call<T>(admin: string, path: string, method = "GET", body?: unknown) {
  const res = await fetchWithAuth(app, admin, `/api/baljuora${path}`, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

type Plan = { type: string; start: string; end: string; sellerSettlement?: { months: string[] } };

async function startSales(admin: string) {
  const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 1 });
  expect(created.ok, created.message).toBe(true);
  const code = created.data.code;
  const got = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}`, { headers: { origin: "https://console.baljuora.com" } }));
  const plan = ((await got.json()) as { data: { plan: Plan } }).data.plan;
  const post = async (body: unknown) => {
    const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
    expect(res.status).toBe(200);
  };
  return { plan, post };
}

async function syncWith(admin: string, settlement: unknown[], lines: unknown[] = LINES) {
  const { plan, post } = await startSales(admin);
  await post({ final: false, buyers: BUYERS });
  await post({ final: false, productTax: { "bj-apple": false, "bj-pear": false, "bj-kale": false, "bj-ginseng": true } });
  await post({ final: false, salesLines: lines });
  for (const batch of settlement) await post({ final: false, sellerSettlement: [batch] });
  await post({ final: true, salesDone: { complete: true } });
  return plan;
}

const monthBatch = (month: string, rows: unknown[], extra: Record<string, unknown> = {}) => ({ month, from: `${month}-01`, to: `${month}-28`, complete: true, error: null, rows, fields: FIELDS, ...extra });

describe("세금계산서 동기화 기간 · 발주오라 매출처 정산 공용 규칙", () => {
  it("주문 동기화는 지금 부가세 신고 기간 첫날부터(1월·7월 25일까지는 지난 기간) — 2026년 10월 앞은 읽지 않음", () => {
    expect(taxSyncStart("2026-12-11")).toBe("2026-10-01");
    expect(taxSyncStart("2026-10-15")).toBe("2026-10-01");
    expect(taxSyncStart("2027-01-25")).toBe("2026-10-01");
    expect(taxSyncStart("2027-01-26")).toBe("2027-01-01");
    expect(taxSyncStart("2027-07-25")).toBe("2027-01-01");
    expect(taxSyncStart("2027-07-26")).toBe("2027-07-01");
    expect(taxSyncStart("2028-01-10")).toBe("2027-07-01");
    expect(sellerSettlementMonths("2026-10-01", "2026-12-11")).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(sellerSettlementMonths("2026-08-01", "2026-10-05")).toEqual(["2026-10"]);
    expect(sellerSettlementMonths("2026-10-01", "2028-03-01")).toHaveLength(12);
  });

  it("발주오라 합계 칸이 없으면 판매 − 취소·반품(부호와 상관없이) + 전표 · 부분 환불은 발주오라 환불 금액 그대로", () => {
    expect(sellerSettlementTotal({ sales: 93000, cs: 0, voucher: 0, total: 93000 })).toBe(93000);
    expect(sellerSettlementTotal({ sales: 26000, cs: -38000, voucher: null, total: null })).toBe(-12000);
    expect(sellerSettlementTotal({ sales: 26000, cs: 38000, voucher: -1000, total: null })).toBe(-13000);
    expect(sellerSettlementTotal({ sales: null, cs: null, voucher: null, total: null })).toBeNull();
    // 사과 2개 52,000원 중 5,000원만 부분 환불(수량은 그대로) → 47,000원 · 요청을 모르는 예전 줄은 저장된 금액
    expect(taxSaleGoodsAmount({ unitPrice: 26000, quantity: 2, amount: 52000, csSalesAmount: 5000, csSalesShipping: 0 })).toBe(47000);
    expect(taxSaleGoodsAmount({ unitPrice: 26000, quantity: 2, amount: 26000, csSalesAmount: null })).toBe(26000);
    expect(taxSaleGoodsAmount({ unitPrice: 33000, quantity: 1, amount: 0, csSalesAmount: 36500, csSalesShipping: 3500 })).toBe(0);
    expect(sellerCheckReasonText({ kind: "csLater", amount: 38000, count: 1, samples: [] }, "2026-11")).toContain("11월 주문을 다음 달 뒤에 취소·반품 1건 38,000원");
    expect(sellerCheckReasonText({ kind: "voucher", amount: -13800 }, "2026-11")).toContain("발주오라 매출전표 -13,800원");
  });
});

describe("주문 동기화 기간 · 발주오라 매출처 정산과 비교(API)", () => {
  it("실제 규칙: 판매 개월 수가 1이어도 부가세 신고 기간 첫날부터 읽고, 그 달마다 발주오라 매출처 정산을 읽으라고 알려 줌", async () => {
    setTaxSyncStartForTest(null);
    const admin = await adminToken();
    const { plan } = await startSales(admin);
    const expectedStart = taxSyncStart(today) < `${thisMonth}-01` ? taxSyncStart(today) : `${thisMonth}-01`;
    expect(plan).toMatchObject({ type: "sales", start: expectedStart, end: today });
    expect(plan.sellerSettlement?.months).toEqual(sellerSettlementMonths(expectedStart, today));
  });

  it("매출처마다 발주오라 합계 · DB센터 판매 줄(처리한 달 방식) · 세금계산서를 견주고 차이 까닭(달 넘긴 반품·전표·주문대기)과 숫자가 다른 매출처를 알려 줌", async () => {
    const admin = await adminToken();
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });
    const plan = await syncWith(admin, [monthBatch(lastMonth, LAST_ROWS), monthBatch(thisMonth, THIS_ROWS)]);
    expect(plan.sellerSettlement?.months).toEqual(expect.arrayContaining([lastMonth, thisMonth]));

    const check = await call<SellerCheckView>(admin, `/admin/tax-invoices/baljuora-check?month=${lastMonth}`);
    expect(check.status, check.message).toBe(200);
    expect(check.data).toMatchObject({ month: lastMonth, complete: true, fieldsOk: true, error: null, syncCovers: true });
    expect(check.data.readAt).toBeTruthy();
    const byName = new Map(check.data.rows.map((item) => [item.name, item]));
    // 순서: 확인 필요 → 발주오라에만 → 까닭 확인(차이 큰 순) → 같음
    expect(check.data.rows.map((item) => [item.name, item.status])).toEqual([
      ["해변상점", "differs"],
      ["새매장", "onlyBaljuora"],
      ["그린마켓", "explained"],
      ["대기상점", "explained"],
      ["건강상회", "explained"],
      ["바른식당", "same"]
    ]);
    // 그린마켓: 발주오라 93,000(배는 이번 달에 반품으로 빠짐) · DB센터 세금계산서 55,000(배를 지난달 주문에서 뺌) · 차이 38,000 = 달 넘긴 반품
    expect(byName.get("그린마켓")).toMatchObject({ ledger: 93000, invoice: 55000, diff: 38000, dataMatch: true, baljuora: { total: 93000 } });
    expect(byName.get("그린마켓")!.reasons).toEqual([{ kind: "csLater", amount: 38000, count: 1, samples: [{ orderDate: `${lastMonth}-20`, csDate: `${thisMonth}-01`, productName: "배 7kg", amount: 38000, type: "return" }] }]);
    // 건강상회: 발주오라 매출전표 −13,800원(DB센터에 없음) — 판매 줄은 같음
    expect(byName.get("건강상회")).toMatchObject({ ledger: 36000, invoice: 36000, diff: -13800, dataMatch: true, reasons: [{ kind: "voucher", amount: -13800 }] });
    // 대기상점: 주문대기 20,000원은 발주오라만 셈
    expect(byName.get("대기상점")).toMatchObject({ ledger: 10000, invoice: 10000, diff: 20000, dataMatch: true, reasons: [{ kind: "pending", amount: 20000, count: 1 }] });
    // 해변상점: 판매 줄이 다름(대표자 성명이 없어 세금계산서에서 빠진 매출처도 금액은 셈)
    expect(byName.get("해변상점")).toMatchObject({ ledger: 33000, invoice: 33000, diff: 33000, dataMatch: false });
    expect(byName.get("새매장")).toMatchObject({ ledger: 0, invoice: 0, diff: 10000, dataMatch: false, baljuora: { total: 10000 } });
    expect(byName.get("바른식당")).toMatchObject({ ledger: 26000, invoice: 26000, diff: 0, dataMatch: true, reasons: [] });
    expect(check.data.totals).toEqual({ baljuora: 247200, ledger: 198000, invoice: 160000, voucher: -13800, buyers: 6, same: 1, explained: 3, differs: 2 });

    // 이번 달: 그린마켓 발주오라 −12,000(이번 달 주문 26,000 − 앞 달 주문 반품 38,000) · 세금계산서 26,000 · 앞 달 주문의 이번 달 반품
    const now = await call<SellerCheckView>(admin, `/admin/tax-invoices/baljuora-check?month=${thisMonth}`);
    expect(now.data.rows).toEqual([expect.objectContaining({ name: "그린마켓", status: "explained", ledger: -12000, invoice: 26000, diff: -38000, dataMatch: true, reasons: [expect.objectContaining({ kind: "csEarlier", amount: 38000, count: 1 })] })]);
  });

  it("발주오라 숫자를 아직 못 읽은 달은 DB센터 판매 줄로만 견주고(상태 읽기 전) · 못 읽은 달은 예전 숫자를 두고 까닭만 적음 · 계획에 없는 달은 받지 않음", async () => {
    const admin = await adminToken();
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });
    await syncWith(admin, [monthBatch("2020-01", LAST_ROWS)]);
    const before = await call<SellerCheckView>(admin, `/admin/tax-invoices/baljuora-check?month=${lastMonth}`);
    expect(before.data).toMatchObject({ readAt: null, complete: false, fieldsOk: false });
    expect(before.data.rows.find((item) => item.name === "그린마켓")).toMatchObject({ status: "explained", diff: 38000, dataMatch: null, baljuora: null });
    expect(before.data.rows.find((item) => item.name === "바른식당")).toMatchObject({ status: "same", dataMatch: null });
    expect((await call<SellerCheckView>(admin, "/admin/tax-invoices/baljuora-check?month=2020-01")).data.readAt).toBeNull();

    // 한 번 읽은 뒤 다음 동기화에서 그 달을 못 읽으면 예전 숫자를 그대로 두고 까닭을 붙임
    await syncWith(admin, [monthBatch(lastMonth, LAST_ROWS)]);
    await syncWith(admin, [{ month: lastMonth, from: `${lastMonth}-01`, to: `${lastMonth}-28`, complete: false, error: "발주오라 응답 500", rows: [], fields: [] }]);
    const kept = await call<SellerCheckView>(admin, `/admin/tax-invoices/baljuora-check?month=${lastMonth}`);
    expect(kept.data.complete).toBe(true);
    expect(kept.data.error).toContain("발주오라 응답 500");
  });

  it("금액 칸을 못 읽거나(칸 이름이 다름) 두 달이 똑같은 숫자(기간 조건이 안 먹음)면 비교를 쉼 · 로그인 없음 401 · 잘못된 달 400", async () => {
    const admin = await adminToken();
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });
    await syncWith(admin, [monthBatch(lastMonth, LAST_ROWS.map((item) => ({ ...item, sales: null, cs: null, voucher: null, total: null })))]);
    const blind = await call<SellerCheckView>(admin, `/admin/tax-invoices/baljuora-check?month=${lastMonth}`);
    expect(blind.data).toMatchObject({ complete: true, fieldsOk: false });
    expect(blind.data.rows.every((item) => item.dataMatch === null && item.status !== "differs")).toBe(true);

    await syncWith(admin, [monthBatch(lastMonth, LAST_ROWS), monthBatch(thisMonth, LAST_ROWS)]);
    const same = await call<SellerCheckView>(admin, `/admin/tax-invoices/baljuora-check?month=${thisMonth}`);
    expect(same.data.error).toContain("기간 조건");
    expect(same.data.rows.every((item) => item.status !== "differs")).toBe(true);

    const anonymous = await app.fetch(new Request(`http://localhost/api/baljuora/admin/tax-invoices/baljuora-check?month=${lastMonth}`));
    expect(anonymous.status).toBe(401);
    expect((await call(admin, "/admin/tax-invoices/baljuora-check?month=2026-13")).status).toBe(400);
  });

  it("부분 환불(수량은 그대로 · 발주오라 환불 5,000원)은 세금계산서에서 발주오라 금액 그대로 빼고, 매출처 정산 비교도 같음", async () => {
    const admin = await adminToken();
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });
    const partial = line("p-1", { sellerId: "s-same", sellerName: "바른식당", cs: [returnCs(`${lastMonth}-06`, 0, 5000)] });
    await syncWith(admin, [monthBatch(lastMonth, [row("s-same", "바른식당", 52000, -5000, 0, 47000)])], [partial]);
    const view = await call<{ items: Array<{ partnerKey: string; total: number }> }>(admin, `/admin/tax-invoices/month?side=sales&month=${lastMonth}`);
    expect(view.status, view.message).toBe(200);
    expect(view.data.items.find((item) => item.partnerKey === "s-same")).toMatchObject({ total: 47000 });
    const check = await call<SellerCheckView>(admin, `/admin/tax-invoices/baljuora-check?month=${lastMonth}`);
    expect(check.data.rows).toEqual([expect.objectContaining({ name: "바른식당", status: "same", ledger: 47000, invoice: 47000, diff: 0, dataMatch: true })]);
  });
});
