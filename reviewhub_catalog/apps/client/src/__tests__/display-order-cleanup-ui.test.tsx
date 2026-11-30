// 2026-11-30 관리자 요청 화면: '잘 팔리는 순으로 자동 진열' 칸(상품 진열순서 설정) · '발주오라와 카테고리 비교 · DB센터에만 있는 카테고리 지우기'
// 칸(상품 카테고리) · 건강식품·브랜드별·해외직구를 고르면 월별 제철상품 숨기기.
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { hidesSeasonSection, isNonProduceCategoryName } from "@/lib/season-section";
import { AutoDisplayOrderCard, type AutoDisplayOrderView } from "@/pages/admin/AutoDisplayOrderCard";
import { CategoryCompareCard, type CategoryCleanupView } from "@/pages/admin/CategoryCompareCard";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  apiFetch.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
});

describe("월별 제철상품 숨기기", () => {
  const categories = [
    { name: "🥕 농산", shippingType: "domestic" },
    { name: "✈️ 해외 건강식품", shippingType: "overseas" },
    { name: "🛒 해외직구", shippingType: "overseas" },
    { name: "📦 기타", shippingType: "overseas" }
  ];
  it("건강식품·브랜드별·해외직구 카테고리를 고르면 숨기고, 농수산물은 그대로 · 해외배송 전체는 모두 건강식품·해외직구라 숨김", () => {
    expect(["🌍 브랜드별", "💊 건강식품", "✈️ 해외 건강식품", "🛒 해외직구", "💊 국내 건강식품"].map(isNonProduceCategoryName)).toEqual([true, true, true, true, true]);
    expect(["🥕 농산", "🐟 수산", "🎁 선물세트", "🥬 김치류"].map(isNonProduceCategoryName)).toEqual([false, false, false, false]);
    expect(hidesSeasonSection({ categoryName: "🌍 브랜드별", shippingType: "all", categories })).toBe(true);
    expect(hidesSeasonSection({ categoryName: "🥕 농산", shippingType: "all", categories })).toBe(false);
    expect(hidesSeasonSection({ categoryName: null, shippingType: "all", categories })).toBe(false);
    expect(hidesSeasonSection({ categoryName: null, shippingType: "domestic", categories })).toBe(false);
    expect(hidesSeasonSection({ categoryName: null, shippingType: "overseas", categories })).toBe(true);
    expect(hidesSeasonSection({ categoryName: null, shippingType: "overseas", categories: [...categories, { name: "🍊 수입 과일", shippingType: "overseas" }] })).toBe(false);
  });
});

const autoView = (patch: Partial<AutoDisplayOrderView> = {}): AutoDisplayOrderView => ({
  saved: { periodDays: 30, metric: "orders", categoryOrder: [], unavailableLast: true, autoAfterSync: false },
  settings: { periodDays: 30, metric: "orders", categoryOrder: [], unavailableLast: true, autoAfterSync: false },
  period: { from: "2026-11-01", to: "2026-11-30" },
  sales: { earliest: "2026-10-01", latest: "2026-11-30", lines: 380, syncedAt: "2026-11-30T05:10:00.000Z" },
  categories: [
    { id: "c-farm", name: "🥕 농산", shippingType: "domestic" },
    { id: "c-sea", name: "🐟 수산", shippingType: "domestic" },
    { id: "c-food", name: "🥫 식품", shippingType: "domestic" }
  ],
  defaultCategoryOrder: ["c-farm", "c-sea", "c-food"],
  plan: {
    visible: 6, hidden: 1, selling: 5, unavailable: 0, changed: 5,
    categories: [
      { id: "c-farm", name: "🥕 농산", products: 2, selling: 2, unavailable: 0, top: [{ productId: "p-pear", name: "신고배 7.5kg", productCode: "PEAR", imageUrl: null, groupSize: 1, available: true, stat: { orders: 6, quantity: 6, amount: 60000, sellers: 3 }, from: 4, to: 1 }] },
      { id: "c-food", name: "🥫 식품", products: 2, selling: 2, unavailable: 0, top: [{ productId: "p-crab", name: "삼점암꽃게장", productCode: "CRAB", imageUrl: null, groupSize: 2, available: true, stat: { orders: 9, quantity: 9, amount: 90000, sellers: 3 }, from: 2, to: 4 }] }
    ]
  },
  last: null,
  ...patch
});

describe("잘 팔리는 순으로 자동 진열 칸", () => {
  it("미리보기를 보여 주고, 기간·분류 순서를 바꾸면 다시 계산 · 진열하기는 확인 뒤 POST · 자동 진열 켜기는 설정만 저장", async () => {
    const calls: Array<{ path: string; method: string; body?: unknown }> = [];
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (path.startsWith("/catalog/admin/products/display-order/auto/settings")) return json({ settings: { ...autoView().saved, autoAfterSync: true }, last: null });
      if (init?.method === "POST") return json({ settings: autoView().saved, last: { at: "2026-11-30T06:00:00.000Z", by: "admin", trigger: "admin", changed: 5, visible: 6, selling: 5, from: "2026-11-24", to: "2026-11-30", periodDays: 7, metric: "orders" } });
      return json(autoView());
    });
    const onApplied = vi.fn();
    vi.stubGlobal("confirm", vi.fn(() => true));
    render(<AutoDisplayOrderCard onApplied={onApplied} />);
    expect(await screen.findByText("신고배 7.5kg")).toBeTruthy();
    expect(screen.getByText(/순서가 바뀌는 상품/)).toBeTruthy();
    expect(screen.getByText("지금 4번째 → 1번째")).toBeTruthy();
    expect(screen.getByText(/옵션 2개/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "최근 7일" }));
    fireEvent.click(screen.getByRole("button", { name: "🐟 수산 위로" }));
    await waitFor(() => expect(calls.some((call) => call.path.includes("periodDays=7") && call.path.includes("categoryOrder=c-sea%2Cc-farm%2Cc-food"))).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: /이 순서로 진열하기/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toMatchObject({ periodDays: 7, metric: "orders", categoryOrder: ["c-sea", "c-farm", "c-food"] });
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("상품 5개"));

    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && (call.body as { autoAfterSync?: boolean }).autoAfterSync === true)).toBe(true));
  });

  it("판매 자료가 없으면 주문 동기화를 먼저 하라고 안내", async () => {
    apiFetch.mockImplementation(async () => json(autoView({ sales: { earliest: null, latest: null, lines: 0, syncedAt: null } })));
    render(<AutoDisplayOrderCard />);
    expect(await screen.findByText(/주문 동기화'를 먼저 해 주세요/)).toBeTruthy();
  });
});

const cleanupView = (patch: Partial<CategoryCleanupView> = {}): CategoryCleanupView => ({
  ready: true,
  compare: {
    compared: true,
    lastCompareAt: "2026-11-30T05:00:00.000Z",
    baljuoraCategoryCount: 44,
    doogo: { level1: 13, level2: 8, level3: 30 },
    doogoOnly: [
      { id: "c-etc-d", path: "📦 기타", level: 1, reserved: true, shippingType: "domestic", products: 3 },
      { id: "c-etc-o", path: "📦 기타", level: 1, reserved: true, shippingType: "overseas", products: 0 },
      { id: "c-kr", path: "💊 국내 건강식품", level: 1, reserved: false, shippingType: "domestic", products: 2 }
    ],
    baljuoraOnly: [],
    renames: [],
    moves: [],
    productDiffs: 0,
    same: false
  },
  candidates: [
    { id: "c-etc-d", name: "📦 기타", shippingType: "domestic", reserved: true, products: 3 },
    { id: "c-etc-o", name: "📦 기타", shippingType: "overseas", reserved: true, products: 0 },
    { id: "c-kr", name: "💊 국내 건강식품", shippingType: "domestic", reserved: false, products: 2 }
  ],
  subcategories: [],
  targets: [
    { id: "c-farm", name: "🥕 농산", shippingType: "domestic", seasonal: true },
    { id: "c-gift", name: "🎁 선물세트", shippingType: "domestic", seasonal: true },
    { id: "c-brand", name: "🌍 브랜드별", shippingType: "domestic", seasonal: false },
    { id: "c-ovs", name: "✈️ 해외 건강식품", shippingType: "overseas", seasonal: false }
  ],
  products: [
    { id: "e-brand", name: "광동365 녹차 카테킨 60정", productCode: "KD-1", imageUrl: null, isVisible: true, shippingType: "domestic", from: "c-etc-d", suggestion: { to: "c-brand", why: "baljuoraBrand" }, seasonRisk: false },
    { id: "e-gotgam", name: "(본) 대봉 곶감 선물세트 1.8kg", productCode: "GG-1", imageUrl: null, isVisible: true, shippingType: "domestic", from: "c-etc-d", suggestion: { to: "c-gift", why: "sameName" }, seasonRisk: true },
    { id: "e-hidden", name: "숨긴 옛 상품", productCode: null, imageUrl: null, isVisible: false, shippingType: "domestic", from: "c-etc-d", suggestion: { to: null, why: "pick" }, seasonRisk: false },
    { id: "k-1", name: "국내 건강식품 상품", productCode: "KR-1", imageUrl: null, isVisible: true, shippingType: "domestic", from: "c-kr", suggestion: { to: null, why: "pick" }, seasonRisk: false }
  ],
  ...patch
});

describe("발주오라와 카테고리 비교 · DB센터에만 있는 카테고리 지우기 칸", () => {
  it("다른 곳을 보여 주고, 📦 기타(국내·해외)는 처음부터 골라 둠 · 옮길 곳을 다 고르면 상품을 옮기고 카테고리를 지움", async () => {
    let finished = false;
    const calls: Array<{ path: string; body?: unknown }> = [];
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (path === "/catalog/admin/categories/cleanup/move") return json({ moved: 3, unchanged: 0, keptOnSale: 1, failed: [] });
      if (path === "/catalog/admin/categories/cleanup/finish") {
        finished = true;
        return json({ deleted: [{ id: "c-etc-d", name: "📦 기타" }, { id: "c-etc-o", name: "📦 기타" }], subDeleted: [], blocked: [] });
      }
      return json(finished
        ? cleanupView({ compare: { ...cleanupView().compare, doogoOnly: [cleanupView().compare.doogoOnly[2]] }, candidates: [cleanupView().candidates[2]], products: [cleanupView().products[3]] })
        : cleanupView());
    });
    const onDone = vi.fn();
    const confirmMock = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmMock);
    render(<MemoryRouter><CategoryCompareCard onDone={onDone} /></MemoryRouter>);
    expect(await screen.findByText(/DB센터에만 있어요 3/)).toBeTruthy();
    expect(screen.getByText(/💊 국내 건강식품 · 국내배송 · 상품 2/)).toBeTruthy();
    const boxes = screen.getAllByRole("checkbox").slice(0, 3) as HTMLInputElement[];
    expect(boxes.map((box) => box.checked)).toEqual([true, true, false]);
    // 기타 상품 3개: 발주오라 브랜드별 · 이름 같은 상품 · 직접 고르기(골라야 버튼이 켜짐)
    expect(screen.getByText("발주오라 카테고리로 옮겨요 1")).toBeTruthy();
    expect(screen.getByText("비슷한 상품이 있는 카테고리로 옮겨요 1")).toBeTruthy();
    expect(screen.getByText("옮길 곳을 골라 주세요 1")).toBeTruthy();
    expect(screen.getByText(/제철 카테고리라 판매기간이 없으면 시즌 종료로 보여요/)).toBeTruthy();
    const run = screen.getByRole("button", { name: "상품 3개 옮기고 카테고리 2개 지우기" }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("국내배송 상품 모두 옮길 카테고리"), { target: { value: "c-farm" } });
    expect(run.disabled).toBe(false);
    fireEvent.click(run);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(confirmMock).toHaveBeenCalledWith(expect.stringContaining("📦 기타(국내배송)"));
    const move = calls.find((call) => call.path === "/catalog/admin/categories/cleanup/move");
    expect(move?.body).toEqual({ moves: [{ productId: "e-brand", categoryId: "c-brand" }, { productId: "e-gotgam", categoryId: "c-gift" }, { productId: "e-hidden", categoryId: "c-farm" }], keepOnSale: true });
    expect(calls.find((call) => call.path === "/catalog/admin/categories/cleanup/finish")?.body).toEqual({ categoryIds: ["c-etc-d", "c-etc-o"], subcategoryIds: [] });
    expect(await screen.findByText(/지운 카테고리: 📦 기타, 📦 기타/)).toBeTruthy();
    expect(toastMock.success).toHaveBeenCalledWith("카테고리 2개를 지웠어요.");
  });

  it("발주오라와 똑같으면 '똑같아요' · 비교 전이면 안내", async () => {
    apiFetch.mockImplementation(async () => json(cleanupView({ compare: { ...cleanupView().compare, doogoOnly: [], same: true }, candidates: [], products: [] })));
    render(<MemoryRouter><CategoryCompareCard /></MemoryRouter>);
    expect(await screen.findByText(/DB센터와 발주오라 카테고리가 똑같아요 · 1차 13 · 2차 8 · 3차 30/)).toBeTruthy();
    cleanup();
    apiFetch.mockImplementation(async () => json(cleanupView({ compare: { ...cleanupView().compare, compared: false } })));
    render(<MemoryRouter><CategoryCompareCard /></MemoryRouter>);
    expect(await screen.findByText(/발주오라 카테고리를 아직 읽지 않았어요/)).toBeTruthy();
  });
});
