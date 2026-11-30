// DB센터에만 있는 카테고리 정리 · 발주오라와 카테고리 같은지 확인(2026-11-30 관리자 요청 "발주오라에는 기타 카테고리가 없다 —
// DB센터의 국내배송 기타·해외배송 기타를 아예 삭제하고, 최종적으로 발주오라랑 카테고리가 동일한지 체크").
// - 보기(GET): 마지막 '발주오라 상품 불러오기(비교)'로 읽은 발주오라 카테고리 트리와 DB센터 트리를 견준 결과(같음/다른 곳) +
//   지울 수 있는 카테고리(📦 기타·미분류 + 발주오라에 없는 1차) 안 상품마다 옮길 곳 제안
//   (발주오라 상품 카테고리 → 이름이 같은 상품의 카테고리 → 같은 공급사 상품의 카테고리 → 직접 고르기). 아무것도 바꾸지 않습니다.
// - 옮기기(POST …/move, 60개씩): 상품의 대표 카테고리를 바꿈(상품 저장 규칙 그대로, 가격변동·활동 기록 없음).
//   제철 카테고리(농산·수산·축산·선물세트·식품)로 옮기는데 판매기간이 없으면 '상시 판매'로 둬서 지금처럼 판매중으로 보이게(keepOnSale).
// - 끝내기(POST …/finish): 상품이 하나도 남지 않은 카테고리만 지움(그 아래 2차·3차와 함께 넣은 카테고리 연결도). 발주오라에 있는 카테고리는 지우지 않습니다.
import { and, eq, inArray, sql } from "drizzle-orm";
import { DatabaseError, getDb } from "../_core/db";
import { categories, productCategories, products, subcategories } from "../db/schema";
import { isReservedCategoryName, nodeDescendants, productLinksFromBaljuora } from "@repo/shared/category-tree";
import { isSeasonalCategory, plainCategoryName } from "@repo/shared/supply-status";
import { alignRootOf, categoryProductDiffCount, loadCategoryCompareBase, type CategoryCompareBase } from "./baljuora-category-align";
import { asProductInput } from "./catalog-excel";
import { getAdminCatalog, removeCategory, updateProduct } from "./catalog";
import { createCategoryFallback } from "./category-fallback";
import { categoryTreeReady, loadCategoryLinks } from "./category-links";

export type CleanupSuggestion = { to: string | null; why: "baljuora" | "baljuoraBrand" | "sameName" | "sameSupplier" | "pick" };
const MOVE_LIMIT = 60;

type RootRow = { id: string; name: string; shippingType: "domestic" | "overseas"; sortOrder: number; isActive: boolean };

function candidateSets(base: CategoryCompareBase) {
  const { context } = base;
  const compared = context.baljuoraCategories.length > 0;
  const activeRoots = (context.roots as RootRow[]).filter((root) => root.isActive);
  const reserved = activeRoots.filter((root) => isReservedCategoryName(root.name));
  // 발주오라에 없는 칸(비교한 적이 있을 때만 — 발주오라 트리를 모르면 모든 칸이 '없음'으로 보이므로)
  const doogoOnly = compared ? context.plan.doogoOnly : [];
  const doogoOnlyIds = new Set(doogoOnly.map((item) => item.id));
  const rootIds = new Set(activeRoots.map((root) => root.id));
  const doogoOnlyRoots = activeRoots.filter((root) => doogoOnlyIds.has(root.id));
  const candidateRoots = [...reserved, ...doogoOnlyRoots];
  const candidateIds = new Set(candidateRoots.map((root) => root.id));
  // 2차·3차: 맨 위(부모가 발주오라에 있는) DB센터에만 있는 칸만 — 지우면 그 아래도 함께
  const doogoOnlySubs = doogoOnly.filter((item) => {
    if (rootIds.has(item.id)) return false;
    const node = context.tree.nodes.get(item.id);
    if (!node || candidateIds.has(node.rootId)) return false;
    return !(node.parentId && doogoOnlyIds.has(node.parentId));
  });
  return { compared, activeRoots, reserved, doogoOnly, doogoOnlyIds, candidateRoots, candidateIds, doogoOnlySubs };
}

function wouldSeasonEnd(product: { isAlwaysOnSale: boolean; saleStartMonth: number | null; saleEndMonth: number | null; isSoldOut: boolean }, targetName: string | undefined, currentName: string | undefined) {
  if (!targetName || product.isSoldOut || product.isAlwaysOnSale) return false;
  if (!isSeasonalCategory(targetName) || isSeasonalCategory(currentName)) return false;
  return !(product.saleStartMonth && product.saleEndMonth);
}

export async function getCategoryCleanup() {
  const [ready, base] = await Promise.all([categoryTreeReady(), loadCategoryCompareBase()]);
  const { context, linked } = base;
  const sets = candidateSets(base);
  const db = getDb();
  const [productRows, currentLinks] = await Promise.all([
    db.select({
      id: products.id,
      name: products.name,
      productCode: products.productCode,
      imageUrl: products.imageUrl,
      supplierName: products.supplierName,
      shippingType: products.shippingType,
      categoryId: products.categoryId,
      isVisible: products.isVisible,
      isSoldOut: products.isSoldOut,
      isAlwaysOnSale: products.isAlwaysOnSale,
      saleStartMonth: products.saleStartMonth,
      saleEndMonth: products.saleEndMonth
    }).from(products).where(sql`${products.deletedAt} IS NULL`),
    ready ? loadCategoryLinks() : Promise.resolve(new Map<string, string[]>())
  ]);
  const rootById = new Map(sets.activeRoots.map((root) => [root.id, root]));
  const targets = sets.activeRoots.filter((root) => !sets.candidateIds.has(root.id) && !isReservedCategoryName(root.name));
  const targetIds = new Set(targets.map((root) => root.id));
  const guess = createCategoryFallback(context.roots as RootRow[], productRows, { exclude: sets.candidateIds, guessOnly: true });
  const snapshotIds = new Map(linked.map((item) => [item.product.id, item.state.snapshot.categoryIds ?? []]));

  const suggest = (product: (typeof productRows)[number]): CleanupSuggestion => {
    const ids = snapshotIds.get(product.id);
    const usable = (root: string | null | undefined): root is string => Boolean(root && targetIds.has(root) && rootById.get(root)?.shippingType === product.shippingType);
    if (ids && ids.length > 0) {
      const built = productLinksFromBaljuora(ids, context.plan.nodeFor, (node) => alignRootOf(base, node), context.excluded);
      if (usable(built.primary)) return { to: built.primary, why: "baljuora" };
      const brandRoot = built.links.map((link) => alignRootOf(base, link)).find(usable);
      if (brandRoot) return { to: brandRoot, why: "baljuoraBrand" };
    }
    const picked = guess({ name: product.name, supplierName: product.supplierName, shippingType: product.shippingType });
    if (picked && usable(picked.categoryId)) return { to: picked.categoryId, why: picked.reason === "sameSupplier" ? "sameSupplier" : "sameName" };
    return { to: null, why: "pick" };
  };

  // 칸마다 상품 수: 대표 카테고리 + 함께 넣은 카테고리(그 아래 칸 포함), 상품마다 한 번
  const linkCount = (nodeIds: Set<string>) => [...currentLinks.values()].filter((links) => links.some((id) => nodeIds.has(id))).length;
  const primaryCount = new Map<string, number>();
  for (const product of productRows) primaryCount.set(product.categoryId, (primaryCount.get(product.categoryId) ?? 0) + 1);

  const candidateProducts = productRows.filter((product) => sets.candidateIds.has(product.categoryId));
  const items = candidateProducts.map((product) => {
    const suggestion = suggest(product);
    return {
      id: product.id,
      name: product.name,
      productCode: product.productCode,
      imageUrl: product.imageUrl,
      isVisible: product.isVisible,
      shippingType: product.shippingType,
      from: product.categoryId,
      suggestion,
      seasonRisk: suggestion.to ? wouldSeasonEnd(product, rootById.get(suggestion.to)?.name, rootById.get(product.categoryId)?.name) : false
    };
  });

  const doogoOnlyList = [
    ...sets.reserved.map((root) => ({ id: root.id, path: root.name, level: 1, reserved: true, shippingType: root.shippingType, products: (primaryCount.get(root.id) ?? 0) })),
    ...sets.doogoOnly.map((item) => {
      const node = context.tree.nodes.get(item.id);
      const below = new Set(node ? nodeDescendants(context.tree, item.id) : [item.id]);
      const root = rootById.get(item.id);
      return { id: item.id, path: item.path, level: (node?.depth ?? 0) + 1, reserved: false, shippingType: root?.shippingType ?? rootById.get(node?.rootId ?? "")?.shippingType ?? null, products: root ? Math.max(primaryCount.get(root.id) ?? 0, linkCount(below)) : linkCount(below) };
    })
  ];
  const productDiffs = sets.compared ? categoryProductDiffCount(base, currentLinks) : 0;
  const nodes = [...context.tree.nodes.values()];
  const compare = {
    compared: sets.compared,
    lastCompareAt: context.lastCompareAt,
    baljuoraCategoryCount: context.baljuoraCategories.length,
    doogo: { level1: nodes.filter((node) => node.isRoot).length, level2: nodes.filter((node) => node.depth === 1).length, level3: nodes.filter((node) => node.depth === 2).length },
    doogoOnly: doogoOnlyList,
    baljuoraOnly: context.plan.creates.map((create) => context.baljuoraCategories.find((category) => category.id === create.baljuoraId)?.path ?? create.name),
    renames: context.plan.renames.map((rename) => ({ from: rename.from, to: rename.to })),
    moves: context.plan.moves.map((move) => ({ name: move.name, from: move.fromPath, to: move.toPath })),
    reorders: context.plan.reorders.map((reorder) => ({ name: reorder.name, depth: reorder.depth })),
    productDiffs,
    same: sets.compared && doogoOnlyList.length === 0 && context.plan.creates.length === 0 && context.plan.renames.length === 0 && context.plan.moves.length === 0 && context.plan.reorders.length === 0 && productDiffs === 0
  };
  return {
    ready,
    compare,
    candidates: sets.candidateRoots.map((root) => ({ id: root.id, name: root.name, shippingType: root.shippingType, reserved: isReservedCategoryName(root.name), products: primaryCount.get(root.id) ?? 0 })),
    subcategories: sets.doogoOnlySubs.map((item) => {
      const node = context.tree.nodes.get(item.id);
      return { id: item.id, path: item.path, products: linkCount(new Set(node ? nodeDescendants(context.tree, item.id) : [item.id])) };
    }),
    targets: targets.map((root) => ({ id: root.id, name: root.name, shippingType: root.shippingType, seasonal: isSeasonalCategory(root.name) })),
    products: items
  };
}

/** 대표 카테고리 옮기기(60개씩). keepOnSale: 제철 카테고리로 옮길 때 판매기간이 없는 판매중 상품은 '상시 판매'로 */
export async function moveCleanupProducts(input: { moves: Array<{ productId: string; categoryId: string }>; keepOnSale?: boolean }, by: string) {
  const moves = (input.moves ?? []).filter((move) => move && typeof move.productId === "string" && typeof move.categoryId === "string");
  if (moves.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "옮길 상품을 골라 주세요.", 400);
  if (moves.length > MOVE_LIMIT) throw new DatabaseError("DATABASE_QUERY_FAILED", `한 번에 ${MOVE_LIMIT}개까지 옮길 수 있어요.`, 400);
  const [catalog, rootRows] = await Promise.all([
    getAdminCatalog(),
    getDb().select({ id: categories.id, name: categories.name, shippingType: categories.shippingType, isActive: categories.isActive }).from(categories)
  ]);
  const productById = new Map(catalog.products.map((product) => [product.id, product]));
  const rootById = new Map(rootRows.map((root) => [root.id, root]));
  const result = { moved: 0, unchanged: 0, keptOnSale: 0, failed: [] as Array<{ id: string; name: string; error: string }> };
  for (const move of moves) {
    const product = productById.get(move.productId);
    const target = rootById.get(move.categoryId);
    try {
      if (!product) throw new Error("상품을 찾지 못했습니다.");
      if (!target || !target.isActive) throw new Error("옮길 카테고리를 찾지 못했습니다.");
      if (isReservedCategoryName(target.name)) throw new Error("📦 기타로는 옮길 수 없습니다.");
      if (target.shippingType !== product.shippingType) throw new Error(`배송유형이 다른 카테고리예요(상품 ${product.shippingType === "overseas" ? "해외" : "국내"}배송).`);
      if (product.categoryId === target.id) {
        result.unchanged += 1;
        continue;
      }
      const keep = input.keepOnSale !== false && wouldSeasonEnd(product, target.name, rootById.get(product.categoryId)?.name);
      await updateProduct(product.id, { ...asProductInput(product), categoryId: target.id, ...(keep ? { isAlwaysOnSale: true } : {}) }, by, { quiet: true });
      result.moved += 1;
      if (keep) result.keptOnSale += 1;
    } catch (error) {
      result.failed.push({ id: move.productId, name: product?.name ?? move.productId, error: error instanceof Error ? error.message : "옮기지 못했습니다." });
    }
  }
  console.info("[category-cleanup] move", JSON.stringify({ moved: result.moved, unchanged: result.unchanged, keptOnSale: result.keptOnSale, failed: result.failed.length }));
  return result;
}

/** 상품이 남지 않은 카테고리 지우기(📦 기타·발주오라에 없는 칸만). 지운 상품이 그 카테고리를 가리키면 비슷한 카테고리로 옮겨 둡니다. */
export async function finishCategoryCleanup(input: { categoryIds?: string[]; subcategoryIds?: string[] }) {
  const categoryIds = [...new Set((input.categoryIds ?? []).filter((id) => typeof id === "string"))].slice(0, 50);
  const subcategoryIds = [...new Set((input.subcategoryIds ?? []).filter((id) => typeof id === "string"))].slice(0, 200);
  if (categoryIds.length === 0 && subcategoryIds.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "지울 카테고리를 골라 주세요.", 400);
  const [ready, base] = await Promise.all([categoryTreeReady(), loadCategoryCompareBase()]);
  const sets = candidateSets(base);
  const db = getDb();
  const deleted: Array<{ id: string; name: string }> = [];
  const blocked: Array<{ id: string; name: string; reason: string }> = [];
  const deletingRoots = new Set(categoryIds.filter((id) => sets.candidateIds.has(id)));

  for (const id of categoryIds) {
    const root = sets.activeRoots.find((item) => item.id === id);
    if (!root) {
      blocked.push({ id, name: id, reason: "카테고리를 찾지 못했어요." });
      continue;
    }
    if (!sets.candidateIds.has(id)) {
      blocked.push({ id, name: root.name, reason: sets.compared ? "발주오라에 있는 카테고리라 지우지 않았어요." : "발주오라 카테고리를 아직 읽지 않아 📦 기타만 지울 수 있어요." });
      continue;
    }
    const remaining = await db.select({ count: sql<number>`count(*)` }).from(products).where(and(eq(products.categoryId, id), sql`${products.deletedAt} IS NULL`));
    const count = Number(remaining[0]?.count ?? 0);
    if (count > 0) {
      blocked.push({ id, name: root.name, reason: `상품 ${count.toLocaleString("ko-KR")}개가 아직 이 카테고리에 있어요.` });
      continue;
    }
    try {
      // 지운 상품(되살릴 수 있음)이 이 카테고리를 가리키면 같은 배송유형의 비슷한 카테고리로(카테고리가 사라져도 되살릴 때 문제없게)
      const deletedRows = await db.select({ id: products.id, name: products.name, supplierName: products.supplierName, shippingType: products.shippingType, categoryId: products.categoryId })
        .from(products).where(and(eq(products.categoryId, id), sql`${products.deletedAt} IS NOT NULL`));
      if (deletedRows.length > 0) {
        const liveRows = await db.select({ name: products.name, supplierName: products.supplierName, shippingType: products.shippingType, categoryId: products.categoryId }).from(products).where(sql`${products.deletedAt} IS NULL`);
        const pick = createCategoryFallback(base.context.roots as RootRow[], liveRows, { exclude: deletingRoots });
        for (const row of deletedRows) {
          const target = pick({ name: row.name, supplierName: row.supplierName, shippingType: row.shippingType });
          if (target) await db.update(products).set({ categoryId: target.categoryId }).where(eq(products.id, row.id));
        }
      }
      if (ready) await db.delete(productCategories).where(eq(productCategories.categoryId, id));
      await db.delete(subcategories).where(eq(subcategories.categoryId, id));
      await removeCategory(id);
      deleted.push({ id, name: root.name });
    } catch (error) {
      blocked.push({ id, name: root.name, reason: error instanceof Error ? error.message : "지우지 못했어요." });
    }
  }

  const subDeleted: Array<{ id: string; path: string }> = [];
  const allowedSubs = new Set(sets.doogoOnlySubs.map((item) => item.id));
  for (const id of subcategoryIds) {
    const node = base.context.tree.nodes.get(id);
    if (!node || node.isRoot) {
      blocked.push({ id, name: id, reason: "카테고리를 찾지 못했어요." });
      continue;
    }
    if (!allowedSubs.has(id)) {
      blocked.push({ id, name: node.path, reason: "발주오라에 있는 카테고리라 지우지 않았어요." });
      continue;
    }
    try {
      const subtree = nodeDescendants(base.context.tree, id);
      const parentNode = node.parentId ?? node.rootId;
      if (ready) {
        // 그 칸(과 아래 칸)에 넣은 상품은 위 칸에 넣어 둠(상품이 그 갈래에서 빠지지 않게)
        const affected = await db.select({ productId: productCategories.productId }).from(productCategories).where(inArray(productCategories.subcategoryId, subtree));
        const productIds = [...new Set(affected.map((row) => row.productId))];
        for (let start = 0; start < productIds.length; start += 150) {
          const part = productIds.slice(start, start + 150);
          await db.insert(productCategories)
            .values(part.map((productId) => ({ productId, categoryId: node.rootId, subcategoryId: parentNode === node.rootId ? "" : parentNode, sortOrder: 90, source: "admin" })))
            .onConflictDoNothing();
        }
        await db.delete(productCategories).where(inArray(productCategories.subcategoryId, subtree));
      }
      await db.delete(subcategories).where(inArray(subcategories.id, subtree));
      subDeleted.push({ id, path: node.path });
    } catch (error) {
      blocked.push({ id, name: node.path, reason: error instanceof Error ? error.message : "지우지 못했어요." });
    }
  }
  console.info("[category-cleanup] finish", JSON.stringify({ deleted: deleted.map((item) => plainCategoryName(item.name)), subDeleted: subDeleted.length, blocked: blocked.length }));
  return { deleted, subDeleted, blocked };
}
