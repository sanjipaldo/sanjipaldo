// 발주오라 판매·매출처·홈택스 신고 파일·공급사 월 정산(2026-11-23, 관리자 요청 "1차 개발", migration 036).
// - 관리자가 동기화(책갈피)를 할 때마다 발주오라 주문 상품 줄(orders/items)과 매출처(merchant/sellers)를 읽어 옵니다.
//   고른 기간은 통째로 다시 읽어 덮어써서 취소·반품으로 바뀐 수량이 반영됩니다(끝까지 다 읽은 경우에만 사라진 줄을 지움).
// - 판매 줄은 DB센터 상품(발주오라 연결)으로 공급사·카테고리를 붙이고, 공급사 센터가 쓰는 supplier_sales(날짜·상품별 판매·반품)를 다시 만듭니다.
// - 과세 여부: 발주오라 상품의 isTaxable → (모르면) DB센터 카테고리가 건강식품이면 과세 → 그 밖은 면세.
// - 홈택스: 그 달 매출처별 월 합계 세금계산서(과세)·계산서(면세) 엑셀(홈택스 일괄발급 양식과 같은 칸)을 만듭니다.
// - 공급사 정산: 공급사별 월 판매 금액·수수료(기본 10%)와 마스터가 바꾸는 정산 상태(정산 대기 → 판매 대금 입금 → 정산 완료).
// 판매 줄에는 받는 사람 이름·연락처를 넣지 않고, 매출처 계좌·비밀번호는 가져오지 않습니다. 로그에 값을 남기지 않습니다.
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql, type SQL } from "drizzle-orm";
import { plainCategoryName } from "@repo/shared/baljuora-sync";
import {
  DASHBOARD_ENDPOINTS,
  compareDashboard,
  csRuleDeltas,
  dashboardRanges,
  dashboardShape,
  describeProductCount,
  describeSalesBasis,
  exactCsCoverage,
  nameKey,
  parseBaljuoraDashboard,
  refundsShippingOnFullCs,
  type BaljuoraDashboardRaw,
  type DashboardEndpoint,
  type DashboardResponse,
  type DashboardSalesLine,
  type OfficialPeriodRow,
  type SalesBasis
} from "@repo/shared/baljuora-dashboard";
import { refundItemKey } from "@repo/shared/seller-refunds";
import { readRefundMarks, refundMarked, type StoredRefundMark } from "./seller-refund-marks";
import { calibrateFromDashboard, csRuleOf, dashboardDay, dashboardLineRange, getRecentSettings, getSalesBasis, loadDashboardLines, priorDashboardLines, readDashboardRaw, readPriorCs, recentSettingsOf, STORE_DASHBOARD, writePriorCs, type PriorCsLine } from "./sales-basis";
import { countRecentOrders, loadRecentLines, recentRangeOf, type RecentOrderStatus } from "./recent-orders";
import {
  BUYER_OVERRIDE_FIELDS,
  DEFAULT_HOMETAX_SETTINGS,
  HOMETAX_DATA_START_ROW,
  HOMETAX_KIND_LABELS,
  HOMETAX_LAYOUT,
  HOMETAX_MAX_ROWS,
  HOMETAX_SHEET_NAME,
  MAX_SUPPLIERS_PER_POST,
  SALES_EXCLUDED_STATUSES,
  buildHometaxInvoices,
  hometaxBuyerKeyOf,
  netSalesShippingFee,
  openRefundRequests,
  taxSaleGoodsAmount,
  DEFAULT_CS_RULE,
  cleanCsRequests,
  csAmountsOf,
  csRequestAmounts,
  csRequestDate,
  csRequestDone,
  csRequestWithdrawn,
  describeCsRule,
  describeRecentWindow,
  hometaxBuyerProblems,
  hometaxRowCells,
  hometaxSupplierProblems,
  lastDayOfMonth,
  normalizeBusinessNumber,
  purchaseColumnValue,
  seoulDateOf,
  supplierNameKey,
  truncateHometax,
  type BaljuoraBuyerInput,
  type BaljuoraSalesLineInput,
  type BaljuoraSupplierInput,
  type BuyerOverrides,
  type CsRule,
  type HometaxBuyer,
  type HometaxInvoice,
  type HometaxKind,
  type HometaxSaleLine,
  type HometaxSettings,
  type RecentStatusRule,
  type RecentWindowKind,
  sameCsRule
} from "@repo/shared/baljuora-sales";
import {
  COMMISSION_INVOICE_ITEM,
  SETTLEMENT_START_DATE,
  SUPPLIER_WEEK_STARTS,
  addDays,
  cleanApprovalNo,
  commissionInvoiceAmounts,
  feeDueRange,
  feeInvoiceKey,
  PAYOUT_STATUS_LABELS,
  isDateKey as isCalendarDateKey,
  isSettlementPeriod,
  monthRange,
  nextMonthKey,
  seoulDateKey,
  settlementAmounts,
  settlementPeriodBeforeStart,
  settlementPeriodFor,
  settlementRecordKey,
  weekStartLabelIs,
  weekStartOf,
  weekStartOfPeriod,
  weekStartOfValue,
  weeklyPeriodFor,
  type GoodsInvoiceView,
  type SettlementRecordKind,
  type SupplierSettlementCycle,
  type SupplierSettlementSettings,
  type SupplierSettlementStatus,
  type SupplierWeekStart
} from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import {
  emptyLedgerRow,
  feeState,
  ledgerOfEntries,
  loadLedgerEntries,
  goodsInvoiceView,
  invoiceState,
  ledgerBySupplier,
  ledgerBySupplierDay,
  ledgerBySupplierWithDays,
  ledgerHasActivity,
  loadSettlementDirectory,
  paidCarryBefore,
  payoutState,
  readGoodsInvoices,
  readPaidInfos,
  recordState,
  settlementRecords,
  settlementStartDate,
  sumLedgers,
  supplierTaxProfiles,
  writeGoodsInvoice,
  writePaidInfo,
  type GoodsInvoiceInfo,
  type LedgerRow,
  type SettlementDirectory,
  type SupplierPaidRow,
  type SupplierTaxProfile,
  feeBilledDaysOf,
  manualAdjustEntry,
  ownedEntries,
  ownedLedger,
  recordSpanOf,
  type LedgerEntry,
  type RecordSpan,
  type SettlementRecord
} from "./supplier-settlement";
import { loadStatementIndex, readStatement, writeStatement, type StatementIndex, type SupplierStatement, type SupplierStatementRow } from "./supplier-statements";
import {
  STATEMENT_MAX_DAYS,
  dayCount,
  dayRuns,
  daysBetween,
  defaultStatementPayout,
  nextRecordKeyOf,
  periodOfRecordKey,
  previousRecordKeyOf,
  statementOwnership,
  type StatementSpan
} from "@repo/shared/supplier-statement";
import { salesCsColumnsReady, salesPurchaseColumnReady } from "./sales-line-columns";
import {
  baljuoraLedgerLines,
  coverageFor,
  dailyBaljuoraPurchase,
  getSupplierLedgerMode,
  readSupplierAdjust,
  readSupplierAdjusts,
  readSupplierLedgerCoverage,
  setSupplierLedgerMode,
  supplierLedgerReady,
  writeSupplierAdjust,
  type BaljuoraDailyPurchase,
  type SupplierAdjustRow,
  type SupplierLedgerCoverage,
  type SupplierLedgerMode
} from "./baljuora-supplier-ledger";
import type { SupplierBankAccount } from "@repo/shared/supplier-invoice";
import { readSupplierBankAccounts } from "./supplier-invoice";
import { autoArrangeAfterSalesSync } from "./auto-display-order";
import { deletedSupplierKeys } from "./supplier-deleted";
import { isOverseasLine, overseasIndex } from "./overseas-products";
import { overseasExemptApplies } from "@repo/shared/tax-invoice-records";
import {
  baljuoraBuyers,
  baljuoraSalesLines,
  baljuoraSalesLinesBefore039,
  baljuoraSalesLinesBefore042,
  baljuoraSyncStore,
  taxInvoiceRecords,
  categories,
  externalProductLinks,
  products,
  supplierSales,
  supplierSettlements,
  suppliers,
  type BaljuoraBuyer
} from "../db/schema";

const PROVIDER = "baljuora";
const STORE_PRODUCT_TAX = "product_tax";
const STORE_SALES_STATE = "sales_state";
// 발주오라 대시보드 숫자(주문 동기화 때 책갈피가 읽음, 2026-11-27) · 그 숫자와 가장 많이 맞는 DB센터 판매 계산 기준
const STORE_HOMETAX = "hometax_settings";
const SALES_SOURCE = "baljuora";
export const MAX_SALES_LINES_PER_POST = 2000;
export const MAX_BUYERS_PER_POST = 2000;

export function isMissingSalesTable(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => /no such table/i.test(text) && /(baljuora_sales_lines|baljuora_buyers|supplier_settlements)/i.test(text));
}

export async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isMissingSalesTable(error)) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "DB 업데이트(036 판매·매출처 표)가 아직 적용되지 않았습니다. 운영 배포 후 사용할 수 있어요.", 503);
    }
    throw error;
  }
}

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

function chunk<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

function isDateKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

// ─── 책갈피가 보낸 값 정리 ─────────────────────────────────────────────────────

function cleanText(value: unknown, max: number): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value).slice(0, max);
  if (typeof value !== "string") return null;
  // 제어 문자(줄바꿈·탭 등)는 띄어쓰기로 바꿉니다.
  const text = Array.from(value, (char) => { const code = char.charCodeAt(0); return code < 32 || code === 127 ? " " : char; }).join("").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

function cleanInt(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value.replace(/[,\s원]/g, "")) : Number.NaN;
  if (!Number.isFinite(number)) return null;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function sanitizeSalesLine(raw: unknown): BaljuoraSalesLineInput | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = cleanText(record.id, 80);
  const orderedAt = cleanText(record.orderedAt, 40);
  if (!id || !seoulDateOf(orderedAt)) return null;
  const quantity = cleanInt(record.quantity, 0, 1_000_000) ?? 0;
  const netQuantity = Math.min(quantity, cleanInt(record.netQuantity, 0, 1_000_000) ?? quantity);
  return {
    id,
    orderId: cleanText(record.orderId, 80),
    orderedAt,
    status: cleanText(record.status, 40)?.toLowerCase() ?? null,
    productId: cleanText(record.productId, 80),
    productCode: cleanText(record.productCode, 60),
    productName: cleanText(record.productName, 200) ?? "이름 없는 상품",
    supplierId: cleanText(record.supplierId, 80),
    supplierName: cleanText(record.supplierName, 120),
    sellerId: cleanText(record.sellerId, 80),
    sellerName: cleanText(record.sellerName, 120),
    quantity,
    netQuantity,
    supplyPrice: cleanInt(record.supplyPrice, 0, 1_000_000_000) ?? 0,
    purchaseCost: cleanInt(record.purchaseCost, 0, 1_000_000_000),
    salesShippingFee: cleanInt(record.salesShippingFee, 0, 100_000_000) ?? 0,
    purchaseShippingFee: cleanInt(record.purchaseShippingFee, 0, 100_000_000) ?? 0,
    // 책갈피 1.13.0(2026-11-29 3차): 주문 상태 · 취소·반품·교환 요청(없으면 = 예전 책갈피 → 저장 칸을 비워 둠)
    orderStatus: cleanText(record.orderStatus, 40)?.toLowerCase() ?? null,
    cs: cleanCsRequests(record.cs),
    // 책갈피 1.17.0(2026-12-01 '발주일 기준 주 정산'): 발주 시각 · 발주오라가 발주 시각 칸을 줬는지(예전 책갈피면 둘 다 없음)
    purchasedAt: cleanText(record.purchasedAt, 40),
    purchaseKnown: record.purchaseKnown === true
  };
}

export function sanitizeBuyer(raw: unknown): BaljuoraBuyerInput | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = cleanText(record.id, 80);
  const companyName = cleanText(record.companyName, 120);
  if (!id || !companyName) return null;
  return {
    id,
    companyName,
    representativeName: cleanText(record.representativeName, 60),
    businessNumber: cleanText(record.businessNumber, 30),
    businessType: cleanText(record.businessType, 80),
    businessCategory: cleanText(record.businessCategory, 120),
    email: cleanText(record.email, 120),
    phone: cleanText(record.phone, 40),
    managerName: cleanText(record.managerName, 60),
    zipCode: cleanText(record.zipCode, 12),
    address: cleanText(record.address, 200),
    addressDetail: cleanText(record.addressDetail, 200),
    groupId: cleanText(record.groupId, 80),
    groupName: cleanText(record.groupName, 120),
    status: cleanText(record.status, 30),
    orderAcceptType: cleanText(record.orderAcceptType, 30),
    username: cleanText(record.username, 80),
    lastLoginAt: cleanText(record.lastLoginAt, 40),
    joinedAt: cleanText(record.joinedAt, 40)
  };
}

// ─── 판매 줄 받기 ─────────────────────────────────────────────────────────────

type LineContext = {
  linkByExternal: Map<string, { productId: string; taxable: boolean | null }>;
  productById: Map<string, { supplierName: string | null; categoryId: string | null; productCode: string | null }>;
  categoryName: Map<string, string>;
  productTax: Record<string, boolean>;
  // 주문 줄에 매출처 id가 없을 때 상호로 찾기(같은 상호가 하나뿐일 때만)
  buyerIdByName: Map<string, string>;
};

async function loadLineContext(): Promise<LineContext> {
  const db = getDb();
  const [links, productRows, categoryRows, productTax, buyerRows] = await Promise.all([
    db.select({ externalProductId: externalProductLinks.externalProductId, productId: externalProductLinks.productId, rawSnapshot: externalProductLinks.rawSnapshot })
      .from(externalProductLinks).where(eq(externalProductLinks.provider, PROVIDER)),
    db.select({ id: products.id, supplierName: products.supplierName, categoryId: products.categoryId, productCode: products.productCode }).from(products),
    db.select({ id: categories.id, name: categories.name }).from(categories),
    readStore<Record<string, boolean>>(STORE_PRODUCT_TAX, {}),
    db.select({ id: baljuoraBuyers.id, companyName: baljuoraBuyers.companyName }).from(baljuoraBuyers)
  ]);
  const nameCounts = new Map<string, number>();
  for (const row of buyerRows) nameCounts.set(row.companyName, (nameCounts.get(row.companyName) ?? 0) + 1);
  const buyerIdByName = new Map(buyerRows.filter((row) => nameCounts.get(row.companyName) === 1).map((row) => [row.companyName, row.id]));
  const linkByExternal = new Map<string, { productId: string; taxable: boolean | null }>();
  for (const link of links) {
    const state = parseJson<{ snapshot?: { isTaxable?: unknown } } | null>(link.rawSnapshot, null);
    const taxable = typeof state?.snapshot?.isTaxable === "boolean" ? state.snapshot.isTaxable : null;
    linkByExternal.set(link.externalProductId, { productId: link.productId, taxable });
  }
  return {
    linkByExternal,
    productById: new Map(productRows.map((row) => [row.id, { supplierName: row.supplierName, categoryId: row.categoryId, productCode: row.productCode }])),
    categoryName: new Map(categoryRows.map((row) => [row.id, row.name])),
    productTax,
    buyerIdByName
  };
}

function resolveTax(baljuoraProductId: string | null, context: LineContext, categoryId: string | null): { isTaxable: boolean; source: string } {
  if (baljuoraProductId && typeof context.productTax[baljuoraProductId] === "boolean") return { isTaxable: context.productTax[baljuoraProductId], source: "baljuora" };
  const linked = baljuoraProductId ? context.linkByExternal.get(baljuoraProductId) : undefined;
  if (linked && linked.taxable !== null) return { isTaxable: linked.taxable, source: "baljuora" };
  const categoryName = categoryId ? context.categoryName.get(categoryId) : undefined;
  if (categoryName) return { isTaxable: plainCategoryName(categoryName).includes("건강식품"), source: "category" };
  // 모르면 면세(두고푸드 상품 대부분이 농축수산물). 홈택스 화면에서 몇 줄인지 알려 줍니다.
  return { isTaxable: false, source: "default" };
}

function lineRow(line: BaljuoraSalesLineInput, context: LineContext, jobId: string): typeof baljuoraSalesLines.$inferInsert {
  // 예전 발주오라 엑셀로 가져온 상품은 DB센터 id가 "baljuora-<발주오라 상품 id>"입니다.
  const linkedId = line.productId ? context.linkByExternal.get(line.productId)?.productId ?? (context.productById.has(`baljuora-${line.productId}`) ? `baljuora-${line.productId}` : null) : null;
  const product = linkedId ? context.productById.get(linkedId) : undefined;
  const categoryId = product?.categoryId ?? null;
  const tax = resolveTax(line.productId, context, categoryId);
  const supplierName = product?.supplierName?.trim() || line.supplierName || null;
  return {
    id: line.id,
    orderId: line.orderId,
    saleDate: seoulDateOf(line.orderedAt) as string,
    orderedAt: line.orderedAt,
    status: line.status,
    baljuoraProductId: line.productId,
    productId: linkedId,
    productCode: product?.productCode ?? line.productCode,
    productName: line.productName,
    categoryId,
    supplierName,
    baljuoraSupplierName: line.supplierName,
    sellerId: line.sellerId ?? (line.sellerName ? context.buyerIdByName.get(line.sellerName) ?? null : null),
    sellerName: line.sellerName,
    quantity: line.quantity,
    netQuantity: line.netQuantity,
    unitPrice: line.supplyPrice,
    unitCost: line.purchaseCost,
    amount: line.supplyPrice * line.netQuantity,
    costAmount: line.purchaseCost === null ? null : line.purchaseCost * line.netQuantity,
    salesShippingFee: line.salesShippingFee,
    purchaseShippingFee: line.purchaseShippingFee,
    isTaxable: tax.isTaxable,
    taxSource: tax.source,
    syncJobId: jobId,
    updatedAt: nowIso(),
    ...csColumnsOf(line),
    // migration 042: 발주 시각(ISO) · 'none' = 아직 발주 전 · null = 모름(예전 책갈피)
    purchasedAt: purchaseColumnValue(line.purchasedAt, line.purchaseKnown)
  };
}

/**
 * migration 039 칸(2026-11-29 3차): 발주오라 취소·반품 요청을 그대로(csJson) + 완료된 요청의 금액(발주오라 주문 관리 화면과 같은 계산).
 * 예전 책갈피라 요청을 받지 못했으면 금액 칸은 비워 두고(NULL) 계산은 예전 규칙(공급가 × 취소·반품 수량)을 씁니다.
 */
function csColumnsOf(line: BaljuoraSalesLineInput) {
  const requests = line.cs ?? null;
  if (!requests) return { orderStatus: line.orderStatus ?? null, csJson: null, csSalesAmount: null, csSalesShipping: null, csPurchaseAmount: null, csPurchaseShipping: null };
  const amounts = csAmountsOf(requests, line.supplyPrice, line.purchaseCost);
  return {
    orderStatus: line.orderStatus ?? null,
    csJson: JSON.stringify(requests),
    csSalesAmount: amounts.salesGoods + amounts.salesShipping,
    csSalesShipping: amounts.salesShipping,
    csPurchaseAmount: amounts.purchaseGoods + amounts.purchaseShipping,
    csPurchaseShipping: amounts.purchaseShipping
  };
}

/** 책갈피가 보낸 판매 줄을 저장합니다(같은 줄 id는 새 값으로 덮어씀). 저장한 줄 수를 돌려줍니다. */
export async function ingestSalesLines(jobId: string, rawLines: unknown[]) {
  return guarded(async () => {
    const lines = rawLines.slice(0, MAX_SALES_LINES_PER_POST).map(sanitizeSalesLine).filter((line): line is BaljuoraSalesLineInput => line !== null);
    if (lines.length === 0) return 0;
    const context = await loadLineContext();
    const unique = new Map(lines.map((line) => [line.id, lineRow(line, context, jobId)]));
    const db = getDb();
    // migration 039 전 DB(운영 DB를 같이 쓰는 미리보기)면 새 칸 없이 예전 모양으로 저장합니다.
    const withCs = await salesCsColumnsReady();
    if (!withCs) {
      for (const part of chunk([...unique.values()], 40)) {
        await db.insert(baljuoraSalesLinesBefore039).values(part.map(withoutCsColumns)).onConflictDoUpdate({ target: baljuoraSalesLinesBefore039.id, set: salesLineUpdateSet() });
      }
      return unique.size;
    }
    const csSet = {
      orderStatus: sql`excluded.orderStatus`,
      csJson: sql`excluded.csJson`,
      csSalesAmount: sql`excluded.csSalesAmount`,
      csSalesShipping: sql`excluded.csSalesShipping`,
      csPurchaseAmount: sql`excluded.csPurchaseAmount`,
      csPurchaseShipping: sql`excluded.csPurchaseShipping`
    };
    // migration 042 전 DB(이 배포 전 운영 DB를 쓰는 미리보기)면 발주 시각 없이 저장합니다(공급사 정산은 주문일로 셈).
    if (!(await salesPurchaseColumnReady())) {
      for (const part of chunk([...unique.values()], 40)) {
        await db.insert(baljuoraSalesLinesBefore042).values(part.map(withoutPurchaseColumn)).onConflictDoUpdate({ target: baljuoraSalesLinesBefore042.id, set: { ...salesLineUpdateSet(), ...csSet } });
      }
      return unique.size;
    }
    for (const part of chunk([...unique.values()], 40)) {
      await db.insert(baljuoraSalesLines).values(part).onConflictDoUpdate({
        target: baljuoraSalesLines.id,
        set: {
          ...salesLineUpdateSet(),
          ...csSet,
          // 발주 시각: 이번에 모르면(예전 책갈피) 저장된 값을 그대로 둡니다
          purchasedAt: sql`coalesce(excluded.purchasedAt, ${baljuoraSalesLines.purchasedAt})`
        }
      });
    }
    return unique.size;
  });
}

/**
 * 앞 달 취소·반품 줄 저장(2026-11-29 4차, 책갈피 1.13.1): 주문 동기화 기간 앞 달 주문 중 취소·반품 요청이 있는 줄만 받아 판매 줄 표가 아니라
 * baljuora_sync_store(sales_prior_cs)에 둡니다(공급사 정산·판매 현황 기간에는 들어가지 않음). 처리일 기준 취소·반품 규칙에서만 씁니다.
 */
export async function ingestPriorCsLines(jobId: string, range: { start: string; end: string }, raw: unknown) {
  return guarded(async () => {
    const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const list = Array.isArray(record.lines) ? record.lines.slice(0, MAX_SALES_LINES_PER_POST) : [];
    const context = await loadLineContext();
    const lines: PriorCsLine[] = [];
    for (const item of list) {
      const line = sanitizeSalesLine(item);
      if (!line || !Array.isArray(line.cs) || line.cs.length === 0) continue;
      const row = lineRow(line, context, jobId);
      if (!row.saleDate || row.saleDate < range.start || row.saleDate > range.end) continue;
      lines.push({
        id: row.id,
        orderId: row.orderId ?? null,
        saleDate: row.saleDate,
        status: row.status ?? null,
        sellerId: row.sellerId ?? null,
        sellerName: row.sellerName ?? null,
        productId: row.productId ?? null,
        baljuoraProductId: row.baljuoraProductId ?? null,
        productName: row.productName,
        supplierName: row.supplierName ?? null,
        categoryId: row.categoryId ?? null,
        quantity: row.quantity ?? 0,
        netQuantity: row.netQuantity ?? 0,
        unitPrice: row.unitPrice ?? 0,
        unitCost: row.unitCost ?? null,
        cs: line.cs,
        purchasedAt: row.purchasedAt ?? null
      });
    }
    await writePriorCs({ at: nowIso(), jobId, from: range.start, to: range.end, lines });
    return lines.length;
  });
}

const CS_COLUMN_KEYS = ["orderStatus", "csJson", "csSalesAmount", "csSalesShipping", "csPurchaseAmount", "csPurchaseShipping"] as const;

/** 039 전 DB에 저장할 줄(새 칸 6개와 042 발주 시각 칸을 뺌) */
function withoutCsColumns(row: typeof baljuoraSalesLines.$inferInsert): typeof baljuoraSalesLinesBefore039.$inferInsert {
  const copy: Record<string, unknown> = { ...row };
  for (const key of CS_COLUMN_KEYS) delete copy[key];
  delete copy.purchasedAt;
  return copy as typeof baljuoraSalesLinesBefore039.$inferInsert;
}

/** 042 전 DB에 저장할 줄(발주 시각 칸을 뺌) */
function withoutPurchaseColumn(row: typeof baljuoraSalesLines.$inferInsert): typeof baljuoraSalesLinesBefore042.$inferInsert {
  const copy: Record<string, unknown> = { ...row };
  delete copy.purchasedAt;
  return copy as typeof baljuoraSalesLinesBefore042.$inferInsert;
}

/** 같은 줄 id를 다시 받으면 덮어쓸 칸(036 칸 — 039 칸은 따로) */
function salesLineUpdateSet() {
  return {
    orderId: sql`excluded.orderId`,
    saleDate: sql`excluded.saleDate`,
    orderedAt: sql`excluded.orderedAt`,
    status: sql`excluded.status`,
    baljuoraProductId: sql`excluded.baljuoraProductId`,
    productId: sql`excluded.productId`,
    productCode: sql`excluded.productCode`,
    productName: sql`excluded.productName`,
    categoryId: sql`excluded.categoryId`,
    supplierName: sql`excluded.supplierName`,
    baljuoraSupplierName: sql`excluded.baljuoraSupplierName`,
    sellerId: sql`excluded.sellerId`,
    sellerName: sql`excluded.sellerName`,
    quantity: sql`excluded.quantity`,
    netQuantity: sql`excluded.netQuantity`,
    unitPrice: sql`excluded.unitPrice`,
    unitCost: sql`excluded.unitCost`,
    amount: sql`excluded.amount`,
    costAmount: sql`excluded.costAmount`,
    salesShippingFee: sql`excluded.salesShippingFee`,
    purchaseShippingFee: sql`excluded.purchaseShippingFee`,
    isTaxable: sql`excluded.isTaxable`,
    taxSource: sql`excluded.taxSource`,
    syncJobId: sql`excluded.syncJobId`,
    updatedAt: sql`excluded.updatedAt`
  };
}

/** 책갈피가 보낸 매출처를 저장합니다. DB센터에서 고친 칸(overrides)과 메모는 그대로 둡니다. */
export async function ingestBuyers(rawBuyers: unknown[]) {
  return guarded(async () => {
    const buyers = rawBuyers.slice(0, MAX_BUYERS_PER_POST).map(sanitizeBuyer).filter((buyer): buyer is BaljuoraBuyerInput => buyer !== null);
    if (buyers.length === 0) return 0;
    const now = nowIso();
    const unique = new Map(buyers.map((buyer) => [buyer.id, { ...buyer, firstSyncedAt: now, lastSyncedAt: now, updatedAt: now }]));
    const db = getDb();
    for (const part of chunk([...unique.values()], 40)) {
      await db.insert(baljuoraBuyers).values(part).onConflictDoUpdate({
        target: baljuoraBuyers.id,
        set: {
          companyName: sql`excluded.companyName`,
          representativeName: sql`excluded.representativeName`,
          businessNumber: sql`excluded.businessNumber`,
          businessType: sql`excluded.businessType`,
          businessCategory: sql`excluded.businessCategory`,
          email: sql`excluded.email`,
          phone: sql`excluded.phone`,
          managerName: sql`excluded.managerName`,
          zipCode: sql`excluded.zipCode`,
          address: sql`excluded.address`,
          addressDetail: sql`excluded.addressDetail`,
          groupId: sql`excluded.groupId`,
          groupName: sql`excluded.groupName`,
          status: sql`excluded.status`,
          orderAcceptType: sql`excluded.orderAcceptType`,
          username: sql`excluded.username`,
          lastLoginAt: sql`excluded.lastLoginAt`,
          joinedAt: sql`excluded.joinedAt`,
          lastSyncedAt: sql`excluded.lastSyncedAt`,
          updatedAt: sql`excluded.updatedAt`
        }
      });
    }
    return unique.size;
  });
}

/** 책갈피가 상품 상세에서 읽은 과세 여부(발주오라 상품 id → 과세)를 모아 둡니다. */
export async function ingestProductTax(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return 0;
  const current = await readStore<Record<string, boolean>>(STORE_PRODUCT_TAX, {});
  let added = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "boolean" || !/^[\w-]{1,80}$/.test(key)) continue;
    current[key] = value;
    added += 1;
  }
  if (added > 0) {
    const entries = Object.entries(current);
    await writeStore(STORE_PRODUCT_TAX, Object.fromEntries(entries.slice(Math.max(0, entries.length - 30_000))));
  }
  return added;
}

/** 과세 여부를 이미 아는 발주오라 상품 id(책갈피가 상세를 다시 읽지 않게) */
export async function knownTaxProductIds() {
  const [productTax, links] = await Promise.all([
    readStore<Record<string, boolean>>(STORE_PRODUCT_TAX, {}),
    getDb().select({ externalProductId: externalProductLinks.externalProductId, rawSnapshot: externalProductLinks.rawSnapshot }).from(externalProductLinks).where(eq(externalProductLinks.provider, PROVIDER))
  ]);
  const ids = new Set(Object.keys(productTax));
  for (const link of links) {
    const state = parseJson<{ snapshot?: { isTaxable?: unknown } } | null>(link.rawSnapshot, null);
    if (typeof state?.snapshot?.isTaxable === "boolean") ids.add(link.externalProductId);
  }
  return [...ids].slice(0, 20_000);
}

// ─── 주문 동기화(운영 홈, 2026-11-27): 발주오라 매입처 → DB센터 공급사 관리 · 새 매출처·새 주문 · 최근 7일 주문 현황 ─────

export function sanitizeBaljuoraSupplier(raw: unknown): BaljuoraSupplierInput | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = cleanText(record.id, 80);
  const name = cleanText(record.name, 80);
  if (!id || !name) return null;
  return {
    id,
    name,
    representativeName: cleanText(record.representativeName, 60),
    businessNumber: cleanText(record.businessNumber, 30),
    phone: cleanText(record.phone, 40),
    email: cleanText(record.email, 120),
    address: cleanText(record.address, 240),
    isActive: typeof record.isActive === "boolean" ? record.isActive : null
  };
}

type SupplierSeed = { name: string; businessNumber?: string | null; representative?: string | null; phone?: string | null; email?: string | null; address?: string | null };

// DB센터 공급사 관리에 이름이 같은 공급사(띄어쓰기·(주) 등 무시, 사용 중지 공급사 포함)가 없을 때만 새로 등록합니다.
// 이미 있는 공급사는 바꾸지 않습니다(DB센터에서 고친 값을 덮어쓰지 않음). 새로 등록한 이름을 돌려줍니다.
// 영구 삭제한 공급사(2026-12-08, supplier-purge.ts)는 발주오라 매입처·주문 줄에 이름이 남아 있어도 다시 등록하지 않습니다.
async function addMissingSuppliers(seeds: SupplierSeed[], memo: string) {
  if (seeds.length === 0) return [] as string[];
  const db = getDb();
  const [existing, deleted] = await Promise.all([db.select({ name: suppliers.name }).from(suppliers), deletedSupplierKeys()]);
  const keys = new Set([...existing.map((row) => supplierNameKey(row.name)).filter(Boolean), ...deleted]);
  const now = nowIso();
  const added: string[] = [];
  for (const seed of seeds) {
    const name = collapseText(seed.name).slice(0, 80);
    const key = supplierNameKey(name);
    if (!name || !key || keys.has(key)) continue;
    keys.add(key);
    const rows = await db.insert(suppliers).values({
      id: randomUUID(),
      name,
      businessNumber: formatSupplierBusinessNumber(seed.businessNumber),
      representative: seed.representative ?? null,
      phone: seed.phone ?? null,
      email: seed.email ?? null,
      address: seed.address ?? null,
      memo,
      isActive: true,
      createdAt: now,
      updatedAt: now
    }).onConflictDoNothing().returning({ id: suppliers.id });
    if (rows[0]) added.push(name);
  }
  return added;
}

// 공급사 관리의 사업자등록번호 모양("123-45-67890", 공급사 필수 정보와 같음). 숫자 10자리가 아니면 받은 그대로 둡니다.
function formatSupplierBusinessNumber(value: string | null | undefined) {
  const text = collapseText(value);
  if (!text) return null;
  const digits = text.replace(/\D/g, "");
  return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}` : text.slice(0, 30);
}

function collapseText(value: string | null | undefined) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** 책갈피가 보낸 발주오라 매입처 중 DB센터 공급사 관리에 없는 곳(발주오라에서 쓰는 곳만)을 새로 등록합니다. */
export async function ingestBaljuoraSuppliers(rawSuppliers: unknown[], memo: string) {
  const list = rawSuppliers.slice(0, MAX_SUPPLIERS_PER_POST).map(sanitizeBaljuoraSupplier).filter((item): item is BaljuoraSupplierInput => item !== null);
  const active = list.filter((item) => item.isActive !== false);
  const added = await addMissingSuppliers(active.map((item) => ({
    name: item.name,
    businessNumber: item.businessNumber,
    representative: item.representativeName,
    phone: item.phone,
    email: item.email,
    address: item.address
  })), memo);
  return { read: list.length, added };
}

/** 이번 작업에서 읽은 주문 줄의 발주오라 매입처 이름 중 DB센터 공급사 관리에 없는 곳을 등록합니다(매입처 목록을 못 읽었을 때도 빠지지 않게). */
export async function addSuppliersFromSalesLines(jobId: string, memo: string) {
  return guarded(async () => {
    const rows = await getDb().selectDistinct({ name: baljuoraSalesLines.baljuoraSupplierName }).from(baljuoraSalesLines)
      .where(and(eq(baljuoraSalesLines.syncJobId, jobId), sql`coalesce(trim(${baljuoraSalesLines.baljuoraSupplierName}), '') <> ''`));
    const names = rows.map((row) => collapseText(row.name)).filter(Boolean);
    const added = await addMissingSuppliers(names.map((name) => ({ name })), memo);
    return { names: names.length, added };
  });
}

// SQLite CURRENT_TIMESTAMP 모양("YYYY-MM-DD HH:MM:SS", UTC)
function sqliteTime(iso: string) {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 19).replace("T", " ") : iso;
}

/** since(작업 시작) 뒤 처음 들어온 매출처·주문 줄 수(매출처는 처음 동기화한 때, 주문 줄은 처음 저장한 때로 셈) */
export async function orderSyncFacts(sinceIso: string) {
  return guarded(async () => {
    const db = getDb();
    const [buyerCount, buyerNames, lineCount] = await Promise.all([
      db.select({ count: sql<number>`count(*)` }).from(baljuoraBuyers).where(gte(baljuoraBuyers.firstSyncedAt, sinceIso)),
      db.select({ name: baljuoraBuyers.companyName }).from(baljuoraBuyers).where(gte(baljuoraBuyers.firstSyncedAt, sinceIso)).orderBy(asc(baljuoraBuyers.companyName)).limit(8),
      db.select({
        lines: sql<number>`count(*)`,
        orders: sql<number>`count(distinct coalesce(${baljuoraSalesLines.orderId}, ${baljuoraSalesLines.id}))`
      }).from(baljuoraSalesLines).where(gte(baljuoraSalesLines.createdAt, sqliteTime(sinceIso)))
    ]);
    return {
      newBuyers: Number(buyerCount[0]?.count ?? 0),
      newBuyerNames: buyerNames.map((row) => row.name),
      newLines: Number(lineCount[0]?.lines ?? 0),
      newOrders: Number(lineCount[0]?.orders ?? 0)
    };
  });
}

export type { RecentOrderStatus };

/**
 * 최근 7일 주문 상품 줄을 발주오라 주문 관리 탭처럼 상태별로 셉니다.
 * 셀 상태 규칙(전량 취소·반품된 줄을 어떻게 셀지)과 기간(오늘 포함 7일·8일·UTC 0시·7×24시간)은 주문 동기화 때 발주오라 숫자로 고른 것
 * (recent-orders · sales-basis getRecentSettings). at = 기간 기준 시각(발주오라 숫자와 견줄 때는 그 숫자를 읽은 때, 없으면 지금).
 */
export async function recentOrderStatus(options: { at?: string | number | Date; rule?: RecentStatusRule; window?: RecentWindowKind } = {}): Promise<RecentOrderStatus> {
  return guarded(async () => {
    const settings = options.rule && options.window ? { rule: options.rule, window: options.window } : await getRecentSettings();
    const window = options.window ?? settings.window;
    const range = recentRangeOf(window, options.at ?? new Date());
    const lines = await loadRecentLines(range.from, range.to);
    return countRecentOrders(lines, options.rule ?? settings.rule, range, window);
  });
}

export type SalesSyncState = {
  at: string;
  jobId: string;
  start: string;
  end: string;
  complete: boolean;
  lines: number;
  buyers: number;
  error: string | null;
};

export const revenueWhere = (): SQL => sql`(${baljuoraSalesLines.status} IS NULL OR lower(${baljuoraSalesLines.status}) NOT IN (${sql.join(SALES_EXCLUDED_STATUSES.map((status) => sql`${status}`), sql`, `)}))`;

/**
 * 판매 현황·운영 홈·매출처 숫자의 계산 기준(SalesBasis, 발주오라 대시보드와 맞춰 고름 — getSalesBasis)을 SQL로.
 * status = 셀 주문 상태, counted = 셀 줄(남은 수량이 있는 줄만 등), amount = 금액(배송비 포함 등), orders = 주문건(줄 수 또는 주문 수).
 */
export function basisSql(basis: SalesBasis, withCs: boolean) {
  const L = baljuoraSalesLines;
  const excluded = basis.pending ? SALES_EXCLUDED_STATUSES.filter((status) => status !== "pending") : SALES_EXCLUDED_STATUSES;
  const status = sql`(${L.status} IS NULL OR lower(${L.status}) NOT IN (${sql.join(excluded.map((value) => sql`${value}`), sql`, `)}))`;
  const counted = basis.lines === "net" ? sql`${L.netQuantity} > 0` : sql`1 = 1`;
  const refund = refundsShippingOnFullCs(basis);
  // exact(2026-11-29 3차): 발주오라 취소·반품 요청 금액(039 칸)을 그대로 — 요청을 아직 읽지 않은 줄·039 전 DB는 공급가 × 취소·반품 수량
  const exact = basis.amount === "exact" && withCs;
  const plainCs = sql`((${L.quantity} - ${L.netQuantity}) * ${L.unitPrice})`;
  const amountExpr = basis.amount === "net" ? sql`${L.amount}`
    : basis.amount === "grossShip" ? sql`(${L.quantity} * ${L.unitPrice} + ${L.salesShippingFee})`
      : refund ? sql`(${L.amount} + case when ${L.netQuantity} > 0 then ${L.salesShippingFee} else 0 end)`
        : exact ? sql`(${L.quantity} * ${L.unitPrice} + ${L.salesShippingFee} - coalesce(${L.csSalesAmount}, ${plainCs}))`
          : sql`(${L.amount} + ${L.salesShippingFee})`;
  // 발주오라 월별 통계 칸: 매출 취소/반품(c) = 공급가 × 취소·반품 수량(+ 전량 취소·반품 줄 배송비 — 환불 기준일 때, 발주오라 요청 금액 — exact일 때) ·
  // 실매입 = 매입원가 × 남은 수량 + 매입 배송비(exact면 매입원가 × 주문 수량 + 매입 배송비 − 발주오라 매입 취소/반품)
  const csExpr = refund ? sql`(${plainCs} + case when ${L.netQuantity} > 0 then 0 else ${L.salesShippingFee} end)`
    : exact ? sql`coalesce(${L.csSalesAmount}, ${plainCs})`
      : plainCs;
  const purchaseExpr = refund ? sql`(coalesce(${L.costAmount}, 0) + case when ${L.netQuantity} > 0 then ${L.purchaseShippingFee} else 0 end)`
    : exact ? sql`(case when ${L.csPurchaseAmount} is not null and ${L.unitCost} is not null then ${L.quantity} * ${L.unitCost} + ${L.purchaseShippingFee} - ${L.csPurchaseAmount} else coalesce(${L.costAmount}, 0) + ${L.purchaseShippingFee} end)`
      : sql`(coalesce(${L.costAmount}, 0) + ${L.purchaseShippingFee})`;
  return {
    status,
    amount: sql<number>`coalesce(sum(case when ${counted} then ${amountExpr} else 0 end), 0)`,
    gross: sql<number>`coalesce(sum(case when ${counted} then ${L.quantity} * ${L.unitPrice} else 0 end), 0)`,
    shipping: sql<number>`coalesce(sum(case when ${counted} then ${L.salesShippingFee} else 0 end), 0)`,
    csAmount: sql<number>`coalesce(sum(case when ${counted} then ${csExpr} else 0 end), 0)`,
    csLines: sql<number>`coalesce(sum(case when ${counted} and ${L.quantity} > ${L.netQuantity} then 1 else 0 end), 0)`,
    purchase: sql<number>`coalesce(sum(case when ${counted} then ${purchaseExpr} else 0 end), 0)`,
    orders: basis.count === "lines" ? sql<number>`coalesce(sum(case when ${counted} then 1 else 0 end), 0)` : sql<number>`count(distinct case when ${counted} then coalesce(${L.orderId}, ${L.id}) end)`,
    quantity: sql<number>`coalesce(sum(case when ${counted} then ${L.netQuantity} else 0 end), 0)`,
    lines: sql<number>`coalesce(sum(case when ${counted} then 1 else 0 end), 0)`,
    buyers: sql<number>`count(distinct case when ${counted} then coalesce(${L.sellerId}, ${L.sellerName}) end)`,
    products: sql<number>`count(distinct case when ${counted} then coalesce(${L.productId}, ${L.baljuoraProductId}, ${L.productName}) end)`,
    // 매출 분석(2026-12-07)이 함께 씀: 셀 줄 조건 · 주문 수량(취소·반품 전, 평균 판매 단가용) · 판매가 있는 공급사 수 · 주문 수
    counted,
    orderedQuantity: sql<number>`coalesce(sum(case when ${counted} then ${L.quantity} else 0 end), 0)`,
    suppliers: sql<number>`count(distinct case when ${counted} then nullif(trim(${L.supplierName}), '') end)`,
    orderIds: sql<number>`count(distinct case when ${counted} then coalesce(${L.orderId}, ${L.id}) end)`
  };
}
export type BasisSql = ReturnType<typeof basisSql>;

/** 공급사 센터용 supplier_sales(날짜·공급사·상품별 판매·반품)를 판매 줄로 다시 만듭니다. */
async function rebuildSupplierSales(start: string, end: string) {
  const db = getDb();
  const productKey = sql<string>`coalesce(${baljuoraSalesLines.productId}, 'bj:' || ${baljuoraSalesLines.baljuoraProductId}, 'name:' || ${baljuoraSalesLines.productName})`;
  const rows = await db.select({
    saleDate: baljuoraSalesLines.saleDate,
    supplierName: baljuoraSalesLines.supplierName,
    productKey,
    productId: sql<string | null>`max(${baljuoraSalesLines.productId})`,
    productCode: sql<string | null>`max(${baljuoraSalesLines.productCode})`,
    productName: sql<string>`max(${baljuoraSalesLines.productName})`,
    quantity: sql<number>`sum(${baljuoraSalesLines.quantity})`,
    gross: sql<number>`sum(${baljuoraSalesLines.quantity} * ${baljuoraSalesLines.unitPrice})`,
    returnQuantity: sql<number>`sum(${baljuoraSalesLines.quantity} - ${baljuoraSalesLines.netQuantity})`,
    returnAmount: sql<number>`sum((${baljuoraSalesLines.quantity} - ${baljuoraSalesLines.netQuantity}) * ${baljuoraSalesLines.unitPrice})`,
    orders: sql<number>`count(distinct coalesce(${baljuoraSalesLines.orderId}, ${baljuoraSalesLines.id}))`
  }).from(baljuoraSalesLines)
    .where(and(gte(baljuoraSalesLines.saleDate, start), lte(baljuoraSalesLines.saleDate, end), revenueWhere(), sql`coalesce(trim(${baljuoraSalesLines.supplierName}), '') <> ''`))
    .groupBy(baljuoraSalesLines.saleDate, baljuoraSalesLines.supplierName, productKey);
  await db.delete(supplierSales).where(and(eq(supplierSales.source, SALES_SOURCE), gte(supplierSales.saleDate, start), lte(supplierSales.saleDate, end)));
  const now = nowIso();
  const inserts: Array<typeof supplierSales.$inferInsert> = [];
  for (const row of rows) {
    const supplierName = String(row.supplierName ?? "").trim();
    const base = { saleDate: row.saleDate, supplierName, productId: row.productId?.startsWith("bj:") ? null : row.productId, productCode: row.productCode, productName: row.productName, source: SALES_SOURCE, createdAt: now, updatedAt: now };
    const key = `${row.saleDate}|${supplierName}|${row.productKey}`;
    if (Number(row.quantity) > 0) inserts.push({ ...base, id: randomUUID(), kind: "sale", quantity: Number(row.quantity), amount: Number(row.gross), orderCount: Number(row.orders), externalId: `bj:${key}:sale` });
    if (Number(row.returnQuantity) > 0) inserts.push({ ...base, id: randomUUID(), kind: "return", quantity: Number(row.returnQuantity), amount: Number(row.returnAmount), orderCount: 0, externalId: `bj:${key}:return` });
  }
  for (const part of chunk(inserts, 60)) await db.insert(supplierSales).values(part);
  return inserts.length;
}

/** 책갈피가 판매 읽기를 마쳤을 때: 끝까지 읽었으면 기간 안의 사라진 줄을 지우고 공급사 센터 판매 내역을 다시 만듭니다. */
export async function finalizeSalesSync(input: { jobId: string; start: string; end: string; complete: boolean; lines: number; buyers: number; error: string | null }) {
  return guarded(async () => {
    const db = getDb();
    if (!isDateKey(input.start) || !isDateKey(input.end)) throw new DatabaseError("DATABASE_QUERY_FAILED", "판매 기간이 올바르지 않습니다.", 400);
    if (input.complete) {
      await db.delete(baljuoraSalesLines).where(and(
        gte(baljuoraSalesLines.saleDate, input.start),
        lte(baljuoraSalesLines.saleDate, input.end),
        sql`(${baljuoraSalesLines.syncJobId} IS NULL OR ${baljuoraSalesLines.syncJobId} <> ${input.jobId})`
      ));
    }
    await rebuildSupplierSales(input.start, input.end);
    const state: SalesSyncState = { at: nowIso(), jobId: input.jobId, start: input.start, end: input.end, complete: input.complete, lines: input.lines, buyers: input.buyers, error: input.error };
    await writeStore(STORE_SALES_STATE, state);
    // 같은 작업에서 읽은 발주오라 대시보드 숫자와 맞춰 DB센터 판매 계산 기준을 고릅니다(끝까지 읽은 판매만 — 줄이 빠지면 기준을 잘못 고를 수 있음).
    if (input.complete) {
      try {
        await calibrateFromDashboard(input.jobId);
      } catch (error) {
        console.error("[baljuora-sales] dashboard calibrate failed", error instanceof Error ? error.message : String(error));
      }
      // 잘 팔리는 순 자동 진열(2026-11-30): 관리자가 '주문 동기화가 끝날 때마다 자동으로 다시 진열'을 켜 두었을 때만(끝까지 받은 판매로)
      await autoArrangeAfterSalesSync();
    }
    return state;
  });
}

export async function getSalesSyncState() {
  return readStore<SalesSyncState | null>(STORE_SALES_STATE, null);
}

/** 동기화할 판매 기간: 이번 달 포함 최근 N개월(1일 ~ 오늘). 동기화 설정은 12개월까지, 매출 분석의 '작년 주문까지 불러오기'는 24개월까지(2026-12-07). */
export function salesRangeFor(months: number, today = seoulDateKey()) {
  const count = Math.min(24, Math.max(1, Math.round(months || 1)));
  return { start: `${nextMonthKey(today.slice(0, 7), -(count - 1))}-01`, end: today };
}

// ─── 발주오라 대시보드 숫자 맞추기(2026-11-27) ─────────────────────────────────
// 관리자 신고 "주문 동기화를 최신으로 했는데 나도건강 금액이 발주오라 대시보드(102건 4,257,500)와 다르다(DB센터 110건 385만원)":
// 발주오라 대시보드는 '주문일자 기준 · 배송비 포함'이고 DB센터는 배송비를 빼고 주문 수를 셌습니다. 책갈피가 주문 동기화 때 대시보드 숫자를
// 그대로 읽어 오면 저장해 두고(화면에 그대로 보여 줌), 판매 줄을 끝까지 받은 뒤 그 숫자와 가장 많이 맞는 계산 기준을 골라 DB센터 판매 숫자에 씁니다.

const DASHBOARD_PARAM_LIMIT = 10;
const DASHBOARD_TEXT_LIMIT = 300_000;

function cleanDashboardResponse(value: unknown): DashboardResponse | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const endpoint = typeof record.endpoint === "string" ? record.endpoint.replace(/^\/+/, "") : "";
  if (!(DASHBOARD_ENDPOINTS as readonly string[]).includes(endpoint)) return null;
  const params: Record<string, string> = {};
  if (record.params && typeof record.params === "object" && !Array.isArray(record.params)) {
    for (const [key, raw] of Object.entries(record.params as Record<string, unknown>).slice(0, DASHBOARD_PARAM_LIMIT)) {
      if (typeof raw === "string" || typeof raw === "number") params[key.slice(0, 40)] = String(raw).slice(0, 100);
    }
  }
  const status = typeof record.status === "number" && Number.isFinite(record.status) ? Math.round(record.status) : 0;
  return {
    endpoint: endpoint as DashboardEndpoint,
    params,
    fromPage: record.fromPage === true,
    status,
    ...(status >= 200 && status < 300 ? { data: record.data ?? null } : { error: typeof record.error === "string" ? record.error.slice(0, 300) : null })
  };
}

/** 책갈피가 보낸 발주오라 대시보드 응답 저장(작업마다 마지막 것). 응답 구조(칸 이름만)를 서버 기록에 남깁니다. */
export async function ingestBaljuoraDashboard(raw: unknown, jobId: string) {
  return guarded(async () => {
    const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const responses = (Array.isArray(record.responses) ? record.responses : []).slice(0, 16).map(cleanDashboardResponse).filter((item): item is DashboardResponse => item !== null);
    const value: BaljuoraDashboardRaw = {
      at: typeof record.at === "string" && Number.isFinite(Date.parse(record.at)) ? new Date(Date.parse(record.at)).toISOString() : nowIso(),
      jobId,
      page: typeof record.page === "string" ? record.page.slice(0, 120) : null,
      responses
    };
    let text = JSON.stringify(value);
    if (text.length > DASHBOARD_TEXT_LIMIT) {
      // 너무 크면 응답 내용 대신 구조만 남깁니다(화면에는 '읽지 못함').
      value.responses = responses.map((item) => ({ ...item, data: item.data === undefined ? undefined : { tooLarge: true } }));
      text = JSON.stringify(value);
    }
    await writeStore(STORE_DASHBOARD, value);
    const read = responses.filter((item) => item.status >= 200 && item.status < 300).length;
    const failed = responses.length - read;
    console.log("[baljuora-sales] dashboard", JSON.stringify({
      jobId,
      read,
      failed,
      shape: responses.map((item) => ({ endpoint: item.endpoint, params: Object.keys(item.params), fromPage: item.fromPage, status: item.status, shape: item.status >= 200 && item.status < 300 ? dashboardShape(item.data) : null, error: item.error ?? null }))
    }).slice(0, 6000));
    return { read, failed };
  });
}

export { getSalesBasis };

/** 운영 홈 주문 동기화 요약: 마지막으로 읽은 발주오라 대시보드 '최근 7일간 주문 현황'(없거나 못 읽으면 null) */
export async function getOfficialRecentOrders() {
  try {
    const raw = await readDashboardRaw();
    if (!raw) return null;
    const view = parseBaljuoraDashboard(raw, seoulDateKey());
    return view.recentOrders ? { at: view.at, jobId: raw.jobId, items: view.recentOrders.items } : null;
  } catch {
    return null;
  }
}

/** 운영 홈·판매 현황 '발주오라 대시보드' 칸: 마지막 주문 동기화 때 읽은 발주오라 숫자 + 같은 기준의 DB센터 계산 */
// 상품별 매출 사진(2026-11-30 관리자 요청 "상품별 매출도 오늘 잘 팔린 상품처럼 썸네일"): 그 기간 판매 줄 중 같은 이름(nameKey) 줄의
// 연결 DB센터 상품(줄이 가장 많은 상품) 이미지 → 연결이 없거나 이미지가 없으면 같은 이름의 DB센터 상품(지운 상품 제외) 이미지 → 없으면 null(화면은 상자 그림)
async function productThumbs(names: string[], from: string, to: string): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  const wanted = new Set(names.map((name) => nameKey(name)).filter(Boolean));
  if (wanted.size === 0) return result;
  const db = getDb();
  const L = baljuoraSalesLines;
  const rows = await db.select({ productName: L.productName, productId: L.productId, lines: sql<number>`count(*)` })
    .from(L)
    .where(and(gte(L.saleDate, from), lte(L.saleDate, to), isNotNull(L.productId)))
    .groupBy(L.productName, L.productId);
  const idByName = new Map<string, { id: string; lines: number }>();
  for (const row of rows) {
    const key = nameKey(row.productName);
    if (!row.productId || !wanted.has(key)) continue;
    const previous = idByName.get(key);
    if (!previous || Number(row.lines) > previous.lines) idByName.set(key, { id: row.productId, lines: Number(row.lines) });
  }
  const ids = [...new Set([...idByName.values()].map((item) => item.id))];
  const imageById = new Map<string, string | null>();
  if (ids.length > 0) {
    for (const row of await db.select({ id: products.id, imageUrl: products.imageUrl }).from(products).where(inArray(products.id, ids))) imageById.set(row.id, row.imageUrl);
  }
  for (const [key, hit] of idByName) result.set(key, imageById.get(hit.id) || null);
  const missing = new Set([...wanted].filter((key) => !result.get(key)));
  if (missing.size > 0) {
    for (const row of await db.select({ name: products.name, imageUrl: products.imageUrl }).from(products).where(and(isNull(products.deletedAt), isNotNull(products.imageUrl)))) {
      const key = nameKey(row.name);
      if (missing.has(key) && row.imageUrl && !result.get(key)) result.set(key, row.imageUrl);
    }
  }
  return result;
}

export async function getOfficialDashboard() {
  return guarded(async () => {
    const [raw, { basis, stored }, syncState] = await Promise.all([readDashboardRaw(), getSalesBasis(), getSalesSyncState()]);
    if (!raw) return { available: false as const, basis, basisText: describeSalesBasis(basis), calibration: stored, sync: syncState };
    // 발주오라 '오늘·이번달'은 그 숫자를 읽은 날(마지막 주문 동기화) 기준
    const today = dashboardDay(raw);
    const view = parseBaljuoraDashboard(raw, today);
    const range = dashboardLineRange(today);
    const lines = await loadDashboardLines(range.from, range.to);
    const rule = csRuleOf(stored);
    const ours = compareDashboard(lines, view, basis, today, rule);
    if (view.topProducts && ours.products.length > 0) {
      const thumbs = await productThumbs(ours.products.map((row) => row.name), view.topProducts.period.from, view.topProducts.period.to).catch(() => new Map<string, string | null>());
      ours.products = ours.products.map((row) => ({ ...row, imageUrl: thumbs.get(nameKey(row.name)) ?? null }));
    }
    const recentOurs = await recentOrderStatus({ at: raw.at, ...recentSettingsOf(stored) });
    // 기간마다 발주오라 취소·반품 요청 금액을 읽은 줄 수(없으면 화면에 "다음 주문 동기화 때 발주오라 금액으로" 안내)
    const csCoverage = Object.fromEntries(dashboardRanges(today).map((item) => [item.key, exactCsCoverage(lines, basis, item.from, item.to)]));
    // 상품별 매출 '주문' 숫자를 센 방식(기준과 다를 때만 화면 '계산 기준'에 적음)
    const productCountText = ours.productCount && ours.productCount !== "basis" ? describeProductCount(ours.productCount) : null;
    return { available: true as const, today, view, ours, recentOurs, basis, basisText: describeSalesBasis(basis), csRule: rule, csRuleText: describeCsRule(rule), recentText: recentOurs.window ? describeRecentWindow(recentOurs.window) : null, productCountText, calibration: stored, sync: syncState, csCoverage };
  });
}

// ─── 취소·반품 규칙 고치기(2026-11-29 4차) ─────────────────────────────────────
// 판매 현황·매출처 SQL은 줄의 주문일에 저장된 발주오라 취소·반품 금액(csSalesAmount — 완료된 요청·교환 포함)을 뺍니다. 주문 동기화 때 발주오라
// 숫자로 고른 취소·반품 규칙(sales-basis getCsRule)이 그와 다르면(접수일·처리일 기준 등) 그 차이만큼 기간·상품·공급사·매출처·카테고리 금액을 고칩니다.

export type CsDeltaRow = { date: string; sales: number; purchase: number; productKey: string; supplierKey: string; sellerId: string | null; sellerName: string | null; categoryId: string | null };

function supplierGroupKey(name: string | null) {
  return (name ?? "").trim() || "(공급사 미지정)";
}

export async function salesCsDeltas(basis: SalesBasis, rule: CsRule, withCs: boolean, from: string, to: string): Promise<CsDeltaRow[]> {
  if (!withCs || basis.amount !== "exact" || sameCsRule(rule, DEFAULT_CS_RULE)) return [];
  const L = baljuoraSalesLines;
  const rows = await getDb().select({
    id: L.id, orderId: L.orderId, saleDate: L.saleDate, status: L.status, sellerId: L.sellerId, sellerName: L.sellerName, productId: L.productId,
    baljuoraProductId: L.baljuoraProductId, productName: L.productName, supplierName: L.supplierName, categoryId: L.categoryId, quantity: L.quantity,
    netQuantity: L.netQuantity, unitPrice: L.unitPrice, amount: L.amount, costAmount: L.costAmount, unitCost: L.unitCost, salesShippingFee: L.salesShippingFee,
    purchaseShippingFee: L.purchaseShippingFee, csJson: L.csJson, csSalesAmount: L.csSalesAmount, csPurchaseAmount: L.csPurchaseAmount
  }).from(L).where(and(gte(L.saleDate, addDays(from, -120)), lte(L.saleDate, to), sql`${L.csJson} IS NOT NULL AND ${L.csJson} <> '[]'`));
  const meta = new Map<string, Omit<CsDeltaRow, "date" | "sales" | "purchase">>();
  const numberOrNull = (value: unknown) => value === null || value === undefined ? null : Number(value);
  const lines: DashboardSalesLine[] = rows.map((row) => {
    meta.set(row.id, { productKey: row.productId ?? row.baljuoraProductId ?? row.productName, supplierKey: supplierGroupKey(row.supplierName), sellerId: row.sellerId, sellerName: row.sellerName, categoryId: row.categoryId });
    return {
      id: row.id, orderId: row.orderId, saleDate: row.saleDate, status: row.status, sellerName: row.sellerName, productName: row.productName,
      quantity: Number(row.quantity ?? 0), netQuantity: Number(row.netQuantity ?? 0), unitPrice: Number(row.unitPrice ?? 0), amount: Number(row.amount ?? 0),
      costAmount: numberOrNull(row.costAmount), unitCost: numberOrNull(row.unitCost), salesShippingFee: Number(row.salesShippingFee ?? 0),
      purchaseShippingFee: Number(row.purchaseShippingFee ?? 0), csSales: numberOrNull(row.csSalesAmount), csPurchase: numberOrNull(row.csPurchaseAmount),
      cs: (() => { try { return cleanCsRequests(JSON.parse(String(row.csJson))); } catch { return null; } })()
    };
  });
  const prior = await readPriorCs().catch(() => null);
  for (const line of prior?.lines ?? []) {
    if (!meta.has(line.id)) meta.set(line.id, { productKey: line.productId ?? line.baljuoraProductId ?? line.productName, supplierKey: supplierGroupKey(line.supplierName), sellerId: line.sellerId, sellerName: line.sellerName, categoryId: line.categoryId });
  }
  const all = [...lines, ...priorDashboardLines(prior, new Set(rows.map((row) => row.id)))];
  return csRuleDeltas(all, basis, rule)
    .filter((delta) => delta.date >= from && delta.date <= to && meta.has(delta.line.id))
    .map((delta) => ({ date: delta.date, sales: delta.sales, purchase: delta.purchase, ...meta.get(delta.line.id)! }));
}

/** 합계에 고칠 값 더하기(실매출·실매입 += 값, 취소·반품 −= 값) */
function withDeltas(totals: Totals, deltas: CsDeltaRow[], from: string, to: string): Totals {
  let sales = 0;
  let purchase = 0;
  for (const delta of deltas) {
    if (delta.date < from || delta.date > to) continue;
    sales += delta.sales;
    purchase += delta.purchase;
  }
  if (sales === 0 && purchase === 0) return totals;
  return { ...totals, amount: totals.amount + sales, returnAmount: totals.returnAmount - sales, purchase: totals.purchase + purchase };
}

/** 묶음(상품·공급사·매출처·카테고리·날짜)마다 고칠 값을 더하고, 금액 순서였으면 다시 줄 세움 */
function adjustGroups<T extends { amount: number }>(rows: T[], keyOf: (row: T) => string, deltas: CsDeltaRow[], deltaKey: (delta: CsDeltaRow) => string, options: { limit?: number; sort?: boolean } = {}): T[] {
  if (deltas.length === 0) return options.limit ? rows.slice(0, options.limit) : rows;
  const sums = new Map<string, number>();
  for (const delta of deltas) sums.set(deltaKey(delta), (sums.get(deltaKey(delta)) ?? 0) + delta.sales);
  const adjusted = rows.map((row) => {
    const add = sums.get(keyOf(row)) ?? 0;
    return add ? { ...row, amount: row.amount + add } : row;
  });
  if (options.sort) adjusted.sort((a, b) => b.amount - a.amount);
  return options.limit ? adjusted.slice(0, options.limit) : adjusted;
}

// ─── 판매 현황(대시보드) ─────────────────────────────────────────────────────

// amount = 판매 금액(발주오라 실매출 = gross + shipping − returnAmount) · orders = 주문건수 · returnAmount = 매출 취소/반품(c) · csLines = 취소·반품 줄 수 ·
// gross = 매출(a, 취소 전) · shipping = 매출배송비(b) · purchase = 실매입(발주오라 e+f−g)
type Totals = { amount: number; quantity: number; orders: number; buyers: number; cost: number; returnAmount: number; lines: number; gross: number; shipping: number; csLines: number; purchase: number };

async function totalsFor(where: SQL | undefined, b: BasisSql): Promise<Totals> {
  const rows = await getDb().select({
    amount: b.amount,
    quantity: b.quantity,
    orders: b.orders,
    buyers: b.buyers,
    cost: sql<number>`coalesce(sum(${baljuoraSalesLines.costAmount}), 0)`,
    returnAmount: b.csAmount,
    lines: b.lines,
    gross: b.gross,
    shipping: b.shipping,
    csLines: b.csLines,
    purchase: b.purchase
  }).from(baljuoraSalesLines).where(where);
  const row = rows[0];
  const num = (value: unknown) => Number(value ?? 0);
  return { amount: num(row?.amount), quantity: num(row?.quantity), orders: num(row?.orders), buyers: num(row?.buyers), cost: num(row?.cost), returnAmount: num(row?.returnAmount), lines: num(row?.lines), gross: num(row?.gross), shipping: num(row?.shipping), csLines: num(row?.csLines), purchase: num(row?.purchase) };
}

/**
 * 판매 현황·운영 홈 기간이 발주오라 대시보드 기간(오늘·어제·이번달·저번달 — 마지막 주문 동기화 날 기준)과 같으면 발주오라 숫자 그대로
 * (월별 통계와 같은 칸: 주문건수·취소/반품건수·매출·매출배송비·매출 취소/반품·실매출·실매입·마진). 이번달은 동기화 뒤 날이 지나도
 * (그 뒤 주문 줄이 아직 없으니) 그 달 1일부터면 씁니다.
 */
function officialPeriodFor(raw: BaljuoraDashboardRaw | null, from: string, to: string) {
  if (!raw) return null;
  const day = dashboardDay(raw);
  const view = parseBaljuoraDashboard(raw, day);
  const ranges = dashboardRanges(day);
  for (const row of view.periods ?? []) {
    const range = ranges.find((item) => item.key === row.key);
    if (!range || row.sales === null) continue;
    const same = row.key === "thisMonth"
      ? from === range.from && to >= range.to && to.slice(0, 7) === range.from.slice(0, 7)
      : from === range.from && to === range.to;
    if (same) return { ...row, at: raw.at, day, from: range.from, to: range.to } as OfficialPeriodRow & { at: string; day: string; from: string; to: string };
  }
  return null;
}

async function topProducts(where: SQL | undefined, limit: number, b: BasisSql) {
  const key = sql<string>`coalesce(${baljuoraSalesLines.productId}, ${baljuoraSalesLines.baljuoraProductId}, ${baljuoraSalesLines.productName})`;
  const rows = await getDb().select({
    key,
    productId: sql<string | null>`max(${baljuoraSalesLines.productId})`,
    name: sql<string>`max(${baljuoraSalesLines.productName})`,
    supplierName: sql<string | null>`max(${baljuoraSalesLines.supplierName})`,
    categoryId: sql<string | null>`max(${baljuoraSalesLines.categoryId})`,
    amount: b.amount,
    quantity: b.quantity,
    orders: b.orders
  }).from(baljuoraSalesLines).where(where).groupBy(key).having(sql`${b.lines} > 0`).orderBy(sql`${b.amount} desc`).limit(limit);
  return rows.map((row) => ({ key: row.key, productId: row.productId, name: row.name, supplierName: row.supplierName, categoryId: row.categoryId, amount: Number(row.amount), quantity: Number(row.quantity), orders: Number(row.orders) }));
}

function shiftDays(from: string, to: string) {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return { start: addDays(from, -days), end: addDays(from, -1), days };
}

export async function getSalesDashboard(input: { from?: string | null; to?: string | null }) {
  return guarded(async () => {
    const db = getDb();
    const today = seoulDateKey();
    let from = isDateKey(input.from) ? input.from : `${today.slice(0, 7)}-01`;
    let to = isDateKey(input.to) ? input.to : today;
    if (from > to) [from, to] = [to, from];
    // 계산 기준(2026-11-27): 발주오라 대시보드와 같게 — 배송비 포함 · 주문 상품 줄 · 전량 취소·반품 줄 뺌(주문 동기화 때 발주오라 숫자로 맞춰 고름)
    const [{ basis, stored }, dashboardRaw, withCs] = await Promise.all([getSalesBasis(), readDashboardRaw(), salesCsColumnsReady()]);
    const b = basisSql(basis, withCs);
    const inRange = and(gte(baljuoraSalesLines.saleDate, from), lte(baljuoraSalesLines.saleDate, to), b.status);
    const todayWhere = and(eq(baljuoraSalesLines.saleDate, today), b.status);
    const previous = shiftDays(from, to);
    const previousWhere = and(gte(baljuoraSalesLines.saleDate, previous.start), lte(baljuoraSalesLines.saleDate, previous.end), b.status);
    // 취소·반품 규칙이 기본과 다르면 고칠 값(기본이면 빈 목록 — 예전과 같은 SQL 그대로)
    const csRule = csRuleOf(stored);
    const allDeltas = await salesCsDeltas(basis, csRule, withCs, previous.start < today ? previous.start : today, to > today ? to : today);
    const deltas = allDeltas.filter((delta) => delta.date >= from && delta.date <= to);
    const todayDeltas = allDeltas.filter((delta) => delta.date === today);
    // 고칠 값이 있으면 순위가 바뀔 수 있어 넉넉히 읽고 다시 줄 세움
    const extra = allDeltas.length > 0 ? 40 : 0;

    const supplierKey = sql<string>`coalesce(nullif(trim(${baljuoraSalesLines.supplierName}), ''), '(공급사 미지정)')`;
    const buyerKey = sql<string>`coalesce(${baljuoraSalesLines.sellerId}, ${baljuoraSalesLines.sellerName}, '(매출처 미지정)')`;
    const [totals, todayTotals, previousTotals, pendingRows, daily, products10, todayTop, suppliers10, categoryRows, buyers10, anyRows, categoryNames, syncState] = await Promise.all([
      totalsFor(inRange, b),
      totalsFor(todayWhere, b),
      totalsFor(previousWhere, b),
      db.select({ count: sql<number>`count(*)`, amount: sql<number>`coalesce(sum(${baljuoraSalesLines.amount}), 0)` }).from(baljuoraSalesLines)
        .where(and(gte(baljuoraSalesLines.saleDate, from), lte(baljuoraSalesLines.saleDate, to), sql`lower(${baljuoraSalesLines.status}) = 'pending'`)),
      db.select({ date: baljuoraSalesLines.saleDate, amount: b.amount, orders: b.orders, quantity: b.quantity })
        .from(baljuoraSalesLines).where(inRange).groupBy(baljuoraSalesLines.saleDate).orderBy(asc(baljuoraSalesLines.saleDate)),
      topProducts(inRange, 10 + extra, b),
      topProducts(todayWhere, 5 + extra, b),
      db.select({ name: supplierKey, amount: b.amount, quantity: b.quantity, products: b.products })
        .from(baljuoraSalesLines).where(inRange).groupBy(supplierKey).having(sql`${b.lines} > 0`).orderBy(sql`${b.amount} desc`).limit(10 + extra),
      db.select({ categoryId: baljuoraSalesLines.categoryId, amount: b.amount, quantity: b.quantity })
        .from(baljuoraSalesLines).where(inRange).groupBy(baljuoraSalesLines.categoryId).having(sql`${b.lines} > 0`).orderBy(sql`${b.amount} desc`),
      db.select({ key: buyerKey, name: sql<string>`coalesce(max(${baljuoraSalesLines.sellerName}), '(매출처 미지정)')`, amount: b.amount, orders: b.orders, quantity: b.quantity })
        .from(baljuoraSalesLines).where(inRange).groupBy(buyerKey).having(sql`${b.lines} > 0`).orderBy(sql`${b.amount} desc`).limit(10 + extra),
      db.select({ id: baljuoraSalesLines.id }).from(baljuoraSalesLines).limit(1),
      db.select({ id: categories.id, name: categories.name }).from(categories),
      getSalesSyncState()
    ]);
    const categoryName = new Map(categoryNames.map((row) => [row.id, row.name]));
    const named = <T extends { categoryId: string | null }>(row: T) => ({ ...row, categoryName: row.categoryId ? categoryName.get(row.categoryId) ?? "(삭제된 카테고리)" : "DB센터 미연결 상품" });
    // 상품 썸네일(2026-11-24 관리자 요청 "잘 팔린 상품·TOP 10 앞에 상품 이미지"): DB센터 상품과 이어진 줄만 그 상품 이미지를 붙입니다.
    const imageIds = [...new Set([...products10, ...todayTop].map((row) => row.productId).filter((id): id is string => Boolean(id)))];
    const imageRows = imageIds.length > 0 ? await db.select({ id: products.id, imageUrl: products.imageUrl }).from(products).where(inArray(products.id, imageIds)) : [];
    const imageById = new Map(imageRows.map((row) => [row.id, row.imageUrl]));
    const withImage = <T extends { productId: string | null; categoryId: string | null }>(row: T) => ({ ...named(row), imageUrl: row.productId ? imageById.get(row.productId) ?? null : null });
    const productKeyOf = (row: { key: string }) => row.key;
    const topProductRows = adjustGroups(products10, productKeyOf, deltas, (delta) => delta.productKey, { limit: 10, sort: true });
    const todayTopRows = adjustGroups(todayTop, productKeyOf, todayDeltas, (delta) => delta.productKey, { limit: 5, sort: true });
    const supplierRows = adjustGroups(suppliers10.map((row) => ({ name: row.name, amount: Number(row.amount), quantity: Number(row.quantity), products: Number(row.products) })), (row) => row.name, deltas, (delta) => delta.supplierKey, { limit: 10, sort: true });
    const categoryList = adjustGroups(categoryRows.map((row) => ({ categoryId: row.categoryId, amount: Number(row.amount), quantity: Number(row.quantity) })), (row) => String(row.categoryId ?? ""), deltas, (delta) => String(delta.categoryId ?? ""), { sort: true });
    const buyerRows = adjustGroups(buyers10.map((row) => ({ key: row.key, name: row.name, amount: Number(row.amount), orders: Number(row.orders), quantity: Number(row.quantity) })), (row) => row.key, deltas, (delta) => delta.sellerId ?? delta.sellerName ?? "(매출처 미지정)", { limit: 10, sort: true });
    const dailyRows = adjustGroups(daily.map((row) => ({ date: row.date, amount: Number(row.amount), orders: Number(row.orders), quantity: Number(row.quantity) })), (row) => row.date, deltas, (delta) => delta.date);
    // 두고푸드 수익 나눠 보기(판매수수료 예상 · 일반 도매 마진 · 배송비 차익 · 공급사에 줄 배송비)
    // (판매 분석이라 정산 시작일(2026-11-01)과 상관없이 고른 기간 그대로 — 발주는 주문일(판매 현황과 같게, 공급사 정산은 발주일), 취소·반품은 처리일)
    const [ledgers, directory] = await Promise.all([ledgerBySupplier(from, to, { cutoff: false, basis: "order" }), loadSettlementDirectory()]);
    return {
      from,
      to,
      today,
      hasData: anyRows.length > 0,
      totals: withDeltas(totals, deltas, from, to),
      breakdown: profitBreakdown(ledgers, directory),
      previous: (() => { const value = withDeltas(previousTotals, allDeltas, previous.start, previous.end); return { from: previous.start, to: previous.end, amount: value.amount, orders: value.orders }; })(),
      pending: { count: Number(pendingRows[0]?.count ?? 0), amount: Number(pendingRows[0]?.amount ?? 0) },
      todaySales: { totals: withDeltas(todayTotals, todayDeltas, today, today), topProducts: todayTopRows.map(withImage) },
      daily: dailyRows,
      topProducts: topProductRows.map(withImage),
      topSuppliers: supplierRows,
      categories: categoryList.map((row) => named(row)),
      topBuyers: buyerRows,
      // 숫자 계산 기준(화면 작은 글씨 "배송비 포함 · 주문 상품 줄 수 …")
      basis,
      basisText: describeSalesBasis(basis),
      csRule,
      csRuleText: describeCsRule(csRule),
      // 발주오라 월별 통계·기간별 매출과 같은 기간이면 발주오라 숫자 그대로(화면은 이 숫자를 먼저 보여 줌)
      official: officialPeriodFor(dashboardRaw, from, to),
      sync: syncState
    };
  });
}

// ─── 매출처(셀러) ─────────────────────────────────────────────────────────────

function buyerOverrides(row: Pick<BaljuoraBuyer, "overrides">): BuyerOverrides {
  const value = parseJson<Record<string, unknown>>(row.overrides, {});
  const result: BuyerOverrides = {};
  for (const field of BUYER_OVERRIDE_FIELDS) if (typeof value[field] === "string" && value[field]) result[field] = value[field] as string;
  return result;
}

/** DB센터에서 고친 칸을 반영한 세금계산서용 매출처 정보 */
export function effectiveBuyer(row: BaljuoraBuyer): HometaxBuyer & { overridden: string[] } {
  const overrides = buyerOverrides(row);
  const pick = (field: keyof BuyerOverrides, value: string | null) => overrides[field] ?? value ?? "";
  const address = [pick("address", row.address), pick("addressDetail", row.addressDetail)].filter(Boolean).join(" ");
  return {
    key: row.id,
    name: pick("companyName", row.companyName),
    businessNumber: normalizeBusinessNumber(pick("businessNumber", row.businessNumber)),
    companyName: pick("companyName", row.companyName),
    ceoName: pick("representativeName", row.representativeName),
    address,
    businessType: pick("businessType", row.businessType),
    businessItem: pick("businessCategory", row.businessCategory),
    email: pick("email", row.email),
    overridden: Object.keys(overrides)
  };
}

export async function listBuyers(input: { search?: string | null } = {}) {
  return guarded(async () => {
    const db = getDb();
    const month = seoulDateKey().slice(0, 7);
    const { start, end } = monthRange(month);
    const buyerKey = sql<string>`coalesce(${baljuoraSalesLines.sellerId}, 'name:' || ${baljuoraSalesLines.sellerName})`;
    // 판매 현황과 같은 계산 기준(발주오라 대시보드와 맞춤: 배송비 포함 · 주문 상품 줄 …)
    const [{ basis, stored }, withCs] = await Promise.all([getSalesBasis(), salesCsColumnsReady()]);
    const b = basisSql(basis, withCs);
    // 취소·반품 규칙이 기본과 다르면 매출처 금액을 그 규칙으로(이번 달 · 동기화로 읽은 전체 기간)
    const csRule = csRuleOf(stored);
    const buyerDeltas = await salesCsDeltas(basis, csRule, withCs, "2000-01-01", end);
    const deltaKey = (delta: CsDeltaRow) => delta.sellerId ?? `name:${delta.sellerName}`;
    const [rows, stats, monthStats, state] = await Promise.all([
      db.select().from(baljuoraBuyers).orderBy(asc(baljuoraBuyers.companyName)),
      db.select({ key: buyerKey, name: sql<string | null>`max(${baljuoraSalesLines.sellerName})`, amount: b.amount, orders: b.orders, lastDate: sql<string>`max(${baljuoraSalesLines.saleDate})` })
        .from(baljuoraSalesLines).where(b.status).groupBy(buyerKey),
      db.select({ key: buyerKey, amount: b.amount })
        .from(baljuoraSalesLines).where(and(gte(baljuoraSalesLines.saleDate, start), lte(baljuoraSalesLines.saleDate, end), b.status)).groupBy(buyerKey),
      getSalesSyncState()
    ]);
    const allAdjust = new Map<string, number>();
    const monthAdjust = new Map<string, number>();
    for (const delta of buyerDeltas) {
      allAdjust.set(deltaKey(delta), (allAdjust.get(deltaKey(delta)) ?? 0) + delta.sales);
      if (delta.date >= start && delta.date <= end) monthAdjust.set(deltaKey(delta), (monthAdjust.get(deltaKey(delta)) ?? 0) + delta.sales);
    }
    const statByKey = new Map(stats.map((row) => [row.key, { ...row, amount: Number(row.amount) + (allAdjust.get(row.key) ?? 0) }]));
    const monthByKey = new Map(monthStats.map((row) => [row.key, Number(row.amount) + (monthAdjust.get(row.key) ?? 0)]));
    const matched = new Set<string>();
    const keyword = (input.search ?? "").trim().toLowerCase();
    const buyers = rows.map((row) => {
      const effective = effectiveBuyer(row);
      const keys = [row.id, `name:${row.companyName}`];
      const stat = keys.map((key) => statByKey.get(key)).find(Boolean);
      keys.forEach((key) => { if (statByKey.has(key)) matched.add(key); });
      const monthAmount = keys.reduce((sum, key) => sum + (monthByKey.get(key) ?? 0), 0);
      return {
        id: row.id,
        companyName: row.companyName,
        representativeName: row.representativeName,
        businessNumber: row.businessNumber,
        businessType: row.businessType,
        businessCategory: row.businessCategory,
        email: row.email,
        phone: row.phone,
        managerName: row.managerName,
        zipCode: row.zipCode,
        address: row.address,
        addressDetail: row.addressDetail,
        groupName: row.groupName,
        status: row.status,
        orderAcceptType: row.orderAcceptType,
        username: row.username,
        lastLoginAt: row.lastLoginAt,
        joinedAt: row.joinedAt,
        memo: row.memo,
        overrides: buyerOverrides(row),
        invoice: effective,
        invoiceProblems: hometaxBuyerProblems(effective),
        lastSyncedAt: row.lastSyncedAt,
        totalAmount: Number(stat?.amount ?? 0),
        orderCount: Number(stat?.orders ?? 0),
        lastOrderDate: stat?.lastDate ?? null,
        monthAmount
      };
    }).filter((buyer) => !keyword || [buyer.companyName, buyer.representativeName, buyer.businessNumber, buyer.username, buyer.managerName, buyer.email, buyer.phone, buyer.groupName]
      .some((value) => value && value.toLowerCase().includes(keyword)));
    // 판매 줄에는 있는데 매출처 목록에 없는 이름(매출처를 아직 불러오지 않았거나 지워진 매출처)
    const unknownSellers = stats.filter((row) => !matched.has(row.key)).map((row) => ({ name: row.name ?? row.key, amount: Number(row.amount), orders: Number(row.orders) }))
      .sort((first, second) => second.amount - first.amount).slice(0, 50);
    return { buyers, total: rows.length, month, unknownSellers, sync: state };
  });
}

export async function updateBuyer(id: string, input: { overrides?: Record<string, string | null> | null; memo?: string | null }) {
  return guarded(async () => {
    const db = getDb();
    const rows = await db.select().from(baljuoraBuyers).where(eq(baljuoraBuyers.id, id)).limit(1);
    const row = rows[0];
    if (!row) throw new DatabaseError("DATABASE_QUERY_FAILED", "매출처를 찾을 수 없습니다.", 404);
    const patch: Partial<typeof baljuoraBuyers.$inferInsert> = { updatedAt: nowIso() };
    if (input.overrides !== undefined) {
      const next: BuyerOverrides = { ...buyerOverrides(row) };
      for (const field of BUYER_OVERRIDE_FIELDS) {
        if (!input.overrides || !(field in input.overrides)) continue;
        const value = cleanText(input.overrides[field], field === "address" || field === "addressDetail" ? 200 : 120);
        // 발주오라 값과 같으면 고친 값으로 두지 않습니다(발주오라에서 바뀌면 그대로 따라감).
        const synced = (row as Record<string, unknown>)[field];
        if (!value || value === synced) delete next[field];
        else next[field] = field === "businessNumber" ? normalizeBusinessNumber(value) : value;
      }
      patch.overrides = Object.keys(next).length > 0 ? JSON.stringify(next) : null;
    }
    if (input.memo !== undefined) patch.memo = cleanText(input.memo, 500);
    await db.update(baljuoraBuyers).set(patch).where(eq(baljuoraBuyers.id, id));
    const updated = await db.select().from(baljuoraBuyers).where(eq(baljuoraBuyers.id, id)).limit(1);
    const effective = effectiveBuyer(updated[0]);
    return { id, overrides: buyerOverrides(updated[0]), memo: updated[0].memo, invoice: effective, invoiceProblems: hometaxBuyerProblems(effective) };
  });
}

// ─── 홈택스 신고 파일 ─────────────────────────────────────────────────────────

function cleanHometaxSettings(input: unknown, base: HometaxSettings): HometaxSettings {
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const supplierInput = record.supplier && typeof record.supplier === "object" ? record.supplier as Record<string, unknown> : {};
  const field = (key: keyof HometaxSettings["supplier"], max: number) => key in supplierInput ? cleanText(supplierInput[key], max) ?? "" : base.supplier[key];
  return {
    supplier: {
      businessNumber: normalizeBusinessNumber(field("businessNumber", 20)).slice(0, 10),
      branchNumber: normalizeBusinessNumber(field("branchNumber", 10)).slice(0, 4),
      companyName: field("companyName", 70),
      ceoName: field("ceoName", 30),
      address: field("address", 150),
      businessType: field("businessType", 40),
      businessItem: field("businessItem", 60),
      email: field("email", 60)
    },
    vatIncluded: typeof record.vatIncluded === "boolean" ? record.vatIncluded : base.vatIncluded,
    receiptType: record.receiptType === "01" || record.receiptType === "02" ? record.receiptType : base.receiptType,
    includeShipping: typeof record.includeShipping === "boolean" ? record.includeShipping : base.includeShipping,
    commissionVatIncluded: typeof record.commissionVatIncluded === "boolean" ? record.commissionVatIncluded : base.commissionVatIncluded
  };
}

export async function getHometaxSettings(): Promise<HometaxSettings> {
  return cleanHometaxSettings(await readStore<unknown>(STORE_HOMETAX, {}), DEFAULT_HOMETAX_SETTINGS);
}

export async function saveHometaxSettings(input: unknown) {
  const next = cleanHometaxSettings(input, await getHometaxSettings());
  await writeStore(STORE_HOMETAX, next);
  return next;
}

/** 발주오라 매출처관리대장처럼 취소·반품을 처리한 날(처리 시각, 없으면 접수 시각) — 완료된 요청만 · 교환 포함 */
const TAX_CS_EVENT_RULE: CsRule = { date: "confirmed", status: "done", exchange: true, lines: "counted" };

/** 판매 줄 하나의 처리한 취소·반품(날·금액 = 상품 + 배송비 환불 − 회수비·종류). 요청을 모르는 예전 줄은 빈 목록 */
function taxCsEventsOf(csJson: string | null | undefined, unitPrice: number, orderDate: string): Array<{ date: string; amount: number; type: string }> {
  if (!csJson) return [];
  let requests: ReturnType<typeof cleanCsRequests> = null;
  try {
    requests = cleanCsRequests(JSON.parse(csJson));
  } catch {
    return [];
  }
  const events: Array<{ date: string; amount: number; type: string }> = [];
  for (const request of requests ?? []) {
    if (!csRequestDone(request)) continue;
    const one = csRequestAmounts(request, unitPrice, null);
    const amount = one.salesGoods + one.salesShipping;
    if (amount === 0) continue;
    events.push({ date: csRequestDate(request, TAX_CS_EVENT_RULE, orderDate), amount, type: String(request.type ?? "") });
  }
  return events;
}

/**
 * 세금계산서에서 뺄 '발주오라 처리 전' 취소·반품(2026-12-24 관리자 요청 "환불을 하면 세금계산서를 발행할 이유가 없다 — (주) 두고홀딩스가 환불한 것을
 * 세금계산서로 내면 잘못 발행"): 완료된 요청은 csSalesAmount로 이미 빠져 있고, 아직 완료되지 않은(접수만 된) 취소·반품도 환불할 것이라 뺍니다.
 * DB센터 환불 송금에서 '송금했어요'·'송금 안 함(예치금 등)'으로 표시한 요청은 refunded(이미 돈을 돌려줌)로 셉니다.
 * 발주오라가 요청을 거절·철회하면 다음 주문 동기화부터 다시 매출로 들어가요(발행한 기간이면 '판매가 바뀜' → 수정세금계산서).
 */
function taxRefundHoldOf(lineId: string, csJson: string | null | undefined, unitPrice: number, marks: Record<string, StoredRefundMark>) {
  if (!csJson) return null;
  let requests: ReturnType<typeof cleanCsRequests> = null;
  try {
    requests = cleanCsRequests(JSON.parse(csJson));
  } catch {
    return null;
  }
  const hold = { count: 0, goods: 0, shipping: 0, quantity: 0, refunded: 0, refundedAmount: 0, withdrawnSent: 0, withdrawnSentAmount: 0 };
  const list = requests ?? [];
  for (const { request, index, type } of openRefundRequests(list)) {
    const one = csRequestAmounts(request, unitPrice, null);
    const goods = Math.max(0, one.salesGoods);
    if (goods + one.salesShipping <= 0) continue;
    hold.count += 1;
    hold.goods += goods;
    hold.shipping += one.salesShipping;
    hold.quantity += request.quantity;
    if (refundMarked(marks[refundItemKey(lineId, request.at, index, type)])) {
      hold.refunded += 1;
      hold.refundedAmount += goods + one.salesShipping;
    }
  }
  // DB센터에서 송금했는데 발주오라는 그 요청을 철회·거절 — 판매는 그대로라 세금계산서에서 빼지 않고 '확인할 것'으로만 알림
  list.forEach((request, index) => {
    const type = String(request.type ?? "").trim().toLowerCase();
    if ((type !== "cancel" && type !== "return") || !csRequestWithdrawn(request)) return;
    if (marks[refundItemKey(lineId, request.at, index, type)]?.status !== "sent") return;
    const one = csRequestAmounts(request, unitPrice, null);
    hold.withdrawnSent += 1;
    hold.withdrawnSentAmount += Math.max(0, Math.max(0, one.salesGoods) + one.salesShipping);
  });
  return hold.count > 0 || hold.withdrawnSent > 0 ? hold : null;
}

/** 줄에서 실제로 뺀 처리 전 취소·반품(금액은 줄 금액·배송비 아래로 내려가지 않게 자른 뒤) */
type TaxRefundCut = { count: number; amount: number; refunded: number; refundedAmount: number; withdrawnSent: number; withdrawnSentAmount: number };

async function hometaxData(month: string) {
  const db = getDb();
  const { start, end } = monthRange(month);
  const fields = {
    id: baljuoraSalesLines.id,
    saleDate: baljuoraSalesLines.saleDate,
    orderId: baljuoraSalesLines.orderId,
    sellerId: baljuoraSalesLines.sellerId,
    sellerName: baljuoraSalesLines.sellerName,
    productId: baljuoraSalesLines.productId,
    baljuoraProductId: baljuoraSalesLines.baljuoraProductId,
    productName: baljuoraSalesLines.productName,
    quantity: baljuoraSalesLines.quantity,
    netQuantity: baljuoraSalesLines.netQuantity,
    unitPrice: baljuoraSalesLines.unitPrice,
    amount: baljuoraSalesLines.amount,
    salesShippingFee: baljuoraSalesLines.salesShippingFee,
    isTaxable: baljuoraSalesLines.isTaxable,
    taxSource: baljuoraSalesLines.taxSource,
    categoryId: baljuoraSalesLines.categoryId
  };
  const where = and(gte(baljuoraSalesLines.saleDate, start), lte(baljuoraSalesLines.saleDate, end), revenueWhere());
  // 취소·반품 배송비 환불(migration 039 csSalesShipping, 2026-12-11 씽포유) — 039 전 DB(운영 DB를 쓰는 미리보기)면 그 칸 없이 읽고 예전 규칙(전량 취소·반품 줄 0원)
  type Line = Awaited<ReturnType<typeof selectBase>>[number] & { csSalesAmount?: number | null; csSalesShipping?: number | null; csJson?: string | null };
  function selectBase() { return db.select(fields).from(baljuoraSalesLines).where(where); }
  const withCs = await salesCsColumnsReady();
  const [rawLines, buyerRows, settings, refundMarks] = await Promise.all([
    withCs ? db.select({ ...fields, csSalesAmount: baljuoraSalesLines.csSalesAmount, csSalesShipping: baljuoraSalesLines.csSalesShipping, csJson: baljuoraSalesLines.csJson }).from(baljuoraSalesLines).where(where) : selectBase(),
    db.select().from(baljuoraBuyers),
    getHometaxSettings(),
    withCs ? readRefundMarks().catch(() => ({} as Record<string, StoredRefundMark>)) : Promise.resolve({} as Record<string, StoredRefundMark>)
  ]);
  const lines: Line[] = rawLines;
  // 해외 상품(🛒 해외직구·✈️ 해외 건강식품)은 과세 여부와 상관없이 계산서(면세) — 2026-12 판매부터(services/overseas-products.ts)
  const overseas = overseasExemptApplies(month) ? await overseasIndex() : null;
  let overseasLines = 0;
  const buyers = new Map<string, HometaxBuyer>();
  for (const row of buyerRows) {
    const effective = effectiveBuyer(row);
    buyers.set(row.id, effective);
    if (!buyers.has(`name:${row.companyName}`)) buyers.set(`name:${row.companyName}`, effective);
  }
  const taxSources = { baljuora: 0, category: 0, default: 0 };
  // 발주오라 처리 전 취소·반품(환불할 것) — 줄마다 뺀 금액(2026-12-24)
  const refundHolds = lines.map((line) => taxRefundHoldOf(line.id, line.csJson, Number(line.unitPrice) || 0, refundMarks));
  const refundCuts: Array<TaxRefundCut | null> = lines.map(() => null);
  const saleLines: HometaxSaleLine[] = lines.map((line, index) => {
    const buyerKey = hometaxBuyerKeyOf(buyers, line.sellerId, line.sellerName);
    const source = line.taxSource === "baljuora" || line.taxSource === "category" ? line.taxSource : "default";
    taxSources[source] += 1;
    const isOverseas = overseas ? isOverseasLine(overseas, line) : false;
    if (isOverseas) overseasLines += 1;
    const hold = refundHolds[index];
    // 발주오라 취소·반품 요청의 상품 환불 금액 그대로(부분 환불 포함) — 예전 줄은 공급가 × 남은 수량(2026-12-11 세금계산서 점검)
    const goods = taxSaleGoodsAmount({ unitPrice: line.unitPrice, quantity: line.quantity, amount: line.amount, csSalesAmount: line.csSalesAmount ?? null, csSalesShipping: line.csSalesShipping ?? null });
    // 취소·반품 배송비 환불(− 회수비)을 뺀 배송비 — 100% 환불한 주문은 0원(2026-12-11 씽포유)
    const shipping = netSalesShippingFee({ salesShippingFee: line.salesShippingFee, netQuantity: line.netQuantity, csSalesShipping: line.csSalesShipping ?? null });
    // 처리 전 취소·반품(환불할 것)도 뺌(2026-12-24) — 상품 금액·배송비는 0원 아래로 내려가지 않게(반품 회수비가 더 크면 배송비가 늘어남)
    const amount = hold ? Math.max(0, goods - hold.goods) : goods;
    const shippingFee = hold ? (hold.shipping > 0 ? Math.max(0, shipping - hold.shipping) : shipping - hold.shipping) : shipping;
    if (hold) {
      const cut = goods - amount + (shipping - shippingFee);
      refundCuts[index] = {
        count: hold.count,
        amount: cut,
        refunded: hold.refunded,
        refundedAmount: hold.refunded >= hold.count ? cut : Math.min(cut, hold.refundedAmount),
        withdrawnSent: hold.withdrawnSent,
        withdrawnSentAmount: hold.withdrawnSentAmount
      };
    }
    return {
      buyerKey,
      productKey: line.productId ?? line.baljuoraProductId ?? line.productName,
      productName: line.productName,
      quantity: hold ? Math.max(0, line.netQuantity - hold.quantity) : line.netQuantity,
      unitPrice: line.unitPrice,
      amount,
      shippingFee,
      isTaxable: isOverseas ? false : Boolean(line.isTaxable),
      ...(isOverseas ? { overseas: true } : {})
    };
  });
  const refundHold = { count: 0, amount: 0, refundedCount: 0, refundedAmount: 0, withdrawnSentCount: 0, withdrawnSentAmount: 0, lines: 0 };
  for (const cut of refundCuts) if (cut) {
    refundHold.lines += 1;
    refundHold.count += cut.count;
    refundHold.amount += cut.amount;
    refundHold.refundedCount += cut.refunded;
    refundHold.refundedAmount += cut.refundedAmount;
    refundHold.withdrawnSentCount += cut.withdrawnSent;
    refundHold.withdrawnSentAmount += cut.withdrawnSentAmount;
  }
  const result = buildHometaxInvoices({ month, lines: saleLines, buyers, settings });
  // 세금계산서 메뉴 거래처 팝업(2026-12-05 두 번째 요청): 같은 줄을 날짜·주문과 함께(세금계산서 계산과 같은 줄·같은 매출처 열쇠)
  // 기간 발행(2026-12-10): 이 줄을 기간으로 골라 다시 계산합니다(services/tax-invoice-records.ts).
  // shippingCharged = 주문 때 배송비(거래처 팝업에 '배송비 3,500원 모두 환불'처럼 보이게)
  // csEvents = 발주오라가 처리한 취소·반품(처리한 날·금액) — 발행한 달의 수정세금계산서 작성일자 기본값(2026-12-11, barobill-issue.ts modifyPlan)
  // refundHold = 이 줄에서 뺀 처리 전 취소·반품(건수·금액·그중 DB센터에서 환불한 건수) — 발행 칸·확인 창·거래처 팝업·발주오라 비교에 보임(2026-12-24)
  const detailLines = saleLines.map((line, index) => {
    const cut = refundCuts[index];
    return {
      ...line,
      saleDate: lines[index]!.saleDate,
      orderId: lines[index]!.orderId,
      orderedQuantity: lines[index]!.quantity,
      shippingCharged: Number(lines[index]!.salesShippingFee) || 0,
      csEvents: taxCsEventsOf(lines[index]!.csJson, Number(lines[index]!.unitPrice) || 0, lines[index]!.saleDate),
      refundHold: cut ? { count: cut.count, amount: cut.amount, refunded: cut.refunded, refundedAmount: cut.refundedAmount, withdrawnSent: cut.withdrawnSent, withdrawnSentAmount: cut.withdrawnSentAmount } : null
    };
  });
  return { ...result, settings, lineCount: lines.length, taxSources, buyers, detailLines, overseasLines, overseasCategories: overseas?.rootNames ?? [], refundHold };
}

function invoiceSummary(invoice: HometaxInvoice) {
  return {
    buyerKey: invoice.buyerKey,
    companyName: invoice.buyer.companyName,
    businessNumber: invoice.buyer.businessNumber,
    ceoName: invoice.buyer.ceoName,
    email: invoice.buyer.email,
    supplyTotal: invoice.supplyTotal,
    taxTotal: invoice.taxTotal,
    grossTotal: invoice.grossTotal,
    productCount: invoice.productCount,
    shippingTotal: invoice.shippingTotal,
    items: invoice.items.map((item) => ({ name: item.name, quantity: item.quantity, unitPrice: item.unitPrice, supply: item.supply, tax: item.tax }))
  };
}

export async function getHometaxPreview(month: string) {
  return guarded(async () => {
    if (!isMonthKey(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "신고할 달을 YYYY-MM 형식으로 골라 주세요.", 400);
    const data = await hometaxData(month);
    const sum = (list: HometaxInvoice[], key: "supplyTotal" | "taxTotal" | "grossTotal") => list.reduce((total, invoice) => total + invoice[key], 0);
    return {
      month,
      writeDate: data.writeDate,
      settings: data.settings,
      supplierProblems: hometaxSupplierProblems(data.settings.supplier),
      lineCount: data.lineCount,
      taxSources: data.taxSources,
      taxable: { count: data.taxable.length, files: Math.ceil(data.taxable.length / HOMETAX_MAX_ROWS), supplyTotal: sum(data.taxable, "supplyTotal"), taxTotal: sum(data.taxable, "taxTotal"), grossTotal: sum(data.taxable, "grossTotal"), invoices: data.taxable.map(invoiceSummary) },
      exempt: { count: data.exempt.length, files: Math.ceil(data.exempt.length / HOMETAX_MAX_ROWS), supplyTotal: sum(data.exempt, "supplyTotal"), taxTotal: 0, grossTotal: sum(data.exempt, "grossTotal"), invoices: data.exempt.map(invoiceSummary) },
      skipped: data.skipped
    };
  });
}

/** 세금계산서 메뉴(2026-12-05, services/tax-invoice-records.ts): 그 달 매출처별 세금계산서(과세)·계산서(면세) — 품목까지 그대로(기록·엑셀용). */
export async function hometaxInvoicesFor(month: string) {
  return guarded(async () => {
    if (!isMonthKey(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "달을 YYYY-MM 형식으로 골라 주세요.", 400);
    return hometaxData(month);
  });
}

/**
 * 세금계산서 메뉴 거래처 팝업(2026-12-05 두 번째 요청 "티젠아이를 누르면 며칠에 어떤 상품을 사서 세금계산서가 얼마인지"):
 * 그 달 그 매출처의 세금계산서·계산서(발행 칸과 같은 계산)와 그 계산에 들어간 판매 줄(주문일·주문·수량·금액·배송비).
 */
export async function hometaxPartnerDetail(month: string, buyerKey: string) {
  return guarded(async () => {
    if (!isMonthKey(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "달을 YYYY-MM 형식으로 골라 주세요.", 400);
    const data = await hometaxData(month);
    const invoices = [...data.taxable, ...data.exempt].filter((invoice) => invoice.buyerKey === buyerKey);
    const skipped = data.skipped.filter((skip) => skip.buyerKey === buyerKey);
    const lines = data.detailLines.filter((line) => line.buyerKey === buyerKey);
    const buyer = data.buyers.get(buyerKey) ?? invoices[0]?.buyer ?? null;
    return { writeDate: data.writeDate, settings: data.settings, buyer, invoices, skipped, lines };
  });
}

const HEADER_FILL: Record<"required" | "optional", string> = { required: "FFFFCC99", optional: "FFCCFFCC" };

/** 홈택스 일괄발급 양식(엑셀업로드양식 시트)과 같은 모양의 xlsx. 모든 값은 글자(텍스트)로 넣습니다. */
export async function hometaxWorkbook(kind: HometaxKind, rows: string[][]) {
  const layout = HOMETAX_LAYOUT[kind];
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "DOOGO FOOD DB CENTER";
  const sheet = workbook.addWorksheet(HOMETAX_SHEET_NAME);
  const columns = layout.headers.length;
  sheet.columns = layout.widths.map((width) => ({ width: Math.max(4, Math.round((width / 256) * 10) / 10) }));
  const font = { name: "돋움", size: 11 };
  sheet.mergeCells(1, 1, 1, 7);
  const title = sheet.getCell(1, 1);
  title.value = layout.title;
  title.font = { name: "돋움", size: 24, bold: true };
  title.alignment = { vertical: "middle" };
  layout.intro.forEach((text, index) => {
    const rowNumber = index + 2;
    sheet.mergeCells(rowNumber, 1, rowNumber, 12);
    const cell = sheet.getCell(rowNumber, 1);
    cell.value = text;
    cell.font = font;
    cell.alignment = { wrapText: true, vertical: "middle" };
  });
  const border = { style: "thin" as const, color: { argb: "FF000000" } };
  const required = new Set(layout.required);
  layout.headers.forEach((text, index) => {
    const cell = sheet.getCell(6, index + 1);
    cell.value = text;
    cell.font = { ...font, bold: true };
    cell.numFmt = "@";
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: required.has(index) ? HEADER_FILL.required : HEADER_FILL.optional } };
    cell.border = { top: border, left: border, bottom: border, right: border };
  });
  layout.heights.forEach((height, index) => { sheet.getRow(index + 1).height = Math.round((height / 20) * 10) / 10; });
  rows.forEach((values, index) => {
    const row = sheet.getRow(HOMETAX_DATA_START_ROW + index);
    for (let column = 0; column < columns; column += 1) {
      const cell = row.getCell(column + 1);
      cell.value = values[column] ?? "";
      cell.numFmt = "@";
      cell.font = font;
    }
    row.height = 24;
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export async function buildHometaxFile(month: string, kind: HometaxKind, part: number) {
  return guarded(async () => {
    if (!isMonthKey(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "신고할 달을 YYYY-MM 형식으로 골라 주세요.", 400);
    const data = await hometaxData(month);
    const problems = hometaxSupplierProblems(data.settings.supplier);
    if (problems.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `공급자(두고푸드) 정보를 먼저 채워 주세요: ${problems.join(", ")}`, 400);
    const invoices = kind === "taxable" ? data.taxable : data.exempt;
    const files = Math.max(1, Math.ceil(invoices.length / HOMETAX_MAX_ROWS));
    const index = Math.min(Math.max(1, Math.floor(part || 1)), files);
    const slice = invoices.slice((index - 1) * HOMETAX_MAX_ROWS, index * HOMETAX_MAX_ROWS);
    if (slice.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `${month} ${HOMETAX_KIND_LABELS[kind]}로 낼 판매가 없습니다.`, 404);
    const rows = slice.map((invoice) => hometaxRowCells(kind, invoice, data.settings.supplier, data.settings.receiptType));
    const bytes = await hometaxWorkbook(kind, rows);
    const label = kind === "taxable" ? "세금계산서_과세" : "계산서_면세";
    const filename = `홈택스_${label}_${month}${files > 1 ? `_${index}of${files}` : ""}.xlsx`;
    return { bytes, filename, count: slice.length };
  });
}

// ─── 공급사 정산(2026-11-25: 주 정산 지급 · 월 정산 지급 · 판매 수수료 청구, 2026-11-26 매일 정산 지급) ──────────────
// 정산 방식은 services/supplier-settlement.ts(공급사마다 판매수수료/일반 도매, 수수료율, 지급 주기).
// - 주 정산: 판매 주(월~일) → 다음 주 월요일 지급, 기록 열쇠 "w:<월요일>"(지급 대기 → 지급 완료)
// - 월 정산: 1일~말일 → 다음 달 1~3일 지급, 열쇠 "YYYY-MM"(예전 월 정산 기록과 같음 — 예전 "정산 완료"는 지급 완료 + 수수료 확인)
// - 매일 정산(입금이 확인돼야 출고하는 공급사): 그날 판매분 → 그날 지급, 열쇠 "d:<판매일>"(지급 대기 → 지급 완료).
//   판매수수료 방식이면 수수료는 아래 판매 수수료(한 달 판매 대금, 배송비 제외)로 다음 달 1~3일에 따로 받습니다.
// - 판매 수수료: 판매수수료 방식 공급사의 한 달 판매 대금 × 수수료율 → 다음 달 1~3일 공급사가 두고푸드에 입금,
//   열쇠 "fee:YYYY-MM"(청구 전 → 세금계산서 발행 → 수수료 입금 확인)
type SettlementListInput = { kind?: string | null; period?: string | null; month?: string | null };

function settlementKind(value: string | null | undefined): SettlementRecordKind {
  return value === "weekly" || value === "daily" || value === "fee" ? value : "monthly";
}

export function defaultSettlementPeriod(kind: SettlementRecordKind, today = seoulDateKey()) {
  // 주 정산은 지난주 판매분(이번 주 월요일 지급), 월 정산·수수료는 지난달 판매분(이번 달 1~3일), 매일 정산은 오늘 판매분을 먼저 보여 줍니다.
  if (kind === "daily") return today;
  if (kind === "weekly") return weekStartOf(addDays(today, -7));
  return nextMonthKey(today.slice(0, 7), -1);
}

/**
 * 주 정산(2026-12-02 "공급사마다 월~일 / 화~월", 2026-12-07 모든 요일): 관리자 화면이 고른 주(월요일) → 그 공급사의 기간 첫날
 * (화~월 공급사는 다음 날 화요일 — 화~월 판매분, 다음 주 화요일 지급 · 수~화는 수요일 … 일~토는 그 주 일요일). 다른 종류는 그대로.
 */
function periodForSupplier(kind: SettlementRecordKind, period: string, settings: { weekStart?: string | null } | null | undefined) {
  return kind === "weekly" ? weeklyPeriodFor(period, weekStartOfValue(settings?.weekStart)) : period;
}

function settlementWindow(kind: SettlementRecordKind, period: string) {
  // 정산 시작일(2026-11-01)이 든 기간은 그날부터(11월 1일이 든 주 10.26~11.1 → 11.1) — 그 전 판매분은 정산에 넣지 않음
  const clamp = (start: string) => (start < settlementStartDate() ? settlementStartDate() : start);
  if (kind === "daily") return { start: period, end: period, payoutStart: period, payoutEnd: period };
  if (kind === "weekly") {
    const payout = addDays(period, 7);
    return { start: clamp(period), end: addDays(period, 6), payoutStart: payout, payoutEnd: payout };
  }
  const range = monthRange(period);
  return { start: clamp(range.start), end: range.end, ...feeDueRange(period) };
}

/** 정산 시작일 전에 끝나는 기간에 기록을 쓰려 하면 400 */
function assertSettlementOpen(kind: SettlementRecordKind, period: string) {
  if (beforeSettlementStart(kind, period)) {
    const [year, month, day] = settlementStartDate().split("-").map(Number);
    throw new DatabaseError("DATABASE_QUERY_FAILED", `공급사 정산은 ${year}년 ${month}월 ${day}일 판매분부터예요. 그 전 기간은 기록하지 않아요.`, 400);
  }
}

/** 정산 시작일 전에 끝나는 기간인지(테스트에서 바꾼 시작일도 따름) */
function beforeSettlementStart(kind: SettlementRecordKind, period: string) {
  return settlementStartDate() === SETTLEMENT_START_DATE ? settlementPeriodBeforeStart(kind, period) : settlementWindow(kind, period).end < settlementStartDate();
}

/** 판매일 → 그 공급사(지급 주기·주 시작 요일)의 정해진 정산 기록 열쇠 */
function regularRecordKeyOf(date: string, settings: Pick<SupplierSettlementSettings, "cycle" | "weekStart">) {
  const period = settlementPeriodFor(date, settings.cycle, weekStartOfValue(settings.weekStart));
  return settlementRecordKey(settings.cycle, settings.cycle === "monthly" ? period.start.slice(0, 7) : period.start);
}

/**
 * 취소·반품만 있어 0원보다 작은 지급 기간(공급사가 돌려줄 금액, 2026-12-01 정산 장부를 발주오라 매입처관리대장과 같게 한 뒤 생길 수 있음):
 * 아직 지급 대기면 다음 지급에서 뺄 금액으로 셉니다(발주오라 잔액처럼). 그 기간을 0원 입금으로 지급 완료 기록해도 입금 차이(+)로 똑같이 빠집니다.
 * dayRows = 공급사·날짜별 장부, 지급일이 today 뒤인 기간과 endBefore 이후 기간은 뺍니다. 돌려주는 값: 공급사 → 뺄 금액(양수) 합
 */
async function pendingMinusBySupplier(
  dayRows: Array<LedgerRow & { supplierName: string; date: string }>,
  directory: SettlementDirectory,
  options: { today: string; endBefore?: string | ((settings: SupplierSettlementSettings) => string); statements?: StatementIndex | null }
) {
  const groups = new Map<string, { supplierName: string; recordKey: string; rows: LedgerRow[] }>();
  for (const row of dayRows) {
    if (row.supplierName === "(공급사 미지정)") continue;
    const settings = directory.resolve(row.supplierName);
    // 정산서 기간(2026-12-07): 정산서가 있는 공급사는 날짜 주인 규칙(정산서가 덮은 날 → 그 기록, 빠뜨린 날 → 다음 기록)으로 모음
    const ownership = options.statements?.ownership(row.supplierName, settings) ?? null;
    const recordKey = ownership ? ownership.ownerOf(row.date) : regularRecordKeyOf(row.date, settings);
    const regular = periodOfRecordKey(recordKey);
    if (!regular) continue;
    const statement = ownership ? options.statements?.statement(recordKey, row.supplierName) ?? null : null;
    if ((statement?.payoutFrom ?? regular.payoutStart) > options.today) continue;
    const endBefore = typeof options.endBefore === "function" ? options.endBefore(settings) : options.endBefore;
    if (endBefore && regular.end >= endBefore) continue;
    const key = `${row.supplierName}|${recordKey}`;
    const entry = groups.get(key) ?? { supplierName: row.supplierName, recordKey, rows: [] };
    entry.rows.push(row);
    groups.set(key, entry);
  }
  const minus = [...groups.values()].map((entry) => {
    const payout = settlementAmounts(sumLedgers(entry.rows), directory.resolve(entry.supplierName)).payoutAmount;
    return { ...entry, payout };
  }).filter((entry) => entry.payout < 0);
  const result = new Map<string, number>();
  if (minus.length === 0) return result;
  const records = await settlementRecords([...new Set(minus.map((entry) => entry.recordKey))]);
  for (const entry of minus) {
    const record = records.get(`${entry.supplierName}|${entry.recordKey}`);
    if (record && record.status !== "pending") continue;
    result.set(entry.supplierName, (result.get(entry.supplierName) ?? 0) - entry.payout);
  }
  return result;
}

function belongsTo(kind: SettlementRecordKind, settings: SupplierSettlementSettings) {
  if (kind === "fee") return settings.type === "commission";
  return settings.cycle === kind;
}

// ── 발주오라 매입처관리대장 맞춤 · 정산서 수정(2026-12-04 관리자 요청 "정산서를 발주오라 매입·매출 정산과 똑같이, 안 맞으면 DB센터에서 고칠 수 있게") ──
type SettlementLedgerInfo = {
  mode: SupplierLedgerMode;
  coverage: SupplierLedgerCoverage | null;
  adjusts: Map<string, SupplierAdjustRow>;
  baljuora: BaljuoraDailyPurchase;
};

/** 정산 목록·정산서 수정 창이 함께 쓰는 맞춤 자료(043 표가 없거나 못 읽으면 빈 값 — 정산은 DB센터 계산 그대로) */
async function settlementLedgerInfo(recordKeys: string[], from: string, to: string): Promise<SettlementLedgerInfo> {
  const empty: SettlementLedgerInfo = { mode: "baljuora", coverage: null, adjusts: new Map(), baljuora: { covered: new Map(), sums: new Map() } };
  try {
    const [mode, ready, adjusts] = await Promise.all([getSupplierLedgerMode(), supplierLedgerReady(), readSupplierAdjusts(recordKeys)]);
    const [coverage, baljuora] = ready ? await Promise.all([readSupplierLedgerCoverage(), dailyBaljuoraPurchase(from, to)]) : [null, empty.baljuora];
    return { mode, coverage, adjusts: new Map(adjusts.map((row) => [`${row.supplierName}|${row.recordKey}`, row])), baljuora };
  } catch (error) {
    console.warn("[supplier-settlement] 발주오라 매입처관리대장 맞춤 자료를 읽지 못했어요", error instanceof Error ? error.message : String(error));
    return empty;
  }
}

/** 한 공급사·기간의 발주오라 매입(끝까지 읽은 매입처만) */
function baljuoraPurchaseOf(info: SettlementLedgerInfo, supplierName: string, start: string, end: string, days: Set<string> | null = null) {
  const coverage = info.coverage ? coverageFor(info.coverage, supplierName, start, end) : "none";
  const key = supplierNameKey(supplierName);
  const cover = info.baljuora.covered.get(key);
  if (!cover || (coverage !== "full" && coverage !== "partial")) return { coverage, amount: null as number | null, from: cover?.from ?? null, to: cover?.to ?? null };
  let amount = 0;
  // days: 정산서 기간(띄엄띄엄 날짜)이면 그 날짜만
  for (const [date, value] of info.baljuora.sums.get(key) ?? []) if (date >= start && date <= end && (!days || days.has(date))) amount += value;
  return { coverage, amount: Math.round(amount), from: cover.from, to: cover.to };
}

function ledgerMatchOf(info: SettlementLedgerInfo, supplierName: string, recordKey: string, window: { start: string; end: string }, ledger: LedgerRow, payoutAmount: number, days: Set<string> | null = null) {
  const adjust = info.adjusts.get(`${supplierName.trim()}|${recordKey}`) ?? null;
  const baljuora = baljuoraPurchaseOf(info, supplierName, window.start, window.end, days);
  const autoAdjust = ledger.autoAdjust ?? 0;
  const manualGoods = ledger.manualAdjust ?? 0;
  const manualShipping = ledger.manualShipping ?? 0;
  // 수정 전 금액(DB센터 계산 + 발주오라 맞춤) — 고친 뒤 판매 줄이 바뀌면 '수정 뒤 바뀜'으로 알려 줌
  const beforeManual = payoutAmount - manualGoods - manualShipping;
  return {
    mode: info.mode,
    coverage: baljuora.coverage,
    baljuoraPurchase: baljuora.amount,
    readFrom: baljuora.from,
    readTo: baljuora.to,
    doogoPayout: beforeManual - autoAdjust,
    autoAdjust,
    manualGoods,
    manualShipping,
    adjust: adjust ? {
      reason: adjust.reason,
      updatedAt: adjust.updatedAt,
      updatedBy: adjust.updatedBy,
      target: adjust.target,
      basePayout: adjust.base.payout,
      baseChanged: adjust.base.payout !== beforeManual
    } : null
  };
}

// ── 정산서 기간(2026-12-07 '정산서 발급') ─────────────────────────────────────────────
type LedgerOverride = {
  ledger: LedgerRow;
  /** 지급 탭: 이 기록에 들어가는 날짜(정산서 기간) */
  span: RecordSpan | null;
  /** 지급 탭: 그 날짜의 발주오라 맞춤 자료 */
  info: SettlementLedgerInfo | null;
  /** 수수료 탭: 정산서마다 판매 수수료 세금계산서로 청구해 뺀 날 · 그 날들의 판매 수수료 */
  billed: { days: string[]; commission: number; goodsAmount: number } | null;
};

/**
 * 공급사 한 곳의 정산 기록 장부를 정산서 기간에 맞게(달라질 것이 없으면 null — 정해진 기간 그대로).
 * 지급 탭 = 날짜 주인 규칙으로 이 기록에 들어가는 날짜, 수수료 탭 = 그 달에서 정산서마다 판매 수수료를 청구한 날을 뺀 날짜.
 */
async function ledgerOverrideFor(
  kind: SettlementRecordKind,
  recordKey: string,
  window: { start: string; end: string },
  supplierName: string,
  settings: SupplierSettlementSettings,
  statements: StatementIndex
): Promise<LedgerOverride | null> {
  if (statements.rows.length === 0) return null;
  if (kind === "fee") {
    if (settings.type !== "commission") return null;
    const billedAll = feeBilledDaysOf(statements).get(supplierName.trim());
    if (!billedAll) return null;
    const monthDays = daysBetween(window.start, window.end);
    const billed = monthDays.filter((day) => billedAll.has(day));
    if (billed.length === 0) return null;
    const [ledger, billedLedger] = await Promise.all([
      ownedLedger(supplierName, monthDays.filter((day) => !billedAll.has(day))),
      ownedLedger(supplierName, billed)
    ]);
    const billedAmounts = settlementAmounts(billedLedger, settings);
    return { ledger, span: null, info: null, billed: { days: billed, commission: billedAmounts.commission, goodsAmount: billedAmounts.goodsAmount } };
  }
  const span = recordSpanOf(statements, settings, supplierName, recordKey);
  if (!span) return null;
  const from = span.days[0] ?? span.start;
  const to = span.days[span.days.length - 1] ?? span.end;
  const [ledger, info] = await Promise.all([ownedLedger(supplierName, span.days), settlementLedgerInfo([recordKey], from, to)]);
  return { ledger, span, info, billed: null };
}

/** 정산 표·지급할 것에 붙이는 발급한 정산서 요약 */
function statementSummaryOf(statement: SupplierStatementRow | null, amounts: { payoutAmount: number; commission: number }) {
  if (!statement) return null;
  return {
    from: statement.from,
    to: statement.to,
    payoutFrom: statement.payoutFrom,
    payoutTo: statement.payoutTo,
    issuedAt: statement.issuedAt,
    issuedBy: statement.issuedBy,
    version: statement.version,
    issuedPayout: statement.snapshot.payout,
    changedAfterIssue: statement.snapshot.payout !== amounts.payoutAmount,
    mail: statement.mail ? { sentAt: statement.mail.sentAt, to: statement.mail.to, stale: statement.mail.version !== statement.version || statement.mail.payout !== amounts.payoutAmount } : null,
    fee: statement.fee ? { recordId: statement.fee.recordId, channel: statement.fee.channel, commission: statement.fee.commission, at: statement.fee.at } : null
  };
}

/** 주 정산 공급사가 쓰는 시작 요일(월~일 제외 — 관리자 화면의 주 묶음은 월요일이라 늘 읽음) */
function extraWeekStartsInUse(directory: SettlementDirectory): SupplierWeekStart[] {
  const used = new Set<SupplierWeekStart>();
  for (const settings of directory.byId.values()) {
    if (settings.cycle !== "weekly") continue;
    const weekStart = weekStartOfValue(settings.weekStart);
    if (weekStart !== "mon") used.add(weekStart);
  }
  return SUPPLIER_WEEK_STARTS.filter((weekStart) => used.has(weekStart));
}

/**
 * 주 정산 기간을 바꾸기 전(다른 시작 요일) 기록을 찾을 열쇠: 이 기간과 4일 이상 겹치는 다른 요일 기간(첫날이 앞뒤 1~3일, 가까운 것부터).
 * 월~일 ↔ 화~월이면 같은 주 묶음의 하루 차이 기간 하나(2026-12-02와 같음) — 다른 요일로 바꿔도 같은 판매분을 두 번 보내지 않게 알려 줍니다.
 */
function overlappingWeekKeys(start: string) {
  return [1, -1, 2, -2, 3, -3].map((offset) => settlementRecordKey("weekly", addDays(start, offset)));
}

type OwnSettlementWindow = {
  weekStart: SupplierWeekStart;
  period: string;
  key: string;
  window: ReturnType<typeof settlementWindow>;
  ledgers: Awaited<ReturnType<typeof ledgerBySupplier>>;
};

async function settlementRowsFor(kind: SettlementRecordKind, period: string) {
  const window = settlementWindow(kind, period);
  const key = settlementRecordKey(kind, period);
  // 주 정산(2026-12-02 화~월, 2026-12-07 모든 요일): 같은 주 묶음(월요일)에서 그 요일 공급사의 기간 — 화~월은 화요일, 수~화는 수요일 … 일~토는 일요일부터.
  // 그 요일 공급사가 있을 때만 장부를 읽고, 기록은 7가지 기간과 그 앞뒤로 겹치는 기간(시작 요일을 바꾸기 전 기록)을 한 번에 읽습니다.
  const weekKeys = kind === "weekly" ? SUPPLIER_WEEK_STARTS.map((weekStart) => settlementRecordKey(kind, weeklyPeriodFor(period, weekStart))) : [key];
  const recordKeys = kind === "fee" ? [key, period, feeInvoiceKey(period)]
    : kind === "weekly" ? Array.from({ length: 13 }, (_, index) => settlementRecordKey(kind, addDays(period, index - 3)))
      : [key];
  const start = settlementStartDate();
  const directoryLoad = loadSettlementDirectory();
  // 정산서 기간(2026-12-07): 발급한 정산서(판매 날짜를 직접 정한 것) · 정산서마다 청구한 판매 수수료
  const statementsLoad = loadStatementIndex();
  const extrasLoad: Promise<OwnSettlementWindow[]> = kind === "weekly"
    ? directoryLoad.then((loaded) => Promise.all(extraWeekStartsInUse(loaded).map(async (weekStart) => {
      const own = weeklyPeriodFor(period, weekStart);
      const ownWindow = settlementWindow(kind, own);
      return { weekStart, period: own, key: settlementRecordKey(kind, own), window: ownWindow, ledgers: await ledgerBySupplier(ownWindow.start, ownWindow.end) };
    })))
    : Promise.resolve([]);
  const [ledgers, directory, extras, records, paidInfos, goodsInvoices, accounts, earlierDays] = await Promise.all([
    ledgerBySupplier(window.start, window.end),
    directoryLoad,
    extrasLoad,
    settlementRecords(recordKeys),
    // 지급 탭: 실제로 보낸 금액(이 기간) + 지난 정산까지 쌓인 차이(모든 입금 기록)
    kind === "fee" ? Promise.resolve(new Map<string, SupplierPaidRow>()) : readPaidInfos(),
    // 지급 탭: 물품 대금 세금계산서(공급사 → 두고푸드) 발행 상태(2026-11-30)
    kind === "fee" ? Promise.resolve(new Map<string, GoodsInvoiceInfo>()) : readGoodsInvoices(weekKeys),
    // 지급 탭: 공급사 입금 계좌('송금 진행' 창, 관리자만)
    kind === "fee" ? Promise.resolve(new Map<string, SupplierBankAccount>()) : readSupplierBankAccounts(),
    // 지급 탭: 이 기간 앞(정산 시작일부터)의 공급사·날짜별 장부 — 취소·반품만 있어 0원보다 작았던 지급 대기 기간(다음 지급에서 뺌)
    // (화~월·…·일~토 공급사의 바로 앞 기간은 그 요일 기간 첫날 전날에 끝나므로, 가장 늦게 시작하는 기간의 전날까지 읽음)
    kind === "fee" || window.start <= start
      ? Promise.resolve([])
      : Promise.all([extrasLoad, statementsLoad]).then(([extraWindows, statementIndex]) => {
        const ownEnd = addDays(extraWindows.reduce((latest, item) => (item.window.start > latest ? item.window.start : latest), window.start), -1);
        // 앞 정산 기록의 정산서가 이 기간 안의 날까지 덮을 수 있어(예: 11.30~12.6 기록을 12.1~12.7로 발급) 그 끝날까지 읽음 — 이 기간 뒤 기록은 아래에서 뺌
        const statementEnd = statementIndex.rows.reduce((latest, row) => (row.to > latest ? row.to : latest), ownEnd);
        return ledgerBySupplierDay(start, statementEnd);
      })
  ]);
  const statements = await statementsLoad;
  const monWindow: OwnSettlementWindow = { weekStart: "mon", period, key, window, ledgers };
  const ownByWeekStart = new Map<SupplierWeekStart, OwnSettlementWindow>([["mon", monWindow]]);
  for (const item of extras) ownByWeekStart.set(item.weekStart, item);
  const ownKeys = [key, ...extras.map((item) => item.key)];
  // 공급사 → 이 묶음에서 그 공급사의 기간(열쇠·장부·기간)
  const ownOf = (supplierName: string): OwnSettlementWindow => {
    if (kind !== "weekly") return monWindow;
    const settings = directory.resolve(supplierName);
    return settings.cycle === "weekly" ? ownByWeekStart.get(weekStartOfValue(settings.weekStart)) ?? monWindow : monWindow;
  };
  const windows = [monWindow, ...extras].map((item) => item.window);
  // 발주오라 매입처관리대장 맞춤·정산서 수정(2026-12-04, 지급 탭만)
  const ledgerInfo = kind === "fee" ? null : await settlementLedgerInfo(
    ownKeys,
    windows.reduce((min, item) => (item.start < min ? item.start : min), window.start),
    windows.reduce((max, item) => (item.end > max ? item.end : max), window.end)
  );
  const minusBefore = kind === "fee" ? new Map<string, number>() : await pendingMinusBySupplier(earlierDays, directory, {
    today: seoulDateKey(),
    endBefore: (settings) => (kind === "weekly" && settings.cycle === "weekly" ? (ownByWeekStart.get(weekStartOfValue(settings.weekStart)) ?? monWindow).window.start : window.start),
    statements
  });
  const savedNames = [...records.values()].filter((row) => ownKeys.includes(row.month) && ownOf(row.supplierName).key === row.month).map((row) => row.supplierName);
  const names = new Set<string>([...savedNames]);
  // 이 탭에 안 나오는 다른 지급 주기 공급사(이 기간 판매분) — 주기별로도 세어 '○○ 탭에서 봐요' 안내에 씁니다.
  const otherCycle = { suppliers: 0, payoutAmount: 0, byCycle: {} as Partial<Record<SupplierSettlementCycle, { suppliers: number; payoutAmount: number }>> };
  for (const [name, ledger] of ledgers) {
    // 발주·취소·반품이 하나라도 있는 공급사(취소·반품만 있는 기간도 0원보다 작은 금액으로 보임)
    if (!ledgerHasActivity(ledger)) continue;
    const settings = directory.resolve(name);
    // 월~일이 아닌 주 정산 공급사(화~월 …)는 아래에서 그 요일 기간 장부로 봅니다.
    if (belongsTo(kind, settings) && ownOf(name).ledgers === ledgers) names.add(name);
    else if (belongsTo(kind, settings)) continue;
    else if (kind !== "fee") {
      const payoutAmount = settlementAmounts(ledger, settings).payoutAmount;
      otherCycle.suppliers += 1;
      otherCycle.payoutAmount += payoutAmount;
      const entry = otherCycle.byCycle[settings.cycle] ?? { suppliers: 0, payoutAmount: 0 };
      entry.suppliers += 1;
      entry.payoutAmount += payoutAmount;
      otherCycle.byCycle[settings.cycle] = entry;
    }
  }
  for (const extra of extras) {
    for (const [name, ledger] of extra.ledgers) {
      if (!ledgerHasActivity(ledger)) continue;
      const settings = directory.resolve(name);
      if (belongsTo(kind, settings) && ownOf(name).ledgers === extra.ledgers) names.add(name);
    }
  }
  // 정산서 기간(2026-12-07): 정산서가 있는 공급사는 이 기록에 들어가는 날짜(정산서가 덮은 날 · 앞 정산서가 빠뜨린 날)로 다시 셈,
  // 수수료 탭은 정산서마다 판매 수수료 세금계산서로 청구한 날을 뺌
  const overrides = new Map<string, LedgerOverride>();
  if (statements.rows.length > 0) {
    if (kind !== "fee") {
      for (const name of statements.bySupplier.keys()) {
        const settings = directory.resolve(name);
        if (!belongsTo(kind, settings)) continue;
        const span = recordSpanOf(statements, settings, name, ownOf(name).key);
        if (span && (span.days.length > 0 || span.statement)) names.add(name);
      }
    }
    await Promise.all([...names].map(async (name) => {
      const own = ownOf(name);
      const override = await ledgerOverrideFor(kind, own.key, own.window, name, directory.resolve(name), statements);
      if (override) overrides.set(name, override);
    }));
    for (const [name, override] of overrides) {
      if (override.span && !override.span.statement && !ledgerHasActivity(override.ledger) && !savedNames.includes(name)) names.delete(name);
    }
  }
  const rows = [...names].map((supplierName) => {
    const own = ownOf(supplierName);
    const key = own.key;
    const override = overrides.get(supplierName) ?? null;
    const span = override?.span ?? null;
    const ledger = override?.ledger ?? own.ledgers.get(supplierName) ?? emptyLedgerRow();
    const settings = directory.resolve(supplierName);
    const amounts = settlementAmounts(ledger, settings);
    const row = records.get(`${supplierName}|${key}`);
    // 주 정산 기간을 바꾸기 전(다른 시작 요일) 이 기간과 반 넘게 겹치는 기간에 남긴 지급 기록 — 이 기간 기록이 없을 때 화면에 알려 줌(두 번 보내지 않게)
    const otherKey = kind === "weekly" && !row
      ? overlappingWeekKeys(own.period).find((candidate) => {
        const found = records.get(`${supplierName}|${candidate}`);
        return Boolean(found && found.status !== "pending");
      }) ?? null
      : null;
    const otherRow = otherKey ? records.get(`${supplierName}|${otherKey}`) : undefined;
    const otherWeek = otherKey && otherRow
      ? { weekStart: weekStartOfPeriod(otherKey.slice(2)), period: otherKey.slice(2), status: otherRow.status, paidAt: otherRow.paidAt ?? null }
      : null;
    const paidInfo = kind === "fee" ? null : paidInfos.get(`${supplierName}|${key}`) ?? null;
    const state = kind === "fee" ? feeState(row, records.get(`${supplierName}|${period}`)) : payoutState(row, paidInfo);
    const recorded = state && state.status !== "pending" ? { saleAmount: state.saleAmount, commission: state.commission, payoutAmount: state.payoutAmount } : null;
    // 실제로 보낸 금액(지급 완료 때 적은 입금액, 적지 않은 예전 기록은 그때 계산한 지급 합계)과 그때 계산과의 차이(+ 더 보냄 · − 덜 보냄)
    const paid = kind !== "fee" && state && state.status !== "pending"
      ? { amount: paidInfo ? paidInfo.amount : state.payoutAmount, paidOn: paidInfo?.paidOn || null, recordedPayout: paidInfo ? paidInfo.payoutAmount : state.payoutAmount, diff: paidInfo ? paidInfo.amount - paidInfo.payoutAmount : 0, entered: Boolean(paidInfo) }
      : null;
    // 지난 정산까지 계산보다 더(+)·덜(−) 보낸 금액의 합(이번 정산에서 함께 정리할 수 있게 알려 줌)
    // + 취소·반품만 있어 0원보다 작았던 앞 지급 대기 기간(공급사가 돌려줄 금액 → 이번에 뺌, carryMinus로도 따로 알려 줌)
    const carryMinus = minusBefore.get(supplierName) ?? 0;
    const carryBefore = kind === "fee" ? 0 : paidCarryBefore(paidInfos.values(), supplierName, own.window.start) + carryMinus;
    return {
      supplierName,
      supplierId: settings.supplierId,
      registered: settings.registered,
      hasAccount: settings.hasAccount,
      type: settings.type,
      cycle: settings.cycle,
      weekStart: weekStartOfValue(settings.weekStart),
      // 이 공급사의 정산 기간(주 정산 화~월 공급사는 화요일 기간, 수~화는 수요일 기간 … — 화면이 줄마다 기간·지급일을 보여 주고 기록할 때 이 값으로 보냄)
      period: own.period,
      periodStart: span?.start ?? own.window.start,
      periodEnd: span?.end ?? own.window.end,
      payoutFrom: span?.payoutFrom ?? own.window.payoutStart,
      payoutTo: span?.payoutTo ?? own.window.payoutEnd,
      // 정산서 기간(2026-12-07): 기간 밖에서 넘어온 날 · 발급한 정산서(발급 뒤 금액이 바뀌었는지 · 메일 · 판매 수수료 세금계산서)
      extraDays: span?.extraDays ?? [],
      statement: statementSummaryOf(span?.statement ?? null, amounts),
      // 수수료 탭: 정산서마다 판매 수수료 세금계산서로 청구해 이 달 판매 수수료에서 뺀 날·금액
      statementFee: override?.billed ?? null,
      commissionRate: settings.commissionRate,
      explicit: settings.explicit,
      saleAmount: ledger.saleAmount,
      returnAmount: ledger.returnAmount,
      netAmount: ledger.netAmount,
      costAmount: ledger.costAmount,
      costMissing: settings.type === "wholesale" ? ledger.costMissing : 0,
      quantity: ledger.netQuantity,
      orders: ledger.orders,
      goodsAmount: amounts.goodsAmount,
      shippingFee: amounts.shippingFee,
      payoutAmount: amounts.payoutAmount,
      commission: amounts.commission,
      netIncome: amounts.netIncome,
      doogoProfit: amounts.doogoProfit,
      status: state?.status ?? "pending",
      paidAt: state?.paidAt ?? null,
      doneAt: state?.doneAt ?? null,
      memo: state?.memo ?? null,
      updatedAt: state?.updatedAt ?? null,
      updatedBy: row?.updatedBy ?? null,
      recorded,
      paid,
      carryBefore,
      carryMinus,
      changedAfterRecord: Boolean(recorded && (kind === "fee" ? recorded.commission !== amounts.commission : recorded.payoutAmount !== amounts.payoutAmount)),
      otherWeek,
      // 판매 수수료 세금계산서(두고푸드 → 공급사) 발행 기록 — 수수료 탭에서만
      invoice: kind === "fee" ? invoiceState(records.get(`${supplierName}|${feeInvoiceKey(period)}`)) : null,
      // 물품 대금 세금계산서(공급사 → 두고푸드): 지급 완료한 기간만 — 발행 대기 · 공급사 발행 알림 · 발행 완료
      goodsInvoice: kind === "fee" ? null : goodsInvoiceView(state, goodsInvoices.get(`${supplierName}|${key}`) ?? null),
      // 공급사 입금 계좌(공급사 관리·거래명세서·공급사 센터 내 정보에서 넣은 것) — '송금 진행' 창
      account: kind === "fee" || !settings.supplierId ? null : accounts.get(settings.supplierId) ?? null,
      // 발주오라 매입처관리대장 맞춤(2026-12-04): DB센터 계산 · 발주오라 맞춤 · 정산서 수정 · 발주오라 매입
      ledgerMatch: override?.info
        ? ledgerMatchOf(override.info, supplierName, key, { start: span?.days[0] ?? own.window.start, end: span?.days[span.days.length - 1] ?? own.window.end }, ledger, amounts.payoutAmount, span ? new Set(span.days) : null)
        : ledgerInfo ? ledgerMatchOf(ledgerInfo, supplierName, key, own.window, ledger, amounts.payoutAmount) : null
    };
  });
  return { window, key, rows, otherCycle, directory, ledgerMode: ledgerInfo?.mode ?? null };
}

// 매일 정산: 최근 14일(오늘 포함) 중 아직 지급하지 않은 날(매일 정산 공급사의 지급할 금액이 있는 날) — 빠뜨리지 않게 탭 위에 알려 줍니다.
const DAILY_PENDING_LOOKBACK = 14;

async function dailyPendingDays(today: string, directory: SettlementDirectory) {
  const rows = (await ledgerBySupplierDay(addDays(today, -(DAILY_PENDING_LOOKBACK - 1)), today))
    .map((row) => {
      const settings = directory.resolve(row.supplierName);
      return { ...row, cycle: settings.cycle, payoutAmount: settlementAmounts(row, settings).payoutAmount };
    })
    .filter((row) => row.cycle === "daily" && row.payoutAmount > 0);
  if (rows.length === 0) return [];
  const records = await settlementRecords([...new Set(rows.map((row) => settlementRecordKey("daily", row.date)))]);
  const byDate = new Map<string, { date: string; suppliers: number; payoutAmount: number }>();
  for (const row of rows) {
    const record = records.get(`${row.supplierName}|${settlementRecordKey("daily", row.date)}`);
    if (record && record.status !== "pending") continue;
    const entry = byDate.get(row.date) ?? { date: row.date, suppliers: 0, payoutAmount: 0 };
    entry.suppliers += 1;
    entry.payoutAmount += row.payoutAmount;
    byDate.set(row.date, entry);
  }
  return [...byDate.values()].sort((first, second) => first.date.localeCompare(second.date));
}

export async function listSupplierSettlements(input: SettlementListInput) {
  return guarded(async () => {
    const kind = settlementKind(input.kind);
    const rawPeriod = input.period ?? input.month ?? defaultSettlementPeriod(kind);
    // 주 정산 화면은 월요일 기준 주 묶음(월~일 공급사 + 그 주 화요일~일요일에 시작하는 화~월 … 일~토 공급사) — 다른 요일을 받으면 그 주 월요일로
    const period = kind === "weekly" && isSettlementPeriod(kind, rawPeriod) ? weekStartOf(rawPeriod) : rawPeriod;
    if (!isSettlementPeriod(kind, period)) {
      const message = kind === "weekly" ? "정산할 주를 월요일 날짜(YYYY-MM-DD)로 골라 주세요." : kind === "daily" ? "정산할 날짜를 YYYY-MM-DD 형식으로 골라 주세요." : "정산할 달을 YYYY-MM 형식으로 골라 주세요.";
      throw new DatabaseError("DATABASE_QUERY_FAILED", message, 400);
    }
    // 정산 시작일(2026-11-01) 전에 끝나는 기간은 보이지 않습니다(관리자 요청 "정산 첫 시작은 2026년 11월부터").
    if (beforeSettlementStart(kind, period)) {
      const raw = kind === "daily" ? { start: period, end: period, payoutStart: period, payoutEnd: period }
        : kind === "weekly" ? { start: period, end: addDays(period, 6), payoutStart: addDays(period, 7), payoutEnd: addDays(period, 7) }
          : { ...monthRange(period), ...feeDueRange(period) };
      return {
        kind,
        period,
        month: kind === "weekly" || kind === "daily" ? period.slice(0, 7) : period,
        start: raw.start,
        end: raw.end,
        payoutFrom: raw.payoutStart,
        payoutTo: raw.payoutEnd,
        closed: true,
        rows: [],
        totals: { netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 0, commission: 0, doogoProfit: 0, done: 0, paid: 0, pending: 0, paidAmount: 0, paidDiff: 0 },
        otherCycle: { suppliers: 0, payoutAmount: 0, byCycle: {} },
        invoice: null,
        pendingDays: [],
        settlementStart: settlementStartDate(),
        beforeStart: true,
        sync: await getSalesSyncState()
      };
    }
    const { window, rows: baseRows, otherCycle, directory, ledgerMode } = await settlementRowsFor(kind, period);
    // 판매 수수료: 세금계산서(두고푸드 → 공급사) 금액·공급받는자 정보 확인을 함께 붙입니다.
    const hometax = kind === "fee" ? await getHometaxSettings() : null;
    const profiles = kind === "fee" ? await supplierTaxProfiles() : new Map<string, SupplierTaxProfile>();
    const rows = baseRows.map((row) => {
      if (!hometax) return { ...row, invoiceAmounts: null, taxProblems: [] as string[] };
      const profile = row.supplierId ? profiles.get(row.supplierId) : undefined;
      return {
        ...row,
        invoiceAmounts: commissionInvoiceAmounts(row.commission, hometax.commissionVatIncluded),
        taxProblems: profile ? hometaxBuyerProblems({ businessNumber: profile.businessNumber, companyName: profile.name, ceoName: profile.representative }) : ["공급사 관리에 없는 이름(공급사로 등록해 주세요)"]
      };
    });
    const sorted = rows.sort((first, second) => (kind === "fee" ? second.commission - first.commission : second.payoutAmount - first.payoutAmount) || first.supplierName.localeCompare(second.supplierName, "ko"));
    const owed = (row: (typeof rows)[number]) => (kind === "fee" ? row.commission > 0 : row.payoutAmount > 0);
    const totals = sorted.reduce((sum, row) => ({
      netAmount: sum.netAmount + row.netAmount,
      goodsAmount: sum.goodsAmount + row.goodsAmount,
      shippingFee: sum.shippingFee + row.shippingFee,
      payoutAmount: sum.payoutAmount + row.payoutAmount,
      commission: sum.commission + row.commission,
      doogoProfit: sum.doogoProfit + row.doogoProfit,
      done: sum.done + (row.status === "done" ? 1 : 0),
      paid: sum.paid + (row.status === "paid" ? 1 : 0),
      pending: sum.pending + (row.status === "pending" && owed(row) ? 1 : 0),
      // 지급 완료한 공급사에 실제로 보낸 금액 합계와 그때 계산과의 차이 합계
      paidAmount: sum.paidAmount + (row.paid?.amount ?? 0),
      paidDiff: sum.paidDiff + (row.paid?.diff ?? 0)
    }), { netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 0, commission: 0, doogoProfit: 0, done: 0, paid: 0, pending: 0, paidAmount: 0, paidDiff: 0 });
    const invoice = hometax ? {
      vatIncluded: hometax.commissionVatIncluded,
      item: COMMISSION_INVOICE_ITEM,
      writeDate: `${period}-${String(lastDayOfMonth(period)).padStart(2, "0")}`,
      supplierProblems: hometaxSupplierProblems(hometax.supplier),
      issued: sorted.filter((row) => row.invoice?.issued).length,
      // 입금 확인했는데 아직 세금계산서를 내지 않은 공급사(홈택스 파일 기본 대상)
      ready: sorted.filter((row) => row.commission > 0 && row.status === "done" && !row.invoice?.issued && row.taxProblems.length === 0).map((row) => row.supplierName),
      missingInfo: sorted.filter((row) => row.commission > 0 && row.taxProblems.length > 0).map((row) => ({ supplierName: row.supplierName, supplierId: row.supplierId, problems: row.taxProblems }))
    } : null;
    return {
      kind,
      period,
      month: kind === "weekly" || kind === "daily" ? period.slice(0, 7) : period,
      start: window.start,
      end: window.end,
      payoutFrom: window.payoutStart,
      payoutTo: window.payoutEnd,
      closed: window.end < seoulDateKey(),
      rows: sorted,
      totals,
      otherCycle,
      invoice,
      // 매일 정산 탭: 최근 14일 중 지급 대기인 날(날짜·공급사 수·금액)
      pendingDays: kind === "daily" ? await dailyPendingDays(seoulDateKey(), directory) : [],
      // 정산 시작일(이날 전 판매분·취소·반품은 정산에 없음) — 화면이 그 앞 기간으로 넘어가지 않게
      settlementStart: settlementStartDate(),
      beforeStart: false,
      // 정산서 금액 기준(2026-12-04): baljuora = 발주오라 매입처관리대장에 맞춤 · doogo = DB센터 계산 그대로(지급 탭만)
      ledgerMode,
      sync: await getSalesSyncState()
    };
  });
}

// ── 공급사 정산 '기간 직접 고르기'(2026-12-07) ─────────────────────────────────────────────────
// 관리자 요청(MD 카톡): "대현은 매주 화~월 — 12월 1일~12월 7일인데 공급사 정산은 11.30~12.6 판매분으로 일괄 조회돼요. 달력을 넣어 고를 수 있게"
// + "대현 외 다른 공급사도 다 그렇게". 고른 시작~끝 날짜의 판매분을 정산과 같은 장부(발주 = 발주일 · 취소·반품 = 처리한 날 · 정산 시작 2026-11-01 ·
// 발주오라 매입처관리대장 맞춤·정산서 수정 줄)로 공급사마다 계산합니다. 읽기만 — 지급 기록은 정산 탭에서 하고, 고른 기간이 그 공급사의 정산 기간과
// 같으면(예: 화~월 공급사에 12.1~12.7) 그 기간의 지급 상태를 함께 보여 줍니다. 날짜별 내역은 공급사가 보낸 정산서와 견줄 때 씁니다.
export const SETTLEMENT_RANGE_MAX_DAYS = 92;

type RangePeriod = { kind: "weekly" | "monthly" | "daily"; period: string; start: string; end: string; payoutFrom: string; payoutTo: string; whole: boolean };
type RangeDayRow = LedgerRow & { supplierName: string; date: string };

function rangeDayCount(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** 고른 기간에 걸친 그 공급사의 정산 기간(주·월 정산 — 정산 시작일 전에 끝나는 기간은 뺌, 매일 정산은 하루를 골랐을 때만) */
function rangePeriodsOf(cycle: SupplierSettlementCycle, weekStart: SupplierWeekStart, from: string, to: string, startDate: string): RangePeriod[] {
  if (cycle === "daily") return from === to ? [{ kind: "daily", period: from, start: from, end: to, payoutFrom: from, payoutTo: to, whole: true }] : [];
  const periods: RangePeriod[] = [];
  for (let cursor = settlementPeriodFor(from, cycle, weekStart); cursor.start <= to && periods.length < 20; cursor = settlementPeriodFor(addDays(cursor.end, 1), cycle, weekStart)) {
    if (cursor.end < startDate) continue;
    periods.push({
      kind: cycle,
      period: cycle === "monthly" ? cursor.start.slice(0, 7) : cursor.start,
      start: cursor.start,
      end: cursor.end,
      payoutFrom: cursor.payoutStart,
      payoutTo: cursor.payoutEnd,
      whole: cursor.start >= from && cursor.end <= to
    });
  }
  return periods;
}

export async function listSupplierSettlementRange(input: { from?: string | null; to?: string | null }) {
  return guarded(async () => {
    const today = seoulDateKey();
    const startDate = settlementStartDate();
    const requestedFrom = input.from ?? "";
    const requestedTo = input.to ?? "";
    // 달력에 있는 날짜만(2026-11-31처럼 없는 날은 400)
    if (!isCalendarDateKey(requestedFrom) || !isCalendarDateKey(requestedTo)) throw new DatabaseError("DATABASE_QUERY_FAILED", "판매 기간의 시작일과 끝날을 YYYY-MM-DD로 골라 주세요.", 400);
    if (requestedFrom > requestedTo) throw new DatabaseError("DATABASE_QUERY_FAILED", "시작일이 끝날보다 늦어요. 기간을 다시 골라 주세요.", 400);
    // 정산은 2026-11-01 판매분부터이고 오늘 뒤 판매분은 아직 없어요 — 그 밖은 잘라 계산하고 화면에 알려 줍니다.
    const from = requestedFrom < startDate ? startDate : requestedFrom;
    const to = requestedTo > today ? today : requestedTo;
    const days = from <= to ? rangeDayCount(from, to) : 0;
    if (days > SETTLEMENT_RANGE_MAX_DAYS) throw new DatabaseError("DATABASE_QUERY_FAILED", `기간은 ${SETTLEMENT_RANGE_MAX_DAYS}일(약 3개월)까지 골라 주세요.`, 400);
    const empty = { bySupplier: new Map<string, LedgerRow>(), byDay: [] as RangeDayRow[] };
    const [ledger, directory, ledgerMode] = await Promise.all([
      days > 0 ? ledgerBySupplierWithDays(from, to) : Promise.resolve(empty),
      loadSettlementDirectory(),
      getSupplierLedgerMode().catch(() => null)
    ]);
    const daysBySupplier = new Map<string, RangeDayRow[]>();
    for (const day of ledger.byDay) {
      const list = daysBySupplier.get(day.supplierName) ?? [];
      list.push(day);
      daysBySupplier.set(day.supplierName, list);
    }
    // 정산서 기간(2026-12-07): 발급한 정산서가 고른 기간과 겹치면 그 정산서 기간으로 보여 줌(같은 기간이면 '이 공급사 정산 기간')
    const statements = await loadStatementIndex();
    const base = [...ledger.bySupplier.entries()].filter(([, row]) => ledgerHasActivity(row)).map(([supplierName, row]) => {
      const settings = directory.resolve(supplierName);
      const weekStart = weekStartOfValue(settings.weekStart);
      let periods = rangePeriodsOf(settings.cycle, weekStart, requestedFrom, requestedTo, startDate);
      const issued = (statements.bySupplier.get(supplierName.trim()) ?? []).filter((item) => item.from <= requestedTo && requestedFrom <= item.to);
      if (issued.length > 0) {
        const statementPeriods = issued.map((item): RangePeriod | null => {
          const regular = periodOfRecordKey(item.recordKey);
          if (!regular) return null;
          return { kind: regular.kind, period: regular.period, start: item.from, end: item.to, payoutFrom: item.payoutFrom, payoutTo: item.payoutTo, whole: item.from >= requestedFrom && item.to <= requestedTo };
        }).filter((item): item is RangePeriod => item !== null);
        const keys = new Set(statementPeriods.map((item) => settlementRecordKey(item.kind, item.period)));
        periods = [...periods.filter((item) => !keys.has(settlementRecordKey(item.kind, item.period))), ...statementPeriods].sort((first, second) => first.start.localeCompare(second.start));
      }
      return { supplierName, settings, weekStart, row, amounts: settlementAmounts(row, settings), periods };
    });
    // 지급 상태: 걸친 정산 기간(주·월) + 매일 정산 공급사는 판매가 있는 날마다
    const recordKeys = new Set<string>();
    for (const item of base) {
      for (const period of item.periods) recordKeys.add(settlementRecordKey(period.kind, period.period));
      if (item.settings.cycle === "daily") for (const day of daysBySupplier.get(item.supplierName) ?? []) recordKeys.add(settlementRecordKey("daily", day.date));
    }
    const [records, paidInfos] = await Promise.all([
      settlementRecords([...recordKeys]),
      recordKeys.size > 0 ? readPaidInfos() : Promise.resolve(new Map<string, SupplierPaidRow>())
    ]);
    const stateOf = (supplierName: string, kind: SettlementRecordKind, period: string) => {
      const recordKey = settlementRecordKey(kind, period);
      return payoutState(records.get(`${supplierName}|${recordKey}`), paidInfos.get(`${supplierName}|${recordKey}`) ?? null);
    };
    const rows = base.map(({ supplierName, settings, weekStart, row, amounts, periods }) => {
      const dayRows = (daysBySupplier.get(supplierName) ?? []).sort((first, second) => first.date.localeCompare(second.date));
      const periodViews = periods.map((period) => {
        const state = stateOf(supplierName, period.kind, period.period);
        const paid = state && state.status !== "pending";
        return {
          ...period,
          status: state?.status ?? "pending" as SupplierSettlementStatus,
          paidAt: state?.paidAt ?? null,
          paidAmount: paid ? state.paidAmount ?? state.payoutAmount : null,
          paidOn: paid ? state.paidOn ?? null : null,
          recordedPayout: paid ? state.payoutAmount : null
        };
      });
      // 고른 기간 = 이 공급사의 정산 기간(주 정산 시작 요일·월 1일~말일·매일 정산 하루) — 지급 탭과 같은 기록·금액
      const match = periodViews.find((period) => period.start === requestedFrom && period.end === requestedTo) ?? null;
      const daily = settings.cycle === "daily"
        ? dayRows.reduce((sum, day) => {
          const payout = settlementAmounts(day, settings).payoutAmount;
          if (payout <= 0) return sum;
          const state = stateOf(supplierName, "daily", day.date);
          return { days: sum.days + 1, paid: sum.paid + (state && state.status !== "pending" ? 1 : 0) };
        }, { days: 0, paid: 0 })
        : null;
      return {
        supplierName,
        supplierId: settings.supplierId,
        registered: settings.registered,
        hasAccount: settings.hasAccount,
        explicit: settings.explicit,
        type: settings.type,
        cycle: settings.cycle,
        weekStart,
        commissionRate: settings.commissionRate,
        saleAmount: row.saleAmount,
        returnAmount: row.returnAmount,
        netAmount: row.netAmount,
        costAmount: row.costAmount,
        costMissing: settings.type === "wholesale" ? row.costMissing : 0,
        quantity: row.netQuantity,
        orders: row.orders,
        goodsAmount: amounts.goodsAmount,
        shippingFee: amounts.shippingFee,
        payoutAmount: amounts.payoutAmount,
        commission: amounts.commission,
        doogoProfit: amounts.doogoProfit,
        adjust: { auto: row.autoAdjust ?? 0, manualGoods: row.manualAdjust ?? 0, manualShipping: row.manualShipping ?? 0 },
        match,
        periods: settings.cycle === "daily" ? [] : periodViews,
        daily,
        days: dayRows.map((day) => {
          const dayAmounts = settlementAmounts(day, settings);
          return {
            date: day.date,
            quantity: day.netQuantity,
            orders: day.orders,
            returnAmount: day.returnAmount,
            goodsAmount: dayAmounts.goodsAmount,
            shippingFee: dayAmounts.shippingFee,
            payoutAmount: dayAmounts.payoutAmount,
            adjust: (day.autoAdjust ?? 0) + (day.manualAdjust ?? 0) + (day.manualShipping ?? 0)
          };
        })
      };
    }).sort((first, second) => second.payoutAmount - first.payoutAmount || first.supplierName.localeCompare(second.supplierName, "ko"));
    const totals = rows.reduce((sum, row) => ({
      suppliers: sum.suppliers + 1,
      netAmount: sum.netAmount + row.netAmount,
      goodsAmount: sum.goodsAmount + row.goodsAmount,
      shippingFee: sum.shippingFee + row.shippingFee,
      payoutAmount: sum.payoutAmount + row.payoutAmount,
      commission: sum.commission + row.commission,
      matched: sum.matched + (row.match ? 1 : 0)
    }), { suppliers: 0, netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 0, commission: 0, matched: 0 });
    // 빠른 선택(화면): 공급사 관리에 등록한 주 정산 공급사의 시작 요일별 수·이름, 월·매일 정산 공급사 수
    const byWeekStart = new Map<SupplierWeekStart, string[]>();
    const cycles = { weekly: 0, monthly: 0, daily: 0 };
    for (const settings of directory.byId.values()) {
      cycles[settings.cycle] += 1;
      if (settings.cycle !== "weekly") continue;
      const weekStart = weekStartOfValue(settings.weekStart);
      byWeekStart.set(weekStart, [...(byWeekStart.get(weekStart) ?? []), settings.supplierName]);
    }
    const requestedDays = rangeDayCount(requestedFrom, requestedTo);
    const fullMonth = requestedFrom.endsWith("-01") && requestedTo === monthRange(requestedFrom.slice(0, 7)).end ? requestedFrom.slice(0, 7) : null;
    console.info(`[supplier-settlement] range ${from}~${to} suppliers=${rows.length} matched=${totals.matched}`);
    return {
      requestedFrom,
      requestedTo,
      from,
      to,
      days,
      today,
      settlementStart: startDate,
      clampedStart: requestedFrom < startDate,
      clampedEnd: requestedTo > today,
      maxDays: SETTLEMENT_RANGE_MAX_DAYS,
      // 고른 기간이 꼭 7일이면 그 시작 요일(월~일 · 화~월 · …) — 주 정산 기간이 다른 공급사에 안내
      rangeWeekStart: requestedDays === 7 ? weekStartOfPeriod(requestedFrom) : null,
      rangeMonth: fullMonth,
      rows,
      totals,
      weekStarts: SUPPLIER_WEEK_STARTS.filter((weekStart) => byWeekStart.has(weekStart)).map((weekStart) => {
        const names = (byWeekStart.get(weekStart) ?? []).sort((first, second) => first.localeCompare(second, "ko"));
        return { weekStart, suppliers: names.length, names: names.slice(0, 3) };
      }),
      cycles,
      ledgerMode,
      sync: await getSalesSyncState()
    };
  });
}

// ── 정산서 수정(관리자, 2026-12-04) ─────────────────────────────────────────────────────────
// 정산서(거래명세서·공급사 센터·정산서 메일)에 들어가는 물품 대금·배송비를 관리자가 직접 고칩니다. 고친 금액은 '정산 조정(수정)' 줄로
// 그 정산 기간 마지막 날에 들어가고(supplier-settlement.ts adjustEntries), 저장은 바꾼 금액(+/−)만 — 판매 줄이 나중에 바뀌어도 그만큼 더해집니다.
// ── 정산서 수정 · 정산서 발급(2026-12-04 정산서 수정, 2026-12-07 판매 기간을 직접 정한 정산서 발급) ─────────────────
// 정산서 발급: '정산서 수정' 창 위에서 판매 기간(시작일~끝날)을 고르면 그 기간으로 발주오라 매입처관리대장 · DB센터 계산 · 지급 정산서를 다시 셈(미리보기),
// '정산서 발급'을 누르면 그 기간이 이 정산 기록의 판매 기간이 됩니다(날짜 주인 규칙 — 빠진 날은 다음 정산, 겹치는 날은 한 번만).
// 지급 완료한 정산(이 기록 · 날짜가 오가는 앞뒤 기록)과 판매 수수료 세금계산서를 만든 정산서는 기간을 바꾸지 않습니다(두 번 지급·청구 막기).
export type SettlementAdjustQuery = { kind: "weekly" | "monthly" | "daily"; period: string; supplierName: string; from?: string | null; to?: string | null };
export type SettlementAdjustSave = SettlementAdjustQuery & { goodsAmount?: number; shippingFee?: number; reason?: string; reset?: boolean };
export type StatementIssueInput = SettlementAdjustQuery & {
  from: string;
  to: string;
  payoutOn?: string | null;
  goodsAmount?: number | null;
  shippingFee?: number | null;
  reason?: string | null;
  note?: string | null;
};

/** "12.1" */
function shortDate(key: string) {
  return `${Number(key.slice(5, 7))}.${Number(key.slice(8, 10))}`;
}

function rangeText(from: string, to: string) {
  return from === to ? shortDate(from) : `${shortDate(from)}~${shortDate(to)}`;
}

async function adjustContext(query: SettlementAdjustQuery) {
  if (!isSettlementPeriod(query.kind, query.period)) throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 기간을 확인해 주세요.", 400);
  const supplierName = query.supplierName.trim();
  if (!supplierName || supplierName === "(공급사 미지정)") throw new DatabaseError("DATABASE_QUERY_FAILED", "공급사를 확인해 주세요.", 400);
  const [directory, statements] = await Promise.all([loadSettlementDirectory(), loadStatementIndex()]);
  const settings = directory.resolve(supplierName);
  const own = periodForSupplier(query.kind, query.period, settings);
  assertSettlementOpen(query.kind, own);
  const window = settlementWindow(query.kind, own);
  const recordKey = settlementRecordKey(query.kind, own);
  // 정산서 기간: 정산서가 있는 공급사는 이 기록에 들어가는 날짜(정산서가 덮은 날 · 앞 정산서가 빠뜨린 날)
  const span = recordSpanOf(statements, settings, supplierName, recordKey);
  const [entries, records, paidInfos] = await Promise.all([
    span ? ownedEntries(supplierName, span.days) : loadLedgerEntries({ start: window.start, end: window.end, supplierName }),
    settlementRecords([recordKey], supplierName),
    readPaidInfos([recordKey])
  ]);
  const ledger = ledgerOfEntries(entries);
  const amounts = settlementAmounts(ledger, settings);
  const state = payoutState(records.get(`${supplierName}|${recordKey}`), paidInfos.get(`${supplierName}|${recordKey}`) ?? null);
  return { supplierName, settings, own, window, recordKey, span, statements, ledger, amounts, status: state?.status ?? "pending" as SupplierSettlementStatus };
}
type AdjustContext = Awaited<ReturnType<typeof adjustContext>>;

/** 이 공급사의 정산서들 중 이 기록만 range로 바꾼(null이면 뺀) 목록의 날짜 주인 규칙 */
function ownershipWith(context: AdjustContext, range: { from: string; to: string } | null) {
  const others = (context.statements.bySupplier.get(context.supplierName) ?? [])
    .filter((row) => row.recordKey !== context.recordKey)
    .map((row): StatementSpan => ({ recordKey: row.recordKey, from: row.from, to: row.to }));
  const spans = range ? [...others, { recordKey: context.recordKey, from: range.from, to: range.to }] : others;
  return statementOwnership(spans, context.settings.cycle, weekStartOfValue(context.settings.weekStart));
}

function currentRangeOf(context: AdjustContext) {
  const statement = context.statements.statement(context.recordKey, context.supplierName);
  return statement ? { from: statement.from, to: statement.to } : null;
}

/** 이 기록을 range 정산서로 발급하면 이 기록에 들어가는 날짜 */
function rangeDays(context: AdjustContext, range: { from: string; to: string }) {
  const start = settlementStartDate();
  return ownershipWith(context, range).ownedDays(context.recordKey).filter((day) => day >= start);
}

/** 고른 기간이 정산서로 쓸 수 있는지(안 되면 까닭) */
function rangeProblem(context: AdjustContext, range: { from: string; to: string }, today: string): string | null {
  if (!isCalendarDateKey(range.from) || !isCalendarDateKey(range.to) || range.from > range.to) return "판매 기간 날짜를 확인해 주세요.";
  const start = settlementStartDate();
  if (range.from < start) return `공급사 정산은 ${Number(start.slice(5, 7))}월 ${Number(start.slice(8, 10))}일 판매분부터예요.`;
  if (range.to > today) return "오늘 뒤 날짜는 고를 수 없어요.";
  if (dayCount(range.from, range.to) > STATEMENT_MAX_DAYS) return `정산서 기간은 ${STATEMENT_MAX_DAYS}일까지예요.`;
  const regular = periodOfRecordKey(context.recordKey);
  if (regular && (range.to < addDays(regular.start, -31) || range.from > addDays(regular.end, 31))) return "이 정산 기간과 너무 먼 날짜예요. 앞뒤 한 달 안에서 골라 주세요.";
  const overlap = (context.statements.bySupplier.get(context.supplierName) ?? [])
    .find((row) => row.recordKey !== context.recordKey && row.from <= range.to && range.from <= row.to);
  if (overlap) return `이미 발급한 다른 정산서(${rangeText(overlap.from, overlap.to)})와 날짜가 겹쳐요.`;
  return null;
}

type MovedDay = { date: string; recordKey: string; label: string; status: SupplierSettlementStatus; statement: boolean };

/** 정산 기록 이름(화면·오류 글자): 발급한 정산서는 그 기간, 아니면 정해진 기간 */
function recordLabelOf(context: AdjustContext, recordKey: string) {
  const statement = context.statements.statement(recordKey, context.supplierName);
  if (statement) return `${rangeText(statement.from, statement.to)} 정산서`;
  const period = periodOfRecordKey(recordKey);
  return period ? `${rangeText(period.start, period.end)} 정산` : recordKey;
}

/**
 * 이 기록을 range 정산서로 발급(null = 발급 취소)하면 다른 정산 기록과 오가는 날짜 · 막는 까닭(지급 완료 · 판매 수수료 세금계산서) · 알림.
 */
async function statementEffects(context: AdjustContext, range: { from: string; to: string } | null) {
  const before = ownershipWith(context, currentRangeOf(context));
  const after = ownershipWith(context, range);
  const regular = periodOfRecordKey(context.recordKey);
  const candidates = new Set<string>(regular ? daysBetween(regular.start, regular.end) : []);
  const current = currentRangeOf(context);
  if (current) for (const day of daysBetween(current.from, current.to)) candidates.add(day);
  if (range) for (const day of daysBetween(range.from, range.to)) candidates.add(day);
  const start = settlementStartDate();
  const moves: Array<{ date: string; other: string; taken: boolean }> = [];
  for (const date of [...candidates].sort()) {
    if (date < start) continue;
    const was = before.ownerOf(date);
    const will = after.ownerOf(date);
    if (was === will) continue;
    if (will === context.recordKey) moves.push({ date, other: was, taken: true });
    else if (was === context.recordKey) moves.push({ date, other: will, taken: false });
  }
  const others = [...new Set(moves.map((move) => move.other))];
  const records = others.length > 0 ? await settlementRecords(others, context.supplierName) : new Map<string, SettlementRecord>();
  const statusOf = (key: string) => (recordState(records.get(`${context.supplierName}|${key}`))?.status ?? "pending") as SupplierSettlementStatus;
  const describe = (move: { date: string; other: string }): MovedDay => ({
    date: move.date,
    recordKey: move.other,
    label: recordLabelOf(context, move.other),
    status: statusOf(move.other),
    statement: Boolean(context.statements.statement(move.other, context.supplierName))
  });
  const taken = moves.filter((move) => move.taken).map(describe);
  const given = moves.filter((move) => !move.taken).map(describe);
  let blocked: string | null = null;
  const warnings: string[] = [];
  for (const key of others) {
    const days = moves.filter((move) => move.other === key).map((move) => move.date);
    const label = recordLabelOf(context, key);
    if (statusOf(key) !== "pending") {
      blocked ??= `이미 지급 완료한 ${label}의 날짜(${dayRuns(days).map((run) => rangeText(run.from, run.to)).join(", ")})가 오가요. 그 정산의 지급 완료를 되돌리거나 기간을 다시 골라 주세요.`;
      continue;
    }
    const other = context.statements.statement(key, context.supplierName);
    if (other?.fee) blocked ??= `${label}에 판매 수수료 세금계산서를 이미 만들어 날짜를 옮길 수 없어요. 그 세금계산서를 먼저 취소해 주세요.`;
    else if (other?.mail) warnings.push(`${label}은 공급사에게 메일로 보냈어요. 날짜가 바뀌면 그 정산서도 다시 보내 주세요.`);
  }
  return { taken, given, blocked, warnings };
}

type AdjustDaily = { date: string; baljuora: number | null; doogo: number; auto: number; statement: number; extra: boolean };

/** 정산서 창: 판매 기간(미리보기 또는 지금 기간) · 발주오라 매입처관리대장 · DB센터 계산 · 지급 정산서 · 날짜별 비교 · 발급 상태 */
async function buildAdjustView(context: AdjustContext, query: SettlementAdjustQuery) {
  const today = seoulDateKey();
  const { supplierName, settings, recordKey } = context;
  const statement = context.statements.statement(recordKey, supplierName);
  const regular = periodOfRecordKey(recordKey);
  const wanted = query.from && query.to ? { from: query.from, to: query.to } : null;
  const previewing = Boolean(wanted && (!statement || wanted.from !== statement.from || wanted.to !== statement.to));
  const rangeError = wanted ? rangeProblem(context, wanted, today) : null;
  const useRange = previewing && !rangeError ? wanted : null;
  const days = useRange
    ? rangeDays(context, useRange)
    : context.span ? context.span.days : daysBetween(context.window.start, context.window.end);
  const shownFrom = useRange?.from ?? statement?.from ?? context.span?.start ?? context.window.start;
  const shownTo = useRange?.to ?? statement?.to ?? context.span?.end ?? context.window.end;
  const daySet = new Set(days);
  const first = days[0] ?? shownFrom;
  const last = days[days.length - 1] ?? shownTo;
  // 장부 기록: 이 기록의 고친 금액은 날짜와 상관없이 이 기록에(미리보기는 아직 날짜가 바뀌기 전이라 직접 더함)
  const [allEntries, existing, ledgerLines, mode, ready] = await Promise.all([
    days.length > 0 ? ownedEntries(supplierName, days) : Promise.resolve([] as LedgerEntry[]),
    readSupplierAdjust(recordKey, supplierName).catch(() => null),
    baljuoraLedgerLines(supplierName, first, last).catch(() => ({ ready: false, lines: [] as Awaited<ReturnType<typeof baljuoraLedgerLines>>["lines"], covered: null })),
    getSupplierLedgerMode().catch(() => "baljuora" as SupplierLedgerMode),
    supplierLedgerReady().catch(() => false)
  ]);
  const base = allEntries.filter((entry) => entry.adjustSource !== "manual");
  const manualDelta = existing ? { goods: existing.goodsDelta, shipping: existing.shippingDelta } : { goods: 0, shipping: 0 };
  const entries = manualDelta.goods !== 0 || manualDelta.shipping !== 0
    ? [...base, manualAdjustEntry({ date: last, supplierName, goods: manualDelta.goods, shipping: manualDelta.shipping, recordKey, note: existing?.reason ?? null })]
    : base;
  const ledger = ledgerOfEntries(entries);
  const amounts = settlementAmounts(ledger, settings);
  const rawAmounts = settlementAmounts(ledgerOfEntries(base.filter((entry) => entry.kind !== "adjust")), settings);
  const autoAdjust = ledger.autoAdjust ?? 0;
  const [coverage, baljuora] = ready
    ? await Promise.all([readSupplierLedgerCoverage().catch(() => null), dailyBaljuoraPurchase(first, last, supplierNameKey(supplierName)).catch(() => null)])
    : [null, null];
  const info: SettlementLedgerInfo = {
    mode,
    coverage,
    adjusts: existing ? new Map([[`${supplierName}|${recordKey}`, { ...existing, recordKey, supplierName }]]) : new Map(),
    baljuora: baljuora ?? { covered: new Map(), sums: new Map() }
  };
  const match = ledgerMatchOf(info, supplierName, recordKey, { start: first, end: last }, ledger, amounts.payoutAmount, daySet);
  // 날짜별 비교: 발주오라 매입처관리대장 ↔ DB센터 계산(판매 줄) ↔ 지급 정산서(발주오라 맞춤 뒤)
  const supplierKey = supplierNameKey(supplierName);
  const cover = info.baljuora.covered.get(supplierKey) ?? null;
  const theirs = info.baljuora.sums.get(supplierKey) ?? new Map<string, number>();
  const byDate = new Map<string, { doogo: LedgerEntry[]; auto: number }>();
  for (const entry of base) {
    const item = byDate.get(entry.date) ?? { doogo: [], auto: 0 };
    if (entry.kind === "adjust") item.auto += entry.adjustAmount ?? 0;
    else item.doogo.push(entry);
    byDate.set(entry.date, item);
  }
  const daily: AdjustDaily[] = days.map((date) => {
    const item = byDate.get(date);
    const doogo = item ? settlementAmounts(ledgerOfEntries(item.doogo), settings).payoutAmount : 0;
    const auto = Math.round(item?.auto ?? 0);
    const known = Boolean(cover && date >= cover.from && date <= cover.to);
    return { date, baljuora: known ? Math.round(theirs.get(date) ?? 0) : null, doogo, auto, statement: doogo + auto, extra: date < shownFrom || date > shownTo };
  }).filter((row) => row.doogo !== 0 || row.auto !== 0 || (row.baljuora ?? 0) !== 0 || row.extra);
  const sums = { purchase: 0, cancel: 0, return: 0, voucher: 0, payment: 0, other: 0 };
  const lines = ledgerLines.lines.filter((line) => !line.date || daySet.has(line.date));
  for (const line of lines) {
    if (!line.date) continue;
    if (line.kind === "payment") sums.payment += line.payment;
    else sums[line.kind] += line.purchase;
  }
  const manualGoods = ledger.manualAdjust ?? 0;
  const manualShipping = ledger.manualShipping ?? 0;
  const effects = useRange ? await statementEffects(context, useRange) : { taken: [] as MovedDay[], given: [] as MovedDay[], blocked: null as string | null, warnings: [] as string[] };
  const defaultPayout = defaultStatementPayout(recordKey, shownTo);
  const previous = previousRecordKeyOf(recordKey);
  const next = nextRecordKeyOf(recordKey);
  const chainRecord = (key: string | null) => {
    if (!key) return null;
    const period = periodOfRecordKey(key);
    if (!period) return null;
    const span = recordSpanOf(context.statements, settings, supplierName, key);
    const other = context.statements.statement(key, supplierName);
    return { recordKey: key, period: period.period, start: span?.start ?? period.start, end: span?.end ?? period.end, statement: other ? { from: other.from, to: other.to } : null };
  };
  const previousRecord = chainRecord(previous);
  const issueBlocked = context.status !== "pending"
    ? `이미 ${PAYOUT_STATUS_LABELS[context.status]}한 정산이라 기간을 바꿀 수 없어요. 지급 완료를 되돌린 뒤 다시 발급해 주세요.`
    : statement?.fee && previewing
      ? "판매 수수료 세금계산서를 이미 만들어 기간을 바꿀 수 없어요. 세금계산서를 먼저 취소해 주세요."
      : rangeError ?? effects.blocked;
  // 판매 수수료 세금계산서(판매수수료 공급사): 이 정산서 판매 날짜 중 이미 월 판매 수수료로 청구한 달의 날짜는 뺌
  const feeInfo = settings.type === "commission" ? await statementFeePreview(context, days) : null;
  const supplierRow = settings.supplierId
    ? (await getDb().select({ email: suppliers.email }).from(suppliers).where(eq(suppliers.id, settings.supplierId)).limit(1))[0]
    : undefined;
  // 판매 수수료 세금계산서 기록 상태(바로빌 발행 전 · 홈택스 엑셀 · 발행 완료) — 044 표가 없으면 null
  const feeRecord = statement?.fee
    ? await getDb().select({ status: taxInvoiceRecords.status, method: taxInvoiceRecords.method, approvalNumber: taxInvoiceRecords.approvalNumber, issuedAt: taxInvoiceRecords.issuedAt, totalAmount: taxInvoiceRecords.totalAmount, batchId: taxInvoiceRecords.batchId })
      .from(taxInvoiceRecords).where(eq(taxInvoiceRecords.id, statement.fee.recordId)).limit(1).then((rows) => rows[0] ?? null).catch(() => null)
    : null;
  const mailTo = (supplierRow?.email ?? "").split(/[\s,;]+/).map((part) => part.trim()).filter((part) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(part)).slice(0, 5);
  return {
    kind: query.kind,
    period: context.own,
    recordKey,
    supplierName,
    supplierId: settings.supplierId,
    type: settings.type,
    cycle: settings.cycle,
    commissionRate: settings.commissionRate,
    start: shownFrom,
    end: shownTo,
    payoutFrom: useRange ? defaultPayout.payoutFrom : (statement?.payoutFrom ?? context.span?.payoutFrom ?? context.window.payoutStart),
    payoutTo: useRange ? defaultPayout.payoutTo : (statement?.payoutTo ?? context.span?.payoutTo ?? context.window.payoutEnd),
    status: context.status,
    // 판매 기간: 정해진 기간 · 고른 기간(미리보기) · 들어가는 날 · 기간 밖에서 넘어온 날 · 앞뒤 정산
    range: {
      from: shownFrom,
      to: shownTo,
      regularStart: regular ? (regular.start < settlementStartDate() ? settlementStartDate() : regular.start) : context.window.start,
      regularEnd: regular?.end ?? context.window.end,
      regularPayoutFrom: context.window.payoutStart,
      regularPayoutTo: context.window.payoutEnd,
      days: days.length,
      extraDays: days.filter((day) => day < shownFrom || day > shownTo),
      previewing: Boolean(useRange),
      error: rangeError,
      defaultPayoutFrom: defaultPayout.payoutFrom,
      defaultPayoutTo: defaultPayout.payoutTo,
      previous: previousRecord,
      next: chainRecord(next),
      suggestedFrom: previousRecord?.statement ? addDays(previousRecord.statement.to, 1) : null,
      today
    },
    effects,
    canIssue: !issueBlocked,
    issueBlocked,
    // 지금 정산서 금액(고친 금액 포함) — 미리보기면 고른 기간으로 다시 셈
    current: { goods: amounts.goodsAmount, shipping: amounts.shippingFee, payout: amounts.payoutAmount, commission: amounts.commission },
    // DB센터 계산(판매 줄 그대로) · 발주오라 맞춤 · 고친 금액
    doogo: { goods: rawAmounts.goodsAmount, shipping: rawAmounts.shippingFee },
    autoAdjust,
    manualGoods,
    manualShipping,
    match,
    daily,
    baljuora: {
      ready: ledgerLines.ready,
      mode,
      coverage: match.coverage,
      purchase: match.baljuoraPurchase,
      readAt: coverage?.at ?? null,
      readFrom: match.readFrom,
      readTo: match.readTo,
      sums,
      undated: lines.filter((line) => !line.date).length,
      lines: lines.slice(0, 500)
    },
    adjust: existing ? { ...existing, baseChanged: match.adjust?.baseChanged ?? false } : null,
    statement: statement ? {
      from: statement.from,
      to: statement.to,
      payoutFrom: statement.payoutFrom,
      payoutTo: statement.payoutTo,
      issuedAt: statement.issuedAt,
      issuedBy: statement.issuedBy,
      version: statement.version,
      note: statement.note,
      snapshot: statement.snapshot,
      changedAfterIssue: !previewing && statement.snapshot.payout !== amounts.payoutAmount,
      mail: statement.mail ? { ...statement.mail, stale: statement.mail.version !== statement.version || statement.mail.payout !== amounts.payoutAmount } : null,
      // 바로빌 발행 창(세금계산서 메뉴 매입처와 같은 창)을 이 달·이 열쇠로 엽니다 — 열쇠는 tax-invoice-records.ts statementPartnerKey와 같은 모양
      fee: statement.fee ? {
        ...statement.fee,
        record: feeRecord,
        barobill: { month: statement.fee.writeDate.slice(0, 7), partnerKey: `${supplierName}#${recordKey}`.slice(0, 200) }
      } : null,
      history: statement.history.slice(-10).reverse()
    } : null,
    fee: feeInfo,
    mailTo
  };
}

/** 정산서마다 판매 수수료 세금계산서: 청구할 날(이미 월 판매 수수료로 청구한 달 · 다른 정산서로 청구한 날은 뺌)과 금액 */
async function statementFeePreview(context: AdjustContext, days: string[]) {
  const months = [...new Set(days.map((day) => day.slice(0, 7)))];
  const records = months.length > 0
    ? await settlementRecords([...months.map((month) => settlementRecordKey("fee", month)), ...months], context.supplierName)
    : new Map<string, SettlementRecord>();
  const billedMonths = months.filter((month) => {
    const state = feeState(records.get(`${context.supplierName}|${settlementRecordKey("fee", month)}`), records.get(`${context.supplierName}|${month}`));
    return Boolean(state && state.status !== "pending");
  });
  const otherBilled = new Set<string>();
  for (const row of context.statements.bySupplier.get(context.supplierName) ?? []) {
    if (row.recordKey === context.recordKey || !row.fee) continue;
    for (const day of row.fee.days) otherBilled.add(day);
  }
  const excludedDays = days.filter((day) => billedMonths.includes(day.slice(0, 7)) || otherBilled.has(day));
  const billDays = days.filter((day) => !excludedDays.includes(day));
  // 이 기록의 고친 금액은 판매 날짜가 남아 있으면 그대로(마지막 날)
  const entries = billDays.length > 0 ? await ownedEntries(context.supplierName, billDays) : [];
  const existing = await readSupplierAdjust(context.recordKey, context.supplierName).catch(() => null);
  const base = entries.filter((entry) => entry.adjustSource !== "manual");
  const withManual = existing && billDays.length > 0 && (existing.goodsDelta !== 0 || existing.shippingDelta !== 0)
    ? [...base, manualAdjustEntry({ date: billDays[billDays.length - 1], supplierName: context.supplierName, goods: existing.goodsDelta, shipping: existing.shippingDelta, recordKey: context.recordKey })]
    : base;
  const amounts = settlementAmounts(ledgerOfEntries(withManual), context.settings);
  return {
    rate: context.settings.commissionRate,
    goodsAmount: amounts.goodsAmount,
    commission: amounts.commission,
    days: billDays,
    excludedDays,
    billedMonths
  };
}

/** 정산서 창: DB센터 계산 · 발주오라 맞춤 · 고친 금액 · 발주오라 매입처관리대장 줄 · 판매 기간(from·to를 주면 그 기간 미리보기) */
export async function getSettlementAdjust(query: SettlementAdjustQuery) {
  return guarded(async () => buildAdjustView(await adjustContext(query), query));
}

const ADJUST_LIMIT = 10_000_000_000;

/** 고친 금액 저장(바꾼 금액만, 이유 필수). context = 지금 판매 기간(정산서 기간)으로 센 금액 */
async function writeAdjustFor(context: AdjustContext, input: { goodsAmount?: number | null; shippingFee?: number | null; reason?: string | null }, updatedBy: string | null) {
  const existing = await readSupplierAdjust(context.recordKey, context.supplierName);
  const goods = Math.round(Number(input.goodsAmount));
  const shipping = Math.round(Number(input.shippingFee));
  if (!Number.isFinite(goods) || !Number.isFinite(shipping) || Math.abs(goods) > ADJUST_LIMIT || Math.abs(shipping) > ADJUST_LIMIT) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "물품 대금·배송비를 숫자로 적어 주세요.", 400);
  }
  const reason = String(input.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  // 수정 전 금액 = 지금 정산서 금액 − 지금까지 고친 금액
  const baseGoods = context.amounts.goodsAmount - (existing?.goodsDelta ?? 0);
  const baseShipping = context.amounts.shippingFee - (existing?.shippingDelta ?? 0);
  const goodsDelta = goods - baseGoods;
  const shippingDelta = shipping - baseShipping;
  if (goodsDelta === (existing?.goodsDelta ?? 0) && shippingDelta === (existing?.shippingDelta ?? 0)) return false;
  if ((goodsDelta !== 0 || shippingDelta !== 0) && reason.length < 2) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "고친 이유를 적어 주세요(예: 발주오라 매입처관리대장 11월 2주 금액).", 400);
  }
  await writeSupplierAdjust(context.recordKey, context.supplierName, goodsDelta === 0 && shippingDelta === 0 ? null : {
    goodsDelta,
    shippingDelta,
    reason,
    base: { goods: baseGoods, shipping: baseShipping, payout: baseGoods + baseShipping },
    target: { goods, shipping },
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy ? updatedBy.slice(0, 120) : null
  }, existing);
  console.info(`[supplier-settlement] ${context.recordKey} adjust saved ${JSON.stringify({ goodsDelta, shippingDelta, status: context.status })}`);
  return true;
}

/** 정산서 수정 저장: 고친 뒤 금액(물품 대금·배송비)을 받아 바꾼 금액만 저장(reset = 되돌리기) */
export async function saveSettlementAdjust(input: SettlementAdjustSave, updatedBy: string | null) {
  return guarded(async () => {
    const context = await adjustContext(input);
    const existing = await readSupplierAdjust(context.recordKey, context.supplierName);
    if (input.reset) {
      await writeSupplierAdjust(context.recordKey, context.supplierName, null, existing);
      console.info(`[supplier-settlement] ${input.kind} ${context.own} adjust reset`);
    } else {
      await writeAdjustFor(context, input, updatedBy);
    }
    const fresh = await adjustContext({ ...input, from: null, to: null });
    await refreshStatementSnapshot(fresh);
    return buildAdjustView(fresh, { ...input, from: null, to: null });
  });
}

/** 발급한 정산서의 '발급 때 금액'을 지금 금액으로(정산서를 고쳐 저장했을 때) */
async function refreshStatementSnapshot(context: AdjustContext) {
  const statement = context.statements.statement(context.recordKey, context.supplierName);
  if (!statement) return;
  const view = await buildAdjustView(context, { kind: periodOfRecordKey(context.recordKey)?.kind ?? "weekly", period: context.own, supplierName: context.supplierName });
  await writeStatement(context.recordKey, context.supplierName, { ...storedStatementOf(statement), snapshot: snapshotOf(view) });
}

/** 정산서 모음의 줄(기록 열쇠·공급사 이름 포함) → 저장할 값 */
function storedStatementOf(row: SupplierStatementRow): SupplierStatement {
  return { from: row.from, to: row.to, payoutFrom: row.payoutFrom, payoutTo: row.payoutTo, issuedAt: row.issuedAt, issuedBy: row.issuedBy, version: row.version, note: row.note, snapshot: row.snapshot, mail: row.mail, fee: row.fee, history: row.history };
}

function snapshotOf(view: Awaited<ReturnType<typeof buildAdjustView>>): SupplierStatement["snapshot"] {
  return {
    goods: view.current.goods,
    shipping: view.current.shipping,
    payout: view.current.payout,
    commission: view.current.commission,
    baljuora: view.baljuora.purchase,
    doogo: view.doogo.goods + view.doogo.shipping,
    autoAdjust: view.autoAdjust,
    manual: view.manualGoods + view.manualShipping,
    days: view.range.days,
    extraDays: view.range.extraDays
  };
}

/**
 * 정산서 발급(다시 발급): from~to를 이 정산 기록의 판매 기간으로 정하고(날짜 주인 규칙), 금액을 고쳤으면 함께 저장, 발급 때 금액을 남김.
 */
export async function issueSupplierStatement(input: StatementIssueInput, issuedBy: string | null) {
  return guarded(async () => {
    const context = await adjustContext({ ...input, from: null, to: null });
    const range = { from: String(input.from ?? ""), to: String(input.to ?? "") };
    const today = seoulDateKey();
    if (context.status !== "pending") {
      throw new DatabaseError("DATABASE_QUERY_FAILED", `이미 ${PAYOUT_STATUS_LABELS[context.status]}한 정산이라 기간을 바꿀 수 없어요. 지급 완료를 되돌린 뒤 다시 발급해 주세요.`, 409);
    }
    const problem = rangeProblem(context, range, today);
    if (problem) throw new DatabaseError("DATABASE_QUERY_FAILED", problem, 400);
    const existing = context.statements.statement(context.recordKey, context.supplierName);
    if (existing?.fee && (existing.from !== range.from || existing.to !== range.to)) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "판매 수수료 세금계산서를 이미 만들어 기간을 바꿀 수 없어요. 세금계산서를 먼저 취소해 주세요.", 409);
    }
    const effects = await statementEffects(context, range);
    if (effects.blocked) throw new DatabaseError("DATABASE_QUERY_FAILED", effects.blocked, 409);
    const payoutOn = input.payoutOn ? String(input.payoutOn) : null;
    if (payoutOn && (!isCalendarDateKey(payoutOn) || payoutOn < range.from || payoutOn > addDays(range.to, 62))) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "지급일은 판매 기간 첫날부터 끝난 뒤 두 달 안에서 골라 주세요.", 400);
    }
    const payout = payoutOn ? { payoutFrom: payoutOn, payoutTo: payoutOn } : defaultStatementPayout(context.recordKey, range.to);
    const now = new Date().toISOString();
    const by = issuedBy ? issuedBy.slice(0, 120) : null;
    const note = String(input.note ?? existing?.note ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const draft: SupplierStatement = {
      from: range.from,
      to: range.to,
      payoutFrom: payout.payoutFrom,
      payoutTo: payout.payoutTo,
      issuedAt: now,
      issuedBy: by,
      version: (existing?.version ?? 0) + 1,
      note,
      snapshot: existing?.snapshot ?? { goods: 0, shipping: 0, payout: 0, commission: 0, baljuora: null, doogo: 0, autoAdjust: 0, manual: 0, days: 0, extraDays: [] },
      mail: existing?.mail ?? null,
      fee: existing?.fee ?? null,
      history: [...(existing?.history ?? []), { at: now, by, action: existing ? "reissue" as const : "issue" as const, from: range.from, to: range.to, payout: 0 }]
    };
    await writeStatement(context.recordKey, context.supplierName, draft);
    // 새 기간으로 센 금액에서 고친 금액(입력한 물품 대금·배송비)을 맞춤 — 금액·이유가 틀려 실패하면 정산서도 예전대로 되돌림
    let fresh = await adjustContext({ ...input, from: null, to: null });
    if (input.goodsAmount !== undefined && input.goodsAmount !== null && input.shippingFee !== undefined && input.shippingFee !== null) {
      try {
        if (await writeAdjustFor(fresh, input, issuedBy)) fresh = await adjustContext({ ...input, from: null, to: null });
      } catch (error) {
        await writeStatement(context.recordKey, context.supplierName, existing ? storedStatementOf(existing) : null);
        throw error;
      }
    }
    const view = await buildAdjustView(fresh, { ...input, from: null, to: null });
    const snapshot = snapshotOf(view);
    const history = draft.history.map((item, index) => (index === draft.history.length - 1 ? { ...item, payout: snapshot.payout } : item));
    await writeStatement(context.recordKey, context.supplierName, { ...draft, snapshot, history });
    console.info(`[supplier-statement] issue ${JSON.stringify({ record: context.recordKey, from: range.from, to: range.to, version: draft.version, payout: snapshot.payout, taken: effects.taken.length, given: effects.given.length })}`);
    return buildAdjustView(await adjustContext({ ...input, from: null, to: null }), { ...input, from: null, to: null });
  });
}

/** 정산서 발급 취소: 이 정산 기록을 정해진 기간으로 되돌림(날짜 주인 규칙도 원래대로) */
export async function cancelSupplierStatement(input: SettlementAdjustQuery, by: string | null) {
  return guarded(async () => {
    const context = await adjustContext({ ...input, from: null, to: null });
    const existing = context.statements.statement(context.recordKey, context.supplierName);
    if (!existing) throw new DatabaseError("DATABASE_QUERY_FAILED", "발급한 정산서가 없어요.", 404);
    if (context.status !== "pending") {
      throw new DatabaseError("DATABASE_QUERY_FAILED", `이미 ${PAYOUT_STATUS_LABELS[context.status]}한 정산이라 정산서를 취소할 수 없어요. 지급 완료를 되돌린 뒤 취소해 주세요.`, 409);
    }
    if (existing.fee) throw new DatabaseError("DATABASE_QUERY_FAILED", "판매 수수료 세금계산서를 이미 만들었어요. 세금계산서를 먼저 취소한 뒤 정산서를 취소해 주세요.", 409);
    const effects = await statementEffects(context, null);
    if (effects.blocked) throw new DatabaseError("DATABASE_QUERY_FAILED", effects.blocked, 409);
    await writeStatement(context.recordKey, context.supplierName, null);
    console.info(`[supplier-statement] cancel ${JSON.stringify({ record: context.recordKey, from: existing.from, to: existing.to, by: by ? "admin" : null })}`);
    return buildAdjustView(await adjustContext({ ...input, from: null, to: null }), { ...input, from: null, to: null });
  });
}

/** 다른 서비스(메일·세금계산서)가 정산서를 읽고 고칠 때: 정산서 창과 같은 계산 */
export async function statementContextFor(input: SettlementAdjustQuery) {
  const context = await adjustContext({ ...input, from: null, to: null });
  const view = await buildAdjustView(context, { ...input, from: null, to: null });
  const statement = context.statements.statement(context.recordKey, context.supplierName);
  return { context: { recordKey: context.recordKey, supplierName: context.supplierName, own: context.own, status: context.status, settings: context.settings }, view, statement };
}

/** 정산서 기록 고치기(메일 보낸 기록 · 판매 수수료 세금계산서) — 다른 서비스용 */
export async function patchSupplierStatement(recordKey: string, supplierName: string, patch: (statement: SupplierStatement) => SupplierStatement) {
  const current = await readStatement(recordKey, supplierName);
  if (!current) throw new DatabaseError("DATABASE_QUERY_FAILED", "발급한 정산서가 없어요. 먼저 정산서를 발급해 주세요.", 404);
  const next = patch(current);
  await writeStatement(recordKey, supplierName, next);
  return next;
}

/** 정산서 금액 기준(발주오라 매입처관리대장 맞춤 켜기·끄기)과 마지막으로 읽은 매입처관리대장 요약 */
export async function getSettlementLedgerState() {
  const [mode, ready] = await Promise.all([getSupplierLedgerMode(), supplierLedgerReady()]);
  const coverage = ready ? await readSupplierLedgerCoverage() : null;
  const suppliers = coverage ? Object.values(coverage.suppliers) : [];
  return {
    mode,
    ready,
    readAt: coverage?.at ?? null,
    from: coverage?.from ?? null,
    to: coverage?.to ?? null,
    complete: coverage?.complete ?? false,
    error: coverage?.error ?? null,
    listed: coverage?.listed ?? 0,
    suppliers: suppliers.length,
    matched: suppliers.filter((item) => item.complete && item.undated === 0).length,
    undated: suppliers.filter((item) => item.undated > 0).length,
    incomplete: suppliers.filter((item) => !item.complete).length
  };
}

export async function updateSettlementLedgerMode(mode: SupplierLedgerMode, updatedBy: string | null) {
  await setSupplierLedgerMode(mode, updatedBy);
  console.info(`[supplier-settlement] ledger mode ${mode}`);
  return getSettlementLedgerState();
}

// ── 물품 대금 세금계산서 확인(관리자, 2026-11-30) ─────────────────────────────────────────────
export type GoodsInvoiceInput = { supplierName: string; kind: SettlementRecordKind; period: string; status: "confirmed" | "waiting"; approvalNo?: string | null; issuedOn?: string | null };

/** 지급 완료한 기간의 세금계산서: 확인(발행 완료) 또는 되돌리기(발행 대기). 지급 대기 기간은 409. */
export async function updateGoodsInvoice(input: GoodsInvoiceInput, updatedBy: string | null): Promise<GoodsInvoiceView | null> {
  return guarded(async () => {
    if (input.kind === "fee") throw new DatabaseError("DATABASE_QUERY_FAILED", "판매 수수료 세금계산서는 '판매 수수료 청구' 탭에서 표시해요.", 400);
    if (!isSettlementPeriod(input.kind, input.period)) throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 기간을 확인해 주세요.", 400);
    const ownPeriod = periodForSupplier(input.kind, input.period, input.kind === "weekly" ? (await loadSettlementDirectory()).resolve(input.supplierName) : null);
    assertSettlementOpen(input.kind, ownPeriod);
    const approval = cleanApprovalNo(input.approvalNo);
    if (approval.error) throw new DatabaseError("DATABASE_QUERY_FAILED", approval.error, 400);
    if (input.issuedOn && !isDateKey(input.issuedOn)) throw new DatabaseError("DATABASE_QUERY_FAILED", "발행일을 YYYY-MM-DD 형식으로 적어 주세요.", 400);
    const key = settlementRecordKey(input.kind, ownPeriod);
    const [records, paidInfos, invoices] = await Promise.all([settlementRecords([key], input.supplierName), readPaidInfos([key]), readGoodsInvoices([key])]);
    const state = payoutState(records.get(`${input.supplierName}|${key}`), paidInfos.get(`${input.supplierName}|${key}`) ?? null);
    if (!state || state.status === "pending") throw new DatabaseError("DATABASE_QUERY_FAILED", "지급 완료로 기록한 뒤에 세금계산서를 확인할 수 있어요.", 409);
    const existing = invoices.get(`${input.supplierName}|${key}`) ?? null;
    if (input.status === "waiting") {
      await writeGoodsInvoice(key, input.supplierName, null);
      return goodsInvoiceView(state, null);
    }
    const now = new Date().toISOString();
    const info: GoodsInvoiceInfo = {
      status: "confirmed",
      approvalNo: approval.value ?? existing?.approvalNo ?? null,
      issuedOn: input.issuedOn || existing?.issuedOn || seoulDateKey(),
      reportedAt: existing?.reportedAt ?? null,
      reportedBy: existing?.reportedBy ?? null,
      confirmedAt: now,
      confirmedBy: updatedBy ? updatedBy.slice(0, 120) : null
    };
    await writeGoodsInvoice(key, input.supplierName, info);
    console.info(`[supplier-settlement] ${input.kind} ${input.period} goods invoice confirmed`);
    return goodsInvoiceView(state, info);
  });
}

// ── 오늘 지급할 것(관리자, 2026-11-30 관리자 요청 "매일·주·월 정산 업체가 섞여 있는데, 들어온 날짜 기준으로 오늘 처리할 지급 건수와
// 누르면 얼마를 지급하면 되는지") ────────────────────────────────────────────────────────────────
// 지급일이 됐는데(오늘 = 지급 기간 안) 아직 지급 대기인 것 + 지급일이 지났는데 대기인 것(밀린 지급). 매일 정산 최근 14일 ·
// 주 정산 최근 8주 · 월 정산 최근 2달까지 봅니다. 판매 줄 한 번 + 기록 한 번으로 셉니다.
export const DUE_LOOKBACK = { daily: 14, weeks: 8, months: 2 } as const;

export type DuePayoutItem = {
  kind: "weekly" | "monthly" | "daily";
  period: string;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  due: "today" | "overdue";
  supplierName: string;
  supplierId: string | null;
  type: SupplierSettlementSettings["type"];
  commissionRate: number;
  goodsAmount: number;
  shippingFee: number;
  payoutAmount: number;
  costAmount: number;
  /**
   * 이 건에서 함께 정리할 지난 차이(이 공급사에 지금까지 계산보다 더(+)·덜(−) 보낸 금액의 합 + 취소·반품만 있어 0원보다 작았던
   * 지급 대기 기간의 금액(공급사가 돌려줄 금액, +)). 같은 공급사 건이 여러 개면 가장 오래된 건에만 붙입니다(건마다 더하면 두 번 정리하게 됨).
   */
  carry: number;
  /** carry 중 취소·반품만 있던 기간 몫(0 이상 — 화면·메일에 '지난 정산 취소·반품'으로 따로 알려 줌) */
  carryMinus: number;
  /** 지난 차이까지 정리하면 보낼 금액 = 지급 합계 − 지난 차이(0원 아래면 0원) */
  suggested: number;
  account: { bankName: string; accountNumber: string; accountHolder: string } | null;
  /** 정산서 기간(2026-12-07): 기간 밖에서 넘어온 날(앞 정산서가 빠뜨린 날) — 없으면 빈 목록 */
  extraDays?: string[];
  /** 발급한 정산서(판매 기간을 직접 정한 것) */
  statement?: { from: string; to: string; version: number; issuedAt: string } | null;
};

export async function listDuePayouts(today = seoulDateKey()) {
  return guarded(async () => {
    const dailyFrom = addDays(today, -(DUE_LOOKBACK.daily - 1));
    const weeklyFrom = addDays(weekStartOf(today), -7 * DUE_LOOKBACK.weeks);
    const monthlyFrom = `${nextMonthKey(today.slice(0, 7), -DUE_LOOKBACK.months)}-01`;
    const from = [dailyFrom, weeklyFrom, monthlyFrom].sort()[0];
    // sync(2026-12-08): 공급사 정산 첫 화면 '오늘 지급'이 마지막 주문 동기화 시각을 보여 줌(매일 정산은 그날 들어온 주문이 동기화 뒤에 보임)
    const [dayRows, directory, accounts, statements, sync] = await Promise.all([ledgerBySupplierDay(from, today), loadSettlementDirectory(), readSupplierBankAccounts(), loadStatementIndex(), getSalesSyncState().catch(() => null)]);
    // 공급사 · 정산 기록별로 모음(정산서가 있는 공급사는 날짜 주인 규칙 — 정산서가 덮은 날 → 그 기록, 빠뜨린 날 → 다음 기록, 2026-12-07)
    type DueGroup = {
      supplierName: string;
      kind: DuePayoutItem["kind"];
      recordKey: string;
      regularStart: string;
      period: { start: string; end: string; payoutStart: string; payoutEnd: string };
      extraDays: string[];
      statement: SupplierStatementRow | null;
      rows: LedgerRow[];
    };
    const groups = new Map<string, DueGroup>();
    const spanCache = new Map<string, RecordSpan | null>();
    for (const row of dayRows) {
      if (row.supplierName === "(공급사 미지정)") continue;
      const settings = directory.resolve(row.supplierName);
      const ownership = statements.ownership(row.supplierName, settings);
      const recordKey = ownership ? ownership.ownerOf(row.date) : regularRecordKeyOf(row.date, settings);
      const regular = periodOfRecordKey(recordKey);
      if (!regular) continue;
      const spanKey = `${row.supplierName}|${recordKey}`;
      if (ownership && !spanCache.has(spanKey)) spanCache.set(spanKey, recordSpanOf(statements, settings, row.supplierName, recordKey));
      const span = ownership ? spanCache.get(spanKey) ?? null : null;
      const period = span
        ? { start: span.start, end: span.end, payoutStart: span.payoutFrom, payoutEnd: span.payoutTo }
        : { start: regular.start, end: regular.end, payoutStart: regular.payoutStart, payoutEnd: regular.payoutEnd };
      if (period.payoutStart > today) continue; // 아직 지급일 전(이번 주·이번 달 판매분)
      if (regular.kind === "daily" && regular.start < dailyFrom) continue;
      if (regular.kind === "weekly" && regular.start < weeklyFrom) continue;
      if (regular.kind === "monthly" && regular.start < monthlyFrom) continue;
      const entry = groups.get(spanKey) ?? { supplierName: row.supplierName, kind: regular.kind, recordKey, regularStart: regular.start, period, extraDays: span?.extraDays ?? [], statement: span?.statement ?? null, rows: [] };
      entry.rows.push(row);
      groups.set(spanKey, entry);
    }
    const candidates = [...groups.values()].map((entry) => {
      const settings = directory.resolve(entry.supplierName);
      const ledger = sumLedgers(entry.rows);
      return { ...entry, settings, ledger, amounts: settlementAmounts(ledger, settings) };
    }).filter((entry) => entry.amounts.payoutAmount > 0);
    if (candidates.length === 0) return { today, items: [] as DuePayoutItem[], totals: { today: { count: 0, amount: 0, suggested: 0 }, overdue: { count: 0, amount: 0, suggested: 0 } }, sync };
    // 주 정산 기간을 바꾸기 전(다른 시작 요일) 반 넘게 겹치는 기간에 지급 완료한 기록이 있으면 다시 지급할 것으로 띄우지 않습니다(두 번 보내지 않게).
    const otherWeekKeys = (entry: (typeof candidates)[number]) => (entry.kind === "weekly" && !entry.statement ? overlappingWeekKeys(entry.regularStart) : []);
    const [records, paidInfos, minusBySupplier] = await Promise.all([
      settlementRecords([...new Set(candidates.flatMap((entry) => [entry.recordKey, ...otherWeekKeys(entry)]))]),
      readPaidInfos(),
      // 취소·반품만 있어 0원보다 작은 지급 대기 기간(공급사가 돌려줄 금액) — 다음 지급에서 뺌
      pendingMinusBySupplier(dayRows, directory, { today, statements })
    ]);
    // 공급사마다 지금까지 쌓인 차이(정산 시작일 뒤 입금 기록) — 그 공급사의 가장 오래된 지급 건에서 한 번만 정리합니다.
    const carryBySupplier = new Map<string, number>(minusBySupplier);
    for (const info of paidInfos.values()) {
      if (!info.periodStart || info.periodStart < settlementStartDate()) continue;
      carryBySupplier.set(info.supplierName, (carryBySupplier.get(info.supplierName) ?? 0) + info.amount - info.payoutAmount);
    }
    const pending = candidates
      .filter((entry) => {
        const record = records.get(`${entry.supplierName}|${entry.recordKey}`);
        if (record) return record.status === "pending";
        return !otherWeekKeys(entry).some((otherKey) => {
          const other = records.get(`${entry.supplierName}|${otherKey}`);
          return Boolean(other && other.status !== "pending");
        });
      })
      .sort((first, second) => first.regularStart.localeCompare(second.regularStart));
    const carryTaken = new Set<string>();
    const items: DuePayoutItem[] = pending
      .map((entry) => {
        const first = !carryTaken.has(entry.supplierName);
        const carry = first ? carryBySupplier.get(entry.supplierName) ?? 0 : 0;
        const carryMinus = first ? minusBySupplier.get(entry.supplierName) ?? 0 : 0;
        carryTaken.add(entry.supplierName);
        const account = entry.settings.supplierId ? accounts.get(entry.settings.supplierId) ?? null : null;
        return {
          kind: entry.kind,
          period: periodOfRecordKey(entry.recordKey)?.period ?? entry.regularStart,
          // 정산 시작일이 든 기간은 그날부터(11월 1일이 든 주 10.26~11.1 → 11.1)
          start: entry.period.start < settlementStartDate() ? settlementStartDate() : entry.period.start,
          end: entry.period.end,
          payoutFrom: entry.period.payoutStart,
          payoutTo: entry.period.payoutEnd,
          // 정산서 기간(2026-12-07): 기간 밖에서 넘어온 날 · 발급한 정산서
          extraDays: entry.extraDays,
          statement: entry.statement ? { from: entry.statement.from, to: entry.statement.to, version: entry.statement.version, issuedAt: entry.statement.issuedAt } : null,
          due: entry.period.payoutEnd < today ? "overdue" as const : "today" as const,
          supplierName: entry.supplierName,
          supplierId: entry.settings.supplierId,
          type: entry.settings.type,
          commissionRate: entry.settings.commissionRate,
          goodsAmount: entry.amounts.goodsAmount,
          shippingFee: entry.amounts.shippingFee,
          payoutAmount: entry.amounts.payoutAmount,
          costAmount: entry.ledger.costAmount,
          carry,
          carryMinus,
          suggested: Math.max(0, entry.amounts.payoutAmount - carry),
          account: account ? { bankName: account.bankName, accountNumber: account.accountNumber, accountHolder: account.accountHolder } : null
        };
      })
      // 오늘 지급할 것 먼저, 그다음 밀린 것(오래된 것 먼저), 같은 날은 금액 큰 순
      .sort((first, second) => (first.due === second.due ? 0 : first.due === "today" ? -1 : 1) || first.payoutTo.localeCompare(second.payoutTo) || second.payoutAmount - first.payoutAmount || first.supplierName.localeCompare(second.supplierName, "ko"));
    const sum = (due: DuePayoutItem["due"]) => items.filter((item) => item.due === due)
      .reduce((total, item) => ({ count: total.count + 1, amount: total.amount + item.payoutAmount, suggested: total.suggested + item.suggested }), { count: 0, amount: 0, suggested: 0 });
    return { today, items, totals: { today: sum("today"), overdue: sum("overdue") }, sync };
  });
}

const PAYOUT_STATUSES: Record<SettlementRecordKind, SupplierSettlementStatus[]> = {
  weekly: ["pending", "paid"],
  daily: ["pending", "paid"],
  // 예전 월 정산 기록의 "정산 완료"(지급 + 수수료 확인)도 그대로 받습니다.
  monthly: ["pending", "paid", "done"],
  // 판매 수수료: 청구 전 → 청구함(입금 대기) → 입금 확인(정산 완료)
  fee: ["pending", "paid", "done"]
};

type SettlementContext = { ledgers: Map<string, LedgerRow>; directory: SettlementDirectory };

async function settlementContext(kind: SettlementRecordKind, period: string): Promise<SettlementContext> {
  const window = settlementWindow(kind, period);
  const [ledgers, directory, statements] = await Promise.all([ledgerBySupplier(window.start, window.end), loadSettlementDirectory(), loadStatementIndex()]);
  // 정산서 기간(2026-12-07): 정산서가 있는 공급사는 이 기록에 들어가는 날짜로 · 수수료는 정산서마다 청구한 날을 빼고 기록
  if (statements.rows.length > 0) {
    const key = settlementRecordKey(kind, period);
    await Promise.all([...statements.bySupplier.keys()].map(async (name) => {
      const override = await ledgerOverrideFor(kind, key, window, name, directory.resolve(name), statements);
      if (override) ledgers.set(name, override.ledger);
    }));
  }
  return { ledgers, directory };
}

/** 정산 기록 하나를 쓰고(있으면 고치고) 저장된 값을 돌려줍니다. 바꾼 때의 금액을 함께 적어 두어 그 뒤 반품 등으로 금액이 바뀌면 화면이 알려 줍니다. */
async function writeSettlementRecord(
  context: SettlementContext,
  supplierName: string,
  key: string,
  status: SupplierSettlementStatus,
  memo: string | null | undefined,
  updatedBy: string | null
) {
  const db = getDb();
  const existing = (await db.select().from(supplierSettlements).where(and(eq(supplierSettlements.supplierName, supplierName), eq(supplierSettlements.month, key))).limit(1))[0];
  const settings = context.directory.resolve(supplierName);
  const amounts = settlementAmounts(context.ledgers.get(supplierName) ?? emptyLedgerRow(), settings);
  const now = nowIso();
  const values = {
    status,
    saleAmount: amounts.goodsAmount,
    commissionRate: settings.type === "commission" ? settings.commissionRate : 0,
    commission: amounts.commission,
    payoutAmount: amounts.payoutAmount,
    // 지급(수수료는 청구) 시각은 처음 바꾼 때를 남기고, 대기로 되돌리면 지웁니다.
    paidAt: status === "pending" ? null : existing?.paidAt ?? now,
    doneAt: status === "done" ? existing?.doneAt ?? now : null,
    memo: memo === undefined ? existing?.memo ?? null : cleanText(memo, 500),
    updatedBy: updatedBy ? updatedBy.slice(0, 120) : null,
    updatedAt: now
  };
  if (existing) await db.update(supplierSettlements).set(values).where(eq(supplierSettlements.id, existing.id));
  else await db.insert(supplierSettlements).values({ id: randomUUID(), supplierName, month: key, createdAt: now, ...values });
  const saved = await db.select().from(supplierSettlements).where(and(eq(supplierSettlements.supplierName, supplierName), eq(supplierSettlements.month, key))).limit(1);
  return saved[0];
}

type PaidInput = { paidAmount?: number | null; paidOn?: string | null };

/**
 * 지급 탭(주·월·매일 정산)의 실제로 보낸 금액·입금일(2026-11-30). 지급 대기로 되돌리면 지우고, 금액·입금일을 주지 않으면(메모만 저장 등)
 * 그대로 둡니다. "그때 계산한 지급 합계"는 처음 적을 때 값을 남겨 차이(+ 더 보냄 · − 덜 보냄)를 셉니다.
 */
async function savePaidFor(kind: SettlementRecordKind, period: string, key: string, supplierName: string, saved: typeof supplierSettlements.$inferSelect | undefined, input: PaidInput, updatedBy: string | null) {
  const existing = (await readPaidInfos([key])).get(`${supplierName}|${key}`) ?? null;
  if (!saved || saved.status === "pending") {
    if (existing) await writePaidInfo(key, supplierName, null);
    // 지급 대기로 되돌리면 그 기간 물품 대금 세금계산서 상태(발행 알림·확인)도 지웁니다 — 다시 지급하면 '발행 대기'부터.
    await writeGoodsInvoice(key, supplierName, null);
    return null;
  }
  const amount = typeof input.paidAmount === "number" && Number.isFinite(input.paidAmount) ? Math.round(input.paidAmount) : null;
  const paidOn = typeof input.paidOn === "string" && input.paidOn ? input.paidOn : null;
  if (amount === null && paidOn === null) return existing;
  const info = {
    amount: amount ?? existing?.amount ?? saved.payoutAmount,
    paidOn: paidOn ?? (existing?.paidOn || seoulDateKey()),
    payoutAmount: existing?.payoutAmount ?? saved.payoutAmount,
    periodStart: settlementWindow(kind, period).start,
    by: updatedBy ? updatedBy.slice(0, 120) : null,
    at: nowIso()
  };
  await writePaidInfo(key, supplierName, info);
  console.info(`[supplier-settlement] ${kind} ${period} paid recorded diff=${info.amount - info.payoutAmount}`);
  return info;
}

export async function updateSupplierSettlement(
  input: { supplierName: string; kind?: string | null; period?: string | null; month?: string | null; status: SupplierSettlementStatus; memo?: string | null } & PaidInput,
  updatedBy: string | null
) {
  return guarded(async () => {
    const supplierName = cleanText(input.supplierName, 120);
    const kind = settlementKind(input.kind);
    const rawPeriod = input.period ?? input.month ?? "";
    if (!supplierName || !isSettlementPeriod(kind, rawPeriod)) throw new DatabaseError("DATABASE_QUERY_FAILED", "공급사와 정산 기간을 확인해 주세요.", 400);
    // 주 정산은 그 공급사의 주(월~일 · 화~월 · … · 일~토) 기간으로 맞춥니다(화면이 주 묶음 월요일을 보내도 화~월 공급사는 화요일 기간).
    // 월요일도 그 공급사 시작 요일도 아닌 날짜(예: 월~일 공급사에게 화요일)는 주 정산 기간을 바꾸기 전에 남긴 그 기간 기록이 있을 때만 그 기록을 고칩니다
    // (거래명세서·세금계산서와 같은 규칙 — 없으면 400, 다른 기간으로 몰래 바꾸지 않음).
    let period = rawPeriod;
    if (kind === "weekly") {
      const own = weekStartOfValue((await loadSettlementDirectory()).resolve(supplierName).weekStart);
      const rawStart = weekStartOfPeriod(rawPeriod);
      const legacy = rawStart !== "mon" && rawStart !== own;
      if (legacy && !(await settlementRecords([settlementRecordKey(kind, rawPeriod)], supplierName)).has(`${supplierName}|${settlementRecordKey(kind, rawPeriod)}`)) {
        throw new DatabaseError("DATABASE_QUERY_FAILED", `이 공급사의 주 정산 기간은 ${weekStartLabelIs(own)}. 정산 화면에서 다시 골라 주세요.`, 400);
      }
      if (!legacy) period = weeklyPeriodFor(rawPeriod, own);
    }
    assertSettlementOpen(kind, period);
    if (!PAYOUT_STATUSES[kind].includes(input.status)) throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 상태가 올바르지 않습니다.", 400);
    if (input.paidOn && !isDateKey(input.paidOn)) throw new DatabaseError("DATABASE_QUERY_FAILED", "입금일을 YYYY-MM-DD 형식으로 적어 주세요.", 400);
    if (typeof input.paidAmount === "number" && (!Number.isFinite(input.paidAmount) || input.paidAmount < 0)) throw new DatabaseError("DATABASE_QUERY_FAILED", "입금한 금액을 확인해 주세요.", 400);
    const context = await settlementContext(kind, period);
    const key = settlementRecordKey(kind, period);
    const saved = await writeSettlementRecord(context, supplierName, key, input.status, input.memo, updatedBy);
    if (kind === "fee") return recordState(saved);
    return payoutState(saved, await savePaidFor(kind, period, key, supplierName, saved, input, updatedBy));
  });
}

/** 여러 공급사의 상태를 한 번에(판매 수수료 "한 번에 청구하기"·"입금 확인" 등). 판매 금액은 한 번만 계산합니다. */
export async function updateSupplierSettlementsBulk(
  input: { kind?: string | null; period: string; status: SupplierSettlementStatus; supplierNames: string[] },
  updatedBy: string | null
) {
  return guarded(async () => {
    const kind = settlementKind(input.kind);
    const period = input.period;
    if (!isSettlementPeriod(kind, period)) throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 기간을 확인해 주세요.", 400);
    assertSettlementOpen(kind, period);
    if (!PAYOUT_STATUSES[kind].includes(input.status)) throw new DatabaseError("DATABASE_QUERY_FAILED", "정산 상태가 올바르지 않습니다.", 400);
    const names = [...new Set(input.supplierNames.map((name) => cleanText(name, 120)).filter((name): name is string => Boolean(name)))].slice(0, 300);
    if (names.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "바꿀 공급사를 골라 주세요.", 400);
    // 주 정산: 공급사마다 자기 주(월~일 · 화~월 · … · 일~토) 기간 — 기간마다 장부를 한 번만 계산합니다.
    const directory = kind === "weekly" ? await loadSettlementDirectory() : null;
    const contexts = new Map<string, SettlementContext>();
    const states = [];
    for (const name of names) {
      const ownPeriod = periodForSupplier(kind, period, directory?.resolve(name));
      if (!contexts.has(ownPeriod)) contexts.set(ownPeriod, await settlementContext(kind, ownPeriod));
      const context = contexts.get(ownPeriod) as SettlementContext;
      const key = settlementRecordKey(kind, ownPeriod);
      const saved = await writeSettlementRecord(context, name, key, input.status, undefined, updatedBy);
      // 지급 대기로 되돌리면 그 기간 입금 기록도 지웁니다(지급 완료로 바꿀 때는 계산한 지급 합계를 보낸 것으로 봄).
      if (kind !== "fee" && input.status === "pending") {
        await writePaidInfo(key, name, null);
        await writeGoodsInvoice(key, name, null);
      }
      states.push(recordState(saved));
    }
    console.info(`[supplier-settlement] ${kind} ${period} → ${input.status} ×${states.length}`);
    return { updated: states.length, states };
  });
}

// ─── 판매 수수료 세금계산서(두고푸드 → 공급사, 2026-11-25 관리자 요청) ─────────────────────────────
// 판매수수료 방식 공급사의 한 달 판매 대금(배송비 제외) × 수수료율을 품목 "판매대행·마케팅대행 수수료"로 홈택스 일괄발급 양식
// (전자세금계산서-일반 59칸, 과세)에 넣습니다. 작성일자 = 그 달 말일(월 합계), 입금 확인한 공급사는 영수(01)·아니면 청구(02).
// 공급자 = 두고푸드(세금계산서 신고 화면의 공급자 정보), 공급받는자 = 공급사 관리의 매입처명·사업자등록번호·대표자·주소·이메일.
// 홈택스에 올려 발행한 뒤 "발행 완료로 표시"하면 "inv:YYYY-MM" 기록(status done)이 남고 공급사 센터에도 보입니다.
export function commissionInvoiceFor(month: string, row: { supplierName: string; commission: number; commissionRate: number; netAmount: number }, profile: SupplierTaxProfile, vatIncluded: boolean): HometaxInvoice {
  const { supply, tax } = commissionInvoiceAmounts(row.commission, vatIncluded);
  const day = String(lastDayOfMonth(month)).padStart(2, "0");
  const monthNumber = Number(month.slice(5));
  return {
    kind: "taxable",
    buyerKey: row.supplierName,
    buyer: { key: row.supplierName, name: row.supplierName, businessNumber: profile.businessNumber, companyName: profile.name, ceoName: profile.representative, address: profile.address, businessType: "", businessItem: "", email: profile.email },
    writeDate: `${month.replace("-", "")}${day}`,
    items: [{
      day,
      name: truncateHometax(`${COMMISSION_INVOICE_ITEM}(${monthNumber}월분)`, 100),
      spec: `${row.commissionRate}%`,
      quantity: null,
      unitPrice: null,
      supply,
      tax,
      note: truncateHometax(`${monthNumber}월 판매 대금 ${Math.round(row.netAmount).toLocaleString("ko-KR")}원(배송비 제외) × ${row.commissionRate}%`, 100)
    }],
    supplyTotal: supply,
    taxTotal: tax,
    grossTotal: supply + tax,
    productCount: 1,
    shippingTotal: 0
  };
}

export async function buildFeeInvoiceFile(month: string, supplierNames: string[] | null) {
  return guarded(async () => {
    if (!isMonthKey(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "세금계산서를 낼 달을 YYYY-MM 형식으로 골라 주세요.", 400);
    const [hometax, profiles, list] = await Promise.all([getHometaxSettings(), supplierTaxProfiles(), listSupplierSettlements({ kind: "fee", period: month })]);
    const problems = hometaxSupplierProblems(hometax.supplier);
    if (problems.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `공급자(두고푸드) 정보를 먼저 채워 주세요(세금계산서 신고 화면): ${problems.join(", ")}`, 400);
    const wanted = supplierNames && supplierNames.length > 0 ? new Set(supplierNames.map((name) => name.trim())) : null;
    // 고르지 않으면: 입금 확인했고 아직 세금계산서를 내지 않은 공급사
    const candidates = list.rows.filter((row) => row.commission > 0 && (wanted ? wanted.has(row.supplierName) : row.status === "done" && !row.invoice?.issued));
    const ready = candidates.filter((row) => row.taxProblems.length === 0).slice(0, HOMETAX_MAX_ROWS);
    if (ready.length === 0) {
      const reasons = candidates.map((row) => `${row.supplierName}: ${row.taxProblems.join(", ")}`).slice(0, 5);
      throw new DatabaseError("DATABASE_QUERY_FAILED", candidates.length === 0 ? `${month} 판매분에 세금계산서를 낼 공급사가 없습니다(입금 확인한 공급사 중 발행 전).` : `공급사 세금계산서 정보를 먼저 채워 주세요(공급사 관리) — ${reasons.join(" / ")}`, 404);
    }
    // taxProblems가 비었다 = 공급사 관리에 등록돼 있고 사업자등록번호·대표자가 있음
    const prepared = ready.flatMap((row) => {
      const profile = row.supplierId ? profiles.get(row.supplierId) : undefined;
      return profile ? [{ row, profile }] : [];
    });
    const rows = prepared.map(({ row, profile }) => hometaxRowCells("taxable", commissionInvoiceFor(month, row, profile, hometax.commissionVatIncluded), hometax.supplier, row.status === "done" ? "01" : "02"));
    const bytes = await hometaxWorkbook("taxable", rows);
    return { bytes, filename: `홈택스_판매수수료_세금계산서_${month}.xlsx`, suppliers: prepared.map(({ row }) => row.supplierName) };
  });
}

/** 홈택스에서 발행한 뒤 "발행 완료로 표시"(issued false면 되돌리기) */
export async function markFeeInvoices(input: { month: string; supplierNames: string[]; issued: boolean }, updatedBy: string | null) {
  return guarded(async () => {
    if (!isMonthKey(input.month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "달을 YYYY-MM 형식으로 골라 주세요.", 400);
    assertSettlementOpen("fee", input.month);
    const names = [...new Set(input.supplierNames.map((name) => cleanText(name, 120)).filter((name): name is string => Boolean(name)))].slice(0, 300);
    if (names.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "세금계산서를 표시할 공급사를 골라 주세요.", 400);
    const context = await settlementContext("fee", input.month);
    const states = [];
    for (const name of names) states.push(invoiceState(await writeSettlementRecord(context, name, feeInvoiceKey(input.month), input.issued ? "done" : "pending", undefined, updatedBy)));
    console.info(`[supplier-settlement] fee invoice ${input.month} ${input.issued ? "issued" : "reverted"} ×${states.length}`);
    return { updated: states.length, states };
  });
}

// ─── 두고푸드 수익 나눠 보기(2026-11-25 관리자 요청) ─────────────────────────────────────
// 판매 금액을 정산 방식별로 나눠 두고푸드 몫을 바로 계산합니다: 판매수수료 공급사 = 판매 금액 × 수수료율(예상 수수료),
// 일반 도매 공급사 = 판매 금액 − 원가(마진), 배송비 = 매출처가 낸 배송비 − 공급사에 줄 매입 배송비(100% 지급).
export type ProfitBreakdown = {
  commission: { amount: number; fee: number; suppliers: number; minRate: number | null; maxRate: number | null };
  wholesale: { amount: number; cost: number; margin: number; suppliers: number; costMissing: number };
  shipping: { received: number; paid: number; margin: number };
  unassigned: { amount: number; suppliers: number };
  profit: number;
};

export function profitBreakdown(ledgers: Map<string, LedgerRow>, directory: SettlementDirectory): ProfitBreakdown {
  const result: ProfitBreakdown = {
    commission: { amount: 0, fee: 0, suppliers: 0, minRate: null, maxRate: null },
    wholesale: { amount: 0, cost: 0, margin: 0, suppliers: 0, costMissing: 0 },
    shipping: { received: 0, paid: 0, margin: 0 },
    unassigned: { amount: 0, suppliers: 0 },
    profit: 0
  };
  for (const [name, ledger] of ledgers) {
    if (!ledgerHasActivity(ledger) && ledger.shippingReceived === 0) continue;
    const settings = directory.resolve(name);
    const amounts = settlementAmounts(ledger, settings);
    if (!settings.registered) {
      result.unassigned.amount += ledger.netAmount;
      result.unassigned.suppliers += 1;
    }
    if (settings.type === "wholesale") {
      result.wholesale.amount += ledger.netAmount;
      result.wholesale.cost += ledger.costAmount;
      result.wholesale.margin += amounts.doogoProfit;
      result.wholesale.costMissing += ledger.costMissing;
      result.wholesale.suppliers += 1;
    } else {
      result.commission.amount += ledger.netAmount;
      result.commission.fee += amounts.commission;
      result.commission.suppliers += 1;
      result.commission.minRate = result.commission.minRate === null ? settings.commissionRate : Math.min(result.commission.minRate, settings.commissionRate);
      result.commission.maxRate = result.commission.maxRate === null ? settings.commissionRate : Math.max(result.commission.maxRate, settings.commissionRate);
    }
    result.shipping.received += ledger.shippingReceived;
    result.shipping.paid += ledger.shippingFee;
  }
  result.shipping.margin = result.shipping.received - result.shipping.paid;
  result.profit = result.commission.fee + result.wholesale.margin + result.shipping.margin;
  return result;
}
