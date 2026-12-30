// 관리자(마스터) 메뉴 구성(2026-12-19 관리자 요청 "메뉴가 너무 많아 헷갈린다 — 두고 허브처럼 간단하면서 명료하게").
// 예전 왼쪽 메뉴는 화면 28개를 그대로 줄 세운 29줄(묶음 4개 · 접기)이었습니다. 이제 메뉴는 10개이고, 비슷한 화면은 한 메뉴로 묶어
// 그 화면 위 탭 줄(pages/admin/admin-menu-tabs.tsx)로 오갑니다. 화면 주소(/admin/<section>)·화면 내용·기능은 그대로라
// 예전에 즐겨찾기한 주소도 그대로 열리고, 메뉴를 누르면 그 메뉴의 첫 화면으로 갑니다.
// 같은 날 '셀러 회원'을 더해 메뉴 11개, 2026-12-25 공급사 관리에 '삭제된 공급사' 탭을 더해 화면 30개,
// 같은 날 공지·팝업에 '추천 상품'(카톡 단톡방에 보내는 격주 추천 상품 회차 — 월요일 시작 2주, 2026-12-30부터 주간 회차 — 매주 월요일)을 더해 화면 31개,
// 2026-12-27 공지·팝업에 '품절·가격 카톡'(그날 품절 안내 · 가격 변동 안내 카톡 글 두 개)을 더해 화면 32개.

/** 관리자 화면 하나 = 주소 /admin/<section> 하나(App.tsx 라우트 · CatalogAdmin section) */
export type AdminSection = "home" | "products" | "newProducts" | "bundles" | "sort" | "categories" | "shippingPolicies" | "suppliers" | "supplierRequests" | "notices" | "popups" | "usageGuide" | "encyclopedia" | "history" | "sourcing" | "sync" | "backup" | "sales" | "salesAnalysis" | "buyers" | "refunds" | "taxInvoices" | "purchaseReconcile" | "bankAccount" | "settlements" | "settlementMails" | "admins" | "settings" | "members" | "deletedSuppliers" | "picks" | "kakaoNotices";

export type AdminMenuKey = "home" | "products" | "sync" | "sales" | "refunds" | "suppliers" | "money" | "bank" | "members" | "notices" | "settings";
export type AdminMenuGroup = "shop" | "partner" | "operations";

/** 왼쪽 메뉴의 작은 묶음 제목(접고 펴지 않음) */
export const ADMIN_MENU_GROUP_LABELS: Record<AdminMenuGroup, string> = { shop: "상품·판매", partner: "공급사·정산", operations: "운영" };

export type AdminMenuPage = { section: AdminSection; label: string };
/** 메뉴 하나. pages[0]이 메뉴를 눌렀을 때 여는 화면이고, 화면이 둘 이상이면 화면 위에 탭 줄이 생깁니다. */
export type AdminMenu = { key: AdminMenuKey; label: string; group?: AdminMenuGroup; pages: readonly AdminMenuPage[] };

export const ADMIN_MENUS: readonly AdminMenu[] = [
  { key: "home", label: "홈", pages: [{ section: "home", label: "홈" }] },
  {
    key: "products",
    label: "상품 관리",
    group: "shop",
    pages: [
      { section: "products", label: "상품 리스트" },
      { section: "categories", label: "카테고리" },
      { section: "bundles", label: "옵션 묶음" },
      { section: "newProducts", label: "신규상품" },
      { section: "sort", label: "진열순서" },
      { section: "shippingPolicies", label: "배송 정책" },
      { section: "history", label: "가격변동 이력" }
    ]
  },
  { key: "sync", label: "발주오라 동기화", group: "shop", pages: [{ section: "sync", label: "발주오라 동기화" }] },
  {
    key: "sales",
    label: "판매·매출",
    group: "shop",
    pages: [
      { section: "sales", label: "판매 현황" },
      { section: "salesAnalysis", label: "매출 분석" },
      { section: "buyers", label: "매출처(셀러)" }
    ]
  },
  // 환불 송금(2026-12-17): MD가 자주 쓰는 일이라 묶지 않고 메뉴 하나
  { key: "refunds", label: "환불 송금", group: "shop", pages: [{ section: "refunds", label: "환불 송금" }] },
  {
    key: "suppliers",
    label: "공급사 관리",
    group: "partner",
    pages: [
      { section: "suppliers", label: "공급사 목록" },
      { section: "supplierRequests", label: "변경 요청" },
      { section: "sourcing", label: "입점·소싱 요청" },
      // 삭제된 공급사(2026-12-25 관리자 요청 — 공급사 목록 위 '영구 삭제한 공급사' 칸 대신 탭 하나): 영구 삭제한 공급사 목록(읽기만)
      { section: "deletedSuppliers", label: "삭제된 공급사" }
    ]
  },
  {
    key: "money",
    label: "정산·세금계산서",
    group: "partner",
    pages: [
      { section: "settlements", label: "공급사 정산" },
      { section: "settlementMails", label: "정산서 발송내역" },
      { section: "taxInvoices", label: "세금계산서" }
    ]
  },
  {
    key: "bank",
    label: "통장 입출금",
    group: "partner",
    pages: [
      { section: "bankAccount", label: "입/출금 조회" },
      { section: "purchaseReconcile", label: "출금 대조" }
    ]
  },
  // 셀러 회원(2026-12-19 관리자 요청 "위탁셀러 관리하는 회원 메뉴를 따로"): 간편 회원가입(아이디·비밀번호, 2026-12-20) 회원 · 가격/키워드 분석 잠금 · 마케팅 동의 엑셀
  { key: "members", label: "셀러 회원", group: "operations", pages: [{ section: "members", label: "셀러 회원" }] },
  {
    key: "notices",
    label: "공지·팝업",
    group: "operations",
    pages: [
      { section: "notices", label: "공지·필독" },
      { section: "popups", label: "팝업 관리" },
      { section: "picks", label: "추천 상품" },
      { section: "kakaoNotices", label: "품절·가격 카톡" },
      { section: "usageGuide", label: "사용방법" },
      { section: "encyclopedia", label: "백과사전 검색량" }
    ]
  },
  {
    key: "settings",
    label: "설정",
    group: "operations",
    pages: [
      { section: "settings", label: "내 설정" },
      { section: "admins", label: "관리자 계정" },
      { section: "backup", label: "DB 백업" }
    ]
  }
];

const MENU_BY_SECTION = new Map<AdminSection, AdminMenu>(ADMIN_MENUS.flatMap((menu) => menu.pages.map((page) => [page.section, menu] as const)));

/** 이 화면이 들어 있는 메뉴(모르는 화면이면 홈) */
export function adminMenuOf(section: AdminSection): AdminMenu {
  return MENU_BY_SECTION.get(section) ?? ADMIN_MENUS[0];
}

/** 메뉴를 누르면 여는 주소 = 그 메뉴의 첫 화면 */
export function adminMenuHref(menu: AdminMenu): string {
  return `/admin/${menu.pages[0].section}`;
}

/** 탭 줄·제목에 쓰는 화면 이름(메뉴 안 이름) */
export function adminPageLabel(section: AdminSection): string {
  return adminMenuOf(section).pages.find((page) => page.section === section)?.label ?? "";
}
