"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import QuoteModal from "./QuoteModal";
import ContactModal from "./ContactModal";
import Nudge from "./Nudge";

export type RefWork = { title: string; thumb?: string; kind?: "film" | "photo" };
export type QuoteOpen = { services?: string[]; ref?: RefWork | null; mode?: "quote" | "guide"; from?: string };

type Ctx = {
  openQuote: (o?: QuoteOpen) => void;
  openContact: (prefill?: { message?: string; category?: string }) => void;
  quoteOpen: boolean;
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

  const openQuote = useCallback((o: QuoteOpen = {}) => {
    setContact(null);
    setQuote({ ...o, key: Date.now() });
  }, []);
  const openContact = useCallback((prefill: { message?: string; category?: string } = {}) => {
    setQuote(null);
    setContact({ ...prefill, key: Date.now() });
  }, []);

  const value = useMemo(() => ({ openQuote, openContact, quoteOpen: Boolean(quote || contact) }), [openQuote, openContact, quote, contact]);

  return (
    <SiteCtx.Provider value={value}>
      {children}
      {quote && <QuoteModal key={quote.key} init={quote} onClose={() => setQuote(null)} />}
      {contact && <ContactModal key={contact.key} init={contact} onClose={() => setContact(null)} />}
      <Nudge blocked={Boolean(quote || contact)} />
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
        <button type="button" className="go" onClick={() => openQuote({ from: "mbar" })}>
          1분 견적 받기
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
