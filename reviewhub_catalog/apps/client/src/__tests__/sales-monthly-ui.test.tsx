// 판매 현황 '월별 매출' 막대 그래프(2026-12-28 관리자 요청 "여기에 월별로 매출표가 나왔으면 좋겠어. 월별로 증가 추이를 보기 위함이니까,
// 년도 / 월별로 그래프(바) 형태로"): 연도 고르기 · 12달 막대 · 전월 대비 칩 · 말풍선 · 표 · 불러오기 전/자료 없는 달 · 빈 화면 · 오류.
// 금액은 모두 지어낸 숫자입니다.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_METRICS,
  monthlySalesTotalSpans,
  monthlySalesYears,
  planMonthlySales,
  type AnalysisMetrics,
  type MonthlySalesCoverage,
  type MonthlySalesView
} from "@repo/shared/sales-analysis";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { SalesMonthlyCard } from "@/pages/admin/sales-monthly";

const NB = "\u00a0";
const PATH = "/baljuora/admin/sales/monthly";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}
/** 부를 때마다 새 응답(응답 본문은 한 번만 읽을 수 있음) */
function respondWith(view: MonthlySalesView) {
  apiFetch.mockImplementation(async () => json(view));
}
function later() {
  let resolve: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve: (response: Response) => resolve(response) };
}

const nameOf = (element: Element | null | undefined) => element?.getAttribute("aria-label") ?? null;
const attrOf = (element: Element | null | undefined, name: string) => element?.getAttribute(name) ?? null;
const hasClass = (element: Element | null | undefined, name: string) => Boolean(element?.classList.contains(name));

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  toastMock.error.mockReset();
  window.localStorage.clear();
});

/** 날짜별 실매출(지어낸 숫자)로 서버(getSalesMonthly)와 같은 모양의 응답을 만듦 */
function monthlyView(input: { year: number; today: string; through?: string; first: string | null; daily: Record<string, number> }): MonthlySalesView {
  const through = input.through ?? input.today;
  const sumOf = (span: { start: string; end: string } | null, coverage: MonthlySalesCoverage): AnalysisMetrics | null => {
    if (!span || coverage === "none") return null;
    const days = Object.entries(input.daily).filter(([day]) => day >= span.start && day <= span.end);
    const net = days.reduce((sum, [, value]) => sum + value, 0);
    return { ...EMPTY_METRICS, pay: net, payCount: days.length, net, quantity: days.length };
  };
  const plan = planMonthlySales({ year: input.year, today: input.today, through, first: input.first });
  const spans = monthlySalesTotalSpans(input.year, through, input.first);
  return {
    year: input.year,
    years: monthlySalesYears(input.first, input.today),
    today: input.today,
    through,
    hasData: input.first !== null,
    coverage: { first: input.first, last: input.first ? through : null, syncedThrough: input.first ? through : null },
    basisText: "배송비 포함 · 주문 상품 줄 수",
    rows: plan.map((row) => {
      const counted = row.state === "done" || row.state === "partial";
      return {
        ...row,
        metrics: counted ? sumOf({ start: row.start, end: row.end }, row.coverage) : null,
        previous: counted ? sumOf(row.previousSpan, row.previousCoverage) : null,
        lastYear: counted ? sumOf(row.lastYearSpan, row.lastYearCoverage) : null
      };
    }),
    total: {
      current: sumOf(spans.currentSpan, spans.currentCoverage),
      currentSpan: spans.currentSpan,
      currentCoverage: spans.currentCoverage,
      lastYear: sumOf(spans.lastYearSpan, spans.lastYearCoverage),
      lastYearSpan: spans.lastYearSpan,
      lastYearCoverage: spans.lastYearCoverage
    }
  };
}

// 판매 자료는 2025-03-15부터 · 달마다 20일에 한 줄(지어낸 금액)
const M = 1_000_000;
const DAILY: Record<string, number> = {
  "2025-03-20": 4 * M, "2025-04-20": 5 * M, "2025-05-20": 6 * M, "2025-06-20": 7 * M, "2025-07-20": 6 * M, "2025-08-20": 8 * M,
  "2025-09-20": 9 * M, "2025-10-20": 10 * M, "2025-11-20": 12 * M, "2025-12-20": 11 * M,
  "2026-01-20": 10 * M, "2026-02-20": 5 * M, "2026-03-20": 15 * M, "2026-04-20": 15 * M, "2026-05-20": 16 * M, "2026-06-20": 18 * M,
  "2026-07-20": 20 * M, "2026-08-20": 22 * M, "2026-09-20": 21 * M, "2026-10-20": 25 * M, "2026-11-20": 30 * M, "2026-12-20": 27 * M
};
const FIRST = "2025-03-15";
const TODAY = "2026-12-28";
const VIEW_2026 = monthlyView({ year: 2026, today: TODAY, first: FIRST, daily: DAILY });
const VIEW_2025 = monthlyView({ year: 2025, today: TODAY, first: FIRST, daily: DAILY });

const monthButton = (label: RegExp) => screen.getByRole("button", { name: label });
const card = () => screen.getByRole("region", { name: "월별 매출" });

describe("판매 현황 '월별 매출' 막대 그래프", () => {
  it("올해 1월~12월 막대 · 지금 달은 지금까지 · 전월 대비 칩 · 막대 위 금액은 가장 많이 판 달과 마지막 달만", async () => {
    respondWith(VIEW_2026);
    const { container } = render(<SalesMonthlyCard />);

    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());
    expect(apiFetch).toHaveBeenCalledWith(PATH, { silent: true });
    expect(within(card()).getByText(/2026년 1월 ~ 12월 실매출/)).toBeTruthy();

    // 연도 칩: 올해부터 자료가 있는 해까지
    const years = within(card()).getByRole("group", { name: "연도 고르기" });
    expect(within(years).getAllByRole("button").map((button) => button.textContent)).toEqual(["2026년", "2025년"]);
    expect(attrOf(within(years).getByRole("button", { name: "2026년" }), "aria-pressed")).toBe("true");

    // 12달 모두 누를 수 있는 칸(지금 달 포함)
    expect(within(card()).getAllByRole("button", { name: /^2026년 \d+월/ })).toHaveLength(12);

    // 화면 읽기 이름: 금액 · 주문 · 전월 대비 · 작년 같은 달
    expect(nameOf(monthButton(/^2026년 1월 /))).toBe(`2026년 1월 실매출 10,000,000원, 주문 1건, 전월보다 ▼${NB}9.1%, 작년 같은 달 자료 없음`);
    expect(nameOf(monthButton(/^2026년 2월 /))).toBe(`2026년 2월 실매출 5,000,000원, 주문 1건, 전월보다 ▼${NB}50%, 작년 같은 달 자료 없음`);
    // 작년 3월은 3월 15일부터 자료 → 일부 자료
    expect(nameOf(monthButton(/^2026년 3월 /))).toBe(`2026년 3월 실매출 15,000,000원, 주문 1건, 전월보다 ▲${NB}200%, 작년 같은 달 4,000,000원 · ▲${NB}275% · 일부 자료`);
    // 지금 달: 12월 1일~28일 · 전월·작년도 같은 날짜만큼
    expect(nameOf(monthButton(/^2026년 12월/))).toBe(`2026년 12월(12월 1일~28일 · 지금까지) 실매출 27,000,000원, 주문 1건, 전월 같은 기간보다 ▼${NB}10%, 작년 같은 기간 11,000,000원 · ▲${NB}145.5%`);

    // 칸 아래 칩(화살표 + 짧은 %)
    const febChip = monthButton(/^2026년 2월 /).querySelector(".sa-mo-chg");
    expect(hasClass(febChip, "is-bad")).toBe(true);
    expect(febChip?.textContent).toBe("▼50%");
    expect(hasClass(monthButton(/^2026년 3월 /).querySelector(".sa-mo-chg"), "is-good")).toBe(true);
    expect(monthButton(/^2026년 12월/).querySelector(".sa-mo-chg")?.textContent).toBe("▼10%");

    // 지금 달 막대는 옅은 색(is-part) · 다른 달은 진한 색 · 작년 같은 달은 뒤의 옅은 막대
    expect(hasClass(monthButton(/^2026년 12월/).querySelector(".sa-mo-bar.is-cur"), "is-part")).toBe(true);
    expect(hasClass(monthButton(/^2026년 11월/).querySelector(".sa-mo-bar.is-cur"), "is-part")).toBe(false);
    expect(monthButton(/^2026년 4월/).querySelector(".sa-mo-bar.is-ly")).toBeTruthy();
    expect(hasClass(monthButton(/^2026년 4월/).querySelector(".sa-mo-plot"), "has-ly")).toBe(true);
    expect(monthButton(/^2026년 1월 /).querySelector(".sa-mo-bar.is-ly")).toBeNull();
    expect(hasClass(monthButton(/^2026년 12월/), "is-now")).toBe(true);

    // 막대 위 금액: 가장 많이 판 달(11월) · 마지막으로 센 달(12월)만
    expect([...container.querySelectorAll(".sa-mo-val")].map((node) => node.textContent)).toEqual(["3,000만", "2,700만"]);

    // 범례 · 아래 합계 줄
    const legend = container.querySelector(".sa-mo-legend") as HTMLElement;
    expect(legend.textContent).toContain("2026년 실매출");
    expect(legend.textContent).toContain("작년 같은 달");
    expect(legend.textContent).toContain("12월은 28일까지");
    expect(legend.textContent).not.toContain("불러오기 전");
    const foot = container.querySelector(".sa-mo-foot") as HTMLElement;
    expect(foot.textContent).toBe(`합계 224,000,000원(1월 1일~12월 28일) · 월 평균 17,909,091원(다 지난 11개월) · 가장 많이 판 달 11월 30,000,000원 · 작년 같은 기간보다 ▲${NB}187.2% · 일부 자료`);
  });

  it("막대를 누르거나(휴대폰) 키보드로 가면 그 달 말풍선 · 다른 칸으로 옮기면 바뀌고 벗어나면 닫힘", async () => {
    respondWith(VIEW_2026);
    const { container } = render(<SalesMonthlyCard />);
    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());
    expect(container.querySelector(".sa-mo-tip")).toBeNull();

    fireEvent.click(monthButton(/^2026년 2월 /));
    let tip = container.querySelector(".sa-mo-tip") as HTMLElement;
    expect(attrOf(tip, "aria-hidden")).toBe("true");
    expect(tip.querySelector("span")?.textContent).toBe("2026년 2월");
    expect(tip.querySelector("strong")?.textContent).toBe("5,000,000원");
    expect(tip.textContent).toContain("주문 1건");
    expect(tip.textContent).toContain(`전월보다 ▼${NB}50%`);
    expect(tip.textContent).toContain("작년 같은 달 자료 없음");
    expect(hasClass(monthButton(/^2026년 2월 /), "is-active")).toBe(true);

    fireEvent.focus(monthButton(/^2026년 12월/));
    tip = container.querySelector(".sa-mo-tip") as HTMLElement;
    expect(tip.querySelector("span")?.textContent).toBe("2026년 12월 · 12월 1일~28일 · 지금까지");
    expect(tip.querySelector("strong")?.textContent).toBe("27,000,000원");
    expect(tip.textContent).toContain(`전월 같은 기간보다 ▼${NB}10%`);
    expect(tip.textContent).toContain(`작년 같은 기간 11,000,000원 · ▲${NB}145.5%`);
    expect(container.querySelectorAll(".sa-mo-col.is-active")).toHaveLength(1);

    fireEvent.blur(monthButton(/^2026년 12월/));
    expect(container.querySelector(".sa-mo-tip")).toBeNull();
  });

  it("'월별 숫자 표로 보기': 달마다 실매출·주문·전월 대비·작년 같은 달·작년 대비 + 합계 줄", async () => {
    respondWith(VIEW_2026);
    const { container } = render(<SalesMonthlyCard />);
    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());

    fireEvent.click(screen.getByText("월별 숫자 표로 보기"));
    const rows = [...container.querySelectorAll(".sa-mo-table tbody tr")] as HTMLElement[];
    expect(rows).toHaveLength(13);
    const cells = (row: HTMLElement) => [...row.querySelectorAll("td")].map((cell) => cell.textContent);
    expect(cells(rows[1])).toEqual(["2026년 2월", "5,000,000원", "1건", `▼${NB}50%`, "자료 없음", "자료 없음"]);
    expect(cells(rows[2])).toEqual(["2026년 3월", "15,000,000원", "1건", `▲${NB}200%`, "4,000,000원", `▲${NB}275% · 일부 자료`]);
    expect(cells(rows[11])).toEqual(["2026년 12월12월 1일~28일 · 지금까지", "27,000,000원", "1건", `▼${NB}10%`, "11,000,000원", `▲${NB}145.5%`]);
    expect(hasClass(rows[12], "sa-mo-total")).toBe(true);
    expect(cells(rows[12])).toEqual(["합계1월 1일~12월 28일", "224,000,000원", "12건", "-", "78,000,000원", `▲${NB}187.2% · 일부 자료`]);
    expect(container.querySelector(".sa-mo-basis")?.textContent).toContain("계산 기준: 배송비 포함 · 주문 상품 줄 수");
  });

  it("연도를 고르면 ?year=로 다시 읽음 · 읽는 동안 고른 칩이 켜짐 · 자료 전 달은 '자료 없음' · 자료가 달 중간부터인 달은 옅은 막대", async () => {
    const pending = later();
    apiFetch.mockImplementationOnce(async () => json(VIEW_2026));
    apiFetch.mockImplementationOnce(() => pending.promise);
    const { container } = render(<SalesMonthlyCard />);
    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "2025년" }));
    expect(apiFetch).toHaveBeenLastCalledWith(`${PATH}?year=2025`, { silent: true });
    expect(attrOf(screen.getByRole("button", { name: "2025년" }), "aria-pressed")).toBe("true");
    expect(attrOf(screen.getByRole("button", { name: "2026년" }), "aria-pressed")).toBe("false");
    // 읽는 동안 예전 막대는 흐리게
    expect(container.querySelector("[aria-busy='true']")).toBeTruthy();

    await act(async () => { pending.resolve(json(VIEW_2025)); });
    await waitFor(() => expect(monthButton(/^2025년 1월 /)).toBeTruthy());
    expect(within(card()).getByText(/2025년 1월 ~ 12월 실매출/)).toBeTruthy();
    expect(container.querySelector("[aria-busy='true']")).toBeNull();
    expect(nameOf(monthButton(/^2025년 1월 /))).toBe("2025년 1월 자료 없음");
    expect(nameOf(monthButton(/^2025년 2월 /))).toBe("2025년 2월 자료 없음");
    expect(monthButton(/^2025년 1월 /).querySelector(".sa-mo-bar")).toBeNull();
    // 3월은 15일부터 자료 · 전월(2월)은 자료 전이라 견주지 않음
    expect(nameOf(monthButton(/^2025년 3월/))).toBe("2025년 3월(자료가 3월 15일부터) 실매출 4,000,000원, 주문 1건, 전월보다 자료 없음, 작년 같은 달 자료 없음");
    expect(hasClass(monthButton(/^2025년 3월/).querySelector(".sa-mo-bar.is-cur"), "is-part")).toBe(true);
    // 4월은 견줄 3월이 일부 자료
    expect(nameOf(monthButton(/^2025년 4월/))).toBe(`2025년 4월 실매출 5,000,000원, 주문 1건, 전월보다 ▲${NB}25% · 일부 자료, 작년 같은 달 자료 없음`);
    expect(hasClass(monthButton(/^2025년 4월/).querySelector(".sa-mo-chg"), "is-partial")).toBe(true);
    const legend = container.querySelector(".sa-mo-legend") as HTMLElement;
    expect(legend.textContent).toContain("2025년 실매출");
    expect(legend.textContent).toContain("자료가 달 중간부터");
    expect(legend.textContent).not.toContain("작년 같은 달");
    // 2025년은 다 지난 해 → 합계 줄에 기간 글 없음
    expect((container.querySelector(".sa-mo-foot") as HTMLElement).textContent).toMatch(/^합계 78,000,000원 · 월 평균/);
  });

  it("늦게 온 예전 연도 응답은 버림(마지막으로 고른 해만 보임)", async () => {
    const slow2025 = later();
    const slow2026 = later();
    apiFetch.mockImplementationOnce(async () => json(VIEW_2026));
    apiFetch.mockImplementationOnce(() => slow2025.promise);
    apiFetch.mockImplementationOnce(() => slow2026.promise);
    const { container } = render(<SalesMonthlyCard />);
    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "2025년" }));
    fireEvent.click(screen.getByRole("button", { name: "2026년" }));
    expect(apiFetch.mock.calls.map((call) => call[0])).toEqual([PATH, `${PATH}?year=2025`, `${PATH}?year=2026`]);

    // 마지막으로 고른 해(2026)가 먼저 오고, 앞서 고른 해(2025)가 늦게 와도 화면은 2026
    await act(async () => { slow2026.resolve(json(VIEW_2026)); });
    await waitFor(() => expect(container.querySelector("[aria-busy='true']")).toBeNull());
    await act(async () => {
      slow2025.resolve(json(VIEW_2025));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(within(card()).getByText(/2026년 1월 ~ 12월 실매출/)).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /^2025년 \d+월/ })).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: /^2026년 \d+월/ })).toHaveLength(12);
    expect(attrOf(screen.getByRole("button", { name: "2026년" }), "aria-pressed")).toBe("true");
  });

  it("마지막으로 불러온 날 뒤 달은 '불러오기 전'(0원 아님) · 아직 안 온 달은 누를 수 없음 · 위에 불러온 날 안내", async () => {
    respondWith(monthlyView({ year: 2026, today: "2026-06-15", through: "2026-05-20", first: FIRST, daily: DAILY }));
    const { container } = render(<SalesMonthlyCard />);
    await waitFor(() => expect(monthButton(/^2026년 6월/)).toBeTruthy());

    expect(within(card()).getAllByRole("button", { name: /^2026년 \d+월/ })).toHaveLength(6);
    expect(container.querySelectorAll(".sa-mo-col.is-future")).toHaveLength(6);
    expect(attrOf(container.querySelector(".sa-mo-col.is-future"), "aria-hidden")).toBe("true");
    expect(container.querySelector(".sa-mo-note")?.textContent).toBe("2026년 5월 20일까지 불러온 판매예요. 위 '발주오라에서 판매·매출처 불러오기'를 하면 그 뒤 판매도 들어와요.");
    expect(nameOf(monthButton(/^2026년 5월/))).toBe(`2026년 5월(5월 1일~20일 · 지금까지) 실매출 16,000,000원, 주문 1건, 전월 같은 기간보다 ▲${NB}6.7%, 작년 같은 기간 6,000,000원 · ▲${NB}166.7%`);
    expect(nameOf(monthButton(/^2026년 6월/))).toBe("2026년 6월 아직 불러오지 않았어요");
    expect(monthButton(/^2026년 6월/).querySelector(".sa-mo-bar.is-pend")).toBeTruthy();
    expect((container.querySelector(".sa-mo-legend") as HTMLElement).textContent).toContain("불러오기 전");

    fireEvent.click(monthButton(/^2026년 6월/));
    const tip = container.querySelector(".sa-mo-tip") as HTMLElement;
    expect(tip.querySelector("strong")?.textContent).toBe("불러오기 전");
    expect(tip.textContent).toContain("2026년 5월 20일까지 불러왔어요");
    // 표에는 아직 안 온 달 줄이 없음
    expect(container.querySelectorAll(".sa-mo-table tbody tr:not(.sa-mo-total)")).toHaveLength(6);
  });

  it("판매 자료가 아직 없으면 빈 화면 안내 · 오류면 다시 불러오기", async () => {
    respondWith(monthlyView({ year: 2026, today: TODAY, first: null, daily: {} }));
    render(<SalesMonthlyCard />);
    expect(await screen.findByText("아직 불러온 판매 자료가 없어요")).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /^2026년 \d+월/ })).toHaveLength(0);
    cleanup();

    apiFetch.mockReset();
    apiFetch.mockImplementationOnce(async () => json(null, 500));
    apiFetch.mockImplementationOnce(async () => json(VIEW_2026));
    render(<SalesMonthlyCard />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("월별 매출을 불러오지 못했어요");
    expect(alert.textContent).toContain("실패");
    fireEvent.click(within(alert).getByRole("button", { name: "다시 불러오기" }));
    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("위 '판매·매출처 불러오기'가 끝나면(stamp) 다시 읽음", async () => {
    respondWith(VIEW_2026);
    const { rerender } = render(<SalesMonthlyCard stamp={0} />);
    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());
    expect(apiFetch).toHaveBeenCalledTimes(1);
    rerender(<SalesMonthlyCard stamp={1} />);
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    expect(apiFetch).toHaveBeenLastCalledWith(PATH, { silent: true });
    await waitFor(() => expect(monthButton(/^2026년 2월 /)).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("판매 현황 화면: 주문대기 안내 바로 아래 · '오늘 잘 팔린 상품'·'날짜별 판매' 위에 한 줄 전체로", () => {
    const source = readFileSync(path.resolve(__dirname, "../pages/admin/SalesDashboardAdmin.tsx"), "utf8");
    const notice = source.indexOf('className="sa-notice"');
    const monthly = source.indexOf("<SalesMonthlyCard stamp={officialStamp} />");
    const grid = source.indexOf('<div className="sa-grid-2">');
    expect(notice).toBeGreaterThan(0);
    expect(monthly).toBeGreaterThan(notice);
    expect(grid).toBeGreaterThan(monthly);
    expect(source).toContain('import { SalesMonthlyCard } from "./sales-monthly";');
  });
});
