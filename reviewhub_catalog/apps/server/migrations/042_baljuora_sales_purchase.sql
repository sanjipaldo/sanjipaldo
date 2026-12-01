-- 042_baljuora_sales_purchase.sql — 발주오라 주문 상품 줄의 발주 시각(2026-12-01 관리자 요청 "발주일 기준으로 주 정산 맞추는 것도 진행해줘").
-- 발주오라 매입처관리대장은 '발주'를 주문한 때가 아니라 발주한 때(발주일자·회계코드)에 적습니다(예: 11월 1일(일) 주문 → 11월 2일(월) 오전 9시 발주).
-- 구조 변경만 합니다: baljuora_sales_lines에 칸 1개를 더하고, 기존 줄의 값은 바꾸지 않습니다(새 칸은 비어 있다가 다음 주문 동기화 때 채워짐).
--
--   purchasedAt  발주 시각(ISO, 발주오라 주문 상품 줄의 purhcasedAt)
--                'none' = 발주오라가 발주 시각 칸을 줬는데 비어 있음(아직 발주 전 — 주문접수)
--                NULL   = 아직 읽지 않은 예전 동기화 줄 → 공급사 정산은 예전처럼 주문일로 셈

ALTER TABLE baljuora_sales_lines ADD COLUMN purchasedAt TEXT;
