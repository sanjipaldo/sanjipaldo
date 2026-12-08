/**
 * 발주오라 매입처관리대장 → DB센터 공급사 정산서(2026-12-04 관리자 요청 "정산이 계속 틀려 맞추기 어려우니, 정산서를 공급사에게 발급할 때
 * 발주오라 매입 정산 데이터와 똑같이 맞추고 · 그래도 안 맞을 수 있으니 DB센터에서 정산서를 직접 수정할 수 있게").
 *
 * - 책갈피(1.19.0)가 주문 동기화·전체 동기화 때 발주오라 정산 > 매입처관리대장(`merchant/settlements/ledger/supplier/:id`)을 읽어 보내면
 *   줄 그대로 `baljuora_supplier_ledger`(migration 043)에 둡니다(매입처·기간마다 끝까지 읽은 것만 바꿈 — 중간에 멈추면 예전 줄 그대로).
 * - 정산 장부(`supplier-settlement.ts` `loadLedgerEntries`)는 발주오라에서 읽은 매입처·날짜마다
 *   '발주오라 매입(발주 − 취소·반품 + 전표, 지급 제외)'과 'DB센터 계산 지급(물품 대금 + 배송비)'의 차이를 '정산 조정' 기록으로 더합니다(`dailyBaljuoraPurchase`).
 *   그래서 공급사 정산 표·오늘 지급할 것·거래명세서(PDF·엑셀)·공급사 센터·정산서 메일이 모두 발주오라 금액과 같아집니다.
 * - 관리자가 정산서(공급사 · 정산 기간)를 직접 고치면 바꾼 금액(물품 대금 · 배송비 차이)을 baljuora_sync_store
 *   "supplier_adjust:<기록 열쇠>|<공급사 이름>"에 두고(마이그레이션 없음), 장부가 그 기간 마지막 날에 '정산 조정(수정)'으로 더합니다.
 * - 맞춤 방식 "supplier_ledger_mode" = { mode: "baljuora"(기본) | "doogo"(DB센터 계산 그대로 — 발주오라 맞춤 끔) }.
 * 공급사에게 보이는 글자(거래명세서·공급사 센터·메일)에는 "발주오라"를 쓰지 않고 '정산 조정'으로만 보입니다.
 * 발주오라 비밀번호·토큰은 받지 않고, 매입처 연락처·주소·사업자번호·메모 같은 칸은 책갈피가 보내지 않습니다.
 */
import { and, eq, gte, inArray, isNull, like, lte, or, sql } from "drizzle-orm";
import { seoulDateOf, supplierNameKey } from "@repo/shared/baljuora-sales";
import { getDb } from "../_core/db";
import { baljuoraSalesLines, baljuoraSupplierLedger, baljuoraSyncStore } from "../db/schema";
import { deletedSupplierKeys, isDeletedSupplierName } from "./supplier-deleted";

export const SUPPLIER_LEDGER_COVERAGE_KEY = "supplier_ledger_coverage";
export const SUPPLIER_LEDGER_MODE_KEY = "supplier_ledger_mode";
export const SUPPLIER_ADJUST_KEY_PREFIX = "supplier_adjust:";
const MAX_ITEMS_PER_SUPPLIER = 6000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type SupplierLedgerKind = "purchase" | "cancel" | "return" | "voucher" | "payment" | "other";
export type SupplierLedgerMode = "baljuora" | "doogo";

// ── 표가 있는지(migration 043 — 운영 DB를 같이 쓰는 미리보기는 배포 전까지 없음) ─────────────────────────
let readyCache: boolean | null = null;

export function isMissingSupplierLedgerTable(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => text.includes("no such table") && text.includes("baljuora_supplier_ledger"));
}

export async function supplierLedgerReady(): Promise<boolean> {
  if (readyCache !== null) return readyCache;
  try {
    await getDb().select({ id: baljuoraSupplierLedger.id }).from(baljuoraSupplierLedger).limit(1);
    readyCache = true;
  } catch (error) {
    if (!isMissingSupplierLedgerTable(error)) throw error;
    readyCache = false;
    console.warn("[baljuora-supplier-ledger] migration 043 표가 아직 없어 발주오라 매입처관리대장 맞춤을 쉬어요(운영 배포 뒤 자동으로 켜짐)");
  }
  return readyCache;
}

/** 테스트용 */
export function resetSupplierLedgerReadyForTest() {
  readyCache = null;
}

// ── 작은 저장소(baljuora_sync_store) ──────────────────────────────────────────────────────
async function readStoreValue<T>(key: string, fallback: T): Promise<T> {
  const rows = await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1);
  if (!rows[0]?.value) return fallback;
  try {
    return JSON.parse(rows[0].value) as T;
  } catch {
    return fallback;
  }
}

async function writeStoreValue(key: string, value: unknown) {
  const text = JSON.stringify(value);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

// ── 맞춤 방식 ────────────────────────────────────────────────────────────────────────
export async function getSupplierLedgerMode(): Promise<SupplierLedgerMode> {
  const stored = await readStoreValue<{ mode?: string } | null>(SUPPLIER_LEDGER_MODE_KEY, null).catch(() => null);
  return stored?.mode === "doogo" ? "doogo" : "baljuora";
}

export async function setSupplierLedgerMode(mode: SupplierLedgerMode, updatedBy: string | null) {
  await writeStoreValue(SUPPLIER_LEDGER_MODE_KEY, { mode, updatedAt: new Date().toISOString(), updatedBy });
  return mode;
}

// ── 책갈피 결과 정리 ──────────────────────────────────────────────────────────────────
export type SupplierLedgerItemInput = { date?: unknown; type?: unknown; purchase?: unknown; payment?: unknown; balance?: unknown; code?: unknown };
export type SupplierLedgerBatchInput = {
  supplierId?: unknown;
  name?: unknown;
  from?: unknown;
  to?: unknown;
  complete?: unknown;
  underlyingBond?: unknown;
  items?: unknown;
};
export type SupplierLedgerDoneInput = {
  complete?: unknown;
  error?: unknown;
  from?: unknown;
  to?: unknown;
  list?: unknown;
};

function money(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(String(value).replace(/[,\s원]/g, ""));
  return Number.isFinite(number) ? Math.round(number) : null;
}

function text(value: unknown, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

function dateOf(value: unknown): string | null {
  const raw = text(value, 40);
  if (!raw) return null;
  if (DATE_RE.test(raw)) return raw;
  const compact = raw.match(/^(20\d{2})(\d{2})(\d{2})$/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  return seoulDateOf(raw);
}

/** 줄 종류(발주오라 '구분' 글자) — 지급·입금은 매입이 아님, 반품·교환·취소는 마이너스 */
export function supplierLedgerKind(typeString: string, purchase: number, payment: number): SupplierLedgerKind {
  const value = typeString.replace(/\s/g, "");
  if (/기초|이월/.test(value)) return "other";
  if (/지급|입금|출금|송금|결제/.test(value)) return "payment";
  if (/반품|교환/.test(value)) return "return";
  if (/취소/.test(value)) return "cancel";
  if (/전표|조정/.test(value)) return "voucher";
  if (/발주|매입|구매|주문/.test(value)) return "purchase";
  if (purchase === 0 && payment !== 0) return "payment";
  if (purchase < 0) return "cancel";
  return purchase === 0 ? "other" : "purchase";
}

/** 매입 금액 부호: 취소·반품은 늘 마이너스(발주오라가 양수로 주어도), 그 밖은 받은 그대로 */
export function supplierLedgerAmount(kind: SupplierLedgerKind, purchase: number) {
  if (kind === "cancel" || kind === "return") return -Math.abs(purchase);
  return purchase;
}

type CleanItem = { date: string | null; type: string; kind: SupplierLedgerKind; purchase: number; payment: number; balance: number | null; code: string | null };

function cleanItems(value: unknown): CleanItem[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_ITEMS_PER_SUPPLIER).map((item: SupplierLedgerItemInput) => {
    const purchaseRaw = money(item?.purchase) ?? 0;
    const payment = money(item?.payment) ?? 0;
    const type = text(item?.type, 40);
    const kind = supplierLedgerKind(type, purchaseRaw, payment);
    return {
      date: dateOf(item?.date),
      type,
      kind,
      purchase: kind === "payment" || kind === "other" ? purchaseRaw : supplierLedgerAmount(kind, purchaseRaw),
      payment,
      balance: money(item?.balance),
      code: text(item?.code, 80) || null
    };
  });
}

export type SupplierCoverage = {
  name: string;
  key: string;
  from: string;
  to: string;
  complete: boolean;
  count: number;
  undated: number;
  purchase: number; // 기간 매입 합계(지급 제외)
  payment: number;
  underlyingBond: number | null;
  at: string;
};

export type SupplierLedgerCoverage = {
  at: string | null;
  jobId: string | null;
  from: string | null;
  to: string | null;
  complete: boolean;
  error: string | null;
  listed: number; // 발주오라 매입처 목록 수
  suppliers: Record<string, SupplierCoverage>; // 발주오라 매입처 id → 읽은 범위
};

const EMPTY_COVERAGE: Readonly<SupplierLedgerCoverage> = { at: null, jobId: null, from: null, to: null, complete: false, error: null, listed: 0, suppliers: {} };

export async function readSupplierLedgerCoverage(): Promise<SupplierLedgerCoverage> {
  const stored = await readStoreValue<SupplierLedgerCoverage | null>(SUPPLIER_LEDGER_COVERAGE_KEY, null).catch(() => null);
  // suppliers는 늘 새 객체(저장 전에 고치는 쪽이 빈 기본값을 함께 바꾸지 않게)
  return stored && typeof stored === "object" ? { ...EMPTY_COVERAGE, ...stored, suppliers: { ...(stored.suppliers ?? {}) } } : { ...EMPTY_COVERAGE, suppliers: {} };
}

/**
 * 책갈피가 보낸 매입처 장부 묶음 저장. 끝까지 읽은 매입처(complete)만 그 기간 줄을 바꿉니다.
 * 결과: { saved(매입처 수), items(줄 수), skipped(끝까지 못 읽어 그대로 둔 매입처) }
 */
export async function ingestSupplierLedger(jobId: string, batches: unknown) {
  const result = { saved: 0, items: 0, skipped: 0, undated: 0 };
  if (!Array.isArray(batches) || batches.length === 0) return result;
  if (!(await supplierLedgerReady())) return { ...result, skipped: batches.length };
  const db = getDb();
  const [coverage, deleted] = await Promise.all([readSupplierLedgerCoverage(), deletedSupplierKeys()]);
  const at = new Date().toISOString();
  for (const batch of batches.slice(0, 2000) as SupplierLedgerBatchInput[]) {
    const supplierId = text(batch?.supplierId, 80);
    const name = text(batch?.name, 120);
    const from = dateOf(batch?.from);
    const to = dateOf(batch?.to);
    // 영구 삭제한 공급사(2026-12-08, supplier-purge.ts)의 매입처관리대장은 받지 않음(정산 조정이 다시 생기지 않게)
    if (!supplierId || !name || !from || !to || from > to || isDeletedSupplierName(deleted, name)) {
      result.skipped += 1;
      continue;
    }
    if (batch?.complete !== true) {
      result.skipped += 1;
      continue;
    }
    // 읽은 기간 밖 줄은 버림(발주오라가 기간 조건을 무시해도 그 기간만 바꾸고, 예전에 저장한 다른 기간 줄과 겹치지 않게)
    const items = cleanItems(batch?.items).filter((item) => !item.date || (item.date >= from && item.date <= to));
    const key = supplierNameKey(name) || supplierId;
    const rows = items.map((item, position) => ({
      id: `${supplierId}:${from}:${to}:${position}`,
      supplierBaljuoraId: supplierId,
      supplierName: name,
      supplierKey: key,
      entryDate: item.date,
      kind: item.kind,
      typeString: item.type,
      purchaseAmount: item.purchase,
      paymentAmount: item.payment,
      balance: item.balance,
      accountingCode: item.code,
      position,
      jobId,
      createdAt: at
    }));
    // 같은 매입처의 이 기간 줄(날짜를 모르는 줄 포함)을 지우고 새로 씀
    const remove = db.delete(baljuoraSupplierLedger).where(and(
      eq(baljuoraSupplierLedger.supplierBaljuoraId, supplierId),
      or(and(gte(baljuoraSupplierLedger.entryDate, from), lte(baljuoraSupplierLedger.entryDate, to)), isNull(baljuoraSupplierLedger.entryDate))
    ));
    const inserts = [];
    for (let index = 0; index < rows.length; index += 200) inserts.push(db.insert(baljuoraSupplierLedger).values(rows.slice(index, index + 200)));
    await db.batch([remove, ...inserts] as unknown as Parameters<typeof db.batch>[0]);
    const undated = items.filter((item) => !item.date).length;
    const purchase = items.filter((item) => item.kind !== "payment" && item.kind !== "other").reduce((sum, item) => sum + item.purchase, 0);
    const payment = items.reduce((sum, item) => sum + item.payment, 0);
    // 앞서 끝까지 읽은 기간과 이어지면 합쳐 둠(그 앞 줄은 지우지 않았으므로 그대로 맞춤에 씀)
    const previous = coverage.suppliers[supplierId];
    const joined = previous?.complete && previous.from < from && previous.to >= dayBefore(from) ? previous.from : from;
    coverage.suppliers[supplierId] = {
      name,
      key,
      from: joined,
      to: previous?.complete && previous.to > to && previous.from <= to ? previous.to : to,
      complete: true,
      count: items.length,
      undated,
      purchase,
      payment,
      underlyingBond: money(batch?.underlyingBond),
      at
    };
    result.saved += 1;
    result.items += items.length;
    result.undated += undated;
  }
  coverage.at = at;
  coverage.jobId = jobId;
  await writeStoreValue(SUPPLIER_LEDGER_COVERAGE_KEY, coverage);
  return result;
}

function dayBefore(date: string) {
  const time = Date.parse(`${date}T00:00:00Z`) - 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

/** 책갈피에 줄 매입처 장부 읽기 단계의 매입처 이름(이 기간 DB센터 판매 줄의 매입처 — 발주오라 정산 목록에 없어도 읽게) */
export async function supplierLedgerStepNames(start: string) {
  try {
    const rows = await getDb().selectDistinct({ name: baljuoraSalesLines.supplierName }).from(baljuoraSalesLines)
      .where(gte(baljuoraSalesLines.saleDate, start))
      .limit(800);
    return [...new Set(rows.map((row) => (row.name ?? "").trim()).filter(Boolean))].slice(0, 500);
  } catch {
    return [];
  }
}

/** 책갈피 끝 보고(매입처 목록·읽은 기간·오류) */
export async function finishSupplierLedger(jobId: string, done: unknown) {
  if (!done || typeof done !== "object") return null;
  const input = done as SupplierLedgerDoneInput;
  const coverage = await readSupplierLedgerCoverage();
  const list = Array.isArray(input.list) ? input.list : [];
  coverage.at = new Date().toISOString();
  coverage.jobId = jobId;
  coverage.from = dateOf(input.from) ?? coverage.from;
  coverage.to = dateOf(input.to) ?? coverage.to;
  coverage.complete = input.complete === true;
  coverage.error = text(input.error, 300) || null;
  coverage.listed = list.length || coverage.listed;
  await writeStoreValue(SUPPLIER_LEDGER_COVERAGE_KEY, coverage);
  const summary = {
    complete: coverage.complete,
    error: coverage.error,
    from: coverage.from,
    to: coverage.to,
    listed: coverage.listed,
    suppliers: Object.keys(coverage.suppliers).length,
    undated: Object.values(coverage.suppliers).reduce((sum, item) => sum + item.undated, 0)
  };
  console.info("[baljuora-supplier-ledger] done", JSON.stringify(summary));
  return summary;
}

// ── 장부 맞춤에 쓰는 날짜별 발주오라 매입 ───────────────────────────────────────────────────
export type BaljuoraDailyPurchase = {
  /** 이름 열쇠 → 끝까지 읽고 날짜를 모두 아는 매입처의 읽은 범위 */
  covered: Map<string, { name: string; from: string; to: string }>;
  /** 이름 열쇠 → 날짜 → 발주오라 매입(발주 − 취소·반품 + 전표, 지급 제외) */
  sums: Map<string, Map<string, number>>;
};

/** 날짜를 모르는 줄이 있으면 그 매입처는 날짜별로 맞출 수 없어 빼고(정산서 수정으로), 끝까지 읽은 매입처만 */
export async function dailyBaljuoraPurchase(from: string, to: string, onlyKey?: string | null): Promise<BaljuoraDailyPurchase> {
  const empty: BaljuoraDailyPurchase = { covered: new Map(), sums: new Map() };
  if (from > to || !(await supplierLedgerReady())) return empty;
  const coverage = await readSupplierLedgerCoverage();
  const covered = new Map<string, { name: string; from: string; to: string }>();
  for (const item of Object.values(coverage.suppliers)) {
    if (!item?.complete || item.undated > 0 || !item.key) continue;
    if (onlyKey && item.key !== onlyKey) continue;
    if (item.to < from || item.from > to) continue;
    // 같은 이름 열쇠의 매입처가 둘이면 맞추지 않음(어느 쪽인지 모름)
    if (covered.has(item.key)) {
      covered.set(item.key, { name: item.name, from: "9999-12-31", to: "0000-01-01" });
      continue;
    }
    covered.set(item.key, { name: item.name, from: item.from, to: item.to });
  }
  for (const [key, value] of covered) if (value.from > value.to) covered.delete(key);
  if (covered.size === 0) return empty;
  const keys = [...covered.keys()];
  const sums = new Map<string, Map<string, number>>();
  const L = baljuoraSupplierLedger;
  for (let index = 0; index < keys.length; index += 300) {
    const part = keys.slice(index, index + 300);
    const rows = await getDb().select({
      key: L.supplierKey,
      date: L.entryDate,
      amount: sql<number>`coalesce(sum(${L.purchaseAmount}), 0)`
    }).from(L)
      .where(and(inArray(L.supplierKey, part), gte(L.entryDate, from), lte(L.entryDate, to), sql`${L.kind} not in ('payment', 'other')`))
      .groupBy(L.supplierKey, L.entryDate);
    for (const row of rows) {
      if (!row.date) continue;
      const byDate = sums.get(row.key) ?? new Map<string, number>();
      byDate.set(row.date, Number(row.amount ?? 0));
      sums.set(row.key, byDate);
    }
  }
  return { covered, sums };
}

/** 관리자 '발주오라 매입 보기': 한 매입처의 기간 줄(지급 포함) */
export async function baljuoraLedgerLines(supplierName: string, from: string, to: string) {
  if (!(await supplierLedgerReady())) return { ready: false, lines: [], covered: null as SupplierCoverage | null };
  const key = supplierNameKey(supplierName);
  const coverage = await readSupplierLedgerCoverage();
  const covered = Object.values(coverage.suppliers).find((item) => item.key === key) ?? null;
  const L = baljuoraSupplierLedger;
  const rows = key ? await getDb().select().from(L)
    .where(and(eq(L.supplierKey, key), or(and(gte(L.entryDate, from), lte(L.entryDate, to)), isNull(L.entryDate))))
    .orderBy(L.entryDate, L.position)
    .limit(3000) : [];
  return {
    ready: true,
    covered,
    lines: rows.map((row) => ({
      date: row.entryDate,
      kind: row.kind as SupplierLedgerKind,
      type: row.typeString,
      purchase: row.purchaseAmount,
      payment: row.paymentAmount,
      balance: row.balance,
      code: row.accountingCode
    }))
  };
}

/** 정산 기간이 발주오라 매입처관리대장으로 모두 읽혔는지(관리자 정산 표의 '발주오라 매입' 칸) */
export function coverageFor(coverage: SupplierLedgerCoverage, supplierName: string, start: string, end: string): "full" | "partial" | "none" | "undated" {
  const key = supplierNameKey(supplierName);
  const found = Object.values(coverage.suppliers).filter((item) => item.key === key && item.complete);
  if (found.length !== 1) return "none";
  const item = found[0];
  if (item.undated > 0) return "undated";
  if (item.from <= start && item.to >= end) return "full";
  if (item.to < start || item.from > end) return "none";
  return "partial";
}

// ── 관리자 정산서 수정 기록 ────────────────────────────────────────────────────────────
export type SupplierAdjust = {
  goodsDelta: number; // 물품 대금 바꾼 금액(+ 더 줌 · − 덜 줌)
  shippingDelta: number; // 배송비 바꾼 금액
  reason: string;
  base: { goods: number; shipping: number; payout: number }; // 고칠 때 장부 금액(수정 전)
  target: { goods: number; shipping: number };
  updatedAt: string;
  updatedBy: string | null;
  history: Array<{ at: string; by: string | null; goodsDelta: number; shippingDelta: number; reason: string }>;
};
export type SupplierAdjustRow = SupplierAdjust & { recordKey: string; supplierName: string };

function adjustStoreKey(recordKey: string, supplierName: string) {
  return `${SUPPLIER_ADJUST_KEY_PREFIX}${recordKey}|${supplierName.trim()}`;
}

function splitAdjustKey(key: string) {
  const body = key.slice(SUPPLIER_ADJUST_KEY_PREFIX.length);
  const cut = body.indexOf("|");
  if (cut <= 0) return null;
  return { recordKey: body.slice(0, cut), supplierName: body.slice(cut + 1) };
}

function parseAdjust(value: string | null | undefined): SupplierAdjust | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<SupplierAdjust>;
    const goodsDelta = money(parsed.goodsDelta) ?? 0;
    const shippingDelta = money(parsed.shippingDelta) ?? 0;
    return {
      goodsDelta,
      shippingDelta,
      reason: text(parsed.reason, 300),
      base: { goods: money(parsed.base?.goods) ?? 0, shipping: money(parsed.base?.shipping) ?? 0, payout: money(parsed.base?.payout) ?? 0 },
      target: { goods: money(parsed.target?.goods) ?? 0, shipping: money(parsed.target?.shipping) ?? 0 },
      updatedAt: text(parsed.updatedAt, 40),
      updatedBy: parsed.updatedBy ? text(parsed.updatedBy, 120) : null,
      history: Array.isArray(parsed.history) ? parsed.history.slice(-20) : []
    };
  } catch {
    return null;
  }
}

/** 모든 정산서 수정 기록(장부가 날짜 범위로 거름) — 기록 열쇠를 주면 그것만 */
export async function readSupplierAdjusts(recordKeys?: string[]): Promise<SupplierAdjustRow[]> {
  const wanted = recordKeys ? [...new Set(recordKeys.filter(Boolean))] : null;
  if (wanted && wanted.length === 0) return [];
  const prefix = (recordKey: string) => `${SUPPLIER_ADJUST_KEY_PREFIX}${recordKey.replace(/[%_]/g, "")}|%`;
  const where = wanted ? or(...wanted.map((recordKey) => like(baljuoraSyncStore.key, prefix(recordKey)))) : like(baljuoraSyncStore.key, `${SUPPLIER_ADJUST_KEY_PREFIX}%`);
  const rows = await getDb().select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(where);
  const result: SupplierAdjustRow[] = [];
  for (const row of rows) {
    const parts = splitAdjustKey(row.key);
    const adjust = parseAdjust(row.value);
    if (!parts || !adjust || (wanted && !wanted.includes(parts.recordKey))) continue;
    if (adjust.goodsDelta === 0 && adjust.shippingDelta === 0) continue;
    result.push({ ...adjust, ...parts });
  }
  return result;
}

export async function readSupplierAdjust(recordKey: string, supplierName: string) {
  const rows = await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, adjustStoreKey(recordKey, supplierName))).limit(1);
  return parseAdjust(rows[0]?.value);
}

/** 정산서 수정 저장(바꾼 금액이 0이면 지움) */
export async function writeSupplierAdjust(recordKey: string, supplierName: string, adjust: Omit<SupplierAdjust, "history"> | null, previous: SupplierAdjust | null) {
  const key = adjustStoreKey(recordKey, supplierName);
  const db = getDb();
  if (!adjust || (adjust.goodsDelta === 0 && adjust.shippingDelta === 0)) {
    await db.delete(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key));
    return null;
  }
  const history = [...(previous?.history ?? []), { at: adjust.updatedAt, by: adjust.updatedBy, goodsDelta: adjust.goodsDelta, shippingDelta: adjust.shippingDelta, reason: adjust.reason }].slice(-20);
  const value: SupplierAdjust = { ...adjust, history };
  await writeStoreValue(key, value);
  return value;
}
