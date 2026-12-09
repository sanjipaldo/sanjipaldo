import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { one } from "@/lib/db";
import AdminNav from "@/components/admin/AdminNav";
import AdminMobileNav from "@/components/admin/AdminMobileNav";
import { logoutAction } from "../actions";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const session = await requireAdmin();
  const b = await one<{ n: number }>("SELECT COUNT(*) AS n FROM bookings WHERE status = 'requested'");
  const q = await one<{ n: number }>("SELECT COUNT(*) AS n FROM inquiries WHERE status = 'new'");
  const counts = { bookings: b?.n || 0, inquiries: q?.n || 0 };
  const display = session.name || session.username;
  return (
    <div className="ad">
      <aside className="ad-side">
        <Link href="/admin" className="ad-logo">
          <img src="/brand/logo-white.webp" alt="DOOGO MEDIA" />
        </Link>
        <nav className="ad-nav" aria-label="관리자 메뉴">
          <AdminNav counts={counts} variant="side" />
        </nav>
        <div className="grow" />
        <a href="/" target="_blank" rel="noreferrer" className="site">
          사이트 열기 ↗
        </a>
        <div className="who">
          <Link href="/admin/account" className="me" title="내 계정 관리">
            <span className="av" aria-hidden="true">
              {display.slice(0, 1).toUpperCase()}
            </span>
            <span className="t">
              <b>{display} 님</b>
              <small>MASTER · 내 계정</small>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </Link>
          <form action={logoutAction}>
            <button type="submit" className="lo">
              로그아웃
            </button>
          </form>
        </div>
      </aside>
      <AdminMobileNav
        counts={counts}
        username={display}
        logout={
          <form action={logoutAction}>
            <button type="submit">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H9M15.5 16.5 20 12l-4.5-4.5M20 12H9" />
              </svg>
              로그아웃
            </button>
          </form>
        }
      />
      <main className="ad-main">{children}</main>
    </div>
  );
}
