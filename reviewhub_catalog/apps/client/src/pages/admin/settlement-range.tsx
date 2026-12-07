// 공급사 정산 '기간 직접 조회'(2026-12-07 관리자 요청 — MD 카톡 "대현은 매주 화~월 결제, 12월 1일~12월 7일인데 공급사 정산에는
// 11.30~12.6 판매분으로 일괄 조회돼요. 이 부분에 달력을 넣어 선택할 수 있게" + "대현 외 다른 공급사도 다 그렇게").
// - 달력(SettlementRangeCalendar): 시작일 → 끝날을 차례로 누르면 그 기간으로 바로 조회. PC 두 달 · 휴대폰 한 달, 날짜 칸으로 직접 쓰기도 됨.
// - 빠른 선택: 공급사 정산 주기마다 가장 최근 기간(예: 화~월 12.1~12.7 · 월~일 11.30~12.6), 지난달·이번 달·어제·오늘.
// - 표: 공급사마다 고른 기간의 판매 금액·물품 대금·배송비·지급 합계(정산 탭과 같은 장부) + 날짜별 내역(공급사가 보낸 정산서와 견줄 때).
//   고른 기간이 그 공급사의 정산 기간과 같으면 지급 상태와 '정산 탭에서 보기', 다르면 걸친 정산 기간과 상태 · 주 정산 기간을 바꾸는 곳 안내.
// 조회만 합니다 — 지급 완료·입금 기록은 각 정산 탭에서(같은 기록·같은 금액). API GET /baljuora/admin/settlements/range?from&to.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CalendarDays, CalendarRange, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Search, Truck } from "lucide-react";
import { toast } from "sonner";
import {
  PAYOUT_STATUS_LABELS,
  SETTLEMENT_START_DATE,
  SUPPLIER_CYCLE_LABELS,
  SUPPLIER_WEEK_START_LABELS,
  addDays,
  isDateKey,
  monthRange,
  nextMonthKey,
  seoulDateKey,
  settlementPeriodFor,
  weekStartLabelIs,
  weekStartLabelTo,
  weekdayOf,
  type SettlementRecordKind,
  type SupplierSettlementCycle,
  type SupplierSettlementStatus,
  type SupplierSettlementType,
  type SupplierWeekStart
} from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { readData, won } from "./sales-admin-shared";
import { daysBetween, shortDay } from "./settlement-labels";
import { CommissionAppliedTag } from "@/components/settlement/CommissionFee";
import "./settlement-range.css";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
/** 서버와 같은 최대 날 수(약 3개월) */
export const RANGE_MAX_DAYS = 92;

export type RangePeriodView = {
  kind: "weekly" | "monthly" | "daily";
  period: string;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  whole: boolean;
  status: SupplierSettlementStatus;
  paidAt: string | null;
  paidAmount: number | null;
  paidOn: string | null;
  recordedPayout: number | null;
};
export type RangeRow = {
  supplierName: string;
  supplierId: string | null;
  registered: boolean;
  hasAccount: boolean;
  explicit: boolean;
  type: SupplierSettlementType;
  cycle: SupplierSettlementCycle;
  weekStart: SupplierWeekStart;
  commissionRate: number;
  saleAmount: number;
  returnAmount: number;
  netAmount: number;
  costAmount: number;
  costMissing: number;
  quantity: number;
  orders: number;
  goodsAmount: number;
  shippingFee: number;
  payoutAmount: number;
  commission: number;
  doogoProfit: number;
  adjust: { auto: number; manualGoods: number; manualShipping: number };
  match: RangePeriodView | null;
  periods: RangePeriodView[];
  daily: { days: number; paid: number } | null;
  days: Array<{ date: string; quantity: number; orders: number; returnAmount: number; goodsAmount: number; shippingFee: number; payoutAmount: number; adjust: number }>;
};
export type RangeData = {
  requestedFrom: string;
  requestedTo: string;
  from: string;
  to: string;
  days: number;
  today: string;
  settlementStart: string;
  clampedStart: boolean;
  clampedEnd: boolean;
  maxDays: number;
  rangeWeekStart: SupplierWeekStart | null;
  rangeMonth: string | null;
  rows: RangeRow[];
  totals: { suppliers: number; netAmount: number; goodsAmount: number; shippingFee: number; payoutAmount: number; commission: number; matched: number };
  weekStarts: Array<{ weekStart: SupplierWeekStart; suppliers: number; names: string[] }>;
  cycles: { weekly: number; monthly: number; daily: number };
  ledgerMode: "baljuora" | "doogo" | null;
};

/** 고른 기간 */
export type SettlementRange = { from: string; to: string };

/** "2026.12.1(화)" */
export function rangeDayLabel(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return `${year}.${month}.${day}(${WEEKDAYS[weekdayOf(date)]})`;
}

/** "12.1(화) ~ 12.7(월)" · 하루면 "12.7(월)" */
export function rangeTitle(range: SettlementRange) {
  const short = (date: string) => `${shortDay(date)}(${WEEKDAYS[weekdayOf(date)]})`;
  return range.from === range.to ? short(range.from) : `${short(range.from)} ~ ${short(range.to)}`;
}

/** 주 정산 시작 요일 기간 중 오늘까지 끝난 가장 최근 기간(화~월이면 오늘이 월요일일 때 이번 화~월 — 대현 12.1~12.7) */
export function latestWeekRange(weekStart: SupplierWeekStart, today = seoulDateKey()): SettlementRange {
  const current = settlementPeriodFor(today, "weekly", weekStart);
  if (current.end <= today) return { from: current.start, to: current.end };
  return { from: addDays(current.start, -7), to: addDays(current.end, -7) };
}

type Preset = { key: string; label: string; hint: string; range: SettlementRange };

/** 빠른 선택: 주 정산 시작 요일마다(쓰는 요일 + 월~일·화~월) 가장 최근 기간 · 지난달 · 이번 달 · 어제 · 오늘 */
export function rangePresets(weekStarts: RangeData["weekStarts"] | null, today = seoulDateKey()): Preset[] {
  const used = new Map((weekStarts ?? []).map((item) => [item.weekStart, item]));
  const starts: SupplierWeekStart[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].filter((weekStart) => weekStart === "mon" || weekStart === "tue" || used.has(weekStart as SupplierWeekStart)) as SupplierWeekStart[];
  const presets: Preset[] = starts.map((weekStart) => {
    const range = latestWeekRange(weekStart, today);
    const info = used.get(weekStart);
    const names = info && info.suppliers > 0 ? `${info.names[0] ?? ""}${info.suppliers > 1 ? ` 외 ${info.suppliers - 1}곳` : ""}` : "";
    return { key: `w-${weekStart}`, label: `${SUPPLIER_WEEK_START_LABELS[weekStart]} ${rangeTitle(range)}`, hint: names ? `주 정산 ${SUPPLIER_WEEK_START_LABELS[weekStart]} · ${names}` : `주 정산 ${SUPPLIER_WEEK_START_LABELS[weekStart]}`, range };
  });
  const lastMonth = nextMonthKey(today.slice(0, 7), -1);
  const last = monthRange(lastMonth);
  presets.push({ key: "last-month", label: `지난달 ${Number(lastMonth.slice(5))}월`, hint: "월 정산 기간(1일~말일)", range: { from: last.start, to: last.end } });
  presets.push({ key: "this-month", label: "이번 달(오늘까지)", hint: `${Number(today.slice(5, 7))}월 1일~오늘`, range: { from: `${today.slice(0, 7)}-01`, to: today } });
  presets.push({ key: "yesterday", label: "어제", hint: "매일 정산 기간(하루)", range: { from: addDays(today, -1), to: addDays(today, -1) } });
  presets.push({ key: "today", label: "오늘", hint: "지금까지 판매", range: { from: today, to: today } });
  // 정산 시작일(2026-11-01) 전에 끝나는 기간은 빼고, 시작일이 든 기간은 시작일부터
  return presets
    .filter((preset) => preset.range.to >= SETTLEMENT_START_DATE)
    .map((preset) => (preset.range.from < SETTLEMENT_START_DATE ? { ...preset, range: { ...preset.range, from: SETTLEMENT_START_DATE } } : preset));
}

function monthGrid(month: string) {
  const first = `${month}-01`;
  const { end } = monthRange(month);
  const lead = weekdayOf(first); // 일요일부터 시작하는 달력
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let date = first; date <= end; date = addDays(date, 1)) cells.push(date);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/**
 * 기간 달력: 시작일 → 끝날을 차례로 누르면 onChange(from, to). 한 번만 누른 상태에서 다른 날에 손(마우스)을 올리면 기간이 미리 보이고,
 * 같은 날을 두 번 누르면 하루. min(정산 시작일)·max(오늘) 밖과 RANGE_MAX_DAYS를 넘는 끝날은 고를 수 없어요.
 * PC는 두 달, 휴대폰(720px 이하)은 CSS로 오른쪽 달만 보여요(‹ › 는 한 달씩).
 */
export function SettlementRangeCalendar({ from, to, min, max, onChange }: { from: string; to: string; min: string; max: string; onChange: (range: SettlementRange) => void }) {
  const [anchor, setAnchor] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [lastMonth, setLastMonth] = useState(() => to.slice(0, 7));
  useEffect(() => { setLastMonth(to.slice(0, 7)); }, [to]);
  const months = [nextMonthKey(lastMonth, -1), lastMonth];
  const canPrev = months[0] > min.slice(0, 7);
  const canNext = lastMonth < max.slice(0, 7);
  const previewEnd = anchor ? hover ?? anchor : null;
  const [rangeFrom, rangeTo] = anchor && previewEnd ? (previewEnd < anchor ? [previewEnd, anchor] : [anchor, previewEnd]) : [from, to];
  const tooFar = (date: string) => Boolean(anchor && Math.abs(daysBetween(anchor, date)) + 1 > RANGE_MAX_DAYS);

  const pick = (date: string) => {
    if (!anchor) {
      setAnchor(date);
      setHover(date);
      return;
    }
    if (tooFar(date)) {
      toast.error(`기간은 ${RANGE_MAX_DAYS}일(약 3개월)까지 골라 주세요.`);
      return;
    }
    const range = date < anchor ? { from: date, to: anchor } : { from: anchor, to: date };
    setAnchor(null);
    setHover(null);
    onChange(range);
  };

  return (
    <div className="ssr-cal" onMouseLeave={() => setHover(anchor)}>
      <div className="ssr-cal-head">
        <button type="button" className="ssr-cal-nav" onClick={() => setLastMonth((current) => nextMonthKey(current, -1))} disabled={!canPrev} aria-label="이전 달"><ChevronLeft size={16} /></button>
        <p className="ssr-cal-guide" aria-live="polite">{anchor ? <><b>{rangeDayLabel(anchor)}</b>부터 — 끝날을 눌러 주세요(같은 날을 다시 누르면 하루)</> : "시작일을 누른 뒤 끝날을 눌러 주세요"}</p>
        <button type="button" className="ssr-cal-nav" onClick={() => setLastMonth((current) => nextMonthKey(current, 1))} disabled={!canNext} aria-label="다음 달"><ChevronRight size={16} /></button>
      </div>
      <div className="ssr-cal-months">
        {months.map((month) => (
          <div key={month} className="ssr-cal-month" role="grid" aria-label={`${month.slice(0, 4)}년 ${Number(month.slice(5))}월`}>
            <strong className="ssr-cal-title">{month.slice(0, 4)}년 {Number(month.slice(5))}월</strong>
            <div className="ssr-cal-week" role="row">{WEEKDAYS.map((name, index) => <span key={name} role="columnheader" className={index === 0 ? "is-sun" : index === 6 ? "is-sat" : undefined}>{name}</span>)}</div>
            <div className="ssr-cal-days">
              {monthGrid(month).map((date, index) => {
                if (!date) return <span key={`blank-${month}-${index}`} className="ssr-cal-blank" aria-hidden="true" />;
                const disabled = date < min || date > max || tooFar(date);
                const start = date === rangeFrom;
                const end = date === rangeTo;
                const inside = date > rangeFrom && date < rangeTo;
                const day = weekdayOf(date);
                const classes = [
                  "ssr-cal-day",
                  start ? "is-start" : "",
                  end ? "is-end" : "",
                  inside ? "is-in" : "",
                  date === max ? "is-today" : "",
                  day === 0 ? "is-sun" : day === 6 ? "is-sat" : "",
                  anchor ? "is-picking" : ""
                ].filter(Boolean).join(" ");
                return (
                  <button
                    key={date}
                    type="button"
                    className={classes}
                    disabled={disabled}
                    aria-pressed={start || end}
                    aria-label={`${rangeDayLabel(date)}${start ? " · 시작일" : ""}${end ? " · 끝날" : ""}`}
                    onClick={() => pick(date)}
                    onMouseEnter={() => { if (anchor) setHover(date); }}
                    onFocus={() => { if (anchor) setHover(date); }}
                  >
                    {Number(date.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const STATUS_TONE: Record<SupplierSettlementStatus, string> = { pending: "is-pending", paid: "is-paid", done: "is-done" };

function periodName(period: RangePeriodView) {
  if (period.kind === "monthly") return `${Number(period.period.slice(5))}월`;
  if (period.kind === "daily") return rangeTitle({ from: period.start, to: period.end });
  return `${shortDay(period.start)}~${shortDay(period.end)}`;
}

function periodState(period: RangePeriodView, today: string) {
  if (period.status !== "pending") return `${PAYOUT_STATUS_LABELS[period.status]}${period.paidAmount !== null ? ` ${won(period.paidAmount)}` : ""}`;
  if (period.end >= today) return "진행 중";
  return `지급 대기 · ${shortDay(period.payoutFrom)} 지급`;
}

/** 줄의 '정산 기간' 칸: 같은 기간이면 지급 상태 + 정산 탭으로, 다르면 걸친 정산 기간·상태 + 주 정산 기간 바꾸는 곳 */
function RowPeriodCell({ row, data, onShow }: { row: RangeRow; data: RangeData; onShow: (kind: SettlementRecordKind, period: string) => void }) {
  const cycleName = `${SUPPLIER_CYCLE_LABELS[row.cycle]}${row.cycle === "weekly" ? ` ${SUPPLIER_WEEK_START_LABELS[row.weekStart]}` : ""}`;
  if (row.match) {
    const match = row.match;
    return (
      <div className="ssr-period is-match">
        <span className="ssr-match-badge"><CalendarRange size={12} aria-hidden="true" /> {cycleName} 정산 기간과 같아요</span>
        <span className={`ssr-state ${STATUS_TONE[match.status]}`}>{periodState(match, data.today)}</span>
        <button type="button" className="ssr-show" onClick={() => onShow(match.kind, match.period)}>정산 탭에서 보기 ›</button>
      </div>
    );
  }
  const suggest = row.cycle === "weekly" && data.rangeWeekStart && data.rangeWeekStart !== row.weekStart ? data.rangeWeekStart : null;
  return (
    <div className="ssr-period">
      <span className="ssr-cycle">{cycleName}{row.cycle === "weekly" || row.cycle === "monthly" ? " · 고른 기간과 다름(조회만)" : ""}</span>
      {row.periods.length > 0 && (
        <span className="ssr-overlap">
          {row.periods.slice(0, 4).map((period) => (
            <button key={`${period.kind}-${period.period}`} type="button" className={`ssr-overlap-item ${STATUS_TONE[period.status]}`} onClick={() => onShow(period.kind, period.period)} title="이 정산 기간을 정산 탭에서 보기">
              {periodName(period)} <em>{periodState(period, data.today)}</em>
            </button>
          ))}
          {row.periods.length > 4 && <small>외 {row.periods.length - 4}개</small>}
        </span>
      )}
      {row.daily && <span className="ssr-daily">판매 있는 날 {row.daily.days.toLocaleString("ko-KR")}일 · 지급 완료 {row.daily.paid.toLocaleString("ko-KR")}일</span>}
      {suggest && (
        <small className="ssr-suggest">
          고른 기간은 {weekStartLabelIs(suggest)}. 이 공급사가 {weekStartLabelTo(suggest)} 정산하면{" "}
          <Link to={row.supplierId ? `/admin/suppliers?supplier=${encodeURIComponent(row.supplierId)}` : "/admin/suppliers"}>공급사 관리 › 정산 방식</Link>에서 주 정산 기간을 바꿔 주세요.
        </small>
      )}
    </div>
  );
}

type CycleFilter = "all" | SupplierSettlementCycle;

/**
 * '기간 직접 조회' 본문: 기간 막대(날짜·달력·빠른 선택) + 숫자 카드 + 공급사 표(날짜별 내역 펼치기).
 * range가 바뀌면 다시 불러오고, onRange로 화면(부모)에 고른 기간을 알려 줘요.
 */
export function SettlementRangeView({ range, onRange, calendarOpen, onCalendarOpen, onShowPeriod }: {
  range: SettlementRange;
  onRange: (range: SettlementRange) => void;
  calendarOpen: boolean;
  onCalendarOpen: (open: boolean) => void;
  onShowPeriod: (kind: SettlementRecordKind, period: string) => void;
}) {
  const today = seoulDateKey();
  const [data, setData] = useState<RangeData | null>(null);
  const [failed, setFailed] = useState("");
  const [cycle, setCycle] = useState<CycleFilter>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState(range);
  useEffect(() => { setDraft(range); }, [range]);

  const load = useCallback(async () => {
    setFailed("");
    try {
      const result = await readData<RangeData>(await apiFetch(`/baljuora/admin/settlements/range?from=${range.from}&to=${range.to}`, { silent: true }));
      if (!result || !Array.isArray(result.rows)) throw new Error("기간 조회 응답 모양이 달라요. 잠시 뒤 다시 열어 주세요.");
      setData(result);
    } catch (error) {
      setData(null);
      setFailed(error instanceof Error ? error.message : "기간 정산을 불러오지 못했습니다.");
    }
  }, [range.from, range.to]);
  useEffect(() => { setData(null); setOpen({}); void load(); }, [load]);

  const view = data && data.requestedFrom === range.from && data.requestedTo === range.to ? data : null;
  const presets = useMemo(() => rangePresets(view?.weekStarts ?? null, today), [view?.weekStarts, today]);
  const counts = useMemo(() => {
    const rows = view?.rows ?? [];
    return { all: rows.length, weekly: rows.filter((row) => row.cycle === "weekly").length, monthly: rows.filter((row) => row.cycle === "monthly").length, daily: rows.filter((row) => row.cycle === "daily").length };
  }, [view]);
  const rows = (view?.rows ?? []).filter((row) => (cycle === "all" || row.cycle === cycle) && (!query.trim() || row.supplierName.toLowerCase().includes(query.trim().toLowerCase())));
  const shown = rows.reduce((sum, row) => ({ goods: sum.goods + row.goodsAmount, shipping: sum.shipping + row.shippingFee, payout: sum.payout + row.payoutAmount }), { goods: 0, shipping: 0, payout: 0 });

  const apply = (next: SettlementRange) => {
    if (!isDateKey(next.from) || !isDateKey(next.to)) {
      toast.error("시작일과 끝날을 골라 주세요.");
      return;
    }
    const ordered = next.from <= next.to ? next : { from: next.to, to: next.from };
    if (daysBetween(ordered.from, ordered.to) + 1 > RANGE_MAX_DAYS) {
      toast.error(`기간은 ${RANGE_MAX_DAYS}일(약 3개월)까지 골라 주세요.`);
      return;
    }
    onRange(ordered);
  };
  const days = daysBetween(range.from, range.to) + 1;
  const activePreset = presets.find((preset) => preset.range.from === range.from && preset.range.to === range.to)?.key ?? null;

  return (
    <div className="ssr">
      <section className="admin-card ssr-bar" aria-label="판매 기간 고르기">
        <div className="ssr-bar-main">
          <div className="ssr-range-text">
            <span>판매 기간</span>
            <strong>{rangeDayLabel(range.from)}{range.from !== range.to ? <> ~ {rangeDayLabel(range.to)}</> : null}</strong>
            <small>{days.toLocaleString("ko-KR")}일{range.to >= today ? " · 오늘은 지금까지 판매" : ""}</small>
          </div>
          <button type="button" className={`outline-button ssr-cal-toggle${calendarOpen ? " is-open" : ""}`} onClick={() => onCalendarOpen(!calendarOpen)} aria-expanded={calendarOpen} aria-controls="ssr-calendar-panel">
            <CalendarDays size={16} aria-hidden="true" /> 달력으로 고르기 {calendarOpen ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
          </button>
        </div>
        <div className="ssr-presets" role="group" aria-label="빠른 선택">
          {presets.map((preset) => (
            <button key={preset.key} type="button" className={activePreset === preset.key ? "is-active" : ""} aria-pressed={activePreset === preset.key} title={preset.hint} onClick={() => apply(preset.range)}>
              <b>{preset.label}</b>
              <small>{preset.hint}</small>
            </button>
          ))}
        </div>
        {calendarOpen && (
          <div className="ssr-cal-panel" id="ssr-calendar-panel">
            <SettlementRangeCalendar from={range.from} to={range.to} min={SETTLEMENT_START_DATE} max={today} onChange={(next) => apply(next)} />
            <form className="ssr-inputs" onSubmit={(event) => { event.preventDefault(); apply(draft); }}>
              <label>시작일<input type="date" value={draft.from} min={SETTLEMENT_START_DATE} max={today} onChange={(event) => setDraft({ ...draft, from: event.target.value })} aria-label="시작일" /></label>
              <span aria-hidden="true">~</span>
              <label>끝날<input type="date" value={draft.to} min={SETTLEMENT_START_DATE} max={today} onChange={(event) => setDraft({ ...draft, to: event.target.value })} aria-label="끝날" /></label>
              <button type="submit" className="primary-action">이 기간 보기</button>
            </form>
          </div>
        )}
      </section>

      {failed ? (
        <section className="admin-card sa-empty"><AlertTriangle size={28} aria-hidden="true" /><strong>기간 정산을 불러오지 못했어요.</strong><p>{failed}</p><button type="button" className="outline-button" onClick={() => void load()}>다시 불러오기</button></section>
      ) : !view ? (
        <div className="admin-loading inline"><div className="spinner" /><span>{rangeTitle(range)} 판매분을 계산하는 중…</span></div>
      ) : (
        <>
          {(view.clampedStart || view.clampedEnd) && (
            <p className="sa-notice"><AlertTriangle size={15} aria-hidden="true" /><span>
              {view.clampedStart ? `공급사 정산은 ${rangeDayLabel(view.settlementStart)} 판매분부터라 그 전 날짜는 빼고 계산했어요. ` : ""}
              {view.clampedEnd ? "오늘 뒤 날짜는 아직 판매가 없어 오늘까지(지금까지 판매) 계산했어요." : ""}
            </span></p>
          )}
          <section className="sales-kpi-grid sa-kpi ssr-kpi">
            <article className="is-profit"><span>지급 합계(고른 기간)</span><strong>{won(view.totals.payoutAmount)}</strong><small>물품 대금 + 배송비 · 두고푸드 → 공급사</small></article>
            <article><span>물품 대금</span><strong>{won(view.totals.goodsAmount)}</strong><small>판매수수료 = 판매 금액 · 도매 = 원가 × 수량</small></article>
            <article><span>배송비(100% 지급)</span><strong>{won(view.totals.shippingFee)}</strong><small>공급사 매입 배송비</small></article>
            <article><span>판매한 공급사</span><strong>{view.totals.suppliers.toLocaleString("ko-KR")}곳</strong><small>정산 기간과 같은 곳 {view.totals.matched.toLocaleString("ko-KR")}곳 · 조회만</small></article>
          </section>
          {view.rows.length > 0 && (
            <div className="ssr-filters">
              <div className="sa-period ssr-cycle-tabs" role="group" aria-label="정산 주기">
                {(["all", "weekly", "monthly", "daily"] as CycleFilter[]).filter((item) => item === "all" || counts[item] > 0).map((item) => (
                  <button key={item} type="button" className={cycle === item ? "is-active" : ""} aria-pressed={cycle === item} onClick={() => setCycle(item)}>
                    {item === "all" ? "전체" : SUPPLIER_CYCLE_LABELS[item]} {counts[item].toLocaleString("ko-KR")}
                  </button>
                ))}
              </div>
              <label className="ssr-search"><Search size={15} aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="공급사 이름 찾기" aria-label="공급사 이름 찾기" /></label>
            </div>
          )}
          {rows.length === 0 ? (
            <section className="admin-card sa-empty"><CalendarRange size={30} aria-hidden="true" /><strong>{rangeTitle(range)} {view.rows.length === 0 ? "판매가 없어요." : "찾는 공급사가 없어요."}</strong><p>{view.rows.length === 0 ? "발주오라 판매를 불러오면(위 '판매·매출처 불러오기') 공급사마다 정산 금액이 계산돼요." : "다른 이름이나 정산 주기를 골라 보세요."}</p></section>
          ) : (
            <section className="admin-card">
              <div className="admin-table-wrap">
                <table className="admin-table stackable-table sa-table sa-settle-table ssa-table ssr-table">
                  <thead>
                    <tr><th>공급사</th><th>판매 금액</th><th>물품 대금</th><th>배송비</th><th>지급 합계</th><th>이 공급사 정산 기간</th><th>날짜별</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const expanded = Boolean(open[row.supplierName]);
                      const adjust = row.adjust.auto + row.adjust.manualGoods + row.adjust.manualShipping;
                      return [
                        <tr key={row.supplierName} className={row.match ? "is-match" : undefined}>
                          <td data-label="공급사" className="stack-wide ssa-supplier-cell">
                            <strong>{row.supplierName}</strong>
                            <small><span className={`ssa-type is-${row.type}`}>{row.type === "commission" ? `판매수수료 ${row.commissionRate}%` : "도매(매입)"}</span> {row.registered ? (row.explicit ? "" : "기본값") : "공급사 목록에 없음"}</small>
                          </td>
                          <td data-label="판매 금액">{won(row.netAmount)}<small>{row.orders.toLocaleString("ko-KR")}건 · {row.quantity.toLocaleString("ko-KR")}개{row.returnAmount ? ` · 반품 -${won(row.returnAmount)}` : ""}</small></td>
                          <td data-label="물품 대금"><b>{won(row.goodsAmount)}</b><small>{row.type === "commission" ? "판매 금액 100%" : `원가 × 수량${row.costMissing ? ` · 원가 모르는 ${row.costMissing}줄` : ""}`}</small></td>
                          <td data-label="배송비"><span className="ssa-ship"><Truck size={13} aria-hidden="true" /> {won(row.shippingFee)}</span></td>
                          <td data-label="지급 합계" className={row.type === "commission" ? "ssa-pay-cell is-commission" : "ssa-pay-cell"}>
                            {row.type === "commission" && <CommissionAppliedTag />}
                            <b className="ssa-total">{won(row.payoutAmount)}</b>
                            {row.type === "commission" && <small className="cfee-formula">물품 대금 + 배송비 · 판매 수수료 {won(row.commission)}는 따로 청구</small>}
                            {adjust !== 0 && <small className="ssr-adjust">정산 조정 {adjust > 0 ? "+" : "−"}{won(Math.abs(adjust))} 포함(발주오라 맞춤·정산서 수정)</small>}
                            {row.payoutAmount < 0 && <small className="ssa-minus">취소·반품만 있어 공급사가 돌려줄 금액</small>}
                          </td>
                          <td data-label="이 공급사 정산 기간" className="sa-wide-mobile"><RowPeriodCell row={row} data={view} onShow={onShowPeriod} /></td>
                          <td data-label="날짜별" className="sa-wide-mobile">
                            <button type="button" className="outline-button ssr-days-toggle" aria-expanded={expanded} onClick={() => setOpen((current) => ({ ...current, [row.supplierName]: !expanded }))}>
                              {expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />} 날짜별 {row.days.length.toLocaleString("ko-KR")}일
                            </button>
                          </td>
                        </tr>,
                        expanded ? (
                          <tr key={`${row.supplierName}-days`} className="ssr-days-row">
                            <td colSpan={7}>
                              <div className="ssr-days" role="table" aria-label={`${row.supplierName} 날짜별 지급`}>
                                <div className="ssr-days-head" role="row"><span role="columnheader">날짜</span><span role="columnheader">물품 대금</span><span role="columnheader">배송비</span><span role="columnheader">지급</span></div>
                                {row.days.map((day) => (
                                  <div key={day.date} className="ssr-days-line" role="row">
                                    <span role="cell">{rangeTitle({ from: day.date, to: day.date })}<small>{day.orders.toLocaleString("ko-KR")}건 · {day.quantity.toLocaleString("ko-KR")}개{day.returnAmount ? ` · 반품 -${won(day.returnAmount)}` : ""}{day.adjust ? ` · 조정 ${day.adjust > 0 ? "+" : "−"}${won(Math.abs(day.adjust))}` : ""}</small></span>
                                    <span role="cell">{won(day.goodsAmount)}</span>
                                    <span role="cell">{won(day.shippingFee)}</span>
                                    <b role="cell">{won(day.payoutAmount)}</b>
                                  </div>
                                ))}
                                <div className="ssr-days-total" role="row"><span role="cell">합계</span><span role="cell">{won(row.goodsAmount)}</span><span role="cell">{won(row.shippingFee)}</span><b role="cell">{won(row.payoutAmount)}</b></div>
                              </div>
                            </td>
                          </tr>
                        ) : null
                      ];
                    })}
                  </tbody>
                  {(cycle !== "all" || query.trim()) && rows.length > 0 && (
                    <tfoot><tr className="ssr-shown-total"><td colSpan={7}>보이는 {rows.length.toLocaleString("ko-KR")}곳 · 물품 대금 {won(shown.goods)} · 배송비 {won(shown.shipping)} · 지급 합계 <b>{won(shown.payout)}</b></td></tr></tfoot>
                  )}
                </table>
              </div>
              <p className="sa-foot">
                고른 기간의 판매분을 정산 탭과 같은 장부(발주한 날 기준 · 취소·반품은 처리한 날 · {rangeDayLabel(view.settlementStart)} 판매분부터{view.ledgerMode === "baljuora" ? " · 발주오라 매입처관리대장 맞춤·정산서 수정 포함" : ""})로 계산해요. 이 화면은 <b>조회만</b> 해요 — 지급 완료·입금 기록은 각 정산 탭에서 해요(고른 기간이 그 공급사의 정산 기간과 같으면 줄의 '정산 탭에서 보기'). 공급사마다 정산 주(월~일 · 화~월 · …)는 공급사 관리 › 정산 방식에서 바꿔요.
              </p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
