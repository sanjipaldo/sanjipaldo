// 판매 수수료 표시(2026-12-01 관리자 요청 "판매수수료인 경우 [판매수수료 적용] 물품 대금 + 배송비, 그 밑에 빗금을 쳐서 판매 수수료 10%(물품대금만)
// — 판매 수수료는 월초에 한 번에 받으니 정산서에는 그렇게 나오고, 주 정산이면 합산해서 익월 초에 10% 판매 수수료(영업 대행) 정산서를 보낸다").
// 관리자 공급사 정산 표 '지급 합계' 칸 · 오늘 지급할 것 · 송금 진행 창 · 공급사 센터 정산 금액이 같이 씁니다.
// 지급 합계(물품 대금 + 배송비)에서 판매 수수료는 빼지 않고, 빗금 칸으로 따로 보여 줍니다.
import {
  COMMISSION_APPLIED_LABEL,
  commissionBillingText,
  commissionShare,
  commissionShareLabel,
  type SupplierSettlementCycle
} from "@repo/shared/supplier-portal";
import "./commission-fee.css";

const wonText = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;

/** [판매수수료 적용] 꼬리표 */
export function CommissionAppliedTag({ className }: { className?: string }) {
  return <span className={`cfee-tag${className ? ` ${className}` : ""}`}>{COMMISSION_APPLIED_LABEL}</span>;
}

/**
 * 빗금 칸: "판매 수수료 10% (물품 대금만) · 129,550원 · 합산해 다음 달 1~3일 청구".
 * goodsAmount = 그 기간 물품 대금(판매 금액 100%). 취소·반품만 있는 기간은 마이너스(다음 달 판매 수수료에서 빠짐).
 */
export function CommissionFeeHatch({ goodsAmount, rate, cycle, wide = false, className }: { goodsAmount: number; rate: number; cycle: SupplierSettlementCycle; wide?: boolean; className?: string }) {
  const share = commissionShare(goodsAmount, rate);
  return (
    <span className={`cfee-hatch${share < 0 ? " is-minus" : ""}${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`} title={commissionBillingText(cycle)}>
      {/* 칸 폭이 좁으면(표 칸) 이름 · 금액 · 안내를 한 줄씩, 넓으면 이름과 금액을 한 줄에(컨테이너 쿼리) */}
      <span className="cfee-hatch-body">
        <span className="cfee-hatch-label">{commissionShareLabel(rate)}</span>
        <b className="cfee-hatch-amount">{wonText(share)}</b>
        <small className="cfee-hatch-note">{share < 0 ? "취소·반품만 있어 다음 달 판매 수수료에서 빠져요" : commissionBillingText(cycle, !wide)}</small>
      </span>
    </span>
  );
}
