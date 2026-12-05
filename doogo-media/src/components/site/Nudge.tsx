"use client";

import { useEffect, useRef, useState } from "react";
import { useSiteUI } from "./SiteUI";

const SNOOZE_MS = 3 * 24 * 3600 * 1000;

/** 하단 '견적표 메일로 받기' 안내 — 스크롤 절반 / 40초 / 이탈 시도 때 한 번만 */
export default function Nudge({ blocked }: { blocked: boolean }) {
  const { openQuote } = useSiteUI();
  const [show, setShow] = useState(false);
  const [on, setOn] = useState(false);
  const shown = useRef(false);
  const start = useRef(Date.now());
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  useEffect(() => {
    if (location.pathname.startsWith("/price")) return;
    const isBlocked = () => {
      try {
        const d = Number(localStorage.getItem("dm_nudge") || 0);
        const q = Number(localStorage.getItem("dm_quoted") || 0);
        if (Date.now() - d < SNOOZE_MS || Date.now() - q < SNOOZE_MS) return true;
        if (sessionStorage.getItem("dm_nudge_s")) return true;
      } catch {}
      return false;
    };
    const trigger = () => {
      if (shown.current || blockedRef.current || isBlocked()) return;
      shown.current = true;
      try {
        sessionStorage.setItem("dm_nudge_s", "1");
      } catch {}
      setShow(true);
      requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)));
    };
    const onScroll = () => {
      const h = document.documentElement.scrollHeight - innerHeight;
      if (h > 0 && scrollY / h > 0.5 && Date.now() - start.current > 8000) trigger();
    };
    const onOut = (e: MouseEvent) => {
      if (!e.relatedTarget && e.clientY <= 0 && innerWidth > 640 && Date.now() - start.current > 8000) trigger();
    };
    const t = setTimeout(trigger, 40000);
    addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("mouseout", onOut);
    return () => {
      clearTimeout(t);
      removeEventListener("scroll", onScroll);
      document.removeEventListener("mouseout", onOut);
    };
  }, []);

  function hide(remember: boolean) {
    setOn(false);
    setTimeout(() => setShow(false), 250);
    if (remember)
      try {
        localStorage.setItem("dm_nudge", String(Date.now()));
      } catch {}
  }

  if (!show || blocked) return null;
  return (
    <div className={`nudge${on ? " on" : ""}`} aria-label="견적표 받기 안내" role="dialog">
      <button type="button" className="nx" aria-label="안내 닫기" onClick={() => hide(true)}>
        ×
      </button>
      <p className="nt">견적표·단가표, 메일로 바로 받아보세요</p>
      <p className="ns">이메일만 남기면 끝 · 영업 전화 없음</p>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          hide(true);
          openQuote({ mode: "guide", from: "nudge" });
        }}
      >
        견적표 받기 →
      </button>
    </div>
  );
}
