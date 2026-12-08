import type { SiteSettings } from "./settings-shared";
import { CHANNELS } from "./channels";

/** 공개 주소 (도메인 연결 후 SITE_URL 환경 변수만 바꾸면 전체가 따라와요) */
export function publicUrl(): string {
  const env =
    process.env.SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "") ||
    "http://localhost:3000";
  return env.replace(/\/$/, "");
}

export const SEO = {
  siteName: "두고미디어 DOOGO MEDIA",
  brandKo: "두고미디어",
  brandEn: "DOOGO MEDIA",
  title: "두고미디어 | 광고 사진·영상 제작, 브랜딩, 온드미디어, 라이브 스튜디오",
  description:
    "브랜드 기획·디자인부터 제품·모델 촬영, 숏폼·브랜드 필름, 유튜브 온드미디어 광고, 스튜디오 라이브 송출까지 한 팀이 진행하는 두고미디어. 서울 가산 50평 자체 스튜디오, 1분이면 견적을 받아볼 수 있어요.",
  shortDescription: "브랜드의 시작부터 성장까지. 사진·영상 제작, 브랜딩, 온드미디어 광고, 라이브 송출을 한 팀이.",
  keywords: [
    "두고미디어",
    "DOOGO MEDIA",
    "광고 촬영",
    "광고 사진",
    "광고 영상 제작",
    "제품 촬영",
    "화장품 촬영",
    "모델 촬영",
    "숏폼 제작",
    "릴스 제작",
    "브랜드 필름",
    "상세페이지 촬영",
    "촬영 스튜디오",
    "가산 스튜디오",
    "영상 프로덕션",
    "브랜딩 디자인",
    "패키지 디자인",
    "온드미디어",
    "유튜브 광고",
    "강사 광고",
    "라이브 송출",
    "라이브커머스",
    "스튜디오 대관",
  ],
  ogImage: { url: "/brand/og-main.jpg", width: 1200, height: 630, alt: "두고미디어 DOOGO MEDIA - 브랜드의 시작부터 성장까지, 한 팀이 완성합니다" },
};

/** 공개 페이지 목록 (사이트맵에 들어가요) */
export const PUBLIC_PAGES: Array<{ path: string; priority: number; changeFrequency: "daily" | "weekly" | "monthly" | "yearly" }> = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/production", priority: 0.9, changeFrequency: "monthly" },
  { path: "/owned-media", priority: 0.9, changeFrequency: "monthly" },
  { path: "/brand-creative", priority: 0.9, changeFrequency: "monthly" },
  { path: "/live-studio", priority: 0.9, changeFrequency: "monthly" },
  { path: "/da-hae-jwo", priority: 0.9, changeFrequency: "monthly" },
  { path: "/portfolio/film", priority: 0.8, changeFrequency: "weekly" },
  { path: "/portfolio/photo", priority: 0.8, changeFrequency: "weekly" },
  { path: "/price", priority: 0.8, changeFrequency: "monthly" },
  { path: "/schedule", priority: 0.6, changeFrequency: "daily" },
  { path: "/privacy", priority: 0.2, changeFrequency: "yearly" },
];

/** 검색엔진용 구조화 데이터 (회사·스튜디오·사이트 정보) */
export function jsonLd(s: SiteSettings) {
  const url = publicUrl();
  const sameAs = [...new Set([s.instagram_url, s.youtube_url, s.map_url, ...CHANNELS.map((c) => c.href)])].filter((v) => /^https?:\/\//.test(v || ""));
  const org = {
    "@type": ["ProfessionalService", "LocalBusiness"],
    "@id": `${url}/#organization`,
    name: s.company_name || "(주)두고미디어",
    alternateName: [SEO.brandKo, SEO.brandEn],
    url,
    logo: `${url}/brand/icon-512.png`,
    image: `${url}${SEO.ogImage.url}`,
    description: SEO.description,
    slogan: "브랜드의 시작부터 성장까지, 한 팀이 완성합니다",
    ...(s.contact_phone ? { telephone: s.contact_phone } : {}),
    ...(s.contact_email ? { email: s.contact_email } : {}),
    ...(s.ceo ? { founder: { "@type": "Person", name: s.ceo } } : {}),
    foundingDate: "2020",
    address: {
      "@type": "PostalAddress",
      streetAddress: "가산디지털2로 169-16 10층 1018, 1019호",
      addressLocality: "금천구",
      addressRegion: "서울특별시",
      addressCountry: "KR",
    },
    geo: { "@type": "GeoCoordinates", latitude: 37.4829829, longitude: 126.8764634 },
    areaServed: { "@type": "Country", name: "대한민국" },
    priceRange: "₩₩",
    knowsAbout: ["광고 사진", "제품 촬영", "모델 화보", "숏폼 영상", "브랜드 필름", "광고 영상 제작", "브랜딩 디자인", "패키지 디자인", "웹사이트 구축", "온드미디어", "유튜브 콘텐츠", "라이브 송출", "라이브커머스"],
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "촬영 서비스",
      itemListElement: ["광고 사진 촬영", "제품·상세페이지 촬영", "모델 화보 촬영", "숏폼·릴스 제작", "브랜드 필름·광고 영상 제작"].map((name) => ({
        "@type": "Offer",
        itemOffered: { "@type": "Service", name },
      })),
    },
    ...(sameAs.length ? { sameAs } : {}),
  };
  const site = {
    "@type": "WebSite",
    "@id": `${url}/#website`,
    url,
    name: SEO.siteName,
    alternateName: [SEO.brandKo, SEO.brandEn],
    inLanguage: "ko-KR",
    publisher: { "@id": `${url}/#organization` },
  };
  return { "@context": "https://schema.org", "@graph": [org, site] };
}

/** 하위 페이지 메타데이터 (제목·설명·대표 주소·공유 카드까지 한 번에) */
export function pageMeta(title: string, description: string, path: string, image?: { url: string; alt: string }) {
  const og = image ? { url: image.url, width: 1200, height: 630, alt: image.alt } : SEO.ogImage;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website" as const,
      locale: "ko_KR",
      siteName: SEO.siteName,
      url: path,
      title: `${title} | 두고미디어`,
      description,
      images: [og],
    },
    twitter: { card: "summary_large_image" as const, title: `${title} | 두고미디어`, description, images: [og.url] },
  };
}
