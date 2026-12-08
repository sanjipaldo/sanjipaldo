// 영구 삭제한 공급사 목록(2026-12-08 관리자 요청 "브로식당 공급사 전체 다 영구 삭제 + 정산서 부분도 브로식당 꺼는 전체 삭제").
// 발주오라 주문 줄(baljuora_sales_lines)은 발주오라 숫자 맞추기·판매 현황에 그대로 두므로, 그 줄의 공급사 이름으로 공급사가 다시 생기거나
// 정산 표에 다시 나오지 않게 지운 공급사 이름(supplierNameKey)을 baljuora_sync_store "deleted_suppliers"에 적어 둡니다.
// - 정산 장부(loadLedgerEntries) · 주문 동기화 공급사 자동 등록(addMissingSuppliers) · 매입처관리대장 받기(ingestSupplierLedger)가 이 목록을 봅니다.
// - 관리자가 같은 이름으로 공급사를 다시 등록하면(공급사 관리 신규 등록·이름 바꾸기·입점 신청 연결) 목록에서 빠집니다(forgetDeletedSupplier).
// 이 파일은 다른 정산 서비스에 기대지 않습니다(정산 서비스들이 이 파일을 불러 쓰므로 서로 불러오는 고리가 생기지 않게).
import { eq } from "drizzle-orm";
import { getDb } from "../_core/db";
import { baljuoraSyncStore } from "../db/schema";
import { supplierNameKey } from "@repo/shared/baljuora-sales";

export const DELETED_SUPPLIERS_KEY = "deleted_suppliers";
/** 같은 서버에서 목록을 다시 읽기 전 쓰는 시간(지운 서버는 바로 새로 읽음) */
const CACHE_MS = 10_000;

export type DeletedSupplierCounts = Record<string, number>;

export type DeletedSupplier = {
  name: string;
  key: string;
  supplierId: string | null;
  deletedAt: string;
  by: string | null;
  counts: DeletedSupplierCounts;
};

type Stored = { items: DeletedSupplier[] };

function cleanItem(value: unknown): DeletedSupplier | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<DeletedSupplier>;
  const name = typeof item.name === "string" ? item.name.trim() : "";
  const key = typeof item.key === "string" && item.key ? item.key : supplierNameKey(name);
  if (!name || !key) return null;
  const counts: DeletedSupplierCounts = {};
  if (item.counts && typeof item.counts === "object") {
    for (const [field, count] of Object.entries(item.counts)) if (typeof count === "number" && Number.isFinite(count)) counts[field] = count;
  }
  return {
    name,
    key,
    supplierId: typeof item.supplierId === "string" && item.supplierId ? item.supplierId : null,
    deletedAt: typeof item.deletedAt === "string" ? item.deletedAt : "",
    by: typeof item.by === "string" && item.by ? item.by : null,
    counts
  };
}

function isMissingStore(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => text.includes("no such table") && text.includes("baljuora_sync_store"));
}

/** 영구 삭제한 공급사(지운 순서대로) */
export async function readDeletedSuppliers(): Promise<DeletedSupplier[]> {
  try {
    const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, DELETED_SUPPLIERS_KEY)).limit(1))[0];
    if (!row) return [];
    const parsed = JSON.parse(row.value) as Partial<Stored> | null;
    return Array.isArray(parsed?.items) ? parsed.items.map(cleanItem).filter((item): item is DeletedSupplier => item !== null) : [];
  } catch (error) {
    if (isMissingStore(error) || error instanceof SyntaxError) return [];
    throw error;
  }
}

/** 목록을 저장하는 쿼리(영구 삭제는 다른 지우기와 한 번에 db.batch로 보냄) */
export function deletedSuppliersWrite(items: DeletedSupplier[]) {
  const value = JSON.stringify({ items } satisfies Stored);
  const updatedAt = new Date().toISOString();
  return getDb().insert(baljuoraSyncStore).values({ key: DELETED_SUPPLIERS_KEY, value, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
}

let cache: { at: number; promise: Promise<Set<string>> } | null = null;

/** 영구 삭제한 공급사 이름 열쇠(supplierNameKey) — 정산 장부처럼 자주 부르는 곳을 위해 잠깐 기억합니다. */
export function deletedSupplierKeys(): Promise<Set<string>> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.promise;
  const promise = readDeletedSuppliers().then((items) => new Set(items.map((item) => item.key))).catch(() => new Set<string>());
  cache = { at: now, promise };
  return promise;
}

export function invalidateDeletedSuppliers() {
  cache = null;
}

/** 이름이 영구 삭제한 공급사인지(띄어쓰기·(주) 등은 무시 — 주문 동기화 공급사 자동 등록과 같은 규칙) */
export function isDeletedSupplierName(keys: Set<string>, name: string | null | undefined) {
  if (keys.size === 0) return false;
  const key = supplierNameKey(name);
  return Boolean(key) && keys.has(key);
}

/** 관리자가 같은 이름으로 공급사를 다시 등록했으면 영구 삭제 목록에서 뺍니다(다시 정산·자동 등록에 보임). */
export async function forgetDeletedSupplier(name: string | null | undefined) {
  const key = supplierNameKey(name);
  if (!key) return false;
  const items = await readDeletedSuppliers().catch(() => [] as DeletedSupplier[]);
  if (!items.some((item) => item.key === key)) return false;
  await deletedSuppliersWrite(items.filter((item) => item.key !== key));
  invalidateDeletedSuppliers();
  console.info(`[supplier-purge] restored name ${JSON.stringify({ key })}`);
  return true;
}
