// 관리자·공급사 센터 디자인 — 메뉴만 3D, 나머지는 2D(2026-12-06 관리자 요청 "3D로 구현하고 나서부터 홈 화면이 버벅거리고
// '페이지에서 응답이 없습니다'가 뜬다 — 메뉴 부분만 3D로 두고 나머지는 예전 2D로, 공급사 페이지도 똑같이").
// 2026-12-03 3D 디자인 통일 때의 규칙 중 위 줄 순서(발주오라 → 마스터 관리자 → 달)·아래 탭 '메뉴'·상품 썸네일 크기·상태 탭·공급사 휴대폰 손질은 그대로 둡니다.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Icon2D, Icon3D, icon3dSrc } from "@/components/icon3d/Icon3D";
import { ADMIN_SECTION_ICONS, SUPPLIER_SECTION_ICONS } from "@/lib/section-icons";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { setTheme } from "@/lib/theme";

const root = path.resolve(__dirname, "..");
const iconDir = path.resolve(root, "../public/assets/icons3d");
const read = (file: string) => readFileSync(path.resolve(root, file), "utf8");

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
// 주석을 뺀 CSS(설명 글에 "drop-shadow" 같은 낱말이 있어도 규칙만 봄)
const rules = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

afterEach(() => {
  cleanup();
  setTheme("light");
});

describe("메뉴만 3D 그림", () => {
  it("관리자 메뉴 23개·공급사 메뉴 5개 모두 그림·색이 있고 파일이 있어요(WebP) — 왼쪽 메뉴·메뉴 서랍·아래 탭에서만 씀", () => {
    const adminSections = read("pages/admin/CatalogAdmin.tsx").match(/type AdminSection = ([^;]+);/)?.[1].match(/"([a-zA-Z]+)"/g)?.map((value) => value.replace(/"/g, "")) ?? [];
    expect(adminSections.length).toBe(23);
    expect(Object.keys(ADMIN_SECTION_ICONS).sort()).toEqual([...adminSections].sort());
    expect(Object.keys(SUPPLIER_SECTION_ICONS)).toEqual(["home", "products", "requests", "sales", "account"]);
    const names = new Set([...Object.values(ADMIN_SECTION_ICONS), ...Object.values(SUPPLIER_SECTION_ICONS)].map((icon) => icon.name));
    // + 메뉴 서랍 역할 칸(마스터 방패 · 공급사 가게)
    for (const name of [...names, "shield", "convenience-store"]) {
      const file = path.join(iconDir, `${name}.webp`);
      expect(existsSync(file), name).toBe(true);
      const head = readFileSync(file).subarray(0, 12).toString("latin1");
      expect(head.startsWith("RIFF") && head.endsWith("WEBP"), name).toBe(true);
    }
    expect(ADMIN_SECTION_ICONS.products.tone).toBe("amber");
    expect(ADMIN_SECTION_ICONS.sync.tone).toBe("blue");
    expect(ADMIN_SECTION_ICONS.settlements.tone).toBe("violet");
    expect(readFileSync(path.join(iconDir, "LICENSE.txt"), "utf8")).toContain("MIT License");
    // 3D 그림 주소를 쓰는 화면 코드는 메뉴(관리자 틀·공급사 틀·아래 탭)와 Icon3D 정의뿐
    const users = ["pages/admin/CatalogAdmin.tsx", "pages/supplier/SupplierCenter.tsx", "components/navigation/AppTabBar.tsx"];
    for (const file of users) expect(read(file), file).toMatch(/icon3dSrc|\/assets\/icons3d\//);
    for (const file of ["pages/admin/AdminHomeBoard.tsx", "pages/admin/OpsSync.tsx", "pages/admin/BaljuoraOfficialPanel.tsx", "components/theme/ThemeToggle.tsx", "pages/supplier/supplier-guide.tsx"]) {
      expect(read(file), file).not.toMatch(/icon3dSrc|\/assets\/icons3d\//);
    }
  });

  it("왼쪽 메뉴·메뉴 서랍은 3D 그림(관리자·공급사 같은 is-master 모양), 본문 칸은 예전 그대로(제목 3D 받침·설명 펼치기 없음)", () => {
    const admin = read("pages/admin/CatalogAdmin.tsx");
    expect(admin).toContain('<span className="admin-nav-icon" aria-hidden="true"><img src={icon3dSrc(ADMIN_ICONS[item.section].name)}');
    expect(admin).toContain('<img className="admin-role-3d" src={icon3dSrc("shield")}');
    expect(admin).toContain('<div className="admin-content">');
    const supplier = read("pages/supplier/SupplierCenter.tsx");
    expect(supplier).toContain('className={`admin-sidebar is-master ${sidebarOpen ? "open" : ""}`}');
    expect(supplier).toContain('<span className="admin-nav-icon" aria-hidden="true"><img src={icon3dSrc(SUPPLIER_ICONS[item.section].name)}');
    expect(supplier).toContain('<div className="admin-content">');
    for (const source of [admin, supplier]) {
      expect(source).not.toMatch(/pageIconProps|useHeadingNotes|headingNotes/);
    }
    // 휴대폰 제목 설명 펼치기(화면 글자를 지켜보다 rAF마다 높이를 재던 코드 — 홈 화면 멈춤의 큰 원인)는 지움
    expect(existsSync(path.resolve(root, "lib/heading-notes.ts"))).toBe(false);
    expect(icon3dSrc("house")).toBe("/assets/icons3d/house.webp");
  });
});

describe("화면 안 아이콘은 2D", () => {
  it("Icon3D(이름은 그대로)는 옅은 색 칸 + 2D 선 아이콘(svg) — 그림(img) 없음, 화면 읽기에서 숨김", () => {
    const { container } = render(<Icon3D name="package" tone="amber" size="lg" className="extra" />);
    const tile = container.querySelector("span.icon3d") as HTMLElement;
    expect(tile.className).toBe("icon3d is-lg tone-amber extra");
    expect(tile.getAttribute("aria-hidden")).toBe("true");
    expect(tile.querySelector("img")).toBeNull();
    expect(tile.querySelector("svg.lucide")).toBeTruthy();
    cleanup();
    const { container: bare } = render(<Icon2D name="hourglass" size={20} className="x" />);
    const svg = bare.querySelector("svg") as SVGElement;
    expect(svg.getAttribute("class")).toContain("lucide-hourglass");
    expect(svg.getAttribute("class")).toContain("x");
    expect(svg.getAttribute("width")).toBe("20");
  });

  it("운영 홈 칸 제목 아이콘 · 동기화 버튼 · 발주오라 대시보드 칸도 2D(순위 1~3등은 금·은·동 번호)", () => {
    const home = read("pages/admin/AdminHomeBoard.tsx");
    expect(home).toContain('<span className={`ahb-icon${small ? " is-small" : ""}`} aria-hidden="true"><Icon2D name={name} size={small ? 17 : 19} /></span>');
    const ops = read("pages/admin/OpsSync.tsx");
    expect(ops).toContain('const SYNC_ICONS = { full: "arrows-cycle", orders: "receipt", products: "package" }');
    expect(ops.match(/<SyncButtonIcon name=\{SYNC_ICONS\.(full|orders|products)\}/g)?.length).toBe(3);
    expect(ops).toContain('<Icon2D name={waiting ? "hourglass" : name} size={20} />');
    expect(ops.match(/<Icon3D name="warning" tone="amber" size="sm" className="osync-panel-icon" \/>/g)?.length).toBe(5);
    expect(ops.match(/<Icon3D name="check-mark-button" tone="green" size="sm" className="osync-panel-icon" \/>/g)?.length).toBe(3);
    const panel = read("pages/admin/BaljuoraOfficialPanel.tsx");
    expect(panel).toContain('<Icon2D name={name} size={size} className="bod-ic" />');
    expect(panel).toContain('<span className={`bod-no${index < 3 ? ` is-top is-${index + 1}` : ""}`} aria-label={`${index + 1}위`}>{index + 1}</span>');
    expect(panel).not.toContain("MEDAL_ICONS");
    expect(read("pages/admin/baljuora-window-ui.tsx")).toContain('<Icon3D name={mobile ? "mobile-phone" : "bookmark"} tone="green" className="bjw-home-icon" />');
  });

  it("빈 화면은 예전 선 아이콘 그대로(3D로 바꾸는 :has() 규칙 없음) · 카드 제목·숫자 카드는 칸 + 선 아이콘", () => {
    const css = read("components/icon3d/icon3d.css");
    expect(css).not.toContain("empty-state");
    expect(rules(css)).not.toContain(":has(");
    expect(css).not.toContain("data-page-tone");
    const files = ["pages/admin/SalesDashboardAdmin.tsx", "pages/admin/AdminAccountsAdmin.tsx", "pages/supplier/supplier-dashboard.tsx", "pages/supplier/SupplierCenter.tsx"];
    for (const file of files) expect(read(file), file).toContain('className="card-heading-3d"');
    const sales = read("pages/admin/SalesDashboardAdmin.tsx");
    for (const name of ["calendar", "trophy", "farmer", "label", "shopping-bags"]) expect(sales).toContain(`<Icon3D name="${name}" tone="page" size="sm" className="card-heading-3d" />`);
    expect(read("pages/admin/sales-widgets.tsx")).toContain('<Icon3D name="fire" tone="page" size="sm" className="card-heading-3d" />');
    expect(read("pages/supplier/SupplierProducts.tsx")).toContain('<Icon3D name={card.icon} tone={card.tone} className="stat-card-3d" />');
  });
});

describe("무거운 화면 효과 없음(휴대폰 멈춤 방지)", () => {
  it("관리자·공급사 화면 CSS에 그라데이션·drop-shadow 필터가 없고, 위 줄은 뒤 흐림(backdrop-filter)을 쓰지 않아요", () => {
    const files = [
      "components/icon3d/icon3d.css",
      "pages/admin/admin-home-board.css",
      "pages/admin/baljuora-official.css",
      "pages/admin/ops-sync.css",
      "components/navigation/topbar-tools.css",
      "components/navigation/app-tabbar.css"
    ];
    for (const file of files) {
      const css = rules(read(file));
      expect(css, file).not.toContain("linear-gradient(");
      expect(css, file).not.toContain("drop-shadow(");
    }
    expect(rules(read("components/navigation/app-tabbar.css"))).not.toMatch(/filter:/);
    expect(read("catalog.css")).toMatch(/\.admin-topbar \{ position: sticky;[^}]*\}/);
    expect(read("catalog.css").match(/\.admin-topbar \{ position: sticky;[^}]*\}/)?.[0]).not.toContain("backdrop-filter");
    // 메뉴 3D 그림은 그대로 두되 그림마다 그리던 그림자 필터는 뺌
    const theme = read("wise-theme.css");
    expect(theme).toContain(".admin-sidebar.is-master .admin-nav-icon img { display: block; width: 22px; height: 22px; object-fit: contain; pointer-events: none;");
    expect(theme).not.toMatch(/\.admin-nav-icon img \{[^}]*filter/);
    // 다크 모드 동기화 버튼도 단색
    expect(read("dark-theme.css")).not.toMatch(/\.osync-button[^{]*\{[^}]*linear-gradient/);
    // 운영 홈 카드: 예전 2D(먹색 26% 테두리 · 흰 바탕 · 얇은 그림자)
    expect(read("pages/admin/admin-home-board.css")).toContain(".ahb-widget > .admin-card, .ahb-widget > .ahb-block { border: 1px solid rgba(14, 15, 12, .26) !important; border-radius: 24px !important; background: var(--w-canvas, #fff) !important; box-shadow: 0 1px 2px rgba(14, 15, 12, .05) !important; }");
  });
});

describe("위 줄 버튼 순서·모양", () => {
  it("관리자: (앱 설치) · 발주오라 · 마스터 관리자 · 달 / 공급사: (앱 설치) · 공급사 안내 · 공급사 이름 · 달 — 모두 같은 칩 + 선 아이콘", () => {
    const admin = read("pages/admin/CatalogAdmin.tsx");
    const tools = admin.slice(admin.indexOf('<div className="admin-topbar-tools">'), admin.indexOf("</header>"));
    const order = ["<AppInstallChip", 'className="topbar-tool is-baljuora"', 'className="topbar-tool is-account"', '<ThemeToggle look="chip" />'].map((token) => tools.indexOf(token));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(tools).toContain('<Icon2D name="shopping-cart" size={18} className="topbar-tool-icon" />');
    expect(tools).toContain('<Icon2D name="shield" size={18} className="topbar-tool-icon" />');
    expect(tools).not.toContain("<img");
    const supplier = read("pages/supplier/SupplierCenter.tsx");
    const supplierTools = supplier.slice(supplier.indexOf('<div className="admin-topbar-tools">'), supplier.indexOf("</header>"));
    const supplierOrder = ["<AppInstallChip", "<SupplierGuideButton />", 'className="topbar-tool is-account sup-chip"', '<ThemeToggle look="chip" />'].map((token) => supplierTools.indexOf(token));
    expect(supplierOrder.every((index) => index >= 0)).toBe(true);
    expect([...supplierOrder].sort((a, b) => a - b)).toEqual(supplierOrder);
    expect(supplierTools).not.toContain("<img");
    expect(read("pages/supplier/supplier-guide.tsx")).toContain('<Icon2D name="open-book" size={18} className="topbar-tool-icon" />');
    const css = read("components/navigation/topbar-tools.css");
    expect(css).toMatch(/\.admin-topbar-tools \.topbar-tool \{[^}]*height: 40px;[^}]*border-radius: 12px;[^}]*background: #fff;/);
    expect(existsSync(path.resolve(root, "pages/admin/admin-topbar.css"))).toBe(false);
  });

  it("휴대폰에서도 이름(마스터 관리자)이 글자로 보여요 — 359px 이하만 아이콘, 자리가 모자라면 이름만 …으로", () => {
    const css = read("components/navigation/topbar-tools.css");
    const textRule = /\.topbar-tool\.is-account \.topbar-tool-text \{[^}]*\}/g;
    const phone = block(css, "max-width: 720px");
    expect(phone).toContain(".admin-topbar .admin-topbar-tools .topbar-tool.is-account .topbar-tool-text { min-width: 0; max-width: 8em; }");
    expect(phone).toContain(".admin-topbar-tools .topbar-tool.is-account { flex: 0 1 auto; min-width: 38px; overflow: hidden; }");
    expect(phone).toContain(".admin-topbar .admin-topbar-tools { flex: 0 1 auto; min-width: 0; }");
    for (const query of ["max-width: 720px", "max-width: 479px", "max-width: 411px", "max-width: 389px"]) {
      for (const rule of block(css, query).match(textRule) ?? []) expect(rule).not.toContain("display: none");
    }
    expect(block(css, "max-width: 479px")).toContain(".admin-topbar-tools .topbar-tool.is-account .topbar-tool-icon { display: none; }");
    expect(block(css, "max-width: 479px")).toContain(".admin-topbar-tools .topbar-tool .topbar-tool-arrow { display: none; }");
    expect(block(css, "max-width: 359px")).toContain(".admin-topbar .admin-topbar-tools .topbar-tool.is-account .topbar-tool-text { display: none; }");
    expect(block(read("components/navigation/app-tabbar.css"), "max-width: 389px")).toContain(".admin-shell .app-topbar-logo .doogo-logo { width: 96px; height: 33px; }");
    const install = read("components/app-install/app-install.css");
    expect(block(install, "max-width: 579px")).toContain(".admin-topbar .admin-topbar-tools:has(.app-install-chip) .topbar-tool.is-account .topbar-tool-text { display: none; }");
    expect(block(install, "max-width: 479px")).toContain(".admin-topbar .admin-topbar-tools:has(.app-install-chip) .topbar-tool.is-account { display: none !important; }");
    expect(install).not.toContain(".topbar-tool-3d");
    const home = read("pages/admin/admin-home-board.css");
    expect(block(home, "min-width: 721px")).toContain(".ahb-heading > div:first-child { flex: 1 1 360px; }");
    expect(home.replace(block(home, "min-width: 721px"), "")).not.toMatch(/\.ahb-heading > div:first-child \{[^}]*flex: 1 1 360px/);
  });

  it("다크 모드 버튼: 기본 모드는 달 선 아이콘, 누르면 다크 모드 + 해 · 공개 화면용은 그대로", () => {
    setTheme("light");
    render(<ThemeToggle look="chip" />);
    const button = screen.getByRole("button", { name: "다크 모드로 보기" });
    expect(button.className).toBe("topbar-tool is-icon is-theme");
    expect(button.querySelector("img")).toBeNull();
    expect(button.querySelector("svg")?.getAttribute("class")).toContain("lucide-moon");
    expect(button.querySelector("svg")?.getAttribute("class")).toContain("topbar-tool-icon");
    fireEvent.click(button);
    const dark = screen.getByRole("button", { name: "기본 모드로 보기" });
    expect(dark.getAttribute("aria-pressed")).toBe("true");
    expect(dark.querySelector("svg")?.getAttribute("class")).toContain("lucide-sun");
    cleanup();
    setTheme("light");
    render(<ThemeToggle />);
    const line = screen.getByRole("button", { name: "다크 모드로 보기" });
    expect(line.className).toBe("theme-toggle");
    expect(line.querySelector("svg")?.getAttribute("class")).not.toContain("topbar-tool-icon");
  });
});

describe("운영 홈 동기화 버튼 · 상품 썸네일 · 상태 탭", () => {
  it("동기화 버튼 3개는 예전 단색 알약(노랑 · 연두 · 짙은 초록)", () => {
    const css = read("pages/admin/ops-sync.css");
    expect(css).toMatch(/\.osync-button \{[^}]*border-radius: 999px;/);
    expect(css).toContain(".osync-button.is-full { color: #2b2100; background: #ffd43b;");
    expect(css).toContain(".osync-button.is-orders { color: #0e0f0c; background: #9fe870;");
    expect(css).toContain(".osync-button.is-products { color: #fff; background: #163300;");
  });

  it("상품 리스트 썸네일: PC 72px(눌리지 않게 고정) · 휴대폰 96~120px(카드 맨 위 왼쪽부터), 사진 없으면 상자 선 아이콘", () => {
    const css = read("wise-theme.css");
    expect(css).toContain(".admin-product-cell > img, .admin-product-cell > .admin-image-placeholder { flex: 0 0 auto; width: 72px; height: 72px;");
    expect(css).toContain("--thumb: clamp(96px, 30vw, 120px);");
    expect(css).toContain(".product-admin-table tbody > tr:not(.admin-option-detail-row) > .admin-product-primary { padding-top: 14px !important; }");
    expect(css).not.toContain("admin-image-placeholder-3d");
    expect(read("pages/admin/CatalogAdmin.tsx")).toContain('<span className="admin-image-placeholder"><Boxes size={24} aria-hidden="true" /></span>');
  });

  it("상태 탭(변경 요청 5칸 등) 휴대폰: 4칸 격자·알약 모서리 대신 줄을 채워 접히는 둥근 네모", () => {
    const css = read("wise-theme.css");
    expect(css).not.toContain(".request-status-tabs { display: grid !important; grid-template-columns: repeat(4, minmax(0, 1fr)) !important;");
    expect(css).toContain(".request-status-tabs { display: flex !important; flex-wrap: wrap; gap: 4px !important; border-radius: 16px; }");
    expect(css).toContain(".request-status-tabs button { flex: 1 1 auto;");
    expect(css).toContain(".partner-stage-tabs { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)) !important;");
  });
});

describe("휴대폰 공급사 화면(2026-12-05 관리자 휴대폰 화면)", () => {
  it("대시보드 숫자 카드: 아이콘 칸 자리는 제목 줄만 비우고 큰 숫자는 카드 폭 전체에 한 줄(넓으면 글자를 줄임)", () => {
    const css = read("components/icon3d/icon3d.css");
    expect(css).toContain(".admin-home-stat.has-stat-icon { position: relative; container-type: inline-size; }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > span:first-child { min-height: 40px; padding-right: 54px; }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > span:first-child { min-height: 32px; padding-right: 42px; }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > strong.stat-fit { white-space: nowrap; font-size: min(32px, calc(100cqi / var(--stat-fit, 5))); }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > strong.stat-fit { font-size: min(27px, calc(100cqi / var(--stat-fit, 5))); }");
    const dashboard = read("pages/supplier/supplier-dashboard.tsx");
    for (const value of ["won(sales.totals.netAmount)", "won(upcomingPaid ?? upcoming.payoutAmount)", "won(thisMonthFee?.commission ?? sales.totals.commission)", "count(onSale)"]) {
      expect(dashboard, value).toContain(`<StatValue text={${value}} />`);
    }
    // 아이콘 칸이 든 숫자 카드에는 모두 has-stat-icon(:has() 대신)
    for (const file of ["pages/supplier/supplier-dashboard.tsx", "pages/admin/CatalogAdmin.tsx"]) {
      for (const line of read(file).split("\n").filter((text) => text.includes('className="stat-card-3d"'))) expect(line, file).toContain("has-stat-icon");
    }
    expect(read("pages/supplier/SupplierProducts.tsx")).toContain("className={`admin-stat-card has-stat-icon ");
  });

  it("메뉴 서랍: 아래 버튼이 3개(공급사)면 한 줄에 하나씩 · 로그아웃은 맨 아래 옅은 바탕 · 긴 공급사 이름은 서랍 안에서 줄바꿈", () => {
    const css = read("wise-theme.css");
    expect(css).toContain(".admin-sidebar.is-master .sidebar-bottom:has(> :nth-child(3)) { grid-template-columns: minmax(0, 1fr); gap: 5px; }");
    expect(css).toContain(".admin-sidebar.is-master .sidebar-bottom:has(> :nth-child(3)) > :last-child { color: var(--sb-caption); background: #f7f8f5; }");
    expect(css).toContain("white-space: normal; word-break: keep-all; overflow-wrap: anywhere;");
    expect(css).not.toMatch(/\.admin-sidebar\.is-master \.admin-role strong \{[^}]*white-space: nowrap/);
    const shell = read("pages/supplier/SupplierCenter.tsx");
    const bottom = shell.slice(shell.indexOf('<div className="sidebar-bottom">'), shell.indexOf("</aside>"));
    expect(bottom.indexOf("공급사 사용방법")).toBeLessThan(bottom.indexOf("공개 단가표 보기"));
    expect(bottom.indexOf("공개 단가표 보기")).toBeLessThan(bottom.indexOf("로그아웃"));
  });
});

describe("메뉴 화면 여백 줄임(2026-12-05 '콤팩트' 중 2D와 상관없는 것)", () => {
  it("숫자 카드·카드형 표 여백 줄임 · 상품 리스트 엑셀 안내는 한 줄 + '엑셀 종류별 쓰는 법' · 묶음상품 안내 글은 한 덩어리 · 동기화 준비 칸 설명은 폭 전체", () => {
    const css = read("components/icon3d/icon3d.css");
    expect(css).toContain(".admin-content .admin-stat-card { gap: 4px; min-height: 0; padding-top: 14px; padding-bottom: 13px; }");
    expect(css).toContain(".admin-content .stackable-table tbody td { gap: 2px; padding: 8px 12px !important; font-size: 14px !important; }");
    const admin = read("pages/admin/CatalogAdmin.tsx");
    expect(admin).not.toContain("API 자동연동 준비");
    expect(admin).toContain('<details className="excel-sync-more"><summary>엑셀 종류별 쓰는 법</summary>');
    for (const kind of ["<b>일괄변경 양식</b>", "<b>단가관리(danga-admin) \"엑셀 일괄변경\" 파일</b>", "<b>공급사 \"단가표\" 엑셀</b>"]) expect(admin, kind).toContain(kind);
    expect(read("pages/admin/baljuora-bundles.css")).toContain(".bbx-note:not(:has(> svg)) { display: block; }");
    const sync = read("pages/admin/baljuora-window.css");
    expect(sync).toContain('grid-template-areas: "icon title hide" "text text text";');
    expect(sync).toContain(".bjw-home-title { display: contents; }");
  });
});
