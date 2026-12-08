"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSiteUI } from "./SiteUI";
import {
  SPECIAL_CATEGORY,
  SPECIAL_CRITERIA,
  SPECIAL_DELIVERABLES,
  SPECIAL_FAQ,
  SPECIAL_FILMING,
  SPECIAL_NEEDS,
  SPECIAL_PAINS,
  SPECIAL_ROAD,
  SPECIAL_STAGES,
} from "@/lib/special";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TABS: Array<[string, string]> = [
  ["project", "기획 의도"],
  ["deliverables", "제작 지원"],
  ["roadmap", "진행 과정"],
  ["selection", "선정 기준"],
  ["stories", "프로젝트 이야기"],
  ["faq", "FAQ"],
];

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function Lines({ t }: { t: readonly string[] }) {
  return (
    <>
      {t.map((l, i) => (
        <span key={i}>
          {l}
          {i < t.length - 1 && <br />}
        </span>
      ))}
    </>
  );
}

function Heading({ kicker, title, side, id }: { kicker: string; title: string[]; side: React.ReactNode; id?: string }) {
  return (
    <div className="sp-heading">
      <div>
        <p className="sp-eyebrow">{kicker}</p>
        <h2 id={id}>
          <Lines t={title} />
        </h2>
      </div>
      <p className="side">{side}</p>
    </div>
  );
}

/** 페이지 안 메뉴 (사업 랜딩과 같은 모양 · 가운데 정렬) */
function SpTabs() {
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
    <nav className="lp-tabs sp-tabs" aria-label="페이지 안 메뉴">
      <div className="wrap">
        <div className="in">
          {TABS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className={on === id ? "on" : ""}>
              {label}
            </a>
          ))}
        </div>
        <a href="#apply" className={`ap${on === "apply" ? " on" : ""}`}>
          사연 신청
        </a>
      </div>
    </nav>
  );
}

/* ───────── 메인 비주얼: 자사몰·광고 콘셉트 (실제 사례 아님) ───────── */
function HeroVisual() {
  return (
    <div className="sp-visual" aria-label="브랜드 자사몰과 콘텐츠 제작 콘셉트 예시">
      <div className="sp-orbit" aria-hidden="true" />
      <div className="sp-visual-top" aria-hidden="true">
        <span>BRAND MAKEOVER</span>
        <span>01 / CONCEPT</span>
      </div>
      <div className="sp-window" aria-hidden="true">
        <div className="sp-browser">
          <i />
          <i />
          <i />
          <span>YOUR BRAND / ONLINE STORE</span>
        </div>
        <div className="sp-shop-nav">
          <b>YOUR BRAND.</b>
          <small>SHOP · ABOUT · CART (0)</small>
        </div>
        <div className="sp-shop-hero">
          <div>
            <small>MADE FOR EVERY DAY</small>
            <strong>
              당신의 일상에
              <br />
              새로운 가치를.
            </strong>
            <span>DISCOVER MORE →</span>
          </div>
          <img src="/media/dhj/brand-s.webp" alt="" />
        </div>
        <div className="sp-shop-products">
          {[
            ["/media/dhj/water-s.webp", "PRODUCT 01"],
            ["/media/dhj/honey-s.webp", "PRODUCT 02"],
            ["/media/dhj/brand-s.webp", "PRODUCT 03"],
          ].map(([src, t]) => (
            <div key={t}>
              <img src={src} alt="" />
              <span>{t}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="sp-phone" aria-hidden="true">
        <div className="sp-phone-top">
          YOUR BRAND <span>≡</span>
        </div>
        <img src="/media/dhj/model-s.webp" alt="" />
        <p>
          당신의 브랜드,
          <br />
          <strong>새로운 시작.</strong>
        </p>
        <div className="shop">SHOP NOW →</div>
      </div>
      <div className="sp-float sp-float-a" aria-hidden="true">
        <img src="/media/dhj/shoot-s.webp" alt="" />
        <div>
          <b>CONTENT</b>
          <small>브랜드의 이야기</small>
        </div>
      </div>
      <div className="sp-float sp-float-b" aria-hidden="true">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#ff6887" d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z" />
        </svg>
        <div>
          <b>
            FROM ZERO
            <br />
            TO LAUNCH
          </b>
          <small>브랜드 성장 프로젝트</small>
        </div>
      </div>
      <div className="sp-visual-bottom" aria-hidden="true">
        <span>DESIGN · STORE · CONTENT · ADVERTISING</span>
        <span>시각화 예시</span>
      </div>
    </div>
  );
}

/* ───────── 6가지 결과물 카드의 그림 ───────── */
function DeliverArt({ art }: { art: (typeof SPECIAL_DELIVERABLES)[number]["art"] }) {
  if (art === "web")
    return (
      <div className="sp-deliver-image sp-web-img" aria-hidden="true">
        <div className="mini-browser">
          <div className="bar">
            YOUR BRAND <small>SHOP · ABOUT</small>
          </div>
          <img src="/media/dhj/brand-s.webp" alt="" />
          <span>새로운 일상의 시작.</span>
          <div className="mini-lines">
            <i />
            <i />
            <i />
          </div>
        </div>
      </div>
    );
  if (art === "brand")
    return (
      <div className="sp-deliver-image">
        <img src="/media/dhj/brand.webp" alt="브랜드 패키지와 아이덴티티 구성 예시" loading="lazy" />
        <div className="sp-logo-mark" aria-hidden="true">
          B<span>R</span>AND
          <small>IDENTITY SYSTEM</small>
        </div>
      </div>
    );
  if (art === "product")
    return (
      <div className="sp-deliver-image sp-product-pair">
        <img src="/media/dhj/honey-s.webp" alt="상품 썸네일 예시" loading="lazy" />
        <img src="/media/dhj/water-s.webp" alt="상품 상세 이미지 예시" loading="lazy" />
      </div>
    );
  if (art === "social")
    return (
      <div className="sp-deliver-image sp-social">
        <img src="/media/dhj/model-s.webp" alt="콘텐츠 광고 소재 예시" loading="lazy" />
        <div aria-hidden="true">
          <small>BRANDED CONTENT</small>
          <b>
            당신의 브랜드를
            <br />
            기억하게 하는
            <br />한 장의 콘텐츠.
          </b>
          <span>AD CREATIVE ↗</span>
        </div>
      </div>
    );
  if (art === "video")
    return (
      <div className="sp-deliver-image">
        <img src="/media/dhj/shoot.webp" alt="브랜드 광고 영상 촬영 예시" loading="lazy" />
        <span className="sp-play" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff">
            <path d="M8 5.5v13l11-6.5z" />
          </svg>
        </span>
      </div>
    );
  return (
    <div className="sp-deliver-image sp-ad-img" aria-hidden="true">
      <div className="sp-dashboard">
        <b>CAMPAIGN SETUP</b>
        {[
          ["캠페인 목표", "설정"],
          ["타깃·예산", "설정"],
          ["전환 추적", "점검"],
          ["광고 소재", "연결"],
        ].map(([a, b]) => (
          <div className="dash-row" key={a}>
            <span>{a}</span>
            <i>{b}</i>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────── 사연 신청서 → 실제 접수 (/api/contact · 관리자 화면 · 알림 메일) ───────── */
function StoryForm({ needs, toggleNeed, flash }: { needs: string[]; toggleNeed: (n: string) => void; flash: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const startedAt = useRef(Date.now());
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const f = formRef.current;
    if (!f) return;
    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value || "").trim();
    const consent = (f.elements.namedItem("consent") as HTMLInputElement | null)?.checked;
    if (!val("name")) return setErr("대표님 성함을 입력해 주세요.");
    if (!val("brand")) return setErr("브랜드명 또는 회사명을 입력해 주세요.");
    if (!EMAIL_RE.test(val("email"))) return setErr("답변 받을 이메일 주소를 정확히 입력해 주세요.");
    if (!val("stage")) return setErr("현재 브랜드 단계를 골라 주세요.");
    if (val("story").length < 20) return setErr("브랜드 소개와 사연을 20자 이상 적어 주세요.");
    if (!consent) return setErr("개인정보 수집·이용에 동의해 주세요.");
    const message = [
      "[다해줘! 자사몰! 사연 신청]",
      `[브랜드 단계] ${val("stage")}`,
      `[판매 사이트·SNS] ${val("url") || "없음"}`,
      `[필요한 도움] ${needs.length ? needs.join(", ") : "상담 후 결정"}`,
      `[콘텐츠 공개] ${val("filming")}`,
      "",
      val("story"),
    ].join("\n");
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: SPECIAL_CATEGORY,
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
      setErr(e2 instanceof Error ? e2.message : "전송에 실패했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="sp-form done" role="status">
        <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#D50830" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M8 12.5l2.5 2.5L16 9.5" />
        </svg>
        <h3>사연 신청이 접수됐어요</h3>
        <p>
          <b>{done}</b> 로 접수 확인 메일을 보내드렸어요.
          <br />
          담당자가 사연을 꼼꼼히 읽고 검토 결과를 이 메일로 안내드릴게요.
        </p>
        <p className="spam">메일이 안 보이면 스팸함이나 프로모션함도 확인해 주세요.</p>
        <Link href="/#business" className="btn btn-ghost btn-sm">
          두고미디어 사업 둘러보기
        </Link>
      </div>
    );
  }

  return (
    <form className="sp-form" ref={formRef} noValidate onSubmit={submit} aria-labelledby="spFormTitle">
      <div className="sp-form-top">
        <span className="sp-tag">STORY APPLICATION</span>
        <h3 id="spFormTitle">다해줘! 자사몰! 사연 신청</h3>
        <p>
          필수 항목은 <b>*</b> 로 표시됩니다.
        </p>
      </div>
      <div className="sp-fields">
        <label>
          <span>
            대표님 성함 <b>*</b>
          </span>
          <input name="name" placeholder="성함을 입력해 주세요" autoComplete="name" maxLength={60} />
        </label>
        <label>
          <span>
            브랜드명 <b>*</b>
          </span>
          <input name="brand" placeholder="브랜드 또는 회사명" autoComplete="organization" maxLength={120} />
        </label>
        <label>
          <span>
            이메일 <b>*</b>
          </span>
          <input name="email" type="email" inputMode="email" placeholder="example@email.com" autoComplete="email" maxLength={200} />
        </label>
        <label>
          <span>연락처</span>
          <input name="phone" type="tel" inputMode="tel" placeholder="010-0000-0000" autoComplete="tel" maxLength={40} />
        </label>
        <label className="full">
          <span>
            현재 브랜드 단계 <b>*</b>
          </span>
          <select name="stage" defaultValue="">
            <option value="">선택해 주세요</option>
            {SPECIAL_STAGES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="full">
          <span>현재 판매 사이트 또는 SNS</span>
          <input name="url" placeholder="https:// 또는 채널명" maxLength={300} />
        </label>
        <fieldset className="full">
          <legend>어떤 도움이 필요하신가요? (복수 선택)</legend>
          <div className="sp-checks">
            {SPECIAL_NEEDS.map((n) => (
              <label key={n} className={flash === n ? "flash" : ""}>
                <input type="checkbox" checked={needs.includes(n)} onChange={() => toggleNeed(n)} />
                {n}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="full">
          <span>
            브랜드 소개 및 사연 <b>*</b>
          </span>
          <textarea name="story" rows={6} maxLength={2400} placeholder="어떤 제품을 만들고 계신가요? 지금 가장 어려운 점과 두고미디어와 이루고 싶은 목표를 알려 주세요." />
        </label>
        <label className="full">
          <span>프로젝트 콘텐츠 공개에 대한 생각</span>
          <select name="filming" defaultValue={SPECIAL_FILMING[0]}>
            {SPECIAL_FILMING.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="sp-agree">
        <input type="checkbox" name="consent" />
        <span>
          <strong>[필수]</strong> 사연 검토와 답변을 위한 개인정보(이름·이메일·연락처) 수집·이용에 동의해요. (보유 1년, 요청 시 즉시 파기){" "}
          <a href="/privacy" target="_blank">
            처리방침
          </a>
        </span>
      </label>
      <p className="sp-form-notice">신청이 선정이나 무료 제작을 보장하지 않으며, 신청서의 콘텐츠 공개 항목은 촬영·영상 공개 동의가 아니에요.</p>
      {err && (
        <p className="sp-err" role="alert">
          {err}
        </p>
      )}
      <input className="hp" type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <button type="submit" className="btn btn-primary sp-submit" disabled={sending}>
        {sending ? "보내는 중…" : "사연 신청서 보내기 ↗"}
      </button>
      <p className="sp-fine">남겨주신 사연은 담당자가 직접 읽고 이메일로 검토 결과를 안내드려요.</p>
    </form>
  );
}

export default function SpecialLanding({ channelHref }: { channelHref: string }) {
  const { setPageCta } = useSiteUI();
  const [needs, setNeeds] = useState<string[]>([]);
  const [flash, setFlash] = useState("");

  const toggleNeed = useCallback((n: string) => setNeeds((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n])), []);
  const pickNeed = useCallback((n: string) => {
    setNeeds((p) => (p.includes(n) ? p : [...p, n]));
    setFlash(n);
    window.setTimeout(() => setFlash(""), 1800);
    scrollToId("apply");
  }, []);

  // 휴대폰 하단 버튼: '1분 견적' 대신 사연 신청으로
  useEffect(() => {
    setPageCta({ label: "우리 브랜드 사연 신청하기", onClick: () => scrollToId("apply") });
    return () => setPageCta(null);
  }, [setPageCta]);

  return (
    <div className="sp-page">
      {/* 1. 메인 비주얼 */}
      <section className="sp-hero">
        <div className="wrap sp-hero-grid">
          <div className="sp-hero-copy">
            <nav className="sp-crumb" aria-label="현재 위치">
              <Link href="/">HOME</Link>
              <span>/</span>
              <Link href="/#business">OUR BUSINESS</Link>
              <span>/</span>
              <b>SPECIAL PROJECT</b>
            </nav>
            <div className="sp-kicker">
              <span className="pulse" aria-hidden="true" /> DOOGO MEDIA ORIGINAL PROJECT
            </div>
            <p className="sp-hero-pre">좋은 제품은 있는데, 판매가 막막한 대표님께.</p>
            <h1>
              <span>다해줘!</span>
              <br />
              <em>자사몰!</em>
            </h1>
            <p className="sp-hero-lead">
              브랜드는 만들었는데,
              <br />
              이제 어떻게 팔아야 할지 모르겠다면.
            </p>
            <p className="sp-hero-desc">두고미디어가 직접 브랜드를 선정해 기획부터 디자인, 자사몰, 콘텐츠, 광고까지 함께 만듭니다. 혼자 걸음마를 떼던 브랜드가 스스로 달릴 수 있도록.</p>
            <div className="sp-actions">
              <a className="btn btn-primary" href="#apply">
                우리 브랜드 사연 신청하기 <span aria-hidden="true">↗</span>
              </a>
              <a className="btn btn-ghost-light" href="#project">
                프로젝트 소개 ↓
              </a>
            </div>
            <div className="sp-small">
              <span>선별형 프로젝트</span>
              <span>브랜드 맞춤 제작</span>
              <span>운영 역량 구축</span>
            </div>
          </div>
          <HeroVisual />
        </div>
      </section>

      {/* 2. 선별형 안내 띠 */}
      <section className="sp-ribbon">
        <div className="wrap">
          <span className="sp-tag">SELECTED BRAND ONLY</span>
          <strong>모든 브랜드를 받는 프로젝트가 아닙니다.</strong>
          <p>브랜드의 가능성과 대표님의 실행 의지를 함께 확인한 뒤, 협업할 브랜드를 선정합니다.</p>
          <a href="#selection">선정 기준 보기 →</a>
        </div>
      </section>

      <SpTabs />

      {/* 3. 기획 의도 */}
      <section className="sp-section" id="project">
        <div className="wrap">
          <Heading
            kicker="01 / WHY WE STARTED"
            title={["좋은 브랜드가", "세상에 알려지지 못한다면."]}
            side={
              <>
                제품을 만드는 일과 제품을 판매하는 일은 다릅니다.
                <br className="d-br" /> 두고미디어는 그 사이에 놓인 어려움을 함께 해결하고 싶습니다.
              </>
            }
          />
          <div className="sp-pains">
            {SPECIAL_PAINS.map((p, i) => (
              <article key={i}>
                <span className="no">{String(i + 1).padStart(2, "0")}</span>
                <h3>
                  <Lines t={p.t} />
                </h3>
                <p>{p.d}</p>
              </article>
            ))}
          </div>
          <div className="sp-statement">
            <span>OUR MISSION</span>
            <h3>
              대신 만들어 주는 것에서 끝나지 않습니다.
              <br />
              <em>스스로 운영할 수 있는 브랜드를 만듭니다.</em>
            </h3>
            <p>대표님의 이야기를 듣고, 제품의 가치를 찾아내고, 실제 판매를 위한 기반을 함께 구축합니다.</p>
          </div>
        </div>
      </section>

      {/* 4. 6가지 결과물 */}
      <section className="sp-section sp-gray" id="deliverables">
        <div className="wrap">
          <Heading kicker="02 / WHAT WE BUILD" title={["온라인 판매를 위한", "6가지 핵심 결과물."]} side="브랜드의 상황에 맞춰 하나의 팀이 디자인과 제작, 광고 준비를 연결합니다. 세부 범위는 진단 후 협의합니다." />
          <div className="sp-deliverables">
            {SPECIAL_DELIVERABLES.map((d) => (
              <article className="sp-deliver" key={d.no}>
                <DeliverArt art={d.art} />
                <div className="sp-deliver-body">
                  <span className="en">
                    {d.no} / {d.en}
                  </span>
                  <h3>{d.t}</h3>
                  <p>{d.d}</p>
                  <div className="sp-chips">
                    {d.chips.map((c) => (
                      <span key={c}>{c}</span>
                    ))}
                  </div>
                  <button type="button" className="sp-need" onClick={() => pickNeed(d.need)}>
                    이 지원이 필요해요 <span aria-hidden="true">→</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
          <p className="sp-caption">* 위 이미지는 제작 방향을 보여주는 콘셉트 예시이며 실제 선정 브랜드의 성과 또는 완성 사례가 아닙니다.</p>
          <div className="sp-delivery-note">
            <strong>기획·컨설팅은 모든 과정의 출발점입니다.</strong>
            <p>6가지 결과물을 획일적으로 제공하는 것이 아니라 브랜드 진단을 통해 필요한 범위와 우선순위를 정합니다.</p>
          </div>
        </div>
      </section>

      {/* 5. 진행 과정 */}
      <section className="sp-section" id="roadmap">
        <div className="wrap">
          <Heading
            kicker="03 / FROM FIRST STEP TO RUN"
            title={["걸음마에서, 달리기까지."]}
            side={
              <>
                처음에는 함께 걷고, 마지막에는 대표님이 직접 운영할 수 있도록.
                <br className="d-br" /> 프로젝트의 목적은 지속 가능한 온라인 판매 기반입니다.
              </>
            }
          />
          <ol className="sp-road">
            {SPECIAL_ROAD.map((r) => (
              <li key={r.no}>
                <div className={`sp-road-img${r.img ? "" : " sp-run"}`}>
                  {r.img ? (
                    <img src={r.img} alt="" loading="lazy" />
                  ) : (
                    <svg viewBox="0 0 160 80" fill="none" aria-hidden="true">
                      <path d="M8 66 45 51 69 56 105 29 146 13M123 13h23v23" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="45" cy="51" r="6" fill="currentColor" />
                      <circle cx="105" cy="29" r="6" fill="currentColor" />
                    </svg>
                  )}
                  <span>{r.no}</span>
                </div>
                <p className="en">{r.en}</p>
                <h3>{r.t}</h3>
                <p className="d">{r.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 6. 선정 기준 */}
      <section className="sp-selection" id="selection">
        <div className="wrap sp-select-grid">
          <div>
            <p className="sp-eyebrow">04 / SELECTED BRAND ONLY</p>
            <h2>
              아무나 받지 않습니다.
              <br />
              <em>
                함께 성장할 브랜드를
                <br />
                찾습니다.
              </em>
            </h2>
            <p className="lead">두고미디어의 모든 역량을 집중하는 프로젝트인 만큼, 단순 제작 의뢰가 아닌 진정성 있는 브랜드의 사연을 기다립니다.</p>
            <a className="btn btn-white" href="#apply">
              우리 브랜드 이야기 들려주기 ↗
            </a>
          </div>
          <div className="sp-criteria">
            {SPECIAL_CRITERIA.map((c, i) => (
              <article key={c.t}>
                <span>{String(i + 1).padStart(2, "0")}</span>
                <div>
                  <h3>{c.t}</h3>
                  <p>{c.d}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 7. 프로젝트 이야기 */}
      <section className="sp-section" id="stories">
        <div className="wrap">
          <Heading kicker="05 / DOOGO ORIGINAL" title={["브랜드가 바뀌는 과정을,", "하나의 이야기로."]} side="사연을 듣고 브랜드의 문제를 진단하는 순간부터 다시 세상에 나가는 순간까지. 선정 브랜드와 협의해 프로젝트의 이야기를 콘텐츠로 담습니다." />
          <div className="sp-story">
            <div className="sp-story-art">
              <img src="/media/dhj/shoot.webp" alt="브랜드 제작 촬영 콘셉트" loading="lazy" />
              <div aria-hidden="true">
                <small>DOOGO MEDIA ORIGINAL</small>
                <b>
                  다해줘!
                  <br />
                  자사몰!
                </b>
                <span>BRAND MAKEOVER PROJECT</span>
              </div>
            </div>
            <div className="sp-story-copy">
              <span className="sp-tag">PROJECT SERIES</span>
              <h3>
                대표님의 이야기가
                <br />
                다음 브랜드의 용기가 되도록.
              </h3>
              <p>브랜드 진단, 제작, 런칭의 과정을 기록하는 프로젝트 콘텐츠를 기획합니다. 공개 촬영 및 영상 활용은 선정 이후 별도 동의를 받아 진행합니다.</p>
              <a href={channelHref} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
                두고 보는 문대표 채널 ↗
              </a>
              <p className="sp-caption">아직 공개된 프로젝트 사례가 없으므로 성과 수치나 방송 에피소드를 표시하지 않습니다.</p>
            </div>
          </div>
        </div>
      </section>

      {/* 8. 사연 신청 */}
      <section className="sp-section sp-gray sp-apply" id="apply">
        <div className="wrap sp-apply-grid">
          <div className="sp-apply-copy">
            <p className="sp-eyebrow">06 / YOUR STORY STARTS HERE</p>
            <h2>
              대표님의 브랜드
              <br />
              이야기를 들려주세요.
            </h2>
            <p className="lead">완벽한 준비가 되어 있지 않아도 괜찮습니다. 지금의 고민과 앞으로의 목표를 솔직하게 적어 주세요.</p>
            <ol className="sp-apply-steps">
              {["사연 신청", "내부 검토", "개별 상담", "선정 및 협업"].map((t, i) => (
                <li key={t}>
                  <b>{String(i + 1).padStart(2, "0")}</b>
                  <span>{t}</span>
                </li>
              ))}
            </ol>
            <div className="sp-terms">
              <strong>신청 전 확인해 주세요</strong>
              <p>신청이 선정 또는 무료 제작을 보장하지 않습니다. 제작 범위, 비용, 광고비, 일정, 영상 공개 여부는 선정 후 별도 협의합니다.</p>
            </div>
          </div>
          <StoryForm needs={needs} toggleNeed={toggleNeed} flash={flash} />
        </div>
      </section>

      {/* 9. FAQ */}
      <section className="sp-section" id="faq">
        <div className="wrap sp-faq">
          <div>
            <p className="sp-eyebrow">FAQ</p>
            <h2>자주 묻는 질문.</h2>
            <p className="lead">프로젝트 참여 전 확인해 주세요. 더 궁금한 점은 사연 신청서나 톡상담으로 남겨 주세요.</p>
          </div>
          <div className="sp-faq-list">
            {SPECIAL_FAQ.map((f, i) => (
              <details key={f.q} open={i === 0}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 10. 마지막 신청 */}
      <section className="wrap">
        <div className="sp-final">
          <div>
            <p>DOOGO MEDIA SPECIAL PROJECT</p>
            <h2>
              좋은 제품이 좋은 브랜드로,
              <br />
              좋은 브랜드가 세상 밖으로.
            </h2>
          </div>
          <a className="btn btn-white" href="#apply">
            다해줘! 자사몰! 신청하기 ↗
          </a>
        </div>
      </section>
    </div>
  );
}
