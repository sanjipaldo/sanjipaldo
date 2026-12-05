// 동기화 결과 칸(2026-12-05 관리자 요청 "작업이 다 끝나면 어떤 것이 성공이 됐고 어떤 것이 변경이 되었는지 정확하게 — 성공된 것은 파란색,
// 성공이 안 된 것은 빨간색 '실패', 성공 몇 건 실패 몇 건"). 서버가 만들어 발주오라 창(책갈피 패널)에 돌려주고, 책갈피는 그대로 그립니다.
//
// 건수 = 이번에 실제로 쓴(저장·등록·수정) 것: 주문 줄 · 매출처 · 새 매입처 · 상품 · 카테고리 · 묶음상품. 실패 = 하지 못한 것(상품·칸·카테고리·묶음).
// 읽기만 한 것(예: 발주오라 상품 2,998개 읽음)과 바꿀 것이 없던 것은 건수 없이 파란 줄로만 보입니다.

export type SyncReportTone = "ok" | "fail";
// count 0 + tone ok = 알림 줄(건수에 안 들어감)
export type SyncReportRow = { tone: SyncReportTone; text: string; count: number };
export type SyncReportGroup = { label: string; rows: SyncReportRow[] };
export type SyncReportFailure = { name: string; error: string };
export type SyncReport = {
  title: string;
  ok: number;
  failed: number;
  groups: SyncReportGroup[];
  // 빨간 '실패' 줄(앞에서부터 SYNC_REPORT_FAILURE_LIMIT개) — 나머지 수는 moreFailures
  failures: SyncReportFailure[];
  moreFailures: number;
  // 회색 안내(저절로 바꾸지 않은 것 등)
  note: string | null;
};

export const SYNC_REPORT_FAILURE_LIMIT = 20;
export const SYNC_REPORT_DOOGO_SIDE = "발주오라 → DB센터";
export const SYNC_REPORT_BALJUORA_SIDE = "DB센터 → 발주오라";

const num = (value: number) => Math.max(0, Math.round(Number(value) || 0)).toLocaleString("ko-KR");

function clean(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export function okRow(text: string, count = 0): SyncReportRow {
  return { tone: "ok", text, count: Math.max(0, Math.round(count)) };
}

export function failRow(text: string, count: number): SyncReportRow {
  return { tone: "fail", text, count: Math.max(0, Math.round(count)) };
}

/** 이름 몇 개 + "외 N개" (빈 목록이면 ""). */
export function namesText(names: Array<string | null | undefined>, total: number, limit = 3): string {
  const list = names.map((name) => clean(name, 40)).filter(Boolean).slice(0, limit);
  if (list.length === 0) return "";
  const rest = Math.max(0, total - list.length);
  return `${list.join(", ")}${rest > 0 ? ` 외 ${num(rest)}개` : ""}`;
}

export function buildSyncReport(input: { title: string; groups: SyncReportGroup[]; failures?: SyncReportFailure[]; failureTotal?: number; note?: string | null }): SyncReport {
  const groups = input.groups
    .map((group) => ({ label: group.label, rows: group.rows.filter((row) => row.text) }))
    .filter((group) => group.rows.length > 0);
  const rows = groups.flatMap((group) => group.rows);
  const seen = new Set<string>();
  const failures: SyncReportFailure[] = [];
  for (const failure of input.failures ?? []) {
    const name = clean(failure.name, 120) || "이름 없음";
    const error = clean(failure.error, 300) || "실패";
    const key = `${name}\u0000${error}`;
    if (seen.has(key)) continue;
    seen.add(key);
    failures.push({ name, error });
  }
  const shown = failures.slice(0, SYNC_REPORT_FAILURE_LIMIT);
  const total = Math.max(failures.length, Math.round(input.failureTotal ?? 0));
  return {
    title: input.title,
    ok: rows.filter((row) => row.tone === "ok").reduce((sum, row) => sum + row.count, 0),
    failed: rows.filter((row) => row.tone === "fail").reduce((sum, row) => sum + row.count, 0),
    groups,
    failures: shown,
    moreFailures: Math.max(0, total - shown.length),
    note: input.note ? clean(input.note, 400) : null
  };
}

// ─── 주문·매출처·매입처(발주오라 → DB센터) ──────────────────────────────────────

export type OrdersReportInput = {
  start: string | null;
  end: string | null;
  lines: number;
  buyers: number;
  complete: boolean;
  error: string | null;
  newLines?: number;
  newOrders?: number;
  newBuyers?: number;
  newBuyerNames?: string[];
  suppliers?: { read: number; added: number; names: string[]; error: string | null } | null;
  // 발주오라 대시보드 숫자(statistics/…) 읽기 결과 — 하나도 못 읽었으면 실패 한 줄(책갈피 기록의 빨간 줄과 같은 경우)
  dashboard?: { read: number; failed: number } | null;
};

export function ordersReportRows(orders: OrdersReportInput): { rows: SyncReportRow[]; failures: SyncReportFailure[] } {
  const rows: SyncReportRow[] = [];
  const failures: SyncReportFailure[] = [];
  const range = orders.start && orders.end ? ` (${orders.start} ~ ${orders.end})` : "";
  if (orders.lines > 0) {
    const fresh = (orders.newOrders ?? 0) > 0 ? ` · 새로 들어온 주문 ${num(orders.newOrders ?? 0)}건` : "";
    rows.push(okRow(`주문 ${num(orders.lines)}줄 DB센터에 반영${range}${fresh}`, orders.lines));
  } else if (orders.complete && !orders.error) {
    rows.push(okRow(`이 기간에 주문이 없어요${range}`));
  }
  if (orders.buyers > 0) {
    const names = namesText(orders.newBuyerNames ?? [], orders.newBuyers ?? 0);
    const fresh = (orders.newBuyers ?? 0) > 0 ? ` · 새 매출처 ${num(orders.newBuyers ?? 0)}곳${names ? `(${names})` : ""}` : "";
    rows.push(okRow(`매출처 ${num(orders.buyers)}곳 정보 맞춤${fresh}`, orders.buyers));
  }
  const suppliers = orders.suppliers;
  if (suppliers) {
    if (suppliers.added > 0) {
      const names = namesText(suppliers.names, suppliers.added);
      rows.push(okRow(`새 매입처 ${num(suppliers.added)}곳 공급사 관리에 등록${names ? `(${names})` : ""}`, suppliers.added));
    } else if (suppliers.read > 0) {
      rows.push(okRow(`매입처 ${num(suppliers.read)}곳 확인 · 새 매입처 없음`));
    }
    if (suppliers.error) {
      rows.push(failRow("매입처를 읽지 못했어요(주문은 반영됨)", 1));
      failures.push({ name: "매입처 읽기", error: suppliers.error });
    }
  }
  if (orders.dashboard && orders.dashboard.read === 0 && orders.dashboard.failed > 0) {
    rows.push(failRow("발주오라 대시보드 숫자를 읽지 못했어요(주문은 반영됨)", 1));
    failures.push({ name: "발주오라 대시보드 숫자", error: "운영 홈 '발주오라 대시보드' 칸은 지난번 숫자 그대로예요. 다음 동기화 때 다시 읽어요." });
  }
  if (!orders.complete) {
    rows.push(failRow("주문을 끝까지 읽지 못했어요(읽은 만큼만 반영)", 1));
    failures.push({ name: "주문 읽기", error: orders.error || "중간에 멈췄어요. 다시 동기화하면 이어서 맞춰요." });
  } else if (orders.error) {
    rows.push(failRow("주문 읽기 중 문제가 있었어요", 1));
    failures.push({ name: "주문 읽기", error: orders.error });
  }
  return { rows, failures };
}

// ─── 발주오라에서 바뀐 것 DB센터에 반영(전체 동기화 ②) ───────────────────────────

export type ApplyReportInput = {
  received: number | null;
  linked: number;
  categoriesCreated: number;
  categoriesRenamed: number;
  categoriesMoved: number;
  categoriesReordered: number;
  productsUpdated: number;
  initialUpdated: number;
  imported: number;
  importVisibility: "hidden" | "baljuora";
  failed: number;
  skippedFields: number;
  samples?: { linked?: string[]; products?: string[]; initial?: string[]; imports?: string[] } | null;
};

export function applyReportRows(apply: ApplyReportInput): SyncReportRow[] {
  const rows: SyncReportRow[] = [];
  const samples = apply.samples ?? {};
  const withNames = (base: string, names: string[] | undefined, total: number) => {
    const text = namesText(names ?? [], total);
    return text ? `${base}: ${text}` : base;
  };
  if (apply.received !== null && apply.received > 0) rows.push(okRow(`발주오라 상품 ${num(apply.received)}개를 읽어 DB센터와 비교했어요`));
  if (apply.linked > 0) rows.push(okRow(withNames(`이름 같은 상품 ${num(apply.linked)}개 연결`, samples.linked, apply.linked), apply.linked));
  const categories = apply.categoriesCreated + apply.categoriesRenamed + apply.categoriesMoved + apply.categoriesReordered;
  if (categories > 0) {
    const parts = [
      apply.categoriesCreated ? `새로 만들기 ${num(apply.categoriesCreated)}` : "",
      apply.categoriesRenamed ? `이름 ${num(apply.categoriesRenamed)}` : "",
      apply.categoriesMoved ? `자리 ${num(apply.categoriesMoved)}` : "",
      apply.categoriesReordered ? `순서 ${num(apply.categoriesReordered)}` : ""
    ].filter(Boolean).join(" · ");
    rows.push(okRow(`카테고리 ${num(categories)}건 발주오라대로 맞춤(${parts})`, categories));
  }
  if (apply.productsUpdated > 0) rows.push(okRow(withNames(`발주오라에서 바뀐 상품 ${num(apply.productsUpdated)}개 DB센터에 반영`, samples.products, apply.productsUpdated), apply.productsUpdated));
  if (apply.initialUpdated > 0) rows.push(okRow(withNames(`처음부터 다른 칸이 있던 상품 ${num(apply.initialUpdated)}개 발주오라 값으로`, samples.initial, apply.initialUpdated), apply.initialUpdated));
  if (apply.imported > 0) rows.push(okRow(withNames(`발주오라에만 있던 상품 ${num(apply.imported)}개 DB센터에 등록(${apply.importVisibility === "hidden" ? "숨김" : "발주오라 노출·품절 그대로"})`, samples.imports, apply.imported), apply.imported));
  if (apply.linked + categories + apply.productsUpdated + apply.initialUpdated + apply.imported === 0) rows.push(okRow("발주오라에서 바뀐 상품·카테고리가 없어 DB센터는 그대로예요"));
  if (apply.failed > 0) rows.push(failRow(`DB센터 반영 실패 ${num(apply.failed)}건`, apply.failed));
  if (apply.skippedFields > 0) rows.push(failRow(`반영하지 못한 칸 ${num(apply.skippedFields)}개(이유는 아래)`, apply.skippedFields));
  return rows;
}

// ─── DB센터 → 발주오라 보내기 ─────────────────────────────────────────────────

export type PushReportInput = {
  nothing?: boolean;
  succeeded: number;
  failed: number;
  created: number;
  updated: number;
  hidden: number;
  categoryApplied: number;
  categorySkipped: number;
  bundleCreated?: number;
  bundleUpdated?: number;
  bundleFailed?: number;
};

export function pushReportRows(push: PushReportInput | null): SyncReportRow[] {
  if (!push || push.nothing) return [okRow("발주오라로 보낼 변경이 없어요(이미 같아요)")];
  const rows: SyncReportRow[] = [];
  // 성공한 상품 중 신규·수정·숨김으로 나뉘지 않은 것(예전 기록)은 '보내기 성공'으로 셉니다.
  const other = Math.max(0, push.succeeded - push.created - push.updated - push.hidden);
  if (push.created > 0) rows.push(okRow(`신규 등록 ${num(push.created)}개`, push.created));
  if (push.updated > 0) rows.push(okRow(`상품 수정 ${num(push.updated)}개`, push.updated));
  if (push.hidden > 0) rows.push(okRow(`DB센터에서 지운 상품 ${num(push.hidden)}개 발주오라 미노출·품절`, push.hidden));
  if (other > 0) rows.push(okRow(`보내기 성공 ${num(other)}개`, other));
  if (push.categoryApplied > 0) rows.push(okRow(`카테고리 ${num(push.categoryApplied)}건 맞춤`, push.categoryApplied));
  const bundles = (push.bundleCreated ?? 0) + (push.bundleUpdated ?? 0);
  if (bundles > 0) rows.push(okRow(`묶음상품 ${num(bundles)}개(새로 등록 ${num(push.bundleCreated ?? 0)} · 고침 ${num(push.bundleUpdated ?? 0)})`, bundles));
  if (rows.length === 0 && push.failed === 0 && push.categorySkipped === 0 && !(push.bundleFailed ?? 0)) rows.push(okRow("발주오라로 보낼 변경이 없어요(이미 같아요)"));
  if (push.failed > 0) rows.push(failRow(`발주오라 보내기 실패 ${num(push.failed)}개`, push.failed));
  if (push.categorySkipped > 0) rows.push(failRow(`카테고리 못 한 것 ${num(push.categorySkipped)}건`, push.categorySkipped));
  if ((push.bundleFailed ?? 0) > 0) rows.push(failRow(`묶음상품 실패 ${num(push.bundleFailed ?? 0)}개`, push.bundleFailed ?? 0));
  return rows;
}
