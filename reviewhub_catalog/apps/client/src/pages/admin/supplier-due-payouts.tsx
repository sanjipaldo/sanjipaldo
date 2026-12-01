// 공급사 정산 맨 위 '오늘 지급할 것'(2026-11-30 관리자 요청 "어떤 공급처는 매일(당일) 정산, 어떤 업체는 주 정산, 어떤 업체는 월 정산인데
// 들어온 날짜 기준으로 오늘 처리해야 할 지급 (N)건, 누르면 얼마를 지급하면 좋은지 딱 보이게").
// 서버 GET /api/baljuora/admin/settlements/due: 지급일이 오늘인 것(매일 정산 = 오늘 판매분, 주 정산 = 월요일에 지난주 판매분, 월 정산 = 1~3일에
// 지난달 판매분) + 지급일이 지났는데 아직 지급 대기인 것(밀린 지급, 매일 14일 · 주 8주 · 월 2달까지). 공급사마다 지난 정산 차이는
// 가장 오래된 건에서 한 번만 정리하고(보낼 금액), 입금 계좌를 함께 보여 줘요. 카드의 '송금 진행'·'지급 완료'는 정산 표와 같은 창을 엽니다.
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronRight, Landmark, Send, Wallet } from "lucide-react";
import {
  SUPPLIER_CYCLE_LABELS,
  formatPayoutLabel,
  type SupplierSettlementType
} from "@repo/shared/supplier-portal";
import type { SupplierBankAccount } from "@repo/shared/supplier-invoice";
import { AdminSheetModal } from "./admin-sheet-modal";
import { won } from "./sales-admin-shared";
import { carryLabel, dayTitle, daysBetween, periodTitle } from "./settlement-labels";
import { CommissionAppliedTag, CommissionFeeHatch } from "@/components/settlement/CommissionFee";

export type DuePayoutItem = {
  kind: "weekly" | "monthly" | "daily";
  period: string;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  due: "today" | "overdue";
  supplierName: string;
  supplierId: string | null;
  type: SupplierSettlementType;
  commissionRate: number;
  goodsAmount: number;
  shippingFee: number;
  payoutAmount: number;
  costAmount: number;
  /** 이 건에서 함께 정리할 지난 차이(+ 더 보냄 · − 덜 보냄) — 공급사의 가장 오래된 건에만 */
  carry: number;
  /** carry 중 취소·반품만 있던 지난 정산 기간 몫(공급사가 돌려줄 금액, 예전 서버는 없음) */
  carryMinus?: number;
  /** 보낼 금액 = 지급 합계 − 지난 차이 */
  suggested: number;
  account: SupplierBankAccount | null;
};
export type DuePayoutTotals = { count: number; amount: number; suggested: number };
export type DuePayoutsData = { today: string; items: DuePayoutItem[]; totals: { today: DuePayoutTotals; overdue: DuePayoutTotals } };

/** "오늘 지급" · "12월 1~3일 지급(오늘까지 3일)" · "11월 27일(금) 지급일 · 3일 지남" */
export function dueLabel(item: Pick<DuePayoutItem, "due" | "payoutFrom" | "payoutTo">, today: string) {
  const label = formatPayoutLabel({ payoutStart: item.payoutFrom, payoutEnd: item.payoutTo });
  if (item.due === "overdue") return `${label} 지급일 · ${daysBetween(item.payoutTo, today)}일 지남`;
  if (item.payoutFrom === item.payoutTo) return "오늘 지급";
  const left = daysBetween(today, item.payoutTo);
  return left > 0 ? `${label} 지급 · ${left}일 남음` : `${label} 지급 · 오늘까지`;
}

/** 판매수수료 방식인데 발주오라 매입원가 합계가 판매 금액보다 작으면(원가로 보내는 거래일 수 있음) 알려 줄 금액 */
export function costHint(item: Pick<DuePayoutItem, "type" | "costAmount" | "goodsAmount">) {
  return item.type === "commission" && item.costAmount > 0 && item.costAmount < item.goodsAmount ? item.costAmount : null;
}

export function DuePayoutsBanner({ data, failed, onOpen, onRetry }: { data: DuePayoutsData | null; failed: boolean; onOpen: () => void; onRetry: () => void }) {
  if (!data) {
    if (failed) {
      return (
        <div className="ssa-due is-failed" role="status">
          <AlertTriangle size={16} aria-hidden="true" /><span>오늘 지급할 것을 불러오지 못했어요.</span>
          <button type="button" className="ssa-due-retry" onClick={onRetry}>다시 불러오기</button>
        </div>
      );
    }
    return <div className="ssa-due is-loading" role="status" aria-busy="true"><CalendarClock size={16} aria-hidden="true" /><span>오늘 지급할 것을 확인하는 중…</span></div>;
  }
  const { today, overdue } = data.totals;
  if (today.count === 0 && overdue.count === 0) {
    return (
      <div className="ssa-due is-clear" role="status">
        <CheckCircle2 size={17} aria-hidden="true" />
        <span><b>{dayTitle(data.today)} 오늘 지급할 것이 없어요.</b> 매일·주·월 정산 공급사 모두 지급을 마쳤어요.</span>
      </div>
    );
  }
  return (
    <button type="button" className={`ssa-due is-todo${overdue.count > 0 ? " has-overdue" : ""}`} onClick={onOpen} aria-haspopup="dialog">
      <span className="ssa-due-icon" aria-hidden="true"><Wallet size={20} /></span>
      <span className="ssa-due-main">
        <small>{dayTitle(data.today)} · 매일·주·월 정산을 날짜에 맞춰 모았어요</small>
        <strong>오늘 지급할 것 <b>{today.count.toLocaleString("ko-KR")}건</b>{today.count > 0 && <em>{won(today.suggested)}</em>}</strong>
        {overdue.count > 0 && <span className="ssa-due-overdue"><AlertTriangle size={13} aria-hidden="true" /> 밀린 지급 {overdue.count.toLocaleString("ko-KR")}건 · {won(overdue.suggested)}</span>}
      </span>
      <span className="ssa-due-go">지급할 금액 보기 <ChevronRight size={16} aria-hidden="true" /></span>
    </button>
  );
}

function DueCard({ item, today, busy, onTransfer, onPaid, onShow }: {
  item: DuePayoutItem;
  today: string;
  busy: boolean;
  onTransfer: (item: DuePayoutItem) => void;
  onPaid: (item: DuePayoutItem) => void;
  onShow: (item: DuePayoutItem) => void;
}) {
  const cost = costHint(item);
  return (
    <li className={`ssa-due-card is-${item.due}`}>
      <div className="ssa-due-card-head">
        <strong>{item.supplierName}</strong>
        <span className="ssa-due-tags">
          <span className={`ssa-due-cycle is-${item.kind}`}>{SUPPLIER_CYCLE_LABELS[item.kind]}</span>
          <span className={`ssa-type is-${item.type}`}>{item.type === "commission" ? `판매수수료 ${item.commissionRate}%` : "도매(매입)"}</span>
        </span>
      </div>
      <p className="ssa-due-period"><span>{periodTitle(item.kind, item.period)}</span><b className={item.due === "overdue" ? "is-late" : ""}>{dueLabel(item, today)}</b></p>
      <div className="ssa-due-money">
        <span>보낼 금액</span>
        <strong>{won(item.suggested)}</strong>
        {item.type === "commission" && <CommissionAppliedTag className="ssa-due-fee-tag" />}
        <small className="ssa-due-calc"><span>물품 대금 {won(item.goodsAmount)}</span> + <span>배송비 {won(item.shippingFee)}</span> = <span>지급 합계 {won(item.payoutAmount)}</span></small>
        {item.carry !== 0 && <small className={`ssa-carry ${item.carry < 0 ? "is-less" : "is-more"}`}>{carryLabel(item.carry, item.carryMinus ?? 0)} 함께 정리</small>}
        {cost !== null && <small className="ssa-due-cost">발주오라 매입원가 합계 {won(cost)} · 원가로 보내는 거래면 정산 방식을 '일반 도매(매입)'로</small>}
        {/* 판매수수료(2026-12-01): 판매 수수료는 보낼 금액에서 빼지 않고 빗금 칸으로 — 다음 달 1~3일 판매 수수료(영업 대행) 정산서로 따로 청구 */}
        {item.type === "commission" && item.goodsAmount !== 0 && <CommissionFeeHatch goodsAmount={item.goodsAmount} rate={item.commissionRate} cycle={item.kind} />}
      </div>
      <p className={`ssa-due-account${item.account ? "" : " is-missing"}`}>
        <Landmark size={14} aria-hidden="true" />
        {item.account ? <span>{item.account.bankName} <b>{item.account.accountNumber}</b> · {item.account.accountHolder}</span> : <span>입금 계좌 없음 · 송금 진행에서 넣을 수 있어요</span>}
      </p>
      <div className="ssa-due-actions">
        <button type="button" className="primary-action" onClick={() => onTransfer(item)} disabled={busy}><Send size={15} aria-hidden="true" /> 송금 진행</button>
        <button type="button" className="outline-button" onClick={() => onPaid(item)} disabled={busy}><CheckCircle2 size={15} aria-hidden="true" /> 지급 완료</button>
        <button type="button" className="ssa-due-link" onClick={() => onShow(item)}>정산 표에서 보기 <ChevronRight size={14} aria-hidden="true" /></button>
      </div>
    </li>
  );
}

export function DuePayoutsSheet({ data, busyName, onClose, onTransfer, onPaid, onShow }: {
  data: DuePayoutsData;
  busyName: string;
  onClose: () => void;
  onTransfer: (item: DuePayoutItem) => void;
  onPaid: (item: DuePayoutItem) => void;
  onShow: (item: DuePayoutItem) => void;
}) {
  const todayItems = data.items.filter((item) => item.due === "today");
  const overdueItems = data.items.filter((item) => item.due === "overdue");
  const all = data.totals.today.suggested + data.totals.overdue.suggested;
  const section = (title: string, items: DuePayoutItem[], totals: DuePayoutTotals, overdue: boolean) => items.length > 0 && (
    <section className={`ssa-due-section${overdue ? " is-overdue" : ""}`} aria-label={title}>
      <h3>{overdue && <AlertTriangle size={15} aria-hidden="true" />}{title} <b>{totals.count.toLocaleString("ko-KR")}건</b><span>{won(totals.suggested)}</span></h3>
      <ul className="ssa-due-list">
        {items.map((item) => (
          <DueCard key={`${item.supplierName}|${item.kind}|${item.period}`} item={item} today={data.today} busy={busyName === item.supplierName} onTransfer={onTransfer} onPaid={onPaid} onShow={onShow} />
        ))}
      </ul>
    </section>
  );
  return (
    <AdminSheetModal
      kicker={`${dayTitle(data.today)} 기준`}
      title="오늘 지급할 것"
      description="매일 정산은 그날 판매분, 주 정산은 월요일에 지난주 판매분, 월 정산은 1~3일에 지난달 판매분을 보내요. 보낸 뒤 '지급 완료'로 기록하면 목록에서 빠져요."
      onClose={onClose}
      wide
      className="ssa-due-modal"
      footer={(
        <div className="ssa-due-foot">
          <span>모두 보내면 <b>{won(all)}</b></span>
          <button type="button" className="outline-button" onClick={onClose}>닫기</button>
        </div>
      )}
    >
      {data.items.length === 0 ? (
        <div className="ssa-due-empty"><CheckCircle2 size={28} aria-hidden="true" /><strong>오늘 지급할 것이 없어요.</strong><p>매일·주·월 정산 공급사 모두 지급을 마쳤어요.</p></div>
      ) : (
        <>
          {section("오늘 지급", todayItems, data.totals.today, false)}
          {section("밀린 지급", overdueItems, data.totals.overdue, true)}
        </>
      )}
    </AdminSheetModal>
  );
}
