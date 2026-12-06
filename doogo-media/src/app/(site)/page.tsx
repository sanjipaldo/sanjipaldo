import type { Metadata } from "next";
import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { listPortfolio } from "@/lib/portfolio";
import { placeholderGradient } from "@/lib/portfolio-shared";
import { faqItems, PROCESS_STEPS } from "@/lib/content";
import HeroMedia from "@/components/site/HeroMedia";
import { FaqList, HeroButtons, ServiceCards, ServiceList } from "@/components/site/HomeBits";
import { FilmGrid, HomePhotoSection } from "@/components/site/Portfolio";
import { QuoteButton } from "@/components/site/SiteUI";

export const metadata: Metadata = { alternates: { canonical: "/" } };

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

      {/* 서비스 */}
      <section className="sec soft" id="services">
        <div className="wrap">
          <div className="sec-head">
            <div className="t">
              <p className="eyebrow">서비스</p>
              <h2 className="h2">필요한 작업만 골라도 돼요</h2>
            </div>
            <Link className="morelink" href="/price">
              견적표·단가 보기 →
            </Link>
          </div>
          <ServiceCards />
          <ServiceList />
        </div>
      </section>

      {/* 스튜디오 */}
      <section className="sec" id="studio">
        <div className="wrap">
          <div className="studio-head">
            <div className="t" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <p className="eyebrow">스튜디오</p>
              <h2 className="h2">{s.studio_title}</h2>
            </div>
            <div className="r">
              {s.studio_sub}
              <br />
              {s.studio_note}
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
        </div>
      </section>

      {/* 진행 방식 */}
      <section className="sec soft" id="process">
        <div className="wrap">
          <div className="sec-head">
            <div className="t">
              <p className="eyebrow">진행 방식</p>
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
            <p className="eyebrow">소개</p>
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
            <h2 className="h2">자주 묻는 질문</h2>
            <FaqList items={faqItems(s)} />
          </div>
        </div>
      </section>

      {/* CTA */}
      <div className="wrap">
        <div className="cta-band">
          <div>
            <h2>아직 고민 중이라면, 견적표만 먼저 받아보세요</h2>
            <p>예산 미정이어도 괜찮아요. 받아보고 결정하셔도 돼요.</p>
          </div>
          <QuoteButton className="btn btn-white" from="cta">
            1분 견적 받기
          </QuoteButton>
        </div>
      </div>
    </>
  );
}
