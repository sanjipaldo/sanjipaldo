import type { Metadata } from "next";
import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { listPortfolio } from "@/lib/portfolio";
import { placeholderGradient } from "@/lib/portfolio-shared";
import { faqGroups, PROCESS_STEPS } from "@/lib/content";
import HeroMedia from "@/components/site/HeroMedia";
import { FaqTabs, HeroButtons } from "@/components/site/HomeBits";
import { BusinessCards, CtaButtons, GrowthCards, LaunchCards, LaunchCta, LiveCards, MediaChannels, ServiceGrid, StudioAsk } from "@/components/site/Biz";
import { FilmGrid, HomePhotoSection } from "@/components/site/Portfolio";
import SpecialBanner from "@/components/site/SpecialBanner";

export const metadata: Metadata = { alternates: { canonical: "/" } };

/** 두고그룹 브랜드 (링크가 있는 곳만 연결) */
const GROUP: Array<{ name: string; href?: string }> = [
  { name: "DOOGO GROUP", href: "https://www.doogogroup.com/" },
  { name: "DOOGOBIO", href: "https://www.doogobio.com/" },
  { name: "DOOGO CLASS", href: "https://www.doogoclass.com/" },
  { name: "RealNZ" },
  { name: "MauriNZ", href: "https://maurinz.co.kr/" },
  { name: "ON U" },
  { name: "MONCROSS" },
];

export default async function HomePage() {
  const [s, films, photos] = await Promise.all([
    getSettings(),
    listPortfolio("film", { featuredOnly: true }),
    listPortfolio("photo", { featuredOnly: true }),
  ]);

  const logos = s.client_logos
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const studio = [1, 2, 3, 4].map((i) => ({
    label: s[`studio_${i}_label` as keyof typeof s] as string,
    image: s[`studio_${i}_image` as keyof typeof s] as string,
  }));
  const stats = [
    [s.stat1_value, s.stat1_label],
    [s.stat2_value, s.stat2_label],
    [s.stat3_value, s.stat3_label],
  ].filter(([v]) => v);

  return (
    <>
      {/* 히어로 */}
      <section className="hero">
        <HeroMedia videoUrl={s.hero_video_url} posterUrl={s.hero_poster_url} />
        <div className="hero-tint" aria-hidden="true" />
        <p className="hero-sign" aria-hidden="true">
          WE CREATE.
          <br />
          WE CONNECT.
          <br />
          WE GROW.
        </p>
        <div className="wrap">
          <p className="kick">{s.hero_kicker}</p>
          <h1>{s.hero_title}</h1>
          <p className="lead">
            <span className="d-only">{s.hero_sub}</span>
            <span className="m-only">{s.hero_sub_short || s.hero_sub}</span>
          </p>
          {s.hero_note && <p className="note">{s.hero_note}</p>}
          <HeroButtons />
          {stats.length > 0 && (
            <div className="stats">
              {stats.map(([v, l]) => (
                <div key={v}>
                  <b>{v}</b>
                  <span>{l}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 휴대폰: 히어로 아래 수치 카드 */}
      {stats.length > 0 && (
        <div className="mstats" aria-hidden="true">
          {stats.map(([v, l]) => (
            <div key={v}>
              <b>{v}</b>
              <span>{l}</span>
            </div>
          ))}
        </div>
      )}

      {/* 두고그룹 브랜드 */}
      <div className="group-line" aria-label="두고그룹 브랜드">
        <div className="wrap">
          <span className="lbl">두고그룹 브랜드</span>
          <div className="names">
            {GROUP.map((g) =>
              g.href ? (
                <a key={g.name} href={g.href} target="_blank" rel="noopener noreferrer">
                  {g.name}
                </a>
              ) : (
                <span key={g.name}>{g.name}</span>
              ),
            )}
          </div>
        </div>
      </div>

      {/* 고객사 로고 */}
      <section className="clients" aria-label="함께한 브랜드">
        <p>{s.clients_title}</p>
        <div className="marquee">
          <div className="marquee-track">
            {[0, 1].map((dup) =>
              (logos.length ? logos : Array.from({ length: 8 }, () => "")).map((l, i) =>
                !l ? (
                  <span className="ph" key={`${dup}-${i}`} aria-hidden={dup === 1}>
                    CLIENT LOGO
                  </span>
                ) : /^(https?:)?\/\//.test(l) || l.startsWith("/") ? (
                  <img key={`${dup}-${i}`} src={l} alt="" loading="lazy" aria-hidden={dup === 1} />
                ) : (
                  <span className="lt" key={`${dup}-${i}`} aria-hidden={dup === 1}>
                    {l}
                  </span>
                ),
              ),
            )}
          </div>
        </div>
      </section>

      {/* 4가지 핵심 사업 */}
      <section className="sec" id="business">
        <div className="wrap">
          <div className="sec-head v4">
            <div className="t">
              <p className="kicker red">OUR BUSINESS</p>
              <h2 className="h2">
                두고미디어의
                <br />
                4가지 핵심 사업
              </h2>
            </div>
            <p className="side">
              브랜딩부터 콘텐츠 제작, 미디어 운영, 라이브 방송까지
              <br className="d-br" /> 비즈니스에 필요한 모든 크리에이티브를 한 곳에서 제공합니다.
            </p>
          </div>
          <BusinessCards />
          <SpecialBanner />
        </div>
      </section>

      {/* 포트폴리오 */}
      <section className="sec" id="portfolio">
        <div className="wrap">
          <div className="sec-head">
            <div className="t">
              <p className="kicker">PORTFOLIO</p>
              <h2 className="h2">Selected Works</h2>
            </div>
            <div className="pf-jump">
              <a className="pill" href="#film">
                영상 작업 ↓
              </a>
              <a className="pill" href="#photo">
                사진 작업 ↓
              </a>
            </div>
          </div>
          <div id="film" style={{ scrollMarginTop: 90 }}>
            <div className="pf-sub">
              <span className="lbl">
                <em className="g">01</em>FILM
              </span>
              <Link className="morelink" href="/portfolio/film">
                영상 전체 보기 →
              </Link>
            </div>
            <FilmGrid items={films} home />
          </div>
          <div id="photo" style={{ marginTop: 80, scrollMarginTop: 90 }}>
            <HomePhotoSection items={photos} />
            <div className="pf-more d-flex">
              <Link className="morelink" href="/portfolio/photo">
                사진 전체 보기
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 통합 성장 프로세스 */}
      <section className="sec grow" id="growth">
        <img className="grow-lens" src="/media/biz/lens.webp" alt="" aria-hidden="true" loading="lazy" />
        <div className="wrap">
          <div className="sec-head v4">
            <div className="t">
              <p className="kicker red">OUR PROCESS</p>
              <h2 className="h2">
                통합 성장 프로세스
                <br />
                브랜드의 시작부터 성장까지.
              </h2>
            </div>
            <p className="side">
              기획부터 제작, 미디어 운영, 성과 확장까지.
              <br className="d-br" /> 브랜드에 필요한 모든 과정을 하나의 흐름으로 연결합니다.
            </p>
          </div>
          <GrowthCards />
        </div>
      </section>

      {/* 아이디어에서 출시까지 */}
      <section className="sec" id="branding">
        <div className="wrap">
          <div className="sec-head v4">
            <div className="t">
              <p className="kicker red">BRAND FROM ZERO</p>
              <h2 className="h2">
                아이디어에서 출시까지,
                <br />
                브랜드를 함께 만듭니다.
              </h2>
            </div>
            <p className="side">
              하나의 아이디어를 브랜드로, 브랜드의 이야기를 콘텐츠로.
              <br className="d-br" /> 비즈니스의 시작부터 성장까지 두고미디어가 함께합니다.
            </p>
            <LaunchCta />
          </div>
          <LaunchCards />
        </div>
      </section>

      {/* 온드미디어 채널 */}
      <section className="sec soft media" id="media">
        <div className="wrap media-wrap">
          <div className="media-head">
            <p className="kicker red">OUR MEDIA</p>
            <h2 className="h2">
              두고미디어의
              <br />
              온드미디어 채널
            </h2>
            <p>
              콘텐츠로 브랜드를 알리고,
              <br />
              새로운 고객과 연결합니다.
            </p>
          </div>
          <MediaChannels />
        </div>
      </section>

      {/* 서비스 */}
      <section className="sec soft" id="services">
        <div className="wrap">
          <div className="sec-head">
            <div className="t">
              <p className="kicker red">FLEXIBLE SERVICES</p>
              <h2 className="h2">필요한 작업만 골라도 돼요</h2>
              <p className="sub">단일 작업부터 통합 프로젝트까지, 필요한 만큼 함께합니다.</p>
            </div>
            <Link className="morelink" href="/price">
              견적표·단가 보기 →
            </Link>
          </div>
          <ServiceGrid />
        </div>
      </section>

      {/* 스튜디오 */}
      <section className="sec" id="studio">
        <div className="wrap">
          <div className="studio-head">
            <div className="t" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <p className="kicker red">LIVE &amp; STUDIO</p>
              <h2 className="h2">{s.studio_title}</h2>
            </div>
            <div className="r">
              {s.studio_sub}
              <br />
              {s.studio_note}
              <br />
              <StudioAsk />
            </div>
          </div>
          <div className="studio-grid">
            {studio.map((st, i) => (
              <figure key={i} style={st.image ? undefined : { background: placeholderGradient(i + 3) }}>
                {st.image ? <img src={st.image} alt={st.label} loading="lazy" /> : null}
                <figcaption>{st.label}</figcaption>
              </figure>
            ))}
          </div>
          <LiveCards />
        </div>
      </section>

      {/* 진행 방식 */}
      <section className="sec soft" id="process">
        <div className="wrap">
          <div className="sec-head">
            <div className="t">
              <p className="kicker red">PROCESS</p>
              <h2 className="h2">문의부터 납품까지</h2>
            </div>
          </div>
          <div className="steps">
            {PROCESS_STEPS.map((p) => (
              <div className="step" key={p.n}>
                <span className="n">{p.n}</span>
                <h3>{p.t}</h3>
                <p>{p.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 소개 */}
      <section className="sec" id="about">
        <div className="wrap">
          <div className="about">
            <p className="kicker red">ABOUT</p>
            <h2 className="h2">{s.about_title}</h2>
            {s.about_body
              .split(/\n\s*\n/)
              .filter(Boolean)
              .map((p, i) => (
                <p className="body" key={i}>
                  {p}
                </p>
              ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="sec" id="faq" style={{ paddingTop: 20 }}>
        <div className="wrap">
          <div className="faq">
            <p className="kicker red">FAQ</p>
            <h2 className="h2">자주 묻는 질문</h2>
            <FaqTabs groups={faqGroups(s)} />
          </div>
        </div>
      </section>

      {/* CTA */}
      <div className="wrap">
        <div className="cta-band">
          <div>
            <h2>
              지금, 당신의 브랜드를
              <br />
              두고미디어와 함께 시작하세요.
            </h2>
            <p>예산 미정이어도 괜찮아요. 견적표부터 받아보고 결정하셔도 돼요.</p>
            <p className="sig">WE CREATE. WE CONNECT. WE GROW.</p>
          </div>
          <CtaButtons />
        </div>
      </div>
    </>
  );
}
