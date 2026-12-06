import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import PortfolioPage from "@/components/site/PortfolioPage";
import { listPortfolio } from "@/lib/portfolio";

export const metadata: Metadata = pageMeta(
  "사진 포트폴리오",
  "제품 촬영, 화장품·식품 연출컷, 모델 화보, 상세페이지 사진까지. 두고미디어의 광고 사진 작업을 확인해 보세요.",
  "/portfolio/photo",
);

export default async function PhotoPortfolio() {
  const items = await listPortfolio("photo");
  return <PortfolioPage kind="photo" items={items} />;
}
