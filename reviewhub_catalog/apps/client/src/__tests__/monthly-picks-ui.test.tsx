// 공개 '주간 추천 상품'(/pick, 2026-12-30 전 이름 '격주 추천 상품' — 2026-12-25 관리자 요청 "단톡방에 카톡으로 보내는 추천 — 농·축·수산물 3개 + 가공·건강식품 3개",
// 같은 날 "2주 단위로, 매주 월요일에 보내게", 2026-12-26 "TOP 10으로 — 카테고리는 똑같이 두 묶음", 2026-12-30 "매주 월요일 오전(점심 전)에
// 보내는 주 단위로"). 서버 응답(/api/catalog/picks)을 흉내 내
// 화면을 그립니다: 머리(회차 기간 = 월요일부터 그 주 일요일까지 · 묶음 칩 'TOP N' → 누르면 그 묶음으로) · 묶음마다 카드(순위(1~3위 강조)·추천 이유·메모·
// 가격·내리기 전 가격·품절) · 지난 추천(회차 기간) · 미리보기/다른 회차 안내 · 자동 추천(최근 7일) · 가격 잠금 · 불러오기 실패 → 다시 ·
// 비어 있음 · 옵션 팝업 · 묶음마다 TOP 10 · 같은 날 두 번째 "여기서 슬라이드로 넘길 수 있게" → 묶음 슬라이드(보이는 카드 셈 · 좌우 화살표 ·
// 아래 점 · 끝이면 흐리게 · 화면 읽기 안내) · 같은 날 세 번째 "화살표를 눌렀을 때만 넘어가게 · 농·축·수산물 / 가공식품 / 건강식품 세 묶음 ·
// TOP 10은 회원만 · 건강식품은 국내 배송/해외 배송 정확하게" → 묶음 3개 · 배송 표시 · 회원이 아니면 가입 안내(서버 401) · 칸은 손가락으로 밀리지 않음(CSS).
import React from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PICK_GROUPS, pickRoundPeriodText } from "@repo/shared/monthly-picks";
import type { SellerStatusView } from "@repo/shared/keyword-analysis";
import { MonthlyPicksPage, pickOptionLine, pickSlideAnnounce, pickSlideState, pickSlideTarget, pickStampText, type PickSlideMetrics } from "@/pages/catalog/MonthlyPicks";
import { PickTopBanner } from "@/pages/catalog/home-operations";
import { notePricesLocked } from "@/lib/price-lock";
import { PUBLIC_SHOP_URL } from "@/lib/public-menu";
import { SELLER_LOGIN_EVENT, setSellerStatusForTest } from "@/lib/seller-session";

const categories = [
  { id: "c-farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 1, isActive: true },
  { id: "c-sea", name: "🐟 수산", shippingType: "domestic", sortOrder: 2, isActive: true },
  { id: "c-food", name: "🥫 식품", shippingType: "domestic", sortOrder: 3, isActive: true },
  { id: "c-brand", name: "🌍 브랜드별", shippingType: "domestic", sortOrder: 4, isActive: true },
  { id: "c-health", name: "🚚 국내 건강식품", shippingType: "domestic", sortOrder: 5, isActive: true },
  { id: "c-health-world", name: "✈️ 해외 건강식품", shippingType: "overseas", sortOrder: 6, isActive: true }
];

function product(id: string, name: string, categoryId: string, generalPrice: number, aPrice: number, extra: Record<string, unknown> = {}) {
  return {
    id, productCode: `PD-${id}`, name, imageUrl: null, origin: null, aPrice, generalPrice, salePrice: null, salePriceMode: "autonomous",
    saleStartMonth: null, saleEndMonth: null, isAlwaysOnSale: true, shippingFee: "", releaseInfo: null, notes: null, optionsInfo: null, packaging: null,
    courier: null, shippingPolicyId: null, shippingType: "domestic", categoryId, isVisible: true, isSoldOut: false,
    createdAt: "2026-10-01 00:00:00", updatedAt: "2026-10-01 00:00:00", options: [], ...extra
  };
}

const products = [
  product("apple5", "부사 사과 5kg", "c-farm", 10000, 9000, { origin: "경북 청송" }),
  product("apple10", "부사 사과 10kg", "c-farm", 18000, 16500, { origin: "경북 청송" }),
  product("mackerel", "제주 고등어 10미", "c-sea", 25000, 23000, { courier: "CJ대한통운" }),
  product("kimchi", "포기김치 5kg", "c-food", 30000, 27000),
  // 브랜드별에 든 해외 상품(가공식품 묶음이지만 해외 배송)
  product("matcha", "일본 말차 파우더 100g", "c-brand", 15000, 13500, { shippingType: "overseas" }),
  product("ginseng", "6년근 홍삼정 240g", "c-health", 52000, 48000, { isSoldOut: true }),
  product("rhodiola", "로디올라 60캡슐", "c-health-world", 22000, 20000, { shippingType: "overseas" })
];
const groups = [{ id: "g-apple", name: "부사 사과", imageUrl: null, categoryId: "c-farm", productIds: ["apple5", "apple10"] }];

type Item = {
  productId: string; group: "fresh" | "processed" | "health"; rank: number; note: string; reasons: Array<{ kind: string; label: string }>;
  previousPrice: number | null; status: string; delivery?: "domestic" | "overseas";
};
const item = (productId: string, group: Item["group"], rank: number, extra: Partial<Item> = {}): Item => ({
  productId, group, rank, note: "", reasons: [], previousPrice: null, status: "on_sale", ...extra
});

function view(extra: Record<string, unknown> = {}) {
  return {
    mode: "issue",
    // 회차 = 2026-12-21(월) ~ 2026-12-27(일) · 오늘 12/25가 든 게시 회차
    issue: { id: "20261221", title: "연말 추천 상품", subtitle: "이번 회차 단톡방 추천이에요", publishedAt: "2026-12-21T01:00:00Z", updatedAt: "2026-12-25T01:00:00Z", published: true },
    requested: "20261221",
    fallback: false,
    title: "연말 추천 상품",
    subtitle: "이번 회차 단톡방 추천이에요",
    generatedAt: "2026-12-25T11:29:00Z",
    sections: [
      {
        key: "fresh", label: "농·축·수산물", lead: "산지에서 바로 보내는 신선 상품",
        items: [
          item("apple5", "fresh", 1, {
            note: "이번 주 가장 많이 나갔어요",
            reasons: [{ kind: "week_rank", label: "최근 7일 판매 1위" }, { kind: "price_down", label: "가격 인하" }],
            previousPrice: 12000
          }),
          item("mackerel", "fresh", 2, { reasons: [{ kind: "week_rank", label: "최근 7일 판매 2위" }] }),
          // 단가표에서 내린 상품(응답 products에 없음)은 카드를 그리지 않음
          item("gone", "fresh", 3)
        ]
      },
      {
        key: "processed", label: PICK_GROUPS.processed.label, lead: PICK_GROUPS.processed.lead,
        items: [item("kimchi", "processed", 1), item("matcha", "processed", 2, { delivery: "overseas" })]
      },
      {
        key: "health", label: PICK_GROUPS.health.label, lead: PICK_GROUPS.health.lead,
        // 홍삼정: 서버 배송 값이 없는 예전 응답(상품 배송유형으로 정함) · 로디올라: 서버가 정한 해외 배송
        items: [
          item("ginseng", "health", 1, { reasons: [{ kind: "in_season", label: "12월 제철" }], status: "sold_out" }),
          item("rhodiola", "health", 2, { delivery: "overseas" })
        ]
      }
    ],
    products,
    groups,
    categories,
    shippingPolicies: [],
    issues: [
      { id: "20261221", title: "연말 추천 상품", publishedAt: "2026-12-21T01:00:00Z" },
      { id: "20261207", title: "12월 첫 회차 추천", publishedAt: "2026-12-07T01:00:00Z" }
    ],
    pricesLocked: false,
    ...extra
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

// 묶음마다 TOP 10(농·축·수산물 10개 · 가공식품 10개 · 건강식품 10개 — 건강식품 7~10위는 해외 건강식품)
function topTenView() {
  const freshNames = ["청송 사과", "나주 배", "성주 참외", "논산 딸기", "제주 한라봉", "해남 고구마", "완도 전복", "통영 굴", "한우 등심", "제주 갈치"];
  const processedNames = ["유기농 들기름", "명란젓", "간장게장", "도라지청", "흑마늘 진액", "김자반", "누룽지", "참기름", "매실청", "재래 된장"];
  const healthNames = ["6년근 홍삼정", "천마 진액", "시서스 정", "프로폴리스", "루테인", "밀크씨슬", "오메가3", "유산균", "비타민C", "콜라겐"];
  const overseas = (index: number) => index >= 6;
  const topProducts = [
    ...freshNames.map((name, index) => product(`tf${index + 1}`, `${name} ${index + 1}kg`, index < 6 ? "c-farm" : "c-sea", 10000 + index * 1000, 9000 + index * 1000)),
    ...processedNames.map((name, index) => product(`tp${index + 1}`, `${name} ${index + 1}병`, "c-food", 15000 + index * 1000, 13000 + index * 1000)),
    ...healthNames.map((name, index) => product(
      `th${index + 1}`, `${name} ${index + 1}박스`, overseas(index) ? "c-health-world" : "c-health", 20000 + index * 1000, 18000 + index * 1000,
      overseas(index) ? { shippingType: "overseas" } : {}
    ))
  ];
  return view({
    sections: [
      { key: "fresh", label: "농·축·수산물", lead: "산지에서 바로 보내는 신선 상품", items: freshNames.map((_, index) => item(`tf${index + 1}`, "fresh", index + 1)) },
      { key: "processed", label: "가공식품", lead: PICK_GROUPS.processed.lead, items: processedNames.map((_, index) => item(`tp${index + 1}`, "processed", index + 1)) },
      {
        key: "health", label: "건강식품", lead: PICK_GROUPS.health.lead,
        items: healthNames.map((_, index) => item(`th${index + 1}`, "health", index + 1, { delivery: overseas(index) ? "overseas" : "domestic" }))
      }
    ],
    products: topProducts,
    groups: []
  });
}

// /api/catalog/picks 응답을 차례로 돌려주고(마지막 것을 되풀이), 부른 주소(경로 + 쿼리)를 모읍니다. 다른 API는 503.
function stubPicks(...responses: Array<() => Response>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
    if (url.pathname.endsWith("/api/catalog/picks")) {
      calls.push(`${url.pathname}${url.search}`);
      const next = responses[Math.min(calls.length - 1, responses.length - 1)];
      return next();
    }
    return json({ ok: false }, 503);
  }));
  return calls;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/pick" element={<MonthlyPicksPage />} /></Routes>
    </MemoryRouter>
  );
}

const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
// 셀러 회원 상태(가입 안내 화면의 버튼 · 문구) — 회원 상태 API(/seller-auth/me)를 부르지 않게 미리 넣어 둠
const sellerStatus = (patch: Partial<SellerStatusView> = {}): SellerStatusView => ({
  signupReady: true, kakaoReady: false, gate: { prices: true, keyword: true, encyclopedia: true, partner: true, picks: true }, member: null, staff: null,
  channelUrl: null, canSeePrices: false, canUseKeyword: false, canReadEncyclopedia: false, canApplyPartner: false, canSeePicks: false, ...patch
});
const membersOnly = () => json({ ok: false, error: { code: "SELLER_LOGIN_REQUIRED", message: "주간 추천 TOP 10은 회원만 볼 수 있어요. 로그인하거나 회원가입해 주세요." } }, 401);
const sectionOf = (label: string) => {
  const heading = screen.getByRole("heading", { level: 2, name: new RegExp(`^${label}`) });
  const section = heading.closest("section");
  if (!section) throw new Error(`묶음 '${label}'이 없습니다`);
  return section as HTMLElement;
};
const cardTitles = (section: HTMLElement) => Array.from(section.querySelectorAll(".pk-card-title")).map((node) => clean(node.textContent));
const cardOf = (section: HTMLElement, title: string) => {
  const card = Array.from(section.querySelectorAll<HTMLElement>("article.pk-card")).find((node) => clean(node.querySelector(".pk-card-title")?.textContent) === title);
  if (!card) throw new Error(`카드 '${title}'이 없습니다: ${cardTitles(section).join(" / ")}`);
  return card;
};

afterEach(() => {
  vi.unstubAllGlobals();
  notePricesLocked(false);
  setSellerStatusForTest(null);
  document.body.innerHTML = "";
});

describe("주간 추천 상품(/pick)", () => {
  it("머리(주간 추천 TOP 10 · 회차 기간)·묶음 3개·카드(순위·추천 이유·메모·가격·품절)·지난 추천을 그리고, 탭 제목을 바꾼다", async () => {
    const previousTitle = document.title;
    const calls = stubPicks(() => json({ ok: true, data: view() }));
    const { unmount } = renderAt("/pick");

    expect(await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" })).toBeTruthy();
    expect(calls).toEqual(["/api/catalog/picks"]);
    expect(document.title).toBe("주간 추천 상품 · 두고푸드");
    // 머리 작은 글은 늘 '주간 추천 TOP 10'(2026-12-26 세 번째 요청 · 2026-12-30 격주 → 주간) — 회차 기간은 오른쪽 '추천 기간' 칸
    expect(clean(document.querySelector(".pk-eyebrow")?.textContent)).toBe("두고푸드 PICK · 주간 추천 TOP 10");
    expect(screen.getByText("이번 회차 단톡방 추천이에요")).toBeTruthy();
    // 묶음 칩: 'TOP' + 그릴 수 있는 카드 수(내린 상품 빼고) · 누르면 그 묶음으로 가는 링크
    const chipList = screen.getByRole("list", { name: /^추천 상품 묶음/ });
    const chips = within(chipList).getAllByRole("listitem").map((node) => clean(node.textContent));
    expect(chips).toEqual(["농·축·수산물 TOP 2", "가공식품 TOP 2", "건강식품 TOP 2", "판매 기록 · 지금 공급가 기준"]);
    expect(within(chipList).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["#pk-group-fresh", "#pk-group-processed", "#pk-group-health"]);
    expect(clean(document.querySelector(".pk-hero-facts")?.textContent)).toContain("추천 기간12월 21일(월) ~ 12월 27일(일)");
    expect(clean(document.querySelector(".pk-hero-facts")?.textContent)).toContain("12/25 20:29");

    const fresh = sectionOf("농·축·수산물");
    expect(fresh.id).toBe("pk-group-fresh");
    expect(clean(fresh.querySelector(".pk-section-count")?.textContent)).toBe("TOP 2");
    // 묶음 슬라이드: 카드는 옆으로 넘기는 칸(.pk-track) 안 — 화면 크기가 없는 시험 화면에서는 넘칠 카드가 없어 화살표·점 없음
    const freshTrack = fresh.querySelector(".pk-track");
    expect(freshTrack?.id).toBe("pk-track-fresh");
    expect(Array.from(freshTrack?.children ?? []).map((node) => node.matches("article.pk-card"))).toEqual([true, true]);
    expect(fresh.querySelector(".pk-slide-btn")).toBeNull();
    expect(fresh.querySelector(".pk-dots")).toBeNull();
    expect(cardTitles(fresh)).toEqual(["부사 사과", "제주 고등어 10미"]);
    const apple = cardOf(fresh, "부사 사과");
    expect(clean(apple.querySelector(".pk-rank")?.textContent)).toBe("01");
    expect(apple.querySelector(".pk-rank")?.className).toContain("is-top");
    expect(within(apple).getAllByRole("listitem").map((node) => clean(node.textContent))).toEqual(["최근 7일 판매 1위", "가격 인하"]);
    expect(clean(apple.querySelector(".pk-card-note")?.textContent)).toBe("이번 주 가장 많이 나갔어요");
    expect(clean(apple.querySelector(".pk-card-facts")?.textContent)).toBe("🥕 농산 · 경북 청송");
    expect(clean(apple.querySelector(".pk-card-options")?.textContent)).toMatch(/^옵션 2개/);
    expect(clean(apple.querySelector(".pk-card-count")?.textContent)).toBe("옵션 2");
    // 옵션 묶음: 가장 낮은 판매중 옵션 기준 "부터" + 내리기 전 가격(옵션 기준보다 높을 때)
    const applePrices = clean(apple.querySelector(".pk-prices")?.textContent);
    expect(applePrices).toContain("내리기 전 12,000원");
    expect(applePrices).toContain("10,000원부터");
    expect(applePrices).toContain("9,000원부터");
    expect(apple.querySelector(".pk-card-status")).toBeNull();
    const order = within(apple).getByRole("link", { name: /도매몰에서 주문/ });
    expect(order.getAttribute("href")).toBe(PUBLIC_SHOP_URL);
    expect(order.getAttribute("target")).toBe("_blank");

    const mackerel = cardOf(fresh, "제주 고등어 10미");
    expect(clean(mackerel.querySelector(".pk-rank")?.textContent)).toBe("02");
    expect(clean(mackerel.querySelector(".pk-prices")?.textContent)).not.toContain("내리기 전");
    expect(clean(mackerel.querySelector(".pk-prices")?.textContent)).not.toContain("부터");
    expect(clean(mackerel.querySelector(".pk-courier")?.textContent)).toBe("CJ대한통운");
    expect(mackerel.querySelector(".pk-card-count")).toBeNull();

    const processed = sectionOf("가공식품");
    expect(processed.id).toBe("pk-group-processed");
    expect(processed.querySelector(".pk-track")?.id).toBe("pk-track-processed");
    expect(cardTitles(processed)).toEqual(["포기김치 5kg", "일본 말차 파우더 100g"]);
    const health = sectionOf("건강식품");
    expect(health.id).toBe("pk-group-health");
    expect(health.querySelector(".pk-track")?.id).toBe("pk-track-health");
    expect(clean(health.querySelector(".pk-section-head p")?.textContent)).toBe(PICK_GROUPS.health.lead);
    const ginseng = cardOf(health, "6년근 홍삼정 240g");
    expect(clean(ginseng.querySelector(".pk-rank")?.textContent)).toBe("01");
    expect(ginseng.className).toContain("is-sold_out");
    expect(clean(ginseng.querySelector(".pk-card-status")?.textContent)).toBe("품절 · 주문 불가");
    expect(ginseng.querySelector(".pk-price-box")?.className).toContain("is-muted");

    // 지난 추천: 회차 기간(월요일부터 그 주 일요일까지 — 예전 2주 간격 회차도 한 주로) · 지금 회차는 표시만, 다른 회차는 그 주소로
    const past = screen.getByRole("navigation", { name: "지난 추천" });
    const links = within(past).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/pick?set=20261221", "/pick?set=20261207"]);
    expect(links.map((link) => clean(link.querySelector("b")?.textContent))).toEqual(["12.21(월) ~ 12.27(일)", "12.7(월) ~ 12.13(일)"]);
    expect(links[0].getAttribute("aria-current")).toBe("page");
    expect(links[1].getAttribute("aria-current")).toBeNull();
    expect(clean(document.querySelector(".pk-disclaimer")?.textContent)).toContain("12/25 20:29 기준");
    expect(clean(document.querySelector(".pk-disclaimer")?.textContent)).toContain("주문 기록(최근 7일)");
    expect(screen.queryByRole("note")).toBeNull();

    unmount();
    expect(document.title).toBe(previousTitle);
  });

  it("주소의 회차·미리보기를 서버에 넘기고, 게시 전 회차는 미리보기 안내를 보인다", async () => {
    const calls = stubPicks(() => json({ ok: true, data: view({ issue: { ...view().issue, published: false } }) }));
    renderAt("/pick?set=20261221&preview=1");
    expect(await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" })).toBeTruthy();
    expect(calls).toEqual(["/api/catalog/picks?set=20261221&preview=1"]);
    expect(clean(screen.getByRole("note").textContent)).toContain("게시 전 미리보기예요");
  });

  it("주소의 회차를 볼 수 없으면 최신 추천을 보여 준다는 안내", async () => {
    stubPicks(() => json({ ok: true, data: view({ requested: "20261109", fallback: true }) }));
    renderAt("/pick?set=20261109");
    const note = await screen.findByRole("note");
    expect(pickRoundPeriodText("20261109")).toBe("11.9(월) ~ 11.15(일)");
    expect(clean(note.textContent)).toBe("11.9(월) ~ 11.15(일) 추천은 지금 볼 수 없어 최신 추천을 보여 드려요.");
  });

  it("자동 추천(오늘이 든 게시 회차 없음)이어도 머리는 '주간 추천 TOP 10' · 추천 방식 '최근 7일 판매 순위'", async () => {
    stubPicks(() => json({ ok: true, data: view({ mode: "auto", issue: null, requested: null, issues: [], title: "지금 가장 잘 나가는 상품만 골랐어요" }) }));
    renderAt("/pick");
    expect(await screen.findByRole("heading", { level: 1, name: "지금 가장 잘 나가는 상품만 골랐어요" })).toBeTruthy();
    expect(clean(document.querySelector(".pk-eyebrow")?.textContent)).toBe("두고푸드 PICK · 주간 추천 TOP 10");
    expect(clean(document.querySelector(".pk-hero-facts")?.textContent)).toContain("추천 방식최근 7일 판매 순위");
    expect(screen.queryByRole("navigation", { name: "지난 추천" })).toBeNull();
  });

  it("가격 잠금이면 가격 대신 로그인 안내(내리기 전 가격도 숨김)", async () => {
    stubPicks(() => json({ ok: true, data: view({ pricesLocked: true }) }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    await waitFor(() => expect(document.querySelectorAll(".price-locked").length).toBe(6));
    expect(document.querySelector(".pk-prices")).toBeNull();
    expect(document.body.textContent).not.toContain("12,000원");
    expect(document.body.textContent).toContain("공급가는 로그인 후 보여요");
  });

  it("배송 표시: 건강식품은 카드마다 국내 배송/해외 배송 + 묶음 머리에 나눠 센 수 · 다른 묶음은 해외 배송일 때만", async () => {
    stubPicks(() => json({ ok: true, data: view() }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    const badgeOf = (card: HTMLElement) => card.querySelector(".pk-deliv");

    const health = sectionOf("건강식품");
    const ginseng = cardOf(health, "6년근 홍삼정 240g");
    const rhodiola = cardOf(health, "로디올라 60캡슐");
    // 홍삼정: 서버 배송 값이 없으면 상품 배송유형(국내) · 로디올라: 서버가 정한 해외 배송
    expect(clean(badgeOf(ginseng)?.textContent)).toBe("국내 배송");
    expect(badgeOf(ginseng)?.className).toContain("is-domestic");
    expect(clean(badgeOf(rhodiola)?.textContent)).toBe("해외 배송");
    expect(badgeOf(rhodiola)?.className).toContain("is-overseas");
    // 배송 표시는 카테고리·원산지 줄과 한 칸(.pk-card-where)
    expect(badgeOf(rhodiola)?.parentElement?.className).toBe("pk-card-where");
    expect(clean(rhodiola.querySelector(".pk-card-facts")?.textContent)).toBe("✈️ 해외 건강식품");
    const sum = within(health).getByRole("list", { name: "건강식품 배송 나눠 보기" });
    expect(within(sum).getAllByRole("listitem").map((node) => clean(node.textContent))).toEqual(["국내 배송 1개", "해외 배송 1개"]);

    // 다른 묶음: 국내 상품은 표시 없음 · 해외 상품(브랜드별에 든 일본 말차)만 '해외 배송' · 나눠 보기는 건강식품만
    const processed = sectionOf("가공식품");
    expect(badgeOf(cardOf(processed, "포기김치 5kg"))).toBeNull();
    expect(clean(badgeOf(cardOf(processed, "일본 말차 파우더 100g"))?.textContent)).toBe("해외 배송");
    expect(processed.querySelector(".pk-deliv-sum")).toBeNull();
    const fresh = sectionOf("농·축·수산물");
    expect(fresh.querySelector(".pk-deliv")).toBeNull();
    expect(fresh.querySelector(".pk-deliv-sum")).toBeNull();
  });

  it("배송 표시: 예전 서버 응답(카드 배송 값 없음)이면 상품 배송유형으로 · TOP 10 건강식품은 국내 6개 · 해외 4개", async () => {
    const old = view();
    for (const section of old.sections) for (const entry of section.items) delete entry.delivery;
    stubPicks(() => json({ ok: true, data: old }), () => json({ ok: true, data: topTenView() }));
    const { unmount } = renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    expect(clean(cardOf(sectionOf("건강식품"), "로디올라 60캡슐").querySelector(".pk-deliv")?.textContent)).toBe("해외 배송");
    expect(clean(cardOf(sectionOf("가공식품"), "일본 말차 파우더 100g").querySelector(".pk-deliv")?.textContent)).toBe("해외 배송");
    unmount();

    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    const health = sectionOf("건강식품");
    const sum = within(health).getByRole("list", { name: "건강식품 배송 나눠 보기" });
    expect(within(sum).getAllByRole("listitem").map((node) => clean(node.textContent))).toEqual(["국내 배송 6개", "해외 배송 4개"]);
    expect(Array.from(health.querySelectorAll("article.pk-card")).map((card) => clean(card.querySelector(".pk-deliv")?.textContent))).toEqual([
      "국내 배송", "국내 배송", "국내 배송", "국내 배송", "국내 배송", "국내 배송", "해외 배송", "해외 배송", "해외 배송", "해외 배송"
    ]);
  });

  it("회원 전용: 서버가 401(SELLER_LOGIN_REQUIRED)이면 상품 없이 가입 안내 — 묶음 셋 · 로그인 / 회원가입 버튼", async () => {
    setSellerStatusForTest(sellerStatus());
    const calls = stubPicks(membersOnly);
    const asked: unknown[] = [];
    const listen = (event: Event) => asked.push((event as CustomEvent).detail);
    window.addEventListener(SELLER_LOGIN_EVENT, listen);
    try {
      renderAt("/pick");
      const title = await screen.findByRole("heading", { level: 1, name: /두고푸드에서 가장 잘 팔리는\s*TOP 10은 회원만 볼 수 있어요/ });
      expect(calls).toEqual(["/api/catalog/picks"]);
      expect(document.title).toBe("주간 추천 상품 · 두고푸드");
      const lock = title.closest("section");
      if (!lock) throw new Error("가입 안내 칸이 없습니다");
      expect(lock.className).toContain("pk-lock");
      expect(document.querySelector("main")?.className).toContain("enc-lock-page");
      expect(clean(lock.querySelector(".enc-lock-eyebrow")?.textContent)).toBe("두고푸드 PICK · 주간 추천 TOP 10 · 회원 전용");
      expect(Array.from(lock.querySelectorAll(".enc-lock-features b")).map((node) => clean(node.textContent))).toEqual(["농·축·수산물 TOP 10", "가공식품 TOP 10", "건강식품 TOP 10"]);
      // 상품·가격·불러오기 실패 안내는 하나도 없음
      expect(document.querySelectorAll("article.pk-card")).toHaveLength(0);
      expect(document.querySelector(".pk-hero")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(document.body.textContent).not.toContain("불러오지 못했어요");

      fireEvent.click(within(lock).getByRole("button", { name: "로그인 / 회원가입" }));
      fireEvent.click(within(lock).getByRole("button", { name: "회원가입하기" }));
      expect(asked).toEqual([{ reason: "picks", tab: "login" }, { reason: "picks", tab: "join" }]);
      expect(within(lock).getByRole("link", { name: "상품 단가표" }).getAttribute("href")).toBe("/");
    } finally {
      window.removeEventListener(SELLER_LOGIN_EVENT, listen);
    }
  });

  it("회원 전용: 카카오로 가입하고 동의 전이면 '가입 마무리하기' · 다른 401(관리자 로그인 만료 등)은 불러오기 실패 안내", async () => {
    setSellerStatusForTest(sellerStatus({ member: {
      id: "m-1", provider: "kakao", username: null, name: null, nickname: "해남농부", email: null, phone: null, profileImage: null,
      tempPassword: false, consented: false, marketingAgreed: false, channelRelation: null, createdAt: "2026-12-26T00:00:00.000Z"
    } }));
    stubPicks(membersOnly, () => json({ ok: false, error: { code: "UNAUTHORIZED", message: "다시 로그인해 주세요." } }, 401));
    const asked: unknown[] = [];
    const listen = (event: Event) => asked.push((event as CustomEvent).detail);
    window.addEventListener(SELLER_LOGIN_EVENT, listen);
    try {
      const { unmount } = renderAt("/pick");
      expect(await screen.findByRole("heading", { level: 1, name: /가입 마무리만 하면\s*바로 볼 수 있어요/ })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "로그인 / 회원가입" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "가입 마무리하기" }));
      expect(asked).toEqual([{ reason: "picks" }]);
      unmount();

      renderAt("/pick");
      const alert = await screen.findByRole("alert");
      expect(clean(alert.textContent)).toContain("다시 로그인해 주세요.");
      expect(document.querySelector(".pk-lock")).toBeNull();
    } finally {
      window.removeEventListener(SELLER_LOGIN_EVENT, listen);
    }
  });

  it("칸은 손가락으로 밀리지 않음(CSS): 슬라이드 칸 overflow hidden · 화살표는 휴대폰에서도 보임", () => {
    // 설명(/* */)은 빼고 규칙만 봄
    const css = readFileSync(path.resolve(__dirname, "../pages/catalog/monthly-picks.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string, from = 0) => {
      const start = css.indexOf(`${selector} {`, from);
      if (start < 0) throw new Error(`${selector} 규칙이 없습니다`);
      return css.slice(start, css.indexOf("}", start));
    };
    expect(rule(".pk-track")).toMatch(/overflow(-x)?:\s*hidden/);
    expect(css).not.toMatch(/\.pk-track[^{}]*\{[^}]*overflow(-x)?:\s*(auto|scroll)/);
    // 휴대폰(640px 아래)에서도 화살표를 숨기지 않음
    expect(css).not.toMatch(/\.pk-slide-btn[^{}]*\{[^}]*display:\s*none/);
  });

  it("불러오지 못하면 이유와 '다시 불러오기' → 다시 부르면 화면", async () => {
    const calls = stubPicks(
      () => json({ ok: false, error: { code: "INTERNAL", message: "추천 상품을 잠시 불러오지 못했어요." } }, 500),
      () => json({ ok: true, data: view() })
    );
    renderAt("/pick");
    const alert = await screen.findByRole("alert");
    expect(clean(alert.textContent)).toContain("추천 상품을 불러오지 못했어요");
    expect(clean(alert.textContent)).toContain("추천 상품을 잠시 불러오지 못했어요.");
    expect(within(alert).getByRole("link", { name: "전체 상품 단가표" }).getAttribute("href")).toBe("/");
    fireEvent.click(within(alert).getByRole("button", { name: /다시 불러오기/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" })).toBeTruthy();
    expect(calls).toHaveLength(2);
  });

  it("그릴 상품이 없으면 준비 중 안내(묶음 칩 없음)", async () => {
    stubPicks(() => json({ ok: true, data: view({ sections: [{ key: "fresh", label: "농·축·수산물", lead: "", items: [item("gone", "fresh", 1)] }] }) }));
    renderAt("/pick");
    expect(await screen.findByRole("heading", { level: 2, name: "이번 추천 상품을 준비하고 있어요" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: /^추천 상품 묶음/ })).toBeNull();
    expect(document.querySelectorAll("article.pk-card")).toHaveLength(0);
  });

  it("묶음마다 TOP 10: 순위 01~10 · 1~3위만 강조 · 칩 'TOP 10' · 칩을 누르면 그 묶음으로 옮기고 포커스", async () => {
    stubPicks(() => json({ ok: true, data: topTenView() }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });

    const chipList = screen.getByRole("list", { name: /^추천 상품 묶음/ });
    expect(within(chipList).getAllByRole("listitem").map((node) => clean(node.textContent))).toEqual(["농·축·수산물 TOP 10", "가공식품 TOP 10", "건강식품 TOP 10", "판매 기록 · 지금 공급가 기준"]);
    const fresh = sectionOf("농·축·수산물");
    const processed = sectionOf("가공식품");
    const health = sectionOf("건강식품");
    for (const section of [fresh, processed, health]) expect(clean(section.querySelector(".pk-section-count")?.textContent)).toBe("TOP 10");
    expect(document.querySelectorAll("article.pk-card")).toHaveLength(30);
    // 10개 모두 묶음 슬라이드 한 줄(.pk-track) 안 — 화살표로 옆으로 넘겨 봄
    for (const section of [fresh, processed, health]) expect(section.querySelectorAll(".pk-track > article.pk-card")).toHaveLength(10);
    const ranks = Array.from(fresh.querySelectorAll(".pk-rank"));
    expect(ranks.map((node) => clean(node.textContent))).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]);
    expect(ranks.map((node) => node.classList.contains("is-top"))).toEqual([true, true, true, false, false, false, false, false, false, false]);
    expect(cardTitles(processed)[9]).toBe("재래 된장 10병");
    expect(cardTitles(health)[9]).toBe("콜라겐 10박스");

    // 칩 → 그 묶음으로(주소 #는 바꾸지 않고 옮긴 뒤 묶음에 포커스 — 다음 Tab은 그 묶음 카드부터)
    const scrolled: Element[] = [];
    const scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this); });
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: scrollIntoView });
    try {
      fireEvent.click(within(chipList).getByRole("link", { name: /^건강식품/ }));
      expect(scrolled).toEqual([health]);
      expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
      expect(document.activeElement).toBe(health);
      fireEvent.click(within(chipList).getByRole("link", { name: /^가공식품/ }));
      expect(scrolled).toEqual([health, processed]);
      expect(document.activeElement).toBe(processed);
      fireEvent.click(within(chipList).getByRole("link", { name: /농·축·수산물/ }));
      expect(scrolled).toEqual([health, processed, fresh]);
      expect(document.activeElement).toBe(fresh);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original);
      else delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("묶음 슬라이드: 카드가 넘치면 좌우 화살표·점 — 다음은 다 보이는 마지막 카드 다음 · 끝이면 흐리게 · 넘긴 뒤 화면 읽기 안내", async () => {
    stubPicks(() => json({ ok: true, data: topTenView() }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    const fresh = sectionOf("농·축·수산물");
    const track = fresh.querySelector<HTMLElement>(".pk-track");
    if (!track) throw new Error("슬라이드 칸이 없습니다");
    // PC 1200px 본문: 칸 폭 1220(양옆 안쪽 여백 10) · 카드 388 · 사이 18 → 3장씩 보임 · 끝까지 넘기면 2842
    const layout = { scrollLeft: 0 };
    const maxScroll = 4062 - 1220;
    Object.defineProperty(track, "clientWidth", { configurable: true, get: () => 1220 });
    Object.defineProperty(track, "scrollWidth", { configurable: true, get: () => 4062 });
    Object.defineProperty(track, "scrollLeft", { configurable: true, get: () => layout.scrollLeft, set: (value: number) => { layout.scrollLeft = value; } });
    Array.from(track.children).forEach((card, index) => {
      Object.defineProperty(card, "offsetLeft", { configurable: true, get: () => 10 + index * 406 });
      Object.defineProperty(card, "offsetWidth", { configurable: true, get: () => 388 });
    });
    const scrollTo = vi.fn((options: ScrollToOptions) => {
      layout.scrollLeft = Math.min(maxScroll, Math.max(0, options.left ?? 0));
      track.dispatchEvent(new Event("scroll"));
    });
    Object.defineProperty(track, "scrollTo", { configurable: true, value: scrollTo });
    window.dispatchEvent(new Event("resize"));

    const prev = await within(fresh).findByRole("button", { name: "농·축·수산물 앞 순위 보기" });
    const next = within(fresh).getByRole("button", { name: "농·축·수산물 다음 순위 보기" });
    const onDots = () => Array.from(fresh.querySelectorAll(".pk-dots span")).flatMap((dot, index) => (dot.classList.contains("is-on") ? [index + 1] : []));
    expect(fresh.querySelector(".pk-slider")?.classList.contains("is-scrollable")).toBe(true);
    expect(next.getAttribute("aria-controls")).toBe("pk-track-fresh");
    expect(prev.getAttribute("aria-disabled")).toBe("true");
    expect(prev.className).toContain("is-off");
    expect(next.getAttribute("aria-disabled")).toBe("false");
    expect(fresh.querySelectorAll(".pk-dots span")).toHaveLength(10);
    expect(onDots()).toEqual([1, 2, 3]);
    // 처음 열 때는 화면 읽기 안내 없음 · 넘칠 카드가 없는 다른 묶음은 화살표 없음
    expect(clean(fresh.querySelector(".pk-sr")?.textContent)).toBe("");
    expect(sectionOf("건강식품").querySelector(".pk-slide-btn")).toBeNull();

    // 맨 앞에서 '앞'은 아무 일 없음(버튼은 그대로 — 포커스가 사라지지 않게 disabled 대신 aria-disabled)
    fireEvent.click(prev);
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(next);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 1218 }));
    await waitFor(() => expect(onDots()).toEqual([4, 5, 6]));
    expect(prev.getAttribute("aria-disabled")).toBe("false");
    await waitFor(() => expect(clean(fresh.querySelector(".pk-sr")?.textContent)).toBe("농·축·수산물 4~6위를 보고 있어요(전체 10개)"));

    fireEvent.click(next);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 2436 }));
    await waitFor(() => expect(onDots()).toEqual([7, 8, 9]));
    // 10위 카드로 — 끝까지만 넘어가 08~10 · '다음' 흐리게
    fireEvent.click(next);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 3654 }));
    await waitFor(() => expect(onDots()).toEqual([8, 9, 10]));
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(next.className).toContain("is-off");
    fireEvent.click(next);
    expect(scrollTo).toHaveBeenCalledTimes(3);
    // 앞으로는 보이는 수(3장)만큼 → 05~07
    fireEvent.click(prev);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 1624 }));
    await waitFor(() => expect(onDots()).toEqual([5, 6, 7]));
    expect(next.getAttribute("aria-disabled")).toBe("false");
    await waitFor(() => expect(clean(fresh.querySelector(".pk-sr")?.textContent)).toBe("농·축·수산물 5~7위를 보고 있어요(전체 10개)"));

    // 화살표 없이 넘어가면(손가락으로는 밀리지 않지만 Tab으로 가려진 카드의 버튼에 가면 브라우저가 옮겨 줌) 점만 바뀌고
    // 화면 읽기 안내는 그대로(화살표를 누를 때마다 한 번만)
    layout.scrollLeft = 2436;
    track.dispatchEvent(new Event("scroll"));
    await waitFor(() => expect(onDots()).toEqual([7, 8, 9]));
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(clean(fresh.querySelector(".pk-sr")?.textContent)).toBe("농·축·수산물 5~7위를 보고 있어요(전체 10개)");
    fireEvent.click(next);
    await waitFor(() => expect(onDots()).toEqual([8, 9, 10]));
    await waitFor(() => expect(clean(fresh.querySelector(".pk-sr")?.textContent)).toBe("농·축·수산물 8~10위를 보고 있어요(전체 10개)"));
  });

  it("묶음 슬라이드: 넘어가는 동안 또 누르면 가는 곳에서부터 셈 — 같은 칸으로 다시 가지 않고 안내는 다 넘어간 뒤 순위", async () => {
    stubPicks(() => json({ ok: true, data: topTenView() }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    const fresh = sectionOf("농·축·수산물");
    const track = fresh.querySelector<HTMLElement>(".pk-track");
    if (!track) throw new Error("슬라이드 칸이 없습니다");
    const layout = { scrollLeft: 0 };
    Object.defineProperty(track, "clientWidth", { configurable: true, get: () => 1220 });
    Object.defineProperty(track, "scrollWidth", { configurable: true, get: () => 4062 });
    Object.defineProperty(track, "scrollLeft", { configurable: true, get: () => layout.scrollLeft, set: (value: number) => { layout.scrollLeft = value; } });
    Array.from(track.children).forEach((card, index) => {
      Object.defineProperty(card, "offsetLeft", { configurable: true, get: () => 10 + index * 406 });
      Object.defineProperty(card, "offsetWidth", { configurable: true, get: () => 388 });
    });
    // 부드럽게 넘어가는 중을 흉내: 누를 때마다 200px만 옮겨 가고 멈춤(다 넘어가기 전 — 중간 카드만 다 보임)
    const scrollTo = vi.fn(() => {
      layout.scrollLeft += 200;
      track.dispatchEvent(new Event("scroll"));
    });
    Object.defineProperty(track, "scrollTo", { configurable: true, value: scrollTo });
    window.dispatchEvent(new Event("resize"));

    const next = await within(fresh).findByRole("button", { name: "농·축·수산물 다음 순위 보기" });
    const onDots = () => Array.from(fresh.querySelectorAll(".pk-dots span")).flatMap((dot, index) => (dot.classList.contains("is-on") ? [index + 1] : []));
    const spoken = () => clean(fresh.querySelector(".pk-sr")?.textContent);
    fireEvent.click(next);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 1218 }));
    // 안내는 누르자마자 다 넘어간 뒤 보일 순위(움직이는 중간 카드가 아님)
    expect(spoken()).toBe("농·축·수산물 4~6위를 보고 있어요(전체 10개)");
    await waitFor(() => expect(onDots()).toEqual([2, 3]));
    // 아직 2~3위에 있어도 가는 곳(4~6위) 다음 → 7위 칸으로(같은 칸으로 다시 가지 않음)
    fireEvent.click(next);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 2436 }));
    expect(spoken()).toBe("농·축·수산물 7~9위를 보고 있어요(전체 10개)");
    fireEvent.click(next);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 3654 }));
    expect(spoken()).toBe("농·축·수산물 8~10위를 보고 있어요(전체 10개)");
    // 끝으로 가는 중이면 '다음'을 또 눌러도 더 가지 않음
    fireEvent.click(next);
    expect(scrollTo).toHaveBeenCalledTimes(3);
    // 앞으로는 가는 곳(8~10위)에서 보이는 수만큼 → 5~7위
    fireEvent.click(within(fresh).getByRole("button", { name: "농·축·수산물 앞 순위 보기" }));
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ left: 1624 }));
    expect(spoken()).toBe("농·축·수산물 5~7위를 보고 있어요(전체 10개)");
  });

  it("'옵션·배송 확인'은 공개 단가표와 같은 옵션 팝업을 연다", async () => {
    stubPicks(() => json({ ok: true, data: view() }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    const apple = cardOf(sectionOf("농·축·수산물"), "부사 사과");
    fireEvent.click(within(apple).getByRole("button", { name: "옵션·배송 확인" }));
    const dialog = await screen.findByRole("dialog");
    expect(clean(dialog.textContent)).toContain("부사 사과");
  });
});

// 메인 홈 TOP 10 배너(2026-12-26 세 번째 요청 "메인 화면 빨간 부분에 '두고푸드에서 가장 잘 팔리는 TOP 10' — 회원 가입 유도")
describe("메인 홈 TOP 10 배너(PickTopBanner)", () => {
  const renderBanner = () => render(<MemoryRouter><PickTopBanner /></MemoryRouter>);
  const bannerOf = () => {
    const banner = screen.getByRole("heading", { level: 2, name: /두고푸드에서 가장 잘 팔리는\s*TOP 10/ }).closest("section");
    if (!banner) throw new Error("배너가 없습니다");
    return banner as HTMLElement;
  };

  it("회원(볼 수 있음)이면 'TOP 10 보러 가기' → /pick · 묶음 셋 · 잠금 표시 없음", () => {
    setSellerStatusForTest(sellerStatus({ canSeePicks: true }));
    renderBanner();
    const banner = bannerOf();
    expect(banner.className).not.toContain("is-locked");
    expect(Array.from(banner.querySelectorAll(".ptb-groups li")).map((node) => clean(node.textContent))).toEqual(["농·축·수산물 TOP 10", "가공식품 TOP 10", "건강식품 TOP 10"]);
    expect(clean(banner.querySelector(".ptb-eyebrow")?.textContent)).toBe("두고푸드 PICK · 주간 추천");
    expect(within(banner).queryByText("회원 전용")).toBeNull();
    expect(within(banner).getByRole("link", { name: "TOP 10 보러 가기" }).getAttribute("href")).toBe("/pick");
  });

  it("회원이 아니면 '회원 전용' · '로그인·회원가입하고 보기'(가는 곳은 /pick — 그 화면이 가입 안내) · 가입 마무리 전이면 '가입 마무리하고 보기'", () => {
    setSellerStatusForTest(sellerStatus());
    const { unmount } = renderBanner();
    const banner = bannerOf();
    expect(banner.className).toContain("is-locked");
    expect(within(banner).getByText("회원 전용")).toBeTruthy();
    expect(clean(banner.querySelector(".ptb-note")?.textContent)).toContain("회원만 볼 수 있어요");
    expect(within(banner).getByRole("link", { name: "로그인·회원가입하고 보기" }).getAttribute("href")).toBe("/pick");
    unmount();

    setSellerStatusForTest(sellerStatus({ member: {
      id: "m-1", provider: "kakao", username: null, name: null, nickname: "해남농부", email: null, phone: null, profileImage: null,
      tempPassword: false, consented: false, marketingAgreed: false, channelRelation: null, createdAt: "2026-12-26T00:00:00.000Z"
    } }));
    renderBanner();
    expect(within(bannerOf()).getByRole("link", { name: "가입 마무리하고 보기" }).getAttribute("href")).toBe("/pick");
  });

  it("회원 상태를 읽지 못하면 잠금 표시 없이 'TOP 10 보러 가기'(잠겼는지는 /pick이 서버 답으로 정함)", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      asked.push(new URL(String(input), "https://doogofood.site").pathname);
      return json({ ok: false }, 503);
    }));
    renderBanner();
    await waitFor(() => expect(asked).toContain("/api/seller-auth/me"));
    const banner = bannerOf();
    expect(banner.className).not.toContain("is-locked");
    expect(within(banner).queryByText("회원 전용")).toBeNull();
    expect(within(banner).getByRole("link", { name: "TOP 10 보러 가기" }).getAttribute("href")).toBe("/pick");
  });
});

describe("묶음 슬라이드 계산(보이는 카드 · 화살표가 옮겨 갈 카드)", () => {
  // 카드 count장 · 칸 폭 client · 안쪽 여백 inset · 카드 폭 width · 사이 gap
  const metrics = (scrollLeft: number, { count = 10, client = 1220, inset = 10, width = 388, gap = 18 } = {}): PickSlideMetrics => {
    const starts = Array.from({ length: count }, (_, index) => inset + index * (width + gap));
    return { scrollLeft, clientWidth: client, scrollWidth: inset * 2 + count * width + (count - 1) * gap, starts, widths: starts.map(() => width) };
  };

  it("PC 3장: 01~03 → 04~06 → 07~09 → 08~10(끝) · 앞으로는 보이는 수만큼", () => {
    const start = pickSlideState(metrics(0));
    expect(start).toEqual({ overflow: true, canPrev: false, canNext: true, first: 0, last: 2 });
    expect(pickSlideTarget(start, 10, 1)).toBe(3);
    expect(pickSlideTarget(start, 10, -1)).toBe(0);
    const second = pickSlideState(metrics(1218));
    expect(second).toEqual({ overflow: true, canPrev: true, canNext: true, first: 3, last: 5 });
    expect(pickSlideTarget(second, 10, 1)).toBe(6);
    expect(pickSlideTarget(second, 10, -1)).toBe(0);
    const third = pickSlideState(metrics(2436));
    expect([third.first, third.last]).toEqual([6, 8]);
    expect(pickSlideTarget(third, 10, 1)).toBe(9);
    const end = pickSlideState(metrics(2842));
    expect(end).toEqual({ overflow: true, canPrev: true, canNext: false, first: 7, last: 9 });
    expect(pickSlideTarget(end, 10, 1)).toBe(9);
    expect(pickSlideTarget(end, 10, -1)).toBe(4);
  });

  it("태블릿 2장 · 휴대폰 1장(+ 다음 카드 살짝) · 손가락으로 옮기는 중이면 왼쪽 끝에 가까운 카드", () => {
    // 태블릿 820: 본문 780 · 칸 800(여백 10) · 카드 383 · 사이 14
    const tablet = pickSlideState(metrics(0, { client: 800, width: 383, gap: 14 }));
    expect([tablet.first, tablet.last, tablet.canNext]).toEqual([0, 1, true]);
    expect(pickSlideTarget(tablet, 10, 1)).toBe(2);
    // 휴대폰 390: 칸 390(화면 끝까지 · 여백 12) · 카드 84% = 307 · 사이 12
    const phone = { client: 390, inset: 12, width: 307, gap: 12 };
    const first = pickSlideState(metrics(0, phone));
    expect([first.first, first.last]).toEqual([0, 0]);
    expect(pickSlideTarget(first, 10, 1)).toBe(1);
    expect([pickSlideState(metrics(150, phone)).first, pickSlideState(metrics(150, phone)).last]).toEqual([0, 0]);
    expect([pickSlideState(metrics(250, phone)).first, pickSlideState(metrics(250, phone)).last]).toEqual([1, 1]);
  });

  it("다 들어가면(예전 3개 회차 PC) 화살표 없음 · 한 장뿐이면 넘길 것 없음 · 카드가 없으면 빈 상태", () => {
    expect(pickSlideState(metrics(0, { count: 3 }))).toEqual({ overflow: false, canPrev: false, canNext: false, first: 0, last: 2 });
    expect(pickSlideState(metrics(0, { count: 1, client: 300, width: 400 })).overflow).toBe(false);
    expect(pickSlideState({ scrollLeft: 0, clientWidth: 1220, scrollWidth: 1220, starts: [], widths: [] })).toEqual({ overflow: false, canPrev: false, canNext: false, first: 0, last: 0 });
  });

  it("화면 읽기 안내: 보이는 순위 범위 · 한 장이면 그 순위", () => {
    expect(pickSlideAnnounce("농·축·수산물", { overflow: true, canPrev: true, canNext: true, first: 3, last: 5 }, 10)).toBe("농·축·수산물 4~6위를 보고 있어요(전체 10개)");
    expect(pickSlideAnnounce("건강식품", { overflow: true, canPrev: true, canNext: true, first: 3, last: 3 }, 10)).toBe("건강식품 4위를 보고 있어요(전체 10개)");
  });
});

describe("추천 상품 화면 글자 도우미", () => {
  it("가격·품절 기준 시각은 한국 시각 '월/일 시:분'", () => {
    expect(pickStampText("2026-12-25T11:29:00Z")).toBe("12/25 20:29");
    expect(pickStampText("2026-12-31T15:05:00Z")).toBe("1/1 00:05");
    expect(pickStampText("잘못된 값")).toBe("");
  });

  it("옵션 줄은 이름 3개까지 + '외'", () => {
    expect(pickOptionLine(["5kg", "10kg", "15kg", "20kg"])).toBe("옵션 4개 · 5kg · 10kg · 15kg 외");
    expect(pickOptionLine([" 5kg ", "10kg"])).toBe("옵션 2개 · 5kg · 10kg");
    expect(pickOptionLine(["", " "])).toBe("옵션 2개");
  });
});
