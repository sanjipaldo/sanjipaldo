// 공급사 정산 자동화(2026-11-30 관리자 요청): 맨 위 '오늘 지급할 것 N건'(매일·주·월 정산을 오늘 날짜로) → 누르면 보낼 금액·계좌 목록,
// [송금 진행](금액·계좌 복사 → 보냈어요 → 입금 기록), 물품 대금 세금계산서 발행 대기 → 공급사 '발행했어요' → 두고푸드 '발행 확인' → 발행 완료.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { SupplierSettlementsAdmin } from "@/pages/admin/SupplierSettlementsAdmin";
import { dueLabel, payoutTiming } from "@/pages/admin/supplier-due-payouts";
import { SupplierHome } from "@/pages/supplier/supplier-dashboard";
import { GoodsInvoiceBox } from "@/pages/supplier/supplier-goods-invoice";

type Call = { url: string; method: string; body: unknown };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: String((data as { message?: string })?.message ?? "오류") } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

function stubApi(handler: (url: string, method: string, body: unknown) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = init?.body ?? null;
    const body = typeof raw === "string" ? JSON.parse(raw) : raw;
    calls.push({ url, method, body });
    return handler(url, method, body) ?? new Response(JSON.stringify({ ok: false, error: { message: "없는 주소" } }), { status: 404, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

const writeText = vi.fn(async () => undefined);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-30T03:00:00.000Z")); // 한국 11월 30일(월) 낮 12시
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  writeText.mockClear();
  document.body.innerHTML = "";
});

const HANA = { bankName: "하나은행", accountNumber: "123-456789-01234", accountHolder: "명일엠에스" };
const DUE = {
  today: "2026-11-30",
  items: [
    { kind: "daily", period: "2026-11-30", start: "2026-11-30", end: "2026-11-30", payoutFrom: "2026-11-30", payoutTo: "2026-11-30", due: "today", supplierName: "명일엠에스", supplierId: "sup-m", type: "commission", commissionRate: 10, goodsAmount: 24240, shippingFee: 0, payoutAmount: 24240, costAmount: 20200, carry: 0, suggested: 24240, account: HANA },
    { kind: "weekly", period: "2026-11-23", start: "2026-11-23", end: "2026-11-29", payoutFrom: "2026-11-30", payoutTo: "2026-11-30", due: "today", supplierName: "주식회사 마고", supplierId: "sup-g", type: "commission", commissionRate: 10, goodsAmount: 13200, shippingFee: 4000, payoutAmount: 17200, costAmount: 0, carry: -14500, suggested: 31700, account: null },
    { kind: "monthly", period: "2026-10", start: "2026-10-01", end: "2026-10-31", payoutFrom: "2026-11-01", payoutTo: "2026-11-03", due: "overdue", supplierName: "가을농장", supplierId: "sup-c", type: "wholesale", commissionRate: 10, goodsAmount: 15000, shippingFee: 0, payoutAmount: 15000, costAmount: 15000, carry: 0, suggested: 15000, account: { bankName: "농협은행", accountNumber: "301-1234-5678-91", accountHolder: "가을농장" } }
  ],
  totals: { today: { count: 2, amount: 41440, suggested: 55940 }, overdue: { count: 1, amount: 15000, suggested: 15000 } }
};

const rowBase = { registered: true, hasAccount: true, explicit: true, type: "commission", cycle: "weekly", commissionRate: 10, returnAmount: 0, costAmount: 0, costMissing: 0, commission: 0, netIncome: 0, doogoProfit: 0, paidAt: null, doneAt: null, memo: null, updatedAt: null, updatedBy: null, recorded: null, changedAfterRecord: false, carryBefore: 0, paid: null, goodsInvoice: null, account: null, quantity: 1, orders: 1 };
const invoice = (status: string, extra: Record<string, unknown> = {}) => ({ status, amount: 0, approvalNo: null, issuedOn: null, reportedAt: null, confirmedAt: null, ...extra });
function weeklyView() {
  const rows = [
    { ...rowBase, supplierName: "주식회사 마고", supplierId: "sup-g", saleAmount: 13200, netAmount: 13200, goodsAmount: 13200, shippingFee: 4000, payoutAmount: 17200, status: "pending", carryBefore: -14500, account: { bankName: "국민은행", accountNumber: "111-22-3333-444", accountHolder: "주식회사 마고" } },
    { ...rowBase, supplierName: "명일엠에스", supplierId: "sup-m", saleAmount: 24240, netAmount: 24240, goodsAmount: 24240, costAmount: 20200, shippingFee: 0, payoutAmount: 24240, status: "pending" },
    { ...rowBase, supplierName: "농업회사법인 다미 주식회사", supplierId: "sup-d", saleAmount: 95480, netAmount: 95480, goodsAmount: 95480, payoutAmount: 95480, status: "paid", paidAt: "2026-11-30T01:00:00.000Z", paid: { amount: 100800, paidOn: "2026-11-30", recordedPayout: 95480, diff: 5320, entered: true }, goodsInvoice: invoice("waiting", { amount: 100800 }) },
    { ...rowBase, supplierName: "주식회사 대현에벤에셀", supplierId: "sup-h", saleAmount: 1295500, netAmount: 1295500, goodsAmount: 1295500, shippingFee: 150500, payoutAmount: 1446000, status: "paid", paidAt: "2026-11-30T01:00:00.000Z", paid: { amount: 1431500, paidOn: "2026-11-30", recordedPayout: 1446000, diff: -14500, entered: true }, goodsInvoice: invoice("reported", { amount: 1431500, approvalNo: "20261130-41000012-34567890", issuedOn: "2026-11-30", reportedAt: "2026-11-30T02:00:00.000Z" }) },
    { ...rowBase, supplierName: "봄날농원", supplierId: "sup-a", saleAmount: 50000, netAmount: 50000, goodsAmount: 50000, payoutAmount: 50000, status: "paid", paidAt: "2026-11-30T01:00:00.000Z", paid: { amount: 50000, paidOn: "2026-11-30", recordedPayout: 50000, diff: 0, entered: false }, goodsInvoice: invoice("confirmed", { amount: 50000, issuedOn: "2026-11-30", confirmedAt: "2026-11-30T02:30:00.000Z" }) }
  ];
  return { kind: "weekly", period: "2026-11-23", start: "2026-11-23", end: "2026-11-29", payoutFrom: "2026-11-30", payoutTo: "2026-11-30", closed: true, rows, totals: { netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 0, commission: 0, doogoProfit: 0, done: 0, paid: 3, pending: 2 }, otherCycle: { suppliers: 0, payoutAmount: 0 }, sync: null };
}
const emptyView = (kind: string, period: string) => ({ kind, period, start: `${period}-01`, end: `${period}-31`, payoutFrom: "2026-11-01", payoutTo: "2026-11-03", closed: true, rows: [], totals: { netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 0, commission: 0, doogoProfit: 0, done: 0, paid: 0, pending: 0 }, otherCycle: { suppliers: 0, payoutAmount: 0 }, sync: null });

function adminApi() {
  return stubApi((url, method) => {
    if (url.includes("/settlements/due")) return json(DUE);
    if (url.includes("/settlements/goods-invoice") && method === "PUT") return json({ goodsInvoice: invoice("confirmed") });
    if (url.includes("/baljuora/admin/settlements") && method === "GET") {
      const params = new URL(url, "http://localhost").searchParams;
      return json(params.get("kind") === "weekly" ? weeklyView() : emptyView(params.get("kind") ?? "monthly", params.get("period") ?? "2026-10"));
    }
    if (url.includes("/baljuora/admin/settlements") && method === "PUT") return json({ state: { status: "paid" } });
    return undefined;
  });
}

describe("관리자 공급사 정산: 첫 화면 '오늘 지급'(지급일이 된 것만)", () => {
  it("첫 탭에 매일·주·월 정산을 모아 오늘 지급·밀린 지급 카드 — 송금 진행·지급 완료·정산 표에서 보기, 다른 탭에서는 맨 위 띠로", async () => {
    vi.stubGlobal("confirm", () => true);
    const calls = adminApi();
    render(<MemoryRouter><SupplierSettlementsAdmin /></MemoryRouter>);
    // 첫 화면 = '오늘 지급' 탭(2026-12-08 관리자 요청 "실제로 오늘 지급해야 하는 것만") — 띠·팝업 없이 바로 카드
    const todayTab = screen.getByRole("tab", { name: /오늘 지급/ });
    expect(todayTab.getAttribute("aria-selected")).toBe("true");
    const today = await screen.findByLabelText("오늘 지급할 것");
    expect(within(todayTab).getByText("3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /오늘 지급할 것 2건/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    const kpi = today.querySelector(".ssa-today-kpi") as HTMLElement;
    expect(within(kpi).getByText("11월 30일(월) 지급할 것 · 2건").parentElement?.textContent).toContain("55,940원");
    expect(within(kpi).getByText("매일 정산 1 · 주 정산 1 · 월 정산 0")).toBeTruthy();
    expect(within(kpi).getByText("밀린 지급 · 1건").parentElement?.textContent).toContain("15,000원");
    expect(within(kpi).getByText("모두 보내면").parentElement?.textContent).toContain("70,940원");
    // 정산 탭 표는 탭을 누르기 전에는 부르지 않음
    expect(calls.some((call) => call.url.includes("/baljuora/admin/settlements?"))).toBe(false);

    expect(within(today).getByRole("region", { name: "오늘 지급" })).toBeTruthy();
    expect(within(today).getByRole("region", { name: "밀린 지급" })).toBeTruthy();
    const card = (name: string) => within(screen.getByLabelText("오늘 지급할 것")).getByText(name).closest("li") as HTMLElement;
    // 명일엠에스(매일 정산): 오늘 들어온 주문 → 오늘 지급, 발주오라 매입원가 합계 안내(원가로 보내는 거래일 수 있음)
    const myeongil = card("명일엠에스");
    expect(within(myeongil).getByText("매일 정산")).toBeTruthy();
    expect(within(myeongil).getByText("11월 30일(월) 판매분")).toBeTruthy();
    expect(within(myeongil).getByText("오늘 지급")).toBeTruthy();
    expect(within(myeongil).getByText("24,240원")).toBeTruthy();
    expect(within(myeongil).getByText(/발주오라 매입원가 합계 20,200원/)).toBeTruthy();
    expect(myeongil.textContent).toContain("하나은행 123-456789-01234 · 명일엠에스");
    // 마고(주 정산): 지난 정산 덜 보냄 14,500원 함께 정리 → 31,700원 · 계좌 없음
    const mago = card("주식회사 마고");
    expect(within(mago).getByText("31,700원")).toBeTruthy();
    expect(within(mago).getByText("지난 정산 덜 보냄 14,500원 함께 정리")).toBeTruthy();
    expect(mago.textContent).toContain("입금 계좌 없음");
    // 가을농장(월 정산): 지난달 판매분, 지급일이 지남
    const autumn = card("가을농장");
    expect(within(autumn).getByText("2026년 10월 판매분")).toBeTruthy();
    expect(within(autumn).getByText("11월 1~3일 지급일 · 27일 지남")).toBeTruthy();

    // 송금 진행 → 송금 창: 보낼 금액·계좌 복사
    await act(async () => { fireEvent.click(within(myeongil).getByRole("button", { name: /송금 진행/ })); });
    const transfer = await screen.findByRole("dialog", { name: "명일엠에스에 보내기" });
    expect(within(transfer).getAllByText("24,240원").length).toBeGreaterThan(0);
    expect(within(transfer).getByText("123-456789-01234")).toBeTruthy();
    await act(async () => { fireEvent.click(within(transfer).getByRole("button", { name: /계좌번호 복사/ })); });
    expect(writeText).toHaveBeenLastCalledWith("12345678901234");
    await act(async () => { fireEvent.click(within(transfer).getByRole("button", { name: /모두 복사/ })); });
    expect(writeText).toHaveBeenLastCalledWith("하나은행 123-456789-01234 명일엠에스 24,240원");
    await act(async () => { fireEvent.click(within(transfer).getByRole("button", { name: /금액 복사/ })); });
    expect(writeText).toHaveBeenLastCalledWith("24240");
    expect(within(transfer).getByText(/자동 송금\)는 왜 안 되나요/)).toBeTruthy();

    // 보냈어요 → 입금 기록 창(보낸 금액 · 오늘) → 그 건의 정산 종류·기간으로 저장(메모는 비워 두면 보내지 않음)
    await act(async () => { fireEvent.click(within(transfer).getByRole("button", { name: /보냈어요/ })); });
    const payout = await screen.findByRole("dialog", { name: "명일엠에스 입금 기록" });
    expect((within(payout).getByLabelText("입금한 금액") as HTMLInputElement).value).toBe("24,240");
    await act(async () => { fireEvent.click(within(payout).getByRole("button", { name: "지급 완료로 기록" })); });
    const put = calls.find((call) => call.method === "PUT" && call.url.includes("/baljuora/admin/settlements"));
    expect(put?.body).toEqual({ supplierName: "명일엠에스", kind: "daily", period: "2026-11-30", status: "paid", paidAmount: 24240, paidOn: "2026-11-30" });
    expect(toastMock.success).toHaveBeenCalledWith("명일엠에스: 24,240원 입금 기록 · 세금계산서 발행 대기");
    // 저장하면 오늘 지급 목록을 다시 불러옴(창 없이 첫 화면 그대로, 정산 탭 표는 부르지 않음)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.filter((call) => call.url.includes("/settlements/due")).length).toBeGreaterThanOrEqual(2);
    expect(calls.some((call) => call.url.includes("/baljuora/admin/settlements?"))).toBe(false);

    // 지급 완료 → 처음 금액 = 보낼 금액(지난 차이 포함) → 취소하면 창만 닫힘
    await act(async () => { fireEvent.click(within(card("주식회사 마고")).getByRole("button", { name: /지급 완료/ })); });
    const magoPay = await screen.findByRole("dialog", { name: "주식회사 마고 입금 기록" });
    expect((within(magoPay).getByLabelText("입금한 금액") as HTMLInputElement).value).toBe("31,700");
    await act(async () => { fireEvent.click(within(magoPay).getByRole("button", { name: "취소" })); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("오늘 지급할 것")).toBeTruthy();

    // 정산 표에서 보기 → 그 건의 탭·기간(월 정산 2026-10)
    await act(async () => { fireEvent.click(within(card("가을농장")).getByRole("button", { name: /정산 표에서 보기/ })); });
    await waitFor(() => expect(calls.some((call) => call.url.includes("kind=monthly&period=2026-10"))).toBe(true));
    expect(screen.getByRole("tab", { name: /월 정산 지급/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByLabelText("오늘 지급할 것")).toBeNull();
    // 다른 탭에서는 맨 위 띠 → 누르면 첫 탭 '오늘 지급'으로
    const banner = await screen.findByRole("button", { name: /오늘 지급할 것 2건/ });
    expect(banner.textContent).toContain("55,940원");
    expect(banner.textContent).toContain("밀린 지급 1건 · 15,000원");
    expect(banner.textContent).toContain("11월 30일(월)");
    await act(async () => { fireEvent.click(banner); });
    expect(screen.getByRole("tab", { name: /오늘 지급/ }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByLabelText("오늘 지급할 것")).toBeTruthy();
  });

  it("지급할 것이 없으면 '오늘 지급할 것이 없어요', 불러오지 못하면 다시 불러오기", async () => {
    let fail = true;
    stubApi((url, method) => {
      if (url.includes("/settlements/due")) return fail ? json({ message: "서버 오류" }, 500) : json({ ...DUE, items: [], totals: { today: { count: 0, amount: 0, suggested: 0 }, overdue: { count: 0, amount: 0, suggested: 0 } } });
      if (url.includes("/baljuora/admin/settlements") && method === "GET") return json(weeklyView());
      return undefined;
    });
    render(<MemoryRouter><SupplierSettlementsAdmin /></MemoryRouter>);
    expect(await screen.findByText("오늘 지급할 것을 불러오지 못했어요.")).toBeTruthy();
    fail = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" })); });
    expect(await screen.findByText(/오늘 지급할 것이 없어요/)).toBeTruthy();
  });

  it("dueLabel: 오늘 · 월 정산 남은 날 · 지난 날", () => {
    expect(dueLabel({ due: "today", payoutFrom: "2026-11-30", payoutTo: "2026-11-30" }, "2026-11-30")).toBe("오늘 지급");
    expect(dueLabel({ due: "today", payoutFrom: "2026-12-01", payoutTo: "2026-12-03" }, "2026-12-01")).toBe("12월 1~3일 지급 · 2일 남음");
    expect(dueLabel({ due: "today", payoutFrom: "2026-12-01", payoutTo: "2026-12-03" }, "2026-12-03")).toBe("12월 1~3일 지급 · 오늘까지");
    expect(dueLabel({ due: "overdue", payoutFrom: "2026-11-23", payoutTo: "2026-11-23" }, "2026-11-30")).toBe("11월 23일(월) 지급일 · 7일 지남");
  });

  it("payoutTiming: 지급일 전 '지급 예정' · 지급일(월 정산 1~3일) '오늘 지급' · 지난 뒤 '지급일 지남'", () => {
    expect(payoutTiming("2026-12-14", "2026-12-14", "2026-12-08")).toEqual({ tone: "upcoming", label: "지급 예정", detail: "12월 14일(월) 지급 · 6일 뒤" });
    expect(payoutTiming("2026-12-09", "2026-12-09", "2026-12-08")).toEqual({ tone: "upcoming", label: "지급 예정", detail: "12월 9일(수) 지급 · 내일" });
    expect(payoutTiming("2026-12-08", "2026-12-08", "2026-12-08")).toEqual({ tone: "today", label: "오늘 지급", detail: "12월 8일(화) 지급일" });
    expect(payoutTiming("2027-01-01", "2027-01-03", "2027-01-02")).toEqual({ tone: "today", label: "오늘 지급", detail: "1월 1~3일 지급 · 1일 남음" });
    expect(payoutTiming("2026-12-07", "2026-12-07", "2026-12-08")).toEqual({ tone: "late", label: "지급일 지남", detail: "12월 7일(월) 지급일 · 1일 지남" });
    expect(payoutTiming("2026-12-01", "2026-12-03", "2026-12-08")).toEqual({ tone: "late", label: "지급일 지남", detail: "12월 1~3일 지급일 · 5일 지남" });
  });
});

describe("관리자 공급사 정산 표: 송금 진행 · 물품 대금 세금계산서", () => {
  it("지급 대기 줄의 '송금 진행'(지급 완료로 옆) · 지급 완료 줄의 세금계산서 발행 대기 → 발행 확인 · 공급사 알림 · 발행 완료 되돌리기", async () => {
    vi.stubGlobal("confirm", () => true);
    const calls = adminApi();
    render(<MemoryRouter><SupplierSettlementsAdmin /></MemoryRouter>);
    await act(async () => { fireEvent.click(screen.getByRole("tab", { name: /주 정산 지급/ })); });
    const rowOf = async (name: string) => (await screen.findByText(name, { selector: "strong" })).closest("tr") as HTMLElement;

    // 지급 대기 줄: 송금 진행 + 지급 완료로, 지급 완료 줄에는 송금 진행 없음
    const mago = await rowOf("주식회사 마고");
    // 지급일(11.30 월)이 오늘이라 '오늘 지급'(2026-12-08 지급 대기 줄 지급일 상태) · 위 카드에 오늘 지급 2곳
    expect(within(mago).getByText("오늘 지급")).toBeTruthy();
    expect(within(mago).getByText("11월 30일(월) 지급일")).toBeTruthy();
    expect(screen.getByText(/오늘 지급 2곳 · 지급 완료 3곳/)).toBeTruthy();
    // 지급 주기 → 공급사 관리 정산 방식 링크
    expect(within(mago).getByRole("link", { name: "주 정산" }).getAttribute("href")).toBe("/admin/suppliers?supplier=sup-g");
    const actions = within(mago).getAllByRole("button").map((button) => button.textContent?.trim());
    expect(actions.indexOf("송금 진행")).toBeGreaterThanOrEqual(0);
    expect(actions.indexOf("송금 진행") + 1).toBe(actions.indexOf("지급 완료로"));
    expect(within(await rowOf("봄날농원")).queryByRole("button", { name: /송금 진행/ })).toBeNull();
    await act(async () => { fireEvent.click(within(mago).getByRole("button", { name: "주식회사 마고 송금 진행" })); });
    const transfer = await screen.findByRole("dialog", { name: "주식회사 마고에 보내기" });
    expect(within(transfer).getByText("31,700원")).toBeTruthy();
    expect(within(transfer).getByText("111-22-3333-444")).toBeTruthy();
    expect(within(transfer).getByText("11월 30일(월) 지급")).toBeTruthy();
    await act(async () => { fireEvent.click(within(transfer).getAllByRole("button", { name: "닫기" }).at(-1)!); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 판매수수료인데 발주오라 매입원가 합계가 판매 금액보다 작으면 물품 대금 칸에 안내 + 공급사 관리 링크
    const myeongil = await rowOf("명일엠에스");
    expect(within(myeongil).getByText(/매입원가 합계 20,200원/)).toBeTruthy();
    expect(within(myeongil).getByRole("link", { name: /정산 방식 확인/ }).getAttribute("href")).toBe("/admin/suppliers?supplier=sup-m");

    // 지급 완료 3곳 중 세금계산서 완료 1곳 · 공급사 알림 안내
    expect(screen.getByText(/세금계산서 완료 1\/3곳/)).toBeTruthy();
    expect(screen.getByText(/공급사가 물품 대금 세금계산서를 발행했다고 알렸어요/).textContent).toContain("주식회사 대현에벤에셀");
    const daehyun = await rowOf("주식회사 대현에벤에셀");
    expect(within(daehyun).getByText("공급사 발행 알림 · 확인 필요")).toBeTruthy();
    expect(within(daehyun).getByText("11.30 발행 · 승인번호 …34567890 · 1,431,500원")).toBeTruthy();

    // 다미: 발행 대기(입금한 100,800원) → 발행 확인 창 → 승인번호 검사 → 발행 완료로 표시
    const dami = await rowOf("농업회사법인 다미 주식회사");
    expect(within(dami).getByText("세금계산서 발행 대기")).toBeTruthy();
    expect(within(dami).getByText("100,800원 · 공급사 → 두고푸드")).toBeTruthy();
    await act(async () => { fireEvent.click(within(dami).getByRole("button", { name: "농업회사법인 다미 주식회사 세금계산서 발행 확인" })); });
    const confirm = await screen.findByRole("dialog", { name: "농업회사법인 다미 주식회사 세금계산서 확인" });
    expect(within(confirm).getByText("100,800원")).toBeTruthy();
    const submit = within(confirm).getByRole("button", { name: /발행 완료로 표시/ }) as HTMLButtonElement;
    await act(async () => { fireEvent.change(within(confirm).getByLabelText("승인번호"), { target: { value: "12" } }); });
    expect(within(confirm).getByText(/숫자·영문과 붙임표\(-\)로 적어 주세요/)).toBeTruthy();
    expect(submit.disabled).toBe(true);
    // 홈택스 승인번호 끝 8자리에 영문 소문자가 섞여도 받음(2026-12-15)
    await act(async () => { fireEvent.change(within(confirm).getByLabelText("승인번호"), { target: { value: "20261130-41000012-h5qghsch" } }); });
    expect(within(confirm).queryByRole("alert")).toBeNull();
    await act(async () => { fireEvent.change(within(confirm).getByLabelText("승인번호"), { target: { value: "20261130-41000012-99999999" } }); });
    await act(async () => { fireEvent.change(within(confirm).getByLabelText("발행일"), { target: { value: "2026-11-30" } }); });
    await act(async () => { fireEvent.click(submit); });
    const confirmed = calls.find((call) => call.url.includes("/settlements/goods-invoice"));
    expect(confirmed?.method).toBe("PUT");
    expect(confirmed?.body).toEqual({ supplierName: "농업회사법인 다미 주식회사", kind: "weekly", period: "2026-11-23", status: "confirmed", approvalNo: "20261130-41000012-99999999", issuedOn: "2026-11-30" });
    expect(toastMock.success).toHaveBeenCalledWith("농업회사법인 다미 주식회사: 세금계산서 발행 완료로 표시했어요.");

    // 봄날: 발행 완료 → 되돌리기(발행 대기)
    const spring = await rowOf("봄날농원");
    expect(within(spring).getByText("세금계산서 발행 완료")).toBeTruthy();
    await act(async () => { fireEvent.click(within(spring).getByRole("button", { name: "봄날농원 세금계산서 발행 완료 되돌리기" })); });
    const undo = calls.filter((call) => call.url.includes("/settlements/goods-invoice")).at(-1);
    expect(undo?.body).toEqual({ supplierName: "봄날농원", kind: "weekly", period: "2026-11-23", status: "waiting" });
  });
});

describe("공급사 센터: 물품 대금 세금계산서 '발행했어요'", () => {
  const profile = {
    supplier: { id: "sup-a", name: "봄날농원", representative: null, phone: null, email: null, address: null, businessNumber: null },
    account: { id: "acc-1", username: "spring", isActive: true, commissionRate: 10, settlementCycle: "weekly" as const, lastLoginAt: null, createdAt: "2026-11-20T00:00:00Z" }
  };
  function dashboard(todo: unknown[]) {
    return {
      ...profile,
      settlement: { type: "commission", commissionRate: 10, cycle: "weekly" },
      today: "2026-11-30",
      month: "2026-11",
      sales: { totals: { saleAmount: 0, saleQuantity: 0, returnAmount: 0, returnQuantity: 0, orderCount: 0, netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 0, commission: 0, netIncome: 0, costMissing: 0 }, ranking: [], hasAnySales: false, days: [], payoutDays: [] },
      upcomingSettlement: { cycle: "weekly", start: "2026-11-30", end: "2026-12-06", payoutStart: "2026-12-07", payoutEnd: "2026-12-07", netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 0, commission: 0, netIncome: 0, costMissing: 0, state: null, goodsInvoice: null },
      goodsInvoiceTodo: todo,
      fees: [],
      products: { total: 1, soldOut: 0, hidden: 0 },
      requests: { pending: 0, recent: [] }
    };
  }
  const waiting = { cycle: "weekly", start: "2026-11-23", end: "2026-11-29", payoutStart: "2026-11-30", payoutEnd: "2026-11-30", paidOn: "2026-11-30", goodsInvoice: invoice("waiting", { amount: 43000 }) };
  const reported = { cycle: "weekly", start: "2026-11-16", end: "2026-11-22", payoutStart: "2026-11-23", payoutEnd: "2026-11-23", paidOn: null, goodsInvoice: invoice("reported", { amount: 20000, approvalNo: "20261124-41000012-11112222", issuedOn: "2026-11-24" }) };

  it("대시보드 '세금계산서 발행할 것': 입금 금액으로 발행 → '발행했어요'(승인번호 선택) → 두고푸드 확인 중", async () => {
    const calls = stubApi((url, method) => {
      if (url.includes("/supplier/dashboard")) return json(dashboard([waiting, reported]));
      if (url.includes("/supplier/settlements/goods-invoice") && method === "POST") return json({ goodsInvoice: invoice("reported", { amount: 43000, issuedOn: "2026-11-30" }) });
      return undefined;
    });
    render(<MemoryRouter><SupplierHome profile={profile} reloadKey={0} onCreate={() => undefined} /></MemoryRouter>);
    const card = await screen.findByRole("region", { name: "세금계산서 발행할 것" });
    expect(within(card).getByRole("heading", { name: "세금계산서 발행할 것 1건" })).toBeTruthy();
    const first = within(card).getByText("11.23 ~ 11.29 판매분").closest("li") as HTMLElement;
    expect(within(first).getByText("11.30 입금")).toBeTruthy();
    expect(within(first).getByText("세금계산서 발행 대기")).toBeTruthy();
    expect(within(first).getByText("43,000원")).toBeTruthy();
    const second = within(card).getByText("11.16 ~ 11.22 판매분").closest("li") as HTMLElement;
    expect(within(second).getByText("발행 알림을 보냈어요 · 두고푸드 확인 중")).toBeTruthy();
    expect(within(second).getByText(/승인번호 20261124-41000012-11112222/)).toBeTruthy();
    expect(within(second).getByText("11월 23일(월) 입금")).toBeTruthy();

    await act(async () => { fireEvent.click(within(first).getByRole("button", { name: "세금계산서 발행했어요" })); });
    const send = within(first).getByRole("button", { name: "두고푸드에 알리기" }) as HTMLButtonElement;
    await act(async () => { fireEvent.change(within(first).getByLabelText("승인번호"), { target: { value: "abc" } }); });
    expect(within(first).getByText(/모르면 비워 두세요/)).toBeTruthy();
    expect(send.disabled).toBe(true);
    await act(async () => { fireEvent.change(within(first).getByLabelText("승인번호"), { target: { value: "" } }); });
    expect((within(first).getByLabelText("발행일") as HTMLInputElement).value).toBe("2026-11-30");
    await act(async () => { fireEvent.click(send); });
    const post = calls.find((call) => call.method === "POST");
    expect(post?.url).toContain("/supplier/settlements/goods-invoice");
    expect(post?.body).toEqual({ start: "2026-11-23", cycle: "weekly", approvalNo: null, issuedOn: "2026-11-30" });
    expect(await within(first).findByText("발행 알림을 보냈어요 · 두고푸드 확인 중")).toBeTruthy();
    expect(toastMock.success).toHaveBeenCalledWith("두고푸드에 세금계산서 발행을 알렸어요.");
  });

  it("발행할 것이 없으면 칸을 그리지 않고, 확인 완료 상태는 문구만", async () => {
    stubApi((url) => (url.includes("/supplier/dashboard") ? json(dashboard([])) : undefined));
    render(<MemoryRouter><SupplierHome profile={profile} reloadKey={0} onCreate={() => undefined} /></MemoryRouter>);
    await screen.findByText(/다음 정산은/);
    expect(screen.queryByRole("region", { name: "세금계산서 발행할 것" })).toBeNull();
    document.body.innerHTML = "";
    render(<GoodsInvoiceBox invoice={invoice("confirmed", { amount: 50000, issuedOn: "2026-11-30" }) as never} start="2026-11-23" cycle="weekly" />);
    expect(screen.getByText("세금계산서 확인 완료")).toBeTruthy();
    expect(screen.getByText(/11.30 발행 · 두고푸드가 확인했어요/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
