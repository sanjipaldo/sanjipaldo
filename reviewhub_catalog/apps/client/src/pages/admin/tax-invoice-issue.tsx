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
//
// 2026-12-11 관리자 요청 "이미 발행 완료된 건은 완료 부분에 정확하게, 우리가 발행해야 할 것들은 따로 — 한 페이지에 다 있어 정리가 필요":
//  · mode "todo"(발행할 것): 발행 전·발행 대기 줄만 · 발행 버튼 · 앞서 발행한 기간은 한 줄 안내(PeriodHint)
//  · mode "done"(발행 완료): 발행 완료 줄(되돌리기) + 기간 발행만 한 거래처의 발행한 기간 · 10곳씩 쪽 나누기 · 바로빌 발행 내역(국세청 전송)
//  · 두 보기 모두 같은 달 자료(/tax-invoices/month)를 읽고 건수를 onCounts로 위 '발행할 것 · 발행 완료' 스위치에 알려 줌
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BadgePercent, CalendarRange, CheckCircle2, ChevronRight, Download, FileCheck2, FileSpreadsheet, Info, Loader2, ReceiptText, Search, Send, Undo2, X, Zap } from "lucide-react";
import { toast } from "sonner";
import {
  formatTaxBusinessNumber,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_METHOD_LABELS,
  taxMonthBounds,
  taxRangeText,
  taxRefundHoldText,
  type TaxInvoiceKind,
  type TaxInvoiceMethod,
  type TaxInvoiceMonthTotals,
  type TaxInvoicePeriodView,
  type TaxInvoiceRecordView,
  type TaxInvoiceSide,
  type TaxInvoiceStatus,
  type TaxInvoiceTarget,
  type TaxRefundHold
} from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import { ListPager, ListPageSize, useListPaging } from "@/components/list-paging";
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
import { BarobillDocActions, BarobillDocsPanel, BarobillIssueModal, BarobillModifyModal, BarobillModList, BarobillStageChip, cancelBarobillDocFlow, signedWon, useBarobillDocs } from "./tax-invoice-barobill-issue";
import { TixListHead, TixSectionHead } from "./tax-invoice-section";
import { barobillDocStage, barobillNetAmounts, type BarobillDocView, type BarobillModifyCode } from "@repo/shared/barobill";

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
  /** 매출처: 이번에 낼 기간에서 뺀 발주오라 처리 전 취소·반품(2026-12-24 "환불한 것은 세금계산서에 넣지 않게") */
  refundHold?: TaxRefundHold | null;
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
  /** 매출처: 그 달 판매에서 뺀 발주오라 처리 전 취소·반품(2026-12-24) */
  refundHold?: TaxRefundHold | null;
};
type HometaxIssueResult = {
  batch: { id: string; count: number; files: TaxBatchFile[]; totals: TaxInvoiceMonthTotals };
  alreadyIssued: string[];
  notFound?: number;
  skipped: TaxMonthView["skipped"];
};

const KIND_SHORT: Record<TaxInvoiceKind, string> = { taxable: "과세", exempt: "면세", commission: "수수료" };

/** 세금계산서 화면의 두 보기(2026-12-11): 발행할 것 · 발행 완료 */
export type TaxIssueMode = "todo" | "done";
/** 위 스위치에 보이는 건수 — 발행할 것 = 발행 전·발행 대기 줄, 발행 완료 = 발행한 세금계산서 장 수(기간 발행은 기간마다 한 장) */
export type TaxViewCounts = { todo: number; todoTotal: number; done: number; doneTotal: number };

const periodsOf = (item: TaxMonthItem) => item.periods ?? [];
/** 발행할 것: 아직 발행 완료가 아닌 줄(이번 달은 아직 내지 않은 기간) */
export const isTodoTaxItem = (item: TaxMonthItem) => item.status !== "issued";
/** 발행 완료: 발행 완료한 줄 + 기간 발행으로 앞 기간만 낸 거래처(남은 기간은 발행할 것에) */
export const isDoneTaxItem = (item: TaxMonthItem) => item.status === "issued" || periodsOf(item).length > 0;
const doneCountOf = (item: TaxMonthItem) => (item.status === "issued" ? Math.max(1, periodsOf(item).length) : periodsOf(item).length);
const doneTotalOf = (item: TaxMonthItem) => (item.status === "issued" ? item.total : periodsOf(item).reduce((sum, period) => sum + period.total, 0));

export function taxViewCounts(items: TaxMonthItem[]): TaxViewCounts {
  const todo = items.filter(isTodoTaxItem);
  const done = items.filter(isDoneTaxItem);
  return {
    todo: todo.length,
    todoTotal: todo.reduce((sum, item) => sum + item.total, 0),
    done: done.reduce((sum, item) => sum + doneCountOf(item), 0),
    doneTotal: done.reduce((sum, item) => sum + doneTotalOf(item), 0)
  };
}

/** 발행할 것 보기의 거르기: 전체 · 발행 전 · 발행 대기(발행 완료는 '발행 완료' 보기로) */
const TODO_FILTERS = TAX_ISSUE_FILTERS.filter((value) => value !== "done");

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

/**
 * 바로빌로 낸 세금계산서가 살아 있는 기록(발행됨 · 결과 모름) — 그 줄은 '되돌리기' 대신 '발행 취소'·'수정 발급'(2026-12-11).
 * 발행 내역을 아직 못 읽었으면 바로빌로 낸 기록은 살아 있다고 봄(되돌리기 버튼이 잠깐 보였다 사라지지 않게).
 */
function liveBarobillRecord(recordId: string | null | undefined, method: string | null | undefined, docsByRecord: Map<string, BarobillDocView> | null, docsReady: boolean) {
  if (!recordId) return false;
  const doc = docsByRecord?.get(recordId);
  if (doc) return doc.result === "issued" || doc.result === "unknown";
  return method === "barobill" && !docsReady;
}

/** 바로빌 발행 한 장 + 그 수정세금계산서로 본 지금 금액이 지금 판매와 다른지(2026-12-11 — 수정 발급 뒤에는 경고를 거둠) */
function changedAfterMods(currentTotal: number, issuedTotal: number, doc: BarobillDocView | null, mods: BarobillDocView[]) {
  const net = doc ? barobillNetAmounts(doc, mods).total : issuedTotal;
  return { net, changed: currentTotal !== net };
}

/**
 * 판매가 바뀐 발행 한 장 안내 — 바로빌로 낸 것이면 전송 전 '발행 취소' · 전송 뒤 '수정 발급'(공급가액 변동).
 * 그 버튼은 같은 줄(기간 줄 · 줄 오른쪽)에 이미 있어 안내에는 다시 넣지 않음.
 */
function ChangedNote({ currentTotal, net, doc }: { currentTotal: number; net: number; doc: BarobillDocView | null }) {
  const stage = doc ? barobillDocStage(doc) : null;
  const canModify = Boolean(doc && stage?.key === "done" && doc.ntsSendKey && !doc.modify);
  // 100% 취소·환불(2026-12-11 씽포유) — 고칠 금액이 아니라 거래 자체가 없어졌으니 '계약의 해제'로
  const soldOut = isSoldOutChange(currentTotal, net);
  return (
    <small className="tix-period-warn">
      {soldOut ? <>판매가 모두 취소·환불됐어요(지금 0원 · 발행 {won(net)})</> : <>발행 뒤 판매가 바뀌었어요(지금 {won(currentTotal)} · 발행 {won(net)} · 차이 {signedWon(currentTotal - net)})</>} —{" "}
      {stage?.cancellable
        ? soldOut ? "국세청 전송 전이라 '발행 취소'만 하면 돼요." : "국세청 전송 전이라 '발행 취소' 뒤 다시 발행하면 돼요."
        : canModify
          ? soldOut ? "'수정 발급'에서 '계약의 해제'(당초분 전액 −)로 내면 돼요." : "'수정 발급'으로 수정세금계산서(공급가액 변동)를 내면 돼요."
          : soldOut ? "수정세금계산서(계약의 해제)로 당초분을 취소해요." : "취소·반품이면 수정세금계산서로 고쳐요."}
    </small>
  );
}

/** 발행한 금액(수정 반영)이 남아 있는데 그 기간 판매가 모두 취소·환불돼 0원이 됨 */
function isSoldOutChange(currentTotal: number, net: number) {
  return currentTotal === 0 && net > 0;
}

function PeriodList({ item, month, busy, docsByRecord, mods, onRevert, onCancelDoc, onModifyDoc, always = false }: {
  item: TaxMonthItem;
  month: string;
  /** 그 달 전체 한 장이어도 보여 줌(발행 완료 보기에서 앞 기간만 낸 줄) */
  always?: boolean;
  busy: string;
  docsByRecord: Map<string, BarobillDocView> | null;
  /** 당초 발행마다 수정세금계산서 */
  mods: Map<string, BarobillDocView[]> | null;
  onRevert: (item: TaxMonthItem, period: TaxInvoicePeriodView) => void;
  onCancelDoc: (doc: BarobillDocView) => void;
  onModifyDoc: (doc: BarobillDocView, code?: BarobillModifyCode) => void;
}) {
  const periods = item.periods ?? [];
  if (periods.length === 0 || (!always && !hasPeriodRecords(item, month))) return null;
  return (
    <ul className="tix-periods" aria-label="발행한 기간">
      {periods.map((period) => {
        const doc = docsByRecord?.get(period.recordId) ?? null;
        const live = doc && doc.result === "issued" ? doc : null;
        const docMods = doc ? mods?.get(doc.mgtKey) ?? [] : [];
        const label = `${item.partnerName} ${taxRangeText(period.from, period.to)}`;
        const { net, changed } = changedAfterMods(period.currentTotal, period.total, live, docMods);
        return (
        <li key={period.recordId} className={changed ? "is-changed" : ""}>
          <CheckCircle2 size={13} aria-hidden="true" />
          <span className="tix-period-range">{taxRangeText(period.from, period.to)}</span>
          <span>{won(period.total)} · {TAX_INVOICE_METHOD_LABELS[period.method]}{period.issuedAt ? ` · ${period.issuedAt.slice(5).replace("-", ".")} 발행` : ""}{period.approvalNumber ? ` · 승인 ${period.approvalNumber}` : ""}</span>
          {doc && <BarobillStageChip doc={doc} compact />}
          {live && <BarobillDocActions doc={live} label={label} busy={Boolean(busy)} onCancel={onCancelDoc} onModify={(target) => onModifyDoc(target, isSoldOutChange(period.currentTotal, net) ? "4" : undefined)} />}
          {changed && <ChangedNote currentTotal={period.currentTotal} net={net} doc={live} />}
          {period.method !== "barobill" && (
            <button type="button" className="tix-period-revert" onClick={() => onRevert(item, period)} disabled={Boolean(busy)} aria-label={`${label} 발행 완료 되돌리기`} title="발행 완료 표시를 되돌려요">
              <Undo2 size={12} aria-hidden="true" /> 되돌리기
            </button>
          )}
          <BarobillModList docs={docMods} busy={Boolean(busy)} onCancel={onCancelDoc} />
        </li>
        );
      })}
    </ul>
  );
}

/** 발행할 것 보기: 앞서 발행한 기간은 한 줄로만(자세히 · 되돌리기는 '발행 완료' 보기) */
function PeriodHint({ item }: { item: TaxMonthItem }) {
  const periods = periodsOf(item);
  if (periods.length === 0) return null;
  const total = periods.reduce((sum, period) => sum + period.total, 0);
  return (
    <p className="tix-period-hint">
      <CheckCircle2 size={13} aria-hidden="true" />
      <span>앞서 발행: <b>{taxRangeText(periods[0]!.from, periods[periods.length - 1]!.to)}</b> · {periods.length.toLocaleString("ko-KR")}장 · {won(total)} — 자세히는 '발행 완료'에서</span>
    </p>
  );
}

function PartnerGroupRow({ group, side, month, mode, inProgress, selected, busy, barobillDocs, docsByRecord, docsReady, mods, onToggle, onOpen, onIssue, onRevert, onRevertPeriod, onCancelDoc, onModifyDoc }: {
  group: TaxPartnerGroup<TaxMonthItem>;
  mode: TaxIssueMode;
  side: TaxInvoiceSide;
  month: string;
  inProgress: boolean;
  selected: Set<string>;
  busy: string;
  /** 거래처·종류마다 가장 최근 바로빌 발행 */
  barobillDocs: Map<string, BarobillDocView> | null;
  /** 세금계산서 기록마다 가장 최근 바로빌 발행(발행한 기간 줄) */
  docsByRecord: Map<string, BarobillDocView> | null;
  /** 바로빌 발행 내역을 읽었는지(못 읽었으면 바로빌로 낸 줄의 되돌리기를 숨김) */
  docsReady: boolean;
  /** 당초 발행마다 수정세금계산서 */
  mods: Map<string, BarobillDocView[]> | null;
  onToggle: (item: TaxMonthItem, checked: boolean) => void;
  onOpen: (partnerKey: string, kind?: TaxInvoiceKind) => void;
  onIssue: (targets: TaxInvoiceTarget[]) => void;
  onRevert: (items: TaxMonthItem[]) => void;
  onRevertPeriod: (item: TaxMonthItem, period: TaxInvoicePeriodView) => void;
  onCancelDoc: (doc: BarobillDocView) => void;
  onModifyDoc: (doc: BarobillDocView, code?: BarobillModifyCode) => void;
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
          const partial = mode === "todo" && Boolean(item.range && (item.range.from !== bounds.from || item.range.to !== bounds.to));
          // 발행 완료 보기에서 앞 기간만 낸 줄(남은 기간은 발행할 것에) — 발행한 기간만 보여 주고 고르기·버튼 없음
          const periodsOnly = mode === "done" && item.status !== "issued";
          const periodCount = periodsOf(item).length;
          // 발행 완료 보기: 바로빌로 낸 한 장이면 줄에서 바로 '발행 취소'(국세청 전송 전)·'수정 발급'(전송 뒤) — 기간이 나뉜 줄은 기간 줄마다
          const periodLines = mode === "done" && (periodsOnly || hasPeriodRecords(item, month));
          const rowDoc = mode === "done" && !periodLines && item.status === "issued" && barobillDoc && barobillDoc.result === "issued" ? barobillDoc : null;
          const rowMods = rowDoc ? mods?.get(rowDoc.mgtKey) ?? [] : [];
          const wholePeriod = !periodLines && item.status === "issued" ? periodsOf(item)[0] ?? null : null;
          const rowChange = wholePeriod ? changedAfterMods(wholePeriod.currentTotal, wholePeriod.total, rowDoc, rowMods) : null;
          const rowLabel = `${group.name} ${TAX_INVOICE_KIND_LABELS[item.kind]}`;
          // 바로빌 세금계산서가 살아 있으면 '되돌리기'(DB센터 표시만 바꿈)는 숨김 — 이 줄 또는 기간 줄의 '발행 취소'·'수정 발급'으로
          const liveBarobill = mode === "done" && item.status === "issued" && (periodLines
            ? periodsOf(item).some((period) => liveBarobillRecord(period.recordId, period.method, docsByRecord, docsReady))
            : liveBarobillRecord(item.recordId, item.method, docsByRecord, docsReady));
          return (
            <li key={key} className={`tix-row${periodsOnly ? " is-issued is-periods" : item.status ? ` is-${item.status}` : ""}${selected.has(key) ? " is-checked" : ""}`}>
              {periodsOnly ? <span className="tix-row-check" aria-hidden="true" /> : (
                <label className="tix-row-check">
                  <input type="checkbox" checked={selected.has(key)} onChange={(event) => onToggle(item, event.target.checked)} aria-label={`${group.name} ${TAX_INVOICE_KIND_LABELS[item.kind]} 고르기`} />
                </label>
              )}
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
                {periodsOnly ? (
                  <small>기간 발행 {periodCount.toLocaleString("ko-KR")}장{item.range ? ` · 남은 ${taxRangeText(item.range.from, item.range.to)}은 '발행할 것'에서` : ""}</small>
                ) : (
                  <small>
                    {item.kind === "exempt" ? `공급가액 ${won(item.supply)} · 세액 없음` : `공급가액 ${won(item.supply)} · 세액 ${won(item.tax)}`}
                    {item.itemSummary ? ` · ${item.itemSummary}` : ""}
                    {item.overseas ? ` · 해외 상품 ${item.overseas}줄 포함` : ""}
                    {item.refundHold && item.refundHold.count > 0 ? <span className="tix-refund-hold"> · {taxRefundHoldText(item.refundHold)}</span> : null}
                  </small>
                )}
              </button>
              <b className="tix-row-total">{won(periodsOnly ? doneTotalOf(item) : item.total)}</b>
              <div className="tix-row-state">
                {side === "purchase" && <span className={`tix-chip ${item.paid ? "is-paid" : "is-unpaid"}`}>{item.paid ? "입금 · 영수" : "입금 전 · 청구"}</span>}
                {periodsOnly ? <span className="tix-chip is-issued">기간 발행 {periodCount.toLocaleString("ko-KR")}장</span> : <StatusChip status={item.status} issuedAt={item.issuedAt} method={item.method} />}
                {barobillDoc && !periodsOnly && <BarobillStageChip doc={barobillDoc} compact />}
                {item.approvalNumber && !periodsOnly && (item.status === "issued"
                  ? <small className="tix-approval-no" title="국세청 승인번호">승인 {item.approvalNumber}</small>
                  : <small className="tix-approval-no is-old" title="되돌리기 전에 적힌 승인번호(국세청 세금계산서는 그대로 있어요)">예전 승인 {item.approvalNumber}</small>)}
              </div>
              <div className="tix-row-action">
                {periodsOnly ? null : issuable ? (
                  <button type="button" className={`tix-row-issue${item.status === "prepared" ? " is-again" : ""}`} onClick={() => onIssue([{ kind: item.kind, partnerKey: item.partnerKey }])} disabled={Boolean(busy)} title="바로빌로 이 건만 발행(확인 창이 먼저 나와요)">
                    {rowBusy ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
                    {inProgress ? "지금까지 발행" : item.status === "prepared" ? "다시 발행" : "발행"}
                  </button>
                ) : rowDoc ? (
                  <BarobillDocActions doc={rowDoc} label={rowLabel} busy={Boolean(busy)} onCancel={onCancelDoc} onModify={(target) => onModifyDoc(target, wholePeriod && rowChange && isSoldOutChange(wholePeriod.currentTotal, rowChange.net) ? "4" : undefined)} />
                ) : liveBarobill ? null : (
                  <button type="button" className="tix-row-revert" onClick={() => onRevert([item])} disabled={Boolean(busy)} aria-label={`${group.name} ${TAX_INVOICE_KIND_LABELS[item.kind]} 발행 완료 되돌리기`} title="발행 완료 표시를 되돌려요 — 발행 전으로 돌아가 다시 발행할 수 있어요">
                    {rowBusy ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : <Undo2 size={14} aria-hidden="true" />}
                    되돌리기
                  </button>
                )}
              </div>
              {item.changed && mode === "todo" && <small className="tix-item-note">기록한 뒤 금액이 바뀌었어요(취소·반품) — 다시 발행하면 새 금액으로 고쳐 써요.</small>}
              {mode === "done" && wholePeriod && rowChange?.changed && <ChangedNote currentTotal={wholePeriod.currentTotal} net={rowChange.net} doc={rowDoc} />}
              {mode === "done" && rowMods.length > 0 && <BarobillModList docs={rowMods} busy={Boolean(busy)} onCancel={onCancelDoc} />}
              {item.settlementIssued && !item.recordId && <small className="tix-item-note">공급사 정산 화면에서 발행 완료로 표시했어요.</small>}
              {mode === "todo"
                ? <PeriodHint item={item} />
                : <PeriodList item={item} month={month} busy={busy} docsByRecord={docsByRecord} mods={mods} onRevert={onRevertPeriod} onCancelDoc={onCancelDoc} onModifyDoc={onModifyDoc} always={periodsOnly} />}
            </li>
          );
        })}
      </ul>
    </li>
  );
}

export function TaxInvoiceIssuePanel({ side, month, mode = "todo", onChanged, onCounts, refreshKey }: {
  side: TaxInvoiceSide;
  month: string;
  /** 발행할 것(기본) · 발행 완료 */
  mode?: TaxIssueMode;
  onChanged?: () => void;
  /**
   * 바깥(다른 보기에서 낸 알림의 '되돌리기' · 발행 기록의 상태 바꾸기)에서 기록이 바뀌면 올라가는 숫자 — 바뀌면 이 달을 조용히 다시 읽음.
   * 이 칸이 스스로 바꾼 뒤 onChanged로 올린 것은 다시 읽지 않음(이미 읽었음).
   */
  refreshKey?: number;
  /** 이 달 건수(위 '발행할 것 · 발행 완료' 스위치) — 자료를 읽을 때마다, 그 자료의 구분·달과 함께(달을 바꾸는 사이 예전 숫자가 새 달로 보이지 않게) */
  onCounts?: (counts: TaxViewCounts, scope: { side: TaxInvoiceSide; month: string }) => void;
}) {
  const [view, setView] = useState<TaxMonthView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<TaxIssueFilter>("all");
  const [detail, setDetail] = useState<{ partnerKey: string; kind: TaxInvoiceKind | null } | null>(null);
  const [barobillTargets, setBarobillTargets] = useState<TaxInvoiceTarget[] | null>(null);
  // 2026-12-11: 줄에서 바로 발행 취소(국세청 전송 전) · 수정세금계산서(전송 뒤)
  const [modifyTarget, setModifyTarget] = useState<{ doc: BarobillDocView; code: BarobillModifyCode } | null>(null);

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
  const { reload: reloadDocs } = barobill;
  const seenRefresh = useRef(refreshKey);
  const ownChange = useRef(false);
  useEffect(() => {
    if (refreshKey === undefined || refreshKey === seenRefresh.current) return;
    seenRefresh.current = refreshKey;
    if (ownChange.current) {
      ownChange.current = false;
      return;
    }
    void load();
    void reloadDocs();
  }, [refreshKey, load, reloadDocs]);

  useEffect(() => { if (view) onCounts?.(taxViewCounts(view.items), { side: view.side, month: view.month }); }, [view, onCounts]);

  // 이 보기에 보일 줄: 발행할 것 = 발행 전·발행 대기 · 발행 완료 = 발행 완료 + 앞 기간만 낸 거래처
  const modeItems = useMemo(() => (view?.items ?? []).filter(mode === "todo" ? isTodoTaxItem : isDoneTaxItem), [view, mode]);
  const groups = useMemo(() => groupTaxItemsByPartner(modeItems), [modeItems]);
  const shown = useMemo(() => filterTaxGroups(groups, query, mode === "todo" ? filter : "all"), [groups, query, filter, mode]);
  const counts = useMemo(() => countTaxFilters(modeItems), [modeItems]);
  // 발행 완료 줄은 10곳씩 쪽 나누기(2026-12-11 "발급 내역은 10개씩 · 1/2/3 쪽") — 발행할 것은 전체 선택·한 번에 발행이라 한 쪽에 모두
  const donePaging = useListPaging(mode === "done" ? shown : [], "tax-invoice-done-partners");
  const { resetPage: resetDonePage } = donePaging;
  useEffect(() => { resetDonePage(); }, [side, month, query, resetDonePage]);
  const pageGroups = mode === "done" ? donePaging.shown : shown;
  // 고를 수 있는 줄: 발행할 것은 모두, 발행 완료는 '되돌리기'가 되는 발행 완료 줄만(앞 기간만 낸 줄은 기간마다 되돌리기)
  const shownItems = useMemo(() => pageGroups.flatMap((group) => group.items).filter((item) => mode === "todo" || item.status === "issued"), [pageGroups, mode]);
  const selectedItems = useMemo(() => modeItems.filter((item) => selected.has(taxItemKey(item))), [modeItems, selected]);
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
    ownChange.current = refreshKey !== undefined && Boolean(onChanged);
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
    if (viaBarobill > 0) lines.push("", `바로빌로 발행한 ${viaBarobill.toLocaleString("ko-KR")}건은 되돌려도 바로빌 세금계산서는 그대로예요 — 취소하려면 줄의 '발행 취소'(국세청 전송 전)를, 국세청에 간 뒤 고치려면 '수정 발급'을 눌러 주세요. 그대로 두면 다음 상태 확인 때 다시 발행 완료로 보여요.`);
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

  /** 바로빌 발행 취소(국세청 전송 전) — 취소하면 기록이 발행 전으로 돌아가 '발행할 것'으로. 거절되면(이미 국세청으로 감) 내역을 다시 읽어 '수정 발급'이 보이게 */
  const cancelDoc = async (doc: BarobillDocView) => {
    setBusy(`doc-${doc.mgtKey}`);
    try {
      const next = await cancelBarobillDocFlow(side, month, doc);
      if (next === "failed") await barobill.reload();
      else if (next) {
        barobill.setView(next);
        await afterChange();
      }
    } finally {
      setBusy("");
    }
  };
  const openModify = (doc: BarobillDocView, code: BarobillModifyCode = "2") => setModifyTarget({ doc, code });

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
  const done = mode === "done";
  const viewCounts = taxViewCounts(view.items);
  const eyebrow = done
    ? `${monthLabel(month)} · 발행 완료한 세금계산서`
    : inProgress && view.limitDate
      ? `${monthLabel(month)} · 진행 중 · ${taxRangeText(`${month}-01`, view.limitDate)}`
      : `${monthLabel(month)} · 작성일자 ${writeDateText(view.writeDate)}`;
  const description = done
    ? "이 달에 발행 완료한 세금계산서예요. 바로빌로 낸 것은 아래 '바로빌 발행 내역'에서 국세청 전송 상태·승인번호를 보고 전송 전이면 발행 취소할 수 있어요. 잘못 표시한 것은 '되돌리기'로 발행할 것에 다시 넣어요."
    : side === "sales"
      ? inProgress
        ? "이번 달 오늘까지의 판매 중 아직 발행하지 않은 것이에요(주문 동기화할 때마다 새로 계산). 바로 받아야 하는 거래처만 '지금까지 발행'으로 내고, 나머지는 다음 달 초에 한 번에 발행하세요 — 낸 거래처는 다음에 그다음 날부터 이어서 나가요."
        : "아직 발행하지 않은 매출처 세금계산서예요 — 과세 상품은 세금계산서, 면세 상품(농축수산물)·해외 상품은 계산서. 둘 다 산 매출처는 줄이 2개예요."
      : "아직 발행하지 않은 판매 수수료 세금계산서예요(판매수수료 방식 공급사 · 10% 영업 대행 수수료 등) — 수수료를 입금받았으면 영수, 아직이면 청구로 바로빌 발행";
  const kpis = (
    <dl className="tix-kpis">
      {kinds.map((kind) => {
        const ofKind = view.items.filter((item) => item.kind === kind);
        const kindCounts = taxViewCounts(ofKind);
        return (
          <div key={kind}>
            <dt>{side === "sales" ? TAX_INVOICE_KIND_LABELS[kind] : "판매 수수료"}{done ? " · 발행 완료" : " · 발행할 것"}</dt>
            <dd>{(done ? kindCounts.done : kindCounts.todo).toLocaleString("ko-KR")}{done ? "장" : "건"} · {won(done ? kindCounts.doneTotal : kindCounts.todoTotal)}</dd>
            <small>{done ? (kindCounts.todo > 0 ? `발행할 것 ${kindCounts.todo.toLocaleString("ko-KR")}건 남음` : "모두 발행했어요") : `발행 완료 ${kindCounts.done.toLocaleString("ko-KR")}장`}</small>
          </div>
        );
      })}
    </dl>
  );
  const emptyText = done
    ? `${monthLabel(month)}에 발행 완료한 세금계산서가 아직 없어요.`
    : view.items.length === 0
      ? side === "sales"
        ? view.lineCount === 0 ? `${monthLabel(month)} 판매가 아직 없어요. 위 '판매·매출처 불러오기'(주문 동기화)로 판매를 불러온 뒤 다시 확인하세요.` : `${monthLabel(month)}에 세금계산서를 낼 매출처가 없어요.`
        : `${monthLabel(month)}에 판매 수수료를 받는 공급사가 없어요.`
      : `${monthLabel(month)}에 발행할 세금계산서가 없어요 — 모두 발행했어요(발행 완료 ${viewCounts.done.toLocaleString("ko-KR")}장은 '발행 완료'에서).`;

  return (
    <section className={`admin-card tix-sec tix-issue is-${side}${inProgress ? " is-progress" : ""}${done ? " is-done-view" : ""}`} data-sec={done ? "done" : "issue"} aria-label={`${monthLabel(month)} ${title}${done ? " — 발행 완료" : ""}`}>
      <TixSectionHead
        icon={done ? FileCheck2 : side === "sales" ? ReceiptText : BadgePercent}
        tag={done ? "발행 완료" : "발행할 것"}
        eyebrow={eyebrow}
        title={title}
        description={description}
        aside={kpis}
      />

      {!view.ready && <p className="sa-notice"><Info size={15} aria-hidden="true" /><span>세금계산서 발행 기록은 <b>운영 배포 뒤</b>에 쓸 수 있어요(새 표 migration 044). 지금은 금액만 볼 수 있어요.</span></p>}
      {!done && blocked && <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>공급자(두고푸드) 정보를 먼저 채워 주세요: {view.supplierProblems.join(", ")}{side === "purchase" ? " — 매출처 탭의 '공급자(두고푸드) 정보'에서" : ""}</span></p>}
      {!done && side === "sales" && view.refundHold && view.refundHold.count > 0 && (
        <p className="sa-notice tix-refund-hold-notice"><Info size={15} aria-hidden="true" /><span>
          발주오라에서 아직 처리 전인 취소·반품 <b>{view.refundHold.count.toLocaleString("ko-KR")}건 · {won(view.refundHold.amount)}</b>은 <b>세금계산서에서 뺐어요</b>
          {view.refundHold.refundedCount > 0 ? <>(그중 {view.refundHold.refundedCount.toLocaleString("ko-KR")}건 · {won(view.refundHold.refundedAmount)}은 환불 송금으로 이미 돌려줬어요)</> : null}.
          {" "}환불하는 매출로 세금계산서를 내지 않으려는 거예요. 발주오라가 요청을 거절하면 다음 주문 동기화 때 다시 매출로 들어와요.
        </span></p>
      )}
      {!done && side === "sales" && (view.refundHold?.withdrawnSentCount ?? 0) > 0 && (
        <p className="sa-notice is-warn"><AlertTriangle size={15} aria-hidden="true" /><span>
          DB센터 환불 송금에서 '송금했어요'로 표시했는데 발주오라에서는 철회·거절된 취소·반품이 <b>{(view.refundHold?.withdrawnSentCount ?? 0).toLocaleString("ko-KR")}건 · {won(view.refundHold?.withdrawnSentAmount ?? 0)}</b> 있어요.
          {" "}판매가 그대로라 세금계산서에는 넣었어요. 매출처에 돈을 돌려받을지, 발주오라 처리가 맞는지 먼저 확인해 주세요.
        </span></p>
      )}
      {!done && side === "sales" && (view.overseasLines ?? 0) > 0 && (
        <p className="sa-notice tix-overseas"><Info size={15} aria-hidden="true" /><span>해외 상품({(view.overseasCategories ?? []).join(" · ") || "해외직구 · 해외 건강식품"}) 판매 {view.overseasLines?.toLocaleString("ko-KR")}줄은 과세 여부와 상관없이 <b>계산서(면세)</b>로 넣었어요.</span></p>
      )}

      {!done && (
        <div className="tix-issue-actions">
          <div className="tix-barobill-line">
            <Send size={16} aria-hidden="true" />
            <span><b>바로빌로 발행</b>{env ? <em className={`tib-env is-${env === "live" ? "live-ok" : env}`}>{env === "test" ? "시험" : "운영"}</em> : null}</span>
            <small>
              {env === "live"
                ? "누르면 받는 곳·금액·기간을 확인하는 창이 먼저 나와요 — 발행하면 거래처 메일로 가고 국세청에는 '바로빌 연결' 칸의 국세청 전송설정대로 전송돼요(전송 전에만 '발행 완료'의 '바로빌 발행 내역'에서 발행 취소)."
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
      )}

      {modeItems.length === 0 ? (
        <p className="tix-empty">{emptyText}</p>
      ) : (
        <div className="tix-list" ref={done ? donePaging.listRef : undefined}>
          <TixListHead
            title={done ? (side === "sales" ? "발행 완료한 거래처" : "발행 완료한 공급사") : (side === "sales" ? "발행할 거래처" : "발행할 공급사")}
            note={`${groups.length.toLocaleString("ko-KR")}곳 · ${(done ? viewCounts.done : modeItems.length).toLocaleString("ko-KR")}장`}
          >
            {done && <ListPageSize paging={donePaging} label="페이지당 거래처 수" className="tix-page-size" />}
          </TixListHead>
          <div className="tix-toolbar">
            <label className="tix-check tix-all">
              <input
                type="checkbox"
                checked={allShownChecked}
                ref={(element) => { if (element) element.indeterminate = someShownChecked && !allShownChecked; }}
                disabled={shownItems.length === 0}
                onChange={(event) => toggleAll(event.target.checked)}
              />
              <span>{done ? "이 쪽 모두 선택" : "전체 선택"} <small>{shownItems.length.toLocaleString("ko-KR")}건</small></span>
            </label>
            {!done && (
              <div className="tix-filter" role="tablist" aria-label="상태로 거르기">
                {TODO_FILTERS.map((value) => (
                  <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? "is-on" : ""} onClick={() => setFilter(value)} disabled={value !== "all" && counts[value] === 0}>
                    {value === "all" ? "발행할 것 전체" : TAX_ISSUE_FILTER_LABELS[value]} <b>{counts[value].toLocaleString("ko-KR")}</b>
                  </button>
                ))}
              </div>
            )}
            <label className="tix-search">
              <Search size={15} aria-hidden="true" />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상호·사업자등록번호·대표자" aria-label="거래처 검색" />
            </label>
          </div>

          {shown.length === 0 ? (
            <p className="tix-empty">{query ? `'${query}'에 맞는 거래처가 없어요.` : "이 상태의 세금계산서가 없어요."}</p>
          ) : (
            <ul className="tix-groups" aria-label={done ? "발행 완료한 세금계산서" : "거래처별 세금계산서"}>
              {pageGroups.map((group) => (
                <PartnerGroupRow
                  key={group.key}
                  group={group}
                  side={side}
                  month={month}
                  mode={mode}
                  inProgress={inProgress}
                  selected={selected}
                  busy={busy}
                  barobillDocs={barobill.latest}
                  docsByRecord={barobill.byRecord}
                  docsReady={barobill.view !== null}
                  mods={barobill.mods}
                  onCancelDoc={(doc) => void cancelDoc(doc)}
                  onModifyDoc={openModify}
                  onToggle={toggle}
                  onOpen={(partnerKey, kind) => setDetail({ partnerKey, kind: kind ?? null })}
                  onIssue={(targets) => issue(targets)}
                  onRevert={(items) => void revert(items)}
                  onRevertPeriod={(item, period) => void revert([{ ...item, approvalNumber: period.approvalNumber, method: period.method }], period.recordId)}
                />
              ))}
            </ul>
          )}
          {done && <ListPager paging={donePaging} label="발행 완료 거래처 쪽" unit="곳" className="tix-pager" />}

          {selectedItems.length > 0 && (
            <div className="tix-pick-bar" role="toolbar" aria-label="고른 세금계산서">
              <span><b>{selectedItems.length.toLocaleString("ko-KR")}건</b> 고름 · {won(selectedTotal)}</span>
              {!done && selectedIssuable.length > 0 && (
                <button type="button" className="primary-action" disabled={!canIssue || Boolean(busy)} onClick={() => issue(selectedIssuable.map((item) => ({ kind: item.kind, partnerKey: item.partnerKey })))}>
                  <Send size={15} aria-hidden="true" />
                  고른 {selectedIssuable.length.toLocaleString("ko-KR")}건 바로빌로 발행{inProgress ? "(오늘까지)" : ""}
                </button>
              )}
              {!done && selectedPrepared.length > 0 && (
                <button type="button" className="outline-button" disabled={Boolean(busy)} onClick={() => void markIssued(selectedPrepared.map((item) => item.recordId as string))}>
                  <CheckCircle2 size={15} aria-hidden="true" /> 발행 완료로 표시 ({selectedPrepared.length.toLocaleString("ko-KR")})
                </button>
              )}
              {done && selectedIssued.length > 0 && (
                <button type="button" className="outline-button tix-pick-revert" disabled={Boolean(busy)} onClick={() => void revert(selectedIssued)}>
                  {busy === "revert" ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : <Undo2 size={15} aria-hidden="true" />} 발행 완료 되돌리기 ({selectedIssued.length.toLocaleString("ko-KR")})
                </button>
              )}
              <button type="button" className="tix-pick-clear" onClick={() => setSelected(new Set())} aria-label="고르기 해제"><X size={16} aria-hidden="true" /></button>
            </div>
          )}
        </div>
      )}

      {done && (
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
          onReload={() => void barobill.reload()}
          onModify={(doc) => openModify(doc)}
        />
      )}

      {done && view.orphans.length > 0 && <p className="sa-notice"><Info size={15} aria-hidden="true" /><span>기록에는 있지만 지금 계산에는 없는 거래처 {view.orphans.length}곳({view.orphans.slice(0, 3).map((row) => row.partnerName).join(", ")}) — 판매가 모두 취소됐을 수 있어요. 아래 발행 기록에서 '취소'로 바꿀 수 있어요.</span></p>}

      {!done && view.skipped.length > 0 && (
        <div className="tix-skipped">
          <strong><AlertTriangle size={15} aria-hidden="true" /> 정보가 모자라 뺀 거래처 {view.skipped.length.toLocaleString("ko-KR")}곳</strong>
          <p>공급받는자 필수 칸(사업자등록번호·상호·대표자 성명)을 채우면 다음에 발행할 때 들어가요 — {side === "sales" ? <a href="/admin/buyers">매출처(셀러)</a> : <a href="/admin/suppliers">공급사 관리</a>}.</p>
          <ul>{view.skipped.map((skip) => <li key={`${skip.kind}-${skip.partnerName}`}><span>{skip.partnerName}</span><small>{won(skip.total)} · {skip.reasons.join(", ")}</small></li>)}</ul>
        </div>
      )}

      {!done && (
        <details className="tix-auto">
          <summary>바로빌 발행은 어떻게 돼요?</summary>
          <p>DB센터 서버가 바로빌(전자세금계산서 대행)에 바로 발행해요. 공급자는 '공급자(두고푸드) 정보'와 '바로빌 연결' 칸의 바로빌 아이디·담당자로, 공급받는자·품목·금액은 이 화면과 같은 계산으로 들어가요(면세 상품·해외 상품은 <b>계산서(면세)</b>, 과세 상품·판매 수수료는 <b>세금계산서(과세)</b>). 발행하면 바로빌이 받는 쪽 메일로 보내고, 바로빌 국세청 전송설정대로(발급 즉시 또는 다음 영업일 오후 2시) 국세청으로 보내요 — 국세청에 보내기 전에만 '발행 완료'의 '바로빌 발행 내역'에서 <b>발행 취소</b>할 수 있고(그 뒤에는 수정세금계산서), 보낸 뒤에는 승인번호가 기록에 적혀요.</p>
          <p><b>기간 발행</b>: 한 달 안에서 거래처마다 기간을 나눠 낼 수 있어요(작성일자 = 기간 끝날). 12월 1일~11일을 내면 그 거래처는 다음에 12일부터 이어서 나가고, 달이 끝나면 남은 기간(12일~말일)만 한 장 더 나가요. 세금계산서는 공급한 달의 다음 달 10일까지 발급해야 해서, 그 뒤에는 바로빌이 가산세를 알려 주고 '가산세가 있어도 발급'을 골라야 나가요.</p>
          <p>시험 서버(BAROBILL_ENV=test)에서는 국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가며, 세금계산서 기록은 바뀌지 않아요.</p>
        </details>
      )}

      {!done && (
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
      )}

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
      {modifyTarget && (
        <BarobillModifyModal
          side={side}
          month={month}
          doc={modifyTarget.doc}
          initialCode={modifyTarget.code}
          onClose={() => setModifyTarget(null)}
          onDone={(docs) => {
            barobill.setView(docs);
            void afterChange();
          }}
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
