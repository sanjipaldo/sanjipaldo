// 관리자 메뉴 '입/출금 계좌 조회'(2026-12-15 관리자 요청 — 발주오라 정산 관리 > 입/출금 계좌 조회처럼, 버튼을 누르면 실시간으로) 화면 시험.
// 서버 응답을 흉내 내 화면만 봅니다(오늘 2026-12-14):
//  · 처음 열면 일주일(7일 전 ~ 오늘) · 숫자 카드(전체 · 입금 · 출금) · 계좌마다 최근 잔액·수집주기 · 표(최근 것부터, 입금 + 파랑 · 출금 − 빨강)
//  · 조회 버튼 = fresh=1 · 빠른 기간(오늘 · 15일 · 한 달)은 바로 읽고 주소 ?period= · 날짜 칸은 잠시 뒤 읽음 · 틀린 기간 안내
//  · 구분(전체 · 입금 · 출금 — 카드도) · 검색(보낸 분 · 메모 · 금액) · 주소 ?dir=
//  · 메모: 줄에서 고침 → POST memo(계좌 열쇠 · 거래 키) → 줄에 바로 · Esc · 오류 알림
//  · 엑셀(CSV): BOM + 지금 보이는 줄 · 바로빌 화면(빈 창 → 주소) · 바로빌 준비 안 됨 · 오류 · 일부만 · 시험 서버
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { BankAccountAdmin, bankDayText } from "@/pages/admin/BankAccountAdmin";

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
const API = "/api/baljuora/admin/bank-account";
const reads = () => calls.filter((call) => call.url.pathname === API && call.method === "GET");
const lastRead = () => reads().at(-1)!.url.searchParams;

const HANA = "a1b2c3d4e5f60718";
const KB = "0f1e2d3c4b5a6978";
const ACCOUNTS = [
  { key: HANA, bankName: "하나은행", tail: "1234", alias: "운영 입금", cycle: "MINUTE10", balance: 9_250_000, balanceAt: "2026-12-14T09:30:00", rows: 3, error: null },
  { key: KB, bankName: "국민은행", tail: "9876", alias: "", cycle: "HOUR1", balance: 1_045_000, balanceAt: "2026-12-13T12:00:00", rows: 1, error: null }
];
const row = (account: string, ref: string, date: string, time: string, direction: "in" | "out", amount: number, balance: number, counterpart: string, detail = "", memo = "") =>
  ({ id: `${account}|${ref}`, account, ref, date, time, direction, amount, balance, counterpart, detail, memo });
const ROWS = [
  row(HANA, "H-3", "2026-12-14", "09:30:00", "in", 1_250_000, 9_250_000, "나도건강", "12월 정산 · 인터넷"),
  row(HANA, "H-2", "2026-12-13", "17:05:00", "out", 550_000, 8_000_000, "바다상회", "인터넷"),
  row(KB, "K-1", "2026-12-13", "12:00:00", "in", 45_000, 1_045_000, "이마트에브리데이"),
  row(HANA, "H-1", "2026-12-12", "10:15:00", "in", 330_000, 8_550_000, "김하늘", "", "11월 미수 입금")
];

function viewOf(params: URLSearchParams, partial: Record<string, unknown> = {}) {
  return { env: "live", barobill: { ready: true, problem: null }, from: params.get("from") ?? "2026-12-07", to: params.get("to") ?? "2026-12-14", fetchedAt: "2026-12-14T03:00:05.000Z", cached: false, accounts: ACCOUNTS, rows: ROWS, total: ROWS.length, truncated: false, partial: false, error: null, ...partial };
}

function api(partial: Record<string, unknown> = {}, memo?: (body: Record<string, unknown>) => Response) {
  return (url: URL, method: string, body: Record<string, unknown> | undefined) => {
    if (url.pathname === API && method === "GET") return json(viewOf(url.searchParams, partial));
    if (url.pathname === `${API}/memo` && method === "POST") return memo ? memo(body ?? {}) : json({ id: `${body?.account}|${body?.ref}`, memo: body?.memo, savedAt: "2026-12-14T03:01:00.000Z" });
    if (url.pathname === `${API}/barobill-url` && method === "POST") return json({ page: body?.page, url: `https://test.barobill.co.kr/${body?.page}?token=abc`, env: "test" });
    return undefined;
  };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(path = "/admin/bankAccount") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/bankAccount" element={<><BankAccountAdmin /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
}

const search = () => decodeURIComponent(screen.getByTestId("location").textContent ?? "");
const textOf = (element: Element | null) => element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const lines = () => Array.from(document.querySelectorAll<HTMLLIElement>("li.bka-line"));
const whoList = () => lines().map((line) => textOf(line.querySelector(".bka-c-who")));
const lineOf = (who: string) => lines().find((line) => textOf(line.querySelector(".bka-c-who")) === who)!;
const card = (label: RegExp) => within(document.querySelector(".bka-cards") as HTMLElement).getByRole("button", { name: label });
const radio = (name: string) => within(screen.getByRole("radiogroup", { name: "구분" })).getByRole("radio", { name });
const searchBox = () => screen.getByRole("searchbox", { name: "입출금 검색" });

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
  vi.restoreAllMocks();
});

describe("입/출금 계좌 조회", () => {
  it("날짜 글자: 12.14 (월)", () => {
    expect(bankDayText("2026-12-14")).toBe("12.14 (월)");
    expect(bankDayText("2026-12-07")).toBe("12.7 (월)");
  });

  it("처음 열면 일주일 · 카드 3개 · 계좌 잔액·수집주기 · 표(최근 것부터, 입금 +파랑 · 출금 −빨강) · 조회 = 바로빌에서 다시(fresh)", async () => {
    stubApi(api());
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(lastRead().get("from")).toBe("2026-12-07");
    expect(lastRead().get("to")).toBe("2026-12-14");
    expect(lastRead().get("fresh")).toBeNull();
    expect(search()).toBe("");
    expect(textOf(card(/^전체/))).toContain("4건");
    expect(textOf(card(/^입금/))).toContain("+1,625,000원");
    expect(textOf(card(/^입금/))).toContain("3건");
    expect(textOf(card(/^출금/))).toContain("−550,000원");
    expect(card(/^전체/).getAttribute("aria-pressed")).toBe("true");
    // 계좌마다 최근 잔액 · 수집주기
    const accounts = screen.getByRole("list", { name: "조회한 계좌" });
    expect(textOf(accounts)).toContain("하나은행 1234");
    expect(textOf(accounts)).toContain("9,250,000원");
    expect(textOf(accounts)).toContain("12.14 09:30 기준");
    expect(textOf(accounts)).toContain("바로빌이 10분마다 은행에서 가져와요");
    expect(textOf(accounts)).toContain("바로빌이 1시간마다 은행에서 가져와요");
    // 표: 최근 것부터 · 입금 + · 출금 −
    expect(whoList()).toEqual(["나도건강", "바다상회", "이마트에브리데이", "김하늘"]);
    const nado = lineOf("나도건강");
    expect(nado.className).toContain("is-in");
    expect(textOf(nado.querySelector(".bka-c-when"))).toBe("12.14 (월) 09:30");
    expect(textOf(nado.querySelector(".bka-chip"))).toBe("입금");
    expect(textOf(nado.querySelector(".bka-c-amount"))).toBe("+1,250,000원");
    expect(textOf(nado.querySelector(".bka-c-account"))).toContain("하나은행 1234");
    expect(textOf(nado.querySelector(".bka-c-detail"))).toBe("12월 정산 · 인터넷");
    expect(textOf(lineOf("바다상회").querySelector(".bka-c-amount"))).toBe("−550,000원");
    expect(lineOf("바다상회").className).toContain("is-out");
    expect(textOf(document.querySelector(".bka-sync small"))).toMatch(/마지막 조회 오후 12:00:05/);

    fireEvent.click(screen.getByRole("button", { name: /조회/ }));
    await waitFor(() => expect(reads()).toHaveLength(2));
    expect(lastRead().get("fresh")).toBe("1");
    expect(lastRead().get("from")).toBe("2026-12-07");
  });

  it("구분(라디오·카드) · 검색(보낸 분·메모·금액) · 주소 ?dir=", async () => {
    stubApi(api());
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    fireEvent.click(radio("입금"));
    expect(whoList()).toEqual(["나도건강", "이마트에브리데이", "김하늘"]);
    expect(search()).toContain("dir=in");
    expect(card(/^입금/).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(card(/^출금/));
    expect(whoList()).toEqual(["바다상회"]);
    expect(radio("출금").getAttribute("aria-checked")).toBe("true");
    expect(search()).toContain("dir=out");
    fireEvent.click(radio("전체"));
    expect(search()).not.toContain("dir=");
    // 검색: 메모 · 금액(쉼표) · 띄어쓰기
    fireEvent.change(searchBox(), { target: { value: "미수" } });
    expect(whoList()).toEqual(["김하늘"]);
    fireEvent.change(searchBox(), { target: { value: "45,000" } });
    expect(whoList()).toEqual(["이마트에브리데이"]);
    fireEvent.change(searchBox(), { target: { value: "나도 건강" } });
    expect(whoList()).toEqual(["나도건강"]);
    // 카드 숫자도 검색한 줄로
    expect(textOf(card(/^전체/))).toContain("1건");
    fireEvent.change(searchBox(), { target: { value: "없는사람" } });
    expect(lines()).toHaveLength(0);
    expect(screen.getByText("찾는 내역이 없어요.")).toBeTruthy();
    // 바로빌에 다시 묻지 않음(화면에서만 거름)
    expect(reads()).toHaveLength(1);
  });

  it("주소 ?dir=out&period=half 로 열면 그 구분·기간", async () => {
    stubApi(api());
    renderPage("/admin/bankAccount?dir=out&period=half");
    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(lastRead().get("from")).toBe("2026-11-29");
    expect(screen.getByRole("button", { name: "15일" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("빠른 기간은 바로 읽고 주소에 이름만 · 날짜 칸은 잠시 뒤 읽음 · 틀린 기간은 안내만", async () => {
    stubApi(api());
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    fireEvent.click(screen.getByRole("button", { name: "15일" }));
    await waitFor(() => expect(reads()).toHaveLength(2));
    expect(lastRead().get("from")).toBe("2026-11-29");
    expect(lastRead().get("to")).toBe("2026-12-14");
    expect(search()).toContain("period=half");
    fireEvent.click(screen.getByRole("button", { name: "오늘" }));
    await waitFor(() => expect(reads()).toHaveLength(3));
    expect(lastRead().get("from")).toBe("2026-12-14");
    expect(search()).toContain("period=today");
    fireEvent.click(screen.getByRole("button", { name: "일주일" }));
    await waitFor(() => expect(reads()).toHaveLength(4));
    expect(search()).toBe("");
    // 날짜 칸
    fireEvent.change(screen.getByLabelText("시작일"), { target: { value: "2026-12-01" } });
    await waitFor(() => expect(reads()).toHaveLength(5), { timeout: 2000 });
    expect(lastRead().get("from")).toBe("2026-12-01");
    expect(search()).toContain("from=2026-12-01");
    expect(search()).toContain("to=2026-12-14");
    // 틀린 기간: 시작이 끝보다 늦음 → 안내, 읽지 않음 · 조회를 눌러도 알림만
    // (끝날을 시작일 앞으로 — jsdom은 max보다 늦은 날짜를 빈 값으로 바꿔서 끝날 쪽으로 시험)
    fireEvent.change(screen.getByLabelText("끝날"), { target: { value: "2026-11-20" } });
    expect(screen.getByText("시작일이 끝날보다 늦어요.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /조회/ }));
    expect(toastMock.error).toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(reads()).toHaveLength(5);
  });

  it("메모: 줄에서 고침 → 바로빌 메모 저장(계좌 열쇠·거래 키) → 줄에 바로 · Esc는 그만두기 · 오류는 알림", async () => {
    let fail = false;
    stubApi(api({}, (body) => (fail ? json({ message: "바로빌 메모를 저장하지 못했어요." }, 400) : json({ id: `${body.account}|${body.ref}`, memo: body.memo, savedAt: "2026-12-14T03:01:00.000Z" }))));
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    fireEvent.click(within(lineOf("나도건강")).getByRole("button", { name: "메모 남기기" }));
    const input = within(lineOf("나도건강")).getByRole("textbox");
    expect(input.getAttribute("aria-label")).toContain("나도건강");
    fireEvent.change(input, { target: { value: "  12월 정산   입금 확인 " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(within(lineOf("나도건강")).getByRole("button", { name: /메모 고치기: 12월 정산 입금 확인/ })).toBeTruthy());
    const posted = calls.find((call) => call.url.pathname === `${API}/memo`);
    expect(posted?.body).toEqual({ account: HANA, ref: "H-3", memo: "12월 정산 입금 확인" });
    expect(toastMock.success).toHaveBeenCalledWith("메모를 저장했어요", expect.anything());

    // Esc: 그만두기(보내지 않음)
    fireEvent.click(within(lineOf("김하늘")).getByRole("button", { name: "메모 고치기: 11월 미수 입금" }));
    const other = within(lineOf("김하늘")).getByRole("textbox");
    fireEvent.change(other, { target: { value: "바꾼 메모" } });
    fireEvent.keyDown(other, { key: "Escape" });
    expect(within(lineOf("김하늘")).getByRole("button", { name: "메모 고치기: 11월 미수 입금" })).toBeTruthy();
    expect(calls.filter((call) => call.url.pathname === `${API}/memo`)).toHaveLength(1);

    // 오류: 알림 · 고치는 칸 그대로
    fail = true;
    fireEvent.click(within(lineOf("바다상회")).getByRole("button", { name: "메모 남기기" }));
    const third = within(lineOf("바다상회")).getByRole("textbox");
    fireEvent.change(third, { target: { value: "정산 출금" } });
    fireEvent.click(within(lineOf("바다상회")).getByRole("button", { name: "메모 저장" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("바로빌 메모를 저장하지 못했어요."));
    expect(within(lineOf("바다상회")).getByRole("textbox")).toBeTruthy();
  });

  it("엑셀 받기: 맨 앞 BOM + 지금 보이는 줄(구분 그대로)", async () => {
    stubApi(api());
    const blobs: Blob[] = [];
    const create = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:bank";
    });
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    fireEvent.click(radio("입금"));
    fireEvent.click(screen.getByRole("button", { name: /엑셀 받기/ }));
    expect(click).toHaveBeenCalledTimes(1);
    // 글자로 읽으면 BOM이 빠지므로 바이트로 읽음(맨 앞 EF BB BF)
    const bytes = await new Promise<Uint8Array>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(blobs[0]);
    });
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvLines = new TextDecoder().decode(bytes.slice(3)).split("\r\n");
    expect(csvLines[0]).toBe("입출금일시,구분,내 계좌,보낸 분·받는 분,거래 내용,입금액,출금액,잔액,메모");
    expect(csvLines).toHaveLength(4);
    expect(csvLines[1]).toBe("2026-12-14 09:30:00,입금,하나은행 1234 (운영 입금),나도건강,12월 정산 · 인터넷,1250000,,9250000,");
  });

  it("바로빌 화면: 빈 창을 먼저 열고 주소를 받으면 옮김(입출금내역 · 계좌 관리)", async () => {
    stubApi(api());
    const fake = { closed: false, opener: {} as unknown, document: { title: "", body: { textContent: "" } }, location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockImplementation(() => fake as unknown as Window);
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    fireEvent.click(screen.getByRole("button", { name: /바로빌에서 보기/ }));
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    await waitFor(() => expect(fake.location.href).toBe("https://test.barobill.co.kr/log?token=abc"));
    expect(fake.opener).toBeNull();
    expect(calls.find((call) => call.url.pathname === `${API}/barobill-url`)?.body).toEqual({ page: "log" });
    fireEvent.click(screen.getByRole("button", { name: /계좌 관리/ }));
    await waitFor(() => expect(fake.location.href).toBe("https://test.barobill.co.kr/manage?token=abc"));
  });

  it("바로빌 준비 안 됨 · 바로빌 오류 · 일부만(partial) · 최근 것만(truncated) · 시험 서버", async () => {
    stubApi(api({ barobill: { ready: false, problem: "세금계산서 메뉴의 '바로빌 연결' 칸에서 두고홀딩스 바로빌 아이디를 먼저 넣어 주세요." }, accounts: [], rows: [], total: 0, fetchedAt: null }));
    renderPage();
    await waitFor(() => expect(screen.getByText(/바로빌 연결이 필요해요/)).toBeTruthy());
    expect(screen.getByRole("link", { name: /바로빌 연결/ }).getAttribute("href")).toBe("/admin/taxInvoices");
    expect((screen.getByRole("button", { name: /조회/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("바로빌을 연결하면 입출금 내역이 보여요.")).toBeTruthy();
    cleanup();

    stubApi(api({ error: "바로빌에 등록된 계좌가 없어요. 위 '계좌 관리'에서 조회할 계좌를 등록해 주세요.", accounts: [], rows: [], total: 0 }));
    renderPage();
    await waitFor(() => expect(screen.getByText(/바로빌에 등록된 계좌가 없어요/)).toBeTruthy());
    expect(screen.getByText("조회할 계좌가 없어요.")).toBeTruthy();
    cleanup();

    stubApi(api({ partial: true, total: 40, truncated: true, env: "test" }));
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(screen.getByText(/최근 것부터 4건만 읽었어요/)).toBeTruthy();
    expect(screen.queryByText(/이 기간 모두/)).toBeNull();
    expect(screen.getByText("바로빌 시험 서버")).toBeTruthy();
    cleanup();

    stubApi(api({ total: 5000, truncated: true }));
    renderPage();
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(screen.getByText(/최근 4건만 보여요\(이 기간 모두 5,000건\)/)).toBeTruthy();
  });

  it("서버 오류면 알림 줄 · 다시 조회하면 사라짐", async () => {
    let broken = true;
    stubApi((url, method, body) => (broken && url.pathname === API ? json({ message: "바로빌 서버가 20초 안에 답하지 않았어요." }, 502) : api()(url, method, body)));
    renderPage();
    await waitFor(() => expect(screen.getByText("바로빌 서버가 20초 안에 답하지 않았어요.")).toBeTruthy());
    expect(screen.getByText("입출금 내역을 읽지 못했어요.")).toBeTruthy();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: /조회/ }));
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(screen.queryByText("바로빌 서버가 20초 안에 답하지 않았어요.")).toBeNull();
  });
});
