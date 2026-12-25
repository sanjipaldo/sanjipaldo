// 관리자 메뉴 안 화면 탭 줄(2026-12-19 메뉴 개편 — lib/admin-menu.ts ADMIN_MENUS).
// 한 메뉴에 화면이 둘 이상이면(예: 상품 관리 = 상품 리스트 · 카테고리 · 옵션 묶음 · 신규상품 · 진열순서 · 배송 정책 · 가격변동 이력)
// 화면 맨 위에 알약 탭으로 보여 주고, 누르면 그 화면 주소(/admin/<section>)로 갑니다.
// PC는 한 줄에 모두, 휴대폰은 한 줄을 옆으로 밀어 보고(세 줄로 접히면 화면 위가 너무 커짐) 지금 탭이 보이게 옮겨 두며,
// 옆에 탭이 더 있으면 그쪽 끝을 흐리게 보여 줍니다.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { adminMenuOf, type AdminSection } from "@/lib/admin-menu";
import "./admin-menu-tabs.css";

export type AdminMenuTabBadges = Partial<Record<AdminSection, { count: number; label: string }>>;

export function AdminMenuTabs({ section, badges = {} }: { section: AdminSection; badges?: AdminMenuTabBadges }) {
  const menu = adminMenuOf(section);
  const navRef = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    // 사람이 탭 줄을 직접 밀거나 누른 뒤에는 저절로 옮기지 않음
    let touched = false;
    const markTouched = () => {
      touched = true;
    };
    // 지금 탭이 옆으로 가려져 있으면 보이는 곳으로(화면 세로 위치는 건드리지 않음)
    const reveal = () => {
      if (touched) return;
      const active = nav.querySelector<HTMLElement>(".amt-tab.is-active");
      if (!active || nav.scrollWidth <= nav.clientWidth) return;
      const left = active.offsetLeft;
      const right = left + active.offsetWidth;
      if (left < nav.scrollLeft || right > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - 24);
    };
    const update = () => {
      const left = nav.scrollLeft > 2;
      const right = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2;
      setEdges((current) => (current.left === left && current.right === right ? current : { left, right }));
    };
    const onResize = () => {
      reveal();
      update();
    };
    reveal();
    update();
    nav.addEventListener("scroll", update, { passive: true });
    nav.addEventListener("pointerdown", markTouched, { passive: true });
    nav.addEventListener("touchstart", markTouched, { passive: true });
    nav.addEventListener("wheel", markTouched, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
    observer?.observe(nav);
    // 탭 숫자(예: '변경 요청 1')나 글꼴이 늦게 붙어 탭이 넓어져도 지금 탭이 잘리지 않게 탭마다 크기를 봄
    // (2026-12-25 '삭제된 공급사' 탭 — 휴대폰에서 맨 끝 지금 탭이 26px 잘려 보이던 것)
    nav.querySelectorAll<HTMLElement>(".amt-tab").forEach((tab) => observer?.observe(tab));
    return () => {
      nav.removeEventListener("scroll", update);
      nav.removeEventListener("pointerdown", markTouched);
      nav.removeEventListener("touchstart", markTouched);
      nav.removeEventListener("wheel", markTouched);
      observer?.disconnect();
    };
  }, [section]);

  if (menu.pages.length < 2) return null;
  return (
    <div className="admin-menu-tabs-bar">
      <nav ref={navRef} className={`admin-menu-tabs${edges.left ? " more-left" : ""}${edges.right ? " more-right" : ""}`} aria-label={`${menu.label} 화면`}>
        {menu.pages.map((page) => {
          const active = page.section === section;
          const badge = badges[page.section];
          return (
            <Link key={page.section} to={`/admin/${page.section}`} className={`amt-tab${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined}>
              <span className="amt-label">{page.label}</span>
              {badge && badge.count > 0 && <span className="amt-badge" aria-label={badge.label}>{badge.count}</span>}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
