"use client";

import { useEffect, useRef, useState } from "react";

/** 두고그룹 패밀리 사이트 (doogogroup.com 푸터와 같은 목록) */
const FAMILY: Array<{ name: string; desc: string; href: string }> = [
  { name: "DOOGO GROUP", desc: "두고그룹", href: "https://www.doogogroup.com/" },
  { name: "DOOGO CLASS", desc: "교육 플랫폼", href: "https://www.doogoclass.com" },
  { name: "DOOGOFOOD", desc: "식품 도매 플랫폼", href: "https://www.doogofood.com" },
  { name: "NORA STAY", desc: "DOOGO SPACE 숙박", href: "https://www.norastay.com/" },
  { name: "DOOGOBIO", desc: "건강식품 B2B·OEM", href: "https://www.doogobio.com/" },
  { name: "DOOGO CONNECT", desc: "소량 OEM 플랫폼", href: "https://www.doogoconnect.com/" },
  { name: "DOOGO AD", desc: "마케팅 플랫폼", href: "https://www.doogoad.com/" },
  { name: "REVIEW HUB", desc: "체험단 마케팅 플랫폼", href: "https://www.reviewhub.co.kr/" },
  { name: "ONEDAYCORE", desc: "캐나다 건강식품", href: "https://www.onedaycore.com/" },
  { name: "MAURINZ", desc: "뉴질랜드 건강식품", href: "https://maurinz.co.kr/" },
  {
    name: "DOOGO MEDIA",
    desc: "YouTube 두고보는 문대표",
    href: "https://www.youtube.com/@%EB%91%90%EA%B3%A0%EB%B3%B4%EB%8A%94%EB%AC%B8%EB%8C%80%ED%91%9C",
  },
  { name: "DOOGO MEDIA", desc: "YouTube 돈맛", href: "https://www.youtube.com/@%EB%8F%88%EB%A7%9B%EC%8A%A4%ED%86%A0%EB%A6%AC" },
];

export default function FamilySite() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    if (list.current) list.current.scrollTop = 0;
    setAtEnd(false);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={`family${open ? " on" : ""}`} ref={box}>
      <div className="family-pop" hidden={!open}>
        <div
          className="family-list"
          id="family-list"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget;
            setAtEnd(el.scrollTop + el.clientHeight >= el.scrollHeight - 4);
          }}
        >
          {FAMILY.map((f) => (
            <a key={f.href} href={f.href} target="_blank" rel="noopener" aria-label={`${f.name} ${f.desc} (새 창)`}>
              <span className="n">{f.name}</span>
              <small>
                {f.desc} <span aria-hidden="true">↗</span>
              </small>
            </a>
          ))}
        </div>
        <span className={`family-fade${atEnd ? " off" : ""}`} aria-hidden="true" />
      </div>
      <button className="family-btn" type="button" aria-expanded={open} aria-controls="family-list" onClick={() => setOpen((v) => !v)}>
        FAMILY SITE
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
    </div>
  );
}
