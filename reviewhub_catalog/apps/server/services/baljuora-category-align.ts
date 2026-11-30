// 발주오라 카테고리와 똑같이 맞추기(발주오라 → DB센터) — 2026-11-30 관리자 요청
// "DB센터랑 발주오라랑 카테고리가 한두 개 달라(발주오라에는 브랜드별이 있음). DB센터에도 발주오라와 똑같이 카테고리를 맞추고, 상품도
//  브랜드별로 들어가는 것까지 똑같이. 국내/해외 건강식품 상품은 브랜드별까지 두 카테고리에 있을 수 있으니 DB센터도 여러 카테고리에 넣고
//  전체 상품에서는 하나로 보이게."
//
// 마지막 비교 때 읽은 발주오라 카테고리 트리와 연결 상품의 카테고리(categoryIds)를 기준으로 DB센터를 맞춥니다. 발주오라는 바꾸지 않습니다.
//   ① 카테고리: 발주오라 트리(브랜드별 > 2차 > 3차 브랜드 포함)를 DB센터 1차·2차·3차로 — 없는 칸은 만들고, 이름이 다르면 발주오라 이름으로,
//      다른 자리에 연결된 칸은 발주오라 자리로 옮기고, 연결(categoryMap·subcategoryMap)을 적음. DB센터에만 있는 칸은 지우지 않음.
//   ② 상품: 연결 상품의 함께 넣은 카테고리 = 발주오라 상품 카테고리 그대로(product_categories), 대표 카테고리 = 브랜드별이 아닌 첫 카테고리의 1차
//      (브랜드별에만 있거나 배송유형이 다른 1차면 지금 대표 카테고리 그대로). 맞춘 상품은 연결 기준도 새로 적어 다음 비교부터 방향이 맞게 보임.
// 관리자가 미리보기를 보고 누르면 시작하고(운영 배포 때 저절로 하지 않음), 한 번에 다 못 하면 화면이 끝날 때까지 이어 부릅니다(서버 함수 60초).
import { and, eq, inArray, sql } from "drizzle-orm";
import { categoryLinksKey, excludedBaljuoraCategoryIds, type BaljuoraCategory, type BaljuoraLinkState } from "@repo/shared/baljuora-sync";
import { buildCategoryTreeIndex, isReservedCategoryName, mirrorRef, nodeDescendants, planCategoryMirror, productLinksFromBaljuora, type CategoryTreeIndex, type MirrorPlan } from "@repo/shared/category-tree";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncJobs, categories, externalProductLinks, productCategories, products, subcategories } from "../db/schema";
import { getBaljuoraSettings, linkState, linkStateJson, loadBaljuoraLinkRows, readSyncStore, refreshCategoryAgreement, saveBaljuoraSettings, STORE_CATEGORIES_KEY, syncGuard, writeSyncStore } from "./baljuora-sync";
import { assertNothingRunning } from "./baljuora-ops-sync";
import { asProductInput } from "./catalog-excel";
import { createCategory, createSubcategory, getAdminCatalog, updateProduct, updateSubcategory } from "./catalog";
import { bumpCatalogRevision } from "./catalog-version";
import { CATEGORY_TREE_NOT_READY_MESSAGE, categoryTreeReady, loadCategoryLinks, loadSubcategoryRows, replaceCategoryLinksBulk } from "./category-links";

const STORE_CATEGORY_ALIGN = "category_align";
const PRODUCT_CHUNK = 150;
const MAX_FAILURES = 40;
const LOCK_EXTRA_MS = 30_000;
const SAMPLE_LIMIT = 30;

type AlignTotals = { createdCategories: number; renamed: number; moved: number; products: number; linksChanged: number; primaryMoved: number; failed: number };
type AlignFailure = { kind: "category" | "product"; id: string; name: string; error: string };
type AlignRun = { startedAt: string; by: string; lockUntil: string | null; treeDone: boolean; skip: string[]; totals: AlignTotals; failures: AlignFailure[]; lastCompareAt: string | null };
export type CategoryAlignLast = { startedAt: string; finishedAt: string; by: string; totals: AlignTotals; failures: AlignFailure[]; doogoOnly: number; lastCompareAt: string | null };
type AlignStore = { run: AlignRun | null; last: CategoryAlignLast | null };

type RootRow = { id: string; name: string; shippingType: "domestic" | "overseas"; sortOrder: number; isActive: boolean };
type ProductRow = { id: string; name: string; categoryId: string; shippingType: "domestic" | "overseas" };
type ProductPlan = {
  productId: string;
  linkId: string;
  name: string;
  current: string[];
  // 맞춘 뒤 함께 넣은 카테고리(새로 만들 칸은 ref)
  next: string[];
  primaryFrom: string;
  primaryTo: string;
  linksChange: boolean;
  primaryMove: boolean;
  baselineStale: boolean;
  primaryReason: "brandOnly" | "shipping" | null;
  unknown: number;
};

function nowIso() {
  return new Date().toISOString();
}

function emptyTotals(): AlignTotals {
  return { createdCategories: 0, renamed: 0, moved: 0, products: 0, linksChanged: 0, primaryMoved: 0, failed: 0 };
}

async function readAlign(): Promise<AlignStore> {
  const store = await readSyncStore<Partial<AlignStore>>(STORE_CATEGORY_ALIGN, {});
  return { run: store.run ?? null, last: store.last ?? null };
}

async function writeAlign(store: AlignStore) {
  await writeSyncStore(STORE_CATEGORY_ALIGN, store);
}

function lockActive(run: AlignRun | null) {
  return Boolean(run?.lockUntil && Date.parse(run.lockUntil) > Date.now());
}

function logLine(step: string, data: Record<string, unknown>) {
  console.log(`[baljuora-category-align] ${step} ${JSON.stringify(data)}`);
}

function pushFailure(run: AlignRun, failure: AlignFailure) {
  run.totals.failed += 1;
  if (run.failures.length < MAX_FAILURES) run.failures.push(failure);
}

function sameSet(first: string[], second: string[]) {
  if (first.length !== second.length) return false;
  const set = new Set(first);
  return second.every((id) => set.has(id));
}

function baljuoraCategoryKey(ids: string[]) {
  return [...ids].sort().join(",") || null;
}

type AlignContext = {
  baljuoraCategories: BaljuoraCategory[];
  lastCompareAt: string | null;
  roots: RootRow[];
  tree: CategoryTreeIndex;
  plan: MirrorPlan;
  excluded: Set<string>;
  settings: Awaited<ReturnType<typeof getBaljuoraSettings>>;
};

async function loadAlignContext(): Promise<AlignContext> {
  const [settings, cached, roots, subs, jobs] = await Promise.all([
    getBaljuoraSettings(),
    readSyncStore<BaljuoraCategory[]>(STORE_CATEGORIES_KEY, []),
    getDb().select({ id: categories.id, name: categories.name, shippingType: categories.shippingType, sortOrder: categories.sortOrder, isActive: categories.isActive }).from(categories),
    loadSubcategoryRows(),
    getDb().select({ finishedAt: sql<string | null>`max(${baljuoraSyncJobs.finishedAt})` }).from(baljuoraSyncJobs).where(and(eq(baljuoraSyncJobs.type, "compare"), eq(baljuoraSyncJobs.status, "done")))
  ]);
  const baljuoraCategories = Array.isArray(cached) ? cached : [];
  const activeRoots = roots.filter((root) => root.isActive);
  const tree = buildCategoryTreeIndex(activeRoots.filter((root) => !isReservedCategoryName(root.name)), subs);
  const plan = planCategoryMirror({
    baljuoraCategories,
    roots: activeRoots,
    subcategories: subs.map((sub) => ({ id: sub.id, categoryId: sub.categoryId, parentId: sub.parentId, name: sub.name, sortOrder: sub.sortOrder })),
    categoryMap: settings.categoryMap,
    subcategoryMap: settings.subcategoryMap
  });
  return {
    baljuoraCategories,
    lastCompareAt: jobs[0]?.finishedAt ?? null,
    roots,
    tree,
    plan,
    excluded: excludedBaljuoraCategoryIds(baljuoraCategories, settings.categoryTreeExclude),
    settings
  };
}

// 맞춘 뒤 칸의 1차: 이미 있는 칸은 그 1차(옮길 칸은 옮길 곳의 1차), 새로 만들 칸은 계획에서 위로 올라가며
function finalRootOf(context: AlignContext, nodeId: string, depth = 0): string | null {
  if (depth > 8) return null;
  if (nodeId.startsWith("new:")) {
    const create = context.plan.creates.find((item) => item.ref === nodeId);
    if (!create) return null;
    return create.parent ? finalRootOf(context, create.parent, depth + 1) : create.ref;
  }
  const move = context.plan.moves.find((item) => item.doogoId === nodeId);
  if (move) return finalRootOf(context, move.parent, depth + 1);
  return context.tree.nodes.get(nodeId)?.rootId ?? null;
}

type LinkedProduct = { linkId: string; product: ProductRow; state: BaljuoraLinkState };

async function loadLinkedProducts(): Promise<LinkedProduct[]> {
  const [rows, productRows] = await Promise.all([
    loadBaljuoraLinkRows(),
    getDb().select({ id: products.id, name: products.name, categoryId: products.categoryId, shippingType: products.shippingType }).from(products).where(sql`${products.deletedAt} IS NULL`)
  ]);
  const byId = new Map(productRows.map((product) => [product.id, product]));
  const seen = new Set<string>();
  const result: LinkedProduct[] = [];
  for (const row of rows) {
    const product = byId.get(row.productId);
    if (!product || seen.has(product.id)) continue;
    const state = linkState(row);
    if (!state || state.snapshot.kind === "bundle") continue;
    seen.add(product.id);
    result.push({ linkId: row.id, product, state });
  }
  return result;
}

// 새로 만들 1차 카테고리의 배송유형: 그 1차가 대표 카테고리가 될 상품의 배송유형 중 많은 쪽, 없으면 이름에 '해외'가 있으면 해외
function newRootShipping(context: AlignContext, linked: LinkedProduct[]) {
  const votes = new Map<string, { domestic: number; overseas: number }>();
  for (const { product, state } of linked) {
    const ids = state.snapshot.categoryIds ?? [];
    const first = ids.find((id) => !context.excluded.has(id) && context.plan.nodeFor[id]);
    if (!first) continue;
    const root = finalRootOf(context, context.plan.nodeFor[first]);
    if (!root?.startsWith("new:")) continue;
    const vote = votes.get(root) ?? { domestic: 0, overseas: 0 };
    vote[product.shippingType] += 1;
    votes.set(root, vote);
  }
  const result = new Map<string, "domestic" | "overseas">();
  for (const create of context.plan.creates.filter((item) => item.depth === 1)) {
    const vote = votes.get(create.ref);
    result.set(create.ref, vote && vote.overseas !== vote.domestic ? (vote.overseas > vote.domestic ? "overseas" : "domestic") : /해외/.test(create.name) ? "overseas" : "domestic");
  }
  return result;
}

function shippingOf(context: AlignContext, rootId: string, newShipping: Map<string, "domestic" | "overseas">) {
  if (rootId.startsWith("new:")) return newShipping.get(rootId) ?? null;
  return context.roots.find((root) => root.id === rootId)?.shippingType ?? null;
}

function planProducts(context: AlignContext, linked: LinkedProduct[], currentLinks: Map<string, string[]>, newShipping: Map<string, "domestic" | "overseas">) {
  const plans: ProductPlan[] = [];
  let unknownIds = 0;
  let empty = 0;
  for (const { linkId, product, state } of linked) {
    const ids = state.snapshot.categoryIds;
    if (ids === undefined) continue;
    if (ids.length === 0) {
      empty += 1;
      continue;
    }
    const built = productLinksFromBaljuora(ids, context.plan.nodeFor, (node) => finalRootOf(context, node), context.excluded);
    unknownIds += built.unknown.length;
    if (built.links.length === 0) continue;
    const current = currentLinks.get(product.id) ?? [];
    let primaryTo = product.categoryId;
    let primaryReason: ProductPlan["primaryReason"] = null;
    if (!built.primary) primaryReason = "brandOnly";
    else if (built.primary !== product.categoryId) {
      if (shippingOf(context, built.primary, newShipping) === product.shippingType) primaryTo = built.primary;
      else primaryReason = "shipping";
    }
    const linksChange = !sameSet(current, built.links);
    const baseline = state.baseline;
    const expectedKey = built.links.every((id) => !id.startsWith("new:")) ? categoryLinksKey(built.links) : null;
    const baselineStale = Boolean(baseline) && (expectedKey === null || baseline?.doogo.category !== expectedKey || baseline?.baljuora.category !== baljuoraCategoryKey(ids));
    plans.push({
      productId: product.id,
      linkId,
      name: product.name,
      current,
      next: built.links,
      primaryFrom: product.categoryId,
      primaryTo,
      linksChange,
      primaryMove: primaryTo !== product.categoryId,
      baselineStale,
      primaryReason,
      unknown: built.unknown.length
    });
  }
  return { plans, unknownIds, empty };
}

// 칸 이름: 발주오라와 연결된(맞춘 뒤 발주오라와 같아질) 칸은 발주오라 경로, 그 밖은 지금 DB센터 경로
function nodeLabel(context: AlignContext, id: string) {
  const baljuoraId = id.startsWith("new:") ? id.slice(4) : Object.entries(context.plan.nodeFor).find(([, node]) => node === id)?.[0];
  const baljuoraPath = baljuoraId ? context.baljuoraCategories.find((category) => category.id === baljuoraId)?.path : undefined;
  if (baljuoraPath) return baljuoraPath;
  return context.tree.nodes.get(id)?.path ?? context.roots.find((root) => root.id === id)?.name ?? id;
}

export type CategoryAlignPreview = Awaited<ReturnType<typeof getCategoryAlignPreview>>;

// 미리보기: 무엇이 바뀌는지(만들 카테고리·이름 바꿀 카테고리·옮길 카테고리·DB센터에만 있는 카테고리, 카테고리가 바뀔 상품·대표 카테고리가 바뀔 상품)
export async function getCategoryAlignPreview() {
  return syncGuard(async () => {
    const [ready, store] = await Promise.all([categoryTreeReady(), readAlign()]);
    const context = await loadAlignContext();
    const compared = context.baljuoraCategories.length > 0;
    const linked = compared ? await loadLinkedProducts() : [];
    const currentLinks = ready ? await loadCategoryLinks() : new Map<string, string[]>();
    const newShipping = newRootShipping(context, linked);
    const { plans, unknownIds, empty } = planProducts(context, linked, currentLinks, newShipping);
    const changing = plans.filter((plan) => plan.linksChange || plan.primaryMove);
    const pathOf = (create: MirrorPlan["creates"][number]) => context.baljuoraCategories.find((category) => category.id === create.baljuoraId)?.path ?? create.name;
    return {
      ready,
      compared,
      lastCompareAt: context.lastCompareAt,
      baljuoraCategoryCount: context.baljuoraCategories.length,
      tree: {
        creates: context.plan.creates.map((create) => ({ path: pathOf(create), depth: create.depth, shippingType: create.depth === 1 ? newShipping.get(create.ref) ?? "domestic" : null })),
        renames: context.plan.renames.map((rename) => ({ from: rename.from, to: rename.to, depth: rename.depth })),
        moves: context.plan.moves.map((move) => ({ name: move.name, fromPath: move.fromPath, toPath: move.toPath })),
        reorders: context.plan.reorders.map((reorder) => ({ name: reorder.name, depth: reorder.depth, from: reorder.from, to: reorder.to })),
        doogoOnly: context.plan.doogoOnly.map((item) => item.path),
        notes: context.plan.notes
      },
      products: {
        linked: linked.length,
        known: plans.length,
        change: changing.length,
        linksChange: plans.filter((plan) => plan.linksChange).length,
        primaryMove: plans.filter((plan) => plan.primaryMove).length,
        brandOnly: plans.filter((plan) => plan.primaryReason === "brandOnly").length,
        shippingKept: plans.filter((plan) => plan.primaryReason === "shipping").length,
        multi: plans.filter((plan) => plan.next.length > 1).length,
        emptyInBaljuora: empty,
        unknownIds,
        samples: changing.slice(0, SAMPLE_LIMIT).map((plan) => ({
          id: plan.productId,
          name: plan.name,
          from: plan.current.length > 0 ? plan.current.map((id) => nodeLabel(context, id)) : [nodeLabel(context, plan.primaryFrom)],
          to: plan.next.map((id) => nodeLabel(context, id)),
          primaryFrom: plan.primaryMove ? nodeLabel(context, plan.primaryFrom) : null,
          primaryTo: plan.primaryMove ? nodeLabel(context, plan.primaryTo) : null
        }))
      },
      pending: context.plan.creates.length + context.plan.renames.length + context.plan.moves.length + context.plan.reorders.length + plans.filter((plan) => plan.linksChange || plan.primaryMove || plan.baselineStale).length,
      run: store.run ? { startedAt: store.run.startedAt, by: store.run.by, totals: store.run.totals, treeDone: store.run.treeDone, busy: lockActive(store.run) } : null,
      last: store.last
    };
  });
}

// ① 카테고리 트리: 만들기(위 칸부터) → 이름 바꾸기 → 옮기기 → 연결 저장. 순서를 바꾼 칸 수를 돌려줍니다.
async function applyTree(context: AlignContext, run: AlignRun, newShipping: Map<string, "domestic" | "overseas">) {
  const db = getDb();
  const categoryMap = { ...context.settings.categoryMap, ...context.plan.links.categoryMap };
  const subcategoryMap = { ...context.settings.subcategoryMap, ...context.plan.links.subcategoryMap };
  const refToId = new Map<string, string>();
  // 칸 id → 1차 id(만들면서 늘어남)
  const rootOfNode = new Map<string, string>();
  for (const node of context.tree.nodes.values()) rootOfNode.set(node.id, node.rootId);
  for (const root of context.roots) rootOfNode.set(root.id, root.id);
  const resolve = (id: string) => (id.startsWith("new:") ? refToId.get(id) ?? null : id);
  for (const create of context.plan.creates) {
    try {
      if (create.depth === 1) {
        const root = await createCategory({ name: create.name.slice(0, 60), shippingType: newShipping.get(create.ref) ?? "domestic", sortOrder: create.sortOrder, isActive: true });
        if (!root) throw new Error("카테고리를 만들지 못했습니다.");
        refToId.set(create.ref, root.id);
        rootOfNode.set(root.id, root.id);
        categoryMap[root.id] = create.baljuoraId;
      } else {
        const parent = create.parent ? resolve(create.parent) : null;
        const rootId = parent ? rootOfNode.get(parent) : undefined;
        if (!parent || !rootId) throw new Error("위 카테고리를 만들지 못해 만들지 않았습니다.");
        const sub = await createSubcategory({ categoryId: rootId, parentId: parent === rootId ? null : parent, name: create.name.slice(0, 50), sortOrder: create.sortOrder });
        refToId.set(create.ref, sub.id);
        rootOfNode.set(sub.id, rootId);
        subcategoryMap[sub.id] = create.baljuoraId;
      }
      run.totals.createdCategories += 1;
    } catch (error) {
      pushFailure(run, { kind: "category", id: create.baljuoraId, name: create.name, error: error instanceof Error ? error.message : "만들지 못했습니다." });
    }
  }
  for (const rename of context.plan.renames) {
    try {
      if (rename.depth === 1) await db.update(categories).set({ name: rename.to.slice(0, 60), updatedAt: nowIso() }).where(eq(categories.id, rename.doogoId));
      else await updateSubcategory(rename.doogoId, { name: rename.to.slice(0, 50) });
      run.totals.renamed += 1;
    } catch (error) {
      pushFailure(run, { kind: "category", id: rename.baljuoraId, name: rename.to, error: error instanceof Error ? error.message : "이름을 바꾸지 못했습니다." });
    }
  }
  for (const move of context.plan.moves) {
    try {
      const parent = resolve(move.parent);
      const rootId = parent ? rootOfNode.get(parent) : undefined;
      if (!parent || !rootId) throw new Error("옮길 위 카테고리를 찾지 못했습니다.");
      const moved = nodeDescendants(context.tree, move.doogoId);
      await db.update(subcategories).set({ categoryId: rootId, parentId: parent === rootId ? null : parent, updatedAt: nowIso() }).where(eq(subcategories.id, move.doogoId));
      const below = moved.filter((id) => id !== move.doogoId);
      if (below.length > 0) await db.update(subcategories).set({ categoryId: rootId, updatedAt: nowIso() }).where(inArray(subcategories.id, below));
      await db.update(productCategories).set({ categoryId: rootId }).where(inArray(productCategories.subcategoryId, moved));
      for (const id of moved) rootOfNode.set(id, rootId);
      run.totals.moved += 1;
    } catch (error) {
      pushFailure(run, { kind: "category", id: move.baljuoraId, name: move.name, error: error instanceof Error ? error.message : "옮기지 못했습니다." });
    }
  }
  // 순서: 발주오라 순서 그대로(1차 (순서 + 1) × 10 · 2차·3차 같은 위 칸 아래 순서) — 2026-11-30 "발주오라 최종 카테고리 순서"
  let reordered = 0;
  for (const reorder of context.plan.reorders) {
    try {
      if (reorder.depth === 1) await db.update(categories).set({ sortOrder: reorder.to, updatedAt: nowIso() }).where(eq(categories.id, reorder.doogoId));
      else await db.update(subcategories).set({ sortOrder: reorder.to, updatedAt: nowIso() }).where(eq(subcategories.id, reorder.doogoId));
      reordered += 1;
    } catch (error) {
      pushFailure(run, { kind: "category", id: reorder.baljuoraId, name: reorder.name, error: error instanceof Error ? error.message : "순서를 바꾸지 못했습니다." });
    }
  }
  await saveBaljuoraSettings({ categoryMap, subcategoryMap });
  logLine("tree", { created: run.totals.createdCategories, renamed: run.totals.renamed, moved: run.totals.moved, reordered, failed: run.totals.failed });
  // 이름이 같아진 쌍을 이름 기준으로 적습니다(전체 동기화가 다음에 누가 이름을 바꿨는지 알아봄).
  await refreshCategoryAgreement();
  return reordered;
}

// ② 상품: 대표 카테고리 옮기기(드묾, 상품 저장 규칙 그대로) → 함께 넣은 카테고리 한꺼번에 → 연결 기준 새로 적기
async function applyProducts(chunk: ProductPlan[], linkedById: Map<string, LinkedProduct>, run: AlignRun, tree: CategoryTreeIndex) {
  const moving = chunk.filter((plan) => plan.primaryMove);
  if (moving.length > 0) {
    const catalog = await getAdminCatalog();
    const byId = new Map(catalog.products.map((product) => [product.id, product]));
    for (const plan of moving) {
      const product = byId.get(plan.productId);
      try {
        if (!product) throw new Error("상품을 찾지 못했습니다.");
        await updateProduct(plan.productId, { ...asProductInput(product), categoryId: plan.primaryTo }, run.by, { quiet: true });
        run.totals.primaryMoved += 1;
      } catch (error) {
        run.skip.push(plan.productId);
        pushFailure(run, { kind: "product", id: plan.productId, name: plan.name, error: error instanceof Error ? error.message : "대표 카테고리를 바꾸지 못했습니다." });
      }
    }
  }
  const failed = new Set(run.skip);
  const ok = chunk.filter((plan) => !failed.has(plan.productId));
  const changed = ok.filter((plan) => plan.linksChange || plan.primaryMove);
  if (changed.length > 0) {
    const saved = await replaceCategoryLinksBulk(changed.map((plan) => ({ productId: plan.productId, links: plan.next })), "baljuora", tree);
    for (const item of saved.unknown) logLine("unknown-node", item);
  }
  run.totals.linksChanged += ok.filter((plan) => plan.linksChange).length;
  // 연결 기준: 카테고리를 마지막으로 맞춘 값 = 지금 양쪽 값(다음 비교에서 바뀐 쪽을 바르게 보도록)
  const now = nowIso();
  const updates = ok.map((plan) => {
    const linked = linkedById.get(plan.productId);
    if (!linked?.state.baseline) return null;
    const { snapshot, baseline, ignored } = linked.state;
    const next = { ...baseline, doogo: { ...baseline.doogo, category: categoryLinksKey(plan.next) }, baljuora: { ...baseline.baljuora, category: baljuoraCategoryKey(snapshot.categoryIds ?? []) } };
    return getDb().update(externalProductLinks).set({ rawSnapshot: linkStateJson({ snapshot, baseline: next, ignored }), updatedAt: now }).where(eq(externalProductLinks.id, plan.linkId));
  }).filter((query): query is NonNullable<typeof query> => query !== null);
  for (let start = 0; start < updates.length; start += 50) {
    const part = updates.slice(start, start + 50);
    if (part.length > 0) await getDb().batch(part as [typeof part[number], ...typeof part]);
  }
  run.totals.products += ok.length;
}

// 한 번 부를 때 budgetMs만큼 맞추고 끝나지 않았으면 done false(화면이 이어서 부름). 다른 창이 맞추는 중이면 busy.
export async function runCategoryAlignStep(input: { budgetMs: number; by: string }) {
  return syncGuard(async () => {
    const startedAt = Date.now();
    if (!(await categoryTreeReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", CATEGORY_TREE_NOT_READY_MESSAGE, 409);
    const store = await readAlign();
    if (lockActive(store.run)) return { done: false, busy: true, preview: await getCategoryAlignPreview() };
    await assertNothingRunning();
    let context = await loadAlignContext();
    if (context.baljuoraCategories.length === 0) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 카테고리를 아직 읽지 않았어요. 동기화 화면에서 '발주오라 상품 불러오기(비교)'를 먼저 해 주세요.", 400);
    }
    if (!store.run) {
      store.run = { startedAt: nowIso(), by: input.by, lockUntil: null, treeDone: false, skip: [], totals: emptyTotals(), failures: [], lastCompareAt: context.lastCompareAt };
      logLine("start", { creates: context.plan.creates.length, renames: context.plan.renames.length, moves: context.plan.moves.length, doogoOnly: context.plan.doogoOnly.length });
    }
    const run = store.run;
    run.lockUntil = new Date(Date.now() + input.budgetMs + LOCK_EXTRA_MS).toISOString();
    await writeAlign(store);
    let finished = false;
    try {
      let linked = await loadLinkedProducts();
      if (!run.treeDone) {
        await applyTree(context, run, newRootShipping(context, linked));
        run.treeDone = true;
        await writeAlign(store);
        context = await loadAlignContext();
      }
      const linkedById = new Map(linked.map((item) => [item.product.id, item]));
      let currentLinks = await loadCategoryLinks();
      while (Date.now() - startedAt < input.budgetMs) {
        const skip = new Set(run.skip);
        const { plans } = planProducts(context, linked, currentLinks, new Map());
        // 새로 만들지 못한 칸(ref)이 남은 상품은 그 칸을 빼고 맞춥니다.
        const pending = plans
          .map((plan) => ({ ...plan, next: plan.next.filter((id) => !id.startsWith("new:")) }))
          .filter((plan) => !skip.has(plan.productId) && plan.next.length > 0 && (plan.linksChange || plan.primaryMove || plan.baselineStale));
        if (pending.length === 0) {
          finished = true;
          break;
        }
        const chunk = pending.slice(0, PRODUCT_CHUNK);
        await applyProducts(chunk, linkedById, run, context.tree);
        // 처리한 상품은 같은 회차에서 다시 보지 않음(저장 실패로 기준이 그대로 남아도 끝없이 되풀이하지 않게)
        run.skip.push(...chunk.map((plan) => plan.productId));
        logLine("products", { done: chunk.length, primaryMoved: run.totals.primaryMoved, linksChanged: run.totals.linksChanged, failed: run.totals.failed });
        linked = await loadLinkedProducts();
        for (const item of linked) linkedById.set(item.product.id, item);
        currentLinks = await loadCategoryLinks();
      }
    } finally {
      if (finished) {
        const last: CategoryAlignLast = { startedAt: run.startedAt, finishedAt: nowIso(), by: run.by, totals: run.totals, failures: run.failures, doogoOnly: context.plan.doogoOnly.length, lastCompareAt: run.lastCompareAt };
        store.last = last;
        store.run = null;
        logLine("done", { totals: run.totals });
        await bumpCatalogRevision();
      } else {
        run.lockUntil = null;
      }
      await writeAlign(store);
    }
    return { done: finished, busy: false, preview: await getCategoryAlignPreview() };
  });
}

// 진행 중인 맞추기를 멈춥니다(다음에 누르면 처음부터 다시 계산 — 이미 맞춘 것은 바뀌지 않음).
export async function cancelCategoryAlign() {
  return syncGuard(async () => {
    const store = await readAlign();
    store.run = null;
    await writeAlign(store);
    return getCategoryAlignPreview();
  });
}

export { mirrorRef };

// ─── 전체 동기화(2026-11-30): 카테고리 트리만 발주오라 → DB센터로 ─────────────────
// 상품 카테고리는 상품마다 바뀐 쪽으로 따로 맞추므로(전체 동기화의 상품 반영·보내기) 여기서는 칸만 맞춥니다:
// 발주오라에만 있는 칸 만들기 · 발주오라에서 바꾼 이름 · 자리(옮기기)·순서는 발주오라 그대로. decide가 고른 이름 바꾸기(DB센터에서 바꾼 이름·
// 처음부터 다른 이름)와 만들기(DB센터에서 지운 칸)는 하지 않습니다(그 아래 새로 만들 칸·그 칸으로 옮길 칸도 함께 뺌).
export type FullSyncTreeDecision = { skipRenames: Set<string>; skipCreates: Set<string> };
export type FullSyncTreeResult = { ready: boolean; compared: boolean; created: number; renamed: number; moved: number; reordered: number; failed: number; failures: AlignFailure[]; skippedRenames: number; skippedCreates: number };

export async function mirrorCategoryTreeForFullSync(input: { by: string; decide: (plan: MirrorPlan, existingDoogoIds: Set<string>) => FullSyncTreeDecision }): Promise<FullSyncTreeResult> {
  return syncGuard(async () => {
    const empty: FullSyncTreeResult = { ready: true, compared: false, created: 0, renamed: 0, moved: 0, reordered: 0, failed: 0, failures: [], skippedRenames: 0, skippedCreates: 0 };
    if (!(await categoryTreeReady())) return { ...empty, ready: false };
    const context = await loadAlignContext();
    if (context.baljuoraCategories.length === 0) return empty;
    const existing = new Set<string>([...context.roots.map((root) => root.id), ...context.tree.nodes.keys()]);
    const decision = input.decide(context.plan, existing);
    const droppedRefs = new Set<string>();
    const creates: MirrorPlan["creates"] = [];
    for (const create of context.plan.creates) {
      if (decision.skipCreates.has(create.baljuoraId) || (create.parent && droppedRefs.has(create.parent))) {
        droppedRefs.add(create.ref);
        continue;
      }
      creates.push(create);
    }
    const renames = context.plan.renames.filter((rename) => !decision.skipRenames.has(rename.baljuoraId));
    const moves = context.plan.moves.filter((move) => !droppedRefs.has(move.parent));
    const filtered: AlignContext = { ...context, plan: { ...context.plan, creates, renames, moves } };
    const run: AlignRun = { startedAt: nowIso(), by: input.by, lockUntil: null, treeDone: false, skip: [], totals: emptyTotals(), failures: [], lastCompareAt: context.lastCompareAt };
    const linked = await loadLinkedProducts();
    const reordered = await applyTree(filtered, run, newRootShipping(filtered, linked));
    return {
      ready: true,
      compared: true,
      created: run.totals.createdCategories,
      renamed: run.totals.renamed,
      moved: run.totals.moved,
      reordered,
      failed: run.totals.failed,
      failures: run.failures,
      skippedRenames: context.plan.renames.length - renames.length,
      skippedCreates: context.plan.creates.length - creates.length
    };
  });
}

/** 전체 동기화 미리보기: 발주오라 → DB센터로 맞출 칸(만들기·이름·옮기기·순서) — 이름 방향은 부른 쪽이 가림 */
export async function loadCategoryMirrorForFullSync() {
  return syncGuard(async () => {
    const ready = await categoryTreeReady();
    const context = await loadAlignContext();
    const existing = new Set<string>([...context.roots.map((root) => root.id), ...context.tree.nodes.keys()]);
    return { ready, compared: context.baljuoraCategories.length > 0, plan: context.plan, existing, baljuoraCategories: context.baljuoraCategories };
  });
}

// ─── 카테고리 정리·비교(category-cleanup.ts, 2026-11-30 '📦 기타' 지우기 · 발주오라와 같은지 확인)가 함께 씀 ─────────────
export type CategoryCompareBase = { context: AlignContext; linked: LinkedProduct[] };

export async function loadCategoryCompareBase(): Promise<CategoryCompareBase> {
  const context = await loadAlignContext();
  const linked = context.baljuoraCategories.length > 0 ? await loadLinkedProducts() : [];
  return { context, linked };
}

/** 발주오라와 카테고리가 다른 상품 수(함께 넣은 카테고리 또는 대표 카테고리가 바뀔 상품) */
export function categoryProductDiffCount(base: CategoryCompareBase, currentLinks: Map<string, string[]>) {
  const newShipping = newRootShipping(base.context, base.linked);
  return planProducts(base.context, base.linked, currentLinks, newShipping).plans.filter((plan) => plan.linksChange || plan.primaryMove).length;
}

/** 맞춘 뒤 칸의 1차(새로 만들 칸이면 "new:…") */
export function alignRootOf(base: CategoryCompareBase, nodeId: string) {
  return finalRootOf(base.context, nodeId);
}
