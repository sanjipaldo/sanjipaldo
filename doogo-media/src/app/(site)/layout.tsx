import SiteUI from "@/components/site/SiteUI";
import Header from "@/components/site/Header";
import Footer from "@/components/site/Footer";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const s = await getSettings();
  return (
    <SiteUI>
      <Header />
      <main>{children}</main>
      <Footer s={s} />
    </SiteUI>
  );
}
