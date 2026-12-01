// 공급사 정산 장부 = 발주오라 매입처관리대장(2026-12-01 관리자 요청 "발주오라에서 받은 실제 매입 정산서가 맞는 정산표 — 봄패밀리 11월
// 상품 292,300원 · 배송비 73,500원, 다른 공급사도 다 똑같이 · 정산 첫 시작은 2026년 11월, 10월 작업은 DB에서 없애고 그 전은 안 보이게").
// 발주는 주문한 날(2026-12-01 두 번째 요청부터 발주한 날 — settlement-purchase-date.route.test.ts) 주문 수량 그대로, 취소·반품은 발주오라에서 처리한 날 마이너스.
// 10월에 주문해 11월 5일에 반품한 금액이 11월에서 빠집니다(아래 줄은 발주 시각이 없는 예전 줄이라 주문일로 셈).
// 아래 숫자는 관리자가 보낸 발주오라 매입처관리대장(11월)과 같은 발주·취소·반품 금액이고, 공급사·상품 이름은 가짜입니다(주문자·받는 사람 정보 없음).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, seoulDateKey, weekStartOf } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "settlement-ledger-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");
const { recordKeyBeforeStart, runSettlementStartCleanup } = await import("../services/settlement-start-task");

const SPRING = "봄가족상회(테스트)";
const FEE = "수수료상회(테스트)";
const WEEKLY = "주간상회(테스트)";

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  await executeSql("DELETE FROM baljuora_sales_lines");
  await executeSql("DELETE FROM supplier_settlements");
  await executeSql("DELETE FROM baljuora_sync_store WHERE key IN ('supplier_settlement_settings', 'sales_prior_cs') OR key LIKE 'supplier_paid:%' OR key LIKE 'supplier_goods_invoice:%'");
  await executeSql("DELETE FROM suppliers WHERE id IN ('sup-spring', 'sup-fee', 'sup-weekly')");
  await executeSql("INSERT INTO suppliers (id, name, isActive) VALUES ('sup-spring', ?, 1), ('sup-fee', ?, 1), ('sup-weekly', ?, 1)", [SPRING, FEE, WEEKLY]);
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

async function setSettlement(token: string, supplierId: string, body: unknown) {
  const res = await fetchWithAuth(app, token, `/api/catalog/admin/suppliers/${supplierId}/settlement`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(res.status).toBe(200);
}

/** 한국 시각 "2026-11-03 11:43" → ISO(UTC) */
const kst = (value: string) => new Date(`${value.replace(" ", "T")}:00+09:00`).toISOString();

type Cs = { type: "cancel" | "return" | "exchange"; at: string; status?: string; purchase?: number; supply?: number; purchaseShip?: number; purchaseCollect?: number; salesShip?: number; confirmedAt?: string };
type Line = { supplierName: string; saleDate: string; time?: string; orderId?: string; productName: string; quantity: number; unitCost: number; unitPrice?: number; ship?: number; cs?: Cs[] | null };

async function saleLine(id: string, line: Line) {
  const unitPrice = line.unitPrice ?? Math.round((line.unitCost * 1.2) / 100) * 100;
  const done = (line.cs ?? []).filter((item) => (item.status ?? "confirmed") === "confirmed");
  const net = Math.max(0, line.quantity - done.reduce((sum, item) => sum + (item.type === "exchange" ? 0 : line.quantity), 0));
  const csJson = line.cs === null ? null : JSON.stringify((line.cs ?? []).map((item) => ({
    type: item.type,
    status: item.status ?? "confirmed",
    quantity: line.quantity,
    at: kst(item.at),
    confirmedAt: item.confirmedAt ? kst(item.confirmedAt) : null,
    supply: item.supply ?? unitPrice * line.quantity,
    purchase: item.purchase ?? line.unitCost * line.quantity,
    salesShip: item.salesShip ?? 3500,
    salesCollect: null,
    purchaseShip: item.purchaseShip ?? line.ship ?? 3500,
    purchaseCollect: item.purchaseCollect ?? null
  })));
  await executeSql(
    "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, orderedAt, status, productName, supplierName, sellerName, quantity, netQuantity, unitPrice, unitCost, amount, salesShippingFee, purchaseShippingFee, csJson) VALUES (?, ?, ?, ?, 'delivered', ?, ?, '테스트셀러', ?, ?, ?, ?, ?, 3500, ?, ?)",
    [id, line.orderId ?? `o-${line.saleDate}-${line.time ?? "09:00"}`, line.saleDate, kst(`${line.saleDate} ${line.time ?? "09:00"}`), line.productName, line.supplierName, line.quantity, net, unitPrice, line.unitCost, unitPrice * net, line.ship ?? 3500, csJson]
  );
}

// 발주오라 매입처관리대장 11월(관리자가 보낸 엑셀과 같은 발주·취소·반품 금액, 상품 이름만 가짜): 발주 26줄 438,800원 + 배송비 26 × 3,500원
// − 취소 4건(11월 주문) 130,000원 − 반품 1건(10월 27일 주문, 11월 5일 반품) 16,500원, 배송비도 5건 × 3,500원 뺌
// = 상품 292,300원 + 배송비 73,500원 = 매입 365,800원
const NOVEMBER: Array<[string, string, string, string, number, number, Cs?]> = [
  ["b01", "2026-11-02", "09:01", "비타민 A 60정", 3, 24000, { type: "cancel", at: "2026-11-03 11:43" }],
  ["b02", "2026-11-02", "09:01", "레몬즙 15포", 2, 3500],
  ["b03", "2026-11-02", "09:01", "올리브오일 250ml", 2, 6000],
  ["b04", "2026-11-02", "09:01", "마그네슘 60정", 1, 17200],
  ["b05", "2026-11-05", "08:40", "베타글루칸 30포", 1, 20000],
  ["b06", "2026-11-05", "09:31", "비타민D 90정", 1, 13000, { type: "cancel", at: "2026-11-09 13:10" }],
  ["b07", "2026-11-05", "12:54", "알부민 15g", 1, 9900],
  ["b08", "2026-11-06", "09:05", "레몬즙 15포", 2, 3500],
  ["b09", "2026-11-06", "09:05", "올리브오일 250ml", 2, 6000],
  ["b10", "2026-11-06", "10:49", "멀티비타민 60정", 3, 7500],
  ["b11", "2026-11-10", "08:31", "폴리페놀 60정", 3, 10000, { type: "cancel", at: "2026-11-10 17:49" }],
  ["b12", "2026-11-10", "08:31", "멀티비타민 60정", 2, 7500],
  ["b13", "2026-11-11", "09:15", "NMN 30정", 2, 7000],
  ["b14", "2026-11-12", "09:09", "유산균 콜라겐 30포", 2, 8000],
  ["b15", "2026-11-13", "09:17", "레몬즙 15포", 1, 3500],
  ["b16", "2026-11-13", "09:17", "올리브오일 250ml", 1, 6000],
  ["b17", "2026-11-16", "09:18", "레몬즙 15포", 1, 3500],
  ["b18", "2026-11-16", "09:18", "올리브오일 250ml", 1, 6000],
  ["b19", "2026-11-16", "10:47", "오메가3 60캡슐", 1, 15000, { type: "cancel", at: "2026-11-16 13:17" }],
  ["b20", "2026-11-18", "09:03", "알부민 15g", 3, 9900],
  ["b21", "2026-11-23", "08:34", "데일리팩 30포", 1, 26000],
  ["b22", "2026-11-23", "08:34", "어린이 영양제 60정", 2, 14000],
  ["b23", "2026-11-23", "09:29", "멀티비타민 60정", 1, 7500],
  ["b24", "2026-11-23", "13:41", "어린이 영양제 60정", 2, 14000],
  ["b25", "2026-11-26", "09:22", "흑염소 진액 30포", 1, 9000],
  ["b26", "2026-11-27", "09:22", "흑염소 진액 30포", 1, 9000]
];

async function seedSpring() {
  // 10월 27일 주문 → 11월 5일 반품(10월 판매분은 정산에 없고, 반품만 11월에 빠짐)
  await saleLine("b00", { supplierName: SPRING, saleDate: "2026-10-27", time: "09:15", productName: "메모리 유산균 30캡슐", quantity: 3, unitCost: 5500, cs: [{ type: "return", at: "2026-11-05 10:24" }] });
  for (const [id, saleDate, time, productName, quantity, unitCost, cs] of NOVEMBER) {
    await saleLine(id, { supplierName: SPRING, saleDate, time, productName, quantity, unitCost, cs: cs ? [cs] : [] });
  }
}

describe("공급사 정산 = 발주오라 매입처관리대장(발주 = 주문일 · 취소·반품 = 처리일 · 2026년 11월부터)", () => {
  it("봄가족상회(봄패밀리와 같은 금액) 11월 월 정산: 상품 292,300원 + 배송비 73,500원 = 365,800원, 10월은 보이지 않음", async () => {
    const admin = await adminToken();
    await setSettlement(admin, "sup-spring", { type: "wholesale", cycle: "monthly" });
    await seedSpring();

    const november = await call<any>(admin, "/admin/settlements?kind=monthly&period=2026-11");
    expect(november.status).toBe(200);
    expect(november.data).toMatchObject({ settlementStart: "2026-11-01", beforeStart: false, start: "2026-11-01", end: "2026-11-30" });
    const row = november.data.rows.find((item: any) => item.supplierName === SPRING);
    expect([row.goodsAmount, row.shippingFee, row.payoutAmount]).toEqual([292300, 73500, 365800]);
    // 발주 43개 − 취소·반품 11개(11월 주문 취소 8개 + 10월 주문 반품 3개) = 32개, 원가를 모르는 줄 없음
    expect([row.quantity, row.costMissing]).toEqual([32, 0]);

    // 10월(정산 시작 전)은 보이지 않고 기록도 하지 않음
    const october = await call<any>(admin, "/admin/settlements?kind=monthly&period=2026-10");
    expect(october.status).toBe(200);
    expect(october.data).toMatchObject({ beforeStart: true, rows: [], settlementStart: "2026-11-01" });
    const blocked = await call(admin, "/admin/settlements", "PUT", { supplierName: SPRING, kind: "monthly", period: "2026-10", status: "paid" });
    expect(blocked.status).toBe(400);
    expect(blocked.error?.message).toContain("2026년 11월 1일 판매분부터");
    expect((await call(admin, `/admin/settlements/invoice?kind=monthly&period=2026-10&supplier=${encodeURIComponent(SPRING)}`)).status).toBe(400);

    // 거래명세서: 발주 26줄(주문 수량 그대로) + 취소·반품 5줄(처리한 날 마이너스) = 정산 화면과 같은 금액
    const invoice = await call<any>(admin, `/admin/settlements/invoice?kind=monthly&period=2026-11&supplier=${encodeURIComponent(SPRING)}`);
    expect(invoice.status).toBe(200);
    expect(invoice.data.totals).toMatchObject({ goodsAmount: 292300, shippingFee: 73500, total: 365800, quantity: 32, returnQuantity: 11, lines: 31 });
    expect(invoice.data.settlement).toEqual({ goodsAmount: 292300, shippingFee: 73500, payoutAmount: 365800, matches: true });
    const cs = invoice.data.lines.filter((line: any) => line.kind !== "order");
    expect(cs.map((line: any) => [line.kind, line.date, line.orderDate, line.quantity, line.amount, line.shippingFee, line.total])).toEqual([
      ["cancel", "2026-11-03", "2026-11-02", -3, -72000, -3500, -75500],
      ["return", "2026-11-05", "2026-10-27", -3, -16500, -3500, -20000],
      ["cancel", "2026-11-09", "2026-11-05", -1, -13000, -3500, -16500],
      ["cancel", "2026-11-10", "2026-11-10", -3, -30000, -3500, -33500],
      ["cancel", "2026-11-16", "2026-11-16", -1, -15000, -3500, -18500]
    ]);
    expect(cs[1].processedAt).toBe(kst("2026-11-05 10:24"));
    // 취소된 주문도 발주 줄은 주문한 날 주문 수량·배송비 그대로(발주오라 상세내역처럼)
    const first = invoice.data.lines.find((line: any) => line.id === "b01");
    expect([first.kind, first.date, first.orderedQuantity, first.quantity, first.returnQuantity, first.amount, first.shippingFee]).toEqual(["order", "2026-11-02", 3, 3, 0, 72000, 3500]);
    // 11월 5일: 그날 발주 3줄 + 10월 주문 반품 1줄(주문 건수는 발주만)
    expect(invoice.data.days.find((day: any) => day.date === "2026-11-05")).toMatchObject({ lines: 4, orders: 3, quantity: 0, goodsAmount: 26400, shippingFee: 7000 });
  });

  it("주 정산(발주일 기준, 2026-12-01 두 번째 요청): 발주오라 매입처관리대장 회계코드 날짜로 주마다 더한 금액과 같음", async () => {
    // 관리자가 보낸 11월 엑셀을 회계코드(발주 = 발주한 때 · 취소·반품 = 처리한 때) 주(월~일)로 더한 값:
    // 11.2주 132,100 · 11.9주 55,500 · 11.16주 49,700 · 11.23주 128,500(합 365,800)
    const admin = await adminToken();
    await setSettlement(admin, "sup-spring", { type: "wholesale", cycle: "weekly" });
    await seedSpring();
    // 위 줄의 시각은 엑셀 '발주일자'라 발주 시각(책갈피 1.17.0 purchasedAt)도 같은 값
    await executeSql("UPDATE baljuora_sales_lines SET purchasedAt = orderedAt WHERE supplierName = ?", [SPRING]);
    const payouts: number[] = [];
    for (const monday of ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"]) {
      const week = await call<any>(admin, `/admin/settlements?kind=weekly&period=${monday}`);
      payouts.push(week.data.rows.find((item: any) => item.supplierName === SPRING)?.payoutAmount ?? 0);
    }
    expect(payouts).toEqual([132100, 55500, 49700, 128500]);
    expect(payouts.reduce((sum, value) => sum + value, 0)).toBe(365800);
  });

  it("공급사 센터(봄가족상회 로그인) 11월 판매·정산도 관리자 화면과 같은 365,800원 · 10월 판매분 입금 일정 없음", async () => {
    // 2026-12-01 관리자 신고 "공급사 센터에는 385,800원 입금이라고 나오고 발주오라는 365,800원" — 새 장부(배포 뒤)에서는 같은 금액이어야 함
    const admin = await adminToken();
    await setSettlement(admin, "sup-spring", { type: "wholesale", cycle: "monthly" });
    await seedSpring();
    const created = await fetchWithAuth(app, admin, "/api/catalog/admin/suppliers/sup-spring/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "spring", password: "spring" }) });
    expect(created.status).toBe(201);
    const signIn = await app.fetch(new Request("http://localhost/api/auth/sign-in/username", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({ username: "spring", password: "spring" }) }));
    const token = signIn.headers.get("set-auth-token");
    expect(token).toBeTruthy();
    const res = await fetchWithAuth(app, token!, "/api/supplier/sales?month=2026-11");
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: any };
    // 카드: 물품 대금 292,300원 + 배송비 73,500원 = 입금 합계 365,800원(예전 계산은 308,800원 + 77,000원 = 385,800원)
    expect([data.totals.goodsAmount, data.totals.shippingFee, data.totals.payoutAmount]).toEqual([292300, 73500, 365800]);
    // 11월 5일: 그날 발주 + 10월 27일 주문 반품(처리한 날)
    const nov5 = data.days.find((day: any) => day.date === "2026-11-05");
    expect(nov5.returnQuantity).toBe(3);
    // 입금 일정·정산: 10월 판매분(11월 1~3일 입금)은 없고 11월 판매분(12월 1~3일)만
    expect(data.payoutDays.map((day: any) => day.periodStart)).toEqual([]);
    expect(data.settlements.map((period: any) => [period.start, period.end, period.payoutAmount])).toEqual([["2026-11-01", "2026-11-30", 365800]]);
  });

  it("판매수수료: 10월 주문의 11월 반품과 앞 달(9월) 주문의 11월 반품(sales_prior_cs)도 11월 판매 대금·수수료에서 빠짐", async () => {
    const admin = await adminToken();
    await setSettlement(admin, "sup-fee", { type: "commission", commissionRate: 10, cycle: "monthly" });
    await saleLine("f1", { supplierName: FEE, saleDate: "2026-10-30", productName: "사과 3kg", quantity: 2, unitCost: 10000, unitPrice: 10000, cs: [{ type: "return", at: "2026-11-02 10:00", confirmedAt: "2026-11-03 15:00" }] });
    await saleLine("f2", { supplierName: FEE, saleDate: "2026-11-10", productName: "사과 3kg", quantity: 5, unitCost: 10000, unitPrice: 10000 });
    // 접수만 된 반품(완료 전)은 빼지 않음
    await saleLine("f3", { supplierName: FEE, saleDate: "2026-11-12", productName: "배 5kg", quantity: 1, unitCost: 20000, unitPrice: 20000, cs: [{ type: "return", at: "2026-11-20 10:00", status: "received" }] });
    // 주문 동기화 기간 앞 달(9월) 줄의 새 반품 — 판매 줄 표에는 없고 sales_prior_cs에만 있음
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES ('sales_prior_cs', ?, ?)", [JSON.stringify({
      at: new Date().toISOString(),
      jobId: "job-prior",
      from: "2026-09-01",
      to: "2026-09-30",
      lines: [{ id: "f0", orderId: "o-f0", saleDate: "2026-09-20", status: "delivered", sellerId: null, sellerName: "테스트셀러", productId: null, baljuoraProductId: null, productName: "감 2kg", supplierName: FEE, categoryId: null, quantity: 1, netQuantity: 0, unitPrice: 10000, unitCost: 10000, cs: [{ type: "return", status: "confirmed", quantity: 1, at: kst("2026-11-04 09:00"), supply: 10000, purchase: 10000, salesShip: 0, salesCollect: null, purchaseShip: 0, purchaseCollect: null }] }]
    }), new Date().toISOString()]);

    const fee = await call<any>(admin, "/admin/settlements?kind=fee&period=2026-11");
    const row = fee.data.rows.find((item: any) => item.supplierName === FEE);
    // 판매 50,000 + 20,000 − 10월 주문 반품 20,000 − 9월 주문 반품 10,000 = 40,000 → 수수료 4,000
    expect([row.saleAmount, row.returnAmount, row.goodsAmount, row.commission]).toEqual([70000, 30000, 40000, 4000]);
    const monthly = await call<any>(admin, "/admin/settlements?kind=monthly&period=2026-11");
    const payout = monthly.data.rows.find((item: any) => item.supplierName === FEE);
    // 배송비: 11월 발주 2줄 × 3,500 − 10월 주문 반품 배송비 3,500(9월 주문 반품은 배송비 환불 0원)
    expect([payout.goodsAmount, payout.shippingFee, payout.payoutAmount]).toEqual([40000, 3500, 43500]);
  });

  it("판매수수료 주 정산: 주마다 판매 수수료 몫(물품 대금 × 10%, 취소·반품만 있는 주는 마이너스)을 더하면 11월 판매 수수료(영업 대행) 정산서 금액", async () => {
    // 2026-12-01 관리자 요청 "주 정산이라고 하면 이 판매 수수료가 합산해서 익월 초에 10% 판매 수수료(영업 대행) 정산서를 보낸다"
    const admin = await adminToken();
    await setSettlement(admin, "sup-fee", { type: "commission", commissionRate: 10, cycle: "weekly" });
    await saleLine("w1", { supplierName: FEE, saleDate: "2026-11-01", productName: "사과 3kg", quantity: 1, unitCost: 9000, unitPrice: 10000 });
    await saleLine("w2", { supplierName: FEE, saleDate: "2026-11-03", productName: "사과 3kg", quantity: 3, unitCost: 9000, unitPrice: 10000, cs: [{ type: "return", at: "2026-11-11 10:00" }] });
    await saleLine("w3", { supplierName: FEE, saleDate: "2026-11-24", productName: "배 5kg", quantity: 2, unitCost: 18000, unitPrice: 20000 });
    await saleLine("w4", { supplierName: FEE, saleDate: "2026-11-30", productName: "배 5kg", quantity: 1, unitCost: 18000, unitPrice: 20000 });
    const { feePeriodShares } = await import("../services/settlement-mail");
    const shares = await feePeriodShares(FEE, "2026-11", 10);
    // 11.1(11월 1일이 든 주) +10,000 · 11.2~11.8 +30,000 · 11.9~11.15 반품만 −30,000 · 11.23~11.29 +40,000 · 11.30 +20,000
    expect(shares.map((share) => [share.label, share.goodsAmount, share.commission])).toEqual([
      ["11.1", 10000, 1000],
      ["11.2 ~ 11.8", 30000, 3000],
      ["11.9 ~ 11.15", -30000, -3000],
      ["11.23 ~ 11.29", 40000, 4000],
      ["11.30", 20000, 2000]
    ]);
    const fee = await call<any>(admin, "/admin/settlements?kind=fee&period=2026-11");
    const row = fee.data.rows.find((item: any) => item.supplierName === FEE);
    expect(row.commission).toBe(7000);
    expect(shares.reduce((sum, share) => sum + share.commission, 0)).toBe(row.commission);
    // 정산 표 주 정산 줄: 지급 합계는 물품 대금 + 배송비 그대로(판매 수수료를 빼지 않음)
    const week = await call<any>(admin, "/admin/settlements?kind=weekly&period=2026-11-23");
    const weekRow = week.data.rows.find((item: any) => item.supplierName === FEE);
    expect([weekRow.goodsAmount, weekRow.shippingFee, weekRow.payoutAmount, weekRow.commission]).toEqual([40000, 3500, 43500, 4000]);
  });

  it("취소·반품만 있는 주(0원보다 작음)는 다음 지급에서 빼고, 10월 입금 기록 차이는 셈하지 않음", async () => {
    const admin = await adminToken();
    await setSettlement(admin, "sup-weekly", { type: "wholesale", cycle: "weekly" });
    const week1 = addDays(weekStartOf(seoulDateKey()), -21);
    const week2 = addDays(week1, 7);
    const week3 = addDays(week1, 14);
    // 1주: 발주 1개(원가 10,000 + 배송비 3,000) · 2주: 그 주문 반품만(−13,000) · 3주: 발주 2개(20,000 + 3,000)
    await saleLine("k1", { supplierName: WEEKLY, saleDate: addDays(week1, 1), productName: "귤 5kg", quantity: 1, unitCost: 10000, ship: 3000, cs: [{ type: "return", at: `${addDays(week2, 2)} 11:00` }] });
    await saleLine("k2", { supplierName: WEEKLY, saleDate: addDays(week3, 1), productName: "귤 5kg", quantity: 2, unitCost: 10000, ship: 3000 });
    // 정산 시작 전(10월) 입금 기록의 차이는 셈하지 않음
    await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?)", [`supplier_paid:w:2026-10-19|${WEEKLY}`, JSON.stringify({ amount: 1000, paidOn: "2026-10-26", payoutAmount: 6000, periodStart: "2026-10-19", by: null, at: "2026-10-26T00:00:00Z" }), new Date().toISOString()]);

    const second = await call<any>(admin, `/admin/settlements?kind=weekly&period=${week2}`);
    const minus = second.data.rows.find((item: any) => item.supplierName === WEEKLY);
    expect([minus.goodsAmount, minus.shippingFee, minus.payoutAmount, minus.carryBefore]).toEqual([-10000, -3000, -13000, 0]);
    expect(second.data.totals.pending).toBe(0);
    const third = await call<any>(admin, `/admin/settlements?kind=weekly&period=${week3}`);
    const next = third.data.rows.find((item: any) => item.supplierName === WEEKLY);
    expect([next.payoutAmount, next.carryBefore, next.carryMinus]).toEqual([23000, 13000, 13000]);

    // 오늘 지급할 것: 1주는 지급했고(13,000) 3주 23,000 − 2주 반품 13,000 = 10,000원 보냄
    expect((await call(admin, "/admin/settlements", "PUT", { supplierName: WEEKLY, kind: "weekly", period: week1, status: "paid", paidAmount: 13000 })).status).toBe(200);
    const due = await call<any>(admin, "/admin/settlements/due");
    const item = due.data.items.find((entry: any) => entry.supplierName === WEEKLY);
    expect([item.period, item.payoutAmount, item.carry, item.carryMinus, item.suggested]).toEqual([week3, 23000, 13000, 13000, 10000]);
    // 그대로 10,000원 보내면(계산보다 13,000원 덜) 2주 반품과 맞아 다음에는 더 뺄 것이 없음
    expect((await call(admin, "/admin/settlements", "PUT", { supplierName: WEEKLY, kind: "weekly", period: week3, status: "paid", paidAmount: 10000 })).status).toBe(200);
    const after = await call<any>(admin, `/admin/settlements?kind=weekly&period=${addDays(week3, 7)}`);
    expect(after.data.rows.find((entry: any) => entry.supplierName === WEEKLY)).toBeUndefined();
    const dueAfter = await call<any>(admin, "/admin/settlements/due");
    expect(dueAfter.data.items.filter((entry: any) => entry.supplierName === WEEKLY)).toEqual([]);
  });

  it("운영 배포 때 1회: 정산 시작일(2026-11-01) 전에 끝나는 기간의 정산 기록·입금 기록·세금계산서 상태만 지움(11월 1일이 든 주와 판매 줄은 그대로)", async () => {
    expect(["2026-10", "fee:2026-10", "inv:2026-10", "w:2026-10-19", "d:2026-10-31", "2026-01"].map((key) => recordKeyBeforeStart(key))).toEqual([true, true, true, true, true, true]);
    expect(["w:2026-10-26", "d:2026-11-01", "2026-11", "fee:2026-11", "w:2026-11-02", "nope", "inv:2026-13"].map((key) => recordKeyBeforeStart(key))).toEqual([false, false, false, false, false, false, false]);
    const keys = ["2026-10", "fee:2026-10", "inv:2026-10", "w:2026-10-19", "w:2026-10-26", "d:2026-10-31", "2026-11", "w:2026-11-02", "d:2026-11-01"];
    for (const [index, key] of keys.entries()) {
      await executeSql("INSERT INTO supplier_settlements (id, supplierName, month, status, saleAmount, commission, payoutAmount, commissionRate, createdAt, updatedAt) VALUES (?, ?, ?, 'paid', 0, 0, 0, 0, ?, ?)", [`r-${index}`, SPRING, key, new Date().toISOString(), new Date().toISOString()]);
    }
    for (const key of [`supplier_paid:w:2026-10-19|${SPRING}`, `supplier_paid:w:2026-10-26|${SPRING}`, `supplier_paid:2026-11|${SPRING}`, `supplier_goods_invoice:2026-10|${SPRING}`, `supplier_goods_invoice:w:2026-11-02|${SPRING}`]) {
      await executeSql("INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, '{}', ?)", [key, new Date().toISOString()]);
    }
    await seedSpring();
    const result = await runSettlementStartCleanup();
    expect(result).toMatchObject({ records: 5, paid: 1, goodsInvoices: 1 });
    expect(result.periods).toEqual(["2026-10", "d:2026-10-31", "fee:2026-10", "inv:2026-10", "w:2026-10-19"]);
    const left = (await executeSql("SELECT month FROM supplier_settlements ORDER BY month")).rows.map((row) => String((row as unknown as { month: string }).month));
    expect(left).toEqual(["2026-11", "d:2026-11-01", "w:2026-10-26", "w:2026-11-02"]);
    const store = (await executeSql("SELECT key FROM baljuora_sync_store WHERE key LIKE 'supplier_paid:%' OR key LIKE 'supplier_goods_invoice:%' ORDER BY key")).rows.map((row) => String((row as unknown as { key: string }).key));
    expect(store).toEqual([`supplier_goods_invoice:w:2026-11-02|${SPRING}`, `supplier_paid:2026-11|${SPRING}`, `supplier_paid:w:2026-10-26|${SPRING}`]);
    // 판매 줄(10월 27일 주문 포함)은 지우지 않음 — 11월 반품 계산에 필요
    const lines = (await executeSql("SELECT count(*) AS count FROM baljuora_sales_lines")).rows[0] as unknown as { count: number };
    expect(Number(lines.count)).toBe(27);
    // 다시 돌려도 지울 것 없음
    expect(await runSettlementStartCleanup()).toMatchObject({ records: 0, paid: 0, goodsInvoices: 0 });
  });
});
