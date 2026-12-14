-- 045_purchase_reconcile.sql — 통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서 대조(2026-12-14 관리자 요청 "공급사에 돈을 보내면 공급사가 세금계산서를
-- 발행해 줘야 하는데 깜빡하는 경우가 있어 — 통장에서 출금할 때마다 그 거래의 세금계산서를 받았는지 DB센터에서 대조").
-- 구조 변경만 합니다: 새 표 2개를 만들고, 기존 표와 기존 데이터는 바꾸지 않습니다.
--
-- bank_transactions: 바로빌 계좌조회(GetPeriodBankAccountTransLog)로 가져온 통장 출금 1건 = 1행(지금은 출금만 가져옴).
--   id           계좌 열쇠|입출금내역 키(TransRefKey) — 바로빌이 '계좌번호 + TransRefKey'로 중복을 가르라고 한 것(계좌번호 대신 열쇠)
--   env          test = 바로빌 시험 서버 · live = 운영 서버(시험 자료가 운영 대조에 섞이지 않게)
--   accountKey   계좌번호(숫자)의 SHA-256 앞 16자리 — 계좌를 가르기만 하고 계좌번호 전체는 저장하지 않음
--   accountTail  계좌번호 끝 4자리(화면 표시용) · bankName 은행 이름
--   direction    out = 출금 · in = 입금 · other = 기타
--   amount       출금액(원) · balance 거래 뒤 잔액 · transAt 거래 일시(한국 시각 'YYYY-MM-DDTHH:MM:SS') · transDate 거래일
--   transType · office · remark1 · remark2 · memo  은행이 주는 거래 구분·취급점·비고(받는 분 이름이 여기 들어옴)·메모
--   decision     관리자가 정한 것: NULL = 저절로 대조 · ignore = 공급사 지급 아님 · supplier = 이 공급사(+ decisionRefs 정산 기록 열쇠 JSON 배열)
-- purchase_tax_invoices: 바로빌 홈택스 매입매출 조회(GetPeriodTaxInvoicePurchaseListEx)로 가져온 매입 세금계산서·계산서 1장 = 1행.
--   ntsSendKey   국세청 승인번호(고유) · taxType 1 과세 · 2 영세 · 3 면세(계산서) · modifyCode 0 = 수정세금계산서 아님
--   writeDate    작성일자 · issueDate 발급일 · sendDate 국세청 전송일(모두 YYYY-MM-DD)
--   invoicerCorpNum 공급자(공급사) 사업자번호(숫자) · invoicerName 상호 · invoicerCeo 대표자
--   supplyAmount 공급가액 · taxAmount 세액 · totalAmount 합계 · itemName 첫 품목 이름 · lateIssue 1 = 지연발급

CREATE TABLE IF NOT EXISTS bank_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  env TEXT NOT NULL,
  accountKey TEXT NOT NULL,
  accountTail TEXT NOT NULL,
  bankName TEXT,
  transRefKey TEXT NOT NULL,
  direction TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  balance INTEGER,
  transAt TEXT NOT NULL,
  transDate TEXT NOT NULL,
  transType TEXT,
  office TEXT,
  remark1 TEXT,
  remark2 TEXT,
  memo TEXT,
  decision TEXT,
  decisionSupplier TEXT,
  decisionRefs TEXT,
  decisionBy TEXT,
  decisionAt TEXT,
  importedAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_date ON bank_transactions (env, transDate);

CREATE TABLE IF NOT EXISTS purchase_tax_invoices (
  ntsSendKey TEXT PRIMARY KEY NOT NULL,
  env TEXT NOT NULL,
  taxType INTEGER NOT NULL DEFAULT 1,
  modifyCode TEXT,
  purposeType INTEGER,
  writeDate TEXT NOT NULL,
  issueDate TEXT,
  sendDate TEXT,
  invoicerCorpNum TEXT NOT NULL,
  invoicerName TEXT,
  invoicerCeo TEXT,
  supplyAmount INTEGER NOT NULL DEFAULT 0,
  taxAmount INTEGER NOT NULL DEFAULT 0,
  totalAmount INTEGER NOT NULL DEFAULT 0,
  itemName TEXT,
  lateIssue INTEGER,
  importedAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_tax_invoices_write ON purchase_tax_invoices (env, writeDate);
CREATE INDEX IF NOT EXISTS idx_purchase_tax_invoices_corp ON purchase_tax_invoices (env, invoicerCorpNum);
