import Link from "next/link";
import type { SiteSettings } from "@/lib/settings-shared";
import { ContactButton } from "./SiteUI";

export default function Footer({ s }: { s: SiteSettings }) {
  const line1 = [
    s.company_name && `상호명 ${s.company_name}`,
    s.ceo && `대표 ${s.ceo}`,
    s.biz_no && `사업자등록번호 ${s.biz_no}`,
  ].filter(Boolean);
  const line2 = [s.address, s.contact_phone, s.contact_email].filter(Boolean);
  return (
    <footer className="ftr">
      <div className="wrap">
        <div className="co">
          <img src="/brand/logo.webp" alt="DOOGO MEDIA" width={72} height={28} style={{ height: 28, width: "auto", marginBottom: 12 }} />
          <div>{line1.join(" · ")}</div>
          {line2.length > 0 && <div>{line2.join(" · ")}</div>}
          <div>© {new Date().getFullYear()} {s.company_name_en || "DOOGO MEDIA"}. All rights reserved.</div>
        </div>
        <div className="sns">
          {s.instagram_url && (
            <a href={s.instagram_url} target="_blank" rel="noopener">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
              </svg>
              Instagram
            </a>
          )}
          {s.youtube_url && (
            <a href={s.youtube_url} target="_blank" rel="noopener">
              <svg width="20" height="14" viewBox="0 0 24 17" aria-hidden="true">
                <rect width="24" height="17" rx="4" fill="#ff0000" />
                <path d="M9.5 4.5v8l7-4z" fill="#fff" />
              </svg>
              YouTube
            </a>
          )}
          {s.map_url && (
            <a href={s.map_url} target="_blank" rel="noopener">
              <svg width="16" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
                <circle cx="12" cy="10" r="2.6" />
              </svg>
              위치보기
            </a>
          )}
        </div>
        <div className="links">
          <Link href="/privacy">개인정보처리방침</Link>
          <ContactButton className="">1:1 문의하기</ContactButton>
          <Link href="/admin/login" rel="nofollow">관리자</Link>
        </div>
      </div>
    </footer>
  );
}
