// 키워드 분석(/keyword) · 셀러 로그인·회원가입(2026-12-19 카카오 → 2026-12-20 아이디·비밀번호 회원가입 → 같은 날 두 번째 요청: 로그인 창 =
// 맨 위 카카오 1초 로그인 / 회원가입 · 아이디 로그인이 바로 · 아래 '회원가입하기' — 위 줄 칩·(카카오) 가입 마무리·내 정보·가격 잠금 칸·더보기 회원 칸)
// · 관리자 '셀러 회원'(비밀번호 초기화 창 → 임시 비밀번호 + 가입한 이메일로 보내기 · CS 안내 문구 · 첫 로그인 새 비밀번호 창).
// 서버는 가짜 fetch로 흉내 냅니다(네이버·카카오에 실제로 묻지 않음).
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { KeywordAnalysisView, SellerAdminListView, SellerAdminMember, SellerStatusView } from "@repo/shared/keyword-analysis";
import type { SellerTempMailStatus } from "@repo/shared/seller-account";

type Call = { method: string; url: string; body?: unknown };
let calls: Call[] = [];
let status: SellerStatusView;
let analyze: (keyword: string) => Response;
let adminList: SellerAdminListView;
let meFails = false;
let partnerAnswer: () => Response;
let tempAnswer: () => Response;
let signupAnswer: () => Response;
let loginAnswer: (body: { username: string; password: string }) => Response;
let passwordAnswer: (body: Record<string, unknown>) => Response;
let takenIds: string[] = [];

const ok = (data: unknown, code = 200) => new Response(JSON.stringify({ ok: true, data }), { status: code, headers: { "Content-Type": "application/json" } });
const fail = (code: number, errorCode: string, message: string, field?: string) => new Response(JSON.stringify({ ok: false, error: { code: errorCode, message, ...(field ? { field } : {}) } }), { status: code, headers: { "Content-Type": "application/json" } });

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
type Me = NonNullable<SellerStatusView["member"]>;
// 아이디·비밀번호로 가입한 회원(2026-12-20부터 기본)
const memberOf = (patch: Partial<Me> = {}): Me => ({
  id: "m-1", provider: "local", username: "haetsal01", name: "김햇살", nickname: null, email: "sun@example.com", phone: "010-2222-3333", profileImage: null,
  tempPassword: false, consented: true, marketingAgreed: false, channelRelation: null, createdAt: "2026-12-18T00:30:00.000Z", ...patch
});
// 카카오로 가입한 회원(키가 있을 때만 — 동의 전이면 '가입 마무리')
const kakaoMemberOf = (patch: Partial<Me> = {}): Me => memberOf({ provider: "kakao", username: null, name: null, nickname: "해남농부", email: null, phone: null, ...patch });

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
  id: "m1", provider: "kakao", username: null, nickname: "해남농부", name: "김셀러", email: "seller@example.com", phone: "010-1234-5678", gender: "female", ageRange: "30~39",
  status: "active", consented: true, marketingAgreed: true, marketingAgreedAt: "2026-12-18T01:00:00.000Z", channelRelation: "ADDED", memo: null,
  loginCount: 3, lastLoginAt: "2026-12-19T01:00:00.000Z", keywordCount: 12, lastKeywordAt: "2026-12-19T01:05:00.000Z", createdAt: "2026-12-18T00:30:00.000Z", ...patch
});
const listView = (patch: Partial<SellerAdminListView> = {}): SellerAdminListView => ({
  ready: true,
  members: [
    adminMember({}),
    adminMember({ id: "m2", nickname: "새셀러", name: null, email: null, phone: null, gender: null, ageRange: null, consented: false, marketingAgreed: false, marketingAgreedAt: null, channelRelation: null, loginCount: 1, keywordCount: 0 }),
    adminMember({ id: "m3", nickname: "막힌셀러", name: null, status: "blocked", marketingAgreed: false, marketingAgreedAt: null, memo: "주문 사칭 문의" }),
    adminMember({ id: "m4", provider: "local", username: "haetsal01", nickname: null, name: "김햇살", email: "sun@example.com", phone: "010-2222-3333", gender: null, ageRange: null, marketingAgreed: false, marketingAgreedAt: null, channelRelation: null, loginCount: 2, keywordCount: 4 })
  ],
  total: 4,
  page: 1,
  size: 20,
  counts: { all: 4, active: 3, blocked: 1, withdrawn: 0, marketing: 1, today: 1, pending: 1, kakao: 2, channel: 1, channelKnown: 1 },
  gate: { prices: false, keyword: true, encyclopedia: true, partner: true, picks: true },
  kakao: { ready: true, missing: [], redirectUri: "https://doogofood.site/api/seller-auth/kakao/callback", channel: false, channelId: null, adminKey: false, webhookUrl: "https://doogofood.site/api/seller-auth/kakao/channel-webhook", webhook: null, unlinkWebhookUrl: "https://doogofood.site/api/seller-auth/kakao/unlink-webhook", unlinkWebhook: null },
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
  tempAnswer = () => ok({ password: "kmnpqr2345", username: "haetsal01", mail: { status: "sent", email: "sun@example.com" } });
  signupAnswer = () => ok({ member: memberOf() });
  loginAnswer = (body) => (body.password === "sun2026!!" ? ok({ member: memberOf(), temp: false })
    : body.password === "kmnpqr2345" ? ok({ member: memberOf({ tempPassword: true }), temp: true })
      : fail(401, "INVALID_LOGIN", "아이디 또는 비밀번호가 맞지 않아요."));
  passwordAnswer = () => ok({ changed: true });
  takenIds = ["taken01"];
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
    if (url.includes("/seller-auth/check-id")) {
      const id = new URL(url, "http://local").searchParams.get("u") ?? "";
      return ok(takenIds.includes(id) ? { username: id, available: false, message: "이미 쓰는 아이디예요. 다른 아이디로 해 주세요." } : { username: id, available: true, message: "쓸 수 있는 아이디예요." });
    }
    if (url.includes("/seller-auth/signup") && method === "POST") return signupAnswer();
    if (url.includes("/seller-auth/login") && method === "POST") return loginAnswer(body);
    if (url.includes("/seller-auth/password") && method === "PUT") return passwordAnswer(body);
    if (url.includes("/seller-auth/logout") && method === "POST") return ok({ ok: true });
    if (url.includes("/temp-password") && method === "POST") {
      // 서버처럼: 초기화가 되면 그 회원은 '임시 비밀번호 · 변경 전'(목록을 다시 읽어도)
      const answer = tempAnswer();
      const id = decodeURIComponent(url.split("/seller-auth/admin/members/")[1].split("/")[0]);
      if (answer.ok) adminList = { ...adminList, members: adminList.members.map((member) => (member.id === id ? { ...member, tempPassword: true } : member)) };
      return answer;
    }
    if (url.includes("/seller-auth/admin/channel-refresh") && method === "POST") {
      return ok({ members: 2, checked: 2, added: 2, blocked: 0, none: 0, changed: 1, unknown: 0, checkedAt: "2026-12-19T03:00:00.000Z" });
    }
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
  it("로그인 전: 분석을 부르지 않고 잠금 칸 · '로그인 / 회원가입' → 로그인 창(카카오 1초 맨 위 · 아이디 로그인) · '회원가입하기' → 회원가입 화면", async () => {
    await renderKeyword("/keyword?q=고구마");
    expect(await screen.findByRole("heading", { name: "‘고구마’ 분석은 로그인 후 볼 수 있어요" })).toBeTruthy();
    expect(analyzeCalls()).toHaveLength(0);
    const locked = document.querySelector(".kw-locked") as HTMLElement;
    expect(locked.querySelector(".kakao-symbol")).toBeNull();
    fireEvent.click(within(locked).getByRole("button", { name: /로그인 \/ 회원가입/ }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(within(dialog).getByText("키워드 분석은 회원만 쓸 수 있어요.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /카카오 1초 로그인 \/ 회원가입/ })).toBeTruthy();
    expect(within(dialog).getByLabelText("아이디")).toBeTruthy();
    expect(within(dialog).queryByLabelText("휴대폰 번호")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(locked).getByRole("button", { name: "회원가입하기" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
    expect(within(dialog).getByLabelText("휴대폰 번호")).toBeTruthy();
  });

  it("회원 표가 아직 없으면(운영 배포 전) 잠금 칸 버튼이 '회원가입 준비 중'으로 막혀요", async () => {
    status = baseStatus({ signupReady: false, kakaoReady: false });
    await renderKeyword("/keyword");
    const button = await screen.findByRole("button", { name: /회원가입 준비 중이에요/ }) as HTMLButtonElement;
    expect(screen.queryByRole("button", { name: "회원가입하기" })).toBeNull();
    expect(button.disabled).toBe(true);
  });

  it("가입 마무리 전 회원(카카오): 잠금 칸 '가입 마무리하기' → 가입 마무리(동의) 창", async () => {
    status = baseStatus({ member: kakaoMemberOf({ consented: false }) });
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

describe("로그인 · 회원가입 창(공개 화면)", () => {
  async function renderShell(element: React.ReactElement = <span />) {
    const auth = await import("@/components/seller/SellerAuth");
    const session = await import("@/lib/seller-session");
    const reload = vi.fn();
    session.setSellerReloadForTest(reload);
    const view = render(<MemoryRouter><auth.SellerAuthHost />{element}</MemoryRouter>);
    await waitFor(() => expect(session.sellerStatusNow()).not.toBeNull());
    return { auth, session, reload, ...view };
  }
  async function openSheet(session: typeof import("@/lib/seller-session"), reason: Parameters<typeof session.openSellerLogin>[0] = "menu", tab?: "join" | "login") {
    act(() => session.openSellerLogin(reason, tab));
    return screen.findByRole("dialog");
  }
  const field = (dialog: HTMLElement, label: string) => within(dialog).getByLabelText(label) as HTMLInputElement;
  const type = (dialog: HTMLElement, label: string, value: string) => fireEvent.change(field(dialog, label), { target: { value } });
  function fillJoin(dialog: HTMLElement, patch: Partial<Record<"아이디" | "비밀번호" | "비밀번호 확인" | "성함" | "휴대폰 번호" | "이메일", string>> = {}) {
    const values = { 아이디: "haetsal01", 비밀번호: "sun2026!!", "비밀번호 확인": "sun2026!!", 성함: "김햇살", "휴대폰 번호": "01022223333", 이메일: "sun@example.com", ...patch };
    for (const [label, value] of Object.entries(values)) type(dialog, label, value);
  }
  const kakaoButton = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: /카카오 1초 로그인 \/ 회원가입|카카오로 1초 회원가입/ });

  it("위 줄 칩: 로그인 전 '로그인'(카카오 그림 없음) · 회원이면 성함 · 관리자·공급사 계정도 손님과 똑같이(2026-12-20)", async () => {
    const auth = await import("@/components/seller/SellerAuth");
    const session = await import("@/lib/seller-session");
    const { container } = render(<MemoryRouter><auth.SellerHeaderChip /></MemoryRouter>);
    const chip = await screen.findByRole("button", { name: "로그인 · 회원가입" });
    expect(chip.textContent).toContain("로그인");
    expect(container.querySelector(".kakao-symbol")).toBeNull();
    act(() => session.setSellerStatusForTest(baseStatus({ kakaoReady: false })));
    expect(within(container).getByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
    act(() => session.setSellerStatusForTest(baseStatus({ member: memberOf(), canUseKeyword: true })));
    expect(within(container).getByRole("button", { name: "김햇살 내 정보" })).toBeTruthy();
    // 관리자·공급사 계정으로 볼 때도 '로그인'이 보이고(눌러서 로그인·회원가입 창), 셀러 회원으로도 로그인했으면 성함
    act(() => session.setSellerStatusForTest(baseStatus({ staff: "admin", canUseKeyword: true, canSeePrices: true, canReadEncyclopedia: true, canApplyPartner: true })));
    expect(within(container).getByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
    act(() => session.setSellerStatusForTest(baseStatus({ staff: "supplier", canUseKeyword: true, canSeePrices: true, canReadEncyclopedia: true, canApplyPartner: true })));
    expect(within(container).getByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
    act(() => session.setSellerStatusForTest(baseStatus({ staff: "admin", member: memberOf(), canUseKeyword: true })));
    expect(within(container).getByRole("button", { name: "김햇살 내 정보" })).toBeTruthy();
  });

  it("로그인 창(KeepGrow 레이아웃): 로고 · 로그인 · 카카오 1초 로그인 / 회원가입 · 가입 혜택 · 또는 · 기존 회원 아이디 로그인 · 회원가입하기 — 탭 없음", async () => {
    const { session } = await renderShell();
    const dialog = await openSheet(session);
    expect(within(dialog).getByRole("img", { name: "두고푸드" })).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(dialog.textContent).toContain("아이디와 비밀번호 입력하기 귀찮으시죠?");
    expect(within(dialog).queryAllByRole("tab")).toHaveLength(0);
    // 위에서 아래로: 카카오 → 혜택 배너 → 기존 회원이신가요? → 아이디 → 회원가입하기
    const order = [kakaoButton(dialog), dialog.querySelector(".seller-perk-banner") as HTMLElement, within(dialog).getByText("기존 회원이신가요?"), field(dialog, "아이디"), within(dialog).getByRole("button", { name: /회원가입하기/ })];
    for (let index = 1; index < order.length; index += 1) expect(order[index - 1].compareDocumentPosition(order[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dialog.querySelector(".seller-perk-banner b")?.textContent).toBe("공급가 · 키워드 분석 · 백과사전");
    expect(within(dialog).queryByLabelText("휴대폰 번호")).toBeNull();
    expect(dialog.querySelector(".seller-reason")).toBeNull();
  });

  it("'회원가입하기' → 회원가입 화면(뒤로 · 카카오로 1초 회원가입 · 아이디 바로 확인 · 휴대폰 가운데 줄) → POST /seller-auth/signup → 아이디 기억 · 새로 열기(알림 joined)", async () => {
    const { session, reload } = await renderShell();
    const dialog = await openSheet(session);
    fireEvent.click(within(dialog).getByRole("button", { name: /회원가입하기/ }));
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /카카오로 1초 회원가입/ })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /로그인으로/ })).toBeTruthy();
    type(dialog, "아이디", "Haetsal01");
    await waitFor(() => expect(within(dialog).getByText("쓸 수 있는 아이디예요.")).toBeTruthy(), { timeout: 2000 });
    expect(calls.filter((call) => call.url.includes("/seller-auth/check-id")).at(-1)?.url).toContain("u=haetsal01");
    type(dialog, "비밀번호", "sun2026!!");
    type(dialog, "비밀번호 확인", "sun2026!!");
    expect(within(dialog).getByText("비밀번호가 같아요")).toBeTruthy();
    type(dialog, "성함", "김햇살");
    type(dialog, "휴대폰 번호", "01022223333");
    expect(field(dialog, "휴대폰 번호").value).toBe("010-2222-3333");
    type(dialog, "이메일", " sun@example.com ");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /모두 동의합니다/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "가입하고 바로 시작하기" }));
    await waitFor(() => expect(calls.find((call) => call.url.includes("/seller-auth/signup"))?.body).toEqual({
      username: "haetsal01", password: "sun2026!!", name: "김햇살", email: "sun@example.com", phone: "010-2222-3333",
      age14: true, terms: true, privacy: true, marketing: true, website: ""
    }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(window.sessionStorage.getItem("doogo:seller-note")).toBe("joined");
    expect(window.localStorage.getItem("doogo:seller-last-id")).toBe("haetsal01");
  });

  it("회원가입 화면 '로그인으로'·'이미 회원이세요? 로그인' → 로그인 화면으로 돌아옴", async () => {
    const { session } = await renderShell();
    const dialog = await openSheet(session, "menu", "join");
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /로그인으로/ }));
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /회원가입하기/ }));
    fireEvent.click(within(dialog.querySelector(".seller-join-login") as HTMLElement).getByRole("button", { name: "로그인" }));
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
  });

  it("가입 칸 검사: 빈 칸 → 첫 칸 이유(보내지 않음) · 이미 쓰는 아이디 · 비밀번호 확인 다름 · 필수 동의 · 서버가 막은 칸(이메일) 아래에", async () => {
    const { session } = await renderShell();
    const dialog = await openSheet(session, "menu", "join");
    const submit = () => fireEvent.click(within(dialog).getByRole("button", { name: "가입하고 바로 시작하기" }));
    submit();
    expect(within(dialog).getByText("아이디를 써 주세요.")).toBeTruthy();
    expect(field(dialog, "아이디").getAttribute("aria-invalid")).toBe("true");
    type(dialog, "아이디", "taken01");
    await waitFor(() => expect(within(dialog).getByText("이미 쓰는 아이디예요. 다른 아이디로 해 주세요.")).toBeTruthy(), { timeout: 2000 });
    fillJoin(dialog, { 아이디: "taken01" });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /모두 동의합니다/ }));
    submit();
    expect(within(dialog).getByText("이미 쓰는 아이디예요. 다른 아이디로 해 주세요.")).toBeTruthy();
    fillJoin(dialog, { "비밀번호 확인": "sun2026!?" });
    await waitFor(() => expect(within(dialog).getByText("쓸 수 있는 아이디예요.")).toBeTruthy(), { timeout: 2000 });
    submit();
    expect(within(dialog).getByText("비밀번호가 서로 달라요. 한 번 더 확인해 주세요.")).toBeTruthy();
    type(dialog, "비밀번호 확인", "sun2026!!");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /만 14세 이상입니다/ }));
    submit();
    expect(within(dialog).getByText(/\[필수\] 항목\(만 14세 이상 · 이용약관 · 개인정보 수집·이용\)에 동의해 주세요\./)).toBeTruthy();
    expect(calls.some((call) => call.url.includes("/seller-auth/signup"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /만 14세 이상입니다/ }));
    signupAnswer = () => fail(409, "EMAIL_TAKEN", "이미 가입한 이메일이에요. 로그인해 주세요.", "email");
    submit();
    expect(await within(dialog).findByText("이미 가입한 이메일이에요. 로그인해 주세요.")).toBeTruthy();
    expect(field(dialog, "이메일").getAttribute("aria-invalid")).toBe("true");
    expect((within(dialog).getByRole("button", { name: "가입하고 바로 시작하기" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("아이디 로그인: 이 기기에서 쓴 아이디는 채워 둠 · 틀리면 서버 문구·비밀번호 지움 · 맞으면 새로 열기(알림 ok) · 가격에서 열면 까닭 알림", async () => {
    window.localStorage.setItem("doogo:seller-last-id", "haetsal01");
    const { session, reload } = await renderShell();
    const dialog = await openSheet(session, "price");
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(within(dialog).getByText("공급가는 회원에게만 보여 드려요.")).toBeTruthy();
    expect(field(dialog, "아이디").value).toBe("haetsal01");
    type(dialog, "비밀번호", "wrong-pass1");
    fireEvent.click(within(dialog).getByRole("button", { name: "로그인" }));
    expect(await within(dialog).findByText("아이디 또는 비밀번호가 맞지 않아요.")).toBeTruthy();
    expect(field(dialog, "비밀번호").value).toBe("");
    expect(reload).not.toHaveBeenCalled();
    type(dialog, "비밀번호", "sun2026!!");
    fireEvent.click(within(dialog).getByRole("button", { name: "로그인" }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(calls.filter((call) => call.url.includes("/seller-auth/login")).at(-1)?.body).toEqual({ username: "haetsal01", password: "sun2026!!" });
    expect(window.sessionStorage.getItem("doogo:seller-note")).toBe("ok");
  });

  it("임시 비밀번호로 로그인하면 알림 temp → 새로 연 화면에 닫을 수 없는 '새 비밀번호를 정해 주세요' 창(2026-12-24) → 지금 비밀번호 없이 새 비밀번호로 바꾸면 닫힘", async () => {
    const first = await renderShell();
    const dialog = await openSheet(first.session);
    type(dialog, "아이디", "haetsal01");
    type(dialog, "비밀번호", "kmnpqr2345");
    fireEvent.click(within(dialog).getByRole("button", { name: "로그인" }));
    await waitFor(() => expect(first.reload).toHaveBeenCalled());
    expect(window.sessionStorage.getItem("doogo:seller-note")).toBe("temp");
    cleanup();
    vi.resetModules();
    status = baseStatus({ member: memberOf({ tempPassword: true }), canUseKeyword: true });
    const { session } = await renderShell();
    const gate = await screen.findByRole("dialog", { name: "새 비밀번호를 정해 주세요" });
    expect(gate.textContent).toContain("임시 비밀번호로 로그인했어요");
    expect(gate.textContent).toContain("haetsal01");
    expect(within(gate).queryByLabelText("지금 비밀번호")).toBeNull();
    // 닫을 수 없음: 닫기 단추 없음 · Esc · 바깥 누르기 · 다른 창 열기(로그인·내 정보)도 무시
    expect(within(gate).queryByRole("button", { name: "닫기" })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.mouseDown(gate.parentElement as HTMLElement);
    act(() => session.openSellerLogin("price"));
    act(() => session.openSellerAccount());
    expect(screen.getAllByRole("dialog")).toEqual([gate]);
    // Tab은 창 안에서만 돎(맨 끝 → 맨 앞 · 맨 앞에서 Shift+Tab → 맨 끝)
    const logout = within(gate).getByRole("button", { name: /로그아웃/ });
    logout.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(field(gate, "새 비밀번호"));
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(logout);
    // 확인 → 서버가 거절하면 창 안에 문구
    const save = within(gate).getByRole("button", { name: "새 비밀번호로 바꾸기" });
    type(gate, "새 비밀번호", "short1");
    fireEvent.click(save);
    expect(within(gate).getByRole("alert").textContent).toContain("8자 이상");
    type(gate, "새 비밀번호", "spring2027!");
    type(gate, "새 비밀번호 확인", "spring2027?");
    fireEvent.click(save);
    expect(within(gate).getByRole("alert").textContent).toBe("새 비밀번호가 서로 달라요.");
    expect(calls.some((call) => call.url.includes("/seller-auth/password"))).toBe(false);
    type(gate, "새 비밀번호 확인", "spring2027!");
    passwordAnswer = () => fail(400, "INVALID_INPUT", "임시 비밀번호와 다르게 해 주세요.", "password");
    fireEvent.click(save);
    expect(await within(gate).findByText("임시 비밀번호와 다르게 해 주세요.")).toBeTruthy();
    // 바꾸기 → PUT /seller-auth/password { next }(지금 비밀번호 없음) → 상태를 새로 받아 창이 닫힘 · 무시한 창은 열리지 않음
    passwordAnswer = () => ok({ changed: true });
    status = baseStatus({ member: memberOf({ tempPassword: false }), canUseKeyword: true });
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.filter((call) => call.url.includes("/seller-auth/password") && call.method === "PUT").map((call) => call.body))
      .toEqual([{ next: "spring2027!" }, { next: "spring2027!" }]);
    // 바꾼 뒤에는 내 정보가 열리고 임시 비밀번호 안내는 없음
    act(() => session.openSellerAccount());
    const account = await screen.findByRole("dialog");
    expect(within(account).queryByText(/임시 비밀번호/)).toBeNull();
  });

  it("'새 비밀번호를 정해 주세요' 창에서도 로그아웃은 할 수 있음 · 카카오 회원은 창이 뜨지 않음", async () => {
    status = baseStatus({ member: memberOf({ tempPassword: true }), canUseKeyword: true });
    const { reload } = await renderShell();
    const gate = await screen.findByRole("dialog", { name: "새 비밀번호를 정해 주세요" });
    fireEvent.click(within(gate).getByRole("button", { name: /로그아웃/ }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(calls.some((call) => call.url.includes("/seller-auth/logout") && call.method === "POST")).toBe(true);
    expect(window.sessionStorage.getItem("doogo:seller-note")).toBe("logout");
    cleanup();
    vi.resetModules();
    window.sessionStorage.clear();
    status = baseStatus({ member: kakaoMemberOf({ tempPassword: true }), canUseKeyword: true });
    await renderShell();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("카카오 1초 로그인 / 회원가입: 키가 없으면 카카오로 가지 않고 '준비 중 · 일반 회원가입으로' 팝업(2026-12-20) · 키가 있으면 /api/seller-auth/kakao/start", async () => {
    status = baseStatus({ kakaoReady: false });
    const assign = vi.fn();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
    const { session } = await renderShell();
    let dialog = await openSheet(session, "keyword");
    expect(kakaoButton(dialog).getAttribute("aria-haspopup")).toBe("dialog");
    // 로그인 화면에서 누르면 팝업: 준비 중 · 일반 회원가입으로 해 주세요 · [일반 회원가입하기] [닫기]
    fireEvent.click(kakaoButton(dialog));
    let soon = await screen.findByRole("alertdialog", { name: /카카오 1초 회원가입은\s*준비 중이에요/ });
    expect(soon.getAttribute("aria-modal")).toBe("true");
    expect(soon.textContent).toContain("준비 중");
    expect(soon.textContent).toContain("지금은 일반 회원가입으로 해 주세요.");
    expect(soon.textContent).toContain("이미 회원이면 아이디로 로그인하면 돼요.");
    expect(document.activeElement).toBe(within(soon).getByRole("button", { name: "일반 회원가입하기" }));
    expect(assign).not.toHaveBeenCalled();
    expect(dialog.querySelector(".seller-kakao-note")).toBeNull();
    // Esc는 팝업만 닫고 로그인 창은 그대로 · 카카오 버튼으로 돌아감
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(document.activeElement).toBe(kakaoButton(dialog));
    // '일반 회원가입하기' → 회원가입 화면 · 아이디 칸
    fireEvent.click(kakaoButton(dialog));
    soon = await screen.findByRole("alertdialog");
    fireEvent.click(within(soon).getByRole("button", { name: "일반 회원가입하기" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field(dialog, "아이디")));
    // 회원가입 화면의 '카카오로 1초 회원가입'도 같은 팝업 · 팝업 '닫기'는 팝업만 · 바깥(어두운 곳)을 눌러도 팝업만
    fireEvent.click(kakaoButton(dialog));
    soon = await screen.findByRole("alertdialog");
    fireEvent.click(within(soon).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
    fireEvent.click(kakaoButton(dialog));
    soon = await screen.findByRole("alertdialog");
    fireEvent.mouseDown(soon.parentElement as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => session.setSellerStatusForTest(baseStatus({ kakaoReady: true })));
    dialog = await openSheet(session, "keyword");
    expect(kakaoButton(dialog).getAttribute("aria-haspopup")).toBeNull();
    fireEvent.click(kakaoButton(dialog));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(assign).toHaveBeenCalledTimes(1);
    expect(new URL(String(assign.mock.calls[0][0]), "http://local").pathname).toBe("/api/seller-auth/kakao/start");
    expect(within(dialog).getByRole("button", { name: /카카오로 이동하는 중/ })).toBeTruthy();
  });

  it("회원 표가 없으면(운영 배포 전) 로그인 칸 대신 '회원가입 준비 중' · 회원가입하기 막힘", async () => {
    status = baseStatus({ signupReady: false, kakaoReady: false });
    const { session } = await renderShell();
    const dialog = await openSheet(session, "keyword");
    expect(within(dialog).getByText("회원가입 준비 중이에요. 잠시 뒤 다시 시도해 주세요.")).toBeTruthy();
    expect(within(dialog).queryByLabelText("아이디")).toBeNull();
    expect((within(dialog).getByRole("button", { name: /회원가입하기/ }) as HTMLButtonElement).disabled).toBe(true);
    // 카카오 팝업도 가입 버튼 없이 '준비 중'만
    fireEvent.click(kakaoButton(dialog));
    const soon = await screen.findByRole("alertdialog");
    expect(soon.textContent).toContain("회원가입도 준비 중이에요. 잠시 뒤 다시 시도해 주세요.");
    expect(within(soon).queryByRole("button", { name: "일반 회원가입하기" })).toBeNull();
    expect(document.activeElement).toBe(within(soon).getByRole("button", { name: "닫기" }));
  });

  it("가입 마무리(카카오 회원): [필수] 세 가지 전에는 버튼이 막히고 · 모두 동의 → POST /seller-auth/consent(마케팅 포함) · 새로 열 때 알림 기억", async () => {
    status = baseStatus({ member: kakaoMemberOf({ consented: false, nickname: "새셀러" }) });
    const { session, reload } = await renderShell();
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("새셀러")).toBeTruthy();
    const submit = within(dialog).getByRole("button", { name: "[필수] 항목에 동의해 주세요" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /모두 동의합니다/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "동의하고 시작하기" }));
    await waitFor(() => expect(calls.find((call) => call.url.includes("/seller-auth/consent"))?.body).toEqual({ terms: true, privacy: true, marketing: true }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(window.sessionStorage.getItem("doogo:seller-note")).toBe("consented");
  });

  it("가입 마무리(카카오 회원): 카카오 동의 화면에서 두고푸드 채널을 추가했으면 '채널 친구가 되었어요'(2026-12-20)", async () => {
    status = baseStatus({ member: kakaoMemberOf({ consented: false, nickname: "채널친구", channelRelation: "ADDED" }), channelUrl: "https://pf.kakao.com/_doogo/friend" });
    const { session } = await renderShell();
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("note").textContent).toContain("두고푸드 카카오톡 채널 친구가 되었어요");
    expect(within(dialog).queryByRole("link", { name: /채널 친구 추가/ })).toBeNull();
  });

  it("가입 마무리(카카오 회원): 채널을 추가하지 않았으면 '두고푸드 카카오톡 채널 친구 추가' 링크(새 창)", async () => {
    status = baseStatus({ member: kakaoMemberOf({ consented: false, nickname: "추가안함", channelRelation: "NONE" }), channelUrl: "https://pf.kakao.com/_doogo/friend" });
    const { session } = await renderShell();
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    const link = within(dialog).getByRole("link", { name: /두고푸드 카카오톡 채널 친구 추가/ }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://pf.kakao.com/_doogo/friend");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(within(dialog).queryByText(/채널 친구가 되었어요/)).toBeNull();
  });

  it("가입 마무리(카카오 회원): 채널 ID(KAKAO_CHANNEL_ID)가 없으면 채널 줄을 보이지 않음", async () => {
    status = baseStatus({ member: kakaoMemberOf({ consented: false, nickname: "채널없음", channelRelation: null }), channelUrl: null });
    const { session } = await renderShell();
    act(() => session.openSellerLogin("menu"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("link", { name: /채널 친구 추가/ })).toBeNull();
    expect(within(dialog).queryByText(/채널 친구가 되었어요/)).toBeNull();
  });

  it("내 정보(아이디 회원): 성함·아이디·휴대폰·이메일 · 비밀번호 바꾸기 → PUT /seller-auth/password(규칙은 화면에서 먼저)", async () => {
    status = baseStatus({ member: memberOf(), canUseKeyword: true });
    const { session } = await renderShell();
    act(() => session.openSellerAccount());
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "김햇살" })).toBeTruthy();
    expect(dialog.textContent).toContain("아이디 haetsal01");
    expect(dialog.textContent).toContain("010-2222-3333");
    expect(dialog.textContent).toContain("sun@example.com");
    expect(dialog.textContent).toContain("문자·이메일");
    fireEvent.click(within(dialog).getByRole("button", { name: /비밀번호 바꾸기/ }));
    type(dialog, "지금 비밀번호", "sun2026!!");
    type(dialog, "새 비밀번호", "moonmoon");
    type(dialog, "새 비밀번호 확인", "moonmoon");
    fireEvent.click(within(dialog).getByRole("button", { name: "비밀번호 바꾸기" }));
    expect(within(dialog).getByText("영문·숫자·특수문자 중 두 가지 이상을 섞어 주세요.")).toBeTruthy();
    expect(calls.some((call) => call.url.includes("/seller-auth/password"))).toBe(false);
    type(dialog, "새 비밀번호", "moon2027##");
    type(dialog, "새 비밀번호 확인", "moon2027##");
    fireEvent.click(within(dialog).getByRole("button", { name: "비밀번호 바꾸기" }));
    await waitFor(() => expect(calls.find((call) => call.url.includes("/seller-auth/password"))).toMatchObject({ method: "PUT", body: { current: "sun2026!!", next: "moon2027##" } }));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /비밀번호 바꾸기/ })).toBeTruthy());
  });

  it("더보기 회원 칸(손님): '로그인' → 로그인 창 · '회원가입' → 회원가입 화면", async () => {
    const { auth } = await renderShell();
    const onPick = vi.fn();
    render(<MemoryRouter><auth.SellerMenuCard onPick={onPick} /></MemoryRouter>);
    expect(document.querySelector(".seller-menu-card .kakao-symbol")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "로그인" }));
    expect(onPick).toHaveBeenCalledTimes(1);
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "회원가입" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
  });

  it("더보기 회원 칸: 관리자·공급사 계정으로 볼 때도 손님과 똑같이 '로그인 · 회원가입'(2026-12-20)", async () => {
    status = baseStatus({ staff: "admin", canUseKeyword: true, canSeePrices: true, canReadEncyclopedia: true, canApplyPartner: true });
    const { auth, session } = await renderShell();
    const onPick = vi.fn();
    const { container } = render(<MemoryRouter><auth.SellerMenuCard onPick={onPick} /></MemoryRouter>);
    expect(container.querySelector(".seller-menu-card.is-guest")).toBeTruthy();
    expect(within(container).getByText("로그인 · 회원가입")).toBeTruthy();
    fireEvent.click(within(container).getByRole("button", { name: "회원가입" }));
    expect(onPick).toHaveBeenCalledTimes(1);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "회원가입" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => session.setSellerStatusForTest(baseStatus({ staff: "supplier", canUseKeyword: true, canSeePrices: true, canReadEncyclopedia: true, canApplyPartner: true })));
    expect(container.querySelector(".seller-menu-card.is-guest")).toBeTruthy();
  });

  it("가격 잠금 칸: '공급가는 로그인 후 보여요' · 가격 보기 → 로그인 창(공급가 안내)", async () => {
    const { auth } = await renderShell();
    render(<auth.PriceLockedBlock />);
    expect(screen.getByText("공급가는 로그인 후 보여요")).toBeTruthy();
    expect(screen.getByText("로그인·회원가입하면 바로 보여요")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /가격 보기/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "로그인" })).toBeTruthy();
    expect(within(dialog).getByText("공급가는 회원에게만 보여 드려요.")).toBeTruthy();
  });
});

describe("관리자 '셀러 회원'(/admin/members)", () => {
  async function renderAdmin() {
    const { SellerMembersAdmin } = await import("@/pages/admin/SellerMembersAdmin");
    return render(<MemoryRouter><SellerMembersAdmin /></MemoryRouter>);
  }
  const memberRow = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

  it("숫자 카드 · 회원 줄(성함·가입 방법·아이디·상태·마케팅·채널·연락처·연령) · 카카오(선택) · 많이 본 키워드", async () => {
    await renderAdmin();
    expect(await screen.findByText("김셀러")).toBeTruthy();
    const cards = document.querySelector(".smb-cards") as HTMLElement;
    expect(cards.textContent).toContain("이용 중 회원3명");
    expect(cards.textContent).toContain("마케팅 수신 동의1명");
    expect(cards.textContent).toContain("가입 마무리 전1명");
    const first = memberRow("김셀러");
    expect(first.textContent).toContain("해남농부");
    expect(first.textContent).toContain("카카오");
    expect(within(first).queryByRole("button", { name: /임시 비밀번호|비밀번호 초기화/ })).toBeNull();
    expect(first.textContent).toContain("010-1234-5678");
    expect(first.textContent).toContain("여성 · 30대");
    expect(first.textContent).toContain("채널 친구");
    expect(first.textContent).toContain("키워드 분석 12회");
    expect(memberRow("새셀러").textContent).toContain("가입 마무리 전");
    expect(memberRow("막힌셀러").textContent).toContain("주문 사칭 문의");
    const local = memberRow("김햇살");
    expect(local.textContent).toContain("아이디 haetsal01");
    expect(local.textContent).toContain("아이디·비밀번호");
    expect(local.textContent).toContain("010-2222-3333");
    expect(local.className).toContain("is-local");
    expect(screen.getByText("https://doogofood.site/api/seller-auth/kakao/callback")).toBeTruthy();
    expect(document.querySelector(".smb-kakao .smb-state")?.textContent).toContain("연결됨");
    expect(screen.getByRole("link", { name: "고구마" }).getAttribute("href")).toBe(`/keyword?q=${encodeURIComponent("고구마")}`);
    expect(calls[0].url).toContain("filter=all");
  });

  it("이용 막기(확인) → PUT {status:'blocked'} · 이용 풀기 → {status:'active'} · 메모 저장 → {memo}", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    await renderAdmin();
    await screen.findByText("김셀러");
    fireEvent.click(within(memberRow("김셀러")).getByRole("button", { name: /이용 막기/ }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.includes("/admin/members/m1"))?.body).toEqual({ status: "blocked" }));
    await waitFor(() => expect(within(memberRow("김셀러")).getByRole("button", { name: /이용 풀기/ })).toBeTruthy());
    fireEvent.click(within(memberRow("막힌셀러")).getByRole("button", { name: /이용 풀기/ }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.includes("/admin/members/m3"))?.body).toEqual({ status: "active" }));
    fireEvent.click(within(memberRow("새셀러")).getByRole("button", { name: /메모/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "새셀러 메모" }), { target: { value: " 과일 위주 " } });
    fireEvent.click(screen.getByRole("button", { name: "메모 저장" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url.includes("/admin/members/m2"))?.body).toEqual({ memo: "과일 위주" }));
    await waitFor(() => expect(memberRow("새셀러").textContent).toContain("과일 위주"));
  });

  it("아이디 회원 '비밀번호 초기화' → 확인 창(누구 · 메일 · 첫 로그인 창) → POST …/temp-password 한 번 → 임시 비밀번호 · 메일 결과 · 복사 3가지 · 줄에 '임시 비밀번호 · 변경 전'", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      await renderAdmin();
      await screen.findByText("김햇살");
      expect(memberRow("김햇살").textContent).not.toContain("임시 비밀번호 · 변경 전");
      fireEvent.click(within(memberRow("김햇살")).getByRole("button", { name: /비밀번호 초기화/ }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: "김햇살 회원 비밀번호를 초기화할까요?" })).toBeTruthy();
      expect(dialog.textContent).toContain("haetsal01");
      expect(dialog.textContent).toContain("가입한 이메일(sun@example.com)로 임시 비밀번호를 보내요.");
      expect(dialog.textContent).toContain("로그인된 기기도 모두 로그아웃돼요");
      expect(dialog.textContent).toContain("새 비밀번호를 정하는 창");
      expect(calls.some((call) => call.url.includes("/temp-password"))).toBe(false);
      fireEvent.click(within(dialog).getByRole("button", { name: /초기화하고 메일 보내기/ }));
      await waitFor(() => expect(within(screen.getByRole("dialog")).getByText("kmnpqr2345")).toBeTruthy());
      expect(calls.filter((call) => call.method === "POST" && call.url.includes("/admin/members/m4/temp-password"))).toHaveLength(1);
      const done = screen.getByRole("dialog");
      expect(within(done).getByRole("heading", { name: "임시 비밀번호를 만들었어요" })).toBeTruthy();
      const mail = done.querySelector(".smb-mail-result") as HTMLElement;
      expect(mail.className).toContain("is-good");
      expect(mail.textContent).toContain("가입한 이메일(sun@example.com)로 임시 비밀번호를 보냈어요");
      const message = done.querySelector(".smb-cs-text")?.textContent ?? "";
      expect(message).toContain("아이디: haetsal01");
      expect(message).toContain("임시 비밀번호: kmnpqr2345");
      expect(message).toContain("https://doogofood.site/#seller-open=login");
      expect(message).toContain("새 비밀번호를 정하는 창");
      expect(done.textContent).toContain("이 창을 닫으면 임시 비밀번호를 다시 볼 수 없어요");
      fireEvent.click(within(done).getByRole("button", { name: "임시 비밀번호 복사" }));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("kmnpqr2345"));
      fireEvent.click(within(done).getByRole("button", { name: "아이디 복사" }));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("haetsal01"));
      fireEvent.click(within(done).getByRole("button", { name: /안내 문구 복사/ }));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(message));
      fireEvent.click(within(done).getByRole("button", { name: "확인했어요" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(memberRow("김햇살").textContent).toContain("임시 비밀번호 · 변경 전"));
      expect(calls.some((call) => call.url.includes("/reset-mail"))).toBe(false);
    } finally {
      delete (window.navigator as unknown as Record<string, unknown>).clipboard;
    }
  });

  it("메일 결과 — 이메일 없음 · 메일 설정 없음 · 막힌 회원 · 한도 · 실패는 까닭과 함께(안내 문구는 늘) · 서버가 거절하면(400) 확인 창 그대로", async () => {
    await renderAdmin();
    await screen.findByText("김햇살");
    const cases: Array<[SellerTempMailStatus, string, string]> = [
      ["no-email", "가입한 이메일이 없어 메일은 보내지 않았어요", "is-warn"],
      ["unconfigured", "메일 보내기 설정", "is-warn"],
      ["blocked", "이용이 막힌 회원이라 메일은 보내지 않았어요", "is-warn"],
      ["limited", "1시간 동안 보낼 수 있는 메일(3통)", "is-warn"],
      ["failed", "가입한 이메일(sun@example.com)로 메일을 보내지 못했어요", "is-bad"]
    ];
    for (const [mailStatus, text, tone] of cases) {
      tempAnswer = () => ok({ password: "kmnpqr2345", username: "haetsal01", mail: { status: mailStatus, email: mailStatus === "no-email" ? null : "sun@example.com" } });
      fireEvent.click(within(memberRow("김햇살")).getByRole("button", { name: /비밀번호 초기화/ }));
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /초기화하고 메일 보내기/ }));
      const result = await waitFor(() => {
        const node = screen.getByRole("dialog").querySelector(".smb-mail-result") as HTMLElement | null;
        expect(node).toBeTruthy();
        return node as HTMLElement;
      });
      expect(result.textContent).toContain(text);
      expect(result.className).toContain(tone);
      expect(screen.getByRole("dialog").querySelector(".smb-cs-text")?.textContent).toContain("임시 비밀번호: kmnpqr2345");
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "확인했어요" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    tempAnswer = () => fail(400, "BAD_REQUEST", "탈퇴한 회원이에요.");
    fireEvent.click(within(memberRow("김햇살")).getByRole("button", { name: /비밀번호 초기화/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /초기화하고 메일 보내기/ }));
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("button", { name: /초기화하고 메일 보내기/ }).hasAttribute("disabled")).toBe(false));
    expect(screen.getByRole("dialog").querySelector(".smb-temp-card")).toBeNull();
    expect(calls.filter((call) => call.method === "POST" && call.url.includes("/admin/members/m4/temp-password"))).toHaveLength(cases.length + 1);
  });

  it("이메일이 없는 아이디 회원은 '초기화하기'(메일 없음 안내) · 막힌 회원은 '이용 풀기' 안내 · 탈퇴 회원·카카오 회원은 버튼 대신 회색 글자 자리", async () => {
    adminList = listView({
      members: [
        adminMember({ id: "m5", provider: "local", username: "noemail01", nickname: null, name: "메일없음", email: null, phone: "010-3333-4444", gender: null, ageRange: null }),
        adminMember({ id: "m6", provider: "local", username: "blocked01", nickname: null, name: "막힌아이디", email: "blocked@example.com", status: "blocked", gender: null, ageRange: null }),
        adminMember({ id: "m7", provider: "local", username: "gone0001", nickname: null, name: "탈퇴아이디", email: "gone@example.com", status: "withdrawn", gender: null, ageRange: null }),
        adminMember({ id: "m8", nickname: "카카오셀러", name: null })
      ]
    });
    await renderAdmin();
    await screen.findByText("메일없음");
    fireEvent.click(within(memberRow("메일없음")).getByRole("button", { name: /비밀번호 초기화/ }));
    let dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("가입한 이메일 없음");
    expect(dialog.textContent).toContain("가입한 이메일이 없어 메일은 보내지 않아요");
    expect(within(dialog).queryByRole("button", { name: /메일 보내기/ })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "초기화하기" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(memberRow("막힌아이디")).getByRole("button", { name: /비밀번호 초기화/ }));
    dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("이용이 막힌 회원이라 메일은 보내지 않아요");
    expect(dialog.textContent).toContain("이용 풀기");
    expect(within(dialog).getByRole("button", { name: "초기화하기" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const gone = memberRow("탈퇴아이디");
    expect(within(gone).queryByRole("button", { name: /비밀번호 초기화/ })).toBeNull();
    expect(gone.textContent).toContain("비밀번호 지움");
    expect(gone.textContent).toContain("탈퇴함");
    const kakao = memberRow("카카오셀러");
    expect(within(kakao).queryByRole("button", { name: /비밀번호 초기화/ })).toBeNull();
    expect(kakao.textContent).toContain("카카오 로그인 회원");
    expect(calls.some((call) => call.url.includes("/temp-password"))).toBe(false);
  });

  it("가격 잠금 스위치(확인) → PUT /seller-auth/admin/settings {prices:true} · 키워드 잠금 끄기 → {keyword:false}", async () => {
    const confirm = vi.fn<(message?: string) => boolean>(() => true);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    await screen.findByText("김셀러");
    const prices = screen.getByRole("switch", { name: /가격은 로그인한 셀러만/ }) as HTMLInputElement;
    expect(prices.checked).toBe(false);
    fireEvent.click(prices);
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("가격을 로그인한 셀러에게만");
    await waitFor(() => expect(calls.find((call) => call.url.includes("/admin/settings"))?.body).toEqual({ prices: true }));
    await waitFor(() => expect((screen.getByRole("switch", { name: /가격은 로그인한 셀러만/ }) as HTMLInputElement).checked).toBe(true));
    fireEvent.click(screen.getByRole("switch", { name: /키워드 분석은 로그인한 셀러만/ }));
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ keyword: false }));
  });

  it("카카오 키가 없으면: '키가 없어요' · 넣을 환경 변수 이름 · '준비 중' 안내 — 잠금은 그대로(아이디로 가입되니 확인을 물음)", async () => {
    adminList = listView({ kakao: { ready: false, missing: ["KAKAO_REST_API_KEY", "KAKAO_CLIENT_SECRET"], redirectUri: "https://doogofood.site/api/seller-auth/kakao/callback", channel: false, channelId: null, adminKey: false, webhookUrl: "https://doogofood.site/api/seller-auth/kakao/channel-webhook", webhook: null, unlinkWebhookUrl: "https://doogofood.site/api/seller-auth/kakao/unlink-webhook", unlinkWebhook: null } });
    const confirm = vi.fn<(message?: string) => boolean>(() => false);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    await screen.findByText("김셀러");
    expect(document.querySelector(".smb-missing")?.textContent).toContain("KAKAO_REST_API_KEY");
    expect(document.querySelector(".smb-kakao .smb-state")?.textContent).toContain("키가 없어요");
    expect(document.querySelector(".smb-kakao-wait")?.textContent).toContain("준비 중");
    expect(document.querySelector(".smb-gate-wait")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: /가격은 로그인한 셀러만/ }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(calls.some((call) => call.url.includes("/admin/settings"))).toBe(false);
  });

  it("백과사전·입점 신청 잠금 스위치(기본 켜짐) → 끄면 {encyclopedia:false}·{partner:false} · 켤 때 백과사전은 확인", async () => {
    const confirm = vi.fn<(message?: string) => boolean>(() => true);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    await screen.findByText("김셀러");
    const encyclopedia = screen.getByRole("switch", { name: /백과사전은 로그인한 셀러만/ }) as HTMLInputElement;
    const partner = screen.getByRole("switch", { name: /입점 신청은 회원가입 뒤에/ }) as HTMLInputElement;
    expect(encyclopedia.checked).toBe(true);
    expect(partner.checked).toBe(true);
    fireEvent.click(encyclopedia);
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ encyclopedia: false }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect((screen.getByRole("switch", { name: /백과사전은 로그인한 셀러만/ }) as HTMLInputElement).checked).toBe(false));
    fireEvent.click(screen.getByRole("switch", { name: /백과사전은 로그인한 셀러만/ }));
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("백과사전을 로그인한 셀러에게만");
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ encyclopedia: true }));
    fireEvent.click(screen.getByRole("switch", { name: /입점 신청은 회원가입 뒤에/ }));
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ partner: false }));
  });

  it("추천 상품(격주 TOP 10) 잠금 스위치(2026-12-26, 기본 켜짐) → 끄면 {picks:false}(묻지 않음) · 켤 때 확인 뒤 {picks:true}", async () => {
    const confirm = vi.fn<(message?: string) => boolean>(() => true);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    await screen.findByText("김셀러");
    const picks = () => screen.getByRole("switch", { name: /추천 상품\(격주 TOP 10\)은 로그인한 회원만/ }) as HTMLInputElement;
    expect(picks().checked).toBe(true);
    fireEvent.click(picks());
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ picks: false }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(picks().checked).toBe(false));
    fireEvent.click(picks());
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("추천 상품(격주 TOP 10)을 로그인한 회원에게만");
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/admin/settings")).at(-1)?.body).toEqual({ picks: true }));
    await waitFor(() => expect(picks().checked).toBe(true));
  });

  it("카카오톡 채널 친구(2026-12-20): 숫자 카드 · '채널 친구' 탭 · 채널 웹훅 주소(복사) · 어드민 키가 없으면 '채널 친구 다시 확인' 막힘", async () => {
    await renderAdmin();
    await screen.findByText("김셀러");
    const card = document.querySelector(".smb-card.is-kakao") as HTMLElement;
    expect(card.textContent).toContain("카카오톡 채널 친구1명");
    expect(card.textContent).toContain("카카오로 가입한 회원 2명 중");
    expect(screen.getByText("https://doogofood.site/api/seller-auth/kakao/channel-webhook")).toBeTruthy();
    const kakao = document.querySelector(".smb-kakao") as HTMLElement;
    expect(kakao.textContent).toContain("아직 받은 알림이 없어요");
    expect(kakao.textContent).toContain("채널 ID 없음");
    expect((within(kakao).getByRole("button", { name: "채널 친구 다시 확인" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: /채널 친구/ }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain("filter=channel"));
  });

  it("어드민 키·채널 ID·웹훅 알림이 있으면: 두고푸드 채널 ID · 마지막 알림(추가·차단 수) · '채널 친구 다시 확인' → POST /seller-auth/admin/channel-refresh → 목록 새로", async () => {
    adminList = listView({ kakao: { ready: true, missing: [], redirectUri: "https://doogofood.site/api/seller-auth/kakao/callback", channel: true, channelId: "_doogo", adminKey: true, webhookUrl: "https://doogofood.site/api/seller-auth/kakao/channel-webhook", webhook: { count: 3, added: 2, blocked: 1, matched: 3, lastAt: "2026-12-19T02:05:00.000Z", lastEvent: "added" }, unlinkWebhookUrl: "https://doogofood.site/api/seller-auth/kakao/unlink-webhook", unlinkWebhook: { count: 2, withdrawn: 1, linked: 1, noMember: 0, unverified: 0, lastAt: "2026-12-21T01:10:00.000Z", lastResult: "linked" } } });
    await renderAdmin();
    await screen.findByText("김셀러");
    const kakao = document.querySelector(".smb-kakao") as HTMLElement;
    expect(kakao.textContent).toContain("두고푸드 채널 _doogo");
    const [channelState, unlinkState] = Array.from(kakao.querySelectorAll(".smb-webhook-state"));
    expect(channelState?.textContent).toContain("마지막 알림 12월 19일");
    expect(channelState?.textContent).toContain("추가 2 · 차단 1");
    // 연결 해제 웹훅(2026-12-21): 마지막 알림을 어떻게 처리했는지 · 탈퇴 처리 수
    expect(unlinkState?.textContent).toContain("마지막 알림 12월 21일");
    expect(unlinkState?.textContent).toContain("카카오에서는 아직 연결됨(웹훅 테스트 등) · 그대로 둠");
    expect(unlinkState?.textContent).toContain("탈퇴 처리 1명");
    // 채널 관계를 읽은 회원이 있으면 '앱에 채널 연결부터' 경고는 없음
    expect(kakao.querySelector(".smb-kakao-warn")).toBeNull();
    expect(kakao.textContent).toContain("채널 웹훅 확인 · 채널 친구 다시 확인");
    const loads = calls.filter((call) => call.url.includes("/seller-auth/admin/members")).length;
    fireEvent.click(within(kakao).getByRole("button", { name: "채널 친구 다시 확인" }));
    await waitFor(() => expect(calls.find((call) => call.url.includes("/seller-auth/admin/channel-refresh"))?.method).toBe("POST"));
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/seller-auth/admin/members")).length).toBeGreaterThan(loads));
  });

  it("카카오 회원의 채널 관계를 한 명도 못 읽었으면(앱에 채널 연결 전) 경고 · 연결 해제 웹훅 주소 복사(2026-12-21)", async () => {
    adminList = listView({ counts: { all: 4, active: 3, blocked: 1, withdrawn: 0, marketing: 1, today: 1, pending: 1, kakao: 2, channel: 0, channelKnown: 0 } });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await renderAdmin();
    await screen.findByText("김셀러");
    const kakao = document.querySelector(".smb-kakao") as HTMLElement;
    expect(kakao.querySelector(".smb-kakao-warn")?.textContent).toContain("카카오로 가입한 회원 2명 모두 채널 친구 관계를 읽지 못했어요");
    expect(kakao.textContent).toContain("두고푸드 채널 연결 신청(비즈니스 채널이어야 하고 카카오 심사 3~5일)");
    expect(kakao.textContent).toContain("계정 상태 변경·카카오톡 공유 웹훅 칸에는 넣지 마세요");
    expect(kakao.textContent).toContain("https://doogofood.site/api/seller-auth/kakao/unlink-webhook");
    const unlinkRow = within(kakao).getByText("연결 해제 웹훅", { selector: "dt" }).closest("div") as HTMLElement;
    expect(unlinkRow.textContent).toContain("아직 받은 알림이 없어요");
    fireEvent.click(within(unlinkRow).getByRole("button", { name: /복사/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://doogofood.site/api/seller-auth/kakao/unlink-webhook"));
  });

  it("탭·찾기 → filter·q로 다시 부름 · 마케팅 동의 엑셀은 서버 파일 이름으로 받음", async () => {
    const createObjectURL = vi.fn(() => "blob:members");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    let downloaded = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloaded = this.download; });
    await renderAdmin();
    await screen.findByText("김셀러");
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

  it("카카오 회원은 '카카오' 글자 대신 카카오톡 아이콘 · 가입 방법(전체·카카오·아이디) → provider로 다시 부름 · 탭 숫자는 그 가입 방법 안 · 숫자 카드는 그대로(2026-12-24)", async () => {
    const kakaoOnly = { all: 3, active: 2, blocked: 1, withdrawn: 0, marketing: 1, today: 1, pending: 1, kakao: 2, channel: 1, channelKnown: 1 };
    adminList = listView({ provider: "all", providerCounts: { all: 4, kakao: 3, local: 1 }, tabCounts: listView().counts });
    await renderAdmin();
    await screen.findByText("김셀러");
    const first = memberRow("김셀러");
    const badge = first.querySelector(".smb-provider-badge.is-kakao") as HTMLElement;
    expect(badge.querySelector("img")?.getAttribute("src")).toBe("/assets/brand/kakaotalk-icon.webp");
    expect(badge.getAttribute("title")).toBe("카카오 1초 가입 회원");
    expect(badge.textContent).toBe("카카오 가입");
    expect(first.querySelector(".smb-chip.is-kakao")).toBeNull();
    // 아이디 회원은 그대로 '아이디 …' 칩
    expect(memberRow("김햇살").querySelector(".smb-provider-badge")).toBeNull();
    expect(memberRow("김햇살").querySelector(".smb-chip.is-local")?.textContent).toBe("아이디 haetsal01");

    const group = screen.getByRole("group", { name: "가입 방법" });
    expect(within(group).getByRole("button", { name: /전체/ }).getAttribute("aria-pressed")).toBe("true");
    expect(within(group).getByRole("button", { name: /카카오/ }).textContent).toBe("카카오3");
    expect(within(group).getByRole("button", { name: /아이디/ }).textContent).toBe("아이디1");
    expect(calls.at(-1)?.url).toContain("provider=all");

    adminList = listView({ provider: "kakao", providerCounts: { all: 4, kakao: 3, local: 1 }, tabCounts: kakaoOnly, members: listView().members.filter((member) => member.provider === "kakao"), total: 3 });
    fireEvent.click(within(group).getByRole("button", { name: /카카오/ }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain("provider=kakao"));
    await waitFor(() => expect(screen.queryByText("김햇살")).toBeNull());
    expect(within(group).getByRole("button", { name: /카카오/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("tab", { name: /이용 중/ }).textContent).toBe("이용 중 2");
    expect((document.querySelector(".smb-cards") as HTMLElement).textContent).toContain("이용 중 회원3명");
    // 상태 탭을 바꿔도 가입 방법은 함께
    fireEvent.click(screen.getByRole("tab", { name: /마케팅 동의/ }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain("filter=marketing"));
    expect(calls.at(-1)?.url).toContain("provider=kakao");
    fireEvent.click(within(group).getByRole("button", { name: /아이디/ }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain("provider=local"));
    expect(calls.at(-1)?.url).toContain("filter=marketing");
  });

  it("가입 지역 칸(IP로 짐작한 곳·가입 IP·최근 접속·같은 IP 가입 → 그 IP로 찾기) · 목록 위 지역별 회원 수(시·도 칩 → 그 지역 회원)", async () => {
    const at = "2026-12-18T00:30:00.000Z";
    const place = (patch: Record<string, unknown> = {}) => ({ ip: "211.234.10.20", country: "KR", region: "41", city: "Seongnam-si", at, label: "경기 성남시", domestic: true, ...patch });
    const busan = place({ ip: "175.223.10.11", region: "26", city: "Haeundae-gu", label: "부산 해운대구" });
    const geos: Record<string, SellerAdminMember["geo"]> = {
      m1: { signup: place(), last: place({ ip: "8.8.4.4", country: "US", region: "CA", city: "Mountain View", label: "미국", domestic: false }), sameIp: 1 },
      m2: { signup: null, last: null, sameIp: 0 },
      m3: { signup: busan, last: busan, sameIp: 0 },
      m4: { signup: null, last: place({ ip: "1.2.3.4", region: "11", city: "Gangnam-gu", label: "서울 강남구" }), sameIp: 0 }
    };
    const base = listView();
    adminList = {
      ...base,
      members: base.members.map((member) => ({ ...member, geo: geos[member.id] })),
      geo: { items: [{ key: "KR-경기", label: "경기", count: 1 }, { key: "KR-부산", label: "부산", count: 1 }, { key: "US", label: "미국", count: 1 }], unknown: 2 }
    };
    await renderAdmin();
    await screen.findByText("김셀러");
    const first = memberRow("김셀러");
    const fact = first.querySelector(".smb-geo") as HTMLElement;
    expect(fact.querySelector("dt")?.textContent).toBe("가입 지역");
    expect(fact.textContent).toContain("경기 성남시");
    expect(fact.textContent).toContain("IP 211.234.10.20");
    expect(fact.textContent).toContain("최근 접속 미국IP 8.8.4.4");
    // 마우스를 올리면 Vercel이 준 값 그대로
    expect(fact.querySelector(".smb-geo-place")?.getAttribute("title")).toContain("KR · 41 · Seongnam-si");
    expect(memberRow("새셀러").querySelector(".smb-geo")?.textContent).toContain("기록 없음이 기능 전 가입");
    const blocked = memberRow("막힌셀러").querySelector(".smb-geo") as HTMLElement;
    expect(blocked.textContent).toContain("부산 해운대구");
    expect(blocked.textContent).not.toContain("최근 접속");
    expect(within(blocked).queryByRole("button")).toBeNull();
    expect(memberRow("김햇살").querySelector(".smb-geo")?.textContent).toContain("가입 기록 없음최근 접속 서울 강남구IP 1.2.3.4");

    const summary = document.querySelector(".smb-geo-summary") as HTMLElement;
    expect(summary.textContent).toContain("기록 있는 회원 3명");
    expect(summary.textContent).toContain("기록 없음 2명");
    expect(summary.textContent).toContain("IP로 짐작한 지역");
    // 해외(나라)는 칩만, 시·도는 누르면 그 지역 회원
    expect(within(summary).queryByRole("button", { name: /미국/ })).toBeNull();
    expect(summary.textContent).toContain("미국 1명");

    // 같은 IP 가입 2명 → 전체 탭에서 그 IP로 찾기
    fireEvent.click(within(fact).getByRole("button", { name: /같은 IP 가입 2명/ }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain("q=211.234.10.20"));
    expect(calls.at(-1)?.url).toContain("filter=all");
    expect((screen.getByRole("searchbox", { name: "회원 찾기" }) as HTMLInputElement).value).toBe("211.234.10.20");

    // 시·도 칩 → 그 지역 · 다시 누르면 풀기
    fireEvent.click(within(document.querySelector(".smb-geo-summary") as HTMLElement).getByRole("button", { name: /경기 1명/ }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain(`q=${encodeURIComponent("경기")}`));
    await waitFor(() => expect(within(document.querySelector(".smb-geo-summary") as HTMLElement).getByRole("button", { name: /경기 1명/ }).getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(within(document.querySelector(".smb-geo-summary") as HTMLElement).getByRole("button", { name: /경기 1명/ }));
    await waitFor(() => expect(new URL(calls.at(-1)!.url, "http://local").searchParams.get("q")).toBe(""));
  });

  it("표가 아직 없으면(운영 배포 전) 안내 · 엑셀 버튼 막힘 · 잠금은 묻지 않고 켜 둠(표가 생기면 걸림)", async () => {
    adminList = listView({ ready: false, members: [], total: 0, counts: { all: 0, active: 0, blocked: 0, withdrawn: 0, marketing: 0, today: 0, pending: 0, kakao: 0, channel: 0, channelKnown: 0 }, popular: [] });
    const confirm = vi.fn<(message?: string) => boolean>(() => false);
    vi.stubGlobal("confirm", confirm);
    await renderAdmin();
    expect(await screen.findByText(/셀러 회원 표가 아직 없어요/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /마케팅 동의 회원 엑셀/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("운영 배포 뒤 가입한 회원이 여기에 보여요.")).toBeTruthy();
    expect(document.querySelector(".smb-gate-wait")?.textContent).toContain("셀러 회원 표가 아직 없어");
    fireEvent.click(screen.getByRole("switch", { name: /가격은 로그인한 셀러만/ }));
    await waitFor(() => expect(calls.find((call) => call.url.includes("/admin/settings"))?.body).toEqual({ prices: true }));
    expect(confirm).not.toHaveBeenCalled();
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
