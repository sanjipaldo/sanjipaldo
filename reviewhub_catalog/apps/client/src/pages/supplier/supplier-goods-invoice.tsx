// 물품 대금 세금계산서(공급사 → 두고푸드, 2026-11-30 관리자 요청 "송금 완료하면 '세금계산서 발행 대기중', 공급사가 발행해 주면 '발행 완료'").
// 두고푸드가 입금하면 그 기간에 '세금계산서 발행 대기'가 생기고, 공급사가 홈택스에서 입금 금액으로 세금계산서(면세 상품은 계산서)를 발행한 뒤
// '세금계산서 발행했어요'(승인번호·발행일은 선택)를 누르면 두고푸드 정산 화면에 '공급사 발행 알림'이 떠요. 두고푸드가 홈택스에서 확인하면 '확인 완료'.
// 대시보드 '세금계산서 발행할 것'과 판매·정산의 정산 칸이 같이 씁니다(POST /api/supplier/settlements/goods-invoice).
import { useEffect, useState } from "react";
import { BellRing, FileCheck2, Receipt } from "lucide-react";
import { toast } from "sonner";
import {
  SUPPLIER_GOODS_INVOICE_LABELS,
  formatPayoutLabel,
  formatPeriodLabel,
  seoulDateKey,
  type GoodsInvoiceView,
  type SupplierSettlementCycle
} from "@repo/shared/supplier-portal";
import { supplierPost, won, type GoodsInvoiceTodoItem } from "./supplier-api";
import { Icon3D } from "@/components/icon3d/Icon3D";

function shortDay(value: string | null | undefined) {
  if (!value) return "";
  const [, month, day] = value.split("-").map(Number);
  return `${month}.${day}`;
}

export function GoodsInvoiceBox({ invoice, start, cycle, compact = false, onChange }: {
  invoice: GoodsInvoiceView | null | undefined;
  /** 판매 기간 첫날 */
  start: string;
  cycle: SupplierSettlementCycle;
  compact?: boolean;
  onChange?: (next: GoodsInvoiceView | null) => void;
}) {
  const [current, setCurrent] = useState(invoice ?? null);
  const [open, setOpen] = useState(false);
  const [approvalNo, setApprovalNo] = useState("");
  const [issuedOn, setIssuedOn] = useState(() => seoulDateKey());
  const [busy, setBusy] = useState(false);
  useEffect(() => { setCurrent(invoice ?? null); }, [invoice]);
  if (!current) return null;

  const cleaned = approvalNo.replace(/\s+/g, "");
  // 홈택스 승인번호 끝 8자리에는 영문 소문자가 섞일 수 있어요(2026-12-15 — 서버 cleanApprovalNo와 같은 규칙)
  const approvalOk = cleaned === "" || (/^[0-9A-Za-z-]+$/.test(cleaned) && cleaned.replace(/\D/g, "").length >= 8 && cleaned.length <= 40);
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(issuedOn);
  const submit = async () => {
    if (!approvalOk || !dateOk || busy) return;
    setBusy(true);
    try {
      const result = await supplierPost<{ goodsInvoice: GoodsInvoiceView | null }>("/settlements/goods-invoice", { start, cycle, approvalNo: cleaned || null, issuedOn });
      setCurrent(result.goodsInvoice);
      setOpen(false);
      toast.success(result.goodsInvoice?.status === "confirmed" ? "두고푸드가 이미 확인한 세금계산서예요." : "두고푸드에 세금계산서 발행을 알렸어요.");
      onChange?.(result.goodsInvoice);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "알리지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const Icon = current.status === "confirmed" ? FileCheck2 : current.status === "reported" ? BellRing : Receipt;
  return (
    <div className={`sup-gi is-${current.status}${compact ? " is-compact" : ""}`}>
      <p className="sup-gi-head"><Icon size={15} aria-hidden="true" /><b>{SUPPLIER_GOODS_INVOICE_LABELS[current.status]}</b><span>{won(current.amount)}</span></p>
      {current.status === "waiting" && !open && (
        <>
          <small>두고푸드가 {won(current.amount)}을 입금했어요. 이 금액으로 물품 대금 세금계산서(면세 상품은 계산서)를 두고푸드에 발행하고 알려 주세요.</small>
          <button type="button" className="sup-gi-open" onClick={() => setOpen(true)}>세금계산서 발행했어요</button>
        </>
      )}
      {current.status === "waiting" && open && (
        <form className="sup-gi-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label>
            <span>승인번호 <small>선택 · 홈택스 24자리</small></span>
            <input value={approvalNo} onChange={(event) => setApprovalNo(event.target.value)} inputMode="text" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" maxLength={40} placeholder="모르면 비워 두세요" aria-label="승인번호" aria-invalid={!approvalOk} />
          </label>
          <label>
            <span>발행일</span>
            <input type="date" value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} aria-label="발행일" />
          </label>
          {!approvalOk && <p className="sup-gi-error" role="alert">승인번호는 숫자·영문과 붙임표(-)로 적어 주세요(홈택스 24자리). 모르면 비워 두세요.</p>}
          <div className="sup-gi-actions">
            <button type="button" className="sup-gi-cancel" onClick={() => setOpen(false)} disabled={busy}>취소</button>
            <button type="submit" className="sup-gi-send" disabled={busy || !approvalOk || !dateOk}>{busy ? "알리는 중…" : "두고푸드에 알리기"}</button>
          </div>
        </form>
      )}
      {current.status === "reported" && <small>{current.issuedOn ? `${shortDay(current.issuedOn)} 발행` : "발행"}{current.approvalNo ? ` · 승인번호 ${current.approvalNo}` : ""} · 두고푸드가 홈택스에서 확인하면 '확인 완료'로 바뀌어요.</small>}
      {current.status === "confirmed" && <small>{current.issuedOn ? `${shortDay(current.issuedOn)} 발행 · ` : ""}두고푸드가 확인했어요.</small>}
    </div>
  );
}

/** 대시보드: 입금 완료한 기간 중 세금계산서를 아직 발행하지 않았거나 두고푸드가 확인 중인 것 */
export function GoodsInvoiceTodoCard({ items }: { items: GoodsInvoiceTodoItem[] }) {
  const [done, setDone] = useState<string[]>([]);
  const visible = items.filter((item) => item.goodsInvoice && !done.includes(`${item.cycle}|${item.start}`));
  if (visible.length === 0) return null;
  const waiting = visible.filter((item) => item.goodsInvoice?.status === "waiting").length;
  return (
    <section className="admin-card sup-gi-todo" aria-label="세금계산서 발행할 것">
      <div className="card-heading">
        <Icon3D name="receipt" tone="page" size="sm" className="card-heading-3d" />
        <div>
          <h2>세금계산서 발행할 것{waiting > 0 ? ` ${waiting}건` : ""}</h2>
          <p>두고푸드가 입금한 금액으로 물품 대금 세금계산서를 발행하고 '발행했어요'를 눌러 주세요.</p>
        </div>
      </div>
      <ul>
        {visible.map((item) => (
          <li key={`${item.cycle}|${item.start}`}>
            <div className="sup-gi-todo-head">
              <strong>{formatPeriodLabel(item)} 판매분</strong>
              <span>{item.paidOn ? `${shortDay(item.paidOn)} 입금` : `${formatPayoutLabel(item)} 입금`}</span>
            </div>
            <GoodsInvoiceBox
              invoice={item.goodsInvoice}
              start={item.start}
              cycle={item.cycle}
              compact
              onChange={(next) => { if (next?.status === "confirmed") setDone((current) => [...current, `${item.cycle}|${item.start}`]); }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
