import type { Metadata } from "next";
import { getSettings } from "@/lib/settings";
import PriceCalculator from "@/components/site/PriceCalculator";
import { todayKST } from "@/lib/calendar";

export const metadata: Metadata = {
  title: "견적표 · 단가표",
  description: "사진·영상·사진+영상 패키지 단가와 추가 옵션. 원하는 항목을 고르면 예상 견적이 바로 계산돼요.",
};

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
