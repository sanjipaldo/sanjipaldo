// 옵션 팝업(단가표·신규상품·백과사전 공용, 2026-11-22 관리자 신고 "확인할 옵션을 누르면 계속 꺼진다")
// - 단가표는 시계 때문에 1초마다 다시 그려져 닫기 함수가 매번 새로 옵니다. 그래도 열어 둔 옵션 목록의 포커스를 빼앗지 않아야 합니다.
// - 지정 판매가(이름표 + 금액)와 마진은 각각 한 줄로 보여 줍니다.
// - 아래쪽(2026-12-21 두고푸드 카드 모양): 배송 안내 칸 · 지금 가격 표(이전 가격·올랐어요/내렸어요·바뀐 날) ·
//   계단 그래프의 바뀐 날 표시 · 날짜별 표의 ▲/▼.
// - '상품 안내 및 참고사항' 카드는 쓰지 않아 없앴습니다(2026-12-25 관리자 요청) — 묶음 설명·상품 참고사항·포장이 있어도 보이지 않습니다.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCatalogCards, priceMoves, ProductOptionsModal, rateText } from "@/pages/catalog/product-cards";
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

  it("가격이 바뀌었으면 지금 가격 표에 이전 가격·바뀐 날·올랐어요(%)를, 그래프·날짜별 표에 바뀐 날을 보여 줍니다", async () => {
    served = { ...detail, trends: { ...detail.trends, ap1: changedTrend } };
    const [card] = buildCatalogCards(apples, apples, [group]);
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map()} currentMonth={11} onShipping={() => undefined} onClose={() => undefined} />);
    const ticket = await waitFor(() => {
      const element = document.querySelector(".pox-now");
      if (!element) throw new Error("지금 가격 표가 없습니다");
      return element as HTMLElement;
    });
    const general = ticket.querySelector(".pox-ticket-price.is-general") as HTMLElement;
    expect(general.textContent).toContain("지금 일반공급가");
    expect(general.querySelector("strong")?.textContent).toBe("6,120원");
    expect(general.querySelector(".pox-ticket-was")?.textContent).toBe("이전 6,000원");
    expect(ticket.querySelector(".pox-ticket-price.is-student strong")?.textContent).toBe("5,610원");
    expect(ticket.querySelector(".pox-ticket-when")?.textContent).toBe("11월 20일 가격 변경");
    const moves = Array.from(ticket.querySelectorAll(".pox-move")).map((node) => [node.className, node.textContent]);
    expect(moves).toEqual([
      ["pox-move is-up", "일반공급가 120원 올랐어요 (+2.0%)"],
      ["pox-move is-up", "수강생 단가 110원 올랐어요 (+2.0%)"]
    ]);
    // 그래프: 바뀐 날(11/20) 한 곳에 '변경' 표시, 화면 읽기 글에도 바뀐 횟수
    expect(document.querySelectorAll(".pox-chart-change")).toHaveLength(1);
    expect(screen.getByRole("img", { name: /가격이 바뀐 날 1번/ })).toBeTruthy();
    // 날짜별 표: 바뀐 날 줄에만 ▲ + 글자(올랐어요), 마지막 줄은 오늘
    const rows = Array.from(document.querySelectorAll(".pox-table tbody tr"));
    expect(rows).toHaveLength(7);
    expect(rows[4].querySelector("th")?.textContent).toBe("11.20(금)");
    expect(rows[4].querySelectorAll(".pox-table-move.is-up")).toHaveLength(2);
    expect(rows[4].textContent).toContain("올랐어요");
    expect(rows[3].querySelector(".pox-table-move")).toBeNull();
    expect(rows[6].className).toBe("is-today");
    expect(rows[6].querySelector(".pox-today-tag")?.textContent).toBe("오늘");
    // 그래프를 누르면(포커스) 그날 가격 툴팁 — 손가락으로 누른 날을 '오늘'로 바꾸지 않음
    const chart = screen.getByRole("img", { name: /최근 7일 가격 흐름/ });
    fireEvent.focus(chart);
    expect(document.querySelector(".pox-tip strong")?.textContent).toBe("11월 22일 · 오늘");
  });

  it("가격 변동이 없으면 '최근 공급가 변동이 없어요 · 언제부터 같은 가격'만 보여 주고 이전 가격은 없습니다", async () => {
    const [card] = buildCatalogCards(apples, apples, [group]);
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map()} currentMonth={11} onShipping={() => undefined} onClose={() => undefined} />);
    const flat = await waitFor(() => {
      const element = document.querySelector(".pox-move.is-flat");
      if (!element) throw new Error("변동 없음 줄이 없습니다");
      return element as HTMLElement;
    });
    expect(flat.textContent).toBe("최근 공급가 변동이 없어요 · 11월 16일부터 같은 가격");
    expect(document.querySelector(".pox-ticket-was")).toBeNull();
    expect(document.querySelector(".pox-ticket-when")).toBeNull();
    expect(document.querySelectorAll(".pox-chart-change")).toHaveLength(0);
    expect(screen.getByRole("img", { name: /7일 동안 같은 가격/ })).toBeTruthy();
  });

  it("상품 안내 카드는 없고(참고사항·포장이 있어도), 배송 안내는 칸(배송비 넓게 · 제주 · 도서산간 · 반품 · 교환 · 택배사 · 출고 안내)으로 보여 줍니다", async () => {
    // 예전 응답처럼 묶음 설명이 와도, 상품에 참고사항·포장이 있어도 공개 팝업에는 보이지 않아야 합니다.
    served = { ...detail, group: { ...detail.group, description: "청송 사과예요.\n냉장 보관하세요.", shippingNote: "제주·도서산간은 추가 배송비가 있어요.", materialsUrl: "https://example.com/m" } };
    const policy = {
      id: "sp1", name: "기본 배송", shippingType: "domestic", courier: "CJ대한통운", fee: 3000, feeLabel: "3,000원", freeShippingThreshold: null,
      feeType: "paid", feeBasis: "order", jejuExtraFee: 3000, islandExtraFee: 5000, returnFee: 3000, exchangeFee: 6000, description: null,
      rateType: "fixed", rateTiers: null, unitLabel: null, freeWholeOrder: false, policyCode: null
    } as PublicShippingPolicy;
    const withPolicy = apples.map((item) => ({ ...item, shippingPolicyId: "sp1", releaseInfo: "오후 2시 주문 마감 · 당일 출고", notes: "관리용 메모: 매입가 협의 중", packaging: "스티로폼 박스" }));
    const [card] = buildCatalogCards(withPolicy, withPolicy, [group]);
    const onShipping = vi.fn();
    render(<ProductOptionsModal card={card} categories={categories} policyById={new Map([["sp1", policy]])} currentMonth={11} onShipping={onShipping} onClose={() => undefined} />);
    await waitFor(() => {
      if (!document.querySelector(".pox-ship-tile")) throw new Error("배송 안내가 아직 없습니다");
    });
    // 상품 안내 카드·글이 어디에도 없음
    expect(document.querySelector(".pox-note")).toBeNull();
    expect(document.querySelector(".pox-note-text")).toBeNull();
    expect(document.body.textContent).not.toContain("상품 안내 및 참고사항");
    expect(document.body.textContent).not.toContain("등록된 상품 안내가 없습니다");
    expect(document.body.textContent).not.toContain("청송 사과예요");
    expect(document.body.textContent).not.toContain("매입가 협의 중");
    expect(document.body.textContent).not.toContain("스티로폼 박스");
    // 카드 버튼 이름에도 '상품 안내'가 없음
    expect(screen.getByRole("dialog").textContent ?? "").not.toContain("상품 안내");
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
});
