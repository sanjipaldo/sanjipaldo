import { useTheme } from "@/lib/theme";

// 두고푸드 로고(2026-12-02 다크 모드): 기본 모드 = 초록 d + 검은 글자, 다크 모드 = 초록 d + 흰 글자(doogo-food-logo-dark.png).
export const LOGO_COLOR = "/assets/brand/doogo-food-logo-color.png";
export const LOGO_DARK = "/assets/brand/doogo-food-logo-dark.png";

export function useBrandLogoSrc() {
  return useTheme() === "dark" ? LOGO_DARK : LOGO_COLOR;
}
