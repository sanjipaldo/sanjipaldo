// 매출 분석(2026-12-07 관리자 요청 "통계 메뉴에 하나 더 — 월별·일별·지정 기간별로, 막대·선 그래프로 작년 대비·전월 대비 쇼핑몰이
// 성장하는지 떨어지는지 정확하게 · 상품을 더 넣어야 하는지, 공급사를 더 넣어야 하는지, 상품을 더 싸게 해야 하는지 방향을 잡는 데이터"):
// 일·주·월 묶음, 묶음마다 '바로 앞 같은 길이 기간'·'작년 같은 기간' 날짜, 증감률, 방향 잡기 참고 문구.
// 금액 규칙은 판매 현황과 같습니다(서버 basisSql): 결제 = 순매출 + 환불(= 매출 + 배송비), 환불 = 취소·반품 금액, 순매출 = 발주오라 실매출.
import { addDays, monthRange, nextMonthKey, weekStartOf } from "./supplier-portal";

export type AnalysisUnit = "day" | "week" | "month";
export const ANALYSIS_UNITS: AnalysisUnit[] = ["day", "week", "month"];
export const ANALYSIS_UNIT_LABELS: Record<AnalysisUnit, string> = { day: "일별", week: "주별", month: "월별" };
/** 한 화면에 그리는 묶음 수 상한(넘으면 시작일을 끝 쪽으로 당깁니다) */
export const ANALYSIS_MAX_BUCKETS: Record<AnalysisUnit, number> = { day: 400, week: 106, month: 36 };

export function isAnalysisUnit(value: unknown): value is AnalysisUnit {
  return value === "day" || value === "week" || value === "month";
}

/** 기간 묶음 하나의 금액·건수(판매 현황과 같은 규칙) */
export type AnalysisMetrics = {
  /** 결제 = 매출 + 배송비(= 순매출 + 환불) */
  pay: number;
  /** 결제 건수 = 주문건수(판매 현황과 같은 셈 — 주문 상품 줄) */
  payCount: number;
  /** 환불 = 취소·반품 금액 */
  refund: number;
  /** 환불 건수 = 취소·반품 줄 */
  refundCount: number;
  /** 순매출 = 발주오라 실매출(결제 − 환불) */
  net: number;
  /** 실매입(매입원가 + 매입 배송비 − 매입 취소·반품) */
  purchase: number;
  /** 판매 수량(취소·반품 뺀 수량) */
  quantity: number;
};

export const EMPTY_METRICS: AnalysisMetrics = { pay: 0, payCount: 0, refund: 0, refundCount: 0, net: 0, purchase: 0, quantity: 0 };

export function addMetrics(a: AnalysisMetrics, b: AnalysisMetrics): AnalysisMetrics {
  return {
    pay: a.pay + b.pay,
    payCount: a.payCount + b.payCount,
    refund: a.refund + b.refund,
    refundCount: a.refundCount + b.refundCount,
    net: a.net + b.net,
    purchase: a.purchase + b.purchase,
    quantity: a.quantity + b.quantity
  };
}

/** 날짜 범위의 날짜별 금액을 더합니다(없는 날은 0). */
export function sumDaily(daily: ReadonlyMap<string, AnalysisMetrics>, start: string, end: string): AnalysisMetrics {
  let total = EMPTY_METRICS;
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const day = daily.get(date);
    if (day) total = addMetrics(total, day);
  }
  return total;
}

// ── 묶음(일·주·월) ────────────────────────────────────────────────

/** 날짜가 들어가는 묶음 열쇠: 일 = 그날 · 주 = 그 주 월요일 · 월 = "YYYY-MM" */
export function bucketKeyOf(date: string, unit: AnalysisUnit) {
  if (unit === "day") return date;
  if (unit === "week") return weekStartOf(date);
  return date.slice(0, 7);
}

/** 묶음 열쇠의 온전한 날짜 범위(일 = 하루 · 주 = 월~일 · 월 = 1일~말일) */
export function bucketBounds(key: string, unit: AnalysisUnit) {
  if (unit === "day") return { start: key, end: key };
  if (unit === "week") return { start: key, end: addDays(key, 6) };
  const range = monthRange(key);
  return { start: range.start, end: range.end };
}

export type AnalysisBucket = {
  key: string;
  /** 이 묶음에서 보는 날짜(고른 기간으로 잘린 범위) */
  start: string;
  end: string;
  /** 묶음 전체가 아니라 일부만 보는지(이번 달 지금까지 · 기간 중간에서 시작한 주 등) */
  partial: boolean;
};

/** from ~ to를 묶음으로 나눕니다(첫·끝 묶음은 기간만큼 잘림). */
export function listBuckets(from: string, to: string, unit: AnalysisUnit): AnalysisBucket[] {
  const buckets: AnalysisBucket[] = [];
  if (from > to) return buckets;
  let key = bucketKeyOf(from, unit);
  for (let guard = 0; guard < 2000; guard += 1) {
    const bounds = bucketBounds(key, unit);
    if (bounds.start > to) break;
    const start = bounds.start < from ? from : bounds.start;
    const end = bounds.end > to ? to : bounds.end;
    buckets.push({ key, start, end, partial: start !== bounds.start || end !== bounds.end });
    key = unit === "day" ? addDays(key, 1) : unit === "week" ? addDays(key, 7) : nextMonthKey(key, 1);
  }
  return buckets;
}

function clampDay(year: number, month: number, day: number) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** 달 단위로 날짜 옮기기(말일을 넘으면 그 달 말일 — 3월 31일의 한 달 전 = 2월 28일) */
export function shiftMonths(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  return clampDay(target.getUTCFullYear(), target.getUTCMonth() + 1, day);
}

/** 묶음 단위만큼 날짜 옮기기(일 ±1일 · 주 ±7일 · 월 ±1달) */
export function shiftByUnit(date: string, unit: AnalysisUnit, steps: number) {
  if (unit === "day") return addDays(date, steps);
  if (unit === "week") return addDays(date, steps * 7);
  return shiftMonths(date, steps);
}

/** 작년 같은 날짜: 일·월은 달력으로 1년 전(2월 29일 → 2월 28일) · 주는 52주 전(같은 요일로 맞춤) */
export function shiftYear(date: string, unit: AnalysisUnit) {
  return unit === "week" ? addDays(date, -364) : shiftMonths(date, -12);
}

type Span = { start: string; end: string };

/**
 * 묶음 하나와 견줄 날짜: 바로 앞 묶음(전일·전주·전월)과 작년 같은 묶음.
 * 온전한 묶음은 온전한 묶음끼리(11월 전체 ↔ 10월 전체), 일부만 보는 묶음은 같은 날짜만큼(12월 1~7일 ↔ 11월 1~7일 · 작년 12월 1~7일).
 */
export function bucketCompareSpans(bucket: AnalysisBucket, unit: AnalysisUnit): { previous: Span; lastYear: Span } {
  if (!bucket.partial) {
    const previousKey = bucketKeyOf(shiftByUnit(bucket.key, unit, -1), unit);
    const lastYearKey = bucketKeyOf(shiftYear(bucketBounds(bucket.key, unit).start, unit), unit);
    return { previous: bucketBounds(previousKey, unit), lastYear: bucketBounds(lastYearKey, unit) };
  }
  return {
    previous: { start: shiftByUnit(bucket.start, unit, -1), end: shiftByUnit(bucket.end, unit, -1) },
    lastYear: { start: shiftYear(bucket.start, unit), end: shiftYear(bucket.end, unit) }
  };
}

/** 고른 기간 전체와 견줄 날짜: 바로 앞 같은 길이(묶음 수만큼) · 작년 같은 기간 */
export function rangeCompareSpans(from: string, to: string, unit: AnalysisUnit, bucketCount: number): { previous: Span; lastYear: Span } {
  const steps = Math.max(1, bucketCount);
  const shiftedEnd = shiftByUnit(to, unit, -steps);
  // 묶음 수만큼 옮기면 겹치지 않지만, 달 말일 맞춤 등으로 겹칠 수 있는 끝은 시작 전날까지로 자릅니다.
  const previousEnd = shiftedEnd >= from ? addDays(from, -1) : shiftedEnd;
  return {
    previous: { start: shiftByUnit(from, unit, -steps), end: previousEnd },
    lastYear: { start: shiftYear(from, unit), end: shiftYear(to, unit) }
  };
}

/** 증감률(%, 소수 첫째 자리). 앞 숫자가 0이거나 모르면 null */
export function changeRate(now: number, before: number | null | undefined): number | null {
  if (before === null || before === undefined || !Number.isFinite(before) || before === 0) return null;
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
}

/** 비율(%, 소수 첫째 자리). 분모가 0이면 null */
export function ratePercent(part: number, whole: number): number | null {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}

// ── 기간 고르기 ───────────────────────────────────────────────────

export type AnalysisPreset = "d7" | "d30" | "d90" | "w8" | "w12" | "w26" | "w52" | "m6" | "m12" | "m24" | "ytd" | "custom";
export const ANALYSIS_PRESETS: Record<AnalysisUnit, Array<{ key: AnalysisPreset; label: string }>> = {
  day: [{ key: "d7", label: "7일" }, { key: "d30", label: "30일" }, { key: "d90", label: "90일" }, { key: "custom", label: "직접 고르기" }],
  week: [{ key: "w8", label: "8주" }, { key: "w12", label: "12주" }, { key: "w26", label: "26주" }, { key: "w52", label: "52주" }, { key: "custom", label: "직접 고르기" }],
  month: [{ key: "m6", label: "6개월" }, { key: "m12", label: "12개월" }, { key: "m24", label: "24개월" }, { key: "ytd", label: "올해" }, { key: "custom", label: "직접 고르기" }]
};
export const DEFAULT_ANALYSIS_PRESET: Record<AnalysisUnit, AnalysisPreset> = { day: "d30", week: "w12", month: "m12" };

/** 기간 단추 → 시작일·끝일(끝은 오늘). 주는 월요일부터, 월은 1일부터. */
export function analysisPresetRange(preset: AnalysisPreset, today: string): { from: string; to: string } {
  const days = (count: number) => ({ from: addDays(today, -(count - 1)), to: today });
  const weeks = (count: number) => ({ from: addDays(weekStartOf(today), -7 * (count - 1)), to: today });
  const months = (count: number) => ({ from: `${nextMonthKey(today.slice(0, 7), -(count - 1))}-01`, to: today });
  switch (preset) {
    case "d7": return days(7);
    case "d90": return days(90);
    case "w8": return weeks(8);
    case "w12": return weeks(12);
    case "w26": return weeks(26);
    case "w52": return weeks(52);
    case "m6": return months(6);
    case "m12": return months(12);
    case "m24": return months(24);
    case "ytd": return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "d30":
    case "custom":
    default: return days(30);
  }
}

/** 받은 기간 정리: 순서 바로잡기 · 끝은 오늘까지 · 묶음 수 상한(넘으면 시작일을 당김) */
export function clampAnalysisRange(unit: AnalysisUnit, from: string, to: string, today: string): { from: string; to: string; trimmed: boolean } {
  let start = from;
  let end = to;
  if (start > end) [start, end] = [end, start];
  if (end > today) end = today;
  if (start > end) start = end;
  const max = ANALYSIS_MAX_BUCKETS[unit];
  const buckets = listBuckets(start, end, unit);
  if (buckets.length <= max) return { from: start, to: end, trimmed: false };
  // 앞쪽 묶음을 버리면 새 첫 묶음은 온전한 묶음이라 그 시작일부터
  return { from: buckets[buckets.length - max].start, to: end, trimmed: true };
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** 묶음 이름: 일 "12/07(월)" · 주 "12/01~12/07" · 월 "2026-12" */
export function bucketLabel(bucket: Pick<AnalysisBucket, "key" | "start" | "end">, unit: AnalysisUnit) {
  const md = (date: string) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;
  if (unit === "day") {
    const [year, month, day] = bucket.key.split("-").map(Number);
    return `${md(bucket.key)}(${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]})`;
  }
  if (unit === "week") return `${md(bucket.start)}~${md(bucket.end)}`;
  return bucket.key;
}

// ── 방향 잡기(참고 문구) ───────────────────────────────────────────

/** 방향 잡기에 쓰는 한 기간의 숫자 */
export type AnalysisSnapshot = {
  metrics: AnalysisMetrics;
  /** 매출 + 배송비 중 매출(공급가 × 주문 수량) — 평균 판매 단가용 */
  gross: number;
  /** 주문 수량(취소·반품 전) — 평균 판매 단가용 */
  orderedQuantity: number;
  buyers: number;
  products: number;
  suppliers: number;
  newBuyers: number;
  newProducts: number;
  /** 이 기간에 처음 팔린 상품의 순매출 */
  newProductNet: number;
  /** 순매출이 큰 공급사(최대 3곳) */
  topSuppliers: Array<{ name: string; net: number }>;
};

export type AnalysisCatalog = { visible: number; soldVisible: number };

export type AnalysisHintTone = "up" | "down" | "warn" | "info";
export type AnalysisHint = { key: "trend" | "buyers" | "products" | "suppliers" | "price" | "margin" | "refund"; tone: AnalysisHintTone; title: string; text: string };

const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
const signed = (rate: number) => `${rate >= 0 ? "▲" : "▼"} ${Math.abs(rate)}%`;

export function averageUnitPrice(snapshot: Pick<AnalysisSnapshot, "gross" | "orderedQuantity">): number | null {
  return snapshot.orderedQuantity > 0 ? Math.round(snapshot.gross / snapshot.orderedQuantity) : null;
}

export function marginRate(metrics: Pick<AnalysisMetrics, "net" | "purchase">): number | null {
  return metrics.net > 0 ? Math.round(((metrics.net - metrics.purchase) / metrics.net) * 1000) / 10 : null;
}

export function topShare(snapshot: Pick<AnalysisSnapshot, "topSuppliers" | "metrics">): number | null {
  if (snapshot.metrics.net <= 0 || snapshot.topSuppliers.length === 0) return null;
  const top = snapshot.topSuppliers.slice(0, 3).reduce((sum, row) => sum + Math.max(0, row.net), 0);
  return Math.min(100, Math.round((top / snapshot.metrics.net) * 1000) / 10);
}

/**
 * 방향 잡기 참고 문구: 고른 기간을 바로 앞 같은 길이 기간(과 작년 같은 기간)과 견줘 숫자 규칙으로 고릅니다.
 * 매출 흐름 → 매출처 → 상품 → 공급사 → 가격 → 마진 → 취소·반품 순서. 판단을 대신하지 않는 참고용입니다.
 */
export function analysisHints(input: {
  current: AnalysisSnapshot;
  previous: AnalysisSnapshot | null;
  lastYear: AnalysisMetrics | null;
  catalog: AnalysisCatalog | null;
  /** 바로 앞 기간·작년 같은 기간이 자료 중간부터만 있음(첫 판매 줄이 그 기간 안) — 늘었다·줄었다로 견주지 않습니다 */
  previousPartial?: boolean;
  lastYearPartial?: boolean;
}): AnalysisHint[] {
  const { current, previous, lastYear, catalog, previousPartial = false, lastYearPartial = false } = input;
  const hints: AnalysisHint[] = [];
  if (current.metrics.pay <= 0 && current.metrics.payCount <= 0) return hints;
  const prev = !previousPartial && previous && (previous.metrics.pay > 0 || previous.metrics.payCount > 0) ? previous : null;

  // ① 매출 흐름
  const netRate = prev ? changeRate(current.metrics.net, prev.metrics.net) : null;
  const yoyRate = lastYear && !lastYearPartial ? changeRate(current.metrics.net, lastYear.net) : null;
  const yoyText = yoyRate === null ? "" : ` · 작년 같은 기간보다 ${signed(yoyRate)}`;
  if (netRate === null && previousPartial) {
    hints.push({ key: "trend", tone: "info", title: "이전 기간은 자료가 일부만 있어요", text: `바로 앞 같은 기간은 주문 자료가 중간부터만 있어 늘었는지 줄었는지 견주지 않았어요. 이 기간 순매출은 ${won(current.metrics.net)}이에요${yoyText}. 더 앞 기간 주문까지 불러오면 정확히 견줘요.` });
  } else if (netRate === null) {
    hints.push({ key: "trend", tone: "info", title: "견줄 이전 기간 자료가 없어요", text: `이 기간 순매출은 ${won(current.metrics.net)}이에요${yoyText}. 바로 앞 기간 주문을 불러오면 늘었는지 줄었는지 보여요.` });
  } else if (netRate >= 10) {
    hints.push({ key: "trend", tone: "up", title: "매출이 늘고 있어요", text: `이전 같은 기간보다 순매출 ${signed(netRate)}${yoyText}. 지금 잘 팔리는 상품·공급사를 늘려 볼 때예요.` });
  } else if (netRate <= -10) {
    hints.push({ key: "trend", tone: "down", title: "매출이 줄고 있어요", text: `이전 같은 기간보다 순매출 ${signed(netRate)}${yoyText}. 아래 매출처·상품·가격 중 어디서 줄었는지 먼저 보세요.` });
  } else {
    hints.push({ key: "trend", tone: "info", title: "매출이 비슷해요", text: `이전 같은 기간보다 순매출 ${signed(netRate)}${yoyText}.` });
  }

  // ② 매출처(셀러)
  if (prev && prev.buyers > 0 && current.buyers > 0) {
    const buyerRate = changeRate(current.buyers, prev.buyers);
    const perNow = current.metrics.net / current.buyers;
    const perBefore = prev.metrics.net / prev.buyers;
    const perRate = changeRate(perNow, perBefore);
    if (buyerRate !== null && buyerRate <= -10) {
      hints.push({ key: "buyers", tone: "warn", title: "주문하는 매출처가 줄었어요", text: `주문한 매출처 ${prev.buyers}곳 → ${current.buyers}곳(${signed(buyerRate)}). 상품을 늘리기 전에 쉬고 있는 셀러 재주문 안내·신규 셀러 영업이 먼저예요.` });
    } else if (buyerRate !== null && buyerRate >= 10) {
      hints.push({ key: "buyers", tone: "up", title: "주문하는 매출처가 늘었어요", text: `주문한 매출처 ${prev.buyers}곳 → ${current.buyers}곳(${signed(buyerRate)})${current.newBuyers > 0 ? ` · 처음 주문한 곳 ${current.newBuyers}곳` : ""}. 새 셀러가 다시 주문하도록 챙겨 보세요.` });
    } else if (perRate !== null && perRate <= -10) {
      hints.push({ key: "buyers", tone: "warn", title: "매출처 한 곳당 주문이 줄었어요", text: `한 곳당 순매출 ${won(perBefore)} → ${won(perNow)}(${signed(perRate)}). 묶음·추천 상품을 늘리거나 가격을 살펴보세요.` });
    }
  }

  // ③ 상품: 공개 상품 중 이 기간에 팔린 비율 · 처음 팔린 상품의 몫
  if (catalog && catalog.visible > 0) {
    const soldRate = ratePercent(catalog.soldVisible, catalog.visible) ?? 0;
    const newShare = current.metrics.net > 0 ? ratePercent(current.newProductNet, current.metrics.net) : null;
    const newText = newShare !== null && newShare >= 10 && current.newProducts > 0 ? ` 이 기간에 처음 팔린 상품 ${current.newProducts}개가 순매출의 ${newShare}%를 만들었어요.` : "";
    if (soldRate >= 50 && (netRate === null || netRate >= 0)) {
      hints.push({ key: "products", tone: "up", title: "등록한 상품이 잘 팔려요 — 상품을 더 넣어 볼 때", text: `공개 상품 ${catalog.visible.toLocaleString("ko-KR")}개 중 ${catalog.soldVisible.toLocaleString("ko-KR")}개(${soldRate}%)가 이 기간에 팔렸어요.${newText}` });
    } else if (soldRate < 25) {
      hints.push({ key: "products", tone: "warn", title: "안 팔리는 상품이 많아요", text: `공개 상품 ${catalog.visible.toLocaleString("ko-KR")}개 중 ${catalog.soldVisible.toLocaleString("ko-KR")}개(${soldRate}%)만 팔렸어요. 상품을 더 넣기보다 안 팔리는 상품의 가격·노출을 먼저 정리해 보세요.${newText}` });
    } else {
      hints.push({ key: "products", tone: "info", title: "상품 판매 비율", text: `공개 상품 ${catalog.visible.toLocaleString("ko-KR")}개 중 ${catalog.soldVisible.toLocaleString("ko-KR")}개(${soldRate}%)가 이 기간에 팔렸어요.${newText}` });
    }
  }

  // ④ 공급사: 상위 3곳 몰림 · 판매가 있는 공급사 수
  const share = topShare(current);
  if (share !== null && current.suppliers >= 3 && share >= 60) {
    const names = current.topSuppliers.slice(0, 3).map((row) => row.name).join(" · ");
    hints.push({ key: "suppliers", tone: "warn", title: "매출이 공급사 몇 곳에 몰려 있어요", text: `상위 공급사 3곳(${names})이 순매출의 ${share}%예요. 공급사를 더 넣으면 한 곳이 흔들려도 매출이 덜 흔들려요.` });
  } else if (prev && prev.suppliers > 0) {
    const supplierRate = changeRate(current.suppliers, prev.suppliers);
    if (supplierRate !== null && supplierRate <= -15) hints.push({ key: "suppliers", tone: "warn", title: "판매가 있는 공급사가 줄었어요", text: `판매가 있는 공급사 ${prev.suppliers}곳 → ${current.suppliers}곳(${signed(supplierRate)}). 품절·노출이 멈춘 공급사가 없는지 보세요.` });
    else if (share !== null) hints.push({ key: "suppliers", tone: "info", title: "공급사 고르게 팔려요", text: `판매가 있는 공급사 ${current.suppliers}곳 · 상위 3곳 비중 ${share}%.` });
  }

  // ⑤ 가격: 평균 판매 단가와 판매 수량
  if (prev) {
    const priceNow = averageUnitPrice(current);
    const priceBefore = averageUnitPrice(prev);
    const priceRate = priceNow !== null && priceBefore !== null ? changeRate(priceNow, priceBefore) : null;
    const quantityRate = changeRate(current.metrics.quantity, prev.metrics.quantity);
    if (priceRate !== null && quantityRate !== null && priceRate >= 5 && quantityRate <= -10) {
      hints.push({ key: "price", tone: "warn", title: "단가는 오르고 판매 수량은 줄었어요", text: `평균 판매 단가 ${won(priceBefore!)} → ${won(priceNow!)}(${signed(priceRate)}) · 판매 수량 ${signed(quantityRate)}. 많이 줄어든 상품부터 가격을 낮춰 볼지 검토해 보세요.` });
    } else if (priceRate !== null && quantityRate !== null && priceRate <= -5 && quantityRate >= 10) {
      hints.push({ key: "price", tone: "up", title: "단가를 낮춘 만큼 수량이 늘었어요", text: `평균 판매 단가 ${signed(priceRate)} · 판매 수량 ${signed(quantityRate)}. 마진율이 함께 괜찮은지 아래에서 확인해 보세요.` });
    }

    // ⑥ 마진율
    const marginNow = marginRate(current.metrics);
    const marginBefore = marginRate(prev.metrics);
    if (marginNow !== null && marginBefore !== null && marginNow - marginBefore <= -2) {
      hints.push({ key: "margin", tone: "warn", title: "마진율이 줄었어요", text: `마진율 ${marginBefore}% → ${marginNow}%. 원가가 오른 상품이나 너무 싸게 판 상품이 있는지 보세요.` });
    }
  }

  // ⑦ 취소·반품
  const refundNow = ratePercent(current.metrics.refund, current.metrics.pay);
  const refundBefore = prev ? ratePercent(prev.metrics.refund, prev.metrics.pay) : null;
  if (refundNow !== null && (refundNow >= 8 || (refundBefore !== null && refundNow - refundBefore >= 3))) {
    hints.push({ key: "refund", tone: "warn", title: "취소·반품이 많아요", text: `결제의 ${refundNow}%가 취소·반품이에요${refundBefore !== null ? `(이전 ${refundBefore}%)` : ""}. 품절·배송·품질 문제가 있는 상품을 확인해 보세요.` });
  }
  return hints;
}

// ── 판매 현황 '월별 매출'(2026-12-28) ─────────────────────────────
// 관리자 요청 "여기에 월별로 매출표가 나왔으면 좋겠어. 월별로 증가 추이를 보기 위함이니까, 년도 / 월별로 그래프(바) 형태로":
// 고른 해의 1월~12월 칸마다 순매출(판매 현황 판매 금액과 같은 실매출)과 전월·작년 같은 달. 지금 달은 지금까지 날짜만큼끼리 견줍니다.

/** 한 해에 고를 수 있는 연도 수(올해부터 거꾸로) */
export const MONTHLY_SALES_MAX_YEARS = 10;
/**
 * 달 칸 상태: done = 다 지난 달 · partial = 지금 달(또는 마지막 주문 동기화가 달 중간까지) ·
 * pending = 마지막 주문 동기화 뒤라 아직 안 불러온 달(0원이 아님) · future = 아직 안 온 달
 */
export type MonthlySalesState = "done" | "partial" | "pending" | "future";
/** 견줄 기간의 자료: full = 다 있음 · partial = 첫 판매 줄이 그 기간 중간 · none = 자료 전(모름) */
export type MonthlySalesCoverage = "full" | "partial" | "none";

export type MonthlySalesRow = {
  /** "YYYY-MM" */
  key: string;
  /** 1~12 */
  month: number;
  /** 그 달 1일 */
  start: string;
  /** 센 마지막 날(다 지난 달 = 말일 · 지금 달 = 마지막으로 불러온 날) */
  end: string;
  state: MonthlySalesState;
  coverage: MonthlySalesCoverage;
  /** 센 달만(자료 전·아직 안 불러옴·안 온 달은 null) */
  metrics: AnalysisMetrics | null;
  /** 전월(지금 달은 전월 같은 날짜만큼) */
  previous: AnalysisMetrics | null;
  previousSpan: Span;
  previousCoverage: MonthlySalesCoverage;
  /** 작년 같은 달(지금 달은 작년 같은 날짜만큼) */
  lastYear: AnalysisMetrics | null;
  lastYearSpan: Span;
  lastYearCoverage: MonthlySalesCoverage;
};

export type MonthlySalesView = {
  year: number;
  /** 고를 수 있는 연도(올해부터 거꾸로, 첫 판매 줄이 있는 해까지) */
  years: number[];
  today: string;
  /** 센 마지막 날(오늘·마지막 주문 동기화 날 중 이른 날) */
  through: string;
  hasData: boolean;
  coverage: { first: string | null; last: string | null; syncedThrough: string | null };
  basisText: string;
  rows: MonthlySalesRow[];
  /** 고른 해 1월 1일 ~ 센 마지막 날 합계 · 작년 같은 기간 */
  total: {
    current: AnalysisMetrics | null;
    currentSpan: Span | null;
    currentCoverage: MonthlySalesCoverage;
    lastYear: AnalysisMetrics | null;
    lastYearSpan: Span | null;
    lastYearCoverage: MonthlySalesCoverage;
  };
};

export type MonthlySalesPlanRow = Omit<MonthlySalesRow, "metrics" | "previous" | "lastYear">;

function monthlyCoverageOf(span: Span, first: string | null): MonthlySalesCoverage {
  if (first === null || span.end < first) return "none";
  return span.start < first ? "partial" : "full";
}

/** 고를 수 있는 연도: 올해부터 첫 판매 줄이 있는 해까지(최대 10개) — 자료가 없으면 올해만 */
export function monthlySalesYears(first: string | null, today: string): number[] {
  const thisYear = Number(today.slice(0, 4));
  const firstYear = first ? Number(first.slice(0, 4)) : thisYear;
  const oldest = Math.max(Math.min(firstYear, thisYear), thisYear - (MONTHLY_SALES_MAX_YEARS - 1));
  const years: number[] = [];
  for (let year = thisYear; year >= oldest; year -= 1) years.push(year);
  return years;
}

/** 주소의 year: 숫자 4자리이고 고를 수 있는 해일 때만, 아니면 올해(맨 앞) */
export function pickMonthlySalesYear(value: unknown, years: number[]): number {
  const year = typeof value === "number" ? value : typeof value === "string" && /^\d{4}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  return years.includes(year) ? year : years[0];
}

/** 센 마지막 날: 오늘과 마지막 주문 동기화가 읽은 날(없으면 마지막 판매 줄 날) 중 이른 날 */
export function monthlySalesThrough(today: string, syncedThrough: string | null) {
  return syncedThrough && syncedThrough < today ? syncedThrough : today;
}

/** 고른 해 12달 칸의 날짜·상태·견줄 기간(금액은 서버가 날짜별 금액으로 채움) */
export function planMonthlySales(input: { year: number; today: string; through: string; first: string | null }): MonthlySalesPlanRow[] {
  const rows: MonthlySalesPlanRow[] = [];
  for (let month = 1; month <= 12; month += 1) {
    const key = `${input.year}-${String(month).padStart(2, "0")}`;
    const bounds = monthRange(key);
    let state: MonthlySalesState;
    let end = bounds.end;
    if (bounds.start > input.today) state = "future";
    else if (bounds.start > input.through) state = "pending";
    else {
      end = bounds.end > input.through ? input.through : bounds.end;
      state = end < bounds.end ? "partial" : "done";
    }
    const spans = bucketCompareSpans({ key, start: bounds.start, end, partial: state === "partial" }, "month");
    const counted = state === "done" || state === "partial";
    rows.push({
      key,
      month,
      start: bounds.start,
      end,
      state,
      coverage: counted ? monthlyCoverageOf({ start: bounds.start, end }, input.first) : "none",
      previousSpan: spans.previous,
      previousCoverage: counted ? monthlyCoverageOf(spans.previous, input.first) : "none",
      lastYearSpan: spans.lastYear,
      lastYearCoverage: counted ? monthlyCoverageOf(spans.lastYear, input.first) : "none"
    });
  }
  return rows;
}

/** 고른 해 합계 기간(1월 1일 ~ 센 마지막 날)과 작년 같은 기간 — 고른 해가 센 마지막 날보다 뒤면 null */
export function monthlySalesTotalSpans(year: number, through: string, first: string | null) {
  const start = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  if (through < start) return { currentSpan: null, currentCoverage: "none" as MonthlySalesCoverage, lastYearSpan: null, lastYearCoverage: "none" as MonthlySalesCoverage };
  const end = through < yearEnd ? through : yearEnd;
  const lastYearSpan = { start: shiftMonths(start, -12), end: shiftMonths(end, -12) };
  return {
    currentSpan: { start, end },
    currentCoverage: monthlyCoverageOf({ start, end }, first),
    lastYearSpan,
    lastYearCoverage: monthlyCoverageOf(lastYearSpan, first)
  };
}
