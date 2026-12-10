// 정산서 발급(2026-12-07 관리자 요청 — '정산서 수정' 창에서 판매 날짜를 직접 정해 정산서를 최종 발급 → 메일 → 판매 수수료 세금계산서).
// 날짜 주인 규칙: 정산서가 덮은 날 → 그 정산, 정산서가 빠뜨린 날 → 다음 정산(같은 날이 두 번 들어가거나 빠지지 않음).
// 실제 메일은 보내지 않습니다(가짜 SMTP 서버).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { statementOwnership } from "@repo/shared/supplier-statement";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "supplier-statement-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { startFakeSmtp } = await import("../_test/fake-smtp");
const sales = await import("../services/baljuora-sales");

const NEIGHBOR = "이웃농장(테스트)";
const MAIL_ENV = ["RESEND_API_KEY", "MAIL_FROM", "MAIL_NOTIFY_TO", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  savedEnv = Object.fromEntries(MAIL_ENV.map((key) => [key, process.env[key]]));
  for (const key of MAIL_ENV) delete process.env[key];
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM supplier_settlements");
  await executeSql("DELETE FROM tax_invoice_records");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'supplier_bank_accounts', 'settlement_mail_log', 'settlement_mail_lock') OR key LIKE 'supplier_paid:%' OR key LIKE 'supplier_statement:%' OR key LIKE 'supplier_adjust:%' OR key LIKE 'hometax%'");
  await executeSql("DELETE FROM supplier_accounts");
  await executeSql("DELETE FROM suppliers WHERE id IN ('sup-b')");
  await executeSql("INSERT INTO suppliers (id, name, isActive, businessNumber, representative, email, address) VALUES ('sup-b', ?, 1, '2208162517', '이대표', 'neighbor@example.com', '경기도 1')", [NEIGHBOR]);
});

afterEach(() => {
  for (const key of MAIL_ENV) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function json<T>(res: Response) {
  return (await res.json()) as { ok: boolean; data: T; error?: { message?: string } };
}

const send = (admin: string, path: string, method: string, body?: unknown) =>
  fetchWithAuth(app, admin, `/api/baljuora${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

async function saleLine(id: string, values: { saleDate: string; quantity?: number; unitPrice: number; purchaseShippingFee?: number }) {
  const quantity = values.quantity ?? 1;
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, productName, supplierName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, `o-${id}`, values.saleDate, "delivered", null, "이웃 감귤 3kg", NEIGHBOR, quantity, quantity, values.unitPrice, null, values.unitPrice * quantity, 0, values.purchaseShippingFee ?? 0]
  );
}

async function weeklySupplier(admin: string) {
  const res = await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-b/settlement", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "commission", commissionRate: 10, cycle: "weekly" }) });
  expect(res.status).toBe(200);
}

// 이웃(월~일 주 정산): 11.16(월) 10,000 · 11.17(화) 20,000 + 배송비 3,000 · 11.22(일) 5,000 · 11.23(월) 7,000 · 11.25(수) 4,000
async function seed() {
  await saleLine("st-1", { saleDate: "2026-11-16", unitPrice: 10000 });
  await saleLine("st-2", { saleDate: "2026-11-17", unitPrice: 20000, purchaseShippingFee: 3000 });
  await saleLine("st-3", { saleDate: "2026-11-22", unitPrice: 5000 });
  await saleLine("st-4", { saleDate: "2026-11-23", unitPrice: 7000 });
  await saleLine("st-5", { saleDate: "2026-11-25", unitPrice: 4000 });
}

type AdjustView = {
  start: string;
  end: string;
  payoutFrom: string;
  current: { goods: number; shipping: number; payout: number; commission: number };
  doogo: { goods: number; shipping: number };
  range: { from: string; to: string; days: number; extraDays: string[]; previewing: boolean; error: string | null; regularStart: string; regularEnd: string };
  effects: { taken: Array<{ date: string; recordKey: string }>; given: Array<{ date: string; recordKey: string }>; blocked: string | null };
  canIssue: boolean;
  issueBlocked: string | null;
  daily: Array<{ date: string; doogo: number; statement: number; extra: boolean }>;
  statement: null | { from: string; to: string; version: number; snapshot: { payout: number }; mail: null | { sentAt: string; to: string[] }; fee: null | { commission: number; days: string[]; record: { status: string } | null } };
  fee: null | { commission: number; days: string[]; excludedDays: string[] };
};

const query = (period: string, from?: string, to?: string) => `/admin/settlements/adjust?kind=weekly&period=${period}&supplier=${encodeURIComponent(NEIGHBOR)}${from ? `&from=${from}&to=${to}` : ""}`;
const target = (period: string) => ({ kind: "weekly", period, supplierName: NEIGHBOR });

describe("날짜 주인 규칙(공용)", () => {
  it("정산서가 덮은 날은 그 기록, 정산서가 빠뜨린 날은 다음 기록 — 앞뒤 기록과 날짜가 겹치거나 빠지지 않음", () => {
    const ownership = statementOwnership([{ recordKey: "w:2026-11-16", from: "2026-11-17", to: "2026-11-23" }], "weekly", "mon");
    expect(ownership.ownerOf("2026-11-16")).toBe("w:2026-11-23");
    expect(ownership.ownerOf("2026-11-17")).toBe("w:2026-11-16");
    expect(ownership.ownerOf("2026-11-23")).toBe("w:2026-11-16");
    expect(ownership.ownerOf("2026-11-24")).toBe("w:2026-11-23");
    expect(ownership.ownedDays("w:2026-11-16")).toEqual(["2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"]);
    expect(ownership.ownedDays("w:2026-11-23")).toEqual(["2026-11-16", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
    expect(ownership.ownedDays("w:2026-11-09")).toHaveLength(7);
    expect(ownership.changed("w:2026-11-09")).toBe(false);
    expect(ownership.changed("w:2026-11-30")).toBe(false);
    // 같은 날이 두 번 들어가지 않음
    const all = ["w:2026-11-09", "w:2026-11-16", "w:2026-11-23", "w:2026-11-30"].flatMap((key) => ownership.ownedDays(key));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("정산서 발급 — 판매 기간 직접 정하기", () => {
  it("11.16~11.22 정산을 11.17~11.23으로 미리보기 → 발급하면 정산 표·오늘 지급할 것·거래명세서·공급사 센터가 같은 날짜로, 빠진 11.16은 다음 정산에", async () => {
    const admin = await adminToken();
    await weeklySupplier(admin);
    await seed();
    // 발급 전: 11.16~11.22 = 10,000 + 20,000 + 5,000 + 배송비 3,000
    const before = await json<AdjustView>(await send(admin, query("2026-11-16"), "GET"));
    expect(before.data).toMatchObject({ start: "2026-11-16", end: "2026-11-22", current: { goods: 35000, shipping: 3000, payout: 38000 }, statement: null });

    // 미리보기(저장 안 함): 11.17~11.23 = 20,000 + 5,000 + 7,000 + 3,000
    const preview = await json<AdjustView>(await send(admin, query("2026-11-16", "2026-11-17", "2026-11-23"), "GET"));
    expect(preview.data).toMatchObject({ start: "2026-11-17", end: "2026-11-23", payoutFrom: "2026-11-23", current: { goods: 32000, shipping: 3000, payout: 35000 }, canIssue: true, statement: null });
    expect(preview.data.range).toMatchObject({ previewing: true, days: 7, extraDays: [], regularStart: "2026-11-16", regularEnd: "2026-11-22" });
    expect(preview.data.effects.taken).toEqual([expect.objectContaining({ date: "2026-11-23", recordKey: "w:2026-11-23" })]);
    expect(preview.data.effects.given).toEqual([expect.objectContaining({ date: "2026-11-16", recordKey: "w:2026-11-23" })]);
    expect(preview.data.daily.map((day) => [day.date, day.statement])).toEqual([["2026-11-17", 23000], ["2026-11-22", 5000], ["2026-11-23", 7000]]);
    // 미리보기는 정산 표를 바꾸지 않음
    const listBefore = await json<{ rows: Array<{ supplierName: string; payoutAmount: number }> }>(await send(admin, "/admin/settlements?kind=weekly&period=2026-11-16", "GET"));
    expect(listBefore.data.rows.find((row) => row.supplierName === NEIGHBOR)?.payoutAmount).toBe(38000);

    const issued = await json<AdjustView>(await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-17", to: "2026-11-23" }));
    expect(issued.ok).toBe(true);
    expect(issued.data).toMatchObject({ start: "2026-11-17", end: "2026-11-23", current: { payout: 35000 }, statement: { from: "2026-11-17", to: "2026-11-23", version: 1, snapshot: { payout: 35000 } } });

    // 정산 표: 이번 정산 11.17~11.23 · 다음 정산 11.24~11.29 + 빠진 11.16
    type Row = { supplierName: string; periodStart: string; periodEnd: string; payoutFrom: string; payoutAmount: number; extraDays: string[]; statement: { from: string; changedAfterIssue: boolean } | null };
    const week1 = await json<{ rows: Row[] }>(await send(admin, "/admin/settlements?kind=weekly&period=2026-11-16", "GET"));
    expect(week1.data.rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ periodStart: "2026-11-17", periodEnd: "2026-11-23", payoutFrom: "2026-11-23", payoutAmount: 35000, extraDays: [], statement: { from: "2026-11-17", changedAfterIssue: false } });
    const week2 = await json<{ rows: Row[] }>(await send(admin, "/admin/settlements?kind=weekly&period=2026-11-23", "GET"));
    expect(week2.data.rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ periodStart: "2026-11-24", periodEnd: "2026-11-29", payoutAmount: 14000, extraDays: ["2026-11-16"], statement: null });

    // 오늘 지급할 것(12.7 기준): 두 정산 모두 같은 금액·날짜
    const due = await sales.listDuePayouts("2026-12-07");
    const mine = due.items.filter((item) => item.supplierName === NEIGHBOR);
    expect(mine.map((item) => [item.period, item.start, item.end, item.payoutAmount])).toEqual([["2026-11-16", "2026-11-17", "2026-11-23", 35000], ["2026-11-23", "2026-11-24", "2026-11-29", 14000]]);
    expect(mine[1].extraDays).toEqual(["2026-11-16"]);

    // 거래명세서: 정산서 날짜의 줄만 · 줄 합계 = 정산 금액
    type Invoice = { start: string; end: string; lines: Array<{ date: string }>; settlement: { payoutAmount: number; matches: boolean }; extraDays: string[]; notes: string[] };
    const invoice1 = await json<Invoice>(await send(admin, `/admin/settlements/invoice?kind=weekly&period=2026-11-16&supplier=${encodeURIComponent(NEIGHBOR)}`, "GET"));
    expect(invoice1.data).toMatchObject({ start: "2026-11-17", end: "2026-11-23", settlement: { payoutAmount: 35000, matches: true } });
    expect(invoice1.data.lines.map((line) => line.date)).toEqual(["2026-11-17", "2026-11-22", "2026-11-23"]);
    const invoice2 = await json<Invoice>(await send(admin, `/admin/settlements/invoice?kind=weekly&period=2026-11-23&supplier=${encodeURIComponent(NEIGHBOR)}`, "GET"));
    expect(invoice2.data).toMatchObject({ start: "2026-11-24", end: "2026-11-29", extraDays: ["2026-11-16"], settlement: { payoutAmount: 14000, matches: true } });
    expect(invoice2.data.notes.join(" ")).toContain("11.16");

    // 공급사 센터: 같은 기간·금액
    expect((await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-b/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "neigh", password: "neigh" }) })).status).toBe(201);
    const signIn = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ username: "neigh", password: "neigh" }) }));
    const token = signIn.headers.get("set-auth-token")!;
    const center = await json<{ settlements: Array<{ start: string; end: string; payoutAmount: number; extraDays: string[] }> }>(await fetchWithAuth(app, token, "/api/supplier/sales?month=2026-11"));
    expect(center.data.settlements.find((item) => item.start === "2026-11-17")).toMatchObject({ end: "2026-11-23", payoutAmount: 35000 });
    expect(center.data.settlements.find((item) => item.start === "2026-11-24")).toMatchObject({ end: "2026-11-29", payoutAmount: 14000, extraDays: ["2026-11-16"] });

    // 기간 직접 조회: 고른 기간 = 발급한 정산서 기간이면 그 정산
    const range = await json<{ rows: Array<{ supplierName: string; match: { start: string; end: string } | null }> }>(await send(admin, "/admin/settlements/range?from=2026-11-17&to=2026-11-23", "GET"));
    expect(range.data.rows.find((row) => row.supplierName === NEIGHBOR)?.match).toMatchObject({ start: "2026-11-17", end: "2026-11-23" });

    // 지급 완료: 정산서 금액으로 기록 → 그 뒤 기간 바꾸기·취소는 막음
    expect((await send(admin, "/admin/settlements", "PUT", { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-16", status: "paid", paidAmount: 35000, paidOn: "2026-11-23" })).status).toBe(200);
    const recorded = await executeSql("SELECT payoutAmount FROM supplier_settlements WHERE supplierName = ? AND month = ?", [NEIGHBOR, "w:2026-11-16"]);
    expect(JSON.stringify(recorded)).toContain("35000");
    const locked = await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-16", to: "2026-11-22" });
    expect(locked.status).toBe(409);
    expect((await locked.json()).error.message).toContain("지급 완료");
    expect((await send(admin, "/admin/settlements/statement/cancel", "POST", target("2026-11-16"))).status).toBe(409);
  });

  it("지급 완료한 앞 정산의 날짜를 가져오거나 다른 정산서와 겹치면 막고, 발급 취소하면 원래 기간으로", async () => {
    const admin = await adminToken();
    await weeklySupplier(admin);
    await seed();
    await saleLine("st-0", { saleDate: "2026-11-14", unitPrice: 9000 });
    // 앞 정산(11.9~11.15) 지급 완료 → 11.14부터 가져오면 막음
    expect((await send(admin, "/admin/settlements", "PUT", { supplierName: NEIGHBOR, kind: "weekly", period: "2026-11-09", status: "paid" })).status).toBe(200);
    const preview = await json<AdjustView>(await send(admin, query("2026-11-16", "2026-11-14", "2026-11-22"), "GET"));
    expect(preview.data.canIssue).toBe(false);
    expect(preview.data.issueBlocked).toContain("지급 완료");
    const blocked = await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-14", to: "2026-11-22" });
    expect(blocked.status).toBe(409);
    // 오늘 뒤 날짜·92일 넘음·잘못된 날짜
    expect((await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-16", to: "2099-01-01" })).status).toBe(400);
    expect((await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-22", to: "2026-11-16" })).status).toBe(400);

    // 다음 정산(11.23~11.29)을 11.24~11.30으로 발급 → 이번 정산을 11.23~11.29로 하면 겹침
    expect((await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-23"), from: "2026-11-24", to: "2026-11-30" })).status).toBe(200);
    const overlap = await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-17", to: "2026-11-24" });
    expect(overlap.status).toBe(400);
    expect((await overlap.json()).error.message).toContain("겹쳐요");
    // 다음 정산서가 빠뜨린 11.23은 그다음 정산(11.30~)으로 — 이번 정산(11.16~11.22)은 그대로
    const week2 = await json<AdjustView>(await send(admin, query("2026-11-23"), "GET"));
    expect(week2.data).toMatchObject({ start: "2026-11-24", end: "2026-11-30", current: { goods: 4000, payout: 4000 } });
    const week3 = await json<AdjustView>(await send(admin, query("2026-11-30"), "GET"));
    expect(week3.data.range.extraDays).toEqual(["2026-11-23"]);
    expect(week3.data.current.payout).toBe(7000);

    // 발급 취소 → 정해진 기간(11.23~11.29) 그대로
    const cancelled = await json<AdjustView>(await send(admin, "/admin/settlements/statement/cancel", "POST", target("2026-11-23")));
    expect(cancelled.data).toMatchObject({ start: "2026-11-23", end: "2026-11-29", statement: null, current: { payout: 11000 } });
    expect((await json<AdjustView>(await send(admin, query("2026-11-30"), "GET"))).data.range.extraDays).toEqual([]);
  });

  it("금액을 고쳐 함께 발급하면 고친 기간 기준으로 정산 조정 · 이유가 없으면 400", async () => {
    const admin = await adminToken();
    await weeklySupplier(admin);
    await seed();
    const missing = await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-17", to: "2026-11-23", goodsAmount: 30000, shippingFee: 3000 });
    expect(missing.status).toBe(400);
    // 이유가 없어 실패하면 정산서(기간)도 저장하지 않음
    const untouched = await json<AdjustView>(await send(admin, query("2026-11-16"), "GET"));
    expect(untouched.data).toMatchObject({ start: "2026-11-16", end: "2026-11-22", statement: null, current: { payout: 38000 } });
    const issued = await json<AdjustView>(await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-17", to: "2026-11-23", goodsAmount: 30000, shippingFee: 3000, reason: "매입처관리대장 금액으로" }));
    expect(issued.data).toMatchObject({ current: { goods: 30000, shipping: 3000, payout: 33000 }, doogo: { goods: 32000, shipping: 3000 }, statement: { snapshot: { payout: 33000 } } });
    const week1 = await json<{ rows: Array<{ supplierName: string; payoutAmount: number }> }>(await send(admin, "/admin/settlements?kind=weekly&period=2026-11-16", "GET"));
    expect(week1.data.rows.find((row) => row.supplierName === NEIGHBOR)?.payoutAmount).toBe(33000);
  });
});

describe("정산서 메일 · 판매 수수료 세금계산서", () => {
  it("발급한 정산서를 공급사 메일로(거래명세서 첨부 · 발송내역) — 발급 전이면 400", async () => {
    const admin = await adminToken();
    await weeklySupplier(admin);
    await seed();
    expect((await send(admin, "/admin/settlements/statement/mail", "POST", target("2026-11-16"))).status).toBe(400);
    expect((await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-17", to: "2026-11-23" })).status).toBe(200);
    const smtp = await startFakeSmtp();
    try {
      process.env.SMTP_HOST = "127.0.0.1";
      process.env.SMTP_PORT = String(smtp.port);
      process.env.SMTP_USER = "cs.doogo@gmail.com";
      process.env.SMTP_PASS = "abcd efgh ijkl mnop";
      const sent = await json<{ sent: boolean; to: string[]; files: string[]; view: AdjustView }>(await send(admin, "/admin/settlements/statement/mail", "POST", target("2026-11-16")));
      expect(sent.ok).toBe(true);
      expect(sent.data.to).toEqual(["neighbor@example.com"]);
      expect(sent.data.files.some((name) => name.endsWith(".pdf"))).toBe(true);
      expect(sent.data.view.statement?.mail?.to).toEqual(["neighbor@example.com"]);
      expect(smtp.rcpt).toEqual(["<neighbor@example.com>"]);
      const raw = smtp.messages[0] ?? "";
      expect(raw).toContain("2026-11-17");
      const history = await executeSql("SELECT supplierName, status FROM settlement_mail_history");
      expect(JSON.stringify(history)).toContain(NEIGHBOR);
      // 지급일(11.23) 아침 8시 자동 메일은 같은 정산서를 '보냄'으로 보고 다시 보내지 않음
      const { planSettlementMail } = await import("../services/settlement-mail");
      const plan = await planSettlementMail("2026-11-23");
      expect(plan.targets.find((item) => item.supplierName === NEIGHBOR)?.status).toBe("sent");
    } finally {
      await smtp.close();
    }
  });

  it("판매수수료 공급사: 정산서마다 판매 수수료 세금계산서 → 그 날짜는 월 판매 수수료에서 빠지고, 이미 월 청구한 달 날짜는 넣지 않음", async () => {
    const admin = await adminToken();
    await weeklySupplier(admin);
    await seed();
    await send(admin, "/admin/hometax/settings", "PUT", { supplier: { businessNumber: "111-22-33333", branchNumber: "", companyName: "두고푸드", ceoName: "두대표", address: "서울시 마포구 1", businessType: "도소매", businessItem: "농축수산물", email: "tax@doogo.test" } });
    // 발급 전에는 만들 수 없음
    expect((await send(admin, "/admin/settlements/statement/fee", "POST", { ...target("2026-11-16"), channel: "hometax" })).status).toBe(400);
    expect((await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-17", to: "2026-11-23" })).status).toBe(200);
    const fee = await json<{ recordId: string; amounts: { total: number }; view: AdjustView }>(await send(admin, "/admin/settlements/statement/fee", "POST", { ...target("2026-11-16"), channel: "hometax" }));
    expect(fee.ok).toBe(true);
    // 판매 수수료 = (20,000 + 5,000 + 7,000) × 10% = 3,200(배송비 제외)
    expect(fee.data.view.statement?.fee).toMatchObject({ commission: 3200, record: { status: "prepared" } });
    expect(fee.data.view.statement?.fee?.days).toHaveLength(7);
    const record = await executeSql("SELECT side, kind, month, partnerKey, totalAmount, note FROM tax_invoice_records");
    expect(JSON.stringify(record)).toContain(`${NEIGHBOR}#w:2026-11-16`);
    // 월 판매 수수료(11월): 남은 날 11.16 10,000 + 11.25 4,000 → 1,400 · 정산서로 청구한 3,200은 따로
    type FeeRow = { supplierName: string; commission: number; statementFee: { commission: number; days: string[] } | null };
    const feeTab = await json<{ rows: FeeRow[] }>(await send(admin, "/admin/settlements?kind=fee&period=2026-11", "GET"));
    expect(feeTab.data.rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ commission: 1400, statementFee: { commission: 3200 } });
    // 같은 정산서는 두 번 만들지 않음 · 세금계산서가 있으면 기간을 바꾸지 않음
    expect((await send(admin, "/admin/settlements/statement/fee", "POST", { ...target("2026-11-16"), channel: "hometax" })).status).toBe(409);
    expect((await send(admin, "/admin/settlements/statement", "POST", { ...target("2026-11-16"), from: "2026-11-16", to: "2026-11-22" })).status).toBe(409);
    // 발행 완료로 표시(세금계산서 메뉴와 같은 API) → 정산서에 보이고, 월 판매 수수료 표시(공급사 정산 기록)는 건드리지 않음 · 발행 완료면 취소 막음
    expect((await send(admin, "/admin/tax-invoices/status", "POST", { ids: [fee.data.recordId], status: "issued" })).status).toBe(200);
    const marked = await json<AdjustView>(await send(admin, query("2026-11-16"), "GET"));
    expect(marked.data.statement?.fee?.record?.status).toBe("issued");
    const stray = await executeSql("SELECT COUNT(*) AS n FROM supplier_settlements WHERE supplierName LIKE '%#%'");
    expect(Number(stray.rows[0]?.n)).toBe(0);
    expect((await send(admin, "/admin/settlements/statement/fee/cancel", "POST", target("2026-11-16"))).status).toBe(409);
    expect((await send(admin, "/admin/tax-invoices/status", "POST", { ids: [fee.data.recordId], status: "prepared" })).status).toBe(200);
    // 취소하면 다시 월 판매 수수료에(4,600)
    const cancelled = await send(admin, "/admin/settlements/statement/fee/cancel", "POST", target("2026-11-16"));
    expect(cancelled.status).toBe(200);
    const feeAfter = await json<{ rows: FeeRow[] }>(await send(admin, "/admin/settlements?kind=fee&period=2026-11", "GET"));
    expect(feeAfter.data.rows.find((row) => row.supplierName === NEIGHBOR)).toMatchObject({ commission: 4600, statementFee: null });
    // 바로빌로(기본 · 2026-12-10 클로브 삭제): 기록 '바로빌 발행 전' + 바로빌 발행 창을 여는 달·열쇠 → 세금계산서 메뉴 매입처와 같은 확인 창에 이 한 장
    type FeeResult = { recordId: string; channel: string; barobill: { side: string; month: string; target: { kind: string; partnerKey: string } } | null; view: AdjustView };
    const viaBarobill = await json<FeeResult>(await send(admin, "/admin/settlements/statement/fee", "POST", target("2026-11-16")));
    expect(viaBarobill.ok).toBe(true);
    const feeKey = `${NEIGHBOR}#w:2026-11-16`;
    expect(viaBarobill.data).toMatchObject({ channel: "barobill", barobill: { side: "purchase", month: "2026-11", target: { kind: "commission", partnerKey: feeKey } } });
    expect(viaBarobill.data.view.statement?.fee).toMatchObject({ channel: "barobill", record: { status: "prepared", method: "barobill" }, barobill: { month: "2026-11", partnerKey: feeKey } });
    const barobillPreview = await json<{ items: Array<{ kind: string; partnerKey: string; total: number; receiptType: string }>; missing: unknown[] }>(await send(admin, "/admin/tax-invoices/barobill/preview", "POST", { side: "purchase", month: "2026-11", targets: [viaBarobill.data.barobill!.target] }));
    expect(barobillPreview.ok).toBe(true);
    expect(barobillPreview.data.items).toEqual([expect.objectContaining({ kind: "commission", partnerKey: feeKey, total: 3200, receiptType: "02" })]);
    expect(barobillPreview.data.missing).toEqual([]);
    expect((await send(admin, "/admin/settlements/statement/fee/cancel", "POST", target("2026-11-16"))).status).toBe(200);
    // 11월 판매 수수료를 이미 청구했으면(청구함) 이 정산서 날짜는 모두 빠져 낼 금액이 없음
    expect((await send(admin, "/admin/settlements", "PUT", { supplierName: NEIGHBOR, kind: "fee", period: "2026-11", status: "paid" })).status).toBe(200);
    const view = await json<AdjustView>(await send(admin, query("2026-11-16"), "GET"));
    expect(view.data.fee).toMatchObject({ commission: 0, days: [] });
    expect(view.data.fee?.excludedDays).toHaveLength(7);
    const none = await send(admin, "/admin/settlements/statement/fee", "POST", { ...target("2026-11-16"), channel: "hometax" });
    expect(none.status).toBe(400);
    expect((await none.json()).error.message).toContain("월 판매 수수료");
  });

  it("로그인 없으면 401", async () => {
    const res = await app.fetch(new Request("http://localhost/api/baljuora/admin/settlements/statement", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...target("2026-11-16"), from: "2026-11-17", to: "2026-11-23" }) }));
    expect(res.status).toBe(401);
  });
});
