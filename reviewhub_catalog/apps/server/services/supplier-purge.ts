// 공급사 영구 삭제(2026-12-08 관리자 요청 "브로식당 공급사 전체 다 영구 삭제해 주고, 정산서 부분도 브로식당 꺼는 전체 삭제해 줘").
// 공급사 관리의 '중지'(isActive = false, 기록은 그대로)와 달리 그 공급사의 DB센터 기록을 모두 지웁니다(되돌릴 수 없음):
//   공급사 관리 줄 · 공급사 센터 로그인 계정(로그인 정보 포함) · 정산 방식 · 입금 계좌 · 입점 신청 연결 ·
//   정산 기록(지급·수수료 상태·메모) · 입금 기록 · 물품 대금 세금계산서 상태 · 발급한 정산서 · 정산서 금액 고치기 ·
//   판매 수수료 세금계산서 발행 기록 · 정산서 발송내역 · 정산 메일 보낸 기록 · 상품 변경 요청 · 필수 정보 변경 기록 ·
//   예전 판매 내역 표 · 발주오라 매입처관리대장 줄과 읽은 범위.
// 남기는 것: 발주오라 주문 줄(판매 현황·발주오라 대시보드 숫자 맞추기가 쓰고, 다음 주문 동기화가 어차피 다시 가져옴)과 상품(상품 값 변경은
// 관리자가 따로 허락해야 함 — 상품의 매입처 이름은 그대로). 그래서 지운 이름을 '영구 삭제한 공급사'(supplier-deleted.ts)에 적어
// 주문 동기화가 공급사를 다시 만들거나 정산 표·오늘 지급할 것·정산 메일에 다시 나오지 않게 합니다.
// 같은 공급사인지는 이름 열쇠(supplierNameKey — 띄어쓰기·기호·(주) 무시, 주문 동기화 공급사 자동 등록과 같은 규칙)와 공급사 id로 봅니다.
// 실제 홈택스·바로빌에 발행한 세금계산서와 발주오라 매입처는 바꾸지 않습니다(DB센터 기록만).
import { eq, inArray, like, or, sql, type SQL } from "drizzle-orm";
import { supplierNameKey } from "@repo/shared/baljuora-sales";
import { BANK_ACCOUNT_STORE_KEY } from "@repo/shared/supplier-invoice";
import { SUPPLIER_GOODS_INVOICE_KEY_PREFIX, SUPPLIER_PAID_KEY_PREFIX } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import {
  account,
  baljuoraSalesLines,
  baljuoraSupplierLedger,
  baljuoraSyncStore,
  products,
  session,
  settlementMailHistory,
  supplierAccounts,
  supplierProfileChanges,
  supplierRequests,
  supplierSales,
  supplierSettlements,
  suppliers,
  taxInvoiceRecords,
  user
} from "../db/schema";
import { SUPPLIER_ADJUST_KEY_PREFIX, SUPPLIER_LEDGER_COVERAGE_KEY, supplierLedgerReady } from "./baljuora-supplier-ledger";
import { PARTNER_SUPPLIER_LINKS_KEY } from "./partner-supplier";
import { SETTLEMENT_MAIL_LOG_KEY } from "./settlement-mail";
import { settlementMailHistoryReady } from "./settlement-mail-history";
import { SETTLEMENT_SETTINGS_KEY } from "./supplier-settlement";
import { SUPPLIER_STATEMENT_KEY_PREFIX } from "./supplier-statements";
import { taxInvoiceRecordsReady } from "./tax-invoice-records";
import { DELETED_SUPPLIERS_KEY, deletedSuppliersWrite, invalidateDeletedSuppliers, readDeletedSuppliers, type DeletedSupplier } from "./supplier-deleted";

/** 지우는 것(화면·보고 순서와 이름) */
export const PURGE_ITEMS = [
  ["supplier", "공급사 정보(공급사 관리)"],
  ["account", "공급사 센터 로그인 계정"],
  ["settlementSettings", "정산 방식"],
  ["bankAccount", "입금 계좌"],
  ["partnerLinks", "입점 신청 연결"],
  ["settlementRecords", "정산 기록(지급·수수료 상태·메모)"],
  ["paid", "입금 기록"],
  ["goodsInvoices", "물품 대금 세금계산서 상태"],
  ["statements", "발급한 정산서"],
  ["adjusts", "정산서 금액 고치기"],
  ["feeInvoices", "판매 수수료 세금계산서 발행 기록"],
  ["mailHistory", "정산서 발송내역"],
  ["mailLog", "정산 메일 보낸 기록"],
  ["requests", "상품 변경 요청"],
  ["profileChanges", "필수 정보 변경 기록"],
  ["legacySales", "예전 판매 내역"],
  ["ledgerLines", "발주오라 매입처관리대장 줄"],
  ["ledgerCoverage", "매입처관리대장 읽은 범위"]
] as const;
export type PurgeItemKey = (typeof PURGE_ITEMS)[number][0];
export type PurgeCounts = Record<PurgeItemKey, number>;

/** 남기는 것 */
export const PURGE_KEEP_ITEMS = [
  ["salesLines", "발주오라 주문 줄(판매 현황·발주오라 숫자에 그대로 · 정산에는 안 나옴)"],
  ["products", "상품(매입처 이름 그대로 · 상품은 상품 리스트에서)"]
] as const;
export type PurgeKeepKey = (typeof PURGE_KEEP_ITEMS)[number][0];

export type SupplierPurgeView = {
  name: string;
  supplierId: string | null;
  /** 공급사 관리에 있는 같은 이름 줄(이름 열쇠가 같은 줄 포함) */
  suppliers: { id: string; name: string; isActive: boolean }[];
  counts: PurgeCounts;
  keep: Record<PurgeKeepKey, number>;
  items: { key: PurgeItemKey; label: string; count: number }[];
  keepItems: { key: PurgeKeepKey; label: string; count: number }[];
  total: number;
  alreadyDeleted: boolean;
};

export type SupplierPurgeTarget = { supplierId?: string | null; name?: string | null };

const STORE_PREFIXES = [
  [SUPPLIER_PAID_KEY_PREFIX, "paid"],
  [SUPPLIER_GOODS_INVOICE_KEY_PREFIX, "goodsInvoices"],
  [SUPPLIER_STATEMENT_KEY_PREFIX, "statements"],
  [SUPPLIER_ADJUST_KEY_PREFIX, "adjusts"]
] as const;
const STATEMENT_FEE_SUFFIX = /#(?:w:\d{4}-\d{2}-\d{2}|d:\d{4}-\d{2}-\d{2}|\d{4}-\d{2})$/;
const CHUNK = 400;

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

function isMissingTable(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => text.includes("no such table"));
}

/** 표가 없으면(마이그레이션 전 DB) 빈 값 */
async function orEmpty<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isMissingTable(error)) return fallback;
    throw error;
  }
}

function parseObject(value: string | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function chunks<T>(list: T[], size = CHUNK) {
  const result: T[][] = [];
  for (let index = 0; index < list.length; index += size) result.push(list.slice(index, index + size));
  return result;
}

type PurgePlan = {
  view: SupplierPurgeView;
  key: string;
  supplierIds: string[];
  accounts: { id: string; userId: string }[];
  settlementIds: string[];
  storeKeys: string[];
  /** 고쳐 쓸 JSON 저장값(바뀐 것만) */
  storeWrites: { key: string; value: string }[];
  taxIds: string[];
  historyIds: string[];
  requestIds: string[];
  profileIds: string[];
  legacyIds: string[];
  ledgerLines: number;
};

async function planPurge(target: SupplierPurgeTarget): Promise<PurgePlan> {
  const db = getDb();
  const supplierRows = await db.select({ id: suppliers.id, name: suppliers.name, isActive: suppliers.isActive }).from(suppliers);
  const byId = target.supplierId ? supplierRows.find((row) => row.id === target.supplierId) : undefined;
  if (target.supplierId && !byId && !target.name?.trim()) fail("공급사를 찾을 수 없어요. 공급사 관리를 새로 열어 주세요.", 404);
  const name = (byId?.name ?? target.name ?? "").trim();
  const key = supplierNameKey(name);
  if (!name || !key) fail("지울 공급사 이름을 알 수 없어요.");
  const match = (value: unknown) => typeof value === "string" && supplierNameKey(value) === key;
  const rows = supplierRows.filter((row) => row.id === byId?.id || match(row.name));
  const supplierIds = rows.map((row) => row.id);
  const idSet = new Set(supplierIds);
  const [taxReady, historyReady, ledgerReady] = await Promise.all([
    taxInvoiceRecordsReady().catch(() => false),
    settlementMailHistoryReady().catch(() => false),
    supplierLedgerReady().catch(() => false)
  ]);
  const prefixWhere = or(...STORE_PREFIXES.map(([prefix]) => like(baljuoraSyncStore.key, `${prefix}%`))) as SQL;
  const jsonKeys = [SETTLEMENT_SETTINGS_KEY, BANK_ACCOUNT_STORE_KEY, PARTNER_SUPPLIER_LINKS_KEY, SETTLEMENT_MAIL_LOG_KEY, SUPPLIER_LEDGER_COVERAGE_KEY];
  const [accounts, settlementRows, prefixedRows, jsonRows, taxRows, historyRows, requestRows, profileRows, legacyRows, ledgerCount, saleNames, productNames, deleted] = await Promise.all([
    supplierIds.length === 0 ? [] : orEmpty(() => db.select({ id: supplierAccounts.id, userId: supplierAccounts.userId }).from(supplierAccounts).where(inArray(supplierAccounts.supplierId, supplierIds)), []),
    orEmpty(() => db.select({ id: supplierSettlements.id, supplierName: supplierSettlements.supplierName }).from(supplierSettlements), []),
    db.select({ key: baljuoraSyncStore.key }).from(baljuoraSyncStore).where(prefixWhere),
    db.select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(inArray(baljuoraSyncStore.key, jsonKeys)),
    taxReady
      ? db.select({ id: taxInvoiceRecords.id, partnerKey: taxInvoiceRecords.partnerKey, partnerName: taxInvoiceRecords.partnerName }).from(taxInvoiceRecords).where(eq(taxInvoiceRecords.side, "purchase"))
      : Promise.resolve([]),
    historyReady
      ? db.select({ id: settlementMailHistory.id, supplierName: settlementMailHistory.supplierName, supplierId: settlementMailHistory.supplierId }).from(settlementMailHistory)
      : Promise.resolve([]),
    orEmpty(() => db.select({ id: supplierRequests.id, supplierId: supplierRequests.supplierId, supplierName: supplierRequests.supplierName }).from(supplierRequests), []),
    orEmpty(() => db.select({ id: supplierProfileChanges.id, supplierId: supplierProfileChanges.supplierId, supplierName: supplierProfileChanges.supplierName }).from(supplierProfileChanges), []),
    orEmpty(() => db.select({ id: supplierSales.id, supplierName: supplierSales.supplierName }).from(supplierSales), []),
    ledgerReady
      ? db.select({ count: sql<number>`count(*)` }).from(baljuoraSupplierLedger).where(eq(baljuoraSupplierLedger.supplierKey, key)).then((result) => Number(result[0]?.count ?? 0))
      : Promise.resolve(0),
    orEmpty(() => db.selectDistinct({ name: baljuoraSalesLines.supplierName }).from(baljuoraSalesLines), []),
    db.selectDistinct({ name: products.supplierName }).from(products),
    readDeletedSuppliers()
  ]);
  const json = new Map(jsonRows.map((row) => [row.key, row.value]));
  const storeWrites: PurgePlan["storeWrites"] = [];
  const counts = Object.fromEntries(PURGE_ITEMS.map(([item]) => [item, 0])) as PurgeCounts;
  counts.supplier = supplierIds.length;
  counts.account = accounts.length;
  // 공급사 id별 JSON(정산 방식·입금 계좌)
  for (const [storeKey, field] of [[SETTLEMENT_SETTINGS_KEY, "settlementSettings"], [BANK_ACCOUNT_STORE_KEY, "bankAccount"]] as const) {
    const map = parseObject(json.get(storeKey));
    if (!map) continue;
    const hit = Object.keys(map).filter((id) => idSet.has(id));
    counts[field] = hit.length;
    if (hit.length > 0) storeWrites.push({ key: storeKey, value: JSON.stringify(Object.fromEntries(Object.entries(map).filter(([id]) => !idSet.has(id)))) });
  }
  // 입점 신청 → 공급사 연결
  const links = parseObject(json.get(PARTNER_SUPPLIER_LINKS_KEY));
  if (links) {
    const linked = (value: unknown) => {
      const link = value as { supplierId?: unknown; supplierName?: unknown } | null;
      return Boolean(link) && ((typeof link?.supplierId === "string" && idSet.has(link.supplierId)) || match(link?.supplierName));
    };
    const hit = Object.values(links).filter(linked).length;
    counts.partnerLinks = hit;
    if (hit > 0) storeWrites.push({ key: PARTNER_SUPPLIER_LINKS_KEY, value: JSON.stringify(Object.fromEntries(Object.entries(links).filter(([, value]) => !linked(value)))) });
  }
  // 정산 메일 보낸 기록(공급사·기록 열쇠마다, 실행 요약 runs에는 이름이 없음)
  const mailLog = parseObject(json.get(SETTLEMENT_MAIL_LOG_KEY));
  const entries = mailLog?.entries && typeof mailLog.entries === "object" ? mailLog.entries as Record<string, { supplierName?: unknown }> : null;
  if (mailLog && entries) {
    const sent = (entryKey: string, value: { supplierName?: unknown }) => match(value?.supplierName) || match(entryKey.slice(0, Math.max(0, entryKey.indexOf("|"))));
    const hit = Object.entries(entries).filter(([entryKey, value]) => sent(entryKey, value)).length;
    counts.mailLog = hit;
    if (hit > 0) storeWrites.push({ key: SETTLEMENT_MAIL_LOG_KEY, value: JSON.stringify({ ...mailLog, entries: Object.fromEntries(Object.entries(entries).filter(([entryKey, value]) => !sent(entryKey, value))) }) });
  }
  // 매입처관리대장 읽은 범위(발주오라 매입처 id별)
  const coverage = parseObject(json.get(SUPPLIER_LEDGER_COVERAGE_KEY));
  const covered = coverage?.suppliers && typeof coverage.suppliers === "object" ? coverage.suppliers as Record<string, { key?: unknown; name?: unknown }> : null;
  if (coverage && covered) {
    const mine = (value: { key?: unknown; name?: unknown }) => value?.key === key || match(value?.name);
    const hit = Object.values(covered).filter(mine).length;
    counts.ledgerCoverage = hit;
    if (hit > 0) storeWrites.push({ key: SUPPLIER_LEDGER_COVERAGE_KEY, value: JSON.stringify({ ...coverage, suppliers: Object.fromEntries(Object.entries(covered).filter(([, value]) => !mine(value))) }) });
  }
  // `<접두어><기록 열쇠>|<공급사 이름>` 저장값(입금 기록·물품 세금계산서 상태·정산서·정산서 금액 고치기)
  const storeKeys: string[] = [];
  for (const row of prefixedRows) {
    const found = STORE_PREFIXES.find(([prefix]) => row.key.startsWith(prefix));
    if (!found) continue;
    const body = row.key.slice(found[0].length);
    const cut = body.indexOf("|");
    if (cut < 0 || !match(body.slice(cut + 1))) continue;
    storeKeys.push(row.key);
    counts[found[1]] += 1;
  }
  const settlementIds = settlementRows.filter((row) => match(row.supplierName)).map((row) => row.id);
  const taxIds = taxRows.filter((row) => match(row.partnerName) || match(row.partnerKey.replace(STATEMENT_FEE_SUFFIX, ""))).map((row) => row.id);
  const byIdOrName = (row: { supplierId?: string | null; supplierName?: string | null }) => (row.supplierId ? idSet.has(row.supplierId) : false) || match(row.supplierName);
  const historyIds = historyRows.filter(byIdOrName).map((row) => row.id);
  const requestIds = requestRows.filter(byIdOrName).map((row) => row.id);
  const profileIds = profileRows.filter(byIdOrName).map((row) => row.id);
  const legacyIds = legacyRows.filter((row) => match(row.supplierName)).map((row) => row.id);
  counts.settlementRecords = settlementIds.length;
  counts.feeInvoices = taxIds.length;
  counts.mailHistory = historyIds.length;
  counts.requests = requestIds.length;
  counts.profileChanges = profileIds.length;
  counts.legacySales = legacyIds.length;
  counts.ledgerLines = ledgerCount;
  // 남기는 것(같은 이름 열쇠의 이름들로 셈)
  const saleNameList = saleNames.map((row) => row.name).filter((value): value is string => typeof value === "string" && match(value));
  const productNameList = productNames.map((row) => row.name).filter((value): value is string => typeof value === "string" && match(value));
  const [salesLines, productCount] = await Promise.all([
    saleNameList.length === 0 ? 0 : db.select({ count: sql<number>`count(*)` }).from(baljuoraSalesLines).where(inArray(baljuoraSalesLines.supplierName, saleNameList)).then((result) => Number(result[0]?.count ?? 0)),
    productNameList.length === 0 ? 0 : db.select({ count: sql<number>`count(*)` }).from(products).where(sql`${inArray(products.supplierName, productNameList)} and ${products.deletedAt} is null`).then((result) => Number(result[0]?.count ?? 0))
  ]);
  const keep = { salesLines, products: productCount };
  const total = PURGE_ITEMS.reduce((sum, [item]) => sum + counts[item], 0);
  const primary = byId ?? rows[0];
  return {
    view: {
      name,
      supplierId: primary?.id ?? null,
      suppliers: rows.map((row) => ({ id: row.id, name: row.name, isActive: Boolean(row.isActive) })),
      counts,
      keep,
      items: PURGE_ITEMS.map(([item, label]) => ({ key: item, label, count: counts[item] })),
      keepItems: PURGE_KEEP_ITEMS.map(([item, label]) => ({ key: item, label, count: keep[item] })),
      total,
      alreadyDeleted: deleted.some((item) => item.key === key)
    },
    key,
    supplierIds,
    accounts,
    settlementIds,
    storeKeys,
    storeWrites,
    taxIds,
    historyIds,
    requestIds,
    profileIds,
    legacyIds,
    ledgerLines: ledgerCount
  };
}

/** 지우기 전에 보여 줄 것(지우지 않음) */
export async function previewSupplierPurge(target: SupplierPurgeTarget): Promise<SupplierPurgeView> {
  return (await planPurge(target)).view;
}

export type SupplierPurgeResult = SupplierPurgeView & { deletedAt: string };

/**
 * 공급사 영구 삭제. confirmName을 주면 공급사 이름과 같아야 합니다(화면에서 이름을 직접 입력해 확인).
 * 한 번에(db.batch) 지우고, 지운 이름을 '영구 삭제한 공급사'에 적습니다. 지울 것이 없어도 이름은 적어 다시 생기지 않게 합니다.
 */
export async function purgeSupplier(target: SupplierPurgeTarget & { confirmName?: string | null }, by: string | null): Promise<SupplierPurgeResult> {
  const plan = await planPurge(target);
  if (target.confirmName !== undefined && target.confirmName !== null && supplierNameKey(target.confirmName) !== plan.key) {
    fail(`공급사 이름이 달라요. '${plan.view.name}'을(를) 그대로 입력해 주세요.`);
  }
  const db = getDb();
  const deletedAt = new Date().toISOString();
  const queries: unknown[] = [];
  for (const part of chunks(plan.settlementIds)) queries.push(db.delete(supplierSettlements).where(inArray(supplierSettlements.id, part)));
  for (const part of chunks(plan.storeKeys)) queries.push(db.delete(baljuoraSyncStore).where(inArray(baljuoraSyncStore.key, part)));
  for (const write of plan.storeWrites) {
    queries.push(db.insert(baljuoraSyncStore).values({ key: write.key, value: write.value, updatedAt: deletedAt })
      .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: write.value, updatedAt: deletedAt } }));
  }
  for (const part of chunks(plan.taxIds)) queries.push(db.delete(taxInvoiceRecords).where(inArray(taxInvoiceRecords.id, part)));
  for (const part of chunks(plan.historyIds)) queries.push(db.delete(settlementMailHistory).where(inArray(settlementMailHistory.id, part)));
  for (const part of chunks(plan.requestIds)) queries.push(db.delete(supplierRequests).where(inArray(supplierRequests.id, part)));
  for (const part of chunks(plan.profileIds)) queries.push(db.delete(supplierProfileChanges).where(inArray(supplierProfileChanges.id, part)));
  for (const part of chunks(plan.legacyIds)) queries.push(db.delete(supplierSales).where(inArray(supplierSales.id, part)));
  if (plan.ledgerLines > 0) queries.push(db.delete(baljuoraSupplierLedger).where(eq(baljuoraSupplierLedger.supplierKey, plan.key)));
  // 공급사 센터 계정(로그인 세션·비밀번호 → 계정 → 사용자, 공급사 센터 계정 지우기와 같은 순서) → 공급사 줄
  for (const item of plan.accounts) {
    queries.push(db.delete(session).where(eq(session.userId, item.userId)));
    queries.push(db.delete(account).where(eq(account.userId, item.userId)));
    queries.push(db.delete(supplierAccounts).where(eq(supplierAccounts.id, item.id)));
    queries.push(db.delete(user).where(eq(user.id, item.userId)));
  }
  if (plan.supplierIds.length > 0) queries.push(db.delete(suppliers).where(inArray(suppliers.id, plan.supplierIds)));
  // 영구 삭제한 공급사 목록(같은 이름이 있으면 새 기록으로)
  const previous = await readDeletedSuppliers();
  const entry: DeletedSupplier = { name: plan.view.name, key: plan.key, supplierId: plan.view.supplierId, deletedAt, by: by ? by.slice(0, 120) : null, counts: { ...plan.view.counts } };
  queries.push(deletedSuppliersWrite([...previous.filter((item) => item.key !== plan.key), entry].slice(-200)));
  await db.batch(queries as unknown as Parameters<typeof db.batch>[0]);
  invalidateDeletedSuppliers();
  console.info(`[supplier-purge] deleted ${JSON.stringify({ name: plan.view.name, supplierId: plan.view.supplierId, total: plan.view.total, counts: plan.view.counts, keep: plan.view.keep, store: DELETED_SUPPLIERS_KEY })}`);
  return { ...plan.view, deletedAt };
}

/** 공급사 관리 > '삭제된 공급사' 탭 한 줄(2026-12-25) — 지운 기록은 PURGE_ITEMS 순서·이름으로, 0건은 뺌 */
export type DeletedSupplierView = {
  name: string;
  deletedAt: string;
  by: string | null;
  total: number;
  items: { key: PurgeItemKey; label: string; count: number }[];
};

/**
 * 영구 삭제한 공급사(최근에 지운 것부터). 읽기만 합니다.
 * 저장된 목록(supplier-deleted.ts)은 지운 순서대로라 뒤집고, 같은 때면 나중에 적힌 것을 앞에 둡니다.
 */
export async function listDeletedSuppliers(): Promise<DeletedSupplierView[]> {
  const stored = await readDeletedSuppliers();
  return stored
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.deletedAt.localeCompare(a.item.deletedAt) || b.index - a.index)
    .map(({ item }) => {
      const items = PURGE_ITEMS.map(([key, label]) => ({ key, label, count: item.counts[key] ?? 0 })).filter((row) => row.count > 0);
      return { name: item.name, deletedAt: item.deletedAt, by: item.by, total: items.reduce((sum, row) => sum + row.count, 0), items };
    });
}

/** 2026-12-08 관리자 요청 — 운영 배포 때 1회 지울 공급사 */
export const DEPLOY_PURGE_SUPPLIER = "브로식당";

/**
 * 운영 배포 때 1회(deploy-tasks.ts runOnce): 공급사 관리에 없어도(이미 지웠거나 이름이 조금 달라도) 이름 열쇠가 같은 기록을 모두 지우고
 * 영구 삭제 목록에 적습니다. 결과는 빌드 기록에 수만 남습니다.
 */
export async function runSupplierPurgeTask(name: string = DEPLOY_PURGE_SUPPLIER) {
  const result = await purgeSupplier({ name }, "운영 배포(관리자 요청)");
  const counts = Object.fromEntries(Object.entries(result.counts).filter(([, count]) => count > 0));
  return { name: result.name, suppliers: result.suppliers.length, total: result.total, counts, keep: result.keep };
}
