// 2026년 11월 매입처 판매 수수료 '발행 완료' 되돌리기(운영 배포 때 1회, 2026-12-06 관리자 요청 "11월 매입건, 내가 잘못해서 발행완료 버튼 눌렀으니,
// 전 단계로 돌려주고"): 관리자가 클로브 발행 요청 뒤 '발행 완료로 표시'를 잘못 눌러 11월 판매 수수료 5건이 12월 6일 발행 완료가 됐습니다.
// 클로브 발행 내역(읽기만 확인, 11.25~12.06 처리분)과 홈택스에서 모은 매출 세금계산서(11.01~12.06)를 보니 그중 4곳(로얄캐네디언·다미·삼정마켓·마고)은
// 11월 판매 수수료 세금계산서가 없었고, 대현에벤에셀은 12월 1일 클로브로 실제 발행돼 있어(승인번호 있음) 그대로 둡니다.
// 되돌리는 것: 그 달 · 매입처 판매 수수료 · 발행 완료 · 승인번호 없음 · 그날 표시 · 아래 사업자등록번호만 → 발행 전(클로브 발행 대기) + 공급사 정산 화면 표시도
// (상태 바꾸기 '발행 전으로'와 같음 — setTaxInvoiceStatus prepared). 그 뒤 다시 발행해 승인번호가 적혔거나 다른 날 다시 표시한 기록은 건드리지 않습니다.
// 서버 기록에는 수만 남깁니다(상호·사업자등록번호·금액 없음).
import { and, eq } from "drizzle-orm";
import { getDb } from "../_core/db";
import { taxInvoiceRecords } from "../db/schema";
import { setTaxInvoiceStatus, taxInvoiceRecordsReady } from "./tax-invoice-records";

export type IssuedRevertSpec = { month: string; markedOn: string; businessNumbers: readonly string[] };

/** 2026-12-06 관리자 요청 — 11월 판매 수수료 중 클로브·홈택스에 발행 내역이 없는 4곳(숫자만) */
export const NOVEMBER_FEE_REVERT: IssuedRevertSpec = {
  month: "2026-11",
  markedOn: "2026-12-06",
  businessNumbers: ["6808803285", "4648101560", "2801402106", "4528703908"]
};

const digits = (value: string | null | undefined) => String(value ?? "").replace(/\D/g, "");

export async function runFeeIssuedRevertTask(spec: IssuedRevertSpec = NOVEMBER_FEE_REVERT) {
  if (!(await taxInvoiceRecordsReady())) return { month: spec.month, skipped: "tax_invoice_records 표 없음" };
  const rows = await getDb().select().from(taxInvoiceRecords).where(and(
    eq(taxInvoiceRecords.side, "purchase"),
    eq(taxInvoiceRecords.kind, "commission"),
    eq(taxInvoiceRecords.month, spec.month),
    eq(taxInvoiceRecords.status, "issued")
  ));
  const wanted = new Set(spec.businessNumbers.map((number) => digits(number)));
  const matched = rows.filter((row) => wanted.has(digits(row.businessNumber)));
  const targets = matched.filter((row) => !row.approvalNumber && row.issuedAt === spec.markedOn);
  const result = {
    month: spec.month,
    issued: rows.length,
    matched: matched.length,
    reverted: 0,
    keptWithApproval: matched.filter((row) => row.approvalNumber).length,
    keptOtherDay: matched.filter((row) => !row.approvalNumber && row.issuedAt !== spec.markedOn).length,
    warnings: 0
  };
  if (targets.length > 0) {
    const done = await setTaxInvoiceStatus({ ids: targets.map((row) => row.id), status: "prepared" }, "운영 배포(관리자 요청)");
    result.reverted = done.updated;
    result.warnings = done.warnings.length;
  }
  console.info(`[tax-invoice] deploy revert ${JSON.stringify(result)}`);
  return result;
}
