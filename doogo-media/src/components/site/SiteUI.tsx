"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import QuoteModal from "./QuoteModal";
import ContactModal from "./ContactModal";
import Nudge from "./Nudge";

export type RefWork = { title: string; thumb?: string; kind?: "film" | "photo" };
export type QuoteOpen = { services?: string[]; ref?: RefWork | null; mode?: "quote" | "guide"; from?: string };

/** 카카오톡 채널 상담 */
export const KAKAO_CHANNEL = "https://pf.kakao.com/_RujxmX";

/** 랜딩페이지처럼 화면마다 휴대폰 하단 버튼을 바꾸고 싶을 때 */
export type PageCta = { label: string; onClick: () => void } | null;

type Ctx = {
  openQuote: (o?: QuoteOpen) => void;
  openContact: (prefill?: { message?: string; category?: string }) => void;
  quoteOpen: boolean;
  setPageCta: (c: PageCta) => void;
};

const SiteCtx = createContext<Ctx | null>(null);

export function useSiteUI(): Ctx {
  const c = useContext(SiteCtx);
  if (!c) throw new Error("SiteUI provider missing");
  return c;
}

export default function SiteUI({ children }: { children: React.ReactNode }) {
  const [quote, setQuote] = useState<(QuoteOpen & { key: number }) | null>(null);
  const [contact, setContact] = useState<{ message?: string; category?: string; key: number } | null>(null);
  const [pageCta, setPageCta] = useState<PageCta>(null);

  const openQuote = useCallback((o: QuoteOpen = {}) => {
    setContact(null);
    setQuote({ ...o, key: Date.now() });
  }, []);
  const openContact = useCallback((prefill: { message?: string; category?: string } = {}) => {
    setQuote(null);
    setContact({ ...prefill, key: Date.now() });
  }, []);

  const value = useMemo(() => ({ openQuote, openContact, quoteOpen: Boolean(quote || contact), setPageCta }), [openQuote, openContact, quote, contact]);

  return (
    <SiteCtx.Provider value={value}>
      {children}
      {quote && <QuoteModal key={quote.key} init={quote} onClose={() => setQuote(null)} />}
      {contact && <ContactModal key={contact.key} init={contact} onClose={() => setContact(null)} />}
      <Nudge blocked={Boolean(quote || contact || pageCta)} />
      {/* 퀵메뉴: 1:1 문의 위에 카카오톡 채널 상담 */}
      <a className="fab-talk" href={KAKAO_CHANNEL} target="_blank" rel="noopener noreferrer" aria-label="카카오톡으로 상담하기 (새 창)">
        <span className="ic" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24">
            <path fill="#191919" d="M12 3.6c-5.06 0-9.15 3.23-9.15 7.21 0 2.56 1.7 4.81 4.25 6.09l-.9 3.3c-.08.29.25.52.5.35l3.95-2.62c.44.05.89.08 1.35.08 5.06 0 9.15-3.23 9.15-7.2S17.06 3.6 12 3.6z" />
          </svg>
        </span>
        <span className="txt">톡상담</span>
      </a>
      <button type="button" className="fab" onClick={() => openContact()} aria-label="1:1 문의하기">
        <span className="dot" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
          </svg>
        </span>
        <span className="txt">1:1 문의</span>
      </button>
      <div className="mbar">
        <button type="button" className="chat" onClick={() => openContact()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z" />
          </svg>
          1:1 문의
        </button>
        <button type="button" className="go" onClick={() => (pageCta ? pageCta.onClick() : openQuote({ from: "mbar" }))}>
          {pageCta ? pageCta.label : "1분 견적 받기"}
        </button>
      </div>
    </SiteCtx.Provider>
  );
}

/** 어디서든 견적 모달을 여는 버튼 */
export function QuoteButton({
  children,
  className = "btn btn-primary",
  services,
  mode,
  from,
}: {
  children: React.ReactNode;
  className?: string;
  services?: string[];
  mode?: "quote" | "guide";
  from?: string;
}) {
  const { openQuote } = useSiteUI();
  return (
    <button type="button" className={className} onClick={() => openQuote({ services, mode, from })}>
      {children}
    </button>
  );
}

export function ContactButton({ children, className = "btn btn-ghost" }: { children: React.ReactNode; className?: string }) {
  const { openContact } = useSiteUI();
  return (
    <button type="button" className={className} onClick={() => openContact()}>
      {children}
    </button>
  );
}
