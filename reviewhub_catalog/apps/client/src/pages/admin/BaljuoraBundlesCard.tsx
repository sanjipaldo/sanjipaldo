// 옵션 묶음 관리 맨 위 '발주오라 묶음상품'(2026-11-30 관리자 요청 "DB센터에서 묶은 옵션 묶음을 발주오라에도 똑같은 묶음상품으로 —
// 카테고리·상품명·상품 선택·상품이미지까지만, 상세페이지·간략설명은 우리가 따로 · 자동 묶음 254개를 저장한 묶음으로 싹 옮기면서
// 발주오라 묶음상품 리스트와 같은지 보여 줘").
// ① '발주오라 묶음 읽고 비교' = 비교 작업(발주오라 상품 + 묶음상품, 발주오라 창에서 책갈피 한 번) → 저장한 묶음·자동 묶음과 발주오라 묶음을 짝지어
//    같음 · 다름 · 발주오라에 없음 · 겹침 · 발주오라에만 있음
// ② '자동 묶음 N개 모두 저장' = 이대로 저장과 같게(옵션 순서 일반공급가 낮은 순, 옵션 이름·이미지는 자동) — 똑같은 발주오라 묶음은 바로 연결
// ③ '발주오라로 보내기' = 없는 묶음 새로 등록 + DB센터에서 바꾼 연결 묶음 고치기 + 비교 창에서 고른 묶음(DB센터대로 맞추기 · 겹쳐도 새로 등록)
// 운영 홈 '상품 동기화'·'전체 동기화'도 ③을 함께 합니다(같은 작업에서 새로 등록한 상품이 든 묶음까지).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, ExternalLink, GitCompare, Layers, Loader2, RefreshCw, Save, Send, X } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import { clearJobCode, latestJobCode, saveJobCode } from "@/lib/baljuora-job-code";
import { runnerOpenMessage } from "@/lib/baljuora-window";
import { AdminSheetModal } from "./admin-sheet-modal";
import { BaljuoraJobCode, type ReissuedJobCode } from "./BaljuoraJobCode";
import { BaljuoraRunnerHint, BaljuoraWindowLink, useBaljuoraOpener } from "./baljuora-window-ui";
import "./baljuora-bundles.css";

export type BundleStatus = "same" | "differs" | "missing" | "overlap";
type NamedId = { id: string; name: string };
export type BundleOverviewGroup = {
  id: string;
  auto: boolean;
  key: string | null;
  name: string;
  categoryId: string | null;
  imageUrl: string | null;
  size: number;
  status: BundleStatus;
  change: "doogo" | "baljuora" | "both" | "initial" | null;
  linked: boolean;
  bundle: { id: string; name: string; size: number | null; imageUrl: string | null; isVisible: boolean | null } | null;
  unregistered: NamedId[];
  added: NamedId[];
  removed: NamedId[];
  nameDiffers: boolean;
  orderDiffers: boolean;
  bundleProductsUnknown: boolean;
  overlaps: Array<{ bundleId: string; name: string; shared: number }>;
  autoAction: "create" | "update" | null;
};
export type BundleOverview = {
  ready: boolean;
  read: { at: string; complete: boolean; error: string | null; count: number } | null;
  counts: { saved: number; auto: number; same: number; differs: number; missing: number; overlap: number; unregistered: number; baljuoraOnly: number; autoSame: number; willCreate: number; willUpdate: number };
  groups: BundleOverviewGroup[];
  baljuoraOnly: Array<{ id: string; name: string; size: number | null; imageUrl: string | null; isVisible: boolean | null; overlaps: Array<{ groupId: string; name: string; shared: number }> }>;
  lastPush: { at: string; jobId: string; created: number; updated: number; failed: number; failures: Array<{ name: string; error: string }> } | null;
};
type JobView = {
  id: string;
  type: "compare" | "push" | "sales";
  status: "waiting" | "running" | "done" | "failed" | "expired" | "cancelled";
  expiresAt: string;
  progress: { done: number; total: number; message: string } | null;
  summary: Record<string, unknown> | null;
};
type Job = { view: JobView; code: string; consoleUrl: string; kind: "read" | "push" };

const JOB_TYPE = { read: "bundle-read", push: "bundle-push" } as const;
const STATUS_TEXT: Record<JobView["status"], string> = { waiting: "발주오라 창에서 시작을 기다리는 중", running: "발주오라 창에서 하는 중", done: "끝났어요", failed: "끝내지 못했어요", expired: "작업 코드가 만료됐어요", cancelled: "취소했어요" };
export const BUNDLE_STATUS_TEXT: Record<BundleStatus, string> = { same: "발주오라와 같음", differs: "발주오라와 다름", missing: "발주오라에 없음", overlap: "겹치는 발주오라 묶음" };
const count = (value: number | null | undefined) => Number(value ?? 0).toLocaleString("ko-KR");

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "처리하지 못했어요.");
  return payload.data;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function readTime(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function Thumb({ src }: { src: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <span className="bbx-thumb is-empty" aria-hidden="true"><Layers size={16} /></span>;
  return <img className="bbx-thumb" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

const names = (list: NamedId[], total?: number) => {
  const shown = list.map((item) => item.name || item.id.slice(0, 8)).slice(0, 4).join(", ");
  const rest = (total ?? list.length) - Math.min(list.length, 4);
  return rest > 0 ? `${shown} 외 ${count(rest)}개` : shown;
};

/** 비교 한 줄 아래 작은 설명(무엇이 다른지·왜 보내지 않는지) */
export function bundleDiffText(group: BundleOverviewGroup) {
  const parts: string[] = [];
  if (group.status === "missing") parts.push(group.auto ? "저장하면 발주오라에 새로 등록해요" : "다음 동기화 때 발주오라에 새로 등록해요");
  if (group.status === "overlap") parts.push(`상품 일부가 다른 발주오라 묶음에 있어요(${group.overlaps.map((overlap) => `${overlap.name} ${overlap.shared}개`).join(", ")})`);
  if (group.nameDiffers && group.bundle) parts.push(`이름 다름(발주오라: ${group.bundle.name})`);
  if (group.added.length > 0) parts.push(`DB센터에만: ${names(group.added)}`);
  if (group.removed.length > 0) parts.push(`발주오라에만: ${names(group.removed)}`);
  if (group.status === "same" && group.orderDiffers) parts.push("순서만 달라요");
  if (group.bundleProductsUnknown) parts.push("발주오라 묶음의 상품을 읽지 못했어요");
  if (group.unregistered.length > 0) parts.push(`발주오라에 아직 없는 상품 ${count(group.unregistered.length)}개(${names(group.unregistered)}) — 상품 동기화가 등록하며 함께 묶어요`);
  if (group.status === "differs" && !group.auto) {
    if (group.change === "doogo" || group.change === "both") parts.push("DB센터에서 바꿨어요 → 다음 동기화 때 발주오라 묶음도 고쳐요");
    else if (group.change === "baljuora") parts.push("발주오라에서 바꿨어요(저절로 덮어쓰지 않음)");
    else parts.push("처음부터 달라요(고르면 DB센터대로 맞춰요)");
  }
  return parts.join(" · ");
}

function StatChip({ tab, value, label, onOpen }: { tab: Tab; value: number; label: string; onOpen: (tab: Tab) => void }) {
  return (
    <li className={`is-${tab}`}>
      <button type="button" onClick={() => onOpen(tab)} aria-label={`${label} ${count(value)}개 보기`}><b>{count(value)}</b>{label}</button>
    </li>
  );
}

export function BaljuoraBundlesCard({ ready, autoCount, autoProductCount, savedCount, refreshKey = 0, onSaved, onOverview }: {
  ready: boolean;
  autoCount: number;
  autoProductCount: number;
  savedCount: number;
  // 옵션 묶음을 저장·풀기·넣기 한 뒤 비교를 다시 불러오게 바꾸는 수
  refreshKey?: number;
  onSaved: () => Promise<void> | void;
  onOverview?: (overview: BundleOverview | null) => void;
}) {
  const [overview, setOverview] = useState<BundleOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"read" | "push" | "save" | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [compareTab, setCompareTab] = useState<Tab | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const opener = useBaljuoraOpener();
  const active = job ? job.view.status === "waiting" || job.view.status === "running" : false;
  const jobRef = useRef<Job | null>(null);
  useEffect(() => { jobRef.current = job; }, [job]);

  const load = useCallback(async () => {
    try {
      const data = await readData<BundleOverview>(await apiFetch("/baljuora/admin/bundles", { silent: true }));
      setOverview(data);
      setLoadError(null);
      onOverview?.(data);
      return data;
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "발주오라 묶음상품 비교를 불러오지 못했어요.");
      onOverview?.(null);
      return null;
    }
  }, [onOverview]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  // 이 기기에서 만든 읽기·보내기 작업이 아직 진행 중이면 화면을 새로 열어도 작업 코드와 진행을 다시 보여 줍니다.
  useEffect(() => {
    let stopped = false;
    for (const kind of ["read", "push"] as const) {
      const saved = latestJobCode(JOB_TYPE[kind]);
      if (!saved) continue;
      void (async () => {
        try {
          const { job: view } = await readData<{ job: JobView }>(await apiFetch(`/baljuora/admin/jobs/${saved.id}?light=1`, { silent: true }));
          if (stopped) return;
          if (view.status === "waiting" || view.status === "running") setJob((current) => current ?? { view, code: saved.code, consoleUrl: saved.consoleUrl, kind });
          else clearJobCode(saved.id);
        } catch {
          // 작업을 찾지 못하면 그냥 둡니다.
        }
      })();
    }
    return () => { stopped = true; };
  }, []);

  const jobId = job?.view.id;
  const poll = useCallback(async (id: string) => {
    const { job: next } = await readData<{ job: JobView }>(await apiFetch(`/baljuora/admin/jobs/${id}?light=1`, { silent: true }));
    const current = jobRef.current;
    if (!current || current.view.id !== next.id) return;
    setJob({ ...current, view: next });
    if (next.status === "waiting" || next.status === "running") return;
    clearJobCode(next.id);
    if (next.status !== "done") return;
    const data = await load();
    if (current.kind === "read") toast.success(`발주오라 묶음상품 ${count(data?.read?.count)}개를 읽고 비교했어요.`);
    else toast.success("발주오라로 묶음상품을 보냈어요. 아래 '마지막 보내기'에서 결과를 확인해 주세요.");
  }, [load]);

  useEffect(() => {
    if (!jobId || !active) return;
    const timer = window.setInterval(() => { void poll(jobId).catch(() => undefined); }, 2000);
    return () => window.clearInterval(timer);
  }, [jobId, active, poll]);

  const startJob = async (kind: "read" | "push", body: unknown = {}) => {
    setBusy(kind);
    try {
      const created = await readData<{ job: JobView; code: string; consoleUrl: string }>(await apiFetch(kind === "read" ? "/baljuora/admin/bundles/read" : "/baljuora/admin/bundles/push", jsonInit("POST", body)));
      setJob({ view: created.job, code: created.code, consoleUrl: created.consoleUrl, kind });
      saveJobCode({ id: created.job.id, type: JOB_TYPE[kind], code: created.code, consoleUrl: created.consoleUrl, expiresAt: created.job.expiresAt ?? null });
      setCompareTab(null);
      const message = runnerOpenMessage(kind === "read"
        ? "발주오라 관리자 창을 열었어요. 그 창에서 책갈피 '두고푸드 동기화'를 누르면 발주오라 상품과 묶음상품을 읽어요."
        : "발주오라 관리자 창을 열었어요. 그 창에서 책갈피 '두고푸드 동기화'를 누르면 묶음상품을 보내요.");
      if (opener.open(created.consoleUrl)) toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "작업을 만들지 못했어요.");
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!job) return;
    await apiFetch(`/baljuora/admin/jobs/${job.view.id}/cancel`, { method: "POST" }).catch(() => undefined);
    clearJobCode(job.view.id);
    setJob(null);
  };

  const saveAll = async () => {
    setBusy("save");
    try {
      const result = await readData<{ saved: number; products: number }>(await apiFetch("/catalog/admin/groups/save-auto", jsonInit("POST", {})));
      toast.success(`자동 묶음 ${count(result.saved)}개(상품 ${count(result.products)}개)를 저장한 묶음으로 옮겼어요. 공개 단가표 모양은 그대로예요.`);
      setSaveOpen(false);
      await Promise.all([onSaved(), load()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "자동 묶음을 저장하지 못했어요.");
    } finally {
      setBusy(null);
    }
  };

  const counts = overview?.counts;
  const read = overview?.read ?? null;
  const autoGroups = useMemo(() => (overview?.groups ?? []).filter((group) => group.auto), [overview]);
  const autoTally = useMemo(() => ({
    same: autoGroups.filter((group) => group.status === "same").length,
    differs: autoGroups.filter((group) => group.status === "differs").length,
    missing: autoGroups.filter((group) => group.status === "missing").length,
    overlap: autoGroups.filter((group) => group.status === "overlap").length
  }), [autoGroups]);
  const willSend = (counts?.willCreate ?? 0) + (counts?.willUpdate ?? 0);
  const view = job?.view;
  const progress = view?.progress;
  const progressPercent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : view?.status === "done" ? 100 : view?.status === "running" ? 15 : 0;

  return (
    <section className="admin-card bbx-card" aria-label="발주오라 묶음상품" aria-live="polite">
      {opener.sheet}
      <div className="bbx-head">
        <div className="bbx-title">
          <span className="bbx-icon" aria-hidden="true"><Layers size={20} /></span>
          <div>
            <h2>발주오라 묶음상품</h2>
            <p>저장한 묶음은 발주오라 <b>묶음상품</b>으로 똑같이 묶여요(카테고리·상품명·상품 선택·상품 이미지). 상세페이지·간략설명은 발주오라에서 직접 넣어 주세요.</p>
          </div>
        </div>
        <div className="bbx-actions">
          <button type="button" className="outline-button" onClick={() => void startJob("read")} disabled={Boolean(busy) || active}>
            {busy === "read" ? <Loader2 className="bbx-spin" size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />} 발주오라 묶음 읽고 비교
          </button>
          {autoCount > 0 && (
            <button type="button" className="bbx-save" onClick={() => setSaveOpen(true)} disabled={Boolean(busy) || !ready}>
              <Save size={16} aria-hidden="true" /> 자동 묶음 {count(autoCount)}개 모두 저장
            </button>
          )}
          {read && (savedCount > 0 ? (
            <button type="button" className="primary-action" onClick={() => setCompareTab("all")} disabled={Boolean(busy) || active || !overview}>
              <Send size={16} aria-hidden="true" /> 비교하고 발주오라로 보내기{willSend > 0 ? ` ${count(willSend)}개` : ""}
            </button>
          ) : (
            <button type="button" className="outline-button" onClick={() => setCompareTab("all")} disabled={!overview}>
              <GitCompare size={16} aria-hidden="true" /> 비교 자세히
            </button>
          ))}
        </div>
      </div>

      {loadError && <p className="bbx-note is-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {loadError}</p>}
      {!loadError && !read && (
        <p className="bbx-note">아직 발주오라 묶음상품을 읽지 않았어요. <b>발주오라 묶음 읽고 비교</b>를 누르면 발주오라 묶음상품 리스트(묶음마다 든 상품까지)를 읽어 DB센터 묶음과 같은지 보여 줘요.</p>
      )}
      {read && counts && (
        <>
          <p className="bbx-read">발주오라 묶음상품 <b>{count(read.count)}개</b> · {readTime(read.at)} 읽음{!read.complete ? " · 끝까지 읽지 못함" : ""}{read.error ? ` · ${read.error}` : ""}</p>
          <div className="bbx-stats">
            {counts.saved > 0 && (
              <div className="bbx-stat-group" aria-label="저장한 묶음 비교">
                <span className="bbx-stat-label">저장한 묶음 {count(counts.saved)}개</span>
                <ul>
                  <StatChip tab="same" value={counts.same} label="같음" onOpen={setCompareTab} />
                  <StatChip tab="differs" value={counts.differs} label="다름" onOpen={setCompareTab} />
                  <StatChip tab="missing" value={counts.missing} label="발주오라에 없음" onOpen={setCompareTab} />
                  {counts.overlap > 0 && <StatChip tab="overlap" value={counts.overlap} label="겹침" onOpen={setCompareTab} />}
                  {counts.unregistered > 0 && <li className="is-wait"><span><b>{count(counts.unregistered)}</b>상품 먼저 등록</span></li>}
                </ul>
              </div>
            )}
            {autoGroups.length > 0 && (
              <div className="bbx-stat-group is-auto" aria-label="자동 묶음 비교">
                <span className="bbx-stat-label">자동 묶음 {count(autoGroups.length)}개</span>
                <ul>
                  <StatChip tab="same" value={autoTally.same} label="같음" onOpen={setCompareTab} />
                  <StatChip tab="differs" value={autoTally.differs} label="다름" onOpen={setCompareTab} />
                  <StatChip tab="missing" value={autoTally.missing} label="발주오라에 없음" onOpen={setCompareTab} />
                  {autoTally.overlap > 0 && <StatChip tab="overlap" value={autoTally.overlap} label="겹침" onOpen={setCompareTab} />}
                </ul>
              </div>
            )}
            <div className="bbx-stat-group is-only" aria-label="발주오라에만 있는 묶음">
              <span className="bbx-stat-label">발주오라에만</span>
              <ul><StatChip tab="only" value={counts.baljuoraOnly} label="묶음" onOpen={setCompareTab} /></ul>
            </div>
          </div>
        </>
      )}
      {overview?.lastPush && (
        <p className={`bbx-last${overview.lastPush.failed > 0 ? " has-failed" : ""}`}>
          마지막 보내기 {readTime(overview.lastPush.at)} · 새로 등록 {count(overview.lastPush.created)} · 고침 {count(overview.lastPush.updated)}{overview.lastPush.failed > 0 ? ` · 실패 ${count(overview.lastPush.failed)}` : ""}
          {overview.lastPush.failures.slice(0, 2).map((failure) => <small key={`${failure.name}-${failure.error}`}>✕ {failure.name}: {failure.error}</small>)}
        </p>
      )}

      {view && job && (
        <div className={`bbx-job is-${view.status}`}>
          <div className="bbx-job-head">
            <strong>
              {view.status === "done" ? <CheckCircle2 size={16} aria-hidden="true" /> : view.status === "failed" || view.status === "expired" ? <AlertTriangle size={16} aria-hidden="true" /> : <Loader2 className="bbx-spin" size={16} aria-hidden="true" />}
              {job.kind === "read" ? "발주오라 묶음 읽기" : "발주오라로 묶음 보내기"} · {STATUS_TEXT[view.status]}
            </strong>
            {active ? <button type="button" className="outline-button" onClick={() => void cancel()}>작업 취소</button> : <button type="button" className="bbx-close" onClick={() => setJob(null)} aria-label="작업 닫기"><X size={16} /></button>}
          </div>
          {view.status === "waiting" && (
            <div className="bbx-job-wait">
              <p>열린 <b>발주오라 관리자 창</b>에서 책갈피 <b>두고푸드 동기화</b>(또는 오른쪽 아래 동기화 버튼)를 눌러 주세요.</p>
              <BaljuoraJobCode
                jobId={view.id}
                code={job.code}
                expiresAt={view.expiresAt}
                onReissued={(result: ReissuedJobCode<JobView>) => {
                  saveJobCode({ id: result.job.id, type: JOB_TYPE[job.kind], code: result.code, consoleUrl: result.consoleUrl, expiresAt: result.job.expiresAt ?? null });
                  setJob({ view: result.job, code: result.code, consoleUrl: result.consoleUrl, kind: job.kind });
                }}
              />
              <BaljuoraWindowLink className="outline-button" href={job.consoleUrl}><ExternalLink size={15} /> 발주오라 관리자 창 다시 열기</BaljuoraWindowLink>
              <BaljuoraRunnerHint />
            </div>
          )}
          <div className="bbx-progress"><div style={{ width: `${progressPercent}%` }} /></div>
          {progress?.message && <p className="bbx-job-message">{progress.message}</p>}
        </div>
      )}

      {saveOpen && (
        <AdminSheetModal
          kicker="옵션 묶음 관리"
          title={`자동 묶음 ${count(autoCount)}개를 저장한 묶음으로 옮길까요?`}
          description="'이대로 저장'을 묶음마다 누른 것과 같아요. 공개 단가표에 보이는 모양(이름·옵션 순서·옵션 이름)은 그대로예요."
          onClose={() => setSaveOpen(false)}
          className="bbx-modal"
          footer={(
            <>
              <button type="button" className="outline-button" onClick={() => setSaveOpen(false)} disabled={busy === "save"}>취소</button>
              <button type="button" className="primary-action" onClick={() => void saveAll()} disabled={busy === "save"}>
                {busy === "save" ? <Loader2 className="bbx-spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />} {count(autoCount)}개 모두 저장
              </button>
            </>
          )}
        >
          <ul className="bbx-save-points">
            <li><b>묶음 {count(autoCount)}개 · 상품 {count(autoProductCount)}개</b>가 저장한 묶음이 돼요(옵션 순서는 일반공급가 낮은 순).</li>
            <li>저장한 뒤에는 이름이 같은 <b>새 사이즈 상품이 저절로 들어가지 않고</b> 자동 묶음 탭의 ‘기존 묶음에 넣을 상품’에 떠요 — 거기서 넣어 주세요.</li>
            {read ? (
              <li>발주오라 묶음상품과 비교: <b>같음 {count(autoTally.same)}</b> · 다름 {count(autoTally.differs)} · 발주오라에 없음 {count(autoTally.missing)}{autoTally.overlap > 0 ? ` · 겹침 ${count(autoTally.overlap)}` : ""}. 같은 묶음은 바로 연결되고, 발주오라에 없는 묶음은 다음 상품 동기화(또는 ‘비교하고 발주오라로 보내기’) 때 새로 등록돼요. 다른 묶음은 ‘비교하고 발주오라로 보내기’에서 골라 맞춰요.</li>
            ) : (
              <li>아직 발주오라 묶음상품을 읽지 않았어요. 먼저 <b>발주오라 묶음 읽고 비교</b>를 하면 발주오라와 같은지 확인한 뒤 옮길 수 있어요(저장만 먼저 해도 괜찮아요 — 발주오라로는 비교한 뒤에만 보내요).</li>
            )}
          </ul>
        </AdminSheetModal>
      )}

      {compareTab && overview && (
        <BundleCompareModal
          overview={overview}
          initialTab={compareTab}
          busy={busy === "push" || active}
          onClose={() => setCompareTab(null)}
          onPush={(choice) => void startJob("push", choice)}
        />
      )}
    </section>
  );
}

export type Tab = "all" | BundleStatus | "only";
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "all", label: "전체" },
  { key: "same", label: "같음" },
  { key: "differs", label: "다름" },
  { key: "missing", label: "발주오라에 없음" },
  { key: "overlap", label: "겹침" },
  { key: "only", label: "발주오라에만" }
];
const PAGE = 40;

export function BundleCompareModal({ overview, initialTab = "all", busy, onClose, onPush }: {
  overview: BundleOverview;
  initialTab?: Tab;
  busy: boolean;
  onClose: () => void;
  onPush: (choice: { adopt: string[]; create: string[] }) => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [adopt, setAdopt] = useState<Set<string>>(new Set());
  const [create, setCreate] = useState<Set<string>>(new Set());
  const normalized = query.trim().toLowerCase();
  const groups = overview.groups;
  const tabCount = (key: Tab) => key === "all" ? groups.length : key === "only" ? overview.baljuoraOnly.length : groups.filter((group) => group.status === key).length;
  const filtered = useMemo(() => tab === "only" ? [] : groups.filter((group) => (tab === "all" || group.status === tab) && (!normalized
    || group.name.toLowerCase().includes(normalized)
    || (group.bundle?.name ?? "").toLowerCase().includes(normalized))), [groups, normalized, tab]);
  const onlyFiltered = useMemo(() => tab !== "only" ? [] : overview.baljuoraOnly.filter((bundle) => !normalized || bundle.name.toLowerCase().includes(normalized)), [normalized, overview.baljuoraOnly, tab]);
  useEffect(() => { setShown(PAGE); }, [tab, normalized]);
  const toggle = (setter: typeof setAdopt, id: string) => setter((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const savedDiffers = groups.filter((group) => !group.auto && group.status === "differs" && group.autoAction === null && group.bundle);
  const savedOverlaps = groups.filter((group) => !group.auto && group.status === "overlap");
  const automatic = (overview.counts.willCreate ?? 0) + (overview.counts.willUpdate ?? 0);
  const total = automatic + adopt.size + create.size;
  const hasSaved = overview.counts.saved > 0;
  const list = tab === "only" ? onlyFiltered : filtered;

  return (
    <AdminSheetModal
      kicker={overview.read ? `발주오라 묶음상품 ${count(overview.read.count)}개 · ${readTime(overview.read.at)} 읽음` : "발주오라 묶음상품"}
      title="DB센터 묶음 ↔ 발주오라 묶음상품"
      description="DB센터 묶음의 상품을 발주오라 상품으로 바꿔 발주오라 묶음과 짝지었어요(같은 상품이 많이 겹치거나 이름이 같은 묶음). 다른 묶음은 저절로 덮어쓰지 않아요 — 맞출 묶음만 골라 주세요."
      onClose={onClose}
      wide
      className="bbx-modal bbx-compare"
      footer={hasSaved ? (
        <>
          <span className="bbx-foot-text">저절로 보낼 것 {count(automatic)}개{adopt.size + create.size > 0 ? ` + 고른 것 ${count(adopt.size + create.size)}개` : ""}</span>
          <button type="button" className="outline-button" onClick={onClose}>닫기</button>
          <button type="button" className="primary-action" onClick={() => onPush({ adopt: [...adopt], create: [...create] })} disabled={busy || total === 0}>
            <Send size={16} aria-hidden="true" /> {count(total)}개 발주오라로 보내기
          </button>
        </>
      ) : (
        <>
          <span className="bbx-foot-text">자동 묶음은 저장해야 발주오라로 보낼 수 있어요.</span>
          <button type="button" className="outline-button" onClick={onClose}>닫기</button>
        </>
      )}
    >
      <div className="bbx-tabs" role="tablist" aria-label="비교 보기">
        {TABS.map((item) => (
          <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} className={tab === item.key ? "active" : ""} onClick={() => setTab(item.key)}>
            {item.label} <b>{count(tabCount(item.key))}</b>
          </button>
        ))}
      </div>
      <div className="bbx-tools">
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="묶음 이름 검색" aria-label="묶음 이름 검색" />
        {hasSaved && savedDiffers.length > 0 && (
          <label className="bbx-bulk"><input type="checkbox" checked={savedDiffers.every((group) => adopt.has(group.id))} onChange={(event) => setAdopt(event.target.checked ? new Set(savedDiffers.map((group) => group.id)) : new Set())} /> 다른 묶음 {count(savedDiffers.length)}개 모두 DB센터대로 맞추기</label>
        )}
        {hasSaved && savedOverlaps.length > 0 && (
          <label className="bbx-bulk"><input type="checkbox" checked={savedOverlaps.every((group) => create.has(group.id))} onChange={(event) => setCreate(event.target.checked ? new Set(savedOverlaps.map((group) => group.id)) : new Set())} /> 겹치는 묶음 {count(savedOverlaps.length)}개도 새로 등록</label>
        )}
      </div>
      {list.length === 0 ? <p className="bbx-empty">해당하는 묶음이 없어요.</p> : (
        <ul className="bbx-list">
          {tab === "only" ? onlyFiltered.slice(0, shown).map((bundle) => (
            <li key={bundle.id} className="bbx-row is-only">
              <div className="bbx-side is-empty"><span>DB센터 묶음 없음</span></div>
              <ArrowRight className="bbx-arrow" size={16} aria-hidden="true" />
              <div className="bbx-side"><Thumb src={bundle.imageUrl} /><div><strong>{bundle.name}</strong><small>상품 {bundle.size === null ? "?" : count(bundle.size)}개{bundle.isVisible === false ? " · 미노출" : ""}</small></div></div>
              <p className="bbx-detail">{bundle.overlaps.length > 0 ? `겹치는 DB센터 묶음: ${bundle.overlaps.map((overlap) => `${overlap.name} ${overlap.shared}개`).join(", ")}` : "DB센터 묶음과 겹치는 상품이 없어요(발주오라에서 직접 만든 묶음)."}</p>
            </li>
          )) : filtered.slice(0, shown).map((group) => {
            const canAdopt = !group.auto && group.status === "differs" && group.autoAction === null && Boolean(group.bundle);
            const canCreate = !group.auto && group.status === "overlap";
            return (
              <li key={group.id} className={`bbx-row is-${group.status}`}>
                <div className="bbx-side"><Thumb src={group.imageUrl} /><div><strong>{group.name}</strong><small>{group.auto ? "자동 묶음" : "저장한 묶음"} · 옵션 {count(group.size)}개</small></div></div>
                <span className={`bbx-badge is-${group.status}`}>{BUNDLE_STATUS_TEXT[group.status]}</span>
                {group.bundle ? (
                  <div className="bbx-side"><Thumb src={group.bundle.imageUrl} /><div><strong>{group.bundle.name}</strong><small>발주오라 · 상품 {group.bundle.size === null ? "?" : count(group.bundle.size)}개{group.linked ? " · 연결됨" : ""}</small></div></div>
                ) : <div className="bbx-side is-empty"><span>발주오라 묶음 없음</span></div>}
                {bundleDiffText(group) && <p className="bbx-detail">{bundleDiffText(group)}</p>}
                {(canAdopt || canCreate || group.autoAction) && (
                  <div className="bbx-choice">
                    {group.autoAction && group.unregistered.length === 0 && <span className="bbx-auto"><CheckCircle2 size={14} aria-hidden="true" /> {group.autoAction === "create" ? "새로 등록해요" : "DB센터대로 고쳐요"}</span>}
                    {canAdopt && <label><input type="checkbox" checked={adopt.has(group.id)} onChange={() => toggle(setAdopt, group.id)} /> DB센터대로 맞추기</label>}
                    {canCreate && <label><input type="checkbox" checked={create.has(group.id)} onChange={() => toggle(setCreate, group.id)} /> 새 묶음으로 등록</label>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.length > shown && <button type="button" className="bbx-more" onClick={() => setShown((value) => value + PAGE)}>{count(list.length - shown)}개 더 보기</button>}
    </AdminSheetModal>
  );
}
