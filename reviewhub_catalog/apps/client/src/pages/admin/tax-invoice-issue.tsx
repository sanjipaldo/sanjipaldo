// 세금계산서 메뉴 '이번 달 발행' 칸(2026-12-05 관리자 요청 "버튼을 누르면 자동으로 발행이 되고 기록 같은 것들이 보이고"):
// 매출처 = 셀러에게 보내는 세금계산서(과세)·계산서(면세), 매입처 = 공급사에게 보내는 판매 수수료 세금계산서.
//
// 같은 날 두 번째 요청("한 사업자가 과세·면세를 각각 샀으면 그 사업자에 줄이 하나 더 · 전체 선택(체크) · 단건 발행·일괄 처리 ·
// 티젠아이를 누르면 팝업(며칠에 무엇을 샀고, 세금계산서가 얼마이고, 양식이 이렇게 나간다) · 클로브(MCP 연결됨)를 통해 발행"):
//  · 거래처 묶음: 왼쪽 거래처(누르면 팝업) · 오른쪽 세금계산서 줄(과세·면세를 다 샀으면 2줄) — 줄마다 체크·상태·'발행'
//  · 위 '전체 선택' · 거르기(전체·발행 전·발행 대기·발행 완료) · 검색 · 고르면 아래 선택 막대(고른 것 발행 · 발행 완료로 표시)
//  · 발행 방법: 클로브로 발행(기본 — '클로브 발행 대기' 기록 + Claude에게 보낼 요청 문구) / 홈택스 엑셀(예전처럼 엑셀 내려받기)
// 실제 국세청 발행: 클로브 = 관리자가 연결한 Claude가 클로브 미리보기를 보여 주고 확인받은 뒤 발행 · 홈택스 = 엑셀을 홈택스 일괄발급에 올림.
//
// 2026-12-06 관리자 요청("클로브 발행완료라고 하면 뒤로 돌아갈 수가 없는데, 실수로 발행완료라고 해 버리면 더 이상 발행을 못 한다 — 돌릴 수 있게"):
//  · 발행 완료한 줄에 '되돌리기'(확인 창) · 발행 완료한 줄도 체크 → 선택 막대 '발행 완료 되돌리기(N)' · 거래처 팝업에도 같은 버튼
//  · '발행 완료로 표시' 바로 뒤 알림에 '되돌리기'(10초) · 되돌리면 발행 전(클로브 발행 대기·홈택스 올리기 전)으로 돌아가 다시 발행할 수 있어요
//  · DB센터 표시만 바뀌고 클로브·홈택스에서 실제로 발행한 세금계산서는 취소되지 않아요(승인번호가 있으면 확인 창에서 한 번 더 알림)
//
// 2026-12-10 바로빌 2단계(매출처만): 발행 방법 '바로빌로 발행' — 누르면 확인 창(받는 곳·금액·시험/운영 안내) → 바로빌로 바로 발행 →
// '바로빌 발행 내역'에서 국세청 전송 상태·승인번호 확인·전송 전 발행 취소(tax-invoice-barobill-issue.tsx). 시험 서버는 기록을 바꾸지 않음.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Bot, CheckCircle2, ChevronRight, Download, FileSpreadsheet, Info, Loader2, Search, Send, Undo2, X, Zap } from "lucide-react";
import { toast } from "sonner";
import {
  formatTaxBusinessNumber,
  TAX_INVOICE_KIND_LABELS,
  type TaxInvoiceChannel,
  type TaxInvoiceKind,
  type TaxInvoiceMethod,
  type TaxInvoiceMonthTotals,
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
import { ClobeRequestModal, type ClobeRequestInfo } from "./tax-invoice-clobe";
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
};
export type TaxBatchFile = { kind: TaxInvoiceKind; part: number; parts: number; count: number };
export type TaxClobeBatch = { id: string; createdAt: string; createdBy: string | null; count: number; issued: number; prepared: string[]; total: number };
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
  clobeBatches?: TaxClobeBatch[];
};
type IssueResult = {
  batch: { id: string; count: number; channel: TaxInvoiceChannel; files: TaxBatchFile[]; totals: TaxInvoiceMonthTotals };
  request: { url: string | null; text: string | null; expiresAt: string | null; reason?: string | null } | null;
  alreadyIssued: string[];
  notFound?: number;
  skipped: TaxMonthView["skipped"];
};

const KIND_SHORT: Record<TaxInvoiceKind, string> = { taxable: "과세", exempt: "면세", commission: "수수료" };
const CHANNEL_STORE = "doogo:tax-invoice-channel";

function readChannel(): TaxInvoiceChannel {
  try {
    const saved = window.localStorage.getItem(CHANNEL_STORE);
    return saved === "hometax" || saved === "barobill" ? saved : "clobe";
  } catch {
    return "clobe";
  }
}

const CHANNEL_SHORT: Record<TaxInvoiceChannel, string> = { clobe: "클로브", hometax: "엑셀", barobill: "바로빌" };
const CHANNEL_ROW_TITLE: Record<TaxInvoiceChannel, string> = { clobe: "클로브로 이 건만 발행", hometax: "홈택스 엑셀로 이 건만 발행", barobill: "바로빌로 이 건만 발행(확인 창이 먼저 나와요)" };

function writeChannel(channel: TaxInvoiceChannel) {
  try {
    window.localStorage.setItem(CHANNEL_STORE, channel);
  } catch {
    // 저장이 막혀도 이번 화면에서는 그대로 씀
  }
}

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

function PartnerGroupRow({ group, side, selected, busy, channel, barobillDocs, onToggle, onOpen, onIssue, onRevert }: {
  group: TaxPartnerGroup<TaxMonthItem>;
  side: TaxInvoiceSide;
  selected: Set<string>;
  busy: string;
  channel: TaxInvoiceChannel;
  /** 거래처·종류마다 가장 최근 바로빌 발행(보여 줄 때만) */
  barobillDocs: Map<string, BarobillDocView> | null;
  onToggle: (item: TaxMonthItem, checked: boolean) => void;
  onOpen: (partnerKey: string, kind?: TaxInvoiceKind) => void;
  onIssue: (targets: TaxInvoiceTarget[]) => void;
  onRevert: (items: TaxMonthItem[]) => void;
}) {
  const multi = group.items.length > 1;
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
          const barobillDoc = barobillDocs?.get(key) ?? null;
          return (
            <li key={key} className={`tix-row${item.status ? ` is-${item.status}` : ""}${selected.has(key) ? " is-checked" : ""}`}>
              <label className="tix-row-check">
                <input type="checkbox" checked={selected.has(key)} onChange={(event) => onToggle(item, event.target.checked)} aria-label={`${group.name} ${TAX_INVOICE_KIND_LABELS[item.kind]} 고르기`} />
              </label>
              <button type="button" className="tix-row-main" onClick={() => onOpen(group.key, item.kind)}>
                <span className="tix-row-title"><span className={`tix-kind is-${item.kind}`}>{KIND_SHORT[item.kind]}</span><strong>{kindName(item.kind, side)}</strong></span>
                <small>
                  {item.kind === "exempt" ? `공급가액 ${won(item.supply)} · 세액 없음` : `공급가액 ${won(item.supply)} · 세액 ${won(item.tax)}`}
                  {item.itemSummary ? ` · ${item.itemSummary}` : ""}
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
                  <button type="button" className={`tix-row-issue${item.status === "prepared" ? " is-again" : ""}`} onClick={() => onIssue([{ kind: item.kind, partnerKey: item.partnerKey }])} disabled={Boolean(busy)} title={CHANNEL_ROW_TITLE[channel]}>
                    {rowBusy ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : null}
                    {item.status === "prepared" ? "다시 발행" : "발행"}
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
  const [channel, setChannelState] = useState<TaxInvoiceChannel>(readChannel);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<TaxIssueFilter>("all");
  const [detail, setDetail] = useState<{ partnerKey: string; kind: TaxInvoiceKind | null } | null>(null);
  const [clobe, setClobe] = useState<ClobeRequestInfo | null>(null);
  const [barobillTargets, setBarobillTargets] = useState<TaxInvoiceTarget[] | null>(null);
  // 바로빌은 매출처만(판매 수수료 세금계산서는 다음 단계) — 매입처 탭에서는 클로브로 보임
  const activeChannel: TaxInvoiceChannel = side === "purchase" && channel === "barobill" ? "clobe" : channel;

  const setChannel = (next: TaxInvoiceChannel) => {
    setChannelState(next);
    writeChannel(next);
  };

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
  const barobill = useBarobillDocs(side === "sales" ? month : null, () => void load());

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

  /** 발행: targets 없으면 그 달 발행 전 모두(원클릭), 있으면 고른 것만(체크·단건) */
  const issue = async (targets: TaxInvoiceTarget[] | null) => {
    if (activeChannel === "barobill") {
      // 바로빌: 바로 보내지 않고 확인 창(받는 곳·금액·메일·시험/운영)부터 — 없으면 이 달 발행 전 모두
      const list = targets ?? (view?.items ?? []).filter(isIssuableTaxItem).map((item) => ({ kind: item.kind, partnerKey: item.partnerKey }));
      setDetail(null);
      if (list.length > 0) setBarobillTargets(list);
      return;
    }
    setBusy(targets ? (targets.length === 1 ? `issue-${taxItemKey(targets[0]!)}` : "issue-selected") : "issue");
    setDetail(null);
    try {
      const result = await readData<IssueResult>(await apiFetch("/baljuora/admin/tax-invoices/issue", jsonInit("POST", { side, month, channel: activeChannel, ...(targets ? { targets } : {}) })));
      const count = result.batch.count.toLocaleString("ko-KR");
      if (result.batch.channel === "clobe") {
        setClobe({ batchId: result.batch.id, side, month, count: result.batch.count, total: result.batch.totals.total, url: result.request?.url ?? null, text: result.request?.text ?? null, expiresAt: result.request?.expiresAt ?? null, reason: result.request?.reason ?? null });
        toast.success(`${count}건을 '클로브 발행 대기'로 기록했어요. 요청 문구를 Claude에게 보내 주세요.`);
      } else {
        toast.success(`${monthLabel(month)} 세금계산서 ${count}건을 기록하고 홈택스 엑셀을 내려받아요. 홈택스 일괄발급에 올린 뒤 '발행 완료로 표시'를 눌러 주세요.`);
        for (const file of result.batch.files) await downloadTaxFile(result.batch.id, file, month);
      }
      if (result.alreadyIssued.length > 0) toast.info(`이미 발행 완료한 ${result.alreadyIssued.length.toLocaleString("ko-KR")}건은 건너뛰었어요.`);
      if (result.notFound) toast.warning(`고른 것 중 ${result.notFound.toLocaleString("ko-KR")}건은 지금 계산에 없어 뺐어요(판매가 바뀌었을 수 있어요).`);
      setSelected(new Set());
      await afterChange();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "발행하지 못했어요.");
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
      setClobe(null);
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

  /** 발행 완료 되돌리기(줄·선택 막대·거래처 팝업): 확인 창 → 발행 전으로(기록 없이 공급사 정산 화면에서만 표시한 판매 수수료도) */
  const revert = async (items: TaxMonthItem[]) => {
    const targets = items.filter((item) => item.status === "issued");
    if (targets.length === 0) return;
    const first = targets[0]!;
    const withApproval = targets.filter((item) => item.approvalNumber).length;
    const lines = [
      targets.length === 1 ? `${first.partnerName} ${kindName(first.kind, side)}의 '발행 완료'를 되돌릴까요?` : `고른 ${targets.length.toLocaleString("ko-KR")}건의 '발행 완료'를 되돌릴까요?`,
      "",
      "발행 전(클로브 발행 대기·홈택스 올리기 전)으로 돌아가 다시 발행할 수 있어요.",
      "DB센터 표시만 바뀌어요 — 클로브·홈택스에서 실제로 발행한 세금계산서는 취소되지 않아요."
    ];
    const viaBarobill = targets.filter((item) => item.method === "barobill").length;
    if (viaBarobill > 0) lines.push("", `바로빌로 발행한 ${viaBarobill.toLocaleString("ko-KR")}건은 되돌려도 바로빌 세금계산서는 그대로예요 — 취소하려면 '바로빌 발행 내역'에서 발행 취소(국세청 전송 전)를 눌러 주세요. 그대로 두면 다음 상태 확인 때 다시 발행 완료로 보여요.`);
    if (withApproval > 0) lines.push("", `승인번호가 있는 ${withApproval.toLocaleString("ko-KR")}건은 국세청에 발행된 세금계산서예요. 다시 발행하면 같은 세금계산서가 한 번 더 나가요 — 금액을 고칠 때는 클로브·홈택스에서 수정 발행하세요.`);
    if (!window.confirm(lines.join("\n"))) return;
    setBusy(targets.length === 1 ? `revert-${taxItemKey(first)}` : "revert");
    try {
      const result = await readData<{ reverted: number; warnings: string[] }>(await apiFetch("/baljuora/admin/tax-invoices/revert", jsonInit("POST", { side, month, targets: targets.map((item) => ({ kind: item.kind, partnerKey: item.partnerKey })) })));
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

  const reopenRequest = async (batch: TaxClobeBatch) => {
    setBusy(`request-${batch.id}`);
    try {
      const result = await readData<{ batchId: string; count: number; pending: number; request: { url: string | null; text: string | null; expiresAt: string | null; reason?: string | null } }>(await apiFetch("/baljuora/admin/tax-invoices/clobe-request", jsonInit("POST", { batchId: batch.id })));
      setClobe({ batchId: batch.id, side, month, count: result.pending || result.count, total: batch.total, url: result.request.url, text: result.request.text, expiresAt: result.request.expiresAt, reason: result.request.reason ?? null });
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "요청 문구를 만들지 못했어요.");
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

  const latest = view.batches[0] ?? null;
  const preparedHometax = view.items.filter((item) => item.status === "prepared" && item.recordId && item.method !== "clobe");
  const clobeBatches = (view.clobeBatches ?? []).filter((batch) => batch.prepared.length > 0).slice(0, 3);
  const blocked = view.supplierProblems.length > 0;
  const title = side === "sales" ? "매출처 세금계산서·계산서" : "매입처 판매 수수료 세금계산서";
  const kinds = side === "sales" ? (["taxable", "exempt"] as const) : (["commission"] as const);
  const selectedPrepared = selectedItems.filter((item) => item.status === "prepared" && item.recordId);
  const selectedIssuable = selectedItems.filter(isIssuableTaxItem);
  const selectedIssued = selectedItems.filter((item) => item.status === "issued");
  const selectedTotal = selectedItems.reduce((sum, item) => sum + item.total, 0);
  const canIssue = view.ready && !blocked;
  const clobePrepared = clobe ? (view.clobeBatches ?? []).find((batch) => batch.id === clobe.batchId)?.prepared ?? [] : [];

  return (
    <section className={`admin-card tix-issue is-${side}`} aria-label={`${monthLabel(month)} ${title}`}>
      <div className="tix-issue-head">
        <div>
          <span className="tix-eyebrow">{monthLabel(month)} · 작성일자 {writeDateText(view.writeDate)}</span>
          <h2>{title}</h2>
          <p>{side === "sales" ? "발주오라 판매로 매출처마다 한 달 합계 — 과세 상품은 세금계산서, 면세 상품(농축수산물)은 계산서. 둘 다 산 매출처는 줄이 2개예요." : "판매수수료 방식 공급사의 한 달 판매 수수료 — 수수료를 받았으면 영수, 아직이면 청구"}</p>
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

      <div className="tix-issue-actions">
        <div className={`tix-channel${side === "sales" ? " has-three" : ""}`} role="radiogroup" aria-label="발행 방법">
          <span className="tix-channel-label">발행 방법</span>
          <button type="button" role="radio" aria-checked={activeChannel === "clobe"} className={activeChannel === "clobe" ? "is-on" : ""} onClick={() => setChannel("clobe")}>
            <Bot size={16} aria-hidden="true" /> 클로브로 발행 <em>추천</em>
          </button>
          {side === "sales" && (
            <button type="button" role="radio" aria-checked={activeChannel === "barobill"} className={activeChannel === "barobill" ? "is-on" : ""} onClick={() => setChannel("barobill")}>
              <Send size={16} aria-hidden="true" /> 바로빌로 발행{barobill.view ? <em className={`tib-env is-${barobill.view.env}`}>{barobill.view.env === "test" ? "시험" : "운영"}</em> : null}
            </button>
          )}
          <button type="button" role="radio" aria-checked={activeChannel === "hometax"} className={activeChannel === "hometax" ? "is-on" : ""} onClick={() => setChannel("hometax")}>
            <FileSpreadsheet size={16} aria-hidden="true" /> 홈택스 엑셀
          </button>
        </div>
        <small className="tix-channel-help">
          {activeChannel === "clobe"
            ? <>클로브 전자세금계산서로 발행해요. 누르면 <b>'클로브 발행 대기'</b>로 기록하고 Claude에게 보낼 문구가 나와요 — Claude가 클로브 미리보기를 보여 주고, 확인하면 국세청 발행 + 받는 쪽 이메일 전송.</>
            : activeChannel === "barobill"
              ? barobill.view?.env === "live"
                ? <>바로빌로 <b>바로 발행</b>해요. 누르면 받는 곳·금액을 확인하는 창이 먼저 나와요 — 발행하면 거래처 메일로 가고 다음 영업일 오후 2시 국세청으로 전송돼요(그 전에는 '바로빌 발행 내역'에서 발행 취소).</>
                : <>바로빌 <b>시험 서버</b>로 발행해요 — 국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가요. 세금계산서 기록(발행 완료 표시)은 바뀌지 않아요. 누르면 확인 창이 먼저 나와요.</>
              : <>홈택스 일괄발급 엑셀을 내려받아요. 홈택스 › 전자(세금)계산서 › 발급 › 일괄발급에 올리면 국세청으로 발행돼요.</>}
        </small>
        <button type="button" className="primary-action tix-issue-button" onClick={() => void issue(null)} disabled={!canIssue || view.pending === 0 || Boolean(busy)}>
          {busy === "issue" ? <Loader2 size={18} className="tix-spin" aria-hidden="true" /> : <Zap size={18} aria-hidden="true" />}
          {view.items.length === 0 ? `${monthLabel(month)} 발행할 세금계산서가 없어요` : view.pending === 0 ? `${monthLabel(month)} 모두 발행 완료` : `${monthLabel(month)} 발행 전 ${view.pending.toLocaleString("ko-KR")}건 모두 발행`}
        </button>
      </div>

      {side === "sales" && (activeChannel === "barobill" || (barobill.view?.docs.length ?? 0) > 0) && (
        <BarobillDocsPanel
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
      )}

      {clobeBatches.length > 0 && (
        <div className="tix-batch is-clobe">
          {clobeBatches.map((batch) => (
            <div key={batch.id} className="tix-batch-files">
              <Bot size={16} aria-hidden="true" />
              <span>클로브 발행 요청 · {timeText(batch.createdAt)} · {batch.count.toLocaleString("ko-KR")}건(대기 {batch.prepared.length.toLocaleString("ko-KR")}) · {won(batch.total)}</span>
              <button type="button" className="outline-button" onClick={() => void reopenRequest(batch)} disabled={Boolean(busy)}>
                {busy === `request-${batch.id}` ? <Loader2 size={14} className="tix-spin" aria-hidden="true" /> : null} 요청 문구 다시 보기
              </button>
              <button type="button" className="primary-action" onClick={() => void markIssued(batch.prepared)} disabled={Boolean(busy)}>
                <CheckCircle2 size={14} aria-hidden="true" /> 발행 완료로 표시 ({batch.prepared.length.toLocaleString("ko-KR")})
              </button>
            </div>
          ))}
        </div>
      )}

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

      {view.items.length === 0 ? (
        <p className="tix-empty">{side === "sales" ? (view.lineCount === 0 ? `${monthLabel(month)} 판매가 아직 없어요. 판매 현황에서 그 달 판매를 불러온 뒤 다시 확인하세요.` : `${monthLabel(month)}에 세금계산서를 낼 매출처가 없어요.`) : `${monthLabel(month)}에 판매 수수료를 받는 공급사가 없어요.`}</p>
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
                <PartnerGroupRow key={group.key} group={group} side={side} selected={selected} busy={busy} channel={activeChannel} barobillDocs={side === "sales" && (activeChannel === "barobill" || barobill.view?.env === "live") ? barobill.latest : null} onToggle={toggle} onOpen={(partnerKey, kind) => setDetail({ partnerKey, kind: kind ?? null })} onIssue={(targets) => void issue(targets)} onRevert={(items) => void revert(items)} />
              ))}
            </ul>
          )}

          {selectedItems.length > 0 && (
            <div className="tix-pick-bar" role="toolbar" aria-label="고른 세금계산서">
              <span><b>{selectedItems.length.toLocaleString("ko-KR")}건</b> 고름 · {won(selectedTotal)}</span>
              {selectedIssuable.length > 0 && (
                <button type="button" className="primary-action" disabled={!canIssue || Boolean(busy)} onClick={() => void issue(selectedIssuable.map((item) => ({ kind: item.kind, partnerKey: item.partnerKey })))}>
                  {busy === "issue-selected" ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : <Zap size={15} aria-hidden="true" />}
                  고른 {selectedIssuable.length.toLocaleString("ko-KR")}건 발행 · {CHANNEL_SHORT[activeChannel]}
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

      {activeChannel === "barobill" && (
        <details className="tix-auto">
          <summary>바로빌 발행은 어떻게 돼요?</summary>
          <p>DB센터 서버가 바로빌(전자세금계산서 대행)에 바로 발행해요. 공급자는 '공급자(두고푸드) 정보'와 '바로빌 연결' 칸의 바로빌 아이디·담당자로, 공급받는자·품목·금액은 이 화면과 같은 계산으로 들어가요(면세 상품은 <b>계산서(면세)</b>, 과세 상품은 <b>세금계산서(과세)</b>). 발행하면 바로빌이 거래처 메일로 보내고, 국세청 전송설정대로 다음 영업일 오후 2시에 국세청으로 보내요 — 그 전에는 '바로빌 발행 내역'에서 <b>발행 취소</b>할 수 있고, 보낸 뒤에는 승인번호가 기록에 적혀요. 월 합계 세금계산서는 다음 달 10일까지 발급해야 해서, 그 뒤에는 바로빌이 가산세를 알려 주고 '가산세가 있어도 발급'을 골라야 나가요. 시험 서버(BAROBILL_ENV=test)에서는 국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가며, 세금계산서 기록은 바뀌지 않아요.</p>
        </details>
      )}

      <details className="tix-auto">
        <summary>클로브 발행은 어떻게 돼요?</summary>
        <p>DB센터 서버는 클로브를 직접 부를 수 없어서(클로브는 관리자가 연결한 Claude가 씀), '클로브로 발행'을 누르면 발행할 세금계산서를 <b>클로브 발행 대기</b>로 기록하고 Claude에게 보낼 문구(서명한 요청 주소, 72시간)를 보여 줘요. Claude가 클로브에서 공급받는자를 찾고 미리보기(공급자·공급받는자·작성일자·품목·금액·받는 이메일·중복·지연 발급)를 보여 주면, 확인한 뒤에만 발행해요. 발행된 건은 Claude가 완료 링크를 열어 이 화면에 '발행 완료'(승인번호)로 적어요. 면세 상품은 <b>계산서(면세)</b>, 과세 상품·판매 수수료는 <b>세금계산서(과세)</b>로 나가요. 클로브에 전자세금계산서용 공동인증서가 등록돼 있어야 해요.</p>
      </details>

      {detail && (
        <TaxInvoiceDetailModal
          side={side}
          month={month}
          partnerKey={detail.partnerKey}
          initialKind={detail.kind}
          channel={activeChannel}
          busy={Boolean(busy)}
          onClose={() => setDetail(null)}
          onIssue={(targets) => void issue(targets)}
          onMarkIssued={(ids, approvalNumber) => void markIssued(ids, approvalNumber)}
          onRevert={(targets) => void revert(view.items.filter((item) => targets.some((target) => target.kind === item.kind && target.partnerKey === item.partnerKey)))}
        />
      )}
      {clobe && <ClobeRequestModal info={clobe} preparedIds={clobePrepared} busy={Boolean(busy)} onClose={() => setClobe(null)} onMarkIssued={(ids) => void markIssued(ids)} />}
      {barobillTargets && (
        <BarobillIssueModal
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
