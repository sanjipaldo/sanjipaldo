// 휴대폰 관리자·공급사 센터 아래 앱 탭 · 위 줄 로고(2026-12-01 관리자 요청 "삼선 대신 쿠캣 앱처럼 화면 아래에, 위 왼쪽 로고는 누르면 홈").
// 탭 4개는 바로 그 화면으로, '전체'는 모든 메뉴(예전 왼쪽 메뉴)를 열고 닫습니다. 보이는 크기(720px 이하)는 CSS가 정하므로 여기서는 동작만 봅니다.
// 같은 날 두 번째 요청 "메뉴는 왼쪽, 홈은 가운데": 전체 · 상품 · 홈 · 판매 · 정산.
// 2026-12-03 관리자 요청 "하단에 있는 전체 부분은 메뉴로": 보이는 이름 '메뉴' · 화면 읽기 이름 '전체 메뉴'(menu.ariaLabel).
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BarChart3, Boxes, HandCoins, LayoutDashboard, Menu } from "lucide-react";
import { AppTabBar, TAB_IMAGES, TopbarHomeLogo, type AppTab } from "@/components/navigation/AppTabBar";

function Where() {
  const location = useLocation();
  return <output data-testid="path">{location.pathname}</output>;
}

function Shell({ badge = 0 }: { badge?: number }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const section = location.pathname.split("/")[2] ?? "home";
  const tabs: AppTab[] = [
    { key: "products", label: "상품", icon: Boxes, to: "/admin/products", active: section === "products" || section === "bundles" },
    { key: "home", label: "홈", icon: LayoutDashboard, to: "/admin/home", active: section === "home" },
    { key: "sales", label: "판매", icon: BarChart3, to: "/admin/sales", active: section === "sales" },
    { key: "settlements", label: "정산", icon: HandCoins, to: "/admin/settlements", active: section === "settlements" }
  ];
  return (
    <>
      <TopbarHomeLogo to="/admin/home" label="두고푸드 운영 홈으로" onNavigate={() => setOpen(false)} />
      <aside id="menu-sheet" data-open={open ? "yes" : "no"} />
      <AppTabBar label="관리자 아래 메뉴" tabs={tabs} menu={{ label: "메뉴", ariaLabel: "전체 메뉴", icon: Menu, open, onToggle: () => setOpen((value) => !value), onClose: () => setOpen(false), current: !tabs.some((tab) => tab.active), badge, controls: "menu-sheet" }} />
      <Where />
    </>
  );
}

function renderAt(path: string, badge?: number) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="*" element={<Shell badge={badge} />} /></Routes>
    </MemoryRouter>
  );
}

const nav = () => screen.getByRole("navigation", { name: "관리자 아래 메뉴" });
const activeLabels = () => Array.from(nav().querySelectorAll(".is-active")).map((node) => node.querySelector(".app-tabbar-label")?.textContent);

afterEach(() => cleanup());

describe("휴대폰 아래 탭(2026-12-01)", () => {
  it("'메뉴'는 맨 왼쪽, 홈은 다섯 칸 가운데 · 지금 화면의 탭만 진하게(aria-current), 누르면 그 화면으로", () => {
    renderAt("/admin/home");
    const order = Array.from(nav().children).map((node) => node.querySelector(".app-tabbar-label")?.textContent);
    expect(order).toEqual(["메뉴", "상품", "홈", "판매", "정산"]);
    expect(nav().children[0].tagName).toBe("BUTTON");
    expect(nav().children[2].getAttribute("href")).toBe("/admin/home");
    const links = Array.from(nav().querySelectorAll("a")).map((node) => [node.textContent, node.getAttribute("href")]);
    expect(links).toEqual([["상품", "/admin/products"], ["홈", "/admin/home"], ["판매", "/admin/sales"], ["정산", "/admin/settlements"]]);
    expect(activeLabels()).toEqual(["홈"]);
    expect(nav().querySelector('a[aria-current="page"]')?.textContent).toBe("홈");
    fireEvent.click(screen.getByRole("link", { name: "정산" }));
    expect(screen.getByTestId("path").textContent).toBe("/admin/settlements");
    expect(activeLabels()).toEqual(["정산"]);
  });

  it("같은 묶음 화면(옵션 묶음 관리)이면 '상품' 탭, 어느 탭에도 없는 화면(배송 정책·설정 등)이면 '메뉴'가 진하게", () => {
    renderAt("/admin/bundles");
    expect(activeLabels()).toEqual(["상품"]);
    cleanup();
    renderAt("/admin/backup");
    expect(activeLabels()).toEqual(["메뉴"]);
  });

  it("'메뉴'를 누르면 모든 메뉴가 열리고(그동안 '메뉴'만 진하게) 다시 누르거나 다른 탭을 누르면 닫힘", () => {
    renderAt("/admin/home");
    const menu = screen.getByRole("button", { name: "전체 메뉴" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(menu.getAttribute("aria-controls")).toBe("menu-sheet");
    fireEvent.click(menu);
    expect(document.getElementById("menu-sheet")?.dataset.open).toBe("yes");
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    expect(activeLabels()).toEqual(["메뉴"]);
    fireEvent.click(menu);
    expect(document.getElementById("menu-sheet")?.dataset.open).toBe("no");
    fireEvent.click(menu);
    fireEvent.click(screen.getByRole("link", { name: "판매" }));
    expect(document.getElementById("menu-sheet")?.dataset.open).toBe("no");
    expect(screen.getByTestId("path").textContent).toBe("/admin/sales");
  });

  it("지금 탭을 한 번 더 누르면 맨 위로(메뉴가 열려 있으면 닫기만)", () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    renderAt("/admin/home");
    fireEvent.click(screen.getByRole("link", { name: "홈" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    scrollTo.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "전체 메뉴" }));
    fireEvent.click(screen.getByRole("link", { name: "홈" }));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(document.getElementById("menu-sheet")?.dataset.open).toBe("no");
    vi.unstubAllGlobals();
  });

  it("탭 아이콘(2026-12-06 다섯 번째 요청 \"하단 메뉴 아이콘도 3D로 — 두고푸드와 잘 어울리게\"): 탭마다 3D 그림, 지금 탭은 연두 알약 · 아래 탭이 있는 동안 <html>에 has-app-tabbar", () => {
    renderAt("/admin/home");
    const keys = Array.from(nav().children).map((node) => node.getAttribute("data-tab"));
    expect(keys).toEqual(["menu", "products", "home", "sales", "settlements"]);
    // 칸마다 3D 그림(img) 하나 — 선 아이콘(svg) 없음
    const srcs = Array.from(nav().children).map((tab) => {
      expect(tab.querySelectorAll(".app-tabbar-icon svg"), tab.getAttribute("data-tab") ?? "").toHaveLength(0);
      const imgs = tab.querySelectorAll("img.app-tabbar-3d");
      expect(imgs, tab.getAttribute("data-tab") ?? "").toHaveLength(1);
      expect(imgs[0].getAttribute("alt")).toBe("");
      return imgs[0].getAttribute("src");
    });
    expect(srcs).toEqual(["card-index-dividers", "package", "house-garden", "chart-increasing", "money-bag"].map((name) => `/assets/icons3d/${name}.webp`));
    expect(TAB_IMAGES.requests).toBe("clipboard");
    expect(document.documentElement.classList.contains("has-app-tabbar")).toBe(true);
    cleanup();
    expect(document.documentElement.classList.contains("has-app-tabbar")).toBe(false);
    // 탭에 image를 주면 그 그림(공급사 '판매·정산'은 돈 주머니)
    render(
      <MemoryRouter initialEntries={["/supplier/home"]}>
        <AppTabBar label="공급사 아래 메뉴" tabs={[{ key: "sales", label: "판매·정산", icon: BarChart3, to: "/supplier/sales", active: false, image: "money-bag" }]} menu={{ label: "메뉴", icon: Menu, open: false, onToggle: () => undefined, onClose: () => undefined, current: true, controls: "x" }} />
      </MemoryRouter>
    );
    expect(screen.getByRole("link", { name: "판매·정산" }).querySelector("img")?.getAttribute("src")).toBe("/assets/icons3d/money-bag.webp");
    cleanup();
    const css = readFileSync(path.resolve(__dirname, "../components/navigation/app-tabbar.css"), "utf8");
    expect(css).not.toContain("--tab-tone");
    expect(css).toContain(".app-tabbar-3d { display: block; width: 26px; height: 26px; object-fit: contain;");
    expect(css).toContain(".app-tabbar > .is-active .app-tabbar-3d { transform: scale(1.08); }");
    // 지금 탭 알약(연두) · 다크 모드 알약도 손으로 적어 둠
    expect(css).toContain(".app-tabbar > .is-active .app-tabbar-icon {");
    expect(css).toContain('html[data-theme="dark"] .app-tabbar > .is-active .app-tabbar-icon {');
  });

  it("'전체' 메뉴는 화면 전체가 아니라 왼쪽에서 나오는 약 2/3 폭 서랍(위 줄·아래 탭은 그대로 · 나머지는 어둡게)", () => {
    const css = readFileSync(path.resolve(__dirname, "../components/navigation/app-tabbar.css"), "utf8");
    expect(css).toContain("--app-drawer-w: min(70vw, 300px);");
    expect(css).toMatch(/\.admin-shell \.admin-sidebar \{[^}]*top: var\(--app-topbar-h\);[^}]*right: auto;[^}]*bottom: var\(--app-tabbar-space\);[^}]*width: var\(--app-drawer-w\);/);
    expect(css).toMatch(/\.admin-shell \.admin-sidebar-backdrop \{[^}]*inset: var\(--app-topbar-h\) 0 var\(--app-tabbar-space\) 0;[^}]*display: block !important;/);
    expect(css).not.toContain(".admin-shell .admin-sidebar-backdrop { display: none !important; }");
  });

  it("휴대폰·태블릿 관리자·공급사 센터는 화면 폭보다 넓어지지 않음(2026-12-26 파이어폭스 '위·오른쪽 빈칸' — 넘친 칸이 있으면 페이지를 줄여 보여 줌)", () => {
    const css = readFileSync(path.resolve(__dirname, "../catalog.css"), "utf8");
    const block = css.match(/@media \(max-width: 720px\), \(pointer: coarse\) \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(block).toContain(".admin-shell { overflow-x: clip; }");
    expect(block).toContain("body:has(.admin-shell) { overflow-x: clip; }");
    // hidden은 스크롤 칸을 만들어 위 줄(sticky)이 따라 올라감 — clip만
    expect(block).not.toMatch(/overflow(-x)?:\s*hidden/);
    // PC(마우스 화면)에는 걸지 않음 — 미디어 쿼리 밖에는 같은 규칙이 없음
    expect(css.replace(block, "")).not.toContain("overflow-x: clip");
  });

  it("확인할 것 숫자(공급사 변경 요청 등)는 '메뉴'에 빨간 숫자, 100 이상은 99+", () => {
    renderAt("/admin/home", 4);
    const menu = screen.getByRole("button", { name: "전체 메뉴 · 확인할 것 4건" });
    expect(menu.querySelector(".app-tabbar-badge")?.textContent).toBe("4");
    cleanup();
    renderAt("/admin/home", 120);
    expect(screen.getByRole("button", { name: /전체 메뉴/ }).querySelector(".app-tabbar-badge")?.textContent).toBe("99+");
    cleanup();
    renderAt("/admin/home", 0);
    expect(nav().querySelector(".app-tabbar-badge")).toBeNull();
  });

  it("관리자·공급사 센터 모두 아래 탭 이름 '메뉴'(화면 읽기 '전체 메뉴') · ariaLabel이 없으면 '<이름> 메뉴'", () => {
    for (const file of ["../pages/admin/CatalogAdmin.tsx", "../pages/supplier/SupplierCenter.tsx"]) {
      const source = readFileSync(path.resolve(__dirname, file), "utf8");
      expect(source, file).toContain('label: "메뉴",\n          ariaLabel: "전체 메뉴",');
      expect(source, file).not.toContain('label: "전체",');
    }
    render(
      <MemoryRouter>
        <AppTabBar label="다른 아래 메뉴" tabs={[]} menu={{ label: "전체", icon: Menu, open: false, onToggle: () => undefined, onClose: () => undefined, current: false, controls: "menu-sheet" }} />
      </MemoryRouter>
    );
    expect(screen.getByRole("button", { name: "전체 메뉴" })).toBeTruthy();
  });

  it("위 줄 왼쪽 로고를 누르면 홈으로(열려 있던 메뉴는 닫힘)", () => {
    renderAt("/admin/sales");
    fireEvent.click(screen.getByRole("button", { name: "전체 메뉴" }));
    const logo = screen.getByRole("link", { name: "두고푸드 운영 홈으로" });
    expect(logo.getAttribute("href")).toBe("/admin/home");
    expect(logo.querySelector("img")?.getAttribute("src")).toBe("/assets/brand/doogo-food-logo-color.png");
    fireEvent.click(logo);
    expect(screen.getByTestId("path").textContent).toBe("/admin/home");
    expect(document.getElementById("menu-sheet")?.dataset.open).toBe("no");
  });
});
