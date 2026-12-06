// 운영 홈 > 주문 동기화 · 상품 동기화(2026-11-27 관리자 요청 "DB센터 동기화를 2가지로 — ① 주문 동기화: 주문이 뭐가 들어왔고 매출처·매입처가 누가
// 추가됐는지, 발주오라 통계·거래처 관리·정산 관리·주문 관리·주문 입력 쪽 ② 상품 동기화: DB센터에서 신규 상품·가격·삭제·품절·미노출·카테고리·
// 배송 정책 등 상품 수정이 바뀌면 동기화 버튼으로 발주오라도 다 같이"). 예전 '발주오라 → DB센터 동기화'(아침 동기화) 버튼 자리입니다.
// 발주오라는 서버가 대신 로그인하지 않으므로: 버튼 → 작업 코드 + 발주오라 관리자 창 → 그 창에서 책갈피 '두고푸드 동기화' 한 번.
//   주문 동기화: 매출처·매입처·주문 상품 줄·과세 여부를 읽어 DB센터에 맞추고(새 매입처는 공급사 관리에 등록), 끝나면 요약을 보여 줍니다.
//   상품 동기화: 먼저 보낼 것 미리보기(고르기) → 시작 → 책갈피가 발주오라 상품을 읽고 같은 창에서 이어서 DB센터 변경을 보냅니다.
// 서버: /api/baljuora/admin/ops-sync(상태) · /ops-sync/orders/start · /ops-sync/products/preview · /products/start · /products/continue
// 2026-11-30 '전체 동기화'(노란 버튼, DB센터 ↔ 발주오라): /ops-sync/full/preview · /full/start · /full/continue — 책갈피 한 번으로
// 주문·매출처·매입처·상품·카테고리·배송 정책을 읽고 → 발주오라 변경을 DB센터에 반영 → 같은 창에서 DB센터 변경을 발주오라로 보냅니다.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Clock3, ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { BALJUORA_FIELD_SHORT_LABELS, BALJUORA_RUNNER_SILENT_MS, baljuoraWaitingStage, type BaljuoraJobProgress, type BaljuoraSyncField, type BaljuoraWaitingStage } from "@repo/shared/baljuora-sync";
import { DEFAULT_FULL_SYNC_OPTIONS, FULL_SYNC_IMPORT_LABELS, FULL_SYNC_INITIAL_LABELS, type FullSyncApplyStep, type FullSyncApplyTotals, type FullSyncImportVisibility, type FullSyncInitialPolicy, type FullSyncOptions } from "@repo/shared/baljuora-full-sync";
import { apiFetch } from "@/lib/api";
import { apiFetchPrefetched } from "@/lib/admin-prefetch";
import { clearJobCode, loadJobCode, saveJobCode } from "@/lib/baljuora-job-code";
import { forgetBaljuoraRunner, runnerOpenMessage, useBaljuoraOpenedAt, useBaljuoraRunner } from "@/lib/baljuora-window";
import { detectInstallPlatform } from "@/lib/app-install";
import { addDays, seoulDateKey } from "@repo/shared/supplier-portal";
import { AdminSheetModal } from "./admin-sheet-modal";
import { SalesOrdersModal, salesOrderTabFor, type SalesOrderTab } from "./sales-orders-modal";
import { BaljuoraRunnerHint, BaljuoraWindowLink, useBaljuoraOpener } from "./baljuora-window-ui";
import { BaljuoraJobCode, type ReissuedJobCode } from "./BaljuoraJobCode";
import { Icon2D, Icon3D, type Icon3DName } from "@/components/icon3d/Icon3D";
import "./ops-sync.css";

type JobStatus = "waiting" | "running" | "done" | "failed" | "expired" | "cancelled";
export type OpsJobView = {
  id: string;
  type: string;
  status: JobStatus;
  createdAt: string;
  startedAt?: string | null;
  finishedAt: string | null;
  expiresAt: string;
  total?: number | null;
  progress: BaljuoraJobProgress | null;
  summary: Record<string, unknown> | null;
};
type SupplierResult = { read: number; added: number; names: string[]; fromLines: number; error: string | null };
export type OrdersSummary = {
  jobId: string;
  finishedAt: string;
  start: string | null;
  end: string | null;
  lines: number;
  newLines: number;
  newOrders: number;
  buyers: number;
  newBuyers: number;
  newBuyerNames: string[];
  suppliers: SupplierResult | null;
  complete: boolean;
  error: string | null;
};
export type RecentOrders = { from: string; to: string; since?: string | null; total: number; orders: number; cancelled: number; csLines?: number; byStatus: Array<{ status: string; label: string; lines: number }> };
// bundles = 발주오라 묶음상품(옵션 묶음 관리에서 저장한 묶음, 2026-11-30) — 예전 서버 응답에는 없음
type Counts = { updates: number; creates: number; hides: number; categories: number; bundles?: number };
type Leftovers = { pull: number; initial: number; only: number; sameName: number; newSupplier: number; shippingUnlinked: number };
export type ProductsSummary = {
  compareJobId: string;
  pushJobId: string | null;
  finishedAt: string;
  received: number | null;
  planned: Counts | null;
  result: { succeeded: number; failed: number; created: number; updated: number; hidden: number; categoryApplied: number; categorySkipped: number; bundleCreated?: number; bundleUpdated?: number; bundleFailed?: number } | null;
  failures: Array<{ name: string; error: string }>;
  leftovers: Leftovers | null;
  nothing: boolean;
  error: string | null;
};
// cancelled(2026-12-05) = 운영 홈·발주오라 창에서 '동기화 취소'
export type ProductPhase = "idle" | "waiting" | "reading" | "linking" | "sending" | "done" | "failed" | "cancelled";
// 전체 동기화(2026-11-30)
export type FullPhase = "idle" | "waiting" | "reading" | "applying" | "linking" | "sending" | "done" | "failed" | "cancelled";
// 동기화 취소(2026-12-05): 언제 · 어디서(운영 홈 admin · 발주오라 창 runner) · 어느 단계에서 눌렀는지
export type SyncCancelInfo = { at: string; from: "admin" | "runner"; phase: string };
export type SyncKind = "orders" | "products" | "full";
type FullLeftovers = { initial: number; categoryNames: number; categoryDeletedInDoogo: number; categoryDeletedInBaljuora: number; sameName: number; newSupplier: number; shippingUnlinked: number; deletedLinked: number; pullSkipped: number };
type FullCategoryResult = { created: number; renamed: number; moved: number; reordered: number; names: number; deletedInDoogo: number } | null;
export type FullSummary = {
  compareJobId: string;
  pushJobId: string | null;
  finishedAt: string;
  options: FullSyncOptions;
  received: number | null;
  orders: { start: string | null; end: string | null; lines: number; buyers: number; complete: boolean; error: string | null; newLines: number; newOrders: number; newBuyers: number; newBuyerNames: string[]; suppliers: SupplierResult | null } | null;
  apply: FullSyncApplyTotals & { categories: FullCategoryResult };
  planned: Counts | null;
  result: ProductsSummary["result"];
  failures: Array<{ name: string; error: string }>;
  leftovers: FullLeftovers | null;
  nothing: boolean;
  error: string | null;
};
export type FullStatus = {
  phase: FullPhase;
  compareJob: OpsJobView | null;
  pushJob: OpsJobView | null;
  options: FullSyncOptions | null;
  // idleMs(2026-12-05): 반영을 아무도 부르지 않은 지 몇 ms(잠금 중이면 null) — 발주오라 창이 멈추면 운영 홈이 대신 이어 감
  apply: { step: FullSyncApplyStep; stepLabel: string; done: number; total: number; totals: FullSyncApplyTotals; startedAt: string | null; finishedAt: string | null; busy: boolean; idleMs?: number | null } | null;
  planned: Counts | null;
  stalled: boolean;
  error: string | null;
  cancelled?: SyncCancelInfo | null;
  last: FullSummary | null;
};
type FieldCount = { field: BaljuoraSyncField; count: number };
export type FullPreview = {
  compared: boolean;
  lastCompareAt: string | null;
  linkedCount: number;
  salesMonths: number;
  categoryReady: boolean;
  incoming: {
    products: { count: number; fields: FieldCount[]; samples: Sample[] };
    imports: { count: number; visible: number; samples: Sample[] };
    sameName: number;
    categories: { creates: number; renames: number; moves: number; reorders: number; samples: string[] };
  };
  outgoing: {
    updates: { count: number; conflicts: number; fields: FieldCount[]; samples: Sample[] };
    creates: { count: number; samples: Sample[] };
    hides: { count: number; samples: Sample[] };
    categories: { count: number; samples: string[] };
    bundles?: BundlePreview;
  };
  initial: { products: number; fields: FieldCount[]; categories: number; samples: string[] };
  leftovers: { sameName: number; newSupplier: number; shippingUnlinked: number; deletedLinked: number; categoryDeletedInDoogo: number; categoryDeletedInBaljuora: number };
};
// 발주오라 창이 DB센터 반영을 이 시간 넘게 부르지 않으면 운영 홈이 이어서 반영(책갈피는 0.8초마다 부름)
export const AUTO_APPLY_IDLE_MS = 15_000;

export const EMPTY_FULL_STATUS: FullStatus = { phase: "idle", compareJob: null, pushJob: null, options: null, apply: null, planned: null, stalled: false, error: null, cancelled: null, last: null };
export type OpsStatus = {
  ready: boolean;
  // official = 발주오라 대시보드 '최근 7일간 주문 현황'(주문 동기화 때 책갈피 1.11.0이 읽은 숫자 그대로, 2026-11-27)
  orders: { job: OpsJobView | null; last: OrdersSummary | null; recent: RecentOrders | null; official?: { at: string; jobId: string | null; items: Array<{ key: string; label: string; count: number }> } | null; cancelled?: SyncCancelInfo | null };
  products: { phase: ProductPhase; compareJob: OpsJobView | null; pushJob: OpsJobView | null; options: ProductOptions | null; planned: Counts | null; stalled: boolean; error: string | null; cancelled?: SyncCancelInfo | null; last: ProductsSummary | null };
  // 예전 서버 응답에는 없음(배포가 섞인 때) — 없으면 빈 상태
  full?: FullStatus;
};
// fields·visibleSkip(2026-12-02 발주오라 동기화 화면 'DB센터 → 발주오라' + 고른 칸): 고른 칸만 DB센터 값으로 · 도매몰 노출을 맞추지 않을 상품
export type ProductOptions = { updates: boolean; creates: boolean; hides: boolean; categories: boolean; bundles: boolean; fields?: BaljuoraSyncField[]; visibleSkip?: string[] };
type ProductToggle = "updates" | "creates" | "hides" | "categories" | "bundles";
type Sample = { id: string; name: string; code: string | null };
// 발주오라 묶음상품 보내기 미리보기(read = 발주오라 묶음상품을 읽은 적 있음, unregistered = 발주오라에 없는 상품이 든 묶음, manual = 옵션 묶음 관리에서 고를 묶음)
type BundlePreview = { count: number; creates: number; updates: number; samples: Sample[]; read: boolean; unregistered: number; manual: number };
export type ProductPreview = {
  compared: boolean;
  lastCompareAt: string | null;
  linkedCount: number;
  updates: { count: number; conflicts: number; fields: Array<{ field: BaljuoraSyncField; count: number }>; samples: Sample[] };
  creates: { count: number; samples: Sample[] };
  hides: { count: number; samples: Sample[] };
  categories: { count: number; samples: Array<{ name: string; type: string }>; notes: number };
  bundles?: BundlePreview;
  leftovers: Leftovers;
};
type Created = { job: OpsJobView; code: string; consoleUrl: string };

const ACTIVE_PHASES: ProductPhase[] = ["waiting", "reading", "linking", "sending"];
const FULL_ACTIVE_PHASES: FullPhase[] = ["waiting", "reading", "applying", "linking", "sending"];
const count = (value: number | null | undefined) => Number(value ?? 0).toLocaleString("ko-KR");
const isActiveJob = (job: OpsJobView | null | undefined) => Boolean(job && (job.status === "waiting" || job.status === "running"));

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "처리하지 못했어요.");
  return payload.data;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

// 서버 시각(ISO 또는 SQLite 형식, UTC) → 한국 시각
function parseTime(value: string) {
  return new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
}

export function formatSyncTime(value: string) {
  const date = parseTime(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" }).format(date);
}

export function relativeTime(value: string, now = Date.now()) {
  const minutes = Math.floor((now - parseTime(value).getTime()) / 60000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

const seoulDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

function isTodaySeoul(value: string) {
  return seoulDay(parseTime(value)) === seoulDay(new Date());
}

// 버튼 밑 짧은 시각(2026-11-30 "여기 여백 없애줘" — 버튼 폭 안에 들어가게): 오늘 오후 2:11 · 어제 오전 9:12 · 11.28(금) 오후 2:11
export function shortSyncTime(value: string, now = new Date()) {
  const date = parseTime(value);
  if (Number.isNaN(date.getTime())) return value;
  const time = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" }).format(date);
  const day = seoulDay(date);
  if (day === seoulDay(now)) return `오늘 ${time}`;
  if (day === seoulDay(new Date(now.getTime() - 86_400_000))) return `어제 ${time}`;
  const weekday = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" }).format(date);
  return `${day.slice(5).replace("-", ".")}(${weekday}) ${time}`;
}

// 두 시각 중 늦은 것(전체 동기화도 주문·상품을 함께 맞추므로 버튼마다 마지막 시각은 둘 중 늦은 쪽)
function latestTime(...values: Array<string | null | undefined>) {
  let best: string | null = null;
  for (const value of values) if (value && (!best || parseTime(value).getTime() > parseTime(best).getTime())) best = value;
  return best;
}

function shortDate(value: string | null) {
  return value ? value.slice(5).replace("-", ".") : "";
}

function names(list: string[], limit = 4) {
  if (list.length === 0) return "";
  return list.length > limit ? `${list.slice(0, limit).join(", ")} 외 ${list.length - limit}곳` : list.join(", ");
}

export const SYNC_KIND_LABELS: Record<SyncKind, string> = { orders: "주문 동기화", products: "상품 동기화", full: "전체 동기화" };

function cancelToastText(kind: SyncKind, result: { already: boolean; phase: string }) {
  const label = SYNC_KIND_LABELS[kind];
  if (result.already) return `${label}는 이미 취소했어요.`;
  if (result.phase === "applying") return `${label}를 취소했어요. DB센터에 반영하던 묶음까지만 반영하고 멈춰요.`;
  if (result.phase === "linking") return `${label}를 취소했어요. 발주오라로 보내지 않아요.`;
  if (result.phase === "reading" || result.phase === "sending") return `${label}를 취소했어요. 발주오라 창도 곧 멈춰요.`;
  return `${label}를 취소했어요.`;
}

export function useOpsSync(onFinished?: () => void) {
  const [status, setStatus] = useState<OpsStatus | null>(null);
  const [codes, setCodes] = useState<Record<string, { code: string | null; consoleUrl: string | null }>>({});
  const [busy, setBusy] = useState<"" | "orders" | "preview" | "products" | "continue" | "cancel" | "full-preview" | "full" | "full-continue">("");
  const [preview, setPreview] = useState<ProductPreview | null>(null);
  const [fullPreview, setFullPreview] = useState<FullPreview | null>(null);
  const [fullPreviewLoading, setFullPreviewLoading] = useState(false);
  const [finishedOrders, setFinishedOrders] = useState<OrdersSummary | null>(null);
  const [finishedProducts, setFinishedProducts] = useState<ProductsSummary | null>(null);
  const [finishedFull, setFinishedFull] = useState<FullSummary | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const previous = useRef<OpsStatus | null>(null);
  // 이 화면에서 취소한 회차(작업 id) — 발주오라 창에서 취소했을 때만 따로 알림
  const cancelledHere = useRef<Set<string>>(new Set());
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  const load = useCallback(async () => {
    // 운영 홈을 열 때 index.html 첫 스크립트가 미리 보낸 응답이 있으면 처음 한 번은 그것을 씁니다(2026-12-06 속도 개선, lib/admin-prefetch.ts).
    const next = await readData<OpsStatus>(await apiFetchPrefetched("/baljuora/admin/ops-sync", { silent: true }));
    // 모양이 다른 응답(예전 서버·오류)이면 그리지 않고 빈 상태로(아래 catch)
    if (!next || !next.orders || !next.products) throw new Error("동기화 상태를 읽지 못했어요.");
    const before = previous.current;
    previous.current = next;
    setStatus(next);
    // 진행 중인 작업의 작업 코드는 이 기기에 기억해 둔 값으로 다시 보여 줍니다(서버에는 SHA-256만 있음).
    const nextFull = next.full ?? EMPTY_FULL_STATUS;
    const activeJobs = [next.orders.job, next.products.compareJob, next.products.pushJob, nextFull.compareJob, nextFull.pushJob].filter((job): job is OpsJobView => isActiveJob(job));
    if (activeJobs.length > 0) {
      setCodes((current) => {
        let changed = false;
        const copy = { ...current };
        for (const job of activeJobs) {
          if (copy[job.id]) continue;
          const saved = loadJobCode(job.id);
          copy[job.id] = { code: saved?.code ?? null, consoleUrl: saved?.consoleUrl ?? null };
          changed = true;
        }
        return changed ? copy : current;
      });
    }
    if (before) {
      const ordersJobId = isActiveJob(before.orders.job) ? before.orders.job!.id : null;
      if (ordersJobId && next.orders.last?.jobId === ordersJobId) {
        setFinishedOrders(next.orders.last);
        clearJobCode(ordersJobId);
        toast.success(`주문 동기화를 마쳤어요 · ${formatSyncTime(next.orders.last.finishedAt)}`);
        onFinishedRef.current?.();
      }
      const compareId = before.products.compareJob?.id;
      if (ACTIVE_PHASES.includes(before.products.phase) && next.products.phase === "done" && next.products.last && next.products.last.compareJobId === compareId) {
        setFinishedProducts(next.products.last);
        [compareId, before.products.pushJob?.id, next.products.pushJob?.id].forEach((id) => { if (id) clearJobCode(id); });
        toast.success(`상품 동기화를 마쳤어요 · ${formatSyncTime(next.products.last.finishedAt)}`);
        onFinishedRef.current?.();
      }
      const beforeFull = before.full ?? EMPTY_FULL_STATUS;
      const fullCompareId = beforeFull.compareJob?.id;
      if (FULL_ACTIVE_PHASES.includes(beforeFull.phase) && nextFull.phase === "done" && nextFull.last && nextFull.last.compareJobId === fullCompareId) {
        setFinishedFull(nextFull.last);
        [fullCompareId, beforeFull.pushJob?.id, nextFull.pushJob?.id].forEach((id) => { if (id) clearJobCode(id); });
        toast.success(`전체 동기화를 마쳤어요 · ${formatSyncTime(nextFull.last.finishedAt)}`);
        onFinishedRef.current?.();
      }
      // 발주오라 창 오른쪽 아래에서 취소했으면(2026-12-05) 알리고 그 회차 작업 코드를 지웁니다(이 화면에서 누른 취소는 누를 때 알림).
      const runnerCancelled = (kind: SyncKind, wasActive: boolean, cancelled: SyncCancelInfo | null | undefined, ids: Array<string | null | undefined>) => {
        if (!wasActive || !cancelled || ids.some((id) => id && cancelledHere.current.has(id))) return;
        ids.forEach((id) => { if (id) { clearJobCode(id); cancelledHere.current.add(id); } });
        if (cancelled.from === "runner") toast.info(`발주오라 창에서 ${SYNC_KIND_LABELS[kind]}를 취소했어요.`);
      };
      runnerCancelled("full", FULL_ACTIVE_PHASES.includes(beforeFull.phase), nextFull.phase === "cancelled" ? nextFull.cancelled : null, [fullCompareId, beforeFull.pushJob?.id, nextFull.pushJob?.id]);
      runnerCancelled("products", ACTIVE_PHASES.includes(before.products.phase), next.products.phase === "cancelled" ? next.products.cancelled : null, [compareId, before.products.pushJob?.id, next.products.pushJob?.id]);
      runnerCancelled("orders", Boolean(ordersJobId), ordersJobId && next.orders.job?.id === ordersJobId ? next.orders.cancelled : null, [ordersJobId]);
    }
    return next;
  }, []);

  useEffect(() => {
    void load().catch(() => setStatus({ ready: false, orders: { job: null, last: null, recent: null, official: null }, products: { phase: "idle", compareJob: null, pushJob: null, options: null, planned: null, stalled: false, error: null, last: null }, full: EMPTY_FULL_STATUS }));
  }, [load]);

  // 발주오라 창이 읽거나 보내는 동안 2초마다(이어 가기가 멈췄으면 10초마다) 봅니다. 비교가 끝난 지 35분이 지나면 멈춥니다.
  const ordersActive = isActiveJob(status?.orders.job);
  const phase = status?.products.phase ?? "idle";
  const compareFinished = status?.products.compareJob?.finishedAt ?? null;
  const linkingExpired = phase === "linking" && Boolean(compareFinished && Date.now() - parseTime(compareFinished).getTime() > 35 * 60_000);
  const productsActive = ACTIVE_PHASES.includes(phase) && !linkingExpired;
  // 전체 동기화: 읽은 지 35분이 지나도록 반영·보내기를 시작하지 못했으면(창을 닫음) 멈춘 것으로 봅니다.
  const full = status?.full ?? EMPTY_FULL_STATUS;
  const fullCompareFinished = full.compareJob?.finishedAt ?? null;
  const fullExpired = ((full.phase === "applying" && !full.apply?.startedAt) || full.phase === "linking") && Boolean(fullCompareFinished && Date.now() - parseTime(fullCompareFinished).getTime() > 35 * 60_000);
  const fullActive = FULL_ACTIVE_PHASES.includes(full.phase) && !fullExpired;
  const slow = (phase === "linking" && Boolean(status?.products.stalled)) || (fullActive && full.stalled);
  useEffect(() => {
    if (!ordersActive && !productsActive && !fullActive) return;
    const timer = window.setInterval(() => { void load().catch(() => undefined); }, slow && !ordersActive ? 10_000 : 2000);
    return () => window.clearInterval(timer);
  }, [ordersActive, productsActive, fullActive, slow, load]);

  // 다른 창을 봐도 동기화가 계속(2026-12-05 관리자 요청): 전체 동기화의 'DB센터 반영'은 서버 일이라 발주오라 창이 멈춰도(휴대폰에서 다른 탭·앱으로
  // 가면 브라우저가 그 창을 멈춤) 이 화면이 15초 넘게 소식이 없으면 대신 이어 합니다(40초씩, 반영만 — 보내기는 발주오라 창이 돌아와 이어 받음).
  // 발주오라 창이 돌아와 반영을 다시 부르면(busy) 넘겨줍니다. 이 화면이 뒤에 있으면 하지 않습니다(그때는 이 화면도 브라우저가 멈춤).
  const [autoApplying, setAutoApplying] = useState(false);
  const autoApplyRef = useRef(false);
  const fullIdle = full.phase === "applying" && !fullExpired && Boolean(full.apply) && !full.apply?.busy && (full.apply?.idleMs ?? 0) >= AUTO_APPLY_IDLE_MS;
  useEffect(() => {
    if (!fullIdle || autoApplyRef.current || busy) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    autoApplyRef.current = true;
    setAutoApplying(true);
    void (async () => {
      try {
        type ApplyResult = { status: "applying"; busy: boolean } | { status: "applied" };
        for (let round = 0; round < 90; round += 1) {
          const result = await readData<ApplyResult>(await apiFetch("/baljuora/admin/ops-sync/full/continue", { ...jsonInit("POST", { applyOnly: true }), silent: true }));
          await load().catch(() => undefined);
          if (result.status !== "applying" || result.busy) break;
          if (typeof document !== "undefined" && document.visibilityState === "hidden") break;
          await new Promise((resolve) => window.setTimeout(resolve, 400));
        }
      } catch {
        // 다음 확인(2초) 때 다시 봄 — 취소·만료면 상태가 바뀌어 다시 하지 않음
      } finally {
        autoApplyRef.current = false;
        setAutoApplying(false);
      }
    })();
  }, [fullIdle, busy, load]);

  // 1.12.0: 늘 같은 발주오라 창으로(책갈피를 한 번 누른 창이면 오른쪽 아래 동기화 버튼이 받아 바로 시작).
  // 휴대폰이고 버튼이 켜진 창이 없으면 '발주오라 창에서 할 일' 창을 먼저 보여 주고 그 창의 버튼으로 엽니다(2026-11-28, 삼성 인터넷).
  const opener = useBaljuoraOpener();
  const openWindow = opener.open;
  const remember = useCallback((created: Created) => {
    saveJobCode({ id: created.job.id, type: created.job.type, code: created.code, consoleUrl: created.consoleUrl, expiresAt: created.job.expiresAt });
    setCodes((current) => ({ ...current, [created.job.id]: { code: created.code, consoleUrl: created.consoleUrl } }));
    return openWindow(created.consoleUrl);
  }, [openWindow]);

  const startOrders = useCallback(async () => {
    setBusy("orders");
    setFinishedOrders(null);
    try {
      const message = runnerOpenMessage("발주오라 관리자 창을 열었어요. 그 창에서 책갈피 '두고푸드 동기화'를 한 번 눌러 주세요.");
      if (remember(await readData<Created>(await apiFetch("/baljuora/admin/ops-sync/orders/start", jsonInit("POST", {}))))) toast.success(message);
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "주문 동기화를 시작하지 못했어요.");
    } finally {
      setBusy("");
    }
  }, [load, remember]);

  const openProducts = useCallback(async () => {
    setBusy("preview");
    try {
      setPreview(await readData<ProductPreview>(await apiFetch("/baljuora/admin/ops-sync/products/preview", { silent: true })));
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "보낼 것을 확인하지 못했어요.");
    } finally {
      setBusy("");
    }
  }, []);

  const startProducts = useCallback(async (options: ProductOptions) => {
    setBusy("products");
    setFinishedProducts(null);
    try {
      const message = runnerOpenMessage("발주오라 관리자 창을 열었어요. 그 창에서 책갈피 '두고푸드 동기화'를 한 번만 누르면 읽고 이어서 보내요.");
      const opened = remember(await readData<Created>(await apiFetch("/baljuora/admin/ops-sync/products/start", jsonInit("POST", { options }))));
      setPreview(null);
      if (opened) toast.success(message);
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "상품 동기화를 시작하지 못했어요.");
    } finally {
      setBusy("");
    }
  }, [load, remember]);

  const continueProducts = useCallback(async () => {
    setBusy("continue");
    try {
      const result = await readData<{ nothing: true } | ({ nothing: false } & Created)>(await apiFetch("/baljuora/admin/ops-sync/products/continue", jsonInit("POST", {})));
      if (result.nothing) toast.success("보낼 변경이 없어요. DB센터와 발주오라 상품이 같아요.");
      else {
        const message = runnerOpenMessage("보내기 창을 열었어요. 그 창에서 책갈피 '두고푸드 동기화'를 한 번 더 눌러 주세요.");
        if (remember(result)) toast.success(message);
      }
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "이어서 보내지 못했어요.");
    } finally {
      setBusy("");
    }
  }, [load, remember]);

  // 전체 동기화 미리보기: 고른 방향(처음부터 다른 값·발주오라에만 있는 상품)에 따라 수가 바뀌어 다시 묻습니다.
  const loadFullPreview = useCallback(async (options: FullSyncOptions) => {
    const query = new URLSearchParams({ initial: options.initial, importVisibility: options.importVisibility });
    return readData<FullPreview>(await apiFetch(`/baljuora/admin/ops-sync/full/preview?${query.toString()}`, { silent: true }));
  }, []);

  const openFull = useCallback(async () => {
    setBusy("full-preview");
    try {
      setFullPreview(await loadFullPreview(DEFAULT_FULL_SYNC_OPTIONS));
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "전체 동기화 할 일을 확인하지 못했어요.");
    } finally {
      setBusy("");
    }
  }, [loadFullPreview]);

  const refreshFullPreview = useCallback(async (options: FullSyncOptions) => {
    setFullPreviewLoading(true);
    try {
      setFullPreview(await loadFullPreview(options));
    } catch {
      // 수만 못 바꾸면 예전 수 그대로(시작하면 새로 읽은 값으로 다시 정함)
    } finally {
      setFullPreviewLoading(false);
    }
  }, [loadFullPreview]);

  const startFull = useCallback(async (options: FullSyncOptions) => {
    setBusy("full");
    setFinishedFull(null);
    try {
      const message = runnerOpenMessage("발주오라 관리자 창을 열었어요. 그 창에서 책갈피 '두고푸드 동기화'를 한 번만 누르면 읽고 → DB센터에 반영하고 → 발주오라로 보내요.");
      const opened = remember(await readData<Created>(await apiFetch("/baljuora/admin/ops-sync/full/start", jsonInit("POST", { options }))));
      setFullPreview(null);
      if (opened) toast.success(message);
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "전체 동기화를 시작하지 못했어요.");
    } finally {
      setBusy("");
    }
  }, [load, remember]);

  // 책갈피가 이어 가지 못했을 때: 반영이 끝날 때까지 되풀이해 부르고(한 번에 40초), 끝나면 보내기 작업으로 발주오라 창을 엽니다.
  const continueFull = useCallback(async () => {
    setBusy("full-continue");
    try {
      type ContinueResult = { status: "applying"; busy: boolean; step: FullSyncApplyStep; done: number; total: number } | { status: "nothing" } | ({ status: "push" } & Created);
      let result = await readData<ContinueResult>(await apiFetch("/baljuora/admin/ops-sync/full/continue", jsonInit("POST", {})));
      for (let round = 0; result.status === "applying" && round < 120; round += 1) {
        await load().catch(() => undefined);
        await new Promise((resolve) => window.setTimeout(resolve, result.status === "applying" && result.busy ? 3000 : 400));
        result = await readData<ContinueResult>(await apiFetch("/baljuora/admin/ops-sync/full/continue", jsonInit("POST", {})));
      }
      if (result.status === "nothing") toast.success("DB센터에 발주오라 변경을 반영했어요. 발주오라로 보낼 변경은 없어요.");
      else if (result.status === "push") {
        const message = runnerOpenMessage("DB센터 반영을 마쳤어요. 발주오라 창에서 책갈피 '두고푸드 동기화'를 한 번 더 누르면 DB센터 변경을 보내요.");
        if (remember(result)) toast.success(message);
      }
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "이어서 맞추지 못했어요.");
    } finally {
      setBusy("");
    }
  }, [load, remember]);

  // 동기화 취소(2026-12-05 관리자 요청 "동기화 도중에 동기화 취소 버튼"): 어느 단계든(기다림·읽기·DB센터 반영·이어 가기·보내기) 서버가 멈춥니다.
  const cancelSync = useCallback(async (kind: SyncKind) => {
    setBusy("cancel");
    try {
      const result = await readData<{ cancelled: boolean; already: boolean; phase: string }>(await apiFetch("/baljuora/admin/ops-sync/cancel", jsonInit("POST", { kind })));
      const current = previous.current;
      const currentFull = current?.full ?? EMPTY_FULL_STATUS;
      const ids = kind === "orders" ? [current?.orders.job?.id] : kind === "products" ? [current?.products.compareJob?.id, current?.products.pushJob?.id] : [currentFull.compareJob?.id, currentFull.pushJob?.id];
      ids.forEach((id) => { if (id) { clearJobCode(id); cancelledHere.current.add(id); } });
      toast.success(cancelToastText(kind, result));
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "취소하지 못했어요.");
      await load().catch(() => undefined);
    } finally {
      setBusy("");
    }
  }, [load]);

  const reissued = useCallback((result: ReissuedJobCode<OpsJobView>) => {
    saveJobCode({ id: result.job.id, type: result.job.type, code: result.code, consoleUrl: result.consoleUrl, expiresAt: result.job.expiresAt });
    setCodes((current) => ({ ...current, [result.job.id]: { code: result.code, consoleUrl: result.consoleUrl } }));
  }, []);

  return {
    status,
    codes,
    busy,
    preview,
    fullPreview,
    fullPreviewLoading,
    finishedOrders,
    finishedProducts,
    finishedFull,
    dismissed,
    ordersActive,
    productsActive,
    fullActive,
    fullExpired,
    linkingExpired,
    startOrders,
    openProducts,
    startProducts,
    continueProducts,
    openFull,
    refreshFullPreview,
    startFull,
    continueFull,
    autoApplying,
    cancelSync,
    reissued,
    // 휴대폰 '발주오라 창에서 할 일' 창(필요할 때만, 운영 홈 버튼 옆에 그림)
    openerSheet: opener.sheet,
    closePreview: () => setPreview(null),
    closeFullPreview: () => setFullPreview(null),
    closeOrders: () => setFinishedOrders(null),
    closeProducts: () => setFinishedProducts(null),
    closeFull: () => setFinishedFull(null),
    dismiss: (id: string) => setDismissed((current) => new Set(current).add(id))
  };
}

export type OpsSyncState = ReturnType<typeof useOpsSync>;

// 책갈피를 한 번 누른 발주오라 창(오른쪽 아래 동기화 버튼)이 있으면 그 창이 작업을 받아 바로 시작합니다(책갈피 1.12.0).
const RUNNER_WAITING_TEXT = "발주오라 창에서 시작을 기다리는 중";

const PRODUCT_PHASE_TEXT: Partial<Record<ProductPhase, string>> = {
  waiting: "발주오라 창에서 책갈피를 눌러 주세요",
  reading: "발주오라 상품을 읽는 중…",
  linking: "보낼 변경을 정하는 중…",
  sending: "발주오라로 보내는 중…"
};

const FULL_PHASE_TEXT: Partial<Record<FullPhase, string>> = {
  waiting: "발주오라 창에서 책갈피를 눌러 주세요",
  reading: "발주오라를 읽는 중…",
  applying: "DB센터에 반영하는 중…",
  linking: "보낼 변경을 정하는 중…",
  sending: "발주오라로 보내는 중…"
};

// 버튼 밑 한 줄(버튼 폭 안 — 2026-11-30 "여기 여백 없애줘"): 진행 중이면 할 일, 아니면 마지막 동기화(시계 + 짧은 시각 · N분 전)
// 동기화 버튼·칸 아이콘: 전체 동기화 🔄 · 주문 동기화 🧾 · 상품 동기화 📦 — 2026-12-03 3D 그림이었다가 2026-12-06 관리자 요청
// ("3D로 바꾸고 나서 버벅거린다 — 메뉴만 3D, 나머지는 예전 2D로")으로 2D 선 아이콘(Icon2D). 도는 중에는 아이콘 대신 도는 표시.
const SYNC_ICONS = { full: "arrows-cycle", orders: "receipt", products: "package" } as const satisfies Record<string, Icon3DName>;

// 2026-12-05: 발주오라 창에서 시작을 기다리는 동안에는 돌지 않고 모래시계(⌛)를 보여 줍니다 — 예전에는 기다리기만 해도 30분 동안 돌아
// "동기화가 계속 돌아가는데 완료가 안 된다"로 보였습니다. 실제로 읽거나·반영하거나·보내는 동안만 돕니다.
function SyncButtonIcon({ name, spinning, waiting = false }: { name: Icon3DName; spinning: boolean; waiting?: boolean }) {
  if (spinning) return <span className="osync-icon is-spinning" aria-hidden="true"><Loader2 className="osync-spin" size={20} /></span>;
  return <span className={`osync-icon${waiting ? " is-waiting" : ""}`} aria-hidden="true"><Icon2D name={waiting ? "hourglass" : name} size={20} /></span>;
}

function SyncWhen({ active, activeText, lastAt, ready, attention = false }: { active: boolean; activeText: string; lastAt: string | null; ready: boolean; attention?: boolean }) {
  const warn = (ready && !active && (!lastAt || !isTodaySeoul(lastAt))) || (active && attention);
  return (
    <p className={`osync-last${warn ? " is-warn" : ""}${active ? " is-active" : ""}`} aria-live="polite" title={!active && lastAt ? `마지막 동기화 ${formatSyncTime(lastAt)}` : undefined}>
      {active ? activeText : lastAt ? <><Clock3 size={12} aria-hidden="true" /> {shortSyncTime(lastAt)}<small> · {relativeTime(lastAt)}</small></> : ready ? "아직 동기화한 적 없어요" : "DB 업데이트 뒤에 쓸 수 있어요"}
    </p>
  );
}

// 동기화 취소 버튼(2026-12-05 관리자 요청 "동기화가 작동이 안 되면 동기화 취소, 동기화 도중에도 동기화 취소 버튼"):
// 한 번 누르면 "정말 취소할까요?"(8초 안에 다시 확인), 아직 시작 전(기다림)이면 바로 취소 — 시작 전에는 바뀐 것이 없어서.
export function CancelSyncButton({ state, kind, confirm = true, compact = false }: { state: OpsSyncState; kind: SyncKind; confirm?: boolean; compact?: boolean }) {
  const [asking, setAsking] = useState(false);
  const busy = state.busy === "cancel";
  useEffect(() => {
    if (!asking) return;
    const timer = window.setTimeout(() => setAsking(false), 8000);
    return () => window.clearTimeout(timer);
  }, [asking]);
  const label = SYNC_KIND_LABELS[kind];
  if (!asking) {
    return (
      <button type="button" className={`osync-cancel${compact ? " is-compact" : ""}`} onClick={() => (confirm ? setAsking(true) : void state.cancelSync(kind))} disabled={busy} aria-label={`${label} 취소`}>
        {busy ? <Loader2 className="osync-spin" size={13} aria-hidden="true" /> : <X size={13} aria-hidden="true" />} 동기화 취소
      </button>
    );
  }
  return (
    <span className={`osync-cancel-ask${compact ? " is-compact" : ""}`} role="group" aria-label={`${label} 취소 확인`}>
      <span>정말 취소할까요?</span>
      <button type="button" className="osync-cancel-yes" onClick={() => { setAsking(false); void state.cancelSync(kind); }} disabled={busy}>취소하기</button>
      <button type="button" className="osync-cancel-no" onClick={() => setAsking(false)}>계속하기</button>
    </span>
  );
}

// 운영 홈 머리 오른쪽: 버튼 3개(전체 동기화 노란색 · 주문 동기화 · 상품 동기화) + 버튼마다 밑에 마지막 동기화(동기화 중이면 할 일 + '동기화 취소')
export function OpsSyncButtons({ state }: { state: OpsSyncState }) {
  const { status, busy, ordersActive, productsActive, fullActive } = state;
  const ready = Boolean(status?.ready);
  const ordersJob = status?.orders.job ?? null;
  const full = status?.full ?? EMPTY_FULL_STATUS;
  const productPhase = status?.products.phase ?? "idle";
  // 발주오라 창에서 실제로 돌고 있는 작업이 있으면 다른 버튼은 누를 수 없습니다(기다리는 작업은 새로 누르면 바뀜).
  const running = ordersJob?.status === "running" || ["reading", "sending"].includes(productPhase) || (fullActive && full.phase !== "waiting");
  const fullLastAt = full.last?.finishedAt ?? null;
  const ordersLast = latestTime(status?.orders.last?.finishedAt, fullLastAt);
  const productsLast = latestTime(status?.products.last?.finishedAt, fullLastAt);
  const pushProgress = status?.products.pushJob?.progress;
  const fullPushProgress = full.pushJob?.progress;
  const runner = Boolean(useBaljuoraRunner());
  // 발주오라 창에서 시작을 기다리는 작업: 받음 · 로그인 필요 · 앞 작업 중 · 받지 않음(2026-12-05)
  const ordersWaiting = ordersJob?.status === "waiting";
  const productsWaiting = productPhase === "waiting";
  const fullWaiting = full.phase === "waiting";
  const ordersWait = useWaitingStage(ordersWaiting ? ordersJob : null);
  const productsWait = useWaitingStage(productsWaiting ? status?.products.compareJob ?? null : null);
  const fullWait = useWaitingStage(fullWaiting ? full.compareJob : null);
  const ordersText = ordersWaiting ? waitingLine(ordersWait, runner) : ordersJob?.progress?.message || "주문을 읽는 중…";
  const productsText = productPhase === "sending" && pushProgress && pushProgress.total > 0 ? `발주오라로 보내는 중 ${count(pushProgress.done)} / ${count(pushProgress.total)}` : productsWaiting ? waitingLine(productsWait, runner) : PRODUCT_PHASE_TEXT[productPhase] ?? "";
  const fullText = fullWaiting ? waitingLine(fullWait, runner)
    : full.phase === "applying" && full.apply && full.apply.total > 0 ? `DB센터에 반영 중 ${count(full.apply.done)} / ${count(full.apply.total)}`
      : full.phase === "sending" && fullPushProgress && fullPushProgress.total > 0 ? `발주오라로 보내는 중 ${count(fullPushProgress.done)} / ${count(fullPushProgress.total)}`
        : FULL_PHASE_TEXT[full.phase] ?? "";
  const disabled = !ready || Boolean(busy) || running;
  return (
    <div className="osync" role="group" aria-label="발주오라 동기화">
      <div className="osync-item is-full">
        <button type="button" className={`osync-button is-full${fullActive ? " is-working" : ""}${fullActive && fullWaiting ? " is-waiting" : ""}`} onClick={() => void state.openFull()} disabled={disabled || fullActive} title="발주오라와 DB센터를 양쪽으로 모두 맞춰요: 주문·매출처·매입처·상품·카테고리·배송 정책">
          <SyncButtonIcon name={SYNC_ICONS.full} spinning={busy === "full-preview" || busy === "full" || (fullActive && !fullWaiting)} waiting={fullActive && fullWaiting} />
          <span className="osync-label"><b>전체 동기화</b><small>DB센터 ↔ 발주오라</small></span>
        </button>
        <SyncWhen active={fullActive} activeText={fullText} lastAt={fullLastAt} ready={ready} attention={fullWaiting && needsAttention(fullWait)} />
        {fullActive && <CancelSyncButton state={state} kind="full" confirm={!fullWaiting} compact />}
      </div>
      <div className="osync-item">
        <button type="button" className={`osync-button is-orders${ordersActive ? " is-working" : ""}${ordersActive && ordersWaiting ? " is-waiting" : ""}`} onClick={() => void state.startOrders()} disabled={disabled || ordersActive} title="발주오라의 주문·매출처·매입처를 DB센터에 맞춰요(통계·거래처·정산·주문 관리)">
          <SyncButtonIcon name={SYNC_ICONS.orders} spinning={busy === "orders" || (ordersActive && !ordersWaiting)} waiting={ordersActive && ordersWaiting} />
          <span className="osync-label"><b>주문 동기화</b><small>발주오라 → DB센터</small></span>
        </button>
        <SyncWhen active={ordersActive} activeText={ordersText} lastAt={ordersLast} ready={ready} attention={ordersWaiting && needsAttention(ordersWait)} />
        {ordersActive && <CancelSyncButton state={state} kind="orders" confirm={!ordersWaiting} compact />}
      </div>
      <div className="osync-item">
        <button type="button" className={`osync-button is-products${productsActive ? " is-working" : ""}${productsActive && productsWaiting ? " is-waiting" : ""}`} onClick={() => void state.openProducts()} disabled={disabled || productsActive} title="DB센터에서 바꾼 상품(신규·가격·삭제·품절·미노출·카테고리·배송 정책)을 발주오라에 맞춰요">
          <SyncButtonIcon name={SYNC_ICONS.products} spinning={busy === "preview" || busy === "products" || (productsActive && !productsWaiting)} waiting={productsActive && productsWaiting} />
          <span className="osync-label"><b>상품 동기화</b><small>DB센터 → 발주오라</small></span>
        </button>
        <SyncWhen active={productsActive} activeText={productsText} lastAt={productsLast} ready={ready} attention={productsWaiting && needsAttention(productsWait)} />
        {productsActive && <CancelSyncButton state={state} kind="products" confirm={!productsWaiting} compact />}
      </div>
      {state.openerSheet}
    </div>
  );
}

function percentOf(job: OpsJobView | null | undefined, fallback: number) {
  const progress = job?.progress;
  if (progress && progress.total > 0) return Math.min(100, Math.max(3, Math.round((progress.done / progress.total) * 100)));
  return job?.status === "running" ? fallback : 4;
}

// ─── 발주오라 창이 작업을 받았는지(2026-12-05 관리자 신고 "동기화가 계속 돌아가는데 완료가 안 된다") ───────────────────
// 예전에는 발주오라 창이 작업을 받지 않아도(창이 없음 · 책갈피 스크립트가 없음 · 휴대폰에서 발주오라 탭이 뒤로 가 멈춤 · 로그인 풀림)
// 30분 동안 버튼만 돌며 "기다리는 중"이었습니다. 이제 발주오라 창(책갈피 1.20.0)이 알려 오는 상태(받음 · 로그인 필요 · 앞 작업 중)를 보여 주고,
// 보낸 지 15초가 지나도 아무 소식이 없으면 "발주오라 창이 작업을 받지 않았어요"와 할 일을 바로 보여 줍니다(버튼은 기다리는 동안 돌지 않음).

function useNow(active: boolean, everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [active, everyMs]);
  return now;
}

// 받지 않은 작업마다 한 번만 '책갈피가 켜진 창' 기억을 지웁니다(그 창이 다시 알려 오면 다시 기억).
const forgottenRunners = new Set<string>();

export type WaitingInfo = { stage: BaljuoraWaitingStage | null; waitedMs: number };

/** 기다리는 작업의 단계(보냄 · 받음 · 로그인 필요 · 앞 작업 중 · 받지 않음)와 보낸 뒤 지난 시간. 기다리는 작업이 아니면 stage null. */
export function useWaitingStage(job: OpsJobView | null | undefined): WaitingInfo {
  const waiting = Boolean(job && job.status === "waiting");
  const openedAt = useBaljuoraOpenedAt();
  const now = useNow(waiting);
  const created = job ? parseTime(job.createdAt).getTime() : 0;
  // 보낸 때 = 작업을 만든 때와 이 탭에서 발주오라 창을 마지막으로 연(다시 보낸) 때 중 늦은 쪽
  const sentAt = Math.max(Number.isFinite(created) ? created : 0, openedAt);
  const stage = waiting && job ? baljuoraWaitingStage(job.progress, sentAt, now) : null;
  const jobId = job?.id ?? null;
  useEffect(() => {
    if (stage === "unanswered" && jobId && !forgottenRunners.has(jobId)) {
      forgottenRunners.add(jobId);
      forgetBaljuoraRunner();
    }
  }, [stage, jobId]);
  return { stage, waitedMs: Math.max(0, now - sentAt) };
}

function clockText(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function agoText(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분`;
}

function hourMinute(value: string) {
  const date = parseTime(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" }).format(date);
}

// 칸 제목 · 버튼 밑 한 줄에 쓰는 기다림 문구
function waitingTitle(stage: BaljuoraWaitingStage | null, runner: boolean) {
  if (stage === "seen") return "발주오라 창이 작업을 받았어요";
  if (stage === "login") return "발주오라 로그인이 필요해요";
  if (stage === "queued") return "발주오라 창이 앞 작업을 마치는 중";
  if (stage === "unanswered") return "발주오라 창이 작업을 받지 않았어요";
  return runner ? RUNNER_WAITING_TEXT : "발주오라 창에서 책갈피를 눌러 주세요";
}

function waitingLine(wait: WaitingInfo, runner: boolean) {
  if (wait.stage === "unanswered") return "발주오라 창이 작업을 받지 않았어요 · 아래 안내를 봐 주세요";
  if (wait.stage === "seen") return "발주오라 창이 받았어요 · 로그인 확인 중";
  if (wait.stage === "login" || wait.stage === "queued") return waitingTitle(wait.stage, runner);
  return `${waitingTitle(wait.stage, runner)} · ${clockText(wait.waitedMs)}`;
}

const needsAttention = (wait: WaitingInfo) => wait.stage === "unanswered" || wait.stage === "login";

function WaitingState({ wait, expiresAt, text }: { wait: WaitingInfo; expiresAt: string; text: React.ReactNode }) {
  const platform = detectInstallPlatform();
  const stage = wait.stage ?? "sent";
  if (stage === "sent" || stage === "seen") {
    return (
      <>
        <p className="osync-wait-line" role="status">
          <Loader2 className="osync-spin" size={14} aria-hidden="true" />
          <span>{stage === "seen" ? "발주오라 창이 작업을 받았어요 · 발주오라 로그인을 확인하는 중…" : "발주오라 창으로 작업을 보냈어요 · 시작을 기다리는 중"}</span>
          <time>{clockText(wait.waitedMs)}</time>
        </p>
        <p>{text}</p>
      </>
    );
  }
  if (stage === "login") {
    return (
      <div className="osync-wait-card is-login" role="alert">
        <Icon3D name="key" tone="amber" size="sm" className="osync-wait-icon" />
        <div>
          <b>발주오라에 로그인해 주세요</b>
          <p>발주오라 창이 작업을 받았는데 발주오라 로그인이 풀려 있어요. 그 창에서 로그인하면 바로 시작돼요(30초마다 다시 확인해요).{platform.mobile ? " 휴대폰은 아래 '발주오라 창으로 가기'를 눌러 그 창(탭)에서 로그인해 주세요." : ""}</p>
        </div>
      </div>
    );
  }
  if (stage === "queued") {
    return (
      <div className="osync-wait-card is-queued" role="status">
        <Icon3D name="hourglass" tone="blue" size="sm" className="osync-wait-icon" />
        <div>
          <b>발주오라 창이 앞 작업을 마치는 중이에요</b>
          <p>앞 작업이 끝나면 이 작업을 이어서 시작해요. 앞 작업이 3분 넘게 멈춰 있으면 저절로 끝내고 이 작업을 시작해요.</p>
        </div>
      </div>
    );
  }
  const until = hourMinute(expiresAt);
  return (
    <div className="osync-wait-card is-unanswered" role="alert">
      <Icon3D name="warning" tone="amber" size="sm" className="osync-wait-icon" />
      <div>
        <b>발주오라 창이 아직 작업을 받지 않았어요 <small>보낸 지 {agoText(wait.waitedMs)}</small></b>
        <ol>
          <li>{platform.mobile
            ? <>휴대폰은 <b>발주오라 창(탭)이 화면에 떠 있어야</b> 시작돼요. 아래 <b>발주오라 창으로 가기</b>를 눌러 그 창으로 가 주세요.</>
            : <>아래 <b>발주오라 창으로 가기</b>를 눌러 발주오라 창을 앞으로 가져와 주세요.</>}</li>
          <li>그 창 오른쪽 아래에 <b>동기화</b> 버튼이 보이면 저절로 시작돼요. 버튼이 없으면 그 창에서 책갈피 <b>두고푸드 동기화</b>를 한 번 실행해 주세요{platform.mobile ? (platform.os === "ios" ? "(북마크 › 두고동기화)" : "(주소창에 두고동기화 → 별(★) 줄)") : ""}.</li>
          <li>로그인 화면이 나오면 먼저 로그인해 주세요. 로그인하면 이어서 시작돼요.</li>
          <li>그래도 시작되지 않으면 <b>동기화 취소</b>를 누르고 동기화 버튼을 다시 눌러 주세요.{until ? ` 이 작업은 ${until}까지 기다려요.` : ""}</li>
        </ol>
      </div>
    </div>
  );
}

function WaitingBlock({ state, kind, job, wait, text }: { state: OpsSyncState; kind: SyncKind; job: OpsJobView; wait: WaitingInfo; text: React.ReactNode }) {
  const saved = state.codes[job.id];
  const go = needsAttention(wait);
  return (
    <>
      <WaitingState wait={wait} expiresAt={job.expiresAt} text={text} />
      <BaljuoraJobCode jobId={job.id} code={saved?.code ?? null} expiresAt={job.expiresAt} onReissued={state.reissued} />
      <div className="osync-wait-actions">
        {saved?.consoleUrl && <BaljuoraWindowLink className="primary-action osync-open" href={saved.consoleUrl}><ExternalLink size={15} aria-hidden="true" /> {go ? "발주오라 창으로 가기" : "발주오라 관리자 창 다시 열기"}</BaljuoraWindowLink>}
        <CancelSyncButton state={state} kind={kind} confirm={false} />
      </div>
      {wait.stage !== "login" && wait.stage !== "queued" && <BaljuoraRunnerHint />}
    </>
  );
}

// 진행 중인 작업에서 발주오라 창 소식이 4분 넘게 없을 때(휴대폰에서 발주오라 탭이 뒤로 가 멈춤 · 창을 닫음 · 연결 끊김)
function SilentNotice({ state, kind, job }: { state: OpsSyncState; kind: SyncKind; job: OpsJobView | null | undefined }) {
  const running = Boolean(job && job.status === "running");
  const now = useNow(running, 5000);
  if (!job || !running) return null;
  const at = job.progress?.at ? parseTime(job.progress.at).getTime() : Number.NaN;
  if (!Number.isFinite(at) || now - at < BALJUORA_RUNNER_SILENT_MS) return null;
  const platform = detectInstallPlatform();
  return (
    <div className="osync-wait-card is-silent" role="alert">
      <Icon3D name="warning" tone="amber" size="sm" className="osync-wait-icon" />
      <div>
        <b>발주오라 창에서 {Math.floor((now - at) / 60_000)}분째 새 소식이 없어요</b>
        <p>{platform.mobile ? "휴대폰은 발주오라 창(탭)이 화면에 떠 있어야 진행돼요. 탭 목록에서 발주오라 창으로 가 주세요. " : "발주오라 창이 닫혔거나 연결이 끊겼을 수 있어요. 발주오라 창을 확인해 주세요. "}창을 닫았다면 동기화 취소를 누른 뒤 다시 눌러 주세요(소식이 30분 동안 없으면 저절로 끝나요).</p>
        <div className="osync-wait-actions">
          <CancelSyncButton state={state} kind={kind} />
        </div>
      </div>
    </div>
  );
}

// 취소 전에 DB센터에 반영한 것(전체 동기화를 반영 중에 취소했을 때 — 되돌리지 않음)
function appliedText(totals: FullSyncApplyTotals | null | undefined) {
  if (!totals) return "";
  const categories = totals.categoriesCreated + totals.categoriesRenamed + totals.categoriesMoved + totals.categoriesReordered;
  return [
    totals.linked ? `이름 같은 상품 연결 ${count(totals.linked)}개` : "",
    categories ? `카테고리 ${count(categories)}건` : "",
    totals.productsUpdated + totals.initialUpdated ? `바뀐 상품 ${count(totals.productsUpdated + totals.initialUpdated)}개` : "",
    totals.imported ? `새 상품 ${count(totals.imported)}개` : ""
  ].filter(Boolean).join(" · ");
}

// 취소한 뒤 한 줄(2026-12-05): 발주오라 창 오른쪽 아래에서 취소했거나, 반영 중에 취소해 일부가 DB센터에 반영됐을 때만(운영 홈에서 누른 취소는 알림으로 충분) · 2시간 동안
function CancelledPanel({ state, kind, runId, info, applied = null }: { state: OpsSyncState; kind: SyncKind; runId: string; info: SyncCancelInfo | null; applied?: FullSyncApplyTotals | null }) {
  const key = `cancel:${runId}`;
  const partial = appliedText(applied);
  if (!info || state.dismissed.has(key) || Date.now() - parseTime(info.at).getTime() > 2 * 3600_000) return null;
  if (info.from !== "runner" && !partial) return null;
  return (
    <section className="admin-card osync-panel is-cancelled" role="status">
      <div className="osync-panel-head"><Icon3D name="cross-mark" tone="slate" size="sm" className="osync-panel-icon" /><h2>{SYNC_KIND_LABELS[kind]}를 취소했어요 · {hourMinute(info.at)}</h2><button type="button" className="osync-close" onClick={() => state.dismiss(key)} aria-label="닫기"><X size={17} /></button></div>
      <p>{info.from === "runner" ? "발주오라 창 오른쪽 아래에서 취소했어요." : "운영 홈에서 취소했어요."} 남은 일은 하지 않았어요. 다시 하려면 동기화 버튼을 눌러 주세요.</p>
      {partial && <p className="osync-sub">취소 전에 DB센터에 반영한 것(그대로 둬요): {partial}</p>}
    </section>
  );
}

function OrdersPanel({ state }: { state: OpsSyncState }) {
  const { status, finishedOrders, dismissed } = state;
  const runner = Boolean(useBaljuoraRunner());
  // 최근 7일 주문 현황 칸을 누르면 그 상태의 주문 목록(2026-11-29)
  const [ordersTab, setOrdersTab] = useState<SalesOrderTab | null>(null);
  const closeOrders = useCallback(() => setOrdersTab(null), []);
  const job = status?.orders.job ?? null;
  const wait = useWaitingStage(job);
  if (job && isActiveJob(job)) {
    return (
      <section className="admin-card osync-panel" aria-live="polite">
        <div className="osync-panel-head">
          <Icon3D name={SYNC_ICONS.orders} tone="blue" size="sm" className="osync-panel-icon" />
          <h2>{job.status === "waiting" ? `주문 동기화 · ${waitingTitle(wait.stage, runner)}` : "주문 동기화 · 발주오라 주문을 읽는 중"}</h2>
        </div>
        {job.status === "waiting" ? (
          <WaitingBlock state={state} kind="orders" job={job} wait={wait} text={<>열린 <b>발주오라 관리자 창</b>에서 즐겨찾기의 <b>두고푸드 동기화</b>를 한 번 누르면 매출처·매입처·주문(상품 줄)·과세 여부를 읽어 DB센터에 맞춰요. 새 매입처는 공급사 관리에 등록해요.</>} />
        ) : (
          <>
            <div className="osync-bar"><div style={{ width: `${percentOf(job, 15)}%` }} /></div>
            <p>{job.progress?.message || "발주오라 주문을 읽는 중…"}</p>
            <SilentNotice state={state} kind="orders" job={job} />
          </>
        )}
      </section>
    );
  }
  if (job && job.status === "cancelled") return <CancelledPanel state={state} kind="orders" runId={job.id} info={status?.orders.cancelled ?? null} />;
  if (job && (job.status === "failed" || job.status === "expired") && !dismissed.has(job.id) && Date.now() - parseTime(job.createdAt).getTime() < 12 * 3600_000) {
    return (
      <section className="admin-card osync-panel is-error" role="status">
        <div className="osync-panel-head"><Icon3D name="warning" tone="amber" size="sm" className="osync-panel-icon" /><h2>{job.status === "expired" ? "책갈피를 누르지 않아 주문 동기화가 만료됐어요" : "발주오라 주문을 다 읽지 못했어요"}</h2><button type="button" className="osync-close" onClick={() => state.dismiss(job.id)} aria-label="닫기"><X size={17} /></button></div>
        <p>{job.status === "failed" && typeof job.summary?.error === "string" ? job.summary.error : "주문 동기화를 다시 눌러 주세요. 발주오라 관리자 창에 로그인돼 있는지도 확인해 주세요."}</p>
      </section>
    );
  }
  if (!finishedOrders) return null;
  const summary = finishedOrders;
  const recent = status?.orders.recent ?? null;
  const official = status?.orders.official ?? null;
  const suppliers = summary.suppliers;
  const recentTo = recent?.to ?? seoulDateKey();
  const recentFrom = recent?.from ?? addDays(recentTo, -6);
  return (
    <section className="admin-card osync-panel is-done" role="status">
      <div className="osync-panel-head"><Icon3D name="check-mark-button" tone="green" size="sm" className="osync-panel-icon" /><h2>주문 동기화 완료 · {formatSyncTime(summary.finishedAt)}</h2><button type="button" className="osync-close" onClick={state.closeOrders} aria-label="닫기"><X size={17} /></button></div>
      <p className="osync-sub">발주오라 → DB센터 · 주문일 {shortDate(summary.start)} ~ {shortDate(summary.end)}</p>
      <ul className="osync-facts">
        <li><span>주문</span><b>{count(summary.lines)}줄</b><em>{summary.newLines > 0 ? `새로 들어온 주문 ${count(summary.newOrders)}건 · ${count(summary.newLines)}줄` : "새로 들어온 주문 없음"}</em></li>
        <li><span>매출처(셀러)</span><b>{count(summary.buyers)}곳</b><em>{summary.newBuyers > 0 ? `새 매출처 ${count(summary.newBuyers)}곳 · ${names(summary.newBuyerNames)}` : "새 매출처 없음"}</em></li>
        <li><span>매입처(공급사)</span><b>{suppliers ? `${count(suppliers.read || suppliers.fromLines)}곳` : "-"}</b><em>{suppliers && suppliers.added > 0 ? `공급사 관리에 새로 등록 ${count(suppliers.added)}곳 · ${names(suppliers.names)}` : "새 매입처 없음"}{suppliers?.error ? " · 매입처 목록을 못 읽어 주문에 나온 매입처로 맞췄어요" : ""}</em></li>
      </ul>
      {official && official.items.length > 0 ? (
        <div className="osync-status" aria-label="최근 7일 주문 현황(발주오라 대시보드)">
          <span className="osync-status-title">최근 7일간 주문 현황 <small>발주오라 대시보드 그대로 · {formatSyncTime(official.at)} · 누르면 주문 목록</small></span>
          <div className="osync-chips">
            {official.items.map((item) => <button key={item.key} type="button" onClick={() => setOrdersTab(salesOrderTabFor(item.key))} title={`${item.label} 주문 목록 보기`} className={`osync-chip${item.key === "total" ? " is-total" : item.key === "cancelled" || item.key === "returned" || item.key === "exchanged" ? " is-cancel" : item.count > 0 ? " has-value" : ""}`}><em>{item.label}</em><b>{count(item.count)}</b></button>)}
          </div>
        </div>
      ) : recent && (
        <div className="osync-status" aria-label="최근 7일 주문 현황">
          <span className="osync-status-title">최근 7일 주문 현황 <small>{shortDate(recent.from)} ~ {shortDate(recent.to)} · 주문 상품 줄 · 누르면 주문 목록</small></span>
          <div className="osync-chips">
            {recent.byStatus.map((item) => <button key={item.status} type="button" onClick={() => setOrdersTab(salesOrderTabFor(item.status))} className={`osync-chip${item.lines > 0 ? " has-value" : ""}`}><em>{item.label}</em><b>{count(item.lines)}</b></button>)}
            <button type="button" onClick={() => setOrdersTab("all")} className="osync-chip is-total"><em>전체</em><b>{count(recent.total)}</b></button>
            <button type="button" onClick={() => setOrdersTab("cs")} className="osync-chip is-cancel"><em>취소·반품 처리</em><b>{count(recent.csLines ?? recent.cancelled)}</b></button>
          </div>
        </div>
      )}
      {!summary.complete && <p className="osync-warn">주문을 끝까지 읽지 못했어요{summary.error ? `: ${summary.error}` : ""}. 주문 동기화를 다시 눌러 주세요.</p>}
      <p className="osync-links">판매 현황(통계)·공급사 정산·세금계산서도 새 주문으로 계산돼요. <Link to="/admin/sales">판매 현황</Link> · <Link to="/admin/buyers">매출처</Link> · <Link to="/admin/suppliers">공급사 관리</Link> · <Link to="/admin/settlements">공급사 정산</Link></p>
      {ordersTab && <SalesOrdersModal from={recentFrom} to={recentTo} since={recent?.since ?? null} initialTab={ordersTab} onClose={closeOrders} />}
    </section>
  );
}

const STEPS: Array<{ key: ProductPhase; label: string }> = [
  { key: "reading", label: "발주오라 상품 읽기" },
  { key: "linking", label: "보낼 것 정하기" },
  { key: "sending", label: "발주오라로 보내기" }
];

function ProductSteps({ phase }: { phase: ProductPhase }) {
  const index = phase === "waiting" ? -1 : STEPS.findIndex((step) => step.key === phase);
  return (
    <ol className="osync-steps">
      {STEPS.map((step, position) => <li key={step.key} className={position < index ? "is-done" : position === index ? "is-current" : ""}><span>{position + 1}</span>{step.label}</li>)}
    </ol>
  );
}

function leftoverText(leftovers: Leftovers | null) {
  if (!leftovers) return [];
  return [
    leftovers.pull ? `발주오라에서 바뀐 상품 ${count(leftovers.pull)}개` : "",
    leftovers.initial ? `처음부터 다른 칸만 남은 상품 ${count(leftovers.initial)}개` : "",
    leftovers.only ? `발주오라에만 있는 상품 ${count(leftovers.only)}개` : "",
    leftovers.sameName ? `발주오라에 이름이 같은 상품 ${count(leftovers.sameName)}개(같은 상품으로 연결 필요)` : "",
    leftovers.newSupplier ? `새 매입처 상품 ${count(leftovers.newSupplier)}개(발주오라에서 첫 상품 등록 필요)` : "",
    leftovers.shippingUnlinked ? `배송비 정책 연결 필요 ${count(leftovers.shippingUnlinked)}개` : ""
  ].filter(Boolean);
}

function ProductsPanel({ state }: { state: OpsSyncState }) {
  const { status, busy, finishedProducts, dismissed, linkingExpired } = state;
  const runner = Boolean(useBaljuoraRunner());
  const products = status?.products;
  const phase = products?.phase ?? "idle";
  const compareJob = products?.compareJob ?? null;
  const pushJob = products?.pushJob ?? null;
  const wait = useWaitingStage(phase === "waiting" ? compareJob : null);
  if (products && ACTIVE_PHASES.includes(phase) && compareJob && !linkingExpired) {
    const activeJob = phase === "sending" ? pushJob : compareJob;
    const stalled = phase === "linking" && products.stalled;
    return (
      <section className="admin-card osync-panel is-products" aria-live="polite">
        <div className="osync-panel-head">
          <Icon3D name={SYNC_ICONS.products} tone="green" size="sm" className="osync-panel-icon" />
          <h2>{phase === "waiting" ? `상품 동기화 · ${waitingTitle(wait.stage, runner)}` : stalled ? "상품 동기화 · 발주오라 창이 보내기로 이어 가지 못했어요" : "상품 동기화 · DB센터 → 발주오라"}</h2>
        </div>
        <ProductSteps phase={phase} />
        {phase === "waiting" ? (
          <WaitingBlock state={state} kind="products" job={compareJob} wait={wait} text={<>열린 <b>발주오라 관리자 창</b>에서 즐겨찾기의 <b>두고푸드 동기화</b>를 <b>한 번만</b> 누르면 발주오라 상품을 읽고, 같은 창에서 이어서 DB센터에서 바꾼 상품을 발주오라로 보내요.</>} />
        ) : stalled ? (
          <>
            <p>발주오라 상품은 다 읽었는데 보내기를 시작하지 못했어요(발주오라 창을 닫았거나 연결이 끊김). <b>이어서 보내기</b>를 누르면 발주오라 창으로 보내기 작업을 보내요. 오른쪽 아래 동기화 버튼이 켜진 창이면 바로, 새로 열린 창이면 책갈피를 한 번 더 누르면 보내요.</p>
            <button type="button" className="primary-action osync-open" onClick={() => void state.continueProducts()} disabled={Boolean(busy)}><RefreshCw size={15} aria-hidden="true" /> 이어서 보내기</button>
          </>
        ) : (
          <>
            <div className="osync-bar"><div style={{ width: `${phase === "linking" ? 50 : percentOf(activeJob, 12)}%` }} /></div>
            <p>{phase === "linking" ? "방금 읽은 발주오라 값으로 보낼 변경을 정하는 중이에요. 발주오라 창을 닫지 말아 주세요." : activeJob?.progress?.message || PRODUCT_PHASE_TEXT[phase]}</p>
            {phase === "sending" && products.planned && <p className="osync-sub">보내는 것: {plannedText(products.planned)}</p>}
            {(phase === "reading" || phase === "sending") && <SilentNotice state={state} kind="products" job={activeJob} />}
          </>
        )}
      </section>
    );
  }
  if (products && phase === "cancelled" && compareJob) return <CancelledPanel state={state} kind="products" runId={compareJob.id} info={products.cancelled ?? null} />;
  const failedJob = phase === "failed" ? (pushJob && !["done", "waiting", "running"].includes(pushJob.status) ? pushJob : compareJob) : null;
  if (products && failedJob && failedJob.status !== "cancelled" && !dismissed.has(failedJob.id) && Date.now() - parseTime(failedJob.createdAt).getTime() < 12 * 3600_000) {
    return (
      <section className="admin-card osync-panel is-error" role="status">
        <div className="osync-panel-head"><Icon3D name="warning" tone="amber" size="sm" className="osync-panel-icon" /><h2>{failedJob.status === "expired" ? "책갈피를 누르지 않아 상품 동기화가 만료됐어요" : failedJob.type === "push" ? "발주오라로 다 보내지 못했어요" : "발주오라 상품을 다 읽지 못했어요"}</h2><button type="button" className="osync-close" onClick={() => state.dismiss(failedJob.id)} aria-label="닫기"><X size={17} /></button></div>
        <p>{typeof failedJob.summary?.error === "string" ? failedJob.summary.error : products.error ?? "상품 동기화를 다시 눌러 주세요. 발주오라 관리자 창에 로그인돼 있는지도 확인해 주세요."}</p>
      </section>
    );
  }
  if (linkingExpired && compareJob && !dismissed.has(compareJob.id)) {
    return (
      <section className="admin-card osync-panel is-error" role="status">
        <div className="osync-panel-head"><Icon3D name="warning" tone="amber" size="sm" className="osync-panel-icon" /><h2>상품을 읽은 지 오래돼 보내지 않았어요</h2><button type="button" className="osync-close" onClick={() => state.dismiss(compareJob.id)} aria-label="닫기"><X size={17} /></button></div>
        <p>발주오라 창이 보내기로 이어 가지 못한 채 30분이 지났어요. 최신 값으로 보내도록 상품 동기화를 다시 눌러 주세요.</p>
      </section>
    );
  }
  if (!finishedProducts) return null;
  const summary = finishedProducts;
  const left = leftoverText(summary.leftovers);
  return (
    <section className="admin-card osync-panel is-done" role="status">
      <div className="osync-panel-head"><Icon3D name="check-mark-button" tone="green" size="sm" className="osync-panel-icon" /><h2>상품 동기화 완료 · {formatSyncTime(summary.finishedAt)}</h2><button type="button" className="osync-close" onClick={state.closeProducts} aria-label="닫기"><X size={17} /></button></div>
      <p className="osync-sub">DB센터 → 발주오라{summary.received !== null ? ` · 발주오라 상품 ${count(summary.received)}개를 새로 읽음` : ""}</p>
      {summary.nothing || !summary.result ? (
        <p>보낼 변경이 없었어요. DB센터와 발주오라 상품이 같아요.</p>
      ) : (
        <ul className="osync-facts is-products">
          <li><span>신규 등록</span><b>{count(summary.result.created)}개</b><em>발주오라에 새로 올림{summary.planned ? ` · 보낸 ${count(summary.planned.creates)}개 중` : ""}</em></li>
          <li><span>바뀐 상품</span><b>{count(summary.result.updated)}개</b><em>가격·상품명·썸네일·카테고리·배송비·품절·노출 등{summary.planned ? ` · ${count(summary.planned.updates)}개 중` : ""}</em></li>
          <li><span>지운 상품</span><b>{count(summary.result.hidden)}개</b><em>발주오라 미노출·품절로 바꿈{summary.planned ? ` · ${count(summary.planned.hides)}개 중` : ""}</em></li>
          <li><span>카테고리</span><b>{count(summary.result.categoryApplied)}건</b><em>{summary.result.categorySkipped ? `못 한 것 ${count(summary.result.categorySkipped)}건` : "추가·이름 바꾸기"}</em></li>
          {(summary.planned?.bundles || summary.result.bundleCreated || summary.result.bundleUpdated || summary.result.bundleFailed) ? <li className={summary.result.bundleFailed ? "is-fail" : ""}><span>묶음상품</span><b>{count((summary.result.bundleCreated ?? 0) + (summary.result.bundleUpdated ?? 0))}개</b><em>{bundleResultText(summary.result)}</em></li> : null}
          {summary.result.failed > 0 && <li className="is-fail"><span>실패</span><b>{count(summary.result.failed)}개</b><em>아래 까닭을 확인해 주세요</em></li>}
        </ul>
      )}
      {summary.error && <p className="osync-warn">중간에 멈췄어요: {summary.error}</p>}
      {summary.failures.length > 0 && <ul className="osync-failures">{summary.failures.slice(0, 5).map((entry, index) => <li key={index}><b>{entry.name}</b> {entry.error}</li>)}</ul>}
      {left.length > 0 && <p className="osync-follow">저절로 바꾸지 않은 것: {left.join(" · ")} — <Link to="/admin/sync">발주오라 동기화 화면에서 보기</Link></p>}
    </section>
  );
}

function plannedText(planned: Counts) {
  return [
    planned.creates ? `신규 등록 ${count(planned.creates)}개` : "",
    planned.updates ? `바뀐 상품 ${count(planned.updates)}개` : "",
    planned.hides ? `지운 상품 미노출 ${count(planned.hides)}개` : "",
    planned.categories ? `카테고리 ${count(planned.categories)}건` : "",
    planned.bundles ? `묶음상품 ${count(planned.bundles)}개` : ""
  ].filter(Boolean).join(" · ") || "없음";
}

// 묶음상품 미리보기 아래 작은 글씨(새로 등록·고침 수, 아직 읽지 않음, 보내지 않는 묶음)
function BundlePreviewNotes({ bundles }: { bundles: BundlePreview }) {
  const notes = [
    !bundles.read ? "발주오라 묶음상품을 아직 읽지 않아, 이번에 먼저 읽고 같은 규칙으로 보내요" : "",
    bundles.unregistered > 0 ? `발주오라에 아직 없는 상품이 든 묶음 ${count(bundles.unregistered)}개는 그 상품이 등록된 뒤에 보내요` : "",
    bundles.manual > 0 ? `발주오라 묶음과 다르거나 겹치는 묶음 ${count(bundles.manual)}개는 옵션 묶음 관리에서 골라 맞춰요` : ""
  ].filter(Boolean);
  return (
    <>
      {bundles.count > 0 && <small className="osync-fields">새로 등록 {count(bundles.creates)} · DB센터대로 고침 {count(bundles.updates)}</small>}
      {bundles.samples.length > 0 && <small className="osync-samples">예: {bundles.samples.map((item) => item.name).join(", ")}{bundles.count > bundles.samples.length ? ` 외 ${count(bundles.count - bundles.samples.length)}개` : ""}</small>}
      {notes.map((note) => <small key={note} className="osync-fields is-warn">{note}</small>)}
    </>
  );
}

function bundleResultText(result: NonNullable<ProductsSummary["result"]>) {
  const parts = [`새로 등록 ${count(result.bundleCreated)}`, `고침 ${count(result.bundleUpdated)}`];
  if (result.bundleFailed) parts.push(`실패 ${count(result.bundleFailed)}`);
  return parts.join(" · ");
}

function ProductPreviewModal({ state, preview }: { state: OpsSyncState; preview: ProductPreview }) {
  const [options, setOptions] = useState<ProductOptions>({ updates: true, creates: true, hides: true, categories: true, bundles: true });
  // 체크 칸은 켜고 끄는 다섯 가지만(fields·visibleSkip은 발주오라 동기화 화면 맨 위 칸에서만 씀)
  const toggle = (key: ProductToggle) => setOptions((current) => ({ ...current, [key]: !current[key] }));
  const none = !options.updates && !options.creates && !options.hides && !options.categories && !options.bundles;
  const samples = (list: Sample[], total: number) => list.length > 0 ? <small className="osync-samples">예: {list.map((item) => item.name).join(", ")}{total > list.length ? ` 외 ${count(total - list.length)}개` : ""}</small> : null;
  const left = leftoverText(preview.leftovers);
  const choices: Array<{ key: ProductToggle; title: string; amount: string; text: string; extra?: React.ReactNode }> = [
    {
      key: "updates",
      title: "바뀐 상품 보내기",
      amount: `${count(preview.updates.count)}개`,
      text: "DB센터에서 고친 상품명·가격(공급가·수강생 단가·소비자가·매입원가)·썸네일·카테고리·배송비 정책·품절·노출·상품 정보를 발주오라에 맞춰요.",
      extra: (
        <>
          {preview.updates.fields.length > 0 && <small className="osync-fields">{preview.updates.fields.slice(0, 8).map((item) => `${BALJUORA_FIELD_SHORT_LABELS[item.field] ?? item.field} ${count(item.count)}`).join(" · ")}</small>}
          {preview.updates.conflicts > 0 && <small className="osync-fields is-warn">양쪽에서 바뀐 상품 {count(preview.updates.conflicts)}개는 DB센터 값으로 맞춰요</small>}
          {samples(preview.updates.samples, preview.updates.count)}
        </>
      )
    },
    { key: "creates", title: "신규 등록", amount: `${count(preview.creates.count)}개`, text: "발주오라에 없는 DB센터 공개 상품을 발주오라에 새로 올려요(같은 매입처 상품의 매입처·배송 설정을 복사).", extra: samples(preview.creates.samples, preview.creates.count) },
    { key: "hides", title: "지운 상품 숨기기", amount: `${count(preview.hides.count)}개`, text: "DB센터에서 지운 상품을 발주오라에서 미노출·품절로 바꿔요(발주오라 상품은 지우지 않아요).", extra: samples(preview.hides.samples, preview.hides.count) },
    { key: "categories", title: "카테고리 맞추기", amount: `${count(preview.categories.count)}건`, text: "DB센터에서 추가하거나 이름을 바꾼 카테고리를 발주오라 상품 카테고리에도 똑같이(브랜드별 제외).", extra: preview.categories.samples.length > 0 ? <small className="osync-samples">예: {preview.categories.samples.map((item) => item.name).join(", ")}</small> : null },
    ...(preview.bundles ? [{ key: "bundles" as const, title: "묶음상품", amount: `${count(preview.bundles.count)}개`, text: "옵션 묶음 관리에서 저장한 묶음을 발주오라 묶음상품으로 똑같이 묶어요(카테고리·상품명·상품 선택·상품 이미지 — 상세페이지·간략설명은 발주오라에서 직접).", extra: <BundlePreviewNotes bundles={preview.bundles} /> }] : [])
  ];
  return (
    <AdminSheetModal
      kicker="DB센터 → 발주오라"
      title="상품 동기화"
      description={<>발주오라 관리자 창에서 책갈피를 <b>한 번</b> 누르면 ① 발주오라 상품을 새로 읽고 ② 아래에서 고른 것만 발주오라로 보내요. {preview.compared && preview.lastCompareAt ? `숫자는 마지막으로 읽은 때(${formatSyncTime(preview.lastCompareAt)}) 기준이라 새로 읽으면 조금 달라질 수 있어요.` : ""}</>}
      onClose={state.closePreview}
      className="osync-modal"
      footer={(
        <>
          <button type="button" className="outline-button" onClick={state.closePreview}>취소</button>
          <button type="button" className="primary-action" onClick={() => void state.startProducts(options)} disabled={none || state.busy === "products"}>
            {state.busy === "products" ? <Loader2 className="osync-spin" size={16} aria-hidden="true" /> : <ExternalLink size={16} aria-hidden="true" />} 발주오라 창 열고 시작
          </button>
        </>
      )}
    >
      {!preview.compared && <p className="osync-note">아직 발주오라 상품을 읽은 적이 없어 보낼 수를 몰라요. 시작하면 먼저 발주오라 상품을 읽고 같은 규칙으로 보낼 것을 정해요.</p>}
      <div className="osync-choices">
        {choices.map((choice) => (
          <label key={choice.key} className={`osync-choice${options[choice.key] ? " is-on" : ""}`}>
            <input type="checkbox" checked={options[choice.key]} onChange={() => toggle(choice.key)} />
            <span className="osync-choice-body">
              <span className="osync-choice-title"><b>{choice.title}</b><em>{choice.amount}</em></span>
              <span className="osync-choice-text">{choice.text}</span>
              {choice.extra}
            </span>
          </label>
        ))}
      </div>
      <div className="osync-leftovers">
        <b>저절로 바꾸지 않는 것</b>
        {left.length > 0 ? <ul>{left.map((text) => <li key={text}>{text}</li>)}</ul> : <p>없어요.</p>}
        <p>발주오라에서 바뀐 값을 DB센터로 가져오거나, 처음부터 다른 칸의 방향을 고르는 일은 <Link to="/admin/sync" onClick={state.closePreview}>발주오라 동기화 화면</Link>에서 해요.</p>
      </div>
    </AdminSheetModal>
  );
}

// ─── 전체 동기화(2026-11-30) ─────────────────────────────────────────────────

const FULL_STEPS: Array<{ key: FullPhase; label: string }> = [
  { key: "reading", label: "발주오라 읽기" },
  { key: "applying", label: "DB센터에 반영" },
  { key: "sending", label: "발주오라로 보내기" }
];

function FullSteps({ phase }: { phase: FullPhase }) {
  const index = phase === "waiting" ? -1 : phase === "linking" ? 2 : FULL_STEPS.findIndex((step) => step.key === phase);
  return (
    <ol className="osync-steps">
      {FULL_STEPS.map((step, position) => <li key={step.key} className={position < index ? "is-done" : position === index ? "is-current" : ""}><span>{position + 1}</span>{step.label}</li>)}
    </ol>
  );
}

function fieldText(fields: FieldCount[], limit = 6) {
  return fields.slice(0, limit).map((item) => `${BALJUORA_FIELD_SHORT_LABELS[item.field] ?? item.field} ${count(item.count)}`).join(" · ");
}

function categoryText(parts: { creates?: number; created?: number; renames?: number; renamed?: number; moves?: number; moved?: number; reorders?: number; reordered?: number }) {
  return [
    (parts.creates ?? parts.created) ? `새로 만들기 ${count(parts.creates ?? parts.created)}` : "",
    (parts.renames ?? parts.renamed) ? `이름 ${count(parts.renames ?? parts.renamed)}` : "",
    (parts.moves ?? parts.moved) ? `자리 ${count(parts.moves ?? parts.moved)}` : "",
    (parts.reorders ?? parts.reordered) ? `순서 ${count(parts.reorders ?? parts.reordered)}` : ""
  ].filter(Boolean).join(" · ");
}

function fullLeftoverText(leftovers: FullLeftovers | null) {
  if (!leftovers) return [];
  return [
    leftovers.initial ? `처음부터 다른 상품 정보 칸 ${count(leftovers.initial)}개 상품` : "",
    leftovers.categoryNames ? `처음부터 다른 카테고리 이름 ${count(leftovers.categoryNames)}개` : "",
    leftovers.categoryDeletedInDoogo ? `DB센터에서 지운 카테고리 ${count(leftovers.categoryDeletedInDoogo)}개(발주오라에는 남아 있음)` : "",
    leftovers.categoryDeletedInBaljuora ? `발주오라에서 지운 카테고리 ${count(leftovers.categoryDeletedInBaljuora)}개(DB센터에는 남아 있음)` : "",
    leftovers.sameName ? `발주오라에 이름이 같은 상품 ${count(leftovers.sameName)}개(같은 상품으로 연결 필요)` : "",
    leftovers.newSupplier ? `새 매입처 상품 ${count(leftovers.newSupplier)}개(발주오라에서 첫 상품 등록 필요)` : "",
    leftovers.shippingUnlinked ? `배송비 정책 연결 필요 ${count(leftovers.shippingUnlinked)}개` : "",
    leftovers.deletedLinked ? `DB센터에서 지운 상품과 이어진 발주오라 상품 ${count(leftovers.deletedLinked)}개` : "",
    leftovers.pullSkipped ? `가져오지 못한 칸 ${count(leftovers.pullSkipped)}개(이유는 동기화 화면)` : ""
  ].filter(Boolean);
}

function FullSyncPanel({ state }: { state: OpsSyncState }) {
  const { status, busy, finishedFull, dismissed, fullExpired } = state;
  const runner = Boolean(useBaljuoraRunner());
  const full = status?.full ?? EMPTY_FULL_STATUS;
  const phase = full.phase;
  const compareJob = full.compareJob;
  const pushJob = full.pushJob;
  const wait = useWaitingStage(phase === "waiting" ? compareJob : null);
  if (FULL_ACTIVE_PHASES.includes(phase) && compareJob && !fullExpired) {
    const activeJob = phase === "sending" ? pushJob : compareJob;
    const stalled = full.stalled && (phase === "applying" || phase === "linking");
    const apply = full.apply;
    const applyPercent = apply && apply.total > 0 ? Math.min(100, Math.max(4, Math.round((apply.done / apply.total) * 100))) : 40;
    return (
      <section className="admin-card osync-panel is-full" aria-live="polite">
        <div className="osync-panel-head">
          <Icon3D name={SYNC_ICONS.full} tone="amber" size="sm" className="osync-panel-icon" />
          <h2>{phase === "waiting" ? `전체 동기화 · ${waitingTitle(wait.stage, runner)}` : stalled ? "전체 동기화 · 발주오라 창이 이어 가지 못했어요" : "전체 동기화 · DB센터 ↔ 발주오라"}</h2>
        </div>
        <FullSteps phase={phase} />
        {phase === "waiting" ? (
          <WaitingBlock state={state} kind="full" job={compareJob} wait={wait} text={<>열린 <b>발주오라 관리자 창</b>에서 즐겨찾기의 <b>두고푸드 동기화</b>를 <b>한 번만</b> 누르면 ① 주문·매출처·매입처·상품·카테고리·배송 정책을 읽고 ② 발주오라에서 바뀐 것을 DB센터에 반영한 뒤 ③ 같은 창에서 DB센터에서 바뀐 것을 발주오라로 보내요.</>} />
        ) : stalled ? (
          <>
            <p>발주오라 값은 다 읽었는데 발주오라 창이 이어 가지 못했어요(창을 닫았거나 연결이 끊김). <b>이어서 맞추기</b>를 누르면 이 화면에서 DB센터 반영을 마치고, 발주오라 창으로 보내기 작업을 보내요. 오른쪽 아래 동기화 버튼이 켜진 창이면 바로, 새로 열린 창이면 책갈피를 한 번 더 누르면 보내요.</p>
            <button type="button" className="primary-action osync-open" onClick={() => void state.continueFull()} disabled={Boolean(busy)}>{busy === "full-continue" ? <Loader2 className="osync-spin" size={15} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />} 이어서 맞추기</button>
          </>
        ) : (
          <>
            <div className="osync-bar"><div style={{ width: `${phase === "applying" ? applyPercent : phase === "linking" ? 60 : percentOf(activeJob, 12)}%` }} /></div>
            <p>{phase === "applying" ? `DB센터에 발주오라 변경을 반영하는 중 · ${apply?.stepLabel ?? ""}${apply && apply.total > 0 ? ` ${count(apply.done)} / ${count(apply.total)}` : ""}. 발주오라 창을 닫지 말아 주세요.` : phase === "linking" ? "DB센터 반영을 마치고 발주오라로 보낼 변경을 정하는 중이에요. 발주오라 창을 닫지 말아 주세요." : activeJob?.progress?.message || FULL_PHASE_TEXT[phase]}</p>
            {phase === "applying" && state.autoApplying && <p className="osync-sub osync-auto-apply" role="status">발주오라 창이 멈춰 있어(휴대폰에서 다른 탭·앱을 보는 중) <b>이 화면이 DB센터 반영을 이어서 하고 있어요</b>. 반영이 끝나면 발주오라로 보내기는 발주오라 창으로 돌아가면 이어져요.</p>}
            {phase === "applying" && apply && (apply.totals.productsUpdated + apply.totals.imported + apply.totals.linked + apply.totals.categoriesCreated + apply.totals.categoriesRenamed) > 0 && (
              <p className="osync-sub">지금까지: {[
                apply.totals.linked ? `이름 같은 상품 연결 ${count(apply.totals.linked)}` : "",
                (apply.totals.categoriesCreated + apply.totals.categoriesRenamed + apply.totals.categoriesMoved) ? `카테고리 ${count(apply.totals.categoriesCreated + apply.totals.categoriesRenamed + apply.totals.categoriesMoved)}` : "",
                apply.totals.productsUpdated ? `상품 ${count(apply.totals.productsUpdated)}개 반영` : "",
                apply.totals.imported ? `새 상품 ${count(apply.totals.imported)}개 등록` : ""
              ].filter(Boolean).join(" · ")}</p>
            )}
            {phase === "sending" && full.planned && <p className="osync-sub">보내는 것: {plannedText(full.planned)}</p>}
            {(phase === "reading" || phase === "sending") && <SilentNotice state={state} kind="full" job={activeJob} />}
          </>
        )}
      </section>
    );
  }
  if (phase === "cancelled" && compareJob) return <CancelledPanel state={state} kind="full" runId={compareJob.id} info={full.cancelled ?? null} applied={full.apply?.startedAt ? full.apply.totals : null} />;
  const failedJob = phase === "failed" ? (pushJob && !["done", "waiting", "running"].includes(pushJob.status) ? pushJob : compareJob) : null;
  if (failedJob && failedJob.status !== "cancelled" && !dismissed.has(failedJob.id) && Date.now() - parseTime(failedJob.createdAt).getTime() < 12 * 3600_000) {
    return (
      <section className="admin-card osync-panel is-error" role="status">
        <div className="osync-panel-head"><Icon3D name="warning" tone="amber" size="sm" className="osync-panel-icon" /><h2>{failedJob.status === "expired" ? "책갈피를 누르지 않아 전체 동기화가 만료됐어요" : failedJob.type === "push" ? "발주오라로 다 보내지 못했어요" : "발주오라 값을 다 읽지 못했어요"}</h2><button type="button" className="osync-close" onClick={() => state.dismiss(failedJob.id)} aria-label="닫기"><X size={17} /></button></div>
        <p>{typeof failedJob.summary?.error === "string" ? failedJob.summary.error : full.error ?? "전체 동기화를 다시 눌러 주세요. 발주오라 관리자 창에 로그인돼 있는지도 확인해 주세요."}</p>
      </section>
    );
  }
  if (fullExpired && compareJob && !dismissed.has(compareJob.id)) {
    return (
      <section className="admin-card osync-panel is-error" role="status">
        <div className="osync-panel-head"><Icon3D name="warning" tone="amber" size="sm" className="osync-panel-icon" /><h2>발주오라 값을 읽은 지 오래돼 맞추지 않았어요</h2><button type="button" className="osync-close" onClick={() => state.dismiss(compareJob.id)} aria-label="닫기"><X size={17} /></button></div>
        <p>발주오라 창이 이어 가지 못한 채 30분이 지났어요. 최신 값으로 맞추도록 전체 동기화를 다시 눌러 주세요.</p>
      </section>
    );
  }
  if (!finishedFull) return null;
  const summary = finishedFull;
  const orders = summary.orders;
  const apply = summary.apply;
  const categories = apply.categories;
  const left = fullLeftoverText(summary.leftovers);
  const inCategory = categories ? categoryText(categories) : "";
  return (
    <section className="admin-card osync-panel is-done is-full-done" role="status">
      <div className="osync-panel-head"><Icon3D name="check-mark-button" tone="green" size="sm" className="osync-panel-icon" /><h2>전체 동기화 완료 · {formatSyncTime(summary.finishedAt)}</h2><button type="button" className="osync-close" onClick={state.closeFull} aria-label="닫기"><X size={17} /></button></div>
      <p className="osync-sub">DB센터 ↔ 발주오라{summary.received !== null ? ` · 발주오라 상품 ${count(summary.received)}개를 새로 읽음` : ""}{orders ? ` · 주문일 ${shortDate(orders.start)} ~ ${shortDate(orders.end)}` : ""}</p>
      <div className="osync-dir">
        <span className="osync-dir-title">발주오라 → DB센터</span>
        <ul className="osync-facts is-products">
          {orders && <li><span>주문</span><b>{count(orders.lines)}줄</b><em>{orders.newLines > 0 ? `새로 들어온 주문 ${count(orders.newOrders)}건 · ${count(orders.newLines)}줄` : "새로 들어온 주문 없음"}</em></li>}
          {orders && <li><span>매출처·매입처</span><b>{count(orders.buyers)}곳</b><em>{[orders.newBuyers > 0 ? `새 매출처 ${count(orders.newBuyers)}곳 · ${names(orders.newBuyerNames)}` : "새 매출처 없음", orders.suppliers && orders.suppliers.added > 0 ? `새 매입처 ${count(orders.suppliers.added)}곳 공급사 관리에 등록` : "새 매입처 없음"].join(" · ")}</em></li>}
          <li><span>바뀐 상품 반영</span><b>{count(apply.productsUpdated + apply.initialUpdated)}개</b><em>발주오라에서 바꾼 가격·품절·노출·카테고리·배송 정책 등{apply.linked ? ` · 이름 같은 상품 연결 ${count(apply.linked)}개` : ""}</em></li>
          <li><span>새 상품 등록</span><b>{count(apply.imported)}개</b><em>발주오라에만 있던 상품 · {summary.options.importVisibility === "hidden" ? "숨김으로" : "발주오라 노출·품절 그대로"}</em></li>
          <li><span>카테고리</span><b>{count((categories?.created ?? 0) + (categories?.renamed ?? 0) + (categories?.moved ?? 0))}건</b><em>{inCategory || "발주오라와 같음"}</em></li>
        </ul>
      </div>
      <div className="osync-dir">
        <span className="osync-dir-title">DB센터 → 발주오라</span>
        {summary.nothing || !summary.result ? (
          <p>보낼 변경이 없었어요. DB센터에서 바뀐 것이 발주오라와 같아요.</p>
        ) : (
          <ul className="osync-facts is-products">
            <li><span>신규 등록</span><b>{count(summary.result.created)}개</b><em>발주오라에 새로 올림{summary.planned ? ` · 보낸 ${count(summary.planned.creates)}개 중` : ""}</em></li>
            <li><span>바뀐 상품</span><b>{count(summary.result.updated)}개</b><em>가격·상품명·썸네일·카테고리·배송비·품절·노출 등{summary.planned ? ` · ${count(summary.planned.updates)}개 중` : ""}</em></li>
            <li><span>지운 상품</span><b>{count(summary.result.hidden)}개</b><em>발주오라 미노출·품절로 바꿈</em></li>
            <li><span>카테고리</span><b>{count(summary.result.categoryApplied)}건</b><em>{summary.result.categorySkipped ? `못 한 것 ${count(summary.result.categorySkipped)}건` : "추가·이름 바꾸기"}</em></li>
            {(summary.planned?.bundles || summary.result.bundleCreated || summary.result.bundleUpdated || summary.result.bundleFailed) ? <li className={summary.result.bundleFailed ? "is-fail" : ""}><span>묶음상품</span><b>{count((summary.result.bundleCreated ?? 0) + (summary.result.bundleUpdated ?? 0))}개</b><em>{bundleResultText(summary.result)}</em></li> : null}
            {summary.result.failed > 0 && <li className="is-fail"><span>실패</span><b>{count(summary.result.failed)}개</b><em>아래 까닭을 확인해 주세요</em></li>}
          </ul>
        )}
      </div>
      {summary.error && <p className="osync-warn">중간에 멈췄어요: {summary.error}</p>}
      {orders && !orders.complete && <p className="osync-warn">주문을 끝까지 읽지 못했어요{orders.error ? `: ${orders.error}` : ""}. 주문 동기화를 다시 눌러 주세요.</p>}
      {summary.failures.length > 0 && <ul className="osync-failures">{summary.failures.slice(0, 6).map((entry, index) => <li key={index}><b>{entry.name}</b> {entry.error}</li>)}</ul>}
      {left.length > 0 && <p className="osync-follow">저절로 바꾸지 않은 것: {left.join(" · ")} — <Link to="/admin/sync">발주오라 동기화 화면</Link> · <Link to="/admin/categories">상품 카테고리</Link></p>}
      <p className="osync-links">판매 현황·공급사 정산·세금계산서도 새 주문으로 계산돼요. <Link to="/admin/sales">판매 현황</Link> · <Link to="/admin/buyers">매출처</Link> · <Link to="/admin/suppliers">공급사 관리</Link></p>
    </section>
  );
}

function FullSyncPreviewModal({ state, preview }: { state: OpsSyncState; preview: FullPreview }) {
  const [options, setOptions] = useState<FullSyncOptions>(DEFAULT_FULL_SYNC_OPTIONS);
  const change = (next: Partial<FullSyncOptions>) => {
    const merged = { ...options, ...next };
    setOptions(merged);
    void state.refreshFullPreview(merged);
  };
  const samples = (list: Sample[], total: number) => list.length > 0 ? <small className="osync-samples">예: {list.map((item) => item.name).join(", ")}{total > list.length ? ` 외 ${count(total - list.length)}개` : ""}</small> : null;
  const incoming = preview.incoming;
  const outgoing = preview.outgoing;
  const inCategory = categoryText(incoming.categories);
  const leftovers = fullLeftoverText({ initial: 0, categoryNames: 0, pullSkipped: 0, ...preview.leftovers });
  const initialTotal = preview.initial.products + preview.initial.categories;
  return (
    <AdminSheetModal
      kicker="DB센터 ↔ 발주오라"
      title="전체 동기화"
      description={<>발주오라 관리자 창에서 책갈피를 <b>한 번</b> 누르면 ① 발주오라 주문·매출처·매입처·상품·카테고리·배송 정책을 읽고 ② 발주오라에서 바뀐 것을 DB센터에 반영한 뒤 ③ DB센터에서 바뀐 것을 발주오라로 보내요. {preview.compared && preview.lastCompareAt ? `숫자는 마지막으로 읽은 때(${formatSyncTime(preview.lastCompareAt)}) 기준이라 새로 읽으면 조금 달라질 수 있어요.` : ""}</>}
      onClose={state.closeFullPreview}
      className="osync-modal osync-full-modal"
      footer={(
        <>
          <button type="button" className="outline-button" onClick={state.closeFullPreview}>취소</button>
          <button type="button" className="primary-action osync-full-start" onClick={() => void state.startFull(options)} disabled={state.busy === "full"}>
            {state.busy === "full" ? <Loader2 className="osync-spin" size={16} aria-hidden="true" /> : <ExternalLink size={16} aria-hidden="true" />} 발주오라 창 열고 시작
          </button>
        </>
      )}
    >
      {!preview.compared && <p className="osync-note">아직 발주오라 상품을 읽은 적이 없어 수를 몰라요. 시작하면 먼저 발주오라를 읽고 같은 규칙으로 맞춰요.</p>}
      <div className={`osync-full-sections${state.fullPreviewLoading ? " is-loading" : ""}`}>
        <section className="osync-full-section is-in">
          <h3><span className="osync-dir-badge is-in">발주오라 → DB센터</span> 가져오기</h3>
          <ul className="osync-full-rows">
            <li><b>주문·매출처·매입처</b><em>최근 {count(preview.salesMonths)}개월</em><small>주문 상품 줄·매출처(셀러)·과세 여부·대시보드 숫자를 맞추고, 새 매입처는 공급사 관리에 등록해요(있는 공급사는 그대로).</small></li>
            <li><b>발주오라에서 바뀐 상품</b><em>{count(incoming.products.count)}개</em><small>{incoming.products.fields.length > 0 ? fieldText(incoming.products.fields) : "발주오라에서 바꾼 가격·품절·노출·카테고리·배송 정책·상품 정보를 DB센터에 반영해요."}</small>{samples(incoming.products.samples, incoming.products.count)}</li>
            <li>
              <b>발주오라에만 있는 상품</b><em>{count(incoming.imports.count)}개</em>
              <small>DB센터에 새로 등록해요{incoming.imports.count > 0 ? ` (발주오라 노출 ${count(incoming.imports.visible)}개)` : ""}. DB센터에서 지운 상품과 같은 상품코드는 되살리지 않고 발주오라에서 숨겨요.</small>
              {samples(incoming.imports.samples, incoming.imports.count)}
              <span className="osync-seg" role="radiogroup" aria-label="발주오라에만 있는 상품 등록 방법">
                {(["baljuora", "hidden"] as FullSyncImportVisibility[]).map((value) => (
                  <label key={value} className={options.importVisibility === value ? "is-on" : ""}><input type="radio" name="osync-import" checked={options.importVisibility === value} onChange={() => change({ importVisibility: value })} />{FULL_SYNC_IMPORT_LABELS[value]}</label>
                ))}
              </span>
            </li>
            {incoming.sameName > 0 && <li><b>이름 같은 상품 연결</b><em>{count(incoming.sameName)}개</em><small>DB센터에만 있는 상품과 이름이 같은 발주오라 상품을 같은 상품으로 이어요(DB센터 상품코드를 발주오라 코드로).</small></li>}
            <li><b>카테고리</b><em>{inCategory || "같음"}</em><small>발주오라에만 있는 카테고리를 만들고, 발주오라에서 바꾼 이름·자리·순서를 DB센터에 맞춰요(브랜드별 포함).</small>{incoming.categories.samples.length > 0 && <small className="osync-samples">예: {incoming.categories.samples.join(", ")}</small>}</li>
            <li><b>배송 정책</b><em>상품마다</em><small>발주오라에서 바꾼 매출배송정책을 연결된 DB센터 배송 정책으로 — 연결된 정책이 없으면 같은 내용으로 만들어 이어요.</small></li>
          </ul>
        </section>
        <section className="osync-full-section is-out">
          <h3><span className="osync-dir-badge is-out">DB센터 → 발주오라</span> 보내기</h3>
          <ul className="osync-full-rows">
            <li><b>DB센터에서 바뀐 상품</b><em>{count(outgoing.updates.count)}개</em><small>{outgoing.updates.fields.length > 0 ? fieldText(outgoing.updates.fields) : "DB센터에서 고친 상품명·가격·썸네일·카테고리·배송비 정책·품절·노출·상품 정보를 발주오라에 맞춰요."}</small>{outgoing.updates.conflicts > 0 && <small className="osync-fields is-warn">양쪽에서 바뀐 상품 {count(outgoing.updates.conflicts)}개는 DB센터 값으로 맞춰요</small>}{samples(outgoing.updates.samples, outgoing.updates.count)}</li>
            <li><b>신규 등록</b><em>{count(outgoing.creates.count)}개</em><small>발주오라에 없는 DB센터 공개 상품을 발주오라에 새로 올려요.</small>{samples(outgoing.creates.samples, outgoing.creates.count)}</li>
            <li><b>지운 상품 숨기기</b><em>{count(outgoing.hides.count)}개</em><small>DB센터에서 지운 상품을 발주오라에서 미노출·품절로 바꿔요(발주오라 상품은 지우지 않아요).</small></li>
            <li><b>카테고리</b><em>{count(outgoing.categories.count)}건</em><small>DB센터에만 있는 카테고리와 DB센터에서 바꾼 이름을 발주오라에도 똑같이(브랜드별 제외).</small>{outgoing.categories.samples.length > 0 && <small className="osync-samples">예: {outgoing.categories.samples.join(", ")}</small>}</li>
            {outgoing.bundles && <li><b>묶음상품</b><em>{count(outgoing.bundles.count)}개</em><small>옵션 묶음 관리에서 저장한 묶음을 발주오라 묶음상품으로 똑같이(카테고리·상품명·상품 선택·상품 이미지).</small><BundlePreviewNotes bundles={outgoing.bundles} /></li>}
          </ul>
        </section>
        <section className="osync-full-section is-initial">
          <h3>처음부터 다른 값 <small>어느 쪽이 바꿨는지 모르는 것</small></h3>
          <p className="osync-full-initial">{initialTotal > 0 ? <>상품 정보 칸(판매 상태·노출·원산지 등) <b>{count(preview.initial.products)}개 상품</b>{preview.initial.fields.length > 0 ? ` · ${fieldText(preview.initial.fields, 4)}` : ""}{preview.initial.categories > 0 ? <> · 카테고리 이름 <b>{count(preview.initial.categories)}개</b></> : ""}</> : "없어요."}</p>
          {preview.initial.samples.length > 0 && <small className="osync-samples">예: {preview.initial.samples.join(", ")}</small>}
          <span className="osync-seg" role="radiogroup" aria-label="처음부터 다른 값 맞추는 방향">
            {(["keep", "doogo", "baljuora"] as FullSyncInitialPolicy[]).map((value) => (
              <label key={value} className={options.initial === value ? "is-on" : ""}><input type="radio" name="osync-initial" checked={options.initial === value} onChange={() => change({ initial: value })} />{FULL_SYNC_INITIAL_LABELS[value]}</label>
            ))}
          </span>
          <small className="osync-samples">공개 단가표 노출과 이어진 칸이 있어요. 잘 모르겠으면 '그대로 두기'로 두고 발주오라 동기화 화면에서 상품을 보며 고르세요.</small>
        </section>
      </div>
      <div className="osync-leftovers">
        <b>저절로 바꾸지 않는 것</b>
        {leftovers.length > 0 ? <ul>{leftovers.map((text) => <li key={text}>{text}</li>)}</ul> : <p>없어요.</p>}
        <p>지운 카테고리는 양쪽에서 저절로 지우지 않아요. 확인은 <Link to="/admin/sync" onClick={state.closeFullPreview}>발주오라 동기화 화면</Link>에서 해요.</p>
      </div>
    </AdminSheetModal>
  );
}

// 머리 아래 한 줄 전체: 진행 칸·끝난 요약(전체 → 주문 → 상품 순서), 상품·전체 동기화 미리보기 팝업
export function OpsSyncPanel({ state }: { state: OpsSyncState }) {
  return (
    <>
      <FullSyncPanel state={state} />
      <OrdersPanel state={state} />
      <ProductsPanel state={state} />
      {state.preview && <ProductPreviewModal state={state} preview={state.preview} />}
      {state.fullPreview && <FullSyncPreviewModal state={state} preview={state.fullPreview} />}
    </>
  );
}
