// 세금계산서 화면 맨 위 '할 일' 카드(2026-12-24 관리자 요청 "세금계산서 부분 다 좋은데 레이아웃이 너무 복잡해서, 딱 화면을 봤을 때
// 무엇을 어떻게 해야 할지 잘 모르겠어 — 매입처/매출처 나눈 것은 좋고, 매출처는 우리 상품을 산 사람들이니 (주)두고홀딩스가 매출처에
// 세금계산서를 발행하는 것"). 칸이 위에서 아래로 여러 개(불러오기 · 발주오라 비교 · 공급자 정보 · 바로빌 연결 · 발행 · 순서 안내) 있던 것을
// 한 카드의 3단계(매출처: 판매 최신으로 → 발주오라 금액 확인 → 바로빌로 발행 / 매입처: 판매 수수료 확인 → 바로빌로 발행 → 물품 대금 받기)로
// 보여 주고, 단계마다 지금 상태 한 줄과 그 칸으로 가는 버튼 하나만 둡니다. 준비 칸(공급자 정보 · 바로빌 연결)은 아래 '준비 · 확인'으로 내렸고,
// 막혔을 때만 여기 맨 아래 줄이 빨갛게 알려요.
import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowDown, CheckCircle2, ChevronRight, ListChecks } from "lucide-react";
import type { TaxInvoiceSide } from "@repo/shared/tax-invoice-records";
import { formatDateTime, monthLabel, won, type SalesSyncState } from "./sales-admin-shared";
import type { TaxViewCounts } from "./tax-invoice-issue";
import type { GoodsReceiptCounts } from "./tax-invoice-goods";
import type { BarobillReadyState } from "./tax-invoice-barobill";
import type { BaljuoraCheckSummary } from "./tax-invoice-baljuora-check";
import { TixSectionHead } from "./tax-invoice-section";
import "./tax-invoice-steps.css";

/** 버튼을 누르면 내려갈 칸(TaxInvoiceAdmin 이 id `tix-go-<이름>`을 붙임) */
export type TaxStepTarget = "sync" | "check" | "issue" | "goods" | "prep";
type StepState = "ok" | "todo" | "warn" | "wait";
type Step = {
  key: string;
  title: string;
  status: ReactNode;
  state: StepState;
  note?: ReactNode;
  action: { label: string; go?: TaxStepTarget; to?: string; primary?: boolean };
};

export type TaxSupplierState = { companyName: string; problems: string[] };

const count = (value: number) => value.toLocaleString("ko-KR");

function issueStep(side: TaxInvoiceSide, month: string, counts: TaxViewCounts | null, blocked: string | null, inProgress: boolean): Step {
  const title = side === "sales" ? "바로빌로 발행해요" : "판매 수수료 세금계산서를 바로빌로 발행해요";
  const note = side === "sales" && inProgress
    ? <>바로 받아야 하는 셀러만 <b>지금까지 발행</b>, 나머지는 다음 달 10일까지 한 번에 내요.</>
    : side === "sales" ? <>셀러 이름을 누르면 날짜별 내역·금액을 먼저 볼 수 있어요.</> : <>입금받은 공급사는 영수, 아직이면 청구로 나가요.</>;
  if (blocked) return { key: "issue", title, state: "warn", status: blocked, action: { label: "준비 칸 보기", go: "prep" } };
  if (!counts) return { key: "issue", title, state: "wait", status: "세는 중…", note, action: { label: "발행 목록 보기", go: "issue" } };
  if (counts.todo > 0) return { key: "issue", title, state: "todo", status: <>발행할 것 <b>{count(counts.todo)}건 · {won(counts.todoTotal)}</b></>, note, action: { label: "발행하러 가기", go: "issue", primary: true } };
  return {
    key: "issue",
    title,
    state: "ok",
    status: counts.done > 0 ? `${monthLabel(month)} 모두 발행했어요 · ${count(counts.done)}장` : `${monthLabel(month)}에 발행할 것이 없어요`,
    note,
    action: { label: "발행 목록 보기", go: "issue" }
  };
}

function salesSteps(month: string, sync: SalesSyncState, check: BaljuoraCheckSummary | null, counts: TaxViewCounts | null, blocked: string | null, inProgress: boolean): Step[] {
  const syncStep: Step = !sync
    ? { key: "sync", title: "판매를 최신으로 맞춰요", state: "warn", status: "아직 발주오라 판매를 불러오지 않았어요", action: { label: "불러오러 가기", go: "sync" } }
    : {
        key: "sync",
        title: "판매를 최신으로 맞춰요",
        state: sync.complete ? "ok" : "warn",
        status: sync.complete ? <>마지막 불러오기 <b>{formatDateTime(sync.at)}</b></> : <>마지막 불러오기가 끝까지 못 읽었어요 · {formatDateTime(sync.at)}</>,
        action: { label: "불러오기", go: "sync" }
      };
  syncStep.note = <>운영 홈 <b>주문 동기화</b>를 했으면 그대로 두세요. 취소·반품까지 반영돼요.</>;

  const checkStep: Step = (() => {
    const base = { key: "check", title: "발주오라 금액과 같은지 봐요", note: <>셀러마다 발주오라 매출처관리대장 합계와 세금계산서 금액을 견줘요.</>, action: { label: "비교 보기", go: "check" as const } };
    if (!check || check.month !== month) return { ...base, state: "wait" as const, status: "견주는 중…" };
    if (check.rows === 0 && check.same + check.explained + check.differs === 0) return { ...base, state: "ok" as const, status: `${monthLabel(month)} 판매가 없어요` };
    if (!check.readable) return { ...base, state: "warn" as const, status: "발주오라 숫자를 아직 못 읽었어요 · 주문 동기화 뒤에 견줘요" };
    if (check.differs > 0) return { ...base, state: "warn" as const, status: <><b>{count(check.differs)}곳 확인 필요</b> · {count(check.same)}곳 같음</> };
    return { ...base, state: "ok" as const, status: <>{count(check.same)}곳 같음{check.explained > 0 ? ` · ${count(check.explained)}곳 까닭 확인` : ""}</> };
  })();

  return [syncStep, checkStep, issueStep("sales", month, counts, blocked, inProgress)];
}

function purchaseSteps(month: string, counts: TaxViewCounts | null, goods: GoodsReceiptCounts | null, blocked: string | null): Step[] {
  const fee: Step = {
    key: "fee",
    title: "판매 수수료를 확인해요",
    state: "ok",
    status: "공급사 정산의 판매 수수료가 아래 목록에 들어와요",
    note: <>정산서마다 내는 판매 수수료는 정산서 창에서 바로 발행해요.</>,
    action: { label: "공급사 정산 열기", to: "/admin/settlements" }
  };
  const goodsStep: Step = (() => {
    const base = { key: "goods", title: "공급사 물품 대금 세금계산서를 받아요", note: <>공급사 → 우리 회사로 오는 세금계산서예요. 홈택스 매입 목록에서 확인해요.</>, action: { label: "확인하러 가기", go: "goods" as const } };
    if (!goods || goods.month !== month) return { ...base, state: "wait" as const, status: "세는 중…" };
    const open = goods.waiting + goods.reported;
    if (open > 0) return { ...base, state: "todo" as const, status: <>확인할 것 <b>{count(open)}건</b> · 아직 안 옴 {count(goods.waiting)} · 공급사 알림 {count(goods.reported)}</> };
    if (goods.count === 0) return { ...base, state: "ok" as const, status: `${monthLabel(month)}에 보낸 판매 대금이 없어요` };
    return { ...base, state: "ok" as const, status: `모두 받았어요 · ${count(goods.confirmed)}건` };
  })();
  return [fee, issueStep("purchase", month, counts, blocked, false), goodsStep];
}

function StepIcon({ state, index }: { state: StepState; index: number }) {
  if (state === "ok") return <span className="tix-step-num is-ok" aria-hidden="true"><CheckCircle2 size={17} strokeWidth={2.4} /></span>;
  if (state === "warn") return <span className="tix-step-num is-warn" aria-hidden="true"><AlertTriangle size={16} strokeWidth={2.4} /></span>;
  return <span className={`tix-step-num is-${state}`} aria-hidden="true">{index + 1}</span>;
}

const STATE_TEXT: Record<StepState, string> = { ok: "됐어요", todo: "할 일", warn: "확인 필요", wait: "확인 중" };

export function TaxTodoSteps({ side, month, inProgress, sync, check, counts, goods, supplier, barobill, onGo }: {
  side: TaxInvoiceSide;
  month: string;
  inProgress: boolean;
  sync: SalesSyncState;
  check: BaljuoraCheckSummary | null;
  counts: TaxViewCounts | null;
  goods: GoodsReceiptCounts | null;
  supplier: TaxSupplierState | null;
  barobill: BarobillReadyState | null;
  onGo: (target: TaxStepTarget) => void;
}) {
  const issuer = supplier?.companyName.trim() || "우리 회사";
  const supplierBlocked = supplier && supplier.problems.length > 0 ? `공급자(우리 회사) 정보를 먼저 채워 주세요: ${supplier.problems.join(", ")}` : null;
  const barobillBlocked = barobill && !barobill.ready ? `바로빌 연결을 먼저 확인해 주세요 · ${barobill.text}` : null;
  const blocked = supplierBlocked ?? barobillBlocked;
  const steps = side === "sales" ? salesSteps(month, sync, check, counts, blocked, inProgress) : purchaseSteps(month, counts, goods, blocked);
  const description = side === "sales"
    ? <><b>{issuer}</b>(공급자)가 우리 상품을 산 셀러(매출처)에게 세금계산서·계산서를 발행해요. 위에서부터 차례로 하면 돼요.</>
    : <><b>{issuer}</b>가 공급사에 판매 수수료 세금계산서를 발행하고, 공급사가 보내는 물품 대금 세금계산서를 받았는지 확인해요.</>;

  return (
    <section className="admin-card tix-sec tix-steps" data-sec="steps" aria-label={`${monthLabel(month)} ${side === "sales" ? "매출처" : "매입처"} 할 일`}>
      <TixSectionHead icon={ListChecks} tag="할 일" eyebrow={`${monthLabel(month)}${inProgress ? " · 진행 중" : ""}`} title={side === "sales" ? "매출처 세금계산서, 이 순서로 하면 돼요" : "매입처 세금계산서, 이 순서로 하면 돼요"} description={description} />
      <ol className="tix-steps-list">
        {steps.map((step, index) => (
          <li key={step.key} className={`tix-step is-${step.state}`}>
            <StepIcon state={step.state} index={index} />
            <div className="tix-step-body">
              <span className="tix-step-top"><em>{index + 1}단계</em><span className={`tix-step-state is-${step.state}`}>{STATE_TEXT[step.state]}</span></span>
              <strong>{step.title}</strong>
              <span className="tix-step-status">{step.status}</span>
              {step.note ? <small>{step.note}</small> : null}
            </div>
            {step.action.to
              ? <Link className="outline-button tix-step-action" to={step.action.to}>{step.action.label}<ChevronRight size={15} aria-hidden="true" /></Link>
              : <button type="button" className={`${step.action.primary ? "primary-action" : "outline-button"} tix-step-action`} onClick={() => step.action.go && onGo(step.action.go)}>{step.action.label}<ArrowDown size={15} aria-hidden="true" /></button>}
          </li>
        ))}
      </ol>
      <div className={`tix-steps-prep${blocked ? " is-blocked" : ""}`}>
        <span className="tix-steps-prep-label">발행 준비</span>
        <span className={`tix-prep-chip ${!supplier ? "is-wait" : supplierBlocked ? "is-warn" : "is-ok"}`}>
          {supplierBlocked ? <AlertTriangle size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
          공급자 정보{!supplier ? " · 확인 중" : supplierBlocked ? " · 비어 있음" : ` · ${issuer}`}
        </span>
        <span className={`tix-prep-chip ${!barobill ? "is-wait" : barobillBlocked ? "is-warn" : "is-ok"}`}>
          {barobillBlocked ? <AlertTriangle size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
          바로빌 연결{!barobill ? " · 확인 중" : barobillBlocked ? " · 확인 필요" : ` · ${barobill.env === "live" ? "운영" : "시험"} 준비 완료`}
        </span>
        <button type="button" className="tix-steps-prep-link" onClick={() => onGo("prep")}>{blocked ? "지금 채우기" : "설정 보기"}<ArrowDown size={14} aria-hidden="true" /></button>
      </div>
    </section>
  );
}
