// 카테고리를 모르는 상품을 넣을 곳(2026-11-30 관리자 요청 "발주오라에는 기타 카테고리가 없다 — DB센터에서 국내·해외 기타를 아예 삭제").
// 예전에는 엑셀 신규 등록·발주오라에만 있는 상품 가져오기가 카테고리를 모르면 '📦 기타'(없으면 새로 만듦)에 넣었습니다. 이제는
//   1) 이름이 같은 상품(무게·개수·등급을 뺀 이름, 같은 배송유형)이 가장 많이 있는 카테고리
//   2) 같은 공급사(매입처) 상품이 가장 많이 있는 카테고리
//   3) 아직 남아 있는 '📦 기타'(같은 배송유형 — 지우기 전 DB 호환)
//   4) 그 배송유형의 첫 카테고리(농산 → 수산 → … 기본 분류 순서)
// 순서로 고르고, 새 '📦 기타'는 만들지 않습니다. 기타 정리(category-cleanup.ts)의 제안은 1)·2)만 씁니다(guessOnly).
import { groupBaseKey } from "@repo/shared/product-groups";
import { defaultCategoryOrder } from "@repo/shared/auto-display-order";
import { isReservedCategoryName } from "@repo/shared/category-tree";

type CategoryRow = { id: string; name: string; shippingType: string; sortOrder: number; isActive: boolean };
type ProductRow = { name: string; supplierName?: string | null; shippingType: string; categoryId: string };
export type FallbackReason = "sameName" | "sameSupplier" | "etc" | "first";
export type FallbackPick = { categoryId: string; reason: FallbackReason };

function add(map: Map<string, Map<string, number>>, key: string, categoryId: string) {
  const counts = map.get(key) ?? new Map<string, number>();
  counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
  map.set(key, counts);
}

export function createCategoryFallback(categoryRows: CategoryRow[], productRows: ProductRow[], options: { exclude?: Set<string>; guessOnly?: boolean } = {}) {
  const active = categoryRows.filter((category) => category.isActive);
  const reserved = new Set(active.filter((category) => isReservedCategoryName(category.name)).map((category) => category.id));
  const blocked = new Set([...reserved, ...(options.exclude ?? [])]);
  const usable = new Set(active.filter((category) => !blocked.has(category.id)).map((category) => category.id));
  const shippingOf = new Map(active.map((category) => [category.id, category.shippingType]));
  const byName = new Map<string, Map<string, number>>();
  const bySupplier = new Map<string, Map<string, number>>();
  for (const product of productRows) {
    if (!usable.has(product.categoryId) || shippingOf.get(product.categoryId) !== product.shippingType) continue;
    add(byName, `${product.shippingType}|${groupBaseKey(product.name)}`, product.categoryId);
    const supplier = product.supplierName?.trim();
    if (supplier) add(bySupplier, `${product.shippingType}|${supplier}`, product.categoryId);
  }
  const order = defaultCategoryOrder(active);
  const rank = new Map(order.map((id, index) => [id, index]));
  const top = (counts: Map<string, number> | undefined) => (counts
    ? [...counts.entries()].sort((first, second) => second[1] - first[1] || (rank.get(first[0]) ?? 0) - (rank.get(second[0]) ?? 0))[0]?.[0] ?? null
    : null);
  return (input: { name: string; supplierName?: string | null; shippingType: string }): FallbackPick | null => {
    const byNameTop = top(byName.get(`${input.shippingType}|${groupBaseKey(input.name)}`));
    if (byNameTop) return { categoryId: byNameTop, reason: "sameName" };
    const supplier = input.supplierName?.trim();
    const bySupplierTop = supplier ? top(bySupplier.get(`${input.shippingType}|${supplier}`)) : null;
    if (bySupplierTop) return { categoryId: bySupplierTop, reason: "sameSupplier" };
    if (options.guessOnly) return null;
    const etc = active.find((category) => reserved.has(category.id) && category.shippingType === input.shippingType && !(options.exclude?.has(category.id)));
    if (etc) return { categoryId: etc.id, reason: "etc" };
    const first = order.find((id) => usable.has(id) && shippingOf.get(id) === input.shippingType) ?? order.find((id) => usable.has(id));
    return first ? { categoryId: first, reason: "first" } : null;
  };
}
