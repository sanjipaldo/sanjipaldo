// 판매 현황 '월별 매출'(2026-12-28 관리자 요청 "여기에 월별로 매출표가 나왔으면 좋겠어. 월별로 증가 추이를 보기 위함이니까, 년도 / 월별로 그래프(바) 형태로"):
// 공용 규칙(연도 고르기 · 12달 칸 상태 · 견줄 기간)과 GET /api/baljuora/admin/sales/monthly(테스트용 임시 DB에 판매 줄을 직접 넣음 — 금액은 지어낸 숫자).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  monthlySalesThrough,
  monthlySalesTotalSpans,
  monthlySalesYears,
  pickMonthlySalesYear,
  planMonthlySales,
  shiftMonths,
  type MonthlySalesView
} from "@repo/shared/sales-analysis";
import { addDays, monthRange, nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";

process.env.SKYBASE_DB_ENDPOINT = `file:${join(mkdtempSync(join(tmpdir(), "sales-monthly-")), "test.db")}`;
const { default: app } = await import("../_core/create-app");
const { executeSql } = await import("../_core/db");
const { applyMigrations, fetchWithAuth, resetDatabase, signUpAndGetToken } = await import("../_test/helpers");

describe("월별 매출 공용 규칙", () => {
  it("연도: 올해부터 첫 판매 줄이 있는 해까지(최대 10개) · 주소 year는 고를 수 있는 해만", () => {
    expect(monthlySalesYears("2024-05-03", "2026-12-28")).toEqual([2026, 2025, 2024]);
    expect(monthlySalesYears(null, "2026-12-28")).toEqual([2026]);
    expect(monthlySalesYears("2010-01-01", "2026-12-28")).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017]);
    const years = [2026, 2025, 2024];
    expect(pickMonthlySalesYear("2025", years)).toBe(2025);
    expect(pickMonthlySalesYear(" 2024 ", years)).toBe(2024);
    expect(pickMonthlySalesYear("2030", years)).toBe(2026);
    expect(pickMonthlySalesYear("20251", years)).toBe(2026);
    expect(pickMonthlySalesYear("abc", years)).toBe(2026);
    expect(pickMonthlySalesYear(null, years)).toBe(2026);
  });

  it("센 마지막 날: 오늘과 마지막 주문 동기화 날 중 이른 날", () => {
    expect(monthlySalesThrough("2026-12-28", "2026-12-27")).toBe("2026-12-27");
    expect(monthlySalesThrough("2026-12-28", null)).toBe("2026-12-28");
    expect(monthlySalesThrough("2026-12-28", "2026-12-30")).toBe("2026-12-28");
  });

  it("12달 칸: 다 지난 달 · 지금 달(같은 날짜만큼 견줌) · 자료 전 · 일부 자료", () => {
    const rows = planMonthlySales({ year: 2026, today: "2026-12-28", through: "2026-12-28", first: "2025-03-10" });
    expect(rows).toHaveLength(12);
    expect(rows.slice(0, 11).every((row) => row.state === "done" && row.coverage === "full")).toBe(true);
    expect(rows[11]).toMatchObject({
      key: "2026-12",
      month: 12,
      start: "2026-12-01",
      end: "2026-12-28",
      state: "partial",
      coverage: "full",
      previousSpan: { start: "2026-11-01", end: "2026-11-28" },
      previousCoverage: "full",
      lastYearSpan: { start: "2025-12-01", end: "2025-12-28" },
      lastYearCoverage: "full"
    });
    // 1월의 전월 = 작년 12월(다 있음) · 1월의 작년 같은 달 = 첫 판매 줄 전 · 3월의 작년 같은 달 = 첫 판매 줄이 중간
    expect(rows[0]).toMatchObject({ previousSpan: { start: "2025-12-01", end: "2025-12-31" }, previousCoverage: "full", lastYearSpan: { start: "2025-01-01", end: "2025-01-31" }, lastYearCoverage: "none" });
    expect(rows[2]).toMatchObject({ lastYearSpan: { start: "2025-03-01", end: "2025-03-31" }, lastYearCoverage: "partial" });

    // 첫 판매 줄이 그 해 중간이면: 앞 달은 자료 전, 그 달은 일부 자료
    const firstYear = planMonthlySales({ year: 2025, today: "2026-12-28", through: "2026-12-28", first: "2025-03-10" });
    expect(firstYear.map((row) => row.coverage).slice(0, 4)).toEqual(["none", "none", "partial", "full"]);
    expect(firstYear.every((row) => row.state === "done")).toBe(true);
  });

  it("마지막 주문 동기화가 달 중간까지면 그날까지만 · 그 뒤 달은 '아직 안 불러옴' · 오지 않은 달은 '안 온 달'", () => {
    const rows = planMonthlySales({ year: 2026, today: "2026-06-15", through: "2026-05-20", first: "2025-01-01" });
    expect(rows[4]).toMatchObject({ key: "2026-05", state: "partial", end: "2026-05-20", previousSpan: { start: "2026-04-01", end: "2026-04-20" } });
    expect(rows[5]).toMatchObject({ key: "2026-06", state: "pending", coverage: "none", previousCoverage: "none", lastYearCoverage: "none" });
    expect(rows.slice(6).every((row) => row.state === "future" && row.coverage === "none")).toBe(true);
    // 말일에 끝난 달은 온전한 달(전월 전체와 견줌)
    const monthEnd = planMonthlySales({ year: 2026, today: "2026-03-31", through: "2026-03-31", first: "2025-01-01" });
    expect(monthEnd[2]).toMatchObject({ state: "done", end: "2026-03-31", previousSpan: { start: "2026-02-01", end: "2026-02-28" } });
  });

  it("고른 해 합계 기간 · 작년 같은 기간", () => {
    expect(monthlySalesTotalSpans(2026, "2026-12-28", "2025-03-10")).toEqual({
      currentSpan: { start: "2026-01-01", end: "2026-12-28" },
      currentCoverage: "full",
      lastYearSpan: { start: "2025-01-01", end: "2025-12-28" },
      lastYearCoverage: "partial"
    });
    expect(monthlySalesTotalSpans(2025, "2026-12-28", "2025-03-10").currentSpan).toEqual({ start: "2025-01-01", end: "2025-12-31" });
    expect(monthlySalesTotalSpans(2027, "2026-12-28", "2025-03-10").currentSpan).toBeNull();
  });
});

const today = seoulDateKey();
const month = today.slice(0, 7);
const thisYear = Number(today.slice(0, 4));
const monthStart = `${month}-01`;
const monthEnd = monthRange(month).end;
const previousMonth = nextMonthKey(month, -1);
const previousMonthEnd = monthRange(previousMonth).end;
const lastMonthSameDay = shiftMonths(today, -1);
const lastYearSameDay = shiftMonths(today, -12);
const longAgo = shiftMonths(today, -30);

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["baljuora_sync_jobs", "baljuora_sync_store", "baljuora_sales_lines", "baljuora_buyers"]) await executeSql(`DELETE FROM ${table}`);
});

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

async function api<T>(admin: string, path: string) {
  const res = await fetchWithAuth(app, admin, path, { method: "GET" });
  const parsed = (await res.json()) as { ok: boolean; data: T };
  return { status: res.status, data: parsed.data };
}

type Seed = { id: string; date: string; status?: string; quantity: number; net: number; price: number; ship?: number };
// 순매출(실매출) = 공급가 × 남은 수량 + 배송비 — 주문대기 줄은 매출 아님, 전량 반품 줄은 0원
const seeds: Seed[] = [
  { id: "t-1", date: today, quantity: 2, net: 2, price: 10000, ship: 3000 },
  { id: "t-2", date: today, quantity: 1, net: 0, price: 5000 },
  { id: "t-3", date: today, status: "pending", quantity: 9, net: 9, price: 10000 },
  { id: "d-1", date: monthStart, quantity: 1, net: 1, price: 4000 },
  { id: "m-1", date: lastMonthSameDay, quantity: 1, net: 1, price: 10000 },
  { id: "m-2", date: previousMonthEnd, quantity: 1, net: 1, price: 6000 },
  { id: "y-1", date: lastYearSameDay, quantity: 1, net: 1, price: 7000 },
  { id: "z-1", date: longAgo, quantity: 1, net: 1, price: 1000 }
];
const netOf = (seed: Seed) => (seed.status === "pending" ? 0 : seed.price * seed.net + (seed.net > 0 ? seed.ship ?? 0 : 0));
const netBetween = (start: string, end: string) => seeds.filter((seed) => seed.date >= start && seed.date <= end).reduce((sum, seed) => sum + netOf(seed), 0);

async function seed() {
  for (const value of seeds) {
    await executeSql(
      "INSERT INTO baljuora_sales_lines (id, orderId, saleDate, status, productId, baljuoraProductId, productName, supplierName, sellerId, sellerName, quantity, netQuantity, unitPrice, unitCost, amount, costAmount, salesShippingFee, purchaseShippingFee) VALUES (?, ?, ?, ?, NULL, ?, ?, '봄날농원', 's1', 's1', ?, ?, ?, ?, ?, ?, ?, 0)",
      [value.id, `o-${value.id}`, value.date, value.status ?? "delivered", `bj-${value.id}`, `상품 ${value.id}`, value.quantity, value.net, value.price, Math.round(value.price * 0.8), value.price * value.net, Math.round(value.price * 0.8) * value.net, value.ship ?? 0]
    );
  }
}

describe("GET /api/baljuora/admin/sales/monthly", () => {
  it("올해 1~12월: 지금 달 순매출 = 판매 현황 판매 금액 · 전월은 같은 날짜만큼 · 작년 같은 달 · 오지 않은 달은 비움", async () => {
    const admin = await adminToken();
    await seed();
    const res = await api<MonthlySalesView>(admin, "/api/baljuora/admin/sales/monthly");
    expect(res.status).toBe(200);
    const view = res.data;
    expect(view.year).toBe(thisYear);
    expect(view.years).toEqual(monthlySalesYears(longAgo, today));
    expect(view.hasData).toBe(true);
    expect(view.through).toBe(today);
    expect(view.coverage).toEqual({ first: longAgo, last: today, syncedThrough: today });
    expect(view.basisText).toBeTruthy();
    expect(view.rows).toHaveLength(12);

    const currentIndex = Number(month.slice(5)) - 1;
    const current = view.rows[currentIndex];
    const isMonthEnd = today === monthEnd;
    expect(current).toMatchObject({ key: month, start: monthStart, end: today, state: isMonthEnd ? "done" : "partial", coverage: "full" });
    // 오늘: 사과 2개 + 배송비 = 23,000(주문대기·전량 반품은 빼고) + 1일 4,000(오늘이 1일이면 같은 날)
    expect(current.metrics?.net).toBe(netBetween(monthStart, today));
    expect(current.metrics?.refund).toBe(5000);

    // 판매 현황 합계와 같은 숫자
    const summary = await api<{ totals: { amount: number } }>(admin, `/api/baljuora/admin/sales/summary?from=${monthStart}&to=${today}`);
    expect(summary.data.totals.amount).toBe(current.metrics?.net);

    // 전월: 지금 달이 진행 중이면 전월 같은 날짜까지만(말일 6,000원은 그 날짜를 지났을 때만), 말일이면 전월 전체
    const previousEnd = isMonthEnd ? previousMonthEnd : lastMonthSameDay;
    expect(current.previousSpan).toEqual({ start: `${previousMonth}-01`, end: previousEnd });
    expect(current.previous?.net).toBe(netBetween(`${previousMonth}-01`, previousEnd));
    expect(current.lastYear?.net).toBe(7000);
    expect(current.lastYearCoverage).toBe("full");

    // 전월 칸(같은 해일 때): 전월 전체 = 10,000 + 말일 6,000
    if (currentIndex > 0) {
      const previousRow = view.rows[currentIndex - 1];
      expect(previousRow).toMatchObject({ key: previousMonth, state: "done", end: previousMonthEnd });
      expect(previousRow.metrics?.net).toBe(netBetween(`${previousMonth}-01`, previousMonthEnd));
    }
    // 오지 않은 달은 금액 없음
    for (const row of view.rows.slice(currentIndex + 1)) expect(row).toMatchObject({ state: "future", metrics: null, previous: null, lastYear: null });

    // 고른 해 합계 = 1월 1일 ~ 오늘 · 작년 같은 기간
    expect(view.total.currentSpan).toEqual({ start: `${thisYear}-01-01`, end: today });
    expect(view.total.current?.net).toBe(netBetween(`${thisYear}-01-01`, today));
    expect(view.total.lastYear?.net).toBe(netBetween(`${thisYear - 1}-01-01`, lastYearSameDay));
  });

  it("작년(year=)은 12달 모두 다 지난 달 · 고를 수 없는 해는 올해 · 자료 전 달은 금액 없음", async () => {
    const admin = await adminToken();
    await seed();
    const last = await api<MonthlySalesView>(admin, `/api/baljuora/admin/sales/monthly?year=${thisYear - 1}`);
    expect(last.data.year).toBe(thisYear - 1);
    expect(last.data.rows.every((row) => row.state === "done")).toBe(true);
    const sameMonthLastYear = last.data.rows[Number(lastYearSameDay.slice(5, 7)) - 1];
    expect(sameMonthLastYear.metrics?.net).toBe(netBetween(monthRange(lastYearSameDay.slice(0, 7)).start, monthRange(lastYearSameDay.slice(0, 7)).end));
    expect(last.data.total.currentSpan).toEqual({ start: `${thisYear - 1}-01-01`, end: `${thisYear - 1}-12-31` });

    const oldest = await api<MonthlySalesView>(admin, `/api/baljuora/admin/sales/monthly?year=${longAgo.slice(0, 4)}`);
    const firstMonth = Number(longAgo.slice(5, 7));
    // 첫 판매 줄이 있는 달 앞은 자료 전(0원이 아니라 모름)
    for (const row of oldest.data.rows.slice(0, firstMonth - 1)) expect(row).toMatchObject({ coverage: "none", metrics: null });
    expect(oldest.data.rows[firstMonth - 1].metrics?.net).toBe(1000);

    const wrong = await api<MonthlySalesView>(admin, "/api/baljuora/admin/sales/monthly?year=1999");
    expect(wrong.data.year).toBe(thisYear);
  });

  it("마지막 주문 동기화가 어제까지면 어제까지만 셈(오늘 줄은 아직 안 불러온 날)", async () => {
    const admin = await adminToken();
    await seed();
    const yesterday = addDays(today, -1);
    await executeSql("INSERT INTO baljuora_sync_store (key, value) VALUES ('sales_state', ?)", [JSON.stringify({ at: `${yesterday}T03:00:00.000Z`, jobId: "j-1", start: `${previousMonth}-01`, end: yesterday, complete: true, lines: 10, buyers: 3, error: null })]);
    const res = await api<MonthlySalesView>(admin, "/api/baljuora/admin/sales/monthly");
    expect(res.data.through).toBe(yesterday);
    expect(res.data.coverage.syncedThrough).toBe(yesterday);
    if (yesterday.slice(0, 7) !== month) return; // 오늘이 1일이면 지금 달은 통째로 '아직 안 불러옴'
    const current = res.data.rows[Number(month.slice(5)) - 1];
    expect(current).toMatchObject({ state: "partial", end: yesterday });
    expect(current.metrics?.net).toBe(netBetween(monthStart, yesterday));
    expect(current.previousSpan.end).toBe(shiftMonths(yesterday, -1));
  });

  it("판매가 없으면 hasData false · 12달 모두 금액 없음 · 올해만 · 로그인 없으면 401", async () => {
    const admin = await adminToken();
    const empty = await api<MonthlySalesView>(admin, "/api/baljuora/admin/sales/monthly");
    expect(empty.status).toBe(200);
    expect(empty.data.hasData).toBe(false);
    expect(empty.data.years).toEqual([thisYear]);
    expect(empty.data.rows).toHaveLength(12);
    expect(empty.data.rows.every((row) => row.metrics === null)).toBe(true);
    expect(empty.data.total.current).toBeNull();
    const anonymous = await app.fetch(new Request("http://localhost/api/baljuora/admin/sales/monthly"));
    expect(anonymous.status).toBe(401);
  });
});
