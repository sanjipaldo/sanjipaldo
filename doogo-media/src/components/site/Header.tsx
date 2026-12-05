"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useSiteUI } from "./SiteUI";

const NAV = [
  { href: "/portfolio/film", label: "영상" },
  { href: "/portfolio/photo", label: "사진" },
  { href: "/schedule", label: "촬영 일정" },
  { href: "/#services", label: "서비스" },
  { href: "/price", label: "견적표" },
  { href: "/#process", label: "진행 방식" },
  { href: "/#faq", label: "자주 묻는 질문" },
];

export default function Header() {
  const { openQuote, openContact } = useSiteUI();
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
  }, [open]);

  return (
    <>
      <header className="hdr">
        <div className="wrap">
          <Link href="/" className="logo" aria-label="DOOGO MEDIA 홈">
            <img className="sym" src="/brand/symbol-color.webp" alt="" width={56} height={28} />
            <img className="wm" src="/brand/wordmark-black.webp" alt="DOOGO MEDIA" width={140} height={15} />
          </Link>
          <nav className="gnb" aria-label="주 메뉴">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href}>
                {n.label}
              </Link>
            ))}
          </nav>
          <span className="spacer" />
          <button type="button" className="contact-link textlink" style={{ textDecoration: "none" }} onClick={() => openContact()}>
            1:1 문의
          </button>
          <button type="button" className="btn btn-primary cta" onClick={() => openQuote()}>
            견적 받기
          </button>
          <button type="button" className="menu-btn" aria-label={open ? "메뉴 닫기" : "메뉴 열기"} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </header>
      {open && (
        <nav className="mnav" aria-label="모바일 메뉴">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)}>
              {n.label}
            </Link>
          ))}
          <button
            type="button"
            className="mlink"
            onClick={() => {
              setOpen(false);
              openContact();
            }}
          >
            1:1 문의
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setOpen(false);
              openQuote();
            }}
          >
            1분 견적 받기
          </button>
        </nav>
      )}
    </>
  );
}
