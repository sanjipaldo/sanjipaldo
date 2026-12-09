"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { NavCounts } from "./AdminNav";

type IconName = "menu" | "home" | "booking" | "inquiry" | "schedule" | "portfolio" | "settings" | "site" | "shield" | "user";

function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  const p = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (name) {
    case "menu":
      return (
        <svg {...p}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
        </svg>
      );
    case "home":
      return (
        <svg {...p}>
          <path d="M3.5 10.5 12 3.8l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.2v-6h-5.6v6H5A1.5 1.5 0 0 1 3.5 19z" />
        </svg>
      );
    case "booking":
      return (
        <svg {...p}>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 9.5h17M8 3v4M16 3v4" />
          <path d="m9 14.6 2 2 4-4" />
        </svg>
      );
    case "inquiry":
      return (
        <svg {...p}>
          <path d="M20.5 11.6c0 4.3-3.8 7.7-8.5 7.7-1.2 0-2.3-.2-3.3-.6L3.5 20.5l1.4-4.1c-.9-1.4-1.4-3-1.4-4.8C3.5 7.3 7.3 3.9 12 3.9s8.5 3.4 8.5 7.7z" />
          <path d="M8.5 11.6h.01M12 11.6h.01M15.5 11.6h.01" strokeWidth="2.6" />
        </svg>
      );
    case "schedule":
      return (
        <svg {...p}>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 9.5h17M8 3v4M16 3v4M7.5 13.5h2M11 13.5h2M14.5 13.5h2M7.5 17h2M11 17h2" />
        </svg>
      );
    case "portfolio":
      return (
        <svg {...p}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
          <circle cx="9" cy="10" r="1.8" />
          <path d="m20.5 15.5-4.5-4.5-8.5 8.5" />
        </svg>
      );
    case "settings":
      return (
        <svg {...p}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
        </svg>
      );
    case "site":
      return (
        <svg {...p}>
          <path d="M14 4h6v6M20 4l-8.5 8.5" />
          <path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
        </svg>
      );
    case "user":
      return (
        <svg {...p}>
          <circle cx="12" cy="8.5" r="4" />
          <path d="M4.5 20.5c.9-3.6 3.9-6 7.5-6s6.6 2.4 7.5 6" />
        </svg>
      );
    case "shield":
      return (
        <svg {...p}>
          <path d="M12 3 4.5 6v5.5c0 4.4 3.1 8.2 7.5 9.5 4.4-1.3 7.5-5.1 7.5-9.5V6z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
  }
}

const GROUPS: Array<{ title: string; items: Array<{ href: string; label: string; icon: IconName; exact?: boolean; count?: keyof NavCounts }> }> = [
  {
    title: "운영",
    items: [
      { href: "/admin", label: "홈", icon: "home", exact: true },
      { href: "/admin/bookings", label: "예약 관리", icon: "booking", count: "bookings" },
      { href: "/admin/inquiries", label: "문의 관리", icon: "inquiry", count: "inquiries" },
      { href: "/admin/schedule", label: "촬영 일정", icon: "schedule" },
    ],
  },
  {
    title: "사이트 · 계정",
    items: [
      { href: "/admin/portfolio", label: "포트폴리오", icon: "portfolio" },
      { href: "/admin/settings", label: "사이트 설정", icon: "settings" },
      { href: "/admin/account", label: "내 계정 · 비밀번호", icon: "user" },
    ],
  },
];

const TABS: Array<{ href: string; label: string; icon: IconName; exact?: boolean; count?: keyof NavCounts }> = [
  { href: "/admin/bookings", label: "예약", icon: "booking", count: "bookings" },
  { href: "/admin", label: "홈", icon: "home", exact: true },
  { href: "/admin/inquiries", label: "문의", icon: "inquiry", count: "inquiries" },
  { href: "/admin/schedule", label: "일정", icon: "schedule" },
];

/** 모바일 관리자: 위 로고 줄 + 앱처럼 화면 아래 고정 메뉴 + 왼쪽에서 열리는 전체 메뉴 */
export default function AdminMobileNav({ counts, username, logout }: { counts: NavCounts; username: string; logout: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const isOn = (href: string, exact?: boolean) => (exact ? path === href : path === href || path.startsWith(`${href}/`));

  // 페이지를 옮기면 메뉴 닫기
  useEffect(() => setOpen(false), [path]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const badge = (n: number) =>
    n > 0 ? (
      <span className="am-cnt" aria-label={`새 항목 ${n}건`}>
        {n > 99 ? "99+" : n}
      </span>
    ) : null;

  return (
    <>
      <header className="am-top">
        <Link href="/admin" className="logo" aria-label="관리자 홈">
          <img src="/brand/logo-white.webp" alt="DOOGO MEDIA" />
        </Link>
        <span className="tag">ADMIN</span>
        <a href="/" target="_blank" rel="noreferrer" className="site">
          사이트 열기
          <Icon name="site" size={15} />
        </a>
      </header>

      <div className={`am-drawer${open ? " on" : ""}`} aria-hidden={!open}>
        <button type="button" className="am-dim" aria-label="메뉴 닫기" tabIndex={-1} onClick={() => setOpen(false)} />
        <aside id="am-menu" className="am-panel" role="dialog" aria-modal="true" aria-label="관리자 전체 메뉴" inert={!open}>
          <div className="am-who">
            <span className="ico">
              <Icon name="shield" size={22} />
            </span>
            <Link href="/admin/account" className="t" onClick={() => setOpen(false)}>
              <small>MASTER · 내 계정</small>
              <b>{username} 님</b>
            </Link>
            <button type="button" className="x" aria-label="메뉴 닫기" onClick={() => setOpen(false)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <nav className="am-list" aria-label="관리자 메뉴">
            {GROUPS.map((g) => (
              <div key={g.title} className="am-group">
                <p className="gt">{g.title}</p>
                {g.items.map((it) => {
                  const on = isOn(it.href, it.exact);
                  return (
                    <Link key={it.href} href={it.href} className={on ? "on" : ""} aria-current={on ? "page" : undefined} onClick={() => setOpen(false)}>
                      <Icon name={it.icon} size={21} />
                      <span className="l">{it.label}</span>
                      {it.count ? badge(counts[it.count]) : null}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
          <div className="am-foot">
            <a href="/" target="_blank" rel="noreferrer">
              <Icon name="site" size={18} />
              공개 사이트
            </a>
            {logout}
          </div>
        </aside>
      </div>

      <nav className="am-tab" aria-label="관리자 하단 메뉴">
        <button type="button" className={open ? "on" : ""} aria-expanded={open} aria-controls="am-menu" onClick={() => setOpen((v) => !v)}>
          <span className="i">
            <Icon name="menu" />
          </span>
          <span className="l">메뉴</span>
        </button>
        {TABS.map((t) => {
          const on = !open && isOn(t.href, t.exact);
          return (
            <Link key={t.href} href={t.href} className={on ? "on" : ""} aria-current={isOn(t.href, t.exact) ? "page" : undefined} onClick={() => setOpen(false)}>
              <span className="i">
                <Icon name={t.icon} />
                {t.count ? badge(counts[t.count]) : null}
              </span>
              <span className="l">{t.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
