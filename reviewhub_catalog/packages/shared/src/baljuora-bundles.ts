// 발주오라 묶음상품 ↔ DB센터 옵션 묶음(2026-11-30 관리자 요청 "DB센터에서 일반 상품을 등록하고 옵션 묶음 관리에서 묶으면, 발주오라에도
// 똑같은 묶음상품으로 묶어 줘 — 카테고리·상품명·상품 선택·상품이미지까지만, 상세페이지·간략설명은 우리가 따로 · 자동 묶음 254개를 저장한 묶음으로
// 옮기면서 발주오라 묶음상품 리스트와 같은지 보여 줘").
// 발주오라 묶음상품(merchant/bundle-products, 발주오라 화면 '묶음상품 리스트'): 여러 일반 상품을 협력사(도매몰) 페이지에서 순서대로 함께 보여 주는 묶음 —
// DB센터 옵션 묶음(공개 단가표에서 카드 하나 + 옵션 팝업)과 같은 뜻입니다. 가격은 상품마다 그대로입니다.
// 이 파일은 서버(비교·보낼 것 정하기)와 화면(비교 표)이 같이 쓰는 규칙입니다.

/** 발주오라 묶음상품 한 개(책갈피가 읽어 보냄). productIds = 묶음에 든 발주오라 상품 id(발주오라 순서대로), 읽지 못했으면 undefined */
export type BaljuoraBundleSnapshot = {
  id: string;
  name: string;
  imageUrl: string | null;
  categoryIds?: string[];
  productIds?: string[];
  productCount?: number | null;
  isVisible: boolean | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

/**
 * 마지막으로 두 쪽이 같았던 때(보내기 성공·처음 연결할 때 같았음)의 값. DB센터가 보낸 값과 발주오라가 저장한 값을 따로 적습니다
 * (발주오라가 이름 앞뒤 공백을 지우거나 상품 순서를 바꿔 저장해도 다음 비교에서 '바뀜'으로 보이지 않게).
 */
export type BundleBase = { doogoName: string; doogoIds: string[]; baljuoraName: string; baljuoraIds: string[]; image: string | null; at: string };
/** DB센터 저장한 묶음 id → 발주오라 묶음상품 연결 */
export type BundleLink = { baljuoraId: string; base: BundleBase | null; linkedAt: string };
export type BundleLinks = Record<string, BundleLink>;

/** 비교에 넣는 DB센터 묶음: 옵션 순서대로 상품(발주오라에 아직 없는 상품은 baljuoraId null) */
export type BundleGroupInput = { id: string; name: string; items: Array<{ productId: string; baljuoraId: string | null }> };

// same = 발주오라 묶음과 같음 · differs = 짝이 되는 발주오라 묶음이 있는데 이름이나 상품이 다름 ·
// missing = 발주오라에 같은 상품을 담은 묶음이 없음(새로 등록) · overlap = 짝은 아니지만 상품 일부가 다른 발주오라 묶음에 들어 있음(직접 확인)
export type BundleStatus = "same" | "differs" | "missing" | "overlap";
// 연결 기준(base)과 비교해 어느 쪽이 바뀌었는지: doogo = DB센터에서 바꿈 · baljuora = 발주오라에서 바꿈 · both = 양쪽 · initial = 처음부터 다름(기준 없음)
export type BundleChange = "doogo" | "baljuora" | "both" | "initial" | null;

export type BundleComparison = {
  groupId: string;
  bundleId: string | null;
  status: BundleStatus;
  /** 발주오라에 아직 없는 DB센터 상품 id(상품 동기화로 먼저 등록해야 묶을 수 있음) */
  unregistered: string[];
  /** 발주오라 묶음에 넣어야 할 발주오라 상품 id(DB센터 묶음에만 있음) */
  added: string[];
  /** 발주오라 묶음에서 빠질 발주오라 상품 id(발주오라 묶음에만 있음) */
  removed: string[];
  nameDiffers: boolean;
  orderDiffers: boolean;
  /** 짝이 아닌데 상품이 겹치는 발주오라 묶음 */
  overlaps: Array<{ bundleId: string; shared: number }>;
  /** 연결 기록이 있는 짝 */
  linked: boolean;
  change: BundleChange;
  /** 발주오라 묶음의 상품을 읽지 못함 */
  bundleProductsUnknown: boolean;
};

export type BaljuoraOnlyBundle = { bundleId: string; overlaps: Array<{ groupId: string; shared: number }> };
export type BundleComparisonResult = { comparisons: BundleComparison[]; baljuoraOnly: BaljuoraOnlyBundle[] };

export const BUNDLE_STATUS_LABELS: Record<BundleStatus, string> = {
  same: "발주오라와 같음",
  differs: "발주오라 묶음과 다름",
  missing: "발주오라에 없음",
  overlap: "다른 발주오라 묶음과 겹침"
};

// 발주오라 묶음상품 이름(화면 목록은 "[본] 설향 딸기 (4개)"처럼 상품 수를 붙여 보여 줌 — 이름에 들어 있어도 같은 이름으로 봅니다)
export function bundleNameKey(name: string | null | undefined) {
  return String(name ?? "").normalize("NFC").replace(/\(\s*\d+\s*개\s*\)\s*$/u, "").replace(/\s+/gu, "").toLowerCase();
}

export function sameIdList(first: readonly string[], second: readonly string[]) {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

export function sameIdSet(first: readonly string[], second: readonly string[]) {
  const a = new Set(first);
  const b = new Set(second);
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

function uniqueIds(ids: readonly string[]) {
  return [...new Set(ids)];
}

// 짝 점수: 겹치는 상품이 절반 넘게(자카드 0.5) 같거나, 한쪽 상품 80% 이상이 다른 쪽에 들어 있거나(2개 이상), 이름이 같으면 짝 후보.
// 상품이 하나도 안 겹쳐도 이름이 같으면 약한 후보(0.3) — 발주오라에 같은 이름 묶음이 있는데 또 만들지 않게.
function pairScore(groupIds: readonly string[], bundleIds: readonly string[], sameName: boolean) {
  const group = new Set(groupIds);
  const bundle = new Set(bundleIds);
  let shared = 0;
  for (const id of bundle) if (group.has(id)) shared += 1;
  if (shared === 0) return { shared, score: sameName ? 0.3 : 0 };
  const jaccard = shared / (group.size + bundle.size - shared);
  const strong = jaccard >= 0.5 || (shared >= 2 && (shared / bundle.size >= 0.8 || shared / group.size >= 0.8)) || sameName;
  return { shared, score: strong ? 0.4 + jaccard + (sameName ? 0.5 : 0) : 0 };
}

/**
 * DB센터 묶음과 발주오라 묶음상품을 짝지어 비교합니다.
 * 1) 연결 기록(links)이 있고 그 발주오라 묶음이 아직 있으면 그 짝 2) 없으면 상품이 많이 겹치는(또는 이름이 같은) 짝을 점수 순으로 하나씩.
 * 연결 기록이 있는 짝은 마지막으로 같았던 값(base)과 견줘 어느 쪽이 바뀌었는지(change)도 알려 줍니다.
 */
export function compareBundles(groups: readonly BundleGroupInput[], bundles: readonly BaljuoraBundleSnapshot[], links: BundleLinks): BundleComparisonResult {
  const bundleById = new Map(bundles.map((bundle) => [bundle.id, bundle]));
  const bundlesByProduct = new Map<string, string[]>();
  for (const bundle of bundles) {
    for (const id of uniqueIds(bundle.productIds ?? [])) {
      const list = bundlesByProduct.get(id) ?? [];
      list.push(bundle.id);
      bundlesByProduct.set(id, list);
    }
  }
  const bundlesByName = new Map<string, string[]>();
  for (const bundle of bundles) {
    const key = bundleNameKey(bundle.name);
    if (!key) continue;
    const list = bundlesByName.get(key) ?? [];
    list.push(bundle.id);
    bundlesByName.set(key, list);
  }
  const registeredOf = (group: BundleGroupInput) => group.items.filter((item) => item.baljuoraId).map((item) => item.baljuoraId as string);
  const pairs = new Map<string, string>();
  const taken = new Set<string>();
  // 1) 연결 기록
  for (const group of groups) {
    const link = links[group.id];
    if (link && bundleById.has(link.baljuoraId) && !taken.has(link.baljuoraId)) {
      pairs.set(group.id, link.baljuoraId);
      taken.add(link.baljuoraId);
    }
  }
  // 2) 겹치는 상품·이름으로 짝 찾기(점수 높은 순, 같으면 묶음 id 순 — 늘 같은 결과)
  const candidates: Array<{ groupId: string; bundleId: string; score: number }> = [];
  for (const group of groups) {
    if (pairs.has(group.id)) continue;
    const ids = registeredOf(group);
    const nameKey = bundleNameKey(group.name);
    const seen = new Set<string>();
    for (const id of ids) for (const bundleId of bundlesByProduct.get(id) ?? []) seen.add(bundleId);
    for (const bundleId of bundlesByName.get(nameKey) ?? []) seen.add(bundleId);
    for (const bundleId of seen) {
      if (taken.has(bundleId)) continue;
      const bundle = bundleById.get(bundleId)!;
      const { score } = pairScore(ids, bundle.productIds ?? [], Boolean(nameKey) && bundleNameKey(bundle.name) === nameKey);
      if (score > 0) candidates.push({ groupId: group.id, bundleId, score });
    }
  }
  candidates.sort((first, second) => second.score - first.score || first.groupId.localeCompare(second.groupId) || first.bundleId.localeCompare(second.bundleId));
  for (const candidate of candidates) {
    if (pairs.has(candidate.groupId) || taken.has(candidate.bundleId)) continue;
    pairs.set(candidate.groupId, candidate.bundleId);
    taken.add(candidate.bundleId);
  }

  const comparisons: BundleComparison[] = groups.map((group) => {
    const ids = registeredOf(group);
    const unregistered = group.items.filter((item) => !item.baljuoraId).map((item) => item.productId);
    const bundleId = pairs.get(group.id) ?? null;
    const overlapCounts = new Map<string, number>();
    for (const id of uniqueIds(ids)) {
      for (const other of bundlesByProduct.get(id) ?? []) if (other !== bundleId) overlapCounts.set(other, (overlapCounts.get(other) ?? 0) + 1);
    }
    const overlaps = [...overlapCounts.entries()].map(([id, shared]) => ({ bundleId: id, shared })).sort((first, second) => second.shared - first.shared || first.bundleId.localeCompare(second.bundleId)).slice(0, 5);
    const link = links[group.id];
    const linked = Boolean(bundleId && link && link.baljuoraId === bundleId);
    if (!bundleId) {
      return { groupId: group.id, bundleId: null, status: overlaps.length > 0 ? "overlap" : "missing", unregistered, added: [], removed: [], nameDiffers: false, orderDiffers: false, overlaps, linked: false, change: null, bundleProductsUnknown: false };
    }
    const bundle = bundleById.get(bundleId)!;
    const unknown = bundle.productIds === undefined;
    const bundleIds = bundle.productIds ?? [];
    const groupSet = new Set(ids);
    const bundleSet = new Set(bundleIds);
    const added = uniqueIds(ids.filter((id) => !bundleSet.has(id)));
    const removed = uniqueIds(bundleIds.filter((id) => !groupSet.has(id)));
    const nameDiffers = bundleNameKey(group.name) !== bundleNameKey(bundle.name);
    const orderDiffers = added.length === 0 && removed.length === 0 && !sameIdList(uniqueIds(ids), uniqueIds(bundleIds));
    let change: BundleChange = null;
    let same = !unknown && added.length === 0 && removed.length === 0 && !nameDiffers && unregistered.length === 0;
    if (linked) {
      const base = link!.base;
      if (!base) {
        change = same ? null : "initial";
      } else {
        const doogoChanged = bundleNameKey(group.name) !== bundleNameKey(base.doogoName) || !sameIdList(ids, base.doogoIds) || unregistered.length > 0;
        const baljuoraChanged = !unknown && (bundleNameKey(bundle.name) !== bundleNameKey(base.baljuoraName) || !sameIdList(bundleIds, base.baljuoraIds));
        change = doogoChanged && baljuoraChanged ? "both" : doogoChanged ? "doogo" : baljuoraChanged ? "baljuora" : null;
        // 마지막으로 맞춘 뒤 양쪽 다 그대로면 같은 묶음(발주오라가 저장하며 순서·공백을 바꾼 것은 차이로 보지 않음)
        if (!doogoChanged && !baljuoraChanged) same = true;
      }
    } else if (!same) {
      change = "initial";
    }
    return { groupId: group.id, bundleId, status: same ? "same" : "differs", unregistered, added, removed, nameDiffers, orderDiffers, overlaps, linked, change: same ? null : change, bundleProductsUnknown: unknown };
  });

  const baljuoraOnly: BaljuoraOnlyBundle[] = bundles.filter((bundle) => !taken.has(bundle.id)).map((bundle) => ({ bundleId: bundle.id, overlaps: bundleGroupOverlaps(bundle, groups) }));
  return { comparisons, baljuoraOnly };
}

/** 발주오라 묶음과 상품이 겹치는 DB센터 묶음(많이 겹치는 순 3개) */
export function bundleGroupOverlaps(bundle: Pick<BaljuoraBundleSnapshot, "productIds">, groups: readonly BundleGroupInput[]) {
  const ids = new Set(bundle.productIds ?? []);
  const counts: Array<{ groupId: string; shared: number }> = [];
  if (ids.size === 0) return counts;
  for (const group of groups) {
    let shared = 0;
    for (const id of new Set(group.items.map((item) => item.baljuoraId).filter((value): value is string => Boolean(value)))) if (ids.has(id)) shared += 1;
    if (shared > 0) counts.push({ groupId: group.id, shared });
  }
  return counts.sort((first, second) => second.shared - first.shared || first.groupId.localeCompare(second.groupId)).slice(0, 3);
}

/**
 * 동기화가 저절로 보낼지: 발주오라에 없는 묶음(missing)은 새로 등록, 연결된 묶음을 DB센터에서 바꿨으면(doogo·both) 고쳐 보냄.
 * 처음부터 다르거나(initial) 발주오라에서 바꿨거나(baljuora) 다른 발주오라 묶음과 겹치면(overlap) 관리자가 옵션 묶음 관리에서 고른 것만
 * (adopt = DB센터대로 발주오라 묶음 바꾸기, create = 새 묶음으로 등록).
 */
export function bundlePushAction(comparison: Pick<BundleComparison, "status" | "change" | "bundleId">, choice: { adopt?: boolean; create?: boolean } = {}): "create" | "update" | null {
  if (comparison.status === "missing") return "create";
  if (comparison.status === "overlap") return choice.create ? "create" : null;
  if (comparison.status === "differs" && comparison.bundleId) {
    if (comparison.change === "doogo" || comparison.change === "both") return "update";
    return choice.adopt ? "update" : null;
  }
  return null;
}
