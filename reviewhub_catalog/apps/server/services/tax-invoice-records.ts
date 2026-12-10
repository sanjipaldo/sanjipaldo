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
//
// 같은 날 두 번째 요청("한 사업자가 과세·면세를 다 샀으면 줄이 하나 더 · 전체 선택(체크) · 단건 발행·일괄 처리 · 티젠아이를 누르면 팝업으로
// 며칠에 무엇을 샀고 세금계산서가 얼마이고 양식이 이렇게 나간다 · 클로브(MCP 연결됨)를 통해 발행 · 면세 계산서든 과세 세금계산서든"):
//  · 발행 = 고른 것만(targets) · 발행 방법(channel) clobe = '클로브 발행 대기'로 기록 + 서명 요청 링크(services/tax-invoice-clobe.ts) /
//    hometax = 예전처럼 홈택스 엑셀. 클로브 실제 발행은 관리자가 연결한 Claude가 클로브 미리보기 → 관리자 확인 → 발행(DB센터 서버는 클로브를 부를 수 없음).
//  · 거래처 상세(getTaxInvoiceDetail): 날짜별 판매 줄·금액 계산·세금계산서 양식 미리보기용 공급자/공급받는자/품목.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, like, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { HOMETAX_MAX_ROWS, hometaxBuyerProblems, hometaxRowCells, hometaxSupplierProblems, lastDayOfMonth, truncateHometax, type HometaxInvoice, type HometaxSupplier } from "@repo/shared/baljuora-sales";
import { orderNumberOf } from "@repo/shared/supplier-invoice";
import { COMMISSION_INVOICE_ITEM, commissionInvoiceAmounts, seoulDateKey } from "@repo/shared/supplier-portal";
import {
  clobeItemsOf,
  clobePurposeType,
  clobeTaxationType,
  emptyTaxInvoiceTotals,
  isTaxApprovalNumber,
  isTaxInvoiceMonth,
  monthsBetween,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_KINDS,
  TAX_INVOICE_SIDES,
  TAX_INVOICE_STATUSES,
  taxInvoiceMethodOf,
  taxInvoiceMonthLabel,
  taxInvoiceStatusText,
  taxInvoiceTargetKey,
  taxWriteDateIso,
  type ClobeInvoiceInput,
  type ClobeReceiverEntity,
  type TaxInvoiceChannel,
  type TaxInvoiceDetailDay,
  type TaxInvoiceDetailInvoice,
  type TaxInvoiceDetailView,
  type TaxInvoiceKind,
  type TaxInvoiceMethod,
  type TaxInvoiceMonthTotals,
  type TaxInvoiceParty,
  type TaxInvoiceRecordView,
  type TaxInvoiceSide,
  type TaxInvoiceStatus,
  type TaxInvoiceTarget
} from "@repo/shared/tax-invoice-records";
import { DatabaseError, getDb } from "../_core/db";
import { taxInvoiceRecords, type TaxInvoiceRecordRow } from "../db/schema";
import { commissionInvoiceFor, getHometaxSettings, hometaxInvoicesFor, hometaxPartnerDetail, hometaxWorkbook, listSupplierSettlements, markFeeInvoices, patchSupplierStatement, statementContextFor } from "./baljuora-sales";
import { loadLedgerEntries, supplierTaxProfiles } from "./supplier-settlement";
import { CLOBE_DONE_EXTRA_HOURS, CLOBE_DONE_PATH, CLOBE_REQUEST_HOURS, CLOBE_REQUEST_PATH, clobeLinkBase, createClobeToken, readClobeToken } from "./tax-invoice-clobe";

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
    approvalNumber: row.approvalNumber ?? null,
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
  // 매입처: 판매 수수료 계산(팝업 '이렇게 계산했어요')
  fee?: { saleAmount: number; returnAmount: number; netAmount: number; rate: number; commission: number };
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
      fee: { saleAmount: row.saleAmount, returnAmount: row.returnAmount, netAmount: row.netAmount, rate: row.commissionRate, commission: row.commission },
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
        // 발행 방법(클로브·홈택스 엑셀) · 국세청 승인번호(클로브 완료 링크·직접 적음)
        method: record ? taxInvoiceMethodOf(record.method) : null,
        approvalNumber: record?.approvalNumber ?? null,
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
    // 묶음(같은 버튼 한 번): 최근 것부터 — 홈택스 엑셀 묶음은 파일 다시 받기, 클로브 묶음은 요청 링크 다시 만들기·발행 완료 표시
    const batchHeads = [...new Map(records.map((row) => [row.batchId, row])).values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    const batches = batchHeads
      .filter((row) => taxInvoiceMethodOf(row.method) === "hometax_file")
      .slice(0, 6)
      .map((row) => {
        const rows = records.filter((record) => record.batchId === row.batchId);
        return { id: row.batchId, createdAt: row.updatedAt, createdBy: row.updatedBy ?? row.createdBy, files: batchFiles(rows), count: rows.length, issued: rows.filter((record) => record.status === "issued").length };
      });
    const clobeBatches = batchHeads
      .filter((row) => taxInvoiceMethodOf(row.method) === "clobe")
      .slice(0, 6)
      .map((row) => {
        const rows = records.filter((record) => record.batchId === row.batchId);
        return {
          id: row.batchId,
          createdAt: row.updatedAt,
          createdBy: row.updatedBy ?? row.createdBy,
          count: rows.length,
          issued: rows.filter((record) => record.status === "issued").length,
          prepared: rows.filter((record) => record.status === "prepared").map((record) => record.id),
          total: rows.reduce((sum, record) => sum + (Number(record.totalAmount) || 0), 0)
        };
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
      batches,
      clobeBatches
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

export type IssueOptions = {
  /** clobe = 클로브 발행 요청(기록 + 서명 링크) · hometax = 홈택스 일괄발급 엑셀(기본, 예전과 같음) */
  channel?: TaxInvoiceChannel;
  /** 고른 것만(체크·단건). 비우면 그 달 아직 발행하지 않은 것 모두(원클릭) */
  targets?: TaxInvoiceTarget[] | null;
  /** 관리자가 연 화면 주소(클로브 요청 링크 앞부분 — 운영은 늘 doogofood.site) */
  origin?: string | null;
};

/**
 * '세금계산서 발행': 그 달 아직 발행하지 않은 거래처(또는 고른 것만)의 세금계산서를 기록하고(같은 묶음 id)
 *  · 홈택스 엑셀: 홈택스 일괄발급 엑셀 묶음을 돌려줌(화면이 바로 내려받음)
 *  · 클로브: '클로브 발행 대기'로 기록하고 Claude에게 보낼 서명 요청 링크를 돌려줌(Claude가 클로브 미리보기 → 확인 → 발행 → 완료 링크)
 * 발행 완료한 거래처(이 메뉴 또는 공급사 정산 화면)는 건너뛰고, 공급받는자 정보가 모자란 거래처는 빼고 알려 줍니다.
 */
export async function issueTaxInvoiceMonth(side: unknown, month: unknown, by: string | null, options: IssueOptions = {}) {
  return guarded(async () => {
    assertSide(side);
    assertMonth(month);
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    if (month > seoulDateKey().slice(0, 7)) throw new DatabaseError("DATABASE_QUERY_FAILED", "아직 오지 않은 달은 발행할 수 없어요.", 400);
    const channel: TaxInvoiceChannel = options.channel === "clobe" ? "clobe" : "hometax";
    const data = await candidatesFor(side, month);
    if (data.supplierProblems.length > 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `공급자(두고푸드) 정보를 먼저 채워 주세요: ${data.supplierProblems.join(", ")}`, 400);
    const records = await monthRecords(side, month);
    const byKey = new Map(records.map((row) => [recordKey(row.kind, row.partnerKey), row]));
    // 고른 것만: 이번 계산에 없는 것(판매가 바뀌었거나 정보가 모자라 빠진 거래처)은 notFound로 알림
    const wanted = options.targets && options.targets.length > 0 ? new Set(options.targets.map((target) => taxInvoiceTargetKey(target))) : null;
    const pool = wanted ? data.candidates.filter((candidate) => wanted.has(taxInvoiceTargetKey(candidate))) : data.candidates;
    const notFound = wanted ? [...wanted].filter((key) => !pool.some((candidate) => taxInvoiceTargetKey(candidate) === key)).length : 0;
    const alreadyIssued: string[] = [];
    const todo: Array<{ candidate: Candidate; existing: TaxInvoiceRecordRow | undefined }> = [];
    for (const candidate of pool) {
      const existing = byKey.get(recordKey(candidate.kind, candidate.partnerKey));
      if (existing?.status === "issued" || candidate.settlementIssued) {
        alreadyIssued.push(candidate.partnerName);
        continue;
      }
      todo.push({ candidate, existing });
    }
    if (todo.length === 0) {
      const reason = wanted
        ? pool.length === 0 ? "고른 세금계산서를 이번 계산에서 찾지 못했어요(판매가 바뀌었을 수 있어요). 화면을 새로 고친 뒤 다시 골라 주세요." : "고른 세금계산서는 모두 발행 완료했어요."
        : data.candidates.length === 0
          ? data.skipped.length > 0 ? `공급받는자 정보가 모자란 거래처만 있어요(${data.skipped.slice(0, 3).map((skip) => skip.partnerName).join(", ")}${data.skipped.length > 3 ? " 외" : ""}).` : `${taxInvoiceMonthLabel(month)}에 낼 세금계산서가 없어요(판매·수수료 없음).`
          : `${taxInvoiceMonthLabel(month)} 세금계산서는 모두 발행 완료했어요.`;
      throw new DatabaseError("DATABASE_QUERY_FAILED", reason, 409);
    }
    const batchId = randomUUID();
    const now = nowIso();
    const db = getDb();
    const method: TaxInvoiceMethod = channel === "clobe" ? "clobe" : "hometax_file";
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
        method,
        fileName: method === "clobe" ? null : fileNameOf(candidate.kind, month),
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
    const totals = totalsOf(todo.map(({ candidate }) => ({ supply: candidate.supply, tax: candidate.tax, total: candidate.total, status: "prepared" as const })));
    console.info(`[tax-invoice] issue ${side} ${month} ${JSON.stringify({ batch: batchId.slice(0, 8), channel, picked: wanted ? wanted.size : null, ...kinds, already: alreadyIssued.length, skipped: data.skipped.length, notFound })}`);
    const request = channel === "clobe" ? clobeRequestLink(batchId, options.origin, { side, month, count: todo.length, total: totals.total }) : null;
    return {
      batch: {
        id: batchId,
        side,
        month,
        channel,
        createdAt: now,
        count: todo.length,
        kinds,
        totals,
        files: channel === "clobe" ? [] : batchFiles(todo.map(({ candidate }) => ({ kind: candidate.kind, partnerName: candidate.partnerName })))
      },
      request,
      alreadyIssued,
      notFound,
      skipped: data.skipped
    };
  });
}

// ── 정산서마다 판매 수수료 세금계산서(2026-12-07 '정산서 발급' 창 — 정산서 발급 → 메일 → 판매 수수료 세금계산서) ─────────────
// 판매수수료 공급사의 발급한 정산서 하나 = 판매 수수료 세금계산서 하나(두고푸드 → 공급사, 과세). 작성일자 = 정산서 끝날, 청구(02).
// 기록은 같은 표(tax_invoice_records, 매입처·판매 수수료)에 거래처 열쇠 "<공급사>#<정산 기록 열쇠>"로 따로 두어 그 달 월 합산 기록과 섞이지 않고,
// 이 세금계산서로 청구한 판매 날짜는 월 판매 수수료(수수료 탭·청구 메일·세금계산서 메뉴 매입처)에서 뺍니다. 이미 월 청구한 달의 날짜는 처음부터 넣지 않습니다.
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
  input: { kind: "weekly" | "monthly" | "daily"; period: string; supplierName: string; channel: "clobe" | "hometax"; origin?: string | null },
  by: string | null
) {
  return guarded(async () => {
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    const { context, view, statement } = await statementContextFor(input);
    if (!statement) throw new DatabaseError("DATABASE_QUERY_FAILED", "먼저 정산서를 발급해 주세요.", 400);
    if (context.settings.type !== "commission") throw new DatabaseError("DATABASE_QUERY_FAILED", "판매수수료 공급사만 판매 수수료 세금계산서를 발행해요.", 400);
    if (statement.fee) throw new DatabaseError("DATABASE_QUERY_FAILED", "이 정산서의 판매 수수료 세금계산서를 이미 만들었어요.", 409);
    const fee = view.fee;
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
    const method: TaxInvoiceMethod = input.channel === "clobe" ? "clobe" : "hometax_file";
    await getDb().insert(taxInvoiceRecords).values({
      id,
      batchId,
      side: "purchase",
      kind: "commission",
      month,
      partnerKey: statementPartnerKey(context.supplierName, context.recordKey),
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
      fileName: method === "clobe" ? null : fileNameOf("commission", month),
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
      history: [...current.history, { at: now, by: by ? by.slice(0, 120) : null, action: "fee" as const, from: current.from, to: current.to, payout: current.snapshot.payout, note: `판매 수수료 ${amounts.total.toLocaleString("ko-KR")}원(${input.channel === "clobe" ? "클로브" : "홈택스 엑셀"})` }]
    }));
    console.info(`[supplier-statement] fee invoice ${JSON.stringify({ record: context.recordKey, channel: input.channel, total: amounts.total, days: fee.days.length, excluded: fee.excludedDays.length })}`);
    const request = input.channel === "clobe" ? clobeRequestLink(batchId, input.origin, { side: "purchase", month, count: 1, total: amounts.total }) : null;
    return {
      recordId: id,
      batchId,
      channel: input.channel,
      amounts,
      request,
      files: input.channel === "clobe" ? [] : batchFiles([{ kind: "commission", partnerName: profile.name }]),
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
      throw new DatabaseError("DATABASE_QUERY_FAILED", "이미 발행 완료한 세금계산서예요. 국세청에 발행했다면 수정세금계산서로 처리하고, 잘못 표시했다면 세금계산서 메뉴에서 '발행 완료 되돌리기'를 한 뒤 취소해 주세요.", 409);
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

/** 상태 바꾸기 공통(관리자 '발행 완료로 표시'·클로브 완료 링크): 매입처(판매 수수료)는 공급사 정산 화면 표시도 같이 */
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
 * 홈택스·클로브에서 발행한 뒤 '발행 완료로 표시'(issued — 오늘 날짜, 승인번호를 주면 함께) · '발행 전으로 되돌리기'(prepared) · '취소'(cancelled).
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
 * '발행 완료 되돌리기'(2026-12-06 관리자 요청 "클로브 발행완료라고 하면 뒤로 돌아갈 수가 없는데, 실수로 발행완료라고 해 버리면 더 이상 발행을 못 한다 — 돌릴 수 있게"):
 * 이번 달 발행 칸의 줄(거래처·종류)로 되돌립니다. 기록이 '발행 완료'면 발행 전(클로브 발행 대기 · 홈택스 올리기 전)으로 — 상태 바꾸기 prepared와 같고
 * 판매 수수료는 공급사 정산 화면 표시도 함께. 기록 없이 공급사 정산 화면에서만 발행 완료로 표시한 판매 수수료는 그 표시만 지웁니다(→ 아직 발행 전).
 * DB센터 표시만 바꾸고 클로브·홈택스에서 실제로 발행한 세금계산서는 취소하지 않습니다(화면 확인 창이 알림). 승인번호는 기록에 그대로 남깁니다(무엇을 되돌렸는지).
 */
export async function revertTaxInvoiceIssued(input: { side: unknown; month: unknown; targets: TaxInvoiceTarget[] }, by: string | null) {
  return guarded(async () => {
    const { side, month } = input;
    assertSide(side);
    assertMonth(month);
    const wanted = [...new Map(input.targets.filter((target) => TAX_INVOICE_KINDS.includes(target.kind) && target.partnerKey).map((target) => [taxInvoiceTargetKey(target), target])).values()].slice(0, 500);
    if (wanted.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "되돌릴 세금계산서를 골라 주세요.", 400);
    const records = (await taxInvoiceRecordsReady()) ? await monthRecords(side, month) : [];
    const byKey = new Map(records.map((row) => [recordKey(row.kind, row.partnerKey), row]));
    const issuedRows: TaxInvoiceRecordRow[] = [];
    const settlementOnly: string[] = [];
    let notIssued = 0;
    let settled: Set<string> | null = null;
    for (const target of wanted) {
      const row = byKey.get(recordKey(target.kind, target.partnerKey));
      if (row?.status === "issued") {
        issuedRows.push(row);
        continue;
      }
      if (side === "purchase" && target.kind === "commission") {
        settled ??= await feeInvoiceIssuedNames(month);
        if (settled.has(target.partnerKey)) {
          settlementOnly.push(target.partnerKey);
          continue;
        }
      }
      notIssued += 1;
    }
    if (issuedRows.length === 0 && settlementOnly.length === 0) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "고른 세금계산서는 발행 완료가 아니에요(이미 되돌렸거나 아직 발행 전). 화면을 새로 고쳐 확인해 주세요.", 409);
    }
    const warnings = issuedRows.length > 0 ? await applyStatus(issuedRows, "prepared", null, by) : [];
    let settlementReverted = 0;
    if (settlementOnly.length > 0) {
      try {
        settlementReverted = (await markFeeInvoices({ month, supplierNames: settlementOnly, issued: false }, by)).updated;
      } catch (error) {
        warnings.push(`${taxInvoiceMonthLabel(month)} 공급사 정산 화면의 발행 완료 표시는 되돌리지 못했어요: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const reverted = issuedRows.length + settlementReverted;
    if (reverted === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", warnings[0] ?? "되돌리지 못했어요.", 409);
    const withApproval = issuedRows.filter((row) => row.approvalNumber).length;
    console.info(`[tax-invoice] revert ${side} ${month} ${JSON.stringify({ records: issuedRows.length, settlementOnly: settlementReverted, notIssued, withApproval })}`);
    return { reverted, records: issuedRows.length, settlementOnly: settlementReverted, notIssued, withApproval, warnings };
  });
}

// ─── 클로브 발행 요청(Claude가 읽는 서명 링크 · 완료 링크) ───────────────────────────────────

type RequestSummary = { side: TaxInvoiceSide; month: string; count: number; total: number };

/** 묶음 → Claude에게 보낼 요청 링크·문구(열쇠가 없으면 링크 없이 이유) */
function clobeRequestLink(batchId: string, origin: string | null | undefined, summary: RequestSummary, now = Date.now()) {
  const created = createClobeToken(batchId, "read", now + CLOBE_REQUEST_HOURS * 3_600_000);
  if (!created) return { url: null, expiresAt: null, text: null, reason: "서버에 링크 서명 열쇠(BETTER_AUTH_SECRET)가 없어 클로브 요청 링크를 만들 수 없어요." };
  const url = `${clobeLinkBase(origin)}${CLOBE_REQUEST_PATH}?t=${encodeURIComponent(created.token)}`;
  const until = new Date(created.expiresAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const sideText = summary.side === "sales" ? "매출처" : "매입처(판매 수수료)";
  const text = [
    "두고푸드 DB센터 세금계산서를 클로브로 발행해 줘.",
    `요청 주소: ${url}`,
    `(${taxInvoiceMonthLabel(summary.month)} ${sideText} · ${summary.count.toLocaleString("ko-KR")}건 · 합계 ${Math.round(summary.total).toLocaleString("ko-KR")}원 · ${until}까지)`,
    "요청 주소의 instructions대로 클로브 미리보기를 먼저 보여 주고, 내가 확인한 뒤에만 발행해 줘."
  ].join("\n");
  return { url, expiresAt: created.expiresAt, text, reason: null };
}

/** 관리자: 클로브 묶음의 요청 링크·문구를 다시 만들기(같은 묶음, 새 72시간) */
export async function clobeRequestForBatch(batchId: unknown, origin: string | null | undefined) {
  return guarded(async () => {
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    if (typeof batchId !== "string" || !/^[0-9a-f-]{36}$/i.test(batchId)) throw new DatabaseError("DATABASE_QUERY_FAILED", "요청 묶음을 확인해 주세요.", 400);
    const rows = await getDb().select().from(taxInvoiceRecords)
      .where(and(eq(taxInvoiceRecords.batchId, batchId), eq(taxInvoiceRecords.method, "clobe"), ne(taxInvoiceRecords.status, "cancelled")));
    if (rows.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "이 묶음에 클로브로 발행할 세금계산서가 없어요(다른 방법으로 다시 발행했거나 취소).", 404);
    const pending = rows.filter((row) => row.status === "prepared");
    const first = rows[0]!;
    return {
      batchId,
      count: rows.length,
      pending: pending.length,
      request: clobeRequestLink(batchId, origin, { side: first.side as TaxInvoiceSide, month: first.month, count: pending.length || rows.length, total: (pending.length ? pending : rows).reduce((sum, row) => sum + (Number(row.totalAmount) || 0), 0) })
    };
  });
}

function tokenProblem(reason: "invalid" | "expired" | "disabled") {
  if (reason === "expired") return new DatabaseError("DATABASE_QUERY_FAILED", "요청 링크 기간(72시간)이 지났어요. DB센터 세금계산서 메뉴에서 '요청 다시 만들기'를 눌러 새 링크를 받아 주세요.", 410);
  if (reason === "disabled") return new DatabaseError("DATABASE_QUERY_FAILED", "이 서버는 클로브 요청 링크를 쓸 수 없어요(서명 열쇠 없음).", 503);
  return new DatabaseError("DATABASE_QUERY_FAILED", "요청 링크가 올바르지 않아요. 링크 전체를 그대로 복사했는지 확인해 주세요.", 403);
}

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

function payloadOf(row: TaxInvoiceRecordRow): HometaxInvoice | null {
  try {
    const invoice = JSON.parse(row.payload ?? "null") as HometaxInvoice | null;
    return invoice && Array.isArray(invoice.items) && invoice.buyer ? invoice : null;
  } catch {
    return null;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * 공개(로그인 없음 · 서명 링크): 클로브 발행 요청 — Claude가 읽고 클로브 MCP에 그대로 넣을 수 있는 모양.
 * 읽기만 하고 바꾸는 것은 없습니다. 발행 완료·취소한 건도 상태와 함께 보여 줘(두 번 발행하지 않게) 'skip'으로 표시합니다.
 */
export async function clobeRequestView(token: string | null | undefined, origin: string | null | undefined, now = Date.now()) {
  return guarded(async () => {
    const read = readClobeToken(token, "read", now);
    if (!read.ok) throw tokenProblem(read.reason);
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    const [rows, settings] = await Promise.all([
      getDb().select().from(taxInvoiceRecords).where(and(eq(taxInvoiceRecords.batchId, read.batchId), eq(taxInvoiceRecords.method, "clobe"))).orderBy(asc(taxInvoiceRecords.kind), asc(taxInvoiceRecords.partnerName)),
      getHometaxSettings()
    ]);
    const done = createClobeToken(read.batchId, "done", Date.parse(read.expiresAt) + CLOBE_DONE_EXTRA_HOURS * 3_600_000);
    const base = clobeLinkBase(origin);
    const issuer = partyOfSupplier(settings.supplier);
    const invoices = rows.map((row, index) => {
      const status = (TAX_INVOICE_STATUSES.includes(row.status as TaxInvoiceStatus) ? row.status : "prepared") as TaxInvoiceStatus;
      const kind = row.kind as TaxInvoiceKind;
      const invoice = payloadOf(row);
      const buyer = invoice?.buyer;
      const writtenDate = taxWriteDateIso(row.writeDate ?? invoice?.writeDate) ?? `${row.month}-${String(lastDayOfMonth(row.month)).padStart(2, "0")}`;
      const items = invoice ? clobeItemsOf(row.month, invoice.items) : [];
      const businessRegNumber = String(buyer?.businessNumber ?? row.businessNumber ?? "").replace(/\D/g, "");
      const email = String(buyer?.email ?? row.email ?? "").trim();
      const warnings: string[] = [];
      if (!EMAIL.test(email)) warnings.push("공급받는자 이메일이 없어요 — 클로브 거래처의 세금계산서 받는 이메일을 확인해 주세요(없으면 받는 쪽에 메일이 가지 않아요).");
      if (businessRegNumber.length !== 10) warnings.push("공급받는자 사업자등록번호가 10자리가 아니에요(주민등록번호로 받는 거래처는 클로브에서 직접 확인).");
      if (!invoice) warnings.push("품목을 읽지 못했어요 — DB센터에서 이 달을 다시 발행(클로브)해 주세요.");
      const skip = status !== "prepared" || !invoice;
      const skipReason = status === "issued" ? `이미 발행 완료(${row.issuedAt ?? "날짜 모름"}${row.approvalNumber ? ` · 승인번호 ${row.approvalNumber}` : ""}) — 다시 발행하지 마세요.` : status === "cancelled" ? "DB센터에서 취소한 세금계산서 — 발행하지 마세요." : !invoice ? "품목을 읽지 못해 발행할 수 없어요." : null;
      const clobe: ClobeInvoiceInput = { taxationType: clobeTaxationType(kind), purposeType: clobePurposeType(row.receiptType), writtenDate, items, remarks: [] };
      const receiverEntity: ClobeReceiverEntity = {
        businessRegNumber,
        name: String(buyer?.companyName || row.partnerName),
        representativeNames: [String(buyer?.ceoName || row.ceoName || "")].filter(Boolean),
        taxInvoiceManagerEmails: EMAIL.test(email) ? [email] : [],
        address: buyer?.address || null,
        businessType: buyer?.businessType || null,
        businessItem: buyer?.businessItem || null
      };
      return {
        position: index + 1,
        recordId: row.id,
        status,
        statusText: taxInvoiceStatusText(status, row.method),
        skip,
        skipReason,
        kind,
        kindLabel: kind === "exempt" ? "계산서(면세)" : kind === "commission" ? "판매 수수료 세금계산서(과세)" : "세금계산서(과세)",
        month: row.month,
        partnerName: row.partnerName,
        receiver: { businessRegNumber, name: receiverEntity.name, representativeName: receiverEntity.representativeNames[0] ?? "", email: EMAIL.test(email) ? email : null },
        receiverEntity,
        clobe,
        totals: { supplyAmount: Number(row.supplyAmount) || 0, taxAmount: Number(row.taxAmount) || 0, totalAmount: Number(row.totalAmount) || 0 },
        warnings,
        markIssuedUrl: !skip && done ? `${base}${CLOBE_DONE_PATH}?t=${encodeURIComponent(done.token)}&id=${encodeURIComponent(row.id)}` : null
      };
    });
    const pending = invoices.filter((invoice) => !invoice.skip);
    console.info(`[tax-invoice] clobe read ${JSON.stringify({ batch: read.batchId.slice(0, 8), invoices: invoices.length, pending: pending.length })}`);
    return {
      type: "doogo-tax-invoice-clobe-request",
      version: 1,
      batchId: read.batchId,
      expiresAt: read.expiresAt,
      issuer: { businessRegNumber: issuer.businessNumber, companyName: issuer.companyName, ceoName: issuer.ceoName, email: issuer.email || null },
      counts: { invoices: invoices.length, pending: pending.length, totalAmount: pending.reduce((sum, invoice) => sum + invoice.totals.totalAmount, 0) },
      instructions: [
        "이 요청은 두고푸드 DB센터가 만든 세금계산서 발행 목록이에요. 발행은 반드시 사용자가 미리보기를 보고 확인한 뒤에만 하세요.",
        `1) 클로브 get_my_context에서 사업자등록번호가 issuer.businessRegNumber(${issuer.businessNumber || "없음"})와 같은 회사의 companyId를 쓰세요. 같은 회사가 없으면 멈추고 사용자에게 알리세요.`,
        "2) skip이 true인 건(이미 발행 완료·취소)은 절대 발행하지 마세요. skip이 false인 건만 발행 대상이에요.",
        "3) 공급받는자는 search_business_entities에 receiver.businessRegNumber로 찾고, 없으면 receiverEntity 내용을 사용자에게 보여 확인받은 뒤 create_business_entity로 등록하세요.",
        "4) preview_issue_tax_invoices의 invoices에는 각 건의 clobe 값(taxationType·purposeType·writtenDate·items·remarks)을 바꾸지 말고 넣고 companyId·businessEntityId만 채우세요. 면세 계산서는 taxationType TAX_FREE(세액 0), 과세 세금계산서는 NORMAL이에요.",
        "5) 미리보기의 공급자·공급받는자·작성일·품목·금액·이메일 수신자와 duplicates·lateIssuance·taxAmountWarnings 메시지를 사용자에게 그대로 보여 주고, 명시적으로 확인받은 뒤에만 같은 previewId로 issue_tax_invoices를 부르세요(previewId는 10분·한 번).",
        "6) get_tax_invoice_issuances로 결과를 확인하고, 발행된 건(SENDING 또는 COMPLETED)마다 그 건의 markIssuedUrl을 한 번 여세요(승인번호를 알면 주소 끝에 &approval=승인번호). 그러면 DB센터 기록이 '발행 완료'가 돼요. 실패한 건은 열지 말고 사용자에게 알리세요.",
        "7) markIssuedUrl을 열 수 없으면 사용자에게 DB센터 세금계산서 메뉴에서 '발행 완료로 표시'를 눌러 달라고 하세요."
      ],
      invoices
    };
  });
}

/**
 * 공개(완료 링크 — 읽기 링크 안에만 있음): Claude가 클로브에서 발행한 건을 DB센터 기록에 '발행 완료'로(승인번호가 있으면 함께).
 * 같은 건을 두 번 열어도 그대로(승인번호만 새로 주면 채움). 취소한 건·다른 묶음 건은 거절합니다.
 */
export async function markClobeIssued(input: { token: string | null | undefined; id: string | null | undefined; approval?: string | null }, now = Date.now()) {
  return guarded(async () => {
    const read = readClobeToken(input.token, "done", now);
    if (!read.ok) throw tokenProblem(read.reason);
    if (!(await taxInvoiceRecordsReady())) throw new DatabaseError("DATABASE_QUERY_FAILED", NOT_READY, 409);
    const id = typeof input.id === "string" ? input.id.trim() : "";
    if (!id || id.length > 80) throw new DatabaseError("DATABASE_QUERY_FAILED", "세금계산서 기록 id가 없어요(markIssuedUrl 전체를 그대로 여세요).", 400);
    const approval = typeof input.approval === "string" && input.approval.trim() ? input.approval.trim() : null;
    if (approval && !isTaxApprovalNumber(approval)) throw new DatabaseError("DATABASE_QUERY_FAILED", "승인번호는 숫자·영문·하이픈 8~40자예요.", 400);
    const [row] = await getDb().select().from(taxInvoiceRecords).where(and(eq(taxInvoiceRecords.id, id), eq(taxInvoiceRecords.batchId, read.batchId))).limit(1);
    if (!row || taxInvoiceMethodOf(row.method) !== "clobe") throw new DatabaseError("DATABASE_QUERY_FAILED", "이 요청에 그 세금계산서가 없어요(DB센터에서 다른 방법으로 다시 발행했을 수 있어요).", 404);
    if (row.status === "cancelled") throw new DatabaseError("DATABASE_QUERY_FAILED", "DB센터에서 취소한 세금계산서예요. 클로브 발행을 확인해 주세요.", 409);
    const already = row.status === "issued";
    if (!already || (approval && approval !== row.approvalNumber)) {
      await applyStatus([row], "issued", already ? row.issuedAt : seoulDateKey(), "클로브(Claude)", approval ?? (already ? row.approvalNumber : null));
    }
    console.info(`[tax-invoice] clobe done ${JSON.stringify({ batch: read.batchId.slice(0, 8), record: row.id.slice(0, 8), already, approval: Boolean(approval) })}`);
    return {
      ok: true,
      recordId: row.id,
      partnerName: row.partnerName,
      kind: row.kind,
      status: "issued" as const,
      issuedAt: already ? row.issuedAt : seoulDateKey(),
      approvalNumber: approval ?? row.approvalNumber ?? null,
      message: already ? "이미 DB센터에 발행 완료로 적혀 있어요." : "DB센터 기록을 '발행 완료'로 바꿨어요."
    };
  });
}

// ─── 거래처 상세(팝업) ─────────────────────────────────────────────────────────

const DETAIL_LINE_LIMIT = 1500;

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

function detailInvoiceOf(invoice: HometaxInvoice, kind: TaxInvoiceKind, receiptType: "01" | "02", record: TaxInvoiceRecordRow | undefined, settlementIssued = false): TaxInvoiceDetailInvoice {
  const issued = record?.status === "issued" || settlementIssued;
  return {
    kind,
    supply: invoice.supplyTotal,
    tax: invoice.taxTotal,
    total: invoice.grossTotal,
    productGross: invoice.grossTotal - invoice.shippingTotal,
    shippingTotal: invoice.shippingTotal,
    productCount: invoice.productCount,
    items: invoice.items.map((item) => ({ ...item })),
    receiptType,
    status: issued ? "issued" : record ? "prepared" : null,
    method: record ? taxInvoiceMethodOf(record.method) : null,
    recordId: record?.id ?? null,
    issuedAt: record?.issuedAt ?? null,
    approvalNumber: record?.approvalNumber ?? null,
    changed: Boolean(record && record.status !== "issued" && Number(record.totalAmount) !== invoice.grossTotal)
  };
}

function byDate<T extends { date: string }>(list: T[]) {
  return list.sort((first, second) => (first.date < second.date ? -1 : first.date > second.date ? 1 : 0));
}

/**
 * 세금계산서 메뉴 거래처 팝업(2026-12-05 두 번째 요청 "티젠아이를 누르면 며칠에 어떤 상품을 사서, 그래서 세금계산서가 얼마이고, 양식이 이렇게 나간다"):
 *  · 매출처: 그 달 그 매출처의 판매 줄(주문일별, 과세·면세 구분) + 세금계산서(과세)·계산서(면세) 품목·금액 + 기록 상태
 *  · 매입처: 그 달 그 공급사의 판매·취소·반품(정산 장부와 같은 날짜) + 판매 수수료 계산 + 판매 수수료 세금계산서
 */
export async function getTaxInvoiceDetail(side: unknown, month: unknown, partnerKey: unknown): Promise<TaxInvoiceDetailView> {
  return guarded(async () => {
    assertSide(side);
    assertMonth(month);
    if (typeof partnerKey !== "string" || !partnerKey.trim() || partnerKey.length > 200) throw new DatabaseError("DATABASE_QUERY_FAILED", "거래처를 골라 주세요.", 400);
    const key = partnerKey;
    const [ready, settings] = await Promise.all([taxInvoiceRecordsReady(), getHometaxSettings()]);
    const records = ready ? (await monthRecords(side, month)).filter((row) => row.partnerKey === key) : [];
    const recordOf = (kind: TaxInvoiceKind) => records.find((row) => row.kind === kind);
    const supplier = partyOfSupplier(settings.supplier);
    const settingsView = { vatIncluded: settings.vatIncluded, includeShipping: settings.includeShipping, commissionVatIncluded: settings.commissionVatIncluded };
    if (side === "sales") {
      const detail = await hometaxPartnerDetail(month, key);
      if (detail.invoices.length === 0 && detail.lines.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", `${taxInvoiceMonthLabel(month)}에 이 매출처 판매가 없어요.`, 404);
      const invoices = detail.invoices.map((invoice) => detailInvoiceOf(invoice, invoice.kind, settings.receiptType, recordOf(invoice.kind)));
      const lines = detail.lines.slice(0, DETAIL_LINE_LIMIT);
      const days = new Map<string, TaxInvoiceDetailDay>();
      for (const line of lines) {
        const day = days.get(line.saleDate) ?? { date: line.saleDate, lines: [], amount: 0, shippingFee: 0 };
        day.lines.push({
          kind: line.isTaxable ? "taxable" : "exempt",
          name: line.productName,
          orderNo: line.orderId ? orderNumberOf(line.orderId) : null,
          quantity: Math.max(0, line.orderedQuantity),
          netQuantity: Math.max(0, line.quantity),
          unitPrice: line.unitPrice,
          amount: Math.max(0, line.amount),
          shippingFee: Math.max(0, line.shippingFee)
        });
        day.amount += Math.max(0, line.amount);
        day.shippingFee += Math.max(0, line.shippingFee);
        days.set(line.saleDate, day);
      }
      const buyer = partyOfBuyer(detail.buyer);
      const problems = detail.skipped.flatMap((skip) => skip.reasons);
      return {
        side,
        month,
        writeDate: detail.writeDate,
        supplier,
        partner: { ...buyer, key, name: buyer.companyName || key.replace(/^name:/, ""), problems: [...new Set(problems.length > 0 ? problems : detail.buyer ? hometaxBuyerProblems(detail.buyer) : [])] },
        invoices,
        days: byDate([...days.values()]),
        truncated: detail.lines.length > DETAIL_LINE_LIMIT,
        settings: settingsView,
        commission: null
      };
    }
    // 매입처(판매 수수료)
    const data = await purchaseCandidates(month);
    const candidate = data.candidates.find((item) => item.partnerKey === key);
    const skipped = data.skipped.find((item) => item.partnerName === key);
    if (!candidate && !skipped) throw new DatabaseError("DATABASE_QUERY_FAILED", `${taxInvoiceMonthLabel(month)}에 이 공급사의 판매 수수료가 없어요.`, 404);
    const range = { start: `${month}-01`, end: `${month}-${String(lastDayOfMonth(month)).padStart(2, "0")}` };
    const entries = (await loadLedgerEntries({ ...range, supplierName: key })).filter((entry) => entry.kind !== "adjust");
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
      partner: { ...partyOfBuyer(profile ?? { companyName: key }), key, name: candidate?.partnerName ?? key, problems: skipped?.reasons ?? [] },
      invoices: candidate ? [detailInvoiceOf(candidate.invoice, "commission", candidate.receiptType, recordOf("commission"), candidate.settlementIssued)] : [],
      days: byDate([...days.values()]),
      truncated: entries.length > DETAIL_LINE_LIMIT,
      settings: settingsView,
      commission: candidate?.fee ? { ...candidate.fee, paid: Boolean(candidate.paid) } : null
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

// ─── 바로빌로 발행(2026-12-10 바로빌 2단계 — services/barobill-issue.ts)이 쓰는 도우미 ─────────────────────────
// 운영 서버(BAROBILL_ENV=live) 발행만 이 표에 남깁니다(method "barobill"). 시험 서버 발행은 기록을 바꾸지 않습니다.
export type TaxInvoiceCandidate = Candidate;
export const TAX_INVOICE_NOT_READY = NOT_READY;

/** 그 달 발행할 것(발행 칸과 같은 계산) */
export function taxInvoiceCandidates(side: TaxInvoiceSide, month: string) {
  return candidatesFor(side, month);
}

/** 그 달 기록(취소 뺌) — 044 표가 없으면 빈 목록 */
export function taxInvoiceMonthRecords(side: TaxInvoiceSide, month: string) {
  return monthRecords(side, month);
}

export const taxInvoiceRecordKey = recordKey;

/** 바로빌로 보낼 세금계산서를 기록(발행 전 · method barobill) — 이미 있는 줄은 새 금액·내용으로 고쳐 씀(발행 완료 줄은 부르는 쪽에서 건너뜀) */
export async function saveBarobillTaxInvoiceRecord(side: TaxInvoiceSide, month: string, candidate: Candidate, existing: TaxInvoiceRecordRow | undefined, batchId: string, by: string | null): Promise<TaxInvoiceRecordRow> {
  const db = getDb();
  const now = nowIso();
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
    method: "barobill",
    fileName: null,
    payload: JSON.stringify(candidate.invoice),
    updatedAt: now,
    updatedBy: by
  };
  if (existing) {
    await db.update(taxInvoiceRecords).set(values).where(eq(taxInvoiceRecords.id, existing.id));
    return { ...existing, ...values };
  }
  const row = { id: randomUUID(), side, kind: candidate.kind, month, partnerKey: candidate.partnerKey.slice(0, 200), createdAt: now, createdBy: by, approvalNumber: null, issuedAt: null, ...values };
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

/** 기록 한 줄 읽기(바로빌 상태 확인이 승인번호를 적을 때) */
export async function taxInvoiceRecordsById(ids: string[]) {
  if (ids.length === 0 || !(await taxInvoiceRecordsReady())) return [] as TaxInvoiceRecordRow[];
  return getDb().select().from(taxInvoiceRecords).where(inArray(taxInvoiceRecords.id, ids));
}
