// 세금계산서 메뉴 매입처 탭 — 공급사 물품 대금 세금계산서 받기(2026-12-10 관리자 요청 "두고홀딩스가 매입처(공급사)에 돈을 보내면
// 매입처가 우리에게 세금계산서를 발행해 줌 — 우리가 돈을 보냈는데 발행해 줬는지 안 해 줬는지 DB센터에서 다 확인할 수 있어야 돼").
//  · 도매 공급사: 판매 대금(원물 + 배송비)을 보내면 그 금액으로 공급사 → 두고푸드 세금계산서(면세 상품은 계산서)
//  · 판매수수료 공급사: 판매 대금 전액을 먼저 보내면 그 금액으로 공급사 → 두고푸드 세금계산서(판매 수수료 세금계산서는 우리가 냄 — 위 칸)
// 그 달에 보낸(입금 기록한) 정산마다 발행 대기 → 공급사 발행 알림(공급사 센터 '발행했어요') → 발행 확인(홈택스 매입 목록에서 보고 '발행 확인').
// 서버 GET /baljuora/admin/tax-invoices/goods?month(읽기만) · 발행 확인·되돌리기는 공급사 정산과 같은 PUT /baljuora/admin/settlements/goods-invoice.
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { type GoodsInvoiceView } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { GoodsInvoiceChip, GoodsInvoiceConfirmModal, type GoodsInvoiceConfirmTarget, type GoodsInvoiceConfirmValue } from "./supplier-goods-invoice-admin";
import { jsonInit, monthLabel, readData, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";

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

export function TaxInvoiceGoodsPanel({ month, onPickMonth }: { month: string; onPickMonth: (month: string) => void }) {
  const [view, setView] = useState<ReceiptsView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [confirmFor, setConfirmFor] = useState<(GoodsInvoiceConfirmTarget & { row: ReceiptRow }) | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setView(await readData<ReceiptsView>(await apiFetch(`/baljuora/admin/tax-invoices/goods?month=${month}`, { silent: true })));
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "물품 대금 세금계산서를 읽지 못했어요.");
    } finally {
      setLoading(false);
    }
  }, [month]);
  useEffect(() => {
    setView(null);
    void load();
  }, [load]);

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
  const otherOpen = view ? Math.max(0, view.open.count - openHere) : 0;
  const otherMonths = view ? view.open.months.filter((item) => item !== month) : [];

  return (
    <section className="admin-card tix-issue is-purchase tig-panel" aria-label={`${monthLabel(month)} 공급사 물품 대금 세금계산서 받기`}>
      <div className="tix-issue-head">
        <div>
          <span className="tix-eyebrow">{monthLabel(month)} · 두고푸드가 보낸 판매 대금 · 공급사 → 두고푸드</span>
          <h2>공급사 물품 대금 세금계산서 받기</h2>
          <p>공급사 정산에서 <b>지급 완료</b>(입금 기록)한 정산마다, 공급사가 그 금액으로 두고푸드에 세금계산서(면세 상품은 계산서)를 보냈는지 봐요. 도매 공급사는 원물 + 배송비, 판매수수료 공급사는 판매 대금 전액이에요.</p>
        </div>
        {view && (
          <dl className="tix-kpis">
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
          </dl>
        )}
      </div>

      {error && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {otherOpen > 0 && (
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
      ) : view && view.rows.length === 0 ? (
        <div className="tig-empty">
          <Inbox size={22} aria-hidden="true" />
          <span>{monthLabel(month)}에 지급 완료(입금 기록)한 공급사 정산이 없어요. 공급사 정산에서 '지급 완료'로 입금을 적으면 여기에 나와요.</span>
        </div>
      ) : view ? (
        <ul className="tig-list">
          {view.rows.map((row) => {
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
      ) : null}

      <div className="tig-foot">
        <small>공급사가 공급사 센터에서 '세금계산서 발행했어요'를 누르면 <b>공급사 발행 알림</b>으로 바뀌어요. 홈택스 › 전자세금계산서 › 매입 목록에서 금액을 확인하고 <b>발행 확인</b>을 눌러 주세요(공급사 센터에도 '확인 완료'로 보여요). 홈택스 매입 세금계산서를 바로빌로 저절로 맞춰 보는 기능은 바로빌 '홈택스 매입매출 조회'를 따로 신청해야 해 아직 붙이지 않았어요.</small>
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
