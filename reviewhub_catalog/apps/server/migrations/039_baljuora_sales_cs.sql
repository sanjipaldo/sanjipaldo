-- 039_baljuora_sales_cs.sql — 발주오라 주문 상품 줄의 취소·반품 금액·주문 상태(2026-11-29 3차, 관리자 신고 "배포 뒤에도 DB센터와 발주오라
-- 취소·반품·실매출·실매입·마진이 다르다 — 동기화가 발주오라 DB를 정확하게 가져와 똑같이").
-- 구조 변경만 합니다: baljuora_sales_lines에 칸 6개를 더하고, 기존 줄의 값은 바꾸지 않습니다(새 칸은 비어 있다가 다음 주문 동기화 때 채워짐).
--
--   orderStatus        주문(order)의 상태(최근 7일 주문 현황: 전량 취소된 상품 줄을 발주오라처럼 주문 상태로 셈)
--   csJson             발주오라 취소·반품·교환 요청(csRequests) 그대로 — 종류·상태·수량·금액·배송비 환불/회수비(JSON, 개인 정보 없음)
--   csSalesAmount      매출 취소/반품(c) = 완료된 요청의 상품 금액 + 배송비 환불 − 회수비(발주오라 주문 관리 화면과 같은 계산)
--   csSalesShipping    그중 배송비(환불 − 회수비)
--   csPurchaseAmount   매입 취소/반품(g)
--   csPurchaseShipping 그중 매입 배송비 — 공급사 정산·거래명세서 배송비에서 뺌
-- 비어 있는(NULL) 줄 = 아직 요청을 읽지 않은 예전 동기화 줄 → 예전 계산(공급가 × 취소·반품 수량)을 씁니다.

ALTER TABLE baljuora_sales_lines ADD COLUMN orderStatus TEXT;
ALTER TABLE baljuora_sales_lines ADD COLUMN csJson TEXT;
ALTER TABLE baljuora_sales_lines ADD COLUMN csSalesAmount INTEGER;
ALTER TABLE baljuora_sales_lines ADD COLUMN csSalesShipping INTEGER;
ALTER TABLE baljuora_sales_lines ADD COLUMN csPurchaseAmount INTEGER;
ALTER TABLE baljuora_sales_lines ADD COLUMN csPurchaseShipping INTEGER;
