// 월별 제철상품 칸을 숨길 때(2026-11-30 관리자 요청 "메인 DB 홈에서 브랜드별·건강식품·해외건강식품·해외직구 카테고리를 고르면 월별 제철상품이
// 자동으로 안 보이게 — 그 칸은 농수산물 파트라 건강식품과는 관련이 없어서, 안 보여야 더 깔끔"). 단가표·신규상품 화면이 함께 씁니다.
// - 고른 카테고리 이름(이모지 뺀)에 건강식품·브랜드별·해외직구가 들어가면 숨김
// - '해외배송'에서 '전체 카테고리'일 때도, 해외배송 카테고리가 모두 그런 카테고리면 숨김(해외배송 상품은 건강식품·해외직구뿐이라)
// 숨긴 동안에는 고른 달(월 버튼)로 거르지 않습니다(보이지 않는 거르기로 상품이 빠지지 않게).
import { plainCategoryName } from "@repo/shared/supply-status";
import { isReservedCategoryName } from "@repo/shared/category-tree";

export const NON_PRODUCE_CATEGORY_WORDS = ["건강식품", "브랜드별", "해외직구"];

export function isNonProduceCategoryName(name: string | null | undefined) {
  const plain = plainCategoryName(name ?? "");
  return Boolean(plain) && NON_PRODUCE_CATEGORY_WORDS.some((word) => plain.includes(word));
}

export function hidesSeasonSection(input: { categoryName: string | null | undefined; shippingType: "all" | "domestic" | "overseas"; categories: Array<{ name: string; shippingType: string; isActive?: boolean }> }) {
  if (input.categoryName) return isNonProduceCategoryName(input.categoryName);
  if (input.shippingType !== "overseas") return false;
  const overseas = input.categories.filter((category) => category.shippingType === "overseas" && category.isActive !== false && !isReservedCategoryName(category.name));
  return overseas.length > 0 && overseas.every((category) => isNonProduceCategoryName(category.name));
}
