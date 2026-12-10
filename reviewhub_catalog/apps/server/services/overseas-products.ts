// 해외 상품 찾기(2026-12-10 관리자 요청 "🛒 해외직구 · ✈️ 해외 건강식품에 속한 상품은 전부 해외 상품 — 과세 세금계산서가 아니라
// 전자계산서(면세)로"). 세금계산서 메뉴가 판매 줄을 과세·면세로 나눌 때 씁니다(services/baljuora-sales.ts hometaxData).
//  · 카테고리: 1차·2차·3차 어디든 이름이 '해외직구'·'해외 건강식품'(이모지·띄어쓰기 무시)이면 그 카테고리와 그 아래 전부
//  · 상품: 대표 카테고리 또는 함께 넣은 카테고리(migration 040 product_categories) 중 하나라도 위 카테고리면 해외 상품
//  · 판매 줄: 이어진 DB센터 상품이 해외 상품이거나, 상품이 없으면 판매 줄에 적어 둔 카테고리(주문 동기화 때)가 위 카테고리
// 지운 상품·숨긴 카테고리도 셉니다(예전 판매 줄이 가리킬 수 있어서). 상품 값은 읽기만 합니다.
import { isOverseasCategoryName } from "@repo/shared/tax-invoice-records";
import { getDb } from "../_core/db";
import { categories, products } from "../db/schema";
import { loadCategoryLinks, loadSubcategoryRows } from "./category-links";

export type OverseasIndex = {
  /** 해외 상품 id */
  products: Set<string>;
  /** 해외 카테고리 id(1차·2차·3차) */
  nodes: Set<string>;
  /** 해외 카테고리 이름(화면 안내용, 1차 이름) */
  rootNames: string[];
};

const MEMO_MS = 10_000;
let memo: { at: number; value: Promise<OverseasIndex> } | null = null;

async function buildIndex(): Promise<OverseasIndex> {
  const db = getDb();
  const [roots, subs] = await Promise.all([
    db.select({ id: categories.id, name: categories.name }).from(categories),
    loadSubcategoryRows({ includeInactive: true })
  ]);
  const nodes = new Set<string>();
  const rootNames: string[] = [];
  for (const root of roots) {
    if (isOverseasCategoryName(root.name)) {
      nodes.add(root.id);
      rootNames.push(root.name);
    }
  }
  // 2차·3차: 자기 이름이 해외 카테고리이거나, 위(2차 → 1차)가 해외 카테고리면
  const byId = new Map(subs.map((sub) => [sub.id, sub]));
  const isOverseasSub = (id: string, depth = 0): boolean => {
    const sub = byId.get(id);
    if (!sub || depth > 4) return false;
    if (isOverseasCategoryName(sub.name)) return true;
    if (sub.parentId) return isOverseasSub(sub.parentId, depth + 1);
    return nodes.has(sub.categoryId);
  };
  for (const sub of subs) if (isOverseasSub(sub.id)) nodes.add(sub.id);
  const overseasProducts = new Set<string>();
  if (nodes.size > 0) {
    const [rows, links] = await Promise.all([
      db.select({ id: products.id, categoryId: products.categoryId }).from(products),
      loadCategoryLinks()
    ]);
    for (const row of rows) if (row.categoryId && nodes.has(row.categoryId)) overseasProducts.add(row.id);
    for (const [productId, list] of links) if (list.some((node) => nodes.has(node))) overseasProducts.add(productId);
  }
  return { products: overseasProducts, nodes, rootNames };
}

/** 해외 상품·카테고리(10초 동안 같은 값을 다시 씀 — 한 화면이 여러 번 부를 때) */
export function overseasIndex(now = Date.now()): Promise<OverseasIndex> {
  if (memo && now - memo.at < MEMO_MS) return memo.value;
  const value = buildIndex().catch((error) => {
    memo = null;
    throw error;
  });
  memo = { at: now, value };
  return value;
}

/** 테스트용: 카테고리·상품을 바꾼 뒤 바로 다시 읽게 */
export function resetOverseasIndexForTest() {
  memo = null;
}

/** 판매 줄이 해외 상품인지(이어진 상품 → 판매 줄 카테고리) */
export function isOverseasLine(index: OverseasIndex, line: { productId: string | null; categoryId: string | null }) {
  if (line.productId && index.products.has(line.productId)) return true;
  return Boolean(line.categoryId && index.nodes.has(line.categoryId));
}
