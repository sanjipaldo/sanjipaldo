// 카톡 상품 안내 이미지(2026-12-28) — 그림 없이 시험할 수 있는 값: 표지 카드(순서·신규는 있을 때만·이름 3개·쪽 글자) · 바뀐 상품 수(한 번만) ·
// TOP 10 기간 글자 · TOP 10 칩(건강식품은 국내·해외 배송을 늘, 다른 묶음은 해외 배송일 때만 · 까닭 2개) · 가격 줄 아래 작은 글자 ·
// 멈춤(AbortError) · 미리보기 주소 지우기. 캔버스 그리기 자체는 happy-dom에 2D 캔버스가 없어 로컬 브라우저(Chromium)에서 따로 확인합니다.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  planCardnewsPages,
  type CardnewsContent,
  type CardnewsItem,
  type CardnewsPriceRow,
  type CardnewsPlan
} from "@repo/shared/kakao-cardnews";
import {
  cardnewsCoverCards,
  cardnewsPickChips,
  cardnewsPicksPeriodText,
  cardnewsPriceSecondLine,
  cardnewsUniqueCount,
  isCardnewsAbort,
  renderCardnewsPages,
  revokeCardnewsPages
} from "@/pages/admin/kakao-cardnews-render";

function item(index: number, name = `상품 ${index}`): CardnewsItem {
  return { key: `p${index}|`, productId: `p${index}`, categoryId: "c1", name, imageUrl: null, price: 10_000 + index };
}

function priceRow(index: number, direction: "up" | "down"): CardnewsPriceRow {
  const oldPrice = 20_000;
  const newPrice = direction === "up" ? 21_000 : 19_000;
  return { key: `r${index}|`, productId: `r${index}`, categoryId: "c1", name: `가격 상품 ${index}`, imageUrl: null, direction, aPrice: { oldPrice, newPrice }, generalPrice: null };
}

function content(overrides: Partial<CardnewsContent> = {}): CardnewsContent {
  return {
    day: "2026-12-28",
    soldOut: [],
    restocked: [],
    newProducts: [],
    up: [],
    down: [],
    picks: null,
    footerNote: "",
    ...overrides
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("표지 카드", () => {
  it("품절 → 재입고·판매 재개 → 가격 인상 → 가격 인하 · 신규는 없으면 빼고 · 이름 3개(앞뒤 빈칸 없음) · 쪽 글자", () => {
    const data = content({
      soldOut: [item(1, "  부사 사과 5kg  "), item(2), item(3), item(4), item(5)],
      restocked: [item(6), item(7)],
      up: Array.from({ length: 20 }, (_, index) => priceRow(index, "up")),
      down: [priceRow(99, "down")]
    });
    const plan = planCardnewsPages(data);
    const cards = cardnewsCoverCards(data, plan);

    expect(cards.map((card) => card.section)).toEqual(["soldOut", "restocked", "up", "down"]);
    const [soldOut, restocked, up, down] = cards;
    expect(soldOut.count).toBe(5);
    expect(soldOut.names).toEqual(["부사 사과 5kg", "상품 2", "상품 3"]);
    expect(soldOut.sample).toBe("부사 사과 5kg · 상품 2 · 상품 3 외 2종");
    // 품절·재입고는 2쪽에 함께 · 가격 인상 20줄은 3~4쪽(10 · 10) · 가격 인하 5쪽
    expect(soldOut.pages).toBe("2쪽");
    expect(restocked.pages).toBe("2쪽");
    expect(restocked.sample).toBe("상품 6 · 상품 7");
    expect(up.pages).toBe("3~4쪽");
    expect(up.count).toBe(20);
    expect(down.pages).toBe("5쪽");
    expect(plan.pages.map((page) => page.fileName)).toEqual(["01_cover.png", "02_stock.png", "03_price-up.png", "04_price-up.png", "05_price-down.png"]);
  });

  it("신규 상품이 있으면 재입고 다음에 · 비어 있는 칸은 0종(이름·쪽 글자 없음)", () => {
    const data = content({ newProducts: [item(1, "새 상품")], down: [priceRow(1, "down")] });
    const cards = cardnewsCoverCards(data, planCardnewsPages(data));
    expect(cards.map((card) => card.section)).toEqual(["soldOut", "restocked", "newProducts", "up", "down"]);
    const soldOut = cards[0];
    expect(soldOut).toEqual({ section: "soldOut", count: 0, sample: "", names: [], pages: "" });
    expect(cards[2]).toMatchObject({ count: 1, names: ["새 상품"], pages: "2쪽" });
    expect(cards[4]).toMatchObject({ count: 1, pages: "3쪽" });
  });

  it("쪽을 모르면(계획에 없음) 쪽 글자 없음", () => {
    const data = content({ soldOut: [item(1)] });
    const empty: Pick<CardnewsPlan, "sections"> = { sections: {} };
    expect(cardnewsCoverCards(data, empty)[0].pages).toBe("");
  });
});

describe("바뀐 상품 수", () => {
  it("한 상품이 재입고되고 가격도 바뀌면 한 번만", () => {
    const shared = item(1);
    const data = content({
      restocked: [shared, item(2)],
      up: [{ ...priceRow(1, "up"), key: shared.key, productId: shared.productId }],
      down: [priceRow(3, "down")]
    });
    expect(cardnewsUniqueCount(data)).toBe(3);
  });
});

describe("TOP 10", () => {
  it("기간 글자: 자동 추천은 '최근 7일 판매 기준' · 게시한 회차는 회차 기간(한 주)", () => {
    expect(cardnewsPicksPeriodText({ mode: "auto", period: "12.22(화) ~ 12.28(월)" })).toBe("최근 7일 판매 기준");
    expect(cardnewsPicksPeriodText({ mode: "issue", period: "12.28(월) ~ 1.3(일)" })).toBe("12.28(월) ~ 1.3(일)");
  });

  it("칩: 건강식품은 국내 배송도 · 다른 묶음은 해외 배송일 때만 · 추천 까닭은 2개까지", () => {
    const reasons = ["최근 7일 판매 1위", "가격 인하", "12월 제철"];
    const health = cardnewsPickChips("health", { delivery: "domestic", reasons });
    expect(health.map((chip) => chip.text)).toEqual(["국내 배송", "최근 7일 판매 1위", "가격 인하"]);
    expect(health[0]).toMatchObject({ color: "#138a5b", bg: "#e4f5ec" });

    const freshDomestic = cardnewsPickChips("fresh", { delivery: "domestic", reasons: ["최근 7일 판매 3위"] });
    expect(freshDomestic.map((chip) => chip.text)).toEqual(["최근 7일 판매 3위"]);

    const processedOverseas = cardnewsPickChips("processed", { delivery: "overseas", reasons: [] });
    expect(processedOverseas).toHaveLength(1);
    expect(processedOverseas[0]).toMatchObject({ text: "해외 배송", color: "#1c64f2", bg: "#e8f0ff" });

    const healthOverseas = cardnewsPickChips("health", { delivery: "overseas", reasons: ["가격 인하"] });
    expect(healthOverseas.map((chip) => chip.text)).toEqual(["해외 배송", "가격 인하"]);
  });
});

describe("가격 줄 아래 작은 글자", () => {
  it("일반공급가로 보여 주면 '일반공급가 기준' · 수강생 단가로 보여 주는데 일반공급가도 바뀌면 함께 · 아니면 없음", () => {
    expect(cardnewsPriceSecondLine({ aPrice: null, generalPrice: { oldPrice: 12_000, newPrice: 13_000 } }, "generalPrice")).toBe("일반공급가 기준");
    expect(cardnewsPriceSecondLine({ aPrice: { oldPrice: 11_000, newPrice: 12_000 }, generalPrice: { oldPrice: 12_000, newPrice: 13_000 } }, "aPrice"))
      .toBe("일반공급가 12,000원 → 13,000원");
    expect(cardnewsPriceSecondLine({ aPrice: { oldPrice: 11_000, newPrice: 12_000 }, generalPrice: null }, "aPrice")).toBeNull();
    expect(cardnewsPriceSecondLine({ aPrice: { oldPrice: 11_000, newPrice: 12_000 }, generalPrice: { oldPrice: 12_000, newPrice: 12_000 } }, "aPrice")).toBeNull();
  });
});

describe("멈춤 · 미리보기 주소", () => {
  it("멈추면 AbortError로 알고, 다른 오류는 멈춤이 아님", () => {
    expect(isCardnewsAbort(new DOMException("멈춤", "AbortError"))).toBe(true);
    expect(isCardnewsAbort({ name: "AbortError" })).toBe(true);
    expect(isCardnewsAbort(new Error("다른 오류"))).toBe(false);
    expect(isCardnewsAbort(null)).toBe(false);
    expect(isCardnewsAbort("AbortError")).toBe(false);
  });

  it("이미 멈춘 신호로 그리기를 시작하면 아무것도 그리지 않고 AbortError", async () => {
    const controller = new AbortController();
    controller.abort();
    const data = content({ soldOut: [item(1)] });
    const createElement = vi.spyOn(document, "createElement");
    await expect(renderCardnewsPages({ content: data, plan: planCardnewsPages(data), today: "2026-12-28" }, { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(createElement).not.toHaveBeenCalledWith("canvas");
  });

  it("미리보기 주소를 모두 지움", () => {
    if (typeof URL.revokeObjectURL !== "function") Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    revokeCardnewsPages([{ url: "blob:a" }, { url: "blob:b" }]);
    expect(revoke.mock.calls.map((call) => call[0])).toEqual(["blob:a", "blob:b"]);
  });
});
