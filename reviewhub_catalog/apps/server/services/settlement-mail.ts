// 정산일 아침 8시 공급사 자동 메일(2026-11-30 관리자 요청 "정산날이 되면 아침 8시에 공급사한테 등록되어 있는 메일로, 오늘 정산 이렇게
// 예정이다 하고 자동 메일 이제부터 보내줘. cs.doogo@gmail.com 이메일로 자동으로 두고푸드 공급사한테 나가게").
// - 언제: Vercel Cron(vercel.json "0 23 * * *" = 한국 오전 8시, 무료 요금제는 그 시각부터 1시간 안) → GET /api/settlement-mail/cron(CRON_SECRET)
// - 누구에게: 관리자 공급사 정산 '오늘 지급할 것'(listDuePayouts)에서 지급일이 오늘인 주 정산(월요일 · 지난주 판매분)·월 정산(1~3일 · 지난달
//   판매분) 공급사. 매일 정산은 그날 판매분이 낮 동안 정해져(아침 8시에는 금액을 모름) 아침 메일에서 뺍니다. 받는 주소 = 공급사 관리의 이메일
//   (쉼표·세미콜론으로 여러 개면 3개까지). 한 공급사에 같은 날 지급할 기간이 여럿이면 한 통에 모읍니다.
// - 무엇을: 판매 기간 · 정산 방식 · 물품 대금 + 배송비 = 정산 금액 · 지난 정산 차액 · 입금 예정 금액 · 입금 예정일 · 입금 계좌(끝 4자리) ·
//   공급사 센터 바로가기. 공급사에게 보이는 글이라 "발주오라"를 쓰지 않습니다.
// - 보내는 곳: partner-mail.ts와 같은 설정(운영 = Gmail SMTP_USER cs.doogo@gmail.com), 답장 = cs.doogo@gmail.com.
// - 한 번만: 같은 공급사 · 같은 정산 기간은 한 번만(기록 baljuora_sync_store settlement_mail_log). 실패하면 그 기간 안(월 정산 1~3일)
//   다음 실행 때 3번까지 다시. 동시에 두 번 돌지 않게 잠금(settlement_mail_lock, 조건부 저장).
// - 관리자: 공급사 정산 화면 '정산일 자동 메일'(켜기·끄기 · 오늘 보낼 곳 · 미리보기 · 지금 보내기). 서버 기록에는 수만 남깁니다(이름·주소 없음).
import { eq, inArray } from "drizzle-orm";
import {
  SUPPLIER_CYCLE_LABELS,
  formatPayoutLabel,
  formatPeriodLabel,
  monthRange,
  seoulDateKey,
  settlementRecordKey,
  weekdayOf,
  type SupplierSettlementType
} from "@repo/shared/supplier-portal";
import { maskAccountNumber } from "@repo/shared/supplier-profile";
import { DatabaseError, executeSql, getDb } from "../_core/db";
import { baljuoraSyncStore, suppliers } from "../db/schema";
import { listDuePayouts, type DuePayoutItem } from "./baljuora-sales";
import { DEFAULT_PARTNER_NOTIFY_TO, mailSenderAddress, mailTransport, sendServiceMail, type MailResult, type MailTransport, type ServiceMailMessage } from "./partner-mail";

export const SETTLEMENT_MAIL_HOUR = 8;
const SETTINGS_KEY = "settlement_mail_settings";
const LOG_KEY = "settlement_mail_log";
const LOCK_KEY = "settlement_mail_lock";
const SITE_URL = "https://doogofood.site";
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
};

type MailLog = { entries: Record<string, SentEntry>; runs: SettlementMailRun[] };
type StoredSettings = { enabled?: boolean; updatedAt?: string | null; updatedBy?: string | null };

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

export async function getSettlementMailSettings() {
  const stored = await readStore<StoredSettings>(SETTINGS_KEY, {});
  // 관리자 요청("이제부터 보내줘")으로 기본은 켜짐 — 끄면 그 기록이 남음
  return { enabled: stored.enabled !== false, updatedAt: stored.updatedAt ?? null, updatedBy: stored.updatedBy ?? null };
}

export async function saveSettlementMailSettings(enabled: boolean, by: string | null) {
  const value = { enabled, updatedAt: nowIso(), updatedBy: by ? by.slice(0, 120) : null };
  await writeStore(SETTINGS_KEY, value);
  console.info(`[settlement-mail] auto mail ${enabled ? "on" : "off"}`);
  return value;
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

// ── 메일 내용 ──────────────────────────────────────────────────────────────
export type SettlementMailItem = Pick<DuePayoutItem, "kind" | "period" | "start" | "end" | "payoutFrom" | "payoutTo" | "type" | "commissionRate" | "goodsAmount" | "shippingFee" | "payoutAmount" | "carry" | "suggested">;
export type SettlementMailInput = {
  supplierName: string;
  today: string;
  items: SettlementMailItem[];
  account: { bankName: string; accountNumber: string; accountHolder: string } | null;
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;

/** "11월 30일(월)" */
function dayLabel(key: string) {
  const [, month, day] = key.split("-").map(Number);
  return `${month}월 ${day}일(${WEEKDAYS[weekdayOf(key)]})`;
}

/** 제목·요약에 쓰는 판매 기간 이름: "11월 판매분" · "11.23 ~ 11.29 판매분" */
export function settlementPeriodName(item: Pick<SettlementMailItem, "kind" | "start" | "end">) {
  if (item.kind === "monthly") return `${Number(item.start.slice(5, 7))}월 판매분`;
  return `${formatPeriodLabel(item)} 판매분`;
}

/** 본문 판매 기간: "11월 23일(월) ~ 11월 29일(일)" · "11월 1일 ~ 11월 30일" */
function periodRange(item: Pick<SettlementMailItem, "kind" | "start" | "end">) {
  if (item.kind === "monthly") {
    const month = Number(item.start.slice(5, 7));
    const last = Number(monthRange(item.start.slice(0, 7)).end.slice(8, 10));
    return `${month}월 1일 ~ ${month}월 ${last}일`;
  }
  if (item.start === item.end) return dayLabel(item.start);
  return `${dayLabel(item.start)} ~ ${dayLabel(item.end)}`;
}

/** 입금 예정일: "11월 30일(월) · 오늘" · "12월 1~3일 사이" */
function payoutLabel(item: Pick<SettlementMailItem, "payoutFrom" | "payoutTo">, today: string) {
  if (item.payoutFrom === item.payoutTo) return `${dayLabel(item.payoutFrom)}${item.payoutFrom === today ? " · 오늘" : ""}`;
  return `${formatPayoutLabel({ payoutStart: item.payoutFrom, payoutEnd: item.payoutTo })} 사이`;
}

function typeLabel(type: SupplierSettlementType, rate: number) {
  return type === "wholesale" ? "일반 도매(매입) · 공급가 × 판매 수량 + 배송비" : `판매수수료 ${rate}% · 판매 금액 100% + 배송비`;
}

function carryRow(carry: number): [string, string, string | null] | null {
  if (!carry) return null;
  // carry > 0 = 지난번에 계산보다 더 보냄 → 이번에 빼고, carry < 0 = 덜 보냄 → 이번에 더해서
  return carry > 0
    ? ["지난 정산 차액", `−${won(carry)}`, `지난번 입금이 정산 금액보다 ${won(carry)} 많아 이번에 빼고 보내 드려요.`]
    : ["지난 정산 차액", `+${won(-carry)}`, `지난번 입금이 정산 금액보다 ${won(-carry)} 적어 이번에 더해 보내 드려요.`];
}

export function buildSettlementMail(input: SettlementMailInput) {
  const items = [...input.items].sort((first, second) => first.start.localeCompare(second.start));
  const total = items.reduce((sum, item) => sum + item.suggested, 0);
  const first = items[0];
  const payoutShort = first ? (first.payoutFrom === first.payoutTo ? dayLabel(first.payoutFrom) : formatPayoutLabel({ payoutStart: first.payoutFrom, payoutEnd: first.payoutTo })) : dayLabel(input.today);
  const subject = items.length === 1 && first
    ? `[두고푸드] ${settlementPeriodName(first)} 정산 ${won(total)} 입금 예정 · ${payoutShort}`
    : `[두고푸드] 정산 ${items.length}건 ${won(total)} 입금 예정 · ${payoutShort}`;
  const hasCommission = items.some((item) => item.type === "commission");
  const commissionRate = items.find((item) => item.type === "commission")?.commissionRate ?? 10;
  const account = input.account
    ? `${input.account.bankName} ${maskAccountNumber(input.account.accountNumber)} (예금주 ${input.account.accountHolder})`
    : null;
  const notes = [
    hasCommission ? `판매 수수료 ${commissionRate}%는 한 달 판매 대금(배송비 제외)으로 계산해 다음 달 1~3일에 따로 청구해요.` : null,
    "반품·환불된 금액은 정산 금액에서 빠져 있어요."
  ].filter((note): note is string => Boolean(note));
  const greeting = `${input.supplierName} 담당자님, 안녕하세요. 두고푸드입니다.`;
  const lead = `${dayLabel(input.today)} 기준으로 아래 정산 금액을 입금해 드릴 예정이에요.`;

  // 글자 본문
  const text = [
    greeting,
    lead,
    "",
    ...items.flatMap((item, index) => {
      const carry = carryRow(item.carry);
      return [
        items.length > 1 ? `[${index + 1}] ${settlementPeriodName(item)}` : `[${settlementPeriodName(item)}]`,
        `판매 기간: ${periodRange(item)} · ${SUPPLIER_CYCLE_LABELS[item.kind]}`,
        `정산 방식: ${typeLabel(item.type, item.commissionRate)}`,
        `${item.type === "wholesale" ? "공급 금액" : "판매 대금"}: ${won(item.goodsAmount)}`,
        `배송비: ${won(item.shippingFee)}`,
        `정산 금액: ${won(item.payoutAmount)}`,
        ...(carry ? [`${carry[0]}: ${carry[1]} (${carry[2]})`] : []),
        `입금 예정 금액: ${won(item.suggested)}`,
        `입금 예정일: ${payoutLabel(item, input.today)}`,
        ""
      ];
    }),
    ...(items.length > 1 ? [`입금 예정 합계: ${won(total)}`, ""] : []),
    account ? `입금 계좌: ${account}` : "입금 계좌가 아직 등록되지 않았어요. 공급사 센터 > 내 정보에서 정산 계좌를 등록해 주세요.",
    ...notes,
    "",
    `공급사 센터에서 자세히 보기: ${SUPPLIER_SETTLEMENT_URL}`,
    "",
    "이 메일은 정산일 아침 8시에 자동으로 보내 드리는 안내예요. 실제 입금은 두고푸드가 확인한 뒤 진행돼요.",
    "금액이 다르거나 궁금한 점이 있으면 이 메일에 답장해 주세요.",
    "(주) 두고홀딩스 · DOOGO FOOD · doogofood.site"
  ].join("\n");

  // HTML 본문(휴대폰 메일 앱 폭에서도 잘리지 않게: 표는 비율, 긴 값은 줄바꿈)
  const row = (label: string, value: string, options: { strong?: boolean; note?: string | null } = {}) => `<tr>
<td style="width:38%;padding:10px 12px;border-top:1px solid #edf0ea;color:#6a6c6a;font-size:13.5px;font-weight:700;vertical-align:top;word-break:keep-all">${escapeHtml(label)}</td>
<td style="padding:10px 12px;border-top:1px solid #edf0ea;color:#0e0f0c;font-size:${options.strong ? "16px" : "14px"};${options.strong ? "font-weight:800;" : ""}vertical-align:top;word-break:keep-all;overflow-wrap:anywhere">${escapeHtml(value)}${options.note ? `<div style="margin-top:3px;color:#6a6c6a;font-size:12.5px;font-weight:400;line-height:1.5">${escapeHtml(options.note)}</div>` : ""}</td>
</tr>`;
  const block = (item: SettlementMailItem, index: number) => {
    const carry = carryRow(item.carry);
    return `<tr><td style="padding:${index === 0 ? "18px" : "10px"} 24px 0">
<div style="margin:0 0 6px;font-size:13px;font-weight:800;color:#163300;word-break:keep-all">${escapeHtml(settlementPeriodName(item))} · ${escapeHtml(SUPPLIER_CYCLE_LABELS[item.kind])}</div>
<table role="presentation" width="100%" style="border-collapse:collapse;border:1px solid #e4e8e1;border-radius:14px;line-height:1.5">
${row("판매 기간", periodRange(item))}
${row("정산 방식", typeLabel(item.type, item.commissionRate))}
${row(item.type === "wholesale" ? "공급 금액" : "판매 대금", won(item.goodsAmount))}
${row("배송비", won(item.shippingFee))}
${row("정산 금액", won(item.payoutAmount))}
${carry ? row(carry[0], carry[1], { note: carry[2] }) : ""}
${row("입금 예정 금액", won(item.suggested), { strong: true })}
${row("입금 예정일", payoutLabel(item, input.today))}
</table></td></tr>`;
  };
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:24px 12px;background:#f2f4f1;font-family:Pretendard,'Apple SD Gothic Neo','Noto Sans KR',sans-serif;color:#0e0f0c">
<table role="presentation" width="100%" style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e4e8e1;border-radius:20px">
<tr><td style="padding:26px 24px 4px"><div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#163300;color:#9fe870;font-size:12px;font-weight:700">정산 예정 안내</div>
<p style="margin:14px 0 4px;color:#454745;font-size:14px;line-height:1.6;word-break:keep-all">${escapeHtml(greeting)}</p>
<h1 style="margin:0 0 6px;font-size:22px;line-height:1.4;word-break:keep-all;overflow-wrap:anywhere">${escapeHtml(won(total))} 입금 예정이에요</h1>
<p style="margin:0;color:#6a6c6a;font-size:13.5px;line-height:1.6;word-break:keep-all">${escapeHtml(lead)}</p></td></tr>
${items.map(block).join("\n")}
${items.length > 1 ? `<tr><td style="padding:12px 24px 0"><div style="padding:12px 14px;border-radius:14px;background:#e2f6d5;color:#163300;font-size:15px;font-weight:800;word-break:keep-all">입금 예정 합계 ${escapeHtml(won(total))}</div></td></tr>` : ""}
<tr><td style="padding:14px 24px 0"><div style="padding:12px 14px;border-radius:14px;background:${account ? "#f7faf6" : "#fff4e5"};color:${account ? "#2f312f" : "#8a4b00"};font-size:13.5px;line-height:1.6;word-break:keep-all;overflow-wrap:anywhere"><b>입금 계좌</b> ${escapeHtml(account ?? "아직 등록되지 않았어요. 공급사 센터 > 내 정보에서 정산 계좌를 등록해 주세요.")}</div></td></tr>
<tr><td style="padding:12px 24px 0"><ul style="margin:0;padding:0 0 0 18px;color:#454745;font-size:13px;line-height:1.7;word-break:keep-all">${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul></td></tr>
<tr><td style="padding:18px 24px 6px"><a href="${SUPPLIER_SETTLEMENT_URL}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#9fe870;color:#163300;font-size:14px;font-weight:800;line-height:1.4;text-decoration:none;word-break:keep-all">공급사 센터에서 자세히 보기</a></td></tr>
<tr><td style="padding:10px 24px 26px;font-size:12.5px;color:#868685;line-height:1.7;word-break:keep-all">이 메일은 정산일 아침 8시에 자동으로 보내 드리는 안내예요. 실제 입금은 두고푸드가 확인한 뒤 진행돼요.<br>금액이 다르거나 궁금한 점이 있으면 <b>이 메일에 답장</b>해 주세요.<br>(주) 두고홀딩스 · DOOGO FOOD · <a href="${SITE_URL}" style="color:#054d28">doogofood.site</a></td></tr>
</table></body></html>`;
  return { subject, html, text };
}

/** 오늘 보낼 곳이 없을 때 관리자 화면 미리보기에 쓰는 예시 */
export function sampleSettlementMail(today = seoulDateKey()) {
  const monday = (() => {
    const offset = (weekdayOf(today) + 6) % 7;
    return new Date(Date.parse(`${today}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
  })();
  const start = new Date(Date.parse(`${monday}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  const end = new Date(Date.parse(`${monday}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return buildSettlementMail({
    supplierName: "예시 공급사(봄날농원)",
    today: monday,
    items: [{ kind: "weekly", period: start, start, end, payoutFrom: monday, payoutTo: monday, type: "commission", commissionRate: 10, goodsAmount: 1_250_000, shippingFee: 84_000, payoutAmount: 1_334_000, carry: 0, suggested: 1_334_000 }],
    account: { bankName: "농협은행", accountNumber: "351-0000-1234-56", accountHolder: "봄날농원" }
  });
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
    const log = await readLog();
    const plan = await planSettlementMail(today, log);
    run.targets = plan.targets.length;
    run.noEmail = plan.targets.filter((target) => target.emails.length === 0).length;
    const wanted = input.suppliers ? new Set(input.suppliers) : null;
    const queue = plan.targets.filter((target) => {
      if (wanted && !wanted.has(target.supplierName)) return false;
      if (target.emails.length === 0) return false;
      if (target.status === "sent") return Boolean(input.resend && wanted);
      if (target.status === "failed" && input.trigger === "cron" && target.tries >= MAX_AUTO_TRIES) return false;
      return true;
    });
    if (queue.length > 0 && transport === "none" && !input.sender) {
      run.leftover = queue.length;
      run.note = "메일 발송 설정(SMTP_USER·SMTP_PASS)이 없어 보내지 못했어요";
    } else if (queue.length > 0) {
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
      const worker = async () => {
        while (next < queue.length && Date.now() - started < budget) {
          const target = queue[next];
          next += 1;
          const items = input.resend ? target.items : target.items.filter((item) => log.entries[settlementMailKey(item)]?.status !== "sent");
          if (items.length === 0) continue;
          const mail = buildSettlementMail({ supplierName: target.supplierName, today, items, account: target.items.find((item) => item.account)?.account ?? null });
          let result: MailResult = "failed";
          try {
            result = await send({ to: target.emails, subject: mail.subject, html: mail.html, text: mail.text, replyTo: DEFAULT_PARTNER_NOTIFY_TO });
          } catch {
            result = "failed";
          }
          const at = nowIso();
          for (const item of items) {
            const key = settlementMailKey(item);
            const before = log.entries[key];
            log.entries[key] = {
              supplierName: target.supplierName,
              date: today,
              status: result === "sent" ? "sent" : "failed",
              at,
              to: target.emails,
              amount: item.suggested,
              tries: (before?.status === "failed" ? before.tries : 0) + 1,
              trigger: input.trigger,
              error: result === "sent" ? null : result === "skipped" ? "메일 발송 설정이 없어요" : "메일 서버가 받지 않았어요(주소·발송 설정 확인)"
            };
          }
          if (result === "sent") run.sent += 1;
          else run.failed += 1;
          await save();
        }
      };
      await Promise.all(Array.from({ length: Math.min(SEND_CONCURRENCY, queue.length) }, () => worker()));
      run.leftover = Math.max(0, queue.length - next);
      if (run.leftover > 0) run.note = `시간이 모자라 ${run.leftover}곳은 아직 보내지 못했어요. 공급사 정산 화면 '정산일 자동 메일'에서 보내 주세요.`;
      await saving;
    }
    log.runs.unshift(run);
    pruneLog(log, today);
    await writeStore(LOG_KEY, log);
    console.info(`[settlement-mail] run ${JSON.stringify({ date: today, trigger: input.trigger, targets: run.targets, sent: run.sent, failed: run.failed, noEmail: run.noEmail, leftover: run.leftover, dailySkipped: plan.dailySkipped, transport })}`);
    return { ...run, busy: false };
  } finally {
    await releaseLock(lock).catch(() => undefined);
  }
}

// ── 관리자 화면 ─────────────────────────────────────────────────────────────
export async function getSettlementMailStatus(today = seoulDateKey()) {
  const log = await readLog();
  const [settings, plan] = await Promise.all([getSettlementMailSettings(), planSettlementMail(today, log)]);
  return {
    today,
    hour: SETTLEMENT_MAIL_HOUR,
    enabled: settings.enabled,
    updatedAt: settings.updatedAt,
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

export async function previewSettlementMail(supplierName: string | null, today = seoulDateKey()) {
  if (!supplierName) return { sample: true, to: [] as string[], ...sampleSettlementMail(today) };
  const plan = await planSettlementMail(today);
  const target = plan.targets.find((item) => item.supplierName === supplierName);
  if (!target) throw new DatabaseError("DATABASE_QUERY_FAILED", "오늘 정산 메일을 보낼 공급사가 아니에요.", 404);
  const mail = buildSettlementMail({ supplierName: target.supplierName, today, items: target.items, account: target.items.find((item) => item.account)?.account ?? null });
  return { sample: false, to: target.emails, ...mail };
}
