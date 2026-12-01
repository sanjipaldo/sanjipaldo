// 공급사 정산 '지급 완료' → 실제로 보낸 금액 적기(2026-11-30 관리자 요청 "우리가 입금한 금액과 DB센터 지급 합계가 조금 다르다 —
// 재무 회계를 맞춰 주면 지급 완료를 누르겠다"). 입금액(기본 = 지급 합계)·입금일(기본 오늘)·메모를 적으면 DB센터 장부가 통장과 같아지고,
// 공급사 센터에도 그 금액이 '입금 완료'로 보여요. 계산과 다르면 차이를 적어 두고 다음 정산에 '지난 정산 차이'로 알려 줘요.
// 메모는 두고푸드 마스터만 봅니다(2026-11-30 관리자 요청 — 공급사 센터 응답에서 뺌).
// '오늘 지급할 것'·'송금 진행'에서 열면 그 건의 정산 종류·기간(kind·period)과 보낸 금액(initialAmount)을 받아요.
import { useEffect, useMemo, useState } from "react";
import { Truck } from "lucide-react";
import { seoulDateKey, type SettlementRecordKind } from "@repo/shared/supplier-portal";
import { AdminSheetModal } from "./admin-sheet-modal";
import { won } from "./sales-admin-shared";
import { carryLabel } from "./settlement-labels";

export type SupplierPayoutTarget = {
  supplierName: string;
  periodLabel: string;
  goodsAmount: number;
  shippingFee: number;
  /** DB센터가 계산한 지급 합계(물품 대금 + 배송비) */
  payoutAmount: number;
  /** 지난 정산까지 계산보다 더(+)·덜(−) 보낸 금액의 합 */
  carryBefore: number;
  /** carryBefore 중 취소·반품만 있어 0원보다 작았던 지난 정산 기간 몫(공급사가 돌려줄 금액) */
  carryMinus?: number;
  /** 이미 적은 입금 기록(입금액 고치기) */
  paid: { amount: number; paidOn: string | null; recordedPayout: number } | null;
  memo: string;
  /** 정산 표에서 보고 있는 기간이 아닌 건(오늘 지급할 것·송금 진행): 그 건의 정산 종류·기간 */
  kind?: SettlementRecordKind;
  period?: string;
  /** 처음 채울 입금액(송금 진행에서 보낸 금액 · 오늘 지급할 것의 보낼 금액). 없으면 지급 합계 */
  initialAmount?: number;
  /** 저장된 메모를 모르는 건(오늘 지급할 것): 메모 칸을 비워 두면 저장된 메모를 그대로 둬요 */
  memoUnknown?: boolean;
};

export type SupplierPayoutValue = { paidAmount: number; paidOn: string; memo: string };

/** "1,431,500" → 1431500 (숫자만), 비었으면 null */
export function parseWonInput(text: string) {
  const digits = text.replace(/[^\d]/g, "");
  return digits ? Number(digits) : null;
}

function formatWonInput(value: number | null) {
  return value === null ? "" : value.toLocaleString("ko-KR");
}

export function SupplierPayoutModal({ target, busy, onClose, onSubmit }: {
  target: SupplierPayoutTarget;
  busy: boolean;
  onClose: () => void;
  onSubmit: (value: SupplierPayoutValue) => void;
}) {
  const editing = Boolean(target.paid);
  // 고칠 때의 기준 = 그때 계산한 지급 합계, 처음 적을 때 = 지금 지급 합계
  const base = target.paid ? target.paid.recordedPayout : target.payoutAmount;
  const startAmount = target.paid ? target.paid.amount : target.initialAmount ?? target.payoutAmount;
  const [amountText, setAmountText] = useState(() => formatWonInput(startAmount));
  const [paidOn, setPaidOn] = useState(() => target.paid?.paidOn ?? seoulDateKey());
  const [memo, setMemo] = useState(target.memo);
  useEffect(() => {
    setAmountText(formatWonInput(target.paid ? target.paid.amount : target.initialAmount ?? target.payoutAmount));
    setPaidOn(target.paid?.paidOn ?? seoulDateKey());
    setMemo(target.memo);
  }, [target]);

  const amount = parseWonInput(amountText);
  const diff = amount === null ? 0 : amount - base;
  const withCarry = target.payoutAmount - target.carryBefore;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(paidOn);
  const canSubmit = amount !== null && validDate && !busy;
  const diffText = useMemo(() => {
    if (amount === null) return "입금한 금액을 적어 주세요.";
    if (diff === 0) return "계산한 지급 합계와 같아요.";
    return diff < 0
      ? `계산보다 ${won(-diff)} 덜 보냈어요 — 다음 정산에 '지난 정산 덜 보냄 ${won(-diff)}'으로 알려 드려요.`
      : `계산보다 ${won(diff)} 더 보냈어요 — 다음 정산에 '지난 정산 더 보냄 ${won(diff)}'으로 알려 드려요.`;
  }, [amount, diff]);

  const submit = () => {
    if (!canSubmit || amount === null) return;
    onSubmit({ paidAmount: amount, paidOn, memo: memo.trim() });
  };

  return (
    <AdminSheetModal
      kicker={`${target.periodLabel} · ${editing ? "입금액 고치기" : "지급 완료"}`}
      title={`${target.supplierName} 입금 기록`}
      description="통장에서 실제로 보낸 금액을 적으면 DB센터 장부가 통장과 같아지고, 공급사 센터에도 이 금액이 '입금 완료'로 보여요."
      onClose={onClose}
      className="ssa-pay-modal"
      footer={(
        <div className="ssa-pay-foot">
          <button type="button" className="outline-button" onClick={onClose} disabled={busy}>취소</button>
          <button type="button" className="primary-action" onClick={submit} disabled={!canSubmit}>{editing ? "입금액 고치기" : "지급 완료로 기록"}</button>
        </div>
      )}
    >
      <form className="ssa-pay-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <dl className="ssa-pay-calc">
          <div><dt>물품 대금</dt><dd>{won(target.goodsAmount)}</dd></div>
          <div><dt><Truck size={13} aria-hidden="true" /> 배송비</dt><dd>{won(target.shippingFee)}</dd></div>
          <div className="is-total"><dt>DB센터 지급 합계{editing && target.paid && target.paid.recordedPayout !== target.payoutAmount ? " (기록 때)" : ""}</dt><dd>{won(base)}</dd></div>
        </dl>
        {!editing && target.carryBefore !== 0 && (
          <div className={`ssa-pay-carry ${target.carryBefore < 0 ? "is-less" : "is-more"}`}>
            {(target.carryMinus ?? 0) > 0
              ? <span>{carryLabel(target.carryBefore, target.carryMinus ?? 0)} — 취소·반품만 있던 지난 정산 기간 금액은 공급사가 돌려줄 금액이라 이번에 빼요.</span>
              : <span>지난 정산까지 계산보다 <b>{won(Math.abs(target.carryBefore))} {target.carryBefore < 0 ? "덜" : "더"}</b> 보냈어요.</span>}
            <button type="button" className="outline-button" onClick={() => setAmountText(formatWonInput(Math.max(0, withCarry)))}>함께 정리 → {won(Math.max(0, withCarry))}</button>
          </div>
        )}
        <label className="ssa-pay-field">
          <span>입금한 금액</span>
          <div className="ssa-pay-amount">
            <input
              value={amountText}
              onChange={(event) => { const next = parseWonInput(event.target.value); setAmountText(formatWonInput(next)); }}
              inputMode="numeric"
              autoComplete="off"
              aria-label="입금한 금액"
            />
            <em>원</em>
          </div>
          <button type="button" className="ssa-pay-same" onClick={() => setAmountText(formatWonInput(base))}>지급 합계와 같게</button>
        </label>
        <p className={`ssa-pay-diff ${amount === null ? "is-empty" : diff < 0 ? "is-less" : diff > 0 ? "is-more" : "is-same"}`} role="status">{diffText}</p>
        <label className="ssa-pay-field">
          <span>입금일</span>
          <input type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} aria-label="입금일" />
        </label>
        <label className="ssa-pay-field">
          <span>메모 <small>두고푸드 마스터만 봐요 · 공급사에게는 안 보여요{target.memoUnknown ? " · 비워 두면 적어 둔 메모 그대로" : ""}</small></span>
          <input value={memo} onChange={(event) => setMemo(event.target.value)} maxLength={500} placeholder="예: 국민 11/30 입금" aria-label="메모" />
        </label>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </AdminSheetModal>
  );
}
