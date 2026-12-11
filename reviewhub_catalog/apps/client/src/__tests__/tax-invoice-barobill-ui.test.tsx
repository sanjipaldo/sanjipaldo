// 세금계산서 메뉴 '바로빌 연결' 칸(2026-12-10 관리자 요청 "세금계산서 발행을 하면 자동으로 바로빌을 연동해서 나갈 수 있게" — 1단계 연결):
// 준비 안 됨(연동인증키 없음 → 처음 연결하는 법) · 준비됨(접힘·요약) · 인증서 없음 · 설정 저장 · 바로빌 화면 열기(미리 연 창으로 주소) · 다시 확인 ·
// 바로빌 아이디 줄(같은 날 -24005: 시험 서버 계정으로 대신 씀 = 노란 줄 · 운영 서버에 없으면 빨간 줄 + 계정마다 '…로 저장').
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BarobillStatusView } from "@repo/shared/barobill";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { BarobillConnectionCard } from "@/pages/admin/tax-invoice-barobill";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: (data as { message?: string })?.message ?? "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

type Call = { url: URL; method: string; body: unknown };
const calls: Call[] = [];
function stubApi(handler: (url: URL, method: string, body: unknown) => Response | undefined) {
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

const SETTINGS = { userId: "", contactName: "", contactPhone: "", testEmail: "" };
function status(partial: Partial<BarobillStatusView>): BarobillStatusView {
  return {
    env: "test", keyReady: true, corpNum: "1112233333", settings: SETTINGS, problems: [], checkedAt: "2026-12-10T01:05:00.000Z",
    connection: { ok: true, code: null, message: "연동인증키와 두고홀딩스 회원사 연결을 확인했어요." },
    balance: 45200,
    certificate: { ok: true, code: null, message: "공동인증서가 등록되어 있어요(2027-03-31까지).", expireDate: "2027-03-31" },
    ntsOption: { taxation: 1, taxationLateAllowed: false, exemption: 1, exemptionLateAllowed: false },
    accounts: [{ id: "doogo_holdings", name: "정산 담당" }],
    account: { ok: true, code: null, message: "바로빌 아이디 'doogo_holdings'를 시험 서버에서 확인했어요.", userId: "doogo_holdings", how: "exact" },
    ready: true,
    ...partial
  };
}

/** 상태 목록의 '바로빌 아이디' 줄(아래 입력 칸 이름과 글자가 같아 목록 안에서 찾음) */
function idRow() {
  return within(screen.getByRole("list", { name: "바로빌 연결 상태" })).getByText("바로빌 아이디").closest("li")!;
}

beforeEach(() => {
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("바로빌 연결 칸", () => {
  it("연동인증키가 없으면 펼쳐서 처음 연결하는 법을 보여 주고, 바로빌 화면 버튼은 막음", async () => {
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill"
      ? json(status({ keyReady: false, connection: null, balance: null, certificate: null, ntsOption: null, accounts: null, account: null, ready: false, checkedAt: null, problems: ["서버에 바로빌 연동인증키가 없어요 — Vercel 환경 변수 BAROBILL_CERT_KEY(테스트용 키)를 넣고 다시 배포해 주세요.", "두고홀딩스 바로빌 아이디를 넣어 주세요(세금계산서 발행·바로빌 화면 열기에 써요)."] }))
      : undefined);
    render(<BarobillConnectionCard />);
    const toggle = await screen.findByRole("button", { name: /바로빌 연결/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toContain("시험");
    expect(toggle.textContent).toContain("먼저 해 주세요: 서버에 바로빌 연동인증키가 없어요");
    expect(screen.getByText("처음 연결하는 법")).toBeTruthy();
    expect(screen.getByText("BAROBILL_CERT_KEY")).toBeTruthy();
    expect((screen.getByRole("button", { name: /공동인증서 등록/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /충전하기/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls.filter((call) => call.url.pathname.endsWith("/barobill/url"))).toHaveLength(0);
  });

  it("준비되면 접힌 채 요약(발행 준비 완료·아이디·잔액·인증서 만료일)만", async () => {
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill" ? json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" } })) : undefined);
    render(<BarobillConnectionCard />);
    const toggle = await screen.findByRole("button", { name: /바로빌 연결/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("발행 준비 완료 · doogo_holdings · 잔액 45,200원 · 인증서 2027-03-31까지");
    fireEvent.click(toggle);
    const rows = screen.getByRole("list", { name: "바로빌 연결 상태" });
    expect(within(rows).getByText("서버에 있어요(값은 화면에 보이지 않아요).")).toBeTruthy();
    expect(within(rows).getByText(/111-22-33333 · 연동인증키와 두고홀딩스 회원사 연결을 확인했어요/)).toBeTruthy();
    expect(within(rows).getByText("45,200원(시험용 잔액 — 실제 돈이 아니에요)")).toBeTruthy();
    expect(within(rows).getByText("세금계산서(과세): 다음 영업일 오후 2시 자동 전송 · 계산서(면세): 다음 영업일 오후 2시 자동 전송")).toBeTruthy();
    expect(screen.queryByText("처음 연결하는 법")).toBeNull();
  });

  it("운영 서버가 잘 작동하면 '운영' 칩·안내 줄이 연한 연두색 + 실제 국세청 전송설정(발급 즉시) 안내 · 막히면 빨강(2026-12-11)", async () => {
    const live = { env: "live" as const, settings: { ...SETTINGS, userId: "doogobiz" }, balance: 9570, ntsOption: { taxation: 2, taxationLateAllowed: false, exemption: 2, exemptionLateAllowed: false }, account: { ok: true, code: null, message: "바로빌 아이디 'doogobiz'를 운영 서버에서 확인했어요.", userId: "doogobiz", how: "exact" as const } };
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill" ? json(status(live)) : undefined);
    render(<BarobillConnectionCard />);
    const toggle = await screen.findByRole("button", { name: /바로빌 연결/ });
    const chip = toggle.querySelector(".tib-env")!;
    expect(chip.textContent).toBe("운영");
    expect(chip.classList.contains("is-live-ok")).toBe(true);
    expect(chip.classList.contains("is-live")).toBe(false);
    expect(toggle.textContent).toContain("발행 준비 완료 · doogobiz · 잔액 9,570원");
    fireEvent.click(toggle);
    const hint = screen.getByText(/바로빌 운영 서버에 잘 연결돼 있어요/);
    expect(hint.classList.contains("is-live-ok")).toBe(true);
    expect(hint.textContent).toContain("국세청에는 발급 즉시 전송돼요 — 전송된 뒤에는 발행 취소가 안 되니, 틀리면 수정세금계산서로 고쳐요.");
    expect(hint.textContent).not.toContain("다음 영업일 오후 2시");
    cleanup();

    // 다음 영업일 전송으로 바꿔 두었으면 그 시각과 취소할 수 있다는 안내
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill" ? json(status({ ...live, ntsOption: { taxation: 1, taxationLateAllowed: false, exemption: 1, exemptionLateAllowed: false } })) : undefined);
    render(<BarobillConnectionCard />);
    fireEvent.click(await screen.findByRole("button", { name: /바로빌 연결/ }));
    expect(screen.getByText(/바로빌 운영 서버에 잘 연결돼 있어요/).textContent).toContain("국세청에는 다음 영업일 오후 2시에 전송돼요 — 그 전에는 '바로빌 발행 내역'에서 발행 취소할 수 있어요.");
    cleanup();

    // 운영인데 연결이 막히면 빨간 칩(실제 발행 서버인데 안 됨)
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill"
      ? json(status({ ...live, connection: { ok: false, code: -10002, message: "연동인증키를 찾을 수 없어요." }, certificate: null, balance: null, ntsOption: null, account: null, ready: false }))
      : undefined);
    render(<BarobillConnectionCard />);
    const blocked = await screen.findByRole("button", { name: /바로빌 연결/ });
    expect(blocked.querySelector(".tib-env")!.classList.contains("is-live")).toBe(true);
    expect(blocked.querySelector(".tib-env")!.classList.contains("is-live-ok")).toBe(false);
    const redHint = screen.getByText(/바로빌 운영 서버예요/);
    expect(redHint.classList.contains("is-live")).toBe(true);
  });

  it("공동인증서가 없으면 빨간 줄 · 인증서가 곧 만료되면 주황 줄", async () => {
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill"
      ? json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" }, certificate: { ok: false, code: -26001, message: "이 환경(시험/운영)의 바로빌에 공동인증서가 등록되어 있지 않아요. '공동인증서 등록'에서 등록해 주세요.", expireDate: null }, ready: false }))
      : undefined);
    render(<BarobillConnectionCard />);
    const toggle = await screen.findByRole("button", { name: /바로빌 연결/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toContain("공동인증서가 등록되어 있지 않아요");
    const certRow = screen.getByText("공동인증서").closest("li")!;
    expect(certRow.classList.contains("is-fail")).toBe(true);
    expect((within(certRow).getByRole("button", { name: /공동인증서 등록/ }) as HTMLButtonElement).disabled).toBe(false);
    cleanup();

    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill"
      ? json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" }, certificate: { ok: true, code: null, message: "공동인증서가 등록되어 있어요.", expireDate: soon } }))
      : undefined);
    render(<BarobillConnectionCard />);
    fireEvent.click(await screen.findByRole("button", { name: /바로빌 연결/ }));
    const warnRow = screen.getByText("공동인증서").closest("li")!;
    expect(warnRow.classList.contains("is-warn")).toBe(true);
    expect(warnRow.textContent).toContain(`${soon}에 만료돼요`);
  });

  it("바로빌 아이디 줄: 저장한 아이디 그대로면 초록 · 시험 서버 계정으로 대신 쓰면 노란 줄과 요약에 그 아이디", async () => {
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill" ? json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" } })) : undefined);
    render(<BarobillConnectionCard />);
    fireEvent.click(await screen.findByRole("button", { name: /바로빌 연결/ }));
    const okRow = idRow();
    expect(okRow.classList.contains("is-ok")).toBe(true);
    expect(okRow.textContent).toContain("바로빌 아이디 'doogo_holdings'를 시험 서버에서 확인했어요.");
    cleanup();

    const testMessage = "시험 서버에는 'doogobiz' 계정이 없어 시험 서버 계정 'doogo_test'로 써요. 운영으로 바꾸면 저장한 'doogobiz'를 써요.";
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill"
      ? json(status({ settings: { ...SETTINGS, userId: "doogobiz" }, accounts: [{ id: "doogo_test", name: "두고" }], account: { ok: true, code: null, message: testMessage, userId: "doogo_test", how: "test" } }))
      : undefined);
    render(<BarobillConnectionCard />);
    const toggle = await screen.findByRole("button", { name: /바로빌 연결/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("발행 준비 완료 · doogo_test · 잔액 45,200원");
    fireEvent.click(toggle);
    const warnRow = idRow();
    expect(warnRow.classList.contains("is-warn")).toBe(true);
    expect(warnRow.textContent).toContain(testMessage);
    expect(within(warnRow).queryAllByRole("button")).toHaveLength(0);
    expect((screen.getByRole("button", { name: /공동인증서 등록/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("운영 서버에 저장한 아이디가 없으면 빨간 줄 · 바로빌 화면 버튼 막음 · 계정마다 '…로 저장'(아이디만 바꿔 저장)", async () => {
    const saved = { userId: "doogobiz", contactName: "정산 담당", contactPhone: "02-000-0000", testEmail: "" };
    const accounts = [{ id: "doogo_main", name: "대표" }, { id: "doogo_tax", name: "세무" }];
    const missing = "운영 서버에 바로빌 아이디 'doogobiz'가 없어요. 운영 서버에 있는 아이디: 'doogo_main', 'doogo_tax'. 맞는 아이디로 저장해 주세요.";
    stubApi((url, method, body) => {
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill" && method === "GET") {
        return json(status({ env: "live", settings: saved, accounts, account: { ok: false, code: null, message: missing, userId: null, how: "none" }, ready: false }));
      }
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/settings" && method === "PUT") {
        const next = body as typeof saved;
        return json(status({ env: "live", settings: next, accounts, account: { ok: true, code: null, message: `바로빌 아이디 '${next.userId}'를 운영 서버에서 확인했어요.`, userId: next.userId, how: "exact" } }));
      }
      return undefined;
    });
    render(<BarobillConnectionCard />);
    const toggle = await screen.findByRole("button", { name: /바로빌 연결/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toContain(missing);
    const row = idRow();
    expect(row.classList.contains("is-fail")).toBe(true);
    expect((screen.getByRole("button", { name: /공동인증서 등록/ }) as HTMLButtonElement).disabled).toBe(true);
    // 아래 입력 칸에 다른 값을 적어 둬도 버튼은 아이디만 바꿔 저장
    fireEvent.change(screen.getByPlaceholderText("비우면 공급자 정보 이메일"), { target: { value: "draft@doogo.test" } });
    fireEvent.click(within(row).getByRole("button", { name: "'doogo_tax'로 저장" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("바로빌 아이디를 'doogo_tax'로 저장했어요."));
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ ...saved, userId: "doogo_tax" });
    expect(screen.getByRole("button", { name: /바로빌 연결/ }).textContent).toContain("발행 준비 완료 · doogo_tax");
    expect(idRow().classList.contains("is-ok")).toBe(true);
    expect((screen.getByRole("button", { name: /공동인증서 등록/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("잔액이 적으면: 시험 서버는 '시험용 잔액'(바로빌 고객센터가 채움) · 운영 서버는 충전 안내", async () => {
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill" ? json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" }, balance: 1200 })) : undefined);
    render(<BarobillConnectionCard />);
    fireEvent.click(await screen.findByRole("button", { name: /바로빌 연결/ }));
    const testRow = screen.getByText("충전 잔액").closest("li")!;
    expect(testRow.classList.contains("is-warn")).toBe(true);
    expect(testRow.textContent).toContain("1,200원(시험용) · 시험용 잔액이 적어요. 바로빌 고객센터(1544-8385)");
    cleanup();

    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill" ? json(status({ env: "live", settings: { ...SETTINGS, userId: "doogo_holdings" }, balance: 1200 })) : undefined);
    render(<BarobillConnectionCard />);
    const toggle = await screen.findByRole("button", { name: /바로빌 연결/ });
    expect(toggle.textContent).toContain("운영");
    fireEvent.click(toggle);
    const liveRow = screen.getByText("충전 잔액").closest("li")!;
    expect(liveRow.textContent).toContain("1,200원 · 잔액이 적어요. 세금계산서 한 장에 110원씩");
    expect(liveRow.textContent).not.toContain("시험용");
  });

  it("설정 저장: 아이디·담당자·시험 메일을 보내고 새 상태로 바꿈 · 잘못된 값이면 서버 안내", async () => {
    let saved = SETTINGS;
    stubApi((url, method, body) => {
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill" && method === "GET") return json(status({ settings: saved, problems: ["두고홀딩스 바로빌 아이디를 넣어 주세요(세금계산서 발행·바로빌 화면 열기에 써요)."], ready: false }));
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/settings" && method === "PUT") {
        const next = body as typeof SETTINGS;
        if (next.userId.includes(" ")) return json({ message: "바로빌 아이디는 영문·숫자·._@- 20자까지예요." }, 400);
        saved = next;
        return json(status({ settings: next }));
      }
      return undefined;
    });
    render(<BarobillConnectionCard />);
    const idInput = await screen.findByPlaceholderText("두고홀딩스 바로빌 로그인 아이디");
    fireEvent.change(idInput, { target: { value: "doogo holdings" } });
    fireEvent.click(screen.getByRole("button", { name: "설정 저장" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("바로빌 아이디는 영문·숫자·._@- 20자까지예요."));

    fireEvent.change(idInput, { target: { value: "doogo_holdings" } });
    fireEvent.change(screen.getByPlaceholderText("비우면 대표자 성명"), { target: { value: "정산 담당" } });
    fireEvent.change(screen.getByPlaceholderText("비우면 공급자 정보 이메일"), { target: { value: "me@doogo.test" } });
    fireEvent.click(screen.getByRole("button", { name: "설정 저장" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("바로빌 설정을 저장했어요."));
    const put = calls.filter((call) => call.method === "PUT").at(-1)!;
    expect(put.body).toEqual({ userId: "doogo_holdings", contactName: "정산 담당", contactPhone: "", testEmail: "me@doogo.test" });
    expect(screen.getByRole("button", { name: /바로빌 연결/ }).textContent).toContain("발행 준비 완료 · doogo_holdings");
  });

  it("바로빌 화면 열기: 누르는 순간 빈 창을 열고 받은 주소로 보냄 · 실패하면 창을 닫고 안내", async () => {
    let answer: Response | null = null;
    stubApi((url, method) => {
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill" && method === "GET") return json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" } }));
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/url" && method === "POST") return answer ?? json({ page: "CERT", url: "https://test.barobill.co.kr/direct?k=1", env: "test" });
      return undefined;
    });
    const fakeWin = { closed: false, opener: {} as unknown, location: { href: "about:blank" }, document: { title: "", body: { textContent: "" } }, close: vi.fn(() => { fakeWin.closed = true; }) };
    const open = vi.spyOn(window, "open").mockImplementation(() => fakeWin as unknown as Window);
    render(<BarobillConnectionCard />);
    fireEvent.click(await screen.findByRole("button", { name: /바로빌 연결/ }));
    fireEvent.click(screen.getByRole("button", { name: /공동인증서 등록/ }));
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    await waitFor(() => expect(fakeWin.location.href).toBe("https://test.barobill.co.kr/direct?k=1"));
    expect(fakeWin.opener).toBeNull();
    expect(calls.find((call) => call.url.pathname.endsWith("/barobill/url"))?.body).toEqual({ page: "CERT" });

    answer = json({ message: "공급자 바로빌 아이디가 맞지 않아요." }, 400);
    fakeWin.closed = false;
    fakeWin.location.href = "about:blank";
    fireEvent.click(screen.getByRole("button", { name: /충전하기/ }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("공급자 바로빌 아이디가 맞지 않아요."));
    expect(fakeWin.close).toHaveBeenCalled();
    expect(fakeWin.location.href).toBe("about:blank");
  });

  it("새 창이 막히면 1분 안에 누를 '열기' 알림", async () => {
    stubApi((url, method) => {
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill" && method === "GET") return json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" } }));
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/url") return json({ page: "NTSOPT", url: "https://test.barobill.co.kr/nts", env: "test" });
      return undefined;
    });
    vi.spyOn(window, "open").mockImplementation(() => null);
    render(<BarobillConnectionCard />);
    fireEvent.click(await screen.findByRole("button", { name: /바로빌 연결/ }));
    fireEvent.click(screen.getByRole("button", { name: /국세청 전송설정/ }));
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith("국세청 전송설정 화면이 준비됐어요.", expect.objectContaining({ action: expect.objectContaining({ label: "열기" }) })));
  });

  it("'연결 다시 확인'은 refresh=1로 다시 물음", async () => {
    stubApi((url) => url.pathname === "/api/baljuora/admin/tax-invoices/barobill" ? json(status({ settings: { ...SETTINGS, userId: "doogo_holdings" } })) : undefined);
    render(<BarobillConnectionCard />);
    fireEvent.click(await screen.findByRole("button", { name: /바로빌 연결/ }));
    fireEvent.click(screen.getByRole("button", { name: /연결 다시 확인/ }));
    await waitFor(() => expect(calls.some((call) => call.url.searchParams.get("refresh") === "1")).toBe(true));
    expect(calls[0]!.url.searchParams.get("refresh")).toBeNull();
  });

  it("상태를 못 읽으면 칸에 이유만(화면은 그대로)", async () => {
    stubApi(() => json({ message: "서버 오류가 났어요." }, 500));
    render(<BarobillConnectionCard />);
    expect(await screen.findByText("서버 오류가 났어요.")).toBeTruthy();
    expect(toastMock.error).not.toHaveBeenCalled();
  });
});
