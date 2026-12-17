// 매출처(위탁셀러) 환불 송금(2026-12-17 관리자 요청 — 공용 설명 packages/shared/src/seller-refunds.ts):
// - 환불할 것 = 주문 동기화로 받은 발주오라 취소·반품 요청(baljuora_sales_lines.csJson, migration 039). 교환은 돈이 오가지 않아 뺍니다.
// - 매출처 환불 계좌(이 기기가 아니라 서버에 — 다음에도 그대로): baljuora_sync_store "seller_refund_accounts"(매출처 열쇠 → 은행·계좌번호·예금주)
// - '송금했어요'·'송금 안 함': "seller_refund_marks"(요청 열쇠 → 상태) + "seller_refund_transfers"(송금 한 번 = 매출처 하나·금액·날짜)
// - 통장 확인: 바로빌로 가져온 통장 출금(bank_transactions, 출금 대조와 같은 표)에서 송금한 날 하루 전 ~ 7일 뒤, 같은 금액,
//   받는 분 이름이 예금주와 같으면(이름이 안 보이면 같은 금액이 하나뿐일 때) '통장 확인' + 그 출금을 출금 대조 '매출처 환불'로(직접 정한 출금은 그대로)
// - 바로빌에는 송금 API가 없어 DB센터가 돈을 보내지는 않아요: 대량이체 엑셀(은행 기업뱅킹 '대량이체'에 올리기) · 한 건씩 복사를 돕습니다.
// 로그(console)에는 계좌번호·금액 목록을 남기지 않습니다(건수만).
import ExcelJS from "exceljs";
import { and, eq, gte, isNotNull, lte, ne } from "drizzle-orm";
import { cleanCsRequests, csRequestAmounts, csRequestDone, csRequestWithdrawn } from "@repo/shared/baljuora-sales";
import { parseBankAccount, type SupplierBankAccount } from "@repo/shared/supplier-invoice";
import { maskedBankLabel } from "@repo/shared/supplier-profile";
import {
  REFUND_DEFAULT_DAYS,
  REFUND_MATCH_AFTER_DAYS,
  REFUND_MATCH_BEFORE_DAYS,
  REFUND_MAX_DAYS,
  REFUND_TABS,
  isRefundDate,
  refundDaysBetween,
  refundMyMemo,
  refundNameKey,
  refundRecipientMemo,
  shiftRefundDate,
  type RefundItemView,
  type RefundSellerView,
  type RefundStatus,
  type RefundTab,
  type RefundTransferView,
  type RefundType,
  type SellerRefundsView
} from "@repo/shared/seller-refunds";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSalesLines, baljuoraSyncStore, bankTransactions } from "../db/schema";
import { barobillEnv } from "./barobill";
import { purchaseReconcileReady, readReconcileSync } from "./purchase-reconcile";
import { salesCsColumnsReady } from "./sales-line-columns";

const ACCOUNTS_KEY = "seller_refund_accounts";
const MARKS_KEY = "seller_refund_marks";
const TRANSFERS_KEY = "seller_refund_transfers";
const KEEP_TRANSFERS = 2000;

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

type StoredAccount = SupplierBankAccount & { sellerName: string; updatedAt: string; updatedBy: string | null };
type StoredMark = { status: "sent" | "skipped"; transferId: string | null; reason: string | null; by: string | null; at: string };
type StoredTransfer = {
  id: string;
  sellerKey: string;
  sellerName: string;
  amount: number;
  date: string;
  itemKeys: string[];
  accountLabel: string | null;
  holderKey: string | null;
  memo: string | null;
  by: string | null;
  at: string;
  bankMatch: { id: string; date: string; amount: number; name: string | null } | null;
};

async function readStore<T>(key: string, fallback: T): Promise<T> {
  const row = (await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1))[0];
  if (!row) return fallback;
  try {
    const parsed = JSON.parse(row.value) as unknown;
    return parsed && typeof parsed === "object" ? parsed as T : fallback;
  } catch {
    return fallback;
  }
}

async function writeStore(key: string, value: unknown) {
  const text = JSON.stringify(value);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

const readAccounts = () => readStore<Record<string, StoredAccount>>(ACCOUNTS_KEY, {});
const readMarks = () => readStore<Record<string, StoredMark>>(MARKS_KEY, {});
const readTransfers = async () => {
  const list = await readStore<StoredTransfer[]>(TRANSFERS_KEY, []);
  return Array.isArray(list) ? list : [];
};

/** 매출처 열쇠: 발주오라 매출처 id가 있으면 그것, 없으면 이름 */
export function sellerKeyOf(line: { sellerId: string | null; sellerName: string | null }) {
  const id = line.sellerId?.trim();
  if (id) return `id:${id}`;
  const name = line.sellerName?.replace(/\s+/g, " ").trim();
  return name ? `name:${name}` : "name:(매출처 없음)";
}

function refundTypeOf(type: string | null): RefundType | null {
  const value = String(type ?? "").toLowerCase();
  if (value === "cancel") return "cancel";
  if (value === "return") return "return";
  return null;
}

type RawItem = Omit<RefundItemView, "status" | "transferId" | "skippedReason"> & { sellerKey: string; sellerName: string; done: boolean };

/** 기간 안 취소·반품 요청(요청 접수일 기준, 접수일이 없으면 주문일) */
async function readRefundItems(from: string, to: string): Promise<RawItem[]> {
  // 주문은 요청보다 앞서므로 주문일은 넉넉히(기간 시작 120일 전부터) 읽고, 요청 날짜로 다시 거릅니다.
  const lines = await getDb().select({
    id: baljuoraSalesLines.id,
    orderId: baljuoraSalesLines.orderId,
    saleDate: baljuoraSalesLines.saleDate,
    productName: baljuoraSalesLines.productName,
    supplierName: baljuoraSalesLines.supplierName,
    sellerId: baljuoraSalesLines.sellerId,
    sellerName: baljuoraSalesLines.sellerName,
    unitPrice: baljuoraSalesLines.unitPrice,
    unitCost: baljuoraSalesLines.unitCost,
    csJson: baljuoraSalesLines.csJson
  }).from(baljuoraSalesLines).where(and(
    isNotNull(baljuoraSalesLines.csJson),
    ne(baljuoraSalesLines.csJson, "[]"),
    gte(baljuoraSalesLines.saleDate, shiftRefundDate(from, -120)),
    lte(baljuoraSalesLines.saleDate, to)
  ));
  const items: RawItem[] = [];
  for (const line of lines) {
    let raw: unknown;
    try {
      raw = JSON.parse(line.csJson ?? "[]");
    } catch {
      continue;
    }
    const requests = cleanCsRequests(raw) ?? [];
    requests.forEach((request, index) => {
      const type = refundTypeOf(request.type);
      if (!type || csRequestWithdrawn(request)) return;
      const requestedAt = request.at ? new Date(request.at) : null;
      const day = requestedAt && !Number.isNaN(requestedAt.getTime()) ? seoulDateKey(requestedAt) : line.saleDate;
      if (day < from || day > to) return;
      const amounts = csRequestAmounts(request, line.unitPrice, line.unitCost ?? null);
      const amount = Math.max(0, amounts.salesGoods + amounts.salesShipping);
      if (amount <= 0) return;
      items.push({
        key: `${line.id}|${request.at ?? `#${index}`}|${type}`,
        lineId: line.id,
        orderId: line.orderId,
        saleDate: line.saleDate,
        productName: line.productName,
        supplierName: line.supplierName,
        type,
        csStatus: request.status,
        quantity: request.quantity,
        requestedAt: request.at,
        confirmedAt: request.confirmedAt ?? null,
        amount,
        goods: Math.max(0, amounts.salesGoods),
        shipping: amounts.salesShipping,
        sellerKey: sellerKeyOf(line),
        sellerName: line.sellerName?.trim() || "(매출처 없음)",
        done: csRequestDone(request)
      });
    });
  }
  return items;
}

function transferView(transfer: StoredTransfer): RefundTransferView {
  return {
    id: transfer.id,
    sellerKey: transfer.sellerKey,
    sellerName: transfer.sellerName,
    amount: transfer.amount,
    date: transfer.date,
    itemKeys: transfer.itemKeys,
    accountLabel: transfer.accountLabel,
    memo: transfer.memo,
    by: transfer.by,
    at: transfer.at,
    status: transfer.bankMatch ? "confirmed" : "sent",
    bankMatch: transfer.bankMatch
  };
}

/**
 * 송금했어요 → 통장 출금 찾기. 같은 금액 · 날짜 범위 · (보이면) 받는 분 이름 = 예금주. 찾으면 그 출금을 출금 대조 '매출처 환불'로(직접 정한 출금은 그대로).
 * 바뀐 것이 있으면 true(기록 저장)
 */
async function matchTransfers(transfers: StoredTransfer[]) {
  const open = transfers.filter((transfer) => !transfer.bankMatch);
  if (open.length === 0 || !(await purchaseReconcileReady())) return false;
  const env = barobillEnv();
  const used = new Set(transfers.map((transfer) => transfer.bankMatch?.id).filter(Boolean) as string[]);
  let changed = false;
  for (const transfer of open) {
    const rows = await getDb().select().from(bankTransactions).where(and(
      eq(bankTransactions.env, env),
      eq(bankTransactions.direction, "out"),
      eq(bankTransactions.amount, transfer.amount),
      gte(bankTransactions.transDate, shiftRefundDate(transfer.date, -REFUND_MATCH_BEFORE_DAYS)),
      lte(bankTransactions.transDate, shiftRefundDate(transfer.date, REFUND_MATCH_AFTER_DAYS))
    )).limit(20);
    const free = rows.filter((row) => !used.has(row.id) && (!row.decision || row.decision === "refund"));
    const named = transfer.holderKey ? free.filter((row) => [row.remark1, row.remark2].some((text) => text && refundNameKey(text).includes(transfer.holderKey!))) : [];
    const pick = named[0] ?? (free.length === 1 ? free[0] : undefined);
    if (!pick) continue;
    used.add(pick.id);
    transfer.bankMatch = { id: pick.id, date: pick.transDate, amount: pick.amount, name: pick.remark1 || pick.remark2 || null };
    changed = true;
    if (!pick.decision) {
      await getDb().update(bankTransactions).set({ decision: "refund", decisionSupplier: null, decisionRefs: "[]", decisionBy: "환불 송금 자동", decisionAt: new Date().toISOString() }).where(eq(bankTransactions.id, pick.id));
    }
  }
  if (changed) console.info(`[seller-refunds] bank matched ${open.filter((transfer) => transfer.bankMatch).length}/${open.length}`);
  return changed;
}

function cleanRange(input: { from?: unknown; to?: unknown }) {
  const today = seoulDateKey();
  const to = isRefundDate(input.to) ? input.to : today;
  const from = isRefundDate(input.from) ? input.from : shiftRefundDate(to, -(REFUND_DEFAULT_DAYS - 1));
  if (from > to) fail("기간 시작일이 끝날보다 늦어요.");
  if (refundDaysBetween(from, to) > REFUND_MAX_DAYS) fail(`기간은 ${REFUND_MAX_DAYS}일까지 볼 수 있어요.`);
  return { from, to };
}

/** 환불 송금 화면 */
export async function getSellerRefunds(input: { from?: unknown; to?: unknown; tab?: unknown }): Promise<SellerRefundsView> {
  const { from, to } = cleanRange(input);
  const tab: RefundTab = (REFUND_TABS as readonly unknown[]).includes(input.tab) ? input.tab as RefundTab : "todo";
  const [csReady, bankReady, sync] = await Promise.all([salesCsColumnsReady(), purchaseReconcileReady(), readReconcileSync().catch(() => null)]);
  const empty: SellerRefundsView = {
    from, to, tab, sellers: [], transfers: [], csReady, bankReady, bankSyncedAt: sync?.at ?? null,
    totals: { todoAmount: 0, todoCount: 0, todoSellers: 0, waitingAmount: 0, waitingCount: 0, sentAmount: 0, sentCount: 0, confirmedCount: 0, missingAccounts: 0 }
  };
  if (!csReady) return empty;
  const [items, accounts, marks, transfers] = await Promise.all([readRefundItems(from, to), readAccounts(), readMarks(), readTransfers()]);
  if (await matchTransfers(transfers)) await writeStore(TRANSFERS_KEY, transfers);
  const transferById = new Map(transfers.map((transfer) => [transfer.id, transfer]));

  const sellers = new Map<string, RefundSellerView>();
  for (const item of items) {
    const mark = marks[item.key];
    const transfer = mark?.transferId ? transferById.get(mark.transferId) : undefined;
    const status: RefundStatus = mark?.status === "skipped" ? "skipped"
      : mark?.status === "sent" ? (transfer?.bankMatch ? "confirmed" : "sent")
      : item.done ? "todo" : "waiting";
    const view: RefundItemView = {
      key: item.key, lineId: item.lineId, orderId: item.orderId, saleDate: item.saleDate, productName: item.productName, supplierName: item.supplierName,
      type: item.type, csStatus: item.csStatus, quantity: item.quantity, requestedAt: item.requestedAt, confirmedAt: item.confirmedAt,
      amount: item.amount, goods: item.goods, shipping: item.shipping, status, transferId: mark?.transferId ?? null, skippedReason: mark?.status === "skipped" ? mark.reason : null
    };
    let seller = sellers.get(item.sellerKey);
    if (!seller) {
      const stored = accounts[item.sellerKey];
      const account = stored ? parseBankAccount(stored).value : null;
      seller = {
        sellerKey: item.sellerKey,
        sellerName: item.sellerName,
        account: account ? { ...account, updatedAt: stored?.updatedAt ?? null } : null,
        items: [], todoAmount: 0, todoCount: 0, waitingAmount: 0, waitingCount: 0, sentAmount: 0, sentCount: 0
      };
      sellers.set(item.sellerKey, seller);
    }
    seller.items.push(view);
    if (status === "todo") { seller.todoAmount += view.amount; seller.todoCount += 1; }
    if (status === "waiting") { seller.waitingAmount += view.amount; seller.waitingCount += 1; }
    if (status === "sent" || status === "confirmed") { seller.sentAmount += view.amount; seller.sentCount += 1; }
  }
  const all = [...sellers.values()];
  for (const seller of all) seller.items.sort((a, b) => String(b.requestedAt ?? b.saleDate).localeCompare(String(a.requestedAt ?? a.saleDate)));
  const totals = {
    todoAmount: all.reduce((sum, seller) => sum + seller.todoAmount, 0),
    todoCount: all.reduce((sum, seller) => sum + seller.todoCount, 0),
    todoSellers: all.filter((seller) => seller.todoCount > 0).length,
    waitingAmount: all.reduce((sum, seller) => sum + seller.waitingAmount, 0),
    waitingCount: all.reduce((sum, seller) => sum + seller.waitingCount, 0),
    sentAmount: all.reduce((sum, seller) => sum + seller.sentAmount, 0),
    sentCount: all.reduce((sum, seller) => sum + seller.sentCount, 0),
    confirmedCount: all.reduce((sum, seller) => sum + seller.items.filter((item) => item.status === "confirmed").length, 0),
    missingAccounts: all.filter((seller) => seller.todoCount > 0 && !seller.account).length
  };
  const shown = all
    .map((seller) => ({ ...seller, items: seller.items.filter((item) => tab === "all" || (tab === "todo" ? item.status === "todo" : tab === "waiting" ? item.status === "waiting" : item.status === "sent" || item.status === "confirmed")) }))
    .filter((seller) => seller.items.length > 0)
    .sort((a, b) => b.todoAmount - a.todoAmount || b.waitingAmount - a.waitingAmount || a.sellerName.localeCompare(b.sellerName, "ko"));
  const recentTransfers = transfers.filter((transfer) => transfer.date >= shiftRefundDate(from, -REFUND_MATCH_AFTER_DAYS)).slice(-200).reverse().map(transferView);
  return { from, to, tab, sellers: shown, totals, transfers: recentTransfers, csReady, bankReady, bankSyncedAt: sync?.at ?? null };
}

/** 매출처 환불 계좌 저장(세 칸 모두 비우면 지움) */
export async function saveSellerRefundAccount(input: { sellerKey?: unknown; sellerName?: unknown; bankName?: unknown; accountNumber?: unknown; accountHolder?: unknown }, by: string | null) {
  const sellerKey = typeof input.sellerKey === "string" ? input.sellerKey.trim().slice(0, 200) : "";
  if (!/^(id|name):.+/.test(sellerKey)) fail("매출처를 확인해 주세요.");
  const { value, error } = parseBankAccount({ bankName: input.bankName, accountNumber: input.accountNumber, accountHolder: input.accountHolder });
  if (error) fail(error);
  const accounts = await readAccounts();
  if (value) {
    accounts[sellerKey] = { ...value, sellerName: String(input.sellerName ?? "").trim().slice(0, 160), updatedAt: new Date().toISOString(), updatedBy: by ? by.slice(0, 120) : null };
  } else {
    delete accounts[sellerKey];
  }
  await writeStore(ACCOUNTS_KEY, accounts);
  return { sellerKey, account: value ? { ...value, updatedAt: accounts[sellerKey]?.updatedAt ?? null } : null };
}

/** 고른 요청들을 한 번에(매출처 하나) '송금했어요' — 금액은 고른 요청 합계, 날짜는 오늘(바꿀 수 있음) */
export async function markRefundsSent(input: { sellerKey?: unknown; keys?: unknown; date?: unknown; memo?: unknown }, by: string | null) {
  const sellerKey = typeof input.sellerKey === "string" ? input.sellerKey : "";
  const keys = Array.isArray(input.keys) ? [...new Set(input.keys.filter((key): key is string => typeof key === "string").map((key) => key.slice(0, 300)))] : [];
  if (!sellerKey || keys.length === 0) fail("송금한 환불 건을 골라 주세요.");
  if (keys.length > 200) fail("한 번에 200건까지 표시할 수 있어요.");
  const date = isRefundDate(input.date) ? input.date : seoulDateKey();
  const items = (await readRefundItems(shiftRefundDate(date, -REFUND_MAX_DAYS), shiftRefundDate(seoulDateKey(), 1))).filter((item) => keys.includes(item.key));
  if (items.length !== keys.length) fail("고른 환불 건 중 찾지 못한 것이 있어요. 새로 고친 뒤 다시 골라 주세요.", 409);
  if (items.some((item) => item.sellerKey !== sellerKey)) fail("한 번에 한 매출처의 환불만 표시할 수 있어요.");
  const marks = await readMarks();
  if (items.some((item) => marks[item.key]?.status === "sent")) fail("이미 '송금했어요'로 표시한 건이 있어요. 새로 고친 뒤 다시 골라 주세요.", 409);
  const accounts = await readAccounts();
  const account = accounts[sellerKey] ? parseBankAccount(accounts[sellerKey]).value : null;
  const now = new Date().toISOString();
  const transfer: StoredTransfer = {
    id: crypto.randomUUID(),
    sellerKey,
    sellerName: items[0]?.sellerName ?? "",
    amount: items.reduce((sum, item) => sum + item.amount, 0),
    date,
    itemKeys: keys,
    accountLabel: maskedBankLabel(account),
    holderKey: account ? refundNameKey(account.accountHolder) || null : null,
    memo: typeof input.memo === "string" && input.memo.trim() ? input.memo.trim().slice(0, 200) : null,
    by: by ? by.slice(0, 120) : null,
    at: now,
    bankMatch: null
  };
  for (const key of keys) marks[key] = { status: "sent", transferId: transfer.id, reason: null, by: transfer.by, at: now };
  const transfers = await readTransfers();
  transfers.push(transfer);
  await matchTransfers([transfer]).catch(() => false);
  await writeStore(MARKS_KEY, marks);
  await writeStore(TRANSFERS_KEY, transfers.slice(-KEEP_TRANSFERS));
  console.info(`[seller-refunds] sent ${keys.length} item(s)${transfer.bankMatch ? " (bank matched)" : ""}`);
  return { transfer: transferView(transfer) };
}

/** 송금 안 함(발주오라 예치금으로 돌려줌 등) · 되돌리기(clear) */
export async function markRefundsSkipped(input: { keys?: unknown; reason?: unknown; clear?: unknown }, by: string | null) {
  const keys = Array.isArray(input.keys) ? input.keys.filter((key): key is string => typeof key === "string").slice(0, 200) : [];
  if (keys.length === 0) fail("환불 건을 골라 주세요.");
  const marks = await readMarks();
  const now = new Date().toISOString();
  for (const key of keys) {
    if (marks[key]?.status === "sent") continue;
    if (input.clear === true) delete marks[key];
    else marks[key] = { status: "skipped", transferId: null, reason: typeof input.reason === "string" && input.reason.trim() ? input.reason.trim().slice(0, 120) : "송금 안 함", by: by ? by.slice(0, 120) : null, at: now };
  }
  await writeStore(MARKS_KEY, marks);
  return { count: keys.length };
}

/** '송금했어요' 되돌리기(잘못 눌렀을 때) — 통장 확인으로 출금 대조에 넣은 '매출처 환불'도 자동으로 넣은 것이면 뺌 */
export async function undoRefundTransfer(transferId: unknown) {
  if (typeof transferId !== "string" || !transferId) fail("송금 기록을 확인해 주세요.");
  const transfers = await readTransfers();
  const index = transfers.findIndex((transfer) => transfer.id === transferId);
  if (index < 0) fail("송금 기록을 찾지 못했어요.", 404);
  const [transfer] = transfers.splice(index, 1);
  const marks = await readMarks();
  for (const key of transfer.itemKeys) if (marks[key]?.transferId === transfer.id) delete marks[key];
  if (transfer.bankMatch && (await purchaseReconcileReady())) {
    await getDb().update(bankTransactions).set({ decision: null, decisionSupplier: null, decisionRefs: null, decisionBy: null, decisionAt: null })
      .where(and(eq(bankTransactions.id, transfer.bankMatch.id), eq(bankTransactions.decision, "refund"), eq(bankTransactions.decisionBy, "환불 송금 자동")));
  }
  await writeStore(MARKS_KEY, marks);
  await writeStore(TRANSFERS_KEY, transfers);
  return { undone: transfer.itemKeys.length };
}

/**
 * 대량이체 엑셀: 고른 요청을 매출처마다 한 줄(합계)로. 칸 = 입금은행 · 입금계좌번호 · 입금액 · 받는 분 통장 표시 · 내 통장 표시 · 예금주(확인용) · 매출처 · 건수.
 * 은행마다 양식이 조금씩 달라요 — 하나은행 기업뱅킹 '대량이체' 양식과 칸 순서를 한 번 견줘 보고 올려 주세요.
 */
export async function refundBulkWorkbook(input: { keys?: unknown }) {
  const keys = Array.isArray(input.keys) ? input.keys.filter((key): key is string => typeof key === "string") : [];
  if (keys.length === 0) fail("대량이체 파일에 넣을 환불 건을 골라 주세요.");
  const today = seoulDateKey();
  const items = (await readRefundItems(shiftRefundDate(today, -REFUND_MAX_DAYS), shiftRefundDate(today, 1))).filter((item) => keys.includes(item.key));
  if (items.length === 0) fail("고른 환불 건을 찾지 못했어요. 새로 고친 뒤 다시 골라 주세요.", 409);
  const accounts = await readAccounts();
  const bySeller = new Map<string, { name: string; amount: number; count: number }>();
  for (const item of items) {
    const current = bySeller.get(item.sellerKey) ?? { name: item.sellerName, amount: 0, count: 0 };
    current.amount += item.amount;
    current.count += 1;
    bySeller.set(item.sellerKey, current);
  }
  const missing = [...bySeller.entries()].filter(([key]) => !accounts[key] || !parseBankAccount(accounts[key]).value).map(([, value]) => value.name);
  if (missing.length > 0) fail(`환불 계좌가 없는 매출처가 있어요: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` 외 ${missing.length - 5}곳` : ""}. 먼저 계좌를 적어 주세요.`);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("대량이체");
  sheet.columns = [
    { header: "입금은행", key: "bank", width: 14 },
    { header: "입금계좌번호", key: "account", width: 22 },
    { header: "입금액", key: "amount", width: 14 },
    { header: "받는분통장표시", key: "recipientMemo", width: 16 },
    { header: "내통장표시", key: "myMemo", width: 16 },
    { header: "예금주(확인용)", key: "holder", width: 16 },
    { header: "매출처", key: "seller", width: 22 },
    { header: "환불 건수", key: "count", width: 10 }
  ];
  for (const [key, value] of bySeller) {
    const account = parseBankAccount(accounts[key]).value as SupplierBankAccount;
    sheet.addRow({
      bank: account.bankName,
      account: account.accountNumber.replace(/\D/g, ""),
      amount: value.amount,
      recipientMemo: refundRecipientMemo(),
      myMemo: refundMyMemo(value.name),
      holder: account.accountHolder,
      seller: value.name,
      count: value.count
    });
  }
  sheet.getColumn("account").numFmt = "@";
  sheet.getColumn("amount").numFmt = "#,##0";
  sheet.getRow(1).font = { bold: true };
  const buffer = await workbook.xlsx.writeBuffer();
  console.info(`[seller-refunds] bulk file ${bySeller.size} seller(s), ${items.length} item(s)`);
  return { bytes: new Uint8Array(buffer as ArrayBuffer), filename: `환불_대량이체_${today}.xlsx`, sellers: bySeller.size, total: [...bySeller.values()].reduce((sum, value) => sum + value.amount, 0) };
}

