// 공급사 정산서 = 발주오라 매입처관리대장 · 정산서 수정(2026-12-04 관리자 요청 "정산이 계속 틀려 맞추기 어려우니, 정산서를 공급사에게 발급할 때
// 발주오라 매입 정산 데이터와 똑같이 맞추고 · 그래도 안 맞을 수 있으니 DB센터에서 정산서를 직접 수정할 수 있게").
// - LedgerModeStrip: 정산 표 위 한 줄 — 정산서 금액 기준(발주오라 매입처관리대장과 같게 / DB센터 계산 그대로)과 마지막으로 읽은 매입처관리대장
// - LedgerMatchLine: 지급 합계 칸 아래 — 발주오라 매입 금액 · 맞춤(자동) ± · 수정 ± · 고친 뒤 판매가 바뀜
// - SettlementAdjustModal: '정산서' 창(2026-12-07 관리자 요청 "판매 날짜를 여기서 편하게 언제부터 언제까지 셋팅하면 DB센터 계산(판매줄)을
//   발주오라 매입처관리대장하고 일치하게 맞추고, 정산서 최종 발급하고, 이메일로 보내고, 세금계산서 발행까지") —
//   ① 판매 기간(날짜 칸·달력, 바꾸면 그 기간으로 다시 센 미리보기 · 빠지는 날은 다음 정산서가 이어서) → 발주오라 매입처관리대장 · DB센터 계산 ·
//   지급 정산서 · 날짜별 비교 → ② 정산서 발급(금액을 고쳤으면 함께 · 지급일) → ③ 공급사에게 메일(거래명세서 PDF·엑셀) →
//   ④ 판매수수료 공급사는 이 정산서의 판매 수수료 세금계산서(클로브 발행 요청 · 홈택스 엑셀).
// - StatementRowChips: 정산 표 줄의 발급한 정산서·메일·세금계산서·넘어온 날 표시
// 이 화면은 두고푸드 관리자만 봅니다(공급사 화면에는 '발주오라'를 쓰지 않음).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Bot,
  CalendarDays,
  CalendarRange,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  Info,
  Loader2,
  Mail,
  PencilLine,
  Receipt,
  RefreshCcw,
  Send,
  Truck,
  Undo2,
  X
} from "lucide-react";
import { toast } from "sonner";
import {
  PAYOUT_STATUS_LABELS,
  SETTLEMENT_START_DATE,
  formatPayoutLabel,
  isDateKey,
  weekdayOf,
  type SupplierSettlementStatus,
  type SupplierSettlementType
} from "@repo/shared/supplier-portal";
import { dayRuns } from "@repo/shared/supplier-statement";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { formatDateTime, jsonInit, readData, saveResponseFile, won } from "./sales-admin-shared";
import { shortDay } from "./settlement-labels";
import { SettlementRangeCalendar } from "./settlement-range";
import "./supplier-settlement-adjust.css";

export type LedgerMode = "baljuora" | "doogo";
export type LedgerCoverage = "full" | "partial" | "none" | "undated";

/** 정산 목록 줄마다 서버가 주는 발주오라 맞춤(043 전 DB·판매 수수료 탭이면 없음) */
export type LedgerMatch = {
  mode: LedgerMode;
  coverage: LedgerCoverage;
  baljuoraPurchase: number | null;
  readFrom: string | null;
  readTo: string | null;
  doogoPayout: number;
  autoAdjust: number;
  manualGoods: number;
  manualShipping: number;
  adjust: { reason: string; updatedAt: string; updatedBy: string | null; target: { goods: number; shipping: number }; basePayout: number; baseChanged: boolean } | null;
};

export type LedgerState = {
  mode: LedgerMode;
  ready: boolean;
  readAt: string | null;
  from: string | null;
  to: string | null;
  complete: boolean;
  error: string | null;
  listed: number;
  suppliers: number;
  matched: number;
  undated: number;
  incomplete: number;
};

export type AdjustTarget = { kind: "weekly" | "monthly" | "daily"; period: string; supplierName: string; periodLabel: string };

type LedgerLine = { date: string | null; kind: "purchase" | "cancel" | "return" | "voucher" | "payment" | "other"; type: string; purchase: number; payment: number; balance: number | null; code: string | null };

type MovedDay = { date: string; recordKey: string; label: string; status: SupplierSettlementStatus; statement: boolean };
type ChainRecord = { recordKey: string; period: string; start: string; end: string; statement: { from: string; to: string } | null } | null;

/** 판매 기간(정해진 기간 · 고른 기간 미리보기 · 발급한 기간) */
type AdjustRange = {
  from: string;
  to: string;
  regularStart: string;
  regularEnd: string;
  regularPayoutFrom: string;
  regularPayoutTo: string;
  days: number;
  extraDays: string[];
  previewing: boolean;
  error: string | null;
  defaultPayoutFrom: string;
  defaultPayoutTo: string;
  previous: ChainRecord;
  next: ChainRecord;
  suggestedFrom: string | null;
  today: string;
};

type AdjustDaily = { date: string; baljuora: number | null; doogo: number; auto: number; statement: number; extra: boolean };

type FeeRecord = { status: string; method: string | null; approvalNumber: string | null; issuedAt: string | null; totalAmount: number; batchId: string | null } | null;

type StatementHistoryItem = { at: string; by: string | null; action: "issue" | "reissue" | "mail" | "fee" | "fee-cancel"; from: string; to: string; payout: number; note?: string | null };

/** 발급한 정산서(없으면 null) */
type StatementView = {
  from: string;
  to: string;
  payoutFrom: string;
  payoutTo: string;
  issuedAt: string;
  issuedBy: string | null;
  version: number;
  note: string;
  snapshot: { goods: number; shipping: number; payout: number; commission: number; baljuora: number | null; doogo: number; autoAdjust: number; manual: number; days: number; extraDays: string[] };
  changedAfterIssue: boolean;
  mail: { sentAt: string; to: string[]; by: string | null; payout: number; version: number; stale: boolean } | null;
  fee: {
    recordId: string;
    batchId: string;
    channel: "clobe" | "hometax";
    writeDate: string;
    commission: number;
    supply: number;
    tax: number;
    days: string[];
    excludedDays: string[];
    at: string;
    by: string | null;
    record: FeeRecord;
  } | null;
  history: StatementHistoryItem[];
};

/** 판매수수료 공급사: 이 정산서로 낼 판매 수수료 세금계산서(이미 월 청구한 달 날짜는 뺌) */
type FeePreview = { rate: number; goodsAmount: number; commission: number; days: string[]; excludedDays: string[]; billedMonths: string[] } | null;

type AdjustView = {
  kind: AdjustTarget["kind"];
  period: string;
  recordKey: string;
  supplierName: string;
  supplierId: string | null;
  type: SupplierSettlementType;
  cycle: string;
  commissionRate: number;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  status: SupplierSettlementStatus;
  range: AdjustRange;
  effects: { taken: MovedDay[]; given: MovedDay[]; blocked: string | null; warnings: string[] };
  canIssue: boolean;
  issueBlocked: string | null;
  current: { goods: number; shipping: number; payout: number; commission: number };
  doogo: { goods: number; shipping: number };
  autoAdjust: number;
  manualGoods: number;
  manualShipping: number;
  match: LedgerMatch;
  daily: AdjustDaily[];
  baljuora: {
    ready: boolean;
    mode: LedgerMode;
    coverage: LedgerCoverage;
    purchase: number | null;
    readAt: string | null;
    readFrom: string | null;
    readTo: string | null;
    sums: { purchase: number; cancel: number; return: number; voucher: number; payment: number; other: number };
    undated: number;
    lines: LedgerLine[];
  };
  adjust: {
    goodsDelta: number;
    shippingDelta: number;
    reason: string;
    base: { goods: number; shipping: number; payout: number };
    target: { goods: number; shipping: number };
    updatedAt: string;
    updatedBy: string | null;
    history?: Array<{ at: string; by: string | null; goodsDelta: number; shippingDelta: number; reason: string }>;
    baseChanged: boolean;
  } | null;
  statement: StatementView | null;
  fee: FeePreview;
  mailTo: string[];
};

type ClobeRequest = { url: string | null; expiresAt: string | null; text: string | null; reason: string | null };
type FeeResult = { recordId: string; batchId: string; channel: "clobe" | "hometax"; amounts: { supply: number; tax: number; total: number }; request: ClobeRequest | null; view: AdjustView };

const KIND_TEXT: Record<LedgerLine["kind"], string> = { purchase: "발주", cancel: "취소", return: "반품·교환", voucher: "전표", payment: "지급", other: "기타" };

function signed(value: number) {
  if (value === 0) return "0원";
  return `${value > 0 ? "+" : "−"}${won(Math.abs(value))}`;
}

/** 입력 글자 → 원(숫자·앞의 − 만), 비었으면 null */
export function parseSignedWon(text: string) {
  const negative = /^\s*[-−]/.test(text);
  const digits = text.replace(/[^\d]/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return negative ? -value : value;
}

function formatSignedWon(value: number | null) {
  if (value === null) return "";
  return `${value < 0 ? "-" : ""}${Math.abs(value).toLocaleString("ko-KR")}`;
}

// ── 정산 표 위 한 줄 ─────────────────────────────────────────────────────────────
export function LedgerModeStrip({ onChanged }: { onChanged: () => void }) {
  const [state, setState] = useState<LedgerState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setState(await readData<LedgerState>(await apiFetch("/baljuora/admin/settlements/ledger", { silent: true })));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const choose = async (mode: LedgerMode) => {
    if (!state || state.mode === mode || busy) return;
    const text = mode === "doogo"
      ? "정산서 금액을 DB센터 판매 계산 그대로 둘까요?\n발주오라 매입처관리대장과 다른 금액(맞춤)은 빼고 계산해요. 직접 고친 정산서 금액은 그대로 둬요."
      : "정산서 금액을 발주오라 매입처관리대장과 같게 맞출까요?\n주문 동기화 때 읽은 발주오라 매입 금액과 다른 만큼 '정산 조정'으로 더해요.";
    if (!window.confirm(text)) return;
    setBusy(true);
    try {
      setState(await readData<LedgerState>(await apiFetch("/baljuora/admin/settlements/ledger", jsonInit("PUT", { mode }))));
      toast.success(mode === "baljuora" ? "정산서 금액을 발주오라 매입처관리대장과 같게 맞춰요." : "정산서 금액을 DB센터 계산 그대로 보여 줘요.");
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "정산서 금액 기준을 바꾸지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };
  if (failed) return null;
  if (!state) return <div className="ssl-strip is-loading" aria-hidden="true" />;
  const readText = !state.ready
    ? "운영 배포 뒤 주문 동기화 때부터 발주오라 매입처관리대장을 읽어요."
    : state.readAt
      ? `마지막으로 읽은 매입처관리대장 ${formatDateTime(state.readAt)}${state.from && state.to ? ` · ${shortDay(state.from)} ~ ${shortDay(state.to)}` : ""} · 매입처 ${state.suppliers.toLocaleString("ko-KR")}곳`
      : "아직 매입처관리대장을 읽지 않았어요 — 운영 홈 '주문 동기화'(또는 '전체 동기화')를 하면 함께 읽어요.";
  return (
    <section className={`ssl-strip is-${state.mode}`} aria-label="정산서 금액 기준">
      <div className="ssl-strip-text">
        <span className="ssl-strip-title"><BookOpenCheck size={16} aria-hidden="true" /> 정산서 금액 기준</span>
        <small>{readText}{state.readAt && !state.complete && state.error ? ` · ${state.error}` : ""}{state.undated > 0 ? ` · 날짜를 모르는 줄이 있는 매입처 ${state.undated}곳` : ""}</small>
      </div>
      <div className="ssl-mode" role="radiogroup" aria-label="정산서 금액 기준 고르기">
        <button type="button" role="radio" aria-checked={state.mode === "baljuora"} className={state.mode === "baljuora" ? "is-active" : ""} onClick={() => void choose("baljuora")} disabled={busy}>발주오라 매입처관리대장과 같게</button>
        <button type="button" role="radio" aria-checked={state.mode === "doogo"} className={state.mode === "doogo" ? "is-active" : ""} onClick={() => void choose("doogo")} disabled={busy}>DB센터 계산 그대로</button>
      </div>
    </section>
  );
}

// ── 지급 합계 칸 아래 ────────────────────────────────────────────────────────────
export function LedgerMatchLine({ match }: { match: LedgerMatch | null | undefined }) {
  if (!match) return null;
  const manual = match.manualGoods + match.manualShipping;
  const parts: ReactNode[] = [];
  if (match.mode === "baljuora") {
    if (match.baljuoraPurchase !== null) {
      parts.push(<span key="b" className={`ssl-chip ${match.autoAdjust === 0 ? "is-same" : "is-auto"}`} title={match.coverage === "partial" ? "이 정산 기간 중 일부만 발주오라 매입처관리대장을 읽었어요" : undefined}>
        발주오라 매입 {won(match.baljuoraPurchase)}{match.coverage === "partial" ? " · 일부 기간" : ""}
      </span>);
      if (match.autoAdjust !== 0) parts.push(<span key="a" className="ssl-chip is-auto" title={`DB센터 계산 ${won(match.doogoPayout)}에서 발주오라 금액으로 맞춤`}>맞춤 {signed(match.autoAdjust)}</span>);
    } else if (match.coverage === "undated") {
      parts.push(<span key="u" className="ssl-chip is-muted">발주오라 장부 날짜 확인 필요</span>);
    } else {
      parts.push(<span key="n" className="ssl-chip is-muted">발주오라 매입 아직 없음</span>);
    }
  }
  if (manual !== 0) parts.push(<span key="m" className="ssl-chip is-manual" title={match.adjust?.reason ?? undefined}>수정 {signed(manual)}</span>);
  if (parts.length === 0) return null;
  return (
    <span className="ssl-line">
      {parts}
      {match.adjust?.baseChanged && <small className="ssl-warn"><AlertTriangle size={12} aria-hidden="true" /> 고친 뒤 판매 금액이 바뀌었어요</small>}
    </span>
  );
}

// ── 정산서 창(정산서 수정 · 발급 · 메일 · 판매 수수료 세금계산서) ─────────────────────────────────

/** Claude 새 대화 주소(문구를 채워서 엶 — tax-invoice-clobe.tsx와 같은 규칙, 그 화면 CSS를 함께 받지 않으려고 따로 둠) */
function claudeNewChatUrl(text: string) {
  return `https://claude.ai/new?q=${encodeURIComponent(text)}`;
}

const WEEKDAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

/** "12.1(화)" */
function dayLabel(date: string) {
  return `${shortDay(date)}(${WEEKDAY_NAMES[weekdayOf(date)]})`;
}

/** "11.30(월) ~ 12.6(일)" · 하루면 "12.7(월)" */
function spanLabel(from: string, to: string) {
  return from === to ? dayLabel(from) : `${dayLabel(from)} ~ ${dayLabel(to)}`;
}

/** 날짜 목록 → "11.30 · 12.8~12.13" */
function runsText(days: string[]) {
  return dayRuns(days).map((run) => (run.from === run.to ? shortDay(run.from) : `${shortDay(run.from)}~${shortDay(run.to)}`)).join(" · ");
}

/** 오가는 날짜를 정산 기록마다 묶어 글자로: "11.30 → 12.7~12.13 정산" */
function movedText(moves: MovedDay[], arrow: "→" | "←") {
  const byLabel = new Map<string, string[]>();
  for (const move of moves) byLabel.set(move.label, [...(byLabel.get(move.label) ?? []), move.date]);
  return [...byLabel.entries()].map(([label, days]) => `${runsText(days)} ${arrow} ${label}`).join(", ");
}

const HISTORY_TEXT: Record<StatementHistoryItem["action"], string> = { issue: "발급", reissue: "다시 발급", mail: "메일 보냄", fee: "판매 수수료 세금계산서", "fee-cancel": "세금계산서 취소" };

/** 판매 수수료 세금계산서 기록 상태 글자 */
function feeStatusText(fee: NonNullable<StatementView["fee"]>) {
  const status = fee.record?.status ?? null;
  if (status === "issued") return { tone: "is-done", text: `발행 완료${fee.record?.issuedAt ? ` · ${shortDay(fee.record.issuedAt)}` : ""}${fee.record?.approvalNumber ? ` · 승인번호 ${fee.record.approvalNumber}` : ""}` };
  if (status === "cancelled") return { tone: "is-muted", text: "취소됨" };
  if (!fee.record) return { tone: "is-muted", text: "기록을 읽지 못했어요" };
  return { tone: "is-wait", text: fee.channel === "clobe" ? "클로브 발행 대기" : "홈택스 올리기 전" };
}

type StepState = "done" | "now" | "todo" | "warn";

export function SettlementAdjustModal({ target, onClose, onSaved }: { target: AdjustTarget; onClose: () => void; onSaved: () => void }) {
  const [view, setView] = useState<AdjustView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [payoutEdit, setPayoutEdit] = useState<string | null>(null);
  const [goodsText, setGoodsText] = useState("");
  const [shippingText, setShippingText] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [clobe, setClobe] = useState<ClobeRequest | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const seq = useRef(0);

  const fill = useCallback((next: AdjustView) => {
    setView(next);
    setDraft({ from: next.range.from, to: next.range.to });
    setPayoutEdit(null);
    setGoodsText(formatSignedWon(next.current.goods));
    setShippingText(formatSignedWon(next.current.shipping));
    setReason(next.adjust?.reason ?? "");
  }, []);

  const load = useCallback(async (range: { from: string; to: string } | null) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const query = new URLSearchParams({ kind: target.kind, period: target.period, supplier: target.supplierName });
      if (range) {
        query.set("from", range.from);
        query.set("to", range.to);
      }
      const next = await readData<AdjustView>(await apiFetch(`/baljuora/admin/settlements/adjust?${query.toString()}`, { silent: true }));
      if (mine !== seq.current) return;
      fill(next);
      setError("");
    } catch (failure) {
      if (mine !== seq.current) return;
      const message = failure instanceof Error ? failure.message : "정산서를 불러오지 못했습니다.";
      setView((current) => {
        if (!current) setError(message);
        else toast.error(message);
        return current;
      });
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [fill, target.kind, target.period, target.supplierName]);
  useEffect(() => { void load(null); }, [load]);

  // 판매 기간을 바꾸면(달력·날짜 칸) 0.35초 뒤 그 기간으로 다시 셈(저장 안 함 — 발급할 때 저장)
  useEffect(() => {
    if (!view || !draft) return;
    if (draft.from === view.range.from && draft.to === view.range.to) return;
    if (!isDateKey(draft.from) || !isDateKey(draft.to)) return;
    const timer = window.setTimeout(() => { void load(draft); }, 350);
    return () => window.clearTimeout(timer);
  }, [draft, view, load]);

  const goods = parseSignedWon(goodsText);
  const shipping = parseSignedWon(shippingText);
  const total = goods !== null && shipping !== null ? goods + shipping : null;
  const amountChanged = view !== null && goods !== null && shipping !== null && (goods !== view.current.goods || shipping !== view.current.shipping);
  // 수정 전(DB센터 계산 + 발주오라 맞춤) 금액과 비교한 바뀐 금액
  const baseGoods = view ? view.current.goods - view.manualGoods : 0;
  const baseShipping = view ? view.current.shipping - view.manualShipping : 0;
  const delta = goods !== null && shipping !== null ? (goods - baseGoods) + (shipping - baseShipping) : 0;
  const needsReason = amountChanged && goods !== null && shipping !== null && (goods !== baseGoods || shipping !== baseShipping);
  const reasonOk = !needsReason || reason.trim().length >= 2;
  const baljuoraPurchase = view?.baljuora.purchase ?? null;
  const statement = view?.statement ?? null;
  const previewing = Boolean(view?.range.previewing);
  const payoutValue = payoutEdit ?? view?.payoutFrom ?? "";
  const payoutChanged = Boolean(view && payoutEdit !== null && payoutEdit !== view.payoutFrom);
  const draftPending = Boolean(view && draft && (draft.from !== view.range.from || draft.to !== view.range.to));
  const dirty = previewing || amountChanged || payoutChanged || draftPending;
  const pending = view?.status === "pending";
  const locked = Boolean(statement?.fee) && (previewing || draftPending);
  const issueDisabled = !view || loading || busy !== "" || draftPending || !view.canIssue || !reasonOk || goods === null || shipping === null || (Boolean(statement) && !dirty);

  const history = useMemo(() => (view?.adjust?.history ?? []).slice(-5).reverse(), [view]);
  const differentDays = useMemo(() => (view?.daily ?? []).filter((day) => day.baljuora !== null && day.baljuora !== day.doogo).length, [view]);
  const dailyTotals = useMemo(() => {
    const rows = view?.daily ?? [];
    const known = rows.filter((row) => row.baljuora !== null);
    return {
      baljuora: known.length > 0 ? known.reduce((sum, row) => sum + (row.baljuora ?? 0), 0) : null,
      doogo: rows.reduce((sum, row) => sum + row.doogo, 0),
      statement: rows.reduce((sum, row) => sum + row.statement, 0),
      unknown: rows.length - known.length
    };
  }, [view]);

  const setRange = (from: string, to: string) => {
    if (!from || !to) return;
    setDraft(from <= to ? { from, to } : { from: to, to: from });
  };

  // 다시 발급할 때 지급일: 직접 고친 날 → 발급한 정산서의 지급일(하루) 그대로 → 서버 기본
  const payoutOnForIssue = () => {
    if (!view) return null;
    if (payoutEdit) return payoutEdit;
    if (statement && !previewing && view.payoutFrom === view.payoutTo) return view.payoutFrom;
    return null;
  };

  const issue = async () => {
    if (!view || issueDisabled) return;
    const lines = [
      `${spanLabel(view.range.from, view.range.to)} 판매분으로 정산서를 ${statement ? "다시 " : ""}발급할까요?`,
      `지급 합계 ${won(total ?? view.current.payout)} · ${formatPayoutLabel({ payoutStart: payoutEdit ?? view.payoutFrom, payoutEnd: payoutEdit ?? view.payoutTo })} 지급`
    ];
    if (view.effects.given.length > 0) lines.push(`· 빠지는 날: ${movedText(view.effects.given, "→")}에 들어가요`);
    if (view.effects.taken.length > 0) lines.push(`· 가져오는 날: ${movedText(view.effects.taken, "←")}에서 빠져요`);
    for (const warning of view.effects.warnings) lines.push(`· ${warning}`);
    if (statement?.mail) lines.push("· 이미 보낸 정산서 메일은 다시 보내 주세요.");
    if (!window.confirm(lines.join("\n"))) return;
    setBusy("issue");
    try {
      const body: Record<string, unknown> = { kind: target.kind, period: target.period, supplierName: target.supplierName, from: view.range.from, to: view.range.to };
      const payoutOn = payoutOnForIssue();
      if (payoutOn) body.payoutOn = payoutOn;
      if (amountChanged && goods !== null && shipping !== null) {
        body.goodsAmount = goods;
        body.shippingFee = shipping;
        body.reason = reason.trim();
      }
      fill(await readData<AdjustView>(await apiFetch("/baljuora/admin/settlements/statement", jsonInit("POST", body))));
      toast.success(statement ? "정산서를 다시 발급했어요. 메일을 다시 보내 주세요." : "정산서를 발급했어요. 이제 공급사에게 메일을 보내 주세요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "정산서를 발급하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const cancelIssue = async () => {
    if (!view || !statement || busy) return;
    if (!window.confirm(`발급한 정산서(${spanLabel(statement.from, statement.to)})를 취소할까요?\n판매 기간이 정해진 기간(${spanLabel(view.range.regularStart, view.range.regularEnd)})으로 돌아가고, 앞뒤 정산으로 옮겼던 날짜도 원래대로 돌아가요.${statement.mail ? "\n이미 보낸 메일은 취소되지 않아요." : ""}`)) return;
    setBusy("cancel");
    try {
      fill(await readData<AdjustView>(await apiFetch("/baljuora/admin/settlements/statement/cancel", jsonInit("POST", { kind: target.kind, period: target.period, supplierName: target.supplierName }))));
      toast.success("정산서 발급을 취소했어요. 정해진 기간으로 돌아갔어요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "정산서 발급을 취소하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  // 지급 완료한 정산: 기간은 못 바꾸고 금액만 고침(예전 정산서 수정과 같음)
  const saveAmounts = async (reset: boolean) => {
    if (!view || busy) return;
    if (reset && !window.confirm("고친 정산서 금액을 지우고 되돌릴까요?\n발주오라 매입처관리대장 맞춤(또는 DB센터 계산) 금액으로 돌아가요.")) return;
    if (!reset && (!amountChanged || !reasonOk || goods === null || shipping === null)) return;
    if (!reset && view.status !== "pending" && !window.confirm(`이 정산은 이미 '${PAYOUT_STATUS_LABELS[view.status]}'이에요.\n고치면 공급사 센터·거래명세서 금액이 바뀌고 '상태를 바꾼 뒤 금액이 바뀜'으로 표시돼요. 고칠까요?`)) return;
    setBusy(reset ? "reset" : "save");
    try {
      const body = reset
        ? { kind: target.kind, period: target.period, supplierName: target.supplierName, reset: true }
        : { kind: target.kind, period: target.period, supplierName: target.supplierName, goodsAmount: goods, shippingFee: shipping, reason: reason.trim() };
      fill(await readData<AdjustView>(await apiFetch("/baljuora/admin/settlements/adjust", jsonInit("PUT", body))));
      toast.success(reset ? "정산서 금액을 되돌렸어요." : "정산서를 고쳤어요. 거래명세서·공급사 센터·정산서 메일에 같은 금액으로 들어가요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "정산서를 고치지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const sendMail = async () => {
    if (!view || !statement || busy) return;
    if (!window.confirm(`${view.supplierName}(${view.mailTo.join(", ")})에게 정산서 메일을 보낼까요?\n${spanLabel(statement.from, statement.to)} 판매분 · 지급 합계 ${won(view.current.payout)} · 거래명세서 PDF·엑셀이 함께 가요.`)) return;
    setBusy("mail");
    try {
      const result = await readData<{ sent: boolean; to: string[]; files: string[]; view: AdjustView }>(await apiFetch("/baljuora/admin/settlements/statement/mail", jsonInit("POST", { kind: target.kind, period: target.period, supplierName: target.supplierName })));
      fill(result.view);
      toast.success(`정산서 메일을 보냈어요(${result.to.join(", ")}). 정산서 발송내역에도 남았어요.`);
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "정산서 메일을 보내지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const createFee = async (channel: "clobe" | "hometax") => {
    if (!view || !statement || !view.fee || busy) return;
    const text = channel === "clobe"
      ? `판매 수수료 세금계산서(${won(view.fee.commission)})를 클로브 발행 요청으로 만들까요?\n'클로브 발행 대기'로 기록하고, Claude에게 보낼 요청 문구를 보여 드려요. 클로브 미리보기를 확인한 뒤에만 발행돼요.`
      : `판매 수수료 세금계산서(${won(view.fee.commission)})를 홈택스 일괄발급 엑셀로 만들까요?\n엑셀을 받아 홈택스에 올린 뒤 '발행 완료로 표시'를 눌러 주세요.`;
    if (!window.confirm(text)) return;
    setBusy("fee");
    try {
      const result = await readData<FeeResult>(await apiFetch("/baljuora/admin/settlements/statement/fee", jsonInit("POST", { kind: target.kind, period: target.period, supplierName: target.supplierName, channel })));
      fill(result.view);
      setClobe(result.request);
      if (channel === "hometax") await downloadFee(result.batchId, result.view.statement?.fee?.writeDate ?? statement.to);
      toast.success(channel === "clobe" ? "클로브 발행 요청을 만들었어요. 아래 문구를 Claude에게 보내 주세요." : "판매 수수료 세금계산서 엑셀을 만들었어요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "판매 수수료 세금계산서를 만들지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const downloadFee = async (batchId: string, writeDate: string) => {
    const response = await apiFetch(`/baljuora/admin/tax-invoices/file?batch=${batchId}&kind=commission&part=1`);
    if (!response.ok) {
      toast.error("엑셀을 받지 못했어요. 세금계산서 메뉴에서 다시 받아 주세요.");
      return;
    }
    await saveResponseFile(response, `홈택스_판매수수료_${target.supplierName}_${writeDate.slice(0, 7)}.xlsx`);
  };

  const loadClobe = async (batchId: string) => {
    setBusy("clobe");
    try {
      const result = await readData<{ request: ClobeRequest }>(await apiFetch("/baljuora/admin/tax-invoices/clobe-request", jsonInit("POST", { batchId })));
      setClobe(result.request);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "클로브 요청 문구를 만들지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const markFee = async (recordId: string, status: "issued" | "prepared") => {
    if (status === "prepared" && !window.confirm("발행 완료 표시를 되돌릴까요?\nDB센터 표시만 바뀌고 클로브·홈택스에서 발행한 세금계산서는 취소되지 않아요.")) return;
    setBusy("mark");
    try {
      await readData(await apiFetch("/baljuora/admin/tax-invoices/status", jsonInit("POST", { ids: [recordId], status })));
      toast.success(status === "issued" ? "판매 수수료 세금계산서를 발행 완료로 표시했어요." : "발행 완료 표시를 되돌렸어요.");
      if (status === "issued") setClobe(null);
      await load(null);
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "세금계산서 상태를 바꾸지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const cancelFee = async () => {
    if (!view || !statement?.fee || busy) return;
    if (!window.confirm("이 정산서의 판매 수수료 세금계산서를 취소할까요?\n그 판매 날짜는 다시 월 판매 수수료(수수료 탭)에 들어가요. 클로브·홈택스에 이미 발행했다면 그쪽에서도 취소해 주세요.")) return;
    setBusy("fee-cancel");
    try {
      fill(await readData<AdjustView>(await apiFetch("/baljuora/admin/settlements/statement/fee/cancel", jsonInit("POST", { kind: target.kind, period: target.period, supplierName: target.supplierName }))));
      setClobe(null);
      toast.success("판매 수수료 세금계산서를 취소했어요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "판매 수수료 세금계산서를 취소하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const copyClobe = async () => {
    if (!clobe?.text) return;
    try {
      await navigator.clipboard.writeText(clobe.text);
      toast.success("문구를 복사했어요. 클로브가 연결된 Claude 대화에 붙여 넣어 주세요.");
    } catch {
      toast.error("복사가 막혔어요. 문구 칸을 길게 눌러 직접 복사해 주세요.");
    }
  };

  // 단계: ① 판매 기간·금액 맞추기 → ② 정산서 발급 → ③ 메일 → ④ 판매 수수료 세금계산서(판매수수료 공급사만)
  const issued = Boolean(statement) && !dirty;
  const steps: Array<{ key: string; label: string; detail: string; state: StepState }> = view ? [
    { key: "range", label: "판매 기간·금액", detail: spanLabel(view.range.from, view.range.to), state: issued ? "done" : "now" },
    {
      key: "issue",
      label: "정산서 발급",
      detail: statement ? (statement.changedAfterIssue ? "발급 뒤 금액 바뀜" : dirty ? "바꾼 내용 발급 전" : `${statement.version > 1 ? `${statement.version}번째 ` : ""}발급 ${shortDay(statement.issuedAt.slice(0, 10))}`) : "발급 전",
      state: statement ? (statement.changedAfterIssue || dirty ? "warn" : "done") : "todo"
    },
    {
      key: "mail",
      label: "메일 보내기",
      detail: statement?.mail ? (statement.mail.stale ? "다시 보내야 해요" : `보냄 ${shortDay(statement.mail.sentAt.slice(0, 10))}`) : "보내기 전",
      state: statement?.mail ? (statement.mail.stale ? "warn" : "done") : issued ? "now" : "todo"
    },
    ...(view.type === "commission" ? [{
      key: "fee",
      label: "세금계산서",
      detail: statement?.fee ? feeStatusText(statement.fee).text : "만들기 전",
      state: (statement?.fee ? (statement.fee.record?.status === "issued" ? "done" : "warn") : issued && statement?.mail ? "now" : "todo") as StepState
    }] : [])
  ] : [];

  const primary = !view ? null : !pending
    ? <button type="button" className="primary-action" onClick={() => void saveAmounts(false)} disabled={!amountChanged || !reasonOk || busy !== ""}><PencilLine size={15} aria-hidden="true" /> 정산서 금액 고치기</button>
    : statement && !dirty
      ? <button type="button" className="primary-action is-done" disabled><CheckCircle2 size={15} aria-hidden="true" /> 발급한 정산서</button>
      : <button type="button" className="primary-action" onClick={() => void issue()} disabled={issueDisabled}>{busy === "issue" ? <Loader2 size={15} className="ssl-spin" aria-hidden="true" /> : <FileCheck2 size={15} aria-hidden="true" />} {statement ? "다시 발급" : "정산서 발급"}</button>;

  return (
    <AdminSheetModal
      kicker={statement ? `${spanLabel(statement.from, statement.to)} 판매분 · 발급한 정산서` : `${target.periodLabel} · 정산서`}
      title={`${target.supplierName} 정산서`}
      description="판매 날짜를 정하면 발주오라 매입처관리대장 · DB센터 계산 · 지급 정산서를 그 날짜로 다시 맞춰 보여 줘요. 맞으면 정산서를 발급하고, 공급사에게 메일을 보내고, 판매 수수료 세금계산서까지 이 창에서 해요."
      onClose={onClose}
      wide
      className="ssl-modal"
      footer={(
        <div className="ssl-foot">
          {statement && pending && !statement.fee && <button type="button" className="outline-button ssl-reset" onClick={() => void cancelIssue()} disabled={busy !== ""}><Undo2 size={15} aria-hidden="true" /> 발급 취소</button>}
          <span className="ssl-foot-gap" />
          <button type="button" className="outline-button" onClick={onClose} disabled={busy !== ""}>닫기</button>
          {primary}
        </div>
      )}
    >
      {error ? (
        <div className="ssl-error" role="alert"><AlertTriangle size={16} aria-hidden="true" /><span>{error}</span><button type="button" className="outline-button" onClick={() => void load(null)}><RefreshCcw size={14} aria-hidden="true" /> 다시 불러오기</button></div>
      ) : !view ? (
        <div className="admin-loading inline"><div className="spinner" /><span>정산서를 불러오는 중…</span></div>
      ) : (
        <div className={`ssl-body${loading ? " is-loading" : ""}`} aria-busy={loading}>
          <ol className="ssl-steps" aria-label="정산서 순서">
            {steps.map((step, index) => (
              <li key={step.key} className={`is-${step.state}`}>
                <span className="ssl-step-no" aria-hidden="true">{step.state === "done" ? <Check size={13} /> : index + 1}</span>
                <span className="ssl-step-text"><b>{step.label}</b><small>{step.detail}</small></span>
              </li>
            ))}
          </ol>

          {/* ① 판매 기간 */}
          <section className={`ssl-range${previewing || draftPending ? " is-preview" : ""}`} aria-label="판매 기간">
            <div className="ssl-range-head">
              <span className="ssl-range-label"><CalendarRange size={15} aria-hidden="true" /> 판매 기간</span>
              <strong className="ssl-range-title">{spanLabel(view.range.from, view.range.to)}</strong>
              <span className="ssl-range-days">{view.range.days.toLocaleString("ko-KR")}일</span>
              {(previewing || draftPending) && <span className="ssl-badge is-preview">{draftPending || loading ? "다시 세는 중…" : "미리보기 · 저장 전"}</span>}
              {statement && !previewing && !draftPending && <span className="ssl-badge is-issued">발급한 기간</span>}
              <span className={`sa-status is-${view.status}`}>{PAYOUT_STATUS_LABELS[view.status]}</span>
            </div>
            {pending && !locked ? (
              <>
                <div className="ssl-range-inputs">
                  <label className="ssl-date">
                    <span>시작일</span>
                    <input type="date" value={draft?.from ?? view.range.from} min={SETTLEMENT_START_DATE} max={view.range.today} onChange={(event) => setRange(event.target.value, draft?.to ?? view.range.to)} aria-label="판매 기간 시작일" />
                  </label>
                  <span className="ssl-date-sep" aria-hidden="true">~</span>
                  <label className="ssl-date">
                    <span>끝날</span>
                    <input type="date" value={draft?.to ?? view.range.to} min={SETTLEMENT_START_DATE} max={view.range.today} onChange={(event) => setRange(draft?.from ?? view.range.from, event.target.value)} aria-label="판매 기간 끝날" />
                  </label>
                  <button type="button" className={`outline-button ssl-cal-toggle${calendarOpen ? " is-open" : ""}`} onClick={() => setCalendarOpen((open) => !open)} aria-expanded={calendarOpen}><CalendarDays size={15} aria-hidden="true" /> 달력</button>
                </div>
                {calendarOpen && (
                  <div className="ssl-calendar">
                    <SettlementRangeCalendar from={draft?.from ?? view.range.from} to={draft?.to ?? view.range.to} min={SETTLEMENT_START_DATE} max={view.range.today} onChange={(range) => { setRange(range.from, range.to); setCalendarOpen(false); }} />
                  </div>
                )}
                <div className="ssl-range-quick" role="group" aria-label="판매 기간 빠르게 고르기">
                  <button type="button" className="outline-button" onClick={() => setRange(view.range.regularStart, view.range.regularEnd > view.range.today ? view.range.today : view.range.regularEnd)}>정해진 기간 {spanLabel(view.range.regularStart, view.range.regularEnd)}</button>
                  {view.range.suggestedFrom && view.range.suggestedFrom <= view.range.today && (
                    <button type="button" className="outline-button" onClick={() => setRange(view.range.suggestedFrom!, view.range.to < view.range.suggestedFrom! ? view.range.suggestedFrom! : view.range.to)}>앞 정산서 다음 날({dayLabel(view.range.suggestedFrom)})부터</button>
                  )}
                  {statement && (previewing || draftPending) && <button type="button" className="outline-button" onClick={() => setRange(statement.from, statement.to)}>발급한 기간으로</button>}
                </div>
              </>
            ) : (
              <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> {!pending ? `이미 ${PAYOUT_STATUS_LABELS[view.status]}인 정산이라 판매 기간은 바꿀 수 없어요(금액만 고칠 수 있어요).` : "판매 수수료 세금계산서를 만들어 판매 기간을 바꿀 수 없어요. 바꾸려면 아래에서 세금계산서를 먼저 취소해 주세요."}</p>
            )}
            <dl className="ssl-range-meta">
              <div><dt>정해진 기간</dt><dd>{spanLabel(view.range.regularStart, view.range.regularEnd)} · {formatPayoutLabel({ payoutStart: view.range.regularPayoutFrom, payoutEnd: view.range.regularPayoutTo })} 지급</dd></div>
              {view.range.previous && <div><dt>앞 정산</dt><dd>{spanLabel(view.range.previous.start, view.range.previous.end)}{view.range.previous.statement ? " · 정산서 발급" : ""}</dd></div>}
              {view.range.next && <div><dt>다음 정산</dt><dd>{spanLabel(view.range.next.start, view.range.next.end)}{view.range.next.statement ? " · 정산서 발급" : ""}</dd></div>}
            </dl>
            {view.range.error && <p className="ssl-note is-error" role="alert"><AlertTriangle size={14} aria-hidden="true" /> {view.range.error}</p>}
            {view.range.extraDays.length > 0 && <p className="ssl-note"><Info size={14} aria-hidden="true" /> 앞 정산서가 빠뜨린 {runsText(view.range.extraDays)} 판매분도 이 정산서에 함께 들어가요.</p>}
            {view.effects.given.length > 0 && <p className="ssl-note is-move"><ArrowRight size={14} aria-hidden="true" /> 빠지는 날: {movedText(view.effects.given, "→")}에 들어가요(같은 날이 두 번 들어가지 않아요).</p>}
            {view.effects.taken.length > 0 && <p className="ssl-note is-move"><ArrowLeft size={14} aria-hidden="true" /> 가져오는 날: {movedText(view.effects.taken, "←")}에서 빠져요.</p>}
            {view.effects.warnings.map((warning) => <p key={warning} className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> {warning}</p>)}
            {pending && (
              <div className="ssl-payout">
                <label className="ssl-date">
                  <span>지급일</span>
                  <input type="date" value={payoutValue} min={view.range.from} onChange={(event) => setPayoutEdit(event.target.value || null)} aria-label="정산서 지급일" disabled={locked} />
                </label>
                <small>{payoutEdit ? "직접 고친 지급일" : view.payoutFrom === view.range.regularPayoutFrom ? "정해진 지급일" : "판매 기간이 끝난 뒤 기본 지급일"} · {formatPayoutLabel({ payoutStart: payoutEdit ?? view.payoutFrom, payoutEnd: payoutEdit ?? view.payoutTo })}</small>
                {payoutEdit && <button type="button" className="ssl-link" onClick={() => setPayoutEdit(null)}>기본으로</button>}
              </div>
            )}
          </section>

          {view.adjust?.baseChanged && <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> 고친 뒤 판매 금액이 바뀌었어요(고칠 때 {won(view.adjust.base.payout)}). 바꾼 금액({signed(view.adjust.goodsDelta + view.adjust.shippingDelta)})은 그대로 더해져요 — 금액을 다시 확인해 주세요.</p>}

          {/* 세 금액: 발주오라 매입처관리대장 · DB센터 계산 · 지급 정산서 */}
          <div className="ssl-compare">
            <article className={`ssl-card is-baljuora${baljuoraPurchase === null ? " is-empty" : ""}`}>
              <span>발주오라 매입처관리대장</span>
              {baljuoraPurchase !== null ? (
                <>
                  <strong>{won(baljuoraPurchase)}</strong>
                  <small>발주 − 취소·반품 + 전표(지급 제외){view.baljuora.coverage === "partial" ? " · 이 기간 중 일부만 읽음" : ""}</small>
                  {view.baljuora.readAt && <small>읽은 때 {formatDateTime(view.baljuora.readAt)}</small>}
                </>
              ) : (
                <>
                  <strong className="ssl-none">아직 없음</strong>
                  <small>{!view.baljuora.ready ? "운영 배포 뒤 주문 동기화 때부터 읽어요." : view.baljuora.coverage === "undated" ? "읽은 줄에 날짜가 없어 기간을 나누지 못했어요." : "운영 홈 '주문 동기화'를 하면 이 매입처의 매입처관리대장을 함께 읽어요."}</small>
                </>
              )}
            </article>
            <article className={`ssl-card${baljuoraPurchase !== null && view.doogo.goods + view.doogo.shipping !== baljuoraPurchase ? " is-diff" : ""}`}>
              <span>DB센터 계산(판매 줄)</span>
              <strong>{won(view.doogo.goods + view.doogo.shipping)}</strong>
              <small>물품 대금 {won(view.doogo.goods)} · 배송비 {won(view.doogo.shipping)}</small>
              {baljuoraPurchase !== null && view.doogo.goods + view.doogo.shipping !== baljuoraPurchase && <small className="ssl-diff-text">매입처관리대장과 {signed(view.doogo.goods + view.doogo.shipping - baljuoraPurchase)} · 다른 날 {differentDays}일</small>}
            </article>
            <article className="ssl-card is-current">
              <span>지급 정산서</span>
              <strong>{won(view.current.payout)}</strong>
              <small>물품 대금 {won(view.current.goods)} · 배송비 {won(view.current.shipping)}</small>
              {(view.autoAdjust !== 0 || view.manualGoods + view.manualShipping !== 0) && (
                <small className="ssl-card-parts">
                  {view.autoAdjust !== 0 && <span className="ssl-chip is-auto">발주오라 맞춤 {signed(view.autoAdjust)}</span>}
                  {view.manualGoods + view.manualShipping !== 0 && <span className="ssl-chip is-manual">수정 {signed(view.manualGoods + view.manualShipping)}</span>}
                </small>
              )}
              {baljuoraPurchase !== null && (view.current.payout === baljuoraPurchase
                ? <small className="ssl-same"><CheckCircle2 size={12} aria-hidden="true" /> 매입처관리대장과 같아요</small>
                : <small className="ssl-diff-text">매입처관리대장과 {signed(view.current.payout - baljuoraPurchase)}</small>)}
              {view.type === "commission" && <small>판매 수수료({view.commissionRate}%) {won(view.current.commission)} · 따로 청구</small>}
            </article>
          </div>
          {view.match.mode === "doogo" && <p className="ssl-note"><CheckCircle2 size={14} aria-hidden="true" /> 정산서 금액 기준이 'DB센터 계산 그대로'라 발주오라 맞춤은 더하지 않아요(정산 표 위에서 바꿀 수 있어요).</p>}

          {/* 날짜별 비교 */}
          <section className="ssl-daily" aria-label="날짜별 비교">
            <div className="ssl-section-head">
              <strong>날짜별 비교</strong>
              <small>{view.daily.length === 0 ? "이 기간에 판매가 없어요" : differentDays > 0 ? `매입처관리대장과 DB센터 계산이 다른 날 ${differentDays}일 — 지급 정산서는 매입처관리대장 금액으로 맞춰요` : dailyTotals.unknown > 0 ? `매입처관리대장을 읽지 않은 날 ${dailyTotals.unknown}일` : "날마다 같아요"}</small>
            </div>
            {view.daily.length > 0 && (
              <div className="ssl-daily-wrap">
                <table className="ssl-daily-table">
                  <thead>
                    <tr>
                      <th scope="col">날짜</th>
                      <th scope="col"><span className="ssl-long">발주오라 매입처관리대장</span><span className="ssl-short">매입처관리대장</span></th>
                      <th scope="col"><span className="ssl-long">DB센터 계산</span><span className="ssl-short">DB센터</span></th>
                      <th scope="col"><span className="ssl-long">지급 정산서</span><span className="ssl-short">정산서</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.daily.map((row) => {
                      const different = row.baljuora !== null && row.baljuora !== row.doogo;
                      return (
                        <tr key={row.date} className={`${different ? "is-diff" : ""}${row.extra ? " is-extra" : ""}`}>
                          <th scope="row">{dayLabel(row.date)}{row.extra && <em className="ssl-extra">넘어온 날</em>}</th>
                          <td>{row.baljuora === null ? <span className="ssl-unknown">읽지 않음</span> : won(row.baljuora)}</td>
                          <td>{won(row.doogo)}{different && <small className="ssl-cell-diff">{signed(row.doogo - (row.baljuora ?? 0))}</small>}</td>
                          <td><b>{won(row.statement)}</b>{row.auto !== 0 && <small className="ssl-cell-auto">맞춤 {signed(row.auto)}</small>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    {view.manualGoods + view.manualShipping !== 0 && (
                      <tr className="is-manual"><th scope="row">직접 고친 금액</th><td>-</td><td>-</td><td>{signed(view.manualGoods + view.manualShipping)}</td></tr>
                    )}
                    <tr>
                      <th scope="row">합계</th>
                      <td>{dailyTotals.baljuora === null ? "-" : won(dailyTotals.baljuora)}</td>
                      <td>{won(dailyTotals.doogo)}</td>
                      <td><b>{won(dailyTotals.statement + view.manualGoods + view.manualShipping)}</b></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          {/* 금액 직접 고치기 */}
          <details className="ssl-edit" open={editOpen || Boolean(view.adjust) || !pending} onToggle={(event) => setEditOpen((event.currentTarget as HTMLDetailsElement).open)}>
            <summary>금액 직접 고치기 <small>물품 대금·배송비{view.adjust ? ` · 고친 금액 ${signed(view.adjust.goodsDelta + view.adjust.shippingDelta)}` : ""}</small></summary>
            <form className="ssl-form" onSubmit={(event) => { event.preventDefault(); if (pending) void issue(); else void saveAmounts(false); }}>
              <div className="ssl-fields">
                <label className="ssl-field">
                  <span>물품 대금</span>
                  <div className="ssl-input"><input value={goodsText} onChange={(event) => setGoodsText(formatSignedWon(parseSignedWon(event.target.value)))} inputMode="numeric" autoComplete="off" aria-label="고친 뒤 물품 대금" /><em>원</em></div>
                </label>
                <label className="ssl-field">
                  <span><Truck size={13} aria-hidden="true" /> 배송비</span>
                  <div className="ssl-input"><input value={shippingText} onChange={(event) => setShippingText(formatSignedWon(parseSignedWon(event.target.value)))} inputMode="numeric" autoComplete="off" aria-label="고친 뒤 배송비" /><em>원</em></div>
                </label>
                <div className="ssl-total" aria-live="polite">
                  <span>고친 뒤 지급 합계</span>
                  <strong>{total === null ? "-" : won(total)}</strong>
                  {total !== null && delta !== 0 && <small>수정 전보다 {signed(delta)}</small>}
                </div>
              </div>
              <div className="ssl-quick" role="group" aria-label="빠르게 채우기">
                {baljuoraPurchase !== null && (
                  <button type="button" className="outline-button" onClick={() => { const nextShipping = shipping ?? view.current.shipping; setGoodsText(formatSignedWon(baljuoraPurchase - nextShipping)); if (!reason.trim()) setReason(`발주오라 매입처관리대장 금액(${won(baljuoraPurchase)})으로`); }}>
                    합계를 매입처관리대장 {won(baljuoraPurchase)}으로
                  </button>
                )}
                <button type="button" className="outline-button" onClick={() => { setGoodsText(formatSignedWon(view.doogo.goods)); setShippingText(formatSignedWon(view.doogo.shipping)); }}>DB센터 계산으로</button>
                <button type="button" className="outline-button" onClick={() => { setGoodsText(formatSignedWon(view.current.goods)); setShippingText(formatSignedWon(view.current.shipping)); setReason(view.adjust?.reason ?? ""); }}>처음 값</button>
                {view.adjust && <button type="button" className="outline-button ssl-reset" onClick={() => void saveAmounts(true)} disabled={busy !== "" || previewing}><Undo2 size={14} aria-hidden="true" /> 고친 금액 지우기</button>}
              </div>
              <label className="ssl-field ssl-reason">
                <span>고친 이유 {needsReason ? <b>(필수)</b> : null}</span>
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} rows={2} placeholder="예: 발주오라 매입처관리대장 11월 2주 금액 · 12/3 반품 회수비 공급사 부담" />
              </label>
              {pending && amountChanged && <p className="ssl-note">고친 금액은 '{statement ? "다시 발급" : "정산서 발급"}'을 누르면 정산서와 함께 저장돼요.</p>}
              {view.type === "commission" && amountChanged && goods !== null && <p className="ssl-note">판매수수료 공급사라 판매 수수료도 고친 물품 대금 기준({view.commissionRate}% · {won(Math.round(goods * view.commissionRate / 100))})으로 바뀌어요.</p>}
            </form>
            {view.adjust && (
              <div className="ssl-history">
                <strong>고친 기록</strong>
                <p>마지막 {formatDateTime(view.adjust.updatedAt)}{view.adjust.updatedBy ? ` · ${view.adjust.updatedBy}` : ""} · 물품 대금 {signed(view.adjust.goodsDelta)} · 배송비 {signed(view.adjust.shippingDelta)} — {view.adjust.reason}</p>
                {history.length > 1 && (
                  <ul>
                    {history.slice(1).map((item, index) => <li key={`${item.at}-${index}`}>{formatDateTime(item.at)}{item.by ? ` · ${item.by}` : ""} · {signed(item.goodsDelta + item.shippingDelta)}{item.reason ? ` — ${item.reason}` : ""}</li>)}
                  </ul>
                )}
              </div>
            )}
          </details>

          {view.issueBlocked && pending && <p className="ssl-note is-error" role="alert"><AlertTriangle size={14} aria-hidden="true" /> {view.issueBlocked}</p>}

          {/* ② 발급한 정산서 */}
          {statement && (
            <section className={`ssl-issued${statement.changedAfterIssue ? " is-warn" : ""}`} aria-label="발급한 정산서">
              <div className="ssl-section-head">
                <strong><FileCheck2 size={15} aria-hidden="true" /> 발급한 정산서{statement.version > 1 ? ` · ${statement.version}번째` : ""}</strong>
                <small>{formatDateTime(statement.issuedAt)}{statement.issuedBy ? ` · ${statement.issuedBy}` : ""}</small>
              </div>
              <p className="ssl-issued-line">{spanLabel(statement.from, statement.to)} 판매분 · {formatPayoutLabel({ payoutStart: statement.payoutFrom, payoutEnd: statement.payoutTo })} 지급 · 발급 때 지급 합계 <b>{won(statement.snapshot.payout)}</b></p>
              {statement.changedAfterIssue && <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> 발급한 뒤 판매 줄이 바뀌어 지금 금액이 달라요(발급 때 {won(statement.snapshot.payout)} → 지금 {won(view.current.payout)}). 확인하고 '다시 발급'을 눌러 주세요.</p>}
              {statement.history.length > 0 && (
                <ul className="ssl-timeline">
                  {statement.history.slice(0, 6).map((item, index) => (
                    <li key={`${item.at}-${index}`}><span>{formatDateTime(item.at)}</span><b>{HISTORY_TEXT[item.action] ?? item.action}</b><em>{item.action === "issue" || item.action === "reissue" ? `${spanLabel(item.from, item.to)} · ${won(item.payout)}` : item.note ?? ""}</em></li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* ③ 메일 */}
          <section className={`ssl-mail${!statement ? " is-off" : ""}`} aria-label="공급사에게 메일">
            <div className="ssl-section-head">
              <strong><Mail size={15} aria-hidden="true" /> 공급사에게 정산서 메일</strong>
              <small>{view.mailTo.length > 0 ? `받는 곳 ${view.mailTo.join(", ")}` : "공급사 이메일이 없어요"}</small>
            </div>
            {statement?.mail && (
              <p className={`ssl-note${statement.mail.stale ? " is-warn" : ""}`}>
                {statement.mail.stale ? <AlertTriangle size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
                {formatDateTime(statement.mail.sentAt)}에 {statement.mail.to.join(", ")}로 보냈어요({won(statement.mail.payout)}).{statement.mail.stale ? " 그 뒤 정산서가 바뀌었어요 — 다시 보내 주세요." : ""}
              </p>
            )}
            {view.mailTo.length === 0 && (
              <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> 공급사 관리에서 이메일을 넣어 주세요. <Link to={view.supplierId ? `/admin/suppliers?supplier=${encodeURIComponent(view.supplierId)}` : "/admin/suppliers"} onClick={onClose}>공급사 관리 ›</Link></p>
            )}
            <div className="ssl-actions">
              <button type="button" className="primary-action is-soft" onClick={() => void sendMail()} disabled={!statement || dirty || view.mailTo.length === 0 || busy !== ""}>
                {busy === "mail" ? <Loader2 size={15} className="ssl-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />} {statement?.mail ? "정산서 메일 다시 보내기" : "정산서 메일 보내기"}
              </button>
              <small>{!statement ? "정산서를 발급하면 보낼 수 있어요." : dirty ? "바꾼 내용을 먼저 발급해 주세요." : "거래명세서 PDF·엑셀을 함께 보내고 정산서 발송내역에 남겨요."}</small>
            </div>
          </section>

          {/* ④ 판매 수수료 세금계산서(판매수수료 공급사) */}
          {view.type === "commission" && (
            <section className={`ssl-fee${!statement ? " is-off" : ""}`} aria-label="판매 수수료 세금계산서">
              <div className="ssl-section-head">
                <strong><Receipt size={15} aria-hidden="true" /> 판매 수수료 세금계산서</strong>
                <small>두고푸드 → 공급사 · 이 정산서 판매분</small>
              </div>
              {statement?.fee ? (
                <>
                  <p className="ssl-fee-line">
                    <span className={`ssl-chip ${feeStatusText(statement.fee).tone}`}>{feeStatusText(statement.fee).text}</span>
                    판매 수수료 <b>{won(statement.fee.commission)}</b> · 공급가액 {won(statement.fee.supply)} · 세액 {won(statement.fee.tax)} · 작성일 {shortDay(statement.fee.writeDate)} · {statement.fee.channel === "clobe" ? "클로브" : "홈택스 엑셀"}
                  </p>
                  {statement.fee.excludedDays.length > 0 && <p className="ssl-note">이미 월 판매 수수료로 청구한 날({runsText(statement.fee.excludedDays)})은 빼고 만들었어요.</p>}
                  <div className="ssl-actions is-wrap">
                    {statement.fee.record?.status === "prepared" && statement.fee.channel === "clobe" && <button type="button" className="outline-button" onClick={() => void loadClobe(statement.fee!.batchId)} disabled={busy !== ""}><Bot size={15} aria-hidden="true" /> 클로브 요청 문구 보기</button>}
                    {statement.fee.record?.status === "prepared" && statement.fee.channel === "hometax" && <button type="button" className="outline-button" onClick={() => void downloadFee(statement.fee!.batchId, statement.fee!.writeDate)} disabled={busy !== ""}><Download size={15} aria-hidden="true" /> 홈택스 엑셀 받기</button>}
                    {statement.fee.record?.status === "prepared" && <button type="button" className="primary-action is-soft" onClick={() => void markFee(statement.fee!.recordId, "issued")} disabled={busy !== ""}><CheckCircle2 size={15} aria-hidden="true" /> 발행 완료로 표시</button>}
                    {statement.fee.record?.status === "issued" && <button type="button" className="outline-button" onClick={() => void markFee(statement.fee!.recordId, "prepared")} disabled={busy !== ""}><Undo2 size={15} aria-hidden="true" /> 발행 완료 되돌리기</button>}
                    {statement.fee.record?.status !== "issued" && <button type="button" className="outline-button ssl-reset" onClick={() => void cancelFee()} disabled={busy !== ""}><X size={15} aria-hidden="true" /> 세금계산서 취소</button>}
                  </div>
                </>
              ) : view.fee ? (
                <>
                  <p className="ssl-fee-line">
                    판매 수수료 <b>{won(view.fee.commission)}</b> · 물품 대금 {won(view.fee.goodsAmount)} × {view.fee.rate}% · 판매 날짜 {view.fee.days.length.toLocaleString("ko-KR")}일
                  </p>
                  {view.fee.excludedDays.length > 0 && <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> {view.fee.billedMonths.length > 0 ? `${view.fee.billedMonths.map((month) => `${Number(month.slice(5))}월`).join("·")}은 이미 월 판매 수수료로 청구해 ` : "다른 정산서로 청구한 "}{runsText(view.fee.excludedDays)} 판매분은 빼요.</p>}
                  <div className="ssl-actions is-wrap">
                    <button type="button" className="primary-action is-soft" onClick={() => void createFee("clobe")} disabled={!statement || dirty || busy !== "" || view.fee.commission <= 0}><Bot size={15} aria-hidden="true" /> 클로브로 발행 요청</button>
                    <button type="button" className="outline-button" onClick={() => void createFee("hometax")} disabled={!statement || dirty || busy !== "" || view.fee.commission <= 0}><FileSpreadsheet size={15} aria-hidden="true" /> 홈택스 엑셀로</button>
                    <small>{!statement ? "정산서를 발급하면 만들 수 있어요." : dirty ? "바꾼 내용을 먼저 발급해 주세요." : view.fee.commission <= 0 ? "청구할 판매 수수료가 없어요." : "만든 판매 날짜는 월 판매 수수료(수수료 탭)에서 빠져요."}</small>
                  </div>
                </>
              ) : null}
              {clobe && (
                <div className="ssl-clobe">
                  {clobe.text ? (
                    <>
                      <p><Bot size={14} aria-hidden="true" /> 클로브가 연결된 Claude 대화에 이 문구를 보내면, 클로브 미리보기를 먼저 보여 주고 확인한 뒤에만 발행해요{clobe.expiresAt ? ` (${formatDateTime(clobe.expiresAt)}까지)` : ""}.</p>
                      <textarea readOnly value={clobe.text} rows={4} onFocus={(event) => event.currentTarget.select()} aria-label="클로브 발행 요청 문구" />
                      <div className="ssl-actions is-wrap">
                        <button type="button" className="primary-action is-soft" onClick={() => void copyClobe()}><ClipboardCopy size={15} aria-hidden="true" /> 문구 복사</button>
                        <a className="outline-button" href={claudeNewChatUrl(clobe.text)} target="_blank" rel="noopener noreferrer" onClick={() => void navigator.clipboard?.writeText(clobe.text ?? "").catch(() => undefined)}><ExternalLink size={14} aria-hidden="true" /> Claude 새 대화로 열기</a>
                      </div>
                    </>
                  ) : (
                    <p className="ssl-note is-warn"><AlertTriangle size={14} aria-hidden="true" /> {clobe.reason ?? "클로브 요청 문구를 만들지 못했어요."}</p>
                  )}
                </div>
              )}
            </section>
          )}

          <details className="ssl-ledger">
            <summary>발주오라 매입처관리대장 줄 {view.baljuora.lines.length.toLocaleString("ko-KR")}개{view.baljuora.undated > 0 ? ` · 날짜 모름 ${view.baljuora.undated}줄` : ""}</summary>
            {view.baljuora.lines.length === 0 ? (
              <p className="ssl-note">이 기간에 읽은 줄이 없어요.</p>
            ) : (
              <>
                <p className="ssl-sums">
                  발주 {won(view.baljuora.sums.purchase)}{view.baljuora.sums.cancel ? ` · 취소 ${won(view.baljuora.sums.cancel)}` : ""}{view.baljuora.sums.return ? ` · 반품·교환 ${won(view.baljuora.sums.return)}` : ""}{view.baljuora.sums.voucher ? ` · 전표 ${won(view.baljuora.sums.voucher)}` : ""}{view.baljuora.sums.payment ? ` · 지급 ${won(view.baljuora.sums.payment)}` : ""}
                </p>
                <div className="ssl-ledger-wrap">
                  <table className="ssl-ledger-table">
                    <thead><tr><th>날짜</th><th>구분</th><th>매입</th><th>지급</th><th>잔액</th></tr></thead>
                    <tbody>
                      {view.baljuora.lines.map((line, index) => (
                        <tr key={`${line.code ?? ""}-${index}`} className={`is-${line.kind}`}>
                          <td>{line.date ? shortDay(line.date) : "날짜 모름"}</td>
                          <td>{line.type || KIND_TEXT[line.kind]}</td>
                          <td>{line.purchase ? won(line.purchase) : "-"}</td>
                          <td>{line.payment ? won(line.payment) : "-"}</td>
                          <td>{line.balance === null ? "-" : won(line.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </details>
        </div>
      )}
    </AdminSheetModal>
  );
}

/** 정산 표 줄: 발급한 정산서 · 메일 · 판매 수수료 세금계산서 · 앞 정산서가 빠뜨려 넘어온 날 */
export type StatementRowSummary = {
  from: string;
  to: string;
  payoutFrom: string;
  payoutTo: string;
  issuedAt: string;
  issuedBy: string | null;
  version: number;
  issuedPayout: number;
  changedAfterIssue: boolean;
  mail: { sentAt: string; to: string[]; stale: boolean } | null;
  fee: { recordId: string; channel: "clobe" | "hometax"; commission: number; at: string } | null;
};

export function StatementRowChips({ statement, extraDays, commission }: { statement: StatementRowSummary | null | undefined; extraDays: string[] | undefined; commission: boolean }) {
  if (!statement && !(extraDays && extraDays.length > 0)) return null;
  return (
    <span className="ssl-row-chips">
      {statement && <span className={`ssl-chip ${statement.changedAfterIssue ? "is-manual" : "is-same"}`} title={`발급 ${formatDateTime(statement.issuedAt)}${statement.issuedBy ? ` · ${statement.issuedBy}` : ""}`}><FileCheck2 size={11} aria-hidden="true" /> 정산서 {spanLabel(statement.from, statement.to)}{statement.changedAfterIssue ? " · 발급 뒤 금액 바뀜" : ""}</span>}
      {statement && <span className={`ssl-chip ${statement.mail ? (statement.mail.stale ? "is-manual" : "is-same") : "is-muted"}`}><Mail size={11} aria-hidden="true" /> {statement.mail ? (statement.mail.stale ? "메일 다시 보내야 함" : `메일 ${shortDay(statement.mail.sentAt.slice(0, 10))}`) : "메일 전"}</span>}
      {statement && commission && <span className={`ssl-chip ${statement.fee ? "is-auto" : "is-muted"}`}><Receipt size={11} aria-hidden="true" /> {statement.fee ? `세금계산서 ${won(statement.fee.commission)}` : "세금계산서 전"}</span>}
      {extraDays && extraDays.length > 0 && <span className="ssl-chip is-auto" title="앞 정산서가 빠뜨려 이 정산에 함께 넣은 판매 날짜">+ {runsText(extraDays)} 넘어온 날</span>}
    </span>
  );
}
