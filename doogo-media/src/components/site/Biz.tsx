"use client";

import { useState } from "react";
import { useSiteUI } from "./SiteUI";
import { useModalBehavior } from "./useModal";

/* ───────── 아이콘 (선 아이콘, 강조선은 레드) ───────── */
type IconName = "target" | "film" | "broadcast" | "growth" | "bulb" | "layers" | "video" | "camera" | "phone" | "play" | "monitor" | "mic" | "cart" | "studio";

function Icon({ name, size = 26 }: { name: IconName; size?: number }) {
  const p = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (name) {
    case "target":
      return (
        <svg {...p}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="5" />
          <path className="ac" d="m12 12 7-7m-3-1h3v3" />
        </svg>
      );
    case "film":
      return (
        <svg {...p}>
          <rect x="3" y="8" width="18" height="13" rx="2" />
          <path d="m3 8 16-4.5.6 2.4L3.8 10.3" />
          <path className="ac" d="m10 12.5 5 2.5-5 2.5z" />
        </svg>
      );
    case "broadcast":
      return (
        <svg {...p}>
          <circle className="ac acf" cx="12" cy="12" r="2" />
          <path d="M7.8 7.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2m14.2-14.2a10 10 0 0 1 0 14.2" />
        </svg>
      );
    case "growth":
      return (
        <svg {...p}>
          <path d="M5 20v-4m5 4v-7m5 7v-9m5 9V7" />
          <path className="ac" d="m3 12 6-4 4 2 7-6m-4 0h4v4" />
        </svg>
      );
    case "bulb":
      return (
        <svg {...p}>
          <path d="M9 18h6m-5 3h4" />
          <path className="ac" d="M8 15c0-2-3-3.2-3-7a7 7 0 0 1 14 0c0 3.8-3 5-3 7v.5H8z" />
        </svg>
      );
    case "layers":
      return (
        <svg {...p}>
          <path className="ac" d="m12 3 9 5-9 5-9-5z" />
          <path d="m3 12.5 9 5 9-5M3 16.5l9 5 9-5" />
        </svg>
      );
    case "video":
      return (
        <svg {...p}>
          <rect x="2.5" y="6" width="13" height="12" rx="2" />
          <path className="ac" d="m15.5 10.5 6-3.5v10l-6-3.5" />
        </svg>
      );
    case "camera":
      return (
        <svg {...p}>
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="m8 7 2-3h4l2 3" />
          <circle className="ac" cx="12" cy="13.5" r="3.2" />
        </svg>
      );
    case "phone":
      return (
        <svg {...p}>
          <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
          <path className="ac" d="m10.5 9.5 4 2.5-4 2.5z" />
        </svg>
      );
    case "play":
      return (
        <svg {...p}>
          <rect x="2.5" y="5" width="19" height="14" rx="3.5" />
          <path className="ac" d="m10 9 5 3-5 3z" />
        </svg>
      );
    case "monitor":
      return (
        <svg {...p}>
          <rect x="3" y="4" width="18" height="12.5" rx="2" />
          <path className="ac" d="M8 21h8m-4-4.5V21" />
        </svg>
      );
    case "mic":
      return (
        <svg {...p}>
          <rect className="ac" x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-3.5 0h7" />
        </svg>
      );
    case "cart":
      return (
        <svg {...p}>
          <path d="M3 4h2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L20.5 8H6" />
          <circle cx="9.5" cy="19.5" r="1.3" />
          <circle cx="17" cy="19.5" r="1.3" />
          <circle className="ac acf" cx="13.5" cy="10.8" r="1.4" />
        </svg>
      );
    case "studio":
      return (
        <svg {...p}>
          <path d="M4 20V9l8-5 8 5v11" />
          <path className="ac" d="M9 20v-6h6v6" />
        </svg>
      );
  }
}

function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14m-6-6 6 6-6 6" />
    </svg>
  );
}

type Act = { quote: string[] } | { contact: string };

function useAct() {
  const { openQuote, openContact } = useSiteUI();
  return (a: Act, note?: string) => {
    if ("quote" in a) openQuote({ services: a.quote, from: "business" });
    else openContact({ category: a.contact, message: note ? `${note} 관련 문의드려요.\n` : undefined });
  };
}

/* ───────── 01. 4가지 핵심 사업 ───────── */
const BUSINESS: Array<{ id: string; en: string; ko: string; desc: string; items: string[]; img: string; act: Act }> = [
  {
    id: "production",
    en: "PRODUCTION",
    ko: "사진·영상 제작",
    desc: "제품, 모델, 브랜드필름까지 완성도 높은 비주얼을 제작합니다.",
    items: ["제품 촬영", "모델 촬영", "숏폼 콘텐츠", "브랜드 필름", "광고 영상", "상세페이지 컷"],
    img: "/media/biz/production.webp",
    act: { quote: [] },
  },
  {
    id: "owned-media",
    en: "OWNED MEDIA",
    ko: "온드미디어·콘텐츠 광고",
    desc: "강사, 기업, 전문가의 이야기를 콘텐츠로 만들어 새로운 고객과 연결합니다.",
    items: ["강사 브랜딩", "유튜브 출연 광고", "기업 인터뷰", "브랜디드 콘텐츠", "강의 홍보", "채널 운영"],
    img: "/media/biz/owned-media.webp",
    act: { contact: "온드미디어·콘텐츠 광고" },
  },
  {
    id: "brand-creative",
    en: "BRAND CREATIVE",
    ko: "브랜딩·디자인·웹 구축",
    desc: "아이디어부터 로고, 패키지, 상세페이지, 웹사이트까지 하나의 브랜드로 완성합니다.",
    items: ["브랜드 콘셉트", "네이밍·BI", "패키지 디자인", "상세페이지", "웹사이트", "쇼핑몰"],
    img: "/media/biz/brand-creative.webp",
    act: { contact: "브랜딩·디자인·웹 구축" },
  },
  {
    id: "live-studio",
    en: "LIVE STUDIO",
    ko: "스튜디오·라이브 송출",
    desc: "온라인 강의, 라이브커머스, 웨비나까지 전문 스튜디오에서 생중계합니다.",
    items: ["라이브 강의", "라이브커머스", "스튜디오 대관", "강의 녹화", "기업 행사 중계", "인터뷰 촬영"],
    img: "/media/biz/live-studio.webp",
    act: { contact: "스튜디오·라이브 송출" },
  },
];

export function BusinessCards() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <div className="biz-grid">
        {BUSINESS.map((b, i) => (
          <button key={b.id} type="button" id={`biz-${b.id}`} className="biz-card" onClick={() => setOpen(i)} aria-label={`${b.ko} 자세히 보기`}>
            <img src={b.img} alt="" loading="lazy" />
            <span className="in">
              <span className="no">0{i + 1}</span>
              <span className="en">{b.en}</span>
              <span className="ko">{b.ko}</span>
              <span className="ds">{b.desc}</span>
            </span>
            <span className="go" aria-hidden="true">
              <Arrow />
            </span>
          </button>
        ))}
      </div>
      {open !== null && <BizSheet b={BUSINESS[open]} n={open + 1} onClose={() => setOpen(null)} />}
    </>
  );
}

function BizSheet({ b, n, onClose }: { b: (typeof BUSINESS)[number]; n: number; onClose: () => void }) {
  const ref = useModalBehavior(onClose);
  const act = useAct();
  const { openContact } = useSiteUI();
  const isQuote = "quote" in b.act;
  return (
    <div className="qp" role="presentation">
      <button type="button" className="dim" aria-label="닫기" tabIndex={-1} onClick={onClose} />
      <aside className="sheet biz-sheet" role="dialog" aria-modal="true" aria-labelledby="bizTitle" ref={ref}>
        <div className="grab" aria-hidden="true">
          <span />
        </div>
        <div className="head">
          <strong>
            <em>0{n}</em> {b.en}
          </strong>
          <button type="button" className="close" aria-label="닫기" onClick={onClose}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="body">
          <div className="biz-sheet-img">
            <img src={b.img} alt="" />
          </div>
          <div>
            <h3 id="bizTitle">{b.ko}</h3>
            <p className="biz-sheet-d">{b.desc}</p>
          </div>
          <ul className="biz-items">
            {b.items.map((it) => (
              <li key={it}>{it}</li>
            ))}
          </ul>
        </div>
        <div className="foot">
          <div className="nav">
            {isQuote ? (
              <>
                <button
                  type="button"
                  className="btn btn-ghost back"
                  onClick={() => {
                    onClose();
                    openContact({ category: "촬영 견적" });
                  }}
                >
                  1:1 문의
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    onClose();
                    act(b.act);
                  }}
                >
                  1분 견적 받기
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onClose();
                  act(b.act, b.ko);
                }}
              >
                이 사업 문의하기 →
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

/* ───────── 02. 통합 성장 프로세스 ───────── */
const GROWTH: Array<{ icon: IconName; t: string; s: string; d: string; en: string }> = [
  { icon: "target", t: "기획·컨설팅", s: "브랜드와 콘텐츠 전략 수립", d: "목표 고객과 시장을 분석하고 브랜드 방향 및 콘텐츠 전략을 설계합니다.", en: "PLANNING & CONSULTING" },
  { icon: "film", t: "촬영·제작", s: "사진·영상·디자인·개발", d: "제품·모델 촬영부터 디자인, 웹 구축까지 일관된 결과물을 제작합니다.", en: "PRODUCTION & CREATIVE" },
  { icon: "broadcast", t: "미디어 운영·송출", s: "유튜브·라이브 콘텐츠", d: "자체 미디어와 라이브 방송으로 브랜드와 고객을 연결합니다.", en: "MEDIA & BROADCAST" },
  { icon: "growth", t: "성과·확장", s: "고객 접점과 브랜드 성장", d: "콘텐츠 반응과 유입을 살펴보고 다음 성장 방향을 제안합니다.", en: "PERFORMANCE & GROWTH" },
];

export function GrowthCards() {
  return (
    <>
      <ol className="grow-grid">
        {GROWTH.map((g, i) => (
          <li key={g.t} className="grow-card">
            <div className="top">
              <span className="ico">
                <Icon name={g.icon} size={30} />
              </span>
              <span>
                <b className="no">0{i + 1}</b>
                <strong>{g.t}</strong>
                <small>{g.s}</small>
              </span>
            </div>
            <p>{g.d}</p>
            <span className="en">{g.en}</span>
          </li>
        ))}
      </ol>
      <p className="grow-sign">
        <span /> DOOGO MEDIA INTEGRATED GROWTH FLOW <span />
      </p>
    </>
  );
}

/* ───────── 03. 아이디어에서 출시까지 ───────── */
const LAUNCH: Array<{ icon: IconName; t: string; d: string; k: string; img: string }> = [
  { icon: "bulb", t: "브랜드 기획", d: "시장 분석과 인사이트를 바탕으로 브랜드의 방향과 핵심 콘셉트를 기획합니다.", k: "시장 조사 · 네이밍 · 콘셉트", img: "/media/biz/planning.webp" },
  { icon: "layers", t: "디자인 구축", d: "브랜드 아이덴티티를 시각화하고 온·오프라인에 적용할 디자인을 구축합니다.", k: "로고 · 패키지 · 상세페이지 · 웹", img: "/media/biz/design.webp" },
  { icon: "video", t: "콘텐츠 제작", d: "제품과 브랜드의 가치를 효과적으로 전달하는 사진·영상 콘텐츠를 제작합니다.", k: "제품 촬영 · 모델 촬영 · 광고 영상", img: "/media/biz/shoot.webp" },
  { icon: "broadcast", t: "런칭·운영", d: "미디어 콘텐츠와 라이브 방송을 통해 브랜드를 시장에 알리고 성장을 지원합니다.", k: "미디어 광고 · 라이브 방송 · 채널 운영", img: "/media/biz/launch.webp" },
];

export function LaunchCta() {
  const { openContact } = useSiteUI();
  return (
    <button type="button" className="btn btn-line" onClick={() => openContact({ category: "통합 프로젝트" })}>
      브랜드 프로젝트 상담하기 →
    </button>
  );
}

export function LaunchCards() {
  return (
    <ol className="launch-grid">
      {LAUNCH.map((l, i) => (
        <li key={l.t} className="launch-card">
          <div className="vis">
            <img src={l.img} alt="" loading="lazy" />
            <span className="tag">0{i + 1}</span>
          </div>
          <div className="cp">
            <h3>
              <span className="ico">
                <Icon name={l.icon} size={20} />
              </span>
              {l.t}
            </h3>
            <p>{l.d}</p>
            <div className="kw">
              <b>KEYWORD</b>
              <span>{l.k}</span>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ───────── 04. 온드미디어 채널 ───────── */
const CHANNELS = [
  {
    name: "두고보는 문대표",
    sub: "창업 · 사업 · 글로벌 브랜드",
    href: "https://www.youtube.com/@%EB%91%90%EA%B3%A0%EB%B3%B4%EB%8A%94%EB%AC%B8%EB%8C%80%ED%91%9C",
    cls: "a",
  },
  {
    name: "돈맛",
    sub: "비즈니스 · 돈 이야기 콘텐츠",
    href: "https://www.youtube.com/@%EB%8F%88%EB%A7%9B%EC%8A%A4%ED%86%A0%EB%A6%AC",
    cls: "b",
  },
];

function YtMark() {
  return (
    <svg width="22" height="16" viewBox="0 0 28 20" aria-hidden="true">
      <rect width="28" height="20" rx="5" fill="#ff0033" />
      <path d="m11 5.5 7.5 4.5-7.5 4.5z" fill="#fff" />
    </svg>
  );
}

export function MediaChannels() {
  const { openContact } = useSiteUI();
  return (
    <div className="media-list">
      {CHANNELS.map((c) => (
        <a key={c.name} className="media-card" href={c.href} target="_blank" rel="noopener noreferrer">
          <span className={`media-th ${c.cls}`} aria-hidden="true">
            <span className="nm">{c.name}</span>
            <span className="yt">
              <YtMark /> YouTube
            </span>
          </span>
          <span className="media-tx">
            <strong>
              <YtMark /> {c.name}
            </strong>
            <small>{c.sub}</small>
            <span className="more">
              채널 보기 <Arrow />
            </span>
          </span>
        </a>
      ))}
      <button type="button" className="media-ask" onClick={() => openContact({ category: "온드미디어·콘텐츠 광고", message: "채널 출연·광고 관련 문의드려요.\n" })}>
        <span className="ico">
          <Icon name="mic" size={26} />
        </span>
        <strong>채널 출연·광고 문의</strong>
        <small>강사·기업 인터뷰, 브랜디드 콘텐츠, 출연 광고</small>
        <span className="more">
          상담하기 <Arrow />
        </span>
      </button>
    </div>
  );
}

/* ───────── 05. 서비스 6가지 ───────── */
const SERVICES: Array<{ n: string; en: string; title: string; desc: string; tags: string; short: string; icon: IconName; act: Act }> = [
  { n: "01", en: "PRODUCT & MODEL", title: "제품·모델 촬영", desc: "상세페이지·광고·SNS용 제품 컷과 모델 컷. 원하는 규격으로 납품.", tags: "제품 연출 · 모델 화보 · 누끼", short: "상세페이지·광고 컷", icon: "camera", act: { quote: ["제품 연출", "모델 화보"] } },
  { n: "02", en: "SHORT-FORM", title: "숏폼·SNS 영상", desc: "릴스·틱톡·쇼츠 광고 소재를 촬영부터 편집까지.", tags: "릴스 · 틱톡 · 쇼츠", short: "릴스·틱톡·쇼츠 광고", icon: "phone", act: { quote: ["숏폼·SNS 영상"] } },
  { n: "03", en: "BRAND FILM", title: "브랜드필름·TVC", desc: "시네마 카메라 촬영부터 편집·컬러·후반까지.", tags: "브랜드필름 · TVC · 광고 영상", short: "시네마 촬영부터 후반까지", icon: "film", act: { quote: ["브랜드필름·TVC"] } },
  { n: "04", en: "BRAND DESIGN", title: "브랜딩·패키지·웹", desc: "네이밍과 로고부터 패키지, 상세페이지, 홈페이지까지 하나의 브랜드로.", tags: "네이밍 · 로고 · 패키지 · 웹", short: "로고·패키지·상세페이지·웹", icon: "layers", act: { contact: "브랜딩·디자인·웹 구축" } },
  { n: "05", en: "OWNED MEDIA", title: "온드미디어·콘텐츠 광고", desc: "강사와 기업의 이야기를 유튜브 콘텐츠로 만들어 전달합니다.", tags: "인터뷰 · 출연 광고 · 채널 운영", short: "유튜브 출연·인터뷰 광고", icon: "play", act: { contact: "온드미디어·콘텐츠 광고" } },
  { n: "06", en: "LIVE & STUDIO", title: "스튜디오·라이브 송출", desc: "전문 촬영 환경에서 강의와 라이브커머스를 실시간으로 송출합니다.", tags: "라이브 강의 · 라이브커머스 · 대관", short: "라이브 강의·커머스 송출", icon: "broadcast", act: { contact: "스튜디오·라이브 송출" } },
];

export function ServiceGrid() {
  const act = useAct();
  const { openContact } = useSiteUI();
  return (
    <>
      <div className="svc6">
        {SERVICES.map((s) => (
          <button key={s.n} type="button" className="svc6-card" onClick={() => act(s.act, s.title)}>
            <span className="top">
              <span className="ico">
                <Icon name={s.icon} size={26} />
              </span>
              <span className="no">{s.n}</span>
            </span>
            <span className="en">{s.en}</span>
            <strong>{s.title}</strong>
            <span className="ds">{s.desc}</span>
            <span className="bt">
              <span>{s.tags}</span>
              <span className="go">{"quote" in s.act ? "견적 받기" : "상담하기"} ↗</span>
            </span>
          </button>
        ))}
      </div>
      {/* 휴대폰: 한 줄 목록 */}
      <div className="msvc">
        {SERVICES.map((s) => (
          <button key={s.n} type="button" onClick={() => act(s.act, s.title)}>
            <span>
              <strong>{s.title}</strong>
              <small>{s.short}</small>
            </span>
            <em>{"quote" in s.act ? "견적 받기 →" : "상담하기 →"}</em>
          </button>
        ))}
      </div>
      <div className="svc-callout">
        <span>
          <strong>여러 작업이 필요한가요?</strong> 기획부터 제작, 운영까지 한 번에 상담해 보세요.
        </span>
        <button type="button" onClick={() => openContact({ category: "통합 프로젝트" })}>
          통합 프로젝트 문의 →
        </button>
      </div>
    </>
  );
}

/* ───────── 06. 라이브 & 스튜디오 서비스 ───────── */
const LIVE: Array<{ icon: IconName; t: string; d: string }> = [
  { icon: "studio", t: "스튜디오 대관", d: "사진·영상 제작 공간" },
  { icon: "monitor", t: "라이브 강의", d: "온라인 교육·웨비나 송출" },
  { icon: "cart", t: "라이브커머스", d: "상품 소개·방송 송출" },
  { icon: "mic", t: "인터뷰·팟캐스트", d: "콘텐츠 녹화·편집" },
];

export function LiveCards() {
  const { openContact } = useSiteUI();
  return (
    <div className="live-grid">
      {LIVE.map((l) => (
        <button key={l.t} type="button" className="live-card" onClick={() => openContact({ category: "스튜디오·라이브 송출", message: `${l.t} 관련 문의드려요.\n` })}>
          <span className="ico">
            <Icon name={l.icon} size={24} />
          </span>
          <span className="tx">
            <strong>{l.t}</strong>
            <small>{l.d}</small>
          </span>
          <span className="go" aria-hidden="true">
            <Arrow />
          </span>
        </button>
      ))}
    </div>
  );
}

export function StudioAsk() {
  const { openContact } = useSiteUI();
  return (
    <button type="button" className="textbtn" onClick={() => openContact({ category: "스튜디오·라이브 송출" })}>
      스튜디오·라이브 문의 →
    </button>
  );
}

/* ───────── 마지막 레드 배너 버튼 ───────── */
export function CtaButtons() {
  const { openQuote, openContact } = useSiteUI();
  return (
    <div className="cta-btns">
      <button type="button" className="btn btn-white" onClick={() => openQuote({ from: "cta" })}>
        1분 견적 받기
      </button>
      <button type="button" className="btn btn-ghost-light" onClick={() => openContact({ category: "통합 프로젝트" })}>
        프로젝트 상담하기 →
      </button>
    </div>
  );
}
