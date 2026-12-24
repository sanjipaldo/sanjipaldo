// 매출처(위탁셀러) 환불 송금(2026-12-17): 발주오라 취소·반품 요청 → 매출처별 환불 금액(교환·철회 빼고, 처리 전은 따로) →
// 환불 계좌 · 대량이체 엑셀 · 송금했어요 → 바로빌 통장 출금과 맞춰 '통장 확인'(출금 대조 '매출처 환불'로) · 되돌리기 · 송금 안 함.
// 로컬 테스트 DB만 씁니다(운영 DB·실제 은행·바로빌을 건드리지 않음). 매출처·상품 이름은 시험용 가짜입니다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { refundMyMemo, refundNameKey, shiftRefundDate } from "@repo/shared/seller-refunds";
import { seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "seller-refunds-")), "test.db")}`;
delete process.env.BAROBILL_ENV;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

const TODAY = seoulDateKey();
const ORDER_DAY = shiftRefundDate(TODAY, -5);
const REQUEST_AT = new Date(Date.now() - 3 * 86_400_000).toISOString();

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM bank_transactions");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key LIKE 'seller_refund%'");
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function call<T>(token: string | null, path: string, method = "GET", body?: unknown) {
  const init: RequestInit = body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = token ? await fetchWithAuth(app, token, path, init) : await app.fetch(new Request(`http://localhost${path}`, init));
  return { status: res.status, res, body: res.headers.get("content-type")?.includes("json") ? (await res.json()) as { ok: boolean; data: T; error?: { message?: string } } : null };
}

async function line(id: string, input: { seller: [string, string]; product: string; unitPrice: number; quantity: number; cs: unknown[] }) {
  await executeSql(
    `INSERT INTO baljuora_sales_lines (id, orderId, saleDate, orderedAt, status, productName, supplierName, sellerId, sellerName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee, csJson)
     VALUES (?, ?, ?, ?, 'delivered', ?, '시험공급사', ?, ?, ?, ?, ?, ?, ?, 3000, 3000, ?)`,
    [id, `order-${id}`, ORDER_DAY, `${ORDER_DAY}T01:00:00.000Z`, input.product, input.seller[0], input.seller[1], input.quantity, input.quantity, input.unitPrice, Math.round(input.unitPrice * 0.8), input.unitPrice * input.quantity, JSON.stringify(input.cs)]
  );
}

async function seed() {
  // 시험셀러A: 취소(처리 완료, 상품 2개 20,000 + 배송비 환불 3,000) · 반품(처리 완료, 1개 10,000 + 환불 3,000 − 회수 6,000) · 교환(빼기)
  await line("L1", { seller: ["s-a", "시험셀러A"], product: "시험 사과 5kg", unitPrice: 10_000, quantity: 3, cs: [
    { type: "cancel", status: "confirmed", quantity: 2, at: REQUEST_AT, supply: 20_000, salesShip: 3000 },
    { type: "exchange", status: "confirmed", quantity: 1, at: REQUEST_AT }
  ] });
  await line("L2", { seller: ["s-a", "시험셀러A"], product: "시험 배 3kg", unitPrice: 10_000, quantity: 1, cs: [
    { type: "return", status: "confirmed", quantity: 1, at: REQUEST_AT, supply: 10_000, salesShip: 3000, salesCollect: 6000 }
  ] });
  // 시험셀러B: 취소 접수(발주오라 처리 전) · 철회된 반품(빼기) · 기간 밖(빼기)
  await line("L3", { seller: ["s-b", "시험셀러B"], product: "시험 귤 10kg", unitPrice: 15_000, quantity: 2, cs: [
    { type: "cancel", status: "received", quantity: 2, at: REQUEST_AT },
    { type: "return", status: "withdrawn", quantity: 1, at: REQUEST_AT, supply: 15_000 }
  ] });
  await line("L4", { seller: ["s-b", "시험셀러B"], product: "시험 감 5kg", unitPrice: 9_000, quantity: 1, cs: [
    { type: "cancel", status: "confirmed", quantity: 1, at: "2025-01-02T00:00:00.000Z", supply: 9_000 }
  ] });
}

type View = {
  sellers: Array<{ sellerKey: string; sellerName: string; account: { bankName: string } | null; todoAmount: number; todoCount: number; waitingCount: number; items: Array<{ key: string; type: string; amount: number; status: string; shipping: number }> }>;
  totals: { todoAmount: number; todoCount: number; todoSellers: number; waitingAmount: number; waitingCount: number; sentAmount: number; confirmedCount: number; missingAccounts: number };
  transfers: Array<{ id: string; status: string; amount: number; bankMatch: { id: string } | null; accountLabel: string | null }>;
  csReady: boolean;
};

describe("환불 송금", () => {
  it("공용 규칙: 이름 비교 · 내 통장 표시", () => {
    expect(refundNameKey("(주) 시험 셀러")).toBe("시험셀러");
    expect(refundNameKey("주식회사 시험셀러")).toBe("시험셀러");
    expect(refundMyMemo("(주)시험셀러에이비씨디")).toBe("환불시험셀러에이비씨");
  });

  it("환불할 것 모으기 → 계좌 → 대량이체 엑셀 → 송금했어요 → 통장 확인(출금 대조 '매출처 환불') → 되돌리기", async () => {
    const admin = await adminToken();
    await seed();
    const first = await call<View>(admin, "/api/baljuora/admin/refunds?tab=all");
    expect(first.status).toBe(200);
    const view = first.body!.data;
    expect(view.csReady).toBe(true);
    expect(view.totals).toMatchObject({ todoAmount: 23_000 + 7_000, todoCount: 2, todoSellers: 1, waitingAmount: 30_000, waitingCount: 1, missingAccounts: 1 });
    const sellerA = view.sellers.find((seller) => seller.sellerName === "시험셀러A")!;
    expect(sellerA.items.map((item) => [item.type, item.amount, item.status])).toEqual(expect.arrayContaining([["cancel", 23_000, "todo"], ["return", 7_000, "todo"]]));
    expect(sellerA.items).toHaveLength(2);
    const sellerB = view.sellers.find((seller) => seller.sellerName === "시험셀러B")!;
    expect(sellerB.items).toHaveLength(1);
    expect(sellerB.items[0]).toMatchObject({ type: "cancel", amount: 30_000, status: "waiting" });

    // 계좌 없이 대량이체 파일은 막음 → 계좌 적기
    const keysA = sellerA.items.map((item) => item.key);
    const noAccount = await call(admin, "/api/baljuora/admin/refunds/bulk-file", "POST", { keys: keysA });
    expect(noAccount.status).toBe(400);
    expect(noAccount.body?.error?.message).toContain("시험셀러A");
    expect((await call(admin, "/api/baljuora/admin/refunds/account", "PUT", { sellerKey: sellerA.sellerKey, sellerName: "시험셀러A", bankName: "국민은행", accountNumber: "123-45-6789", accountHolder: "" })).status).toBe(400);
    const saved = await call<any>(admin, "/api/baljuora/admin/refunds/account", "PUT", { sellerKey: sellerA.sellerKey, sellerName: "시험셀러A", bankName: "국민은행", accountNumber: "123-45-678901", accountHolder: "(주)시험셀러A" });
    expect(saved.status).toBe(200);

    const file = await call(admin, "/api/baljuora/admin/refunds/bulk-file", "POST", { keys: keysA });
    expect(file.status).toBe(200);
    expect(file.res.headers.get("content-type")).toContain("spreadsheetml");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.res.arrayBuffer());
    const sheet = workbook.getWorksheet("대량이체")!;
    expect(sheet.getRow(1).values).toEqual([undefined, "입금은행", "입금계좌번호", "입금액", "받는분통장표시", "내통장표시", "예금주(확인용)", "매출처", "환불 건수"]);
    expect(sheet.getRow(2).values).toEqual([undefined, "국민은행", "12345678901", 30_000, "두고푸드환불", "환불시험셀러A", "(주)시험셀러A", "시험셀러A", 2]);
    expect(sheet.rowCount).toBe(2);

    // 송금했어요 → 아직 통장 내역 없음 → 송금했어요 상태
    expect((await call(admin, "/api/baljuora/admin/refunds/sent", "POST", { sellerKey: sellerB.sellerKey, keys: keysA })).status).toBe(400);
    const sent = await call<any>(admin, "/api/baljuora/admin/refunds/sent", "POST", { sellerKey: sellerA.sellerKey, keys: keysA, date: TODAY });
    expect(sent.status).toBe(200);
    expect(sent.body!.data.transfer).toMatchObject({ amount: 30_000, status: "sent", accountLabel: "국민은행 ···8901 (예금주 (주)시험셀러A)" });
    expect((await call(admin, "/api/baljuora/admin/refunds/sent", "POST", { sellerKey: sellerA.sellerKey, keys: keysA })).status).toBe(409);
    let next = (await call<View>(admin, "/api/baljuora/admin/refunds?tab=sent")).body!.data;
    expect(next.totals).toMatchObject({ todoAmount: 0, sentAmount: 30_000, confirmedCount: 0 });
    expect(next.sellers[0].items.every((item) => item.status === "sent")).toBe(true);

    // 바로빌로 가져온 통장 출금(같은 금액·이틀 뒤·받는 분 이름) → 통장 확인 + 출금 대조 '매출처 환불'
    const now = new Date().toISOString();
    await executeSql(
      `INSERT INTO bank_transactions (id, env, accountKey, accountTail, bankName, transRefKey, direction, amount, transAt, transDate, remark1, importedAt, updatedAt)
       VALUES ('bt-other', 'test', 'k', '1234', '하나은행', 'r0', 'out', 30000, ?, ?, '다른거래처', ?, ?),
              ('bt-1', 'test', 'k', '1234', '하나은행', 'r1', 'out', 30000, ?, ?, '시험셀러A', ?, ?)`,
      [now, shiftRefundDate(TODAY, 1), now, now, now, shiftRefundDate(TODAY, 2), now, now]
    );
    next = (await call<View>(admin, "/api/baljuora/admin/refunds?tab=sent")).body!.data;
    expect(next.transfers[0]).toMatchObject({ status: "confirmed", bankMatch: { id: "bt-1" } });
    expect(next.totals.confirmedCount).toBe(2);
    expect((await executeSql("SELECT decision, decisionBy FROM bank_transactions WHERE id = 'bt-1'")).rows[0]).toMatchObject({ decision: "refund", decisionBy: "환불 송금 자동" });
    expect((await executeSql("SELECT decision FROM bank_transactions WHERE id = 'bt-other'")).rows[0]).toMatchObject({ decision: null });

    // 되돌리기 → 다시 송금할 것 · 자동으로 넣은 '매출처 환불'도 뺌
    const undone = await call<any>(admin, "/api/baljuora/admin/refunds/undo", "POST", { transferId: next.transfers[0].id });
    expect(undone.body!.data).toEqual({ undone: 2 });
    expect((await executeSql("SELECT decision FROM bank_transactions WHERE id = 'bt-1'")).rows[0]).toMatchObject({ decision: null });
    next = (await call<View>(admin, "/api/baljuora/admin/refunds")).body!.data;
    expect(next.totals).toMatchObject({ todoAmount: 30_000, todoCount: 2, missingAccounts: 0 });

    // 송금 안 함(예치금 등) → 송금할 것에서 빠짐 · 되돌리기
    await call(admin, "/api/baljuora/admin/refunds/skip", "POST", { keys: [sellerB.items[0].key] });
    next = (await call<View>(admin, "/api/baljuora/admin/refunds?tab=all")).body!.data;
    expect(next.totals.waitingCount).toBe(0);
    expect(next.sellers.find((seller) => seller.sellerName === "시험셀러B")!.items[0].status).toBe("skipped");
    await call(admin, "/api/baljuora/admin/refunds/skip", "POST", { keys: [sellerB.items[0].key], clear: true });
    expect((await call<View>(admin, "/api/baljuora/admin/refunds")).body!.data.totals.waitingCount).toBe(1);
  });

  it("여러 매출처를 한 번에 '송금했어요'(2026-12-24) → 매출처마다 송금 기록 · 펼치면 요청 내용 · 이미 맞춘 출금은 다른 송금에 다시 쓰지 않음 · 예전 기록은 주문 줄에서 다시 찾음", async () => {
    const admin = await adminToken();
    await seed();
    await line("L5", { seller: ["s-c", "시험셀러C"], product: "시험 한라봉 3kg", unitPrice: 15_000, quantity: 2, cs: [
      { type: "cancel", status: "confirmed", quantity: 2, at: REQUEST_AT, supply: 30_000 }
    ] });
    const view = (await call<View>(admin, "/api/baljuora/admin/refunds?tab=all")).body!.data;
    const sellerA = view.sellers.find((seller) => seller.sellerName === "시험셀러A")!;
    const sellerB = view.sellers.find((seller) => seller.sellerName === "시험셀러B")!;
    const sellerC = view.sellers.find((seller) => seller.sellerName === "시험셀러C")!;
    await call(admin, "/api/baljuora/admin/refunds/account", "PUT", { sellerKey: sellerA.sellerKey, sellerName: "시험셀러A", bankName: "국민은행", accountNumber: "123-45-678901", accountHolder: "(주)시험셀러A" });

    // 로그인 없음 401 · 고른 것 없음 400 · 너무 많음 400 · 찾지 못한 열쇠가 섞이면 아무것도 바꾸지 않음(409)
    expect((await call(null, "/api/baljuora/admin/refunds/sent-bulk", "POST", { keys: [sellerA.items[0].key] })).status).toBe(401);
    expect((await call(admin, "/api/baljuora/admin/refunds/sent-bulk", "POST", { keys: [] })).status).toBe(400);
    expect((await call(admin, "/api/baljuora/admin/refunds/sent-bulk", "POST", { keys: Array.from({ length: 1001 }, (_, index) => `x${index}`) })).status).toBe(400);
    const keysAB = [...sellerA.items.map((item) => item.key), ...sellerB.items.map((item) => item.key)];
    expect((await call(admin, "/api/baljuora/admin/refunds/sent-bulk", "POST", { keys: [...keysAB, "L9|없음|cancel"] })).status).toBe(409);
    expect((await call<View>(admin, "/api/baljuora/admin/refunds?tab=sent")).body!.data.transfers).toHaveLength(0);

    // 시험셀러A 2건 + 시험셀러B 1건(처리 전도 고르면 표시) → 매출처마다 기록 하나
    const bulk = await call<{ sellers: number; count: number; amount: number; transfers: Array<{ sellerName: string; amount: number; items: Array<{ productName: string; quantity: number; amount: number; type: string }>; missingItems: number; accountLabel: string | null }> }>(admin, "/api/baljuora/admin/refunds/sent-bulk", "POST", { keys: keysAB, date: TODAY });
    expect(bulk.status).toBe(200);
    expect(bulk.body!.data).toMatchObject({ sellers: 2, count: 3, amount: 60_000 });
    const [transferA, transferB] = bulk.body!.data.transfers;
    expect(transferA).toMatchObject({ sellerName: "시험셀러A", amount: 30_000, missingItems: 0, accountLabel: "국민은행 ···8901 (예금주 (주)시험셀러A)" });
    expect(transferA.items.map((item) => [item.type, item.productName, item.quantity, item.amount])).toEqual(expect.arrayContaining([["cancel", "시험 사과 5kg", 2, 23_000], ["return", "시험 배 3kg", 1, 7_000]]));
    expect(transferB).toMatchObject({ sellerName: "시험셀러B", amount: 30_000, accountLabel: null });
    expect(transferB.items).toEqual([expect.objectContaining({ productName: "시험 귤 10kg", type: "cancel", requestedAt: REQUEST_AT, saleDate: ORDER_DAY, supplierName: "시험공급사" })]);
    // 같은 건을 다시 고르면 409 · 기록은 그대로 2개
    expect((await call(admin, "/api/baljuora/admin/refunds/sent-bulk", "POST", { keys: keysAB })).status).toBe(409);
    let sent = (await call<View & { transfers: Array<{ items: unknown[]; missingItems: number; sellerName: string }> }>(admin, "/api/baljuora/admin/refunds?tab=sent")).body!.data;
    expect(sent.transfers).toHaveLength(2);
    expect(sent.totals).toMatchObject({ todoCount: 1, waitingCount: 0, sentAmount: 60_000 });

    // 통장 출금 30,000원 하나(받는 분 시험셀러A) → A만 통장 확인 · 같은 금액 B는 그 출금을 다시 쓰지 않음
    const now = new Date().toISOString();
    await executeSql(
      `INSERT INTO bank_transactions (id, env, accountKey, accountTail, bankName, transRefKey, direction, amount, transAt, transDate, remark1, importedAt, updatedAt)
       VALUES ('bt-a', 'test', 'k', '1234', '하나은행', 'ra', 'out', 30000, ?, ?, '시험셀러A', ?, ?)`,
      [now, shiftRefundDate(TODAY, 1), now, now]
    );
    sent = (await call<any>(admin, "/api/baljuora/admin/refunds?tab=sent")).body!.data;
    const byName = (name: string) => (sent.transfers as Array<{ sellerName: string; status: string; bankMatch: { id: string } | null }>).find((transfer) => transfer.sellerName === name)!;
    expect(byName("시험셀러A")).toMatchObject({ status: "confirmed", bankMatch: { id: "bt-a" } });
    expect(byName("시험셀러B")).toMatchObject({ status: "sent", bankMatch: null });
    // 한 곳만 '송금했어요'(시험셀러C, 같은 30,000원)도 이미 A에 맞춘 출금을 가져가지 않음(예전에는 새 기록만 보고 다시 맞출 수 있었음)
    const single = await call<{ transfer: { status: string; bankMatch: unknown; items: unknown[] } }>(admin, "/api/baljuora/admin/refunds/sent", "POST", { sellerKey: sellerC.sellerKey, keys: sellerC.items.map((item) => item.key), date: TODAY });
    expect(single.status).toBe(200);
    expect(single.body!.data.transfer).toMatchObject({ status: "sent", bankMatch: null });
    expect(single.body!.data.transfer.items).toHaveLength(1);

    // 예전 기록(요청 내용을 적어 두기 전): 적어 둔 것을 지우고, 요청이 기간 밖이어도 주문 줄에서 열쇠로 다시 찾음
    const stored = (await executeSql("SELECT value FROM baljuora_sync_store WHERE key = 'seller_refund_transfers'")).rows[0];
    const list = JSON.parse(String(stored.value)) as Array<Record<string, unknown>>;
    for (const transfer of list) delete transfer.items;
    await executeSql("UPDATE baljuora_sync_store SET value = ? WHERE key = 'seller_refund_transfers'", [JSON.stringify(list)]);
    let old = (await call<any>(admin, `/api/baljuora/admin/refunds?from=${TODAY}&to=${TODAY}&tab=sent`)).body!.data;
    expect(old.sellers).toHaveLength(0);
    let oldA = (old.transfers as Array<{ sellerName: string; items: Array<{ productName: string }>; missingItems: number }>).find((transfer) => transfer.sellerName === "시험셀러A")!;
    expect(oldA.items.map((item) => item.productName).sort()).toEqual(["시험 배 3kg", "시험 사과 5kg"]);
    expect(oldA.missingItems).toBe(0);
    // 주문 줄이 없어지면 찾지 못한 건수로
    await executeSql("DELETE FROM baljuora_sales_lines WHERE id = 'L2'");
    old = (await call<any>(admin, `/api/baljuora/admin/refunds?from=${TODAY}&to=${TODAY}&tab=sent`)).body!.data;
    oldA = (old.transfers as Array<{ sellerName: string; items: Array<{ productName: string }>; missingItems: number }>).find((transfer) => transfer.sellerName === "시험셀러A")!;
    expect(oldA.items.map((item) => item.productName)).toEqual(["시험 사과 5kg"]);
    expect(oldA.missingItems).toBe(1);
  });

  it("기간 검사 · 관리자만", async () => {
    const admin = await adminToken();
    expect((await call(admin, "/api/baljuora/admin/refunds?from=2026-12-10&to=2026-12-01")).status).toBe(400);
    expect((await call(admin, "/api/baljuora/admin/refunds?from=2024-01-01&to=2026-12-01")).status).toBe(400);
    expect((await call(null, "/api/baljuora/admin/refunds")).status).toBe(401);
    const user = await signUpAndGetToken(app);
    expect((await call(user.token, "/api/baljuora/admin/refunds")).status).toBe(403);
  });
});
