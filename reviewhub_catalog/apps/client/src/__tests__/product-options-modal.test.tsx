// 옵션 팝업(단가표·신규상품·백과사전 공용, 2026-11-22 관리자 신고 "확인할 옵션을 누르면 계속 꺼진다")
// - 단가표는 시계 때문에 1초마다 다시 그려져 닫기 함수가 매번 새로 옵니다. 그래도 열어 둔 옵션 목록의 포커스를 빼앗지 않아야 합니다.
// - 지정 판매가(이름표 + 금액)와 마진은 각각 한 줄로 보여 줍니다.
// - 아래쪽(2026-12-21 두고푸드 카드 모양): 상품 안내 카드 · 배송 안내 칸 · 같은 날 두 번째 요청의 '최근 7일 시세판'
//   (옵션 넘기기 ‹ › · 오늘 시세 칸(지금 가격·▲/▼ 바뀐 폭·이전 가격·며칠째·7일 상태) · 같은 가격 구간 띠(목록/요일 칸 계단)).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCatalogCards, priceMoves, priceRuns, ProductOptionsModal, rateText, trendStatus } from "@/pages/catalog/product-cards";
import type { Category, Product, PublicShippingPolicy } from "@/pages/catalog/types";

const categories: Category[] = [{ id: "c-farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 1, isActive: true }];

function product(id: string, name: string, generalPrice: number, extra: Partial<Product> = {}): Product {
  return {
    id, productCode: id.toUpperCase(), name, imageUrl: null, origin: null, aPrice: 0, generalPrice, salePrice: 0,
    salePriceMode: "autonomous", saleStartMonth: null, saleEndMonth: null, isAlwaysOnSale: true, shippingFee: "무료", releaseInfo: null, notes: null,
    optionsInfo: null, packaging: null, courier: null, shippingType: "domestic", categoryId: "c-farm", isVisible: true, isSoldOut: false,
    createdAt: "2026-11-01 00:00:00", updatedAt: "2026-11-01 00:00:00", options: [], ...extra
  } as Product;
}

const apples = [
  product("ap1", "[다] [실속형] 부사 사과 1kg (중대과)", 6120, { aPrice: 5610 }),
  product("ap2", "[다] [실속형] 부사 사과 3kg (중대과)", 14000, { aPrice: 12800, salePriceMode: "fixed", salePrice: 29000 }),
  product("ap3", "[다] [실속형] 부사 사과 5kg (중대과)", 21000, { aPrice: 19500, salePriceMode: "fixed", salePrice: null })
];
const group = { id: "auto-apple", name: "[다] [실속형] 부사 사과 (중대과)", imageUrl: null, categoryId: "c-farm", productIds: ["ap1", "ap2", "ap3"], auto: true };
const days = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"];
const trend = (general: number, student: number) => ({ general: days.map(() => general), student: days.map(() => student), current: { general, student, since: "2026-11-16" }, previous: null });
const detail = {
  group: { id: group.id, name: group.name, imageUrl: null, description: null, shippingNote: null, materialsUrl: null, auto: true },
  productIds: ["ap1", "ap2", "ap3"], optionLabels: {}, today: days[6], days,
  trends: { ap1: trend(6120, 5610), ap2: trend(14000, 12800), ap3: trend(21000, 19500) }
};

// 11월 20일(한국 시각)에 일반공급가 6,000 → 6,120원, 수강생 단가 5,500 → 5,610원
const changedTrend = {
  general: [6000, 6000, 6000, 6000, 6120, 6120, 6120],
  student: [5500, 5500, 5500, 5500, 5610, 5610, 5610],
  current: { general: 6120, student: 5610, since: "2026-11-20" },
  previous: { general: 6000, student: 5500, changedAt: "2026-11-19T23:30:00.000Z" }
};
let served: unknown = detail;

beforeEach(() => {
  served = detail;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, data: served }), { status: 200, headers: { "Content-Type": "application/json" } })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = "";
});

describe("옵션 팝업", () => {
  it("화면이 1초마다 다시 그려져도(새 닫기 함수) '확인할 옵션' 목록의 포커스를 빼앗지 않습니다", async () => {
    const [card] = buildCatalogCards(apples, apples, [group]);
    const props = { card, categories, policyById: new Map(), currentMonth: 11, onShipping: () => undefined };
    const view = render(<ProductOptionsModal {...props} onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText("확인할 옵션")).toBeTruthy());
    const select = screen.getByLabelText("확인할 옵션") as HTMLSelectElement;
    select.focus();
    expect(document.activeElement).toBe(select);
    for (let tick = 0; tick < 3; tick += 1) view.rerender(<ProductOptionsModal {...props} onClose={() => undefined} />);
    expect(document.activeElement).toBe(select);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("지정 판매가는 이름표와 금액, 마진은 다음 줄에 따로 보여 줍니다", async () => {
    const [card] = buildCatalogCards(apples, apples, [group]);
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map()} currentMonth={11} onShipping={() => undefined} onClose={() => undefined} />);
    const sale = await waitFor(() => {
      const element = document.querySelector(".product-option-sale");
      if (!element) throw new Error("지정 판매가 줄이 없습니다");
      return element as HTMLElement;
    });
    const price = within(sale).getByText("지정 판매가").closest(".product-option-sale-price") as HTMLElement;
    expect(price.textContent).toBe("지정 판매가29,000원");
    const margin = sale.querySelector(".product-option-sale-margin") as HTMLElement;
    // 마진 = (29,000 − 12,800) ÷ 29,000 = 55.9%
    expect(margin.textContent).toBe("마진55.9%");
    expect(price.parentElement).toBe(margin.parentElement);
    // 지정 판매가인데 금액이 비어 있으면 "미설정"만 보이고 마진 줄은 없습니다.
    const lines = Array.from(document.querySelectorAll(".product-option-sale"));
    expect(lines).toHaveLength(2);
    expect(lines[1].querySelector(".product-option-sale-price")?.textContent).toBe("지정 판매가미설정");
    expect(lines[1].querySelector(".product-option-sale-margin")).toBeNull();
  });

  it("가격이 바뀌었으면 오늘 시세 칸에 지금 가격·▲ 바뀐 폭·이전 가격·며칠째를, 구간 띠에 같은 가격 구간과 바뀐 폭을 보여 줍니다", async () => {
    served = { ...detail, trends: { ...detail.trends, ap1: changedTrend } };
    const [card] = buildCatalogCards(apples, apples, [group]);
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map()} currentMonth={11} onShipping={() => undefined} onClose={() => undefined} />);
    const today = await waitFor(() => {
      const element = document.querySelector(".pox-today");
      if (!element) throw new Error("오늘 시세 칸이 없습니다");
      return element as HTMLElement;
    });
    expect(screen.getByRole("heading", { name: "최근 7일 시세판" })).toBeTruthy();
    expect(document.querySelector(".pox-trend .pox-head-title small")?.textContent).toBe("11월 16일(월) ~ 22일(일) · 하루 마감 가격");
    const general = today.querySelector(".pox-today-price.is-general") as HTMLElement;
    expect(general.querySelector(".pox-today-label")?.textContent).toBe("일반공급가");
    expect(general.querySelector("strong")?.textContent).toBe("6,120원");
    expect(general.querySelector(".pox-delta")?.className).toBe("pox-delta is-up");
    // ▲는 화면 읽기에서 빼고 "올랐어요" 글자로(색만으로 알리지 않음)
    expect(general.querySelector(".pox-delta")?.textContent).toBe("▲120원 올랐어요");
    expect(general.querySelector(".pox-today-rate")?.textContent).toBe("+2.0%");
    expect(general.querySelector(".pox-today-was")?.textContent).toBe("이전 6,000원");
    const student = today.querySelector(".pox-today-price.is-student") as HTMLElement;
    expect(student.querySelector("strong")?.textContent).toBe("5,610원");
    expect(student.querySelector(".pox-delta")?.textContent).toBe("▲110원 올랐어요");
    expect(student.querySelector(".pox-today-was")?.textContent).toBe("이전 5,500원");
    expect(today.querySelector(".pox-today-note")?.textContent).toBe("11월 20일 가격 변경 · 오늘까지 3일째 이 가격");
    const status = today.querySelector(".pox-status") as HTMLElement;
    expect(status.className).toBe("pox-status is-up");
    expect(status.textContent).toBe("일주일 새 올랐어요");
    // 구간 띠(좁은 화면 = 목록): 11.16~11.19 같은 가격 4일 → 11.20부터 오늘까지 지금 가격(▲ 바뀐 폭 + 화면 읽기 글)
    const list = screen.getByRole("list", { name: "최근 7일 가격 구간" });
    expect(list.closest(".pox-runs")?.className).toBe("pox-runs is-list");
    const runs = Array.from(list.children) as HTMLElement[];
    expect(runs).toHaveLength(2);
    expect(runs[0].querySelector(".pox-run-when")?.textContent).toBe("11.16(월) ~ 11.19(목)");
    expect(runs[0].querySelector(".pox-run-price strong")?.textContent).toBe("6,000원");
    expect(runs[0].querySelector(".pox-run-student")?.textContent).toBe("수강생 5,500원");
    expect(runs[0].querySelector(".pox-run-meta")?.textContent).toBe("4일");
    expect(runs[0].querySelector(".pox-run-badge")).toBeNull();
    expect(runs[1].className).toBe("pox-run is-now is-up is-wide");
    expect(runs[1].querySelector(".pox-run-when")?.textContent).toBe("11.20(금) ~ 오늘");
    expect(runs[1].querySelector(".pox-run-badge [aria-hidden]")?.textContent).toBe("▲ 120원");
    expect(runs[1].querySelector(".pox-run-badge .pox-sr")?.textContent).toBe("11월 20일 일반공급가 120원 올랐어요, 수강생 단가 110원 올랐어요");
    expect(runs[1].querySelector(".pox-run-price strong")?.textContent).toBe("6,120원");
    expect(runs[1].querySelector(".pox-run-meta")?.textContent).toBe("지금 가격");
    // 예전 축 그래프·범례·날짜별 표는 없음
    expect(document.querySelector(".pox-trend svg[role='img']")).toBeNull();
    expect(document.querySelector(".pox-trend details")).toBeNull();
  });

  it("가격 변동이 없으면 '가격 안정' · 언제부터 며칠째 같은 가격 · 7일 내내 한 구간만 보여 주고 이전 가격은 없습니다", async () => {
    const [card] = buildCatalogCards(apples, apples, [group]);
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map()} currentMonth={11} onShipping={() => undefined} onClose={() => undefined} />);
    const today = await waitFor(() => {
      const element = document.querySelector(".pox-today");
      if (!element) throw new Error("오늘 시세 칸이 없습니다");
      return element as HTMLElement;
    });
    expect(today.querySelector(".pox-status")?.className).toBe("pox-status is-steady");
    expect(today.querySelector(".pox-status")?.textContent).toBe("가격 안정");
    expect(today.querySelector(".pox-today-note")?.textContent).toBe("11월 16일부터 같은 가격 · 7일째");
    expect(today.querySelector(".pox-delta")).toBeNull();
    expect(today.querySelector(".pox-today-was")).toBeNull();
    const runs = Array.from(document.querySelectorAll(".pox-runs-list > li"));
    expect(runs).toHaveLength(1);
    expect(runs[0].querySelector(".pox-run-when")?.textContent).toBe("11.16(월) ~ 오늘");
    expect(runs[0].querySelector(".pox-run-meta")?.textContent).toBe("7일 내내 같은 가격");
    expect(document.querySelector(".pox-run-badge")).toBeNull();
  });

  it("옵션 넘기기: › 다음 옵션 · ‹ 이전 옵션(처음·끝에서는 눌러도 그대로) · 몇 번째 표시", async () => {
    const [card] = buildCatalogCards(apples, apples, [group]);
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map()} currentMonth={11} onShipping={() => undefined} onClose={() => undefined} />);
    await waitFor(() => expect(document.querySelector(".pox-today")).toBeTruthy());
    const select = screen.getByLabelText("확인할 옵션") as HTMLSelectElement;
    const previous = screen.getByRole("button", { name: "이전 옵션" });
    const next = screen.getByRole("button", { name: "다음 옵션" });
    expect(select.value).toBe("ap1");
    expect(previous.getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector(".pox-picker-count")?.textContent).toBe("1/3");
    fireEvent.click(previous);
    expect(select.value).toBe("ap1");
    fireEvent.click(next);
    expect(select.value).toBe("ap2");
    expect(document.querySelector(".pox-picker-count")?.textContent).toBe("2/3");
    expect(document.querySelector(".pox-today-price.is-general strong")?.textContent).toBe("14,000원");
    // 위 옵션 표의 고른 줄도 함께 바뀜
    expect(document.querySelector(".product-options-table tr.is-selected .product-option-name")?.textContent).toBe(card.labels[1]);
    fireEvent.click(next);
    expect(select.value).toBe("ap3");
    expect(next.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(next);
    expect(select.value).toBe("ap3");
    fireEvent.click(previous);
    expect(select.value).toBe("ap2");
  });

  it("넓은 화면은 요일 칸 아래 날 수만큼 넓은 구간 + 계단(비싼 구간이 위)으로 그립니다", async () => {
    served = { ...detail, trends: { ...detail.trends, ap1: changedTrend } };
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 860, bottom: 200, width: 860, height: 200, toJSON: () => ({}) } as DOMRect);
    try {
      const [card] = buildCatalogCards(apples, apples, [group]);
      render(<ProductOptionsModal card={card} categories={categories} policyById={new Map()} currentMonth={11} onShipping={() => undefined} onClose={() => undefined} />);
      const board = await waitFor(() => {
        const element = document.querySelector(".pox-runs.is-board");
        if (!element) throw new Error("넓은 화면 띠가 없습니다");
        return element as HTMLElement;
      });
      const heads = Array.from(board.querySelectorAll(".pox-runs-days > span")).map((cell) => [cell.querySelector("b")?.textContent, cell.querySelector("small")?.textContent, cell.className]);
      expect(heads).toHaveLength(7);
      expect(heads[0]).toEqual(["월", "11.16", ""]);
      expect(heads[6]).toEqual(["오늘", "11.22", "is-today"]);
      const runs = Array.from(board.querySelectorAll(".pox-runs-list > li")) as HTMLElement[];
      expect(runs.map((run) => run.style.gridColumn)).toEqual(["1 / span 4", "5 / span 3"]);
      // 싼 구간(6,000원)이 14px 아래, 비싼 지금 구간(6,120원)이 위
      expect(runs.map((run) => run.style.getPropertyValue("--pox-drop"))).toEqual(["14px", "0px"]);
    } finally {
      rect.mockRestore();
    }
  });

  it("상품 안내는 카드, 배송 안내는 칸(배송비 넓게 · 제주 · 도서산간 · 반품 · 교환 · 택배사 · 출고 안내)으로 보여 줍니다", async () => {
    served = { ...detail, group: { ...detail.group, description: "청송 사과예요.\n냉장 보관하세요.", shippingNote: "제주·도서산간은 추가 배송비가 있어요.", materialsUrl: "https://example.com/m" } };
    const policy = {
      id: "sp1", name: "기본 배송", shippingType: "domestic", courier: "CJ대한통운", fee: 3000, feeLabel: "3,000원", freeShippingThreshold: null,
      feeType: "paid", feeBasis: "order", jejuExtraFee: 3000, islandExtraFee: 5000, returnFee: 3000, exchangeFee: 6000, description: null,
      rateType: "fixed", rateTiers: null, unitLabel: null, freeWholeOrder: false, policyCode: null
    } as PublicShippingPolicy;
    const withPolicy = apples.map((item) => ({ ...item, shippingPolicyId: "sp1", releaseInfo: "오후 2시 주문 마감 · 당일 출고" }));
    const [card] = buildCatalogCards(withPolicy, withPolicy, [group]);
    const onShipping = vi.fn();
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map([["sp1", policy]])} currentMonth={11} onShipping={onShipping} onClose={() => undefined} />);
    const note = await waitFor(() => {
      const element = document.querySelector(".pox-note-text");
      if (!element) throw new Error("상품 안내가 없습니다");
      return element as HTMLElement;
    });
    expect(note.textContent).toBe("청송 사과예요.\n냉장 보관하세요.");
    expect(document.querySelector(".pox-ship-note")?.textContent).toBe("제주·도서산간은 추가 배송비가 있어요.");
    const tiles = Array.from(document.querySelectorAll(".pox-ship-tile")).map((tile) => [tile.querySelector("dt")?.textContent, tile.querySelector("dd")?.textContent, tile.className]);
    expect(tiles).toEqual([
      ["배송비", "3,000원 (주문 금액에 관계없이)", "pox-ship-tile is-lead"],
      ["제주 추가배송비", "+3,000원", "pox-ship-tile"],
      ["도서산간 추가배송비", "+5,000원", "pox-ship-tile"],
      ["반품 배송비(편도)", "3,000원", "pox-ship-tile"],
      ["교환 배송비(왕복)", "6,000원", "pox-ship-tile"],
      ["택배사", "CJ대한통운", "pox-ship-tile"],
      ["출고 안내", "오후 2시 주문 마감 · 당일 출고", "pox-ship-tile is-wide"]
    ]);
    // 배송비 유형 줄은 배송비 칸 이름으로 대신해 따로 보이지 않음
    expect(document.body.textContent).not.toContain("배송비 유형");
    fireEvent.click(screen.getByRole("button", { name: /배송비 자세히/ }));
    expect(onShipping).toHaveBeenCalledWith({ product: withPolicy[0], policy });
    const materials = document.querySelector(".pox-materials") as HTMLAnchorElement;
    expect(materials.getAttribute("href")).toBe("https://example.com/m");
    expect(materials.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("가격 변동 계산: 바뀐 가격만 · 일반공급가 먼저 · 이전 가격이 0이면 % 없음", () => {
    expect(priceMoves({ general: 16000, student: 15000 }, { general: 17000, student: 15000 })).toEqual([{ key: "general", label: "일반공급가", diff: 1000, rate: 6.25 }]);
    expect(priceMoves({ general: 0, student: 15000 }, { general: 500, student: 14000 })).toEqual([
      { key: "general", label: "일반공급가", diff: 500, rate: null },
      { key: "student", label: "수강생 단가", diff: -1000, rate: -6.666666666666667 }
    ]);
    expect(priceMoves({ general: 1, student: 1 }, { general: 1, student: 1 })).toEqual([]);
    expect(rateText(6.25)).toBe("+6.3%");
    expect(rateText(-6.666)).toBe("−6.7%");
  });

  it("가격 구간 계산: 일반공급가·수강생 단가 둘 중 하나라도 바뀌면 새 구간 · 7일 상태(안정·올랐어요·내렸어요·오르내렸어요)", () => {
    expect(priceRuns([1, 1, 2, 2, 2, 1, 1], [5, 5, 5, 6, 6, 6, 6])).toEqual([
      { start: 0, end: 1, general: 1, student: 5 },
      { start: 2, end: 2, general: 2, student: 5 },
      { start: 3, end: 4, general: 2, student: 6 },
      { start: 5, end: 6, general: 1, student: 6 }
    ]);
    expect(priceRuns([7, 7, 7], [7, 7, 7])).toEqual([{ start: 0, end: 2, general: 7, student: 7 }]);
    expect(trendStatus(priceRuns([7, 7, 7], [6, 6, 6]))).toEqual({ tone: "steady", label: "가격 안정", changes: 0 });
    expect(trendStatus(priceRuns([7, 8, 8], [6, 7, 7]))).toEqual({ tone: "up", label: "일주일 새 올랐어요", changes: 1 });
    expect(trendStatus(priceRuns([8, 8, 7], [7, 7, 6]))).toEqual({ tone: "down", label: "일주일 새 내렸어요", changes: 1 });
    // 일반공급가가 그대로면 수강생 단가로 방향을 봅니다
    expect(trendStatus(priceRuns([7, 7, 7], [6, 5, 5])).tone).toBe("down");
    expect(trendStatus(priceRuns([7, 8, 7], [6, 7, 6]))).toEqual({ tone: "mixed", label: "일주일 새 오르내렸어요", changes: 2 });
  });
});
