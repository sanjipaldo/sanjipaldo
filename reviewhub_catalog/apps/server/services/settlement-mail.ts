// 정산일 아침 8시 공급사 자동 메일(2026-11-30 관리자 요청 "정산날이 되면 아침 8시에 공급사한테 등록되어 있는 메일로, 오늘 정산 이렇게
// 예정이다 하고 자동 메일 이제부터 보내줘. cs.doogo@gmail.com 이메일로 자동으로 두고푸드 공급사한테 나가게").
// - 언제: Vercel Cron(vercel.json "0 23 * * *" = 한국 오전 8시, 무료 요금제는 그 시각부터 1시간 안) → GET /api/settlement-mail/cron(CRON_SECRET)
// - 누구에게: 관리자 공급사 정산 '오늘 지급할 것'(listDuePayouts)에서 지급일이 오늘인 주 정산(월요일 · 지난주 판매분)·월 정산(1~3일 · 지난달
//   판매분) 공급사. 매일 정산은 그날 판매분이 낮 동안 정해져(아침 8시에는 금액을 모름) 아침 메일에서 뺍니다. 받는 주소 = 공급사 관리의 이메일
//   (쉼표·세미콜론으로 여러 개면 3개까지). 한 공급사에 같은 날 지급할 기간이 여럿이면 한 통에 모읍니다.
// - 무엇을: 판매 기간 · 정산 방식 · 물품 대금 + 배송비 = 정산 금액 · 지난 정산 차액 · 입금 예정 금액 · 입금 예정일 · 입금 계좌(끝 4자리) ·
//   공급사 센터 바로가기. 공급사에게 보이는 글이라 "발주오라"를 쓰지 않습니다.
// - 2026-12-01 정산서 메일(관리자 요청 "포트원 월간 리포트 메일과 비슷한 양식 + 인보이스·엑셀 내려받기"): 카드형 디자인(입금 예정 금액 +
//   지난 정산 대비 · 정산 내역 · 상품별 판매 순위 · 주문 요약 · 거래명세서) + 관리자 '거래명세서'와 같은 PDF·엑셀을 정산 기간마다 첨부
//   (계좌번호는 끝 4자리만). 거래명세서를 못 만들면 파일 없이 보내고 본문에 안내합니다.
// - 2026-12-01 판매 수수료 청구서(관리자 요청 "10% 판매수수료 계약 공급사는 매월 1일에 지난달 판매 대금(배송비 제외) × 10%를 영업대행
//   판매 수수료로 (주) 두고홀딩스에 입금해 달라고 자동으로"): 같은 아침 실행에서 1~3일이면(보통 1일, 실패·놓침은 2·3일에 다시) 판매수수료
//   공급사에게 청구서 메일(commission-mail.ts) — 입금 계좌는 관리자가 넣은 계좌, 보내면 '판매 수수료 청구' 상태를 청구 전 → 청구함으로.
// - 2026-12-01 '정산서 다운로드 받기'(관리자 요청 "정산서 다운로드 받기 누르면 PDF·엑셀을 공급사가 원하는 대로 내려받게"): 메일 위 버튼 →
//   PDF·엑셀 고르는 화면, 정산서 카드의 PDF·엑셀 버튼 → 바로 내려받기. 로그인 없는 서명 링크(180일) — services/settlement-download.ts.
// - 보내는 곳: partner-mail.ts와 같은 설정(운영 = Gmail SMTP_USER cs.doogo@gmail.com), 답장 = cs.doogo@gmail.com.
// - 한 번만: 같은 공급사 · 같은 정산 기간은 한 번만(기록 baljuora_sync_store settlement_mail_log). 실패하면 그 기간 안(월 정산 1~3일)
//   다음 실행 때 3번까지 다시. 동시에 두 번 돌지 않게 잠금(settlement_mail_lock, 조건부 저장).
// - 관리자: 공급사 정산 화면 '정산일 자동 메일'(켜기·끄기 · 오늘 보낼 곳 · 미리보기 · 지금 보내기). 서버 기록에는 수만 남깁니다(이름·주소 없음).
// - 2026-12-01 정산서 발송내역: 메일을 한 통 보낼 때마다(보냄·실패) 받는 주소 · 제목 · 금액 · 기간 · 보낸 메일 그대로를 settlement_mail_history에
//   남깁니다(services/settlement-mail-history.ts, 관리자 메뉴 '정산서 발송내역').
import { eq, inArray } from "drizzle-orm";
import { invoiceFileName, invoiceWindow, type SupplierInvoice } from "@repo/shared/supplier-invoice";
import {
  COMMISSION_APPLIED_LABEL,
  COMMISSION_STATEMENT_NAME,
  SUPPLIER_CYCLE_LABELS,
  addDays,
  commissionBillingText,
  commissionInvoiceAmounts,
  commissionShare,
  commissionShareLabel,
  feeDueRange,
  formatPayoutLabel,
  formatPeriodLabel,
  monthRange,
  nextMonthKey,
  seoulDateKey,
  settlementAmounts,
  settlementRecordKey,
  weekStartOf,
  weekdayOf,
  type SupplierSettlementCycle,
  type SupplierSettlementType,
  type SupplierWeekStart
} from "@repo/shared/supplier-portal";
import { maskAccountNumber } from "@repo/shared/supplier-profile";
import { DatabaseError, executeSql, getDb } from "../_core/db";
import { baljuoraSyncStore, suppliers } from "../db/schema";
import { listDuePayouts, listSupplierSettlements, patchSupplierStatement, statementContextFor, updateSupplierSettlementsBulk, type DuePayoutItem } from "./baljuora-sales";
import { buildCommissionMail, sampleCommissionMail, type CommissionMailAccount, type CommissionMailInput } from "./commission-mail";
import { DEFAULT_PARTNER_NOTIFY_TO, mailSenderAddress, mailTransport, sendServiceMail, type MailAttachment, type MailResult, type MailTransport, type ServiceMailMessage } from "./partner-mail";
import {
  DOWNLOAD_LINK_DAYS,
  EXAMPLE_DOWNLOAD_TOKEN,
  createSettlementDownloadToken,
  downloadExpiryLabel,
  settlementDownloadFileUrl,
  settlementDownloadPageUrl,
  supplierSafeInvoice
} from "./settlement-download";
import { COLOR, MAIL_DIVIDER, SITE_URL, escapeHtml, mailButton, mailCard, mailDocument, mailHatchRow, mailRow, num, won } from "./mail-design";
import { importLegacySettlementMailLogSafely, recordSettlementMailHistory, type SettlementMailHistoryPeriod } from "./settlement-mail-history";
import { getSupplierInvoice, readSupplierBankAccounts } from "./supplier-invoice";
import { buildSupplierInvoicePdf, buildSupplierInvoiceXlsx } from "./supplier-invoice-files";
import { feeBilledDaysOf, ledgerBetween, loadSettlementDirectory, sumLedgers, supplierLedgerByDay } from "./supplier-settlement";
import { loadStatementIndex } from "./supplier-statements";

export const SETTLEMENT_MAIL_HOUR = 8;
const SETTINGS_KEY = "settlement_mail_settings";
/** 정산 메일 보낸 기록(공급사·기록 열쇠마다 — 공급사 영구 삭제 `supplier-purge.ts`도 씀) */
export const SETTLEMENT_MAIL_LOG_KEY = "settlement_mail_log";
const LOG_KEY = SETTLEMENT_MAIL_LOG_KEY;
const LOCK_KEY = "settlement_mail_lock";
export const SUPPLIER_SETTLEMENT_URL = `${SITE_URL}/supplier/sales`;
/** 한 번 실행할 때 쓰는 시간(남으면 관리자 화면 '지금 보내기'나 다음 실행에서 이어서) */
const RUN_BUDGET_MS = 45_000;
const LOCK_MS = 120_000;
const SEND_CONCURRENCY = 3;
/** 자동 실행은 같은 기간을 3번까지만 다시 보냄(관리자가 누르면 그와 상관없이) */
export const MAX_AUTO_TRIES = 3;
const KEEP_DAYS = 120;
const KEEP_RUNS = 30;
const MAX_RECIPIENTS = 3;
const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export type SettlementMailTrigger = "cron" | "admin";
export type SettlementMailStatus = "pending" | "sent" | "failed" | "no-email";

type SentEntry = {
  supplierName: string;
  /** 보낸 날(한국 날짜) */
  date: string;
  status: "sent" | "failed";
  at: string;
  to: string[];
  amount: number;
  tries: number;
  trigger: SettlementMailTrigger;
  error: string | null;
};

export type SettlementMailRun = {
  at: string;
  date: string;
  trigger: SettlementMailTrigger;
  by: string | null;
  /** 오늘 메일 보낼 공급사 수(주·월 정산) */
  targets: number;
  sent: number;
  failed: number;
  noEmail: number;
  /** 시간이 모자라거나 메일 설정이 없어 이번에 못 보낸 곳 */
  leftover: number;
  transport: MailTransport;
  off?: boolean;
  note?: string | null;
  /** 보낸 메일에 붙인 거래명세서 파일 수(PDF·엑셀, 2026-12-01) */
  files?: number;
  /** 거래명세서 없이 보낸 메일 수 */
  withoutFiles?: number;
  /** 판매 수수료 청구 메일(매월 1~3일, 2026-12-01) — billed = 청구 전 → 청구함으로 바꾼 곳 */
  fee?: FeeMailRunStats;
};
export type FeeMailRunStats = { month: string | null; targets: number; sent: number; failed: number; noEmail: number; leftover: number; billed: number; note?: string | null };

type MailLog = { entries: Record<string, SentEntry>; runs: SettlementMailRun[] };
type StoredSettings = { enabled?: boolean; feeEnabled?: boolean; feeAccount?: unknown; updatedAt?: string | null; updatedBy?: string | null };

export type SettlementMailTarget = {
  supplierName: string;
  supplierId: string | null;
  emails: string[];
  items: DuePayoutItem[];
  /** 입금 예정 합계(지난 정산 차액까지 정리한 금액) */
  amount: number;
  status: SettlementMailStatus;
  sentAt: string | null;
  sentTo: string[];
  tries: number;
  error: string | null;
};

const nowIso = () => new Date().toISOString();

/** 보내지 못한 까닭(관리자 화면 · 발송내역) */
function mailErrorText(result: MailResult) {
  if (result === "sent") return null;
  return result === "skipped" ? "메일 발송 설정이 없어요" : "메일 서버가 받지 않았어요(주소·발송 설정 확인)";
}

async function readStore<T>(key: string, fallback: T): Promise<T> {
  const rows = await getDb().select().from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1);
  const text = rows[0]?.value;
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

async function writeStore(key: string, value: unknown) {
  const text = JSON.stringify(value);
  const updatedAt = nowIso();
  await getDb().insert(baljuoraSyncStore).values({ key, value: text, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: text, updatedAt } });
}

async function readLog(): Promise<MailLog> {
  const stored = await readStore<Partial<MailLog>>(LOG_KEY, {});
  return {
    entries: stored.entries && typeof stored.entries === "object" ? stored.entries : {},
    runs: Array.isArray(stored.runs) ? stored.runs : []
  };
}

function pruneLog(log: MailLog, today: string) {
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  for (const [key, entry] of Object.entries(log.entries)) {
    if (!entry?.date || entry.date < limit) delete log.entries[key];
  }
  log.runs = log.runs.slice(0, KEEP_RUNS);
}

/** 판매 수수료 입금 계좌(관리자가 넣은 (주) 두고홀딩스 계좌) — 세 칸이 다 있어야 씀 */
function cleanFeeAccount(value: unknown): CommissionMailAccount | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const text = (key: string, max: number) => (typeof record[key] === "string" ? (record[key] as string).replace(/\s+/g, " ").trim().slice(0, max) : "");
  const account = { bankName: text("bankName", 30), accountNumber: text("accountNumber", 40), accountHolder: text("accountHolder", 40) };
  return account.bankName && account.accountNumber && account.accountHolder ? account : null;
}

export async function getSettlementMailSettings() {
  const stored = await readStore<StoredSettings>(SETTINGS_KEY, {});
  // 관리자 요청("이제부터 보내줘")으로 기본은 켜짐 — 끄면 그 기록이 남음. 판매 수수료 청구 메일도 기본 켜짐(입금 계좌가 있어야 나감).
  return {
    enabled: stored.enabled !== false,
    feeEnabled: stored.feeEnabled !== false,
    feeAccount: cleanFeeAccount(stored.feeAccount),
    updatedAt: stored.updatedAt ?? null,
    updatedBy: stored.updatedBy ?? null
  };
}

/** 켜기·끄기(정산서 메일 enabled · 판매 수수료 청구 메일 feeEnabled) — 보내지 않은 칸은 그대로 */
export async function saveSettlementMailSettings(patch: boolean | { enabled?: boolean; feeEnabled?: boolean }, by: string | null) {
  const change = typeof patch === "boolean" ? { enabled: patch } : patch;
  const stored = await readStore<StoredSettings>(SETTINGS_KEY, {});
  const value: StoredSettings = {
    ...stored,
    ...(typeof change.enabled === "boolean" ? { enabled: change.enabled } : {}),
    ...(typeof change.feeEnabled === "boolean" ? { feeEnabled: change.feeEnabled } : {}),
    updatedAt: nowIso(),
    updatedBy: by ? by.slice(0, 120) : null
  };
  await writeStore(SETTINGS_KEY, value);
  console.info(`[settlement-mail] settings ${JSON.stringify({ enabled: value.enabled !== false, feeEnabled: value.feeEnabled !== false })}`);
  return { enabled: value.enabled !== false, feeEnabled: value.feeEnabled !== false, updatedAt: value.updatedAt ?? null, updatedBy: value.updatedBy ?? null };
}

/** 판매 수수료 입금 계좌 저장(null = 지우기). 서버 기록에는 계좌를 남기지 않습니다. */
export async function saveFeeAccount(input: unknown, by: string | null) {
  const account = input === null ? null : cleanFeeAccount(input);
  if (input !== null && !account) throw new DatabaseError("DATABASE_QUERY_FAILED", "은행 · 계좌번호 · 예금주를 모두 넣어 주세요.", 400);
  if (account && !/^\d[\d -]{4,38}\d$/.test(account.accountNumber)) throw new DatabaseError("DATABASE_QUERY_FAILED", "계좌번호는 숫자와 - 만 넣어 주세요.", 400);
  const stored = await readStore<StoredSettings>(SETTINGS_KEY, {});
  await writeStore(SETTINGS_KEY, { ...stored, feeAccount: account, updatedAt: nowIso(), updatedBy: by ? by.slice(0, 120) : null });
  console.info(`[settlement-mail] fee account ${account ? "saved" : "cleared"}`);
  return { account };
}

// ── 잠금(같은 때 두 번 보내지 않게): 잠금 칸의 값 = 잠금 끝나는 시각. 지난 시각일 때만 새로 적힘(조건부 저장 = 한쪽만 성공) ──
async function claimLock(): Promise<string | null> {
  const now = nowIso();
  const until = new Date(Date.now() + LOCK_MS).toISOString();
  const result = await executeSql(
    "INSERT INTO baljuora_sync_store (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt WHERE baljuora_sync_store.value < ?",
    [LOCK_KEY, until, now, now]
  );
  return Number(result.rowsAffected ?? 0) > 0 ? until : null;
}

async function releaseLock(until: string) {
  await executeSql("UPDATE baljuora_sync_store SET value = ?, updatedAt = ? WHERE key = ? AND value = ?", [new Date(0).toISOString(), nowIso(), LOCK_KEY, until]);
}

/** 공급사 관리 이메일 칸 → 보낼 주소(쉼표·세미콜론·띄어쓰기로 나눔, 3개까지) */
export function parseSupplierEmails(value: string | null | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of value.split(/[\s,;]+/)) {
    const email = part.trim().replace(/^<|>$/g, "");
    if (!EMAIL_PATTERN.test(email)) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(email);
    if (result.length >= MAX_RECIPIENTS) break;
  }
  return result;
}

export const settlementMailKey = (item: Pick<DuePayoutItem, "supplierName" | "kind" | "period">) => `${item.supplierName}|${settlementRecordKey(item.kind, item.period)}`;

async function supplierEmails(ids: string[]) {
  const result = new Map<string, string | null>();
  for (let index = 0; index < ids.length; index += 200) {
    const chunk = ids.slice(index, index + 200);
    const rows = await getDb().select({ id: suppliers.id, email: suppliers.email }).from(suppliers).where(inArray(suppliers.id, chunk));
    for (const row of rows) result.set(row.id, row.email);
  }
  return result;
}

const STATUS_ORDER: Record<SettlementMailStatus, number> = { failed: 0, pending: 1, "no-email": 2, sent: 3 };

/** 오늘 보낼 정산 메일(공급사마다 한 통) */
export async function planSettlementMail(today = seoulDateKey(), log?: MailLog) {
  const [due, mailLog] = await Promise.all([listDuePayouts(today), log ? Promise.resolve(log) : readLog()]);
  const todayItems = due.items.filter((item) => item.due === "today");
  const mailItems = todayItems.filter((item) => item.kind !== "daily");
  const dailySkipped = new Set(todayItems.filter((item) => item.kind === "daily").map((item) => item.supplierName)).size;
  const bySupplier = new Map<string, DuePayoutItem[]>();
  for (const item of mailItems) {
    const list = bySupplier.get(item.supplierName) ?? [];
    list.push(item);
    bySupplier.set(item.supplierName, list);
  }
  const emailById = await supplierEmails([...new Set(mailItems.map((item) => item.supplierId).filter((id): id is string => Boolean(id)))]);
  const targets: SettlementMailTarget[] = [...bySupplier.entries()].map(([supplierName, list]) => {
    const items = [...list].sort((first, second) => first.start.localeCompare(second.start));
    const supplierId = items.find((item) => item.supplierId)?.supplierId ?? null;
    const emails = parseSupplierEmails(supplierId ? emailById.get(supplierId) : null);
    const entries = items.map((item) => mailLog.entries[settlementMailKey(item)]);
    const sentEntries = entries.filter((entry): entry is SentEntry => entry?.status === "sent");
    const failedEntries = entries.filter((entry): entry is SentEntry => entry?.status === "failed");
    const allSent = sentEntries.length === items.length;
    const status: SettlementMailStatus = allSent ? "sent" : emails.length === 0 ? "no-email" : failedEntries.length > 0 ? "failed" : "pending";
    const latest = [...sentEntries, ...failedEntries].sort((first, second) => second.at.localeCompare(first.at))[0] ?? null;
    return {
      supplierName,
      supplierId,
      emails,
      items,
      amount: items.reduce((sum, item) => sum + item.suggested, 0),
      status,
      sentAt: allSent ? sentEntries.map((entry) => entry.at).sort().at(-1) ?? null : null,
      sentTo: latest?.to ?? [],
      tries: failedEntries.reduce((max, entry) => Math.max(max, entry.tries), 0),
      error: status === "failed" ? failedEntries[0]?.error ?? null : null
    };
  }).sort((first, second) => STATUS_ORDER[first.status] - STATUS_ORDER[second.status] || second.amount - first.amount || first.supplierName.localeCompare(second.supplierName, "ko"));
  return { today, targets, dailySkipped };
}

// ── 판매 수수료 청구 메일(매월 1~3일, 2026-12-01) ───────────────────────────────
export type FeeMailTarget = {
  supplierName: string;
  supplierId: string | null;
  emails: string[];
  /** 판매 달 "2026-11" */
  month: string;
  saleAmount: number;
  returnAmount: number;
  netAmount: number;
  commissionRate: number;
  commission: number;
  /** 입금할 금액(세금계산서 신고 화면 '수수료 부가세 포함' 설정대로) */
  amounts: { supply: number; tax: number; total: number };
  orders: number;
  quantity: number;
  /** 공급사 정산 '판매 수수료 청구' 상태: 청구 전 · 청구함(입금 대기) — 입금 확인한 곳은 목록에 없음 */
  feeStatus: "pending" | "paid";
  /** 지급 주기(주 정산·매일 정산이면 판매 수수료를 주마다 나눠 보여 줌) */
  cycle: SupplierSettlementCycle;
  /** 주마다 나눈 판매 수수료(주 정산 정산서 빗금 칸의 판매 수수료를 합산 — 2026-12-01). 월 정산은 빈 목록 */
  periods: FeePeriodShare[];
  status: SettlementMailStatus;
  sentAt: string | null;
  sentTo: string[];
  tries: number;
  error: string | null;
};
export type FeeMailPlan = { month: string | null; dueFrom: string | null; dueTo: string | null; vatIncluded: boolean; targets: FeeMailTarget[] };
/** 판매 수수료 정산서의 주별 몫: "11.2 ~ 11.8" · 물품 대금 · 판매 수수료(물품 대금 × 수수료율, 취소·반품만 있으면 마이너스) */
export type FeePeriodShare = { start: string; end: string; label: string; goodsAmount: number; commission: number };

/**
 * 주 정산·매일 정산 공급사의 그 달 판매 수수료를 주(월~일, 화~월 주 정산 공급사는 화~월)마다 나눔 — 달 밖 날은 뺌(11월 1일이 든 주 = 11.1, 11월 30일이 든 주 = 11.30).
 * 2026-12-01 관리자 요청 "주 정산이라고 하면 이 판매 수수료가 합산해서 익월 초에 10% 판매 수수료(영업 대행) 정산서를 보낸다".
 */
export async function feePeriodShares(supplierName: string, month: string, rate: number, weekStart: SupplierWeekStart = "mon"): Promise<FeePeriodShare[]> {
  const range = monthRange(month);
  const [allDays, statements] = await Promise.all([supplierLedgerByDay(supplierName, range.start, range.end), loadStatementIndex()]);
  // 정산서마다 판매 수수료 세금계산서로 청구한 날은 빼고(월 판매 수수료와 같은 날짜, 2026-12-07)
  const billed = feeBilledDaysOf(statements).get(supplierName.trim());
  const byDay = billed ? new Map([...allDays].filter(([date]) => !billed.has(date))) : allDays;
  const shares: FeePeriodShare[] = [];
  for (let first = weekStartOf(range.start, weekStart); first <= range.end; first = addDays(first, 7)) {
    const start = first < range.start ? range.start : first;
    const end = addDays(first, 6) > range.end ? range.end : addDays(first, 6);
    const goodsAmount = settlementAmounts(ledgerBetween(byDay, start, end), { type: "commission", commissionRate: rate }).goodsAmount;
    if (goodsAmount === 0) continue;
    shares.push({ start, end, label: formatPeriodLabel({ start, end }), goodsAmount, commission: commissionShare(goodsAmount, rate) });
  }
  return shares;
}

/** 판매 수수료 청구 메일을 보낼 판매 달: 오늘이 1~3일이면 지난달(입금 기간 = 이번 달 1~3일), 아니면 null */
export function feeMailMonth(today: string) {
  const day = Number(today.slice(8, 10));
  return day >= 1 && day <= 3 ? nextMonthKey(today.slice(0, 7), -1) : null;
}

/** 다음 청구 메일 날짜(1~3일이 아니면 다음 달 1일) */
export function nextFeeMailDate(today: string) {
  return feeMailMonth(today) ? null : `${nextMonthKey(today.slice(0, 7))}-01`;
}

export const feeMailKey = (supplierName: string, month: string) => `${supplierName}|${settlementRecordKey("fee", month)}`;

const EMPTY_FEE_PLAN: FeeMailPlan = { month: null, dueFrom: null, dueTo: null, vatIncluded: true, targets: [] };

/** 오늘 보낼 판매 수수료 청구 메일: 판매수수료 공급사 중 지난달 판매 수수료가 있고 아직 입금 확인 전인 곳(관리자 '판매 수수료 청구' 탭과 같은 금액) */
export async function planFeeMail(today = seoulDateKey(), log?: MailLog): Promise<FeeMailPlan> {
  const month = feeMailMonth(today);
  if (!month) return EMPTY_FEE_PLAN;
  const [list, mailLog] = await Promise.all([listSupplierSettlements({ kind: "fee", period: month }), log ? Promise.resolve(log) : readLog()]);
  const due = feeDueRange(month);
  const rows = list.rows.filter((row) => row.commission > 0 && row.status !== "done");
  const emailById = await supplierEmails([...new Set(rows.map((row) => row.supplierId).filter((id): id is string => Boolean(id)))]);
  const vatIncluded = list.invoice?.vatIncluded ?? true;
  // 주 정산·매일 정산 공급사는 주별 판매 수수료(합산 내역)를 함께 — 못 읽으면 빈 목록(정산서는 그대로 나감)
  const periodsBySupplier = new Map<string, FeePeriodShare[]>();
  await Promise.all(rows.filter((row) => row.cycle !== "monthly").map(async (row) => {
    periodsBySupplier.set(row.supplierName, await feePeriodShares(row.supplierName, month, row.commissionRate, row.cycle === "weekly" ? row.weekStart : "mon").catch(() => []));
  }));
  const targets: FeeMailTarget[] = rows.map((row) => {
    const emails = parseSupplierEmails(row.supplierId ? emailById.get(row.supplierId) : null);
    const entry = mailLog.entries[feeMailKey(row.supplierName, month)];
    const status: SettlementMailStatus = entry?.status === "sent" ? "sent" : emails.length === 0 ? "no-email" : entry?.status === "failed" ? "failed" : "pending";
    return {
      supplierName: row.supplierName,
      supplierId: row.supplierId,
      emails,
      month,
      saleAmount: row.saleAmount,
      returnAmount: row.returnAmount,
      netAmount: row.netAmount,
      commissionRate: row.commissionRate,
      commission: row.commission,
      amounts: row.invoiceAmounts ?? commissionInvoiceAmounts(row.commission, vatIncluded),
      orders: row.orders,
      quantity: row.quantity,
      feeStatus: row.status === "paid" ? "paid" as const : "pending" as const,
      cycle: row.cycle,
      periods: periodsBySupplier.get(row.supplierName) ?? [],
      status,
      sentAt: entry?.status === "sent" ? entry.at : null,
      sentTo: entry?.to ?? [],
      tries: entry?.status === "failed" ? entry.tries : 0,
      error: status === "failed" ? entry?.error ?? null : null
    };
  }).sort((first, second) => STATUS_ORDER[first.status] - STATUS_ORDER[second.status] || second.commission - first.commission || first.supplierName.localeCompare(second.supplierName, "ko"));
  return { month, dueFrom: due.payoutStart, dueTo: due.payoutEnd, vatIncluded, targets };
}

function feeMailInput(target: FeeMailTarget, plan: FeeMailPlan, account: CommissionMailAccount | null): CommissionMailInput {
  const due = feeDueRange(target.month);
  return {
    supplierName: target.supplierName,
    month: target.month,
    dueFrom: plan.dueFrom ?? due.payoutStart,
    dueTo: plan.dueTo ?? due.payoutEnd,
    saleAmount: target.saleAmount,
    returnAmount: target.returnAmount,
    netAmount: target.netAmount,
    commissionRate: target.commissionRate,
    commission: target.commission,
    amounts: target.amounts,
    vatIncluded: plan.vatIncluded,
    orders: target.orders,
    quantity: target.quantity,
    cycle: target.cycle,
    periods: target.periods,
    account,
    supplierCenterUrl: SUPPLIER_SETTLEMENT_URL
  };
}

// ── 메일 내용 ──────────────────────────────────────────────────────────────
// 2026-12-01 관리자 요청 "공급사 정산서 메일을 포트원 월간 매출 리포트 메일과 비슷한 양식으로 + 거래명세서(인보이스)·엑셀을 내려받게":
// 흰 바탕 · 왼쪽 위 로고 · 큰 제목("11월 정산서") · 기간 · 회색 둥근 카드(아이콘 + 제목 · 큰 숫자 · 지난 정산 대비 칩) · 가운데 버튼 · 아래 안내.
// 메일 앱마다 지원하는 CSS가 달라 표(table)와 글자 속 스타일만 씁니다(아이콘은 그림 대신 이모지 — 그림 차단에도 보임).
export type SettlementMailItem = Pick<DuePayoutItem, "kind" | "period" | "start" | "end" | "payoutFrom" | "payoutTo" | "type" | "commissionRate" | "goodsAmount" | "shippingFee" | "payoutAmount" | "carry" | "suggested" | "extraDays"> & {
  /** carry 중 취소·반품만 있던 지난 정산 기간 몫(공급사가 돌려줄 금액, 0 이상 — 예전 기록·미리보기는 없음) */
  carryMinus?: number;
};
/** 상품별 판매(거래명세서 줄을 상품 이름으로 모음) */
export type SettlementMailProduct = { name: string; quantity: number; amount: number };
/** 거래명세서에서 읽은 판매 요약 · 지난 정산 금액 · 붙인 파일 이름(없으면 카드를 그리지 않음) */
export type SettlementMailDetails = {
  products: SettlementMailProduct[];
  orders: number;
  quantity: number;
  returnQuantity: number;
  /** 바로 앞 같은 주기 정산 금액(지난달·지난주). 판매가 없었으면 null */
  previousPayout: number | null;
  /** 메일에 붙인(붙일) 거래명세서 파일 이름 */
  attachments: string[];
  /** 거래명세서를 만들지 못한 기간이 있음(메일만 보냄) */
  attachmentsMissing: boolean;
  /** '정산서 다운로드 받기' 링크(서명한 링크 · 180일). 링크를 만들 수 없으면 없음(첨부 파일만) */
  download?: SettlementMailDownload | null;
};
/** 메일의 '정산서 다운로드 받기'(PDF·엑셀 고르는 화면) · 정산 기간마다 PDF·엑셀 바로 받기 주소 */
export type SettlementMailDownload = { pageUrl: string; expiresAt: string; files: Array<{ label: string; pdfUrl: string; xlsxUrl: string }> };
export type SettlementMailInput = {
  supplierName: string;
  today: string;
  items: SettlementMailItem[];
  account: { bankName: string; accountNumber: string; accountHolder: string } | null;
  details?: SettlementMailDetails | null;
};

/** "11월 30일(월)" */
function dayLabel(key: string) {
  const [, month, day] = key.split("-").map(Number);
  return `${month}월 ${day}일(${WEEKDAYS[weekdayOf(key)]})`;
}

/** "2026년 11월 01일" (포트원 리포트처럼 두 자리) */
function fullDate(key: string) {
  const [year, month, day] = key.split("-");
  return `${year}년 ${month}월 ${day}일`;
}

/** 제목·요약에 쓰는 판매 기간 이름: "11월 판매분" · "11.23 ~ 11.29 판매분" */
/** 월 정산 기간이 그 달 1일~말일 그대로인지(정산서로 날짜를 바꾼 월 정산은 날짜로 적음, 2026-12-07) */
function wholeMonth(item: Pick<SettlementMailItem, "kind" | "start" | "end">) {
  return item.kind === "monthly" && item.start.endsWith("-01") && item.end === monthRange(item.start.slice(0, 7)).end;
}

export function settlementPeriodName(item: Pick<SettlementMailItem, "kind" | "start" | "end">) {
  if (wholeMonth(item)) return `${Number(item.start.slice(5, 7))}월 판매분`;
  return `${formatPeriodLabel(item)} 판매분`;
}

/** 본문 판매 기간: "11월 23일(월) ~ 11월 29일(일)" · "11월 1일 ~ 11월 30일" · 앞 정산서가 빠뜨린 날이 들어가면 "(+ 11월 30일(월))" */
function periodRange(item: Pick<SettlementMailItem, "kind" | "start" | "end"> & { extraDays?: string[] }) {
  const extra = item.extraDays && item.extraDays.length > 0 ? ` (+ ${item.extraDays.slice(0, 5).map(dayLabel).join(", ")}${item.extraDays.length > 5 ? ` 외 ${item.extraDays.length - 5}일` : ""})` : "";
  if (wholeMonth(item)) {
    const month = Number(item.start.slice(5, 7));
    const last = Number(monthRange(item.start.slice(0, 7)).end.slice(8, 10));
    return `${month}월 1일 ~ ${month}월 ${last}일${extra}`;
  }
  if (item.start === item.end) return `${dayLabel(item.start)}${extra}`;
  return `${dayLabel(item.start)} ~ ${dayLabel(item.end)}${extra}`;
}

/** 입금 예정일: "11월 30일(월) · 오늘" · "12월 1~3일 사이" */
function payoutLabel(item: Pick<SettlementMailItem, "payoutFrom" | "payoutTo">, today: string) {
  if (item.payoutFrom === item.payoutTo) return `${dayLabel(item.payoutFrom)}${item.payoutFrom === today ? " · 오늘" : ""}`;
  return `${formatPayoutLabel({ payoutStart: item.payoutFrom, payoutEnd: item.payoutTo })} 사이`;
}

/** 큰 숫자 아래 한 줄: "12월 1~3일 사이에 입금해 드려요." · "11월 30일(월) 오늘 입금해 드려요." */
function payoutSentence(item: Pick<SettlementMailItem, "payoutFrom" | "payoutTo">, today: string) {
  if (item.payoutFrom === item.payoutTo) return `${dayLabel(item.payoutFrom)}${item.payoutFrom === today ? " 오늘" : "에"} 입금해 드려요.`;
  return `${formatPayoutLabel({ payoutStart: item.payoutFrom, payoutEnd: item.payoutTo })} 사이에 입금해 드려요.`;
}

function typeLabel(type: SupplierSettlementType, rate: number) {
  return type === "wholesale" ? "일반 도매(매입) · 공급가 × 판매 수량 + 배송비" : `${COMMISSION_APPLIED_LABEL} ${rate}% · 물품 대금(판매 금액 100%) + 배송비`;
}

function typeShort(type: SupplierSettlementType, rate: number) {
  return type === "wholesale" ? "일반 도매(매입)" : `${COMMISSION_APPLIED_LABEL} · ${rate}%`;
}

/**
 * 판매수수료 정산서 안내(2026-12-01 관리자 요청 "판매 수수료는 월초에 한 번에 받기 때문에 정산서에는 그렇게 나오고, 주 정산이면 판매 수수료가
 * 합산해서 익월 초에 10% 판매 수수료(영업 대행) 정산서를 보낸다"): 지급 금액 = 물품 대금 + 배송비, 판매 수수료(물품 대금만)는 빼지 않고 따로.
 */
function commissionMailNote(items: SettlementMailItem[]) {
  const rate = items.find((item) => item.type === "commission")?.commissionRate ?? 10;
  const cycles = new Set(items.filter((item) => item.type === "commission").map((item) => item.kind));
  const sum = cycles.has("weekly") ? "주마다 쌓인 판매 수수료를 합산해 " : cycles.has("daily") ? "날마다 쌓인 판매 수수료를 한 달 치 합산해 " : "";
  return `${COMMISSION_APPLIED_LABEL}: 물품 대금(판매 금액 100%)과 배송비를 먼저 보내 드려요. 빗금 칸의 판매 수수료 ${rate}%(물품 대금만, 배송비 제외)는 이번 입금에서 빼지 않고, ${sum}다음 달 1~3일에 '${rate}% ${COMMISSION_STATEMENT_NAME}'로 따로 보내 드려요.`;
}

function carryRow(carry: number, carryMinus = 0): [string, string, string | null] | null {
  if (!carry) return null;
  const sign = carry > 0 ? `−${won(carry)}` : `+${won(-carry)}`;
  // 취소·반품만 있어 0원보다 작았던 지난 정산 기간(공급사가 돌려줄 금액) — 발주오라 매입처관리대장 잔액처럼 이번에 뺌(2026-12-01)
  if (carryMinus > 0) {
    const paidPart = carry - carryMinus;
    const paidNote = paidPart > 0 ? ` 지난번 입금이 정산 금액보다 ${won(paidPart)} 많았던 것도 함께 빼요.` : paidPart < 0 ? ` 지난번 입금이 정산 금액보다 ${won(-paidPart)} 적었던 것은 더해요.` : "";
    return ["지난 정산 차액", sign, `지난 정산 기간에 취소·반품만 있어 생긴 ${won(carryMinus)}을 이번에 빼고 보내 드려요.${paidNote}`];
  }
  // carry > 0 = 지난번에 계산보다 더 보냄 → 이번에 빼고, carry < 0 = 덜 보냄 → 이번에 더해서
  return carry > 0
    ? ["지난 정산 차액", sign, `지난번 입금이 정산 금액보다 ${won(carry)} 많아 이번에 빼고 보내 드려요.`]
    : ["지난 정산 차액", sign, `지난번 입금이 정산 금액보다 ${won(-carry)} 적어 이번에 더해 보내 드려요.`];
}

/** 메일 제목 줄(큰 글씨): "11월 정산서" · "11.23 ~ 11.29 정산서" · "정산서 2건" */
export function settlementMailTitle(items: Array<Pick<SettlementMailItem, "kind" | "start" | "end">>) {
  if (items.length !== 1) return `정산서 ${items.length}건`;
  const item = items[0];
  if (item.kind === "monthly") return `${Number(item.start.slice(5, 7))}월 정산서`;
  if (item.start === item.end) return `${Number(item.start.slice(5, 7))}월 ${Number(item.start.slice(8, 10))}일 정산서`;
  return `${formatPeriodLabel(item)} 정산서`;
}

const PREVIOUS_NAME: Record<SettlementMailItem["kind"], string> = { monthly: "지난달", weekly: "지난주", daily: "전날" };
/** "지난달과" · "지난주와" · "전날과" (받침에 따라) */
const PREVIOUS_WITH: Record<SettlementMailItem["kind"], string> = { monthly: "지난달과", weekly: "지난주와", daily: "전날과" };

/** 지난 정산 대비 칩: "지난달 대비 +19.1% ↑" (정산 금액끼리 — 지난 정산 차액은 빼고 견줌) */
export function settlementChange(current: number, previous: number | null, kind: SettlementMailItem["kind"]) {
  const name = PREVIOUS_NAME[kind];
  if (previous === null || previous <= 0) return { text: `${name} 정산 없음`, tone: "flat" as const, previous: null };
  if (current === previous) return { text: `${PREVIOUS_WITH[kind]} 같아요`, tone: "flat" as const, previous };
  const percent = Math.round(((current - previous) / previous) * 1000) / 10;
  const up = current > previous;
  return { text: `${name} 대비 ${up ? "+" : "−"}${Math.abs(percent).toFixed(1)}% ${up ? "↑" : "↓"}`, tone: up ? "up" as const : "down" as const, previous };
}

const CHIP_STYLE = {
  up: "background:#e3f6ec;color:#0b7a43",
  down: "background:#fdecee;color:#d22c4b",
  flat: "background:#eef0f3;color:#6b7684"
} as const;

export function buildSettlementMail(input: SettlementMailInput) {
  const items = [...input.items].sort((first, second) => first.start.localeCompare(second.start));
  const total = items.reduce((sum, item) => sum + item.suggested, 0);
  const payoutTotal = items.reduce((sum, item) => sum + item.payoutAmount, 0);
  const goodsTotal = items.reduce((sum, item) => sum + item.goodsAmount, 0);
  const first = items[0];
  const last = items.at(-1) ?? first;
  const details = input.details ?? null;
  const payoutShort = first ? (first.payoutFrom === first.payoutTo ? dayLabel(first.payoutFrom) : formatPayoutLabel({ payoutStart: first.payoutFrom, payoutEnd: first.payoutTo })) : dayLabel(input.today);
  const subject = items.length === 1 && first
    ? `[두고푸드] ${settlementPeriodName(first)} 정산서 · ${won(total)} 입금 예정 · ${payoutShort}`
    : `[두고푸드] 정산서 ${items.length}건 · ${won(total)} 입금 예정 · ${payoutShort}`;
  const title = settlementMailTitle(items);
  const periodLine = first && last ? `${fullDate(first.start)} ~ ${fullDate(last.end)}` : fullDate(input.today);
  const hasCommission = items.some((item) => item.type === "commission");
  const goodsName = items.every((item) => item.type === "wholesale") ? "공급 금액" : "판매 대금";
  const account = input.account
    ? `${input.account.bankName} ${maskAccountNumber(input.account.accountNumber)} (예금주 ${input.account.accountHolder})`
    : null;
  const notes = [
    hasCommission ? commissionMailNote(items) : null,
    "반품·환불된 금액은 정산 금액에서 빠져 있어요."
  ].filter((note): note is string => Boolean(note));
  const greeting = `${input.supplierName} 담당자님, 안녕하세요. 두고푸드입니다.`;
  const files = details?.attachments ?? [];
  const download = details?.download ?? null;
  const expiry = download ? downloadExpiryLabel(download.expiresAt) : null;
  const lead = download
    ? "이번 정산 금액을 안내드려요. 아래 '정산서 다운로드 받기'를 누르면 정산서(거래명세서)를 PDF·엑셀로 내려받을 수 있어요."
    : files.length > 0
      ? "이번 정산 금액을 안내드려요. 판매 내역과 거래명세서(PDF·엑셀)를 확인해 주세요."
      : "이번 정산 금액을 안내드려요. 아래 판매 내역을 확인해 주세요.";
  const change = first && items.length === 1 ? settlementChange(payoutTotal, details?.previousPayout ?? null, first.kind) : null;
  const products = (details?.products ?? []).filter((product) => product.amount > 0 || product.quantity > 0);
  const productBase = products.reduce((sum, product) => sum + Math.max(0, product.amount), 0);
  const share = (amount: number) => (productBase > 0 ? `${(Math.round((Math.max(0, amount) / productBase) * 1000) / 10).toFixed(1)}%` : "0.0%");
  const topProducts = products.slice(0, 3);
  const moreProducts = Math.max(0, products.length - topProducts.length);
  const carryTotal = items.reduce((sum, item) => sum + item.carry, 0);

  // ── 글자 본문(그림을 못 보는 메일 앱) ──
  const text = [
    greeting,
    `${title} (${periodLine})`,
    lead,
    "",
    `■ 입금 예정 금액: ${won(total)}`,
    ...(first ? [payoutSentence(first, input.today)] : []),
    ...(change?.previous ? [`${PREVIOUS_NAME[first!.kind]} 정산 ${won(change.previous)} · ${change.text}`] : []),
    "",
    "■ 정산 내역",
    ...items.flatMap((item, index) => {
      const carry = carryRow(item.carry, item.carryMinus ?? 0);
      return [
        items.length > 1 ? `[${index + 1}] ${settlementPeriodName(item)}` : `[${settlementPeriodName(item)}]`,
        `판매 기간: ${periodRange(item)} · ${SUPPLIER_CYCLE_LABELS[item.kind]}`,
        `정산 방식: ${typeLabel(item.type, item.commissionRate)}`,
        `${item.type === "wholesale" ? "공급 금액" : "물품 대금(판매 금액 100%)"}: ${won(item.goodsAmount)}`,
        `배송비: ${won(item.shippingFee)}`,
        `정산 금액${item.type === "commission" ? "(물품 대금 + 배송비)" : ""}: ${won(item.payoutAmount)}`,
        ...(item.type === "commission" ? [`▨ ${commissionShareLabel(item.commissionRate)}: ${won(commissionShare(item.goodsAmount, item.commissionRate))} — ${commissionBillingText(item.kind)}`] : []),
        ...(carry ? [`${carry[0]}: ${carry[1]} (${carry[2]})`] : []),
        `입금 예정 금액: ${won(item.suggested)}`,
        `입금 예정일: ${payoutLabel(item, input.today)}`,
        ""
      ];
    }),
    ...(items.length > 1 ? [`입금 예정 합계: ${won(total)}`, ""] : []),
    ...(topProducts.length > 0
      ? ["■ 상품별 판매 순위", ...topProducts.map((product, index) => `${index + 1}. ${product.name} — ${won(product.amount)} (${share(product.amount)}) · ${num(product.quantity)}개`), ...(moreProducts > 0 ? [`외 ${moreProducts}개 상품`] : []), ""]
      : []),
    ...(details && details.orders > 0 ? ["■ 주문 요약", `주문 ${num(details.orders)}건 · 판매 ${num(details.quantity)}개 · 반품 ${num(details.returnQuantity)}개`, ""] : []),
    ...(details
      ? download
        ? ["■ 정산서 다운로드(PDF·엑셀)", `정산서 다운로드 받기: ${download.pageUrl}`, `PDF·엑셀 중 원하는 형식으로 내려받을 수 있어요. 링크는 ${expiry}까지 쓸 수 있어요.${files.length > 0 ? " 같은 파일을 메일 첨부로도 붙여 드렸어요." : ""}`, ""]
        : files.length > 0
          ? ["■ 거래명세서(첨부)", ...files.map((name) => `- ${name}`), "메일에 PDF·엑셀 파일로 붙여 드렸어요.", ""]
          : ["■ 거래명세서", "거래명세서 파일을 이번 메일에 붙이지 못했어요. 필요하면 이 메일에 답장해 주세요.", ""]
      : []),
    account ? `입금 계좌: ${account}` : "입금 계좌가 아직 등록되지 않았어요. 공급사 센터 > 내 정보에서 정산 계좌를 등록해 주세요.",
    ...notes,
    "",
    `공급사 센터에서 자세히 보기: ${SUPPLIER_SETTLEMENT_URL}`,
    "",
    `두고푸드에서 보내는 메일은 ${DEFAULT_PARTNER_NOTIFY_TO} 주소를 사용해요.`,
    "이 메일은 정산일 아침 8시에 자동으로 보내 드리는 안내예요. 실제 입금은 두고푸드가 확인한 뒤 진행돼요.",
    "금액이 다르거나 궁금한 점이 있으면 이 메일에 답장해 주세요.",
    "(주) 두고홀딩스 · DOOGO FOOD · doogofood.site"
  ].join("\n");

  // ── HTML 본문 ──
  const h = escapeHtml;
  const card = mailCard;
  const row = mailRow;
  const divider = MAIL_DIVIDER;

  const changeHtml = change
    ? `<div style="margin-top:8px">${change.previous ? `<span style="font-size:18px;line-height:28px;font-weight:700;color:${COLOR.faint};vertical-align:middle;margin-right:8px">${h(num(change.previous))}</span>` : ""}<span style="display:inline-block;vertical-align:middle;padding:4px 10px;border-radius:8px;${CHIP_STYLE[change.tone]};font-size:14px;line-height:20px;font-weight:700">${h(change.text)}</span></div>`
    : "";
  const amountCard = card("💰", "입금 예정 금액", `<div><span class="dg-big" style="font-size:34px;line-height:42px;font-weight:800;color:${COLOR.ink};letter-spacing:-0.6px">${h(num(total))}</span><span style="font-size:17px;font-weight:700;color:${COLOR.pale};margin-left:6px">원</span></div>
${changeHtml}
<p style="margin:14px 0 0;font-size:15px;line-height:1.6;color:${COLOR.mute};word-break:keep-all">${h(first ? payoutSentence(first, input.today) : "")}${carryTotal ? ` ${h(`지난 정산 차액 ${carryTotal > 0 ? "−" : "+"}${won(Math.abs(carryTotal))}을 함께 정리한 금액이에요.`)}` : ""}</p>`);

  const ledgerBody = items.map((item, index) => {
    const carry = carryRow(item.carry, item.carryMinus ?? 0);
    const head = items.length > 1 ? `<tr><td colspan="2" style="padding:${index === 0 ? "0" : "18px"} 0 6px;color:${COLOR.brand};font-size:14px;font-weight:800;word-break:keep-all">${index + 1}. ${h(settlementPeriodName(item))}</td></tr>` : "";
    return `${head}
${row("판매 기간", periodRange(item), { first: index === 0 && items.length === 1 })}
${row("정산 방식", typeShort(item.type, item.commissionRate))}
${item.type === "wholesale" ? row("공급 금액", won(item.goodsAmount)) : row("물품 대금", won(item.goodsAmount), { note: "판매 금액 100%" })}
${row("배송비", won(item.shippingFee))}
${row("정산 금액", won(item.payoutAmount), item.type === "commission" ? { note: "물품 대금 + 배송비" } : {})}
${item.type === "commission" ? mailHatchRow(commissionShareLabel(item.commissionRate).replace("(물품 대금만)", "(물품\u00a0대금만)"), won(commissionShare(item.goodsAmount, item.commissionRate)), commissionBillingText(item.kind)) : ""}
${carry ? row(carry[0], carry[1], { note: carry[2] }) : ""}
${divider}
${row("입금 예정 금액", won(item.suggested), { strong: true })}
${row("입금 예정일", payoutLabel(item, input.today))}`;
  }).join("\n");
  const ledgerFoot = items.length > 1
    ? `<div style="margin-top:16px;padding:12px 14px;border-radius:12px;background:#e3f6ec;color:${COLOR.money};font-size:16px;font-weight:800;word-break:keep-all">입금 예정 합계 ${h(won(total))}</div>`
    : "";
  // 판매 수수료 안내는 정산 내역 카드 아래에만(아래 안내 줄에서는 뺌 — 같은 말 두 번)
  const typeNote = hasCommission
    ? commissionMailNote(items)
    : "일반 도매(매입) 방식이라 공급가 × 판매 수량 + 배송비를 보내 드려요.";
  const ledgerCard = card("🧾", "정산 내역", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${ledgerBody}</table>${ledgerFoot}
<p style="margin:14px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};word-break:keep-all">${h(typeNote)}</p>`);

  const rankCard = topProducts.length > 0
    ? card("📦", "상품별 판매 순위", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${topProducts.map((product, index) => `<tr>
<td style="width:30px;padding:${index === 0 ? "0" : "12px"} 0 0;vertical-align:top;font-size:20px;line-height:26px;font-weight:800;color:${COLOR.ink}">${index + 1}.</td>
<td style="padding:${index === 0 ? "0" : "12px"} 0 0;vertical-align:top">
<div style="font-size:17px;line-height:26px;font-weight:700;color:${COLOR.ink};word-break:keep-all;overflow-wrap:anywhere">${h(product.name)}</div>
<div style="margin-top:2px;font-size:15px;line-height:22px;color:${COLOR.sub}"><b style="font-weight:700">${h(won(product.amount))}</b> <span style="color:${COLOR.pale}">(${h(share(product.amount))})</span><span style="color:${COLOR.faint}"> · ${h(num(product.quantity))}개</span></div>
</td></tr>`).join("")}</table>${moreProducts > 0 ? `<p style="margin:14px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};word-break:keep-all">외 ${moreProducts}개 상품 · 모든 상품은 거래명세서에서 볼 수 있어요.</p>` : ""}`)
    : "";

  const stat = (label: string, value: number, unit: string) => `<td width="33%" style="vertical-align:top;padding-right:8px">
<div style="font-size:13.5px;line-height:20px;font-weight:600;color:${COLOR.faint};word-break:keep-all">${h(label)}</div>
<div style="margin-top:4px;font-size:24px;line-height:32px;font-weight:800;color:${COLOR.ink}">${h(num(value))}<span style="font-size:14px;font-weight:700;color:${COLOR.pale}"> ${h(unit)}</span></div></td>`;
  const orderCard = details && details.orders > 0
    ? card("🛒", "주문 요약", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${stat("주문", details.orders, "건")}${stat("판매 수량", details.quantity, "개")}${stat("반품", details.returnQuantity, "개")}</tr></table>
<p style="margin:14px 0 0;font-size:15px;line-height:1.6;color:${COLOR.mute};word-break:keep-all">주문 1건당 평균 ${h(goodsName)} <b style="color:${COLOR.sub}">${h(won(goodsTotal / details.orders))}</b></p>`)
    : "";

  const badge = (label: string, color: string) => `<span style="display:inline-block;width:46px;padding:4px 0;border-radius:6px;background:${color};color:#ffffff;font-size:12px;line-height:16px;font-weight:800;text-align:center;vertical-align:middle">${label}</span>`;
  const button = mailButton;
  const topButton = download
    ? `<tr><td class="dg-px" style="padding:22px 32px 2px">
${button(download.pageUrl, "정산서 다운로드 받기", COLOR.button, "big")}
<p style="margin:9px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};text-align:center;word-break:keep-all">PDF·엑셀 중 원하는 형식으로 내려받을 수 있어요</p>
</td></tr>`
    : "";
  const downloadCard = download
    ? card("📥", "정산서 다운로드", `${download.files.map((file, index) => `${download.files.length > 1 ? `<p style="margin:${index === 0 ? "0" : "16px"} 0 8px;color:${COLOR.brand};font-size:14px;line-height:1.5;font-weight:800;word-break:keep-all">${index + 1}. ${h(file.label)}</p>` : ""}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="50%" style="padding-right:5px;vertical-align:top">${button(file.pdfUrl, "PDF로 받기", "#e5484d")}</td>
<td width="50%" style="padding-left:5px;vertical-align:top">${button(file.xlsxUrl, "엑셀로 받기", "#1f8a4c")}</td>
</tr></table>`).join("")}
<p style="margin:14px 0 0;font-size:14px;line-height:1.6;color:${COLOR.mute};word-break:keep-all">버튼을 누르면 날짜·주문별 판매 수량·단가·반품·배송비가 모두 든 거래명세서를 바로 내려받아요. PDF는 보관·출력용, 엑셀은 장부 정리용이에요.</p>
<p style="margin:6px 0 0;font-size:13.5px;line-height:1.6;color:${COLOR.faint};word-break:keep-all">${files.length > 0 ? "같은 파일을 메일 맨 아래 첨부 파일로도 붙여 드렸어요. " : ""}다운로드 링크는 ${h(expiry ?? "")}까지 쓸 수 있어요.${details?.attachmentsMissing ? " (일부 기간은 첨부 파일을 만들지 못했어요. 위 버튼으로 내려받아 주세요.)" : ""}</p>`)
    : "";
  const fileCard = download
    ? downloadCard
    : details
    ? card("📎", "거래명세서", files.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${files.map((name, index) => `<tr><td style="padding:${index === 0 ? "0" : "10px"} 0 0;vertical-align:middle;word-break:break-all">${badge(/\.xlsx$/i.test(name) ? "엑셀" : "PDF", /\.xlsx$/i.test(name) ? "#1f8a4c" : "#e5484d")} <span style="font-size:14.5px;line-height:22px;font-weight:600;color:${COLOR.body};vertical-align:middle">${h(name)}</span></td></tr>`).join("")}</table>
<p style="margin:14px 0 0;font-size:14px;line-height:1.6;color:${COLOR.mute};word-break:keep-all">메일 맨 아래 <b style="color:${COLOR.sub}">첨부 파일</b>을 누르면 바로 내려받을 수 있어요. 날짜·주문별 판매 수량·단가·반품·배송비가 모두 들어 있어요.${details.attachmentsMissing ? " (일부 기간은 파일을 만들지 못했어요. 필요하면 이 메일에 답장해 주세요.)" : ""}</p>`
      : `<p style="margin:0;font-size:14.5px;line-height:1.6;color:${COLOR.mute};word-break:keep-all">거래명세서 파일을 이번 메일에 붙이지 못했어요. 필요하면 이 메일에 답장해 주세요. 바로 보내 드릴게요.</p>`)
    : "";

  const preheader = `${won(total)} 입금 예정 · ${payoutShort}${download ? " · 정산서 PDF·엑셀 다운로드" : files.length > 0 ? " · 거래명세서 PDF·엑셀 첨부" : ""}`;
  const html = mailDocument({
    subject,
    preheader,
    title,
    periodLine,
    greeting,
    lead,
    top: topButton,
    cards: [amountCard, ledgerCard, rankCard, orderCard, fileCard],
    notes: `<tr><td class="dg-px" style="padding:22px 36px 0">
<p style="margin:0;font-size:14.5px;line-height:1.7;color:${account ? COLOR.mute : "#8a4b00"};word-break:keep-all;overflow-wrap:anywhere"><b style="color:${account ? COLOR.sub : "#8a4b00"}">입금 계좌</b> ${h(account ?? "아직 등록되지 않았어요. 공급사 센터 > 내 정보에서 정산 계좌를 등록해 주세요.")}</p>
${notes.filter((note) => !note.startsWith(COMMISSION_APPLIED_LABEL)).map((note) => `<p style="margin:6px 0 0;font-size:14.5px;line-height:1.7;color:${COLOR.mute};word-break:keep-all">${h(note)}</p>`).join("")}
</td></tr>`,
    cta: `<a href="${SUPPLIER_SETTLEMENT_URL}" style="display:inline-block;padding:15px 30px;border-radius:999px;${download ? `background:#ffffff;border:1.5px solid ${COLOR.button};color:${COLOR.button}` : `background:${COLOR.button};color:#ffffff`};font-size:16px;line-height:22px;font-weight:700;text-decoration:none;word-break:keep-all">공급사 센터에서 자세히 보기 →</a>`,
    autoLine: "이 메일은 정산일 아침 8시에 자동으로 보내 드리는 안내예요. 실제 입금은 두고푸드가 확인한 뒤 진행돼요."
  });
  return { subject, html, text };
}

/** 관리자 화면 '예시 메일 미리보기'에 쓰는 예시(오늘 보낼 곳이 없을 때) */
export function sampleSettlementMail(today = seoulDateKey()) {
  const monday = (() => {
    const offset = (weekdayOf(today) + 6) % 7;
    return new Date(Date.parse(`${today}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
  })();
  const start = new Date(Date.parse(`${monday}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  const end = new Date(Date.parse(`${monday}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const supplierName = "예시 공급사(봄날농원)";
  const files = (["pdf", "xlsx"] as const).map((extension) => invoiceFileName({ supplierName, kind: "weekly", start, end }, extension));
  const item: SettlementMailItem = { kind: "weekly", period: start, start, end, payoutFrom: monday, payoutTo: monday, type: "commission", commissionRate: 10, goodsAmount: 1_250_000, shippingFee: 84_000, payoutAmount: 1_334_000, carry: 0, suggested: 1_334_000 };
  const built = buildSettlementMail({
    supplierName,
    today: monday,
    items: [item],
    account: { bankName: "농협은행", accountNumber: "351-0000-1234-56", accountHolder: "봄날농원" },
    details: {
      products: [
        { name: "[제] 설향 딸기 1kg (특)", quantity: 41, amount: 820_000 },
        { name: "[제] 금실 딸기 500g", quantity: 31, amount: 310_000 },
        { name: "[제] 킹스베리 2구 선물세트", quantity: 6, amount: 120_000 }
      ],
      orders: 64,
      quantity: 78,
      returnQuantity: 2,
      previousPayout: 1_120_000,
      attachments: files,
      attachmentsMissing: false,
      // 예시 버튼은 누르면 "예시 메일의 버튼이에요" 안내만(실제 정산서 없음)
      download: {
        pageUrl: settlementDownloadPageUrl(EXAMPLE_DOWNLOAD_TOKEN),
        expiresAt: new Date(Date.parse(`${monday}T08:00:00+09:00`) + DOWNLOAD_LINK_DAYS * 86_400_000).toISOString(),
        files: [{ label: settlementPeriodName(item), pdfUrl: settlementDownloadFileUrl(EXAMPLE_DOWNLOAD_TOKEN, 0, "pdf"), xlsxUrl: settlementDownloadFileUrl(EXAMPLE_DOWNLOAD_TOKEN, 0, "xlsx") }]
      }
    }
  });
  return { ...built, attachments: files };
}

// ── 거래명세서 첨부 · 판매 요약 · 다운로드 링크(2026-12-01) ─────────────────────
/** '정산서 다운로드 받기' 링크 — 거래명세서를 읽은 정산 기간만(링크를 만들 수 없으면 null: 첨부 파일만) */
function settlementMailDownload(supplierName: string, items: SettlementMailItem[]): SettlementMailDownload | null {
  const link = createSettlementDownloadToken(supplierName, items.map((item) => ({ kind: item.kind, period: item.period })));
  if (!link) return null;
  const byKey = new Map(items.map((item) => [`${item.kind}|${item.period}`, item]));
  return {
    pageUrl: settlementDownloadPageUrl(link.token),
    expiresAt: link.expiresAt,
    files: link.items.map((entry, index) => {
      const item = byKey.get(`${entry.kind}|${entry.period}`);
      return {
        label: item ? settlementPeriodName(item) : entry.period,
        pdfUrl: settlementDownloadFileUrl(link.token, index, "pdf"),
        xlsxUrl: settlementDownloadFileUrl(link.token, index, "xlsx")
      };
    })
  };
}

/** 바로 앞 같은 주기(지난달·지난주·전날) 정산 금액 — 판매가 없었으면 null(지난 정산 대비 칩) */
async function previousPayoutOf(supplierName: string, item: Pick<SettlementMailItem, "kind" | "period">) {
  const period = item.kind === "monthly" ? nextMonthKey(item.period, -1) : addDays(item.period, item.kind === "weekly" ? -7 : -1);
  const window = invoiceWindow(item.kind, period);
  const [byDay, directory] = await Promise.all([supplierLedgerByDay(supplierName, window.start, window.end), loadSettlementDirectory()]);
  if (byDay.size === 0) return null;
  return settlementAmounts(sumLedgers(byDay.values()), directory.resolve(supplierName)).payoutAmount;
}

export type SettlementMailExtras = { details: SettlementMailDetails; attachments: MailAttachment[] };

/**
 * 메일에 넣을 판매 요약(상품별 순위·주문 수)·지난 정산 금액과 거래명세서 파일(PDF·엑셀, 정산 기간마다).
 * 관리자 공급사 정산 화면 '거래명세서'와 같은 문서(getSupplierInvoice)이고, 하나가 실패해도 메일은 보냅니다(그 기간은 파일 없이 안내).
 * files = false(미리보기)면 파일은 만들지 않고 붙일 파일 이름만.
 */
export async function collectSettlementMailExtras(supplierName: string, items: SettlementMailItem[], options: { files: boolean }): Promise<SettlementMailExtras> {
  const ordered = [...items].sort((first, second) => first.start.localeCompare(second.start));
  const readable: SettlementMailItem[] = [];
  const products = new Map<string, SettlementMailProduct>();
  const attachments: MailAttachment[] = [];
  const names: string[] = [];
  let orders = 0;
  let quantity = 0;
  let returnQuantity = 0;
  let missing = false;
  for (const item of ordered) {
    let invoice: SupplierInvoice;
    try {
      invoice = await getSupplierInvoice({ kind: item.kind, period: item.period, supplier: supplierName });
    } catch {
      missing = true;
      continue;
    }
    readable.push(item);
    for (const line of invoice.lines) {
      const name = line.productName?.trim() || "(상품명 없음)";
      const product = products.get(name) ?? { name, quantity: 0, amount: 0 };
      product.quantity += line.quantity;
      product.amount += line.amount;
      products.set(name, product);
    }
    orders += invoice.totals.orders;
    quantity += invoice.totals.quantity;
    returnQuantity += invoice.totals.returnQuantity;
    const pdfName = invoiceFileName(invoice, "pdf");
    const xlsxName = invoiceFileName(invoice, "xlsx");
    if (options.files) {
      try {
        const safe = supplierSafeInvoice(invoice);
        const [pdf, xlsx] = await Promise.all([buildSupplierInvoicePdf(safe), buildSupplierInvoiceXlsx(safe)]);
        attachments.push({ filename: pdfName, content: pdf }, { filename: xlsxName, content: new Uint8Array(xlsx) });
      } catch {
        missing = true;
        continue;
      }
    }
    names.push(pdfName, xlsxName);
  }
  const previousPayout = items.length === 1 ? await previousPayoutOf(supplierName, items[0]).catch(() => null) : null;
  return {
    details: {
      products: [...products.values()].sort((first, second) => second.amount - first.amount || second.quantity - first.quantity || first.name.localeCompare(second.name, "ko")),
      orders,
      quantity,
      returnQuantity,
      previousPayout,
      attachments: names,
      attachmentsMissing: missing,
      download: readable.length > 0 ? settlementMailDownload(supplierName, readable) : null
    },
    attachments
  };
}

// ── 보내기 ────────────────────────────────────────────────────────────────
export type SettlementMailSender = (message: ServiceMailMessage) => Promise<MailResult>;

export async function runSettlementMail(input: {
  trigger: SettlementMailTrigger;
  by?: string | null;
  /** 이 공급사들만(관리자 '보내기') */
  suppliers?: string[];
  /** 이미 보낸 공급사도 다시(관리자가 공급사를 골랐을 때만) */
  resend?: boolean;
  /** 메일 종류만(관리자): settlement = 정산서(지급 안내) · fee = 판매 수수료 청구서. 없으면 둘 다(청구서는 켜져 있을 때만) */
  mail?: "settlement" | "fee";
  today?: string;
  budgetMs?: number;
  sender?: SettlementMailSender;
}) {
  const today = input.today ?? seoulDateKey();
  const transport = mailTransport();
  const run: SettlementMailRun = { at: nowIso(), date: today, trigger: input.trigger, by: input.by ?? null, targets: 0, sent: 0, failed: 0, noEmail: 0, leftover: 0, transport, note: null };
  const settings = await getSettlementMailSettings();
  if (input.trigger === "cron" && !settings.enabled) {
    const log = await readLog();
    run.off = true;
    run.note = "자동 메일이 꺼져 있어 보내지 않았어요";
    log.runs.unshift(run);
    pruneLog(log, today);
    await writeStore(LOG_KEY, log);
    console.info(`[settlement-mail] run ${JSON.stringify({ date: today, trigger: input.trigger, off: true })}`);
    return { ...run, busy: false };
  }
  const lock = await claimLock();
  if (!lock) return { ...run, busy: true, note: "다른 곳에서 정산 메일을 보내는 중이에요. 잠시 뒤 다시 확인해 주세요." };
  try {
    // 정산서 발송내역: 이 표 전에 보낸 메일 기록을 먼저 옮김(한 번만 — 아래에서 기록이 바뀌기 전에)
    await importLegacySettlementMailLogSafely();
    const log = await readLog();
    const plan = await planSettlementMail(today, log);
    // 판매 수수료 청구(1~3일) — 계산이 실패해도 정산서 메일은 보냄
    const feePlan = await planFeeMail(today, log).catch((error) => {
      console.error("[settlement-mail] fee plan failed", error instanceof DatabaseError ? error.code : "error");
      return EMPTY_FEE_PLAN;
    });
    run.targets = plan.targets.length;
    run.noEmail = plan.targets.filter((target) => target.emails.length === 0).length;
    const fee: FeeMailRunStats = { month: feePlan.month, targets: feePlan.targets.length, sent: 0, failed: 0, noEmail: feePlan.targets.filter((target) => target.emails.length === 0).length, leftover: 0, billed: 0, note: null };
    run.fee = fee;
    const wanted = input.suppliers ? new Set(input.suppliers) : null;
    const pick = (target: { supplierName: string; emails: string[]; status: SettlementMailStatus; tries: number }) => {
      if (wanted && !wanted.has(target.supplierName)) return false;
      if (target.emails.length === 0) return false;
      if (target.status === "sent") return Boolean(input.resend && wanted);
      if (target.status === "failed" && input.trigger === "cron" && target.tries >= MAX_AUTO_TRIES) return false;
      return true;
    };
    const queue = input.mail === "fee" ? [] : plan.targets.filter(pick);
    const feeOn = input.mail === "fee" || (input.mail !== "settlement" && settings.feeEnabled);
    let feeQueue = feeOn ? feePlan.targets.filter(pick) : [];
    const feeAccount = settings.feeAccount;
    if (feeQueue.length > 0 && !feeAccount) {
      fee.leftover = feeQueue.length;
      fee.note = "판매 수수료 입금 계좌가 없어 청구 메일을 보내지 않았어요. 공급사 정산 '정산일 자동 메일' 창에서 계좌를 넣어 주세요.";
      feeQueue = [];
    }
    type Job = { mail: "settlement"; target: SettlementMailTarget } | { mail: "fee"; target: FeeMailTarget };
    const jobs: Job[] = [...queue.map((target) => ({ mail: "settlement" as const, target })), ...feeQueue.map((target) => ({ mail: "fee" as const, target }))];
    const billed: string[] = [];
    if (jobs.length > 0 && transport === "none" && !input.sender) {
      run.leftover = queue.length;
      fee.leftover += feeQueue.length;
      run.note = "메일 발송 설정(SMTP_USER·SMTP_PASS)이 없어 보내지 못했어요";
    } else if (jobs.length > 0) {
      const send = input.sender ?? sendServiceMail;
      const started = Date.now();
      const budget = input.budgetMs ?? RUN_BUDGET_MS;
      let next = 0;
      let saving = Promise.resolve();
      const save = () => {
        saving = saving.then(() => writeStore(LOG_KEY, log)).catch((error) => {
          console.error("[settlement-mail] log save failed", error instanceof Error ? error.message : error);
        });
        return saving;
      };
      const record = (key: string, supplierName: string, to: string[], amount: number, result: MailResult) => {
        const before = log.entries[key];
        log.entries[key] = {
          supplierName,
          date: today,
          status: result === "sent" ? "sent" : "failed",
          at: nowIso(),
          to,
          amount,
          tries: (before?.status === "failed" ? before.tries : 0) + 1,
          trigger: input.trigger,
          error: mailErrorText(result)
        };
        return log.entries[key].tries;
      };
      // 정산서 발송내역(관리자 메뉴) — 기록이 실패해도 보내기는 계속
      const fromAddress = mailSenderAddress();
      const history = (entry: Omit<Parameters<typeof recordSettlementMailHistory>[0], "sentDate" | "fromAddress" | "trigger" | "sentBy" | "transport">) =>
        recordSettlementMailHistory({ ...entry, sentDate: today, fromAddress, trigger: input.trigger, sentBy: input.trigger === "admin" ? input.by ?? null : null, transport });
      const sendSafely = async (message: ServiceMailMessage): Promise<MailResult> => {
        try {
          return await send(message);
        } catch {
          return "failed";
        }
      };
      const worker = async () => {
        while (next < jobs.length && Date.now() - started < budget) {
          const job = jobs[next];
          next += 1;
          if (job.mail === "fee") {
            // 판매 수수료 청구서(파일 없음) — 보내면 '판매 수수료 청구' 상태를 청구 전 → 청구함으로(아래에서 한 번에)
            const target = job.target;
            const feeInput = feeMailInput(target, feePlan, feeAccount);
            const mail = buildCommissionMail(feeInput);
            const result = await sendSafely({ to: target.emails, subject: mail.subject, html: mail.html, text: mail.text, replyTo: DEFAULT_PARTNER_NOTIFY_TO });
            const attempt = record(feeMailKey(target.supplierName, target.month), target.supplierName, target.emails, target.amounts.total, result);
            const range = monthRange(target.month);
            await history({
              mailKind: "fee",
              supplierName: target.supplierName,
              supplierId: target.supplierId,
              toEmails: target.emails,
              subject: mail.subject,
              amount: target.amounts.total,
              periods: [{ kind: "fee", period: target.month, start: range.start, end: range.end, payoutFrom: feeInput.dueFrom, payoutTo: feeInput.dueTo, type: "commission", commissionRate: target.commissionRate }],
              details: {
                saleAmount: target.saleAmount,
                returnAmount: target.returnAmount,
                netAmount: target.netAmount,
                commissionRate: target.commissionRate,
                commission: target.commission,
                supply: target.amounts.supply,
                tax: target.amounts.tax,
                total: target.amounts.total,
                vatIncluded: feePlan.vatIncluded,
                orders: target.orders,
                quantity: target.quantity,
                account: feeAccount ? `${feeAccount.bankName} ${maskAccountNumber(feeAccount.accountNumber)} (예금주 ${feeAccount.accountHolder})` : null,
                feeStatus: target.feeStatus,
                attempt
              },
              attachments: [],
              status: result === "sent" ? "sent" : "failed",
              error: mailErrorText(result),
              resend: target.status === "sent",
              html: mail.html,
              text: mail.text
            });
            if (result === "sent") {
              fee.sent += 1;
              if (target.feeStatus === "pending") billed.push(target.supplierName);
            } else fee.failed += 1;
            await save();
            continue;
          }
          const target = job.target;
          const items = input.resend ? target.items : target.items.filter((item) => log.entries[settlementMailKey(item)]?.status !== "sent");
          if (items.length === 0) continue;
          const wasSent = items.some((item) => log.entries[settlementMailKey(item)]?.status === "sent");
          // 거래명세서(PDF·엑셀) 첨부 + 판매 요약 — 만들지 못해도 메일은 보냄(본문에 안내)
          const extras = await collectSettlementMailExtras(target.supplierName, items, { files: true }).catch(() => null);
          const account = target.items.find((item) => item.account)?.account ?? null;
          const mail = buildSettlementMail({ supplierName: target.supplierName, today, items, account, details: extras?.details ?? null });
          const attachments = extras?.attachments ?? [];
          const result = await sendSafely({ to: target.emails, subject: mail.subject, html: mail.html, text: mail.text, replyTo: DEFAULT_PARTNER_NOTIFY_TO, ...(attachments.length > 0 ? { attachments } : {}) });
          if (result === "sent") {
            run.files = (run.files ?? 0) + attachments.length;
            if (attachments.length === 0) run.withoutFiles = (run.withoutFiles ?? 0) + 1;
          }
          let attempt = 1;
          for (const item of items) attempt = Math.max(attempt, record(settlementMailKey(item), target.supplierName, target.emails, item.suggested, result));
          const ordered = [...items].sort((first, second) => first.start.localeCompare(second.start));
          await history({
            mailKind: "settlement",
            supplierName: target.supplierName,
            supplierId: target.supplierId,
            toEmails: target.emails,
            subject: mail.subject,
            amount: ordered.reduce((sum, item) => sum + item.suggested, 0),
            periods: ordered.map((item): SettlementMailHistoryPeriod => ({
              kind: item.kind,
              period: item.period,
              start: item.start,
              end: item.end,
              payoutFrom: item.payoutFrom,
              payoutTo: item.payoutTo,
              type: item.type,
              commissionRate: item.commissionRate,
              goodsAmount: item.goodsAmount,
              shippingFee: item.shippingFee,
              payoutAmount: item.payoutAmount,
              carry: item.carry,
              suggested: item.suggested
            })),
            details: {
              orders: extras?.details.orders ?? null,
              quantity: extras?.details.quantity ?? null,
              returnQuantity: extras?.details.returnQuantity ?? null,
              previousPayout: extras?.details.previousPayout ?? null,
              products: (extras?.details.products ?? []).slice(0, 5),
              productCount: extras?.details.products.length ?? 0,
              attachmentsMissing: extras ? extras.details.attachmentsMissing : true,
              downloadExpiresAt: extras?.details.download?.expiresAt ?? null,
              account: account ? `${account.bankName} ${maskAccountNumber(account.accountNumber)} (예금주 ${account.accountHolder})` : null,
              attempt
            },
            attachments: attachments.map((file) => file.filename),
            status: result === "sent" ? "sent" : "failed",
            error: mailErrorText(result),
            resend: wasSent,
            html: mail.html,
            text: mail.text
          });
          if (result === "sent") run.sent += 1;
          else run.failed += 1;
          await save();
        }
      };
      await Promise.all(Array.from({ length: Math.min(SEND_CONCURRENCY, jobs.length) }, () => worker()));
      const left = jobs.slice(next);
      run.leftover = left.filter((job) => job.mail === "settlement").length;
      fee.leftover += left.filter((job) => job.mail === "fee").length;
      const leftover = run.leftover + left.filter((job) => job.mail === "fee").length;
      if (leftover > 0) run.note = `시간이 모자라 ${leftover}곳은 아직 보내지 못했어요. 공급사 정산 화면 '정산일 자동 메일'에서 보내 주세요.`;
      await saving;
    }
    // 청구서를 보낸 곳: 공급사 정산 '판매 수수료 청구' 상태 청구 전 → 청구함(관리자가 '청구함'을 누른 것과 같음 — 입금 확인은 관리자가)
    if (billed.length > 0 && feePlan.month) {
      try {
        const result = await updateSupplierSettlementsBulk({ kind: "fee", period: feePlan.month, status: "paid", supplierNames: billed }, input.trigger === "cron" ? "정산일 자동 메일" : input.by ?? "정산일 자동 메일");
        fee.billed = result.updated;
      } catch (error) {
        console.error("[settlement-mail] fee status update failed", error instanceof DatabaseError ? error.code : "error");
      }
    }
    log.runs.unshift(run);
    pruneLog(log, today);
    await writeStore(LOG_KEY, log);
    console.info(`[settlement-mail] run ${JSON.stringify({ date: today, trigger: input.trigger, targets: run.targets, sent: run.sent, failed: run.failed, noEmail: run.noEmail, leftover: run.leftover, dailySkipped: plan.dailySkipped, files: run.files ?? 0, withoutFiles: run.withoutFiles ?? 0, fee: { month: fee.month, targets: fee.targets, sent: fee.sent, failed: fee.failed, noEmail: fee.noEmail, leftover: fee.leftover, billed: fee.billed, account: Boolean(feeAccount), enabled: settings.feeEnabled }, transport })}`);
    return { ...run, busy: false };
  } finally {
    await releaseLock(lock).catch(() => undefined);
  }
}

// ── 발급한 정산서 한 장 메일(2026-12-07 '정산서 발급' 창 — 정산서 최종 발급 → 메일 → 판매 수수료 세금계산서) ─────────────
// 정산일 아침 자동 메일과 같은 메일(거래명세서 PDF·엑셀 첨부 · 다운로드 링크)을 그 정산서 하나만 바로 보냅니다.
// 같은 기록(공급사 · 정산 기록 열쇠)을 보냈다고 적어 두므로 자동 메일이 다시 보내지 않고, 정산서 발송내역에도 남습니다.
export async function sendStatementMail(input: { kind: "weekly" | "monthly" | "daily"; period: string; supplierName: string }, by: string | null) {
  const { context, view, statement } = await statementContextFor(input);
  if (!statement) throw new DatabaseError("DATABASE_QUERY_FAILED", "먼저 정산서를 발급해 주세요.", 400);
  const transport = mailTransport();
  if (transport === "none") throw new DatabaseError("DATABASE_QUERY_FAILED", "메일 발송 설정(SMTP_USER·SMTP_PASS)이 없어 보낼 수 없어요.", 503);
  const supplierId = context.settings.supplierId;
  const emails = parseSupplierEmails(supplierId ? (await supplierEmails([supplierId])).get(supplierId) ?? null : null);
  if (emails.length === 0) throw new DatabaseError("DATABASE_QUERY_FAILED", "공급사 관리에 이 공급사의 이메일이 없어요. 이메일을 넣은 뒤 보내 주세요.", 400);
  const today = seoulDateKey();
  // 지난 정산 차이까지: '오늘 지급할 것'과 같은 계산(지급일이 오늘 뒤면 그날 기준)
  const dueDate = statement.payoutTo > today ? statement.payoutTo : today;
  const due = await listDuePayouts(dueDate).catch(() => null);
  const found = due?.items.find((item) => item.supplierName === context.supplierName && settlementRecordKey(item.kind, item.period) === context.recordKey) ?? null;
  const accounts = found?.account || !supplierId ? null : await readSupplierBankAccounts().catch(() => null);
  const bank = supplierId ? accounts?.get(supplierId) ?? null : null;
  const item: DuePayoutItem = found ?? {
    kind: input.kind,
    period: context.own,
    start: view.start,
    end: view.end,
    payoutFrom: view.payoutFrom,
    payoutTo: view.payoutTo,
    due: "today",
    supplierName: context.supplierName,
    supplierId,
    type: context.settings.type,
    commissionRate: context.settings.commissionRate,
    goodsAmount: view.current.goods,
    shippingFee: view.current.shipping,
    payoutAmount: view.current.payout,
    costAmount: 0,
    carry: 0,
    carryMinus: 0,
    suggested: Math.max(0, view.current.payout),
    account: bank ? { bankName: bank.bankName, accountNumber: bank.accountNumber, accountHolder: bank.accountHolder } : null,
    extraDays: view.range.extraDays,
    statement: { from: statement.from, to: statement.to, version: statement.version, issuedAt: statement.issuedAt }
  };
  const lock = await claimLock();
  if (!lock) throw new DatabaseError("DATABASE_QUERY_FAILED", "다른 곳에서 정산 메일을 보내는 중이에요. 잠시 뒤 다시 눌러 주세요.", 409);
  try {
    await importLegacySettlementMailLogSafely();
    const log = await readLog();
    const extras = await collectSettlementMailExtras(context.supplierName, [item], { files: true }).catch(() => null);
    const mail = buildSettlementMail({ supplierName: context.supplierName, today, items: [item], account: item.account, details: extras?.details ?? null });
    const attachments = extras?.attachments ?? [];
    let result: MailResult;
    try {
      result = await sendServiceMail({ to: emails, subject: mail.subject, html: mail.html, text: mail.text, replyTo: DEFAULT_PARTNER_NOTIFY_TO, ...(attachments.length > 0 ? { attachments } : {}) });
    } catch {
      result = "failed";
    }
    const key = settlementMailKey(item);
    const before = log.entries[key];
    const sentAt = nowIso();
    log.entries[key] = {
      supplierName: context.supplierName,
      date: today,
      status: result === "sent" ? "sent" : "failed",
      at: sentAt,
      to: emails,
      amount: item.suggested,
      tries: (before?.status === "failed" ? before.tries : 0) + 1,
      trigger: "admin",
      error: mailErrorText(result)
    };
    await writeStore(LOG_KEY, log);
    await recordSettlementMailHistory({
      mailKind: "settlement",
      supplierName: context.supplierName,
      supplierId,
      toEmails: emails,
      subject: mail.subject,
      amount: item.suggested,
      periods: [{
        kind: item.kind,
        period: item.period,
        start: item.start,
        end: item.end,
        payoutFrom: item.payoutFrom,
        payoutTo: item.payoutTo,
        type: item.type,
        commissionRate: item.commissionRate,
        goodsAmount: item.goodsAmount,
        shippingFee: item.shippingFee,
        payoutAmount: item.payoutAmount,
        carry: item.carry,
        suggested: item.suggested
      }],
      details: {
        orders: extras?.details.orders ?? null,
        quantity: extras?.details.quantity ?? null,
        returnQuantity: extras?.details.returnQuantity ?? null,
        previousPayout: extras?.details.previousPayout ?? null,
        products: (extras?.details.products ?? []).slice(0, 5),
        productCount: extras?.details.products.length ?? 0,
        attachmentsMissing: extras ? extras.details.attachmentsMissing : true,
        downloadExpiresAt: extras?.details.download?.expiresAt ?? null,
        account: item.account ? `${item.account.bankName} ${maskAccountNumber(item.account.accountNumber)} (예금주 ${item.account.accountHolder})` : null,
        attempt: log.entries[key].tries,
        statement: { from: statement.from, to: statement.to, version: statement.version }
      },
      attachments: attachments.map((file) => file.filename),
      status: result === "sent" ? "sent" : "failed",
      error: mailErrorText(result),
      resend: before?.status === "sent",
      html: mail.html,
      text: mail.text,
      sentDate: today,
      fromAddress: mailSenderAddress(),
      trigger: "admin",
      sentBy: by,
      transport
    });
    console.info(`[supplier-statement] mail ${JSON.stringify({ record: context.recordKey, result, to: emails.length, files: attachments.length })}`);
    if (result !== "sent") throw new DatabaseError("DATABASE_QUERY_FAILED", `정산서 메일을 보내지 못했어요(${mailErrorText(result) ?? "메일 서버 오류"}). 잠시 뒤 다시 보내 주세요.`, 502);
    await patchSupplierStatement(context.recordKey, context.supplierName, (current) => ({
      ...current,
      mail: { sentAt, to: emails, by: by ? by.slice(0, 120) : null, payout: view.current.payout, historyId: null, version: current.version },
      history: [...current.history, { at: sentAt, by: by ? by.slice(0, 120) : null, action: "mail" as const, from: current.from, to: current.to, payout: view.current.payout, note: emails.join(", ") }]
    }));
    return { sent: true, to: emails, files: attachments.map((file) => file.filename), amount: item.suggested, view: (await statementContextFor(input)).view };
  } finally {
    await releaseLock(lock).catch(() => undefined);
  }
}

// ── 관리자 화면 ─────────────────────────────────────────────────────────────
export async function getSettlementMailStatus(today = seoulDateKey()) {
  const log = await readLog();
  const [settings, plan, feePlan] = await Promise.all([
    getSettlementMailSettings(),
    planSettlementMail(today, log),
    // 판매 수수료 계산이 실패해도 정산서 메일 창은 열리게
    planFeeMail(today, log).catch((error) => {
      console.error("[settlement-mail] fee plan failed", error instanceof DatabaseError ? error.code : "error");
      return EMPTY_FEE_PLAN;
    })
  ]);
  return {
    today,
    hour: SETTLEMENT_MAIL_HOUR,
    enabled: settings.enabled,
    updatedAt: settings.updatedAt,
    // 판매 수수료 청구 메일(매월 1~3일): 켜짐 · 입금 계좌(관리자만 보는 화면) · 이번 달 보낼 곳
    fee: {
      enabled: settings.feeEnabled,
      account: settings.feeAccount,
      month: feePlan.month,
      dueFrom: feePlan.dueFrom,
      dueTo: feePlan.dueTo,
      next: nextFeeMailDate(today),
      vatIncluded: feePlan.vatIncluded,
      targets: feePlan.targets.map((target) => ({
        supplierName: target.supplierName,
        supplierId: target.supplierId,
        emails: target.emails,
        netAmount: target.netAmount,
        commissionRate: target.commissionRate,
        commission: target.commission,
        amount: target.amounts.total,
        feeStatus: target.feeStatus,
        status: target.status,
        sentAt: target.sentAt,
        sentTo: target.sentTo,
        tries: target.tries,
        error: target.error
      }))
    },
    transport: mailTransport(),
    from: mailSenderAddress(),
    replyTo: DEFAULT_PARTNER_NOTIFY_TO,
    dailySkipped: plan.dailySkipped,
    targets: plan.targets.map((target) => ({
      supplierName: target.supplierName,
      supplierId: target.supplierId,
      emails: target.emails,
      amount: target.amount,
      status: target.status,
      sentAt: target.sentAt,
      sentTo: target.sentTo,
      tries: target.tries,
      error: target.error,
      items: target.items.map((item) => ({
        kind: item.kind,
        period: item.period,
        start: item.start,
        end: item.end,
        payoutFrom: item.payoutFrom,
        payoutTo: item.payoutTo,
        type: item.type,
        commissionRate: item.commissionRate,
        payoutAmount: item.payoutAmount,
        carry: item.carry,
        suggested: item.suggested
      }))
    })),
    runs: log.runs.slice(0, 5)
  };
}

export async function previewSettlementMail(supplierName: string | null, today = seoulDateKey(), kind: "settlement" | "fee" = "settlement") {
  if (kind === "fee") {
    const settings = await getSettlementMailSettings();
    if (!supplierName) {
      const sample = sampleCommissionMail(today, settings.feeAccount);
      return { sample: true, to: [] as string[], attachments: [] as string[], accountMissing: !settings.feeAccount, ...sample };
    }
    const feePlan = await planFeeMail(today);
    const target = feePlan.targets.find((item) => item.supplierName === supplierName);
    if (!target) throw new DatabaseError("DATABASE_QUERY_FAILED", "오늘 판매 수수료 청구 메일을 보낼 공급사가 아니에요.", 404);
    return { sample: false, to: target.emails, attachments: [] as string[], accountMissing: !settings.feeAccount, ...buildCommissionMail(feeMailInput(target, feePlan, settings.feeAccount)) };
  }
  if (!supplierName) {
    const sample = sampleSettlementMail(today);
    return { sample: true, to: [] as string[], attachments: sample.attachments, subject: sample.subject, html: sample.html, text: sample.text };
  }
  const plan = await planSettlementMail(today);
  const target = plan.targets.find((item) => item.supplierName === supplierName);
  if (!target) throw new DatabaseError("DATABASE_QUERY_FAILED", "오늘 정산 메일을 보낼 공급사가 아니에요.", 404);
  // 미리보기는 파일을 만들지 않고 붙일 파일 이름만(보낼 때 같은 거래명세서로 만듦)
  const extras = await collectSettlementMailExtras(target.supplierName, target.items, { files: false }).catch(() => null);
  const mail = buildSettlementMail({ supplierName: target.supplierName, today, items: target.items, account: target.items.find((item) => item.account)?.account ?? null, details: extras?.details ?? null });
  return { sample: false, to: target.emails, attachments: extras?.details.attachments ?? [], ...mail };
}
