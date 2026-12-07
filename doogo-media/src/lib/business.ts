import type { IconName } from "@/components/site/Biz";

/**
 * 4대 사업부 랜딩페이지 내용 (/production, /owned-media, /brand-creative, /live-studio)
 * 퍼널: 히어로(약속) → 고민 공감 → 서비스 → 실제 사례 → 왜 두고미디어 → 진행 방식 → 패키지 → FAQ → 상담 신청서
 * 서비스·패키지를 누르면 아래 상담 신청서에 그 항목이 자동으로 체크돼요.
 */
export type BizSlug = "production" | "owned-media" | "brand-creative" | "live-studio";

export type BizPage = {
  slug: BizSlug;
  no: string;
  en: string;
  ko: string;
  /** 문의 유형 (CONTACT_CATEGORIES 중 하나) */
  category: string;
  meta: { title: string; description: string; keywords: string[] };
  hero: {
    eyebrow: string;
    title: string[];
    lead: string;
    img: string;
    /** 제작 사업부는 쇼릴 영상을 배경으로 써요 */
    video?: boolean;
    light?: boolean;
    cta: string;
    sub: { label: string; href: string };
    chips: string[];
  };
  pains: { title: string; items: Array<{ t: string; d: string }>; answer: string };
  services: { title: string[]; sub: string; items: Array<{ en: string; t: string; d: string; img: string; icon: IconName }> };
  proof: { kicker: string; title: string; sub: string; note?: string };
  why: Array<{ icon: IconName; t: string; d: string; n?: string }>;
  process: { title: string; steps: Array<{ icon: IconName; t: string; d: string }> };
  packages: Array<{ en: string; t: string; d: string; scope: string[] }>;
  faqs: Array<{ q: string; a: string }>;
  apply: { title: string[]; sub: string; btn: string; placeholder: string };
};

export const BIZ_PAGES: Record<BizSlug, BizPage> = {
  production: {
    slug: "production",
    no: "01",
    en: "PRODUCTION",
    ko: "사진·영상 제작",
    category: "촬영 견적",
    meta: {
      title: "PRODUCTION · 광고 사진·영상 제작",
      description:
        "제품·모델 촬영, 숏폼, 광고 영상, 브랜드 필름까지. 기획부터 촬영, 보정·편집, 납품까지 한 팀이 진행하는 두고미디어 프로덕션. 서울 가산 50평 자체 스튜디오.",
      keywords: ["광고 촬영", "제품 촬영", "화장품 촬영", "모델 촬영", "숏폼 제작", "광고 영상 제작", "브랜드 필름", "상세페이지 촬영", "가산 스튜디오"],
    },
    hero: {
      eyebrow: "CREATIVE PHOTO & FILM PRODUCTION",
      title: ["브랜드의 가치를,", "사진과 영상으로 완성합니다."],
      lead: "제품의 매력부터 브랜드의 이야기까지. 기획, 촬영, 보정·편집을 하나의 전문 제작팀이 처음부터 끝까지 함께합니다.",
      img: "/media/hero/poster.jpg",
      video: true,
      cta: "촬영 상담 신청",
      sub: { label: "포트폴리오 보기", href: "#works" },
      chips: ["가산 자체 스튜디오 50평", "사진+영상 한 번에", "기획부터 납품까지 한 팀"],
    },
    pains: {
      title: "촬영을 맡기기 전, 이런 고민 있으셨죠?",
      items: [
        { t: "사진 따로, 영상 따로", d: "업체마다 톤이 달라서 상세페이지와 광고 소재가 따로 놉니다." },
        { t: "결과물이 기대와 달라요", d: "레퍼런스를 보냈는데 막상 받아보면 원하던 느낌이 아닙니다." },
        { t: "견적이 불투명해요", d: "옵션이 붙을 때마다 비용이 올라가 예산을 잡기 어렵습니다." },
      ],
      answer: "두고미디어는 콘셉트 기획부터 사진·영상 촬영, 보정·편집까지 한 팀이 같은 톤으로 진행하고, 견적은 단가표 기준으로 미리 확인할 수 있어요.",
    },
    services: {
      title: ["시선을 사로잡는 비주얼,", "브랜드를 기억하게 하는 콘텐츠."],
      sub: "제품과 고객의 접점을 고려해 촬영 콘셉트부터 최종 결과물까지 설계합니다.",
      items: [
        { en: "PRODUCT PHOTO", t: "제품 촬영", d: "제품 연출·누끼·상세페이지 컷", img: "/media/photo/p02.webp", icon: "camera" },
        { en: "MODEL PHOTO", t: "모델 촬영", d: "뷰티·패션·라이프스타일 화보", img: "/media/photo/p12.webp", icon: "camera" },
        { en: "COMMERCIAL FILM", t: "광고 영상", d: "디지털 광고·제품 영상·TVC", img: "/media/film/film7.jpg", icon: "camcorder" },
        { en: "SHORT FORM", t: "숏폼 콘텐츠", d: "릴스·쇼츠·틱톡 세로형 영상", img: "/media/film/film6.jpg", icon: "phone" },
        { en: "BRAND FILM", t: "브랜드 필름", d: "브랜드 스토리·기업 홍보 영상", img: "/media/hero/poster.jpg", icon: "clapper" },
        { en: "DETAIL CUT", t: "상세페이지 컷", d: "판매 페이지용 연출·디테일 컷", img: "/media/photo/p08.webp", icon: "design" },
      ],
    },
    proof: {
      kicker: "SELECTED WORKS",
      title: "두고미디어가 만든 실제 결과물.",
      sub: "화장품·뷰티·식품 브랜드와 진행한 사진·영상 작업입니다.",
    },
    why: [
      { icon: "softbox", n: "50평", t: "가산 자체 스튜디오", d: "호리존·라운지·메이크업룸을 갖춘 자체 공간이라 일정 조율이 빠릅니다." },
      { icon: "clapper", n: "1팀", t: "사진·영상 원팀 제작", d: "같은 현장에서 사진과 영상을 함께 찍어 톤이 통일되고 비용도 줄어요." },
      { icon: "target", n: "1분", t: "단가표 기반 견적", d: "원하는 항목만 고르면 예상 견적이 바로 나와 예산을 먼저 잡을 수 있어요." },
      { icon: "growth", n: "A→Z", t: "기획부터 납품까지", d: "콘셉트·모델·스타일링·보정·편집까지 한 번에 맡길 수 있습니다." },
    ],
    process: {
      title: "기획부터 최종 납품까지.",
      steps: [
        { icon: "chat", t: "기획·상담", d: "목표와 촬영 콘셉트, 필요한 컷 수를 정의합니다." },
        { icon: "bulb", t: "촬영 준비", d: "모델·장소·스타일링·일정을 확정합니다." },
        { icon: "camcorder", t: "촬영·제작", d: "기획에 맞춰 사진과 영상을 촬영합니다." },
        { icon: "design", t: "보정·편집", d: "리터칭·컬러·편집 후 피드백을 반영합니다." },
        { icon: "growth", t: "납품", d: "용도별 규격으로 최종 파일을 전달합니다." },
      ],
    },
    packages: [
      { en: "PHOTO ONLY", t: "사진 촬영", d: "제품 또는 모델 사진이 필요할 때", scope: ["제품·모델 촬영", "기본 보정", "용도별 규격 납품"] },
      { en: "VIDEO ONLY", t: "영상 제작", d: "광고·숏폼 영상이 필요할 때", scope: ["광고 영상 / 숏폼", "편집·자막", "세로·가로 버전"] },
      { en: "PHOTO + VIDEO", t: "사진·영상 통합", d: "한 번의 촬영으로 사진과 영상을 함께", scope: ["촬영 콘셉트 기획", "사진+영상 동시 촬영", "톤 통일된 결과물"] },
      { en: "BRAND CAMPAIGN", t: "브랜드 캠페인", d: "런칭·시즌 캠페인을 처음부터", scope: ["광고 기획", "모델·스타일링", "사진·영상·후반 작업"] },
    ],
    faqs: [
      { q: "제품 사진만 의뢰할 수 있나요?", a: "네. 제품 수량과 필요한 컷, 촬영 스타일을 알려주시면 사진만 따로 진행할 수 있어요." },
      { q: "모델 섭외도 가능한가요?", a: "가능합니다. 모델 조건·예산·일정에 맞춰 섭외 범위를 협의해 드려요." },
      { q: "견적은 어떻게 확인하나요?", a: "견적표에서 원하는 항목을 고르면 예상 견적이 바로 계산돼요. 상담 신청을 남기시면 맞춤 견적을 보내드립니다." },
      { q: "원본과 편집본은 어떻게 제공되나요?", a: "제공 파일 형식과 사용 범위는 계약 전에 협의해서 정합니다." },
    ],
    apply: {
      title: ["당신의 브랜드를 위한", "새로운 비주얼을 만들어보세요."],
      sub: "원하는 촬영을 고르고 남겨주시면 담당자가 확인 후 맞춤 견적과 진행 일정을 보내드려요.",
      btn: "촬영 상담 신청하기",
      placeholder: "제품 종류·수량, 필요한 컷이나 영상 길이, 희망 일정 등을 자유롭게 적어 주세요.",
    },
  },

  "owned-media": {
    slug: "owned-media",
    no: "02",
    en: "OWNED MEDIA",
    ko: "온드미디어·콘텐츠 광고",
    category: "온드미디어·콘텐츠 광고",
    meta: {
      title: "OWNED MEDIA · 온드미디어·유튜브 콘텐츠 광고",
      description:
        "강사·기업 대표·전문가의 이야기를 유튜브 콘텐츠로 제작하고 두고미디어 자체 채널(두고보는 문대표, 돈맛)로 고객과 연결합니다. 출연 광고, 기업 인터뷰, 브랜디드 콘텐츠, 채널 운영.",
      keywords: ["온드미디어", "유튜브 광고", "유튜브 출연 광고", "강사 광고", "기업 인터뷰 영상", "브랜디드 콘텐츠", "유튜브 채널 운영", "두고보는 문대표", "돈맛"],
    },
    hero: {
      eyebrow: "CONTENT THAT CONNECTS",
      title: ["당신의 이야기를 콘텐츠로,", "콘텐츠를 비즈니스로."],
      lead: "강사, 기업 대표, 전문가의 이야기를 콘텐츠로 제작하고 두고미디어가 직접 운영하는 유튜브 채널로 고객과 연결합니다.",
      img: "/media/biz/owned-media.webp",
      cta: "출연·광고 상담 신청",
      sub: { label: "운영 채널 보기", href: "#works" },
      chips: ["자체 유튜브 채널 2개 운영", "기획·촬영·편집·발행 원스톱", "강의·상품 유입 설계"],
    },
    pains: {
      title: "광고비는 쓰는데, 고객이 남지 않나요?",
      items: [
        { t: "광고는 금방 잊혀요", d: "노출이 끝나면 남는 게 없고, 같은 광고를 계속 다시 집행해야 합니다." },
        { t: "전문성이 전달되지 않아요", d: "짧은 배너로는 강사·대표의 경험과 신뢰를 보여주기 어렵습니다." },
        { t: "채널을 키울 여력이 없어요", d: "기획·촬영·편집을 직접 하기엔 시간과 인력이 부족합니다." },
      ],
      answer: "두고미디어는 인터뷰·스토리 콘텐츠를 직접 제작하고, 이미 운영 중인 자체 채널에 발행해 오래 남는 콘텐츠 자산과 고객 유입 경로를 함께 만듭니다.",
    },
    services: {
      title: ["광고보다 자연스럽게,", "당신의 이야기를 전달합니다."],
      sub: "전문성과 스토리를 담은 콘텐츠를 기획하고 발행 채널과 고객 유입 경로까지 함께 설계합니다.",
      items: [
        { en: "LECTURE PROMOTION", t: "강사·전문가 출연 광고", d: "강의 소개·노하우 콘텐츠로 모객", img: "/media/yt/z82Nu9tj-oc.webp", icon: "mic" },
        { en: "FOUNDER INTERVIEW", t: "기업·대표 인터뷰", d: "대표의 스토리와 브랜드 비전", img: "/media/yt/igyBH4l8wRU.webp", icon: "chat" },
        { en: "BRANDED CONTENT", t: "브랜디드 콘텐츠", d: "제품·서비스 리뷰와 사용기", img: "/media/yt/o1ErDBr4TCc.webp", icon: "play" },
        { en: "CHANNEL MANAGEMENT", t: "채널 운영 대행", d: "기획·촬영·편집·업로드까지", img: "/media/yt/NkjxOYH0zxE.webp", icon: "broadcast" },
      ],
    },
    proof: {
      kicker: "OUR MEDIA CHANNELS",
      title: "두고미디어가 직접 운영하는 채널.",
      sub: "콘텐츠를 만드는 팀이 채널도 직접 운영합니다. 실제로 발행한 영상들을 확인해 보세요.",
      note: "출연·발행 여부와 일정은 채널 적합성과 콘텐츠 검토 후 협의합니다.",
    },
    why: [
      { icon: "play", n: "2개", t: "자체 유튜브 채널", d: "창업·커머스 채널 ‘두고보는 문대표’와 인터뷰 채널 ‘돈맛’을 직접 운영합니다." },
      { icon: "camcorder", n: "원팀", t: "제작부터 발행까지", d: "기획·촬영·편집·썸네일·업로드를 한 팀이 진행해 커뮤니케이션이 짧아요." },
      { icon: "target", n: "유입", t: "다음 행동까지 설계", d: "무료 강의·상품 페이지·상담 신청으로 이어지는 연결 경로를 함께 만듭니다." },
      { icon: "softbox", n: "50평", t: "자체 스튜디오 촬영", d: "인터뷰·강의 촬영을 가산 자체 스튜디오에서 안정적으로 진행합니다." },
    ],
    process: {
      title: "기획부터 성과 확인까지.",
      steps: [
        { icon: "chat", t: "목표 확인", d: "출연자의 전문성과 광고 목표를 확인합니다." },
        { icon: "bulb", t: "콘텐츠 기획", d: "인터뷰·스토리텔링 구성을 설계합니다." },
        { icon: "camcorder", t: "촬영·편집", d: "스튜디오 촬영 후 편집·썸네일을 제작합니다." },
        { icon: "broadcast", t: "채널 발행", d: "채널과 발행 일정을 협의해 업로드합니다." },
        { icon: "growth", t: "유입·분석", d: "강의·상품 페이지 유입과 반응을 확인합니다." },
      ],
    },
    packages: [
      { en: "MEDIA BASIC", t: "인터뷰 콘텐츠", d: "대표·전문가 인터뷰 1편", scope: ["인터뷰 기획", "스튜디오 촬영", "편집·썸네일"] },
      { en: "MEDIA PLUS", t: "인터뷰 + 숏폼", d: "본편과 숏폼을 함께", scope: ["인터뷰 본편", "숏폼 클립 제작", "채널 발행 협의"] },
      { en: "MEDIA CAMPAIGN", t: "콘텐츠 캠페인", d: "여러 편으로 꾸준한 노출", scope: ["시리즈 기획", "제작·발행", "유입 경로 설계"] },
      { en: "LECTURE PROMOTION", t: "강사 홍보", d: "강의 모객을 위한 콘텐츠", scope: ["강사 브랜딩", "강의 소개 콘텐츠", "신청 페이지 연결"] },
    ],
    faqs: [
      { q: "출연하면 반드시 자체 채널에 업로드되나요?", a: "채널 적합성과 콘텐츠 검토를 거쳐 발행 여부와 일정을 협의합니다." },
      { q: "무료 강의 신청 페이지와 연결할 수 있나요?", a: "가능합니다. 광고 목적에 맞춰 신청 페이지나 상품 페이지 연결을 함께 설계해요." },
      { q: "우리 회사 채널 운영도 맡길 수 있나요?", a: "네. 기획·촬영·편집·업로드까지 채널 운영 대행 범위를 상담 후 정합니다." },
      { q: "조회수나 매출을 보장하나요?", a: "조회수나 매출을 보장하지는 않아요. 협의된 범위에서 콘텐츠 제작과 성과 확인을 지원합니다." },
    ],
    apply: {
      title: ["이제 당신의 이야기를", "세상에 들려주세요."],
      sub: "원하는 콘텐츠를 고르고 남겨주시면 담당자가 채널 적합성과 진행 방향을 검토해 연락드려요.",
      btn: "출연·광고 상담 신청하기",
      placeholder: "출연자(강사·대표 등) 소개, 알리고 싶은 강의·상품, 희망 일정 등을 적어 주세요.",
    },
  },

  "brand-creative": {
    slug: "brand-creative",
    no: "03",
    en: "BRAND CREATIVE",
    ko: "브랜딩·디자인·웹 구축",
    category: "브랜딩·디자인·웹 구축",
    meta: {
      title: "BRAND CREATIVE · 브랜딩·패키지·상세페이지·웹 구축",
      description:
        "아이디어만 있어도 괜찮아요. 브랜드 기획·네이밍, 로고·BI, 패키지 디자인, 상세페이지, 홈페이지·쇼핑몰 구축까지 브랜드의 시작을 함께하는 두고미디어 브랜드 크리에이티브.",
      keywords: ["브랜딩 디자인", "브랜드 네이밍", "로고 디자인", "BI 디자인", "패키지 디자인", "상세페이지 제작", "홈페이지 제작", "쇼핑몰 구축", "브랜드 런칭"],
    },
    hero: {
      eyebrow: "FROM ZERO TO BRAND",
      title: ["아무것도 없는 시작에서,", "하나의 완성된 브랜드까지."],
      lead: "아이디어만 가지고 오셔도 괜찮습니다. 브랜드 기획부터 디자인, 상세페이지, 웹사이트까지 비즈니스의 시작을 함께합니다.",
      img: "/media/biz/brand-creative.webp",
      light: true,
      cta: "내 브랜드 상담 신청",
      sub: { label: "작업 범위 보기", href: "#services" },
      chips: ["네이밍부터 웹까지 한 번에", "촬영·콘텐츠까지 연결", "두고그룹 브랜드 운영 경험"],
    },
    pains: {
      title: "브랜드를 만들려는데, 어디서부터 시작해야 할지 막막하신가요?",
      items: [
        { t: "업체를 몇 군데나 찾아야 해요", d: "로고·패키지·상세페이지·웹을 각각 맡기다 보니 브랜드가 하나로 보이지 않습니다." },
        { t: "예쁜데 팔리지 않아요", d: "디자인은 좋은데 판매 페이지와 광고에서 메시지가 전달되지 않습니다." },
        { t: "런칭 후가 더 걱정이에요", d: "만들고 나서 촬영·콘텐츠·홍보를 어떻게 이어갈지 막막합니다." },
      ],
      answer: "두고미디어는 브랜드 방향 설정부터 디자인, 판매 페이지, 촬영과 콘텐츠까지 한 흐름으로 설계해 ‘팔리는 브랜드’로 런칭을 돕습니다.",
    },
    services: {
      title: ["브랜드를 만드는 데", "필요한 모든 크리에이티브."],
      sub: "브랜드의 방향성, 시각적 정체성, 판매 환경을 하나의 흐름으로 구축합니다.",
      items: [
        { en: "BRAND STRATEGY", t: "브랜드 기획", d: "시장 분석·네이밍·콘셉트", img: "/media/biz/planning.webp", icon: "bulb" },
        { en: "BRAND IDENTITY", t: "로고·BI·CI", d: "로고·컬러·브랜드 가이드", img: "/media/biz/design.webp", icon: "design" },
        { en: "PACKAGE DESIGN", t: "패키지 디자인", d: "라벨·단상자·제품 패키지", img: "/media/biz/brand-creative.webp", icon: "bag" },
        { en: "PRODUCT DETAIL", t: "상세페이지 제작", d: "기획·카피·디자인·촬영", img: "/media/lp/detail.webp", icon: "phone" },
        { en: "WEB DEVELOPMENT", t: "웹사이트 구축", d: "기업 홈페이지·랜딩페이지", img: "/media/lp/web.webp", icon: "monitor" },
        { en: "E-COMMERCE", t: "쇼핑몰 구축", d: "자사몰·스마트스토어 세팅", img: "/media/lp/shop.webp", icon: "bag" },
      ],
    },
    proof: {
      kicker: "BRAND EXPERIENCE",
      title: "브랜드를 직접 만들고 운영해 본 팀.",
      sub: "두고그룹은 건강식품·교육·커머스 브랜드를 직접 기획하고 운영합니다. 그 경험으로 고객사의 브랜드를 만듭니다.",
      note: "서비스 소개 이미지는 디자인 방향을 보여드리기 위한 예시입니다. 실제 작업 사례는 상담 시 공유해 드려요.",
    },
    why: [
      { icon: "bulb", n: "Zero", t: "아이디어 단계부터", d: "이름도 로고도 없는 상태에서 시작해도 괜찮아요. 콘셉트·네이밍부터 함께합니다." },
      { icon: "design", n: "원팀", t: "디자인과 촬영을 함께", d: "패키지·상세페이지 디자인과 제품 촬영을 한 팀이 해서 결과물이 하나로 보입니다." },
      { icon: "bag", n: "판매", t: "팔리는 구조까지", d: "상세페이지·웹·쇼핑몰까지 판매 환경을 같이 구축합니다." },
      { icon: "megaphone", n: "런칭", t: "런칭 이후까지 연결", d: "온드미디어 콘텐츠와 라이브 방송으로 출시 후 홍보까지 이어갈 수 있어요." },
    ],
    process: {
      title: "기획부터 런칭까지.",
      steps: [
        { icon: "target", t: "방향 설정", d: "시장조사·타깃·콘셉트·네이밍" },
        { icon: "design", t: "아이덴티티", d: "로고·컬러·패키지·가이드" },
        { icon: "camera", t: "콘텐츠 제작", d: "제품 촬영·상세페이지·광고 영상" },
        { icon: "monitor", t: "판매 환경", d: "웹사이트·자사몰·랜딩페이지" },
        { icon: "megaphone", t: "브랜드 런칭", d: "미디어 광고·라이브·출시 지원" },
      ],
    },
    packages: [
      { en: "BRAND START", t: "브랜드의 첫 시작", d: "이름과 얼굴을 만드는 단계", scope: ["콘셉트·네이밍", "로고·컬러", "기본 가이드"] },
      { en: "BRAND DESIGN", t: "브랜드 디자인 완성", d: "제품을 시장에 내놓을 준비", scope: ["BI 정리", "패키지 디자인", "상세페이지"] },
      { en: "BRAND LAUNCH", t: "판매 환경 구축", d: "온라인에서 팔기 위한 세팅", scope: ["디자인·제품 촬영", "웹사이트·자사몰", "랜딩페이지"] },
      { en: "ALL-IN-ONE", t: "통합 런칭 프로젝트", d: "기획부터 홍보까지 한 번에", scope: ["기획·디자인·콘텐츠", "웹·쇼핑몰", "미디어·라이브 협의"] },
    ],
    faqs: [
      { q: "아직 브랜드 이름도 없는데 가능한가요?", a: "네. 콘셉트와 네이밍 단계부터 함께 상담할 수 있어요." },
      { q: "상세페이지나 웹사이트만 제작할 수 있나요?", a: "기존 브랜드 자료를 바탕으로 필요한 작업만 골라서 진행할 수 있습니다." },
      { q: "상세페이지용 제품 촬영도 같이 되나요?", a: "가능합니다. 자체 스튜디오에서 촬영하고 디자인까지 한 번에 진행해 톤이 통일돼요." },
      { q: "쇼핑몰 운영도 지원되나요?", a: "플랫폼, 구축 범위, 유지보수 여부를 상담 시 함께 정합니다." },
    ],
    apply: {
      title: ["당신의 아이디어가", "세상에 하나뿐인 브랜드가 됩니다."],
      sub: "필요한 작업을 고르고 남겨주시면 담당자가 브랜드 단계에 맞는 진행 방법과 견적을 제안해 드려요.",
      btn: "브랜드 상담 신청하기",
      placeholder: "제품·서비스 소개, 현재 단계(아이디어/제품 있음/판매 중), 필요한 작업과 일정 등을 적어 주세요.",
    },
  },

  "live-studio": {
    slug: "live-studio",
    no: "04",
    en: "LIVE STUDIO",
    ko: "스튜디오·라이브 송출",
    category: "스튜디오·라이브 송출",
    meta: {
      title: "LIVE STUDIO · 스튜디오 대관·라이브 송출",
      description:
        "온라인 강의·웨비나, 라이브커머스, 인터뷰·팟캐스트, 기업 행사 중계까지. 서울 가산 50평 자체 스튜디오에서 카메라·조명·음향·송출을 한 번에 준비하는 두고미디어 라이브 스튜디오.",
      keywords: ["라이브 송출", "라이브 방송 스튜디오", "라이브커머스", "온라인 강의 촬영", "웨비나", "스튜디오 대관", "팟캐스트 스튜디오", "행사 중계", "가산 스튜디오"],
    },
    hero: {
      eyebrow: "PROFESSIONAL BROADCAST STUDIO",
      title: ["공간을 넘어,", "당신의 비즈니스를 생중계합니다."],
      lead: "촬영 공간부터 카메라, 조명, 음향, 방송 송출까지. 방송 목적에 맞는 제작 환경을 한 번에 준비합니다.",
      img: "/media/biz/live-studio.webp",
      cta: "방송·스튜디오 상담 신청",
      sub: { label: "스튜디오 둘러보기", href: "#works" },
      chips: ["가산 자체 스튜디오 50평", "카메라·조명·음향·송출 원스톱", "녹화본·숏폼 편집까지"],
    },
    pains: {
      title: "라이브 방송, 직접 하려니 막막하신가요?",
      items: [
        { t: "장비가 너무 많아요", d: "카메라·조명·마이크·송출 장비를 직접 구하고 세팅하기 어렵습니다." },
        { t: "방송 사고가 걱정돼요", d: "소리 끊김, 화면 멈춤 같은 실수가 실시간으로 노출될까 불안합니다." },
        { t: "방송 후 활용이 어려워요", d: "녹화본을 편집해 다시 쓰고 싶은데 손이 많이 갑니다." },
      ],
      answer: "두고미디어 라이브 스튜디오는 공간·장비·운영 인력을 함께 준비하고, 리허설로 송출을 점검한 뒤 녹화본과 숏폼 편집까지 이어서 진행합니다.",
    },
    services: {
      title: ["촬영부터 실시간 송출까지,", "방송을 위한 올인원 솔루션."],
      sub: "강의, 라이브커머스, 기업 행사 등 목적에 맞는 방송 구성과 제작 범위를 협의합니다.",
      items: [
        { en: "LIVE CLASS", t: "온라인 강의·웨비나", d: "무료 특강·강의 녹화·송출", img: "/media/lp/liveclass.webp", icon: "monitor" },
        { en: "LIVE COMMERCE", t: "라이브커머스", d: "상품 연출·방송 제작·송출", img: "/media/lp/commerce.webp", icon: "bag" },
        { en: "PODCAST & INTERVIEW", t: "인터뷰·팟캐스트", d: "대담·인터뷰 녹화와 편집", img: "/media/lp/podcast.webp", icon: "mic" },
        { en: "EVENT BROADCAST", t: "기업 행사 중계", d: "세미나·신제품 발표 중계", img: "/media/lp/event.webp", icon: "broadcast" },
      ],
    },
    proof: {
      kicker: "STUDIO FACILITIES",
      title: "목적에 맞는 촬영 공간.",
      sub: "가산디지털단지역 인근, 50평 규모의 두고미디어 자체 스튜디오입니다.",
    },
    why: [
      { icon: "softbox", n: "50평", t: "자체 스튜디오", d: "호리존·라운지 공간을 방송 목적에 맞게 구성할 수 있어요." },
      { icon: "camcorder", n: "올인원", t: "장비와 인력까지", d: "멀티 카메라·조명·음향·송출 장비와 운영 인력을 함께 준비합니다." },
      { icon: "broadcast", n: "리허설", t: "송출 사전 점검", d: "방송 전 세팅·리허설로 화면과 소리를 미리 확인합니다." },
      { icon: "phone", n: "재활용", t: "녹화본·숏폼 편집", d: "방송이 끝난 뒤 녹화본 편집과 숏폼 제작까지 이어서 맡길 수 있어요." },
    ],
    process: {
      title: "기획부터 방송까지.",
      steps: [
        { icon: "chat", t: "일정·방송 상담", d: "방송 목적·희망 일정·송출 플랫폼 확인" },
        { icon: "bulb", t: "방송 기획", d: "진행 구성·큐시트·화면 구성 설계" },
        { icon: "softbox", t: "세팅·리허설", d: "카메라·음향·조명·송출 테스트" },
        { icon: "broadcast", t: "실시간 방송", d: "협의된 범위의 방송 제작·운영" },
        { icon: "phone", t: "결과물 전달", d: "녹화본·편집·숏폼 옵션 전달" },
      ],
    },
    packages: [
      { en: "STUDIO RENTAL", t: "공간 대관", d: "공간만 필요할 때", scope: ["스튜디오 공간", "기본 조명", "이용 시간 협의"] },
      { en: "RECORDING", t: "영상 녹화", d: "강의·인터뷰를 녹화할 때", scope: ["촬영 공간·장비", "강의·인터뷰 녹화", "기본 편집"] },
      { en: "LIVE PROFESSIONAL", t: "라이브 방송", d: "실시간 송출이 필요할 때", scope: ["방송 기획", "멀티캠·음향", "운영 인력·송출"] },
      { en: "LIVE COMMERCE", t: "상품 방송", d: "상품을 팔기 위한 라이브", scope: ["상품 연출", "방송 제작", "송출·녹화본"] },
    ],
    faqs: [
      { q: "스튜디오만 대관할 수 있나요?", a: "희망 날짜와 이용 목적에 따라 대관 가능 여부를 확인해 드려요. 촬영 일정 페이지에서 비어 있는 날짜도 볼 수 있어요." },
      { q: "유튜브나 Zoom으로 송출할 수 있나요?", a: "송출 플랫폼 계정과 방송 조건을 확인한 뒤 송출 가능 범위를 협의합니다." },
      { q: "녹화본도 받을 수 있나요?", a: "녹화·편집 결과물과 전달 방식은 견적 단계에서 함께 정합니다." },
      { q: "방송 진행자도 섭외할 수 있나요?", a: "필요하면 진행자·쇼호스트 섭외 범위를 협의할 수 있어요." },
    ],
    apply: {
      title: ["당신의 방송,", "두고미디어에서 시작하세요."],
      sub: "방송 종류와 희망 일정을 남겨주시면 담당자가 스튜디오 일정과 장비 구성을 확인해 연락드려요.",
      btn: "방송·스튜디오 상담 신청하기",
      placeholder: "방송 종류(강의·커머스 등), 송출 플랫폼, 예상 시간·인원, 희망 날짜를 적어 주세요.",
    },
  },
};

export const BIZ_ORDER: BizSlug[] = ["production", "owned-media", "brand-creative", "live-studio"];

/** 상담 신청서 공통 선택지 */
export const BUDGETS = ["미정", "300만원 이하", "300~500만원", "500~1,000만원", "1,000만원 이상"];
export const TIMELINES = ["미정", "1개월 이내", "1~3개월", "3개월 이후"];
