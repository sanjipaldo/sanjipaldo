import type { Metadata } from "next";
import { pageMeta, publicUrl } from "@/lib/seo";
import { CHANNELS } from "@/lib/channels";
import { SPECIAL_FAQ, SPECIAL_META, SPECIAL_PATH, SPECIAL_DELIVERABLES } from "@/lib/special";
import SpecialLanding from "@/components/site/SpecialLanding";

export const metadata: Metadata = { ...pageMeta(SPECIAL_META.title, SPECIAL_META.description, SPECIAL_PATH, { url: "/brand/og-dahaejwo.jpg", alt: "다해줘! 자사몰! 두고미디어 선별형 브랜드 성장 프로젝트" }), keywords: SPECIAL_META.keywords };

export default function Page() {
  const url = publicUrl();
  const channel = CHANNELS.find((c) => c.name === "두고보는 문대표")?.href || CHANNELS[0]?.href || "https://www.youtube.com/";
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Service",
        "@id": `${url}${SPECIAL_PATH}#service`,
        name: "다해줘! 자사몰! 선별형 브랜드 성장 프로젝트",
        serviceType: "자사몰 구축·브랜드 런칭",
        description: SPECIAL_META.description,
        provider: { "@id": `${url}/#organization` },
        areaServed: { "@type": "Country", name: "대한민국" },
        url: `${url}${SPECIAL_PATH}`,
        hasOfferCatalog: {
          "@type": "OfferCatalog",
          name: "다해줘! 자사몰! 제작 지원",
          itemListElement: SPECIAL_DELIVERABLES.map((d) => ({ "@type": "Offer", itemOffered: { "@type": "Service", name: d.t, description: d.d } })),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "홈", item: url },
          { "@type": "ListItem", position: 2, name: "사업 소개", item: `${url}/#business` },
          { "@type": "ListItem", position: 3, name: "다해줘! 자사몰!", item: `${url}${SPECIAL_PATH}` },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: SPECIAL_FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
      },
    ],
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <SpecialLanding channelHref={channel} />
    </>
  );
}
