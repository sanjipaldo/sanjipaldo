// 관리자·공급사 센터 공용 3D 아이콘(2026-12-03 관리자 요청 "메인 홈처럼 각 메뉴도 통일성 있게 3D로 — 어디는 2D고 어디는 3D라 통일이 안 된다").
// 운영 홈 칸 제목 옆 3D 그림(AdminHomeBoard HomeIcon · .ahb-icon3d)과 같은 받침(흰색 → 옅은 칸 색 그라데이션 + 위 밝은 선 + 색 그림자).
// 그림은 public/assets/icons3d/<이름>.webp(Microsoft Fluent Emoji 3D, MIT — 같은 폴더 LICENSE.txt).
// 쓰는 규칙(모든 메뉴 같게): 큰 아이콘(메뉴 · 페이지 제목 · 숫자 카드 · 빈 화면 · 주요 버튼 · 위 줄 버튼)은 3D,
// 작은 버튼 안 아이콘(저장·닫기·화살표 등)은 지금처럼 선 아이콘 — 모든 것을 3D로 하면 화면이 어지러워서.
import type { CSSProperties } from "react";
import "./icon3d.css";

export type Icon3DName =
  | "arrows-cycle" | "bank" | "bar-chart" | "basket" | "bookmark" | "calendar" | "card-index-dividers" | "chart-increasing"
  | "check-mark-button" | "clapper-board" | "clipboard" | "convenience-store" | "crescent-moon" | "cross-mark" | "delivery-truck"
  | "e-mail" | "eyes" | "farmer" | "fire" | "floppy-disk" | "gear" | "handshake" | "hourglass" | "house" | "house-garden" | "id-card"
  | "inbox-tray" | "input-numbers" | "key" | "label" | "loudspeaker" | "magnifying-glass" | "mantelpiece-clock" | "medal-1"
  | "medal-2" | "medal-3" | "memo" | "mobile-phone" | "money-bag" | "office-worker" | "open-book" | "package" | "question"
  | "receipt" | "repeat" | "return-arrow" | "shield" | "shopping-bags" | "shopping-cart" | "sparkles" | "sun" | "trophy" | "warning";

/** 받침 색(메뉴 묶음 색과 같음: 홈 초록 · 상품 관리 주황 · 발주오라 도매몰 파랑 · 공급사·입점 보라 · 공지·운영 청록 · 설정 회색).
 *  "page" = 지금 화면(.admin-content[data-page-tone])의 색 — 카드 제목 그림이 페이지 제목 받침과 같은 색이 됩니다. */
export type Icon3DTone = "green" | "amber" | "blue" | "violet" | "teal" | "rose" | "slate" | "page";
/** 메뉴·페이지 색("page" 제외) */
export type PageTone = Exclude<Icon3DTone, "page">;

export const icon3dSrc = (name: Icon3DName) => `/assets/icons3d/${name}.webp`;

const PIXELS = { sm: 22, md: 30, lg: 38 } as const;

export function Icon3D({ name, tone = "green", size = "md", bare = false, className }: {
  name: Icon3DName;
  tone?: Icon3DTone;
  size?: "sm" | "md" | "lg";
  /** 받침 없이 그림만(메뉴 줄·버튼 안) */
  bare?: boolean;
  className?: string;
}) {
  const pixels = PIXELS[size];
  return (
    <span className={`icon3d is-${size} tone-${tone}${bare ? " is-bare" : ""}${className ? ` ${className}` : ""}`} aria-hidden="true">
      <img src={icon3dSrc(name)} alt="" width={pixels} height={pixels} decoding="async" draggable={false} />
    </span>
  );
}

/** 페이지 제목 3D 그림: 관리자·공급사 센터 본문 칸(.admin-content)에 붙이면 그 안의 모든 '.admin-page-heading' 제목 왼쪽에 받침 + 그림(icon3d.css) */
export function pageIconProps(name: Icon3DName, tone: PageTone): { style: CSSProperties; "data-page-tone": PageTone } {
  return { style: { ["--page-icon" as string]: `url("${icon3dSrc(name)}")` }, "data-page-tone": tone };
}
