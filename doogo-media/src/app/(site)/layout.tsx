import SiteUI from "@/components/site/SiteUI";
import Header from "@/components/site/Header";
import Footer from "@/components/site/Footer";
import { getSettings } from "@/lib/settings";
import { jsonLd } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const s = await getSettings();
  return (
    <SiteUI>
      <script
        type="application/ld+json"
        // 검색엔진이 회사·스튜디오 정보를 정확히 읽도록 (값은 서버 설정에서만 나와요)
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(s)).replace(/</g, "\\u003c") }}
      />
      <Header />
      <main>{children}</main>
      <Footer s={s} />
    </SiteUI>
  );
}
