/**
 * 관리자 > 사이트 설정에서 바꿀 수 있는 문구·이미지·회사 정보.
 * 기본값은 자리 표시용이에요. 실제 회사 정보·수치로 꼭 바꿔 주세요.
 */
export const DEFAULT_SETTINGS = {
  // 히어로
  hero_kicker: "BRANDING · CONTENTS · MEDIA · LIVE",
  hero_title: "브랜드의 시작부터 성장까지,\n한 팀이 완성합니다",
  hero_sub:
    "브랜드 기획부터 디자인, 사진·영상 제작, 유튜브 광고 콘텐츠, 라이브 방송까지. 비즈니스의 가능성을 현실로 만듭니다.",
  hero_sub_short: "기획·디자인·촬영부터 유튜브 광고, 라이브 송출까지 한 팀에서.",
  hero_note: "레퍼런스·예산 미정이어도 괜찮아요 · 1분이면 끝",
  hero_video_url: "",
  hero_poster_url: "",
  stat1_value: "300+",
  stat1_label: "함께한 브랜드",
  stat2_value: "50평",
  stat2_label: "자체 스튜디오",
  stat3_value: "2020~",
  stat3_label: "광고 제작",

  // 고객사 로고 띠
  clients_title: "브랜드가 믿고 맡기는 프로덕션, 두고미디어",
  client_logos: "", // 한 줄에 하나: 이미지 주소 또는 브랜드 이름

  // 스튜디오
  studio_title: "촬영에 필요한 공간을 모두 갖췄어요",
  studio_sub: "대형 호리존 · 메이크업룸 · 라운지 · 화물 엘리베이터 · 주차 가능",
  studio_note: "촬영 당일 현장 참관도 인원·시간 제한 없이 가능해요.",
  studio_1_label: "대형 호리존",
  studio_1_image: "",
  studio_2_label: "메이크업룸",
  studio_2_image: "",
  studio_3_label: "클라이언트 라운지",
  studio_3_image: "",
  studio_4_label: "화물 엘리베이터",
  studio_4_image: "",

  // 소개
  about_title: "광고 사진·영상 전문 프로덕션",
  about_body:
    "(주)두고미디어(DOOGO MEDIA)는 브랜드의 광고 사진과 영상을 만드는 프로덕션이에요. 제품 연출컷, 제형·텍스처 컷, 누끼, 상세페이지, 모델 화보, 숏폼, 브랜드 필름·TVC를 촬영해요.\n\n기획, 촬영, 리터칭, 편집·컬러·후반 작업을 한 팀이 직접 진행하고, 모델·헤어메이크업·스태프 섭외도 함께 해 드려요. 사진팀과 영상팀이 함께 움직여서 한 번의 촬영으로 사진과 영상을 같이 받을 수 있어요.\n\n화장품·뷰티는 물론 식품·생활용품·패션까지, 브랜드가 필요한 콘텐츠를 한 번에 만들어 드려요.",

  // 회사 정보 (푸터·견적표·메일)
  company_name: "(주)두고미디어",
  company_name_en: "DOOGO MEDIA",
  ceo: "김윤정",
  biz_no: "354-81-03882",
  address: "서울특별시 금천구 가산디지털2로 169-16 10층 1018, 1019호",
  contact_email: "doogomd@gmail.com",
  contact_phone: "",
  instagram_url: "https://www.instagram.com/doogoboss/",
  youtube_url: "https://www.youtube.com/channel/UCo1RxkVgrVSn0fZQqcWmn_Q",
  map_url: "https://naver.me/FBM22nR3",

  // 견적표 페이지
  price_tagline: "광고 사진 · 영상 · 숏폼 · 브랜드 필름",
  price_valid_days: "30",
};

export type SiteSettings = typeof DEFAULT_SETTINGS;

/** 관리자 설정 화면 구성 */
export const SETTING_FIELDS: Array<{
  group: string;
  fields: Array<{ key: keyof SiteSettings; label: string; type?: "text" | "textarea" | "url"; help?: string }>;
}> = [
  {
    group: "메인 상단 (히어로)",
    fields: [
      { key: "hero_kicker", label: "작은 제목" },
      { key: "hero_title", label: "큰 제목", type: "textarea", help: "줄바꿈이 그대로 보여요" },
      { key: "hero_sub", label: "설명", type: "textarea" },
      { key: "hero_sub_short", label: "설명 (모바일용 짧은 문구)", help: "휴대폰 화면에서는 이 문구가 대신 보여요" },
      { key: "hero_note", label: "버튼 위 안내 문구" },
      { key: "hero_video_url", label: "배경 영상 주소 (mp4 또는 유튜브)", type: "url", help: "비우면 브랜드 그라데이션 배경이 나와요" },
      { key: "hero_poster_url", label: "배경 영상 대표 이미지 주소", type: "url" },
      { key: "stat1_value", label: "수치 1" },
      { key: "stat1_label", label: "수치 1 설명" },
      { key: "stat2_value", label: "수치 2" },
      { key: "stat2_label", label: "수치 2 설명" },
      { key: "stat3_value", label: "수치 3" },
      { key: "stat3_label", label: "수치 3 설명" },
    ],
  },
  {
    group: "고객사 로고 띠",
    fields: [
      { key: "clients_title", label: "문구" },
      { key: "client_logos", label: "로고 (한 줄에 하나)", type: "textarea", help: "이미지 주소(https://… .png) 또는 브랜드 이름을 한 줄씩. 비우면 자리 표시가 보여요" },
    ],
  },
  {
    group: "스튜디오",
    fields: [
      { key: "studio_title", label: "제목" },
      { key: "studio_sub", label: "시설 안내" },
      { key: "studio_note", label: "보조 문구" },
      { key: "studio_1_label", label: "사진 1 이름" },
      { key: "studio_1_image", label: "사진 1 주소", type: "url" },
      { key: "studio_2_label", label: "사진 2 이름" },
      { key: "studio_2_image", label: "사진 2 주소", type: "url" },
      { key: "studio_3_label", label: "사진 3 이름" },
      { key: "studio_3_image", label: "사진 3 주소", type: "url" },
      { key: "studio_4_label", label: "사진 4 이름" },
      { key: "studio_4_image", label: "사진 4 주소", type: "url" },
    ],
  },
  {
    group: "회사 소개",
    fields: [
      { key: "about_title", label: "제목" },
      { key: "about_body", label: "본문", type: "textarea", help: "빈 줄로 문단을 나눠요" },
    ],
  },
  {
    group: "회사 정보 (푸터·견적표·메일에 표시)",
    fields: [
      { key: "company_name", label: "상호명" },
      { key: "company_name_en", label: "영문 상호" },
      { key: "ceo", label: "대표자" },
      { key: "biz_no", label: "사업자등록번호" },
      { key: "address", label: "주소" },
      { key: "contact_email", label: "대표 이메일" },
      { key: "contact_phone", label: "대표 전화" },
      { key: "instagram_url", label: "인스타그램 주소", type: "url" },
      { key: "youtube_url", label: "유튜브 주소", type: "url" },
      { key: "map_url", label: "지도 주소 (위치보기 버튼)", type: "url" },
    ],
  },
  {
    group: "견적표 페이지",
    fields: [
      { key: "price_tagline", label: "상단 한 줄 소개" },
      { key: "price_valid_days", label: "견적 유효기간 (일)" },
    ],
  },
];
