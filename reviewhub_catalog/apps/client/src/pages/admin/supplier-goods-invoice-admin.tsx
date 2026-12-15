// 물품 대금 세금계산서(공급사 → 두고푸드) 발행 상태(2026-11-30 관리자 요청 "20,200원 송금 완료하면 '세금계산서 발행 대기중',
// 명일엠에스가 우리 쪽으로 발행해 주면 '세금계산서 발행 완료'로 바뀌게 — 지금보다 조금 더 자동화").
// 지급 완료(입금)한 기간만 상태가 생겨요: 발행 대기 → (공급사가 공급사 센터에서 '발행했어요') 공급사 발행 알림 · 확인 필요 → (두고푸드가 홈택스
// 매입 세금계산서에서 확인) 발행 완료. 공급사 알림 없이도 '발행 확인'으로 바로 완료할 수 있어요. 금액 = 실제로 입금한 금액.
// 홈택스에서 저절로 확인하려면 매입 세금계산서를 읽어 오는 연계 서비스(팝빌·바로빌 등) 계약과 인증서 등록이 필요해 아직 붙이지 않았어요.
import { useEffect, useState } from "react";
import { BellRing, FileCheck2, Receipt, Undo2 } from "lucide-react";
import { GOODS_INVOICE_STATUS_LABELS, seoulDateKey, type GoodsInvoiceView } from "@repo/shared/supplier-portal";
import { AdminSheetModal } from "./admin-sheet-modal";
import { won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";

export type GoodsInvoiceConfirmTarget = {
  supplierName: string;
  periodLabel: string;
  info: GoodsInvoiceView;
};

export type GoodsInvoiceConfirmValue = { approvalNo: string | null; issuedOn: string };

function detailText(info: GoodsInvoiceView) {
  if (info.status === "waiting") return `${won(info.amount)} · 공급사 → 두고푸드`;
  // 표 칸이 좁아 승인번호는 끝 8자리만(전체는 '발행 확인' 창에)
  const parts = [info.issuedOn ? `${shortDay(info.issuedOn)} 발행` : "발행", info.approvalNo ? `승인번호 …${info.approvalNo.replace(/-/g, "").slice(-8)}` : null, won(info.amount)];
  return parts.filter(Boolean).join(" · ");
}

export function GoodsInvoiceChip({ info, busy, supplierName, onConfirm, onUndo }: {
  info: GoodsInvoiceView;
  busy: boolean;
  supplierName: string;
  onConfirm: () => void;
  onUndo: () => void;
}) {
  const Icon = info.status === "confirmed" ? FileCheck2 : info.status === "reported" ? BellRing : Receipt;
  return (
    <span className={`ssa-gi is-${info.status}`}>
      <span className="ssa-gi-label">
        <Icon size={13} aria-hidden="true" />
        <span>{GOODS_INVOICE_STATUS_LABELS[info.status]}</span>
        {info.status === "confirmed" && <button type="button" className="ssa-invoice-undo" onClick={onUndo} disabled={busy} aria-label={`${supplierName} 세금계산서 발행 완료 되돌리기`} title="발행 대기로 되돌리기"><Undo2 size={12} /></button>}
      </span>
      <small>{detailText(info)}</small>
      {info.status !== "confirmed" && <button type="button" className="ssa-gi-confirm" onClick={onConfirm} disabled={busy} aria-label={`${supplierName} 세금계산서 발행 확인`}>발행 확인</button>}
    </span>
  );
}

export function GoodsInvoiceConfirmModal({ target, busy, onClose, onSubmit }: {
  target: GoodsInvoiceConfirmTarget;
  busy: boolean;
  onClose: () => void;
  onSubmit: (value: GoodsInvoiceConfirmValue) => void;
}) {
  const [approvalNo, setApprovalNo] = useState(target.info.approvalNo ?? "");
  const [issuedOn, setIssuedOn] = useState(target.info.issuedOn ?? seoulDateKey());
  useEffect(() => {
    setApprovalNo(target.info.approvalNo ?? "");
    setIssuedOn(target.info.issuedOn ?? seoulDateKey());
  }, [target]);
  const cleaned = approvalNo.replace(/\s+/g, "");
  // 홈택스 승인번호 끝 8자리에는 영문 소문자가 섞일 수 있어요(2026-12-15 — 서버 cleanApprovalNo와 같은 규칙)
  const approvalOk = cleaned === "" || (/^[0-9A-Za-z-]+$/.test(cleaned) && cleaned.replace(/\D/g, "").length >= 8 && cleaned.length <= 40);
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(issuedOn);
  const canSubmit = approvalOk && dateOk && !busy;
  const submit = () => { if (canSubmit) onSubmit({ approvalNo: cleaned || null, issuedOn }); };
  const reported = target.info.status === "reported";

  return (
    <AdminSheetModal
      kicker={`${target.periodLabel} · 물품 대금 세금계산서`}
      title={`${target.supplierName} 세금계산서 확인`}
      description={reported
        ? "공급사가 세금계산서를 발행했다고 알렸어요. 홈택스 › 전자세금계산서 › 매입 목록에서 금액을 확인한 뒤 '발행 완료로 표시'를 눌러 주세요."
        : "홈택스 › 전자세금계산서 › 매입 목록에서 이 공급사가 보낸 세금계산서(면세 상품은 계산서)를 찾아 금액을 확인한 뒤 '발행 완료로 표시'를 눌러 주세요."}
      onClose={onClose}
      className="ssa-pay-modal ssa-gi-modal"
      footer={(
        <div className="ssa-pay-foot">
          <button type="button" className="outline-button" onClick={onClose} disabled={busy}>취소</button>
          <button type="button" className="primary-action" onClick={submit} disabled={!canSubmit}><FileCheck2 size={16} aria-hidden="true" /> 발행 완료로 표시</button>
        </div>
      )}
    >
      <form className="ssa-pay-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <dl className="ssa-pay-calc">
          <div className="is-total"><dt>세금계산서 금액(두고푸드가 입금한 금액)</dt><dd>{won(target.info.amount)}</dd></div>
          {reported && target.info.reportedAt && <div><dt>공급사 알림</dt><dd>{new Date(target.info.reportedAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</dd></div>}
        </dl>
        <label className="ssa-pay-field">
          <span>승인번호 <small>선택 · 홈택스 24자리(예: 20261130-41000012-3456abcd)</small></span>
          <input value={approvalNo} onChange={(event) => setApprovalNo(event.target.value)} inputMode="text" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" maxLength={40} placeholder="비워 둬도 돼요" aria-label="승인번호" aria-invalid={!approvalOk} />
        </label>
        {!approvalOk && <p className="ssa-pay-diff is-empty" role="alert">승인번호는 숫자·영문과 붙임표(-)로 적어 주세요(홈택스 24자리).</p>}
        <label className="ssa-pay-field">
          <span>발행일</span>
          <input type="date" value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} aria-label="발행일" />
        </label>
        <p className="ssa-gi-note">공급사 센터에도 '세금계산서 확인 완료'로 보여요. 잘못 눌렀으면 표의 되돌리기(↺)로 '발행 대기'로 돌릴 수 있어요.</p>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </AdminSheetModal>
  );
}
