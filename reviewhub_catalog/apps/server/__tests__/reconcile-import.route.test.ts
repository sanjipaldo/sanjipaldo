// 출금 대조 1월 시작 · '예전 내역 올리기' · 여러 번·여러 장 합계(2026-12-15 네 번째 요청 "1월부터 쭉 보이게 — 그래야 정산이 정확").
// 진짜 바로빌·은행·홈택스에는 접속하지 않습니다(바로빌로 가져온 줄은 표에 바로 넣어 흉내 · 바로빌 요청이 나가면 테스트가 실패). 오늘은 2026-12-14로 고정합니다.
//  · 공용 칸 읽기(parseReconcileImport): 하나은행 모양(오후 5:10 · 의뢰인/수취인) · 거래금액 + 입출금구분 모양 · 날짜 글자
//  · 통장 출금 올리기: 미리보기(입금·대조 시작 전·합계 줄·이미 있는 바로빌 출금 건너뜀 · 넣지 않음) → 넣기 → 1월부터 대조 · 다시 올리면 모두 '이미 있음' · 지우기
//  · 세금계산서 올리기: 홈택스 엑셀(제목 줄 뒤 머리 줄 · 품목 줄마다 같은 승인번호) · 승인번호 숫자 24자리 · '-' 있는 승인번호와 같은 장 건너뜀 ·
//    우리가 발행한 매출 세금계산서 건너뜀 · 올린 출금과 맞춤 · 지우기는 그 뒤 바로빌이 고친 장을 남김
//  · 읽을 때 한 번만: 올린 출금과 같은 바로빌 출금이 나중에 들어와도 한 번만 · 같은 승인번호('-' 있고 없고)는 한 장만
//  · 여러 번 보낸 돈 = 세금계산서 한 장(몇 달 치 월세) · 한 번 보낸 돈 = 여러 장(밀린 달)
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approvalKey, counterpartyKeyOf, formatApprovalNo, reconcilePurchases, type PurchaseReconcileView, type ReconcileSupplierInput, type ReconcileWithdrawalInput } from "@repo/shared/purchase-reconcile";
import { importDateTime, parseReconcileImport, withoutDuplicateInvoices, type ReconcileImportRecord, type ReconcileImportView } from "@repo/shared/reconcile-import";
import { cleanApprovalNo } from "@repo/shared/supplier-portal";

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

    const signed = parseReconcileImport([["일자", "거래금액", "입출금구분", "거래처"], ["20260105", "-15,000", "출금", "구름유통"], ["20260106", "9000", "입금", "누구"]]);
    expect(signed.kind === "bank" && signed.rows.map((row) => [row.date, row.time, row.amount, row.counterparty])).toEqual([["2026-01-05", "00:00:00", 15_000, "구름유통"]]);
    expect(signed.skipped.deposits).toBe(1);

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
      skipped: { deposits: 1, early: 1, invalid: 1, empty: 0, sales: 0 }, from: "2026-01-03", to: "2026-03-10"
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
    const stored = await rowsOf<Record<string, unknown>>("SELECT id, accountKey, accountTail, transAt, transRefKey, remark1, remark2, memo FROM bank_transactions WHERE id LIKE 'file:%' ORDER BY transAt, id");
    expect(stored.map((row) => [row.id, row.accountTail, row.transAt, row.remark2, row.memo])).toEqual([
      [`file:${applied.data.importId}:1`, "1234", "2026-01-03T17:10:07", "봄날농원", "상품 매입"],
      [`file:${applied.data.importId}:2`, "1234", "2026-03-10T10:00:00", "봄날농원", null],
      [`file:${applied.data.importId}:3`, "1234", "2026-03-10T10:00:00", "봄날농원", "같은 시각 두 번"]
    ]);
    // 계좌 열쇠는 바로빌 줄과 같음(같은 계좌) · 계좌번호 전체는 어디에도 없음
    expect(stored.every((row) => row.accountKey === reconcile.bankAccountKey(ACCOUNT) && row.transRefKey === `file:${applied.data.importId}`)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(ACCOUNT);

    // 1월부터 대조: 달 목록 12월 ~ 1월 · 1월 봄날농원 300,000원(지급 기록 없음 · 세금계산서 없음 → 기한 지남)
    const all = await view(admin, "month=all");
    expect(all.data.months.map((row) => row.month)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01"]);
    expect(all.data.bankFrom).toBe("2026-01-03");
    expect(monthOf(all.data, "2026-01")).toMatchObject({ withdrawals: { count: 1, amount: 300_000 }, sent: { count: 1, amount: 300_000 }, statuses: { missing: { count: 1, amount: 300_000 } } });
    expect(monthOf(all.data, "2026-03")).toMatchObject({ withdrawals: { count: 2, amount: 440_000 } });
    // 9월은 바로빌 줄 하나만(파일의 같은 출금은 넣지 않음)
    expect(monthOf(all.data, "2026-09")).toMatchObject({ withdrawals: { count: 1, amount: 440_000 } });
    const january = all.data.withdrawals.find((row) => row.date === "2026-01-03")!;
    expect(january).toMatchObject({ supplierName: "봄날농원", status: "no_record", account: "계좌 1234" });

    // 같은 파일을 다시 올리면 모두 이미 있음
    const again = await upload(admin, "기업은행 거래내역.csv", BANK_CSV);
    expect(again.data).toMatchObject({ fileRows: 5, newRows: 0, duplicates: 4, newAmount: 0 });

    // 올린 기록 · 지우기
    const records = await call<ReconcileImportRecord[]>(admin, "/admin/tax-invoices/reconcile/imports");
    expect(records.data).toEqual([expect.objectContaining({ id: applied.data.importId, kind: "bank", rows: 3, amount: 740_000, from: "2026-01-03", to: "2026-03-10", removedAt: null })]);
    const removed = await call<{ kind: string; removed: number; kept: number }>(admin, `/admin/tax-invoices/reconcile/imports/${applied.data.importId}/remove`, "POST");
    expect(removed.ok, removed.message).toBe(true);
    expect(removed.data).toMatchObject({ kind: "bank", removed: 3, kept: 0 });
    const after = await view(admin, "month=all");
    expect(monthOf(after.data, "2026-01")).toMatchObject({ withdrawals: { count: 0, amount: 0 } });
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
    sheet.addRow(line("2025-12-22", "20251222-41000061-h5qghsch", "220-81-00001", "봄날농원", "111-22-33333", 33_000, 30_000, 3_000, "세금계산서", "일반", "포장재"));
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
      ["2025122241000061h5qghsch", 1, "0", "2208100001", "봄날농원", 33_000, "2025-12-22"],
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

  it("칸 이름을 못 찾으면 400 · 예전 엑셀(.xls)은 안내 · 빈 파일 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    await seed(admin);
    const unknown = await upload(admin, "아무거나.csv", "이름,금액\n가,1");
    expect(unknown.status).toBe(400);
    expect(unknown.message).toContain("칸 이름을 찾지 못했어요");
    const xls = await upload(admin, "옛날.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]));
    expect(xls.status).toBe(400);
    expect(xls.message).toContain(".xlsx");
    expect((await upload(admin, "빈.csv", "")).status).toBe(400);
    expect((await upload(null, "출금.csv", BANK_CSV)).status).toBe(401);
    expect((await call(null, "/admin/tax-invoices/reconcile/imports")).status).toBe(401);
    expect((await call(null, "/admin/tax-invoices/reconcile/imports/0123456789ab/remove", "POST")).status).toBe(401);
    expect(await rowsOf("SELECT id FROM bank_transactions")).toEqual([]);
  });
});

describe("여러 번·여러 장 합계(2026-12-15 네 번째 요청 — 1월부터 대조하니 몇 달 치 월세를 한 장으로 받은 경우)", () => {
  const suppliers: ReconcileSupplierInput[] = [{ name: "임대인", businessNumber: "5612301556", names: ["조성훈"] }];
  const out = (id: string, date: string, amount: number): ReconcileWithdrawalInput => ({ id, date, time: "10:00", amount, parts: ["조성훈"], counterpartyKey: counterpartyKeyOf(["조성훈"]), decision: null });
  const inv = (key: string, writeDate: string, total: number) => ({ ntsSendKey: key, corpNum: "5612301556", corpName: "", writeDate, issueDate: writeDate, taxType: 1, supplyAmount: total, taxAmount: 0, totalAmount: total, modifyCode: "0", itemName: "임대료" });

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
    expect(approvalKey("20251222-41000061-H5QGHSCH ")).toBe("2025122241000061h5qghsch");
    expect(formatApprovalNo("2025122241000061h5qghsch")).toBe("20251222-41000061-h5qghsch");
    expect(formatApprovalNo("202612064100000000000011")).toBe("20261206-41000000-00000011");
    // 숫자만 남기면 두 장이 같아 보이던 경우(끝 8자리 숫자만 같음)
    expect(withoutDuplicateInvoices([{ ntsSendKey: "20251231-41000061-m7pinfqf" }, { ntsSendKey: "20251231-41000061-m7pinfqg" }, { ntsSendKey: "2025123141000061M7PINFQF" }]).map((row) => row.ntsSendKey)).toEqual(["20251231-41000061-m7pinfqf", "20251231-41000061-m7pinfqg"]);
    expect(cleanApprovalNo("20251222-41000061-h5qghsch")).toEqual({ value: "20251222-41000061-h5qghsch" });
    expect(cleanApprovalNo("abcdefgh").error).toBeTruthy();
    expect(cleanApprovalNo("2025-12-22 #1").error).toBeTruthy();

    const result = reconcilePurchases({
      today: "2026-12-14",
      withdrawals: [],
      payouts: [{ supplierName: "임대인", recordKey: "w:2026-11-30", kind: "weekly", period: "2026-11-30", start: "2026-11-30", end: "2026-12-06", paidOn: "2026-12-08", amount: 500_000, amounts: [500_000], goodsInvoice: { status: "reported", approvalNo: "20261207-41000061-H5QGHSCH", issuedOn: "2026-12-07", confirmedBy: null } }],
      suppliers: [{ name: "임대인", businessNumber: "5612301556", names: ["임대인"] }],
      // 금액이 달라(480,000원) 승인번호로만 맞출 수 있음
      invoices: [{ ntsSendKey: "2026120741000061h5qghsch", corpNum: "5612301556", corpName: "", writeDate: "2026-12-07", issueDate: "2026-12-07", taxType: 1, supplyAmount: 480_000, taxAmount: 0, totalAmount: 480_000, modifyCode: "0", itemName: "임대료" }],
      rules: {}
    });
    expect(result.obligations[0].invoice).toMatchObject({ status: "received", how: "approval", keys: ["2026120741000061h5qghsch"] });
  });
});
