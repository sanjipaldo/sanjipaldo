"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useSiteUI } from "./SiteUI";
import { SPECIAL_PATH } from "@/lib/special";

/** 4대 사업부 랜딩페이지 (사업 소개 메뉴에 펼쳐져요) */
const BIZ = [
  { href: "/production", en: "PRODUCTION", ko: "사진·영상 제작" },
  { href: "/owned-media", en: "OWNED MEDIA", ko: "온드미디어·광고" },
  { href: "/brand-creative", en: "BRAND CREATIVE", ko: "브랜딩·웹 구축" },
  { href: "/live-studio", en: "LIVE STUDIO", ko: "스튜디오·라이브" },
];

/** 4대 사업은 '사업 소개' 아래에만 두고, 주 메뉴에는 겹치지 않게 해요 */
const NAV = [
  { href: "/#portfolio", label: "포트폴리오" },
  { href: "/schedule", label: "촬영 일정" },
  { href: "/price", label: "견적표" },
  { href: "/#process", label: "진행 방식" },
  { href: "/#faq", label: "FAQ" },
];

/** 휴대폰 메뉴는 영상·사진 포트폴리오를 나눠서 보여줘요 */
const MNAV = [
  { href: "/portfolio/film", label: "영상 포트폴리오" },
  { href: "/portfolio/photo", label: "사진 포트폴리오" },
  { href: "/schedule", label: "촬영 일정" },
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
    document.body.classList.toggle("mnav-open", open);
  }, [open]);

  return (
    <>
      <header className="hdr" id="top">
        <div className="wrap">
          <Link href="/" className="logo" aria-label="DOOGO MEDIA 홈">
            <img src="/brand/logo.webp" alt="DOOGO MEDIA" width={87} height={34} />
          </Link>
          <nav className="gnb" aria-label="주 메뉴">
            <div className="gnb-dd">
              <Link href="/#business" className={BIZ.some((b) => b.href === pathname) || pathname === SPECIAL_PATH ? "on" : ""}>
                사업 소개
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </Link>
              <div className="gnb-pop">
                {BIZ.map((b) => (
                  <Link key={b.href} href={b.href} className={pathname === b.href ? "on" : ""}>
                    <span>{b.ko}</span>
                    <small>{b.en}</small>
                  </Link>
                ))}
                <Link href={SPECIAL_PATH} className={`sp-pop${pathname === SPECIAL_PATH ? " on" : ""}`}>
                  <span>다해줘! 자사몰!</span>
                  <small>SPECIAL PROJECT</small>
                </Link>
              </div>
            </div>
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className={pathname === n.href ? "on" : ""}>
                {n.label}
              </Link>
            ))}
          </nav>
          <span className="spacer" />
          <button type="button" className="contact-link textlink" style={{ textDecoration: "none" }} onClick={() => openContact()}>
            프로젝트 문의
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
          <p className="mgrp">사업 소개</p>
          <div className="mbiz">
            {BIZ.map((b) => (
              <Link key={b.href} href={b.href} className={pathname === b.href ? "on" : ""} onClick={() => setOpen(false)}>
                <span>{b.ko}</span>
                <small>{b.en}</small>
              </Link>
            ))}
            <Link href={SPECIAL_PATH} className={`sp-m${pathname === SPECIAL_PATH ? " on" : ""}`} onClick={() => setOpen(false)}>
              <span>다해줘! 자사몰!</span>
              <small>SPECIAL PROJECT · 사연 신청</small>
            </Link>
          </div>
          {MNAV.map((n) => (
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
            프로젝트·1:1 문의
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
