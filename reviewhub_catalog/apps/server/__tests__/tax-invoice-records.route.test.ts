// 세금계산서 메뉴(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 — 위에 매출처·매입처, 버튼을 누르면 발행, 기록이 보이고,
// 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에", migration 044 tax_invoice_records).
// 발주오라 쪽은 책갈피가 보내는 결과 JSON으로 흉내 냅니다(실제 발주오라·홈택스·국세청에 접속하지 않음 — 발행은 기록 + 홈택스 엑셀까지).
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "tax-invoice-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const records = await import("../services/tax-invoice-records");
const deployTask = await import("../services/tax-invoice-deploy-task");

const SUPPLIER = { businessNumber: "111-22-33333", branchNumber: "", companyName: "두고푸드", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };
const today = seoulDateKey();
const month = today.slice(0, 7);
const at = (date: string, hour = 3) => `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`;

const BUYERS = [
  { id: "s-green", companyName: "그린마켓", representativeName: "김대표", businessNumber: "123-45-67890", businessType: "도소매", businessCategory: "농산물", email: "green@example.com", phone: null, managerName: null, zipCode: null, address: "서울시 강남구 1", addressDetail: null, groupId: null, groupName: null, status: "ACTIVE", orderAcceptType: null, username: null, lastLoginAt: null, joinedAt: null },
  { id: "s-sea", companyName: "해변상점", representativeName: null, businessNumber: "2223344445", businessType: null, businessCategory: null, email: null, phone: null, managerName: null, zipCode: null, address: "부산시", addressDetail: null, groupId: null, groupName: null, status: "ACTIVE", orderAcceptType: null, username: null, lastLoginAt: null, joinedAt: null },
  { id: "s-health", companyName: "건강상회", representativeName: "이대표", businessNumber: "3334455556", businessType: null, businessCategory: null, email: null, phone: null, managerName: null, zipCode: null, address: "대전시", addressDetail: null, groupId: null, groupName: null, status: "ACTIVE", orderAcceptType: null, username: null, lastLoginAt: null, joinedAt: null }
];

function line(id: string, partial: Record<string, unknown>) {
  return { id, orderId: `o-${id}`, orderedAt: at(`${month}-01`), status: "delivered", productId: "bj-apple", productCode: null, productName: "사과 5kg", supplierId: "bj-sup-1", supplierName: "봄날농원", sellerId: "s-green", sellerName: "그린마켓", quantity: 2, netQuantity: 2, supplyPrice: 26000, purchaseCost: 20000, salesShippingFee: 0, purchaseShippingFee: 0, ...partial };
}

const LINES = [
  // 그린마켓: 면세(사과·배) · 건강상회: 과세(홍삼정) · 해변상점: 과세지만 대표자 성명이 없어 빠짐
  line("t-1", {}),
  line("t-2", { productId: "bj-pear", productName: "배 7kg", supplyPrice: 38000, purchaseCost: 30000, quantity: 1, netQuantity: 1 }),
  line("t-3", { productId: "bj-ginseng", productName: "홍삼정", supplyPrice: 33000, purchaseCost: 25000, quantity: 1, netQuantity: 1, sellerId: "s-health", sellerName: "건강상회", supplierName: "바다상회" }),
  line("t-4", { productId: "bj-ginseng", productName: "홍삼정", supplyPrice: 33000, purchaseCost: 25000, quantity: 1, netQuantity: 1, sellerId: "s-sea", sellerName: "해변상점", supplierName: "바다상회" })
];

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  records.resetTaxInvoiceRecordsForTest();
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

async function syncSales(admin: string) {
  const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 1 });
  expect(created.ok, created.message).toBe(true);
  const post = (body: unknown) => app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
  await post({ final: false, buyers: BUYERS });
  await post({ final: false, productTax: { "bj-apple": false, "bj-pear": false, "bj-ginseng": true } });
  await post({ final: false, salesLines: LINES });
  await post({ final: true, salesDone: { complete: true } });
}

async function readRows(res: Response, columns: number) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await res.arrayBuffer());
  const sheet = workbook.worksheets[0]!;
  const rows: unknown[][] = [];
  for (let index = 7; sheet.getRow(index).getCell(1).value; index += 1) rows.push(Array.from({ length: columns }, (_, column) => sheet.getRow(index).getCell(column + 1).value));
  return rows;
}

type MonthView = {
  ready: boolean;
  items: Array<{ kind: string; partnerName: string; total: number; status: string | null; recordId: string | null; issuedAt: string | null; paid: boolean | null; receiptType: string }>;
  skipped: Array<{ partnerName: string; reasons: string[] }>;
  pending: number;
  batches: Array<{ id: string; files: Array<{ kind: string; part: number; count: number }> }>;
};

describe("세금계산서 메뉴", () => {
  it("매출처: 원클릭 발행 → 기록 + 홈택스 엑셀(과세·면세), 다시 눌러도 겹치지 않고, 발행 완료 표시 뒤에는 건너뜀", async () => {
    const admin = await adminToken();
    await syncSales(admin);
    // 공급자(두고푸드) 정보가 없으면 발행하지 않음
    const blocked = await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month });
    expect(blocked.status).toBe(400);
    expect(blocked.message).toContain("공급자(두고푸드) 정보");
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });

    const before = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    expect(before.status).toBe(200);
    expect(before.data.ready).toBe(true);
    expect(before.data.items.map((item) => [item.kind, item.partnerName, item.status])).toEqual([["taxable", "건강상회", null], ["exempt", "그린마켓", null]]);
    expect(before.data.items.find((item) => item.partnerName === "그린마켓")?.total).toBe(26000 * 2 + 38000);
    expect(before.data.skipped.map((skip) => skip.partnerName)).toEqual(["해변상점"]);
    expect(before.data.pending).toBe(2);

    // 원클릭 발행
    const issued = await call<{ batch: { id: string; count: number; kinds: Record<string, number>; files: Array<{ kind: string; part: number; count: number }> }; alreadyIssued: string[]; skipped: unknown[] }>(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month });
    expect(issued.status).toBe(200);
    expect(issued.data.batch).toMatchObject({ count: 2, kinds: { taxable: 1, exempt: 1, commission: 0 } });
    expect(issued.data.batch.files).toEqual([{ kind: "taxable", part: 1, parts: 1, count: 1 }, { kind: "exempt", part: 1, parts: 1, count: 1 }]);
    expect(issued.data.skipped).toHaveLength(1);

    // 엑셀: 홈택스 양식 그대로(세금계산서 01 · 계산서 05), 기록한 내용으로
    const file = (kind: string) => fetchWithAuth(app, admin, `/api/baljuora/admin/tax-invoices/file?batch=${issued.data.batch.id}&kind=${kind}&part=1`);
    const exemptFile = await file("exempt");
    expect(exemptFile.status).toBe(200);
    expect(decodeURIComponent(exemptFile.headers.get("Content-Disposition") ?? "")).toContain(`홈택스_계산서_면세_${month}.xlsx`);
    const exemptRows = await readRows(exemptFile, 54);
    expect(exemptRows).toHaveLength(1);
    expect(exemptRows[0]!.slice(0, 3)).toEqual(["05", expect.stringMatching(new RegExp(`^${month.replace("-", "")}\\d{2}$`)), "1112233333"]);
    expect(exemptRows[0]![10]).toBe("1234567890");
    const taxableRows = await readRows(await file("taxable"), 59);
    expect(taxableRows[0]![0]).toBe("01");
    expect(taxableRows[0]![12]).toBe("건강상회");
    expect((await file("commission")).status).toBe(404);

    // 기록: 홈택스 올리기 전 · 엑셀 묶음
    const recorded = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    expect(recorded.data.items.every((item) => item.status === "prepared" && item.recordId)).toBe(true);
    expect(recorded.data.batches[0]).toMatchObject({ id: issued.data.batch.id });

    // 다시 눌러도 같은 거래처는 고쳐 쓰고 늘지 않음
    const again = await call<{ batch: { id: string; count: number } }>(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month });
    expect(again.data.batch.count).toBe(2);
    expect(again.data.batch.id).not.toBe(issued.data.batch.id);
    expect(Number(((await executeSql("SELECT count(*) AS n FROM tax_invoice_records")).rows[0] as { n: number }).n)).toBe(2);

    // 홈택스에 올려 발행 → 발행 완료로 표시(오늘 날짜)
    const ids = recorded.data.items.map((item) => item.recordId as string);
    const marked = await call<{ updated: number; issuedAt: string }>(admin, "/admin/tax-invoices/status", "POST", { ids, status: "issued" });
    expect(marked.data).toMatchObject({ updated: 2, issuedAt: today });
    const done = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    expect(done.data.items.map((item) => [item.status, item.issuedAt])).toEqual([["issued", today], ["issued", today]]);
    expect(done.data.pending).toBe(0);
    const nothing = await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month });
    expect(nothing.status).toBe(409);
    expect(nothing.message).toContain("모두 발행 완료");

    // 기록 목록: 기간·검색·상태
    type List = { ready: boolean; total: number; totals: { count: number; issued: number; total: number }; items: Array<{ partnerName: string; status: string }>; months: Array<{ month: string; sales: { taxable: { count: number; issued: number }; exempt: { count: number; total: number } }; purchase: { commission: { count: number } } }> };
    const list = await call<List>(admin, `/admin/tax-invoices?from=${nextMonthKey(month, -2)}&to=${month}`);
    expect(list.data).toMatchObject({ ready: true, total: 2, totals: { count: 2, issued: 2 } });
    expect(list.data.months.map((row) => row.month)).toEqual([month, nextMonthKey(month, -1), nextMonthKey(month, -2)]);
    expect(list.data.months[0]).toMatchObject({ sales: { taxable: { count: 1, issued: 1 }, exempt: { count: 1, total: 90000 } }, purchase: { commission: { count: 0 } } });
    expect((await call<List>(admin, `/admin/tax-invoices?from=${month}&to=${month}&q=${encodeURIComponent("그린")}`)).data.items.map((item) => item.partnerName)).toEqual(["그린마켓"]);
    expect((await call<List>(admin, `/admin/tax-invoices?from=${month}&to=${month}&q=3334455`)).data.items.map((item) => item.partnerName)).toEqual(["건강상회"]);
    expect((await call<List>(admin, `/admin/tax-invoices?from=${month}&to=${month}&status=prepared`)).data.total).toBe(0);
    // 취소는 기본 목록에서 빠지고 '취소'로 거르면 보임
    await call(admin, "/admin/tax-invoices/status", "POST", { ids: [ids[0]], status: "cancelled" });
    expect((await call<List>(admin, `/admin/tax-invoices?from=${month}&to=${month}`)).data.total).toBe(1);
    expect((await call<List>(admin, `/admin/tax-invoices?from=${month}&to=${month}&status=cancelled`)).data.total).toBe(1);
  });

  it("매입처: 판매 수수료 세금계산서 — 입금 전이면 청구(02), 발행 완료 표시는 공급사 정산 화면에도", async () => {
    const admin = await adminToken();
    await syncSales(admin);
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER });
    const setSettlement = (id: string, body: unknown) => fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${id}/settlement`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await setSettlement("sup-spring", { type: "commission", commissionRate: 10, cycle: "monthly" })).status).toBe(200);
    expect((await setSettlement("sup-sea", { type: "commission", commissionRate: 10, cycle: "monthly" })).status).toBe(200);
    await executeSql("UPDATE suppliers SET businessNumber = ?, representative = ?, address = ?, email = ? WHERE id = 'sup-spring'", ["222-33-44444", "봄대표", "충북 청주시 1", "spring@example.com"]);

    const view = await call<MonthView>(admin, `/admin/tax-invoices/month?side=purchase&month=${month}`);
    expect(view.status).toBe(200);
    // 봄날농원: 판매 대금 90,000 × 10% = 9,000(부가세 포함) · 바다상회: 사업자등록번호가 없어 빠짐
    expect(view.data.items).toEqual([expect.objectContaining({ kind: "commission", partnerName: "봄날농원", total: 9000, paid: false, receiptType: "02", status: null })]);
    expect(view.data.skipped.map((skip) => skip.partnerName)).toEqual(["바다상회"]);

    const issued = await call<{ batch: { id: string; count: number; files: Array<{ kind: string }> } }>(admin, "/admin/tax-invoices/issue", "POST", { side: "purchase", month });
    expect(issued.data.batch).toMatchObject({ count: 1, files: [{ kind: "commission", part: 1, parts: 1, count: 1 }] });
    const file = await fetchWithAuth(app, admin, `/api/baljuora/admin/tax-invoices/file?batch=${issued.data.batch.id}&kind=commission&part=1`);
    expect(decodeURIComponent(file.headers.get("Content-Disposition") ?? "")).toContain(`홈택스_판매수수료_세금계산서_${month}.xlsx`);
    const rows = await readRows(file, 59);
    expect(rows[0]![0]).toBe("01");
    expect(rows[0]![12]).toBe("봄날농원");
    expect(String(rows[0]![23])).toContain("판매대행·마케팅대행 수수료");
    expect(rows[0]![58]).toBe("02");

    const recorded = await call<MonthView>(admin, `/admin/tax-invoices/month?side=purchase&month=${month}`);
    const marked = await call<{ updated: number; warnings: string[] }>(admin, "/admin/tax-invoices/status", "POST", { ids: [recorded.data.items[0]!.recordId], status: "issued" });
    expect(marked.data).toMatchObject({ updated: 1, warnings: [] });
    // 공급사 정산 화면(판매 수수료)·공급사 센터의 세금계산서 표시도 발행 완료
    const fees = await call<{ rows: Array<{ supplierName: string; invoice: { issued: boolean } | null }> }>(admin, `/admin/settlements?kind=fee&period=${month}`);
    expect(fees.data.rows.find((row) => row.supplierName === "봄날농원")?.invoice?.issued).toBe(true);
    // 공급사 정산 화면에서 먼저 발행 완료로 표시한 공급사도 이 메뉴에서 다시 발행하지 않음
    const nothing = await call(admin, "/admin/tax-invoices/issue", "POST", { side: "purchase", month });
    expect(nothing.status).toBe(409);
  });

  it("발행 완료 되돌리기(2026-12-06): 공급사 정산 화면에서만 표시한 것 · 기록(승인번호는 남김) → 다시 발행 · 운영 배포 때 1회 작업은 승인번호·다른 날 표시는 그대로", async () => {
    const admin = await adminToken();
    await syncSales(admin);
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER });
    const setSettlement = (id: string, body: unknown) => fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${id}/settlement`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await setSettlement("sup-spring", { type: "commission", commissionRate: 10, cycle: "monthly" })).status).toBe(200);
    expect((await setSettlement("sup-sea", { type: "commission", commissionRate: 10, cycle: "monthly" })).status).toBe(200);
    await executeSql("UPDATE suppliers SET businessNumber = ?, representative = ?, address = ?, email = ? WHERE id = 'sup-spring'", ["222-33-44444", "봄대표", "충북 청주시 1", "spring@example.com"]);
    await executeSql("UPDATE suppliers SET businessNumber = ?, representative = ?, address = ? WHERE id = 'sup-sea'", ["333-44-55555", "바다대표", "부산시 1"]);
    const monthView = async () => (await call<MonthView>(admin, `/admin/tax-invoices/month?side=purchase&month=${month}`)).data;
    const state = async () => Object.fromEntries((await monthView()).items.map((item) => [item.partnerName, item.status]));
    const feeIssued = async () => Object.fromEntries((await call<{ rows: Array<{ supplierName: string; invoice: { issued: boolean } | null }> }>(admin, `/admin/settlements?kind=fee&period=${month}`)).data.rows.map((row) => [row.supplierName, Boolean(row.invoice?.issued)]));
    const revert = (targets: unknown) => call<{ reverted: number; records: number; settlementOnly: number; notIssued: number; withApproval: number; warnings: string[] }>(admin, "/admin/tax-invoices/revert", "POST", { side: "purchase", month, targets });
    expect(await state()).toEqual({ 봄날농원: null, 바다상회: null });

    // ① 공급사 정산 화면에서만 '발행 완료'(기록 없음) → 발행 칸도 발행 완료 → 되돌리면 그 표시만 지움(아직 발행 전)
    expect((await call(admin, "/admin/settlements/fee-invoices", "POST", { month, supplierNames: ["바다상회"], issued: true })).status).toBe(200);
    expect(await state()).toEqual({ 봄날농원: null, 바다상회: "issued" });
    const settlementOnly = await revert([{ kind: "commission", partnerKey: "바다상회" }]);
    expect(settlementOnly.data).toMatchObject({ reverted: 1, records: 0, settlementOnly: 1, notIssued: 0, warnings: [] });
    expect(await state()).toEqual({ 봄날농원: null, 바다상회: null });
    expect((await feeIssued())["바다상회"]).toBe(false);

    // ② 발행(기록) → 발행 완료로 표시(봄날농원은 승인번호까지) → 되돌리기 → 클로브 발행 대기·홈택스 올리기 전(prepared) · 공급사 정산 표시도 · 승인번호는 기록에 남음
    expect((await call(admin, "/admin/tax-invoices/issue", "POST", { side: "purchase", month })).status).toBe(200);
    const recorded = await monthView();
    const idOf = (name: string) => recorded.items.find((item) => item.partnerName === name)!.recordId as string;
    expect((await call(admin, "/admin/tax-invoices/status", "POST", { ids: [idOf("봄날농원")], status: "issued", approvalNumber: "20261130-41000099-00000001" })).status).toBe(200);
    expect((await call(admin, "/admin/tax-invoices/status", "POST", { ids: [idOf("바다상회")], status: "issued" })).status).toBe(200);
    expect(await state()).toEqual({ 봄날농원: "issued", 바다상회: "issued" });
    expect(await feeIssued()).toMatchObject({ 봄날농원: true, 바다상회: true });
    // 다시 발행하려 해도 막힘(예전 문제: 실수로 발행 완료를 누르면 더 발행할 수 없었음)
    expect((await call(admin, "/admin/tax-invoices/issue", "POST", { side: "purchase", month })).status).toBe(409);

    // ③ 운영 배포 때 1회 작업(그 달 · 그날 표시 · 승인번호 없음 · 고른 사업자만): 바다상회만 되돌리고 봄날농원(승인번호)은 그대로 · 다시 돌려도 0
    const task = await deployTask.runFeeIssuedRevertTask({ month, markedOn: today, businessNumbers: ["2223344444", "333-44-55555"] });
    expect(task).toMatchObject({ month, issued: 2, matched: 2, reverted: 1, keptWithApproval: 1, keptOtherDay: 0, warnings: 0 });
    expect(await state()).toEqual({ 봄날농원: "issued", 바다상회: "prepared" });
    expect(await feeIssued()).toMatchObject({ 봄날농원: true, 바다상회: false });
    expect(await deployTask.runFeeIssuedRevertTask({ month, markedOn: today, businessNumbers: ["2223344444", "3334455555"] })).toMatchObject({ reverted: 0, keptWithApproval: 1 });
    // 다른 날 다시 표시한 기록·목록에 없는 사업자는 건드리지 않음
    expect((await call(admin, "/admin/tax-invoices/status", "POST", { ids: [idOf("바다상회")], status: "issued" })).status).toBe(200);
    expect(await deployTask.runFeeIssuedRevertTask({ month, markedOn: "2000-01-01", businessNumbers: ["3334455555"] })).toMatchObject({ matched: 1, reverted: 0, keptOtherDay: 1 });
    expect(await deployTask.runFeeIssuedRevertTask({ month, markedOn: today, businessNumbers: ["9998887777"] })).toMatchObject({ matched: 0, reverted: 0 });
    expect(await state()).toEqual({ 봄날농원: "issued", 바다상회: "issued" });

    // ④ 발행 칸에서 되돌리기(승인번호가 있어도 — 화면이 확인 창으로 알림): 둘 다 발행 전으로 · 승인번호 남음 · 이미 되돌린 것은 409
    const both = await revert([{ kind: "commission", partnerKey: "봄날농원" }, { kind: "commission", partnerKey: "바다상회" }, { kind: "commission", partnerKey: "봄날농원" }]);
    expect(both.data).toMatchObject({ reverted: 2, records: 2, settlementOnly: 0, notIssued: 0, withApproval: 1, warnings: [] });
    expect(await state()).toEqual({ 봄날농원: "prepared", 바다상회: "prepared" });
    expect(await feeIssued()).toMatchObject({ 봄날농원: false, 바다상회: false });
    const list = await call<{ items: Array<{ partnerName: string; status: string; issuedAt: string | null; approvalNumber: string | null }> }>(admin, `/admin/tax-invoices?from=${month}&to=${month}&side=purchase`);
    expect(list.data.items.find((row) => row.partnerName === "봄날농원")).toMatchObject({ status: "prepared", issuedAt: null, approvalNumber: "20261130-41000099-00000001" });
    const again = await revert([{ kind: "commission", partnerKey: "봄날농원" }]);
    expect(again.status).toBe(409);
    expect(again.message).toContain("발행 완료가 아니에요");

    // ⑤ 되돌린 뒤에는 다시 발행할 수 있음(같은 기록을 새 묶음으로)
    const reissued = await call<{ batch: { count: number }; alreadyIssued: string[] }>(admin, "/admin/tax-invoices/issue", "POST", { side: "purchase", month });
    expect(reissued.status).toBe(200);
    expect(reissued.data).toMatchObject({ batch: { count: 2 }, alreadyIssued: [] });

    // 입력 확인 · 관리자만
    expect((await call(admin, "/admin/tax-invoices/revert", "POST", { side: "purchase", month, targets: [] })).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/revert", "POST", { side: "other", month, targets: [{ kind: "commission", partnerKey: "봄날농원" }] })).status).toBe(400);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/tax-invoices/revert", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ side: "purchase", month, targets: [{ kind: "commission", partnerKey: "봄날농원" }] }) }))).status).toBe(401);
  });

  it("운영 배포 때 1회 작업 대상: 2026년 11월 판매 수수료 중 클로브·홈택스에 발행 내역이 없는 4곳(대현에벤에셀 제외) · 12월 6일 표시만", () => {
    expect(deployTask.NOVEMBER_FEE_REVERT).toEqual({ month: "2026-11", markedOn: "2026-12-06", businessNumbers: ["6808803285", "4648101560", "2801402106", "4528703908"] });
    expect(deployTask.NOVEMBER_FEE_REVERT.businessNumbers).not.toContain("2048604204");
  });

  it("입력 확인 · 관리자만 · 044 표가 없으면(운영 배포 전 미리보기) 보기만 되고 발행은 안내", async () => {
    const admin = await adminToken();
    expect((await call(admin, `/admin/tax-invoices/month?side=other&month=${month}`)).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/month?side=sales&month=2026-13")).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month: "2026/12" })).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month: nextMonthKey(month, 1) })).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/status", "POST", { ids: [], status: "issued" })).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/file?batch=nope&kind=taxable")).status).toBe(400);
    expect((await app.fetch(new Request(`http://localhost/api/baljuora/admin/tax-invoices?from=${month}&to=${month}`))).status).toBe(401);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/tax-invoices/issue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ side: "sales", month }) }))).status).toBe(401);

    await executeSql("DROP TABLE IF EXISTS tax_invoice_records");
    records.resetTaxInvoiceRecordsForTest();
    try {
      const view = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
      expect(view.status).toBe(200);
      expect(view.data.ready).toBe(false);
      const list = await call<{ ready: boolean; total: number }>(admin, `/admin/tax-invoices?from=${month}&to=${month}`);
      expect(list.data).toMatchObject({ ready: false, total: 0 });
      const issue = await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month });
      expect(issue.status).toBe(409);
      expect(issue.message).toContain("운영 배포");
    } finally {
      const sql = readFileSync(join(import.meta.dirname, "../migrations/044_tax_invoice_records.sql"), "utf-8").replace(/--[^\n]*\n/g, "\n");
      for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) await executeSql(statement);
      records.resetTaxInvoiceRecordsForTest();
    }
  });
});

// ─── 2026-12-11 관리자 신고(씽포유): "제품을 구매하고 100% 환불했는데 왜 3,500원(배송비)을 '발행할 것'에 넣어 놓았냐 — 이런 것들 다 고쳐줘" ───
// 상품 금액(공급가 × 남은 수량)은 0원이 되는데 배송비는 주문 때 값 그대로 더하고 있었습니다. 이제 발주오라 매출처관리대장처럼
// 취소·반품 요청의 배송비 환불(반품·교환은 환불 − 회수비)을 빼고, 요청 금액을 모르는 예전 줄은 전량 취소·반품이면 배송비 0원.
describe("취소·환불한 주문의 배송비(2026-12-11 씽포유)", () => {
  const SING = { ...BUYERS[0]!, id: "s-sing", companyName: "씽포유", representativeName: "박대표", businessNumber: "4445566667", email: "sing@example.com" };
  const cancelCs = (quantity: number, supply: number, salesShip: number) => ({ type: "cancel", status: "confirmed", quantity, at: at(`${month}-01`, 5), supply, purchase: null, salesShip, salesCollect: null, purchaseShip: 0, purchaseCollect: null });
  const returnCs = (quantity: number, supply: number, salesShip: number, salesCollect: number) => ({ type: "return", status: "confirmed", quantity, at: at(`${month}-01`, 6), supply, purchase: null, salesShip, salesCollect, purchaseShip: 0, purchaseCollect: 0 });
  const ginseng = { productId: "bj-ginseng", productName: "홍삼정", purchaseCost: 25000, supplierName: "바다상회" };
  // 씽포유 주문(홍삼정 44,000 + 배송비 3,500 = 47,500원)
  const singOrder = (partial: Record<string, unknown>) => line("c-1", { ...ginseng, supplyPrice: 44000, quantity: 1, netQuantity: 1, salesShippingFee: 3500, sellerId: "s-sing", sellerName: "씽포유", orderStatus: "delivered", cs: [], ...partial });
  const singRefunded = singOrder({ netQuantity: 0, status: "accepted", orderStatus: "cancelled", cs: [cancelCs(1, 44000, 3500)] });
  const OTHERS = [
    // 건강상회: 배송 완료 33,000 + 배송비 3,000 · 다른 주문은 전량 취소인데 배송비 3,000원 중 1,330원만 환불(발주오라처럼 1,670원은 매출)
    line("c-2", { ...ginseng, supplyPrice: 33000, quantity: 1, netQuantity: 1, salesShippingFee: 3000, sellerId: "s-health", sellerName: "건강상회", orderStatus: "delivered", cs: [] }),
    line("c-3", { ...ginseng, supplyPrice: 33000, quantity: 1, netQuantity: 0, status: "accepted", salesShippingFee: 3000, sellerId: "s-health", sellerName: "건강상회", orderStatus: "cancelled", cs: [cancelCs(1, 33000, 1330)] }),
    // 그린마켓: 사과 2개 · 예전 책갈피로 받은 전량 취소 줄(요청 금액 모름 → 배송비 0원) · 배 반품(배송비 환불 3,000 − 회수비 3,000 → 배송비 3,000원은 매출)
    line("c-4", {}),
    line("c-5", { quantity: 1, netQuantity: 0, status: "accepted", salesShippingFee: 3000 }),
    line("c-6", { productId: "bj-pear", productName: "배 7kg", supplyPrice: 38000, purchaseCost: 30000, quantity: 1, netQuantity: 0, salesShippingFee: 3000, orderStatus: "delivered", cs: [returnCs(1, 38000, 3000, 3000)] })
  ];

  async function syncLines(admin: string, lines: unknown[]) {
    const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 1 });
    expect(created.ok, created.message).toBe(true);
    const post = (body: unknown) => app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
    await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
    await post({ final: false, buyers: [...BUYERS, SING] });
    await post({ final: false, productTax: { "bj-apple": false, "bj-pear": false, "bj-ginseng": true } });
    await post({ final: false, salesLines: lines });
    await post({ final: true, salesDone: { complete: true } });
  }

  type Period = { recordId: string; total: number; currentTotal: number; changed: boolean };
  type DoneView = { items: Array<{ kind: string; partnerKey: string; partnerName: string; total: number; status: string | null; recordId: string | null; periods?: Period[] }>; skipped: Array<{ partnerName: string }> };
  type DetailLine = { name: string; quantity: number; netQuantity: number; amount: number; shippingFee: number; shippingCharged?: number };
  type Detail = { invoices: Array<{ kind: string; total: number; shippingTotal: number }>; days: Array<{ date: string; amount: number; shippingFee: number; lines: DetailLine[] }> };

  it("100% 환불한 주문은 '발행할 것'에 없고 · 일부만 돌려준 배송비·반품 회수비는 발주오라처럼 남고 · 거래처 팝업에 '모두 환불'", async () => {
    const admin = await adminToken();
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });
    await syncLines(admin, [singRefunded, ...OTHERS]);

    const view = await call<DoneView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    expect(view.status, view.message).toBe(200);
    // 씽포유는 아예 없음(빠진 매출처에도 없음) · 건강상회 33,000 + 배송비 3,000 + 1,670 · 그린마켓 사과 52,000 + 반품 회수비 몫 3,000
    expect(view.data.items.map((item) => [item.partnerName, item.kind, item.total])).toEqual([["건강상회", "taxable", 37670], ["그린마켓", "exempt", 55000]]);
    expect(view.data.skipped).toEqual([]);

    // 거래처 팝업: 씽포유 주문 줄은 0개 · 0원 · 배송비 3,500원 모두 환불 → 세금계산서 없음
    const sing = await call<Detail>(admin, `/admin/tax-invoices/detail?side=sales&month=${month}&partner=s-sing`);
    expect(sing.status, sing.message).toBe(200);
    expect(sing.data.invoices).toEqual([]);
    expect(sing.data.days.flatMap((day) => day.lines)).toEqual([expect.objectContaining({ name: "홍삼정", quantity: 1, netQuantity: 0, amount: 0, shippingFee: 0, shippingCharged: 3500 })]);
    expect(sing.data.days[0]).toMatchObject({ amount: 0, shippingFee: 0 });
    // 건강상회: 일부만 돌려준 줄은 1,670원(주문 때 3,000원) · 날짜 합계 배송비 4,670원 · 세금계산서 배송비 4,670원
    const health = await call<Detail>(admin, `/admin/tax-invoices/detail?side=sales&month=${month}&partner=s-health`);
    expect(health.data.invoices.map((invoice) => [invoice.kind, invoice.total, invoice.shippingTotal])).toEqual([["taxable", 37670, 4670]]);
    const healthLines = health.data.days.flatMap((day) => day.lines);
    expect(healthLines.find((item) => item.netQuantity === 0)).toMatchObject({ shippingFee: 1670, shippingCharged: 3000 });
    expect(healthLines.find((item) => item.netQuantity === 1)).toMatchObject({ shippingFee: 3000 });
    expect(healthLines.find((item) => item.netQuantity === 1)!.shippingCharged).toBeUndefined();
    expect(health.data.days[0]!.shippingFee).toBe(4670);
  });

  it("발행한 뒤 100% 환불: '발행할 것'에 다시 생기지 않고 · 발행 완료 기간은 지금 판매 0원(취소 전 47,500원)으로 바뀐 것을 알림", async () => {
    const admin = await adminToken();
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });
    await syncLines(admin, [singOrder({}), ...OTHERS]);
    const before = await call<DoneView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    expect(before.data.items.find((item) => item.partnerKey === "s-sing")).toMatchObject({ total: 47500, status: null });
    // 씽포유 발행 → 발행 완료 표시
    const issued = await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, targets: [{ kind: "taxable", partnerKey: "s-sing" }] });
    expect(issued.status, issued.message).toBe(200);
    const recorded = await call<DoneView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    const recordId = recorded.data.items.find((item) => item.partnerKey === "s-sing")!.recordId!;
    expect((await call(admin, "/admin/tax-invoices/status", "POST", { ids: [recordId], status: "issued" })).status).toBe(200);

    // 그 뒤 매출처가 100% 환불(배송비까지) → 주문 동기화
    await syncLines(admin, [singRefunded, ...OTHERS]);
    const after = await call<DoneView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    const row = after.data.items.find((item) => item.partnerKey === "s-sing")!;
    // 발행할 것이 아니라 발행 완료 줄 그대로 · 그 기간 지금 판매는 0원(예전 계산이면 배송비 3,500원이 남음)
    expect(row).toMatchObject({ status: "issued", total: 47500 });
    expect(row.periods).toEqual([expect.objectContaining({ recordId, total: 47500, currentTotal: 0, changed: true })]);
  });
});
