// 공급사 정산서 발급 기록(2026-12-07 관리자 요청 — '정산서 수정' 창에서 판매 날짜를 직접 정해 정산서를 최종 발급 → 메일 → 판매 수수료 세금계산서).
// baljuora_sync_store "supplier_statement:<정산 기록 열쇠>|<공급사 이름>" = 발급한 판매 기간·지급일·발급 때 금액·메일·판매 수수료 세금계산서(마이그레이션 없음).
// 날짜 주인 규칙(정산서가 덮은 날 → 그 기록, 정산서가 빠뜨린 날 → 다음 기록)은 공용 `@repo/shared/supplier-statement`의 statementOwnership.
// 정산서가 없는 공급사는 모든 계산이 예전 그대로(정해진 기간)입니다.
import { eq, like } from "drizzle-orm";
import { weekStartOfValue, type SupplierSettlementCycle } from "@repo/shared/supplier-portal";
import { statementOwnership, type StatementOwnership, type StatementSpan } from "@repo/shared/supplier-statement";
import { getDb } from "../_core/db";
import { baljuoraSyncStore } from "../db/schema";

export const SUPPLIER_STATEMENT_KEY_PREFIX = "supplier_statement:";

/** 발급 때(또는 다시 발급 때) 금액 — 그 뒤 판매 줄이 바뀌면 화면이 '발급 뒤 금액이 바뀜'으로 알려 줌 */
export type StatementSnapshot = {
  goods: number;
  shipping: number;
  payout: number;
  commission: number;
  baljuora: number | null;
  doogo: number;
  autoAdjust: number;
  manual: number;
  /** 정산서에 들어간 날 수 · 기간 밖에서 넘어온 날(앞 정산서가 빠뜨린 날) */
  days: number;
  extraDays: string[];
};

/** 공급사에게 보낸 정산서 메일 */
export type StatementMail = { sentAt: string; to: string[]; by: string | null; payout: number; historyId: string | null; version: number };

/** 판매 수수료 세금계산서(두고푸드 → 공급사) — 정산서마다 발행(2026-12-07) */
export type StatementFee = {
  recordId: string;
  batchId: string;
  /** 발행 길: barobill(2026-12-10부터 · 예전 클로브 요청 기록도 바로빌로 냄) · hometax(홈택스 엑셀) */
  channel: "barobill" | "hometax";
  writeDate: string;
  commission: number;
  supply: number;
  tax: number;
  /** 이 세금계산서로 청구한 판매 날짜(월 판매 수수료에서 빼는 날) · 이미 월 청구한 달이라 뺀 날 */
  days: string[];
  excludedDays: string[];
  at: string;
  by: string | null;
};

export type StatementHistoryItem = { at: string; by: string | null; action: "issue" | "reissue" | "mail" | "fee" | "fee-cancel"; from: string; to: string; payout: number; note?: string | null };

export type SupplierStatement = {
  from: string;
  to: string;
  payoutFrom: string;
  payoutTo: string;
  issuedAt: string;
  issuedBy: string | null;
  version: number;
  note: string;
  snapshot: StatementSnapshot;
  mail: StatementMail | null;
  fee: StatementFee | null;
  history: StatementHistoryItem[];
};

export type SupplierStatementRow = SupplierStatement & { recordKey: string; supplierName: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function storeKey(recordKey: string, supplierName: string) {
  return `${SUPPLIER_STATEMENT_KEY_PREFIX}${recordKey}|${supplierName.trim()}`;
}

function splitKey(key: string) {
  const body = key.slice(SUPPLIER_STATEMENT_KEY_PREFIX.length);
  const cut = body.indexOf("|");
  if (cut <= 0) return null;
  return { recordKey: body.slice(0, cut), supplierName: body.slice(cut + 1) };
}

function int(value: unknown, fallback = 0) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.round(number) : fallback;
}

function str(value: unknown, max = 200) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function dates(value: unknown, max = 400) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && DATE_RE.test(item)).slice(0, max) : [];
}

function parseStatement(value: string | null | undefined): SupplierStatement | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<SupplierStatement>;
    if (!parsed || typeof parsed.from !== "string" || typeof parsed.to !== "string" || !DATE_RE.test(parsed.from) || !DATE_RE.test(parsed.to) || parsed.from > parsed.to) return null;
    const snapshot = (parsed.snapshot ?? {}) as Partial<StatementSnapshot>;
    const mail = parsed.mail && typeof parsed.mail === "object" ? parsed.mail as Partial<StatementMail> : null;
    const fee = parsed.fee && typeof parsed.fee === "object" ? parsed.fee as Partial<StatementFee> : null;
    return {
      from: parsed.from,
      to: parsed.to,
      payoutFrom: DATE_RE.test(str(parsed.payoutFrom, 10)) ? str(parsed.payoutFrom, 10) : parsed.to,
      payoutTo: DATE_RE.test(str(parsed.payoutTo, 10)) ? str(parsed.payoutTo, 10) : (DATE_RE.test(str(parsed.payoutFrom, 10)) ? str(parsed.payoutFrom, 10) : parsed.to),
      issuedAt: str(parsed.issuedAt, 40),
      issuedBy: parsed.issuedBy ? str(parsed.issuedBy, 120) : null,
      version: Math.max(1, int(parsed.version, 1)),
      note: str(parsed.note, 300),
      snapshot: {
        goods: int(snapshot.goods),
        shipping: int(snapshot.shipping),
        payout: int(snapshot.payout),
        commission: int(snapshot.commission),
        baljuora: snapshot.baljuora === null || snapshot.baljuora === undefined ? null : int(snapshot.baljuora),
        doogo: int(snapshot.doogo),
        autoAdjust: int(snapshot.autoAdjust),
        manual: int(snapshot.manual),
        days: int(snapshot.days),
        extraDays: dates(snapshot.extraDays, 120)
      },
      mail: mail && typeof mail.sentAt === "string"
        ? { sentAt: mail.sentAt, to: Array.isArray(mail.to) ? mail.to.filter((item): item is string => typeof item === "string").slice(0, 10) : [], by: mail.by ? str(mail.by, 120) : null, payout: int(mail.payout), historyId: mail.historyId ? str(mail.historyId, 80) : null, version: Math.max(1, int(mail.version, 1)) }
        : null,
      fee: fee && typeof fee.recordId === "string" && fee.recordId
        ? {
          recordId: fee.recordId,
          batchId: str(fee.batchId, 80),
          channel: fee.channel === "hometax" ? "hometax" : "barobill",
          writeDate: DATE_RE.test(str(fee.writeDate, 10)) ? str(fee.writeDate, 10) : parsed.to,
          commission: int(fee.commission),
          supply: int(fee.supply),
          tax: int(fee.tax),
          days: dates(fee.days),
          excludedDays: dates(fee.excludedDays),
          at: str(fee.at, 40),
          by: fee.by ? str(fee.by, 120) : null
        }
        : null,
      history: Array.isArray(parsed.history) ? parsed.history.slice(-30) : []
    };
  } catch {
    return null;
  }
}

/** 모든 발급한 정산서(기록 열쇠를 주면 그것만) */
export async function readStatements(recordKeys?: string[]): Promise<SupplierStatementRow[]> {
  const wanted = recordKeys ? [...new Set(recordKeys.filter(Boolean))] : null;
  if (wanted && wanted.length === 0) return [];
  const rows = await getDb().select({ key: baljuoraSyncStore.key, value: baljuoraSyncStore.value }).from(baljuoraSyncStore)
    .where(like(baljuoraSyncStore.key, `${SUPPLIER_STATEMENT_KEY_PREFIX}%`));
  const result: SupplierStatementRow[] = [];
  for (const row of rows) {
    const parts = splitKey(row.key);
    const statement = parseStatement(row.value);
    if (!parts || !statement || (wanted && !wanted.includes(parts.recordKey))) continue;
    result.push({ ...statement, ...parts });
  }
  return result;
}

export async function readStatement(recordKey: string, supplierName: string): Promise<SupplierStatement | null> {
  const rows = await getDb().select({ value: baljuoraSyncStore.value }).from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, storeKey(recordKey, supplierName))).limit(1);
  return parseStatement(rows[0]?.value);
}

/** 정산서 저장(null이면 지움 = 발급 취소) */
export async function writeStatement(recordKey: string, supplierName: string, statement: SupplierStatement | null) {
  const key = storeKey(recordKey, supplierName);
  const db = getDb();
  if (!statement) {
    await db.delete(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, key));
    return;
  }
  const value = JSON.stringify({ ...statement, history: statement.history.slice(-30) });
  const updatedAt = new Date().toISOString();
  await db.insert(baljuoraSyncStore).values({ key, value, updatedAt }).onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
}

export type StatementIndex = {
  rows: SupplierStatementRow[];
  /** 공급사 이름(앞뒤 공백 뺀 그대로) → 그 공급사의 정산서 */
  bySupplier: Map<string, SupplierStatementRow[]>;
  /** 공급사의 날짜 주인 규칙(정산서가 없으면 null — 예전 그대로 계산) */
  ownership(supplierName: string, settings: { cycle: SupplierSettlementCycle; weekStart?: string | null }): StatementOwnership | null;
  statement(recordKey: string, supplierName: string): SupplierStatementRow | null;
};

export function statementIndexOf(rows: SupplierStatementRow[]): StatementIndex {
  const bySupplier = new Map<string, SupplierStatementRow[]>();
  for (const row of rows) {
    const name = row.supplierName.trim();
    bySupplier.set(name, [...(bySupplier.get(name) ?? []), row]);
  }
  const cache = new Map<string, StatementOwnership>();
  return {
    rows,
    bySupplier,
    ownership(supplierName, settings) {
      const name = supplierName.trim();
      const list = bySupplier.get(name);
      if (!list || list.length === 0) return null;
      const weekStart = weekStartOfValue(settings.weekStart);
      const cacheKey = `${name}|${settings.cycle}|${weekStart}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;
      const spans: StatementSpan[] = list.map((row) => ({ recordKey: row.recordKey, from: row.from, to: row.to }));
      const ownership = statementOwnership(spans, settings.cycle, weekStart);
      cache.set(cacheKey, ownership);
      return ownership;
    },
    statement(recordKey, supplierName) {
      return bySupplier.get(supplierName.trim())?.find((row) => row.recordKey === recordKey) ?? null;
    }
  };
}

/** 정산서 모음(못 읽으면 빈 모음 — 정산은 정해진 기간 그대로, 서버 기록만) */
export async function loadStatementIndex(): Promise<StatementIndex> {
  try {
    return statementIndexOf(await readStatements());
  } catch (error) {
    console.warn("[supplier-statement] 정산서 발급 기록을 읽지 못했어요", error instanceof Error ? error.message : String(error));
    return statementIndexOf([]);
  }
}
