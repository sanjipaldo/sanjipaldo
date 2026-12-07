// 공급사 정산서 발급(2026-12-07 관리자 요청 — '정산서 수정' 창에서 판매 날짜를 직접 정하고, 그 기간으로 정산서를 최종 발급 →
// 공급사에게 메일 → 판매 수수료 세금계산서 발행).
//
// 날짜 주인 규칙(관리자 결정 "다음 정산서가 이어서"): 공급사마다 판매 날짜 하나는 정산 기록 하나에만 들어갑니다.
//  ① 발급한 정산서가 덮은 날 → 그 정산서의 정산 기록
//  ② 정해진 기간(주·월·일)에 있는데 그 기간의 정산서가 빠뜨린 날 → 바로 다음 정산 기록(예: 11.30~12.6을 12.1~12.7로 발급하면
//     11.30은 다음 정산, 12.7은 이번 정산서 — 같은 날이 두 번 들어가거나 빠지지 않음)
//  ③ 그 밖의 날 → 정해진 기간 그대로(정산서가 없는 공급사·기록은 예전과 같음)
import {
  addDays,
  isDateKey,
  nextMonthKey,
  settlementPeriodFor,
  settlementRecordKey,
  weekStartOfPeriod,
  type SettlementPeriod,
  type SupplierSettlementCycle,
  type SupplierWeekStart
} from "./supplier-portal";

/** 발급한 정산서 하나(정산 기록 열쇠 + 판매 기간) */
export type StatementSpan = { recordKey: string; from: string; to: string };

/** 정산서 기간은 길어도 92일 */
export const STATEMENT_MAX_DAYS = 92;

export type RecordPeriod = SettlementPeriod & { kind: "weekly" | "daily" | "monthly"; period: string };

/** 정산 기록 열쇠 → 정해진 기간(주 "w:첫날" · 매일 "d:판매일" · 월 "YYYY-MM"). 판매 수수료·세금계산서 열쇠는 null */
export function periodOfRecordKey(key: string): RecordPeriod | null {
  if (/^w:\d{4}-\d{2}-\d{2}$/.test(key)) {
    const period = key.slice(2);
    if (!isDateKey(period)) return null;
    return { ...settlementPeriodFor(period, "weekly", weekStartOfPeriod(period)), kind: "weekly", period };
  }
  if (/^d:\d{4}-\d{2}-\d{2}$/.test(key)) {
    const period = key.slice(2);
    if (!isDateKey(period)) return null;
    return { ...settlementPeriodFor(period, "daily"), kind: "daily", period };
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) return { ...settlementPeriodFor(`${key}-01`, "monthly"), kind: "monthly", period: key };
  return null;
}

/** 정해진 순서에서 바로 다음 정산 기록 열쇠(같은 요일 주 · 다음 날 · 다음 달) */
export function nextRecordKeyOf(key: string): string | null {
  const period = periodOfRecordKey(key);
  if (!period) return null;
  if (period.kind === "weekly") return `w:${addDays(period.start, 7)}`;
  if (period.kind === "daily") return `d:${addDays(period.start, 1)}`;
  return nextMonthKey(period.period);
}

/** 정해진 순서에서 바로 앞 정산 기록 열쇠 */
export function previousRecordKeyOf(key: string): string | null {
  const period = periodOfRecordKey(key);
  if (!period) return null;
  if (period.kind === "weekly") return `w:${addDays(period.start, -7)}`;
  if (period.kind === "daily") return `d:${addDays(period.start, -1)}`;
  return nextMonthKey(period.period, -1);
}

/** 판매일 → 그 공급사(지급 주기·주 시작 요일)의 정해진 정산 기록 열쇠 */
export function regularRecordKeyFor(date: string, cycle: SupplierSettlementCycle, weekStart: SupplierWeekStart = "mon") {
  const period = settlementPeriodFor(date, cycle, weekStart);
  return settlementRecordKey(cycle, cycle === "monthly" ? period.start.slice(0, 7) : period.start);
}

/** from~to 날짜 목록(포함, 최대 400일 — 잘못된 값이면 빈 목록) */
export function daysBetween(from: string, to: string, max = 400): string[] {
  if (!isDateKey(from) || !isDateKey(to) || from > to) return [];
  const days: string[] = [];
  for (let day = from; day <= to && days.length < max; day = addDays(day, 1)) days.push(day);
  return days;
}

export function dayCount(from: string, to: string) {
  if (!isDateKey(from) || !isDateKey(to) || from > to) return 0;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export type StatementOwnership = {
  /** 그 날짜가 들어가는 정산 기록 열쇠 */
  ownerOf(date: string): string;
  /** 그 정산 기록에 들어가는 날짜(오름차순) — 정해진 기간·그 기록의 정산서·바로 앞 기간에서 넘어온 날 */
  ownedDays(recordKey: string): string[];
  /** 그 정산 기록의 정산서(없으면 null) */
  statementOf(recordKey: string): StatementSpan | null;
  /** 날짜 주인 규칙 때문에 정해진 기간과 다른 기록인지(정산서가 있거나, 날짜를 주거나 받음) */
  changed(recordKey: string): boolean;
  /** 이 공급사의 정산서(시작일 순) */
  spans: StatementSpan[];
};

/**
 * 공급사 한 곳의 날짜 주인 규칙. spans = 이 공급사의 발급한 정산서(서로 겹치지 않음), cycle·weekStart = 지금 정산 방식.
 * 정산서가 없으면 모든 기록이 정해진 기간 그대로(changed = false).
 */
export function statementOwnership(spans: StatementSpan[], cycle: SupplierSettlementCycle, weekStart: SupplierWeekStart = "mon"): StatementOwnership {
  const sorted = spans.filter((span) => isDateKey(span.from) && isDateKey(span.to) && span.from <= span.to).sort((first, second) => first.from.localeCompare(second.from));
  const byRecord = new Map(sorted.map((span) => [span.recordKey, span]));
  const coveredBy = (date: string) => {
    for (const span of sorted) {
      if (span.from > date) break;
      if (date <= span.to) return span;
    }
    return null;
  };
  const ownerOf = (date: string) => {
    const covered = coveredBy(date);
    if (covered) return covered.recordKey;
    const regular = regularRecordKeyFor(date, cycle, weekStart);
    if (!byRecord.has(regular)) return regular;
    // 정해진 기간의 정산서가 빠뜨린 날 → 바로 다음 정산 기록
    return nextRecordKeyOf(regular) ?? regular;
  };
  const regularDays = (recordKey: string) => {
    const period = periodOfRecordKey(recordKey);
    return period ? daysBetween(period.start, period.end) : [];
  };
  // 지금 정산 방식의 순서에 있는 기록인지(주 정산 시작 요일을 바꾸기 전 기록은 정산서가 없으면 예전 기간 그대로)
  const inSequence = (recordKey: string) => {
    const period = periodOfRecordKey(recordKey);
    if (!period || period.kind !== cycle) return false;
    return regularRecordKeyFor(period.start, cycle, weekStart) === recordKey;
  };
  const ownedDays = (recordKey: string) => {
    if (sorted.length === 0) return regularDays(recordKey);
    const statement = byRecord.get(recordKey);
    if (!statement && !inSequence(recordKey)) return regularDays(recordKey);
    const candidates = new Set<string>(regularDays(recordKey));
    if (statement) for (const day of daysBetween(statement.from, statement.to)) candidates.add(day);
    const previous = previousRecordKeyOf(recordKey);
    if (previous && byRecord.has(previous)) for (const day of regularDays(previous)) candidates.add(day);
    return [...candidates].filter((day) => ownerOf(day) === recordKey).sort();
  };
  const changed = (recordKey: string) => {
    if (sorted.length === 0) return false;
    if (byRecord.has(recordKey)) return true;
    const owned = ownedDays(recordKey);
    const regular = regularDays(recordKey);
    return owned.length !== regular.length || owned.some((day, index) => day !== regular[index]);
  };
  return { ownerOf, ownedDays, statementOf: (recordKey) => byRecord.get(recordKey) ?? null, changed, spans: sorted };
}

/** 날짜 목록 → 화면 글자용 묶음: 이어진 구간들(예: [11.30], [12.8~12.13]) */
export function dayRuns(days: string[]): Array<{ from: string; to: string }> {
  const sorted = [...new Set(days)].sort();
  const runs: Array<{ from: string; to: string }> = [];
  for (const day of sorted) {
    const last = runs[runs.length - 1];
    if (last && addDays(last.to, 1) === day) last.to = day;
    else runs.push({ from: day, to: day });
  }
  return runs;
}

/**
 * 정산서 기간의 기본 지급일: 정해진 지급일이 정산서 끝날 뒤면 그대로(월 정산은 1~3일), 아니면
 * 주 정산은 끝난 다음 날 · 매일 정산은 끝날 · 월 정산은 끝날이 든 달 다음 달 1~3일.
 */
export function defaultStatementPayout(recordKey: string, to: string): { payoutFrom: string; payoutTo: string } {
  const period = periodOfRecordKey(recordKey);
  if (period && period.payoutStart >= to) return { payoutFrom: period.payoutStart, payoutTo: period.payoutEnd };
  if (period?.kind === "monthly") {
    const next = nextMonthKey(to.slice(0, 7));
    return { payoutFrom: `${next}-01`, payoutTo: `${next}-03` };
  }
  if (period?.kind === "daily") return { payoutFrom: to, payoutTo: to };
  const payout = addDays(to, 1);
  return { payoutFrom: payout, payoutTo: payout };
}
