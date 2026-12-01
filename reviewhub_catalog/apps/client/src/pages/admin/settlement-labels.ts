// 공급사 정산 화면 공용 글자(2026-11-30): 판매 기간·날짜 이름 — 정산 표·오늘 지급할 것·송금 진행 창이 같이 씁니다.
import { SETTLEMENT_START_DATE, addDays, settlementStartClamp, weekdayOf, type SettlementRecordKind } from "@repo/shared/supplier-portal";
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
  if (kind === "weekly") {
    // 정산 시작일(2026-11-01)이 든 주는 그날부터(10.26 ~ 11.1 → 11.1) — 그 전 판매분은 정산에 없음
    const end = addDays(period, 6);
    const start = end >= SETTLEMENT_START_DATE ? settlementStartClamp(period) : period;
    return start === end ? `${dayTitle(start)} 판매분` : `${shortDay(start)} ~ ${shortDay(end)} 판매분`;
  }
  return `${monthLabel(period)} 판매분`;
}

const wonText = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;

/**
 * 지난 정산 차이 글자(정산 표·오늘 지급할 것·입금 기록 창 공용): carry = 이번에 함께 정리할 금액(+ 빼기 · − 더하기),
 * carryMinus = 그중 취소·반품만 있어 0원보다 작았던 지난 정산 기간 몫(공급사가 돌려줄 금액, 2026-12-01).
 * "지난 정산 취소·반품 20,000원 빼기" · "지난 정산 더 보냄 5,320원" · "지난 정산 덜 보냄 14,500원"
 */
export function carryLabel(carry: number, carryMinus = 0) {
  const parts: string[] = [];
  const minus = Math.max(0, carryMinus);
  if (minus > 0) parts.push(`지난 정산 취소·반품 ${wonText(minus)} 빼기`);
  const paid = carry - minus;
  if (paid !== 0) parts.push(`지난 정산 ${paid < 0 ? "덜" : "더"} 보냄 ${wonText(Math.abs(paid))}`);
  return parts.join(" · ");
}

/** 두 날짜(YYYY-MM-DD) 사이 날 수(뒤 − 앞) */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
