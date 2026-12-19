-- 046_seller_members.sql — 위탁셀러 카카오 1초 회원가입 · 키워드 분석(2026-12-19 관리자 요청 "가격은 로그인한 사람만, 키워드 분석 툴도
-- 로그인한 사람만 · 1초 회원가입 · 마스터 대시보드에서 위탁셀러 회원 관리 · 가입한 DB를 두고푸드 홍보에 쓰고 싶다").
-- 구조 변경만 합니다: 새 표 4개를 만들고, 기존 표와 기존 데이터는 바꾸지 않습니다.
--
-- seller_members: 위탁셀러 회원 1명 = 1행(관리자·공급사 계정(user 표)과 따로 — 관리자 로그인(Better Auth)은 그대로).
--   provider·providerId  가입 경로(kakao)와 그 서비스의 회원 번호(같은 카카오 계정은 한 회원)
--   nickname·name·email·phone·gender·ageRange·birthyear·profileImage  카카오가 동의를 받아 넘겨 준 값만(없으면 비어 있음)
--   status               active 이용 중 · blocked 관리자가 막음 · withdrawn 탈퇴(개인 정보 칸은 지움)
--   termsAgreedAt·privacyAgreedAt  [필수] 이용약관·개인정보 수집·이용 동의 시각(비어 있으면 가입 마무리 전)
--   marketingAgreed·marketingAgreedAt·marketingWithdrawnAt  [선택] 마케팅 정보 수신(카카오톡·문자·이메일) 동의와 철회 시각
--   channelRelation·channelCheckedAt  두고푸드 카카오톡 채널 친구 관계(ADDED·BLOCKED·NONE, 확인할 수 있을 때만)
--   memo                 관리자 메모 · loginCount·lastLoginAt 로그인 횟수·마지막 로그인 · keywordCount·lastKeywordAt 키워드 분석 횟수
-- seller_sessions: 로그인 1번 = 1행. id = 브라우저 쿠키 값(무작위)의 SHA-256(쿠키 값 자체는 저장하지 않음), expiresAt 지나면 끝.
-- keyword_analyses: 키워드 분석 결과 저장(같은 검색어는 정한 시간 동안 네이버에 다시 묻지 않음). keyword = 띄어쓰기 뺀 검색어.
-- keyword_search_logs: 누가 어떤 검색어를 분석했는지(하루 한도·관리자 통계). memberId 비어 있으면 관리자.

CREATE TABLE IF NOT EXISTS seller_members (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  providerId TEXT NOT NULL,
  nickname TEXT,
  name TEXT,
  email TEXT,
  phone TEXT,
  gender TEXT,
  ageRange TEXT,
  birthyear TEXT,
  profileImage TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  termsAgreedAt TEXT,
  privacyAgreedAt TEXT,
  marketingAgreed INTEGER NOT NULL DEFAULT 0,
  marketingAgreedAt TEXT,
  marketingWithdrawnAt TEXT,
  channelRelation TEXT,
  channelCheckedAt TEXT,
  memo TEXT,
  loginCount INTEGER NOT NULL DEFAULT 0,
  lastLoginAt TEXT,
  keywordCount INTEGER NOT NULL DEFAULT 0,
  lastKeywordAt TEXT,
  withdrawnAt TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_seller_members_provider ON seller_members (provider, providerId);
CREATE INDEX IF NOT EXISTS idx_seller_members_created ON seller_members (createdAt);

CREATE TABLE IF NOT EXISTS seller_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  memberId TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  lastSeenAt TEXT
);

CREATE INDEX IF NOT EXISTS idx_seller_sessions_member ON seller_sessions (memberId);

CREATE TABLE IF NOT EXISTS keyword_analyses (
  keyword TEXT PRIMARY KEY NOT NULL,
  payload TEXT NOT NULL,
  fetchedAt TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS keyword_search_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memberId TEXT,
  keyword TEXT NOT NULL,
  fresh INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_keyword_search_logs_member ON keyword_search_logs (memberId, createdAt);
CREATE INDEX IF NOT EXISTS idx_keyword_search_logs_created ON keyword_search_logs (createdAt);
