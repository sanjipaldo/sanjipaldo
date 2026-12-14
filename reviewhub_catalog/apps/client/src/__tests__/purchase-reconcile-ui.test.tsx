// 관리자 메뉴 '출금 대조'(2026-12-14 두 번째 요청 "메뉴를 따로 만들어서 실시간 월별로 쭉 대조 — 통장 출금 금액 = 공급사(매입처)한테 받은
// 세금계산서"). 같은 날 처음 만든 세금계산서 메뉴 매입처 탭 칸(통장 출금 ↔ 세금계산서 대조)의 화면 시험을 옮기고 새 칸을 더했습니다.
// 서버 응답을 흉내 내 화면만 봅니다(오늘 2026-12-14):
//  · 달마다 표: 보낸 돈 · 받은 세금계산서 · 차이 · 확인할 것 칩 · 모든 달 합계 · 달을 누르면 주소 ?month= 와 그 달 자료
//  · 공급사마다 표: 미발행 → 금액 다름 → 기다리는 중 → 받음 → 보낸 돈 없음 · 누르면 출금·세금계산서가 그 공급사만(?supplier=) · 대량이체 몫
//  · 출금 거르기(확인할 것 기본 · 전체 · 상태별) · 출금 정하기 창 · 통장에서 못 찾은 지급 · 받은 세금계산서(짝 없음/전체)
//  · 30분 넘게 안 가져왔으면 한 번 저절로 가져오기 · 지금 가져오기 · 바로빌 계좌 등록 창 · 바로빌 준비 안 됨 · 045 표가 없는 DB
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { PurchaseReconcileAdmin } from "@/pages/admin/PurchaseReconcileAdmin";
import { reconcileAttention, reconcileRowKind } from "@/pages/admin/purchase-reconcile-parts";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: (data as { message?: string })?.message ?? "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

type Call = { url: URL; method: string; body: Record<string, unknown> | undefined };
const calls: Call[] = [];
function stubApi(handler: (url: URL, method: string, body: Record<string, unknown> | undefined) => Response | undefined) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    return handler(url, method, body) ?? json({ message: "없는 주소" }, 404);
  }));
}
const API = "/api/baljuora/admin/tax-invoices/reconcile";
const callsTo = (path: string, method = "GET") => calls.filter((call) => call.url.pathname === `${API}${path}` && call.method === method);

const payout = (supplierName: string, amount: number, paidOn: string, start = "2026-11-30", end = "2026-12-06") => ({ id: `${supplierName}|w:${start}`, supplierName, kind: "weekly", period: start, start, end, amount, paidOn });
const received = (amount: number, key: string, taxType = 3) => ({ status: "received", how: "exact", expected: amount, received: amount, deadline: "2027-01-10", invoices: [{ key, writeDate: "2026-12-06", total: amount, taxType, corpName: "" }] });

function withdrawal(partial: Record<string, unknown>) {
  return { id: "acct|R0", date: "2026-12-08", time: "10:15", amount: 0, account: "하나은행 1234", text: "", status: "linked", how: "name", supplierName: null, candidates: [], decided: false, rulable: true, payouts: [], invoice: null, noBusinessNumber: false, received: 0, shares: [], ...partial };
}

const ROWS = [
  withdrawal({ id: "acct|R1", text: "봄날농원 · 인터넷", amount: 1_200_000, supplierName: "봄날농원", payouts: [payout("봄날농원", 1_200_000, "2026-12-08")], invoice: received(1_200_000, "20261206-41000000-00000001"), received: 1_200_000 }),
  withdrawal({ id: "acct|R2", date: "2026-12-10", time: "09:00", text: "건물임대료 · 12월분 · 인터넷", amount: 2_000_000, status: "unknown", how: null }),
  withdrawal({ id: "acct|R3", date: "2026-12-10", time: "11:30", text: "산들농장 · 인터넷", amount: 700_000, status: "no_record", supplierName: "산들농장", invoice: { status: "partial", how: null, expected: 700_000, received: 650_000, deadline: "2027-01-10", invoices: [{ key: "20261210-41000000-00000066", writeDate: "2026-12-10", total: 650_000, taxType: 1, corpName: "산들농장" }] }, received: 650_000 }),
  withdrawal({ id: "acct|R4", date: "2026-12-09", time: "09:00", text: "대량이체 · 2건", amount: 500_000, how: "bulk", payouts: [payout("하늘과수원", 300_000, "2026-12-09"), payout("구름유통", 200_000, "2026-12-09")], invoice: { status: "waiting", how: null, expected: 500_000, received: 300_000, deadline: "2027-01-10", invoices: [] }, received: 300_000, shares: [{ supplierName: "구름유통", sent: 200_000, received: 0 }, { supplierName: "하늘과수원", sent: 300_000, received: 300_000 }] }),
  withdrawal({ id: "acct|R5", date: "2026-12-01", time: "08:30", text: "들녘농원", amount: 800_000, supplierName: "들녘농원", payouts: [payout("들녘농원", 800_000, "2026-11-30", "2026-11-01", "2026-11-30")], invoice: { status: "missing", how: null, expected: 800_000, received: 0, deadline: "2026-12-10", invoices: [] } }),
  withdrawal({ id: "acct|R6", date: "2026-12-11", time: "14:00", text: "카드대금", amount: 330_000, status: "ignored", how: "decision", decided: true }),
  withdrawal({ id: "acct|R7", date: "2026-12-12", time: "16:20", text: "김바다", amount: 410_000, status: "unknown", how: null, candidates: ["바다상회"] }),
  withdrawal({ id: "acct|R8", date: "2026-12-13", time: "09:00", text: "건물 임대료 · 1월분", amount: 2_000_000, status: "ignored", how: "rule" })
];

const SUPPLIER_INVOICES = [
  { key: "20261210-41000000-00000066", writeDate: "2026-12-10", issueDate: "2026-12-10", supplierName: "산들농장", corpName: "산들농장", total: 650_000, supply: 590_909, tax: 59_091, taxType: 1, modified: false, itemName: "농산물", late: false, linked: false },
  { key: "20261206-41000000-00000001", writeDate: "2026-12-06", issueDate: "2026-12-06", supplierName: "봄날농원", corpName: "봄날농원", total: 1_200_000, supply: 1_200_000, tax: 0, taxType: 3, modified: false, itemName: "사과", late: false, linked: true }
];

const amount = (count: number, value: number) => ({ count, amount: value });
const statuses = (missing: [number, number], partial: [number, number], waiting: [number, number], got: [number, number]) => ({ missing: amount(...missing), partial: amount(...partial), waiting: amount(...waiting), received: amount(...got) });

const MONTHS = [
  {
    month: "2026-12",
    withdrawals: amount(8, 7_940_000),
    sent: amount(4, 3_200_000),
    received: 2_150_000,
    diff: -1_050_000,
    manual: 0,
    statuses: statuses([1, 800_000], [1, 700_000], [1, 200_000], [2, 1_500_000]),
    deadline: "2026-12-10",
    unknown: amount(2, 2_410_000),
    ignored: amount(2, 2_330_000),
    payoutsWithoutBank: amount(1, 300_000),
    invoices: { count: 2, amount: 1_850_000, unmatched: amount(1, 650_000) }
  },
  {
    month: "2026-11",
    withdrawals: amount(1, 300_000),
    sent: amount(1, 300_000),
    received: 300_000,
    diff: 0,
    manual: 0,
    statuses: statuses([0, 0], [0, 0], [0, 0], [1, 300_000]),
    deadline: null,
    unknown: amount(0, 0),
    ignored: amount(0, 0),
    payoutsWithoutBank: amount(0, 0),
    invoices: { count: 1, amount: 300_000, unmatched: amount(0, 0) }
  }
];

const supplierRow = (supplierName: string, status: string | null, sent: number, got: number, extra: Record<string, unknown> = {}) => ({
  supplierName,
  status,
  sent: amount(sent > 0 ? 1 : 0, sent),
  received: got,
  diff: got - sent,
  manual: 0,
  statuses: statuses(status === "missing" ? [1, sent] : [0, 0], status === "partial" ? [1, sent] : [0, 0], status === "waiting" ? [1, sent] : [0, 0], status === "received" ? [1, sent] : [0, 0]),
  deadline: null,
  noBusinessNumber: false,
  payoutsWithoutBank: amount(0, 0),
  invoices: { count: 0, amount: 0, unmatched: amount(0, 0) },
  ...extra
});

const BY_SUPPLIER = [
  supplierRow("들녘농원", "missing", 800_000, 0, { deadline: "2026-12-10" }),
  supplierRow("산들농장", "partial", 700_000, 650_000, { invoices: { count: 1, amount: 650_000, unmatched: amount(1, 650_000) } }),
  supplierRow("구름유통", "waiting", 200_000, 0, { deadline: "2027-01-10" }),
  supplierRow("봄날농원", "received", 1_200_000, 1_200_000, { invoices: { count: 1, amount: 1_200_000, unmatched: amount(0, 0) } }),
  supplierRow("하늘과수원", "received", 300_000, 300_000),
  supplierRow("명일엠에스", null, 0, 0, { noBusinessNumber: true, payoutsWithoutBank: amount(1, 300_000) })
];

function viewOf(partial: Record<string, unknown> = {}) {
  return {
    month: "2026-12",
    env: "live",
    ready: true,
    sync: { at: "2026-12-14T03:00:00.000Z", env: "live", trigger: "admin", bank: { ok: true, error: null, rows: 8, from: "2026-11-01", to: "2026-12-14", partial: false, accounts: [{ bankName: "하나은행", tail: "1234", alias: "" }] }, invoices: { ok: true, error: null, rows: 6, from: "2026-10-01", to: "2026-12-14", partial: false }, autoConfirmed: 0 },
    stale: false,
    barobill: { ready: true, problem: null },
    hasBankData: true,
    totals: { withdrawals: 8, withdrawalAmount: 7_940_000, linked: 3, noRecord: 1, unknown: 2, ignored: 2, received: 1, partial: 1, waiting: 1, missing: 1, missingAmount: 800_000 },
    withdrawals: ROWS,
    payoutsWithoutBank: [{ ...payout("명일엠에스", 300_000, "2026-12-02", "2026-11-01", "2026-11-30"), kind: "monthly", period: "2026-11", invoice: { status: "waiting", how: null, expected: 300_000, received: 0, deadline: "2026-12-10", invoices: [] }, noBusinessNumber: true }],
    supplierInvoices: SUPPLIER_INVOICES,
    otherInvoices: { count: 1, amount: 55_000 },
    open: { missing: 2, missingAmount: 1_100_000, months: ["2026-11", "2026-12"] },
    suppliers: ["구름유통", "들녘농원", "명일엠에스", "바다상회", "봄날농원", "산들농장", "하늘과수원"],
    months: MONTHS,
    bySupplier: BY_SUPPLIER,
    ...partial
  };
}

/** 11월: 맞은 출금 한 건뿐 */
const NOVEMBER = viewOf({
  month: "2026-11",
  withdrawals: [withdrawal({ id: "acct|N1", date: "2026-11-20", text: "하늘과수원", amount: 300_000, supplierName: "하늘과수원", invoice: received(300_000, "20261120-41000000-00000005"), received: 300_000 })],
  payoutsWithoutBank: [],
  supplierInvoices: [],
  otherInvoices: { count: 0, amount: 0 },
  bySupplier: [supplierRow("하늘과수원", "received", 300_000, 300_000)]
});

const SYNC_STATE = { ...viewOf().sync, at: "2026-12-14T03:05:00.000Z" };

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(path = "/admin/purchaseReconcile") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/purchaseReconcile" element={<><PurchaseReconcileAdmin /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
}

const search = () => decodeURIComponent(screen.getByTestId("location").textContent ?? "");
const rowOf = (text: string) => screen.getByText(text, { selector: ".trc-text" }).closest("li") as HTMLElement;
/** 목록 칸의 줄(세금계산서 목록 안 작은 줄은 빼고) */
const rowsIn = (list: HTMLElement) => Array.from(list.querySelector("ul.trc-list")?.children ?? []) as HTMLElement[];
const textsIn = (list: HTMLElement) => rowsIn(list).map((item) => item.querySelector(".trc-text")?.textContent);
const withdrawalList = () => document.querySelector('[data-sec="reconcile"] .tix-list') as HTMLElement;
const monthsGroup = () => screen.getByRole("group", { name: "달마다 보낸 돈과 받은 세금계산서" });
const suppliersGroup = () => screen.getByRole("group", { name: "공급사마다 보낸 돈과 받은 세금계산서" });
const textOf = (element: Element | null) => element?.textContent?.replace(/\s+/g, " ").trim() ?? "";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T03:00:00.000Z"));
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("출금 대조 메뉴", () => {
  it("확인할 것 고르는 규칙: 미발행·확인 필요·금액 다름·기다리는 중 · 줄 종류(맞음·공급사 지급 아님)", () => {
    expect(ROWS.map((row) => reconcileAttention(row as never))).toEqual([null, "unknown", "partial", "waiting", "missing", null, "unknown", null]);
    expect(ROWS.map((row) => reconcileRowKind(row as never))).toEqual(["received", "unknown", "partial", "waiting", "missing", "ignored", "unknown", "ignored"]);
  });

  it("달마다 표: 보낸 돈 ↔ 받은 세금계산서 · 차이 · 확인할 것 · 모든 달 · 달을 누르면 주소와 그 달 자료", async () => {
    stubApi((url) => (url.pathname === API ? json(url.searchParams.get("month") === "2026-11" ? NOVEMBER : viewOf()) : undefined));
    renderPage();
    await screen.findByText("확인할 출금");
    expect(callsTo("")[0].url.searchParams.get("month")).toBe("2026-12");
    const rows = within(monthsGroup()).getAllByRole("button");
    expect(rows).toHaveLength(2);
    const december = rows[0];
    expect(december.getAttribute("aria-pressed")).toBe("true");
    expect(december.className).toContain("has-missing");
    expect(textOf(december)).toContain("2026년 12월");
    expect(textOf(december)).toContain("진행 중");
    expect(textOf(december)).toContain("통장 출금 8건 · 7,940,000원");
    expect(textOf(december.querySelector(".prc-cell:nth-of-type(2)"))).toBe("공급사에 보낸 돈3,200,000원4건");
    expect(textOf(december.querySelector(".prc-gap"))).toBe("차이−1,050,000원덜 받음");
    expect(Array.from(december.querySelectorAll(".prc-flag")).map(textOf)).toEqual(["미발행 1", "확인 필요 2", "금액 다름 1", "기다리는 중 1", "통장에 없는 지급 1"]);
    expect(Array.from(rows[1].querySelectorAll(".prc-flag")).map(textOf)).toEqual(["모두 맞음"]);
    expect(textOf(rows[1].querySelector(".prc-gap"))).toBe("차이0원같음");
    // 모든 달 합계 · 위 숫자 카드(모든 달 미발행·확인 필요)
    const total = monthsGroup().querySelector(".prc-row.is-total");
    expect(textOf(total)).toContain("모든 달");
    expect(textOf(total?.querySelector(".prc-gap") ?? null)).toBe("차이−1,050,000원덜 받음");
    expect(screen.getByText("미발행(모든 달)").closest("div")?.textContent).toContain("1건 · 800,000원");
    expect(screen.getByText("확인 필요(모든 달)").closest("div")?.textContent).toContain("2건 · 2,410,000원");
    // 11월을 누르면 주소 ?month=2026-11 · 그 달 출금·공급사
    fireEvent.click(rows[1]);
    await waitFor(() => expect(search()).toBe("?month=2026-11"));
    await waitFor(() => expect(callsTo("").some((call) => call.url.searchParams.get("month") === "2026-11")).toBe(true));
    expect(await screen.findByText("2026년 11월 통장 출금")).toBeTruthy();
    // 11월은 확인할 것이 없어 '전체'로 보여 줌
    await waitFor(() => expect(textsIn(withdrawalList())).toEqual(["하늘과수원"]));
    expect(within(monthsGroup()).getAllByRole("button")[1].getAttribute("aria-pressed")).toBe("true");
    // 다음 달(12월)로 · 이번 달이면 주소에서 month 를 지움
    fireEvent.click(screen.getByRole("button", { name: "다음 달" }));
    await waitFor(() => expect(search()).toBe(""));
    expect((screen.getByRole("button", { name: "다음 달" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("공급사마다 표: 미발행 → 금액 다름 → 기다리는 중 → 받음 → 보낸 돈 없음 · 누르면 출금·세금계산서가 그 공급사만 · 대량이체 몫 · 모든 공급사 보기", async () => {
    stubApi((url) => (url.pathname === API ? json(viewOf()) : undefined));
    renderPage();
    await screen.findByText("확인할 출금");
    const buttons = within(suppliersGroup()).getAllByRole("button");
    expect(buttons.map((button) => button.querySelector(".prc-name b")?.textContent)).toEqual(["들녘농원", "산들농장", "구름유통", "봄날농원", "하늘과수원", "명일엠에스"]);
    expect(textOf(buttons[0].querySelector(".prc-state"))).toBe("미발행12월 10일 기한이 지났어요");
    expect(textOf(buttons[1])).toContain("짝 없는 세금계산서 1장 · 650,000원");
    expect(textOf(buttons[2].querySelector(".prc-state"))).toBe("기다리는 중1월 10일까지 받아야 해요");
    expect(textOf(buttons[3].querySelector(".prc-state"))).toBe("세금계산서 받음모두 받음");
    expect(textOf(buttons[5])).toContain("통장에서 못 찾은 지급 1건 · 300,000원");
    expect(textOf(buttons[5])).toContain("사업자등록번호 없음");
    expect(textOf(buttons[5].querySelector(".prc-state"))).toBe("보낸 돈 없음통장에서 못 찾은 지급만 있어요");
    expect(textOf(buttons[5].querySelector(".prc-gap"))).toBe("차이–견줄 돈 없음");
    // 이 달 확인 필요·공급사 지급 아님은 표 아래 안내
    expect(screen.getByText(/확인 필요 출금 2건 · 2,410,000원/)).toBeTruthy();

    // 구름유통 → 대량이체 한 줄 · 그 공급사 몫 · 주소 ?supplier=
    fireEvent.click(buttons[2]);
    await waitFor(() => expect(search()).toBe("?supplier=구름유통"));
    expect(screen.getByText("구름유통에 보낸 통장 출금")).toBeTruthy();
    expect(textsIn(withdrawalList())).toEqual(["대량이체 · 2건"]);
    expect(within(rowOf("대량이체 · 2건")).getByText("구름유통 몫: 보낸 돈 200,000원 · 세금계산서 0원")).toBeTruthy();
    expect(textOf(document.querySelector(".prc-picked span"))).toContain("구름유통만 보는 중 · 보낸 돈 200,000원 · 세금계산서 0원 · 차이 −200,000원");
    expect(within(suppliersGroup()).getAllByRole("button")[2].getAttribute("aria-pressed")).toBe("true");

    // 봄날농원 → 확인할 것이 없어 전체 · 받은 세금계산서도 봄날농원 것만(짝 없음이 없어 전체)
    fireEvent.click(within(suppliersGroup()).getAllByRole("button")[3]);
    await waitFor(() => expect(search()).toBe("?supplier=봄날농원"));
    expect(textsIn(withdrawalList())).toEqual(["봄날농원 · 인터넷"]);
    expect(within(rowOf("봄날농원 · 인터넷")).getByText("세금계산서 1,200,000원")).toBeTruthy();
    const invoices = screen.getByText("받은 세금계산서", { selector: "h3" }).closest(".tix-list") as HTMLElement;
    expect(rowsIn(invoices)).toHaveLength(1);
    expect(within(invoices).getByText("20261206-41000000-00000001")).toBeTruthy();

    // 모든 공급사 보기
    fireEvent.click(screen.getByRole("button", { name: /모든 공급사 보기/ }));
    await waitFor(() => expect(search()).toBe(""));
    expect(textsIn(withdrawalList())).toEqual(["건물임대료 · 12월분 · 인터넷", "산들농장 · 인터넷", "대량이체 · 2건", "들녘농원", "김바다"]);
  });

  it("통장 출금: 확인할 것 기본 · 거르기(전체·상태별·맞음·공급사 지급 아님) · 맞춘 세금계산서 금액·차이 · 통장에서 못 찾은 지급 · 짝 없는 세금계산서", async () => {
    stubApi((url) => (url.pathname === API ? json(viewOf()) : undefined));
    renderPage();
    expect(await screen.findByText("확인할 출금")).toBeTruthy();
    const list = withdrawalList();
    expect(textsIn(list)).toEqual(["건물임대료 · 12월분 · 인터넷", "산들농장 · 인터넷", "대량이체 · 2건", "들녘농원", "김바다"]);
    const filters = screen.getByRole("group", { name: "통장 출금 거르기" });
    expect(within(filters).getAllByRole("button").map(textOf)).toEqual(["확인할 것 5", "전체 8", "미발행 1", "확인 필요 2", "금액 다름 1", "기다리는 중 1", "맞음 1", "공급사 지급 아님 2"]);
    fireEvent.click(within(filters).getByRole("button", { name: /^미발행/ }));
    expect(rowsIn(list)).toHaveLength(1);
    const missing = rowOf("들녘농원");
    expect(missing.className).toContain("needs-missing");
    expect(within(missing).getByText(/12월 10일이 지났어요/)).toBeTruthy();
    expect(within(missing).getByText("800,000원 덜 받음")).toBeTruthy();
    fireEvent.click(within(filters).getByRole("button", { name: /^확인 필요/ }));
    expect(textsIn(list)).toEqual(["건물임대료 · 12월분 · 인터넷", "김바다"]);
    expect(within(rowOf("김바다")).getByText(/이름이 비슷한 공급사: 바다상회/)).toBeTruthy();
    // 확인 필요 출금은 세금계산서 금액 줄이 없음(공급사를 모름)
    expect(within(rowOf("김바다")).queryByText(/^세금계산서 /)).toBeNull();
    fireEvent.click(within(filters).getByRole("button", { name: /^공급사 지급 아님/ }));
    expect(textsIn(list)).toEqual(["카드대금", "건물 임대료 · 1월분"]);
    expect(within(rowOf("카드대금")).getByText("대조하지 않음")).toBeTruthy();
    fireEvent.click(within(filters).getByRole("button", { name: /^전체/ }));
    expect(rowsIn(list)).toHaveLength(8);
    // 대량이체: 두 공급사 지급 + 받을 금액 합 · 맞춘 세금계산서 300,000원
    const bulk = rowOf("대량이체 · 2건");
    expect(within(bulk).getByText(/하늘과수원 11.30~12.6 판매분 300,000원 \+ 구름유통 11.30~12.6 판매분 200,000원/)).toBeTruthy();
    expect(within(bulk).getByText(/1월 10일까지 받아야 해요 · 500,000원/)).toBeTruthy();
    expect(within(bulk).getByText("세금계산서 300,000원")).toBeTruthy();
    expect(within(bulk).getByText("200,000원 덜 받음")).toBeTruthy();
    expect(within(rowOf("산들농장 · 인터넷")).getByText(/받을 700,000원 · 그 달 받은 650,000원/)).toBeTruthy();
    expect(within(rowOf("산들농장 · 인터넷")).getByText(/지급 기록이 없어요/)).toBeTruthy();
    // 맞은 출금은 차이 줄 없음
    expect(within(rowOf("봄날농원 · 인터넷")).queryByText(/덜 받음|더 받음/)).toBeNull();
    // 통장에서 못 찾은 지급 · 짝 없는 세금계산서 기본 · 전체로 · 공급사 아닌 곳
    expect(screen.getByText("통장 출금에서 못 찾은 지급")).toBeTruthy();
    expect(within(rowOf("명일엠에스")).getByText(/사업자등록번호가 없어/)).toBeTruthy();
    const unmatched = screen.getByText("짝을 못 찾은 세금계산서").closest(".tix-list") as HTMLElement;
    expect(rowsIn(unmatched)).toHaveLength(1);
    expect(within(unmatched).getByText("20261210-41000000-00000066")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "받은 세금계산서 거르기" })).getByRole("button", { name: /^전체/ }));
    expect(rowsIn(screen.getByText("받은 세금계산서", { selector: "h3" }).closest(".tix-list") as HTMLElement)).toHaveLength(2);
    expect(screen.getByText(/공급사가 아닌 곳에서 받은 세금계산서 1장 · 55,000원/)).toBeTruthy();
    // 가져오기 줄
    expect(screen.getByText(/통장 출금/, { selector: ".trc-sync-line span" }).textContent).toContain("하나은행 1234");
  });

  it("출금 정하기: 확인 필요 → 비슷한 공급사(같은 받는 분 다음에도) · 공급사 지급 아님(이번만) · 원래대로 · 규칙 풀기", async () => {
    stubApi((url, method) => {
      if (url.pathname === API) return json(viewOf());
      if (url.pathname === `${API}/decide` && method === "POST") return json({ id: "x", decision: "supplier", remembered: true, autoConfirmed: 0 });
      return undefined;
    });
    renderPage();
    await screen.findByText("확인할 출금");
    fireEvent.click(within(rowOf("김바다")).getByRole("button", { name: "어디에 보낸 돈인지 정하기" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("combobox") as HTMLSelectElement).value).toBe("바다상회");
    expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).getByText(/받는 분이 같은 다음 출금\('김바다'\)도 이렇게 정하기/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(1));
    expect(callsTo("/decide", "POST")[0].body).toEqual({ id: "acct|R7", decision: "supplier", supplierName: "바다상회", remember: true });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("바다상회에 보낸 돈으로 정했어요 — 같은 받는 분의 다음 출금도 이 공급사로."));
    await waitFor(() => expect(callsTo("").length).toBe(2));

    fireEvent.click(within(rowOf("건물임대료 · 12월분 · 인터넷")).getByRole("button", { name: "어디에 보낸 돈인지 정하기" }));
    const second = await screen.findByRole("dialog");
    expect((within(second).getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(second).getByRole("radio", { name: /공급사 지급 아님/ }));
    fireEvent.click(within(second).getByRole("checkbox"));
    fireEvent.click(within(second).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(2));
    expect(callsTo("/decide", "POST")[1].body).toEqual({ id: "acct|R2", decision: "ignore", remember: false });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 공급사 지급 아님 줄: 원래대로(직접 정함) · 규칙 풀기(같은 받는 분 규칙)
    fireEvent.click(within(screen.getByRole("group", { name: "통장 출금 거르기" })).getByRole("button", { name: /^공급사 지급 아님/ }));
    fireEvent.click(within(rowOf("카드대금")).getByRole("button", { name: "고치기" }));
    let dialog2 = await screen.findByRole("dialog");
    fireEvent.click(within(dialog2).getByRole("button", { name: /원래대로/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(3));
    expect(callsTo("/decide", "POST")[2].body).toEqual({ id: "acct|R6", decision: "clear" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(rowOf("건물 임대료 · 1월분")).getByRole("button", { name: "고치기" }));
    dialog2 = await screen.findByRole("dialog");
    fireEvent.click(within(dialog2).getByRole("button", { name: /규칙 풀기/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(4));
    expect(callsTo("/decide", "POST")[3].body).toEqual({ id: "acct|R8", decision: "clear", remember: true });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("같은 받는 분 규칙을 풀었어요. 다시 저절로 대조해요."));
  });

  it("30분 넘게 안 가져왔으면 화면을 열 때 한 번 저절로 가져오기(알림 없음) · 다시 읽은 뒤에는 가져오지 않음", async () => {
    let stale = true;
    stubApi((url, method) => {
      if (url.pathname === API) return json(viewOf({ stale }));
      if (url.pathname === `${API}/sync` && method === "POST") {
        stale = false;
        return json({ ...SYNC_STATE, autoConfirmed: 2 });
      }
      return undefined;
    });
    renderPage();
    await waitFor(() => expect(callsTo("/sync", "POST")).toHaveLength(1));
    expect(callsTo("/sync", "POST")[0].body).toEqual({ trigger: "view" });
    await waitFor(() => expect(callsTo("").length).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(callsTo("/sync", "POST")).toHaveLength(1);
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("지금 가져오기 · 통장 출금을 못 가져오면 까닭과 '바로빌에서 계좌 등록'(바로빌 화면 새 창)", async () => {
    const bankError = { ok: false, error: "바로빌에 등록된 계좌가 없어요.", rows: 0, from: "2026-11-01", to: "2026-12-14", partial: false, accounts: [] };
    let failing = false;
    stubApi((url, method) => {
      if (url.pathname === API) return json(viewOf(failing ? { sync: { ...SYNC_STATE, bank: bankError } } : {}));
      if (url.pathname === `${API}/sync` && method === "POST") return json(failing ? { ...SYNC_STATE, bank: bankError } : SYNC_STATE);
      if (url.pathname === `${API}/barobill-url` && method === "POST") return json({ page: "bank", url: "https://www.barobill.co.kr/bank?token=abc", env: "live" });
      return undefined;
    });
    renderPage();
    await screen.findByText("확인할 출금");
    fireEvent.click(screen.getByRole("button", { name: "지금 가져오기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("통장 출금 8건 · 세금계산서 6장을 가져와 대조했어요."));
    expect(callsTo("/sync", "POST")[0].body).toEqual({ trigger: "admin" });

    failing = true;
    fireEvent.click(screen.getByRole("button", { name: "지금 가져오기" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("통장 출금을 가져오지 못했어요. 맨 위 가져오기 줄의 안내를 확인해 주세요."));
    expect(await screen.findByText(/통장 출금: 바로빌에 등록된 계좌가 없어요/)).toBeTruthy();
    const fakeWindow = { document: { title: "", body: { textContent: "" } }, closed: false, location: { href: "" }, opener: {} as unknown, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockImplementation(() => fakeWindow as unknown as Window);
    const syncBar = document.querySelector(".trc-sync") as HTMLElement;
    fireEvent.click(within(syncBar).getByRole("button", { name: /바로빌에서 계좌 등록/ }));
    await waitFor(() => expect(fakeWindow.location.href).toBe("https://www.barobill.co.kr/bank?token=abc"));
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(callsTo("/barobill-url", "POST")[0].body).toEqual({ page: "bank" });
    expect(fakeWindow.opener).toBeNull();
  });

  it("바로빌 준비 안 됨: 까닭 · 지금 가져오기 막음 · 045 표가 없는 DB는 안내만", async () => {
    stubApi((url) => (url.pathname === API ? json(viewOf({ barobill: { ready: false, problem: "세금계산서 메뉴의 '바로빌 연결' 칸에서 두고홀딩스 바로빌 아이디를 먼저 넣어 주세요." } })) : undefined));
    renderPage();
    expect(await screen.findByText(/바로빌 아이디를 먼저 넣어 주세요/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "지금 가져오기" }) as HTMLButtonElement).disabled).toBe(true);
    // 안내 칸의 세금계산서 메뉴 링크
    expect(screen.getAllByRole("link", { name: "세금계산서 메뉴" })[0].getAttribute("href")).toBe("/admin/taxInvoices");
    cleanup();

    stubApi((url) => (url.pathname === API ? json(viewOf({ ready: false, withdrawals: [], supplierInvoices: [], payoutsWithoutBank: [], months: [], bySupplier: [] })) : undefined));
    renderPage();
    expect(await screen.findByText(/운영 배포 뒤에 쓸 수 있어요/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "달마다 보낸 돈과 받은 세금계산서" })).toBeNull();
  });
});
