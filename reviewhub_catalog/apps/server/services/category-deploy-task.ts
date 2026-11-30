// 운영 배포 때 1회(2026-11-30 관리자 요청 — deploy-tasks.ts가 부름):
// "기타 카테고리만 지워 줘(상품이 들어 있어 내가 지우기 어려움) · 💊 국내 건강식품 지워 줘(💊 건강식품으로 바뀐 것)
//  · 💊 건강식품 → 🚚 국내 건강식품(발주오라는 내가 바꿈) · 순서는 발주오라 최종 순서
//    (🥦 식자재 → 🥕 농산 → 🐟 수산 → 🥩 축산 → 🎁 선물세트 → 🥫 식품 → 김치류 → 🚚 국내 건강식품 → ✈️ 해외 건강식품 → 🌍 브랜드별 → 🛒 해외직구)"
// ①② 국내배송 '건강식품'·'국내 건강식품' 1차(이모지·띄어쓰기 무시)를 하나로: 💊 건강식품 칸을 남기고(배포 전에 맞추기로 이름이 먼저
//    바뀌었으면 🚚 국내 건강식품 칸 → 상품이 많은 칸) 💊 국내 건강식품의 넣은 카테고리·아래 칸·상품(상품 저장 규칙 그대로,
//    가격변동·활동 기록 없음)을 옮긴 뒤 지우고, 남긴 칸 이름을 🚚 국내 건강식품으로
// ③ 📦 기타(국내·해외) 상품 → 발주오라 상품 카테고리(브랜드별에만 있으면 🌍 브랜드별) → 이름에 '선물세트'면 🎁 선물세트
//    → 이름이 같은 상품·같은 공급사 상품의 카테고리 → 국내는 🥫 식품 · 해외는 ✈️ 해외 건강식품 → 📦 기타 삭제
//    (판매기간 없이 판매중인 상품을 제철 카테고리로 옮기면 '상시 판매'로 둬서 지금처럼 판매중)
// ④ 1차 카테고리 순서 = 발주오라 최종 순서((순서 + 1) × 10)
// 상품은 지우지 않습니다. 바뀐 것이 있으면 공개 단가표 바뀜 표시를 올립니다.
// 결과는 서버 기록 `[category-cleanup] deploy {...}`과 baljuora_sync_store `deploy_task:<이름>`에 남습니다.
import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { executeSql, getDb } from "../_core/db";
import { categories, productCategories, products, subcategories } from "../db/schema";
import { isReservedCategoryName } from "@repo/shared/category-tree";
import { plainCategoryName } from "@repo/shared/supply-status";
import { removeCategory } from "./catalog";
import { bumpCatalogRevision } from "./catalog-version";
import { finishCategoryCleanup, getCategoryCleanup, moveCleanupProducts } from "./category-cleanup";
import { createCategoryFallback } from "./category-fallback";
import { categoryTreeReady } from "./category-links";

export const HEALTH_OLD_NAME = "💊 건강식품";
export const HEALTH_NEW_NAME = "🚚 국내 건강식품";
// 발주오라 최종 1차 순서(이모지 뺀 이름)
export const FINAL_ROOT_ORDER = ["식자재", "농산", "수산", "축산", "선물세트", "식품", "김치류", "국내 건강식품", "해외 건강식품", "브랜드별", "해외직구"];
const MOVE_CHUNK = 50;

const nowIso = () => new Date().toISOString();
const compact = (name: string) => plainCategoryName(name).replace(/\s+/g, "");

export type CategoryCleanupTaskResult = {
  renamed: boolean;
  merged: number;
  etcMoved: Record<string, number>;
  keptOnSale: number;
  failed: string[];
  deleted: string[];
  blocked: string[];
  reordered: number;
  // 지운 카테고리를 적어 둔 판매 줄을 상품의 지금 카테고리로 고친 수(판매 현황 '카테고리 순위')
  salesLines: number;
};

export async function runCategoryCleanupTask(by = "카테고리 정리(배포 때 자동)"): Promise<CategoryCleanupTaskResult> {
  const db = getDb();
  const result: CategoryCleanupTaskResult = { renamed: false, merged: 0, etcMoved: {}, keptOnSale: 0, failed: [], deleted: [], blocked: [], reordered: 0, salesLines: 0 };
  const deletedIds: string[] = [];
  let rows = await db.select().from(categories);
  const reload = async () => {
    rows = await db.select().from(categories);
  };
  const active = () => rows.filter((row) => row.isActive);
  const ready = await categoryTreeReady();

  // ①② 국내 건강식품 1차를 하나로: 남길 칸 = 💊 건강식품(이모지 뺀 이름 '건강식품') → 없으면 이미 🚚 국내 건강식품인 칸 → 상품이 많은 칸.
  //    이름이 '국내 건강식품'인 다른 1차(💊 국내 건강식품)는 넣은 카테고리·아래 칸 → 상품 대표 카테고리 순서로 옮긴 뒤 지우고,
  //    남긴 칸 이름을 🚚 국내 건강식품으로. 배포 전에 '발주오라와 똑같이 맞추기'로 어느 칸 이름이 먼저 바뀌어 있어도 같은 결과.
  const liveCount = new Map<string, number>();
  for (const row of await db.select({ categoryId: products.categoryId }).from(products).where(isNull(products.deletedAt))) liveCount.set(row.categoryId, (liveCount.get(row.categoryId) ?? 0) + 1);
  const healthRoots = active().filter((row) => !isReservedCategoryName(row.name) && row.shippingType === "domestic" && (compact(row.name) === compact(HEALTH_OLD_NAME) || compact(row.name) === compact(HEALTH_NEW_NAME)));
  const keeperRank = (row: (typeof rows)[number]) => [compact(row.name) === compact(HEALTH_OLD_NAME) ? 0 : 1, row.name.trim() === HEALTH_NEW_NAME ? 0 : 1, -(liveCount.get(row.id) ?? 0)];
  const keeper = [...healthRoots].sort((first, second) => {
    const a = keeperRank(first);
    const b = keeperRank(second);
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || first.id.localeCompare(second.id);
  })[0];
  if (keeper) {
    for (const mergeFrom of healthRoots.filter((row) => row.id !== keeper.id)) {
      // 넣은 카테고리부터 옮겨야 대표 카테고리를 바꿀 때(예전 대표 1차 아래 칸 빼기) 아래 칸 연결이 지워지지 않음
      if (ready) {
        const linked = await db.select({ productId: productCategories.productId }).from(productCategories).where(and(eq(productCategories.categoryId, mergeFrom.id), eq(productCategories.subcategoryId, "")));
        if (linked.length > 0) await db.insert(productCategories).values(linked.map((row) => ({ productId: row.productId, categoryId: keeper.id, subcategoryId: "", sortOrder: 0, source: "admin" }))).onConflictDoNothing();
        await db.update(productCategories).set({ categoryId: keeper.id }).where(and(eq(productCategories.categoryId, mergeFrom.id), ne(productCategories.subcategoryId, "")));
        await db.delete(productCategories).where(eq(productCategories.categoryId, mergeFrom.id));
      }
      await db.update(subcategories).set({ categoryId: keeper.id, updatedAt: nowIso() }).where(eq(subcategories.categoryId, mergeFrom.id));
      const live = await db.select({ id: products.id }).from(products).where(and(eq(products.categoryId, mergeFrom.id), isNull(products.deletedAt)));
      for (let start = 0; start < live.length; start += MOVE_CHUNK) {
        const moved = await moveCleanupProducts({ moves: live.slice(start, start + MOVE_CHUNK).map((row) => ({ productId: row.id, categoryId: keeper.id })), keepOnSale: true }, by);
        result.merged += moved.moved;
        result.keptOnSale += moved.keptOnSale;
        result.failed.push(...moved.failed.map((item) => `${item.name}: ${item.error}`));
      }
      await db.update(products).set({ categoryId: keeper.id }).where(and(eq(products.categoryId, mergeFrom.id), isNotNull(products.deletedAt)));
      try {
        await removeCategory(mergeFrom.id);
        result.deleted.push(mergeFrom.name);
        deletedIds.push(mergeFrom.id);
      } catch (error) {
        result.blocked.push(`${mergeFrom.name}: ${error instanceof Error ? error.message : "지우지 못했습니다"}`);
      }
    }
    if (keeper.name.trim() !== HEALTH_NEW_NAME) {
      await db.update(categories).set({ name: HEALTH_NEW_NAME, updatedAt: nowIso() }).where(eq(categories.id, keeper.id));
      result.renamed = true;
    }
    await reload();
  }

  // ③ 📦 기타(국내·해외)
  const etcRoots = active().filter((row) => isReservedCategoryName(row.name));
  if (etcRoots.length > 0) {
    const etcIds = new Set(etcRoots.map((row) => row.id));
    const view = await getCategoryCleanup();
    const usable = (shippingType: string) => active().filter((row) => !etcIds.has(row.id) && row.shippingType === shippingType);
    const gift = (shippingType: string) => usable(shippingType).find((row) => compact(row.name) === "선물세트");
    const lastResort = (shippingType: string) => usable(shippingType).find((row) => compact(row.name) === (shippingType === "overseas" ? "해외건강식품" : "식품"));
    const anyCategory = createCategoryFallback(rows, [], { exclude: etcIds });
    const nameOf = new Map(rows.map((row) => [row.id, row.name]));
    const moves: Array<{ productId: string; categoryId: string }> = [];
    for (const product of view.products.filter((item) => etcIds.has(item.from))) {
      const fromBaljuora = product.suggestion.why === "baljuora" || product.suggestion.why === "baljuoraBrand" ? product.suggestion.to : null;
      const giftId = /선물\s*세트/.test(product.name) ? gift(product.shippingType)?.id ?? null : null;
      const to = fromBaljuora ?? giftId ?? product.suggestion.to ?? lastResort(product.shippingType)?.id ?? anyCategory({ name: product.name, shippingType: product.shippingType })?.categoryId ?? null;
      if (to) moves.push({ productId: product.id, categoryId: to });
      else result.failed.push(`${product.name}: 옮길 카테고리를 찾지 못했습니다`);
    }
    for (let start = 0; start < moves.length; start += MOVE_CHUNK) {
      const part = moves.slice(start, start + MOVE_CHUNK);
      const moved = await moveCleanupProducts({ moves: part, keepOnSale: true }, by);
      result.keptOnSale += moved.keptOnSale;
      const failedIds = new Set(moved.failed.map((item) => item.id));
      for (const move of part) {
        if (failedIds.has(move.productId)) continue;
        const name = nameOf.get(move.categoryId) ?? move.categoryId;
        result.etcMoved[name] = (result.etcMoved[name] ?? 0) + 1;
      }
      result.failed.push(...moved.failed.map((item) => `${item.name}: ${item.error}`));
    }
    const finished = await finishCategoryCleanup({ categoryIds: [...etcIds] });
    deletedIds.push(...finished.deleted.map((item) => item.id));
    result.deleted.push(...finished.deleted.map((item) => `${item.name}(${etcRoots.find((row) => row.id === item.id)?.shippingType === "overseas" ? "해외" : "국내"})`));
    result.blocked.push(...finished.blocked.map((item) => `${item.name}: ${item.reason}`));
    await reload();
  }

  // ④ 1차 순서 = 발주오라 최종 순서
  for (const [index, plain] of FINAL_ROOT_ORDER.entries()) {
    const sortOrder = (index + 1) * 10;
    const targets = active().filter((row) => !isReservedCategoryName(row.name) && compact(row.name) === plain.replace(/\s+/g, "") && row.sortOrder !== sortOrder);
    if (targets.length === 0) continue;
    await db.update(categories).set({ sortOrder, updatedAt: nowIso() }).where(inArray(categories.id, targets.map((row) => row.id)));
    result.reordered += targets.length;
  }
  // 판매 현황 '카테고리 순위'가 지운 카테고리를 "(삭제된 카테고리)"로 묶지 않게: 그 카테고리를 적어 둔 판매 줄은 상품의 지금 카테고리로
  // (주문 동기화 때 다시 적는 값과 같음 · 실패해도 정리는 그대로 — 다음 주문 동기화 때 새로 적힘)
  if (deletedIds.length > 0) {
    try {
      const updated = await executeSql(
        `UPDATE baljuora_sales_lines SET categoryId = (SELECT p.categoryId FROM products p WHERE p.id = baljuora_sales_lines.productId) WHERE categoryId IN (${deletedIds.map(() => "?").join(", ")}) AND productId IN (SELECT id FROM products)`,
        deletedIds
      );
      result.salesLines = Number(updated.rowsAffected ?? 0);
    } catch (error) {
      result.blocked.push(`판매 줄 카테고리: ${error instanceof Error ? error.message.slice(0, 120) : "고치지 못했습니다"}`);
    }
  }
  // 공개 단가표가 바뀐 카테고리(이름·순서·지운 📦 기타)를 바로 다시 받게 바뀜 표시를 올림(실패해도 정리는 그대로)
  const changed = result.renamed || result.merged > 0 || result.deleted.length > 0 || result.reordered > 0 || Object.keys(result.etcMoved).length > 0;
  if (changed) await bumpCatalogRevision();
  console.info("[category-cleanup] deploy", JSON.stringify(result));
  return result;
}
