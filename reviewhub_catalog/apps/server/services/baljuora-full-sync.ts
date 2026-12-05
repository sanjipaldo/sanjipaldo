// 운영 홈 '전체 동기화'(2026-11-30 관리자 요청 "전체동기화 버튼을 (싹다) 양방향으로 — 주문이고, 상품이고, 카테고리고, 배송정책이고, 매출처, 매입처,
// 그냥 DB센터 <> 발주오라에서 가져올 수 있는 모든 것들 다 연동하는 전체동기화(노란색) 버튼").
//
// 발주오라는 서버가 대신 로그인하지 않으므로(5장 안전 경계) 주문·상품 동기화처럼 작업 코드 + 발주오라 관리자 창 + 책갈피 한 번입니다:
//   ① 읽기(책갈피): 비교 작업(ops "full") = 발주오라 상품·카테고리 트리·배송 정책 + 주문 상품 줄·매출처·과세 여부·매입처·대시보드 숫자를 한 번에.
//      주문·매출처·매입처는 읽으면서 바로 DB센터에 맞춥니다(주문 동기화와 같은 규칙 — 새 매입처만 공급사 관리에 등록).
//   ② 발주오라 → DB센터 반영(서버, /runner/:code/next를 책갈피가 되풀이해 부름 — 한 번에 22초씩):
//      이름 같은 상품 연결(안전한 것만) → 카테고리 트리(발주오라에만 있는 칸·발주오라에서 바꾼 이름·자리·순서) → 발주오라에서 바뀐 상품 칸
//      (양쪽에서 바뀐 칸은 빼고 — DB센터 값으로 보냄) → (고르면) 처음부터 다른 상품 정보 칸 → 발주오라에만 있는 새 상품 등록.
//   ③ DB센터 → 발주오라 보내기(같은 창에서 이어서): 상품 동기화와 같은 규칙(DB센터에서 바뀐 칸·양쪽에서 바뀐 칸·신규 등록·지운 상품 미노출·품절)
//      + DB센터에만 있는 카테고리·DB센터에서 바꾼 카테고리 이름. 배송 정책은 상품마다 바뀐 쪽으로(연결이 없으면 가져올 때 DB센터에 만들어 연결).
// 저절로 바꾸지 않는 것: 처음부터 다른 값(고른 경우 빼고) · 지운 카테고리(양쪽에 알리기만) · 이름 같은 상품 중 공개 상품과 이어진 것 ·
// 새 매입처 상품 · 연결 안 된 배송 정책 · DB센터에서 지운 상품과 이어진 발주오라 상품(상품코드가 다르면 가져오지도 숨기지도 않음).
// 상태는 baljuora_sync_store `ops_full_sync` = { run: 지금 회차, last: 마지막으로 끝난 회차 요약 }.
import { isNull } from "drizzle-orm";
import { BALJUORA_EXTRA_FIELDS, BALJUORA_FIELD_LABELS, canPullDiff, canPushDiff, isExtraField, type BaljuoraFieldDiff, type BaljuoraSyncField } from "@repo/shared/baljuora-sync";
import { applyReportRows, buildSyncReport, ordersReportRows, pushReportRows, SYNC_REPORT_BALJUORA_SIDE, SYNC_REPORT_DOOGO_SIDE, type SyncReport, type SyncReportFailure } from "@repo/shared/baljuora-sync-report";
import {
  FULL_SYNC_APPLY_STEP_LABELS,
  categoryNameGoes,
  categoryNameSide,
  emptyFullSyncTotals,
  normalizeFullSyncOptions,
  type FullSyncApplyStep,
  type FullSyncApplyTotals,
  type FullSyncOptions
} from "@repo/shared/baljuora-full-sync";
import { DatabaseError, getDb } from "../_core/db";
import { products } from "../db/schema";
import {
  createBaljuoraJob,
  getBaljuoraAlignState,
  getBaljuoraJob,
  jobReportData,
  getBaljuoraSettings,
  linkSameNameProducts,
  listBaljuoraChanges,
  loadBaljuoraLinkRows,
  loadCategoryTreeOps,
  pullFromBaljuora,
  readCategoryAgreement,
  readSyncStore,
  reissueBaljuoraJobCode,
  runnerJobByCode,
  STORE_CATEGORIES_KEY,
  withoutSkippedTreeOps,
  writeSyncStore,
  type BaljuoraChangeItem,
  type BaljuoraOnlyItem,
  type CategoryAgreement,
  type SupplierSyncResult
} from "./baljuora-sync";
import { assertNothingRunning, bundlePreviewOf, bundleResultOf, cancelOrderSync, cancelProductSync, currentOpsRunId, productSelection, runnerNextJob, STORE_FULL_SYNC, type OpsCancelResult, type ProductSyncPreview } from "./baljuora-ops-sync";
import { assertNotCancelled, cancelJobIfActive, cancelledError, cancelMarkFor, logCancel, writeCancelMark, type SyncCancelKind, type SyncCancelMark } from "./baljuora-sync-cancel";
import { loadCategoryMirrorForFullSync, mirrorCategoryTreeForFullSync } from "./baljuora-category-align";
import { orderSyncFacts } from "./baljuora-sales";
import { bumpCatalogRevision } from "./catalog-version";

// 발주오라 상품을 읽은 뒤 이 시간 안에만 이어서 반영·보내기를 시작합니다(작업 코드 만료와 같은 30분). 반영을 시작했으면 끝날 때까지 이어 갑니다.
const CONTINUE_WINDOW_MS = 30 * 60_000;
// 한 번 부를 때 반영하는 시간(서버 함수 60초 안 — 책갈피·운영 홈이 끝날 때까지 되풀이해 부름)
export const FULL_APPLY_BUDGET_MS = 22_000;
const LOCK_EXTRA_MS = 30_000;
const LINK_CHUNK = 50;
const PULL_CHUNK = 25;
const IMPORT_CHUNK = 20;
const MAX_FAILURES = 12;
const STEP_ORDER: FullSyncApplyStep[] = ["link", "categories", "products", "initial", "imports", "done"];

type Counts = { updates: number; creates: number; hides: number; categories: number; bundles?: number };
type Sample = { id: string; name: string; code: string | null };
type FieldCount = { field: BaljuoraSyncField; count: number };

// 이번 전체 동기화에서 저절로 바꾸지 않은 것(운영 홈 완료 요약 '확인할 것' → 발주오라 동기화·상품 카테고리 화면)
export type FullSyncLeftovers = {
  // 처음부터 다른 상품 정보 칸만 남은 상품(그대로 두기를 골랐을 때)
  initial: number;
  // 처음부터 다른 카테고리 이름(그대로 두기)
  categoryNames: number;
  // 한쪽에서 지운 카테고리(다른 쪽에는 남아 있음 — 지우기는 저절로 하지 않음)
  categoryDeletedInDoogo: number;
  categoryDeletedInBaljuora: number;
  // 이름 같은 상품 중 바로 연결할 수 없는 것(공개 상품과 이어짐·상품코드 없음) · 새 매입처 상품 · 배송 정책 연결 필요
  sameName: number;
  newSupplier: number;
  shippingUnlinked: number;
  // DB센터에서 지운 상품과 이어진 발주오라 상품(상품코드가 달라 숨기지도 가져오지도 않음)
  deletedLinked: number;
  // 반영하지 못한 칸(배송유형이 다른 카테고리 등 — 동기화 화면에서 이유)
  pullSkipped: number;
};

type FullApply = {
  startedAt: string | null;
  finishedAt: string | null;
  // 책갈피·운영 홈이 마지막으로 반영을 부른 때(멈춤 알아보기)
  touchedAt: string | null;
  lockUntil: string | null;
  step: FullSyncApplyStep;
  // 지금 단계의 남은 할 일(단계에 처음 들어갈 때 정함)
  pending: string[] | null;
  total: number;
  done: number;
  totals: FullSyncApplyTotals;
  failures: Array<{ name: string; error: string }>;
  categories: { created: number; renamed: number; moved: number; reordered: number; names: number; deletedInDoogo: number } | null;
  // DB센터 값을 바꾼 것이 있는지(끝나면 공개 단가표 바뀜 표시)
  changed: boolean;
  // 결과 칸(2026-12-05, 발주오라 창): 단계마다 바꾼 상품 이름 앞 몇 개 · 반영하지 못한 칸(상품 이름 · 칸 · 까닭) 앞 몇 개(예전 회차에는 없음)
  samples?: ApplySamples;
  skips?: Array<{ name: string; error: string }>;
};

type ApplySamples = { linked: string[]; products: string[]; initial: string[]; imports: string[] };
const SAMPLE_LIMIT = 8;
const SKIP_LIMIT = 12;

type FullRun = {
  compareJobId: string;
  pushJobId: string | null;
  createdAt: string;
  createdBy: string | null;
  options: FullSyncOptions;
  apply: FullApply;
  planned: Counts | null;
  leftovers: FullSyncLeftovers | null;
  nothing: boolean;
  error: string | null;
};

export type FullSyncOrders = {
  start: string | null;
  end: string | null;
  lines: number;
  buyers: number;
  complete: boolean;
  error: string | null;
  newLines: number;
  newOrders: number;
  newBuyers: number;
  newBuyerNames: string[];
  suppliers: SupplierSyncResult | null;
};

export type FullSyncSummary = {
  compareJobId: string;
  pushJobId: string | null;
  finishedAt: string;
  options: FullSyncOptions;
  received: number | null;
  orders: FullSyncOrders | null;
  apply: FullSyncApplyTotals & { categories: FullApply["categories"] };
  planned: Counts | null;
  result: { succeeded: number; failed: number; created: number; updated: number; hidden: number; categoryApplied: number; categorySkipped: number; bundleCreated?: number; bundleUpdated?: number; bundleFailed?: number } | null;
  failures: Array<{ name: string; error: string }>;
  leftovers: FullSyncLeftovers | null;
  nothing: boolean;
  error: string | null;
};

type FullStore = { run: FullRun | null; last: FullSyncSummary | null };

// cancelled(2026-12-05) = 운영 홈·발주오라 창에서 '동기화 취소'(다 끝난 뒤에 누른 취소는 done 그대로)
export type FullSyncPhase = "idle" | "waiting" | "reading" | "applying" | "linking" | "sending" | "done" | "failed" | "cancelled";

export type FullSyncPreview = {
  compared: boolean;
  lastCompareAt: string | null;
  linkedCount: number;
  salesMonths: number;
  categoryReady: boolean;
  incoming: {
    products: { count: number; fields: FieldCount[]; samples: Sample[] };
    imports: { count: number; visible: number; samples: Sample[] };
    sameName: number;
    categories: { creates: number; renames: number; moves: number; reorders: number; samples: string[] };
  };
  outgoing: {
    updates: { count: number; conflicts: number; fields: FieldCount[]; samples: Sample[] };
    creates: { count: number; samples: Sample[] };
    hides: { count: number; samples: Sample[] };
    categories: { count: number; samples: string[] };
    bundles: ProductSyncPreview["bundles"];
  };
  initial: { products: number; fields: FieldCount[]; categories: number; samples: string[] };
  leftovers: Pick<FullSyncLeftovers, "sameName" | "newSupplier" | "shippingUnlinked" | "deletedLinked" | "categoryDeletedInDoogo" | "categoryDeletedInBaljuora">;
};

function nowIso() {
  return new Date().toISOString();
}

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number(value ?? 0) || 0);

function emptyApply(): FullApply {
  return { startedAt: null, finishedAt: null, touchedAt: null, lockUntil: null, step: "link", pending: null, total: 0, done: 0, totals: emptyFullSyncTotals(), failures: [], categories: null, changed: false };
}

async function readFull(): Promise<FullStore> {
  const store = await readSyncStore<Partial<FullStore> | null>(STORE_FULL_SYNC, null);
  return { run: store?.run ?? null, last: store?.last ?? null };
}

async function writeFull(store: FullStore) {
  await writeSyncStore(STORE_FULL_SYNC, store);
}

function lockActive(apply: FullApply | null | undefined) {
  return Boolean(apply?.lockUntil && Date.parse(apply.lockUntil) > Date.now());
}

function addSamples(apply: FullApply, key: keyof ApplySamples, names: string[]) {
  const samples = apply.samples ?? (apply.samples = { linked: [], products: [], initial: [], imports: [] });
  for (const name of names) if (samples[key].length < SAMPLE_LIMIT && name) samples[key].push(name.slice(0, 80));
}

// 반영하지 못한 칸(상품 이름 · 칸 이름 · 까닭): 결과 칸의 빨간 '실패' 줄
function addSkips(apply: FullApply, skipped: Array<{ name: string; field: BaljuoraSyncField; reason: string }>) {
  const skips = apply.skips ?? (apply.skips = []);
  for (const entry of skipped) {
    if (skips.length >= SKIP_LIMIT) break;
    skips.push({ name: entry.name.slice(0, 120), error: `${BALJUORA_FIELD_LABELS[entry.field] ?? entry.field}: ${entry.reason}`.slice(0, 300) });
  }
}

function pushFailure(apply: FullApply, failure: { name: string; error: string }) {
  apply.totals.failed += 1;
  if (apply.failures.length < MAX_FAILURES) apply.failures.push({ name: failure.name.slice(0, 120), error: failure.error.slice(0, 300) });
}

function logLine(step: string, data: Record<string, unknown>) {
  console.info(`[baljuora-full-sync] ${step} ${JSON.stringify(data)}`);
}

type JobView = Awaited<ReturnType<typeof getBaljuoraJob>>;

async function lightJob(id: string | null | undefined): Promise<JobView | null> {
  if (!id) return null;
  try {
    return await getBaljuoraJob(id, { light: true });
  } catch (error) {
    if (error instanceof DatabaseError && error.status === 404) return null;
    throw error;
  }
}

function sampleOf(items: Array<{ productId?: string; id?: string; name: string; code: string | null }>, limit = 4): Sample[] {
  return items.slice(0, limit).map((item) => ({ id: item.productId ?? item.id ?? "", name: item.name, code: item.code }));
}

function fieldCounts(items: BaljuoraChangeItem[], pick: (diff: BaljuoraFieldDiff) => boolean): FieldCount[] {
  const counts = new Map<BaljuoraSyncField, number>();
  for (const item of items) for (const diff of item.diffs.filter(pick)) counts.set(diff.field, (counts.get(diff.field) ?? 0) + 1);
  return [...counts.entries()].map(([field, count]) => ({ field, count })).sort((first, second) => second.count - first.count);
}

// ─── 무엇을 맞출지(규칙) ────────────────────────────────────────────────────────

// 발주오라에서 바뀐 칸(가져올 변경 — 양쪽에서 바뀐 칸은 빼고 DB센터 값으로 보냄)
const pullable = (diff: BaljuoraFieldDiff) => canPullDiff(diff, false) && diff.direction !== "both";
// 처음부터 다른 상품 정보 칸(어느 쪽이 바꿨는지 모름)
const initialExtra = (diff: BaljuoraFieldDiff) => isExtraField(diff.field) && diff.direction === "initial";

// DB센터에서 지운 상품과 이어진 '발주오라에만 있음' 상품 id(상품코드가 같으면 deletedMatch로 숨기고, 다르면 숨기지도 가져오지도 않음)
async function deletedLinkedIds(onlyIds: Set<string>) {
  if (onlyIds.size === 0) return new Set<string>();
  const [links, activeRows] = await Promise.all([
    loadBaljuoraLinkRows(),
    getDb().select({ id: products.id }).from(products).where(isNull(products.deletedAt))
  ]);
  const active = new Set(activeRows.map((row) => row.id));
  return new Set(links.filter((link) => onlyIds.has(link.externalProductId) && !active.has(link.productId)).map((link) => link.externalProductId));
}

// 발주오라에만 있는 새 상품(가져올 것): 지운 상품과 같은 상품코드(→ 발주오라에서 숨김)·이름 같은 DB센터 신규 상품(→ 연결)·지운 상품과 이어진 것 제외
function importCandidates(only: BaljuoraOnlyItem[], deletedLinked: Set<string>) {
  return only.filter((snapshot) => snapshot.kind !== "bundle" && !snapshot.deletedMatch && !snapshot.sameNameProduct && !deletedLinked.has(snapshot.id));
}

function agreedName(agreement: CategoryAgreement, baljuoraId: string, doogoId: string) {
  const entry = agreement[baljuoraId];
  return entry && entry.doogoId === doogoId ? entry.name : undefined;
}

// 카테고리 트리를 발주오라 → DB센터로 맞출 때 하지 않을 것: 이름(DB센터에서 바꿈·처음부터 다름) · 만들기(DB센터에서 지운 칸)
function mirrorDecision(plan: Awaited<ReturnType<typeof loadCategoryMirrorForFullSync>>["plan"], existing: Set<string>, agreement: CategoryAgreement, options: FullSyncOptions) {
  const skipRenames = new Set<string>();
  const skipCreates = new Set<string>();
  let names = 0;
  for (const rename of plan.renames) {
    const side = categoryNameSide(rename.from, rename.to, agreedName(agreement, rename.baljuoraId, rename.doogoId));
    if (categoryNameGoes(side, options.initial) !== "pull") skipRenames.add(rename.baljuoraId);
    if (side === "initial" && options.initial === "keep") names += 1;
  }
  for (const create of plan.creates) {
    const entry = agreement[create.baljuoraId];
    if (entry && !existing.has(entry.doogoId)) skipCreates.add(create.baljuoraId);
  }
  return { skipRenames, skipCreates, names };
}

// 카테고리 트리를 DB센터 → 발주오라로 보낼 때 하지 않을 것: 이름(발주오라에서 바꿈·처음부터 다름) · 추가(발주오라에서 지운 칸)
async function pushTreeDecision(options: FullSyncOptions) {
  const [tree, agreement, cached] = await Promise.all([loadCategoryTreeOps(), readCategoryAgreement(), readSyncStore<Array<{ id: string }>>(STORE_CATEGORIES_KEY, [])]);
  const baljuoraIds = new Set((Array.isArray(cached) ? cached : []).map((category) => category.id));
  const skip = new Set<string>();
  let names = 0;
  let deletedInBaljuora = 0;
  for (const op of tree.ops) {
    if (op.type === "rename") {
      const side = categoryNameSide(op.to, op.from, agreedName(agreement, op.baljuoraId, op.doogoId));
      if (categoryNameGoes(side, options.initial) !== "push") skip.add(op.doogoId);
      if (side === "initial" && options.initial === "keep") names += 1;
    } else {
      const gone = Object.entries(agreement).some(([baljuoraId, entry]) => entry.doogoId === op.doogoId && !baljuoraIds.has(baljuoraId));
      if (gone) {
        skip.add(op.doogoId);
        deletedInBaljuora += 1;
      }
    }
  }
  const ops = withoutSkippedTreeOps(tree.ops, skip);
  return { ready: tree.ready, ops, skip: [...skip], names, deletedInBaljuora };
}

// 보낼 상품 칸: 상품 동기화와 같은 규칙(canPushDiff — 가격 등은 '발주오라에서 바뀜'만 빼고, 상품 정보 칸은 DB센터에서 바꾼 칸만)
// + 처음부터 다른 상품 정보 칸을 'DB센터 값으로' 골랐으면 그 칸(DB센터 값이 있을 때만). 배송 정책은 연결한 발주오라 정책이 있을 때만.
function pushWanted(diff: BaljuoraFieldDiff, options: FullSyncOptions, policyMap: Record<string, string>) {
  const wanted = canPushDiff(diff, false) || (options.initial === "doogo" && initialExtra(diff) && canPushDiff(diff, true));
  return wanted && (diff.field !== "shippingPolicy" || !diff.doogo || Boolean(policyMap[String(diff.doogo)]));
}

function pushFieldsOf(item: BaljuoraChangeItem, options: FullSyncOptions, policyMap: Record<string, string>) {
  return item.diffs.filter((diff) => pushWanted(diff, options, policyMap)).map((diff) => diff.field);
}

// ─── 미리보기 ─────────────────────────────────────────────────────────────────

/** 전체 동기화 버튼을 눌렀을 때 보여 줄 할 일(마지막 비교 기준 — 실제로는 발주오라를 새로 읽은 값으로 같은 규칙을 다시 적용) */
export async function previewFullSync(options?: Partial<FullSyncOptions> | null): Promise<FullSyncPreview> {
  const chosen = normalizeFullSyncOptions(options ?? null);
  const [selection, settings, mirror, agreement, align] = await Promise.all([
    productSelection(),
    getBaljuoraSettings(),
    loadCategoryMirrorForFullSync(),
    readCategoryAgreement(),
    getBaljuoraAlignState()
  ]);
  const { changes } = selection;
  const updateItems = changes.items.filter((item) => item.kind === "update");
  const incomingItems = updateItems.filter((item) => item.diffs.some(pullable));
  const deletedLinked = await deletedLinkedIds(new Set(changes.baljuoraOnly.map((snapshot) => snapshot.id)));
  const imports = importCandidates(changes.baljuoraOnly, deletedLinked);
  const decision = mirror.compared ? mirrorDecision(mirror.plan, mirror.existing, agreement, chosen) : { skipRenames: new Set<string>(), skipCreates: new Set<string>(), names: 0 };
  const mirrorRenames = mirror.plan.renames.filter((rename) => !decision.skipRenames.has(rename.baljuoraId));
  const mirrorCreates = mirror.plan.creates.filter((create) => !decision.skipCreates.has(create.baljuoraId));
  const pathOf = (baljuoraId: string, fallback: string) => mirror.baljuoraCategories.find((category) => category.id === baljuoraId)?.path ?? fallback;
  const pushTree = await pushTreeDecision(chosen);
  const policyMap = settings.shippingPolicyMap ?? {};
  const outgoingItems = updateItems.filter((item) => pushFieldsOf(item, chosen, policyMap).length > 0);
  const initialItems = updateItems.filter((item) => item.diffs.some(initialExtra));
  const initialCategories = mirror.compared ? mirror.plan.renames.filter((rename) => categoryNameSide(rename.from, rename.to, agreedName(agreement, rename.baljuoraId, rename.doogoId)) === "initial") : [];
  return {
    compared: changes.compared,
    lastCompareAt: changes.lastCompareAt,
    linkedCount: changes.linkedCount,
    salesMonths: settings.salesMonths,
    categoryReady: mirror.ready,
    incoming: {
      products: { count: incomingItems.length, fields: fieldCounts(incomingItems, pullable), samples: sampleOf(incomingItems) },
      imports: { count: imports.length, visible: imports.filter((snapshot) => snapshot.isVisible === true).length, samples: sampleOf(imports) },
      sameName: align.sameNameIds.length,
      categories: {
        creates: mirrorCreates.length,
        renames: mirrorRenames.length,
        moves: mirror.plan.moves.length,
        reorders: mirror.plan.reorders.length,
        samples: [...mirrorCreates.map((create) => pathOf(create.baljuoraId, create.name)), ...mirrorRenames.map((rename) => `${rename.from} → ${rename.to}`)].slice(0, 4)
      }
    },
    outgoing: {
      updates: { count: outgoingItems.length, conflicts: outgoingItems.filter((item) => item.diffs.some((diff) => diff.direction === "both")).length, fields: fieldCounts(outgoingItems, (diff) => pushWanted(diff, chosen, policyMap)), samples: sampleOf(outgoingItems) },
      creates: { count: selection.creates.length, samples: sampleOf(selection.creates) },
      hides: { count: selection.hides.length, samples: sampleOf(selection.hides) },
      categories: { count: pushTree.ops.length, samples: pushTree.ops.slice(0, 4).map((op) => (op.type === "add" ? op.name : `${op.from} → ${op.to}`)) },
      // 묶음상품(2026-11-30): 저장한 묶음 → 발주오라 묶음상품(새로 등록 · DB센터에서 바꾼 묶음)
      bundles: await bundlePreviewOf(selection.creates.map((item) => item.productId))
    },
    initial: {
      products: initialItems.length,
      fields: fieldCounts(initialItems, initialExtra),
      categories: initialCategories.length,
      samples: initialCategories.slice(0, 3).map((rename) => `${rename.from}(DB센터) · ${rename.to}(발주오라)`)
    },
    leftovers: {
      sameName: align.sameNameReview,
      newSupplier: selection.leftovers.newSupplier,
      shippingUnlinked: selection.leftovers.shippingUnlinked,
      deletedLinked: deletedLinked.size,
      categoryDeletedInDoogo: decision.skipCreates.size,
      categoryDeletedInBaljuora: pushTree.deletedInBaljuora
    }
  };
}

// ─── 시작 ─────────────────────────────────────────────────────────────────────

export async function startFullSync(options: Partial<FullSyncOptions> | null, createdBy: string | null) {
  const chosen = normalizeFullSyncOptions(options);
  await assertNothingRunning();
  const created = await createBaljuoraJob({ type: "compare", ops: "full" }, createdBy);
  const store = await readFull();
  store.run = { compareJobId: created.job.id, pushJobId: null, createdAt: nowIso(), createdBy, options: chosen, apply: emptyApply(), planned: null, leftovers: null, nothing: false, error: null };
  await writeFull(store);
  logLine("start", { job: created.job.id.slice(0, 8), options: chosen });
  return { job: created.job, code: created.code, consoleUrl: created.consoleUrl };
}

// ─── ② 발주오라 → DB센터 반영 ─────────────────────────────────────────────────

async function pendingFor(step: FullSyncApplyStep, run: FullRun): Promise<string[]> {
  if (step === "link") return (await getBaljuoraAlignState()).sameNameIds;
  if (step === "products") {
    const changes = await listBaljuoraChanges();
    return changes.items.filter((item) => item.kind === "update" && item.diffs.some(pullable)).map((item) => item.productId);
  }
  if (step === "initial") {
    if (run.options.initial !== "baljuora") return [];
    const changes = await listBaljuoraChanges();
    return changes.items.filter((item) => item.kind === "update" && item.diffs.some((diff) => initialExtra(diff) && canPullDiff(diff, true))).map((item) => item.productId);
  }
  if (step === "imports") {
    const changes = await listBaljuoraChanges();
    const deletedLinked = await deletedLinkedIds(new Set(changes.baljuoraOnly.map((snapshot) => snapshot.id)));
    return importCandidates(changes.baljuoraOnly, deletedLinked).map((snapshot) => snapshot.id);
  }
  return [];
}

function advance(apply: FullApply) {
  const index = STEP_ORDER.indexOf(apply.step);
  apply.step = STEP_ORDER[Math.min(index + 1, STEP_ORDER.length - 1)]!;
  apply.pending = null;
  apply.total = 0;
  apply.done = 0;
}

async function runChunk(run: FullRun, chunk: string[], by: string) {
  const apply = run.apply;
  if (apply.step === "link") {
    const result = await linkSameNameProducts(chunk);
    apply.totals.linked += result.linked;
    if (result.linked > 0) apply.changed = true;
    addSamples(apply, "linked", result.items.map((item) => item.name));
    for (const failure of result.failed) pushFailure(apply, { name: failure.name, error: failure.error });
    return;
  }
  if (apply.step === "products" || apply.step === "initial") {
    const result = apply.step === "products"
      ? await pullFromBaljuora({ productIds: chunk, onlyPulled: true, skipConflicts: true }, by)
      : await pullFromBaljuora({ productIds: chunk, onlyInitial: true, fields: [...BALJUORA_EXTRA_FIELDS] }, by);
    if (apply.step === "products") {
      apply.totals.productsUpdated += result.updated;
      apply.totals.productsUnchanged += result.unchanged;
    } else apply.totals.initialUpdated += result.updated;
    addSamples(apply, apply.step === "products" ? "products" : "initial", result.updatedNames);
    apply.totals.skippedFields += result.skipped.length;
    addSkips(apply, result.skipped);
    if (result.updated > 0) apply.changed = true;
    for (const failure of result.failed) pushFailure(apply, { name: failure.name, error: failure.error });
    return;
  }
  if (apply.step === "imports") {
    const result = await pullFromBaljuora({ baljuoraIds: chunk, visibility: run.options.importVisibility }, by);
    apply.totals.imported += result.created;
    addSamples(apply, "imports", result.createdNames);
    if (result.created > 0) apply.changed = true;
    for (const failure of result.failed) pushFailure(apply, { name: failure.name, error: failure.error });
  }
}

const CHUNK_OF: Partial<Record<FullSyncApplyStep, number>> = { link: LINK_CHUNK, products: PULL_CHUNK, initial: PULL_CHUNK, imports: IMPORT_CHUNK };

// 반영을 budgetMs만큼 합니다. "done" = 반영 끝, "more" = 남음(다시 부름), "busy" = 다른 요청이 반영하는 중,
// "cancelled" = 운영 홈·발주오라 창에서 취소(2026-12-05 — 묶음마다 보고 하던 묶음까지만 반영하고 멈춤, 반영한 것은 그대로).
async function applyFor(store: FullStore, budgetMs: number, by: string): Promise<"done" | "more" | "busy" | "cancelled"> {
  const run = store.run!;
  const apply = run.apply;
  // 단계는 advance()가 바꾸므로 읽을 때마다 새로 봅니다(타입 좁히기에 걸리지 않게 함수로).
  const finished = () => apply.step === "done";
  if (finished()) return "done";
  apply.touchedAt = nowIso();
  if (lockActive(apply)) {
    await writeFull(store);
    return "busy";
  }
  const started = Date.now();
  apply.lockUntil = new Date(started + budgetMs + LOCK_EXTRA_MS).toISOString();
  if (!apply.startedAt) {
    apply.startedAt = nowIso();
    logLine("apply-start", { job: run.compareJobId.slice(0, 8) });
  }
  await writeFull(store);
  let cancelled = false;
  try {
    while (!finished() && Date.now() - started < budgetMs) {
      if (await cancelMarkFor("full", run.compareJobId)) {
        cancelled = true;
        break;
      }
      if (apply.step === "categories") {
        // 카테고리 트리는 한 번에(칸은 많아야 수백 개): 발주오라에만 있는 칸 만들기 · 발주오라에서 바꾼 이름 · 자리 · 순서
        const agreement = await readCategoryAgreement();
        let names = 0;
        try {
          const result = await mirrorCategoryTreeForFullSync({
            by,
            decide: (plan, existing) => {
              const decision = mirrorDecision(plan, existing, agreement, run.options);
              names = decision.names;
              return decision;
            }
          });
          apply.categories = { created: result.created, renamed: result.renamed, moved: result.moved, reordered: result.reordered, names, deletedInDoogo: result.skippedCreates };
          apply.totals.categoriesCreated += result.created;
          apply.totals.categoriesRenamed += result.renamed;
          apply.totals.categoriesMoved += result.moved;
          apply.totals.categoriesReordered += result.reordered;
          if (result.created + result.renamed + result.moved + result.reordered > 0) apply.changed = true;
          for (const failure of result.failures) pushFailure(apply, { name: failure.name, error: failure.error });
        } catch (error) {
          pushFailure(apply, { name: "카테고리", error: error instanceof Error ? error.message : "카테고리를 맞추지 못했습니다." });
        }
        advance(apply);
        await writeFull(store);
        continue;
      }
      if (apply.pending === null) {
        apply.pending = await pendingFor(apply.step, run);
        apply.total = apply.pending.length;
        apply.done = 0;
      }
      if (apply.pending.length === 0) {
        advance(apply);
        continue;
      }
      const chunk = apply.pending.slice(0, CHUNK_OF[apply.step] ?? 25);
      try {
        await runChunk(run, chunk, by);
      } catch (error) {
        // 한 묶음이 통째로 실패해도 같은 회차에서 끝없이 되풀이하지 않게 그 묶음은 넘어갑니다.
        pushFailure(apply, { name: `${FULL_SYNC_APPLY_STEP_LABELS[apply.step]} ${chunk.length}개`, error: error instanceof Error ? error.message : "반영하지 못했습니다." });
      }
      apply.pending = apply.pending.slice(chunk.length);
      apply.done += chunk.length;
      await writeFull(store);
    }
  } finally {
    apply.lockUntil = null;
    // 반영을 마치고 놓은 때(2026-12-05): 운영 홈이 "발주오라 창이 N초째 이어 부르지 않음"을 알아 반영을 대신 이어 갑니다(idleMs).
    apply.touchedAt = nowIso();
    if (finished() && !apply.finishedAt) {
      apply.finishedAt = nowIso();
      if (apply.changed) await bumpCatalogRevision();
      logLine("apply-done", { job: run.compareJobId.slice(0, 8), totals: apply.totals });
    }
    // 취소 전까지 DB센터 값을 바꿨으면 공개 단가표도 새로 받게(바뀜 표시)
    if (cancelled) {
      if (apply.changed) await bumpCatalogRevision();
      logLine("apply-cancelled", { job: run.compareJobId.slice(0, 8), step: apply.step, totals: apply.totals });
    }
    await writeFull(store);
  }
  if (cancelled) return "cancelled";
  return finished() ? "done" : "more";
}

// ─── ③ DB센터 → 발주오라 보내기 작업 ───────────────────────────────────────────

async function continueFullPush(store: FullStore) {
  const run = store.run!;
  if (run.pushJobId) {
    const reissued = await reissueBaljuoraJobCode(run.pushJobId);
    return { nothing: false as const, job: reissued.job, code: reissued.code, consoleUrl: reissued.consoleUrl, planned: run.planned };
  }
  if (run.nothing) return { nothing: true as const, planned: run.planned };
  const [selection, settings, pushTree] = await Promise.all([productSelection(), getBaljuoraSettings(), pushTreeDecision(run.options)]);
  const policyMap = settings.shippingPolicyMap ?? {};
  const fieldsByProduct: Record<string, BaljuoraSyncField[]> = {};
  const updateItems = selection.changes.items.filter((item) => item.kind === "update");
  for (const item of updateItems) {
    const fields = pushFieldsOf(item, run.options, policyMap);
    if (fields.length > 0) fieldsByProduct[item.productId] = fields;
  }
  const productIds = [...Object.keys(fieldsByProduct), ...selection.creates.map((item) => item.productId)];
  const hideBaljuoraIds = selection.hides.map((snapshot) => snapshot.id);
  const deletedLinked = await deletedLinkedIds(new Set(selection.changes.baljuoraOnly.map((snapshot) => snapshot.id)));
  run.leftovers = {
    initial: run.options.initial === "keep" ? updateItems.filter((item) => item.diffs.some(initialExtra)).length : 0,
    categoryNames: Math.max(run.apply.categories?.names ?? 0, pushTree.names),
    categoryDeletedInDoogo: run.apply.categories?.deletedInDoogo ?? 0,
    categoryDeletedInBaljuora: pushTree.deletedInBaljuora,
    sameName: selection.leftovers.sameName,
    newSupplier: selection.leftovers.newSupplier,
    shippingUnlinked: selection.leftovers.shippingUnlinked,
    deletedLinked: deletedLinked.size,
    pullSkipped: run.apply.totals.skippedFields
  };
  const categoryTree = pushTree.ops.length > 0;
  const markNothing = async () => {
    run.nothing = true;
    run.planned = { updates: 0, creates: 0, hides: 0, categories: 0, bundles: 0 };
    run.error = null;
    await writeFull(store);
    return { nothing: true as const, planned: run.planned };
  };
  // 묶음상품(2026-11-30)도 함께 보내므로 보낼 상품이 없어도 보내기 계획을 만들어 봅니다(묶음도 없으면 400 → 보낼 것 없음).
  let created: Awaited<ReturnType<typeof createBaljuoraJob>>;
  try {
    created = await createBaljuoraJob({
      type: "push",
      productIds,
      fieldsByProduct,
      hideBaljuoraIds,
      categoryTree: categoryTree && productIds.length === 0 && hideBaljuoraIds.length === 0,
      skipCategoryTree: !categoryTree,
      skipTreeKeys: pushTree.skip,
      ops: "full",
      compareJobId: run.compareJobId,
      bundles: { auto: true }
    }, run.createdBy);
    run.pushJobId = created.job.id;
    run.planned = created.counts ? { updates: created.counts.updates, creates: created.counts.creates, hides: created.counts.hides, categories: created.counts.categories, bundles: created.counts.bundleCreates + created.counts.bundleUpdates } : null;
    run.error = null;
    await writeFull(store);
    logLine("push-planned", { job: created.job.id.slice(0, 8), planned: run.planned });
  } catch (error) {
    // 고른 상품이 모두 이미 같아 보낼 칸이 없으면(400) 보낼 것이 없는 회차로 끝냅니다.
    if (error instanceof DatabaseError && error.status === 400) return markNothing();
    run.error = error instanceof Error ? error.message.slice(0, 300) : "보내기 작업을 만들지 못했습니다.";
    await writeFull(store);
    throw error;
  }
  // 보내기 작업을 만드는 사이 취소했으면(운영 홈 취소와 책갈피 이어 가기가 겹침) 방금 만든 작업도 취소합니다.
  const cancelled = await cancelMarkFor("full", run.compareJobId);
  if (cancelled) {
    await cancelJobIfActive(created.job.id);
    throw cancelledError("full", cancelled);
  }
  return { nothing: false as const, job: created.job, code: created.code, consoleUrl: created.consoleUrl, planned: run.planned };
}

type AdvanceResult =
  | { kind: "wait"; busy: boolean; step: FullSyncApplyStep; done: number; total: number; totals: FullSyncApplyTotals }
  | { kind: "nothing"; planned: Counts | null }
  | { kind: "push"; job: Awaited<ReturnType<typeof createBaljuoraJob>>["job"]; code: string; consoleUrl: string; planned: Counts | null };

async function advanceFullSync(store: FullStore, budgetMs: number): Promise<AdvanceResult> {
  const run = store.run!;
  const by = run.createdBy || "전체 동기화";
  if (run.apply.step !== "done") {
    const state = await applyFor(store, budgetMs, by);
    if (state === "cancelled") throw cancelledError("full", (await cancelMarkFor("full", run.compareJobId)) ?? { from: "admin" });
    if (state !== "done") return { kind: "wait", busy: state === "busy", step: run.apply.step, done: run.apply.done, total: run.apply.total, totals: run.apply.totals };
  }
  // 반영은 끝났고 보내기 작업을 만들기 전에 취소했으면 보내지 않음
  await assertNotCancelled("full", run.compareJobId);
  const result = await continueFullPush(store);
  if (result.nothing) return { kind: "nothing", planned: result.planned };
  return { kind: "push", job: result.job, code: result.code, consoleUrl: result.consoleUrl, planned: result.planned };
}

function waitMessage(result: Extract<AdvanceResult, { kind: "wait" }>) {
  const label = FULL_SYNC_APPLY_STEP_LABELS[result.step];
  if (result.busy) return `DB센터에 발주오라 변경을 반영하는 중이에요(${label}).`;
  return result.total > 0 ? `DB센터에 발주오라 변경 반영 중 · ${label} ${result.done.toLocaleString("ko-KR")} / ${result.total.toLocaleString("ko-KR")}` : `DB센터에 발주오라 변경 반영 중 · ${label}`;
}

async function assertContinuable(store: FullStore, compareJob: { id: string; status: string; finishedAt: string | null }) {
  const run = store.run;
  if (!run || run.compareJobId !== compareJob.id) throw new DatabaseError("DATABASE_QUERY_FAILED", "운영 홈 전체 동기화의 마지막 회차가 아니에요. 운영 홈에서 전체 동기화를 다시 눌러 주세요.", 409);
  // 운영 홈·발주오라 창에서 취소한 회차면 반영·보내기로 이어 가지 않음(2026-12-05)
  await assertNotCancelled("full", run.compareJobId);
  if (compareJob.status !== "done") {
    throw new DatabaseError("DATABASE_QUERY_FAILED", compareJob.status === "cancelled" ? "취소한 전체 동기화예요. 이어서 하지 않았어요." : compareJob.status === "failed" ? "발주오라 값을 다 읽지 못해 맞추지 않았어요. 운영 홈에서 전체 동기화를 다시 눌러 주세요." : "발주오라 값을 아직 읽는 중이에요.", 409);
  }
  if (!run.apply.startedAt && (!compareJob.finishedAt || Date.now() - Date.parse(compareJob.finishedAt) > CONTINUE_WINDOW_MS)) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 값을 읽은 지 30분이 지나 맞추지 않았어요. 최신 값으로 맞추도록 운영 홈에서 전체 동기화를 다시 눌러 주세요.", 409);
  }
  return run;
}

/**
 * 책갈피(발주오라 창)가 비교를 마친 뒤 부릅니다. 전체 동기화면 발주오라 변경을 DB센터에 22초씩 반영하고(wait — 책갈피가 다시 부름),
 * 다 반영하면 같은 창에서 이어서 실행할 보내기 작업 코드를 줍니다. 상품 동기화는 예전처럼(runnerNextJob).
 */
export async function runnerNext(code: string) {
  const { row, plan } = await runnerJobByCode(code);
  if (!plan || plan.type !== "compare" || plan.ops !== "full") return runnerNextJob(code);
  const store = await readFull();
  await assertContinuable(store, row);
  const result = await advanceFullSync(store, FULL_APPLY_BUDGET_MS);
  if (result.kind === "wait") return { next: null, wait: true as const, step: result.step, stepLabel: FULL_SYNC_APPLY_STEP_LABELS[result.step], done: result.done, total: result.total, message: waitMessage(result) };
  if (result.kind === "nothing") return { next: null, planned: result.planned, message: "DB센터에 발주오라 변경을 반영했어요. 발주오라로 보낼 변경은 없어요." };
  return { next: { code: result.code, type: "push" as const, total: result.job.total ?? 0 }, planned: result.planned, message: null };
}

/**
 * 운영 홈 '이어서 맞추기': 책갈피가 이어 가지 못했을 때 반영을 이어 하고(끝날 때까지 화면이 되풀이), 끝나면 보내기 작업을 만들어 발주오라 창을 엽니다.
 * applyOnly(2026-12-05 관리자 요청 "다른 창을 보고 있어도 동기화가 계속"): 발주오라 창이 멈췄을 때(휴대폰에서 다른 탭·앱으로 가면 브라우저가 멈춤)
 * 운영 홈이 DB센터 반영만 저절로 이어 하고(40초씩), 다 반영하면 "applied" — 보내기 작업은 만들지 않습니다(발주오라 창이 돌아와 /next로 이어서
 * 받음 — 운영 홈이 코드를 새로 만들면 그 창이 가진 코드가 막혀서).
 */
export async function continueFullSyncFromAdmin(options: { applyOnly?: boolean } = {}) {
  const store = await readFull();
  const run = store.run;
  if (!run) throw new DatabaseError("DATABASE_QUERY_FAILED", "이어서 맞출 전체 동기화가 없어요. 전체 동기화를 눌러 주세요.", 409);
  const compareJob = await lightJob(run.compareJobId);
  if (!compareJob) throw new DatabaseError("DATABASE_QUERY_FAILED", "전체 동기화 작업을 찾지 못했어요. 전체 동기화를 다시 눌러 주세요.", 409);
  await assertContinuable(store, compareJob);
  if (options.applyOnly) {
    if (run.apply.step === "done") return { status: "applied" as const };
    const state = await applyFor(store, 40_000, run.createdBy || "전체 동기화");
    if (state === "cancelled") throw cancelledError("full", (await cancelMarkFor("full", run.compareJobId)) ?? { from: "admin" });
    if (state !== "done") return { status: "applying" as const, busy: state === "busy", step: run.apply.step, done: run.apply.done, total: run.apply.total };
    return { status: "applied" as const };
  }
  const result = await advanceFullSync(store, 40_000);
  if (result.kind === "wait") return { status: "applying" as const, busy: result.busy, step: result.step, done: result.done, total: result.total };
  if (result.kind === "nothing") return { status: "nothing" as const, planned: result.planned };
  return { status: "push" as const, job: result.job, code: result.code, consoleUrl: result.consoleUrl, planned: result.planned };
}

// ─── 상태(운영 홈) ─────────────────────────────────────────────────────────────

function fullPhase(run: FullRun | null, compareJob: JobView | null, pushJob: JobView | null, cancelMark: SyncCancelMark | null = null): FullSyncPhase {
  if (!run || !compareJob) return "idle";
  const base = fullBasePhase(run, compareJob, pushJob);
  if (base !== "done" && (cancelMark || compareJob.status === "cancelled" || pushJob?.status === "cancelled")) return "cancelled";
  return base;
}

function fullBasePhase(run: FullRun, compareJob: JobView, pushJob: JobView | null): FullSyncPhase {
  if (compareJob.status === "waiting") return "waiting";
  if (compareJob.status === "running") return "reading";
  if (compareJob.status !== "done") return "failed";
  if (run.apply.step !== "done") return "applying";
  if (run.nothing) return "done";
  if (!pushJob) return run.error ? "failed" : "linking";
  if (pushJob.status === "waiting" || pushJob.status === "running") return "sending";
  return pushJob.status === "done" ? "done" : "failed";
}

// 비교 작업(ops full)이 읽은 주문·매출처·매입처 요약 + 이번에 처음 들어온 주문·매출처(운영 홈 완료 요약·발주오라 창 결과 칸)
async function ordersOf(compareJob: JobView): Promise<FullSyncOrders | null> {
  const compare = (compareJob.summary ?? {}) as Record<string, unknown>;
  const sales = compare.sales && typeof compare.sales === "object" ? compare.sales as Record<string, unknown> : null;
  const suppliers = compare.suppliers && typeof compare.suppliers === "object" ? compare.suppliers as SupplierSyncResult : null;
  let orders: FullSyncOrders | null = null;
  if (sales) {
    let facts = { newBuyers: 0, newBuyerNames: [] as string[], newLines: 0, newOrders: 0 };
    try {
      facts = await orderSyncFacts(compareJob.startedAt ?? compareJob.createdAt);
    } catch {
      // 판매 표가 없으면(운영 배포 전) 새로 들어온 수는 0
    }
    orders = {
      start: compareJob.salesRange?.start ?? null,
      end: compareJob.salesRange?.end ?? null,
      lines: number(sales.lines),
      buyers: number(sales.buyers),
      complete: sales.complete === true,
      error: typeof sales.error === "string" ? sales.error : null,
      ...facts,
      suppliers: suppliers ? { read: number(suppliers.read), added: number(suppliers.added), names: Array.isArray(suppliers.names) ? suppliers.names.filter((name): name is string => typeof name === "string").slice(0, 30) : [], fromLines: number(suppliers.fromLines), error: typeof suppliers.error === "string" ? suppliers.error : null } : null
    };
  }
  return orders;
}

async function summaryFrom(run: FullRun, compareJob: JobView, pushJob: JobView | null): Promise<FullSyncSummary> {
  const compare = (compareJob.summary ?? {}) as Record<string, unknown>;
  const orders = await ordersOf(compareJob);
  const push = (pushJob?.summary ?? null) as Record<string, unknown> | null;
  const tree = push?.categoryTree && typeof push.categoryTree === "object" ? push.categoryTree as Record<string, unknown> : null;
  let failures = [...run.apply.failures];
  if (pushJob && push && number(push.failed) > 0) {
    const detail = await getBaljuoraJob(pushJob.id);
    failures = [...failures, ...(detail.items ?? []).filter((item) => !item.ok).slice(0, 6).map((item) => ({ name: item.name ?? item.productId, error: String(item.error ?? "실패") }))];
  }
  return {
    compareJobId: run.compareJobId,
    pushJobId: run.pushJobId,
    finishedAt: pushJob?.finishedAt ?? run.apply.finishedAt ?? compareJob.finishedAt ?? nowIso(),
    options: run.options,
    received: number(compare.received),
    orders,
    apply: { ...run.apply.totals, categories: run.apply.categories },
    planned: run.planned,
    result: push ? {
      succeeded: number(push.succeeded),
      failed: number(push.failed),
      created: number(push.created),
      updated: number(push.updated),
      hidden: number(push.hidden),
      categoryApplied: tree ? number(tree.applied) : 0,
      categorySkipped: tree ? number(tree.skipped) : 0,
      ...bundleResultOf(push)
    } : null,
    failures: failures.slice(0, 10),
    leftovers: run.leftovers,
    nothing: run.nothing,
    error: typeof push?.error === "string" ? push.error : null
  };
}

export async function getFullSyncStatus() {
  const store = await readFull();
  const run = store.run;
  const [compareJob, pushJob, mark] = await Promise.all([lightJob(run?.compareJobId), lightJob(run?.pushJobId), cancelMarkFor("full", run?.compareJobId)]);
  const phase = fullPhase(run, compareJob, pushJob, mark);
  if (run && compareJob && phase === "done" && store.last?.compareJobId !== run.compareJobId) {
    store.last = await summaryFrom(run, compareJob, pushJob);
    await writeFull(store);
    logLine("done", { job: run.compareJobId.slice(0, 8), result: store.last.result, nothing: store.last.nothing });
  }
  const apply = run?.apply ?? null;
  const touched = apply?.touchedAt ?? compareJob?.finishedAt ?? null;
  // 반영이 멈춤(책갈피 창을 닫았거나 예전 책갈피라 이어 부르지 않음) — 90초 넘게 아무도 반영을 부르지 않음 · 반영은 끝났는데 2분 넘게 보내기가 안 만들어짐
  const stalled = (phase === "applying" && !lockActive(apply) && Boolean(touched && Date.now() - Date.parse(touched) > 90_000))
    || (phase === "linking" && Boolean(apply?.finishedAt && Date.now() - Date.parse(apply.finishedAt) > 120_000));
  return {
    phase,
    compareJob,
    pushJob,
    options: run?.options ?? null,
    apply: apply ? {
      step: apply.step,
      stepLabel: FULL_SYNC_APPLY_STEP_LABELS[apply.step],
      done: apply.done,
      total: apply.total,
      totals: apply.totals,
      startedAt: apply.startedAt,
      finishedAt: apply.finishedAt,
      busy: lockActive(apply),
      // 반영을 아무도 부르지 않은 지 몇 ms(잠금 중이면 null, 아직 안 불렀으면 읽기가 끝난 때부터) — 운영 홈이 15초 넘으면 반영을 대신 이어 감
      idleMs: !lockActive(apply) && touched ? Math.max(0, Date.now() - Date.parse(touched)) : null
    } : null,
    planned: run?.planned ?? null,
    stalled,
    error: run?.error ?? null,
    // 취소한 회차(언제·어디서·어느 단계) — 반영 중에 취소했으면 apply.totals가 취소 전까지 DB센터에 반영한 것
    cancelled: phase === "cancelled" ? (mark ?? cancelledJobInfo([compareJob, pushJob])) : null,
    last: store.last
  };
}

// ─── 발주오라 창 결과 칸(2026-12-05 관리자 요청 "성공은 파란색, 실패는 빨간색 '실패', 성공 몇 건 실패 몇 건") ─────────

const count = (value: number) => value.toLocaleString("ko-KR");

// 저절로 바꾸지 않은 것(실패가 아니라 직접 고를 것) — 결과 칸 아래 회색 안내
function leftoverNote(left: FullSyncLeftovers | null): string | null {
  if (!left) return null;
  const deletedCategories = left.categoryDeletedInDoogo + left.categoryDeletedInBaljuora;
  const parts = [
    left.initial ? `처음부터 다른 칸이 있는 상품 ${count(left.initial)}개` : "",
    left.categoryNames ? `처음부터 다른 카테고리 이름 ${count(left.categoryNames)}개` : "",
    deletedCategories ? `한쪽에서 지운 카테고리 ${count(deletedCategories)}개` : "",
    left.sameName ? `이름 같은 상품 ${count(left.sameName)}개` : "",
    left.newSupplier ? `새 매입처 상품 ${count(left.newSupplier)}개` : "",
    left.shippingUnlinked ? `배송비 정책 연결이 필요한 상품 ${count(left.shippingUnlinked)}개` : "",
    left.deletedLinked ? `DB센터에서 지운 상품과 이어진 발주오라 상품 ${count(left.deletedLinked)}개` : ""
  ].filter(Boolean);
  return parts.length > 0 ? `저절로 바꾸지 않은 것(실패 아님): ${parts.join(" · ")} — DB센터 발주오라 동기화 화면에서 골라 맞춰요.` : null;
}

/**
 * 전체 동기화 한 회차의 결과(발주오라 창 패널): 발주오라 → DB센터(주문·매출처·매입처 · 이름 같은 상품 · 카테고리 · 바뀐 상품 · 새 상품) +
 * DB센터 → 발주오라(신규 등록 · 수정 · 지운 상품 숨기기 · 카테고리 · 묶음상품). 반영이 끝나 보낼 것이 없을 때(/next) 또는 보내기 작업의
 * 마지막 결과를 받은 뒤 부릅니다. 이 회차가 아니면 null.
 */
export async function fullSyncRunnerReport(compareJobId: string): Promise<SyncReport | null> {
  const run = (await readFull()).run;
  if (!run || run.compareJobId !== compareJobId) return null;
  const compareJob = await lightJob(run.compareJobId);
  if (!compareJob) return null;
  const compare = (compareJob.summary ?? {}) as Record<string, unknown>;
  const orders = await ordersOf(compareJob);
  const salesSummary = compare.sales && typeof compare.sales === "object" ? compare.sales as Record<string, unknown> : null;
  const dashboard = salesSummary?.dashboard && typeof salesSummary.dashboard === "object" ? salesSummary.dashboard as Record<string, unknown> : null;
  const ordersPart = orders ? ordersReportRows({ ...orders, dashboard: dashboard ? { read: number(dashboard.read), failed: number(dashboard.failed) } : null }) : { rows: [], failures: [] };
  const totals = run.apply.totals;
  const applyRows = applyReportRows({ received: number(compare.received) || null, ...totals, importVisibility: run.options.importVisibility, samples: run.apply.samples ?? null });
  const push = run.pushJobId ? await jobReportData(run.pushJobId) : null;
  const summary = push?.summary ?? null;
  const tree = summary?.categoryTree && typeof summary.categoryTree === "object" ? summary.categoryTree as Record<string, unknown> : null;
  const bundles = summary?.bundles && typeof summary.bundles === "object" ? summary.bundles as Record<string, unknown> : null;
  const pushRows = pushReportRows(run.nothing || !summary ? { nothing: true, succeeded: 0, failed: 0, created: 0, updated: 0, hidden: 0, categoryApplied: 0, categorySkipped: 0 } : {
    succeeded: number(summary.succeeded),
    failed: number(summary.failed),
    created: number(summary.created),
    updated: number(summary.updated),
    hidden: number(summary.hidden),
    categoryApplied: tree ? number(tree.applied) : 0,
    categorySkipped: tree ? number(tree.skipped) : 0,
    bundleCreated: bundles ? number(bundles.created) : 0,
    bundleUpdated: bundles ? number(bundles.updated) : 0,
    bundleFailed: bundles ? number(bundles.failed) : 0
  });
  const failures: SyncReportFailure[] = [...ordersPart.failures, ...run.apply.failures, ...(run.apply.skips ?? []), ...(push?.failures ?? [])];
  let failureTotal = ordersPart.failures.length + Math.max(totals.failed, run.apply.failures.length) + Math.max(totals.skippedFields, run.apply.skips?.length ?? 0) + (push?.failures.length ?? 0);
  const pushError = typeof summary?.error === "string" && summary.error ? summary.error : null;
  if (pushError) {
    pushRows.push({ tone: "fail", text: "발주오라로 보내기가 중간에 멈췄어요", count: 1 });
    failures.push({ name: "발주오라 보내기", error: pushError });
    failureTotal += 1;
  }
  return buildSyncReport({
    title: "전체 동기화 결과",
    groups: [
      { label: SYNC_REPORT_DOOGO_SIDE, rows: [...ordersPart.rows, ...applyRows] },
      { label: SYNC_REPORT_BALJUORA_SIDE, rows: pushRows }
    ],
    failures,
    failureTotal,
    note: leftoverNote(run.leftovers)
  });
}

function cancelledJobInfo(jobs: Array<JobView | null>): SyncCancelMark | null {
  const job = jobs.find((item) => item?.status === "cancelled");
  return job ? { id: job.id, at: job.finishedAt ?? nowIso(), by: null, from: "admin", phase: "unknown" } : null;
}

export type FullSyncStatus = Awaited<ReturnType<typeof getFullSyncStatus>>;

export const EMPTY_FULL_SYNC_STATUS: FullSyncStatus = { phase: "idle", compareJob: null, pushJob: null, options: null, apply: null, planned: null, stalled: false, error: null, cancelled: null, last: null };

// ─── 동기화 취소(2026-12-05 관리자 요청 "동기화 도중에 동기화 취소 버튼 · 발주오라 창 오른쪽 아래에서도 쉽게 동기화 취소") ─────────
// 전체 동기화는 읽기·보내기 = 작업 취소, DB센터에 반영하는 중·보내기 작업을 만들기 전 = 취소 표시(반영은 다음 묶음 전에 보고 멈춤 —
// 하던 묶음(길어야 1분)까지는 반영되고 되돌리지 않음). 주문·상품 동기화는 baljuora-ops-sync.ts.
export type FullCancelResult = OpsCancelResult & { applied?: FullSyncApplyTotals | null };

export async function cancelFullSync(by: string | null, from: "admin" | "runner" = "admin"): Promise<FullCancelResult> {
  const run = (await readFull()).run;
  if (!run) throw new DatabaseError("DATABASE_QUERY_FAILED", "취소할 전체 동기화가 없어요.", 409);
  const existing = await cancelMarkFor("full", run.compareJobId);
  const [compareJob, pushJob] = await Promise.all([lightJob(run.compareJobId), lightJob(run.pushJobId)]);
  const phase = fullPhase(run, compareJob, pushJob, existing);
  if (phase === "cancelled") return { kind: "full", cancelled: true, already: true, phase: existing?.phase ?? "cancelled", from: existing?.from ?? from, applied: run.apply.startedAt ? run.apply.totals : null };
  if (phase !== "waiting" && phase !== "reading" && phase !== "applying" && phase !== "linking" && phase !== "sending") {
    throw new DatabaseError("DATABASE_QUERY_FAILED", phase === "done" ? "이미 끝난 전체 동기화예요." : "진행 중인 전체 동기화가 없어요.", 409);
  }
  // 표시를 먼저 적고(반영·이어 가기가 멈추게) 작업을 취소 → 그사이 만든 보내기 작업이 있으면 그것도
  await writeCancelMark("full", { id: run.compareJobId, at: nowIso(), by, from, phase });
  await cancelJobIfActive(run.compareJobId);
  await cancelJobIfActive(run.pushJobId);
  const after = (await readFull()).run;
  if (after && after.compareJobId === run.compareJobId && after.pushJobId && after.pushJobId !== run.pushJobId) await cancelJobIfActive(after.pushJobId);
  logCancel({ kind: "full", job: run.compareJobId.slice(0, 8), phase, from, applyStep: phase === "applying" ? run.apply.step : null });
  return { kind: "full", cancelled: true, already: false, phase, from, applied: run.apply.startedAt ? run.apply.totals : null };
}

/** 운영 홈 '동기화 취소': 주문·상품·전체 동기화 중 고른 것을 멈춥니다. */
export async function cancelOpsSync(kind: SyncCancelKind, by: string | null): Promise<FullCancelResult> {
  if (kind === "orders") return cancelOrderSync(by, "admin");
  if (kind === "products") return cancelProductSync(by, "admin");
  return cancelFullSync(by, "admin");
}

// 작업 코드 → 그 작업이 속한 운영 홈 회차: 주문 = 판매 작업(ops orders) · 상품·전체 = 비교 작업(ops products·full) · 보내기 작업은 compareJobId 회차
function runnerCancelTarget(plan: Awaited<ReturnType<typeof runnerJobByCode>>["plan"], jobId: string): { kind: SyncCancelKind; runId: string } | null {
  if (!plan) return null;
  if (plan.type === "sales" && plan.ops === "orders") return { kind: "orders", runId: jobId };
  if (plan.type === "compare" && (plan.ops === "products" || plan.ops === "full")) return { kind: plan.ops, runId: jobId };
  if (plan.type === "push" && (plan.ops === "products" || plan.ops === "full") && plan.compareJobId) return { kind: plan.ops, runId: plan.compareJobId };
  return null;
}

/**
 * 발주오라 창 오른쪽 아래 '동기화 취소'(책갈피 1.21.0): 작업 코드로 그 작업을 멈춥니다. 운영 홈 회차의 작업이면 그 회차를 통째로(상품·전체
 * 동기화의 이어 가기·DB센터 반영·보내기까지) 취소하고, 발주오라 동기화 화면 등 다른 작업이면 그 작업만. 끝난 작업이면 cancelled false + 까닭.
 */
export async function cancelSyncFromRunner(code: string) {
  const { row, plan } = await runnerJobByCode(code);
  const target = runnerCancelTarget(plan, row.id);
  if (target) {
    const current = target.kind === "full" ? (await readFull()).run?.compareJobId ?? null : await currentOpsRunId(target.kind);
    if (current === target.runId) {
      try {
        const result = target.kind === "full" ? await cancelFullSync(null, "runner") : target.kind === "products" ? await cancelProductSync(null, "runner") : await cancelOrderSync(null, "runner");
        return { ...result, status: "cancelled" as string, message: null as string | null };
      } catch (error) {
        if (error instanceof DatabaseError && error.status === 409) return { kind: target.kind, cancelled: false, already: false, phase: "done", from: "runner" as const, status: row.status as string, message: error.message as string | null };
        throw error;
      }
    }
  }
  const cancelled = await cancelJobIfActive(row.id);
  if (cancelled) logCancel({ kind: null, job: row.id.slice(0, 8), type: row.type, from: "runner" });
  return {
    kind: null,
    cancelled,
    already: !cancelled && row.status === "cancelled",
    phase: cancelled ? row.status : "done",
    from: "runner" as const,
    status: (cancelled ? "cancelled" : row.status) as string,
    message: cancelled ? null : row.status === "cancelled" ? "이미 취소한 작업이에요." : "이미 끝난 작업이에요."
  };
}
