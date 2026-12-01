// 날짜 범위 글자(2026-12-02 관리자 요청 "이번 달 매출이면 12월 1일부터 12월 31일까지처럼 정확하게 — '이번달'만 쓰면 헷갈린다").
// 날짜는 한국 날짜 키("2026-12-02")로 받습니다. 요일은 그 날짜 그대로 계산합니다(시간대 영향 없음).
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function parts(key: string) {
  const [year, month, day] = key.slice(0, 10).split("-").map(Number);
  return { year, month, day };
}

const pad = (value: number) => String(value).padStart(2, "0");

/** 그 달 마지막 날("2026-12-31") */
export function monthEndKey(key: string) {
  const { year, month } = parts(key);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(last)}`;
}

/** 그 달 첫날("2026-12-01") */
export function monthStartKey(key: string) {
  return `${key.slice(0, 7)}-01`;
}

export function weekdayOf(key: string) {
  const { year, month, day } = parts(key);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

/** "12월 2일" · year면 "2026년 12월 2일" · weekday면 끝에 " (수)" */
export function koreanDate(key: string, options: { year?: boolean; weekday?: boolean } = {}) {
  const { year, month, day } = parts(key);
  return `${options.year ? `${year}년 ` : ""}${month}월 ${day}일${options.weekday ? ` (${weekdayOf(key)})` : ""}`;
}

/**
 * "12월 1일 ~ 12월 31일" · 하루면 "12월 2일 (수)".
 * year면 앞 날짜에 연도("2026년 12월 1일 ~ 12월 31일"), 해가 다르면 양쪽 모두 연도.
 */
export function koreanRange(from: string, to: string, options: { year?: boolean } = {}) {
  if (!from || !to) return "";
  if (from.slice(0, 10) === to.slice(0, 10)) return koreanDate(from, { year: options.year, weekday: true });
  const crossYear = from.slice(0, 4) !== to.slice(0, 4);
  return `${koreanDate(from, { year: options.year || crossYear })} ~ ${koreanDate(to, { year: crossYear })}`;
}

export type DisplayPeriodKey = "today" | "yesterday" | "thisMonth" | "lastMonth" | "custom";

/**
 * 발주오라 기간 → 화면에 쓸 날짜 범위. 이번달·저번달은 그 달 1일 ~ 마지막 날(관리자 요청 그대로 "12월 1일 ~ 12월 31일"),
 * 오늘·어제·직접 고른 기간은 받은 날짜 그대로.
 */
export function displayRange(key: DisplayPeriodKey, from: string, to: string) {
  if (key === "thisMonth" || key === "lastMonth") return { from: monthStartKey(from), to: monthEndKey(from) };
  return { from, to };
}

/** 날짜 키에 날 수 더하기("2026-12-01" + -1 → "2026-11-30") */
export function shiftDateKey(key: string, days: number) {
  const { year, month, day } = parts(key);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** 발주오라 대시보드 '기간별 매출' 네 기간의 화면 날짜(기준 날 = 발주오라 숫자를 읽은 한국 날짜) */
export function dashboardPeriodRange(key: "today" | "yesterday" | "thisMonth" | "lastMonth", today: string) {
  if (key === "today") return { from: today, to: today };
  if (key === "yesterday") {
    const yesterday = shiftDateKey(today, -1);
    return { from: yesterday, to: yesterday };
  }
  if (key === "thisMonth") return { from: monthStartKey(today), to: monthEndKey(today) };
  const lastMonthDay = shiftDateKey(monthStartKey(today), -1);
  return { from: monthStartKey(lastMonthDay), to: lastMonthDay };
}
