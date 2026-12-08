import Link from "next/link";
import type { SiteSettings } from "@/lib/settings-shared";
import { ContactButton } from "./SiteUI";
import FamilySite from "./FamilySite";

const BIZ_LINKS = [
  { href: "/production", label: "PRODUCTION", ko: "사진·영상 제작" },
  { href: "/owned-media", label: "OWNED MEDIA", ko: "온드미디어·광고" },
  { href: "/brand-creative", label: "BRAND CREATIVE", ko: "브랜딩·웹 구축" },
  { href: "/live-studio", label: "LIVE STUDIO", ko: "스튜디오·라이브" },
  { href: "/da-hae-jwo", label: "SPECIAL PROJECT", ko: "다해줘! 자사몰!" },
];

const MENU_LINKS = [
  { href: "/portfolio/film", label: "영상 포트폴리오" },
  { href: "/portfolio/photo", label: "사진 포트폴리오" },
  { href: "/schedule", label: "촬영 일정" },
  { href: "/price", label: "견적표" },
  { href: "/#faq", label: "자주 묻는 질문" },
];

export default function Footer({ s }: { s: SiteSettings }) {
  const line1 = [
    s.company_name && `상호명 ${s.company_name}`,
    s.ceo && `대표 ${s.ceo}`,
    s.biz_no && `사업자등록번호 ${s.biz_no}`,
  ].filter(Boolean);
  return (
    <footer className="ftr">
      <div className="wrap">
        <div className="ftr-top">
          <div className="ftr-brand">
            <img className="ftr-logo" src="/brand/logo-white.webp" alt="DOOGO MEDIA" width={92} height={36} />
            <p className="tag">
              브랜드의 시작부터 성장까지.
              <br />
              종합 크리에이티브 미디어 기업, 두고미디어.
            </p>
            <div className="sns">
              {s.instagram_url && (
                <a href={s.instagram_url} target="_blank" rel="noopener">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="5" />
                    <circle cx="12" cy="12" r="4" />
                    <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
                  </svg>
                  Instagram
                </a>
              )}
              {s.youtube_url && (
                <a href={s.youtube_url} target="_blank" rel="noopener">
                  <svg width="19" height="13" viewBox="0 0 24 17" aria-hidden="true">
                    <rect width="24" height="17" rx="4" fill="#ff0033" />
                    <path d="M9.5 4.5v8l7-4z" fill="#fff" />
                  </svg>
                  YouTube
                </a>
              )}
              {s.map_url && (
                <a href={s.map_url} target="_blank" rel="noopener">
                  <svg width="15" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
                    <circle cx="12" cy="10" r="2.6" />
                  </svg>
                  위치보기
                </a>
              )}
            </div>
          </div>

          <nav className="ftr-col" aria-label="사업 소개">
            <h3>BUSINESS</h3>
            {BIZ_LINKS.map((l) => (
              <Link key={l.href} href={l.href}>
                {l.label} <small>{l.ko}</small>
              </Link>
            ))}
          </nav>

          <nav className="ftr-col" aria-label="바로가기">
            <h3>QUICK LINKS</h3>
            {MENU_LINKS.map((l) => (
              <Link key={l.href} href={l.href}>
                {l.label}
              </Link>
            ))}
          </nav>

          <div className="ftr-col ftr-contact">
            <h3>CONTACT</h3>
            <p>새로운 프로젝트를 함께 시작하세요.</p>
            <ContactButton className="btn btn-primary btn-sm">프로젝트 상담하기 →</ContactButton>
            <FamilySite />
          </div>
        </div>

        <div className="ftr-bottom">
          <nav className="links" aria-label="바닥글 메뉴">
            <Link href="/privacy" className="strong">
              개인정보처리방침
            </Link>
            <ContactButton className="">1:1 문의하기</ContactButton>
            <Link href="/admin/login" rel="nofollow">
              관리자 로그인
            </Link>
          </nav>
          <div className="co">
            {line1.length > 0 && <p>{line1.join(" · ")}</p>}
            {(s.address || s.contact_phone) && (
              <p>{[s.address && `주소 ${s.address}`, s.contact_phone && `전화 ${s.contact_phone}`].filter(Boolean).join(" · ")}</p>
            )}
            {s.contact_email && (
              <p>
                이메일 <a href={`mailto:${s.contact_email}`}>{s.contact_email}</a>
              </p>
            )}
          </div>
          <div className="copyrow">
            <p className="copy">© {new Date().getFullYear()} {s.company_name_en || "DOOGO MEDIA"}. All rights reserved.</p>
            <a href="#top" className="top">
              BACK TO TOP ↑
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
