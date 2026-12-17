// 통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서 대조(2026-12-14 — services/purchase-reconcile.ts · 공용 규칙 packages/shared/src/purchase-reconcile.ts).
// 진짜 바로빌·은행·홈택스에는 접속하지 않습니다: 가짜 바로빌(계좌조회 GetBankAccountEx2·GetPeriodBankAccountTransLog,
// 홈택스 매입 GetPeriodTaxInvoicePurchaseListEx)이 하나은행 출금·매입 세금계산서를 돌려줍니다. 오늘은 2026-12-14로 고정합니다.
//  · 출금 → 공급사: 받는 분 이름(공급사 이름·예금주) · 대량이체(같은 날 지급 기록 두 개의 합) · 지급 기록 없음 · 확인 필요 → 공급사 아님(같은 받는 분 규칙)
//  · 지급 → 세금계산서: 금액이 같은 한 장 · 과세 + 면세 두 장 합 · 공급사가 알려 준 승인번호 · 금액 다름 · 기다리는 중 · 미발행(기한 지남)
//  · 운영 서버(live)에서만 짝지어진 지급의 물품 대금 세금계산서 '발행 확인'을 저절로 · 시험 서버는 정산 기록을 바꾸지 않음
//  · 응답·기록에 계좌번호 전체·연동인증키가 나오지 않음 · 045 표가 없는 DB(운영 배포 전 미리보기)는 ready false
//  · '출금 대조' 메뉴(같은 날 두 번째 요청): 달마다(months)·공급사마다(bySupplier) 보낸 돈 ↔ 받은 세금계산서 — 대량이체는 지급 금액 비율로,
//    같은 달 합계·금액 다름 세금계산서는 함께 쓰는 지급 금액 비율로, 한 지급을 두 번 보냈으면 보낸 금액 비율로(한 금액을 두 번 세지 않음)
//  · 2026-12-15 두 번째 요청: 대조 시작 2026-08-01(출금은 8월 1일부터 최근 것부터 · 세금계산서는 7월 1일부터 · 달 목록 8월부터 · 정산 기록이 없는
//    8~10월 공급사 출금은 '지급 기록 없음'으로 세금계산서와 맞춤) · 매출처(위탁셀러) 환불(refund — 대조에서 빼고 따로 셈) · 고친 출금(list=decided) ·
//    정한 것 되돌리기(undo — 바뀌기 전 값으로, 규칙 포함 · 한 번만 · 그 뒤 다시 바뀌었으면 409)
//  · 2026-12-17: 바로빌 가져오기가 입금도 함께(TransDirection 1 — 그 전에는 출금만 3) · 가짜 바로빌도 TransDirection대로 입금·출금을 고름
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SUPPLIER_GOODS_INVOICE_KEY_PREFIX, SUPPLIER_PAID_KEY_PREFIX } from "@repo/shared/supplier-portal";
import { bankCoverageStart, counterpartyKeyOf, findSubsetSum, fixedAtOf, invoiceDeadline, nameCandidates, reconcileMonthRows, reconcileOwedOf, reconcilePieces, reconcilePurchases, reconcileSupplierRows, type PurchaseReconcileView, type ReconcileDecideResult, type ReconcilePayoutInput, type ReconcileSyncState, type ReconcileUndoResult } from "@repo/shared/purchase-reconcile";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "purchase-reconcile-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const client = await import("../services/barobill-client");
const barobill = await import("../services/barobill");
const reconcile = await import("../services/purchase-reconcile");

// 시험용 가짜 키(UUID 모양 — 진짜 키 아님). 응답에 이 글자가 나오면 안 됨
const FAKE_KEY = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ACCOUNT = "12345678901234";
const SUPPLIER = { businessNumber: "111-22-33333", branchNumber: "", companyName: "(주)두고홀딩스", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };
const TODAY = new Date("2026-12-14T03:00:00.000Z");

type Call = { method: string; body: string };
let calls: Call[] = [];
let bankPages: string[][] = [];
let invoices: { taxable: string[]; exempt: string[] } = { taxable: [], exempt: [] };
let accountsXml = "";

function envelope(method: string, inner: string) {
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method}Response xmlns="http://ws.baroservice.com/"><${method}Result>${inner}</${method}Result></${method}Response></soap:Body></soap:Envelope>`;
}

const tag = (body: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1] ?? "";
/** 요청 기간(StartDate ~ EndDate, YYYYMMDD) 안인지 */
const inPeriod = (body: string, stamp: string) => {
  const day = stamp.slice(0, 8);
  const start = tag(body, "StartDate");
  const end = tag(body, "EndDate");
  return (!start || day >= start) && (!end || day <= end);
};

/** 하나은행 출금 한 줄(받는 분 이름은 비고1) */
function log(ref: string, at: string, withdraw: number, remark1: string, remark2 = "") {
  return `<BankAccountTransLog><CorpNum>1112233333</CorpNum><BankAccountNum>${ACCOUNT}</BankAccountNum><TransRefKey>${ref}</TransRefKey><TransDirection>출금</TransDirection><Withdraw>${withdraw}</Withdraw><Deposit>0</Deposit><Balance>9000000</Balance><TransDT>${at}</TransDT><TransType>인터넷</TransType><TransOffice>하나은행</TransOffice><TransRemark1>${remark1}</TransRemark1><TransRemark2>${remark2}</TransRemark2><CurrencyCode>KRW</CurrencyCode><CmsCode></CmsCode><Memo></Memo></BankAccountTransLog>`;
}

/** 하나은행 입금 한 줄(보낸 분 이름은 비고1) — 2026-12-17부터 가져오기가 입금도 받음 */
function depositLog(ref: string, at: string, deposit: number, remark1: string) {
  return `<BankAccountTransLog><CorpNum>1112233333</CorpNum><BankAccountNum>${ACCOUNT}</BankAccountNum><TransRefKey>${ref}</TransRefKey><TransDirection>입금</TransDirection><Withdraw>0</Withdraw><Deposit>${deposit}</Deposit><Balance>9000000</Balance><TransDT>${at}</TransDT><TransType>인터넷</TransType><TransOffice>하나은행</TransOffice><TransRemark1>${remark1}</TransRemark1><TransRemark2></TransRemark2><CurrencyCode>KRW</CurrencyCode><CmsCode></CmsCode><Memo></Memo></BankAccountTransLog>`;
}

/** 매입 세금계산서(taxType 1 과세 · 3 면세) */
function invoice(key: string, writeDate: string, corpNum: string, name: string, supply: number, tax: number, taxType: 1 | 3) {
  return `<SimpleTaxInvoiceEx2><NTSSendKey>${key}</NTSSendKey><NTSSendDT>${writeDate}150000</NTSSendDT><IssueDT>${writeDate}100000</IssueDT><WriteDate>${writeDate}</WriteDate><ModifyCode>0</ModifyCode><TaxType>${taxType}</TaxType><PurposeType>1</PurposeType><InvoicerCorpNum>${corpNum}</InvoicerCorpNum><InvoicerCorpName>${name}</InvoicerCorpName><InvoicerCEOName>대표</InvoicerCEOName><InvoiceeCorpNum>1112233333</InvoiceeCorpNum><InvoiceeCorpName>(주)두고홀딩스</InvoiceeCorpName><AmountTotal>${supply}</AmountTotal><TaxTotal>${tax}</TaxTotal><TotalAmount>${supply + tax}</TotalAmount><ItemName>농산물</ItemName><CorpNum>${corpNum}</CorpNum><CorpName>${name}</CorpName><LateIssueYN>0</LateIssueYN></SimpleTaxInvoiceEx2>`;
}

function answer(method: string, body: string): string {
  if (method === "GetCorpMemberContacts") return "<Contact><ID>doogo_holdings</ID><ContactName>정산 담당</ContactName></Contact>";
  if (method === "GetBankAccountEx2") return accountsXml;
  if (method === "GetPeriodBankAccountTransLog") {
    // 바로빌처럼 조회 기간(StartDate ~ EndDate) 안 · 고른 방향만(TransDirection 1 전체 · 2 입금만 · 3 출금만) — 2026-12-15 네 번째 요청부터
    // 예전 기간 채우기가 앞쪽 기간을 따로 물음
    const want = tag(body, "TransDirection");
    const wanted = (item: string) => (want === "2" ? tag(item, "TransDirection") === "입금" : want === "3" ? tag(item, "TransDirection") === "출금" : true);
    const pages = bankPages.map((items) => items.filter((item) => inPeriod(body, tag(item, "TransDT")) && wanted(item))).filter((items, index) => index === 0 || items.length > 0);
    const page = Number(tag(body, "CurrentPage")) || 1;
    const items = pages[page - 1] ?? [];
    return `<CurrentPage>${page}</CurrentPage><CountPerPage>100</CountPerPage><MaxIndex>${pages.flat().length}</MaxIndex><MaxPageNum>${Math.max(1, pages.length)}</MaxPageNum><BankAccountLogList>${items.join("")}</BankAccountLogList>`;
  }
  if (method === "GetPeriodTaxInvoicePurchaseListEx") {
    const items = (tag(body, "TaxType") === "3" ? invoices.exempt : invoices.taxable).filter((item) => inPeriod(body, tag(item, "WriteDate")));
    return `<CurrentPage>1</CurrentPage><MaxIndex>${items.length}</MaxIndex><CountPerPage>100</CountPerPage><MaxPageNum>1</MaxPageNum><SimpleTaxInvoiceEx2List>${items.join("")}</SimpleTaxInvoiceEx2List>`;
  }
  if (method === "GetBankAccountManagementURL") return "https://test.barobill.co.kr/bankaccount/manage?token=abc";
  if (method === "GetTaxInvoiceScrapRequestURL") return "https://test.barobill.co.kr/hometax/c_req_ti.asp?token=abc";
  if (method === "GetErrString") return "바로빌 오류";
  return "";
}

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
  await resetDatabase();
  reconcile.resetPurchaseReconcileForTest();
  barobill.resetBarobillForTest();
  for (const table of ["baljuora_sync_store", "suppliers", "supplier_settlements", "bank_transactions", "purchase_tax_invoices"]) await executeSql(`DELETE FROM ${table}`);
  calls = [];
  accountsXml = `<BankAccountEx><CollectCycle>HOUR1</CollectCycle><BankCode>HANA</BankCode><BankName>하나은행</BankName><BankAccountType>C</BankAccountType><BankAccountNum>${ACCOUNT}</BankAccountNum><Alias>공급사 지급</Alias><Usage>지급</Usage></BankAccountEx>`;
  bankPages = [];
  invoices = { taxable: [], exempt: [] };
  process.env.BAROBILL_CERT_KEY = FAKE_KEY;
  delete process.env.BAROBILL_ENV;
  client.setBarobillTransportForTest(async (_url, init) => {
    const method = (init.headers.SOAPAction ?? "").replace(/^"http:\/\/ws\.baroservice\.com\//, "").replace(/"$/, "");
    calls.push({ method, body: init.body });
    return { status: 200, text: async () => envelope(method, answer(method, init.body)) };
  });
});

afterEach(() => {
  client.setBarobillTransportForTest(null);
  vi.useRealTimers();
  delete process.env.BAROBILL_CERT_KEY;
  delete process.env.BAROBILL_ENV;
  delete process.env.CRON_SECRET;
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

async function supplier(name: string, businessNumber: string, extra: { representative?: string; holder?: string } = {}) {
  const id = `sup-${name}`;
  await executeSql("INSERT INTO suppliers (id, name, businessNumber, representative, isActive, createdAt, updatedAt) VALUES (?, ?, ?, ?, 1, '2026-11-01', '2026-11-01')", [id, name, businessNumber, extra.representative ?? null]);
  return { id, holder: extra.holder };
}

async function payout(supplierName: string, recordKey: string, amount: number, paidOn: string) {
  await executeSql("INSERT INTO supplier_settlements (id, supplierName, month, status, saleAmount, commissionRate, commission, payoutAmount, paidAt, createdAt, updatedAt) VALUES (?, ?, ?, 'paid', ?, 10, 0, ?, ?, ?, ?)", [`${supplierName}-${recordKey}`, supplierName, recordKey, amount, amount, `${paidOn}T01:00:00.000Z`, paidOn, paidOn]);
  await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?)", [`${SUPPLIER_PAID_KEY_PREFIX}${recordKey}|${supplierName}`, JSON.stringify({ amount, paidOn, payoutAmount: amount, periodStart: "2026-11-30", by: "admin", at: `${paidOn}T01:00:00.000Z` }), paidOn]);
}

async function seed(admin: string) {
  const hometax = await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER });
  expect(hometax.ok, hometax.message).toBe(true);
  const saved = await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "doogo_holdings" });
  expect(saved.ok, saved.message).toBe(true);
  await supplier("봄날농원", "2208100001");
  const bada = await supplier("바다상회", "3338100002", { representative: "이바다", holder: "김철수" });
  await supplier("하늘과수원", "5558100004");
  await supplier("구름유통", "6668100005");
  await supplier("산들농장", "4448100003");
  await supplier("들녘농원", "7778100006");
  await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?)", ["supplier_bank_accounts", JSON.stringify({ [bada.id]: { bankName: "농협은행", accountNumber: "3020000000001", accountHolder: "김철수", updatedAt: "2026-11-01", updatedBy: null } }), "2026-11-01"]);
  // 12월 1주(11/30~12/6) 정산: 봄날농원 · 바다상회 12/8 지급, 하늘과수원 · 구름유통 12/9 대량이체 · 들녘농원 11월 월 정산 11/30 지급
  await payout("봄날농원", "w:2026-11-30", 1_200_000, "2026-12-08");
  await payout("바다상회", "w:2026-11-30", 550_000, "2026-12-08");
  await payout("하늘과수원", "w:2026-11-30", 300_000, "2026-12-09");
  await payout("구름유통", "w:2026-11-30", 200_000, "2026-12-09");
  await payout("들녘농원", "2026-11", 800_000, "2026-11-30");
  // 하늘과수원은 공급사 센터에서 '세금계산서 발행했어요'(승인번호)를 눌러 둠
  await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?)", [`${SUPPLIER_GOODS_INVOICE_KEY_PREFIX}w:2026-11-30|하늘과수원`, JSON.stringify({ status: "reported", approvalNo: "20261207-41000000-00000099", issuedOn: "2026-12-07", reportedAt: "2026-12-07T05:00:00.000Z", reportedBy: "하늘과수원", confirmedAt: null, confirmedBy: null }), "2026-12-07"]);
  bankPages = [
    [
      log("R-0001", "20261130101500", 800_000, "들녘농원"),
      log("R-0101", "20261208101500", 1_200_000, "봄날농원"),
      log("R-0102", "20261208103000", 550_000, "김철수"),
      log("R-0103", "20261209090000", 500_000, "대량이체", "2건")
    ],
    [
      log("R-0104", "20261210090000", 2_000_000, "건물임대료", "12월분"),
      log("R-0105", "20261210113000", 700_000, "산들농장")
    ]
  ];
  invoices = {
    taxable: [
      invoice("202612064100000000000011", "20261206", "3338100002", "바다상회", 300_000, 30_000, 1),
      invoice("202612104100000000000066", "20261210", "4448100003", "산들농장", 590_909, 59_091, 1),
      invoice("202612054100000000000077", "20261205", "9998100009", "한빛통신", 50_000, 5_000, 1)
    ],
    exempt: [
      invoice("202612064100000000000001", "20261206", "2208100001", "봄날농원", 1_200_000, 0, 3),
      invoice("202612064100000000000012", "20261206", "3338100002", "바다상회", 220_000, 0, 3),
      invoice("202612074100000000000099", "20261207", "5558100004", "하늘과수원", 300_000, 0, 3)
    ]
  };
}

type Row = PurchaseReconcileView["withdrawals"][number];
const byText = (view: PurchaseReconcileView, text: string) => view.withdrawals.find((row) => row.text.startsWith(text)) as Row;

async function goodsInvoice(supplierName: string, recordKey: string) {
  const rows = await executeSql("SELECT value FROM baljuora_sync_store WHERE key = ?", [`${SUPPLIER_GOODS_INVOICE_KEY_PREFIX}${recordKey}|${supplierName}`]);
  const value = (rows as unknown as { rows: Array<{ value: string }> }).rows?.[0]?.value;
  return value ? JSON.parse(value) as { status: string; approvalNo: string | null; issuedOn: string | null; confirmedBy: string | null; reportedBy: string | null } : null;
}

describe("공용 대조 규칙", () => {
  it("받는 분 이름: 공급사 이름·예금주가 보이면 그 공급사, 잘린 이름도 · 두 글자 이름은 비고와 같을 때만", () => {
    const suppliers = [
      { name: "농업회사법인 봄날농원(주)", businessNumber: "", names: ["농업회사법인 봄날농원(주)"] },
      { name: "바다상회", businessNumber: "", names: ["바다상회", "김철수"] },
      { name: "다온", businessNumber: "", names: ["다온"] }
    ];
    expect(nameCandidates(["타행이체", "김철수"], suppliers)).toEqual(["바다상회"]);
    expect(nameCandidates(["농업회사법인봄날농"], suppliers)).toEqual(["농업회사법인 봄날농원(주)"]);
    expect(nameCandidates(["다온"], suppliers)).toEqual(["다온"]);
    expect(nameCandidates(["다온마트상사"], suppliers)).toEqual([]);
    expect(nameCandidates(["건물임대료"], suppliers)).toEqual([]);
  });

  it("같은 받는 분 규칙 열쇠는 숫자를 빼서 달이 바뀌어도 같음 · 대량이체 합 · 기한(다음 달 10일, 입금일 + 7일이 늦으면 그날)", () => {
    expect(counterpartyKeyOf(["건물임대료", "12월분"])).toBe(counterpartyKeyOf(["건물 임대료", "1월분"]));
    expect(findSubsetSum([300_000, 200_000, 150_000], (value) => value, 500_000)?.sort()).toEqual([200_000, 300_000]);
    expect(findSubsetSum([300_000], (value) => value, 300_000)).toBeNull();
    expect(invoiceDeadline("2026-12-06", "2026-12-08")).toBe("2027-01-10");
    expect(invoiceDeadline("2026-11-30", "2027-01-08")).toBe("2027-01-15");
  });

  it("같은 달 합계: 주 정산 두 번을 한 달 치 한 장으로 받으면 둘 다 받음", () => {
    const goods = { status: "waiting" as const, approvalNo: null, issuedOn: null, confirmedBy: null };
    const result = reconcilePurchases({
      today: "2026-12-14",
      withdrawals: [],
      payouts: [
        { supplierName: "봄날농원", recordKey: "w:2026-11-02", kind: "weekly", period: "2026-11-02", start: "2026-11-02", end: "2026-11-08", paidOn: "2026-11-10", amount: 100_000, amounts: [100_000], goodsInvoice: goods },
        { supplierName: "봄날농원", recordKey: "w:2026-11-09", kind: "weekly", period: "2026-11-09", start: "2026-11-09", end: "2026-11-15", paidOn: "2026-11-17", amount: 150_000, amounts: [150_000], goodsInvoice: goods }
      ],
      suppliers: [{ name: "봄날농원", businessNumber: "2208100001", names: ["봄날농원"] }],
      invoices: [{ ntsSendKey: "K1", corpNum: "2208100001", corpName: "봄날농원", writeDate: "2026-11-30", issueDate: "2026-12-05", taxType: 3, supplyAmount: 250_000, taxAmount: 0, totalAmount: 250_000, modifyCode: "0", itemName: null }],
      rules: {}
    });
    expect(result.obligations.map((item) => [item.invoice.status, item.invoice.how])).toEqual([["received", "month"], ["received", "month"]]);
  });

  it("달마다·공급사마다 합계: 같은 달 합계 한 장 · 직접 발행 확인 · 한 지급을 두 번 보냄 · 금액 다름 두 지급이 세금계산서를 함께 씀 — 한 금액을 두 번 세지 않음", () => {
    const waiting = { status: "waiting" as const, approvalNo: null, issuedOn: null, confirmedBy: null };
    const pay = (supplierName: string, period: string, amount: number, paidOn: string, goods: ReconcilePayoutInput["goodsInvoice"] = waiting): ReconcilePayoutInput => {
      const end = new Date(Date.parse(`${period}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
      return { supplierName, recordKey: `w:${period}`, kind: "weekly", period, start: period, end, paidOn, amount, amounts: [amount], goodsInvoice: goods };
    };
    const out = (id: string, date: string, amount: number, who: string, decision: { kind: "supplier"; supplierName: string; refs: string[] } | null = null) => ({ id, date, time: "10:00", amount, parts: [who], counterpartyKey: counterpartyKeyOf([who]), decision });
    const inv = (key: string, corpNum: string, writeDate: string, total: number) => ({ ntsSendKey: key, corpNum, corpName: "", writeDate, issueDate: writeDate, taxType: 3, supplyAmount: total, taxAmount: 0, totalAmount: total, modifyCode: "0", itemName: null });
    const result = reconcilePurchases({
      today: "2026-12-14",
      withdrawals: [
        out("a1", "2026-11-10", 100_000, "가농원"),
        out("a2", "2026-11-17", 150_000, "가농원"),
        out("b1", "2026-11-20", 300_000, "나상회"),
        out("c1", "2026-11-25", 250_000, "다유통", { kind: "supplier", supplierName: "다유통", refs: ["다유통|w:2026-11-16"] }),
        out("c2", "2026-11-26", 150_000, "다유통", { kind: "supplier", supplierName: "다유통", refs: ["다유통|w:2026-11-16"] }),
        out("d1", "2026-11-05", 100_000, "라농장"),
        out("d2", "2026-11-12", 200_000, "라농장"),
        out("x1", "2026-12-01", 999_000, "모르는곳")
      ],
      payouts: [
        pay("가농원", "2026-11-02", 100_000, "2026-11-10"),
        pay("가농원", "2026-11-09", 150_000, "2026-11-17"),
        pay("나상회", "2026-11-09", 300_000, "2026-11-20", { status: "confirmed", approvalNo: null, issuedOn: null, confirmedBy: "관리자" }),
        pay("다유통", "2026-11-16", 400_000, "2026-11-25"),
        pay("라농장", "2026-10-26", 100_000, "2026-11-05"),
        pay("라농장", "2026-11-02", 200_000, "2026-11-12"),
        pay("마농원", "2026-11-23", 80_000, "2026-11-30")
      ],
      suppliers: [
        { name: "가농원", businessNumber: "1000000001", names: ["가농원"] },
        { name: "나상회", businessNumber: "1000000002", names: ["나상회"] },
        { name: "다유통", businessNumber: "1000000003", names: ["다유통"] },
        { name: "라농장", businessNumber: "1000000004", names: ["라농장"] },
        { name: "마농원", businessNumber: "", names: ["마농원"] }
      ],
      invoices: [inv("A", "1000000001", "2026-11-30", 250_000), inv("C", "1000000003", "2026-11-22", 400_000), inv("D1", "1000000004", "2026-11-08", 90_000), inv("D2", "1000000004", "2026-11-14", 180_000)],
      rules: {}
    });
    expect(result.obligations.filter((item) => item.supplierName === "라농장").map((item) => item.invoice.status)).toEqual(["partial", "partial"]);
    const bankFrom = bankCoverageStart(result.withdrawals);
    expect(bankFrom).toBe("2026-11-05");
    const pieces = reconcilePieces(result, bankFrom);
    const byId = (id: string) => pieces.filter((piece) => piece.withdrawalId === id).map((piece) => [piece.status, Math.round(piece.sent), Math.round(piece.received), piece.manual]);
    expect(byId("a1")).toEqual([["received", 100_000, 100_000, false]]); // 같은 달 합계 250,000원 한 장 → 지급 금액 비율
    expect(byId("a2")).toEqual([["received", 150_000, 150_000, false]]);
    expect(byId("b1")).toEqual([["received", 300_000, 300_000, true]]); // 직접 발행 확인
    expect(byId("c1")).toEqual([["received", 250_000, 250_000, false]]); // 한 지급을 두 번 → 보낸 금액 비율
    expect(byId("c2")).toEqual([["received", 150_000, 150_000, false]]);
    expect(byId("d1")).toEqual([["partial", 100_000, 90_000, false]]); // 두 장(270,000원)을 두 지급이 함께 → 1 : 2
    expect(byId("d2")).toEqual([["partial", 200_000, 180_000, false]]);
    expect(byId("x1")).toEqual([[null, 999_000, 0, false]]);
    const [december, november] = reconcileMonthRows(result, pieces, ["2026-12", "2026-11"], { bankFrom });
    expect(november).toMatchObject({
      month: "2026-11",
      withdrawals: { count: 7, amount: 1_250_000 },
      sent: { count: 7, amount: 1_250_000 },
      fromPayouts: { count: 0, amount: 0 },
      received: 1_220_000,
      diff: -30_000,
      manual: 300_000,
      statuses: { received: { count: 5, amount: 950_000 }, partial: { count: 2, amount: 300_000 }, waiting: { count: 0, amount: 0 }, missing: { count: 0, amount: 0 } },
      unknown: { count: 0, amount: 0 },
      payoutsWithoutBank: { count: 1, amount: 80_000 },
      invoices: { count: 4, amount: 920_000, unmatched: { count: 2, amount: 270_000 } }
    });
    expect(december).toMatchObject({ month: "2026-12", withdrawals: { count: 1, amount: 999_000 }, sent: { count: 0, amount: 0 }, received: 0, diff: 0, unknown: { count: 1, amount: 999_000 } });
    // 가져온 출금이 없으면 '통장에서 못 찾은 지급'을 세지 않음
    expect(reconcileMonthRows(result, pieces, ["2026-11"], { bankFrom: null })[0].payoutsWithoutBank).toEqual({ count: 0, amount: 0 });
    const rows = reconcileSupplierRows(result, pieces, "2026-11", { bankFrom, noBusinessNumber: (name) => name === "마농원" });
    expect(rows.map((row) => [row.supplierName, row.status, row.sent.amount, row.received, row.diff])).toEqual([
      ["라농장", "partial", 300_000, 270_000, -30_000],
      ["가농원", "received", 250_000, 250_000, 0],
      ["나상회", "received", 300_000, 300_000, 0],
      ["다유통", "received", 400_000, 400_000, 0],
      ["마농원", null, 0, 0, 0]
    ]);
    expect(rows[4]).toMatchObject({ noBusinessNumber: true, payoutsWithoutBank: { count: 1, amount: 80_000 } });
    expect(rows[2].manual).toBe(300_000);
  });

  it("통장 내역 전 지급(2026-12-15 — 바로빌 계좌조회를 등록한 날부터만 출금이 있음): 첫 출금 전 지급은 지급 기록 금액을 보낸 돈으로 · 그 뒤 못 찾은 지급만 '통장에서 못 찾은 지급' · 통장 내역이 없으면 지급 기록 모두", () => {
    const waiting = { status: "waiting" as const, approvalNo: null, issuedOn: null, confirmedBy: null };
    const pay = (supplierName: string, period: string, amount: number, paidOn: string): ReconcilePayoutInput => {
      const end = new Date(Date.parse(`${period}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
      return { supplierName, recordKey: `w:${period}`, kind: "weekly", period, start: period, end, paidOn, amount, amounts: [amount], goodsInvoice: waiting };
    };
    const out = (id: string, date: string, amount: number, who: string) => ({ id, date, time: "10:00", amount, parts: [who], counterpartyKey: counterpartyKeyOf([who]), decision: null });
    const inv = (key: string, corpNum: string, writeDate: string, total: number) => ({ ntsSendKey: key, corpNum, corpName: "", writeDate, issueDate: writeDate, taxType: 3, supplyAmount: total, taxAmount: 0, totalAmount: total, modifyCode: "0", itemName: null });
    const input = (withdrawals: ReturnType<typeof out>[]) => ({
      today: "2026-12-15",
      withdrawals,
      payouts: [
        pay("가농원", "2026-11-02", 100_000, "2026-11-10"), // 통장 내역 전 · 세금계산서 받음
        pay("나상회", "2026-11-09", 300_000, "2026-11-20"), // 통장 내역 전 · 12월 10일 기한 지남(미발행)
        pay("다유통", "2026-12-07", 200_000, "2026-12-12"), // 통장 출금과 맞음 · 기다리는 중
        pay("라농장", "2026-12-07", 50_000, "2026-12-13") // 통장 내역이 있는 날 뒤인데 출금이 없음
      ],
      suppliers: [
        { name: "가농원", businessNumber: "1000000001", names: ["가농원"] },
        { name: "나상회", businessNumber: "1000000002", names: ["나상회"] },
        { name: "다유통", businessNumber: "1000000003", names: ["다유통"] },
        { name: "라농장", businessNumber: "1000000004", names: ["라농장"] }
      ],
      invoices: [inv("A", "1000000001", "2026-11-10", 100_000)],
      rules: {}
    });
    const result = reconcilePurchases(input([out("w0", "2026-12-11", 1_000_000, "건물임대료"), out("w1", "2026-12-12", 200_000, "다유통")]));
    const bankFrom = bankCoverageStart(result.withdrawals);
    expect(bankFrom).toBe("2026-12-11");
    const pieces = reconcilePieces(result, bankFrom);
    expect(pieces.filter((piece) => piece.source === "payout").map((piece) => [piece.withdrawalId, piece.month, piece.supplierName, piece.status, piece.sent, Math.round(piece.received)])).toEqual([
      ["pay:가농원|w:2026-11-02", "2026-11", "가농원", "received", 100_000, 100_000],
      ["pay:나상회|w:2026-11-09", "2026-11", "나상회", "missing", 300_000, 0]
    ]);
    const [december, november] = reconcileMonthRows(result, pieces, ["2026-12", "2026-11"], { bankFrom });
    expect(november).toMatchObject({
      withdrawals: { count: 0, amount: 0 },
      sent: { count: 2, amount: 400_000 },
      fromPayouts: { count: 2, amount: 400_000 },
      received: 100_000,
      statuses: { missing: { count: 1, amount: 300_000 }, received: { count: 1, amount: 100_000 } },
      payoutsWithoutBank: { count: 0, amount: 0 }
    });
    expect(december).toMatchObject({
      withdrawals: { count: 2, amount: 1_200_000 },
      sent: { count: 1, amount: 200_000 },
      fromPayouts: { count: 0, amount: 0 },
      unknown: { count: 1, amount: 1_000_000 },
      payoutsWithoutBank: { count: 1, amount: 50_000 }
    });
    const rows = reconcileSupplierRows(result, pieces, ["2026-11", "2026-12"], { bankFrom, noBusinessNumber: () => false });
    expect(rows.map((row) => [row.supplierName, row.status, row.sent.amount, row.fromPayouts.count, row.payoutsWithoutBank.count])).toEqual([
      ["나상회", "missing", 300_000, 1, 0],
      ["다유통", "waiting", 200_000, 0, 0],
      ["가농원", "received", 100_000, 1, 0],
      ["라농장", null, 0, 0, 1]
    ]);
    // 통장 내역이 하나도 없으면(계좌조회 전) 지급 기록 모두를 보낸 돈으로 — '통장에서 못 찾은 지급'은 없음
    const bare = reconcilePurchases(input([]));
    expect(bankCoverageStart(bare.withdrawals)).toBeNull();
    const barePieces = reconcilePieces(bare, null);
    expect(barePieces.map((piece) => [piece.source, piece.supplierName, piece.status])).toEqual([
      ["payout", "가농원", "received"],
      ["payout", "나상회", "missing"],
      ["payout", "다유통", "waiting"],
      ["payout", "라농장", "waiting"]
    ]);
    const bareRows = reconcileSupplierRows(bare, barePieces, ["2026-11", "2026-12"], { bankFrom: null, noBusinessNumber: () => false });
    expect(bareRows.map((row) => [row.supplierName, row.status, row.sent.amount, row.payoutsWithoutBank.count])).toEqual([
      ["나상회", "missing", 300_000, 0],
      ["다유통", "waiting", 200_000, 0],
      ["라농장", "waiting", 50_000, 0],
      ["가농원", "received", 100_000, 0]
    ]);
  });

  it("달마다 대조(2026-12-15 세 번째 — 월별 정리): 달 줄 supplierCounts = 그 달만 고른 공급사 표의 못 받은 돈·기한 지남·상태 수 · '모든 달'은 공급사마다 달을 합쳐 세서 다른 달에 더 받은 세금계산서가 덜 받은 달을 채움", () => {
    const waiting = { status: "waiting" as const, approvalNo: null, issuedOn: null, confirmedBy: null };
    const pay = (supplierName: string, period: string, amount: number, paidOn: string): ReconcilePayoutInput => {
      const end = new Date(Date.parse(`${period}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
      return { supplierName, recordKey: `w:${period}`, kind: "weekly", period, start: period, end, paidOn, amount, amounts: [amount], goodsInvoice: waiting };
    };
    const out = (id: string, date: string, amount: number, who: string) => ({ id, date, time: "10:00", amount, parts: [who], counterpartyKey: counterpartyKeyOf([who]), decision: null });
    const inv = (key: string, corpNum: string, writeDate: string, total: number) => ({ ntsSendKey: key, corpNum, corpName: "", writeDate, issueDate: writeDate, taxType: 3, supplyAmount: total, taxAmount: 0, totalAmount: total, modifyCode: "0", itemName: null });
    const result = reconcilePurchases({
      today: "2026-12-15",
      withdrawals: [
        out("g11", "2026-11-10", 100_000, "가농원"),
        out("n11", "2026-11-17", 300_000, "나상회"),
        out("d11", "2026-11-12", 100_000, "다유통"),
        out("g12", "2026-12-14", 200_000, "가농원"),
        out("d12", "2026-12-14", 100_000, "다유통")
      ],
      payouts: [
        pay("가농원", "2026-11-02", 100_000, "2026-11-10"), // 11월 · 세금계산서 같은 금액 → 받음
        pay("나상회", "2026-11-09", 300_000, "2026-11-17"), // 11월 · 12월 10일 기한 지남 → 미발행
        pay("다유통", "2026-11-02", 100_000, "2026-11-12"), // 11월 · 150,000원짜리 한 장 → 금액 다름(50,000원 더 받음)
        pay("가농원", "2026-12-07", 200_000, "2026-12-14"), // 12월 · 기다리는 중
        pay("다유통", "2026-12-07", 100_000, "2026-12-14") // 12월 · 기다리는 중
      ],
      suppliers: [
        { name: "가농원", businessNumber: "1000000001", names: ["가농원"] },
        { name: "나상회", businessNumber: "1000000002", names: ["나상회"] },
        { name: "다유통", businessNumber: "1000000003", names: ["다유통"] }
      ],
      invoices: [inv("G", "1000000001", "2026-11-08", 100_000), inv("D", "1000000003", "2026-11-08", 150_000)],
      rules: {}
    });
    const bankFrom = bankCoverageStart(result.withdrawals);
    const pieces = reconcilePieces(result, bankFrom);
    const [december, november] = reconcileMonthRows(result, pieces, ["2026-12", "2026-11"], { bankFrom });
    expect(november.supplierCounts).toEqual({ count: 3, statuses: { missing: 1, partial: 1, waiting: 0, received: 1 }, owed: { count: 1, amount: 300_000 }, late: { count: 1, amount: 300_000 } });
    expect(december.supplierCounts).toEqual({ count: 2, statuses: { missing: 0, partial: 0, waiting: 2, received: 0 }, owed: { count: 2, amount: 300_000 }, late: { count: 0, amount: 0 } });
    // 그 달만 고른 공급사 표(숫자 카드)와 같은 셈
    for (const row of [november, december]) {
      const rows = reconcileSupplierRows(result, pieces, row.month, { bankFrom, noBusinessNumber: () => false });
      const owedRows = rows.filter((item) => reconcileOwedOf(item) > 0);
      expect(row.supplierCounts.owed).toEqual({ count: owedRows.length, amount: owedRows.reduce((sum, item) => sum + reconcileOwedOf(item), 0) });
      const lateRows = rows.filter((item) => item.statuses.missing.count > 0);
      expect(row.supplierCounts.late).toEqual({ count: lateRows.length, amount: lateRows.reduce((sum, item) => sum + item.statuses.missing.amount, 0) });
      for (const status of ["missing", "partial", "waiting", "received"] as const) expect(row.supplierCounts.statuses[status]).toBe(rows.filter((item) => item.status === status).length);
    }
    // 모든 달: 가농원 200,000(기다리는 중) + 나상회 300,000 + 다유통 50,000(11월에 50,000원 더 받아 12월 100,000원 중 50,000원만) = 550,000원 < 달 합 600,000원
    const all = reconcileSupplierRows(result, pieces, ["2026-11", "2026-12"], { bankFrom, noBusinessNumber: () => false });
    expect(all.map((item) => [item.supplierName, item.status, reconcileOwedOf(item)])).toEqual([["나상회", "missing", 300_000], ["다유통", "partial", 50_000], ["가농원", "waiting", 200_000]]);
  });
});

describe("통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서", () => {
  it("가져오기 → 받는 분 이름·예금주·대량이체로 지급과 짝 · 세금계산서 한 장·두 장 합·승인번호 · 금액 다름 · 미발행 · 계좌번호 전체는 응답에 없음", async () => {
    const admin = await adminToken();
    await seed(admin);
    const before = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    expect(before.ok, before.message).toBe(true);
    expect(before.data).toMatchObject({ ready: true, stale: true, barobill: { ready: true }, withdrawals: [] });

    const synced = await call<{ bank: { rows: number; ok: boolean; accounts: Array<{ bankName: string; tail: string }> }; invoices: { rows: number; ok: boolean }; autoConfirmed: number }>(admin, "/admin/tax-invoices/reconcile/sync", "POST", { trigger: "view" });
    expect(synced.ok, synced.message).toBe(true);
    expect(synced.data.bank).toMatchObject({ ok: true, rows: 6, accounts: [{ bankName: "하나은행", tail: "1234" }] });
    expect(synced.data.invoices).toMatchObject({ ok: true, rows: 6 });
    expect(synced.data.autoConfirmed).toBe(0); // 시험 서버: 정산 기록을 바꾸지 않음
    // 입금·출금 함께(TransDirection 1 — 2026-12-16까지는 출금만 3) · 100건씩 · 두 쪽 · 홈택스는 과세+영세(1)·면세(3) — 최근 190일(6월 7일부터) 뒤에
    // 예전 기간 채우기(2026-12-15 네 번째 요청)
    const logCalls = calls.filter((item) => item.method === "GetPeriodBankAccountTransLog");
    expect(logCalls.map((item) => [tag(item.body, "TransDirection"), tag(item.body, "CountPerPage"), tag(item.body, "CurrentPage"), tag(item.body, "ID"), tag(item.body, "StartDate")])).toEqual([
      ["1", "100", "1", "doogo_holdings", "20260607"], ["1", "100", "2", "doogo_holdings", "20260607"], ["1", "100", "1", "doogo_holdings", "20260101"]
    ]);
    expect(calls.filter((item) => item.method === "GetPeriodTaxInvoicePurchaseListEx").map((item) => [tag(item.body, "TaxType"), tag(item.body, "StartDate")])).toEqual([["1", "20260607"], ["3", "20260607"], ["1", "20251201"], ["3", "20251201"]]);

    const view = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    expect(view.ok, view.message).toBe(true);
    expect(view.text).not.toContain(ACCOUNT);
    expect(view.text).not.toContain(FAKE_KEY);
    expect(view.data.stale).toBe(false);
    expect(view.data.withdrawals).toHaveLength(5);
    expect(view.data.withdrawals.every((row) => !row.id.includes(ACCOUNT) && row.id.startsWith(reconcile.bankAccountKey(ACCOUNT)))).toBe(true);
    const spring = byText(view.data, "봄날농원");
    expect(spring).toMatchObject({ status: "linked", how: "name", supplierName: "봄날농원", account: "하나은행 1234", invoice: { status: "received", how: "exact", expected: 1_200_000, received: 1_200_000 } });
    expect(spring.invoice?.invoices[0].key).toBe("20261206-41000000-00000001");
    expect(byText(view.data, "김철수")).toMatchObject({ status: "linked", how: "name", supplierName: "바다상회", invoice: { status: "received", how: "pair", received: 550_000 } });
    // 대량이체: 하늘과수원(승인번호로 받음) + 구름유통(아직 — 기한 1월 10일 전이라 기다리는 중)
    const bulk = byText(view.data, "대량이체");
    expect(bulk).toMatchObject({ status: "linked", how: "bulk", supplierName: null, invoice: { status: "waiting", expected: 500_000, deadline: "2027-01-10" } });
    expect(bulk.payouts.map((item) => item.supplierName).sort()).toEqual(["구름유통", "하늘과수원"]);
    expect(byText(view.data, "건물임대료")).toMatchObject({ status: "unknown", supplierName: null, invoice: null, rulable: true });
    // 산들농장: 공급사 정산에 지급 기록이 없음 → 통장 출금 700,000원 자체를 받을 세금계산서로 · 그 달에 650,000원짜리만 받음
    expect(byText(view.data, "산들농장")).toMatchObject({ status: "no_record", supplierName: "산들농장", invoice: { status: "partial", expected: 700_000, received: 650_000 } });
    expect(view.data.totals).toMatchObject({ withdrawals: 5, linked: 3, noRecord: 1, unknown: 1, ignored: 0 });
    expect(view.data.supplierInvoices.map((item) => [item.supplierName, item.total, item.linked])).toEqual([
      ["산들농장", 650_000, false],
      ["하늘과수원", 300_000, true],
      ["바다상회", 330_000, true],
      ["바다상회", 220_000, true],
      ["봄날농원", 1_200_000, true]
    ]);
    expect(view.data.otherInvoices).toEqual({ count: 1, amount: 55_000 });
    expect(view.data.payoutsWithoutBank).toEqual([]);
    // '출금 대조' 메뉴: 달마다(출금 대조 시작 달 2026-08 ~ 이번 달, 최근 달 먼저) 보낸 돈 ↔ 받은 세금계산서
    expect(view.data.months.map((row) => row.month)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01"]);
    expect(view.data.months[0]).toMatchObject({
      withdrawals: { count: 5, amount: 4_950_000 },
      sent: { count: 4, amount: 2_950_000 },
      received: 2_700_000,
      diff: -250_000,
      manual: 0,
      statuses: { received: { count: 3, amount: 2_050_000 }, waiting: { count: 1, amount: 200_000 }, partial: { count: 1, amount: 700_000 }, missing: { count: 0, amount: 0 } },
      unknown: { count: 1, amount: 2_000_000 },
      ignored: { count: 0, amount: 0 },
      deadline: "2027-01-10",
      payoutsWithoutBank: { count: 0, amount: 0 },
      invoices: { count: 5, amount: 2_700_000, unmatched: { count: 1, amount: 650_000 } }
    });
    expect(view.data.months[1]).toMatchObject({ sent: { count: 1, amount: 800_000 }, received: 0, diff: -800_000, statuses: { missing: { count: 1, amount: 800_000 } }, deadline: "2026-12-10" });
    // 그 달 공급사마다: 금액 다름 → 기다리는 중 → 받음(차이 0은 이름 순)
    expect(view.data.bySupplier.map((row) => [row.supplierName, row.status, row.sent.amount, row.received, row.diff])).toEqual([
      ["산들농장", "partial", 700_000, 650_000, -50_000],
      ["구름유통", "waiting", 200_000, 0, -200_000],
      ["바다상회", "received", 550_000, 550_000, 0],
      ["봄날농원", "received", 1_200_000, 1_200_000, 0],
      ["하늘과수원", "received", 300_000, 300_000, 0]
    ]);
    expect(view.data.bySupplier[0].invoices).toEqual({ count: 1, amount: 650_000, unmatched: { count: 1, amount: 650_000 } });
    expect(view.data.bySupplier[1]).toMatchObject({ deadline: "2027-01-10", sent: { count: 1 } });
    // 출금 줄마다 맞춘 세금계산서 금액 · 대량이체는 공급사마다 몫
    expect(byText(view.data, "대량이체")).toMatchObject({ received: 300_000, shares: [{ supplierName: "구름유통", sent: 200_000, received: 0 }, { supplierName: "하늘과수원", sent: 300_000, received: 300_000 }] });
    expect(byText(view.data, "산들농장")).toMatchObject({ received: 650_000, shares: [] });
    expect(byText(view.data, "건물임대료")).toMatchObject({ received: 0, shares: [] });
    // 들녘농원 11월 월 정산(11/30 지급) — 세금계산서 기한 12월 10일이 지남 → 미발행
    expect(view.data.open).toEqual({ missing: 1, missingAmount: 800_000, months: ["2026-11"] });
    const november = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-11");
    expect(byText(november.data, "들녘농원")).toMatchObject({ status: "linked", invoice: { status: "missing", deadline: "2026-12-10" } });
    expect(november.data.totals).toMatchObject({ missing: 1, missingAmount: 800_000 });
    // 시험 서버라 물품 대금 세금계산서 상태는 그대로
    expect(await goodsInvoice("봄날농원", "w:2026-11-30")).toBeNull();
    expect(await goodsInvoice("하늘과수원", "w:2026-11-30")).toMatchObject({ status: "reported" });
  });

  it("한 표 화면(2026-12-15): 모든 달(month=all) 공급사마다 · 표는 확인 필요 출금만(list=unknown) · 펼치면 그 공급사 출금·세금계산서(supplier=) · 공급사 지급 아님(list=ignored) · 사업자등록번호", async () => {
    const admin = await adminToken();
    await seed(admin);
    await call(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    // 예전 주소(그 달 · 목록 전부)는 그대로
    const december = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    expect(december.data).toMatchObject({ month: "2026-12", list: "all", supplier: null, withdrawalsTotal: 5 });
    expect(december.data.withdrawals).toHaveLength(5);

    const summary = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=all&list=unknown");
    expect(summary.ok, summary.message).toBe(true);
    expect(summary.data).toMatchObject({ month: "all", list: "unknown", supplier: null, withdrawalsTotal: 1, payoutsWithoutBank: [], supplierInvoices: [] });
    expect(summary.data.withdrawals.map((row) => [row.text, row.status])).toEqual([["건물임대료 · 12월분 · 인터넷", "unknown"]]);
    // 합계는 목록과 상관없이 그 기간 전부(11월 1건 + 12월 5건)
    expect(summary.data.totals).toMatchObject({ withdrawals: 6, linked: 4, noRecord: 1, unknown: 1, ignored: 0, missing: 1, missingAmount: 800_000 });
    expect(summary.data.months.map((row) => row.month)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01"]);
    // 2026-12-15 세 번째(달마다 대조 줄): 그 달을 공급사마다 센 것 — 그 달을 고르면 보이는 숫자 카드·상태 탭과 같음
    expect(summary.data.months[0].supplierCounts).toEqual({ count: 5, statuses: { missing: 0, partial: 1, waiting: 1, received: 3 }, owed: { count: 2, amount: 250_000 }, late: { count: 0, amount: 0 } });
    expect(summary.data.months[1].supplierCounts).toEqual({ count: 1, statuses: { missing: 1, partial: 0, waiting: 0, received: 0 }, owed: { count: 1, amount: 800_000 }, late: { count: 1, amount: 800_000 } });
    expect(summary.data.months[4].supplierCounts).toEqual({ count: 0, statuses: { missing: 0, partial: 0, waiting: 0, received: 0 }, owed: { count: 0, amount: 0 }, late: { count: 0, amount: 0 } });
    // 모든 달 공급사마다: 미발행(11월 들녘농원) → 금액 다름 → 기다리는 중 → 받음(이름 순)
    expect(summary.data.bySupplier.map((row) => [row.supplierName, row.status, row.sent.amount, row.received, row.diff, row.businessNumber])).toEqual([
      ["들녘농원", "missing", 800_000, 0, -800_000, "777-81-00006"],
      ["산들농장", "partial", 700_000, 650_000, -50_000, "444-81-00003"],
      ["구름유통", "waiting", 200_000, 0, -200_000, "666-81-00005"],
      ["바다상회", "received", 550_000, 550_000, 0, "333-81-00002"],
      ["봄날농원", "received", 1_200_000, 1_200_000, 0, "220-81-00001"],
      ["하늘과수원", "received", 300_000, 300_000, 0, "555-81-00004"]
    ]);
    expect(summary.data.bySupplier[0]).toMatchObject({ deadline: "2026-12-10", statuses: { missing: { count: 1, amount: 800_000 } } });

    // 펼치기: 그 공급사 출금(대량이체 포함) · 받은 세금계산서만
    const cloud = await call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?month=all&supplier=${encodeURIComponent("구름유통")}`);
    expect(cloud.data).toMatchObject({ supplier: "구름유통", withdrawalsTotal: 1, supplierInvoices: [] });
    expect(cloud.data.withdrawals.map((row) => row.text)).toEqual(["대량이체 · 2건 · 인터넷"]);
    const sea = await call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?month=all&supplier=${encodeURIComponent("바다상회")}`);
    expect(sea.data.withdrawals.map((row) => row.text)).toEqual(["김철수 · 인터넷"]);
    expect(sea.data.supplierInvoices.map((item) => [item.supplierName, item.total, item.linked])).toEqual([["바다상회", 330_000, true], ["바다상회", 220_000, true]]);
    const field = await call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?month=2026-11&supplier=${encodeURIComponent("들녘농원")}`);
    expect(field.data.withdrawals.map((row) => [row.text, row.invoice?.status])).toEqual([["들녘농원 · 인터넷", "missing"]]);
    expect(field.data.bySupplier.map((row) => row.supplierName)).toEqual(["들녘농원"]);

    // 공급사 지급 아님으로 정하면 확인 필요 목록에서 빠지고 list=ignored 에 보임
    const rent = summary.data.withdrawals[0];
    await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: rent.id, decision: "ignore" });
    const unknownAfter = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=all&list=unknown");
    expect(unknownAfter.data.withdrawals).toEqual([]);
    const ignored = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=all&list=ignored");
    expect(ignored.data.withdrawals.map((row) => [row.text, row.status, row.decided])).toEqual([["건물임대료 · 12월분 · 인터넷", "ignored", true]]);
    expect(ignored.data.totals).toMatchObject({ unknown: 0, ignored: 1 });

    // 잘못된 값
    expect((await call(admin, "/admin/tax-invoices/reconcile?month=all&list=nope")).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/reconcile?month=2026-13")).status).toBe(400);
    expect((await call(null, "/admin/tax-invoices/reconcile?month=all&list=unknown")).status).toBe(401);
  });

  it("계좌조회를 늦게 등록(2026-12-15): 통장 출금이 없으면 지급 기록으로 보낸 돈을 셈 · 첫 출금 전 지급도 지급 기록으로 · 받은 세금계산서 유무(hasInvoiceData)", async () => {
    const admin = await adminToken();
    await seed(admin);
    type Line = [string, string | null, number, number, number];
    const lines = (view: PurchaseReconcileView): Line[] => view.bySupplier.map((row) => [row.supplierName, row.status, row.sent.amount, row.fromPayouts.count, row.payoutsWithoutBank.count]);
    // 가져오기 전: 통장 출금·세금계산서 없음 → 공급사 정산 지급 기록만으로(11월 들녘농원은 12월 10일 기한이 지나 미발행)
    const before = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=all&list=unknown");
    expect(before.ok, before.message).toBe(true);
    expect(before.data).toMatchObject({ hasBankData: false, bankFrom: null, hasInvoiceData: false, payoutsWithoutBank: [], payoutsBeforeBank: [] });
    expect(lines(before.data)).toEqual([
      ["들녘농원", "missing", 800_000, 1, 0],
      ["봄날농원", "waiting", 1_200_000, 1, 0],
      ["바다상회", "waiting", 550_000, 1, 0],
      ["하늘과수원", "waiting", 300_000, 1, 0],
      ["구름유통", "waiting", 200_000, 1, 0]
    ]);
    const deul = await call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?month=all&supplier=${encodeURIComponent("들녘농원")}`);
    expect(deul.data.payoutsBeforeBank.map((row) => [row.supplierName, row.amount, row.paidOn, row.invoice.status])).toEqual([["들녘농원", 800_000, "2026-11-30", "missing"]]);
    expect(deul.data.payoutsWithoutBank).toEqual([]);

    // 계좌조회를 12월 10일에 등록해 그날 출금부터만 있음 → 그 전 지급은 지급 기록으로 · 세금계산서는 가져옴
    bankPages = [[log("R-0104", "20261210090000", 2_000_000, "건물임대료", "12월분"), log("R-0105", "20261210113000", 700_000, "산들농장")]];
    const synced = await call<ReconcileSyncState>(admin, "/admin/tax-invoices/reconcile/sync", "POST");
    expect(synced.data.bank).toMatchObject({ ok: true, rows: 2 });
    expect(synced.data.invoices).toMatchObject({ ok: true, rows: 6 });
    const after = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=all&list=unknown");
    expect(after.data).toMatchObject({ hasBankData: true, bankFrom: "2026-12-10", hasInvoiceData: true });
    expect(lines(after.data)).toEqual([
      ["들녘농원", "missing", 800_000, 1, 0],
      ["산들농장", "partial", 700_000, 0, 0],
      ["구름유통", "waiting", 200_000, 1, 0],
      ["바다상회", "received", 550_000, 1, 0],
      ["봄날농원", "received", 1_200_000, 1, 0],
      ["하늘과수원", "received", 300_000, 1, 0]
    ]);
    const [december, november] = after.data.months;
    expect(november).toMatchObject({ month: "2026-11", sent: { count: 1, amount: 800_000 }, fromPayouts: { count: 1, amount: 800_000 }, withdrawals: { count: 0, amount: 0 }, payoutsWithoutBank: { count: 0, amount: 0 } });
    expect(december).toMatchObject({ month: "2026-12", fromPayouts: { count: 4, amount: 2_250_000 }, withdrawals: { count: 2, amount: 2_700_000 }, unknown: { count: 1, amount: 2_000_000 }, payoutsWithoutBank: { count: 0, amount: 0 } });
    const spring = await call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?month=all&supplier=${encodeURIComponent("봄날농원")}`);
    expect(spring.data.withdrawals).toEqual([]);
    expect(spring.data.payoutsBeforeBank.map((row) => [row.amount, row.paidOn, row.invoice.status, row.invoice.received])).toEqual([[1_200_000, "2026-12-08", "received", 1_200_000]]);
    expect(spring.data.supplierInvoices.map((row) => row.total)).toEqual([1_200_000]);
  });

  it("운영 서버: 홈택스 세금계산서와 짝지어진 지급은 '발행 확인'을 저절로(승인번호·발행일 · 공급사 알림 기록은 그대로) · 다시 가져와도 한 번만", async () => {
    const admin = await adminToken();
    await seed(admin);
    process.env.BAROBILL_ENV = "live";
    const synced = await call<{ autoConfirmed: number; env: string }>(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    expect(synced.ok, synced.message).toBe(true);
    expect(synced.data).toMatchObject({ env: "live", autoConfirmed: 3 });
    expect(await goodsInvoice("봄날농원", "w:2026-11-30")).toMatchObject({ status: "confirmed", approvalNo: "20261206-41000000-00000001", issuedOn: "2026-12-06", confirmedBy: "홈택스 자동 대조" });
    expect(await goodsInvoice("바다상회", "w:2026-11-30")).toMatchObject({ status: "confirmed", approvalNo: "20261206-41000000-00000011" });
    expect(await goodsInvoice("하늘과수원", "w:2026-11-30")).toMatchObject({ status: "confirmed", approvalNo: "20261207-41000000-00000099", reportedBy: "하늘과수원", confirmedBy: "홈택스 자동 대조" });
    expect(await goodsInvoice("구름유통", "w:2026-11-30")).toBeNull();
    expect(await goodsInvoice("들녘농원", "2026-11")).toBeNull();
    // 기존 '물품 대금 세금계산서 받기' 칸에도 받음으로
    const goods = await call<{ rows: Array<{ supplierName: string; info: { status: string } }> }>(admin, "/admin/tax-invoices/goods?month=2026-12");
    expect(goods.data.rows.filter((row) => row.info.status === "confirmed").map((row) => row.supplierName).sort()).toEqual(["바다상회", "봄날농원", "하늘과수원"]);
    const again = await call<{ autoConfirmed: number }>(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    expect(again.data.autoConfirmed).toBe(0);
  });

  it("확인 필요 → '공급사 지급 아님'(같은 받는 분은 다음부터도) → 다음 달 임대료도 저절로 빠짐 · 원래대로 · 공급사 지정", async () => {
    const admin = await adminToken();
    await seed(admin);
    await call(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    let view = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    const rent = byText(view.data, "건물임대료");
    const ignored = await call<{ remembered: boolean }>(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: rent.id, decision: "ignore", remember: true });
    expect(ignored.ok, ignored.message).toBe(true);
    expect(ignored.data.remembered).toBe(true);
    bankPages = [[...bankPages[0], ...bankPages[1], log("R-0106", "20261211090000", 2_000_000, "건물 임대료", "1월분"), log("R-0107", "20261211100000", 400_000, "홍길동")]];
    await call(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    view = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    expect(view.data.withdrawals.filter((row) => row.text.replace(/\s/g, "").startsWith("건물임대료")).map((row) => [row.status, row.how, row.decided])).toEqual([["ignored", "rule", false], ["ignored", "decision", true]]);
    expect(view.data.totals).toMatchObject({ ignored: 2, unknown: 1 });
    // 홍길동(누구인지 모름) → 구름유통에 보낸 것으로 지정 — 구름유통 지급 기록은 대량이체와 이미 짝지어져 있어 '지급 기록 없음'(통장 출금으로 세금계산서를 기다림)
    const someone = byText(view.data, "홍길동");
    expect(someone.status).toBe("unknown");
    const named = await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: someone.id, decision: "supplier", supplierName: "구름유통" });
    expect(named.ok, named.message).toBe(true);
    const unknownSupplier = await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: someone.id, decision: "supplier", supplierName: "없는공급사" });
    expect(unknownSupplier.status).toBe(400);
    // 원래대로 + 규칙도 지우면 두 임대료 다시 확인 필요
    await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: rent.id, decision: "clear", remember: true });
    view = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    expect(byText(view.data, "홍길동")).toMatchObject({ status: "no_record", how: "decision", supplierName: "구름유통", decided: true, invoice: { status: "waiting", expected: 400_000 } });
    expect(view.data.withdrawals.filter((row) => row.text.replace(/\s/g, "").startsWith("건물임대료")).map((row) => row.status)).toEqual(["unknown", "unknown"]);
    expect((await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: "nope|1", decision: "ignore" })).status).toBe(404);
  });

  it("바로빌 화면 주소(계좌 등록 · 홈택스 매입 조회 신청) · 계좌가 없으면 까닭 · 바로빌 아이디가 없으면 가져오지 않음", async () => {
    const admin = await adminToken();
    await seed(admin);
    const bank = await call<{ url: string }>(admin, "/admin/tax-invoices/reconcile/barobill-url", "POST", { page: "bank" });
    expect(bank.ok, bank.message).toBe(true);
    expect(bank.data.url).toContain("bankaccount");
    expect(tag(calls.find((item) => item.method === "GetBankAccountManagementURL")!.body, "ID")).toBe("doogo_holdings");
    const hometax = await call<{ url: string }>(admin, "/admin/tax-invoices/reconcile/barobill-url", "POST", { page: "hometax" });
    expect(hometax.data.url).toContain("hometax");
    expect((await call(admin, "/admin/tax-invoices/reconcile/barobill-url", "POST", { page: "other" })).status).toBe(400);

    accountsXml = "";
    const empty = await call<{ bank: { ok: boolean; error: string } }>(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    expect(empty.data.bank.ok).toBe(false);
    expect(empty.data.bank.error).toContain("등록된 계좌가 없어요");

    await call(admin, "/admin/tax-invoices/barobill/settings", "PUT", { userId: "" });
    const view = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    expect(view.data.barobill).toMatchObject({ ready: false });
    expect(view.data.stale).toBe(false);
    expect((await call(null, "/admin/tax-invoices/reconcile?month=2026-12")).status).toBe(401);
  });

  it("매일 아침 8시 cron: 정산 메일 다음에 출금·세금계산서를 가져옴(정산 메일이 꺼져 있어도)", async () => {
    const admin = await adminToken();
    await seed(admin);
    process.env.CRON_SECRET = "cron-secret-for-test";
    const off = await fetchWithAuth(app, admin, "/api/settlement-mail/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: false }) });
    expect(off.status).toBe(200);
    const res = await app.fetch(new Request("http://localhost/api/settlement-mail/cron", { headers: { Authorization: "Bearer cron-secret-for-test" } }));
    const body = await res.json() as { ok: boolean; data: { off: boolean; reconcile: { withdrawals: number; invoices: number; bankOk: boolean } } };
    expect(body.ok).toBe(true);
    expect(body.data.off).toBe(true);
    expect(body.data.reconcile).toMatchObject({ withdrawals: 6, invoices: 6, bankOk: true });
  });

  it("서버 함수 60초 제한: 남은 시간이 모자라면 가져오지 않고 마지막 결과를 그대로 둠(아침 cron에서 정산 메일이 오래 걸린 날)", async () => {
    const admin = await adminToken();
    await seed(admin);
    const first = await reconcile.syncPurchaseReconcile({ trigger: "admin" });
    expect(first.bank).toMatchObject({ ok: true, rows: 6 });
    calls = [];
    const skipped = await reconcile.syncPurchaseReconcile({ trigger: "cron", deadline: Date.now() + 10_000 });
    expect(skipped).toMatchObject({ at: null, trigger: "cron", bank: null, invoices: null });
    expect(calls).toEqual([]);
    const view = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
    expect(view.data.sync).toMatchObject({ at: TODAY.toISOString(), trigger: "admin", bank: { rows: 6 } });
    expect(view.data.withdrawals).toHaveLength(5);
  });

  it("045 표가 없는 DB(운영 배포 전 미리보기): ready false · 가져오기는 아무것도 하지 않음 · 정하기는 409", async () => {
    const admin = await adminToken();
    await seed(admin);
    await executeSql("DROP TABLE bank_transactions");
    await executeSql("DROP TABLE purchase_tax_invoices");
    reconcile.resetPurchaseReconcileForTest();
    try {
      const view = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-12");
      expect(view.ok, view.message).toBe(true);
      expect(view.data).toMatchObject({ ready: false, stale: false, withdrawals: [], months: [], bySupplier: [] });
      const synced = await call<{ at: string | null }>(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
      expect(synced.ok).toBe(true);
      expect(synced.data.at).toBeNull();
      expect(calls.some((item) => item.method === "GetPeriodBankAccountTransLog")).toBe(false);
      expect((await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: "x|1", decision: "ignore" })).status).toBe(409);
      expect((await call(admin, "/admin/tax-invoices/reconcile/undo", "POST", { action: "00000000-0000-4000-8000-000000000000" })).status).toBe(409);
    } finally {
      const migration = readFileSync(join(import.meta.dirname, "../migrations/045_purchase_reconcile.sql"), "utf8");
      for (const statement of migration.replace(/--.*$/gm, "").split(";").map((part) => part.trim()).filter(Boolean)) await executeSql(statement);
      reconcile.resetPurchaseReconcileForTest();
    }
  });
});

describe("출금 대조 2차(2026-12-15 두 번째 요청): 8월부터 대조 · 매출처(위탁셀러) 환불 · 고친 출금 · 되돌리기", () => {
  const DECIDE = "/admin/tax-invoices/reconcile/decide";
  const UNDO = "/admin/tax-invoices/reconcile/undo";
  const view = (admin: string, query: string) => call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?${query}`);
  const head = (row: { text: string }) => row.text.split(" · ")[0];

  it("1월부터 대조(같은 날 네 번째 요청 — 예전 8월): 바로빌은 최근 190일(6월 7일부터, 최근 것부터) + 그 앞 1월 1일 ~ 6월 6일을 한 번 채움 · 세금계산서는 12월 1일부터 · 정산 기록이 없는 9월 공급사 출금은 '지급 기록 없음'으로 세금계산서와 맞춤 · 작년 12월 출금은 대조에 넣지 않음 · 달 목록 1월부터 · 다음 가져오기는 채운 기간을 다시 묻지 않음", async () => {
    const admin = await adminToken();
    await seed(admin);
    bankPages = [[
      log("R-1231", "20251231100000", 330_000, "봄날농원"),
      log("R-0301", "20260310100000", 210_000, "봄날농원"),
      log("R-0901", "20260915100000", 440_000, "봄날농원"),
      log("R-1001", "20261020100000", 120_000, "카드대금"),
      ...bankPages[0],
      ...bankPages[1]
    ]];
    invoices.exempt.push(invoice("202609304100000000000201", "20260930", "2208100001", "봄날농원", 440_000, 0, 3));
    // 1월 출금(3월 10일)의 세금계산서는 바로빌 한 번 조회 한도(200일) 앞쪽이라 예전 기간 채우기로 받음
    invoices.exempt.push(invoice("202603104100000000000301", "20260310", "2208100001", "봄날농원", 210_000, 0, 3));
    const synced = await call<ReconcileSyncState>(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    expect(synced.ok, synced.message).toBe(true);
    const bankCalls = calls.filter((item) => item.method === "GetPeriodBankAccountTransLog").map((item) => [tag(item.body, "StartDate"), tag(item.body, "EndDate"), tag(item.body, "OrderDirection")]);
    expect(bankCalls[0]).toEqual(["20260607", "20261214", "2"]);
    expect(bankCalls[bankCalls.length - 1]).toEqual(["20260101", "20260606", "2"]);
    expect(calls.filter((item) => item.method === "GetPeriodTaxInvoicePurchaseListEx").map((item) => [tag(item.body, "StartDate"), tag(item.body, "EndDate")])).toEqual([["20260607", "20261214"], ["20260607", "20261214"], ["20251201", "20260606"], ["20251201", "20260606"]]);
    // 최근 190일 안 출금 8건(9·10월 2건 + 11·12월 6건) — 3월 출금은 예전 기간 채우기로 · 작년 12월 31일은 어느 조회에도 안 걸림
    expect(synced.data.bank).toMatchObject({ from: "2026-06-07", to: "2026-12-14", rows: 8 });
    expect(synced.data.invoices).toMatchObject({ from: "2026-06-07" });
    // 다음 가져오기는 최근 190일만(채운 앞쪽 기간은 다시 묻지 않음)
    calls = [];
    await call<ReconcileSyncState>(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    expect(calls.filter((item) => item.method === "GetPeriodBankAccountTransLog").every((item) => tag(item.body, "StartDate") === "20260607")).toBe(true);
    expect(calls.filter((item) => item.method === "GetPeriodTaxInvoicePurchaseListEx").map((item) => tag(item.body, "StartDate"))).toEqual(["20260607", "20260607"]);

    const all = await view(admin, "month=all");
    expect(all.data.months.map((row) => row.month)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01"]);
    const month = (key: string) => all.data.months.find((row) => row.month === key)!;
    expect(month("2026-09")).toMatchObject({ withdrawals: { count: 1, amount: 440_000 }, sent: { count: 1, amount: 440_000 }, received: 440_000, diff: 0, statuses: { received: { count: 1, amount: 440_000 } } });
    expect(month("2026-10")).toMatchObject({ withdrawals: { count: 1, amount: 120_000 }, unknown: { count: 1, amount: 120_000 }, sent: { count: 0, amount: 0 } });
    expect(month("2026-08")).toMatchObject({ withdrawals: { count: 0, amount: 0 } });
    expect(month("2026-03")).toMatchObject({ withdrawals: { count: 1, amount: 210_000 }, sent: { count: 1, amount: 210_000 }, received: 210_000, statuses: { received: { count: 1, amount: 210_000 } } });
    // 작년 12월 출금은 대조에 넣지 않음(바로빌도 1월 1일부터만 물음) · 통장 출금이 있는 첫날 = 3월 10일
    expect(all.data.withdrawals.some((row) => row.date < "2026-01-01")).toBe(false);
    expect(all.data.bankFrom).toBe("2026-03-10");
    const spring = await view(admin, `month=2026-09&supplier=${encodeURIComponent("봄날농원")}`);
    expect(spring.data.withdrawals.map((row) => [row.date, row.status, row.how, row.invoice?.status, row.invoice?.how])).toEqual([["2026-09-15", "no_record", "name", "received", "exact"]]);
    expect(spring.data.supplierInvoices.map((row) => [row.writeDate, row.linked])).toEqual([["2026-09-30", true]]);
    // 12월 봄날농원 정산 지급은 그대로 12월 세금계산서와
    const december = await view(admin, `month=2026-12&supplier=${encodeURIComponent("봄날농원")}`);
    expect(december.data.withdrawals.map((row) => [row.date, row.status, row.invoice?.status])).toEqual([["2026-12-08", "linked", "received"]]);
  });

  it("매출처(위탁셀러) 환불: 공급사 지급 아님처럼 대조에서 빼고 따로 셈(months.refunds · totals.refunds · list=refund) · 같은 받는 분 다음 출금도 · 공급사 지급 아님 목록에는 안 나옴", async () => {
    const admin = await adminToken();
    await seed(admin);
    const pages = [...bankPages[0], ...bankPages[1]];
    bankPages = [[...pages, log("R-0201", "20261211090000", 35_000, "나도건강", "환불")]];
    await call(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    const unknown = await view(admin, "month=2026-12&list=unknown");
    const refund = byText(unknown.data, "나도건강");
    expect(refund).toMatchObject({ status: "unknown", ignoreReason: null, rule: null });
    const decided = await call<ReconcileDecideResult>(admin, DECIDE, "POST", { id: refund.id, decision: "refund", remember: true });
    expect(decided.ok, decided.message).toBe(true);
    expect(decided.data).toMatchObject({ decision: "refund", remembered: true, supplierName: null });
    expect(decided.data.action).toEqual(expect.any(String));
    // 같은 받는 분(숫자만 다름)의 다음 출금은 규칙으로 저절로 매출처 환불
    bankPages = [[...pages, log("R-0201", "20261211090000", 35_000, "나도건강", "환불"), log("R-0202", "20261212090000", 12_000, "나도건강", "환불2")]];
    await call(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    const refunds = await view(admin, "month=2026-12&list=refund");
    expect(refunds.data.withdrawals.map((row) => [head(row), row.amount, row.status, row.ignoreReason, row.how, row.decided])).toEqual([
      ["나도건강", 12_000, "ignored", "refund", "rule", false],
      ["나도건강", 35_000, "ignored", "refund", "decision", true]
    ]);
    expect(refunds.data.withdrawals[0].rule).toMatchObject({ kind: "refund", supplierName: null, count: 1 });
    expect(refunds.data.totals).toMatchObject({ refunds: 2, ignored: 0, unknown: 1, decided: 2 });
    const december = refunds.data.months.find((row) => row.month === "2026-12")!;
    expect(december.refunds).toEqual({ count: 2, amount: 47_000 });
    expect(december.ignored).toEqual({ count: 0, amount: 0 });
    // 공급사에 보낸 돈에는 들어가지 않음(12월 공급사 출금 그대로)
    expect(december.sent.amount).toBe(unknown.data.months.find((row) => row.month === "2026-12")!.sent.amount);
    expect((await view(admin, "month=2026-12&list=ignored")).data.withdrawals).toEqual([]);
  });

  it("고친 출금(list=decided): 직접 정한 출금·같은 받는 분 규칙으로 정해진 출금을 최근 고친 것부터(누가·언제·규칙 수) · 되돌리기는 바뀌기 전 값으로(규칙 포함) · 한 번만 · 그 뒤 규칙이 다시 바뀌었으면 409", async () => {
    const admin = await adminToken();
    await seed(admin);
    bankPages = [[...bankPages[0], ...bankPages[1], log("R-0106", "20261211090000", 2_000_000, "건물 임대료", "1월분")]];
    await call(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    const unknown = await view(admin, "month=2026-12&list=unknown");
    const rentDec = byText(unknown.data, "건물임대료");
    const rentJan = byText(unknown.data, "건물 임대료");
    const sandeul = byText(await view(admin, `month=2026-12&supplier=${encodeURIComponent("산들농장")}`).then((res) => res.data), "산들농장");
    expect(sandeul).toMatchObject({ status: "no_record", how: "name", decided: false });

    // ① 12월분 임대료 → 공급사 지급 아님 + 같은 받는 분 다음에도(1월분도 규칙으로) ② 산들농장 출금을 잘못 봄날농원으로
    vi.setSystemTime(new Date("2026-12-14T04:00:00.000Z"));
    const first = await call<ReconcileDecideResult>(admin, DECIDE, "POST", { id: rentDec.id, decision: "ignore", remember: true });
    vi.setSystemTime(new Date("2026-12-14T05:00:00.000Z"));
    const second = await call<ReconcileDecideResult>(admin, DECIDE, "POST", { id: sandeul.id, decision: "supplier", supplierName: "봄날농원" });
    expect([first.data.action, second.data.action].every((action) => typeof action === "string" && action.length > 8)).toBe(true);

    const fixed = await view(admin, "month=2026-12&list=decided");
    expect(fixed.data.totals.decided).toBe(3);
    expect(fixed.data.withdrawals.map((row) => [head(row), row.status, row.how, row.decided, fixedAtOf(row), row.rule?.count ?? null])).toEqual([
      ["산들농장", "no_record", "decision", true, "2026-12-14T05:00:00.000Z", null],
      ["건물 임대료", "ignored", "rule", false, "2026-12-14T04:00:00.000Z", 1],
      ["건물임대료", "ignored", "decision", true, "2026-12-14T04:00:00.000Z", 1]
    ]);
    expect(fixed.data.withdrawals[0]).toMatchObject({ supplierName: "봄날농원", decidedAt: "2026-12-14T05:00:00.000Z" });
    expect(fixed.data.withdrawals[0].decidedBy).toEqual(expect.any(String));
    expect(fixed.data.withdrawals[1]).toMatchObject({ decidedBy: null, decidedAt: null, rule: { kind: "ignore", at: "2026-12-14T04:00:00.000Z" } });

    // 잘못 정한 산들농장 되돌리기 → 원래(받는 분 이름으로 산들농장 · 직접 정함 없음) · 두 번은 안 됨
    const undone = await call<ReconcileUndoResult>(admin, UNDO, "POST", { action: second.data.action });
    expect(undone.ok, undone.message).toBe(true);
    expect(byText((await view(admin, `month=2026-12&supplier=${encodeURIComponent("산들농장")}`)).data, "산들농장")).toMatchObject({ status: "no_record", how: "name", supplierName: "산들농장", decided: false, decidedAt: null });
    const twice = await call(admin, UNDO, "POST", { action: second.data.action });
    expect(twice.status).toBe(409);

    // 그 뒤 같은 받는 분 규칙을 다시 바꿈(1월분을 매출처 환불로 + 다음에도) → ① 되돌리기는 규칙이 달라 409
    vi.setSystemTime(new Date("2026-12-14T06:00:00.000Z"));
    const third = await call<ReconcileDecideResult>(admin, DECIDE, "POST", { id: rentJan.id, decision: "refund", remember: true });
    expect(third.ok, third.message).toBe(true);
    const blocked = await call(admin, UNDO, "POST", { action: first.data.action });
    expect(blocked.status).toBe(409);
    expect(blocked.message).toContain("같은 받는 분 규칙");
    // ③ 되돌리기(1월분 직접 정함 풀고 규칙은 ① 때 공급사 지급 아님으로) → 이제 ① 되돌리기도 됨 → 두 임대료 다시 확인 필요 · 규칙 없음
    expect((await call(admin, UNDO, "POST", { action: third.data.action })).ok).toBe(true);
    let rents = (await view(admin, "month=2026-12")).data.withdrawals.filter((row) => row.text.replace(/\s/g, "").startsWith("건물임대료"));
    expect(rents.map((row) => [row.status, row.how, row.ignoreReason])).toEqual([["ignored", "rule", "other"], ["ignored", "decision", "other"]]);
    expect((await call(admin, UNDO, "POST", { action: first.data.action })).ok).toBe(true);
    rents = (await view(admin, "month=2026-12")).data.withdrawals.filter((row) => row.text.replace(/\s/g, "").startsWith("건물임대료"));
    expect(rents.map((row) => [row.status, row.decided, row.rule])).toEqual([["unknown", false, null], ["unknown", false, null]]);
    expect((await view(admin, "month=2026-12&list=decided")).data.withdrawals).toEqual([]);
  });

  it("입력 검사: 모르는 정하기 400 · 되돌리기 열쇠 없음 400 · 없는 열쇠 409 · 로그인 없이 401 · 모르는 목록 400 · 바뀐 것이 없으면 되돌리기 열쇠 없음", async () => {
    const admin = await adminToken();
    await seed(admin);
    await call(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    const rent = byText((await view(admin, "month=2026-12&list=unknown")).data, "건물임대료");
    expect((await call(admin, DECIDE, "POST", { id: rent.id, decision: "bogus" })).status).toBe(400);
    expect((await call(admin, UNDO, "POST", {})).status).toBe(400);
    expect((await call(admin, UNDO, "POST", { action: "00000000-0000-4000-8000-000000000000" })).status).toBe(409);
    expect((await call(null, UNDO, "POST", { action: "00000000-0000-4000-8000-000000000000" })).status).toBe(401);
    expect((await view(admin, "month=2026-12&list=nope")).status).toBe(400);
    const nothing = await call<ReconcileDecideResult>(admin, DECIDE, "POST", { id: rent.id, decision: "clear" });
    expect(nothing.ok, nothing.message).toBe(true);
    expect(nothing.data.action).toBeNull();
  });
});

// 2026-12-17(관리자 "올렸어 확인해줘" 뒤 운영 기록으로 확인): 출금 대조 가져오기가 출금만(TransDirection 3)이라 바로빌 계좌(하나은행)의 입금이
// bank_transactions에 없었음 → 달마다 '총 입금'에 바로빌 입금이 빠짐. 이제 입금·출금 함께(1) · 예전 기간 채우기도 한 번 다시
describe("바로빌 입금도 가져오기(2026-12-17)", () => {
  const view = (admin: string, query: string) => call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?${query}`);
  const monthOf = (data: PurchaseReconcileView, key: string) => data.months.find((row) => row.month === key)!;
  const rowsOf = async <T,>(sql: string) => ((await executeSql(sql)) as unknown as { rows: T[] }).rows;
  const logCalls = () => calls.filter((item) => item.method === "GetPeriodBankAccountTransLog").map((item) => [tag(item.body, "TransDirection"), tag(item.body, "StartDate"), tag(item.body, "EndDate")]);

  it("입금·출금 함께 저장 · 출금 대조에는 출금만 · 달마다 총 입금 · 먼저 올린 통장 파일 입금과 같은 입금은 한 번 · 출금만 가져올 때 채운 예전 기간은 한 번 다시 · 가져온 입금 수", async () => {
    const admin = await adminToken();
    await seed(admin);
    bankPages = [[
      log("R-1110", "20261110100000", 300_000, "봄날농원"),
      depositLog("D-1105", "20261105090000", 1_000_000, "나도건강"),
      depositLog("D-1120", "20261120140000", 250_000, "구름마켓"),
      depositLog("D-1201", "20261201080000", 70_000, "이자")
    ]];
    // 바로빌이 입금을 가져오기 전에 올린 하나은행 통장 파일의 입금(운영처럼 — 하나은행 원본은 계좌 끝 4자리가 없음) · 바로빌 입금과 같은 입금
    await executeSql(
      "INSERT INTO bank_transactions (id, env, accountKey, accountTail, bankName, transRefKey, direction, amount, balance, transAt, transDate, transType, office, remark1, remark2, memo, importedAt, updatedAt) VALUES ('file:0000000000b1:i1', 'test', 'file', '', '하나은행', 'file:0000000000b1', 'in', 1000000, NULL, '2026-11-05T09:00:00', '2026-11-05', NULL, NULL, '나도건강', NULL, NULL, '2026-12-14', '2026-12-14')"
    );
    // 출금만 가져올 때 채운 예전 기간 기록(계좌 목록만 — 2026-12-16까지의 모양)
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES ('purchase_reconcile_backfill', ?, '2026-12-14')", [JSON.stringify({ test: { bank: "2026-01-01", bankAccounts: reconcile.bankAccountKey(ACCOUNT), invoices: "2025-12-01" } })]);

    const synced = await call<ReconcileSyncState>(admin, "/admin/tax-invoices/reconcile/sync", "POST", { trigger: "admin" });
    expect(synced.ok, synced.message).toBe(true);
    // 화면 알림 '통장 출금 N건 · 입금 N건' — rows는 출금 줄 수 그대로
    expect(synced.data.bank).toMatchObject({ ok: true, rows: 1, deposits: 3 });
    // 최근 190일 + 예전 기간(1월 1일 ~ 6월 6일)을 입금·출금 함께로 한 번 다시 · 세금계산서 예전 기간은 다시 묻지 않음
    expect(logCalls()).toEqual([["1", "20260607", "20261214"], ["1", "20260101", "20260606"]]);
    expect(calls.filter((item) => item.method === "GetPeriodTaxInvoicePurchaseListEx").map((item) => tag(item.body, "StartDate"))).toEqual(["20260607", "20260607"]);
    expect(await rowsOf<{ direction: string; n: number }>("SELECT direction, count(*) AS n FROM bank_transactions WHERE id NOT LIKE 'file:%' GROUP BY direction ORDER BY direction")).toEqual([{ direction: "in", n: 3 }, { direction: "out", n: 1 }]);
    const backfill = JSON.parse((await rowsOf<{ value: string }>("SELECT value FROM baljuora_sync_store WHERE key = 'purchase_reconcile_backfill'"))[0].value) as Record<string, { bankAccounts: string }>;
    expect(backfill.test.bankAccounts).toBe(`inout:${reconcile.bankAccountKey(ACCOUNT)}`);

    const all = await view(admin, "month=all&list=all");
    expect(all.ok, all.message).toBe(true);
    // 11월: 바로빌 입금 두 건(올린 파일의 같은 입금은 한 번) · 12월: 바로빌 입금 한 건
    expect(monthOf(all.data, "2026-11")).toMatchObject({ deposits: { count: 2, amount: 1_250_000 }, withdrawals: { count: 1, amount: 300_000 } });
    expect(monthOf(all.data, "2026-12")).toMatchObject({ deposits: { count: 1, amount: 70_000 }, withdrawals: { count: 0, amount: 0 } });
    // 출금 대조(출금 수·출금 목록)에는 입금이 들어가지 않음
    expect(all.data.totals.withdrawals).toBe(1);
    expect(all.data.withdrawals.map((row) => row.id)).toEqual([`${reconcile.bankAccountKey(ACCOUNT)}|R-1110`]);

    // 다음 가져오기: 예전 기간은 다시 묻지 않음 · 같은 줄은 덮어써 한 번만
    calls = [];
    const again = await call<ReconcileSyncState>(admin, "/admin/tax-invoices/reconcile/sync", "POST", {});
    expect(again.data.bank).toMatchObject({ rows: 1, deposits: 3 });
    expect(logCalls()).toEqual([["1", "20260607", "20261214"]]);
    expect(monthOf((await view(admin, "month=all")).data, "2026-11")).toMatchObject({ deposits: { count: 2, amount: 1_250_000 } });
    expect(await rowsOf<{ n: number }>("SELECT count(*) AS n FROM bank_transactions WHERE direction = 'in'")).toEqual([{ n: 4 }]);
  });
});

// 2026-12-17 달마다 대조 연도 보기: 달 목록(대조 시작 달 → 이번 달)이 공용 monthsBetween 기본 36개월에서 잘리면 2029년부터 2026년이 빠져
// 화면 연도 칩에서 지난해가 사라짐 → RECONCILE_MONTHS_LIMIT(10년)
describe("달 목록은 10년까지(연도 보기 · 2026-12-17)", () => {
  it("2029년 3월에도 2026년 1월부터 모든 달(39개월 — 예전 36개월에서는 2026년 1~3월이 빠졌음)", async () => {
    vi.setSystemTime(new Date("2029-03-10T03:00:00.000Z"));
    const admin = await adminToken();
    const all = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=all");
    expect(all.ok, all.message).toBe(true);
    const months = all.data.months.map((row) => row.month);
    expect(months).toHaveLength(39);
    expect(months[0]).toBe("2029-03");
    expect(months.slice(-3)).toEqual(["2026-03", "2026-02", "2026-01"]);
    // 2026년 달도 그 달로 고를 수 있음
    const january = await call<PurchaseReconcileView>(admin, "/admin/tax-invoices/reconcile?month=2026-01");
    expect(january.ok, january.message).toBe(true);
    expect(january.data.month).toBe("2026-01");
  });
});
