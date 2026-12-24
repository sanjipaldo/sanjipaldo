// 세금계산서 메뉴(2026-12-05 관리자 요청 "세금계산서 발행을 원클릭으로 — 매월 초 매출처(면세·과세)와 판매 수수료를 받는 매입처 세금계산서를 한 번에,
// 위에 매출처·매입처, 버튼을 누르면 발행, 기록, 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에 — 정산 메뉴 밑에").
//
// 그 달 거래처마다 세금계산서를 정해 기록(migration 044 tax_invoice_records)합니다.
//  · 매출처(셀러): 발주오라 판매 줄로 매출처별 합계 — 과세 상품 = 세금계산서(과세), 면세 상품 = 계산서(면세)
//    (2026-12-10: 🛒 해외직구·✈️ 해외 건강식품 상품은 과세 여부와 상관없이 계산서(면세) — services/overseas-products.ts, 12월 판매부터)
//  · 매입처(공급사): 판매수수료 방식 공급사의 한 달 판매 수수료 = 판매 수수료 세금계산서(과세) — 입금 확인 = 영수(01), 아직 = 청구(02)
//    + 정산서마다 만든 판매 수수료 세금계산서(거래처 열쇠 "<공급사>#<정산 기록 열쇠>")
// 발행은 바로빌(services/barobill-issue.ts — 2026-12-10 관리자 요청 "클로브 기능은 전부 삭제, 바로빌 하나만")로 하고,
// 바로빌이 막힐 때만 쓰는 홈택스 일괄발급 엑셀(issueTaxInvoiceMonth)이 남아 있습니다.
// 044 표가 없으면(운영 배포 전 미리보기 — 운영 DB를 같이 씀) 보기만 되고 발행·기록은 "운영 배포 후" 안내.
//
// 기간 발행(2026-12-10 관리자 요청 "12월 1일~11일까지 발행해 주면, 12일 결제건부터 이어서 쉽게 발행할 수 있게" · "이번 달도 동기화할 때마다 보이게"):
//  · 매출처는 한 달 안에서 기간을 나눠 낼 수 있어요(부가가치세법: 1역월 안에서 정한 기간의 합계, 작성일자 = 기간 끝날).
//  · 기록 열쇠 = "<거래처>#p:시작~끝"(그 달 전체 한 장은 예전처럼 거래처 열쇠 그대로 — @repo/shared/tax-invoice-records taxPeriodPartnerKey).
//  · 발행 완료한 기간은 덮은 날짜 — 다음 발행은 그 달에서 아직 덮지 않은 첫날부터 고른 끝날(지난달 = 말일, 이번 달 = 오늘)까지.
//  · 이번 달(진행 중)은 오늘까지의 판매로 보여 주고, 동기화로 판매가 들어올 때마다 다시 계산합니다.
//  · 같은 거래처·종류의 발행 전 기록은 한 장만 두고(새 기간으로 고쳐 씀), 바로빌 관리번호는 기록 id로 정해 같은 기록을 두 번 내지 않습니다.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, like, lte, ne, or, sql, type SQL } from "drizzle-orm";
import {
  buildHometaxInvoices,
  HOMETAX_MAX_ROWS,
  hometaxBuyerProblems,
  hometaxRowCells,
  hometaxSupplierProblems,
  lastDayOfMonth,
  truncateHometax,
  type HometaxBuyer,
  type HometaxInvoice,
  type HometaxSupplier
} from "@repo/shared/baljuora-sales";
import type { BarobillCsEvent } from "@repo/shared/barobill";
import { orderNumberOf } from "@repo/shared/supplier-invoice";
import { COMMISSION_INVOICE_ITEM, commissionInvoiceAmounts, seoulDateKey } from "@repo/shared/supplier-portal";
import {
  emptyTaxInvoiceTotals,
  isTaxApprovalNumber,
  isTaxDate,
  isTaxInvoiceMonth,
  monthsBetween,
  shiftTaxDate,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_KINDS,
  TAX_INVOICE_SIDES,
  TAX_INVOICE_STATUSES,
  taxBaseKey,
  taxInvoiceMethodOf,
  taxInvoiceMonthLabel,
  taxInvoiceTargetKey,
  taxMonthBounds,
  taxPeriodPartnerKey,
  taxRangeText,
  taxRecordRange,
  type TaxInvoiceDetailDay,
  type TaxInvoiceDetailInvoice,
  type TaxInvoiceDetailView,
  type TaxInvoiceKind,
  type TaxInvoiceMethod,
  type TaxInvoiceMonthTotals,
  type TaxInvoiceParty,
  type TaxInvoicePeriodView,
  type TaxInvoiceRecordView,
  type TaxInvoiceSide,
  type TaxInvoiceStatus,
  type TaxInvoiceTarget,
  type TaxRefundHold
} from "@repo/shared/tax-invoice-records";
import { DatabaseError, getDb } from "../_core/db";
import { taxInvoiceRecords, type TaxInvoiceRecordRow } from "../db/schema";
import { commissionInvoiceFor, getHometaxSettings, hometaxInvoicesFor, hometaxWorkbook, listSupplierSettlements, markFeeInvoices, patchSupplierStatement, statementContextFor } from "./baljuora-sales";
import { loadLedgerEntries, supplierTaxProfiles } from "./supplier-settlement";

const NOT_READY = "세금계산서 발행 기록은 운영 배포 뒤에 쓸 수 있어요(새 표 migration 044). 지금은 금액만 볼 수 있어요.";
let readyCache: boolean | null = null;

function errorTexts(error: unknown) {
  return [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
}

function isMissingTable(error: unknown) {
  return errorTexts(error).some((text) => /no such table/i.test(text) && text.includes("tax_invoice_records"));
}

/** 044 표가 이 DB에 있으면 true(같은 서버 안에서는 기억) */
export async function taxInvoiceRecordsReady(): Promise<boolean> {
  if (readyCache !== null) return readyCache;
  try {
    await getDb().select({ id: taxInvoiceRecords.id }).from(taxInvoiceRecords).limit(1);
    readyCache = true;
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    readyCache = false;
    console.warn("[tax-invoice] migration 044 표가 아직 없어 발행 기록을 남기지 않아요(운영 배포 뒤 자동으로 쓸 수 있음)");
  }
  return readyCache;
}

/** 테스트용(표를 지운 DB로 바꿀 때) */
export function resetTaxInvoiceRecordsForTest() {
  readyCache = null;
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    if (isMissingTable(error)) {
      readyCache = false;
      throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    }
    throw error;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function assertMonth(month: unknown): asserts month is string {
  if (!isTaxInvoiceMonth(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "달을 YYYY-MM 형식으로 골라 주세요.", 400);
}

function assertSide(side: unknown): asserts side is TaxInvoiceSide {
  if (!TAX_INVOICE_SIDES.includes(side as TaxInvoiceSide)) throw new DatabaseError("DATABASE_QUERY_FAILED", "매출처·매입처 중 하나를 골라 주세요.", 400);
}

function view(row: TaxInvoiceRecordRow): TaxInvoiceRecordView {
  const range = row.side === "sales" ? taxRecordRange(row.partnerKey, row.month) : null;
  return {
    id: row.id,
    batchId: row.batchId,
    side: row.side as TaxInvoiceSide,
    kind: row.kind as TaxInvoiceKind,
    month: row.month,
    partnerKey: row.partnerKey,
    partnerName: row.partnerName,
    businessNumber: row.businessNumber,
    ceoName: row.ceoName,
    email: row.email,
    writeDate: row.writeDate,
    receiptType: row.receiptType === "01" || row.receiptType === "02" ? row.receiptType : null,
    supplyAmount: Number(row.supplyAmount) || 0,
    taxAmount: Number(row.taxAmount) || 0,
    totalAmount: Number(row.totalAmount) || 0,
    itemSummary: row.itemSummary,
    status: (TAX_INVOICE_STATUSES.includes(row.status as TaxInvoiceStatus) ? row.status : "prepared") as TaxInvoiceStatus,
    method: row.method,
    fileName: row.fileName,
    issuedAt: row.issuedAt,
    approvalNumber: row.approvalNumber ?? null,
    period: range?.period ? { from: range.from, to: range.to } : null,
    note: row.note ?? null,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy
  };
}

function itemSummaryOf(invoice: HometaxInvoice) {
  const names = invoice.items.map((item) => item.name).filter(Boolean);
  if (names.length === 0) return null;
  return names.length > 2 ? `${names.slice(0, 2).join(", ")} 외 ${names.length - 2}줄` : names.join(", ");
}

function payloadOf(row: TaxInvoiceRecordRow): HometaxInvoice | null {
  try {
    const invoice = JSON.parse(row.payload ?? "null") as HometaxInvoice | null;
    return invoice && Array.isArray(invoice.items) && invoice.buyer ? invoice : null;
  } catch {
    return null;
  }
}

// ─── 발행할 것(거래처 · 종류마다) ──────────────────────────────────────────────────────

type DateRange = { from: string; to: string };

type Candidate = {
  kind: TaxInvoiceKind;
  /** 기록·바로빌 발행에 쓰는 거래처 열쇠(매출처 기간 발행이면 "#p:시작~끝"이 붙음) */
  partnerKey: string;
  /** 화면 줄·체크의 거래처 열쇠(기간 꼬리 없음 — 매입처는 partnerKey와 같음) */
  baseKey: string;
  partnerName: string;
  businessNumber: string | null;
  ceoName: string | null;
  email: string | null;
  supply: number;
  tax: number;
  total: number;
  itemSummary: string | null;
  receiptType: "01" | "02";
  // 매입처: 수수료 입금 확인 여부 · 공급사 정산 화면에서 이미 '발행 완료'로 표시함
  paid?: boolean;
  settlementIssued?: boolean;
  // 매입처: 판매 수수료 계산(팝업 '이렇게 계산했어요')
  fee?: { saleAmount: number; returnAmount: number; netAmount: number; rate: number; commission: number };
  invoice: HometaxInvoice;
  /** 매출처: 이 세금계산서가 덮는 판매 기간 */
  range: DateRange | null;
  /** 다시 쓸 기록(발행 전 — 매입처는 발행 완료 기록일 수도 있음) */
  record?: TaxInvoiceRecordRow;
  /** 같은 거래처·종류의 다른 발행 전 기록(새로 발행하면 취소로 정리) */
  stale?: TaxInvoiceRecordRow[];
  /** 정산서 판매 수수료처럼 따로 적어 둔 설명 */
  note?: string | null;
  /** 해외 상품 줄 수(계산서로 넣은 것) */
  overseas?: number;
  /** 매출처: 이 기간 판매에서 뺀 발주오라 처리 전 취소·반품(2026-12-24) */
  refundHold?: TaxRefundHold | null;
};

/** 기간 판매 줄에서 뺀 처리 전 취소·반품 합 + 송금했는데 발주오라가 철회·거절한 요청(둘 다 없으면 null) */
function refundHoldOf(lines: SalesLine[]): TaxRefundHold | null {
  const hold: Required<TaxRefundHold> = { count: 0, amount: 0, refundedCount: 0, refundedAmount: 0, withdrawnSentCount: 0, withdrawnSentAmount: 0 };
  for (const line of lines) {
    const one = line.refundHold;
    if (!one) continue;
    hold.count += one.count;
    hold.amount += one.amount;
    hold.refundedCount += one.refunded;
    hold.refundedAmount += one.refundedAmount;
    hold.withdrawnSentCount += one.withdrawnSent;
    hold.withdrawnSentAmount += one.withdrawnSentAmount;
  }
  return hold.count > 0 || hold.withdrawnSentCount > 0 ? hold : null;
}

type Skipped = { partnerName: string; kind: TaxInvoiceKind; total: number; reasons: string[] };

const recordKey = (kind: string, partnerKey: string) => `${kind}\u0000${partnerKey}`;

async function monthRecords(side: TaxInvoiceSide, month: string) {
  if (!(await taxInvoiceRecordsReady())) return [];
  return getDb().select().from(taxInvoiceRecords)
    .where(and(eq(taxInvoiceRecords.side, side), eq(taxInvoiceRecords.month, month), ne(taxInvoiceRecords.status, "cancelled")))
    .orderBy(asc(taxInvoiceRecords.partnerName));
}

// ── 매출처: 기간(덮은 날짜) 계산 ──

type SalesData = Awaited<ReturnType<typeof hometaxInvoicesFor>>;
type SalesLine = SalesData["detailLines"][number];
type RangedRecord = { row: TaxInvoiceRecordRow; range: DateRange };

/** 이번에 발행할 수 있는 마지막 날: 지난달 = 말일, 이번 달 = 오늘 */
function salesLimit(month: string, today: string) {
  const bounds = taxMonthBounds(month);
  if (today.slice(0, 7) !== month) return bounds.to;
  return today < bounds.to ? today : bounds.to;
}

/** 덮지 않은 첫날 ~ (cap 또는 그 뒤 처음 덮은 날 전날). 없으면 null */
function openRange(bounds: DateRange, cap: string, covered: DateRange[]): DateRange | null {
  const sorted = [...covered].sort((first, second) => (first.from < second.from ? -1 : first.from > second.from ? 1 : 0));
  let from = bounds.from;
  for (let guard = 0, moved = true; moved && guard < 400; guard += 1) {
    moved = false;
    for (const range of sorted) {
      if (range.from <= from && range.to >= from) {
        from = shiftTaxDate(range.to, 1);
        moved = true;
      }
    }
  }
  if (from > bounds.to) return null;
  let to = cap < bounds.to ? cap : bounds.to;
  for (const range of sorted) if (range.from > from && range.from <= to) to = shiftTaxDate(range.from, -1);
  return from <= to ? { from, to } : null;
}

function rangeLines(lines: SalesLine[], range: DateRange) {
  return lines.filter((line) => line.saleDate >= range.from && line.saleDate <= range.to);
}

/** 그 기간 판매 줄로 이 거래처·종류의 세금계산서(작성일자 = 기간 끝날). 판매가 없거나 공급받는자 정보가 모자라면 null */
function rangeInvoice(data: SalesData, month: string, kind: TaxInvoiceKind, baseKey: string, lines: SalesLine[], range: DateRange): HometaxInvoice | null {
  const picked = rangeLines(lines, range);
  if (picked.length === 0) return null;
  const built = buildHometaxInvoices({ month, lines: picked, buyers: data.buyers, settings: data.settings, writeDay: Number(range.to.slice(8, 10)) });
  return (kind === "taxable" ? built.taxable : built.exempt).find((invoice) => invoice.buyerKey === baseKey) ?? null;
}

type SalesRow = {
  kind: TaxInvoiceKind;
  baseKey: string;
  buyer: HometaxBuyer | null;
  /** 그 달 전체(지금 판매로 다시 계산) */
  monthInvoice: HometaxInvoice | null;
  /** 발행 완료(덮은 기간) · 발행 전 기록 */
  issued: RangedRecord[];
  prepared: RangedRecord[];
  /** 아직 발행하지 않은 기간의 세금계산서(없으면 null) */
  open: Candidate | null;
  /** 아직 덮지 않은 첫날(그 달을 다 덮었으면 null) */
  firstOpen: string | null;
  /** 공급받는자 정보가 모자라 뺀 까닭(있으면 발행 못 함) */
  problems: string[] | null;
  lines: SalesLine[];
};

/**
 * 매출처 그 달 계산: 거래처·종류마다 그 달 판매 · 발행 완료한 기간 · 아직 발행하지 않은 기간(끝날 = to에 고른 날 · 지난달 말일 · 이번 달 오늘).
 * records = 그 달 기록(취소 뺌).
 */
async function salesPlan(month: string, records: TaxInvoiceRecordRow[], options: { to?: Map<string, string>; today?: string } = {}) {
  const data = await hometaxInvoicesFor(month);
  const today = options.today ?? seoulDateKey();
  const bounds = taxMonthBounds(month);
  const limit = salesLimit(month, today);
  const linesByKey = new Map<string, SalesLine[]>();
  for (const line of data.detailLines) {
    const key = recordKey(line.isTaxable ? "taxable" : "exempt", line.buyerKey);
    const list = linesByKey.get(key) ?? [];
    list.push(line);
    linesByKey.set(key, list);
  }
  const recordsByKey = new Map<string, { issued: RangedRecord[]; prepared: RangedRecord[] }>();
  for (const row of records) {
    if (row.kind !== "taxable" && row.kind !== "exempt") continue;
    const key = recordKey(row.kind, taxBaseKey(row.partnerKey));
    const entry = recordsByKey.get(key) ?? { issued: [], prepared: [] };
    const range = taxRecordRange(row.partnerKey, month);
    (row.status === "issued" ? entry.issued : entry.prepared).push({ row, range: { from: range.from, to: range.to } });
    recordsByKey.set(key, entry);
  }
  const monthInvoices = new Map([...data.taxable, ...data.exempt].map((invoice) => [recordKey(invoice.kind, invoice.buyerKey), invoice]));
  const skippedReasons = new Map(data.skipped.map((skip) => [recordKey(skip.kind, skip.buyerKey), skip.reasons]));
  const keys = new Set([...linesByKey.keys(), ...[...recordsByKey].filter(([, entry]) => entry.issued.length > 0).map(([key]) => key)]);
  const rows: SalesRow[] = [];
  for (const key of keys) {
    const cut = key.indexOf("\u0000");
    const kind = key.slice(0, cut) as TaxInvoiceKind;
    const baseKey = key.slice(cut + 1);
    const lines = linesByKey.get(key) ?? [];
    const entry = recordsByKey.get(key) ?? { issued: [], prepared: [] };
    entry.issued.sort((first, second) => (first.range.from < second.range.from ? -1 : 1));
    const covered = entry.issued.map((item) => item.range);
    const firstOpen = openRange(bounds, bounds.to, covered)?.from ?? null;
    const wanted = options.to?.get(key);
    const cap = wanted && wanted < limit ? wanted : limit;
    const problems = skippedReasons.get(key) ?? null;
    const range = problems ? null : openRange(bounds, cap, covered);
    let open: Candidate | null = null;
    if (range) {
      const invoice = rangeInvoice(data, month, kind, baseKey, lines, range);
      if (invoice) {
        // 다시 쓸 발행 전 기록: 같은 기간 → 가장 최근에 고친 것 · 나머지는 정리할 것
        const prepared = [...entry.prepared].sort((first, second) => {
          const same = Number(second.range.from === range.from && second.range.to === range.to) - Number(first.range.from === range.from && first.range.to === range.to);
          return same || (first.row.updatedAt < second.row.updatedAt ? 1 : -1);
        });
        open = {
          kind,
          partnerKey: taxPeriodPartnerKey(baseKey, month, range.from, range.to),
          baseKey,
          partnerName: invoice.buyer.companyName || invoice.buyer.name || baseKey,
          businessNumber: invoice.buyer.businessNumber || null,
          ceoName: invoice.buyer.ceoName || null,
          email: invoice.buyer.email || null,
          supply: invoice.supplyTotal,
          tax: invoice.taxTotal,
          total: invoice.grossTotal,
          itemSummary: itemSummaryOf(invoice),
          receiptType: data.settings.receiptType,
          invoice,
          range,
          record: prepared[0]?.row,
          stale: prepared.slice(1).map((item) => item.row),
          overseas: rangeLines(lines, range).filter((line) => line.overseas).length,
          refundHold: refundHoldOf(rangeLines(lines, range))
        };
      }
    }
    rows.push({ kind, baseKey, buyer: data.buyers.get(baseKey) ?? monthInvoices.get(key)?.buyer ?? null, monthInvoice: monthInvoices.get(key) ?? null, issued: entry.issued, prepared: entry.prepared, open, firstOpen, problems, lines });
  }
  // 예전처럼 과세 → 면세, 그 안에서 그 달 금액 큰 순 · 상호 순
  const amountOf = (row: SalesRow) => row.monthInvoice?.grossTotal ?? row.open?.total ?? sumRecords(row.issued).total;
  const nameOf = (row: SalesRow) => row.buyer?.companyName || row.baseKey;
  rows.sort((first, second) => (first.kind === second.kind ? 0 : first.kind === "taxable" ? -1 : 1) || amountOf(second) - amountOf(first) || nameOf(first).localeCompare(nameOf(second), "ko"));
  const skipped: Skipped[] = data.skipped.map((skip) => ({ partnerName: skip.buyerName, kind: skip.kind, total: skip.grossTotal, reasons: skip.reasons }));
  return { data, rows, bounds, limit, today, inProgress: month === today.slice(0, 7), skipped };
}

type SalesPlan = Awaited<ReturnType<typeof salesPlan>>;

/** 발행 완료한 기간 한 장(지금 그 기간 판매로 다시 계산한 금액과 함께) */
function periodView(plan: SalesPlan, month: string, row: SalesRow, item: RangedRecord): TaxInvoicePeriodView {
  const current = rangeInvoice(plan.data, month, row.kind, row.baseKey, row.lines, item.range);
  const total = Number(item.row.totalAmount) || 0;
  const currentTotal = current?.grossTotal ?? 0;
  return {
    recordId: item.row.id,
    from: item.range.from,
    to: item.range.to,
    status: item.row.status as TaxInvoiceStatus,
    method: taxInvoiceMethodOf(item.row.method),
    supply: Number(item.row.supplyAmount) || 0,
    tax: Number(item.row.taxAmount) || 0,
    total,
    issuedAt: item.row.issuedAt,
    approvalNumber: item.row.approvalNumber ?? null,
    currentTotal,
    changed: currentTotal !== total
  };
}

// ── 매입처: 판매 수수료(월) + 정산서마다 만든 판매 수수료 ──

async function purchaseCandidates(month: string, records: TaxInvoiceRecordRow[]) {
  const [hometax, profiles, list] = await Promise.all([getHometaxSettings(), supplierTaxProfiles(), listSupplierSettlements({ kind: "fee", period: month })]);
  const byKey = new Map(records.map((row) => [recordKey(row.kind, row.partnerKey), row]));
  const candidates: Candidate[] = [];
  const skipped: Skipped[] = [];
  for (const row of list.rows) {
    if (!(row.commission > 0)) continue;
    const amounts = commissionInvoiceAmounts(row.commission, hometax.commissionVatIncluded);
    const profile = row.supplierId ? profiles.get(row.supplierId) : undefined;
    if (!profile || row.taxProblems.length > 0) {
      skipped.push({ partnerName: row.supplierName, kind: "commission", total: amounts.total, reasons: row.taxProblems.length > 0 ? row.taxProblems : ["공급사 관리에 없는 이름(공급사로 등록해 주세요)"] });
      continue;
    }
    const invoice = commissionInvoiceFor(month, row, profile, hometax.commissionVatIncluded);
    candidates.push({
      kind: "commission",
      partnerKey: row.supplierName,
      baseKey: row.supplierName,
      partnerName: profile.name || row.supplierName,
      businessNumber: profile.businessNumber || null,
      ceoName: profile.representative || null,
      email: profile.email || null,
      supply: amounts.supply,
      tax: amounts.tax,
      total: amounts.total,
      itemSummary: invoice.items[0]?.name ?? null,
      receiptType: row.status === "done" ? "01" : "02",
      paid: row.status === "done",
      settlementIssued: Boolean(row.invoice?.issued),
      fee: { saleAmount: row.saleAmount, returnAmount: row.returnAmount, netAmount: row.netAmount, rate: row.commissionRate, commission: row.commission },
      invoice,
      range: null,
      record: byKey.get(recordKey("commission", row.supplierName))
    });
  }
  // 정산서마다 만든 판매 수수료 세금계산서(정산서 창에서 만든 기록 — 기록에 적어 둔 내용 그대로 발행)
  for (const row of records) {
    if (row.kind !== "commission" || !isStatementFeePartnerKey(row.partnerKey)) continue;
    const invoice = payloadOf(row);
    if (!invoice) continue;
    candidates.push({
      kind: "commission",
      partnerKey: row.partnerKey,
      baseKey: row.partnerKey,
      partnerName: row.partnerName,
      businessNumber: row.businessNumber,
      ceoName: row.ceoName,
      email: row.email,
      supply: Number(row.supplyAmount) || 0,
      tax: Number(row.taxAmount) || 0,
      total: Number(row.totalAmount) || 0,
      itemSummary: row.itemSummary,
      receiptType: row.receiptType === "01" ? "01" : "02",
      paid: row.receiptType === "01",
      settlementIssued: false,
      invoice,
      range: null,
      record: row,
      note: row.note ?? null
    });
  }
  return {
    writeDate: list.invoice?.writeDate ? list.invoice.writeDate.replace(/-/g, "") : null,
    supplierProblems: hometaxSupplierProblems(hometax.supplier),
    candidates,
    skipped
  };
}

function totalsOf(list: Array<{ supply: number; tax: number; total: number; status?: TaxInvoiceStatus | null }>): TaxInvoiceMonthTotals {
  return list.reduce((sum, item) => ({
    count: sum.count + 1,
    issued: sum.issued + (item.status === "issued" ? 1 : 0),
    prepared: sum.prepared + (item.status === "prepared" ? 1 : 0),
    supply: sum.supply + item.supply,
    tax: sum.tax + item.tax,
    total: sum.total + item.total
  }), emptyTaxInvoiceTotals());
}

function sumRecords(list: RangedRecord[]) {
  return list.reduce((sum, item) => ({ supply: sum.supply + (Number(item.row.supplyAmount) || 0), tax: sum.tax + (Number(item.row.taxAmount) || 0), total: sum.total + (Number(item.row.totalAmount) || 0) }), { supply: 0, tax: 0, total: 0 });
}

/**
 * 세금계산서 메뉴의 발행 칸: 그 달 거래처마다 낼 세금계산서 + 이미 남긴 기록(발행 전·발행 완료) + 엑셀 묶음.
 * 매출처는 거래처·종류마다 '아직 발행하지 않은 기간'(이번 달은 오늘까지)과 발행 완료한 기간(periods)을 함께 줍니다.
 */
export async function getTaxInvoiceMonth(side: unknown, month: unknown) {
  return guarded(async () => {
    assertSide(side);
    assertMonth(month);
    const ready = await taxInvoiceRecordsReady();
    const records = ready ? await monthRecords(side, month) : [];
    const kinds = side === "sales" ? (["taxable", "exempt"] as const) : (["commission"] as const);
    let items: Array<Record<string, unknown> & { kind: TaxInvoiceKind; partnerKey: string; supply: number; tax: number; total: number; status: TaxInvoiceStatus | null; month?: { supply: number; tax: number; total: number } }>;
    let writeDate: string | null;
    let supplierProblems: string[];
    let skipped: Skipped[];
    let lineCount: number | null = null;
    let extra: Record<string, unknown> = {};
    const used = new Set<string>();
    if (side === "sales") {
      const plan = await salesPlan(month, records);
      supplierProblems = hometaxSupplierProblems(plan.data.settings.supplier);
      skipped = plan.skipped;
      lineCount = plan.data.lineCount;
      writeDate = plan.inProgress ? plan.limit.replace(/-/g, "") : plan.data.writeDate;
      extra = {
        inProgress: plan.inProgress,
        today: plan.today,
        limitDate: plan.limit,
        overseasLines: plan.data.overseasLines,
        overseasCategories: plan.data.overseasCategories,
        // 그 달 판매에서 뺀 발주오라 처리 전 취소·반품(2026-12-24)
        refundHold: plan.data.refundHold.count > 0 || plan.data.refundHold.withdrawnSentCount > 0 ? { count: plan.data.refundHold.count, amount: plan.data.refundHold.amount, refundedCount: plan.data.refundHold.refundedCount, refundedAmount: plan.data.refundHold.refundedAmount, withdrawnSentCount: plan.data.refundHold.withdrawnSentCount, withdrawnSentAmount: plan.data.refundHold.withdrawnSentAmount } : null
      };
      items = plan.rows.flatMap((row) => {
        const issuedSum = sumRecords(row.issued);
        const open = row.open;
        if (!open && row.issued.length === 0) return [];
        for (const item of row.issued) used.add(item.row.id);
        if (open?.record) used.add(open.record.id);
        for (const stale of open?.stale ?? []) used.add(stale.id);
        const latest = row.issued.at(-1)?.row ?? null;
        const shown = open?.record ?? (open ? null : latest);
        const status: TaxInvoiceStatus | null = open ? (open.record ? "prepared" : null) : "issued";
        const buyer = row.buyer ?? open?.invoice.buyer ?? null;
        const monthAmounts = row.monthInvoice ? { supply: row.monthInvoice.supplyTotal, tax: row.monthInvoice.taxTotal, total: row.monthInvoice.grossTotal } : issuedSum;
        return [{
          kind: row.kind,
          partnerKey: row.baseKey,
          partnerName: open?.partnerName ?? latest?.partnerName ?? (buyer?.companyName || buyer?.name || row.baseKey.replace(/^name:/, "")),
          businessNumber: open?.businessNumber ?? latest?.businessNumber ?? buyer?.businessNumber ?? null,
          ceoName: open?.ceoName ?? latest?.ceoName ?? buyer?.ceoName ?? null,
          email: open?.email ?? latest?.email ?? buyer?.email ?? null,
          supply: open ? open.supply : issuedSum.supply,
          tax: open ? open.tax : issuedSum.tax,
          total: open ? open.total : issuedSum.total,
          itemSummary: open?.itemSummary ?? latest?.itemSummary ?? null,
          receiptType: open?.receiptType ?? plan.data.settings.receiptType,
          paid: null,
          status,
          method: shown ? taxInvoiceMethodOf(shown.method) : null,
          approvalNumber: shown?.approvalNumber ?? null,
          changed: Boolean(open?.record && Number(open.record.totalAmount) !== open.total),
          settlementIssued: false,
          recordId: shown?.id ?? null,
          issuedAt: shown?.issuedAt ?? null,
          // 기간 발행: 이번에 낼 기간 · 발행 완료한 기간 · 그 달 전체 금액 · 해외 상품 줄
          range: open?.range ?? null,
          firstOpen: row.firstOpen,
          periods: row.issued.map((item) => periodView(plan, month, row, item)),
          month: monthAmounts,
          overseas: open?.overseas ?? 0,
          refundHold: open?.refundHold ?? null,
          note: null
        }];
      });
    } else {
      const data = await purchaseCandidates(month, records);
      supplierProblems = data.supplierProblems;
      skipped = data.skipped;
      writeDate = data.writeDate;
      items = data.candidates.map((candidate) => {
        const record = candidate.record;
        if (record) used.add(record.id);
        const issued = record?.status === "issued" || Boolean(candidate.settlementIssued);
        return {
          kind: candidate.kind,
          partnerKey: candidate.partnerKey,
          partnerName: candidate.partnerName,
          businessNumber: candidate.businessNumber,
          ceoName: candidate.ceoName,
          email: candidate.email,
          supply: candidate.supply,
          tax: candidate.tax,
          total: candidate.total,
          itemSummary: candidate.itemSummary,
          receiptType: candidate.receiptType,
          paid: candidate.paid ?? null,
          status: (issued ? "issued" : record ? "prepared" : null) as TaxInvoiceStatus | null,
          method: record ? taxInvoiceMethodOf(record.method) : null,
          approvalNumber: record?.approvalNumber ?? null,
          // 기록한 뒤 판매가 바뀌었으면(취소·반품) 다시 발행하면 새 금액으로(발행 전 줄만)
          changed: Boolean(record && record.status !== "issued" && Number(record.totalAmount) !== candidate.total),
          settlementIssued: Boolean(candidate.settlementIssued),
          recordId: record?.id ?? null,
          issuedAt: record?.issuedAt ?? null,
          range: null,
          firstOpen: null,
          periods: [],
          month: { supply: candidate.supply, tax: candidate.tax, total: candidate.total },
          overseas: 0,
          refundHold: null,
          note: candidate.note ?? null
        };
      });
    }
    // 기록에는 있는데 지금 계산에는 없는 거래처(판매가 모두 취소되는 등) — 기록은 그대로 보여 줌
    const orphans = records.filter((row) => !used.has(row.id)).map(view);
    const byKind = Object.fromEntries(kinds.map((kind) => [kind, totalsOf(items.filter((item) => item.kind === kind).map((item) => ({ ...(item.month ?? item), status: item.status })))])) as Partial<Record<TaxInvoiceKind, TaxInvoiceMonthTotals>>;
    // 홈택스 엑셀 묶음(바로빌이 막힐 때 쓴 것): 최근 것부터 — 파일 다시 받기
    const batchHeads = [...new Map(records.map((row) => [row.batchId, row])).values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    const batches = batchHeads
      .filter((row) => taxInvoiceMethodOf(row.method) === "hometax_file")
      .slice(0, 6)
      .map((row) => {
        const rows = records.filter((record) => record.batchId === row.batchId);
        return { id: row.batchId, createdAt: row.updatedAt, createdBy: row.updatedBy ?? row.createdBy, files: batchFiles(rows), count: rows.length, issued: rows.filter((record) => record.status === "issued").length };
      });
    return {
      ready,
      side,
      month,
      writeDate,
      supplierProblems,
      lineCount,
      items,
      orphans,
      skipped,
      totals: totalsOf(items),
      byKind,
      pending: items.filter((item) => item.status !== "issued").length,
      batches,
      ...extra
    };
  });
}

function batchFiles(rows: Array<{ kind: string; partnerName: string }>) {
  const files: Array<{ kind: TaxInvoiceKind; part: number; parts: number; count: number }> = [];
  for (const kind of TAX_INVOICE_KINDS) {
    const count = rows.filter((row) => row.kind === kind).length;
    const parts = Math.ceil(count / HOMETAX_MAX_ROWS);
    for (let part = 1; part <= parts; part += 1) files.push({ kind, part, parts, count: Math.min(HOMETAX_MAX_ROWS, count - (part - 1) * HOMETAX_MAX_ROWS) });
  }
  return files;
}

// ─── 발행할 것 고르기(바로빌 발행·홈택스 엑셀 공통) ─────────────────────────────────────────

export type TaxInvoiceIssuePlan = {
  writeDate: string | null;
  supplierProblems: string[];
  candidates: Candidate[];
  /** 고른 것 중 이번에 낼 것이 없는 것과 그 까닭 */
  missing: Array<{ target: TaxInvoiceTarget; partnerName: string; reason: string }>;
  skipped: Skipped[];
  /** 매출처: 이번 달(진행 중)이면 true · 이번에 낼 수 있는 마지막 날 */
  inProgress: boolean;
  limitDate: string | null;
  /** 이번에 낼 것은 없지만 이미 발행한 거래처 수(원클릭이 '모두 발행 완료'를 알려 주려고) */
  issuedRows: number;
};

function cleanTargetsFor(side: TaxInvoiceSide, month: string, targets: TaxInvoiceTarget[] | null | undefined) {
  if (!targets) return null;
  const allowed: TaxInvoiceKind[] = side === "sales" ? ["taxable", "exempt"] : ["commission"];
  const seen = new Map<string, TaxInvoiceTarget>();
  for (const target of targets) {
    if (!target || !allowed.includes(target.kind) || typeof target.partnerKey !== "string" || !target.partnerKey) continue;
    const to = side === "sales" && isTaxDate(target.to) && target.to.slice(0, 7) === month ? target.to : null;
    seen.set(taxInvoiceTargetKey(target), to ? { kind: target.kind, partnerKey: target.partnerKey, to } : { kind: target.kind, partnerKey: target.partnerKey });
  }
  return [...seen.values()];
}

/**
 * 이번에 낼 세금계산서(targets = 고른 것 · 없으면 그 달 아직 발행하지 않은 것 모두).
 * 매출처는 target.to(기간 끝날)까지 — 시작은 그 달에서 아직 덮지 않은 첫날(서버가 정함).
 */
export async function taxInvoiceIssuePlan(side: TaxInvoiceSide, month: string, targets: TaxInvoiceTarget[] | null, options: { today?: string } = {}): Promise<TaxInvoiceIssuePlan> {
  const picked = cleanTargetsFor(side, month, targets);
  const records = await monthRecords(side, month);
  if (side === "sales") {
    const toMap = new Map((picked ?? []).filter((target) => target.to).map((target) => [recordKey(target.kind, target.partnerKey), target.to as string]));
    const plan = await salesPlan(month, records, { to: toMap, today: options.today });
    const rows = new Map(plan.rows.map((row) => [recordKey(row.kind, row.baseKey), row]));
    const candidates: Candidate[] = [];
    const missing: TaxInvoiceIssuePlan["missing"] = [];
    const list: TaxInvoiceTarget[] = picked ?? plan.rows.filter((row) => row.open).map((row) => ({ kind: row.kind, partnerKey: row.baseKey }));
    for (const target of list) {
      const row = rows.get(recordKey(target.kind, target.partnerKey));
      if (row?.open) {
        candidates.push(row.open);
        continue;
      }
      const name = row?.buyer?.companyName || row?.issued.at(-1)?.row.partnerName || target.partnerKey.replace(/^name:/, "");
      let reason = "이번 계산에서 찾지 못했어요(판매가 바뀌었거나 매출처 정보가 모자라요). 화면을 새로 고친 뒤 다시 골라 주세요.";
      if (row?.problems) reason = `공급받는자 정보가 모자라요: ${row.problems.join(", ")} — 매출처(셀러) 정보를 채운 뒤 다시 해 주세요.`;
      else if (row) {
        const lastTo = row.issued.length > 0 ? row.issued.reduce((max, item) => (item.range.to > max ? item.range.to : max), row.issued[0]!.range.to) : null;
        if (!row.firstOpen) reason = `${taxInvoiceMonthLabel(month)}은 모두 발행했어요${lastTo ? `(${taxRangeText(plan.bounds.from, lastTo)})` : ""}.`;
        else if (target.to && target.to < row.firstOpen) reason = `${taxRangeText(plan.bounds.from, shiftTaxDate(row.firstOpen, -1))}까지는 이미 발행했어요 — 끝날을 ${taxRangeText(row.firstOpen, row.firstOpen)} 뒤로 골라 주세요.`;
        else if (row.firstOpen > plan.limit) reason = `${taxRangeText(plan.bounds.from, shiftTaxDate(row.firstOpen, -1))}까지 발행했어요 — 다음은 ${taxRangeText(row.firstOpen, row.firstOpen)}부터 낼 수 있어요.`;
        else reason = `${taxRangeText(row.firstOpen, target.to && target.to < plan.limit ? target.to : plan.limit)}에 판매가 없어요(발행할 금액 없음).`;
      }
      missing.push({ target, partnerName: name, reason });
    }
    return {
      writeDate: plan.inProgress ? plan.limit.replace(/-/g, "") : plan.data.writeDate,
      supplierProblems: hometaxSupplierProblems(plan.data.settings.supplier),
      candidates,
      missing,
      skipped: plan.skipped,
      inProgress: plan.inProgress,
      limitDate: plan.limit,
      issuedRows: plan.rows.filter((row) => !row.open && row.issued.length > 0).length
    };
  }
  const data = await purchaseCandidates(month, records);
  const byKey = new Map(data.candidates.map((candidate) => [taxInvoiceTargetKey({ kind: candidate.kind, partnerKey: candidate.baseKey }), candidate]));
  const candidates: Candidate[] = [];
  const missing: TaxInvoiceIssuePlan["missing"] = [];
  const list: TaxInvoiceTarget[] = picked ?? data.candidates.map((candidate) => ({ kind: candidate.kind, partnerKey: candidate.baseKey }));
  for (const target of list) {
    const candidate = byKey.get(taxInvoiceTargetKey(target));
    if (candidate) candidates.push(candidate);
    else missing.push({ target, partnerName: target.partnerKey.replace(/#.*$/, ""), reason: "이번 계산에서 찾지 못했어요(판매 수수료가 바뀌었거나 공급사 정보가 모자라요). 화면을 새로 고친 뒤 다시 골라 주세요." });
  }
  return { writeDate: data.writeDate, supplierProblems: data.supplierProblems, candidates, missing, skipped: data.skipped, inProgress: false, limitDate: null, issuedRows: 0 };
}

export type IssueOptions = {
  /** 고른 것만(체크·단건). 비우면 그 달 아직 발행하지 않은 것 모두(원클릭) */
  targets?: TaxInvoiceTarget[] | null;
};

/**
 * 바로빌이 막힐 때: 그 달 아직 발행하지 않은 거래처(또는 고른 것만)의 세금계산서를 기록하고(같은 묶음 id)
 * 홈택스 일괄발급 엑셀 묶음을 돌려줌(화면이 바로 내려받음 → 홈택스에 올린 뒤 '발행 완료로 표시').
 * 발행 완료한 거래처(이 메뉴 또는 공급사 정산 화면)는 건너뛰고, 공급받는자 정보가 모자란 거래처는 빼고 알려 줍니다.
 */
export async function issueTaxInvoiceMonth(side: unknown, month: unknown, by: string | null, options: IssueOptions = {}) {
  return guarded(async () => {
    assertSide(side);
    assertMonth(month);
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    if (month > seoulDateKey().slice(0, 7)) throw new DatabaseError("DATABASE_QUERY_FAILED", "아직 오지 않은 달은 발행할 수 없어요.", 400);
    const wanted = options.targets && options.targets.length > 0 ? options.targets : null;
    const plan = await taxInvoiceIssuePlan(side, month, wanted);
    if (plan.supplierProblems.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `공급자(두고푸드) 정보를 먼저 채워 주세요: ${plan.supplierProblems.join(", ")}`, 400);
    const alreadyIssued: string[] = [];
    const todo: Candidate[] = [];
    for (const candidate of plan.candidates) {
      if (candidate.record?.status === "issued" || candidate.settlementIssued) {
        alreadyIssued.push(candidate.partnerName);
        continue;
      }
      todo.push(candidate);
    }
    const notFound = wanted ? plan.missing.length : 0;
    if (todo.length === 0) {
      const reason = wanted
        ? plan.candidates.length === 0 ? (plan.missing[0]?.reason ?? "고른 세금계산서를 이번 계산에서 찾지 못했어요(판매가 바뀌었을 수 있어요). 화면을 새로 고친 뒤 다시 골라 주세요.") : "고른 세금계산서는 모두 발행 완료했어요."
        : plan.candidates.length === 0 && alreadyIssued.length === 0 && plan.issuedRows === 0
          ? plan.skipped.length > 0 ? `공급받는자 정보가 모자란 거래처만 있어요(${plan.skipped.slice(0, 3).map((skip) => skip.partnerName).join(", ")}${plan.skipped.length > 3 ? " 외" : ""}).` : `${taxInvoiceMonthLabel(month)}에 낼 세금계산서가 없어요(판매·수수료 없음).`
          : `${taxInvoiceMonthLabel(month)} 세금계산서는 모두 발행 완료했어요.`;
      throw new DatabaseError("DATABASE_QUERY_FAILED", reason, 409);
    }
    const batchId = randomUUID();
    const now = nowIso();
    const db = getDb();
    const statements = todo.flatMap((candidate) => {
      const values = {
        batchId,
        partnerKey: candidate.partnerKey.slice(0, 200),
        partnerName: candidate.partnerName.slice(0, 120),
        businessNumber: candidate.businessNumber,
        ceoName: candidate.ceoName,
        email: candidate.email,
        writeDate: candidate.invoice.writeDate,
        receiptType: candidate.receiptType,
        supplyAmount: Math.round(candidate.supply),
        taxAmount: Math.round(candidate.tax),
        totalAmount: Math.round(candidate.total),
        itemSummary: candidate.itemSummary,
        status: "prepared",
        method: "hometax_file",
        fileName: fileNameOf(candidate.kind, month),
        payload: JSON.stringify(candidate.invoice),
        updatedAt: now,
        updatedBy: by
      };
      const existing = candidate.record;
      return [
        existing
          ? db.update(taxInvoiceRecords).set(values).where(eq(taxInvoiceRecords.id, existing.id))
          : db.insert(taxInvoiceRecords).values({ id: randomUUID(), side, kind: candidate.kind, month, createdAt: now, createdBy: by, ...values }),
        ...(candidate.stale ?? []).map((row) => db.update(taxInvoiceRecords).set({ status: "cancelled", updatedAt: now, updatedBy: by }).where(and(eq(taxInvoiceRecords.id, row.id), eq(taxInvoiceRecords.status, "prepared"))))
      ];
    });
    await db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
    const kinds = Object.fromEntries(TAX_INVOICE_KINDS.map((kind) => [kind, todo.filter((candidate) => candidate.kind === kind).length])) as Record<TaxInvoiceKind, number>;
    const totals = totalsOf(todo.map((candidate) => ({ supply: candidate.supply, tax: candidate.tax, total: candidate.total, status: "prepared" as const })));
    console.info(`[tax-invoice] issue ${side} ${month} ${JSON.stringify({ batch: batchId.slice(0, 8), channel: "hometax", picked: wanted ? wanted.length : null, ...kinds, already: alreadyIssued.length, skipped: plan.skipped.length, notFound })}`);
    return {
      batch: { id: batchId, side, month, channel: "hometax" as const, createdAt: now, count: todo.length, kinds, totals, files: batchFiles(todo.map((candidate) => ({ kind: candidate.kind, partnerName: candidate.partnerName }))) },
      alreadyIssued,
      notFound,
      skipped: plan.skipped
    };
  });
}

// ── 정산서마다 판매 수수료 세금계산서(2026-12-07 '정산서 발급' 창 — 정산서 발급 → 메일 → 판매 수수료 세금계산서) ─────────────
// 판매수수료 공급사의 발급한 정산서 하나 = 판매 수수료 세금계산서 하나(두고푸드 → 공급사, 과세). 작성일자 = 정산서 끝날, 청구(02).
// 기록은 같은 표(tax_invoice_records, 매입처·판매 수수료)에 거래처 열쇠 "<공급사>#<정산 기록 열쇠>"로 따로 두어 그 달 월 합산 기록과 섞이지 않고,
// 이 세금계산서로 청구한 판매 날짜는 월 판매 수수료(수수료 탭·청구 메일·세금계산서 메뉴 매입처)에서 뺍니다. 이미 월 청구한 달의 날짜는 처음부터 넣지 않습니다.
// 2026-12-10: 발행은 바로빌(기록을 '바로빌 발행 전'으로 만들고 화면이 바로빌 발행 창을 엶) · 바로빌이 막힐 때만 홈택스 엑셀.
function statementPartnerKey(supplierName: string, recordKey: string) {
  return `${supplierName}#${recordKey}`.slice(0, 200);
}

/** 정산서마다 만든 판매 수수료 세금계산서의 거래처 열쇠("<공급사>#w:2026-11-16" · "#d:…" · "#2026-11")인지 */
export function isStatementFeePartnerKey(partnerKey: string) {
  return /#(?:w:\d{4}-\d{2}-\d{2}|d:\d{4}-\d{2}-\d{2}|\d{4}-\d{2})$/.test(partnerKey);
}

function shortDay(key: string) {
  return `${Number(key.slice(5, 7))}.${Number(key.slice(8, 10))}`;
}

export async function issueStatementFeeInvoice(
  input: { kind: "weekly" | "monthly" | "daily"; period: string; supplierName: string; channel: "barobill" | "hometax" },
  by: string | null
) {
  return guarded(async () => {
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    const { context, view: adjustView, statement } = await statementContextFor(input);
    if (!statement) throw new DatabaseError("DATABASE_QUERY_FAILED", "먼저 정산서를 발급해 주세요.", 400);
    if (context.settings.type !== "commission") throw new DatabaseError("DATABASE_QUERY_FAILED", "판매수수료 공급사만 판매 수수료 세금계산서를 발행해요.", 400);
    if (statement.fee) throw new DatabaseError("DATABASE_QUERY_FAILED", "이 정산서의 판매 수수료 세금계산서를 이미 만들었어요.", 409);
    const fee = adjustView.fee;
    if (!fee || fee.commission <= 0) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", fee && fee.excludedDays.length > 0 ? "이 정산서의 판매 수수료는 이미 월 판매 수수료로 청구한 달의 판매라 새로 낼 금액이 없어요." : "청구할 판매 수수료가 없어요(판매 수수료 0원).", 400);
    }
    const [hometax, profiles] = await Promise.all([getHometaxSettings(), supplierTaxProfiles()]);
    const supplierProblems = hometaxSupplierProblems(hometax.supplier);
    if (supplierProblems.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `공급자(두고푸드) 정보를 먼저 채워 주세요: ${supplierProblems.join(", ")}`, 400);
    const profile = context.settings.supplierId ? profiles.get(context.settings.supplierId) : undefined;
    if (!profile) throw new DatabaseError("DATABASE_QUERY_FAILED", "공급사 관리에 없는 이름이에요. 공급사로 등록하고 사업자등록번호를 넣어 주세요.", 400);
    if (!profile.businessNumber || !profile.name) throw new DatabaseError("DATABASE_QUERY_FAILED", "공급사 사업자등록번호·상호가 비어 있어요. 공급사 관리에서 넣어 주세요.", 400);
    const amounts = commissionInvoiceAmounts(fee.commission, hometax.commissionVatIncluded);
    const writeDay = statement.to;
    const range = statement.from === statement.to ? shortDay(statement.from) : `${shortDay(statement.from)}~${shortDay(statement.to)}`;
    const invoice: HometaxInvoice = {
      kind: "taxable",
      buyerKey: context.supplierName,
      buyer: { key: context.supplierName, name: context.supplierName, businessNumber: profile.businessNumber, companyName: profile.name, ceoName: profile.representative, address: profile.address, businessType: "", businessItem: "", email: profile.email },
      writeDate: writeDay.replace(/-/g, ""),
      items: [{
        day: writeDay.slice(8, 10),
        name: truncateHometax(`${COMMISSION_INVOICE_ITEM}(${range} 판매분)`, 100),
        spec: `${fee.rate}%`,
        quantity: null,
        unitPrice: null,
        supply: amounts.supply,
        tax: amounts.tax,
        note: truncateHometax(`${range} 판매 대금 ${Math.round(fee.goodsAmount).toLocaleString("ko-KR")}원(배송비 제외) × ${fee.rate}%`, 100)
      }],
      supplyTotal: amounts.supply,
      taxTotal: amounts.tax,
      grossTotal: amounts.supply + amounts.tax,
      productCount: 1,
      shippingTotal: 0
    };
    const id = randomUUID();
    const batchId = randomUUID();
    const now = nowIso();
    const month = writeDay.slice(0, 7);
    const method: TaxInvoiceMethod = input.channel === "hometax" ? "hometax_file" : "barobill";
    const partnerKey = statementPartnerKey(context.supplierName, context.recordKey);
    await getDb().insert(taxInvoiceRecords).values({
      id,
      batchId,
      side: "purchase",
      kind: "commission",
      month,
      partnerKey,
      partnerName: (profile.name || context.supplierName).slice(0, 120),
      businessNumber: profile.businessNumber || null,
      ceoName: profile.representative || null,
      email: profile.email || null,
      writeDate: invoice.writeDate,
      receiptType: "02",
      supplyAmount: amounts.supply,
      taxAmount: amounts.tax,
      totalAmount: amounts.total,
      itemSummary: invoice.items[0]?.name ?? null,
      status: "prepared",
      method,
      fileName: method === "hometax_file" ? fileNameOf("commission", month) : null,
      payload: JSON.stringify(invoice),
      note: `정산서 ${range}${fee.excludedDays.length > 0 ? ` · 이미 월 청구한 ${fee.excludedDays.length}일 뺌` : ""}`.slice(0, 300),
      createdAt: now,
      createdBy: by,
      updatedAt: now,
      updatedBy: by
    });
    await patchSupplierStatement(context.recordKey, context.supplierName, (current) => ({
      ...current,
      fee: {
        recordId: id,
        batchId,
        channel: input.channel,
        writeDate: writeDay,
        commission: fee.commission,
        supply: amounts.supply,
        tax: amounts.tax,
        days: fee.days,
        excludedDays: fee.excludedDays,
        at: now,
        by: by ? by.slice(0, 120) : null
      },
      history: [...current.history, { at: now, by: by ? by.slice(0, 120) : null, action: "fee" as const, from: current.from, to: current.to, payout: current.snapshot.payout, note: `판매 수수료 ${amounts.total.toLocaleString("ko-KR")}원(${input.channel === "hometax" ? "홈택스 엑셀" : "바로빌"})` }]
    }));
    console.info(`[supplier-statement] fee invoice ${JSON.stringify({ record: context.recordKey, channel: input.channel, total: amounts.total, days: fee.days.length, excluded: fee.excludedDays.length })}`);
    return {
      recordId: id,
      batchId,
      channel: input.channel,
      amounts,
      // 바로빌 발행 창(세금계산서 메뉴 매입처와 같은 창)이 이 달·이 열쇠로 엽니다
      barobill: input.channel === "barobill" ? { side: "purchase" as const, month, target: { kind: "commission" as const, partnerKey } } : null,
      files: input.channel === "hometax" ? batchFiles([{ kind: "commission", partnerName: profile.name }]) : [],
      view: (await statementContextFor(input)).view
    };
  });
}

/** 정산서의 판매 수수료 세금계산서 취소(발행 완료 전만) — 그 날짜는 다시 월 판매 수수료로 청구돼요 */
export async function cancelStatementFeeInvoice(input: { kind: "weekly" | "monthly" | "daily"; period: string; supplierName: string }, by: string | null) {
  return guarded(async () => {
    const { context, statement } = await statementContextFor(input);
    if (!statement?.fee) throw new DatabaseError("DATABASE_QUERY_FAILED", "취소할 판매 수수료 세금계산서가 없어요.", 404);
    const ready = await taxInvoiceRecordsReady();
    const row = ready ? (await getDb().select().from(taxInvoiceRecords).where(eq(taxInvoiceRecords.id, statement.fee.recordId)).limit(1))[0] : undefined;
    if (row?.status === "issued") {
      throw new DatabaseError("DATABASE_QUERY_FAILED", taxInvoiceMethodOf(row.method) === "barobill"
        ? "바로빌로 발행한 세금계산서예요. 세금계산서 메뉴 › 매입처 › 바로빌 발행 내역에서 먼저 발행 취소(국세청 전송 전)를 한 뒤 취소해 주세요. 국세청으로 이미 보냈다면 수정세금계산서로 처리해야 해요."
        : "이미 발행 완료한 세금계산서예요. 국세청에 발행했다면 수정세금계산서로 처리하고, 잘못 표시했다면 세금계산서 메뉴에서 '발행 완료 되돌리기'를 한 뒤 취소해 주세요.", 409);
    }
    const now = nowIso();
    if (row) await getDb().update(taxInvoiceRecords).set({ status: "cancelled", updatedAt: now, updatedBy: by }).where(eq(taxInvoiceRecords.id, row.id));
    await patchSupplierStatement(context.recordKey, context.supplierName, (current) => ({
      ...current,
      fee: null,
      history: [...current.history, { at: now, by: by ? by.slice(0, 120) : null, action: "fee-cancel" as const, from: current.from, to: current.to, payout: current.snapshot.payout }]
    }));
    console.info(`[supplier-statement] fee invoice cancel ${JSON.stringify({ record: context.recordKey })}`);
    return { cancelled: true, view: (await statementContextFor(input)).view };
  });
}

function fileNameOf(kind: TaxInvoiceKind, month: string, part = 1, parts = 1) {
  const label = kind === "taxable" ? "세금계산서_과세" : kind === "exempt" ? "계산서_면세" : "판매수수료_세금계산서";
  return `홈택스_${label}_${month}${parts > 1 ? `_${part}of${parts}` : ""}.xlsx`;
}

/** 묶음의 홈택스 일괄발급 엑셀(기록한 내용 그대로 — 그 뒤 판매가 바뀌어도 기록과 같은 파일). 취소한 줄은 뺍니다. */
export async function taxInvoiceBatchFile(batchId: string, kind: unknown, part: number) {
  return guarded(async () => {
    if (!TAX_INVOICE_KINDS.includes(kind as TaxInvoiceKind)) throw new DatabaseError("DATABASE_QUERY_FAILED", "엑셀 종류를 확인해 주세요.", 400);
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    const rows = await getDb().select().from(taxInvoiceRecords)
      .where(and(eq(taxInvoiceRecords.batchId, batchId), eq(taxInvoiceRecords.kind, kind as TaxInvoiceKind), ne(taxInvoiceRecords.status, "cancelled")))
      .orderBy(asc(taxInvoiceRecords.partnerName));
    if (rows.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "이 묶음에 그 종류 세금계산서가 없어요.", 404);
    const settings = await getHometaxSettings();
    const problems = hometaxSupplierProblems(settings.supplier);
    if (problems.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `공급자(두고푸드) 정보를 먼저 채워 주세요: ${problems.join(", ")}`, 400);
    const parts = Math.max(1, Math.ceil(rows.length / HOMETAX_MAX_ROWS));
    const index = Math.min(Math.max(1, Math.floor(part || 1)), parts);
    const slice = rows.slice((index - 1) * HOMETAX_MAX_ROWS, index * HOMETAX_MAX_ROWS);
    const sheetKind = kind === "exempt" ? "exempt" : "taxable";
    const cells = slice.flatMap((row) => {
      const invoice = payloadOf(row);
      if (!invoice) return [];
      return [hometaxRowCells(sheetKind, invoice, settings.supplier, row.receiptType === "02" ? "02" : row.receiptType === "01" ? "01" : settings.receiptType)];
    });
    if (cells.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "기록에서 엑셀 내용을 읽지 못했어요. 이 달을 다시 발행해 주세요.", 409);
    const bytes = await hometaxWorkbook(sheetKind, cells);
    return { bytes, filename: fileNameOf(kind as TaxInvoiceKind, slice[0]!.month, index, parts), count: cells.length };
  });
}

/** 상태 바꾸기 공통(관리자 '발행 완료로 표시'·바로빌 발행·상태 확인): 매입처(판매 수수료)는 공급사 정산 화면 표시도 같이 */
async function applyStatus(rows: TaxInvoiceRecordRow[], status: TaxInvoiceStatus, issuedAt: string | null, by: string | null, approvalNumber?: string | null) {
  const db = getDb();
  const now = nowIso();
  const values: Partial<typeof taxInvoiceRecords.$inferInsert> = { status, issuedAt, updatedAt: now, updatedBy: by };
  if (approvalNumber !== undefined) values.approvalNumber = approvalNumber;
  await db.update(taxInvoiceRecords).set(values).where(inArray(taxInvoiceRecords.id, rows.map((row) => row.id)));
  // 판매 수수료: 공급사 정산 화면·공급사 센터 표시도 같이(그 화면이 정산 시작 전 달이면 막아서 알림만)
  const warnings: string[] = [];
  if (status !== "cancelled") {
    const byMonth = new Map<string, string[]>();
    // 정산서마다 만든 판매 수수료 세금계산서는 정산서 기록이 상태를 들고 있어 월 판매 수수료 표시(inv:YYYY-MM)는 건드리지 않음
    for (const row of rows.filter((item) => item.side === "purchase" && item.kind === "commission" && !isStatementFeePartnerKey(item.partnerKey))) byMonth.set(row.month, [...(byMonth.get(row.month) ?? []), row.partnerKey]);
    for (const [month, supplierNames] of byMonth) {
      try {
        await markFeeInvoices({ month, supplierNames, issued: status === "issued" }, by);
      } catch (error) {
        warnings.push(`${taxInvoiceMonthLabel(month)} 공급사 정산 화면 표시는 바꾸지 못했어요: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return warnings;
}

/**
 * 바로빌 밖(홈택스 등)에서 발행한 뒤 '발행 완료로 표시'(issued — 오늘 날짜, 승인번호를 주면 함께) · '발행 전으로 되돌리기'(prepared) · '취소'(cancelled).
 * 매입처(판매 수수료)는 공급사 정산 화면·공급사 센터의 세금계산서 표시(inv:YYYY-MM)도 같이 바꿉니다.
 */
export async function setTaxInvoiceStatus(input: { ids: string[]; status: unknown; issuedAt?: string | null; approvalNumber?: string | null }, by: string | null) {
  return guarded(async () => {
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    const status = input.status as TaxInvoiceStatus;
    if (!TAX_INVOICE_STATUSES.includes(status)) throw new DatabaseError("DATABASE_QUERY_FAILED", "바꿀 상태를 확인해 주세요.", 400);
    const ids = [...new Set(input.ids.filter((id) => typeof id === "string" && id))].slice(0, 500);
    if (ids.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "바꿀 세금계산서를 골라 주세요.", 400);
    const approval = typeof input.approvalNumber === "string" && input.approvalNumber.trim() ? input.approvalNumber.trim() : null;
    if (approval && !isTaxApprovalNumber(approval)) throw new DatabaseError("DATABASE_QUERY_FAILED", "승인번호는 숫자·영문·하이픈 8~40자로 적어 주세요.", 400);
    const db = getDb();
    const rows = await db.select().from(taxInvoiceRecords).where(inArray(taxInvoiceRecords.id, ids));
    if (rows.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "세금계산서 기록을 찾지 못했어요.", 404);
    const issuedAt = status === "issued" ? (input.issuedAt && /^\d{4}-\d{2}-\d{2}$/.test(input.issuedAt) ? input.issuedAt : seoulDateKey()) : null;
    // 승인번호: 발행 완료로 표시할 때만 적음(되돌리기·취소는 그대로 둠 — 무엇을 되돌렸는지 남게)
    const warnings = await applyStatus(rows, status, issuedAt, by, status === "issued" && approval ? approval : undefined);
    console.info(`[tax-invoice] status ${status} ×${rows.length}`);
    return { updated: rows.length, status, issuedAt, warnings };
  });
}

/** 판매 수수료: 공급사 정산 화면(inv:YYYY-MM)에서 발행 완료로 표시한 공급사 이름(발행 칸 줄의 partnerKey와 같은 글자) */
async function feeInvoiceIssuedNames(month: string) {
  const list = await listSupplierSettlements({ kind: "fee", period: month });
  return new Set(list.rows.filter((row) => row.invoice?.issued).map((row) => row.supplierName));
}

/**
 * '발행 완료 되돌리기'(2026-12-06 관리자 요청 "실수로 발행완료라고 해 버리면 더 이상 발행을 못 한다 — 돌릴 수 있게"):
 * 발행 칸의 줄(거래처·종류)로 되돌립니다 — recordId를 주면 그 기록(기간 한 장)만, 없으면 그 거래처·종류의 발행 완료 기록 모두.
 * 판매 수수료는 공급사 정산 화면 표시도 함께. 기록 없이 공급사 정산 화면에서만 발행 완료로 표시한 판매 수수료는 그 표시만 지웁니다(→ 아직 발행 전).
 * DB센터 표시만 바꾸고 실제로 발행한 세금계산서는 취소하지 않습니다(바로빌 발행은 '바로빌 발행 내역'에서 발행 취소). 승인번호는 기록에 그대로 남깁니다.
 */
export async function revertTaxInvoiceIssued(input: { side: unknown; month: unknown; targets: TaxInvoiceTarget[] }, by: string | null) {
  return guarded(async () => {
    const { side, month } = input;
    assertSide(side);
    assertMonth(month);
    const wanted = [...new Map(input.targets.filter((target) => TAX_INVOICE_KINDS.includes(target.kind) && target.partnerKey).map((target) => [`${taxInvoiceTargetKey(target)}\u0000${target.recordId ?? ""}`, target])).values()].slice(0, 500);
    if (wanted.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "되돌릴 세금계산서를 골라 주세요.", 400);
    const records = (await taxInvoiceRecordsReady()) ? await monthRecords(side, month) : [];
    const issuedRows = new Map<string, TaxInvoiceRecordRow>();
    const settlementOnly: string[] = [];
    let notIssued = 0;
    let settled: Set<string> | null = null;
    for (const target of wanted) {
      const matches = records.filter((row) => row.status === "issued" && row.kind === target.kind && taxBaseKey(row.partnerKey) === target.partnerKey && (!target.recordId || row.id === target.recordId));
      if (matches.length > 0) {
        for (const row of matches) issuedRows.set(row.id, row);
        continue;
      }
      if (side === "purchase" && target.kind === "commission" && !target.recordId) {
        settled ??= await feeInvoiceIssuedNames(month);
        if (settled.has(target.partnerKey)) {
          settlementOnly.push(target.partnerKey);
          continue;
        }
      }
      notIssued += 1;
    }
    const rows = [...issuedRows.values()];
    if (rows.length === 0 && settlementOnly.length === 0) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "고른 세금계산서는 발행 완료가 아니에요(이미 되돌렸거나 아직 발행 전). 화면을 새로 고쳐 확인해 주세요.", 409);
    }
    const warnings = rows.length > 0 ? await applyStatus(rows, "prepared", null, by) : [];
    let settlementReverted = 0;
    if (settlementOnly.length > 0) {
      try {
        settlementReverted = (await markFeeInvoices({ month, supplierNames: settlementOnly, issued: false }, by)).updated;
      } catch (error) {
        warnings.push(`${taxInvoiceMonthLabel(month)} 공급사 정산 화면의 발행 완료 표시는 되돌리지 못했어요: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const reverted = rows.length + settlementReverted;
    if (reverted === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", warnings[0] ?? "되돌리지 못했어요.", 409);
    const withApproval = rows.filter((row) => row.approvalNumber).length;
    console.info(`[tax-invoice] revert ${side} ${month} ${JSON.stringify({ records: rows.length, settlementOnly: settlementReverted, notIssued, withApproval })}`);
    return { reverted, records: rows.length, settlementOnly: settlementReverted, notIssued, withApproval, warnings };
  });
}

// ─── 거래처 상세(팝업) ─────────────────────────────────────────────────────────

const DETAIL_LINE_LIMIT = 1500;

function partyOfSupplier(supplier: HometaxSupplier): TaxInvoiceParty {
  return {
    businessNumber: supplier.businessNumber.replace(/\D/g, ""),
    companyName: supplier.companyName,
    ceoName: supplier.ceoName,
    address: supplier.address,
    businessType: supplier.businessType,
    businessItem: supplier.businessItem,
    email: supplier.email
  };
}

function partyOfBuyer(buyer: { businessNumber?: string; companyName?: string; name?: string; ceoName?: string; address?: string; businessType?: string; businessItem?: string; email?: string } | null | undefined): TaxInvoiceParty {
  return {
    businessNumber: String(buyer?.businessNumber ?? "").replace(/\D/g, ""),
    companyName: String(buyer?.companyName || buyer?.name || ""),
    ceoName: String(buyer?.ceoName ?? ""),
    address: String(buyer?.address ?? ""),
    businessType: String(buyer?.businessType ?? ""),
    businessItem: String(buyer?.businessItem ?? ""),
    email: String(buyer?.email ?? "")
  };
}

function detailInvoiceOf(input: { invoice: HometaxInvoice; kind: TaxInvoiceKind; receiptType: "01" | "02"; record: TaxInvoiceRecordRow | undefined; settlementIssued?: boolean; range?: DateRange | null; periods?: TaxInvoicePeriodView[] }): TaxInvoiceDetailInvoice {
  const { invoice, record } = input;
  const issued = record?.status === "issued" || Boolean(input.settlementIssued);
  return {
    kind: input.kind,
    supply: invoice.supplyTotal,
    tax: invoice.taxTotal,
    total: invoice.grossTotal,
    productGross: invoice.grossTotal - invoice.shippingTotal,
    shippingTotal: invoice.shippingTotal,
    productCount: invoice.productCount,
    items: invoice.items.map((item) => ({ ...item })),
    receiptType: input.receiptType,
    status: issued ? "issued" : record ? "prepared" : null,
    method: record ? taxInvoiceMethodOf(record.method) : null,
    recordId: record?.id ?? null,
    issuedAt: record?.issuedAt ?? null,
    approvalNumber: record?.approvalNumber ?? null,
    changed: Boolean(record && record.status !== "issued" && Number(record.totalAmount) !== invoice.grossTotal),
    range: input.range ?? null,
    periods: input.periods ?? []
  };
}

function byDate<T extends { date: string }>(list: T[]) {
  return list.sort((first, second) => (first.date < second.date ? -1 : first.date > second.date ? 1 : 0));
}

/**
 * 세금계산서 메뉴 거래처 팝업(2026-12-05 두 번째 요청 "티젠아이를 누르면 며칠에 어떤 상품을 사서, 그래서 세금계산서가 얼마이고, 양식이 이렇게 나간다"):
 *  · 매출처: 그 달 그 매출처의 판매 줄(주문일별, 과세·면세 구분 · 발행한 기간 표시 · 해외 상품 표시) + 이번에 낼 세금계산서(과세)·계산서(면세) + 발행한 기간
 *  · 매입처: 그 달 그 공급사의 판매·취소·반품(정산 장부와 같은 날짜) + 판매 수수료 계산 + 판매 수수료 세금계산서
 */
export async function getTaxInvoiceDetail(side: unknown, month: unknown, partnerKey: unknown): Promise<TaxInvoiceDetailView> {
  return guarded(async () => {
    assertSide(side);
    assertMonth(month);
    if (typeof partnerKey !== "string" || !partnerKey.trim() || partnerKey.length > 200) throw new DatabaseError("DATABASE_QUERY_FAILED", "거래처를 골라 주세요.", 400);
    const key = partnerKey;
    const [ready, settings] = await Promise.all([taxInvoiceRecordsReady(), getHometaxSettings()]);
    const records = ready ? await monthRecords(side, month) : [];
    const supplier = partyOfSupplier(settings.supplier);
    const settingsView = { vatIncluded: settings.vatIncluded, includeShipping: settings.includeShipping, commissionVatIncluded: settings.commissionVatIncluded };
    if (side === "sales") {
      const plan = await salesPlan(month, records.filter((row) => taxBaseKey(row.partnerKey) === key));
      const rows = plan.rows.filter((row) => row.baseKey === key);
      const lines = plan.data.detailLines.filter((line) => line.buyerKey === key);
      if (rows.length === 0 && lines.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `${taxInvoiceMonthLabel(month)}에 이 매출처 판매가 없어요.`, 404);
      const invoices = rows.flatMap((row) => {
        const periods = row.issued.map((item) => periodView(plan, month, row, item));
        if (row.open) return [detailInvoiceOf({ invoice: row.open.invoice, kind: row.kind, receiptType: row.open.receiptType, record: row.open.record, range: row.open.range, periods })];
        const last = row.issued.at(-1);
        const payload = last ? payloadOf(last.row) : null;
        if (!last || !payload) return [];
        return [detailInvoiceOf({ invoice: payload, kind: row.kind, receiptType: last.row.receiptType === "02" ? "02" : "01", record: last.row, range: last.range, periods })];
      });
      const issuedRanges = new Map(rows.map((row) => [row.kind, row.issued.map((item) => item.range)]));
      const shown = lines.slice(0, DETAIL_LINE_LIMIT);
      const days = new Map<string, TaxInvoiceDetailDay>();
      for (const line of shown) {
        const kind: TaxInvoiceKind = line.isTaxable ? "taxable" : "exempt";
        const day = days.get(line.saleDate) ?? { date: line.saleDate, lines: [], amount: 0, shippingFee: 0 };
        day.lines.push({
          kind,
          name: line.productName,
          orderNo: line.orderId ? orderNumberOf(line.orderId) : null,
          quantity: Math.max(0, line.orderedQuantity),
          netQuantity: Math.max(0, line.quantity),
          unitPrice: line.unitPrice,
          amount: Math.max(0, line.amount),
          shippingFee: Math.max(0, line.shippingFee),
          // 취소·반품으로 배송비를 돌려줬으면 주문 때 배송비도(2026-12-11 씽포유 — '배송비 3,500원 모두 환불')
          ...(line.shippingCharged !== line.shippingFee ? { shippingCharged: Math.max(0, line.shippingCharged) } : {}),
          issued: (issuedRanges.get(kind) ?? []).some((range) => line.saleDate >= range.from && line.saleDate <= range.to),
          overseas: Boolean(line.overseas),
          ...(line.refundHold ? { refundHold: { count: line.refundHold.count, amount: line.refundHold.amount, refunded: line.refundHold.refunded, ...(line.refundHold.withdrawnSent > 0 ? { withdrawnSent: line.refundHold.withdrawnSent } : {}) } } : {})
        });
        day.amount += Math.max(0, line.amount);
        day.shippingFee += line.shippingFee;
        days.set(line.saleDate, day);
      }
      const buyer = partyOfBuyer(plan.data.buyers.get(key) ?? rows[0]?.buyer ?? null);
      const problems = plan.data.skipped.filter((skip) => skip.buyerKey === key).flatMap((skip) => skip.reasons);
      const effective = plan.data.buyers.get(key);
      return {
        side,
        month,
        writeDate: plan.inProgress ? plan.limit.replace(/-/g, "") : plan.data.writeDate,
        supplier,
        partner: { ...buyer, key, name: buyer.companyName || key.replace(/^name:/, ""), problems: [...new Set(problems.length > 0 ? problems : effective ? hometaxBuyerProblems(effective) : [])] },
        invoices,
        days: byDate([...days.values()].map((day) => ({ ...day, shippingFee: Math.max(0, day.shippingFee) }))),
        truncated: lines.length > DETAIL_LINE_LIMIT,
        settings: settingsView,
        commission: null,
        inProgress: plan.inProgress,
        limitDate: plan.limit
      };
    }
    // 매입처(판매 수수료) — 정산서마다 만든 세금계산서는 기록에 적어 둔 내용 그대로
    const data = await purchaseCandidates(month, records);
    const candidate = data.candidates.find((item) => item.partnerKey === key);
    const skipped = data.skipped.find((item) => item.partnerName === key);
    if (!candidate && !skipped) throw new DatabaseError("DATABASE_QUERY_FAILED", `${taxInvoiceMonthLabel(month)}에 이 공급사의 판매 수수료가 없어요.`, 404);
    const supplierName = key.replace(/#.*$/, "");
    const range = { start: `${month}-01`, end: `${month}-${String(lastDayOfMonth(month)).padStart(2, "0")}` };
    const entries = (await loadLedgerEntries({ ...range, supplierName })).filter((entry) => entry.kind !== "adjust");
    const days = new Map<string, TaxInvoiceDetailDay>();
    for (const entry of entries.slice(0, DETAIL_LINE_LIMIT)) {
      const amount = entry.kind === "order" ? entry.saleAmount : -entry.returnAmount;
      const day = days.get(entry.date) ?? { date: entry.date, lines: [], amount: 0, shippingFee: 0 };
      day.lines.push({
        kind: entry.kind,
        name: entry.productName,
        orderNo: entry.orderId ? orderNumberOf(entry.orderId) : null,
        quantity: entry.quantity,
        netQuantity: entry.kind === "order" ? entry.quantity : 0,
        unitPrice: entry.unitPrice,
        amount,
        shippingFee: 0
      });
      day.amount += amount;
      days.set(entry.date, day);
    }
    const profile = candidate?.invoice.buyer;
    return {
      side,
      month,
      writeDate: candidate?.invoice.writeDate ?? `${month.replace("-", "")}${String(lastDayOfMonth(month)).padStart(2, "0")}`,
      supplier,
      partner: { ...partyOfBuyer(profile ?? { companyName: supplierName }), key, name: candidate?.partnerName ?? supplierName, problems: skipped?.reasons ?? [] },
      invoices: candidate ? [detailInvoiceOf({ invoice: candidate.invoice, kind: "commission", receiptType: candidate.receiptType, record: candidate.record, settlementIssued: candidate.settlementIssued })] : [],
      days: byDate([...days.values()]),
      truncated: entries.length > DETAIL_LINE_LIMIT,
      settings: settingsView,
      commission: candidate?.fee ? { ...candidate.fee, paid: Boolean(candidate.paid) } : null,
      inProgress: false,
      limitDate: null
    };
  });
}

// ─── 발행 기록(몇 월부터 몇 월까지) ─────────────────────────────────────────────

export type TaxInvoiceListQuery = { from?: unknown; to?: unknown; side?: unknown; kind?: unknown; status?: unknown; q?: unknown; page?: unknown; size?: unknown };

function int(value: unknown, fallback: number, min: number, max: number) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.floor(number))) : fallback;
}

/** 발행 기록 목록: 기간(달) · 매출처/매입처 · 종류 · 상태 · 검색(상호·사업자등록번호·대표자) + 달마다 합계 */
export async function listTaxInvoiceRecords(query: TaxInvoiceListQuery) {
  return guarded(async () => {
    const thisMonth = seoulDateKey().slice(0, 7);
    const to = isTaxInvoiceMonth(query.to) ? query.to : thisMonth;
    const from = isTaxInvoiceMonth(query.from) ? query.from : `${to.slice(0, 4)}-01`;
    const months = monthsBetween(from, to);
    const range = { from: months[0] ?? to, to: months[months.length - 1] ?? to };
    const ready = await taxInvoiceRecordsReady();
    // 2026-12-11: 화면이 기본 10개씩 · 페이지당 개수를 직접 넣으니(1개도) 그 값 그대로(100개까지)
    const size = int(query.size, 10, 1, 100);
    const page = int(query.page, 1, 1, 10_000);
    const empty = { ready, from: range.from, to: range.to, months: months.map((month) => ({ month, sales: { taxable: emptyTaxInvoiceTotals(), exempt: emptyTaxInvoiceTotals() }, purchase: { commission: emptyTaxInvoiceTotals() } })), items: [] as TaxInvoiceRecordView[], total: 0, page, size, totals: emptyTaxInvoiceTotals() };
    if (!ready) return empty;
    const where: SQL[] = [gte(taxInvoiceRecords.month, range.from), lte(taxInvoiceRecords.month, range.to)];
    if (TAX_INVOICE_SIDES.includes(query.side as TaxInvoiceSide)) where.push(eq(taxInvoiceRecords.side, query.side as TaxInvoiceSide));
    if (TAX_INVOICE_KINDS.includes(query.kind as TaxInvoiceKind)) where.push(eq(taxInvoiceRecords.kind, query.kind as TaxInvoiceKind));
    if (TAX_INVOICE_STATUSES.includes(query.status as TaxInvoiceStatus)) where.push(eq(taxInvoiceRecords.status, query.status as TaxInvoiceStatus));
    else where.push(ne(taxInvoiceRecords.status, "cancelled"));
    const q = typeof query.q === "string" ? query.q.trim().slice(0, 60) : "";
    if (q) {
      const pattern = `%${q.replace(/[%_]/g, "")}%`;
      const digits = q.replace(/\D/g, "");
      const textMatch = or(like(taxInvoiceRecords.partnerName, pattern), like(taxInvoiceRecords.ceoName, pattern), like(taxInvoiceRecords.partnerKey, pattern));
      where.push(digits.length >= 3 ? or(textMatch, like(taxInvoiceRecords.businessNumber, `%${digits}%`))! : textMatch!);
    }
    const condition = and(...where);
    const db = getDb();
    const [rows, counted, grouped] = await Promise.all([
      db.select().from(taxInvoiceRecords).where(condition).orderBy(desc(taxInvoiceRecords.month), asc(taxInvoiceRecords.side), asc(taxInvoiceRecords.kind), asc(taxInvoiceRecords.partnerName), asc(taxInvoiceRecords.partnerKey)).limit(size).offset((page - 1) * size),
      db.select({
        count: sql<number>`count(*)`,
        issued: sql<number>`sum(case when ${taxInvoiceRecords.status} = 'issued' then 1 else 0 end)`,
        prepared: sql<number>`sum(case when ${taxInvoiceRecords.status} = 'prepared' then 1 else 0 end)`,
        supply: sql<number>`coalesce(sum(${taxInvoiceRecords.supplyAmount}), 0)`,
        tax: sql<number>`coalesce(sum(${taxInvoiceRecords.taxAmount}), 0)`,
        total: sql<number>`coalesce(sum(${taxInvoiceRecords.totalAmount}), 0)`
      }).from(taxInvoiceRecords).where(condition),
      db.select({
        month: taxInvoiceRecords.month,
        side: taxInvoiceRecords.side,
        kind: taxInvoiceRecords.kind,
        count: sql<number>`count(*)`,
        issued: sql<number>`sum(case when ${taxInvoiceRecords.status} = 'issued' then 1 else 0 end)`,
        prepared: sql<number>`sum(case when ${taxInvoiceRecords.status} = 'prepared' then 1 else 0 end)`,
        supply: sql<number>`coalesce(sum(${taxInvoiceRecords.supplyAmount}), 0)`,
        tax: sql<number>`coalesce(sum(${taxInvoiceRecords.taxAmount}), 0)`,
        total: sql<number>`coalesce(sum(${taxInvoiceRecords.totalAmount}), 0)`
      }).from(taxInvoiceRecords).where(condition).groupBy(taxInvoiceRecords.month, taxInvoiceRecords.side, taxInvoiceRecords.kind)
    ]);
    const number = (value: unknown) => Number(value) || 0;
    const totalsRow = (row: { count: unknown; issued: unknown; prepared: unknown; supply: unknown; tax: unknown; total: unknown } | undefined): TaxInvoiceMonthTotals => ({
      count: number(row?.count), issued: number(row?.issued), prepared: number(row?.prepared), supply: number(row?.supply), tax: number(row?.tax), total: number(row?.total)
    });
    const monthRows = months.map((month) => {
      const of = (side: string, kind: string) => totalsRow(grouped.find((row) => row.month === month && row.side === side && row.kind === kind));
      return { month, sales: { taxable: of("sales", "taxable"), exempt: of("sales", "exempt") }, purchase: { commission: of("purchase", "commission") } };
    }).reverse();
    return { ...empty, months: monthRows, items: rows.map(view), total: number(counted[0]?.count), totals: totalsRow(counted[0]) };
  });
}

export const TAX_INVOICE_LABELS = TAX_INVOICE_KIND_LABELS;

// ─── 바로빌로 발행(2026-12-10 바로빌 — services/barobill-issue.ts)이 쓰는 도우미 ─────────────────────────
// 운영 서버(BAROBILL_ENV=live) 발행만 이 표에 남깁니다(method "barobill"). 시험 서버 발행은 기록을 바꾸지 않습니다.
export type TaxInvoiceCandidate = Candidate;
export const TAX_INVOICE_NOT_READY = NOT_READY;

/** 그 달 기록(취소 뺌) — 044 표가 없으면 빈 목록 */
export function taxInvoiceMonthRecords(side: TaxInvoiceSide, month: string) {
  return monthRecords(side, month);
}

export const taxInvoiceRecordKey = recordKey;

/**
 * 바로빌로 보낼 세금계산서를 기록(발행 전 · method barobill) — 다시 쓸 기록(같은 거래처·종류의 발행 전)은 새 기간·금액·내용으로 고쳐 쓰고,
 * 같은 거래처·종류의 다른 발행 전 기록(예전 기간)은 취소로 정리합니다(바로빌에 살아 있는 발행이 없을 때만 — 부르는 쪽이 확인).
 */
export async function saveBarobillTaxInvoiceRecord(side: TaxInvoiceSide, month: string, candidate: Candidate, batchId: string, by: string | null, staleIds: string[] = []): Promise<TaxInvoiceRecordRow> {
  const db = getDb();
  const now = nowIso();
  const existing = candidate.record;
  const values = {
    batchId,
    partnerKey: candidate.partnerKey.slice(0, 200),
    partnerName: candidate.partnerName.slice(0, 120),
    businessNumber: candidate.businessNumber,
    ceoName: candidate.ceoName,
    email: candidate.email,
    writeDate: candidate.invoice.writeDate,
    receiptType: candidate.receiptType,
    supplyAmount: Math.round(candidate.supply),
    taxAmount: Math.round(candidate.tax),
    totalAmount: Math.round(candidate.total),
    itemSummary: candidate.itemSummary,
    status: "prepared",
    method: "barobill",
    fileName: null,
    payload: JSON.stringify(candidate.invoice),
    updatedAt: now,
    updatedBy: by
  };
  if (staleIds.length > 0) {
    await db.update(taxInvoiceRecords).set({ status: "cancelled", updatedAt: now, updatedBy: by }).where(and(inArray(taxInvoiceRecords.id, staleIds), eq(taxInvoiceRecords.status, "prepared")));
  }
  if (existing) {
    await db.update(taxInvoiceRecords).set(values).where(eq(taxInvoiceRecords.id, existing.id));
    return { ...existing, ...values };
  }
  const row = { id: randomUUID(), side, kind: candidate.kind, month, createdAt: now, createdBy: by, approvalNumber: null, issuedAt: null, ...values };
  await db.insert(taxInvoiceRecords).values(row);
  const [saved] = await db.select().from(taxInvoiceRecords).where(eq(taxInvoiceRecords.id, row.id));
  if (!saved) throw new DatabaseError("DATABASE_QUERY_FAILED", "세금계산서 기록을 남기지 못했어요.", 500);
  return saved;
}

/** 기록 상태 바꾸기(바로빌 발행·취소·상태 확인) — 판매 수수료는 공급사 정산 화면 표시도 같이(applyStatus) */
export async function markTaxInvoiceRecords(rows: TaxInvoiceRecordRow[], status: TaxInvoiceStatus, issuedAt: string | null, by: string | null, approvalNumber?: string | null) {
  if (rows.length === 0) return [] as string[];
  return applyStatus(rows, status, issuedAt, by, approvalNumber);
}

/** 기록 읽기(바로빌 상태 확인이 승인번호를 적을 때) */
export async function taxInvoiceRecordsById(ids: string[]) {
  if (ids.length === 0 || !(await taxInvoiceRecordsReady())) return [] as TaxInvoiceRecordRow[];
  return getDb().select().from(taxInvoiceRecords).where(inArray(taxInvoiceRecords.id, ids));
}

/** 기록에 적어 둔 발행 내용(그때 바로빌로 낸 세금계산서 그대로) — 수정세금계산서의 당초분(2026-12-11) */
export function taxInvoiceRecordInvoice(row: TaxInvoiceRecordRow) {
  return payloadOf(row);
}

/**
 * 수정세금계산서(2026-12-11): 발행한 기록의 그 기간(매출처)·그 달(매입처 판매 수수료)을 지금 판매·지금 거래처 정보로 다시 계산한 세금계산서.
 * invoice = 다시 계산한 세금계산서(없으면 null) · empty = 그 기간 판매가 모두 취소·반품돼 지금 판매가 0원(공급받는자 정보가 모자라 못 만든 것과 가름 —
 * 같은 날 씽포유: 100% 환불한 주문은 '지금 0원 · 차이 −당초 금액'으로). 정산서 판매 수수료는 기록 내용 그대로(다시 계산하지 않음).
 */
export async function taxInvoiceCurrentFor(record: TaxInvoiceRecordRow): Promise<{ invoice: HometaxInvoice | null; empty: boolean; events: BarobillCsEvent[] }> {
  const side: TaxInvoiceSide = record.side === "purchase" ? "purchase" : "sales";
  const records = await monthRecords(side, record.month);
  if (side === "sales") {
    const plan = await salesPlan(record.month, records);
    for (const row of plan.rows) {
      if (row.kind !== record.kind) continue;
      const hit = [...row.issued, ...row.prepared].find((item) => item.row.id === record.id);
      if (!hit) continue;
      const picked = rangeLines(row.lines, hit.range);
      // 그 기간 판매 줄의 처리한 취소·반품 — 수정세금계산서 작성일자 기본값(2026-12-11 관리자 결정: 달을 넘긴 취소·반품은 주문한 달에서 빼고, 이미 냈으면 수정세금계산서)
      const events: BarobillCsEvent[] = picked.flatMap((line) => line.csEvents ?? []);
      const invoice = rangeInvoice(plan.data, record.month, row.kind, row.baseKey, row.lines, hit.range);
      if (invoice) return { invoice, empty: false, events };
      // 못 만든 까닭: 판매가 남아 있는데 공급받는자 정보가 모자라면 empty 아님
      const built = picked.length > 0 ? buildHometaxInvoices({ month: record.month, lines: picked, buyers: plan.data.buyers, settings: plan.data.settings }) : null;
      const skipped = built?.skipped.some((skip) => skip.kind === row.kind && skip.buyerKey === row.baseKey) ?? false;
      return { invoice: null, empty: !skipped, events };
    }
    return { invoice: null, empty: false, events: [] };
  }
  const data = await purchaseCandidates(record.month, records);
  const invoice = data.candidates.find((candidate) => candidate.kind === record.kind && candidate.partnerKey === record.partnerKey)?.invoice ?? null;
  return { invoice, empty: false, events: [] };
}
