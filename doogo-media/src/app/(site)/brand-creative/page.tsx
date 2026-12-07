import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { BIZ_PAGES } from "@/lib/business";
import BizLanding from "@/components/site/BizLanding";

const b = BIZ_PAGES["brand-creative"];

export const metadata: Metadata = { ...pageMeta(b.meta.title, b.meta.description, "/brand-creative"), keywords: b.meta.keywords };

export default function Page() {
  return <BizLanding slug="brand-creative" />;
}
