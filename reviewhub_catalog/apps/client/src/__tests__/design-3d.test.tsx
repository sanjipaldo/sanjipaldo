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
import { markHeadingNotes, toggleHeadingNote } from "@/lib/heading-notes";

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
    expect(admin).toContain('<div className="admin-content" {...pageIconProps(ADMIN_ICONS[section].name, ADMIN_ICONS[section].tone)}');
    const supplier = read("pages/supplier/SupplierCenter.tsx");
    expect(supplier).toContain('className={`admin-sidebar is-master ${sidebarOpen ? "open" : ""}`}');
    expect(supplier).toContain('<span className="admin-nav-icon" aria-hidden="true"><img src={icon3dSrc(SUPPLIER_ICONS[item.section].name)}');
    expect(supplier).toContain('<div className="admin-content" {...pageIconProps(SUPPLIER_ICONS[section].name, SUPPLIER_ICONS[section].tone)}');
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

describe("휴대폰 공급사 화면(2026-12-05 관리자 휴대폰 화면)", () => {
  it("대시보드 숫자 카드: 3D 칸 자리는 제목 줄만 비우고 큰 숫자는 카드 폭 전체에 한 줄(넓으면 글자를 줄임)", () => {
    const css = read("components/icon3d/icon3d.css");
    // 예전: 카드 전체 오른쪽 70px(휴대폰 54px)을 비워 큰 숫자 줄이 좁아 '원'이 다음 줄로
    expect(css).not.toContain(".admin-home-stat:has(> .stat-card-3d) { position: relative; padding-right: 70px; }");
    expect(css).toContain(".admin-home-stat:has(> .stat-card-3d) { position: relative; container-type: inline-size; }");
    // 3D 칸도 span이라 제목은 첫 칸만(예전 규칙이 3D 칸에 걸리면 그림이 밀려 안 보임)
    expect(css).toContain(".admin-home-stat:has(> .stat-card-3d) > span:first-child { min-height: 40px; padding-right: 54px; }");
    expect(css).toContain(".admin-home-stat:has(> .stat-card-3d) > span:first-child { min-height: 32px; padding-right: 42px; }");
    expect(css).toContain(".admin-home-stat:has(> .stat-card-3d) > strong.stat-fit { white-space: nowrap; font-size: min(32px, calc(100cqi / var(--stat-fit, 5))); }");
    expect(css).toContain(".admin-home-stat:has(> .stat-card-3d) > strong.stat-fit { font-size: min(27px, calc(100cqi / var(--stat-fit, 5))); }");
    const dashboard = read("pages/supplier/supplier-dashboard.tsx");
    for (const value of ["won(sales.totals.netAmount)", "won(upcomingPaid ?? upcoming.payoutAmount)", "won(thisMonthFee?.commission ?? sales.totals.commission)", "count(onSale)"]) {
      expect(dashboard, value).toContain(`<StatValue text={${value}} />`);
    }
  });

  it("메뉴 서랍: 아래 버튼이 3개(공급사)면 한 줄에 하나씩 · 로그아웃은 맨 아래 옅은 바탕 · 긴 공급사 이름은 서랍 안에서 줄바꿈", () => {
    const css = read("wise-theme.css");
    expect(css).toContain(".admin-sidebar.is-master .sidebar-bottom:has(> :nth-child(3)) { grid-template-columns: minmax(0, 1fr); gap: 5px; }");
    expect(css).toContain(".admin-sidebar.is-master .sidebar-bottom:has(> :nth-child(3)) > :last-child { color: var(--sb-caption); background: #f7f8f5; }");
    expect(css).toContain("white-space: normal; word-break: keep-all; overflow-wrap: anywhere;");
    expect(css).not.toMatch(/\.admin-sidebar\.is-master \.admin-role strong \{[^}]*white-space: nowrap/);
    // 공급사 서랍 아래 버튼: 사용방법 · 공개 단가표 · 로그아웃(맨 아래)
    const shell = read("pages/supplier/SupplierCenter.tsx");
    const bottom = shell.slice(shell.indexOf('<div className="sidebar-bottom">'), shell.indexOf("</aside>"));
    expect(bottom.indexOf("공급사 사용방법")).toBeLessThan(bottom.indexOf("공개 단가표 보기"));
    expect(bottom.indexOf("공개 단가표 보기")).toBeLessThan(bottom.indexOf("로그아웃"));
  });
});

describe("메뉴 화면 콤팩트(2026-12-05 관리자 요청 \"각 메뉴 조금 더 콤팩트하게, 복잡하지 않게\")", () => {
  it("휴대폰 페이지 제목: 영어 작은 제목 숨김 · 3D 칸 옆 제목 한 줄 · 설명은 폭 전체 두 줄(펼치면 전부) · 칸 간격이 있는 화면은 겹치는 간격 없음", () => {
    const css = read("components/icon3d/icon3d.css");
    const phone = css.slice(css.indexOf("/* ── 콤팩트(2026-12-05"));
    expect(phone).toContain(".admin-content[data-page-tone] .admin-page-heading > div:first-child > span:first-child:not(:only-child) { display: none; }");
    expect(phone).toContain("min-height: 48px; margin: 0; padding-left: 60px; font-size: 23px;");
    expect(phone).toContain("-webkit-line-clamp: 2; line-clamp: 2;");
    expect(phone).toContain("> p[data-open] { display: block; overflow: visible; -webkit-line-clamp: none; line-clamp: none; }");
    // 예전: 제목 아래 24px + 칸 사이 16px = 40px
    expect(phone).toContain(".admin-content[data-page-tone] :is(.sa-page, .bj-sync, .smh-page) > .admin-page-heading { margin-bottom: 4px; }");
    // 제목 줄 버튼: 두 칸 꽉 찬 버튼 대신 낮은 버튼이 흘러가게
    expect(phone).toContain(".admin-content[data-page-tone] .admin-heading-actions { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; }");
    // 관리자·공급사 센터 본문 칸에 설명 펼치기 연결
    for (const file of ["pages/admin/CatalogAdmin.tsx", "pages/supplier/SupplierCenter.tsx"]) {
      expect(read(file), file).toContain("ref={headingNotes.ref} onClick={headingNotes.onClick} onKeyDown={headingNotes.onKeyDown}");
    }
  });

  it("설명 글 펼치기: 잘린 글만 버튼(펼치기 ↔ 접기) · PC 폭이면 표시를 모두 뗌", () => {
    const originalMatchMedia = window.matchMedia;
    let phone = true;
    window.matchMedia = ((query: string) => ({ matches: phone, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      const box = document.createElement("div");
      box.innerHTML = '<div class="admin-page-heading"><div><span>PRODUCT</span><h1>상품</h1><p id="long">긴 설명</p></div></div><div class="admin-page-heading"><div><h1>짧음</h1><p id="short">짧은 설명</p></div></div>';
      document.body.appendChild(box);
      const long = box.querySelector("#long") as HTMLElement;
      const short = box.querySelector("#short") as HTMLElement;
      Object.defineProperty(long, "scrollHeight", { configurable: true, value: 120 });
      Object.defineProperty(long, "clientHeight", { configurable: true, value: 40 });
      Object.defineProperty(short, "scrollHeight", { configurable: true, value: 40 });
      Object.defineProperty(short, "clientHeight", { configurable: true, value: 40 });
      markHeadingNotes(box);
      expect(long.hasAttribute("data-clamped")).toBe(true);
      expect(long.getAttribute("role")).toBe("button");
      expect(long.getAttribute("aria-expanded")).toBe("false");
      expect(short.hasAttribute("data-clamped")).toBe(false);
      expect(short.hasAttribute("role")).toBe(false);
      toggleHeadingNote(long);
      expect(long.hasAttribute("data-open")).toBe(true);
      expect(long.getAttribute("aria-expanded")).toBe("true");
      // 펼친 글은 다시 재도 그대로
      markHeadingNotes(box);
      expect(long.hasAttribute("data-open")).toBe(true);
      toggleHeadingNote(long);
      expect(long.hasAttribute("data-open")).toBe(false);
      toggleHeadingNote(long);
      phone = false;
      markHeadingNotes(box);
      expect(long.hasAttribute("data-open")).toBe(false);
      expect(long.hasAttribute("data-clamped")).toBe(false);
      expect(long.hasAttribute("role")).toBe(false);
      box.remove();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("숫자 카드·카드형 표 여백 줄임 · 상품 리스트 엑셀 안내는 한 줄 + '엑셀 종류별 쓰는 법'(예전 'API 자동연동 준비' 줄 없음) · 묶음상품 안내 글은 한 덩어리 · 동기화 준비 칸 설명은 폭 전체", () => {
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
