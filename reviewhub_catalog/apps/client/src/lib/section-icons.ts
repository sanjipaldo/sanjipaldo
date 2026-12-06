// 메뉴마다 아이콘·색(2026-12-03 관리자 요청 "관리자·공급사 센터 모든 메뉴를 메인 홈처럼 통일성 있게 3D로").
// 2026-12-06 관리자 요청("3D로 바꾸고 나서 버벅거린다")으로 메뉴만 3D였다가, 같은 날 두 번째 요청("메뉴 아이콘도 그냥 2D로 — 로딩을 잡아먹는다")으로
// 메뉴도 2D 선 아이콘(Icon2D — 이름은 Icon3D.tsx ICON_2D와 같음)입니다. 왼쪽 메뉴 줄 · 휴대폰 메뉴 서랍에서 씁니다.
// 색은 메뉴 묶음 색: 홈 초록 · 상품 관리 주황 · 발주오라 도매몰 파랑 · 공급사·입점 보라 · 공지·운영 청록 · 설정 회색.
import type { Icon3DName, PageTone } from "@/components/icon3d/Icon3D";

export type SectionIcon = { name: Icon3DName; tone: PageTone };

export const ADMIN_SECTION_ICONS = {
  home: { name: "house", tone: "green" },
  products: { name: "package", tone: "amber" },
  bundles: { name: "basket", tone: "amber" },
  newProducts: { name: "sparkles", tone: "amber" },
  sort: { name: "input-numbers", tone: "amber" },
  categories: { name: "label", tone: "amber" },
  shippingPolicies: { name: "delivery-truck", tone: "amber" },
  history: { name: "mantelpiece-clock", tone: "amber" },
  sync: { name: "arrows-cycle", tone: "blue" },
  sales: { name: "chart-increasing", tone: "blue" },
  buyers: { name: "convenience-store", tone: "blue" },
  suppliers: { name: "farmer", tone: "violet" },
  settlements: { name: "money-bag", tone: "violet" },
  settlementMails: { name: "e-mail", tone: "violet" },
  // 세금계산서(2026-12-05): 공급사·입점 묶음(정산 밑)으로 옮겨 보라
  taxInvoices: { name: "receipt", tone: "violet" },
  supplierRequests: { name: "clipboard", tone: "violet" },
  sourcing: { name: "inbox-tray", tone: "violet" },
  notices: { name: "loudspeaker", tone: "teal" },
  usageGuide: { name: "open-book", tone: "teal" },
  encyclopedia: { name: "magnifying-glass", tone: "teal" },
  backup: { name: "floppy-disk", tone: "teal" },
  admins: { name: "office-worker", tone: "teal" },
  settings: { name: "gear", tone: "slate" }
} as const satisfies Record<string, SectionIcon>;

export type AdminIconSection = keyof typeof ADMIN_SECTION_ICONS;

export const SUPPLIER_SECTION_ICONS = {
  home: { name: "house", tone: "green" },
  products: { name: "package", tone: "amber" },
  requests: { name: "clipboard", tone: "violet" },
  sales: { name: "money-bag", tone: "violet" },
  account: { name: "id-card", tone: "slate" }
} as const satisfies Record<string, SectionIcon>;

export type SupplierIconSection = keyof typeof SUPPLIER_SECTION_ICONS;

export function adminSectionIcon(section: string): SectionIcon {
  return (ADMIN_SECTION_ICONS as Record<string, SectionIcon>)[section] ?? ADMIN_SECTION_ICONS.home;
}

export function supplierSectionIcon(section: string): SectionIcon {
  return (SUPPLIER_SECTION_ICONS as Record<string, SectionIcon>)[section] ?? SUPPLIER_SECTION_ICONS.home;
}
