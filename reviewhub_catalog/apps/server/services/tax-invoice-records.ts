// 세금계산서 메뉴(2026-12-05 관리자 요청 "세금계산서 발행을 원클릭으로 — 매월 초 매출처(면세·과세)와 판매 수수료를 받는 매입처 세금계산서를 한 번에,
// 위에 매출처·매입처, 버튼을 누르면 발행, 기록, 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에 — 정산 메뉴 밑에").
//
// 발행 = 그 달 거래처마다 세금계산서를 정해 기록(migration 044 tax_invoice_records)하고 홈택스 일괄발급 엑셀을 만듭니다(같은 버튼 한 번).
//  · 매출처(셀러): 발주오라 판매 줄로 매출처별 월 합계 — 과세 상품 = 세금계산서(과세), 면세 상품 = 계산서(면세) (예전 '세금계산서 신고'와 같은 계산)
//  · 매입처(공급사): 판매수수료 방식 공급사의 한 달 판매 수수료 = 판매 수수료 세금계산서(과세) — 입금 확인 = 영수(01), 아직 = 청구(02)
// 국세청으로 바로 보내는 자동 발행은 전자세금계산서 대행사(팝빌·바로빌 등) 계정·API 키·공동인증서가 있어야 해서 아직 하지 않습니다 —
// 지금은 엑셀을 홈택스 › 전자(세금)계산서 › 발급 › 일괄발급에 올린 뒤 '발행 완료로 표시'(그 날짜가 기록에 남음).
// 같은 달 같은 거래처를 다시 누르면 아직 발행 전인 줄은 새 금액으로 고쳐 쓰고, 발행 완료한 줄은 건드리지 않습니다.
// 044 표가 없으면(운영 배포 전 미리보기 — 운영 DB를 같이 씀) 보기만 되고 발행·기록은 "운영 배포 후" 안내.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, like, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { HOMETAX_MAX_ROWS, hometaxRowCells, hometaxSupplierProblems, type HometaxInvoice } from "@repo/shared/baljuora-sales";
import { commissionInvoiceAmounts, seoulDateKey } from "@repo/shared/supplier-portal";
import {
  emptyTaxInvoiceTotals,
  isTaxInvoiceMonth,
  monthsBetween,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_KINDS,
  TAX_INVOICE_SIDES,
  TAX_INVOICE_STATUSES,
  taxInvoiceMonthLabel,
  type TaxInvoiceKind,
  type TaxInvoiceMonthTotals,
  type TaxInvoiceRecordView,
  type TaxInvoiceSide,
  type TaxInvoiceStatus
} from "@repo/shared/tax-invoice-records";
import { DatabaseError, getDb } from "../_core/db";
import { taxInvoiceRecords, type TaxInvoiceRecordRow } from "../db/schema";
import { commissionInvoiceFor, getHometaxSettings, hometaxInvoicesFor, hometaxWorkbook, listSupplierSettlements, markFeeInvoices } from "./baljuora-sales";
import { supplierTaxProfiles } from "./supplier-settlement";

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

// ─── 이번 달(발행할 것) ────────────────────────────────────────────────────────

type Candidate = {
  kind: TaxInvoiceKind;
  partnerKey: string;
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
  invoice: HometaxInvoice;
};

type MonthCandidates = {
  writeDate: string | null;
  supplierProblems: string[];
  candidates: Candidate[];
  skipped: Array<{ partnerName: string; kind: TaxInvoiceKind; total: number; reasons: string[] }>;
  lineCount: number | null;
};

async function salesCandidates(month: string): Promise<MonthCandidates> {
  const data = await hometaxInvoicesFor(month);
  const toCandidate = (invoice: HometaxInvoice): Candidate => ({
    kind: invoice.kind,
    partnerKey: invoice.buyerKey,
    partnerName: invoice.buyer.companyName || invoice.buyer.name || invoice.buyerKey,
    businessNumber: invoice.buyer.businessNumber || null,
    ceoName: invoice.buyer.ceoName || null,
    email: invoice.buyer.email || null,
    supply: invoice.supplyTotal,
    tax: invoice.taxTotal,
    total: invoice.grossTotal,
    itemSummary: itemSummaryOf(invoice),
    receiptType: data.settings.receiptType,
    invoice
  });
  return {
    writeDate: data.writeDate,
    supplierProblems: hometaxSupplierProblems(data.settings.supplier),
    candidates: [...data.taxable.map(toCandidate), ...data.exempt.map(toCandidate)],
    skipped: data.skipped.map((skip) => ({ partnerName: skip.buyerName, kind: skip.kind, total: skip.grossTotal, reasons: skip.reasons })),
    lineCount: data.lineCount
  };
}

async function purchaseCandidates(month: string): Promise<MonthCandidates> {
  const [hometax, profiles, list] = await Promise.all([getHometaxSettings(), supplierTaxProfiles(), listSupplierSettlements({ kind: "fee", period: month })]);
  const candidates: Candidate[] = [];
  const skipped: MonthCandidates["skipped"] = [];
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
      invoice
    });
  }
  return {
    writeDate: list.invoice?.writeDate ? list.invoice.writeDate.replace(/-/g, "") : null,
    supplierProblems: hometaxSupplierProblems(hometax.supplier),
    candidates,
    skipped,
    lineCount: null
  };
}

function candidatesFor(side: TaxInvoiceSide, month: string) {
  return side === "sales" ? salesCandidates(month) : purchaseCandidates(month);
}

const recordKey = (kind: string, partnerKey: string) => `${kind}\u0000${partnerKey}`;

async function monthRecords(side: TaxInvoiceSide, month: string) {
  if (!(await taxInvoiceRecordsReady())) return [];
  return getDb().select().from(taxInvoiceRecords)
    .where(and(eq(taxInvoiceRecords.side, side), eq(taxInvoiceRecords.month, month), ne(taxInvoiceRecords.status, "cancelled")))
    .orderBy(asc(taxInvoiceRecords.partnerName));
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

/** 세금계산서 메뉴의 '이번 달 발행' 칸: 그 달 거래처마다 낼 세금계산서 + 이미 남긴 기록(발행 전·발행 완료) + 엑셀 묶음. */
export async function getTaxInvoiceMonth(side: unknown, month: unknown) {
  return guarded(async () => {
    assertSide(side);
    assertMonth(month);
    const [ready, data] = await Promise.all([taxInvoiceRecordsReady(), candidatesFor(side, month)]);
    const records = ready ? await monthRecords(side, month) : [];
    const byKey = new Map(records.map((row) => [recordKey(row.kind, row.partnerKey), row]));
    const items = data.candidates.map((candidate) => {
      const record = byKey.get(recordKey(candidate.kind, candidate.partnerKey));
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
        // 기록한 뒤 판매가 바뀌었으면(취소·반품) 다시 발행 버튼을 누르면 새 금액으로(발행 전 줄만)
        changed: Boolean(record && record.status !== "issued" && Number(record.totalAmount) !== candidate.total),
        settlementIssued: Boolean(candidate.settlementIssued),
        recordId: record?.id ?? null,
        issuedAt: record?.issuedAt ?? null
      };
    });
    // 기록에는 있는데 지금 계산에는 없는 거래처(판매가 모두 취소되는 등) — 기록은 그대로 보여 줌
    const seen = new Set(items.map((item) => recordKey(item.kind, item.partnerKey)));
    const orphans = records.filter((row) => !seen.has(recordKey(row.kind, row.partnerKey))).map(view);
    const kinds = side === "sales" ? (["taxable", "exempt"] as const) : (["commission"] as const);
    const byKind = Object.fromEntries(kinds.map((kind) => [kind, totalsOf(items.filter((item) => item.kind === kind))])) as Partial<Record<TaxInvoiceKind, TaxInvoiceMonthTotals>>;
    // 엑셀 묶음(같은 버튼 한 번): 최근 것부터, 종류·파일 수
    const batches = [...new Map(records.map((row) => [row.batchId, row])).values()]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 6)
      .map((row) => {
        const rows = records.filter((record) => record.batchId === row.batchId);
        return { id: row.batchId, createdAt: row.createdAt, createdBy: row.createdBy, files: batchFiles(rows), count: rows.length, issued: rows.filter((record) => record.status === "issued").length };
      });
    return {
      ready,
      side,
      month,
      writeDate: data.writeDate,
      supplierProblems: data.supplierProblems,
      lineCount: data.lineCount,
      items,
      orphans,
      skipped: data.skipped,
      totals: totalsOf(items),
      byKind,
      pending: items.filter((item) => item.status !== "issued").length,
      batches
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

/**
 * '세금계산서 발행'(원클릭): 그 달 아직 발행하지 않은 거래처의 세금계산서를 모두 기록하고(같은 묶음 id) 홈택스 엑셀 묶음을 돌려줍니다.
 * 발행 완료한 거래처(이 메뉴 또는 공급사 정산 화면)는 건너뛰고, 공급받는자 정보가 모자란 거래처는 빼고 알려 줍니다.
 */
export async function issueTaxInvoiceMonth(side: unknown, month: unknown, by: string | null) {
  return guarded(async () => {
    assertSide(side);
    assertMonth(month);
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    if (month > seoulDateKey().slice(0, 7)) throw new DatabaseError("DATABASE_QUERY_FAILED", "아직 오지 않은 달은 발행할 수 없어요.", 400);
    const data = await candidatesFor(side, month);
    if (data.supplierProblems.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `공급자(두고푸드) 정보를 먼저 채워 주세요: ${data.supplierProblems.join(", ")}`, 400);
    const records = await monthRecords(side, month);
    const byKey = new Map(records.map((row) => [recordKey(row.kind, row.partnerKey), row]));
    const alreadyIssued: string[] = [];
    const todo: Array<{ candidate: Candidate; existing: TaxInvoiceRecordRow | undefined }> = [];
    for (const candidate of data.candidates) {
      const existing = byKey.get(recordKey(candidate.kind, candidate.partnerKey));
      if (existing?.status === "issued" || candidate.settlementIssued) {
        alreadyIssued.push(candidate.partnerName);
        continue;
      }
      todo.push({ candidate, existing });
    }
    if (todo.length === 0) {
      const reason = data.candidates.length === 0
        ? data.skipped.length > 0 ? `공급받는자 정보가 모자란 거래처만 있어요(${data.skipped.slice(0, 3).map((skip) => skip.partnerName).join(", ")}${data.skipped.length > 3 ? " 외" : ""}).` : `${taxInvoiceMonthLabel(month)}에 낼 세금계산서가 없어요(판매·수수료 없음).`
        : `${taxInvoiceMonthLabel(month)} 세금계산서는 모두 발행 완료했어요.`;
      throw new DatabaseError("DATABASE_QUERY_FAILED", reason, 409);
    }
    const batchId = randomUUID();
    const now = nowIso();
    const db = getDb();
    const statements = todo.map(({ candidate, existing }) => {
      const values = {
        batchId,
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
      return existing
        ? db.update(taxInvoiceRecords).set(values).where(eq(taxInvoiceRecords.id, existing.id))
        : db.insert(taxInvoiceRecords).values({ id: randomUUID(), side, kind: candidate.kind, month, partnerKey: candidate.partnerKey.slice(0, 200), createdAt: now, createdBy: by, ...values });
    });
    await db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
    const kinds = Object.fromEntries(TAX_INVOICE_KINDS.map((kind) => [kind, todo.filter((entry) => entry.candidate.kind === kind).length])) as Record<TaxInvoiceKind, number>;
    console.info(`[tax-invoice] issue ${side} ${month} ${JSON.stringify({ batch: batchId.slice(0, 8), ...kinds, already: alreadyIssued.length, skipped: data.skipped.length })}`);
    return {
      batch: {
        id: batchId,
        side,
        month,
        createdAt: now,
        count: todo.length,
        kinds,
        totals: totalsOf(todo.map(({ candidate }) => ({ supply: candidate.supply, tax: candidate.tax, total: candidate.total, status: "prepared" as const }))),
        files: batchFiles(todo.map(({ candidate }) => ({ kind: candidate.kind, partnerName: candidate.partnerName })))
      },
      alreadyIssued,
      skipped: data.skipped
    };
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
      try {
        const invoice = JSON.parse(row.payload ?? "null") as HometaxInvoice | null;
        if (!invoice || !Array.isArray(invoice.items)) return [];
        return [hometaxRowCells(sheetKind, invoice, settings.supplier, row.receiptType === "02" ? "02" : row.receiptType === "01" ? "01" : settings.receiptType)];
      } catch {
        return [];
      }
    });
    if (cells.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "기록에서 엑셀 내용을 읽지 못했어요. 이 달을 다시 발행해 주세요.", 409);
    const bytes = await hometaxWorkbook(sheetKind, cells);
    return { bytes, filename: fileNameOf(kind as TaxInvoiceKind, slice[0]!.month, index, parts), count: cells.length };
  });
}

/**
 * 홈택스에서 발행한 뒤 '발행 완료로 표시'(issued — 오늘 날짜) · '발행 전으로 되돌리기'(prepared) · '취소'(cancelled).
 * 매입처(판매 수수료)는 공급사 정산 화면·공급사 센터의 세금계산서 표시(inv:YYYY-MM)도 같이 바꿉니다.
 */
export async function setTaxInvoiceStatus(input: { ids: string[]; status: unknown; issuedAt?: string | null }, by: string | null) {
  return guarded(async () => {
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    const status = input.status as TaxInvoiceStatus;
    if (!TAX_INVOICE_STATUSES.includes(status)) throw new DatabaseError("DATABASE_QUERY_FAILED", "바꿀 상태를 확인해 주세요.", 400);
    const ids = [...new Set(input.ids.filter((id) => typeof id === "string" && id))].slice(0, 500);
    if (ids.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "바꿀 세금계산서를 골라 주세요.", 400);
    const db = getDb();
    const rows = await db.select().from(taxInvoiceRecords).where(inArray(taxInvoiceRecords.id, ids));
    if (rows.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "세금계산서 기록을 찾지 못했어요.", 404);
    const issuedAt = status === "issued" ? (input.issuedAt && /^\d{4}-\d{2}-\d{2}$/.test(input.issuedAt) ? input.issuedAt : seoulDateKey()) : null;
    const now = nowIso();
    await db.update(taxInvoiceRecords).set({ status, issuedAt, updatedAt: now, updatedBy: by }).where(inArray(taxInvoiceRecords.id, rows.map((row) => row.id)));
    // 판매 수수료: 공급사 정산 화면·공급사 센터 표시도 같이(그 화면이 정산 시작 전 달이면 막아서 알림만)
    const warnings: string[] = [];
    if (status !== "cancelled") {
      const byMonth = new Map<string, string[]>();
      for (const row of rows.filter((item) => item.side === "purchase" && item.kind === "commission")) byMonth.set(row.month, [...(byMonth.get(row.month) ?? []), row.partnerKey]);
      for (const [month, supplierNames] of byMonth) {
        try {
          await markFeeInvoices({ month, supplierNames, issued: status === "issued" }, by);
        } catch (error) {
          warnings.push(`${taxInvoiceMonthLabel(month)} 공급사 정산 화면 표시는 바꾸지 못했어요: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    console.info(`[tax-invoice] status ${status} ×${rows.length}`);
    return { updated: rows.length, status, issuedAt, warnings };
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
    const size = int(query.size, 20, 5, 100);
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
      db.select().from(taxInvoiceRecords).where(condition).orderBy(desc(taxInvoiceRecords.month), asc(taxInvoiceRecords.side), asc(taxInvoiceRecords.kind), asc(taxInvoiceRecords.partnerName)).limit(size).offset((page - 1) * size),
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
