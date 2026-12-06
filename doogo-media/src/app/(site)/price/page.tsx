import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import { getSettings } from "@/lib/settings";
import PriceCalculator from "@/components/site/PriceCalculator";
import { todayKST } from "@/lib/calendar";

export const metadata: Metadata = pageMeta(
  "견적표 · 촬영 단가표",
  "광고 사진·영상·사진+영상 패키지 단가와 리터칭·출장 등 추가 옵션. 원하는 항목을 고르면 예상 견적이 바로 계산돼요.",
  "/price",
);

export default async function PricePage() {
  const s = await getSettings();
  const studio = [1, 2, 3, 4].map((i) => ({
    label: s[`studio_${i}_label` as keyof typeof s] as string,
    image: s[`studio_${i}_image` as keyof typeof s] as string,
  }));
  return (
    <div className="pr">
      <div className="inner">
        <PriceCalculator
          year={Number(todayKST().slice(0, 4))}
          info={{
            companyEn: s.company_name_en || "DOOGO MEDIA",
            tagline: s.price_tagline,
            address: s.address,
            email: s.contact_email,
            instagram: s.instagram_url,
            validDays: s.price_valid_days || "30",
            studio,
            studioSub: s.studio_sub,
          }}
        />
      </div>
    </div>
  );
}
