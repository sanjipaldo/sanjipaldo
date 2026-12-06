// 매출 분석 API(GET /api/baljuora/admin/sales/analysis — 서버 services/sales-analysis.ts) 응답 모양. 매출 분석 화면과 운영 홈 '일별 매출 현황' 칸이 같이 씁니다.
import type { AnalysisMetrics, AnalysisSnapshot, AnalysisUnit } from "@repo/shared/sales-analysis";
import type { SalesSyncState } from "./sales-admin-shared";

export type AnalysisSpan = { start: string; end: string };
/** 견줄 기간의 자료: full = 다 있음 · partial = 자료가 그 기간 중간부터 · none = 그 기간은 자료 전(모름) */
export type AnalysisCoverage = "full" | "partial" | "none";
export type AnalysisIndicators = {
  buyers: number;
  products: number;
  suppliers: number;
  newBuyers: number;
  newProducts: number;
  gross: number;
  orderedQuantity: number;
  topSuppliers: Array<{ name: string; net: number }>;
};

export type AnalysisRow = {
  key: string;
  start: string;
  end: string;
  partial: boolean;
  metrics: AnalysisMetrics;
  previous?: AnalysisMetrics | null;
  lastYear?: AnalysisMetrics | null;
  previousSpan?: AnalysisSpan;
  lastYearSpan?: AnalysisSpan;
  previousCoverage?: AnalysisCoverage;
  lastYearCoverage?: AnalysisCoverage;
  indicators?: AnalysisIndicators;
};

export type SalesAnalysisData = {
  unit: AnalysisUnit;
  from: string;
  /** 분석 끝(마지막 주문 동기화가 읽은 날까지로 자름) */
  to: string;
  /** 고른 끝날 */
  requestedTo: string;
  today: string;
  trimmed: boolean;
  hasData: boolean;
  lite: boolean;
  coverage: { first: string | null; last: string | null; syncedThrough: string | null };
  sync: SalesSyncState;
  basisText: string;
  rows: AnalysisRow[];
  totals?: {
    current: AnalysisMetrics;
    previous: AnalysisMetrics | null;
    lastYear: AnalysisMetrics | null;
    previousSpan: AnalysisSpan;
    lastYearSpan: AnalysisSpan;
    previousCoverage: AnalysisCoverage;
    lastYearCoverage: AnalysisCoverage;
  };
  snapshots?: { current: AnalysisSnapshot; previous: AnalysisSnapshot | null };
  catalog?: { visible: number; soldVisible: number };
};

/** 자료가 시작된 날(첫 판매 줄)보다 앞인 묶음 — 0원이 아니라 '자료 없음' */
export function beforeData(row: Pick<AnalysisRow, "end">, first: string | null) {
  return first === null || row.end < first;
}
