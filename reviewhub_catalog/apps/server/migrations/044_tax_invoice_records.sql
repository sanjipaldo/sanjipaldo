-- 044_tax_invoice_records.sql — 세금계산서 발행 기록(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 메뉴 — 위에 매출처·매입처,
-- 버튼을 누르면 발행, 기록이 보이고, 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에").
-- 구조 변경만 합니다: 새 표 1개를 만들고, 기존 표와 기존 데이터는 바꾸지 않습니다.
--
-- tax_invoice_records: 거래처 한 곳 · 한 달 · 한 종류 = 1행(같은 버튼을 다시 누르면 아직 발행 전인 줄은 고쳐 쓰고, 발행 완료한 줄은 건드리지 않음).
--   side         sales = 매출처(셀러)에게 보내는 것 · purchase = 매입처(공급사)에게 보내는 판매 수수료
--   kind         taxable = 세금계산서(과세) · exempt = 계산서(면세) · commission = 판매 수수료 세금계산서
--   month        거래 월(YYYY-MM) · writeDate 작성일자(YYYYMMDD, 그 달 말일)
--   partnerKey   매출처 id(발주오라) 또는 공급사 이름 · partnerName 상호 · businessNumber 사업자등록번호(숫자) · ceoName · email
--   receiptType  01 영수 · 02 청구
--   supplyAmount 공급가액 · taxAmount 세액 · totalAmount 합계 · itemSummary 품목 요약
--   status       prepared = 홈택스에 올리기 전(엑셀 만듦) · issued = 발행 완료 · cancelled = 취소
--   method       hometax_file = 홈택스 일괄발급 엑셀(지금) · api = 전자세금계산서 대행사(나중)
--   batchId      같은 버튼 한 번에 만든 묶음 · fileName 엑셀 이름 · payload 홈택스 칸을 다시 만들 내용(JSON)
--   issuedAt     발행 완료 날짜(YYYY-MM-DD) · approvalNumber 국세청 승인번호(대행사 연결 뒤) · note 메모

CREATE TABLE IF NOT EXISTS tax_invoice_records (
  id TEXT PRIMARY KEY NOT NULL,
  batchId TEXT NOT NULL,
  side TEXT NOT NULL,
  kind TEXT NOT NULL,
  month TEXT NOT NULL,
  partnerKey TEXT NOT NULL,
  partnerName TEXT NOT NULL,
  businessNumber TEXT,
  ceoName TEXT,
  email TEXT,
  writeDate TEXT,
  receiptType TEXT,
  supplyAmount INTEGER NOT NULL DEFAULT 0,
  taxAmount INTEGER NOT NULL DEFAULT 0,
  totalAmount INTEGER NOT NULL DEFAULT 0,
  itemSummary TEXT,
  status TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'hometax_file',
  fileName TEXT,
  payload TEXT,
  issuedAt TEXT,
  approvalNumber TEXT,
  note TEXT,
  createdAt TEXT NOT NULL,
  createdBy TEXT,
  updatedAt TEXT NOT NULL,
  updatedBy TEXT
);

CREATE INDEX IF NOT EXISTS idx_tax_invoice_records_month ON tax_invoice_records (month, side, kind);
CREATE INDEX IF NOT EXISTS idx_tax_invoice_records_partner ON tax_invoice_records (side, kind, month, partnerKey);
CREATE INDEX IF NOT EXISTS idx_tax_invoice_records_batch ON tax_invoice_records (batchId);
