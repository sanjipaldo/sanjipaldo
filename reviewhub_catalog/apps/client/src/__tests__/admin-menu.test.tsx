// 관리자 메뉴 개편(2026-12-19 관리자 요청 "메뉴가 너무 많아 헷갈린다 — 두고 허브처럼 간단하면서 명료하게"):
// 화면 28개(예전 메뉴 29줄 · 묶음 4개 접기)를 메뉴 10개로 묶고, 묶은 메뉴는 화면 위 탭 줄로 오갑니다. 화면 주소·기능은 그대로.
// 같은 날 '셀러 회원'(/admin/members)을 운영 묶음 첫 메뉴로 더해 화면 29개 · 메뉴 11개.
// 2026-12-25 공급사 관리에 '삭제된 공급사'(/admin/deletedSuppliers) 탭을 더해 화면 30개(메뉴는 11개 그대로),
// 같은 날 공지·팝업에 '추천 상품'(/admin/picks)을 더해 화면 31개,
// 2026-12-27 공지·팝업에 '품절·가격 카톡'(/admin/kakaoNotices)을 더해 화면 32개.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_MENUS, ADMIN_MENU_GROUP_LABELS, adminMenuHref, adminMenuOf, adminPageLabel, type AdminSection } from "@/lib/admin-menu";
import { AdminMenuTabs } from "@/pages/admin/admin-menu-tabs";

const root = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.resolve(root, file), "utf8");
const allSections = (read("lib/admin-menu.ts").match(/type AdminSection = ([^;]+);/)?.[1].match(/"([a-zA-Z]+)"/g) ?? []).map((value) => value.replace(/"/g, "")) as AdminSection[];

const api = vi.hoisted(() => ({ pending: 0, profileChanges: 0, soldOut: 0, soldOutLatest: [] as unknown[], calls: [] as string[] }));

vi.mock("@/lib/auth", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "reviewhub-master-admin", name: "마스터 관리자" } }, isPending: false, refetch: vi.fn() }),
    signOut: vi.fn(async () => undefined),
    getSession: vi.fn(async () => ({ data: null }))
  },
  clearAuthToken: vi.fn(),
  getAuthToken: () => "token-1"
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(async (pathName: string) => {
    api.calls.push(pathName);
    if (pathName.startsWith("/catalog/admin/supplier-requests/summary")) {
      return new Response(JSON.stringify({ ok: true, data: { pending: api.pending, profileChanges: api.profileChanges, soldOut: api.soldOut, soldOutLatest: api.soldOutLatest } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: false, error: { message: "시험에서는 빈 응답" } }), { status: 404 });
  })
}));

beforeEach(() => {
  api.pending = 0;
  api.profileChanges = 0;
  api.soldOut = 0;
  api.soldOutLatest = [];
  api.calls = [];
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("메뉴 구성(lib/admin-menu.ts)", () => {
  it("메뉴 11개(2026-12-19 셀러 회원 더함) · 묶음 제목 3개(상품·판매 · 공급사·정산 · 운영) · 순서", () => {
    expect(ADMIN_MENUS.map((menu) => menu.label)).toEqual(["홈", "상품 관리", "발주오라 동기화", "판매·매출", "환불 송금", "공급사 관리", "정산·세금계산서", "통장 입출금", "셀러 회원", "공지·팝업", "설정"]);
    expect(ADMIN_MENUS.map((menu) => menu.group ?? "-")).toEqual(["-", "shop", "shop", "shop", "shop", "partner", "partner", "partner", "operations", "operations", "operations"]);
    expect(ADMIN_MENU_GROUP_LABELS).toEqual({ shop: "상품·판매", partner: "공급사·정산", operations: "운영" });
  });

  it("화면 32개(2026-12-25 삭제된 공급사 · 추천 상품 · 2026-12-27 품절·가격 카톡 더함)가 모두 꼭 한 메뉴에 들어 있고(빠지거나 겹치는 화면 없음) 주소(/admin/<section>)도 그대로 있어요", () => {
    expect(allSections.length).toBe(32);
    const inMenus = ADMIN_MENUS.flatMap((menu) => menu.pages.map((page) => page.section));
    expect([...inMenus].sort()).toEqual([...allSections].sort());
    expect(new Set(inMenus).size).toBe(inMenus.length);
    const app = read("App.tsx");
    for (const section of allSections) expect(app, section).toContain(`<Route path="/admin/${section}" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="${section}" /></AdminGuard>} />`);
  });

  it("묶은 메뉴 안 화면 이름 · 메뉴를 누르면 첫 화면", () => {
    const pages = (key: string) => ADMIN_MENUS.find((menu) => menu.key === key)?.pages.map((page) => page.label);
    expect(pages("products")).toEqual(["상품 리스트", "카테고리", "옵션 묶음", "신규상품", "진열순서", "배송 정책", "가격변동 이력"]);
    expect(pages("sales")).toEqual(["판매 현황", "매출 분석", "매출처(셀러)"]);
    expect(pages("suppliers")).toEqual(["공급사 목록", "변경 요청", "입점·소싱 요청", "삭제된 공급사"]);
    expect(adminMenuOf("deletedSuppliers").label).toBe("공급사 관리");
    expect(adminPageLabel("deletedSuppliers")).toBe("삭제된 공급사");
    expect(pages("money")).toEqual(["공급사 정산", "정산서 발송내역", "세금계산서"]);
    expect(pages("bank")).toEqual(["입/출금 조회", "출금 대조"]);
    expect(pages("notices")).toEqual(["공지·필독", "팝업 관리", "추천 상품", "품절·가격 카톡", "사용방법", "백과사전 검색량"]);
    expect(adminMenuOf("kakaoNotices").label).toBe("공지·팝업");
    expect(adminPageLabel("kakaoNotices")).toBe("품절·가격 카톡");
    expect(pages("settings")).toEqual(["내 설정", "관리자 계정", "DB 백업"]);
    expect(adminMenuOf("categories").label).toBe("상품 관리");
    expect(adminMenuOf("purchaseReconcile").label).toBe("통장 입출금");
    expect(adminMenuOf("backup").label).toBe("설정");
    expect(adminMenuHref(adminMenuOf("categories"))).toBe("/admin/products");
    expect(adminMenuHref(adminMenuOf("taxInvoices"))).toBe("/admin/settlements");
    expect(adminMenuHref(adminMenuOf("refunds"))).toBe("/admin/refunds");
    expect(adminPageLabel("bankAccount")).toBe("입/출금 조회");
    expect(adminPageLabel("sort")).toBe("진열순서");
  });
});

describe("화면 위 탭 줄(AdminMenuTabs)", () => {
  const renderTabs = (section: AdminSection, badges?: Parameters<typeof AdminMenuTabs>[0]["badges"]) => render(
    <MemoryRouter initialEntries={[`/admin/${section}`]}>
      <AdminMenuTabs section={section} badges={badges} />
    </MemoryRouter>
  );

  it("상품 관리 > 카테고리: 같은 메뉴 화면 7개가 순서대로, 지금 화면만 aria-current · 누르면 그 화면 주소", () => {
    renderTabs("categories");
    const tabs = within(screen.getByRole("navigation", { name: "상품 관리 화면" })).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["상품 리스트", "카테고리", "옵션 묶음", "신규상품", "진열순서", "배송 정책", "가격변동 이력"]);
    expect(tabs.map((tab) => tab.getAttribute("href"))).toEqual(["/admin/products", "/admin/categories", "/admin/bundles", "/admin/newProducts", "/admin/sort", "/admin/shippingPolicies", "/admin/history"]);
    expect(tabs.filter((tab) => tab.getAttribute("aria-current") === "page").map((tab) => tab.textContent)).toEqual(["카테고리"]);
    expect(tabs[1].className).toContain("is-active");
  });

  it("화면이 하나뿐인 메뉴(홈·발주오라 동기화·환불 송금)는 탭 줄 없음", () => {
    for (const section of ["home", "sync", "refunds"] as AdminSection[]) {
      const { container, unmount } = renderTabs(section);
      expect(container.querySelector(".admin-menu-tabs"), section).toBeNull();
      unmount();
    }
  });

  it("숫자: 변경 요청 승인 대기·공급사 정보 변경 알림은 그 탭에(0이면 숨김)", () => {
    renderTabs("supplierRequests", { suppliers: { count: 0, label: "공급사 정보 변경 알림 0건" }, supplierRequests: { count: 3, label: "승인 대기 3건" } });
    const nav = screen.getByRole("navigation", { name: "공급사 관리 화면" });
    expect(within(nav).getByRole("link", { name: "변경 요청 승인 대기 3건" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "공급사 목록" }).querySelector(".amt-badge")).toBeNull();
  });

  it("휴대폰: 탭 숫자가 늦게 붙어 탭이 넓어져도 맨 끝 지금 탭('삭제된 공급사')이 잘리지 않게 다시 옮기고, 사람이 민 뒤에는 그대로(2026-12-25)", () => {
    // happy-dom은 배치를 계산하지 않아 탭 줄 폭·탭 위치를 직접 정하고, 크기 바뀜 알림(ResizeObserver)은 직접 부릅니다.
    let notify: () => void = () => undefined;
    const observed: Element[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe(target: Element) {
        observed.push(target);
      }
      unobserve() {}
      disconnect() {}
    });
    try {
      renderTabs("deletedSuppliers", { supplierRequests: { count: 1, label: "승인 대기 1건" } });
      const nav = screen.getByRole("navigation", { name: "공급사 관리 화면" });
      const tabs = [...nav.querySelectorAll<HTMLElement>(".amt-tab")];
      expect(tabs[3].getAttribute("aria-current")).toBe("page");
      // 탭 줄과 탭마다 크기를 봄(숫자·글꼴이 늦게 붙어 탭이 넓어지는 것까지)
      expect(observed).toEqual([nav, ...tabs]);
      // 390px 휴대폰 흉내: 탭 줄 370px · 탭 사이 6px · '변경 요청'은 숫자가 붙기 전 87px → 붙으면 115px
      const widths = [100, 87, 120, 115];
      let scroll = 0;
      const content = () => 2 + widths.reduce((sum, width) => sum + width, 0) + 6 * (widths.length - 1) + 2;
      Object.defineProperty(nav, "clientWidth", { configurable: true, get: () => 370 });
      Object.defineProperty(nav, "scrollWidth", { configurable: true, get: content });
      Object.defineProperty(nav, "scrollLeft", {
        configurable: true,
        get: () => scroll,
        set: (value: number) => {
          scroll = Math.min(Math.max(0, content() - 370), Math.max(0, value));
        }
      });
      tabs.forEach((tab, index) => {
        Object.defineProperty(tab, "offsetWidth", { configurable: true, get: () => widths[index] });
        Object.defineProperty(tab, "offsetLeft", { configurable: true, get: () => 2 + widths.slice(0, index).reduce((sum, width) => sum + width, 0) + 6 * index });
      });
      const activeCut = () => Math.max(0, tabs[3].offsetLeft + tabs[3].offsetWidth - (scroll + 370));

      act(() => notify());
      expect(activeCut()).toBe(0);
      widths[1] = 115; // '변경 요청 1' 숫자가 붙음 → 그대로 두면 지금 탭이 26px 잘림(운영 휴대폰 화면과 같은 값)
      expect(activeCut()).toBe(26);
      act(() => notify());
      expect(activeCut()).toBe(0);
      expect(scroll).toBe(content() - 370);

      // 사람이 탭 줄을 직접 밀면 그 자리를 지킴
      fireEvent.pointerDown(nav);
      nav.scrollLeft = 0;
      widths[0] = 108;
      act(() => notify());
      expect(scroll).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("관리자 틀(CatalogAdmin)의 왼쪽 메뉴·휴대폰 아래 탭·위 줄 제목", () => {
  async function renderAdmin(section: AdminSection) {
    const { CatalogAdmin } = await import("@/pages/admin/CatalogAdmin");
    render(
      <MemoryRouter initialEntries={[`/admin/${section}`]}>
        <Routes>
          <Route path="/admin/:section" element={<CatalogAdmin section={section} />} />
        </Routes>
      </MemoryRouter>
    );
    return screen.getByRole("navigation", { name: "관리자 메뉴" });
  }
  const navLabels = (nav: HTMLElement) => [...nav.querySelectorAll(".admin-nav-label")].map((node) => node.textContent);

  it("메뉴 11줄 + 묶음 제목 3개(접는 버튼 없음) · 지금 메뉴만 진하게 · 위 줄 제목은 메뉴 이름 · 탭 줄은 그 메뉴 화면", async () => {
    const nav = await renderAdmin("backup");
    expect(navLabels(nav)).toEqual(["홈", "상품 관리", "발주오라 동기화", "판매·매출", "환불 송금", "공급사 관리", "정산·세금계산서", "통장 입출금", "셀러 회원", "공지·팝업", "설정"]);
    expect([...nav.querySelectorAll(".admin-nav-caption")].map((node) => node.textContent)).toEqual(["상품·판매", "공급사·정산", "운영"]);
    expect(within(nav).queryAllByRole("button")).toEqual([]);
    const active = nav.querySelectorAll("a.active");
    expect(active).toHaveLength(1);
    expect(active[0].textContent).toBe("설정");
    // 메뉴는 첫 화면(내 설정)으로 가는 링크라 지금 화면(DB 백업)과 다르면 aria-current="true"
    expect(active[0].getAttribute("href")).toBe("/admin/settings");
    expect(active[0].getAttribute("aria-current")).toBe("true");
    expect(document.querySelector(".admin-topbar strong")?.textContent).toBe("설정");
    const tabs = within(screen.getByRole("navigation", { name: "설정 화면" })).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["내 설정", "관리자 계정", "DB 백업"]);
    expect(tabs[2].getAttribute("aria-current")).toBe("page");
    // 아래 탭(상품·홈·판매·정산)에 없는 메뉴면 '메뉴'가 진하게
    const bottom = screen.getByRole("navigation", { name: "관리자 아래 메뉴" });
    expect(within(bottom).queryAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page")).toEqual([]);
  });

  it("상품 관리 첫 화면: 메뉴 aria-current=page · 아래 탭 '상품' · 메뉴 링크는 모두 각 메뉴 첫 화면", async () => {
    const nav = await renderAdmin("sort");
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/admin/home", "/admin/products", "/admin/sync", "/admin/sales", "/admin/refunds", "/admin/suppliers", "/admin/settlements", "/admin/bankAccount", "/admin/members", "/admin/notices", "/admin/settings"]);
    expect(nav.querySelector("a.active")?.textContent).toBe("상품 관리");
    expect(document.querySelector(".admin-topbar strong")?.textContent).toBe("상품 관리");
    const bottom = screen.getByRole("navigation", { name: "관리자 아래 메뉴" });
    expect(within(bottom).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent)).toEqual(["상품"]);
  });

  it("공급사 관리: 메뉴 줄 숫자 = 승인 대기 + 공급사 정보 변경 · 안쪽 탭에는 따로 · 아래 탭 '정산'", async () => {
    api.pending = 3;
    api.profileChanges = 2;
    const nav = await renderAdmin("sourcing");
    await waitFor(() => expect(nav.querySelector(".admin-nav-badge")?.textContent).toBe("5"));
    expect(nav.querySelector(".admin-nav-badge")?.getAttribute("aria-label")).toBe("변경 요청 승인 대기 3건 · 공급사 정보 변경 알림 2건");
    expect(nav.querySelector("a.active")?.textContent).toBe("공급사 관리5");
    const tabs = screen.getByRole("navigation", { name: "공급사 관리 화면" });
    expect(within(tabs).getByRole("link", { name: "공급사 목록 공급사 정보 변경 알림 2건" })).toBeTruthy();
    expect(within(tabs).getByRole("link", { name: "변경 요청 승인 대기 3건" })).toBeTruthy();
    expect(within(tabs).getByRole("link", { name: "입점·소싱 요청" }).getAttribute("aria-current")).toBe("page");
    // 2026-12-25: 네 번째 탭 '삭제된 공급사'(숫자 없음)
    expect(within(tabs).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/admin/suppliers", "/admin/supplierRequests", "/admin/sourcing", "/admin/deletedSuppliers"]);
    expect(within(tabs).getByRole("link", { name: "삭제된 공급사" }).querySelector(".amt-badge")).toBeNull();
    const bottom = screen.getByRole("navigation", { name: "관리자 아래 메뉴" });
    expect(within(bottom).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent)).toEqual(["정산"]);
  });

  it("공급사 품절 요청(2026-12-29): 오른쪽 아래 빨간 알림 창 · 변경 요청 탭 숫자 글에 품절 요청 수 · 변경 요청 화면에서는 숨김", async () => {
    api.pending = 2;
    api.soldOut = 1;
    api.soldOutLatest = [{ id: "req-1", supplierName: "봄날농원", productName: "봄날 사과 5kg", requestedAt: "2026-12-29T05:02:00.000Z", withOtherChanges: false }];
    await renderAdmin("sourcing");
    const alert = await screen.findByRole("status", { name: "공급사 품절 요청 알림" });
    expect(alert.parentElement?.className).toBe("admin-float-alerts");
    expect(alert.textContent).toContain("봄날 사과 5kg");
    expect(within(alert).getByRole("link", { name: "품절 처리하러 가기" }).getAttribute("href")).toBe("/admin/supplierRequests");
    const tabs = screen.getByRole("navigation", { name: "공급사 관리 화면" });
    expect(within(tabs).getByRole("link", { name: "변경 요청 승인 대기 2건 · 품절 요청 1건" })).toBeTruthy();
    cleanup();
    // 변경 요청 화면에서는 그 목록이 대신(알림 창 없음)
    await renderAdmin("supplierRequests");
    const requestTabs = screen.getByRole("navigation", { name: "공급사 관리 화면" });
    await waitFor(() => expect(within(requestTabs).getByRole("link", { name: "변경 요청 승인 대기 2건 · 품절 요청 1건" })).toBeTruthy());
    expect(screen.queryByRole("status", { name: "공급사 품절 요청 알림" })).toBeNull();
  });

  it("예전 메뉴 묶음 접기 기억(doogo:admin:nav-groups)은 더 쓰지 않아요", async () => {
    window.localStorage.setItem("doogo:admin:nav-groups", JSON.stringify({ product: false, baljuora: false, supplier: false, operations: false }));
    const nav = await renderAdmin("refunds");
    expect(navLabels(nav)).toHaveLength(11);
    expect(nav.querySelector("a.active")?.textContent).toBe("환불 송금");
    expect(document.querySelector(".admin-menu-tabs")).toBeNull();
    expect(read("pages/admin/CatalogAdmin.tsx")).not.toMatch(/doogo:admin:nav-groups|openNavGroups|adminNavGroupLabels/);
  });
});
