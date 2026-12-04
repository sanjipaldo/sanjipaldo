-- 043_baljuora_supplier_ledger.sql — 발주오라 매입처관리대장(매입정산) 기록(2026-12-04 관리자 요청 "정산 처리를 하는데 계속 틀리니까,
-- 발주오라에서도 매입 정산을 하니까 정산서를 공급사한테 발급할 때 발주오라 데이터와 똑같이 맞춰서 — 안 맞을 수 있으니 DB센터에서도 수정할 수 있게").
-- 구조 변경만 합니다: 새 표 1개를 만들고, 기존 표와 기존 데이터는 바꾸지 않습니다(표는 비어 있다가 다음 주문·전체 동기화 때 채워짐).
--
-- baljuora_supplier_ledger: 책갈피(1.19.0)가 발주오라 '매입정산 > 매입처관리대장'(GET merchant/settlements/ledger/supplier/:id)에서 읽은 줄 그대로 1행.
--   supplierBaljuoraId  발주오라 매입처 id · supplierName 발주오라 매입처 이름 · supplierKey 이름 비교 열쇠(띄어쓰기·(주) 등 뺌)
--   entryDate   그 줄이 들어간 날(한국 날짜, 회계코드·일자에서 읽음 — 모르면 NULL)
--   kind        purchase 발주(매입) · cancel 취소 · return 반품 · voucher 전표 · payment 지급 · other 그 밖
--   typeString  발주오라 '구분' 글자 그대로 · purchaseAmount 매입(취소·반품은 마이너스) · paymentAmount 지급 · balance 잔액
--   accountingCode 발주오라 회계코드 · position 그 매입처 장부 안 순서 · jobId 읽은 동기화 작업
-- 매입처·기간마다 끝까지 읽었을 때만 그 기간 줄을 지우고 새로 넣습니다(baljuora_sync_store "supplier_ledger_coverage"에 읽은 기간).

CREATE TABLE IF NOT EXISTS baljuora_supplier_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  supplierBaljuoraId TEXT NOT NULL,
  supplierName TEXT NOT NULL,
  supplierKey TEXT NOT NULL,
  entryDate TEXT,
  kind TEXT NOT NULL,
  typeString TEXT NOT NULL DEFAULT '',
  purchaseAmount INTEGER NOT NULL DEFAULT 0,
  paymentAmount INTEGER NOT NULL DEFAULT 0,
  balance INTEGER,
  accountingCode TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  jobId TEXT,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_baljuora_supplier_ledger_key_date ON baljuora_supplier_ledger (supplierKey, entryDate);
CREATE INDEX IF NOT EXISTS idx_baljuora_supplier_ledger_supplier ON baljuora_supplier_ledger (supplierBaljuoraId, entryDate);
