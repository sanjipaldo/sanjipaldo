// 세금계산서 메뉴 공용 칩(발행 칸·거래처 팝업·발행 기록이 같이 씀): 상태(아직 발행 전 · 바로빌 발행 전 · 홈택스 올리기 전 · 발행 완료 · 바로빌 발행 · 취소).
import { taxInvoiceStatusText, type TaxInvoiceStatus } from "@repo/shared/tax-invoice-records";

export function StatusChip({ status, issuedAt, method }: { status: TaxInvoiceStatus | null; issuedAt?: string | null; method?: string | null }) {
  if (!status) return <span className="tix-chip is-none">아직 발행 전</span>;
  return (
    <span className={`tix-chip is-${status}`}>
      {taxInvoiceStatusText(status, method)}{status === "issued" && issuedAt ? ` · ${issuedAt.slice(5).replace("-", ".")}` : ""}
    </span>
  );
}
