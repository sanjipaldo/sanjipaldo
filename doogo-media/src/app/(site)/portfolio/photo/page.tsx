import type { Metadata } from "next";
import PortfolioPage from "@/components/site/PortfolioPage";
import { listPortfolio } from "@/lib/portfolio";

export const metadata: Metadata = { title: "사진 포트폴리오" };

export default async function PhotoPortfolio() {
  const items = await listPortfolio("photo");
  return <PortfolioPage kind="photo" items={items} />;
}
