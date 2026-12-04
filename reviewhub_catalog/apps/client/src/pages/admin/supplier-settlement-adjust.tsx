// 공급사 정산서 = 발주오라 매입처관리대장 · 정산서 수정(2026-12-04 관리자 요청 "정산이 계속 틀려 맞추기 어려우니, 정산서를 공급사에게 발급할 때
// 발주오라 매입 정산 데이터와 똑같이 맞추고 · 그래도 안 맞을 수 있으니 DB센터에서 정산서를 직접 수정할 수 있게").
// - LedgerModeStrip: 정산 표 위 한 줄 — 정산서 금액 기준(발주오라 매입처관리대장과 같게 / DB센터 계산 그대로)과 마지막으로 읽은 매입처관리대장
// - LedgerMatchLine: 지급 합계 칸 아래 — 발주오라 매입 금액 · 맞춤(자동) ± · 수정 ± · 고친 뒤 판매가 바뀜
// - SettlementAdjustModal: '정산서 수정' 창 — 발주오라 매입처관리대장 · DB센터 계산 · 지금 정산서를 나란히 보고 물품 대금·배송비를 고침(이유 필수),
//   되돌리기, 매입처관리대장 줄. 고친 금액은 거래명세서(PDF·엑셀)·공급사 센터·정산서 메일에 '정산 조정'으로 들어가요.
// 이 화면은 두고푸드 관리자만 봅니다(공급사 화면에는 '발주오라'를 쓰지 않음).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, BookOpenCheck, CheckCircle2, PencilLine, RefreshCcw, Truck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { PAYOUT_STATUS_LABELS, formatPayoutLabel, type SupplierSettlementStatus, type SupplierSettlementType } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { formatDateTime, jsonInit, readData, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";
import "./supplier-settlement-adjust.css";

export type LedgerMode = "baljuora" | "doogo";
export type LedgerCoverage = "full" | "partial" | "none" | "undated";

/** 정산 목록 줄마다 서버가 주는 발주오라 맞춤(043 전 DB·판매 수수료 탭이면 없음) */
export type LedgerMatch = {
  mode: LedgerMode;
  coverage: LedgerCoverage;
  baljuoraPurchase: number | null;
  readFrom: string | null;
  readTo: string | null;
  doogoPayout: number;
  autoAdjust: number;
  manualGoods: number;
  manualShipping: number;
  adjust: { reason: string; updatedAt: string; updatedBy: string | null; target: { goods: number; shipping: number }; basePayout: number; baseChanged: boolean } | null;
};

export type LedgerState = {
  mode: LedgerMode;
  ready: boolean;
  readAt: string | null;
  from: string | null;
  to: string | null;
  complete: boolean;
  error: string | null;
  listed: number;
  suppliers: number;
  matched: number;
  undated: number;
  incomplete: number;
};

export type AdjustTarget = { kind: "weekly" | "monthly" | "daily"; period: string; supplierName: string; periodLabel: string };

type LedgerLine = { date: string | null; kind: "purchase" | "cancel" | "return" | "voucher" | "payment" | "other"; type: string; purchase: number; payment: number; balance: number | null; code: string | null };

type AdjustView = {
  kind: AdjustTarget["kind"];
  period: string;
  recordKey: string;
  supplierName: string;
  supplierId: string | null;
  type: SupplierSettlementType;
  commissionRate: number;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  status: SupplierSettlementStatus;
  current: { goods: number; shipping: number; payout: number; commission: number };
  doogo: { goods: number; shipping: number };
  autoAdjust: number;
  manualGoods: number;
  manualShipping: number;
  match: LedgerMatch;
  baljuora: {
    ready: boolean;
    mode: LedgerMode;
    coverage: LedgerCoverage;
    purchase: number | null;
    readAt: string | null;
    readFrom: string | null;
    readTo: string | null;
    sums: { purchase: number; cancel: number; return: number; voucher: number; payment: number; other: number };
    undated: number;
    lines: LedgerLine[];
  };
  adjust: {
    goodsDelta: number;
    shippingDelta: number;
    reason: string;
    base: { goods: number; shipping: number; payout: number };
    target: { goods: number; shipping: number };
    updatedAt: string;
    updatedBy: string | null;
    history?: Array<{ at: string; by: string | null; goodsDelta: number; shippingDelta: number; reason: string }>;
    baseChanged: boolean;
  } | null;
};

const KIND_TEXT: Record<LedgerLine["kind"], string> = { purchase: "발주", cancel: "취소", return: "반품·교환", voucher: "전표", payment: "지급", other: "기타" };

function signed(value: number) {
  if (value === 0) return "0원";
  return `${value > 0 ? "+" : "−"}${won(Math.abs(value))}`;
}

/** 입력 글자 → 원(숫자·앞의 − 만), 비었으면 null */
export function parseSignedWon(text: string) {
  const negative = /^\s*[-−]/.test(text);
  const digits = text.replace(/[^\d]/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return negative ? -value : value;
}

function formatSignedWon(value: number | null) {
  if (value === null) return "";
  return `${value < 0 ? "-" : ""}${Math.abs(value).toLocaleString("ko-KR")}`;
}

// ── 정산 표 위 한 줄 ─────────────────────────────────────────────────────────────
export function LedgerModeStrip({ onChanged }: { onChanged: () => void }) {
  const [state, setState] = useState<LedgerState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setState(await readData<LedgerState>(await apiFetch("/baljuora/admin/settlements/ledger", { silent: true })));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const choose = async (mode: LedgerMode) => {
    if (!state || state.mode === mode || busy) return;
    const text = mode === "doogo"
      ? "정산서 금액을 DB센터 판매 계산 그대로 둘까요?\n발주오라 매입처관리대장과 다른 금액(맞춤)은 빼고 계산해요. 직접 고친 정산서 금액은 그대로 둬요."
      : "정산서 금액을 발주오라 매입처관리대장과 같게 맞출까요?\n주문 동기화 때 읽은 발주오라 매입 금액과 다른 만큼 '정산 조정'으로 더해요.";
    if (!window.confirm(text)) return;
    setBusy(true);
    try {
      setState(await readData<LedgerState>(await apiFetch("/baljuora/admin/settlements/ledger", jsonInit("PUT", { mode }))));
      toast.success(mode === "baljuora" ? "정산서 금액을 발주오라 매입처관리대장과 같게 맞춰요." : "정산서 금액을 DB센터 계산 그대로 보여 줘요.");
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "정산서 금액 기준을 바꾸지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };
  if (failed) return null;
  if (!state) return <div className="ssl-strip is-loading" aria-hidden="true" />;
  const readText = !state.ready
    ? "운영 배포 뒤 주문 동기화 때부터 발주오라 매입처관리대장을 읽어요."
    : state.readAt
      ? `마지막으로 읽은 매입처관리대장 ${formatDateTime(state.readAt)}${state.from && state.to ? ` · ${shortDay(state.from)} ~ ${shortDay(state.to)}` : ""} · 매입처 ${state.suppliers.toLocaleString("ko-KR")}곳`
      : "아직 매입처관리대장을 읽지 않았어요 — 운영 홈 '주문 동기화'(또는 '전체 동기화')를 하면 함께 읽어요.";
  return (
    <section className={`ssl-strip is-${state.mode}`} aria-label="정산서 금액 기준">
      <div className="ssl-strip-text">
        <span className="ssl-strip-title"><BookOpenCheck size={16} aria-hidden="true" /> 정산서 금액 기준</span>
        <small>{readText}{state.readAt && !state.complete && state.error ? ` · ${state.error}` : ""}{state.undated > 0 ? ` · 날짜를 모르는 줄이 있는 매입처 ${state.undated}곳` : ""}</small>
      </div>
      <div className="ssl-mode" role="radiogroup" aria-label="정산서 금액 기준 고르기">
        <button type="button" role="radio" aria-checked={state.mode === "baljuora"} className={state.mode === "baljuora" ? "is-active" : ""} onClick={() => void choose("baljuora")} disabled={busy}>발주오라 매입처관리대장과 같게</button>
        <button type="button" role="radio" aria-checked={state.mode === "doogo"} className={state.mode === "doogo" ? "is-active" : ""} onClick={() => void choose("doogo")} disabled={busy}>DB센터 계산 그대로</button>
      </div>
    </section>
  );
}

// ── 지급 합계 칸 아래 ────────────────────────────────────────────────────────────
export function LedgerMatchLine({ match }: { match: LedgerMatch | null | undefined }) {
  if (!match) return null;
  const manual = match.manualGoods + match.manualShipping;
  const parts: ReactNode[] = [];
  if (match.mode === "baljuora") {
    if (match.baljuoraPurchase !== null) {
      parts.push(<span key="b" className={`ssl-chip ${match.autoAdjust === 0 ? "is-same" : "is-auto"}`} title={match.coverage === "partial" ? "이 정산 기간 중 일부만 발주오라 매입처관리대장을 읽었어요" : undefined}>
        발주오라 매입 {won(match.baljuoraPurchase)}{match.coverage === "partial" ? " · 일부 기간" : ""}
      </span>);
      if (match.autoAdjust !== 0) parts.push(<span key="a" className="ssl-chip is-auto" title={`DB센터 계산 ${won(match.doogoPayout)}에서 발주오라 금액으로 맞춤`}>맞춤 {signed(match.autoAdjust)}</span>);
    } else if (match.coverage === "undated") {
      parts.push(<span key="u" className="ssl-chip is-muted">발주오라 장부 날짜 확인 필요</span>);
    } else {
      parts.push(<span key="n" className="ssl-chip is-muted">발주오라 매입 아직 없음</span>);
    }
  }
  if (manual !== 0) parts.push(<span key="m" className="ssl-chip is-manual" title={match.adjust?.reason ?? undefined}>수정 {signed(manual)}</span>);
  if (parts.length === 0) return null;
  return (
    <span className="ssl-line">
      {parts}
      {match.adjust?.baseChanged && <small className="ssl-warn"><AlertTriangle size={12} aria-hidden="true" /> 고친 뒤 판매 금액이 바뀌었어요</small>}
    </span>
  );
}

// ── 정산서 수정 창 ───────────────────────────────────────────────────────────────
export function SettlementAdjustModal({ target, onClose, onSaved }: { target: AdjustTarget; onClose: () => void; onSaved: () => void }) {
  const [view, setView] = useState<AdjustView | null>(null);
  const [error, setError] = useState("");
  const [goodsText, setGoodsText] = useState("");
  const [shippingText, setShippingText] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const fill = (next: AdjustView) => {
    setView(next);
    setGoodsText(formatSignedWon(next.current.goods));
    setShippingText(formatSignedWon(next.current.shipping));
    setReason(next.adjust?.reason ?? "");
  };

  const load = useCallback(async () => {
    setError("");
    try {
      const query = new URLSearchParams({ kind: target.kind, period: target.period, supplier: target.supplierName });
      fill(await readData<AdjustView>(await apiFetch(`/baljuora/admin/settlements/adjust?${query.toString()}`, { silent: true })));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "정산서를 불러오지 못했습니다.");
    }
  }, [target.kind, target.period, target.supplierName]);
  useEffect(() => { void load(); }, [load]);

  const goods = parseSignedWon(goodsText);
  const shipping = parseSignedWon(shippingText);
  const total = goods !== null && shipping !== null ? goods + shipping : null;
  const changed = view !== null && goods !== null && shipping !== null && (goods !== view.current.goods || shipping !== view.current.shipping);
  // 수정 전(DB센터 계산 + 발주오라 맞춤) 금액과 비교한 바뀐 금액
  const baseGoods = view ? view.current.goods - view.manualGoods : 0;
  const baseShipping = view ? view.current.shipping - view.manualShipping : 0;
  const delta = goods !== null && shipping !== null ? (goods - baseGoods) + (shipping - baseShipping) : 0;
  const needsReason = goods !== null && shipping !== null && (goods !== baseGoods || shipping !== baseShipping);
  const canSave = Boolean(view) && changed && goods !== null && shipping !== null && (!needsReason || reason.trim().length >= 2) && !busy;
  const baljuoraPurchase = view?.baljuora.purchase ?? null;

  const save = async (reset: boolean) => {
    if (!view || busy) return;
    if (reset && !window.confirm("고친 정산서 금액을 지우고 되돌릴까요?\n발주오라 매입처관리대장 맞춤(또는 DB센터 계산) 금액으로 돌아가요.")) return;
    if (!reset && !canSave) return;
    if (!reset && view.status !== "pending" && !window.confirm(`이 정산은 이미 '${PAYOUT_STATUS_LABELS[view.status]}'이에요.\n고치면 공급사 센터·거래명세서 금액이 바뀌고 '상태를 바꾼 뒤 금액이 바뀜'으로 표시돼요. 고칠까요?`)) return;
    setBusy(true);
    try {
      const body = reset
        ? { kind: target.kind, period: target.period, supplierName: target.supplierName, reset: true }
        : { kind: target.kind, period: target.period, supplierName: target.supplierName, goodsAmount: goods, shippingFee: shipping, reason: reason.trim() };
      fill(await readData<AdjustView>(await apiFetch("/baljuora/admin/settlements/adjust", jsonInit("PUT", body))));
      toast.success(reset ? "정산서 금액을 되돌렸어요." : "정산서를 고쳤어요. 거래명세서·공급사 센터·정산서 메일에 같은 금액으로 들어가요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "정산서를 고치지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const lines = view?.baljuora.lines ?? [];
  const sums = view?.baljuora.sums;
  const history = useMemo(() => (view?.adjust?.history ?? []).slice(-5).reverse(), [view]);

  return (
    <AdminSheetModal
      kicker={`${target.periodLabel} · 정산서 수정`}
      title={`${target.supplierName} 정산서`}
      description="발주오라 매입처관리대장과 DB센터 계산을 나란히 보고, 공급사에게 보낼 정산서 금액(물품 대금·배송비)을 고쳐요. 고친 금액은 거래명세서(PDF·엑셀)·공급사 센터·정산서 메일에 '정산 조정'으로 들어가요."
      onClose={onClose}
      wide
      className="ssl-modal"
      footer={(
        <div className="ssl-foot">
          {view?.adjust && <button type="button" className="outline-button ssl-reset" onClick={() => void save(true)} disabled={busy}><Undo2 size={15} aria-hidden="true" /> 되돌리기</button>}
          <span className="ssl-foot-gap" />
          <button type="button" className="outline-button" onClick={onClose} disabled={busy}>닫기</button>
          <button type="button" className="primary-action" onClick={() => void save(false)} disabled={!canSave}><PencilLine size={15} aria-hidden="true" /> 정산서 고치기</button>
        </div>
      )}
    >
      {error ? (
        <div className="ssl-error" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{error}</span><button type="button" className="outline-button" onClick={() => void load()}><RefreshCcw size={14} aria-hidden="true" /> 다시 불러오기</button></div>
      ) : !view ? (
        <div className="admin-loading inline"><div className="spinner" /><span>정산서를 불러오는 중…</span></div>
      ) : (
        <div className="ssl-body">
          <p className="ssl-period">
            판매 {shortDay(view.start)}{view.start !== view.end ? ` ~ ${shortDay(view.end)}` : ""} · {formatPayoutLabel({ payoutStart: view.payoutFrom, payoutEnd: view.payoutTo })} 지급
            <span className={`sa-status is-${view.status}`}>{PAYOUT_STATUS_LABELS[view.status]}</span>
          </p>
          {view.status !== "pending" && <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> 이미 {PAYOUT_STATUS_LABELS[view.status]}인 정산이에요. 고치면 공급사 센터·거래명세서 금액이 바뀌고 정산 표에 '금액이 바뀜'으로 표시돼요.</p>}
          {view.adjust?.baseChanged && <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> 고친 뒤 판매 금액이 바뀌었어요(고칠 때 {won(view.adjust.base.payout)}). 바꾼 금액({signed(view.adjust.goodsDelta + view.adjust.shippingDelta)})은 그대로 더해져요 — 금액을 다시 확인해 주세요.</p>}

          <div className="ssl-compare">
            <article className={`ssl-card is-baljuora${baljuoraPurchase === null ? " is-empty" : ""}`}>
              <span>발주오라 매입처관리대장</span>
              {baljuoraPurchase !== null ? (
                <>
                  <strong>{won(baljuoraPurchase)}</strong>
                  <small>발주 − 취소·반품 + 전표(지급 제외){view.baljuora.coverage === "partial" ? " · 이 기간 중 일부만 읽음" : ""}</small>
                  {view.baljuora.readAt && <small>읽은 때 {formatDateTime(view.baljuora.readAt)}</small>}
                </>
              ) : (
                <>
                  <strong className="ssl-none">아직 없음</strong>
                  <small>{!view.baljuora.ready ? "운영 배포 뒤 주문 동기화 때부터 읽어요." : view.baljuora.coverage === "undated" ? "읽은 줄에 날짜가 없어 기간을 나누지 못했어요." : "운영 홈 '주문 동기화'를 하면 이 매입처의 매입처관리대장을 함께 읽어요."}</small>
                </>
              )}
            </article>
            <article className="ssl-card">
              <span>DB센터 계산(판매 줄)</span>
              <strong>{won(view.doogo.goods + view.doogo.shipping)}</strong>
              <small>물품 대금 {won(view.doogo.goods)} · 배송비 {won(view.doogo.shipping)}</small>
            </article>
            <article className="ssl-card is-current">
              <span>지금 정산서</span>
              <strong>{won(view.current.payout)}</strong>
              <small>물품 대금 {won(view.current.goods)} · 배송비 {won(view.current.shipping)}</small>
              {(view.autoAdjust !== 0 || view.manualGoods + view.manualShipping !== 0) && (
                <small className="ssl-card-parts">
                  {view.autoAdjust !== 0 && <span className="ssl-chip is-auto">발주오라 맞춤 {signed(view.autoAdjust)}</span>}
                  {view.manualGoods + view.manualShipping !== 0 && <span className="ssl-chip is-manual">수정 {signed(view.manualGoods + view.manualShipping)}</span>}
                </small>
              )}
              {view.type === "commission" && <small>판매 수수료({view.commissionRate}%) {won(view.current.commission)} · 따로 청구</small>}
            </article>
          </div>
          {view.match.mode === "doogo" && <p className="ssl-note"><CheckCircle2 size={14} aria-hidden="true" /> 정산서 금액 기준이 'DB센터 계산 그대로'라 발주오라 맞춤은 더하지 않아요(정산 표 위에서 바꿀 수 있어요).</p>}

          <form className="ssl-form" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
            <div className="ssl-fields">
              <label className="ssl-field">
                <span>물품 대금</span>
                <div className="ssl-input"><input value={goodsText} onChange={(event) => setGoodsText(formatSignedWon(parseSignedWon(event.target.value)))} inputMode="numeric" autoComplete="off" aria-label="고친 뒤 물품 대금" /><em>원</em></div>
              </label>
              <label className="ssl-field">
                <span><Truck size={13} aria-hidden="true" /> 배송비</span>
                <div className="ssl-input"><input value={shippingText} onChange={(event) => setShippingText(formatSignedWon(parseSignedWon(event.target.value)))} inputMode="numeric" autoComplete="off" aria-label="고친 뒤 배송비" /><em>원</em></div>
              </label>
              <div className="ssl-total" aria-live="polite">
                <span>고친 뒤 지급 합계</span>
                <strong>{total === null ? "-" : won(total)}</strong>
                {total !== null && delta !== 0 && <small>수정 전보다 {signed(delta)}</small>}
              </div>
            </div>
            <div className="ssl-quick" role="group" aria-label="빠르게 채우기">
              {baljuoraPurchase !== null && (
                <button type="button" className="outline-button" onClick={() => { const nextShipping = shipping ?? view.current.shipping; setGoodsText(formatSignedWon(baljuoraPurchase - nextShipping)); if (!reason.trim()) setReason(`발주오라 매입처관리대장 금액(${won(baljuoraPurchase)})으로`); }}>
                  합계를 발주오라 매입 {won(baljuoraPurchase)}으로
                </button>
              )}
              <button type="button" className="outline-button" onClick={() => { setGoodsText(formatSignedWon(view.doogo.goods)); setShippingText(formatSignedWon(view.doogo.shipping)); }}>DB센터 계산으로</button>
              <button type="button" className="outline-button" onClick={() => { setGoodsText(formatSignedWon(view.current.goods)); setShippingText(formatSignedWon(view.current.shipping)); setReason(view.adjust?.reason ?? ""); }}>처음 값</button>
            </div>
            <label className="ssl-field ssl-reason">
              <span>고친 이유 {needsReason ? <b>(필수)</b> : null}</span>
              <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} rows={2} placeholder="예: 발주오라 매입처관리대장 11월 2주 금액 · 12/3 반품 회수비 공급사 부담" />
            </label>
            {view.type === "commission" && changed && goods !== null && <p className="ssl-note">판매수수료 공급사라 판매 수수료도 고친 물품 대금 기준({view.commissionRate}% · {won(Math.round(goods * view.commissionRate / 100))})으로 바뀌어요.</p>}
          </form>

          {view.adjust && (
            <div className="ssl-history">
              <strong>고친 기록</strong>
              <p>마지막 {formatDateTime(view.adjust.updatedAt)}{view.adjust.updatedBy ? ` · ${view.adjust.updatedBy}` : ""} · 물품 대금 {signed(view.adjust.goodsDelta)} · 배송비 {signed(view.adjust.shippingDelta)} — {view.adjust.reason}</p>
              {history.length > 1 && (
                <ul>
                  {history.slice(1).map((item, index) => <li key={`${item.at}-${index}`}>{formatDateTime(item.at)}{item.by ? ` · ${item.by}` : ""} · {signed(item.goodsDelta + item.shippingDelta)}{item.reason ? ` — ${item.reason}` : ""}</li>)}
                </ul>
              )}
            </div>
          )}

          <details className="ssl-ledger">
            <summary>발주오라 매입처관리대장 줄 {lines.length.toLocaleString("ko-KR")}개{view.baljuora.undated > 0 ? ` · 날짜 모름 ${view.baljuora.undated}줄` : ""}</summary>
            {lines.length === 0 ? (
              <p className="ssl-note">이 기간에 읽은 줄이 없어요.</p>
            ) : (
              <>
                {sums && (
                  <p className="ssl-sums">
                    발주 {won(sums.purchase)}{sums.cancel ? ` · 취소 ${won(sums.cancel)}` : ""}{sums.return ? ` · 반품·교환 ${won(sums.return)}` : ""}{sums.voucher ? ` · 전표 ${won(sums.voucher)}` : ""}{sums.payment ? ` · 지급 ${won(sums.payment)}` : ""}
                  </p>
                )}
                <div className="ssl-ledger-wrap">
                  <table className="ssl-ledger-table">
                    <thead><tr><th>날짜</th><th>구분</th><th>매입</th><th>지급</th><th>잔액</th></tr></thead>
                    <tbody>
                      {lines.map((line, index) => (
                        <tr key={`${line.code ?? ""}-${index}`} className={`is-${line.kind}`}>
                          <td>{line.date ? shortDay(line.date) : "날짜 모름"}</td>
                          <td>{line.type || KIND_TEXT[line.kind]}</td>
                          <td>{line.purchase ? won(line.purchase) : "-"}</td>
                          <td>{line.payment ? won(line.payment) : "-"}</td>
                          <td>{line.balance === null ? "-" : won(line.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </details>
        </div>
      )}
    </AdminSheetModal>
  );
}
