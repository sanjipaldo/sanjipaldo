// 카테고리 트리(2차·3차 subcategories.parentId)와 상품 여러 카테고리(product_categories) — migration 040.
// 미리보기 배포는 운영 DB를 같이 쓰고 새 마이그레이션은 운영 배포 때만 적용되므로, 040 전 DB에서는 3차 칸·여러 카테고리 없이
// 예전처럼 동작합니다(읽기는 빈 값, 저장은 안내 오류). 같은 서버(프로세스) 안에서는 확인 결과를 기억합니다.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { buildCategoryTreeIndex, linksAfterPrimaryChange, sameLinkList, type CategoryTreeIndex } from "@repo/shared/category-tree";
import { DatabaseError, getDb } from "../_core/db";
import { categories, productCategories, products, subcategories, subcategoriesBefore040 } from "../db/schema";

export const CATEGORY_TREE_NOT_READY_MESSAGE = "카테고리 여러 개·3차 카테고리는 DB 업데이트(040)가 적용된 뒤 쓸 수 있어요. 운영 배포 후 다시 해 주세요.";

let readyCache: boolean | null = null;

/** 040 칸·표가 없어서 난 오류인지 */
export function isMissingCategoryTree(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => (/no such table/i.test(text) && text.includes("product_categories"))
    || ((text.includes("no such column") || text.includes("has no column named")) && text.includes("parentId")));
}

/** 040(3차 칸·상품 여러 카테고리 표)이 이 DB에 있으면 true */
export async function categoryTreeReady(): Promise<boolean> {
  if (readyCache !== null) return readyCache;
  try {
    const db = getDb();
    await db.select({ parentId: subcategories.parentId }).from(subcategories).limit(1);
    await db.select({ productId: productCategories.productId }).from(productCategories).limit(1);
    readyCache = true;
  } catch (error) {
    const missingSubcategories = error instanceof Error && /no such table/i.test(error.message) && error.message.includes("subcategories");
    if (!isMissingCategoryTree(error) && !missingSubcategories) throw error;
    readyCache = false;
    console.warn("[category-tree] migration 040 칸·표가 아직 없어 카테고리 여러 개 없이 동작해요(운영 배포 뒤 자동으로 바뀜)");
  }
  return readyCache;
}

/** 테스트용(칸·표를 지운 DB로 바꿀 때) */
export function resetCategoryTreeReadyForTest() {
  readyCache = null;
}

export type SubcategoryRow = {
  id: string;
  categoryId: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

// 2차·3차 카테고리(040 전 DB면 parentId 없이 = 모두 2차)
export async function loadSubcategoryRows(options: { includeInactive?: boolean } = {}): Promise<SubcategoryRow[]> {
  const db = getDb();
  const where = options.includeInactive ? undefined : eq(subcategories.isActive, true);
  try {
    if (await categoryTreeReady()) {
      const rows = await db.select().from(subcategories).where(where).orderBy(asc(subcategories.categoryId), asc(subcategories.sortOrder), asc(subcategories.name));
      return rows.map((row) => ({ ...row, parentId: row.parentId || null }));
    }
    const rows = await db.select().from(subcategoriesBefore040).where(options.includeInactive ? undefined : eq(subcategoriesBefore040.isActive, true)).orderBy(asc(subcategoriesBefore040.categoryId), asc(subcategoriesBefore040.sortOrder), asc(subcategoriesBefore040.name));
    return rows.map((row) => ({ ...row, parentId: null }));
  } catch (error) {
    // 035 전 DB(2차 카테고리 표 없음)
    if (error instanceof Error && /no such table/i.test(error.message) && error.message.includes("subcategories")) return [];
    throw error;
  }
}

export async function loadCategoryTree() {
  const [roots, subs] = await Promise.all([
    getDb().select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.shippingType), asc(categories.sortOrder)),
    loadSubcategoryRows()
  ]);
  return { roots, subs, index: buildCategoryTreeIndex(roots, subs) };
}

// 상품 id → 함께 넣은 카테고리 칸 id(1차면 1차 id, 2차·3차면 그 id). 040 전 DB면 빈 맵.
export async function loadCategoryLinks(productIds?: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (productIds && productIds.length === 0) return result;
  if (!(await categoryTreeReady())) return result;
  const db = getDb();
  const select = () => db.select({ productId: productCategories.productId, categoryId: productCategories.categoryId, subcategoryId: productCategories.subcategoryId }).from(productCategories);
  const rows = [];
  if (productIds && productIds.length <= 400) {
    rows.push(...await select().where(inArray(productCategories.productId, productIds)).orderBy(asc(productCategories.productId), asc(productCategories.sortOrder)));
  } else {
    rows.push(...await select().orderBy(asc(productCategories.productId), asc(productCategories.sortOrder)));
  }
  const wanted = productIds && productIds.length > 400 ? new Set(productIds) : null;
  for (const row of rows) {
    if (wanted && !wanted.has(row.productId)) continue;
    const list = result.get(row.productId) ?? [];
    list.push(row.subcategoryId || row.categoryId);
    result.set(row.productId, list);
  }
  return result;
}

type LinkRow = typeof productCategories.$inferInsert;

function rowsFor(productId: string, links: string[], index: CategoryTreeIndex, source: string): { rows: LinkRow[]; unknown: string[] } {
  const rows: LinkRow[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  links.forEach((link) => {
    const node = index.nodes.get(link);
    if (!node) {
      unknown.push(link);
      return;
    }
    if (seen.has(node.id)) return;
    seen.add(node.id);
    rows.push({ productId, categoryId: node.rootId, subcategoryId: node.isRoot ? "" : node.id, sortOrder: rows.length, source });
  });
  return { rows, unknown };
}

// 여러 상품의 함께 넣은 카테고리를 한꺼번에 바꿉니다(빈 목록 = 예전처럼 대표 카테고리 하나). 없는 칸 id는 빼고 알려 줍니다.
export async function replaceCategoryLinksBulk(entries: Array<{ productId: string; links: string[] }>, source: "admin" | "baljuora", index?: CategoryTreeIndex) {
  if (entries.length === 0) return { saved: 0, unknown: [] as Array<{ productId: string; link: string }> };
  if (!(await categoryTreeReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", CATEGORY_TREE_NOT_READY_MESSAGE, 409);
  const tree = index ?? (await loadCategoryTree()).index;
  const db = getDb();
  const unknown: Array<{ productId: string; link: string }> = [];
  const allRows: LinkRow[] = [];
  for (const entry of entries) {
    const built = rowsFor(entry.productId, entry.links, tree, source);
    allRows.push(...built.rows);
    for (const link of built.unknown) unknown.push({ productId: entry.productId, link });
  }
  const ids = [...new Set(entries.map((entry) => entry.productId))];
  for (let start = 0; start < ids.length; start += 200) {
    const chunk = ids.slice(start, start + 200);
    const chunkSet = new Set(chunk);
    const chunkRows = allRows.filter((row) => chunkSet.has(row.productId));
    await db.transaction(async (tx) => {
      await tx.delete(productCategories).where(inArray(productCategories.productId, chunk));
      for (let offset = 0; offset < chunkRows.length; offset += 150) {
        await tx.insert(productCategories).values(chunkRows.slice(offset, offset + 150));
      }
    });
  }
  return { saved: ids.length, unknown };
}

export async function replaceCategoryLinks(productId: string, links: string[], source: "admin" | "baljuora", index?: CategoryTreeIndex) {
  const result = await replaceCategoryLinksBulk([{ productId, links }], source, index);
  return result.unknown;
}

// 대표 카테고리를 바꾼 상품: 예전 대표 카테고리 아래 칸은 빼고 새 대표 카테고리를 넣습니다(함께 넣은 카테고리가 있을 때만).
export async function adjustLinksForPrimaryChange(productId: string, previousPrimary: string | null, nextPrimary: string) {
  if (!previousPrimary || previousPrimary === nextPrimary) return;
  if (!(await categoryTreeReady())) return;
  const current = (await loadCategoryLinks([productId])).get(productId) ?? [];
  if (current.length === 0) return;
  const { index } = await loadCategoryTree();
  const next = linksAfterPrimaryChange(index, current, previousPrimary, nextPrimary);
  if (sameLinkList(current, next) && current.every((id, position) => next[position] === id)) return;
  await replaceCategoryLinks(productId, next, "admin", index);
}

// 카테고리 칸마다 상품 수(지운 상품 제외, 대표 카테고리 + 함께 넣은 카테고리와 그 아래 칸, 상품마다 한 번)
export async function categoryProductCounts(index: CategoryTreeIndex) {
  const db = getDb();
  const [productRows, links] = await Promise.all([
    db.select({ id: products.id, categoryId: products.categoryId }).from(products).where(sql`${products.deletedAt} IS NULL`),
    loadCategoryLinks()
  ]);
  const counts = new Map<string, number>();
  for (const product of productRows) {
    const nodes = new Set<string>();
    if (product.categoryId) nodes.add(product.categoryId);
    for (const link of links.get(product.id) ?? []) {
      let current = index.nodes.get(link);
      for (let depth = 0; current && depth < 8; depth += 1) {
        nodes.add(current.id);
        current = current.parentId ? index.nodes.get(current.parentId) : undefined;
      }
    }
    for (const node of nodes) counts.set(node, (counts.get(node) ?? 0) + 1);
  }
  return counts;
}

// 이 칸(또는 그 아래 칸)에 넣은 상품이 있는지 — 카테고리 삭제 막기에 씀
export async function categoryHasLinkedProducts(nodeIds: string[], rootId?: string) {
  if (!(await categoryTreeReady()) || nodeIds.length === 0) return false;
  const db = getDb();
  const condition = rootId
    ? eq(productCategories.categoryId, rootId)
    : inArray(productCategories.subcategoryId, nodeIds);
  const rows = await db.select({ productId: productCategories.productId })
    .from(productCategories)
    .innerJoin(products, and(eq(products.id, productCategories.productId), sql`${products.deletedAt} IS NULL`))
    .where(condition)
    .limit(1);
  return rows.length > 0;
}
