// 공개 화면 위 줄(머리글) — 메뉴 구성은 lib/public-menu.ts(2026-12-19 위 메뉴 정리, 위탁셀러 · 공급사 나눠 보기).
//   PC(1051px~): 한 줄 = 로고 · [단가표 · 신규상품 · 가격·품절 · 키워드 분석 · 판매 도구 ▾ · 공지사항] · [공급사 ▾ · 도매몰 · 로그인 · 다크 모드]
//   태블릿(721~1050px): 위 줄 = 로고 · 공급사 ▾ · 도매몰 · 로그인 · 다크 모드, 메뉴는 화면 아래 떠 있는 막대(3D 그림 + 이름, 판매 도구는 위로 펼침)
//   휴대폰(~720px): 위 줄 = 로고 · 공급사 ▾ · 도매몰 · 로그인, 둘째 줄 5칸(단가표 · 신규상품 · 가격·품절 · 키워드 분석 · 더보기)
//     더보기 = 머리글 바로 아래 펼치는 칸(회원 칸 · 판매 도구 · 안내 · 공급사 · 화면 모드), 옆으로 밀 필요 없음
// 2026-12-19 네 번째 요청: 메뉴 아이콘은 관리자 대시보드 메뉴처럼 3D 그림(Public3D) · 휴대폰 로고 크게 · 로그인 버튼은 늘 보임(2026-12-20부터 간편 회원가입·로그인 창)
//   (휴대폰은 위 줄 자리가 모자라 다크 모드 버튼을 더보기 칸 맨 아래 '화면 모드'로 옮김) · 더보기 맨 위 회원 칸(SellerMenuCard).
// 펼친 칸은 한 번에 하나 — 바깥 누르기 · Esc(누른 버튼으로 돌아감) · 다른 화면으로 이동 · 메뉴 고르기 · 화면 폭이 바뀌면 닫힙니다.
// 머리글 높이는 예전과 같게(PC·태블릿 76px · 휴대폰 114px) — 백과사전 탭 줄 등 머리글 아래에 붙는 칸 자리가 그대로입니다.
import { type CSSProperties, type FocusEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ChevronDown, ExternalLink, X } from "lucide-react";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { SellerHeaderChip, SellerMenuCard } from "@/components/seller/SellerAuth";
import { useTheme } from "@/lib/theme";
import {
  PUBLIC_MAIN_LINKS,
  PUBLIC_MORE_SECTIONS,
  PUBLIC_NOTICE_LINK,
  PUBLIC_SELLER_TOOLS,
  PUBLIC_SHOP_URL,
  PUBLIC_SUPPLIER_MENU,
  type PublicMenuGroup,
  type PublicMenuIcon,
  type PublicMenuItem,
  publicMenuGroupOf,
  publicMenuItemActive
} from "@/lib/public-menu";
import { Public3D, type Public3DName } from "./Public3D";
import "./public-nav.css";

type OpenMenu = "tools" | "supplier" | "more" | null;

// 메뉴마다 3D 그림(관리자 대시보드 메뉴와 같은 Fluent Emoji 3D)
export const MENU_3D: Record<PublicMenuIcon, Public3DName> = {
  table: "clipboard",
  sparkles: "sparkles",
  trending: "chart-increasing",
  chart: "magnifying-glass",
  book: "books",
  calculator: "abacus",
  "search-box": "package",
  "seller-guide": "light-bulb",
  notice: "megaphone",
  talk: "speech-balloon",
  "home-page": "globe",
  login: "key",
  handshake: "handshake",
  "supplier-guide": "compass",
  tools: "toolbox",
  store: "convenience-store",
  pick: "trophy",
  more: "card-index-dividers"
};

export function openPartnerApplication() {
  window.dispatchEvent(new CustomEvent("doogo:partner-open"));
}

export function PublicHeader({ logo }: { logo: ReactNode }) {
  const { pathname } = useLocation();
  const group = publicMenuGroupOf(pathname);
  const [open, setOpen] = useState<OpenMenu>(null);
  const headerRef = useRef<HTMLElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const supplierRef = useRef<HTMLElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const toolsId = useId();
  const supplierId = useId();
  const moreId = useId();
  const [sheetTop, setSheetTop] = useState(0);

  const close = useCallback(() => setOpen(null), []);
  const toggle = (menu: Exclude<OpenMenu, null>) => setOpen((current) => (current === menu ? null : menu));

  // 다른 화면으로 가면 닫기
  useEffect(() => setOpen(null), [pathname]);

  // 바깥 누르기 · Esc · 화면 폭이 바뀜(휴대폰을 돌림 등) → 닫기
  useEffect(() => {
    if (!open) return;
    const roots = (): (Element | null)[] =>
      open === "tools" ? [toolsRef.current] : open === "supplier" ? [supplierRef.current] : [moreButtonRef.current, sheetRef.current];
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && roots().some((root) => root?.contains(target))) return;
      setOpen(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const trigger = open === "more" ? moreButtonRef.current : (open === "tools" ? toolsRef.current : supplierRef.current)?.querySelector<HTMLButtonElement>("button[aria-expanded]");
      setOpen(null);
      trigger?.focus();
    };
    const startWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== startWidth) setOpen(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  // 휴대폰 더보기 칸은 머리글 바로 아래(공급사 화면으로 돌아가기 줄이 있거나 화면을 내린 만큼 따라감)
  useLayoutEffect(() => {
    if (open !== "more") return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const bottom = headerRef.current?.getBoundingClientRect().bottom ?? 0;
        setSheetTop(Math.max(0, Math.round(bottom)));
      });
    };
    setSheetTop(Math.max(0, Math.round(headerRef.current?.getBoundingClientRect().bottom ?? 0)));
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [open]);

  // 키보드로 펼친 칸 밖으로 나가면 닫기(마우스·손가락은 위의 바깥 누르기)
  const closeWhenFocusLeaves = (menu: Exclude<OpenMenu, null>) => (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && !event.currentTarget.contains(next)) setOpen((current) => (current === menu ? null : current));
  };

  const navStyle = { "--pubnav-sheet-top": `${sheetTop}px` } as CSSProperties;

  return (
    <header ref={headerRef} className={`public-header pubnav-header${open ? " has-open-menu" : ""}`}>
      <Link to="/" className="public-brand" aria-label="두고푸드 상품 DB 홈">
        {logo}
      </Link>
      <nav className={`pubnav${open === "more" ? " is-more-open" : ""}`} aria-label="주요 메뉴" style={navStyle}>
        {PUBLIC_MAIN_LINKS.map((item) => {
          const active = publicMenuItemActive(item, pathname);
          return (
            <Link key={item.key} to={item.to ?? "/"} className={`pubnav-link is-${item.key}${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
              <span className="pubnav-icon" aria-hidden="true"><Public3D name={MENU_3D[item.icon]} size={24} /></span>
              <span className="pubnav-label">{item.label}</span>
              {item.isNew ? <span className="pubnav-new" aria-hidden="true">N</span> : null}
            </Link>
          );
        })}
        <div ref={toolsRef} className={`pubnav-drop is-tools${open === "tools" ? " is-open" : ""}`} onBlur={closeWhenFocusLeaves("tools")}>
          <button
            type="button"
            className={`pubnav-link pubnav-trigger${group === "tools" ? " is-current" : ""}`}
            aria-expanded={open === "tools"}
            aria-controls={toolsId}
            onClick={() => toggle("tools")}
          >
            <span className="pubnav-icon" aria-hidden="true"><Public3D name={MENU_3D.tools} size={24} /></span>
            <span className="pubnav-label">{PUBLIC_SELLER_TOOLS.label}</span>
            <ChevronDown className="pubnav-chevron" size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
          <MenuPanel id={toolsId} group={PUBLIC_SELLER_TOOLS} pathname={pathname} hidden={open !== "tools"} onPick={close} className="is-tools" />
        </div>
        <Link
          to={PUBLIC_NOTICE_LINK.to ?? "/guide"}
          className={`pubnav-link is-notice${group === "notice" ? " active" : ""}`}
          aria-current={group === "notice" ? "page" : undefined}
        >
          <span className="pubnav-icon" aria-hidden="true"><Public3D name={MENU_3D.notice} size={24} /></span>
          <span className="pubnav-label">{PUBLIC_NOTICE_LINK.label}</span>
        </Link>
        <button
          ref={moreButtonRef}
          type="button"
          className={`pubnav-link pubnav-more${group ? " is-current" : ""}`}
          aria-expanded={open === "more"}
          aria-controls={moreId}
          aria-label={open === "more" ? "더보기 닫기" : "더보기 (판매 도구 · 공지사항 · 공급사)"}
          onClick={() => toggle("more")}
        >
          <span className="pubnav-icon" aria-hidden="true">{open === "more" ? <span className="pubnav-close"><X size={16} strokeWidth={2.6} /></span> : <Public3D name={MENU_3D.more} size={24} />}</span>
          <span className="pubnav-label" aria-hidden="true">{open === "more" ? "닫기" : "더보기"}</span>
        </button>
        <div className="pubmenu-backdrop" hidden={open !== "more"} aria-hidden="true" onClick={close} />
        <div ref={sheetRef} id={moreId} className="pubmenu-sheet" hidden={open !== "more"}>
          <SellerMenuCard onPick={close} />
          {PUBLIC_MORE_SECTIONS.map((section) => (
            <section key={section.key} className={`pubmenu-section is-${section.key}`} aria-label={section.title}>
              <p className="pubmenu-head">
                <b>{section.title}</b>
                <small>{section.lead}</small>
              </p>
              <ul className="pubmenu-grid">
                {section.items.map((item) => (
                  <li key={item.key}>
                    <MenuEntry item={item} pathname={pathname} onPick={close} compact />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <SheetThemeRow />
        </div>
      </nav>
      <div className="public-external-links">
        <nav ref={supplierRef} className={`pubnav-drop is-supplier${open === "supplier" ? " is-open" : ""}`} aria-label="공급사 메뉴" onBlur={closeWhenFocusLeaves("supplier")}>
          <button
            type="button"
            className={`pubnav-supplier-trigger${group === "supplier" ? " is-current" : ""}`}
            aria-expanded={open === "supplier"}
            aria-controls={supplierId}
            onClick={() => toggle("supplier")}
          >
            <Public3D name={MENU_3D.store} size={18} className="pubnav-supplier-icon" />
            <span>{PUBLIC_SUPPLIER_MENU.label}</span>
            <ChevronDown className="pubnav-chevron" size={14} strokeWidth={2.4} aria-hidden="true" />
          </button>
          <MenuPanel id={supplierId} group={PUBLIC_SUPPLIER_MENU} pathname={pathname} hidden={open !== "supplier"} onPick={close} className="is-supplier" />
        </nav>
        <a className="wholesale-mall-link" href={PUBLIC_SHOP_URL} target="_blank" rel="noreferrer" title="두고푸드 도매몰(주문하는 곳) — 새 창">
          도매몰 <ExternalLink size={14} aria-hidden="true" />
        </a>
        <SellerHeaderChip />
        <ThemeToggle className="public-theme-toggle" />
      </div>
    </header>
  );
}

function MenuPanel({ id, group, pathname, hidden, onPick, className }: { id: string; group: PublicMenuGroup; pathname: string; hidden: boolean; onPick: () => void; className: string }) {
  return (
    <div id={id} className={`pubmenu-panel ${className}`} hidden={hidden}>
      <p className="pubmenu-head">
        <b>{group.title}</b>
        <small>{group.lead}</small>
      </p>
      <ul className="pubmenu-list">
        {group.items.map((item) => (
          <li key={item.key}>
            <MenuEntry item={item} pathname={pathname} onPick={onPick} />
          </li>
        ))}
      </ul>
      {group.footer ? (
        <div className="pubmenu-foot">
          <MenuEntry item={group.footer} pathname={pathname} onPick={onPick} plain />
        </div>
      ) : null}
    </div>
  );
}

function MenuEntry({ item, pathname, onPick, compact = false, plain = false }: { item: PublicMenuItem; pathname: string; onPick: () => void; compact?: boolean; plain?: boolean }) {
  const current = publicMenuItemActive(item, pathname);
  const className = `pubmenu-item${compact ? " is-compact" : ""}${plain ? " is-plain" : ""}${current ? " is-current" : ""}`;
  const body = (
    <>
      <span className={`pubmenu-icon tone-${item.tone ?? "slate"}`} aria-hidden="true"><Public3D name={MENU_3D[item.icon]} size={plain ? 20 : 28} low /></span>
      <span className="pubmenu-text">
        <b>
          {item.label}
          {item.href ? <ExternalLink className="pubmenu-out" size={12} strokeWidth={2.3} aria-hidden="true" /> : null}
        </b>
        {item.desc && !plain ? <small>{item.desc}</small> : null}
      </span>
      {item.href ? <span className="pubmenu-sr">(새 창)</span> : null}
    </>
  );
  if (item.to) {
    return (
      <Link to={item.to} className={className} aria-current={current ? "page" : undefined} onClick={onPick}>
        {body}
      </Link>
    );
  }
  if (item.href) {
    return (
      <a href={item.href} target="_blank" rel="noreferrer" className={className} onClick={onPick}>
        {body}
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        onPick();
        if (item.action === "partner") openPartnerApplication();
      }}
    >
      {body}
    </button>
  );
}

// 휴대폰 더보기 칸 맨 아래 '화면 모드'(휴대폰 위 줄에는 로그인 자리를 내주고 다크 모드 버튼을 여기로 옮김 — PC·태블릿은 위 줄 그대로)
function SheetThemeRow() {
  const dark = useTheme() === "dark";
  return (
    <div className="pubmenu-theme">
      <span className="pubmenu-theme-text">
        <b>화면 모드</b>
        <small>{dark ? "다크 모드로 보는 중" : "기본 모드로 보는 중"}</small>
      </span>
      <ThemeToggle className="pubmenu-theme-toggle" />
    </div>
  );
}
