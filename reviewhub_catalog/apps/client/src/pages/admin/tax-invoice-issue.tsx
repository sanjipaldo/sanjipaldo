// 세금계산서 메뉴 '이번 달 발행' 칸(2026-12-05 관리자 요청 "버튼을 누르면 자동으로 발행이 되고 기록 같은 것들이 보이고"):
// 매출처 = 셀러에게 보내는 세금계산서(과세)·계산서(면세), 매입처 = 공급사에게 보내는 판매 수수료 세금계산서.
// '세금계산서 발행' 한 번 = 그 달 아직 발행하지 않은 거래처를 모두 기록(발행 기록) + 홈택스 일괄발급 엑셀 내려받기.
// 국세청으로 바로 보내는 자동 발행은 전자세금계산서 대행사(팝빌·바로빌 등) 연결 뒤 — 지금은 엑셀을 홈택스에 올리고 '발행 완료로 표시'.
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Info, Loader2, Zap } from "lucide-react";
import { toast } from "sonner";
import {
  formatTaxBusinessNumber,
  TAX_INVOICE_KIND_LABELS,
  TAX_INVOICE_STATUS_LABELS,
  type TaxInvoiceKind,
  type TaxInvoiceMonthTotals,
  type TaxInvoiceRecordView,
  type TaxInvoiceSide,
  type TaxInvoiceStatus
} from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import { jsonInit, monthLabel, readData, saveResponseFile, won } from "./sales-admin-shared";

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
  changed: boolean;
  settlementIssued: boolean;
  recordId: string | null;
  issuedAt: string | null;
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
};
type IssueResult = { batch: { id: string; count: number; files: TaxBatchFile[] }; alreadyIssued: string[]; skipped: TaxMonthView["skipped"] };

const KIND_SHORT: Record<TaxInvoiceKind, string> = { taxable: "과세", exempt: "면세", commission: "수수료" };

function writeDateText(value: string | null) {
  return value && /^\d{8}$/.test(value) ? `${value.slice(0, 4)}.${value.slice(4, 6)}.${value.slice(6, 8)}` : "그 달 말일";
}

export function fileLabel(file: TaxBatchFile) {
  return `${KIND_SHORT[file.kind] === "수수료" ? "판매 수수료" : TAX_INVOICE_KIND_LABELS[file.kind]}${file.parts > 1 ? ` ${file.part}/${file.parts}` : ""} · ${file.count}건`;
}

export function StatusChip({ status, issuedAt }: { status: TaxInvoiceStatus | null; issuedAt?: string | null }) {
  if (!status) return <span className="tix-chip is-none">아직 발행 전</span>;
  return <span className={`tix-chip is-${status}`}>{TAX_INVOICE_STATUS_LABELS[status]}{status === "issued" && issuedAt ? ` · ${issuedAt.slice(5).replace("-", ".")}` : ""}</span>;
}

export async function downloadTaxFile(batchId: string, file: TaxBatchFile, month: string) {
  const response = await apiFetch(`/baljuora/admin/tax-invoices/file?batch=${batchId}&kind=${file.kind}&part=${file.part}`);
  if (!response.ok) return false;
  await saveResponseFile(response, `홈택스_${file.kind}_${month}.xlsx`);
  return true;
}

export function TaxInvoiceIssuePanel({ side, month, onChanged }: { side: TaxInvoiceSide; month: string; onChanged?: () => void }) {
  const [view, setView] = useState<TaxMonthView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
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
    void load();
  }, [load]);

  const issue = async () => {
    setBusy("issue");
    try {
      const result = await readData<IssueResult>(await apiFetch("/baljuora/admin/tax-invoices/issue", jsonInit("POST", { side, month })));
      toast.success(`${monthLabel(month)} 세금계산서 ${result.batch.count.toLocaleString("ko-KR")}건을 기록하고 홈택스 엑셀을 내려받아요. 홈택스 일괄발급에 올린 뒤 '발행 완료로 표시'를 눌러 주세요.`);
      for (const file of result.batch.files) await downloadTaxFile(result.batch.id, file, month);
      if (result.alreadyIssued.length > 0) toast.info(`이미 발행 완료한 ${result.alreadyIssued.length.toLocaleString("ko-KR")}곳은 건너뛰었어요.`);
      await load();
      onChanged?.();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "발행하지 못했어요.");
    } finally {
      setBusy("");
    }
  };

  const markIssued = async (ids: string[]) => {
    setBusy("status");
    try {
      const result = await readData<{ updated: number; warnings: string[] }>(await apiFetch("/baljuora/admin/tax-invoices/status", jsonInit("POST", { ids, status: "issued" })));
      toast.success(`${result.updated.toLocaleString("ko-KR")}건을 발행 완료로 표시했어요.`);
      result.warnings.forEach((warning) => toast.warning(warning));
      await load();
      onChanged?.();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "표시하지 못했어요.");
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

  const prepared = view.items.filter((item) => item.status === "prepared" && item.recordId);
  const latest = view.batches[0] ?? null;
  const blocked = view.supplierProblems.length > 0;
  const title = side === "sales" ? "매출처 세금계산서·계산서" : "매입처 판매 수수료 세금계산서";
  const kinds = side === "sales" ? (["taxable", "exempt"] as const) : (["commission"] as const);
  return (
    <section className={`admin-card tix-issue is-${side}`} aria-label={`${monthLabel(month)} ${title}`}>
      <div className="tix-issue-head">
        <div>
          <span className="tix-eyebrow">{monthLabel(month)} · 작성일자 {writeDateText(view.writeDate)}</span>
          <h2>{title}</h2>
          <p>{side === "sales" ? "발주오라 판매로 매출처마다 한 달 합계 — 과세 상품은 세금계산서, 면세 상품(농축수산물)은 계산서" : "판매수수료 방식 공급사의 한 달 판매 수수료 — 수수료를 받았으면 영수, 아직이면 청구"}</p>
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
        <button type="button" className="primary-action tix-issue-button" onClick={() => void issue()} disabled={!view.ready || blocked || view.pending === 0 || Boolean(busy)}>
          {busy === "issue" ? <Loader2 size={18} className="tix-spin" aria-hidden="true" /> : <Zap size={18} aria-hidden="true" />}
          {view.items.length === 0 ? `${monthLabel(month)} 발행할 세금계산서가 없어요` : view.pending === 0 ? `${monthLabel(month)} 모두 발행 완료` : `${monthLabel(month)} 세금계산서 발행 (${view.pending.toLocaleString("ko-KR")}건)`}
        </button>
        <small>한 번 누르면 아직 발행하지 않은 거래처를 모두 <b>발행 기록</b>에 남기고 <b>홈택스 일괄발급 엑셀</b>을 내려받아요. 홈택스 › 전자(세금)계산서 › 발급 › 일괄발급에 올리면 국세청으로 발행돼요.</small>
      </div>

      {latest && (
        <div className="tix-batch">
          <div className="tix-batch-files">
            <FileSpreadsheet size={16} aria-hidden="true" />
            <span>최근 엑셀 · {new Date(latest.createdAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}{latest.createdBy ? ` · ${latest.createdBy}` : ""}</span>
            {latest.files.map((file) => (
              <button key={`${file.kind}-${file.part}`} type="button" className="outline-button" onClick={() => void download(latest.id, file)} disabled={busy === `file-${latest.id}-${file.kind}-${file.part}`}>
                <Download size={14} aria-hidden="true" /> {fileLabel(file)}
              </button>
            ))}
          </div>
          {prepared.length > 0 && (
            <div className="tix-batch-done">
              <span>홈택스에 올려 발행했나요?</span>
              <button type="button" className="primary-action" onClick={() => void markIssued(prepared.map((item) => item.recordId as string))} disabled={Boolean(busy)}>
                {busy === "status" ? <Loader2 size={15} className="tix-spin" aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />} 발행 완료로 표시 ({prepared.length.toLocaleString("ko-KR")}건)
              </button>
            </div>
          )}
        </div>
      )}

      {view.items.length === 0 ? (
        <p className="tix-empty">{side === "sales" ? (view.lineCount === 0 ? `${monthLabel(month)} 판매가 아직 없어요. 판매 현황에서 그 달 판매를 불러온 뒤 다시 확인하세요.` : `${monthLabel(month)}에 세금계산서를 낼 매출처가 없어요.`) : `${monthLabel(month)}에 판매 수수료를 받는 공급사가 없어요.`}</p>
      ) : (
        <ul className="tix-items" aria-label="거래처별 세금계산서">
          {view.items.map((item) => (
            <li key={`${item.kind}-${item.partnerKey}`} className={item.status ? `is-${item.status}` : ""}>
              <div className="tix-item-main">
                <strong>{item.partnerName}</strong>
                <small>{formatTaxBusinessNumber(item.businessNumber)}{item.ceoName ? ` · ${item.ceoName}` : ""}{item.itemSummary ? ` · ${item.itemSummary}` : ""}</small>
              </div>
              <div className="tix-item-side">
                <span className={`tix-kind is-${item.kind}`}>{KIND_SHORT[item.kind]}</span>
                {side === "purchase" && <span className={`tix-chip ${item.paid ? "is-paid" : "is-unpaid"}`}>{item.paid ? "수수료 입금 · 영수" : "입금 전 · 청구"}</span>}
                <StatusChip status={item.status} issuedAt={item.issuedAt} />
                <b>{won(item.total)}</b>
              </div>
              {item.changed && <small className="tix-item-note">기록한 뒤 금액이 바뀌었어요(취소·반품) — 다시 발행 버튼을 누르면 새 금액으로 고쳐 써요.</small>}
              {item.settlementIssued && !item.recordId && <small className="tix-item-note">공급사 정산 화면에서 발행 완료로 표시했어요.</small>}
            </li>
          ))}
        </ul>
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
        <summary>국세청으로 바로 자동 발행하려면</summary>
        <p>지금 버튼은 홈택스 일괄발급 엑셀까지 만들어요(홈택스에 올리면 그때 발행). 홈택스에 올리지 않고 버튼만으로 국세청에 바로 보내려면 <b>전자세금계산서 발행 대행사</b>(팝빌·바로빌 등) 계정과 API 키, 공동인증서 등록이 필요해요. 쓰실 대행사를 정해 주시면 이 버튼에 연결할게요(API 키는 코드가 아니라 서버 환경 변수에만 둬요).</p>
      </details>
    </section>
  );
}
