// 공급사 정산 '기간 직접 조회'(2026-12-07 MD 카톡 "대현은 매주 화~월 — 12월 1일~12월 7일인데 공급사 정산은 11.30~12.6 판매분으로 일괄 조회돼요.
// 달력을 넣어 선택할 수 있게" + "대현 외 다른 공급사도 다 그렇게"): 빠른 선택 규칙 · 달력 · 정산 화면 흐름
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SettlementRangeCalendar, latestWeekRange, rangePresets, rangeTitle } from "@/pages/admin/settlement-range";
import { SupplierSettlementsAdmin } from "@/pages/admin/SupplierSettlementsAdmin";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

type Call = { url: string; method: string };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), { status, headers: { "Content-Type": "application/json" } });
}

function stubApi(handler: (url: string, method: string) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method });
    return handler(url, method) ?? new Response(JSON.stringify({ ok: false, error: { message: "없는 주소" } }), { status: 404, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  document.body.innerHTML = "";
});

describe("빠른 선택 규칙", () => {
  it("오늘(12.7 월요일)까지 끝난 가장 최근 기간: 화~월 = 12.1~12.7(대현), 월~일 = 11.30~12.6, 수~화 = 11.25~12.1", () => {
    expect(latestWeekRange("tue", "2026-12-07")).toEqual({ from: "2026-12-01", to: "2026-12-07" });
    expect(latestWeekRange("mon", "2026-12-07")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(latestWeekRange("wed", "2026-12-07")).toEqual({ from: "2026-11-25", to: "2026-12-01" });
    expect(latestWeekRange("sun", "2026-12-07")).toEqual({ from: "2026-11-29", to: "2026-12-05" });
    expect(rangeTitle({ from: "2026-12-01", to: "2026-12-07" })).toBe("12.1(화) ~ 12.7(월)");
    expect(rangeTitle({ from: "2026-12-07", to: "2026-12-07" })).toBe("12.7(월)");
  });

  it("월~일 · 화~월은 늘, 다른 요일은 쓰는 공급사가 있을 때만 + 지난달 · 이번 달 · 어제 · 오늘 — 쓰는 공급사 이름", () => {
    const presets = rangePresets([
      { weekStart: "mon", suppliers: 3, names: ["가나농장", "다라수산", "마바상회"] },
      { weekStart: "tue", suppliers: 1, names: ["대현에벤에셀"] },
      { weekStart: "thu", suppliers: 1, names: ["목요농원"] }
    ], "2026-12-07");
    expect(presets.map((preset) => preset.label)).toEqual([
      "월~일 11.30(월) ~ 12.6(일)",
      "화~월 12.1(화) ~ 12.7(월)",
      "목~수 11.26(목) ~ 12.2(수)",
      "지난달 11월",
      "이번 달(오늘까지)",
      "어제",
      "오늘"
    ]);
    expect(presets[1].hint).toBe("주 정산 화~월 · 대현에벤에셀");
    expect(presets[0].hint).toBe("주 정산 월~일 · 가나농장 외 2곳");
    expect(presets.find((preset) => preset.key === "last-month")?.range).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    // 정산 시작일(11.1) 전은 잘라 냄: 11.3(화)이면 지난달(10월)은 없고 화~월 최근 기간 10.27~11.2 → 11.1부터
    const early = rangePresets(null, "2026-11-03");
    expect(early.some((preset) => preset.key === "last-month")).toBe(false);
    expect(early.find((preset) => preset.key === "w-tue")?.range).toEqual({ from: "2026-11-01", to: "2026-11-02" });
  });
});

describe("기간 달력", () => {
  it("시작일 → 끝날을 차례로 누르면 그 기간(거꾸로 눌러도 앞뒤를 맞춤) · 같은 날 두 번이면 하루 · 정산 시작일 전·오늘 뒤는 못 고름", () => {
    const onChange = vi.fn();
    render(<SettlementRangeCalendar from="2026-11-30" to="2026-12-06" min="2026-11-01" max="2026-12-07" onChange={onChange} />);
    // 두 달(11월·12월) · 지금 기간은 시작·끝 표시
    expect(screen.getByRole("grid", { name: "2026년 11월" })).toBeTruthy();
    expect(screen.getByRole("grid", { name: "2026년 12월" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "2026.11.30(월) · 시작일" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "2026.12.6(일) · 끝날" }).getAttribute("aria-pressed")).toBe("true");
    // 오늘(12.7) 뒤는 고를 수 없음
    expect((screen.getByRole("button", { name: "2026.12.8(화)" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "2026.12.7(월)" }) as HTMLButtonElement).disabled).toBe(false);
    // 화~월: 12.1 → 12.7
    fireEvent.click(screen.getByRole("button", { name: "2026.12.1(화)" }));
    expect(screen.getByText(/부터 — 끝날을 눌러 주세요/)).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole("button", { name: "2026.12.5(토)" }));
    expect(screen.getByRole("button", { name: "2026.12.3(목)" }).classList.contains("is-in")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "2026.12.7(월)" }));
    expect(onChange).toHaveBeenLastCalledWith({ from: "2026-12-01", to: "2026-12-07" });
    // 거꾸로(끝날 먼저)
    fireEvent.click(screen.getByRole("button", { name: /^2026\.11\.24\(화\)/ }));
    fireEvent.click(screen.getByRole("button", { name: /^2026\.11\.17\(화\)/ }));
    expect(onChange).toHaveBeenLastCalledWith({ from: "2026-11-17", to: "2026-11-24" });
    // 하루
    fireEvent.click(screen.getByRole("button", { name: /^2026\.11\.20\(금\)/ }));
    fireEvent.click(screen.getByRole("button", { name: /^2026\.11\.20\(금\)/ }));
    expect(onChange).toHaveBeenLastCalledWith({ from: "2026-11-20", to: "2026-11-20" });
    // 이전 달(10월)은 정산 시작 전이라 못 넘어감
    expect((screen.getByRole("button", { name: "이전 달" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "다음 달" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("시작일을 누른 뒤 92일(약 3개월)을 넘는 날은 끝날로 못 골라요", () => {
    const onChange = vi.fn();
    render(<SettlementRangeCalendar from="2026-10-01" to="2026-10-31" min="2026-01-01" max="2026-12-31" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /^2026\.9\.30\(수\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "다음 달" }));
    fireEvent.click(screen.getByRole("button", { name: "다음 달" }));
    // 9.30 ~ 12.30 = 92일(됨) · 12.31 = 93일(안 됨)
    expect((screen.getByRole("button", { name: /^2026\.12\.30\(수\)/ }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: /^2026\.12\.31\(목\)/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^2026\.12\.30\(수\)/ }));
    expect(onChange).toHaveBeenLastCalledWith({ from: "2026-09-30", to: "2026-12-30" });
  });
});

const NO_DUE = { today: "2026-12-07", items: [], totals: { today: { count: 0, amount: 0, suggested: 0 }, overdue: { count: 0, amount: 0, suggested: 0 } } };

function weeklyData() {
  const base = { registered: true, hasAccount: false, explicit: true, saleAmount: 0, returnAmount: 0, costAmount: 0, costMissing: 0, quantity: 3, orders: 2, paidAt: null, doneAt: null, memo: null, updatedAt: null, updatedBy: null, recorded: null, changedAfterRecord: false, status: "pending", commission: 0, netIncome: 0, doogoProfit: 0 };
  return {
    kind: "weekly", period: "2026-11-30", start: "2026-11-30", end: "2026-12-06", payoutFrom: "2026-12-07", payoutTo: "2026-12-07", closed: true,
    rows: [
      { ...base, supplierName: "가나농장", supplierId: "sup-g", type: "commission", cycle: "weekly", weekStart: "mon", period: "2026-11-30", commissionRate: 10, netAmount: 50000, goodsAmount: 50000, shippingFee: 3000, payoutAmount: 53000 },
      { ...base, supplierName: "대현에벤에셀", supplierId: "sup-d", type: "wholesale", cycle: "weekly", weekStart: "tue", period: "2026-12-01", periodStart: "2026-12-01", periodEnd: "2026-12-07", payoutFrom: "2026-12-08", payoutTo: "2026-12-08", commissionRate: 0, netAmount: 90000, goodsAmount: 70000, shippingFee: 6000, payoutAmount: 76000 }
    ],
    totals: { netAmount: 140000, goodsAmount: 120000, shippingFee: 9000, payoutAmount: 129000, commission: 0, doogoProfit: 0, done: 0, paid: 0, pending: 2 },
    otherCycle: { suppliers: 0, payoutAmount: 0 },
    sync: null
  };
}

function rangePeriod(kind: "weekly" | "monthly" | "daily", period: string, start: string, end: string, payoutFrom: string, status = "pending", whole = true) {
  return { kind, period, start, end, payoutFrom, payoutTo: payoutFrom, whole, status, paidAt: null, paidAmount: status === "pending" ? null : 76000, paidOn: null, recordedPayout: null };
}

function rangeData(from: string, to: string) {
  const daehyunMatch = from === "2026-12-01" && to === "2026-12-07";
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  const row = { registered: true, hasAccount: false, explicit: true, saleAmount: 0, returnAmount: 0, costAmount: 0, costMissing: 0, quantity: 4, orders: 3, commission: 0, doogoProfit: 0, adjust: { auto: 0, manualGoods: 0, manualShipping: 0 }, daily: null };
  return {
    requestedFrom: from, requestedTo: to, from, to, days, today: "2026-12-07", settlementStart: "2026-11-01", clampedStart: false, clampedEnd: false, maxDays: 92,
    rangeWeekStart: days === 7 ? (from === "2026-12-01" ? "tue" : "mon") : null,
    rangeMonth: null,
    rows: [
      {
        ...row, supplierName: "대현에벤에셀", supplierId: "sup-d", type: "wholesale", cycle: "weekly", weekStart: "tue", commissionRate: 0,
        netAmount: 98000, goodsAmount: 77000, shippingFee: 6000, payoutAmount: 83000,
        match: daehyunMatch ? rangePeriod("weekly", "2026-12-01", "2026-12-01", "2026-12-07", "2026-12-08") : null,
        periods: daehyunMatch ? [rangePeriod("weekly", "2026-12-01", "2026-12-01", "2026-12-07", "2026-12-08")] : [rangePeriod("weekly", "2026-11-24", "2026-11-24", "2026-11-30", "2026-12-01", "paid", false), rangePeriod("weekly", "2026-12-01", "2026-12-01", "2026-12-07", "2026-12-08", "pending", false)],
        days: [
          { date: "2026-12-01", quantity: 2, orders: 2, returnAmount: 0, goodsAmount: 40000, shippingFee: 3000, payoutAmount: 43000, adjust: 0 },
          { date: "2026-12-07", quantity: 2, orders: 1, returnAmount: 0, goodsAmount: 37000, shippingFee: 3000, payoutAmount: 40000, adjust: 0 }
        ]
      },
      {
        ...row, supplierName: "가나농장", supplierId: "sup-g", type: "commission", cycle: "weekly", weekStart: "mon", commissionRate: 10,
        netAmount: 45000, goodsAmount: 45000, shippingFee: 0, payoutAmount: 45000, commission: 4500,
        match: null,
        periods: [rangePeriod("weekly", "2026-11-30", "2026-11-30", "2026-12-06", "2026-12-07", "pending", false), rangePeriod("weekly", "2026-12-07", "2026-12-07", "2026-12-13", "2026-12-14", "pending", false)],
        days: [{ date: "2026-12-02", quantity: 4, orders: 3, returnAmount: 0, goodsAmount: 45000, shippingFee: 0, payoutAmount: 45000, adjust: 0 }]
      }
    ],
    totals: { suppliers: 2, netAmount: 143000, goodsAmount: 122000, shippingFee: 6000, payoutAmount: 128000, commission: 4500, matched: daehyunMatch ? 1 : 0 },
    weekStarts: [{ weekStart: "mon", suppliers: 1, names: ["가나농장"] }, { weekStart: "tue", suppliers: 1, names: ["대현에벤에셀"] }],
    cycles: { weekly: 2, monthly: 0, daily: 0 },
    ledgerMode: "baljuora"
  };
}

describe("공급사 정산 화면: 달력으로 기간 고르기", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T03:00:00.000Z"));
  });

  it("머리의 '달력' → 지금 주(11.30~12.6) 기간 조회 → '화~월 12.1~12.7'(대현) → 정산 기간과 같아요 · 날짜별 · 다른 공급사는 걸친 기간·주 정산 기간 바꾸는 곳 → 정산 탭으로", async () => {
    const calls = stubApi((url) => {
      if (url.includes("/settlements/due")) return json(NO_DUE);
      if (url.includes("/settlements/range")) {
        const params = new URL(url, "http://localhost").searchParams;
        return json(rangeData(params.get("from") ?? "", params.get("to") ?? ""));
      }
      if (url.includes("/settlements?kind=weekly")) return json(weeklyData());
      if (url.includes("/settlement-mail/admin")) return json({ settings: { enabled: false }, today: null, history: [] });
      if (url.includes("/settlements/ledger")) return json({ mode: "baljuora", ready: true, coverage: null });
      return undefined;
    });
    render(<MemoryRouter><SupplierSettlementsAdmin /></MemoryRouter>);
    fireEvent.click(screen.getByRole("tab", { name: /주 정산 지급/ })); // 첫 화면은 '오늘 지급'(2026-12-08) — 주 정산 표로
    expect(await screen.findByText("대현에벤에셀")).toBeTruthy();
    // 화~월 공급사 줄 표시(2026-12-02) — 이 주 묶음에서 12.1~12.7
    expect(screen.getByText(/주 정산\(화~월\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "달력으로 기간 고르기" }));
    await waitFor(() => expect(calls.some((call) => call.url.includes("/settlements/range?from=2026-11-30&to=2026-12-06"))).toBe(true));
    expect(screen.getByRole("tab", { name: /기간 직접 조회/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /주 정산 지급/ }).getAttribute("aria-selected")).toBe("false");
    // 달력 칸이 열려 있음 · 빠른 선택에 대현 기간
    expect(screen.getByRole("grid", { name: "2026년 12월" })).toBeTruthy();
    const presets = screen.getByRole("group", { name: "빠른 선택" });
    const daehyun = within(presets).getByRole("button", { name: /화~월 12\.1\(화\) ~ 12\.7\(월\)/ });
    expect(daehyun.textContent).toContain("대현에벤에셀");

    fireEvent.click(daehyun);
    await waitFor(() => expect(calls.some((call) => call.url.includes("/settlements/range?from=2026-12-01&to=2026-12-07"))).toBe(true));
    expect(await screen.findByText(/주 정산 화~월 정산 기간과 같아요/)).toBeTruthy();
    expect(screen.getByText("2026.12.1(화) ~ 2026.12.7(월)", { exact: false })).toBeTruthy();
    // 숫자 카드: 고른 기간 지급 합계 · 정산 기간과 같은 곳
    expect(screen.getByText("128,000원")).toBeTruthy();
    expect(screen.getByText(/정산 기간과 같은 곳 1곳/)).toBeTruthy();
    // 월~일 공급사: 고른 기간과 다름(조회만) · 걸친 기간 · 주 정산 기간 바꾸는 곳(공급사 관리)
    expect(screen.getByText(/주 정산 월~일 · 고른 기간과 다름/)).toBeTruthy();
    const suggest = screen.getByText(/고른 기간은 화~월이에요\. 이 공급사가 화~월로 정산하면/);
    expect(within(suggest).getByRole("link", { name: "공급사 관리 › 정산 방식" }).getAttribute("href")).toBe("/admin/suppliers?supplier=sup-g");

    // 날짜별: 12.1 43,000 + 12.7 40,000 = 83,000
    fireEvent.click(screen.getAllByRole("button", { name: /날짜별 2일/ })[0]);
    const table = screen.getByRole("table", { name: "대현에벤에셀 날짜별 지급" });
    expect(within(table).getByText("12.1(화)")).toBeTruthy();
    expect(within(table).getByText("43,000원")).toBeTruthy();
    expect(within(table).getAllByText("83,000원").length).toBeGreaterThan(0);

    // 정산 탭에서 보기 → 주 정산 지급 탭 · 11.30(월) 묶음(대현 12.1~12.7 줄이 있는 표)
    const before = calls.filter((call) => call.url.includes("/settlements?kind=weekly")).length;
    fireEvent.click(screen.getByRole("button", { name: "정산 탭에서 보기 ›" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /주 정산 지급/ }).getAttribute("aria-selected")).toBe("true"));
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/settlements?kind=weekly&period=2026-11-30")).length).toBeGreaterThan(before));
    // 조회만: 기간 조회에서 PUT·POST 없음
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("날짜 칸으로 직접 고르기(시작일·끝날) · 92일을 넘으면 알림만", async () => {
    const calls = stubApi((url) => {
      if (url.includes("/settlements/due")) return json(NO_DUE);
      if (url.includes("/settlements/range")) {
        const params = new URL(url, "http://localhost").searchParams;
        return json(rangeData(params.get("from") ?? "", params.get("to") ?? ""));
      }
      if (url.includes("/settlements?kind=")) return json(weeklyData());
      return undefined;
    });
    render(<MemoryRouter><SupplierSettlementsAdmin /></MemoryRouter>);
    fireEvent.click(screen.getByRole("tab", { name: /주 정산 지급/ })); // 첫 화면은 '오늘 지급'(2026-12-08) — 주 정산 표로
    expect(await screen.findByText("대현에벤에셀")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /기간 직접 조회/ }));
    await waitFor(() => expect(calls.some((call) => call.url.includes("/settlements/range?"))).toBe(true));
    // 탭으로 처음 들어오면 달력 칸이 열려 있어요(고르면 닫히고 '달력으로 고르기'로 다시 열어요)
    expect((await screen.findByRole("button", { name: /달력으로 고르기/ })).getAttribute("aria-expanded")).toBe("true");
    fireEvent.change(screen.getByLabelText("시작일"), { target: { value: "2026-12-02" } });
    fireEvent.change(screen.getByLabelText("끝날"), { target: { value: "2026-12-04" } });
    fireEvent.click(screen.getByRole("button", { name: "이 기간 보기" }));
    await waitFor(() => expect(calls.some((call) => call.url.includes("/settlements/range?from=2026-12-02&to=2026-12-04"))).toBe(true));
    // 고른 뒤에는 달력 칸이 닫히고 머리에 고른 기간
    expect((await screen.findByRole("button", { name: /달력으로 고르기/ })).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("12.2(수) ~ 12.4(금) 판매분")).toBeTruthy();
  });
});
