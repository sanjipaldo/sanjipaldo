import Link from "next/link";
import { redirect } from "next/navigation";
import { adminConfig, getSession } from "@/lib/auth";
import LoginForm from "./LoginForm";

export const metadata = { title: "로그인" };

const CHIPS = ["예약 관리", "1:1 문의 답변", "촬영 일정", "포트폴리오", "사이트 설정"];

export default async function LoginPage() {
  if (await getSession()) redirect("/admin");
  const cfg = adminConfig();
  return (
    <div className="lg">
      <section className="lg-hero">
        <img className="bg" src="/brand/admin-hero.webp" alt="" aria-hidden="true" />
        <div className="shade" aria-hidden="true" />
        <header className="lg-top">
          <Link href="/" className="logo" aria-label="DOOGO MEDIA 홈">
            <img src="/brand/logo-white.webp" alt="DOOGO MEDIA" />
          </Link>
          <Link href="/" className="pill">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
            사이트로
          </Link>
        </header>
        <div className="copy">
          <p className="eyebrow">
            <span className="dot" aria-hidden="true" />
            ADMIN CONSOLE
          </p>
          <h1>
            예약과 문의를
            <br />
            <mark>한 곳에서</mark> 관리하세요.
          </h1>
          <ul className="chips" aria-label="관리할 수 있는 항목">
            {CHIPS.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      </section>

      <main className="lg-side">
        <div className="lg-card">
          <div className="ico" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6l7-3z" />
              <path d="M9.2 12.2l2 2 3.8-4" />
            </svg>
          </div>
          <h2>관리자 로그인</h2>
          <p className="d">관리자 계정으로 로그인해 주세요.</p>
          {!cfg.configured ? (
            <div className="ad-alert red" style={{ marginBottom: 0 }}>
              관리자 계정이 설정되지 않았어요. 서버 환경 변수 <code>ADMIN_USERNAME</code>, <code>ADMIN_PASSWORD</code>,{" "}
              <code>AUTH_SECRET</code>을 넣은 뒤 다시 배포해 주세요.
            </div>
          ) : (
            <LoginForm />
          )}
          {cfg.usingDevDefault && (
            <p className="note">
              개발용 기본 계정: <code>admin</code> / <code>admin</code>
              <br />
              배포 환경에서는 이 안내가 보이지 않아요.
            </p>
          )}
        </div>
        <p className="lg-foot">© {new Date().getFullYear()} DOOGO MEDIA · 관리자 전용 페이지</p>
      </main>
    </div>
  );
}
