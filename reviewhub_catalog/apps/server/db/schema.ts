import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("emailVerified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull(),
  role: text("role").default("user"),
  username: text("username").unique(),
  displayUsername: text("displayUsername")
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: integer("expiresAt", { mode: "timestamp" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" })
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: integer("accessTokenExpiresAt", { mode: "timestamp" }),
  refreshTokenExpiresAt: integer("refreshTokenExpiresAt", { mode: "timestamp" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull()
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expiresAt", { mode: "timestamp" }).notNull(),
  createdAt: integer("createdAt", { mode: "timestamp" }),
  updatedAt: integer("updatedAt", { mode: "timestamp" })
});

export const todos = sqliteTable(
  "todos",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId").notNull(),
    title: text("title").notNull(),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_todos_userId").on(table.userId)]
);

export const storageFiles = sqliteTable(
  "storage_files",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId"),
    gatewayFileId: text("gatewayFileId"),
    fileName: text("fileName").notNull(),
    fileSuffix: text("fileSuffix").notNull(),
    contentType: text("contentType").notNull().default("application/octet-stream"),
    fileSize: integer("fileSize").notNull(),
    objectKey: text("objectKey").notNull(),
    path: text("path").notNull(),
    downloadUrl: text("downloadUrl").notNull(),
    status: text("status", { enum: ["pending", "uploaded", "failed", "deleted"] }).notNull().default("pending"),
    errorMessage: text("errorMessage"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_storage_files_userId").on(table.userId),
    index("idx_storage_files_objectKey").on(table.objectKey),
    index("idx_storage_files_status").on(table.status)
  ]
);

export const aiBusinessScenes = sqliteTable(
  "ai_business_scenes",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sceneKey: text("scene_key").notNull().unique(),
    name: text("name").notNull(),
    description: text("description"),
    definition: text("definition").notNull().default("{}"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_ai_business_scenes_scene_key").on(table.sceneKey)]
);

export const categories = sqliteTable(
  "categories",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    shippingType: text("shippingType", { enum: ["domestic", "overseas"] }).notNull(),
    sortOrder: integer("sortOrder").notNull().default(0),
    isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_categories_shipping_type").on(table.shippingType)]
);

// 2차·3차 카테고리(migration 035, 3차는 040): 1차 카테고리(categoryId) 아래 카테고리. 발주오라 상품 카테고리 트리(1차 > 2차 > 3차,
// 브랜드별 > 국내 건강식품 > 광동365 같은 브랜드)와 똑같이 둡니다. parentId 비어 있음 = 1차 바로 아래 2차, 있음 = 그 2차 아래 3차
// (3차도 categoryId는 맨 위 1차 id). 상품은 product_categories(040)로 여러 카테고리에 넣고, 대표 카테고리는 products.categoryId(1차)입니다.
function subcategoryBaseColumns() {
  return {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    categoryId: text("categoryId").notNull(),
    name: text("name").notNull(),
    sortOrder: integer("sortOrder").notNull().default(0),
    isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  };
}
export const subcategories = sqliteTable(
  "subcategories",
  { ...subcategoryBaseColumns(), parentId: text("parentId") },
  (table) => [index("idx_subcategories_category").on(table.categoryId), index("idx_subcategories_parent").on(table.parentId)]
);
// migration 040 전 DB(운영 DB를 같이 쓰는 미리보기)용: parentId 칸 없이 읽고 씁니다(drizzle은 INSERT·SELECT에 표의 모든 칸을 넣음).
export const subcategoriesBefore040 = sqliteTable("subcategories", subcategoryBaseColumns());

// 상품 ↔ 카테고리 여러 개(migration 040, 2026-11-30 관리자 요청 "한 상품이 국내/해외 건강식품과 브랜드별 두 카테고리에 있을 수 있게,
// 전체 상품에서는 하나로"). 발주오라 상품의 categoryIds와 같게 둡니다. subcategoryId '' = 1차 카테고리 자체.
// 행이 없는 상품 = 예전처럼 대표 카테고리(products.categoryId) 하나에만 있음.
export const productCategories = sqliteTable(
  "product_categories",
  {
    productId: text("productId").notNull().references(() => products.id, { onDelete: "cascade" }),
    categoryId: text("categoryId").notNull(),
    subcategoryId: text("subcategoryId").notNull().default(""),
    sortOrder: integer("sortOrder").notNull().default(0),
    source: text("source").notNull().default("admin"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.categoryId, table.subcategoryId] }),
    index("idx_product_categories_category").on(table.categoryId),
    index("idx_product_categories_subcategory").on(table.subcategoryId)
  ]
);

export const shippingPolicies = sqliteTable(
  "shipping_policies",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    shippingType: text("shippingType", { enum: ["domestic", "overseas"] }).notNull(),
    courier: text("courier"),
    fee: integer("fee").notNull().default(0),
    feeLabel: text("feeLabel").notNull().default("무료배송"),
    freeShippingThreshold: integer("freeShippingThreshold"),
    // 배송비 유형: free 무료 · paid 유료 · conditional 조건부 무료(freeShippingThreshold 이상 무료)
    feeType: text("feeType", { enum: ["free", "paid", "conditional"] }).notNull().default("free"),
    // 유료 배송비 부과 방식: order 주문당 고정 · quantity 수량별 · weight 무게별(kg당)
    feeBasis: text("feeBasis", { enum: ["order", "quantity", "weight"] }).notNull().default("order"),
    // 발주오라와 같은 배송비 유형(migration 025): fixed 고정 · free 무료 · amount 금액별 · quantity 수량별 · unit 단위별
    // 비어 있으면 예전 방식(feeType·feeBasis)으로 만든 정책입니다.
    rateType: text("rateType", { enum: ["fixed", "free", "amount", "quantity", "unit"] }),
    // 금액별·수량별·단위별 구간(JSON): { tiers: [{ upTo, fee }], last: { fee, repeat } }
    rateTiers: text("rateTiers"),
    // 단위별 배송비의 단위(개·kg 등)
    unitLabel: text("unitLabel"),
    // 배송비무료: 이 정책 상품이 포함된 주문은 배송비 전체를 무료 처리
    freeWholeOrder: integer("freeWholeOrder", { mode: "boolean" }).notNull().default(false),
    // 배송비 코드(영문·숫자, 비우면 자동 부여)
    policyCode: text("policyCode"),
    jejuExtraFee: integer("jejuExtraFee").notNull().default(0),
    islandExtraFee: integer("islandExtraFee").notNull().default(0),
    returnFee: integer("returnFee"),
    exchangeFee: integer("exchangeFee"),
    description: text("description"),
    isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
    sortOrder: integer("sortOrder").notNull().default(0),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_shipping_policies_active").on(table.isActive, table.sortOrder)]
);

export const suppliers = sqliteTable(
  "suppliers",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    businessNumber: text("businessNumber"),
    representative: text("representative"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    memo: text("memo"),
    isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    uniqueIndex("idx_suppliers_name").on(table.name),
    index("idx_suppliers_active").on(table.isActive, table.name)
  ]
);

export const products = sqliteTable(
  "products",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    productCode: text("productCode"),
    name: text("name").notNull(),
    imageUrl: text("imageUrl"),
    origin: text("origin"),
    supplierName: text("supplierName"),
    costPrice: integer("costPrice").notNull().default(0),
    aPrice: integer("aPrice").notNull().default(0),
    generalPrice: integer("generalPrice").notNull().default(0),
    salePrice: integer("salePrice"),
    salePriceMode: text("salePriceMode", { enum: ["autonomous", "fixed"] }).notNull().default("autonomous"),
    saleStartMonth: integer("saleStartMonth"),
    saleEndMonth: integer("saleEndMonth"),
    isAlwaysOnSale: integer("isAlwaysOnSale", { mode: "boolean" }).notNull().default(false),
    shippingFee: text("shippingFee").notNull().default("무료"),
    releaseInfo: text("releaseInfo"),
    notes: text("notes"),
    optionsInfo: text("optionsInfo"),
    packaging: text("packaging"),
    courier: text("courier"),
    shippingPolicyId: text("shippingPolicyId").references(() => shippingPolicies.id),
    shippingType: text("shippingType", { enum: ["domestic", "overseas"] }).notNull(),
    categoryId: text("categoryId")
      .notNull()
      .references(() => categories.id),
    displayOrder: integer("displayOrder").notNull().default(1000000),
    isVisible: integer("isVisible", { mode: "boolean" }).notNull().default(true),
    isSoldOut: integer("isSoldOut", { mode: "boolean" }).notNull().default(false),
    // migration 028: 관리자가 직접 지정한 "시즌종료"(판매기간과 상관없이 시즌 종료로 표시)
    isSeasonEnded: integer("isSeasonEnded", { mode: "boolean" }).notNull().default(false),
    deletedAt: text("deletedAt"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_products_category").on(table.categoryId),
    uniqueIndex("idx_products_product_code").on(table.productCode),
    index("idx_products_shipping_type").on(table.shippingType),
    index("idx_products_display_order").on(table.displayOrder),
    index("idx_products_visible").on(table.isVisible)
  ]
);

// 발주오라 상품 등록 화면과 같은 상품 정보 칸(migration 037, 상품 1개당 1행). 원산지·택배사·배송유형·품절·노출은 products 칸을 씁니다.
// isTaxable null = 자동(건강식품 카테고리 과세, 그 밖 비과세). certificationKinds = JSON 배열.
export const productExtras = sqliteTable("product_extras", {
  productId: text("productId")
    .primaryKey()
    .references(() => products.id, { onDelete: "cascade" }),
  isTaxable: integer("isTaxable", { mode: "boolean" }),
  managementCode: text("managementCode"),
  barcode: text("barcode"),
  contentAmount: real("contentAmount"),
  contentUnit: text("contentUnit"),
  contentCount: integer("contentCount"),
  contentBasis: text("contentBasis"),
  purchaseName: text("purchaseName"),
  purchaseQuantity: integer("purchaseQuantity"),
  shippingUnitType: text("shippingUnitType"),
  shippingUnitValue: real("shippingUnitValue"),
  purchaseDeadline: text("purchaseDeadline"),
  certificationKinds: text("certificationKinds"),
  summary: text("summary"),
  shippingLocation: text("shippingLocation"),
  manufacturingDate: text("manufacturingDate"),
  expirationDate: text("expirationDate"),
  taxonomyItemId: text("taxonomyItemId"),
  taxonomyName: text("taxonomyName"),
  updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
});

export const productOptions = sqliteTable(
  "product_options",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    productId: text("productId")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    costPrice: integer("costPrice").notNull().default(0),
    aPrice: integer("aPrice").notNull().default(0),
    generalPrice: integer("generalPrice").notNull().default(0),
    salePrice: integer("salePrice"),
    salePriceMode: text("salePriceMode", { enum: ["autonomous", "fixed"] }).notNull().default("autonomous"),
    isSoldOut: integer("isSoldOut", { mode: "boolean" }).notNull().default(false),
    sortOrder: integer("sortOrder").notNull().default(0),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_product_options_product").on(table.productId),
    index("idx_product_options_sort").on(table.productId, table.sortOrder)
  ]
);

export const productGroups = sqliteTable(
  "product_groups",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    imageUrl: text("imageUrl"),
    categoryId: text("categoryId").references(() => categories.id),
    description: text("description"),
    // migration 033: 옵션 묶음 팝업의 배송 안내 문구와 상세페이지·사진 자료 링크
    shippingNote: text("shippingNote"),
    materialsUrl: text("materialsUrl"),
    displayOrder: integer("displayOrder").notNull().default(1000000),
    isVisible: integer("isVisible", { mode: "boolean" }).notNull().default(true),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_product_groups_category").on(table.categoryId),
    index("idx_product_groups_order").on(table.displayOrder, table.updatedAt)
  ]
);

export const productGroupItems = sqliteTable(
  "product_group_items",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    groupId: text("groupId")
      .notNull()
      .references(() => productGroups.id, { onDelete: "cascade" }),
    productId: text("productId")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sortOrder: integer("sortOrder").notNull().default(0),
    // migration 033: 팝업 옵션표에 보일 옵션 이름(비우면 상품명에서 자동으로 줄임)
    optionLabel: text("optionLabel"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_product_group_items_group").on(table.groupId, table.sortOrder),
    index("idx_product_group_items_product").on(table.productId),
    uniqueIndex("idx_product_group_items_unique").on(table.groupId, table.productId)
  ]
);

export const notices = sqliteTable("notices", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  title: text("title").notNull(),
  content: text("content").notNull(),
  imageUrl: text("imageUrl"),
  youtubeUrl: text("youtubeUrl"),
  isPinned: integer("isPinned", { mode: "boolean" }).notNull().default(false),
  isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
  createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
});

export const priceHistories = sqliteTable(
  "price_histories",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    productId: text("productId").notNull(),
    productName: text("productName").notNull(),
    optionId: text("optionId"),
    optionName: text("optionName"),
    field: text("field", { enum: ["costPrice", "aPrice", "generalPrice", "salePrice"] }).notNull(),
    oldPrice: integer("oldPrice").notNull(),
    newPrice: integer("newPrice").notNull(),
    changedBy: text("changedBy").notNull(),
    changedAt: text("changedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_price_histories_changed_at").on(table.changedAt),
    // migration 033: 옵션 팝업의 상품별 가격 흐름 조회
    index("idx_price_histories_product").on(table.productId, table.changedAt)
  ]
);

export const catalogActivityLogs = sqliteTable(
  "catalog_activity_logs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    productId: text("productId").notNull(),
    productName: text("productName").notNull(),
    optionId: text("optionId"),
    optionName: text("optionName"),
    eventType: text("eventType", { enum: ["new_product", "sold_out", "restocked"] }).notNull(),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_catalog_activity_created_at").on(table.createdAt),
    index("idx_catalog_activity_event_type").on(table.eventType)
  ]
);

export const sourcingRequests = sqliteTable(
  "sourcing_requests",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    productName: text("productName").notNull(),
    desiredPrice: text("desiredPrice"),
    referenceUrl: text("referenceUrl"),
    requesterName: text("requesterName").notNull(),
    contact: text("contact").notNull(),
    details: text("details"),
    status: text("status", { enum: ["received", "reviewing", "completed"] }).notNull().default("received"),
    // sourcing = 소싱해주세요 요청, partner = 농가·수산·브랜드사 입점 신청
    requestType: text("requestType", { enum: ["sourcing", "partner"] }).notNull().default("sourcing"),
    companyName: text("companyName"),
    email: text("email"),
    businessType: text("businessType"),
    // 입점 신청 자동 안내 메일: sent | failed | skipped
    emailStatus: text("emailStatus"),
    emailSentAt: text("emailSentAt"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_sourcing_requests_status").on(table.status), index("idx_sourcing_requests_type").on(table.requestType, table.createdAt)]
);

export const contentSettings = sqliteTable("content_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
});

export const externalProductLinks = sqliteTable(
  "external_product_links",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    provider: text("provider").notNull(),
    externalProductId: text("externalProductId").notNull(),
    externalProductCode: text("externalProductCode").notNull(),
    productId: text("productId").notNull().references(() => products.id, { onDelete: "cascade" }),
    externalUpdatedAt: text("externalUpdatedAt"),
    lastPulledAt: text("lastPulledAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    lastPushedAt: text("lastPushedAt"),
    syncStatus: text("syncStatus", { enum: ["imported", "pending", "succeeded", "failed", "blocked", "conflict"] }).notNull().default("imported"),
    sourceHash: text("sourceHash"),
    rawSnapshot: text("rawSnapshot"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    uniqueIndex("idx_external_product_links_provider_id").on(table.provider, table.externalProductId),
    uniqueIndex("idx_external_product_links_provider_code").on(table.provider, table.externalProductCode),
    index("idx_external_product_links_product").on(table.productId),
    index("idx_external_product_links_status").on(table.syncStatus)
  ]
);

export const productSyncOutbox = sqliteTable(
  "product_sync_outbox",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    provider: text("provider").notNull(),
    productId: text("productId").notNull().references(() => products.id, { onDelete: "cascade" }),
    action: text("action", { enum: ["create", "update", "price", "visibility", "soldout", "delete", "image"] }).notNull(),
    payload: text("payload").notNull(),
    status: text("status", { enum: ["pending", "processing", "succeeded", "failed", "blocked"] }).notNull().default("blocked"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("lastError"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    processedAt: text("processedAt")
  },
  (table) => [index("idx_product_sync_outbox_status").on(table.status, table.createdAt)]
);

export const salesDailySuppliers = sqliteTable(
  "sales_daily_suppliers",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    saleDate: text("saleDate").notNull(),
    supplierName: text("supplierName").notNull(),
    revenue: integer("revenue").notNull().default(0),
    cost: integer("cost").notNull().default(0),
    orderCount: integer("orderCount").notNull().default(0),
    source: text("source").notNull().default("baljuora"),
    sourceUpdatedAt: text("sourceUpdatedAt"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    uniqueIndex("idx_sales_daily_supplier_date").on(table.saleDate, table.supplierName),
    index("idx_sales_daily_date").on(table.saleDate)
  ]
);

export const syncRuns = sqliteTable(
  "sync_runs",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    provider: text("provider").notNull(),
    direction: text("direction", { enum: ["pull", "push"] }).notNull(),
    trigger: text("trigger").notNull(),
    total: integer("total").notNull().default(0),
    createdCount: integer("createdCount").notNull().default(0),
    updatedCount: integer("updatedCount").notNull().default(0),
    skippedCount: integer("skippedCount").notNull().default(0),
    failedCount: integer("failedCount").notNull().default(0),
    conflictCount: integer("conflictCount").notNull().default(0),
    status: text("status", { enum: ["running", "completed", "failed", "blocked"] }).notNull().default("running"),
    checkpoint: text("checkpoint"),
    errorMessage: text("errorMessage"),
    startedAt: text("startedAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    finishedAt: text("finishedAt")
  },
  (table) => [index("idx_sync_runs_provider_started").on(table.provider, table.startedAt)]
);

export type Todo = typeof todos.$inferSelect;
export type NewTodo = typeof todos.$inferInsert;
export type StorageFile = typeof storageFiles.$inferSelect;
export type NewStorageFile = typeof storageFiles.$inferInsert;
export type AiBusinessScene = typeof aiBusinessScenes.$inferSelect;
export type NewAiBusinessScene = typeof aiBusinessScenes.$inferInsert;
export type Category = typeof categories.$inferSelect;
export type ShippingPolicy = typeof shippingPolicies.$inferSelect;
export type Supplier = typeof suppliers.$inferSelect;
export type Product = typeof products.$inferSelect;
export type ProductOption = typeof productOptions.$inferSelect;
export type ProductGroup = typeof productGroups.$inferSelect;
export type ProductGroupItem = typeof productGroupItems.$inferSelect;
export type Notice = typeof notices.$inferSelect;
export type PriceHistory = typeof priceHistories.$inferSelect;
export type CatalogActivityLog = typeof catalogActivityLogs.$inferSelect;
// 농수산물 백과사전 기기 옮기기 코드(migration 031): 코드 → 내 후보·체크리스트 JSON(개인정보 없음)
export const encyclopediaSaves = sqliteTable("encyclopedia_saves", {
  code: text("code").primaryKey(),
  payload: text("payload").notNull(),
  createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
});
// 입점 신청(공급사) 진행 단계·계약 조건(migration 030). requestId = sourcing_requests.id(requestType partner)
export const partnerDeals = sqliteTable(
  "partner_deals",
  {
    requestId: text("requestId").primaryKey(),
    stage: text("stage", { enum: ["received", "contacted", "negotiating", "contracted", "declined"] }).notNull().default("received"),
    contractType: text("contractType", { enum: ["commission", "wholesale", "other"] }),
    commissionRate: real("commissionRate"),
    contractMemo: text("contractMemo"),
    contactedAt: text("contactedAt"),
    closedAt: text("closedAt"),
    // 단계 변경 기록 JSON 배열: [{ at, stage, contractType, commissionRate, memo }]
    history: text("history"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_partner_deals_stage").on(table.stage, table.updatedAt)]
);

export type SourcingRequest = typeof sourcingRequests.$inferSelect;
export type ExternalProductLink = typeof externalProductLinks.$inferSelect;
// 발주오라 오픈 API 연결 설정(provider당 1행). 비밀번호는 저장하지 않고, API 키는 암호문만 보관합니다.
export const integrationConnections = sqliteTable("integration_connections", {
  provider: text("provider").primaryKey(),
  mallId: text("mallId"),
  username: text("username"),
  apiBaseUrl: text("apiBaseUrl"),
  apiKeyCipher: text("apiKeyCipher"),
  apiKeyLast4: text("apiKeyLast4"),
  status: text("status", { enum: ["not_configured", "key_registered", "connected", "failed"] }).notNull().default("not_configured"),
  lastVerifiedAt: text("lastVerifiedAt"),
  lastError: text("lastError"),
  autoPush: integer("autoPush", { mode: "boolean" }).notNull().default(false),
  autoPull: integer("autoPull", { mode: "boolean" }).notNull().default(false),
  updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
});

export type ProductSyncOutbox = typeof productSyncOutbox.$inferSelect;
export type SyncRun = typeof syncRuns.$inferSelect;

// 발주오라 수동 동기화(migration 034). 작업 코드는 SHA-256(codeHash)만 저장합니다.
export const baljuoraSyncJobs = sqliteTable(
  "baljuora_sync_jobs",
  {
    id: text("id").primaryKey(),
    codeHash: text("codeHash").notNull(),
    type: text("type", { enum: ["compare", "push", "sales"] }).notNull(),
    status: text("status", { enum: ["waiting", "running", "done", "failed", "expired", "cancelled"] }).notNull().default("waiting"),
    plan: text("plan").notNull(),
    progress: text("progress"),
    summary: text("summary"),
    results: text("results"),
    diagnostics: text("diagnostics"),
    createdBy: text("createdBy"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    startedAt: text("startedAt"),
    finishedAt: text("finishedAt"),
    expiresAt: text("expiresAt").notNull()
  },
  (table) => [
    uniqueIndex("idx_baljuora_sync_jobs_code").on(table.codeHash),
    index("idx_baljuora_sync_jobs_created").on(table.createdAt)
  ]
);
// 동기화 설정·마지막 비교 결과(공개 단가표에 나가지 않는 저장소)
export const baljuoraSyncStore = sqliteTable("baljuora_sync_store", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
});
export type BaljuoraSyncJob = typeof baljuoraSyncJobs.$inferSelect;

// 공급사 센터(migration 032). 공급사 로그인 계정: 로그인 자체는 user/account(better-auth),
// 여기에는 어느 공급사(suppliers.id) 계정인지와 정산 설정(수수료율 %, 정산 주기)만 둡니다. 공급사마다 1개.
export const supplierAccounts = sqliteTable("supplier_accounts", {
  id: text("id").primaryKey(),
  supplierId: text("supplierId").notNull().unique().references(() => suppliers.id, { onDelete: "cascade" }),
  userId: text("userId").notNull().unique().references(() => user.id, { onDelete: "cascade" }),
  username: text("username").notNull().unique(),
  isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
  commissionRate: real("commissionRate").notNull().default(10),
  // 지급 주기(2026-11-26 "daily" 매일 정산 추가 — 칸은 TEXT라 마이그레이션 없음)
  settlementCycle: text("settlementCycle", { enum: ["monthly", "weekly", "daily"] }).notNull().default("monthly"),
  lastLoginAt: text("lastLoginAt"),
  createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
});

// 공급사가 보낸 상품 변경 요청(kind update)·신규 상품 등록 요청(kind create). 마스터가 승인하면 상품에 반영합니다.
// changes = 바꾸려는 값 JSON, snapshot = 요청 때의 상품 값 JSON(수정 요청만)
export const supplierRequests = sqliteTable(
  "supplier_requests",
  {
    id: text("id").primaryKey(),
    supplierId: text("supplierId").notNull(),
    supplierName: text("supplierName").notNull(),
    productId: text("productId"),
    productName: text("productName").notNull(),
    kind: text("kind", { enum: ["update", "create"] }).notNull().default("update"),
    status: text("status", { enum: ["pending", "approved", "rejected", "cancelled"] }).notNull().default("pending"),
    changes: text("changes").notNull().default("{}"),
    snapshot: text("snapshot"),
    note: text("note"),
    reviewNote: text("reviewNote"),
    reviewedBy: text("reviewedBy"),
    reviewedAt: text("reviewedAt"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_supplier_requests_status").on(table.status, table.createdAt),
    index("idx_supplier_requests_supplier").on(table.supplierId, table.createdAt),
    index("idx_supplier_requests_product").on(table.productId, table.status)
  ]
);

// 공급사별 판매·반품 내역(날짜·상품·수량·금액). 주문 데이터 연결(발주오라) 후 채웁니다.
export const supplierSales = sqliteTable(
  "supplier_sales",
  {
    id: text("id").primaryKey(),
    saleDate: text("saleDate").notNull(),
    supplierName: text("supplierName").notNull(),
    productId: text("productId"),
    productCode: text("productCode"),
    productName: text("productName").notNull(),
    kind: text("kind", { enum: ["sale", "return"] }).notNull().default("sale"),
    quantity: integer("quantity").notNull().default(0),
    amount: integer("amount").notNull().default(0),
    orderCount: integer("orderCount").notNull().default(0),
    source: text("source").notNull().default("baljuora"),
    externalId: text("externalId"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_supplier_sales_supplier_date").on(table.supplierName, table.saleDate)]
);

export type SupplierAccount = typeof supplierAccounts.$inferSelect;
export type SupplierRequest = typeof supplierRequests.$inferSelect;
export type SupplierSale = typeof supplierSales.$inferSelect;

// 발주오라 판매·매출처(migration 036). 관리자 동기화(책갈피) 때마다 고른 기간의 발주오라 주문 상품 줄을 다시 읽어 덮어씁니다.
// netQuantity = 취소·반품을 뺀 수량, amount = 공급가(unitPrice) × netQuantity. isTaxable 1 = 과세, 0 = 면세.
function salesLineBaseColumns() {
  return {
    id: text("id").primaryKey(),
    orderId: text("orderId"),
    saleDate: text("saleDate").notNull(),
    orderedAt: text("orderedAt"),
    status: text("status"),
    baljuoraProductId: text("baljuoraProductId"),
    productId: text("productId"),
    productCode: text("productCode"),
    productName: text("productName").notNull(),
    categoryId: text("categoryId"),
    supplierName: text("supplierName"),
    baljuoraSupplierName: text("baljuoraSupplierName"),
    sellerId: text("sellerId"),
    sellerName: text("sellerName"),
    quantity: integer("quantity").notNull().default(0),
    netQuantity: integer("netQuantity").notNull().default(0),
    unitPrice: integer("unitPrice").notNull().default(0),
    unitCost: integer("unitCost"),
    amount: integer("amount").notNull().default(0),
    costAmount: integer("costAmount"),
    salesShippingFee: integer("salesShippingFee").notNull().default(0),
    purchaseShippingFee: integer("purchaseShippingFee").notNull().default(0),
    isTaxable: integer("isTaxable", { mode: "boolean" }),
    taxSource: text("taxSource"),
    syncJobId: text("syncJobId"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  };
}

// migration 039(2026-11-29 3차, 책갈피 1.13.0): 주문 상태 · 발주오라 취소·반품·교환 요청(JSON)과 그 금액(완료된 요청, 상품 + 배송비 환불 − 회수비).
// NULL = 아직 요청을 읽지 않은 예전 줄. 039 전 DB(운영 DB를 같이 쓰는 미리보기)에는 칸이 없어 services/sales-line-columns.ts로 확인합니다.
function salesLineCsColumns() {
  return {
    orderStatus: text("orderStatus"),
    csJson: text("csJson"),
    csSalesAmount: integer("csSalesAmount"),
    csSalesShipping: integer("csSalesShipping"),
    csPurchaseAmount: integer("csPurchaseAmount"),
    csPurchaseShipping: integer("csPurchaseShipping")
  };
}

export const baljuoraSalesLines = sqliteTable(
  "baljuora_sales_lines",
  {
    ...salesLineBaseColumns(),
    ...salesLineCsColumns(),
    // migration 042(2026-12-01 '발주일 기준 주 정산', 책갈피 1.17.0): 발주 시각(ISO) · 'none' = 아직 발주 전 · NULL = 예전 동기화 줄(주문일로 셈).
    // 042 전 DB(운영 DB를 같이 쓰는 미리보기)에는 칸이 없어 services/sales-line-columns.ts로 확인합니다.
    purchasedAt: text("purchasedAt")
  },
  (table) => [
    index("idx_baljuora_sales_date").on(table.saleDate),
    index("idx_baljuora_sales_supplier").on(table.supplierName, table.saleDate),
    index("idx_baljuora_sales_seller").on(table.sellerId, table.saleDate)
  ]
);

// 같은 표의 migration 039 전 모양(칸 6개 없음) — 039 전 DB에 판매 줄을 저장할 때만 씁니다(drizzle은 INSERT에 표의 모든 칸을 넣어서).
export const baljuoraSalesLinesBefore039 = sqliteTable("baljuora_sales_lines", salesLineBaseColumns());
// 같은 표의 migration 042 전 모양(발주 시각 칸 없음) — 039는 있고 042는 없는 DB(이 배포 전 운영 DB를 쓰는 미리보기)에 저장할 때만 씁니다.
export const baljuoraSalesLinesBefore042 = sqliteTable("baljuora_sales_lines", { ...salesLineBaseColumns(), ...salesLineCsColumns() });

// 발주오라 매출처(셀러). overrides = DB센터에서 고친 세금계산서용 칸(JSON, 동기화가 덮어쓰지 않음).
export const baljuoraBuyers = sqliteTable(
  "baljuora_buyers",
  {
    id: text("id").primaryKey(),
    companyName: text("companyName").notNull(),
    representativeName: text("representativeName"),
    businessNumber: text("businessNumber"),
    businessType: text("businessType"),
    businessCategory: text("businessCategory"),
    email: text("email"),
    phone: text("phone"),
    managerName: text("managerName"),
    zipCode: text("zipCode"),
    address: text("address"),
    addressDetail: text("addressDetail"),
    groupId: text("groupId"),
    groupName: text("groupName"),
    status: text("status"),
    orderAcceptType: text("orderAcceptType"),
    username: text("username"),
    lastLoginAt: text("lastLoginAt"),
    joinedAt: text("joinedAt"),
    overrides: text("overrides"),
    memo: text("memo"),
    firstSyncedAt: text("firstSyncedAt"),
    lastSyncedAt: text("lastSyncedAt"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [index("idx_baljuora_buyers_company").on(table.companyName)]
);

// 공급사 월 정산 상태: pending(정산 대기) → paid(판매 대금 입금) → done(정산 완료). 상태를 바꿀 때 금액을 함께 적어 둡니다.
export const supplierSettlements = sqliteTable(
  "supplier_settlements",
  {
    id: text("id").primaryKey(),
    supplierName: text("supplierName").notNull(),
    month: text("month").notNull(),
    status: text("status", { enum: ["pending", "paid", "done"] }).notNull().default("pending"),
    saleAmount: integer("saleAmount").notNull().default(0),
    commissionRate: real("commissionRate").notNull().default(10),
    commission: integer("commission").notNull().default(0),
    payoutAmount: integer("payoutAmount").notNull().default(0),
    paidAt: text("paidAt"),
    doneAt: text("doneAt"),
    memo: text("memo"),
    updatedBy: text("updatedBy"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updatedAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [uniqueIndex("idx_supplier_settlements_month").on(table.supplierName, table.month)]
);

export type BaljuoraSalesLine = typeof baljuoraSalesLines.$inferSelect;
export type BaljuoraBuyer = typeof baljuoraBuyers.$inferSelect;
export type SupplierSettlement = typeof supplierSettlements.$inferSelect;

// 공급사 필수 정보 변경 기록(migration 038, 2026-11-27): 공급사가 공급사 센터에서 사업자등록번호·정산 계좌를 등록·변경할 때마다 1행.
// fields = 바뀐 칸 JSON 배열("businessNumber" · "bank"), summary = 전 → 후 JSON(계좌는 끝 4자리만). checkedAt이 비면 관리자 화면에 새 알림.
export const supplierProfileChanges = sqliteTable(
  "supplier_profile_changes",
  {
    id: text("id").primaryKey(),
    supplierId: text("supplierId").notNull(),
    supplierName: text("supplierName").notNull(),
    changedBy: text("changedBy"),
    fields: text("fields").notNull().default("[]"),
    summary: text("summary").notNull().default("{}"),
    checkedAt: text("checkedAt"),
    checkedBy: text("checkedBy"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_supplier_profile_changes_created").on(table.createdAt),
    index("idx_supplier_profile_changes_unchecked").on(table.checkedAt, table.createdAt),
    index("idx_supplier_profile_changes_supplier").on(table.supplierId, table.createdAt)
  ]
);

export type SupplierProfileChangeRow = typeof supplierProfileChanges.$inferSelect;

// 정산서 발송내역(migration 041, 2026-12-01): 정산일 자동 메일이 공급사에게 메일을 한 통 보낼 때마다(보냄·실패 모두) 1행.
// mailKind = settlement(정산서) · fee(판매 수수료 청구서), sentDate = 보낸 날(한국 날짜), amount = 입금 예정 합계 · 입금 요청 금액,
// periods·details·attachments·toEmails = JSON, sendTrigger = cron · admin, legacy 1 = 이 표 전에 보낸 메일(내용 없음), html·text = 보낸 메일 그대로.
export const settlementMailHistory = sqliteTable(
  "settlement_mail_history",
  {
    id: text("id").primaryKey(),
    sentAt: text("sentAt").notNull(),
    sentDate: text("sentDate").notNull(),
    mailKind: text("mailKind").notNull(),
    supplierName: text("supplierName").notNull(),
    supplierId: text("supplierId"),
    toEmails: text("toEmails").notNull().default("[]"),
    fromAddress: text("fromAddress"),
    subject: text("subject").notNull().default(""),
    amount: integer("amount").notNull().default(0),
    periods: text("periods").notNull().default("[]"),
    details: text("details").notNull().default("{}"),
    attachments: text("attachments").notNull().default("[]"),
    status: text("status").notNull(),
    error: text("error"),
    sendTrigger: text("sendTrigger").notNull(),
    sentBy: text("sentBy"),
    transport: text("transport"),
    resend: integer("resend").notNull().default(0),
    legacy: integer("legacy").notNull().default(0),
    html: text("html"),
    text: text("text"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_settlement_mail_history_sent").on(table.sentAt),
    index("idx_settlement_mail_history_date").on(table.sentDate, table.sentAt),
    index("idx_settlement_mail_history_supplier").on(table.supplierName, table.sentAt)
  ]
);

export type SettlementMailHistoryRow = typeof settlementMailHistory.$inferSelect;

// 세금계산서 발행 기록(migration 044, 2026-12-05): 매출처(셀러) 세금계산서·계산서와 매입처(공급사) 판매 수수료 세금계산서를
// 거래처 한 곳 · 한 달 · 한 종류마다 1행(services/tax-invoice-records.ts, 관리자 메뉴 공급사·입점 > 세금계산서).
export const taxInvoiceRecords = sqliteTable(
  "tax_invoice_records",
  {
    id: text("id").primaryKey(),
    batchId: text("batchId").notNull(),
    side: text("side").notNull(),
    kind: text("kind").notNull(),
    month: text("month").notNull(),
    partnerKey: text("partnerKey").notNull(),
    partnerName: text("partnerName").notNull(),
    businessNumber: text("businessNumber"),
    ceoName: text("ceoName"),
    email: text("email"),
    writeDate: text("writeDate"),
    receiptType: text("receiptType"),
    supplyAmount: integer("supplyAmount").notNull().default(0),
    taxAmount: integer("taxAmount").notNull().default(0),
    totalAmount: integer("totalAmount").notNull().default(0),
    itemSummary: text("itemSummary"),
    status: text("status").notNull(),
    method: text("method").notNull().default("hometax_file"),
    fileName: text("fileName"),
    payload: text("payload"),
    issuedAt: text("issuedAt"),
    approvalNumber: text("approvalNumber"),
    note: text("note"),
    createdAt: text("createdAt").notNull(),
    createdBy: text("createdBy"),
    updatedAt: text("updatedAt").notNull(),
    updatedBy: text("updatedBy")
  },
  (table) => [
    index("idx_tax_invoice_records_month").on(table.month, table.side, table.kind),
    index("idx_tax_invoice_records_partner").on(table.side, table.kind, table.month, table.partnerKey),
    index("idx_tax_invoice_records_batch").on(table.batchId)
  ]
);

export type TaxInvoiceRecordRow = typeof taxInvoiceRecords.$inferSelect;

// 발주오라 매입처관리대장(migration 043, 2026-12-04): 책갈피가 읽은 발주오라 '매입정산 > 매입처관리대장' 줄 그대로.
// 공급사 정산서를 발주오라 매입 금액과 같게 맞출 때 씁니다(services/baljuora-supplier-ledger.ts).
export const baljuoraSupplierLedger = sqliteTable(
  "baljuora_supplier_ledger",
  {
    id: text("id").primaryKey(),
    supplierBaljuoraId: text("supplierBaljuoraId").notNull(),
    supplierName: text("supplierName").notNull(),
    supplierKey: text("supplierKey").notNull(),
    entryDate: text("entryDate"),
    kind: text("kind").notNull(),
    typeString: text("typeString").notNull().default(""),
    purchaseAmount: integer("purchaseAmount").notNull().default(0),
    paymentAmount: integer("paymentAmount").notNull().default(0),
    balance: integer("balance"),
    accountingCode: text("accountingCode"),
    position: integer("position").notNull().default(0),
    jobId: text("jobId"),
    createdAt: text("createdAt").notNull().default(sql`CURRENT_TIMESTAMP`)
  },
  (table) => [
    index("idx_baljuora_supplier_ledger_key_date").on(table.supplierKey, table.entryDate),
    index("idx_baljuora_supplier_ledger_supplier").on(table.supplierBaljuoraId, table.entryDate)
  ]
);

export type BaljuoraSupplierLedgerRow = typeof baljuoraSupplierLedger.$inferSelect;

// 통장 출금 ↔ 공급사 지급 ↔ 받은 세금계산서 대조(migration 045, 2026-12-14 — services/purchase-reconcile.ts).
// bank_transactions: 통장 입출금(direction out · in — 바로빌 계좌조회는 2026-12-17부터 입금도, 올린 통장 파일(id "file:")은 2026-12-16부터 입금도).
// 출금 대조는 출금만 읽고 입금은 달마다 '총 입금'에만. decision* = 관리자가 정한 것(동기화가 덮어쓰지 않음).
export const bankTransactions = sqliteTable(
  "bank_transactions",
  {
    id: text("id").primaryKey(),
    env: text("env").notNull(),
    accountKey: text("accountKey").notNull(),
    accountTail: text("accountTail").notNull(),
    bankName: text("bankName"),
    transRefKey: text("transRefKey").notNull(),
    direction: text("direction").notNull(),
    amount: integer("amount").notNull().default(0),
    balance: integer("balance"),
    transAt: text("transAt").notNull(),
    transDate: text("transDate").notNull(),
    transType: text("transType"),
    office: text("office"),
    remark1: text("remark1"),
    remark2: text("remark2"),
    memo: text("memo"),
    decision: text("decision"),
    decisionSupplier: text("decisionSupplier"),
    decisionRefs: text("decisionRefs"),
    decisionBy: text("decisionBy"),
    decisionAt: text("decisionAt"),
    importedAt: text("importedAt").notNull(),
    updatedAt: text("updatedAt").notNull()
  },
  (table) => [index("idx_bank_transactions_date").on(table.env, table.transDate)]
);

export type BankTransactionRow = typeof bankTransactions.$inferSelect;

// purchase_tax_invoices: 바로빌 홈택스 매입매출 조회로 가져온 매입 세금계산서·계산서(국세청 승인번호 1장 = 1행).
export const purchaseTaxInvoices = sqliteTable(
  "purchase_tax_invoices",
  {
    ntsSendKey: text("ntsSendKey").primaryKey(),
    env: text("env").notNull(),
    taxType: integer("taxType").notNull().default(1),
    modifyCode: text("modifyCode"),
    purposeType: integer("purposeType"),
    writeDate: text("writeDate").notNull(),
    issueDate: text("issueDate"),
    sendDate: text("sendDate"),
    invoicerCorpNum: text("invoicerCorpNum").notNull(),
    invoicerName: text("invoicerName"),
    invoicerCeo: text("invoicerCeo"),
    supplyAmount: integer("supplyAmount").notNull().default(0),
    taxAmount: integer("taxAmount").notNull().default(0),
    totalAmount: integer("totalAmount").notNull().default(0),
    itemName: text("itemName"),
    lateIssue: integer("lateIssue"),
    importedAt: text("importedAt").notNull(),
    updatedAt: text("updatedAt").notNull()
  },
  (table) => [
    index("idx_purchase_tax_invoices_write").on(table.env, table.writeDate),
    index("idx_purchase_tax_invoices_corp").on(table.env, table.invoicerCorpNum)
  ]
);

export type PurchaseTaxInvoiceRow = typeof purchaseTaxInvoices.$inferSelect;

// 위탁셀러 카카오 1초 회원가입 · 키워드 분석(migration 046, 2026-12-19). 관리자·공급사 계정(user 표)과 따로입니다.
export const sellerMembers = sqliteTable(
  "seller_members",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    providerId: text("providerId").notNull(),
    nickname: text("nickname"),
    name: text("name"),
    email: text("email"),
    phone: text("phone"),
    gender: text("gender"),
    ageRange: text("ageRange"),
    birthyear: text("birthyear"),
    profileImage: text("profileImage"),
    status: text("status").notNull().default("active"),
    termsAgreedAt: text("termsAgreedAt"),
    privacyAgreedAt: text("privacyAgreedAt"),
    marketingAgreed: integer("marketingAgreed").notNull().default(0),
    marketingAgreedAt: text("marketingAgreedAt"),
    marketingWithdrawnAt: text("marketingWithdrawnAt"),
    channelRelation: text("channelRelation"),
    channelCheckedAt: text("channelCheckedAt"),
    memo: text("memo"),
    loginCount: integer("loginCount").notNull().default(0),
    lastLoginAt: text("lastLoginAt"),
    keywordCount: integer("keywordCount").notNull().default(0),
    lastKeywordAt: text("lastKeywordAt"),
    withdrawnAt: text("withdrawnAt"),
    createdAt: text("createdAt").notNull(),
    updatedAt: text("updatedAt").notNull()
  },
  (table) => [
    uniqueIndex("idx_seller_members_provider").on(table.provider, table.providerId),
    index("idx_seller_members_created").on(table.createdAt)
  ]
);

export type SellerMemberRow = typeof sellerMembers.$inferSelect;

export const sellerSessions = sqliteTable(
  "seller_sessions",
  {
    id: text("id").primaryKey(),
    memberId: text("memberId").notNull(),
    createdAt: text("createdAt").notNull(),
    expiresAt: text("expiresAt").notNull(),
    lastSeenAt: text("lastSeenAt")
  },
  (table) => [index("idx_seller_sessions_member").on(table.memberId)]
);

export const keywordAnalyses = sqliteTable("keyword_analyses", {
  keyword: text("keyword").primaryKey(),
  payload: text("payload").notNull(),
  fetchedAt: text("fetchedAt").notNull(),
  hits: integer("hits").notNull().default(0)
});

export const keywordSearchLogs = sqliteTable(
  "keyword_search_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    memberId: text("memberId"),
    keyword: text("keyword").notNull(),
    fresh: integer("fresh").notNull().default(0),
    createdAt: text("createdAt").notNull()
  },
  (table) => [
    index("idx_keyword_search_logs_member").on(table.memberId, table.createdAt),
    index("idx_keyword_search_logs_created").on(table.createdAt)
  ]
);

// 두고푸드 물품 공급 계약서 전자서명(migration 047, 2026-12-29). 서명 한 번 = 1행 — 지우거나 고치지 않고 쌓기만 합니다.
export const supplierContractSignatures = sqliteTable(
  "supplier_contract_signatures",
  {
    id: text("id").primaryKey(),
    supplierId: text("supplierId").notNull(),
    supplierName: text("supplierName").notNull(),
    accountId: text("accountId"),
    accountUsername: text("accountUsername"),
    version: text("version").notNull(),
    contentHash: text("contentHash").notNull(),
    termsJson: text("termsJson").notNull(),
    rowsJson: text("rowsJson").notNull(),
    partiesJson: text("partiesJson").notNull(),
    signerName: text("signerName").notNull(),
    signerTitle: text("signerTitle"),
    signatureType: text("signatureType").notNull(),
    signatureImage: text("signatureImage"),
    signatureText: text("signatureText"),
    agreePhrase: text("agreePhrase").notNull(),
    ip: text("ip"),
    userAgent: text("userAgent"),
    signedAt: text("signedAt").notNull(),
    createdAt: text("createdAt").notNull()
  },
  (table) => [index("idx_supplier_contract_signatures_supplier").on(table.supplierId, table.signedAt)]
);

export type SupplierContractSignatureRow = typeof supplierContractSignatures.$inferSelect;
