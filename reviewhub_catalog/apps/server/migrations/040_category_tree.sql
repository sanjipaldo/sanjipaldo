-- 040_category_tree.sql — DB센터 카테고리를 발주오라와 똑같이(2026-11-30 관리자 요청 "DB센터랑 발주오라랑 카테고리가 한두 개 달라 —
-- 발주오라의 브랜드별 카테고리까지 똑같이 맞추고, 상품도 브랜드별로 들어가는 것까지 똑같이. 한 상품이 국내/해외 건강식품과
-- 브랜드별 두 카테고리에 있을 수 있으니 DB센터에서도 여러 카테고리에 넣되 전체 상품에서는 하나로 보이게").
-- 구조 변경만 합니다: 칸 1개와 새 표 1개를 더하고, 기존 카테고리·상품 값은 바꾸지 않습니다.
--
-- subcategories.parentId  2차 카테고리 아래 3차 카테고리(발주오라 브랜드별 > 국내 건강식품 > 광동365 같은 브랜드).
--                         비어 있으면(NULL) 지금처럼 1차 카테고리(categoryId) 바로 아래 2차입니다. 3차도 categoryId = 맨 위 1차 카테고리 id.
-- product_categories      상품 ↔ 카테고리 여러 개(발주오라 상품의 categoryIds와 같게). subcategoryId가 ''이면 1차 카테고리 자체.
--                         행이 없는 상품은 지금처럼 대표 카테고리(products.categoryId) 하나에만 있습니다.

ALTER TABLE subcategories ADD COLUMN parentId TEXT;
CREATE INDEX IF NOT EXISTS idx_subcategories_parent ON subcategories (parentId);

CREATE TABLE IF NOT EXISTS product_categories (
  productId TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  categoryId TEXT NOT NULL,
  subcategoryId TEXT NOT NULL DEFAULT '',
  sortOrder INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'admin',
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (productId, categoryId, subcategoryId)
);
CREATE INDEX IF NOT EXISTS idx_product_categories_category ON product_categories (categoryId);
CREATE INDEX IF NOT EXISTS idx_product_categories_subcategory ON product_categories (subcategoryId);
