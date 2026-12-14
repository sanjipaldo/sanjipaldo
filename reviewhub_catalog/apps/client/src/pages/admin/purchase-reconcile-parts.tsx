// '출금 대조' 메뉴(PurchaseReconcileAdmin.tsx) 부품. 2026-12-14 처음에는 세금계산서 메뉴 매입처 탭 칸(tax-invoice-reconcile.tsx)이었고,
// 같은 날 두 번째 요청("메뉴를 따로 만들어서 실시간 월별로 쭉 대조 — 통장 출금 금액 = 공급사(매입처)한테 받은 세금계산서")으로 메뉴를 따로
// 만들며 이 파일로 옮겼습니다.
//  · 출금 줄(WithdrawalItem: 날짜 · 받는 분·공급사 · 출금 ↔ 맞춘 세금계산서 금액 · 세금계산서 상태 · 정하기) · 세금계산서 상태 칸(InvoiceState)
//  · 출금 정하기 창(DecideModal: 공급사에 보낸 돈 / 공급사 지급 아님 · 같은 받는 분 다음에도 · 원래대로 · 규칙 풀기)
//  · 가져오기 줄(SyncBar) · 받은 세금계산서 줄(SupplierInvoiceItem) · 바로빌 화면 열기(useBarobillOpener)
import { useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, ExternalLink, FileSearch, Landmark, Loader2, RefreshCw, Scale, ShieldCheck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import {
  INVOICE_MATCH_HOW_LABELS,
  RECONCILE_INVOICE_STATUS_LABELS,
  WITHDRAWAL_HOW_LABELS,
  WITHDRAWAL_STATUS_LABELS,
  type PurchaseReconcileView,
  type ReconcileInvoiceStatus,
  type ReconcileInvoiceSummary,
  type ReconcilePayoutBrief,
  type ReconcileSupplierInvoiceRow,
  type ReconcileSyncState,
  type ReconcileWithdrawalRow
} from "@repo/shared/purchase-reconcile";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, readData, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";

export const RECONCILE_API = "/baljuora/admin/tax-invoices/reconcile";

export type ReconcileAttention = "unknown" | "missing" | "partial" | "waiting";
/** 출금 줄 종류(거르기): 확인 필요 · 미발행 · 금액 다름 · 기다리는 중 · 맞음 · 공급사 지급 아님 */
export type ReconcileRowKind = ReconcileAttention | "received" | "ignored";

/** 확인할 출금인지(무엇을 확인해야 하는지) — null이면 모두 맞음 또는 공급사 지급 아님 */
export function reconcileAttention(row: ReconcileWithdrawalRow): ReconcileAttention | null {
  if (row.status === "ignored") return null;
  if (row.status === "unknown") return "unknown";
  const status = row.invoice?.status;
  if (!status || status === "received") return null;
  return status;
}

export function reconcileRowKind(row: ReconcileWithdrawalRow): ReconcileRowKind {
  if (row.status === "ignored") return "ignored";
  if (row.status === "unknown") return "unknown";
  return row.invoice?.status ?? "waiting";
}

/** 공급사에 보낸 출금인지(지급 기록과 맞음 · 지급 기록 없음) */
export const isSupplierPayment = (row: ReconcileWithdrawalRow) => row.status === "linked" || row.status === "no_record";

/** "2027-01-10" → "1월 10일" */
export function dayText(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}월 ${day}일`;
}

export function stampText(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  return date.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function payoutText(payout: ReconcilePayoutBrief) {
  const span = payout.start === payout.end ? shortDay(payout.start) : `${shortDay(payout.start)}~${shortDay(payout.end)}`;
  return `${payout.supplierName} ${span} 판매분 ${won(payout.amount)}`;
}

export const taxTypeText = (taxType: number) => (taxType === 3 ? "계산서(면세)" : taxType === 2 ? "세금계산서(영세)" : "세금계산서(과세)");

/** 받은 세금계산서 − 보낸 돈: 0 같음 · − 덜 받음 · + 더 받음 */
export function gapOf(diff: number): { tone: "same" | "minus" | "plus"; sign: string; text: string } {
  const value = Math.round(diff);
  if (value === 0) return { tone: "same", sign: "0원", text: "같음" };
  return value < 0
    ? { tone: "minus", sign: `−${won(-value)}`, text: `${won(-value)} 덜 받음` }
    : { tone: "plus", sign: `+${won(value)}`, text: `${won(value)} 더 받음` };
}

export function StatusIcon({ status, size = 14 }: { status: ReconcileInvoiceStatus; size?: number }) {
  if (status === "received") return <CheckCircle2 size={size} aria-hidden="true" />;
  if (status === "missing") return <AlertTriangle size={size} aria-hidden="true" />;
  if (status === "waiting") return <Clock3 size={size} aria-hidden="true" />;
  return <Scale size={size} aria-hidden="true" />;
}

/** 세금계산서 상태 칸(출금 줄 · 통장에서 못 찾은 지급 줄 공용) — several = 지급 여러 개(대량이체)를 합쳐 봄 */
export function InvoiceState({ invoice, ignored = false, several = false }: { invoice: ReconcileInvoiceSummary | null; ignored?: boolean; several?: boolean }) {
  if (!invoice) {
    return (
      <div className="trc-inv is-none">
        <span className="trc-chip is-none">{ignored ? "대조하지 않음" : "공급사를 정하면 대조해요"}</span>
      </div>
    );
  }
  return (
    <div className={`trc-inv is-${invoice.status}`}>
      <span className={`trc-chip is-${invoice.status}`}>
        <StatusIcon status={invoice.status} />
        {RECONCILE_INVOICE_STATUS_LABELS[invoice.status]}
      </span>
      <small>
        {invoice.status === "received"
          ? `${invoice.how ? INVOICE_MATCH_HOW_LABELS[invoice.how] : "받음"}${several ? ` · 받을 금액 ${won(invoice.expected)}` : ""}`
          : invoice.status === "partial"
            ? `받을 ${won(invoice.expected)} · 그 달 받은 ${won(invoice.received)}`
            : invoice.status === "waiting"
              ? `${dayText(invoice.deadline)}까지 받아야 해요${several ? ` · ${won(invoice.expected)}` : ""}`
              : `${dayText(invoice.deadline)}이 지났어요 · 공급사에 발행을 요청해 주세요`}
      </small>
      {invoice.invoices.length > 0 && (
        <ul className="trc-inv-list">
          {invoice.invoices.slice(0, 3).map((item) => (
            <li key={item.key}><span>{shortDay(item.writeDate)} {taxTypeText(item.taxType)}</span><b>{won(item.total)}</b><code>{item.key}</code></li>
          ))}
          {invoice.invoices.length > 3 && <li className="trc-more">외 {(invoice.invoices.length - 3).toLocaleString("ko-KR")}장</li>}
        </ul>
      )}
    </div>
  );
}

function MatchLine({ row }: { row: ReconcileWithdrawalRow }) {
  return (
    <span className={`trc-match is-${row.status}`}>
      <em>{WITHDRAWAL_STATUS_LABELS[row.status]}</em>
      {row.how && row.status !== "unknown" ? <small>{WITHDRAWAL_HOW_LABELS[row.how]}</small> : null}
      {row.supplierName ? <><ArrowRight size={13} aria-hidden="true" /><b>{row.supplierName}</b></> : null}
    </span>
  );
}

/** 출금 줄. focusSupplier = 공급사별 대조에서 고른 공급사(대량이체면 그 공급사 몫을 함께 보여 줌) */
export function WithdrawalItem({ row, busy, onDecide, focusSupplier = null }: { row: ReconcileWithdrawalRow; busy: boolean; onDecide: (row: ReconcileWithdrawalRow) => void; focusSupplier?: string | null }) {
  const attention = reconcileAttention(row);
  const paid = isSupplierPayment(row);
  const gap = gapOf(row.received - row.amount);
  const focus = focusSupplier ? row.shares.find((share) => share.supplierName === focusSupplier) ?? null : null;
  return (
    <li className={`trc-row is-${row.status}${attention ? ` needs-${attention}` : ""}`}>
      <div className="trc-when">
        <b>{shortDay(row.date)}</b>
        <small>{row.time}</small>
        <small className="trc-account">{row.account}</small>
      </div>
      <div className="trc-who">
        <strong className="trc-text">{row.text || "(받는 분 글자 없음)"}</strong>
        <MatchLine row={row} />
        {row.payouts.length > 0 && <small className="trc-payouts">{row.payouts.map(payoutText).join(" + ")}</small>}
        {focus && <small className="trc-note">{focus.supplierName} 몫: 보낸 돈 {won(focus.sent)} · 세금계산서 {won(focus.received)}</small>}
        {row.status === "no_record" && <small className="trc-note">공급사 정산에 이 금액의 지급 기록이 없어요 — 통장 출금 금액을 받을 세금계산서로 봐요.</small>}
        {row.status === "unknown" && row.candidates.length > 0 && <small className="trc-note">이름이 비슷한 공급사: {row.candidates.join(", ")}</small>}
        {row.noBusinessNumber && <small className="trc-note is-warn">이 공급사는 사업자등록번호가 없어 세금계산서를 찾을 수 없어요 — 공급사 관리에서 넣어 주세요.</small>}
      </div>
      <div className="trc-amount">
        <span>출금</span>
        <b>{won(row.amount)}</b>
        {paid && <small className="trc-got">세금계산서 {won(row.received)}</small>}
        {paid && gap.tone !== "same" && <small className={`trc-gap is-${gap.tone}`}>{gap.text}</small>}
      </div>
      <InvoiceState invoice={row.invoice} ignored={row.status === "ignored"} several={row.payouts.length > 1} />
      <div className="trc-actions">
        {row.decided ? <span className="trc-tag">직접 정함</span> : row.how === "rule" ? <span className="trc-tag">같은 받는 분 규칙</span> : null}
        <button type="button" className={row.status === "unknown" ? "primary-action trc-decide" : "outline-button trc-decide"} onClick={() => onDecide(row)} disabled={busy}>
          {busy ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : null}
          {row.status === "unknown" ? "어디에 보낸 돈인지 정하기" : "고치기"}
        </button>
      </div>
    </li>
  );
}

export type DecideValue = { decision: "ignore" | "supplier" | "clear"; supplierName?: string; remember?: boolean };

export function DecideModal({ row, suppliers, busy, onClose, onSubmit }: {
  row: ReconcileWithdrawalRow;
  suppliers: string[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (value: DecideValue) => void;
}) {
  const [choice, setChoice] = useState<"supplier" | "ignore">(row.status === "ignored" ? "ignore" : "supplier");
  const [supplierName, setSupplierName] = useState(row.supplierName ?? row.candidates[0] ?? "");
  const [remember, setRemember] = useState(row.status === "unknown");
  const others = suppliers.filter((name) => !row.candidates.includes(name));
  const ready = choice === "ignore" || Boolean(supplierName);
  const counterparty = row.text.split(" · ")[0] || row.text;
  return (
    <AdminSheetModal
      kicker="출금 정하기"
      title={`${shortDay(row.date)} ${row.time} · ${won(row.amount)}`}
      description={<>받는 분 <b>{row.text || "(글자 없음)"}</b> · {row.account}</>}
      onClose={onClose}
      className="trc-modal"
      footer={(
        <div className="sa-modal-actions">
          <button type="button" className="outline-button" onClick={onClose} disabled={busy}>닫기</button>
          <button type="button" className="primary-action" disabled={busy || !ready} onClick={() => onSubmit(choice === "ignore" ? { decision: "ignore", remember } : { decision: "supplier", supplierName, remember })}>
            {busy ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : null} 저장
          </button>
        </div>
      )}
    >
      <div className="trc-choices" role="radiogroup" aria-label="이 출금은">
        <label className={`trc-choice${choice === "supplier" ? " is-on" : ""}`}>
          <input type="radio" name="trc-choice" checked={choice === "supplier"} onChange={() => setChoice("supplier")} />
          <span><b>공급사에 보낸 돈</b><small>그 공급사가 이 금액으로 세금계산서(면세 상품은 계산서)를 보내야 해요.</small></span>
        </label>
        {choice === "supplier" && (
          <label className="trc-select">
            <span>어느 공급사</span>
            <select value={supplierName} onChange={(event) => setSupplierName(event.target.value)}>
              <option value="">공급사를 골라 주세요</option>
              {row.candidates.length > 0 && (
                <optgroup label="받는 분 이름이 비슷한 공급사">
                  {row.candidates.map((name) => <option key={name} value={name}>{name}</option>)}
                </optgroup>
              )}
              <optgroup label="모든 공급사">
                {others.map((name) => <option key={name} value={name}>{name}</option>)}
              </optgroup>
            </select>
          </label>
        )}
        <label className={`trc-choice${choice === "ignore" ? " is-on" : ""}`}>
          <input type="radio" name="trc-choice" checked={choice === "ignore"} onChange={() => setChoice("ignore")} />
          <span><b>공급사 지급 아님</b><small>임대료·카드값·세금·월급처럼 여기서 대조하지 않을 출금이에요.</small></span>
        </label>
      </div>
      {row.rulable && (
        <label className="sa-check trc-remember">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          받는 분이 같은 다음 출금('{counterparty}')도 이렇게 정하기
        </label>
      )}
      {(row.decided || row.how === "rule") && (
        <div className="trc-reset">
          <span>{row.decided ? "직접 정한 것을 풀면 다시 저절로 대조해요." : "같은 받는 분 규칙으로 정해진 출금이에요. 규칙을 풀면 이 받는 분의 다른 출금도 다시 저절로 대조해요."}</span>
          <button type="button" className="outline-button" disabled={busy} onClick={() => onSubmit(row.decided ? { decision: "clear" } : { decision: "clear", remember: true })}>
            <Undo2 size={14} aria-hidden="true" /> {row.decided ? "원래대로" : "규칙 풀기"}
          </button>
        </div>
      )}
    </AdminSheetModal>
  );
}

export function SyncBar({ view, syncing, onSync, onOpen, opening }: {
  view: PurchaseReconcileView;
  syncing: boolean;
  onSync: () => void;
  onOpen: (page: "bank" | "hometax") => void;
  opening: "bank" | "hometax" | null;
}) {
  const sync: ReconcileSyncState = view.sync;
  const bank = sync.bank;
  const invoices = sync.invoices;
  return (
    <div className={`trc-sync${!view.barobill.ready ? " is-blocked" : ""}`}>
      <div className="trc-sync-text">
        {!view.barobill.ready ? (
          <p className="trc-sync-line is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{view.barobill.problem}</span></p>
        ) : syncing ? (
          <p className="trc-sync-line"><Loader2 size={15} className="tix-spin" aria-hidden="true" /><span>바로빌에서 통장 출금·홈택스 매입 세금계산서를 가져오는 중…</span></p>
        ) : !sync.at ? (
          <p className="trc-sync-line"><Clock3 size={15} aria-hidden="true" /><span>아직 가져오지 않았어요. '지금 가져오기'를 눌러 주세요.</span></p>
        ) : (
          <>
            <p className="trc-sync-line"><RefreshCw size={15} aria-hidden="true" /><span>마지막으로 가져온 때 <b>{stampText(sync.at)}</b>{sync.trigger === "cron" ? " (매일 아침 저절로)" : ""}{sync.env === "test" ? <em className="trc-env">바로빌 시험 서버 자료</em> : null}</span></p>
            <p className={`trc-sync-line${bank && !bank.ok ? " is-warn" : ""}`}>
              <Landmark size={15} aria-hidden="true" />
              {bank && bank.ok ? (
                <span>통장 출금 <b>{bank.rows.toLocaleString("ko-KR")}건</b>{bank.from && bank.to ? ` (${shortDay(bank.from)}~${shortDay(bank.to)})` : ""} · {bank.accounts.map((account) => `${account.bankName} ${account.tail}`).join(", ")}{bank.partial ? " · 일부만 — 다음 가져오기에서 이어서" : ""}</span>
              ) : (
                <span>통장 출금: {bank?.error ?? "가져오지 못했어요."}</span>
              )}
              {bank && !bank.ok && <button type="button" className="outline-button" onClick={() => onOpen("bank")} disabled={opening !== null}>{opening === "bank" ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 바로빌에서 계좌 등록</button>}
            </p>
            <p className={`trc-sync-line${invoices && !invoices.ok ? " is-warn" : ""}`}>
              <FileSearch size={15} aria-hidden="true" />
              {invoices && invoices.ok ? (
                <span>홈택스 매입 세금계산서·계산서 <b>{invoices.rows.toLocaleString("ko-KR")}장</b>{invoices.from && invoices.to ? ` (작성일 ${shortDay(invoices.from)}~${shortDay(invoices.to)})` : ""}{invoices.partial ? " · 일부만 — 다음 가져오기에서 이어서" : ""}</span>
              ) : (
                <span>홈택스 매입 세금계산서: {invoices?.error ?? "가져오지 못했어요."}</span>
              )}
              {invoices && !invoices.ok && <button type="button" className="outline-button" onClick={() => onOpen("hometax")} disabled={opening !== null}>{opening === "hometax" ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 홈택스 매입 조회 신청</button>}
            </p>
            {sync.autoConfirmed > 0 && <p className="trc-sync-line is-good"><ShieldCheck size={15} aria-hidden="true" /><span>홈택스 자료와 맞은 물품 대금 세금계산서 <b>{sync.autoConfirmed.toLocaleString("ko-KR")}건</b>을 저절로 '발행 확인'했어요.</span></p>}
          </>
        )}
      </div>
      <button type="button" className="outline-button trc-sync-button" onClick={onSync} disabled={syncing || !view.barobill.ready}>
        <RefreshCw size={14} className={syncing ? "tix-spin" : ""} aria-hidden="true" /> 지금 가져오기
      </button>
    </div>
  );
}

export function SupplierInvoiceItem({ item }: { item: ReconcileSupplierInvoiceRow }) {
  return (
    <li className={`trc-irow${item.linked ? " is-linked" : ""}`}>
      <div className="trc-when"><b>{shortDay(item.writeDate)}</b><small>작성일</small></div>
      <div className="trc-who">
        <strong className="trc-text">{item.supplierName}</strong>
        <small className="trc-payouts">{taxTypeText(item.taxType)}{item.itemName ? ` · ${item.itemName}` : ""}{item.modified ? " · 수정세금계산서" : ""}{item.late ? " · 지연발급" : ""}</small>
        <code className="trc-key">{item.key}</code>
      </div>
      <div className="trc-amount"><span>합계</span><b>{won(item.total)}</b><small>공급가 {won(item.supply)}{item.tax ? ` · 세액 ${won(item.tax)}` : ""}</small></div>
      <div className="trc-inv">
        <span className={`trc-chip ${item.linked ? "is-received" : "is-partial"}`}>{item.linked ? <><CheckCircle2 size={14} aria-hidden="true" /> 지급과 맞음</> : <><Scale size={14} aria-hidden="true" /> 짝 없음</>}</span>
      </div>
    </li>
  );
}

/** 바로빌 화면(계좌 등록 · 홈택스 매입 조회 신청) — 주소는 60초만 쓸 수 있어 누를 때마다 새로 받고, 팝업 막힘을 피하려고 빈 창부터 엶 */
export function useBarobillOpener() {
  const [opening, setOpening] = useState<"bank" | "hometax" | null>(null);
  const open = async (page: "bank" | "hometax") => {
    const win = window.open("about:blank", "_blank");
    try {
      if (win) {
        win.document.title = "바로빌";
        win.document.body.textContent = "바로빌 화면을 여는 중이에요…";
      }
    } catch {
      // 빈 창에 글을 못 써도 그대로
    }
    setOpening(page);
    try {
      const result = await readData<{ url: string }>(await apiFetch(`${RECONCILE_API}/barobill-url`, { ...jsonInit("POST", { page }), silent: true }));
      if (win && !win.closed) {
        try {
          win.opener = null;
        } catch {
          // 무시
        }
        win.location.href = result.url;
      } else {
        toast(page === "bank" ? "바로빌 계좌 등록 화면이 준비됐어요." : "바로빌 홈택스 매입 조회 신청 화면이 준비됐어요.", {
          description: "브라우저가 새 창을 막았어요. 아래 '열기'를 1분 안에 눌러 주세요.",
          action: { label: "열기", onClick: () => window.open(result.url, "_blank", "noopener") }
        });
      }
    } catch (failure) {
      if (win && !win.closed) win.close();
      toast.error(failure instanceof Error ? failure.message : "바로빌 화면을 열지 못했어요.");
    } finally {
      setOpening(null);
    }
  };
  return { opening, open };
}
