// 공개 '격주 추천 상품'(/pick, 2026-12-25 관리자 요청 "단톡방에 카톡으로 보내는 추천 — 농·축·수산물 3개 + 가공·건강식품 3개",
// 같은 날 "2주 단위로, 매주 월요일에 보내게", 2026-12-26 "TOP 10으로 — 카테고리는 똑같이 두 묶음"). 서버 응답(/api/catalog/picks)을 흉내 내
// 화면을 그립니다: 머리(회차 기간 = 월요일부터 2주 · 묶음 칩 'TOP N' → 누르면 그 묶음으로) · 묶음마다 카드(순위(1~3위 강조)·추천 이유·메모·
// 가격·내리기 전 가격·품절) · 지난 추천(회차 기간) · 미리보기/다른 회차 안내 · 자동 추천(최근 2주) · 가격 잠금 · 불러오기 실패 → 다시 ·
// 비어 있음 · 옵션 팝업 · 묶음마다 TOP 10.
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { pickRoundPeriodText } from "@repo/shared/monthly-picks";
import { MonthlyPicksPage, pickOptionLine, pickStampText } from "@/pages/catalog/MonthlyPicks";
import { notePricesLocked } from "@/lib/price-lock";
import { PUBLIC_SHOP_URL } from "@/lib/public-menu";

const categories = [
  { id: "c-farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 1, isActive: true },
  { id: "c-sea", name: "🐟 수산", shippingType: "domestic", sortOrder: 2, isActive: true },
  { id: "c-health", name: "💊 국내 건강식품", shippingType: "domestic", sortOrder: 3, isActive: true }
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
  product("ginseng", "6년근 홍삼정 240g", "c-health", 52000, 48000, { isSoldOut: true })
];
const groups = [{ id: "g-apple", name: "부사 사과", imageUrl: null, categoryId: "c-farm", productIds: ["apple5", "apple10"] }];

type Item = { productId: string; group: "fresh" | "processed"; rank: number; note: string; reasons: Array<{ kind: string; label: string }>; previousPrice: number | null; status: string };
const item = (productId: string, group: Item["group"], rank: number, extra: Partial<Item> = {}): Item => ({
  productId, group, rank, note: "", reasons: [], previousPrice: null, status: "on_sale", ...extra
});

function view(extra: Record<string, unknown> = {}) {
  return {
    mode: "issue",
    // 회차 = 2026-12-21(월) ~ 2027-01-03(일) · 오늘 12/25가 든 게시 회차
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
            note: "2주 동안 가장 많이 나갔어요",
            reasons: [{ kind: "two_week_rank", label: "최근 2주 판매 1위" }, { kind: "price_down", label: "가격 인하" }],
            previousPrice: 12000
          }),
          item("mackerel", "fresh", 2, { reasons: [{ kind: "week_rank", label: "최근 7일 판매 2위" }] }),
          // 단가표에서 내린 상품(응답 products에 없음)은 카드를 그리지 않음
          item("gone", "fresh", 3)
        ]
      },
      {
        key: "processed", label: "가공·건강식품", lead: "꾸준히 다시 찾는 가공식품·건강식품",
        items: [item("ginseng", "processed", 1, { reasons: [{ kind: "in_season", label: "12월 제철" }], status: "sold_out" })]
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
  document.body.innerHTML = "";
});

describe("격주 추천 상품(/pick)", () => {
  it("머리(회차 기간)·묶음 2개·카드(순위·추천 이유·메모·가격·품절)·지난 추천을 그리고, 탭 제목을 바꾼다", async () => {
    const previousTitle = document.title;
    const calls = stubPicks(() => json({ ok: true, data: view() }));
    const { unmount } = renderAt("/pick");

    expect(await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" })).toBeTruthy();
    expect(calls).toEqual(["/api/catalog/picks"]);
    expect(document.title).toBe("격주 추천 상품 · 두고푸드");
    expect(clean(document.querySelector(".pk-eyebrow")?.textContent)).toBe("두고푸드 PICK · 12.21(월) ~ 1.3(일)");
    expect(screen.getByText("이번 회차 단톡방 추천이에요")).toBeTruthy();
    // 묶음 칩: 'TOP' + 그릴 수 있는 카드 수(내린 상품 빼고) · 누르면 그 묶음으로 가는 링크
    const chipList = screen.getByRole("list", { name: /^추천 상품 묶음/ });
    const chips = within(chipList).getAllByRole("listitem").map((node) => clean(node.textContent));
    expect(chips).toEqual(["농·축·수산물 TOP 2", "가공·건강식품 TOP 1", "판매 기록 · 지금 공급가 기준"]);
    expect(within(chipList).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["#pk-group-fresh", "#pk-group-processed"]);
    expect(clean(document.querySelector(".pk-hero-facts")?.textContent)).toContain("추천 기간12월 21일(월) ~ 1월 3일(일)");
    expect(clean(document.querySelector(".pk-hero-facts")?.textContent)).toContain("12/25 20:29");

    const fresh = sectionOf("농·축·수산물");
    expect(fresh.id).toBe("pk-group-fresh");
    expect(clean(fresh.querySelector(".pk-section-count")?.textContent)).toBe("TOP 2");
    // 1위 카드 한 줄(PC 3칸)은 마지막 줄에 카드 하나만 남을 때만 — 2개는 그대로
    expect(fresh.querySelector(".pk-grid")?.classList.contains("has-lead")).toBe(false);
    expect(cardTitles(fresh)).toEqual(["부사 사과", "제주 고등어 10미"]);
    const apple = cardOf(fresh, "부사 사과");
    expect(clean(apple.querySelector(".pk-rank")?.textContent)).toBe("01");
    expect(apple.querySelector(".pk-rank")?.className).toContain("is-top");
    expect(within(apple).getAllByRole("listitem").map((node) => clean(node.textContent))).toEqual(["최근 2주 판매 1위", "가격 인하"]);
    expect(clean(apple.querySelector(".pk-card-note")?.textContent)).toBe("2주 동안 가장 많이 나갔어요");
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

    const processed = sectionOf("가공·건강식품");
    expect(processed.querySelector(".pk-grid")?.classList.contains("has-lead")).toBe(true);
    const ginseng = cardOf(processed, "6년근 홍삼정 240g");
    expect(clean(ginseng.querySelector(".pk-rank")?.textContent)).toBe("01");
    expect(ginseng.className).toContain("is-sold_out");
    expect(clean(ginseng.querySelector(".pk-card-status")?.textContent)).toBe("품절 · 주문 불가");
    expect(ginseng.querySelector(".pk-price-box")?.className).toContain("is-muted");

    // 지난 추천: 회차 기간(월요일부터 2주) · 지금 회차는 표시만, 다른 회차는 그 주소로
    const past = screen.getByRole("navigation", { name: "지난 추천" });
    const links = within(past).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/pick?set=20261221", "/pick?set=20261207"]);
    expect(links.map((link) => clean(link.querySelector("b")?.textContent))).toEqual(["12.21(월) ~ 1.3(일)", "12.7(월) ~ 12.20(일)"]);
    expect(links[0].getAttribute("aria-current")).toBe("page");
    expect(links[1].getAttribute("aria-current")).toBeNull();
    expect(clean(document.querySelector(".pk-disclaimer")?.textContent)).toContain("12/25 20:29 기준");
    expect(clean(document.querySelector(".pk-disclaimer")?.textContent)).toContain("최근 2주 · 최근 7일");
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
    expect(pickRoundPeriodText("20261109")).toBe("11.9(월) ~ 11.22(일)");
    expect(clean(note.textContent)).toBe("11.9(월) ~ 11.22(일) 추천은 지금 볼 수 없어 최신 추천을 보여 드려요.");
  });

  it("자동 추천(오늘이 든 게시 회차 없음)이면 '최근 2주 인기' · 추천 방식 '최근 2주 판매 순위'", async () => {
    stubPicks(() => json({ ok: true, data: view({ mode: "auto", issue: null, requested: null, issues: [], title: "지금 가장 잘 나가는 상품만 골랐어요" }) }));
    renderAt("/pick");
    expect(await screen.findByRole("heading", { level: 1, name: "지금 가장 잘 나가는 상품만 골랐어요" })).toBeTruthy();
    expect(clean(document.querySelector(".pk-eyebrow")?.textContent)).toBe("두고푸드 PICK · 최근 2주 인기");
    expect(clean(document.querySelector(".pk-hero-facts")?.textContent)).toContain("추천 방식최근 2주 판매 순위");
    expect(screen.queryByRole("navigation", { name: "지난 추천" })).toBeNull();
  });

  it("가격 잠금이면 가격 대신 로그인 안내(내리기 전 가격도 숨김)", async () => {
    stubPicks(() => json({ ok: true, data: view({ pricesLocked: true }) }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });
    await waitFor(() => expect(document.querySelectorAll(".price-locked").length).toBe(3));
    expect(document.querySelector(".pk-prices")).toBeNull();
    expect(document.body.textContent).not.toContain("12,000원");
    expect(document.body.textContent).toContain("공급가는 로그인 후 보여요");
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
    const freshNames = ["청송 사과", "나주 배", "성주 참외", "논산 딸기", "제주 한라봉", "해남 고구마", "완도 전복", "통영 굴", "한우 등심", "제주 갈치"];
    const healthNames = ["6년근 홍삼정", "유기농 들기름", "명란젓", "간장게장", "천마 진액", "시서스 정", "도라지청", "흑마늘 진액", "프로폴리스", "루테인"];
    const topProducts = [
      ...freshNames.map((name, index) => product(`tf${index + 1}`, `${name} ${index + 1}kg`, index < 6 ? "c-farm" : "c-sea", 10000 + index * 1000, 9000 + index * 1000)),
      ...healthNames.map((name, index) => product(`tp${index + 1}`, `${name} ${index + 1}박스`, "c-health", 20000 + index * 1000, 18000 + index * 1000))
    ];
    stubPicks(() => json({
      ok: true,
      data: view({
        sections: [
          { key: "fresh", label: "농·축·수산물", lead: "산지에서 바로 보내는 신선 상품", items: freshNames.map((_, index) => item(`tf${index + 1}`, "fresh", index + 1)) },
          { key: "processed", label: "가공·건강식품", lead: "꾸준히 다시 찾는 가공식품·건강식품", items: healthNames.map((_, index) => item(`tp${index + 1}`, "processed", index + 1)) }
        ],
        products: topProducts,
        groups: []
      })
    }));
    renderAt("/pick");
    await screen.findByRole("heading", { level: 1, name: "연말 추천 상품" });

    const chipList = screen.getByRole("list", { name: /^추천 상품 묶음/ });
    expect(within(chipList).getAllByRole("listitem").map((node) => clean(node.textContent))).toEqual(["농·축·수산물 TOP 10", "가공·건강식품 TOP 10", "판매 기록 · 지금 공급가 기준"]);
    const fresh = sectionOf("농·축·수산물");
    const processed = sectionOf("가공·건강식품");
    expect(clean(fresh.querySelector(".pk-section-count")?.textContent)).toBe("TOP 10");
    expect(clean(processed.querySelector(".pk-section-count")?.textContent)).toBe("TOP 10");
    expect(document.querySelectorAll("article.pk-card")).toHaveLength(20);
    // 10개 = PC 3칸에서 1위 카드가 한 줄 전체(1 + 3·3·3, 빈칸 없음)
    expect(fresh.querySelector(".pk-grid")?.classList.contains("has-lead")).toBe(true);
    expect(processed.querySelector(".pk-grid")?.classList.contains("has-lead")).toBe(true);
    const ranks = Array.from(fresh.querySelectorAll(".pk-rank"));
    expect(ranks.map((node) => clean(node.textContent))).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]);
    expect(ranks.map((node) => node.classList.contains("is-top"))).toEqual([true, true, true, false, false, false, false, false, false, false]);
    expect(cardTitles(processed)[9]).toBe("루테인 10박스");

    // 칩 → 그 묶음으로(주소 #는 바꾸지 않고 옮긴 뒤 묶음에 포커스 — 다음 Tab은 그 묶음 카드부터)
    const scrolled: Element[] = [];
    const scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this); });
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: scrollIntoView });
    try {
      fireEvent.click(within(chipList).getByRole("link", { name: /가공·건강식품/ }));
      expect(scrolled).toEqual([processed]);
      expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
      expect(document.activeElement).toBe(processed);
      fireEvent.click(within(chipList).getByRole("link", { name: /농·축·수산물/ }));
      expect(scrolled).toEqual([processed, fresh]);
      expect(document.activeElement).toBe(fresh);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original);
      else delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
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
