// 관리자 > 공급사·입점 > 출금 대조(/admin/purchaseReconcile). 2026-12-14 관리자 요청 두 번째: "새롭게 만든건, 메뉴를 따로 만들어야 하지 않아?
// … 따로 메뉴로 만들어서 실시간 월별로 쭉 대조해서 비교하면서 통장 출금 금액 = 세금계산서(공급사 = 매입처)한테 받은것 비교하면서 진행".
// 같은 날 처음 만든 세금계산서 메뉴 매입처 탭 칸('통장 출금 ↔ 세금계산서 대조')을 이 메뉴로 옮겼습니다(부품 purchase-reconcile-parts.tsx).
//  · 위에서부터 ① 달마다 공급사에 보낸 돈 ↔ 받은 세금계산서(정산 시작 달 ~ 이번 달 · 바로빌 가져오기 줄) → ② 고른 달 공급사마다 →
//    ③ 그 달 통장 출금(어디에 보낸 돈인지 정하기) → ④ 그 달 받은 세금계산서(짝 없음/전체) → ⑤ 대조 규칙·처음 준비 안내
//  · 서버 GET /baljuora/admin/tax-invoices/reconcile?month(읽기만 — 응답 months·bySupplier) · POST …/sync · …/decide · …/barobill-url
//    (services/purchase-reconcile.ts · 규칙 packages/shared/src/purchase-reconcile.ts '3) 월별 · 공급사별'). 주소 ?month=YYYY-MM · ?supplier=공급사
//  · 실시간: 화면을 열 때 · 열어 둔 채 5분마다 · 다시 이 탭을 볼 때 새로 읽고, 바로빌에서 30분 넘게 가져오지 않았으면 한 번 저절로 가져옴(매일 아침 8시에도)
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, CalendarRange, ChevronLeft, ChevronRight, ExternalLink, FileSearch, Landmark, ListChecks, Loader2, RefreshCw, Store, X } from "lucide-react";
import { toast } from "sonner";
import {
  RECONCILE_INVOICE_STATUS_LABELS,
  type PurchaseReconcileView,
  type ReconcileMonthRow,
  type ReconcileSupplierRow,
  type ReconcileSyncState,
  type ReconcileWithdrawalRow
} from "@repo/shared/purchase-reconcile";
import { nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { ListPager, ListPageSize, useListPaging } from "@/components/list-paging";
import {
  DecideModal,
  InvoiceState,
  RECONCILE_API,
  StatusIcon,
  SupplierInvoiceItem,
  SyncBar,
  WithdrawalItem,
  dayText,
  gapOf,
  reconcileAttention,
  reconcileRowKind,
  useBarobillOpener,
  type DecideValue,
  type ReconcileRowKind
} from "./purchase-reconcile-parts";
import { jsonInit, monthLabel, readData, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";
import { TixListHead, TixSectionHead } from "./tax-invoice-section";
import "./sales-admin.css";
import "./tax-invoice.css";
import "./tax-invoice-sections.css";
import "./purchase-reconcile.css";

/** 열어 둔 채로 새로 읽는 간격 · 다시 볼 때 새로 읽는 최소 간격 · 저절로 가져오기를 다시 하지 않는 시간 */
const REFRESH_MS = 5 * 60_000;
const REVISIT_MS = 60_000;
const AUTO_SYNC_GAP_MS = 10 * 60_000;

type Filter = "todo" | "all" | ReconcileRowKind;

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "todo", label: "확인할 것" },
  { key: "all", label: "전체" },
  { key: "missing", label: "미발행" },
  { key: "unknown", label: "확인 필요" },
  { key: "partial", label: "금액 다름" },
  { key: "waiting", label: "기다리는 중" },
  { key: "received", label: "맞음" },
  { key: "ignored", label: "공급사 지급 아님" }
];

const isMonth = (value: string | null): value is string => Boolean(value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value));

/** 출금이 이 공급사와 관계있는지(받는 공급사 · 대량이체 안 지급) */
function touches(row: ReconcileWithdrawalRow, supplier: string) {
  return row.supplierName === supplier || row.payouts.some((payout) => payout.supplierName === supplier) || row.shares.some((share) => share.supplierName === supplier);
}

/** 금액 칸: 휴대폰에서만 보이는 이름 + 금액 + 작은 글씨 */
function Cell({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <span className={`prc-cell${className ? ` ${className}` : ""}`}><i className="prc-label">{label}</i>{children}</span>;
}

/** 차이 칸 — none = 견줄 돈이 없음(보낸 돈·받은 세금계산서 모두 0) */
function GapCell({ diff, label = "차이", none = false }: { diff: number; label?: string; none?: boolean }) {
  if (none) {
    return <Cell label={label} className="prc-gap is-none"><b>–</b><small>견줄 돈 없음</small></Cell>;
  }
  const gap = gapOf(diff);
  return (
    <Cell label={label} className={`prc-gap is-${gap.tone}`}>
      <b>{gap.sign}</b>
      <small>{gap.tone === "same" ? "같음" : gap.tone === "minus" ? "덜 받음" : "더 받음"}</small>
    </Cell>
  );
}

/** 달·공급사 줄의 확인할 것 칩(없으면 '모두 맞음' · 보낸 돈이 없으면 '출금 없음') */
function FlagChips({ row, unknown, withoutBank }: { row: Pick<ReconcileMonthRow, "sent" | "statuses">; unknown?: number; withoutBank?: number }) {
  const chips: Array<{ key: string; tone: string; text: string }> = [];
  if (row.statuses.missing.count > 0) chips.push({ key: "missing", tone: "missing", text: `미발행 ${row.statuses.missing.count}` });
  if (unknown) chips.push({ key: "unknown", tone: "unknown", text: `확인 필요 ${unknown}` });
  if (row.statuses.partial.count > 0) chips.push({ key: "partial", tone: "partial", text: `금액 다름 ${row.statuses.partial.count}` });
  if (row.statuses.waiting.count > 0) chips.push({ key: "waiting", tone: "waiting", text: `기다리는 중 ${row.statuses.waiting.count}` });
  if (withoutBank) chips.push({ key: "bank", tone: "bank", text: `통장에 없는 지급 ${withoutBank}` });
  if (chips.length === 0) chips.push(row.sent.count > 0 ? { key: "ok", tone: "received", text: "모두 맞음" } : { key: "none", tone: "none", text: "보낸 돈 없음" });
  return <span className="prc-flags">{chips.map((chip) => <em key={chip.key} className={`prc-flag is-${chip.tone}`}>{chip.text}</em>)}</span>;
}

function MonthTable({ months, month, thisMonth, onPick }: { months: ReconcileMonthRow[]; month: string; thisMonth: string; onPick: (month: string) => void }) {
  const total = months.reduce((sum, row) => ({
    withdrawals: sum.withdrawals + row.withdrawals.count,
    sent: sum.sent + row.sent.amount,
    sentCount: sum.sentCount + row.sent.count,
    received: sum.received + row.received,
    missing: sum.missing + row.statuses.missing.count,
    unknown: sum.unknown + row.unknown.count
  }), { withdrawals: 0, sent: 0, sentCount: 0, received: 0, missing: 0, unknown: 0 });
  return (
    <div className="prc-table prc-months" role="group" aria-label="달마다 보낸 돈과 받은 세금계산서">
      <div className="prc-head" aria-hidden="true"><span>달</span><span>공급사에 보낸 돈</span><span>받은 세금계산서</span><span>차이</span><span>확인할 것</span></div>
      <ol className="prc-rows">
        {months.map((row) => (
          <li key={row.month}>
            <button type="button" className={`prc-row${row.month === month ? " is-on" : ""}${row.statuses.missing.count > 0 ? " has-missing" : ""}`} aria-pressed={row.month === month} onClick={() => onPick(row.month)}>
              <span className="prc-name">
                <b>{monthLabel(row.month)}</b>
                {row.month === thisMonth && <em className="tix-month-live">진행 중</em>}
                <small>통장 출금 {row.withdrawals.count.toLocaleString("ko-KR")}건 · {won(row.withdrawals.amount)}</small>
              </span>
              <Cell label="공급사에 보낸 돈"><b>{won(row.sent.amount)}</b><small>{row.sent.count.toLocaleString("ko-KR")}건</small></Cell>
              <Cell label="받은 세금계산서"><b>{won(row.received)}</b>{row.manual > 0 ? <small>직접 확인 {won(row.manual)} 포함</small> : <small>보낸 돈과 맞춘 것</small>}</Cell>
              <GapCell diff={row.diff} none={row.sent.count === 0 && row.received === 0} />
              <FlagChips row={row} unknown={row.unknown.count} withoutBank={row.payoutsWithoutBank.count} />
            </button>
          </li>
        ))}
      </ol>
      <div className="prc-row is-total">
        <span className="prc-name"><b>모든 달</b><small>통장 출금 {total.withdrawals.toLocaleString("ko-KR")}건</small></span>
        <Cell label="공급사에 보낸 돈"><b>{won(total.sent)}</b><small>{total.sentCount.toLocaleString("ko-KR")}건</small></Cell>
        <Cell label="받은 세금계산서"><b>{won(total.received)}</b></Cell>
        <GapCell diff={total.received - total.sent} none={total.sentCount === 0 && total.received === 0} />
        <span className="prc-flags">
          {total.missing > 0 && <em className="prc-flag is-missing">미발행 {total.missing}</em>}
          {total.unknown > 0 && <em className="prc-flag is-unknown">확인 필요 {total.unknown}</em>}
          {total.missing === 0 && total.unknown === 0 && <em className="prc-flag is-received">밀린 것 없음</em>}
        </span>
      </div>
    </div>
  );
}

function supplierNote(row: ReconcileSupplierRow) {
  if (!row.status) {
    if (row.payoutsWithoutBank.count > 0) return "통장에서 못 찾은 지급만 있어요";
    if (row.invoices.count > 0) return "세금계산서만 받았어요";
    return "이 달 보낸 돈 없음";
  }
  if (row.status === "missing") return row.deadline ? `${dayText(row.deadline)} 기한이 지났어요` : "기한이 지났어요";
  if (row.status === "partial") return "받은 금액이 달라요";
  if (row.status === "waiting") return row.deadline ? `${dayText(row.deadline)}까지 받아야 해요` : "기다리는 중";
  return row.manual > 0 ? `모두 받음 · 직접 확인 ${won(row.manual)}` : "모두 받음";
}

function SupplierTable({ rows, selected, onPick }: { rows: ReconcileSupplierRow[]; selected: string | null; onPick: (name: string) => void }) {
  const paging = useListPaging(rows, "purchase-reconcile-suppliers");
  return (
    <div className="tix-list" ref={paging.listRef}>
      <TixListHead title="공급사마다" note={`${rows.length.toLocaleString("ko-KR")}곳`}>
        <ListPageSize paging={paging} label="페이지당 공급사 수" className="tix-page-size" />
      </TixListHead>
      <div className="prc-table prc-suppliers" role="group" aria-label="공급사마다 보낸 돈과 받은 세금계산서">
        <div className="prc-head" aria-hidden="true"><span>공급사</span><span>보낸 돈</span><span>받은 세금계산서</span><span>차이</span><span>세금계산서</span></div>
        <ol className="prc-rows">
          {paging.shown.map((row) => (
            <li key={row.supplierName}>
              <button type="button" className={`prc-row${selected === row.supplierName ? " is-on" : ""}${row.status ? ` is-${row.status}` : " is-none"}`} aria-pressed={selected === row.supplierName} onClick={() => onPick(row.supplierName)}>
                <span className="prc-name">
                  <b>{row.supplierName}</b>
                  {row.invoices.unmatched.count > 0 && <small className="is-warn">짝 없는 세금계산서 {row.invoices.unmatched.count}장 · {won(row.invoices.unmatched.amount)}</small>}
                  {row.payoutsWithoutBank.count > 0 && <small>통장에서 못 찾은 지급 {row.payoutsWithoutBank.count}건 · {won(row.payoutsWithoutBank.amount)}</small>}
                  {row.noBusinessNumber && <small className="is-warn">사업자등록번호 없음 — 세금계산서를 찾을 수 없어요</small>}
                </span>
                <Cell label="보낸 돈"><b>{won(row.sent.amount)}</b><small>출금 {row.sent.count.toLocaleString("ko-KR")}건</small></Cell>
                <Cell label="받은 세금계산서"><b>{won(row.received)}</b><small>{row.invoices.count > 0 ? `이 달 작성 ${row.invoices.count}장` : "이 달 작성 없음"}</small></Cell>
                <GapCell diff={row.diff} none={row.status === null} />
                <span className={`prc-state is-${row.status ?? "none"}`}>
                  {row.status ? <em className={`trc-chip is-${row.status}`}><StatusIcon status={row.status} />{RECONCILE_INVOICE_STATUS_LABELS[row.status]}</em> : <em className="trc-chip is-none">보낸 돈 없음</em>}
                  <small>{supplierNote(row)}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <ListPager paging={paging} label="공급사 쪽" unit="곳" className="tix-pager" />
    </div>
  );
}

export function PurchaseReconcileAdmin() {
  const [params, setParams] = useSearchParams();
  const thisMonth = seoulDateKey().slice(0, 7);
  const monthParam = params.get("month");
  const month = isMonth(monthParam) && monthParam <= thisMonth ? monthParam : thisMonth;
  const supplier = params.get("supplier")?.trim() || null;
  const [view, setView] = useState<PurchaseReconcileView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [invoiceMode, setInvoiceMode] = useState<"unmatched" | "all" | null>(null);
  const [deciding, setDeciding] = useState<ReconcileWithdrawalRow | null>(null);
  const [busy, setBusy] = useState("");
  const { opening, open: openBarobill } = useBarobillOpener();
  const requestRef = useRef(0);
  const syncingRef = useRef(false);
  const lastLoadRef = useRef(0);
  const lastAutoSyncRef = useRef(0);
  const withdrawalsRef = useRef<HTMLElement>(null);

  const setParam = (changes: Record<string, string | null>) => {
    const copy = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) copy.delete(key);
      else copy.set(key, value);
    }
    setParams(copy, { replace: true });
  };
  const pickMonth = (next: string) => {
    setFilter(null);
    setInvoiceMode(null);
    setParam({ month: next === thisMonth ? null : next, supplier: null });
  };
  const pickSupplier = (name: string | null) => {
    setFilter(null);
    setInvoiceMode(null);
    setParam({ supplier: name });
    if (name) {
      window.setTimeout(() => {
        const target = withdrawalsRef.current;
        if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start", behavior: "smooth" });
      }, 0);
    }
  };

  const load = useCallback(async (quiet = false) => {
    const request = ++requestRef.current;
    if (!quiet) setLoading(true);
    try {
      const next = await readData<PurchaseReconcileView>(await apiFetch(`${RECONCILE_API}?month=${month}`, { silent: true }));
      if (request !== requestRef.current) return;
      lastLoadRef.current = Date.now();
      setView(next);
      setError("");
    } catch (failure) {
      if (request !== requestRef.current) return;
      setError(failure instanceof Error ? failure.message : "출금 대조를 읽지 못했어요.");
    } finally {
      // 조용히 새로 읽기(5분마다)가 달 바꾸기와 겹쳐도 '새로 읽기' 버튼이 돌기만 하지 않게 — 화면에 쓰는 결과만 마지막 요청으로
      if (!quiet) setLoading(false);
    }
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  const runSync = useCallback(async (trigger: "admin" | "view") => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const state = await readData<ReconcileSyncState>(await apiFetch(`${RECONCILE_API}/sync`, { ...jsonInit("POST", { trigger }), silent: true }));
      if (trigger === "admin") {
        const bankBad = Boolean(state.bank && !state.bank.ok);
        const invoicesBad = Boolean(state.invoices && !state.invoices.ok);
        const what = bankBad && invoicesBad ? "통장 출금·홈택스 매입 세금계산서를" : bankBad ? "통장 출금을" : invoicesBad ? "홈택스 매입 세금계산서를" : "";
        if (what) toast.error(`${what} 가져오지 못했어요. 맨 위 가져오기 줄의 안내를 확인해 주세요.`);
        else toast.success(`통장 출금 ${(state.bank?.rows ?? 0).toLocaleString("ko-KR")}건 · 세금계산서 ${(state.invoices?.rows ?? 0).toLocaleString("ko-KR")}장을 가져와 대조했어요.`);
      }
      await load(true);
    } catch (failure) {
      if (trigger === "admin") toast.error(failure instanceof Error ? failure.message : "바로빌에서 가져오지 못했어요.");
      await load(true);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [load]);

  // 30분 넘게 바로빌에서 가져오지 않았으면 저절로 한 번(열어 둔 채 새로 읽을 때도 — 10분 안에 다시 하지는 않음)
  useEffect(() => {
    if (!view?.stale || syncingRef.current || Date.now() - lastAutoSyncRef.current < AUTO_SYNC_GAP_MS) return;
    lastAutoSyncRef.current = Date.now();
    void runSync("view");
  }, [view, runSync]);

  // 실시간: 열어 둔 채 5분마다 · 다른 탭·앱에 갔다가 돌아오면 새로 읽음(화면이 보일 때만)
  useEffect(() => {
    const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
    const timer = window.setInterval(() => { if (visible()) void load(true); }, REFRESH_MS);
    const onVisible = () => { if (visible() && Date.now() - lastLoadRef.current > REVISIT_MS) void load(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const decide = async (row: ReconcileWithdrawalRow, value: DecideValue) => {
    setBusy(row.id);
    try {
      const result = await readData<{ remembered: boolean; autoConfirmed: number }>(await apiFetch(`${RECONCILE_API}/decide`, jsonInit("POST", { id: row.id, ...value })));
      toast.success(value.decision === "clear"
        ? (value.remember ? "같은 받는 분 규칙을 풀었어요. 다시 저절로 대조해요." : "원래대로 되돌렸어요. 다시 저절로 대조해요.")
        : value.decision === "ignore"
          ? `공급사 지급이 아닌 출금으로 정했어요${result.remembered ? " — 같은 받는 분의 다음 출금도 빼요" : ""}.`
          : `${value.supplierName}에 보낸 돈으로 정했어요${result.remembered ? " — 같은 받는 분의 다음 출금도 이 공급사로" : ""}.`);
      setDeciding(null);
      await load(true);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "저장하지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  // 고른 달 자료(달을 바꾼 뒤 새 응답이 오기 전에는 그 달 칸을 '읽는 중'으로)
  const monthView = view && view.month === month ? view : null;
  const months = view?.months ?? [];
  const oldest = months.length > 0 ? months[months.length - 1].month : null;
  const monthRow = months.find((row) => row.month === month) ?? null;
  const supplierRows = monthView?.bySupplier ?? [];
  const pickedRow = supplier ? supplierRows.find((row) => row.supplierName === supplier) ?? null : null;

  const rows = useMemo(() => {
    const all = monthView?.withdrawals ?? [];
    return supplier ? all.filter((row) => touches(row, supplier)) : all;
  }, [monthView, supplier]);
  const counts = useMemo(() => {
    const result: Record<Filter, number> = { todo: 0, all: rows.length, missing: 0, unknown: 0, partial: 0, waiting: 0, received: 0, ignored: 0 };
    for (const row of rows) {
      result[reconcileRowKind(row)] += 1;
      if (reconcileAttention(row)) result.todo += 1;
    }
    return result;
  }, [rows]);
  const shownFilter: Filter = filter ?? (counts.todo > 0 ? "todo" : "all");
  const shownRows = useMemo(() => rows.filter((row) => (shownFilter === "all" ? true : shownFilter === "todo" ? reconcileAttention(row) !== null : reconcileRowKind(row) === shownFilter)), [rows, shownFilter]);
  const paging = useListPaging(shownRows, "purchase-reconcile-withdrawals");
  const { resetPage } = paging;
  useEffect(() => { resetPage(); }, [month, supplier, shownFilter, resetPage]);

  const withoutBank = useMemo(() => (monthView?.payoutsWithoutBank ?? []).filter((payout) => !supplier || payout.supplierName === supplier), [monthView, supplier]);
  const invoices = useMemo(() => (monthView?.supplierInvoices ?? []).filter((item) => !supplier || item.supplierName === supplier), [monthView, supplier]);
  const unmatchedCount = invoices.filter((item) => !item.linked).length;
  const shownInvoiceMode = invoiceMode ?? (unmatchedCount > 0 ? "unmatched" : "all");
  const shownInvoices = useMemo(() => (shownInvoiceMode === "all" ? invoices : invoices.filter((item) => !item.linked)), [invoices, shownInvoiceMode]);
  const invoicePaging = useListPaging(shownInvoices, "purchase-reconcile-invoices");
  const resetInvoicePage = invoicePaging.resetPage;
  useEffect(() => { resetInvoicePage(); }, [month, supplier, shownInvoiceMode, resetInvoicePage]);

  const allMissing = months.reduce((sum, row) => ({ count: sum.count + row.statuses.missing.count, amount: sum.amount + row.statuses.missing.amount }), { count: 0, amount: 0 });
  const allUnknown = months.reduce((sum, row) => ({ count: sum.count + row.unknown.count, amount: sum.amount + row.unknown.amount }), { count: 0, amount: 0 });

  const heading = (
    <div className="admin-page-heading">
      <div>
        <span>WITHDRAWAL CHECK</span>
        <h1>출금 대조</h1>
        <p>하나은행 통장에서 <b>공급사(매입처)에 보낸 돈</b>과 공급사가 보낸 <b>세금계산서(면세는 계산서)</b>를 달마다 맞춰 봐요. 바로빌이 통장 출금과 홈택스 매입 세금계산서를 가져와 저절로 대조해요.</p>
      </div>
      <div className="tix-month-box">
        <div className="sa-month" role="group" aria-label="볼 달">
          <button type="button" onClick={() => pickMonth(nextMonthKey(month, -1))} aria-label="이전 달" disabled={Boolean(oldest && month <= oldest)}><ChevronLeft size={17} /></button>
          <strong>{monthLabel(month)}{month === thisMonth ? <em className="tix-month-live">진행 중</em> : null}</strong>
          <button type="button" onClick={() => pickMonth(nextMonthKey(month, 1))} aria-label="다음 달" disabled={month >= thisMonth}><ChevronRight size={17} /></button>
        </div>
        <div className="tix-month-quick" role="group" aria-label="달 바로 가기">
          <button type="button" className={month === nextMonthKey(thisMonth, -1) ? "is-on" : ""} onClick={() => pickMonth(nextMonthKey(thisMonth, -1))} aria-pressed={month === nextMonthKey(thisMonth, -1)} disabled={Boolean(oldest && nextMonthKey(thisMonth, -1) < oldest)}>지난달</button>
          <button type="button" className={month === thisMonth ? "is-on" : ""} onClick={() => pickMonth(thisMonth)} aria-pressed={month === thisMonth}>이번 달 · 진행 중</button>
        </div>
      </div>
    </div>
  );

  if (view && !view.ready) {
    return (
      <div className="sa-page tix-page prc-page">
        {heading}
        <section className="admin-card tix-sec" data-sec="months" aria-label="출금 대조">
          <TixSectionHead icon={CalendarRange} tag="월별" title="달마다 보낸 돈 ↔ 받은 세금계산서" />
          <p className="sa-notice"><AlertTriangle size={15} aria-hidden="true" /><span>운영 배포 뒤에 쓸 수 있어요(출금 대조 표가 아직 이 DB에 없음).</span></p>
        </section>
      </div>
    );
  }

  return (
    <div className="sa-page tix-page prc-page">
      {heading}
      {error && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}

      {/* ① 달마다 */}
      <section className="admin-card tix-sec prc-sec" data-sec="months" aria-label="달마다 보낸 돈과 받은 세금계산서">
        <TixSectionHead
          icon={CalendarRange}
          tag="월별"
          eyebrow="통장 출금 금액 = 받은 세금계산서 금액"
          title="달마다 공급사에 보낸 돈 ↔ 받은 세금계산서"
          description={<>출금한 달마다 <b>공급사에 보낸 돈</b>과 그 돈에 맞춘 <b>세금계산서 금액</b>을 견줘요. 차이가 <b>−</b>면 그만큼 아직 못 받은 거예요. 달을 누르면 아래에 그 달 공급사·출금이 보여요.</>}
          aside={view ? (
            <dl className="tix-kpis">
              <div className={allMissing.count > 0 ? "prc-kpi-warn" : ""}>
                <dt>미발행(모든 달)</dt>
                <dd>{allMissing.count.toLocaleString("ko-KR")}건 · {won(allMissing.amount)}</dd>
                <small>기한이 지났는데 세금계산서가 안 옴</small>
              </div>
              <div className={allUnknown.count > 0 ? "prc-kpi-unknown" : ""}>
                <dt>확인 필요(모든 달)</dt>
                <dd>{allUnknown.count.toLocaleString("ko-KR")}건 · {won(allUnknown.amount)}</dd>
                <small>어디에 보낸 돈인지 정해 주세요</small>
              </div>
            </dl>
          ) : null}
        />
        {view && <SyncBar view={view} syncing={syncing} onSync={() => void runSync("admin")} onOpen={(page) => void openBarobill(page)} opening={opening} />}
        {!view && !error ? (
          <p className="tig-loading"><Loader2 size={16} className="tix-spin" aria-hidden="true" /> 통장 출금·세금계산서 대조를 읽는 중…</p>
        ) : view ? (
          <MonthTable months={months} month={month} thisMonth={thisMonth} onPick={pickMonth} />
        ) : null}
        {view && !view.hasBankData && (
          <p className="trc-hint">아직 가져온 통장 출금이 없어요. 바로빌 계좌조회에 하나은행 계좌를 등록하면 매일 아침과 '지금 가져오기' 때 출금을 가져와요(맨 아래 안내).</p>
        )}
      </section>

      {/* ② 고른 달 공급사마다 */}
      <section className="admin-card tix-sec prc-sec" data-sec="suppliers" aria-label={`${monthLabel(month)} 공급사마다 보낸 돈과 받은 세금계산서`}>
        <TixSectionHead
          icon={Store}
          tag="공급사별"
          eyebrow={monthLabel(month)}
          title={`${monthLabel(month)} 공급사(매입처)마다 보낸 돈 ↔ 받은 세금계산서`}
          description={<>공급사를 누르면 아래 통장 출금·세금계산서가 그 공급사 것만 보여요. 미발행·금액 다름이 먼저 와요.</>}
          aside={monthRow ? (
            <dl className="tix-kpis">
              <div>
                <dt>공급사에 보낸 돈</dt>
                <dd>{won(monthRow.sent.amount)}</dd>
                <small>출금 {monthRow.sent.count.toLocaleString("ko-KR")}건</small>
              </div>
              <div className={monthRow.diff < 0 ? "prc-kpi-warn" : ""}>
                <dt>받은 세금계산서</dt>
                <dd>{won(monthRow.received)}</dd>
                <small>차이 {gapOf(monthRow.diff).sign}</small>
              </div>
            </dl>
          ) : null}
        />
        {!monthView ? (
          <p className="tig-loading"><Loader2 size={16} className="tix-spin" aria-hidden="true" /> {monthLabel(month)}을 읽는 중…</p>
        ) : supplierRows.length === 0 ? (
          <div className="tig-empty"><Store size={22} aria-hidden="true" /><span>{monthLabel(month)}에 공급사에 보낸 출금·받은 세금계산서가 없어요.</span></div>
        ) : (
          <SupplierTable rows={supplierRows} selected={supplier} onPick={(name) => pickSupplier(supplier === name ? null : name)} />
        )}
        {monthRow && (monthRow.unknown.count > 0 || monthRow.ignored.count > 0) && (
          <p className="trc-hint">
            {monthRow.unknown.count > 0 && <><b>확인 필요 출금 {monthRow.unknown.count.toLocaleString("ko-KR")}건 · {won(monthRow.unknown.amount)}</b>은 어느 공급사에 보낸 돈인지 몰라 위 표에 없어요 — 아래에서 정하면 들어가요. </>}
            {monthRow.ignored.count > 0 && <>공급사 지급이 아닌 출금 {monthRow.ignored.count.toLocaleString("ko-KR")}건 · {won(monthRow.ignored.amount)}은 대조하지 않아요.</>}
          </p>
        )}
      </section>

      {/* ③ 그 달 통장 출금 */}
      <section ref={withdrawalsRef} className="admin-card tix-sec trc-panel prc-sec" data-sec="reconcile" aria-label={`${monthLabel(month)} 통장 출금`}>
        <TixSectionHead
          icon={Landmark}
          tag="출금"
          eyebrow={supplier ? `${monthLabel(month)} · ${supplier}` : monthLabel(month)}
          title={supplier ? `${supplier}에 보낸 통장 출금` : `${monthLabel(month)} 통장 출금`}
          description={<>출금마다 <b>어느 공급사에 보낸 돈인지</b>(받는 분 이름·예금주·금액) 찾고, 그 공급사가 홈택스로 보낸 세금계산서와 맞춰요. 기한(공급한 달 다음 달 10일)이 지나도 안 온 것은 <b>미발행</b>이에요.</>}
        />
        {supplier && (
          <div className="prc-picked">
            <span><Store size={15} aria-hidden="true" /><b>{supplier}</b>만 보는 중{pickedRow ? ` · 보낸 돈 ${won(pickedRow.sent.amount)} · 세금계산서 ${won(pickedRow.received)} · 차이 ${gapOf(pickedRow.diff).sign}` : ""}</span>
            <button type="button" className="outline-button" onClick={() => pickSupplier(null)}><X size={14} aria-hidden="true" /> 모든 공급사 보기</button>
          </div>
        )}
        {!monthView ? (
          <p className="tig-loading"><Loader2 size={16} className="tix-spin" aria-hidden="true" /> {monthLabel(month)} 통장 출금을 읽는 중…</p>
        ) : rows.length === 0 ? (
          <div className="tig-empty trc-empty">
            <Landmark size={22} aria-hidden="true" />
            <span>{supplier ? `${monthLabel(month)}에 ${supplier}에 보낸 출금이 없어요.` : monthView.hasBankData ? `${monthLabel(month)}에 가져온 통장 출금이 없어요.` : "아직 가져온 통장 출금이 없어요."}</span>
          </div>
        ) : (
          <div className="tix-list" ref={paging.listRef}>
            <TixListHead title={shownFilter === "todo" ? "확인할 출금" : "통장 출금"} note={`${shownRows.length.toLocaleString("ko-KR")}건`}>
              <ListPageSize paging={paging} label="페이지당 출금 수" className="tix-page-size" />
            </TixListHead>
            <div className="trc-filters" role="group" aria-label="통장 출금 거르기">
              {FILTERS.filter((item) => item.key === "all" || item.key === "todo" || counts[item.key] > 0).map((item) => (
                <button key={item.key} type="button" className={`trc-filter is-${item.key}${shownFilter === item.key ? " is-on" : ""}`} aria-pressed={shownFilter === item.key} onClick={() => setFilter(item.key)}>
                  {item.label} <b>{counts[item.key].toLocaleString("ko-KR")}</b>
                </button>
              ))}
            </div>
            {shownRows.length === 0 ? (
              <div className="tig-empty trc-empty"><Landmark size={22} aria-hidden="true" /><span>{shownFilter === "todo" ? "확인할 출금이 없어요 — 모두 맞았어요." : "이 거르기에 맞는 출금이 없어요."}</span></div>
            ) : (
              <ul className="trc-list">
                {paging.shown.map((row) => <WithdrawalItem key={row.id} row={row} busy={busy === row.id} onDecide={setDeciding} focusSupplier={supplier} />)}
              </ul>
            )}
            <ListPager paging={paging} label="통장 출금 쪽" unit="건" className="tix-pager" />
          </div>
        )}
        {monthView && withoutBank.length > 0 && (
          <div className="tix-list">
            <TixListHead title="통장 출금에서 못 찾은 지급" note={`${withoutBank.length.toLocaleString("ko-KR")}건`} />
            <p className="trc-hint">공급사 정산에서 지급 완료(입금 기록)로 적었는데 가져온 통장 출금에서 같은 금액·날짜를 찾지 못했어요. 다른 계좌에서 보냈거나 입금 기록의 금액·날짜가 다를 수 있어요. 세금계산서는 그대로 맞춰 봐요.</p>
            <ul className="trc-list">
              {withoutBank.map((payout) => (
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
      </section>

      {/* ④ 그 달 받은 세금계산서 */}
      <section className="admin-card tix-sec prc-sec" data-sec="invoices" aria-label={`${monthLabel(month)} 받은 공급사 세금계산서`}>
        <TixSectionHead
          icon={FileSearch}
          tag="받음"
          eyebrow={supplier ? `${monthLabel(month)} · ${supplier}` : `${monthLabel(month)} · 작성일자 기준`}
          title={supplier ? `${supplier}가 보낸 세금계산서` : `${monthLabel(month)} 받은 공급사 세금계산서`}
          description={<>홈택스 매입 세금계산서·계산서 중 공급사 관리에 있는 사업자가 보낸 것이에요. <b>짝 없음</b>은 맞는 출금·지급을 찾지 못한 것(금액이 다르거나 아직 지급 기록이 없음)이에요.</>}
        />
        {!monthView ? (
          <p className="tig-loading"><Loader2 size={16} className="tix-spin" aria-hidden="true" /> 세금계산서를 읽는 중…</p>
        ) : invoices.length === 0 ? (
          <div className="tig-empty"><FileSearch size={22} aria-hidden="true" /><span>{monthLabel(month)}에 받은 공급사 세금계산서가 없어요.</span></div>
        ) : (
          <div className="tix-list" ref={invoicePaging.listRef}>
            <TixListHead title={shownInvoiceMode === "unmatched" ? "짝을 못 찾은 세금계산서" : "받은 세금계산서"} note={`${shownInvoices.length.toLocaleString("ko-KR")}장`}>
              <ListPageSize paging={invoicePaging} label="페이지당 세금계산서 수" className="tix-page-size" />
            </TixListHead>
            <div className="trc-filters" role="group" aria-label="받은 세금계산서 거르기">
              <button type="button" className={`trc-filter is-partial${shownInvoiceMode === "unmatched" ? " is-on" : ""}`} aria-pressed={shownInvoiceMode === "unmatched"} onClick={() => setInvoiceMode("unmatched")}>짝 없음 <b>{unmatchedCount.toLocaleString("ko-KR")}</b></button>
              <button type="button" className={`trc-filter is-all${shownInvoiceMode === "all" ? " is-on" : ""}`} aria-pressed={shownInvoiceMode === "all"} onClick={() => setInvoiceMode("all")}>전체 <b>{invoices.length.toLocaleString("ko-KR")}</b></button>
            </div>
            {shownInvoices.length === 0 ? (
              <div className="tig-empty"><FileSearch size={22} aria-hidden="true" /><span>짝을 못 찾은 세금계산서가 없어요 — 모두 출금·지급과 맞았어요.</span></div>
            ) : (
              <ul className="trc-list">
                {invoicePaging.shown.map((item) => <SupplierInvoiceItem key={item.key} item={item} />)}
              </ul>
            )}
            <ListPager paging={invoicePaging} label="받은 세금계산서 쪽" unit="장" className="tix-pager" />
          </div>
        )}
        {monthView && monthView.otherInvoices.count > 0 && !supplier && (
          <p className="trc-hint">공급사가 아닌 곳에서 받은 세금계산서 {monthView.otherInvoices.count.toLocaleString("ko-KR")}장 · {won(monthView.otherInvoices.amount)}은 공급사 관리에 없는 사업자라 대조하지 않아요(통신비·임대료 등).</p>
        )}
      </section>

      {/* ⑤ 안내 */}
      <section className="admin-card sa-howto tix-sec tix-howto" data-sec="howto">
        <TixSectionHead icon={ListChecks} tag="안내" title="이렇게 맞춰요" description="통장 출금 → 공급사 → 공급사 지급 기록 → 세금계산서 순서로 저절로 짝을 지어요." />
        <ol>
          <li><b>가져오기</b>: 바로빌이 하나은행 출금과 홈택스 매입 세금계산서·계산서를 매일 아침 8시에 가져와요. 이 화면을 열 때·열어 둔 채로도 30분이 지났으면 저절로 다시 가져오고, '지금 가져오기'로 바로 가져올 수 있어요.</li>
          <li><b>출금 → 공급사</b>: 받는 분 글자에 공급사 이름·정산 계좌 예금주·대표자 이름이 있으면 그 공급사예요. 모르면 <b>확인 필요</b> — '어디에 보낸 돈인지 정하기'로 공급사를 고르거나 공급사 지급이 아니라고 정해요(같은 받는 분은 다음부터 저절로).</li>
          <li><b>공급사 → 지급 기록</b>: 공급사 정산의 지급(입금 기록)과 금액(±10원)·날짜(±7일)가 맞으면 짝이에요. 여러 공급사에 한 번에 보낸 <b>대량이체</b>는 지급 금액 합으로 찾고, 지급 기록이 없으면 통장 출금 금액을 받을 세금계산서로 봐요.</li>
          <li><b>지급 → 세금계산서</b>: 공급사 사업자등록번호로 받은 세금계산서 중 승인번호 · 금액이 같은 한 장 · 과세 + 면세 두 장 합 · 같은 달 합계 순서로 맞춰요. 기한은 <b>공급한 달 다음 달 10일</b>이에요(입금일 + 7일이 더 늦으면 그날).</li>
          <li><b>달마다·공급사마다 숫자</b>: 출금한 달로 세요. 대량이체는 공급사마다 지급 금액만큼 나누고, 여러 지급이 같이 쓰는 세금계산서는 지급 금액 비율로 나눠 한 장을 두 번 세지 않아요. 직접 '발행 확인'한 지급은 받을 금액을 받은 것으로 세요.</li>
          <li>운영 서버에서는 홈택스 세금계산서와 맞은 지급의 <b>물품 대금 세금계산서</b>를 저절로 '발행 확인'해요(<Link to="/admin/taxInvoices?tab=purchase">세금계산서 › 매입처</Link>의 물품 대금 칸 · 공급사 센터).</li>
        </ol>
        {view && (
          <div className="tig-foot trc-foot">
            <small>처음 한 번 준비: 바로빌 <b>계좌조회</b>에 공급사에 보낼 때 쓰는 하나은행 계좌를 등록하고(하나은행 <b>빠른조회</b> 등록 필요), 바로빌 <b>홈택스 매입매출 조회</b>를 신청해요(홈택스 '전자세금계산서 전용' 부서사용자 아이디). 둘 다 바로빌 월정액 서비스예요. 바로빌 아이디는 <Link to="/admin/taxInvoices">세금계산서 메뉴</Link>의 '바로빌 연결' 칸에서 넣어요.</small>
            <span className="trc-foot-actions">
              <button type="button" className="outline-button" onClick={() => void openBarobill("bank")} disabled={opening !== null || !view.barobill.ready}>{opening === "bank" ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 바로빌에서 계좌 등록</button>
              <button type="button" className="outline-button" onClick={() => void openBarobill("hometax")} disabled={opening !== null || !view.barobill.ready}>{opening === "hometax" ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <ExternalLink size={14} aria-hidden="true" />} 홈택스 매입 조회 신청</button>
              <button type="button" className="outline-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "tix-spin" : ""} aria-hidden="true" /> 새로 읽기</button>
            </span>
          </div>
        )}
      </section>

      {deciding && view && (
        <DecideModal
          row={deciding}
          suppliers={view.suppliers}
          busy={busy === deciding.id}
          onClose={() => setDeciding(null)}
          onSubmit={(value) => void decide(deciding, value)}
        />
      )}
    </div>
  );
}
