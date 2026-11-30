// 2026-11-30 관리자 요청 "DB센터에서 묶은 옵션 묶음을 발주오라에도 똑같은 묶음상품으로 · 자동 묶음 254개를 저장한 묶음으로 싹 옮기면서
// 발주오라 묶음상품 리스트와 같은지 보여 줘" — 옵션 묶음 관리 맨 위 '발주오라 묶음상품' 칸·비교 팝업·줄마다 칩
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { BaljuoraBundlesCard, BundleCompareModal, bundleDiffText, type BundleOverview, type BundleOverviewGroup } from "@/pages/admin/BaljuoraBundlesCard";
import { ProductGroupsAdmin } from "@/pages/admin/ProductGroupsAdmin";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  apiFetch.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  window.localStorage.clear();
});

const group = (id: string, overrides: Partial<BundleOverviewGroup> = {}): BundleOverviewGroup => ({
  id,
  auto: false,
  key: null,
  name: `묶음 ${id}`,
  categoryId: "sea",
  imageUrl: null,
  size: 3,
  status: "same",
  change: null,
  linked: true,
  bundle: { id: `bj-${id}`, name: `묶음 ${id}`, size: 3, imageUrl: null, isVisible: true },
  unregistered: [],
  added: [],
  removed: [],
  nameDiffers: false,
  orderDiffers: false,
  bundleProductsUnknown: false,
  overlaps: [],
  autoAction: null,
  ...overrides
});

const counts = (overrides: Partial<BundleOverview["counts"]> = {}): BundleOverview["counts"] => ({ saved: 0, auto: 0, same: 0, differs: 0, missing: 0, overlap: 0, unregistered: 0, baljuoraOnly: 0, autoSame: 0, willCreate: 0, willUpdate: 0, ...overrides });

const notRead: BundleOverview = { ready: true, read: null, counts: counts({ auto: 2 }), groups: [], baljuoraOnly: [], lastPush: null };

const readOverview: BundleOverview = {
  ready: true,
  read: { at: "2026-11-30T05:00:00.000Z", complete: true, error: null, count: 4 },
  counts: counts({ saved: 3, auto: 2, same: 1, differs: 1, missing: 1, baljuoraOnly: 1, autoSame: 1, willCreate: 1, willUpdate: 0 }),
  groups: [
    group("g-same", { name: "[본] 벌교 새꼬막", size: 4 }),
    group("g-diff", { name: "[제] 벌교 새꼬막", status: "differs", change: "initial", added: [{ id: "p-10", name: "[제] 벌교 새꼬막 대 10kg" }], removed: [{ id: "bjp-9", name: "[제] 새꼬막 2kg" }], bundle: { id: "bj-diff", name: "[제] 벌교 새꼬막 (3개)", size: 3, imageUrl: null, isVisible: true } }),
    group("g-miss", { name: "[본] 설향 딸기", status: "missing", linked: false, bundle: null, autoAction: "create" }),
    group("auto-k1", { auto: true, key: "k1", name: "[본] 샤인머스캣", status: "same" }),
    group("auto-k2", { auto: true, key: "k2", name: "[본] 한라봉", status: "missing", linked: false, bundle: null })
  ],
  baljuoraOnly: [{ id: "bj-only", name: "[본] 발주오라에서 만든 묶음", size: 2, imageUrl: null, isVisible: true, overlaps: [] }],
  lastPush: null
};

describe("발주오라 묶음상품 칸", () => {
  it("읽기 전: 안내 · '발주오라 묶음 읽고 비교' → 작업 코드와 발주오라 창", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/bundles") return json(notRead);
      if (path === "/baljuora/admin/bundles/read") {
        expect(init?.method).toBe("POST");
        return json({ job: { id: "job-r", type: "compare", status: "waiting", expiresAt: new Date(Date.now() + 1800_000).toISOString(), progress: null, summary: null }, code: "ABCDE23456", consoleUrl: "https://console.baljuora.com/doogofood/dashboard#doogo-sync=ABCDE23456" });
      }
      return json({ job: { id: "job-r", type: "compare", status: "waiting", expiresAt: new Date(Date.now() + 1800_000).toISOString(), progress: null, summary: null } });
    });
    render(<MemoryRouter><BaljuoraBundlesCard ready autoCount={254} autoProductCount={1140} savedCount={2} onSaved={() => undefined} /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText(/아직 발주오라 묶음상품을 읽지 않았어요/)).toBeTruthy());
    expect(screen.getByRole("button", { name: /자동 묶음 254개 모두 저장/ })).toBeTruthy();
    // 읽기 전에는 보내기 버튼이 없어요(같은 묶음을 두 번 만들지 않게)
    expect(screen.queryByRole("button", { name: /발주오라로 보내기/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /발주오라 묶음 읽고 비교/ }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.stringContaining("#doogo-sync=ABCDE23456"), "doogo-baljuora"));
    expect(await screen.findByText(/발주오라 묶음 읽기 · 발주오라 창에서 시작을 기다리는 중/)).toBeTruthy();
    expect(screen.getByText("ABCDE-23456")).toBeTruthy();
  });

  it("자동 묶음 모두 저장: 확인 창 → save-auto → 저장한 묶음 다시 불러오기", async () => {
    const onSaved = vi.fn();
    let saved = false;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/bundles") return json(saved ? readOverview : { ...readOverview, counts: { ...readOverview.counts, saved: 0 } });
      if (path === "/catalog/admin/groups/save-auto") {
        expect(init?.method).toBe("POST");
        saved = true;
        return json({ saved: 254, products: 1140, groups: [] });
      }
      throw new Error(`unexpected ${path}`);
    });
    render(<MemoryRouter><BaljuoraBundlesCard ready autoCount={254} autoProductCount={1140} savedCount={0} onSaved={onSaved} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /자동 묶음 254개 모두 저장/ }));
    const dialog = await screen.findByRole("dialog", { name: /자동 묶음 254개를 저장한 묶음으로 옮길까요/ });
    // 발주오라와 비교한 결과를 확인 창에서 먼저 보여 줘요(자동 묶음 2개 중 같음 1 · 없음 1)
    expect(within(dialog).getByText(/발주오라 묶음상품과 비교/).textContent).toContain("같음 1");
    expect(within(dialog).getByText(/상품 1,140개/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /254개 모두 저장/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("자동 묶음 254개(상품 1,140개)를 저장한 묶음으로 옮겼어요"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("읽은 뒤: 저장한 묶음·자동 묶음·발주오라에만 숫자 → 누르면 그 탭 · 다른 묶음 고르고 보내기", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    let pushed: unknown = null;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/bundles") return json(readOverview);
      if (path === "/baljuora/admin/bundles/push") {
        pushed = JSON.parse(String(init?.body));
        return json({ job: { id: "job-p", type: "push", status: "waiting", expiresAt: new Date(Date.now() + 1800_000).toISOString(), progress: null, summary: null }, code: "PUSHCODE23", consoleUrl: "https://console.baljuora.com/doogofood/dashboard#doogo-sync=PUSHCODE23" });
      }
      return json({ job: { id: "job-p", type: "push", status: "waiting", expiresAt: new Date(Date.now() + 1800_000).toISOString(), progress: null, summary: null } });
    });
    render(<MemoryRouter><BaljuoraBundlesCard ready autoCount={2} autoProductCount={6} savedCount={3} onSaved={() => undefined} /></MemoryRouter>);
    expect(await screen.findByText(/발주오라 묶음상품/, { selector: ".bbx-read" })).toBeTruthy();
    const savedGroup = screen.getByLabelText("저장한 묶음 비교");
    expect(within(savedGroup).getByRole("button", { name: "다름 1개 보기" })).toBeTruthy();
    expect(within(screen.getByLabelText("자동 묶음 비교")).getByRole("button", { name: "발주오라에 없음 1개 보기" })).toBeTruthy();
    fireEvent.click(within(savedGroup).getByRole("button", { name: "다름 1개 보기" }));
    const dialog = await screen.findByRole("dialog", { name: /DB센터 묶음 ↔ 발주오라 묶음상품/ });
    expect(within(dialog).getByRole("tab", { name: /다름/ }).getAttribute("aria-selected")).toBe("true");
    expect(within(dialog).getByText("[제] 벌교 새꼬막 (3개)")).toBeTruthy();
    expect(within(dialog).getByText(/DB센터에만: \[제\] 벌교 새꼬막 대 10kg/)).toBeTruthy();
    // 저절로 보낼 것(발주오라에 없는 저장한 묶음 1개) + 고른 것
    expect(within(dialog).getByText(/저절로 보낼 것 1개/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "DB센터대로 맞추기" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /2개 발주오라로 보내기/ }));
    await waitFor(() => expect(pushed).toEqual({ adopt: ["g-diff"], create: [] }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.stringContaining("#doogo-sync=PUSHCODE23"), "doogo-baljuora"));
    // 보내기 작업을 만들면 비교 창은 닫혀요
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("비교 팝업: 발주오라에만 있는 묶음·검색·자동 묶음은 저장해야 보낸다는 안내", async () => {
    const onlyAuto: BundleOverview = { ...readOverview, counts: { ...readOverview.counts, saved: 0 }, groups: readOverview.groups.filter((row) => row.auto) };
    render(<BundleCompareModal overview={onlyAuto} initialTab="only" busy={false} onClose={() => undefined} onPush={() => undefined} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("[본] 발주오라에서 만든 묶음")).toBeTruthy();
    expect(within(dialog).getByText(/DB센터 묶음과 겹치는 상품이 없어요/)).toBeTruthy();
    expect(within(dialog).getByText(/자동 묶음은 저장해야 발주오라로 보낼 수 있어요/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /발주오라로 보내기/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("tab", { name: /전체/ }));
    fireEvent.change(within(dialog).getByRole("searchbox", { name: "묶음 이름 검색" }), { target: { value: "한라봉" } });
    expect(within(dialog).getByText("[본] 한라봉")).toBeTruthy();
    expect(within(dialog).queryByText("[본] 샤인머스캣")).toBeNull();
  });

  it("다른 까닭 글자", () => {
    expect(bundleDiffText(group("x", { status: "missing", bundle: null, auto: true }))).toContain("저장하면 발주오라에 새로 등록해요");
    expect(bundleDiffText(group("x", { status: "differs", change: "doogo", nameDiffers: true, bundle: { id: "b", name: "옛 이름", size: 3, imageUrl: null, isVisible: true } }))).toContain("이름 다름(발주오라: 옛 이름)");
    expect(bundleDiffText(group("x", { status: "differs", change: "baljuora" }))).toContain("발주오라에서 바꿨어요(저절로 덮어쓰지 않음)");
    expect(bundleDiffText(group("x", { status: "same", unregistered: [{ id: "p", name: "새 상품" }] }))).toContain("발주오라에 아직 없는 상품 1개(새 상품)");
    expect(bundleDiffText(group("x", { status: "overlap", bundle: null, overlaps: [{ bundleId: "b", name: "다른 묶음", shared: 2 }] }))).toContain("다른 묶음 2개");
  });
});

describe("옵션 묶음 관리 화면", () => {
  it("맨 위에 발주오라 묶음상품 칸, 저장한 묶음·자동 묶음 줄마다 발주오라와 같은지 칩", async () => {
    const product = (id: string, name: string, price: number) => ({ id, productCode: id.toUpperCase(), name, imageUrl: null, aPrice: 0, generalPrice: price, categoryId: "sea", shippingType: "domestic", isVisible: true, isSoldOut: false, isAlwaysOnSale: true, saleStartMonth: null, saleEndMonth: null });
    const products = [product("p1", "[본] 벌교 새꼬막 대", 30000), product("p2", "[본] 벌교 새꼬막 중", 25000), product("p3", "[본] 샤인머스캣 2kg", 20000), product("p4", "[본] 샤인머스캣 4kg", 38000)];
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/catalog/admin/groups") return json({ ready: true, groups: [{ id: "g-same", name: "[본] 벌교 새꼬막", imageUrl: null, categoryId: "sea", description: null, shippingNote: null, materialsUrl: null, displayOrder: 0, createdAt: "", updatedAt: "", items: [{ productId: "p1", sortOrder: 0, optionLabel: null, product: products[0] }, { productId: "p2", sortOrder: 1, optionLabel: null, product: products[1] }] }] });
      if (path === "/catalog/admin/groups/suggestions") return json({ ungroupedCount: 2, suggestions: [{ key: "k1", name: "[본] 샤인머스캣", categoryId: "sea", productIds: ["p3", "p4"] }], joins: [], excludedIds: [], products });
      if (path === "/catalog/admin/categories/summary") return json({ categories: [{ id: "sea", name: "🐟 수산", shippingType: "domestic", sortOrder: 30, isActive: true }] });
      if (path === "/catalog/admin/products") return json({ products });
      if (path === "/baljuora/admin/bundles") return json(readOverview);
      throw new Error(`unexpected ${path}`);
    });
    render(<MemoryRouter initialEntries={["/admin/bundles"]}><ProductGroupsAdmin /></MemoryRouter>);
    expect(await screen.findByRole("region", { name: "발주오라 묶음상품" })).toBeTruthy();
    // 자동 묶음 탭(처음): 샤인머스캣 = 발주오라와 같음
    const auto = await screen.findByText("[본] 샤인머스캣", { exact: false, selector: "strong" });
    expect(auto.closest("li")?.querySelector(".bbx-chip")?.textContent).toBe("발주오라와 같음");
    expect(screen.getByRole("button", { name: /자동 묶음 1개 모두 저장/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /저장한 묶음/ }));
    const saved = await screen.findByText("[본] 벌교 새꼬막", { selector: "strong" });
    expect(saved.closest("tr")?.querySelector(".bbx-chip")?.textContent).toBe("발주오라와 같음");
  });
});
