// 셀러 회원 비밀번호 찾기(2026-12-24 관리자 요청 "비밀번호 초기화 하는 것도 있어야 할 것 같고"):
// 로그인 창 '아이디·비밀번호 찾기'(가입한 이메일 → 재설정 메일) · 메일 링크로 여는 '새 비밀번호 정하기'(/account/reset#t=…).
// 서버는 가짜 fetch로 흉내 냅니다(메일을 실제로 보내지 않음, 이메일·아이디는 모두 가짜).
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { SellerStatusView } from "@repo/shared/keyword-analysis";

type Call = { method: string; url: string; body?: unknown };
let calls: Call[] = [];
let status: SellerStatusView;
let requestAnswer: (body: { email: string; website?: string }) => Response;
let checkAnswer: (body: { token: string }) => Response | Promise<Response>;
let completeAnswer: (body: { token: string; password: string }) => Response;

const ok = (data: unknown, code = 200) => new Response(JSON.stringify({ ok: true, data }), { status: code, headers: { "Content-Type": "application/json" } });
const fail = (code: number, errorCode: string, message: string, field?: string) => new Response(JSON.stringify({ ok: false, error: { code: errorCode, message, ...(field ? { field } : {}) } }), { status: code, headers: { "Content-Type": "application/json" } });

const SENT = "입력한 정보와 맞는 아이디 회원이 있으면 가입한 이메일로 비밀번호 재설정 링크를 보냈어요. 메일이 안 보이면 스팸함도 확인해 주세요. 링크는 30분 동안 한 번만 쓸 수 있어요.";
const TOKEN = "eyJ2IjoxLCJtIjoibS0xIn0.c2lnbmF0dXJl";

const baseStatus = (patch: Partial<SellerStatusView> = {}): SellerStatusView => ({
  signupReady: true,
  kakaoReady: false,
  gate: { prices: true, keyword: true, encyclopedia: true, partner: true, picks: true },
  member: null,
  staff: null,
  channelUrl: null,
  canSeePrices: false,
  canUseKeyword: false,
  canReadEncyclopedia: false,
  canApplyPartner: false,
  ...patch
});
const member = {
  id: "m-1", provider: "local" as const, username: "haetsal01", name: "김햇살", nickname: null, email: "sun@example.com", phone: "010-2222-3333", profileImage: null,
  tempPassword: false, consented: true, marketingAgreed: false, channelRelation: null, createdAt: "2026-12-18T00:30:00.000Z"
};

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T03:00:00.000Z"));
  calls = [];
  status = baseStatus();
  requestAnswer = () => ok({ message: SENT });
  checkAnswer = () => ok({ username: "haetsal01", expiresAt: "2026-12-19T03:30:00.000Z" });
  completeAnswer = () => {
    status = baseStatus({ member, canSeePrices: true, canUseKeyword: true, canReadEncyclopedia: true, canApplyPartner: true });
    return ok({ member });
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (url.includes("/seller-auth/me")) return ok(status);
    // 더 긴 주소부터(/password-reset/request · /password-reset/check → /password-reset)
    if (url.includes("/seller-auth/password-reset/request") && method === "POST") return requestAnswer(body);
    if (url.includes("/seller-auth/password-reset/check") && method === "POST") return checkAnswer(body);
    if (url.includes("/seller-auth/password-reset") && method === "POST") return completeAnswer(body);
    return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

const callsTo = (path: string) => calls.filter((call) => call.url.includes(path) && (path !== "/seller-auth/password-reset" || !/password-reset\/(request|check)/.test(call.url)));

describe("로그인 창 '아이디·비밀번호 찾기'", () => {
  async function renderShell() {
    const auth = await import("@/components/seller/SellerAuth");
    const session = await import("@/lib/seller-session");
    session.setSellerReloadForTest(vi.fn());
    const view = render(<MemoryRouter><auth.SellerAuthHost /></MemoryRouter>);
    await waitFor(() => expect(session.sellerStatusNow()).not.toBeNull());
    return { session, ...view };
  }
  async function openFind() {
    const { session } = await renderShell();
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "아이디·비밀번호 찾기" }));
    expect(within(dialog).getByRole("heading", { name: "아이디·비밀번호 찾기" })).toBeTruthy();
    return dialog;
  }
  const emailField = (dialog: HTMLElement) => within(dialog).getByLabelText("가입한 이메일") as HTMLInputElement;

  it("로그인 화면 '아이디·비밀번호 찾기' → 이메일 칸에 커서 · 빈 칸·틀린 모양은 보내지 않음 → POST /password-reset/request {email} → 메일함 안내 → 로그인으로 돌아가기", async () => {
    const dialog = await openFind();
    const email = emailField(dialog);
    await waitFor(() => expect(document.activeElement).toBe(email));
    expect(dialog.textContent).toContain("링크는 30분 동안 한 번만 쓸 수 있어요.");
    expect(within(dialog).queryByLabelText("아이디")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "재설정 메일 받기" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("가입한 이메일을 써 주세요.");
    fireEvent.change(email, { target: { value: "sun@example" } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "재설정 메일 받기" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("이메일 주소를 다시 확인해 주세요.");
    expect(callsTo("/password-reset/request")).toHaveLength(0);

    // 빈칸은 쓰는 동안 빠지고, 보낼 때 소문자로
    fireEvent.change(email, { target: { value: " Sun@Example.com " } });
    expect(email.value).toBe("Sun@Example.com");
    fireEvent.click(within(dialog).getByRole("button", { name: "재설정 메일 받기" }));
    const sent = await within(dialog).findByRole("status");
    expect(callsTo("/password-reset/request").map((call) => call.body)).toEqual([{ email: "sun@example.com" }]);
    expect(within(sent).getByText("메일함을 확인해 주세요")).toBeTruthy();
    expect(within(sent).getByText("sun@example.com")).toBeTruthy();
    expect(sent.textContent).toContain(SENT);

    fireEvent.click(within(dialog).getByRole("button", { name: "로그인으로 돌아가기" }));
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(within(dialog).getByLabelText("아이디")).toBeTruthy();
  });

  it("'다른 이메일로 다시 받기' → 이메일 칸으로 · 서버가 막으면(요청 너무 많음) 그 문구 · 위 '로그인으로'", async () => {
    const dialog = await openFind();
    fireEvent.change(emailField(dialog), { target: { value: "sun@example.com" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "재설정 메일 받기" }));
    await within(dialog).findByText("메일함을 확인해 주세요");
    fireEvent.click(within(dialog).getByRole("button", { name: "다른 이메일로 다시 받기" }));
    expect(emailField(dialog).value).toBe("sun@example.com");

    requestAnswer = () => fail(429, "TOO_MANY_REQUESTS", "비밀번호 찾기를 너무 여러 번 했어요. 1시간쯤 뒤에 다시 해 주세요.");
    fireEvent.click(within(dialog).getByRole("button", { name: "재설정 메일 받기" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("비밀번호 찾기를 너무 여러 번 했어요. 1시간쯤 뒤에 다시 해 주세요.");
    expect(within(dialog).queryByText("메일함을 확인해 주세요")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: /로그인으로/ }));
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
  });

  it("다른 화면에서 주소 #seller-open=find 로 오면(재설정 페이지 '메일 다시 받기') 손님은 찾기 칸이 바로 열려요 — 주소는 지우고 휴대폰 자판은 올리지 않음", async () => {
    window.history.replaceState(null, "", "/#seller-open=find");
    await renderShell();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "아이디·비밀번호 찾기" })).toBeTruthy();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/");
    expect(document.activeElement).not.toBe(emailField(dialog));
  });

  it("이미 로그인한 회원이면 #seller-open=find 로 와도 창을 열지 않아요", async () => {
    status = baseStatus({ member, canSeePrices: true });
    window.history.replaceState(null, "", "/#seller-open=find");
    await renderShell();
    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("새 비밀번호 정하기(/account/reset)", () => {
  async function renderPage(url = `/account/reset#t=${TOKEN}`) {
    window.history.replaceState(null, "", url);
    const { SellerPasswordResetPage } = await import("@/pages/catalog/SellerPasswordResetPage");
    return render(<SellerPasswordResetPage />);
  }
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const submitButton = () => screen.getByRole("button", { name: "새 비밀번호로 바꾸기" });

  it("링크 확인 → 아이디·끝나는 시각 → 규칙(아이디 넣지 않기·두 칸 같게) → POST /password-reset → 바꿨어요 · 이 기기 로그인 · 아이디 기억 · 링크 지움", async () => {
    await renderPage();
    expect(screen.getByRole("status").textContent).toContain("링크를 확인하는 중…");
    // 토큰은 주소에서 바로 지우고(새로 고쳐도 이 탭에서는 이어지게) 이 탭에만 둠
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/account/reset");
    expect(window.sessionStorage.getItem("doogo:seller-reset-token")).toBe(TOKEN);
    expect(await screen.findByRole("heading", { name: "새 비밀번호 정하기" })).toBeTruthy();
    expect(callsTo("/password-reset/check").map((call) => call.body)).toEqual([{ token: TOKEN }]);
    expect(document.querySelector(".spr-hero .spr-username")?.textContent).toBe("haetsal01");
    expect(document.querySelector(".spr-foot")?.textContent).toContain("12:30까지 한 번만 쓸 수 있어요.");
    expect(document.title).toBe("새 비밀번호 정하기 · 두고푸드");
    // 비밀번호 관리자용 아이디 칸(보이지 않음)
    expect((document.querySelector("input[autocomplete='username']") as HTMLInputElement).value).toBe("haetsal01");

    const rules = () => Array.from(document.querySelectorAll(".spr-rules li")).map((item) => `${item.classList.contains("is-ok") ? "✓" : "·"} ${item.textContent}`);
    type("새 비밀번호", "Haetsal01!x");
    type("새 비밀번호 확인", "Haetsal01!x");
    expect(rules()).toEqual(["✓ 8자 이상(빈칸 없이)", "✓ 영문·숫자·특수문자 중 두 가지", "· 아이디는 넣지 않기", "✓ 확인 칸과 같아요"]);
    fireEvent.click(submitButton());
    expect(screen.getByRole("alert").textContent).toBe("비밀번호에 아이디를 넣지 말아 주세요.");

    type("새 비밀번호", "sunny2027!");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(submitButton());
    expect(screen.getByRole("alert").textContent).toBe("새 비밀번호가 서로 달라요. 확인 칸을 다시 써 주세요.");
    expect(callsTo("/seller-auth/password-reset")).toHaveLength(0);

    type("새 비밀번호 확인", "sunny2027!");
    expect(rules().every((rule) => rule.startsWith("✓"))).toBe(true);
    // 보기 버튼 → 두 칸 모두 글자로
    fireEvent.click(screen.getByRole("button", { name: "비밀번호 보기" }));
    expect((screen.getByLabelText("새 비밀번호") as HTMLInputElement).type).toBe("text");
    expect((screen.getByLabelText("새 비밀번호 확인") as HTMLInputElement).type).toBe("text");

    fireEvent.click(submitButton());
    expect(await screen.findByRole("heading", { name: "새 비밀번호로 바꿨어요" })).toBeTruthy();
    expect(callsTo("/seller-auth/password-reset").map((call) => call.body)).toEqual([{ token: TOKEN, password: "sunny2027!" }]);
    // 바꾼 뒤 로그인 상태를 새로 받음(이 기기는 바로 로그인)
    const resetAt = calls.findIndex((call) => call.url.includes("/seller-auth/password-reset") && !/request|check/.test(call.url));
    expect(calls.slice(resetAt + 1).some((call) => call.url.includes("/seller-auth/me"))).toBe(true);
    expect(screen.getByText("이 기기는 바로 로그인됐어요. 다른 기기에서는 새 비밀번호로 다시 로그인해 주세요.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "두고푸드 DB센터로 가기" }).getAttribute("href")).toBe("/");
    expect(window.localStorage.getItem("doogo:seller-last-id")).toBe("haetsal01");
    expect(window.sessionStorage.getItem("doogo:seller-reset-token")).toBeNull();
  });

  it("새로 고치면(주소에 # 없음) 이 탭에 둔 링크로 다시 확인해요", async () => {
    window.sessionStorage.setItem("doogo:seller-reset-token", TOKEN);
    await renderPage("/account/reset");
    expect(await screen.findByRole("heading", { name: "새 비밀번호 정하기" })).toBeTruthy();
    expect(callsTo("/password-reset/check").map((call) => call.body)).toEqual([{ token: TOKEN }]);
  });

  it("링크가 없으면 서버에 묻지 않고 '링크를 확인할 수 없어요' · 메일 다시 받기(로그인 창 찾기 칸) · DB센터로", async () => {
    await renderPage("/account/reset");
    expect(screen.getByRole("heading", { name: "링크를 확인할 수 없어요" })).toBeTruthy();
    expect(callsTo("/password-reset/check")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "메일 다시 받기" }).getAttribute("href")).toBe("/#seller-open=find");
    expect(screen.getByRole("link", { name: "두고푸드 DB센터로" }).getAttribute("href")).toBe("/");
  });

  it("시간이 지난 링크(RESET_EXPIRED) → '링크 시간이 지났어요'(30분) · 메일 다시 받기 · 이 탭의 링크도 지움", async () => {
    checkAnswer = () => fail(400, "RESET_EXPIRED", "링크를 쓸 수 있는 시간(30분)이 지났어요.");
    await renderPage();
    expect(await screen.findByRole("heading", { name: "링크 시간이 지났어요" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("받은 뒤 30분 동안만 쓸 수 있어요");
    expect(screen.getByRole("link", { name: "메일 다시 받기" }).getAttribute("href")).toBe("/#seller-open=find");
    expect(screen.queryByLabelText("새 비밀번호")).toBeNull();
    expect(window.sessionStorage.getItem("doogo:seller-reset-token")).toBeNull();
  });

  it("이미 쓴 링크(RESET_USED) → '이미 쓴 링크예요' · 로그인하러 가기(로그인 창) · 메일 다시 받기", async () => {
    checkAnswer = () => fail(409, "RESET_USED", "이미 쓴 링크예요(비밀번호가 그 뒤에 바뀌었어요).");
    await renderPage();
    expect(await screen.findByRole("heading", { name: "이미 쓴 링크예요" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "로그인하러 가기" }).getAttribute("href")).toBe("/#seller-open=login");
    expect(screen.getByRole("link", { name: "메일 다시 받기" }).getAttribute("href")).toBe("/#seller-open=find");
  });

  it("막힌 계정(BLOCKED) → 1:1 톡상담", async () => {
    checkAnswer = () => fail(403, "BLOCKED", "이용이 막힌 계정이에요. 두고푸드에 문의해 주세요.");
    await renderPage();
    expect(await screen.findByRole("heading", { name: "이용이 막힌 계정이에요" })).toBeTruthy();
    const talk = within(screen.getByRole("alert")).getByRole("link", { name: "1:1 톡상담" });
    expect(talk.getAttribute("href")).toBe("https://pf.kakao.com/_NyuVn");
    expect(screen.queryByRole("link", { name: "메일 다시 받기" })).toBeNull();
  });

  it("인터넷이 끊겨 확인하지 못하면 '다시 시도'(이 탭의 링크는 그대로)", async () => {
    checkAnswer = () => Promise.reject(new TypeError("Failed to fetch"));
    await renderPage();
    expect(await screen.findByRole("heading", { name: "링크를 확인하지 못했어요" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("인터넷 연결을 확인하고 다시 눌러 주세요.");
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeTruthy();
    expect(window.sessionStorage.getItem("doogo:seller-reset-token")).toBe(TOKEN);
  });

  it("바꾸는 사이 다른 곳에서 비밀번호가 바뀌면(RESET_USED) 멈춤 화면 · 서버가 비밀번호를 받지 않으면 그 문구를 칸 아래에", async () => {
    await renderPage();
    await screen.findByRole("heading", { name: "새 비밀번호 정하기" });
    type("새 비밀번호", "sunny2027!");
    type("새 비밀번호 확인", "sunny2027!");
    completeAnswer = () => fail(400, "INVALID_INPUT", "비밀번호에는 빈칸을 쓸 수 없어요.", "password");
    fireEvent.click(submitButton());
    expect((await screen.findByRole("alert")).textContent).toBe("비밀번호에는 빈칸을 쓸 수 없어요.");
    expect(screen.getByLabelText("새 비밀번호")).toBeTruthy();

    completeAnswer = () => fail(409, "RESET_USED", "이미 쓴 링크예요(비밀번호가 그 뒤에 바뀌었어요).");
    fireEvent.click(submitButton());
    expect(await screen.findByRole("heading", { name: "이미 쓴 링크예요" })).toBeTruthy();
    expect(screen.queryByLabelText("새 비밀번호")).toBeNull();
    expect(window.sessionStorage.getItem("doogo:seller-reset-token")).toBeNull();
    expect(window.localStorage.getItem("doogo:seller-last-id")).toBeNull();
  });
});
