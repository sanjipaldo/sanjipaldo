// 세금계산서 메뉴 매입처 탭 — 통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서 대조(2026-12-14 관리자 요청 "공급사에 돈을 보내면 공급사가
// 세금계산서를 발행해 줘야 하는데 깜빡하는 경우가 있어 — 통장에서 출금할 때마다 그 거래의 세금계산서를 받았는지 DB센터에서 대조 ·
// 바로빌을 쓰니 완전 자동으로: 1. 통장 출금 가져오기(하나은행) 2. 받은 세금계산서 가져오기(홈택스 매입) 3. 자동 대조").
//  · 서버 GET /baljuora/admin/tax-invoices/reconcile?month(읽기만) · 가져오기 POST …/reconcile/sync(바로빌 계좌조회·홈택스 매입 조회)
//    · 출금 정하기 POST …/reconcile/decide · 바로빌 신청 화면 POST …/reconcile/barobill-url — services/purchase-reconcile.ts
//  · 대조 규칙은 packages/shared/src/purchase-reconcile.ts(출금 → 공급사·지급 기록 → 세금계산서). 화면은 그 결과를 보여 주고 고칠 곳만 정합니다.
//  · '발행할 것' 보기 = 확인할 출금(확인 필요 · 세금계산서 기다림 · 금액 다름 · 미발행) · '발행 완료' 보기 = 모두 맞은 출금 · 공급사 지급 아님
//  · 화면을 열 때 30분 넘게 가져오지 않았으면 한 번 저절로 가져옴(매일 아침 8시에도 서버가 가져옴)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, ExternalLink, FileSearch, Landmark, Loader2, RefreshCw, Scale, ShieldCheck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import {
  INVOICE_MATCH_HOW_LABELS,
  RECONCILE_INVOICE_STATUS_LABELS,
  WITHDRAWAL_HOW_LABELS,
  WITHDRAWAL_STATUS_LABELS,
  type PurchaseReconcileView,
  type ReconcileInvoiceSummary,
  type ReconcilePayoutBrief,
  type ReconcileSupplierInvoiceRow,
  type ReconcileSyncState,
  type ReconcileWithdrawalRow
} from "@repo/shared/purchase-reconcile";
import { apiFetch } from "@/lib/api";
import { ListPager, ListPageSize, useListPaging } from "@/components/list-paging";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, monthLabel, readData, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";
import { TixListHead, TixSectionHead } from "./tax-invoice-section";
import "./tax-invoice-reconcile.css";

const API = "/baljuora/admin/tax-invoices/reconcile";

type Attention = "unknown" | "missing" | "partial" | "waiting";
type Filter = "all" | Attention;

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "모두" },
  { key: "missing", label: "미발행" },
  { key: "unknown", label: "확인 필요" },
  { key: "partial", label: "금액 다름" },
  { key: "waiting", label: "기다리는 중" }
];

/** 확인할 출금인지(무엇을 확인해야 하는지) — null이면 모두 맞음 또는 공급사 지급 아님 */
export function reconcileAttention(row: ReconcileWithdrawalRow): Attention | null {
  if (row.status === "ignored") return null;
  if (row.status === "unknown") return "unknown";
  const status = row.invoice?.status;
  if (!status || status === "received") return null;
  return status;
}

/** "2027-01-10" → "1월 10일" */
function dayText(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}월 ${day}일`;
}

function stampText(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  return date.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function payoutText(payout: ReconcilePayoutBrief) {
  const span = payout.start === payout.end ? shortDay(payout.start) : `${shortDay(payout.start)}~${shortDay(payout.end)}`;
  return `${payout.supplierName} ${span} 판매분 ${won(payout.amount)}`;
}

const taxTypeText = (taxType: number) => (taxType === 3 ? "계산서(면세)" : taxType === 2 ? "세금계산서(영세)" : "세금계산서(과세)");

/** 세금계산서 상태 칸(출금 줄 · 통장에서 못 찾은 지급 줄 공용) — several = 지급 여러 개(대량이체)를 합쳐 봄 */
function InvoiceState({ invoice, ignored = false, several = false }: { invoice: ReconcileInvoiceSummary | null; ignored?: boolean; several?: boolean }) {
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
        {invoice.status === "received" ? <CheckCircle2 size={14} aria-hidden="true" /> : invoice.status === "missing" ? <AlertTriangle size={14} aria-hidden="true" /> : invoice.status === "waiting" ? <Clock3 size={14} aria-hidden="true" /> : <Scale size={14} aria-hidden="true" />}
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

function WithdrawalItem({ row, busy, onDecide }: { row: ReconcileWithdrawalRow; busy: boolean; onDecide: (row: ReconcileWithdrawalRow) => void }) {
  const attention = reconcileAttention(row);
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
        {row.status === "no_record" && <small className="trc-note">공급사 정산에 이 금액의 지급 기록이 없어요 — 통장 출금 금액을 받을 세금계산서로 봐요.</small>}
        {row.status === "unknown" && row.candidates.length > 0 && <small className="trc-note">이름이 비슷한 공급사: {row.candidates.join(", ")}</small>}
        {row.noBusinessNumber && <small className="trc-note is-warn">이 공급사는 사업자등록번호가 없어 세금계산서를 찾을 수 없어요 — 공급사 관리에서 넣어 주세요.</small>}
      </div>
      <div className="trc-amount"><span>출금</span><b>{won(row.amount)}</b></div>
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

type DecideValue = { decision: "ignore" | "supplier" | "clear"; supplierName?: string; remember?: boolean };

function DecideModal({ row, suppliers, busy, onClose, onSubmit }: {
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

function SyncBar({ view, syncing, onSync, onOpen, opening }: {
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

function SupplierInvoiceItem({ item }: { item: ReconcileSupplierInvoiceRow }) {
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

export function TaxInvoiceReconcilePanel({ month, mode = "todo", onPickMonth, onGoodsChanged }: {
  month: string;
  mode?: "todo" | "done";
  onPickMonth: (month: string) => void;
  /** 홈택스 자료로 물품 대금 세금계산서 '발행 확인'을 저절로 했을 때(아래 물품 대금 칸을 다시 읽게) */
  onGoodsChanged?: () => void;
}) {
  const done = mode === "done";
  const [view, setView] = useState<PurchaseReconcileView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [deciding, setDeciding] = useState<ReconcileWithdrawalRow | null>(null);
  const [busy, setBusy] = useState("");
  const [opening, setOpening] = useState<"bank" | "hometax" | null>(null);
  const autoTried = useRef(false);

  const rows = useMemo(() => (view?.withdrawals ?? []).filter((row) => (reconcileAttention(row) === null) === done), [view, done]);
  const counts = useMemo(() => {
    const result: Record<Filter, number> = { all: rows.length, unknown: 0, missing: 0, partial: 0, waiting: 0 };
    for (const row of rows) {
      const attention = reconcileAttention(row);
      if (attention) result[attention] += 1;
    }
    return result;
  }, [rows]);
  const shownRows = useMemo(() => (done || filter === "all" ? rows : rows.filter((row) => reconcileAttention(row) === filter)), [rows, filter, done]);
  const paging = useListPaging(shownRows, done ? "tax-invoice-reconcile-done" : "tax-invoice-reconcile");
  const { resetPage } = paging;
  const invoiceRows = useMemo(() => (view?.supplierInvoices ?? []).filter((item) => done || !item.linked), [view, done]);
  const invoicePaging = useListPaging(invoiceRows, done ? "tax-invoice-reconcile-invoices-done" : "tax-invoice-reconcile-invoices");
  const resetInvoicePage = invoicePaging.resetPage;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setView(await readData<PurchaseReconcileView>(await apiFetch(`${API}?month=${month}`, { silent: true })));
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "출금 대조를 읽지 못했어요.");
    } finally {
      setLoading(false);
    }
  }, [month]);
  useEffect(() => {
    setView(null);
    resetPage();
    resetInvoicePage();
    void load();
  }, [load, resetPage, resetInvoicePage]);
  useEffect(() => { resetPage(); }, [filter, resetPage]);

  const runSync = useCallback(async (trigger: "admin" | "view") => {
    setSyncing(true);
    try {
      const state = await readData<ReconcileSyncState>(await apiFetch(`${API}/sync`, { ...jsonInit("POST", { trigger }), silent: true }));
      if (trigger === "admin") {
        const bankBad = Boolean(state.bank && !state.bank.ok);
        const invoicesBad = Boolean(state.invoices && !state.invoices.ok);
        const what = bankBad && invoicesBad ? "통장 출금·홈택스 매입 세금계산서를" : bankBad ? "통장 출금을" : invoicesBad ? "홈택스 매입 세금계산서를" : "";
        if (what) toast.error(`${what} 가져오지 못했어요. 칸 위 안내를 확인해 주세요.`);
        else toast.success(`통장 출금 ${(state.bank?.rows ?? 0).toLocaleString("ko-KR")}건 · 세금계산서 ${(state.invoices?.rows ?? 0).toLocaleString("ko-KR")}장을 가져와 대조했어요.`);
      }
      if (state.autoConfirmed > 0) onGoodsChanged?.();
      await load();
    } catch (failure) {
      if (trigger === "admin") toast.error(failure instanceof Error ? failure.message : "바로빌에서 가져오지 못했어요.");
      await load();
    } finally {
      setSyncing(false);
    }
  }, [load, onGoodsChanged]);

  // 30분 넘게 가져오지 않았으면 화면을 열 때 한 번 저절로
  useEffect(() => {
    if (!view?.stale || autoTried.current) return;
    autoTried.current = true;
    void runSync("view");
  }, [view, runSync]);

  const decide = async (row: ReconcileWithdrawalRow, value: DecideValue) => {
    setBusy(row.id);
    try {
      const result = await readData<{ remembered: boolean; autoConfirmed: number }>(await apiFetch(`${API}/decide`, jsonInit("POST", { id: row.id, ...value })));
      toast.success(value.decision === "clear"
        ? (value.remember ? "같은 받는 분 규칙을 풀었어요. 다시 저절로 대조해요." : "원래대로 되돌렸어요. 다시 저절로 대조해요.")
        : value.decision === "ignore"
          ? `공급사 지급이 아닌 출금으로 정했어요${result.remembered ? " — 같은 받는 분의 다음 출금도 빼요" : ""}.`
          : `${value.supplierName}에 보낸 돈으로 정했어요${result.remembered ? " — 같은 받는 분의 다음 출금도 이 공급사로" : ""}.`);
      setDeciding(null);
      if (result.autoConfirmed > 0) onGoodsChanged?.();
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "저장하지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  // 바로빌 화면(계좌 등록 · 홈택스 매입 조회 신청) — 주소는 60초만 쓸 수 있어 누를 때마다 새로 받고, 팝업 막힘을 피하려고 빈 창부터 엶
  const openBarobill = async (page: "bank" | "hometax") => {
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
      const result = await readData<{ url: string }>(await apiFetch(`${API}/barobill-url`, { ...jsonInit("POST", { page }), silent: true }));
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

  if (view && !view.ready) {
    if (done) return null;
    return (
      <section className="admin-card tix-sec trc-panel" data-sec="reconcile" aria-label="통장 출금 ↔ 세금계산서 대조">
        <TixSectionHead icon={Landmark} tag="대조" eyebrow="하나은행 출금 · 홈택스 매입 세금계산서(바로빌)" title="통장 출금 ↔ 세금계산서 대조" />
        <p className="sa-notice"><AlertTriangle size={15} aria-hidden="true" /><span>운영 배포 뒤에 쓸 수 있어요(출금 대조 표가 아직 이 DB에 없음).</span></p>
      </section>
    );
  }

  const attentionCount = view ? view.withdrawals.filter((row) => reconcileAttention(row) !== null).length : 0;
  const rowsAmount = rows.reduce((sum, row) => sum + row.amount, 0);
  const ignored = rows.filter((row) => row.status === "ignored").length;
  const otherMissingMonths = view ? view.open.months.filter((item) => item !== month) : [];
  const missingHere = view ? view.withdrawals.filter((row) => row.invoice?.status === "missing").length : 0;

  return (
    <section className={`admin-card tix-sec trc-panel${done ? " is-done-view" : ""}`} data-sec="reconcile" aria-label={`${monthLabel(month)} 통장 출금 ↔ 세금계산서 대조${done ? " — 맞은 것" : ""}`}>
      <TixSectionHead
        icon={done ? ShieldCheck : Landmark}
        tag={done ? "맞음" : "대조"}
        eyebrow={`${monthLabel(month)} · 하나은행 출금 · 홈택스 매입 세금계산서(바로빌)`}
        title={done ? "세금계산서까지 맞은 통장 출금" : "통장 출금 ↔ 세금계산서 대조"}
        description={done
          ? <>출금마다 공급사 지급과 공급사가 보낸 세금계산서가 모두 맞은 것, 그리고 공급사 지급이 아니라고 정한 출금이에요. 잘못 맞았으면 '고치기'로 바꿔요.</>
          : <>통장에서 돈이 나갈 때마다 <b>어느 공급사에 보낸 돈인지</b>(받는 분 이름·예금주·금액) 찾고, 그 공급사가 홈택스로 보낸 <b>세금계산서(면세는 계산서)</b>와 맞춰 봐요. 기한(공급한 달 다음 달 10일)이 지나도 안 온 것은 <b>미발행</b>으로 보여요.</>}
        aside={view ? (
          <dl className="tix-kpis">
            {done ? (
              <div>
                <dt>맞음</dt>
                <dd>{rows.length.toLocaleString("ko-KR")}건 · {won(rowsAmount)}</dd>
                <small>공급사 지급 아님 {ignored.toLocaleString("ko-KR")}건 포함</small>
              </div>
            ) : (
              <>
                <div>
                  <dt>{monthLabel(month)} 통장 출금</dt>
                  <dd>{view.totals.withdrawals.toLocaleString("ko-KR")}건 · {won(view.totals.withdrawalAmount)}</dd>
                  <small>확인할 것 {attentionCount.toLocaleString("ko-KR")}건 · 맞음 {(view.totals.withdrawals - attentionCount).toLocaleString("ko-KR")}건</small>
                </div>
                <div className={counts.missing + counts.unknown > 0 ? "tig-kpi-warn" : ""}>
                  <dt>미발행 · 확인 필요</dt>
                  <dd>{counts.missing.toLocaleString("ko-KR")}건 · {counts.unknown.toLocaleString("ko-KR")}건</dd>
                  <small>금액 다름 {counts.partial.toLocaleString("ko-KR")} · 기다리는 중 {counts.waiting.toLocaleString("ko-KR")}</small>
                </div>
              </>
            )}
          </dl>
        ) : null}
      />

      {error && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {view && <SyncBar view={view} syncing={syncing} onSync={() => void runSync("admin")} onOpen={(page) => void openBarobill(page)} opening={opening} />}

      {!done && view && view.open.missing > 0 && (otherMissingMonths.length > 0 || missingHere === 0) && (
        <div className="tig-other trc-open">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>기한이 지났는데 세금계산서가 안 온 지급이 모두 <b>{view.open.missing.toLocaleString("ko-KR")}건 · {won(view.open.missingAmount)}</b> 있어요.</span>
          {otherMissingMonths.length > 0 && (
            <span className="tig-other-months">
              {otherMissingMonths.slice(-4).map((item) => <button key={item} type="button" className="outline-button" onClick={() => onPickMonth(item)}>{monthLabel(item)} 보기</button>)}
            </span>
          )}
        </div>
      )}

      {!view && !error ? (
        <p className="tig-loading"><Loader2 size={16} className="tix-spin" aria-hidden="true" /> 통장 출금·세금계산서 대조를 읽는 중…</p>
      ) : view && rows.length === 0 ? (
        <div className="tig-empty trc-empty">
          <Landmark size={22} aria-hidden="true" />
          <span>{view.withdrawals.length === 0
            ? (view.hasBankData ? `${monthLabel(month)}에 가져온 통장 출금이 없어요.` : "아직 가져온 통장 출금이 없어요. 바로빌 계좌조회에 하나은행 계좌를 등록하면 매일 아침과 '지금 가져오기' 때 출금을 가져와요.")
            : done
              ? `${monthLabel(month)}에 세금계산서까지 맞은 출금이 아직 없어요.`
              : `${monthLabel(month)} 출금은 모두 맞았어요 — 확인할 것이 없어요('발행 완료'에서 보기).`}</span>
        </div>
      ) : view ? (
        <div className="tix-list" ref={paging.listRef}>
          <TixListHead title={done ? "맞은 출금" : "확인할 출금"} note={`${shownRows.length.toLocaleString("ko-KR")}건`}>
            <ListPageSize paging={paging} label="페이지당 출금 수" className="tix-page-size" />
          </TixListHead>
          {!done && (
            <div className="trc-filters" role="group" aria-label="확인할 출금 거르기">
              {FILTERS.filter((item) => item.key === "all" || counts[item.key] > 0).map((item) => (
                <button key={item.key} type="button" className={`trc-filter is-${item.key}${filter === item.key ? " is-on" : ""}`} aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>
                  {item.label} <b>{counts[item.key].toLocaleString("ko-KR")}</b>
                </button>
              ))}
            </div>
          )}
          <ul className="trc-list">
            {paging.shown.map((row) => <WithdrawalItem key={row.id} row={row} busy={busy === row.id} onDecide={setDeciding} />)}
          </ul>
          <ListPager paging={paging} label="통장 출금 쪽" unit="건" className="tix-pager" />
        </div>
      ) : null}

      {!done && view && view.payoutsWithoutBank.length > 0 && (
        <div className="tix-list">
          <TixListHead title="통장 출금에서 못 찾은 지급" note={`${view.payoutsWithoutBank.length.toLocaleString("ko-KR")}건`} />
          <p className="trc-hint">공급사 정산에서 지급 완료(입금 기록)로 적었는데 가져온 통장 출금에서 같은 금액·날짜를 찾지 못했어요. 다른 계좌에서 보냈거나 입금 기록의 금액·날짜가 다를 수 있어요. 세금계산서는 그대로 맞춰 봐요.</p>
          <ul className="trc-list">
            {view.payoutsWithoutBank.map((payout) => (
              <li key={payout.id} className={`trc-row is-payout needs-${payout.invoice.status}`}>
                <div className="trc-when"><b>{payout.paidOn ? shortDay(payout.paidOn) : "모름"}</b><small>입금 기록</small></div>
                <div className="trc-who">
                  <strong className="trc-text">{payout.supplierName}</strong>
                  <small className="trc-payouts">{payout.start === payout.end ? shortDay(payout.start) : `${shortDay(payout.start)}~${shortDay(payout.end)}`} 판매분</small>
                  {payout.noBusinessNumber && <small className="trc-note is-warn">사업자등록번호가 없어 세금계산서를 찾을 수 없어요.</small>}
                </div>
                <div className="trc-amount"><span>보낸 금액</span><b>{won(payout.amount)}</b></div>
                <InvoiceState invoice={payout.invoice} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {view && view.ready && invoiceRows.length > 0 && (
        <div className="tix-list" ref={invoicePaging.listRef}>
          <TixListHead title={done ? `${monthLabel(month)} 받은 공급사 세금계산서` : "짝을 못 찾은 공급사 세금계산서"} note={`${invoiceRows.length.toLocaleString("ko-KR")}장`}>
            <ListPageSize paging={invoicePaging} label="페이지당 세금계산서 수" className="tix-page-size" />
          </TixListHead>
          {!done && <p className="trc-hint">공급사가 보냈는데 맞는 출금·지급을 찾지 못했어요(금액이 다르거나 아직 지급 기록이 없음). 위 '금액 다름' 출금과 함께 확인해 주세요.</p>}
          <ul className="trc-list">
            {invoicePaging.shown.map((item) => <SupplierInvoiceItem key={item.key} item={item} />)}
          </ul>
          <ListPager paging={invoicePaging} label="공급사 세금계산서 쪽" unit="장" className="tix-pager" />
        </div>
      )}

      {view && view.otherInvoices.count > 0 && (
        <p className="trc-hint">공급사가 아닌 곳에서 받은 세금계산서 {view.otherInvoices.count.toLocaleString("ko-KR")}장 · {won(view.otherInvoices.amount)}은 공급사 관리에 없는 사업자라 대조하지 않아요(통신비·임대료 등).</p>
      )}

      {!done && view && (
        <div className="tig-foot trc-foot">
          <small>처음 한 번 준비: 바로빌 <b>계좌조회</b>에 공급사에 보낼 때 쓰는 하나은행 계좌를 등록하고(하나은행 <b>빠른조회</b> 등록 필요), 바로빌 <b>홈택스 매입매출 조회</b>를 신청해요(홈택스 '전자세금계산서 전용' 부서사용자 아이디). 둘 다 바로빌 월정액 서비스예요. 운영 서버에서는 홈택스 세금계산서와 맞은 지급의 물품 대금 세금계산서를 저절로 <b>발행 확인</b>해요.</small>
          <span className="trc-foot-actions">
            <button type="button" className="outline-button" onClick={() => void openBarobill("bank")} disabled={opening !== null || !view.barobill.ready}>{opening === "bank" ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 바로빌에서 계좌 등록</button>
            <button type="button" className="outline-button" onClick={() => void openBarobill("hometax")} disabled={opening !== null || !view.barobill.ready}>{opening === "hometax" ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 홈택스 매입 조회 신청</button>
            <button type="button" className="outline-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "tix-spin" : ""} aria-hidden="true" /> 새로 읽기</button>
          </span>
        </div>
      )}

      {deciding && view && (
        <DecideModal
          row={deciding}
          suppliers={view.suppliers}
          busy={busy === deciding.id}
          onClose={() => setDeciding(null)}
          onSubmit={(value) => void decide(deciding, value)}
        />
      )}
    </section>
  );
}
