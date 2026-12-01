// 관리자 > 공급사·입점 > 정산서 발송내역(2026-12-01 관리자 요청 "메일로 정산서를 보내면 그 내역을 어드민에서 — 몇 월 며칠에 어떤 정산서를
// 누구한테 보냈는지, 어떻게 보냈는지, 정산서 금액은 어떻게 보냈는지 — 누르면 팝업으로. 메뉴 '정산서 발송내역', 검색 · 날짜 지정").
// 서버: GET /api/settlement-mail/admin/history(목록) · /admin/history/:id(한 통) — services/settlement-mail-history.ts.
// 기간 빠른 고르기 · 직접 날짜 · 검색(공급사 · 받는 주소 · 제목 · 보낸 관리자) · 종류(정산서 · 판매 수수료 정산서) · 결과(보냄 · 실패) · 20통씩 쪽.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CalendarDays, CheckCircle2, Clock3, FileText, Inbox, MailCheck, Paperclip, RefreshCw, Search, Send, Store, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { addDays, monthRange, nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal, SheetPager } from "./admin-sheet-modal";
import { readData, won } from "./sales-admin-shared";
import "./settlement-mail-history.css";

type MailKind = "settlement" | "fee";
type MailStatus = "sent" | "failed";

export type HistoryRow = {
  id: string;
  sentAt: string;
  sentDate: string;
  mailKind: MailKind;
  supplierName: string;
  supplierId: string | null;
  toEmails: string[];
  subject: string;
  title: string;
  periodText: string;
  amount: number;
  status: MailStatus;
  error: string | null;
  trigger: "cron" | "admin";
  sentBy: string | null;
  resend: boolean;
  legacy: boolean;
  attachments: number;
  hasContent: boolean;
};

type HistoryFacet = { mailKind: MailKind; status: MailStatus; count: number; amount: number };

export type HistoryList = {
  ready: boolean;
  from: string | null;
  to: string | null;
  page: number;
  size: number;
  total: number;
  suppliers: number;
  facets: HistoryFacet[];
  rows: HistoryRow[];
  imported: { at: string; count: number } | null;
};

type HistoryPeriod = {
  kind: "monthly" | "weekly" | "daily" | "fee";
  period: string;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  type?: "commission" | "wholesale" | null;
  commissionRate?: number | null;
  goodsAmount?: number | null;
  shippingFee?: number | null;
  payoutAmount?: number | null;
  carry?: number | null;
  suggested?: number | null;
};

type HistoryDetail = HistoryRow & {
  fromAddress: string | null;
  transport: string | null;
  periods: HistoryPeriod[];
  details: Record<string, unknown>;
  attachmentNames: string[];
  html: string | null;
  text: string | null;
};

type Preset = "today" | "week" | "month" | "lastMonth" | "quarter" | "all" | "custom";
const PRESETS: Array<{ key: Preset; label: string }> = [
  { key: "today", label: "오늘" },
  { key: "week", label: "최근 7일" },
  { key: "month", label: "이번 달" },
  { key: "lastMonth", label: "지난달" },
  { key: "quarter", label: "최근 3개월" },
  { key: "all", label: "전체 기간" },
  { key: "custom", label: "날짜 지정" }
];
const PAGE_SIZE = 20;
const REPLY_TO = "cs.doogo@gmail.com";
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const CYCLE_LABEL: Record<HistoryPeriod["kind"], string> = { monthly: "월 정산", weekly: "주 정산", daily: "매일 정산", fee: "판매 수수료" };

/** 기간 빠른 고르기 → 보낸 날(한국 날짜) 범위. 전체 기간은 null */
export function historyRange(preset: Exclude<Preset, "custom">, today: string): { from: string | null; to: string | null } {
  if (preset === "today") return { from: today, to: today };
  if (preset === "week") return { from: addDays(today, -6), to: today };
  if (preset === "month") return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === "lastMonth") return monthRangeOf(nextMonthKey(today.slice(0, 7), -1));
  if (preset === "quarter") return { from: `${nextMonthKey(today.slice(0, 7), -2)}-01`, to: today };
  return { from: null, to: null };
}

function monthRangeOf(month: string) {
  const range = monthRange(month);
  return { from: range.start, to: range.end };
}

const seoulParts = (iso: string) => {
  const date = new Date(Date.parse(iso) + 9 * 3_600_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: WEEKDAYS[date.getUTCDay()], hour: date.getUTCHours(), minute: date.getUTCMinutes() };
};

/** "12월 1일 (화)" */
export function sentDayLabel(iso: string) {
  const parts = seoulParts(iso);
  return `${parts.month}월 ${parts.day}일 (${parts.weekday})`;
}

/** "오전 8:03" */
export function sentTimeLabel(iso: string) {
  const parts = seoulParts(iso);
  const noon = parts.hour >= 12;
  const hour = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
  return `${noon ? "오후" : "오전"} ${hour}:${String(parts.minute).padStart(2, "0")}`;
}

/** "2026년 12월 1일 (화) 오전 8:03" */
export function sentFullLabel(iso: string) {
  const parts = seoulParts(iso);
  return `${parts.year}년 ${sentDayLabel(iso)} ${sentTimeLabel(iso)}`;
}

/** "11월 23일(월)" */
function dateLabel(key: string) {
  const [, month, day] = key.split("-").map(Number);
  return `${month}월 ${day}일(${WEEKDAYS[new Date(`${key}T00:00:00Z`).getUTCDay()]})`;
}

/** 판매 기간: "11월 1일 ~ 11월 30일" · "11월 23일(월) ~ 11월 29일(일)" · "11월 30일(월)" */
function periodRangeText(period: HistoryPeriod) {
  if (period.kind === "monthly" || period.kind === "fee") {
    const month = Number(period.start.slice(5, 7));
    return `${month}월 1일 ~ ${month}월 ${Number(period.end.slice(8, 10))}일`;
  }
  if (period.start === period.end) return dateLabel(period.start);
  return `${dateLabel(period.start)} ~ ${dateLabel(period.end)}`;
}

/** 입금 예정일 · 입금 기간: "11월 30일(월)" · "12월 1~3일" */
function payoutText(period: HistoryPeriod) {
  if (period.payoutFrom === period.payoutTo) return dateLabel(period.payoutFrom);
  const [, month, day] = period.payoutFrom.split("-").map(Number);
  return `${month}월 ${day}~${Number(period.payoutTo.slice(8, 10))}일`;
}

function rangeLabel(from: string | null, to: string | null) {
  if (!from && !to) return "전체 기간";
  const short = (key: string) => `${Number(key.slice(5, 7))}월 ${Number(key.slice(8, 10))}일`;
  const year = (key: string) => key.slice(0, 4);
  if (from && to) {
    if (from === to) return `${year(from)}년 ${short(from)}`;
    return year(from) === year(to) ? `${year(from)}년 ${short(from)} ~ ${short(to)}` : `${year(from)}년 ${short(from)} ~ ${year(to)}년 ${short(to)}`;
  }
  return from ? `${year(from)}년 ${short(from)}부터` : `${year(to!)}년 ${short(to!)}까지`;
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
const kindName = (kind: MailKind) => (kind === "fee" ? "판매 수수료 정산서" : "정산서");
const howText = (row: Pick<HistoryRow, "trigger" | "sentBy">) => (row.trigger === "cron" ? "아침 8시 자동" : `관리자가 직접${row.sentBy ? ` · ${row.sentBy}` : ""}`);

function sum(facets: HistoryFacet[], test: (facet: HistoryFacet) => boolean, field: "count" | "amount") {
  return facets.filter(test).reduce((total, facet) => total + facet[field], 0);
}

export function SettlementMailHistoryAdmin() {
  const today = seoulDateKey();
  const [preset, setPreset] = useState<Preset>("quarter");
  const [custom, setCustom] = useState(() => ({ from: `${today.slice(0, 7)}-01`, to: today }));
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<"all" | MailKind>("all");
  const [status, setStatus] = useState<"all" | MailStatus>("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<HistoryList | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const request = useRef(0);
  const range = preset === "custom" ? custom : historyRange(preset, today);

  // 검색어는 0.3초 쉬면 찾음
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => { setPage(1); }, [range.from, range.to, search, kind, status]);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    const params = new URLSearchParams();
    if (range.from) params.set("from", range.from);
    if (range.to) params.set("to", range.to);
    if (search) params.set("q", search);
    if (kind !== "all") params.set("kind", kind);
    if (status !== "all") params.set("status", status);
    params.set("page", String(page));
    params.set("size", String(PAGE_SIZE));
    try {
      const result = await readData<HistoryList>(await apiFetch(`/settlement-mail/admin/history?${params.toString()}`, { silent: true }));
      if (id !== request.current) return;
      setData(result);
      setFailed(null);
      // 지운 뒤 쪽이 줄었으면 마지막 쪽으로
      const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
      if (page > pages && result.total > 0) setPage(pages);
    } catch (error) {
      if (id !== request.current) return;
      const message = error instanceof Error ? error.message : "정산서 발송내역을 불러오지 못했어요.";
      setFailed(message);
      toast.error(message);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [range.from, range.to, search, kind, status, page]);

  useEffect(() => { void load(); }, [load, stamp]);

  const facets = useMemo(() => data?.facets ?? [], [data]);
  const kindCount = (value: "all" | MailKind) => sum(facets, (facet) => (value === "all" || facet.mailKind === value) && (status === "all" || facet.status === status), "count");
  const statusCount = (value: "all" | MailStatus) => sum(facets, (facet) => (value === "all" || facet.status === value) && (kind === "all" || facet.mailKind === kind), "count");
  const stats = useMemo(() => ({
    sent: sum(facets, (facet) => facet.status === "sent", "count"),
    failed: sum(facets, (facet) => facet.status === "failed", "count"),
    settlementCount: sum(facets, (facet) => facet.status === "sent" && facet.mailKind === "settlement", "count"),
    settlementAmount: sum(facets, (facet) => facet.status === "sent" && facet.mailKind === "settlement", "amount"),
    feeCount: sum(facets, (facet) => facet.status === "sent" && facet.mailKind === "fee", "count"),
    feeAmount: sum(facets, (facet) => facet.status === "sent" && facet.mailKind === "fee", "amount")
  }), [facets]);
  const filtered = Boolean(search) || kind !== "all" || status !== "all";
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  return (
    <div className="smh-page">
      <div className="admin-page-heading">
        <div>
          <span>MAIL HISTORY</span>
          <h1>정산서 발송내역</h1>
          <p>공급사에게 메일로 보낸 정산서·판매 수수료 정산서를 날짜와 공급사로 찾아봐요. 줄을 누르면 보낸 메일과 금액 내역이 그대로 보여요.</p>
        </div>
        <div className="admin-heading-actions smh-heading-actions">
          <Link to="/admin/settlements" className="outline-button smh-settings-link"><Send size={15} aria-hidden="true" /> 자동 메일 · 공급사 정산</Link>
        </div>
      </div>

      <section className="admin-card smh-filters" aria-label="찾기">
        <div className="smh-period" role="group" aria-label="보낸 날">
          {PRESETS.map((item) => (
            <button key={item.key} type="button" className={preset === item.key ? "is-active" : ""} aria-pressed={preset === item.key} onClick={() => setPreset(item.key)}>{item.label}</button>
          ))}
        </div>
        <div className="smh-range">
          {preset === "custom" ? (
            <span className="smh-dates">
              <CalendarDays size={16} aria-hidden="true" />
              <input type="date" value={custom.from} max={custom.to} onChange={(event) => event.target.value && setCustom((value) => ({ ...value, from: event.target.value }))} aria-label="시작 날짜" />
              <span aria-hidden="true">~</span>
              <input type="date" value={custom.to} min={custom.from} max={today} onChange={(event) => event.target.value && setCustom((value) => ({ ...value, to: event.target.value }))} aria-label="끝 날짜" />
            </span>
          ) : (
            <span className="smh-range-label"><CalendarDays size={15} aria-hidden="true" /> {rangeLabel(range.from, range.to)}</span>
          )}
        </div>
        <div className="smh-search-row">
          <label className="smh-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="공급사 · 이메일 · 메일 제목으로 찾기" aria-label="공급사 · 이메일 · 메일 제목으로 찾기" maxLength={100} />
            {query && <button type="button" onClick={() => setQuery("")} aria-label="검색어 지우기"><X size={15} aria-hidden="true" /></button>}
          </label>
          <div className="smh-seg" role="group" aria-label="메일 종류">
            {(["all", "settlement", "fee"] as const).map((value) => (
              <button key={value} type="button" className={kind === value ? "is-active" : ""} aria-pressed={kind === value} onClick={() => setKind(value)}>
                {value === "all" ? "전체" : value === "settlement" ? "정산서" : "수수료 정산서"}<b>{data?.ready ? kindCount(value).toLocaleString("ko-KR") : ""}</b>
              </button>
            ))}
          </div>
          <div className="smh-seg" role="group" aria-label="결과">
            {(["all", "sent", "failed"] as const).map((value) => (
              <button key={value} type="button" className={`${status === value ? "is-active" : ""}${value === "failed" && statusCount("failed") > 0 ? " is-alert" : ""}`} aria-pressed={status === value} onClick={() => setStatus(value)}>
                {value === "all" ? "전체 결과" : value === "sent" ? "보냄" : "실패"}<b>{data?.ready ? statusCount(value).toLocaleString("ko-KR") : ""}</b>
              </button>
            ))}
          </div>
        </div>
      </section>

      {!data && loading ? (
        <div className="admin-loading inline"><div className="spinner" /><span>정산서 발송내역을 불러오는 중…</span></div>
      ) : !data ? (
        <section className="admin-card smh-empty">
          <AlertTriangle size={28} aria-hidden="true" />
          <strong>정산서 발송내역을 불러오지 못했어요.</strong>
          <p>{failed}</p>
          <button type="button" className="outline-button" onClick={() => setStamp((value) => value + 1)}><RefreshCw size={14} aria-hidden="true" /> 다시 불러오기</button>
        </section>
      ) : !data.ready ? (
        <section className="admin-card smh-empty">
          <MailCheck size={30} aria-hidden="true" />
          <strong>정산서 발송내역은 운영 배포가 끝난 뒤부터 쌓여요.</strong>
          <p>배포 뒤 이 화면을 처음 열면 지금까지 보낸 정산 메일 기록(보낸 때 · 받는 주소 · 금액)도 옮겨 와요. 그다음부터는 메일을 보낼 때마다 보낸 메일 그대로 남아요.</p>
        </section>
      ) : (
        <>
          <div className="smh-stats" aria-label="요약">
            <article>
              <span><Send size={15} aria-hidden="true" /> 보낸 메일</span>
              <strong>{stats.sent.toLocaleString("ko-KR")}<small>통</small></strong>
              <em className={stats.failed > 0 ? "is-alert" : ""}>{stats.failed > 0 ? `실패 ${stats.failed.toLocaleString("ko-KR")}통` : "실패 없음"}</em>
            </article>
            <article>
              <span><Store size={15} aria-hidden="true" /> 메일 받은 공급사</span>
              <strong>{data.suppliers.toLocaleString("ko-KR")}<small>곳</small></strong>
              <em>실패한 곳은 빼고 셌어요</em>
            </article>
            <article>
              <span><FileText size={15} aria-hidden="true" /> 정산서 입금 예정 합계</span>
              <strong className="is-money">{won(stats.settlementAmount)}</strong>
              <em>보낸 정산서 {stats.settlementCount.toLocaleString("ko-KR")}통</em>
            </article>
            <article>
              <span><MailCheck size={15} aria-hidden="true" /> 판매 수수료 청구 합계</span>
              <strong className="is-fee">{won(stats.feeAmount)}</strong>
              <em>보낸 수수료 정산서 {stats.feeCount.toLocaleString("ko-KR")}통</em>
            </article>
          </div>

          <section className={`admin-card smh-list-card${loading ? " is-loading" : ""}`} aria-label="보낸 메일 목록">
            <div className="smh-list-head">
              <h2>보낸 메일 <b>{data.total.toLocaleString("ko-KR")}통</b><span>{rangeLabel(data.from, data.to)}{search ? ` · '${search}'` : ""}</span></h2>
              <button type="button" className="outline-button" onClick={() => setStamp((value) => value + 1)} disabled={loading}><RefreshCw size={14} aria-hidden="true" className={loading ? "smh-spin" : ""} /> 새로고침</button>
            </div>
            {data.rows.length === 0 ? (
              <div className="smh-none">
                <Inbox size={28} aria-hidden="true" />
                <strong>{filtered ? "조건에 맞는 메일이 없어요." : "이 기간에 보낸 메일이 없어요."}</strong>
                <p>{filtered ? "검색어나 종류 · 결과 조건을 바꿔 보세요." : "주 정산은 월요일, 월 정산 · 판매 수수료 정산서는 매월 1~3일 아침 8시에 나가요."}</p>
                <div>
                  {filtered && <button type="button" className="outline-button" onClick={() => { setQuery(""); setSearch(""); setKind("all"); setStatus("all"); }}>조건 지우기</button>}
                  {preset !== "all" && <button type="button" className="outline-button" onClick={() => setPreset("all")}>전체 기간으로 보기</button>}
                </div>
              </div>
            ) : (
              <>
                <div className="smh-cols" aria-hidden="true">
                  <span>보낸 때</span><span>보낸 정산서</span><span>받은 공급사</span><span className="is-right">금액</span><span>보낸 방법</span><span>결과</span>
                </div>
                <ul className="smh-rows">
                  {data.rows.map((row) => <HistoryRowItem key={row.id} row={row} onOpen={() => setOpenId(row.id)} />)}
                </ul>
                <SheetPager page={data.page} pages={pages} total={data.total} size={data.size} onPage={setPage} label="통" />
              </>
            )}
            {data.imported && data.imported.count > 0 && (
              <p className="smh-imported"><Clock3 size={13} aria-hidden="true" /> 이 기능을 만들기 전에 보낸 메일 {data.imported.count.toLocaleString("ko-KR")}통은 정산 메일 기록에서 옮겨 와 '예전 기록'으로 보여요(메일 내용 없이 보낸 때 · 받는 주소 · 금액만).</p>
            )}
          </section>
        </>
      )}

      {openId && <HistoryDetailModal id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function HistoryRowItem({ row, onOpen }: { row: HistoryRow; onOpen: () => void }) {
  const firstEmail = row.toEmails[0] ?? null;
  return (
    <li>
      <button type="button" className={`smh-row is-${row.status} is-${row.mailKind}`} onClick={onOpen} aria-label={`${sentDayLabel(row.sentAt)} ${sentTimeLabel(row.sentAt)} ${row.supplierName} ${row.title} ${won(row.amount)} ${row.status === "sent" ? "보냄" : "실패"} — 자세히 보기`}>
        <span className="smh-when">
          <b>{sentDayLabel(row.sentAt)}</b>
          <small>{sentTimeLabel(row.sentAt)}</small>
        </span>
        <span className="smh-what">
          <i className={`smh-kind is-${row.mailKind}`}>{row.mailKind === "fee" ? "수수료 정산서" : "정산서"}</i>
          <b>{row.title}</b>
          <small>{row.periodText}</small>
        </span>
        <span className="smh-who">
          <b>{row.supplierName}</b>
          <small>{firstEmail ? <>{firstEmail}{row.toEmails.length > 1 ? ` 외 ${row.toEmails.length - 1}곳` : ""}</> : "받는 주소 기록 없음"}</small>
        </span>
        <span className="smh-amount">
          <b>{won(row.amount)}</b>
          <small>{row.mailKind === "fee" ? "입금 요청" : "입금 예정"}</small>
        </span>
        <span className="smh-how">
          <b>{howText(row)}</b>
          <small>
            {row.resend && <i className="smh-chip is-resend">다시 보냄</i>}
            {row.legacy ? <i className="smh-chip is-legacy">예전 기록</i> : row.attachments > 0 ? <i className="smh-chip"><Paperclip size={11} aria-hidden="true" /> 첨부 {row.attachments}개</i> : null}
          </small>
        </span>
        <span className="smh-result">
          {row.status === "sent"
            ? <i className="smh-status is-sent"><CheckCircle2 size={13} aria-hidden="true" /> 보냄</i>
            : <i className="smh-status is-failed"><XCircle size={13} aria-hidden="true" /> 실패</i>}
          {row.status === "failed" && row.error && <small>{row.error}</small>}
        </span>
        <span className="smh-open" aria-hidden="true">›</span>
      </button>
    </li>
  );
}

// ── 한 통 자세히(팝업) ───────────────────────────────────────────────────────
function withNewTabLinks(html: string) {
  // 메일 안 링크(정산서 다운로드 · 공급사 센터)는 새 창으로
  const base = '<base target="_blank">';
  return /<head[^>]*>/i.test(html) ? html.replace(/<head([^>]*)>/i, `<head$1>${base}`) : `${base}${html}`;
}

function HistoryDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [item, setItem] = useState<HistoryDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"mail" | "text">("mail");

  useEffect(() => {
    let alive = true;
    setItem(null);
    setError(null);
    void (async () => {
      try {
        const result = await readData<HistoryDetail>(await apiFetch(`/settlement-mail/admin/history/${encodeURIComponent(id)}`, { silent: true }));
        if (alive) setItem(result);
      } catch (failure) {
        if (alive) setError(failure instanceof Error ? failure.message : "발송내역을 불러오지 못했어요.");
      }
    })();
    return () => { alive = false; };
  }, [id]);

  const srcDoc = useMemo(() => (item?.html ? withNewTabLinks(item.html) : null), [item?.html]);

  return (
    <AdminSheetModal
      kicker={item ? `${kindName(item.mailKind)} · ${item.status === "sent" ? "보냄" : "보내지 못함"}` : "정산서 발송내역"}
      title={item ? `${item.supplierName} · ${item.title}` : "불러오는 중…"}
      description={item ? `${sentFullLabel(item.sentAt)}에 ${item.status === "sent" ? "보냈어요" : "보내려 했지만 보내지 못했어요"}` : undefined}
      onClose={onClose}
      wide
      className={`smh-modal${item?.mailKind === "fee" ? " is-fee" : ""}`}
      footer={<button type="button" className="outline-button" onClick={onClose}>닫기</button>}
    >
      {error ? (
        <div className="smh-modal-state"><AlertTriangle size={24} aria-hidden="true" /><strong>{error}</strong></div>
      ) : !item ? (
        <div className="admin-loading inline"><div className="spinner" /><span>보낸 메일을 불러오는 중…</span></div>
      ) : (
        <div className="smh-detail">
          <div className="smh-detail-info">
            <section aria-label="보낸 내용">
              <h3>보낸 내용</h3>
              <dl className="smh-dl">
                <div><dt>보낸 때</dt><dd>{sentFullLabel(item.sentAt)}</dd></div>
                <div><dt>받는 사람</dt><dd>{item.supplierName}{item.toEmails.length > 0 ? <span className="smh-emails">{item.toEmails.map((email) => <span key={email}>{email}</span>)}</span> : <span className="smh-muted"> · 받는 주소 기록 없음</span>}</dd></div>
                <div><dt>보낸 주소</dt><dd>{item.fromAddress ?? (item.legacy ? REPLY_TO : "—")}<span className="smh-muted"> · 답장은 {REPLY_TO}로</span></dd></div>
                {item.subject && <div><dt>제목</dt><dd>{item.subject}</dd></div>}
                <div><dt>보낸 방법</dt><dd>{item.trigger === "cron" ? "정산일 아침 8시 자동 메일" : `관리자가 직접 보냄${item.sentBy ? ` (${item.sentBy})` : ""}`}{item.resend ? " · 다시 보냄" : ""}{(num(item.details.attempt) ?? 1) > 1 ? ` · ${num(item.details.attempt)}번째 시도` : ""}</dd></div>
                <div><dt>첨부</dt><dd>{attachmentText(item)}</dd></div>
                <div><dt>결과</dt><dd className={item.status === "sent" ? "is-sent" : "is-failed"}>{item.status === "sent" ? "보냄 — 메일 서버가 받았어요" : `보내지 못함${item.error ? ` — ${item.error}` : ""}`}</dd></div>
              </dl>
            </section>
            <section aria-label="금액">
              <h3>{item.mailKind === "fee" ? "청구 금액" : "정산 금액"} <b>{won(item.amount)}</b></h3>
              {item.mailKind === "fee" ? <FeeAmounts item={item} /> : <SettlementAmounts item={item} />}
            </section>
            {item.legacy && (
              <p className="smh-legacy-note"><Clock3 size={14} aria-hidden="true" /> 이 기능을 만들기 전에 보낸 메일이라 메일 내용과 금액 내역은 남아 있지 않아요. 보낸 때 · 받는 주소 · 금액만 정산 메일 기록에서 옮겨 왔어요.</p>
            )}
          </div>
          <section className="smh-detail-mail" aria-label="보낸 메일">
            <div className="smh-mail-head">
              <h3>보낸 메일</h3>
              {item.html && item.text && (
                <div className="smh-seg is-small" role="tablist" aria-label="메일 보기">
                  <button type="button" role="tab" aria-selected={view === "mail"} className={view === "mail" ? "is-active" : ""} onClick={() => setView("mail")}>메일 화면</button>
                  <button type="button" role="tab" aria-selected={view === "text"} className={view === "text" ? "is-active" : ""} onClick={() => setView("text")}>글자로 보기</button>
                </div>
              )}
            </div>
            {srcDoc && view === "mail" ? (
              <iframe title={`${item.supplierName}에게 보낸 메일`} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={srcDoc} />
            ) : item.text ? (
              <pre className="smh-text">{item.text}</pre>
            ) : (
              <div className="smh-mail-none"><Inbox size={24} aria-hidden="true" /><p>메일 내용이 남아 있지 않아요.</p></div>
            )}
          </section>
        </div>
      )}
    </AdminSheetModal>
  );
}

/** 긴 파일 이름은 _ 뒤에서 줄을 바꿈 */
function breakable(name: string) {
  return name.split("_").map((part, index, parts) => <span key={index}>{part}{index < parts.length - 1 ? <>_<wbr /></> : null}</span>);
}

function attachmentText(item: HistoryDetail) {
  if (item.attachmentNames.length > 0) {
    return <span className="smh-files">{item.attachmentNames.map((name) => <span key={name}><i className={/\.xlsx$/i.test(name) ? "is-xlsx" : "is-pdf"}>{/\.xlsx$/i.test(name) ? "엑셀" : "PDF"}</i><span>{breakable(name)}</span></span>)}</span>;
  }
  if (item.legacy) return "기록 없음";
  if (item.mailKind === "fee") return "없음(수수료 정산서는 파일을 붙이지 않아요)";
  return item.details.attachmentsMissing ? "없음(거래명세서를 만들지 못해 본문에 안내했어요)" : "없음";
}

function Row({ label, value, strong = false, note }: { label: string; value: string; strong?: boolean; note?: string | null }) {
  return (
    <div className={strong ? "is-strong" : ""}>
      <dt>{label}</dt>
      <dd>{value}{note && <small>{note}</small>}</dd>
    </div>
  );
}

function SettlementAmounts({ item }: { item: HistoryDetail }) {
  const details = item.details;
  const products = Array.isArray(details.products) ? (details.products as Array<{ name?: unknown; quantity?: unknown; amount?: unknown }>) : [];
  const productCount = num(details.productCount) ?? products.length;
  const orders = num(details.orders);
  const expires = text(details.downloadExpiresAt);
  return (
    <>
      {item.periods.map((period, index) => {
        const carry = num(period.carry) ?? 0;
        const goodsName = period.type === "wholesale" ? "공급 금액" : "판매 대금";
        return (
          <dl key={`${period.kind}|${period.period}`} className="smh-amounts">
            {item.periods.length > 1 && <p className="smh-amounts-title">{index + 1}. {CYCLE_LABEL[period.kind]} · {periodRangeText(period)}</p>}
            <Row label="판매 기간" value={`${periodRangeText(period)} · ${CYCLE_LABEL[period.kind]}`} />
            {period.type && <Row label="정산 방식" value={period.type === "wholesale" ? "일반 도매(매입)" : `판매수수료 ${num(period.commissionRate) ?? 10}%`} />}
            {num(period.goodsAmount) !== null && <Row label={goodsName} value={won(period.goodsAmount)} />}
            {num(period.shippingFee) !== null && <Row label="배송비" value={won(period.shippingFee)} />}
            {num(period.payoutAmount) !== null && <Row label="정산 금액" value={won(period.payoutAmount)} note={num(period.goodsAmount) !== null ? `${goodsName} + 배송비` : null} />}
            {carry !== 0 && <Row label="지난 정산 차액" value={`${carry > 0 ? "−" : "+"}${won(Math.abs(carry))}`} note={carry > 0 ? "지난번에 더 보낸 금액을 빼고" : "지난번에 덜 보낸 금액을 더해"} />}
            <Row label="입금 예정 금액" value={won(period.suggested)} strong />
            <Row label="입금 예정일" value={payoutText(period)} />
          </dl>
        );
      })}
      {item.periods.length > 1 && <p className="smh-total">입금 예정 합계 <b>{won(item.amount)}</b></p>}
      {!item.legacy && (
        <dl className="smh-amounts is-sub">
          {orders !== null && orders > 0 && <Row label="판매 요약" value={`주문 ${orders.toLocaleString("ko-KR")}건 · 판매 ${(num(details.quantity) ?? 0).toLocaleString("ko-KR")}개 · 반품 ${(num(details.returnQuantity) ?? 0).toLocaleString("ko-KR")}개`} />}
          {num(details.previousPayout) !== null && <Row label="지난 정산 금액" value={won(num(details.previousPayout))} />}
          {text(details.account) ? <Row label="입금 계좌" value={text(details.account)!} note="메일에도 계좌번호 끝 4자리만 적었어요" /> : <Row label="입금 계좌" value="등록 전(메일에 등록 안내)" />}
          {expires && <Row label="다운로드 링크" value={`${expires.slice(0, 4)}년 ${Number(expires.slice(5, 7))}월 ${Number(expires.slice(8, 10))}일까지`} note="메일의 '정산서 다운로드 받기'로 PDF · 엑셀" />}
        </dl>
      )}
      {products.length > 0 && (
        <div className="smh-products">
          <p>상품별 판매{productCount > products.length ? ` · ${productCount}개 중 위 ${products.length}개` : ""}</p>
          <ol>
            {products.map((product, index) => (
              <li key={`${String(product.name)}-${index}`}><span>{text(product.name) ?? "(상품명 없음)"}</span><b>{won(num(product.amount))}</b><small>{(num(product.quantity) ?? 0).toLocaleString("ko-KR")}개</small></li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

function FeeAmounts({ item }: { item: HistoryDetail }) {
  const details = item.details;
  const period = item.periods[0];
  const rate = num(details.commissionRate) ?? num(period?.commissionRate) ?? 10;
  const returnAmount = num(details.returnAmount) ?? 0;
  const vatIncluded = details.vatIncluded !== false;
  if (item.legacy || num(details.commission) === null) {
    return (
      <dl className="smh-amounts">
        {period && <Row label="판매 기간" value={periodRangeText(period)} />}
        <Row label="입금 요청 금액" value={won(item.amount)} strong />
        {period && <Row label="입금 기간" value={payoutText(period)} />}
      </dl>
    );
  }
  return (
    <dl className="smh-amounts">
      {period && <Row label="판매 기간" value={`${periodRangeText(period)} 판매분`} />}
      {num(details.saleAmount) !== null && <Row label="판매 금액" value={won(num(details.saleAmount))} />}
      {returnAmount > 0 && <Row label="반품" value={`−${won(returnAmount)}`} />}
      <Row label="판매 대금" value={won(num(details.netAmount))} note="배송비 제외" />
      <Row label="판매 수수료" value={won(num(details.commission))} note={`판매 대금 × ${rate}%`} />
      <Row label="세금계산서" value={`공급가액 ${won(num(details.supply))} + 부가세 ${won(num(details.tax))}`} note={vatIncluded ? "수수료에 부가세 포함" : "수수료 + 부가세 10%"} />
      <Row label="입금 요청 금액" value={won(num(details.total) ?? item.amount)} strong />
      {period && <Row label="입금 기간" value={payoutText(period)} />}
      {text(details.account) && <Row label="입금 계좌" value={text(details.account)!} note="(주) 두고홀딩스 계좌 — 메일에는 전체 번호" />}
    </dl>
  );
}
