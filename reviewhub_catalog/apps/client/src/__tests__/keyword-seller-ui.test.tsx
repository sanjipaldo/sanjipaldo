// 키워드 분석(/keyword) · 카카오 1초 회원가입(위 줄 칩·로그인 창·가입 마무리·가격 잠금 칸) · 관리자 '셀러 회원'(2026-12-19).
// 서버는 가짜 fetch로 흉내 냅니다(네이버·카카오에 실제로 묻지 않음).
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { KeywordAnalysisView, SellerAdminListView, SellerAdminMember, SellerStatusView } from "@repo/shared/keyword-analysis";

type Call = { method: string; url: string; body?: unknown };
let calls: Call[] = [];
let status: SellerStatusView;
let analyze: (keyword: string) => Response;
let adminList: SellerAdminListView;
let meFails = false;
let partnerAnswer: () => Response;

const ok = (data: unknown, code = 200) => new Response(JSON.stringify({ ok: true, data }), { status: code, headers: { "Content-Type": "application/json" } });
const fail = (code: number, errorCode: string, message: string) => new Response(JSON.stringify({ ok: false, error: { code: errorCode, message } }), { status: code, headers: { "Content-Type": "application/json" } });

const baseStatus = (patch: Partial<SellerStatusView> = {}): SellerStatusView => ({
  kakaoReady: true,
  gate: { prices: false, keyword: true, encyclopedia: true, partner: true },
  member: null,
  staff: null,
  channelUrl: null,
  canSeePrices: true,
  canUseKeyword: false,
  canReadEncyclopedia: true,
  canApplyPartner: true,
  ...patch
});
const memberOf = (patch: Partial<NonNullable<SellerStatusView["member"]>> = {}) => ({
  id: "m-1", nickname: "해남농부", email: null, profileImage: null, consented: true, marketingAgreed: false, channelRelation: null, createdAt: "2026-12-18T00:30:00.000Z", ...patch
});

// 2023-12 ~ 2026-11(지난달까지 36개월) · 10~1월이 많이 찾는 고구마 모양 · 최근 12개월은 10% 더 많이
const SEASON: Record<number, number> = { 1: 90, 2: 60, 3: 50, 4: 35, 5: 30, 6: 28, 7: 30, 8: 40, 9: 60, 10: 85, 11: 100, 12: 95 };
const trend = Array.from({ length: 36 }, (_, index) => {
  const date = new Date(Date.UTC(2023, 11 + index, 1));
  const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  return { month, ratio: SEASON[date.getUTCMonth() + 1] * (index >= 24 ? 1.1 : 1) };
});
const related = Array.from({ length: 14 }, (_, index) => ({ keyword: index === 0 ? "꿀고구마" : `고구마${index}`, pc: 100 * (index + 1), mobile: 900 * (index + 1), total: 1000 * (index + 1), compIdx: index % 2 ? "중간" : "높음" }));
function analysis(keyword: string, patch: Partial<KeywordAnalysisView> = {}): KeywordAnalysisView {
  return {
    keyword,
    key: keyword.replace(/\s+/g, ""),
    fetchedAt: "2026-12-19T02:10:00.000Z",
    sources: { searchAd: { status: "ok" }, trend: { status: "ok" }, shopping: { status: "ok" }, shop: { status: "ok" }, content: { status: "ok" } },
    volume: { pc: 14300, mobile: 65300, total: 79600 },
    ads: { compIdx: "높음", pcClicks: 120.5, mobileClicks: 840.2, pcCtr: 0.39, mobileCtr: 0.6, depth: 15 },
    trend,
    clicks: trend.slice(-12).map((point) => ({ month: point.month, ratio: Math.round(point.ratio * 0.9) })),
    gender: { female: 62.4, male: 37.6 },
    ages: [{ group: "10", share: 3 }, { group: "20", share: 18 }, { group: "30", share: 29.5 }, { group: "40", share: 27 }, { group: "50", share: 15.5 }, { group: "60", share: 7 }],
    shop: {
      total: 526753,
      prices: { min: 5900, max: 49900, avg: 18760, median: 16900, count: 40 },
      categories: [{ name: "고구마", count: 31 }],
      items: [{ title: "해남 꿀고구마 5kg", price: 15900, mall: "해남농원", image: null, link: "https://smartstore.naver.com/example", category: "고구마" }]
    },
    content: { blog: 120000, cafe: 45000 },
    related,
    cached: false,
    usage: { used: 3, limit: 50 },
    products: [{ id: "p1", name: "[본] 해남 꿀고구마 5kg", imageUrl: null, categoryName: "🥕 농산", isSoldOut: false, generalPrice: 23500, aPrice: 21000 }],
    pricesLocked: false,
    ...patch
  };
}

const adminMember = (patch: Partial<SellerAdminMember>): SellerAdminMember => ({
  id: "m1", provider: "kakao", nickname: "해남농부", name: "김셀러", email: "seller@example.com", phone: "010-1234-5678", gender: "female", ageRange: "30~39",
  status: "active", consented: true, marketingAgreed: true, marketingAgreedAt: "2026-12-18T01:00:00.000Z", channelRelation: "ADDED", memo: null,
  loginCount: 3, lastLoginAt: "2026-12-19T01:00:00.000Z", keywordCount: 12, lastKeywordAt: "2026-12-19T01:05:00.000Z", createdAt: "2026-12-18T00:30:00.000Z", ...patch
});
const listView = (patch: Partial<SellerAdminListView> = {}): SellerAdminListView => ({
  ready: true,
  members: [
    adminMember({}),
    adminMember({ id: "m2", nickname: "새셀러", name: null, email: null, phone: null, gender: null, ageRange: null, consented: false, marketingAgreed: false, marketingAgreedAt: null, channelRelation: null, loginCount: 1, keywordCount: 0 }),
    adminMember({ id: "m3", nickname: "막힌셀러", status: "blocked", marketingAgreed: false, marketingAgreedAt: null, memo: "주문 사칭 문의" })
  ],
  total: 3,
  page: 1,
  size: 20,
  counts: { all: 3, active: 2, blocked: 1, withdrawn: 0, marketing: 1, today: 1, pending: 1 },
  gate: { prices: false, keyword: true, encyclopedia: true, partner: true },
  kakao: { ready: true, missing: [], redirectUri: "https://doogofood.site/api/seller-auth/kakao/callback", channel: false, adminKey: false },
  popular: [{ keyword: "고구마", count: 9 }, { keyword: "샤인머스캣", count: 4 }],
  ...patch
});

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T03:00:00.000Z"));
  calls = [];
  meFails = false;
  partnerAnswer = () => ok({ request: { id: "r1", emailStatus: "sent" } });
  status = baseStatus();
  analyze = (keyword) => ok(analysis(keyword));
  adminList = listView();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (url.includes("/seller-auth/me")) return meFails ? new Response("{}", { status: 502 }) : ok(status);
    if (url.includes("/catalog/partner") && method === "POST") return partnerAnswer();
    if (url.includes("/keyword/analyze")) return analyze(decodeURIComponent(new URL(url, "http://local").searchParams.get("q") ?? ""));
    if (url.includes("/keyword/popular")) return ok({ keywords: [{ keyword: "고구마", count: 9 }, { keyword: "귤", count: 7 }, { keyword: "딸기", count: 5 }], days: 7 });
    if (url.includes("/seller-auth/consent")) return ok({ ok: true });
    if (url.includes("/seller-auth/admin/members/") && method === "PUT") {
      const id = decodeURIComponent(url.split("/seller-auth/admin/members/")[1]);
      const current = adminList.members.find((member) => member.id === id)!;
      const next = { ...current, ...(body.status ? { status: body.status } : {}), ...("memo" in body ? { memo: body.memo } : {}) };
      adminList = { ...adminList, members: adminList.members.map((member) => (member.id === id ? next : member)) };
      return ok({ member: next });
    }
    if (url.includes("/seller-auth/admin/members")) return ok(adminList);
    if (url.includes("/seller-auth/admin/settings") && method === "PUT") {
      adminList = { ...adminList, gate: { ...adminList.gate, ...body } };
      return ok({ gate: adminList.gate });
    }
    if (url.includes("/seller-auth/admin/export")) {
      return new Response(new Blob(["xlsx"]), { status: 200, headers: { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("두고푸드_마케팅수신동의_셀러회원_2026-12-19.xlsx")}` } });
    }
    return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

async function renderKeyword(path: string) {
  const { KeywordAnalysisPage } = await import("@/pages/catalog/KeywordAnalysis");
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/keyword" element={<><KeywordAnalysisPage /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
}
const analyzeCalls = () => calls.filter((call) => call.url.includes("/keyword/analyze"));

describe("키워드 분석 화면(/keyword)", () => {
  it("로그인 전: 분석을 부르지 않고 잠금 칸 · 카카오 버튼 → 로그인 창(키워드 분석 안내)", async () => {
    await renderKeyword("/keyword?q=고구마");
    expect(await screen.findByRole("heading", { name: "‘고구마’ 분석은 로그인 후 볼 수 있어요" })).toBeTruthy();
    expect(analyzeCalls()).toHaveLength(0);
    const locked = document.querySelector(".kw-locked") as HTMLElement;
    fireEvent.click(within(locked).getByRole("button", { name: /카카오로 1초 회원가입·로그인/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("키워드 분석은 로그인한 셀러만 쓸 수 있어요.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: /카카오로 1초 회원가입·로그인/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("가입 마무리 전 회원: 잠금 칸 '가입 마무리하기' → 가입 마무리(동의) 창", async () => {
    status = baseStatus({ member: memberOf({ consented: false }) });
    await renderKeyword("/keyword");
    expect(await screen.findByRole("heading", { name: "가입 마무리만 하면 바로 분석해 드려요" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /가입 마무리하기/ }));
    expect(await screen.findByRole("heading", { name: "가입을 마무리해 주세요" })).toBeTruthy();
  });

  it("회원: 숫자 카드 · 언제 팔까(시즌 띠) · 곡선 그래프 · 성별·연령 · 경쟁 · 가격 · 연관 키워드 · 두고푸드 상품", async () => {
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    await renderKeyword("/keyword?q=고구마");
    expect(await screen.findByRole("heading", { level: 2, name: "‘고구마’" })).toBeTruthy();
    expect(analyzeCalls()).toHaveLength(1);
    expect(analyzeCalls()[0].url).toContain(`q=${encodeURIComponent("고구마")}`);
    const stats = document.querySelector(".kw-stats") as HTMLElement;
    expect(within(stats).getByText(/79,600/)).toBeTruthy();
    expect(stats.textContent).toContain("PC 14,300 · 모바일 65,300");
    expect(stats.textContent).toContain("53만");
    expect(stats.textContent).toContain("경쟁강도 6.62");
    expect(stats.textContent).toContain("지금(12월)은성수기");
    expect(stats.textContent).toContain("많이 찾는 달 10~1월");
    expect(stats.textContent).toContain("+10%");
    expect(stats.textContent).toContain("클릭률 PC 0.39% · 모바일 0.6%");
    // 언제 팔까: 12칸 · 준비 시작 9월 · 지금 12월
    expect(document.querySelectorAll(".kw-season-cell")).toHaveLength(12);
    expect(document.querySelector(".kw-season-cell.is-start")?.getAttribute("aria-label")).toContain("9월");
    expect(document.querySelector(".kw-season-cell.is-now")?.getAttribute("aria-label")).toContain("12월");
    expect(screen.getByText(/부터 상세페이지·광고를 미리 준비하면 좋아요/).textContent).toContain("9월");
    // 곡선 그래프(막대 아님): 1년 → 3년 눈금
    expect(document.querySelectorAll(".kw-line.is-search").length).toBe(1);
    expect(document.querySelector(".kw-line.is-search")?.getAttribute("d")).toMatch(/^M[\d.]+,[\d.]+C/);
    fireEvent.click(screen.getByRole("tab", { name: "3년" }));
    expect([...document.querySelectorAll(".kw-tick")].map((node) => node.textContent)).toContain("26.11");
    // 검색·쇼핑 클릭 비교: 같은 눈금 두 줄(쇼핑 클릭은 점선) + 범례
    fireEvent.click(screen.getByRole("tab", { name: "검색·쇼핑 클릭 비교" }));
    expect(screen.getByText("네이버 쇼핑 클릭(식품)")).toBeTruthy();
    expect(document.querySelector(".kw-line.is-click.is-dashed")).toBeTruthy();
    // 표로 보기(접근성)
    expect(document.querySelector(".kw-table table")).toBeTruthy();
    // 누가 찾나요
    expect(screen.getByRole("img", { name: /성별 나눔: 여성 62.4%, 남성 37.6%/ })).toBeTruthy();
    expect(document.querySelector(".kw-ages li.is-top .kw-age-label")?.textContent).toBe("30대");
    // 경쟁 · 가격 · 연관 키워드
    expect(document.querySelector(".kw-compete")?.textContent).toContain("상품 526,753개 ÷ 검색 79,600회");
    expect(document.querySelector(".kw-prices")?.textContent).toContain("18,760원");
    expect(document.querySelectorAll(".kw-related tbody tr")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "연관 키워드 14개 모두 보기" }));
    expect(document.querySelectorAll(".kw-related tbody tr")).toHaveLength(14);
    // 두고푸드 상품(가격 보임)
    const products = document.querySelector(".kw-products") as HTMLElement;
    expect(products.textContent).toContain("일반공급가 23,500원");
    expect(within(products).getByRole("link").getAttribute("href")).toBe(`/?q=${encodeURIComponent("[본] 해남 꿀고구마 5kg")}`);
  });

  it("연관 키워드를 누르면 그 키워드로 다시 분석 · 주소 ?q= 도 바뀜", async () => {
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    await renderKeyword("/keyword?q=고구마");
    await screen.findByRole("heading", { level: 2, name: "‘고구마’" });
    fireEvent.click(screen.getByRole("button", { name: /^꿀고구마/ }));
    expect(await screen.findByRole("heading", { level: 2, name: "‘꿀고구마’" })).toBeTruthy();
    expect(lastLocation).toBe(`/keyword?q=${encodeURIComponent("꿀고구마")}`);
    expect(analyzeCalls().at(-1)?.url).toContain(`q=${encodeURIComponent("꿀고구마")}`);
  });

  it("가격 잠금이면 상품 가격 대신 '공급가는 로그인 후' · 빠진 자료는 이유 · 검색창으로 새 검색", async () => {
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    analyze = (keyword) => ok(analysis(keyword, {
      pricesLocked: true,
      products: [{ id: "p1", name: "[본] 해남 꿀고구마 5kg", imageUrl: null, categoryName: "🥕 농산", isSoldOut: true, generalPrice: null, aPrice: null }],
      sources: { searchAd: { status: "missing" }, trend: { status: "ok" }, shopping: { status: "failed", message: "네이버 쇼핑인사이트가 요청을 받지 않았어요." }, shop: { status: "ok" }, content: { status: "ok" } },
      volume: null,
      ads: null,
      gender: null,
      ages: null
    }));
    await renderKeyword("/keyword?q=고구마");
    await screen.findByRole("heading", { level: 2, name: "‘고구마’" });
    expect(document.querySelector(".kw-products")?.textContent).toContain("공급가는 로그인 후");
    expect(document.querySelector(".kw-products")?.textContent).toContain("품절");
    const notes = document.querySelector(".kw-source-notes") as HTMLElement;
    expect(notes.textContent).toContain("키가 아직 없어 이 자료는 빠졌어요.");
    expect(notes.textContent).toContain("네이버 쇼핑인사이트가 요청을 받지 않았어요.");
    expect(screen.getByText("성별·연령 자료를 받지 못했어요.")).toBeTruthy();
    const input = screen.getByRole("searchbox", { name: "분석할 검색어" });
    fireEvent.change(input, { target: { value: "  샤인 머스캣 " } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(new URLSearchParams(lastLocation.split("?")[1] ?? "").get("q")).toBe("샤인 머스캣"));
    expect(await screen.findByRole("heading", { level: 2, name: "‘샤인 머스캣’" })).toBeTruthy();
  });

  it("오늘 한도를 다 쓰면(429) 안내 · 다시 시도 버튼 없음", async () => {
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    analyze = () => fail(429, "DAILY_LIMIT", "오늘은 검색어 50개까지 분석할 수 있어요. 내일 다시 써 주세요.");
    await renderKeyword("/keyword?q=고구마");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("오늘 분석 횟수를 다 썼어요");
    expect(alert.textContent).toContain("50개까지");
    expect(within(alert).queryByRole("button")).toBeNull();
  });

  it("검색어 없이 열면: 볼 수 있는 것 안내 + 최근 7일 많이 본 키워드 칩(누르면 분석)", async () => {
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    await renderKeyword("/keyword");
    expect(await screen.findByText("검색량 추이(곡선)")).toBeTruthy();
    const chip = await screen.findByRole("button", { name: "귤" });
    expect(screen.getByText(/최근 7일 셀러들이 많이 본 키워드/)).toBeTruthy();
    fireEvent.click(chip);
    expect(await screen.findByRole("heading", { level: 2, name: "‘귤’" })).toBeTruthy();
  });
});

describe("카카오 1초 회원가입(공개 화면)", () => {
  async function renderShell(element: React.ReactElement) {
    const auth = await import("@/components/seller/SellerAuth");
    return { auth, ...render(<MemoryRouter><auth.SellerAuthHost />{element}</MemoryRouter>) };
  }

  it("위 줄 칩: 로그인 전 '로그인'(카카오 키가 없어도 늘 보임) · 관리자 계정이면 숨김", async () => {
    const auth = await import("@/components/seller/SellerAuth");
    const { unmount } = render(<MemoryRouter><auth.SellerHeaderChip /></MemoryRouter>);
    expect(await screen.findByRole("button", { name: /로그인/ })).toBeTruthy();
    unmount();
    const session = await import("@/lib/seller-session");
    act(() => session.setSellerStatusForTest(baseStatus({ kakaoReady: false })));
    const second = render(<MemoryRouter><auth.SellerHeaderChip /></MemoryRouter>);
    expect(within(second.container).getByRole("button", { name: "카카오로 로그인" }).textContent).toContain("로그인");
    act(() => session.setSellerStatusForTest(baseStatus({ staff: "admin", canUseKeyword: true })));
    expect(second.container.textContent).toBe("");
  });

  it("카카오 키가 없으면 로그인 창 버튼이 '준비 중'으로 막혀요", async () => {
    status = baseStatus({ kakaoReady: false });
    const { auth } = await renderShell(<span />);
    const session = await import("@/lib/seller-session");
    await waitFor(() => expect(calls.some((call) => call.url.includes("/seller-auth/me"))).toBe(true));
    act(() => session.openSellerLogin("price"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("공급가는 로그인한 셀러에게만 보여 드려요.")).toBeTruthy();
    const button = within(dialog).getByRole("button", { name: /카카오 로그인 준비 중이에요/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(auth).toBeTruthy();
  });

  it("가입 마무리: 필수 두 가지 전에는 버튼이 막히고 · 모두 동의 → POST /seller-auth/consent(마케팅 포함) · 새로 열 때 알림 기억", async () => {
    status = baseStatus({ member: memberOf({ consented: false, nickname: "새셀러" }) });
    const reload = vi.fn();
    await renderShell(<span />);
    const session = await import("@/lib/seller-session");
    session.setSellerReloadForTest(reload);
    await waitFor(() => expect(calls.some((call) => call.url.includes("/seller-auth/me"))).toBe(true));
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("새셀러")).toBeTruthy();
    const submit = within(dialog).getByRole("button", { name: "[필수] 두 가지에 동의해 주세요" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /모두 동의합니다/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "동의하고 시작하기" }));
    await waitFor(() => expect(calls.find((call) => call.url.includes("/seller-auth/consent"))?.body).toEqual({ terms: true, privacy: true, marketing: true }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(window.sessionStorage.getItem("doogo:seller-note")).toBe("consented");
  });

  it("가격 잠금 칸: '공급가는 로그인 후 보여요' · 가격 보기 → 로그인 창", async () => {
    const { auth } = await renderShell(<span />);
    await waitFor(() => expect(calls.some((call) => call.url.includes("/seller-auth/me"))).toBe(true));
    render(<auth.PriceLockedBlock />);
    expect(screen.getByText("공급가는 로그인 후 보여요")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /가격 보기/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("공급가는 로그인한 셀러에게만 보여 드려요.")).toBeTruthy();
  });
});

describe("관리자 '셀러 회원'(/admin/members)", () => {
  async function renderAdmin() {
    const { SellerMembersAdmin } = await import("@/pages/admin/SellerMembersAdmin");
    return render(<MemoryRouter><SellerMembersAdmin /></MemoryRouter>);
  }
  const memberRow = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

  it("숫자 카드 · 회원 줄(상태·마케팅·채널·연락처·연령) · 카카오 연결 · 많이 본 키워드", async () => {
    await renderAdmin();
    expect(await screen.findByText("해남농부")).toBeTruthy();
    const cards = document.querySelector(".smb-cards") as HTMLElement;
    expect(cards.textContent).toContain("이용 중 회원2명");
    expect(cards.textContent).toContain("마케팅 수신 동의1명");
    expect(cards.textContent).toContain("가입 마무리 전1명");
    const first = memberRow("해남농부");
    expect(first.textContent).toContain("010-1234-5678");
    expect(first.textContent).toContain("여성 · 30대");
    expect(first.textContent).toContain("채널 친구");
    expect(first.textContent).toContain("키워드 분석 12회");
    expect(memberRow("새셀러").textContent).toContain("가입 마무리 전");
    expect(memberRow("막힌셀러").textContent).toContain("주문 사칭 문의");
    expect(screen.getByText("https://doogofood.site/api/seller-auth/kakao/callback")).toBeTruthy();
    expect(document.querySelector(".smb-state")?.textContent).toContain("연결됨");
    expect(screen.getByRole("link", { name: "고구마" }).getAttribute("href")).toBe(`/keyword?q=${encodeURIComponent("고구마")}`);
    expect(calls[0].url).toContain("filter=all");
  });

  it("이용 막기(확인) → PUT {status:'blocked'} · 이용 풀기 → {status:'active'} · 메모 저장 → {memo}", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    await renderAdmin();
    await screen.findByText("해남농부");
    fireEvent.click(within(memberRow("해남농부")).getByRole("button", { name: /이용 막기/ }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.includes("/admin/members/m1"))?.body).toEqual({ status: "blocked" }));
    await waitFor(() => expect(within(memberRow("해남농부")).getByRole("button", { name: /이용 풀기/ })).toBeTruthy());
    fireEvent.click(within(memberRow("막힌셀러")).getByRole("button", { name: /이용 풀기/ }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.includes("/admin/members/m3"))?.body).toEqual({ status: "active" }));
    fireEvent.click(within(memberRow("새셀러")).getByRole("button", { name: /메모/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "새셀러 메모" }), { target: { value: " 과일 위주 " } });
    fireEvent.click(screen.getByRole("button", { name: "메모 저장" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.includes("/admin/members/m2"))?.body).toEqual({ memo: "과일 위주" }));
    await waitFor(() => expect(memberRow("새셀러").textContent).toContain("과일 위주"));
  });

  it("가격 잠금 스위치(확인) → PUT /seller-auth/admin/settings {prices:true} · 키워드 잠금 끄기 → {keyword:false}", async () => {
    const confirm = vi.fn<(message?: string) => boolean>(() => true);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    await screen.findByText("해남농부");
    const prices = screen.getByRole("switch", { name: /가격은 로그인한 셀러만/ }) as HTMLInputElement;
    expect(prices.checked).toBe(false);
    fireEvent.click(prices);
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("가격을 로그인한 셀러에게만");
    await waitFor(() => expect(calls.find((call) => call.url.includes("/admin/settings"))?.body).toEqual({ prices: true }));
    await waitFor(() => expect((screen.getByRole("switch", { name: /가격은 로그인한 셀러만/ }) as HTMLInputElement).checked).toBe(true));
    fireEvent.click(screen.getByRole("switch", { name: /키워드 분석은 로그인한 셀러만/ }));
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ keyword: false }));
  });

  it("카카오 키가 없으면: 넣을 환경 변수 이름 · '키를 넣으면 바로 잠겨요' 안내 · 잠금은 묻지 않고 켜 둠", async () => {
    adminList = listView({ kakao: { ready: false, missing: ["KAKAO_REST_API_KEY", "KAKAO_CLIENT_SECRET"], redirectUri: "https://doogofood.site/api/seller-auth/kakao/callback", channel: false, adminKey: false } });
    const confirm = vi.fn<(message?: string) => boolean>(() => false);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    await screen.findByText("해남농부");
    expect(document.querySelector(".smb-missing")?.textContent).toContain("KAKAO_REST_API_KEY");
    expect(document.querySelector(".smb-state")?.textContent).toContain("키가 없어요");
    expect(document.querySelector(".smb-gate-wait")?.textContent).toContain("카카오 키");
    fireEvent.click(screen.getByRole("switch", { name: /가격은 로그인한 셀러만/ }));
    await waitFor(() => expect(calls.find((call) => call.url.includes("/admin/settings"))?.body).toEqual({ prices: true }));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("백과사전·입점 신청 잠금 스위치(기본 켜짐) → 끄면 {encyclopedia:false}·{partner:false} · 켤 때 백과사전은 확인", async () => {
    const confirm = vi.fn<(message?: string) => boolean>(() => true);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    await screen.findByText("해남농부");
    const encyclopedia = screen.getByRole("switch", { name: /백과사전은 로그인한 셀러만/ }) as HTMLInputElement;
    const partner = screen.getByRole("switch", { name: /입점 신청은 카카오 회원가입 뒤에/ }) as HTMLInputElement;
    expect(encyclopedia.checked).toBe(true);
    expect(partner.checked).toBe(true);
    fireEvent.click(encyclopedia);
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ encyclopedia: false }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect((screen.getByRole("switch", { name: /백과사전은 로그인한 셀러만/ }) as HTMLInputElement).checked).toBe(false));
    fireEvent.click(screen.getByRole("switch", { name: /백과사전은 로그인한 셀러만/ }));
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("백과사전을 로그인한 셀러에게만");
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ encyclopedia: true }));
    fireEvent.click(screen.getByRole("switch", { name: /입점 신청은 카카오 회원가입 뒤에/ }));
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ partner: false }));
  });

  it("탭·찾기 → filter·q로 다시 부름 · 마케팅 동의 엑셀은 서버 파일 이름으로 받음", async () => {
    const createObjectURL = vi.fn(() => "blob:members");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    let downloaded = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloaded = this.download; });
    await renderAdmin();
    await screen.findByText("해남농부");
    fireEvent.click(screen.getByRole("tab", { name: /마케팅 동의/ }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain("filter=marketing"));
    const search = screen.getByRole("searchbox", { name: "회원 찾기" });
    fireEvent.change(search, { target: { value: "해남" } });
    fireEvent.submit(search.closest("form")!);
    await waitFor(() => expect(calls.at(-1)?.url).toContain(`q=${encodeURIComponent("해남")}`));
    fireEvent.click(screen.getByRole("button", { name: /마케팅 동의 회원 엑셀/ }));
    await waitFor(() => expect(downloaded).toBe("두고푸드_마케팅수신동의_셀러회원_2026-12-19.xlsx"));
    expect(calls.some((call) => call.url.includes("/seller-auth/admin/export"))).toBe(true);
  });

  it("표가 아직 없으면(운영 배포 전) 안내 · 엑셀 버튼 막힘", async () => {
    adminList = listView({ ready: false, members: [], total: 0, counts: { all: 0, active: 0, blocked: 0, withdrawn: 0, marketing: 0, today: 0, pending: 0 }, popular: [] });
    await renderAdmin();
    expect(await screen.findByText(/셀러 회원 표가 아직 없어요/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /마케팅 동의 회원 엑셀/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("운영 배포 뒤 가입한 회원이 여기에 보여요.")).toBeTruthy();
  });
});

describe("곡선 그래프 세로 눈금(chartTicks)", () => {
  it("지수 100은 0·30·60·90·120 · 검색수는 딱 떨어지는 눈금 · 아주 작은 수는 정수 눈금", async () => {
    const { chartTicks } = await import("@/pages/catalog/keyword-charts");
    expect(chartTicks(100)).toEqual({ max: 120, ticks: [0, 30, 60, 90, 120] });
    expect(chartTicks(250_000).ticks).toEqual([0, 70_000, 140_000, 210_000, 280_000]);
    expect(chartTicks(9).ticks).toEqual([0, 3, 6, 9, 12]);
    expect(chartTicks(0).ticks).toEqual([0, 1, 2, 3, 4]);
    for (let value = 1; value < 3_000_000; value = Math.ceil(value * 1.07) + 1) {
      const { max, ticks } = chartTicks(value);
      // 값이 맨 위 눈금 안에 들어가고(8% 여유) 너무 비지 않게(맨 위가 값의 1.5배 이하 · 40 아래 작은 수는 4의 배수라 +4까지)
      expect(max).toBeGreaterThanOrEqual(value * 1.08 - 1e-6);
      expect(max).toBeLessThanOrEqual(value < 40 ? value * 1.5 + 4 : value * 1.5);
      for (const tick of ticks) expect(Number.isInteger(tick)).toBe(true);
    }
  });
});
