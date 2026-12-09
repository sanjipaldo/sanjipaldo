import Link from "next/link";

const CHIPS = ["예약 관리", "1:1 문의 답변", "촬영 일정", "포트폴리오", "사이트 설정"];

export type AuthIcon = "shield" | "key" | "mail";

function Icon({ name }: { name: AuthIcon }) {
  const p = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (name === "key")
    return (
      <svg {...p}>
        <circle cx="8" cy="15" r="4" />
        <path d="M10.8 12.2 20 3M16 7l3 3M14 9l2 2" />
      </svg>
    );
  if (name === "mail")
    return (
      <svg {...p}>
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
      </svg>
    );
  return (
    <svg {...p}>
      <path d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6l7-3z" />
      <path d="M9.2 12.2l2 2 3.8-4" />
    </svg>
  );
}

/** 관리자 로그인·비밀번호 찾기·재설정 공통 화면 (왼쪽 사진, 오른쪽 카드) */
export default function AuthShell({ icon = "shield", title, desc, children }: { icon?: AuthIcon; title: string; desc?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="lg">
      <Link href="/" className="lg-back">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 18l-6-6 6-6" />
        </svg>
        사이트로
      </Link>
      <section className="lg-hero">
        <img className="bg" src="/brand/admin-hero.webp" alt="" aria-hidden="true" />
        <div className="shade" aria-hidden="true" />
        <header className="lg-top">
          <Link href="/" className="logo" aria-label="DOOGO MEDIA 홈">
            <img src="/brand/logo-white.webp" alt="DOOGO MEDIA" />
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
            <Icon name={icon} />
          </div>
          <h2>{title}</h2>
          {desc && <p className="d">{desc}</p>}
          {children}
        </div>
        <p className="lg-foot">© {new Date().getFullYear()} DOOGO MEDIA · 관리자 전용 페이지</p>
      </main>
    </div>
  );
}
