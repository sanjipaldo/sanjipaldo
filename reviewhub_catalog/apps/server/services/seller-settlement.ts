/**
 * 발주오라 매출처 정산(매출처관리대장 달 합계) ↔ DB센터 매출처 세금계산서 맞춰 보기(2026-12-11 관리자 요청
 * "내가 DB센터에서 세금계산서를 발행하니, 잘못 계산되면 세금으로 손해 — 10월부터 발주오라와 금액이 같은지 다시 확인").
 *
 * - 책갈피(1.23.0)가 주문 동기화·전체 동기화 때 `merchant/settlements/sellers?startDate&endDate`를 달마다 읽어 보내면
 *   baljuora_sync_store "seller_settlement:<YYYY-MM>"에 매출처별 판매·취소/반품·전표·합계만 둡니다(마이그레이션 없음 · 연락처·주소·계좌 없음).
 * - 세금계산서 화면은 그 달 매출처마다 ① 발주오라 합계 ② DB센터 판매 줄을 발주오라처럼(주문 = 주문한 날 · 취소·반품 = 처리한 날) 더한 금액
 *   ③ DB센터 세금계산서(주문한 달에 남은 수량)를 견주고, 다르면 까닭(달을 넘긴 취소·반품 · 매출전표 · 주문대기 · 예전 줄)을 보여 줍니다.
 *   ①과 ②가 같으면 DB센터가 발주오라 판매를 빠짐없이 같은 금액으로 가지고 있다는 뜻입니다.
 */
import { and, eq, gte, lte, sql } from "drizzle-orm";
import {
  cleanCsRequests,
  csRequestAmounts,
  csRequestDate,
  csRequestDone,
  hometaxBuyerKeyOf,
  lastDayOfMonth,
  netSalesShippingFee,
  type BaljuoraCsRequest,
  type CsRule,
  type HometaxBuyer
} from "@repo/shared/baljuora-sales";
import {
  TAX_SALES_START_DATE,
  sellerNameKey,
  sellerSettlementTotal,
  type SellerCheckReason,
  type SellerCheckRow,
  type SellerCheckSample,
  type SellerCheckStatus,
  type SellerCheckView,
  type SellerSettlementMonth,
  type SellerSettlementRow
} from "@repo/shared/seller-settlement";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSalesLines, baljuoraSyncStore } from "../db/schema";
import { getSalesSyncState, hometaxInvoicesFor, revenueWhere } from "./baljuora-sales";
import { salesCsColumnsReady } from "./sales-line-columns";

export const SELLER_SETTLEMENT_KEY_PREFIX = "seller_settlement:";
const MAX_ROWS = 3000;
const MAX_SAMPLES = 5;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** 발주오라 매출처관리대장 방식: 취소·반품 = 처리한 날(처리 시각, 없으면 접수 시각) · 완료된 요청만 · 교환 포함 · 매출로 세는 줄만 */
const BALJUORA_LEDGER_CS_RULE: CsRule = { date: "confirmed", status: "done", exchange: true, lines: "counted" };

// ── 작은 저장소 ──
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

function money(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(String(value).replace(/[,\s원]/g, ""));
  return Number.isFinite(number) ? Math.round(number) : null;
}

function text(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function monthBounds(month: string) {
  return { from: `${month}-01`, to: `${month}-${String(lastDayOfMonth(month)).padStart(2, "0")}` };
}

function cleanRow(value: unknown): SellerSettlementRow | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = text(record.id, 80);
  if (!id) return null;
  const business = text(record.businessNumber, 20).replace(/\D/g, "").slice(0, 13);
  return {
    id,
    name: text(record.name, 120),
    businessNumber: business || null,
    sales: money(record.sales),
    cs: money(record.cs),
    voucher: money(record.voucher),
    total: money(record.total),
    payment: money(record.payment)
  };
}

/** 달마다 같은 숫자인지 볼 때 쓰는 모양(매출처 id:합계를 정렬) */
function signatureOf(rows: SellerSettlementRow[]) {
  return rows.map((row) => `${row.id}:${sellerSettlementTotal(row) ?? ""}`).sort().join("|");
}

type StoredMonth = SellerSettlementMonth & { signature?: string };

export async function readSellerSettlementMonth(month: string): Promise<StoredMonth | null> {
  if (!MONTH_RE.test(month)) return null;
  return readStoreValue<StoredMonth | null>(`${SELLER_SETTLEMENT_KEY_PREFIX}${month}`, null).catch(() => null);
}

export type SellerSettlementSyncResult = { months: number; rows: number; failed: number; error: string | null };

/**
 * 책갈피가 보낸 매출처 정산(달마다 한 묶음) 저장. allowedMonths = 그 작업의 판매 계획에 있던 달만 받습니다.
 * 끝까지 읽은 달만 줄을 바꾸고, 못 읽은 달은 예전 줄을 그대로 두고 까닭만 적습니다.
 */
export async function ingestSellerSettlement(jobId: string, allowedMonths: string[], batches: unknown[]): Promise<SellerSettlementSyncResult> {
  const result: SellerSettlementSyncResult = { months: 0, rows: 0, failed: 0, error: null };
  const allowed = new Set(allowedMonths.filter((month) => MONTH_RE.test(month)));
  for (const raw of batches.slice(0, 24)) {
    if (!raw || typeof raw !== "object") continue;
    const batch = raw as Record<string, unknown>;
    const month = text(batch.month, 7);
    if (!allowed.has(month)) continue;
    const bounds = monthBounds(month);
    const fields = Array.isArray(batch.fields) ? batch.fields.map((field) => text(field, 60)).filter(Boolean).slice(0, 40) : [];
    const key = `${SELLER_SETTLEMENT_KEY_PREFIX}${month}`;
    const at = new Date().toISOString();
    if (batch.complete !== true) {
      result.failed += 1;
      const error = text(batch.error, 300) || "발주오라 매출처 정산을 끝까지 읽지 못했습니다.";
      result.error = error;
      const previous = await readSellerSettlementMonth(month);
      await writeStoreValue(key, previous
        ? { ...previous, error: `${error} (예전에 읽은 숫자를 보여 드려요)` }
        : { month, from: bounds.from, to: bounds.to, at, jobId, complete: false, error, rows: [], fields, signature: "" } satisfies StoredMonth);
      console.warn(`[seller-settlement] read failed ${JSON.stringify({ month, error: error.slice(0, 120) })}`);
      continue;
    }
    const rows = (Array.isArray(batch.rows) ? batch.rows : []).slice(0, MAX_ROWS).map(cleanRow).filter((row): row is SellerSettlementRow => row !== null);
    const stored: StoredMonth = { month, from: bounds.from, to: bounds.to, at, jobId, complete: true, error: null, rows, fields, signature: signatureOf(rows) };
    await writeStoreValue(key, stored);
    result.months += 1;
    result.rows += rows.length;
    // 칸 이름·읽은 수만(매출처 이름·금액은 기록하지 않음) — 금액 칸을 못 읽으면 이 줄로 칸 이름을 확인합니다.
    console.log(`[seller-settlement] read ${JSON.stringify({
      month,
      rows: rows.length,
      fields: fields.slice(0, 30),
      parsed: { sales: rows.filter((row) => row.sales !== null).length, cs: rows.filter((row) => row.cs !== null).length, voucher: rows.filter((row) => row.voucher !== null).length, total: rows.filter((row) => row.total !== null).length }
    })}`);
  }
  return result;
}

// ── 비교 ──

type BuyerSums = {
  orders: number;
  csIn: number;
  csEarlier: { amount: number; count: number; samples: SellerCheckSample[] };
  csLater: { amount: number; count: number; samples: SellerCheckSample[] };
  pending: { amount: number; count: number };
  legacy: number;
  names: Set<string>;
};

function emptySums(): BuyerSums {
  return { orders: 0, csIn: 0, csEarlier: { amount: 0, count: 0, samples: [] }, csLater: { amount: 0, count: 0, samples: [] }, pending: { amount: 0, count: 0 }, legacy: 0, names: new Set() };
}

const STATUS_ORDER: Record<SellerCheckStatus, number> = { differs: 0, onlyDoogo: 1, onlyBaljuora: 2, explained: 3, same: 4 };

/** 세금계산서 화면 '발주오라 매출처 정산과 비교'(그 달) */
export async function getSellerSettlementCheck(month: unknown): Promise<SellerCheckView> {
  if (typeof month !== "string" || !MONTH_RE.test(month)) throw new DatabaseError("DATABASE_QUERY_FAILED", "달을 YYYY-MM 형식으로 골라 주세요.", 400);
  const bounds = monthBounds(month);
  const [stored, previous, syncState, withCs] = await Promise.all([
    readSellerSettlementMonth(month),
    readSellerSettlementMonth(shiftMonthKey(month, -1)),
    getSalesSyncState(),
    salesCsColumnsReady()
  ]);
  const data = await hometaxInvoicesFor(month);
  const buyers = data.buyers as Map<string, HometaxBuyer>;

  // 발주오라 매출처관리대장 방식으로 셀 판매 줄: 시작 달(2026-10)부터 이 달 말까지 주문한 줄(앞 달 주문의 이번 달 취소·반품 때문에) + 이 달 주문대기 줄
  const db = getDb();
  const base = {
    saleDate: baljuoraSalesLines.saleDate,
    sellerId: baljuoraSalesLines.sellerId,
    sellerName: baljuoraSalesLines.sellerName,
    productName: baljuoraSalesLines.productName,
    quantity: baljuoraSalesLines.quantity,
    netQuantity: baljuoraSalesLines.netQuantity,
    unitPrice: baljuoraSalesLines.unitPrice,
    amount: baljuoraSalesLines.amount,
    salesShippingFee: baljuoraSalesLines.salesShippingFee,
    status: baljuoraSalesLines.status
  };
  const counted = and(gte(baljuoraSalesLines.saleDate, TAX_SALES_START_DATE < bounds.from ? TAX_SALES_START_DATE : bounds.from), lte(baljuoraSalesLines.saleDate, bounds.to), revenueWhere());
  type Line = { saleDate: string; sellerId: string | null; sellerName: string | null; productName: string; quantity: number; netQuantity: number; unitPrice: number; amount: number; salesShippingFee: number | null; status: string | null; csJson?: string | null };
  const lines: Line[] = withCs
    ? await db.select({ ...base, csJson: baljuoraSalesLines.csJson }).from(baljuoraSalesLines).where(counted)
    : await db.select(base).from(baljuoraSalesLines).where(counted);
  const pendingLines: Line[] = await db.select(base).from(baljuoraSalesLines)
    .where(and(gte(baljuoraSalesLines.saleDate, bounds.from), lte(baljuoraSalesLines.saleDate, bounds.to), sql`lower(${baljuoraSalesLines.status}) = 'pending'`));

  const sums = new Map<string, BuyerSums>();
  const sumsOf = (key: string) => {
    let entry = sums.get(key);
    if (!entry) {
      entry = emptySums();
      sums.set(key, entry);
    }
    return entry;
  };
  const inMonth = (date: string) => date >= bounds.from && date <= bounds.to;
  const sample = (list: SellerCheckSample[], item: SellerCheckSample) => {
    if (list.length < MAX_SAMPLES) list.push(item);
  };

  for (const line of lines) {
    const key = hometaxBuyerKeyOf(buyers, line.sellerId, line.sellerName);
    const entry = sumsOf(key);
    if (line.sellerName) entry.names.add(line.sellerName);
    const unitPrice = Number(line.unitPrice) || 0;
    const fee = Number(line.salesShippingFee) || 0;
    const requests: BaljuoraCsRequest[] | null = withCs && line.csJson ? cleanCsRequests(safeJson(line.csJson)) : null;
    if (!requests) {
      // 예전 줄(취소·반품 요청을 모름): 주문한 달에 남은 수량으로(세금계산서와 같음)
      if (inMonth(line.saleDate)) {
        entry.orders += (Number(line.amount) || 0) + netSalesShippingFee({ salesShippingFee: fee, netQuantity: line.netQuantity, csSalesShipping: null });
        entry.legacy += 1;
      }
      continue;
    }
    if (inMonth(line.saleDate)) entry.orders += Math.round(unitPrice * (Number(line.quantity) || 0)) + fee;
    for (const request of requests) {
      if (!csRequestDone(request)) continue;
      const one = csRequestAmounts(request, unitPrice, null);
      const amount = one.salesGoods + one.salesShipping;
      if (amount === 0) continue;
      const csDate = csRequestDate(request, BALJUORA_LEDGER_CS_RULE, line.saleDate);
      const item: SellerCheckSample = { orderDate: line.saleDate, csDate, productName: line.productName, amount, type: String(request.type ?? "") };
      if (inMonth(csDate)) {
        entry.csIn += amount;
        if (line.saleDate < bounds.from) {
          entry.csEarlier.amount += amount;
          entry.csEarlier.count += 1;
          sample(entry.csEarlier.samples, item);
        }
      } else if (inMonth(line.saleDate) && csDate > bounds.to) {
        entry.csLater.amount += amount;
        entry.csLater.count += 1;
        sample(entry.csLater.samples, item);
      }
    }
  }
  for (const line of pendingLines) {
    const entry = sumsOf(hometaxBuyerKeyOf(buyers, line.sellerId, line.sellerName));
    if (line.sellerName) entry.names.add(line.sellerName);
    entry.pending.amount += Math.round((Number(line.unitPrice) || 0) * (Number(line.quantity) || 0)) + (Number(line.salesShippingFee) || 0);
    entry.pending.count += 1;
  }

  // 세금계산서에서 뺀 발주오라 처리 전 취소·반품(2026-12-24) — 매출처마다 까닭으로 보여 줌
  const holdByKey = new Map<string, { amount: number; count: number; refunded: number }>();
  for (const line of data.detailLines) {
    const hold = line.refundHold;
    if (!hold || hold.count <= 0) continue;
    const entry = holdByKey.get(line.buyerKey) ?? { amount: 0, count: 0, refunded: 0 };
    entry.amount += hold.amount;
    entry.count += hold.count;
    entry.refunded += hold.refunded;
    holdByKey.set(line.buyerKey, entry);
  }

  // DB센터 세금계산서(지금 계산 — 과세 + 면세, 공급받는자 정보가 모자라 뺀 것도 금액은 셈)
  const invoiceByKey = new Map<string, number>();
  for (const invoice of [...data.taxable, ...data.exempt]) invoiceByKey.set(invoice.buyerKey, (invoiceByKey.get(invoice.buyerKey) ?? 0) + invoice.grossTotal);
  for (const skip of data.skipped) invoiceByKey.set(skip.buyerKey, (invoiceByKey.get(skip.buyerKey) ?? 0) + skip.grossTotal);

  // 발주오라 줄 → 같은 매출처 열쇠(발주오라 매출처 id → 상호)
  const keyByName = new Map<string, string>();
  for (const [mapKey, buyer] of buyers) if (!mapKey.startsWith("name:")) {
    const nameKey = sellerNameKey(buyer.companyName || buyer.name);
    if (nameKey && !keyByName.has(nameKey)) keyByName.set(nameKey, buyer.key);
  }
  for (const [key, entry] of sums) for (const name of entry.names) {
    const nameKey = sellerNameKey(name);
    if (nameKey && !keyByName.has(nameKey)) keyByName.set(nameKey, key);
  }
  const suspicious = Boolean(stored?.complete && previous?.complete && stored.rows.length > 0 && stored.signature && stored.signature === previous.signature && stored.jobId === previous.jobId);
  const baljuoraByKey = new Map<string, SellerSettlementRow>();
  if (stored?.complete && !suspicious) {
    for (const row of stored.rows) {
      const key = buyers.has(row.id) ? row.id : sums.has(row.id) || invoiceByKey.has(row.id) ? row.id : keyByName.get(sellerNameKey(row.name)) ?? row.id;
      const existing = baljuoraByKey.get(key);
      baljuoraByKey.set(key, existing ? mergeRows(existing, row) : row);
    }
  }
  const fieldsOk = Boolean(stored && stored.rows.some((row) => row.total !== null || row.sales !== null));

  const keys = new Set<string>([...baljuoraByKey.keys(), ...sums.keys(), ...invoiceByKey.keys()]);
  const rows: SellerCheckRow[] = [];
  const totals = { baljuora: 0, ledger: 0, invoice: 0, voucher: 0, buyers: 0, same: 0, explained: 0, differs: 0 };
  const readable = Boolean(stored?.complete && fieldsOk && !suspicious);
  for (const key of keys) {
    const entry = sums.get(key) ?? emptySums();
    const ledger = entry.orders - entry.csIn;
    const invoice = invoiceByKey.get(key) ?? 0;
    const row = baljuoraByKey.get(key) ?? null;
    const total = row ? sellerSettlementTotal(row) : null;
    if (!row && ledger === 0 && invoice === 0 && entry.pending.amount === 0) continue;
    if (row && (total ?? 0) === 0 && ledger === 0 && invoice === 0 && entry.pending.amount === 0) continue;
    const voucher = row?.voucher ?? 0;
    const reasons: SellerCheckReason[] = [];
    if (entry.csEarlier.amount !== 0) reasons.push({ kind: "csEarlier", ...entry.csEarlier });
    if (entry.csLater.amount !== 0) reasons.push({ kind: "csLater", ...entry.csLater });
    if (voucher !== 0) reasons.push({ kind: "voucher", amount: voucher });
    const hold = holdByKey.get(key);
    if (hold && hold.amount !== 0) reasons.push({ kind: "refundHold", ...hold });
    let dataMatch: boolean | null = null;
    let status: SellerCheckStatus;
    // 발주오라 숫자를 아직 못 읽었으면(읽기 전·칸 못 읽음·기간 조건 의심) DB센터 판매 줄을 발주오라처럼 더한 금액으로만 견줍니다(dataMatch = null).
    const diff = (readable ? total ?? 0 : ledger) - invoice;
    if (!readable) {
      status = Math.abs(diff) <= 1 ? "same" : "explained";
      dataMatch = null;
    } else if (!row || total === null) {
      status = ledger === 0 && invoice === 0 ? "same" : "onlyDoogo";
      dataMatch = ledger === 0 ? null : false;
    } else {
      const gap = total - voucher - ledger;
      const pendingExplains = entry.pending.amount !== 0 && Math.abs(gap - entry.pending.amount) <= 1;
      dataMatch = Math.abs(gap) <= 1 || pendingExplains;
      if (pendingExplains) reasons.push({ kind: "pending", amount: entry.pending.amount, count: entry.pending.count });
      if (!dataMatch && entry.orders === 0 && entry.csIn === 0 && invoice === 0) status = "onlyBaljuora";
      else if (!dataMatch) status = "differs";
      else status = Math.abs(diff) <= 1 ? "same" : "explained";
    }
    if (entry.legacy > 0) reasons.push({ kind: "legacy", count: entry.legacy });
    const buyer = buyers.get(key);
    const name = buyer?.companyName || buyer?.name || row?.name || [...entry.names][0] || key.replace(/^name:/, "");
    rows.push({
      buyerKey: key,
      name,
      baljuora: row && total !== null ? { sales: row.sales, cs: row.cs, voucher: row.voucher, total } : null,
      ledger,
      invoice,
      diff,
      dataMatch,
      status,
      reasons
    });
    if (readable) {
      totals.buyers += 1;
      totals.baljuora += total ?? 0;
      totals.voucher += voucher;
      if (status === "same") totals.same += 1;
      else if (status === "explained") totals.explained += 1;
      else totals.differs += 1;
    }
    totals.ledger += ledger;
    totals.invoice += invoice;
  }
  rows.sort((first, second) => STATUS_ORDER[first.status] - STATUS_ORDER[second.status] || Math.abs(second.diff) - Math.abs(first.diff) || first.name.localeCompare(second.name, "ko"));

  const today = seoulDateKey();
  const coverEnd = bounds.to < today ? bounds.to : today;
  const lastSync = syncState ? { at: syncState.at, start: syncState.start, end: syncState.end, complete: syncState.complete } : null;
  return {
    month,
    readAt: stored?.at ?? null,
    complete: Boolean(stored?.complete),
    error: suspicious ? "발주오라가 이 달과 앞 달에 똑같은 숫자를 줘 기간 조건이 먹지 않은 것 같아요 — 비교를 쉬어요(다음 주문 동기화 때 다시 읽어요)." : stored?.error ?? null,
    fieldsOk: stored ? fieldsOk : false,
    syncCovers: Boolean(lastSync && lastSync.complete && lastSync.start <= bounds.from && lastSync.end >= coverEnd),
    lastSync,
    rows,
    totals
  };
}

function mergeRows(first: SellerSettlementRow, second: SellerSettlementRow): SellerSettlementRow {
  const add = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  return { ...first, sales: add(first.sales, second.sales), cs: add(first.cs, second.cs), voucher: add(first.voucher, second.voucher), total: add(first.total, second.total), payment: add(first.payment, second.payment) };
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function shiftMonthKey(month: string, delta: number) {
  const year = Number(month.slice(0, 4));
  const index = year * 12 + Number(month.slice(5, 7)) - 1 + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
