import Link from "next/link";
import type { PortfolioItem } from "@/lib/portfolio-shared";
import { FILM_CATEGORIES, PHOTO_CATEGORIES } from "@/lib/portfolio-shared";
import { FilmGrid, PhotoGrid } from "./Portfolio";
import { QuoteButton } from "./SiteUI";

export default function PortfolioPage({ kind, items }: { kind: "film" | "photo"; items: PortfolioItem[] }) {
  const film = kind === "film";
  return (
    <>
      <section className="phead">
        <div className="wrap">
          <Link className="crumb" href="/">
            ← 홈
          </Link>
          <p className="kicker">PORTFOLIO</p>
          <h1 className="h2" style={{ fontSize: 44 }}>
            {film ? "Film" : "Photo"}
          </h1>
          <div style={{ display: "flex", gap: 8 }}>
            <Link className={`pill${film ? " on" : ""}`} href="/portfolio/film">
              영상
            </Link>
            <Link className={`pill${!film ? " on" : ""}`} href="/portfolio/photo">
              사진
            </Link>
          </div>
        </div>
      </section>
      <section style={{ padding: "26px 0 90px" }}>
        <div className="wrap">
          {film ? (
            <FilmGrid items={items} categories={FILM_CATEGORIES} pageSize={24} ctaEvery={9} ctaText="이런 영상이 필요하다면, 1분이면 견적표를 받아볼 수 있어요" />
          ) : (
            <PhotoGrid items={items} categories={PHOTO_CATEGORIES} pageSize={24} ctaEvery={12} ctaText="보고 계신 작업과 비슷한 톤으로 견적을 알아보세요" />
          )}
        </div>
      </section>
      <div className="wrap">
        <div className="cta-band">
          <div>
            <h2>{film ? "이런 영상이 필요하신가요?" : "마음에 드는 작업이 있으셨나요?"}</h2>
            <p>{film ? "영상" : "사진"}을 누르고 ‘이 작업으로 문의하기’를 누르면 그 작업을 참고해서 견적을 받아볼 수 있어요.</p>
          </div>
          <QuoteButton className="btn btn-white" from={`portfolio-${kind}`}>
            1분 견적 받기
          </QuoteButton>
        </div>
      </div>
    </>
  );
}
