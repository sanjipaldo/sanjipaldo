// 관리자 > 공급사·입점 > 입/출금 계좌 조회(/admin/bankAccount). 2026-12-15 관리자 요청("바로빌 기능에 입/출금 계좌조회가 있으니 DB센터에도
// 발주오라 정산 관리 > 입/출금 계좌 조회와 똑같이 메뉴를 만들어, 버튼을 누르면 실시간으로 조회 — 직원이 입금 내역·돈이 들어왔는지 확인할 때마다
// 은행에 접속할 수 없어서").
//  · 위: 숫자 카드 3개(전체 · 입금 · 출금 — 누르면 그 구분) · 계좌마다 최근 잔액·바로빌 수집주기
//  · 한 판: 기간(날짜 두 칸 + 오늘 · 일주일 · 15일 · 한 달) · 구분(전체 · 입금 · 출금) · 검색(보낸 분·받는 분 · 거래 내용 · 메모 · 금액) · 조회 →
//    표(입/출금 일시 · 구분 · 내 계좌 · 보낸 분·받는 분 · 거래 내용 · 금액 · 잔액 · 메모) · 20개씩 · 엑셀(CSV) 받기
//  · 메모는 줄에서 바로 고침(바로빌 입출금내역 메모 — 바로빌 화면에도 같이 보임, 100자)
//  · 서버 GET /baljuora/admin/bank-account?from&to&fresh=1(조회 버튼) · POST …/memo · POST …/barobill-url {log|manage}
//    (services/bank-account-log.ts · 규칙 packages/shared/src/bank-account-log.ts — DB에 저장하지 않고 바로빌에서 바로 읽음)
//  · 실시간: 화면을 열 때 · 열어 둔 채 3분마다 · 다시 이 탭을 볼 때(1분 지났으면) 새로 읽음. 가장 새 내역은 바로빌이 은행에서 마지막으로
//    모은 때까지(수집주기 10분이면 10분마다).
//  · 주소 ?period=today|half|month(일주일은 주소 없음) 또는 ?from&to · ?dir=in|out
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Check, CircleHelp, Download, ExternalLink, Info, Landmark, Loader2, Pencil, RefreshCw, Search, X } from "lucide-react";
import { toast } from "sonner";
import {
  BANK_LOG_DEFAULT_PRESET,
  BANK_LOG_FILTERS,
  BANK_LOG_FILTER_LABELS,
  BANK_LOG_MAX_DAYS,
  BANK_LOG_MEMO_MAX,
  BANK_LOG_PRESETS,
  bankAccountLabel,
  bankCollectCycleText,
  bankLogCsv,
  bankLogDirectionText,
  bankLogInFilter,
  bankLogMatches,
  bankLogPresetOf,
  bankLogPresetRange,
  bankLogRangeProblem,
  bankLogTotals,
  type BankLogAccount,
  type BankLogFilter,
  type BankLogMemoResult,
  type BankLogPreset,
  type BankLogRow,
  type BankLogView
} from "@repo/shared/bank-account-log";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { ListPageSize, ListPager, useListPaging } from "@/components/list-paging";
import { jsonInit, readData } from "./sales-admin-shared";
import "./sales-admin.css";
import "./bank-account.css";

export const BANK_ACCOUNT_API = "/baljuora/admin/bank-account";
/** 열어 둔 채로 새로 읽는 간격 · 다른 탭에 갔다 오면 새로 읽는 최소 간격 · 날짜 칸을 고친 뒤 읽기까지 */
const REFRESH_MS = 3 * 60_000;
const REVISIT_MS = 60_000;
const DATE_APPLY_MS = 600;
const PAGE_SIZE = 20;

type Range = { from: string; to: string };
const DAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

/** "2026-12-14" → "12.14 (월)" */
export function bankDayText(date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return `${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))} (${DAY_NAMES[day] ?? ""})`;
}

const amountText = (value: number) => Math.round(value).toLocaleString("ko-KR");
const signedWon = (row: Pick<BankLogRow, "direction" | "amount">) => `${row.direction === "out" ? "−" : row.direction === "in" ? "+" : ""}${amountText(row.amount)}원`;

/** "2026-12-14T09:30:00" → "12.14 09:30" */
function stampShort(value: string | null) {
  if (!value) return "";
  const [date, time = ""] = value.split("T");
  return `${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))} ${time.slice(0, 5)}`;
}

/** 서버가 바로빌에서 읽은 때(ISO) → "오후 3:12:05" */
function fetchedText(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "Asia/Seoul" });
}

function rangeFromParams(params: URLSearchParams, today: string): Range {
  const period = params.get("period");
  if (period && BANK_LOG_PRESETS.some((item) => item.key === period)) return bankLogPresetRange(period as BankLogPreset, today);
  const from = params.get("from");
  const to = params.get("to");
  if (from && to && !bankLogRangeProblem(from, to, today)) return { from, to };
  return bankLogPresetRange(BANK_LOG_DEFAULT_PRESET, today);
}

/** 엑셀(CSV — 맨 앞 BOM으로 한글이 깨지지 않게) 받기 — 지금 보이는 거르기 그대로(쪽 나누기 전 전부) */
function downloadCsv(rows: BankLogRow[], accounts: BankLogAccount[], range: Range) {
  const blob = new Blob([`\uFEFF${bankLogCsv(rows, accounts)}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `입출금내역_${range.from}_${range.to}.csv`;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 바로빌 화면(입출금내역 · 계좌 관리) — 60초 안에 열어야 해서 빈 창을 먼저 열고 주소를 받으면 옮김 */
function useBarobillPage() {
  const [opening, setOpening] = useState<"log" | "manage" | null>(null);
  const open = async (page: "log" | "manage") => {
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
      const result = await readData<{ url: string }>(await apiFetch(`${BANK_ACCOUNT_API}/barobill-url`, { ...jsonInit("POST", { page }), silent: true }));
      if (win && !win.closed) {
        try {
          win.opener = null;
        } catch {
          // 무시
        }
        win.location.href = result.url;
      } else {
        toast(page === "log" ? "바로빌 입출금내역 화면이 준비됐어요." : "바로빌 계좌 관리 화면이 준비됐어요.", {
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

export function BankAccountAdmin() {
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState<Range>(() => rangeFromParams(params, seoulDateKey()));
  const [draft, setDraft] = useState<Range>(range);
  const dirParam = params.get("dir");
  const [filter, setFilterState] = useState<BankLogFilter>(dirParam === "in" || dirParam === "out" ? dirParam : "all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<BankLogView | null>(null);
  const [loading, setLoading] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const loadedAt = useRef(0);
  const rangeRef = useRef(range);
  const barobill = useBarobillPage();

  const load = useCallback(async (next: Range, freshRead = false) => {
    const id = ++seq.current;
    setLoading(true);
    setFresh(freshRead);
    try {
      const query = new URLSearchParams({ from: next.from, to: next.to });
      if (freshRead) query.set("fresh", "1");
      const data = await readData<BankLogView>(await apiFetch(`${BANK_ACCOUNT_API}?${query.toString()}`, { silent: true }));
      if (id !== seq.current) return;
      setView(data);
      setError(null);
      loadedAt.current = Date.now();
    } catch (failure) {
      if (id !== seq.current) return;
      setError(failure instanceof Error ? failure.message : "입출금 내역을 읽지 못했어요.");
    } finally {
      if (id === seq.current) {
        setLoading(false);
        setFresh(false);
      }
    }
  }, []);

  /** 기간을 정하고 읽기(주소도 같이 — 빠른 기간이면 이름만 남겨 다음 날 열어도 그 기간) */
  const apply = useCallback((next: Range, freshRead = false) => {
    rangeRef.current = next;
    setRange(next);
    setDraft(next);
    void load(next, freshRead);
    setParams((prev) => {
      const nextParams = new URLSearchParams(prev);
      const preset = bankLogPresetOf(next.from, next.to, seoulDateKey());
      nextParams.delete("from");
      nextParams.delete("to");
      nextParams.delete("period");
      if (preset && preset !== BANK_LOG_DEFAULT_PRESET) nextParams.set("period", preset);
      else if (!preset) {
        nextParams.set("from", next.from);
        nextParams.set("to", next.to);
      }
      return nextParams;
    }, { replace: true });
  }, [load, setParams]);

  // 처음 열 때 한 번
  useEffect(() => {
    void load(rangeRef.current);
  }, [load]);

  // 열어 둔 채 3분마다 · 다시 이 탭을 볼 때(1분 지났으면) 새로 읽기
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(rangeRef.current);
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt.current > REVISIT_MS) void load(rangeRef.current);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const today = seoulDateKey();
  const draftProblem = bankLogRangeProblem(draft.from, draft.to, today);
  const draftChanged = draft.from !== range.from || draft.to !== range.to;

  // 날짜 칸을 고치면 맞는 기간일 때 잠시 뒤 읽음(조회를 누르지 않아도)
  useEffect(() => {
    if (!draftChanged || draftProblem) return;
    const timer = window.setTimeout(() => apply(draft), DATE_APPLY_MS);
    return () => window.clearTimeout(timer);
  }, [apply, draft, draftChanged, draftProblem]);

  const setFilter = (next: BankLogFilter) => {
    setFilterState(next);
    setParams((prev) => {
      const nextParams = new URLSearchParams(prev);
      if (next === "all") nextParams.delete("dir");
      else nextParams.set("dir", next);
      return nextParams;
    }, { replace: true });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draftChanged) {
      if (draftProblem) {
        toast.error(draftProblem);
        return;
      }
      apply(draft, true);
      return;
    }
    void load(range, true);
  };

  const rows = useMemo(() => view?.rows ?? [], [view]);
  const accounts = useMemo(() => view?.accounts ?? [], [view]);
  const accountByKey = useMemo(() => new Map(accounts.map((account) => [account.key, account])), [accounts]);
  const matched = useMemo(() => rows.filter((row) => bankLogMatches(row, query)), [rows, query]);
  const shown = useMemo(() => matched.filter((row) => bankLogInFilter(row, filter)), [matched, filter]);
  const totals = useMemo(() => bankLogTotals(matched), [matched]);
  const paging = useListPaging(shown, "bank-account-log", 200, PAGE_SIZE);
  const { resetPage } = paging;
  useEffect(() => resetPage(), [resetPage, filter, query, range]);

  const onMemoSaved = useCallback((id: string, memo: string) => {
    setView((current) => (current ? { ...current, rows: current.rows.map((row) => (row.id === id ? { ...row, memo } : row)) } : current));
  }, []);

  const preset = bankLogPresetOf(range.from, range.to, today);
  const ready = view?.barobill.ready ?? true;
  const cycles = Array.from(new Set(accounts.map((account) => bankCollectCycleText(account.cycle)).filter((text): text is string => Boolean(text))));
  const firstLoad = !view && loading;

  const heading = (
    <div className="admin-page-heading bka-heading">
      <div>
        <span>BANK ACCOUNT</span>
        <h1>입/출금 계좌 조회</h1>
        <p>통장에 <b>들어온 돈·나간 돈</b>을 은행에 접속하지 않고 확인해요. 바로빌 계좌조회가 은행에서 모아 둔 내역을 <b>조회</b>를 누를 때 바로 읽어 와요.</p>
      </div>
      <div className="bka-sync">
        <div className="bka-sync-actions">
          <button type="button" className="outline-button" onClick={() => void barobill.open("log")} disabled={Boolean(barobill.opening) || !ready}>
            {barobill.opening === "log" ? <Loader2 size={15} className="bka-spin" aria-hidden="true" /> : <ExternalLink size={15} aria-hidden="true" />} 바로빌에서 보기
          </button>
          <button type="button" className="outline-button" onClick={() => void barobill.open("manage")} disabled={Boolean(barobill.opening) || !ready}>
            {barobill.opening === "manage" ? <Loader2 size={15} className="bka-spin" aria-hidden="true" /> : <Landmark size={15} aria-hidden="true" />} 계좌 관리
          </button>
        </div>
        <small>
          {loading && fresh ? "바로빌에서 읽는 중…" : view?.fetchedAt ? `마지막 조회 ${fetchedText(view.fetchedAt)}${view.cached ? " · 방금 읽은 결과" : ""}` : loading ? "바로빌에서 읽는 중…" : "아직 조회하지 않았어요"}
          {view?.env === "test" ? <em>바로빌 시험 서버</em> : null}
        </small>
      </div>
    </div>
  );

  return (
    <div className="sa-page bka-page">
      {heading}

      {view && !view.barobill.ready && (
        <p className="bka-notice"><AlertTriangle size={15} aria-hidden="true" /><span>바로빌 연결이 필요해요: {view.barobill.problem} <Link to="/admin/taxInvoices">세금계산서 메뉴 › 바로빌 연결</Link></span></p>
      )}
      {error && <p className="bka-notice"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {view?.error && <p className="bka-notice"><AlertTriangle size={15} aria-hidden="true" /><span>{view.error}</span></p>}
      {view?.partial && <p className="bka-notice"><AlertTriangle size={15} aria-hidden="true" /><span>바로빌이 늦게 답해 최근 것부터 {rows.length.toLocaleString("ko-KR")}건만 읽었어요. 기간을 줄이거나 조회를 다시 눌러 주세요.</span></p>}
      {view && !view.partial && view.truncated && <p className="bka-notice is-info"><Info size={15} aria-hidden="true" /><span>최근 {rows.length.toLocaleString("ko-KR")}건만 보여요(이 기간 모두 {view.total.toLocaleString("ko-KR")}건) — 기간을 줄여 보세요.</span></p>}

      {/* 숫자 카드 — 누르면 그 구분 */}
      <div className="bka-cards">
        <button type="button" className={`bka-card is-all${filter === "all" ? " is-on" : ""}`} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
          <span>전체</span>
          <strong>{view ? `${totals.count.toLocaleString("ko-KR")}건` : "–"}</strong>
          <small>{view ? `입금 ${totals.inCount.toLocaleString("ko-KR")}건 · 출금 ${totals.outCount.toLocaleString("ko-KR")}건` : "이 기간 입금·출금"}</small>
        </button>
        <button type="button" className={`bka-card is-in${filter === "in" ? " is-on" : ""}${view && totals.inCount === 0 ? " is-zero" : ""}`} aria-pressed={filter === "in"} onClick={() => setFilter("in")}>
          <span>입금 · {totals.inCount.toLocaleString("ko-KR")}건</span>
          <strong>{view ? `+${amountText(totals.inAmount)}원` : "–"}</strong>
          <small>들어온 돈</small>
        </button>
        <button type="button" className={`bka-card is-out${filter === "out" ? " is-on" : ""}${view && totals.outCount === 0 ? " is-zero" : ""}`} aria-pressed={filter === "out"} onClick={() => setFilter("out")}>
          <span>출금 · {totals.outCount.toLocaleString("ko-KR")}건</span>
          <strong>{view ? `−${amountText(totals.outAmount)}원` : "–"}</strong>
          <small>나간 돈</small>
        </button>
      </div>

      {/* 계좌마다 최근 잔액 · 바로빌 수집주기 */}
      {accounts.length > 0 && (
        <ul className="bka-accounts" aria-label="조회한 계좌">
          {accounts.map((account) => (
            <li key={account.key} className={`bka-account${account.error ? " has-error" : ""}`}>
              <Landmark size={16} aria-hidden="true" />
              <span className="bka-account-name"><b>{account.bankName || "계좌"} {account.tail}</b>{account.alias ? <>{" "}<small>{account.alias}</small></> : null}</span>
              <span className="bka-account-balance">
                {account.balance !== null ? <><small>최근 잔액</small> <b>{amountText(account.balance)}원</b> <small>{stampShort(account.balanceAt)} 기준</small></> : <small>이 기간 거래 없음</small>}
              </span>
              {account.error
                ? <small className="bka-account-error">{account.error}</small>
                : bankCollectCycleText(account.cycle) ? <small className="bka-account-cycle">바로빌이 {bankCollectCycleText(account.cycle)}마다 은행에서 가져와요</small> : null}
            </li>
          ))}
        </ul>
      )}

      {/* 한 판: 기간 · 구분 · 검색 · 조회 → 표 → 쪽 */}
      <section className="admin-card bka-board" aria-label="입출금 내역">
        <form className="bka-filters" onSubmit={submit}>
          <div className="bka-period">
            <span className="bka-label">기간</span>
            <div className="bka-dates">
              <input type="date" value={draft.from} max={today} onChange={(event) => setDraft((current) => ({ ...current, from: event.target.value }))} aria-label="시작일" />
              <span aria-hidden="true">~</span>
              <input type="date" value={draft.to} max={today} onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))} aria-label="끝날" />
            </div>
            <div className="bka-presets" role="group" aria-label="빠른 기간">
              {BANK_LOG_PRESETS.map((item) => (
                <button key={item.key} type="button" aria-pressed={!draftChanged && preset === item.key} onClick={() => apply(bankLogPresetRange(item.key, today))}>{item.label}</button>
              ))}
            </div>
          </div>
          {draftChanged && draftProblem && <p className="bka-date-problem">{draftProblem}</p>}
          <div className="bka-row">
            <div className="bka-direction" role="radiogroup" aria-label="구분">
              <span className="bka-label" aria-hidden="true">구분</span>
              {BANK_LOG_FILTERS.map((item) => (
                <button key={item} type="button" role="radio" aria-checked={filter === item} className={`is-${item}`} onClick={() => setFilter(item)} onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                  event.preventDefault();
                  const index = BANK_LOG_FILTERS.indexOf(item);
                  const next = BANK_LOG_FILTERS[(index + (event.key === "ArrowRight" ? 1 : BANK_LOG_FILTERS.length - 1)) % BANK_LOG_FILTERS.length];
                  setFilter(next);
                  (event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`button.is-${next}`))?.focus();
                }} tabIndex={filter === item ? 0 : -1}>{BANK_LOG_FILTER_LABELS[item]}</button>
              ))}
            </div>
            <label className="bka-search">
              <Search size={16} aria-hidden="true" />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="보낸 분·받는 분, 거래 내용, 메모, 금액" aria-label="입출금 검색" maxLength={60} />
            </label>
            <button type="submit" className="primary-action bka-submit" disabled={loading || !ready}>
              {loading && fresh ? <Loader2 size={15} className="bka-spin" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />} 조회
            </button>
          </div>
        </form>

        <div className="bka-toolbar">
          <p className="bka-count">
            {view ? <>{BANK_LOG_FILTER_LABELS[filter]} <b>{shown.length.toLocaleString("ko-KR")}건</b>{query ? <small> · 검색 “{query}”</small> : null}<small> · {bankDayText(range.from)} ~ {bankDayText(range.to)}</small></> : null}
            {cycles.length > 0 && <small className="bka-count-cycle"> · 바로빌 수집 {cycles.join("·")}마다</small>}
          </p>
          <div className="bka-toolbar-actions">
            <button type="button" className="outline-button bka-excel" onClick={() => downloadCsv(shown, accounts, range)} disabled={shown.length === 0}>
              <Download size={15} aria-hidden="true" /> 엑셀 받기
            </button>
            <ListPageSize paging={paging} label="입출금 내역" className="bka-page-size" />
          </div>
        </div>

        <div className="bka-table" ref={paging.listRef} id="bka-table">
          <div className="bka-thead" aria-hidden="true">
            <span>입/출금 일시</span><span>구분</span><span>내 계좌</span><span>보낸 분·받는 분</span><span>거래 내용</span><span>금액</span><span>잔액</span><span>메모</span>
          </div>
          {firstLoad ? (
            <p className="bka-loading"><Loader2 size={15} className="bka-spin" aria-hidden="true" /> 바로빌에서 입출금 내역을 읽는 중…</p>
          ) : shown.length === 0 ? (
            <div className="bka-empty">
              <CircleHelp size={22} aria-hidden="true" />
              <span>{!view ? "입출금 내역을 읽지 못했어요." : !ready ? "바로빌을 연결하면 입출금 내역이 보여요." : rows.length === 0 ? (accounts.length === 0 ? "조회할 계좌가 없어요." : "이 기간에 입출금 내역이 없어요.") : "찾는 내역이 없어요."}</span>
            </div>
          ) : (
            <ul className="bka-tbody">
              {paging.shown.map((row) => <BankLogLine key={row.id} row={row} account={accountByKey.get(row.account)} onMemoSaved={onMemoSaved} />)}
            </ul>
          )}
        </div>
        <ListPager paging={paging} label="입출금 내역 쪽" unit="건" className="bka-pager" />
      </section>

      <details className="bka-rules">
        <summary><Info size={15} aria-hidden="true" /> 알아 둘 것</summary>
        <ul>
          <li><b>얼마나 최신인지</b>: 바로빌 계좌조회가 은행에서 정한 주기(하나은행은 보통 10분)마다 내역을 모아 두고, 이 화면은 <b>조회</b>를 누를 때 그 내역을 바로 읽어요. 방금 들어온 돈은 다음 수집 뒤(최대 수집주기만큼 뒤)에 보여요.</li>
          <li><b>조회</b>를 누르면 바로빌에 다시 물어요. 화면을 열어 두면 3분마다 저절로 새로 읽어요(같은 기간을 1분 안에 다시 열면 방금 읽은 결과).</li>
          <li><b>메모</b>는 바로빌 입출금내역 메모로 저장돼 바로빌 화면에도 같이 보여요({BANK_LOG_MEMO_MAX}자까지).</li>
          <li>한 번에 {BANK_LOG_MAX_DAYS}일까지 조회할 수 있어요(바로빌 한도). 계좌번호 전체는 이 화면에 보이지 않아요(은행·끝 4자리·별칭만).</li>
          <li>공급사에 보낸 돈과 받은 세금계산서를 맞춰 보는 것은 <Link to="/admin/purchaseReconcile">출금 대조</Link> 메뉴예요. 발주오라의 ‘정산 반영 처리’·‘자동 매칭’은 발주오라에서 해요(이 화면은 보기·메모만).</li>
          <li>조회할 계좌를 더하거나 수집주기를 바꾸려면 위 <b>계좌 관리</b>(바로빌 화면)에서 해요.</li>
        </ul>
      </details>
    </div>
  );
}

function BankLogLine({ row, account, onMemoSaved }: { row: BankLogRow; account: BankLogAccount | undefined; onMemoSaved: (id: string, memo: string) => void }) {
  return (
    <li className={`bka-line is-${row.direction}`}>
      <span className="bka-c-when"><b>{bankDayText(row.date)}</b>{" "}<small>{row.time.slice(0, 5)}</small></span>
      <span className="bka-c-dir"><em className={`bka-chip is-${row.direction}`}>{bankLogDirectionText(row.direction)}</em></span>
      <span className="bka-c-account"><b>{account ? `${account.bankName || "계좌"} ${account.tail}` : "계좌"}</b>{account?.alias ? <>{" "}<small>{account.alias}</small></> : null}</span>
      <span className="bka-c-who"><b>{row.counterpart || "-"}</b></span>
      <span className="bka-c-detail">{row.detail ? <small>{row.detail}</small> : <small className="is-empty">-</small>}</span>
      <span className="bka-c-amount"><b>{signedWon(row)}</b></span>
      <span className="bka-c-balance">{row.balance !== null ? <><small className="bka-mobile-label">잔액</small> {amountText(row.balance)}원</> : "-"}</span>
      <MemoCell row={row} accountText={bankAccountLabel(account)} onSaved={onMemoSaved} />
    </li>
  );
}

function MemoCell({ row, accountText, onSaved }: { row: BankLogRow; accountText: string; onSaved: (id: string, memo: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.memo);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setText(row.memo);
  }, [editing, row.memo]);
  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const save = async () => {
    const memo = text.replace(/\s+/g, " ").trim();
    if (memo === row.memo) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      const result = await readData<BankLogMemoResult>(await apiFetch(`${BANK_ACCOUNT_API}/memo`, { ...jsonInit("POST", { account: row.account, ref: row.ref, memo }), silent: true }));
      onSaved(row.id, result.memo);
      setEditing(false);
      toast.success(memo ? "메모를 저장했어요" : "메모를 지웠어요", { description: "바로빌 입출금내역에도 같이 보여요." });
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "메모를 저장하지 못했어요.");
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <span className="bka-c-memo is-editing">
        <input
          ref={inputRef}
          value={text}
          maxLength={BANK_LOG_MEMO_MAX}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void save();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setEditing(false);
            }
          }}
          disabled={saving}
          placeholder="메모(예: 11월 정산 입금 확인)"
          aria-label={`${bankDayText(row.date)} ${row.time.slice(0, 5)} ${accountText} ${row.counterpart} 메모`}
        />
        <button type="button" className="bka-memo-save" onClick={() => void save()} disabled={saving} aria-label="메모 저장">
          {saving ? <Loader2 size={15} className="bka-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
        </button>
        <button type="button" className="bka-memo-cancel" onClick={() => setEditing(false)} disabled={saving} aria-label="메모 고치기 그만두기"><X size={15} aria-hidden="true" /></button>
      </span>
    );
  }
  return (
    <span className="bka-c-memo">
      <button type="button" className={`bka-memo${row.memo ? "" : " is-empty"}`} onClick={() => setEditing(true)} aria-label={row.memo ? `메모 고치기: ${row.memo}` : "메모 남기기"}>
        <span>{row.memo || "메모"}</span>
        <Pencil size={13} aria-hidden="true" />
      </button>
    </span>
  );
}
