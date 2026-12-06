import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import PortfolioPage from "@/components/site/PortfolioPage";
import { listPortfolio } from "@/lib/portfolio";

export const metadata: Metadata = pageMeta(
  "영상 포트폴리오",
  "브랜드 필름, 광고 영상, 숏폼·릴스까지. 두고미디어가 기획·촬영·편집한 광고 영상 작업을 확인해 보세요.",
  "/portfolio/film",
);

export default async function FilmPortfolio() {
  const items = await listPortfolio("film");
  return <PortfolioPage kind="film" items={items} />;
}
