import { useEffect, type ComponentType } from "react";
import { Link } from "react-router-dom";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import { MenuIcon3D, type Icon3DName } from "@/components/icon3d/Icon3D";
import "./app-tabbar.css";

// 휴대폰(720px 이하) 관리자·공급사 센터 아래 앱 탭(2026-12-01 관리자 요청 "삼선(메뉴 버튼) 대신 쿠캣 앱처럼 화면 아래에 —
// 공급사랑 마스터 모두"). 탭 4개는 자주 쓰는 화면으로 바로 가고, '전체'는 예전 왼쪽 메뉴(모든 메뉴)를 화면 전체로 엽니다.
// 같은 날 두 번째 요청 "메뉴는 왼쪽, 홈은 가운데": '전체'를 맨 왼쪽에 두고, 탭은 받은 순서대로(홈을 두 번째로 주면 다섯 칸 가운데).
// PC·태블릿(721px 이상)에서는 보이지 않습니다(왼쪽 메뉴 그대로).
// 2026-12-02 관리자 요청 "아래 메뉴 아이콘을 컬러감 있게 — 너무 밋밋": 탭마다 색(data-tab: 전체 남색·상품 주황·홈 초록·판매 파랑·정산 보라·요청 청록),
// 아이콘은 그 색 옅은 칸 안에, 지금 탭은 진한 색 입체 칸 + 흰 아이콘(app-tabbar.css). '전체' 메뉴는 화면 2/3 폭 서랍으로 열립니다.
// 같은 날 두 번째 요청 "하단 메뉴 아이콘 다른 디자인으로 — 지금 있는 건 안 어울려": 색 칸 대신 운영 홈 칸과 같은 3D 그림(public/assets/icons3d,
// Fluent Emoji 3D)으로 바꾸고, 지금 탭은 연두 알약 바탕 + 진한 초록 굵은 글자(그림은 2026-12-06에 다시 2D 선 아이콘으로 — 아래).
// 2026-12-03 관리자 요청 "하단에 있는 전체 부분은 메뉴로": 보이는 이름은 '메뉴', 화면 읽기 이름은 '전체 메뉴'(menu.ariaLabel).
// 2026-12-06 관리자 요청("메뉴 아이콘은 3D 해 줘도 되는데 공개 단가표처럼 그냥 2D로 표현해 줘도 돼 — 고퀄리티 작업이 로딩을 잡아먹는다"):
// 3D 그림(webp)을 받지 않고 탭마다 2D 선 아이콘(lucide, 탭이 준 icon)만 그렸다가, 같은 날 다섯 번째 요청("속도 괜찮아졌으니 왼쪽 메뉴·하단 메뉴
// 아이콘만 3D로 — 두고푸드와 잘 어울리게")으로 다시 탭마다 3D 그림(TAB_IMAGES, 탭에 image를 주면 그 그림 — MenuIcon3D)입니다.
// 지금 탭은 연두 알약 바탕 + 진한 초록 굵은 글자 그대로, 그림에 그림자·필터는 넣지 않습니다(휴대폰 그리기 가볍게).

type TabIcon = ComponentType<{ size?: number; strokeWidth?: number }>;

/** 탭 key → 3D 그림 이름(public/assets/icons3d/<이름>.webp). 홈은 왼쪽 메뉴와 같은 나무가 있는 집. */
export const TAB_IMAGES: Record<string, Icon3DName> = {
  menu: "card-index-dividers",
  products: "package",
  home: "house-garden",
  sales: "chart-increasing",
  settlements: "money-bag",
  requests: "clipboard"
};

export type AppTab = {
  key: string;
  label: string;
  icon: TabIcon;
  to: string;
  /** 지금 화면이 이 탭(또는 이 탭 묶음)에 속하는지 */
  active: boolean;
  badge?: number;
  /** 3D 그림 이름(없으면 TAB_IMAGES[key], 그것도 없으면 icon) */
  image?: Icon3DName;
};

export type AppTabMenu = {
  label: string;
  /** 화면 읽기 이름(없으면 "<label> 메뉴") — 보이는 이름 '메뉴'를 품은 '전체 메뉴' */
  ariaLabel?: string;
  icon: TabIcon;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  /** 지금 화면이 위 탭 어디에도 속하지 않음(전체 메뉴에서 연 화면) */
  current: boolean;
  badge?: number;
  controls: string;
  image?: Icon3DName;
};

function TabContent({ label, icon: Icon, image, active, badge }: { label: string; icon: TabIcon; image?: Icon3DName; active: boolean; badge?: number }) {
  return (
    <>
      <span className="app-tabbar-icon" aria-hidden="true">
        {image ? <MenuIcon3D name={image} size={26} className="app-tabbar-3d" /> : <Icon size={21} strokeWidth={active ? 2.4 : 2} />}
        {badge ? <b className="app-tabbar-badge">{badge > 99 ? "99+" : badge}</b> : null}
      </span>
      <span className="app-tabbar-label">{label}</span>
    </>
  );
}

export function AppTabBar({ label, tabs, menu }: { label: string; tabs: AppTab[]; menu: AppTabMenu }) {
  const menuActive = menu.open || menu.current;
  // 아래 탭이 있는 동안 <html>에 has-app-tabbar(알림이 탭 위에 뜨게 — app-tabbar.css). 2026-12-06: 예전 body:has(.app-tabbar) 규칙 대신.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("has-app-tabbar");
    return () => root.classList.remove("has-app-tabbar");
  }, []);
  return (
    <nav className="app-tabbar" aria-label={label}>
      <button
        type="button"
        data-tab="menu"
        className={menuActive ? "is-active" : undefined}
        aria-expanded={menu.open}
        aria-controls={menu.controls}
        aria-label={`${menu.ariaLabel ?? `${menu.label} 메뉴`}${menu.badge ? ` · 확인할 것 ${menu.badge}건` : ""}`}
        onClick={menu.onToggle}
      >
        <TabContent label={menu.label} icon={menu.icon} image={menu.image ?? TAB_IMAGES.menu} active={menuActive} badge={menu.badge} />
      </button>
      {tabs.map((tab) => {
        // 전체 메뉴가 열려 있으면 '전체'만 지금 탭으로 보입니다.
        const active = tab.active && !menu.open;
        return (
          <Link
            key={tab.key}
            to={tab.to}
            data-tab={tab.key}
            className={active ? "is-active" : undefined}
            aria-current={active ? "page" : undefined}
            aria-label={tab.badge ? `${tab.label} · 확인할 것 ${tab.badge}건` : undefined}
            onClick={() => {
              if (menu.open) menu.onClose();
              // 지금 탭을 한 번 더 누르면 맨 위로(앱처럼)
              else if (tab.active) window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <TabContent label={tab.label} icon={tab.icon} image={tab.image ?? TAB_IMAGES[tab.key]} active={active} badge={tab.badge} />
          </Link>
        );
      })}
    </nav>
  );
}

/** 휴대폰 위 줄 왼쪽 로고 — 누르면 홈(관리자 운영 홈 · 공급사 대시보드). PC·태블릿에서는 보이지 않습니다. */
export function TopbarHomeLogo({ to, label, onNavigate }: { to: string; label: string; onNavigate?: () => void }) {
  const logo = useBrandLogoSrc();
  return (
    <Link to={to} className="app-topbar-logo" aria-label={label} onClick={onNavigate}>
      <img className="doogo-logo" src={logo} alt="" width="156" height="52" />
    </Link>
  );
}
