// 공급사 정산 화면 공용 글자(2026-11-30): 판매 기간·날짜 이름 — 정산 표·오늘 지급할 것·송금 진행 창이 같이 씁니다.
import { addDays, weekdayOf, type SettlementRecordKind } from "@repo/shared/supplier-portal";
import { monthLabel } from "./sales-admin-shared";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** "11.26" */
export function shortDay(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}.${day}`;
}

/** "11월 26일(목)" */
export function dayTitle(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}월 ${day}일(${WEEKDAYS[weekdayOf(date)]})`;
}

/** "11월 26일(목) 판매분" · "11.23 ~ 11.29 판매분" · "2026년 10월 판매분" */
export function periodTitle(kind: SettlementRecordKind, period: string) {
  if (kind === "daily") return `${dayTitle(period)} 판매분`;
  if (kind === "weekly") return `${shortDay(period)} ~ ${shortDay(addDays(period, 6))} 판매분`;
  return `${monthLabel(period)} 판매분`;
}

/** 두 날짜(YYYY-MM-DD) 사이 날 수(뒤 − 앞) */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
