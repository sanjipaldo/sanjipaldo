// 세금계산서 메뉴 '발행 기록'(2026-12-05 관리자 요청 "검색어 부분으로 몇 월부터 몇 월까지 어떻게 발행했는지에 대한 기록들을 한 방에"):
// 기간(몇 월 ~ 몇 월) · 매출처/매입처 · 상태 · 검색(상호·사업자등록번호·대표자)으로 거르고, 달마다 합계 표 + 한 줄씩 목록.
// 고른 줄은 '발행 완료로 표시' · '발행 전으로' · '취소'로 바꿀 수 있어요.
// 2026-12-11 관리자 요청 "10개씩, 몇 개씩 볼지 오른쪽 위에서, 밑에 1/2/3/4/5 쪽": 목록은 기본 10개씩(서버가 쪽을 나눔 · size 1~100),
// 페이지당 개수는 목록 머리 오른쪽(이 브라우저에 기억), 아래 쪽 번호는 공용 ListPager · 칸 머리 '기록'(tax-invoice-section.tsx).
// 같은 날 '발행 완료' 보기로 옮기면서 처음 상태 거르기 = 발행 완료(다른 상태는 고르기에서).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, Search } from "lucide-react";
import { toast } from "sonner";
import {
  formatTaxBusinessNumber,
  shiftMonth,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_SIDE_LABELS,
  taxInvoiceMonthLabel,
  type TaxInvoiceMonthTotals,
  type TaxInvoiceRecordView,
  type TaxInvoiceSide,
  type TaxInvoiceStatus,
  TAX_INVOICE_METHOD_LABELS,
  taxInvoiceMethodOf
} from "@repo/shared/tax-invoice-records";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { readStoredPageSize } from "@/components/PageSizeInput";
import { LIST_PAGE_SIZE, ListPager, ListPageSize, scrollListIntoView } from "@/components/list-paging";
import { jsonInit, readData, won } from "./sales-admin-shared";
import { StatusChip } from "./tax-invoice-chips";
import { TixListHead, TixSectionHead } from "./tax-invoice-section";

type MonthRow = { month: string; sales: { taxable: TaxInvoiceMonthTotals; exempt: TaxInvoiceMonthTotals }; purchase: { commission: TaxInvoiceMonthTotals } };
type ListView = { ready: boolean; from: string; to: string; months: MonthRow[]; items: TaxInvoiceRecordView[]; total: number; page: number; size: number; totals: TaxInvoiceMonthTotals };

/** 서버(GET /baljuora/admin/tax-invoices)가 한 번에 주는 최대 줄 수 */
const HISTORY_SIZE_MAX = 100;
const HISTORY_SIZE_KEY = "tax-invoice-history";

// 달마다 합계: 첫 기록보다 앞선 빈 달은 접고(한 줄 안내), 그 뒤 빈 달은 '기록 없음' 한 줄로(발행을 빠뜨린 달이 보이게)
function rowCount(row: MonthRow) {
  return row.sales.taxable.count + row.sales.exempt.count + row.purchase.commission.count;
}

export function visibleMonthRows(months: MonthRow[]) {
  let oldest = -1;
  months.forEach((row, index) => { if (rowCount(row) > 0) oldest = index; });
  const shown = oldest < 0 ? [] : months.slice(0, oldest + 1);
  const hidden = oldest < 0 ? months : months.slice(oldest + 1);
  const hiddenText = hidden.length === 0 ? "" : hidden.length === 1
    ? `${taxInvoiceMonthLabel(hidden[0]!.month)}은 발행 기록이 없어요.`
    : `${taxInvoiceMonthLabel(hidden[hidden.length - 1]!.month)} ~ ${taxInvoiceMonthLabel(hidden[0]!.month)}은 발행 기록이 없어요.`;
  return { shown, hiddenText };
}

function cell(totals: TaxInvoiceMonthTotals) {
  if (totals.count === 0) return <span className="tix-month-none">-</span>;
  return (
    <span className="tix-month-cell">
      <b>{totals.count.toLocaleString("ko-KR")}건 · {won(totals.total)}</b>
      <small className={totals.issued === totals.count ? "is-done" : ""}>{totals.issued === totals.count ? "모두 발행 완료" : `발행 완료 ${totals.issued} · 올리기 전 ${totals.prepared}`}</small>
    </span>
  );
}

export function TaxInvoiceHistory({ side: tabSide, refreshKey = 0, onChanged }: {
  side: TaxInvoiceSide;
  refreshKey?: number;
  /** 고른 기록의 상태를 바꾼 뒤(위 발행 완료 칸도 다시 읽게) */
  onChanged?: () => void;
}) {
  const thisMonth = seoulDateKey().slice(0, 7);
  const [from, setFrom] = useState(() => `${thisMonth.slice(0, 4)}-01`);
  const [to, setTo] = useState(thisMonth);
  const [side, setSide] = useState<"all" | TaxInvoiceSide>(tabSide);
  const [status, setStatus] = useState<"all" | TaxInvoiceStatus>("issued");
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => readStoredPageSize(HISTORY_SIZE_KEY, LIST_PAGE_SIZE, HISTORY_SIZE_MAX));
  const listRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<ListView | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => { setSide(tabSide); setPage(1); }, [tabSide]);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQ(query.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ from, to, page: String(page), size: String(pageSize) });
    if (side !== "all") params.set("side", side);
    if (status !== "all") params.set("status", status);
    if (q) params.set("q", q);
    try {
      setData(await readData<ListView>(await apiFetch(`/baljuora/admin/tax-invoices?${params.toString()}`, { silent: true })));
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "발행 기록을 불러오지 못했어요.");
    }
  }, [from, to, side, status, q, page, pageSize]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => { setSelected(new Set()); }, [from, to, side, status, q, page, pageSize, refreshKey]);

  const presets = useMemo(() => [
    { label: "올해", from: `${thisMonth.slice(0, 4)}-01`, to: thisMonth },
    { label: "최근 3개월", from: shiftMonth(thisMonth, -2), to: thisMonth },
    { label: "지난해", from: `${Number(thisMonth.slice(0, 4)) - 1}-01`, to: `${Number(thisMonth.slice(0, 4)) - 1}-12` }
  ], [thisMonth]);

  const change = async (next: TaxInvoiceStatus) => {
    if (selected.size === 0) return;
    if (next === "cancelled" && !window.confirm(`고른 ${selected.size}건을 취소로 바꿀까요? 홈택스에서 발행한 세금계산서는 홈택스에서 수정(마이너스) 발행해야 해요. 이 표시는 기록만 바꿔요.`)) return;
    setBusy(true);
    try {
      const result = await readData<{ updated: number; warnings: string[] }>(await apiFetch("/baljuora/admin/tax-invoices/status", jsonInit("POST", { ids: [...selected], status: next })));
      toast.success(`${result.updated.toLocaleString("ko-KR")}건을 ${next === "issued" ? "'발행 완료'로" : next === "prepared" ? "발행 전으로" : "'취소'로"} 바꿨어요.`);
      result.warnings.forEach((warning) => toast.warning(warning));
      setSelected(new Set());
      await load();
      onChanged?.();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "바꾸지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items ?? [];
  const monthRows = useMemo(() => visibleMonthRows(data?.months ?? []), [data]);
  const allChecked = items.length > 0 && items.every((item) => selected.has(item.id));
  const pages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;
  const paging = {
    page: Math.min(page, pages),
    pageCount: pages,
    pageSize,
    total: data?.total ?? 0,
    goPage: (next: number) => {
      setPage(Math.max(1, Math.min(next, pages)));
      scrollListIntoView(listRef.current);
    }
  };
  const sizeState = { pageSize, setPageSize: (value: number) => { setPageSize(value); setPage(1); }, storageKey: HISTORY_SIZE_KEY };
  return (
    <section className="admin-card tix-sec tix-history" data-sec="history" aria-label="세금계산서 발행 기록">
      <TixSectionHead
        icon={History}
        tag="기록"
        title="발행 기록"
        description="몇 월부터 몇 월까지 누구에게 얼마를 발행했는지 한눈에 — 상호·사업자등록번호로 찾을 수 있어요."
      />

      <div className="tix-filters">
        <div className="tix-range" role="group" aria-label="기간">
          <input type="month" value={from} max={to} onChange={(event) => { if (event.target.value) { setFrom(event.target.value); setPage(1); } }} aria-label="시작 달" />
          <span aria-hidden="true">~</span>
          <input type="month" value={to} min={from} max={thisMonth} onChange={(event) => { if (event.target.value) { setTo(event.target.value); setPage(1); } }} aria-label="끝 달" />
        </div>
        <div className="tix-presets">
          {presets.map((preset) => (
            <button key={preset.label} type="button" className={from === preset.from && to === preset.to ? "is-on" : ""} onClick={() => { setFrom(preset.from); setTo(preset.to); setPage(1); }}>{preset.label}</button>
          ))}
        </div>
        <select value={side} onChange={(event) => { setSide(event.target.value as "all" | TaxInvoiceSide); setPage(1); }} aria-label="구분">
          <option value="all">매출처 + 매입처</option>
          <option value="sales">매출처만</option>
          <option value="purchase">매입처만</option>
        </select>
        <select value={status} onChange={(event) => { setStatus(event.target.value as "all" | TaxInvoiceStatus); setPage(1); }} aria-label="상태">
          <option value="issued">발행 완료</option>
          <option value="all">전체(취소 빼고)</option>
          <option value="prepared">발행 대기(올리기 전)</option>
          <option value="cancelled">취소</option>
        </select>
        <label className="tix-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상호·사업자등록번호·대표자" aria-label="검색" />
        </label>
      </div>

      {data && !data.ready && <p className="sa-notice">발행 기록은 운영 배포 뒤부터 쌓여요(새 표 migration 044).</p>}
      {error && <p className="sa-notice is-warn">{error}</p>}

      {data && (
        <>
          <p className="tix-total">
            <b>{taxInvoiceMonthLabel(data.from)} ~ {taxInvoiceMonthLabel(data.to)}</b>
            <span>총 {data.totals.count.toLocaleString("ko-KR")}건</span>
            <span>발행 완료 {data.totals.issued.toLocaleString("ko-KR")}</span>
            <span>올리기 전 {data.totals.prepared.toLocaleString("ko-KR")}</span>
            <span>공급가액 {won(data.totals.supply)}</span>
            <span>세액 {won(data.totals.tax)}</span>
            <span className="is-total">합계 {won(data.totals.total)}</span>
          </p>

          {monthRows.shown.length > 0 && (
            <div className="tix-months-block">
              <TixListHead title="달마다 합계" note={`${monthRows.shown.length.toLocaleString("ko-KR")}달`} />
              <div className="tix-months" role="table" aria-label="달마다 발행 합계">
                <div className="tix-months-row is-head" role="row">
                  <span role="columnheader">달</span>
                  <span role="columnheader">매출처 · 세금계산서(과세)</span>
                  <span role="columnheader">매출처 · 계산서(면세)</span>
                  <span role="columnheader">매입처 · 판매 수수료</span>
                </div>
                {monthRows.shown.map((row) => rowCount(row) === 0 ? (
                  <div key={row.month} className="tix-months-row is-empty" role="row">
                    <span role="cell" className="tix-month-label">{taxInvoiceMonthLabel(row.month)}</span>
                    <span role="cell" aria-colspan={3} className="tix-month-empty">발행 기록 없음</span>
                  </div>
                ) : (
                  <div key={row.month} className="tix-months-row" role="row">
                    <span role="cell" className="tix-month-label">{taxInvoiceMonthLabel(row.month)}</span>
                    <span role="cell" data-label="매출처 과세">{cell(row.sales.taxable)}</span>
                    <span role="cell" data-label="매출처 면세">{cell(row.sales.exempt)}</span>
                    <span role="cell" data-label="매입처 수수료">{cell(row.purchase.commission)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {monthRows.hiddenText && <p className="tix-months-note">{monthRows.hiddenText}</p>}

          <div className="tix-list" ref={listRef}>
            <TixListHead title="발행한 세금계산서" note={`${data.total.toLocaleString("ko-KR")}건`}>
              {data.total > 0 && <ListPageSize paging={sizeState} label="페이지당 발행 기록 수" max={HISTORY_SIZE_MAX} className="tix-page-size" />}
            </TixListHead>
            {items.length === 0 ? (
              <p className="tix-empty">{q ? `'${q}'에 맞는 기록이 없어요.` : "이 기간에 발행 기록이 없어요. 위 '세금계산서 발행'을 누르면 여기에 쌓여요."}</p>
            ) : (
              <>
                {selected.size > 0 && (
                  <div className="tix-select-bar" role="toolbar" aria-label="고른 기록 바꾸기">
                    <span>{selected.size.toLocaleString("ko-KR")}건 고름</span>
                    <button type="button" className="primary-action" onClick={() => void change("issued")} disabled={busy}>발행 완료로 표시</button>
                    <button type="button" className="outline-button" onClick={() => void change("prepared")} disabled={busy}>발행 전으로</button>
                    <button type="button" className="outline-button is-danger" onClick={() => void change("cancelled")} disabled={busy}>취소</button>
                  </div>
                )}
                <table className="tix-table stackable-table">
                  <thead>
                    <tr>
                      <th><label className="tix-check"><input type="checkbox" checked={allChecked} onChange={(event) => setSelected(event.target.checked ? new Set(items.map((item) => item.id)) : new Set())} aria-label="이 쪽 모두 고르기" /> 거래처</label></th>
                      <th>거래 월</th>
                      <th>구분 · 종류</th>
                      <th className="is-num">공급가액</th>
                      <th className="is-num">세액</th>
                      <th className="is-num">합계</th>
                      <th>상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={item.id} className={`is-${item.status}`}>
                        <td className="tix-partner">
                          <label className="tix-check">
                            <input type="checkbox" checked={selected.has(item.id)} onChange={(event) => setSelected((current) => { const next = new Set(current); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next; })} aria-label={`${item.partnerName} 고르기`} />
                            <span><strong>{item.partnerName}</strong><small>{formatTaxBusinessNumber(item.businessNumber)}{item.ceoName ? ` · ${item.ceoName}` : ""}{item.receiptType ? ` · ${item.receiptType === "01" ? "영수" : "청구"}` : ""}</small></span>
                          </label>
                        </td>
                        <td data-label="거래 월">{taxInvoiceMonthLabel(item.month)}</td>
                        <td data-label="구분 · 종류"><span className={`tix-side is-${item.side}`}>{TAX_INVOICE_SIDE_LABELS[item.side]}</span> {TAX_INVOICE_KIND_LABELS[item.kind]}</td>
                        <td data-label="공급가액" className="is-num">{won(item.supplyAmount)}</td>
                        <td data-label="세액" className="is-num">{won(item.taxAmount)}</td>
                        <td data-label="합계" className="is-num"><b>{won(item.totalAmount)}</b></td>
                        <td data-label="상태"><span className="tix-status-cell"><StatusChip status={item.status} issuedAt={item.issuedAt} method={item.method} /><small className="tix-method">{TAX_INVOICE_METHOD_LABELS[taxInvoiceMethodOf(item.method)]}{item.approvalNumber ? ` · 승인 ${item.approvalNumber}` : ""}</small></span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <ListPager paging={paging} label="발행 기록 쪽" unit="건" className="tix-pager" />
          </div>
        </>
      )}
    </section>
  );
}
