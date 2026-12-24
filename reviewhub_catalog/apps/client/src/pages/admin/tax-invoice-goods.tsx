// 세금계산서 메뉴 매입처 탭 — 공급사 물품 대금 세금계산서 받기(2026-12-10 관리자 요청 "두고홀딩스가 매입처(공급사)에 돈을 보내면
// 매입처가 우리에게 세금계산서를 발행해 줌 — 우리가 돈을 보냈는데 발행해 줬는지 안 해 줬는지 DB센터에서 다 확인할 수 있어야 돼").
//  · 도매 공급사: 판매 대금(원물 + 배송비)을 보내면 그 금액으로 공급사 → 두고푸드 세금계산서(면세 상품은 계산서)
//  · 판매수수료 공급사: 판매 대금 전액을 먼저 보내면 그 금액으로 공급사 → 두고푸드 세금계산서(판매 수수료 세금계산서는 우리가 냄 — 위 칸)
// 그 달에 보낸(입금 기록한) 정산마다 발행 대기 → 공급사 발행 알림(공급사 센터 '발행했어요') → 발행 확인(홈택스 매입 목록에서 보고 '발행 확인').
// 서버 GET /baljuora/admin/tax-invoices/goods?month(읽기만) · 발행 확인·되돌리기는 공급사 정산과 같은 PUT /baljuora/admin/settlements/goods-invoice.
// 2026-12-11: 목록은 10개씩(페이지당 개수는 목록 위 오른쪽에서 · 이 브라우저에 기억) + 아래 1/2/3 쪽 · 칸 머리 '받기'(tax-invoice-section.tsx).
// 같은 날 '발행할 것 / 발행 완료' 두 보기: mode "todo" = 아직 안 옴·공급사 알림(확인할 것) · mode "done" = 받음(발행 확인한 것).
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Inbox, Loader2, MailCheck, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { type GoodsInvoiceView } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { ListPager, ListPageSize, useListPaging } from "@/components/list-paging";
import { GoodsInvoiceChip, GoodsInvoiceConfirmModal, type GoodsInvoiceConfirmTarget, type GoodsInvoiceConfirmValue } from "./supplier-goods-invoice-admin";
import { jsonInit, monthLabel, readData, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";
import { TixListHead, TixSectionHead } from "./tax-invoice-section";

type ReceiptRow = {
  supplierName: string;
  supplierType: "commission" | "wholesale" | null;
  typeLabel: string;
  kind: "weekly" | "monthly" | "daily";
  period: string;
  recordKey: string;
  start: string;
  end: string;
  paidOn: string | null;
  daysSincePaid: number | null;
  info: GoodsInvoiceView;
};

type ReceiptsView = {
  month: string;
  rows: ReceiptRow[];
  totals: { count: number; amount: number; waiting: number; reported: number; confirmed: number };
  open: { count: number; amount: number; oldest: string | null; months: string[] };
};

/** 보낸 지 이만큼 지났는데 아직 안 왔으면 주황으로 */
const LATE_DAYS = 7;

function periodText(row: ReceiptRow) {
  return row.start === row.end ? shortDay(row.start) : `${shortDay(row.start)}~${shortDay(row.end)}`;
}

const rowKey = (row: ReceiptRow) => `${row.supplierName}|${row.recordKey}`;

/** 세금계산서 화면 맨 위 '할 일' 카드에 보낼 숫자(2026-12-24 화면 단순화) */
export type GoodsReceiptCounts = { month: string; count: number; waiting: number; reported: number; confirmed: number };

export function TaxInvoiceGoodsPanel({ month, mode = "todo", onPickMonth, onCounts }: { month: string; mode?: "todo" | "done"; onPickMonth: (month: string) => void; onCounts?: (counts: GoodsReceiptCounts) => void }) {
  const [view, setView] = useState<ReceiptsView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [confirmFor, setConfirmFor] = useState<(GoodsInvoiceConfirmTarget & { row: ReceiptRow }) | null>(null);
  const done = mode === "done";
  // 확인할 것 = 아직 안 옴 · 공급사 알림 / 받음 = 발행 확인 끝
  const rows = useMemo(() => (view?.rows ?? []).filter((row) => (row.info.status === "confirmed") === done), [view, done]);
  const paging = useListPaging(rows, done ? "tax-invoice-goods-done" : "tax-invoice-goods");
  const { resetPage } = paging;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await readData<ReceiptsView>(await apiFetch(`/baljuora/admin/tax-invoices/goods?month=${month}`, { silent: true }));
      setView(next);
      setError("");
      onCounts?.({ month, count: next.totals.count, waiting: next.totals.waiting, reported: next.totals.reported, confirmed: next.totals.confirmed });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "물품 대금 세금계산서를 읽지 못했어요.");
    } finally {
      setLoading(false);
    }
  }, [month, onCounts]);
  // 달을 바꾸면 첫 쪽부터(발행 확인·되돌리기로 다시 읽을 때는 보던 쪽 그대로)
  useEffect(() => {
    setView(null);
    resetPage();
    void load();
  }, [load, resetPage]);

  const save = async (row: ReceiptRow, status: "confirmed" | "waiting", value?: GoodsInvoiceConfirmValue) => {
    setBusy(rowKey(row));
    try {
      await readData(await apiFetch("/baljuora/admin/settlements/goods-invoice", jsonInit("PUT", { supplierName: row.supplierName, kind: row.kind, period: row.period, status, ...(value ? { approvalNo: value.approvalNo, issuedOn: value.issuedOn } : {}) })));
      toast.success(status === "confirmed" ? `${row.supplierName}: 세금계산서를 받았다고 표시했어요.` : `${row.supplierName}: 세금계산서를 발행 대기로 되돌렸어요.`);
      setConfirmFor(null);
      await load();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "세금계산서 상태를 바꾸지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const undo = (row: ReceiptRow) => {
    if (!window.confirm(`${row.supplierName} ${periodText(row)} 판매분 세금계산서 발행 완료 표시를 되돌릴까요?\n'발행 대기'로 바뀌고 적어 둔 승인번호·발행일은 지워져요.`)) return;
    void save(row, "waiting");
  };

  const openHere = view ? view.totals.waiting + view.totals.reported : 0;
  const rowsAmount = rows.reduce((sum, row) => sum + row.info.amount, 0);
  const otherOpen = view ? Math.max(0, view.open.count - openHere) : 0;
  const otherMonths = view ? view.open.months.filter((item) => item !== month) : [];

  return (
    <section className={`admin-card tix-sec tix-issue is-purchase tig-panel${done ? " is-done-view" : ""}`} data-sec="goods" aria-label={`${monthLabel(month)} 공급사 물품 대금 세금계산서 ${done ? "받음" : "받기"}`}>
      <TixSectionHead
        icon={done ? MailCheck : Inbox}
        tag={done ? "받음" : "확인할 것"}
        eyebrow={`${monthLabel(month)} · 두고푸드가 보낸 판매 대금 · 공급사 → 두고푸드`}
        title={done ? "받은 공급사 물품 대금 세금계산서" : "공급사 물품 대금 세금계산서 받기"}
        description={done
          ? <>공급사가 보낸 물품 대금 세금계산서 중 홈택스 매입 목록에서 확인하고 <b>발행 확인</b>을 누른 것이에요. 잘못 눌렀으면 '되돌리기'로 확인할 것에 다시 넣어요.</>
          : <>공급사 정산에서 <b>지급 완료</b>(입금 기록)한 정산마다, 공급사가 그 금액으로 두고푸드에 세금계산서(면세 상품은 계산서)를 보냈는지 봐요. 도매 공급사는 원물 + 배송비, 판매수수료 공급사는 판매 대금 전액이에요.</>}
        aside={view ? (
          <dl className="tix-kpis">
            {done ? (
              <div>
                <dt>받음(발행 확인)</dt>
                <dd>{view.totals.confirmed.toLocaleString("ko-KR")}건 · {won(rowsAmount)}</dd>
                <small>보낸 판매 대금 {view.totals.count.toLocaleString("ko-KR")}건 중</small>
              </div>
            ) : (
              <>
                <div>
                  <dt>보낸 판매 대금</dt>
                  <dd>{view.totals.count.toLocaleString("ko-KR")}건 · {won(view.totals.amount)}</dd>
                  <small>입금한 날이 {monthLabel(month)}인 정산</small>
                </div>
                <div className={view.totals.waiting > 0 ? "tig-kpi-warn" : ""}>
                  <dt>아직 안 옴</dt>
                  <dd>{view.totals.waiting.toLocaleString("ko-KR")}건</dd>
                  <small>공급사 알림 {view.totals.reported.toLocaleString("ko-KR")} · 받음 {view.totals.confirmed.toLocaleString("ko-KR")}</small>
                </div>
              </>
            )}
          </dl>
        ) : null}
      />

      {error && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {!done && otherOpen > 0 && (
        <div className="tig-other">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>다른 달에도 아직 받았다고 확인하지 않은 것이 <b>{otherOpen.toLocaleString("ko-KR")}건</b> 있어요{view?.open.oldest ? ` (가장 오래된 것 ${shortDay(view.open.oldest)} 보냄)` : ""}.</span>
          {otherMonths.length > 0 && (
            <span className="tig-other-months">
              {otherMonths.slice(-4).map((item) => <button key={item} type="button" className="outline-button" onClick={() => onPickMonth(item)}>{monthLabel(item)} 보기</button>)}
            </span>
          )}
        </div>
      )}

      {!view && !error ? (
        <p className="tig-loading"><Loader2 size={16} className="tix-spin" aria-hidden="true" /> 보낸 판매 대금을 읽는 중…</p>
      ) : view && rows.length === 0 ? (
        <div className="tig-empty">
          <Inbox size={22} aria-hidden="true" />
          <span>{view.rows.length === 0
            ? `${monthLabel(month)}에 지급 완료(입금 기록)한 공급사 정산이 없어요. 공급사 정산에서 '지급 완료'로 입금을 적으면 여기에 나와요.`
            : done
              ? `${monthLabel(month)}에 받았다고 확인한 물품 대금 세금계산서가 아직 없어요.`
              : `${monthLabel(month)}에 확인할 물품 대금 세금계산서가 없어요 — 모두 받았어요('발행 완료'에서 보기).`}</span>
        </div>
      ) : view ? (
        <div className="tix-list" ref={paging.listRef}>
          <TixListHead title={done ? "받은 세금계산서" : "확인할 정산(아직 안 옴 · 공급사 알림)"} note={`${rows.length.toLocaleString("ko-KR")}건`}>
            <ListPageSize paging={paging} label="페이지당 정산 수" className="tix-page-size" />
          </TixListHead>
          <ul className="tig-list">
            {paging.shown.map((row) => {
              const late = row.info.status === "waiting" && (row.daysSincePaid ?? 0) >= LATE_DAYS;
              return (
                <li key={rowKey(row)} className={`tig-row is-${row.info.status}${late ? " is-late" : ""}`}>
                  <div className="tig-who">
                    <strong>{row.supplierName}</strong>
                    <small>{row.typeLabel} · {periodText(row)} 판매분</small>
                  </div>
                  <div className="tig-paid">
                    <span>보낸 날</span>
                    <b>{row.paidOn ? shortDay(row.paidOn) : "모름"}</b>
                    {row.daysSincePaid !== null && <small className={late ? "is-late" : ""}>{row.daysSincePaid === 0 ? "오늘" : `${row.daysSincePaid.toLocaleString("ko-KR")}일 전`}{late ? " · 아직 안 옴" : ""}</small>}
                  </div>
                  <div className="tig-amount"><span>세금계산서 금액</span><b>{won(row.info.amount)}</b></div>
                  <div className="tig-state">
                    <GoodsInvoiceChip
                      info={row.info}
                      busy={busy === rowKey(row)}
                      supplierName={row.supplierName}
                      onConfirm={() => setConfirmFor({ supplierName: row.supplierName, periodLabel: `${periodText(row)} 판매분`, info: row.info, row })}
                      onUndo={() => undo(row)}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <ListPager paging={paging} label="물품 대금 세금계산서 쪽" unit="건" className="tix-pager" />
        </div>
      ) : null}

      <div className="tig-foot">
        <small>공급사가 공급사 센터에서 '세금계산서 발행했어요'를 누르면 <b>공급사 발행 알림</b>으로 바뀌어요. 홈택스 › 전자세금계산서 › 매입 목록에서 금액을 확인하고 <b>발행 확인</b>을 눌러 주세요(공급사 센터에도 '확인 완료'로 보여요). 바로빌 '홈택스 매입매출 조회'를 신청해 두면 <Link to="/admin/purchaseReconcile">출금 대조</Link> 메뉴가 통장 출금·홈택스 매입 세금계산서와 맞춰 보고, 운영 서버에서는 맞은 것을 저절로 발행 확인해요.</small>
        <button type="button" className="outline-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "tix-spin" : ""} aria-hidden="true" /> 새로 읽기</button>
      </div>

      {confirmFor && (
        <GoodsInvoiceConfirmModal
          target={confirmFor}
          busy={busy === rowKey(confirmFor.row)}
          onClose={() => setConfirmFor(null)}
          onSubmit={(value) => void save(confirmFor.row, "confirmed", value)}
        />
      )}
    </section>
  );
}
