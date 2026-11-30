// 2026-11-30 관리자 요청 "DB센터 카테고리를 발주오라와 똑같이(브랜드별 포함), 상품도 브랜드별까지 똑같이. 한 상품이 여러 카테고리에
// 있을 수 있게 — 전체 상품에서는 하나로" 화면: 거르기 규칙·상품 창 '함께 넣을 카테고리'·'발주오라 카테고리와 똑같이 맞추기' 칸·상품 카테고리 트리.
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { catalogCategoryTree, categoryTreeOptions, childChips, extraCategoryPaths, linkedRootsByShipping, productInCategory } from "@/lib/category-filter";
import { ProductCategoryLinksField } from "@/pages/admin/product-category-links";
import { BaljuoraCategoryAlignCard, type CategoryAlignPreview } from "@/pages/admin/BaljuoraCategoryAlignCard";
import { CategoriesAdmin } from "@/pages/admin/CategoriesAdmin";
import type { AdminCatalogData, Category, Product, Subcategory } from "@/pages/catalog/types";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  apiFetch.mockReset();
  toastMock.success.mockReset();
  vi.restoreAllMocks();
});

const categories: Category[] = [
  { id: "c-farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 10, isActive: true, productCount: 2 },
  { id: "c-health", name: "💊 국내 건강식품", shippingType: "domestic", sortOrder: 60, isActive: true, productCount: 1 },
  { id: "c-ovs", name: "✈️ 해외 건강식품", shippingType: "overseas", sortOrder: 70, isActive: true, productCount: 1 },
  { id: "c-brand", name: "🌏 브랜드별", shippingType: "domestic", sortOrder: 80, isActive: true, productCount: 2 }
];
const subcategories: Subcategory[] = [
  { id: "s-fruit", categoryId: "c-farm", parentId: null, name: "과일류", sortOrder: 0, productCount: 1 },
  { id: "s-kr", categoryId: "c-brand", parentId: null, name: "국내 건강식품", sortOrder: 0, productCount: 1 },
  { id: "s-kd", categoryId: "c-brand", parentId: "s-kr", name: "광동365", sortOrder: 0, productCount: 1 },
  { id: "s-ovs", categoryId: "c-brand", parentId: null, name: "해외 건강식품", sortOrder: 1, productCount: 1 },
  { id: "s-now", categoryId: "c-brand", parentId: "s-ovs", name: "나우푸드", sortOrder: 0, productCount: 1 }
];
const product = (id: string, categoryId: string, categoryLinks?: string[], shippingType: "domestic" | "overseas" = "domestic") => ({ id, categoryId, shippingType, ...(categoryLinks ? { categoryLinks } : {}) }) as Product;

describe("카테고리 거르기(여러 카테고리, 전체에서는 한 번)", () => {
  const tree = catalogCategoryTree(categories, subcategories);
  const vita = product("p-vita", "c-health", ["c-health", "s-kd"]);
  const now = product("p-now", "c-ovs", ["c-ovs", "s-now"], "overseas");
  const apple = product("p-apple", "c-farm");
  const list = [vita, now, apple];

  it("대표 카테고리 또는 함께 넣은 카테고리(그 위 칸 포함)로 찾고, 같은 상품은 한 번만", () => {
    expect(list.filter((item) => productInCategory(tree, item, ["c-health"])).map((item) => item.id)).toEqual(["p-vita"]);
    expect(list.filter((item) => productInCategory(tree, item, ["c-brand"])).map((item) => item.id)).toEqual(["p-vita", "p-now"]);
    expect(list.filter((item) => productInCategory(tree, item, ["s-kr"])).map((item) => item.id)).toEqual(["p-vita"]);
    // 아래 칸 버튼: 브랜드별 아래 상품이 있는 칸만(국내·해외 건강식품), 상품 수
    expect(childChips(tree, ["c-brand"], [vita, now]).map((chip) => [chip.name, chip.count])).toEqual([["국내 건강식품", 1], ["해외 건강식품", 1]]);
    expect(childChips(tree, ["s-ovs"], [vita, now]).map((chip) => [chip.name, chip.count])).toEqual([["나우푸드", 1]]);
    // 해외배송 상품이 들어 있는 브랜드별(국내 1차)도 해외배송에서 버튼으로
    expect([...linkedRootsByShipping(tree, list).overseas]).toEqual(["c-ovs", "c-brand"]);
    expect(extraCategoryPaths(tree, vita)).toEqual(["🌏 브랜드별 > 국내 건강식품 > 광동365"]);
    const options = categoryTreeOptions(tree, categories, "domestic").map((option) => option.label);
    expect(options).toEqual(["🥕 농산", "└ 과일류", "💊 국내 건강식품", "🌏 브랜드별", "└ 국내 건강식품", "　└ 광동365", "└ 해외 건강식품", "　└ 나우푸드"]);
  });
});

describe("상품 창 '함께 넣을 카테고리'", () => {
  const tree = catalogCategoryTree(categories, subcategories);

  it("칩에 경로를 보여 주고, 고르기로 더하고 ×로 뺍니다(대표 카테고리는 고를 칸에 없음)", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ProductCategoryLinksField tree={tree} primaryId="c-health" chips={["s-kd"]} onChange={onChange} ready />);
    expect(screen.getByText("🌏 브랜드별 > 국내 건강식품 > 광동365")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "🌏 브랜드별 > 국내 건강식품 > 광동365 빼기" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    rerender(<ProductCategoryLinksField tree={tree} primaryId="c-health" chips={["s-kd"]} onChange={onChange} ready />);
    fireEvent.click(screen.getByRole("button", { name: /카테고리 추가/ }));
    const select = screen.getByRole("combobox", { name: "함께 넣을 카테고리 고르기" }) as HTMLSelectElement;
    const values = [...select.options].map((option) => option.value);
    expect(values).not.toContain("c-health");
    expect(values).not.toContain("s-kd");
    fireEvent.change(select, { target: { value: "s-now" } });
    expect(onChange).toHaveBeenLastCalledWith(["s-kd", "s-now"]);
  });

  it("DB 업데이트(040) 전이면 고를 수 없고 안내만", () => {
    render(<ProductCategoryLinksField tree={tree} primaryId="c-health" chips={[]} onChange={vi.fn()} ready={false} />);
    expect(screen.getByText(/운영 배포\(DB 업데이트 040\) 뒤에/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /카테고리 추가/ })).toBeNull();
  });
});

const preview = (overrides: Partial<CategoryAlignPreview> = {}): CategoryAlignPreview => ({
  ready: true,
  compared: true,
  lastCompareAt: "2026-11-30T00:12:00.000Z",
  baljuoraCategoryCount: 14,
  tree: {
    creates: [{ path: "🌏 브랜드별", depth: 1, shippingType: "domestic" }, { path: "🌏 브랜드별 > 국내 건강식품", depth: 2, shippingType: null }, { path: "🌏 브랜드별 > 국내 건강식품 > 광동365", depth: 3, shippingType: null }],
    renames: [{ from: "🎁 선물세트", to: "🎁 선물 세트", depth: 1 }],
    moves: [],
    doogoOnly: ["🥫 식품"],
    notes: []
  },
  products: { linked: 5, known: 5, change: 4, linksChange: 4, primaryMove: 1, brandOnly: 1, shippingKept: 0, multi: 2, emptyInBaljuora: 0, unknownIds: 0, samples: [{ id: "p-1", name: "광동 비타500", from: ["💊 국내 건강식품"], to: ["💊 국내 건강식품", "🌏 브랜드별 > 국내 건강식품 > 광동365"], primaryFrom: null, primaryTo: null }] },
  pending: 6,
  run: null,
  last: null,
  ...overrides
});

describe("발주오라 카테고리와 똑같이 맞추기 칸", () => {
  it("바뀔 것을 먼저 보여 주고, 확인하면 끝날 때까지 이어 부른 뒤 '같아요'와 다시 불러오기", async () => {
    const done = { ...preview(), pending: 0, tree: { creates: [], renames: [], moves: [], doogoOnly: ["🥫 식품"], notes: [] }, last: { startedAt: "2026-11-30T01:00:00.000Z", finishedAt: "2026-11-30T01:01:00.000Z", by: "admin", totals: { createdCategories: 3, renamed: 1, moved: 0, products: 5, linksChanged: 4, primaryMoved: 1, failed: 0 }, failures: [], doogoOnly: 1 } };
    const runCalls: number[] = [];
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/categories/align") return json(preview());
      if (path === "/baljuora/admin/categories/align/run") {
        runCalls.push(runCalls.length);
        return json(runCalls.length === 1
          ? { done: false, busy: false, preview: { ...preview(), run: { startedAt: "x", by: "admin", totals: { createdCategories: 3, renamed: 1, moved: 0, products: 150, linksChanged: 3, primaryMoved: 1, failed: 0 }, treeDone: true, busy: false } } }
          : { done: true, busy: false, preview: done });
      }
      return json({});
    });
    const onDone = vi.fn();
    const confirmMock = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmMock);
    render(<MemoryRouter><BaljuoraCategoryAlignCard onDone={onDone} /></MemoryRouter>);
    expect(await screen.findByText("새로 만들 카테고리")).toBeTruthy();
    const stats = document.querySelector(".bca-stats") as HTMLElement;
    expect(within(stats).getByText("3")).toBeTruthy();
    fireEvent.click(screen.getByText("무엇이 바뀌는지 자세히 보기"));
    expect(screen.getByText("🌏 브랜드별 > 국내 건강식품 > 광동365")).toBeTruthy();
    expect(screen.getByText("🎁 선물 세트")).toBeTruthy();
    expect(screen.getByText(/DB센터에만 있는 카테고리 1개\(지우지 않음\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "발주오라와 똑같이 맞추기" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(runCalls).toHaveLength(2);
    expect(confirmMock).toHaveBeenCalledWith(expect.stringContaining("새로 만들 카테고리 3개"));
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("새 카테고리 3개"));
    expect(await screen.findByText(/발주오라와 카테고리가 같아요/)).toBeTruthy();
  });

  it("비교 전·DB 업데이트 전이면 안내만", async () => {
    apiFetch.mockImplementation(async () => json(preview({ compared: false })));
    render(<MemoryRouter><BaljuoraCategoryAlignCard /></MemoryRouter>);
    expect(await screen.findByText(/발주오라 카테고리를 아직 읽지 않았어요/)).toBeTruthy();
    cleanup();
    apiFetch.mockImplementation(async () => json(preview({ ready: false })));
    render(<MemoryRouter><BaljuoraCategoryAlignCard /></MemoryRouter>);
    expect(await screen.findByText(/운영 배포\(DB 업데이트 040\)/)).toBeTruthy();
  });
});

describe("상품 카테고리 화면(3단계 트리·상품 수)", () => {
  it("2차 아래 3차를 줄로 보여 주고 칸마다 상품 수, 브랜드별 아래는 보기만", async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/catalog/admin/categories/summary") return json({ ready: true, categories, subcategories });
      if (path === "/baljuora/admin/categories/align") return json(preview({ pending: 0 }));
      return json({});
    });
    const data = { categories, subcategories, products: [], notices: [], priceHistory: [], recentSoldOutIssues: [], settings: {}, sourcingRequests: [] } as unknown as AdminCatalogData;
    render(<MemoryRouter><CategoriesAdmin data={data} refresh={vi.fn(async () => undefined)} /></MemoryRouter>);
    const brandTree = await screen.findByLabelText("🌏 브랜드별 아래 카테고리");
    expect(within(brandTree).getByText("광동365")).toBeTruthy();
    expect(within(brandTree).getByText("나우푸드")).toBeTruthy();
    // 브랜드별 아래는 발주오라 기준이라 이름 바꾸기·삭제·추가 버튼 없음
    expect(within(brandTree).queryByRole("button", { name: /이름 바꾸기|삭제|추가/ })).toBeNull();
    expect(screen.getByText(/브랜드별 아래는 발주오라 카테고리와 똑같이 둡니다/)).toBeTruthy();
    // 농산 > 과일류: 이름 바꾸기·3차 추가·삭제
    const farm = screen.getByLabelText("🥕 농산 2차 카테고리");
    expect(within(farm).getByRole("button", { name: "과일류 아래 3차 추가" })).toBeTruthy();
    fireEvent.click(within(farm).getByRole("button", { name: "과일류 아래 3차 추가" }));
    expect(await screen.findByLabelText("과일류 아래 3차 카테고리 이름")).toBeTruthy();
    // 1차 상품 수 = 대표 카테고리 + 함께 넣은 카테고리(서버 계산 그대로)
    const brandRow = screen.getByText("🌏 브랜드별", { selector: ".category-admin-row > span" }).closest(".category-admin-row") as HTMLElement;
    expect(within(brandRow).getByText("상품 2개")).toBeTruthy();
  });
});
