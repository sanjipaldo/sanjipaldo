// 관리자·공급사 센터 디자인 — 메뉴만 3D, 나머지는 2D(2026-12-06 관리자 요청 "3D로 구현하고 나서부터 홈 화면이 버벅거리고
// '페이지에서 응답이 없습니다'가 뜬다 — 메뉴 부분만 3D로 두고 나머지는 예전 2D로, 공급사 페이지도 똑같이").
// 2026-12-03 3D 디자인 통일 때의 규칙 중 위 줄 순서(발주오라 → 마스터 관리자 → 달)·아래 탭 '메뉴'·상품 썸네일 크기·상태 탭·공급사 휴대폰 손질은 그대로 둡니다.
// 같은 날 두 번째 요청("메뉴 아이콘도 공개 단가표처럼 그냥 2D로")으로 메뉴도 2D였다가, 멈춤의 진짜 원인(컨테이너 쿼리)을 없앤 뒤 다섯 번째 요청
// ("속도 괜찮아졌으니 왼쪽 메뉴·하단 메뉴 아이콘만 3D로 — 두고푸드와 잘 어울리게, 다른 건 3D 하지 말고")으로 메뉴(왼쪽 메뉴·메뉴 서랍·역할 칸·아래 탭)만
// 다시 3D 그림(public/assets/icons3d — MenuIcon3D)입니다. 화면 안 아이콘은 그대로 2D. 관리자 틀의 :has() 규칙도 화면 코드가 붙이는 class로 바꿨습니다.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ICON_2D, Icon2D, Icon3D, MenuIcon3D, icon3dSrc, type Icon3DName } from "@/components/icon3d/Icon3D";
import { ADMIN_MENU_ICONS, ADMIN_ROLE_ICON, ADMIN_SECTION_ICONS, SUPPLIER_ROLE_ICON, SUPPLIER_SECTION_ICONS } from "@/lib/section-icons";
import { ADMIN_MENUS } from "@/lib/admin-menu";
import { TAB_IMAGES } from "@/components/navigation/AppTabBar";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { setTheme } from "@/lib/theme";

const root = path.resolve(__dirname, "..");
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

describe("메뉴만 3D 그림(왼쪽 메뉴·메뉴 서랍·역할 칸·아래 탭), 나머지는 2D", () => {
  it("관리자 화면 32개(2026-12-07 매출 분석 · 2026-12-14 팝업 관리 · 출금 대조 · 2026-12-15 입/출금 계좌 조회 · 2026-12-17 환불 송금 · 2026-12-19 셀러 회원 · 2026-12-25 삭제된 공급사 · 추천 상품 · 2026-12-27 품절·가격 카톡 더함)·관리자 메뉴 11개(2026-12-19 메뉴 개편 · 셀러 회원)·공급사 메뉴 6개(2026-12-08 판매 현황 더함) 모두 그림·색이 있고, 그림 파일이 저장소에 있어요(3D 그림 주소는 메뉴 코드에서만)", () => {
    const adminSections = read("lib/admin-menu.ts").match(/type AdminSection = ([^;]+);/)?.[1].match(/"([a-zA-Z]+)"/g)?.map((value) => value.replace(/"/g, "")) ?? [];
    expect(adminSections.length).toBe(32);
    expect(Object.keys(ADMIN_SECTION_ICONS).sort()).toEqual([...adminSections].sort());
    expect(Object.keys(ADMIN_MENU_ICONS)).toEqual(ADMIN_MENUS.map((menu) => menu.key));
    expect(Object.keys(SUPPLIER_SECTION_ICONS)).toEqual(["home", "products", "requests", "salesStatus", "sales", "account"]);
    const names = new Set<Icon3DName>([...Object.values(ADMIN_SECTION_ICONS), ...Object.values(ADMIN_MENU_ICONS), ...Object.values(SUPPLIER_SECTION_ICONS)].map((icon) => icon.name));
    // + 메뉴 서랍 역할 칸(마스터 방패 · 공급사 농부) + 아래 탭 그림
    for (const name of [...names, ADMIN_ROLE_ICON, SUPPLIER_ROLE_ICON, ...Object.values(TAB_IMAGES), "money-bag"] as Icon3DName[]) {
      expect(existsSync(path.resolve(root, `../public/assets/icons3d/${name}.webp`)), name).toBe(true);
      expect(ICON_2D[name], name).toBeTruthy();
    }
    expect(readFileSync(path.resolve(root, "../public/assets/icons3d/LICENSE.txt"), "utf8")).toContain("MIT License");
    // 두고푸드 느낌: 홈은 나무가 있는 집 · 입점·소싱은 악수 · 공급사 역할은 농부
    expect(ADMIN_SECTION_ICONS.home.name).toBe("house-garden");
    expect(SUPPLIER_SECTION_ICONS.home.name).toBe("house-garden");
    expect(ADMIN_SECTION_ICONS.sourcing.name).toBe("handshake");
    expect([ADMIN_ROLE_ICON, SUPPLIER_ROLE_ICON]).toEqual(["shield", "farmer"]);
    expect(ADMIN_SECTION_ICONS.products.tone).toBe("amber");
    expect(ADMIN_SECTION_ICONS.sync.tone).toBe("blue");
    expect(ADMIN_SECTION_ICONS.settlements.tone).toBe("violet");
    // 3D 그림 주소는 메뉴 부품(MenuIcon3D·아래 탭)에서만 — 운영 홈·동기화 버튼·발주오라 대시보드·위 줄 버튼·공급사 안내는 그대로 2D
    for (const file of ["pages/admin/AdminHomeBoard.tsx", "pages/admin/OpsSync.tsx", "pages/admin/BaljuoraOfficialPanel.tsx", "components/theme/ThemeToggle.tsx", "pages/supplier/supplier-guide.tsx", "pages/supplier/supplier-dashboard.tsx"]) {
      expect(read(file), file).not.toMatch(/MenuIcon3D|icon3dSrc|\/assets\/icons3d\/|TAB_IMAGES/);
    }
    expect(icon3dSrc("package")).toBe("/assets/icons3d/package.webp");
  });

  it("MenuIcon3D는 3D 그림(img) 하나 — 화면 읽기에서 숨기고(옆 글자가 이름) 서랍을 열 때 늦게 뜨지 않게 미리 받음(loading=lazy 없음)", () => {
    const { container } = render(<MenuIcon3D name="house-garden" size={22} className="extra" />);
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/assets/icons3d/house-garden.webp");
    expect(img.className).toBe("menu-3d extra");
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("aria-hidden")).toBe("true");
    expect(img.getAttribute("width")).toBe("22");
    expect(img.getAttribute("loading")).toBeNull();
    expect(img.getAttribute("draggable")).toBe("false");
  });

  it("왼쪽 메뉴·메뉴 서랍: 메뉴 줄마다 묶음 색 옅은 칸 + 3D 그림, 역할 칸도 3D — 관리자·공급사 같은 is-master 모양", () => {
    const admin = read("pages/admin/CatalogAdmin.tsx");
    expect(admin).toContain('<span className={`admin-nav-icon is-3d tone-${icon.tone}`} aria-hidden="true"><MenuIcon3D name={icon.name} size={22} /></span>');
    expect(admin).toContain("const icon = ADMIN_MENU_ICONS[menu.key];");
    expect(admin).toContain('<span className="admin-role-icon is-3d tone-green" aria-hidden="true"><MenuIcon3D name={ADMIN_ROLE_ICON} size={22} /></span>');
    expect(admin).toContain('<div className="admin-content">');
    const supplier = read("pages/supplier/SupplierCenter.tsx");
    expect(supplier).toContain('className={`admin-sidebar is-master ${sidebarOpen ? "open" : ""}`}');
    expect(supplier).toContain('<span className={`admin-nav-icon is-3d tone-${SUPPLIER_ICONS[item.section].tone}`} aria-hidden="true"><MenuIcon3D name={SUPPLIER_ICONS[item.section].name} size={22} /></span>');
    expect(supplier).toContain('<span className="admin-role-icon is-3d tone-violet" aria-hidden="true"><MenuIcon3D name={SUPPLIER_ROLE_ICON} size={22} /></span>');
    expect(supplier).toContain('{ key: "sales", label: "판매·정산", icon: Wallet, to: "/supplier/sales", active: section === "sales", image: "money-bag" }');
    expect(supplier).toContain('<div className="admin-content">');
    for (const source of [admin, supplier]) {
      expect(source).not.toMatch(/pageIconProps|useHeadingNotes|headingNotes|<img className="admin-role-3d"/);
    }
    // 휴대폰 제목 설명 펼치기(화면 글자를 지켜보다 rAF마다 높이를 재던 코드 — 홈 화면 멈춤의 큰 원인)는 지움
    expect(existsSync(path.resolve(root, "lib/heading-notes.ts"))).toBe(false);
    const theme = read("wise-theme.css");
    expect(theme).toContain(".admin-sidebar.is-master .admin-nav-icon.is-3d { width: 32px; height: 32px; border-radius: 10px; background: #f0f3ec; }");
    for (const tone of ["green", "amber", "blue", "violet", "teal", "slate"]) {
      expect(theme).toContain(`.admin-sidebar.is-master .admin-nav-icon.is-3d.tone-${tone} { background:`);
      expect(theme).toContain(`html[data-theme="dark"] .admin-sidebar.is-master .admin-nav-icon.is-3d.tone-${tone} { background:`);
    }
    expect(theme).toContain(".admin-sidebar.is-master .menu-3d { display: block; flex: 0 0 auto; width: 22px; height: 22px;");
    // 지금 메뉴(검은 알약)의 칸은 두고푸드 연두 · 줄 높이는 예전과 같게(위아래 여백 5px)
    expect(theme).toContain(".admin-sidebar.is-master nav a.active .admin-nav-icon.is-3d { background: #dff5cb; }");
    expect(theme).toContain("padding: 5px 14px 5px 10px;");
    // 메뉴 그림 규칙에 무거운 효과 없음(그라데이션·그림자·필터)
    const menuRules = rules(theme).split("\n").filter((line) => /admin-nav-icon\.is-3d|\.menu-3d|admin-role-icon/.test(line)).join("\n");
    expect(menuRules.length).toBeGreaterThan(0);
    expect(menuRules).not.toMatch(/gradient\(|box-shadow|filter:/);
  });

  it("관리자 틀(관리자·공급사 공통) 스타일에 :has() 규칙 없음 — 화면 코드가 붙이는 class로(아래 탭·설치 칩·선택 바 빈칸·메뉴 서랍 아래 버튼·운영 홈 칸 손잡이)", () => {
    for (const file of ["components/navigation/app-tabbar.css", "components/app-install/app-install.css", "pages/admin/admin-home-board.css", "components/icon3d/icon3d.css"]) {
      expect(rules(read(file)), file).not.toContain(":has(");
    }
    const theme = rules(read("wise-theme.css"));
    expect(theme).not.toMatch(/\.admin-content:has\(|\.sidebar-bottom:has\(/);
    expect(read("components/navigation/app-tabbar.css")).toContain('html.has-app-tabbar [data-sonner-toaster][data-y-position="bottom"] {');
    expect(read("components/navigation/AppTabBar.tsx")).toContain('root.classList.add("has-app-tabbar");');
    expect(read("components/app-install/app-install.css")).toContain("html.has-install-chip .admin-topbar .admin-topbar-tools .topbar-tool.is-account { width: 38px; padding: 0; }");
    expect(read("components/app-install/AppInstall.tsx")).toContain('root.classList.add("has-install-chip");');
    expect(read("pages/admin/CatalogAdmin.tsx")).toContain('<div className="bulk-selection-spacer" aria-hidden="true" />');
    expect(read("pages/admin/admin-home-board.css")).toContain(".ahb-widget:focus-within > .ahb-tools { opacity: 1; pointer-events: auto; transform: none; }");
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
    // 다크 모드 동기화 버튼도 단색
    expect(read("dark-theme.css")).not.toMatch(/\.osync-button[^{]*\{[^}]*linear-gradient/);
    // 운영 홈 카드: 예전 2D(먹색 26% 테두리 · 흰 바탕 · 얇은 그림자)
    expect(read("pages/admin/admin-home-board.css")).toContain(".ahb-widget > .admin-card, .ahb-widget > .ahb-block { border: 1px solid rgba(14, 15, 12, .26) !important; border-radius: 24px !important; background: var(--w-canvas, #fff) !important; box-shadow: 0 1px 2px rgba(14, 15, 12, .05) !important; }");
  });
});

// 2026-12-06 관리자 신고("어떤 버튼을 누르면 그다음부터 관리자가 아무것도 안 눌린다"): 휴대폰(삼성 인터넷)에서 운영 홈·판매 칸에 숫자가 들어오는 순간
// 화면 배치 계산이 수 초씩 되풀이되어 멈춘 원인은 컨테이너 쿼리(container-type · 컨테이너 규칙 · cqi 같은 cq 단위)였습니다(로컬 휴대폰 흉내: 켜면 한 번에 0.8~4초,
// 모두 끄면 0.4초 아래). 그래서 클라이언트 어디에도 컨테이너 쿼리를 쓰지 않고, 칸 크기 class(size-half)·화면 폭(@media)·auto-fit·flex-wrap으로 맞춥니다.
const AT_CONTAINER = "@" + "container";
const sourceFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(full);
  return /\.(css|tsx?|jsx?)$/.test(entry.name) ? [full] : [];
});
const withoutComments = (text: string, css: boolean) => css ? text.replace(/\/\*[\s\S]*?\*\//g, "") : text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("컨테이너 쿼리 없음(휴대폰 멈춤 원인, 2026-12-06)", () => {
  // 검사 글자 "@" + "container"는 나눠 씁니다 — 이 파일에 그 글자가 그대로 있으면 Tailwind가 쓰이지 않는 컨테이너 class를 만들어 둠
  it("클라이언트 CSS·화면 코드 어디에도 container-type · container: · 컨테이너 규칙 · cq 단위(cqi·cqw…)·Tailwind 컨테이너 변형이 없어요", () => {
    const files = sourceFiles(root);
    expect(files.length).toBeGreaterThan(50);
    const found: string[] = [];
    for (const file of files) {
      const css = file.endsWith(".css");
      const text = withoutComments(readFileSync(file, "utf8"), css);
      const patterns = css
        ? [/(^|[;{\s])container(-type|-name)?\s*:/m, new RegExp(`${AT_CONTAINER}\\b`), /\d(\.\d+)?cq(i|w|h|b|min|max)\b/]
        : [/container-?[Tt]ype\s*:/, new RegExp(`["'\`\\s]${AT_CONTAINER}\\b`), /["'`\s]@(xs|sm|md|lg|xl|[2-7]xl|\[[^\]]+\])(\/[\w-]+)?:/, /\d(\.\d+)?cq(i|w|h|b|min|max)\b/];
      for (const pattern of patterns) if (pattern.test(text)) found.push(`${path.relative(root, file)} — ${pattern}`);
    }
    expect(found).toEqual([]);
  });

  it("예전 컨테이너 쿼리 자리는 같은 폭의 화면 폭 규칙·칸 크기 class로(모양은 그대로)", () => {
    const sales = read("pages/admin/sales-admin.css");
    // 상품 판매 TOP 10 카드: 휴대폰 전부 · 운영 홈 반 칸(두 칸 격자 1051px~ · 반 칸 640px ≈ 화면 1650px 아래)
    expect(block(sales, "max-width: 720px")).toContain(".sa-top-box table.sa-top-table thead { display: none; }");
    expect(sales).toContain("@media (min-width: 1051px) and (max-width: 1650px) {\n  .ahb-widget.size-half .sa-top-box .admin-table-wrap");
    expect(sales).toContain(".ahb-widget.size-half .sa-profit-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }");
    // 거래명세서(팝업 안 명세서 680px ≈ 화면 860px)
    expect(block(sales, "max-width: 860px")).toContain(".inv-table thead { display: none; }");
    // 최근 주문 목록 팝업 한 줄 모양(날짜 묶음 760px ≈ 화면 860px부터 — 2026-12-08부터 팝업에만) · 칸 아래로 펼치는 목록은 화면 1180px부터·운영 홈 반 칸은 늘 좁은 모양
    expect(read("pages/admin/sales-orders-modal.css")).toContain("@media (min-width: 860px) {\n  .som-dialog .som-row { grid-template-columns: 44px minmax(0, 2.2fr)");
    const inline = read("pages/admin/sales-orders-inline.css");
    expect(inline).toContain("@media (min-width: 1180px) {\n  .soi-panel .som-row { grid-template-columns: 44px minmax(0, 2.2fr)");
    expect(inline).toContain(".ahb-widget.size-half .soi-panel .som-row { grid-template-columns: 44px minmax(0, 1fr) auto;");
    // 판매 수수료 빗금 칸: 이름 | 금액 한 줄(들어가면) — flex-wrap
    const fee = read("components/settlement/commission-fee.css");
    expect(fee).toMatch(/\.cfee-hatch-body \{\s*display: flex;\s*flex-wrap: wrap;/);
    expect(fee).toMatch(/\.cfee-hatch-note \{\s*display: block;\s*flex: 1 0 100%;/);
    // 운영 홈 발주오라 대시보드 칸(예전 bod/bodp 컨테이너): 화면 폭 + 반 칸
    const official = read("pages/admin/baljuora-official.css");
    expect(official).toContain(".bod-panel { display: grid; gap: 14px; min-width: 0; }");
    expect(official).toContain(".ahb-widget.size-half");
    // 동기화 칸 · 정산서 발송내역 · 공급사 센터
    expect(read("pages/admin/baljuora-simple-sync.css")).toContain("@media (max-width: 850px), (min-width: 1051px) and (max-width: 1100px) {");
    expect(read("pages/admin/settlement-mail-history.css")).toContain("@media (max-width: 1020px), (min-width: 1051px) and (max-width: 1280px) {");
    const supplier = read("pages/supplier/supplier-center.css");
    expect(supplier).toContain("@media (max-width: 700px) {\n  .sup-contract-inner");
    expect(supplier).toContain("@media (max-width: 380px), (min-width: 721px) and (max-width: 790px), (min-width: 1181px) and (max-width: 1520px) {");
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
    // 설치 칩이 보이는지는 <html>의 has-install-chip(2026-12-06 — 예전 :has(.app-install-chip) 대신)
    expect(block(install, "max-width: 579px")).toContain("html.has-install-chip .admin-topbar .admin-topbar-tools .topbar-tool.is-account .topbar-tool-text { display: none; }");
    expect(block(install, "max-width: 479px")).toContain("html.has-install-chip .admin-topbar .admin-topbar-tools .topbar-tool.is-account { display: none !important; }");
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
    // 2026-12-06: 카드 폭은 컨테이너 쿼리(cqi)가 아니라 화면 폭으로 어림한 --stat-w(PC 네 칸 · 721~1050px · 휴대폰 두 칸)
    expect(css).toContain(".admin-home-stat.has-stat-icon { position: relative; --stat-w: calc(25vw - 125px); }");
    expect(css).toContain(".admin-home-stat.has-stat-icon { --stat-w: calc(25vw - 61px); }");
    expect(css).toContain(".admin-home-stat.has-stat-icon { --stat-w: calc(50vw - 47px); }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > span:first-child { min-height: 40px; padding-right: 54px; }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > span:first-child { min-height: 32px; padding-right: 42px; }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > strong.stat-fit { white-space: nowrap; font-size: min(32px, calc(var(--stat-w) / var(--stat-fit, 5))); }");
    expect(css).toContain(".admin-home-stat.has-stat-icon > strong.stat-fit { font-size: min(27px, calc(var(--stat-w) / var(--stat-fit, 5))); }");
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
    expect(css).toContain(".admin-sidebar.is-master .sidebar-bottom.is-stacked { grid-template-columns: minmax(0, 1fr); gap: 5px; }");
    expect(css).toContain(".admin-sidebar.is-master .sidebar-bottom.is-stacked > :last-child { color: var(--sb-caption); background: #f7f8f5; }");
    expect(css).toContain("white-space: normal; word-break: keep-all; overflow-wrap: anywhere;");
    expect(css).not.toMatch(/\.admin-sidebar\.is-master \.admin-role strong \{[^}]*white-space: nowrap/);
    const shell = read("pages/supplier/SupplierCenter.tsx");
    const bottom = shell.slice(shell.indexOf('<div className="sidebar-bottom is-stacked">'), shell.indexOf("</aside>"));
    expect(shell).toContain('<div className="sidebar-bottom is-stacked">');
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
