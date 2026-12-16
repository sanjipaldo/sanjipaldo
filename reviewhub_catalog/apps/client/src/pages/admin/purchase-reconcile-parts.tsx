// '출금 대조' 메뉴(PurchaseReconcileAdmin.tsx) 부품. 2026-12-14 처음에는 세금계산서 메뉴 매입처 탭 칸(tax-invoice-reconcile.tsx)이었고,
// 같은 날 두 번째 요청("메뉴를 따로 만들어서 실시간 월별로 쭉 대조 — 통장 출금 금액 = 공급사(매입처)한테 받은 세금계산서")으로 메뉴를 따로
// 만들며 이 파일로 옮겼습니다. 2026-12-15 관리자 요청("클로브처럼 원페이지로 — 출금했으면 공급사한테 세금계산서를 받았냐 안 받았냐")으로
// 화면을 공급사 한 표로 바꾸며 부품도 작게 다시 만들었습니다.
//  · 공급사를 펼친 칸의 출금 줄(DetailWithdrawal) · 통장에서 못 찾은 지급 줄(DetailPayout) · 받은 세금계산서 줄(DetailInvoice)
//    (2026-12-15 바로빌 계좌조회를 늦게 등록해 그 전 지급은 지급 기록으로 셈 — DetailPayout beforeBank)
//  · 누구에게 보낸 돈인지 모르는 출금 줄(LooseWithdrawal — 확인 필요 · 공급사 지급 아님 · 매출처 환불)
//  · 출금 정하기 창(DecideModal: 공급사에 보낸 돈 / 매출처(위탁셀러) 환불 / 공급사 지급 아님 · 같은 받는 분 다음에도 · 원래대로)
//  · 2026-12-15 두 번째 요청: 고친 출금 줄(FixedWithdrawal — 무엇으로·누가·언제 정했는지 + '원래대로') · 대조 시작 8월 1일 알림(SyncNotices)
//  · 가져오기 상태 알림(SyncNotices — 문제는 주황 · 알아 둘 것은 파랑) · 바로빌 화면 열기(useBarobillOpener)
import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, ExternalLink, Info, Loader2, Scale, Undo2, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  addDays,
  INVOICE_MATCH_HOW_LABELS,
  RECONCILE_IGNORE_REASON_LABELS,
  RECONCILE_START_DATE,
  fixedAtOf,
  type PurchaseReconcileView,
  type ReconcileDecisionKind,
  type ReconcileInvoiceStatus,
  type ReconcileInvoiceSummary,
  type ReconcilePayoutBrief,
  type ReconcilePayoutRow,
  type ReconcileSupplierInvoiceRow,
  type ReconcileWithdrawalRow
} from "@repo/shared/purchase-reconcile";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, readData, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";

export const RECONCILE_API = "/baljuora/admin/tax-invoices/reconcile";

export type ReconcileAttention = "unknown" | "missing" | "partial" | "waiting";
/** 출금 줄 종류: 확인 필요 · 미발행 · 금액 다름 · 기다리는 중 · 맞음 · 공급사 지급 아님 */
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

/** 한 표 화면의 세금계산서 상태 글자(짧게) */
export const STATUS_SHORT: Record<ReconcileInvoiceStatus, string> = { missing: "미발행", partial: "금액 다름", waiting: "기다리는 중", received: "받음" };

export function StatusIcon({ status, size = 14 }: { status: ReconcileInvoiceStatus; size?: number }) {
  if (status === "received") return <CheckCircle2 size={size} aria-hidden="true" />;
  if (status === "missing") return <AlertTriangle size={size} aria-hidden="true" />;
  if (status === "waiting") return <Clock3 size={size} aria-hidden="true" />;
  return <Scale size={size} aria-hidden="true" />;
}

export function StatusChip({ status }: { status: ReconcileInvoiceStatus }) {
  return <em className={`prc-chip is-${status}`}><StatusIcon status={status} size={13} />{STATUS_SHORT[status]}</em>;
}

/** 세금계산서 상태 한 줄 설명(출금 줄 · 못 찾은 지급 줄) */
function invoiceNote(invoice: ReconcileInvoiceSummary) {
  if (invoice.status === "received") return invoice.how ? INVOICE_MATCH_HOW_LABELS[invoice.how] : "받음";
  if (invoice.status === "partial") return `받을 ${won(invoice.expected)} · 받은 ${won(invoice.received)}`;
  if (invoice.status === "waiting") return `${dayText(invoice.deadline)}까지 받아야 해요`;
  return `${dayText(invoice.deadline)} 기한이 지났어요 — 공급사에 발행을 요청해 주세요`;
}

function InvoiceCell({ invoice, several = false }: { invoice: ReconcileInvoiceSummary | null; several?: boolean }) {
  if (!invoice) return <span className="prc-d-inv"><em className="prc-chip is-none">공급사를 정하면 대조해요</em></span>;
  return (
    <span className={`prc-d-inv is-${invoice.status}`}>
      <StatusChip status={invoice.status} />
      <small>{invoiceNote(invoice)}{several && invoice.status !== "partial" ? ` · 함께 받을 ${won(invoice.expected)}` : ""}</small>
      {invoice.invoices.length > 0 && (
        <small className="prc-d-keys">
          {invoice.invoices.slice(0, 2).map((item) => `${shortDay(item.writeDate)} ${won(item.total)} · ${item.key}`).join(" / ")}
          {invoice.invoices.length > 2 ? ` 외 ${(invoice.invoices.length - 2).toLocaleString("ko-KR")}장` : ""}
        </small>
      )}
    </span>
  );
}

/** 공급사를 펼친 칸의 출금 줄. supplierName = 펼친 공급사(대량이체면 그 공급사 몫을 보여 줌) */
export function DetailWithdrawal({ row, supplierName, busy, onDecide }: { row: ReconcileWithdrawalRow; supplierName: string; busy: boolean; onDecide: (row: ReconcileWithdrawalRow) => void }) {
  const share = row.shares.find((item) => item.supplierName === supplierName) ?? null;
  const mine = row.payouts.filter((payout) => payout.supplierName === supplierName);
  const attention = reconcileAttention(row);
  return (
    <li className={`prc-d-row${attention ? ` needs-${attention}` : ""}`}>
      <span className="prc-d-when"><b>{shortDay(row.date)}</b><small>{row.time}</small></span>
      <span className="prc-d-what">
        <strong>{row.text || "(받는 분 글자 없음)"}</strong>
        {mine.length > 0 && <small>{mine.map((payout) => (payout.start === payout.end ? shortDay(payout.start) : `${shortDay(payout.start)}~${shortDay(payout.end)}`)).join(", ")} 판매분 정산</small>}
        {share && <small>대량이체 {won(row.amount)} 중 이 공급사 몫</small>}
        {row.status === "no_record" && <small>공급사 정산에 이 금액의 지급 기록이 없어 출금 금액으로 맞춰요</small>}
        {row.noBusinessNumber && <small className="is-warn">사업자등록번호가 없어 세금계산서를 찾을 수 없어요 — 공급사 관리에서 넣어 주세요</small>}
      </span>
      <span className="prc-d-amount"><b>{won(share ? share.sent : row.amount)}</b><small>보낸 돈</small></span>
      <InvoiceCell invoice={row.invoice} several={row.payouts.length > 1} />
      <span className="prc-d-act">
        {row.decided ? <small>직접 정함</small> : row.how === "rule" ? <small>같은 받는 분 규칙</small> : null}
        <button type="button" className="prc-link-button" onClick={() => onDecide(row)} disabled={busy}>
          {busy ? <Loader2 size={13} className="prc-spin" aria-hidden="true" /> : null}고치기
        </button>
      </span>
    </li>
  );
}

/** 공급사 정산에 지급 완료로 적었는데 가져온 통장 출금에서 못 찾은 지급 ·
 *  beforeBank = 통장 출금이 있는 첫날(bankFrom) 전 지급 — 통장과 맞춰 볼 수 없어 이 입금 기록을 보낸 돈으로 셈(경고 아님) */
export function DetailPayout({ payout, beforeBank = false, bankFrom = null }: { payout: ReconcilePayoutRow; beforeBank?: boolean; bankFrom?: string | null }) {
  const span = payout.start === payout.end ? shortDay(payout.start) : `${shortDay(payout.start)}~${shortDay(payout.end)}`;
  const note = !beforeBank
    ? "다른 계좌에서 보냈거나 입금 기록의 금액·날짜가 달라요"
    : bankFrom
      ? `통장 출금은 ${dayText(bankFrom)}부터 있어 공급사 정산 입금 기록으로 셌어요`
      : "통장 출금을 아직 가져오지 않아 공급사 정산 입금 기록으로 셌어요";
  return (
    <li className={`prc-d-row is-payout${beforeBank ? " is-before-bank" : ""} needs-${payout.invoice.status}`}>
      <span className="prc-d-when"><b>{payout.paidOn ? shortDay(payout.paidOn) : "모름"}</b><small>입금 기록</small></span>
      <span className="prc-d-what">
        <strong>{beforeBank ? "지급 기록 · 통장 내역 전" : "통장 출금에서 못 찾은 지급"}</strong>
        <small>{span} 판매분 · {note}</small>
      </span>
      <span className="prc-d-amount"><b>{won(payout.amount)}</b><small>{beforeBank ? "보낸 돈" : "입금 기록"}</small></span>
      <InvoiceCell invoice={payout.invoice} />
      <span className="prc-d-act" />
    </li>
  );
}

export function DetailInvoice({ item }: { item: ReconcileSupplierInvoiceRow }) {
  return (
    <li className={`prc-d-row is-invoice${item.linked ? "" : " needs-partial"}`}>
      <span className="prc-d-when"><b>{shortDay(item.writeDate)}</b><small>작성일</small></span>
      <span className="prc-d-what">
        <strong>{taxTypeText(item.taxType)}{item.itemName ? ` · ${item.itemName}` : ""}</strong>
        <small className="prc-d-key">{item.key}{item.modified ? " · 수정세금계산서" : ""}{item.late ? " · 지연발급" : ""}</small>
      </span>
      <span className="prc-d-amount"><b>{won(item.total)}</b><small>{item.tax ? `세액 ${won(item.tax)} 포함` : "합계"}</small></span>
      <span className="prc-d-inv">
        {item.linked
          ? <em className="prc-chip is-received"><CheckCircle2 size={13} aria-hidden="true" />출금과 맞음</em>
          : <em className="prc-chip is-partial"><Scale size={13} aria-hidden="true" />짝 없음</em>}
        {!item.linked && <small>금액이 맞는 출금·지급을 못 찾았어요</small>}
      </span>
      <span className="prc-d-act" />
    </li>
  );
}

/** 누구에게 보낸 돈인지 모르는 출금(확인 필요) · 공급사 지급 아님 · 매출처 환불로 뺀 출금 */
export function LooseWithdrawal({ row, busy, onDecide }: { row: ReconcileWithdrawalRow; busy: boolean; onDecide: (row: ReconcileWithdrawalRow) => void }) {
  const unknown = row.status === "unknown";
  return (
    <li className={`prc-loose-row${unknown ? " is-unknown" : row.ignoreReason === "refund" ? " is-ignored is-refund" : " is-ignored"}`}>
      <span className="prc-d-when"><b>{shortDay(row.date)}</b><small>{row.time}</small></span>
      <span className="prc-d-what">
        <strong>{row.text || "(받는 분 글자 없음)"}</strong>
        <small>{row.account}{unknown && row.candidates.length > 0 ? ` · 이름이 비슷한 공급사: ${row.candidates.join(", ")}` : ""}{!unknown ? (row.decided ? " · 직접 정함" : row.how === "rule" ? " · 같은 받는 분 규칙" : "") : ""}</small>
      </span>
      <span className="prc-d-amount"><b>{won(row.amount)}</b></span>
      <span className="prc-d-act">
        <button type="button" className={unknown ? "primary-action prc-decide" : "outline-button prc-decide"} onClick={() => onDecide(row)} disabled={busy}>
          {busy ? <Loader2 size={14} className="prc-spin" aria-hidden="true" /> : null}
          {unknown ? "공급사 정하기" : "고치기"}
        </button>
      </span>
    </li>
  );
}

export type DecideValue = { decision: ReconcileDecisionKind; supplierName?: string; remember?: boolean };

/** 같은 받는 분 규칙이 이 출금에 걸려 있는지(규칙으로 정해졌거나 직접 정했어도 이 받는 분 규칙이 있음) */
const hasRule = (row: Pick<ReconcileWithdrawalRow, "rule" | "how">) => Boolean(row.rule) || row.how === "rule";

/** '원래대로'(저절로 대조) — 이 받는 분에 같은 받는 분 규칙이 있으면 규칙도 풂(안 풀면 규칙대로 다시 정해져 그대로 보임) */
export function restoreValueOf(row: Pick<ReconcileWithdrawalRow, "rule" | "how">): DecideValue {
  return hasRule(row) ? { decision: "clear", remember: true } : { decision: "clear" };
}

/** 고친 출금을 무엇으로 정했는지(공급사 지급 아님 · 매출처(위탁셀러) 환불 · ○○에 보낸 돈) */
export function fixedKindOf(row: Pick<ReconcileWithdrawalRow, "status" | "ignoreReason">): "ignored" | "refund" | "supplier" {
  if (row.status !== "ignored") return "supplier";
  return row.ignoreReason === "refund" ? "refund" : "ignored";
}

function fixedWhat(row: ReconcileWithdrawalRow) {
  const kind = fixedKindOf(row);
  if (kind === "refund") return RECONCILE_IGNORE_REASON_LABELS.refund;
  if (kind === "ignored") return RECONCILE_IGNORE_REASON_LABELS.other;
  const names = row.supplierName ? [row.supplierName] : [...new Set(row.payouts.map((payout) => payout.supplierName))];
  return `${names.join(", ") || "공급사"}에 보낸 돈`;
}

/** 고친 출금(직접 정함 · 같은 받는 분 규칙) 한 줄 — 무엇으로 · 누가 · 언제 정했는지 + 고치기 · 원래대로(직원이 잘못 고친 것을 되돌림) */
export function FixedWithdrawal({ row, busy, onDecide, onRestore }: {
  row: ReconcileWithdrawalRow;
  busy: boolean;
  onDecide: (row: ReconcileWithdrawalRow) => void;
  onRestore: (row: ReconcileWithdrawalRow) => void;
}) {
  const kind = fixedKindOf(row);
  const byRule = !row.decided && row.how === "rule";
  const at = fixedAtOf(row);
  const who = row.decided ? row.decidedBy : row.rule?.by ?? null;
  // 원래대로 하면 같이 풀리는 이 받는 분의 다른 출금(규칙으로 정해진 것)
  const others = row.rule ? Math.max(0, row.rule.count - (byRule ? 1 : 0)) : 0;
  return (
    <li className={`prc-loose-row is-fixed is-${kind}`}>
      <span className="prc-d-when"><b>{shortDay(row.date)}</b><small>{row.time}</small></span>
      <span className="prc-d-what">
        <strong>{row.text || "(받는 분 글자 없음)"}</strong>
        <span className="prc-fixed-as">
          <em className={`prc-fixed-chip is-${kind}`}>{fixedWhat(row)}</em>
          <small>{byRule ? "같은 받는 분 규칙" : "직접 정함"}{at ? ` · ${stampText(at)}` : ""}{who ? ` · ${who}` : ""}</small>
        </span>
        {hasRule(row) && <small className="prc-fixed-note">원래대로 하면 같은 받는 분 규칙도 풀려요{others > 0 ? ` — 이 받는 분 다른 출금 ${others.toLocaleString("ko-KR")}건도 다시 저절로 대조해요` : ""}</small>}
      </span>
      <span className="prc-d-amount"><b>{won(row.amount)}</b></span>
      <span className="prc-d-act">
        <button type="button" className="outline-button prc-decide" onClick={() => onDecide(row)} disabled={busy}>고치기</button>
        <button type="button" className="outline-button prc-decide prc-restore" onClick={() => onRestore(row)} disabled={busy}>
          {busy ? <Loader2 size={14} className="prc-spin" aria-hidden="true" /> : <Undo2 size={14} aria-hidden="true" />} 원래대로
        </button>
      </span>
    </li>
  );
}

type DecideChoice = "supplier" | "refund" | "ignore";

export function DecideModal({ row, suppliers, busy, onClose, onSubmit }: {
  row: ReconcileWithdrawalRow;
  suppliers: string[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (value: DecideValue) => void;
}) {
  const [choice, setChoice] = useState<DecideChoice>(row.status !== "ignored" ? "supplier" : row.ignoreReason === "refund" ? "refund" : "ignore");
  const [supplierName, setSupplierName] = useState(row.supplierName ?? row.candidates[0] ?? "");
  const [remember, setRemember] = useState(row.status === "unknown");
  const others = suppliers.filter((name) => !row.candidates.includes(name));
  const ready = choice !== "supplier" || Boolean(supplierName);
  const counterparty = row.text.split(" · ")[0] || row.text;
  const ruleOn = hasRule(row);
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
          <button type="button" className="primary-action" disabled={busy || !ready} onClick={() => onSubmit(choice === "supplier" ? { decision: "supplier", supplierName, remember } : { decision: choice, remember })}>
            {busy ? <Loader2 size={15} className="prc-spin" aria-hidden="true" /> : null} 저장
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
              <optgroup label="모든 공급사(세금계산서를 보낸 곳 포함)">
                {others.map((name) => <option key={name} value={name}>{name}</option>)}
              </optgroup>
            </select>
          </label>
        )}
        <label className={`trc-choice${choice === "refund" ? " is-on" : ""}`}>
          <input type="radio" name="trc-choice" checked={choice === "refund"} onChange={() => setChoice("refund")} />
          <span><b>매출처(위탁셀러) 환불</b><small>위탁셀러가 주문했다가 취소·반품해서 두고홀딩스가 셀러에게 돌려준 돈이에요. 공급사 세금계산서를 받지 않아요.</small></span>
        </label>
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
      {(row.decided || ruleOn) && (
        <div className="trc-reset">
          <span>
            {row.decided && ruleOn
              ? "직접 정한 것과 같은 받는 분 규칙을 함께 풀어 다시 저절로 대조해요(이 받는 분의 다른 출금도)."
              : row.decided
                ? "직접 정한 것을 풀면 다시 저절로 대조해요."
                : "같은 받는 분 규칙으로 정해진 출금이에요. 규칙을 풀면 이 받는 분의 다른 출금도 다시 저절로 대조해요."}
          </span>
          <button type="button" className="outline-button" disabled={busy} onClick={() => onSubmit(restoreValueOf(row))}>
            <Undo2 size={14} aria-hidden="true" /> {row.decided ? "원래대로" : "규칙 풀기"}
          </button>
        </div>
      )}
    </AdminSheetModal>
  );
}

type NoticeLine = { key: string; tone: "warn" | "info"; text: ReactNode; page?: "bank" | "hometax"; label?: string; importable?: boolean };

const BAROBILL_PAGE_LABELS = { bank: "바로빌에서 계좌 등록", hometax: "홈택스 매입 조회 신청" } as const;

/** 가져오기 알림 줄 — 문제(주황: 바로빌 준비 안 됨 · 아직 안 가져옴 · 통장 출금 · 홈택스 세금계산서)와
 *  알아 둘 것(파랑: 통장 내역이 바로빌 계좌조회를 등록한 날부터라 그 전 지급은 공급사 정산 입금 기록으로 셈) */
export function SyncNotices({ view, syncing, onOpen, opening, onImport }: {
  view: PurchaseReconcileView;
  syncing: boolean;
  /** '예전 내역 올리기' 창 열기(2026-12-15 네 번째 요청 — 통장 내역이 대조 시작보다 늦게 있을 때 알림 줄에도 버튼) */
  onImport?: () => void;
  onOpen: (page: "bank" | "hometax") => void;
  opening: "bank" | "hometax" | null;
}) {
  const { sync } = view;
  const lines: NoticeLine[] = [];
  // 통장 내역 전이라 지급 기록으로 센 보낸 돈(모든 달)
  const fromPayouts = view.months.reduce((sum, row) => sum + row.fromPayouts.count, 0);
  const recordsNote = fromPayouts > 0 ? ` 그때까지 공급사에 보낸 돈 ${fromPayouts.toLocaleString("ko-KR")}건은 공급사 정산의 입금 기록으로 셌어요.` : "";
  if (!view.barobill.ready) {
    lines.push({ key: "barobill", tone: "warn", text: <>{view.barobill.problem} <Link to="/admin/taxInvoices">세금계산서 메뉴</Link></> });
  } else if (!syncing && !sync.at) {
    lines.push({ key: "never", tone: "warn", text: "아직 바로빌에서 가져오지 않았어요. 오른쪽 위 '지금 가져오기'를 눌러 주세요." });
  } else if (sync.at) {
    const accounts = sync.bank?.accounts ?? [];
    if (sync.bank && !sync.bank.ok) {
      lines.push({ key: "bank", tone: "warn", text: <>통장 출금: {sync.bank.error ?? "가져오지 못했어요."}{recordsNote}</>, page: "bank" });
    } else if (!view.hasBankData && accounts.length > 0) {
      const names = accounts.map((account) => `${account.bankName || "계좌"}(끝자리 ${account.tail})`).join(", ");
      lines.push({ key: "bank-new", tone: "info", text: `바로빌 계좌조회에 ${names} 계좌가 등록돼 있어요. 아직 가져온 출금이 없어요 — 바로빌이 모은 출금은 매일 아침 8시(이 화면을 열 때는 30분마다) 가져와요.${recordsNote}`, page: "bank", label: "바로빌 계좌 보기" });
    } else if (!view.hasBankData) {
      lines.push({ key: "bank-empty", tone: "warn", text: `아직 가져온 통장 출금이 없어요. 바로빌 계좌조회에 공급사에 보낼 때 쓰는 하나은행 계좌를 등록해 주세요(하나은행 빠른조회 필요).${recordsNote}`, page: "bank" });
    } else if ((view.bankGaps ?? []).length > 0) {
      // 2026-12-16(관리자 "8월 데이터를 안 가져온다"): 바로빌 계좌 중 앞 기간이 빈 계좌 — 다른 계좌(기업은행) 엑셀을 올려 가장 이른 출금이 1월이어도
      // 이 계좌로 보낸 그 전 공급사 지급은 빠져 있어서 계좌마다 알려 줌
      view.bankGaps.forEach((gap, index) => {
        const name = `${gap.bankName || "계좌"}(끝자리 ${gap.tail})`;
        const until = dayText(addDays(gap.from, -1));
        lines.push({
          key: `bank-gap-${gap.tail || index}`,
          tone: "info",
          text: `${name} 출금은 ${dayText(gap.from)}부터만 있어요 — 바로빌은 계좌를 등록한 날의 약 석 달 전부터만 내역을 줘요. 그 전에 이 계좌로 보낸 돈(공급사 지급 포함)이 대조에 빠져 있어요.${onImport ? ` 은행에서 ${dayText(RECONCILE_START_DATE)} ~ ${until} 거래내역 엑셀을 받아 '예전 내역 올리기'로 올려 주세요.` : ""}${index === 0 && fromPayouts > 0 ? recordsNote : ""}`,
          importable: Boolean(onImport)
        });
      });
    } else if (view.bankFrom && (fromPayouts > 0 || view.bankFrom > addDays(RECONCILE_START_DATE, 7))) {
      // 출금 대조는 1월 1일부터인데 바로빌이 준 가장 이른 출금이 그보다 늦음(바로빌 계좌조회를 등록하기 전 내역이 없을 때)
      const late = view.bankFrom > addDays(RECONCILE_START_DATE, 7);
      const first = late
        ? `통장 출금은 ${dayText(view.bankFrom)}부터 있어요 — 바로빌에서 받은 가장 이른 출금이에요(대조는 ${dayText(RECONCILE_START_DATE)}부터).`
        : `통장 출금은 ${dayText(view.bankFrom)}부터 있어요.`;
      const records = fromPayouts > 0 ? `${recordsNote} 그 뒤 지급부터 통장 출금과 맞춰요.` : "";
      // 2026-12-15 네 번째 요청: 바로빌에 없는 그 전 통장 내역은 엑셀로 올려 채움
      const more = late && onImport ? " 그 전 통장 출금은 '예전 내역 올리기'로 은행 거래내역 엑셀을 올리면 들어가요." : "";
      lines.push({ key: "bank-from", tone: "info", text: `${first}${records}${more}`, importable: late && Boolean(onImport) });
    }
    if (sync.invoices && !sync.invoices.ok) {
      lines.push({ key: "hometax", tone: "warn", text: <>홈택스 매입 세금계산서: {sync.invoices.error ?? "가져오지 못했어요."}</>, page: "hometax" });
    } else if (!view.hasInvoiceData) {
      lines.push({ key: "hometax-empty", tone: "warn", text: "받은 세금계산서를 아직 한 장도 가져오지 못했어요. 바로빌은 홈택스 매입 세금계산서를 매일 새벽에 모아요(신청한 다음 날부터) — 그 전까지 '미발행'·'기다리는 중'은 아직 확인 전이에요.", page: "hometax", label: "바로빌 홈택스 신청 보기" });
    }
  }
  if (lines.length === 0) return null;
  return (
    <div className="prc-notices" role="status">
      {lines.map((line) => (
        <p key={line.key} className={`prc-notice${line.tone === "info" ? " is-info" : ""}`} data-notice={line.key}>
          {line.tone === "info" ? <Info size={15} aria-hidden="true" /> : <AlertTriangle size={15} aria-hidden="true" />}
          <span>{line.text}</span>
          {line.page && (
            <button type="button" className="outline-button" onClick={() => onOpen(line.page!)} disabled={opening !== null || !view.barobill.ready}>
              {opening === line.page ? <Loader2 size={14} className="prc-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />}
              {" "}{line.label ?? BAROBILL_PAGE_LABELS[line.page]}
            </button>
          )}
          {line.importable && onImport && (
            <button type="button" className="outline-button" onClick={onImport}>
              <Upload size={14} aria-hidden="true" /> 예전 내역 올리기
            </button>
          )}
        </p>
      ))}
    </div>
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
