// 판매 현황 '월별 매출' 막대 그래프(2026-12-28 관리자 요청 "여기에 월별로 매출표가 나왔으면 좋겠어. 월별로 증가 추이를 보기 위함이니까,
// 년도 / 월별로 그래프(바) 형태로 볼수있게끔"): 판매 현황 기간 버튼과 따로 움직이는 칸입니다. 연도를 고르면 그해 1월~12월 실매출 막대 +
// 작년 같은 달(옅은 막대) + 달마다 전월 대비 칩. 숫자는 GET /api/baljuora/admin/sales/monthly?year=(관리자 · 읽기만, 판매 현황 판매 금액과
// 같은 실매출 기준)에서 받고, 지금 달은 지금까지 날짜만큼 · 전월과 작년도 같은 날짜만큼끼리 견줍니다(공용 planMonthlySales).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { changeRate, type MonthlySalesCoverage, type MonthlySalesRow, type MonthlySalesView } from "@repo/shared/sales-analysis";
import { apiFetch } from "@/lib/api";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { compactWon, readData, won } from "./sales-admin-shared";
import { niceMax } from "./sales-analysis-chart";
import "./sales-monthly.css";

type Tone = "good" | "bad" | "flat" | "partial" | "none";
/** 증감: 칸 아래 짧은 칩(short)과 말풍선·표의 긴 글(long) */
type Change = { tone: Tone; arrow: string; short: string; long: string };
type BarKind = "value" | "missing" | "pending" | "future";
type Bar = {
  row: MonthlySalesRow;
  kind: BarKind;
  /** 실매출(센 달만, 아니면 0) */
  value: number;
  orders: number;
  /** 작년 같은 달(같은 날짜만큼) 실매출 — 자료 전이면 null */
  lastYear: number | null;
  /** 지금 달처럼 달 중간까지만 센 달 */
  live: boolean;
  /** 판매 자료가 그 달 중간부터 */
  startsMid: boolean;
  mom: Change;
  yoy: Change;
};

const NBSP = "\u00a0";
const NO_CHANGE: Change = { tone: "none", arrow: "", short: "", long: "자료 없음" };
const SYNC_BUTTON = "발주오라에서 판매·매출처 불러오기";
/** 눈금 4칸(맨 위 · 3/4 · 절반 · 1/4 · 0) */
const TICKS = [1, 0.75, 0.5, 0.25, 0];

const monthOf = (date: string) => Number(date.slice(5, 7));
const dayOf = (date: string) => Number(date.slice(8, 10));
const dateText = (date: string) => `${monthOf(date)}월 ${dayOf(date)}일`;
const fullDateText = (date: string) => `${date.slice(0, 4)}년 ${dateText(date)}`;
const countText = (value: number) => `${value.toLocaleString("ko-KR")}건`;

/** 증감 칩: 견줄 자료가 없으면 none · 견줄 기간이나 이 달 자료가 달 중간부터면 partial(일부 자료) */
function monthlyChange(now: number, before: number | null, coverage: MonthlySalesCoverage, selfPartial: boolean): Change {
  if (before === null || coverage === "none") return NO_CHANGE;
  const partial = coverage === "partial" || selfPartial;
  const note = partial ? " · 일부 자료" : "";
  const rate = changeRate(now, before);
  if (rate === null) {
    if (now > 0) return { tone: partial ? "partial" : "good", arrow: "▲", short: "새로", long: `새로 생김(그때 0원)${note}` };
    if (now < 0) return { tone: partial ? "partial" : "bad", arrow: "▼", short: "", long: `그때 0원${note}` };
    return { tone: partial ? "partial" : "flat", arrow: "−", short: "0%", long: `변화 없음${note}` };
  }
  const abs = Math.abs(rate);
  const arrow = rate > 0 ? "▲" : rate < 0 ? "▼" : "−";
  const tone: Tone = partial ? "partial" : rate > 0 ? "good" : rate < 0 ? "bad" : "flat";
  const short = `${abs < 10 ? abs.toFixed(1).replace(/\.0$/, "") : Math.round(abs).toLocaleString("ko-KR")}%`;
  return { tone, arrow, short, long: `${arrow}${NBSP}${abs.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%${note}` };
}

function barsOf(view: MonthlySalesView): Bar[] {
  return view.rows.map((row) => {
    const counted = row.state === "done" || row.state === "partial";
    const kind: BarKind = row.state === "future" ? "future" : row.state === "pending" ? "pending" : row.metrics ? "value" : "missing";
    const value = row.metrics?.net ?? 0;
    const startsMid = counted && row.coverage === "partial";
    return {
      row,
      kind,
      value,
      orders: row.metrics?.payCount ?? 0,
      lastYear: kind === "value" && row.lastYear ? row.lastYear.net : null,
      live: row.state === "partial",
      startsMid,
      mom: kind === "value" ? monthlyChange(value, row.previous?.net ?? null, row.previousCoverage, startsMid) : NO_CHANGE,
      yoy: kind === "value" ? monthlyChange(value, row.lastYear?.net ?? null, row.lastYearCoverage, startsMid) : NO_CHANGE
    };
  });
}

/** 달 중간까지만 센 달의 날짜 글: "12월 1일~28일 · 지금까지" · "자료가 3월 15일부터" */
function periodOf(bar: Bar, first: string | null) {
  const { row } = bar;
  const startDay = bar.startsMid && first && first > row.start ? dayOf(first) : 1;
  if (bar.live) return `${row.month}월 ${startDay}일~${dayOf(row.end)}일 · 지금까지`;
  if (bar.startsMid) return `자료가 ${row.month}월 ${startDay}일부터`;
  return "";
}

function ChangeText({ change }: { change: Change }) {
  if (change.tone === "none" && !change.arrow) return <span className="sa-mo-muted">{change.long}</span>;
  return <span className={`sa-mo-chg is-${change.tone}`}>{change.long}</span>;
}

/** 칸 아래 전월 대비 칩(휴대폰은 화살표만) — 자세한 글은 말풍선·표·화면 읽기 이름에 */
function ChangeChip({ change }: { change: Change }) {
  if (change.tone === "none" && !change.arrow) return <span className="sa-mo-chg is-none" aria-hidden="true">−</span>;
  return (
    <span className={`sa-mo-chg is-${change.tone}`} aria-hidden="true">
      <b>{change.arrow}</b>
      {change.short && <em>{change.short}</em>}
    </span>
  );
}

function compareLines(bar: Bar) {
  const mom = `전월${bar.live ? " 같은 기간" : ""}보다 ${bar.mom.long}`;
  const yoyName = `작년 같은 ${bar.live ? "기간" : "달"}`;
  const yoy = bar.lastYear === null ? `${yoyName} 자료 없음` : `${yoyName} ${won(bar.lastYear)} · ${bar.yoy.long}`;
  return { mom, yoyName, yoy };
}

function ariaOf(bar: Bar, view: MonthlySalesView) {
  const name = `${view.year}년 ${bar.row.month}월`;
  if (bar.kind === "pending") return `${name} 아직 불러오지 않았어요`;
  if (bar.kind === "missing") return `${name} 자료 없음`;
  const period = periodOf(bar, view.coverage.first);
  const lines = compareLines(bar);
  return `${name}${period ? `(${period})` : ""} 실매출 ${won(bar.value)}, 주문 ${countText(bar.orders)}, ${lines.mom}, ${lines.yoy}`;
}

function MonthTip({ bar, view, index }: { bar: Bar; view: MonthlySalesView; index: number }) {
  const center = ((index + 0.5) / view.rows.length) * 100;
  // 말풍선 폭(--mo-tip-w)을 정해 두고 칸 가운데에 맞추되 그래프 양 끝을 넘지 않게
  const style = { left: `clamp(0px, calc(${center}% - var(--mo-tip-w) / 2), calc(100% - var(--mo-tip-w)))` };
  const name = `${view.year}년 ${bar.row.month}월`;
  if (bar.kind === "pending") {
    return (
      <div className="sa-mo-tip" style={style} aria-hidden="true">
        <span>{name}</span>
        <strong>불러오기 전</strong>
        <small>{fullDateText(view.through)}까지 불러왔어요 · 위 '{SYNC_BUTTON}'를 하면 들어와요</small>
      </div>
    );
  }
  if (bar.kind === "missing") {
    return (
      <div className="sa-mo-tip" style={style} aria-hidden="true">
        <span>{name}</span>
        <strong>자료 없음</strong>
        {view.coverage.first && <small>판매 자료는 {fullDateText(view.coverage.first)}부터 있어요</small>}
      </div>
    );
  }
  const period = periodOf(bar, view.coverage.first);
  const lines = compareLines(bar);
  return (
    <div className="sa-mo-tip" style={style} aria-hidden="true">
      <span>{name}{period ? ` · ${period}` : ""}</span>
      <strong>{won(bar.value)}</strong>
      <small>주문 {countText(bar.orders)}</small>
      <small>전월{bar.live ? " 같은 기간" : ""}보다 <ChangeText change={bar.mom} /></small>
      <small>
        {lines.yoyName} {bar.lastYear === null ? <span className="sa-mo-muted">자료 없음</span> : <>{won(bar.lastYear)} · <ChangeText change={bar.yoy} /></>}
      </small>
    </div>
  );
}

function MonthlyChart({ view }: { view: MonthlySalesView }) {
  const bars = useMemo(() => barsOf(view), [view]);
  const [active, setActive] = useState<number | null>(null);
  const touchedAt = useRef(0);

  const counted = bars.filter((bar) => bar.kind === "value");
  const lastYearShown = bars.some((bar) => bar.lastYear !== null);
  const peak = Math.max(0, ...counted.map((bar) => bar.value), ...(lastYearShown ? bars.map((bar) => bar.lastYear ?? 0) : []));
  const max = peak > 0 ? niceMax(peak) : 10_000;
  const pct = (value: number) => Math.max(0, Math.min(100, (value / max) * 100));
  const height = (value: number) => `${value > 0 ? Math.max(1.5, pct(value)) : 0}%`;

  // 막대 위 금액은 가장 많이 판 달 · 마지막으로 센 달만(모든 막대에 숫자를 달지 않음)
  const best = counted.reduce<Bar | null>((top, bar) => (top === null || bar.value > top.value ? bar : top), null);
  const latest = counted.length > 0 ? counted[counted.length - 1] : null;
  const labelled = new Set([best, latest].filter((bar): bar is Bar => bar !== null && bar.value > 0).map((bar) => bar.row.key));

  const nowKey = view.today.slice(0, 7);
  const liveBar = bars.find((bar) => bar.live && bar.kind === "value") ?? null;
  const midBar = bars.find((bar) => bar.startsMid && !bar.live && bar.kind === "value") ?? null;
  const partLabel = liveBar && midBar ? `일부 기간(${liveBar.row.month}월은 ${dayOf(liveBar.row.end)}일까지 · 자료 시작 달)` : liveBar ? `${liveBar.row.month}월은 ${dayOf(liveBar.row.end)}일까지` : midBar ? "자료가 달 중간부터" : "";
  const anyPending = bars.some((bar) => bar.kind === "pending");

  const total = view.total.current;
  const totalSpan = view.total.currentSpan;
  const totalYoy = total ? monthlyChange(total.net, view.total.lastYear?.net ?? null, view.total.lastYearCoverage, view.total.currentCoverage === "partial") : NO_CHANGE;
  const fullMonths = counted.filter((bar) => bar.row.state === "done" && bar.row.coverage === "full");
  const average = fullMonths.length > 0 ? fullMonths.reduce((sum, bar) => sum + bar.value, 0) / fullMonths.length : null;

  return (
    <>
      <div className="sa-mo-frame">
        <div className="sa-mo-axis" aria-hidden="true">
          {TICKS.map((tick) => <span key={tick} style={{ bottom: `${tick * 100}%` }}>{tick === 0 ? "0" : compactWon(max * tick)}</span>)}
        </div>
        <div
          className="sa-mo-body"
          onTouchStart={() => { touchedAt.current = Date.now(); }}
          onMouseLeave={() => { if (Date.now() - touchedAt.current > 1000) setActive(null); }}
        >
          <div className="sa-mo-grid" aria-hidden="true">
            {TICKS.slice(0, -1).map((tick) => <i key={tick} style={{ bottom: `${tick * 100}%` }} />)}
          </div>
          <div className="sa-mo-cols">
            {bars.map((bar, index) => {
              const month = <span className="sa-mo-month">{bar.row.month}<small>월</small></span>;
              if (bar.kind === "future") {
                return (
                  <div key={bar.row.key} className="sa-mo-col is-future" aria-hidden="true">
                    <span className="sa-mo-plot" />
                    {month}
                    <span className="sa-mo-chg is-none">−</span>
                  </div>
                );
              }
              const classes = ["sa-mo-col", `is-${bar.kind}`];
              if (active === index) classes.push("is-active");
              if (bar.row.key === nowKey) classes.push("is-now");
              const ghost = lastYearShown && bar.lastYear !== null && bar.lastYear > 0;
              const labelBottom = Math.max(pct(bar.value), ghost ? pct(bar.lastYear ?? 0) : 0);
              return (
                <button
                  key={bar.row.key}
                  type="button"
                  className={classes.join(" ")}
                  aria-label={ariaOf(bar, view)}
                  onMouseEnter={() => setActive(index)}
                  onFocus={() => setActive(index)}
                  onClick={() => setActive(index)}
                  onBlur={() => setActive((current) => (current === index ? null : current))}
                >
                  <span className={`sa-mo-plot${ghost ? " has-ly" : ""}`}>
                    {ghost && <i className="sa-mo-bar is-ly" style={{ height: height(bar.lastYear ?? 0) }} />}
                    {bar.kind === "value" && bar.value > 0 && <i className={`sa-mo-bar is-cur${bar.live || bar.startsMid ? " is-part" : ""}`} style={{ height: height(bar.value) }} />}
                    {bar.kind === "pending" && <i className="sa-mo-bar is-pend" />}
                    {bar.kind === "value" && labelled.has(bar.row.key) && <em className="sa-mo-val" style={{ bottom: `${labelBottom}%` }}>{compactWon(bar.value)}</em>}
                  </span>
                  {month}
                  <ChangeChip change={bar.mom} />
                </button>
              );
            })}
          </div>
          {active !== null && bars[active] && bars[active].kind !== "future" && <MonthTip bar={bars[active]} view={view} index={active} />}
        </div>
      </div>

      <div className="sa-mo-legend">
        <span><i className="is-cur" />{view.year}년 실매출</span>
        {lastYearShown && <span><i className="is-ly" />작년 같은 달</span>}
        {partLabel && <span><i className="is-part" />{partLabel}</span>}
        {anyPending && <span><i className="is-pend" />불러오기 전</span>}
        <span className="sa-mo-legend-note">칸 아래 ▲▼ = 전월 대비</span>
      </div>

      {total && totalSpan && (
        <p className="sa-chart-foot sa-mo-foot">
          합계 <b>{won(total.net)}</b>
          {totalSpan.end.slice(5) !== "12-31" && <>({dateText(totalSpan.start)}~{dateText(totalSpan.end)})</>}
          {average !== null && <> · 월 평균 <b>{won(average)}</b>(다 지난 {fullMonths.length}개월)</>}
          {best && best.value > 0 && <> · 가장 많이 판 달 <b>{best.row.month}월 {won(best.value)}</b>{best.live ? "(지금까지)" : ""}</>}
          {totalYoy !== NO_CHANGE && <> · 작년 같은 기간보다 <ChangeText change={totalYoy} /></>}
        </p>
      )}

      <details className="sa-mo-table">
        <summary>월별 숫자 표로 보기</summary>
        <div className="admin-table-wrap">
          <table className="admin-table stackable-table sa-table">
            <thead>
              <tr>
                <th scope="col">월</th>
                <th scope="col">실매출</th>
                <th scope="col">주문</th>
                <th scope="col">전월 대비</th>
                <th scope="col">작년 같은 달</th>
                <th scope="col">작년 대비</th>
              </tr>
            </thead>
            <tbody>
              {bars.filter((bar) => bar.kind !== "future").map((bar) => {
                const period = bar.kind === "value" ? periodOf(bar, view.coverage.first) : "";
                const empty = bar.kind === "pending" ? "불러오기 전" : "자료 없음";
                return (
                  <tr key={bar.row.key}>
                    <td data-label="월" className="stack-wide"><strong>{view.year}년 {bar.row.month}월</strong>{period && <small>{period}</small>}</td>
                    <td data-label="실매출">{bar.kind === "value" ? <b>{won(bar.value)}</b> : <span className="sa-mo-muted">{empty}</span>}</td>
                    <td data-label="주문">{bar.kind === "value" ? countText(bar.orders) : "-"}</td>
                    <td data-label="전월 대비">{bar.kind === "value" ? <ChangeText change={bar.mom} /> : "-"}</td>
                    <td data-label="작년 같은 달">{bar.lastYear !== null ? won(bar.lastYear) : <span className="sa-mo-muted">{bar.kind === "value" ? "자료 없음" : "-"}</span>}</td>
                    <td data-label="작년 대비">{bar.kind === "value" ? <ChangeText change={bar.yoy} /> : "-"}</td>
                  </tr>
                );
              })}
              {total && totalSpan && (
                <tr className="sa-mo-total">
                  <td data-label="월" className="stack-wide"><strong>합계</strong><small>{dateText(totalSpan.start)}~{dateText(totalSpan.end)}</small></td>
                  <td data-label="실매출"><b>{won(total.net)}</b></td>
                  <td data-label="주문">{countText(total.payCount)}</td>
                  <td data-label="전월 대비">-</td>
                  <td data-label="작년 같은 달">{view.total.lastYear ? won(view.total.lastYear.net) : <span className="sa-mo-muted">자료 없음</span>}</td>
                  <td data-label="작년 대비"><ChangeText change={totalYoy} /></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="sa-mo-basis">판매 현황 판매 금액과 같은 실매출(매출 + 배송비 − 취소·반품)이에요. 계산 기준: {view.basisText}</p>
      </details>
    </>
  );
}

export function SalesMonthlyCard({ stamp = 0 }: { stamp?: number }) {
  // null = 서버가 고른 해(올해)
  const [year, setYear] = useState<number | null>(null);
  const [view, setView] = useState<MonthlySalesView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch(`/baljuora/admin/sales/monthly${year ? `?year=${year}` : ""}`, { silent: true });
      const data = await readData<MonthlySalesView>(response);
      if (id === requestId.current) setView(data);
    } catch (problem) {
      if (id === requestId.current) setError(problem instanceof Error ? problem.message : "요청을 처리하지 못했습니다.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [year]);

  // 연도를 바꾸거나 위 '판매·매출처 불러오기'가 끝나면(stamp) 다시 읽음
  useEffect(() => { void load(); }, [load, stamp]);

  // 읽는 중·실패면 고른 해, 다 읽으면 받은 해(서버가 없는 해를 올해로 바꿔도 맞는 칸이 켜지게)
  const requested = year ?? view?.year ?? null;
  const activeYear = loading || error ? requested : (view?.year ?? requested);
  const staleNote = view && view.hasData && view.through < view.today && Number(view.through.slice(0, 4)) <= view.year;

  let body: ReactNode;
  if (error) {
    body = (
      <div className="sa-mo-error" role="alert">
        <strong>{activeYear ? `${activeYear}년 ` : ""}월별 매출을 불러오지 못했어요</strong>
        <span>{error}</span>
        <button type="button" className="sa-mo-retry" onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" />다시 불러오기</button>
      </div>
    );
  } else if (!view) {
    body = <div className="admin-loading inline compact"><div className="spinner" /><span>월별 매출을 불러오는 중…</span></div>;
  } else if (!view.hasData) {
    body = (
      <div className="sa-mo-empty">
        <strong>아직 불러온 판매 자료가 없어요</strong>
        <span>위 '{SYNC_BUTTON}'를 하면 달마다 매출이 막대로 보여요.</span>
      </div>
    );
  } else {
    body = (
      <div className={loading ? "sa-dim" : undefined} aria-busy={loading || undefined}>
        {staleNote && <p className="sa-mo-note">{fullDateText(view.through)}까지 불러온 판매예요. 위 '{SYNC_BUTTON}'를 하면 그 뒤 판매도 들어와요.</p>}
        <MonthlyChart key={view.year} view={view} />
      </div>
    );
  }

  return (
    <section className="admin-card sa-mo" aria-labelledby="sa-mo-title">
      <div className="sa-mo-head">
        <div className="card-heading">
          <Icon3D name="chart-increasing" tone="page" size="sm" className="card-heading-3d" />
          <div>
            <h2 id="sa-mo-title">월별 매출</h2>
            <p>{activeYear ? `${activeYear}년 1월 ~ 12월` : "1월 ~ 12월"} 실매출 · 막대에 마우스를 올리거나 누르면 금액이 보여요</p>
          </div>
        </div>
        {view && view.years.length > 0 && (
          <div className="sa-period sa-mo-years" role="group" aria-label="연도 고르기">
            {view.years.map((option) => (
              <button
                key={option}
                type="button"
                className={option === activeYear ? "is-active" : ""}
                aria-pressed={option === activeYear}
                onClick={() => { if (option !== activeYear) setYear(option); }}
              >
                {option}년
              </button>
            ))}
          </div>
        )}
      </div>
      {body}
    </section>
  );
}
