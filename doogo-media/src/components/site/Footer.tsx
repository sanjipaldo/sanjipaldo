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
          <img src="/brand/wordmark-black.webp" alt="DOOGO MEDIA" width={150} height={16} style={{ height: 16, width: "auto", marginBottom: 10 }} />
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
        </div>
        <div className="links">
          <Link href="/privacy">개인정보처리방침</Link>
          <ContactButton className="">1:1 문의하기</ContactButton>
        </div>
      </div>
    </footer>
  );
}
