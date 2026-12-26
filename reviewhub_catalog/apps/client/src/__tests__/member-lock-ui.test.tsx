// 회원 잠금(2026-12-19 네 번째 요청 · 2026-12-20부터 아이디·비밀번호 간편 회원가입): 백과사전 잠금 화면(seller-lock.tsx) ·
// 입점 신청은 회원가입 뒤(PublicCatalog PageFrame) · 로그인 창 문구(백과사전·입점 신청). 서버는 가짜 fetch로 흉내 냅니다(카카오에 실제로 묻지 않음).
import React, { Suspense } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { SellerStatusView } from "@repo/shared/keyword-analysis";

type Call = { method: string; url: string; body?: unknown };
let calls: Call[] = [];
let status: SellerStatusView;
let meFails = false;
let meWait: Promise<void> | null = null;
let partnerAnswer: () => Response;
let signupAnswer: () => Response;

const ok = (data: unknown, code = 200) => new Response(JSON.stringify({ ok: true, data }), { status: code, headers: { "Content-Type": "application/json" } });
const fail = (code: number, errorCode: string, message: string) => new Response(JSON.stringify({ ok: false, error: { code: errorCode, message } }), { status: code, headers: { "Content-Type": "application/json" } });

const baseStatus = (patch: Partial<SellerStatusView> = {}): SellerStatusView => ({
  signupReady: true,
  kakaoReady: true,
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
type Me = NonNullable<SellerStatusView["member"]>;
const memberOf = (patch: Partial<Me> = {}): Me => ({
  id: "m-1", provider: "local", username: "haetsal01", name: "김햇살", nickname: null, email: "sun@example.com", phone: "010-2222-3333", profileImage: null,
  tempPassword: false, consented: true, marketingAgreed: false, channelRelation: null, createdAt: "2026-12-18T00:30:00.000Z", ...patch
});
// 카카오로 가입했는데 동의(가입 마무리) 전인 회원
const kakaoPending = () => memberOf({ provider: "kakao", username: null, name: null, nickname: "해남농부", email: null, phone: null, consented: false });
const signedIn = () => baseStatus({ member: memberOf(), canSeePrices: true, canUseKeyword: true, canReadEncyclopedia: true, canApplyPartner: true });

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  calls = [];
  meFails = false;
  meWait = null;
  status = baseStatus();
  partnerAnswer = () => ok({ request: { id: "r1", emailStatus: "sent" } });
  signupAnswer = () => ok({ member: memberOf() });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (url.includes("/seller-auth/me")) {
      if (meWait) await meWait;
      return meFails ? new Response("{}", { status: 502 }) : ok(status);
    }
    if (url.includes("/catalog/partner") && method === "POST") return partnerAnswer();
    if (url.includes("/seller-auth/check-id")) return ok({ username: "haetsal01", available: true, message: "쓸 수 있는 아이디예요." });
    if (url.includes("/seller-auth/signup") && method === "POST") return signupAnswer();
    return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { "Content-Type": "application/json" } });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

let lastLocation = "";
function LocationProbe() {
  const location = useLocation();
  lastLocation = `${location.pathname}${location.search}`;
  return null;
}

// 잠금은 상태를 받을 때까지 React use()로 화면을 멈춰 둡니다(바깥 Suspense의 '여는 중') — 시험에서는 act를 기다려야 다시 그립니다.
async function renderEncyclopedia(path: string) {
  const { EncyclopediaGate } = await import("@/pages/catalog/seller-lock");
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Suspense fallback={<p>화면을 여는 중</p>}>
          <Routes>
            <Route path="/encyclopedia/*" element={<EncyclopediaGate><p>백과사전 내용</p></EncyclopediaGate>} />
          </Routes>
        </Suspense>
      </MemoryRouter>
    );
  });
}

const lockTitle = () => document.getElementById("enc-lock-title")?.textContent ?? "";

describe("백과사전 회원 잠금(EncyclopediaGate)", () => {
  it("상태를 받기 전에는 '여는 중' · 로그인 전이면 백과사전 대신 잠금 화면(세 가지 · '로그인 / 회원가입' → 로그인 창 · '회원가입하기' → 회원가입 화면)", async () => {
    let release!: () => void;
    meWait = new Promise<void>((resolve) => { release = resolve; });
    await renderEncyclopedia("/encyclopedia/calendar");
    expect(screen.getByText("화면을 여는 중")).toBeTruthy();
    expect(screen.queryByText("백과사전 내용")).toBeNull();
    await act(async () => { release(); await meWait; });
    await waitFor(() => expect(lockTitle()).toContain("농축수산 백과사전은"));
    expect(lockTitle()).toContain("회원만 볼 수 있어요");
    expect(lockTitle()).not.toContain("카카오");
    expect(screen.queryByText("백과사전 내용")).toBeNull();
    expect([...document.querySelectorAll(".enc-lock-features b")].map((node) => node.textContent)).toEqual(["이달의 제철", "시즌 캘린더", "맞춤 추천"]);
    expect(document.querySelector(".enc-lock-lead")?.textContent).toContain("회원가입하면 건강식품 백과사전·공급가·키워드 분석까지 모두 열려요");
    expect(document.querySelector(".enc-lock-note")?.textContent).toContain("카카오로 1초 만에 가입하거나 아이디로 가입할 수 있어요");
    const lock = document.querySelector(".enc-lock") as HTMLElement;
    expect(lock.querySelector(".kakao-symbol")).toBeNull();
    fireEvent.click(within(lock).getByRole("button", { name: /로그인 \/ 회원가입/ }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(within(dialog).getByText("백과사전은 회원만 볼 수 있어요.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /카카오 1초 로그인 \/ 회원가입/ })).toBeTruthy();
    // 가입 혜택 배너: 백과사전부터
    expect(dialog.querySelector(".seller-perk-banner b")?.textContent).toBe("백과사전 · 공급가 · 키워드 분석");
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(lock).getByRole("button", { name: "회원가입하기" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
  });

  it("건강식품 백과사전 주소면 건강식품 문구(고민별 찾기 · 원료 사전 · 판매 전 체크)", async () => {
    await renderEncyclopedia("/encyclopedia/health/ingredients");
    await waitFor(() => expect(lockTitle()).toContain("건강식품 백과사전은"));
    expect([...document.querySelectorAll(".enc-lock-features b")].map((node) => node.textContent)).toEqual(["고민별 찾기", "원료 사전", "판매 전 체크"]);
    expect(document.querySelector(".enc-lock-page")?.className).toContain("is-health");
  });

  it("회원이면(또는 회원 표가 없어 서버가 열어 두면) 백과사전 그대로", async () => {
    status = signedIn();
    await renderEncyclopedia("/encyclopedia");
    expect(await screen.findByText("백과사전 내용")).toBeTruthy();
    expect(document.querySelector(".enc-lock")).toBeNull();
    cleanup();
    status = baseStatus({ signupReady: false, kakaoReady: false, canReadEncyclopedia: true });
    vi.resetModules();
    await renderEncyclopedia("/encyclopedia");
    expect(await screen.findByText("백과사전 내용")).toBeTruthy();
  });

  it("가입 마무리 전 회원(카카오): '가입 마무리만 하면' · 가입 마무리하기 → 동의 창", async () => {
    status = baseStatus({ member: kakaoPending() });
    await renderEncyclopedia("/encyclopedia");
    await waitFor(() => expect(lockTitle()).toContain("가입 마무리만 하면"));
    fireEvent.click(screen.getByRole("button", { name: /가입 마무리하기/ }));
    expect(await screen.findByRole("heading", { name: "가입을 마무리해 주세요" })).toBeTruthy();
  });

  it("상태를 받지 못하면(서버 오류) 열어 둠", async () => {
    meFails = true;
    await renderEncyclopedia("/encyclopedia/finder");
    expect(await screen.findByText("백과사전 내용")).toBeTruthy();
  });
});

async function renderFrame(path: string) {
  const { PageFrame } = await import("@/pages/catalog/PublicCatalog");
  const session = await import("@/lib/seller-session");
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<><PageFrame><p>본문</p></PageFrame><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(session.sellerStatusNow() !== null || meFails).toBe(true));
  return { session, ...view };
}
const partnerHeading = () => screen.queryByRole("heading", { name: "입점 신청" });

describe("입점 신청은 회원가입 뒤(PageFrame)", () => {
  it("로그인 전: 입점 신청을 누르면 신청서 대신 로그인 창(입점 안내 · 입점 혜택) · 카카오 1초로 가면 돌아올 주소에 ?open=partner", async () => {
    window.history.replaceState(null, "", "/new-products?cat=fruit");
    const assign = vi.fn();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    await renderFrame("/new-products?cat=fruit");
    act(() => { window.dispatchEvent(new CustomEvent("doogo:partner-open")); });
    const dialog = await screen.findByRole("dialog");
    expect(partnerHeading()).toBeNull();
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(within(dialog).getByText("입점 신청은 회원가입 뒤에 할 수 있어요. 가입을 마치면 신청서가 바로 열려요.")).toBeTruthy();
    expect(dialog.querySelector(".seller-perk-banner b")?.textContent).toBe("입점 신청서 · 입점 제안서 · 담당 MD 상담");
    expect(within(dialog).getByRole("button", { name: "로그인하고 입점 신청하기" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /카카오 1초 로그인 \/ 회원가입/ }));
    expect(assign).toHaveBeenCalledTimes(1);
    const target = new URL(String(assign.mock.calls[0][0]), "http://local");
    expect(target.pathname).toBe("/api/seller-auth/kakao/start");
    expect(target.searchParams.get("return")).toBe("/new-products?cat=fruit&open=partner");
  });

  it("입점 로그인 창 '회원가입하기' → 회원가입 → 가입하면 ?open=partner 주소로(돌아오면 신청서가 바로 열림)", async () => {
    window.history.replaceState(null, "", "/new-products?cat=fruit");
    const assign = vi.fn();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    await renderFrame("/new-products?cat=fruit");
    act(() => { window.dispatchEvent(new CustomEvent("doogo:partner-open")); });
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /회원가입하기/ }));
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
    const values: Array<[string, string]> = [["아이디", "haetsal01"], ["비밀번호", "sun2026!!"], ["비밀번호 확인", "sun2026!!"], ["성함", "김햇살"], ["휴대폰 번호", "01022223333"], ["이메일", "sun@example.com"]];
    for (const [label, value] of values) fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /모두 동의합니다/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "가입하고 입점 신청하기" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/new-products?cat=fruit&open=partner"));
    expect(calls.find((call) => call.url.includes("/seller-auth/signup"))?.body).toMatchObject({ username: "haetsal01", name: "김햇살", phone: "010-2222-3333", age14: true, terms: true, privacy: true });
    expect(window.sessionStorage.getItem("doogo:seller-note")).toBe("joined");
  });

  it("바닥 '입점 신청' 버튼도 같은 규칙 · 회원이면 신청서가 바로 열림", async () => {
    await renderFrame("/");
    fireEvent.click(within(document.querySelector(".public-footer") as HTMLElement).getByRole("button", { name: "입점 신청" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(partnerHeading()).toBeNull();
    cleanup();
    status = signedIn();
    vi.resetModules();
    await renderFrame("/");
    act(() => { window.dispatchEvent(new CustomEvent("doogo:partner-open")); });
    expect(await screen.findByRole("heading", { name: "입점 신청" })).toBeTruthy();
  });

  it("카카오에서 돌아온 주소(?open=partner): 회원이면 신청서를 열고 표시만 지움(다른 쿼리는 그대로)", async () => {
    status = signedIn();
    await renderFrame("/new-products?cat=fruit&open=partner");
    expect(await screen.findByRole("heading", { name: "입점 신청" })).toBeTruthy();
    await waitFor(() => expect(lastLocation).toBe("/new-products?cat=fruit"));
  });

  it("가입 마무리 전이면 표시를 남김(동의를 마치고 화면을 새로 열 때 신청서) · 로그인을 그만둔 손님이면 표시만 지움", async () => {
    status = baseStatus({ member: kakaoPending() });
    await renderFrame("/?open=partner");
    await act(async () => { await Promise.resolve(); });
    expect(partnerHeading()).toBeNull();
    expect(lastLocation).toBe("/?open=partner");
    cleanup();
    status = baseStatus();
    vi.resetModules();
    await renderFrame("/guide?open=partner");
    await waitFor(() => expect(lastLocation).toBe("/guide"));
    expect(partnerHeading()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("신청서를 보냈는데 서버가 로그인을 요구하면(401) 신청서를 닫고 로그인 창", async () => {
    status = signedIn();
    partnerAnswer = () => fail(401, "SELLER_LOGIN_REQUIRED", "입점 신청은 회원가입·로그인한 뒤에 할 수 있어요.");
    await renderFrame("/");
    act(() => { window.dispatchEvent(new CustomEvent("doogo:partner-open")); });
    await screen.findByRole("heading", { name: "입점 신청" });
    status = baseStatus(); // 로그인이 풀린 뒤 상태
    fireEvent.submit(document.querySelector(".partner-modal form") as HTMLFormElement);
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.includes("/catalog/partner"))).toBe(true));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("입점 신청은 회원가입 뒤에 할 수 있어요. 가입을 마치면 신청서가 바로 열려요.")).toBeTruthy();
    expect(partnerHeading()).toBeNull();
  });
});

describe("입점 신청 주소 표시(lib/seller-session)", () => {
  it("partnerReturnPath · searchWithoutPartnerOpen", async () => {
    const session = await import("@/lib/seller-session");
    window.history.replaceState(null, "", "/sold-out?q=%EA%B7%A4");
    expect(session.partnerReturnPath()).toBe("/sold-out?q=%EA%B7%A4&open=partner");
    window.history.replaceState(null, "", "/?open=partner");
    expect(session.partnerReturnPath()).toBe("/?open=partner");
    expect(session.searchWithoutPartnerOpen("?open=partner")).toBe("");
    expect(session.searchWithoutPartnerOpen("?cat=1&open=partner&q=a")).toBe("?cat=1&q=a");
    expect(session.searchWithoutPartnerOpen("?open=other")).toBeNull();
    expect(session.searchWithoutPartnerOpen("")).toBeNull();
  });
});
