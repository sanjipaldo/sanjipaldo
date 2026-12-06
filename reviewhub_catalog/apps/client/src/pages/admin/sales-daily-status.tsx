// 운영 홈 '일별 매출 현황' 칸(2026-12-07 관리자 요청 — cafe24 '일별 매출 현황' 캡처와 함께 "저 부분이 좋아서 메인 홈 화면에 내가 추가 넣을 수 있게"):
// 오늘 포함 4일의 결제·환불(금액·건) + 7일 평균·합계 + 30일 평균·합계. 기본 배치에는 없고 '화면 편집' → '+ 칸 추가'로 넣으며, 넣었을 때만 불러옵니다.
// 숫자는 매출 분석과 같은 API(lite — 날짜별 금액만): 결제 = 매출 + 배송비(주문대기 뺌), 환불 = 취소·반품. 주문은 '주문 동기화'로 들어온 것까지.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Info } from "lucide-react";
import { addDays, seoulDateKey } from "@repo/shared/supplier-portal";
import { EMPTY_METRICS, addMetrics, type AnalysisMetrics } from "@repo/shared/sales-analysis";
import { apiFetch } from "@/lib/api";
import { readData, won } from "./sales-admin-shared";
import type { SalesAnalysisData } from "./sales-analysis-types";
import "./sales-daily-status.css";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const SHOWN_DAYS = 4;

function dayText(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")} (${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]})`;
}

/** "12월 07일 01:10 기준"(한국 시각) — 마지막 주문 동기화 때 */
export function syncStampText(iso: string | null | undefined) {
  if (!iso) return "주문 동기화 전";
  const parts = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("month")}월 ${part("day")}일 ${part("hour")}:${part("minute")} 기준`;
}

/** 평균 건수: 정수면 그대로, 아니면 소수 첫째 자리 */
const countText = (value: number) => `${Number.isInteger(value) ? value.toLocaleString("ko-KR") : (Math.round(value * 10) / 10).toLocaleString("ko-KR")}건`;

function sumOf(rows: Array<{ metrics: AnalysisMetrics }>) {
  return rows.reduce((total, row) => addMetrics(total, row.metrics), EMPTY_METRICS);
}

function SummaryRow({ label, metrics, divide, accent = false }: { label: string; metrics: AnalysisMetrics; divide: number; accent?: boolean }) {
  const money = (value: number) => won(Math.round(value / divide));
  return (
    <div className={`sds-row is-summary${accent ? " is-accent" : ""}`} role="row">
      <span role="cell" className="sds-label">{label}</span>
      <span role="cell"><b>{money(metrics.pay)}</b><small>{countText(metrics.payCount / divide)}</small></span>
      <span role="cell"><b>{money(metrics.refund)}</b><small>{countText(metrics.refundCount / divide)}</small></span>
    </div>
  );
}

export function SalesDailyStatusWidget({ icon, stamp = 0 }: { icon: ReactNode; stamp?: number }) {
  const today = seoulDateKey();
  const [data, setData] = useState<SalesAnalysisData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await readData<SalesAnalysisData>(await apiFetch(`/baljuora/admin/sales/analysis?unit=day&from=${addDays(today, -29)}&to=${today}&lite=1`, { silent: true })));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "일별 매출을 불러오지 못했어요.");
    }
  }, [today]);
  // 주문 동기화가 끝나면(stamp가 바뀜) 다시 불러옵니다.
  useEffect(() => { void load(); }, [load, stamp]);

  const view = useMemo(() => {
    if (!data) return null;
    const rows = data.rows;
    return {
      days: rows.slice(-SHOWN_DAYS),
      week: sumOf(rows.slice(-7)),
      month: sumOf(rows.slice(-30))
    };
  }, [data]);
  const syncedDay = data?.coverage.syncedThrough ?? null;
  return (
    <div className="ahb-block sds">
      <div className="ahb-block-head">{icon}<h2>일별 매출 현황</h2><span>{data ? syncStampText(data.sync?.at) : "불러오는 중"}</span><Link to="/admin/salesAnalysis">매출 분석 <ChevronRight size={14} /></Link></div>
      {error && !data ? (
        <div className="ahb-state is-message"><Info size={18} aria-hidden="true" /><span>{error}</span><button type="button" className="outline-button" onClick={() => void load()}>다시 불러오기</button></div>
      ) : !view ? (
        <div className="ahb-state"><div className="spinner" /><span>일별 매출을 불러오는 중…</span></div>
      ) : (
        <>
          <div className="sds-table" role="table" aria-label="일별 매출 현황">
            <div className="sds-row is-head" role="row"><span role="columnheader">날짜</span><span role="columnheader">결제</span><span role="columnheader">환불</span></div>
            {view.days.map((day) => (
              <div className={`sds-row${day.key === today ? " is-today" : ""}`} role="row" key={day.key}>
                <span role="cell" className="sds-date">{dayText(day.key)}{day.key === today && <em>오늘</em>}</span>
                <span role="cell"><b>{won(day.metrics.pay)}</b><small>{countText(day.metrics.payCount)}</small></span>
                <span role="cell"><b>{won(day.metrics.refund)}</b><small>{countText(day.metrics.refundCount)}</small></span>
              </div>
            ))}
            <SummaryRow label="7일 평균" metrics={view.week} divide={7} />
            <SummaryRow label="7일 합계" metrics={view.week} divide={1} accent />
            <SummaryRow label="30일 평균" metrics={view.month} divide={30} />
            <SummaryRow label="30일 합계" metrics={view.month} divide={1} accent />
          </div>
          {syncedDay && syncedDay < today && <p className="sds-note">오늘 주문은 운영 홈 &lsquo;주문 동기화&rsquo;를 하면 들어와요(마지막으로 {syncedDay.slice(5).replace("-", "/")}까지 불러옴).</p>}
          {!data?.hasData && <p className="sds-note">아직 불러온 주문이 없어요. &lsquo;주문 동기화&rsquo;를 하면 채워져요.</p>}
        </>
      )}
    </div>
  );
}
