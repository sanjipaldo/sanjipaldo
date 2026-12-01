// 정산서 발송내역(2026-12-01 관리자 요청 "메일로 정산서를 보내면 그 내역을 두고푸드 어드민에서 — 몇 월 며칠에 어떤 정산서를 누구한테
// 보냈는지, 어떻게 보냈는지, 정산서 금액은 어떻게 보냈는지 — 누르면 팝업으로. 메뉴 '정산서 발송내역', 검색 · 날짜 지정").
// - 기록: 정산일 자동 메일(settlement-mail.ts runSettlementMail)이 공급사에게 메일을 한 통 보낼 때마다(보냄·실패 모두) 1행
//   (migration 041 settlement_mail_history). 받는 주소 · 보낸 주소 · 제목 · 금액 · 정산 기간과 금액 · 첨부 파일 · 결과 · 자동/관리자 ·
//   보낸 메일 그대로(html·text). 기록이 실패해도 메일 보내기는 계속합니다.
// - 예전 기록: 이 표 전에 보낸 메일은 정산 메일 기록(baljuora_sync_store settlement_mail_log — 공급사·기간마다 마지막 1건)에서 한 번만
//   옮깁니다(legacy = 1, 메일 내용은 없음). 옮긴 표시는 baljuora_sync_store settlement_mail_history_imported.
// - 041 전 DB(운영 DB를 같이 쓰는 미리보기)에서는 기록하지 않고 목록은 ready: false(운영 배포 뒤 쌓임).
// - 공급사 계좌는 끝 4자리만 details에 둡니다(메일 본문에도 끝 4자리). 서버 기록(console)에는 수만 남깁니다(이름·주소 없음).
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gte, lte, min, or, sql, type SQL } from "drizzle-orm";
import { invoiceWindow } from "@repo/shared/supplier-invoice";
import { feeDueRange, formatPeriodLabel, isDateKey, isMonthKey, monthRange } from "@repo/shared/supplier-portal";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncStore, settlementMailHistory } from "../db/schema";

export type SettlementMailHistoryKind = "settlement" | "fee";
export type SettlementMailHistoryStatus = "sent" | "failed";
export type SettlementMailHistoryTrigger = "cron" | "admin";

/** 메일에 든 정산 기간 하나(정산서 = 지급 기간마다, 청구서 = 판매 달 하나) */
export type SettlementMailHistoryPeriod = {
  kind: "monthly" | "weekly" | "daily" | "fee";
  period: string;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  /** 정산 방식(정산서만): commission = 판매수수료 · wholesale = 일반 도매(매입) */
  type?: "commission" | "wholesale" | null;
  commissionRate?: number | null;
  /** 판매 대금(공급 금액) · 배송비 · 정산 금액 · 지난 정산 차액 · 입금 예정 금액(정산서). 예전 기록은 입금 예정 금액만 */
  goodsAmount?: number | null;
  shippingFee?: number | null;
  payoutAmount?: number | null;
  carry?: number | null;
  suggested?: number | null;
};

export type SettlementMailHistoryInput = {
  sentAt?: string;
  sentDate: string;
  mailKind: SettlementMailHistoryKind;
  supplierName: string;
  supplierId: string | null;
  toEmails: string[];
  fromAddress: string | null;
  subject: string;
  amount: number;
  periods: SettlementMailHistoryPeriod[];
  details: Record<string, unknown>;
  attachments: string[];
  status: SettlementMailHistoryStatus;
  error: string | null;
  trigger: SettlementMailHistoryTrigger;
  sentBy: string | null;
  transport: string | null;
  resend: boolean;
  html: string | null;
  text: string | null;
};

const LOG_KEY = "settlement_mail_log";
const IMPORT_FLAG_KEY = "settlement_mail_history_imported";
/** 보낸 메일 그대로 — 아주 큰 메일은 내용을 빼고 정보만(보통 정산서 메일은 30KB 안팎) */
const MAX_HTML = 600_000;
const MAX_TEXT = 120_000;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

let readyCache: boolean | null = null;
let importedCache = false;

function errorTexts(error: unknown) {
  return [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
}

function isMissingHistoryTable(error: unknown) {
  return errorTexts(error).some((text) => /no such table/i.test(text) && text.includes("settlement_mail_history"));
}

/** 041 표가 이 DB에 있으면 true(같은 서버 안에서는 기억) */
export async function settlementMailHistoryReady(): Promise<boolean> {
  if (readyCache !== null) return readyCache;
  try {
    await getDb().select({ id: settlementMailHistory.id }).from(settlementMailHistory).limit(1);
    readyCache = true;
  } catch (error) {
    if (!isMissingHistoryTable(error)) throw error;
    readyCache = false;
    console.warn("[settlement-mail-history] migration 041 표가 아직 없어 발송내역을 기록하지 않아요(운영 배포 뒤 자동으로 쌓임)");
  }
  return readyCache;
}

/** 테스트용(표를 지운 DB로 바꿀 때) */
export function resetSettlementMailHistoryForTest() {
  readyCache = null;
  importedCache = false;
}

const clip = (value: string | null | undefined, max: number) => (value ? value.slice(0, max) : null);
const cleanEmails = (list: string[]) => list.filter((email) => typeof email === "string" && email.trim()).map((email) => email.trim().slice(0, 200)).slice(0, 10);

/** 메일 한 통 기록(실패해도 오류를 던지지 않음 — 메일 보내기는 계속) */
export async function recordSettlementMailHistory(input: SettlementMailHistoryInput): Promise<boolean> {
  try {
    if (!(await settlementMailHistoryReady())) return false;
    const html = input.html && input.html.length <= MAX_HTML ? input.html : null;
    const text = clip(input.text, MAX_TEXT);
    await getDb().insert(settlementMailHistory).values({
      id: randomUUID(),
      sentAt: input.sentAt ?? new Date().toISOString(),
      sentDate: input.sentDate,
      mailKind: input.mailKind,
      supplierName: input.supplierName.slice(0, 200),
      supplierId: input.supplierId,
      toEmails: JSON.stringify(cleanEmails(input.toEmails)),
      fromAddress: clip(input.fromAddress, 200),
      subject: input.subject.slice(0, 300),
      amount: Math.round(Number.isFinite(input.amount) ? input.amount : 0),
      periods: JSON.stringify(input.periods.slice(0, 40)),
      details: JSON.stringify(input.details ?? {}),
      attachments: JSON.stringify(input.attachments.slice(0, 40)),
      status: input.status,
      error: clip(input.error, 300),
      sendTrigger: input.trigger,
      sentBy: clip(input.sentBy, 120),
      transport: clip(input.transport, 20),
      resend: input.resend ? 1 : 0,
      legacy: 0,
      html,
      text
    });
    return true;
  } catch (error) {
    if (isMissingHistoryTable(error)) {
      readyCache = false;
      return false;
    }
    console.error("[settlement-mail-history] save failed", error instanceof DatabaseError ? error.code : "error");
    return false;
  }
}

// ── 예전 기록 옮기기(한 번) ─────────────────────────────────────────────────
type LegacyEntry = { supplierName?: unknown; date?: unknown; status?: unknown; at?: unknown; to?: unknown; amount?: unknown; trigger?: unknown; error?: unknown };

/** 정산 기록 열쇠("w:2026-11-23" · "d:2026-11-30" · "fee:2026-11" · "2026-11") → 종류 · 기간 */
function parseRecordKey(recordKey: string): { kind: SettlementMailHistoryPeriod["kind"]; period: string } | null {
  if (recordKey.startsWith("w:") && isDateKey(recordKey.slice(2))) return { kind: "weekly", period: recordKey.slice(2) };
  if (recordKey.startsWith("d:") && isDateKey(recordKey.slice(2))) return { kind: "daily", period: recordKey.slice(2) };
  if (recordKey.startsWith("fee:") && isMonthKey(recordKey.slice(4))) return { kind: "fee", period: recordKey.slice(4) };
  if (isMonthKey(recordKey)) return { kind: "monthly", period: recordKey };
  return null;
}

function legacyPeriod(kind: SettlementMailHistoryPeriod["kind"], period: string, amount: number): SettlementMailHistoryPeriod {
  if (kind === "fee") {
    const range = monthRange(period);
    const due = feeDueRange(period);
    return { kind, period, start: range.start, end: range.end, payoutFrom: due.payoutStart, payoutTo: due.payoutEnd, suggested: amount };
  }
  const window = invoiceWindow(kind, period);
  return { kind, period, start: window.start, end: window.end, payoutFrom: window.payoutStart, payoutTo: window.payoutEnd, suggested: amount };
}

async function readStoreText(key: string) {
  const rows = await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key)).limit(1);
  return rows[0]?.value ?? null;
}

/**
 * 이 표 전에 보낸 메일(정산 메일 기록 — 공급사 · 기간마다 마지막 1건)을 발송내역으로 옮깁니다(한 번만, 같은 id면 건너뜀).
 * 한 통에 여러 기간을 담았던 정산서는 같은 공급사 · 같은 때(초) 기록을 한 통으로 모읍니다. 이 표에 새로 기록한 메일보다 늦은 기록은 옮기지 않음(같은 메일 두 번 방지).
 */
export async function importLegacySettlementMailLog(): Promise<number> {
  if (importedCache) return 0;
  if (!(await settlementMailHistoryReady())) return 0;
  if (await readStoreText(IMPORT_FLAG_KEY)) {
    importedCache = true;
    return 0;
  }
  let entries: Record<string, LegacyEntry> = {};
  try {
    const parsed = JSON.parse((await readStoreText(LOG_KEY)) ?? "{}") as { entries?: Record<string, LegacyEntry> };
    if (parsed.entries && typeof parsed.entries === "object") entries = parsed.entries;
  } catch {
    entries = {};
  }
  const first = await getDb().select({ sentAt: min(settlementMailHistory.sentAt) }).from(settlementMailHistory).where(eq(settlementMailHistory.legacy, 0));
  const cutoff = first[0]?.sentAt ?? null;
  type Group = { mailKind: SettlementMailHistoryKind; supplierName: string; status: SettlementMailHistoryStatus; at: string; date: string; to: string[]; trigger: SettlementMailHistoryTrigger; error: string | null; periods: SettlementMailHistoryPeriod[] };
  const groups = new Map<string, Group>();
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || typeof entry !== "object") continue;
    const at = typeof entry.at === "string" ? entry.at : "";
    if (!at || Number.isNaN(Date.parse(at))) continue;
    if (cutoff && at >= cutoff) continue;
    const separator = key.lastIndexOf("|");
    if (separator <= 0) continue;
    const parsed = parseRecordKey(key.slice(separator + 1));
    if (!parsed) continue;
    const supplierName = typeof entry.supplierName === "string" && entry.supplierName.trim() ? entry.supplierName : key.slice(0, separator);
    const status: SettlementMailHistoryStatus = entry.status === "sent" ? "sent" : "failed";
    const mailKind: SettlementMailHistoryKind = parsed.kind === "fee" ? "fee" : "settlement";
    const groupKey = `${mailKind}|${supplierName}|${status}|${at.slice(0, 19)}`;
    const amount = Math.round(Number(entry.amount) || 0);
    const group = groups.get(groupKey) ?? {
      mailKind,
      supplierName,
      status,
      at,
      date: typeof entry.date === "string" && isDateKey(entry.date) ? entry.date : seoulDateOf(at),
      to: Array.isArray(entry.to) ? entry.to.filter((value): value is string => typeof value === "string") : [],
      trigger: entry.trigger === "admin" ? "admin" : "cron",
      error: typeof entry.error === "string" ? entry.error : null,
      periods: []
    };
    group.periods.push(legacyPeriod(parsed.kind, parsed.period, amount));
    if (at < group.at) group.at = at;
    groups.set(groupKey, group);
  }
  const rows = [...groups.entries()].map(([groupKey, group]) => {
    const periods = [...group.periods].sort((left, right) => left.start.localeCompare(right.start));
    return {
      id: `legacy-${createHash("sha256").update(groupKey).digest("hex").slice(0, 32)}`,
      sentAt: group.at,
      sentDate: group.date,
      mailKind: group.mailKind,
      supplierName: group.supplierName.slice(0, 200),
      supplierId: null,
      toEmails: JSON.stringify(cleanEmails(group.to)),
      fromAddress: null,
      subject: "",
      amount: periods.reduce((sum, period) => sum + (period.suggested ?? 0), 0),
      periods: JSON.stringify(periods),
      details: "{}",
      attachments: "[]",
      status: group.status,
      error: clip(group.error, 300),
      sendTrigger: group.trigger,
      sentBy: null,
      transport: null,
      resend: 0,
      legacy: 1,
      html: null,
      text: null
    };
  });
  for (let index = 0; index < rows.length; index += 50) {
    await getDb().insert(settlementMailHistory).values(rows.slice(index, index + 50)).onConflictDoNothing({ target: settlementMailHistory.id });
  }
  const at = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: IMPORT_FLAG_KEY, value: JSON.stringify({ at, count: rows.length }), updatedAt: at })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value: JSON.stringify({ at, count: rows.length }), updatedAt: at } });
  importedCache = true;
  console.info(`[settlement-mail-history] legacy import ${JSON.stringify({ entries: Object.keys(entries).length, rows: rows.length })}`);
  return rows.length;
}

/** 예전 기록 옮기기 — 실패해도 목록·보내기는 계속 */
export async function importLegacySettlementMailLogSafely() {
  try {
    return await importLegacySettlementMailLog();
  } catch (error) {
    if (isMissingHistoryTable(error)) {
      readyCache = false;
      return 0;
    }
    console.error("[settlement-mail-history] legacy import failed", error instanceof DatabaseError ? error.code : "error");
    return 0;
  }
}

// ── 목록 · 상세(관리자 '정산서 발송내역') ─────────────────────────────────────
function seoulDateOf(iso: string) {
  return new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 10);
}

function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    const value = JSON.parse(text) as T;
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

/** "11월 23일(월)" */
function dayLabel(key: string) {
  const [, month, day] = key.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(`${key}T00:00:00Z`).getUTCDay()];
  return `${month}월 ${day}일(${weekday})`;
}

/** 목록 제목: "11월 정산서" · "11.23 ~ 11.29 정산서" · "정산서 2건" · "11월 판매 수수료 청구서" */
export function historyTitle(mailKind: SettlementMailHistoryKind, periods: SettlementMailHistoryPeriod[]) {
  const first = periods[0];
  if (mailKind === "fee") return first ? `${Number(first.period.slice(5, 7))}월 판매 수수료 청구서` : "판매 수수료 청구서";
  if (periods.length !== 1 || !first) return `정산서 ${periods.length}건`;
  if (first.kind === "monthly") return `${Number(first.start.slice(5, 7))}월 정산서`;
  if (first.start === first.end) return `${Number(first.start.slice(5, 7))}월 ${Number(first.start.slice(8, 10))}일 정산서`;
  return `${formatPeriodLabel(first)} 정산서`;
}

/** 판매 기간 한 줄: "11월 1일 ~ 11월 30일 판매분" · "11월 23일(월) ~ 11월 29일(일) 판매분" · "11.16 ~ 11.22 외 1건" */
export function historyPeriodText(periods: SettlementMailHistoryPeriod[]) {
  const first = periods[0];
  if (!first) return "";
  if (periods.length > 1) return `${formatPeriodLabel(first)} 외 ${periods.length - 1}건`;
  if (first.kind === "monthly" || first.kind === "fee") {
    const month = Number(first.start.slice(5, 7));
    return `${month}월 1일 ~ ${month}월 ${Number(first.end.slice(8, 10))}일 판매분`;
  }
  if (first.start === first.end) return `${dayLabel(first.start)} 판매분`;
  return `${dayLabel(first.start)} ~ ${dayLabel(first.end)} 판매분`;
}

export type SettlementMailHistoryQuery = {
  from?: string | null;
  to?: string | null;
  q?: string | null;
  kind?: "all" | SettlementMailHistoryKind;
  status?: "all" | SettlementMailHistoryStatus;
  page?: number;
  size?: number;
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

function baseConditions(query: SettlementMailHistoryQuery) {
  const conditions: SQL[] = [];
  if (query.from) conditions.push(gte(settlementMailHistory.sentDate, query.from));
  if (query.to) conditions.push(lte(settlementMailHistory.sentDate, query.to));
  const words = (query.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  for (const word of words) {
    const pattern = `%${escapeLike(word)}%`;
    conditions.push(or(
      sql`${settlementMailHistory.supplierName} LIKE ${pattern} ESCAPE '\\'`,
      sql`${settlementMailHistory.toEmails} LIKE ${pattern} ESCAPE '\\'`,
      sql`${settlementMailHistory.subject} LIKE ${pattern} ESCAPE '\\'`,
      sql`${settlementMailHistory.sentBy} LIKE ${pattern} ESCAPE '\\'`
    )!);
  }
  return conditions;
}

export async function listSettlementMailHistory(query: SettlementMailHistoryQuery) {
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const size = Math.min(100, Math.max(5, Math.floor(query.size ?? 20)));
  const kind = query.kind ?? "all";
  const status = query.status ?? "all";
  const echo = { from: query.from ?? null, to: query.to ?? null, q: (query.q ?? "").trim(), kind, status, page, size };
  if (!(await settlementMailHistoryReady())) {
    return { ready: false, ...echo, total: 0, suppliers: 0, facets: [] as Array<{ mailKind: SettlementMailHistoryKind; status: SettlementMailHistoryStatus; count: number; amount: number }>, rows: [] as SettlementMailHistoryListRow[], imported: null as { at: string; count: number } | null };
  }
  await importLegacySettlementMailLogSafely();
  const db = getDb();
  const base = baseConditions(query);
  const filtered = [...base];
  if (kind !== "all") filtered.push(eq(settlementMailHistory.mailKind, kind));
  if (status !== "all") filtered.push(eq(settlementMailHistory.status, status));
  const where = filtered.length > 0 ? and(...filtered) : undefined;
  const [facetRows, countRows, supplierRows, rows, flagText] = await Promise.all([
    db.select({
      mailKind: settlementMailHistory.mailKind,
      status: settlementMailHistory.status,
      count: sql<number>`count(*)`,
      amount: sql<number>`coalesce(sum(${settlementMailHistory.amount}), 0)`
    }).from(settlementMailHistory).where(base.length > 0 ? and(...base) : undefined).groupBy(settlementMailHistory.mailKind, settlementMailHistory.status),
    db.select({ total: sql<number>`count(*)` }).from(settlementMailHistory).where(where),
    // 메일을 받은 공급사(보냄만) — 날짜 · 검색 조건 안에서
    db.select({ suppliers: sql<number>`count(distinct ${settlementMailHistory.supplierName})` }).from(settlementMailHistory).where(and(...base, eq(settlementMailHistory.status, "sent"))),
    db.select({
      id: settlementMailHistory.id,
      sentAt: settlementMailHistory.sentAt,
      sentDate: settlementMailHistory.sentDate,
      mailKind: settlementMailHistory.mailKind,
      supplierName: settlementMailHistory.supplierName,
      supplierId: settlementMailHistory.supplierId,
      toEmails: settlementMailHistory.toEmails,
      subject: settlementMailHistory.subject,
      amount: settlementMailHistory.amount,
      periods: settlementMailHistory.periods,
      attachments: settlementMailHistory.attachments,
      status: settlementMailHistory.status,
      error: settlementMailHistory.error,
      sendTrigger: settlementMailHistory.sendTrigger,
      sentBy: settlementMailHistory.sentBy,
      resend: settlementMailHistory.resend,
      legacy: settlementMailHistory.legacy,
      hasContent: sql<number>`case when ${settlementMailHistory.html} is null then 0 else 1 end`
    }).from(settlementMailHistory).where(where).orderBy(desc(settlementMailHistory.sentAt), desc(settlementMailHistory.id)).limit(size).offset((page - 1) * size),
    readStoreText(IMPORT_FLAG_KEY)
  ]);
  return {
    ready: true,
    ...echo,
    total: Number(countRows[0]?.total ?? 0),
    suppliers: Number(supplierRows[0]?.suppliers ?? 0),
    facets: facetRows.map((row) => ({
      mailKind: (row.mailKind === "fee" ? "fee" : "settlement") as SettlementMailHistoryKind,
      status: (row.status === "sent" ? "sent" : "failed") as SettlementMailHistoryStatus,
      count: Number(row.count ?? 0),
      amount: Number(row.amount ?? 0)
    })),
    rows: rows.map(toListRow),
    imported: parseJson<{ at: string; count: number } | null>(flagText, null)
  };
}

export type SettlementMailHistoryListRow = ReturnType<typeof toListRow>;

function toListRow(row: {
  id: string; sentAt: string; sentDate: string; mailKind: string; supplierName: string; supplierId: string | null; toEmails: string; subject: string;
  amount: number; periods: string; attachments: string; status: string; error: string | null; sendTrigger: string; sentBy: string | null;
  resend: number; legacy: number; hasContent?: number;
}) {
  const mailKind: SettlementMailHistoryKind = row.mailKind === "fee" ? "fee" : "settlement";
  const periods = parseJson<SettlementMailHistoryPeriod[]>(row.periods, []);
  return {
    id: row.id,
    sentAt: row.sentAt,
    sentDate: row.sentDate,
    mailKind,
    supplierName: row.supplierName,
    supplierId: row.supplierId,
    toEmails: parseJson<string[]>(row.toEmails, []),
    subject: row.subject,
    title: historyTitle(mailKind, periods),
    periodText: historyPeriodText(periods),
    amount: Number(row.amount ?? 0),
    status: (row.status === "sent" ? "sent" : "failed") as SettlementMailHistoryStatus,
    error: row.error,
    trigger: (row.sendTrigger === "admin" ? "admin" : "cron") as SettlementMailHistoryTrigger,
    sentBy: row.sentBy,
    resend: Boolean(row.resend),
    legacy: Boolean(row.legacy),
    attachments: parseJson<string[]>(row.attachments, []).length,
    hasContent: Boolean(row.hasContent)
  };
}

export async function getSettlementMailHistoryItem(id: string) {
  if (!(await settlementMailHistoryReady())) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "정산서 발송내역은 운영 배포가 끝난 뒤 볼 수 있어요.", 503);
  }
  const rows = await getDb().select().from(settlementMailHistory).where(eq(settlementMailHistory.id, id)).limit(1);
  const row = rows[0];
  if (!row) throw new DatabaseError("DATABASE_QUERY_FAILED", "발송내역을 찾지 못했어요. 목록을 새로 불러와 주세요.", 404);
  return {
    ...toListRow({ ...row, hasContent: row.html ? 1 : 0 }),
    fromAddress: row.fromAddress,
    transport: row.transport,
    periods: parseJson<SettlementMailHistoryPeriod[]>(row.periods, []),
    details: parseJson<Record<string, unknown>>(row.details, {}),
    attachmentNames: parseJson<string[]>(row.attachments, []),
    html: row.html,
    text: row.text
  };
}
