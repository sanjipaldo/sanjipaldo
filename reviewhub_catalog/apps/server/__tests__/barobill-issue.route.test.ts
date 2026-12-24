// 바로빌 2단계(2026-12-10 — 매출처 세금계산서(과세)·계산서(면세)를 바로빌로 발행 · 국세청 전송 상태·승인번호 · 국세청 전송 전 발행 취소).
// 진짜 바로빌·발주오라에는 접속하지 않습니다: 가짜 바로빌(SOAP 응답, 관리번호마다 상태를 기억)과 책갈피가 보내는 판매 결과 JSON으로 흉내 냅니다.
//  · 시험 서버(BAROBILL_ENV 없음 = test): 세금계산서 기록을 바꾸지 않고, 받는 사람 메일은 '시험 발행 받는 메일'로
//  · 운영 서버(live): 기록 발행 완료 · 승인번호 · 취소하면 발행 전 · 다시 발행은 새 관리번호 · 응답을 못 받은 발행은 다시 보내기 전에 상태로 알아냄
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { barobillModifyEventHints, barobillMgtKey, barobillModifyMgtKey, barobillNetAmounts, barobillRecordMgtKey } from "@repo/shared/barobill";
import { lastDayOfMonth } from "@repo/shared/baljuora-sales";
import { nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "barobill-issue-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const client = await import("../services/barobill-client");
const barobill = await import("../services/barobill");
const records = await import("../services/tax-invoice-records");
const overseasProducts = await import("../services/overseas-products");

// 시험용 가짜 키(UUID 모양 — 진짜 키 아님). 응답·저장소에 이 글자가 나오면 안 됨
const FAKE_KEY = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const SUPPLIER = { businessNumber: "111-22-33333", branchNumber: "", companyName: "㈜두고홀딩스", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };
const today = seoulDateKey();
const thisMonth = today.slice(0, 7);
// 지난달(작성일자 = 지난달 말일 — 이미 지난 날이라 발행할 수 있음)
const month = nextMonthKey(thisMonth, -1);
const writeDate = `${month.replace("-", "")}${String(lastDayOfMonth(month)).padStart(2, "0")}`;
const at = (date: string, hour = 3) => `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`;

const buyer = (id: string, companyName: string, extra: Record<string, unknown>) => ({ id, companyName, representativeName: "대표", businessNumber: null, businessType: "도소매", businessCategory: "농산물", email: null, phone: null, managerName: null, zipCode: null, address: "서울시 강남구 1", addressDetail: null, groupId: null, groupName: null, status: "ACTIVE", orderAcceptType: null, username: null, lastLoginAt: null, joinedAt: null, ...extra });
const BUYERS = [
  buyer("s-green", "그린마켓", { representativeName: "김대표", businessNumber: "123-45-67890", email: "green@example.com" }),
  buyer("s-health", "건강상회", { representativeName: "이대표", businessNumber: "3334455556", address: "대전시 중구 2" }),
  buyer("s-noaddr", "주소없는상회", { representativeName: "박대표", businessNumber: "4445566667", address: null })
];

function line(id: string, date: string, partial: Record<string, unknown>) {
  return { id, orderId: `o-${id}`, orderedAt: at(date), status: "delivered", productId: "bj-apple", productCode: null, productName: "사과 5kg", supplierId: "bj-sup-1", supplierName: "봄날농원", sellerId: "s-green", sellerName: "그린마켓", quantity: 2, netQuantity: 2, supplyPrice: 26000, purchaseCost: 20000, salesShippingFee: 0, purchaseShippingFee: 0, ...partial };
}

function linesFor(target: string) {
  return [
    // 그린마켓: 면세(사과 2 · 배 1 = 90,000원) · 건강상회: 과세(홍삼정 33,000원 → 공급가액 30,000 · 세액 3,000) · 주소없는상회: 과세지만 주소 없음
    line(`${target}-1`, `${target}-05`, {}),
    line(`${target}-2`, `${target}-06`, { productId: "bj-pear", productName: "배 7kg", supplyPrice: 38000, purchaseCost: 30000, quantity: 1, netQuantity: 1 }),
    line(`${target}-3`, `${target}-07`, { productId: "bj-ginseng", productName: "홍삼정", supplyPrice: 33000, purchaseCost: 25000, quantity: 1, netQuantity: 1, sellerId: "s-health", sellerName: "건강상회" }),
    line(`${target}-4`, `${target}-08`, { productId: "bj-ginseng", productName: "홍삼정", supplyPrice: 33000, purchaseCost: 25000, quantity: 1, netQuantity: 1, sellerId: "s-noaddr", sellerName: "주소없는상회" })
  ];
}

const GREEN = { kind: "exempt", partnerKey: "s-green" } as const;
const HEALTH = { kind: "taxable", partnerKey: "s-health" } as const;
const NOADDR = { kind: "taxable", partnerKey: "s-noaddr" } as const;

// ─── 가짜 바로빌: 관리번호마다 상태(1000 임시저장 · 3014 발급완료 · 5031 발급취소)와 국세청 전송 상태를 기억 ───────────
type FakeDoc = { state: number; nts: number; ntsKey?: string };
type Call = { url: string; method: string; body: string };
type RegistMode = "ok" | "throw" | "throw-after" | number;
let calls: Call[] = [];
let fakeDocs: Map<string, FakeDoc>;
let registMode: (body: string) => RegistMode;
/** 실패 코드를 돌려줄 때 바로빌에 임시저장으로 남김(인증서 오류 뒤 남는 문서 흉내) */
let keepTempOnFail = false;
let onRegist: (() => void) | null = null;

function envelope(method: string, inner: string) {
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method}Response xmlns="http://ws.baroservice.com/"><${method}Result>${inner}</${method}Result></${method}Response></soap:Body></soap:Envelope>`;
}

function stateXml(mgtKey: string) {
  const doc = fakeDocs.get(mgtKey);
  if (!doc) return `<MgtKey>${mgtKey}</MgtKey><BarobillState>-21002</BarobillState><IsOpened>0</IsOpened><IsConfirmed>0</IsConfirmed><NTSSendState>0</NTSSendState>`;
  return `<MgtKey>${mgtKey}</MgtKey><InvoiceKey>IK-${mgtKey}</InvoiceKey><BarobillState>${doc.state}</BarobillState><IsOpened>0</IsOpened><IsConfirmed>0</IsConfirmed><RegistDT>20261201100000</RegistDT><WriteDate>${writeDate}</WriteDate><IssueDT>20261201100000</IssueDT><NTSSendState>${doc.nts}</NTSSendState><NTSSendKey>${doc.ntsKey ?? ""}</NTSSendKey><NTSSendResult></NTSSendResult><NTSSendDT></NTSSendDT><NTSResultDT></NTSResultDT>`;
}

const tag = (body: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1] ?? "";

function answer(method: string, body: string): string {
  switch (method) {
    case "GetCorpMemberContacts":
      return "<Contact><ID>doogo_holdings</ID><ContactName>정산 담당</ContactName></Contact>";
    case "GetErrString":
      return "알 수 없는 오류 설명";
    case "RegistAndIssueTaxInvoice": {
      onRegist?.();
      const mgtKey = tag(body, "MgtNum");
      const mode = registMode(body);
      if (mode === "throw") throw new Error("socket hang up");
      if (fakeDocs.has(mgtKey)) return "-11024";
      if (mode === "throw-after") {
        fakeDocs.set(mgtKey, { state: 3014, nts: 1 });
        throw new Error("timeout");
      }
      if (typeof mode === "number") {
        if (keepTempOnFail) fakeDocs.set(mgtKey, { state: 1000, nts: 0 });
        return String(mode);
      }
      fakeDocs.set(mgtKey, { state: 3014, nts: 1 });
      return "1";
    }
    case "GetTaxInvoiceStateEX":
      return stateXml(tag(body, "MgtKey"));
    case "GetTaxInvoiceStatesEX":
      return [...body.matchAll(/<string>([^<]*)<\/string>/g)].map((match) => `<TaxInvoiceStateEX>${stateXml(match[1]!)}</TaxInvoiceStateEX>`).join("");
    case "ProcTaxInvoice": {
      const doc = fakeDocs.get(tag(body, "MgtKey"));
      if (!doc || doc.state !== 3014 || doc.nts !== 1) return "-30001";
      doc.state = 5031;
      return "1";
    }
    case "DeleteTaxInvoice": {
      const mgtKey = tag(body, "MgtKey");
      const doc = fakeDocs.get(mgtKey);
      if (!doc || (doc.state !== 1000 && doc.state !== 5031)) return "-30001";
      fakeDocs.delete(mgtKey);
      return doc.state === 1000 ? "1" : "2";
    }
    case "GetTaxInvoicePopUpURL":
      return "https://testws.barobill.co.kr/popup.asp?k=abc&amp;m=1";
    default:
      throw new Error(`모르는 메서드 ${method}`);
  }
}

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  records.resetTaxInvoiceRecordsForTest();
  barobill.resetBarobillForTest();
  overseasProducts.resetOverseasIndexForTest();
  for (const table of ["baljuora_sales_lines", "baljuora_buyers", "baljuora_sync_jobs", "baljuora_sync_store", "tax_invoice_records"]) await executeSql(`DELETE FROM ${table}`);
  calls = [];
  fakeDocs = new Map();
  registMode = () => "ok";
  keepTempOnFail = false;
  onRegist = null;
  process.env.BAROBILL_CERT_KEY = FAKE_KEY;
  delete process.env.BAROBILL_ENV;
  client.setBarobillTransportForTest(async (url, init) => {
    const method = (init.headers.SOAPAction ?? "").replace(/^"http:\/\/ws\.baroservice\.com\//, "").replace(/"$/, "");
    calls.push({ url, method, body: init.body });
    return { status: 200, text: async () => envelope(method, answer(method, init.body)) };
  });
});

afterEach(() => {
  client.setBarobillTransportForTest(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete process.env.BAROBILL_CERT_KEY;
  delete process.env.BAROBILL_ENV;
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function call<T>(admin: string | null, path: string, method = "GET", body?: unknown) {
  const init = body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = admin ? await fetchWithAuth(app, admin, `/api/baljuora${path}`, init) : await app.fetch(new Request(`http://localhost/api/baljuora${path}`, init));
  const text = await res.text();
  const parsed = JSON.parse(text) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message, text };
}

async function syncSales(admin: string, target = month) {
  const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 3 });
  expect(created.ok, created.message).toBe(true);
  const post = (body: unknown) => app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
  await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
  await post({ final: false, buyers: BUYERS });
  await post({ final: false, productTax: { "bj-apple": false, "bj-pear": false, "bj-ginseng": true } });
  await post({ final: false, salesLines: linesFor(target) });
  await post({ final: true, salesDone: { complete: true } });
}

async function setup(admin: string, options: { supplier?: Record<string, unknown>; target?: string } = {}) {
  await syncSales(admin, options.target);
  const hometax = await call(admin, "/admin/hometax/settings", "PUT", { supplier: { ...SUPPLIER, ...options.supplier }, receiptType: "01", vatIncluded: true, includeShipping: true });
  expect(hometax.ok, hometax.message).toBe(true);
  const saved = await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings", contactName: "정산 담당", contactPhone: "02-123-4567", testEmail: "me@doogo.test" });
  expect(saved.ok, saved.message).toBe(true);
  calls = [];
}

type Doc = { mgtKey: string; attempt: number; env: string; kind: string; partnerKey: string; recordId: string | null; result: string; state: number | null; ntsState: number | null; ntsSendKey: string | null; email: string | null; total: number; message: string | null };
type Docs = { env: string; docs: Doc[]; checkedAt: string | null; needsCheck: boolean };
type Outcome = { kind: string; partnerKey: string; result: string; ok: boolean; mgtKey: string | null; code: number | null; message: string; late: boolean };
type Issue = { env: string; batchId: string; outcomes: Outcome[]; remaining: Array<{ kind: string; partnerKey: string }>; docs: Docs };
type Range = { from: string; to: string } | null;
type Preview = { env: string; writeDate: string | null; supplierProblems: string[]; notReady: string | null; items: Array<{ kind: string; partnerKey: string; partnerName: string; supply: number; tax: number; total: number; writeDate: string; receiptType: string; sendTo: string | null; buyerEmail: string | null; blocked: string | null; warnings: string[]; lastDoc: Doc | null; range: Range; overseas: number }>; notFound: number; missing: Array<{ kind: string; partnerKey: string; partnerName: string; reason: string }>; issuable: number; testEmail: string | null; inProgress?: boolean; limitDate?: string | null };
type Period = { recordId: string; from: string; to: string; status: string; method: string | null; total: number; currentTotal?: number };
type MonthView = { inProgress?: boolean; limitDate?: string | null; overseasLines?: number; items: Array<{ kind: string; partnerKey: string; status: string | null; method: string | null; approvalNumber: string | null; recordId: string | null; issuedAt: string | null; total: number; range?: Range; firstOpen?: string | null; periods?: Period[]; overseas?: number }> };

const issue = (admin: string, targets: unknown[], extra: Record<string, unknown> = {}) => call<Issue>(admin, "/admin/tax-invoices/barobill/issue", "POST", { side: "sales", month, targets, ...extra });
const preview = (admin: string, targets: unknown[], target = month) => call<Preview>(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "sales", month: target, targets });
const monthView = (admin: string) => call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);
const registCalls = () => calls.filter((item) => item.method === "RegistAndIssueTaxInvoice");

function order(body: string, names: string[]) {
  const positions = names.map((name) => body.indexOf(`<${name}>`));
  expect(positions.every((position) => position >= 0), `칸이 모두 있어야 함: ${names.join(",")}`).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
}

describe("바로빌로 발행 — 시험 서버", () => {
  it("미리보기 → 발행: WSDL 칸 순서·값 그대로, 메일은 시험 발행 받는 메일로, 세금계산서 기록은 그대로", async () => {
    const admin = await adminToken();
    await setup(admin);

    const seen = await preview(admin, [HEALTH, GREEN, NOADDR, { kind: "taxable", partnerKey: "s-none" }]);
    expect(seen.status, seen.message).toBe(200);
    expect(seen.data).toMatchObject({ env: "test", writeDate, supplierProblems: [], notReady: null, notFound: 1, issuable: 2, testEmail: "me@doogo.test" });
    const green = seen.data.items.find((item) => item.partnerKey === "s-green")!;
    expect(green).toMatchObject({ kind: "exempt", total: 90000, supply: 90000, tax: 0, sendTo: "me@doogo.test", buyerEmail: "green@example.com", blocked: null });
    expect(seen.data.items.find((item) => item.partnerKey === "s-health")).toMatchObject({ kind: "taxable", supply: 30000, tax: 3000, total: 33000, blocked: null });
    expect(seen.data.items.find((item) => item.partnerKey === "s-noaddr")!.blocked).toContain("주소");
    // 미리보기는 바로빌에 묻지 않음
    expect(calls).toHaveLength(0);

    const done = await issue(admin, [HEALTH, GREEN, NOADDR]);
    expect(done.status, done.message).toBe(200);
    expect(done.data.env).toBe("test");
    expect(done.data.remaining).toEqual([]);
    expect(done.data.outcomes.map((item) => [item.partnerKey, item.result])).toEqual([["s-health", "issued"], ["s-green", "issued"], ["s-noaddr", "skipped"]]);
    for (const outcome of done.data.outcomes.filter((item) => item.ok)) expect(outcome.mgtKey).toMatch(/^DT[0-9A-F]{22}$/);
    expect(done.text).not.toContain(FAKE_KEY);

    // 요청 모양: 시험 서버 주소 · TaxInvoice 칸 순서(WSDL) · 공급자/공급받는자 칸 순서 · 값
    const sent = registCalls();
    expect(sent).toHaveLength(2);
    expect(sent[0]!.url).toBe("https://testws.baroservice.com/TI.asmx");
    const taxable = sent[0]!.body;
    order(taxable, ["CERTKEY", "CorpNum", "Invoice", "SendSMS", "ForceIssue"]);
    order(taxable, ["InvoicerParty", "InvoiceeParty", "IssueDirection", "TaxInvoiceType", "TaxType", "TaxCalcType", "PurposeType", "WriteDate", "AmountTotal", "TaxTotal", "TotalAmount", "TaxInvoiceTradeLineItems"]);
    const invoicer = /<InvoicerParty>([\s\S]*?)<\/InvoicerParty>/.exec(taxable)![1]!;
    order(invoicer, ["ContactID", "CorpNum", "MgtNum", "CorpName", "CEOName", "Addr", "BizClass", "BizType", "ContactName", "TEL", "Email"]);
    expect(invoicer).toContain("<ContactID>doogo_holdings</ContactID>");
    expect(invoicer).toContain("<CorpNum>1112233333</CorpNum>");
    // "㈜"는 바로빌이 받지 않아 "(주)"로
    expect(invoicer).toContain("<CorpName>(주)두고홀딩스</CorpName>");
    expect(invoicer).toContain("<ContactName>정산 담당</ContactName>");
    expect(invoicer).toContain("<Email>tax@doogo.test</Email>");
    const invoicee = /<InvoiceeParty>([\s\S]*?)<\/InvoiceeParty>/.exec(taxable)![1]!;
    order(invoicee, ["CorpNum", "CorpName", "CEOName", "Addr", "ContactName", "Email"]);
    expect(invoicee).toContain("<CorpNum>3334455556</CorpNum>");
    expect(invoicee).toContain("<Addr>대전시 중구 2</Addr>");
    expect(invoicee).toContain("<Email>me@doogo.test</Email>");
    expect(taxable).toContain("<IssueDirection>1</IssueDirection><TaxInvoiceType>1</TaxInvoiceType><TaxType>1</TaxType><TaxCalcType>1</TaxCalcType><PurposeType>1</PurposeType>");
    expect(taxable).toContain(`<WriteDate>${writeDate}</WriteDate><AmountTotal>30000</AmountTotal><TaxTotal>3000</TaxTotal><TotalAmount>33000</TotalAmount>`);
    const item = /<TaxInvoiceTradeLineItem>([\s\S]*?)<\/TaxInvoiceTradeLineItem>/.exec(taxable)![1]!;
    order(item, ["PurchaseExpiry", "Name", "ChargeableUnit", "UnitPrice", "Amount", "Tax"]);
    expect(tagOf(item, "PurchaseExpiry").slice(0, 6)).toBe(writeDate.slice(0, 6));
    expect(taxable).toContain("<SendSMS>false</SendSMS><ForceIssue>false</ForceIssue>");
    // 면세 계산서: 형태 2 · 과세형태 3 · 세액 0 · 거래처 메일(green@example.com)은 보내지 않음
    const exempt = sent[1]!.body;
    expect(exempt).toContain("<TaxInvoiceType>2</TaxInvoiceType><TaxType>3</TaxType>");
    expect(exempt).toContain("<AmountTotal>90000</AmountTotal><TaxTotal>0</TaxTotal><TotalAmount>90000</TotalAmount>");
    expect(exempt).not.toContain("green@example.com");
    expect(exempt).toContain("<Email>me@doogo.test</Email>");

    // 시험 서버는 세금계산서 기록을 바꾸지 않음
    const rows = await executeSql("SELECT COUNT(*) AS count FROM tax_invoice_records");
    expect(Number((rows.rows[0] as Record<string, unknown>).count)).toBe(0);
    const view = await monthView(admin);
    expect(view.data.items.map((row) => [row.partnerKey, row.status])).toEqual(expect.arrayContaining([["s-health", null], ["s-green", null]]));

    // 발행 내역(시험 서버)
    const docs = await call<Docs>(admin, `/admin/tax-invoices/barobill/docs?side=sales&month=${month}`);
    expect(docs.data.env).toBe("test");
    expect(docs.data.docs.map((doc) => [doc.partnerKey, doc.result, doc.recordId, doc.email])).toEqual(expect.arrayContaining([["s-health", "issued", null, "me@doogo.test"], ["s-green", "issued", null, "me@doogo.test"]]));
    expect(docs.data.needsCheck).toBe(true);

    // 시험 서버는 같은 거래처를 다시 발행할 수 있음(안내만)
    const again = await preview(admin, [GREEN]);
    expect(again.data.items[0]!.blocked).toBeNull();
    expect(again.data.items[0]!.warnings.join(" ")).toContain("시험 서버에 이미 발행");
    const second = await issue(admin, [GREEN]);
    expect(second.data.outcomes[0]!.result).toBe("issued");
    expect(second.data.docs.docs.filter((doc) => doc.partnerKey === "s-green")).toHaveLength(2);
  });

  it("상태 새로 확인: 국세청 전송 완료면 승인번호, 바로빌에서 취소했으면 취소 · 바로빌에서 보기 주소", async () => {
    const admin = await adminToken();
    await setup(admin);
    const done = await issue(admin, [HEALTH, GREEN]);
    const [health, green] = done.data.outcomes;
    fakeDocs.get(health!.mgtKey!)!.nts = 4;
    fakeDocs.get(health!.mgtKey!)!.ntsKey = "20261130-41000012-12345678";
    fakeDocs.get(green!.mgtKey!)!.state = 5031;
    calls = [];
    const checked = await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });
    expect(checked.status, checked.message).toBe(200);
    expect(calls.map((item) => item.method)).toEqual(["GetTaxInvoiceStatesEX"]);
    expect(calls[0]!.body).toContain(`<MgtKeyList><string>${health!.mgtKey}</string><string>${green!.mgtKey}</string></MgtKeyList>`);
    const byKey = new Map(checked.data.docs.map((doc) => [doc.mgtKey, doc]));
    expect(byKey.get(health!.mgtKey!)).toMatchObject({ result: "issued", state: 3014, ntsState: 4, ntsSendKey: "20261130-41000012-12345678" });
    expect(byKey.get(green!.mgtKey!)).toMatchObject({ result: "cancelled", state: 5031 });
    expect(checked.data.checkedAt).not.toBeNull();
    expect(checked.data.needsCheck).toBe(false);

    // 끝난 것만 남으면 다시 확인해도 바로빌에 묻지 않음
    calls = [];
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });
    expect(calls).toHaveLength(0);

    const url = await call<{ url: string; env: string }>(admin, "/admin/tax-invoices/barobill/doc-url", "POST", { side: "sales", month, mgtKey: health!.mgtKey });
    expect(url.status, url.message).toBe(200);
    expect(url.data).toEqual({ url: "https://testws.barobill.co.kr/popup.asp?k=abc&m=1", env: "test" });
    const popup = calls.find((item) => item.method === "GetTaxInvoicePopUpURL")!;
    order(popup.body, ["CERTKEY", "CorpNum", "MgtKey", "ID", "PWD"]);
    expect(popup.body).toContain("<ID>doogo_holdings</ID>");
    // 우리 발행이 아닌 관리번호는 열지 않음
    const other = await call(admin, "/admin/tax-invoices/barobill/doc-url", "POST", { side: "sales", month, mgtKey: "DTNOTOURS" });
    expect(other.status).toBe(404);
  });
});

function tagOf(body: string, name: string) {
  return tag(body, name);
}

describe("바로빌로 발행 — 운영 서버", () => {
  it("기록 발행 완료 → 승인번호 → 이미 발행이면 막음 → 국세청 전송 전 취소 → 발행 전 → 다시 발행은 새 관리번호(DR02)", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    await setup(admin);
    const done = await issue(admin, [GREEN, HEALTH]);
    expect(done.status, done.message).toBe(200);
    expect(done.data.env).toBe("live");
    expect(done.data.outcomes.map((item) => item.result)).toEqual(["issued", "issued"]);
    expect(registCalls()[0]!.url).toBe("https://ws.baroservice.com/TI.asmx");
    // 운영은 거래처 메일로
    expect(registCalls()[0]!.body).toContain("<Email>green@example.com</Email>");

    let view = await monthView(admin);
    const greenRow = view.data.items.find((row) => row.partnerKey === "s-green")!;
    const healthRow = view.data.items.find((row) => row.partnerKey === "s-health")!;
    expect(greenRow).toMatchObject({ status: "issued", method: "barobill", issuedAt: today });
    expect(healthRow).toMatchObject({ status: "issued", method: "barobill" });
    // 관리번호 = 기록 id로(같은 기록을 두 번 발행하지 않게)
    expect(done.data.outcomes[0]!.mgtKey).toBe(barobillMgtKey(greenRow.recordId!));
    expect(done.data.outcomes[1]!.mgtKey).toBe(barobillMgtKey(healthRow.recordId!));

    // 이미 발행(그 달 전체): 미리보기에서 '모두 발행했어요'로 빼고, 발행을 눌러도 바로빌에 보내지 않음
    const seen = await preview(admin, [GREEN]);
    expect(seen.data.items).toHaveLength(0);
    expect(seen.data.issuable).toBe(0);
    expect(seen.data.missing).toEqual([expect.objectContaining({ kind: "exempt", partnerKey: "s-green" })]);
    expect(seen.data.missing[0]!.reason).toContain("모두 발행했어요");
    calls = [];
    const again = await issue(admin, [GREEN]);
    expect(again.data.outcomes[0]).toMatchObject({ result: "skipped", partnerKey: "s-green" });
    expect(again.data.outcomes[0]!.message).toContain("모두 발행했어요");
    expect(registCalls()).toHaveLength(0);

    // 국세청 전송 완료 → 승인번호가 기록에
    fakeDocs.get(done.data.outcomes[0]!.mgtKey!)!.nts = 4;
    fakeDocs.get(done.data.outcomes[0]!.mgtKey!)!.ntsKey = "20261130-41000012-12345678";
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });
    view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-green")).toMatchObject({ status: "issued", approvalNumber: "20261130-41000012-12345678" });

    // 국세청으로 보낸 뒤에는 취소할 수 없음
    const late = await call(admin, "/admin/tax-invoices/barobill/cancel", "POST", { side: "sales", month, mgtKey: done.data.outcomes[0]!.mgtKey });
    expect(late.status).toBe(409);
    expect(late.message).toContain("국세청으로 이미 전송");

    // 국세청 전송 전 → 발행 취소 → 기록은 바로빌 발행 전으로
    calls = [];
    const cancelled = await call<Docs>(admin, "/admin/tax-invoices/barobill/cancel", "POST", { side: "sales", month, mgtKey: done.data.outcomes[1]!.mgtKey, memo: "금액 정정" });
    expect(cancelled.status, cancelled.message).toBe(200);
    const proc = calls.find((item) => item.method === "ProcTaxInvoice")!;
    order(proc.body, ["CERTKEY", "CorpNum", "MgtKey", "ProcType", "Memo"]);
    expect(proc.body).toContain("<ProcType>ISSUE_CANCEL</ProcType><Memo>금액 정정</Memo>");
    expect(cancelled.data.docs.find((doc) => doc.mgtKey === done.data.outcomes[1]!.mgtKey)).toMatchObject({ result: "cancelled", state: 5031 });
    view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-health")).toMatchObject({ status: "prepared", method: "barobill" });

    // 다시 발행: 같은 기록 · 취소한 관리번호는 못 쓰므로 DR02
    const reissued = await issue(admin, [HEALTH]);
    expect(reissued.data.outcomes[0]!.result).toBe("issued");
    expect(reissued.data.outcomes[0]!.mgtKey).toBe(barobillRecordMgtKey(healthRow.recordId!, 2));
    expect(reissued.data.outcomes[0]!.mgtKey).toMatch(/^DR02/);
    view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-health")).toMatchObject({ status: "issued", recordId: healthRow.recordId });
  });

  it("응답을 못 받은 발행은 '결과 모름' → 다시 누르면 바로빌 상태로 알아냄(이미 발행이면 보내지 않음 · 없으면 같은 관리번호로)", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    await setup(admin);
    // ① 바로빌은 발행했는데 응답이 끊김
    registMode = () => "throw-after";
    const first = await issue(admin, [GREEN]);
    expect(first.data.outcomes[0]).toMatchObject({ result: "unknown" });
    expect(first.data.outcomes[0]!.message).toContain("상태 새로 확인");
    let view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-green")).toMatchObject({ status: "prepared", method: "barobill" });
    const seen = await preview(admin, [GREEN]);
    expect(seen.data.items[0]!.warnings.join(" ")).toContain("지난번 발행 결과를 몰라요");
    registMode = () => "ok";
    calls = [];
    const second = await issue(admin, [GREEN]);
    expect(second.data.outcomes[0]!.result).toBe("skipped");
    expect(second.data.outcomes[0]!.message).toContain("이미 발행돼 있었어요");
    expect(registCalls()).toHaveLength(0);
    view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-green")).toMatchObject({ status: "issued" });

    // ② 바로빌에 닿지도 못함 → 다시 누르면 바로빌에 없음을 확인하고 같은 관리번호로 보냄
    registMode = () => "throw";
    const lost = await issue(admin, [HEALTH]);
    expect(lost.data.outcomes[0]!.result).toBe("unknown");
    registMode = () => "ok";
    calls = [];
    const retried = await issue(admin, [HEALTH]);
    expect(calls.map((item) => item.method)).toEqual(["GetCorpMemberContacts", "GetTaxInvoiceStateEX", "RegistAndIssueTaxInvoice"]);
    expect(retried.data.outcomes[0]).toMatchObject({ result: "issued", mgtKey: lost.data.outcomes[0]!.mgtKey });
  });

  it("바로빌이 거절하면 실패 · 가산세(-26012)는 '가산세가 있어도 발급'(ForceIssue)으로 · 임시저장으로 남은 관리번호(-11024)는 지우고 다시", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    await setup(admin);
    registMode = (body) => (body.includes("<ForceIssue>true</ForceIssue>") ? "ok" : -26012);
    const late = await issue(admin, [GREEN]);
    expect(late.data.outcomes[0]).toMatchObject({ result: "failed", code: -26012, late: true });
    expect(late.data.outcomes[0]!.message).toContain("가산세");
    let view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-green")).toMatchObject({ status: "prepared" });
    const forced = await issue(admin, [GREEN], { force: true });
    expect(forced.data.outcomes[0]).toMatchObject({ result: "issued", mgtKey: late.data.outcomes[0]!.mgtKey });

    // 인증서 오류(-26001) 뒤 바로빌에 임시저장으로 남은 관리번호 → 다음 발행은 -11024 → 지우고 같은 관리번호로 다시
    registMode = () => -26001;
    keepTempOnFail = true;
    const cert = await issue(admin, [HEALTH]);
    expect(cert.data.outcomes[0]).toMatchObject({ result: "failed", code: -26001 });
    expect(cert.data.outcomes[0]!.message).toContain("공동인증서");
    registMode = () => "ok";
    keepTempOnFail = false;
    calls = [];
    const fixed = await issue(admin, [HEALTH]);
    expect(calls.map((item) => item.method)).toEqual(["GetCorpMemberContacts", "RegistAndIssueTaxInvoice", "GetTaxInvoiceStateEX", "DeleteTaxInvoice", "RegistAndIssueTaxInvoice"]);
    expect(fixed.data.outcomes[0]).toMatchObject({ result: "issued", mgtKey: cert.data.outcomes[0]!.mgtKey });
    view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-health")).toMatchObject({ status: "issued" });
  });

  it("한 번에 20초까지만 보내고 나머지는 remaining(화면이 이어서 부름) · 기록에는 거래처 이름·메일이 없음", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    await setup(admin);
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    onRegist = () => {
      now += 21_000;
    };
    const logs: string[] = [];
    vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const first = await issue(admin, [GREEN, HEALTH]);
    expect(first.data.outcomes.map((item) => [item.partnerKey, item.result])).toEqual([["s-green", "issued"]]);
    expect(first.data.remaining).toEqual([HEALTH]);
    const rest = await issue(admin, first.data.remaining, { batchId: first.data.batchId });
    expect(rest.data.outcomes.map((item) => [item.partnerKey, item.result])).toEqual([["s-health", "issued"]]);
    const issueLogs = logs.filter((text) => text.includes("[barobill] issue"));
    expect(issueLogs).toHaveLength(2);
    for (const text of issueLogs) {
      expect(text).not.toMatch(/그린마켓|건강상회|green@example\.com|doogo_holdings|DG[0-9A-F]{6}/);
    }
  });
});

describe("바로빌로 발행 — 막는 것", () => {
  it("매입처에 매출처 종류를 고르면 400 · 공급자 이메일 없음 400 · 로그인 없음 401", async () => {
    const admin = await adminToken();
    await setup(admin, { supplier: { email: "" } });
    // 매입처는 판매 수수료(commission)만 — 매출처 종류(과세·면세)는 고른 것이 없는 것과 같음
    const purchase = await call(admin, "/admin/tax-invoices/barobill/issue", "POST", { side: "purchase", month, targets: [GREEN] });
    expect(purchase.status).toBe(400);
    expect(purchase.message).toContain("골라 주세요");
    const noEmail = await issue(admin, [GREEN]);
    expect(noEmail.status).toBe(400);
    expect(noEmail.message).toContain("공급자 이메일");
    const seen = await preview(admin, [GREEN]);
    expect(seen.data.supplierProblems.join(" ")).toContain("공급자 이메일");
    expect(registCalls()).toHaveLength(0);

    const unauthorized = await call(null, "/admin/tax-invoices/barobill/issue", "POST", { side: "sales", month, targets: [GREEN] });
    expect(unauthorized.status).toBe(401);
    const docs = await call(null, `/admin/tax-invoices/barobill/docs?side=sales&month=${month}`);
    expect(docs.status).toBe(401);
  });
});

// 2026-12-10 관리자 요청 "누구는 바로바로 발행해 달라고 해 — 12월 1일~11일까지 발행하면, 이어서 쉽게 12일부터 발행할 수 있게"
describe("바로빌로 발행 — 이번 달(진행 중) 기간 발행", () => {
  const day = (value: number) => `${thisMonth}-${String(value).padStart(2, "0")}`;
  const ymd = (value: number) => day(value).replace(/-/g, "");

  it("오늘까지(또는 고른 끝날까지) 한 장 → 다음은 그다음 날부터 · 기간마다 기록 · 작성일자 = 기간 끝날", async () => {
    // 이번 달 11일 한낮(한국)으로 시계를 맞춤 — 판매는 5·6·7·8일
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${day(11)}T03:00:00.000Z`));
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    await setup(admin, { target: thisMonth });

    const first = await call<Preview>(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "sales", month: thisMonth, targets: [GREEN] });
    expect(first.status, first.message).toBe(200);
    expect(first.data).toMatchObject({ inProgress: true, limitDate: day(11), issuable: 1 });
    expect(first.data.items[0]).toMatchObject({ partnerKey: "s-green", range: { from: day(1), to: day(11) }, writeDate: ymd(11), total: 90000, blocked: null });

    // 끝날을 5일로: 사과(5일)만 — 52,000원 · 작성일자 5일
    const toFive = await call<Preview>(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "sales", month: thisMonth, targets: [{ ...GREEN, to: day(5) }] });
    expect(toFive.data.items[0]).toMatchObject({ range: { from: day(1), to: day(5) }, writeDate: ymd(5), total: 52000 });
    const issuedFive = await call<Issue>(admin, "/admin/tax-invoices/barobill/issue", "POST", { side: "sales", month: thisMonth, targets: [{ ...GREEN, to: day(5) }] });
    expect(issuedFive.status, issuedFive.message).toBe(200);
    expect(issuedFive.data.outcomes[0]).toMatchObject({ result: "issued", partnerKey: "s-green", range: { from: day(1), to: day(5) } });
    const sent = registCalls().at(-1)!.body;
    expect(sent).toContain(`<WriteDate>${ymd(5)}</WriteDate>`);
    expect(sent).toContain("<AmountTotal>52000</AmountTotal>");

    // 다음은 6일부터 오늘(11일)까지 — 배(6일) 38,000원
    const next = await call<Preview>(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "sales", month: thisMonth, targets: [GREEN] });
    expect(next.data.items[0]).toMatchObject({ range: { from: day(6), to: day(11) }, writeDate: ymd(11), total: 38000 });
    // 이미 낸 날(5일) 앞으로 끝날을 고르면 낼 것이 없다고 알려 줌
    const before = await call<Preview>(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "sales", month: thisMonth, targets: [{ ...GREEN, to: day(4) }] });
    expect(before.data.items).toHaveLength(0);
    expect(before.data.missing[0]!.reason).toContain("이미 발행했어요");
    const issuedRest = await call<Issue>(admin, "/admin/tax-invoices/barobill/issue", "POST", { side: "sales", month: thisMonth, targets: [GREEN] });
    expect(issuedRest.data.outcomes[0]).toMatchObject({ result: "issued", range: { from: day(6), to: day(11) } });
    // 두 장은 서로 다른 관리번호(기간마다 기록이 따로)
    expect(issuedRest.data.outcomes[0]!.mgtKey).not.toBe(issuedFive.data.outcomes[0]!.mgtKey);

    // 오늘까지 다 냈으면: 다음은 12일부터
    const done = await call<Preview>(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "sales", month: thisMonth, targets: [GREEN] });
    expect(done.data.items).toHaveLength(0);
    expect(done.data.missing[0]!.reason).toContain(`${Number(thisMonth.slice(5))}월 12일부터`);
    calls = [];
    const again = await call<Issue>(admin, "/admin/tax-invoices/barobill/issue", "POST", { side: "sales", month: thisMonth, targets: [GREEN] });
    expect(again.data.outcomes[0]).toMatchObject({ result: "skipped" });
    expect(registCalls()).toHaveLength(0);

    // 발행 칸: 이번 달 진행 중 · 그린마켓은 기간 두 장(발행 완료) · 다른 매출처는 1일부터 그대로
    const view = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${thisMonth}`);
    expect(view.data).toMatchObject({ inProgress: true, limitDate: day(11) });
    const green = view.data.items.find((row) => row.partnerKey === "s-green")!;
    expect(green.periods?.map((period) => [period.from, period.to, period.status, period.method])).toEqual([[day(1), day(5), "issued", "barobill"], [day(6), day(11), "issued", "barobill"]]);
    // 다음에 낼 첫날 = 12일(오늘 뒤라 지금은 낼 것이 없음)
    expect(green.firstOpen).toBe(day(12));
    expect(green.range ?? null).toBe(null);
    const health = view.data.items.find((row) => row.partnerKey === "s-health")!;
    expect(health).toMatchObject({ kind: "taxable", total: 33000, range: { from: day(1), to: day(11) } });
    expect(health.periods ?? []).toEqual([]);
  });

  it("지난달은 그 달 말일까지 한 장(작성일자 말일) — 이번 달 기간 발행과 따로", async () => {
    const admin = await adminToken();
    await setup(admin);
    const seen = await preview(admin, [GREEN, HEALTH]);
    expect(seen.data.inProgress).toBe(false);
    expect(seen.data.items.map((item) => [item.partnerKey, item.writeDate, item.range])).toEqual([
      ["s-green", writeDate, { from: `${month}-01`, to: `${month}-${String(lastDayOfMonth(month)).padStart(2, "0")}` }],
      ["s-health", writeDate, { from: `${month}-01`, to: `${month}-${String(lastDayOfMonth(month)).padStart(2, "0")}` }]
    ]);
  });
});

// 2026-12-10 관리자 요청 "판매 수수료 10% 공급사 — 공급사가 10%를 입금하면 두고홀딩스가 영업 대행 수수료 세금계산서를 바로빌로"
describe("바로빌로 발행 — 매입처 판매 수수료", () => {
  async function commissionSupplier(admin: string) {
    await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-spring', '봄날농원', 1)");
    const res = await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-spring/settlement", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "commission", commissionRate: 10, cycle: "monthly" }) });
    expect(res.status).toBe(200);
    await executeSql("UPDATE suppliers SET businessNumber = ?, representative = ?, address = ?, email = ? WHERE id = 'sup-spring'", ["222-33-44444", "봄대표", "충북 청주시 1", "spring@example.com"]);
  }
  const COMMISSION = { kind: "commission", partnerKey: "봄날농원" } as const;

  it("미리보기(청구 · 공급사 메일) → 운영 발행 → 기록 발행 완료(바로빌) → 다시 누르면 보내지 않음", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    await setup(admin);
    await commissionSupplier(admin);

    const seen = await call<Preview>(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "purchase", month, targets: [COMMISSION] });
    expect(seen.status, seen.message).toBe(200);
    // 봄날농원 판매 대금 156,000원(사과 52,000 · 배 38,000 · 홍삼정 33,000 × 2) × 10% = 15,600원(부가세 포함)
    expect(seen.data.items).toEqual([expect.objectContaining({ kind: "commission", partnerKey: "봄날농원", total: 15600, supply: 14182, tax: 1418, receiptType: "02", buyerEmail: "spring@example.com", blocked: null })]);
    expect(seen.data.items[0]!.warnings.join(" ")).toContain("청구");

    const done = await call<Issue>(admin, "/admin/tax-invoices/barobill/issue", "POST", { side: "purchase", month, targets: [COMMISSION] });
    expect(done.status, done.message).toBe(200);
    expect(done.data.outcomes[0]).toMatchObject({ result: "issued", partnerKey: "봄날농원" });
    const body = registCalls().at(-1)!.body;
    expect(body).toContain("<PurposeType>2</PurposeType>");
    expect(body).toContain("<Email>spring@example.com</Email>");
    const invoicee = /<InvoiceeParty>([\s\S]*?)<\/InvoiceeParty>/.exec(body)![1]!;
    expect(invoicee).toContain("<CorpNum>2223344444</CorpNum>");

    const view = await call<MonthView>(admin, `/admin/tax-invoices/month?side=purchase&month=${month}`);
    expect(view.data.items.find((row) => row.partnerKey === "봄날농원")).toMatchObject({ status: "issued", method: "barobill" });
    const docs = await call<Docs>(admin, `/admin/tax-invoices/barobill/docs?side=purchase&month=${month}`);
    expect(docs.data.docs.map((doc) => [doc.kind, doc.partnerKey, doc.result])).toEqual([["commission", "봄날농원", "issued"]]);

    calls = [];
    const again = await call<Issue>(admin, "/admin/tax-invoices/barobill/issue", "POST", { side: "purchase", month, targets: [COMMISSION] });
    expect(again.data.outcomes[0]!.result).toBe("skipped");
    expect(registCalls()).toHaveLength(0);
  });
});

// 2026-12-10 관리자 요청 "해외 상품(🛒 해외직구 · ✈️ 해외 건강식품)은 전자계산서(면세) — 과세·영세율 전자세금계산서가 아님"
describe("해외 상품은 계산서(면세)", () => {
  it("🛒 해외직구 상품은 과세 상품이어도 계산서로 — 12월 판매부터", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${thisMonth}-11T03:00:00.000Z`));
    const admin = await adminToken();
    await executeSql("INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES ('cat-direct', '🛒 해외직구', 'overseas', 110, 1)");
    await executeSql("INSERT INTO products (id, productCode, name, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES ('baljuora-bj-ginseng', 'BJ-GINSENG', '홍삼정', 25000, 33000, 33000, NULL, 'autonomous', 'overseas', 'cat-direct', 1, 0, 1, 1)");
    overseasProducts.resetOverseasIndexForTest();
    await setup(admin, { target: thisMonth });

    const view = await call<MonthView>(admin, `/admin/tax-invoices/month?side=sales&month=${thisMonth}`);
    expect(view.status, view.text).toBe(200);
    // 건강상회 홍삼정(과세 상품) → 해외직구라 계산서(면세): 공급가액 = 금액 그대로 · 세액 0
    expect(view.data.overseasLines).toBe(2);
    const health = view.data.items.find((row) => row.partnerKey === "s-health")!;
    expect(health).toMatchObject({ kind: "exempt", total: 33000, overseas: 1 });
    expect(view.data.items.some((row) => row.kind === "taxable" && row.partnerKey === "s-health")).toBe(false);
    const seen = await preview(admin, [{ kind: "exempt", partnerKey: "s-health" }], thisMonth);
    expect(seen.data.items[0]).toMatchObject({ kind: "exempt", supply: 33000, tax: 0, total: 33000, overseas: 1 });
  });
});

// ─── 수정세금계산서(2026-12-11 관리자 요청 "국세청 발행을 했는데 수정 계산서 발급을 해야 한다면, 수정 계산서 발급으로") ───
describe("수정세금계산서(국세청 전송 뒤) — 운영 서버", () => {
  type ModifyPreview = { env: string; code: string; original: { mgtKey: string; writeDate: string; total: number; ntsSendKey: string | null }; net: { supply: number; tax: number; total: number }; current: { total: number } | null; lines: Array<{ part: string; writeDate: string; supply: number; tax: number; total: number; itemCount: number; businessNumber: string | null }>; sendTo: string | null; blocked: string | null; warnings: string[]; defaults: { amount: number; writeDate: string }; minDate: string; maxDate: string };
  type ModifyDoc = Doc & { supply: number; tax: number; writeDate: string; modify?: { code: string; part: string; originalMgtKey: string; originalNtsSendKey: string; recordId: string | null; batchId: string } | null };
  type ModifyIssue = { env: string; batchId: string; outcomes: Outcome[]; docs: { docs: ModifyDoc[] } };
  const NTS_KEY = "202612114100001212345678";
  const modifyPreview = (admin: string, body: Record<string, unknown>) => call<ModifyPreview>(admin, "/admin/tax-invoices/barobill/modify/preview", "POST", { side: "sales", month, ...body });
  const modifyIssue = (admin: string, body: Record<string, unknown>) => call<ModifyIssue>(admin, "/admin/tax-invoices/barobill/modify", "POST", { side: "sales", month, ...body });

  async function issuedPair(admin: string) {
    await setup(admin);
    const done = await issue(admin, [GREEN, HEALTH]);
    expect(done.data.outcomes.map((item) => item.result)).toEqual(["issued", "issued"]);
    const view = await monthView(admin);
    const green = { mgtKey: done.data.outcomes[0]!.mgtKey!, recordId: view.data.items.find((row) => row.partnerKey === "s-green")!.recordId! };
    const health = { mgtKey: done.data.outcomes[1]!.mgtKey!, recordId: view.data.items.find((row) => row.partnerKey === "s-health")!.recordId! };
    return { green, health };
  }

  it("전송 전이면 '발행 취소'로 · 전송 뒤 공급가액 변동(−) 1장: ModifyCode·당초 승인번호(비고1)·WSDL 순서 · 당초 기록은 그대로", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    const { health } = await issuedPair(admin);

    // 국세청 전송 전: 수정세금계산서 대신 발행 취소
    const early = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "2", amount: -11000 });
    expect(early.status, early.message).toBe(200);
    expect(early.data.blocked).toContain("발행 취소");
    expect(early.data.lines).toEqual([]);

    // 국세청 전송 완료 → 승인번호
    fakeDocs.get(health.mgtKey)!.nts = 4;
    fakeDocs.get(health.mgtKey)!.ntsKey = NTS_KEY;
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });

    const seen = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "2", amount: -11000, writeDate: today });
    expect(seen.data.blocked).toBeNull();
    expect(seen.data).toMatchObject({ env: "live", code: "2", original: { mgtKey: health.mgtKey, writeDate, total: 33000, ntsSendKey: NTS_KEY }, net: { total: 33000 }, current: { total: 33000 }, minDate: `${writeDate.slice(0, 4)}-${writeDate.slice(4, 6)}-${writeDate.slice(6, 8)}`, maxDate: today });
    expect(seen.data.lines).toEqual([expect.objectContaining({ part: "delta", writeDate: today.replace(/-/g, ""), supply: -10000, tax: -1000, total: -11000, itemCount: 1, businessNumber: "3334455556" })]);
    expect(seen.data.warnings.join(" ")).toContain("메일 주소가 없어");
    // 미리보기는 바로빌에 묻지 않음
    calls = [];
    await modifyPreview(admin, { mgtKey: health.mgtKey, code: "3" });
    expect(calls).toHaveLength(0);
    // 작성일자는 당초 작성일자 ~ 오늘
    const future = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "2", amount: -1000, writeDate: "2099-01-01" });
    expect(future.data.blocked).toContain("작성일자");

    calls = [];
    const issued = await modifyIssue(admin, { mgtKey: health.mgtKey, code: "2", amount: -11000, writeDate: today });
    expect(issued.status, issued.message).toBe(200);
    expect(issued.data.outcomes).toEqual([expect.objectContaining({ result: "issued", ok: true, mgtKey: barobillModifyMgtKey(health.mgtKey, 1) })]);
    expect(issued.text).not.toContain(FAKE_KEY);
    // 당초 상태를 먼저 새로 묻고 → 발행
    expect(calls.map((item) => item.method).filter((method) => method !== "GetCorpMemberContacts")).toEqual(["GetTaxInvoiceStateEX", "RegistAndIssueTaxInvoice"]);
    const body = registCalls()[0]!.body;
    order(body, ["InvoicerParty", "InvoiceeParty", "IssueDirection", "TaxInvoiceType", "TaxType", "TaxCalcType", "PurposeType", "ModifyCode", "WriteDate", "AmountTotal", "TaxTotal", "TotalAmount", "Remark1", "TaxInvoiceTradeLineItems"]);
    expect(body).toContain("<PurposeType>1</PurposeType><ModifyCode>2</ModifyCode>");
    expect(body).toContain(`<WriteDate>${today.replace(/-/g, "")}</WriteDate><AmountTotal>-10000</AmountTotal><TaxTotal>-1000</TaxTotal><TotalAmount>-11000</TotalAmount><Remark1>${NTS_KEY}</Remark1>`);
    expect(body).toContain(`<MgtNum>${barobillModifyMgtKey(health.mgtKey, 1)}</MgtNum>`);
    expect(tag(body, "Name")).toContain("공급가액 감소분");
    expect(body).not.toContain("<ChargeableUnit>");

    const docs = issued.data.docs.docs;
    const modDoc = docs.find((doc) => doc.mgtKey === barobillModifyMgtKey(health.mgtKey, 1))!;
    expect(modDoc).toMatchObject({ result: "issued", recordId: null, total: -11000, supply: -10000, tax: -1000, modify: { code: "2", part: "delta", originalMgtKey: health.mgtKey, originalNtsSendKey: NTS_KEY, recordId: health.recordId } });

    // 수정세금계산서가 국세청에 가도 당초 기록의 승인번호는 그대로(기록과 잇지 않음)
    fakeDocs.get(modDoc.mgtKey)!.nts = 4;
    fakeDocs.get(modDoc.mgtKey)!.ntsKey = "202612124100001299999999";
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });
    const view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-health")).toMatchObject({ status: "issued", approvalNumber: NTS_KEY, recordId: health.recordId });

    // 다음 미리보기: 지금 금액 = 당초 + 수정분(22,000) · 계약의 해제는 남은 22,000원을 한 줄로(−)
    const cancelAll = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "4", writeDate: today });
    expect(cancelAll.data.net.total).toBe(22000);
    expect(cancelAll.data.lines).toEqual([expect.objectContaining({ part: "cancel", total: -22000, itemCount: 1 })]);
    // 반품은 지금 금액보다 많이 할 수 없음
    const tooMuch = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "3", amount: 50000 });
    expect(tooMuch.data.blocked).toContain("반품 금액");
    // 수정세금계산서를 다시 수정하지 않음
    const nested = await modifyPreview(admin, { mgtKey: modDoc.mgtKey, code: "2", amount: 1000 });
    expect(nested.data.blocked).toContain("다시 수정할 수 없어요");
  });

  it("착오·정정 2장(취소분 → 올바른 것): 둘째 장이 가산세로 막히면 같은 묶음으로 '가산세가 있어도 발급' → 첫 장은 다시 보내지 않음 · 그 뒤 더 고치지 않음", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    const { green } = await issuedPair(admin);
    fakeDocs.get(green.mgtKey)!.nts = 4;
    fakeDocs.get(green.mgtKey)!.ntsKey = NTS_KEY;
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });

    const seen = await modifyPreview(admin, { mgtKey: green.mgtKey, code: "1" });
    expect(seen.data.blocked).toBeNull();
    expect(seen.data.lines.map((line) => [line.part, line.writeDate, line.total])).toEqual([["cancel", writeDate, -90000], ["correct", writeDate, 90000]]);
    expect(seen.data.warnings.join(" ")).toContain("당초와 같아요");

    let count = 0;
    registMode = () => (++count === 2 ? -26012 : "ok");
    calls = [];
    const first = await modifyIssue(admin, { mgtKey: green.mgtKey, code: "1" });
    expect(first.status, first.message).toBe(200);
    expect(first.data.outcomes.map((item) => [item.result, item.late])).toEqual([["issued", false], ["failed", true]]);
    const [cancelBody, correctBody] = registCalls().map((item) => item.body);
    // 취소분: 당초 품목 그대로 부호만(면세 · 사과 −52,000 · 배 −38,000) · 수량·단가 없음 · 작성일자 당초
    expect(cancelBody).toContain("<TaxInvoiceType>2</TaxInvoiceType><TaxType>3</TaxType>");
    expect(cancelBody).toContain(`<ModifyCode>1</ModifyCode><WriteDate>${writeDate}</WriteDate><AmountTotal>-90000</AmountTotal><TaxTotal>0</TaxTotal><TotalAmount>-90000</TotalAmount><Remark1>${NTS_KEY}</Remark1>`);
    expect([...cancelBody!.matchAll(/<Amount>(-?\d+)<\/Amount>/g)].map((match) => Number(match[1])).sort((a, b) => a - b)).toEqual([-52000, -38000]);
    expect(cancelBody).not.toContain("<UnitPrice>");
    // 올바른 것: 지금 계산(+) · 같은 수정사유·당초 승인번호 · 거래처 메일
    expect(correctBody).toContain(`<ModifyCode>1</ModifyCode><WriteDate>${writeDate}</WriteDate><AmountTotal>90000</AmountTotal>`);
    expect(correctBody).toContain(`<Remark1>${NTS_KEY}</Remark1>`);
    expect(correctBody).toContain("<Email>green@example.com</Email>");

    // 같은 묶음으로 다시(가산세가 있어도 발급) → 취소분은 건너뛰고 올바른 것만
    registMode = () => "ok";
    calls = [];
    const retry = await modifyIssue(admin, { mgtKey: green.mgtKey, code: "1", force: true, batchId: first.data.batchId });
    expect(retry.status, retry.message).toBe(200);
    expect(retry.data.outcomes.map((item) => item.result)).toEqual(["skipped", "issued"]);
    expect(registCalls()).toHaveLength(1);
    expect(registCalls()[0]!.body).toContain("<ForceIssue>true</ForceIssue>");
    const mods = retry.data.docs.docs.filter((doc) => doc.modify?.originalMgtKey === green.mgtKey);
    expect(mods.map((doc) => [doc.modify!.part, doc.result, doc.modify!.batchId === first.data.batchId])).toEqual(expect.arrayContaining([["cancel", "issued", true], ["correct", "failed", true], ["correct", "issued", true]]));

    // 당초분을 모두 취소하는 수정 뒤에는 더 고치지 않음
    const after = await modifyPreview(admin, { mgtKey: green.mgtKey, code: "2", amount: 1000 });
    expect(after.data.blocked).toContain("이미 당초분을 취소하는 수정세금계산서");
  });

  it("이중발급은 당초 작성일자로 전액(−) · 수정세금계산서도 국세청 전송 전이면 발행 취소(당초 기록은 그대로) · 404·400·401", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    const { health } = await issuedPair(admin);
    fakeDocs.get(health.mgtKey)!.nts = 4;
    fakeDocs.get(health.mgtKey)!.ntsKey = NTS_KEY;
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });

    const dup = await modifyIssue(admin, { mgtKey: health.mgtKey, code: "6", writeDate: "2026-01-01" });
    expect(dup.status, dup.message).toBe(200);
    const body = registCalls().at(-1)!.body;
    expect(body).toContain(`<ModifyCode>6</ModifyCode><WriteDate>${writeDate}</WriteDate><AmountTotal>-30000</AmountTotal><TaxTotal>-3000</TaxTotal><TotalAmount>-33000</TotalAmount>`);
    const modKey = dup.data.outcomes[0]!.mgtKey!;

    // 수정세금계산서도 국세청 전송 전이면 일반 발행처럼 취소 — 당초 기록은 발행 완료 그대로
    const cancelled = await call<Docs>(admin, "/admin/tax-invoices/barobill/cancel", "POST", { side: "sales", month, mgtKey: modKey });
    expect(cancelled.status, cancelled.message).toBe(200);
    expect(cancelled.data.docs.find((doc) => doc.mgtKey === modKey)).toMatchObject({ result: "cancelled" });
    const view = await monthView(admin);
    expect(view.data.items.find((row) => row.partnerKey === "s-health")).toMatchObject({ status: "issued", approvalNumber: NTS_KEY });
    // 취소한 수정은 '당초 취소'로 보지 않아 다시 낼 수 있음(다음 관리번호)
    const again = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "6" });
    expect(again.data.blocked).toBeNull();
    const second = await modifyIssue(admin, { mgtKey: health.mgtKey, code: "6" });
    expect(second.data.outcomes[0]!.mgtKey).toBe(barobillModifyMgtKey(health.mgtKey, 2));

    expect((await modifyPreview(admin, { mgtKey: "DGNOTOURS", code: "2" })).status).toBe(404);
    expect((await modifyPreview(admin, { mgtKey: health.mgtKey, code: "5" })).status).toBe(400);
    expect((await call(null, "/admin/tax-invoices/barobill/modify/preview", "POST", { side: "sales", month, mgtKey: health.mgtKey, code: "2" })).status).toBe(401);
  });

  // 2026-12-11 관리자 신고(씽포유): 발행·국세청 전송 뒤 매출처가 100% 환불 → 계약의 해제(−당초 금액)를 낸 뒤에도
  // '지금 3,500원(배송비) · 발행 0원 · 차이 3,500원 — 수정 발급'이 남던 것. 환불한 배송비까지 빼서 지금 판매는 0원.
  it("달을 넘긴 반품(2026-12-11 관리자 결정 — 주문한 달에서 빼고 이미 낸 달은 수정세금계산서): 작성일자 기본값 = 발주오라가 처리한 날 · 환입 안내 · 낸 뒤에는 다시 오늘", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    const { health } = await issuedPair(admin);
    fakeDocs.get(health.mgtKey)!.nts = 4;
    fakeDocs.get(health.mgtKey)!.ntsKey = NTS_KEY;
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });

    // 지난달 건강상회 홍삼정(33,000) 중 11,000원을 이번 달 1일에 반품 처리 → 주문 동기화
    const returned = { type: "return", status: "confirmed", quantity: 0, at: at(`${thisMonth}-01`, 1), confirmedAt: at(`${thisMonth}-01`, 2), supply: 11000, purchase: 8000, salesShip: null, salesCollect: null, purchaseShip: 0, purchaseCollect: null };
    const lines = linesFor(month).map((item) => (item.id === `${month}-3` ? { ...item, cs: [returned] } : item));
    const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 3 });
    const post = (body: unknown) => app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
    await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
    await post({ final: false, buyers: BUYERS });
    await post({ final: false, productTax: { "bj-apple": false, "bj-pear": false, "bj-ginseng": true } });
    await post({ final: false, salesLines: lines });
    await post({ final: true, salesDone: { complete: true } });

    // 환입: 작성일자를 고르지 않으면 반품 처리한 날(오늘이 아님) · 금액 = 반품 11,000원
    const back = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "3" });
    expect(back.status, back.message).toBe(200);
    expect(back.data).toMatchObject({ blocked: null, net: { total: 33000 }, current: { total: 22000 }, defaults: { amount: 11000, writeDate: `${thisMonth}-01` } });
    expect(back.data.lines).toEqual([expect.objectContaining({ part: "delta", writeDate: `${thisMonth.replace("-", "")}01`, supply: -10000, tax: -1000, total: -11000 })]);
    expect(back.data.warnings.join(" ")).toContain(`발주오라가 취소·반품을 처리한 날: ${Number(thisMonth.slice(5, 7))}.1 반품 11,000원`);
    // 공급가액 변동을 고르면 '재화의 환입'이 더 맞다고 알려 줌 · 고른 작성일자는 그대로
    const delta = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "2" });
    expect(delta.data.warnings.join(" ")).toContain("재화의 환입");
    const picked = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "3", writeDate: today });
    expect(picked.data.lines[0]!.writeDate).toBe(today.replace(/-/g, ""));

    // 작성일자를 보내지 않고 발행 → 처리한 날로 바로빌에
    calls = [];
    const issued = await modifyIssue(admin, { mgtKey: health.mgtKey, code: "3" });
    expect(issued.status, issued.message).toBe(200);
    expect(issued.data.outcomes).toEqual([expect.objectContaining({ result: "issued", ok: true })]);
    const body = registCalls()[0]!.body;
    expect(body).toContain("<ModifyCode>3</ModifyCode>");
    expect(body).toContain(`<WriteDate>${thisMonth.replace("-", "")}01</WriteDate>`);
    // 낸 뒤에는 그 반품을 다시 세지 않음 → 기본값은 다시 오늘
    const after = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "2" });
    expect(after.data.defaults.writeDate).toBe(today);
    expect(after.data.net.total).toBe(22000);
  });

  it("작성일자 기본값 규칙(공용): 마지막 처리일 · 이미 고친 날까지는 빼고 · 처리한 달이 둘이면 나눠 내라고 · 없으면 오늘", () => {
    const events = [
      { date: "2026-12-20", amount: 38000, type: "return" },
      { date: "2027-01-05", amount: 12000, type: "cancel" },
      { date: "2026-11-28", amount: 5000, type: "return" }
    ];
    const both = barobillModifyEventHints({ events, handledUntil: "2026-11-30", minDate: "2026-11-30", today: "2027-01-10", code: "3" });
    expect(both.writeDate).toBe("2027-01-05");
    expect(both.events.map((event) => event.date)).toEqual(["2026-12-20", "2027-01-05"]);
    expect(both.warnings.join(" ")).toContain("12.20 반품 38,000원 · 1.5 취소 12,000원");
    expect(both.warnings.join(" ")).toContain("12월·1월로 나뉘어 있어요");
    expect(both.warnings.join(" ")).toContain("12월 38,000원 · 1월 12,000원");
    // 12월 20일분은 이미 수정세금계산서를 냄 → 1월 5일만
    const later = barobillModifyEventHints({ events, handledUntil: "2026-12-20", minDate: "2026-11-30", today: "2027-01-10", code: "2" });
    expect(later).toMatchObject({ writeDate: "2027-01-05", events: [expect.objectContaining({ date: "2027-01-05" })] });
    expect(later.warnings.join(" ")).not.toContain("나뉘어");
    expect(later.warnings.join(" ")).not.toContain("재화의 환입");
    // 모두 반품인데 공급가액 변동 → 환입 안내 · 착오·정정(당초 작성일자)이면 처리한 날 안내 없음
    expect(barobillModifyEventHints({ events: [events[0]!], handledUntil: "2026-11-30", minDate: "2026-11-30", today: "2027-01-10", code: "2" }).warnings.join(" ")).toContain("재화의 환입");
    expect(barobillModifyEventHints({ events: [events[0]!], handledUntil: "2026-11-30", minDate: "2026-11-30", today: "2027-01-10", code: "1" }).warnings.join(" ")).not.toContain("처리한 날");
    // 처리한 취소·반품이 없거나 오늘 뒤 날짜뿐이면 오늘
    expect(barobillModifyEventHints({ events: [], handledUntil: "2026-11-30", minDate: "2026-11-30", today: "2027-01-10", code: "3" })).toEqual({ writeDate: "2027-01-10", warnings: [], events: [] });
    expect(barobillModifyEventHints({ events: [{ date: "2027-02-01", amount: 1000, type: "return" }], handledUntil: "2026-11-30", minDate: "2026-11-30", today: "2027-01-10", code: "3" }).writeDate).toBe("2027-01-10");
  });

  it("100% 취소·환불한 기간: 지금 판매 0원(배송비 환불까지) · 공급가액 변동 기본 금액 = −당초 금액 · '계약의 해제' 안내 → 계약의 해제 뒤 금액 0원 = 판매 0원", async () => {
    process.env.BAROBILL_ENV = "live";
    const admin = await adminToken();
    const { health } = await issuedPair(admin);
    fakeDocs.get(health.mgtKey)!.nts = 4;
    fakeDocs.get(health.mgtKey)!.ntsKey = NTS_KEY;
    await call<Docs>(admin, "/admin/tax-invoices/barobill/check", "POST", { side: "sales", month });

    // 건강상회 홍삼정(33,000) 주문을 배송비 3,000원까지 100% 환불 → 주문 동기화
    const refund = { type: "cancel", status: "confirmed", quantity: 1, at: at(`${month}-07`, 5), supply: 33000, purchase: 25000, salesShip: 3000, salesCollect: null, purchaseShip: 0, purchaseCollect: null };
    const lines = linesFor(month).map((item) => (item.id === `${month}-3` ? { ...item, netQuantity: 0, status: "accepted", salesShippingFee: 3000, orderStatus: "cancelled", cs: [refund] } : item));
    const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 3 });
    const post = (body: unknown) => app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
    await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
    await post({ final: false, buyers: BUYERS });
    await post({ final: false, productTax: { "bj-apple": false, "bj-pear": false, "bj-ginseng": true } });
    await post({ final: false, salesLines: lines });
    await post({ final: true, salesDone: { complete: true } });

    // 발행 완료 기간: 지금 판매 0원(배송비 3,000원도 환불했으니 남지 않음)
    const view = await monthView(admin);
    const row = view.data.items.find((item) => item.partnerKey === "s-health")!;
    expect(row.periods).toEqual([expect.objectContaining({ total: 33000, currentTotal: 0 })]);

    // 공급가액 변동: 지금 판매 0원 · 차이 −33,000원(예전에는 '판매 없음 · 차이 없음'에 기본 금액 0원) + '계약의 해제' 안내
    const delta = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "2", writeDate: today });
    expect(delta.status, delta.message).toBe(200);
    expect(delta.data).toMatchObject({ blocked: null, current: { supply: 0, tax: 0, total: 0 }, net: { total: 33000 }, defaults: { amount: -33000 } });
    expect(delta.data.lines).toEqual([expect.objectContaining({ part: "delta", supply: -30000, tax: -3000, total: -33000 })]);
    expect(delta.data.warnings.join(" ")).toContain("계약의 해제");
    // 계약의 해제: 당초분 전액(−) 1장, 안내는 없음
    const cancel = await modifyPreview(admin, { mgtKey: health.mgtKey, code: "4", writeDate: today });
    expect(cancel.data.lines).toEqual([expect.objectContaining({ part: "cancel", writeDate: today.replace(/-/g, ""), supply: -30000, tax: -3000, total: -33000 })]);
    expect(cancel.data.warnings.join(" ")).not.toContain("계약의 해제");

    const issued = await modifyIssue(admin, { mgtKey: health.mgtKey, code: "4", writeDate: today });
    expect(issued.status, issued.message).toBe(200);
    expect(issued.data.outcomes).toEqual([expect.objectContaining({ result: "issued", ok: true })]);
    // 당초 33,000 + 계약의 해제 −33,000 = 0원 = 지금 판매 0원 → 화면의 '판매가 바뀌었어요'가 남지 않음(화면은 이 두 값으로 셈)
    const original = issued.data.docs.docs.find((doc) => doc.mgtKey === health.mgtKey)!;
    const mods = issued.data.docs.docs.filter((doc) => doc.modify?.originalMgtKey === health.mgtKey);
    expect(barobillNetAmounts(original, mods).total).toBe(0);
    expect((await monthView(admin)).data.items.find((item) => item.partnerKey === "s-health")!.periods![0]!).toMatchObject({ currentTotal: 0 });
  });
});

// 2026-12-24 관리자 요청 "환불을 하면 세금계산서를 발행할 이유가 없다 — (주) 두고홀딩스가 환불한 것을 세금계산서로 내면 잘못 발행이니 조심해서":
// 발주오라가 처리한(완료) 취소·반품은 예전부터 빠졌고, 아직 처리 전(접수만)인 취소·반품도 환불할 것이라 뺍니다. DB센터 환불 송금에서 '송금했어요'로
// 표시한 건은 '그중 환불함'으로 세고, 송금했는데 발주오라가 요청을 철회·거절했으면 판매가 그대로라 세금계산서에 넣되 확인하라고 알립니다.
describe("환불할 매출은 세금계산서에서 뺌(2026-12-24)", () => {
  const SING = buyer("s-sing", "씽포유", { representativeName: "박대표", businessNumber: "5556677778", email: "sing@example.com" });
  const SING_TARGET = { kind: "taxable", partnerKey: "s-sing" } as const;
  const requestAt = at(`${month}-10`, 5);
  const cs = (type: string, status: string, quantity: number, supply: number, salesShip = 0, salesCollect: number | null = null) => ({ type, status, quantity, at: requestAt, supply, purchase: null, salesShip, salesCollect, purchaseShip: 0, purchaseCollect: null });
  const ginseng = { productId: "bj-ginseng", productName: "홍삼정", purchaseCost: 25000, orderStatus: "delivered" };
  // r-1 씽포유: 홍삼정 44,000 + 배송비 3,500 — 처리 전 취소(전부) · r-2 건강상회: 홍삼정 2개 66,000 + 배송비 3,000 — 처리 전 반품 1개(회수비 3,000원은 매출처 몫)
  // r-3 건강상회: 홍삼정 33,000 — 처리 전 취소 · r-4 그린마켓: 사과 2개 중 1개는 처리한 취소(이미 빠짐) + 처리 전 교환(돈이 오가지 않아 그대로)
  const r1 = (status = "received") => line("r-1", `${month}-09`, { ...ginseng, supplyPrice: 44000, quantity: 1, netQuantity: status === "received" ? 1 : 0, salesShippingFee: 3500, sellerId: "s-sing", sellerName: "씽포유", ...(status === "received" ? {} : { status: "accepted", orderStatus: "cancelled" }), cs: [cs("cancel", status, 1, 44000, 3500)] });
  const r2 = line("r-2", `${month}-09`, { ...ginseng, supplyPrice: 33000, quantity: 2, netQuantity: 2, salesShippingFee: 3000, sellerId: "s-health", sellerName: "건강상회", cs: [cs("return", "received", 1, 33000, 0, 3000)] });
  const r3 = (status = "received") => line("r-3", `${month}-09`, { ...ginseng, supplyPrice: 33000, quantity: 1, netQuantity: 1, sellerId: "s-health", sellerName: "건강상회", cs: [cs("cancel", status, 1, 33000)] });
  const r4 = line("r-4", `${month}-09`, { quantity: 2, netQuantity: 1, orderStatus: "delivered", cs: [cs("cancel", "confirmed", 1, 26000), { ...cs("exchange", "received", 1, 26000), at: at(`${month}-11`, 5) }] });

  async function syncLines(admin: string, lines: unknown[]) {
    const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 3 });
    expect(created.ok, created.message).toBe(true);
    const post = (body: unknown) => app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
    await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
    await post({ final: false, buyers: [...BUYERS, SING] });
    await post({ final: false, productTax: { "bj-apple": false, "bj-pear": false, "bj-ginseng": true } });
    await post({ final: false, salesLines: lines });
    await post({ final: true, salesDone: { complete: true } });
  }

  type Hold = { count: number; amount: number; refundedCount: number; refundedAmount: number; withdrawnSentCount?: number; withdrawnSentAmount?: number } | null;
  type HoldMonth = { refundHold?: Hold; items: Array<{ kind: string; partnerKey: string; total: number; refundHold?: Hold }> };
  type HoldDetail = { invoices: Array<{ kind: string; total: number }>; days: Array<{ lines: Array<{ name: string; amount: number; shippingFee: number; netQuantity: number; refundHold?: { count: number; amount: number; refunded: number; withdrawnSent?: number } }> }> };
  const holdMonth = (admin: string) => call<HoldMonth>(admin, `/admin/tax-invoices/month?side=sales&month=${month}`);

  it("처리 전 취소·반품은 빼고 · 환불 송금 표시는 '그중 환불함' · 발주오라가 거절하면 다시 넣고 확인 알림 · 처리되면 두 번 빼지 않음", async () => {
    const admin = await adminToken();
    await syncLines(admin, [r1(), r2, r3(), r4]);
    expect((await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER, receiptType: "01", vatIncluded: true, includeShipping: true })).ok).toBe(true);
    expect((await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings", contactName: "정산 담당", contactPhone: "02-123-4567", testEmail: "me@doogo.test" })).ok).toBe(true);

    // ① 처음: 씽포유는 전부 처리 전 취소라 발행할 것이 없음 · 건강상회 66,000 + 6,000(배송비 3,000 + 회수비 3,000) − 33,000 + (r-3 33,000 − 33,000) = 39,000
    //    · 그린마켓 처리한 취소만 빠진 26,000(교환은 그대로)
    const first = await holdMonth(admin);
    expect(first.status, first.message).toBe(200);
    expect(first.data.items.map((item) => [item.partnerKey, item.kind, item.total])).toEqual([["s-health", "taxable", 39000], ["s-green", "exempt", 26000]]);
    // 뺀 것: 씽포유 47,500 + 건강상회 반품 30,000(33,000 − 회수비 3,000) + 취소 33,000
    expect(first.data.refundHold).toEqual({ count: 3, amount: 110500, refundedCount: 0, refundedAmount: 0, withdrawnSentCount: 0, withdrawnSentAmount: 0 });
    expect(first.data.items.find((item) => item.partnerKey === "s-health")!.refundHold).toMatchObject({ count: 2, amount: 63000, refundedCount: 0 });
    expect(first.data.items.find((item) => item.partnerKey === "s-green")!.refundHold ?? null).toBeNull();

    // 바로빌 확인 창: 건강상회는 뺀 금액을 알리고 39,000원 · 씽포유는 낼 것이 없음
    const health = await preview(admin, [HEALTH]);
    expect(health.status, health.message).toBe(200);
    expect(health.data.items).toEqual([expect.objectContaining({ partnerKey: "s-health", total: 39000 })]);
    expect(health.data.items[0]!.warnings.join("\n")).toContain("발주오라 처리 전 취소·반품 2건 · 63,000원은 환불할 것이라 이 세금계산서에서 뺐어요");
    const sing = await preview(admin, [SING_TARGET]);
    expect(sing.status, sing.message).toBe(200);
    expect(sing.data.items).toEqual([]);
    expect(sing.data.issuable).toBe(0);

    // ② 환불 송금에서 씽포유·건강상회 취소(r-1·r-3)를 '송금했어요'로 → 그중 환불함 2건
    const refunds = await call<{ sellers: Array<{ items: Array<{ key: string; lineId: string; type: string; status: string }> }> }>(admin, `/admin/refunds?from=${month}-01&to=${today}&tab=all`);
    expect(refunds.status, refunds.message).toBe(200);
    const items = refunds.data.sellers.flatMap((seller) => seller.items);
    const keys = items.filter((item) => (item.lineId === "r-1" || item.lineId === "r-3") && item.type === "cancel").map((item) => item.key);
    expect(keys).toHaveLength(2);
    const sent = await call(admin, "/admin/refunds/sent-bulk", "POST", { keys, date: today });
    expect(sent.status, sent.message).toBe(200);
    const marked = await holdMonth(admin);
    expect(marked.data.refundHold).toEqual({ count: 3, amount: 110500, refundedCount: 2, refundedAmount: 80500, withdrawnSentCount: 0, withdrawnSentAmount: 0 });
    expect(marked.data.items.map((item) => [item.partnerKey, item.total])).toEqual([["s-health", 39000], ["s-green", 26000]]);
    expect((await preview(admin, [HEALTH])).data.items[0]!.warnings.join("\n")).toContain("(그중 1건은 환불 송금으로 이미 돌려줬어요)");

    // ③ 다음 주문 동기화: 씽포유 취소는 발주오라가 처리(완료) · 건강상회 취소는 거절 → 건강상회 33,000원은 다시 매출(송금했으니 확인 알림)
    await syncLines(admin, [r1("confirmed"), r2, r3("rejected"), r4]);
    const after = await holdMonth(admin);
    // 씽포유는 처리한 취소로 빠져 여전히 없음(두 번 빼지 않음) · 건강상회 39,000 + 33,000
    expect(after.data.items.map((item) => [item.partnerKey, item.kind, item.total])).toEqual([["s-health", "taxable", 72000], ["s-green", "exempt", 26000]]);
    expect(after.data.refundHold).toEqual({ count: 1, amount: 30000, refundedCount: 0, refundedAmount: 0, withdrawnSentCount: 1, withdrawnSentAmount: 33000 });
    expect(after.data.items.find((item) => item.partnerKey === "s-health")!.refundHold).toEqual({ count: 1, amount: 30000, refundedCount: 0, refundedAmount: 0, withdrawnSentCount: 1, withdrawnSentAmount: 33000 });
    const warned = await preview(admin, [HEALTH]);
    expect(warned.data.items[0]).toMatchObject({ total: 72000 });
    const warnings = warned.data.items[0]!.warnings.join("\n");
    expect(warnings).toContain("발주오라 처리 전 취소·반품 1건 · 30,000원은 환불할 것이라");
    expect(warnings).toContain("'송금했어요'로 표시했는데 발주오라에서는 철회·거절된 취소·반품이 1건 · 33,000원");

    // 거래처 팝업: 반품 줄은 뺀 금액 꼬리표 · 거절된 줄은 확인 꼬리표(금액은 그대로)
    const detail = await call<HoldDetail>(admin, `/admin/tax-invoices/detail?side=sales&month=${month}&partner=s-health`);
    expect(detail.status, detail.message).toBe(200);
    expect(detail.data.invoices.map((invoice) => [invoice.kind, invoice.total])).toEqual([["taxable", 72000]]);
    const lines = detail.data.days.flatMap((day) => day.lines);
    expect(lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ amount: 33000, shippingFee: 6000, netQuantity: 1, refundHold: { count: 1, amount: 30000, refunded: 0 } }),
      expect.objectContaining({ amount: 33000, shippingFee: 0, netQuantity: 1, refundHold: { count: 0, amount: 0, refunded: 0, withdrawnSent: 1 } })
    ]));

    // 발주오라 비교(매출처 정산): 건강상회 차이 까닭에 '처리 전 취소·반품'
    const check = await call<{ rows: Array<{ buyerKey: string; reasons: Array<{ kind: string; amount?: number; count?: number; refunded?: number }> }> }>(admin, `/admin/tax-invoices/baljuora-check?month=${month}`);
    expect(check.status, check.message).toBe(200);
    expect(check.data.rows.find((row) => row.buyerKey === "s-health")!.reasons).toEqual(expect.arrayContaining([{ kind: "refundHold", amount: 30000, count: 1, refunded: 0 }]));
  });
});
