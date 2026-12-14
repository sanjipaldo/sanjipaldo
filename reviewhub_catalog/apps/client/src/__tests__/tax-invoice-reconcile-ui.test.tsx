// 세금계산서 > 매입처 '통장 출금 ↔ 세금계산서 대조'(2026-12-14 관리자 요청 "공급사에 돈을 보내면 공급사가 세금계산서를 발행해 줘야
// 하는데 깜빡하는 경우가 있어 — 출금할 때마다 받았는지 DB센터에서 대조, 바로빌로 자동"). 서버 응답을 흉내 내 화면만 봅니다:
//  · 발행할 것 보기 = 확인할 출금(미발행 · 확인 필요 · 금액 다름 · 기다리는 중) + 거르기 · 다른 달 미발행 알림 · 통장에서 못 찾은 지급 · 짝 없는 세금계산서
//  · 출금 정하기 창(공급사 · 공급사 지급 아님 · 같은 받는 분 다음에도 · 원래대로 · 규칙 풀기)
//  · 30분 넘게 안 가져왔으면 한 번 저절로 가져오기 · 저절로 발행 확인하면 물품 대금 칸을 다시 읽게 · 지금 가져오기 · 바로빌 계좌 등록 창
//  · 발행 완료 보기 = 맞은 출금 · 공급사 지급 아님 · 받은 세금계산서 · 045 표가 없는 DB
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { TaxInvoiceReconcilePanel, reconcileAttention } from "@/pages/admin/tax-invoice-reconcile";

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
  return { id: "acct|R0", date: "2026-12-08", time: "10:15", amount: 0, account: "하나은행 1234", text: "", status: "linked", how: "name", supplierName: null, candidates: [], decided: false, rulable: true, payouts: [], invoice: null, noBusinessNumber: false, ...partial };
}

const ROWS = [
  withdrawal({ id: "acct|R1", text: "봄날농원 · 인터넷", amount: 1_200_000, supplierName: "봄날농원", payouts: [payout("봄날농원", 1_200_000, "2026-12-08")], invoice: received(1_200_000, "20261206-41000000-00000001") }),
  withdrawal({ id: "acct|R2", date: "2026-12-10", time: "09:00", text: "건물임대료 · 12월분 · 인터넷", amount: 2_000_000, status: "unknown", how: null }),
  withdrawal({ id: "acct|R3", date: "2026-12-10", time: "11:30", text: "산들농장 · 인터넷", amount: 700_000, status: "no_record", supplierName: "산들농장", invoice: { status: "partial", how: null, expected: 700_000, received: 650_000, deadline: "2027-01-10", invoices: [{ key: "20261210-41000000-00000066", writeDate: "2026-12-10", total: 650_000, taxType: 1, corpName: "산들농장" }] } }),
  withdrawal({ id: "acct|R4", date: "2026-12-09", time: "09:00", text: "대량이체 · 2건", amount: 500_000, how: "bulk", payouts: [payout("하늘과수원", 300_000, "2026-12-09"), payout("구름유통", 200_000, "2026-12-09")], invoice: { status: "waiting", how: null, expected: 500_000, received: 300_000, deadline: "2027-01-10", invoices: [] } }),
  withdrawal({ id: "acct|R5", date: "2026-12-01", time: "08:30", text: "들녘농원", amount: 800_000, supplierName: "들녘농원", payouts: [payout("들녘농원", 800_000, "2026-11-30", "2026-11-01", "2026-11-30")], invoice: { status: "missing", how: null, expected: 800_000, received: 0, deadline: "2026-12-10", invoices: [] } }),
  withdrawal({ id: "acct|R6", date: "2026-12-11", time: "14:00", text: "카드대금", amount: 330_000, status: "ignored", how: "decision", decided: true }),
  withdrawal({ id: "acct|R7", date: "2026-12-12", time: "16:20", text: "김바다", amount: 410_000, status: "unknown", how: null, candidates: ["바다상회"] }),
  withdrawal({ id: "acct|R8", date: "2026-12-13", time: "09:00", text: "건물 임대료 · 1월분", amount: 2_000_000, status: "ignored", how: "rule" })
];

const SUPPLIER_INVOICES = [
  { key: "20261210-41000000-00000066", writeDate: "2026-12-10", issueDate: "2026-12-10", supplierName: "산들농장", corpName: "산들농장", total: 650_000, supply: 590_909, tax: 59_091, taxType: 1, modified: false, itemName: "농산물", late: false, linked: false },
  { key: "20261206-41000000-00000001", writeDate: "2026-12-06", issueDate: "2026-12-06", supplierName: "봄날농원", corpName: "봄날농원", total: 1_200_000, supply: 1_200_000, tax: 0, taxType: 3, modified: false, itemName: "사과", late: false, linked: true }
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
    totals: { withdrawals: 8, withdrawalAmount: 7_440_000, linked: 3, noRecord: 1, unknown: 2, ignored: 2, received: 1, partial: 1, waiting: 1, missing: 1, missingAmount: 800_000 },
    withdrawals: ROWS,
    payoutsWithoutBank: [{ ...payout("명일엠에스", 300_000, "2026-12-02", "2026-11-01", "2026-11-30"), kind: "monthly", period: "2026-11", invoice: { status: "waiting", how: null, expected: 300_000, received: 0, deadline: "2026-12-10", invoices: [] }, noBusinessNumber: true }],
    supplierInvoices: SUPPLIER_INVOICES,
    otherInvoices: { count: 1, amount: 55_000 },
    open: { missing: 2, missingAmount: 1_100_000, months: ["2026-11", "2026-12"] },
    suppliers: ["구름유통", "들녘농원", "바다상회", "봄날농원", "산들농장", "하늘과수원"],
    ...partial
  };
}

const SYNC_STATE = { ...viewOf().sync, at: "2026-12-14T03:05:00.000Z" };

function renderPanel(mode: "todo" | "done" = "todo") {
  const onPickMonth = vi.fn();
  const onGoodsChanged = vi.fn();
  render(<TaxInvoiceReconcilePanel month="2026-12" mode={mode} onPickMonth={onPickMonth} onGoodsChanged={onGoodsChanged} />);
  return { onPickMonth, onGoodsChanged };
}

const rowOf = (text: string) => screen.getByText(text, { selector: ".trc-text" }).closest("li") as HTMLElement;
/** 목록 칸의 줄(세금계산서 목록 안 작은 줄은 빼고) */
const rowsIn = (list: HTMLElement) => Array.from(list.querySelector("ul.trc-list")?.children ?? []) as HTMLElement[];
const textsIn = (list: HTMLElement) => rowsIn(list).map((item) => item.querySelector(".trc-text")?.textContent);

beforeEach(() => {
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("통장 출금 ↔ 세금계산서 대조", () => {
  it("확인할 것만 고르는 규칙: 미발행·확인 필요·금액 다름·기다리는 중 · 받음·공급사 지급 아님은 아님", () => {
    expect(ROWS.map((row) => reconcileAttention(row as never))).toEqual([null, "unknown", "partial", "waiting", "missing", null, "unknown", null]);
  });

  it("발행할 것: 확인할 출금 5건 · 거르기 · 다른 달 미발행 · 통장에서 못 찾은 지급 · 짝 없는 세금계산서 · 계좌는 끝 4자리만", async () => {
    stubApi((url) => (url.pathname === API ? json(viewOf()) : undefined));
    const { onPickMonth } = renderPanel();
    expect(await screen.findByText("확인할 출금")).toBeTruthy();
    const list = screen.getByText("확인할 출금").closest(".tix-list") as HTMLElement;
    expect(textsIn(list)).toEqual(["건물임대료 · 12월분 · 인터넷", "산들농장 · 인터넷", "대량이체 · 2건", "들녘농원", "김바다"]);
    // 거르기 칩: 모두 5 · 미발행 1 · 확인 필요 2 · 금액 다름 1 · 기다리는 중 1
    const filters = screen.getByRole("group", { name: "확인할 출금 거르기" });
    expect(within(filters).getAllByRole("button").map((button) => button.textContent?.replace(/\s+/g, " ").trim())).toEqual(["모두 5", "미발행 1", "확인 필요 2", "금액 다름 1", "기다리는 중 1"]);
    fireEvent.click(within(filters).getByRole("button", { name: /미발행/ }));
    expect(rowsIn(list)).toHaveLength(1);
    const missing = rowOf("들녘농원");
    expect(missing.className).toContain("needs-missing");
    expect(within(missing).getByText("미발행")).toBeTruthy();
    expect(within(missing).getByText(/12월 10일이 지났어요/)).toBeTruthy();
    fireEvent.click(within(filters).getByRole("button", { name: /확인 필요/ }));
    expect(textsIn(list)).toEqual(["건물임대료 · 12월분 · 인터넷", "김바다"]);
    expect(within(rowOf("김바다")).getByText(/이름이 비슷한 공급사: 바다상회/)).toBeTruthy();
    fireEvent.click(within(filters).getByRole("button", { name: /모두/ }));
    // 대량이체: 두 공급사 지급 + 받을 금액 합
    const bulk = rowOf("대량이체 · 2건");
    expect(within(bulk).getByText(/하늘과수원 11.30~12.6 판매분 300,000원 \+ 구름유통 11.30~12.6 판매분 200,000원/)).toBeTruthy();
    expect(within(bulk).getByText(/1월 10일까지 받아야 해요 · 500,000원/)).toBeTruthy();
    expect(within(rowOf("산들농장 · 인터넷")).getByText(/받을 700,000원 · 그 달 받은 650,000원/)).toBeTruthy();
    expect(within(rowOf("산들농장 · 인터넷")).getByText(/지급 기록이 없어요/)).toBeTruthy();
    // 다른 달 미발행 → 그 달 보기
    expect(screen.getByText(/기한이 지났는데 세금계산서가 안 온 지급이 모두/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "2026년 11월 보기" }));
    expect(onPickMonth).toHaveBeenCalledWith("2026-11");
    // 통장에서 못 찾은 지급 · 짝 없는 세금계산서 · 공급사 아닌 곳
    expect(screen.getByText("통장 출금에서 못 찾은 지급")).toBeTruthy();
    expect(within(rowOf("명일엠에스")).getByText(/사업자등록번호가 없어/)).toBeTruthy();
    const unmatched = screen.getByText("짝을 못 찾은 공급사 세금계산서").closest(".tix-list") as HTMLElement;
    expect(rowsIn(unmatched)).toHaveLength(1);
    expect(within(unmatched).getByText("20261210-41000000-00000066")).toBeTruthy();
    expect(screen.getByText(/공급사가 아닌 곳에서 받은 세금계산서 1장 · 55,000원/)).toBeTruthy();
    // 가져오기 줄
    expect(screen.getByText(/통장 출금/, { selector: ".trc-sync-line span" }).textContent).toContain("하나은행 1234");
  });

  it("출금 정하기: 확인 필요 → 비슷한 공급사(같은 받는 분 다음에도) · 공급사 지급 아님(이번만)", async () => {
    stubApi((url, method) => {
      if (url.pathname === API) return json(viewOf());
      if (url.pathname === `${API}/decide` && method === "POST") return json({ id: "x", decision: "supplier", remembered: true, autoConfirmed: 0 });
      return undefined;
    });
    renderPanel();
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
    // 비슷한 공급사가 없으면 고르기 전에는 저장할 수 없음
    expect((within(second).getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(second).getByRole("radio", { name: /공급사 지급 아님/ }));
    fireEvent.click(within(second).getByRole("checkbox"));
    fireEvent.click(within(second).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(2));
    expect(callsTo("/decide", "POST")[1].body).toEqual({ id: "acct|R2", decision: "ignore", remember: false });
  });

  it("발행 완료 보기: 맞은 출금 · 공급사 지급 아님 · 받은 세금계산서 · 원래대로 · 규칙 풀기", async () => {
    stubApi((url, method) => {
      if (url.pathname === API) return json(viewOf());
      if (url.pathname === `${API}/decide` && method === "POST") return json({ id: "x", decision: "clear", remembered: false, autoConfirmed: 0 });
      return undefined;
    });
    renderPanel("done");
    expect(await screen.findByText("맞은 출금")).toBeTruthy();
    const list = screen.getByText("맞은 출금").closest(".tix-list") as HTMLElement;
    expect(textsIn(list)).toEqual(["봄날농원 · 인터넷", "카드대금", "건물 임대료 · 1월분"]);
    expect(within(rowOf("봄날농원 · 인터넷")).getByText("세금계산서 받음")).toBeTruthy();
    expect(within(rowOf("봄날농원 · 인터넷")).getByText("20261206-41000000-00000001")).toBeTruthy();
    expect(within(rowOf("카드대금")).getByText("대조하지 않음")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "확인할 출금 거르기" })).toBeNull();
    expect(screen.queryByText("통장 출금에서 못 찾은 지급")).toBeNull();
    const invoices = screen.getByText("2026년 12월 받은 공급사 세금계산서").closest(".tix-list") as HTMLElement;
    expect(rowsIn(invoices)).toHaveLength(2);

    fireEvent.click(within(rowOf("카드대금")).getByRole("button", { name: "고치기" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /원래대로/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(1));
    expect(callsTo("/decide", "POST")[0].body).toEqual({ id: "acct|R6", decision: "clear" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(within(rowOf("건물 임대료 · 1월분")).getByRole("button", { name: "고치기" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /규칙 풀기/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(2));
    expect(callsTo("/decide", "POST")[1].body).toEqual({ id: "acct|R8", decision: "clear", remember: true });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("같은 받는 분 규칙을 풀었어요. 다시 저절로 대조해요."));
  });

  it("30분 넘게 안 가져왔으면 화면을 열 때 한 번 저절로 가져오기 · 저절로 발행 확인하면 물품 대금 칸을 다시 읽게", async () => {
    let stale = true;
    stubApi((url, method) => {
      if (url.pathname === API) return json(viewOf({ stale }));
      if (url.pathname === `${API}/sync` && method === "POST") {
        stale = false;
        return json({ ...SYNC_STATE, autoConfirmed: 2 });
      }
      return undefined;
    });
    const { onGoodsChanged } = renderPanel();
    await waitFor(() => expect(callsTo("/sync", "POST")).toHaveLength(1));
    expect(callsTo("/sync", "POST")[0].body).toEqual({ trigger: "view" });
    await waitFor(() => expect(onGoodsChanged).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(callsTo("").length).toBe(2));
    // 한 번만(다시 읽은 뒤에는 가져오지 않음) · 저절로 가져올 때는 알림 없음
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(callsTo("/sync", "POST")).toHaveLength(1);
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("지금 가져오기 · 통장 출금을 못 가져오면 까닭과 '바로빌에서 계좌 등록'(바로빌 화면 새 창)", async () => {
    const bankError = { ok: false, error: "바로빌에 등록된 계좌가 없어요.", rows: 0, from: "2026-11-01", to: "2026-12-14", partial: false, accounts: [] };
    let failing = false;
    stubApi((url, method) => {
      if (url.pathname === API) return json(viewOf(failing ? { sync: { ...SYNC_STATE, bank: bankError } } : {}));
      if (url.pathname === `${API}/sync` && method === "POST") {
        return json(failing ? { ...SYNC_STATE, bank: bankError } : SYNC_STATE);
      }
      if (url.pathname === `${API}/barobill-url` && method === "POST") return json({ page: "bank", url: "https://www.barobill.co.kr/bank?token=abc", env: "live" });
      return undefined;
    });
    renderPanel();
    await screen.findByText("확인할 출금");
    fireEvent.click(screen.getByRole("button", { name: "지금 가져오기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("통장 출금 8건 · 세금계산서 6장을 가져와 대조했어요."));
    expect(callsTo("/sync", "POST")[0].body).toEqual({ trigger: "admin" });

    failing = true;
    fireEvent.click(screen.getByRole("button", { name: "지금 가져오기" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("통장 출금을 가져오지 못했어요. 칸 위 안내를 확인해 주세요."));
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

  it("바로빌 준비 안 됨: 까닭 · 지금 가져오기 막음 · 045 표가 없는 DB는 안내(발행 완료 보기에서는 칸 없음)", async () => {
    stubApi((url) => (url.pathname === API ? json(viewOf({ barobill: { ready: false, problem: "위 '바로빌 연결' 칸에서 두고홀딩스 바로빌 아이디를 먼저 넣어 주세요." } })) : undefined));
    renderPanel();
    expect(await screen.findByText(/바로빌 아이디를 먼저 넣어 주세요/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "지금 가져오기" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    stubApi((url) => (url.pathname === API ? json(viewOf({ ready: false, withdrawals: [], supplierInvoices: [], payoutsWithoutBank: [] })) : undefined));
    renderPanel();
    expect(await screen.findByText(/운영 배포 뒤에 쓸 수 있어요/)).toBeTruthy();
    cleanup();

    stubApi((url) => (url.pathname === API ? json(viewOf({ ready: false, withdrawals: [], supplierInvoices: [], payoutsWithoutBank: [] })) : undefined));
    renderPanel("done");
    await waitFor(() => expect(callsTo("").length).toBe(1));
    await waitFor(() => expect(document.querySelector(".trc-panel")).toBeNull());
  });
});
