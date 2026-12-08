import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { listPortfolio } from "@/lib/portfolio";
import { BIZ_ORDER, BIZ_PAGES, type BizPage, type BizSlug } from "@/lib/business";
import { CHANNELS, VIDEOS, channelOf, videoThumb } from "@/lib/channels";
import { PACKAGE_MORE, SERVICE_MORE, SERVICE_VIDEO } from "@/lib/business-more";
import { publicUrl } from "@/lib/seo";
import HeroMedia from "./HeroMedia";
import { FaqList } from "./HomeBits";
import { FilmGrid, HomePhotoSection } from "./Portfolio";
import { Icon, YtMark } from "./Biz";
import { ApplyButton, ApplyForm, LandingProvider, LpTabs, PackageCards, ServiceCards, VideoGrid } from "./Landing";
import SpecialBanner from "./SpecialBanner";

/** 브랜드 경험: 두고그룹이 직접 운영하는 브랜드 */
const GROUP_BRANDS: Array<{ name: string; desc: string; href: string }> = [
  { name: "DOOGOBIO", desc: "건강식품 B2B·OEM", href: "https://www.doogobio.com/" },
  { name: "MAURINZ", desc: "뉴질랜드 건강식품", href: "https://maurinz.co.kr/" },
  { name: "ONEDAYCORE", desc: "캐나다 건강식품", href: "https://www.onedaycore.com/" },
  { name: "DOOGO CLASS", desc: "온라인 교육 플랫폼", href: "https://www.doogoclass.com" },
  { name: "DOOGOFOOD", desc: "식품 도매 플랫폼", href: "https://www.doogofood.com" },
  { name: "DOOGO CONNECT", desc: "소량 OEM 플랫폼", href: "https://www.doogoconnect.com/" },
];

/** 발행 영상 종류 → 상담 신청서에 체크할 서비스 */
const KIND_SERVICE: Record<string, string> = {
  "사장님 인터뷰": "기업·대표 인터뷰",
  "기업 소개": "기업·대표 인터뷰",
  "서비스 리뷰": "브랜디드 콘텐츠",
  "브랜디드 콘텐츠": "브랜디드 콘텐츠",
  "실전 사용편": "브랜디드 콘텐츠",
  "강의형 콘텐츠": "강사·전문가 출연 광고",
};

const STUDIO_FALLBACK = ["/media/studio/horizon.jpg", "/media/studio/makeup.jpg", "/media/studio/lounge.jpg", "/media/studio/elevator.jpg"];

function Heading({ kicker, title, side, light }: { kicker: string; title: string[] | string; side?: string; light?: boolean }) {
  const lines = Array.isArray(title) ? title : [title];
  return (
    <div className={`lp-head${light ? " light" : ""}`}>
      <div className="t">
        <p className="kicker red">{kicker}</p>
        <h2 className="h2">
          {lines.map((l, i) => (
            <span key={i}>
              {l}
              {i < lines.length - 1 && <br />}
            </span>
          ))}
        </h2>
      </div>
      {side && <p className="side">{side}</p>}
    </div>
  );
}

export default async function BizLanding({ slug }: { slug: BizSlug }) {
  const b = BIZ_PAGES[slug];
  const s = await getSettings();
  const url = publicUrl();
  const others = BIZ_ORDER.filter((x) => x !== slug).map((x) => BIZ_PAGES[x]);
  const info = {
    slug,
    en: b.en,
    ko: b.ko,
    category: b.category,
    cta: b.hero.cta,
    services: [...b.services.items.map((i) => i.t), "아직 잘 모르겠어요"],
    packages: b.packages.map((p) => `${p.en} · ${p.t}`),
  };
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Service",
        "@id": `${url}/${slug}#service`,
        name: `${b.en} ${b.ko}`,
        serviceType: b.ko,
        description: b.meta.description,
        provider: { "@id": `${url}/#organization` },
        areaServed: { "@type": "Country", name: "대한민국" },
        url: `${url}/${slug}`,
        hasOfferCatalog: {
          "@type": "OfferCatalog",
          name: `${b.ko} 서비스`,
          itemListElement: b.services.items.map((i) => ({ "@type": "Offer", itemOffered: { "@type": "Service", name: i.t, description: i.d } })),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "홈", item: url },
          { "@type": "ListItem", position: 2, name: "사업 소개", item: `${url}/#business` },
          { "@type": "ListItem", position: 3, name: b.en, item: `${url}/${slug}` },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: b.faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
      },
    ],
  };

  return (
    <LandingProvider biz={info}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <div className={`lp lp-${slug}`}>
        {/* 1. 히어로 */}
        <section className={`lp-hero${b.hero.light ? " light" : ""}`}>
          {b.hero.video && s.hero_video_url ? (
            <HeroMedia videoUrl={s.hero_video_url} posterUrl={s.hero_poster_url || b.hero.img} />
          ) : (
            <div className="lp-hero-bg" aria-hidden="true">
              <img src={b.hero.img} alt="" />
            </div>
          )}
          <div className="lp-hero-tint" aria-hidden="true" />
          <div className="wrap">
            <nav className="crumb" aria-label="현재 위치">
              <Link href="/">HOME</Link>
              <span>/</span>
              <Link href="/#business">OUR BUSINESS</Link>
              <span>/</span>
              <b>{b.en}</b>
            </nav>
            <p className="eyebrow">{b.hero.eyebrow}</p>
            <h1>
              {b.hero.title[0]}
              <br />
              {b.hero.title[1]}
            </h1>
            <p className="lead">{b.hero.lead}</p>
            <div className="btns">
              <ApplyButton className="btn btn-primary">{b.hero.cta} →</ApplyButton>
              <a className={`btn ${b.hero.light ? "btn-ghost" : "btn-ghost-light"}`} href={b.hero.sub.href}>
                {b.hero.sub.label}
              </a>
            </div>
            <ul className="chips">
              {b.hero.chips.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
          <span className="serial" aria-hidden="true">
            {b.no}
          </span>
        </section>

        <LpTabs worksLabel={slug === "owned-media" ? "운영 채널" : slug === "live-studio" ? "스튜디오" : slug === "brand-creative" ? "브랜드 경험" : "실제 사례"} />

        {/* 2. 고민 공감 → 해결 */}
        <section className="sec lp-pain">
          <div className="wrap">
            <p className="kicker red">WHY YOU NEED US</p>
            <h2 className="h2">{b.pains.title}</h2>
            <ol className="pains">
              {b.pains.items.map((p, i) => (
                <li key={p.t}>
                  <span className="q">Q{i + 1}</span>
                  <strong>{p.t}</strong>
                  <p>{p.d}</p>
                </li>
              ))}
            </ol>
            <div className="answer">
              <img src="/brand/logo.webp" alt="" className="mk" width={60} height={24} />
              <p>{b.pains.answer}</p>
              <ApplyButton className="textbtn">무료로 상담 받아보기 →</ApplyButton>
            </div>
          </div>
        </section>

        {/* 3. 서비스 */}
        <section className="sec lp-sec" id="services">
          <div className="wrap">
            <Heading kicker="OUR SERVICES" title={b.services.title} side={b.services.sub} />
            <ServiceCards kicker={b.en} items={b.services.items.map((it) => ({ ...it, more: SERVICE_MORE[it.t], video: SERVICE_VIDEO[it.t] }))} />
          </div>
        </section>

        {/* 4. 실제 사례 */}
        <section className="sec soft lp-sec" id="works">
          <div className="wrap">
            <Heading kicker={b.proof.kicker} title={b.proof.title} side={b.proof.sub} />
            <Proof b={b} studio={[1, 2, 3, 4].map((i) => ({ label: s[`studio_${i}_label` as keyof typeof s] as string, image: (s[`studio_${i}_image` as keyof typeof s] as string) || STUDIO_FALLBACK[i - 1] }))} studioSub={s.studio_sub} />
            {b.proof.note && <p className="lp-note">* {b.proof.note}</p>}
          </div>
        </section>

        {/* 5. 왜 두고미디어 */}
        <section className="sec lp-sec lp-why-sec">
          <div className="wrap">
            <Heading kicker="WHY DOOGO MEDIA" title={["왜 두고미디어와", "함께해야 할까요?"]} />
            <div className="lp-why">
              {b.why.map((w) => (
                <div key={w.t} className="lp-why-card">
                  <span className="ico">
                    <Icon name={w.icon} size={64} />
                  </span>
                  {w.n && <b className="n">{w.n}</b>}
                  <strong>{w.t}</strong>
                  <p>{w.d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 6. 진행 방식 */}
        <section className="sec lp-flow" id="process">
          <div className="wrap">
            <Heading kicker="OUR PROCESS" title={b.process.title} side="프로젝트 목적에 맞춰 단계별 진행 범위를 명확하게 협의합니다." light />
            <ol className="lp-steps" style={{ ["--n" as string]: b.process.steps.length }}>
              {b.process.steps.map((st, i) => (
                <li key={st.t}>
                  <span className="ico">
                    <Icon name={st.icon} size={46} />
                  </span>
                  <b>STEP 0{i + 1}</b>
                  <strong>{st.t}</strong>
                  <p>{st.d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 7. 패키지 */}
        <section className="sec lp-sec" id="packages">
          <div className="wrap">
            <Heading kicker="PROJECT PACKAGES" title="필요한 작업만, 또는 한 번에." side="프로젝트 규모와 요청 범위에 맞춰 맞춤 견적을 제안합니다." />
            <PackageCards items={b.packages.map((p) => ({ ...p, more: PACKAGE_MORE[`${slug}:${p.en}`] }))} />
            <p className="lp-note">
              * 패키지는 서비스 구성 예시입니다. 가격·일정·세부 범위는 상담 후 확정합니다.
              {slug === "production" && (
                <>
                  {" "}
                  <Link href="/price" className="inl">
                    견적표에서 예상 견적 바로 계산하기 →
                  </Link>
                </>
              )}
            </p>
          </div>
        </section>

        {/* 8. FAQ */}
        <section className="sec soft lp-sec" id="faq">
          <div className="wrap lp-faq">
            <div>
              <p className="kicker red">FAQ</p>
              <h2 className="h2">자주 묻는 질문</h2>
              <p className="sub">시작하기 전에 확인해 보세요. 더 궁금한 점은 상담 신청서에 남겨주세요.</p>
            </div>
            <div className="faq">
              <FaqList items={b.faqs} />
            </div>
          </div>
        </section>

        {/* 9. 상담 신청 */}
        <section className="sec lp-apply" id="apply">
          <div className="wrap">
            <div className="box">
              <div className="pitch">
                <p className="kicker">LET&apos;S START A PROJECT</p>
                <h2>
                  {b.apply.title[0]}
                  <br />
                  {b.apply.title[1]}
                </h2>
                <p className="sub">{b.apply.sub}</p>
                <ul className="pts">
                  <li>
                    <Icon name="chat" size={30} /> 담당자가 직접 확인 후 이메일 답변
                  </li>
                  <li>
                    <Icon name="target" size={30} /> 예산 미정이어도 상담 가능
                  </li>
                  <li>
                    <Icon name="growth" size={30} /> 다른 사업부와 통합 진행 가능
                  </li>
                </ul>
                <p className="sig">WE CREATE. WE CONNECT. WE GROW.</p>
              </div>
              <ApplyForm placeholder={b.apply.placeholder} btn={b.apply.btn} />
            </div>
          </div>
        </section>

        {/* 10. 다른 사업 */}
        <section className="sec lp-more">
          <div className="wrap">
            <div className="lp-more-head">
              <div>
                <p className="kicker red">MORE BUSINESS</p>
                <h2 className="h2">다른 사업도 만나보세요.</h2>
              </div>
              <Link href="/" className="morelink">
                메인 홈페이지 →
              </Link>
            </div>
            <div className="lp-more-grid">
              {others.map((o) => (
                <Link key={o.slug} href={`/${o.slug}`} className="lp-more-card">
                  <img src={o.hero.img} alt="" loading="lazy" />
                  <span className="in">
                    <em>{o.no}</em>
                    <strong>{o.en}</strong>
                    <small>{o.ko}</small>
                  </span>
                </Link>
              ))}
            </div>
            <SpecialBanner compact />
          </div>
        </section>
      </div>
    </LandingProvider>
  );
}

/* ───────── 사업부별 실제 사례 ───────── */
async function Proof({ b, studio, studioSub }: { b: BizPage; studio: Array<{ label: string; image: string }>; studioSub: string }) {
  if (b.slug === "production") {
    const [films, photos] = await Promise.all([listPortfolio("film", { featuredOnly: true }), listPortfolio("photo", { featuredOnly: true })]);
    return (
      <div className="lp-works">
        <div className="pf-sub">
          <span className="lbl">
            <em className="g">01</em>FILM
          </span>
          <Link className="morelink" href="/portfolio/film">
            영상 전체 보기 →
          </Link>
        </div>
        <FilmGrid items={films.slice(0, 6)} home />
        <div style={{ marginTop: 56 }}>
          <HomePhotoSection items={photos.slice(0, 8)} />
          <div className="pf-more d-flex">
            <Link className="morelink" href="/portfolio/photo">
              사진 전체 보기
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (b.slug === "owned-media") {
    return (
      <>
        <div className="lp-ch">
          {CHANNELS.map((c) => (
            <a key={c.id} href={c.href} target="_blank" rel="noopener noreferrer" className="lp-ch-card" aria-label={`${c.name} 유튜브 채널 보기 (새 창)`}>
              <span className="bn">
                <img src={c.banner} alt={`${c.name} 유튜브 채널 배너 - ${c.tagline}`} loading="lazy" />
              </span>
              <span className="body">
                <img className="av" src={c.avatar} alt={`${c.name} 채널 프로필`} width={72} height={72} loading="lazy" />
                <span className="nm">
                  <strong>
                    <YtMark /> {c.name}
                  </strong>
                  <em>{c.handle}</em>
                </span>
                <span className="d">{c.desc}</span>
                <span className="tp">
                  {c.topics.map((t) => (
                    <i key={t}>#{t}</i>
                  ))}
                </span>
                <span className="more">유튜브에서 채널 보기 ↗</span>
              </span>
            </a>
          ))}
        </div>
        <h3 className="lp-sub-t">채널에 실제로 발행된 영상</h3>
        <VideoGrid
          items={VIDEOS.slice(0, 8).map((v) => {
            const c = channelOf(v.channel);
            return { id: v.id, title: v.title, kind: v.kind, channel: c.name, avatar: c.avatar, thumb: videoThumb(v.id), service: KIND_SERVICE[v.kind] };
          })}
        />
      </>
    );
  }

  if (b.slug === "brand-creative") {
    return (
      <>
        <div className="lp-brands">
          {GROUP_BRANDS.map((g) => (
            <a key={g.name} href={g.href} target="_blank" rel="noopener noreferrer" className="lp-brand">
              <strong>{g.name}</strong>
              <small>{g.desc}</small>
              <span aria-hidden="true">↗</span>
            </a>
          ))}
        </div>
        <h3 className="lp-sub-t">하나의 흐름으로 이어지는 브랜드 작업</h3>
        <ol className="lp-chain">
          {[...b.services.items.map((it) => ({ icon: it.icon, t: it.t, en: it.en })), { icon: "camera" as const, t: "촬영·콘텐츠", en: "PRODUCTION" }].map((it, i) => (
            <li key={it.t}>
              <span className="ico">
                <Icon name={it.icon} size={34} />
              </span>
              <small>{String(i + 1).padStart(2, "0")} · {it.en}</small>
              <strong>{it.t}</strong>
            </li>
          ))}
        </ol>
      </>
    );
  }

  // live-studio
  return (
    <>
      <div className="lp-studio">
        {studio.map((st, i) => (
          <figure key={i} className={i === 0 ? "big" : ""}>
            <img src={st.image} alt={`두고미디어 가산 스튜디오 - ${st.label}`} loading="lazy" />
            <figcaption>{st.label}</figcaption>
          </figure>
        ))}
      </div>
      <div className="lp-spec">
        <div>
          <span className="ico">
            <Icon name="measure" size={52} />
          </span>
          <b>규모</b>
          <span className="v">50평 자체 스튜디오</span>
        </div>
        <div>
          <span className="ico">
            <Icon name="pin" size={52} />
          </span>
          <b>위치</b>
          <span className="v">서울 금천구 가산디지털단지</span>
        </div>
        <div>
          <span className="ico">
            <Icon name="softbox" size={52} />
          </span>
          <b>시설</b>
          <span className="v">{studioSub}</span>
        </div>
        <div>
          <span className="ico">
            <Icon name="calendar" size={52} />
          </span>
          <b>일정</b>
          <span className="v">
            <Link href="/schedule" className="inl">
              촬영 일정에서 빈 날짜 확인{"\u00a0"}→
            </Link>
          </span>
        </div>
      </div>
    </>
  );
}
