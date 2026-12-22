// 가격·품절(가격변동 /notices · 품절이슈 /sold-out) 카테고리 버튼(2026-12-22 관리자 요청 "가격·품절도 신규상품처럼 상품 카테고리") —
// 신규상품과 같은 규칙: 그 기간 전체를 카테고리마다 세어 한 건이라도 있는 카테고리만 개수와 함께, 같은 이름은 하나로, 순서는 카테고리 순서.
// 고른 카테고리는 날짜 탭 숫자·요약·목록에 함께 걸리고, 품절이슈는 배송유형을 바꾸면 '전체 카테고리'로 돌아갑니다.
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { NoticesPage, SoldOutIssuesPage } from "@/pages/catalog/PublicCatalog";

const seoulKey = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
const todayKey = seoulKey(new Date());
const yesterdayKey = seoulKey(new Date(new Date(`${todayKey}T12:00:00+09:00`).getTime() - 24 * 60 * 60 * 1000));
// 날짜 탭·요약의 날짜 글자(오늘이 아니면 "12.21(월)"처럼)
const yesterdayLabel = (() => {
  const weekday = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" }).format(new Date(`${yesterdayKey}T12:00:00+09:00`));
  return `${Number(yesterdayKey.slice(5, 7))}.${Number(yesterdayKey.slice(8, 10))}(${weekday})`;
})();
// 그날 한국 시각 정오 + 분(같은 날 안에서 순서만 다르게)
const at = (dayKey: string, minute: number) => `${dayKey}T03:${String(minute).padStart(2, "0")}:00Z`;

const categories = [
  { id: "c-farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 1, isActive: true },
  { id: "c-food", name: "🍜 식품", shippingType: "domestic", sortOrder: 2, isActive: true },
  { id: "c-health", name: "✈️ 해외 건강식품", shippingType: "overseas", sortOrder: 3, isActive: true },
  { id: "c-brand", name: "🌍 브랜드별", shippingType: "overseas", sortOrder: 4, isActive: true },
  // 그 기간에 한 건도 없는 카테고리는 버튼이 없어야 함
  { id: "c-gift", name: "🎁 선물세트", shippingType: "domestic", sortOrder: 5, isActive: true }
];
// 브랜드별(해외 1차) 아래 2차 — 국내 상품 라면이 '함께 넣은 카테고리'로 들어 있음(migration 040)
const subcategories = [{ id: "s-brand-noodle", categoryId: "c-brand", parentId: null, name: "농심", sortOrder: 1 }];

function product(id: string, name: string, categoryId: string, shippingType: "domestic" | "overseas", categoryLinks?: string[]) {
  return {
    id, productCode: `PD-${id}`, name, imageUrl: null, origin: null, aPrice: 9000, generalPrice: 10000, salePrice: null, salePriceMode: "autonomous",
    saleStartMonth: null, saleEndMonth: null, isAlwaysOnSale: true, shippingFee: "", releaseInfo: null, notes: null, optionsInfo: null, packaging: null,
    courier: null, shippingPolicyId: null, shippingType, categoryId, categoryLinks, isVisible: true, isSoldOut: false,
    createdAt: "2026-10-01 00:00:00", updatedAt: "2026-10-01 00:00:00", options: []
  };
}

const products = [
  product("apple", "사과 5kg", "c-farm", "domestic"),
  product("carrot", "당근 3kg", "c-farm", "domestic"),
  product("ramen", "라면 20봉", "c-food", "domestic", ["c-food", "s-brand-noodle"]),
  product("vitamin", "비타민C 1000", "c-health", "overseas")
];

function history(id: string, productId: string, productName: string, changedAt: string, oldPrice: number, newPrice: number) {
  return { id, productId, productName, optionId: null, optionName: null, field: "generalPrice", oldPrice, newPrice, changedBy: "admin", changedAt, productImageUrl: null };
}

// 오늘 3건(사과 인상·라면 인하·비타민 인상) · 어제 3건(당근·사과·단가표에 없는 상품)
const priceHistory = [
  history("h1", "apple", "사과 5kg", at(todayKey, 10), 10000, 11000),
  history("h2", "ramen", "라면 20봉", at(todayKey, 20), 10000, 9500),
  history("h3", "vitamin", "비타민C 1000", at(todayKey, 30), 10000, 12000),
  history("h4", "carrot", "당근 3kg", at(yesterdayKey, 10), 10000, 10500),
  history("h5", "apple", "사과 5kg", at(yesterdayKey, 20), 11000, 10800),
  history("h6", "hidden", "숨긴 상품", at(yesterdayKey, 30), 5000, 5500)
];

function issue(id: string, productId: string, productName: string, createdAt: string, extra: Record<string, unknown> = {}) {
  return { id, productId, productName, productImageUrl: null, optionId: null, optionName: null, createdAt, status: "품절", ...extra };
}

// 서버처럼 최근 것부터. 오늘: 배송유형 모르는 상품·라면·사과 / 어제: 단가표에서 숨긴 배추(기록에 실린 카테고리 🥕 농산)·비타민(해외)
const recentSoldOutIssues = [
  issue("i5", "unknown", "기록이 없는 상품", at(todayKey, 30)),
  issue("i2", "ramen", "라면 20봉", at(todayKey, 20)),
  issue("i1", "apple", "사과 5kg", at(todayKey, 10)),
  issue("i4", "cabbage", "숨긴 배추 10kg", at(yesterdayKey, 20), { shippingType: "domestic", categoryId: "c-farm", productCode: "PD-cabbage" }),
  issue("i3", "vitamin", "비타민C 1000", at(yesterdayKey, 10))
];

const catalog = { categories, subcategories, products, groups: [], notices: [], priceHistory: [], recentSoldOutIssues, settings: {}, shippingPolicies: [] };

function json(data: unknown) {
  return new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { "Content-Type": "application/json" } });
}

function stubApi() {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input), "http://localhost").pathname;
    if (path.endsWith("/api/catalog")) return json(catalog);
    if (path.endsWith("/api/catalog/price-history")) return json({ priceHistory });
    return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
  }));
}

const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const chipTexts = (group: HTMLElement) => within(group).getAllByRole("button").map((button) => clean(button.textContent));
const pressedChip = (group: HTMLElement) => within(group).getAllByRole("button").filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => clean(button.textContent));
const listedNames = () => Array.from(document.querySelectorAll(".price-change-list article.price-change-card .price-change-copy > strong")).map((node) => clean(node.textContent));
const summaryText = () => clean(document.querySelector(".price-day-summary")?.textContent);
function dayTab(label: string) {
  const tabs = screen.getAllByRole("tab");
  const tab = tabs.find((item) => clean(item.querySelector("span")?.textContent) === label);
  if (!tab) throw new Error(`날짜 탭 '${label}'이 없습니다: ${tabs.map((item) => clean(item.textContent)).join(" / ")}`);
  return tab;
}
// 날짜 탭 아래 작은 글씨(예: "3건")
const dayCount = (label: string) => clean(dayTab(label).querySelector("small")?.textContent);

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("가격변동(/notices) 카테고리 버튼", () => {
  it("최근 4일 전체를 카테고리마다 세어 있는 카테고리만 · 고르면 날짜 탭·요약·목록에 함께 걸림", async () => {
    stubApi();
    render(
      <MemoryRouter initialEntries={["/notices"]}>
        <Routes><Route path="/notices" element={<NoticesPage />} /></Routes>
      </MemoryRouter>
    );
    const group = await screen.findByRole("group", { name: "가격변동 카테고리" });
    // 사과 2번(오늘·어제)·당근 = 농산 3 · 라면은 식품과 함께 넣은 브랜드별에도 · 선물세트(0건)·숨긴 상품은 버튼 없음
    expect(chipTexts(group)).toEqual(["전체 카테고리", "🥕 농산 3", "🍜 식품 1", "✈️ 해외 건강식품 1", "🌍 브랜드별 1"]);
    expect(pressedChip(group)).toEqual(["전체 카테고리"]);
    // 처음은 오늘 탭: 3건
    await waitFor(() => expect(listedNames()).toEqual(["비타민C 1000", "라면 20봉", "사과 5kg"]));
    expect(dayCount("오늘")).toBe("3건");
    expect(dayCount("전체")).toBe("6건");
    expect(summaryText()).toMatch(/^오늘 가격변동 3건/);

    fireEvent.click(within(group).getByRole("button", { name: /🥕 농산/ }));
    expect(pressedChip(group)).toEqual(["🥕 농산 3"]);
    expect(listedNames()).toEqual(["사과 5kg"]);
    expect(summaryText()).toBe("오늘 🥕 농산 가격변동 1건 · 인상 1건 · 인하 0건");
    expect(dayCount("오늘")).toBe("1건");
    expect(dayCount("어제")).toBe("2건");
    expect(dayCount("전체")).toBe("3건");
    // 버튼 숫자는 날짜·고른 카테고리와 상관없이 그대로
    expect(chipTexts(group)).toEqual(["전체 카테고리", "🥕 농산 3", "🍜 식품 1", "✈️ 해외 건강식품 1", "🌍 브랜드별 1"]);

    fireEvent.click(dayTab("어제"));
    expect(listedNames()).toEqual(["사과 5kg", "당근 3kg"]);

    // 함께 넣은 카테고리(2차)로 든 상품도 그 1차 버튼에서 보임
    fireEvent.click(within(group).getByRole("button", { name: /🌍 브랜드별/ }));
    expect(listedNames()).toEqual([]);
    expect(clean(document.querySelector(".price-change-empty")?.textContent)).toContain(`${yesterdayLabel} 🌍 브랜드별 가격변동이 없습니다.`);
    expect(clean(document.querySelector(".price-change-empty")?.textContent)).toContain("다른 날짜 탭이나 카테고리를 눌러 확인해 주세요.");
    fireEvent.click(dayTab("오늘"));
    expect(listedNames()).toEqual(["라면 20봉"]);

    // 검색어는 고른 카테고리 안에서
    fireEvent.change(screen.getByRole("searchbox", { name: "가격변동 상품 검색" }), { target: { value: "사과" } });
    expect(listedNames()).toEqual([]);
    expect(clean(document.querySelector(".price-change-empty")?.textContent)).toContain("🌍 브랜드별에서 찾지 못했어요. 전체 카테고리를 눌러 다시 찾아보세요.");
    fireEvent.click(within(group).getByRole("button", { name: "전체 카테고리" }));
    expect(listedNames()).toEqual(["사과 5kg"]);
    expect(summaryText()).toMatch(/^오늘 가격변동 1건/);

    // 전체 카테고리 · 전체 기간이면 단가표에 없는 상품의 가격변동도 그대로
    fireEvent.change(screen.getByRole("searchbox", { name: "가격변동 상품 검색" }), { target: { value: "" } });
    fireEvent.click(dayTab("전체"));
    expect(dayCount("전체")).toBe("6건");
    // 한 쪽 5개(기본) — 단가표에 없는 상품은 어제 가장 늦은 변동이라 첫 쪽 네 번째
    expect(listedNames()).toEqual(["비타민C 1000", "라면 20봉", "사과 5kg", "숨긴 상품", "사과 5kg"]);
  });
});

describe("품절이슈(/sold-out) 카테고리 버튼", () => {
  it("배송유형마다 그 배송유형 품절이슈로 버튼을 만들고, 배송유형을 바꾸면 '전체 카테고리'로 · 숨긴 상품은 기록의 카테고리로", async () => {
    stubApi();
    render(
      <MemoryRouter initialEntries={["/sold-out"]}>
        <Routes><Route path="/sold-out" element={<SoldOutIssuesPage />} /></Routes>
      </MemoryRouter>
    );
    const group = await screen.findByRole("group", { name: "품절이슈 카테고리" });
    // 전체: 농산 = 사과 + 숨긴 배추(기록의 카테고리) · 배송유형을 모르는 상품은 '전체'에만
    expect(chipTexts(group)).toEqual(["전체 카테고리", "🥕 농산 2", "🍜 식품 1", "✈️ 해외 건강식품 1", "🌍 브랜드별 1"]);
    await waitFor(() => expect(listedNames()).toEqual(["기록이 없는 상품", "라면 20봉", "사과 5kg"]));

    const shippingFilter = screen.getByLabelText("품절이슈 배송유형 필터");
    fireEvent.click(within(shippingFilter).getByRole("button", { name: /국내배송/ }));
    // 국내배송: 해외 1차는 빼되, 국내 상품이 함께 들어 있는 브랜드별은 남김(신규상품과 같음)
    const domesticGroup = screen.getByRole("group", { name: "품절이슈 카테고리" });
    expect(chipTexts(domesticGroup)).toEqual(["전체 카테고리", "🥕 농산 2", "🍜 식품 1", "🌍 브랜드별 1"]);

    fireEvent.click(within(domesticGroup).getByRole("button", { name: /🥕 농산/ }));
    expect(listedNames()).toEqual(["사과 5kg"]);
    expect(summaryText()).toBe("오늘 🥕 농산 품절 1건 · 국내배송 1건 · 해외배송 0건");
    expect(dayCount("어제")).toBe("1건");
    expect(dayCount("전체")).toBe("2건");
    fireEvent.click(dayTab("어제"));
    expect(listedNames()).toEqual(["숨긴 배추 10kg"]);

    // 배송유형을 바꾸면 고른 카테고리는 '전체 카테고리'로, 버튼은 그 배송유형 것으로
    fireEvent.click(within(shippingFilter).getByRole("button", { name: /해외배송/ }));
    const overseasGroup = screen.getByRole("group", { name: "품절이슈 카테고리" });
    expect(chipTexts(overseasGroup)).toEqual(["전체 카테고리", "✈️ 해외 건강식품 1"]);
    expect(pressedChip(overseasGroup)).toEqual(["전체 카테고리"]);
    expect(listedNames()).toEqual(["비타민C 1000"]);
    expect(summaryText()).toBe(`${yesterdayLabel} 품절 2건 · 국내배송 1건 · 해외배송 1건`);
  });

  it("품절이슈가 없으면 카테고리 줄도 없음", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(input instanceof Request ? input.url : String(input), "http://localhost").pathname;
      if (path.endsWith("/api/catalog")) return json({ ...catalog, recentSoldOutIssues: [] });
      return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
    }));
    render(
      <MemoryRouter initialEntries={["/sold-out"]}>
        <Routes><Route path="/sold-out" element={<SoldOutIssuesPage />} /></Routes>
      </MemoryRouter>
    );
    await screen.findByText("최근 7일 품절 처리 상품이 없습니다.");
    expect(screen.queryByRole("group", { name: "품절이슈 카테고리" })).toBeNull();
  });
});
