// 매출 분석(2026-12-07 관리자 요청 "통계 메뉴에 하나 더 — 월별·일별·지정 기간별, 막대·선 그래프, 작년 대비·전월 대비 · 상품/공급사/가격 방향") 화면과
// 운영 홈 '일별 매출 현황' 칸(cafe24 일별 매출 현황처럼: 오늘 포함 4일 결제·환불 + 7일·30일 평균·합계, '+ 칸 추가'로 넣음).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, seoulDateKey } from "@repo/shared/supplier-portal";
import { EMPTY_METRICS, type AnalysisMetrics } from "@repo/shared/sales-analysis";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { SalesAnalysisAdmin } from "@/pages/admin/SalesAnalysisAdmin";
import { SalesDailyStatusWidget, syncStampText } from "@/pages/admin/sales-daily-status";
import { niceMax } from "@/pages/admin/sales-analysis-chart";
import { DEFAULT_HOME_LAYOUT, HOME_WIDGETS, HOME_WIDGET_ICONS } from "@/pages/admin/AdminHomeBoard";
import type { SalesAnalysisData } from "@/pages/admin/sales-analysis-types";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  toastMock.error.mockReset();
  window.localStorage.clear();
});

const metrics = (partial: Partial<AnalysisMetrics>): AnalysisMetrics => ({ ...EMPTY_METRICS, ...partial });
const addTwo = (a: AnalysisMetrics, b: AnalysisMetrics): AnalysisMetrics => ({ pay: a.pay + b.pay, payCount: a.payCount + b.payCount, refund: a.refund + b.refund, refundCount: a.refundCount + b.refundCount, net: a.net + b.net, purchase: a.purchase + b.purchase, quantity: a.quantity + b.quantity });
const OCT = metrics({ pay: 500_000, payCount: 50, refund: 20_000, refundCount: 2, net: 480_000, purchase: 400_000, quantity: 60 });
const NOV = metrics({ pay: 1_000_000, payCount: 100, refund: 50_000, refundCount: 5, net: 950_000, purchase: 800_000, quantity: 120 });
const DEC = metrics({ pay: 300_000, payCount: 30, refund: 10_000, refundCount: 1, net: 290_000, purchase: 240_000, quantity: 35 });
const indicators = { buyers: 8, products: 20, suppliers: 4, newBuyers: 2, newProducts: 3, gross: 900_000, orderedQuantity: 100, topSuppliers: [{ name: "봄날농원", net: 400_000 }] };

function monthData(): SalesAnalysisData {
  const total = metrics({ pay: 1_800_000, payCount: 180, refund: 80_000, refundCount: 8, net: 1_720_000, purchase: 1_440_000, quantity: 215 });
  return {
    unit: "month",
    from: "2026-10-01",
    to: "2026-12-07",
    requestedTo: "2026-12-07",
    today: "2026-12-07",
    trimmed: false,
    hasData: true,
    lite: false,
    coverage: { first: "2026-10-01", last: "2026-12-07", syncedThrough: "2026-12-07" },
    sync: { at: "2026-12-06T16:10:00.000Z", jobId: "j-1", start: "2026-11-01", end: "2026-12-07", complete: true, lines: 180, buyers: 9, error: null },
    basisText: "배송비 포함 · 주문 상품 줄 수",
    rows: [
      { key: "2026-10", start: "2026-10-01", end: "2026-10-31", partial: false, metrics: OCT, previous: null, lastYear: null, previousSpan: { start: "2026-09-01", end: "2026-09-30" }, lastYearSpan: { start: "2025-10-01", end: "2025-10-31" }, previousCoverage: "none", lastYearCoverage: "none", indicators },
      { key: "2026-11", start: "2026-11-01", end: "2026-11-30", partial: false, metrics: NOV, previous: OCT, lastYear: null, previousSpan: { start: "2026-10-01", end: "2026-10-31" }, lastYearSpan: { start: "2025-11-01", end: "2025-11-30" }, previousCoverage: "full", lastYearCoverage: "none", indicators },
      { key: "2026-12", start: "2026-12-01", end: "2026-12-07", partial: true, metrics: DEC, previous: metrics({ pay: 260_000, payCount: 26, refund: 10_000, refundCount: 1, net: 250_000 }), lastYear: null, previousSpan: { start: "2026-11-01", end: "2026-11-07" }, lastYearSpan: { start: "2025-12-01", end: "2025-12-07" }, previousCoverage: "full", lastYearCoverage: "none", indicators }
    ],
    totals: { current: total, previous: null, lastYear: null, previousSpan: { start: "2026-07-01", end: "2026-09-07" }, lastYearSpan: { start: "2025-10-01", end: "2025-12-07" }, previousCoverage: "none", lastYearCoverage: "none" },
    snapshots: { current: { metrics: total, gross: 1_700_000, orderedQuantity: 230, buyers: 9, products: 28, suppliers: 5, newBuyers: 9, newProducts: 28, newProductNet: 1_720_000, topSuppliers: [{ name: "봄날농원", net: 600_000 }, { name: "바다수산", net: 300_000 }] }, previous: null },
    catalog: { visible: 40, soldVisible: 28 }
  };
}

function renderPage() {
  return render(<MemoryRouter><SalesAnalysisAdmin /></MemoryRouter>);
}

describe("관리자 > 매출 분석", () => {
  it("월별: 숫자 카드·증감추이(전월 대비)·기간별 표(최근부터·합계)·방향 잡기, 작년 자료가 없으면 24개월 불러오기 안내", async () => {
    apiFetch.mockImplementation(async (path: string) => (path.startsWith("/baljuora/admin/sales/analysis") ? json(monthData()) : json({})));
    const { container } = renderPage();
    await screen.findByText("통계 그래프");
    expect(apiFetch.mock.calls[0][0]).toMatch(/^\/baljuora\/admin\/sales\/analysis\?unit=month&from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/);
    expect((screen.getByRole("tab", { name: "월별 매출" })).getAttribute("aria-selected")).toBe("true");
    const kpis = container.querySelector(".sa-an-kpis") as HTMLElement;
    expect(within(kpis).getByText("1,720,000원")).toBeTruthy();
    expect(within(kpis).getByText("1,800,000원")).toBeTruthy();
    expect(within(kpis).getAllByText("이전 같은 기간 자료 없음").length).toBeGreaterThan(0);

    // 증감추이: 이번 달(1~7일) 290,000 ↔ 지난달 같은 날짜 250,000 → ▲ 16%
    const trend = container.querySelector(".sa-an-trend") as HTMLElement;
    expect(within(trend).getByText("전월 대비")).toBeTruthy();
    expect(within(trend).getByText("▲ 16%")).toBeTruthy();

    // 기간별 표: 2026-12(지금까지) → 2026-11 → 2026-10 → 합계, 10월은 전월 자료 없음
    const table = container.querySelector(".sa-an-table") as HTMLElement;
    const rows = Array.from(table.querySelectorAll(".sa-an-table-row:not(.is-head)"));
    expect(rows.map((row) => row.querySelector(".sa-an-cell-period strong")?.textContent)).toEqual(["2026-12", "2026-11", "2026-10", "합계"]);
    expect(within(rows[0] as HTMLElement).getByText("지금까지")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("전월 ▲ 97.9%")).toBeTruthy();
    expect(within(rows[2] as HTMLElement).getByText("전월 자료 없음")).toBeTruthy();

    // 방향 잡기: 이전 기간 자료가 없어 비교 대신 안내 · 공개 상품 70% 팔림 → 상품을 더 넣어 볼 때
    expect(screen.getByText("견줄 이전 기간 자료가 없어요")).toBeTruthy();
    expect(screen.getByText("등록한 상품이 잘 팔려요 — 상품을 더 넣어 볼 때")).toBeTruthy();
    expect(screen.getByText("공개 40개 중 28개")).toBeTruthy();

    // 작년 자료 없음 → 안내 + 불러오기 칸 기간 기본 '최근 24개월'
    expect(screen.getByText(/작년 같은 기간 주문 자료가 DB센터에 없어/)).toBeTruthy();
    const sync = container.querySelector("#sales-analysis-sync") as HTMLElement;
    const select = within(sync).getByRole("combobox") as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("24"));
    expect(within(select).getByRole("option", { name: "최근 24개월" })).toBeTruthy();
  });

  it("견줄 기간이 자료 중간부터(일부 자료)면 증감을 회색으로 참고만 · 방향 잡기도 늘었다고 하지 않음", async () => {
    const half = metrics({ pay: 900_000, payCount: 90, refund: 40_000, refundCount: 4, net: 860_000, purchase: 720_000, quantity: 100 });
    const base = monthData();
    const data: SalesAnalysisData = {
      ...base,
      totals: { ...base.totals!, previous: half, previousCoverage: "partial" },
      snapshots: { current: base.snapshots!.current, previous: { ...base.snapshots!.current, metrics: half, buyers: 4, products: 12, suppliers: 3 } }
    };
    apiFetch.mockImplementation(async (path: string) => (path.startsWith("/baljuora/admin/sales/analysis") ? json(data) : json({})));
    const { container } = renderPage();
    await screen.findByText("통계 그래프");
    const kpis = container.querySelector(".sa-an-kpis") as HTMLElement;
    const badge = within(kpis).getAllByText(/이전 같은 기간 ▲ 100% · 일부 자료/)[0] as HTMLElement;
    expect(badge.classList.contains("is-partial")).toBe(true);
    expect(badge.classList.contains("is-good")).toBe(false);
    expect(screen.getByText("이전 기간은 자료가 일부만 있어요")).toBeTruthy();
    expect(screen.queryByText("매출이 늘고 있어요")).toBeNull();
    expect(screen.queryByText("주문하는 매출처가 늘었어요")).toBeNull();
    const direction = container.querySelector(".sa-an-direction") as HTMLElement;
    expect(within(direction).getAllByText(/· 일부 자료/).every((node) => node.classList.contains("is-partial"))).toBe(true);
  });

  it("그래프: 막대 ↔ 선, 숫자(순매출·결제·환불·건수) 바꾸기, 막대를 누르면 금액과 전기·작년 대비 말풍선", async () => {
    apiFetch.mockImplementation(async () => json(monthData()));
    const { container } = renderPage();
    await screen.findByText("통계 그래프");
    expect(container.querySelectorAll(".sa-an-bar:not(.is-last-year)")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /^선$/ }));
    expect(container.querySelector(".sa-an-chart.is-line polyline")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "결제" }));
    const novColumn = container.querySelectorAll(".sa-an-col")[1] as HTMLElement;
    fireEvent.click(novColumn);
    const tip = container.querySelector(".sa-an-tip") as HTMLElement;
    expect(tip.textContent).toContain("1,000,000원");
    expect(tip.textContent).toContain("전기 대비 ▲ 100%");
    expect(tip.textContent).toContain("작년 자료 없음");
    expect(niceMax(1_720_000)).toBe(2_000_000);
    expect(niceMax(27_000_000)).toBe(30_000_000);
    expect(niceMax(1_037_670)).toBe(1_200_000);
    expect(niceMax(30, true)).toBe(32);
    expect(niceMax(50, true)).toBe(60);
    expect(niceMax(3, true)).toBe(4);
    expect(niceMax(0)).toBe(1);
  });

  it("일별로 바꾸면 그 묶음으로 다시 부르고 이 기기에 기억 · 월별 직접 고르기는 시작월~종료월", async () => {
    apiFetch.mockImplementation(async (path: string) => json({ ...monthData(), unit: path.includes("unit=day") ? "day" : "month" }));
    renderPage();
    await screen.findByText("통계 그래프");
    fireEvent.click(screen.getByRole("button", { name: "직접 고르기" }));
    expect(screen.getByRole("combobox", { name: "시작월 연도" })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "시작월 월" }), { target: { value: "03" } });
    await waitFor(() => expect(apiFetch.mock.calls.some((call) => /unit=month&from=\d{4}-03-01/.test(String(call[0])))).toBe(true));
    fireEvent.click(screen.getByRole("tab", { name: "일별 매출" }));
    await waitFor(() => expect(apiFetch.mock.calls.some((call) => String(call[0]).includes("unit=day"))).toBe(true));
    expect(window.localStorage.getItem("doogo:sales-analysis-unit")).toBe("day");
    expect((screen.getByRole("button", { name: "30일" })).getAttribute("aria-pressed")).toBe("true");
  });

  it("일별: 오늘은 아직 끝나지 않아 '오늘(지금까지)' · 전일 대비는 회색 참고 · 표에 '지금까지'", async () => {
    window.localStorage.setItem("doogo:sales-analysis-unit", "day");
    const today = seoulDateKey();
    const yesterday = addDays(today, -1);
    const full = metrics({ pay: 600_000, payCount: 30, refund: 20_000, refundCount: 1, net: 580_000, purchase: 500_000, quantity: 40 });
    const morning = metrics({ pay: 200_000, payCount: 10, refund: 0, net: 200_000, purchase: 170_000, quantity: 12 });
    const day = (date: string, value: AnalysisMetrics, previous: AnalysisMetrics | null) => ({
      key: date, start: date, end: date, partial: false, metrics: value, previous, lastYear: null,
      previousSpan: { start: addDays(date, -1), end: addDays(date, -1) }, lastYearSpan: { start: addDays(date, -364), end: addDays(date, -364) },
      previousCoverage: previous ? "full" as const : "none" as const, lastYearCoverage: "none" as const, indicators
    });
    const data: SalesAnalysisData = {
      ...monthData(), unit: "day", from: yesterday, to: today, requestedTo: today, today,
      coverage: { first: addDays(today, -40), last: today, syncedThrough: today },
      rows: [day(yesterday, full, full), day(today, morning, full)],
      totals: { ...monthData().totals!, current: addTwo(full, morning), previousCoverage: "none", previous: null }
    };
    apiFetch.mockImplementation(async (path: string) => (path.startsWith("/baljuora/admin/sales/analysis") ? json(data) : json({})));
    const { container } = renderPage();
    await screen.findByText("통계 그래프");
    const trend = container.querySelector(".sa-an-trend") as HTMLElement;
    expect(within(trend).getByText("오늘(지금까지)")).toBeTruthy();
    const drop = within(trend).getAllByText("▼ 65.5%")[0] as HTMLElement;
    expect(drop.classList.contains("is-partial")).toBe(true);
    expect(within(trend).getByText(/오늘은 아직 끝나지 않아/)).toBeTruthy();
    const table = container.querySelector(".sa-an-table") as HTMLElement;
    const firstRow = table.querySelector(".sa-an-table-row:not(.is-head)") as HTMLElement;
    expect(within(firstRow).getByText("지금까지")).toBeTruthy();
    expect((within(firstRow).getByText("전일 ▼ 65.5%") as HTMLElement).classList.contains("is-partial")).toBe(true);
    // 어제 줄은 끝난 하루 — 색 그대로
    const secondRow = table.querySelectorAll(".sa-an-table-row:not(.is-head)")[1] as HTMLElement;
    expect((within(secondRow).getByText("전일 − 0%") as HTMLElement).classList.contains("is-flat")).toBe(true);
    // 그래프: 오늘 기둥은 연한 색(일부 기간)
    const cols = container.querySelectorAll(".sa-an-col");
    expect(cols[cols.length - 1].classList.contains("is-partial")).toBe(true);
    expect(cols[0].classList.contains("is-partial")).toBe(false);
  });

  it("주문이 하나도 없으면 불러오기 안내", async () => {
    apiFetch.mockImplementation(async () => json({ ...monthData(), hasData: false, rows: [], totals: undefined, snapshots: undefined, coverage: { first: null, last: null, syncedThrough: null } }));
    renderPage();
    expect(await screen.findByText("아직 불러온 주문이 없어요.")).toBeTruthy();
  });
});

describe("운영 홈 '일별 매출 현황' 칸", () => {
  const today = seoulDateKey();
  function liteData(syncedThrough: string): SalesAnalysisData {
    const rows = Array.from({ length: 30 }, (_, index) => {
      const date = addDays(today, index - 29);
      return { key: date, start: date, end: date, partial: false, metrics: metrics({ pay: (index + 1) * 1000, payCount: 1, refund: index === 29 ? 500 : 0, refundCount: index === 29 ? 1 : 0, net: (index + 1) * 1000 - (index === 29 ? 500 : 0) }) };
    });
    return { ...monthData(), unit: "day", lite: true, from: addDays(today, -29), to: today, requestedTo: today, rows, totals: undefined, snapshots: undefined, catalog: undefined, coverage: { first: addDays(today, -400), last: syncedThrough, syncedThrough } };
  }

  it("칸 목록에 있고 기본 배치에는 없음(+ 칸 추가로 넣음)", () => {
    expect(HOME_WIDGETS.find((widget) => widget.id === "sales-daily-status")).toMatchObject({ title: "일별 매출 현황", size: "half" });
    expect(DEFAULT_HOME_LAYOUT).not.toContain("sales-daily-status");
    expect(HOME_WIDGET_ICONS["sales-daily-status"]).toBe("receipt");
  });

  it("오늘 포함 4일 결제·환불(금액·건) · 오늘 줄 강조 · 7일·30일 평균과 합계 · 마지막 주문 동기화 시각 기준", async () => {
    apiFetch.mockImplementation(async () => json(liteData(today)));
    const { container } = render(<MemoryRouter><SalesDailyStatusWidget icon={null} /></MemoryRouter>);
    await screen.findByText("7일 합계");
    expect(apiFetch.mock.calls[0][0]).toBe(`/baljuora/admin/sales/analysis?unit=day&from=${addDays(today, -29)}&to=${today}&lite=1`);
    const dayRows = Array.from(container.querySelectorAll(".sds-row:not(.is-head):not(.is-summary)"));
    expect(dayRows).toHaveLength(4);
    const todayRow = dayRows[3] as HTMLElement;
    expect(todayRow.classList.contains("is-today")).toBe(true);
    expect(within(todayRow).getByText("오늘")).toBeTruthy();
    expect(within(todayRow).getByText("30,000원")).toBeTruthy();
    expect(within(todayRow).getByText("500원")).toBeTruthy();
    const summary = (label: string) => screen.getByText(label).closest(".sds-row") as HTMLElement;
    expect(within(summary("7일 합계")).getByText("189,000원")).toBeTruthy();
    expect(within(summary("7일 평균")).getByText("27,000원")).toBeTruthy();
    expect(within(summary("7일 평균")).getByText("1건")).toBeTruthy();
    expect(within(summary("30일 합계")).getByText("465,000원")).toBeTruthy();
    expect(within(summary("30일 평균")).getByText("15,500원")).toBeTruthy();
    expect(screen.getByText("12월 07일 01:10 기준")).toBeTruthy();
    expect(screen.queryByText(/오늘 주문은 운영 홈/)).toBeNull();
    expect((screen.getByRole("link", { name: /매출 분석/ })).getAttribute("href")).toBe("/admin/salesAnalysis");
  });

  it("마지막 주문 동기화가 어제까지면 '오늘 주문은 주문 동기화를 하면 들어와요'", async () => {
    apiFetch.mockImplementation(async () => json(liteData(addDays(today, -1))));
    render(<MemoryRouter><SalesDailyStatusWidget icon={null} /></MemoryRouter>);
    expect(await screen.findByText(/오늘 주문은 운영 홈 ‘주문 동기화’를 하면 들어와요/)).toBeTruthy();
    expect(syncStampText(null)).toBe("주문 동기화 전");
  });
});
