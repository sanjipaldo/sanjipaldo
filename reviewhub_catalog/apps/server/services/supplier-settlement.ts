// 공급사 정산 방식·정산 장부(2026-11-25 관리자 요청 "정산 시스템 2가지: 판매수수료 / 일반 도매").
// - 공급사마다 정산 방식(판매수수료 n% · 일반 도매(매입))과 지급 주기(주 정산 · 월 정산 · 매일 정산)를 둡니다. 저장은 마이그레이션 없이
//   baljuora_sync_store "supplier_settlement_settings" = { [공급사 id]: { type, commissionRate, cycle, weekStart(주 정산 월~일 "mon"·화~월 "tue", 2026-12-02 · 2026-12-07부터 수~화 "wed" … 일~토 "sun"), updatedAt, updatedBy } }.
//   저장한 적 없는 공급사는 공급사 센터 계정의 수수료율·주기(없으면 10% · 주 정산)와 판매수수료 방식으로 봅니다.
//   설정을 저장하면 공급사 센터 계정(있으면)의 수수료율·주기도 같은 값으로 맞춥니다.
// - 정산 장부는 발주오라 판매 줄(baljuora_sales_lines, 매출로 치는 상태만)을 공급사·날짜·상품별로 모읍니다:
//   판매·반품(두고푸드 공급가), 원가(발주오라 매입원가, 없으면 DB센터 원가) × 수량, 매입 배송비(100% 공급사 지급), 매출처가 낸 배송비.
// - 정산 기록(지급·수수료 상태)은 supplier_settlements에 기간 열쇠로 적습니다(주 정산 "w:<기간 첫날 — 월~일은 월요일, 화~월은 화요일>", 월 정산 "YYYY-MM", 매일 정산 "d:<판매일>",
//   수수료 "fee:YYYY-MM").
// - 실제로 보낸 금액(2026-11-30 관리자 요청 "우리가 입금한 금액과 DB센터 지급 합계가 다르다 — 재무 회계를 맞춰 주면 지급 완료를 누르겠다"):
//   지급 완료 때 관리자가 적은 입금액·입금일을 마이그레이션 없이 baljuora_sync_store "supplier_paid:<기록 열쇠>|<공급사 이름>"에 둡니다
//   (그때 계산한 지급 합계·기간 첫날도 함께 — 차이와 지난 정산까지 쌓인 차이를 셈). 지급 대기로 되돌리면 지웁니다.
import { and, eq, gte, inArray, like, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { SALES_EXCLUDED_STATUSES, cleanCsRequests, csRequestAmounts, csRequestDone, isRevenueStatus, purchaseEntryDate, seoulDateOf, seoulDayStartIso, supplierNameKey, type BaljuoraCsRequest } from "@repo/shared/baljuora-sales";
import type { SettlementShippingMode } from "@repo/shared/baljuora-dashboard";
import {
  DEFAULT_SETTLEMENT_SETTINGS,
  SETTLEMENT_START_DATE,
  addDays,
  DEFAULT_SUPPLIER_COMMISSION_RATE,
  SUPPLIER_PAID_KEY_PREFIX,
  SUPPLIER_GOODS_INVOICE_KEY_PREFIX,
  type GoodsInvoiceView,
  SUPPLIER_SETTLEMENT_STATUSES,
  cleanSettlementSettings,
  emptyLedger,
  settlementCycleOf,
  settlementPeriodFor,
  settlementRecordKey,
  weekStartOfPeriod,
  type SettlementLedger,
  type SettlementPeriod,
  type SettlementRecordKind,
  type SupplierSettlementCycle,
  type SupplierSettlementSettings,
  type SupplierSettlementState,
  type SupplierSettlementType,
  type FeeInvoiceState,
  type SupplierSettlementStatus
} from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSalesLines, baljuoraSyncStore, products, supplierAccounts, supplierSettlements, suppliers } from "../db/schema";
import { readPriorCs, settlementShippingMode } from "./sales-basis";
import { salesCsColumnsReady, salesPurchaseColumnReady } from "./sales-line-columns";
import { dailyBaljuoraPurchase, getSupplierLedgerMode, readSupplierAdjusts } from "./baljuora-supplier-ledger";
import { loadStatementIndex, type StatementIndex, type SupplierStatementRow } from "./supplier-statements";
import { periodOfRecordKey } from "@repo/shared/supplier-statement";
import { deletedSupplierKeys, isDeletedSupplierName } from "./supplier-deleted";

export const SETTLEMENT_SETTINGS_KEY = "supplier_settlement_settings";

type StoredSettlement = SupplierSettlementSettings & { updatedAt: string; updatedBy: string | null };

export type EffectiveSettlement = SupplierSettlementSettings & {
  supplierId: string | null;
  supplierName: string;
  registered: boolean; // DB센터 공급사 목록에 있는 이름인지
  explicit: boolean; // 정산 방식을 직접 저장했는지(아니면 계정 값·기본값)
  hasAccount: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
};

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

function isMissingTable(error: unknown, name: string) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => text.includes("no such table") && text.includes(name));
}

async function readStore(): Promise<Record<string, StoredSettlement>> {
  try {
    const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, SETTLEMENT_SETTINGS_KEY)).limit(1))[0];
    if (!row) return {};
    const parsed = JSON.parse(row.value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, StoredSettlement> : {};
  } catch (error) {
    if (isMissingTable(error, "baljuora_sync_store") || error instanceof SyntaxError) return {};
    throw error;
  }
}

async function writeStore(value: Record<string, StoredSettlement>) {
  const text = JSON.stringify(value);
  const now = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: SETTLEMENT_SETTINGS_KEY, value: text, updatedAt: now })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt: now } });
}

async function accountRows() {
  try {
    return await getDb().select({ supplierId: supplierAccounts.supplierId, commissionRate: supplierAccounts.commissionRate, settlementCycle: supplierAccounts.settlementCycle }).from(supplierAccounts);
  } catch (error) {
    if (isMissingTable(error, "supplier_accounts")) return [];
    throw error;
  }
}

export type SettlementDirectory = {
  byId: Map<string, EffectiveSettlement>;
  byName: Map<string, EffectiveSettlement>;
  /** 판매 줄의 공급사 이름 → 정산 방식(공급사 목록에 없는 이름·이름 없음은 기본값) */
  resolve: (supplierName: string | null | undefined) => EffectiveSettlement;
};

/** 모든 공급사의 정산 방식(저장한 값 → 공급사 센터 계정 값 → 기본값 판매수수료 10% · 주 정산) */
export async function loadSettlementDirectory(): Promise<SettlementDirectory> {
  const [stored, supplierRows, accounts] = await Promise.all([
    readStore(),
    getDb().select({ id: suppliers.id, name: suppliers.name }).from(suppliers),
    accountRows()
  ]);
  const accountById = new Map(accounts.map((row) => [row.supplierId, row]));
  const byId = new Map<string, EffectiveSettlement>();
  const byName = new Map<string, EffectiveSettlement>();
  for (const supplier of supplierRows) {
    const account = accountById.get(supplier.id);
    const base: SupplierSettlementSettings = {
      type: DEFAULT_SETTLEMENT_SETTINGS.type,
      commissionRate: account?.commissionRate ?? DEFAULT_SUPPLIER_COMMISSION_RATE,
      cycle: account ? settlementCycleOf(account.settlementCycle, "monthly") : DEFAULT_SETTLEMENT_SETTINGS.cycle,
      weekStart: "mon"
    };
    const saved = stored[supplier.id];
    const clean = saved ? cleanSettlementSettings(saved, base) : null;
    const effective: EffectiveSettlement = {
      ...(clean ?? base),
      supplierId: supplier.id,
      supplierName: supplier.name,
      registered: true,
      explicit: Boolean(clean),
      hasAccount: Boolean(account),
      updatedAt: clean ? saved.updatedAt ?? null : null,
      updatedBy: clean ? saved.updatedBy ?? null : null
    };
    byId.set(supplier.id, effective);
    byName.set(supplier.name, effective);
    byName.set(supplier.name.trim(), effective);
  }
  const resolve = (supplierName: string | null | undefined): EffectiveSettlement => {
    const name = String(supplierName ?? "").trim();
    return byName.get(name) ?? {
      ...DEFAULT_SETTLEMENT_SETTINGS,
      supplierId: null,
      supplierName: name || "(공급사 미지정)",
      registered: false,
      explicit: false,
      hasAccount: false,
      updatedAt: null,
      updatedBy: null
    };
  };
  return { byId, byName, resolve };
}

export async function effectiveSettlementFor(supplierId: string) {
  const directory = await loadSettlementDirectory();
  const found = directory.byId.get(supplierId);
  if (!found) fail("공급사를 찾을 수 없어요.", 404);
  return found;
}

/** 관리자: 공급사 정산 방식 저장(계정이 있으면 계정 수수료율·주기도 같게) */
export async function saveSupplierSettlementSettings(supplierId: string, input: unknown, updatedBy: string | null) {
  const current = await effectiveSettlementFor(supplierId);
  const next = cleanSettlementSettings(input, current);
  if (!next) fail("정산 방식·수수료율(0~100%)·지급 주기를 확인해 주세요.");
  const stored = await readStore();
  stored[supplierId] = { ...next, updatedAt: new Date().toISOString(), updatedBy: updatedBy ? updatedBy.slice(0, 120) : null };
  await writeStore(stored);
  if (current.hasAccount) {
    await getDb().update(supplierAccounts)
      .set({ commissionRate: next.commissionRate, settlementCycle: next.cycle, updatedAt: new Date().toISOString() })
      .where(eq(supplierAccounts.supplierId, supplierId));
  }
  console.info(`[supplier-settlement] ${supplierId.slice(0, 8)} → ${next.type} ${next.commissionRate}% ${next.cycle}${next.cycle === "weekly" ? ` ${next.weekStart ?? "mon"}` : ""}`);
  return effectiveSettlementFor(supplierId);
}

/** 공급사 센터 계정 화면에서 수수료율·주기만 바꿨을 때 저장한 정산 방식에도 같은 값을 적습니다(방식은 그대로). */
export async function syncStoredSettlementFromAccount(supplierId: string, input: { commissionRate?: number | null; settlementCycle?: SupplierSettlementCycle }) {
  const stored = await readStore();
  const saved = stored[supplierId];
  if (!saved) return;
  const next = cleanSettlementSettings({ type: saved.type, commissionRate: input.commissionRate ?? saved.commissionRate, cycle: input.settlementCycle ?? saved.cycle }, saved);
  if (!next) return;
  stored[supplierId] = { ...saved, ...next, updatedAt: new Date().toISOString() };
  await writeStore(stored);
}

// ── 정산 장부(발주오라 매입처관리대장과 같은 기록) ─────────────────────────────────────
// 2026-12-01 관리자 요청 "발주오라에서 받은 실제 매입 정산서(매입처관리대장)가 맞는 정산표 — 봄패밀리 11월 상품 292,300원 · 배송비 73,500원,
// 다른 공급사도 다 똑같이 · 정산 첫 시작은 2026년 11월":
// 발주오라 매입처관리대장은 발주(주문)한 때 '발주'(매입원가 × 주문 수량 + 매입 배송비)를 적고, 취소·반품·교환은 처리한 때 따로
// '취소'·'반품'(마이너스 = 상품 금액 + 배송비 환불 − 회수비)으로 적습니다. 예전 DB센터는 주문한 날에 남은 수량으로만 세어
// 10월 주문을 11월 5일에 반품한 금액(봄패밀리 광동메모리365 16,500원 + 배송비 3,500원)이 11월에서 빠지지 않았습니다.
// 이제 판매 줄 하나를 기록 여러 개로 나눕니다:
//  - 발주: 발주일(2026-12-01 두 번째 요청 "발주일 기준으로 주 정산" — 발주오라 매입처관리대장 '발주일자'·회계코드처럼 발주한 때,
//    책갈피 1.17.0이 읽은 발주 시각 purchasedAt, migration 042)에 주문 수량 그대로 — 판매 금액(공급가 × 수량)·원가 × 수량·매입 배송비·매출처가 낸 배송비.
//    아직 발주 전(발주 시각 칸이 비어 있고 상태가 주문접수)인 줄은 장부에 넣지 않고(취소돼도 없음), 발주 시각을 모르는 예전 줄은 주문일로 셉니다.
//  - 취소·반품·교환: 발주오라 요청(csJson, 완료된 요청만)마다 처리일(confirmedAt, 없으면 접수일 at — 한국 날짜)에 마이너스
//    (상품 금액은 발주오라 요청 금액, 없으면 단가 × 수량 · 배송비 = 취소는 환불만, 반품·교환은 환불 − 회수비 — 발주오라 화면 규칙)
//  - 요청을 읽지 못한 예전 줄(csJson 없음, 책갈피 1.13.0 전): 주문일에 남은 수량만큼 뺌(예전 계산, 배송비는 settlementShippingMode)
// 주문 동기화 기간 앞 달 줄의 새 요청(sales_prior_cs, 책갈피 1.13.1)도 처리일에 넣습니다(판매 줄 표의 예전 기록보다 새것이면 그것으로).
// 정산(관리자 공급사 정산·오늘 지급할 것·거래명세서·공급사 센터·정산서 메일·판매 수수료)은 정산 시작일(2026-11-01) 전 기록을 넣지 않습니다.

const L = baljuoraSalesLines;
// 원가: 발주오라 매입원가(주문 때 값) → 없거나 0원이면 DB센터 상품 원가 → 그래도 없으면 모름(null)
const unitCost = sql`coalesce(nullif(${L.unitCost}, 0), nullif(${products.costPrice}, 0))`;
const UNNAMED_SUPPLIER = "(공급사 미지정)";
// 처리일이 이 기간 안인 취소·반품을 찾을 때 볼 앞쪽 주문 기간(발주오라 반품은 보통 몇 주 안 — 넉넉히 1년 남짓)
const CS_LOOKBACK_DAYS = 400;
// 기간 앞에 주문했지만 이 기간에 발주한 줄을 찾을 때 볼 앞쪽 주문 기간(주말 주문은 월요일 발주 — 예약 주문까지 넉넉히 4달)
const PURCHASE_LOOKBACK_DAYS = 120;

export const revenueLines = (): SQL => sql`(${L.status} IS NULL OR lower(${L.status}) NOT IN (${sql.join(SALES_EXCLUDED_STATUSES.map((status) => sql`${status}`), sql`, `)}))`;

/**
 * 줄 하나의 배송비(공급사 매입 배송비·셀러에게 받은 매출 배송비) — 판매 현황 실매출·실매입과 같은 규칙
 * (sales-basis `settlementShippingMode`, 2026-11-29 "발주오라 = DB센터, 공급사 정산에 빵구 없이"):
 *  - exact(3차, 책갈피 1.13.0): 발주오라 취소·반품 요청의 배송비(환불 − 회수비)를 뺌(요청을 아직 읽지 않은 예전 줄은 그대로)
 *  - refund: 전량 취소·반품된 줄의 배송비 0원(2차 짐작 규칙)
 *  - plain: 그대로
 * 정산 장부는 2026-12-01부터 아래 기록(LedgerEntry)으로 셉니다 — 이 식은 판매 현황 쪽 계산에서 씁니다.
 */
export function lineShippingSql(column: typeof L.purchaseShippingFee | typeof L.salesShippingFee, mode: SettlementShippingMode): SQL<number> {
  if (mode === "exact") {
    const refund = column === L.salesShippingFee ? L.csSalesShipping : L.csPurchaseShipping;
    return sql<number>`(${column} - coalesce(${refund}, 0))`;
  }
  return mode === "refund" ? sql<number>`(case when ${L.netQuantity} > 0 then ${column} else 0 end)` : sql<number>`${column}`;
}

/** 정산 시작일(테스트는 바꿀 수 있음 — 기본 2026-11-01) */
let settlementStartOverride: string | null = null;
export function settlementStartDate() {
  return settlementStartOverride ?? SETTLEMENT_START_DATE;
}
/** 테스트용: 정산 시작일을 바꾸거나(null이면 되돌림) — 정산 시작일과 상관없는 예전 날짜 테스트에서만 씁니다. */
export function setSettlementStartForTest(date: string | null) {
  settlementStartOverride = date;
}

/**
 * 정산 장부 기록 하나(발주 또는 취소·반품·교환, cs = 종류를 모르는 요청, legacy = 요청을 읽지 못한 예전 줄의 '남은 수량으로 뺌',
 * adjust = 정산 조정 — 2026-12-04 발주오라 매입처관리대장 맞춤(auto)·관리자 정산서 수정(manual), `baljuora-supplier-ledger.ts`)
 */
export type LedgerEntryKind = "order" | "cancel" | "return" | "exchange" | "cs" | "legacy" | "adjust";
export type LedgerEntry = {
  kind: LedgerEntryKind;
  date: string; // 이 기록이 들어가는 날(발주 = 발주일(모르면 주문일), 취소·반품 = 처리일 — 한국 날짜)
  lineId: string;
  orderId: string | null;
  saleDate: string; // 주문일
  orderedAt: string | null;
  purchasedAt: string | null; // 발주 시각(ISO, 모르면 null)
  csAt: string | null; // 취소·반품 처리 시각(ISO)
  supplierName: string;
  sellerName: string | null;
  productKey: string;
  productId: string | null;
  productCode: string | null;
  productName: string;
  imageUrl: string | null;
  unitPrice: number;
  unitCost: number | null;
  quantity: number; // 발주 = 주문 수량, 취소·반품 = 그 요청 수량(늘 0 이상)
  saleAmount: number; // 발주: 공급가 × 주문 수량
  returnAmount: number; // 취소·반품: 매출 상품 금액(공급가 기준)
  costAmount: number; // 발주: 원가 × 주문 수량(원가를 모르면 0)
  costReturnAmount: number; // 취소·반품: 매입 상품 금액(원가 기준)
  shippingFee: number; // 발주: 매입 배송비 · 취소·반품: −(환불 − 회수비)
  shippingReceived: number; // 발주: 매출 배송비 · 취소·반품: −(환불 − 회수비)
  costMissing: boolean; // 원가를 모르는 발주(남은 수량이 있는 줄)
  /** 정산 조정(adjust)만: 물품 대금 바꾼 금액(+/−) — 판매·원가 쪽에 함께 들어가(+면 판매·원가, −면 취소·반품 쪽) 두 정산 방식 모두 지급이 그만큼 바뀜 */
  adjustAmount?: number;
  /** 정산 조정(adjust)만: auto = 발주오라 매입처관리대장 맞춤, manual = 관리자 정산서 수정 */
  adjustSource?: "auto" | "manual";
  /** 정산 조정(adjust)만: 관리자가 적은 까닭 */
  note?: string | null;
};

type EntryLine = {
  id: string;
  orderId: string | null;
  saleDate: string;
  orderedAt: string | null;
  status: string | null;
  supplierName: string;
  sellerName: string | null;
  productId: string | null;
  baljuoraProductId: string | null;
  productCode: string | null;
  productName: string;
  imageUrl: string | null;
  quantity: number;
  netQuantity: number;
  unitPrice: number;
  lineCost: number | null; // 판매 줄의 발주오라 매입원가(그대로)
  unitCost: number | null; // 계산에 쓰는 원가(발주오라 → DB센터 원가)
  salesShippingFee: number;
  purchaseShippingFee: number;
  cs: BaljuoraCsRequest[] | null; // null = 요청을 읽지 못한 예전 줄
  updatedAt: string | null;
  purchasedAt: string | null; // 발주 시각(ISO) · 'none' = 아직 발주 전 · null = 모름(예전 줄 · 042 전 DB)
};

function csRequestsOfJson(value: string | null | undefined): BaljuoraCsRequest[] | null {
  if (!value) return null;
  try {
    return cleanCsRequests(JSON.parse(value));
  } catch {
    return null;
  }
}

function supplierNameOf(value: string | null | undefined) {
  return String(value ?? "").trim() || UNNAMED_SUPPLIER;
}

function productKeyOf(line: Pick<EntryLine, "productId" | "baljuoraProductId" | "productName">) {
  return line.productId ?? (line.baljuoraProductId ? `bj:${line.baljuoraProductId}` : `name:${line.productName}`);
}

/** 취소·반품 요청이 들어가는 날: 처리일(confirmedAt) → 접수일(at) → 모르면 주문일(주문일보다 앞이면 주문일) */
export function csEntryDate(request: Pick<BaljuoraCsRequest, "confirmedAt" | "at">, saleDate: string) {
  const date = seoulDateOf(request.confirmedAt || request.at);
  return date && date > saleDate ? date : saleDate;
}

function csKindOf(type: string | null | undefined): LedgerEntryKind {
  const value = String(type ?? "").toLowerCase();
  return value === "cancel" || value === "return" || value === "exchange" ? value : "cs";
}

// basis: purchase = 공급사 정산(발주 = 발주일) · order = 판매 분석('두고푸드 수익 나눠 보기', 판매 현황처럼 발주 = 주문일)
type EntryRange = { from: string; to: string; mode: SettlementShippingMode; basis: "purchase" | "order" };

/** 판매 줄 하나 → 기간 안 기록(발주는 withOrder일 때만) */
function entriesOfLine(line: EntryLine, range: EntryRange, withOrder: boolean): LedgerEntry[] {
  // 발주가 들어가는 날: 공급사 정산은 발주일(아직 발주 전이면 장부에 아무것도 없음 — 발주 전에 취소된 줄도), 판매 분석은 주문일
  const orderDate = range.basis === "order" ? line.saleDate : purchaseEntryDate(line);
  if (orderDate === null) return [];
  const purchasedAt = line.purchasedAt && seoulDateOf(line.purchasedAt) ? line.purchasedAt : null;
  const base = {
    lineId: line.id,
    orderId: line.orderId,
    saleDate: line.saleDate,
    orderedAt: line.orderedAt,
    purchasedAt,
    supplierName: line.supplierName,
    sellerName: line.sellerName,
    productKey: productKeyOf(line),
    productId: line.productId && !line.productId.startsWith("bj:") ? line.productId : null,
    productCode: line.productCode,
    productName: line.productName,
    imageUrl: line.imageUrl,
    unitPrice: line.unitPrice,
    unitCost: line.unitCost
  };
  const inRangeDate = (date: string) => date >= range.from && date <= range.to;
  const entries: LedgerEntry[] = [];
  if (withOrder && inRangeDate(orderDate) && (line.quantity > 0 || line.purchaseShippingFee !== 0 || line.salesShippingFee !== 0)) {
    entries.push({
      ...base,
      kind: "order",
      date: orderDate,
      csAt: null,
      quantity: line.quantity,
      saleAmount: line.unitPrice * line.quantity,
      returnAmount: 0,
      costAmount: (line.unitCost ?? 0) * line.quantity,
      costReturnAmount: 0,
      shippingFee: line.purchaseShippingFee,
      shippingReceived: line.salesShippingFee,
      costMissing: line.unitCost === null && line.netQuantity > 0
    });
  }
  if (line.cs) {
    for (const request of line.cs) {
      if (!csRequestDone(request)) continue;
      const date = csEntryDate(request, line.saleDate);
      if (!inRangeDate(date)) continue;
      // 매입 금액: 발주오라 요청 금액(줄에 발주오라 매입원가가 있을 때) → 없으면 원가 × 수량(발주 기록과 같은 원가)
      const ownCost = (line.lineCost ?? 0) > 0;
      const amounts = csRequestAmounts(request, line.unitPrice, line.unitCost);
      const costReturnAmount = ownCost && request.purchase !== null ? request.purchase : Math.round((line.unitCost ?? 0) * request.quantity);
      entries.push({
        ...base,
        kind: csKindOf(request.type),
        date,
        csAt: request.confirmedAt || request.at || null,
        quantity: request.quantity,
        saleAmount: 0,
        returnAmount: amounts.salesGoods,
        costAmount: 0,
        costReturnAmount,
        shippingFee: -amounts.purchaseShipping,
        shippingReceived: -amounts.salesShipping,
        costMissing: false
      });
    }
  } else {
    // 예전 줄: 발주가 들어간 날(주문일·발주일)에 남은 수량만큼 뺌(배송비는 예전 규칙 — refund면 전량 취소·반품 줄의 배송비를 모두 뺌)
    const returned = Math.max(0, line.quantity - line.netQuantity);
    const refundShipping = range.mode === "refund" && line.netQuantity <= 0;
    if (inRangeDate(orderDate) && (returned > 0 || refundShipping)) {
      entries.push({
        ...base,
        kind: "legacy",
        date: orderDate,
        csAt: null,
        quantity: returned,
        saleAmount: 0,
        returnAmount: line.unitPrice * returned,
        costAmount: 0,
        costReturnAmount: (line.unitCost ?? 0) * returned,
        shippingFee: refundShipping ? -line.purchaseShippingFee : 0,
        shippingReceived: refundShipping ? -line.salesShippingFee : 0,
        costMissing: false
      });
    }
  }
  return entries;
}

type EntryQuery = { start: string; end: string; supplierName?: string; cutoff?: boolean; basis?: "purchase" | "order" };

/**
 * 정산 장부 기록(발주·취소·반품) — start~end에 들어가는 것만. cutoff(기본 켬)면 정산 시작일 전 기록은 뺍니다.
 * 판매 현황의 '두고푸드 수익 나눠 보기'는 cutoff 없이 · basis "order"(발주 = 주문일)로 씁니다(판매 분석은 정산 시작일·발주일과 상관없음).
 */
export async function loadLedgerEntries(query: EntryQuery): Promise<LedgerEntry[]> {
  const from = query.cutoff === false ? query.start : query.start < settlementStartDate() ? settlementStartDate() : query.start;
  const to = query.end;
  if (from > to) return [];
  const [mode, csReady, purchaseReady] = await Promise.all([settlementShippingMode(), salesCsColumnsReady(), salesPurchaseColumnReady()]);
  const basis = query.basis ?? "purchase";
  const supplier = query.supplierName === undefined ? null : query.supplierName.trim();
  const fields = {
    id: L.id,
    orderId: L.orderId,
    saleDate: L.saleDate,
    orderedAt: L.orderedAt,
    status: L.status,
    supplierName: L.supplierName,
    sellerName: L.sellerName,
    productId: L.productId,
    baljuoraProductId: L.baljuoraProductId,
    productCode: L.productCode,
    productName: L.productName,
    imageUrl: products.imageUrl,
    quantity: L.quantity,
    netQuantity: L.netQuantity,
    unitPrice: L.unitPrice,
    lineCost: L.unitCost,
    unitCost: sql<number | null>`${unitCost}`,
    salesShippingFee: L.salesShippingFee,
    purchaseShippingFee: L.purchaseShippingFee,
    updatedAt: L.updatedAt,
    ...(csReady ? { csJson: L.csJson } : {}),
    ...(purchaseReady ? { purchasedAt: L.purchasedAt } : {})
  };
  const supplierWhere = supplier === null ? [] : [sql`trim(coalesce(${L.supplierName}, '')) = ${supplier}`];
  const db = getDb();
  // 발주 시각 칸은 ISO(UTC)로 저장해 글자 비교로 기간을 거릅니다('none'은 숫자보다 뒤라 끝 시각 조건에서 빠짐).
  const purchaseFrom = seoulDayStartIso(from);
  const purchaseTo = seoulDayStartIso(addDays(to, 1));
  const [periodRows, purchasedRows, earlierRows, prior] = await Promise.all([
    // 이 기간에 주문한 줄(발주 + 같은 줄의 취소·반품 — 발주가 기간 뒤면 발주는 다음 기간에)
    db.select(fields).from(L).leftJoin(products, eq(products.id, L.productId))
      .where(and(gte(L.saleDate, from), lte(L.saleDate, to), revenueLines(), ...supplierWhere)),
    // 기간 앞에 주문했지만 이 기간에 발주한 줄(예: 10월 31일(토) 주문 → 11월 2일(월) 발주)
    purchaseReady && basis === "purchase"
      ? db.select(fields).from(L).leftJoin(products, eq(products.id, L.productId))
        .where(and(gte(L.saleDate, addDays(from, -PURCHASE_LOOKBACK_DAYS)), lt(L.saleDate, from), revenueLines(), gte(L.purchasedAt, purchaseFrom), lt(L.purchasedAt, purchaseTo), ...supplierWhere))
      : Promise.resolve([]),
    // 앞서 주문했는데 이 기간에 처리했을 수 있는 취소·반품이 있는 줄(요청을 읽은 줄만)
    csReady
      ? db.select(fields).from(L).leftJoin(products, eq(products.id, L.productId))
        .where(and(gte(L.saleDate, addDays(from, -CS_LOOKBACK_DAYS)), lte(L.saleDate, addDays(from, -1)), revenueLines(), sql`${L.csJson} is not null and ${L.csJson} <> '[]'`, ...supplierWhere))
      : Promise.resolve([]),
    csReady ? readPriorCs().catch(() => null) : Promise.resolve(null)
  ]);
  const toLine = (row: (typeof periodRows)[number]): EntryLine => ({
    id: row.id,
    orderId: row.orderId?.trim() || null,
    saleDate: row.saleDate,
    orderedAt: row.orderedAt,
    status: row.status,
    supplierName: supplierNameOf(row.supplierName),
    sellerName: row.sellerName,
    productId: row.productId,
    baljuoraProductId: row.baljuoraProductId,
    productCode: row.productCode,
    productName: row.productName,
    imageUrl: row.imageUrl ?? null,
    quantity: Number(row.quantity ?? 0),
    netQuantity: Number(row.netQuantity ?? 0),
    unitPrice: Number(row.unitPrice ?? 0),
    lineCost: row.lineCost === null || row.lineCost === undefined ? null : Number(row.lineCost),
    unitCost: row.unitCost === null || row.unitCost === undefined ? null : Number(row.unitCost),
    salesShippingFee: Number(row.salesShippingFee ?? 0),
    purchaseShippingFee: Number(row.purchaseShippingFee ?? 0),
    cs: csReady ? csRequestsOfJson((row as { csJson?: string | null }).csJson) : null,
    updatedAt: row.updatedAt ?? null,
    purchasedAt: purchaseReady ? (row as { purchasedAt?: string | null }).purchasedAt ?? null : null
  });
  // 앞 달 취소·반품 기록(주문 동기화 기간 앞 달, 판매 줄 표의 예전 기록보다 새것이면 그 요청으로)
  const priorById = new Map((prior?.lines ?? []).map((line) => [line.id, line]));
  const freshCs = (line: EntryLine) => {
    const item = priorById.get(line.id);
    if (!item || !prior || (line.updatedAt && prior.at <= line.updatedAt)) return line;
    return { ...line, cs: cleanCsRequests(item.cs) ?? line.cs };
  };
  const range: EntryRange = { from, to, mode, basis };
  const entries: LedgerEntry[] = [];
  const seen = new Set<string>();
  // 앞서 주문한 줄도 발주는 발주일로 거릅니다(발주가 기간 안이면 넣음 — 주문일로 세는 예전 줄은 기간 앞이라 빠짐).
  for (const row of [...periodRows, ...purchasedRows, ...earlierRows]) {
    if (seen.has(row.id)) continue;
    const line = freshCs(toLine(row));
    seen.add(line.id);
    entries.push(...entriesOfLine(line, range, true));
  }
  // 판매 줄 표에서 못 찾은 앞 달 줄(표의 요청 기록이 비어 있던 줄 등): 취소·반품 기록만
  const priorOnly = (prior?.lines ?? []).filter((item) => !seen.has(item.id) && item.saleDate < from && isRevenueStatus(item.status)
    && (supplier === null || supplierNameOf(item.supplierName) === supplierNameOf(supplier)));
  if (priorOnly.length > 0) {
    const ids = [...new Set(priorOnly.map((item) => item.productId).filter((id): id is string => Boolean(id)))];
    const productRows = ids.length > 0 ? await db.select({ id: products.id, costPrice: products.costPrice, imageUrl: products.imageUrl }).from(products).where(inArray(products.id, ids)) : [];
    const productById = new Map(productRows.map((row) => [row.id, row]));
    for (const item of priorOnly) {
      const product = item.productId ? productById.get(item.productId) : undefined;
      const lineCost = item.unitCost && item.unitCost > 0 ? item.unitCost : null;
      const fallbackCost = product?.costPrice && product.costPrice > 0 ? product.costPrice : null;
      entries.push(...entriesOfLine({
        id: item.id,
        orderId: item.orderId?.trim() || null,
        saleDate: item.saleDate,
        orderedAt: null,
        status: item.status,
        supplierName: supplierNameOf(item.supplierName),
        sellerName: item.sellerName,
        productId: item.productId,
        baljuoraProductId: item.baljuoraProductId,
        productCode: null,
        productName: item.productName,
        imageUrl: product?.imageUrl ?? null,
        quantity: item.quantity,
        netQuantity: item.netQuantity,
        unitPrice: item.unitPrice,
        lineCost,
        unitCost: lineCost ?? fallbackCost,
        salesShippingFee: 0,
        purchaseShippingFee: 0,
        cs: cleanCsRequests(item.cs) ?? [],
        updatedAt: prior?.at ?? null,
        purchasedAt: item.purchasedAt ?? null
      }, range, false));
    }
  }
  // 정산 조정(2026-12-04): 공급사 정산(basis purchase)만 — 판매 분석에는 넣지 않음
  if (basis === "purchase") entries.push(...await adjustEntries(entries, { from, to, supplier }));
  // 영구 삭제한 공급사(2026-12-08, supplier-purge.ts): 발주오라 주문 줄은 남아 있어도 정산 장부에는 넣지 않음
  // (정산 표·오늘 지급할 것·정산 메일·거래명세서·판매 수수료·공급사 센터 모두 이 장부를 씀)
  const deleted = await deletedSupplierKeys();
  const kept = deleted.size === 0 ? entries : entries.filter((entry) => !isDeletedSupplierName(deleted, entry.supplierName));
  const timeOf = (entry: LedgerEntry) => String(entry.kind === "order" ? entry.purchasedAt ?? entry.orderedAt ?? "" : entry.csAt ?? "");
  return kept.sort((first, second) => first.date.localeCompare(second.date)
    || (first.kind === "order" ? 0 : first.kind === "adjust" ? 2 : 1) - (second.kind === "order" ? 0 : second.kind === "adjust" ? 2 : 1)
    || timeOf(first).localeCompare(timeOf(second))
    || first.lineId.localeCompare(second.lineId));
}

export const ADJUST_PRODUCT_NAME = "정산 조정";
export const MANUAL_ADJUST_PRODUCT_NAME = "정산 조정(수정)";

/** 정산 조정 기록 하나(물품 대금 차이는 +면 판매·원가, −면 취소·반품 쪽으로 — 판매 − 취소·반품 = 순매출이 그대로 맞음) */
function adjustEntry(input: { date: string; supplierName: string; goods: number; shipping: number; source: "auto" | "manual"; note?: string | null; key: string }): LedgerEntry {
  const plus = Math.max(0, input.goods);
  const minus = Math.max(0, -input.goods);
  return {
    kind: "adjust",
    date: input.date,
    lineId: input.key,
    orderId: null,
    saleDate: input.date,
    orderedAt: null,
    purchasedAt: null,
    csAt: null,
    supplierName: input.supplierName,
    sellerName: null,
    productKey: input.source === "auto" ? "adjust" : "adjust:manual",
    productId: null,
    productCode: null,
    productName: input.source === "auto" ? ADJUST_PRODUCT_NAME : MANUAL_ADJUST_PRODUCT_NAME,
    imageUrl: null,
    unitPrice: 0,
    unitCost: null,
    quantity: 0,
    saleAmount: plus,
    returnAmount: minus,
    costAmount: plus,
    costReturnAmount: minus,
    shippingFee: input.shipping,
    shippingReceived: 0,
    costMissing: false,
    adjustAmount: input.goods,
    adjustSource: input.source,
    note: input.note ?? null
  };
}

/** 정산서 수정(고친 금액) 기록 하나 — 정산서 미리보기에서 날짜와 상관없이 그 정산 기록에 더할 때(2026-12-07) */
export function manualAdjustEntry(input: { date: string; supplierName: string; goods: number; shipping: number; recordKey: string; note?: string | null }): LedgerEntry {
  return adjustEntry({ date: input.date, supplierName: input.supplierName, goods: input.goods, shipping: input.shipping, source: "manual", note: input.note ?? null, key: `adjust:manual:${input.recordKey}` });
}

/** 기록 하나가 공급사 지급(물품 대금 + 배송비)에 더하는 금액 — 판매수수료 = 판매 금액, 일반 도매 = 원가 */
function payoutOfEntry(entry: LedgerEntry, type: SupplierSettlementType) {
  const goods = type === "wholesale" ? entry.costAmount - entry.costReturnAmount : entry.saleAmount - entry.returnAmount;
  return goods + entry.shippingFee;
}

/**
 * 정산 조정 기록(2026-12-04):
 *  ① auto — 발주오라 매입처관리대장을 끝까지 읽은 매입처·날짜마다 '발주오라 매입 − DB센터 지급'(맞춤 방식이 발주오라일 때)
 *  ② manual — 관리자가 정산서를 고친 금액을 그 정산 기간 마지막 날에
 */
async function adjustEntries(entries: LedgerEntry[], range: { from: string; to: string; supplier: string | null }): Promise<LedgerEntry[]> {
  const result: LedgerEntry[] = [];
  try {
    const mode = await getSupplierLedgerMode();
    if (mode === "baljuora") {
      const onlyKey = range.supplier === null ? null : supplierNameKey(range.supplier);
      const baljuora = await dailyBaljuoraPurchase(range.from, range.to, onlyKey);
      if (baljuora.covered.size > 0) {
        const directory = await loadSettlementDirectory();
        const registeredByKey = new Map<string, string>();
        for (const name of directory.byName.keys()) if (!registeredByKey.has(supplierNameKey(name))) registeredByKey.set(supplierNameKey(name), name.trim());
        // 이름 열쇠 → 날짜 → DB센터 지급 · 이름(그 열쇠의 가장 많은 이름)
        const ours = new Map<string, Map<string, number>>();
        const names = new Map<string, Map<string, number>>();
        for (const entry of entries) {
          if (entry.supplierName === UNNAMED_SUPPLIER) continue;
          const key = supplierNameKey(entry.supplierName);
          if (!baljuora.covered.has(key)) continue;
          const byDate = ours.get(key) ?? new Map<string, number>();
          byDate.set(entry.date, (byDate.get(entry.date) ?? 0) + payoutOfEntry(entry, directory.resolve(entry.supplierName).type));
          ours.set(key, byDate);
          const counts = names.get(key) ?? new Map<string, number>();
          counts.set(entry.supplierName, (counts.get(entry.supplierName) ?? 0) + 1);
          names.set(key, counts);
        }
        for (const [key, cover] of baljuora.covered) {
          const from = cover.from > range.from ? cover.from : range.from;
          const to = cover.to < range.to ? cover.to : range.to;
          if (from > to) continue;
          const theirs = baljuora.sums.get(key) ?? new Map<string, number>();
          const mine = ours.get(key) ?? new Map<string, number>();
          const counts = names.get(key);
          const supplierName = counts ? [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0] : registeredByKey.get(key) ?? cover.name;
          if (range.supplier !== null && supplierNameOf(supplierName) !== supplierNameOf(range.supplier) && supplierNameKey(supplierName) !== supplierNameKey(range.supplier)) continue;
          const dates = new Set([...theirs.keys(), ...mine.keys()]);
          for (const date of [...dates].sort()) {
            if (date < from || date > to) continue;
            const delta = Math.round((theirs.get(date) ?? 0) - (mine.get(date) ?? 0));
            if (delta === 0) continue;
            result.push(adjustEntry({ date, supplierName: range.supplier ?? supplierName, goods: delta, shipping: 0, source: "auto", key: `adjust:auto:${key}:${date}` }));
          }
        }
      }
    }
    const manual = await readSupplierAdjusts();
    // 정산서 기간(2026-12-07): 고친 금액은 그 정산 기록에 들어가는 마지막 날(정산서 끝날 · 날짜를 넘겨준 기록은 남은 마지막 날)에 더합니다.
    const statements = manual.length > 0 ? await loadStatementIndex() : null;
    const statementDirectory = statements && statements.rows.length > 0 ? await loadSettlementDirectory() : null;
    for (const item of manual) {
      const period = payoutPeriodOfKey(item.recordKey);
      if (!period) continue;
      let date = period.end;
      if (statements && statementDirectory && statements.bySupplier.has(supplierNameOf(item.supplierName))) {
        const span = recordSpanOf(statements, statementDirectory.resolve(supplierNameOf(item.supplierName)), supplierNameOf(item.supplierName), item.recordKey);
        if (span) date = span.days[span.days.length - 1] ?? span.end;
      }
      if (date < range.from || date > range.to) continue;
      if (range.supplier !== null && supplierNameOf(item.supplierName) !== supplierNameOf(range.supplier)) continue;
      result.push(adjustEntry({ date, supplierName: supplierNameOf(item.supplierName), goods: item.goodsDelta, shipping: item.shippingDelta, source: "manual", note: item.reason, key: `adjust:manual:${item.recordKey}` }));
    }
  } catch (error) {
    // 맞춤 자료를 못 읽어도 정산 장부는 DB센터 계산으로 보여 줌(서버 기록만)
    console.warn("[supplier-settlement] 정산 조정 기록을 읽지 못했어요", error instanceof Error ? error.message : String(error));
  }
  return result;
}

export type LedgerRow = SettlementLedger & {
  quantity: number;
  netQuantity: number;
  returnQuantity: number;
  orders: number;
  /** 발주오라 매입처관리대장 맞춤으로 더한 물품 대금(+/−, 2026-12-04) */
  autoAdjust: number;
  /** 관리자 정산서 수정으로 바꾼 물품 대금(+/−) */
  manualAdjust: number;
  /** 관리자 정산서 수정으로 바꾼 배송비(+/−) */
  manualShipping: number;
};

type LedgerAcc = {
  saleAmount: number;
  returnAmount: number;
  costGross: number;
  costReturnAmount: number;
  costMissing: number;
  shippingFee: number;
  shippingReceived: number;
  quantity: number;
  returnQuantity: number;
  orders: Set<string>;
  autoAdjust: number;
  manualAdjust: number;
  manualShipping: number;
};

function newAcc(): LedgerAcc {
  return { saleAmount: 0, returnAmount: 0, costGross: 0, costReturnAmount: 0, costMissing: 0, shippingFee: 0, shippingReceived: 0, quantity: 0, returnQuantity: 0, orders: new Set(), autoAdjust: 0, manualAdjust: 0, manualShipping: 0 };
}

function addEntry(acc: LedgerAcc, entry: LedgerEntry) {
  if (entry.kind === "adjust") {
    acc.saleAmount += entry.saleAmount;
    acc.costGross += entry.costAmount;
    acc.returnAmount += entry.returnAmount;
    acc.costReturnAmount += entry.costReturnAmount;
    acc.shippingFee += entry.shippingFee;
    if (entry.adjustSource === "manual") {
      acc.manualAdjust += entry.adjustAmount ?? 0;
      acc.manualShipping += entry.shippingFee;
    } else acc.autoAdjust += entry.adjustAmount ?? 0;
    return;
  }
  if (entry.kind === "order") {
    acc.saleAmount += entry.saleAmount;
    acc.costGross += entry.costAmount;
    acc.quantity += entry.quantity;
    acc.orders.add(entry.orderId ?? entry.lineId);
    if (entry.costMissing) acc.costMissing += 1;
  } else {
    acc.returnAmount += entry.returnAmount;
    acc.costReturnAmount += entry.costReturnAmount;
    acc.returnQuantity += entry.quantity;
  }
  acc.shippingFee += entry.shippingFee;
  acc.shippingReceived += entry.shippingReceived;
}

function finishAcc(acc: LedgerAcc): LedgerRow {
  return {
    saleAmount: acc.saleAmount,
    returnAmount: acc.returnAmount,
    netAmount: acc.saleAmount - acc.returnAmount,
    costAmount: acc.costGross - acc.costReturnAmount,
    costReturnAmount: acc.costReturnAmount,
    costMissing: acc.costMissing,
    shippingFee: acc.shippingFee,
    shippingReceived: acc.shippingReceived,
    quantity: acc.quantity,
    netQuantity: acc.quantity - acc.returnQuantity,
    returnQuantity: acc.returnQuantity,
    orders: acc.orders.size,
    autoAdjust: acc.autoAdjust,
    manualAdjust: acc.manualAdjust,
    manualShipping: acc.manualShipping
  };
}

/** 기록들을 열쇠별로 모은 장부 */
function groupLedger<K>(entries: LedgerEntry[], keyOf: (entry: LedgerEntry) => K) {
  const groups = new Map<K, LedgerAcc>();
  for (const entry of entries) {
    const key = keyOf(entry);
    const acc = groups.get(key) ?? newAcc();
    addEntry(acc, entry);
    groups.set(key, acc);
  }
  return new Map([...groups.entries()].map(([key, acc]) => [key, finishAcc(acc)]));
}

/** 기록들의 합계 장부 */
export function ledgerOfEntries(entries: LedgerEntry[]): LedgerRow {
  const acc = newAcc();
  for (const entry of entries) addEntry(acc, entry);
  return finishAcc(acc);
}

export function emptyLedgerRow(): LedgerRow {
  return { ...emptyLedger(), quantity: 0, netQuantity: 0, returnQuantity: 0, orders: 0, autoAdjust: 0, manualAdjust: 0, manualShipping: 0 };
}

/** 장부에 무엇이든 있는지(발주·취소·반품·배송비) — 취소·반품만 있는 기간도 정산에 보입니다. */
export function ledgerHasActivity(row: LedgerRow) {
  return row.quantity > 0 || row.returnQuantity > 0 || row.saleAmount !== 0 || row.returnAmount !== 0 || row.costAmount !== 0 || row.shippingFee !== 0
    || (row.autoAdjust ?? 0) !== 0 || (row.manualAdjust ?? 0) !== 0 || (row.manualShipping ?? 0) !== 0;
}

/** 한 공급사의 날짜별 장부 */
export async function supplierLedgerByDay(supplierName: string, start: string, end: string) {
  const entries = await loadLedgerEntries({ start, end, supplierName });
  return groupLedger(entries, (entry) => entry.date);
}

/** 기록들을 상품별로 모은 장부(썸네일 포함) */
function productLedgerOf(entries: LedgerEntry[]) {
  const info = new Map<string, Pick<LedgerEntry, "productId" | "productCode" | "productName" | "imageUrl">>();
  for (const entry of entries) {
    const known = info.get(entry.productKey);
    if (!known || (entry.kind === "order" && !known.imageUrl)) info.set(entry.productKey, { productId: entry.productId ?? known?.productId ?? null, productCode: entry.productCode ?? known?.productCode ?? null, productName: entry.productName, imageUrl: entry.imageUrl ?? known?.imageUrl ?? null });
  }
  return [...groupLedger(entries, (entry) => entry.productKey).entries()].map(([key, row]) => {
    const meta = info.get(key)!;
    return { key, productId: meta.productId, productCode: meta.productCode, productName: meta.productName, imageUrl: meta.imageUrl, ...row };
  });
}

/** 한 공급사의 상품별 장부(썸네일 포함) */
export async function supplierLedgerByProduct(supplierName: string, start: string, end: string) {
  return productLedgerOf(await loadLedgerEntries({ start, end, supplierName }));
}

/**
 * 한 공급사의 판매 장부(공급사 센터 '판매 현황', 2026-12-08 관리자 요청 "공급사는 자기네가 공급한 상품의 판매 내용만 보이게"):
 * 주문일 기준(발주 = 주문일) · 취소·반품은 처리한 날 · 정산 조정 없음 — 정산(발주일 기준)이 아니라 '언제 주문이 들어왔나'로 봅니다.
 * 정산 시작일 전 기록은 빼요(공급사 화면 판매·정산과 같음). 합계 · 날짜별 · 상품별을 기록 한 번 읽어 함께 돌려줍니다.
 */
export async function supplierOrderLedger(supplierName: string, start: string, end: string) {
  const entries = await loadLedgerEntries({ start, end, supplierName, basis: "order" });
  // 주문 상품 줄 수(발주 기록 하나 = 주문 상품 줄 하나 — 최근 7일 주문 현황 숫자와 같은 단위)
  const linesBy = (keyOf: (entry: LedgerEntry) => string) => {
    const map = new Map<string, number>();
    for (const entry of entries) if (entry.kind === "order") map.set(keyOf(entry), (map.get(keyOf(entry)) ?? 0) + 1);
    return map;
  };
  const productLines = linesBy((entry) => entry.productKey);
  return {
    total: ledgerOfEntries(entries),
    lines: entries.filter((entry) => entry.kind === "order").length,
    byDay: groupLedger(entries, (entry) => entry.date),
    linesByDay: linesBy((entry) => entry.date),
    byProduct: productLedgerOf(entries).map((row) => ({ ...row, lines: productLines.get(row.key) ?? 0 }))
  };
}

/** 하루 세부내역 한 줄: 같은 상품·같은 단가끼리 모은 판매(공급사 센터 '세부내역 보기') */
export type SupplierDayLine = {
  key: string;
  productId: string | null;
  productCode: string | null;
  productName: string;
  imageUrl: string | null;
  unitPrice: number | null; // 일반 도매 = 공급가(원가, 모르면 null), 판매수수료 = 판매 단가
  quantity: number; // 그날 주문 수량
  netQuantity: number; // 주문 − 그날 처리한 취소·반품
  returnQuantity: number; // 그날 처리한 취소·반품(앞서 주문한 것 포함)
  saleAmount: number; // 단가 × 주문 수량
  returnAmount: number; // 그날 처리한 취소·반품 금액
  netAmount: number; // 판매 − 취소·반품(날짜 카드 '공급 금액(반품 뺌)'·'순매출'과 같은 계산)
  shippingFee: number; // 공급사 매입 배송비(100% 지급, 취소·반품 환불 − 회수비를 뺌)
  orders: number;
  costMissing: boolean; // 일반 도매인데 공급가(원가)를 모르는 줄
  /** 정산 조정 줄(2026-12-04): 수량·단가 없이 물품 대금 차이(netAmount, +/−)와 배송비 차이(shippingFee)만 */
  adjust?: boolean;
};

/**
 * 한 공급사의 하루 정산 기록을 상품·단가별로 모읍니다(2026-11-26 관리자 요청: 판매·정산 달력 날짜 '세부내역 보기').
 * - 일반 도매: 공급가(원가)로만 묶고 계산합니다. 두고푸드 판매가·판매 금액은 내보내지 않습니다(공급사에게 보내지 않음).
 * - 판매수수료: 판매 단가(두고푸드 공급가)로 묶습니다.
 * 그날 주문한 것 + 그날 처리한 취소·반품(앞서 주문한 것 포함)이라 줄을 모두 더하면 같은 날 장부(supplierLedgerByDay) 금액과 같습니다.
 */
export async function supplierDayLines(supplierName: string, date: string, type: SupplierSettlementType): Promise<SupplierDayLine[]> {
  const wholesale = type === "wholesale";
  const entries = await loadLedgerEntries({ start: date, end: date, supplierName });
  const groups = new Map<string, { meta: LedgerEntry; unit: number | null; acc: LedgerAcc }>();
  for (const entry of entries) {
    const unit = wholesale ? entry.unitCost : entry.unitPrice;
    const key = `${entry.productKey}|${unit ?? "-"}`;
    const group = groups.get(key) ?? { meta: entry, unit, acc: newAcc() };
    if (entry.kind === "order" && group.meta.kind !== "order") group.meta = entry;
    addEntry(group.acc, entry);
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, group]) => {
    const row = finishAcc(group.acc);
    const unitPrice = group.unit === null || group.unit === undefined ? null : Number(group.unit);
    return {
      key,
      productId: group.meta.productId,
      productCode: group.meta.productCode,
      productName: group.meta.productName,
      imageUrl: group.meta.imageUrl,
      unitPrice,
      quantity: row.quantity,
      netQuantity: row.netQuantity,
      returnQuantity: row.returnQuantity,
      saleAmount: wholesale ? row.costAmount + row.costReturnAmount : row.saleAmount,
      returnAmount: wholesale ? row.costReturnAmount : row.returnAmount,
      netAmount: wholesale ? row.costAmount : row.netAmount,
      shippingFee: row.shippingFee,
      orders: row.orders,
      costMissing: wholesale && unitPrice === null && row.netQuantity > 0 && group.meta.kind !== "adjust",
      ...(group.meta.kind === "adjust" ? { adjust: true } : {})
    };
  }).sort((first, second) => second.netAmount - first.netAmount || second.quantity - first.quantity || first.productName.localeCompare(second.productName, "ko"));
}

/** 공급사별 장부(이름 없는 판매는 "(공급사 미지정)") — 판매 분석(cutoff false)은 basis "order"로 */
export async function ledgerBySupplier(start: string, end: string, options: { cutoff?: boolean; basis?: "purchase" | "order" } = {}) {
  const entries = await loadLedgerEntries({ start, end, cutoff: options.cutoff, basis: options.basis });
  return groupLedger(entries, (entry) => entry.supplierName);
}

/** 공급사·날짜별 장부(주 정산 목록용) */
export async function ledgerBySupplierDay(start: string, end: string) {
  const entries = await loadLedgerEntries({ start, end });
  const rows = groupLedger(entries, (entry) => `${entry.supplierName}\u0000${entry.date}`);
  return [...rows.entries()].map(([key, row]) => {
    const cut = key.indexOf("\u0000");
    return { supplierName: key.slice(0, cut), date: key.slice(cut + 1), ...row };
  });
}

/** 공급사별 장부 + 공급사·날짜별 장부를 한 번에(같은 기록을 두 번 읽지 않음 — 공급사 정산 '기간 직접 고르기', 2026-12-07) */
export async function ledgerBySupplierWithDays(start: string, end: string) {
  const entries = await loadLedgerEntries({ start, end });
  const bySupplier = groupLedger(entries, (entry) => entry.supplierName);
  const byDay = [...groupLedger(entries, (entry) => `${entry.supplierName}\u0000${entry.date}`).entries()].map(([key, row]) => {
    const cut = key.indexOf("\u0000");
    return { supplierName: key.slice(0, cut), date: key.slice(cut + 1), ...row };
  });
  return { bySupplier, byDay };
}

export function sumLedgers(rows: Iterable<LedgerRow>) {
  const total = emptyLedgerRow();
  for (const row of rows) {
    total.saleAmount += row.saleAmount;
    total.returnAmount += row.returnAmount;
    total.netAmount += row.netAmount;
    total.costAmount += row.costAmount;
    total.costReturnAmount += row.costReturnAmount;
    total.costMissing += row.costMissing;
    total.shippingFee += row.shippingFee;
    total.shippingReceived += row.shippingReceived;
    total.quantity += row.quantity;
    total.netQuantity += row.netQuantity;
    total.returnQuantity += row.returnQuantity;
    total.orders += row.orders;
    total.autoAdjust += row.autoAdjust ?? 0;
    total.manualAdjust += row.manualAdjust ?? 0;
    total.manualShipping += row.manualShipping ?? 0;
  }
  return total;
}

// ── 정산서 기간(2026-12-07 '정산서 발급' — 판매 날짜를 직접 정한 정산서) ─────────────────────────────
/** 정산서 기간을 반영한 정산 기록 하나의 판매 날짜(정해진 기간과 같으면 recordSpanOf가 null) */
export type RecordSpan = {
  recordKey: string;
  /** 이 기록에 들어가는 판매 날짜(정산 시작일 뒤, 오름차순) */
  days: string[];
  /** 화면·거래명세서 기간: 정산서 기간, 정산서가 없으면 정해진 기간 중 이 기록에 남은 날 */
  start: string;
  end: string;
  /** 기간 밖에서 넘어온 날(앞 정산서가 빠뜨린 날) */
  extraDays: string[];
  payoutFrom: string;
  payoutTo: string;
  statement: SupplierStatementRow | null;
};

/** 공급사의 정산서 때문에 정해진 기간과 달라진 정산 기록이면 그 판매 날짜, 아니면 null(예전 그대로 계산) */
export function recordSpanOf(index: StatementIndex, settings: Pick<SupplierSettlementSettings, "cycle" | "weekStart">, supplierName: string, recordKey: string): RecordSpan | null {
  const ownership = index.ownership(supplierName, settings);
  if (!ownership || !ownership.changed(recordKey)) return null;
  const regular = periodOfRecordKey(recordKey);
  if (!regular) return null;
  const startDate = settlementStartDate();
  const days = ownership.ownedDays(recordKey).filter((day) => day >= startDate);
  const statement = index.statement(recordKey, supplierName);
  let start: string;
  let end: string;
  if (statement) {
    start = statement.from;
    end = statement.to;
  } else {
    const inWindow = days.filter((day) => day >= regular.start && day <= regular.end);
    start = inWindow[0] ?? (regular.start < startDate ? startDate : regular.start);
    end = inWindow[inWindow.length - 1] ?? regular.end;
  }
  return {
    recordKey,
    days,
    start,
    end,
    extraDays: days.filter((day) => day < start || day > end),
    payoutFrom: statement?.payoutFrom ?? regular.payoutStart,
    payoutTo: statement?.payoutTo ?? regular.payoutEnd,
    statement
  };
}

/** 한 공급사의 정해진 날짜들 장부 기록(정산서 기간 — 날짜가 띄엄띄엄이어도 됨) */
export async function ownedEntries(supplierName: string, days: string[]): Promise<LedgerEntry[]> {
  if (days.length === 0) return [];
  const sorted = [...new Set(days)].sort();
  const set = new Set(sorted);
  const entries = await loadLedgerEntries({ start: sorted[0], end: sorted[sorted.length - 1], supplierName });
  return entries.filter((entry) => set.has(entry.date));
}

/** 한 공급사의 정해진 날짜들 장부 합계 */
export async function ownedLedger(supplierName: string, days: string[]): Promise<LedgerRow> {
  return days.length === 0 ? emptyLedgerRow() : ledgerOfEntries(await ownedEntries(supplierName, days));
}

/** 판매 수수료를 정산서마다 세금계산서로 청구한 날(월 판매 수수료에서 뺌): 공급사 이름 → 날짜 */
export function feeBilledDaysOf(index: StatementIndex) {
  const result = new Map<string, Set<string>>();
  for (const row of index.rows) {
    if (!row.fee || row.fee.days.length === 0) continue;
    const name = row.supplierName.trim();
    const set = result.get(name) ?? new Set<string>();
    for (const day of row.fee.days) set.add(day);
    result.set(name, set);
  }
  return result;
}

/** 날짜별 장부에서 start~end만 더하기 */
export function ledgerBetween(byDay: Map<string, LedgerRow>, start: string, end: string) {
  return sumLedgers([...byDay.entries()].filter(([date]) => date >= start && date <= end).map(([, row]) => row));
}

// ── 정산 기록(지급·수수료 상태) ──────────────────────────────────────────────

export type SettlementRecord = typeof supplierSettlements.$inferSelect;

export function recordState(row: SettlementRecord | undefined): SupplierSettlementState | null {
  if (!row) return null;
  return {
    month: row.month,
    status: SUPPLIER_SETTLEMENT_STATUSES.includes(row.status as SupplierSettlementStatus) ? row.status as SupplierSettlementStatus : "pending",
    saleAmount: row.saleAmount,
    commission: row.commission,
    payoutAmount: row.payoutAmount,
    commissionRate: row.commissionRate,
    paidAt: row.paidAt,
    doneAt: row.doneAt,
    memo: row.memo,
    updatedAt: row.updatedAt
  };
}

/** 기록 열쇠들로 읽기(표가 없으면 빈 값 — 운영 배포 전 미리보기) */
export async function settlementRecords(keys: string[], supplierName?: string) {
  const wanted = [...new Set(keys.filter(Boolean))];
  const result = new Map<string, SettlementRecord>();
  if (wanted.length === 0) return result;
  try {
    const conditions = [inArray(supplierSettlements.month, wanted)];
    if (supplierName !== undefined) conditions.push(eq(supplierSettlements.supplierName, supplierName));
    const rows = await getDb().select().from(supplierSettlements).where(and(...conditions));
    for (const row of rows) result.set(`${row.supplierName}|${row.month}`, row);
  } catch (error) {
    if (!isMissingTable(error, "supplier_settlements")) throw error;
  }
  return result;
}

/** 판매 수수료 세금계산서(두고푸드 → 공급사) 발행 기록("inv:YYYY-MM", 발행하면 status "done") */
export function invoiceState(row: SettlementRecord | undefined): FeeInvoiceState {
  if (!row || row.status !== "done") return { issued: false, issuedAt: null, amount: null };
  return { issued: true, issuedAt: row.doneAt ?? row.updatedAt ?? null, amount: row.commission };
}

/** 공급사 세금계산서 정보(공급받는자): 공급사 관리의 매입처명·사업자등록번호·대표자·주소·이메일 */
export type SupplierTaxProfile = { id: string; name: string; businessNumber: string; representative: string; address: string; email: string };

export async function supplierTaxProfiles() {
  const rows = await getDb().select({ id: suppliers.id, name: suppliers.name, businessNumber: suppliers.businessNumber, representative: suppliers.representative, address: suppliers.address, email: suppliers.email }).from(suppliers);
  const byId = new Map<string, SupplierTaxProfile>();
  for (const row of rows) {
    byId.set(row.id, { id: row.id, name: row.name, businessNumber: row.businessNumber ?? "", representative: row.representative ?? "", address: row.address ?? "", email: row.email ?? "" });
  }
  return byId;
}

// ── 실제로 보낸 금액(지급 완료 때 적은 입금액) ────────────────────────────────────────

export type SupplierPaidInfo = {
  amount: number; // 실제로 보낸 금액
  paidOn: string; // 입금일 YYYY-MM-DD
  payoutAmount: number; // 그때 DB센터가 계산한 지급 합계
  periodStart: string; // 판매 기간 첫날(지난 정산까지 쌓인 차이를 셀 때)
  by: string | null;
  at: string;
};

function paidStoreKey(recordKey: string, supplierName: string) {
  return `${SUPPLIER_PAID_KEY_PREFIX}${recordKey}|${supplierName}`;
}

function parsePaid(value: string | null | undefined): SupplierPaidInfo | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<SupplierPaidInfo>;
    if (typeof parsed.amount !== "number" || !Number.isFinite(parsed.amount)) return null;
    return {
      amount: Math.round(parsed.amount),
      paidOn: typeof parsed.paidOn === "string" ? parsed.paidOn : "",
      payoutAmount: typeof parsed.payoutAmount === "number" ? Math.round(parsed.payoutAmount) : Math.round(parsed.amount),
      periodStart: typeof parsed.periodStart === "string" ? parsed.periodStart : "",
      by: typeof parsed.by === "string" ? parsed.by : null,
      at: typeof parsed.at === "string" ? parsed.at : ""
    };
  } catch {
    return null;
  }
}

function splitPaidKey(key: string) {
  const rest = key.slice(SUPPLIER_PAID_KEY_PREFIX.length);
  const cut = rest.indexOf("|");
  return cut < 0 ? null : { recordKey: rest.slice(0, cut), supplierName: rest.slice(cut + 1) };
}

export type SupplierPaidRow = SupplierPaidInfo & { recordKey: string; supplierName: string };

/** 기록 열쇠들의 입금 기록 → Map(`${공급사}|${기록 열쇠}`). 열쇠를 주지 않으면 모든 기록(지난 정산까지 쌓인 차이). */
export async function readPaidInfos(recordKeys?: string[]) {
  const result = new Map<string, SupplierPaidRow>();
  const wanted = recordKeys ? [...new Set(recordKeys.filter(Boolean))] : null;
  if (wanted && wanted.length === 0) return result;
  const prefix = (recordKey: string) => `${SUPPLIER_PAID_KEY_PREFIX}${recordKey.replace(/[%_]/g, "")}|%`;
  const where = wanted ? or(...wanted.map((recordKey) => like(baljuoraSyncStore.key, prefix(recordKey)))) : like(baljuoraSyncStore.key, `${SUPPLIER_PAID_KEY_PREFIX}%`);
  const rows = await getDb().select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(where);
  for (const row of rows) {
    const parts = splitPaidKey(row.key);
    const info = parsePaid(row.value);
    if (!parts || !info || (wanted && !wanted.includes(parts.recordKey))) continue;
    result.set(`${parts.supplierName}|${parts.recordKey}`, { ...info, ...parts });
  }
  return result;
}

/** 입금 기록 쓰기(null이면 지움) */
export async function writePaidInfo(recordKey: string, supplierName: string, info: SupplierPaidInfo | null) {
  const db = getDb();
  const key = paidStoreKey(recordKey, supplierName);
  if (!info) {
    await db.delete(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key));
    return;
  }
  const value = JSON.stringify(info);
  const updatedAt = new Date().toISOString();
  await db.insert(baljuoraSyncStore).values({ key, value, updatedAt }).onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
}

/** 한 공급사가 이 기간보다 앞선 정산에서 계산보다 더(+)·덜(−) 받은 금액의 합 */
export function paidCarryBefore(infos: Iterable<SupplierPaidInfo & { supplierName: string }>, supplierName: string, beforeStart: string) {
  let total = 0;
  // 정산 시작일(2026-11-01) 전 기간 입금 기록은 셈하지 않습니다(정산은 11월 판매분부터).
  const start = settlementStartDate();
  for (const info of infos) {
    if (info.supplierName === supplierName && info.periodStart && info.periodStart >= start && info.periodStart < beforeStart) total += info.amount - info.payoutAmount;
  }
  return total;
}

/** 지급 상태: 예전 월 정산 기록의 "정산 완료"도 지급 완료로 봅니다. 입금 기록이 있으면 실제로 보낸 금액·입금일을 붙입니다. */
export function payoutState(row: SettlementRecord | undefined, paid?: SupplierPaidInfo | null) {
  const state = recordState(row);
  if (!state) return state;
  if (state.status === "pending" || !paid) return { ...state, paidAmount: null, paidOn: null };
  return { ...state, paidAmount: paid.amount, paidOn: paid.paidOn || null };
}

// ── 물품 대금 세금계산서(공급사 → 두고푸드) 발행 상태(2026-11-30) ─────────────────────────────
export type GoodsInvoiceInfo = {
  status: "reported" | "confirmed";
  approvalNo: string | null;
  issuedOn: string | null;
  reportedAt: string | null;
  reportedBy: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
};

function goodsInvoiceStoreKey(recordKey: string, supplierName: string) {
  return `${SUPPLIER_GOODS_INVOICE_KEY_PREFIX}${recordKey}|${supplierName}`;
}

function parseGoodsInvoice(value: string | null | undefined): GoodsInvoiceInfo | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<GoodsInvoiceInfo>;
    if (parsed.status !== "reported" && parsed.status !== "confirmed") return null;
    const text = (item: unknown) => (typeof item === "string" && item ? item : null);
    return {
      status: parsed.status,
      approvalNo: text(parsed.approvalNo),
      issuedOn: text(parsed.issuedOn),
      reportedAt: text(parsed.reportedAt),
      reportedBy: text(parsed.reportedBy),
      confirmedAt: text(parsed.confirmedAt),
      confirmedBy: text(parsed.confirmedBy)
    };
  } catch {
    return null;
  }
}

/** 기록 열쇠들의 세금계산서 상태 → Map(`${공급사}|${기록 열쇠}`) */
export async function readGoodsInvoices(recordKeys: string[]) {
  const result = new Map<string, GoodsInvoiceInfo>();
  const wanted = [...new Set(recordKeys.filter(Boolean))];
  if (wanted.length === 0) return result;
  const prefix = (recordKey: string) => `${SUPPLIER_GOODS_INVOICE_KEY_PREFIX}${recordKey.replace(/[%_]/g, "")}|%`;
  const rows = await getDb().select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore)
    .where(or(...wanted.map((recordKey) => like(baljuoraSyncStore.key, prefix(recordKey)))));
  for (const row of rows) {
    const rest = row.key.slice(SUPPLIER_GOODS_INVOICE_KEY_PREFIX.length);
    const cut = rest.indexOf("|");
    const info = parseGoodsInvoice(row.value);
    if (cut < 0 || !info) continue;
    const recordKey = rest.slice(0, cut);
    if (!wanted.includes(recordKey)) continue;
    result.set(`${rest.slice(cut + 1)}|${recordKey}`, info);
  }
  return result;
}

/** 세금계산서 상태 쓰기(null이면 지움 = 발행 대기) */
export async function writeGoodsInvoice(recordKey: string, supplierName: string, info: GoodsInvoiceInfo | null) {
  const db = getDb();
  const key = goodsInvoiceStoreKey(recordKey, supplierName);
  if (!info) {
    await db.delete(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key));
    return;
  }
  const value = JSON.stringify(info);
  const updatedAt = new Date().toISOString();
  await db.insert(baljuoraSyncStore).values({ key, value, updatedAt }).onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
}

/** 지급 완료(입금)한 기간만 세금계산서 상태가 있습니다: 기록 없음 = 발행 대기. 금액 = 실제로 입금한 금액(적지 않았으면 지급 합계) */
export function goodsInvoiceView(state: Pick<SupplierSettlementState, "status" | "payoutAmount" | "paidAmount"> | null | undefined, info: GoodsInvoiceInfo | null | undefined): GoodsInvoiceView | null {
  if (!state || state.status === "pending") return null;
  const amount = typeof state.paidAmount === "number" ? state.paidAmount : state.payoutAmount;
  return {
    status: info?.status ?? "waiting",
    amount,
    approvalNo: info?.approvalNo ?? null,
    issuedOn: info?.issuedOn ?? null,
    reportedAt: info?.reportedAt ?? null,
    confirmedAt: info?.confirmedAt ?? null
  };
}

/** 정산 기록 열쇠 → 지급 기간(주 "w:월요일"(월~일) 또는 "w:화요일"(화~월, 2026-12-02) · 매일 "d:판매일" · 월 "YYYY-MM"). 판매 수수료·세금계산서 기록 열쇠는 null */
export function payoutPeriodOfKey(key: string): SettlementPeriod | null {
  if (/^w:\d{4}-\d{2}-\d{2}$/.test(key)) return settlementPeriodFor(key.slice(2), "weekly", weekStartOfPeriod(key.slice(2)));
  if (/^d:\d{4}-\d{2}-\d{2}$/.test(key)) return settlementPeriodFor(key.slice(2), "daily");
  if (/^\d{4}-\d{2}$/.test(key)) return settlementPeriodFor(`${key}-01`, "monthly");
  return null;
}

/** 한 공급사의 지급 완료(입금) 기록 중 판매 기간 첫날이 since 이후인 것(공급사 센터 '세금계산서 발행할 것') */
export async function paidPayoutRecords(supplierName: string, since: string) {
  try {
    const rows = await getDb().select().from(supplierSettlements)
      .where(and(eq(supplierSettlements.supplierName, supplierName), ne(supplierSettlements.status, "pending")));
    const result: Array<{ row: SettlementRecord; period: SettlementPeriod }> = [];
    for (const row of rows) {
      const period = payoutPeriodOfKey(row.month);
      if (period && period.start >= since) result.push({ row, period });
    }
    return result;
  } catch (error) {
    if (!isMissingTable(error, "supplier_settlements")) throw error;
    return [];
  }
}

/** 판매 수수료 상태: 수수료 기록이 없고 예전 월 정산 기록이 "정산 완료"면 수수료도 확인된 것으로 봅니다. */
export function feeState(feeRow: SettlementRecord | undefined, legacyMonthRow: SettlementRecord | undefined): SupplierSettlementState | null {
  if (feeRow) return recordState(feeRow);
  if (legacyMonthRow?.status === "done") return recordState(legacyMonthRow);
  return null;
}

export function recordKeysFor(kind: SettlementRecordKind, periods: string[]) {
  return periods.map((period) => settlementRecordKey(kind, period));
}
