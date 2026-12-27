// 메뉴마다 아이콘·색(2026-12-03 관리자 요청 "관리자·공급사 센터 모든 메뉴를 메인 홈처럼 통일성 있게 3D로").
// 2026-12-06 관리자 요청("3D로 바꾸고 나서 버벅거린다")으로 메뉴만 3D → 같은 날 두 번째 요청("메뉴 아이콘도 그냥 2D로")으로 2D였다가,
// 멈춤의 진짜 원인(컨테이너 쿼리)을 없앤 뒤 다섯 번째 요청("속도 괜찮아졌으니 왼쪽 메뉴·하단 메뉴 아이콘만 3D로 — 두고푸드와 잘 어울리게")으로
// 메뉴 줄 아이콘은 다시 3D 그림(MenuIcon3D — public/assets/icons3d/<이름>.webp)입니다. 왼쪽 메뉴 줄 · 휴대폰 메뉴 서랍에서 씁니다.
// 색은 메뉴 묶음 색(그림 뒤 옅은 칸 — wise-theme.css .admin-nav-icon.is-3d): 홈 초록 · 상품 관리 주황 · 발주오라 도매몰 파랑 · 공급사·입점 보라 ·
// 공지·운영 청록 · 설정 회색. 두고푸드 느낌으로 홈은 나무가 있는 집(house-garden), 입점·소싱은 악수(handshake).
import type { Icon3DName, PageTone } from "@/components/icon3d/Icon3D";
import type { AdminMenuKey } from "@/lib/admin-menu";

export type SectionIcon = { name: Icon3DName; tone: PageTone };

export const ADMIN_SECTION_ICONS = {
  home: { name: "house-garden", tone: "green" },
  products: { name: "package", tone: "amber" },
  bundles: { name: "basket", tone: "amber" },
  newProducts: { name: "sparkles", tone: "amber" },
  sort: { name: "input-numbers", tone: "amber" },
  categories: { name: "label", tone: "amber" },
  shippingPolicies: { name: "delivery-truck", tone: "amber" },
  history: { name: "mantelpiece-clock", tone: "amber" },
  sync: { name: "arrows-cycle", tone: "blue" },
  sales: { name: "chart-increasing", tone: "blue" },
  // 매출 분석(2026-12-07): 판매 현황 다음, 막대 그래프
  salesAnalysis: { name: "bar-chart", tone: "blue" },
  buyers: { name: "convenience-store", tone: "blue" },
  // 환불 송금(2026-12-17): 매출처에 돈을 돌려주는 메뉴라 되돌아가는 화살표
  refunds: { name: "return-arrow", tone: "blue" },
  suppliers: { name: "farmer", tone: "violet" },
  settlements: { name: "money-bag", tone: "violet" },
  settlementMails: { name: "e-mail", tone: "violet" },
  // 세금계산서(2026-12-05): 공급사·입점 묶음(정산 밑)으로 옮겨 보라
  taxInvoices: { name: "receipt", tone: "violet" },
  // 출금 대조(2026-12-14): 세금계산서 다음, 통장(하나은행) 출금이라 은행 그림
  purchaseReconcile: { name: "bank", tone: "violet" },
  // 입/출금 계좌 조회(2026-12-15): 출금 대조 다음, 통장에 들어온 돈을 보는 메뉴라 받은 편지함(들어옴) 그림
  bankAccount: { name: "inbox-tray", tone: "violet" },
  supplierRequests: { name: "clipboard", tone: "violet" },
  sourcing: { name: "handshake", tone: "violet" },
  // 삭제된 공급사(2026-12-25): 지운 공급사 기록을 모아 두는 칸이라 색인 카드 그림
  deletedSuppliers: { name: "card-index-dividers", tone: "violet" },
  // 셀러 회원(2026-12-19): 가입한 위탁셀러 회원이라 신분증 그림
  members: { name: "id-card", tone: "teal" },
  notices: { name: "loudspeaker", tone: "teal" },
  // 팝업 관리(2026-12-14): 화면 위에 뜨는 팝업이라 휴대폰 그림
  popups: { name: "mobile-phone", tone: "teal" },
  // 추천 상품(2026-12-25): 이번 달 잘 나가는 상품을 골라 보내는 화면이라 트로피 그림
  picks: { name: "trophy", tone: "teal" },
  // 품절·가격 카톡(2026-12-27): 그날 품절 안내·가격 변동 안내 카톡 글을 쓰는 화면이라 메모 그림
  kakaoNotices: { name: "memo", tone: "teal" },
  usageGuide: { name: "open-book", tone: "teal" },
  encyclopedia: { name: "magnifying-glass", tone: "teal" },
  backup: { name: "floppy-disk", tone: "teal" },
  admins: { name: "office-worker", tone: "teal" },
  settings: { name: "gear", tone: "slate" }
} as const satisfies Record<string, SectionIcon>;

export type AdminIconSection = keyof typeof ADMIN_SECTION_ICONS;

// 왼쪽 메뉴 10줄(2026-12-19 메뉴 개편 — lib/admin-menu.ts ADMIN_MENUS)의 그림·색. 화면 하나짜리 메뉴는 그 화면 그림 그대로,
// 묶은 메뉴는 대표 그림: 상품 관리 상자 · 판매·매출 오르는 그래프 · 공급사 관리 농부 · 정산·세금계산서 돈주머니 · 통장 입출금 은행 · 공지·팝업 확성기.
// 색은 묶음별: 상품 주황 · 판매(발주오라) 파랑 · 공급사·정산 보라 · 공지 청록 · 설정 회색.
export const ADMIN_MENU_ICONS = {
  home: ADMIN_SECTION_ICONS.home,
  products: ADMIN_SECTION_ICONS.products,
  sync: ADMIN_SECTION_ICONS.sync,
  sales: ADMIN_SECTION_ICONS.sales,
  refunds: ADMIN_SECTION_ICONS.refunds,
  suppliers: ADMIN_SECTION_ICONS.suppliers,
  money: ADMIN_SECTION_ICONS.settlements,
  bank: ADMIN_SECTION_ICONS.purchaseReconcile,
  members: ADMIN_SECTION_ICONS.members,
  notices: ADMIN_SECTION_ICONS.notices,
  settings: ADMIN_SECTION_ICONS.settings
} as const satisfies Record<AdminMenuKey, SectionIcon>;

export const SUPPLIER_SECTION_ICONS = {
  home: { name: "house-garden", tone: "green" },
  products: { name: "package", tone: "amber" },
  requests: { name: "clipboard", tone: "violet" },
  // 판매 현황(2026-12-08): 관리자 판매 현황과 같은 오르는 그래프
  salesStatus: { name: "chart-increasing", tone: "blue" },
  sales: { name: "money-bag", tone: "violet" },
  account: { name: "id-card", tone: "slate" }
} as const satisfies Record<string, SectionIcon>;

export type SupplierIconSection = keyof typeof SUPPLIER_SECTION_ICONS;

/** 메뉴 서랍 맨 위 역할 칸 3D 그림: 마스터·서브 마스터 방패 · 공급사 농부(공급사 관리 메뉴와 같은 그림) */
export const ADMIN_ROLE_ICON = "shield" as const satisfies Icon3DName;
export const SUPPLIER_ROLE_ICON = "farmer" as const satisfies Icon3DName;

export function adminSectionIcon(section: string): SectionIcon {
  return (ADMIN_SECTION_ICONS as Record<string, SectionIcon>)[section] ?? ADMIN_SECTION_ICONS.home;
}

export function supplierSectionIcon(section: string): SectionIcon {
  return (SUPPLIER_SECTION_ICONS as Record<string, SectionIcon>)[section] ?? SUPPLIER_SECTION_ICONS.home;
}
