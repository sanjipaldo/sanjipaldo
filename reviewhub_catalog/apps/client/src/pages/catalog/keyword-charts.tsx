// 키워드 분석 그래프(2026-12-19): 막대 대신 부드러운 곡선(단조 3차 곡선 — 값 사이를 튀지 않게 잇습니다).
// - TrendChart: 월별 추이(한 줄 또는 같은 눈금의 두 줄), 마우스·손가락을 올리면 세로선 + 말풍선, 아래 '표로 보기'
// - ShareBar: 성별·PC/모바일 나눔(두 칸, 칸 사이 2px 틈, 글자로 이름·비율)
// - AgeBars: 연령대 막대(한 색, 가장 많은 연령만 진하게)
// - SeasonStrip: 1~12월 검색이 많은 정도(한 색 밝기) + 많이 찾는 달·준비 시작·이번 달 표시
// 색은 dataviz 기본 팔레트(파랑 #257de0 · 주황 #f47230 · 분홍 #e8578f)를 쓰고 색약 구별 계산을 통과한 조합만 씁니다.
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export type ChartSeries = { key: string; label: string; tone: "search" | "click"; values: Array<number | null>; area?: boolean };

// 단조 3차 곡선(Fritsch–Carlson): 오르내림이 바뀌는 곳에서 곡선이 값을 넘어 튀지 않습니다.
export function monotonePath(points: Array<[number, number]>): string {
  const n = points.length;
  if (n === 0) return "";
  const fmt = (value: number) => Math.round(value * 10) / 10;
  if (n === 1) return `M${fmt(points[0][0])},${fmt(points[0][1])}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let index = 0; index < n - 1; index += 1) {
    dx[index] = points[index + 1][0] - points[index][0];
    slope[index] = dx[index] === 0 ? 0 : (points[index + 1][1] - points[index][1]) / dx[index];
  }
  const tangent: number[] = new Array(n).fill(0);
  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];
  for (let index = 1; index < n - 1; index += 1) {
    tangent[index] = slope[index - 1] * slope[index] <= 0 ? 0 : (slope[index - 1] + slope[index]) / 2;
  }
  for (let index = 0; index < n - 1; index += 1) {
    if (slope[index] === 0) {
      tangent[index] = 0;
      tangent[index + 1] = 0;
      continue;
    }
    const a = tangent[index] / slope[index];
    const b = tangent[index + 1] / slope[index];
    const sum = a * a + b * b;
    if (sum > 9) {
      const tau = 3 / Math.sqrt(sum);
      tangent[index] = tau * a * slope[index];
      tangent[index + 1] = tau * b * slope[index];
    }
  }
  let path = `M${fmt(points[0][0])},${fmt(points[0][1])}`;
  for (let index = 0; index < n - 1; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[index + 1];
    const step = dx[index] / 3;
    path += `C${fmt(x0 + step)},${fmt(y0 + tangent[index] * step)},${fmt(x1 - step)},${fmt(y1 - tangent[index + 1] * step)},${fmt(x1)},${fmt(y1)}`;
  }
  return path;
}

// 보기 좋은 눈금 최댓값(× 10^n) — 4칸으로 나눈 눈금도 딱 떨어지는 수만(지수 100이면 120 → 30·60·90·120)
const NICE_STEPS = [1, 1.2, 1.6, 2, 2.4, 2.8, 3.2, 4, 4.8, 6, 8, 10];
export function niceCeil(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const unit = value / power;
  const nice = NICE_STEPS.find((step) => unit <= step + 1e-9) ?? 10;
  return Math.round(nice * power * 1e6) / 1e6;
}

// 세로 눈금 5개(0 포함) — 값보다 8% 위까지, 작은 수는 눈금이 정수가 되게 4의 배수로
export function chartTicks(maxValue: number) {
  let max = niceCeil(Math.max(maxValue, 1) * 1.08);
  if (max < 40 && max % 4 !== 0) max = Math.ceil(max / 4) * 4;
  return { max, ticks: [0, max / 4, max / 2, (max * 3) / 4, max] };
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(260, Math.round(element.clientWidth)));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

type TrendChartProps = {
  labels: string[];
  tickLabel?: (label: string, index: number) => string;
  series: ChartSeries[];
  format: (value: number) => string;
  ariaLabel: string;
  height?: number;
  // 표로 보기 머리 이름
  tableHead?: string;
  highlightIndex?: number | null;
};

export function TrendChart({ labels, tickLabel, series, format, ariaLabel, height = 260, tableHead = "달", highlightIndex = null }: TrendChartProps) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gradientId = `kw-fill-${useId().replace(/:/g, "")}`;
  const margin = { top: 16, right: 14, bottom: 30, left: width < 420 ? 44 : 56 };
  const plotWidth = Math.max(10, width - margin.left - margin.right);
  const plotHeight = height - margin.top - margin.bottom;
  const all = series.flatMap((item) => item.values.filter((value): value is number => typeof value === "number"));
  const { max, ticks } = chartTicks(Math.max(...all, 1));
  const count = labels.length;
  const x = (index: number) => margin.left + (count <= 1 ? plotWidth / 2 : (plotWidth * index) / (count - 1));
  const y = (value: number) => margin.top + plotHeight - (plotHeight * value) / max;
  // 곡선(점 36개 남짓이라 그릴 때마다 계산해도 가벼움)
  const paths = series.map((item) => {
    const points = item.values.map((value, index) => (typeof value === "number" ? [x(index), y(value)] as [number, number] : null)).filter((point): point is [number, number] => point !== null);
    const line = monotonePath(points);
    const area = item.area && points.length > 1 ? `${line}L${points[points.length - 1][0]},${margin.top + plotHeight}L${points[0][0]},${margin.top + plotHeight}Z` : null;
    return { key: item.key, tone: item.tone, line, area };
  });
  // 눈금 글자: 좁으면 몇 칸 건너 하나씩
  const every = Math.max(1, Math.ceil(count / Math.max(3, Math.floor(plotWidth / 54))));
  const pick = (event: ReactPointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / Math.max(1, box.width);
    setActive(Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1)))));
  };
  const tooltipIndex = active;
  const tooltipLeft = tooltipIndex === null ? 0 : Math.min(Math.max(x(tooltipIndex) - 80, 4), width - 164);
  return (
    <div className="kw-chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={ariaLabel} className="kw-chart-svg">
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" className="kw-fill-top" />
            <stop offset="100%" className="kw-fill-bottom" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="kw-grid" x1={margin.left} x2={margin.left + plotWidth} y1={y(tick)} y2={y(tick)} />
            <text className="kw-tick" x={margin.left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">{format(tick)}</text>
          </g>
        ))}
        {labels.map((label, index) => (index % every === 0 || index === count - 1) && (index === count - 1 || count - 1 - index >= every / 2) ? (
          <text key={label} className="kw-tick" x={x(index)} y={height - 9} textAnchor="middle">{tickLabel ? tickLabel(label, index) : label}</text>
        ) : null)}
        {highlightIndex !== null && highlightIndex >= 0 && highlightIndex < count && (
          <line className="kw-highlight" x1={x(highlightIndex)} x2={x(highlightIndex)} y1={margin.top} y2={margin.top + plotHeight} />
        )}
        {paths.map((path) => path.area && <path key={`${path.key}-area`} d={path.area} fill={`url(#${gradientId})`} />)}
        {paths.map((path) => <path key={path.key} d={path.line} className={`kw-line is-${path.tone}${path.tone === "click" ? " is-dashed" : ""}`} fill="none" />)}
        {tooltipIndex !== null && (
          <g>
            <line className="kw-crosshair" x1={x(tooltipIndex)} x2={x(tooltipIndex)} y1={margin.top} y2={margin.top + plotHeight} />
            {series.map((item) => {
              const value = item.values[tooltipIndex];
              return typeof value === "number" ? <circle key={item.key} className={`kw-dot is-${item.tone}`} cx={x(tooltipIndex)} cy={y(value)} r={5} /> : null;
            })}
          </g>
        )}
        <rect
          className="kw-hit"
          x={margin.left - 8}
          y={margin.top}
          width={plotWidth + 16}
          height={plotHeight}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
        />
      </svg>
      {tooltipIndex !== null && (
        <div className="kw-tooltip" style={{ left: tooltipLeft }} role="status">
          <strong>{labels[tooltipIndex]}</strong>
          {series.map((item) => {
            const value = item.values[tooltipIndex];
            return <span key={item.key}><i className={`kw-swatch is-${item.tone}`} aria-hidden="true" />{item.label} <b>{typeof value === "number" ? format(value) : "-"}</b></span>;
          })}
        </div>
      )}
      <details className="kw-table">
        <summary>표로 보기</summary>
        <div className="kw-table-scroll">
          <table>
            <thead><tr><th scope="col">{tableHead}</th>{series.map((item) => <th key={item.key} scope="col">{item.label}</th>)}</tr></thead>
            <tbody>{labels.map((label, index) => <tr key={label}><th scope="row">{label}</th>{series.map((item) => <td key={item.key}>{typeof item.values[index] === "number" ? format(item.values[index] as number) : "-"}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// 두 칸 나눔 막대(여성·남성, PC·모바일)
export function ShareBar({ items, ariaLabel }: { items: Array<{ key: string; label: string; value: number; tone: string }>; ariaLabel: string }) {
  const total = items.reduce((sum, item) => sum + Math.max(0, item.value), 0) || 1;
  return (
    <div className="kw-share" role="img" aria-label={`${ariaLabel}: ${items.map((item) => `${item.label} ${item.value}%`).join(", ")}`}>
      <div className="kw-share-bar" aria-hidden="true">
        {items.map((item) => <span key={item.key} className={`kw-share-part is-${item.tone}`} style={{ flexGrow: Math.max(0.5, (item.value / total) * 100) }} />)}
      </div>
      <div className="kw-share-legend" aria-hidden="true">
        {items.map((item) => <span key={item.key}><i className={`kw-swatch is-${item.tone}`} />{item.label} <b>{item.value.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%</b></span>)}
      </div>
    </div>
  );
}

export function AgeBars({ rows }: { rows: Array<{ label: string; share: number }> }) {
  const max = Math.max(...rows.map((row) => row.share), 1);
  const top = rows.reduce((best, row) => (row.share > best.share ? row : best), rows[0]);
  return (
    <ul className="kw-ages">
      {rows.map((row) => (
        <li key={row.label} className={row === top ? "is-top" : ""}>
          <span className="kw-age-label">{row.label}</span>
          <span className="kw-age-track" aria-hidden="true"><span className="kw-age-fill" style={{ width: `${Math.max(2, (row.share / max) * 100)}%` }} /></span>
          <b>{row.share.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%</b>
        </li>
      ))}
    </ul>
  );
}

// 1~12월 시즌 띠: 칸 색 진하기 = 그 달 검색 정도(한 색), 글자로 많이 찾는 달·준비 시작·이번 달
export function SeasonStrip({ monthly, peaks, start, now }: { monthly: number[]; peaks: number[]; start: number | null; now: number }) {
  const max = Math.max(...monthly, 1);
  const peakSet = new Set(peaks);
  return (
    <ol className="kw-season" aria-label="1월부터 12월까지 검색이 많은 정도">
      {monthly.map((value, index) => {
        const month = index + 1;
        const level = Math.min(6, Math.max(0, Math.round((value / max) * 6)));
        const marks = [peakSet.has(month) ? "많이 찾는 달" : "", start === month ? "판매 준비 시작" : "", now === month ? "이번 달" : ""].filter(Boolean);
        return (
          <li key={month} className={`kw-season-cell level-${level}${peakSet.has(month) ? " is-peak" : ""}${now === month ? " is-now" : ""}${start === month ? " is-start" : ""}`} aria-label={`${month}월 · 검색 ${Math.round((value / max) * 100)}%${marks.length ? ` · ${marks.join(" · ")}` : ""}`}>
            {start === month ? <em className="is-start">준비</em> : now === month ? <em className="is-now">지금</em> : peakSet.has(month) ? <em className="is-peak">많이</em> : null}
            <span className="kw-season-track" aria-hidden="true"><span className="kw-season-bar" style={{ height: `${Math.max(8, (value / max) * 100)}%` }} /></span>
            <b>{month}<span className="kw-season-unit">월</span></b>
          </li>
        );
      })}
    </ol>
  );
}
