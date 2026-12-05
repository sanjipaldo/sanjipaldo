import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { one } from "@/lib/db";
import AdminNav from "@/components/admin/AdminNav";
import { logoutAction } from "../actions";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const session = await requireAdmin();
  const b = await one<{ n: number }>("SELECT COUNT(*) AS n FROM bookings WHERE status = 'requested'");
  const q = await one<{ n: number }>("SELECT COUNT(*) AS n FROM inquiries WHERE status = 'new'");
  const counts = { bookings: b?.n || 0, inquiries: q?.n || 0 };
  return (
    <div className="ad">
      <aside className="ad-side">
        <Link href="/admin" className="ad-logo">
          <img src="/brand/symbol-white.webp" alt="" />
          <img src="/brand/wordmark-white.webp" alt="DOOGO MEDIA" style={{ height: 13 }} />
        </Link>
        <nav className="ad-nav" aria-label="관리자 메뉴">
          <AdminNav counts={counts} variant="side" />
        </nav>
        <div className="grow" />
        <a href="/" target="_blank" rel="noreferrer" className="site">
          사이트 열기 ↗
        </a>
        <div className="who">
          <b>{session.username}</b> 님 로그인 중
          <form action={logoutAction}>
            <button type="submit" className="lo">
              로그아웃
            </button>
          </form>
        </div>
      </aside>
      <div className="ad-top">
        <img src="/brand/symbol-white.webp" alt="DOOGO MEDIA" />
        <AdminNav counts={counts} variant="top" />
        <form action={logoutAction}>
          <button type="submit">로그아웃</button>
        </form>
      </div>
      <main className="ad-main">{children}</main>
    </div>
  );
}
