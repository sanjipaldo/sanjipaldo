"use client";

import Link from "next/link";
import { useSiteUI } from "./SiteUI";
import { CHANNELS } from "@/lib/channels";

/* ───────── 3D 아이콘 (public/media/icons, 레드·화이트·블랙 재질) ───────── */
export type IconName =
  | "camera" | "phone" | "clapper" | "design" | "play" | "broadcast" | "target" | "growth"
  | "bulb" | "mic" | "monitor" | "bag" | "softbox" | "camcorder" | "megaphone" | "chat"
  | "measure" | "pin" | "calendar" | "clock";

export function Icon({ name, size = 26 }: { name: IconName; size?: number }) {
  return <img className="i3d" src={`/media/icons/${name}.webp`} width={size} height={size} alt="" aria-hidden="true" loading="lazy" decoding="async" />;
}

export function Arrow() {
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

/* ───────── 01. 4가지 핵심 사업 (카드를 누르면 사업부 랜딩페이지로) ───────── */
const BUSINESS: Array<{ id: string; en: string; ko: string; desc: string; img: string }> = [
  { id: "production", en: "PRODUCTION", ko: "사진·영상 제작", desc: "제품, 모델, 브랜드필름까지 완성도 높은 비주얼을 제작합니다.", img: "/media/biz/production.webp" },
  { id: "owned-media", en: "OWNED MEDIA", ko: "온드미디어·콘텐츠 광고", desc: "강사, 기업, 전문가의 이야기를 콘텐츠로 만들어 새로운 고객과 연결합니다.", img: "/media/biz/owned-media.webp" },
  { id: "brand-creative", en: "BRAND CREATIVE", ko: "브랜딩·디자인·웹 구축", desc: "아이디어부터 로고, 패키지, 상세페이지, 웹사이트까지 하나의 브랜드로 완성합니다.", img: "/media/biz/brand-creative.webp" },
  { id: "live-studio", en: "LIVE STUDIO", ko: "스튜디오·라이브 송출", desc: "온라인 강의, 라이브커머스, 웨비나까지 전문 스튜디오에서 생중계합니다.", img: "/media/biz/live-studio.webp" },
];

export function BusinessCards() {
  return (
    <div className="biz-grid">
      {BUSINESS.map((b, i) => (
        <Link key={b.id} href={`/${b.id}`} id={`biz-${b.id}`} className="biz-card" aria-label={`${b.en} ${b.ko} 사업 자세히 보기`}>
          <img src={b.img} alt="" loading="lazy" />
          <span className="in">
            <span className="no">0{i + 1}</span>
            <span className="en">{b.en}</span>
            <span className="ko">{b.ko}</span>
            <span className="ds">{b.desc}</span>
            <span className="more">자세히 보기</span>
          </span>
          <span className="go" aria-hidden="true">
            <Arrow />
          </span>
        </Link>
      ))}
    </div>
  );
}

/* ───────── 02. 통합 성장 프로세스 ───────── */
const GROWTH: Array<{ icon: IconName; t: string; s: string; d: string; en: string }> = [
  { icon: "target", t: "기획·컨설팅", s: "브랜드와 콘텐츠 전략 수립", d: "목표 고객과 시장을 분석하고 브랜드 방향 및 콘텐츠 전략을 설계합니다.", en: "PLANNING & CONSULTING" },
  { icon: "clapper", t: "촬영·제작", s: "사진·영상·디자인·개발", d: "제품·모델 촬영부터 디자인, 웹 구축까지 일관된 결과물을 제작합니다.", en: "PRODUCTION & CREATIVE" },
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
  { icon: "design", t: "디자인 구축", d: "브랜드 아이덴티티를 시각화하고 온·오프라인에 적용할 디자인을 구축합니다.", k: "로고 · 패키지 · 상세페이지 · 웹", img: "/media/biz/design.webp" },
  { icon: "camcorder", t: "콘텐츠 제작", d: "제품과 브랜드의 가치를 효과적으로 전달하는 사진·영상 콘텐츠를 제작합니다.", k: "제품 촬영 · 모델 촬영 · 광고 영상", img: "/media/biz/shoot.webp" },
  { icon: "megaphone", t: "런칭·운영", d: "미디어 콘텐츠와 라이브 방송을 통해 브랜드를 시장에 알리고 성장을 지원합니다.", k: "미디어 광고 · 라이브 방송 · 채널 운영", img: "/media/biz/launch.webp" },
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

/* ───────── 04. 온드미디어 채널 (실제 유튜브 배너·프로필) ───────── */
export function YtMark() {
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
        <a key={c.id} className="media-card" href={c.href} target="_blank" rel="noopener noreferrer" aria-label={`${c.name} 유튜브 채널 보기 (새 창)`}>
          <span className="media-th">
            <img src={c.banner} alt={`${c.name} 유튜브 채널 배너 - ${c.tagline}`} loading="lazy" style={{ objectPosition: `${c.bannerPos} 50%` }} />
            <span className="yt">
              <YtMark /> YouTube
            </span>
          </span>
          <span className="media-tx">
            <span className="who">
              <img className="av" src={c.avatar} alt={`${c.name} 채널 프로필`} width={44} height={44} loading="lazy" />
              <span>
                <strong>{c.name}</strong>
                <em>{c.handle}</em>
              </span>
            </span>
            <small>{c.tagline}</small>
            <span className="more">
              채널 보기 <Arrow />
            </span>
          </span>
        </a>
      ))}
      <Link className="media-ask" href="/owned-media">
        <span className="ico">
          <Icon name="mic" size={34} />
        </span>
        <strong>채널 출연·광고 문의</strong>
        <small>강사·기업 인터뷰, 브랜디드 콘텐츠, 출연 광고</small>
        <span className="more">
          온드미디어 자세히 보기 <Arrow />
        </span>
      </Link>
    </div>
  );
}

/* ───────── 05. 서비스 6가지 ───────── */
const SERVICES: Array<{ n: string; en: string; title: string; desc: string; tags: string; short: string; icon: IconName; act: Act }> = [
  { n: "01", en: "PRODUCT & MODEL", title: "제품·모델 촬영", desc: "상세페이지·광고·SNS용 제품 컷과 모델 컷. 원하는 규격으로 납품.", tags: "제품 연출 · 모델 화보 · 누끼", short: "상세페이지·광고 컷", icon: "camera", act: { quote: ["제품 연출", "모델 화보"] } },
  { n: "02", en: "SHORT-FORM", title: "숏폼·SNS 영상", desc: "릴스·틱톡·쇼츠 광고 소재를 촬영부터 편집까지.", tags: "릴스 · 틱톡 · 쇼츠", short: "릴스·틱톡·쇼츠 광고", icon: "phone", act: { quote: ["숏폼·SNS 영상"] } },
  { n: "03", en: "BRAND FILM", title: "브랜드필름·TVC", desc: "시네마 카메라 촬영부터 편집·컬러·후반까지.", tags: "브랜드필름 · TVC · 광고 영상", short: "시네마 촬영부터 후반까지", icon: "clapper", act: { quote: ["브랜드필름·TVC"] } },
  { n: "04", en: "BRAND DESIGN", title: "브랜딩·패키지·웹", desc: "네이밍과 로고부터 패키지, 상세페이지, 홈페이지까지 하나의 브랜드로.", tags: "네이밍 · 로고 · 패키지 · 웹", short: "로고·패키지·상세페이지·웹", icon: "design", act: { contact: "브랜딩·디자인·웹 구축" } },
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
  { icon: "softbox", t: "스튜디오 대관", d: "사진·영상 제작 공간" },
  { icon: "monitor", t: "라이브 강의", d: "온라인 교육·웨비나 송출" },
  { icon: "bag", t: "라이브커머스", d: "상품 소개·방송 송출" },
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
