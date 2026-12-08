import type { SiteSettings } from "./settings-shared";
import { BIZ_PAGES, type BizSlug } from "./business";
import { SPECIAL_FAQ, SPECIAL_PATH } from "./special";

export function faqItems(s: SiteSettings): Array<{ q: string; a: string }> {
  return [
    {
      q: "어떤 촬영을 전문으로 하나요?",
      a: "브랜드의 광고 사진과 영상을 전문으로 해요. 제품 연출컷, 제형·텍스처 컷, 누끼, 상세페이지, 모델 화보, 숏폼, 브랜드 필름·TVC까지 촬영하고, 식품·생활용품 제품 촬영도 진행해요.",
    },
    {
      q: "브랜드가 아직 없는데도 의뢰할 수 있나요?",
      a: "네. 네이밍과 콘셉트부터 로고, 패키지, 상세페이지와 웹사이트까지 프로젝트 범위에 맞게 상담해 드려요. 촬영과 런칭 콘텐츠까지 한 팀에서 이어서 진행할 수 있어요.",
    },
    {
      q: "강사 광고와 유튜브 출연은 어떻게 진행되나요?",
      a: "콘텐츠 주제와 광고 목표를 먼저 확인한 뒤 기획, 촬영, 편집과 채널 발행 가능 여부를 협의해요. 상단의 '프로젝트 문의'에서 '온드미디어·콘텐츠 광고'를 골라 남겨 주세요.",
    },
    {
      q: "라이브 강의와 라이브커머스 송출도 가능한가요?",
      a: "가능해요. 방송 플랫폼, 일정, 장비와 인력 구성에 따라 진행 범위를 협의해요. 스튜디오 대관, 강의 녹화, 인터뷰·팟캐스트 촬영도 함께 문의하실 수 있어요.",
    },
    {
      q: "예산이 정해지지 않았는데 문의해도 되나요?",
      a: "네. 원하는 작업과 일정만 알려주시면 맞는 구성을 먼저 제안드려요. 상담 후에 결정하시면 돼요.",
    },
    { q: "모델이나 스태프도 구해주시나요?", a: "협업 에이전시를 통해 모델·단역·스태프 섭외까지 진행해 드려요." },
    {
      q: "문의하면 전화가 오나요?",
      a: "아니요. 입력하신 메일로 견적표가 바로 발송되고, 촬영팀이 확인한 뒤 메일로 회신드려요. 필요할 때만 따로 연락드려요.",
    },
    {
      q: "결제와 세금계산서는 어떻게 하나요?",
      a: "예약금 50%가 입금되면 촬영 일정이 확정되고, 잔금 50%는 납품 후 정산해요. 세금계산서 발행해 드리며, 금액은 VAT 별도예요.",
    },
    {
      q: "납품까지 얼마나 걸리나요?",
      a: "촬영 원본은 촬영 다음 날 전달드리고, 리터칭·편집본은 약 7영업일 걸려요. 급한 일정은 문의 때 알려주시면 가능 여부를 먼저 확인해 드려요.",
    },
    { q: "촬영 현장에 가서 볼 수 있나요?", a: "네. 촬영 당일 현장 참관이 가능하고, 인원과 시간 제한은 없어요." },
    {
      q: "스튜디오는 어디에 있나요?",
      a: s.address
        ? `${s.address}에 있어요. ${s.studio_sub}`
        : "스튜디오 위치는 견적 상담 때 안내드려요. 출장 촬영(서울·경기)도 가능해요.",
    },
  ];
}

export const PROCESS_STEPS = [
  { n: "01", t: "1분 견적 요청", d: "버튼만 고르고 연락처를 남겨요." },
  { n: "02", t: "견적표 바로 발송", d: "요청하자마자 메일로 견적표를 보내드려요." },
  { n: "03", t: "촬영 진행", d: "필요한 모델·스태프와 함께 촬영해요." },
  { n: "04", t: "편집 후 납품", d: "원하는 규격과 매체에 맞춰 드려요." },
];

export type FaqItem = { q: string; a: string };
export type FaqGroup = { id: string; label: string; en: string; href: string; items: FaqItem[] };

/**
 * 홈 '자주 묻는 질문'의 5개 파트 (사업 소개 메뉴와 같은 순서).
 * 공통 질문은 가장 가까운 파트에 넣고, 각 사업 랜딩의 FAQ를 이어 붙여요.
 * 사업 랜딩과 겹치는 공통 질문(모델 섭외, 브랜드가 없을 때)은 랜딩 쪽 답변만 써요.
 */
export function faqGroups(s: SiteSettings): FaqGroup[] {
  const common = new Map(faqItems(s).map((f) => [f.q, f]));
  const pick = (...qs: string[]) => qs.map((q) => common.get(q)).filter((f): f is FaqItem => Boolean(f));
  const biz = (slug: BizSlug, label: string, extra: FaqItem[]): FaqGroup => ({
    id: slug,
    label,
    en: BIZ_PAGES[slug].en,
    href: `/${slug}`,
    items: [...extra, ...BIZ_PAGES[slug].faqs],
  });
  return [
    biz(
      "production",
      "사진·영상 제작",
      pick(
        "어떤 촬영을 전문으로 하나요?",
        "예산이 정해지지 않았는데 문의해도 되나요?",
        "문의하면 전화가 오나요?",
        "결제와 세금계산서는 어떻게 하나요?",
        "납품까지 얼마나 걸리나요?",
        "촬영 현장에 가서 볼 수 있나요?",
      ),
    ),
    biz("owned-media", "온드미디어·광고", pick("강사 광고와 유튜브 출연은 어떻게 진행되나요?")),
    biz("brand-creative", "브랜딩·웹 구축", []),
    biz("live-studio", "스튜디오·라이브", pick("라이브 강의와 라이브커머스 송출도 가능한가요?", "스튜디오는 어디에 있나요?")),
    { id: "da-hae-jwo", label: "다해줘! 자사몰!", en: "SPECIAL PROJECT", href: SPECIAL_PATH, items: SPECIAL_FAQ.map((f) => ({ q: f.q, a: f.a })) },
  ];
}
