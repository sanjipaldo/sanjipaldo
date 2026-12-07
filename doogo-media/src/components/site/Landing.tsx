"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSiteUI } from "./SiteUI";
import { Arrow, Icon, type IconName } from "./Biz";
import { BUDGETS, TIMELINES } from "@/lib/business";

/* ───────── 랜딩 공통 상태: 서비스·패키지를 고르면 아래 상담 신청서에 자동 체크 ───────── */
type LandingInfo = { slug: string; en: string; ko: string; category: string; services: string[]; packages: string[]; cta: string };

type Ctx = {
  biz: LandingInfo;
  picked: string[];
  pkg: string;
  toggle: (svc: string) => void;
  setPkg: (p: string) => void;
  /** 항목을 체크하고 상담 신청서로 이동 */
  go: (o?: { service?: string; pkg?: string }) => void;
  flash: string;
};

const LandingCtx = createContext<Ctx | null>(null);
function useLanding() {
  const c = useContext(LandingCtx);
  if (!c) throw new Error("LandingProvider missing");
  return c;
}

export function LandingProvider({ biz, children }: { biz: LandingInfo; children: React.ReactNode }) {
  const { setPageCta } = useSiteUI();
  const [picked, setPicked] = useState<string[]>([]);
  const [pkg, setPkg] = useState("");
  const [flash, setFlash] = useState("");

  const scrollToForm = useCallback(() => {
    document.getElementById("apply")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const go = useCallback(
    (o: { service?: string; pkg?: string } = {}) => {
      if (o.service) setPicked((p) => (p.includes(o.service!) ? p : [...p, o.service!]));
      if (o.pkg) setPkg(o.pkg);
      const f = o.service || o.pkg || "";
      setFlash(f);
      if (f) window.setTimeout(() => setFlash(""), 1800);
      scrollToForm();
    },
    [scrollToForm],
  );

  // 휴대폰 하단 버튼: '1분 견적' 대신 이 사업의 상담 신청으로
  useEffect(() => {
    setPageCta({ label: "상담 신청하기", onClick: () => scrollToForm() });
    return () => setPageCta(null);
  }, [setPageCta, scrollToForm]);

  const toggle = useCallback((svc: string) => setPicked((p) => (p.includes(svc) ? p.filter((x) => x !== svc) : [...p, svc])), []);
  const value = useMemo(() => ({ biz, picked, pkg, toggle, setPkg, go, flash }), [biz, picked, pkg, toggle, go, flash]);
  return <LandingCtx.Provider value={value}>{children}</LandingCtx.Provider>;
}

/** 상담 신청서로 이동하는 버튼 (서비스·패키지를 넘기면 자동 체크) */
export function ApplyButton({ children, className = "btn btn-primary", service, pkg }: { children: React.ReactNode; className?: string; service?: string; pkg?: string }) {
  const { go } = useLanding();
  return (
    <button type="button" className={className} onClick={() => go({ service, pkg })}>
      {children}
    </button>
  );
}

/* ───────── 상단 고정 탭 (지금 보고 있는 섹션 표시) ───────── */
const TABS = [
  ["services", "서비스"],
  ["works", "실제 사례"],
  ["process", "진행 방식"],
  ["packages", "패키지"],
  ["faq", "FAQ"],
] as const;

export function LpTabs({ worksLabel }: { worksLabel: string }) {
  const [on, setOn] = useState("");
  useEffect(() => {
    const els = [...TABS.map(([id]) => id), "apply"].map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (es) => {
        const vis = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (vis) setOn(vis.target.id);
      },
      { rootMargin: "-130px 0px -55% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <nav className="lp-tabs" aria-label="페이지 안 메뉴">
      <div className="wrap">
        <div className="in">
          {TABS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className={on === id ? "on" : ""}>
              {id === "works" ? worksLabel : label}
            </a>
          ))}
        </div>
        <a href="#apply" className={`ap${on === "apply" ? " on" : ""}`}>
          상담 신청
        </a>
      </div>
    </nav>
  );
}

/* ───────── 서비스 카드: 누르면 그 서비스가 체크된 채로 신청서로 ───────── */
export function ServiceCards({ items }: { items: Array<{ en: string; t: string; d: string; img: string; icon: IconName }> }) {
  const { go } = useLanding();
  return (
    <div className={`lp-svc${items.length === 4 ? " four" : ""}`}>
      {items.map((it) => (
        <button key={it.t} type="button" className="lp-svc-card" onClick={() => go({ service: it.t })} aria-label={`${it.t} 상담 신청`}>
          <span className="vis">
            <img src={it.img} alt={`${it.t} - ${it.d}`} loading="lazy" />
          </span>
          <span className="tx">
            <span className="ico">
              <Icon name={it.icon} size={40} />
            </span>
            <small>{it.en}</small>
            <strong>{it.t}</strong>
            <span className="d">{it.d}</span>
            <span className="go">
              이 서비스 상담하기 <Arrow />
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/* ───────── 패키지 카드 ───────── */
export function PackageCards({ items }: { items: Array<{ en: string; t: string; d: string; scope: string[] }> }) {
  const { go } = useLanding();
  return (
    <div className="lp-pkg">
      {items.map((p, i) => (
        <article key={p.en} className={`lp-pkg-card${i === items.length - 1 ? " dark" : ""}`}>
          <small>PACKAGE 0{i + 1}</small>
          <h3>{p.en}</h3>
          <p className="t">{p.t}</p>
          <p className="d">{p.d}</p>
          <ul>
            {p.scope.map((sc) => (
              <li key={sc}>{sc}</li>
            ))}
          </ul>
          <button type="button" className={`btn ${i === items.length - 1 ? "btn-primary" : "btn-dark"}`} onClick={() => go({ pkg: `${p.en} · ${p.t}` })}>
            이 패키지로 상담하기
          </button>
        </article>
      ))}
    </div>
  );
}

/* ───────── 상담 신청서 (실제 문의 접수 → 관리자 화면·메일 알림) ───────── */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function ApplyForm({ placeholder, btn }: { placeholder: string; btn: string }) {
  const { biz, picked, pkg, toggle, setPkg, flash } = useLanding();
  const formRef = useRef<HTMLFormElement>(null);
  const startedAt = useRef(Date.now());
  const [budget, setBudget] = useState("미정");
  const [timeline, setTimeline] = useState("미정");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const f = formRef.current;
    if (!f) return;
    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value || "").trim();
    const consent = (f.elements.namedItem("consent") as HTMLInputElement | null)?.checked;
    const note = val("message");
    if (!val("name")) return setErr("담당자 성함을 입력해 주세요.");
    if (!EMAIL_RE.test(val("email"))) return setErr("답변 받을 이메일 주소를 정확히 입력해 주세요.");
    if (!picked.length && !pkg && note.length < 5) return setErr("관심 서비스를 고르거나 문의 내용을 적어 주세요.");
    if (!consent) return setErr("개인정보 수집·이용에 동의해 주세요.");
    const message = [
      `[사업부] ${biz.en} · ${biz.ko}`,
      picked.length ? `[관심 서비스] ${picked.join(", ")}` : "",
      pkg ? `[희망 패키지] ${pkg}` : "",
      `[예산] ${budget}`,
      `[희망 일정] ${timeline}`,
      "",
      note || "(내용 없음 · 선택 항목으로 접수)",
    ]
      .filter((l, i) => l || i === 5)
      .join("\n");
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: biz.category,
          brand: val("brand"),
          name: val("name"),
          email: val("email"),
          phone: val("phone"),
          message,
          website: val("website"),
          startedAt: startedAt.current,
          page: location.pathname,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || "잠시 후 다시 시도해 주세요.");
      setDone(val("email"));
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "전송에 실패했어요.");
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="lp-form done" role="status">
        <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#D50830" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M8 12.5l2.5 2.5L16 9.5" />
        </svg>
        <h3>상담 신청이 접수됐어요</h3>
        <p>
          <b>{done}</b> 로 접수 확인 메일을 보내드렸어요.
          <br />
          담당자가 내용을 확인한 뒤 이 메일로 답변드릴게요.
        </p>
        <p className="spam">메일이 안 보이면 스팸함이나 프로모션함도 확인해 주세요.</p>
        <Link href="/#business" className="btn btn-ghost btn-sm">
          다른 사업도 둘러보기
        </Link>
      </div>
    );
  }

  return (
    <form className="lp-form" ref={formRef} noValidate onSubmit={submit} aria-label={`${biz.en} 상담 신청서`}>
      <div className="biz-tag">
        <span>선택한 사업</span>
        <b>
          {biz.en} · {biz.ko}
        </b>
      </div>

      <fieldset>
        <legend>
          관심 서비스 <small>여러 개 선택 가능</small>
        </legend>
        <div className="chips">
          {biz.services.map((s) => (
            <button key={s} type="button" className={`chip${flash === s ? " flash" : ""}`} aria-pressed={picked.includes(s)} onClick={() => toggle(s)}>
              {s}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>
          희망 패키지 <small>선택</small>
        </legend>
        <div className="chips">
          {biz.packages.map((p) => (
            <button key={p} type="button" className={`chip${flash === p ? " flash" : ""}`} aria-pressed={pkg === p} onClick={() => setPkg(pkg === p ? "" : p)}>
              {p}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="row2">
        <label className="fld">
          <span>예산</span>
          <select value={budget} onChange={(e) => setBudget(e.target.value)}>
            {BUDGETS.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <label className="fld">
          <span>희망 일정</span>
          <select value={timeline} onChange={(e) => setTimeline(e.target.value)}>
            {TIMELINES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="row2">
        <label className="fld">
          <span>
            담당자 <em>필수</em>
          </span>
          <input name="name" autoComplete="name" maxLength={60} />
        </label>
        <label className="fld">
          <span>회사·브랜드명</span>
          <input name="brand" autoComplete="organization" maxLength={120} placeholder="예: 두고코스메틱" />
        </label>
      </div>
      <div className="row2">
        <label className="fld">
          <span>
            이메일 <em>필수</em>
          </span>
          <input name="email" type="email" inputMode="email" autoComplete="email" maxLength={200} placeholder="name@brand.com" />
        </label>
        <label className="fld">
          <span>연락처</span>
          <input name="phone" inputMode="tel" autoComplete="tel" maxLength={40} placeholder="010-0000-0000" />
        </label>
      </div>
      <label className="fld">
        <span>문의 내용</span>
        <textarea name="message" rows={4} maxLength={2500} placeholder={placeholder} />
      </label>
      <label className="agree">
        <input type="checkbox" name="consent" />
        <span>
          <strong>[필수]</strong> 상담 답변을 위한 개인정보(이름·이메일·연락처) 수집·이용에 동의해요. (보유 1년, 요청 시 즉시 파기){" "}
          <a href="/privacy" target="_blank">
            처리방침
          </a>
        </span>
      </label>
      {err && (
        <p className="err" role="alert">
          {err}
        </p>
      )}
      <input className="hp" type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <button type="submit" className="btn btn-primary send" disabled={sending}>
        {sending ? "보내는 중…" : btn}
      </button>
      <p className="fine">남겨주신 내용은 담당자가 직접 확인하고 이메일로 답변드려요.</p>
    </form>
  );
}
