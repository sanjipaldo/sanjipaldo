import type { Metadata } from "next";
import PortfolioPage from "@/components/site/PortfolioPage";
import { listPortfolio } from "@/lib/portfolio";

export const metadata: Metadata = { title: "영상 포트폴리오" };

export default async function FilmPortfolio() {
  const items = await listPortfolio("film");
  return <PortfolioPage kind="film" items={items} />;
}
