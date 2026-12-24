// 세금계산서 거래처 팝업(2026-12-05 두 번째 요청 "티젠아이를 누르면 팝업창이 떠서, 며칠날 어떤 상품을 구매해서, 그래서 이렇게 해서
// 세금계산서가 얼마이다, 그리고 세금계산서 양식이 이런 식으로 나간다는 샘플 양식도"):
// ① 날짜별 구매 내역(매출처) / 날짜별 판매·취소·반품(매입처 판매 수수료) ② 세금계산서 금액 계산 ③ 양식 미리보기(tax-invoice-form.tsx).
// 한 사업자가 과세·면세를 다 샀으면 위 탭으로 세금계산서(과세) ↔ 계산서(면세)를 바꿔 봄. 아래 버튼으로 이 건만 발행·발행 완료 표시.
// 2026-12-06 관리자 요청("실수로 발행완료를 누르면 돌릴 수 없다"): 발행 완료한 건은 아래 '발행 완료 되돌리기'(확인 창은 발행 칸이 띄움).
// 2026-12-10(클로브 삭제 · 바로빌 하나로 · 기간 발행): '이 건 바로빌로 발행' · 이번에 낼 기간 · 발행한 기간 · 날짜별 줄에 '발행함'·'해외 상품' 표시.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, CalendarRange, Calculator, CheckCircle2, FileText, Loader2, Send, Undo2 } from "lucide-react";
import {
  formatTaxBusinessNumber,
  isTaxApprovalNumber,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_METHOD_LABELS,
  taxInvoiceMonthLabel,
  taxMonthBounds,
  taxRangeText,
  type TaxInvoiceDetailInvoice,
  type TaxInvoiceDetailLine,
  type TaxInvoiceDetailView,
  type TaxInvoiceKind,
  type TaxInvoiceSide,
  type TaxInvoiceTarget
} from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { readData, won } from "./sales-admin-shared";
import { TaxInvoiceFormPreview } from "./tax-invoice-form";
import { StatusChip } from "./tax-invoice-chips";
import "./tax-invoice-detail.css";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const LINE_KIND_LABELS: Record<string, string> = { order: "판매", cancel: "취소", return: "반품", exchange: "교환", cs: "취소·반품", legacy: "취소·반품" };

function dayLabel(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) return date;
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${month}월 ${day}일 (${weekday})`;
}

function kindTabLabel(kind: TaxInvoiceKind) {
  return kind === "taxable" ? "세금계산서(과세)" : kind === "exempt" ? "계산서(면세)" : "판매 수수료 세금계산서";
}

/**
 * 줄 오른쪽 배송비 글자 — 취소·반품으로 배송비를 돌려준 줄은 주문 때 배송비와 함께(2026-12-11 씽포유: 100% 환불한 주문의 배송비가
 * 세금계산서에 남던 것을 고치며, 왜 0원인지 보이게). 휴대폰에서도 줄이 넘치지 않게 짧은 두 줄.
 */
function shippingNoteLines(line: Pick<TaxInvoiceDetailLine, "shippingFee" | "shippingCharged">): Array<{ text: string; refund?: boolean }> {
  const charged = line.shippingCharged;
  if (charged === undefined || charged === line.shippingFee) return line.shippingFee > 0 ? [{ text: `배송비 ${won(line.shippingFee)}` }] : [];
  if (line.shippingFee <= 0) return charged > 0 ? [{ text: `배송비 ${won(charged)} 모두 환불`, refund: true }] : [];
  if (line.shippingFee < charged) return [{ text: `배송비 ${won(line.shippingFee)}` }, { text: `${won(charged)} 중 ${won(charged - line.shippingFee)} 환불`, refund: true }];
  return [{ text: `배송비 ${won(line.shippingFee)}` }, { text: "반품 배송비 포함" }];
}

function LineRow({ line, side }: { line: TaxInvoiceDetailLine; side: TaxInvoiceSide }) {
  const returned = Math.max(0, line.quantity - line.netQuantity);
  const minus = line.amount < 0;
  return (
    <li className={`tid-line${minus ? " is-minus" : ""}`}>
      <div className="tid-line-main">
        <strong>
          {line.name}
          {line.overseas ? <em className="tid-tag is-overseas">해외 상품 · 계산서</em> : null}
          {line.issued ? <em className="tid-tag is-issued">발행함</em> : null}
          {line.refundHold && line.refundHold.count > 0 ? (
            <em className="tid-tag is-refund-hold" title={`발주오라에서 아직 처리 전인 취소·반품 ${line.refundHold.count}건 — 환불할 것이라 세금계산서에서 뺐어요${line.refundHold.refunded > 0 ? "(환불 송금으로 이미 돌려줌)" : ""}`}>
              처리 전 취소·반품 {won(line.refundHold.amount)} 뺌{line.refundHold.refunded > 0 ? " · 환불함" : ""}
            </em>
          ) : null}
          {(line.refundHold?.withdrawnSent ?? 0) > 0 ? (
            <em className="tid-tag is-refund-check" title="DB센터에서 '송금했어요'로 표시했는데 발주오라에서 철회·거절된 요청이에요 — 판매가 그대로라 세금계산서에 넣었어요">송금했는데 발주오라 철회 · 확인</em>
          ) : null}
        </strong>
        <small>
          {side === "purchase" && <span className={`tid-line-kind is-${line.kind}`}>{LINE_KIND_LABELS[line.kind] ?? line.kind}</span>}
          {side === "sales"
            ? returned > 0
              ? <>주문 {line.quantity.toLocaleString("ko-KR")}개 · 취소·반품 {returned.toLocaleString("ko-KR")}개 → <b>{line.netQuantity.toLocaleString("ko-KR")}개</b></>
              : <>{line.netQuantity.toLocaleString("ko-KR")}개</>
            : <>{line.quantity.toLocaleString("ko-KR")}개</>}
          {" × "}{won(line.unitPrice)}
          {line.orderNo ? <span className="tid-order"> · 주문 {line.orderNo}</span> : null}
        </small>
      </div>
      <div className="tid-line-side">
        <b>{minus ? "−" : ""}{won(Math.abs(line.amount))}</b>
        {shippingNoteLines(line).map((note) => <small key={note.text} className={note.refund ? "is-refund" : undefined}>{note.text}</small>)}
      </div>
    </li>
  );
}

function CalcRows({ view, invoice }: { view: TaxInvoiceDetailView; invoice: TaxInvoiceDetailInvoice }) {
  if (view.side === "purchase" && view.commission) {
    const fee = view.commission;
    return (
      <dl className="tid-calc">
        <div><dt>판매 금액(배송비 빼고)</dt><dd>{won(fee.saleAmount)}</dd></div>
        {fee.returnAmount > 0 && <div><dt>− 취소·반품</dt><dd>−{won(fee.returnAmount)}</dd></div>}
        <div className="is-sub"><dt>= 판매 대금</dt><dd>{won(fee.netAmount)}</dd></div>
        <div><dt>× 판매 수수료율</dt><dd>{fee.rate}%</dd></div>
        <div className="is-sub"><dt>= 판매 수수료{view.settings.commissionVatIncluded ? "(부가세 포함)" : ""}</dt><dd>{won(fee.commission)}</dd></div>
        <div><dt>공급가액</dt><dd>{won(invoice.supply)}</dd></div>
        <div><dt>세액(10%)</dt><dd>{won(invoice.tax)}</dd></div>
        <div className="is-total"><dt>세금계산서 합계</dt><dd>{won(invoice.total)}</dd></div>
      </dl>
    );
  }
  const exempt = invoice.kind === "exempt";
  return (
    <dl className="tid-calc">
      <div><dt>상품 합계 ({invoice.productCount.toLocaleString("ko-KR")}가지)</dt><dd>{won(invoice.productGross)}</dd></div>
      {invoice.shippingTotal > 0 && <div><dt>+ 배송비</dt><dd>{won(invoice.shippingTotal)}</dd></div>}
      <div className="is-sub"><dt>= 합계{exempt ? "" : view.settings.vatIncluded ? "(부가세 포함)" : "(부가세 별도)"}</dt><dd>{won(exempt ? invoice.total : invoice.productGross + invoice.shippingTotal)}</dd></div>
      <div><dt>공급가액</dt><dd>{won(invoice.supply)}</dd></div>
      <div><dt>{exempt ? "세액(면세)" : "세액(10%)"}</dt><dd>{won(invoice.tax)}</dd></div>
      <div className="is-total"><dt>{exempt ? "계산서 합계" : "세금계산서 합계"}</dt><dd>{won(invoice.total)}</dd></div>
    </dl>
  );
}

function calcNote(view: TaxInvoiceDetailView, invoice: TaxInvoiceDetailInvoice) {
  if (view.side === "purchase") return `판매수수료 방식 공급사의 ${taxInvoiceMonthLabel(view.month)} 판매 대금 × 수수료율 = 판매 수수료 세금계산서(과세)예요. ${view.commission?.paid ? "수수료 입금을 확인해 '영수'로 나가요." : "수수료 입금 전이라 '청구'로 나가요."}`;
  if (invoice.kind === "exempt") return "면세 상품(농·축·수산물 등)과 해외 상품(🛒 해외직구·✈️ 해외 건강식품)은 세액이 없는 계산서(전자계산서)로 나가요 — 공급가액 = 판매 금액.";
  return view.settings.vatIncluded
    ? "판매 금액은 부가세 포함 금액이라 품목마다 ÷ 1.1 해 공급가액(원 단위 반올림)을 정하고, 나머지를 세액으로 나눠 더했어요."
    : "판매 금액을 공급가액으로 보고 세액 10%를 더했어요.";
}

export function TaxInvoiceDetailModal({ side, month, partnerKey, initialKind, busy, onClose, onIssue, onMarkIssued, onRevert }: {
  side: TaxInvoiceSide;
  month: string;
  partnerKey: string;
  initialKind?: TaxInvoiceKind | null;
  busy: boolean;
  onClose: () => void;
  onIssue: (targets: TaxInvoiceTarget[]) => void;
  onMarkIssued: (ids: string[], approvalNumber?: string) => void;
  /** 발행 완료 되돌리기(이 건) — 확인 창·요청은 발행 칸이 */
  onRevert?: (targets: TaxInvoiceTarget[]) => void;
}) {
  const [view, setView] = useState<TaxInvoiceDetailView | null>(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<TaxInvoiceKind | null>(initialKind ?? null);
  const [approval, setApproval] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await readData<TaxInvoiceDetailView>(await apiFetch(`/baljuora/admin/tax-invoices/detail?side=${side}&month=${month}&partner=${encodeURIComponent(partnerKey)}`, { silent: true }));
      setView(next);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "거래처 내역을 불러오지 못했어요.");
    }
  }, [side, month, partnerKey]);
  useEffect(() => { void load(); }, [load]);

  const invoice = useMemo(() => (view ? view.invoices.find((item) => item.kind === kind) ?? view.invoices[0] ?? null : null), [view, kind]);
  const days = useMemo(() => {
    if (!view) return [];
    if (side === "purchase" || !invoice) return view.days;
    return view.days
      .map((day) => {
        const lines = day.lines.filter((line) => line.kind === invoice.kind);
        return { ...day, lines, amount: lines.reduce((sum, line) => sum + line.amount, 0), shippingFee: lines.reduce((sum, line) => sum + line.shippingFee, 0) };
      })
      .filter((day) => day.lines.length > 0);
  }, [view, invoice, side]);

  const approvalText = approval.trim();
  const approvalOk = !approvalText || isTaxApprovalNumber(approvalText);
  const title = view?.partner.name ?? (side === "sales" ? "매출처" : "매입처");
  const issued = invoice?.status === "issued";
  const canIssue = Boolean(invoice && !issued && view && view.partner.problems.length === 0);
  const bounds = taxMonthBounds(month);
  const partial = Boolean(invoice?.range && (invoice.range.from !== bounds.from || invoice.range.to !== bounds.to));
  const shownPeriods = (invoice?.periods ?? []).filter((period) => period.from !== bounds.from || period.to !== bounds.to || (invoice?.periods ?? []).length > 1);
  const formWriteDate = invoice?.range ? invoice.range.to.replace(/-/g, "") : view?.writeDate ?? null;

  const footer = invoice ? (
    <div className="tid-foot">
      <div className="tid-foot-state">
        <StatusChip status={invoice.status} issuedAt={invoice.issuedAt} method={invoice.method} />
        {invoice.approvalNumber && <small>{issued ? `승인번호 ${invoice.approvalNumber}` : `되돌리기 전 승인번호 ${invoice.approvalNumber}`}</small>}
      </div>
      {invoice.status === "prepared" && invoice.recordId && (
        <label className="tid-approval">
          <span>승인번호(있으면)</span>
          <input value={approval} onChange={(event) => setApproval(event.target.value)} placeholder="예: 20261130-41000000-…" inputMode="text" aria-invalid={!approvalOk} />
        </label>
      )}
      <div className="tid-foot-actions">
        {invoice.status === "prepared" && invoice.recordId && (
          <button type="button" className="outline-button" disabled={busy || !approvalOk} onClick={() => onMarkIssued([invoice.recordId as string], approvalText || undefined)}>
            <CheckCircle2 size={15} aria-hidden="true" /> 발행 완료로 표시
          </button>
        )}
        {issued && onRevert && (
          <button type="button" className="outline-button" disabled={busy} onClick={() => onRevert([{ kind: invoice.kind, partnerKey }])} title="발행 완료 표시를 되돌려요 — 발행 전으로 돌아가 다시 발행할 수 있어요">
            {busy ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : <Undo2 size={15} aria-hidden="true" />} 발행 완료 되돌리기
          </button>
        )}
        {canIssue && (
          <button type="button" className="primary-action" disabled={busy} onClick={() => onIssue([{ kind: invoice.kind, partnerKey }])}>
            {busy ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
            {view?.inProgress ? "지금까지 바로빌로 발행" : invoice.status === "prepared" ? "이 건 다시 바로빌로 발행" : "이 건 바로빌로 발행"}
          </button>
        )}
      </div>
    </div>
  ) : null;

  return (
    <AdminSheetModal
      kicker={`${taxInvoiceMonthLabel(month)} · ${side === "sales" ? "매출처" : "매입처(판매 수수료)"}`}
      title={title}
      description={view ? `${formatTaxBusinessNumber(view.partner.businessNumber)}${view.partner.ceoName ? ` · 대표 ${view.partner.ceoName}` : ""}${view.partner.email ? ` · ${view.partner.email}` : ""}` : undefined}
      onClose={onClose}
      footer={footer}
      wide
      className="tid-modal"
    >
      {error && !view && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>{error}</span></p>}
      {!view && !error && <div className="admin-loading inline"><div className="spinner" /><span>내역을 불러오는 중…</span></div>}
      {view && (
        <div className="tid-body">
          {view.invoices.length > 1 && (
            <div className="tid-tabs" role="tablist" aria-label="세금계산서 종류">
              {view.invoices.map((item) => (
                <button key={item.kind} type="button" role="tab" aria-selected={invoice?.kind === item.kind} className={invoice?.kind === item.kind ? "is-on" : ""} onClick={() => setKind(item.kind)}>
                  <span className={`tix-kind is-${item.kind}`}>{item.kind === "taxable" ? "과세" : item.kind === "exempt" ? "면세" : "수수료"}</span>
                  <strong>{kindTabLabel(item.kind)}</strong>
                  <b>{won(item.total)}</b>
                </button>
              ))}
            </div>
          )}

          {view.partner.problems.length > 0 && (
            <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>공급받는자 정보가 모자라 발행할 수 없어요: {view.partner.problems.join(", ")} — {side === "sales" ? <a href="/admin/buyers">매출처(셀러)</a> : <a href="/admin/suppliers">공급사 관리</a>}에서 채워 주세요.</span></p>
          )}

          {invoice && (
            <p className="tid-summary">
              <span className={`tix-kind is-${invoice.kind}`}>{invoice.kind === "taxable" ? "과세" : invoice.kind === "exempt" ? "면세" : "수수료"}</span>
              <b>{TAX_INVOICE_KIND_LABELS[invoice.kind]} {won(invoice.total)}</b>
              <span>= 공급가액 {won(invoice.supply)}{invoice.kind === "exempt" ? "" : ` + 세액 ${won(invoice.tax)}`}</span>
              {invoice.changed && <em>기록한 뒤 금액이 바뀌었어요(취소·반품) — 다시 발행하면 새 금액으로</em>}
            </p>
          )}

          {invoice && (partial || shownPeriods.length > 0) && (
            <div className="tid-periods">
              {partial && invoice.range && (
                <p className="tid-period-now"><CalendarRange size={15} aria-hidden="true" /><span>{issued ? "발행한 기간" : "이번에 낼 기간"}: <b>{taxRangeText(invoice.range.from, invoice.range.to)}</b> 판매 · 작성일자 {invoice.range.to.replace(/-/g, ".")}{view.inProgress && !issued ? " (이번 달 진행 중 — 오늘까지)" : ""}</span></p>
              )}
              {shownPeriods.length > 0 && (
                <ul aria-label="발행한 기간">
                  {shownPeriods.map((period) => (
                    <li key={period.recordId} className={period.changed ? "is-changed" : ""}>
                      <CheckCircle2 size={13} aria-hidden="true" />
                      <b>{taxRangeText(period.from, period.to)}</b>
                      <span>{won(period.total)} · {TAX_INVOICE_METHOD_LABELS[period.method]}{period.approvalNumber ? ` · 승인 ${period.approvalNumber}` : ""}</span>
                      {period.changed && <small>발행 뒤 판매가 바뀌었어요(지금 {won(period.currentTotal)})</small>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <section className="tid-section" aria-label="날짜별 내역">
            <h3><CalendarDays size={17} aria-hidden="true" /> {side === "sales" ? "날짜별 구매 내역" : "날짜별 판매(수수료 기준)"} <small>{days.length.toLocaleString("ko-KR")}일 · {days.reduce((sum, day) => sum + day.lines.length, 0).toLocaleString("ko-KR")}줄</small></h3>
            {days.length === 0 ? (
              <p className="tix-empty">이 달 내역이 없어요.</p>
            ) : (
              <ol className="tid-days">
                {days.map((day) => (
                  <li key={day.date} className="tid-day">
                    <div className="tid-day-head">
                      <strong>{dayLabel(day.date)}</strong>
                      <span>{day.amount < 0 ? "−" : ""}{won(Math.abs(day.amount))}{day.shippingFee > 0 ? ` + 배송비 ${won(day.shippingFee)}` : ""}</span>
                    </div>
                    <ul>{day.lines.map((line, index) => <LineRow key={`${line.name}-${index}`} line={line} side={side} />)}</ul>
                  </li>
                ))}
              </ol>
            )}
            {view.truncated && <p className="tid-note">줄이 많아 앞의 1,500줄만 보여요(금액 계산은 전체).</p>}
            {side === "sales" && !view.settings.includeShipping && <p className="tid-note">배송비는 세금계산서에 넣지 않는 설정이에요(공급자 정보 설정).</p>}
          </section>

          {invoice && (
            <section className="tid-section" aria-label="금액 계산">
              <h3><Calculator size={17} aria-hidden="true" /> 이렇게 계산했어요</h3>
              <CalcRows view={view} invoice={invoice} />
              <p className="tid-note">{calcNote(view, invoice)}</p>
              {invoice.items.length < invoice.productCount + (invoice.shippingTotal > 0 ? 1 : 0) && <p className="tid-note">세금계산서 품목은 4줄까지라 상품이 많으면 '○○ 외 N건'으로 묶었어요(금액은 같아요).</p>}
            </section>
          )}

          {invoice && (
            <section className="tid-section" aria-label="세금계산서 양식">
              <h3><FileText size={17} aria-hidden="true" /> 이런 양식으로 나가요 <small>{invoice.kind === "exempt" ? "전자계산서" : "전자세금계산서"}</small></h3>
              <TaxInvoiceFormPreview
                kind={invoice.kind}
                month={view.month}
                supplier={view.supplier}
                receiver={view.partner}
                writeDate={formWriteDate}
                items={invoice.items}
                supply={invoice.supply}
                tax={invoice.tax}
                total={invoice.total}
                receiptType={invoice.receiptType}
                approvalNumber={issued ? invoice.approvalNumber : null}
                status={invoice.status}
              />
              <p className="tid-note">
                {view.partner.email ? `바로빌로 발행하면 공급받는자 이메일(${view.partner.email})로 보내져요.` : `공급받는자 이메일이 없어 받는 쪽에 메일이 가지 않아요(국세청에는 전송돼요) — ${side === "sales" ? "매출처(셀러)" : "공급사 관리"} 정보에 이메일을 넣어 주세요.`}
              </p>
            </section>
          )}
        </div>
      )}
    </AdminSheetModal>
  );
}
