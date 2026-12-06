// 매출 분석 그래프(2026-12-07): 막대 또는 선, 작년 같은 기간 겹쳐 보기. 라이브러리 없이 HTML 막대 + SVG 선(가볍게 — 그림자·필터·컨테이너 쿼리 없음).
// 막대(칸)를 가리키면(마우스·탭·키보드) 그 기간 금액과 전기·작년 대비를 말풍선으로 보여 줍니다. 색은 CSS(sales-analysis.css)라 다크 모드도 저절로.
import { useMemo, useRef, useState } from "react";
import { bucketLabel, changeRate, type AnalysisMetrics, type AnalysisUnit } from "@repo/shared/sales-analysis";
import { compactWon, won } from "./sales-admin-shared";
import { beforeData, type AnalysisCoverage, type AnalysisRow } from "./sales-analysis-types";

export type ChartMetric = "net" | "pay" | "refund" | "payCount";
export const CHART_METRICS: Array<{ key: ChartMetric; label: string }> = [
  { key: "net", label: "순매출" },
  { key: "pay", label: "결제" },
  { key: "refund", label: "환불" },
  { key: "payCount", label: "결제 건수" }
];

export function metricValue(metrics: AnalysisMetrics, metric: ChartMetric) {
  return metric === "payCount" ? metrics.payCount : metrics[metric];
}

export function formatMetric(value: number, metric: ChartMetric) {
  return metric === "payCount" ? `${value.toLocaleString("ko-KR")}건` : won(value);
}

const axisValue = (value: number, metric: ChartMetric) => (metric === "payCount" ? Math.round(value).toLocaleString("ko-KR") : compactWon(value));

const NICE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10];
/** 눈금 맨 위 = 눈금 4칸 × 보기 좋은 칸 크기(1 · 1.5 · 2 · 2.5 · 3 · 4 · 5 · 6 · 7.5 · 8 × 10ⁿ) — 위 빈칸이 크지 않게(2,700만 → 3,000만). 건수는 칸 크기를 정수로. */
export function niceMax(value: number, integer = false) {
  if (!(value > 0)) return integer ? 4 : 1;
  const raw = value / 4;
  const exponent = Math.pow(10, Math.floor(Math.log10(raw)));
  let step = NICE_STEPS.map((nice) => nice * exponent).find((nice) => nice >= raw - 1e-9) ?? 10 * exponent;
  if (integer) step = Math.max(1, Math.ceil(step));
  return step * 4;
}

/** 그래프 아래 짧은 이름: 일 12/07 · 주 12/01(시작일) · 월 26.12 */
function axisLabel(row: AnalysisRow, unit: AnalysisUnit) {
  if (unit === "month") return `${row.key.slice(2, 4)}.${row.key.slice(5, 7)}`;
  const date = unit === "week" ? row.key : row.start;
  return `${date.slice(5, 7)}/${date.slice(8, 10)}`;
}

function rateText(now: number, before: number | null | undefined, coverage?: AnalysisCoverage) {
  if (before === null || before === undefined || coverage === "none") return "자료 없음";
  const rate = changeRate(now, before);
  const partial = coverage === "partial" ? " · 일부 자료" : "";
  if (rate === null) return (now > 0 ? "이전 0 → 새로 생김" : "변화 없음") + partial;
  return `${rate > 0 ? "▲" : rate < 0 ? "▼" : "−"} ${Math.abs(rate)}%${partial}`;
}

export function GrowthChart({ rows, unit, metric, type, showLastYear, first, today }: {
  rows: AnalysisRow[];
  unit: AnalysisUnit;
  metric: ChartMetric;
  type: "bar" | "line";
  showLastYear: boolean;
  /** 자료가 시작된 날(그 앞 묶음은 '자료 없음') */
  first: string | null;
  /** 오늘(한국 날짜) — 오늘이 든 묶음은 아직 끝나지 않아 연한 색 */
  today?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  // 휴대폰은 누른 직후 마우스가 떠난 것처럼 알려 말풍선이 바로 닫히므로, 누른 직후의 떠남은 무시합니다(판매 현황 막대와 같음).
  const touchedAt = useRef(0);
  const points = useMemo(() => rows.map((row) => ({
    row,
    live: row.partial || (today !== undefined && row.end >= today),
    missing: beforeData(row, first),
    value: metricValue(row.metrics, metric),
    previous: row.previous ? metricValue(row.previous, metric) : null,
    lastYear: row.lastYear ? metricValue(row.lastYear, metric) : null
  })), [rows, metric, first, today]);
  const lastYearShown = showLastYear && points.some((point) => point.lastYear !== null);
  const max = niceMax(Math.max(0, ...points.map((point) => point.value), ...(lastYearShown ? points.map((point) => point.lastYear ?? 0) : [])), metric === "payCount");
  const count = Math.max(1, points.length);
  const pct = (value: number) => Math.max(0, Math.min(100, (value / max) * 100));
  const x = (index: number) => ((index + 0.5) / count) * 100;
  const y = (value: number) => 100 - pct(value);
  // 선: 자료가 없는 묶음은 건너뜀(선을 끊음)
  const segments = (pick: (point: (typeof points)[number]) => number | null) => {
    const list: string[] = [];
    let current: string[] = [];
    points.forEach((point, index) => {
      const value = pick(point);
      if (value === null) {
        if (current.length) list.push(current.join(" "));
        current = [];
        return;
      }
      current.push(`${x(index).toFixed(3)},${y(value).toFixed(3)}`);
    });
    if (current.length) list.push(current.join(" "));
    return list;
  };
  const mainLines = type === "line" ? segments((point) => (point.missing ? null : point.value)) : [];
  const lastYearLines = type === "line" && lastYearShown ? segments((point) => point.lastYear) : [];
  // 이름은 최대 7개만(좁은 화면은 그 절반 — .is-minor를 숨김)
  const labelEvery = Math.max(1, Math.ceil(count / 7));
  const activePoint = active !== null ? points[active] : null;
  const tipPosition = active === null ? 50 : x(active);
  const tipAlign = tipPosition < 20 ? "start" : tipPosition > 80 ? "end" : "center";
  const metricLabel = CHART_METRICS.find((item) => item.key === metric)?.label ?? "";
  const ticks = [1, 0.75, 0.5, 0.25, 0];
  const anyPartial = points.some((point) => point.live);
  return (
    <div className={`sa-an-chart is-${type}`}>
      <div className="sa-an-chart-frame">
        <div className="sa-an-chart-axis" aria-hidden="true">
          {ticks.map((tick) => <span key={tick} style={{ top: `${(1 - tick) * 100}%` }}>{axisValue(max * tick, metric)}</span>)}
        </div>
        <div
          className="sa-an-chart-plot"
          onTouchStart={() => { touchedAt.current = Date.now(); }}
          onMouseLeave={() => { if (Date.now() - touchedAt.current > 1000) setActive(null); }}
        >
          {ticks.map((tick) => <i key={tick} className="sa-an-grid" style={{ top: `${(1 - tick) * 100}%` }} aria-hidden="true" />)}
          {type === "line" && (
            <svg className="sa-an-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {lastYearLines.map((line, index) => <polyline key={`ly-${index}`} className="sa-an-line is-last-year" points={line} />)}
              {mainLines.map((line, index) => <polyline key={`m-${index}`} className="sa-an-line" points={line} />)}
            </svg>
          )}
          <div className="sa-an-cols">
            {points.map((point, index) => {
              const label = bucketLabel(point.row, unit);
              return (
                <button
                  type="button"
                  key={point.row.key}
                  className={`sa-an-col${active === index ? " is-active" : ""}${point.live ? " is-partial" : ""}${point.missing ? " is-missing" : ""}`}
                  aria-label={point.missing ? `${label} 자료 없음` : `${label} ${metricLabel} ${formatMetric(point.value, metric)}, 전기 대비 ${rateText(point.value, point.previous, point.row.previousCoverage)}, 작년 대비 ${rateText(point.value, point.lastYear, point.row.lastYearCoverage)}`}
                  onMouseEnter={() => setActive(index)}
                  onFocus={() => setActive(index)}
                  onBlur={() => setActive((current) => (current === index ? null : current))}
                  onClick={() => setActive(index)}
                >
                  {type === "bar" ? (
                    <>
                      {lastYearShown && point.lastYear !== null && <i className="sa-an-bar is-last-year" style={{ height: `${pct(point.lastYear)}%` }} />}
                      {!point.missing && <i className="sa-an-bar" style={{ height: `${point.value > 0 ? Math.max(1.5, pct(point.value)) : 0}%` }} />}
                    </>
                  ) : (
                    !point.missing && <i className="sa-an-dot" style={{ bottom: `${pct(point.value)}%` }} />
                  )}
                </button>
              );
            })}
          </div>
          {activePoint && (
            <div className={`sa-an-tip is-${tipAlign}`} style={{ left: `${tipPosition}%` }} role="status">
              <span>{bucketLabel(activePoint.row, unit)}{today !== undefined && activePoint.row.end >= today ? " · 지금까지" : activePoint.row.partial ? " · 일부 기간" : ""}</span>
              {activePoint.missing ? <strong>자료 없음</strong> : <strong>{formatMetric(activePoint.value, metric)}</strong>}
              {!activePoint.missing && (
                <small>
                  전기 대비 {rateText(activePoint.value, activePoint.previous, activePoint.row.previousCoverage)}
                  <br />
                  작년 {activePoint.lastYear === null ? "자료 없음" : `${formatMetric(activePoint.lastYear, metric)} · ${rateText(activePoint.value, activePoint.lastYear, activePoint.row.lastYearCoverage)}`}
                </small>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="sa-an-chart-x" aria-hidden="true">
        {points.map((point, index) => {
          if (index % labelEvery !== 0 && index !== count - 1) return null;
          if (index === count - 1 && index % labelEvery !== 0 && count - 1 - Math.floor((count - 1) / labelEvery) * labelEvery < labelEvery / 2) return null;
          // 마지막 묶음(이번 달·오늘)은 좁은 화면에서도 늘 보이게
          const minor = index !== count - 1 && Math.floor(index / labelEvery) % 2 === 1;
          return <span key={point.row.key} className={minor ? "is-minor" : undefined} style={{ left: `${x(index)}%` }}>{axisLabel(point.row, unit)}</span>;
        })}
      </div>
      <div className="sa-an-legend">
        <span><i className="is-current" aria-hidden="true" /> 고른 기간 {metricLabel}</span>
        {lastYearShown && <span><i className="is-last-year" aria-hidden="true" /> 작년 같은 기간</span>}
        {anyPartial && <span><i className="is-partial" aria-hidden="true" /> 일부 기간(지금까지·기간 경계)</span>}
      </div>
    </div>
  );
}
