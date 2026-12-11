// 세금계산서 메뉴 '바로빌로 발행'(2026-12-10 바로빌 2단계 — 매출처 세금계산서(과세)·계산서(면세) · 같은 날 "클로브는 전부 삭제, 바로빌 하나만" —
// 매입처 판매 수수료 세금계산서 · 기간 발행("12월 1일~11일까지 발행하면 12일부터 이어서")).
// 서버 services/barobill-issue.ts · API /api/baljuora/admin/tax-invoices/barobill/{preview, issue, docs, check, cancel, doc-url}.
//  · 기간 발행(매출처): 확인 창 위 '기간 끝날'(이번 달은 오늘까지 · 지난달은 말일까지) — 시작은 거래처마다 아직 발행하지 않은 첫날(서버가 정함).
//  · 확인 창(BarobillIssueModal): 시험/운영 안내 → 받는 곳·금액·메일 보낼 곳·못 보내는 까닭 → 'N장 바로빌로 발행' → 진행 N / M(서버가 한 번에 20초씩,
//    나머지는 이어서 부름) → 한 장마다 결과(발행 파랑 · 실패 빨강 · 건너뜀 · 확인 필요) → 기한이 지나 가산세가 예상되면 '가산세가 있어도 발급'
//  · 바로빌 발행 내역(BarobillDocsPanel): 이 달 바로빌 발행마다 상태(국세청 전송 전·전송 중·전송 완료(승인번호)·실패·취소) · 상태 새로 확인 ·
//    바로빌에서 보기 · 국세청 전송 전이면 발행 취소. 확인한 지 10분이 지났고 끝나지 않은 발행이 있으면 화면을 열 때 저절로 한 번 확인.
//  · 시험 서버는 국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가며, 세금계산서 기록(발행 완료 표시)은 바뀌지 않아요.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, Clock3, ExternalLink, Loader2, MinusCircle, RefreshCw, Send, Undo2, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  barobillDocStage,
  type BarobillDocsView,
  type BarobillDocView,
  type BarobillEnv,
  type BarobillIssueOutcome,
  type BarobillIssueView,
  type BarobillPreviewItem,
  type BarobillPreviewView
} from "@repo/shared/barobill";
import { formatTaxBusinessNumber, taxBaseKey, taxInvoiceTargetKey, taxRangeText, taxRecordRange, type TaxInvoiceKind, type TaxInvoiceSide, type TaxInvoiceTarget } from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, monthLabel, readData, won } from "./sales-admin-shared";
import "./tax-invoice-barobill-issue.css";

const BASE = "/baljuora/admin/tax-invoices/barobill";
const KIND_TEXT: Record<TaxInvoiceKind, string> = { taxable: "세금계산서 · 과세", exempt: "계산서 · 면세", commission: "판매 수수료" };
export const BAROBILL_ENV_SHORT: Record<BarobillEnv, string> = { test: "시험 서버", live: "운영" };
/** 한 번 발행에 서버를 부르는 횟수 한도(한 번에 20초씩 — 200장도 넉넉히) */
const MAX_ROUNDS = 40;
const DOCS_PREVIEW = 5;

const RESULT_TEXT: Record<BarobillIssueOutcome["result"], string> = { issued: "발행", failed: "실패", skipped: "건너뜀", unknown: "확인 필요" };

function timeText(value: string | null) {
  if (!value) return "";
  return new Date(value).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function writeDateText(value: string | null) {
  return value && /^\d{8}$/.test(value) ? `${value.slice(0, 4)}.${value.slice(4, 6)}.${value.slice(6, 8)}` : "그 달 말일";
}

const targetKey = (target: { kind: TaxInvoiceKind; partnerKey: string }) => taxInvoiceTargetKey({ kind: target.kind, partnerKey: taxBaseKey(target.partnerKey) });

/** 발행 한 장이 덮는 판매 기간 글자(매출처 기간 발행만 — 그 달 전체·매입처는 빈 글자) */
export function docRangeText(doc: Pick<BarobillDocView, "side" | "partnerKey" | "month">) {
  if (doc.side !== "sales") return "";
  const range = taxRecordRange(doc.partnerKey, doc.month);
  return range.period ? taxRangeText(range.from, range.to) : "";
}

/** 바로빌 화면 주소(60초) — 팝업 막힘을 피하려고 누르는 순간 빈 창을 먼저 열어 둠 */
async function openBarobillUrl(load: () => Promise<string>, label: string) {
  const win = window.open("about:blank", "_blank");
  try {
    if (win) {
      win.document.title = "바로빌";
      win.document.body.textContent = "바로빌 화면을 여는 중이에요…";
    }
  } catch {
    // 빈 창에 글을 못 써도 그대로
  }
  try {
    const url = await load();
    if (win && !win.closed) {
      try {
        win.opener = null;
      } catch {
        // 무시
      }
      win.location.href = url;
    } else {
      toast(`${label} 화면이 준비됐어요.`, { description: "브라우저가 새 창을 막았어요. 아래 '열기'를 1분 안에 눌러 주세요.", action: { label: "열기", onClick: () => window.open(url, "_blank", "noopener") } });
    }
  } catch (failure) {
    if (win && !win.closed) win.close();
    toast.error(failure instanceof Error ? failure.message : "바로빌 화면을 열지 못했어요.");
  }
}

// ─── 발행 내역 불러오기(발행 칸 · 줄 칩 · 발행 내역이 같이 씀) ─────────────────────────────────

/** onChecked: 상태를 새로 확인한 뒤(운영 서버는 기록이 바뀔 수 있어 부르는 쪽이 이 달을 다시 읽음) */
export function useBarobillDocs(side: TaxInvoiceSide, month: string | null, onChecked?: (docs: BarobillDocsView) => void) {
  const [view, setView] = useState<BarobillDocsView | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const autoChecked = useRef<string | null>(null);
  const checkedRef = useRef(onChecked);
  checkedRef.current = onChecked;

  const check = useCallback(async (quiet = false) => {
    if (!month) return;
    setChecking(true);
    try {
      const next = await readData<BarobillDocsView>(await apiFetch(`${BASE}/check`, { ...jsonInit("POST", { side, month }), silent: true }));
      setView(next);
      setError("");
      if (next.env === "live") checkedRef.current?.(next);
      if (!quiet) toast.success("바로빌 상태를 새로 확인했어요.");
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "바로빌 상태를 확인하지 못했어요.";
      if (!quiet) toast.error(message);
      setError(message);
    } finally {
      setChecking(false);
    }
  }, [side, month]);

  const reload = useCallback(async () => {
    if (!month) return;
    try {
      const next = await readData<BarobillDocsView>(await apiFetch(`${BASE}/docs?side=${side}&month=${month}`, { silent: true }));
      setView(next);
      setError("");
      // 끝나지 않은 발행이 있고 확인한 지 10분이 지났으면 화면을 열 때 한 번 저절로 확인
      if (next.needsCheck && autoChecked.current !== `${side}:${month}`) {
        autoChecked.current = `${side}:${month}`;
        void check(true);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "바로빌 발행 내역을 읽지 못했어요.");
    }
  }, [side, month, check]);

  useEffect(() => {
    setView(null);
    setError("");
    void reload();
  }, [reload]);

  /** 거래처·종류마다 가장 최근 발행(줄 칩 — 기간 발행은 거래처 열쇠로 묶음) */
  const latest = useMemo(() => {
    const map = new Map<string, BarobillDocView>();
    for (const doc of [...(view?.docs ?? [])].reverse()) map.set(targetKey(doc), doc);
    return map;
  }, [view]);

  /** 세금계산서 기록마다 가장 최근 발행(운영 발행만 기록과 이어짐 — 발행한 기간 줄의 칩) */
  const byRecord = useMemo(() => {
    const map = new Map<string, BarobillDocView>();
    for (const doc of [...(view?.docs ?? [])].reverse()) if (doc.recordId) map.set(doc.recordId, doc);
    return map;
  }, [view]);

  return { view, error, checking, reload, check, setView, latest, byRecord };
}

/** 발행 칸 줄에 붙는 짧은 글자(운영은 줄의 기록 칩이 '바로빌 발행'이라 국세청 단계만 · 시험은 '시험'을 붙임) */
const ROW_LABELS: Record<BarobillEnv, Record<ReturnType<typeof barobillDocStage>["key"], string>> = {
  live: { waiting: "국세청 전송 전", sending: "국세청 전송 중", done: "국세청 전송 완료", nts_failed: "국세청 전송 실패", cancelled: "바로빌 발행 취소", failed: "바로빌 발행 실패", unknown: "바로빌 확인 필요" },
  test: { waiting: "바로빌 시험 발행", sending: "시험 · 전송 중", done: "시험 · 전송 완료", nts_failed: "시험 · 전송 실패", cancelled: "시험 발행 취소", failed: "시험 발행 실패", unknown: "시험 · 확인 필요" }
};

export function BarobillStageChip({ doc, compact = false }: { doc: BarobillDocView; compact?: boolean }) {
  const stage = barobillDocStage(doc);
  const Icon = stage.tone === "ok" ? CheckCircle2 : stage.tone === "fail" ? XCircle : stage.tone === "warn" ? Clock3 : MinusCircle;
  return (
    <span className={`tbi-stage is-${stage.tone}${compact ? " is-compact" : ""}`} title={compact ? `바로빌${doc.env === "test" ? " 시험 서버" : ""} · ${stage.label}` : doc.message ?? undefined}>
      <Icon size={13} aria-hidden="true" />
      {compact ? ROW_LABELS[doc.env][stage.key] : stage.label}
    </span>
  );
}

// ─── 확인 창 → 발행 → 결과 ───────────────────────────────────────────────────────────

/** 고른 것들의 기간 끝날(모두 같으면 그 날, 아니면 null = 서버 기본) */
function sharedEnd(targets: TaxInvoiceTarget[]) {
  const ends = [...new Set(targets.map((target) => target.to ?? ""))];
  return ends.length === 1 && ends[0] ? ends[0] : null;
}

export function BarobillIssueModal({ side, month, targets, onClose, onIssued }: {
  side: TaxInvoiceSide;
  month: string;
  targets: TaxInvoiceTarget[];
  onClose: () => void;
  /** 한 번 부를 때마다 새 발행 내역(발행 칸이 기록·줄 칩을 새로 고침) */
  onIssued: (docs: BarobillDocsView) => void;
}) {
  const [preview, setPreview] = useState<BarobillPreviewView | null>(null);
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"preview" | "issuing" | "done">("preview");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [outcomes, setOutcomes] = useState<Map<string, BarobillIssueOutcome>>(() => new Map());
  // 매출처 기간 발행: 끝날(비우면 서버 기본 — 이번 달 오늘 · 지난달 말일)
  const [end, setEnd] = useState<string | null>(() => (side === "sales" ? sharedEnd(targets) : null));
  const running = useRef(false);
  const asked = useMemo(() => targets.map((target) => (side === "sales" && end ? { kind: target.kind, partnerKey: target.partnerKey, to: end } : { kind: target.kind, partnerKey: target.partnerKey })), [targets, side, end]);

  useEffect(() => {
    let alive = true;
    setPreview(null);
    setError("");
    void (async () => {
      try {
        const next = await readData<BarobillPreviewView>(await apiFetch(`${BASE}/preview`, { ...jsonInit("POST", { side, month, targets: asked }), silent: true }));
        if (alive) setPreview(next);
      } catch (failure) {
        if (alive) setError(failure instanceof Error ? failure.message : "확인 창을 만들지 못했어요.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [side, month, asked]);

  const issuable = useMemo(() => (preview?.items ?? []).filter((item) => !item.blocked), [preview]);
  const blockedAll = Boolean(preview && (preview.supplierProblems.length > 0 || preview.notReady));
  const sendTotal = issuable.reduce((sum, item) => sum + item.total, 0);
  const results = [...outcomes.values()];
  const count = (result: BarobillIssueOutcome["result"]) => results.filter((outcome) => outcome.result === result).length;
  const withEnd = (list: Array<{ kind: TaxInvoiceKind; partnerKey: string }>): TaxInvoiceTarget[] => list.map((item) => (side === "sales" && end ? { kind: item.kind, partnerKey: item.partnerKey, to: end } : { kind: item.kind, partnerKey: item.partnerKey }));
  const lateTargets = withEnd(results.filter((outcome) => outcome.late).map((outcome) => ({ kind: outcome.kind, partnerKey: outcome.partnerKey })));

  const run = async (list: TaxInvoiceTarget[], force: boolean) => {
    if (running.current || list.length === 0) return;
    running.current = true;
    setPhase("issuing");
    setProgress({ done: 0, total: list.length });
    let remaining = list;
    let batchId: string | null = null;
    try {
      for (let round = 0; remaining.length > 0 && round < MAX_ROUNDS; round += 1) {
        const result: BarobillIssueView = await readData<BarobillIssueView>(await apiFetch(`${BASE}/issue`, { ...jsonInit("POST", { side, month, targets: remaining, force, batchId }), silent: true }));
        batchId = result.batchId;
        setOutcomes((current) => {
          const next = new Map(current);
          for (const outcome of result.outcomes) next.set(targetKey(outcome), outcome);
          return next;
        });
        setProgress({ done: list.length - result.remaining.length, total: list.length });
        onIssued(result.docs);
        remaining = result.remaining;
      }
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "바로빌로 발행하지 못했어요.");
      setError(failure instanceof Error ? failure.message : "바로빌로 발행하지 못했어요.");
    } finally {
      running.current = false;
      setPhase("done");
    }
  };

  const close = () => {
    if (running.current) {
      toast.info("바로빌로 보내는 중이에요. 끝날 때까지 이 창을 닫지 말아 주세요.");
      return;
    }
    onClose();
  };

  const forceLate = () => {
    const lines = [
      `기한이 지난 ${lateTargets.length.toLocaleString("ko-KR")}장을 그래도 발급할까요?`,
      "",
      "세금계산서는 공급한 달의 다음 달 10일까지 발급해야 해서, 지금 발급하면 가산세가 나올 수 있어요(바로빌이 알려 준 내용).",
      "발급하면 거래처 메일로 가고 국세청으로 전송돼요."
    ];
    if (!window.confirm(lines.join("\n"))) return;
    void run(lateTargets, true);
  };

  const env = preview?.env ?? null;
  const what = side === "sales" ? "세금계산서" : "판매 수수료 세금계산서";
  const title = env === "test" ? `${monthLabel(month)} ${what} 시험 발행` : `${monthLabel(month)} ${what} 바로빌 발행`;
  const monthStart = `${month}-01`;
  const endValue = end ?? preview?.limitDate ?? "";
  const footer = phase === "preview" ? (
    <div className="tbi-foot">
      <span className="tbi-foot-sum">{preview ? <><b>{issuable.length.toLocaleString("ko-KR")}장</b> · {won(sendTotal)}</> : "확인하는 중…"}</span>
      <button type="button" className="outline-button" onClick={close}>닫기</button>
      <button type="button" className={`primary-action tbi-send${env === "live" ? " is-live" : ""}`} onClick={() => void run(withEnd(issuable), false)} disabled={!preview || blockedAll || issuable.length === 0}>
        <Send size={16} aria-hidden="true" />
        {env === "test" ? `시험 서버로 ${issuable.length.toLocaleString("ko-KR")}장 발행` : `${issuable.length.toLocaleString("ko-KR")}장 바로빌로 발행`}
      </button>
    </div>
  ) : phase === "issuing" ? (
    <div className="tbi-foot">
      <span className="tbi-foot-sum"><Loader2 size={16} className="tix-spin" aria-hidden="true" /> 바로빌로 보내는 중 <b>{progress.done.toLocaleString("ko-KR")} / {progress.total.toLocaleString("ko-KR")}</b></span>
    </div>
  ) : (
    <div className="tbi-foot">
      {lateTargets.length > 0 && (
        <button type="button" className="outline-button tbi-force" onClick={forceLate}>
          <AlertTriangle size={15} aria-hidden="true" /> 가산세가 있어도 발급 ({lateTargets.length.toLocaleString("ko-KR")})
        </button>
      )}
      <button type="button" className="primary-action" onClick={close}>닫기</button>
    </div>
  );

  return (
    <AdminSheetModal
      kicker={env ? <span className={`tib-env is-${env}`}>{BAROBILL_ENV_SHORT[env]}</span> : "바로빌"}
      title={title}
      description={preview ? `${side === "sales" ? "작성일자 = 기간 끝날" : `작성일자 ${writeDateText(preview.writeDate)}`} · 고른 ${(preview.items.length + preview.notFound).toLocaleString("ko-KR")}장${preview.notFound ? ` · 이번에 낼 것이 없는 ${preview.notFound}장은 뺐어요` : ""}` : undefined}
      onClose={close}
      footer={footer}
      wide
      className="tbi-modal"
    >
      {side === "sales" && phase === "preview" && (
        <div className="tbi-period">
          <label>
            <span>기간 끝날</span>
            <input type="date" value={endValue} min={monthStart} max={preview?.limitDate ?? undefined} onChange={(event) => setEnd(event.target.value || null)} aria-label="세금계산서 기간 끝날" />
          </label>
          <small>
            {preview?.inProgress
              ? <>이번 달은 진행 중이라 <b>오늘까지</b>만 낼 수 있어요. 거래처마다 <b>아직 발행하지 않은 첫날</b>부터 이 날까지 판매로 한 장(작성일자 = 이 날) — 다음에는 그다음 날부터 이어서 내요.</>
              : <>거래처마다 <b>아직 발행하지 않은 첫날</b>부터 이 날까지 판매로 한 장(작성일자 = 이 날). 보통은 말일까지(한 달 합계)로 내요.</>}
          </small>
        </div>
      )}
      {!preview && !error && <div className="admin-loading inline"><div className="spinner" /><span>받는 곳과 금액을 확인하는 중…</span></div>}
      {error && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {preview && (
        <>
          {preview.env === "test" ? (
            <div className="tbi-env is-test">
              <strong>시험 서버로 발행해요</strong>
              <ul>
                <li>국세청으로 가지 않고 돈도 들지 않아요(바로빌 시험용 잔액).</li>
                <li>세금계산서 메일은 거래처가 아니라 <b>{preview.testEmail ?? "보낼 곳 없음"}</b>(시험 발행 받는 메일)로 가요.</li>
                <li>DB센터 세금계산서 기록(발행 완료 표시)은 바뀌지 않아요.</li>
              </ul>
            </div>
          ) : (
            <div className="tbi-env is-live">
              <strong>실제 세금계산서가 발행돼요</strong>
              <ul>
                <li>발행하면 바로 {side === "sales" ? "거래처" : "공급사"} 메일로 가고, 국세청에는 '바로빌 연결' 칸의 <b>국세청 전송설정</b>대로 전송돼요(발급 즉시 전송이면 곧바로).</li>
                <li>국세청에 전송되기 전에만 아래 '바로빌 발행 내역'에서 <b>발행 취소</b>할 수 있어요 — 전송된 뒤에는 수정세금계산서로 고쳐요.</li>
                <li>한 장마다 바로빌 발행 요금이 충전 잔액에서 빠져요.</li>
              </ul>
            </div>
          )}
          {preview.supplierProblems.length > 0 && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>공급자(두고푸드) 정보를 먼저 채워 주세요: {preview.supplierProblems.join(", ")} — 위 '공급자(두고푸드) 정보'에서</span></p>}
          {preview.notReady && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{preview.notReady}</span></p>}
          {phase !== "preview" && (
            <div className="tbi-summary" aria-live="polite">
              <span className="is-issued">발행 {count("issued").toLocaleString("ko-KR")}</span>
              {count("failed") > 0 && <span className="is-failed">실패 {count("failed").toLocaleString("ko-KR")}</span>}
              {count("unknown") > 0 && <span className="is-unknown">확인 필요 {count("unknown").toLocaleString("ko-KR")}</span>}
              {count("skipped") > 0 && <span className="is-skipped">건너뜀 {count("skipped").toLocaleString("ko-KR")}</span>}
              {phase === "issuing" && <small>{progress.done.toLocaleString("ko-KR")} / {progress.total.toLocaleString("ko-KR")}</small>}
            </div>
          )}
          <ul className="tbi-list" aria-label="바로빌로 보낼 세금계산서">
            {preview.items.map((item) => <PreviewRow key={targetKey(item)} item={item} env={preview.env} outcome={outcomes.get(targetKey(item)) ?? null} />)}
          </ul>
          {(preview.missing ?? []).length > 0 && (
            <ul className="tbi-missing" aria-label="이번에 낼 것이 없는 세금계산서">
              {(preview.missing ?? []).map((item) => (
                <li key={targetKey(item)}>
                  <strong>{item.partnerName}</strong><span className={`tix-kind is-${item.kind}`}>{KIND_TEXT[item.kind]}</span>
                  <small>{item.reason}</small>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </AdminSheetModal>
  );
}

function PreviewRow({ item, env, outcome }: { item: BarobillPreviewItem; env: BarobillEnv; outcome: BarobillIssueOutcome | null }) {
  return (
    <li className={`tbi-item${item.blocked ? " is-blocked" : ""}${outcome ? ` is-${outcome.result}` : ""}`}>
      <div className="tbi-item-head">
        <strong>{item.partnerName}</strong>
        <span className={`tix-kind is-${item.kind}`}>{KIND_TEXT[item.kind]}</span>
        {outcome && <span className={`tbi-result is-${outcome.result}`}>{outcome.result === "issued" ? <CheckCircle2 size={13} aria-hidden="true" /> : outcome.result === "failed" ? <XCircle size={13} aria-hidden="true" /> : outcome.result === "unknown" ? <CircleDashed size={13} aria-hidden="true" /> : <MinusCircle size={13} aria-hidden="true" />}{RESULT_TEXT[outcome.result]}</span>}
        <b className="tbi-item-total">{won(item.total)}</b>
      </div>
      {(item.range || item.note) && (
        <small className="tbi-range">
          {item.range ? <><b>{taxRangeText(item.range.from, item.range.to)}</b> 판매 · 작성일자 {writeDateText(item.writeDate)}</> : null}
          {item.note ? <>{item.range ? " · " : ""}{item.note}</> : null}
          {item.overseas ? <> · 해외 상품 {item.overseas}줄 계산서(면세)로</> : null}
        </small>
      )}
      <small>
        {formatTaxBusinessNumber(item.businessNumber)} · {item.kind === "exempt" ? `공급가액 ${won(item.supply)} · 세액 없음` : `공급가액 ${won(item.supply)} · 세액 ${won(item.tax)}`} · 품목 {item.itemCount}줄{item.itemSummary ? ` (${item.itemSummary})` : ""} · {item.receiptType === "01" ? "영수" : "청구"}
      </small>
      <small className="tbi-mail">
        메일 → {item.sendTo ?? "보내지 않음"}
        {env === "test" && item.buyerEmail ? <span> · 거래처 메일({item.buyerEmail})로는 보내지 않아요</span> : null}
      </small>
      {item.blocked && !outcome && <p className="tbi-note is-block"><XCircle size={14} aria-hidden="true" /><span>{item.blocked}</span></p>}
      {!outcome && item.warnings.map((warning) => <p key={warning} className="tbi-note is-warn"><AlertTriangle size={14} aria-hidden="true" /><span>{warning}</span></p>)}
      {outcome && outcome.result !== "issued" && <p className={`tbi-note ${outcome.result === "failed" ? "is-block" : "is-warn"}`}>{outcome.result === "failed" ? <XCircle size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}<span>{outcome.message}</span></p>}
      {outcome?.result === "issued" && <p className="tbi-note is-ok"><CheckCircle2 size={14} aria-hidden="true" /><span>{outcome.message}{outcome.mgtKey ? ` · 관리번호 ${outcome.mgtKey}` : ""}</span></p>}
      {!outcome && item.lastDoc && <small className="tbi-last">지난 바로빌 발행: <BarobillStageChip doc={item.lastDoc} /> {docRangeText(item.lastDoc) ? `${docRangeText(item.lastDoc)} · ` : ""}{timeText(item.lastDoc.createdAt)}</small>}
    </li>
  );
}

// ─── 바로빌 발행 내역 ────────────────────────────────────────────────────────────────

export function BarobillDocsPanel({ side, month, docs, error, checking, onCheck, onChanged }: {
  side: TaxInvoiceSide;
  month: string;
  docs: BarobillDocsView | null;
  error: string;
  checking: boolean;
  onCheck: () => void;
  /** 취소한 뒤(기록·줄 칩 새로 고침) */
  onChanged: (docs: BarobillDocsView) => void;
}) {
  const [busy, setBusy] = useState("");
  const [showAll, setShowAll] = useState(false);
  if (!docs) {
    return error ? <p className="sa-notice is-warn tbi-docs-error"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p> : null;
  }
  const list = showAll ? docs.docs : docs.docs.slice(0, DOCS_PREVIEW);
  const open = docs.docs.filter((doc) => !barobillDocStage(doc).final).length;

  const viewDoc = (doc: BarobillDocView) => {
    setBusy(`view-${doc.mgtKey}`);
    void openBarobillUrl(async () => (await readData<{ url: string }>(await apiFetch(`${BASE}/doc-url`, { ...jsonInit("POST", { side, month, mgtKey: doc.mgtKey }), silent: true }))).url, "바로빌 세금계산서").finally(() => setBusy(""));
  };

  const cancelDoc = async (doc: BarobillDocView) => {
    const lines = [
      `${doc.partnerName} ${KIND_TEXT[doc.kind]}${docRangeText(doc) ? `(${docRangeText(doc)})` : ""} ${won(doc.total)}을 발행 취소할까요?`,
      "",
      doc.env === "test" ? "시험 서버 발행을 취소해요(국세청과 상관없어요)." : "국세청으로 보내기 전이라 취소할 수 있어요. 바로빌이 거래처에 취소 메일을 보내요.",
      docRangeText(doc) ? "취소한 기간은 다시 '아직 발행하지 않은 기간'이 돼서 다음 발행 때 그 날부터 다시 내요." : "취소한 뒤 다시 발행할 수 있어요(새 관리번호)."
    ];
    if (!window.confirm(lines.join("\n"))) return;
    setBusy(`cancel-${doc.mgtKey}`);
    try {
      const next = await readData<BarobillDocsView>(await apiFetch(`${BASE}/cancel`, { ...jsonInit("POST", { side, month, mgtKey: doc.mgtKey }), silent: true }));
      toast.success(`${doc.partnerName} ${KIND_TEXT[doc.kind]}을 발행 취소했어요.${doc.env === "live" ? " 다시 발행할 수 있어요." : ""}`);
      onChanged(next);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "발행 취소하지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  return (
    <section className="tbi-docs" aria-label="바로빌 발행 내역">
      <div className="tbi-docs-head">
        <div className="tbi-docs-title">
          <strong>바로빌 발행 내역</strong>
          <em className={`tib-env is-${docs.env}`}>{BAROBILL_ENV_SHORT[docs.env]}</em>
          <small>{docs.docs.length.toLocaleString("ko-KR")}장{open > 0 ? ` · 진행 중 ${open.toLocaleString("ko-KR")}` : ""}{docs.checkedAt ? ` · 상태 확인 ${timeText(docs.checkedAt)}` : ""}</small>
        </div>
        <button type="button" className="outline-button" onClick={onCheck} disabled={checking || docs.docs.length === 0}>
          {checking ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} 상태 새로 확인
        </button>
      </div>
      {error && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {docs.docs.length === 0 ? (
        <p className="tbi-docs-empty">{monthLabel(month)}에 바로빌로 발행한 세금계산서가 아직 없어요.</p>
      ) : (
        <ul className="tbi-doc-list">
          {list.map((doc) => {
            const stage = barobillDocStage(doc);
            return (
              <li key={doc.mgtKey} className={`tbi-doc is-${stage.tone}`}>
                <div className="tbi-doc-main">
                  <span className="tbi-doc-name"><strong>{doc.partnerName}</strong><span className={`tix-kind is-${doc.kind}`}>{doc.kind === "exempt" ? "면세" : doc.kind === "commission" ? "수수료" : "과세"}</span></span>
                  <small>
                    {docRangeText(doc) ? <><b className="tbi-doc-range">{docRangeText(doc)}</b> · </> : null}{won(doc.total)} · {timeText(doc.createdAt)}{doc.email ? ` · 메일 ${doc.email}` : ""}
                    {doc.ntsSendKey && doc.ntsState === 4 ? <> · <b className="tbi-approval">승인 {doc.ntsSendKey}</b></> : null}
                  </small>
                  {doc.message && stage.key !== "done" && stage.key !== "waiting" && <small className={`tbi-doc-msg${stage.tone === "fail" ? " is-fail" : ""}`}>{doc.message}</small>}
                  <small className="tbi-doc-key">관리번호 {doc.mgtKey}{doc.attempt > 1 ? ` · ${doc.attempt}번째` : ""}</small>
                </div>
                <BarobillStageChip doc={doc} />
                <div className="tbi-doc-actions">
                  {stage.key !== "failed" && (
                    <button type="button" className="outline-button" onClick={() => viewDoc(doc)} disabled={Boolean(busy)}>
                      {busy === `view-${doc.mgtKey}` ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 바로빌에서 보기
                    </button>
                  )}
                  {stage.cancellable && (
                    <button type="button" className="outline-button tbi-cancel" onClick={() => void cancelDoc(doc)} disabled={Boolean(busy)}>
                      {busy === `cancel-${doc.mgtKey}` ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <Undo2 size={14} aria-hidden="true" />} 발행 취소
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {docs.docs.length > DOCS_PREVIEW && (
        <button type="button" className="tbi-docs-more" onClick={() => setShowAll((value) => !value)}>
          {showAll ? "최근 것만 보기" : `모두 보기 (${docs.docs.length.toLocaleString("ko-KR")}장)`}
        </button>
      )}
    </section>
  );
}
