// 관리자 > 매출 분석(2026-12-07 관리자 요청 — cafe24 '매출 분석' 화면 캡처와 함께 "통계 메뉴에 하나 더 — 월별·일별·지정 기간별로, 막대 그래프도
// 선 그래프도 좋고, 작년 대비·전월 대비 이 쇼핑몰이 성장하는지 떨어지는지 정확하게 보고 싶다. 상품을 더 넣어야 하는지, 공급사를 더 넣어야 하는지,
// 상품을 더 싸게 해야 하는지 데이터를 보는 곳"):
// - 일별·주별·월별 + 기간 단추(7일·30일·90일 / 8·12·26·52주 / 6·12·24개월·올해) + 직접 고르기(날짜 · 시작월~종료월)
// - 숫자 카드(순매출·결제·환불·마진) — 바로 앞 같은 길이 기간·작년 같은 기간 대비
// - 그래프(막대/선 · 순매출·결제·환불·결제 건수 · 작년 같은 기간 겹쳐 보기) · 증감추이(마지막 기간 ↔ 바로 앞 기간 ↔ 작년) · 기간별 표(합계)
// - 방향 잡기: 매출처·상품·공급사·가격·마진·취소·반품 지표와 숫자 규칙으로 고른 참고 문구(@repo/shared/sales-analysis analysisHints)
// 금액은 판매 현황과 같은 규칙(결제 = 매출 + 배송비 · 환불 = 취소·반품 · 순매출 = 발주오라 실매출). 주문은 '주문 동기화'로 들어온 것까지입니다.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, BarChart3, CalendarDays, Info, Lightbulb, LineChart, TrendingDown, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { monthRange, seoulDateKey } from "@repo/shared/supplier-portal";
import {
  ANALYSIS_PRESETS,
  ANALYSIS_UNITS,
  ANALYSIS_UNIT_LABELS,
  DEFAULT_ANALYSIS_PRESET,
  analysisHints,
  analysisPresetRange,
  averageUnitPrice,
  bucketLabel,
  changeRate,
  marginRate,
  ratePercent,
  topShare,
  type AnalysisHint,
  type AnalysisMetrics,
  type AnalysisPreset,
  type AnalysisUnit
} from "@repo/shared/sales-analysis";
import { apiFetch } from "@/lib/api";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { SalesSyncCard, formatDateTime, readData, won } from "./sales-admin-shared";
import { CHART_METRICS, GrowthChart, type ChartMetric } from "./sales-analysis-chart";
import { beforeData, type AnalysisCoverage, type AnalysisRow, type SalesAnalysisData } from "./sales-analysis-types";
import "./sales-admin.css";
import "./sales-analysis.css";

const UNIT_KEY = "doogo:sales-analysis-unit";
const count = (value: number) => value.toLocaleString("ko-KR");

function readUnit(): AnalysisUnit {
  try {
    const value = window.localStorage.getItem(UNIT_KEY);
    return value === "day" || value === "week" || value === "month" ? value : "month";
  } catch {
    return "month";
  }
}

function writeUnit(unit: AnalysisUnit) {
  try { window.localStorage.setItem(UNIT_KEY, unit); } catch { /* 기억만 못 함 */ }
}

const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const spanText = (span: { start: string; end: string }) => (span.start === span.end ? span.start : span.start.slice(0, 4) === span.end.slice(0, 4) ? `${span.start} ~ ${span.end.slice(5)}` : `${span.start} ~ ${span.end}`);

/** 증감 표시: ▲ 늘었음(초록) · ▼ 줄었음(빨강) — 환불처럼 늘면 나쁜 숫자는 inverse */
export function ChangeBadge({ now, before, label, coverage, inverse = false, live = false }: { now: number; before: number | null | undefined; label: string; coverage?: AnalysisCoverage; inverse?: boolean; /** 아직 끝나지 않은 오늘(일별) — 전날 하루 전체와 견주므로 색 없이 참고만 */ live?: boolean }) {
  if (before === null || before === undefined || coverage === "none") return <span className="sa-an-change is-none">{label ? `${label} ` : ""}자료 없음</span>;
  const rate = changeRate(now, before);
  const isPartial = coverage === "partial" || live;
  const partial = coverage === "partial" ? " · 일부 자료" : "";
  const prefix = label ? `${label} ` : "";
  if (rate === null) return <span className="sa-an-change is-none">{prefix}{now > 0 ? "이전 0 → 새로 생김" : "변화 없음"}{partial}</span>;
  // 견줄 기간이 자료 중간부터면(첫 판매 줄이 그 기간 안) 늘었다·줄었다 색을 쓰지 않습니다 — 숫자는 참고로만
  const tone = isPartial ? "partial" : rate === 0 ? "flat" : (rate > 0) !== inverse ? "good" : "bad";
  return <span className={`sa-an-change is-${tone}`} title={live ? "오늘은 아직 끝나지 않아 적게 보일 수 있어요(참고용)" : isPartial ? "견줄 기간의 주문 자료가 중간부터만 있어 참고용이에요" : undefined}>{prefix}{`${rate > 0 ? "▲" : rate < 0 ? "▼" : "−"}\u00a0${Math.abs(rate)}%`}{partial}</span>;
}

function KpiCard({ label, value, sub, pick, totals, inverse = false }: {
  label: string;
  value: string;
  sub?: ReactNode;
  pick: (metrics: AnalysisMetrics) => number;
  totals: NonNullable<SalesAnalysisData["totals"]>;
  inverse?: boolean;
}) {
  const now = pick(totals.current);
  return (
    <div className="sa-an-kpi">
      <span>{label}</span>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
      <div className="sa-an-kpi-changes">
        <ChangeBadge label="이전 같은 기간" now={now} before={totals.previous ? pick(totals.previous) : null} coverage={totals.previousCoverage} inverse={inverse} />
        <ChangeBadge label="작년 같은 기간" now={now} before={totals.lastYear ? pick(totals.lastYear) : null} coverage={totals.lastYearCoverage} inverse={inverse} />
      </div>
    </div>
  );
}

const HINT_ICONS: Record<AnalysisHint["tone"], ReactNode> = {
  up: <TrendingUp size={18} aria-hidden="true" />,
  down: <TrendingDown size={18} aria-hidden="true" />,
  warn: <AlertTriangle size={18} aria-hidden="true" />,
  info: <Lightbulb size={18} aria-hidden="true" />
};

/** 마지막 기간 이름: 오늘이 든 기간이면 '이번 달/이번 주/오늘', 아니면 날짜 */
function periodNames(row: AnalysisRow, unit: AnalysisUnit, today: string) {
  const current = (row.start <= today && row.end >= today) || (row.partial && row.end === today);
  if (!current) return { now: bucketLabel(row, unit), previous: "바로 앞 기간", lastYear: "작년 같은 기간" };
  if (unit === "day") return { now: "오늘(지금까지)", previous: "전날", lastYear: "작년 같은 날" };
  if (unit === "week") return { now: row.partial ? "이번 주(지금까지)" : "이번 주", previous: row.partial ? "지난주 같은 요일까지" : "지난주", lastYear: "작년 같은 주" };
  return { now: row.partial ? "이번 달(지금까지)" : "이번 달", previous: row.partial ? "지난달 같은 날짜까지" : "지난달", lastYear: "작년 같은 달" };
}

function TrendCard({ row, unit, today }: { row: AnalysisRow; unit: AnalysisUnit; today: string }) {
  const names = periodNames(row, unit, today);
  const live = unit === "day" && row.key === today;
  const lines: Array<{ label: string; span: string; metrics: AnalysisMetrics | null; coverage?: AnalysisCoverage }> = [
    { label: names.now, span: row.start === row.end ? row.start : `${row.start} ~ ${row.end}`, metrics: row.metrics },
    { label: names.previous, span: row.previousSpan ? spanText(row.previousSpan) : "", metrics: row.previous ?? null, coverage: row.previousCoverage },
    { label: names.lastYear, span: row.lastYearSpan ? spanText(row.lastYearSpan) : "", metrics: row.lastYear ?? null, coverage: row.lastYearCoverage }
  ];
  const cell = (metrics: AnalysisMetrics | null, pick: (value: AnalysisMetrics) => number, countOf?: (value: AnalysisMetrics) => number) => metrics
    ? <><b>{won(pick(metrics))}</b>{countOf && <small>{count(countOf(metrics))}건</small>}</>
    : <span className="sa-an-none">자료 없음</span>;
  return (
    <section className="admin-card sa-an-trend">
      <div className="card-heading"><Icon3D name="chart-increasing" tone="page" size="sm" className="card-heading-3d" /><div><h2>증감추이</h2><p>마지막 기간을 바로 앞 기간·작년 같은 기간과 같은 날짜만큼 견줘요</p></div></div>
      <div className="sa-an-trend-table" role="table" aria-label="증감추이">
        <div className="sa-an-trend-row is-head" role="row"><span role="columnheader">기간</span><span role="columnheader">결제합계</span><span role="columnheader">환불합계</span><span role="columnheader">순매출</span></div>
        {lines.map((line, index) => (
          <div className={`sa-an-trend-row${index === 0 ? " is-now" : ""}`} role="row" key={line.label}>
            <span role="cell" className="sa-an-trend-name"><strong>{line.label}</strong><small>{line.span}{line.coverage === "partial" ? " · 일부 자료" : ""}</small></span>
            <span role="cell">{cell(line.metrics, (value) => value.pay, (value) => value.payCount)}</span>
            <span role="cell">{cell(line.metrics, (value) => value.refund, (value) => value.refundCount)}</span>
            <span role="cell" className="sa-an-trend-net">{cell(line.metrics, (value) => value.net)}</span>
          </div>
        ))}
        {[{ label: unit === "month" ? "전월 대비" : unit === "week" ? "전주 대비" : "전일 대비", before: row.previous, coverage: row.previousCoverage }, { label: "작년 대비", before: row.lastYear, coverage: row.lastYearCoverage }].map((item) => (
          <div className="sa-an-trend-row is-rate" role="row" key={item.label}>
            <span role="cell" className="sa-an-trend-name"><strong>{item.label}</strong></span>
            <span role="cell"><ChangeBadge label="" now={row.metrics.pay} before={item.before?.pay ?? null} coverage={item.coverage} live={live} /></span>
            <span role="cell"><ChangeBadge label="" now={row.metrics.refund} before={item.before?.refund ?? null} coverage={item.coverage} inverse live={live} /></span>
            <span role="cell" className="sa-an-trend-net"><ChangeBadge label="" now={row.metrics.net} before={item.before?.net ?? null} coverage={item.coverage} live={live} /></span>
          </div>
        ))}
      </div>
      {live && <p className="sa-an-foot">오늘은 아직 끝나지 않아(마지막 주문 동기화까지) 전날·작년 같은 날 하루 전체보다 적게 보일 수 있어요. 증감은 회색으로 참고만 해 주세요.</p>}
    </section>
  );
}

function PeriodTable({ data }: { data: SalesAnalysisData }) {
  const rows = [...data.rows].reverse();
  const first = data.coverage.first;
  const totals = data.totals;
  return (
    <section className="admin-card sa-an-table-card">
      <div className="card-heading"><Icon3D name="calendar" tone="page" size="sm" className="card-heading-3d" /><div><h2>{ANALYSIS_UNIT_LABELS[data.unit]} 매출</h2><p>최근 기간부터 · 결제 − 환불 = 순매출</p></div></div>
      <div className="sa-an-table" role="table" aria-label={`${ANALYSIS_UNIT_LABELS[data.unit]} 매출`}>
        <div className="sa-an-table-row is-head" role="row">
          <span role="columnheader">기간</span><span role="columnheader">결제합계</span><span role="columnheader">환불합계</span><span role="columnheader">순매출</span><span role="columnheader">{data.unit === "month" ? "전월 대비" : data.unit === "week" ? "전주 대비" : "전일 대비"}</span><span role="columnheader">작년 대비</span>
        </div>
        {rows.map((row) => {
          const missing = beforeData(row, first);
          return (
            <div className={`sa-an-table-row${missing ? " is-missing" : ""}`} role="row" key={row.key}>
              <span role="cell" className="sa-an-cell-period"><strong>{bucketLabel(row, data.unit)}</strong>{row.end >= data.today ? <em>지금까지</em> : row.partial && <em>일부</em>}</span>
              {missing ? (
                <span role="cell" className="sa-an-cell-missing">자료 없음(주문을 불러오기 전 기간)</span>
              ) : (
                <>
                  <span role="cell" className="sa-an-cell-pay" data-label="결제"><b>{won(row.metrics.pay)}</b><small>{count(row.metrics.payCount)}건</small></span>
                  <span role="cell" className="sa-an-cell-refund" data-label="환불"><b>{won(row.metrics.refund)}</b><small>{count(row.metrics.refundCount)}건</small></span>
                  <span role="cell" className="sa-an-cell-net" data-label="순매출"><b>{won(row.metrics.net)}</b></span>
                  <span role="cell" className="sa-an-cell-rate"><ChangeBadge label={data.unit === "month" ? "전월" : data.unit === "week" ? "전주" : "전일"} now={row.metrics.net} before={row.previous?.net ?? null} coverage={row.previousCoverage} live={data.unit === "day" && row.key === data.today} /></span>
                  <span role="cell" className="sa-an-cell-rate"><ChangeBadge label="작년" now={row.metrics.net} before={row.lastYear?.net ?? null} coverage={row.lastYearCoverage} live={data.unit === "day" && row.key === data.today} /></span>
                </>
              )}
            </div>
          );
        })}
        {totals && (
          <div className="sa-an-table-row is-total" role="row">
            <span role="cell" className="sa-an-cell-period"><strong>합계</strong></span>
            <span role="cell" className="sa-an-cell-pay" data-label="결제"><b>{won(totals.current.pay)}</b><small>{count(totals.current.payCount)}건</small></span>
            <span role="cell" className="sa-an-cell-refund" data-label="환불"><b>{won(totals.current.refund)}</b><small>{count(totals.current.refundCount)}건</small></span>
            <span role="cell" className="sa-an-cell-net" data-label="순매출"><b>{won(totals.current.net)}</b></span>
            <span role="cell" className="sa-an-cell-rate"><ChangeBadge label="이전" now={totals.current.net} before={totals.previous?.net ?? null} coverage={totals.previousCoverage} /></span>
            <span role="cell" className="sa-an-cell-rate"><ChangeBadge label="작년" now={totals.current.net} before={totals.lastYear?.net ?? null} coverage={totals.lastYearCoverage} /></span>
          </div>
        )}
      </div>
    </section>
  );
}

function StatTile({ label, value, sub, change }: { label: string; value: string; sub?: string; change?: ReactNode }) {
  return (
    <div className="sa-an-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
      {change}
    </div>
  );
}

/** %p 차이 표시(마진율·취소·반품율) */
function PointChange({ now, before, inverse = false, partial = false }: { now: number | null; before: number | null; inverse?: boolean; partial?: boolean }) {
  if (now === null || before === null) return <span className="sa-an-change is-none">이전 자료 없음</span>;
  const diff = Math.round((now - before) * 10) / 10;
  const tone = partial ? "partial" : diff === 0 ? "flat" : (diff > 0) !== inverse ? "good" : "bad";
  return <span className={`sa-an-change is-${tone}`}>이전보다 {`${diff > 0 ? "▲" : diff < 0 ? "▼" : "−"}\u00a0${Math.abs(diff)}%p`}{partial ? " · 일부 자료" : ""}</span>;
}

function DirectionCard({ data }: { data: SalesAnalysisData }) {
  const snapshots = data.snapshots;
  const catalog = data.catalog ?? null;
  const previousCoverage = data.totals?.previousCoverage;
  const hints = useMemo(() => (snapshots ? analysisHints({
    current: snapshots.current,
    previous: snapshots.previous,
    lastYear: data.totals?.lastYear ?? null,
    catalog,
    previousPartial: data.totals?.previousCoverage === "partial",
    lastYearPartial: data.totals?.lastYearCoverage === "partial"
  }) : []), [snapshots, data.totals, catalog]);
  if (!snapshots) return null;
  const { current, previous } = snapshots;
  const priceNow = averageUnitPrice(current);
  const priceBefore = previous ? averageUnitPrice(previous) : null;
  const perBuyerNow = current.buyers > 0 ? Math.round(current.metrics.net / current.buyers) : null;
  const perBuyerBefore = previous && previous.buyers > 0 ? Math.round(previous.metrics.net / previous.buyers) : null;
  const marginNow = marginRate(current.metrics);
  const marginBefore = previous ? marginRate(previous.metrics) : null;
  const refundNow = ratePercent(current.metrics.refund, current.metrics.pay);
  const refundBefore = previous ? ratePercent(previous.metrics.refund, previous.metrics.pay) : null;
  const share = topShare(current);
  const soldRate = catalog && catalog.visible > 0 ? ratePercent(catalog.soldVisible, catalog.visible) : null;
  const firstPeriod = data.coverage.first !== null && data.coverage.first >= data.from;
  const rows = [...data.rows].reverse().filter((row) => !beforeData(row, data.coverage.first));
  return (
    <section className="admin-card sa-an-direction">
      <div className="card-heading"><Icon3D name="sparkles" tone="page" size="sm" className="card-heading-3d" /><div><h2>방향 잡기 — 상품·공급사·가격</h2><p>고른 기간을 바로 앞 같은 길이 기간({data.totals ? spanText(data.totals.previousSpan) : "-"})과 견줘요</p></div></div>
      <div className="sa-an-stats">
        <StatTile label="주문한 매출처" value={`${count(current.buyers)}곳`} sub={`처음 주문 ${count(current.newBuyers)}곳`} change={<ChangeBadge label="이전" now={current.buyers} before={previous?.buyers ?? null} coverage={previousCoverage} />} />
        <StatTile label="매출처 한 곳당 순매출" value={perBuyerNow === null ? "-" : won(perBuyerNow)} change={<ChangeBadge label="이전" now={perBuyerNow ?? 0} before={perBuyerBefore} coverage={previousCoverage} />} />
        <StatTile label="판매된 상품" value={`${count(current.products)}개`} sub={`처음 팔림 ${count(current.newProducts)}개`} change={<ChangeBadge label="이전" now={current.products} before={previous?.products ?? null} coverage={previousCoverage} />} />
        <StatTile label="공개 상품 중 팔린 비율" value={soldRate === null ? "-" : `${soldRate}%`} sub={catalog ? `공개 ${count(catalog.visible)}개 중 ${count(catalog.soldVisible)}개` : undefined} />
        <StatTile label="판매가 있는 공급사" value={`${count(current.suppliers)}곳`} sub={share === null ? undefined : `상위 3곳 비중 ${share}%`} change={<ChangeBadge label="이전" now={current.suppliers} before={previous?.suppliers ?? null} coverage={previousCoverage} />} />
        <StatTile label="평균 판매 단가" value={priceNow === null ? "-" : won(priceNow)} sub="공급가 × 주문 수량 ÷ 주문 수량" change={<ChangeBadge label="이전" now={priceNow ?? 0} before={priceBefore} coverage={previousCoverage} />} />
        <StatTile label="마진율" value={marginNow === null ? "-" : `${marginNow}%`} sub="(순매출 − 실매입) ÷ 순매출" change={<PointChange now={marginNow} before={marginBefore} partial={previousCoverage === "partial"} />} />
        <StatTile label="취소·반품율" value={refundNow === null ? "-" : `${refundNow}%`} sub="환불 ÷ 결제" change={<PointChange now={refundNow} before={refundBefore} inverse partial={previousCoverage === "partial"} />} />
      </div>
      {hints.length > 0 && (
        <ul className="sa-an-hints">
          {hints.map((hint) => (
            <li key={hint.key} className={`is-${hint.tone}`}>
              {HINT_ICONS[hint.tone]}
              <div><strong>{hint.title}</strong><p>{hint.text}</p></div>
            </li>
          ))}
        </ul>
      )}
      <p className="sa-an-foot">숫자 규칙으로 고른 참고 안내예요. 실제 판단은 매출처·공급사 사정과 함께 봐 주세요.{firstPeriod ? " 자료가 이 기간 안에서 시작돼 '처음 주문·처음 팔림'이 많게 보일 수 있어요." : ""}</p>
      {rows.length > 1 && (
        <details className="sa-an-indicators">
          <summary>기간별 지표 보기</summary>
          <div className="sa-an-indicator-scroll">
            <table>
              <thead><tr><th>기간</th><th>매출처(처음)</th><th>판매 상품(처음)</th><th>공급사</th><th>상위 3곳 비중</th><th>평균 단가</th><th>마진율</th><th>취소·반품율</th></tr></thead>
              <tbody>
                {rows.map((row) => {
                  const indicators = row.indicators;
                  const price = indicators ? averageUnitPrice(indicators) : null;
                  const rowShare = indicators ? topShare({ topSuppliers: indicators.topSuppliers, metrics: row.metrics }) : null;
                  const rowMargin = marginRate(row.metrics);
                  const rowRefund = ratePercent(row.metrics.refund, row.metrics.pay);
                  return (
                    <tr key={row.key}>
                      <th scope="row">{bucketLabel(row, data.unit)}</th>
                      <td>{indicators ? `${count(indicators.buyers)}곳(${count(indicators.newBuyers)})` : "-"}</td>
                      <td>{indicators ? `${count(indicators.products)}개(${count(indicators.newProducts)})` : "-"}</td>
                      <td>{indicators ? `${count(indicators.suppliers)}곳` : "-"}</td>
                      <td>{rowShare === null ? "-" : `${rowShare}%`}</td>
                      <td>{price === null ? "-" : won(price)}</td>
                      <td>{rowMargin === null ? "-" : `${rowMargin}%`}</td>
                      <td>{rowRefund === null ? "-" : `${rowRefund}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

function MonthSelect({ value, onChange, label, years }: { value: string; onChange: (value: string) => void; label: string; years: number[] }) {
  const [year, month] = value.split("-");
  return (
    <span className="sa-an-month" role="group" aria-label={label}>
      <span>{label}</span>
      <select value={year} onChange={(event) => onChange(`${event.target.value}-${month}`)} aria-label={`${label} 연도`}>
        {years.map((item) => <option key={item} value={String(item)}>{item}년</option>)}
      </select>
      <select value={month} onChange={(event) => onChange(`${year}-${event.target.value}`)} aria-label={`${label} 월`}>
        {Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0")).map((item) => <option key={item} value={item}>{Number(item)}월</option>)}
      </select>
    </span>
  );
}

export function SalesAnalysisAdmin() {
  const today = seoulDateKey();
  const [unit, setUnit] = useState<AnalysisUnit>(readUnit);
  const [presets, setPresets] = useState<Record<AnalysisUnit, AnalysisPreset>>(() => ({ ...DEFAULT_ANALYSIS_PRESET }));
  const [custom, setCustom] = useState<Record<AnalysisUnit, { from: string; to: string }>>(() => ({
    day: analysisPresetRange("d30", today),
    week: analysisPresetRange("w12", today),
    month: analysisPresetRange("m12", today)
  }));
  const [metric, setMetric] = useState<ChartMetric>("net");
  const [chartType, setChartType] = useState<"bar" | "line">("bar");
  const [showLastYear, setShowLastYear] = useState(true);
  const [data, setData] = useState<SalesAnalysisData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const preset = presets[unit];
  const range = preset === "custom" ? custom[unit] : analysisPresetRange(preset, today);
  const years = useMemo(() => {
    const end = Number(today.slice(0, 4));
    return Array.from({ length: 4 }, (_, index) => end - 3 + index);
  }, [today]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await readData<SalesAnalysisData>(await apiFetch(`/baljuora/admin/sales/analysis?unit=${unit}&from=${range.from}&to=${range.to}`, { silent: true })));
    } catch (problem) {
      const message = problem instanceof Error ? problem.message : "매출 분석을 불러오지 못했습니다.";
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [unit, range.from, range.to]);

  useEffect(() => { void load(); }, [load]);

  const changeUnit = (next: AnalysisUnit) => {
    setUnit(next);
    writeUnit(next);
  };
  const setCustomRange = (next: { from: string; to: string }) => setCustom((value) => ({ ...value, [unit]: next }));
  const monthFrom = custom.month.from.slice(0, 7);
  const monthTo = custom.month.to.slice(0, 7);
  const setMonthRange = (start: string, end: string) => {
    const [a, b] = start <= end ? [start, end] : [end, start];
    const last = monthRange(b).end;
    setCustomRange({ from: `${a}-01`, to: last > today ? today : last });
  };

  const view = data && data.unit === unit ? data : null;
  const totals = view?.totals;
  const lastRow = view && view.rows.length > 0 ? view.rows[view.rows.length - 1] : null;
  const first = view?.coverage.first ?? null;
  const lastYearMissing = Boolean(totals && totals.lastYearCoverage === "none");
  const sync = view?.sync ?? null;
  return (
    <div className="sa-page sa-an-page">
      <div className="admin-page-heading">
        <div><span>ANALYSIS</span><h1>매출 분석</h1><p>일별·주별·월별 매출이 전월·작년보다 늘었는지 줄었는지 보고, 상품·공급사·가격 방향을 잡아요.</p></div>
      </div>

      <section className="admin-card sa-an-controls" aria-label="기간 고르기">
        <div className="sa-an-units" role="tablist" aria-label="묶음">
          {ANALYSIS_UNITS.map((item) => (
            <button key={item} type="button" role="tab" aria-selected={unit === item} className={unit === item ? "is-active" : ""} onClick={() => changeUnit(item)}>{ANALYSIS_UNIT_LABELS[item]} 매출</button>
          ))}
        </div>
        <div className="sa-period sa-an-presets" role="group" aria-label="기간">
          {ANALYSIS_PRESETS[unit].map((item) => (
            <button key={item.key} type="button" className={preset === item.key ? "is-active" : ""} aria-pressed={preset === item.key} onClick={() => setPresets((value) => ({ ...value, [unit]: item.key }))}>{item.label}</button>
          ))}
        </div>
        {preset === "custom" ? (
          unit === "month" ? (
            <div className="sa-an-custom">
              <MonthSelect label="시작월" value={monthFrom} years={years} onChange={(value) => setMonthRange(value, monthTo)} />
              <MonthSelect label="종료월" value={monthTo} years={years} onChange={(value) => setMonthRange(monthFrom, value)} />
            </div>
          ) : (
            <div className="sa-period-dates sa-an-custom">
              <input type="date" value={custom[unit].from} max={custom[unit].to} onChange={(event) => event.target.value && setCustomRange({ ...custom[unit], from: event.target.value })} aria-label="시작일" />
              <span>~</span>
              <input type="date" value={custom[unit].to} min={custom[unit].from} max={today} onChange={(event) => event.target.value && setCustomRange({ ...custom[unit], to: event.target.value })} aria-label="끝일" />
            </div>
          )
        ) : null}
        <p className="sa-an-range"><CalendarDays size={15} aria-hidden="true" /> {range.from} ~ {view ? view.to : range.to}{view && view.trimmed ? " · 기간이 길어 최근 것만" : ""}</p>
      </section>

      {view && view.hasData && (
        <div className="sa-an-notes">
          <p className="sa-notice"><Info size={15} aria-hidden="true" /><span>
            주문 자료 {first ?? "-"}부터 · 마지막 주문 동기화 {sync ? formatDateTime(sync.at) : "기록 없음"}
            {view.to < view.requestedTo ? ` — ${shortDate(view.requestedTo)} 주문은 아직 불러오지 않아 ${shortDate(view.to)}까지 보여 줘요. 운영 홈 '주문 동기화'를 누르면 채워져요.` : ""}
          </span></p>
          {lastYearMissing && (
            <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>작년 같은 기간 주문 자료가 DB센터에 없어 작년 대비가 비어 있어요. 아래 <a href="#sales-analysis-sync">발주오라에서 판매·매출처 불러오기</a>에서 기간을 <b>최근 24개월</b>로 골라 불러오면 작년 대비가 보여요(발주오라에 작년 주문이 있을 때).</span></p>
          )}
        </div>
      )}

      {error && !view ? (
        <section className="admin-card sa-empty"><AlertTriangle size={30} aria-hidden="true" /><strong>매출 분석을 불러오지 못했어요.</strong><p>{error}</p><button type="button" className="outline-button" onClick={() => void load()}>다시 불러오기</button></section>
      ) : !view ? (
        <div className="admin-loading inline"><div className="spinner" /><span>매출 분석을 불러오는 중…</span></div>
      ) : !view.hasData ? (
        <section className="admin-card sa-empty"><BarChart3 size={30} aria-hidden="true" /><strong>아직 불러온 주문이 없어요.</strong><p>아래 <b>발주오라에서 판매·매출처 불러오기</b>나 운영 홈 <b>주문 동기화</b>로 주문을 불러오면 매출 분석이 채워집니다.</p></section>
      ) : (
        <div className={`sa-stack ${loading ? "sa-dim" : ""}`}>
          {totals && (
            <div className="sa-an-kpis">
              <KpiCard label="순매출" value={won(totals.current.net)} sub={`${spanText({ start: view.from, end: view.to })}`} pick={(value) => value.net} totals={totals} />
              <KpiCard label="결제" value={won(totals.current.pay)} sub={`${count(totals.current.payCount)}건`} pick={(value) => value.pay} totals={totals} />
              <KpiCard label="환불(취소·반품)" value={won(totals.current.refund)} sub={`${count(totals.current.refundCount)}건 · 결제의 ${ratePercent(totals.current.refund, totals.current.pay) ?? 0}%`} pick={(value) => value.refund} totals={totals} inverse />
              <KpiCard label="마진" value={won(totals.current.net - totals.current.purchase)} sub={`마진율 ${marginRate(totals.current) ?? 0}% · 실매입 ${won(totals.current.purchase)}`} pick={(value) => value.net - value.purchase} totals={totals} />
            </div>
          )}

          <section className="admin-card sa-an-chart-card">
            <div className="card-heading"><Icon3D name="bar-chart" tone="page" size="sm" className="card-heading-3d" /><div><h2>통계 그래프</h2><p>{ANALYSIS_UNIT_LABELS[unit]} · 막대나 선을 가리키면 금액과 전기·작년 대비가 보여요</p></div></div>
            <div className="sa-an-chart-tools">
              <div className="sa-an-seg" role="group" aria-label="그래프 숫자">
                {CHART_METRICS.map((item) => <button key={item.key} type="button" className={metric === item.key ? "is-active" : ""} aria-pressed={metric === item.key} onClick={() => setMetric(item.key)}>{item.label}</button>)}
              </div>
              <div className="sa-an-seg" role="group" aria-label="그래프 모양">
                <button type="button" className={chartType === "bar" ? "is-active" : ""} aria-pressed={chartType === "bar"} onClick={() => setChartType("bar")}><BarChart3 size={15} aria-hidden="true" /> 막대</button>
                <button type="button" className={chartType === "line" ? "is-active" : ""} aria-pressed={chartType === "line"} onClick={() => setChartType("line")}><LineChart size={15} aria-hidden="true" /> 선</button>
              </div>
              <label className="sa-an-check"><input type="checkbox" checked={showLastYear} onChange={(event) => setShowLastYear(event.target.checked)} /> 작년 같은 기간 겹쳐 보기</label>
            </div>
            <GrowthChart rows={view.rows} unit={unit} metric={metric} type={chartType} showLastYear={showLastYear} first={first} today={view.today} />
          </section>

          {lastRow && !beforeData(lastRow, first) && <TrendCard row={lastRow} unit={unit} today={today} />}
          <PeriodTable data={view} />
          <DirectionCard data={view} />
          {view.basisText && <p className="sa-basis-note">금액 계산 기준: {view.basisText} — 판매 현황·발주오라 대시보드와 같은 기준이에요. 결제 = 매출 + 배송비, 환불 = 취소·반품, 순매출 = 결제 − 환불(발주오라 실매출).</p>}
        </div>
      )}

      <div id="sales-analysis-sync">
        <SalesSyncCard key={lastYearMissing ? "y24" : "y2"} sync={sync} onDone={() => void load()} compact monthOptions={[1, 2, 3, 6, 12, 24]} defaultMonths={lastYearMissing ? 24 : 2} />
      </div>
    </div>
  );
}

export default SalesAnalysisAdmin;
