// 출금 대조 1월 시작 · '예전 내역 올리기' · 여러 번·여러 장 합계(2026-12-15 네 번째 요청 "1월부터 쭉 보이게 — 그래야 정산이 정확").
// 진짜 바로빌·은행·홈택스에는 접속하지 않습니다(바로빌로 가져온 줄은 표에 바로 넣어 흉내 · 바로빌 요청이 나가면 테스트가 실패). 오늘은 2026-12-14로 고정합니다.
//  · 공용 칸 읽기(parseReconcileImport): 하나은행 모양(오후 5:10 · 의뢰인/수취인) · 거래금액 + 입출금구분 모양 · 날짜 글자
//  · 통장 출금 올리기: 미리보기(입금·대조 시작 전·합계 줄·이미 있는 바로빌 출금 건너뜀 · 넣지 않음) → 넣기 → 1월부터 대조 · 다시 올리면 모두 '이미 있음' · 지우기
//  · 세금계산서 올리기: 홈택스 엑셀(제목 줄 뒤 머리 줄 · 품목 줄마다 같은 승인번호) · 승인번호 숫자 24자리 · '-' 있는 승인번호와 같은 장 건너뜀 ·
//    우리가 발행한 매출 세금계산서 건너뜀 · 올린 출금과 맞춤 · 지우기는 그 뒤 바로빌이 고친 장을 남김
//  · 읽을 때 한 번만: 올린 출금과 같은 바로빌 출금이 나중에 들어와도 한 번만 · 같은 승인번호('-' 있고 없고)는 한 장만
//  · 여러 번 보낸 돈 = 세금계산서 한 장(몇 달 치 월세) · 한 번 보낸 돈 = 여러 장(밀린 달)
//  · 2026-12-16 달마다 총 입금·총 출금: 통장 파일의 입금 줄도 넣음(direction "in" · 이미 있는 입금 건너뜀) · 바로빌 입금과 한 번만 ·
//    입금을 넣기 전에 올린 기록 수 · 입금 줄은 정하기 404 · 여러 파일을 함께 올려도 같은 파일 안의 같은 줄(다른 거래)은 그대로
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approvalKey, counterpartyKeyOf, formatApprovalNo, invoiceIssuerSuppliers, isCorporateBusinessNumber, nameCandidates, reconcilePurchases, type PurchaseReconcileView, type ReconcileSupplierInput, type ReconcileWithdrawalInput } from "@repo/shared/purchase-reconcile";
import { importDateTime, parseReconcileImport, withoutDuplicateInvoices, type ReconcileImportRecord, type ReconcileImportView } from "@repo/shared/reconcile-import";
import { cleanApprovalNo } from "@repo/shared/supplier-portal";
import { buildXls } from "../_test/xls-writer";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "reconcile-import-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const client = await import("../services/barobill-client");
const barobill = await import("../services/barobill");
const reconcile = await import("../services/purchase-reconcile");

// 시험용 가짜 키(UUID 모양 — 진짜 키 아님)
const FAKE_KEY = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const SUPPLIER = { businessNumber: "111-22-33333", branchNumber: "", companyName: "(주)두고홀딩스", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" };
const TODAY = new Date("2026-12-14T03:00:00.000Z");
const ACCOUNT = "12345678901234";
let barobillCalls = 0;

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
  process.env.BAROBILL_CERT_KEY = FAKE_KEY;
  delete process.env.BAROBILL_ENV;
  barobillCalls = 0;
  // 올리기·화면 읽기는 바로빌을 부르지 않음
  client.setBarobillTransportForTest(async () => {
    barobillCalls += 1;
    throw new Error("바로빌을 부르면 안 됨");
  });
});

afterEach(() => {
  expect(barobillCalls).toBe(0);
  client.setBarobillTransportForTest(null);
  vi.useRealTimers();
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
  const parsed = JSON.parse(await res.text()) as { ok: boolean; data: T; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

/** 파일 올리기(fetchWithAuth는 본문이 있으면 JSON 머리를 붙여서 multipart는 직접) */
async function upload(admin: string | null, name: string, content: string | Uint8Array, apply = false) {
  const form = new FormData();
  form.set("file", new File([content], name));
  if (apply) form.set("apply", "1");
  const headers: Record<string, string> = admin ? { Authorization: `Bearer ${admin}` } : {};
  const res = await app.fetch(new Request("http://localhost/api/baljuora/admin/tax-invoices/reconcile/import", { method: "POST", headers, body: form }));
  const parsed = JSON.parse(await res.text()) as { ok: boolean; data: ReconcileImportView; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

/** 여러 파일 한 번에(2026-12-16) — 같은 이름 칸 "file"을 여러 번 */
async function uploadMany(admin: string | null, files: Array<{ name: string; content: string | Uint8Array }>, apply = false) {
  const form = new FormData();
  for (const file of files) form.append("file", new File([file.content], file.name));
  if (apply) form.set("apply", "1");
  const headers: Record<string, string> = admin ? { Authorization: `Bearer ${admin}` } : {};
  const res = await app.fetch(new Request("http://localhost/api/baljuora/admin/tax-invoices/reconcile/import", { method: "POST", headers, body: form }));
  const parsed = JSON.parse(await res.text()) as { ok: boolean; data: ReconcileImportView; error?: { message?: string } };
  return { status: res.status, ok: parsed.ok, data: parsed.data, message: parsed.error?.message };
}

const view = (admin: string, query: string) => call<PurchaseReconcileView>(admin, `/admin/tax-invoices/reconcile?${query}`);
const monthOf = (data: PurchaseReconcileView, month: string) => data.months.find((row) => row.month === month)!;

async function rowsOf<T>(sql: string) {
  const result = await executeSql(sql);
  return (result as unknown as { rows: T[] }).rows;
}

async function seed(admin: string) {
  const hometax = await call(admin, "/admin/hometax/settings", "PUT", { supplier: SUPPLIER });
  expect(hometax.ok, hometax.message).toBe(true);
  await executeSql("INSERT INTO suppliers (id, name, businessNumber, representative, isActive, createdAt, updatedAt) VALUES ('sup-1', '봄날농원', '2208100001', NULL, 1, '2026-01-01', '2026-01-01')");
  await executeSql("INSERT INTO suppliers (id, name, businessNumber, representative, isActive, createdAt, updatedAt) VALUES ('sup-2', '바다상회', '3338100002', '이바다', 1, '2026-01-01', '2026-01-01')");
}

/** 바로빌 계좌조회로 가져온 출금(하나은행 끝 1234) 흉내 */
async function barobillWithdrawal(ref: string, transAt: string, amount: number, remark1: string) {
  const key = reconcile.bankAccountKey(ACCOUNT);
  await executeSql(
    "INSERT INTO bank_transactions (id, env, accountKey, accountTail, bankName, transRefKey, direction, amount, balance, transAt, transDate, transType, office, remark1, remark2, memo, importedAt, updatedAt) VALUES (?, 'test', ?, '1234', '하나은행', ?, 'out', ?, NULL, ?, ?, '인터넷', NULL, ?, NULL, NULL, ?, ?)",
    [`${key}|${ref}`, key, ref, amount, transAt, transAt.slice(0, 10), remark1, transAt, transAt]
  );
}

/** 바로빌 계좌조회로 가져온 입금 흉내(바로빌은 처음부터 입금도 direction "in"으로 저장 — 2026-12-16부터 '총 입금'에 씀) */
async function barobillDeposit(ref: string, transAt: string, amount: number, remark1: string) {
  const key = reconcile.bankAccountKey(ACCOUNT);
  await executeSql(
    "INSERT INTO bank_transactions (id, env, accountKey, accountTail, bankName, transRefKey, direction, amount, balance, transAt, transDate, transType, office, remark1, remark2, memo, importedAt, updatedAt) VALUES (?, 'test', ?, '1234', '하나은행', ?, 'in', ?, NULL, ?, ?, '인터넷', NULL, ?, NULL, NULL, ?, ?)",
    [`${key}|${ref}`, key, ref, amount, transAt, transAt.slice(0, 10), remark1, transAt, transAt]
  );
}

/** 바로빌 홈택스 매입 조회로 가져온 계산서(면세) 흉내 */
async function barobillInvoice(key: string, writeDate: string, corpNum: string, name: string, total: number) {
  await executeSql(
    "INSERT INTO purchase_tax_invoices (ntsSendKey, env, taxType, modifyCode, purposeType, writeDate, issueDate, sendDate, invoicerCorpNum, invoicerName, invoicerCeo, supplyAmount, taxAmount, totalAmount, itemName, lateIssue, importedAt, updatedAt) VALUES (?, 'test', 3, '0', 1, ?, ?, ?, ?, ?, '대표', ?, 0, ?, '농산물', 0, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
    [key, writeDate, writeDate, writeDate, corpNum, name, total, total]
  );
}

// 은행 인터넷뱅킹 거래내역을 CSV로 저장한 모양: 받는 분은 '거래내용' 칸 · 계좌번호 칸 · 작년 줄 · 입금 줄 · 같은 시각 같은 금액 두 번 · 바로빌에도 있는 출금(25초 다름) · 합계 줄
const BANK_CSV = [
  "거래일시,출금,입금,거래후 잔액,거래내용,계좌번호,메모",
  "2025-12-30 10:00:00,10000,0,990000,어떤곳,123-456789-01-234,",
  "2026-01-03 17:10:07,300000,0,690000,봄날농원,123-456789-01-234,상품 매입",
  "2026-01-05 09:00:00,0,500000,1190000,입금,123-456789-01-234,",
  "2026-03-10 10:00:00,220000,0,970000,봄날농원,123-456789-01-234,",
  "2026-03-10 10:00:00,220000,0,750000,봄날농원,123-456789-01-234,같은 시각 두 번",
  "\"2026-09-15 10:00:05\",\"440,000\",0,310000,봄날농원,123-456789-01-234,바로빌에도 있음",
  "합계,1190000,500000,,,,"
].join("\n");

describe("공용 칸 읽기(parseReconcileImport)", () => {
  it("하나은행 모양(제목 줄 · '2026.01.03 오후 5:10' · 의뢰인/수취인 · 입금액·출금액)과 거래금액 + 입출금구분 모양 · 날짜 글자", () => {
    const hana = parseReconcileImport([
      ["하나은행 거래내역"],
      ["거래일시", "적요", "의뢰인/수취인", "입금액", "출금액", "거래후잔액", "구분"],
      ["2026.01.03 오후 5:10", "인터넷", "(주)봄날농원", "0", "300,000", "100", "타행송금"],
      ["2026.01.04 09:01:02", "", "급여", "1,000", "0", "1100", "입금"]
    ]);
    expect(hana.kind).toBe("bank");
    expect(hana.headerLine).toBe(2);
    expect(hana.rows).toEqual([expect.objectContaining({ line: 3, date: "2026-01-03", time: "17:10:00", amount: 300_000, counterparty: "(주)봄날농원", description: "인터넷", transType: "타행송금", account: "", accountTail: "" })]);
    expect(hana.skipped).toMatchObject({ deposits: 1, invalid: 0 });
    // 입금 줄도 읽음(2026-12-16 — 출금 대조에는 쓰지 않고 달마다 '총 입금')
    expect(hana.kind === "bank" && hana.deposits).toEqual([expect.objectContaining({ line: 4, date: "2026-01-04", time: "09:01:02", amount: 1_000, counterparty: "급여", transType: "입금" })]);

    const signed = parseReconcileImport([["일자", "거래금액", "입출금구분", "거래처"], ["20260105", "-15,000", "출금", "구름유통"], ["20260106", "9000", "입금", "누구"], ["20260107", "0", "입금", "영원"]]);
    expect(signed.kind === "bank" && signed.rows.map((row) => [row.date, row.time, row.amount, row.counterparty])).toEqual([["2026-01-05", "00:00:00", 15_000, "구름유통"]]);
    expect(signed.kind === "bank" && signed.deposits.map((row) => [row.date, row.amount, row.counterparty])).toEqual([["2026-01-06", 9_000, "누구"]]);
    expect(signed.skipped).toMatchObject({ deposits: 1, invalid: 1 });

    expect(importDateTime("2026년 1월 3일")).toEqual({ date: "2026-01-03", time: null });
    expect(importDateTime("2026-02-30")).toBeNull();
    expect(importDateTime("20260103170501")).toEqual({ date: "2026-01-03", time: "17:05:01" });
    expect(importDateTime("2026-01-03 오전 12:05")).toEqual({ date: "2026-01-03", time: "00:05:00" });
    expect(parseReconcileImport([["이름", "금액"], ["가", "1"]])).toMatchObject({ kind: null });
  });
});

describe("출금 대조 '예전 내역 올리기'(2026-12-15 네 번째 요청)", () => {
  it("통장 출금 CSV: 미리보기(넣지 않음) → 넣기 → 1월부터 대조 · 같은 파일 다시 올리면 모두 이미 있음 · 지우기 · 계좌번호 전체는 저장 안 함", async () => {
    const admin = await adminToken();
    await seed(admin);
    await barobillWithdrawal("R-0915", "2026-09-15T10:00:30", 440_000, "봄날농원");

    const preview = await upload(admin, "기업은행 거래내역.csv", BANK_CSV);
    expect(preview.ok, preview.message).toBe(true);
    expect(preview.data).toMatchObject({
      kind: "bank", applied: false, importId: null, fileRows: 5, newRows: 3, duplicates: 1, newAmount: 740_000,
      skipped: { deposits: 1, early: 1, invalid: 1, empty: 0, sales: 0 }, from: "2026-01-03", to: "2026-03-10",
      // 입금 줄(1월 5일 500,000원)은 통장 입금으로 따로(2026-12-16)
      deposits: { fileRows: 1, newRows: 1, duplicates: 0, early: 0, newAmount: 500_000 }
    });
    expect(preview.data.problems).toEqual([{ line: 8, text: "날짜를 읽지 못했어요(합계)" }]);
    expect(preview.data.groups).toEqual([{ label: "계좌 끝 1234", count: 3, amount: 740_000 }]);
    expect(preview.data.sample[0]).toEqual({ date: "2026-01-03", text: "봄날농원", amount: 300_000 });
    // 미리보기는 넣지 않음
    expect((await view(admin, "month=all")).data.withdrawals.map((row) => row.date)).toEqual(["2026-09-15"]);

    const applied = await upload(admin, "기업은행 거래내역.csv", BANK_CSV, true);
    expect(applied.ok, applied.message).toBe(true);
    expect(applied.data).toMatchObject({ kind: "bank", applied: true, newRows: 3, duplicates: 1, newAmount: 740_000 });
    expect(applied.data.importId).toMatch(/^[0-9a-f]{12}$/);
    const stored = await rowsOf<Record<string, unknown>>("SELECT id, accountKey, accountTail, transAt, transRefKey, remark1, remark2, memo FROM bank_transactions WHERE id LIKE 'file:%' AND direction = 'out' ORDER BY transAt, id");
    expect(stored.map((row) => [row.id, row.accountTail, row.transAt, row.remark2, row.memo])).toEqual([
      [`file:${applied.data.importId}:1`, "1234", "2026-01-03T17:10:07", "봄날농원", "상품 매입"],
      [`file:${applied.data.importId}:2`, "1234", "2026-03-10T10:00:00", "봄날농원", null],
      [`file:${applied.data.importId}:3`, "1234", "2026-03-10T10:00:00", "봄날농원", "같은 시각 두 번"]
    ]);
    // 계좌 열쇠는 바로빌 줄과 같음(같은 계좌) · 계좌번호 전체는 어디에도 없음
    expect(stored.every((row) => row.accountKey === reconcile.bankAccountKey(ACCOUNT) && row.transRefKey === `file:${applied.data.importId}`)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(ACCOUNT);
    // 입금 줄은 direction "in" · id 끝 "i번호"(지우기는 같은 올린 기록 id로)
    const deposits = await rowsOf<Record<string, unknown>>("SELECT id, accountTail, transAt, amount, remark2 FROM bank_transactions WHERE direction = 'in'");
    expect(deposits).toEqual([{ id: `file:${applied.data.importId}:i1`, accountTail: "1234", transAt: "2026-01-05T09:00:00", amount: 500_000, remark2: "입금" }]);

    // 1월부터 대조: 달 목록 12월 ~ 1월 · 1월 봄날농원 300,000원(지급 기록 없음 · 세금계산서 없음 → 기한 지남)
    const all = await view(admin, "month=all");
    expect(all.data.months.map((row) => row.month)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01"]);
    expect(all.data.bankFrom).toBe("2026-01-03");
    expect(monthOf(all.data, "2026-01")).toMatchObject({ withdrawals: { count: 1, amount: 300_000 }, deposits: { count: 1, amount: 500_000 }, sent: { count: 1, amount: 300_000 }, statuses: { missing: { count: 1, amount: 300_000 } } });
    expect(monthOf(all.data, "2026-03")).toMatchObject({ deposits: { count: 0, amount: 0 } });
    // 입금 줄은 출금 목록·대조에 없음
    expect(all.data.totals.withdrawals).toBe(4);
    expect(all.data.bankImportsWithoutDeposits).toBe(0);
    expect(monthOf(all.data, "2026-03")).toMatchObject({ withdrawals: { count: 2, amount: 440_000 } });
    // 9월은 바로빌 줄 하나만(파일의 같은 출금은 넣지 않음)
    expect(monthOf(all.data, "2026-09")).toMatchObject({ withdrawals: { count: 1, amount: 440_000 } });
    const january = all.data.withdrawals.find((row) => row.date === "2026-01-03")!;
    expect(january).toMatchObject({ supplierName: "봄날농원", status: "no_record", account: "계좌 1234" });

    // 같은 파일을 다시 올리면 모두 이미 있음
    const again = await upload(admin, "기업은행 거래내역.csv", BANK_CSV);
    expect(again.data).toMatchObject({ fileRows: 5, newRows: 0, duplicates: 4, newAmount: 0, deposits: { fileRows: 1, newRows: 0, duplicates: 1, newAmount: 0 } });

    // 올린 기록 · 지우기
    const records = await call<ReconcileImportRecord[]>(admin, "/admin/tax-invoices/reconcile/imports");
    expect(records.data).toEqual([expect.objectContaining({ id: applied.data.importId, kind: "bank", rows: 3, amount: 740_000, deposits: 1, depositAmount: 500_000, from: "2026-01-03", to: "2026-03-10", removedAt: null })]);
    const removed = await call<{ kind: string; removed: number; kept: number }>(admin, `/admin/tax-invoices/reconcile/imports/${applied.data.importId}/remove`, "POST");
    expect(removed.ok, removed.message).toBe(true);
    // 출금 3줄 + 입금 1줄
    expect(removed.data).toMatchObject({ kind: "bank", removed: 4, kept: 0 });
    const after = await view(admin, "month=all");
    expect(monthOf(after.data, "2026-01")).toMatchObject({ withdrawals: { count: 0, amount: 0 }, deposits: { count: 0, amount: 0 } });
    expect(after.data.bankFrom).toBe("2026-09-15");
    expect((await call<ReconcileImportRecord[]>(admin, "/admin/tax-invoices/reconcile/imports")).data[0].removedAt).toEqual(expect.any(String));
    // 이미 지운 기록은 다시 지워도 0 · 이상한 id 400 · 없는 기록 404
    expect((await call<{ removed: number }>(admin, `/admin/tax-invoices/reconcile/imports/${applied.data.importId}/remove`, "POST")).data).toMatchObject({ removed: 0 });
    expect((await call(admin, "/admin/tax-invoices/reconcile/imports/zzz/remove", "POST")).status).toBe(400);
    expect((await call(admin, "/admin/tax-invoices/reconcile/imports/0123456789ab/remove", "POST")).status).toBe(404);
  });

  it("홈택스 매입 세금계산서 엑셀: 승인번호 영문·숫자 24자리(끝 8자리 영문 소문자) · '-'·대소문자가 달라도 같은 장은 건너뜀 · 매출 세금계산서·11월 건너뜀 · 올린 출금과 맞춤 · 지우기는 바로빌이 고친 장을 남김", async () => {
    const admin = await adminToken();
    await seed(admin);
    await barobillInvoice("20260415-41000000-00000401", "2026-04-15", "2208100001", "봄날농원", 50_000);
    await barobillInvoice("20251223-41000061-ABCD1234", "2025-12-23", "2208100001", "봄날농원", 10_000);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("매입");
    sheet.addRow(["전자세금계산서 목록 조회"]);
    sheet.addRow(["조회기간: 2026-01-01 ~ 2026-06-30"]);
    sheet.addRow([]);
    sheet.addRow(["작성일자", "승인번호", "발급일자", "전송일자", "공급자사업자등록번호", "종사업장번호", "상호", "대표자명", "주소", "공급받는자사업자등록번호", "종사업장번호", "상호", "대표자명", "주소", "합계금액", "공급가액", "세액", "전자세금계산서분류", "전자세금계산서종류", "품목명"]);
    const line = (write: string | Date, approval: string, corp: string, name: string, buyer: string, total: number, supply: number, tax: number, kind: string, modify: string, item: string) =>
      [write, approval, typeof write === "string" ? write : "2026-03-10", "", corp, "", name, "", "", buyer, "", "(주)두고홀딩스", "", "", total, supply, tax, kind, modify, item];
    // 엑셀 날짜 칸(작성일자) · 품목 줄마다 같은 승인번호 두 줄
    sheet.addRow(line(new Date(Date.UTC(2026, 2, 10)), "20260310-41000000-00000301", "220-81-00001", "봄날농원", "111-22-33333", 220_000, 200_000, 20_000, "세금계산서", "일반", "딸기"));
    sheet.addRow(line(new Date(Date.UTC(2026, 2, 10)), "20260310-41000000-00000301", "220-81-00001", "봄날농원", "111-22-33333", 220_000, 200_000, 20_000, "세금계산서", "일반", "딸기 2"));
    sheet.addRow(line("2026-01-20", "20260120-41000000-00000101", "333-81-00002", "바다상회", "111-22-33333", 77_000, 70_000, 7_000, "세금계산서", "수정", "굴"));
    sheet.addRow(line("2026-04-15", "20260415-41000000-00000401", "220-81-00001", "봄날농원", "111-22-33333", 50_000, 50_000, 0, "계산서", "일반", "쌀"));
    sheet.addRow(line("2026-02-01", "20260201-41000000-00000201", "111-22-33333", "(주)두고홀딩스", "999-81-00009", 10_000, 9_091, 909, "세금계산서", "일반", "매출"));
    sheet.addRow(line("2025-11-20", "20251120-41000000-00000001", "220-81-00001", "봄날농원", "111-22-33333", 5_000, 5_000, 0, "계산서", "일반", "옛날"));
    // 홈택스 승인번호 끝 8자리에 영문 소문자(2026-12-15 클로브 매입 298장 중 149장) — 새 장 · 바로빌에 대문자로 있는 장
    sheet.addRow(line("2025-12-22", "20251222-41000061-a7kxbqzd", "220-81-00001", "봄날농원", "111-22-33333", 33_000, 30_000, 3_000, "세금계산서", "일반", "포장재"));
    sheet.addRow(line("2025-12-23", "20251223-41000061-abcd1234", "220-81-00001", "봄날농원", "111-22-33333", 10_000, 10_000, 0, "계산서", "일반", "쌀"));
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());

    const preview = await upload(admin, "홈택스 매입.xlsx", bytes);
    expect(preview.ok, preview.message).toBe(true);
    expect(preview.data).toMatchObject({ kind: "invoices", fileRows: 6, newRows: 3, duplicates: 2, newAmount: 330_000, skipped: { sales: 1, early: 1, invalid: 0 }, from: "2025-12-22", to: "2026-03-10" });
    expect(preview.data.groups).toEqual([{ label: "봄날농원 (220-81-00001)", count: 2, amount: 253_000 }, { label: "바다상회 (333-81-00002)", count: 1, amount: 77_000 }]);
    const applied = await upload(admin, "홈택스 매입.xlsx", bytes, true);
    expect(applied.ok, applied.message).toBe(true);
    const stored = await rowsOf<Record<string, unknown>>("SELECT ntsSendKey, taxType, modifyCode, invoicerCorpNum, invoicerName, totalAmount, writeDate FROM purchase_tax_invoices ORDER BY writeDate");
    expect(stored.map((row) => [row.ntsSendKey, row.taxType, row.modifyCode, row.invoicerCorpNum, row.invoicerName, row.totalAmount, row.writeDate])).toEqual([
      ["2025122241000061a7kxbqzd", 1, "0", "2208100001", "봄날농원", 33_000, "2025-12-22"],
      ["20251223-41000061-ABCD1234", 3, "0", "2208100001", "봄날농원", 10_000, "2025-12-23"],
      ["202601204100000000000101", 1, "1", "3338100002", "바다상회", 77_000, "2026-01-20"],
      ["202603104100000000000301", 1, "0", "2208100001", "봄날농원", 220_000, "2026-03-10"],
      ["20260415-41000000-00000401", 3, "0", "2208100001", "봄날농원", 50_000, "2026-04-15"]
    ]);
    expect((await upload(admin, "홈택스 매입.xlsx", bytes)).data).toMatchObject({ newRows: 0, duplicates: 5 });

    // 3월 10일 출금(올린 통장 내역)과 맞춤 → 받음
    expect((await upload(admin, "출금.csv", `거래일시,출금액,받는 분,계좌번호\n2026-03-10 10:00:00,220000,봄날농원,${ACCOUNT}`, true)).ok).toBe(true);
    const march = await view(admin, `month=2026-03&supplier=${encodeURIComponent("봄날농원")}`);
    expect(march.data.withdrawals.map((row) => [row.date, row.status, row.invoice?.status, row.invoice?.how])).toEqual([["2026-03-10", "no_record", "received", "exact"]]);

    // 바로빌이 그 뒤 같은 장(1월 바다상회)을 가져와 고쳤으면 지울 때 남김
    await executeSql("UPDATE purchase_tax_invoices SET updatedAt = '2026-12-14T05:00:00.000Z' WHERE ntsSendKey = '202601204100000000000101'");
    const removed = await call<{ kind: string; removed: number; kept: number }>(admin, `/admin/tax-invoices/reconcile/imports/${applied.data.importId}/remove`, "POST");
    expect(removed.data).toMatchObject({ kind: "invoices", removed: 2, kept: 1 });
    const left = await rowsOf<{ ntsSendKey: string }>("SELECT ntsSendKey FROM purchase_tax_invoices ORDER BY ntsSendKey");
    expect(left.map((row) => row.ntsSendKey)).toEqual(["20251223-41000061-ABCD1234", "202601204100000000000101", "20260415-41000000-00000401"]);
  });

  it("읽을 때 한 번만: 올린 출금과 같은 바로빌 출금이 나중에 들어와도 한 번만 세고 · 같은 승인번호('-' 있고 없고 · 영문 대소문자)는 한 장만", async () => {
    const admin = await adminToken();
    await seed(admin);
    expect((await upload(admin, "출금.csv", `거래일시,출금액,받는 분,계좌번호\n2026-10-02 11:00:00,90000,바다상회,${ACCOUNT}`, true)).ok).toBe(true);
    // 바로빌 계좌조회가 나중에 같은 출금을 30초 다른 시각으로 가져옴
    await barobillWithdrawal("R-1002", "2026-10-02T11:00:30", 90_000, "바다상회");
    await barobillInvoice("20261005-41000061-q1w2e3r4", "2026-10-05", "3338100002", "바다상회", 90_000);
    await barobillInvoice("2026100541000061Q1W2E3R4", "2026-10-05", "3338100002", "바다상회", 90_000);
    const october = await view(admin, "month=2026-10");
    expect(monthOf(october.data, "2026-10")).toMatchObject({ withdrawals: { count: 1, amount: 90_000 }, received: 90_000, statuses: { received: { count: 1, amount: 90_000 } } });
    const detail = await view(admin, `month=2026-10&supplier=${encodeURIComponent("바다상회")}`);
    expect(detail.data.withdrawals.map((row) => row.id.startsWith("file:"))).toEqual([false]);
    expect(detail.data.supplierInvoices).toHaveLength(1);
  });

  it("칸 이름을 못 찾으면 400 · 끝까지 받지 못한 예전 엑셀(.xls)은 안내 · 빈 파일 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    await seed(admin);
    const unknown = await upload(admin, "아무거나.csv", "이름,금액\n가,1");
    expect(unknown.status).toBe(400);
    expect(unknown.message).toContain("칸 이름을 찾지 못했어요");
    const xls = await upload(admin, "옛날.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]));
    expect(xls.status).toBe(400);
    // 2026-12-16부터 .xls도 읽음 — 앞 10바이트만 있는 파일은 '손상·끝까지 받지 못함'
    expect(xls.message).toContain("손상됐거나 끝까지 받지 못한 파일");
    expect((await upload(admin, "빈.csv", "")).status).toBe(400);
    expect((await upload(null, "출금.csv", BANK_CSV)).status).toBe(401);
    expect((await call(null, "/admin/tax-invoices/reconcile/imports")).status).toBe(401);
    expect((await call(null, "/admin/tax-invoices/reconcile/imports/0123456789ab/remove", "POST")).status).toBe(401);
    expect(await rowsOf("SELECT id FROM bank_transactions")).toEqual([]);
  });
});

describe("여러 번·여러 장 합계(2026-12-15 네 번째 요청 — 1월부터 대조하니 몇 달 치 월세를 한 장으로 받은 경우)", () => {
  const suppliers: ReconcileSupplierInput[] = [{ name: "임대인", businessNumber: "1232312345", names: ["가짜임대인"] }];
  const out = (id: string, date: string, amount: number): ReconcileWithdrawalInput => ({ id, date, time: "10:00", amount, parts: ["가짜임대인"], counterpartyKey: counterpartyKeyOf(["가짜임대인"]), decision: null });
  const inv = (key: string, writeDate: string, total: number) => ({ ntsSendKey: key, corpNum: "1232312345", corpName: "", writeDate, issueDate: writeDate, taxType: 1, supplyAmount: total, taxAmount: 0, totalAmount: total, modifyCode: "0", itemName: "임대료" });

  it("1~4월 월세 4번 = 5월 세금계산서 한 장 · 5·6월 = 7월 한 장 · 7월은 미발행 · 한 번 보낸 돈 = 밀린 세 장", () => {
    const result = reconcilePurchases({
      today: "2026-12-14",
      withdrawals: [out("w1", "2026-01-06", 330_000), out("w2", "2026-02-16", 330_000), out("w3", "2026-03-18", 330_000), out("w4", "2026-04-13", 330_000), out("w5", "2026-05-07", 330_000), out("w6", "2026-06-10", 330_000), out("w7", "2026-07-21", 330_000)],
      payouts: [],
      suppliers,
      invoices: [inv("I-0512", "2026-05-12", 1_320_000), inv("I-0722", "2026-07-22", 660_000)],
      rules: {}
    });
    const status = (id: string) => result.obligations.find((item) => item.id === `tx:${id}`)!.invoice;
    for (const id of ["w1", "w2", "w3", "w4"]) expect(status(id)).toMatchObject({ status: "received", how: "multi", keys: ["I-0512"], shared: true });
    for (const id of ["w5", "w6"]) expect(status(id)).toMatchObject({ status: "received", how: "multi", keys: ["I-0722"] });
    expect(status("w7")).toMatchObject({ status: "missing" });

    const lump = reconcilePurchases({
      today: "2026-12-14",
      withdrawals: [out("w9", "2026-09-30", 990_000)],
      payouts: [],
      suppliers,
      invoices: [inv("I-07", "2026-07-31", 330_000), inv("I-08", "2026-08-31", 330_000), inv("I-09", "2026-09-30", 330_000)],
      rules: {}
    });
    expect(lump.obligations[0].invoice).toMatchObject({ status: "received", how: "multi", received: 990_000 });
    expect([...lump.obligations[0].invoice.keys].sort()).toEqual(["I-07", "I-08", "I-09"]);
  });

  it("150일보다 오래된 출금은 묶지 않음(1년 치를 아무 장에나 맞추지 않게)", () => {
    const result = reconcilePurchases({
      today: "2026-12-14",
      withdrawals: [out("old1", "2026-01-05", 330_000), out("old2", "2026-02-05", 330_000)],
      payouts: [],
      suppliers,
      invoices: [inv("I-1130", "2026-11-30", 660_000)],
      rules: {}
    });
    for (const id of ["old1", "old2"]) expect(result.obligations.find((item) => item.id === `tx:${id}`)!.invoice.status).toBe("missing");
  });
});

describe("국세청 승인번호에 영문(2026-12-15 — 끝 8자리에 영문 소문자가 섞일 수 있음)", () => {
  it("열쇠는 영문·숫자만(소문자) · 보기 8-8-8 · 읽을 때 한 장만 · 공급사가 알려 준 승인번호(대문자로 적어도)로 맞춤 · 공급사 입력 검사", () => {
    expect(approvalKey("20251222-41000061-A7KXBQZD ")).toBe("2025122241000061a7kxbqzd");
    expect(formatApprovalNo("2025122241000061a7kxbqzd")).toBe("20251222-41000061-a7kxbqzd");
    expect(formatApprovalNo("202612064100000000000011")).toBe("20261206-41000000-00000011");
    // 숫자만 남기면 두 장이 같아 보이던 경우(끝 8자리 숫자만 같음)
    expect(withoutDuplicateInvoices([{ ntsSendKey: "20251231-41000061-q2wnvbtc" }, { ntsSendKey: "20251231-41000061-q2wnvbtd" }, { ntsSendKey: "2025123141000061Q2WNVBTC" }]).map((row) => row.ntsSendKey)).toEqual(["20251231-41000061-q2wnvbtc", "20251231-41000061-q2wnvbtd"]);
    expect(cleanApprovalNo("20251222-41000061-a7kxbqzd")).toEqual({ value: "20251222-41000061-a7kxbqzd" });
    expect(cleanApprovalNo("abcdefgh").error).toBeTruthy();
    expect(cleanApprovalNo("2025-12-22 #1").error).toBeTruthy();

    const result = reconcilePurchases({
      today: "2026-12-14",
      withdrawals: [],
      payouts: [{ supplierName: "임대인", recordKey: "w:2026-11-30", kind: "weekly", period: "2026-11-30", start: "2026-11-30", end: "2026-12-06", paidOn: "2026-12-08", amount: 500_000, amounts: [500_000], goodsInvoice: { status: "reported", approvalNo: "20261207-41000061-A7KXBQZD", issuedOn: "2026-12-07", confirmedBy: null } }],
      suppliers: [{ name: "임대인", businessNumber: "1232312345", names: ["임대인"] }],
      // 금액이 달라(480,000원) 승인번호로만 맞출 수 있음
      invoices: [{ ntsSendKey: "2026120741000061a7kxbqzd", corpNum: "1232312345", corpName: "", writeDate: "2026-12-07", issueDate: "2026-12-07", taxType: 1, supplyAmount: 480_000, taxAmount: 0, totalAmount: 480_000, modifyCode: "0", itemName: "임대료" }],
      rules: {}
    });
    expect(result.obligations[0].invoice).toMatchObject({ status: "received", how: "approval", keys: ["2026120741000061a7kxbqzd"] });
  });
});

// 2026-12-16(관리자 "홈택스에서 바로 받은 매입 세금계산서 — xls로 업로드 가능하게 · 1~6월에 아직 아무것도 안 들어간다" · 같은 날 "8월 데이터를 안 가져온다"):
//  · 홈택스 예전 엑셀(.xls)을 그대로 · 같은 종류 파일 여러 개를 한 번에(파일끼리 겹친 줄은 한 번만 · 올린 기록 하나)
//  · 공급사 관리에 없는 거래처도 받은 세금계산서의 발행처 이름으로 출금 주인을 찾음(통장 출금이 붙은 발행처만 세금계산서 짝)
//  · 바로빌 계좌마다 빈 앞 기간(하나은행은 바로빌이 9월 2일부터만) — 다른 계좌 엑셀을 올려도 남음 · 그 계좌 엑셀(칸 이름 줄 위 계좌번호)을 올리면 없어짐
describe("홈택스 .xls 그대로 · 여러 파일 한 번에 · 발행처로 출금 주인 · 계좌마다 빈 앞 기간(2026-12-16)", () => {
  const HEAD = ["작성일자", "승인번호", "발급일자", "전송일자", "공급자사업자등록번호", "종사업장번호", "상호", "대표자명", "공급받는자사업자등록번호", "합계금액", "공급가액", "세액", "전자세금계산서 분류", "전자세금계산서종류", "품목명"];
  const invoiceLine = (write: string, approval: string, corp: string, name: string, ceo: string, total: number) => {
    const supply = Math.round(total / 1.1);
    return [write, approval, write, write, corp, "", name, ceo, "111-22-33333", total, supply, total - supply, "일반", "일반", "농산물"];
  };
  /** 홈택스 매입 목록 .xls 모양(우리 사업자 줄 · 합계 줄 · 제목 줄 · 머리 줄 · '품목' 시트) — 가짜 자료 */
  const hometaxXls = (lines: Array<Array<string | number>>) => buildXls([
    { name: "세금계산서", rows: [["사업자등록번호", "111-22-33333"], [], ["합계금액", 0], [], ["매입 전자(수정) 세금계산서 목록조회"], HEAD, ...lines] },
    { name: "품목", rows: [["품목일자", "품목명"], ["2026-01-10", "사과"]] }
  ]);
  const FILE_A = hometaxXls([
    invoiceLine("2026-01-10", "20260110-41000000-0000a001", "220-81-00001", "봄날농원", "김봄", 330_000),
    invoiceLine("2026-02-05", "20260205-41000000-0000a002", "555-81-00005", "가짜유통", "박가짜", 220_000),
    invoiceLine("2026-02-06", "잘못된번호", "555-81-00005", "가짜유통", "박가짜", 1_000)
  ]);
  // 기간을 겹쳐 받은 둘째 파일: 같은 장('-'·대소문자 다르게) + 새 장
  const FILE_B = hometaxXls([
    invoiceLine("2026-02-05", "2026020541000000-0000A002", "555-81-00005", "가짜유통", "박가짜", 220_000),
    invoiceLine("2026-03-03", "20260303-41000000-0000a003", "333-81-00002", "바다상회", "이바다", 110_000)
  ]);

  it("홈택스 .xls 두 개 한 번에: 미리보기(파일 2개 · 겹친 승인번호 한 번 · 전자계산서 없음 · 읽지 못한 줄에 파일 이름) → 넣기(올린 기록 하나 · 파일 2개) → 다시 올리면 모두 이미 있음", async () => {
    const admin = await adminToken();
    await seed(admin);
    const files = [{ name: "매입전자세금계산서목록(1~3).xls", content: FILE_A }, { name: "매입전자세금계산서목록(1~2).xls", content: FILE_B }];
    const preview = await uploadMany(admin, files);
    expect(preview.ok, preview.message).toBe(true);
    expect(preview.data).toMatchObject({
      kind: "invoices", applied: false, files: 2, fileRows: 4, newRows: 3, duplicates: 1, newAmount: 660_000,
      skipped: { invalid: 1, sales: 0, early: 0 }, from: "2026-01-10", to: "2026-03-03", invoiceTypes: { taxable: 3, exempt: 0 }
    });
    expect(preview.data.problems).toEqual([{ line: 9, text: "승인번호·작성일자·공급자 사업자등록번호 중 읽지 못한 칸이 있어요", file: "매입전자세금계산서목록(1~3).xls" }]);
    expect(await rowsOf("SELECT ntsSendKey FROM purchase_tax_invoices")).toEqual([]);

    const applied = await uploadMany(admin, files, true);
    expect(applied.ok, applied.message).toBe(true);
    expect(applied.data).toMatchObject({ applied: true, files: 2, newRows: 3, duplicates: 1 });
    const stored = await rowsOf<{ ntsSendKey: string; invoicerName: string; totalAmount: number }>("SELECT ntsSendKey, invoicerName, totalAmount FROM purchase_tax_invoices ORDER BY writeDate");
    expect(stored.map((row) => [row.ntsSendKey, row.invoicerName, row.totalAmount])).toEqual([
      ["20260110410000000000a001", "봄날농원", 330_000],
      ["20260205410000000000a002", "가짜유통", 220_000],
      ["20260303410000000000a003", "바다상회", 110_000]
    ]);
    const records = await call<ReconcileImportRecord[]>(admin, "/admin/tax-invoices/reconcile/imports");
    expect(records.data).toEqual([expect.objectContaining({ id: applied.data.importId, kind: "invoices", rows: 3, amount: 660_000, files: 2 })]);
    expect((await uploadMany(admin, files)).data).toMatchObject({ newRows: 0, duplicates: 4, files: 2 });
    // 한 파일만 올린 예전 기록은 파일 1개
    const single = await upload(admin, "출금.csv", `거래일시,출금액,받는 분,계좌번호\n2026-03-10 10:00:00,220000,봄날농원,${ACCOUNT}`, true);
    expect(single.data.files).toBe(1);
    expect((await call<ReconcileImportRecord[]>(admin, "/admin/tax-invoices/reconcile/imports")).data[0]).toMatchObject({ kind: "bank", files: 1 });
  });

  it("여러 파일 막기: 통장·세금계산서가 섞이면 400 · 13개 400 · 합쳐서 4MB 넘으면 400 · 한 파일이 이상하면 그 파일 이름 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    await seed(admin);
    const mixed = await uploadMany(admin, [{ name: "출금.csv", content: BANK_CSV }, { name: "매입.xls", content: FILE_B }]);
    expect(mixed.status).toBe(400);
    expect(mixed.message).toBe("통장 출금 파일과 매입 세금계산서 파일은 따로 올려 주세요(한 번에 한 종류).");
    const many = await uploadMany(admin, Array.from({ length: 13 }, (_, index) => ({ name: `매입${index}.xls`, content: FILE_B })));
    expect(many.status).toBe(400);
    expect(many.message).toBe("파일은 한 번에 12개까지 올릴 수 있어요.");
    const big = `거래일시,출금액,받는 분\n${"2026-03-10 10:00:00,1000,봄날농원\n".repeat(70_000)}`;
    const heavy = await uploadMany(admin, [{ name: "가.csv", content: big }, { name: "나.csv", content: big }]);
    expect(heavy.status).toBe(400);
    expect(heavy.message).toContain("합쳐서 4MB까지");
    const broken = await uploadMany(admin, [{ name: "매입.xls", content: FILE_B }, { name: "깨진 파일.xls", content: FILE_A.subarray(0, 300) }]);
    expect(broken.status).toBe(400);
    expect(broken.message).toBe("깨진 파일.xls: 엑셀 파일(.xls)이 손상됐거나 끝까지 받지 못한 파일이에요. 다시 내려받아 올려 주세요.");
    expect((await uploadMany(null, [{ name: "매입.xls", content: FILE_B }])).status).toBe(401);
    expect(await rowsOf("SELECT ntsSendKey FROM purchase_tax_invoices")).toEqual([]);
    expect(await rowsOf("SELECT id FROM bank_transactions")).toEqual([]);
  });

  it("공급사 관리에 없는 발행처: 상호와 같은 받는 분 출금 → 그 발행처 줄(세금계산서 발행처) · 짝 · 짧은 상호(카카오)는 '카카오페이'에 붙지 않음 · 번호 없는 공급사는 같은 이름 발행처 번호 · 영구 삭제한 공급사는 빼고 · 정하기에서 발행처 고르기", async () => {
    const admin = await adminToken();
    await seed(admin);
    await executeSql("INSERT INTO suppliers (id, name, businessNumber, representative, isActive, createdAt, updatedAt) VALUES ('sup-3', '하늘과수원', '', NULL, 1, '2026-01-01', '2026-01-01')");
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES ('deleted_suppliers', ?, '2026-12-01')", [JSON.stringify({ items: [{ name: "가짜식당", key: "가짜식당", supplierId: null, deletedAt: "2026-12-01", by: null, counts: {} }] })]);
    const deleted = await import("../services/supplier-deleted");
    deleted.invalidateDeletedSuppliers();
    // 발행처(공급사 관리에 없음) · 짧은 상호 · 번호 없는 공급사와 같은 이름 · 영구 삭제한 공급사
    await barobillInvoice("20261205-41000061-0000g001", "2026-12-05", "5558100005", "가짜유통", 330_000);
    await barobillWithdrawal("R-1204", "2026-12-04T10:00:00", 330_000, "가짜유통");
    await barobillInvoice("20261206-41000061-0000k001", "2026-12-06", "6668100006", "(주)카카오", 50_000);
    await barobillWithdrawal("R-1207", "2026-12-07T09:00:00", 50_000, "카카오페이결제");
    await barobillInvoice("20261208-41000061-0000h001", "2026-12-08", "7778100007", "하늘과수원", 88_000);
    await barobillWithdrawal("R-1208", "2026-12-08T09:00:00", 88_000, "하늘과수원");
    await barobillInvoice("20261209-41000061-0000d001", "2026-12-09", "8888100008", "가짜식당", 40_000);
    await barobillWithdrawal("R-1209", "2026-12-09T09:00:00", 40_000, "가짜식당");

    const december = await view(admin, "month=2026-12&list=unknown");
    expect(december.ok, december.message).toBe(true);
    const rows = Object.fromEntries(december.data.bySupplier.map((row) => [row.supplierName, row]));
    expect(Object.keys(rows).sort()).toEqual(["가짜유통", "하늘과수원"]);
    expect(rows["가짜유통"]).toMatchObject({ fromInvoices: true, businessNumber: "555-81-00005", status: "received", received: 330_000 });
    expect(rows["하늘과수원"]).toMatchObject({ fromInvoices: false, businessNumber: "777-81-00007", noBusinessNumber: false, status: "received" });
    // 짧은 상호는 받는 분 글자와 똑같을 때만 · 영구 삭제한 공급사는 발행처로도 넣지 않음 → 모르는 출금
    expect(december.data.withdrawals.map((row) => row.text.split(" · ")[0]).sort()).toEqual(["가짜식당", "카카오페이결제"]);
    expect(december.data.otherInvoices).toEqual({ count: 2, amount: 90_000 });
    expect(december.data.suppliers).toEqual(expect.arrayContaining(["(주)카카오", "가짜유통", "하늘과수원"]));
    expect(december.data.suppliers).not.toContain("가짜식당");

    // 정하기: 발행처 이름으로 고를 수 있음 → 그 세금계산서와 짝
    const kakao = december.data.withdrawals.find((row) => row.text.startsWith("카카오페이결제"))!;
    const decided = await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: kakao.id, decision: "supplier", supplierName: "(주)카카오", remember: false });
    expect(decided.ok, decided.message).toBe(true);
    const after = await view(admin, "month=2026-12&list=unknown");
    expect(after.data.bySupplier.find((row) => row.supplierName === "(주)카카오")).toMatchObject({ fromInvoices: true, status: "received", received: 50_000 });
    const wrong = await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: kakao.id, decision: "supplier", supplierName: "없는곳", remember: false });
    expect(wrong.status).toBe(400);
    expect(wrong.message).toBe("공급사를 골라 주세요(공급사 관리에 있거나 세금계산서를 보낸 곳의 이름).");
    const gone = await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: kakao.id, decision: "supplier", supplierName: "가짜식당", remember: false });
    expect(gone.status).toBe(400);
  });

  it("바로빌 계좌마다 빈 앞 기간: 하나은행 바로빌 9월 2일부터 → 알림 · 기업은행 엑셀(1월부터)을 올려도 남음 · 하나은행 엑셀(칸 이름 줄 위 '계좌번호 :')을 올리면 없어짐", async () => {
    const admin = await adminToken();
    await seed(admin);
    await barobillWithdrawal("R-0902", "2026-09-02T10:00:00", 100_000, "봄날농원");
    const first = await view(admin, "month=all");
    expect(first.data.bankFrom).toBe("2026-09-02");
    expect(first.data.bankGaps).toEqual([{ bankName: "하나은행", tail: "1234", from: "2026-09-02" }]);

    const ibk = await upload(admin, "기업은행.csv", "거래일시,출금액,받는 분,계좌번호\n2026-01-05 10:00:00,50000,가짜임대,987-654321-04017", true);
    expect(ibk.ok, ibk.message).toBe(true);
    const second = await view(admin, "month=all");
    expect(second.data.bankFrom).toBe("2026-01-05");
    expect(second.data.bankGaps).toEqual([{ bankName: "하나은행", tail: "1234", from: "2026-09-02" }]);

    // 하나은행 거래내역: 계좌번호 칸 없이 칸 이름 줄 위 조회 조건 줄에
    const hanaCsv = [
      "하나은행 거래내역조회",
      "계좌번호 : 123-456789-01234,,조회기간,2026-01-01 ~ 2026-09-01",
      "",
      "거래일시,적요,의뢰인/수취인,출금액,입금액",
      "2026-08-18 12:10:27,당행송금,봄날농원,28500,",
      "2026-08-19 09:00:00,입금,,,100000"
    ].join("\n");
    const hana = await upload(admin, "하나은행 거래내역.csv", hanaCsv, true);
    expect(hana.ok, hana.message).toBe(true);
    expect(hana.data).toMatchObject({ newRows: 1, groups: [{ label: "계좌 끝 1234", count: 1, amount: 28_500 }] });
    const stored = await rowsOf<{ accountKey: string; accountTail: string }>("SELECT accountKey, accountTail FROM bank_transactions WHERE id LIKE 'file:%' AND transDate = '2026-08-18'");
    expect(stored).toEqual([{ accountKey: reconcile.bankAccountKey(ACCOUNT), accountTail: "1234" }]);
    const third = await view(admin, "month=all");
    expect(third.data.bankGaps).toEqual([]);
    expect(monthOf(third.data, "2026-08")).toMatchObject({ withdrawals: { count: 1, amount: 28_500 }, sent: { count: 1, amount: 28_500 } });
  });
});

describe("발행처 이름 규칙(공용 invoiceIssuerSuppliers · nameCandidates — 2026-12-16)", () => {
  it("발행처는 4글자 이상만 받는 분 글자 속에서 · 2~3글자(짧은 상호·대표자)는 똑같을 때만 · 공급사 관리 공급사는 예전 규칙 · 같은 번호는 공급사에 이름만 더함 · 이름이 겹치면 뒤에 사업자등록번호 · 최근 상호", () => {
    const registered: ReconcileSupplierInput[] = [
      { name: "봄날농원", businessNumber: "2208100001", names: ["봄날농원"] },
      { name: "산들", businessNumber: "", names: ["산들"] }
    ];
    const suppliers = invoiceIssuerSuppliers([
      { corpNum: "5558100005", corpName: "가짜팜", ceo: "박가짜", writeDate: "2026-01-01" },
      { corpNum: "5558100005", corpName: "농업회사법인 가짜팜", ceo: "박가짜", writeDate: "2026-02-01" },
      { corpNum: "6668100006", corpName: "(주)카카오", ceo: null, writeDate: "2026-03-01" },
      { corpNum: "9998100009", corpName: "봄날농원", ceo: "다른대표", writeDate: "2026-03-01" },
      { corpNum: "2208100001", corpName: "농업회사법인 봄날농원", ceo: "김봄", writeDate: "2026-03-02" },
      { corpNum: "4448100004", corpName: "산들", ceo: "최산들", writeDate: "2026-03-03" },
      { corpNum: "12345", corpName: "번호 이상", ceo: null, writeDate: "2026-03-03" }
    ], registered);
    // 여기 발행처는 모두 법인 번호(가운데 81)라 대표자 이름은 넣지 않음(2026-12-16 다섯 번째 — 아래 개인 사업자 시험)
    expect(suppliers.map((item) => [item.name, item.businessNumber, item.names, item.fromInvoices ?? false])).toEqual([
      ["봄날농원", "2208100001", ["봄날농원", "농업회사법인 봄날농원"], false],
      ["산들", "4448100004", ["산들"], false],
      ["농업회사법인 가짜팜", "5558100005", ["농업회사법인 가짜팜"], true],
      ["(주)카카오", "6668100006", ["(주)카카오"], true],
      ["봄날농원 (999-81-00009)", "9998100009", ["봄날농원"], true]
    ]);
    // 공급사 관리 공급사는 그대로(입력 목록을 바꾸지 않음)
    expect(registered[1]).toEqual({ name: "산들", businessNumber: "", names: ["산들"] });
    expect(nameCandidates(["카카오페이결제"], suppliers)).toEqual([]);
    expect(nameCandidates(["카카오"], suppliers)).toEqual(["(주)카카오"]);
    expect(nameCandidates(["박가짜 · 인터넷"], suppliers)).toEqual([]);
    expect(nameCandidates(["박가짜", "인터넷"], suppliers)).toEqual([]);
    expect(nameCandidates(["농업회사법인가짜팜 대금"], suppliers)).toEqual(["농업회사법인 가짜팜"]);
    // 공급사 관리 공급사(예전 규칙): 3글자는 글자 속에서도
    expect(nameCandidates(["봄날농원이체"], suppliers)).toEqual(["봄날농원"]);
    // 영구 삭제한 공급사 이름은 발행처로 넣지 않음
    expect(invoiceIssuerSuppliers([{ corpNum: "8888100008", corpName: "가짜 식당", ceo: null, writeDate: "2026-03-01" }], [], { skipNameKeys: new Set(["가짜식당"]) })).toEqual([]);
  });

  it("법인(가운데 두 자리 81~88) 발행처의 대표자 이름은 넣지 않고 개인 사업자는 넣음 · 기업은행 전각 '（주）'·전각 영문도 이름이 맞음 · 같은 받는 분 규칙 열쇠는 그대로(2026-12-16 다섯 번째)", () => {
    expect(["777-81-00007", "7778800007", "7778200007"].map(isCorporateBusinessNumber)).toEqual([true, true, true]);
    expect(["7778000007", "7778900007", "3332300003", "4449000004", "12345", null].map(isCorporateBusinessNumber)).toEqual([false, false, false, false, false, false]);
    const registered: ReconcileSupplierInput[] = [
      { name: "해솔상회", businessNumber: "3332300003", names: ["해솔상회"] },
      { name: "솔빛", businessNumber: "7778100007", names: ["솔빛"] },
      { name: "다온", businessNumber: "", names: ["다온"] }
    ];
    const suppliers = invoiceIssuerSuppliers([
      { corpNum: "3332300003", corpName: "해솔상회", ceo: "윤해솔", writeDate: "2026-04-01" },
      { corpNum: "7778100007", corpName: "주식회사 솔빛", ceo: "한대표", writeDate: "2026-04-01" },
      { corpNum: "1110100001", corpName: "다온", ceo: "서다온", writeDate: "2026-04-02" },
      { corpNum: "2228600002", corpName: "주식회사 누리", ceo: "문대표", writeDate: "2026-04-03" },
      { corpNum: "4449000004", corpName: "푸른들", ceo: "강푸름", writeDate: "2026-04-03" },
      { corpNum: "5558200005", corpName: "ABC마켓", ceo: "오대표", writeDate: "2026-04-03" }
    ], registered);
    expect(suppliers.map((item) => [item.name, item.businessNumber, item.names])).toEqual([
      ["해솔상회", "3332300003", ["해솔상회", "윤해솔"]],
      ["솔빛", "7778100007", ["솔빛"]],
      ["다온", "1110100001", ["다온", "서다온"]],
      ["주식회사 누리", "2228600002", ["주식회사 누리"]],
      ["푸른들", "4449000004", ["푸른들", "강푸름"]],
      ["ABC마켓", "5558200005", ["ABC마켓"]]
    ]);
    // 개인 사업자 대표자 이름으로는 맞음 · 법인 대표자 이름(가수금 반환 같은 개인 거래)으로는 안 맞음
    expect(nameCandidates(["윤해솔"], suppliers)).toEqual(["해솔상회"]);
    expect(nameCandidates(["서다온"], suppliers)).toEqual(["다온"]);
    expect(nameCandidates(["강푸름", "타행이체"], suppliers)).toEqual(["푸른들"]);
    expect(nameCandidates(["한대표"], suppliers)).toEqual([]);
    expect(nameCandidates(["문대표", "인터넷"], suppliers)).toEqual([]);
    // 기업은행은 받는 분을 전각 글자로 보여 줌: '（주）누리'가 '주누리'가 되어 2글자 상호와 안 맞던 것 · 전각 영문
    expect(nameCandidates(["（주）누리", "타행이체"], suppliers)).toEqual(["주식회사 누리"]);
    expect(nameCandidates(["(주)누리", "타행이체"], suppliers)).toEqual(["주식회사 누리"]);
    expect(nameCandidates(["（주）솔빛"], suppliers)).toEqual(["솔빛"]);
    expect(nameCandidates(["ＡＢＣ마켓（주）"], suppliers)).toEqual(["ABC마켓"]);
    // 이미 저장한 '같은 받는 분' 규칙이 그대로 맞게 규칙 열쇠는 바꾸지 않음
    expect(counterpartyKeyOf(["（주）누리", "타행이체"])).toBe("주누리|타행이체");

    // 대조 전체: 전각 받는 분 출금은 발행처 세금계산서와 짝 · 법인 대표자 이름 출금은 모르는 출금으로 남음
    const out = (id: string, date: string, amount: number, parts: string[]): ReconcileWithdrawalInput => ({ id, date, time: "10:00", amount, parts, counterpartyKey: counterpartyKeyOf(parts), decision: null });
    const result = reconcilePurchases({
      today: "2026-12-16",
      withdrawals: [out("w-full", "2026-04-07", 220_000, ["（주）누리", "타행이체"]), out("w-ceo", "2026-04-08", 500_000, ["문대표", "인터넷"])],
      payouts: [],
      suppliers,
      invoices: [{ ntsSendKey: "2026040741000099q2wnvbte", corpNum: "2228600002", corpName: "주식회사 누리", writeDate: "2026-04-07", issueDate: "2026-04-07", taxType: 1, supplyAmount: 200_000, taxAmount: 20_000, totalAmount: 220_000, modifyCode: "0", itemName: "물품" }],
      rules: {}
    });
    expect(result.obligations.map((item) => [item.id, item.supplierName, item.invoice.status])).toEqual([["tx:w-full", "주식회사 누리", "received"]]);
    expect(result.withdrawals.map((item) => [item.id, item.status, item.supplierName])).toEqual([["w-full", "no_record", "주식회사 누리"], ["w-ceo", "unknown", null]]);
  });
});

// 2026-12-16(관리자 "달마다 대조 판 아래 그 달 총 입금금액 · 총 출금금액 두 줄 — 더 깔끔하게 처리"): 올린 통장 파일은 출금만 넣었음 → 화면 응답에
// 달마다 총 입금(months[].deposits) · 통장 파일의 입금 줄도 넣기 · 입금을 넣기 전에 올린 기록 수(같은 파일을 다시 올리면 채워짐). 바로빌 입금은
// 2026-12-17부터 가져옴(그 전 가져오기는 출금만 — 여기서는 바로빌 입금 줄을 DB에 바로 넣어 시험)
describe("달마다 총 입금 · 총 출금(2026-12-16)", () => {
  it("바로빌 입금 + 올린 입금 · 같은 입금은 한 번 · 입금을 넣기 전 기록 수 · 다시 올리면 출금은 이미 있음·입금만 새로 · 입금 줄은 정하기 404", async () => {
    const admin = await adminToken();
    await seed(admin);
    await barobillWithdrawal("R-1110", "2026-11-10T10:00:00", 300_000, "봄날농원");
    await barobillDeposit("D-1105", "2026-11-05T09:00:00", 1_000_000, "나도건강");
    await barobillDeposit("D-1120", "2026-11-20T14:00:00", 250_000, "구름마켓");
    await barobillDeposit("D-1201", "2026-12-01T08:00:00", 70_000, "이자");
    // 입금을 넣기 전(2026-12-16 전)에 올린 통장 기록(deposits 칸 없음) · 지운 기록 · 세금계산서 기록은 세지 않음
    const old = (id: string, kind: string, removedAt: string | null) => ({ id, env: "test", kind, at: "2026-12-15T01:00:00.000Z", by: null, rows: 2, amount: 50_000, from: "2026-10-01", to: "2026-10-31", removedAt, files: 1 });
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES ('purchase_reconcile_imports', ?, '2026-12-15')", [JSON.stringify([old("0000000000a1", "bank", null), old("0000000000a2", "bank", "2026-12-15T02:00:00.000Z"), old("0000000000a3", "invoices", null)])]);
    await executeSql(
      "INSERT INTO bank_transactions (id, env, accountKey, accountTail, bankName, transRefKey, direction, amount, balance, transAt, transDate, transType, office, remark1, remark2, memo, importedAt, updatedAt) VALUES ('file:0000000000a1:1', 'test', 'tail:4017', '4017', '기업은행', 'file:0000000000a1', 'out', 50000, NULL, '2026-10-07T10:00:00', '2026-10-07', NULL, NULL, '가짜임대', NULL, NULL, '2026-12-15', '2026-12-15')"
    );

    const first = await view(admin, "month=all&list=unknown");
    expect(first.ok, first.message).toBe(true);
    expect(first.data.bankImportsWithoutDeposits).toBe(1);
    expect(monthOf(first.data, "2026-11")).toMatchObject({ deposits: { count: 2, amount: 1_250_000 }, withdrawals: { count: 1, amount: 300_000 } });
    expect(monthOf(first.data, "2026-12")).toMatchObject({ deposits: { count: 1, amount: 70_000 }, withdrawals: { count: 0, amount: 0 } });
    // 출금만 있고 입금이 비어 있는 달(예전 파일) — 화면이 '같은 파일을 다시 올리면 입금이 채워져요' 안내
    expect(monthOf(first.data, "2026-10")).toMatchObject({ deposits: { count: 0, amount: 0 }, withdrawals: { count: 1, amount: 50_000 } });
    // 출금 대조(출금 수·모르는 출금)에는 입금이 들어가지 않음
    expect(first.data.totals.withdrawals).toBe(2);
    expect(first.data.withdrawals.every((row) => !row.id.includes("D-"))).toBe(true);

    // 같은 예전 파일을 다시 올림(이번에는 입금 줄 포함): 출금은 이미 있음 · 바로빌과 같은 입금(30초 다름)은 이미 있음 · 새 입금만
    const csv = [
      "거래일시,출금,입금,거래내용,계좌번호",
      "2026-10-07 10:00:00,50000,0,가짜임대,987-654321-04017",
      "2026-10-15 11:00:00,0,330000,봄날마켓,987-654321-01234",
      "2026-11-05 09:00:30,0,1000000,나도건강,987-654321-01234",
      "2025-12-31 09:00:00,0,9000,작년 입금,987-654321-04017"
    ].join("\n");
    const preview = await upload(admin, "기업은행 다시.csv", csv);
    expect(preview.ok, preview.message).toBe(true);
    expect(preview.data).toMatchObject({ newRows: 0, duplicates: 1, newAmount: 0, deposits: { fileRows: 3, newRows: 1, duplicates: 1, early: 1, newAmount: 330_000 }, from: "2026-10-15", to: "2026-10-15" });
    const applied = await upload(admin, "기업은행 다시.csv", csv, true);
    expect(applied.ok, applied.message).toBe(true);
    expect(applied.data).toMatchObject({ applied: true, newRows: 0, deposits: { newRows: 1, newAmount: 330_000 } });
    const records = await call<ReconcileImportRecord[]>(admin, "/admin/tax-invoices/reconcile/imports");
    expect(records.data[0]).toMatchObject({ id: applied.data.importId, kind: "bank", rows: 0, amount: 0, deposits: 1, depositAmount: 330_000 });
    // 예전 기록(입금 넣기 전)은 deposits 칸 없음 그대로
    expect(records.data.find((record) => record.id === "0000000000a1")).not.toHaveProperty("deposits");

    const second = await view(admin, "month=all&list=unknown");
    expect(monthOf(second.data, "2026-10")).toMatchObject({ deposits: { count: 1, amount: 330_000 }, withdrawals: { count: 1, amount: 50_000 } });
    expect(monthOf(second.data, "2026-11")).toMatchObject({ deposits: { count: 2, amount: 1_250_000 } });
    // 원본을 다시 올려 입금이 함께 들어간 기록이 생기면 0(2026-12-17) — 그 뒤에도 입금이 빈 달은 '그 달 거래내역을 올리면' 안내
    expect(second.data.bankImportsWithoutDeposits).toBe(0);

    // 올린 입금과 같은 입금을 바로빌이 나중에 가져와도 한 번만(읽을 때)
    await barobillDeposit("D-1015", "2026-10-15T11:00:40", 330_000, "봄날마켓");
    expect(monthOf((await view(admin, "month=2026-10")).data, "2026-10")).toMatchObject({ deposits: { count: 1, amount: 330_000 } });

    // 입금 줄은 출금 대조 대상이 아님 → 정하기 404(값도 그대로)
    const depositId = `${reconcile.bankAccountKey(ACCOUNT)}|D-1105`;
    const decided = await call(admin, "/admin/tax-invoices/reconcile/decide", "POST", { id: depositId, decision: "ignore", remember: true });
    expect(decided.status).toBe(404);
    expect(await rowsOf("SELECT decision FROM bank_transactions WHERE id = '" + depositId + "'")).toEqual([{ decision: null }]);
    expect(await rowsOf("SELECT key FROM baljuora_sync_store WHERE key = 'purchase_reconcile_rules'")).toEqual([]);

    // 지우면 그 기록의 입금도 함께
    const removed = await call<{ removed: number }>(admin, `/admin/tax-invoices/reconcile/imports/${applied.data.importId}/remove`, "POST");
    expect(removed.data).toMatchObject({ removed: 1 });
    // 지운 뒤 10월 입금은 나중에 들어온 바로빌 입금 하나
    expect(monthOf((await view(admin, "month=2026-10")).data, "2026-10")).toMatchObject({ deposits: { count: 1, amount: 330_000 } });
  });

  it("여러 파일을 함께 올려도 같은 파일 안의 같은 줄은 다른 거래로 그대로(같은 시각 등록면허세 세 번 · 몇 초 사이 3,000원 입금 여럿) · 파일끼리 겹친 줄만 하나씩 짝", async () => {
    const admin = await adminToken();
    await seed(admin);
    const head = "거래일시,출금,입금,거래내용,계좌번호";
    const fileA = [
      head,
      "2026-02-02 17:43:59,14200,0,등록면허세,987-654321-04017",
      "2026-02-02 17:43:59,14200,0,등록면허세,987-654321-04017",
      "2026-02-02 17:43:59,14200,0,등록면허세,987-654321-04017",
      "2026-08-26 00:16:37,0,3000,가나다,987-654321-04017",
      "2026-08-26 00:16:36,0,3000,라마바,987-654321-04017",
      "2026-08-26 00:16:28,0,3000,사아자,987-654321-04017"
    ].join("\n");
    // 기간을 겹쳐 받은 둘째 파일: 8월 26일 3,000원 두 줄은 첫 파일과 같은 거래 · 한 줄(00:20)은 새 거래 · 등록면허세 한 줄은 같은 거래
    const fileB = [
      head,
      "2026-02-02 17:43:59,14200,0,등록면허세,987-654321-04017",
      "2026-08-26 00:16:37,0,3000,가나다,987-654321-04017",
      "2026-08-26 00:16:36,0,3000,라마바,987-654321-04017",
      "2026-08-26 00:20:10,0,3000,차카타,987-654321-04017"
    ].join("\n");
    const preview = await uploadMany(admin, [{ name: "가.csv", content: fileA }, { name: "나.csv", content: fileB }]);
    expect(preview.ok, preview.message).toBe(true);
    expect(preview.data).toMatchObject({ files: 2, fileRows: 4, newRows: 3, duplicates: 1, newAmount: 42_600, deposits: { fileRows: 6, newRows: 4, duplicates: 2, newAmount: 12_000 } });
    const applied = await uploadMany(admin, [{ name: "가.csv", content: fileA }, { name: "나.csv", content: fileB }], true);
    expect(applied.ok, applied.message).toBe(true);
    const all = await view(admin, "month=all&list=unknown");
    expect(monthOf(all.data, "2026-02")).toMatchObject({ withdrawals: { count: 3, amount: 42_600 } });
    expect(monthOf(all.data, "2026-08")).toMatchObject({ deposits: { count: 4, amount: 12_000 } });
    // 다시 올리면 모두 이미 있음(하나씩 짝 — 세 번 낸 세금도 세 줄 모두)
    expect((await uploadMany(admin, [{ name: "가.csv", content: fileA }, { name: "나.csv", content: fileB }])).data).toMatchObject({ newRows: 0, duplicates: 4, deposits: { newRows: 0, duplicates: 6 } });
  });
});
