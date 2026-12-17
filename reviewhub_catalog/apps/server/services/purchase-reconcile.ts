// 통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서 대조(2026-12-14 관리자 요청 "공급사에 돈을 보내면 공급사가 세금계산서를 발행해 줘야 하는데
// 깜빡하는 경우가 있어 — 통장에서 출금할 때마다 그 거래의 세금계산서를 받았는지 DB센터에서 대조 · 바로빌로 자동").
//  · 가져오기(바로빌 — 화면 '지금 가져오기' · 화면을 열 때 30분 넘게 지났으면 · 매일 아침 8시 정산 메일 cron 뒤):
//    통장 입출금 = 계좌조회 GetBankAccountEx2(등록 계좌) → GetPeriodBankAccountTransLog(2026-12-17부터 입금·출금 함께 TransDirection 1 — 그 전에는
//    출금만 3 · 대조는 출금만 읽음, 100건씩) → bank_transactions
//    받은 세금계산서 = 홈택스 매입매출 조회 GetPeriodTaxInvoicePurchaseListEx(과세+영세 · 면세, 작성일자, 100건씩) → purchase_tax_invoices
//    (계좌 등록·홈택스 부서사용자 아이디 등록은 바로빌 화면에서 — 은행·홈택스 비밀번호는 DB센터에 두지 않음, 둘 다 바로빌 월정액 서비스)
//  · 대조: packages/shared/src/purchase-reconcile.ts(출금 → 공급사·지급 기록 → 세금계산서). 값은 바꾸지 않고 짝만 짓습니다.
//    같은 날 두 번째 요청("메뉴를 따로 — 실시간 월별로 쭉 대조, 통장 출금 금액 = 공급사한테 받은 세금계산서")으로 화면은 관리자 메뉴
//    '출금 대조'(/admin/purchaseReconcile)로 옮겼고, 응답에 달마다(months)·공급사마다(bySupplier) 합계를 더했습니다(주소는 그대로).
//  · 운영 서버(BAROBILL_ENV=live)에서만: 홈택스 자료로 짝지어진 지급은 물품 대금 세금계산서 '발행 확인'을 저절로(공급사 센터 '세금계산서
//    발행할 것'에서도 빠짐). 시험 서버 자료로는 정산 기록을 바꾸지 않습니다.
//  · 관리자가 정하는 것: 출금마다 '공급사 지급 아님' · '매출처(위탁셀러) 환불' · '이 공급사' · 원래대로(bank_transactions.decision* —
//    decision 글자 ignore · refund · supplier) + 같은 받는 분은 다음부터도(baljuora_sync_store "purchase_reconcile_rules").
//    마지막 가져오기 결과는 "purchase_reconcile_sync".
//  · 2026-12-15 두 번째 요청: 대조 시작 2026-08-01(RECONCILE_START_DATE — 출금·세금계산서를 그때부터 가져오고 달 목록도 8월부터, 정산 기록은
//    그대로 정산 시작 2026-11-01부터) · 매출처(위탁셀러) 환불 · 고친 출금 모아 보기(list=decided) · 정한 것 바로 되돌리기(POST …/reconcile/undo —
//    정할 때 바뀌기 전 값을 "purchase_reconcile_undo"에 하루 동안 둠, 그 뒤 다시 바뀌었으면 되돌리지 않음)
//  · 2026-12-15 네 번째 요청("1월부터 쭉 보이게 — 그래야 정산이 정확"): 대조 시작 2026-01-01 · 바로빌 200일 한도 앞쪽은 190일씩 한 번만 채움
//    (fillOlder · "purchase_reconcile_backfill") · 바로빌에 없는 예전 통장 출금·세금계산서는 '예전 내역 올리기'(services/reconcile-import.ts —
//    올린 줄은 id·입출금내역 키가 "file:"로 시작) · 읽을 때 같은 출금(올린 줄 ↔ 바로빌 줄)·같은 승인번호('-' 있고 없고)는 한 번만
//  · 2026-12-16(관리자 "그 달 총 입금금액 · 총 출금금액 두 줄로 — 더 깔끔하게 처리"): 달마다 대조 판 아래 '총 입금' · '총 출금' — 화면은 입금을
//    따로 읽어 달마다 더함(loadDepositTotals, 대조는 출금만). 그때 바로빌도 입금을 저장한다고 잘못 알았는데 가져오기는 출금만(TransDirection 3)이었음 →
//    2026-12-17(관리자 "올렸어 확인해줘" 뒤 운영 기록으로 확인)부터 입금·출금 함께(TransDirection 1) · 예전 기간도 한 번 다시(BANK_FETCH_SIGN)
//  · 기록(console)에는 계좌번호·금액·받는 분 이름을 남기지 않습니다(건수·날짜만).
import { createHash, randomUUID } from "node:crypto";
import { and, eq, gte, ne, sql } from "drizzle-orm";
import { formatTaxBusinessNumber, isTaxInvoiceMonth, monthsBetween } from "@repo/shared/tax-invoice-records";
import { bankHistoryGaps, withoutDuplicateImports, withoutDuplicateInvoices } from "@repo/shared/reconcile-import";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import {
  addDays,
  bankCoverageStart,
  bankMonthTotals,
  combineInvoiceStatus,
  counterpartyKeyOf,
  digitsOnly,
  fixedAtOf,
  formatApprovalNo,
  isPayoutBeforeBank,
  RECONCILE_ALL_MONTHS,
  RECONCILE_LIST_KINDS,
  RECONCILE_LIST_LIMIT,
  RECONCILE_MONTHS_LIMIT,
  RECONCILE_START_DATE,
  reconcileMonthRows,
  reconcilePieces,
  reconcilePurchases,
  reconcileSupplierRows,
  invoiceIssuerSuppliers,
  type CounterpartyRule,
  type ObligationResult,
  type PurchaseReconcileView,
  type ReconcileAmount,
  type ReconcileDecideResult,
  type ReconcileDecision,
  type ReconcileDecisionKind,
  type ReconcileInvoiceInput,
  type ReconcileInvoiceSummary,
  type ReconcileListKind,
  type ReconcilePayoutBrief,
  type ReconcilePayoutInput,
  type ReconcilePiece,
  type ReconcileResult,
  type ReconcileRuleBrief,
  type ReconcileSupplierInput,
  type ReconcileSyncPart,
  type ReconcileSyncState,
  type ReconcileUndoResult,
  type ReconcileWithdrawalInput,
  type ReconcileWithdrawalRow,
  type WithdrawalResult
} from "@repo/shared/purchase-reconcile";
import { DatabaseError, getDb } from "../_core/db";
import { bankTransactions, purchaseTaxInvoices, supplierSettlements, suppliers, type BankTransactionRow, type PurchaseTaxInvoiceRow } from "../db/schema";
import { readSyncStore, writeSyncStore } from "./baljuora-sync";
import { deletedSupplierKeys } from "./supplier-deleted";
import { barobillContext, barobillEnv, barobillErrorMessage, readBarobillSettings } from "./barobill";
import { BarobillHttpError, barobillCodeOf, callBarobill, callBarobillString, xmlBlocks, xmlText } from "./barobill-client";
import { readSupplierBankAccounts } from "./supplier-invoice";
import { payoutPeriodOfKey, readGoodsInvoices, readPaidInfos, settlementStartDate, writeGoodsInvoice, type GoodsInvoiceInfo } from "./supplier-settlement";

export const RECONCILE_SYNC_KEY = "purchase_reconcile_sync";
export const RECONCILE_RULES_KEY = "purchase_reconcile_rules";
/** 예전 기간 채우기(2026-12-15 네 번째 요청 — 대조 시작 1월): 바로빌 환경마다 다 가져온 가장 이른 날(통장 출금 · 세금계산서) */
export const RECONCILE_BACKFILL_KEY = "purchase_reconcile_backfill";
/** '예전 내역 올리기' 기록(services/reconcile-import.ts가 쓰고 · 화면 응답이 입금을 넣기 전 기록 수를 셈) */
export const RECONCILE_IMPORTS_KEY = "purchase_reconcile_imports";
/** 정한 것 되돌리기(바뀌기 전 값) — 최근 UNDO_KEEP번 · 하루 동안 */
export const RECONCILE_UNDO_KEY = "purchase_reconcile_undo";
const UNDO_KEEP = 60;
const UNDO_MAX_AGE_MS = 24 * 60 * 60_000;
/** 화면을 열 때 이만큼 지났으면 다시 가져옴 */
const STALE_MS = 30 * 60_000;
/** 한 번 가져올 때 쓰는 시간(넘으면 다음 가져오기에서 이어서 — 저장은 하던 데까지) */
const SYNC_BUDGET_MS = 22_000;
/** 서버 함수는 60초에 끊김(api/index.mjs maxDuration) — 가져오기는 이 시각 전에 끝냄. 부르는 쪽이 안 주면 지금부터 50초 */
const DEFAULT_DEADLINE_MS = 50_000;
/** 시작할 때 이만큼 안 남았으면 가져오지 않음(바로빌 아이디 확인 한 번이 25초까지 걸릴 수 있어서) */
const MIN_START_MS = 30_000;
/** 바로빌 요청 하나의 시간 제한(남은 시간에 맞춰 줄임) */
const CALL_TIMEOUT_MS = 25_000;
/** 출금은 출금 대조 시작일(RECONCILE_START_DATE, 2026-01-01)부터, 세금계산서는 그 한 달 전부터(작성일자) 가져오되 바로빌은 한 번에 200일까지라
 *  가져올 때마다 최근 190일을 다시 가져오고, 그 앞쪽은 190일씩 한 번만 채움(RECONCILE_BACKFILL_KEY — 다 채운 가장 이른 날).
 *  2026-12-15 전에는 정산 시작(11-01)부터 · 출금 120일 · 세금계산서 150일, 같은 날 두 번째 요청부터 8월 1일, 네 번째 요청부터 1월 1일 */
const FETCH_MAX_DAYS = 190;
/** 바로빌 통장 내역을 가져오는 방향 표시(예전 기간 채우기 기록의 계좌 목록 앞에 붙음) — 바뀌면 예전 기간을 한 번 다시 채움.
 *  2026-12-17 "inout": 입금·출금 함께(TransDirection 1) — 그 전 기록(출금만 3)은 계좌 목록만 있어 1월부터 한 번 다시 가져옴 */
const BANK_FETCH_SIGN = "inout";
export const AUTO_CONFIRMED_BY = "홈택스 자동 대조";

function fail(message: string, status = 400): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

function errorTexts(error: unknown) {
  const cause = (error as { cause?: { message?: string } })?.cause;
  return [error instanceof Error ? error.message : String(error), cause?.message ?? ""];
}

function isMissingTable(error: unknown) {
  return errorTexts(error).some((text) => /no such table/i.test(text) && (text.includes("bank_transactions") || text.includes("purchase_tax_invoices")));
}

function isMissingSettlements(error: unknown) {
  return errorTexts(error).some((text) => /no such table/i.test(text) && text.includes("supplier_settlements"));
}

let readyCache: boolean | null = null;
let running: Promise<ReconcileSyncState> | null = null;

/** migration 045 표가 이 DB에 있으면 true(같은 서버 안에서는 기억) */
export async function purchaseReconcileReady(): Promise<boolean> {
  if (readyCache !== null) return readyCache;
  try {
    await getDb().select({ id: bankTransactions.id }).from(bankTransactions).limit(1);
    await getDb().select({ key: purchaseTaxInvoices.ntsSendKey }).from(purchaseTaxInvoices).limit(1);
    readyCache = true;
  } catch (error) {
    if (!isMissingTable(error)) throw error;
    readyCache = false;
    console.warn("[purchase-reconcile] migration 045 표가 아직 없어 출금·세금계산서를 저장하지 않아요(운영 배포 뒤 자동으로 쓸 수 있음)");
  }
  return readyCache;
}

/** 테스트용 */
export function resetPurchaseReconcileForTest() {
  readyCache = null;
  running = null;
}

const EMPTY_SYNC: ReconcileSyncState = { at: null, env: null, trigger: null, bank: null, invoices: null, autoConfirmed: 0 };

export async function readReconcileSync(): Promise<ReconcileSyncState> {
  const stored = await readSyncStore<Partial<ReconcileSyncState> | null>(RECONCILE_SYNC_KEY, null);
  return stored && typeof stored === "object" ? { ...EMPTY_SYNC, ...stored } : EMPTY_SYNC;
}

async function readRules(): Promise<Record<string, CounterpartyRule>> {
  const stored = await readSyncStore<unknown>(RECONCILE_RULES_KEY, {});
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const rules: Record<string, CounterpartyRule> = {};
  for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
    const item = value as Partial<CounterpartyRule> & { supplierName?: unknown };
    const by = typeof item?.by === "string" ? item.by : null;
    const at = typeof item?.at === "string" ? item.at : null;
    if (item?.kind === "ignore" || item?.kind === "refund") rules[key] = { kind: item.kind, by, at };
    else if (item?.kind === "supplier" && typeof item.supplierName === "string" && item.supplierName) rules[key] = { kind: "supplier", supplierName: item.supplierName, by, at };
  }
  return rules;
}

type BackfillState = { bank: string | null; bankAccounts: string; invoices: string | null };

async function readBackfill(env: string): Promise<BackfillState> {
  const stored = await readSyncStore<Record<string, Partial<BackfillState>> | null>(RECONCILE_BACKFILL_KEY, null);
  const item = stored && typeof stored === "object" ? stored[env] : null;
  const date = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
  return { bank: date(item?.bank), bankAccounts: typeof item?.bankAccounts === "string" ? item.bankAccounts : "", invoices: date(item?.invoices) };
}

async function writeBackfill(env: string, state: BackfillState) {
  const stored = await readSyncStore<Record<string, BackfillState> | null>(RECONCILE_BACKFILL_KEY, null);
  await writeSyncStore(RECONCILE_BACKFILL_KEY, { ...(stored && typeof stored === "object" ? stored : {}), [env]: state });
}

/** 규칙 두 개가 같은지(되돌리기 전에 그 뒤 바뀌지 않았는지 볼 때) */
function sameRule(a: CounterpartyRule | null | undefined, b: CounterpartyRule | null | undefined) {
  if (!a || !b) return !a && !b;
  const name = (rule: CounterpartyRule) => (rule.kind === "supplier" ? rule.supplierName : null);
  return a.kind === b.kind && name(a) === name(b) && (a.by ?? null) === (b.by ?? null) && (a.at ?? null) === (b.at ?? null);
}

// ── 바로빌 응답 읽기 ─────────────────────────────────────────────────────────────

const text = (block: string, tag: string) => (xmlText(block, tag) ?? "").trim();

/** "1,234" · "-5000" → 원(정수) */
function amountOf(value: string) {
  const number = Number(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(number) ? Math.round(number) : 0;
}

/** "20261214093015" · "20261214" → "2026-12-14" */
function dateOf(value: string): string | null {
  const digits = digitsOnly(value);
  return digits.length >= 8 ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}` : null;
}

/** 바로빌 등록 계좌(계좌번호 전체는 서버 안에서만 — 화면·기록에는 열쇠·끝 4자리만). cycle = 수집주기(MINUTE10 … DAY1, 모르면 "") */
export type BankAccountInfo = { num: string; bankName: string; alias: string; cycle: string };

/** 계좌를 가르는 열쇠(계좌번호 SHA-256 앞 16자리) — 저장·화면에는 계좌번호 전체 대신 이것과 끝 4자리만 */
export function bankAccountKey(num: string) {
  return createHash("sha256").update(digitsOnly(num)).digest("hex").slice(0, 16);
}

export function parseBankAccounts(xml: string): { code: number | null; accounts: BankAccountInfo[] } {
  const accounts: BankAccountInfo[] = [];
  for (const block of xmlBlocks(xml, "BankAccountEx")) {
    const raw = text(block, "BankAccountNum");
    const code = barobillCodeOf(raw);
    if (code !== null) {
      if (accounts.length === 0) return { code, accounts: [] };
      continue;
    }
    const num = digitsOnly(raw);
    if (!num || accounts.some((account) => account.num === num)) continue;
    accounts.push({ num, bankName: (text(block, "BankName") || text(block, "BankCode")).slice(0, 30), alias: text(block, "Alias").slice(0, 50), cycle: text(block, "CollectCycle").slice(0, 12) });
  }
  return { code: null, accounts };
}

type PagedRows<T> = { code: number | null; maxPage: number; rows: T[] };

function pageHead(xml: string): { code: number | null; maxPage: number } {
  const current = Number(text(xml, "CurrentPage") || NaN);
  if (!Number.isFinite(current)) return { code: -10000, maxPage: 0 };
  if (current < 0) return { code: current, maxPage: 0 };
  return { code: null, maxPage: Math.max(0, Number(text(xml, "MaxPageNum")) || 0) };
}

export function parseBankLogs(xml: string, env: string, account: BankAccountInfo, now: string): PagedRows<typeof bankTransactions.$inferInsert> {
  const head = pageHead(xml);
  if (head.code !== null) return { ...head, rows: [] };
  const rows: Array<typeof bankTransactions.$inferInsert> = [];
  for (const block of xmlBlocks(xml, "BankAccountTransLog")) {
    const ref = text(block, "TransRefKey");
    const stamp = digitsOnly(text(block, "TransDT"));
    const date = dateOf(stamp);
    if (!ref || !date) continue;
    const time = stamp.length >= 12 ? `${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14) || "00"}` : "00:00:00";
    const withdraw = amountOf(text(block, "Withdraw"));
    const deposit = amountOf(text(block, "Deposit"));
    const directionText = text(block, "TransDirection");
    const direction = directionText.includes("출금") || (withdraw > 0 && deposit === 0) ? "out" : directionText.includes("입금") || deposit > 0 ? "in" : "other";
    const balance = text(block, "Balance");
    const accountKey = bankAccountKey(account.num);
    rows.push({
      id: `${accountKey}|${ref.slice(0, 40)}`,
      env,
      accountKey,
      accountTail: account.num.slice(-4),
      bankName: account.bankName || null,
      transRefKey: ref.slice(0, 40),
      direction,
      amount: direction === "in" ? deposit : withdraw,
      balance: balance ? amountOf(balance) : null,
      transAt: `${date}T${time}`,
      transDate: date,
      transType: text(block, "TransType").slice(0, 60) || null,
      office: text(block, "TransOffice").slice(0, 60) || null,
      remark1: text(block, "TransRemark1").slice(0, 120) || null,
      remark2: text(block, "TransRemark2").slice(0, 120) || null,
      memo: text(block, "Memo").slice(0, 120) || null,
      importedAt: now,
      updatedAt: now
    });
  }
  return { ...head, rows };
}

export function parsePurchaseInvoices(xml: string, env: string, now: string): PagedRows<typeof purchaseTaxInvoices.$inferInsert> {
  const head = pageHead(xml);
  if (head.code !== null) return { ...head, rows: [] };
  const rows: Array<typeof purchaseTaxInvoices.$inferInsert> = [];
  for (const block of xmlBlocks(xml, "SimpleTaxInvoiceEx2")) {
    const key = text(block, "NTSSendKey");
    const writeDate = dateOf(text(block, "WriteDate"));
    const corpNum = digitsOnly(text(block, "InvoicerCorpNum") || text(block, "CorpNum"));
    if (!key || !writeDate || !corpNum) continue;
    const late = text(block, "LateIssueYN");
    rows.push({
      ntsSendKey: key.slice(0, 40),
      env,
      taxType: Number(text(block, "TaxType")) || 1,
      modifyCode: text(block, "ModifyCode") || "0",
      purposeType: Number(text(block, "PurposeType")) || null,
      writeDate,
      issueDate: dateOf(text(block, "IssueDT")),
      sendDate: dateOf(text(block, "NTSSendDT")),
      invoicerCorpNum: corpNum,
      invoicerName: (text(block, "InvoicerCorpName") || text(block, "CorpName")).slice(0, 120) || null,
      invoicerCeo: (text(block, "InvoicerCEOName") || text(block, "CEOName")).slice(0, 60) || null,
      supplyAmount: amountOf(text(block, "AmountTotal")),
      taxAmount: amountOf(text(block, "TaxTotal")),
      totalAmount: amountOf(text(block, "TotalAmount")),
      itemName: text(block, "ItemName").slice(0, 120) || null,
      lateIssue: late ? Number(late) || 0 : null,
      importedAt: now,
      updatedAt: now
    });
  }
  return { ...head, rows };
}

async function upsertBank(rows: Array<typeof bankTransactions.$inferInsert>) {
  for (let index = 0; index < rows.length; index += 25) {
    await getDb().insert(bankTransactions).values(rows.slice(index, index + 25)).onConflictDoUpdate({
      target: bankTransactions.id,
      // 관리자가 정한 것(decision*)과 처음 가져온 때(importedAt)는 그대로
      set: {
        bankName: sql`excluded.bankName`,
        direction: sql`excluded.direction`,
        amount: sql`excluded.amount`,
        balance: sql`excluded.balance`,
        transAt: sql`excluded.transAt`,
        transDate: sql`excluded.transDate`,
        transType: sql`excluded.transType`,
        office: sql`excluded.office`,
        remark1: sql`excluded.remark1`,
        remark2: sql`excluded.remark2`,
        memo: sql`excluded.memo`,
        updatedAt: sql`excluded.updatedAt`
      }
    });
  }
}

async function upsertInvoices(rows: Array<typeof purchaseTaxInvoices.$inferInsert>) {
  for (let index = 0; index < rows.length; index += 25) {
    await getDb().insert(purchaseTaxInvoices).values(rows.slice(index, index + 25)).onConflictDoUpdate({
      target: purchaseTaxInvoices.ntsSendKey,
      set: {
        env: sql`excluded.env`,
        taxType: sql`excluded.taxType`,
        modifyCode: sql`excluded.modifyCode`,
        purposeType: sql`excluded.purposeType`,
        writeDate: sql`excluded.writeDate`,
        issueDate: sql`excluded.issueDate`,
        sendDate: sql`excluded.sendDate`,
        invoicerCorpNum: sql`excluded.invoicerCorpNum`,
        invoicerName: sql`excluded.invoicerName`,
        invoicerCeo: sql`excluded.invoicerCeo`,
        supplyAmount: sql`excluded.supplyAmount`,
        taxAmount: sql`excluded.taxAmount`,
        totalAmount: sql`excluded.totalAmount`,
        itemName: sql`excluded.itemName`,
        lateIssue: sql`excluded.lateIssue`,
        updatedAt: sql`excluded.updatedAt`
      }
    });
  }
}

const ymd = (date: string) => date.replace(/-/g, "");

export function httpMessage(error: unknown) {
  if (error instanceof BarobillHttpError) return error.message;
  if (error instanceof DatabaseError) return error.message;
  return "바로빌에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.";
}

// ── 가져오기 ───────────────────────────────────────────────────────────────────

/**
 * 바로빌에서 통장 출금·받은 세금계산서를 가져와 저장하고, 운영 서버면 짝지어진 지급의 '발행 확인'을 저절로 합니다.
 * 같은 서버에서 이미 가져오는 중이면 그 결과를 기다립니다. 바로빌 준비가 안 됐으면 까닭만 적고 끝냅니다.
 */
export async function syncPurchaseReconcile(options: { trigger: "cron" | "admin" | "view"; deadline?: number }): Promise<ReconcileSyncState> {
  if (running) return running;
  const deadline = options.deadline ?? Date.now() + DEFAULT_DEADLINE_MS;
  running = (async () => {
    try {
      return await runSync(options.trigger, deadline);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function runSync(trigger: string, deadline: number): Promise<ReconcileSyncState> {
  if (!(await purchaseReconcileReady())) return { ...EMPTY_SYNC, trigger };
  const started = Date.now();
  const left = () => deadline - Date.now();
  if (left() < MIN_START_MS) {
    // 아침 cron에서 정산 메일이 오래 걸린 날 등 — 마지막 결과는 그대로 두고 다음 가져오기(화면을 열 때)에서
    console.info(`[purchase-reconcile] sync skipped ${JSON.stringify({ trigger, reason: "time", secondsLeft: Math.max(0, Math.round(left() / 1000)) })}`);
    return { ...EMPTY_SYNC, trigger };
  }
  const overBudget = () => Date.now() - started > SYNC_BUDGET_MS || left() < 12_000;
  const timeout = () => Math.max(2_000, Math.min(CALL_TIMEOUT_MS, left() - 5_000));
  const now = new Date().toISOString();
  const today = seoulDateKey();
  const recent = addDays(today, -FETCH_MAX_DAYS);
  const bankFrom = [RECONCILE_START_DATE, recent].sort()[1];
  const invoiceFrom = [addDays(RECONCILE_START_DATE, -31), recent].sort()[1];
  // 이번에 바로빌이 준 가장 이른 출금일·세금계산서 작성일(서버 기록 — 바로빌이 어디부터 내역을 주는지 보려고, 날짜만)
  let bankFirst: string | null = null;
  let invoiceFirst: string | null = null;
  const earlier = (current: string | null, dates: string[]) => dates.reduce<string | null>((first, date) => (first === null || date < first ? date : first), current);
  const state: ReconcileSyncState = { at: now, env: barobillEnv(), trigger, bank: null, invoices: null, autoConfirmed: 0 };
  let context: Awaited<ReturnType<typeof barobillContext>>;
  try {
    context = await barobillContext();
  } catch (error) {
    const message = httpMessage(error);
    state.bank = { ok: false, error: message, rows: 0, from: null, to: null, partial: false, accounts: [] };
    state.invoices = { ok: false, error: message, rows: 0, from: null, to: null, partial: false };
    await writeSyncStore(RECONCILE_SYNC_KEY, state);
    console.info(`[purchase-reconcile] sync skipped ${JSON.stringify({ trigger, reason: "barobill" })}`);
    return state;
  }
  const { env, key, corpNum, userId } = context;
  state.env = env;

  // 서버 기록에 남길 까닭(바로빌 오류 코드 · 계좌 없음 · 연결 실패 — 계좌번호·금액·이름은 남기지 않음)
  let bankIssue: number | "no_account" | "http" | null = null;
  let invoiceIssue: number | "http" | null = null;

  // 한 기간(바로빌 한 번 조회 한도 200일 안) 가져오기 — 최근 기간과 예전 기간 채우기가 같이 씀
  // rows = 출금 줄 수(화면 '통장 출금 N건'·서버 기록 withdrawals · 세금계산서는 장 수) · deposits = 입금 줄 수(2026-12-17부터 함께 가져옴)
  type RangeResult = { rows: number; deposits: number; first: string | null; partial: boolean; error: string | null; code: number | null };
  const fetchBankRange = async (accounts: BankAccountInfo[], from: string, to: string): Promise<RangeResult> => {
    const out: RangeResult = { rows: 0, deposits: 0, first: null, partial: false, error: null, code: null };
    for (const account of accounts) {
      for (let page = 1; page <= 50; page += 1) {
        if (overBudget()) {
          out.partial = true;
          return out;
        }
        // 최근 것부터(OrderDirection 2 = DESC) — 기간이 길어 시간이 모자라 중간에 멈춰도 최근 내역은 먼저 저장 ·
        // TransDirection 1 = 입금·출금 함께(2 입금만 · 3 출금만 — 2026-12-16까지 3이라 바로빌 입금이 없었음). 대조는 출금만, 입금은 달마다 '총 입금'
        const parsed = parseBankLogs(await callBarobill(env, "BANKACCOUNT", "GetPeriodBankAccountTransLog", [
          ["CERTKEY", key], ["CorpNum", corpNum], ["ID", userId], ["BankAccountNum", account.num],
          ["StartDate", ymd(from)], ["EndDate", ymd(to)], ["TransDirection", 1], ["CountPerPage", 100], ["CurrentPage", page], ["OrderDirection", 2]
        ], timeout()), env, account, now);
        if (parsed.code !== null) {
          out.code = parsed.code;
          out.error = `${account.bankName || "계좌"} ${account.num.slice(-4)}: ${await barobillErrorMessage(env, parsed.code)}`;
          return out;
        }
        await upsertBank(parsed.rows);
        out.rows += parsed.rows.filter((row) => row.direction === "out").length;
        out.deposits += parsed.rows.filter((row) => row.direction === "in").length;
        out.first = earlier(out.first, parsed.rows.filter((row) => row.direction === "out").map((row) => row.transDate));
        if (page >= parsed.maxPage) break;
      }
    }
    return out;
  };
  const fetchInvoiceRange = async (from: string, to: string): Promise<RangeResult> => {
    const out: RangeResult = { rows: 0, deposits: 0, first: null, partial: false, error: null, code: null };
    for (const taxType of [1, 3]) {
      for (let page = 1; page <= 50; page += 1) {
        if (overBudget()) {
          out.partial = true;
          return out;
        }
        const parsed = parsePurchaseInvoices(await callBarobill(env, "TI", "GetPeriodTaxInvoicePurchaseListEx", [
          ["CERTKEY", key], ["CorpNum", corpNum], ["UserID", userId], ["TaxType", taxType], ["DateType", 1],
          ["StartDate", ymd(from)], ["EndDate", ymd(to)], ["CountPerPage", 100], ["CurrentPage", page]
        ], timeout()), env, now);
        if (parsed.code !== null) {
          out.code = parsed.code;
          out.error = await barobillErrorMessage(env, parsed.code);
          return out;
        }
        await upsertInvoices(parsed.rows);
        out.rows += parsed.rows.length;
        out.first = earlier(out.first, parsed.rows.map((row) => row.writeDate));
        if (page >= parsed.maxPage) break;
      }
    }
    return out;
  };

  // 통장 입출금(최근 190일)
  const bank: NonNullable<ReconcileSyncState["bank"]> = { ok: false, error: null, rows: 0, deposits: 0, from: bankFrom, to: today, partial: false, accounts: [] };
  let bankAccounts: BankAccountInfo[] = [];
  try {
    const listed = parseBankAccounts(await callBarobill(env, "BANKACCOUNT", "GetBankAccountEx2", [["CERTKEY", key], ["CorpNum", corpNum], ["AvailOnly", 1]], timeout()));
    if (listed.code !== null) {
      bankIssue = listed.code;
      bank.error = await barobillErrorMessage(env, listed.code);
    } else if (listed.accounts.length === 0) {
      bankIssue = "no_account";
      bank.error = "바로빌에 등록된 계좌가 없어요. 아래 '바로빌에서 계좌 등록'으로 공급사에 보낼 때 쓰는 하나은행 계좌를 등록해 주세요(바로빌 계좌조회 월정액 · 은행 빠른조회 등록 필요).";
    } else {
      bankAccounts = listed.accounts;
      bank.accounts = listed.accounts.map((account) => ({ bankName: account.bankName, tail: account.num.slice(-4), alias: account.alias }));
      const got = await fetchBankRange(listed.accounts, bankFrom, today);
      bank.rows = got.rows;
      bank.deposits = got.deposits;
      bank.partial = got.partial;
      bankFirst = got.first;
      if (got.error) {
        bankIssue = got.code;
        bank.error = got.error;
      }
      bank.ok = !bank.error;
    }
  } catch (error) {
    bankIssue = "http";
    bank.error = httpMessage(error);
  }
  state.bank = bank;

  // 받은 세금계산서·계산서(홈택스, 최근 190일)
  const invoices: ReconcileSyncPart = { ok: false, error: null, rows: 0, from: invoiceFrom, to: today, partial: false };
  try {
    const got = await fetchInvoiceRange(invoiceFrom, today);
    invoices.rows = got.rows;
    invoices.partial = got.partial;
    invoiceFirst = got.first;
    if (got.error) {
      invoiceIssue = got.code;
      invoices.error = got.error;
    }
    invoices.ok = !invoices.error;
  } catch (error) {
    invoiceIssue = "http";
    invoices.error = httpMessage(error);
  }
  state.invoices = invoices;

  // 예전 기간 한 번 채우기(2026-12-15 네 번째 요청 — 대조 시작을 1월로 당겨 바로빌 한 번 조회 한도(200일)를 넘는 앞쪽 기간):
  // 최근 190일 앞쪽을 190일씩 거슬러 가져오고, 다 가져온 가장 이른 날을 기억해 다음부터는 다시 가져오지 않음(시간이 모자라면 다음 가져오기에서 이어서)
  const backfill = await readBackfill(env);
  // 가져오는 방향 + 계좌 목록 — 둘 중 하나가 바뀌면 예전 기간을 한 번 다시 채움(2026-12-17 입금도 가져오기 시작 → 1월부터 한 번 다시)
  const accountsSign = `${BANK_FETCH_SIGN}:${bankAccounts.map((account) => bankAccountKey(account.num)).sort().join(",")}`;
  const fillOlder = async (kind: "bank" | "invoices", coveredFrom: string | null, targetFrom: string, windowFrom: string, fetch: (from: string, to: string) => Promise<RangeResult>) => {
    let edge = coveredFrom && coveredFrom < windowFrom ? coveredFrom : windowFrom;
    while (edge > targetFrom && !overBudget()) {
      const to = addDays(edge, -1);
      const from = [targetFrom, addDays(to, -(FETCH_MAX_DAYS - 1))].sort()[1];
      let got: RangeResult;
      try {
        got = await fetch(from, to);
      } catch {
        console.info(`[purchase-reconcile] backfill ${JSON.stringify({ kind, env, from, to, issue: "http" })}`);
        break;
      }
      console.info(`[purchase-reconcile] backfill ${JSON.stringify({ kind, env, from, to, rows: got.rows, first: got.first, partial: got.partial, issue: got.code })}`);
      if (got.error || got.partial) break;
      edge = from;
    }
    return edge;
  };
  if (bank.ok && !bank.partial && bankAccounts.length > 0) {
    const covered = backfill.bankAccounts === accountsSign ? backfill.bank : null;
    backfill.bank = await fillOlder("bank", covered, RECONCILE_START_DATE, bankFrom, (from, to) => fetchBankRange(bankAccounts, from, to));
    backfill.bankAccounts = accountsSign;
  }
  if (invoices.ok && !invoices.partial) {
    backfill.invoices = await fillOlder("invoices", backfill.invoices, addDays(RECONCILE_START_DATE, -31), invoiceFrom, fetchInvoiceRange);
  }
  await writeBackfill(env, backfill);

  try {
    state.autoConfirmed = await confirmMatched(env);
  } catch (error) {
    console.warn("[purchase-reconcile] auto confirm failed", error instanceof Error ? error.message : error);
  }
  await writeSyncStore(RECONCILE_SYNC_KEY, state);
  console.info(`[purchase-reconcile] sync ${JSON.stringify({ trigger, env, seconds: Math.round((Date.now() - started) / 1000), accounts: bank.accounts.length, withdrawals: bank.rows, deposits: bank.deposits, bankOk: bank.ok, invoices: invoices.rows, invoicesOk: invoices.ok, partial: bank.partial || invoices.partial, autoConfirmed: state.autoConfirmed, bankIssue, invoiceIssue, bankFrom, bankFirst, invoiceFrom, invoiceFirst, backfill: { bank: backfill.bank, invoices: backfill.invoices } })}`);
  return state;
}

// ── 대조할 자료 읽기 ───────────────────────────────────────────────────────────

function decisionOf(row: BankTransactionRow): ReconcileDecision | null {
  if (row.decision === "ignore") return { kind: "ignore" };
  if (row.decision === "refund") return { kind: "refund" };
  if (row.decision === "supplier" && row.decisionSupplier) {
    let refs: string[] = [];
    try {
      const parsed = JSON.parse(row.decisionRefs ?? "[]") as unknown;
      if (Array.isArray(parsed)) refs = parsed.filter((item): item is string => typeof item === "string").slice(0, 20);
    } catch {
      refs = [];
    }
    return { kind: "supplier", supplierName: row.decisionSupplier, refs };
  }
  return null;
}

function partsOf(row: BankTransactionRow) {
  return [row.remark1, row.remark2, row.transType, row.memo].filter((part): part is string => Boolean(part && part.trim()));
}

function kindOfKey(recordKey: string): { kind: ReconcilePayoutInput["kind"]; period: string } | null {
  if (/^w:\d{4}-\d{2}-\d{2}$/.test(recordKey)) return { kind: "weekly", period: recordKey.slice(2) };
  if (/^d:\d{4}-\d{2}-\d{2}$/.test(recordKey)) return { kind: "daily", period: recordKey.slice(2) };
  if (/^\d{4}-\d{2}$/.test(recordKey)) return { kind: "monthly", period: recordKey };
  return null;
}

type Loaded = {
  today: string;
  bankRows: BankTransactionRow[];
  invoiceRows: PurchaseTaxInvoiceRow[];
  payouts: ReconcilePayoutInput[];
  goodsInfos: Map<string, GoodsInvoiceInfo>;
  suppliers: ReconcileSupplierInput[];
  rules: Record<string, CounterpartyRule>;
  result: ReconcileResult;
};

/** 출금 대조에 쓰는 공급사 목록(공급사 관리 + 발행처) — 정하기에서 고른 이름 확인용(loadAndReconcile과 같은 규칙) */
async function reconcileSupplierInputs(env: string): Promise<ReconcileSupplierInput[]> {
  const db = getDb();
  const [supplierRows, invoiceRows, deletedKeys] = await Promise.all([
    db.select({ name: suppliers.name, businessNumber: suppliers.businessNumber, representative: suppliers.representative }).from(suppliers),
    db.select({ invoicerCorpNum: purchaseTaxInvoices.invoicerCorpNum, invoicerName: purchaseTaxInvoices.invoicerName, invoicerCeo: purchaseTaxInvoices.invoicerCeo, writeDate: purchaseTaxInvoices.writeDate })
      .from(purchaseTaxInvoices).where(and(eq(purchaseTaxInvoices.env, env), gte(purchaseTaxInvoices.writeDate, addDays(RECONCILE_START_DATE, -31)))),
    deletedSupplierKeys()
  ]);
  const registered = supplierRows.map((row) => ({ name: row.name, businessNumber: digitsOnly(row.businessNumber), names: [row.name, row.representative ?? ""].filter((name) => name.trim().length >= 2) }));
  return invoiceIssuerSuppliers(issuersOf(invoiceRows), registered, { skipNameKeys: deletedKeys });
}

/** 받은 매입 세금계산서 → 발행처(사업자등록번호 · 상호 · 대표자 · 작성일자) */
function issuersOf(rows: Array<Pick<PurchaseTaxInvoiceRow, "invoicerCorpNum" | "invoicerName" | "invoicerCeo" | "writeDate">>) {
  return rows.map((row) => ({ corpNum: row.invoicerCorpNum, corpName: row.invoicerName, ceo: row.invoicerCeo, writeDate: row.writeDate }));
}

/** 달마다 통장 입금(2026-12-16 '총 입금') — 바로빌로 가져온 입금 + 올린 통장 파일의 입금(같은 입금은 한 번). 출금 대조에는 쓰지 않음 */
async function loadDepositTotals(env: string): Promise<Map<string, ReconcileAmount>> {
  const rows = await getDb()
    .select({ id: bankTransactions.id, accountTail: bankTransactions.accountTail, transAt: bankTransactions.transAt, transDate: bankTransactions.transDate, amount: bankTransactions.amount })
    .from(bankTransactions)
    .where(and(eq(bankTransactions.env, env), eq(bankTransactions.direction, "in"), gte(bankTransactions.transDate, RECONCILE_START_DATE)));
  return bankMonthTotals(withoutDuplicateImports(rows));
}

/** 입금을 함께 넣기 전(2026-12-16 전)에 올린 통장 파일 기록 수(이 환경 · 지우지 않은 것 — 그 기록은 입금 칸(deposits)이 없음).
 *  원본을 다시 올려 입금이 들어간 기록이 생기면 0 — 화면 안내 글을 고르는 데만 씀 */
async function bankImportsWithoutDeposits(env: string): Promise<number> {
  const stored = await readSyncStore<unknown>(RECONCILE_IMPORTS_KEY, []);
  if (!Array.isArray(stored)) return 0;
  const live = stored
    .map((item) => item as { kind?: unknown; env?: unknown; removedAt?: unknown; deposits?: unknown } | null)
    .filter((record) => Boolean(record && record.kind === "bank" && record.env === env && !record.removedAt));
  // 원본을 다시 올려 입금이 함께 들어간 통장 기록이 하나라도 있으면 0(2026-12-17) — 그 뒤에도 입금이 빈 달은 '그 달 거래내역을 올리면' 안내로
  if (live.some((record) => record?.deposits !== undefined)) return 0;
  return live.length;
}

async function loadAndReconcile(env: string): Promise<Loaded> {
  const today = seoulDateKey();
  // 출금·세금계산서는 출금 대조 시작(2026-01-01)부터 · 공급사 정산 기록(지급)은 정산 시작(2026-11-01)부터 — 그 전 기록은 정산 시작 정리 때 지움
  const floor = settlementStartDate();
  const db = getDb();
  const [allBankRows, allInvoiceRows, supplierRows, banks, rules, deletedKeys] = await Promise.all([
    db.select().from(bankTransactions).where(and(eq(bankTransactions.env, env), eq(bankTransactions.direction, "out"), gte(bankTransactions.transDate, RECONCILE_START_DATE))),
    db.select().from(purchaseTaxInvoices).where(and(eq(purchaseTaxInvoices.env, env), gte(purchaseTaxInvoices.writeDate, addDays(RECONCILE_START_DATE, -31)))),
    db.select({ id: suppliers.id, name: suppliers.name, businessNumber: suppliers.businessNumber, representative: suppliers.representative }).from(suppliers),
    readSupplierBankAccounts(),
    readRules(),
    deletedSupplierKeys()
  ]);
  // 올린 예전 통장 내역(reconcile-import.ts)이 바로빌로도 들어온 출금이면 한 번만 · 같은 승인번호('-' 있고 없고)도 한 장만
  const bankRows = withoutDuplicateImports(allBankRows);
  const invoiceRows = withoutDuplicateInvoices(allInvoiceRows);
  let settlementRows: Array<typeof supplierSettlements.$inferSelect> = [];
  try {
    settlementRows = await db.select().from(supplierSettlements).where(ne(supplierSettlements.status, "pending"));
  } catch (error) {
    if (!isMissingSettlements(error)) throw error;
  }
  const records = settlementRows.flatMap((row) => {
    const key = kindOfKey(row.month);
    const period = key ? payoutPeriodOfKey(row.month) : null;
    return key && period && period.end >= floor ? [{ row, key, period }] : [];
  });
  const recordKeys = [...new Set(records.map((item) => item.row.month))];
  const [paidInfos, goodsInfos] = await Promise.all([readPaidInfos(recordKeys), readGoodsInvoices(recordKeys)]);
  const payouts: ReconcilePayoutInput[] = records.map(({ row, key, period }) => {
    const id = `${row.supplierName}|${row.month}`;
    const paid = paidInfos.get(id) ?? null;
    const goods = goodsInfos.get(id) ?? null;
    const paidOn = paid?.paidOn || (row.paidAt ?? row.doneAt ?? "").slice(0, 10) || null;
    return {
      supplierName: row.supplierName,
      recordKey: row.month,
      kind: key.kind,
      period: key.period,
      start: period.start,
      end: period.end,
      paidOn: paidOn && /^\d{4}-\d{2}-\d{2}$/.test(paidOn) ? paidOn : null,
      amount: paid ? paid.amount : row.payoutAmount,
      amounts: [paid?.amount ?? 0, row.payoutAmount, row.saleAmount].filter((amount) => amount > 0),
      goodsInvoice: { status: goods?.status ?? "waiting", approvalNo: goods?.approvalNo ?? null, issuedOn: goods?.issuedOn ?? null, confirmedBy: goods?.confirmedBy ?? null }
    };
  });
  const registered: ReconcileSupplierInput[] = supplierRows.map((row) => ({
    name: row.name,
    businessNumber: digitsOnly(row.businessNumber),
    names: [row.name, banks.get(row.id)?.accountHolder ?? "", row.representative ?? ""].filter((name) => name.trim().length >= 2)
  }));
  // 2026-12-16: 공급사 관리에 없는 거래처도 받은 세금계산서의 발행처 이름으로 출금 주인을 찾음(공용 invoiceIssuerSuppliers · 영구 삭제한 공급사는 빼고)
  const supplierInputs = invoiceIssuerSuppliers(issuersOf(invoiceRows), registered, { skipNameKeys: deletedKeys });
  const withdrawals: ReconcileWithdrawalInput[] = bankRows.map((row) => ({
    id: row.id,
    date: row.transDate,
    time: row.transAt.slice(11, 16),
    amount: row.amount,
    parts: partsOf(row),
    counterpartyKey: counterpartyKeyOf([row.remark1, row.remark2]),
    decision: decisionOf(row)
  }));
  const invoices: ReconcileInvoiceInput[] = invoiceRows.map((row) => ({
    ntsSendKey: row.ntsSendKey,
    corpNum: row.invoicerCorpNum,
    corpName: row.invoicerName ?? "",
    writeDate: row.writeDate,
    issueDate: row.issueDate,
    taxType: row.taxType,
    supplyAmount: row.supplyAmount,
    taxAmount: row.taxAmount,
    totalAmount: row.totalAmount,
    modifyCode: row.modifyCode ?? "0",
    itemName: row.itemName
  }));
  const result = reconcilePurchases({ today, withdrawals, payouts, suppliers: supplierInputs, invoices, rules });
  return { today, bankRows, invoiceRows, payouts, goodsInfos, suppliers: supplierInputs, rules, result };
}

/** 운영 서버에서만: 홈택스 세금계산서와 짝지어진(승인번호·금액·두 장 합·월 합계) 지급의 물품 대금 세금계산서를 '발행 확인' */
async function confirmMatched(env: string, loaded?: Loaded): Promise<number> {
  if (env !== "live") return 0;
  const data = loaded ?? (await loadAndReconcile(env));
  const invoiceByKey = new Map(data.invoiceRows.map((row) => [row.ntsSendKey, row]));
  const now = new Date().toISOString();
  let count = 0;
  for (const obligation of data.result.obligations) {
    const payout = obligation.payout;
    if (obligation.source !== "payout" || !payout || payout.goodsInvoice.status === "confirmed") continue;
    if (obligation.invoice.status !== "received" || !obligation.invoice.how || obligation.invoice.how === "manual") continue;
    const first = invoiceByKey.get(obligation.invoice.keys[0] ?? "");
    const existing = data.goodsInfos.get(obligation.id) ?? null;
    await writeGoodsInvoice(payout.recordKey, payout.supplierName, {
      status: "confirmed",
      approvalNo: first ? formatApprovalNo(first.ntsSendKey).slice(0, 40) : existing?.approvalNo ?? null,
      issuedOn: first?.writeDate ?? existing?.issuedOn ?? null,
      reportedAt: existing?.reportedAt ?? null,
      reportedBy: existing?.reportedBy ?? null,
      confirmedAt: now,
      confirmedBy: AUTO_CONFIRMED_BY
    });
    count += 1;
  }
  if (count > 0) console.info(`[purchase-reconcile] auto confirmed ${count}`);
  return count;
}

// ── 화면 ───────────────────────────────────────────────────────────────────────

function invoiceSummary(items: ObligationResult[], invoiceByKey: Map<string, PurchaseTaxInvoiceRow>): ReconcileInvoiceSummary | null {
  const combined = combineInvoiceStatus(items);
  if (!combined) return null;
  return {
    status: combined.status,
    how: combined.how,
    expected: combined.expected,
    received: combined.received,
    deadline: combined.deadline,
    invoices: combined.keys.flatMap((key) => {
      const row = invoiceByKey.get(key);
      return row ? [{ key: formatApprovalNo(row.ntsSendKey), writeDate: row.writeDate, total: row.totalAmount, taxType: row.taxType, corpName: row.invoicerName ?? "" }] : [];
    })
  };
}

function payoutBrief(obligation: ObligationResult): ReconcilePayoutBrief | null {
  const payout = obligation.payout;
  if (!payout) return null;
  return { id: obligation.id, supplierName: payout.supplierName, kind: payout.kind, period: payout.period, start: payout.start, end: payout.end, amount: payout.amount, paidOn: payout.paidOn };
}

/** 바로빌을 부르기 전 준비물(연동인증키 · 바로빌 아이디) — 바로빌에 묻지 않고 봄(입/출금 계좌 조회도 씀) */
export async function barobillReadiness(): Promise<{ ready: boolean; problem: string | null }> {
  if (!String(process.env.BAROBILL_CERT_KEY ?? "").trim()) return { ready: false, problem: "서버에 바로빌 연동인증키가 없어요(Vercel 환경 변수 BAROBILL_CERT_KEY)." };
  const settings = await readBarobillSettings();
  if (!settings.userId) return { ready: false, problem: "세금계산서 메뉴의 '바로빌 연결' 칸에서 두고홀딩스 바로빌 아이디를 먼저 넣어 주세요." };
  return { ready: true, problem: null };
}

/** 이 출금이 '고친 출금'인지 — 관리자가 직접 정함 · 같은 받는 분 규칙으로 정해짐(둘 다 '원래대로'로 되돌릴 수 있음) */
const isFixed = (item: Pick<WithdrawalResult, "how">) => item.how === "decision" || item.how === "rule";

/** 목록 고르기(list=) — ignored = 공급사 지급 아님(매출처 환불은 빼고) · refund = 매출처 환불 · decided = 고친 출금 */
function inList(item: WithdrawalResult, list: ReconcileListKind) {
  if (list === "all") return true;
  if (list === "unknown") return item.status === "unknown";
  if (list === "ignored") return item.status === "ignored" && item.ignoreReason !== "refund";
  if (list === "refund") return item.status === "ignored" && item.ignoreReason === "refund";
  return isFixed(item);
}

/** 그 기간 대조(읽기만 — 값을 바꾸지 않음). month = "YYYY-MM" 또는 "all"(출금 대조 시작 달 2026-01 ~ 이번 달).
 *  출금 = 그 기간 출금 · 세금계산서 상태 = 그 기간에 보낸 것. 목록은 supplier(그 공급사 것만) · list(unknown·ignored·refund·decided 출금만) —
 *  2026-12-15 한 표 화면: 표는 list=unknown으로 가볍게 읽고, 공급사를 펼칠 때 supplier=로 그 공급사 출금·세금계산서를 읽음.
 *  고친 출금(list=decided)은 최근 고친 것부터(직접 정한 때 · 규칙을 만든 때) */
export async function getPurchaseReconcile(monthInput: unknown, options: { supplier?: unknown; list?: unknown } = {}): Promise<PurchaseReconcileView> {
  const all = monthInput === RECONCILE_ALL_MONTHS;
  if (!all && !isTaxInvoiceMonth(monthInput)) fail("달을 YYYY-MM 형식(모든 달은 all)으로 골라 주세요.");
  const month = all ? RECONCILE_ALL_MONTHS : String(monthInput);
  const listInput = options.list === undefined || options.list === null || options.list === "" ? "all" : options.list;
  if (!RECONCILE_LIST_KINDS.includes(listInput as ReconcileListKind)) fail("목록 종류를 확인해 주세요(all · unknown · ignored · refund · decided).");
  const list = listInput as ReconcileListKind;
  const supplier = typeof options.supplier === "string" && options.supplier.trim() ? options.supplier.trim().slice(0, 120) : null;
  const env = barobillEnv();
  const [ready, sync, barobill] = await Promise.all([purchaseReconcileReady(), readReconcileSync(), barobillReadiness()]);
  const stale = !sync.at || sync.env !== env || Date.now() - Date.parse(sync.at) > STALE_MS;
  const empty: PurchaseReconcileView = {
    month,
    list,
    supplier,
    withdrawalsTotal: 0,
    env,
    ready,
    sync,
    stale: ready && barobill.ready && stale,
    barobill,
    hasBankData: false,
    bankFrom: null,
    bankGaps: [],
    bankImportsWithoutDeposits: 0,
    hasInvoiceData: false,
    totals: { withdrawals: 0, withdrawalAmount: 0, linked: 0, noRecord: 0, unknown: 0, ignored: 0, refunds: 0, decided: 0, received: 0, partial: 0, waiting: 0, missing: 0, missingAmount: 0 },
    withdrawals: [],
    payoutsWithoutBank: [],
    payoutsBeforeBank: [],
    supplierInvoices: [],
    otherInvoices: { count: 0, amount: 0 },
    open: { missing: 0, missingAmount: 0, months: [] },
    suppliers: [],
    months: [],
    bySupplier: []
  };
  if (!ready) return empty;
  const [data, depositTotals, oldBankImports] = await Promise.all([loadAndReconcile(env), loadDepositTotals(env), bankImportsWithoutDeposits(env)]);
  const { result } = data;
  const obligationById = new Map(result.obligations.map((obligation) => [obligation.id, obligation]));
  const invoiceByKey = new Map(data.invoiceRows.map((row) => [row.ntsSendKey, row]));
  const bankById = new Map(data.bankRows.map((row) => [row.id, row]));
  const businessOf = new Map(data.suppliers.map((item) => [item.name, item.businessNumber]));
  const noBusiness = (name: string | null) => Boolean(name) && (businessOf.get(name!) ?? "").length !== 10;
  const businessNumberOf = (name: string) => {
    const digits = businessOf.get(name) ?? "";
    return digits.length === 10 ? formatTaxBusinessNumber(digits) : null;
  };
  const hasBankData = data.bankRows.length > 0;
  // 통장 출금이 있는 첫날 — 이 날 전 지급(지급 완료 기록)은 통장과 맞춰 볼 수 없어 지급 기록 금액을 보낸 돈으로 셈(2026-12-15)
  const bankFrom = bankCoverageStart(result.withdrawals);
  // 기간: 한 달 또는 출금 대조 시작 달(2026-01) ~ 이번 달
  const firstMonth = RECONCILE_START_DATE.slice(0, 7);
  const lastMonth = data.today.slice(0, 7);
  const allMonths = monthsBetween(firstMonth, lastMonth >= firstMonth ? lastMonth : firstMonth, RECONCILE_MONTHS_LIMIT);
  const periodMonths = all ? allMonths : [month];
  const period = new Set(periodMonths);
  const inPeriod = (date: string | null) => Boolean(date && period.has(date.slice(0, 7)));
  // 달마다 · 공급사마다 합계(출금 한 줄을 지급마다 나눈 조각으로 — 공용 규칙 3)
  const pieces = reconcilePieces(result, bankFrom);
  const piecesOf = new Map<string, ReconcilePiece[]>();
  for (const piece of pieces) piecesOf.set(piece.withdrawalId, [...(piecesOf.get(piece.withdrawalId) ?? []), piece]);
  const sharesOf = (id: string) => {
    const bySupplier = new Map<string, { supplierName: string; sent: number; received: number }>();
    for (const piece of piecesOf.get(id) ?? []) {
      if (piece.kind !== "supplier" || !piece.supplierName) continue;
      const share = bySupplier.get(piece.supplierName) ?? { supplierName: piece.supplierName, sent: 0, received: 0 };
      share.sent += piece.sent;
      share.received += piece.received;
      bySupplier.set(piece.supplierName, share);
    }
    return [...bySupplier.values()].map((share) => ({ ...share, sent: Math.round(share.sent), received: Math.round(share.received) }));
  };
  const months = reconcileMonthRows(result, pieces, [...allMonths].reverse(), { bankFrom, deposits: depositTotals });
  const issuerNames = new Set(data.suppliers.filter((item) => item.fromInvoices).map((item) => item.name));
  const bySupplier = reconcileSupplierRows(result, pieces, periodMonths, { bankFrom, noBusinessNumber: (name) => noBusiness(name), businessNumberOf, fromInvoices: (name) => issuerNames.has(name) });

  const owedOf = (item: { obligationIds: string[] }) => item.obligationIds.map((id) => obligationById.get(id)).filter((obligation): obligation is ObligationResult => Boolean(obligation));
  // 같은 받는 분 규칙마다 그 규칙으로 정해진 출금 수(가져온 모든 달) — '원래대로' 하면 규칙도 풀려 이만큼 다시 저절로 대조
  const ruleFollowers = new Map<string, number>();
  for (const item of result.withdrawals) {
    if (item.how === "rule" && item.counterpartyKey) ruleFollowers.set(item.counterpartyKey, (ruleFollowers.get(item.counterpartyKey) ?? 0) + 1);
  }
  const ruleOf = (key: string): ReconcileRuleBrief | null => {
    const rule = key ? data.rules[key] : undefined;
    if (!rule) return null;
    return { kind: rule.kind, supplierName: rule.kind === "supplier" ? rule.supplierName : null, by: rule.by ?? null, at: rule.at ?? null, count: ruleFollowers.get(key) ?? 0 };
  };
  const rowOf = (item: WithdrawalResult): ReconcileWithdrawalRow => {
    const row = bankById.get(item.id)!;
    const owed = owedOf(item);
    const names = [...new Set(owed.map((obligation) => obligation.supplierName))];
    const shares = sharesOf(item.id);
    const decided = row.decision !== null;
    return {
      id: item.id,
      date: item.date,
      time: item.time,
      amount: item.amount,
      account: `${row.bankName ?? "계좌"} ${row.accountTail}`,
      text: item.parts.join(" · "),
      status: item.status,
      how: item.how,
      supplierName: item.supplierName,
      candidates: item.candidates,
      decided,
      decidedBy: decided ? row.decisionBy : null,
      decidedAt: decided ? row.decisionAt : null,
      ignoreReason: item.ignoreReason,
      rule: ruleOf(item.counterpartyKey),
      rulable: Boolean(item.counterpartyKey),
      payouts: owed.map(payoutBrief).filter((brief): brief is ReconcilePayoutBrief => Boolean(brief)),
      invoice: invoiceSummary(owed, invoiceByKey),
      noBusinessNumber: names.some((name) => noBusiness(name)),
      received: Math.round((piecesOf.get(item.id) ?? []).reduce((sum, piece) => sum + piece.received, 0)),
      shares: shares.length > 1 ? shares : []
    };
  };
  const periodItems = result.withdrawals.filter((item) => inPeriod(item.date));
  const newestFirst = (a: WithdrawalResult, b: WithdrawalResult) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time);
  // 고친 때: 직접 정함 → 정한 때 · 같은 받는 분 규칙 → 규칙을 만든 때(화면 줄의 fixedAtOf와 같음)
  const fixedAt = (item: WithdrawalResult) => fixedAtOf({ how: item.how, decidedAt: bankById.get(item.id)?.decisionAt ?? null, rule: ruleOf(item.counterpartyKey) }) ?? "";
  const pickedItems = periodItems
    .filter((item) => (supplier
      ? item.supplierName === supplier || owedOf(item).some((obligation) => obligation.supplierName === supplier)
      : inList(item, list)))
    // 고친 출금은 최근 고친 것부터(실수를 바로 찾게) · 나머지는 최근 출금부터
    .sort(!supplier && list === "decided" ? (a, b) => fixedAt(b).localeCompare(fixedAt(a)) || newestFirst(a, b) : newestFirst);
  const withdrawals = pickedItems.slice(0, RECONCILE_LIST_LIMIT).map(rowOf);

  // 그 기간에 보낸 것(지급 기록 입금일 · 지급 기록 없는 출금일)의 세금계산서 상태 — 못 찾은 지급·받은 세금계산서 목록은 전부 또는 그 공급사만
  const listsWanted = supplier !== null || list === "all";
  const periodObligations = result.obligations.filter((obligation) => inPeriod(obligation.paidOn ?? obligation.end));
  const payoutRow = (obligation: ObligationResult) => ({
    ...payoutBrief(obligation)!,
    invoice: invoiceSummary([obligation], invoiceByKey)!,
    noBusinessNumber: noBusiness(obligation.supplierName)
  });
  const payoutDate = (obligation: ObligationResult) => obligation.paidOn ?? obligation.end;
  const unmatchedPayouts = !listsWanted ? [] : periodObligations
    .filter((obligation) => obligation.source === "payout" && obligation.withdrawalIds.length === 0 && (!supplier || obligation.supplierName === supplier))
    .sort((a, b) => payoutDate(b).localeCompare(payoutDate(a)) || a.supplierName.localeCompare(b.supplierName, "ko"));
  // 통장 출금이 있는 첫날부터 못 찾은 지급 · 그 전 지급(지급 기록으로 셈)
  const payoutsWithoutBank = bankFrom === null ? [] : unmatchedPayouts.filter((obligation) => !isPayoutBeforeBank(obligation, bankFrom)).map(payoutRow);
  const payoutsBeforeBank = unmatchedPayouts.filter((obligation) => isPayoutBeforeBank(obligation, bankFrom)).map(payoutRow);
  const supplierInvoices = !listsWanted ? [] : result.invoices
    .filter((invoice) => invoice.supplierName && inPeriod(invoice.writeDate) && (!supplier || invoice.supplierName === supplier))
    .sort((a, b) => b.writeDate.localeCompare(a.writeDate) || a.supplierName!.localeCompare(b.supplierName!, "ko") || a.ntsSendKey.localeCompare(b.ntsSendKey))
    .map((invoice) => {
      const row = invoiceByKey.get(invoice.ntsSendKey);
      return {
        key: formatApprovalNo(invoice.ntsSendKey),
        writeDate: invoice.writeDate,
        issueDate: invoice.issueDate,
        supplierName: invoice.supplierName!,
        corpName: invoice.corpName,
        total: invoice.totalAmount,
        supply: invoice.supplyAmount,
        tax: invoice.taxAmount,
        taxType: invoice.taxType,
        modified: invoice.modifyCode !== "0" && invoice.modifyCode !== "",
        itemName: invoice.itemName,
        late: row?.lateIssue === 1,
        linked: invoice.obligationIds.some((id) => obligationById.get(id)?.invoice.status === "received")
      };
    });
  const others = result.invoices.filter((invoice) => !invoice.supplierName && inPeriod(invoice.writeDate));
  const missingAll = result.obligations.filter((obligation) => obligation.invoice.status === "missing");
  const count = (status: string) => periodObligations.filter((obligation) => obligation.invoice.status === status).length;
  const countWithdrawals = (status: string) => periodItems.filter((item) => item.status === status).length;
  return {
    ...empty,
    withdrawalsTotal: pickedItems.length,
    hasBankData,
    bankFrom,
    // 바로빌 계좌 중 앞 기간이 빈 계좌(2026-12-16 — 다른 계좌를 올려 bankFrom이 1월이어도 이 계좌 앞 출금은 빠져 있을 수 있음)
    bankGaps: bankHistoryGaps(data.bankRows, RECONCILE_START_DATE),
    bankImportsWithoutDeposits: oldBankImports,
    hasInvoiceData: data.invoiceRows.length > 0,
    totals: {
      withdrawals: periodItems.length,
      withdrawalAmount: periodItems.reduce((sum, item) => sum + item.amount, 0),
      linked: countWithdrawals("linked"),
      noRecord: countWithdrawals("no_record"),
      unknown: countWithdrawals("unknown"),
      ignored: periodItems.filter((item) => inList(item, "ignored")).length,
      refunds: periodItems.filter((item) => inList(item, "refund")).length,
      decided: periodItems.filter(isFixed).length,
      received: count("received"),
      partial: count("partial"),
      waiting: count("waiting"),
      missing: count("missing"),
      missingAmount: periodObligations.filter((obligation) => obligation.invoice.status === "missing").reduce((sum, obligation) => sum + obligation.amount, 0)
    },
    withdrawals,
    payoutsWithoutBank,
    payoutsBeforeBank,
    supplierInvoices,
    otherInvoices: { count: others.length, amount: others.reduce((sum, invoice) => sum + invoice.totalAmount, 0) },
    open: {
      missing: missingAll.length,
      missingAmount: missingAll.reduce((sum, obligation) => sum + obligation.amount, 0),
      months: [...new Set(missingAll.map((obligation) => (obligation.paidOn ?? obligation.end).slice(0, 7)))].sort()
    },
    suppliers: data.suppliers.map((item) => item.name).sort((a, b) => a.localeCompare(b, "ko")),
    months,
    bySupplier
  };
}

// ── 관리자가 정하기 ─────────────────────────────────────────────────────────────

export type ReconcileDecisionInput = { id: string; decision: ReconcileDecisionKind; supplierName?: string | null; remember?: boolean };

/** 출금 한 줄의 정한 값(bank_transactions.decision*) — 되돌리기 기록에 그대로 둠 */
type DecisionState = { decision: string | null; supplier: string | null; refs: string | null; by: string | null; at: string | null };
type UndoAction = {
  id: string;
  at: string;
  by: string | null;
  withdrawalId: string;
  before: DecisionState;
  after: DecisionState;
  /** 같은 받는 분 규칙을 바꿨으면 그 전·뒤(없으면 null) */
  rule: { key: string; before: CounterpartyRule | null; after: CounterpartyRule | null } | null;
};

const stateOf = (row: BankTransactionRow): DecisionState => ({ decision: row.decision, supplier: row.decisionSupplier, refs: row.decisionRefs, by: row.decisionBy, at: row.decisionAt });
/** 정한 내용이 같은지(누가·언제는 빼고) — 바뀐 것이 없으면 되돌리기 기록을 남기지 않음 */
const sameDecision = (a: DecisionState, b: DecisionState) => a.decision === b.decision && a.supplier === b.supplier && a.refs === b.refs;
const sameState = (a: DecisionState, b: DecisionState) => sameDecision(a, b) && a.by === b.by && a.at === b.at;

async function readUndoLog(): Promise<UndoAction[]> {
  const stored = await readSyncStore<unknown>(RECONCILE_UNDO_KEY, []);
  if (!Array.isArray(stored)) return [];
  const since = Date.now() - UNDO_MAX_AGE_MS;
  return stored.filter((item): item is UndoAction => {
    const action = item as Partial<UndoAction> | null;
    return Boolean(action && typeof action.id === "string" && typeof action.withdrawalId === "string" && action.before && action.after && Date.parse(action.at ?? "") >= since);
  });
}

/** 출금 하나를 '공급사 지급 아님' · '매출처(위탁셀러) 환불' · '이 공급사' · 원래대로(clear). remember면 같은 받는 분의 다음 출금에도(규칙 —
 *  clear + remember = 규칙도 풂). 바뀐 것이 있으면 바뀌기 전 값을 되돌리기 기록에 두고 그 열쇠(action)를 돌려줌 */
export async function decideWithdrawal(input: ReconcileDecisionInput, by: string | null): Promise<ReconcileDecideResult> {
  if (!(await purchaseReconcileReady())) fail("운영 배포 뒤에 쓸 수 있어요(출금 대조 표가 아직 없음).", 409);
  const db = getDb();
  const row = (await db.select().from(bankTransactions).where(eq(bankTransactions.id, input.id)).limit(1))[0];
  // 입금 줄(2026-12-16부터 '총 입금'에 씀 — 바로빌·올린 파일)은 출금 대조 대상이 아님
  if (!row || row.direction !== "out") fail("출금을 찾지 못했어요. 새로 읽어 주세요.", 404);
  let supplierName: string | null = null;
  if (input.decision === "supplier") {
    const name = String(input.supplierName ?? "").trim();
    const found = name ? (await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.name, name)).limit(1))[0] : undefined;
    // 2026-12-16: 공급사 관리에 없어도 받은 세금계산서의 발행처(출금 대조 목록에 보이는 이름)면 그곳으로
    const issuer = !found && name ? (await reconcileSupplierInputs(row.env)).find((item) => item.fromInvoices && item.name === name) : undefined;
    if (!found && !issuer) fail("공급사를 골라 주세요(공급사 관리에 있거나 세금계산서를 보낸 곳의 이름).");
    supplierName = found?.name ?? issuer!.name;
  }
  const now = new Date().toISOString();
  const who = by ? by.slice(0, 120) : null;
  const before = stateOf(row);
  const after: DecisionState = input.decision === "clear"
    ? { decision: null, supplier: null, refs: null, by: who, at: now }
    : { decision: input.decision, supplier: supplierName, refs: "[]", by: who, at: now };
  await db.update(bankTransactions).set({ decision: after.decision, decisionSupplier: after.supplier, decisionRefs: after.refs, decisionBy: after.by, decisionAt: after.at }).where(eq(bankTransactions.id, row.id));
  const key = counterpartyKeyOf([row.remark1, row.remark2]);
  let remembered = false;
  let ruleChange: UndoAction["rule"] = null;
  if (input.remember && key) {
    const rules = await readRules();
    const ruleBefore = rules[key] ?? null;
    let ruleAfter: CounterpartyRule | null;
    if (input.decision === "clear") ruleAfter = null;
    else if (input.decision === "supplier") ruleAfter = { kind: "supplier", supplierName: supplierName!, by: who, at: now };
    else ruleAfter = { kind: input.decision, by: who, at: now };
    if (ruleAfter) rules[key] = ruleAfter;
    else delete rules[key];
    await writeSyncStore(RECONCILE_RULES_KEY, rules);
    remembered = true;
    if (!sameRule(ruleBefore, ruleAfter)) ruleChange = { key, before: ruleBefore, after: ruleAfter };
  }
  // 되돌리기 기록(바뀐 것이 있을 때만 · 최근 UNDO_KEEP번 · 하루) — 기록을 못 남겨도 정한 것은 그대로(되돌리기 단추만 없음)
  let action: string | null = null;
  if (!sameDecision(before, after) || ruleChange) {
    try {
      const entry: UndoAction = { id: randomUUID(), at: now, by: who, withdrawalId: row.id, before, after, rule: ruleChange };
      const log = (await readUndoLog()).filter((item) => item.withdrawalId !== row.id);
      await writeSyncStore(RECONCILE_UNDO_KEY, [entry, ...log].slice(0, UNDO_KEEP));
      action = entry.id;
    } catch (error) {
      console.warn("[purchase-reconcile] undo record failed", error instanceof Error ? error.message : error);
    }
  }
  console.info(`[purchase-reconcile] decide ${JSON.stringify({ decision: input.decision, remembered, undo: Boolean(action) })}`);
  let autoConfirmed = 0;
  try {
    autoConfirmed = await confirmMatched(barobillEnv());
  } catch (error) {
    console.warn("[purchase-reconcile] auto confirm failed", error instanceof Error ? error.message : error);
  }
  return { id: row.id, decision: input.decision, supplierName, remembered, autoConfirmed, action };
}

/** 방금 정한 것 되돌리기(정하기 알림의 '되돌리기') — 그 출금(과 같은 받는 분 규칙)을 바뀌기 전 값으로.
 *  그 뒤에 다시 바뀌었으면(다른 사람이 고침 · 같은 출금을 또 정함) 덮어쓰지 않고 409. 한 번 되돌린 기록은 지움 */
export async function undoReconcileDecision(actionId: string): Promise<ReconcileUndoResult> {
  if (!(await purchaseReconcileReady())) fail("운영 배포 뒤에 쓸 수 있어요(출금 대조 표가 아직 없음).", 409);
  const log = await readUndoLog();
  const action = log.find((item) => item.id === actionId);
  if (!action) fail("되돌릴 수 있는 시간이 지났거나 이미 되돌렸어요. '고친 출금'에서 원래대로 할 수 있어요.", 409);
  const db = getDb();
  const row = (await db.select().from(bankTransactions).where(eq(bankTransactions.id, action.withdrawalId)).limit(1))[0];
  if (!row) fail("출금을 찾지 못했어요. 새로 읽어 주세요.", 404);
  if (!sameState(stateOf(row), action.after)) fail("그 뒤에 이 출금을 다시 고쳐서 되돌리지 않았어요. 새로 읽어 확인해 주세요.", 409);
  let rules: Record<string, CounterpartyRule> | null = null;
  if (action.rule) {
    rules = await readRules();
    if (!sameRule(rules[action.rule.key] ?? null, action.rule.after)) fail("그 뒤에 같은 받는 분 규칙이 다시 바뀌어 되돌리지 않았어요. 새로 읽어 확인해 주세요.", 409);
  }
  const { before } = action;
  await db.update(bankTransactions).set({ decision: before.decision, decisionSupplier: before.supplier, decisionRefs: before.refs, decisionBy: before.by, decisionAt: before.at }).where(eq(bankTransactions.id, row.id));
  if (action.rule && rules) {
    if (action.rule.before) rules[action.rule.key] = action.rule.before;
    else delete rules[action.rule.key];
    await writeSyncStore(RECONCILE_RULES_KEY, rules);
  }
  await writeSyncStore(RECONCILE_UNDO_KEY, log.filter((item) => item.id !== action.id));
  console.info(`[purchase-reconcile] undo ${JSON.stringify({ rule: Boolean(action.rule) })}`);
  let autoConfirmed = 0;
  try {
    autoConfirmed = await confirmMatched(barobillEnv());
  } catch (error) {
    console.warn("[purchase-reconcile] auto confirm failed", error instanceof Error ? error.message : error);
  }
  return { id: row.id, autoConfirmed };
}

// ── 바로빌 화면(계좌 등록 · 홈택스 매입 조회 신청) ─────────────────────────────

export async function getReconcileBarobillUrl(page: "bank" | "hometax"): Promise<{ page: "bank" | "hometax"; url: string; env: string }> {
  const { env, key, corpNum, userId } = await barobillContext();
  let result: string;
  try {
    result = page === "bank"
      ? await callBarobillString(env, "GetBankAccountManagementURL", [["CERTKEY", key], ["CorpNum", corpNum], ["ID", userId], ["PWD", ""]], "BANKACCOUNT")
      : await callBarobillString(env, "GetTaxInvoiceScrapRequestURL", [["CERTKEY", key], ["CorpNum", corpNum], ["UserID", userId], ["PWD", ""]]);
  } catch (error) {
    fail(httpMessage(error), 502);
  }
  const code = barobillCodeOf(result);
  if (code !== null) fail(await barobillErrorMessage(env, code));
  if (!/^https?:\/\//i.test(result)) fail("바로빌이 주소를 돌려주지 않았어요. 잠시 뒤 다시 해 주세요.", 502);
  console.info(`[purchase-reconcile] barobill page ${JSON.stringify({ env, page })}`);
  return { page, url: result, env };
}
