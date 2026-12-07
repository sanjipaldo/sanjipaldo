import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { BIZ_PAGES } from "@/lib/business";
import BizLanding from "@/components/site/BizLanding";

const b = BIZ_PAGES["owned-media"];

export const metadata: Metadata = { ...pageMeta(b.meta.title, b.meta.description, "/owned-media"), keywords: b.meta.keywords };

export default function Page() {
  return <BizLanding slug="owned-media" />;
}
