// 관리자·공급사 센터 3D 디자인 통일(2026-12-03 관리자 요청 "메인 홈처럼 각 메뉴도 통일성 있게 3D로 · 위 줄 발주오라 / 마스터 관리자 / 달 ·
// 하단 '전체' → '메뉴' · 상품 썸네일 크게 · 변경 요청 탭 휴대폰 깨짐 · 마스터·공급사 같은 디자인").
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Icon3D, icon3dSrc, pageIconProps } from "@/components/icon3d/Icon3D";
import { ADMIN_SECTION_ICONS, SUPPLIER_SECTION_ICONS } from "@/lib/section-icons";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { setTheme } from "@/lib/theme";

const root = path.resolve(__dirname, "..");
const iconDir = path.resolve(root, "../public/assets/icons3d");
const read = (file: string) => readFileSync(path.resolve(root, file), "utf8");

afterEach(() => {
  cleanup();
  setTheme("light");
});

describe("메뉴마다 3D 그림", () => {
  it("관리자 메뉴 23개·공급사 메뉴 5개 모두 그림·색이 있고 파일이 있어요(WebP)", () => {
    const adminSections = read("pages/admin/CatalogAdmin.tsx").match(/type AdminSection = ([^;]+);/)?.[1].match(/"([a-zA-Z]+)"/g)?.map((value) => value.replace(/"/g, "")) ?? [];
    expect(adminSections.length).toBe(23);
    expect(Object.keys(ADMIN_SECTION_ICONS).sort()).toEqual([...adminSections].sort());
    expect(Object.keys(SUPPLIER_SECTION_ICONS)).toEqual(["home", "products", "requests", "sales", "account"]);
    const names = new Set([...Object.values(ADMIN_SECTION_ICONS), ...Object.values(SUPPLIER_SECTION_ICONS)].map((icon) => icon.name));
    for (const name of [...names, "shopping-cart", "shield", "crescent-moon", "sun", "open-book", "convenience-store", "arrows-cycle", "receipt", "package", "warning", "check-mark-button", "mobile-phone", "bookmark", "eyes", "cross-mark", "hourglass", "question", "clapper-board", "bank", "key"]) {
      const file = path.join(iconDir, `${name}.webp`);
      expect(existsSync(file), name).toBe(true);
      const head = readFileSync(file).subarray(0, 12).toString("latin1");
      expect(head.startsWith("RIFF") && head.endsWith("WEBP"), name).toBe(true);
    }
    // 묶음 색: 상품 관리 주황 · 발주오라 도매몰 파랑 · 공급사·입점 보라 · 공지·운영 청록 · 설정 회색
    expect(ADMIN_SECTION_ICONS.products.tone).toBe("amber");
    expect(ADMIN_SECTION_ICONS.sync.tone).toBe("blue");
    expect(ADMIN_SECTION_ICONS.settlements.tone).toBe("violet");
    expect(ADMIN_SECTION_ICONS.backup.tone).toBe("teal");
    expect(ADMIN_SECTION_ICONS.settings.tone).toBe("slate");
    expect(readFileSync(path.join(iconDir, "LICENSE.txt"), "utf8")).toContain("MIT License");
  });

  it("Icon3D는 받침 칸 + 그림(화면 읽기에서 숨김), 페이지 제목 그림은 본문 칸 변수로", () => {
    const { container } = render(<Icon3D name="package" tone="amber" size="lg" className="extra" />);
    const tile = container.querySelector("span.icon3d") as HTMLElement;
    expect(tile.className).toBe("icon3d is-lg tone-amber extra");
    expect(tile.getAttribute("aria-hidden")).toBe("true");
    expect(tile.querySelector("img")?.getAttribute("src")).toBe("/assets/icons3d/package.webp");
    expect(tile.querySelector("img")?.getAttribute("alt")).toBe("");
    const props = pageIconProps("farmer", "violet");
    expect(props["data-page-tone"]).toBe("violet");
    expect((props.style as Record<string, string>)["--page-icon"]).toBe(`url("${icon3dSrc("farmer")}")`);
    const css = read("components/icon3d/icon3d.css");
    expect(css).toContain(".admin-content[data-page-tone] .admin-page-heading > div:first-child::after");
    expect(css).toContain("background: var(--page-icon) center / contain no-repeat;");
    expect(css).toContain(".icon3d.tone-page { --i3-soft: var(--pg-soft");
  });

  it("왼쪽 메뉴·본문 칸: 관리자·공급사 센터 모두 3D 그림 + 페이지 제목 그림(같은 is-master 메뉴 모양)", () => {
    const admin = read("pages/admin/CatalogAdmin.tsx");
    expect(admin).toContain('<span className="admin-nav-icon" aria-hidden="true"><img src={icon3dSrc(ADMIN_ICONS[item.section].name)}');
    expect(admin).toContain('<div className="admin-content" {...pageIconProps(ADMIN_ICONS[section].name, ADMIN_ICONS[section].tone)}>');
    const supplier = read("pages/supplier/SupplierCenter.tsx");
    expect(supplier).toContain('className={`admin-sidebar is-master ${sidebarOpen ? "open" : ""}`}');
    expect(supplier).toContain('<span className="admin-nav-icon" aria-hidden="true"><img src={icon3dSrc(SUPPLIER_ICONS[item.section].name)}');
    expect(supplier).toContain('<div className="admin-content" {...pageIconProps(SUPPLIER_ICONS[section].name, SUPPLIER_ICONS[section].tone)}>');
  });
});

describe("위 줄 버튼 순서·모양", () => {
  it("관리자: (앱 설치) · 발주오라 · 마스터 관리자 · 달 / 공급사: (앱 설치) · 공급사 안내 · 공급사 이름 · 달 — 모두 같은 3D 칩", () => {
    const admin = read("pages/admin/CatalogAdmin.tsx");
    const tools = admin.slice(admin.indexOf('<div className="admin-topbar-tools">'), admin.indexOf("</header>"));
    const order = ["<AppInstallChip", 'className="topbar-tool is-baljuora"', 'className="topbar-tool is-account"', '<ThemeToggle look="3d" />'].map((token) => tools.indexOf(token));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const supplier = read("pages/supplier/SupplierCenter.tsx");
    const supplierTools = supplier.slice(supplier.indexOf('<div className="admin-topbar-tools">'), supplier.indexOf("</header>"));
    const supplierOrder = ["<AppInstallChip", "<SupplierGuideButton />", 'className="topbar-tool is-account sup-chip"', '<ThemeToggle look="3d" />'].map((token) => supplierTools.indexOf(token));
    expect(supplierOrder.every((index) => index >= 0)).toBe(true);
    expect([...supplierOrder].sort((a, b) => a - b)).toEqual(supplierOrder);
    const css = read("components/navigation/topbar-tools.css");
    expect(css).toMatch(/\.admin-topbar-tools \.topbar-tool \{[^}]*height: 40px;[^}]*border-radius: 12px;/);
    // 예전 짙은 초록 '발주오라' 버튼 CSS는 없앰
    expect(existsSync(path.resolve(root, "pages/admin/admin-topbar.css"))).toBe(false);
  });

  it("휴대폰에서도 이름(마스터 관리자)이 글자로 보여요 — 359px 이하만 그림, 자리가 모자라면 이름만 …으로", () => {
    // 같은 날 두 번째(요청 사진: 휴대폰 위 줄 '발주오라 · 마스터 관리자 · 달'). 첫 배포는 720px 이하에서 이름 칩 글자를 숨겼음.
    const css = read("components/navigation/topbar-tools.css");
    // 같은 폭의 @media 묶음을 모두 모아 돌려줌(한 파일에 같은 폭 묶음이 여러 개일 수 있음)
    const block = (source: string, query: string) => {
      const parts: string[] = [];
      for (let start = source.indexOf(`@media (${query}) {`); start >= 0; start = source.indexOf(`@media (${query}) {`, start + 1)) {
        let depth = 0;
        for (let index = source.indexOf("{", start); index < source.length; index += 1) {
          if (source[index] === "{") depth += 1;
          if (source[index] === "}" && --depth === 0) { parts.push(source.slice(start, index + 1)); break; }
        }
      }
      expect(parts.length).toBeGreaterThan(0);
      return parts.join("\n");
    };
    const textRule = /\.topbar-tool\.is-account \.topbar-tool-text \{[^}]*\}/g;
    const phone = block(css, "max-width: 720px");
    expect(phone).toContain(".admin-topbar .admin-topbar-tools .topbar-tool.is-account .topbar-tool-text { min-width: 0; max-width: 8em; }");
    expect(phone).toContain(".admin-topbar-tools .topbar-tool.is-account { flex: 0 1 auto; min-width: 38px; overflow: hidden; }");
    expect(phone).toContain(".admin-topbar .admin-topbar-tools { flex: 0 1 auto; min-width: 0; }");
    for (const query of ["max-width: 720px", "max-width: 479px", "max-width: 411px", "max-width: 389px"]) {
      for (const rule of block(css, query).match(textRule) ?? []) expect(rule).not.toContain("display: none");
    }
    // 479px 이하: 이름 칩은 글자만 · '발주오라' ↗ 뺌
    expect(block(css, "max-width: 479px")).toContain(".admin-topbar-tools .topbar-tool.is-account .topbar-tool-3d { display: none; }");
    expect(block(css, "max-width: 479px")).toContain(".admin-topbar-tools .topbar-tool .topbar-tool-arrow { display: none; }");
    // 359px 이하만 그림만 보이는 네모
    expect(block(css, "max-width: 359px")).toContain(".admin-topbar .admin-topbar-tools .topbar-tool.is-account .topbar-tool-text { display: none; }");
    // 389px 이하는 로고를 조금 줄여 자리 만들기
    expect(block(read("components/navigation/app-tabbar.css"), "max-width: 389px")).toContain(".admin-shell .app-topbar-logo .doogo-logo { width: 96px; height: 33px; }");
    // 앱 설치 칩이 함께 보일 때(앱 미설치): 480~579px는 이름 칩 그림만, 479px 이하는 이름 칩 숨김(예전 그대로)
    const install = read("components/app-install/app-install.css");
    expect(block(install, "max-width: 579px")).toContain(".admin-topbar .admin-topbar-tools:has(.app-install-chip) .topbar-tool.is-account .topbar-tool-text { display: none; }");
    expect(block(install, "max-width: 479px")).toContain(".admin-topbar .admin-topbar-tools:has(.app-install-chip) .topbar-tool.is-account { display: none !important; }");
    // 예전 '버튼 묶음은 줄지 않음' 규칙은 없앰(이름 칩이 줄어들어야 넘치지 않음)
    expect(install).not.toContain(".admin-topbar .admin-topbar-tools { flex-shrink: 0; }");
    // 운영 홈 제목 글자 묶음 flex-basis 360px는 제목 줄이 가로인 721px 이상에서만(휴대폰은 세로라 높이 360px 빈칸이 생겼음)
    const home = read("pages/admin/admin-home-board.css");
    expect(block(home, "min-width: 721px")).toContain(".ahb-heading > div:first-child { flex: 1 1 360px; }");
    expect(home.replace(block(home, "min-width: 721px"), "")).not.toMatch(/\.ahb-heading > div:first-child \{[^}]*flex: 1 1 360px/);
  });

  it("다크 모드 버튼 3D: 기본 모드는 3D 달, 누르면 다크 모드 + 3D 해 · 공개 화면용(선 아이콘)은 그대로", () => {
    setTheme("light");
    render(<ThemeToggle look="3d" />);
    const button = screen.getByRole("button", { name: "다크 모드로 보기" });
    expect(button.className).toBe("topbar-tool is-icon is-theme");
    expect(button.querySelector("img")?.getAttribute("src")).toBe("/assets/icons3d/crescent-moon.webp");
    fireEvent.click(button);
    const dark = screen.getByRole("button", { name: "기본 모드로 보기" });
    expect(dark.getAttribute("aria-pressed")).toBe("true");
    expect(dark.querySelector("img")?.getAttribute("src")).toBe("/assets/icons3d/sun.webp");
    cleanup();
    setTheme("light");
    render(<ThemeToggle />);
    const line = screen.getByRole("button", { name: "다크 모드로 보기" });
    expect(line.className).toBe("theme-toggle");
    expect(line.querySelector("img")).toBeNull();
    expect(line.querySelector("svg")).toBeTruthy();
  });
});

describe("운영 홈 동기화 버튼·칸 3D · 상품 썸네일 · 상태 탭", () => {
  it("동기화 버튼 3개는 3D 그림(🔄 전체 · 🧾 주문 · 📦 상품), 칸 머리는 진행·완료 ✅·문제 ⚠️ 3D 칸", () => {
    const ops = read("pages/admin/OpsSync.tsx");
    expect(ops).toContain('const SYNC_ICONS = { full: "arrows-cycle", orders: "receipt", products: "package" }');
    expect(ops.match(/<SyncButtonIcon name=\{SYNC_ICONS\.(full|orders|products)\}/g)?.length).toBe(3);
    expect(ops.match(/<Icon3D name="warning" tone="amber" size="sm" className="osync-panel-icon" \/>/g)?.length).toBe(5);
    expect(ops.match(/<Icon3D name="check-mark-button" tone="green" size="sm" className="osync-panel-icon" \/>/g)?.length).toBe(3);
    expect(ops).not.toMatch(/AlertTriangle|CheckCircle2|ReceiptText|PackageCheck|ArrowLeftRight/);
    const css = read("pages/admin/ops-sync.css");
    expect(css).toMatch(/\.osync-button \{[^}]*border-radius: 16px;/);
    expect(read("pages/admin/baljuora-window-ui.tsx")).toContain('<Icon3D name={mobile ? "mobile-phone" : "bookmark"} tone="green" className="bjw-home-icon" />');
  });

  it("상품 리스트 썸네일: PC 72px(눌리지 않게 고정) · 휴대폰 96~120px(카드 맨 위 왼쪽부터), 사진 없으면 3D 상자", () => {
    const css = read("wise-theme.css");
    expect(css).toContain(".admin-product-cell > img, .admin-product-cell > .admin-image-placeholder { flex: 0 0 auto; width: 72px; height: 72px;");
    expect(css).toContain("--thumb: clamp(96px, 30vw, 120px);");
    expect(css).toContain(".product-admin-table tbody > tr:not(.admin-option-detail-row) > .admin-product-primary { padding-top: 14px !important; }");
    expect(read("pages/admin/CatalogAdmin.tsx")).toContain('<span className="admin-image-placeholder"><img className="admin-image-placeholder-3d" src={icon3dSrc("package")}');
  });

  it("상태 탭(변경 요청 5칸 등) 휴대폰: 4칸 격자·알약 모서리 대신 줄을 채워 접히는 둥근 네모", () => {
    const css = read("wise-theme.css");
    expect(css).not.toContain(".request-status-tabs { display: grid !important; grid-template-columns: repeat(4, minmax(0, 1fr)) !important;");
    expect(css).toContain(".request-status-tabs { display: flex !important; flex-wrap: wrap; gap: 4px !important; border-radius: 16px; }");
    expect(css).toContain(".request-status-tabs button { flex: 1 1 auto;");
    // 입점 신청 진행 단계 탭(7칸)은 3칸 격자 그대로
    expect(css).toContain(".partner-stage-tabs { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)) !important;");
  });

  it("빈 화면은 선 아이콘 대신 같은 뜻의 3D 그림(CSS) · 카드 제목·숫자 카드도 3D", () => {
    const css = read("components/icon3d/icon3d.css");
    for (const lucide of ["circle-alert", "triangle-alert", "search", "package-search", "clipboard-list", "boxes", "store", "database-backup"]) {
      expect(css, lucide).toContain(`.admin-content .empty-state:has(> svg.lucide-${lucide})::before`);
    }
    expect(css).toContain(".admin-content .empty-state:has(> svg.lucide) > svg.lucide { display: none; }");
    const files = ["pages/admin/SalesDashboardAdmin.tsx", "pages/admin/AdminAccountsAdmin.tsx", "pages/supplier/supplier-dashboard.tsx", "pages/supplier/SupplierCenter.tsx"];
    for (const file of files) expect(read(file), file).toContain('className="card-heading-3d"');
    // 판매 현황 카드 제목 그림 = 운영 홈 같은 칸 그림(날짜별 📅 · TOP 10 🏆 · 공급사 🧑‍🌾 · 카테고리 🏷 · 매출처 🛍)
    const sales = read("pages/admin/SalesDashboardAdmin.tsx");
    for (const name of ["calendar", "trophy", "farmer", "label", "shopping-bags"]) expect(sales).toContain(`<Icon3D name="${name}" tone="page" size="sm" className="card-heading-3d" />`);
    expect(read("pages/admin/sales-widgets.tsx")).toContain('<Icon3D name="fire" tone="page" size="sm" className="card-heading-3d" />');
    expect(read("pages/supplier/SupplierProducts.tsx")).toContain('<Icon3D name={card.icon} tone={card.tone} className="stat-card-3d" />');
  });
});
