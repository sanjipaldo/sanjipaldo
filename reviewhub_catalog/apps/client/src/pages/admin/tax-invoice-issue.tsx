// 세금계산서 메뉴 발행 칸(2026-12-05 관리자 요청 "버튼을 누르면 자동으로 발행이 되고 기록 같은 것들이 보이고"):
// 매출처 = 셀러에게 보내는 세금계산서(과세)·계산서(면세), 매입처 = 공급사에게 보내는 판매 수수료 세금계산서.
//  · 거래처 묶음: 왼쪽 거래처(누르면 팝업) · 오른쪽 세금계산서 줄(과세·면세를 다 샀으면 2줄) — 줄마다 체크·상태·'발행'
//  · 위 '전체 선택' · 거르기(전체·발행 전·발행 대기·발행 완료) · 검색 · 고르면 아래 선택 막대(고른 것 발행 · 발행 완료로 표시 · 되돌리기)
//  · 2026-12-06: 발행 완료한 줄 '되돌리기'(DB센터 표시만 — 실제 세금계산서는 그대로)
//
// 2026-12-10 관리자 요청 "클로브 기능은 전부 삭제 — 바로빌 하나만 쓸 거야"(+ 같은 날 기간 발행 · 매입처 바로빌):
//  · 발행은 바로빌 하나: 누르면 확인 창(받는 곳·금액·기간·시험/운영 안내) → 바로빌로 바로 발행 → '바로빌 발행 내역'에서 국세청 전송 상태·승인번호·전송 전 발행 취소
//  · 이번 달(진행 중)도 보여요 — 동기화할 때마다 오늘까지의 판매로 다시 계산. 바로 받아야 하는 거래처는 줄의 '지금까지 발행'(기간 발행)
//  · 기간 발행: 12월 1일~11일을 내면 그 거래처는 다음에 12일부터 이어서(줄 아래 '발행한 기간') — 작성일자 = 기간 끝날
//  · 해외 상품(🛒 해외직구·✈️ 해외 건강식품)은 과세 여부와 상관없이 계산서(면세)로(12월 판매부터)
//  · 홈택스 엑셀은 바로빌이 막힐 때만 쓰는 예비 방법으로 접어 둠
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarRange, CheckCircle2, ChevronRight, Download, FileSpreadsheet, Info, Loader2, Search, Send, Undo2, X, Zap } from "lucide-react";
import { toast } from "sonner";
import {
  formatTaxBusinessNumber,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_METHOD_LABELS,
  taxMonthBounds,
  taxRangeText,
  type TaxInvoiceKind,
  type TaxInvoiceMethod,
  type TaxInvoiceMonthTotals,
  type TaxInvoicePeriodView,
  type TaxInvoiceRecordView,
  type TaxInvoiceSide,
  type TaxInvoiceStatus,
  type TaxInvoiceTarget
} from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import {
  countTaxFilters,
  filterTaxGroups,
  groupTaxItemsByPartner,
  isIssuableTaxItem,
  TAX_ISSUE_FILTER_LABELS,
  TAX_ISSUE_FILTERS,
  taxItemKey,
  type TaxIssueFilter,
  type TaxPartnerGroup
} from "@/lib/tax-invoice-groups";
import { jsonInit, monthLabel, readData, saveResponseFile, won } from "./sales-admin-shared";
import { StatusChip } from "./tax-invoice-chips";
import { TaxInvoiceDetailModal } from "./tax-invoice-detail";
import { BarobillDocsPanel, BarobillIssueModal, BarobillStageChip, useBarobillDocs } from "./tax-invoice-barobill-issue";
import type { BarobillDocView } from "@repo/shared/barobill";

export { StatusChip } from "./tax-invoice-chips";

export type TaxMonthItem = {
  kind: TaxInvoiceKind;
  partnerKey: string;
  partnerName: string;
  businessNumber: string | null;
  ceoName: string | null;
  email: string | null;
  /** 이번에 낼 금액(아직 발행하지 않은 기간) — 다 발행했으면 발행한 금액 합 */
  supply: number;
  tax: number;
  total: number;
  itemSummary: string | null;
  receiptType: "01" | "02";
  paid: boolean | null;
  status: TaxInvoiceStatus | null;
  method: TaxInvoiceMethod | null;
  approvalNumber: string | null;
  changed: boolean;
  settlementIssued: boolean;
  recordId: string | null;
  issuedAt: string | null;
  /** 매출처: 이번에 낼 기간(없으면 다 발행) · 아직 덮지 않은 첫날 · 발행한 기간 · 그 달 전체 금액 · 해외 상품 줄 */
  range?: { from: string; to: string } | null;
  firstOpen?: string | null;
  periods?: TaxInvoicePeriodView[];
  month?: { supply: number; tax: number; total: number };
  overseas?: number;
  /** 정산서 판매 수수료처럼 따로 적어 둔 설명 */
  note?: string | null;
};
export type TaxBatchFile = { kind: TaxInvoiceKind; part: number; parts: number; count: number };
export type TaxMonthView = {
  ready: boolean;
  side: TaxInvoiceSide;
  month: string;
  writeDate: string | null;
  supplierProblems: string[];
  lineCount: number | null;
  items: TaxMonthItem[];
  orphans: TaxInvoiceRecordView[];
  skipped: Array<{ partnerName: string; kind: TaxInvoiceKind; total: number; reasons: string[] }>;
  totals: TaxInvoiceMonthTotals;
  byKind: Partial<Record<TaxInvoiceKind, TaxInvoiceMonthTotals>>;
  pending: number;
  batches: Array<{ id: string; createdAt: string; createdBy: string | null; files: TaxBatchFile[]; count: number; issued: number }>;
  /** 매출처: 이번 달(진행 중) · 오늘 · 이번에 낼 수 있는 마지막 날 · 해외 상품 */
  inProgress?: boolean;
  today?: string;
  limitDate?: string;
  overseasLines?: number;
  overseasCategories?: string[];
};
type HometaxIssueResult = {
  batch: { id: string; count: number; files: TaxBatchFile[]; totals: TaxInvoiceMonthTotals };
  alreadyIssued: string[];
  notFound?: number;
  skipped: TaxMonthView["skipped"];
};

const KIND_SHORT: Record<TaxInvoiceKind, string> = { taxable: "과세", exempt: "면세", commission: "수수료" };

function writeDateText(value: string | null) {
  return value && /^\d{8}$/.test(value) ? `${value.slice(0, 4)}.${value.slice(4, 6)}.${value.slice(6, 8)}` : "그 달 말일";
}

function timeText(value: string) {
  return new Date(value).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function fileLabel(file: TaxBatchFile) {
  return `${KIND_SHORT[file.kind] === "수수료" ? "판매 수수료" : TAX_INVOICE_KIND_LABELS[file.kind]}${file.parts > 1 ? ` ${file.part}/${file.parts}` : ""} · ${file.count}건`;
}

export async function downloadTaxFile(batchId: string, file: TaxBatchFile, month: string) {
  const response = await apiFetch(`/baljuora/admin/tax-invoices/file?batch=${batchId}&kind=${file.kind}&part=${file.part}`);
  if (!response.ok) return false;
  await saveResponseFile(response, `홈택스_${file.kind}_${month}.xlsx`);
  return true;
}

function kindName(kind: TaxInvoiceKind, side: TaxInvoiceSide) {
  if (side === "purchase") return "판매 수수료 세금계산서";
  return kind === "taxable" ? "세금계산서" : "계산서";
}

/** "12.6~12.10"(하루면 "12.6") — 휴대폰 줄의 기간 칩 */
function shortRangeText(from: string, to: string) {
  const day = (value: string) => `${Number(value.slice(5, 7))}.${Number(value.slice(8, 10))}`;
  return from === to ? day(from) : `${day(from)}~${day(to)}`;
}

/** 그 달 전체(1일~말일) 한 장이 아닌 기간이 있으면(기간 발행) 줄 아래에 발행한 기간을 보여 줌 */
function hasPeriodRecords(item: TaxMonthItem, month: string) {
  const bounds = taxMonthBounds(month);
  return (item.periods ?? []).some((period) => period.from !== bounds.from || period.to !== bounds.to);
}

/**
 * 줄 칩에 보일 바로빌 발행 — 이 줄의 발행일 때만.
 * 기간 발행이면 가장 최근 발행이 앞 기간(예: 12.1~12.5) 것이라, 아직 발행 전인 다음 기간 줄에 '국세청 전송 완료'가 붙어 보이지 않게
 * (앞 기간의 칩은 아래 '발행한 기간' 줄에).
 */
function rowBarobillDoc(doc: BarobillDocView | null, item: TaxMonthItem) {
  if (!doc) return null;
  if (item.recordId && doc.recordId) return doc.recordId === item.recordId ? doc : null;
  if (item.range) return doc.writeDate === item.range.to.replace(/-/g, "") ? doc : null;
  return doc;
}

function PeriodList({ item, month, busy, docsByRecord, onRevert }: {
  item: TaxMonthItem;
  month: string;
  busy: string;
  docsByRecord: Map<string, BarobillDocView> | null;
  onRevert: (item: TaxMonthItem, period: TaxInvoicePeriodView) => void;
}) {
  const periods = item.periods ?? [];
  if (periods.length === 0 || !hasPeriodRecords(item, month)) return null;
  return (
    <ul className="tix-periods" aria-label="발행한 기간">
      {periods.map((period) => {
        const doc = docsByRecord?.get(period.recordId) ?? null;
        return (
        <li key={period.recordId} className={period.changed ? "is-changed" : ""}>
          <CheckCircle2 size={13} aria-hidden="true" />
          <span className="tix-period-range">{taxRangeText(period.from, period.to)}</span>
          <span>{won(period.total)} · {TAX_INVOICE_METHOD_LABELS[period.method]}{period.issuedAt ? ` · ${period.issuedAt.slice(5).replace("-", ".")} 발행` : ""}{period.approvalNumber ? ` · 승인 ${period.approvalNumber}` : ""}</span>
          {doc && <BarobillStageChip doc={doc} compact />}
          {period.changed && <small className="tix-period-warn">발행 뒤 판매가 바뀌었어요(지금 {won(period.currentTotal)}) — 취소·반품이면 바로빌에서 수정세금계산서로 고쳐요.</small>}
          {period.method !== "barobill" && (
            <button type="button" className="tix-period-revert" onClick={() => onRevert(item, period)} disabled={Boolean(busy)} aria-label={`${item.partnerName} ${taxRangeText(period.from, period.to)} 발행 완료 되돌리기`} title="발행 완료 표시를 되돌려요">
              <Undo2 size={12} aria-hidden="true" /> 되돌리기
            </button>
          )}
        </li>
        );
      })}
    </ul>
  );
}

function PartnerGroupRow({ group, side, month, inProgress, selected, busy, barobillDocs, docsByRecord, onToggle, onOpen, onIssue, onRevert, onRevertPeriod }: {
  group: TaxPartnerGroup<TaxMonthItem>;
  side: TaxInvoiceSide;
  month: string;
  inProgress: boolean;
  selected: Set<string>;
  busy: string;
  /** 거래처·종류마다 가장 최근 바로빌 발행 */
  barobillDocs: Map<string, BarobillDocView> | null;
  /** 세금계산서 기록마다 가장 최근 바로빌 발행(발행한 기간 줄) */
  docsByRecord: Map<string, BarobillDocView> | null;
  onToggle: (item: TaxMonthItem, checked: boolean) => void;
  onOpen: (partnerKey: string, kind?: TaxInvoiceKind) => void;
  onIssue: (targets: TaxInvoiceTarget[]) => void;
  onRevert: (items: TaxMonthItem[]) => void;
  onRevertPeriod: (item: TaxMonthItem, period: TaxInvoicePeriodView) => void;
}) {
  const multi = group.items.length > 1;
  const bounds = taxMonthBounds(month);
  return (
    <li className={`tix-group${multi ? " is-multi" : ""}`}>
      <button type="button" className="tix-group-partner" onClick={() => onOpen(group.key)} aria-label={`${group.name} 자세히 보기`}>
        <span className="tix-group-name"><strong>{group.name}</strong><ChevronRight size={16} aria-hidden="true" /></span>
        <small>{formatTaxBusinessNumber(group.businessNumber)}{group.ceoName ? ` · ${group.ceoName}` : ""}</small>
        {multi && <span className="tix-group-sum">{group.items.map((item) => KIND_SHORT[item.kind]).join(" + ")} {group.items.length}장 · <b>{won(group.total)}</b></span>}
      </button>
      <ul className="tix-group-rows">
        {group.items.map((item) => {
          const key = taxItemKey(item);
          const issuable = isIssuableTaxItem(item);
          const rowBusy = busy === `issue-${key}` || busy === `revert-${key}`;
          const barobillDoc = rowBarobillDoc(barobillDocs?.get(key) ?? null, item);
          const partial = Boolean(item.range && (item.range.from !== bounds.from || item.range.to !== bounds.to));
          return (
            <li key={key} className={`tix-row${item.status ? ` is-${item.status}` : ""}${selected.has(key) ? " is-checked" : ""}`}>
              <label className="tix-row-check">
                <input type="checkbox" checked={selected.has(key)} onChange={(event) => onToggle(item, event.target.checked)} aria-label={`${group.name} ${TAX_INVOICE_KIND_LABELS[item.kind]} 고르기`} />
              </label>
              <button type="button" className="tix-row-main" onClick={() => onOpen(group.key, item.kind)}>
                <span className="tix-row-title"><span className={`tix-kind is-${item.kind}`}>{KIND_SHORT[item.kind]}</span><strong>{kindName(item.kind, side)}</strong>{item.note ? <em className="tix-row-note">{item.note}</em> : null}</span>
                {partial && item.range && (
                  <span className="tix-row-range">
                    <CalendarRange size={12} aria-hidden="true" />
                    {/* 휴대폰은 칸이 좁아 짧은 날짜(12.6~12.10)로 — 둘 중 하나만 보임 */}
                    <span className="tix-range-long">{taxRangeText(item.range.from, item.range.to)}{inProgress ? " (오늘까지)" : ""}</span>
                    <span className="tix-range-short">{shortRangeText(item.range.from, item.range.to)}{inProgress ? "(오늘)" : ""}</span>
                  </span>
                )}
                <small>
                  {item.kind === "exempt" ? `공급가액 ${won(item.supply)} · 세액 없음` : `공급가액 ${won(item.supply)} · 세액 ${won(item.tax)}`}
                  {item.itemSummary ? ` · ${item.itemSummary}` : ""}
                  {item.overseas ? ` · 해외 상품 ${item.overseas}줄 포함` : ""}
                </small>
              </button>
              <b className="tix-row-total">{won(item.total)}</b>
              <div className="tix-row-state">
                {side === "purchase" && <span className={`tix-chip ${item.paid ? "is-paid" : "is-unpaid"}`}>{item.paid ? "입금 · 영수" : "입금 전 · 청구"}</span>}
                <StatusChip status={item.status} issuedAt={item.issuedAt} method={item.method} />
                {barobillDoc && <BarobillStageChip doc={barobillDoc} compact />}
                {item.approvalNumber && (item.status === "issued"
                  ? <small className="tix-approval-no" title="국세청 승인번호">승인 {item.approvalNumber}</small>
                  : <small className="tix-approval-no is-old" title="되돌리기 전에 적힌 승인번호(국세청 세금계산서는 그대로 있어요)">예전 승인 {item.approvalNumber}</small>)}
              </div>
              <div className="tix-row-action">
                {issuable ? (
                  <button type="button" className={`tix-row-issue${item.status === "prepared" ? " is-again" : ""}`} onClick={() => onIssue([{ kind: item.kind, partnerKey: item.partnerKey }])} disabled={Boolean(busy)} title="바로빌로 이 건만 발행(확인 창이 먼저 나와요)">
                    {rowBusy ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
                    {inProgress ? "지금까지 발행" : item.status === "prepared" ? "다시 발행" : "발행"}
                  </button>
                ) : (
                  <button type="button" className="tix-row-revert" onClick={() => onRevert([item])} disabled={Boolean(busy)} aria-label={`${group.name} ${TAX_INVOICE_KIND_LABELS[item.kind]} 발행 완료 되돌리기`} title="발행 완료 표시를 되돌려요 — 발행 전으로 돌아가 다시 발행할 수 있어요">
                    {rowBusy ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <Undo2 size={14} aria-hidden="true" />}
                    되돌리기
                  </button>
                )}
              </div>
              {item.changed && <small className="tix-item-note">기록한 뒤 금액이 바뀌었어요(취소·반품) — 다시 발행하면 새 금액으로 고쳐 써요.</small>}
              {item.settlementIssued && !item.recordId && <small className="tix-item-note">공급사 정산 화면에서 발행 완료로 표시했어요.</small>}
              <PeriodList item={item} month={month} busy={busy} docsByRecord={docsByRecord} onRevert={onRevertPeriod} />
            </li>
          );
        })}
      </ul>
    </li>
  );
}

export function TaxInvoiceIssuePanel({ side, month, onChanged }: { side: TaxInvoiceSide; month: string; onChanged?: () => void }) {
  const [view, setView] = useState<TaxMonthView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<TaxIssueFilter>("all");
  const [detail, setDetail] = useState<{ partnerKey: string; kind: TaxInvoiceKind | null } | null>(null);
  const [barobillTargets, setBarobillTargets] = useState<TaxInvoiceTarget[] | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await readData<TaxMonthView>(await apiFetch(`/baljuora/admin/tax-invoices/month?side=${side}&month=${month}`, { silent: true })));
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "세금계산서 자료를 만들지 못했어요.");
    }
  }, [side, month]);
  useEffect(() => {
    setView(null);
    setSelected(new Set());
    setQuery("");
    setFilter("all");
    void load();
  }, [load]);
  // 운영 서버는 상태 확인이 기록(발행 완료·승인번호·취소)을 바꿀 수 있어 확인 뒤 이 달을 다시 읽음
  const barobill = useBarobillDocs(side, month, () => void load());

  const groups = useMemo(() => groupTaxItemsByPartner(view?.items ?? []), [view]);
  const shown = useMemo(() => filterTaxGroups(groups, query, filter), [groups, query, filter]);
  const counts = useMemo(() => countTaxFilters(view?.items ?? []), [view]);
  const shownItems = useMemo(() => shown.flatMap((group) => group.items), [shown]);
  const selectedItems = useMemo(() => (view?.items ?? []).filter((item) => selected.has(taxItemKey(item))), [view, selected]);
  const allShownChecked = shownItems.length > 0 && shownItems.every((item) => selected.has(taxItemKey(item)));
  const someShownChecked = shownItems.some((item) => selected.has(taxItemKey(item)));

  const toggle = (item: TaxMonthItem, checked: boolean) => setSelected((current) => {
    const next = new Set(current);
    if (checked) next.add(taxItemKey(item));
    else next.delete(taxItemKey(item));
    return next;
  });
  const toggleAll = (checked: boolean) => setSelected((current) => {
    const next = new Set(current);
    for (const item of shownItems) {
      if (checked) next.add(taxItemKey(item));
      else next.delete(taxItemKey(item));
    }
    return next;
  });

  const afterChange = async () => {
    await load();
    onChanged?.();
  };

  /** 바로빌로 발행: 바로 보내지 않고 확인 창(받는 곳·금액·기간·메일·시험/운영)부터 — targets 없으면 이 달 발행 전 모두 */
  const issue = (targets: TaxInvoiceTarget[] | null) => {
    const list = targets ?? (view?.items ?? []).filter(isIssuableTaxItem).map((item) => ({ kind: item.kind, partnerKey: item.partnerKey }));
    setDetail(null);
    if (list.length > 0) setBarobillTargets(list);
  };

  /** 바로빌이 막힐 때: 홈택스 일괄발급 엑셀(기록 + 내려받기) */
  const issueHometax = async (targets: TaxInvoiceTarget[] | null) => {
    setBusy("hometax");
    try {
      const result = await readData<HometaxIssueResult>(await apiFetch("/baljuora/admin/tax-invoices/issue", jsonInit("POST", { side, month, ...(targets ? { targets } : {}) })));
      toast.success(`${monthLabel(month)} 세금계산서 ${result.batch.count.toLocaleString("ko-KR")}건을 기록하고 홈택스 엑셀을 내려받아요. 홈택스 일괄발급에 올린 뒤 '발행 완료로 표시'를 눌러 주세요.`);
      for (const file of result.batch.files) await downloadTaxFile(result.batch.id, file, month);
      if (result.alreadyIssued.length > 0) toast.info(`이미 발행 완료한 ${result.alreadyIssued.length.toLocaleString("ko-KR")}건은 건너뛰었어요.`);
      if (result.notFound) toast.warning(`고른 것 중 ${result.notFound.toLocaleString("ko-KR")}건은 지금 계산에 없어 뺐어요.`);
      setSelected(new Set());
      await afterChange();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "엑셀을 만들지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  const markIssued = async (ids: string[], approvalNumber?: string) => {
    if (ids.length === 0) return;
    setBusy("status");
    try {
      const result = await readData<{ updated: number; warnings: string[] }>(await apiFetch("/baljuora/admin/tax-invoices/status", jsonInit("POST", { ids, status: "issued", ...(approvalNumber ? { approvalNumber } : {}) })));
      // 잘못 눌렀으면 바로 되돌릴 수 있게(2026-12-06 관리자 요청) — 그 뒤에도 줄의 '되돌리기'로 언제든
      toast.success(`${result.updated.toLocaleString("ko-KR")}건을 발행 완료로 표시했어요.`, { duration: 10_000, action: { label: "되돌리기", onClick: () => void undoMarked(ids) } });
      result.warnings.forEach((warning) => toast.warning(warning));
      setSelected(new Set());
      setDetail(null);
      await afterChange();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "표시하지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  /** 방금 '발행 완료로 표시'한 것을 바로 되돌리기(알림의 '되돌리기') — 같은 기록을 발행 전으로 */
  const undoMarked = async (ids: string[]) => {
    setBusy("revert");
    try {
      const result = await readData<{ updated: number; warnings: string[] }>(await apiFetch("/baljuora/admin/tax-invoices/status", jsonInit("POST", { ids, status: "prepared" })));
      toast.success(`${result.updated.toLocaleString("ko-KR")}건을 발행 완료 전으로 되돌렸어요. 다시 발행할 수 있어요.`);
      result.warnings.forEach((warning) => toast.warning(warning));
      await afterChange();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "되돌리지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  /** 발행 완료 되돌리기(줄·선택 막대·거래처 팝업·기간 한 장): 확인 창 → 발행 전으로(기록 없이 공급사 정산 화면에서만 표시한 판매 수수료도) */
  const revert = async (items: TaxMonthItem[], recordId?: string) => {
    const targets = recordId ? items : items.filter((item) => item.status === "issued");
    if (targets.length === 0) return;
    const first = targets[0]!;
    const withApproval = targets.filter((item) => item.approvalNumber).length;
    const lines = [
      targets.length === 1 ? `${first.partnerName} ${kindName(first.kind, side)}의 '발행 완료'를 되돌릴까요?` : `고른 ${targets.length.toLocaleString("ko-KR")}건의 '발행 완료'를 되돌릴까요?`,
      "",
      "발행 전으로 돌아가 다시 발행할 수 있어요.",
      "DB센터 표시만 바뀌어요 — 홈택스·바로빌에서 실제로 발행한 세금계산서는 취소되지 않아요."
    ];
    const viaBarobill = targets.filter((item) => item.method === "barobill").length;
    if (viaBarobill > 0) lines.push("", `바로빌로 발행한 ${viaBarobill.toLocaleString("ko-KR")}건은 되돌려도 바로빌 세금계산서는 그대로예요 — 취소하려면 '바로빌 발행 내역'에서 발행 취소(국세청 전송 전)를 눌러 주세요. 그대로 두면 다음 상태 확인 때 다시 발행 완료로 보여요.`);
    if (withApproval > 0) lines.push("", `승인번호가 있는 ${withApproval.toLocaleString("ko-KR")}건은 국세청에 발행된 세금계산서예요. 다시 발행하면 같은 세금계산서가 한 번 더 나가요 — 금액을 고칠 때는 수정세금계산서로 발행하세요.`);
    if (!window.confirm(lines.join("\n"))) return;
    setBusy(targets.length === 1 ? `revert-${taxItemKey(first)}` : "revert");
    try {
      const result = await readData<{ reverted: number; warnings: string[] }>(await apiFetch("/baljuora/admin/tax-invoices/revert", jsonInit("POST", { side, month, targets: targets.map((item) => ({ kind: item.kind, partnerKey: item.partnerKey, ...(recordId ? { recordId } : {}) })) })));
      toast.success(`${result.reverted.toLocaleString("ko-KR")}건의 발행 완료를 되돌렸어요. 다시 발행할 수 있어요.`);
      result.warnings.forEach((warning) => toast.warning(warning));
      setSelected(new Set());
      setDetail(null);
      await afterChange();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "되돌리지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  const download = async (batchId: string, file: TaxBatchFile) => {
    setBusy(`file-${batchId}-${file.kind}-${file.part}`);
    try {
      await downloadTaxFile(batchId, file, month);
    } finally {
      setBusy("");
    }
  };

  if (error && !view) return <section className="admin-card sa-empty"><AlertTriangle size={28} aria-hidden="true" /><strong>세금계산서 자료를 만들지 못했어요.</strong><p>{error}</p></section>;
  if (!view) return <div className="admin-loading inline"><div className="spinner" /><span>{monthLabel(month)} 세금계산서를 계산하는 중…</span></div>;

  const inProgress = Boolean(view.inProgress);
  const latest = view.batches[0] ?? null;
  const preparedHometax = view.items.filter((item) => item.status === "prepared" && item.recordId && item.method === "hometax_file");
  const blocked = view.supplierProblems.length > 0;
  const title = side === "sales" ? "매출처 세금계산서·계산서" : "매입처 판매 수수료 세금계산서";
  const kinds = side === "sales" ? (["taxable", "exempt"] as const) : (["commission"] as const);
  const selectedPrepared = selectedItems.filter((item) => item.status === "prepared" && item.recordId && item.method !== "barobill");
  const selectedIssuable = selectedItems.filter(isIssuableTaxItem);
  const selectedIssued = selectedItems.filter((item) => item.status === "issued");
  const selectedTotal = selectedItems.reduce((sum, item) => sum + item.total, 0);
  const canIssue = view.ready && !blocked;
  const env = barobill.view?.env ?? null;
  const eyebrow = inProgress && view.limitDate
    ? `${monthLabel(month)} · 진행 중 · ${taxRangeText(`${month}-01`, view.limitDate)}`
    : `${monthLabel(month)} · 작성일자 ${writeDateText(view.writeDate)}`;

  return (
    <section className={`admin-card tix-issue is-${side}${inProgress ? " is-progress" : ""}`} aria-label={`${monthLabel(month)} ${title}`}>
      <div className="tix-issue-head">
        <div>
          <span className="tix-eyebrow">{eyebrow}</span>
          <h2>{title}</h2>
          <p>
            {side === "sales"
              ? inProgress
                ? "이번 달 오늘까지의 판매예요(주문 동기화할 때마다 새로 계산). 바로 받아야 하는 거래처만 '지금까지 발행'으로 내고, 나머지는 다음 달 초에 한 번에 발행하세요 — 낸 거래처는 다음에 그다음 날부터 이어서 나가요."
                : "발주오라 판매로 매출처마다 한 달 합계 — 과세 상품은 세금계산서, 면세 상품(농축수산물)·해외 상품은 계산서. 둘 다 산 매출처는 줄이 2개예요."
              : "판매수수료 방식 공급사의 판매 수수료(10% 영업 대행 수수료 등) — 수수료를 입금받았으면 영수, 아직이면 청구로 바로빌 발행"}
          </p>
        </div>
        <dl className="tix-kpis">
          {kinds.map((kind) => {
            const totals = view.byKind[kind];
            return (
              <div key={kind}>
                <dt>{side === "sales" ? TAX_INVOICE_KIND_LABELS[kind] : "판매 수수료"}</dt>
                <dd>{(totals?.count ?? 0).toLocaleString("ko-KR")}건 · {won(totals?.total ?? 0)}</dd>
                <small>발행 완료 {(totals?.issued ?? 0).toLocaleString("ko-KR")} / {(totals?.count ?? 0).toLocaleString("ko-KR")}</small>
              </div>
            );
          })}
        </dl>
      </div>

      {!view.ready && <p className="sa-notice"><Info size={15} aria-hidden="true" /><span>세금계산서 발행 기록은 <b>운영 배포 뒤</b>에 쓸 수 있어요(새 표 migration 044). 지금은 금액만 볼 수 있어요.</span></p>}
      {blocked && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>공급자(두고푸드) 정보를 먼저 채워 주세요: {view.supplierProblems.join(", ")}{side === "purchase" ? " — 매출처 탭의 '공급자(두고푸드) 정보'에서" : ""}</span></p>}
      {side === "sales" && (view.overseasLines ?? 0) > 0 && (
        <p className="sa-notice tix-overseas"><Info size={15} aria-hidden="true" /><span>해외 상품({(view.overseasCategories ?? []).join(" · ") || "해외직구 · 해외 건강식품"}) 판매 {view.overseasLines?.toLocaleString("ko-KR")}줄은 과세 여부와 상관없이 <b>계산서(면세)</b>로 넣었어요.</span></p>
      )}

      <div className="tix-issue-actions">
        <div className="tix-barobill-line">
          <Send size={16} aria-hidden="true" />
          <span><b>바로빌로 발행</b>{env ? <em className={`tib-env is-${env}`}>{env === "test" ? "시험" : "운영"}</em> : null}</span>
          <small>
            {env === "live"
              ? "누르면 받는 곳·금액·기간을 확인하는 창이 먼저 나와요 — 발행하면 거래처 메일로 가고 국세청에는 '바로빌 연결' 칸의 국세청 전송설정대로 전송돼요(전송 전에만 아래 '바로빌 발행 내역'에서 발행 취소)."
              : "바로빌 시험 서버로 발행해요 — 국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가요. 세금계산서 기록(발행 완료 표시)은 바뀌지 않아요."}
          </small>
        </div>
        {inProgress ? (
          <p className="tix-progress-note"><CalendarRange size={15} aria-hidden="true" /><span>이번 달은 진행 중이라 한 번에 모두 내지 않아요. 바로 받아야 하는 거래처는 줄의 <b>지금까지 발행</b>(또는 체크 → 아래 '고른 것 발행')으로 오늘까지 내요.</span></p>
        ) : (
          <button type="button" className="primary-action tix-issue-button" onClick={() => issue(null)} disabled={!canIssue || view.pending === 0 || Boolean(busy)}>
            <Zap size={18} aria-hidden="true" />
            {view.items.length === 0 ? `${monthLabel(month)} 발행할 세금계산서가 없어요` : view.pending === 0 ? `${monthLabel(month)} 모두 발행 완료` : `${monthLabel(month)} 발행 전 ${view.pending.toLocaleString("ko-KR")}건 모두 바로빌로 발행`}
          </button>
        )}
      </div>

      <BarobillDocsPanel
        side={side}
        month={month}
        docs={barobill.view}
        error={barobill.error}
        checking={barobill.checking}
        onCheck={() => void barobill.check()}
        onChanged={(docs) => {
          barobill.setView(docs);
          void afterChange();
        }}
      />

      {view.items.length === 0 ? (
        <p className="tix-empty">{side === "sales" ? (view.lineCount === 0 ? `${monthLabel(month)} 판매가 아직 없어요. 위 '판매·매출처 불러오기'(주문 동기화)로 판매를 불러온 뒤 다시 확인하세요.` : `${monthLabel(month)}에 세금계산서를 낼 매출처가 없어요.`) : `${monthLabel(month)}에 판매 수수료를 받는 공급사가 없어요.`}</p>
      ) : (
        <>
          <div className="tix-toolbar">
            <label className="tix-check tix-all">
              <input
                type="checkbox"
                checked={allShownChecked}
                ref={(element) => { if (element) element.indeterminate = someShownChecked && !allShownChecked; }}
                disabled={shownItems.length === 0}
                onChange={(event) => toggleAll(event.target.checked)}
              />
              <span>전체 선택 <small>{shownItems.length.toLocaleString("ko-KR")}건</small></span>
            </label>
            <div className="tix-filter" role="tablist" aria-label="상태로 거르기">
              {TAX_ISSUE_FILTERS.map((value) => (
                <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? "is-on" : ""} onClick={() => setFilter(value)} disabled={value !== "all" && counts[value] === 0}>
                  {TAX_ISSUE_FILTER_LABELS[value]} <b>{counts[value].toLocaleString("ko-KR")}</b>
                </button>
              ))}
            </div>
            <label className="tix-search">
              <Search size={15} aria-hidden="true" />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상호·사업자등록번호·대표자" aria-label="거래처 검색" />
            </label>
          </div>

          {shown.length === 0 ? (
            <p className="tix-empty">{query ? `'${query}'에 맞는 거래처가 없어요.` : "이 상태의 세금계산서가 없어요."}</p>
          ) : (
            <ul className="tix-groups" aria-label="거래처별 세금계산서">
              {shown.map((group) => (
                <PartnerGroupRow
                  key={group.key}
                  group={group}
                  side={side}
                  month={month}
                  inProgress={inProgress}
                  selected={selected}
                  busy={busy}
                  barobillDocs={barobill.latest}
                  docsByRecord={barobill.byRecord}
                  onToggle={toggle}
                  onOpen={(partnerKey, kind) => setDetail({ partnerKey, kind: kind ?? null })}
                  onIssue={(targets) => issue(targets)}
                  onRevert={(items) => void revert(items)}
                  onRevertPeriod={(item, period) => void revert([{ ...item, approvalNumber: period.approvalNumber, method: period.method }], period.recordId)}
                />
              ))}
            </ul>
          )}

          {selectedItems.length > 0 && (
            <div className="tix-pick-bar" role="toolbar" aria-label="고른 세금계산서">
              <span><b>{selectedItems.length.toLocaleString("ko-KR")}건</b> 고름 · {won(selectedTotal)}</span>
              {selectedIssuable.length > 0 && (
                <button type="button" className="primary-action" disabled={!canIssue || Boolean(busy)} onClick={() => issue(selectedIssuable.map((item) => ({ kind: item.kind, partnerKey: item.partnerKey })))}>
                  <Send size={15} aria-hidden="true" />
                  고른 {selectedIssuable.length.toLocaleString("ko-KR")}건 바로빌로 발행{inProgress ? "(오늘까지)" : ""}
                </button>
              )}
              {selectedPrepared.length > 0 && (
                <button type="button" className="outline-button" disabled={Boolean(busy)} onClick={() => void markIssued(selectedPrepared.map((item) => item.recordId as string))}>
                  <CheckCircle2 size={15} aria-hidden="true" /> 발행 완료로 표시 ({selectedPrepared.length.toLocaleString("ko-KR")})
                </button>
              )}
              {selectedIssued.length > 0 && (
                <button type="button" className="outline-button tix-pick-revert" disabled={Boolean(busy)} onClick={() => void revert(selectedIssued)}>
                  {busy === "revert" ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : <Undo2 size={15} aria-hidden="true" />} 발행 완료 되돌리기 ({selectedIssued.length.toLocaleString("ko-KR")})
                </button>
              )}
              <button type="button" className="tix-pick-clear" onClick={() => setSelected(new Set())} aria-label="고르기 해제"><X size={16} aria-hidden="true" /></button>
            </div>
          )}
        </>
      )}

      {view.orphans.length > 0 && <p className="sa-notice"><Info size={15} aria-hidden="true" /><span>기록에는 있지만 지금 계산에는 없는 거래처 {view.orphans.length}곳({view.orphans.slice(0, 3).map((row) => row.partnerName).join(", ")}) — 판매가 모두 취소됐을 수 있어요. 아래 발행 기록에서 '취소'로 바꿀 수 있어요.</span></p>}

      {view.skipped.length > 0 && (
        <div className="tix-skipped">
          <strong><AlertTriangle size={15} aria-hidden="true" /> 정보가 모자라 뺀 거래처 {view.skipped.length.toLocaleString("ko-KR")}곳</strong>
          <p>공급받는자 필수 칸(사업자등록번호·상호·대표자 성명)을 채우면 다음에 발행할 때 들어가요 — {side === "sales" ? <a href="/admin/buyers">매출처(셀러)</a> : <a href="/admin/suppliers">공급사 관리</a>}.</p>
          <ul>{view.skipped.map((skip) => <li key={`${skip.kind}-${skip.partnerName}`}><span>{skip.partnerName}</span><small>{won(skip.total)} · {skip.reasons.join(", ")}</small></li>)}</ul>
        </div>
      )}

      <details className="tix-auto">
        <summary>바로빌 발행은 어떻게 돼요?</summary>
        <p>DB센터 서버가 바로빌(전자세금계산서 대행)에 바로 발행해요. 공급자는 '공급자(두고푸드) 정보'와 '바로빌 연결' 칸의 바로빌 아이디·담당자로, 공급받는자·품목·금액은 이 화면과 같은 계산으로 들어가요(면세 상품·해외 상품은 <b>계산서(면세)</b>, 과세 상품·판매 수수료는 <b>세금계산서(과세)</b>). 발행하면 바로빌이 받는 쪽 메일로 보내고, 바로빌 국세청 전송설정대로(발급 즉시 또는 다음 영업일 오후 2시) 국세청으로 보내요 — 국세청에 보내기 전에만 '바로빌 발행 내역'에서 <b>발행 취소</b>할 수 있고(그 뒤에는 수정세금계산서), 보낸 뒤에는 승인번호가 기록에 적혀요.</p>
        <p><b>기간 발행</b>: 한 달 안에서 거래처마다 기간을 나눠 낼 수 있어요(작성일자 = 기간 끝날). 12월 1일~11일을 내면 그 거래처는 다음에 12일부터 이어서 나가고, 달이 끝나면 남은 기간(12일~말일)만 한 장 더 나가요. 세금계산서는 공급한 달의 다음 달 10일까지 발급해야 해서, 그 뒤에는 바로빌이 가산세를 알려 주고 '가산세가 있어도 발급'을 골라야 나가요.</p>
        <p>시험 서버(BAROBILL_ENV=test)에서는 국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가며, 세금계산서 기록은 바뀌지 않아요.</p>
      </details>

      <details className="tix-auto tix-fallback">
        <summary><FileSpreadsheet size={15} aria-hidden="true" /> 바로빌이 안 될 때 — 홈택스 엑셀로 받기</summary>
        <p>바로빌이 막혔을 때만 쓰세요. 발행 전 세금계산서를 기록하고 홈택스 일괄발급 엑셀을 내려받아요 → 홈택스 › 전자(세금)계산서 › 발급 › 일괄발급에 올린 뒤 여기서 <b>발행 완료로 표시</b>를 눌러 주세요(바로빌로 같은 건을 다시 내면 두 장이 돼요).</p>
        <div className="tix-fallback-actions">
          <button type="button" className="outline-button" onClick={() => void issueHometax(selectedIssuable.length > 0 ? selectedIssuable.map((item) => ({ kind: item.kind, partnerKey: item.partnerKey })) : null)} disabled={!canIssue || view.pending === 0 || Boolean(busy)}>
            {busy === "hometax" ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
            {selectedIssuable.length > 0 ? `고른 ${selectedIssuable.length.toLocaleString("ko-KR")}건 홈택스 엑셀` : `발행 전 ${view.pending.toLocaleString("ko-KR")}건 홈택스 엑셀`}
          </button>
        </div>
        {latest && (
          <div className="tix-batch">
            <div className="tix-batch-files">
              <FileSpreadsheet size={16} aria-hidden="true" />
              <span>최근 엑셀 · {timeText(latest.createdAt)}{latest.createdBy ? ` · ${latest.createdBy}` : ""}</span>
              {latest.files.map((file) => (
                <button key={`${file.kind}-${file.part}`} type="button" className="outline-button" onClick={() => void download(latest.id, file)} disabled={busy === `file-${latest.id}-${file.kind}-${file.part}`}>
                  <Download size={14} aria-hidden="true" /> {fileLabel(file)}
                </button>
              ))}
            </div>
            {preparedHometax.length > 0 && (
              <div className="tix-batch-done">
                <span>홈택스에 올려 발행했나요?</span>
                <button type="button" className="primary-action" onClick={() => void markIssued(preparedHometax.map((item) => item.recordId as string))} disabled={Boolean(busy)}>
                  {busy === "status" ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />} 발행 완료로 표시 ({preparedHometax.length.toLocaleString("ko-KR")}건)
                </button>
              </div>
            )}
          </div>
        )}
      </details>

      {detail && (
        <TaxInvoiceDetailModal
          side={side}
          month={month}
          partnerKey={detail.partnerKey}
          initialKind={detail.kind}
          busy={Boolean(busy)}
          onClose={() => setDetail(null)}
          onIssue={(targets) => issue(targets)}
          onMarkIssued={(ids, approvalNumber) => void markIssued(ids, approvalNumber)}
          onRevert={(targets) => void revert(view.items.filter((item) => targets.some((target) => target.kind === item.kind && target.partnerKey === item.partnerKey)))}
        />
      )}
      {barobillTargets && (
        <BarobillIssueModal
          side={side}
          month={month}
          targets={barobillTargets}
          onIssued={(docs) => barobill.setView(docs)}
          onClose={() => {
            setBarobillTargets(null);
            setSelected(new Set());
            void afterChange();
          }}
        />
      )}
    </section>
  );
}
