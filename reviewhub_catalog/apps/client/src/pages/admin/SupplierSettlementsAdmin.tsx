// 관리자 > 공급사 정산(2026-11-23, 2026-11-25 정산 방식 개편, 2026-11-26 매일 정산).
// 공급사마다 정산 방식(판매수수료 n% · 일반 도매(매입))과 지급 주기(주 정산 · 월 정산 · 매일 정산)는 공급사 관리에서 정합니다.
// - 주 정산 지급: 월~일 판매분 → 다음 주 월요일 지급(물품 대금 + 배송비). 판매수수료 = 판매 금액, 일반 도매 = 원가 × 수량.
//   2026-12-02: 공급사마다 월~일 / 화~월을 고름 — 화~월 공급사는 고른 주(월요일)의 다음 날부터 화~월 판매분 → 다음 주 화요일 지급(줄에 자기 기간 표시).
// - 월 정산 지급: 1일~말일 판매분 → 다음 달 1~3일 지급.
// - 매일 정산 지급(입금이 확인돼야 출고하는 공급사): 그날 판매분 → 그날 지급. 날짜를 하루씩 옮기고, 최근 14일 중 지급 대기인 날을 위에 보여 줘요.
// - 판매 수수료 청구(2026-11-25 관리자 확정 순서): 판매수수료 방식 공급사의 한 달 판매 대금(배송비 제외) × 수수료율을
//   달이 끝나면 '한 번에 청구하기'(청구 전 → 청구함·입금 대기, 공급사 센터 달력에 1~3일 입금일·금액이 보임) → 공급사가 입금하면
//   '입금 확인'(정산 완료) → 입금 확인한 공급사의 '판매대행·마케팅대행 수수료' 세금계산서를 홈택스 일괄발급 파일로 받아 발행하고
//   '발행 완료로 표시'(inv:YYYY-MM 기록, 공급사 센터에도 보임).
// 공급사 센터에서도 같은 상태(입금 예정·입금 완료, 수수료 상태)가 보여요.
// - 거래명세서(2026-11-26): 지급 탭의 공급사 카드 오른쪽 위 '거래명세서' → 판매 줄별(판매일·주문자·상품·수량·단가·배송비) 인보이스 팝업,
//   PDF·엑셀 내려받기, 공급사 입금 계좌 넣기(supplier-invoice-modal.tsx).
// - 입금 기록(2026-11-30): 지급 탭의 '지급 완료로'는 실제로 보낸 금액·입금일·메모를 적는 창(supplier-payout-modal.tsx)을 열고,
//   지급 완료 줄에 입금액·입금일·계산과의 차이, 다음 정산 줄에 지난 정산 차이를 보여 줘요('입금액 고치기'로 다시 적기).
// - 오늘 지급할 것(2026-11-30): 맨 위 띠(supplier-due-payouts.tsx)가 매일·주·월 정산을 오늘 날짜로 모아 '오늘 지급할 것 N건 · 밀린 지급'을
//   보여 주고, 누르면 공급사마다 보낼 금액·입금 계좌·송금 진행·지급 완료 목록을 열어요.
// - 송금 진행(2026-11-30): 지급 대기 줄의 '송금 진행'(supplier-transfer-modal.tsx) — 보낼 금액·계좌를 복사해 은행에서 보내고 '보냈어요'로 입금 기록.
// - 물품 대금 세금계산서(2026-11-30): 지급 완료 줄의 상태 칸에 발행 대기 → 공급사 발행 알림 → 발행 완료(supplier-goods-invoice-admin.tsx).
// - 정산서 = 발주오라 매입처관리대장 · 정산서 수정(2026-12-04, supplier-settlement-adjust.tsx): 표 위 '정산서 금액 기준'(발주오라와 같게 / DB센터 계산 그대로),
//   지급 합계 아래 '발주오라 매입 · 맞춤 · 수정', 줄마다 '정산서 수정'(물품 대금·배송비를 고치고 이유를 남김 → 거래명세서·공급사 센터·정산서 메일에 '정산 조정').
// - 첫 화면 '오늘 지급'(2026-12-08 관리자 요청 "지급 대기에는 실제로 오늘 지급해야 하는 것만 — 월 정산은 매월 1일에, 매일 정산은 주문이 들어오면 바로"):
//   첫 탭이 지급일이 된 것만(오늘 지급 · 밀린 지급) 카드로 보여 주고(supplier-due-payouts.tsx DuePayoutsToday — 예전 팝업 대신),
//   주·월·매일 정산 탭의 지급 대기 줄은 지급일로 '오늘 지급' · '지급 예정 12.14(월)' · '지급일 지남 N일'을 나눠 보여 줘요(payoutTiming).
// - 기간 직접 조회(2026-12-07, settlement-range.tsx): 머리의 '달력' 또는 '기간 직접 조회' 탭 → 달력으로 시작일~끝날을 골라 모든 공급사의 그 기간 지급 금액·날짜별 내역
//   (대현에벤에셀 화~월 12.1~12.7처럼 정산 주가 다른 공급사 — 조회만, 지급 기록은 각 정산 탭). 주 정산 시작 요일은 월~일 · 화~월 · … · 일~토 7가지.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, BadgePercent, Banknote, BellRing, CalendarCheck, CalendarDays, CalendarRange, CheckCircle2, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, HandCoins, PencilLine, Receipt, RefreshCw, Send, Truck, Undo2, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  COMMISSION_INVOICE_ITEM,
  FEE_STATUS_LABELS,
  PAYOUT_STATUS_LABELS,
  SUPPLIER_CYCLE_LABELS,
  SUPPLIER_WEEK_START_LABELS,
  addDays,
  SETTLEMENT_START_DATE,
  earliestSettlementPeriod,
  formatPayoutLabel,
  monthRange,
  nextMonthKey,
  seoulDateKey,
  weekStartOf,
  type GoodsInvoiceView,
  type SettlementRecordKind,
  type SupplierSettlementCycle,
  type SupplierSettlementStatus,
  type SupplierSettlementType,
  type SupplierWeekStart
} from "@repo/shared/supplier-portal";
import type { SupplierBankAccount } from "@repo/shared/supplier-invoice";
import { apiFetch } from "@/lib/api";
import { SalesSyncCard, formatDateTime, jsonInit, monthLabel, readData, saveResponseFile, won, type SalesSyncState } from "./sales-admin-shared";
import { SupplierInvoiceModal } from "./supplier-invoice-modal";
import { SupplierPayoutModal, type SupplierPayoutTarget, type SupplierPayoutValue } from "./supplier-payout-modal";
import { DuePayoutsBanner, DuePayoutsToday, dueLabel, payoutTiming, type DuePayoutItem, type DuePayoutsData } from "./supplier-due-payouts";
import { SupplierTransferModal, type SupplierTransferTarget } from "./supplier-transfer-modal";
import { GoodsInvoiceChip, GoodsInvoiceConfirmModal, type GoodsInvoiceConfirmTarget, type GoodsInvoiceConfirmValue } from "./supplier-goods-invoice-admin";
import { carryLabel, dayTitle, periodTitle, shortDay } from "./settlement-labels";
import { SettlementMailStrip } from "./settlement-mail-admin";
import { CommissionAppliedTag, CommissionFeeHatch } from "@/components/settlement/CommissionFee";
import { LedgerMatchLine, LedgerModeStrip, SettlementAdjustModal, StatementRowChips, type AdjustTarget, type LedgerMatch, type LedgerMode, type StatementRowSummary } from "./supplier-settlement-adjust";
import { SettlementRangeView, rangeTitle, type SettlementRange } from "./settlement-range";
import "./sales-admin.css";
import { Icon3D } from "@/components/icon3d/Icon3D";

type Row = {
  supplierName: string;
  supplierId: string | null;
  registered: boolean;
  hasAccount: boolean;
  type: SupplierSettlementType;
  cycle: SupplierSettlementCycle;
  commissionRate: number;
  explicit: boolean;
  saleAmount: number;
  returnAmount: number;
  netAmount: number;
  costAmount: number;
  costMissing: number;
  quantity: number;
  orders: number;
  goodsAmount: number;
  shippingFee: number;
  payoutAmount: number;
  commission: number;
  netIncome: number;
  doogoProfit: number;
  status: SupplierSettlementStatus;
  paidAt: string | null;
  doneAt: string | null;
  memo: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  recorded: { saleAmount: number; commission: number; payoutAmount: number } | null;
  /** 지급 탭: 실제로 보낸 금액·입금일·그때 계산한 지급 합계·차이(+ 더 보냄 · − 덜 보냄)·직접 적었는지 */
  paid?: { amount: number; paidOn: string | null; recordedPayout: number; diff: number; entered: boolean } | null;
  /** 지급 탭: 지난 정산까지 계산보다 더(+)·덜(−) 보낸 금액의 합 */
  carryBefore?: number;
  /** carryBefore 중 취소·반품만 있어 0원보다 작았던 지난 정산 기간 몫(공급사가 돌려줄 금액) */
  carryMinus?: number;
  changedAfterRecord: boolean;
  /**
   * 주 정산 기간(2026-12-02 공급사마다 월~일 / 화~월, 2026-12-07 수~화 … 일~토): 이 공급사의 기간 첫날·판매 기간·지급일 — 화~월 공급사는 고른 주의 다음 날(화요일)부터.
   * 상태·입금·거래명세서·세금계산서는 이 기간으로 저장합니다(예전 서버 응답이면 없음 → 화면 기간).
   */
  weekStart?: SupplierWeekStart;
  period?: string;
  periodStart?: string;
  periodEnd?: string;
  payoutFrom?: string;
  payoutTo?: string;
  /** 주 정산 기간을 바꾸기 전(다른 시작 요일) 반 넘게 겹치는 기간에 남긴 지급 기록(이 기간 기록이 없을 때만) */
  otherWeek?: { weekStart: SupplierWeekStart; period: string; status: SupplierSettlementStatus; paidAt: string | null } | null;
  /** 판매 수수료 탭: 세금계산서 발행 상태·금액(부가세 포함/별도)·공급받는자 정보 부족 */
  invoice?: { issued: boolean; issuedAt: string | null; amount: number | null } | null;
  invoiceAmounts?: { supply: number; tax: number; total: number } | null;
  taxProblems?: string[];
  /** 지급 탭: 물품 대금 세금계산서(공급사 → 두고푸드) — 지급 완료한 기간만(발행 대기 · 공급사 발행 알림 · 발행 완료) */
  goodsInvoice?: GoodsInvoiceView | null;
  /** 지급 탭: 공급사 입금 계좌('송금 진행') */
  account?: SupplierBankAccount | null;
  /** 지급 탭: 발주오라 매입처관리대장 맞춤 · 직접 고친 정산서(2026-12-04, 예전 서버·판매 수수료 탭이면 없음) */
  ledgerMatch?: LedgerMatch | null;
  /** 지급 탭: 발급한 정산서(2026-12-07 '정산서' 창에서 판매 기간을 직접 정함) · 앞 정산서가 빠뜨려 넘어온 판매 날짜 */
  statement?: StatementRowSummary | null;
  extraDays?: string[];
};
type InvoiceInfo = {
  vatIncluded: boolean;
  item: string;
  writeDate: string;
  supplierProblems: string[];
  issued: number;
  ready: string[];
  missingInfo: Array<{ supplierName: string; supplierId: string | null; problems: string[] }>;
};
type Data = {
  kind: SettlementRecordKind;
  period: string;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  closed: boolean;
  rows: Row[];
  totals: { netAmount: number; goodsAmount: number; shippingFee: number; payoutAmount: number; commission: number; doogoProfit: number; done: number; paid: number; pending: number; paidAmount?: number; paidDiff?: number };
  otherCycle?: { suppliers: number; payoutAmount: number; byCycle?: Partial<Record<SupplierSettlementCycle, { suppliers: number; payoutAmount: number }>> };
  invoice?: InvoiceInfo | null;
  /** 매일 정산 탭: 최근 14일 중 지급 대기인 날 */
  pendingDays?: Array<{ date: string; suppliers: number; payoutAmount: number }>;
  sync: SalesSyncState;
  /** 정산서 금액 기준(2026-12-04): 발주오라 매입처관리대장과 같게 / DB센터 계산 그대로 */
  ledgerMode?: LedgerMode;
};

/** 지급 탭의 한 공급사 · 한 기간(거래명세서·세금계산서 확인 창) */
type InvoiceTarget = { supplierName: string; kind: "weekly" | "monthly" | "daily"; period: string };

const KIND_TABS: Array<{ kind: SettlementRecordKind; label: string; icon: typeof Wallet }> = [
  { kind: "weekly", label: "주 정산 지급", icon: Wallet },
  { kind: "monthly", label: "월 정산 지급", icon: HandCoins },
  { kind: "daily", label: "매일 정산 지급", icon: CalendarCheck },
  { kind: "fee", label: "판매 수수료 청구", icon: BadgePercent }
];
const CYCLE_TAB: Record<SupplierSettlementCycle, SettlementRecordKind> = { weekly: "weekly", monthly: "monthly", daily: "daily" };

const NEXT: Record<SettlementRecordKind, Partial<Record<SupplierSettlementStatus, SupplierSettlementStatus>>> = {
  weekly: { pending: "paid" },
  monthly: { pending: "paid" },
  daily: { pending: "paid" },
  fee: { pending: "paid", paid: "done" }
};
const PREVIOUS: Record<SupplierSettlementStatus, SupplierSettlementStatus | null> = { pending: null, paid: "pending", done: "paid" };
const NEXT_LABEL: Record<SettlementRecordKind, Partial<Record<SupplierSettlementStatus, string>>> = {
  weekly: { pending: "지급 완료로" },
  monthly: { pending: "지급 완료로" },
  daily: { pending: "지급 완료로" },
  fee: { pending: "청구하기", paid: "입금 확인" }
};

// 공급사 이름 없는 판매(정산 장부 "(공급사 미지정)")는 거래명세서를 만들지 않습니다.
const UNNAMED_SUPPLIER = "(공급사 미지정)";

function defaultPeriod(kind: SettlementRecordKind, today = seoulDateKey()) {
  // 주 정산은 지난주 판매분(이번 주 월요일 지급), 월 정산·수수료는 지난달 판매분(이번 달 1~3일), 매일 정산은 오늘 판매분을 먼저 보여 줍니다.
  if (kind === "daily") return today;
  return kind === "weekly" ? weekStartOf(addDays(today, -7)) : nextMonthKey(today.slice(0, 7), -1);
}

/** '기간 직접 조회'를 처음 열 때 기간: 지금 탭이 보여 주는 판매 기간(정산 시작일 전·오늘 뒤는 자름) */
function rangeFromTab(kind: SettlementRecordKind, period: string, view: { start: string; end: string } | null, today = seoulDateKey()): SettlementRange {
  const raw = view ?? (kind === "daily" ? { start: period, end: period } : kind === "weekly" ? { start: period, end: addDays(period, 6) } : monthRange(period));
  const from = raw.start < SETTLEMENT_START_DATE ? SETTLEMENT_START_DATE : raw.start > today ? today : raw.start;
  const to = raw.end > today ? today : raw.end < from ? from : raw.end;
  return { from, to };
}

/** 지금 진행 중인 기간 이름(빈 화면의 "진행 중인 ○○ 판매분 보기") */
const CURRENT_NAME: Record<SettlementRecordKind, string> = { weekly: "이번 주", monthly: "이번 달", daily: "오늘", fee: "이번 달" };
const MOVE_LABELS: Record<SettlementRecordKind, [string, string]> = { weekly: ["지난주", "다음 주"], monthly: ["이전 달", "다음 달"], daily: ["전날", "다음 날"], fee: ["이전 달", "다음 달"] };

function statusLabel(kind: SettlementRecordKind, status: SupplierSettlementStatus) {
  return kind === "fee" ? FEE_STATUS_LABELS[status] : PAYOUT_STATUS_LABELS[status];
}

/** 공급사가 보낼 수수료(부가세 별도면 수수료 + 부가세) */
function payable(row: Row) {
  return row.invoiceAmounts?.total ?? row.commission;
}

/** 판매대행·마케팅대행 수수료 세금계산서(두고푸드 → 공급사): 부가세 포함/별도, 홈택스 일괄발급 파일, 발행 완료 표시 */
function FeeInvoicePanel({ info, month, busy, downloaded, onVatMode, onDownload, onMark }: {
  info: InvoiceInfo;
  month: string;
  busy: string;
  downloaded: string[];
  onVatMode: (included: boolean) => void;
  onDownload: (names: string[]) => void;
  onMark: (names: string[]) => void;
}) {
  const blocked = info.supplierProblems.length > 0;
  return (
    <section className="admin-card ssa-invoice-panel">
      <div className="card-heading"><Icon3D name="receipt" tone="page" size="sm" className="card-heading-3d" /><div><h2>{info.item} 세금계산서 (두고푸드 → 공급사)</h2><p>입금을 확인한 공급사에 {monthLabel(month)}분 수수료 세금계산서(과세)를 발행해요. 작성일자 {info.writeDate.replace(/-/g, ".")}(월 합계) · 영수</p></div></div>
      <div className="ssa-vat" role="radiogroup" aria-label="판매 수수료 부가세">
        <span>판매 수수료 부가세</span>
        <label className={info.vatIncluded ? "is-active" : ""}><input type="radio" name="ssa-vat" checked={info.vatIncluded} onChange={() => onVatMode(true)} disabled={busy !== ""} /> 수수료에 포함 <small>공급사가 수수료만큼 입금 · 공급가액 = 수수료 ÷ 1.1</small></label>
        <label className={!info.vatIncluded ? "is-active" : ""}><input type="radio" name="ssa-vat" checked={!info.vatIncluded} onChange={() => onVatMode(false)} disabled={busy !== ""} /> 별도 <small>공급사가 수수료 + 부가세 10% 입금</small></label>
      </div>
      {blocked && <p className="sa-notice"><AlertTriangle size={15} aria-hidden="true" /><span>공급자(두고푸드) 정보가 비어 있어요: {info.supplierProblems.join(", ")} — <Link to="/admin/taxInvoices">세금계산서 메뉴</Link>의 공급자 정보에서 먼저 채워 주세요.</span></p>}
      {info.missingInfo.length > 0 && <p className="sa-notice"><AlertTriangle size={15} aria-hidden="true" /><span>세금계산서 정보가 부족한 공급사 {info.missingInfo.length}곳({info.missingInfo.slice(0, 3).map((item) => item.supplierName).join(", ")}{info.missingInfo.length > 3 ? " 외" : ""})은 파일에서 빠져요 — <Link to={info.missingInfo.length === 1 && info.missingInfo[0].supplierId ? `/admin/suppliers?supplier=${encodeURIComponent(info.missingInfo[0].supplierId)}` : "/admin/suppliers"}>공급사 관리</Link>에서 사업자등록번호·대표자를 채워 주세요.</span></p>}
      <ol className="ssa-invoice-steps">
        <li><b>파일 받기</b> 입금 확인 · 발행 전 <b>{info.ready.length.toLocaleString("ko-KR")}곳</b>{info.ready.length > 0 ? ` (${info.ready.slice(0, 3).join(", ")}${info.ready.length > 3 ? " 외" : ""})` : ""}</li>
        <li><b>홈택스에 올리기</b> 홈택스 › 전자세금계산서 › 발급 › 일괄발급(엑셀 업로드)</li>
        <li><b>발행 완료로 표시</b> 공급사 센터에도 '세금계산서 발행'으로 보여요</li>
      </ol>
      <div className="ssa-invoice-actions">
        <button type="button" className="primary-action" onClick={() => onDownload(info.ready)} disabled={blocked || info.ready.length === 0 || busy !== ""}><FileSpreadsheet size={15} aria-hidden="true" /> 홈택스 일괄발급 파일 받기 ({info.ready.length.toLocaleString("ko-KR")}곳)</button>
        {downloaded.length > 0 && <button type="button" className="outline-button" onClick={() => onMark(downloaded)} disabled={busy !== ""}><CheckCircle2 size={15} aria-hidden="true" /> {downloaded.length.toLocaleString("ko-KR")}곳 발행 완료로 표시</button>}
      </div>
      {info.ready.length === 0 && !blocked && <p className="sa-foot">입금을 확인한 공급사가 생기면 파일을 받을 수 있어요. 이미 발행한 공급사는 표에 '세금계산서 발행'으로 보여요.</p>}
    </section>
  );
}

function TypeBadge({ row }: { row: Row }) {
  return <span className={`ssa-type is-${row.type}`}>{row.type === "commission" ? `판매수수료 ${row.commissionRate}%` : "도매(매입)"}</span>;
}

export function SupplierSettlementsAdmin() {
  const [kind, setKind] = useState<SettlementRecordKind>("weekly");
  const [period, setPeriod] = useState(() => defaultPeriod("weekly"));
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState("");
  const [memoDraft, setMemoDraft] = useState<Record<string, string>>({});
  const [invoiceFor, setInvoiceFor] = useState<InvoiceTarget | null>(null);
  const [payFor, setPayFor] = useState<SupplierPayoutTarget | null>(null);
  // '오늘 지급할 것'(매일·주·월 정산을 오늘 날짜로 모음) — 2026-12-08부터 첫 화면(첫 탭 '오늘 지급'), 다른 탭에서는 맨 위 띠
  const [due, setDue] = useState<DuePayoutsData | null>(null);
  const [dueFailed, setDueFailed] = useState(false);
  const [todayMode, setTodayMode] = useState(true);
  // '송금 진행' 창(보낼 금액·계좌) → 보낸 뒤 열 입금 기록 창 · 계좌가 없으면 거래명세서 창
  const [transferFor, setTransferFor] = useState<{ view: SupplierTransferTarget; payout: SupplierPayoutTarget; invoice: InvoiceTarget } | null>(null);
  // 물품 대금 세금계산서 '발행 확인' 창
  const [giFor, setGiFor] = useState<(GoodsInvoiceConfirmTarget & InvoiceTarget) | null>(null);
  // '정산서 수정' 창(발주오라 매입처관리대장과 맞추거나 직접 고침)
  const [adjustFor, setAdjustFor] = useState<AdjustTarget | null>(null);
  // '기간 직접 조회'(2026-12-07): 달력으로 고른 기간 · 달력 칸 열림
  const [rangeMode, setRangeMode] = useState(false);
  const [range, setRange] = useState<SettlementRange>(() => rangeFromTab("weekly", defaultPeriod("weekly"), null));
  const [calendarOpen, setCalendarOpen] = useState(false);
  const today = seoulDateKey();

  const load = useCallback(async () => {
    try {
      setData(await readData<Data>(await apiFetch(`/baljuora/admin/settlements?kind=${kind}&period=${period}`, { silent: true })));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "공급사 정산을 불러오지 못했습니다.");
    }
  }, [kind, period]);

  // '기간 직접 조회'·'오늘 지급' 중에는 탭 표를 부르지 않아요(탭으로 오면 불러옴).
  useEffect(() => { if (!rangeMode && !todayMode) void load(); }, [load, rangeMode, todayMode]);

  const loadDue = useCallback(async () => {
    try {
      const result = await readData<DuePayoutsData>(await apiFetch("/baljuora/admin/settlements/due", { silent: true }));
      // 예전 서버(배포 전 미리보기 등)가 다른 모양을 주면 띠만 '불러오지 못했어요'로(화면은 그대로)
      if (!result || !Array.isArray(result.items) || !result.totals?.today || !result.totals?.overdue) throw new Error("오늘 지급할 것 응답 모양이 달라요.");
      setDue(result);
      setDueFailed(false);
    } catch {
      setDueFailed(true);
    }
  }, []);

  useEffect(() => { void loadDue(); }, [loadDue]);

  /** 저장한 뒤: 오늘 지급 목록은 늘, 정산 탭 표는 탭을 보고 있을 때만 다시 불러요. */
  const refresh = () => Promise.all([todayMode || rangeMode ? Promise.resolve() : load(), loadDue()]);

  /** 첫 탭 '오늘 지급'(다른 탭의 띠를 눌러도 여기로) */
  const openToday = () => {
    setRangeMode(false);
    setCalendarOpen(false);
    setTodayMode(true);
    void loadDue();
  };

  const switchKind = (next: SettlementRecordKind) => {
    // '기간 직접 조회'·'오늘 지급'에서 같은 탭을 누르면 그 탭(보던 기간)으로 돌아가요.
    if (next === kind) {
      setRangeMode(false);
      setTodayMode(false);
      return;
    }
    setRangeMode(false);
    setTodayMode(false);
    setData(null);
    setMemoDraft({});
    setKind(next);
    setPeriod(defaultPeriod(next));
  };

  /** 머리의 '달력' · '기간 직접 조회' 탭: 지금 탭의 판매 기간으로 시작해 달력을 열어요. */
  const openRange = (withCalendar = true) => {
    if (!rangeMode) setRange(rangeFromTab(kind, period, view ? { start: view.start, end: view.end } : null));
    setTodayMode(false);
    setRangeMode(true);
    if (withCalendar) setCalendarOpen(true);
  };

  /** 기간 직접 조회 줄의 '정산 탭에서 보기': 그 종류 탭 · 그 기간(주 정산은 월요일 묶음) */
  const showRangePeriod = (target: SettlementRecordKind, targetPeriod: string) => {
    setRangeMode(false);
    setTodayMode(false);
    setCalendarOpen(false);
    const next = target === "weekly" ? weekStartOf(targetPeriod) : targetPeriod;
    if (target === kind && next === period) return;
    setData(null);
    setMemoDraft({});
    setKind(target);
    setPeriod(next);
  };

  const move = (step: number) => {
    setData(null);
    setMemoDraft({});
    setPeriod((current) => (kind === "daily" ? addDays(current, step) : kind === "weekly" ? addDays(current, step * 7) : nextMonthKey(current, step)));
  };
  const currentPeriod = kind === "daily" ? today : kind === "weekly" ? weekStartOf(today) : today.slice(0, 7);
  const nextDisabled = period >= currentPeriod;
  // 정산은 2026년 11월 1일 판매분부터(관리자 요청) — 그 앞 기간으로는 넘어가지 않아요.
  const prevDisabled = period <= earliestSettlementPeriod(kind);
  const goTo = (next: string) => {
    if (next === period) return;
    setData(null);
    setMemoDraft({});
    setPeriod(next);
  };
  const showCurrent = () => goTo(currentPeriod);

  // 이 줄 공급사의 기간(주 정산 화~월 공급사는 화요일 기간, 수~화는 수요일 기간 … — 서버가 준 값, 없으면 화면 기간)
  const rowPeriod = (row: Row) => (kind === "weekly" && row.period ? row.period : period);

  const send = async (row: Row, status: SupplierSettlementStatus, memo?: string) => {
    await readData(await apiFetch("/baljuora/admin/settlements", jsonInit("PUT", { supplierName: row.supplierName, kind, period: rowPeriod(row), status, ...(memo !== undefined ? { memo } : {}) })));
  };

  // 지급 탭 '지급 완료로'·'입금액 고치기': 실제로 보낸 금액·입금일·메모를 적는 창
  const payoutTargetFor = (row: Row): SupplierPayoutTarget => ({
    supplierName: row.supplierName,
    periodLabel: periodTitle(kind, rowPeriod(row)),
    goodsAmount: row.goodsAmount,
    shippingFee: row.shippingFee,
    payoutAmount: row.payoutAmount,
    carryBefore: row.carryBefore ?? 0,
    carryMinus: row.carryMinus ?? 0,
    paid: row.status !== "pending" && row.paid ? { amount: row.paid.amount, paidOn: row.paid.paidOn, recordedPayout: row.paid.recordedPayout } : null,
    memo: memoDraft[row.supplierName] ?? row.memo ?? "",
    kind,
    period: rowPeriod(row)
  });
  const openPayout = (row: Row) => setPayFor(payoutTargetFor(row));

  // '오늘 지급할 것' 한 건 → 입금 기록 창(그 건의 정산 종류·기간, 처음 금액 = 보낼 금액)
  const duePayoutTarget = (item: DuePayoutItem, amount?: number): SupplierPayoutTarget => ({
    supplierName: item.supplierName,
    periodLabel: periodTitle(item.kind, item.period),
    goodsAmount: item.goodsAmount,
    shippingFee: item.shippingFee,
    payoutAmount: item.payoutAmount,
    carryBefore: item.carry,
    carryMinus: item.carryMinus ?? 0,
    paid: null,
    memo: "",
    memoUnknown: true,
    kind: item.kind,
    period: item.period,
    initialAmount: amount ?? item.suggested
  });

  // 지급 대기 줄의 '송금 진행': 보낼 금액 = 지급 합계 − 지난 정산 차이
  const openTransfer = (row: Row) => {
    const carry = row.carryBefore ?? 0;
    setTransferFor({
      view: {
        supplierName: row.supplierName,
        periodLabel: periodTitle(kind, rowPeriod(row)),
        dueLabel: `${formatPayoutLabel({ payoutStart: row.payoutFrom ?? view?.payoutFrom ?? period, payoutEnd: row.payoutTo ?? view?.payoutTo ?? period })} 지급`,
        goodsAmount: row.goodsAmount,
        shippingFee: row.shippingFee,
        payoutAmount: row.payoutAmount,
        carry,
        suggested: Math.max(0, row.payoutAmount - carry),
        account: row.account ?? null
      },
      payout: payoutTargetFor(row),
      invoice: { supplierName: row.supplierName, kind: kind as InvoiceTarget["kind"], period: rowPeriod(row) }
    });
  };

  const openDueTransfer = (item: DuePayoutItem) => {
    setTransferFor({
      view: {
        supplierName: item.supplierName,
        periodLabel: periodTitle(item.kind, item.period),
        dueLabel: dueLabel(item, due?.today ?? today),
        goodsAmount: item.goodsAmount,
        shippingFee: item.shippingFee,
        payoutAmount: item.payoutAmount,
        carry: item.carry,
        suggested: item.suggested,
        account: item.account
      },
      payout: duePayoutTarget(item),
      invoice: { supplierName: item.supplierName, kind: item.kind, period: item.period }
    });
  };

  const openDuePaid = (item: DuePayoutItem) => setPayFor(duePayoutTarget(item));

  // '정산 표에서 보기': 그 건의 탭·기간으로
  const showDueItem = (item: DuePayoutItem) => {
    // 주 정산 표는 월요일로 묶어 보여 줘요(화~월 … 일~토 공급사 건은 그 주 월요일 표에 자기 기간으로 있음)
    setRangeMode(false);
    setTodayMode(false);
    const target = item.kind === "weekly" ? weekStartOf(item.period) : item.period;
    if (item.kind === kind && target === period) return;
    setData(null);
    setMemoDraft({});
    setKind(item.kind);
    setPeriod(target);
  };

  const submitPayout = async (target: SupplierPayoutTarget, value: SupplierPayoutValue) => {
    setBusy(target.supplierName);
    try {
      const body = {
        supplierName: target.supplierName,
        kind: target.kind ?? kind,
        period: target.period ?? period,
        status: "paid",
        paidAmount: value.paidAmount,
        paidOn: value.paidOn,
        // 저장된 메모를 모르는 건(오늘 지급할 것)은 메모를 비워 두면 그대로 둠
        ...(target.memoUnknown && !value.memo ? {} : { memo: value.memo })
      };
      await readData(await apiFetch("/baljuora/admin/settlements", jsonInit("PUT", body)));
      const diff = value.paidAmount - (target.paid ? target.paid.recordedPayout : target.payoutAmount);
      toast.success(`${target.supplierName}: ${won(value.paidAmount)} 입금 기록${diff === 0 ? "" : ` · 계산보다 ${won(Math.abs(diff))} ${diff < 0 ? "덜" : "더"} 보냄`}${target.paid ? "" : " · 세금계산서 발행 대기"}`);
      setMemoDraft((current) => { const next = { ...current }; delete next[target.supplierName]; return next; });
      setPayFor(null);
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "입금 기록을 저장하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  // 물품 대금 세금계산서: 발행 확인(발행 완료) · 되돌리기(발행 대기)
  const openGoodsInvoice = (row: Row) => {
    if (!row.goodsInvoice) return;
    setGiFor({ supplierName: row.supplierName, periodLabel: periodTitle(kind, rowPeriod(row)), info: row.goodsInvoice, kind: kind as InvoiceTarget["kind"], period: rowPeriod(row) });
  };

  const saveGoodsInvoice = async (target: InvoiceTarget, status: "confirmed" | "waiting", value?: GoodsInvoiceConfirmValue) => {
    setBusy(target.supplierName);
    try {
      await readData(await apiFetch("/baljuora/admin/settlements/goods-invoice", jsonInit("PUT", { ...target, status, ...(value ? { approvalNo: value.approvalNo, issuedOn: value.issuedOn } : {}) })));
      toast.success(status === "confirmed" ? `${target.supplierName}: 세금계산서 발행 완료로 표시했어요.` : `${target.supplierName}: 세금계산서를 발행 대기로 되돌렸어요.`);
      setGiFor(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "세금계산서 상태를 바꾸지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const undoGoodsInvoice = (row: Row) => {
    if (!window.confirm(`${row.supplierName} ${periodTitle(kind, rowPeriod(row))} 세금계산서 발행 완료 표시를 되돌릴까요?\n'발행 대기'로 바뀌고 적어 둔 승인번호·발행일은 지워져요.`)) return;
    void saveGoodsInvoice({ supplierName: row.supplierName, kind: kind as InvoiceTarget["kind"], period: rowPeriod(row) }, "waiting");
  };

  const change = async (row: Row, status: SupplierSettlementStatus) => {
    if (kind !== "fee" && status === "paid") {
      openPayout(row);
      return;
    }
    if (kind !== "fee" && status === "pending" && !window.confirm(`${row.supplierName} ${periodTitle(kind, rowPeriod(row))}을 지급 대기로 되돌릴까요?\n적어 둔 입금액${row.paid?.entered ? ` ${won(row.paid.amount)}` : ""}·입금일 기록도 지워져요.`)) return;
    if (kind === "fee" && status === "paid" && !window.confirm(`${row.supplierName}에 ${monthLabel(period)} 판매 수수료 ${won(payable(row))}을 청구할까요?\n공급사 센터 달력에 ${formatPayoutLabel({ payoutStart: view?.payoutFrom ?? "", payoutEnd: view?.payoutTo ?? "" })} 입금일과 금액이 보여요.`)) return;
    if (kind === "fee" && status === "done" && !window.confirm(`${row.supplierName} ${monthLabel(period)} 판매 수수료 ${won(payable(row))} 입금을 확인했나요?\n정산 완료로 바뀌고, 수수료 세금계산서 발행 대상이 돼요.`)) return;
    setBusy(row.supplierName);
    try {
      await send(row, status, memoDraft[row.supplierName]);
      toast.success(`${row.supplierName}: ${statusLabel(kind, status)}`);
      setMemoDraft((current) => { const next = { ...current }; delete next[row.supplierName]; return next; });
      await Promise.all([load(), kind === "fee" ? Promise.resolve() : loadDue()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "정산 상태를 바꾸지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const saveMemo = async (row: Row) => {
    setBusy(row.supplierName);
    try {
      await send(row, row.status, memoDraft[row.supplierName] ?? "");
      toast.success("메모를 저장했어요.");
      setMemoDraft((current) => { const next = { ...current }; delete next[row.supplierName]; return next; });
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "메모를 저장하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const isFee = kind === "fee";
  const view = data && data.kind === kind && data.period === period ? data : null;
  /** 지급 탭의 지급 대기 줄 지급일 상태(보낼 금액이 있는 줄만) */
  const timingOf = (row: Row) => {
    if (isFee || row.status !== "pending" || row.payoutAmount <= 0 || !view) return null;
    const from = row.payoutFrom ?? view.payoutFrom;
    return from ? payoutTiming(from, row.payoutTo ?? view.payoutTo ?? from, today) : null;
  };
  const timingCounts = (() => {
    const counts = { today: 0, late: 0, upcoming: 0 };
    for (const row of view?.rows ?? []) {
      const timing = timingOf(row);
      if (timing) counts[timing.tone] += 1;
    }
    return counts;
  })();
  // 지급 탭: 물품 대금 세금계산서 — 지급 완료한 곳 · 발행 완료 · 공급사가 발행했다고 알린 곳
  const invoiceCounts = (() => {
    const rows = !isFee && view ? view.rows.filter((row) => row.goodsInvoice) : [];
    return {
      paid: rows.length,
      confirmed: rows.filter((row) => row.goodsInvoice?.status === "confirmed").length,
      reported: rows.filter((row) => row.goodsInvoice?.status === "reported").map((row) => row.supplierName)
    };
  })();
  const billable = isFee && view ? view.rows.filter((row) => row.status === "pending" && row.commission > 0) : [];
  const [downloaded, setDownloaded] = useState<string[]>([]);
  useEffect(() => { setDownloaded([]); }, [kind, period]);

  // 판매 수수료 "한 번에 청구하기": 청구 전 공급사를 모두 청구함(입금 대기)으로
  const billAll = async () => {
    if (!view || billable.length === 0) return;
    const total = billable.reduce((sum, row) => sum + payable(row), 0);
    if (!window.confirm(`${monthLabel(period)} 판매 수수료 ${billable.length}곳 · 합계 ${won(total)}을 한 번에 청구할까요?\n공급사 센터 달력에 ${formatPayoutLabel({ payoutStart: view.payoutFrom, payoutEnd: view.payoutTo })} 입금일과 금액이 보여요.`)) return;
    setBusy("bulk");
    try {
      await readData(await apiFetch("/baljuora/admin/settlements/bulk", jsonInit("PUT", { kind: "fee", period, status: "paid", supplierNames: billable.map((row) => row.supplierName) })));
      toast.success(`${billable.length}곳에 판매 수수료를 청구했어요.`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "청구하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const saveVatMode = async (included: boolean) => {
    setBusy("vat");
    try {
      await readData(await apiFetch("/baljuora/admin/hometax/settings", jsonInit("PUT", { commissionVatIncluded: included })));
      toast.success(included ? "판매 수수료에 부가세가 포함된 것으로 계산해요." : "판매 수수료와 부가세(10%)를 따로 받아요.");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "설정을 저장하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  // 수수료 세금계산서 홈택스 일괄발급 파일(입금 확인 + 발행 전 공급사)
  const downloadInvoices = async (names: string[]) => {
    if (names.length === 0) return;
    setBusy("invoice-file");
    try {
      const query = names.map((name) => `supplier=${encodeURIComponent(name)}`).join("&");
      const response = await apiFetch(`/baljuora/admin/settlements/fee-invoice-file?month=${period}&${query}`);
      if (!response.ok) return;
      const included = (() => {
        try { return JSON.parse(decodeURIComponent(response.headers.get("X-Doogo-Invoice-Suppliers") ?? "")) as string[]; } catch { return names; }
      })();
      await saveResponseFile(response, `홈택스_판매수수료_세금계산서_${period}.xlsx`);
      setDownloaded(Array.isArray(included) && included.length > 0 ? included : names);
      toast.success("홈택스 일괄발급 파일을 받았어요. 홈택스에 올려 발행한 뒤 '발행 완료로 표시'를 눌러 주세요.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "파일을 만들지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const markInvoices = async (names: string[], issued: boolean) => {
    if (names.length === 0) return;
    if (!issued && !window.confirm(`${names.join(", ")} 세금계산서 발행 표시를 되돌릴까요?`)) return;
    setBusy("invoice-mark");
    try {
      await readData(await apiFetch("/baljuora/admin/settlements/fee-invoices", jsonInit("POST", { month: period, supplierNames: names, issued })));
      toast.success(issued ? `${names.length}곳 세금계산서를 발행 완료로 표시했어요.` : "발행 표시를 되돌렸어요.");
      if (issued) setDownloaded([]);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "세금계산서 상태를 바꾸지 못했습니다.");
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="sa-page ssa-page">
      <div className="admin-page-heading">
        <div><span>SETTLEMENT</span><h1>공급사 정산</h1><p>공급사 관리에서 정한 정산 방식(판매수수료 · 일반 도매)대로 지급할 금액과 받을 수수료를 자동으로 계산해요. 공급사 센터에서도 같은 상태가 보여요.</p></div>
        {todayMode ? (
          <div className="sa-month ssa-range-head ssa-today-head" role="group" aria-label="오늘 지급">
            <strong>{dayTitle(due?.today ?? today)} 지급할 것</strong>
            <button type="button" className="ssa-cal-open" onClick={() => void loadDue()} aria-label="오늘 지급할 것 새로 불러오기" title="새로 불러오기"><RefreshCw size={15} aria-hidden="true" /> 새로고침</button>
          </div>
        ) : rangeMode ? (
          <div className="sa-month ssa-range-head" role="group" aria-label="정산 기간">
            <strong>{rangeTitle(range)} 판매분</strong>
            <button type="button" className="ssa-cal-open is-active" onClick={() => setCalendarOpen((current) => !current)} aria-expanded={calendarOpen} aria-label="달력으로 기간 고르기"><CalendarDays size={15} aria-hidden="true" /> 달력</button>
          </div>
        ) : (
          <div className="sa-month" role="group" aria-label="정산 기간">
            <button type="button" onClick={() => move(-1)} aria-label={MOVE_LABELS[kind][0]} disabled={prevDisabled} title={prevDisabled ? "정산은 2026년 11월 1일 판매분부터예요" : undefined}><ChevronLeft size={17} /></button>
            <strong>{periodTitle(kind, period)}</strong>
            <button type="button" onClick={() => move(1)} aria-label={MOVE_LABELS[kind][1]} disabled={nextDisabled}><ChevronRight size={17} /></button>
            {kind === "daily" && period !== currentPeriod && <button type="button" className="ssa-today" onClick={showCurrent}>오늘</button>}
            {/* 2026-12-07 MD 요청 "이 부분에 달력을 넣어 선택할 수 있게": 시작일~끝날을 골라 모든 공급사 그 기간 정산(기간 직접 조회) */}
            <button type="button" className="ssa-cal-open" onClick={() => openRange(true)} aria-label="달력으로 기간 고르기" title="달력으로 시작일~끝날을 골라 모든 공급사의 그 기간 정산 금액을 봐요"><CalendarDays size={15} aria-hidden="true" /> 달력</button>
          </div>
        )}
      </div>
      {!todayMode && <DuePayoutsBanner data={due} failed={dueFailed} onOpen={openToday} onRetry={() => void loadDue()} />}
      <SettlementMailStrip />
      <div className="sa-period ssa-tabs" role="tablist" aria-label="정산 종류">
        {/* 2026-12-08: 첫 탭 = 지급일이 된 것만(오늘 지급 · 밀린 지급) */}
        <button type="button" role="tab" aria-selected={todayMode} className={`ssa-today-tab${todayMode ? " is-active" : ""}`} onClick={openToday}>
          <Banknote size={15} aria-hidden="true" /> 오늘 지급{due && due.items.length > 0 && <b className={`ssa-tab-count${due.totals.overdue.count > 0 ? " is-late" : ""}`}>{due.items.length.toLocaleString("ko-KR")}</b>}
        </button>
        {KIND_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = !rangeMode && !todayMode && kind === tab.kind;
          return <button key={tab.kind} type="button" role="tab" aria-selected={active} className={active ? "is-active" : ""} onClick={() => switchKind(tab.kind)}><Icon size={15} aria-hidden="true" /> {tab.label}</button>;
        })}
        <button type="button" role="tab" aria-selected={rangeMode} className={rangeMode ? "is-active" : ""} onClick={() => openRange(!rangeMode)}><CalendarDays size={15} aria-hidden="true" /> 기간 직접 조회</button>
      </div>
      <SalesSyncCard sync={todayMode ? due?.sync ?? null : view?.sync ?? null} onDone={() => void (todayMode ? loadDue() : rangeMode ? Promise.resolve() : load())} compact />
      {todayMode ? (
        <DuePayoutsToday data={due} failed={dueFailed} busyName={busy} onRetry={() => void loadDue()} onTransfer={openDueTransfer} onPaid={openDuePaid} onShow={showDueItem} />
      ) : rangeMode ? (
        <SettlementRangeView range={range} onRange={(next) => { setRange(next); setCalendarOpen(false); }} calendarOpen={calendarOpen} onCalendarOpen={setCalendarOpen} onShowPeriod={showRangePeriod} />
      ) : !view ? (
        <div className="admin-loading inline"><div className="spinner" /><span>공급사 정산을 불러오는 중…</span></div>
      ) : (
        <>
          {isFee ? (
            <section className="sales-kpi-grid sa-kpi">
              <article className="is-profit"><span>받을 판매 수수료</span><strong>{won(view.rows.reduce((sum, row) => sum + payable(row), 0))}</strong><small>{formatPayoutLabel({ payoutStart: view.payoutFrom, payoutEnd: view.payoutTo })} · 공급사 → 두고푸드{view.invoice && !view.invoice.vatIncluded ? " · 부가세 별도 포함" : ""}</small></article>
              <article><span>수수료 기준 판매 대금</span><strong>{won(view.totals.goodsAmount)}</strong><small>배송비 제외 · 판매수수료 방식 공급사 {view.rows.length.toLocaleString("ko-KR")}곳</small></article>
              <article className={view.totals.pending ? "is-warning" : ""}><span>청구 전</span><strong>{view.totals.pending.toLocaleString("ko-KR")}곳</strong><small>청구함 · 입금 대기 {view.totals.paid.toLocaleString("ko-KR")}곳</small></article>
              <article><span>입금 확인 · 정산 완료</span><strong>{view.totals.done.toLocaleString("ko-KR")}곳</strong><small>세금계산서 발행 {(view.invoice?.issued ?? 0).toLocaleString("ko-KR")}곳</small></article>
            </section>
          ) : (
            <section className="sales-kpi-grid sa-kpi">
              <article className="is-profit"><span>지급 합계</span><strong>{won(view.totals.payoutAmount)}</strong><small>{formatPayoutLabel({ payoutStart: view.payoutFrom, payoutEnd: view.payoutTo })} 지급 · 두고푸드 → 공급사</small></article>
              <article><span>물품 대금</span><strong>{won(view.totals.goodsAmount)}</strong><small>판매수수료 = 판매 금액 · 도매 = 원가 × 수량</small></article>
              <article><span>배송비(100% 지급)</span><strong>{won(view.totals.shippingFee)}</strong><small>공급사 매입 배송비</small></article>
              <article className={view.totals.pending ? "is-warning" : ""}><span>지급 대기</span><strong>{view.totals.pending.toLocaleString("ko-KR")}곳</strong><small>{[timingCounts.today ? `오늘 지급 ${timingCounts.today}곳` : "", timingCounts.late ? `지급일 지남 ${timingCounts.late}곳` : "", timingCounts.upcoming ? `지급 예정 ${timingCounts.upcoming}곳` : ""].filter(Boolean).map((text) => `${text} · `).join("")}지급 완료 {(view.totals.paid + view.totals.done).toLocaleString("ko-KR")}곳{view.totals.paidAmount ? ` · 입금 ${won(view.totals.paidAmount)}` : ""}{view.totals.paidDiff ? ` (계산과 ${view.totals.paidDiff > 0 ? "+" : "−"}${won(Math.abs(view.totals.paidDiff))})` : ""}{invoiceCounts.paid > 0 ? ` · 세금계산서 완료 ${invoiceCounts.confirmed}/${invoiceCounts.paid}곳` : ""}</small></article>
            </section>
          )}
          {kind === "daily" && (view.pendingDays?.length ?? 0) > 0 && (
            <div className="ssa-pending-days" role="group" aria-label="지급 대기 날짜">
              <span><AlertTriangle size={15} aria-hidden="true" /> 지급 대기(최근 14일)</span>
              {view.pendingDays?.map((day) => (
                <button key={day.date} type="button" className={day.date === period ? "is-active" : ""} onClick={() => goTo(day.date)} aria-pressed={day.date === period}>
                  <b>{dayTitle(day.date)}</b> {day.suppliers.toLocaleString("ko-KR")}곳 · {won(day.payoutAmount)}
                </button>
              ))}
            </div>
          )}
          {!view.closed && <p className="sa-notice"><AlertTriangle size={15} aria-hidden="true" /><span>{periodTitle(kind, period)}은 아직 끝나지 않았어요. 금액은 지금까지 판매 기준이에요.{isFee ? " 판매 수수료는 달이 끝난 뒤(다음 달 1일부터) 청구할 수 있어요." : ""}{kind === "daily" ? " 지급 완료 뒤에 들어온 주문은 '금액이 바뀜'으로 알려 드려요." : ""}</span></p>}
          {isFee && view.closed && billable.length > 0 && (
            <div className="ssa-bulk">
              <span><BadgePercent size={16} aria-hidden="true" /> 청구 전 <b>{billable.length.toLocaleString("ko-KR")}곳</b> · 합계 <b>{won(billable.reduce((sum, row) => sum + payable(row), 0))}</b></span>
              <button type="button" className="primary-action" onClick={() => void billAll()} disabled={busy !== ""}><Send size={15} aria-hidden="true" /> 한 번에 청구하기</button>
            </div>
          )}
          {!isFee && invoiceCounts.reported.length > 0 && (
            <p className="sa-notice ssa-info ssa-gi-notice" role="status">
              <BellRing size={15} aria-hidden="true" />
              <span>공급사가 물품 대금 세금계산서를 발행했다고 알렸어요: <b>{invoiceCounts.reported.slice(0, 4).join(", ")}{invoiceCounts.reported.length > 4 ? ` 외 ${invoiceCounts.reported.length - 4}곳` : ""}</b> — 홈택스 매입 목록에서 금액을 확인하고 상태 칸의 '발행 확인'을 눌러 주세요.</span>
            </p>
          )}
          {!isFee && view.otherCycle && view.otherCycle.suppliers > 0 && (
            <p className="sa-notice ssa-info ssa-other-cycle">
              <span>다른 지급 주기 공급사(이 기간 판매분)는 각 탭에서 봐요:</span>
              {view.otherCycle.byCycle
                ? (Object.entries(view.otherCycle.byCycle) as Array<[SupplierSettlementCycle, { suppliers: number; payoutAmount: number }]>).map(([cycle, entry]) => (
                  <button key={cycle} type="button" onClick={() => switchKind(CYCLE_TAB[cycle] ?? "weekly")}>{SUPPLIER_CYCLE_LABELS[cycle] ?? cycle} {entry.suppliers.toLocaleString("ko-KR")}곳 · {won(entry.payoutAmount)} ›</button>
                ))
                : <span>{view.otherCycle.suppliers.toLocaleString("ko-KR")}곳 · {won(view.otherCycle.payoutAmount)}</span>}
            </p>
          )}
          {!isFee && <LedgerModeStrip onChanged={() => void refresh()} />}
          {view.rows.length === 0 ? (
            <section className="admin-card sa-empty"><HandCoins size={30} aria-hidden="true" /><strong>{periodTitle(kind, period)} {isFee ? "받을 판매 수수료가" : "지급할 공급사가"} 없어요.</strong><p>발주오라 판매를 불러오면 DB센터 상품의 공급사로 나눠 정산 금액이 계산됩니다. 정산 방식은 공급사 관리에서 정해요.</p>{period < currentPeriod && <button type="button" className="outline-button" onClick={showCurrent}>진행 중인 {CURRENT_NAME[kind]} 판매분 보기</button>}</section>
          ) : (
            <section className="admin-card">
              <div className="admin-table-wrap">
                <table className="admin-table stackable-table sa-table sa-settle-table ssa-table">
                  <thead>
                    {isFee
                      ? <tr><th>공급사</th><th>판매 대금</th><th>수수료</th><th>상태</th><th>메모 <small className="ssa-memo-private">마스터만</small></th><th>바꾸기</th></tr>
                      : <tr><th>공급사</th><th>판매 금액</th><th>물품 대금</th><th>배송비</th><th>지급 합계</th><th>상태</th><th>메모 <small className="ssa-memo-private">마스터만</small></th><th>바꾸기</th></tr>}
                  </thead>
                  <tbody>
                    {view.rows.map((row) => {
                      const next = NEXT[kind][row.status] ?? null;
                      const previous = PREVIOUS[row.status];
                      const memo = memoDraft[row.supplierName] ?? row.memo ?? "";
                      const owed = isFee ? row.commission > 0 : row.payoutAmount > 0;
                      return (
                        <tr key={row.supplierName} className={`is-${row.status}`}>
                          <td data-label="공급사" className="stack-wide ssa-supplier-cell">
                            <strong>{row.supplierName}</strong>
                            <small><TypeBadge row={row} /> {row.supplierId
                              /* 2026-12-08: 지급 주기를 바로 확인·바꾸기(예: 월 정산인데 주 정산으로 저장된 공급사) */
                              ? <Link className="ssa-cycle-link" to={`/admin/suppliers?supplier=${encodeURIComponent(row.supplierId)}`} title="공급사 관리에서 정산 방식(지급 주기) 확인·바꾸기">{SUPPLIER_CYCLE_LABELS[row.cycle]}{row.cycle === "weekly" && row.weekStart && row.weekStart !== "mon" ? `(${SUPPLIER_WEEK_START_LABELS[row.weekStart]})` : ""}</Link>
                              : <>{SUPPLIER_CYCLE_LABELS[row.cycle]}{row.cycle === "weekly" && row.weekStart && row.weekStart !== "mon" ? `(${SUPPLIER_WEEK_START_LABELS[row.weekStart]})` : ""}</>}{row.registered ? (row.explicit ? "" : " · 기본값") : " · 공급사 목록에 없음"}{row.hasAccount ? " · 공급사 센터 계정" : ""}</small>
                            {kind === "weekly" && row.period && row.period !== period && (
                              <span className="ssa-own-week" title="이 공급사의 주 정산 기간(공급사 관리에서 월~일 · 화~월 · … · 일~토를 골라요)">
                                <CalendarRange size={12} aria-hidden="true" /> {SUPPLIER_WEEK_START_LABELS[row.weekStart ?? "tue"]} · {periodTitle(kind, row.period).replace(/ 판매분$/, "")}{row.payoutFrom ? ` · ${formatPayoutLabel({ payoutStart: row.payoutFrom, payoutEnd: row.payoutTo ?? row.payoutFrom })} 지급` : ""}
                              </span>
                            )}
                            {row.otherWeek && (
                              <small className="sa-warn-text ssa-other-week"><AlertTriangle size={12} aria-hidden="true" /><span>예전 기준({SUPPLIER_WEEK_START_LABELS[row.otherWeek.weekStart]}) {periodTitle(kind, row.otherWeek.period).replace(/ 판매분$/, "")}에 {PAYOUT_STATUS_LABELS[row.otherWeek.status]} 기록이 있어요 — 같은 판매분을 두 번 보내지 않게 확인해 주세요.</span></small>
                            )}
                            {!isFee && row.supplierName !== UNNAMED_SUPPLIER && (
                              <button type="button" className="ssa-invoice-open" onClick={() => setInvoiceFor({ supplierName: row.supplierName, kind: kind as InvoiceTarget["kind"], period: rowPeriod(row) })} aria-label={`${row.supplierName} 거래명세서 보기`} title="판매 줄별 거래명세서 · PDF·엑셀 받기">
                                <FileText size={14} aria-hidden="true" /> 거래명세서
                              </button>
                            )}
                          </td>
                          {isFee ? (
                            <>
                              <td data-label="판매 대금"><b>{won(row.goodsAmount)}</b><small>판매 {won(row.saleAmount)}{row.returnAmount ? ` · 취소·반품 -${won(row.returnAmount)}` : ""}</small></td>
                              <td data-label={`수수료(${row.commissionRate}%)`}><b>{won(payable(row))}</b><small>{row.commissionRate}%{row.invoiceAmounts && view.invoice && !view.invoice.vatIncluded ? ` · 수수료 ${won(row.commission)} + 부가세 ${won(row.invoiceAmounts.tax)}` : ""} · {formatPayoutLabel({ payoutStart: view.payoutFrom, payoutEnd: view.payoutTo })}까지</small></td>
                            </>
                          ) : (
                            <>
                              <td data-label="판매 금액">{won(row.netAmount)}<small>{row.orders.toLocaleString("ko-KR")}건 · {row.quantity.toLocaleString("ko-KR")}개{row.returnAmount ? ` · 반품 -${won(row.returnAmount)}` : ""}</small></td>
                              <td data-label="물품 대금"><b>{won(row.goodsAmount)}</b><small>{row.type === "commission" ? "판매 금액 100%" : `원가 × 수량 · 마진 ${won(row.doogoProfit)}`}{row.costMissing ? ` · 원가 모르는 ${row.costMissing}줄` : ""}</small>{row.type === "commission" && row.costAmount > 0 && row.costAmount < row.goodsAmount && <small className="ssa-cost-hint" title="판매수수료 방식은 판매 금액 100%를 보내요. 원가(매입원가)로 보내기로 한 거래면 공급사 관리에서 정산 방식을 '일반 도매(매입)'로 바꿔 주세요.">매입원가 합계 {won(row.costAmount)} · <Link to={row.supplierId ? `/admin/suppliers?supplier=${encodeURIComponent(row.supplierId)}` : "/admin/suppliers"}>정산 방식 확인 ›</Link></small>}</td>
                              <td data-label="배송비"><span className="ssa-ship"><Truck size={13} aria-hidden="true" /> {won(row.shippingFee)}</span></td>
                              <td data-label="지급 합계" className={row.type === "commission" ? "ssa-pay-cell is-commission" : "ssa-pay-cell"}>
                                {/* 판매수수료 공급사(2026-12-01): [판매수수료 적용] 지급 합계 = 물품 대금 + 배송비, 아래 빗금 칸 = 판매 수수료(물품 대금만, 따로 청구) */}
                                {row.type === "commission" && <CommissionAppliedTag />}
                                <b className="ssa-total">{won(row.payoutAmount)}</b>
                                {row.type === "commission" && <small className="cfee-formula">물품 대금 + 배송비</small>}
                                {row.payoutAmount < 0 && <small className="ssa-minus">취소·반품만 있어 공급사가 돌려줄 금액 · 다음 지급에서 빼요</small>}
                                {row.status === "pending" && (row.carryBefore ?? 0) !== 0 && <small className={`ssa-carry ${(row.carryBefore ?? 0) < 0 ? "is-less" : "is-more"}`}>{carryLabel(row.carryBefore ?? 0, row.carryMinus ?? 0)}</small>}
                                {row.type === "commission" && row.goodsAmount !== 0 && <CommissionFeeHatch goodsAmount={row.goodsAmount} rate={row.commissionRate} cycle={kind as SupplierSettlementCycle} />}
                                <LedgerMatchLine match={row.ledgerMatch} />
                                <StatementRowChips statement={row.statement} extraDays={row.extraDays} commission={row.type === "commission"} />
                              </td>
                            </>
                          )}
                          <td data-label="상태">
                            {/* 지급 대기 줄(2026-12-08): 지급일로 '오늘 지급' · '지급 예정' · '지급일 지남'(오늘 지급할 것만 한눈에) */}
                            {(() => {
                              const timing = timingOf(row);
                              return timing
                                ? <><span className={`sa-status is-pending ssa-timing is-${timing.tone}`}>{timing.label}</span><small className={`ssa-timing-detail is-${timing.tone}`}>{timing.detail}</small></>
                                : <span className={`sa-status is-${row.status}`}>{statusLabel(kind, row.status)}</span>;
                            })()}
                            <small>{row.doneAt ? `확인 ${formatDateTime(row.doneAt)}` : row.paidAt ? `${isFee ? "청구" : "지급"} ${formatDateTime(row.paidAt)}` : ""}{row.updatedBy ? ` · ${row.updatedBy}` : ""}</small>
                            {!isFee && row.status !== "pending" && row.paid && (
                              <span className="ssa-paid">
                                <b>{won(row.paid.amount)} 입금</b>
                                {row.paid.paidOn ? <span className="ssa-paid-on">입금일 {shortDay(row.paid.paidOn)}</span> : null}
                                {row.paid.diff !== 0 && <small className={`ssa-paid-diff ${row.paid.diff < 0 ? "is-less" : "is-more"}`}>계산 {won(row.paid.recordedPayout)}보다 {won(Math.abs(row.paid.diff))} {row.paid.diff < 0 ? "덜" : "더"} 보냄</small>}
                              </span>
                            )}
                            {!isFee && row.goodsInvoice && <GoodsInvoiceChip info={row.goodsInvoice} busy={busy === row.supplierName} supplierName={row.supplierName} onConfirm={() => openGoodsInvoice(row)} onUndo={() => undoGoodsInvoice(row)} />}
                            {isFee && row.commission > 0 && (
                              <span className={`ssa-invoice${row.invoice?.issued ? " is-issued" : ""}`}>
                                <Receipt size={12} aria-hidden="true" /> {row.invoice?.issued ? `세금계산서 발행${row.invoice.issuedAt ? ` · ${formatDateTime(row.invoice.issuedAt)}` : ""}` : "세금계산서 발행 전"}
                                {row.invoice?.issued && <button type="button" className="ssa-invoice-undo" onClick={() => void markInvoices([row.supplierName], false)} disabled={busy !== ""} aria-label={`${row.supplierName} 세금계산서 발행 표시 되돌리기`} title="발행 표시 되돌리기"><Undo2 size={12} /></button>}
                              </span>
                            )}
                            {isFee && row.commission > 0 && (row.taxProblems?.length ?? 0) > 0 && <small className="sa-warn-text"><AlertTriangle size={12} aria-hidden="true" /><span>세금계산서 정보 부족: {row.taxProblems?.join(", ")} — <Link to={row.supplierId ? `/admin/suppliers?supplier=${encodeURIComponent(row.supplierId)}` : "/admin/suppliers"}>{row.supplierId ? "공급사 관리에서 채우기" : "공급사 관리에 등록하기"}</Link></span></small>}
                            {row.changedAfterRecord && row.recorded && <small className="sa-warn-text"><AlertTriangle size={12} aria-hidden="true" /> 상태를 바꾼 뒤 금액이 바뀜(그때 {won(isFee ? row.recorded.commission : row.recorded.payoutAmount)} → 지금 {won(isFee ? row.commission : row.payoutAmount)})</small>}
                          </td>
                          <td data-label="메모 · 마스터만" className="sa-wide-mobile">
                            <div className="sa-memo-edit">
                              <input value={memo} onChange={(event) => setMemoDraft({ ...memoDraft, [row.supplierName]: event.target.value })} placeholder={isFee ? "예: 12/2 계산서 발행" : "예: 11/23 국민 입금"} maxLength={500} aria-label={`${row.supplierName} 메모`} />
                              {memoDraft[row.supplierName] !== undefined && <button type="button" className="outline-button" onClick={() => void saveMemo(row)} disabled={busy === row.supplierName}>저장</button>}
                            </div>
                          </td>
                          <td data-label="바꾸기" className="sa-wide-mobile">
                            <div className="sa-settle-actions">
                              {!isFee && row.status === "pending" && owed && <button type="button" className="outline-button ssa-transfer-open" onClick={() => openTransfer(row)} disabled={busy === row.supplierName} aria-label={`${row.supplierName} 송금 진행`}><Send size={14} aria-hidden="true" /> 송금 진행</button>}
                              {next && <button type="button" className="primary-action" onClick={() => void change(row, next)} disabled={busy === row.supplierName || (!owed && row.status === "pending") || (isFee && row.status === "pending" && !view.closed)} title={isFee && row.status === "pending" && !view.closed ? "달이 끝난 뒤(다음 달 1일부터) 청구할 수 있어요" : undefined}>{NEXT_LABEL[kind][row.status]}</button>}
                              {!isFee && row.status !== "pending" && <button type="button" className="outline-button ssa-pay-edit" onClick={() => openPayout(row)} disabled={busy === row.supplierName} aria-label={`${row.supplierName} 입금액 고치기`}><PencilLine size={14} aria-hidden="true" /> 입금액</button>}
                              {!isFee && row.supplierName !== UNNAMED_SUPPLIER && row.ledgerMatch !== undefined && (
                                <button type="button" className={`outline-button ssa-adjust-btn${row.statement ? " is-issued" : row.ledgerMatch?.adjust ? " is-adjusted" : ""}`} onClick={() => setAdjustFor({ kind: kind as AdjustTarget["kind"], period: rowPeriod(row), supplierName: row.supplierName, periodLabel: periodTitle(kind, rowPeriod(row)) })} disabled={busy === row.supplierName} aria-label={`${row.supplierName} 정산서 수정·발급`} title="판매 기간을 정해 발주오라 매입처관리대장과 맞추고, 정산서 발급 → 메일 → 판매 수수료 세금계산서까지">
                                  <FileText size={14} aria-hidden="true" /> {row.statement ? (row.statement.changedAfterIssue || row.statement.mail?.stale || !row.statement.mail ? "정산서 · 확인할 것" : "발급한 정산서") : row.ledgerMatch?.adjust ? "정산서 수정됨" : "정산서 수정·발급"}
                                </button>
                              )}
                              {previous && <button type="button" className="sa-icon-button" onClick={() => void change(row, previous)} disabled={busy === row.supplierName} aria-label={`${row.supplierName} ${statusLabel(kind, previous)}로 되돌리기`} title="되돌리기"><Undo2 size={15} /></button>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="sa-foot">
                {isFee
                  ? <>판매 수수료 = 판매수수료 방식 공급사의 한 달 판매 대금(배송비 제외) × 수수료율. 달이 끝나면 <b>청구하기</b>(공급사 센터 달력에 1~3일 입금일·금액) → 공급사가 보내면 <b>입금 확인</b>(정산 완료) → 아래에서 <b>{COMMISSION_INVOICE_ITEM}</b> 세금계산서를 발행해요.</>
                  : <>지급 금액 = 물품 대금(판매수수료 = 판매 금액 100%, 일반 도매 = 원가 × 판매 수량) + 배송비(100%). {kind === "daily" ? "그날 판매분을 그날 보내고(공급사는 입금을 확인한 뒤 출고)" : kind === "weekly" ? "월~일 판매분을 다음 주 월요일에(화~월 · 수~화 … 공급사는 그 요일 기간 판매분을 다음 주 같은 요일에) 보내고" : "1일~말일 판매분을 다음 달 1~3일에 보내고"} <b>지급 완료로</b>에서 실제로 보낸 금액·입금일을 적어요(계산과 다르면 차이를 남기고 다음 정산에 알려 줘요). 물품 대금 세금계산서(면세 상품은 계산서)는 공급사가 지급 금액으로 두고푸드에 발행해요. <b>판매수수료 적용</b> 공급사는 지급 합계(물품 대금 + 배송비)에서 판매 수수료를 빼지 않고 빗금 칸(판매 수수료 = 물품 대금만 × 수수료율)으로 보여 줘요 — {kind === "weekly" ? "주마다 쌓인 판매 수수료를 합산해 " : kind === "daily" ? "날마다 쌓인 판매 수수료를 한 달 치 합산해 " : ""}다음 달 1~3일에 '판매 수수료(영업 대행) 정산서'로 따로 받아요('판매 수수료 청구' 탭).</>}
              </p>
            </section>
          )}
          {isFee && view.invoice && view.rows.some((row) => row.commission > 0) && (
            <FeeInvoicePanel
              info={view.invoice}
              month={period}
              busy={busy}
              downloaded={downloaded}
              onVatMode={(included) => void saveVatMode(included)}
              onDownload={(names) => void downloadInvoices(names)}
              onMark={(names) => void markInvoices(names, true)}
            />
          )}
        </>
      )}
      {invoiceFor && <SupplierInvoiceModal kind={invoiceFor.kind} period={invoiceFor.period} supplierName={invoiceFor.supplierName} onClose={() => { setInvoiceFor(null); void refresh(); }} />}
      {payFor && <SupplierPayoutModal target={payFor} busy={busy === payFor.supplierName} onClose={() => setPayFor(null)} onSubmit={(value) => void submitPayout(payFor, value)} />}
      {transferFor && (
        <SupplierTransferModal
          target={transferFor.view}
          onClose={() => setTransferFor(null)}
          onSent={(amount) => { setPayFor({ ...transferFor.payout, initialAmount: amount }); setTransferFor(null); }}
          onAddAccount={() => { setInvoiceFor(transferFor.invoice); setTransferFor(null); }}
        />
      )}
      {adjustFor && <SettlementAdjustModal target={adjustFor} onClose={() => setAdjustFor(null)} onSaved={() => void refresh()} />}
      {giFor && <GoodsInvoiceConfirmModal target={giFor} busy={busy === giFor.supplierName} onClose={() => setGiFor(null)} onSubmit={(value) => void saveGoodsInvoice({ supplierName: giFor.supplierName, kind: giFor.kind, period: giFor.period }, "confirmed", value)} />}
    </div>
  );
}
