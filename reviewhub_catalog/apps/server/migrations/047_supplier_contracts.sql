-- 047_supplier_contracts.sql — 두고푸드 물품 공급 계약서 전자서명(2026-12-29 관리자 요청 "공급사가 먼저 보고 싶어 하는 물품 공급 계약서 —
-- 판매수수료 · 도매 두 조건 · 공급사 첫 로그인 때 계약서 팝업에서 마우스·글씨로 서명하고 '이 공급사 계약서에 동의하였습니다'를 입력하면 최종 입점").
-- 구조 변경만 합니다: 새 표 1개를 만들고, 기존 표와 기존 데이터는 바꾸지 않습니다.
--
-- supplier_contract_signatures: 공급사가 계약서에 서명한 한 번 = 1행(지우거나 고치지 않고 쌓기만 합니다 — 조건이 바뀌어 다시 서명하면 새 행).
--   supplierId·supplierName  서명한 공급사와 그때 이름 · accountId·accountUsername 서명한 공급사 센터 계정
--   version              계약서 버전(packages/shared/src/supply-contract.ts SUPPLY_CONTRACT_VERSION)
--   contentHash          서명한 계약서 전체 글(조항 + 거래 조건표 + 당사자)의 SHA-256 — 나중에 같은 글인지 확인
--   termsJson            거래 조건(판매수수료형·매입형 · 수수료율 · 정산 주기 · 주 정산 시작 요일 · 수수료 부가세)
--   rowsJson             계약서 [별표] 거래 조건표 글 그대로 · partiesJson 당사자(회사 · 공급사 상호·대표자·사업자등록번호·주소)
--   signerName·signerTitle  서명한 사람 이름·직위 · signatureType draw 직접 그린 서명 · typed 이름 입력 서명
--   signatureImage       직접 그린 서명 그림(PNG data URL) · signatureText 이름 입력 서명 글자
--   agreePhrase          공급사가 직접 입력한 동의 문구 · ip·userAgent 서명한 접속 기록(계약서 제3조에 알림 — 서버 로그에는 남기지 않음)
--   signedAt             서명한 때 · createdAt 행을 만든 때

CREATE TABLE IF NOT EXISTS supplier_contract_signatures (
  id TEXT PRIMARY KEY NOT NULL,
  supplierId TEXT NOT NULL,
  supplierName TEXT NOT NULL,
  accountId TEXT,
  accountUsername TEXT,
  version TEXT NOT NULL,
  contentHash TEXT NOT NULL,
  termsJson TEXT NOT NULL,
  rowsJson TEXT NOT NULL,
  partiesJson TEXT NOT NULL,
  signerName TEXT NOT NULL,
  signerTitle TEXT,
  signatureType TEXT NOT NULL,
  signatureImage TEXT,
  signatureText TEXT,
  agreePhrase TEXT NOT NULL,
  ip TEXT,
  userAgent TEXT,
  signedAt TEXT NOT NULL,
  createdAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supplier_contract_signatures_supplier ON supplier_contract_signatures (supplierId, signedAt);
