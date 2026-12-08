"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSiteUI } from "./SiteUI";
import { Arrow, Icon, type IconName } from "./Biz";
import { BUDGETS, TIMELINES } from "@/lib/business";
import type { PackageMore, ServiceMore } from "@/lib/business-more";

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

/* ───────── 팝업 공통 틀: ESC·바깥 클릭으로 닫기, 열려 있는 동안 뒤 화면 스크롤 잠금 ───────── */
function Modal({ label, kind, onClose, children }: { label: string; kind: "svc" | "vid" | "pkg"; onClose: () => void; children: React.ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    const prevFocus = document.activeElement as HTMLElement | null;
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    html.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const t = window.setTimeout(() => closeRef.current?.focus({ preventScroll: true }), 30);
    return () => {
      window.clearTimeout(t);
      html.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      prevFocus?.focus?.({ preventScroll: true });
    };
  }, [onClose]);
  if (!mounted) return null;
  return createPortal(
    <div className={`lpm is-${kind}`} role="dialog" aria-modal="true" aria-label={label} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lpm-box">
        <button ref={closeRef} type="button" className="lpm-x" onClick={onClose} aria-label="팝업 닫기">
          닫기
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** 팝업을 닫은 뒤 상담 신청서로 이동 (스크롤 잠금이 풀린 다음에 이동해야 부드럽게 내려가요) */
function useApplyFromModal(close: () => void) {
  const { go } = useLanding();
  return useCallback(
    (o: { service?: string; pkg?: string }) => {
      close();
      window.setTimeout(() => go(o), 60);
    },
    [close, go],
  );
}

/* ───────── 유튜브 영상 팝업: 자동 재생 + 상담 버튼 ───────── */
export type VideoPick = { id: string; title: string; kicker: string; heading: string; service?: string; cta?: string };

function VideoModal({ v, onClose }: { v: VideoPick; onClose: () => void }) {
  const apply = useApplyFromModal(onClose);
  return (
    <Modal label={`${v.heading} 영상`} kind="vid" onClose={onClose}>
      <div className="lpm-vid">
        <div className="top">
          <small>{v.kicker}</small>
          <strong>{v.heading}</strong>
        </div>
        <div className="frame">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0&playsinline=1&modestbranding=1`}
            title={v.title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
        <div className="ft">
          <p className="tt">{v.title}</p>
          <div className="act">
            <a className="yt" href={`https://www.youtube.com/watch?v=${v.id}`} target="_blank" rel="noopener noreferrer">
              유튜브에서 보기 ↗
            </a>
            <button type="button" className="btn btn-primary" onClick={() => apply({ service: v.service })}>
              {v.cta || "이 서비스로 상담하기"} →
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ───────── 서비스 상세 팝업: 왼쪽 사진 · 오른쪽 설명 ───────── */
type SvcItem = { en: string; t: string; d: string; img: string; icon: IconName; more?: ServiceMore; video?: { id: string; title: string } };

function ServiceModal({ it, onClose }: { it: SvcItem & { more: ServiceMore }; onClose: () => void }) {
  const apply = useApplyFromModal(onClose);
  const m = it.more;
  return (
    <Modal label={`${it.t} 서비스 안내`} kind="svc" onClose={onClose}>
      <div className="lpm-svc">
        <div className="ph">
          <img src={it.img} alt={`${it.t} - ${it.d}`} />
          <span className="ico">
            <Icon name={it.icon} size={46} />
          </span>
        </div>
        <div className="bd">
          <div className="sc">
            <small className="en">{it.en}</small>
            <h3>{it.t}</h3>
            <p className="d">{it.d}</p>
            <p className="lead">{m.lead}</p>
            <section>
              <h4>이런 분께 추천해요</h4>
              <ul className="ck">
                {m.fit.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </section>
            <section>
              <h4>포함되는 작업</h4>
              <ul className="tags">
                {m.includes.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </section>
            <section>
              <h4>받게 되는 결과물</h4>
              <ul className="ck out">
                {m.outputs.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </section>
            <section>
              <h4>진행 순서</h4>
              <ol className="flow">
                {m.flow.map((x, i) => (
                  <li key={x}>
                    <b>{String(i + 1).padStart(2, "0")}</b>
                    {x}
                  </li>
                ))}
              </ol>
            </section>
          </div>
          <div className="ft">
            <p>비용·일정은 상담 후 확정돼요.</p>
            <button type="button" className="btn btn-primary" onClick={() => apply({ service: it.t })}>
              이 서비스로 상담하기 →
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ───────── 서비스 카드: 누르면 상세 팝업(또는 영상 팝업) → 상담 신청서 ───────── */
export function ServiceCards({ items, kicker }: { items: SvcItem[]; kicker: string }) {
  const { go } = useLanding();
  const [svc, setSvc] = useState<(SvcItem & { more: ServiceMore }) | null>(null);
  const [vid, setVid] = useState<VideoPick | null>(null);
  const closeSvc = useCallback(() => setSvc(null), []);
  const closeVid = useCallback(() => setVid(null), []);
  return (
    <>
      <div className={`lp-svc${items.length === 4 ? " four" : ""}`}>
        {items.map((it) => {
          const open = () => {
            if (it.video) setVid({ id: it.video.id, title: it.video.title, kicker: `${kicker} · ${it.en}`, heading: it.t, service: it.t });
            else if (it.more) setSvc({ ...it, more: it.more });
            else go({ service: it.t });
          };
          return (
            <button key={it.t} type="button" className={`lp-svc-card${it.video ? " has-vid" : ""}`} onClick={open} aria-haspopup="dialog" aria-label={`${it.t} ${it.video ? "영상 보기" : "자세히 보기"}`}>
              <span className="vis">
                <img src={it.img} alt={`${it.t} - ${it.d}`} loading="lazy" />
                {it.video && (
                  <span className="pl" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="#fff">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  </span>
                )}
              </span>
              <span className="tx">
                <span className="ico">
                  <Icon name={it.icon} size={40} />
                </span>
                <small>{it.en}</small>
                <strong>{it.t}</strong>
                <span className="d">{it.d}</span>
                <span className="go">
                  {it.video ? "영상 보기" : "자세히 보기"} <Arrow />
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {svc && <ServiceModal it={svc} onClose={closeSvc} />}
      {vid && <VideoModal v={vid} onClose={closeVid} />}
    </>
  );
}

/* ───────── 채널에 실제로 발행된 영상: 누르면 팝업으로 재생 ───────── */
export function VideoGrid({ items }: { items: Array<{ id: string; title: string; kind: string; channel: string; avatar: string; thumb: string; service?: string }> }) {
  const [vid, setVid] = useState<VideoPick | null>(null);
  const close = useCallback(() => setVid(null), []);
  return (
    <>
      <div className="lp-vids">
        {items.map((v) => (
          <a
            key={v.id}
            href={`https://www.youtube.com/watch?v=${v.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="lp-vid"
            aria-haspopup="dialog"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              setVid({ id: v.id, title: v.title, kicker: `${v.channel} · ${v.kind}`, heading: v.channel, service: v.service, cta: "이런 콘텐츠로 상담하기" });
            }}
          >
            <span className="th">
              <img src={v.thumb} alt={`${v.channel} 유튜브 영상 - ${v.title}`} loading="lazy" />
              <span className="pl" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="#fff">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
            </span>
            <span className="mt">
              <img src={v.avatar} alt="" width={22} height={22} loading="lazy" />
              {v.channel} · <em>{v.kind}</em>
            </span>
            <strong>{v.title}</strong>
          </a>
        ))}
      </div>
      {vid && <VideoModal v={vid} onClose={close} />}
    </>
  );
}

/* ───────── 패키지 상세 팝업 ───────── */
type PkgItem = { en: string; t: string; d: string; scope: string[]; more?: PackageMore };

function PackageModal({ p, no, onClose }: { p: PkgItem & { more: PackageMore }; no: number; onClose: () => void }) {
  const apply = useApplyFromModal(onClose);
  const m = p.more;
  return (
    <Modal label={`${p.en} 패키지 안내`} kind="pkg" onClose={onClose}>
      <div className="lpm-pkg">
        <div className="hd">
          <small>PACKAGE 0{no}</small>
          <h3>{p.en}</h3>
          <p>
            <b>{p.t}</b> · {p.d}
          </p>
        </div>
        <div className="sc">
          <p className="lead">{m.lead}</p>
          <section>
            <h4>이런 경우에 추천해요</h4>
            <ul className="ck">
              {m.fit.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </section>
          <section>
            <h4>포함 범위</h4>
            <dl className="inc">
              {m.includes.map((x, i) => (
                <div key={x.t}>
                  <dt>
                    <b>{String(i + 1).padStart(2, "0")}</b>
                    {x.t}
                  </dt>
                  <dd>{x.d}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section>
            <h4>받게 되는 결과물</h4>
            <ul className="tags">
              {m.outputs.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </section>
          <p className="note">* 패키지는 서비스 구성 예시입니다. 가격·일정·세부 범위는 상담 후 확정합니다.</p>
        </div>
        <div className="ft">
          <p>필요한 항목만 빼거나 더할 수 있어요.</p>
          <button type="button" className="btn btn-primary" onClick={() => apply({ pkg: `${p.en} · ${p.t}` })}>
            이 패키지로 상담하기 →
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ───────── 패키지 카드: 카드를 누르면 상세 팝업, 버튼은 바로 상담 ───────── */
export function PackageCards({ items }: { items: PkgItem[] }) {
  const { go } = useLanding();
  const [open, setOpen] = useState<number | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const cur = open === null ? null : items[open];
  return (
    <>
      <div className="lp-pkg">
        {items.map((p, i) => (
          <article key={p.en} className={`lp-pkg-card${i === items.length - 1 ? " dark" : ""}${p.more ? " has-more" : ""}`} onClick={() => p.more && setOpen(i)}>
            <small>PACKAGE 0{i + 1}</small>
            <h3>{p.en}</h3>
            <p className="t">{p.t}</p>
            <p className="d">{p.d}</p>
            <ul>
              {p.scope.map((sc) => (
                <li key={sc}>{sc}</li>
              ))}
            </ul>
            {p.more && (
              <button
                type="button"
                className="more"
                aria-haspopup="dialog"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(i);
                }}
              >
                자세히 보기 <span aria-hidden="true">+</span>
              </button>
            )}
            <button
              type="button"
              className={`btn ${i === items.length - 1 ? "btn-primary" : "btn-dark"}`}
              onClick={(e) => {
                e.stopPropagation();
                go({ pkg: `${p.en} · ${p.t}` });
              }}
            >
              이 패키지로 상담하기
            </button>
          </article>
        ))}
      </div>
      {cur && cur.more && open !== null && <PackageModal p={{ ...cur, more: cur.more }} no={open + 1} onClose={close} />}
    </>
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
