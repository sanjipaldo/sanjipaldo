import type { Metadata, Viewport } from "next";
import "./globals.css";

const siteUrl = (process.env.SITE_URL || "http://localhost:3000").replace(/\/$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "DOOGO MEDIA | 브랜드 광고 사진과 영상, 한 팀이 완성합니다",
    template: "%s | DOOGO MEDIA",
  },
  description:
    "브랜드의 광고 사진, 숏폼, 브랜드 필름까지. 모델 섭외부터 후반 작업까지 한 번에 맡기세요. (주)두고미디어 DOOGO MEDIA.",
  openGraph: {
    title: "DOOGO MEDIA | 브랜드 광고 사진과 영상, 한 팀이 완성합니다",
    description: "광고 사진, 숏폼, 브랜드 필름까지 한 번에. 1분이면 견적표를 받아볼 수 있어요.",
    images: [{ url: "/brand/og.png", width: 1200, height: 630 }],
    type: "website",
    locale: "ko_KR",
    siteName: "DOOGO MEDIA",
  },
  icons: {
    icon: [{ url: "/brand/symbol.svg", type: "image/svg+xml" }, { url: "/brand/favicon-48.png", sizes: "48x48" }, { url: "/brand/icon-512.png", sizes: "512x512" }],
    apple: "/brand/apple-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link rel="stylesheet" href="/fonts/pretendard/pretendardvariable-dynamic-subset.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
