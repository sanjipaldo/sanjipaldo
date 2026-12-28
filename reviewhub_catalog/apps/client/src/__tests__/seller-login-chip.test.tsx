// 홈 위 줄 로그인 버튼을 화면과 함께 바로(2026-12-28 관리자 요청 "로그인 버튼이 조금 늦게 떠서, 딱 들어가면 로그인 버튼 바로 뜰 수 있게"):
// 상태(/api/seller-auth/me)를 받기 전에도 '로그인'을 그리고(미리 그린 홈 HTML에도), 이 기기에서 지난번 회원이었으면 회원 칩을 먼저,
// 상태를 받기 전에 누른 칩·카카오 버튼은 상태를 받은 뒤 맞는 창으로. 서버는 가짜 fetch로 흉내 내고 /me 답은 테스트가 열 때까지 붙잡아 둡니다.
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToString } from "react-dom/server";
import { hydrateRoot, type Root } from "react-dom/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { SellerStatusView } from "@repo/shared/keyword-analysis";

type Me = NonNullable<SellerStatusView["member"]>;
const NOW = new Date("2026-12-28T01:00:00.000Z").getTime();
const DAY = 86_400_000;
const HINT_KEY = "doogo:seller-hint";

const ok = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { "Content-Type": "application/json" } });
const baseStatus = (patch: Partial<SellerStatusView> = {}): SellerStatusView => ({
  signupReady: true,
  kakaoReady: true,
  gate: { prices: false, keyword: true, encyclopedia: true, partner: true, picks: true },
  member: null,
  staff: null,
  channelUrl: null,
  canSeePrices: true,
  canUseKeyword: false,
  canReadEncyclopedia: true,
  canApplyPartner: true,
  ...patch
});
const memberOf = (patch: Partial<Me> = {}): Me => ({
  id: "m-1", provider: "local", username: "haetsal01", name: "김햇살", nickname: null, email: "sun@example.com", phone: "010-2222-3333", profileImage: null,
  tempPassword: false, consented: true, marketingAgreed: false, channelRelation: null, createdAt: "2026-12-18T00:30:00.000Z", ...patch
});
const hintText = (value: Record<string, unknown>) => JSON.stringify({ at: NOW, ...value });

// /me 답을 붙잡아 두었다가 테스트가 열 때 보냄(휴대폰에서 상태가 늦게 오는 것 흉내)
let status: SellerStatusView;
let meFails = false;
let releaseMe: () => void = () => {};
let meGate: Promise<void> = Promise.resolve();
let calls: string[] = [];
function holdMe() {
  meGate = new Promise<void>((resolve) => {
    releaseMe = resolve;
  });
}
async function answerMe() {
  await act(async () => {
    releaseMe();
    await meGate;
  });
}

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.documentElement.classList.remove("seller-hint");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  status = baseStatus();
  meFails = false;
  calls = [];
  holdMe();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.includes("/seller-auth/me")) {
      await meGate;
      return meFails ? new Response("{}", { status: 502 }) : ok(status);
    }
    if (url.includes("/seller-auth/logout") || url.includes("/seller-auth/withdraw")) return ok({ ok: true });
    return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
  }));
});

afterEach(() => {
  cleanup();
  releaseMe();
  document.documentElement.classList.remove("seller-hint");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const meCalls = () => calls.filter((call) => call.includes("/seller-auth/me"));
const storedHint = () => {
  const raw = window.localStorage.getItem(HINT_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
};

describe("기억 규칙(lib/seller-session parseSellerHint · sellerChipViewOf)", () => {
  it("60일(로그인 쿠키와 같음) 안의 회원 모습만 · 이름은 앞뒤 공백 없이 40자까지 · 사진은 http(s) 주소만", async () => {
    const { parseSellerHint, SELLER_HINT_MAX_DAYS, SELLER_HINT_KEY } = await import("@/lib/seller-session");
    expect(SELLER_HINT_KEY).toBe(HINT_KEY);
    expect(SELLER_HINT_MAX_DAYS).toBe(60);
    expect(parseSellerHint(null, NOW)).toBeNull();
    expect(parseSellerHint("", NOW)).toBeNull();
    expect(parseSellerHint("{깨진", NOW)).toBeNull();
    expect(parseSellerHint(hintText({ kind: "member", name: "김햇살", image: null }), NOW)).toEqual({ kind: "member", name: "김햇살", image: null });
    expect(parseSellerHint(hintText({ kind: "member", name: "김햇살", at: NOW - 59 * DAY }), NOW)).not.toBeNull();
    expect(parseSellerHint(hintText({ kind: "member", name: "김햇살", at: NOW - 61 * DAY }), NOW)).toBeNull();
    expect(parseSellerHint(hintText({ kind: "member", name: "김햇살", at: NOW + 2 * DAY }), NOW)).toBeNull();
    expect(parseSellerHint(hintText({ kind: "member", name: "김햇살", at: "2026-12-28" }), NOW)).toBeNull();
    expect(parseSellerHint(hintText({ kind: "member", name: "   " }), NOW)).toBeNull();
    expect(parseSellerHint(hintText({ kind: "guest" }), NOW)).toBeNull();
    expect(parseSellerHint(hintText({ kind: "pending" }), NOW)).toEqual({ kind: "pending" });
    expect(parseSellerHint(hintText({ kind: "member", name: `  ${"가".repeat(50)}  ` }), NOW)).toEqual({ kind: "member", name: "가".repeat(40), image: null });
    expect(parseSellerHint(hintText({ kind: "member", name: "해남농부", image: "https://k.kakaocdn.net/p.jpg" }), NOW)?.kind === "member").toBe(true);
    expect(parseSellerHint(hintText({ kind: "member", name: "해남농부", image: "https://k.kakaocdn.net/p.jpg" }), NOW)).toMatchObject({ image: "https://k.kakaocdn.net/p.jpg" });
    expect(parseSellerHint(hintText({ kind: "member", name: "해남농부", image: "javascript:alert(1)" }), NOW)).toMatchObject({ image: null });
    expect(parseSellerHint(hintText({ kind: "member", name: "해남농부", image: "data:image/png;base64,AAAA" }), NOW)).toMatchObject({ image: null });
  });

  it("받은 상태가 늘 먼저(회원 · 가입 마무리 전 · 손님) · 못 받았으면 '로그인' · 받기 전이면 기억 · 기억도 없으면 '로그인'", async () => {
    const { sellerChipViewOf } = await import("@/lib/seller-session");
    const hint = { kind: "member", name: "예전이름", image: null } as const;
    expect(sellerChipViewOf(baseStatus({ member: memberOf({ profileImage: "https://k.kakaocdn.net/p.jpg" }) }), false, hint)).toEqual({ kind: "member", name: "김햇살", image: "https://k.kakaocdn.net/p.jpg" });
    expect(sellerChipViewOf(baseStatus({ member: memberOf({ consented: false }) }), false, hint)).toEqual({ kind: "pending" });
    expect(sellerChipViewOf(baseStatus(), false, hint)).toEqual({ kind: "guest" });
    expect(sellerChipViewOf(null, true, hint)).toEqual({ kind: "guest" });
    expect(sellerChipViewOf(null, false, null)).toEqual({ kind: "guest" });
    expect(sellerChipViewOf(null, false, hint)).toEqual({ kind: "member", name: "예전이름", image: null });
    expect(sellerChipViewOf(null, false, { kind: "pending" })).toEqual({ kind: "pending" });
  });
});

describe("index.html 첫 스크립트 — 지난번 회원이면 미리 그린 '로그인'을 상태를 받을 때까지 숨김", () => {
  const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
  const hintScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]).find((body) => body.includes(HINT_KEY)) as string;
  const css = readFileSync(resolve(__dirname, "../components/seller/seller-auth.css"), "utf8");

  function runHintScript(stored: string | null, options: { throws?: boolean } = {}) {
    const classes = new Set<string>();
    const fakeDocument = { documentElement: { classList: { add: (name: string) => classes.add(name) } } };
    const fakeStorage = {
      getItem: (key: string) => {
        if (options.throws) throw new Error("SecurityError");
        return key === HINT_KEY ? stored : null;
      }
    };
    new Function("localStorage", "document", "Date", hintScript)(fakeStorage, fakeDocument, { now: () => NOW });
    return classes.has("seller-hint");
  }

  it("머리글 안(미리 그린 화면 #root보다 먼저)에 있고, CSS는 그때만 위 줄 '로그인'을 자리는 그대로 두고 숨겨요 · 예전 빈칸 규칙은 없음", () => {
    expect(hintScript).toBeTruthy();
    expect(html.indexOf(HINT_KEY)).toBeLessThan(html.indexOf('<div id="root">'));
    expect(html.indexOf(HINT_KEY)).toBeLessThan(html.indexOf("</head>"));
    expect(css).toMatch(/html\.seller-hint \.seller-chip\.is-login \{ visibility: hidden; \}/);
    expect(css).not.toContain("is-placeholder");
  });

  it("회원·가입 마무리 전 기억이면 <html class='seller-hint'> · 없거나 60일 지남·모양이 틀림·저장소가 막힘이면 그대로(오류 없음) — 앱 규칙(parseSellerHint)과 같음", async () => {
    const { parseSellerHint } = await import("@/lib/seller-session");
    const cases: Array<[string | null, boolean]> = [
      [hintText({ kind: "member", name: "김햇살", image: null }), true],
      [hintText({ kind: "pending" }), true],
      [hintText({ kind: "member", name: "김햇살", at: NOW - 59 * DAY }), true],
      [hintText({ kind: "member", name: "김햇살", at: NOW + DAY / 2 }), true],
      [null, false],
      ["", false],
      ["{깨진", false],
      ["null", false],
      ["[]", false],
      ['"글자"', false],
      ["5", false],
      [hintText({ kind: "member", name: "김햇살", at: NOW - 61 * DAY }), false],
      [hintText({ kind: "member", name: "김햇살", at: NOW + 2 * DAY }), false],
      [hintText({ kind: "member", name: "김햇살", at: "2026-12-28" }), false],
      [hintText({ kind: "member", name: "  " }), false],
      [hintText({ kind: "member" }), false],
      [hintText({ kind: "member", name: 123 }), false],
      [hintText({ kind: "guest" }), false]
    ];
    for (const [stored, hidden] of cases) {
      expect(runHintScript(stored), String(stored)).toBe(hidden);
      expect(parseSellerHint(stored, NOW) !== null, String(stored)).toBe(hidden);
    }
    expect(runHintScript(hintText({ kind: "member", name: "김햇살" }), { throws: true })).toBe(false);
  });
});

describe("위 줄 칩 · 더보기 회원 칸 — 상태를 받기 전에도 바로", () => {
  it("미리 그린 홈 HTML(서버 그림)에 진짜 '로그인' 버튼이 들어가요 — 빈칸·숨김 없음(이 기기 기억과 상관없이)", async () => {
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    const { SellerHeaderChip, SellerMenuCard } = await import("@/components/seller/SellerAuth");
    const chip = renderToString(<SellerHeaderChip />);
    expect(chip).toContain('<button type="button" class="seller-chip is-login"');
    expect(chip).toContain('aria-label="로그인 · 회원가입"');
    expect(chip).toContain("<span>로그인</span>");
    expect(chip).not.toContain("is-placeholder");
    expect(chip).not.toContain("김햇살");
    const card = renderToString(<SellerMenuCard onPick={() => {}} />);
    expect(card).toContain("seller-menu-card is-guest");
    expect(card).toContain("로그인 · 회원가입");
  });

  it("미리 그린 HTML을 이어받을 때(hydrate) 오류 없이 이어받고, 이 기기에서 지난번 회원이었으면 그다음 바로 회원 칩", async () => {
    const { SellerHeaderChip } = await import("@/components/seller/SellerAuth");
    const container = document.createElement("div");
    container.innerHTML = renderToString(<SellerHeaderChip />);
    document.body.appendChild(container);
    const ssrButton = container.querySelector("button");
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    const recoverable: unknown[] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let root: Root | null = null;
    await act(async () => {
      root = hydrateRoot(container, <SellerHeaderChip />, { onRecoverableError: (error) => recoverable.push(error) });
    });
    expect(recoverable).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    expect(within(container).getByRole("button", { name: "김햇살 내 정보" })).toBeTruthy();
    expect(within(container).queryByRole("button", { name: "로그인 · 회원가입" })).toBeNull();
    expect(ssrButton).toBeTruthy();
    act(() => root?.unmount());
  });

  it("기억이 없으면 상태를 기다리지 않고 '로그인'을 바로 그려요 · 손님이면 그대로 · 기억은 만들지 않음", async () => {
    const { SellerHeaderChip } = await import("@/components/seller/SellerAuth");
    render(<MemoryRouter><SellerHeaderChip /></MemoryRouter>);
    // 상태 답을 받기 전(붙잡아 둠)인데도 바로 보이는 버튼
    const login = screen.getByRole("button", { name: "로그인 · 회원가입" });
    expect(login.textContent).toContain("로그인");
    expect(login.getAttribute("aria-hidden")).toBeNull();
    expect(meCalls()).toHaveLength(1);
    await answerMe();
    expect(screen.getByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
    expect(storedHint()).toBeNull();
  });

  it("회원이면 상태를 받는 순간 이름 칩 · 이름·사진 주소·적은 때만 기억(아이디·연락처는 넣지 않음)", async () => {
    status = baseStatus({ member: memberOf({ profileImage: "https://k.kakaocdn.net/p.jpg" }), canUseKeyword: true });
    const { SellerHeaderChip } = await import("@/components/seller/SellerAuth");
    render(<MemoryRouter><SellerHeaderChip /></MemoryRouter>);
    expect(screen.getByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
    await answerMe();
    expect(await screen.findByRole("button", { name: "김햇살 내 정보" })).toBeTruthy();
    expect(storedHint()).toEqual({ kind: "member", name: "김햇살", image: "https://k.kakaocdn.net/p.jpg", at: NOW });
    const raw = window.localStorage.getItem(HINT_KEY) as string;
    expect(raw).not.toContain("haetsal01");
    expect(raw).not.toContain("010-");
    expect(raw).not.toContain("sun@example.com");
  });

  it("지난번 회원이었으면 상태를 받기 전부터 이름·사진 칩('로그인' 깜빡임 없음) → 받은 상태로 이름을 고치고 숨김 표시를 뗌", async () => {
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "예전이름", image: "https://k.kakaocdn.net/old.jpg" }));
    document.documentElement.classList.add("seller-hint");
    status = baseStatus({ member: memberOf({ profileImage: "https://k.kakaocdn.net/new.jpg" }), canUseKeyword: true });
    const { SellerHeaderChip } = await import("@/components/seller/SellerAuth");
    const { container } = render(<MemoryRouter><SellerHeaderChip /></MemoryRouter>);
    expect(screen.getByRole("button", { name: "예전이름 내 정보" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "로그인 · 회원가입" })).toBeNull();
    expect(container.querySelector("img.seller-avatar")?.getAttribute("src")).toBe("https://k.kakaocdn.net/old.jpg");
    await answerMe();
    expect(await screen.findByRole("button", { name: "김햇살 내 정보" })).toBeTruthy();
    expect(container.querySelector("img.seller-avatar")?.getAttribute("src")).toBe("https://k.kakaocdn.net/new.jpg");
    expect(document.documentElement.classList.contains("seller-hint")).toBe(false);
    expect(storedHint()).toMatchObject({ kind: "member", name: "김햇살", image: "https://k.kakaocdn.net/new.jpg" });
  });

  it("기억은 회원인데 로그인이 끝났으면(손님 답) '로그인'으로 바꾸고 기억·숨김 표시를 지움", async () => {
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    document.documentElement.classList.add("seller-hint");
    const { SellerHeaderChip } = await import("@/components/seller/SellerAuth");
    render(<MemoryRouter><SellerHeaderChip /></MemoryRouter>);
    expect(screen.getByRole("button", { name: "김햇살 내 정보" })).toBeTruthy();
    await answerMe();
    expect(await screen.findByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
    expect(storedHint()).toBeNull();
    expect(document.documentElement.classList.contains("seller-hint")).toBe(false);
  });

  it("가입 마무리 전(카카오) 기억이면 '가입 마무리' 칩을 먼저 · 상태를 못 받으면(502) '로그인'으로, 기억은 남겨 둠", async () => {
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "pending" }));
    document.documentElement.classList.add("seller-hint");
    meFails = true;
    const { SellerHeaderChip } = await import("@/components/seller/SellerAuth");
    render(<MemoryRouter><SellerHeaderChip /></MemoryRouter>);
    expect(screen.getByRole("button", { name: "가입 마무리" })).toBeTruthy();
    await answerMe();
    expect(await screen.findByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
    expect(document.documentElement.classList.contains("seller-hint")).toBe(false);
    expect(storedHint()).toMatchObject({ kind: "pending" });
  });

  it("더보기 회원 칸도 상태를 받기 전에 비어 있지 않아요: 기억이 없으면 '로그인 · 회원가입' · 지난번 회원이면 'OOO님'", async () => {
    const { SellerMenuCard } = await import("@/components/seller/SellerAuth");
    const first = render(<MemoryRouter><SellerMenuCard onPick={() => {}} /></MemoryRouter>);
    expect(first.container.querySelector(".seller-menu-card.is-guest")).toBeTruthy();
    expect(within(first.container).getByRole("button", { name: "로그인" })).toBeTruthy();
    expect(within(first.container).getByRole("button", { name: "회원가입" })).toBeTruthy();
    first.unmount();
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    const second = render(<MemoryRouter><SellerMenuCard onPick={() => {}} /></MemoryRouter>);
    expect(second.container.querySelector(".seller-menu-card.is-member")).toBeTruthy();
    expect(within(second.container).getByText("김햇살님")).toBeTruthy();
    expect(within(second.container).getByRole("button", { name: "내 정보" })).toBeTruthy();
  });

  it("로그아웃·탈퇴하면 기억을 지워 다음에 열 때 회원 칩을 먼저 그리지 않음", async () => {
    const session = await import("@/lib/seller-session");
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    await session.sellerLogout();
    expect(storedHint()).toBeNull();
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    await session.sellerWithdraw();
    expect(storedHint()).toBeNull();
    expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(2);
  });
});

describe("상태를 받기 전에 누르면 — 받은 뒤 맞는 창으로", () => {
  async function renderShell() {
    const auth = await import("@/components/seller/SellerAuth");
    const session = await import("@/lib/seller-session");
    session.setSellerReloadForTest(vi.fn());
    render(<MemoryRouter><auth.SellerAuthHost /><auth.SellerHeaderChip /></MemoryRouter>);
    return { auth, session };
  }

  it("기억으로 그린 회원 칩을 누르면 상태를 받은 뒤 내 정보 창 · 로그인이 끝났으면(손님) 로그인 창", async () => {
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "김햇살 내 정보" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await answerMe();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "김햇살" })).toBeTruthy();
    expect(within(dialog).queryByLabelText("아이디")).toBeNull();
  });

  it("기억은 회원인데 상태가 손님이면 누른 칩은 로그인 창으로 열려요", async () => {
    window.localStorage.setItem(HINT_KEY, hintText({ kind: "member", name: "김햇살" }));
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "김햇살 내 정보" }));
    await answerMe();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
  });

  it("'로그인'을 누르면 상태를 기다리지 않고 로그인 창 · 손님이면 그대로 둠", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "로그인 · 회원가입" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    await answerMe();
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(within(dialog).getByLabelText("아이디")).toBeTruthy();
  });

  it("'로그인'을 눌러 연 창인데 이미 로그인한 기기였으면(회원 답) 로그인 창을 닫고 내 정보 창으로", async () => {
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "로그인 · 회원가입" }));
    expect(within(await screen.findByRole("dialog")).getByRole("heading", { name: "로그인" })).toBeTruthy();
    await answerMe();
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "김햇살" })).toBeTruthy());
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("상태를 받기 전 로그인 창의 카카오 버튼: 누르면 잠깐 기다렸다가 카카오가 준비됐으면 바로 카카오로('준비 중'이 뜨지 않음)", async () => {
    const assign = vi.fn();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    const { session } = await renderShell();
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    const kakao = within(dialog).getByRole("button", { name: /카카오 1초 로그인 \/ 회원가입/ });
    fireEvent.click(kakao);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(kakao.hasAttribute("disabled")).toBe(true);
    expect(kakao.getAttribute("aria-busy")).toBe("true");
    expect(assign).not.toHaveBeenCalled();
    await answerMe();
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(new URL(String(assign.mock.calls[0][0]), "http://local").pathname).toBe("/api/seller-auth/kakao/start");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("상태를 받기 전 카카오 버튼을 눌렀는데 카카오 키가 없으면 그때 '준비 중 · 일반 회원가입으로' 팝업", async () => {
    status = baseStatus({ kakaoReady: false });
    const assign = vi.fn();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    const { session } = await renderShell();
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /카카오 1초 로그인 \/ 회원가입/ }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await answerMe();
    expect(await screen.findByRole("alertdialog", { name: /카카오 1초 회원가입은\s*준비 중이에요/ })).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });
});
