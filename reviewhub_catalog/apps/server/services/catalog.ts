import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { DatabaseError, getDb } from "../_core/db";
import { sendPartnerNotifyMail, sendPartnerProposalMail, sendPartnerReceivedMail, type MailAttachment, type MailResult } from "./partner-mail";
import { buildPartnerProposalPdf, proposalFileName } from "./partner-proposal";
import { SUPPLIER_GUIDE_SETTING_KEY, parseSupplierGuide } from "@repo/shared/supplier-guide";
import { SELLER_GUIDE_SETTING_KEY, parseSellerGuide } from "@repo/shared/seller-guide";
import { PARTNER_PROFILE_LABELS, partnerStageToStatus, type PartnerContractType, type PartnerDeal, type PartnerDealHistory, type PartnerProfileKey, type PartnerStage, type PartnerSupplierLink } from "@repo/shared/partner-deal";
import { forgetPartnerSupplierLink, partnerSupplierLinksFor } from "./partner-supplier";
import { forgetDeletedSupplier } from "./supplier-deleted";
import {
  catalogActivityLogs,
  categories,
  contentSettings,
  notices,
  priceHistories,
  productOptions,
  products,
  shippingPolicies,
  subcategories,
  subcategoriesBefore040,
  suppliers,
  sourcingRequests,
  partnerDeals
} from "../db/schema";
import { autoGroupSummaries, loadPublicGroupRows, summarizePublicGroups } from "./product-groups";
import { PRODUCT_GROUP_EXCLUSIONS_KEY, parseGroupExclusions } from "@repo/shared/product-groups";
import { legacyFeeFields, parseRateTiers, rateSummaryLabel, type ShippingRateTiers, type ShippingRateType } from "./shipping-rates";
import { adjustLinksForPrimaryChange, categoryHasLinkedProducts, categoryProductCounts, categoryTreeReady, CATEGORY_TREE_NOT_READY_MESSAGE, loadCategoryLinks, loadCategoryTree, loadSubcategoryRows, type SubcategoryRow } from "./category-links";
import { buildCategoryTreeIndex, nodeDescendants } from "@repo/shared/category-tree";

export type ProductOptionInput = {
  id?: string;
  name: string;
  costPrice: number;
  aPrice: number;
  generalPrice: number;
  salePrice?: number | null;
  salePriceMode?: "autonomous" | "fixed";
  isSoldOut?: boolean;
  sortOrder?: number;
};

export type ProductInput = {
  productCode?: string | null;
  name: string;
  imageUrl?: string | null;
  origin?: string | null;
  supplierName?: string | null;
  costPrice: number;
  aPrice: number;
  generalPrice: number;
  salePrice?: number | null;
  salePriceMode?: "autonomous" | "fixed";
  saleStartMonth?: number | null;
  saleEndMonth?: number | null;
  isAlwaysOnSale?: boolean;
  shippingFee?: string;
  releaseInfo?: string | null;
  notes?: string | null;
  optionsInfo?: string | null;
  packaging?: string | null;
  courier?: string | null;
  shippingPolicyId?: string | null;
  shippingType: "domestic" | "overseas";
  categoryId: string;
  isVisible?: boolean;
  isSoldOut?: boolean;
  // 관리자가 직접 지정한 시즌종료. 품절과 동시에 쓰지 않습니다(품절이면 시즌종료는 끕니다). 값을 안 보내면 기존 값을 유지합니다.
  isSeasonEnded?: boolean;
  options?: ProductOptionInput[];
};

export type CategoryInput = {
  name: string;
  shippingType: "domestic" | "overseas";
  sortOrder?: number;
  isActive?: boolean;
};

export type NoticeInput = {
  title: string;
  content: string;
  imageUrl?: string | null;
  youtubeUrl?: string | null;
  isPinned?: boolean;
  isActive?: boolean;
};

export type ShippingPolicyInput = {
  name: string;
  shippingType: "domestic" | "overseas";
  courier?: string | null;
  fee?: number;
  feeLabel?: string;
  freeShippingThreshold?: number | null;
  feeType?: "free" | "paid" | "conditional";
  feeBasis?: "order" | "quantity" | "weight";
  jejuExtraFee?: number;
  islandExtraFee?: number;
  returnFee?: number | null;
  exchangeFee?: number | null;
  description?: string | null;
  isActive?: boolean;
  sortOrder?: number;
  // 발주오라와 같은 배송비 유형(migration 025). 있으면 아래 값으로 예전 칸(feeType 등)을 함께 채웁니다.
  rateType?: ShippingRateType | null;
  rateTiers?: ShippingRateTiers | null;
  unitLabel?: string | null;
  freeWholeOrder?: boolean;
  policyCode?: string | null;
};

// 발주오라형 배송비 유형으로 저장: 유형별로 필요한 값만 남기고, 예전 칸·표시 문구를 맞춰 둡니다.
function rateTypePolicyValues(input: ShippingPolicyInput & { rateType: ShippingRateType }) {
  const rateType = input.rateType;
  const tiered = rateType === "amount" || rateType === "quantity" || rateType === "unit";
  const tiers = tiered ? input.rateTiers ?? null : null;
  const unitLabel = rateType === "unit" ? input.unitLabel || "개" : null;
  const fixedFee = rateType === "fixed" ? input.fee ?? 0 : 0;
  const legacy = legacyFeeFields(rateType, fixedFee, tiers, unitLabel);
  return {
    name: input.name,
    shippingType: input.shippingType,
    courier: input.courier || null,
    ...legacy,
    feeLabel: input.feeLabel || rateSummaryLabel(rateType, fixedFee, tiers, unitLabel),
    rateType,
    rateTiers: tiers ? JSON.stringify(tiers) : null,
    unitLabel,
    freeWholeOrder: rateType === "free" ? input.freeWholeOrder ?? false : false,
    policyCode: input.policyCode?.trim() || null,
    jejuExtraFee: input.jejuExtraFee ?? 0,
    islandExtraFee: input.islandExtraFee ?? 0,
    returnFee: input.returnFee ?? null,
    exchangeFee: input.exchangeFee ?? null,
    description: input.description || null,
    isActive: input.isActive ?? true,
    sortOrder: input.sortOrder ?? 0
  };
}

// 배송비 유형에 맞게 배송비·무료배송 기준금액을 정리합니다(무료면 배송비 0, 조건부가 아니면 기준금액 없음).
function shippingPolicyValues(input: ShippingPolicyInput) {
  if (input.rateType) return rateTypePolicyValues({ ...input, rateType: input.rateType });
  const feeType = input.feeType ?? ((input.fee ?? 0) === 0 ? "free" : input.freeShippingThreshold ? "conditional" : "paid");
  const fee = feeType === "free" ? 0 : input.fee ?? 0;
  const freeShippingThreshold = feeType === "conditional" ? input.freeShippingThreshold ?? null : null;
  const feeBasis = feeType === "free" ? "order" : input.feeBasis ?? "order";
  const basisLabel = feeBasis === "quantity" ? "수량별" : feeBasis === "weight" ? "kg당" : "";
  const autoLabel = feeType === "free"
    ? "무료배송"
    : `유료 ${fee.toLocaleString("ko-KR")}원${basisLabel ? ` (${basisLabel})` : ""}${feeType === "conditional" && freeShippingThreshold ? ` · ${freeShippingThreshold.toLocaleString("ko-KR")}원 이상 무료` : ""}`;
  return {
    name: input.name,
    shippingType: input.shippingType,
    courier: input.courier || null,
    feeType,
    feeBasis,
    fee,
    feeLabel: input.feeLabel || autoLabel,
    freeShippingThreshold,
    jejuExtraFee: input.jejuExtraFee ?? 0,
    islandExtraFee: input.islandExtraFee ?? 0,
    returnFee: input.returnFee ?? null,
    exchangeFee: input.exchangeFee ?? null,
    description: input.description || null,
    isActive: input.isActive ?? true,
    sortOrder: input.sortOrder ?? 0
  };
}

export type SupplierInput = {
  name: string;
  businessNumber?: string | null;
  representative?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  memo?: string | null;
  isActive?: boolean;
};

function attachOptions<T extends { id: string }>(
  productRows: T[],
  optionRows: Array<typeof productOptions.$inferSelect>
) {
  const grouped = new Map<string, Array<typeof productOptions.$inferSelect>>();
  for (const option of optionRows) {
    const current = grouped.get(option.productId) ?? [];
    current.push(option);
    grouped.set(option.productId, current);
  }
  return productRows.map((product) => ({
    ...product,
    options: grouped.get(product.id) ?? []
  }));
}

// 상품마다 함께 넣은 카테고리(migration 040, 비어 있으면 칸을 넣지 않음 — 응답 크기)
function attachCategoryLinks<T extends { id: string }>(productRows: T[], links: Map<string, string[]>): Array<T & { categoryLinks?: string[] }> {
  if (links.size === 0) return productRows;
  return productRows.map((product) => {
    const list = links.get(product.id);
    return list && list.length > 0 ? { ...product, categoryLinks: list } : product;
  });
}

// 화면에 보낼 2차·3차 카테고리(사용 중만, 트리 그리기·거르기용)
function publicSubcategories(rows: SubcategoryRow[]) {
  return rows.map((row) => ({ id: row.id, categoryId: row.categoryId, parentId: row.parentId, name: row.name, sortOrder: row.sortOrder }));
}

const seasonalCategoryNames = new Set(["농산", "수산", "축산", "선물세트", "식품"]);

function plainCategoryName(name: string) {
  return name.replace(/^[^\p{L}\p{N}[]+\s*/u, "").trim();
}

function normalizeYoutubeUrl(value?: string | null) {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    let id = "";
    if (parsed.hostname === "youtu.be") id = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
    if (!id && parsed.hostname.endsWith("youtube.com")) {
      id = parsed.searchParams.get("v") || parsed.pathname.match(/\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] || "";
    }
    return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  } catch {
    return null;
  }
}

async function normalizeSaleFields(input: ProductInput) {
  const category = await getDb().select().from(categories).where(eq(categories.id, input.categoryId)).limit(1);
  if (!category[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "카테고리를 찾을 수 없습니다.", 400);
  const categoryName = plainCategoryName(category[0].name);
  const healthProduct = categoryName.includes("건강식품");
  // 제철 월은 모든 카테고리에 저장합니다(미분류·기타 카테고리 상품도 제철 월을 지정하면 그대로 반영).
  // 제철 카테고리(농산·수산·축산·선물세트·식품)만 "상시 판매" 선택값을 따로 기억합니다.
  const seasonalProduct = seasonalCategoryNames.has(categoryName);
  const isAlwaysOnSale = Boolean(input.isAlwaysOnSale) && (seasonalProduct || !input.saleStartMonth || !input.saleEndMonth);
  return {
    salePrice: input.salePrice ?? null,
    salePriceMode: healthProduct ? "fixed" as const : input.salePriceMode ?? "autonomous" as const,
    saleStartMonth: !isAlwaysOnSale ? input.saleStartMonth ?? null : null,
    saleEndMonth: !isAlwaysOnSale ? input.saleEndMonth ?? null : null,
    isAlwaysOnSale,
    options: (input.options ?? []).map((option) => ({
      ...option,
      costPrice: option.costPrice ?? 0,
      salePrice: option.salePrice ?? null,
      salePriceMode: healthProduct ? "fixed" as const : option.salePriceMode ?? input.salePriceMode ?? "autonomous" as const
    }))
  };
}

function enrichPriceHistory<
  T extends { productId: string }
>(historyRows: T[], productRows: Array<{ id: string; imageUrl: string | null }>) {
  const imageByProduct = new Map(productRows.map((product) => [product.id, product.imageUrl]));
  return historyRows.map((history) => ({
    ...history,
    productImageUrl: imageByProduct.get(history.productId) ?? null
  }));
}

function timestampValue(value: string) {
  const normalized = value.length === 10
    ? `${value}T00:00:00Z`
    : value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  return new Date(normalized).getTime();
}

type PublicProductRow = typeof products.$inferSelect;
type PublicOptionRow = typeof productOptions.$inferSelect;

function publicProductView(
  productRows: PublicProductRow[],
  optionRows: PublicOptionRow[]
) {
  return attachOptions(productRows, optionRows).map((product) => {
    const { costPrice: _productCostPrice, supplierName: _supplierName, deletedAt: _deletedAt, options, ...publicProduct } = product;
    void _productCostPrice;
    void _supplierName;
    void _deletedAt;
    return {
      ...publicProduct,
      // 참고사항·포장은 관리용 메모라 공개 응답에 보내지 않습니다(2026-12-25 관리자 요청 — 상품 창 '공개 단가표에는 보이지 않아요'와 같게).
      notes: null,
      packaging: null,
      options: options.map(({ costPrice: _optionCostPrice, ...option }) => {
        void _optionCostPrice;
        return option;
      })
    };
  });
}

function effectivePublicAPrice(aPrice: number | null | undefined, generalPrice: number) {
  return typeof aPrice === "number" && aPrice > 0 ? aPrice : generalPrice;
}

const SEOUL_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// 공개 가격변동은 한국 날짜 기준 오늘 + 지난 3일(예: 10/22이면 10/19~10/22)을 보여 줍니다.
export const PUBLIC_PRICE_HISTORY_PAST_DAYS = 3;
const PUBLIC_PRICE_HISTORY_LIMIT = 5000;

export function seoulDayKey(value: number) {
  return new Date(value + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
}

export function historyDayKey(changedAt: string) {
  const value = timestampValue(changedAt);
  return Number.isFinite(value) ? seoulDayKey(value) : "";
}

export function publicPriceHistoryDayKeys(now = Date.now()) {
  const todayStart = Date.parse(`${seoulDayKey(now)}T00:00:00+09:00`);
  return Array.from({ length: PUBLIC_PRICE_HISTORY_PAST_DAYS + 1 }, (_, index) => seoulDayKey(todayStart - index * DAY_MS + DAY_MS / 2));
}

export function isPublicPriceHistoryDate(changedAt: string, now = Date.now()) {
  const value = timestampValue(changedAt);
  const since = Date.parse(`${seoulDayKey(now)}T00:00:00+09:00`) - PUBLIC_PRICE_HISTORY_PAST_DAYS * DAY_MS;
  return Number.isFinite(value)
    && value >= since
    && value <= now + (5 * 60 * 1000);
}

// changedAt은 ISO("…T…Z")와 "YYYY-MM-DD HH:MM:SS" 두 형식이 섞여 있어, SQL에서는 하루 앞 날짜로 넉넉히 거르고 정확한 범위는 isPublicPriceHistoryDate로 맞춥니다.
function publicPriceHistoryQuery(now = Date.now(), limit = PUBLIC_PRICE_HISTORY_LIMIT) {
  const since = seoulDayKey(Date.parse(`${seoulDayKey(now)}T00:00:00+09:00`) - (PUBLIC_PRICE_HISTORY_PAST_DAYS + 1) * DAY_MS);
  return getDb().select().from(priceHistories)
    .where(and(sql`${priceHistories.changedAt} >= ${since}`, sql`${priceHistories.field} <> 'costPrice'`))
    .orderBy(desc(priceHistories.changedAt))
    .limit(limit);
}

// 공개 응답용 가격변동 한 줄: 화면에 필요한 칸만 보냅니다(이미지는 상품 목록의 썸네일을 쓰고, 변경한 관리자 이름은 공개하지 않음).
// Vercel 함수 응답은 4.5MB를 넘으면 실패하므로, 가격변동이 많은 날에도 단가표(/api/catalog)가 가볍게 유지되도록 합니다.
type PriceHistoryRow = typeof priceHistories.$inferSelect;
function publicHistoryRow(row: PriceHistoryRow) {
  return {
    id: row.id,
    productId: row.productId,
    productName: row.productName,
    optionId: row.optionId,
    optionName: row.optionName,
    field: row.field,
    oldPrice: row.oldPrice,
    newPrice: row.newPrice,
    changedBy: "",
    changedAt: row.changedAt,
    productImageUrl: null
  };
}

// 단가표(/api/catalog)에는 최근 가격변동 일부만 싣고 전체 건수를 함께 보냅니다. 가격변동 화면은 /api/catalog/price-history로 따로 받습니다.
const PUBLIC_CATALOG_HISTORY_PREVIEW = 300;

export async function getPublicPriceHistory(now = Date.now()) {
  const rows = (await publicPriceHistoryQuery(now)).filter((history) => isPublicPriceHistoryDate(history.changedAt, now));
  return {
    priceHistory: rows.map(publicHistoryRow),
    priceHistoryCount: rows.length,
    truncated: rows.length >= PUBLIC_PRICE_HISTORY_LIMIT
  };
}

// 공개 단가표의 "배송비 ?" 안내에 쓰는 배송 정책(사용 중인 정책만, 운영용 정렬값 제외)
export async function publicShippingPolicyRows() {
  const rows = await getDb().select({
    ...publicPolicyLegacyColumns(),
    rateType: shippingPolicies.rateType,
    rateTiers: shippingPolicies.rateTiers,
    unitLabel: shippingPolicies.unitLabel,
    freeWholeOrder: shippingPolicies.freeWholeOrder,
    policyCode: shippingPolicies.policyCode
  }).from(shippingPolicies).where(eq(shippingPolicies.isActive, true)).orderBy(asc(shippingPolicies.sortOrder), asc(shippingPolicies.name))
    // migration 025 전 DB(예: 운영 DB를 함께 쓰는 미리보기)에서는 예전 칸만 읽습니다.
    .catch(() => getDb().select(publicPolicyLegacyColumns()).from(shippingPolicies).where(eq(shippingPolicies.isActive, true)).orderBy(asc(shippingPolicies.sortOrder), asc(shippingPolicies.name))
      .then((legacy) => legacy.map((row) => ({ ...row, rateType: null, rateTiers: null, unitLabel: null, freeWholeOrder: false, policyCode: null }))))
    // 배송 정책을 못 읽어도 단가표는 보여야 하므로 빈 목록으로 대신합니다.
    .catch(() => []);
  return rows.map((row) => ({ ...row, rateTiers: parseRateTiers(row.rateTiers) }));
}

function publicPolicyLegacyColumns() {
  return {
    id: shippingPolicies.id,
    name: shippingPolicies.name,
    shippingType: shippingPolicies.shippingType,
    courier: shippingPolicies.courier,
    feeType: shippingPolicies.feeType,
    feeBasis: shippingPolicies.feeBasis,
    fee: shippingPolicies.fee,
    feeLabel: shippingPolicies.feeLabel,
    freeShippingThreshold: shippingPolicies.freeShippingThreshold,
    jejuExtraFee: shippingPolicies.jejuExtraFee,
    islandExtraFee: shippingPolicies.islandExtraFee,
    returnFee: shippingPolicies.returnFee,
    exchangeFee: shippingPolicies.exchangeFee,
    description: shippingPolicies.description
  };
}

// 최근 품절 이슈: 품절 기록(catalog_activity_logs sold_out) 중 아직 품절인 상품만, 상품마다 가장 최근 1건.
// 단가표에서 숨김인 상품도 품절 안내는 보여 줍니다(관리자가 품절과 함께 숨김 처리하는 경우가 많아, 숨김 상품을 빼면 품절 안내가 비어 버림).
// 삭제한 상품과 다시 판매중으로 돌린(재입고) 상품은 뺍니다.
type ActivityRow = typeof catalogActivityLogs.$inferSelect;
async function publicSoldOutIssues(rows: ActivityRow[]) {
  const ids = [...new Set(rows.map((row) => row.productId))];
  if (ids.length === 0) return [];
  const productRows = await getDb()
    .select({
      id: products.id, name: products.name, imageUrl: products.imageUrl, isSoldOut: products.isSoldOut,
      // 품절이슈 카드의 "배송 · 카테고리 · 배송비 · 판매기간" 줄(단가표에서 숨긴 상품도 보여 주기 위해 함께 보냅니다)
      productCode: products.productCode, shippingType: products.shippingType, categoryId: products.categoryId,
      shippingPolicyId: products.shippingPolicyId, saleStartMonth: products.saleStartMonth, saleEndMonth: products.saleEndMonth,
      isAlwaysOnSale: products.isAlwaysOnSale
    })
    .from(products)
    .where(and(inArray(products.id, ids), sql`${products.deletedAt} IS NULL`));
  const byId = new Map(productRows.map((product) => [product.id, product]));
  const seen = new Set<string>();
  const issues = [];
  for (const issue of rows) {
    const product = byId.get(issue.productId);
    if (!product) continue;
    if (!issue.optionId && !product.isSoldOut) continue;
    const key = `${issue.productId}|${issue.optionId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push({
      id: issue.id,
      productId: issue.productId,
      productName: product.name,
      productImageUrl: product.imageUrl ?? null,
      optionId: issue.optionId,
      optionName: issue.optionName,
      createdAt: issue.createdAt,
      status: "품절" as const,
      productCode: product.productCode ?? null,
      shippingType: product.shippingType,
      categoryId: product.categoryId ?? null,
      shippingPolicyId: product.shippingPolicyId ?? null,
      saleStartMonth: product.saleStartMonth ?? null,
      saleEndMonth: product.saleEndMonth ?? null,
      isAlwaysOnSale: product.isAlwaysOnSale ?? false
    });
  }
  return issues;
}

export async function getPublicCatalog() {
  const db = getDb();
  const soldOutSince = new Date(Date.now() - (7 * 24 * 60 * 60 * 1000)).toISOString();
  const [categoryRows, productRows, optionRows, noticeRows, historyRows, soldOutRows, settingsRows, totalProductRows, policyRows, groupRows] = await Promise.all([
    db.select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.shippingType), asc(categories.sortOrder)),
    db.select().from(products).where(and(eq(products.isVisible, true), sql`${products.deletedAt} IS NULL`)).orderBy(asc(products.displayOrder), desc(products.updatedAt)),
    db.select().from(productOptions).orderBy(asc(productOptions.productId), asc(productOptions.sortOrder)),
    db.select().from(notices).where(eq(notices.isActive, true)).orderBy(desc(notices.isPinned), desc(notices.updatedAt)),
    publicPriceHistoryQuery(),
    db.select().from(catalogActivityLogs)
      .where(and(eq(catalogActivityLogs.eventType, "sold_out"), sql`${catalogActivityLogs.createdAt} >= ${soldOutSince}`))
      .orderBy(desc(catalogActivityLogs.createdAt))
      .limit(500),
    db.select().from(contentSettings),
    db.select({ count: sql<number>`count(*)` }).from(products).where(sql`${products.deletedAt} IS NULL`),
    publicShippingPolicyRows(),
    loadPublicGroupRows()
  ]);

  const recentHistory = historyRows.filter((history) => history.field !== "costPrice" && isPublicPriceHistoryDate(history.changedAt));
  const [subcategoryRows, categoryLinks] = await Promise.all([loadSubcategoryRows(), loadCategoryLinks()]);
  const publicProducts = attachCategoryLinks(publicProductView(productRows, optionRows), categoryLinks);
  const recentSoldOutIssues = await publicSoldOutIssues(soldOutRows);

  return {
    categories: categoryRows,
    subcategories: publicSubcategories(subcategoryRows),
    shippingPolicies: policyRows,
    products: publicProducts,
    // 옵션 묶음(migration 033): 같은 상품의 사이즈들을 카드 하나로 보여 줄 상품 ID 묶음.
    // 관리자가 저장한 묶음 + 나머지 공개 상품 중 이름이 비슷한 상품을 자동으로 묶은 묶음("따로 보이기" 상품 제외, 저장 안 함).
    groups: [
      ...summarizePublicGroups(groupRows, new Set(productRows.map((product) => product.id))),
      ...autoGroupSummaries(
        productRows,
        new Set(groupRows.map((row) => row.productId)),
        new Set(parseGroupExclusions(settingsRows.find((row) => row.key === PRODUCT_GROUP_EXCLUSIONS_KEY)?.value))
      )
    ],
    notices: noticeRows,
    priceHistory: recentHistory.slice(0, PUBLIC_CATALOG_HISTORY_PREVIEW).map(publicHistoryRow),
    priceHistoryCount: recentHistory.length,
    recentSoldOutIssues,
    settings: Object.fromEntries(settingsRows.map((row) => [row.key, row.value])),
    catalogTotals: {
      productCount: Number(totalProductRows[0]?.count ?? productRows.length),
      visibleProductCount: productRows.length
    }
  };
}

// 가격변동 공지 엑셀용: 고른 한국 날짜(공개 범위 안)의 가격변동과 품절 이력. 공개 가격변동 화면과 같은 조건으로 고릅니다.
export async function getPublicPriceChangeNoticeData(dayKeys: string[], now = Date.now()) {
  const allowed = new Set(publicPriceHistoryDayKeys(now));
  const days = dayKeys.filter((day) => allowed.has(day));
  const db = getDb();
  const soldOutSince = new Date(Date.parse(`${seoulDayKey(now)}T00:00:00+09:00`) - (PUBLIC_PRICE_HISTORY_PAST_DAYS + 1) * DAY_MS).toISOString();
  const [historyRows, soldOutRows, productRows] = await Promise.all([
    publicPriceHistoryQuery(now),
    db.select().from(catalogActivityLogs)
      .where(and(eq(catalogActivityLogs.eventType, "sold_out"), sql`${catalogActivityLogs.createdAt} >= ${soldOutSince}`))
      .orderBy(desc(catalogActivityLogs.createdAt))
      .limit(PUBLIC_PRICE_HISTORY_LIMIT),
    db.select({ id: products.id, name: products.name, productCode: products.productCode })
      .from(products).where(and(eq(products.isVisible, true), sql`${products.deletedAt} IS NULL`))
  ]);
  const daySet = new Set(days);
  const soldOut = (await publicSoldOutIssues(soldOutRows)).filter((issue) => daySet.has(historyDayKey(issue.createdAt)));
  return {
    days,
    histories: historyRows.filter((history) => isPublicPriceHistoryDate(history.changedAt, now) && daySet.has(historyDayKey(history.changedAt))),
    soldOut,
    products: productRows
  };
}

// 첫 화면 빠른 응답(/catalog/initial)에 넣을 카드 수와 상품 수 한도(2026-11-30 관리자 신고 "처음 홈에 들어가면 3초 정도 모든 화면이 사과로 보인다").
// 예전에는 진열순서 앞 10개 상품만 묶음 없이 보내, 잘 팔리는 순 자동 진열로 맨 앞에 온 '부사 사과' 옵션 10개가 사과 카드 10장으로 보였다가
// 전체 목록이 오면 묶음 카드로 바뀌었습니다. 이제 전체 응답과 같은 묶음 규칙으로 첫 쪽(기본 12장) 카드를 정하고, 묶음은 옵션을 모두 보냅니다.
export const INITIAL_CATALOG_CARDS = 12;
export const INITIAL_CATALOG_MAX_PRODUCTS = 240;

/** 진열 순서대로 카드(묶음은 처음 나온 자리에 한 번)를 세워 앞 cardLimit장에 든 상품 id — 화면 buildCatalogCards와 같은 규칙 */
export function initialCatalogProductIds(orderedIds: string[], groups: Array<{ productIds: string[] }>, cardLimit = INITIAL_CATALOG_CARDS, productLimit = INITIAL_CATALOG_MAX_PRODUCTS) {
  const visible = new Set(orderedIds);
  const groupOf = new Map<string, string[]>();
  for (const group of groups) {
    const members = group.productIds.filter((id) => visible.has(id));
    for (const id of members) if (!groupOf.has(id)) groupOf.set(id, members);
  }
  const picked: string[] = [];
  const taken = new Set<string>();
  let cards = 0;
  for (const id of orderedIds) {
    if (cards >= cardLimit) break;
    if (taken.has(id)) continue;
    const members = groupOf.get(id) ?? [id];
    if (cards > 0 && picked.length + members.length > productLimit) break;
    for (const member of members) {
      if (taken.has(member)) continue;
      taken.add(member);
      picked.push(member);
    }
    cards += 1;
  }
  return picked;
}

export async function getPublicCatalogInitial() {
  const db = getDb();
  const soldOutSince = new Date(Date.now() - (7 * 24 * 60 * 60 * 1000)).toISOString();
  const visibleWhere = and(eq(products.isVisible, true), sql`${products.deletedAt} IS NULL`);
  const [categoryRows, orderRows, noticeRows, historyRows, soldOutRows, settingsRows, totalProductRows, policyRows, groupRows] = await Promise.all([
    db.select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.shippingType), asc(categories.sortOrder)),
    // 묶음을 정하는 데 필요한 칸만 공개 상품 전체에서(가벼움) — 자동 묶음은 전체 응답과 같은 규칙이라 카드·묶음 id가 같음
    db.select({ id: products.id, name: products.name, categoryId: products.categoryId, shippingType: products.shippingType, generalPrice: products.generalPrice })
      .from(products)
      .where(visibleWhere)
      .orderBy(asc(products.displayOrder), desc(products.updatedAt)),
    db.select().from(notices).where(eq(notices.isActive, true)).orderBy(desc(notices.isPinned), desc(notices.updatedAt)).limit(3),
    db.select().from(priceHistories).orderBy(desc(priceHistories.changedAt)).limit(30),
    db.select().from(catalogActivityLogs)
      .where(and(eq(catalogActivityLogs.eventType, "sold_out"), sql`${catalogActivityLogs.createdAt} >= ${soldOutSince}`))
      .orderBy(desc(catalogActivityLogs.createdAt))
      .limit(30),
    db.select().from(contentSettings),
    db.select({ count: sql<number>`count(*)` }).from(products).where(sql`${products.deletedAt} IS NULL`),
    publicShippingPolicyRows(),
    loadPublicGroupRows()
  ]);
  const allVisibleIds = new Set(orderRows.map((row) => row.id));
  const allGroups = [
    ...summarizePublicGroups(groupRows, allVisibleIds),
    ...autoGroupSummaries(
      orderRows,
      new Set(groupRows.map((row) => row.productId)),
      new Set(parseGroupExclusions(settingsRows.find((row) => row.key === PRODUCT_GROUP_EXCLUSIONS_KEY)?.value))
    )
  ];
  const pickedIds = initialCatalogProductIds(orderRows.map((row) => row.id), allGroups);
  const position = new Map(pickedIds.map((id, index) => [id, index]));
  const productRows = pickedIds.length > 0
    ? (await db.select().from(products).where(and(visibleWhere, inArray(products.id, pickedIds))))
      .sort((first, second) => (position.get(first.id) ?? 0) - (position.get(second.id) ?? 0))
    : [];
  const visibleProductIds = productRows.map((product) => product.id);
  const sentIds = new Set(visibleProductIds);
  const optionRows = visibleProductIds.length > 0
    ? await db.select().from(productOptions).where(inArray(productOptions.productId, visibleProductIds)).orderBy(asc(productOptions.productId), asc(productOptions.sortOrder))
    : [];
  const recentHistory = historyRows.filter((history) => history.field !== "costPrice" && isPublicPriceHistoryDate(history.changedAt));
  const recentSoldOutIssues = await publicSoldOutIssues(soldOutRows);
  const [subcategoryRows, categoryLinks] = await Promise.all([loadSubcategoryRows(), loadCategoryLinks(visibleProductIds)]);
  return {
    categories: categoryRows,
    subcategories: publicSubcategories(subcategoryRows),
    shippingPolicies: policyRows,
    products: attachCategoryLinks(publicProductView(productRows, optionRows), categoryLinks),
    // 보낸 상품이 든 묶음만(묶음 옵션은 모두 보냈으므로 전체 응답과 같은 카드) — 저장한 묶음 + 자동 묶음
    groups: allGroups
      .filter((group) => group.productIds.some((id) => sentIds.has(id)))
      .map((group) => ({ ...group, productIds: group.productIds.filter((id) => sentIds.has(id)) })),
    notices: noticeRows,
    priceHistory: enrichPriceHistory(recentHistory, productRows),
    recentSoldOutIssues,
    settings: Object.fromEntries(settingsRows.map((row) => [row.key, row.value])),
    isPartial: true,
    catalogTotals: {
      productCount: Number(totalProductRows[0]?.count ?? productRows.length),
      visibleProductCount: orderRows.length
    }
  };
}

export async function getPublicGuideSettings() {
  const settingsRows = await getDb()
    .select()
    .from(contentSettings)
    .where(sql`${contentSettings.key} IN ('guide', 'guide_sections')`);
  return {
    settings: Object.fromEntries(settingsRows.map((row) => [row.key, row.value]))
  };
}

export async function getPublicNotices() {
  const rows = await getDb()
    .select()
    .from(notices)
    .where(eq(notices.isActive, true))
    .orderBy(desc(notices.isPinned), desc(notices.updatedAt));
  return { notices: rows };
}

export async function getAdminCatalog() {
  const db = getDb();
  const [categoryRows, productRows, optionRows, noticeRows, historyRows, sourcingRows, settingsRows] = await Promise.all([
    db.select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.shippingType), asc(categories.sortOrder)),
    db.select().from(products).where(sql`${products.deletedAt} IS NULL`).orderBy(asc(products.displayOrder), desc(products.updatedAt)),
    db.select().from(productOptions).orderBy(asc(productOptions.productId), asc(productOptions.sortOrder)),
    db.select().from(notices).orderBy(desc(notices.updatedAt)),
    db.select().from(priceHistories).orderBy(desc(priceHistories.changedAt)).limit(1000),
    db.select().from(sourcingRequests).orderBy(desc(sourcingRequests.createdAt)).limit(200),
    db.select().from(contentSettings)
  ]);
  const [subcategoryRows, categoryLinks, categoryLinksReady] = await Promise.all([loadSubcategoryRows(), loadCategoryLinks(), categoryTreeReady()]);

  return {
    categories: categoryRows,
    subcategories: publicSubcategories(subcategoryRows),
    // 상품 여러 카테고리(migration 040)를 저장할 수 있는지(040 전 DB = 운영 DB를 쓰는 미리보기면 false)
    categoryLinksReady,
    products: attachCategoryLinks(attachOptions(productRows, optionRows), categoryLinks),
    notices: noticeRows,
    priceHistory: enrichPriceHistory(historyRows, productRows),
    sourcingRequests: sourcingRows,
    settings: Object.fromEntries(settingsRows.map((row) => [row.key, row.value]))
  };
}

/**
 * Admin product pages do not need notices, FAQ settings, sourcing requests, or
 * the complete audit log. Keep the hot path intentionally narrow so the
 * product list can render while the rest of the console remains untouched.
 */
export async function getAdminProductsCatalog(options: { preview?: boolean } = {}) {
  const db = getDb();
  // The product page only needs the product/option rows, category filters and
  // the audit-log count. Loading the full history payload plus two additional
  // count scans on every navigation made this hot path needlessly expensive
  // for the 2,000+ product catalog.
  const productQuery = db.select().from(products).where(sql`${products.deletedAt} IS NULL`).orderBy(asc(products.displayOrder), desc(products.updatedAt));
  const [categoryRows, productRows] = await Promise.all([
    db.select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.shippingType), asc(categories.sortOrder)),
    options.preview ? productQuery.limit(30) : productQuery
  ]);
  const productIds = productRows.map((product) => product.id);
  const [optionRows, historyCount, totalProductRows, visibleProductRows, soldOutProductRows, subcategoryRows, categoryLinks, categoryLinksReady] = await Promise.all([
    productIds.length > 0
      ? db.select().from(productOptions).where(inArray(productOptions.productId, productIds)).orderBy(asc(productOptions.productId), asc(productOptions.sortOrder))
      : Promise.resolve([]),
    db.select({ count: sql<number>`count(*)` }).from(priceHistories),
    options.preview ? db.select({ count: sql<number>`count(*)` }).from(products).where(sql`${products.deletedAt} IS NULL`) : Promise.resolve([{ count: 0 }]),
    options.preview ? db.select({ count: sql<number>`count(*)` }).from(products).where(and(eq(products.isVisible, true), sql`${products.deletedAt} IS NULL`)) : Promise.resolve([{ count: 0 }]),
    options.preview ? db.select({ count: sql<number>`count(*)` }).from(products).where(and(eq(products.isSoldOut, true), sql`${products.deletedAt} IS NULL`)) : Promise.resolve([{ count: 0 }]),
    loadSubcategoryRows(),
    loadCategoryLinks(options.preview ? productIds : undefined),
    categoryTreeReady()
  ]);
  const visibleProductCount = options.preview
    ? Number(visibleProductRows[0]?.count ?? 0)
    : productRows.reduce((count, product) => count + (product.isVisible ? 1 : 0), 0);
  return {
    categories: categoryRows,
    subcategories: publicSubcategories(subcategoryRows),
    categoryLinksReady,
    products: attachCategoryLinks(attachOptions(productRows, optionRows), categoryLinks),
    notices: [],
    priceHistory: [],
    priceHistoryCount: Number(historyCount[0]?.count ?? 0),
    isPartial: Boolean(options.preview),
    catalogTotals: {
      productCount: options.preview ? Number(totalProductRows[0]?.count ?? productRows.length) : productRows.length,
      visibleProductCount,
      soldOutProductCount: options.preview
        ? Number(soldOutProductRows[0]?.count ?? 0)
        : productRows.reduce((count, product) => count + (product.isSoldOut ? 1 : 0), 0)
    },
    sourcingRequests: [],
    settings: {}
  };
}

// 상품 카테고리 화면: 1차 카테고리와 2차·3차 카테고리(트리), 칸마다 상품 수(대표 카테고리 + 함께 넣은 카테고리, 상품마다 한 번).
// primaryCount = 대표 카테고리로 든 상품 수(1차만). ready false = migration 040 전(3차 칸·여러 카테고리 없음).
export async function getAdminCategoriesSummary() {
  const db = getDb();
  const [rows, primaryRows, tree, ready] = await Promise.all([
    db.select({ id: categories.id, name: categories.name, shippingType: categories.shippingType, sortOrder: categories.sortOrder, isActive: categories.isActive })
      .from(categories)
      .where(eq(categories.isActive, true))
      .orderBy(asc(categories.shippingType), asc(categories.sortOrder)),
    db.select({ categoryId: products.categoryId, count: sql<number>`count(*)` }).from(products).where(sql`${products.deletedAt} IS NULL`).groupBy(products.categoryId),
    loadCategoryTree(),
    categoryTreeReady()
  ]);
  const counts = await categoryProductCounts(tree.index);
  const primary = new Map(primaryRows.map((row) => [row.categoryId, Number(row.count)]));
  return {
    ready,
    categories: rows.map((row) => ({ ...row, productCount: counts.get(row.id) ?? 0, primaryCount: primary.get(row.id) ?? 0 })),
    subcategories: tree.subs.map((sub) => ({ ...publicSubcategories([sub])[0], productCount: counts.get(sub.id) ?? 0 }))
  };
}

// 상품 저장에 필요한 배송 정책 칸만 읽습니다(새 칸이 없는 DB에서도 상품 저장이 되도록).
function productPolicyColumns() {
  return { id: shippingPolicies.id, name: shippingPolicies.name, shippingType: shippingPolicies.shippingType, courier: shippingPolicies.courier, feeLabel: shippingPolicies.feeLabel };
}

// 관리자 배송 정책 목록: 정책마다 연결된(삭제되지 않은) 상품 수를 함께 돌려줍니다.
export async function getShippingPolicies() {
  const db = getDb();
  const [rows, counts] = await Promise.all([
    db.select().from(shippingPolicies).orderBy(asc(shippingPolicies.sortOrder), asc(shippingPolicies.name))
      // migration 025 전 DB(미리보기)에서는 예전 칸만 읽습니다.
      .catch(async () => {
        const legacyColumns = {
          ...publicPolicyLegacyColumns(),
          isActive: shippingPolicies.isActive,
          sortOrder: shippingPolicies.sortOrder,
          createdAt: shippingPolicies.createdAt,
          updatedAt: shippingPolicies.updatedAt
        };
        const legacy = await db.select(legacyColumns).from(shippingPolicies).orderBy(asc(shippingPolicies.sortOrder), asc(shippingPolicies.name));
        return legacy.map((row) => ({ ...row, rateType: null, rateTiers: null, unitLabel: null, freeWholeOrder: false, policyCode: null }));
      }),
    db.select({ policyId: products.shippingPolicyId, count: sql<number>`count(*)` }).from(products)
      .where(and(sql`${products.deletedAt} IS NULL`, sql`${products.shippingPolicyId} IS NOT NULL`))
      .groupBy(products.shippingPolicyId)
  ]);
  const countByPolicy = new Map(counts.map((row) => [row.policyId, Number(row.count)]));
  return {
    policies: rows.map((row) => ({ ...row, rateTiers: parseRateTiers(row.rateTiers), productCount: countByPolicy.get(row.id) ?? 0 }))
  };
}

function shippingPolicyResponse<T extends { rateTiers: string | null }>(row: T) {
  return { ...row, rateTiers: parseRateTiers(row.rateTiers) };
}

// 배송비 코드: 비우면 발주오라처럼 SP + 숫자로 자동 부여하고, 다른 정책과 겹치면 저장하지 않습니다.
async function ensurePolicyCode(input: ShippingPolicyInput, currentId?: string) {
  if (!input.rateType && !input.policyCode) return input;
  const policyCode = input.policyCode?.trim() || `SP${Date.now()}`;
  const duplicate = await getDb().select({ id: shippingPolicies.id }).from(shippingPolicies).where(eq(shippingPolicies.policyCode, policyCode)).limit(1);
  if (duplicate[0] && duplicate[0].id !== currentId) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", `배송비 코드 ${policyCode}는 이미 다른 정책에서 쓰고 있습니다.`, 400);
  }
  return { ...input, policyCode };
}

// migration 025(새 배송비 칸)가 아직 적용되지 않은 DB(운영 DB를 함께 쓰는 미리보기)에서 저장하려는 경우
function isMissingRateColumns(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((text) => text.includes("no such column"));
}
const MISSING_RATE_COLUMNS_MESSAGE = "새 배송비 정책 칸이 아직 운영 DB에 없습니다(운영 배포 때 migration 025로 추가됩니다). 운영 배포 후 다시 저장해 주세요.";

async function withRateColumns<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    if (isMissingRateColumns(error)) throw new DatabaseError("DATABASE_QUERY_FAILED", MISSING_RATE_COLUMNS_MESSAGE, 409);
    throw error;
  }
}

export async function createShippingPolicy(input: ShippingPolicyInput) {
  return withRateColumns(() => insertShippingPolicy(input));
}

async function insertShippingPolicy(input: ShippingPolicyInput) {
  const now = new Date().toISOString();
  const values = shippingPolicyValues(await ensurePolicyCode(input));
  const rows = await getDb().insert(shippingPolicies).values({
    id: crypto.randomUUID(),
    ...values,
    createdAt: now,
    updatedAt: now
  }).returning();
  return shippingPolicyResponse(rows[0]);
}

export async function updateShippingPolicy(id: string, input: ShippingPolicyInput) {
  return withRateColumns(() => saveShippingPolicy(id, input));
}

async function saveShippingPolicy(id: string, input: ShippingPolicyInput) {
  const checked = await ensurePolicyCode(input, id);
  const rows = await getDb().update(shippingPolicies).set({
    ...shippingPolicyValues(checked),
    updatedAt: new Date().toISOString()
  }).where(eq(shippingPolicies.id, id)).returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "배송 정책을 찾을 수 없습니다.", 404);
  return shippingPolicyResponse(rows[0]);
}

export async function removeShippingPolicy(id: string) {
  const linked = await getDb().select({ id: products.id }).from(products).where(eq(products.shippingPolicyId, id)).limit(1);
  if (linked[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "상품이 연결된 배송 정책은 삭제할 수 없습니다.", 409);
  const rows = await getDb().delete(shippingPolicies).where(eq(shippingPolicies.id, id)).returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "배송 정책을 찾을 수 없습니다.", 404);
  return rows[0];
}

export async function getAdminNoticesCatalog() {
  const db = getDb();
  const [noticeRows, settingsRows] = await Promise.all([
    db.select().from(notices).orderBy(desc(notices.updatedAt)),
    db.select().from(contentSettings)
  ]);
  return {
    categories: [],
    products: [],
    notices: noticeRows,
    priceHistory: [],
    sourcingRequests: [],
    settings: Object.fromEntries(settingsRows.map((row) => [row.key, row.value]))
  };
}

export async function getAdminHistoryCatalog() {
  const db = getDb();
  const [historyRows, productRows, historyCount] = await Promise.all([
    db.select().from(priceHistories).orderBy(desc(priceHistories.changedAt)).limit(1000),
    db.select().from(products).where(sql`${products.deletedAt} IS NULL`),
    db.select({ count: sql<number>`count(*)` }).from(priceHistories)
  ]);
  return {
    categories: [],
    products: [],
    notices: [],
    priceHistory: enrichPriceHistory(historyRows, productRows),
    priceHistoryCount: Number(historyCount[0]?.count ?? 0),
    sourcingRequests: [],
    settings: {}
  };
}

type PartnerDealRow = typeof partnerDeals.$inferSelect;

function toPartnerDeal(row: PartnerDealRow): PartnerDeal {
  let history: PartnerDealHistory[] = [];
  try {
    const parsed = row.history ? JSON.parse(row.history) as unknown : [];
    if (Array.isArray(parsed)) history = parsed as PartnerDealHistory[];
  } catch {
    history = [];
  }
  return {
    requestId: row.requestId,
    stage: row.stage,
    contractType: row.contractType ?? null,
    commissionRate: row.commissionRate ?? null,
    contractMemo: row.contractMemo ?? null,
    contactedAt: row.contactedAt ?? null,
    closedAt: row.closedAt ?? null,
    history,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

// 진행 단계 표(partner_deals)는 migration 030 전 DB(운영 DB를 쓰는 미리보기)에는 없으므로, 읽지 못하면 비워 둡니다.
async function partnerDealsFor(ids: string[]) {
  if (ids.length === 0) return new Map<string, PartnerDeal>();
  try {
    const rows: PartnerDealRow[] = [];
    for (let index = 0; index < ids.length; index += 400) {
      rows.push(...await getDb().select().from(partnerDeals).where(inArray(partnerDeals.requestId, ids.slice(index, index + 400))));
    }
    return new Map(rows.map((row) => [row.requestId, toPartnerDeal(row)]));
  } catch {
    return new Map<string, PartnerDeal>();
  }
}

// 입점 신청 → 공급사 연결(이은 공급사·정산 방식·계정). 읽지 못해도 신청 목록은 그대로 보여 줍니다.
async function safePartnerSupplierLinks(requests: Array<{ id: string; companyName: string | null }>) {
  try {
    return await partnerSupplierLinksFor(requests);
  } catch (error) {
    console.warn("[partner] supplier links unavailable", error instanceof Error ? error.message : error);
    return new Map<string, PartnerSupplierLink>();
  }
}

export async function getAdminSourcingCatalog() {
  // 입점 신청이 차곡차곡 쌓이도록 최근 2,000건까지 모두 보여 줍니다(예전 200건).
  const rows = await getDb()
    .select()
    .from(sourcingRequests)
    .orderBy(desc(sourcingRequests.createdAt))
    .limit(2000);
  const partners = rows.filter((row) => row.requestType === "partner");
  const [deals, links] = await Promise.all([partnerDealsFor(partners.map((row) => row.id)), safePartnerSupplierLinks(partners)]);
  return {
    categories: [],
    products: [],
    notices: [],
    priceHistory: [],
    sourcingRequests: rows.map((row) => (row.requestType === "partner" ? { ...row, deal: deals.get(row.id) ?? null, supplierLink: links.get(row.id) ?? null } : row)),
    settings: {}
  };
}

/** 입점 신청 하나(진행 단계·공급사 연결 포함) — 저장·공급사 등록 뒤 화면이 바로 새 값을 받습니다. */
export async function getPartnerRequestView(id: string) {
  const request = await partnerRequestById(id);
  const [deals, links] = await Promise.all([partnerDealsFor([id]), safePartnerSupplierLinks([request])]);
  return { ...request, deal: deals.get(id) ?? null, supplierLink: links.get(id) ?? null };
}

export type PartnerDealInput = {
  stage: PartnerStage;
  contractType?: PartnerContractType | null;
  commissionRate?: number | null;
  contractMemo?: string | null;
  note?: string | null;
};

// 진행 단계·계약 조건 저장: 단계가 바뀌거나 계약 조건이 바뀌면 기록(history)에 남기고, 기존 처리 상태(접수/검토중/완료)도 맞춥니다.
export async function updatePartnerDeal(id: string, input: PartnerDealInput) {
  const request = await partnerRequestById(id);
  const db = getDb();
  const now = new Date().toISOString();
  const previousRows = await db.select().from(partnerDeals).where(eq(partnerDeals.requestId, id)).limit(1);
  const previous = previousRows[0] ? toPartnerDeal(previousRows[0]) : null;
  const contracted = input.stage === "contracted";
  const contractType = contracted ? input.contractType ?? null : null;
  const commissionRate = contracted && contractType === "commission" && input.commissionRate != null ? Math.round(input.commissionRate * 100) / 100 : null;
  const contractMemo = input.contractMemo?.trim() || null;
  const changed = !previous
    || previous.stage !== input.stage
    || previous.contractType !== contractType
    || previous.commissionRate !== commissionRate
    || Boolean(input.note?.trim());
  const history = [...(previous?.history ?? [])];
  if (changed) history.push({ at: now, stage: input.stage, contractType, commissionRate, memo: input.note?.trim() || null });
  const reachedContact = input.stage !== "received";
  const values = {
    stage: input.stage,
    contractType,
    commissionRate,
    contractMemo,
    contactedAt: reachedContact ? previous?.contactedAt ?? now : null,
    closedAt: input.stage === "contracted" || input.stage === "declined" ? (previous && previous.stage === input.stage ? previous.closedAt ?? now : now) : null,
    history: JSON.stringify(history.slice(-100)),
    updatedAt: now
  };
  await db.insert(partnerDeals).values({ requestId: id, createdAt: now, ...values }).onConflictDoUpdate({ target: partnerDeals.requestId, set: values });
  await db.update(sourcingRequests).set({ status: partnerStageToStatus(input.stage), updatedAt: now }).where(eq(sourcingRequests.id, request.id));
  return getPartnerRequestView(id);
}

export async function getAdminOverview() {
  const db = getDb();
  const [allProducts, visibleProducts, soldOutProducts, historyCount, sourcingCounts, recentNotices] = await Promise.all([
    db.select({ count: sql<number>`count(*)` }).from(products).where(sql`${products.deletedAt} IS NULL`),
    db.select({ count: sql<number>`count(*)` }).from(products).where(and(eq(products.isVisible, true), sql`${products.deletedAt} IS NULL`)),
    db.select({ count: sql<number>`count(*)` }).from(products).where(and(eq(products.isSoldOut, true), sql`${products.deletedAt} IS NULL`)),
    db.select({ count: sql<number>`count(*)` }).from(priceHistories),
    Promise.all((["received", "reviewing", "completed"] as const).map(async (status) => {
      const rows = await db.select({ count: sql<number>`count(*)` }).from(sourcingRequests).where(eq(sourcingRequests.status, status));
      return [status, Number(rows[0]?.count ?? 0)] as const;
    })),
    db.select().from(notices).where(eq(notices.isActive, true)).orderBy(desc(notices.isPinned), desc(notices.updatedAt)).limit(4)
  ]);
  const productCount = Number(allProducts[0]?.count ?? 0);
  const sourcing = Object.fromEntries(sourcingCounts) as Record<"received" | "reviewing" | "completed", number>;
  return {
    productCount,
    visibleProductCount: Number(visibleProducts[0]?.count ?? 0),
    soldOutProductCount: Number(soldOutProducts[0]?.count ?? 0),
    groupProductCount: 0,
    generalProductCount: productCount,
    priceHistoryCount: Number(historyCount[0]?.count ?? 0),
    sourcingCounts: {
      all: sourcing.received + sourcing.reviewing + sourcing.completed,
      received: sourcing.received,
      reviewing: sourcing.reviewing,
      completed: sourcing.completed
    },
    recentNotices
  };
}

// options.quiet: 신규 등록·품절 기록(공개 '신규상품'·'품절이슈'·이번 달 상품 현황)을 남기지 않습니다 — 발주오라와 한꺼번에 맞출 때
// (오래전부터 발주오라에 있던 상품을 DB센터로 가져오는 것이라 '오늘 새로 들어옴·오늘 품절'이 아님).
export async function createProduct(input: ProductInput, options: { quiet?: boolean } = {}) {
  const db = getDb();
  const updatedAt = new Date().toISOString();
  const normalizedSaleFields = await normalizeSaleFields(input);
  const selectedShippingPolicy = input.shippingPolicyId
    ? (await db.select(productPolicyColumns()).from(shippingPolicies).where(eq(shippingPolicies.id, input.shippingPolicyId)).limit(1))[0]
    : null;
  if (input.shippingPolicyId && !selectedShippingPolicy) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "선택한 배송 정책을 찾을 수 없습니다.", 400);
  }
  if (selectedShippingPolicy && selectedShippingPolicy.shippingType !== input.shippingType) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "배송 정책과 상품 배송유형이 일치하지 않습니다.", 400);
  }
  // 상품코드는 중복될 수 없습니다(같은 코드가 있으면 DB 오류 대신 안내).
  const requestedCode = input.productCode?.trim();
  if (requestedCode) {
    const duplicate = await db.select({ id: products.id, name: products.name }).from(products).where(eq(products.productCode, requestedCode)).limit(1);
    if (duplicate[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", `상품코드 ${requestedCode}는 이미 '${duplicate[0].name}' 상품에서 쓰고 있습니다.`, 409);
  }
  // 새로 등록한 상품이 목록 맨 위에 오도록 현재 가장 앞 순서보다 앞에 둡니다(진열순서 관리에서 다시 옮길 수 있음).
  const minimumOrderRows = await db
    .select({ value: sql<number>`coalesce(min(${products.displayOrder}), 0)` })
    .from(products)
    .where(sql`${products.deletedAt} IS NULL`);
  const displayOrder = Number(minimumOrderRows[0]?.value ?? 0) - 10;
  const productInput = { ...input };
  delete productInput.options;
  const id = crypto.randomUUID();
  // 상품·옵션·신규 등록 기록을 한 번에 저장합니다(중간 실패 시 모두 되돌림).
  const { product, normalizedOptions } = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(products)
      .values({
        id,
        ...productInput,
        productCode: input.productCode?.trim() || `DG-${id.slice(0, 8).toUpperCase()}`,
        imageUrl: input.imageUrl || null,
        supplierName: input.supplierName?.trim() || null,
        salePrice: normalizedSaleFields.salePrice,
        salePriceMode: normalizedSaleFields.salePriceMode,
        saleStartMonth: normalizedSaleFields.saleStartMonth,
        saleEndMonth: normalizedSaleFields.saleEndMonth,
        isAlwaysOnSale: normalizedSaleFields.isAlwaysOnSale,
        displayOrder,
        shippingFee: selectedShippingPolicy
          ? `${selectedShippingPolicy.name}${selectedShippingPolicy.feeLabel ? ` [${selectedShippingPolicy.feeLabel}]` : ""}`
          : input.shippingFee || "무료",
        courier: selectedShippingPolicy?.courier || input.courier || null,
        isVisible: input.isVisible ?? true,
        isSoldOut: input.isSoldOut ?? false,
        isSeasonEnded: !(input.isSoldOut ?? false) && Boolean(input.isSeasonEnded),
        updatedAt
      })
      .returning();
    const product = rows[0];
    if (!product) throw new DatabaseError("DATABASE_QUERY_FAILED", "상품을 등록하지 못했습니다.", 502);
    const normalizedOptions = normalizedSaleFields.options.map((option, index) => ({
      id: option.id || crypto.randomUUID(),
      productId: product.id,
      name: option.name,
      costPrice: option.costPrice,
      aPrice: option.aPrice,
      generalPrice: option.generalPrice,
      salePrice: option.salePrice,
      salePriceMode: option.salePriceMode,
      isSoldOut: option.isSoldOut ?? false,
      sortOrder: option.sortOrder ?? (index + 1) * 10,
      updatedAt
    }));
    if (normalizedOptions.length > 0) await tx.insert(productOptions).values(normalizedOptions);
    if (!options.quiet) await tx.insert(catalogActivityLogs).values([
      {
        productId: product.id,
        productName: product.name,
        eventType: "new_product",
        createdAt: updatedAt
      },
      ...(product.isSoldOut ? [{
        productId: product.id,
        productName: product.name,
        eventType: "sold_out" as const,
        createdAt: updatedAt
      }] : []),
      ...normalizedOptions.filter((option) => option.isSoldOut).map((option) => ({
        productId: product.id,
        productName: product.name,
        optionId: option.id,
        optionName: option.name,
        eventType: "sold_out" as const,
        createdAt: updatedAt
      }))
    ]);
    return { product, normalizedOptions };
  });
  return { ...product, options: normalizedOptions };
}

// 엑셀 업로드 복원용: 삭제(숨김 + deletedAt)된 상품의 코드·이름. 삭제된 상품도 상품코드를 계속 갖고 있습니다.
export async function getDeletedProductsForRestore() {
  return getDb().select({ id: products.id, productCode: products.productCode, name: products.name }).from(products).where(sql`${products.deletedAt} IS NOT NULL`);
}

// 삭제된 상품을 다시 살려 진열순서 맨 앞에 둡니다. 가격·이름은 이어서 updateProduct로 저장합니다(가격 이력 기록).
export async function restoreDeletedProduct(id: string) {
  const db = getDb();
  const top = await db.select({ value: sql<number>`coalesce(min(${products.displayOrder}), 0)` }).from(products).where(sql`${products.deletedAt} IS NULL`);
  const rows = await db.update(products)
    .set({ deletedAt: null, displayOrder: Number(top[0]?.value ?? 0) - 10, updatedAt: new Date().toISOString() })
    .where(and(eq(products.id, id), sql`${products.deletedAt} IS NOT NULL`))
    .returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "복원할 삭제 상품을 찾을 수 없습니다.", 404);
  const optionRows = await db.select().from(productOptions).where(eq(productOptions.productId, id)).orderBy(asc(productOptions.sortOrder));
  return { ...rows[0], options: optionRows };
}

// options.quiet: 가격변동 이력·품절/재입고 기록(공개 '가격변동'·'품절이슈')을 남기지 않습니다 — 발주오라와 한꺼번에 맞출 때만 씀.
export async function updateProduct(id: string, input: ProductInput, changedBy: string, options: { quiet?: boolean } = {}) {
  const db = getDb();
  const previous = await db.select().from(products).where(eq(products.id, id)).limit(1);
  if (!previous[0]) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "상품을 찾을 수 없습니다.", 404);
  }

  const previousOptions = await db
    .select()
    .from(productOptions)
    .where(eq(productOptions.productId, id))
    .orderBy(asc(productOptions.sortOrder));
  const changedAt = new Date().toISOString();
  const normalizedSaleFields = await normalizeSaleFields(input);
  const selectedShippingPolicy = input.shippingPolicyId
    ? (await db.select(productPolicyColumns()).from(shippingPolicies).where(eq(shippingPolicies.id, input.shippingPolicyId)).limit(1))[0]
    : null;
  if (input.shippingPolicyId && !selectedShippingPolicy) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "선택한 배송 정책을 찾을 수 없습니다.", 400);
  }
  if (selectedShippingPolicy && selectedShippingPolicy.shippingType !== input.shippingType) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "배송 정책과 상품 배송유형이 일치하지 않습니다.", 400);
  }
  const productInput = { ...input };
  delete productInput.options;
  const normalizedOptions = normalizedSaleFields.options.map((option, index) => ({
    id: option.id || crypto.randomUUID(),
    productId: id,
    name: option.name,
    costPrice: option.costPrice,
    aPrice: option.aPrice,
    generalPrice: option.generalPrice,
    salePrice: option.salePrice,
    salePriceMode: option.salePriceMode,
    isSoldOut: option.isSoldOut ?? false,
    sortOrder: option.sortOrder ?? (index + 1) * 10,
    updatedAt: changedAt
  }));

  // 상품·가격이력·활동기록·옵션을 한 번에 저장합니다. 중간에 실패하면 모두 되돌려 반쯤 저장된 상품이 남지 않게 합니다.
  const { updated } = await db.transaction(async (tx) => {
    const updated = await tx
      .update(products)
      .set({
        ...productInput,
        productCode: input.productCode?.trim() || previous[0].productCode || `DG-${id.slice(0, 8).toUpperCase()}`,
        imageUrl: input.imageUrl || null,
        supplierName: input.supplierName?.trim() || null,
        salePrice: normalizedSaleFields.salePrice,
        salePriceMode: normalizedSaleFields.salePriceMode,
        saleStartMonth: normalizedSaleFields.saleStartMonth,
        saleEndMonth: normalizedSaleFields.saleEndMonth,
        isAlwaysOnSale: normalizedSaleFields.isAlwaysOnSale,
        shippingFee: selectedShippingPolicy
          ? `${selectedShippingPolicy.name}${selectedShippingPolicy.feeLabel ? ` [${selectedShippingPolicy.feeLabel}]` : ""}`
          : input.shippingFee || "무료",
        courier: selectedShippingPolicy?.courier || input.courier || null,
        isVisible: input.isVisible ?? true,
        isSoldOut: input.isSoldOut ?? false,
        // 시즌종료: 값을 보내지 않은 저장(엑셀·일괄 변경 등)은 기존 값을 그대로 두고, 품절이면 끕니다.
        isSeasonEnded: !(input.isSoldOut ?? false) && (input.isSeasonEnded ?? previous[0].isSeasonEnded ?? false),
        updatedAt: changedAt
      })
      .where(eq(products.id, id))
      .returning();

    const changes: Array<{
      field: "costPrice" | "aPrice" | "generalPrice" | "salePrice";
      oldPrice: number;
      newPrice: number;
      optionId?: string;
      optionName?: string;
    }> = [];
    if (previous[0].costPrice !== input.costPrice) {
      changes.push({ field: "costPrice", oldPrice: previous[0].costPrice, newPrice: input.costPrice });
    }
    if (previous[0].aPrice !== input.aPrice) {
      changes.push({ field: "aPrice", oldPrice: previous[0].aPrice, newPrice: input.aPrice });
    }
    if (previous[0].generalPrice !== input.generalPrice) {
      changes.push({ field: "generalPrice", oldPrice: previous[0].generalPrice, newPrice: input.generalPrice });
    }
    if ((previous[0].salePrice ?? 0) !== (normalizedSaleFields.salePrice ?? 0)) {
      changes.push({
        field: "salePrice",
        oldPrice: previous[0].salePrice ?? 0,
        newPrice: normalizedSaleFields.salePrice ?? 0
      });
    }

    for (const option of normalizedOptions) {
      const prior = previousOptions.find((item) => item.id === option.id);
      if (!prior) continue;
      if (prior.costPrice !== option.costPrice) {
        changes.push({
          field: "costPrice",
          oldPrice: prior.costPrice,
          newPrice: option.costPrice,
          optionId: option.id,
          optionName: option.name
        });
      }
      if (prior.aPrice !== option.aPrice) {
        changes.push({
          field: "aPrice",
          oldPrice: prior.aPrice,
          newPrice: option.aPrice,
          optionId: option.id,
          optionName: option.name
        });
      }
      if (prior.generalPrice !== option.generalPrice) {
        changes.push({
          field: "generalPrice",
          oldPrice: prior.generalPrice,
          newPrice: option.generalPrice,
          optionId: option.id,
          optionName: option.name
        });
      }
      if ((prior.salePrice ?? 0) !== (option.salePrice ?? 0)) {
        changes.push({
          field: "salePrice",
          oldPrice: prior.salePrice ?? 0,
          newPrice: option.salePrice ?? 0,
          optionId: option.id,
          optionName: option.name
        });
      }
    }

    if (changes.length > 0 && !options.quiet) {
      await tx.insert(priceHistories).values(
        changes.map((item) => ({
          productId: id,
          productName: input.name,
          optionId: item.optionId || null,
          optionName: item.optionName || null,
          field: item.field,
          oldPrice: item.oldPrice,
          newPrice: item.newPrice,
          changedBy,
          changedAt
        }))
      );
    }

    const activityChanges: Array<typeof catalogActivityLogs.$inferInsert> = [];
    if (previous[0].isSoldOut !== (input.isSoldOut ?? false)) {
      activityChanges.push({
        productId: id,
        productName: input.name,
        eventType: input.isSoldOut ? "sold_out" : "restocked",
        createdAt: changedAt
      });
    }
    for (const option of normalizedOptions) {
      const prior = previousOptions.find((item) => item.id === option.id);
      if (prior && prior.isSoldOut !== option.isSoldOut) {
        activityChanges.push({
          productId: id,
          productName: input.name,
          optionId: option.id,
          optionName: option.name,
          eventType: option.isSoldOut ? "sold_out" : "restocked",
          createdAt: changedAt
        });
      } else if (!prior && option.isSoldOut) {
        activityChanges.push({
          productId: id,
          productName: input.name,
          optionId: option.id,
          optionName: option.name,
          eventType: "sold_out",
          createdAt: changedAt
        });
      }
    }
    if (activityChanges.length > 0 && !options.quiet) await tx.insert(catalogActivityLogs).values(activityChanges);

    await tx.delete(productOptions).where(eq(productOptions.productId, id));
    if (normalizedOptions.length > 0) await tx.insert(productOptions).values(normalizedOptions);
    return { updated, changes };
  });

  // 대표 카테고리를 바꾸면 함께 넣은 카테고리(040)도 맞춥니다: 예전 대표 카테고리 아래 칸은 빼고 새 대표 카테고리를 넣음.
  if (previous[0].categoryId !== input.categoryId) {
    try {
      await adjustLinksForPrimaryChange(id, previous[0].categoryId, input.categoryId);
    } catch (error) {
      console.error(`[category-tree] ${id.slice(0, 8)} 함께 넣은 카테고리 맞추기 실패`, error instanceof Error ? error.message : error);
    }
  }

  return { ...updated[0], options: normalizedOptions };
}

export async function updateProductDisplayOrder(items: Array<{ id: string; displayOrder: number }>) {
  if (items.length === 0) return { updated: 0 };
  const uniqueIds = new Set(items.map((item) => item.id));
  if (uniqueIds.size !== items.length) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "중복된 상품이 포함되어 있습니다.", 400);
  }
  const db = getDb();
  const existingRows = await db
    .select({ id: products.id })
    .from(products)
    .where(and(inArray(products.id, [...uniqueIds]), sql`${products.deletedAt} IS NULL`));
  if (existingRows.length !== items.length) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", "노출순서를 변경할 상품을 찾을 수 없습니다.", 404);
  }
  await db.transaction(async (transaction) => {
    for (const item of items) {
      await transaction
        .update(products)
        .set({ displayOrder: item.displayOrder })
        .where(eq(products.id, item.id));
    }
  });
  return { updated: items.length };
}

export async function removeProduct(id: string) {
  const db = getDb();
  const previous = await db.select().from(products).where(eq(products.id, id)).limit(1);
  if (!previous[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "상품을 찾을 수 없습니다.", 404);
  const deletedAt = new Date().toISOString();
  const rows = await db.update(products).set({
    isVisible: false,
    deletedAt,
    updatedAt: deletedAt
  }).where(eq(products.id, id)).returning();
  return rows[0];
}

// 여러 상품 삭제: 먼저 모두 있는지 확인한 뒤, 한 개씩 기존 삭제와 똑같이 처리합니다(숨김 + 삭제 표시).
export async function removeProducts(ids: string[]) {
  const unique = [...new Set(ids)];
  const found = await getDb().select({ id: products.id }).from(products)
    .where(and(inArray(products.id, unique), sql`${products.deletedAt} IS NULL`));
  if (found.length !== unique.length) {
    throw new DatabaseError("DATABASE_QUERY_FAILED", `선택한 상품 ${unique.length - found.length}개를 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요.`, 404);
  }
  for (const id of unique) await removeProduct(id);
  return { deleted: unique.length };
}

export async function getSuppliers(includeInactive = false) {
  const query = getDb().select().from(suppliers);
  const rows = includeInactive
    ? await query.orderBy(asc(suppliers.name))
    : await query.where(eq(suppliers.isActive, true)).orderBy(asc(suppliers.name));
  return { suppliers: rows };
}

export async function createSupplier(input: SupplierInput) {
  const now = new Date().toISOString();
  const name = input.name.trim();
  if (!name) throw new DatabaseError("DATABASE_QUERY_FAILED", "매입처명을 입력해 주세요.", 400);
  const existing = await getDb().select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.name, name)).limit(1);
  if (existing[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "이미 등록된 매입처입니다.", 409);
  const rows = await getDb().insert(suppliers).values({
    id: crypto.randomUUID(),
    name,
    businessNumber: input.businessNumber?.trim() || null,
    representative: input.representative?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    memo: input.memo?.trim() || null,
    isActive: input.isActive ?? true,
    createdAt: now,
    updatedAt: now
  }).returning();
  // 영구 삭제했던 이름으로 다시 등록하면 그 이름의 정산·주문 동기화 자동 등록을 다시 씀(2026-12-08)
  await forgetDeletedSupplier(name);
  return rows[0];
}

export async function updateSupplier(id: string, input: SupplierInput) {
  const now = new Date().toISOString();
  const name = input.name.trim();
  if (!name) throw new DatabaseError("DATABASE_QUERY_FAILED", "매입처명을 입력해 주세요.", 400);
  const duplicate = await getDb().select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.name, name), sql`${suppliers.id} <> ${id}`)).limit(1);
  if (duplicate[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "이미 등록된 매입처입니다.", 409);
  const rows = await getDb().update(suppliers).set({
    name,
    businessNumber: input.businessNumber?.trim() || null,
    representative: input.representative?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    memo: input.memo?.trim() || null,
    isActive: input.isActive ?? true,
    updatedAt: now
  }).where(eq(suppliers.id, id)).returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "매입처를 찾을 수 없습니다.", 404);
  await forgetDeletedSupplier(name);
  return rows[0];
}

export async function removeSupplier(id: string) {
  const rows = await getDb().update(suppliers).set({
    isActive: false,
    updatedAt: new Date().toISOString()
  }).where(eq(suppliers.id, id)).returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "매입처를 찾을 수 없습니다.", 404);
  return rows[0];
}

export async function createCategory(input: CategoryInput) {
  const rows = await getDb()
    .insert(categories)
    .values({
      ...input,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
      updatedAt: new Date().toISOString()
    })
    .returning();
  return rows[0];
}

export async function updateCategory(id: string, input: CategoryInput) {
  const rows = await getDb()
    .update(categories)
    .set({
      ...input,
      sortOrder: input.sortOrder ?? 0,
      isActive: input.isActive ?? true,
      updatedAt: new Date().toISOString()
    })
    .where(eq(categories.id, id))
    .returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "카테고리를 찾을 수 없습니다.", 404);
  return rows[0];
}

export async function removeCategory(id: string) {
  const linked = await getDb().select({ id: products.id }).from(products).where(and(eq(products.categoryId, id), sql`${products.deletedAt} IS NULL`)).limit(1);
  if (linked[0] || await categoryHasLinkedProducts([id], id)) throw new DatabaseError("DATABASE_QUERY_FAILED", "상품이 연결된 카테고리는 삭제할 수 없습니다.", 409);
  const children = await getDb().select({ id: subcategories.id }).from(subcategories).where(eq(subcategories.categoryId, id)).limit(1);
  if (children[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "2차 카테고리가 있는 카테고리는 2차 카테고리를 먼저 지워 주세요.", 409);
  const rows = await getDb().delete(categories).where(eq(categories.id, id)).returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "카테고리를 찾을 수 없습니다.", 404);
  return rows[0];
}

// ─── 2차·3차 카테고리(migration 035, 3차 040) ───────────────────────────────────
// 1차 카테고리 아래 2차, 2차 아래 3차(발주오라 브랜드별 > 국내 건강식품 > 광동365처럼). 상품은 함께 넣은 카테고리(040)로 넣습니다.

export async function listSubcategories() {
  return loadSubcategoryRows();
}

async function assertUniqueSubcategory(categoryId: string, parentId: string | null, name: string, exceptId?: string) {
  const siblings = (await loadSubcategoryRows()).filter((row) => row.categoryId === categoryId && (row.parentId ?? null) === parentId);
  if (siblings.some((row) => row.id !== exceptId && row.name.trim() === name)) throw new DatabaseError("DATABASE_QUERY_FAILED", parentId ? "같은 이름의 3차 카테고리가 이미 있습니다." : "같은 이름의 2차 카테고리가 이미 있습니다.", 409);
  return siblings;
}

export async function createSubcategory(input: { categoryId: string; name: string; parentId?: string | null; sortOrder?: number }) {
  const db = getDb();
  const name = input.name.trim();
  const [parent] = await db.select({ id: categories.id }).from(categories).where(and(eq(categories.id, input.categoryId), eq(categories.isActive, true))).limit(1);
  if (!parent) throw new DatabaseError("DATABASE_QUERY_FAILED", "1차 카테고리를 찾을 수 없습니다.", 404);
  const ready = await categoryTreeReady();
  const parentId = input.parentId || null;
  if (parentId) {
    if (!ready) throw new DatabaseError("DATABASE_QUERY_FAILED", CATEGORY_TREE_NOT_READY_MESSAGE, 409);
    const rows = await loadSubcategoryRows();
    const parentSub = rows.find((row) => row.id === parentId);
    if (!parentSub || parentSub.categoryId !== input.categoryId) throw new DatabaseError("DATABASE_QUERY_FAILED", "위 카테고리(2차)를 찾을 수 없습니다.", 404);
    const tree = buildCategoryTreeIndex([{ id: input.categoryId, name: "", sortOrder: 0 }], rows.filter((row) => row.categoryId === input.categoryId));
    if ((tree.nodes.get(parentId)?.depth ?? 9) >= 3) throw new DatabaseError("DATABASE_QUERY_FAILED", "카테고리는 3단계(1차 > 2차 > 3차)까지만 만들 수 있습니다.", 400);
  }
  const siblings = await assertUniqueSubcategory(input.categoryId, parentId, name);
  const sortOrder = input.sortOrder ?? (siblings.length ? Math.max(...siblings.map((row) => row.sortOrder)) + 1 : 0);
  const updatedAt = new Date().toISOString();
  if (ready) {
    const rows = await db.insert(subcategories).values({ categoryId: input.categoryId, parentId, name, sortOrder, isActive: true, updatedAt }).returning();
    return { ...rows[0], parentId: rows[0].parentId || null };
  }
  const rows = await db.insert(subcategoriesBefore040).values({ categoryId: input.categoryId, name, sortOrder, isActive: true, updatedAt }).returning();
  return { ...rows[0], parentId: null };
}

export async function updateSubcategory(id: string, input: { name?: string; sortOrder?: number }) {
  const db = getDb();
  const current = (await loadSubcategoryRows({ includeInactive: true })).find((row) => row.id === id);
  if (!current) throw new DatabaseError("DATABASE_QUERY_FAILED", "2차 카테고리를 찾을 수 없습니다.", 404);
  const name = input.name?.trim();
  if (name) await assertUniqueSubcategory(current.categoryId, current.parentId, name, id);
  const values = {
    ...(name ? { name } : {}),
    ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    updatedAt: new Date().toISOString()
  };
  if (await categoryTreeReady()) await db.update(subcategories).set(values).where(eq(subcategories.id, id));
  else await db.update(subcategoriesBefore040).set(values).where(eq(subcategoriesBefore040.id, id));
  return { ...current, ...values };
}

export async function removeSubcategory(id: string) {
  const db = getDb();
  const rows = await loadSubcategoryRows({ includeInactive: true });
  const current = rows.find((row) => row.id === id);
  if (!current) throw new DatabaseError("DATABASE_QUERY_FAILED", "2차 카테고리를 찾을 수 없습니다.", 404);
  if (rows.some((row) => row.parentId === id)) throw new DatabaseError("DATABASE_QUERY_FAILED", "아래 카테고리(3차)가 있는 카테고리는 아래 카테고리를 먼저 지워 주세요.", 409);
  const tree = buildCategoryTreeIndex([{ id: current.categoryId, name: "", sortOrder: 0 }], rows.filter((row) => row.categoryId === current.categoryId));
  if (await categoryHasLinkedProducts(nodeDescendants(tree, id))) throw new DatabaseError("DATABASE_QUERY_FAILED", "상품이 들어 있는 카테고리는 삭제할 수 없습니다. 상품 수정 창에서 카테고리를 먼저 빼 주세요.", 409);
  if (await categoryTreeReady()) await db.delete(subcategories).where(eq(subcategories.id, id));
  else await db.delete(subcategoriesBefore040).where(eq(subcategoriesBefore040.id, id));
  return current;
}

export async function createNotice(input: NoticeInput) {
  const rows = await getDb()
    .insert(notices)
    .values({
      title: input.title,
      content: input.content,
      imageUrl: input.imageUrl || null,
      youtubeUrl: normalizeYoutubeUrl(input.youtubeUrl),
      isPinned: input.isPinned ?? false,
      isActive: input.isActive ?? true,
      updatedAt: new Date().toISOString()
    })
    .returning();
  return rows[0];
}

export async function updateNotice(id: string, input: NoticeInput) {
  const rows = await getDb()
    .update(notices)
    .set({
      title: input.title,
      content: input.content,
      imageUrl: input.imageUrl || null,
      youtubeUrl: normalizeYoutubeUrl(input.youtubeUrl),
      isPinned: input.isPinned ?? false,
      isActive: input.isActive ?? true,
      updatedAt: new Date().toISOString()
    })
    .where(eq(notices.id, id))
    .returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "공지를 찾을 수 없습니다.", 404);
  return rows[0];
}

export async function saveSetting(key: string, value: string) {
  await getDb()
    .insert(contentSettings)
    .values({ key, value, updatedAt: new Date().toISOString() })
    .onConflictDoUpdate({
      target: contentSettings.key,
      set: { value, updatedAt: new Date().toISOString() }
    });
  return { key, value };
}

export async function createSourcingRequest(input: {
  productName: string;
  desiredPrice?: string | null;
  referenceUrl?: string | null;
  requesterName: string;
  contact: string;
  details?: string | null;
}) {
  const rows = await getDb().insert(sourcingRequests).values(input).returning();
  return rows[0];
}

// 입점 신청(농가·수산·브랜드사): 소싱 요청과 같은 테이블에 requestType="partner"로 저장하고 접수 안내 메일을 보냅니다.
// 공급사 사용방법·입점 제안서가 함께 쓰는 운영 기준(관리자 > 사용방법 관리, 빈 칸은 기본값)
export async function getSupplierGuide() {
  const rows = await getDb().select().from(contentSettings).where(eq(contentSettings.key, SUPPLIER_GUIDE_SETTING_KEY)).limit(1);
  return parseSupplierGuide(rows[0]?.value);
}

// 위탁셀러 사용방법의 사용법 영상 목록(관리자 > 사용방법 관리 > 위탁셀러, 저장한 적이 없으면 기본 안내 영상 8편)
export async function getSellerGuide() {
  const rows = await getDb().select().from(contentSettings).where(eq(contentSettings.key, SELLER_GUIDE_SETTING_KEY)).limit(1);
  return parseSellerGuide(rows[0]?.value);
}

// 입점 제안서 PDF(디자인된 고정 문서): 업체명이 있으면 표지에 "OO 귀하"를 찍습니다.
export async function buildPartnerProposal(companyName?: string | null) {
  const bytes = await buildPartnerProposalPdf({ companyName });
  return { bytes, filename: proposalFileName(companyName) };
}

// 라벨은 공유 모듈(@repo/shared/partner-deal)에 있습니다 — 공급사로 등록할 때 같은 라벨로 다시 읽습니다(parsePartnerProfile).
type PartnerProfile = Partial<Record<PartnerProfileKey, string | null>>;

// 숨은 칸이 채워진 신청은 관리자 상세 맨 위에 이 안내를 붙입니다.
const PARTNER_FLAGGED_NOTE = "[확인 필요] 자동 입력 방지 칸이 채워진 채 접수되었습니다(봇이거나 브라우저 자동 완성). 신청자 안내 메일은 보내지 않았습니다 — 진짜 신청이면 아래 '제안서 메일 보내기'를 눌러 주세요.";

// 추가 업체 정보(대표자·사업자번호·출고지 등)는 마이그레이션 없이 details 앞부분에 "[업체 정보]"로 함께 저장합니다.
function partnerDetails(profile: PartnerProfile, details?: string | null) {
  const lines = (Object.keys(PARTNER_PROFILE_LABELS) as PartnerProfileKey[])
    .map((key) => [PARTNER_PROFILE_LABELS[key], profile[key]?.trim()] as const)
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => `${label}: ${value}`);
  const intro = details?.trim();
  if (lines.length === 0) return intro || null;
  return [`[업체 정보]`, ...lines, ...(intro ? ["", "[업체·상품 소개]", intro] : [])].join("\n");
}

export async function createPartnerRequest(input: {
  companyName: string;
  businessType: string;
  productName: string;
  requesterName: string;
  contact: string;
  email: string;
  referenceUrl?: string | null;
  details?: string | null;
} & PartnerProfile, options: { hiddenFieldFilled?: boolean } = {}) {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  // 봇 차단용 숨은 칸이 채워진 신청(봇 또는 브라우저 자동 완성): 진짜 신청을 놓치지 않게 저장하고 두고푸드 알림은 보내되,
  // 남의 주소로 메일이 나가는 남용을 막으려고 신청자 안내 메일(제안서 PDF)만 보내지 않습니다.
  const flagged = Boolean(options.hiddenFieldFilled);
  // 같은 이메일로 10분 안에 다시 신청하면 메일은 다시 보내지 않습니다(자동 메일 남용 방지).
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = await db
    .select({ id: sourcingRequests.id })
    .from(sourcingRequests)
    .where(and(eq(sourcingRequests.requestType, "partner"), eq(sourcingRequests.email, email), sql`${sourcingRequests.createdAt} >= ${tenMinutesAgo}`))
    .limit(1);
  const { representative, businessNumber, shipFrom, monthlyVolume, salesChannels, details, ...base } = input;
  const now = new Date().toISOString();
  const storedDetails = partnerDetails({ representative, businessNumber, shipFrom, monthlyVolume, salesChannels }, details);
  const rows = await db.insert(sourcingRequests).values({
    ...base,
    details: flagged ? [PARTNER_FLAGGED_NOTE, storedDetails].filter(Boolean).join("\n\n") : storedDetails,
    email,
    requestType: "partner",
    createdAt: now,
    updatedAt: now
  }).returning();
  const request = rows[0];
  if (!request) throw new DatabaseError("DATABASE_QUERY_FAILED", "입점 신청을 저장하지 못했습니다.", 502);
  let emailStatus: MailResult = "skipped";
  let notifyStatus: MailResult = "skipped";
  if (recent.length === 0) {
    // 제안서 PDF를 만들지 못해도 접수 안내 메일은 보냅니다.
    let proposal: MailAttachment | null = null;
    if (!flagged) {
      try {
        const built = await buildPartnerProposal(base.companyName);
        proposal = { filename: built.filename, content: built.bytes };
      } catch (error) {
        console.error("[partner] proposal pdf failed", error instanceof Error ? error.message : error);
      }
    }
    // 신청자 안내 메일과 두고푸드 알림 메일(cs.doogo@gmail.com)은 따로 보냅니다(하나가 실패해도 다른 하나는 갑니다).
    [emailStatus, notifyStatus] = await Promise.all([
      flagged ? Promise.resolve<MailResult>("skipped") : sendPartnerReceivedMail({ ...base, email }, proposal),
      sendPartnerNotifyMail({ id: request.id, createdAt: now, ...base, email, representative, businessNumber, shipFrom, monthlyVolume, salesChannels, intro: details, flagged })
    ]);
    console.info(`[partner] ${request.id} applicant mail ${emailStatus}, notify mail ${notifyStatus}${flagged ? ", hidden field filled (bot or browser autofill)" : ""}`);
  }
  const updated = await db
    .update(sourcingRequests)
    .set({ emailStatus, emailSentAt: emailStatus === "sent" ? new Date().toISOString() : null })
    .where(eq(sourcingRequests.id, request.id))
    .returning();
  return { ...(updated[0] ?? request), notifyStatus };
}

async function partnerRequestById(id: string) {
  const rows = await getDb().select().from(sourcingRequests).where(and(eq(sourcingRequests.id, id), eq(sourcingRequests.requestType, "partner"))).limit(1);
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "입점 신청을 찾을 수 없습니다.", 404);
  return rows[0];
}

export async function getPartnerProposalForRequest(id: string) {
  const request = await partnerRequestById(id);
  return buildPartnerProposal(request.companyName || request.productName);
}

// 관리자 "제안서 메일 보내기": 신청서의 이메일로 제안서 PDF를 다시 보내고 결과를 기록합니다.
export async function resendPartnerProposal(id: string) {
  const request = await partnerRequestById(id);
  if (!request.email) throw new DatabaseError("DATABASE_QUERY_FAILED", "신청서에 이메일이 없습니다.", 400);
  const built = await buildPartnerProposal(request.companyName || request.productName);
  const emailStatus = await sendPartnerProposalMail(
    { companyName: request.companyName || request.productName, requesterName: request.requesterName, email: request.email },
    { filename: built.filename, content: built.bytes }
  );
  const rows = await getDb()
    .update(sourcingRequests)
    .set({ emailStatus, emailSentAt: emailStatus === "sent" ? new Date().toISOString() : request.emailSentAt, updatedAt: new Date().toISOString() })
    .where(eq(sourcingRequests.id, id))
    .returning();
  return rows[0] ?? request;
}

export async function updateSourcingStatus(id: string, status: "received" | "reviewing" | "completed") {
  const rows = await getDb()
    .update(sourcingRequests)
    .set({ status, updatedAt: new Date().toISOString() })
    .where(eq(sourcingRequests.id, id))
    .returning();
  if (!rows[0]) throw new DatabaseError("DATABASE_QUERY_FAILED", "소싱 요청을 찾을 수 없습니다.", 404);
  return rows[0];
}

// 입점 신청·소싱 요청 완전 삭제(관리자 전용): 테스트로 넣은 신청 등을 지웁니다.
// 입점 신청이면 진행 단계·계약 조건(partner_deals)도 함께 지웁니다. 되돌릴 수 없고, 지운 뒤에는 매일 새벽 DB 백업에만 남습니다.
export async function deleteSourcingRequest(id: string) {
  const db = getDb();
  const rows = await db
    .select({ id: sourcingRequests.id, requestType: sourcingRequests.requestType })
    .from(sourcingRequests)
    .where(eq(sourcingRequests.id, id))
    .limit(1);
  const request = rows[0];
  if (!request) throw new DatabaseError("DATABASE_QUERY_FAILED", "삭제할 요청을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.", 404);
  if (request.requestType === "partner") {
    try {
      await db.delete(partnerDeals).where(eq(partnerDeals.requestId, id));
    } catch (error) {
      // migration 030 전 DB에는 partner_deals 표가 없습니다(그때는 지울 진행 기록도 없음).
      const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
      if (!texts.some((text) => text.includes("no such table"))) throw error;
    }
    // 공급사와 이은 기록만 지웁니다(공급사·정산 방식·계정은 그대로).
    await forgetPartnerSupplierLink(id);
  }
  await db.delete(sourcingRequests).where(eq(sourcingRequests.id, id));
  // 개인정보(이름·연락처·이메일)는 로그에 남기지 않습니다.
  console.info(`[sourcing] deleted ${request.requestType} request ${id}`);
  return { id: request.id, requestType: request.requestType };
}

function seoulMonthStartIso(now = Date.now()) {
  const seoulNow = new Date(now + (9 * 60 * 60 * 1000));
  return new Date(Date.UTC(seoulNow.getUTCFullYear(), seoulNow.getUTCMonth(), 1) - (9 * 60 * 60 * 1000)).toISOString();
}

// 이번 달(한국 날짜) 신규 상품: 공개(노출) 상품 중 이번 달에 등록된 것, 최근 등록 순.
async function monthlyNewProducts(monthStartIso: string) {
  return getDb()
    .select({ productId: products.id, name: products.name, productCode: products.productCode, imageUrl: products.imageUrl, isVisible: products.isVisible, isSoldOut: products.isSoldOut, createdAt: products.createdAt })
    .from(products)
    .where(and(eq(products.isVisible, true), sql`${products.deletedAt} IS NULL`, sql`datetime(${products.createdAt}) >= datetime(${monthStartIso})`))
    .orderBy(desc(products.createdAt));
}

// 이번 달 품절 전환: 이번 달에 품절로 바뀐 상품을 상품마다 1번(가장 최근 품절 시각)만 셉니다. 삭제한 상품은 뺍니다.
async function monthlySoldOutProducts(monthStartIso: string) {
  const db = getDb();
  const logs = await db.select().from(catalogActivityLogs)
    .where(and(eq(catalogActivityLogs.eventType, "sold_out"), sql`datetime(${catalogActivityLogs.createdAt}) >= datetime(${monthStartIso})`))
    .orderBy(desc(catalogActivityLogs.createdAt));
  const ids = [...new Set(logs.map((log) => log.productId))];
  if (ids.length === 0) return [];
  const productRows = await db
    .select({ id: products.id, name: products.name, productCode: products.productCode, imageUrl: products.imageUrl, isVisible: products.isVisible, isSoldOut: products.isSoldOut })
    .from(products)
    .where(and(inArray(products.id, ids), sql`${products.deletedAt} IS NULL`));
  const byId = new Map(productRows.map((product) => [product.id, product]));
  const seen = new Set<string>();
  const items = [];
  for (const log of logs) {
    const product = byId.get(log.productId);
    if (!product) continue;
    const key = `${log.productId}|${log.optionId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      productId: product.id,
      name: log.optionName ? `${product.name} · ${log.optionName}` : product.name,
      productCode: product.productCode,
      imageUrl: product.imageUrl,
      isVisible: product.isVisible,
      isSoldOut: product.isSoldOut,
      createdAt: log.createdAt
    });
  }
  return items;
}

export async function getMonthlyCatalogStats() {
  const monthStartIso = seoulMonthStartIso();
  const [newProducts, soldOutProducts] = await Promise.all([monthlyNewProducts(monthStartIso), monthlySoldOutProducts(monthStartIso)]);
  return {
    newProducts: newProducts.length,
    soldOutChanges: soldOutProducts.length,
    activityChanges: newProducts.length + soldOutProducts.length
  };
}

// 운영 현황 "이번 달 상품 현황" 숫자를 눌렀을 때 보여 줄 상품 목록(숫자와 같은 기준).
export async function getMonthlyActivity(type: "new_product" | "sold_out") {
  const monthStartIso = seoulMonthStartIso();
  const items = type === "new_product" ? await monthlyNewProducts(monthStartIso) : await monthlySoldOutProducts(monthStartIso);
  return { type, monthStart: monthStartIso, count: items.length, items };
}
