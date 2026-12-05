// 세금계산서 메뉴 두 번째 요청(2026-12-05 "한 사업자가 과세·면세를 다 샀으면 줄이 하나 더 · 체크·전체 선택 · 단건/일괄 발행 ·
// 티젠아이를 누르면 며칠에 무엇을 샀고 세금계산서가 얼마이고 양식이 이렇게 나간다 · 클로브(MCP 연결됨)를 통해 발행 · 면세 계산서든 과세 세금계산서든").
// 클로브·국세청에는 접속하지 않습니다 — DB센터가 만드는 클로브 요청 링크(JSON)와 완료 링크(DB센터 기록)만 확인합니다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { lastDayOfMonth } from "@repo/shared/baljuora-sales";
import { clobeItemsOf, clobePurposeType, clobeTaxationType, isTaxApprovalNumber, taxInvoiceStatusText, taxWriteDateIso } from "@repo/shared/tax-invoice-records";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "tax-invoice-clobe-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const records = await import("../services/tax-invoice-records");

const SUPPLIER = { businessNumber: "726-87-03167", branchNumber: "", companyName: "주식회사 두고홀딩스", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };
const today = seoulDateKey();
const month = today.slice(0, 7);
const lastDay = `${month}-${String(lastDayOfMonth(month)).padStart(2, "0")}`;
const at = (date: string, hour = 3) => `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`;
const DAY1 = `${month}-01`;

const BUYERS = [
  { id: "s-tzen", companyName: "티젠아이", representativeName: "정대표", businessNumber: "456-78-90123", businessType: "도소매", businessCategory: "식품", email: "tzen@example.com", phone: null, managerName: null, zipCode: null, address: "경기도 성남시 1", addressDetail: "2층", groupId: null, groupName: null, status: "ACTIVE", orderAcceptType: null, username: null, lastLoginAt: null, joinedAt: null },
  { id: "s-green", companyName: "그린마켓", representativeName: "김대표", businessNumber: "123-45-67890", businessType: "도소매", businessCategory: "농산물", email: null, phone: null, managerName: null, zipCode: null, address: "서울시 강남구 1", addressDetail: null, groupId: null, groupName: null, status: "ACTIVE", orderAcceptType: null, username: null, lastLoginAt: null, joinedAt: null }
];

function line(id: string, partial: Record<string, unknown>) {
  return { id, orderId: `order-${id}-0001`, orderedAt: at(DAY1), status: "delivered", productId: "bj-apple", productCode: null, productName: "사과 5kg", supplierId: "bj-sup-1", supplierName: "봄날농원", sellerId: "s-tzen", sellerName: "티젠아이", quantity: 2, netQuantity: 2, supplyPrice: 26000, purchaseCost: 20000, salesShippingFee: 0, purchaseShippingFee: 0, ...partial };
}

// 티젠아이: 면세(사과 2개 + 배 1개, 1일) + 과세(홍삼정 1개, 오늘 · 배송비 3,000원 — 3개 주문 중 2개 취소) · 그린마켓: 면세(사과, 이메일 없음)
const LINES = [
  line("c-1", {}),
  line("c-2", { productId: "bj-pear", productName: "배 7kg", supplyPrice: 38000, purchaseCost: 30000, quantity: 1, netQuantity: 1 }),
  line("c-3", { orderedAt: at(today), productId: "bj-ginseng", productName: "홍삼정", supplyPrice: 33000, purchaseCost: 25000, quantity: 3, netQuantity: 1, salesShippingFee: 3000, supplierName: "바다상회" }),
  line("c-4", { sellerId: "s-green", sellerName: "그린마켓", quantity: 1, netQuantity: 1 })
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

/** 로그인 없이(Claude가 여는 것처럼) 링크 열기 */
async function open<T>(url: string, init?: RequestInit) {
  const res = await app.fetch(new Request(url, init));
  const parsed = (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, data: parsed.data, message: parsed.error?.message, cache: res.headers.get("Cache-Control") };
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

type MonthItem = { kind: string; partnerKey: string; partnerName: string; total: number; status: string | null; method: string | null; recordId: string | null; approvalNumber: string | null; issuedAt: string | null };
type MonthView = { items: MonthItem[]; pending: number; batches: Array<{ id: string }>; clobeBatches: Array<{ id: string; count: number; prepared: string[]; issued: number; total: number }> };
type IssueResult = { batch: { id: string; count: number; channel: string; files: unknown[] }; request: { url: string | null; text: string | null; expiresAt: string | null } | null; alreadyIssued: string[]; notFound: number };
type ClobeInvoice = {
  position: number;
  recordId: string;
  status: string;
  skip: boolean;
  skipReason: string | null;
  kind: string;
  partnerName: string;
  receiver: { businessRegNumber: string; name: string; representativeName: string; email: string | null };
  receiverEntity: { businessRegNumber: string; name: string; representativeNames: string[]; taxInvoiceManagerEmails: string[]; address: string | null };
  clobe: { taxationType: string; purposeType: string; writtenDate: string; items: Array<{ date: string; name: string; quantity?: number; unitPrice?: number; supplyAmount: number; taxAmount: number; totalAmount: number }>; remarks: string[] };
  totals: { supplyAmount: number; taxAmount: number; totalAmount: number };
  warnings: string[];
  markIssuedUrl: string | null;
};
type ClobeRequest = { type: string; issuer: { businessRegNumber: string }; counts: { invoices: number; pending: number; totalAmount: number }; instructions: string[]; invoices: ClobeInvoice[] };

describe("세금계산서 — 사업자 상세 · 고른 것만 발행 · 클로브 요청", () => {
  it("공용 규칙: 클로브 칸 바꾸기(과세 NORMAL · 면세 TAX_FREE · 영수/청구 · 작성일자 · 품목 합계)", () => {
    expect(clobeTaxationType("taxable")).toBe("NORMAL");
    expect(clobeTaxationType("commission")).toBe("NORMAL");
    expect(clobeTaxationType("exempt")).toBe("TAX_FREE");
    expect(clobePurposeType("01")).toBe("RECEIPTS");
    expect(clobePurposeType("02")).toBe("BILLING");
    expect(clobePurposeType(null)).toBe("RECEIPTS");
    expect(taxWriteDateIso("20261130")).toBe("2026-11-30");
    expect(taxWriteDateIso("2026-11-30")).toBe("2026-11-30");
    expect(taxWriteDateIso("11/30")).toBeNull();
    expect(clobeItemsOf("2026-11", [{ day: "30", name: "사과 5kg", spec: "", quantity: 2, unitPrice: 26000, supply: 52000, tax: 0, note: "" }, { day: "30", name: "배송비", spec: "", quantity: null, unitPrice: null, supply: 2727, tax: 273, note: "" }])).toEqual([
      { date: "2026-11-30", name: "사과 5kg", quantity: 2, unitPrice: 26000, supplyAmount: 52000, taxAmount: 0, totalAmount: 52000 },
      { date: "2026-11-30", name: "배송비", supplyAmount: 2727, taxAmount: 273, totalAmount: 3000 }
    ]);
    expect(isTaxApprovalNumber("20261130-41000000-12345678")).toBe(true);
    expect(isTaxApprovalNumber("abc")).toBe(false);
    expect(taxInvoiceStatusText("prepared", "clobe")).toBe("클로브 발행 대기");
    expect(taxInvoiceStatusText("prepared", "hometax_file")).toBe("홈택스 올리기 전");
    expect(taxInvoiceStatusText(null)).toBe("아직 발행 전");
  });

  it("매출처: 과세·면세를 다 산 사업자 상세(날짜별 판매·계산) → 면세만 클로브로 → 요청 링크(JSON) → 완료 링크 → 발행 완료", async () => {
    const admin = await adminToken();
    await syncSales(admin);
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true });

    // 한 사업자(티젠아이)가 과세·면세를 다 사면 세금계산서 2장(줄 2개) — 같은 partnerKey
    const view = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    const tzen = view.data.items.filter((item) => item.partnerName === "티젠아이");
    expect(tzen.map((item) => [item.kind, item.total])).toEqual([["taxable", 33000 + 3000], ["exempt", 26000 * 2 + 38000]]);
    expect(new Set(tzen.map((item) => item.partnerKey)).size).toBe(1);
    expect(view.data.clobeBatches).toEqual([]);

    // 상세 팝업: 날짜별 판매 줄 · 과세/면세 · 금액 계산 · 공급자/공급받는자
    type Detail = {
      writeDate: string;
      supplier: { businessNumber: string; companyName: string };
      partner: { name: string; businessNumber: string; ceoName: string; email: string; address: string; problems: string[] };
      invoices: Array<{ kind: string; supply: number; tax: number; total: number; productGross: number; shippingTotal: number; productCount: number; items: Array<{ name: string; supply: number; tax: number; quantity: number | null }>; status: string | null }>;
      days: Array<{ date: string; amount: number; shippingFee: number; lines: Array<{ kind: string; name: string; quantity: number; netQuantity: number; unitPrice: number; amount: number; shippingFee: number; orderNo: string | null }> }>;
      settings: { vatIncluded: boolean; includeShipping: boolean };
      commission: unknown;
    };
    const detail = await call<Detail>(admin, `/admin/tax-invoices/detail?side=sales&month=${month}&partner=s-tzen`);
    expect(detail.status, detail.message).toBe(200);
    expect(detail.data.writeDate).toBe(lastDay.replace(/-/g, ""));
    expect(detail.data.supplier).toMatchObject({ businessNumber: "7268703167", companyName: "주식회사 두고홀딩스" });
    expect(detail.data.partner).toMatchObject({ name: "티젠아이", businessNumber: "4567890123", ceoName: "정대표", email: "tzen@example.com", address: "경기도 성남시 1 2층", problems: [] });
    expect(detail.data.commission).toBeNull();
    const taxable = detail.data.invoices.find((invoice) => invoice.kind === "taxable")!;
    const exempt = detail.data.invoices.find((invoice) => invoice.kind === "exempt")!;
    // 과세: 홍삼정 33,000 + 배송비 3,000 = 36,000(부가세 포함) → 공급가액 + 세액(품목마다 ÷ 1.1)
    expect(taxable).toMatchObject({ total: 36000, productGross: 33000, shippingTotal: 3000, productCount: 1, status: null });
    expect(taxable.supply + taxable.tax).toBe(36000);
    expect(taxable.items.map((item) => [item.name, item.supply, item.tax])).toEqual([["홍삼정", 30000, 3000], ["배송비", 2727, 273]]);
    // 면세: 세액 0 · 공급가액 = 금액
    expect(exempt).toMatchObject({ total: 90000, supply: 90000, tax: 0, productCount: 2, shippingTotal: 0 });
    const allLines = detail.data.days.flatMap((day) => day.lines);
    expect(allLines.map((item) => [item.kind, item.name, item.quantity, item.netQuantity, item.amount]).sort()).toEqual([
      ["exempt", "배 7kg", 1, 1, 38000],
      ["exempt", "사과 5kg", 2, 2, 52000],
      ["taxable", "홍삼정", 3, 1, 33000]
    ]);
    expect(detail.data.days.map((day) => day.date)).toEqual([...new Set([DAY1, today])].sort());
    expect(detail.data.days.reduce((sum, day) => sum + day.amount + day.shippingFee, 0)).toBe(36000 + 90000);
    expect(allLines.find((item) => item.name === "홍삼정")).toMatchObject({ shippingFee: 3000, unitPrice: 33000 });
    expect(allLines[0]!.orderNo).toMatch(/\w+/);
    expect((await call(admin, `/admin/tax-invoices/detail?side=sales&month=${month}&partner=nobody`)).status).toBe(404);
    expect((await call(admin, `/admin/tax-invoices/detail?side=sales&month=${month}`)).status).toBe(400);

    // 고른 것만: 티젠아이 면세 계산서 1장만 클로브로
    const issued = await call<IssueResult>(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, channel: "clobe", targets: [{ kind: "exempt", partnerKey: "s-tzen" }] });
    expect(issued.status, issued.message).toBe(200);
    expect(issued.data.batch).toMatchObject({ count: 1, channel: "clobe", files: [] });
    expect(issued.data.notFound).toBe(0);
    expect(issued.data.request?.url).toMatch(/^http:\/\/localhost\/api\/tax-invoices\/clobe\?t=/);
    expect(issued.data.request?.text).toContain("클로브로 발행해 줘");
    expect(issued.data.request?.text).toContain(issued.data.request!.url!);
    const after = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    const byKey = (kind: string, name: string) => after.data.items.find((item) => item.kind === kind && item.partnerName === name)!;
    expect(byKey("exempt", "티젠아이")).toMatchObject({ status: "prepared", method: "clobe" });
    expect(byKey("taxable", "티젠아이")).toMatchObject({ status: null, method: null });
    expect(byKey("exempt", "그린마켓")).toMatchObject({ status: null });
    expect(after.data.batches).toEqual([]);
    expect(after.data.clobeBatches).toEqual([expect.objectContaining({ id: issued.data.batch.id, count: 1, issued: 0, total: 90000, prepared: [byKey("exempt", "티젠아이").recordId] })]);

    // 요청 링크(로그인 없음): 클로브 칸 그대로 — 면세는 TAX_FREE · 작성일자 말일 · 품목 합계 = 합계 · 받는 이메일
    const request = await open<ClobeRequest>(issued.data.request!.url!);
    expect(request.status, request.message).toBe(200);
    expect(request.cache).toBe("no-store");
    expect(request.data).toMatchObject({ type: "doogo-tax-invoice-clobe-request", issuer: { businessRegNumber: "7268703167" }, counts: { invoices: 1, pending: 1, totalAmount: 90000 } });
    expect(request.data.instructions.join("\n")).toContain("preview_issue_tax_invoices");
    expect(request.data.instructions.join("\n")).toContain("7268703167");
    const invoice = request.data.invoices[0]!;
    expect(invoice).toMatchObject({ position: 1, status: "prepared", skip: false, kind: "exempt", partnerName: "티젠아이", receiver: { businessRegNumber: "4567890123", name: "티젠아이", representativeName: "정대표", email: "tzen@example.com" }, totals: { supplyAmount: 90000, taxAmount: 0, totalAmount: 90000 }, warnings: [] });
    expect(invoice.receiverEntity).toEqual({ businessRegNumber: "4567890123", name: "티젠아이", representativeNames: ["정대표"], taxInvoiceManagerEmails: ["tzen@example.com"], address: "경기도 성남시 1 2층", businessType: "도소매", businessItem: "식품" });
    expect(invoice.clobe).toMatchObject({ taxationType: "TAX_FREE", purposeType: "RECEIPTS", writtenDate: lastDay, remarks: [] });
    expect(invoice.clobe.items.map((item) => [item.name, item.quantity, item.unitPrice, item.supplyAmount, item.taxAmount, item.totalAmount, item.date])).toEqual([
      ["사과 5kg", 2, 26000, 52000, 0, 52000, lastDay],
      ["배 7kg", 1, 38000, 38000, 0, 38000, lastDay]
    ]);
    expect(invoice.clobe.items.reduce((sum, item) => sum + item.totalAmount, 0)).toBe(invoice.totals.totalAmount);
    expect(invoice.markIssuedUrl).toMatch(/^http:\/\/localhost\/api\/tax-invoices\/clobe\/done\?t=.+&id=/);

    // 과세도 클로브로(다른 묶음) — 첫 링크에는 들어가지 않음 · 과세는 NORMAL · 세액 10%
    const second = await call<IssueResult>(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, channel: "clobe", targets: [{ kind: "taxable", partnerKey: "s-tzen" }] });
    const secondRequest = await open<ClobeRequest>(second.data.request!.url!);
    expect(secondRequest.data.invoices.map((item) => [item.kind, item.clobe.taxationType, item.totals.totalAmount, item.totals.taxAmount])).toEqual([["taxable", "NORMAL", 36000, 3273]]);
    expect((await open<ClobeRequest>(issued.data.request!.url!)).data.invoices.map((item) => item.kind)).toEqual(["exempt"]);

    // 링크 위조·잘못된 용도·기간 지남
    const token = new URL(issued.data.request!.url!).searchParams.get("t")!;
    expect((await open(`http://localhost/api/tax-invoices/clobe?t=${encodeURIComponent(token.slice(0, -2) + "xx")}`)).status).toBe(403);
    expect((await open("http://localhost/api/tax-invoices/clobe")).status).toBe(403);
    expect((await open(`http://localhost/api/tax-invoices/clobe/done?t=${encodeURIComponent(token)}&id=${invoice.recordId}`)).status).toBe(403);
    await expect(records.clobeRequestView(token, "http://localhost", Date.now() + 73 * 3_600_000)).rejects.toMatchObject({ status: 410 });

    // 완료 링크(Claude가 클로브에서 발행한 뒤): 승인번호와 함께 발행 완료 → 다시 열어도 그대로
    const approval = "20261130-41000099-00000001";
    const done = await open<{ ok: boolean; status: string; issuedAt: string; approvalNumber: string; message: string }>(`${invoice.markIssuedUrl}&approval=${approval}`);
    expect(done.status, done.message).toBe(200);
    expect(done.data).toMatchObject({ ok: true, status: "issued", issuedAt: today, approvalNumber: approval });
    const again = await open<{ message: string; approvalNumber: string }>(invoice.markIssuedUrl!);
    expect(again.data.message).toContain("이미");
    expect(again.data.approvalNumber).toBe(approval);
    expect((await open(`${invoice.markIssuedUrl}&approval=bad`)).status).toBe(400);
    // 다른 묶음 기록 id는 거절
    expect((await open(invoice.markIssuedUrl!.replace(/id=[^&]+/, `id=${secondRequest.data.invoices[0]!.recordId}`))).status).toBe(404);
    // POST로도 같은 일(다른 도구용)
    const doneToken = new URL(secondRequest.data.invoices[0]!.markIssuedUrl!).searchParams.get("t");
    const posted = await open<{ status: string }>("http://localhost/api/tax-invoices/clobe/done", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t: doneToken, id: secondRequest.data.invoices[0]!.recordId }) });
    expect(posted.status, posted.message).toBe(200);

    const final = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    expect(final.data.items.find((item) => item.kind === "exempt" && item.partnerName === "티젠아이")).toMatchObject({ status: "issued", issuedAt: today, approvalNumber: approval, method: "clobe" });
    expect(final.data.items.find((item) => item.kind === "taxable" && item.partnerName === "티젠아이")).toMatchObject({ status: "issued", approvalNumber: null });
    // 발행 완료한 건은 요청 링크에서 skip(두 번 발행하지 않게) · 완료 링크 없음
    const issuedView = await open<ClobeRequest>(issued.data.request!.url!);
    expect(issuedView.data.counts.pending).toBe(0);
    expect(issuedView.data.invoices[0]).toMatchObject({ status: "issued", skip: true, markIssuedUrl: null });
    expect(issuedView.data.invoices[0]!.skipReason).toContain(approval);
    // 발행 기록 목록에도 승인번호
    const list = await call<{ items: Array<{ partnerName: string; kind: string; method: string; approvalNumber: string | null }> }>(admin, `/admin/tax-invoices?from=${month}&to=${month}`);
    expect(list.data.items.find((item) => item.kind === "exempt")).toMatchObject({ method: "clobe", approvalNumber: approval });
  });

  it("고른 것만 홈택스 엑셀 · 이메일 없는 거래처 경고 · 클로브 대기를 홈택스로 바꾸면 예전 링크에서 빠짐 · 요청 다시 만들기 · 승인번호 직접 적기", async () => {
    const admin = await adminToken();
    await syncSales(admin);
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "02" });

    // 그린마켓(이메일 없음)을 클로브로 — 청구(02) = BILLING · 이메일 경고
    const clobe = await call<IssueResult>(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, channel: "clobe", targets: [{ kind: "exempt", partnerKey: "s-green" }, { kind: "exempt", partnerKey: "s-nobody" }] });
    expect(clobe.data).toMatchObject({ batch: { count: 1 }, notFound: 1 });
    const request = await open<ClobeRequest>(clobe.data.request!.url!);
    expect(request.data.invoices[0]!.clobe.purposeType).toBe("BILLING");
    expect(request.data.invoices[0]!.receiverEntity.taxInvoiceManagerEmails).toEqual([]);
    expect(request.data.invoices[0]!.warnings.join(" ")).toContain("이메일");

    // 요청 다시 만들기(관리자) — 같은 묶음, 새 링크
    const again = await call<{ batchId: string; pending: number; request: { url: string } }>(admin, "/admin/tax-invoices/clobe-request", "POST", { batchId: clobe.data.batch.id });
    expect(again.status, again.message).toBe(200);
    expect(again.data).toMatchObject({ batchId: clobe.data.batch.id, pending: 1 });
    expect((await open<ClobeRequest>(again.data.request.url)).data.invoices).toHaveLength(1);
    expect((await app.fetch(new Request("http://localhost/api/baljuora/admin/tax-invoices/clobe-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId: clobe.data.batch.id }) }))).status).toBe(401);

    // 같은 거래처를 홈택스 엑셀로 다시(고른 것만) → 엑셀 1장 · 예전 클로브 링크에서는 빠짐(두 곳에서 발행하지 않게)
    const hometax = await call<IssueResult>(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, channel: "hometax", targets: [{ kind: "exempt", partnerKey: "s-green" }] });
    expect(hometax.data.batch).toMatchObject({ count: 1, channel: "hometax", files: [{ kind: "exempt", part: 1, parts: 1, count: 1 }] });
    expect(hometax.data.request).toBeNull();
    expect((await open<ClobeRequest>(clobe.data.request!.url!)).data.invoices).toEqual([]);
    expect((await call(admin, "/admin/tax-invoices/clobe-request", "POST", { batchId: clobe.data.batch.id })).status).toBe(404);
    const view = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
    expect(view.data.items.find((item) => item.partnerName === "그린마켓")).toMatchObject({ status: "prepared", method: "hometax_file" });
    expect(view.data.batches.map((batch) => batch.id)).toEqual([hometax.data.batch.id]);

    // '발행 완료로 표시' + 승인번호 직접 적기(형식 확인)
    const recordId = view.data.items.find((item) => item.partnerName === "그린마켓")!.recordId!;
    expect((await call(admin, "/admin/tax-invoices/status", "POST", { ids: [recordId], status: "issued", approvalNumber: "bad" })).status).toBe(400);
    const marked = await call(admin, "/admin/tax-invoices/status", "POST", { ids: [recordId], status: "issued", approvalNumber: "20261201-41000000-77777777" });
    expect(marked.status, marked.message).toBe(200);
    expect((await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`)).data.items.find((item) => item.partnerName === "그린마켓")).toMatchObject({ status: "issued", approvalNumber: "20261201-41000000-77777777" });
    // 이미 발행 완료한 것만 고르면 409
    const nothing = await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, channel: "clobe", targets: [{ kind: "exempt", partnerKey: "s-green" }] });
    expect(nothing.status).toBe(409);
    expect(nothing.message).toContain("모두 발행 완료");
    // 잘못된 고르기·발행 방법
    expect((await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, channel: "fax" })).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/issue", "POST", { side: "sales", month, targets: [{ kind: "other", partnerKey: "x" }] })).status).toBe(400);
  });

  it("매입처 상세: 판매 수수료 계산(판매 − 취소·반품 = 판매 대금 × 수수료율) · 날짜별 판매 · 클로브 요청은 과세(NORMAL)", async () => {
    const admin = await adminToken();
    await syncSales(admin);
    await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER });
    const setSettlement = (id: string, body: unknown) => fetchWithAuth(app, admin, `/api/catalog/admin/suppliers/${id}/settlement`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await setSettlement("sup-spring", { type: "commission", commissionRate: 10, cycle: "monthly" })).status).toBe(200);
    await executeSql("UPDATE suppliers SET businessNumber = ?, representative = ?, address = ?, email = ? WHERE id = 'sup-spring'", ["222-33-44444", "봄대표", "충북 청주시 1", "spring@example.com"]);

    type Detail = { partner: { name: string; businessNumber: string; email: string }; invoices: Array<{ kind: string; total: number; supply: number; tax: number; receiptType: string; items: Array<{ name: string }> }>; days: Array<{ date: string; amount: number; lines: Array<{ kind: string; name: string; amount: number }> }>; commission: { saleAmount: number; returnAmount: number; netAmount: number; rate: number; commission: number; paid: boolean } };
    const detail = await call<Detail>(admin, `/admin/tax-invoices/detail?side=purchase&month=${month}&partner=${encodeURIComponent("봄날농원")}`);
    expect(detail.status, detail.message).toBe(200);
    // 봄날농원 판매: 티젠아이 사과 52,000 + 배 38,000 + 그린마켓 사과 26,000 = 116,000 × 10% = 11,600(부가세 포함)
    expect(detail.data.commission).toMatchObject({ netAmount: 116000, rate: 10, commission: 11600, paid: false });
    expect(detail.data.invoices).toEqual([expect.objectContaining({ kind: "commission", total: 11600, receiptType: "02" })]);
    expect(detail.data.invoices[0]!.supply + detail.data.invoices[0]!.tax).toBe(11600);
    expect(detail.data.days.reduce((sum, day) => sum + day.amount, 0)).toBe(116000);
    expect(detail.data.days.flatMap((day) => day.lines).every((item) => item.kind === "order")).toBe(true);
    expect(detail.data.partner).toMatchObject({ name: "봄날농원", businessNumber: "2223344444", email: "spring@example.com" });
    expect((await call(admin, `/admin/tax-invoices/detail?side=purchase&month=${month}&partner=${encodeURIComponent("없는공급사")}`)).status).toBe(404);

    const issued = await call<IssueResult>(admin, "/admin/tax-invoices/issue", "POST", { side: "purchase", month, channel: "clobe", targets: [{ kind: "commission", partnerKey: "봄날농원" }] });
    expect(issued.status, issued.message).toBe(200);
    const request = await open<ClobeRequest>(issued.data.request!.url!);
    expect(request.data.invoices[0]).toMatchObject({ kind: "commission", clobe: { taxationType: "NORMAL", purposeType: "BILLING" }, totals: { totalAmount: 11600 } });
    // 완료 링크 → 공급사 정산 화면(판매 수수료) 세금계산서 표시도 발행 완료
    expect((await open(request.data.invoices[0]!.markIssuedUrl!)).status).toBe(200);
    const fees = await call<{ rows: Array<{ supplierName: string; invoice: { issued: boolean } | null }> }>(admin, `/admin/settlements?kind=fee&period=${month}`);
    expect(fees.data.rows.find((row) => row.supplierName === "봄날농원")?.invoice?.issued).toBe(true);
  });
});
