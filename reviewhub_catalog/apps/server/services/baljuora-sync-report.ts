// 동기화 결과 칸(2026-12-05 관리자 요청 "작업이 다 끝나면 어떤 것이 성공이 됐고 어떤 것이 변경이 되었는지 정확하게 — 성공은 파란색,
// 실패는 빨간색 '실패', 성공 몇 건 실패 몇 건"): 책갈피(발주오라 창)가 작업을 끝냈을 때 패널에 그릴 결과를 만듭니다.
//  · 마지막 결과(POST /runner/:code/results, final) 응답 → 주문 동기화 · 상품 동기화·전체 동기화의 보내기 · 동기화 화면 보내기·비교
//  · 이어 가기(POST /runner/:code/next)에서 더 할 일이 없을 때 → 전체 동기화(반영만 하고 보낼 것 없음) · 상품 동기화(보낼 것 없음)
// 작업 코드로만 찾고(다른 작업은 못 봄) 값을 바꾸지 않습니다.
import {
  buildSyncReport,
  failRow,
  okRow,
  ordersReportRows,
  pushReportRows,
  SYNC_REPORT_BALJUORA_SIDE,
  SYNC_REPORT_DOOGO_SIDE,
  type SyncReport,
  type SyncReportFailure,
  type SyncReportRow
} from "@repo/shared/baljuora-sync-report";
import { fullSyncRunnerReport } from "./baljuora-full-sync";
import { jobReportData, runnerJobByCode } from "./baljuora-sync";

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number(value ?? 0) || 0);
const count = (value: number) => value.toLocaleString("ko-KR");
const text = (value: unknown) => (typeof value === "string" ? value : null);

function objectOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

// 판매 요약(주문 동기화 · 비교에 딸린 판매) → 주문·매출처·매입처 줄
function salesRows(sales: Record<string, unknown>, facts?: Record<string, unknown> | null) {
  const source = facts ?? sales;
  const suppliers = objectOf(sales.suppliers) ?? objectOf(source.suppliers);
  const dashboard = objectOf(sales.dashboard);
  return ordersReportRows({
    start: text(sales.start),
    end: text(sales.end),
    lines: number(sales.lines),
    buyers: number(sales.buyers),
    complete: sales.complete === true,
    error: text(sales.error),
    newLines: number(source.newLines),
    newOrders: number(source.newOrders),
    newBuyers: number(source.newBuyers),
    newBuyerNames: Array.isArray(source.newBuyerNames) ? source.newBuyerNames.filter((name): name is string => typeof name === "string") : [],
    suppliers: suppliers ? {
      read: number(suppliers.read),
      added: number(suppliers.added),
      names: Array.isArray(suppliers.names) ? suppliers.names.filter((name): name is string => typeof name === "string") : [],
      error: text(suppliers.error)
    } : null,
    dashboard: dashboard ? { read: number(dashboard.read), failed: number(dashboard.failed) } : null
  });
}

function pushRowsOf(summary: Record<string, unknown>): SyncReportRow[] {
  const tree = objectOf(summary.categoryTree);
  const bundles = objectOf(summary.bundles);
  return pushReportRows({
    succeeded: number(summary.succeeded),
    failed: number(summary.failed),
    created: number(summary.created),
    updated: number(summary.updated),
    hidden: number(summary.hidden),
    categoryApplied: tree ? number(tree.applied) : 0,
    categorySkipped: tree ? number(tree.skipped) : 0,
    bundleCreated: bundles ? number(bundles.created) : 0,
    bundleUpdated: bundles ? number(bundles.updated) : 0,
    bundleFailed: bundles ? number(bundles.failed) : 0
  });
}

function withFatal(rows: SyncReportRow[], failures: SyncReportFailure[], error: string | null, label: string) {
  if (!error) return 0;
  rows.push(failRow(`${label}이(가) 중간에 멈췄어요`, 1));
  failures.push({ name: label, error });
  return 1;
}

function pushReport(title: string, data: NonNullable<Awaited<ReturnType<typeof jobReportData>>>): SyncReport {
  const summary = data.summary ?? {};
  const rows = pushRowsOf(summary);
  const failures: SyncReportFailure[] = [...data.failures];
  const fatal = withFatal(rows, failures, text(summary.error), "발주오라로 보내기");
  return buildSyncReport({ title, groups: [{ label: SYNC_REPORT_BALJUORA_SIDE, rows }], failures, failureTotal: data.failures.length + fatal });
}

function salesReport(title: string, summary: Record<string, unknown>): SyncReport {
  // 판매 줄을 다 못 읽고 멈춘 경우(작업 오류)는 '주문을 끝까지 읽지 못했어요'(실패)로 들어갑니다.
  const part = salesRows(summary);
  return buildSyncReport({ title, groups: [{ label: SYNC_REPORT_DOOGO_SIDE, rows: part.rows }], failures: part.failures });
}

function compareReport(summary: Record<string, unknown>): SyncReport {
  const rows: SyncReportRow[] = [];
  const failures: SyncReportFailure[] = [];
  const received = number(summary.received);
  const linked = number(summary.linked);
  if (received > 0) rows.push(okRow(`발주오라 상품 ${count(received)}개를 읽어 DB센터 상품 ${count(linked)}개와 연결해 비교했어요`));
  const only = number(summary.baljuoraOnly);
  if (only > 0) rows.push(okRow(`발주오라에만 있는 상품 ${count(only)}개(동기화 화면에서 가져올 수 있어요)`));
  const bundleRead = objectOf(summary.bundleRead);
  if (bundleRead) rows.push(okRow(`발주오라 묶음상품 ${count(number(bundleRead.count))}개 읽음`));
  const sales = objectOf(summary.sales);
  if (sales) {
    const part = salesRows(sales, summary);
    rows.push(...part.rows);
    failures.push(...part.failures);
  }
  withFatal(rows, failures, text(summary.error), "발주오라 읽기");
  return buildSyncReport({ title: "발주오라 상품 불러오기(비교) 결과", groups: [{ label: SYNC_REPORT_DOOGO_SIDE, rows }], failures });
}

async function productNothingReport(compareJobId: string): Promise<SyncReport | null> {
  const data = await jobReportData(compareJobId);
  const received = number(data?.summary?.received);
  const rows: SyncReportRow[] = [];
  if (received > 0) rows.push(okRow(`발주오라 상품 ${count(received)}개를 읽어 DB센터와 비교했어요`));
  rows.push(okRow("발주오라로 보낼 변경이 없어요(DB센터 상품과 발주오라 상품이 같아요)"));
  return buildSyncReport({ title: "상품 동기화 결과", groups: [{ label: SYNC_REPORT_BALJUORA_SIDE, rows }] });
}

/**
 * 작업 코드의 결과 칸. stage "results" = 마지막 결과를 받은 직후, "next" = 이어 가기에서 더 할 일이 없을 때.
 * 더 이어 갈 작업(상품·전체 동기화의 비교 끝 → 보내기)이거나 아직 결과가 없으면 null.
 */
export async function runnerReport(code: string, stage: "results" | "next"): Promise<SyncReport | null> {
  const { row, plan } = await runnerJobByCode(code);
  if (!plan) return null;
  if (plan.type === "push") {
    if (stage !== "results") return null;
    if (plan.ops === "full" && plan.compareJobId) return fullSyncRunnerReport(plan.compareJobId);
    const data = await jobReportData(row.id);
    if (!data?.summary) return null;
    return pushReport(plan.ops === "products" ? "상품 동기화 결과" : plan.bundlesOnly ? "묶음상품 보내기 결과" : "발주오라 보내기 결과", data);
  }
  if (plan.type === "sales") {
    // 주문 → 상품 이어 하기(then products)는 상품 동기화 결과에서 함께 보지 않고 주문 결과만 보여 줍니다.
    if (stage !== "results") return null;
    const data = await jobReportData(row.id);
    if (!data?.summary) return null;
    return salesReport(plan.ops === "orders" ? "주문 동기화 결과" : "판매·매출처 불러오기 결과", data.summary);
  }
  // 비교: 전체·상품 동기화는 이어 가기에서 더 할 일이 없을 때만(보낼 것이 있으면 보내기 작업의 결과에서), 그냥 비교는 마지막 결과 때
  if (plan.ops === "full") return stage === "next" ? fullSyncRunnerReport(row.id) : null;
  if (plan.ops === "products") return stage === "next" ? productNothingReport(row.id) : null;
  if (stage !== "results") return null;
  const data = await jobReportData(row.id);
  if (!data?.summary) return null;
  return compareReport(data.summary);
}
