// 카테고리 거르기(공개 단가표·신규상품·관리자 상품 리스트 공용, 2026-11-30 관리자 요청 "한 상품이 여러 카테고리에 있을 수 있게,
// 전체 상품에서는 하나로"). 상품은 대표 카테고리 또는 함께 넣은 카테고리(그 위 칸 포함) 중 하나라도 맞으면 보이고, 목록에는 한 번만 나옵니다.
import { buildCategoryTreeIndex, flattenTree, nodeLineage, productInCategory, type CategoryTreeIndex } from "@repo/shared/category-tree";
import type { Category, Product, ShippingType, Subcategory } from "../pages/catalog/types";

export type { CategoryTreeIndex };
export { productInCategory };

export function catalogCategoryTree(categories: Category[], subcategories?: Subcategory[] | null): CategoryTreeIndex {
  return buildCategoryTreeIndex(categories, subcategories ?? []);
}

// 함께 넣은 카테고리로 이 1차 카테고리에 든 상품이 있는 1차(배송유형별) — 1차 카테고리 배송유형이 달라도 버튼을 보여 주려고
export function linkedRootsByShipping(tree: CategoryTreeIndex, products: Array<Pick<Product, "shippingType" | "categoryLinks">>) {
  const result: Record<ShippingType, Set<string>> = { domestic: new Set(), overseas: new Set() };
  for (const product of products) {
    for (const link of product.categoryLinks ?? []) {
      const root = tree.nodes.get(link)?.rootId;
      if (root) result[product.shippingType]?.add(root);
    }
  }
  return result;
}

export type ChildChip = { id: string; name: string; count: number };

// 고른 칸들(같은 이름 1차 묶음 포함) 바로 아래 칸 중 상품이 있는 칸(이름이 같으면 하나로 — 국내·해외 1차 아래 같은 이름)
export function childChips(tree: CategoryTreeIndex, parentIds: string[], products: Array<Pick<Product, "categoryId" | "categoryLinks">>): Array<ChildChip & { ids: string[] }> {
  const chips: Array<ChildChip & { ids: string[] }> = [];
  for (const parentId of parentIds) {
    for (const childId of tree.nodes.get(parentId)?.children ?? []) {
      const node = tree.nodes.get(childId);
      if (!node) continue;
      const same = chips.find((chip) => chip.name === node.name);
      if (same) same.ids.push(node.id);
      else chips.push({ id: node.id, name: node.name, count: 0, ids: [node.id] });
    }
  }
  for (const chip of chips) chip.count = products.reduce((total, product) => total + (productInCategory(tree, product, chip.ids) ? 1 : 0), 0);
  return chips.filter((chip) => chip.count > 0);
}

// 상품의 다른 카테고리(대표 카테고리 말고) 경로 — 목록의 '+N' 안내용
export function extraCategoryPaths(tree: CategoryTreeIndex, product: Pick<Product, "categoryId" | "categoryLinks">): string[] {
  const paths: string[] = [];
  for (const link of product.categoryLinks ?? []) {
    if (link === product.categoryId) continue;
    const node = tree.nodes.get(link);
    if (!node) continue;
    // 대표 카테고리 아래 칸이면 대표 카테고리 이름 대신 그 칸 경로를 보여 줌(중복 아님)
    paths.push(node.path);
  }
  return paths;
}

// 관리자 거르기 선택지: 1차 → 2차 → 3차(들여쓰기), 배송유형으로 1차를 거름
export function categoryTreeOptions(tree: CategoryTreeIndex, categories: Category[], shipping: "all" | ShippingType, alsoRoots?: Set<string>) {
  const shippingOf = new Map(categories.map((category) => [category.id, category.shippingType]));
  return flattenTree(tree)
    .filter((node) => shipping === "all" || shippingOf.get(node.rootId) === shipping || Boolean(alsoRoots?.has(node.rootId)))
    .map((node) => ({ id: node.id, depth: node.depth, label: `${node.depth > 1 ? `${"　".repeat(node.depth - 2)}└ ` : ""}${node.name}`, path: node.path }));
}

export function categoryNodePath(tree: CategoryTreeIndex, id: string) {
  return nodeLineage(tree, id).map((nodeId) => tree.nodes.get(nodeId)?.name ?? "").filter(Boolean).join(" > ");
}
