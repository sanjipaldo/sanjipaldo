// 공급사 정산 '송금 진행'(2026-11-30 관리자 요청 "지급 완료 옆에 [송금진행] 버튼 — 우리가 운영하는 하나은행 자금이 해당 계좌로 DB센터에서
// 자동으로 입금되게"). DB센터가 은행 계좌에서 직접 돈을 보내려면 은행(하나은행 기업뱅킹 이체·펌뱅킹 API) 또는 지급대행 서비스와 계약해
// 받은 이용 기관 코드·인증 키가 있어야 해서 아직 붙이지 않았어요(코드·문서에 넣지 않고 서버 비밀 값으로만 다룰 것).
// 지금은 보낼 금액·입금 계좌를 한 화면에 모아 복사 → 은행 앱·기업뱅킹에서 보내고 → '보냈어요 · 지급 완료로 기록'으로 입금 기록 창을 엽니다.
import { CheckCircle2, ClipboardCopy, Info, Landmark, Send, TriangleAlert, Truck } from "lucide-react";
import { toast } from "sonner";
import type { SupplierBankAccount } from "@repo/shared/supplier-invoice";
import { AdminSheetModal } from "./admin-sheet-modal";
import { won } from "./sales-admin-shared";

export type SupplierTransferTarget = {
  supplierName: string;
  /** "11.23 ~ 11.29 판매분" */
  periodLabel: string;
  /** "11월 30일(월) 지급" · "11월 27일(금) 지급일 · 3일 지남" */
  dueLabel: string;
  goodsAmount: number;
  shippingFee: number;
  /** DB센터가 계산한 지급 합계 */
  payoutAmount: number;
  /** 이번에 함께 정리할 지난 차이(+ 더 보냄 · − 덜 보냄) */
  carry: number;
  /** 보낼 금액 = 지급 합계 − 지난 차이 */
  suggested: number;
  account: SupplierBankAccount | null;
};

async function copyText(text: string) {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** 계좌번호는 숫자만(은행 앱 대부분이 붙임표 없이 받음) */
export function accountDigits(accountNumber: string) {
  return accountNumber.replace(/[^\d]/g, "");
}

export function SupplierTransferModal({ target, onClose, onSent, onAddAccount }: {
  target: SupplierTransferTarget;
  onClose: () => void;
  /** 보냈어요 → 입금 기록 창(보낸 금액 = 보낼 금액) */
  onSent: (amount: number) => void;
  /** 계좌가 없을 때: 거래명세서 창에서 입금 계좌 넣기 */
  onAddAccount?: () => void;
}) {
  const account = target.account;
  const copy = async (text: string, label: string) => {
    if (await copyText(text)) toast.success(`${label} 복사했어요.`);
    else toast.error("복사하지 못했어요. 글자를 길게 눌러 직접 복사해 주세요.");
  };
  const summary = account ? `${account.bankName} ${account.accountNumber} ${account.accountHolder} ${won(target.suggested)}` : "";

  return (
    <AdminSheetModal
      kicker={`${target.periodLabel} · 송금 진행`}
      title={`${target.supplierName}에 보내기`}
      description="보낼 금액과 입금 계좌를 복사해 하나은행(기업뱅킹·앱)에서 보낸 뒤, 아래 '보냈어요'를 눌러 지급 완료로 기록해요."
      onClose={onClose}
      className="ssa-transfer-modal"
      footer={(
        <div className="ssa-pay-foot">
          <button type="button" className="outline-button" onClick={onClose}>닫기</button>
          <button type="button" className="primary-action" onClick={() => onSent(target.suggested)}><CheckCircle2 size={16} aria-hidden="true" /> 보냈어요 · 지급 완료로 기록</button>
        </div>
      )}
    >
      <div className="ssa-transfer">
        <section className="ssa-transfer-amount" aria-label="보낼 금액">
          <span>보낼 금액 <small>{target.dueLabel}</small></span>
          <strong>{won(target.suggested)}</strong>
          <button type="button" className="ssa-copy" onClick={() => void copy(String(target.suggested), "금액(숫자만)을")}><ClipboardCopy size={14} aria-hidden="true" /> 금액 복사</button>
          <dl className="ssa-pay-calc">
            <div><dt>물품 대금</dt><dd>{won(target.goodsAmount)}</dd></div>
            <div><dt><Truck size={13} aria-hidden="true" /> 배송비</dt><dd>{won(target.shippingFee)}</dd></div>
            <div className="is-total"><dt>DB센터 지급 합계</dt><dd>{won(target.payoutAmount)}</dd></div>
            {target.carry !== 0 && (
              <div className={`ssa-transfer-carry ${target.carry < 0 ? "is-less" : "is-more"}`}>
                <dt>지난 정산 {target.carry < 0 ? "덜" : "더"} 보냄 함께 정리</dt>
                <dd>{target.carry < 0 ? "+" : "−"}{won(Math.abs(target.carry))}</dd>
              </div>
            )}
          </dl>
        </section>

        {account ? (
          <section className="ssa-transfer-account" aria-label="입금 계좌">
            <div className="ssa-transfer-bank"><Landmark size={18} aria-hidden="true" /><b>{account.bankName}</b><span>예금주 {account.accountHolder}</span></div>
            <p className="ssa-transfer-number">{account.accountNumber}</p>
            <div className="ssa-transfer-copies">
              <button type="button" className="ssa-copy" onClick={() => void copy(accountDigits(account.accountNumber), "계좌번호(숫자만)를")}><ClipboardCopy size={14} aria-hidden="true" /> 계좌번호 복사</button>
              <button type="button" className="ssa-copy" onClick={() => void copy(summary, "은행·계좌·예금주·금액을")}><ClipboardCopy size={14} aria-hidden="true" /> 모두 복사</button>
            </div>
          </section>
        ) : (
          <section className="ssa-transfer-account is-missing" role="alert">
            <p><TriangleAlert size={16} aria-hidden="true" /> <span><b>입금 계좌가 없어요.</b> 공급사 센터 '내 정보'에서 공급사가 넣거나, 거래명세서 창에서 두고푸드가 넣을 수 있어요.</span></p>
            {onAddAccount && <button type="button" className="outline-button" onClick={onAddAccount}>거래명세서에서 입금 계좌 넣기</button>}
          </section>
        )}

        <ol className="ssa-transfer-steps">
          <li><b>복사</b> 금액·계좌번호를 복사해요.</li>
          <li><b>보내기</b> 하나은행 기업뱅킹·앱에서 위 계좌로 보내요. 받는 분 통장 표시는 "두고푸드"로 두면 공급사가 알아보기 쉬워요.</li>
          <li><b>기록</b> 보낸 뒤 '보냈어요'를 누르면 입금액·입금일을 적고 지급 완료로 바뀌어요. 공급사 센터에는 '입금 완료'와 '세금계산서 발행 대기'가 보여요.</li>
        </ol>

        <details className="ssa-transfer-auto">
          <summary><Info size={15} aria-hidden="true" /> DB센터에서 바로 보내기(자동 송금)는 왜 안 되나요?</summary>
          <p>DB센터가 하나은행 계좌에서 직접 돈을 보내려면 하나은행 기업뱅킹의 <b>이체(펌뱅킹) API</b>나 <b>지급대행 서비스</b>를 계약해야 해요. 계약하면 은행이 주는 이용 기관 코드·인증 키를 서버에 안전하게 넣고, 이 버튼에서 금액·계좌를 확인한 뒤 바로 보내도록 붙일 수 있어요(보낸 결과로 지급 완료도 저절로).</p>
          <p>그 전까지는 이 창에서 복사해 은행에서 보내 주세요. 실수로 두 번 보내지 않게, 지급 완료로 기록한 건은 '오늘 지급할 것'에서 빠져요.</p>
        </details>
        <p className="ssa-transfer-note"><Send size={13} aria-hidden="true" /> 보낸 금액이 계산과 다르면 입금 기록 창에서 실제 금액을 적어 주세요. 차이는 다음 정산에 '지난 정산 차이'로 알려 드려요.</p>
      </div>
    </AdminSheetModal>
  );
}
