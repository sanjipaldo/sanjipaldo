// DB센터 카테고리 트리(1차 categories > 2차·3차 subcategories)와 상품 여러 카테고리(product_categories, migration 040) 공용 규칙.
// 2026-11-30 관리자 요청: "DB센터 카테고리를 발주오라와 똑같이(브랜드별 포함), 상품도 브랜드별까지 똑같이. 한 상품이 국내/해외 건강식품과
// 브랜드별 두 카테고리에 있을 수 있으니 여러 카테고리에 넣되 전체 상품에서는 하나로 보이게."
//
// 상품 카테고리 = 대표 카테고리(products.categoryId, 1차 — 배송유형·건강식품 규칙·카드 표시에 씀) + 함께 넣은 카테고리(categoryLinks:
// 카테고리 칸 id — 1차 id 또는 2차·3차 id). categoryLinks가 비어 있으면 예전처럼 대표 카테고리 하나에만 있습니다.
// 거르기(공개 단가표·상품 리스트)는 대표 카테고리 또는 함께 넣은 카테고리(그 위 카테고리 포함) 중 하나라도 맞으면 보여 주고,
// 상품마다 한 번만 셉니다(전체에서는 한 번).
import { plainCategoryName, type BaljuoraCategory } from "./baljuora-sync";

export type CategoryRootRef = { id: string; name: string; shippingType?: string; sortOrder?: number; isActive?: boolean };
export type CategoryNodeRef = { id: string; categoryId: string; parentId?: string | null; name: string; sortOrder?: number; isActive?: boolean };

export type CategoryTreeNode = {
  id: string;
  // 맨 위 1차 카테고리 id(1차면 자기 id)
  rootId: string;
  // 바로 위 칸 id(1차면 null, 2차면 1차 id, 3차면 2차 id)
  parentId: string | null;
  name: string;
  // "🌏 브랜드별 > 국내 건강식품 > 광동365"
  path: string;
  depth: number;
  sortOrder: number;
  isRoot: boolean;
  children: string[];
};

export type CategoryTreeIndex = {
  nodes: Map<string, CategoryTreeNode>;
  roots: string[];
};

const MAX_DEPTH = 6;

const byOrder = <T extends { sortOrder?: number; name: string }>(first: T, second: T) => (first.sortOrder ?? 0) - (second.sortOrder ?? 0) || first.name.localeCompare(second.name, "ko");

// 1차·2차·3차 카테고리로 트리를 만듭니다. 위 칸을 찾지 못한 2차·3차(지운 칸 아래)는 1차 바로 아래로 봅니다.
export function buildCategoryTreeIndex(roots: CategoryRootRef[], subs: CategoryNodeRef[]): CategoryTreeIndex {
  const nodes = new Map<string, CategoryTreeNode>();
  const orderedRoots = [...roots].filter((root) => root.isActive !== false).sort(byOrder);
  for (const root of orderedRoots) {
    nodes.set(root.id, { id: root.id, rootId: root.id, parentId: null, name: root.name, path: root.name, depth: 1, sortOrder: root.sortOrder ?? 0, isRoot: true, children: [] });
  }
  const live = subs.filter((sub) => sub.isActive !== false && nodes.has(sub.categoryId) && !nodes.has(sub.id));
  const subById = new Map(live.map((sub) => [sub.id, sub]));
  // 위 칸이 같은 1차 아래에 있는 칸일 때만 그 아래로(다른 1차 아래 칸이나 없는 칸이면 1차 바로 아래)
  const parentOf = (sub: CategoryNodeRef) => {
    const parent = sub.parentId ? subById.get(sub.parentId) : undefined;
    return parent && parent.categoryId === sub.categoryId && parent.id !== sub.id ? parent.id : sub.categoryId;
  };
  const childrenOf = new Map<string, CategoryNodeRef[]>();
  for (const sub of live) {
    const parent = parentOf(sub);
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), sub]);
  }
  const attach = (parentId: string, depth: number) => {
    const parent = nodes.get(parentId);
    if (!parent || depth > MAX_DEPTH) return;
    for (const sub of (childrenOf.get(parentId) ?? []).sort(byOrder)) {
      if (nodes.has(sub.id)) continue;
      nodes.set(sub.id, { id: sub.id, rootId: parent.rootId, parentId, name: sub.name, path: `${parent.path} > ${sub.name}`, depth, sortOrder: sub.sortOrder ?? 0, isRoot: false, children: [] });
      parent.children.push(sub.id);
      attach(sub.id, depth + 1);
    }
  };
  for (const root of orderedRoots) attach(root.id, 2);
  return { nodes, roots: orderedRoots.map((root) => root.id) };
}

// 칸과 그 위 칸들(1차부터): [1차, 2차, 3차]
export function nodeLineage(index: CategoryTreeIndex, id: string): string[] {
  const lineage: string[] = [];
  let current = index.nodes.get(id);
  for (let depth = 0; current && depth <= MAX_DEPTH; depth += 1) {
    lineage.unshift(current.id);
    current = current.parentId ? index.nodes.get(current.parentId) : undefined;
  }
  return lineage;
}

// 칸 아래 모든 칸(자기 포함)
export function nodeDescendants(index: CategoryTreeIndex, id: string): string[] {
  const result: string[] = [];
  const walk = (nodeId: string, depth: number) => {
    const node = index.nodes.get(nodeId);
    if (!node || depth > MAX_DEPTH) return;
    result.push(nodeId);
    for (const child of node.children) walk(child, depth + 1);
  };
  walk(id, 0);
  return result;
}

// 트리 순서(1차 → 그 아래 2차 → 3차)로 모든 칸
export function flattenTree(index: CategoryTreeIndex): CategoryTreeNode[] {
  const result: CategoryTreeNode[] = [];
  const walk = (nodeId: string) => {
    const node = index.nodes.get(nodeId);
    if (!node) return;
    result.push(node);
    for (const child of node.children) walk(child);
  };
  for (const root of index.roots) walk(root);
  return result;
}

export type ProductCategoryFields = { categoryId?: string | null; categoryLinks?: string[] | null };

// 상품이 들어 있는 모든 칸(대표 카테고리 + 함께 넣은 카테고리와 그 위 칸)
export function productCategoryNodes(index: CategoryTreeIndex, product: ProductCategoryFields): Set<string> {
  const result = new Set<string>();
  if (product.categoryId) result.add(product.categoryId);
  for (const link of product.categoryLinks ?? []) {
    const lineage = nodeLineage(index, link);
    if (lineage.length === 0) result.add(link);
    for (const id of lineage) result.add(id);
  }
  return result;
}

// 고른 칸(또는 그 아래 칸)에 상품이 들어 있는지. 칸 id 목록을 받으면(같은 이름 1차를 묶은 칩) 하나라도 맞으면 true.
export function productInCategory(index: CategoryTreeIndex, product: ProductCategoryFields, nodeIds: string | string[]): boolean {
  const wanted = Array.isArray(nodeIds) ? nodeIds : [nodeIds];
  if (wanted.length === 0) return false;
  if (product.categoryId && wanted.includes(product.categoryId)) return true;
  const links = product.categoryLinks ?? [];
  if (links.length === 0) return false;
  const set = new Set(wanted);
  return links.some((link) => {
    if (set.has(link)) return true;
    return nodeLineage(index, link).some((id) => set.has(id));
  });
}

// 상품 창 '함께 넣을 카테고리' 칩: 함께 넣은 카테고리 중 대표 카테고리(1차 자체)만 뺀 것
export function editorCategoryChips(product: ProductCategoryFields): string[] {
  return (product.categoryLinks ?? []).filter((link) => link && link !== product.categoryId);
}

// 상품 창 저장 값: 칩이 없으면 [](예전처럼 대표 카테고리 하나), 있으면 칩 + 대표 카테고리(칩 중 대표 카테고리 아래 칸이 없을 때만 1차 자체를 넣음)
export function linksFromEditorChips(index: CategoryTreeIndex, primaryId: string, chips: string[]): string[] {
  const unique = [...new Set(chips.filter((chip) => chip && index.nodes.has(chip)))];
  if (unique.length === 0) return [];
  const coversPrimary = unique.some((chip) => index.nodes.get(chip)?.rootId === primaryId);
  return coversPrimary ? unique : [primaryId, ...unique];
}

// 대표 카테고리를 바꿨을 때 함께 넣은 카테고리: 예전 대표 카테고리 아래 칸은 빼고 새 대표 카테고리(1차 자체)를 넣습니다.
// 함께 넣은 카테고리가 없는 상품(예전처럼 대표 하나)은 그대로 [].
export function linksAfterPrimaryChange(index: CategoryTreeIndex, links: string[], previousPrimary: string | null, nextPrimary: string): string[] {
  if (links.length === 0) return [];
  const kept = links.filter((link) => {
    const root = index.nodes.get(link)?.rootId ?? (link === previousPrimary ? previousPrimary : null);
    return !previousPrimary || root !== previousPrimary;
  });
  return kept.some((link) => index.nodes.get(link)?.rootId === nextPrimary) ? kept : [nextPrimary, ...kept];
}

export function sameLinkList(first: string[], second: string[]) {
  if (first.length !== second.length) return false;
  const set = new Set(first);
  return second.every((id) => set.has(id));
}

// DB센터 카테고리 칸 id → 발주오라 카테고리 id(1차는 categoryMap, 2차·3차는 subcategoryMap)
export function baljuoraIdsForLinks(links: string[], categoryMap: Record<string, string>, subcategoryMap: Record<string, string>): { ids: string[]; unmapped: string[] } {
  const ids: string[] = [];
  const unmapped: string[] = [];
  for (const link of links) {
    const mapped = categoryMap[link] ?? subcategoryMap[link];
    if (mapped) {
      if (!ids.includes(mapped)) ids.push(mapped);
    } else unmapped.push(link);
  }
  return { ids, unmapped };
}

// ─── 발주오라 카테고리 트리를 DB센터에 똑같이(발주오라 → DB센터, 2026-11-30) ─────────────────────
// 마지막 비교 때 읽은 발주오라 카테고리 트리(브랜드별 > 2차 > 3차 브랜드 포함)를 DB센터에 똑같이 둡니다.
// - 연결(categoryMap·subcategoryMap)이 있으면 그 칸, 없으면 같은 자리(같은 위 칸)에 이름이 같은 칸(이모지·띄어쓰기 무시)을 연결
// - 둘 다 없으면 새로 만들고, 이름이 다르면 발주오라 이름으로 바꾸고, 다른 자리에 연결된 2차·3차 칸은 발주오라 자리로 옮깁니다
// - DB센터에만 있는 칸은 지우지 않습니다(목록으로만). '📦 기타'·'미분류'(분류 전 모음)는 연결하지도 바꾸지도 않습니다.
export type MirrorRoot = { id: string; name: string; shippingType: "domestic" | "overseas"; sortOrder: number; isActive: boolean };
export type MirrorSub = { id: string; categoryId: string; parentId: string | null; name: string; sortOrder: number };
export type MirrorCreate = {
  ref: string;
  baljuoraId: string;
  depth: number;
  name: string;
  // 새 칸의 위 칸: 이미 있는 DB센터 칸 id 또는 같은 계획에서 먼저 만드는 칸의 ref("new:<발주오라 id>"). 1차면 null.
  parent: string | null;
  sortOrder: number;
};
export type MirrorRename = { doogoId: string; depth: number; from: string; to: string; baljuoraId: string };
export type MirrorMove = { doogoId: string; name: string; fromPath: string; toPath: string; baljuoraId: string; parent: string };
// 순서(2026-11-30 관리자 요청 "발주오라 최종 카테고리 순서 참고 — DB센터도 똑같이"): 1차는 (발주오라 1차 순서 + 1) × 10(국내·해외 섞여도 한 줄),
// 2차·3차는 같은 위 칸 아래 발주오라 순서(0부터). 새로 만드는 칸도 같은 규칙.
export type MirrorReorder = { doogoId: string; depth: number; name: string; from: number; to: number; baljuoraId: string };
export type MirrorPlan = {
  // 발주오라 카테고리 id → DB센터 칸 id(이미 있음) 또는 ref("new:<발주오라 id>", 새로 만듦)
  nodeFor: Record<string, string>;
  creates: MirrorCreate[];
  renames: MirrorRename[];
  moves: MirrorMove[];
  reorders: MirrorReorder[];
  // 새로 적을 연결(DB센터 id → 발주오라 id): 이름으로 찾은 칸. 새로 만든 칸은 만든 뒤 적습니다.
  links: { categoryMap: Record<string, string>; subcategoryMap: Record<string, string> };
  // DB센터에만 있는 칸(지우지 않음)
  doogoOnly: Array<{ id: string; path: string }>;
  notes: Array<{ path: string; reason: string }>;
};

export const RESERVED_CATEGORY_NAMES = ["📦 기타", "미분류"];
export function isReservedCategoryName(name: string) {
  const key = plainCategoryName(name);
  return RESERVED_CATEGORY_NAMES.some((reserved) => plainCategoryName(reserved) === key);
}

export function mirrorRef(baljuoraId: string) {
  return `new:${baljuoraId}`;
}

export function planCategoryMirror(input: {
  baljuoraCategories: BaljuoraCategory[];
  roots: MirrorRoot[];
  subcategories: MirrorSub[];
  categoryMap: Record<string, string>;
  subcategoryMap: Record<string, string>;
}): MirrorPlan {
  const plan: MirrorPlan = { nodeFor: {}, creates: [], renames: [], moves: [], reorders: [], links: { categoryMap: {}, subcategoryMap: {} }, doogoOnly: [], notes: [] };
  const list = input.baljuoraCategories;
  const known = new Set(list.map((category) => category.id));
  const roots = input.roots.filter((root) => root.isActive && !isReservedCategoryName(root.name));
  const rootById = new Map(roots.map((root) => [root.id, root]));
  const subById = new Map(input.subcategories.map((sub) => [sub.id, sub]));
  const used = new Set<string>();
  const doogoPath = new Map<string, string>();
  const tree = buildCategoryTreeIndex(roots, input.subcategories);
  for (const node of tree.nodes.values()) doogoPath.set(node.id, node.path);
  const pathOf = new Map<string, string>();
  // 위 칸부터 차례로(발주오라 트리 순서 = 읽은 순서, 위 칸이 먼저)
  const depthOf = new Map<string, number>();
  const ordered: BaljuoraCategory[] = [];
  const visit = (category: BaljuoraCategory, depth: number) => {
    if (depthOf.has(category.id) || depth > MAX_DEPTH) return;
    depthOf.set(category.id, depth);
    ordered.push(category);
    for (const child of list.filter((item) => item.parentId === category.id)) visit(child, depth + 1);
  };
  for (const root of list.filter((category) => category.parentId === null || !known.has(category.parentId))) visit(root, 1);
  // 같은 위 칸 아래 순서(발주오라 순서대로 sortOrder)
  const siblingIndex = new Map<string, number>();
  const counters = new Map<string, number>();
  for (const category of ordered) {
    const key = category.parentId && known.has(category.parentId) ? category.parentId : "";
    const next = counters.get(key) ?? 0;
    siblingIndex.set(category.id, next);
    counters.set(key, next + 1);
  }
  const reverseRoot = new Map<string, string[]>();
  for (const [doogoId, baljuoraId] of Object.entries(input.categoryMap)) {
    if (rootById.has(doogoId)) reverseRoot.set(baljuoraId, [...(reverseRoot.get(baljuoraId) ?? []), doogoId]);
  }
  const reverseSub = new Map<string, string[]>();
  for (const [doogoId, baljuoraId] of Object.entries(input.subcategoryMap)) {
    if (subById.has(doogoId)) reverseSub.set(baljuoraId, [...(reverseSub.get(baljuoraId) ?? []), doogoId]);
  }
  // 1차 순서 = (발주오라 1차 순서 + 1) × 10 — 국내·해외 1차가 섞여도 발주오라 순서 그대로(공개 단가표 버튼·상품 카테고리 화면)
  const rootOrderOf = (baljuoraId: string) => ((siblingIndex.get(baljuoraId) ?? 0) + 1) * 10;

  for (const category of ordered) {
    const depth = depthOf.get(category.id) ?? 1;
    const name = category.name.trim();
    if (!name) continue;
    if (depth === 1) {
      const linked = (reverseRoot.get(category.id) ?? []).map((id) => rootById.get(id)!).filter((root) => root && !used.has(root.id)).sort((a, b) => a.sortOrder - b.sortOrder);
      let root: MirrorRoot | undefined = linked[0];
      if (!root) {
        root = roots.find((candidate) => !used.has(candidate.id) && plainCategoryName(candidate.name) === plainCategoryName(name));
        if (root) plan.links.categoryMap[root.id] = category.id;
      }
      if (root) {
        used.add(root.id);
        plan.nodeFor[category.id] = root.id;
        pathOf.set(category.id, name);
        if (root.name.trim() !== name) plan.renames.push({ doogoId: root.id, depth: 1, from: root.name, to: name, baljuoraId: category.id });
        if (root.sortOrder !== rootOrderOf(category.id)) plan.reorders.push({ doogoId: root.id, depth: 1, name, from: root.sortOrder, to: rootOrderOf(category.id), baljuoraId: category.id });
      } else {
        const ref = mirrorRef(category.id);
        plan.nodeFor[category.id] = ref;
        pathOf.set(category.id, name);
        plan.creates.push({ ref, baljuoraId: category.id, depth: 1, name, parent: null, sortOrder: rootOrderOf(category.id) });
      }
      continue;
    }
    const parentBaljuora = category.parentId as string;
    const parentNode = plan.nodeFor[parentBaljuora];
    const parentPath = pathOf.get(parentBaljuora) ?? "";
    const path = parentPath ? `${parentPath} > ${name}` : name;
    pathOf.set(category.id, path);
    if (!parentNode) {
      plan.notes.push({ path, reason: "위 카테고리를 DB센터에 둘 수 없어 만들지 않았습니다." });
      continue;
    }
    const parentIsNew = parentNode.startsWith("new:");
    const sortOrder = siblingIndex.get(category.id) ?? 0;
    // 지금 DB센터에서 이 칸이 놓일 자리: 1차 바로 아래면 parentId null
    const parentRootId = parentIsNew ? null : rootById.has(parentNode) ? parentNode : subById.get(parentNode)?.categoryId ?? null;
    const placedRight = (sub: MirrorSub) => !parentIsNew && (rootById.has(parentNode)
      ? sub.categoryId === parentNode && !sub.parentId
      : sub.categoryId === parentRootId && sub.parentId === parentNode);
    const linkedSubs = (reverseSub.get(category.id) ?? []).map((id) => subById.get(id)!).filter((sub) => sub && !used.has(sub.id));
    let sub: MirrorSub | undefined = linkedSubs.find(placedRight) ?? linkedSubs[0];
    if (!sub && !parentIsNew) {
      sub = input.subcategories.find((candidate) => !used.has(candidate.id) && placedRight(candidate) && plainCategoryName(candidate.name) === plainCategoryName(name));
      if (sub) plan.links.subcategoryMap[sub.id] = category.id;
    }
    if (sub) {
      used.add(sub.id);
      plan.nodeFor[category.id] = sub.id;
      if (!placedRight(sub)) {
        plan.moves.push({ doogoId: sub.id, name: sub.name, fromPath: doogoPath.get(sub.id) ?? sub.name, toPath: path, baljuoraId: category.id, parent: parentNode });
      }
      if (sub.name.trim() !== name) plan.renames.push({ doogoId: sub.id, depth, from: sub.name, to: name, baljuoraId: category.id });
      if (sub.sortOrder !== sortOrder) plan.reorders.push({ doogoId: sub.id, depth, name: path, from: sub.sortOrder, to: sortOrder, baljuoraId: category.id });
    } else {
      const ref = mirrorRef(category.id);
      plan.nodeFor[category.id] = ref;
      plan.creates.push({ ref, baljuoraId: category.id, depth, name, parent: parentNode, sortOrder });
    }
  }
  for (const node of flattenTree(tree)) {
    if (!used.has(node.id)) plan.doogoOnly.push({ id: node.id, path: node.path });
  }
  return plan;
}

// 발주오라 상품 카테고리(categoryIds) → DB센터 함께 넣은 카테고리와 대표 카테고리 후보.
// 대표 카테고리 = 제외한 1차(브랜드별) 아래가 아닌 첫 카테고리의 1차. 그런 카테고리가 없으면(브랜드별에만 있음) null(지금 대표 카테고리 그대로).
export function productLinksFromBaljuora(categoryIds: string[], nodeFor: Record<string, string>, rootOf: (doogoNodeId: string) => string | null, excluded: Set<string>) {
  const links: string[] = [];
  const unknown: string[] = [];
  let primary: string | null = null;
  for (const id of categoryIds) {
    const node = nodeFor[id];
    if (!node) {
      unknown.push(id);
      continue;
    }
    if (!links.includes(node)) links.push(node);
    if (!primary && !excluded.has(id)) primary = rootOf(node);
  }
  return { links, primary, unknown };
}

// 발주오라 카테고리 id → DB센터 칸 id(연결 categoryMap·subcategoryMap 중 지금 트리에 있는 칸만, 먼저 적힌 것)
export function mirroredNodeMap(categoryMap: Record<string, string>, subcategoryMap: Record<string, string>, tree: CategoryTreeIndex) {
  const result: Record<string, string> = {};
  for (const [doogoId, baljuoraId] of Object.entries(categoryMap)) {
    if (tree.nodes.has(doogoId) && !result[baljuoraId]) result[baljuoraId] = doogoId;
  }
  for (const [doogoId, baljuoraId] of Object.entries(subcategoryMap)) {
    if (tree.nodes.has(doogoId) && !result[baljuoraId]) result[baljuoraId] = doogoId;
  }
  return result;
}
