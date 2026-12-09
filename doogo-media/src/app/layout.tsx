import type { Metadata, Viewport } from "next";
import { SEO, publicUrl } from "@/lib/seo";
import "./globals.css";

const siteUrl = publicUrl();

// 검색 등록 인증 코드 (구글 서치 콘솔 · 네이버 서치어드바이저에서 받은 값을 환경 변수로 넣어요)
const googleVerify = process.env.GOOGLE_SITE_VERIFICATION || "";
const naverVerify = process.env.NAVER_SITE_VERIFICATION || "";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: SEO.title, template: "%s | 두고미디어 DOOGO MEDIA" },
  description: SEO.description,
  keywords: SEO.keywords,
  applicationName: SEO.siteName,
  authors: [{ name: "(주)두고미디어" }],
  creator: "(주)두고미디어",
  publisher: "(주)두고미디어",
  category: "business",
  formatDetection: { telephone: false, email: false, address: false },
  openGraph: {
    type: "website",
    locale: "ko_KR",
    url: "/",
    siteName: SEO.siteName,
    title: SEO.title,
    description: SEO.description,
    images: [SEO.ogImage],
  },
  twitter: {
    card: "summary_large_image",
    title: SEO.title,
    description: SEO.description,
    images: [SEO.ogImage.url],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  icons: {
    icon: [
      { url: "/favicon.ico?v=3", sizes: "any" },
      { url: "/brand/favicon-48.png?v=3", sizes: "48x48", type: "image/png" },
      { url: "/brand/icon-192.png?v=3", sizes: "192x192", type: "image/png" },
      { url: "/brand/icon-512.png?v=3", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/brand/apple-icon.png?v=3", sizes: "180x180" }],
  },
  verification: {
    ...(googleVerify ? { google: googleVerify } : {}),
    ...(naverVerify ? { other: { "naver-site-verification": naverVerify } } : {}),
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
