// 세금계산서 매출처 탭 '발주오라 매출처 정산과 비교'(2026-12-11 관리자 요청 "내가 DB센터에서 세금계산서를 발행하니, 잘못 계산되면
// 세금으로 손해 — 10월부터 발주오라와 금액이 같은지 다시 확인"). 그 달 매출처마다 발주오라 매출처관리대장 합계(주문 동기화 때 책갈피 1.23.0이
// 읽어 둔 것)와 DB센터 세금계산서 금액을 견주고, 다르면 까닭(달을 넘긴 취소·반품 · 매출전표 · 주문대기 · 예전 줄)을 보여 줍니다.
// 서버 services/seller-settlement.ts(GET /api/baljuora/admin/tax-invoices/baljuora-check?month=) · 공용 packages/shared/src/seller-settlement.ts
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Scale } from "lucide-react";
import { SELLER_CHECK_STATUS_LABELS, sellerCheckReasonText, type SellerCheckReason, type SellerCheckRow, type SellerCheckView } from "@repo/shared/seller-settlement";
import { apiFetch } from "@/lib/api";
import { ListPager, useListPaging } from "@/components/list-paging";
import { formatDateTime, monthLabel, readData, won } from "./sales-admin-shared";
import { TixSectionHead } from "./tax-invoice-section";
import "./tax-invoice-baljuora-check.css";

function signedWon(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${won(Math.abs(value))}`;
}

function shortDate(value: string) {
  return `${Number(value.slice(5, 7))}.${Number(value.slice(8, 10))}`;
}

function ReasonLine({ reason, month }: { reason: SellerCheckReason; month: string }) {
  const samples = reason.kind === "csEarlier" || reason.kind === "csLater" ? reason.samples : [];
  return (
    <li className={`tbc-reason is-${reason.kind}`}>
      <span>{sellerCheckReasonText(reason, month)}</span>
      {samples.length > 0 && (
        <ul className="tbc-samples">
          {samples.map((item, index) => (
            <li key={`${item.orderDate}-${item.csDate}-${index}`}>
              <b>{shortDate(item.orderDate)} 주문 → {shortDate(item.csDate)} {item.type === "cancel" ? "취소" : item.type === "exchange" ? "교환" : "반품"}</b>
              <span>{item.productName}</span>
              <em>−{won(item.amount)}</em>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function CheckRow({ row, month, readable }: { row: SellerCheckRow; month: string; readable: boolean }) {
  return (
    <li className={`tbc-row is-${row.status}`}>
      <div className="tbc-row-head">
        <strong>{row.name}</strong>
        <span className={`tbc-chip is-${row.status}`}>{readable ? SELLER_CHECK_STATUS_LABELS[row.status] : row.status === "same" ? "DB센터 안에서 같음" : "달 넘긴 취소·반품"}</span>
      </div>
      <dl className="tbc-nums">
        <div><dt>{readable ? "발주오라 매출처 정산" : "발주오라 방식(DB센터 계산)"}</dt><dd>{readable ? (row.baljuora ? won(row.baljuora.total) : "없음") : won(row.ledger)}</dd></div>
        <div><dt>DB센터 세금계산서</dt><dd>{won(row.invoice)}</dd></div>
        <div className={row.diff !== 0 ? "is-diff" : undefined}><dt>차이</dt><dd>{row.diff === 0 ? "없음" : signedWon(row.diff)}</dd></div>
      </dl>
      {row.dataMatch === false && (
        <p className="tbc-alert"><AlertTriangle size={14} aria-hidden="true" />DB센터 판매 줄(발주오라 방식 {won(row.ledger)})과 발주오라 {row.baljuora ? won(row.baljuora.total - (row.baljuora.voucher ?? 0)) : "숫자"}가 달라요 — 주문 동기화를 한 번 더 하고도 다르면 알려 주세요. 이 매출처는 발행 전에 발주오라 매출처관리대장에서 금액을 확인해 주세요.</p>
      )}
      {row.reasons.length > 0 && <ul className="tbc-reasons">{row.reasons.map((reason, index) => <ReasonLine key={`${reason.kind}-${index}`} reason={reason} month={month} />)}</ul>}
    </li>
  );
}

/** 세금계산서 화면 맨 위 '할 일' 카드에 보낼 비교 요약(2026-12-24 화면 단순화) */
export type BaljuoraCheckSummary = { month: string; readable: boolean; rows: number; same: number; explained: number; differs: number };

/**
 * collapsible(2026-12-24 관리자 요청 "세금계산서 화면이 복잡해 무엇을 해야 할지 모르겠다"): 세금계산서 화면에서는 머리와 숫자만 보이고
 * '자세히 보기'로 펼쳐요. 발주오라와 다른 곳(확인 필요)이 있으면 처음부터 펼쳐 둬요.
 */
export function TaxInvoiceBaljuoraCheck({ month, collapsible = false, openKey = 0, onSummary }: {
  month: string;
  collapsible?: boolean;
  /** 바뀌면(위 '할 일' 카드의 '비교 보기') 펼침 */
  openKey?: number;
  onSummary?: (summary: BaljuoraCheckSummary) => void;
}) {
  const [view, setView] = useState<SellerCheckView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSame, setShowSame] = useState(false);
  const [open, setOpen] = useState(!collapsible);
  useEffect(() => { if (openKey > 0) setOpen(true); }, [openKey]);
  useEffect(() => {
    let alive = true;
    setView(null);
    setError(null);
    setShowSame(false);
    void (async () => {
      try {
        const data = await readData<SellerCheckView>(await apiFetch(`/baljuora/admin/tax-invoices/baljuora-check?month=${month}`, { silent: true }));
        if (!alive) return;
        setView(data);
        const readable = Boolean(data.readAt && data.complete && data.fieldsOk && !data.error);
        onSummary?.({ month, readable, rows: data.rows.length, same: data.totals.same, explained: data.totals.explained, differs: data.totals.differs });
        if (collapsible && readable && data.totals.differs > 0) setOpen(true);
      } catch (caught) {
        if (alive) setError(caught instanceof Error ? caught.message : "발주오라 비교를 불러오지 못했어요.");
      }
    })();
    return () => { alive = false; };
  }, [month, collapsible, onSummary]);

  const readable = Boolean(view && view.readAt && view.complete && view.fieldsOk && !view.error);
  const notSame = useMemo(() => (view ? view.rows.filter((row) => row.status !== "same") : []), [view]);
  const sameCount = view ? view.rows.length - notSame.length : 0;
  const listed = showSame && view ? view.rows : notSame;
  const paging = useListPaging(listed, "doogo:tax-check-page-size");

  const summary = view && readable ? (
    <div className="tbc-summary" aria-label="비교 결과">
      <span className="is-same"><b>{view.totals.same.toLocaleString("ko-KR")}</b>곳 같음</span>
      <span className="is-explained"><b>{view.totals.explained.toLocaleString("ko-KR")}</b>곳 까닭 확인</span>
      <span className={view.totals.differs > 0 ? "is-differs" : ""}><b>{view.totals.differs.toLocaleString("ko-KR")}</b>곳 확인 필요</span>
    </div>
  ) : null;
  const toggle = collapsible ? (
    <button type="button" className="outline-button tbc-open" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
      {open ? "접기" : "자세히 보기"}<ChevronDown size={15} className={open ? "sa-rotate" : ""} aria-hidden="true" />
    </button>
  ) : null;
  const aside = summary || toggle ? <>{summary}{toggle}</> : null;

  return (
    <section className={`admin-card tix-sec tbc${collapsible && !open ? " is-folded" : ""}`} data-sec="check" aria-label="발주오라 매출처 정산과 비교">
      <TixSectionHead
        icon={Scale}
        tag="확인"
        title="발주오라 매출처 정산과 비교"
        description={<>매출처마다 발주오라 <b>매출처관리대장 합계</b>와 DB센터 <b>세금계산서 금액</b>이 같은지 봐요. 다르면 까닭을 적어 드려요.</>}
        aside={aside}
      />
      {error && <p className="tbc-note is-error" role="alert">{error}</p>}
      {!view && !error && <p className="tbc-note">발주오라 숫자와 견주는 중…</p>}
      {view && open && (
        <>
          <div className="tbc-meta">
            {view.readAt
              ? <span>발주오라 {monthLabel(month)} 매출처 정산: <b>{formatDateTime(view.readAt)}</b> 주문 동기화 때 읽음</span>
              : <span className="is-warn">발주오라 매출처 정산을 아직 읽지 않았어요 — 운영 홈 <b>주문 동기화</b>(또는 위 판매·매출처 불러오기)를 한 번 하면 매출처마다 발주오라 숫자와 견줘요. 아래는 DB센터 판매 줄로 계산한 차이예요.</span>}
            {view.error && <span className="is-warn">{view.error}</span>}
            {view.readAt && !view.fieldsOk && !view.error && <span className="is-warn">발주오라 매출처 정산의 금액 칸을 읽지 못했어요(칸 이름이 달라요) — 비교를 쉬고, 다음 업데이트에서 칸을 맞출게요.</span>}
            {!view.syncCovers && (
              <span className="is-warn">
                {monthLabel(month)}은 마지막 주문 동기화 기간{view.lastSync ? `(${shortDate(view.lastSync.start)}~${shortDate(view.lastSync.end)})` : ""} 밖이에요 — 발주오라에서 나중에 바뀐 취소·반품이 아직 안 들어왔을 수 있어요. 주문 동기화를 한 번 하면 이 달도 다시 읽어요.
              </span>
            )}
          </div>
          <dl className="tbc-totals">
            <div><dt>{readable ? "발주오라 합계" : "발주오라 방식(DB센터 계산)"}</dt><dd>{won(readable ? view.totals.baljuora : view.totals.ledger)}</dd></div>
            <div><dt>DB센터 세금계산서 합계</dt><dd>{won(view.totals.invoice)}</dd></div>
            <div className={(readable ? view.totals.baljuora : view.totals.ledger) - view.totals.invoice !== 0 ? "is-diff" : undefined}><dt>차이</dt><dd>{signedWon((readable ? view.totals.baljuora : view.totals.ledger) - view.totals.invoice)}</dd></div>
            {readable && view.totals.voucher !== 0 && <div><dt>그중 발주오라 매출전표</dt><dd>{signedWon(view.totals.voucher)}</dd></div>}
          </dl>
          {view.rows.length === 0
            ? <p className="tbc-note">{monthLabel(month)} 판매가 없어요.</p>
            : notSame.length === 0 && !showSame
              ? <p className="tbc-ok"><CheckCircle2 size={16} aria-hidden="true" />{readable ? `매출처 ${sameCount.toLocaleString("ko-KR")}곳 모두 발주오라와 금액이 같아요.` : `매출처 ${sameCount.toLocaleString("ko-KR")}곳 모두 달을 넘긴 취소·반품이 없어요.`}</p>
              : null}
          {listed.length > 0 && (
            <div className="tbc-list" ref={paging.listRef}>
              <ul>{paging.shown.map((row) => <CheckRow key={row.buyerKey} row={row} month={month} readable={readable} />)}</ul>
              <ListPager paging={paging} label="발주오라 비교 쪽" unit="곳" />
            </div>
          )}
          {sameCount > 0 && (notSame.length > 0 || showSame) && (
            <button type="button" className="outline-button tbc-toggle" onClick={() => { setShowSame((value) => !value); paging.resetPage(); }} aria-pressed={showSame}>
              {showSame ? "다른 곳만 보기" : `같은 매출처도 보기 (${sameCount.toLocaleString("ko-KR")}곳)`}
            </button>
          )}
          <p className="tbc-foot">발주오라 매출처관리대장은 주문을 주문한 날에, 취소·반품을 <b>처리한 날</b>에 적어요. DB센터 세금계산서는 주문한 달에 남은 수량으로 계산해, 달을 넘긴 취소·반품은 달마다 금액이 다를 수 있어요(두 달을 합치면 같아요).</p>
        </>
      )}
    </section>
  );
}
