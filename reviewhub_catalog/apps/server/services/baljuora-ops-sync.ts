// 운영 홈 동기화 버튼 2개(2026-11-27 관리자 요청 "DB센터 동기화를 2가지로 — ① 주문 동기화: 실제로 주문이 뭐가 들어왔고, 매출처·매입처가
// 누가 추가됐고, 발주오라 통계·거래처 관리·정산 관리·주문 관리·주문 입력 쪽을 동기화 ② 상품 동기화: DB센터에서 신규 상품 추가·가격 변경·
// 삭제·품절·미노출·카테고리·배송 정책 등 상품 수정이 바뀌면 동기화 버튼으로 발주오라도 다 같이 바뀌게").
// 발주오라는 서버가 대신 로그인하지 않으므로(5장 안전 경계) 두 버튼 모두 작업 코드 + 발주오라 관리자 창 + 책갈피 한 번입니다.
//   주문 동기화 = 판매 작업(sales, ops "orders"): 매출처(셀러) → 발주오라 매입처(merchant/suppliers) → 주문 상품 줄 → 과세 여부를 읽어
//     DB센터 판매 줄·매출처를 맞추고, DB센터 공급사 관리에 없는 매입처를 새로 등록합니다(있는 공급사는 바꾸지 않음).
//     판매 현황(통계)·공급사 정산·세금계산서는 이 주문 줄로 계산되므로 함께 최신이 됩니다.
//   상품 동기화 = 비교(compare, ops "products") → 책갈피가 같은 창에서 이어서 보내기(push) 작업을 받아(/runner/:code/next) 실행:
//     DB센터에서 바꾼 칸(보낼 변경 전체와 같은 규칙) · 발주오라에 없는 공개 상품 신규 등록 · DB센터에서 지운 상품 → 발주오라 미노출·품절 ·
//     카테고리 트리 맞추기. 발주오라에서 바뀐 칸·발주오라에만 있는 상품·처음부터 다른 상품 정보 칸은 저절로 바꾸지 않고 수만 알려 줍니다.
//   전체 동기화(2026-11-30 관리자 요청 "왼쪽에 노란 '전체 동기화' 버튼 — DB센터 <> 발주오라가 양방향으로"): 주문 동기화 작업(then "products")을
//     만들고, 책갈피가 주문을 다 읽으면 같은 창에서 /runner/:code/next로 상품 동기화 비교 작업을 받아 이어서 읽고 → 보냅니다(책갈피 한 번).
//     이어 가지 못했으면(창을 닫음 등) 운영 홈 '이어서 상품 동기화'(/ops-sync/all/continue).
// 상태는 baljuora_sync_store `ops_sync` = { orders: { run, last }, products: { run, last }, all: { run, last } } — run = 지금(마지막으로 시작한) 회차의 작업 id,
// last = 마지막으로 끝난 회차 요약(버튼 밑 "마지막 동기화" 시각). 끝난 요약은 상태를 볼 때 작업 결과로 한 번 만들어 둡니다.
import { and, eq, inArray, lt } from "drizzle-orm";
import { BALJUORA_PULL_ONLY_FIELDS, BALJUORA_SYNC_FIELDS, canPushDiff, type BaljuoraFieldDiff, type BaljuoraSyncField } from "@repo/shared/baljuora-sync";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncJobs, baljuoraSyncStore } from "../db/schema";
import {
  createBaljuoraJob,
  getBaljuoraJob,
  getBaljuoraSettings,
  listBaljuoraChanges,
  loadCategoryTreeSummary,
  reissueBaljuoraJobCode,
  runnerJobByCode,
  type SupplierSyncResult
} from "./baljuora-sync";
import { getOfficialRecentOrders, recentOrderStatus, type RecentOrderStatus } from "./baljuora-sales";
import { buildBundlePushItems } from "./baljuora-bundles";
import { assertNotCancelled, cancelJobIfActive, cancelledError, cancelMarkFor, logCancel, readCancelMarks, writeCancelMark, type SyncCancelMark } from "./baljuora-sync-cancel";

const STORE_OPS = "ops_sync";
// 비교가 끝난 뒤 이 시간 안에만 책갈피가 이어서 보내기를 받을 수 있습니다(작업 코드 만료와 같은 30분).
const CONTINUE_WINDOW_MS = 30 * 60_000;

// bundles(2026-11-30): 옵션 묶음 관리에서 저장한 묶음 → 발주오라 묶음상품(새로 등록 · DB센터에서 바꾼 묶음 고치기)
// fields(2026-12-02 발주오라 동기화 화면 'DB센터 → 발주오라' + 고른 칸): 고른 칸만, 지금 다르면 DB센터 값으로 보냄(발주오라에서 바꾼 칸·처음부터
//   다른 칸도 — 관리자가 방향을 고른 것). 없으면(null) 운영 홈 상품 동기화처럼 '보낼 변경(전체)' 규칙. visibleSkip = 도매몰 노출은 맞추지 않을 상품.
export type ProductSyncOptions = { updates: boolean; creates: boolean; hides: boolean; categories: boolean; bundles: boolean; fields?: BaljuoraSyncField[] | null; visibleSkip?: string[] | null };
const DEFAULT_OPTIONS: ProductSyncOptions = { updates: true, creates: true, hides: true, categories: true, bundles: true };

type Sample = { id: string; name: string; code: string | null };
type Counts = { updates: number; creates: number; hides: number; categories: number; bundles?: number };
// 이번 동기화에서 저절로 바꾸지 않은 것(운영 홈 '확인할 것' → 발주오라 동기화 화면)
export type ProductSyncLeftovers = {
  // 발주오라에서 바뀐 칸이 있는 상품(DB센터 값으로 되돌리지도, DB센터로 가져오지도 않음)
  pull: number;
  // 처음부터 다른 상품 정보 칸(판매 상태·원산지 등)만 남은 상품 — 맞추기 카드에서 방향을 고름
  initial: number;
  // 발주오라에만 있는 상품(DB센터에서 지운 상품 제외)
  only: number;
  // 신규 등록에서 뺀 공개 상품: 발주오라에 이름이 같은 상품이 있음 · 발주오라에 같은 매입처 상품이 없음(새 매입처)
  sameName: number;
  newSupplier: number;
  // 배송비 정책만 다른데 그 DB센터 정책과 연결한 발주오라 정책이 없어 보내지 못하는 상품
  shippingUnlinked: number;
};

export type ProductSyncPreview = {
  compared: boolean;
  lastCompareAt: string | null;
  linkedCount: number;
  updates: { count: number; conflicts: number; fields: Array<{ field: BaljuoraSyncField; count: number }>; samples: Sample[] };
  creates: { count: number; samples: Sample[] };
  hides: { count: number; samples: Sample[] };
  categories: { count: number; samples: Array<{ name: string; type: string }>; notes: number };
  // 묶음상품(2026-11-30): read = 발주오라 묶음을 한 번이라도 읽었는지(안 읽었으면 이번 비교 때 읽고 정함)
  bundles: { count: number; creates: number; updates: number; samples: Sample[]; read: boolean; unregistered: number; manual: number };
  leftovers: ProductSyncLeftovers;
};

type OrdersRun = { jobId: string; createdAt: string; createdBy: string | null };
export type OrdersSummary = {
  jobId: string;
  finishedAt: string;
  start: string | null;
  end: string | null;
  lines: number;
  newLines: number;
  newOrders: number;
  buyers: number;
  newBuyers: number;
  newBuyerNames: string[];
  suppliers: SupplierSyncResult | null;
  complete: boolean;
  error: string | null;
};
type ProductsRun = {
  compareJobId: string;
  pushJobId: string | null;
  createdAt: string;
  createdBy: string | null;
  options: ProductSyncOptions;
  planned: Counts | null;
  leftovers: ProductSyncLeftovers | null;
  // 비교 뒤 보낼 것이 없었음(보내기 작업을 만들지 않음)
  nothing: boolean;
  error: string | null;
};
export type ProductsSummary = {
  compareJobId: string;
  pushJobId: string | null;
  finishedAt: string;
  received: number | null;
  planned: Counts | null;
  result: { succeeded: number; failed: number; created: number; updated: number; hidden: number; categoryApplied: number; categorySkipped: number; bundleCreated?: number; bundleUpdated?: number; bundleFailed?: number } | null;
  failures: Array<{ name: string; error: string }>;
  leftovers: ProductSyncLeftovers | null;
  nothing: boolean;
  error: string | null;
};
// 전체 동기화 회차: 주문 동기화 작업 → (주문을 다 읽으면) 상품 동기화 비교 작업. options = 상품 동기화에서 보낼 것.
type AllRun = { ordersJobId: string; compareJobId: string | null; createdAt: string; createdBy: string | null; options: ProductSyncOptions; error: string | null };
export type AllSummary = { ordersJobId: string; compareJobId: string | null; startedAt: string; finishedAt: string };
// idle = 전체 동기화 회차 없음 · orders = 주문 읽는 중(책갈피 기다림 포함) · linking = 주문은 끝나고 상품 동기화로 넘어가는 중 ·
// products = 상품 동기화(읽기 → 보내기) 중 · done = 둘 다 끝남 · failed = 어느 쪽이든 멈춤
export type AllSyncPhase = "idle" | "orders" | "linking" | "products" | "done" | "failed";
type OpsStore = { orders: { run: OrdersRun | null; last: OrdersSummary | null }; products: { run: ProductsRun | null; last: ProductsSummary | null }; all: { run: AllRun | null; last: AllSummary | null } };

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

function isMissingSyncTable(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => /no such table/i.test(text) && /baljuora_sync/i.test(text));
}

async function readOps(): Promise<OpsStore> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, STORE_OPS)).limit(1))[0];
  const parsed = parseJson<Partial<OpsStore> | null>(row?.value, null);
  return {
    orders: { run: parsed?.orders?.run ?? null, last: parsed?.orders?.last ?? null },
    products: { run: parsed?.products?.run ?? null, last: parsed?.products?.last ?? null },
    all: { run: parsed?.all?.run ?? null, last: parsed?.all?.last ?? null }
  };
}

async function writeOps(store: OpsStore) {
  const value = JSON.stringify(store);
  const updatedAt = nowIso();
  await getDb().insert(baljuoraSyncStore).values({ key: STORE_OPS, value, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
}

type JobView = Awaited<ReturnType<typeof getBaljuoraJob>>;

// 작업 하나를 가볍게(진행·요약만) 읽습니다. 없으면 null.
async function lightJob(id: string | null | undefined): Promise<JobView | null> {
  if (!id) return null;
  try {
    return await getBaljuoraJob(id, { light: true });
  } catch (error) {
    if (error instanceof DatabaseError && error.status === 404) return null;
    throw error;
  }
}

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number(value ?? 0) || 0);

function cleanOptions(input: Partial<ProductSyncOptions> | null | undefined): ProductSyncOptions {
  const chosen = {
    updates: input?.updates ?? DEFAULT_OPTIONS.updates,
    creates: input?.creates ?? DEFAULT_OPTIONS.creates,
    hides: input?.hides ?? DEFAULT_OPTIONS.hides,
    categories: input?.categories ?? DEFAULT_OPTIONS.categories
  };
  // 묶음상품을 말하지 않은 예전 화면·API는 다른 것을 하나라도 보낼 때만 묶음상품도 함께 보냅니다(모두 끈 요청은 예전처럼 '고른 것 없음').
  const bundles = typeof input?.bundles === "boolean" ? input.bundles : chosen.updates || chosen.creates || chosen.hides || chosen.categories;
  // 고른 칸(가져오기만 하는 인증은 뺌) — 하나도 없으면 바뀐 상품 칸은 보내지 않음
  const fields = Array.isArray(input?.fields)
    ? [...new Set(input.fields.filter((field) => BALJUORA_SYNC_FIELDS.includes(field) && !BALJUORA_PULL_ONLY_FIELDS.includes(field)))]
    : null;
  const visibleSkip = Array.isArray(input?.visibleSkip) ? [...new Set(input.visibleSkip.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 120))].slice(0, 5000) : null;
  return { ...chosen, updates: fields ? chosen.updates && fields.length > 0 : chosen.updates, bundles, ...(fields ? { fields } : {}), ...(visibleSkip?.length ? { visibleSkip } : {}) };
}

// 전체 동기화가 발주오라 변경을 DB센터에 반영하는 중인지(그동안은 진행 중인 작업이 없어도 다른 동기화를 시작하지 않음 — baljuora-full-sync.ts)
export const STORE_FULL_SYNC = "ops_full_sync";
// "applying" = 반영 중 · "finishing" = 취소했는데 하던 묶음(길어야 1분)을 마무리하는 중(2026-12-05 동기화 취소) · null = 아님
async function fullSyncApplying(): Promise<"applying" | "finishing" | null> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, STORE_FULL_SYNC)).limit(1))[0];
  const store = parseJson<{ run?: { compareJobId?: string; apply?: { lockUntil?: string | null } | null } | null } | null>(row?.value, null);
  const lockUntil = store?.run?.apply?.lockUntil;
  if (!lockUntil || Date.parse(lockUntil) <= Date.now()) return null;
  return (await cancelMarkFor("full", store?.run?.compareJobId)) ? "finishing" : "applying";
}

// 다른 발주오라 작업이 발주오라 창에서 돌고 있으면 새로 시작하지 않습니다(두 창이 함께 보내면 발주오라 요청 제한(429)에 더 자주 걸림).
export async function assertNothingRunning() {
  const db = getDb();
  const applying = await fullSyncApplying();
  if (applying) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", applying === "finishing"
      ? "취소한 전체 동기화가 DB센터에 반영하던 묶음을 마무리하는 중이에요. 1분쯤 뒤 다시 눌러 주세요."
      : "전체 동기화가 발주오라 변경을 DB센터에 반영하는 중이에요. 끝난 뒤 다시 눌러 주세요.", 409);
  }
  await db.update(baljuoraSyncJobs).set({ status: "expired", finishedAt: nowIso() })
    .where(and(inArray(baljuoraSyncJobs.status, ["waiting", "running"]), lt(baljuoraSyncJobs.expiresAt, nowIso())));
  const running = await db.select({ id: baljuoraSyncJobs.id, type: baljuoraSyncJobs.type }).from(baljuoraSyncJobs).where(eq(baljuoraSyncJobs.status, "running")).limit(1);
  if (running[0]) {
    const label = running[0].type === "push" ? "발주오라로 보내기" : running[0].type === "sales" ? "주문·매출처 읽기" : "발주오라 상품 읽기";
    throw new DatabaseError("DATABASE_QUERY_FAILED", `발주오라 창에서 다른 동기화(${label})가 진행 중이에요. 끝난 뒤 다시 눌러 주세요. 창을 닫았다면 진행 칸의 '취소'를 누르거나 30분 뒤 다시 시도해 주세요.`, 409);
  }
}

// ─── 상품 동기화: 무엇을 보낼지 ───────────────────────────────────────────────

function sampleOf(items: Array<{ productId?: string; id?: string; name: string; code: string | null }>, limit = 4): Sample[] {
  return items.slice(0, limit).map((item) => ({ id: item.productId ?? item.id ?? "", name: item.name, code: item.code }));
}

export async function productSelection() {
  const [changes, tree, settings] = await Promise.all([listBaljuoraChanges(), loadCategoryTreeSummary(), getBaljuoraSettings()]);
  const map = settings.shippingPolicyMap ?? {};
  // 보낼 변경(전체)과 같은 규칙: 가격 등은 '발주오라에서 바뀜'만 빼고, 상품 정보 칸은 DB센터에서 바꾼 칸만.
  // 배송비 정책은 그 DB센터 정책과 연결한 발주오라 정책이 있을 때만 보낼 수 있습니다.
  const sendable = (diff: BaljuoraFieldDiff) => canPushDiff(diff, false) && (diff.field !== "shippingPolicy" || !diff.doogo || Boolean(map[String(diff.doogo)]));
  const updateItems = changes.items.filter((item) => item.kind === "update");
  const updates = updateItems.filter((item) => item.diffs.some(sendable));
  const shippingUnlinked = updateItems.filter((item) => !item.diffs.some(sendable) && item.diffs.some((diff) => canPushDiff(diff, false))).length;
  const newVisible = changes.items.filter((item) => item.kind === "new" && item.isVisible);
  const creates = newVisible.filter((item) => !item.sameName && !item.newSupplier);
  // DB센터에서 지운 상품과 상품코드가 같은 '발주오라에만 있음' 상품 중 아직 발주오라에서 노출 중이거나 품절이 아닌 것
  const hides = changes.baljuoraOnly.filter((snapshot) => snapshot.deletedMatch && (snapshot.isVisible !== false || snapshot.isSoldOut !== true));
  const fieldCounts = new Map<BaljuoraSyncField, number>();
  for (const item of updates) for (const diff of item.diffs.filter(sendable)) fieldCounts.set(diff.field, (fieldCounts.get(diff.field) ?? 0) + 1);
  const leftovers: ProductSyncLeftovers = {
    pull: updateItems.filter((item) => item.diffs.some((diff) => diff.direction === "pull")).length,
    initial: updateItems.filter((item) => !item.diffs.some(sendable) && item.diffs.some((diff) => diff.direction === "initial")).length,
    only: changes.baljuoraOnly.filter((snapshot) => !snapshot.deletedMatch).length,
    sameName: newVisible.filter((item) => item.sameName).length,
    newSupplier: newVisible.filter((item) => !item.sameName && item.newSupplier).length,
    shippingUnlinked
  };
  return { changes, tree, updates, creates, hides, fieldCounts, leftovers };
}

// 묶음상품 미리보기: 마지막으로 읽은 발주오라 묶음 기준(같은 작업에서 새로 등록할 상품이 든 묶음도 셈)
export async function bundlePreviewOf(createIds: string[]): Promise<ProductSyncPreview["bundles"]> {
  try {
    const built = await buildBundlePushItems({ auto: true, pendingCreates: new Set(createIds) });
    return {
      count: built.items.length,
      creates: built.items.filter((item) => item.action === "create").length,
      updates: built.items.filter((item) => item.action === "update").length,
      samples: built.items.slice(0, 4).map((item) => ({ id: item.groupId, name: item.name, code: null })),
      read: built.ready,
      unregistered: built.leftovers.unregistered,
      manual: built.leftovers.manual + built.leftovers.overlap + built.leftovers.changedInBaljuora
    };
  } catch (error) {
    console.warn("[baljuora-ops-sync] bundle preview failed:", error instanceof Error ? error.message : String(error));
    return { count: 0, creates: 0, updates: 0, samples: [], read: false, unregistered: 0, manual: 0 };
  }
}

function previewOf(selection: Awaited<ReturnType<typeof productSelection>>, bundles: ProductSyncPreview["bundles"]): ProductSyncPreview {
  const { changes, tree, updates, creates, hides, fieldCounts, leftovers } = selection;
  return {
    compared: changes.compared,
    lastCompareAt: changes.lastCompareAt,
    linkedCount: changes.linkedCount,
    updates: {
      count: updates.length,
      conflicts: updates.filter((item) => item.diffs.some((diff) => diff.direction === "both")).length,
      fields: [...fieldCounts.entries()].map(([field, count]) => ({ field, count })).sort((first, second) => second.count - first.count),
      samples: sampleOf(updates)
    },
    creates: { count: creates.length, samples: sampleOf(creates) },
    hides: { count: hides.length, samples: sampleOf(hides) },
    categories: { count: tree.ops.length, samples: tree.ops.slice(0, 4).map((op) => ({ name: op.type === "add" ? op.name : `${op.from} → ${op.to}`, type: op.type })), notes: tree.notes.length },
    bundles,
    leftovers
  };
}

/** 상품 동기화 버튼을 눌렀을 때 보여 줄 '보낼 것' 미리보기(마지막 비교 기준 — 실제로는 발주오라 값을 새로 읽은 뒤 같은 규칙으로 다시 정함) */
export async function previewProductSync(): Promise<ProductSyncPreview> {
  const selection = await productSelection();
  return previewOf(selection, await bundlePreviewOf(selection.creates.map((item) => item.productId)));
}

// ─── 시작 ─────────────────────────────────────────────────────────────────────

export async function startOrderSync(createdBy: string | null) {
  await assertNothingRunning();
  const created = await createBaljuoraJob({ type: "sales", ops: "orders" }, createdBy);
  const store = await readOps();
  store.orders.run = { jobId: created.job.id, createdAt: nowIso(), createdBy };
  // 주문 동기화만 따로 누르면 전에 하던 전체 동기화 회차는 끝냅니다(그 회차의 주문 작업은 새 작업 때문에 취소됨).
  store.all.run = null;
  await writeOps(store);
  return { job: created.job, code: created.code, consoleUrl: created.consoleUrl };
}

function assertSomethingChosen(options: ProductSyncOptions) {
  if (!options.updates && !options.creates && !options.hides && !options.categories && !options.bundles) throw new DatabaseError("DATABASE_QUERY_FAILED", "보낼 것을 하나 이상 골라 주세요.", 400);
}

// chained = 전체 동기화가 주문 동기화 뒤에 이어서 시작(전체 동기화 회차를 그대로 둠)
export async function startProductSync(options: Partial<ProductSyncOptions> | null, createdBy: string | null, chained = false) {
  const chosen = cleanOptions(options);
  assertSomethingChosen(chosen);
  await assertNothingRunning();
  const created = await createBaljuoraJob({ type: "compare", ops: "products" }, createdBy);
  const store = await readOps();
  store.products.run = { compareJobId: created.job.id, pushJobId: null, createdAt: nowIso(), createdBy, options: chosen, planned: null, leftovers: null, nothing: false, error: null };
  if (!chained) store.all.run = null;
  await writeOps(store);
  return { job: created.job, code: created.code, consoleUrl: created.consoleUrl };
}

/** 운영 홈 '전체 동기화': 주문 동기화(발주오라 → DB센터)를 시작하고, 주문을 다 읽으면 같은 창에서 상품 동기화(DB센터 → 발주오라)로 이어 갑니다. */
export async function startAllSync(options: Partial<ProductSyncOptions> | null, createdBy: string | null) {
  const chosen = cleanOptions(options);
  assertSomethingChosen(chosen);
  await assertNothingRunning();
  const created = await createBaljuoraJob({ type: "sales", ops: "orders", then: "products" }, createdBy);
  const store = await readOps();
  const createdAt = nowIso();
  store.orders.run = { jobId: created.job.id, createdAt, createdBy };
  store.all.run = { ordersJobId: created.job.id, compareJobId: null, createdAt, createdBy, options: chosen, error: null };
  await writeOps(store);
  return { job: created.job, code: created.code, consoleUrl: created.consoleUrl };
}

// 전체 동기화: 주문 동기화가 끝난 뒤 상품 동기화 비교 작업을 만듭니다(책갈피 /next 또는 운영 홈 '이어서 상품 동기화').
// 이미 만들었고 아직 기다리는 중이면(응답을 못 받아 다시 물을 때) 새 작업 코드를 줍니다.
async function continueAllToProducts(ordersJobId: string) {
  const store = await readOps();
  const run = store.all.run;
  if (!run || run.ordersJobId !== ordersJobId) throw new DatabaseError("DATABASE_QUERY_FAILED", "운영 홈 전체 동기화의 마지막 회차가 아니에요. 운영 홈에서 전체 동기화를 다시 눌러 주세요.", 409);
  await assertNotCancelled("orders", ordersJobId);
  const ordersJob = await lightJob(ordersJobId);
  if (!ordersJob || ordersJob.status !== "done") {
    throw new DatabaseError("DATABASE_QUERY_FAILED", ordersJob && (ordersJob.status === "waiting" || ordersJob.status === "running") ? "주문 읽기가 아직 끝나지 않았어요." : "주문을 다 읽지 못해 상품 동기화로 이어 가지 않았어요. 운영 홈에서 전체 동기화를 다시 눌러 주세요.", 409);
  }
  if (!ordersJob.finishedAt || Date.now() - Date.parse(ordersJob.finishedAt) > CONTINUE_WINDOW_MS) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "주문 동기화가 끝난 지 30분이 지났어요. 운영 홈에서 상품 동기화를 눌러 주세요.", 409);
  }
  if (run.compareJobId) {
    const compareJob = await lightJob(run.compareJobId);
    if (compareJob?.status === "waiting") {
      const reissued = await reissueBaljuoraJobCode(compareJob.id);
      return { job: reissued.job, code: reissued.code, consoleUrl: reissued.consoleUrl };
    }
    throw new DatabaseError("DATABASE_QUERY_FAILED", "이미 상품 동기화로 이어 갔어요. 운영 홈에서 진행을 확인해 주세요.", 409);
  }
  try {
    const created = await startProductSync(run.options, run.createdBy, true);
    const after = await readOps();
    if (after.all.run && after.all.run.ordersJobId === ordersJobId) {
      after.all.run.compareJobId = created.job.id;
      after.all.run.error = null;
      await writeOps(after);
    }
    return created;
  } catch (error) {
    const after = await readOps();
    if (after.all.run && after.all.run.ordersJobId === ordersJobId) {
      after.all.run.error = error instanceof Error ? error.message.slice(0, 300) : "상품 동기화를 시작하지 못했습니다.";
      await writeOps(after);
    }
    throw error;
  }
}

/** 운영 홈 '이어서 상품 동기화': 전체 동기화의 주문 동기화는 끝났는데 책갈피가 상품 동기화로 이어 가지 못했을 때. */
export async function continueAllFromAdmin() {
  const store = await readOps();
  const run = store.all.run;
  if (!run) throw new DatabaseError("DATABASE_QUERY_FAILED", "이어서 할 전체 동기화가 없어요. 전체 동기화를 눌러 주세요.", 409);
  return continueAllToProducts(run.ordersJobId);
}

// 비교가 끝난 뒤: 새로 읽은 발주오라 값으로 보낼 것을 다시 정해 보내기 작업을 만듭니다. 이미 만들었으면(응답을 못 받아 다시 물을 때)
// 그 작업이 아직 기다리는 중이면 새 작업 코드를 줍니다(코드는 SHA-256만 저장해 다시 보여 줄 수 없음).
export async function continueProductSync(compareJobId: string) {
  const store = await readOps();
  const run = store.products.run;
  if (!run || run.compareJobId !== compareJobId) throw new DatabaseError("DATABASE_QUERY_FAILED", "운영 홈 상품 동기화의 마지막 회차가 아니에요. 운영 홈에서 상품 동기화를 다시 눌러 주세요.", 409);
  // 운영 홈·발주오라 창에서 취소한 회차면 보내기로 이어 가지 않음(2026-12-05)
  await assertNotCancelled("products", compareJobId);
  if (run.pushJobId) {
    const reissued = await reissueBaljuoraJobCode(run.pushJobId);
    return { nothing: false as const, job: reissued.job, code: reissued.code, consoleUrl: reissued.consoleUrl, planned: run.planned };
  }
  if (run.nothing) return { nothing: true as const, planned: run.planned };
  const selection = await productSelection();
  const options = run.options ?? DEFAULT_OPTIONS;
  // 고른 칸(발주오라 동기화 화면): 지금 다른 칸 중 고른 칸만, 처음부터 다른 칸·발주오라에서 바꾼 칸도 DB센터 값으로(canPushDiff mirror)
  const fieldsByProduct = options.fields ? chosenFieldsByProduct(selection.changes.items, options.fields, new Set(options.visibleSkip ?? []), (await getBaljuoraSettings()).shippingPolicyMap ?? {}) : null;
  const updateIds = !options.updates ? [] : fieldsByProduct ? Object.keys(fieldsByProduct) : selection.updates.map((item) => item.productId);
  const productIds = [...updateIds, ...(options.creates ? selection.creates.map((item) => item.productId) : [])];
  const hideBaljuoraIds = options.hides ? selection.hides.map((snapshot) => snapshot.id) : [];
  const categoryTree = options.categories && selection.tree.ops.length > 0;
  run.leftovers = selection.leftovers;
  const markNothing = async () => {
    run.nothing = true;
    run.planned = { updates: 0, creates: 0, hides: 0, categories: 0, bundles: 0 };
    run.error = null;
    store.products.run = run;
    await writeOps(store);
    return { nothing: true as const, planned: run.planned };
  };
  // 묶음상품을 함께 보내면(기본) 보낼 상품이 없어도 묶음이 있을 수 있어 보내기 계획을 만들어 봅니다(없으면 400 → 보낼 것 없음).
  const withBundles = options.bundles !== false;
  if (productIds.length === 0 && hideBaljuoraIds.length === 0 && !categoryTree && !withBundles) return markNothing();
  let created: Awaited<ReturnType<typeof createBaljuoraJob>>;
  try {
    created = await createBaljuoraJob({
      type: "push",
      productIds,
      ...(fieldsByProduct ? { fieldsByProduct } : {}),
      hideBaljuoraIds,
      categoryTree: categoryTree && productIds.length === 0 && hideBaljuoraIds.length === 0,
      skipCategoryTree: !options.categories,
      ops: "products",
      compareJobId,
      bundles: withBundles ? { auto: true } : null
    }, run.createdBy);
    run.pushJobId = created.job.id;
    run.planned = created.counts ? { updates: created.counts.updates, creates: created.counts.creates, hides: created.counts.hides, categories: created.counts.categories, bundles: created.counts.bundleCreates + created.counts.bundleUpdates } : null;
    run.error = null;
    store.products.run = run;
    await writeOps(store);
  } catch (error) {
    // 고른 상품이 모두 이미 같아 보낼 칸이 없으면(400) 보낼 것이 없는 회차로 끝냅니다.
    if (error instanceof DatabaseError && error.status === 400) return markNothing();
    run.error = error instanceof Error ? error.message.slice(0, 300) : "보내기 작업을 만들지 못했습니다.";
    store.products.run = run;
    await writeOps(store);
    throw error;
  }
  // 보내기 작업을 만드는 사이 취소했으면(운영 홈 취소와 책갈피 이어 가기가 겹침) 방금 만든 작업도 취소합니다.
  const cancelled = await cancelMarkFor("products", compareJobId);
  if (cancelled) {
    await cancelJobIfActive(created.job.id);
    throw cancelledError("products", cancelled);
  }
  return { nothing: false as const, job: created.job, code: created.code, consoleUrl: created.consoleUrl, planned: run.planned };
}

/**
 * 고른 칸으로 보낼 것(발주오라 동기화 화면 'DB센터 → 발주오라', 2026-12-02): 연결된 상품마다 지금 다른 칸 중 고른 칸만.
 * 상품 정보 칸은 DB센터에 값이 있을 때만(canPushDiff mirror — 빈 값으로 발주오라 값을 지우지 않음), 배송비 정책은 연결한 발주오라 정책이 있을 때만,
 * 도매몰 노출은 빼 둔 상품이면 뺍니다. 고른 칸이 하나도 다르지 않은 상품은 넣지 않습니다.
 */
export function chosenFieldsByProduct(
  items: Array<{ productId: string; kind: "new" | "update"; diffs: BaljuoraFieldDiff[] }>,
  fields: BaljuoraSyncField[],
  visibleSkip: Set<string>,
  shippingPolicyMap: Record<string, string>
) {
  const wanted = new Set(fields);
  const result: Record<string, BaljuoraSyncField[]> = {};
  for (const item of items) {
    if (item.kind !== "update") continue;
    const list = [...new Set(item.diffs
      .filter((diff) => wanted.has(diff.field) && canPushDiff(diff, true))
      .filter((diff) => diff.field !== "shippingPolicy" || !diff.doogo || Boolean(shippingPolicyMap[String(diff.doogo)]))
      .filter((diff) => diff.field !== "visible" || !visibleSkip.has(item.productId))
      .map((diff) => diff.field))];
    if (list.length > 0) result[item.productId] = list;
  }
  return result;
}

/** 책갈피(발주오라 창)가 상품 동기화 비교를 마친 뒤 부릅니다: 같은 창에서 이어서 실행할 보내기 작업 코드를 줍니다. */
export async function runnerNextJob(code: string) {
  const { row, plan } = await runnerJobByCode(code);
  // 전체 동기화: 주문 동기화를 마친 책갈피가 같은 창에서 이어서 실행할 상품 동기화(비교) 작업 코드를 받습니다.
  if (plan && plan.type === "sales" && plan.ops === "orders" && plan.then === "products") {
    if (row.status !== "done") throw new DatabaseError("DATABASE_QUERY_FAILED", row.status === "cancelled" ? "취소한 동기화예요. 이어서 하지 않았어요." : row.status === "failed" ? "주문을 다 읽지 못해 상품 동기화로 이어 가지 않았어요. 운영 홈에서 전체 동기화를 다시 눌러 주세요." : "주문 읽기가 아직 끝나지 않았어요.", 409);
    const created = await continueAllToProducts(row.id);
    return { next: { code: created.code, type: "compare" as const, total: 0 }, planned: null, message: null };
  }
  if (!plan || plan.type !== "compare" || plan.ops !== "products") throw new DatabaseError("DATABASE_QUERY_FAILED", "이어서 할 작업이 없는 작업 코드예요.", 400);
  if (row.status !== "done") throw new DatabaseError("DATABASE_QUERY_FAILED", row.status === "cancelled" ? "취소한 상품 동기화예요. 이어서 보내지 않았어요." : row.status === "failed" ? "발주오라 상품을 다 읽지 못해 보내지 않았어요. 운영 홈에서 상품 동기화를 다시 눌러 주세요." : "발주오라 상품 읽기가 아직 끝나지 않았어요.", 409);
  if (!row.finishedAt || Date.now() - Date.parse(row.finishedAt) > CONTINUE_WINDOW_MS) throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 상품을 읽은 지 30분이 지나 이어서 보내지 않았어요. 운영 홈에서 상품 동기화를 다시 눌러 주세요.", 409);
  const result = await continueProductSync(row.id);
  if (result.nothing) return { next: null, planned: result.planned, message: "보낼 변경이 없어요. DB센터 상품과 발주오라 상품이 같습니다." };
  return { next: { code: result.code, type: "push" as const, total: result.job.total ?? 0 }, planned: result.planned, message: null };
}

// ─── 상태(운영 홈이 버튼 밑 마지막 동기화·진행 칸을 그림) ─────────────────────────

function ordersSummaryFrom(job: JobView): OrdersSummary {
  const summary = (job.summary ?? {}) as Record<string, unknown>;
  const suppliers = summary.suppliers && typeof summary.suppliers === "object" ? summary.suppliers as SupplierSyncResult : null;
  return {
    jobId: job.id,
    finishedAt: job.finishedAt ?? nowIso(),
    start: typeof summary.start === "string" ? summary.start : job.salesRange?.start ?? null,
    end: typeof summary.end === "string" ? summary.end : job.salesRange?.end ?? null,
    lines: number(summary.lines),
    newLines: number(summary.newLines),
    newOrders: number(summary.newOrders),
    buyers: number(summary.buyers),
    newBuyers: number(summary.newBuyers),
    newBuyerNames: Array.isArray(summary.newBuyerNames) ? summary.newBuyerNames.filter((name): name is string => typeof name === "string").slice(0, 8) : [],
    suppliers: suppliers ? { read: number(suppliers.read), added: number(suppliers.added), names: Array.isArray(suppliers.names) ? suppliers.names.filter((name): name is string => typeof name === "string").slice(0, 30) : [], fromLines: number(suppliers.fromLines), error: typeof suppliers.error === "string" ? suppliers.error : null } : null,
    complete: summary.complete === true,
    error: typeof summary.error === "string" ? summary.error : null
  };
}

// 보내기 작업 요약의 묶음상품(1.16.0): 새로 등록 · 고침 · 실패
export function bundleResultOf(push: Record<string, unknown> | null) {
  const bundles = push?.bundles && typeof push.bundles === "object" ? push.bundles as Record<string, unknown> : null;
  return bundles ? { bundleCreated: number(bundles.created), bundleUpdated: number(bundles.updated), bundleFailed: number(bundles.failed) } : {};
}

async function productsSummaryFrom(run: ProductsRun, compareJob: JobView | null, pushJob: JobView | null): Promise<ProductsSummary> {
  const compare = (compareJob?.summary ?? {}) as Record<string, unknown>;
  const push = (pushJob?.summary ?? null) as Record<string, unknown> | null;
  const tree = push?.categoryTree && typeof push.categoryTree === "object" ? push.categoryTree as Record<string, unknown> : null;
  let failures: ProductsSummary["failures"] = [];
  if (pushJob && push && number(push.failed) > 0) {
    // 실패한 상품 몇 개만(이름·까닭) — 끝난 작업을 한 번 자세히 읽습니다.
    const detail = await getBaljuoraJob(pushJob.id);
    failures = (detail.items ?? []).filter((item) => !item.ok).slice(0, 6).map((item) => ({ name: item.name ?? item.productId, error: String(item.error ?? "실패") }));
  }
  return {
    compareJobId: run.compareJobId,
    pushJobId: run.pushJobId,
    finishedAt: pushJob?.finishedAt ?? compareJob?.finishedAt ?? nowIso(),
    received: compareJob ? number(compare.received) : null,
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
    failures,
    leftovers: run.leftovers,
    nothing: run.nothing,
    error: typeof push?.error === "string" ? push.error : null
  };
}

// cancelled(2026-12-05) = 운영 홈·발주오라 창에서 '동기화 취소'(취소 표시 또는 작업이 취소됨). 다 끝난 뒤에 누른 취소는 done 그대로.
export type ProductSyncPhase = "idle" | "waiting" | "reading" | "linking" | "sending" | "done" | "failed" | "cancelled";

function productBasePhase(run: ProductsRun, compareJob: JobView, pushJob: JobView | null): ProductSyncPhase {
  if (compareJob.status === "waiting") return "waiting";
  if (compareJob.status === "running") return "reading";
  if (compareJob.status !== "done") return "failed";
  if (run.nothing) return "done";
  if (!pushJob) return run.error ? "failed" : "linking";
  if (pushJob.status === "waiting" || pushJob.status === "running") return "sending";
  return pushJob.status === "done" ? "done" : "failed";
}

function productPhase(run: ProductsRun | null, compareJob: JobView | null, pushJob: JobView | null, cancelMark: SyncCancelMark | null): ProductSyncPhase {
  if (!run || !compareJob) return "idle";
  const base = productBasePhase(run, compareJob, pushJob);
  if (base !== "done" && (cancelMark || compareJob.status === "cancelled" || pushJob?.status === "cancelled")) return "cancelled";
  return base;
}

// 취소 표시가 없는데 작업이 취소된 경우(예전 '작업 취소' 단추·발주오라 동기화 화면)도 화면에는 같은 '취소함'으로 보입니다.
function cancelInfo(mark: SyncCancelMark | null, jobs: Array<JobView | null>): SyncCancelMark | null {
  if (mark) return mark;
  const job = jobs.find((item) => item?.status === "cancelled");
  return job ? { id: job.id, at: job.finishedAt ?? nowIso(), by: null, from: "admin", phase: "unknown" } : null;
}

export async function getOpsSyncStatus() {
  try {
    const store = await readOps();
    let changed = false;
    const marks = await readCancelMarks();
    const ordersJob = await lightJob(store.orders.run?.jobId);
    if (ordersJob && ordersJob.status === "done" && store.orders.last?.jobId !== ordersJob.id) {
      store.orders.last = ordersSummaryFrom(ordersJob);
      changed = true;
    }
    const run = store.products.run;
    const [compareJob, pushJob] = await Promise.all([lightJob(run?.compareJobId), lightJob(run?.pushJobId)]);
    const productsMark = run && marks.products?.id === run.compareJobId ? marks.products : null;
    const phase = productPhase(run, compareJob, pushJob, productsMark);
    if (run && phase === "done" && store.products.last?.compareJobId !== run.compareJobId) {
      store.products.last = await productsSummaryFrom(run, compareJob, pushJob);
      changed = true;
    }
    // 전체 동기화(주문 → 상품) 단계
    const allRun = store.all.run;
    let allPhase: AllSyncPhase = "idle";
    let allStalled = false;
    let allExpired = false;
    if (allRun) {
      const allOrders = ordersJob && ordersJob.id === allRun.ordersJobId ? ordersJob : await lightJob(allRun.ordersJobId);
      if (!allOrders) allPhase = "idle";
      else if (allOrders.status === "waiting" || allOrders.status === "running") allPhase = "orders";
      else if (allOrders.status !== "done") allPhase = "failed";
      else if (!allRun.compareJobId) {
        const since = allOrders.finishedAt ? Date.now() - Date.parse(allOrders.finishedAt) : 0;
        allExpired = since > CONTINUE_WINDOW_MS;
        allStalled = since > 120_000;
        allPhase = allRun.error || allExpired ? "failed" : "linking";
      } else if (run && run.compareJobId === allRun.compareJobId) {
        allPhase = phase === "done" ? "done" : phase === "failed" || phase === "cancelled" ? "failed" : phase === "idle" ? "idle" : "products";
      }
      if (allPhase === "done" && store.all.last?.ordersJobId !== allRun.ordersJobId) {
        store.all.last = { ordersJobId: allRun.ordersJobId, compareJobId: allRun.compareJobId, startedAt: allRun.createdAt, finishedAt: store.products.last?.finishedAt ?? nowIso() };
        changed = true;
      }
    }
    if (changed) await writeOps(store);
    let recent: RecentOrderStatus | null = null;
    try {
      recent = await recentOrderStatus();
    } catch {
      recent = null;
    }
    // 발주오라 대시보드 '최근 7일간 주문 현황'(주문 동기화 때 책갈피 1.11.0이 읽은 숫자 그대로, 없으면 null)
    const official = await getOfficialRecentOrders();
    return {
      ready: true,
      // cancelled(2026-12-05): 운영 홈·발주오라 창에서 취소한 회차(언제·어디서·어느 단계) — 화면이 '취소했어요' 한 줄을 보여 줌
      orders: { job: ordersJob, last: store.orders.last, recent, official, cancelled: ordersJob?.status === "cancelled" ? cancelInfo(marks.orders?.id === ordersJob.id ? marks.orders : null, [ordersJob]) : null },
      products: {
        phase,
        compareJob,
        pushJob,
        options: run?.options ?? null,
        planned: run?.planned ?? null,
        // 비교가 끝났는데 보내기 작업이 2분 넘게 안 만들어졌으면(책갈피 창을 닫았거나 이어 가기가 실패) 운영 홈에서 '이어서 보내기'
        stalled: phase === "linking" && Boolean(compareJob?.finishedAt && Date.now() - Date.parse(compareJob.finishedAt) > 120_000),
        error: run?.error ?? null,
        cancelled: phase === "cancelled" ? cancelInfo(productsMark, [compareJob, pushJob]) : null,
        last: store.products.last
      },
      all: {
        phase: allPhase,
        // 주문은 끝났는데 2분 넘게 상품 동기화로 넘어가지 않음(운영 홈 '이어서 상품 동기화') · 30분이 지나 이어 갈 수 없음
        stalled: allPhase === "linking" && allStalled,
        expired: allExpired,
        error: allRun?.error ?? null,
        options: allRun?.options ?? null,
        last: store.all.last
      }
    };
  } catch (error) {
    if (isMissingSyncTable(error)) {
      return { ready: false, orders: { job: null, last: null, recent: null, official: null, cancelled: null }, products: { phase: "idle" as ProductSyncPhase, compareJob: null, pushJob: null, options: null, planned: null, stalled: false, error: null, cancelled: null, last: null }, all: { phase: "idle" as AllSyncPhase, stalled: false, expired: false, error: null, options: null, last: null } };
    }
    throw error;
  }
}

/** 운영 홈 '이어서 보내기': 비교는 끝났는데 책갈피가 보내기로 이어 가지 못했을 때 보내기 작업을 만들어 발주오라 창을 다시 엽니다. */
export async function continueProductSyncFromAdmin() {
  const store = await readOps();
  const run = store.products.run;
  if (!run) throw new DatabaseError("DATABASE_QUERY_FAILED", "이어서 보낼 상품 동기화가 없어요. 상품 동기화를 눌러 주세요.", 409);
  const compareJob = await lightJob(run.compareJobId);
  if (!compareJob || compareJob.status !== "done") throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 상품 읽기가 끝나지 않아 보낼 수 없어요. 상품 동기화를 다시 눌러 주세요.", 409);
  if (!compareJob.finishedAt || Date.now() - Date.parse(compareJob.finishedAt) > CONTINUE_WINDOW_MS) throw new DatabaseError("DATABASE_QUERY_FAILED", "발주오라 상품을 읽은 지 30분이 지났어요. 최신 값으로 보내도록 상품 동기화를 다시 눌러 주세요.", 409);
  const result = await continueProductSync(run.compareJobId);
  if (result.nothing) return { nothing: true as const, planned: result.planned };
  return { nothing: false as const, job: result.job, code: result.code, consoleUrl: result.consoleUrl, planned: result.planned };
}

// ─── 동기화 취소(2026-12-05 관리자 요청 "동기화 도중에 동기화 취소 버튼 · 발주오라 창 오른쪽 아래에서도 쉽게 동기화 취소") ─────────
// 어느 단계에서 눌러도 멈춥니다: 기다림·읽기·보내기 = 그 작업을 취소(발주오라 창은 다음 요청에서 멈춤) · 보내기 작업을 만들기 전(이어 가기) =
// 취소 표시로 이어 가기를 막음(baljuora-sync-cancel.ts). 이미 끝났으면 409, 이미 취소했으면 already.
export type OpsCancelResult = { kind: "orders" | "products" | "full"; cancelled: boolean; already: boolean; phase: string; from: "admin" | "runner" };

/** 발주오라 창(작업 코드)이 지금 회차의 작업인지 알 때: 주문 = 판매 작업 id, 상품 = 비교 작업 id. */
export async function currentOpsRunId(kind: "orders" | "products") {
  const store = await readOps();
  return kind === "orders" ? store.orders.run?.jobId ?? null : store.products.run?.compareJobId ?? null;
}

export async function cancelOrderSync(by: string | null, from: "admin" | "runner" = "admin"): Promise<OpsCancelResult> {
  const jobId = (await readOps()).orders.run?.jobId;
  const job = await lightJob(jobId);
  if (!jobId || !job) throw new DatabaseError("DATABASE_QUERY_FAILED", "취소할 주문 동기화가 없어요.", 409);
  if (job.status === "cancelled") {
    const mark = await cancelMarkFor("orders", jobId);
    return { kind: "orders", cancelled: true, already: true, phase: mark?.phase ?? "cancelled", from: mark?.from ?? from };
  }
  if (job.status !== "waiting" && job.status !== "running") throw new DatabaseError("DATABASE_QUERY_FAILED", job.status === "done" ? "이미 끝난 주문 동기화예요." : "진행 중인 주문 동기화가 없어요.", 409);
  const phase = job.status === "waiting" ? "waiting" : "reading";
  await writeCancelMark("orders", { id: jobId, at: nowIso(), by, from, phase });
  await cancelJobIfActive(jobId);
  logCancel({ kind: "orders", job: jobId.slice(0, 8), phase, from });
  return { kind: "orders", cancelled: true, already: false, phase, from };
}

export async function cancelProductSync(by: string | null, from: "admin" | "runner" = "admin"): Promise<OpsCancelResult> {
  const run = (await readOps()).products.run;
  if (!run) throw new DatabaseError("DATABASE_QUERY_FAILED", "취소할 상품 동기화가 없어요.", 409);
  const existing = await cancelMarkFor("products", run.compareJobId);
  const [compareJob, pushJob] = await Promise.all([lightJob(run.compareJobId), lightJob(run.pushJobId)]);
  const phase = productPhase(run, compareJob, pushJob, existing);
  if (phase === "cancelled") return { kind: "products", cancelled: true, already: true, phase: existing?.phase ?? "cancelled", from: existing?.from ?? from };
  if (phase !== "waiting" && phase !== "reading" && phase !== "linking" && phase !== "sending") {
    throw new DatabaseError("DATABASE_QUERY_FAILED", phase === "done" ? "이미 끝난 상품 동기화예요." : "진행 중인 상품 동기화가 없어요.", 409);
  }
  // 표시를 먼저 적고(이어 가기가 보내기 작업을 더 만들지 않게) 작업을 취소 → 그사이 만든 보내기 작업이 있으면 그것도
  await writeCancelMark("products", { id: run.compareJobId, at: nowIso(), by, from, phase });
  await cancelJobIfActive(run.compareJobId);
  await cancelJobIfActive(run.pushJobId);
  const after = (await readOps()).products.run;
  if (after && after.compareJobId === run.compareJobId && after.pushJobId && after.pushJobId !== run.pushJobId) await cancelJobIfActive(after.pushJobId);
  logCancel({ kind: "products", job: run.compareJobId.slice(0, 8), phase, from });
  return { kind: "products", cancelled: true, already: false, phase, from };
}
