// 발주오라 묶음상품 ↔ DB센터 저장한 옵션 묶음(2026-11-30 관리자 요청 "DB센터에서 일반 상품을 등록하고 옵션 묶음 관리에서 묶으면, 발주오라에도
// 똑같은 묶음상품으로 — 카테고리·상품명·상품 선택·상품이미지까지만(상세페이지·간략설명은 발주오라에서 직접) · 자동 묶음 254개를 저장한 묶음으로 옮기며
// 발주오라 묶음상품 리스트와 같은지 보여 줘").
//
// 흐름(서버가 발주오라에 대신 로그인하지 않는 원칙 그대로 — 발주오라 창의 책갈피가 읽고 보냄):
//   ① 읽기: 비교 작업(옵션 묶음 관리 '발주오라 묶음 읽고 비교' · 운영 홈 상품/전체 동기화)이 발주오라 묶음상품 목록 + 묶음마다 든 상품
//      (GET merchant/bundle-products · …/:id/with-relations)을 읽어 보냄 → baljuora_sync_store `bundle_snapshots`
//   ② 비교: DB센터 묶음(저장한 묶음 + 자동 묶음)의 상품을 발주오라 상품 연결(external_product_links)로 바꿔 발주오라 묶음과 짝지음(공용 규칙 compareBundles)
//   ③ 보내기: 저장한 묶음 중 발주오라에 없는 묶음은 새로 등록, 연결된 묶음을 DB센터에서 바꿨으면 고쳐 보냄(상품 동기화·전체 동기화에 함께,
//      또는 옵션 묶음 관리 '발주오라로 보내기'). 처음부터 다르거나 다른 발주오라 묶음과 겹치는 묶음은 관리자가 고른 것만.
//   ④ 결과: 연결 기록 baljuora_sync_store `bundle_links` = { 묶음 id: { baljuoraId, base(마지막으로 같았던 값), linkedAt } }
// 발주오라 묶음은 지우지 않습니다(DB센터에서 묶음을 풀어도 발주오라 묶음은 남고 '발주오라에만 있음'으로 보임).
import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  bundleGroupOverlaps,
  bundleNameKey,
  bundlePushAction,
  compareBundles,
  type BaljuoraBundleSnapshot,
  type BundleComparison,
  type BundleGroupInput,
  type BundleLinks
} from "@repo/shared/baljuora-bundles";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncStore, externalProductLinks, productGroups, products } from "../db/schema";
import { getAdminProductGroups, getProductGroupSuggestions } from "./product-groups";

export const STORE_BUNDLES = "bundle_snapshots";
export const STORE_BUNDLE_LINKS = "bundle_links";
export const STORE_BUNDLE_PUSH = "bundle_last_push";
// 책갈피가 발주오라 묶음 등록 본문 모양을 알아낸 결과(진단용 — 칸 이름만, 값 없음)
export const STORE_BUNDLE_SHAPE = "bundle_write_shape";
const PROVIDER = "baljuora";
const STORE_SETTINGS = "settings";
const STORE_ONLY = "baljuora_only";
export const MAX_BUNDLES = 3000;
const MAX_BUNDLE_PRODUCTS = 300;

export type BundleSnapshotStore = { at: string; jobId: string; complete: boolean; error: string | null; items: BaljuoraBundleSnapshot[] };
export type BundleReadState = { items: BaljuoraBundleSnapshot[]; received: number; done: boolean; complete: boolean; error: string | null };

// 보내기 작업에 넣는 묶음 하나(책갈피 1.16.0이 받음)
export type BundlePushItem = {
  groupId: string;
  action: "create" | "update";
  baljuoraId: string | null;
  name: string;
  // DB센터 옵션 순서대로. baljuoraId null = 같은 작업에서 새로 등록하는 상품(책갈피가 등록 뒤 받은 id로 채움)
  products: Array<{ productId: string; baljuoraId: string | null; name: string }>;
  sendName: boolean;
  sendProducts: boolean;
  // 보낼 발주오라 카테고리(새로 등록할 때 · 발주오라 묶음에 카테고리가 없을 때만). categoryFromProduct가 있으면 같은 작업에서 등록한 그 상품의
  // 발주오라 카테고리를 먼저 쓰고(책갈피), 그 상품에 카테고리가 없으면 categoryIds
  categoryIds: string[] | null;
  categoryFromProduct: string | null;
  // 묶음 이미지: value = 발주오라에 이미 있는 이미지(첫 상품 이미지) 그대로 · upload = DB센터 묶음 이미지(직접 올린 이미지)를 발주오라에 올림 ·
  // fromProduct = 같은 작업에서 등록한 그 상품의 발주오라 이미지
  image: { value: string } | { upload: string } | { fromProduct: string } | null;
  // DB센터 묶음에 직접 올린 이미지(다음 비교의 기준)
  doogoImage: string | null;
};

export type BundleRunnerResult = {
  groupId: string;
  ok: boolean;
  action: "create" | "update";
  baljuoraId: string | null;
  snapshot: BaljuoraBundleSnapshot | null;
  sentIds: string[];
  applied: string[];
  error: string | null;
};

function nowIso() {
  return new Date().toISOString();
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function readStore<T>(key: string, fallback: T): Promise<T> {
  const rows = await getDb().select().from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1);
  return parseJson(rows[0]?.value, fallback);
}

async function writeStore(key: string, value: unknown) {
  const text = JSON.stringify(value);
  const updatedAt = nowIso();
  await getDb().insert(baljuoraSyncStore).values({ key, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

function collapse(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, max);
}

function idList(value: unknown, max = MAX_BUNDLE_PRODUCTS): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const id = entry.trim().slice(0, 80);
    if (id && !ids.includes(id)) ids.push(id);
    if (ids.length >= max) break;
  }
  return ids;
}

/** 책갈피가 보낸 발주오라 묶음 한 개를 정리합니다(cached = 이번에 상품을 읽지 않고 예전 기록을 쓰라는 표시). */
export function sanitizeBundleSnapshot(input: unknown): (BaljuoraBundleSnapshot & { cached?: boolean }) | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 80) : "";
  if (!id) return null;
  const snapshot: BaljuoraBundleSnapshot & { cached?: boolean } = {
    id,
    name: collapse(raw.name, 200),
    imageUrl: typeof raw.imageUrl === "string" && raw.imageUrl.trim() ? raw.imageUrl.trim().slice(0, 1200) : null,
    isVisible: typeof raw.isVisible === "boolean" ? raw.isVisible : null
  };
  const categoryIds = idList(raw.categoryIds, 40);
  if (categoryIds) snapshot.categoryIds = categoryIds;
  const productIds = idList(raw.productIds);
  if (productIds) snapshot.productIds = productIds;
  if (typeof raw.productCount === "number" && Number.isFinite(raw.productCount)) snapshot.productCount = Math.max(0, Math.round(raw.productCount));
  if (typeof raw.createdAt === "string") snapshot.createdAt = raw.createdAt.slice(0, 40);
  if (typeof raw.updatedAt === "string") snapshot.updatedAt = raw.updatedAt.slice(0, 40);
  if (raw.cached === true) snapshot.cached = true;
  return snapshot;
}

export async function readBundleSnapshots(): Promise<BundleSnapshotStore | null> {
  const store = await readStore<BundleSnapshotStore | null>(STORE_BUNDLES, null);
  return store && Array.isArray(store.items) ? store : null;
}

export async function readBundleLinks(): Promise<BundleLinks> {
  const links = await readStore<BundleLinks>(STORE_BUNDLE_LINKS, {});
  return links && typeof links === "object" && !Array.isArray(links) ? links : {};
}

/** 비교 작업이 읽은 발주오라 묶음이 들어올 때마다 작업 기록(results)에 모읍니다. */
export function collectBundleBatch(state: BundleReadState | undefined, batch: unknown[]): BundleReadState {
  const next: BundleReadState = state ?? { items: [], received: 0, done: false, complete: false, error: null };
  const known = new Set(next.items.map((item) => item.id));
  for (const raw of batch.slice(0, 1000)) {
    const snapshot = sanitizeBundleSnapshot(raw);
    if (!snapshot || known.has(snapshot.id) || next.items.length >= MAX_BUNDLES) continue;
    known.add(snapshot.id);
    next.items.push(snapshot);
  }
  next.received = next.items.length;
  return next;
}

/**
 * 발주오라 묶음을 다 읽었으면(bundlesDone) 저장합니다. 이번에 상품을 읽지 않은 묶음(cached)은 예전 기록의 상품을 그대로 씁니다.
 * 끝까지 읽지 못했으면(complete false) 예전 기록에 없던 묶음만 더하고 예전 묶음은 지우지 않습니다.
 */
export async function finishBundleRead(jobId: string, state: BundleReadState, done: { complete?: unknown; error?: unknown; shape?: unknown }) {
  const previous = await readBundleSnapshots();
  const before = new Map((previous?.items ?? []).map((item) => [item.id, item]));
  const complete = done.complete === true;
  const error = typeof done.error === "string" && done.error.trim() ? collapse(done.error, 400) : null;
  const items: BaljuoraBundleSnapshot[] = state.items.map((item) => {
    const { cached, ...rest } = item as BaljuoraBundleSnapshot & { cached?: boolean };
    const old = before.get(item.id);
    if ((cached || rest.productIds === undefined) && old?.productIds) return { ...rest, productIds: old.productIds };
    return rest;
  });
  if (!complete && previous) {
    const seen = new Set(items.map((item) => item.id));
    for (const old of previous.items) if (!seen.has(old.id)) items.push(old);
  }
  // 아무것도 읽지 못한 실패는 예전 기록을 그대로 둡니다(읽은 때·오류만 남김).
  const store: BundleSnapshotStore = items.length === 0 && error && previous
    ? { ...previous, error }
    : { at: nowIso(), jobId, complete: complete && !error, error, items };
  await writeStore(STORE_BUNDLES, store);
  if (done.shape && typeof done.shape === "object") await writeStore(STORE_BUNDLE_SHAPE, { at: nowIso(), shape: done.shape });
  console.info(`[baljuora-bundles] read ${JSON.stringify({ jobId, bundles: items.length, complete: store.complete, withProducts: items.filter((item) => item.productIds !== undefined).length, error })}`);
  if (store.complete) await refreshBundleLinks();
  return { bundles: items.length, complete: store.complete, error };
}

// ─── DB센터 쪽: 묶음·상품 연결 ─────────────────────────────────────────────────

type LinkInfo = { baljuoraId: string; name: string; image: string | null; categoryIds: string[] | null };

// DB센터 상품(지우지 않은 상품) → 발주오라 상품(마지막 비교 때 읽은 값: 이름·첫 이미지·카테고리)
async function loadProductLinkInfo(): Promise<Map<string, LinkInfo>> {
  const rows = await getDb().select({ productId: externalProductLinks.productId, externalProductId: externalProductLinks.externalProductId, rawSnapshot: externalProductLinks.rawSnapshot })
    .from(externalProductLinks)
    .innerJoin(products, and(eq(products.id, externalProductLinks.productId), isNull(products.deletedAt)))
    .where(eq(externalProductLinks.provider, PROVIDER));
  const map = new Map<string, LinkInfo>();
  for (const row of rows) {
    const parsed = parseJson<{ snapshot?: { id?: unknown; name?: unknown; imageUrls?: unknown; categoryIds?: unknown } } | null>(row.rawSnapshot, null);
    const snapshot = parsed?.snapshot;
    // 예전 형식 연결(비교 전 '발주오라 연동 준비' 기록)은 발주오라 상품이 정말 있는지 몰라 쓰지 않습니다.
    if (!snapshot || typeof snapshot.id !== "string") continue;
    const images = Array.isArray(snapshot.imageUrls) ? snapshot.imageUrls.filter((url): url is string => typeof url === "string" && Boolean(url)) : [];
    map.set(row.productId, {
      baljuoraId: snapshot.id,
      name: typeof snapshot.name === "string" ? snapshot.name : "",
      image: images[0] ?? null,
      categoryIds: Array.isArray(snapshot.categoryIds) ? snapshot.categoryIds.filter((id): id is string => typeof id === "string") : null
    });
  }
  return map;
}

export type BundleGroupRow = {
  id: string;
  auto: boolean;
  key: string | null;
  name: string;
  categoryId: string | null;
  imageUrl: string | null;
  items: Array<{ productId: string; name: string; imageUrl: string | null; isVisible: boolean }>;
};

// 저장한 묶음(옵션 순서대로)과 자동 묶음(일반공급가 낮은 순 — '이대로 저장'과 같은 순서). 033 전 DB면 저장한 묶음 없이 ready false.
async function loadBundleGroups(): Promise<{ ready: boolean; saved: BundleGroupRow[]; auto: BundleGroupRow[] }> {
  const admin = await getAdminProductGroups();
  const saved: BundleGroupRow[] = admin.groups.map((group) => ({
    id: group.id,
    auto: false,
    key: null,
    name: group.name,
    categoryId: group.categoryId,
    imageUrl: group.imageUrl,
    items: group.items.map((item) => ({ productId: item.productId, name: item.product.name, imageUrl: item.product.imageUrl, isVisible: item.product.isVisible }))
  }));
  let auto: BundleGroupRow[] = [];
  try {
    const suggestions = await getProductGroupSuggestions();
    const byId = new Map(suggestions.products.map((product) => [product.id, product]));
    auto = suggestions.suggestions.map((suggestion) => {
      const items = suggestion.productIds.map((id) => byId.get(id)).filter((product): product is NonNullable<typeof product> => Boolean(product))
        .sort((first, second) => first.generalPrice - second.generalPrice || first.name.localeCompare(second.name, "ko"));
      return { id: `auto-${suggestion.key}`, auto: true, key: suggestion.key, name: suggestion.name, categoryId: suggestion.categoryId, imageUrl: null, items: items.map((product) => ({ productId: product.id, name: product.name, imageUrl: product.imageUrl, isVisible: product.isVisible })) };
    });
  } catch (error) {
    console.warn("[baljuora-bundles] auto groups unavailable:", error instanceof Error ? error.message : String(error));
  }
  return { ready: admin.ready, saved, auto };
}

function groupInput(group: BundleGroupRow, linkInfo: Map<string, LinkInfo>): BundleGroupInput {
  return { id: group.id, name: group.name, items: group.items.map((item) => ({ productId: item.productId, baljuoraId: linkInfo.get(item.productId)?.baljuoraId ?? null })) };
}

/**
 * 저장한 묶음이 먼저 짝을 고르고(연결 기록·같은 상품), 자동 묶음은 남은 발주오라 묶음과 짝을 짓습니다(자동 묶음을 저장해도 결과가 같게).
 * '발주오라에만 있음' = 어느 DB센터 묶음과도 짝이 아닌 발주오라 묶음(겹치는 DB센터 묶음 표시).
 */
function compareAll(saved: BundleGroupInput[], auto: BundleGroupInput[], bundles: BaljuoraBundleSnapshot[], links: BundleLinks) {
  const savedResult = compareBundles(saved, bundles, links);
  const takenBySaved = new Set(savedResult.comparisons.map((item) => item.bundleId).filter((id): id is string => Boolean(id)));
  const autoResult = compareBundles(auto, bundles.filter((bundle) => !takenBySaved.has(bundle.id)), {});
  const taken = new Set([...takenBySaved, ...autoResult.comparisons.map((item) => item.bundleId).filter((id): id is string => Boolean(id))]);
  const all = [...saved, ...auto];
  const baljuoraOnly = bundles.filter((bundle) => !taken.has(bundle.id)).map((bundle) => ({ bundleId: bundle.id, overlaps: bundleGroupOverlaps(bundle, all) }));
  return { comparisons: [...savedResult.comparisons, ...autoResult.comparisons], baljuoraOnly };
}

function baseFrom(group: BundleGroupRow, doogoIds: string[], bundle: BaljuoraBundleSnapshot, image: string | null) {
  return { doogoName: group.name, doogoIds, baljuoraName: bundle.name, baljuoraIds: bundle.productIds ?? [], image, at: nowIso() };
}

/**
 * 연결 기록 정리: DB센터에서 푼 묶음·발주오라에서 지운 묶음(끝까지 읽은 기록 기준)의 연결은 지우고,
 * 아직 연결이 없는 저장한 묶음 중 발주오라 묶음과 똑같은 것은 연결합니다(기준 = 지금 값). 다른 짝은 관리자가 고를 때까지 연결하지 않습니다.
 */
export async function refreshBundleLinks() {
  const store = await readBundleSnapshots();
  if (!store) return;
  const [links, groups, linkInfo] = await Promise.all([readBundleLinks(), loadBundleGroups(), loadProductLinkInfo()]);
  const groupIds = new Set(groups.saved.map((group) => group.id));
  const bundleById = new Map(store.items.map((bundle) => [bundle.id, bundle]));
  let changed = false;
  for (const [groupId, link] of Object.entries(links)) {
    if (!groupIds.has(groupId) || (store.complete && !bundleById.has(link.baljuoraId))) {
      delete links[groupId];
      changed = true;
    }
  }
  const inputs = groups.saved.map((group) => groupInput(group, linkInfo));
  const { comparisons } = compareBundles(inputs, store.items, links);
  const groupById = new Map(groups.saved.map((group) => [group.id, group]));
  for (const comparison of comparisons) {
    if (comparison.linked || !comparison.bundleId || comparison.status !== "same") continue;
    const group = groupById.get(comparison.groupId)!;
    const bundle = bundleById.get(comparison.bundleId)!;
    const ids = inputs.find((input) => input.id === group.id)!.items.map((item) => item.baljuoraId).filter((id): id is string => Boolean(id));
    links[group.id] = { baljuoraId: bundle.id, base: baseFrom(group, ids, bundle, group.imageUrl), linkedAt: nowIso() };
    changed = true;
  }
  if (changed) await writeStore(STORE_BUNDLE_LINKS, links);
}

// ─── 관리자 화면: 비교 ─────────────────────────────────────────────────────────

type NamedId = { id: string; name: string };
export type BundleOverviewGroup = {
  id: string;
  auto: boolean;
  key: string | null;
  name: string;
  categoryId: string | null;
  imageUrl: string | null;
  size: number;
  status: BundleComparison["status"];
  change: BundleComparison["change"];
  linked: boolean;
  bundle: { id: string; name: string; size: number | null; imageUrl: string | null; isVisible: boolean | null } | null;
  unregistered: NamedId[];
  added: NamedId[];
  removed: NamedId[];
  nameDiffers: boolean;
  orderDiffers: boolean;
  bundleProductsUnknown: boolean;
  overlaps: Array<{ bundleId: string; name: string; shared: number }>;
  // 상품·전체 동기화가 저절로 보내는 것(create = 새로 등록, update = DB센터대로 고침). 자동 묶음은 저장해야 보냄.
  autoAction: "create" | "update" | null;
};
export type BundleOverview = {
  ready: boolean;
  read: { at: string; complete: boolean; error: string | null; count: number } | null;
  counts: {
    saved: number;
    auto: number;
    same: number;
    differs: number;
    missing: number;
    overlap: number;
    unregistered: number;
    baljuoraOnly: number;
    autoSame: number;
    willCreate: number;
    willUpdate: number;
  };
  groups: BundleOverviewGroup[];
  baljuoraOnly: Array<{ id: string; name: string; size: number | null; imageUrl: string | null; isVisible: boolean | null; overlaps: Array<{ groupId: string; name: string; shared: number }> }>;
  lastPush: BundlePushRecord | null;
};
export type BundlePushRecord = { at: string; jobId: string; created: number; updated: number; failed: number; failures: Array<{ name: string; error: string }> };

// 발주오라 상품 id → 이름(연결 상품의 마지막 발주오라 값 + '발주오라에만 있음')
async function baljuoraProductNames(linkInfo: Map<string, LinkInfo>) {
  const names = new Map<string, string>();
  for (const info of linkInfo.values()) if (info.name) names.set(info.baljuoraId, info.name);
  const only = await readStore<Array<{ id?: unknown; name?: unknown }>>(STORE_ONLY, []);
  for (const item of Array.isArray(only) ? only : []) {
    if (typeof item.id === "string" && typeof item.name === "string" && !names.has(item.id)) names.set(item.id, item.name);
  }
  return names;
}

export async function getBundleOverview(): Promise<BundleOverview> {
  const [groups, store, links, linkInfo, lastPush] = await Promise.all([loadBundleGroups(), readBundleSnapshots(), readBundleLinks(), loadProductLinkInfo(), readStore<BundlePushRecord | null>(STORE_BUNDLE_PUSH, null)]);
  const bundles = store?.items ?? [];
  const savedInputs = groups.saved.map((group) => groupInput(group, linkInfo));
  const autoInputs = groups.auto.map((group) => groupInput(group, linkInfo));
  const { comparisons, baljuoraOnly } = compareAll(savedInputs, autoInputs, bundles, links);
  const bundleById = new Map(bundles.map((bundle) => [bundle.id, bundle]));
  const rows = [...groups.saved, ...groups.auto];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const names = await baljuoraProductNames(linkInfo);
  const doogoNames = new Map(rows.flatMap((row) => row.items.map((item) => [item.productId, item.name] as const)));
  const named = (ids: string[], lookup: Map<string, string>) => ids.slice(0, 8).map((id) => ({ id, name: lookup.get(id) ?? "" }));
  const bundleSize = (bundle: BaljuoraBundleSnapshot) => bundle.productIds?.length ?? bundle.productCount ?? null;
  const overviewGroups: BundleOverviewGroup[] = comparisons.map((comparison) => {
    const row = rowById.get(comparison.groupId)!;
    const bundle = comparison.bundleId ? bundleById.get(comparison.bundleId) ?? null : null;
    return {
      id: row.id,
      auto: row.auto,
      key: row.key,
      name: row.name,
      categoryId: row.categoryId,
      imageUrl: row.imageUrl ?? row.items.find((item) => item.imageUrl)?.imageUrl ?? null,
      size: row.items.length,
      status: comparison.status,
      change: comparison.change,
      linked: comparison.linked,
      bundle: bundle ? { id: bundle.id, name: bundle.name, size: bundleSize(bundle), imageUrl: bundle.imageUrl, isVisible: bundle.isVisible } : null,
      unregistered: named(comparison.unregistered, doogoNames),
      added: named(comparison.added, names),
      removed: named(comparison.removed, names),
      nameDiffers: comparison.nameDiffers,
      orderDiffers: comparison.orderDiffers,
      bundleProductsUnknown: comparison.bundleProductsUnknown,
      overlaps: comparison.overlaps.map((overlap) => ({ bundleId: overlap.bundleId, name: bundleById.get(overlap.bundleId)?.name ?? "", shared: overlap.shared })),
      autoAction: row.auto || !store ? null : bundlePushAction(comparison)
    };
  });
  const saved = overviewGroups.filter((group) => !group.auto);
  const auto = overviewGroups.filter((group) => group.auto);
  return {
    ready: groups.ready,
    read: store ? { at: store.at, complete: store.complete, error: store.error, count: bundles.length } : null,
    counts: {
      saved: saved.length,
      auto: auto.length,
      same: saved.filter((group) => group.status === "same").length,
      differs: saved.filter((group) => group.status === "differs").length,
      missing: saved.filter((group) => group.status === "missing").length,
      overlap: saved.filter((group) => group.status === "overlap").length,
      unregistered: saved.filter((group) => group.unregistered.length > 0).length,
      baljuoraOnly: baljuoraOnly.length,
      autoSame: auto.filter((group) => group.status === "same").length,
      willCreate: saved.filter((group) => group.autoAction === "create" && group.unregistered.length === 0).length,
      willUpdate: saved.filter((group) => group.autoAction === "update" && group.unregistered.length === 0).length
    },
    groups: overviewGroups,
    baljuoraOnly: baljuoraOnly.map((entry) => {
      const bundle = bundleById.get(entry.bundleId)!;
      return { id: bundle.id, name: bundle.name, size: bundleSize(bundle), imageUrl: bundle.imageUrl, isVisible: bundle.isVisible, overlaps: entry.overlaps.map((overlap) => ({ groupId: overlap.groupId, name: rowById.get(overlap.groupId)?.name ?? "", shared: overlap.shared })) };
    }),
    lastPush
  };
}

// ─── 보내기: 무엇을 보낼지 ────────────────────────────────────────────────────

// 묶음 카테고리: 묶음에 든 발주오라 상품 카테고리 중 가장 많은 카테고리 묶음(발주오라 화면에서 직원이 고르던 것과 같게) → 없으면 null
function productCategories(group: BundleGroupRow, linkInfo: Map<string, LinkInfo>) {
  const counts = new Map<string, { ids: string[]; count: number }>();
  for (const item of group.items) {
    const ids = linkInfo.get(item.productId)?.categoryIds;
    if (!ids || ids.length === 0) continue;
    const key = [...ids].sort().join(",");
    const entry = counts.get(key) ?? { ids, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  const best = [...counts.values()].sort((first, second) => second.count - first.count)[0];
  return best ? best.ids : null;
}

// DB센터 묶음 카테고리와 연결한 발주오라 카테고리(상품 카테고리를 모를 때)
function mappedCategories(group: BundleGroupRow, categoryMap: Record<string, string>) {
  const mapped = group.categoryId ? categoryMap[group.categoryId] : null;
  return mapped ? [mapped] : null;
}

export type BundlePushLeftovers = { unregistered: number; manual: number; changedInBaljuora: number; overlap: number };

/**
 * 보내기 작업에 넣을 묶음. auto = 상품·전체 동기화(발주오라에 없는 저장한 묶음 새로 등록 + DB센터에서 바꾼 연결 묶음),
 * adopt·create = 옵션 묶음 관리에서 고른 묶음(DB센터대로 발주오라 묶음 바꾸기 · 겹치지만 새로 등록), groupIds = 이 묶음만.
 * pendingCreates = 같은 작업에서 발주오라에 새로 등록하는 DB센터 상품(그 상품이 든 묶음도 함께 보냄).
 */
export async function buildBundlePushItems(input: { auto: boolean; groupIds?: string[] | null; adopt?: string[]; create?: string[]; pendingCreates?: Set<string> }) {
  const [groups, store, links, linkInfo, settings] = await Promise.all([loadBundleGroups(), readBundleSnapshots(), readBundleLinks(), loadProductLinkInfo(), readStore<{ categoryMap?: Record<string, string> }>(STORE_SETTINGS, {})]);
  const leftovers: BundlePushLeftovers = { unregistered: 0, manual: 0, changedInBaljuora: 0, overlap: 0 };
  // 발주오라 묶음을 한 번도 읽지 않았으면 보내지 않습니다(같은 묶음을 또 만들 수 있어서).
  if (!store || !groups.ready) return { items: [] as BundlePushItem[], sample: null as string | null, leftovers, ready: Boolean(store) };
  const inputs = groups.saved.map((group) => groupInput(group, linkInfo));
  const { comparisons } = compareBundles(inputs, store.items, links);
  const bundleById = new Map(store.items.map((bundle) => [bundle.id, bundle]));
  const groupById = new Map(groups.saved.map((group) => [group.id, group]));
  const only = input.groupIds ? new Set(input.groupIds) : null;
  const adopt = new Set(input.adopt ?? []);
  const create = new Set(input.create ?? []);
  const pending = input.pendingCreates ?? new Set<string>();
  const categoryMap = settings.categoryMap ?? {};
  const items: BundlePushItem[] = [];
  for (const comparison of comparisons) {
    if (only && !only.has(comparison.groupId)) continue;
    const group = groupById.get(comparison.groupId);
    if (!group || group.items.length === 0) continue;
    const chosen = { adopt: adopt.has(group.id), create: create.has(group.id) };
    const action = input.auto || chosen.adopt || chosen.create ? bundlePushAction(comparison, chosen) : null;
    if (!action) {
      if (comparison.status === "differs") {
        if (comparison.change === "baljuora") leftovers.changedInBaljuora += 1;
        else leftovers.manual += 1;
      } else if (comparison.status === "overlap") {
        leftovers.overlap += 1;
      }
      continue;
    }
    // 발주오라에 아직 없는 상품이 있으면(이번 작업에서 등록하지 않음) 보내지 않습니다 — 상품 동기화로 먼저 등록하면 함께 묶어 보냄.
    if (comparison.unregistered.some((id) => !pending.has(id))) {
      leftovers.unregistered += 1;
      continue;
    }
    const bundle = comparison.bundleId ? bundleById.get(comparison.bundleId) ?? null : null;
    const productsInOrder = group.items.map((item) => ({ productId: item.productId, baljuoraId: linkInfo.get(item.productId)?.baljuoraId ?? null, name: item.name }));
    const firstRegistered = group.items.map((item) => linkInfo.get(item.productId)).find((info) => info?.image);
    const firstPending = group.items.find((item) => !linkInfo.get(item.productId))?.productId ?? null;
    const link = links[group.id];
    if (action === "create") {
      // 발주오라에 있는 상품 카테고리 → 없으면(모두 이번에 새로 등록) 등록한 첫 상품의 발주오라 카테고리(책갈피가 채움), 그것도 없으면 연결한 카테고리
      const fromProducts = productCategories(group, linkInfo);
      items.push({
        groupId: group.id,
        action,
        baljuoraId: null,
        name: group.name,
        products: productsInOrder,
        sendName: true,
        sendProducts: true,
        categoryIds: fromProducts ?? mappedCategories(group, categoryMap),
        categoryFromProduct: fromProducts ? null : firstPending,
        image: group.imageUrl ? { upload: group.imageUrl } : firstRegistered?.image ? { value: firstRegistered.image } : firstPending ? { fromProduct: firstPending } : null,
        doogoImage: group.imageUrl
      });
      continue;
    }
    if (!bundle) continue;
    const sendName = comparison.nameDiffers;
    const sendProducts = comparison.added.length > 0 || comparison.removed.length > 0 || comparison.unregistered.length > 0
      || (comparison.orderDiffers && (comparison.change === "doogo" || comparison.change === "both" || chosen.adopt));
    const imageChanged = Boolean(group.imageUrl) && group.imageUrl !== (link?.base?.image ?? null);
    const needsCategory = !bundle.categoryIds || bundle.categoryIds.length === 0;
    const categoryIds = needsCategory ? productCategories(group, linkInfo) ?? mappedCategories(group, categoryMap) : null;
    if (!sendName && !sendProducts && !imageChanged && !categoryIds) continue;
    items.push({
      groupId: group.id,
      action,
      baljuoraId: bundle.id,
      name: group.name,
      products: productsInOrder,
      sendName,
      sendProducts,
      categoryIds,
      categoryFromProduct: null,
      image: imageChanged && group.imageUrl ? { upload: group.imageUrl } : null,
      doogoImage: group.imageUrl
    });
  }
  // 책갈피가 발주오라 묶음 등록 본문 모양을 알아볼 때 읽을 발주오라 묶음(아무 묶음 하나)
  const sample = store.items.find((bundle) => bundle.productIds && bundle.productIds.length > 0)?.id ?? store.items[0]?.id ?? null;
  return { items: items.slice(0, 1000), sample, leftovers, ready: true };
}

// 작업에 든 묶음 이미지를 발주오라 창이 받아 갈 주소(보내기 작업의 그 묶음 · 직접 올린 이미지만)
export function bundleImageUrlFor(items: BundlePushItem[] | undefined, groupId: string) {
  const item = (items ?? []).find((entry) => entry.groupId === groupId);
  return item?.image && "upload" in item.image ? item.image.upload : null;
}

// ─── 보내기 결과 ───────────────────────────────────────────────────────────────

function sanitizeRunnerBundle(input: unknown, items: Map<string, BundlePushItem>): BundleRunnerResult | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const groupId = typeof raw.groupId === "string" ? raw.groupId : "";
  const item = items.get(groupId);
  if (!item) return null;
  const snapshot = sanitizeBundleSnapshot(raw.snapshot);
  const baljuoraId = typeof raw.baljuoraId === "string" && raw.baljuoraId.trim() ? raw.baljuoraId.trim().slice(0, 80) : item.baljuoraId;
  return {
    groupId,
    ok: raw.ok === true,
    action: item.action,
    baljuoraId,
    snapshot: snapshot ? { ...snapshot, cached: undefined } as BaljuoraBundleSnapshot : null,
    sentIds: idList(raw.sentIds) ?? [],
    applied: Array.isArray(raw.applied) ? raw.applied.filter((value): value is string => typeof value === "string").slice(0, 8) : [],
    error: typeof raw.error === "string" && raw.error.trim() ? collapse(raw.error, 600) : null
  };
}

/** 책갈피가 보낸 묶음 결과: 성공하면 연결 기록(기준 = 보낸 값·저장된 값)과 발주오라 묶음 기록을 새로 적습니다. */
export async function ingestBundleResults(planItems: BundlePushItem[], input: unknown[]) {
  const byGroup = new Map(planItems.map((item) => [item.groupId, item]));
  const results = input.slice(0, 500).map((entry) => sanitizeRunnerBundle(entry, byGroup)).filter((entry): entry is BundleRunnerResult => entry !== null);
  if (results.length === 0) return [] as Array<BundleRunnerResult & { name: string }>;
  const [links, store] = await Promise.all([readBundleLinks(), readBundleSnapshots()]);
  const snapshots = new Map((store?.items ?? []).map((bundle) => [bundle.id, bundle]));
  const groupRows = await getDb().select({ id: productGroups.id, name: productGroups.name }).from(productGroups).where(inArray(productGroups.id, results.map((result) => result.groupId)));
  const exists = new Set(groupRows.map((row) => row.id));
  for (const result of results) {
    if (!result.ok || !result.baljuoraId) continue;
    const item = byGroup.get(result.groupId)!;
    const saved = result.snapshot ? { ...result.snapshot, id: result.baljuoraId } : { id: result.baljuoraId, name: item.name, imageUrl: null, isVisible: null, productIds: result.sentIds };
    snapshots.set(result.baljuoraId, saved);
    if (!exists.has(result.groupId)) continue;
    links[result.groupId] = {
      baljuoraId: result.baljuoraId,
      base: { doogoName: item.name, doogoIds: result.sentIds, baljuoraName: saved.name, baljuoraIds: saved.productIds ?? result.sentIds, image: item.doogoImage, at: nowIso() },
      linkedAt: links[result.groupId]?.linkedAt ?? nowIso()
    };
  }
  await writeStore(STORE_BUNDLE_LINKS, links);
  if (store) await writeStore(STORE_BUNDLES, { ...store, items: [...snapshots.values()] });
  else await writeStore(STORE_BUNDLES, { at: nowIso(), jobId: "push", complete: false, error: null, items: [...snapshots.values()] });
  return results.map((result) => ({ ...result, name: byGroup.get(result.groupId)?.name ?? "" }));
}

/** 보내기 작업이 끝나면 옵션 묶음 관리에 보일 마지막 보내기 요약을 남깁니다. */
export async function recordBundlePush(jobId: string, results: Array<{ ok: boolean; action: string; name?: string; error?: string | null }>) {
  if (results.length === 0) return;
  const record: BundlePushRecord = {
    at: nowIso(),
    jobId,
    created: results.filter((result) => result.ok && result.action === "create").length,
    updated: results.filter((result) => result.ok && result.action === "update").length,
    failed: results.filter((result) => !result.ok).length,
    failures: results.filter((result) => !result.ok).slice(0, 8).map((result) => ({ name: result.name ?? "", error: String(result.error ?? "실패").slice(0, 300) }))
  };
  await writeStore(STORE_BUNDLE_PUSH, record);
  console.info(`[baljuora-bundles] push ${JSON.stringify({ jobId, created: record.created, updated: record.updated, failed: record.failed })}`);
}

/** 이름이 같은 발주오라 묶음이 이미 있는지(책갈피가 새로 등록하기 직전에도 다시 확인함) */
export function sameNameBundle(bundles: BaljuoraBundleSnapshot[], name: string) {
  const key = bundleNameKey(name);
  return key ? bundles.find((bundle) => bundleNameKey(bundle.name) === key) ?? null : null;
}

export function bundlesNotReady(): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 묶음상품을 아직 읽지 않았어요. 옵션 묶음 관리에서 '발주오라 묶음 읽고 비교'를 먼저 해 주세요.", 400);
}
