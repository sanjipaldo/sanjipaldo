// 공급사 영구 삭제(2026-12-08 관리자 요청 "브로식당 공급사 전체 다 영구 삭제 + 정산서 부분도 브로식당 꺼는 전체 삭제").
// 로컬 테스트 DB에서만 돌립니다(운영 DB를 건드리지 않음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { settlementRecordKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "supplier-purge-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const sales = await import("../services/baljuora-sales");
const ledger = await import("../services/baljuora-supplier-ledger");
const purge = await import("../services/supplier-purge");
const deleted = await import("../services/supplier-deleted");

const BRO = "브로식당";
const NEIGHBOR = "이웃농장(삭제 테스트)";
const WEEK = "2026-11-16";
const WEEK_KEY = settlementRecordKey("weekly", WEEK);

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sales_lines", "supplier_settlements", "tax_invoice_records", "settlement_mail_history", "supplier_requests", "supplier_profile_changes", "supplier_sales", "baljuora_supplier_ledger", "supplier_accounts"]) {
    await executeSql(`DELETE FROM ${table}`);
  }
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'supplier_bank_accounts', 'partner_supplier_links', 'settlement_mail_log', 'supplier_ledger_coverage', 'deleted_suppliers') OR key LIKE 'supplier_paid:%' OR key LIKE 'supplier_goods_invoice:%' OR key LIKE 'supplier_statement:%' OR key LIKE 'supplier_adjust:%'");
  await executeSql("DELETE FROM products WHERE id IN ('pp-bro', 'pp-n')");
  await executeSql("DELETE FROM suppliers WHERE id IN ('sup-bro', 'sup-n') OR name IN (?, ?, '새농장')", [BRO, NEIGHBOR]);
  deleted.invalidateDeletedSuppliers();
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
}

const call = (token: string, path: string, method = "GET", body?: unknown) =>
  fetchWithAuth(app, token, path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

async function count(sqlText: string, args: unknown[] = []) {
  const result = await executeSql(sqlText, args as never[]);
  return Number((result.rows[0] as Record<string, unknown> | undefined)?.n ?? 0);
}

async function storeValue<T>(key: string): Promise<T | null> {
  const result = await executeSql("SELECT value FROM baljuora_sync_store WHERE key = ?", [key]);
  const value = (result.rows[0] as { value?: string } | undefined)?.value;
  return value ? JSON.parse(value) as T : null;
}

async function putStore(key: string, value: unknown) {
  await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, typeof value === "string" ? value : JSON.stringify(value), new Date().toISOString()]);
}

async function saleLine(id: string, supplierName: string, saleDate: string, unitPrice: number) {
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, supplierName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee) VALUES (?, ?, ?, 'delivered', NULL, ?, ?, 1, 1, ?, NULL, ?, 0, 0)",
    [id, `o-${id}`, saleDate, `${supplierName} 상품`, supplierName, unitPrice, unitPrice]
  );
}

/** 브로식당과 이웃농장의 기록을 모두 같은 모양으로 만듭니다(이웃농장 기록은 그대로 남아야 함). */
async function seed(admin: string) {
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-bro', ?, 1), ('sup-n', ?, 1)", [BRO, NEIGHBOR]);
  // 공급사 센터 계정(로그인 정보 포함) → 공급사 관리 '중지'(영구 삭제 버튼은 중지한 공급사에 보임)
  const account = await call(admin, "/api/catalog/admin/suppliers/sup-bro/account", "POST", { username: "brosik", password: "test-pass-1234" });
  expect(account.status).toBe(201);
  expect((await call(admin, "/api/catalog/admin/suppliers/sup-bro", "DELETE")).status).toBe(200);
  // 정산 방식(둘 다 주 정산)
  for (const id of ["sup-bro", "sup-n"]) {
    const saved = await call(admin, `/api/catalog/admin/suppliers/${id}/settlement`, "PUT", { type: "commission", commissionRate: 10, cycle: "weekly" });
    expect(saved.status).toBe(200);
  }
  const settings = await storeValue<Record<string, unknown>>("supplier_settlement_settings");
  expect(Object.keys(settings ?? {}).sort()).toEqual(["sup-bro", "sup-n"]);
  await putStore("supplier_bank_accounts", { "sup-bro": { bankName: "농협", accountNumber: "1", accountHolder: BRO }, "sup-n": { bankName: "국민", accountNumber: "2", accountHolder: NEIGHBOR } });
  await putStore("partner_supplier_links", { "req-bro": { supplierId: "sup-bro", supplierName: BRO, linkedAt: "2026-11-01", linkedBy: null }, "req-n": { supplierId: "sup-n", supplierName: NEIGHBOR, linkedAt: "2026-11-01", linkedBy: null } });
  await putStore("settlement_mail_log", { entries: { [`${BRO}|${WEEK_KEY}`]: { supplierName: BRO, date: "2026-11-23", status: "sent" }, [`${NEIGHBOR}|${WEEK_KEY}`]: { supplierName: NEIGHBOR, date: "2026-11-23", status: "sent" } }, runs: [{ at: "2026-11-23T00:00:00Z", sent: 2 }] });
  await putStore("supplier_ledger_coverage", { at: null, complete: true, suppliers: { "bj-bro": { name: BRO, key: "브로식당", from: WEEK, to: "2026-11-22" }, "bj-n": { name: NEIGHBOR, key: "이웃농장삭제테스트", from: WEEK, to: "2026-11-22" } } });
  // 판매 줄(브로식당 두 줄 · 이웃농장 한 줄 — 판매 줄은 지우지 않음)
  await saleLine("pl-bro-1", BRO, "2026-11-17", 12000);
  await saleLine("pl-bro-2", BRO, "2026-11-18", 8000);
  await saleLine("pl-n-1", NEIGHBOR, "2026-11-17", 5000);
  await executeSql("INSERT INTO products (id, productCode, name, supplierName, costPrice, aPrice, generalPrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES ('pp-bro', 'PP-BRO', '브로 반찬', ?, 5000, 7000, 7000, 'autonomous', 'domestic', (SELECT id FROM categories LIMIT 1), 0, 0, 1, 1)", [BRO]);
  // 정산 기록 · 입금 기록 · 물품 세금계산서 · 정산서 · 정산서 금액 고치기(같은 기록 열쇠, 공급사 이름만 다름)
  for (const name of [BRO, NEIGHBOR]) {
    await executeSql("INSERT INTO supplier_settlements (id, supplierName, month, status, payoutAmount) VALUES (?, ?, ?, 'paid', 1000)", [`ss-${name}`, name, WEEK_KEY]);
    await putStore(`supplier_paid:${WEEK_KEY}|${name}`, { amount: 1000, paidOn: "2026-11-23", payoutAmount: 1000, periodStart: WEEK, by: null, at: "2026-11-23T00:00:00Z" });
    await putStore(`supplier_goods_invoice:${WEEK_KEY}|${name}`, { status: "confirmed" });
    await putStore(`supplier_statement:${WEEK_KEY}|${name}`, "{}");
    await putStore(`supplier_adjust:${WEEK_KEY}|${name}`, "{}");
    await executeSql("INSERT INTO settlement_mail_history (id, sentAt, sentDate, mailKind, supplierName, status, sendTrigger) VALUES (?, '2026-11-23T00:00:00Z', '2026-11-23', 'settlement', ?, 'sent', 'cron')", [`mh-${name}`, name]);
  }
  // 판매 수수료 세금계산서(월 합산 · 정산서마다) — 같은 이름의 매출처(셀러) 세금계산서는 다른 거래라 그대로
  const now = new Date().toISOString();
  const taxRow = (id: string, side: string, kind: string, partnerKey: string, partnerName: string) => executeSql(
    "INSERT INTO tax_invoice_records (id, batchId, side, kind, month, partnerKey, partnerName, status, createdAt, updatedAt) VALUES (?, 'b1', ?, ?, '2026-11', ?, ?, 'issued', ?, ?)",
    [id, side, kind, partnerKey, partnerName, now, now]
  );
  await taxRow("tx-bro-month", "purchase", "commission", BRO, BRO);
  await taxRow("tx-bro-statement", "purchase", "commission", `${BRO}#${WEEK_KEY}`, BRO);
  await taxRow("tx-n", "purchase", "commission", NEIGHBOR, NEIGHBOR);
  await taxRow("tx-seller-bro", "sales", "taxable", "buyer-bro", BRO);
  await executeSql("INSERT INTO supplier_requests (id, supplierId, supplierName, productName) VALUES ('rq-bro', 'sup-bro', ?, '브로 반찬'), ('rq-n', 'sup-n', ?, '이웃 상품')", [BRO, NEIGHBOR]);
  await executeSql("INSERT INTO supplier_profile_changes (id, supplierId, supplierName) VALUES ('pc-bro', 'sup-bro', ?), ('pc-n', 'sup-n', ?)", [BRO, NEIGHBOR]);
  await executeSql("INSERT INTO supplier_sales (id, saleDate, supplierName, productName) VALUES ('ls-bro', '2026-10-01', ?, '예전'), ('ls-n', '2026-10-01', ?, '예전')", [BRO, NEIGHBOR]);
  await executeSql("INSERT INTO baljuora_supplier_ledger (id, supplierBaljuoraId, supplierName, supplierKey, entryDate, kind) VALUES ('lg-bro', 'bj-bro', ?, '브로식당', '2026-11-17', 'purchase'), ('lg-n', 'bj-n', ?, '이웃농장삭제테스트', '2026-11-17', 'purchase')", [BRO, NEIGHBOR]);
}

type PurgeView = {
  name: string;
  supplierId: string | null;
  counts: Record<string, number>;
  keep: { salesLines: number; products: number };
  items: { key: string; label: string; count: number }[];
  total: number;
  alreadyDeleted: boolean;
};

type SettlementList = { rows: { supplierName: string }[] };

/** 공급사 관리 > '삭제된 공급사' 탭 한 줄(GET /api/catalog/admin/suppliers/deleted, 2026-12-25) */
type DeletedRow = { name: string; deletedAt: string; by: string | null; total: number; items: { key: string; label: string; count: number }[] };

async function deletedTab(admin: string) {
  const res = await call(admin, "/api/catalog/admin/suppliers/deleted");
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  return (await json<{ deletedSuppliers: DeletedRow[] }>(res)).data.deletedSuppliers;
}

async function weeklyNames(admin: string) {
  const res = await call(admin, `/api/baljuora/admin/settlements?kind=weekly&period=${WEEK}`);
  expect(res.status).toBe(200);
  return (await json<SettlementList>(res)).data.rows.map((row) => row.supplierName).sort();
}

describe("공급사 영구 삭제", () => {
  it("미리 보기는 지울 것을 세기만 하고, 이름을 그대로 입력해야 지웁니다 — 브로식당 기록만 모두 지우고 이웃농장·판매 줄·상품·같은 이름 매출처 세금계산서는 그대로", async () => {
    const admin = await adminToken();
    await seed(admin);
    expect(await weeklyNames(admin)).toEqual([NEIGHBOR, BRO].sort());

    const preview = await call(admin, "/api/catalog/admin/suppliers/sup-bro/purge");
    expect(preview.status).toBe(200);
    const view = (await json<{ purge: PurgeView }>(preview)).data.purge;
    expect(view).toMatchObject({ name: BRO, supplierId: "sup-bro", alreadyDeleted: false, keep: { salesLines: 2, products: 1 } });
    expect(view.counts).toEqual({
      supplier: 1, account: 1, settlementSettings: 1, bankAccount: 1, partnerLinks: 1, settlementRecords: 1, paid: 1, goodsInvoices: 1,
      statements: 1, adjusts: 1, feeInvoices: 2, mailHistory: 1, mailLog: 1, requests: 1, profileChanges: 1, legacySales: 1, ledgerLines: 1, ledgerCoverage: 1
    });
    expect(view.total).toBe(19);
    expect(view.items[0]).toEqual({ key: "supplier", label: "공급사 정보(공급사 관리)", count: 1 });
    // 미리 보기는 아무것도 지우지 않음
    expect(await count("SELECT count(*) AS n FROM suppliers WHERE id = 'sup-bro'")).toBe(1);

    const wrong = await call(admin, "/api/catalog/admin/suppliers/sup-bro/purge", "POST", { confirmName: "브로" });
    expect(wrong.status).toBe(400);
    expect((await json<unknown>(wrong)).error?.message).toContain("공급사 이름이 달라요");
    const empty = await call(admin, "/api/catalog/admin/suppliers/sup-bro/purge", "POST", {});
    expect(empty.status).toBe(400);

    const done = await call(admin, "/api/catalog/admin/suppliers/sup-bro/purge", "POST", { confirmName: " 브로 식당 " });
    expect(done.status).toBe(200);
    expect((await json<{ purge: PurgeView }>(done)).data.purge.total).toBe(19);

    // 브로식당 기록은 모두 없음
    expect(await count("SELECT count(*) AS n FROM suppliers WHERE id = 'sup-bro'")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM supplier_accounts WHERE supplierId = 'sup-bro'")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM user WHERE username = 'brosik'")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM supplier_settlements WHERE supplierName = ?", [BRO])).toBe(0);
    expect(await count("SELECT count(*) AS n FROM baljuora_sync_store WHERE key LIKE ?", [`%|${BRO}`])).toBe(0);
    expect(await count("SELECT count(*) AS n FROM tax_invoice_records WHERE side = 'purchase' AND partnerName = ?", [BRO])).toBe(0);
    expect(await count("SELECT count(*) AS n FROM settlement_mail_history WHERE supplierName = ?", [BRO])).toBe(0);
    expect(await count("SELECT count(*) AS n FROM supplier_requests WHERE supplierId = 'sup-bro'")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM supplier_profile_changes WHERE supplierId = 'sup-bro'")).toBe(0);
    expect(await count("SELECT count(*) AS n FROM supplier_sales WHERE supplierName = ?", [BRO])).toBe(0);
    expect(await count("SELECT count(*) AS n FROM baljuora_supplier_ledger WHERE supplierKey = '브로식당'")).toBe(0);
    expect(Object.keys(await storeValue<Record<string, unknown>>("supplier_settlement_settings") ?? {})).toEqual(["sup-n"]);
    expect(Object.keys(await storeValue<Record<string, unknown>>("supplier_bank_accounts") ?? {})).toEqual(["sup-n"]);
    expect(Object.keys(await storeValue<Record<string, unknown>>("partner_supplier_links") ?? {})).toEqual(["req-n"]);
    const mailLog = await storeValue<{ entries: Record<string, unknown>; runs: unknown[] }>("settlement_mail_log");
    expect(Object.keys(mailLog?.entries ?? {})).toEqual([`${NEIGHBOR}|${WEEK_KEY}`]);
    expect(mailLog?.runs).toHaveLength(1);
    const coverage = await storeValue<{ suppliers: Record<string, unknown>; complete: boolean }>("supplier_ledger_coverage");
    expect(Object.keys(coverage?.suppliers ?? {})).toEqual(["bj-n"]);
    expect(coverage?.complete).toBe(true);

    // 이웃농장 기록 · 판매 줄 · 상품 · 같은 이름 매출처 세금계산서는 그대로
    expect(await count("SELECT count(*) AS n FROM suppliers WHERE id = 'sup-n'")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM supplier_settlements WHERE supplierName = ?", [NEIGHBOR])).toBe(1);
    expect(await count("SELECT count(*) AS n FROM baljuora_sync_store WHERE key LIKE ?", [`%|${NEIGHBOR}`])).toBe(4);
    expect(await count("SELECT count(*) AS n FROM tax_invoice_records WHERE id IN ('tx-n', 'tx-seller-bro')")).toBe(2);
    expect(await count("SELECT count(*) AS n FROM settlement_mail_history WHERE supplierName = ?", [NEIGHBOR])).toBe(1);
    expect(await count("SELECT count(*) AS n FROM baljuora_supplier_ledger WHERE id = 'lg-n'")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM baljuora_sales_lines WHERE supplierName = ?", [BRO])).toBe(2);
    expect(await count("SELECT count(*) AS n FROM products WHERE id = 'pp-bro' AND supplierName = ?", [BRO])).toBe(1);

    // 정산 표 · 오늘 지급할 것에 다시 나오지 않음(판매 줄은 남아 있어도)
    expect(await weeklyNames(admin)).toEqual([NEIGHBOR]);
    const due = await json<{ items: { supplierName: string }[] }>(await call(admin, "/api/baljuora/admin/settlements/due"));
    expect(due.data.items.some((item) => item.supplierName === BRO)).toBe(false);
    // 공급사 관리 목록: 지운 공급사는 없고, 영구 삭제한 이름 줄(deletedSuppliers)도 2026-12-25부터 목록 응답에 넣지 않음('삭제된 공급사' 탭에서 따로)
    const list = await json<{ suppliers: { name: string }[]; deletedSuppliers?: unknown }>(await call(admin, "/api/catalog/admin/suppliers"));
    expect(list.data.suppliers.some((item) => item.name === BRO)).toBe(false);
    expect(list.data.deletedSuppliers).toBeUndefined();
    // 공급사 관리 > '삭제된 공급사' 탭: 이름 · 지운 때 · 지운 사람 · 지운 기록(지우기 창과 같은 순서·이름 · 합계 19건)
    const rows = await deletedTab(admin);
    expect(rows.map((row) => row.name)).toEqual([BRO]);
    expect(rows[0].total).toBe(19);
    expect(rows[0].by).toBeTruthy();
    expect(Number.isNaN(Date.parse(rows[0].deletedAt))).toBe(false);
    expect(rows[0].items.map((item) => item.key)).toEqual(purge.PURGE_ITEMS.map(([key]) => key));
    expect(rows[0].items[0]).toEqual({ key: "supplier", label: "공급사 정보(공급사 관리)", count: 1 });
    expect(rows[0].items.find((item) => item.key === "feeInvoices")).toEqual({ key: "feeInvoices", label: "판매 수수료 세금계산서 발행 기록", count: 2 });
  });

  it("주문 동기화·매입처관리대장이 지운 공급사를 다시 만들지 않고, 같은 이름으로 직접 다시 등록하면 다시 보입니다", async () => {
    const admin = await adminToken();
    await seed(admin);
    await purge.purgeSupplier({ supplierId: "sup-bro" }, "테스트");
    // 발주오라 매입처 목록·주문 줄에 이름이 남아 있어도 다시 등록하지 않음(띄어쓰기·(주)가 달라도)
    const ingested = await sales.ingestBaljuoraSuppliers([{ id: "bj-bro", name: "(주)브로 식당" }, { id: "bj-new", name: "새농장" }], "테스트");
    expect(ingested.added).toEqual(["새농장"]);
    expect(await count("SELECT count(*) AS n FROM suppliers WHERE name LIKE '%브로%'")).toBe(0);
    // 매입처관리대장도 받지 않음
    const ledgerResult = await ledger.ingestSupplierLedger("job-1", [
      { supplierId: "bj-bro", name: BRO, from: WEEK, to: "2026-11-22", complete: true, items: [{ date: "2026-11-17", type: "발주", purchase: 12000 }] },
      { supplierId: "bj-n", name: NEIGHBOR, from: WEEK, to: "2026-11-22", complete: true, items: [{ date: "2026-11-17", type: "발주", purchase: 5000 }] }
    ]);
    expect(ledgerResult).toMatchObject({ saved: 1, skipped: 1 });
    expect(await count("SELECT count(*) AS n FROM baljuora_supplier_ledger WHERE supplierKey = '브로식당'")).toBe(0);

    // 공급사 관리에서 같은 이름으로 다시 등록 → 영구 삭제 목록에서 빠지고 정산 표에 다시 보임(남아 있던 판매 줄)
    const created = await call(admin, "/api/catalog/admin/suppliers", "POST", { name: BRO });
    expect(created.status).toBe(201);
    expect(await deleted.readDeletedSuppliers()).toEqual([]);
    expect(await deletedTab(admin)).toEqual([]);
    expect(await weeklyNames(admin)).toEqual([NEIGHBOR, BRO].sort());
  });

  it("'삭제된 공급사' 탭은 최근에 지운 것부터(같은 때면 나중에 적힌 것 먼저) · 지운 기록은 0건·모르는 칸을 빼고 셉니다", async () => {
    const admin = await adminToken();
    await seed(admin);
    // 실제로 두 곳을 지우면 나중에 지운 곳이 위, 지운 사람 그대로
    await purge.purgeSupplier({ supplierId: "sup-bro" }, "테스트 관리자");
    await purge.purgeSupplier({ supplierId: "sup-n" }, null);
    const two = await deletedTab(admin);
    expect(two.map((row) => [row.name, row.by])).toEqual([[NEIGHBOR, null], [BRO, "테스트 관리자"]]);
    expect(two.every((row) => row.total === row.items.reduce((sum, item) => sum + item.count, 0) && row.items.every((item) => item.count > 0))).toBe(true);

    // 저장된 목록 그대로 읽기(지운 순서대로 저장 · 같은 때 · 0건 · 모르는 칸 · 기록 없는 이름)
    await putStore("deleted_suppliers", { items: [
      { name: "가농장", key: "가농장", supplierId: null, deletedAt: "2026-12-01T00:00:00.000Z", by: null, counts: { supplier: 1, mailLog: 0, oldThing: 5 } },
      { name: "나농장", key: "나농장", supplierId: "sup-x", deletedAt: "2026-12-10T00:00:00.000Z", by: "운영 배포(관리자 요청)", counts: { paid: 2, supplier: 1 } },
      { name: "다농장", key: "다농장", supplierId: null, deletedAt: "2026-12-10T00:00:00.000Z", by: null, counts: {} }
    ] });
    const stored = await deletedTab(admin);
    expect(stored.map((row) => row.name)).toEqual(["다농장", "나농장", "가농장"]);
    expect(stored[0]).toEqual({ name: "다농장", deletedAt: "2026-12-10T00:00:00.000Z", by: null, total: 0, items: [] });
    expect(stored[1].items).toEqual([{ key: "supplier", label: "공급사 정보(공급사 관리)", count: 1 }, { key: "paid", label: "입금 기록", count: 2 }]);
    expect(stored[1].total).toBe(3);
    expect(stored[2]).toMatchObject({ total: 1, items: [{ key: "supplier", label: "공급사 정보(공급사 관리)", count: 1 }] });
    // 읽기만 — 저장된 목록은 그대로(지운 순서)
    expect((await deleted.readDeletedSuppliers()).map((item) => item.name)).toEqual(["가농장", "나농장", "다농장"]);
  });

  it("운영 배포 때 1회 작업은 이름으로 지우고(공급사 줄이 없어도 남은 기록까지), 다시 돌려도 남은 것이 없습니다", async () => {
    const admin = await adminToken();
    await seed(admin);
    // 공급사 줄을 먼저 지운 경우(남은 정산 기록·입금 기록만 있음)
    await executeSql("DELETE FROM supplier_accounts WHERE supplierId = 'sup-bro'");
    await executeSql("DELETE FROM suppliers WHERE id = 'sup-bro'");
    const first = await purge.runSupplierPurgeTask(BRO);
    expect(first).toMatchObject({ name: BRO, suppliers: 0 });
    expect(first.counts).toMatchObject({ settlementRecords: 1, paid: 1, statements: 1, feeInvoices: 2, mailHistory: 1, ledgerLines: 1 });
    expect(first.counts.supplier).toBeUndefined();
    expect(first.keep).toEqual({ salesLines: 2, products: 1 });
    expect(await count("SELECT count(*) AS n FROM baljuora_sync_store WHERE key LIKE ?", [`%|${BRO}`])).toBe(0);
    const second = await purge.runSupplierPurgeTask(BRO);
    expect(second.total).toBe(0);
    expect((await deleted.readDeletedSuppliers()).map((item) => item.name)).toEqual([BRO]);
    expect(await weeklyNames(admin)).toEqual([NEIGHBOR]);
  });

  it("없는 공급사는 404, 로그인 없이는 쓸 수 없습니다", async () => {
    const admin = await adminToken();
    const missing = await call(admin, "/api/catalog/admin/suppliers/no-such/purge");
    expect(missing.status).toBe(404);
    const anonymousGet = await app.fetch(new Request("http://localhost/api/catalog/admin/suppliers/sup-bro/purge"));
    expect(anonymousGet.status).toBe(401);
    const anonymousPost = await app.fetch(new Request("http://localhost/api/catalog/admin/suppliers/sup-bro/purge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmName: BRO }) }));
    expect(anonymousPost.status).toBe(401);
    const anonymousDeleted = await app.fetch(new Request("http://localhost/api/catalog/admin/suppliers/deleted"));
    expect(anonymousDeleted.status).toBe(401);
  });
});
