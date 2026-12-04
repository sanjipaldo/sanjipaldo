// 공급사 정산서 = 발주오라 매입처관리대장 · DB센터 정산서 수정(2026-12-04 관리자 요청 "정산서를 공급사한테 발급할 때 발주오라 데이터와
// 똑같이 맞춰서 — 안 맞을 수 있으니 DB센터에서도 정산서를 수정할 수 있게", migration 043).
// 공급사·상품 이름은 가짜이고 주문자·받는 사람 정보는 없습니다.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "supplier-ledger-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const ledger = await import("../services/baljuora-supplier-ledger");

const SUPPLIER = "장부맞춤상회(테스트)";
// 발주오라 매입처 이름은 띄어쓰기·(주)가 달라도 같은 매입처로 봄
const BALJUORA_NAME = "(주) 장부맞춤상회(테스트)";
const UNIT_COST = 10000;
const SHIP = 3000;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T03:00:00.000Z"));
  await applyMigrations();
});

afterAll(() => {
  vi.useRealTimers();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM supplier_settlements");
  await executeSql("DELETE FROM supplier_accounts");
  await executeSql("DELETE FROM baljuora_supplier_ledger");
  await executeSql("DELETE FROM baljuora_sync_jobs");
  await executeSql("DELETE FROM baljuora_sync_store");
  await executeSql("DELETE FROM suppliers WHERE id = 'sup-ledger'");
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-ledger', ?, 1)", [SUPPLIER]);
  ledger.resetSupplierLedgerReadyForTest();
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

async function setWeeklyWholesale(token: string) {
  const res = await fetchWithAuth(app, token, "/api/catalog/admin/suppliers/sup-ledger/settlement", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "wholesale", cycle: "weekly" }) });
  expect(res.status).toBe(200);
}

const kst = (value: string) => new Date(`${value.replace(" ", "T")}:00+09:00`).toISOString();

async function saleLine(id: string, purchased: string, quantity: number) {
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, orderedAt, status, productName, supplierName, sellerName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee, csJson, purchasedAt) VALUES (?, ?, ?, ?, 'delivered', ?, ?, '테스트셀러', ?, ?, 12000, ?, ?, ?, ?, '[]', ?)",
    [id, `o-${id}`, purchased.slice(0, 10), kst(purchased), `상품 ${id}`, SUPPLIER, quantity, quantity, UNIT_COST, 12000 * quantity, SHIP, SHIP, kst(purchased)]
  );
}

// 11.9 주(월~일, 일반 도매): 11.9 2개(20,000 + 배송비 3,000) · 11.11 1개(10,000 + 3,000) = DB센터 36,000원
async function seedWeek() {
  await saleLine("a1", "2026-11-09 10:30", 2);
  await saleLine("a2", "2026-11-11 09:10", 1);
}

// 발주오라 매입처관리대장(11.2~11.15): 11.9 발주 23,000(같음) · 11.11 발주 14,500(1,500 많음) · 11.12 지급(매입 아님) ·
// 11.13 반품 2,000(양수로 와도 마이너스) · 읽은 기간 밖 11.20 줄은 버림 → 11.9 주 발주오라 매입 35,500원
const LEDGER_ITEMS = [
  { date: "2026-11-09", type: "발주", purchase: 23000, payment: 0, balance: 23000, code: "P-1109" },
  { date: "2026-11-11", type: "발주", purchase: "14,500", payment: 0, balance: 37500, code: "P-1111" },
  { date: "20261112", type: "지급", purchase: 0, payment: 30000, balance: 7500, code: "Y-1112" },
  { date: "2026-11-13", type: "반품", purchase: 2000, payment: 0, balance: 5500, code: "R-1113" },
  { date: "2026-11-20", type: "발주", purchase: 99000, payment: 0, balance: 104500, code: "P-1120" }
];

function ledgerBatch(overrides: Record<string, unknown> = {}) {
  return { supplierId: "bj-sup-1", name: BALJUORA_NAME, from: "2026-11-02", to: "2026-11-15", complete: true, underlyingBond: 5500, items: LEDGER_ITEMS, ...overrides };
}

type Row = { supplierName: string; goodsAmount: number; shippingFee: number; payoutAmount: number; ledgerMatch?: any };
function rowOf(data: { rows: Row[] }) {
  return data.rows.find((row) => row.supplierName === SUPPLIER);
}

describe("정산서 = 발주오라 매입처관리대장 · 정산서 수정", () => {
  it("공용 규칙: 줄 종류·부호 · 기간 맞춤 판단", () => {
    expect(ledger.supplierLedgerKind("발주", 1000, 0)).toBe("purchase");
    expect(ledger.supplierLedgerKind("반품 입고", 1000, 0)).toBe("return");
    expect(ledger.supplierLedgerKind("교환", 1000, 0)).toBe("return");
    expect(ledger.supplierLedgerKind("발주취소", -1000, 0)).toBe("cancel");
    expect(ledger.supplierLedgerKind("지급", 0, 5000)).toBe("payment");
    expect(ledger.supplierLedgerKind("매입전표", 500, 0)).toBe("voucher");
    expect(ledger.supplierLedgerKind("기초이월", 0, 0)).toBe("other");
    expect(ledger.supplierLedgerKind("", 0, 3000)).toBe("payment");
    expect(ledger.supplierLedgerKind("", -100, 0)).toBe("cancel");
    expect(ledger.supplierLedgerAmount("return", 2000)).toBe(-2000);
    expect(ledger.supplierLedgerAmount("cancel", -2000)).toBe(-2000);
    expect(ledger.supplierLedgerAmount("voucher", -300)).toBe(-300);
    const coverage = { at: null, jobId: null, from: null, to: null, complete: true, error: null, listed: 1, suppliers: {
      a: { name: BALJUORA_NAME, key: "장부맞춤상회테스트", from: "2026-11-02", to: "2026-11-15", complete: true, count: 4, undated: 0, purchase: 0, payment: 0, underlyingBond: null, at: "" }
    } };
    expect(ledger.coverageFor(coverage, SUPPLIER, "2026-11-09", "2026-11-15")).toBe("full");
    expect(ledger.coverageFor(coverage, SUPPLIER, "2026-11-09", "2026-11-22")).toBe("partial");
    expect(ledger.coverageFor(coverage, SUPPLIER, "2026-11-16", "2026-11-22")).toBe("none");
    expect(ledger.coverageFor(coverage, "다른 공급사", "2026-11-09", "2026-11-15")).toBe("none");
    expect(ledger.coverageFor({ ...coverage, suppliers: { a: { ...coverage.suppliers.a, undated: 1 } } }, SUPPLIER, "2026-11-09", "2026-11-15")).toBe("undated");
  });

  it("주문 동기화(책갈피 1.19.0)가 보낸 매입처관리대장으로 정산서를 발주오라 매입과 같게 → 'DB센터 계산 그대로'면 원래 금액", async () => {
    const admin = await adminToken();
    await setWeeklyWholesale(admin);
    await seedWeek();

    // 읽기 전: DB센터 계산 그대로(맞춤 없음)
    const before = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    expect(before.status).toBe(200);
    expect(before.data.ledgerMode).toBe("baljuora");
    expect(rowOf(before.data)).toMatchObject({ goodsAmount: 30000, shippingFee: 6000, payoutAmount: 36000 });
    expect(rowOf(before.data)!.ledgerMatch).toMatchObject({ coverage: "none", baljuoraPurchase: null, autoAdjust: 0, doogoPayout: 36000 });

    // 주문 동기화 작업: 계획에 매입처관리대장 단계(정산 시작일 11.1부터 · 이 기간 판매 줄 매입처 이름)
    const created = await call<{ code: string; job: { id: string } }>(admin, "/admin/jobs", "POST", { type: "sales", months: 2 });
    expect(created.data.code).toBeTruthy();
    const start = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
    expect(start.status).toBe(200);
    const plan = (await start.json()) as { data: { plan: { type: string; supplierLedger: { start: string; end: string; names: string[] } | null } } };
    expect(plan.data.plan).toMatchObject({ type: "sales", supplierLedger: { start: "2026-11-01", names: [SUPPLIER] } });
    const runner = async (body: Record<string, unknown>) => {
      const res = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}/results`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://console.baljuora.com" }, body: JSON.stringify(body) }));
      expect(res.status).toBe(200);
    };
    // 끝까지 못 읽은 매입처는 저장하지 않음 · 끝까지 읽은 매입처만
    await runner({ final: false, supplierLedger: [ledgerBatch({ supplierId: "bj-sup-2", name: "다른매입처(테스트)", complete: false, items: [{ date: "2026-11-09", type: "발주", purchase: 1 }] }), ledgerBatch()] });
    await runner({ final: false, supplierLedgerDone: { complete: true, error: null, from: "2026-11-01", to: "2026-12-04", list: [{ id: "bj-sup-1" }, { id: "bj-sup-2" }] } });
    // 판매 줄은 위에서 넣어 둔 것을 씀 — 끝까지 읽었다고(complete: true) 보내면 기간 안의 다른 줄을 지우므로 여기서는 false
    await runner({ final: true, salesDone: { complete: false } });
    const job = await call<{ job: { summary: { supplierLedger?: unknown } } }>(admin, `/admin/jobs/${created.data.job.id}`);
    expect(job.data.job.summary.supplierLedger).toMatchObject({ saved: 1, items: 4, skipped: 1, done: true, complete: true });

    // 기간 밖 줄은 버리고, 날짜 '20261112'도 읽음 · 반품은 마이너스
    const rows = (await executeSql("SELECT entryDate, kind, purchaseAmount, paymentAmount FROM baljuora_supplier_ledger ORDER BY position")).rows;
    expect(rows.map((row) => [row.entryDate, row.kind, row.purchaseAmount, row.paymentAmount])).toEqual([
      ["2026-11-09", "purchase", 23000, 0],
      ["2026-11-11", "purchase", 14500, 0],
      ["2026-11-12", "payment", 0, 30000],
      ["2026-11-13", "return", -2000, 0]
    ]);
    const state = await call<any>(admin, "/admin/settlements/ledger");
    expect(state.data).toMatchObject({ mode: "baljuora", ready: true, complete: true, listed: 2, suppliers: 1, matched: 1, undated: 0 });

    // 정산서 = 발주오라 매입 35,500원(11.11 +1,500 · 11.13 −2,000 '정산 조정')
    const after = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    const row = rowOf(after.data)!;
    expect(row.payoutAmount).toBe(35500);
    expect([row.goodsAmount, row.shippingFee]).toEqual([29500, 6000]);
    expect(row.ledgerMatch).toMatchObject({ mode: "baljuora", coverage: "full", baljuoraPurchase: 35500, doogoPayout: 36000, autoAdjust: -500, manualGoods: 0, adjust: null });

    // 거래명세서: 판매 줄 + 정산 조정 줄 · 줄 합계 = 정산 금액
    const invoice = await call<any>(admin, `/admin/settlements/invoice?kind=weekly&period=2026-11-09&supplier=${encodeURIComponent(SUPPLIER)}`);
    expect(invoice.status).toBe(200);
    expect(invoice.data.settlement).toMatchObject({ payoutAmount: 35500, matches: true });
    const adjustLines = invoice.data.lines.filter((line: any) => line.kind === "adjust");
    expect(adjustLines.map((line: any) => [line.date, line.productName, line.amount, line.unitPrice, line.quantity])).toEqual([
      ["2026-11-11", "정산 조정", 1500, null, 0],
      ["2026-11-13", "정산 조정", -2000, null, 0]
    ]);
    expect(invoice.data.lines.reduce((sum: number, line: any) => sum + line.total, 0)).toBe(35500);

    // 'DB센터 계산 그대로'로 바꾸면 맞춤 없이 36,000원 · 다시 켜면 35,500원
    const doogo = await call<any>(admin, "/admin/settlements/ledger", "PUT", { mode: "doogo" });
    expect(doogo.data.mode).toBe("doogo");
    const plain = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    expect(plain.data.ledgerMode).toBe("doogo");
    expect(rowOf(plain.data)).toMatchObject({ payoutAmount: 36000, ledgerMatch: { mode: "doogo", autoAdjust: 0, baljuoraPurchase: 35500 } });
    expect((await call<any>(admin, "/admin/settlements/ledger", "PUT", { mode: "nope" })).status).toBe(400);
    await call<any>(admin, "/admin/settlements/ledger", "PUT", { mode: "baljuora" });
    expect(rowOf((await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09")).data)!.payoutAmount).toBe(35500);
  });

  it("다음 동기화가 같은 매입처 같은 기간을 다시 읽으면 그 기간 줄만 바꾸고, 이어지는 기간은 합쳐 둠", async () => {
    const admin = await adminToken();
    await setWeeklyWholesale(admin);
    await seedWeek();
    expect(await ledger.ingestSupplierLedger("job-1", [ledgerBatch()])).toMatchObject({ saved: 1, items: 4, skipped: 0 });
    // 같은 기간을 다시: 11.11 발주가 13,000원으로(발주오라에서 고침) → 줄을 바꿔 씀(겹치지 않음)
    const fixed = LEDGER_ITEMS.map((item) => item.code === "P-1111" ? { ...item, purchase: 13000 } : item);
    expect(await ledger.ingestSupplierLedger("job-2", [ledgerBatch({ items: fixed })])).toMatchObject({ saved: 1, items: 4 });
    expect((await executeSql("SELECT COUNT(*) AS count FROM baljuora_supplier_ledger")).rows[0].count).toBe(4);
    // 다음 기간(11.16~11.22)은 앞 기간과 이어서 읽은 범위 하나로
    await ledger.ingestSupplierLedger("job-3", [ledgerBatch({ from: "2026-11-16", to: "2026-11-22", items: [{ date: "2026-11-17", type: "발주", purchase: 5000 }] })]);
    const coverage = await ledger.readSupplierLedgerCoverage();
    expect(coverage.suppliers["bj-sup-1"]).toMatchObject({ from: "2026-11-02", to: "2026-11-22", complete: true });
    // 11.9 주 = 23,000 + 13,000 − 2,000 = 34,000원
    const week = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    expect(rowOf(week.data)).toMatchObject({ payoutAmount: 34000, ledgerMatch: { baljuoraPurchase: 34000, autoAdjust: -2000 } });
    // 11.16 주: DB센터 판매 없음, 발주오라 5,000원 → 정산서 5,000원(공급사 줄이 생김)
    const next = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-16");
    expect(rowOf(next.data)).toMatchObject({ payoutAmount: 5000, ledgerMatch: { baljuoraPurchase: 5000, doogoPayout: 0, autoAdjust: 5000 } });
  });

  it("날짜를 모르는 줄이 있으면 날짜별로 맞추지 않고(정산서 수정으로) '장부 날짜 확인 필요'", async () => {
    const admin = await adminToken();
    await setWeeklyWholesale(admin);
    await seedWeek();
    await ledger.ingestSupplierLedger("job-1", [ledgerBatch({ items: [...LEDGER_ITEMS, { date: "", type: "발주", purchase: 700 }] })]);
    const week = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    expect(rowOf(week.data)).toMatchObject({ payoutAmount: 36000, ledgerMatch: { coverage: "undated", baljuoraPurchase: null, autoAdjust: 0 } });
    expect((await call<any>(admin, "/admin/settlements/ledger")).data).toMatchObject({ matched: 0, undated: 1 });
  });

  it("정산서 수정: 이유 없이 고치면 400 · 고친 금액이 정산서·거래명세서·공급사 센터에 '정산 조정(수정)'으로 · 되돌리기", async () => {
    const admin = await adminToken();
    await setWeeklyWholesale(admin);
    await seedWeek();
    await ledger.ingestSupplierLedger("job-1", [ledgerBatch()]);
    const query = `kind=weekly&period=2026-11-09&supplier=${encodeURIComponent(SUPPLIER)}`;

    const view = await call<any>(admin, `/admin/settlements/adjust?${query}`);
    expect(view.status).toBe(200);
    expect(view.data).toMatchObject({
      recordKey: "w:2026-11-09",
      supplierName: SUPPLIER,
      type: "wholesale",
      cycle: "weekly",
      start: "2026-11-09",
      end: "2026-11-15",
      status: "pending",
      current: { goods: 29500, shipping: 6000, payout: 35500 },
      doogo: { goods: 30000, shipping: 6000 },
      autoAdjust: -500,
      manualGoods: 0,
      baljuora: { ready: true, mode: "baljuora", coverage: "full", purchase: 35500, sums: { purchase: 37500, return: -2000, payment: 30000 } },
      adjust: null
    });
    expect(view.data.baljuora.lines.map((line: any) => line.kind)).toEqual(["purchase", "purchase", "payment", "return"]);
    expect((await call<any>(admin, "/admin/settlements/adjust?kind=weekly&period=2026-11-09")).status).toBe(400);
    expect((await call<any>(admin, "/admin/settlements/adjust?kind=weekly&period=2026-10-19&supplier=" + encodeURIComponent(SUPPLIER))).status).toBe(400);

    // 이유 없이 금액을 바꾸면 400, 금액이 빠지면 400
    const noReason = await call<any>(admin, "/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, goodsAmount: 30000, shippingFee: 5000, reason: " " });
    expect(noReason.status).toBe(400);
    expect(noReason.error?.message).toContain("이유");
    expect((await call<any>(admin, "/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, goodsAmount: 30000 })).status).toBe(400);
    // 금액이 그대로면 이유 없이도 저장(바꾼 것 없음)
    const same = await call<any>(admin, "/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, goodsAmount: 29500, shippingFee: 6000 });
    expect(same.status).toBe(200);
    expect(same.data.adjust).toBeNull();

    // 물품 대금 30,000 · 배송비 5,000으로 고침 → 정산서 35,000원
    const saved = await call<any>(admin, "/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, goodsAmount: 30000, shippingFee: 5000, reason: "공급사와 통화 — 11.13 반품 회수 안 됨, 배송비 1건 무료" });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ current: { goods: 30000, shipping: 5000, payout: 35000 }, manualGoods: 500, manualShipping: -1000, autoAdjust: -500 });
    expect(saved.data.adjust).toMatchObject({ goodsDelta: 500, shippingDelta: -1000, base: { goods: 29500, shipping: 6000, payout: 35500 }, target: { goods: 30000, shipping: 5000 }, baseChanged: false });
    expect(saved.data.adjust.history).toHaveLength(1);
    const list = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    expect(rowOf(list.data)).toMatchObject({ goodsAmount: 30000, shippingFee: 5000, payoutAmount: 35000, ledgerMatch: { autoAdjust: -500, manualGoods: 500, manualShipping: -1000, adjust: { basePayout: 35500, baseChanged: false } } });

    // 거래명세서: 마지막 날(11.15)에 '정산 조정(수정)' 줄 · 합계 = 정산 금액
    const invoice = await call<any>(admin, `/admin/settlements/invoice?${query}`);
    expect(invoice.data.settlement).toMatchObject({ payoutAmount: 35000, matches: true });
    const manual = invoice.data.lines.find((line: any) => line.kind === "adjust" && line.productName === "정산 조정(수정)");
    expect(manual).toMatchObject({ date: "2026-11-15", amount: 500, shippingFee: -1000, total: -500 });
    // 관리자가 적은 이유는 공급사에게 보이지 않음
    expect(JSON.stringify(invoice.data)).not.toContain("통화");

    // 공급사 센터: 그날 세부내역에 조정 줄(adjust) · 이유·'발주오라' 글자 없음
    const account = await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-ledger/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "ledgersup", password: "ledgersup" }) });
    expect(account.status).toBe(201);
    const signIn = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ username: "ledgersup", password: "ledgersup" }) }));
    const supplierToken = signIn.headers.get("set-auth-token")!;
    expect(supplierToken).toBeTruthy();
    const dayRes = await fetchWithAuth(app, supplierToken, "/api/supplier/sales/day?date=2026-11-15");
    expect(dayRes.status).toBe(200);
    const dayText = await dayRes.clone().text();
    const day = (await dayRes.json()) as { data: { lines: Array<Record<string, unknown>>; totals: { payoutAmount: number } } };
    expect(day.data.lines).toEqual([expect.objectContaining({ productName: "정산 조정(수정)", adjust: true, netAmount: 500, shippingFee: -1000, costMissing: false })]);
    expect(day.data.totals.payoutAmount).toBe(-500);
    for (const hidden of ["통화", "발주오라", "baljuora"]) expect(dayText).not.toContain(hidden);
    const autoDay = (await (await fetchWithAuth(app, supplierToken, "/api/supplier/sales/day?date=2026-11-13")).json()) as { data: { lines: Array<Record<string, unknown>> } };
    expect(autoDay.data.lines).toEqual([expect.objectContaining({ productName: "정산 조정", adjust: true, netAmount: -2000 })]);
    // 공급사 판매 순위에는 조정 줄이 없음
    const month = await (await fetchWithAuth(app, supplierToken, "/api/supplier/sales?month=2026-11")).text();
    expect(month).not.toContain("정산 조정");

    // 판매 줄이 나중에 늘어도 발주오라 장부는 그대로라 맞춤이 그만큼 빠지고(−13,500) 정산서는 그대로 35,000원
    await saleLine("a3", "2026-11-10 11:00", 1);
    const changed = await call<any>(admin, `/admin/settlements/adjust?${query}`);
    expect(changed.data).toMatchObject({ autoAdjust: -13500, doogo: { goods: 40000, shipping: 9000 }, current: { payout: 35000 } });
    expect(changed.data.adjust.baseChanged).toBe(false);

    // 되돌리기: 고친 금액을 지우고 발주오라 맞춤 금액(35,500원)으로
    const reset = await call<any>(admin, "/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, reset: true });
    expect(reset.status).toBe(200);
    expect(reset.data).toMatchObject({ adjust: null, manualGoods: 0, manualShipping: 0, current: { payout: 35500 } });
    expect((await executeSql("SELECT COUNT(*) AS count FROM baljuora_sync_store WHERE key LIKE 'supplier_adjust:%'")).rows[0].count).toBe(0);
  });

  it("발주오라 장부를 읽지 않은 공급사도 정산서를 고칠 수 있음(DB센터 계산 기준)", async () => {
    const admin = await adminToken();
    await setWeeklyWholesale(admin);
    await seedWeek();
    const saved = await call<any>(admin, "/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, goodsAmount: 31000, shippingFee: 6000, reason: "발주오라 매입처관리대장 11월 2주 금액" });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ current: { payout: 37000 }, autoAdjust: 0, manualGoods: 1000, baljuora: { coverage: "none", purchase: null } });
    expect(rowOf((await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09")).data)!.payoutAmount).toBe(37000);
    // 고친 뒤 판매 줄이 바뀌면 고친 금액(+1,000)은 그대로 더해지고 '고친 뒤 판매 금액이 바뀌었어요'
    await saleLine("a3", "2026-11-10 11:00", 1);
    const changed = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
    expect(rowOf(changed.data)).toMatchObject({ payoutAmount: 50000, ledgerMatch: { manualGoods: 1000, adjust: { basePayout: 36000, baseChanged: true } } });
  });

  it("로그인 없으면 401 · 일반 계정 403", async () => {
    const paths: Array<[string, string, unknown?]> = [
      ["/api/baljuora/admin/settlements/ledger", "GET"],
      ["/api/baljuora/admin/settlements/ledger", "PUT", { mode: "doogo" }],
      ["/api/baljuora/admin/settlements/adjust?kind=weekly&period=2026-11-09&supplier=x", "GET"],
      ["/api/baljuora/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: "x", reset: true }]
    ];
    const user = await signUpAndGetToken(app);
    for (const [path, method, body] of paths) {
      const init = body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
      expect((await app.fetch(new Request(`http://localhost${path}`, init))).status).toBe(401);
      expect((await fetchWithAuth(app, user.token, path, init)).status).toBe(403);
    }
  });

  it("043 표가 없는 DB(운영 DB를 쓰는 미리보기): 정산은 DB센터 계산 그대로 · 장부는 저장하지 않음 · 정산서 수정은 됨", async () => {
    const admin = await adminToken();
    await setWeeklyWholesale(admin);
    await seedWeek();
    await executeSql("DROP TABLE baljuora_supplier_ledger");
    ledger.resetSupplierLedgerReadyForTest();
    try {
      expect(await ledger.ingestSupplierLedger("job-1", [ledgerBatch()])).toMatchObject({ saved: 0, skipped: 1 });
      expect((await call<any>(admin, "/admin/settlements/ledger")).data).toMatchObject({ ready: false, suppliers: 0 });
      const week = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-09");
      expect(week.status).toBe(200);
      expect(rowOf(week.data)).toMatchObject({ payoutAmount: 36000, ledgerMatch: { autoAdjust: 0, baljuoraPurchase: null } });
      const view = await call<any>(admin, `/admin/settlements/adjust?kind=weekly&period=2026-11-09&supplier=${encodeURIComponent(SUPPLIER)}`);
      expect(view.status).toBe(200);
      expect(view.data.baljuora).toMatchObject({ ready: false, lines: [] });
      const saved = await call<any>(admin, "/admin/settlements/adjust", "PUT", { kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, goodsAmount: 29000, shippingFee: 6000, reason: "운영 배포 전 수정" });
      expect(saved.data.current.payout).toBe(35000);
      // 주문 동기화 계획에 매입처관리대장 단계가 없음
      const created = await call<{ code: string }>(admin, "/admin/jobs", "POST", { type: "sales", months: 2 });
      const start = await app.fetch(new Request(`http://localhost/api/baljuora/runner/${created.data.code}`, { headers: { origin: "https://console.baljuora.com" } }));
      const plan = (await start.json()) as { data: { plan: { type: string; supplierLedger?: unknown } } };
      expect(plan.data.plan.type).toBe("sales");
      expect(plan.data.plan.supplierLedger ?? null).toBeNull();
    } finally {
      const migration = readFileSync(join(import.meta.dirname, "../migrations/043_baljuora_supplier_ledger.sql"), "utf8");
      for (const statement of migration.replace(/--.*$/gm, "").split(";").map((part) => part.trim()).filter(Boolean)) await executeSql(statement);
      ledger.resetSupplierLedgerReadyForTest();
    }
  });
});
