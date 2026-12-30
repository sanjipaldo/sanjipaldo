// 공개 화면 위 메뉴 구성(2026-12-19 관리자 요청 "위 메뉴가 너무 많다 — 위탁셀러가 들어와서 무엇을 눌러야 하는지,
// 공급사는 무엇을 봐야 하는지 한눈에 보이게. 키워드 분석·백과사전은 위탁셀러가 쓰는 것, 공급사가 두고푸드를 어떻게 쓰는지도 따로").
// 예전 위 메뉴는 8개(단가표·신규상품·가격·품절·키워드 분석·백과사전·마진계산기·사용방법·공지사항) + 공식홈페이지·도매몰이 한 줄이라
// 휴대폰에서는 옆으로 밀어야 했고, '사용방법'은 공급사 화면으로 바로 갔습니다. 이제는
//   위 메뉴(위탁셀러가 매일 보는 것): 단가표 · 신규상품 · 가격·품절 · 키워드 분석 · 판매 도구 ▾ · 공지사항
//   판매 도구 ▾(위탁셀러): 주간 추천 상품(2026-12-25, 2026-12-30 전 이름 '격주 추천 상품') · 백과사전 · 마진계산기 · 소싱 요청 · 위탁셀러 사용방법
//   오른쪽 공급사 ▾(입점 업체): 공급사 센터 로그인 · 입점 신청 · 공급사 사용방법 · 두고푸드 공식홈페이지
//   휴대폰: 아래 줄 5칸(단가표 · 신규상품 · 가격·품절 · 키워드 분석 · 더보기) — 더보기 = 판매 도구 · 안내 · 공급사
// 화면 주소·화면 내용은 그대로입니다(메뉴 자리만 바뀜). 화면 부품은 components/public-nav/PublicNav.tsx.

/** 메뉴 그림(뜻 이름) — 3D 그림 파일은 components/public-nav/PublicNav.tsx MENU_3D(2026-12-19 네 번째 요청: 3D 아이콘) */
export type PublicMenuIcon =
  | "table"
  | "sparkles"
  | "trending"
  | "chart"
  | "book"
  | "calculator"
  | "search-box"
  | "seller-guide"
  | "notice"
  | "talk"
  | "home-page"
  | "login"
  | "handshake"
  | "supplier-guide"
  | "tools"
  | "store"
  | "pick"
  | "more";

/** 펼침 메뉴 칸 색(옅은 네모 + 3D 그림) */
export type PublicMenuTone = "green" | "blue" | "amber" | "violet" | "teal" | "rose" | "slate" | "kakao";

export type PublicMenuItem = {
  key: string;
  label: string;
  /** 펼침 메뉴에서 이름 아래 한 줄 설명 */
  desc?: string;
  icon: PublicMenuIcon;
  tone?: PublicMenuTone;
  /** 두고푸드 DB센터 안 주소 */
  to?: string;
  /** 바깥 사이트(새 창) */
  href?: string;
  /** 주소 대신 할 일 — partner = 입점 신청 창(PageFrame이 doogo:partner-open을 듣고 엶) */
  action?: "partner";
  /** 이 메뉴가 '지금 보는 화면'인 주소(앞부분이 같으면) — 없으면 to와 똑같을 때만 */
  match?: readonly string[];
};

/** 묶음: 판매 도구 ▾ · 공급사 ▾ · 휴대폰 더보기 안 칸 */
export type PublicMenuGroup = {
  key: PublicMenuGroupKey;
  /** 위 메뉴 버튼 글자 */
  label: string;
  /** 펼친 칸 맨 위 제목 · 설명(누구를 위한 메뉴인지) */
  title: string;
  lead: string;
  items: readonly PublicMenuItem[];
  /** 펼친 칸 맨 아래 작은 링크(공급사 ▾ — 공식홈페이지) */
  footer?: PublicMenuItem;
};

export type PublicMenuGroupKey = "tools" | "notice" | "supplier";

export const PUBLIC_SHOP_URL = "https://shop.baljuora.com/doogofood";
export const PUBLIC_COMPANY_URL = "https://www.doogofood.com/";
export const PUBLIC_TALK_URL = "https://pf.kakao.com/_NyuVn";

/** 위 메뉴 첫 네 칸(휴대폰 아래 줄도 이 네 칸 + 더보기) — 위탁셀러가 매일 보는 화면 */
export const PUBLIC_MAIN_LINKS: readonly (PublicMenuItem & { isNew?: boolean })[] = [
  { key: "catalog", label: "단가표", icon: "table", to: "/" },
  { key: "new", label: "신규상품", icon: "sparkles", to: "/new-products" },
  { key: "alerts", label: "가격·품절", icon: "trending", to: "/notices", match: ["/notices", "/sold-out"] },
  { key: "keyword", label: "키워드 분석", icon: "chart", to: "/keyword", isNew: true }
];

export const PUBLIC_SELLER_TOOLS: PublicMenuGroup = {
  key: "tools",
  label: "판매 도구",
  title: "위탁셀러 판매 도구",
  lead: "상품을 고르고 팔 때 쓰는 도구예요",
  items: [
    // 격주 추천 상품(2026-12-25 관리자 요청 — 오픈 채팅 단톡방에 카톡으로 보내는 링크, 같은 날 "2주마다 월요일에"):
    // 2026-12-26부터 묶음마다 TOP 10 — 같은 날 세 번째 요청으로 농·축·수산물 / 가공식품 / 건강식품 세 묶음 · 회원 전용(서버 /api/catalog/picks)
    // 2026-12-30 "매주 월요일 오전(점심 전)에 보내는 주 단위로" → 이름 '주간 추천 상품'
    { key: "pick", label: "주간 추천 상품", desc: "매주 월요일 고르는 인기 상품 TOP 10", icon: "pick", tone: "rose", to: "/pick" },
    { key: "encyclopedia", label: "백과사전", desc: "제철·산지·보관법 등 상품 지식", icon: "book", tone: "green", to: "/encyclopedia", match: ["/encyclopedia"] },
    { key: "margin", label: "마진계산기", desc: "판매가·수수료로 남는 돈 계산", icon: "calculator", tone: "amber", to: "/margin" },
    { key: "sourcing", label: "소싱 요청", desc: "찾는 상품이 없으면 요청하기", icon: "search-box", tone: "violet", to: "/sourcing" },
    { key: "seller-guide", label: "위탁셀러 사용방법", desc: "도매몰 주문부터 송장·반품까지", icon: "seller-guide", tone: "blue", to: "/how-to/seller" }
  ]
};

export const PUBLIC_NOTICE_LINK: PublicMenuItem = { key: "notice", label: "공지사항", desc: "발주 마감·배송·운영 안내", icon: "notice", tone: "teal", to: "/guide" };

export const PUBLIC_SUPPLIER_MENU: PublicMenuGroup = {
  key: "supplier",
  label: "공급사",
  title: "공급사(입점 업체)",
  lead: "두고푸드에 상품을 공급하는 업체 메뉴예요",
  items: [
    { key: "supplier-login", label: "공급사 센터 로그인", desc: "내 상품·주문·정산 확인", icon: "login", tone: "green", to: "/supplier" },
    { key: "partner", label: "입점 신청", desc: "두고푸드에서 상품을 팔고 싶다면", icon: "handshake", tone: "amber", action: "partner" },
    { key: "supplier-guide", label: "공급사 사용방법", desc: "입점 절차·주문 처리·정산 안내", icon: "supplier-guide", tone: "blue", to: "/how-to/supplier" }
  ],
  footer: { key: "company", label: "두고푸드 공식홈페이지", icon: "home-page", tone: "slate", href: PUBLIC_COMPANY_URL }
};

/** 휴대폰 '더보기' 칸: 판매 도구 · 안내 · 공급사 */
export const PUBLIC_MORE_SECTIONS: readonly PublicMenuGroup[] = [
  PUBLIC_SELLER_TOOLS,
  {
    key: "notice",
    label: "안내",
    title: "안내",
    lead: "공지와 상담",
    items: [
      PUBLIC_NOTICE_LINK,
      { key: "talk", label: "1:1 톡상담", desc: "카카오톡 채널", icon: "talk", tone: "kakao", href: PUBLIC_TALK_URL },
      { key: "company", label: "공식홈페이지", desc: "두고푸드 회사 소개", icon: "home-page", tone: "slate", href: PUBLIC_COMPANY_URL }
    ]
  },
  { ...PUBLIC_SUPPLIER_MENU, footer: undefined }
];

/** 주소가 이 메뉴 화면인지(앞부분 일치 — '/encyclopedia/health'도 백과사전) */
export function publicMenuItemActive(item: PublicMenuItem, pathname: string): boolean {
  const path = normalizePath(pathname);
  if (item.match) return item.match.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  return Boolean(item.to) && path === item.to;
}

/** 지금 화면이 들어 있는 묶음(판매 도구 · 공지사항 · 공급사) — 위 메뉴 버튼·휴대폰 더보기에 '지금 여기' 표시 */
export function publicMenuGroupOf(pathname: string): PublicMenuGroupKey | null {
  if (PUBLIC_SELLER_TOOLS.items.some((item) => publicMenuItemActive(item, pathname))) return "tools";
  if (publicMenuItemActive(PUBLIC_NOTICE_LINK, pathname)) return "notice";
  if (PUBLIC_SUPPLIER_MENU.items.some((item) => publicMenuItemActive(item, pathname))) return "supplier";
  return null;
}

function normalizePath(pathname: string) {
  const path = pathname.split(/[?#]/)[0] || "/";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}
