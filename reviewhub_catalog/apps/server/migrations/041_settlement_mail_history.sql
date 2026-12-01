-- 041_settlement_mail_history.sql — 정산서 발송내역(2026-12-01 관리자 요청 "메일로 정산서를 보내면 그 내역을 관리자에서 — 몇 월 며칠에
-- 어떤 정산서를 누구에게 보냈는지, 어떻게 보냈는지, 금액은 얼마로 보냈는지 — 누르면 팝업으로, 메뉴 '정산서 발송내역', 검색·날짜 지정").
-- 구조 변경만 합니다: 새 표 1개를 만들고, 기존 표와 기존 데이터는 바꾸지 않습니다.
--
-- settlement_mail_history: 정산일 자동 메일이 공급사에게 메일을 한 통 보낼 때마다(보냄·실패 모두) 1행.
--   mailKind   settlement = 정산서(지급 안내) · fee = 판매 수수료 청구서
--   sentDate   보낸 날(한국 날짜, 날짜 거르기용) · sentAt 보낸 시각(ISO)
--   toEmails   받는 주소(JSON 배열) · fromAddress 보낸 주소
--   amount     정산서 = 입금 예정 금액 합계, 청구서 = 입금 요청 금액
--   periods    정산 기간과 금액(JSON 배열 — 판매 기간 · 판매 대금 · 배송비 · 정산 금액 · 지난 차액 · 입금 예정 금액 · 입금 예정일)
--   details    청구서 계산(판매 금액 · 반품 · 수수료율 · 부가세)·판매 요약·다운로드 링크 만료일 등(JSON)
--   sendTrigger cron = 아침 8시 자동 · admin = 관리자가 보냄(sentBy) · resend 1 = 다시 보냄 · legacy 1 = 이 표 전에 보낸 메일(내용 없음)
--   html/text  보낸 메일 내용 그대로(관리자 팝업에서 봄)

CREATE TABLE IF NOT EXISTS settlement_mail_history (
  id TEXT PRIMARY KEY NOT NULL,
  sentAt TEXT NOT NULL,
  sentDate TEXT NOT NULL,
  mailKind TEXT NOT NULL,
  supplierName TEXT NOT NULL,
  supplierId TEXT,
  toEmails TEXT NOT NULL DEFAULT '[]',
  fromAddress TEXT,
  subject TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL DEFAULT 0,
  periods TEXT NOT NULL DEFAULT '[]',
  details TEXT NOT NULL DEFAULT '{}',
  attachments TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  error TEXT,
  sendTrigger TEXT NOT NULL,
  sentBy TEXT,
  transport TEXT,
  resend INTEGER NOT NULL DEFAULT 0,
  legacy INTEGER NOT NULL DEFAULT 0,
  html TEXT,
  text TEXT,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_settlement_mail_history_sent ON settlement_mail_history (sentAt);
CREATE INDEX IF NOT EXISTS idx_settlement_mail_history_date ON settlement_mail_history (sentDate, sentAt);
CREATE INDEX IF NOT EXISTS idx_settlement_mail_history_supplier ON settlement_mail_history (supplierName, sentAt);
