import { Hono, type Context } from "hono";
import { isValidMarkupPercent } from "@repo/shared/price-markup";
import { SELLER_LOCAL_PROVIDER, sellerDisplayName } from "@repo/shared/seller-account";
import { z } from "zod";
import { apiFailure, apiSuccess } from "@repo/shared/http";
import { DatabaseError } from "../_core/db";
import { adminRoute, publicRoute } from "../_core/route-helpers";
import { lockCatalogData, lockOptionsDetail, lockPriceHistoryRows, lockedCatalogBody } from "../services/price-lock";
import { sellerAccess } from "../services/seller-members";
import {
  createCategory,
  createNotice,
  createProduct,
  createShippingPolicy,
  createPartnerRequest,
  buildPartnerProposal,
  getPartnerProposalForRequest,
  getSellerGuide,
  getSupplierGuide,
  resendPartnerProposal,
  updatePartnerDeal,
  createSourcingRequest,
  createSupplier,
  deleteSourcingRequest,
  getAdminCatalog,
  getAdminNoticesCatalog,
  getAdminHistoryCatalog,
  getAdminOverview,
  getAdminProductsCatalog,
  getAdminSourcingCatalog,
  getPartnerRequestView,
  getAdminCategoriesSummary,
  getSuppliers,
  getShippingPolicies,
  getPublicPriceHistory,
  getMonthlyActivity,
  getPublicCatalogInitial,
  getPublicGuideSettings,
  getPublicNotices,
  removeCategory,
  listSubcategories,
  createSubcategory,
  updateSubcategory,
  removeSubcategory,
  removeProduct,
  removeProducts,
  removeSupplier,
  removeShippingPolicy,
  saveSetting,
  updateCategory,
  updateNotice,
  updateProduct,
  updateProductDisplayOrder,
  updateSupplier,
  updateShippingPolicy,
  updateSourcingStatus
} from "../services/catalog";
import { buildPriceChangeNoticeWorkbook } from "../services/price-notice-excel";
import { getKakaoNoticesView } from "../services/kakao-notices";
import { fetchCardnewsImage, getKakaoCardnewsView, saveCardnewsSettings } from "../services/kakao-cardnews";
import { productExtrasProblems } from "@repo/shared/product-extras";
import { EXTRAS_NOT_READY_MESSAGE, getProductExtras, isMissingExtrasTable, saveEditableProductExtras } from "../services/product-extras";
import { CATEGORY_TREE_NOT_READY_MESSAGE, categoryTreeReady, loadCategoryLinks, replaceCategoryLinks } from "../services/category-links";
import {
  assignProductsToGroup,
  getAdminProductGroups,
  getProductGroupMemberships,
  getProductGroupSuggestions,
  getPublicProductOptions,
  removeProductGroup,
  saveAutoGroups,
  saveProductGroup,
  setProductGroupExclusions
} from "../services/product-groups";
import { refreshBundleLinks } from "../services/baljuora-bundles";
import { buildProductOptionsWorkbook } from "../services/product-group-excel";
import {
  applyBulkProductWorkbook,
  bulkUpdateProducts,
  buildBulkProductWorkbook,
  buildBaljuoraRegisterWorkbook,
  buildProductListWorkbook,
  previewBulkProductWorkbook,
  ALL_PRICE_FIELDS,
  type PriceField,
  type ContractOptions,
  DEFAULT_CONTRACT_OPTIONS
} from "../services/catalog-excel";
import { getCatalogOperationsOverview } from "../services/catalog-operations";
import { getAdminHomeLayout, getMemberStats, resetAdminHomeLayout, saveAdminHomeLayout } from "../services/admin-home";
import { AdminAccountError, changeOwnAdminPassword, createAdminAccount, deleteAdminAccount, listAdminAccounts, resetAdminPassword } from "../services/admin-accounts";
import { loadSettlementDirectory, saveSupplierSettlementSettings } from "../services/supplier-settlement";
import { registerPartnerSupplier } from "../services/partner-supplier";
import { getSupplierOnboardingAdmin, readSupplierDocument, sendSupplierInvite, supplierDocumentHeaders, supplierInviteStates, supplierOnboardingSummaries } from "../services/supplier-onboarding";
import { getSupplierContractAdmin, requestSupplierContractSignature, supplierContractStates } from "../services/supply-contract";
import { SHIPPING_RATE_TYPES, SHIPPING_UNIT_LABELS, validateRateTiers } from "../services/shipping-rates";
import { getBaljuoraHomeSummary } from "../services/baljuora-sync";
import { StorageError, storagePut } from "../services/s3_storage";
import { allowSyncCreate, createEncyclopediaSave, getEncyclopediaSave, isMissingSyncTable, normalizeSyncCode, updateEncyclopediaSave } from "../services/encyclopedia-sync";
import { NAVER_SEARCH_ENV, NaverSearchError, checkNaverSearch, missingNaverEnv, naverSearchConfig, readProduceSearchStats, refreshProduceSearch } from "../services/naver-search";
import { catalogRevisionMiddleware, getCatalogVersion, publicCatalogBody } from "../services/catalog-version";
import { applyAutoDisplayOrder, getAutoDisplayOrder, saveAutoDisplayOrderSettings } from "../services/auto-display-order";
import { finishCategoryCleanup, getCategoryCleanup, moveCleanupProducts } from "../services/category-cleanup";
import {
  approveSupplierRequest,
  createSupplierAccount,
  deleteSupplierAccount,
  getSupplierAdminExtras,
  listAdminSupplierRequests,
  pendingSoldOutRequests,
  pendingSupplierRequestCount,
  rejectSupplierRequest,
  renameSupplierLinks,
  updateSupplierAccount
} from "../services/supplier-portal";
import { checkSupplierProfileChanges, countUncheckedProfileChanges, listSupplierProfileChanges } from "../services/supplier-profile";
import { listDeletedSuppliers, previewSupplierPurge, purgeSupplier } from "../services/supplier-purge";
import { createSitePopup, deleteSitePopup, listSitePopupsAdmin, livePopups, reorderSitePopups, setSitePopupActive, updateSitePopup } from "../services/site-popups";
import { createPickIssue, deletePickIssue, getPicksAdmin, getPublicPicks, lockPicksView, searchPickCandidates, setPickIssuePublished, updatePickIssue } from "../services/monthly-picks";

const ProductOptionSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(160),
  costPrice: z.coerce.number().int().nonnegative(),
  aPrice: z.coerce.number().int().nonnegative(),
  generalPrice: z.coerce.number().int().nonnegative(),
  salePrice: z.coerce.number().int().nonnegative().nullable().optional(),
  salePriceMode: z.enum(["autonomous", "fixed"]).optional(),
  isSoldOut: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional()
});

// 발주오라 상품 등록 화면과 같은 상품 정보 칸(migration 037). 값 정리·검사는 공용 규칙(product-extras)이 합니다.
// 보내지 않으면(undefined) 저장된 값을 그대로 둡니다(일괄 변경·예전 화면).
const looseExtra = z.union([z.string().max(500), z.number()]).nullable().optional();
const ProductExtrasSchema = z.object({
  isTaxable: z.boolean().nullable().optional(),
  managementCode: looseExtra,
  barcode: looseExtra,
  contentAmount: looseExtra,
  contentUnit: looseExtra,
  contentCount: looseExtra,
  contentBasis: z.enum(["total", "each"]).nullable().optional(),
  purchaseName: looseExtra,
  purchaseQuantity: looseExtra,
  shippingUnitType: looseExtra,
  shippingUnitValue: looseExtra,
  purchaseDeadline: looseExtra,
  summary: looseExtra,
  shippingLocation: looseExtra,
  manufacturingDate: looseExtra,
  expirationDate: looseExtra
});

const ProductSchema = z.object({
  productCode: z.string().trim().max(80).nullable().optional(),
  name: z.string().trim().min(1).max(200),
  imageUrl: z.string().trim().max(2048).nullable().optional(),
  origin: z.string().trim().max(100).nullable().optional(),
  supplierName: z.string().trim().max(160).nullable().optional(),
  costPrice: z.coerce.number().int().nonnegative(),
  aPrice: z.coerce.number().int().nonnegative(),
  generalPrice: z.coerce.number().int().nonnegative(),
  salePrice: z.coerce.number().int().nonnegative().nullable().optional(),
  salePriceMode: z.enum(["autonomous", "fixed"]).optional(),
  saleStartMonth: z.coerce.number().int().min(1).max(12).nullable().optional(),
  saleEndMonth: z.coerce.number().int().min(1).max(12).nullable().optional(),
  isAlwaysOnSale: z.boolean().optional(),
  shippingFee: z.string().trim().max(100).optional(),
  releaseInfo: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(3000).nullable().optional(),
  optionsInfo: z.string().trim().max(1000).nullable().optional(),
  packaging: z.string().trim().max(500).nullable().optional(),
  courier: z.string().trim().max(100).nullable().optional(),
  shippingType: z.enum(["domestic", "overseas"]),
  shippingPolicyId: z.string().trim().min(1).nullable().optional(),
  categoryId: z.string().trim().min(1),
  isVisible: z.boolean().optional(),
  isSoldOut: z.boolean().optional(),
  isSeasonEnded: z.boolean().optional(),
  // 옵션 기능은 사용하지 않습니다(발주오라 일반상품처럼 규격마다 상품을 따로 등록).
  options: z.array(ProductOptionSchema).max(0, "옵션 대신 규격마다 상품을 따로 등록해 주세요.").optional(),
  extras: ProductExtrasSchema.optional(),
  // 함께 넣은 카테고리(migration 040): 카테고리 칸 id(1차·2차·3차). 보내지 않으면 그대로, 빈 목록이면 대표 카테고리 하나만.
  categoryLinks: z.array(z.string().trim().min(1).max(80)).max(40, "카테고리는 40개까지 넣을 수 있어요.").optional()
}).refine(
  (value) => value.isAlwaysOnSale
    ? value.saleStartMonth == null && value.saleEndMonth == null
    : (value.saleStartMonth == null) === (value.saleEndMonth == null),
  { message: "판매 시작월과 종료월을 함께 설정해 주세요.", path: ["saleEndMonth"] }
);

const PRODUCT_FIELD_LABELS: Record<string, string> = {
  productCode: "상품코드", name: "상품명", imageUrl: "상품 이미지 주소", origin: "원산지", supplierName: "매입처",
  costPrice: "원가", aPrice: "수강생 단가", generalPrice: "일반공급가", salePrice: "판매가", salePriceMode: "판매가 방식",
  saleStartMonth: "판매 시작월", saleEndMonth: "판매 종료월", shippingFee: "배송비", releaseInfo: "출고 안내",
  notes: "상품 간략설명", optionsInfo: "옵션 안내", packaging: "포장", courier: "택배사", shippingType: "배송유형",
  shippingPolicyId: "배송 정책", categoryId: "카테고리", options: "옵션", sortOrder: "옵션 순서", extras: "상품 정보(과세·관리코드 등)", categoryLinks: "함께 넣을 카테고리"
};

// 상품 입력 검증 실패 시 어느 항목이 문제인지 알려 줍니다.
function productInputMessage(error: z.ZodError) {
  const issue = error.issues[0];
  if (!issue) return "상품 입력값을 확인해 주세요.";
  if (issue.path.includes("saleEndMonth") && issue.code === "custom") return issue.message;
  const optionIndex = issue.path[0] === "options" && typeof issue.path[1] === "number" ? issue.path[1] + 1 : null;
  const field = String(issue.path[optionIndex ? 2 : 0] ?? "");
  const label = optionIndex && field === "name" ? "옵션명" : PRODUCT_FIELD_LABELS[field] ?? field;
  const detail = issue.code === "too_big" ? "길이·값이 너무 큽니다" : issue.code === "too_small" ? "값이 비어 있거나 너무 작습니다" : "형식이 올바르지 않습니다";
  return `${optionIndex ? `${optionIndex}번째 옵션의 ` : ""}${label} 입력값을 확인해 주세요 (${detail}).`;
}

const CategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  shippingType: z.enum(["domestic", "overseas"]),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional()
});

// 2차 카테고리(migration 035): 발주오라 상품 카테고리 2차와 맞추는 이름(상품은 넣지 않음)
const SubcategorySchema = z.object({
  categoryId: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(50),
  // 3차 카테고리(migration 040): 위 2차 카테고리 id
  parentId: z.string().trim().min(1).max(80).nullable().optional()
});
const SubcategoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional()
});

const NoticeSchema = z.object({
  title: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(3000),
  imageUrl: z.string().trim().max(1200).nullable().optional(),
  youtubeUrl: z.string().trim().max(300).nullable().optional(),
  isPinned: z.boolean().optional(),
  isActive: z.boolean().optional()
});

const SourcingSchema = z.object({
  productName: z.string().trim().min(1).max(200),
  desiredPrice: z.string().trim().max(100).nullable().optional(),
  referenceUrl: z.union([z.literal(""), z.string().url()]).nullable().optional(),
  requesterName: z.string().trim().min(1).max(80),
  contact: z.string().trim().min(3).max(120),
  details: z.string().trim().max(3000).nullable().optional()
});

const PartnerSchema = z.object({
  companyName: z.string().trim().min(1).max(120),
  businessType: z.enum(["농가", "수산", "축산", "가공식품", "건강식품", "브랜드사", "기타"]),
  productName: z.string().trim().min(1).max(200),
  requesterName: z.string().trim().min(1).max(80),
  contact: z.string().trim().min(8).max(40),
  email: z.string().trim().email().max(160),
  // 홈페이지는 "auranz.com"처럼 https:// 없이 써도 받습니다(주소가 아니면 소개 칸에 입력값 그대로 남김).
  referenceUrl: z.string().trim().max(500).nullable().optional(),
  details: z.string().trim().max(3000).nullable().optional(),
  // 추가 업체 정보(선택): 관리자 화면에서 [업체 정보]로 보입니다. 형식을 따지지 않습니다(신청을 막지 않게).
  representative: z.string().trim().max(60).nullable().optional(),
  businessNumber: z.string().trim().max(40).nullable().optional(),
  shipFrom: z.string().trim().max(120).nullable().optional(),
  monthlyVolume: z.string().trim().max(120).nullable().optional(),
  salesChannels: z.string().trim().max(200).nullable().optional(),
  agreePrivacy: z.literal(true),
  // 봇 차단용 숨은 칸(지금 hp_extra, 예전 화면은 website). 브라우저 자동 완성이 채우는 일이 있어 채워져도 막지 않고,
  // 접수는 하되 신청자 안내 메일만 보내지 않습니다(두고푸드 알림 메일은 "[확인 필요]"로 보냄).
  website: z.string().max(2000).optional(),
  hp_extra: z.string().max(2000).optional()
});

// 입력값 오류 안내: 어느 칸을 고쳐야 하는지 알려 줍니다(예전에는 모두 "필수 입력값을 확인해 주세요").
const PARTNER_FIELD_LABELS: Record<string, string> = {
  companyName: "업체명(상호)",
  businessType: "업종",
  productName: "주요 상품",
  requesterName: "담당자명",
  contact: "휴대폰 번호",
  email: "이메일",
  referenceUrl: "홈페이지·스토어 주소",
  details: "업체·상품 소개",
  representative: "대표자명",
  businessNumber: "사업자등록번호",
  shipFrom: "출고지(지역)",
  monthlyVolume: "월 공급 가능 물량",
  salesChannels: "현재 판매 채널"
};

// "auranz.com" → "https://auranz.com/". http(s) 주소가 아니면 null
function normalizeHomepage(value?: string | null) {
  const raw = value?.trim();
  if (!raw) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(candidate);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname.includes(".") || /\s/.test(raw)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

// 신규상품 설정(new_products): {"days": 1~30, "hidden": [신규상품에서 뺄 상품 id…]}
const NewProductSettingSchema = z.object({
  days: z.number().int().min(1).max(30),
  hidden: z.array(z.string().trim().min(1).max(200)).max(5000)
});

const SettingSchema = z.object({
  key: z.enum(["guide", "guide_sections", "sourcing_intro", "new_products", "supplier_guide", "seller_guide"]),
  value: z.string().trim().min(1).max(300000)
}).superRefine((input, context) => {
  if (input.key === "supplier_guide" || input.key === "seller_guide") {
    // 공급사 사용방법 운영 기준·영상 목록 / 위탁셀러 사용법 영상 목록(JSON 객체)
    let guide: unknown = null;
    try {
      guide = JSON.parse(input.value);
    } catch {
      guide = null;
    }
    if (input.value.length > 60000 || !guide || typeof guide !== "object" || Array.isArray(guide)) context.addIssue({ code: "custom", message: "사용방법 설정값을 확인해 주세요.", path: ["value"] });
    return;
  }
  if (input.key !== "new_products") {
    if (input.value.length > 30000) context.addIssue({ code: "custom", message: "설정 내용이 너무 깁니다.", path: ["value"] });
    return;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(input.value);
  } catch {
    parsed = null;
  }
  if (!NewProductSettingSchema.safeParse(parsed).success) context.addIssue({ code: "custom", message: "신규상품 설정값을 확인해 주세요.", path: ["value"] });
});

const StatusSchema = z.object({ status: z.enum(["received", "reviewing", "completed"]) });
// 입점 신청 진행 단계·계약 조건: 입점 성공(contracted)이면 계약 형태 필수, 수수료 위탁이면 수수료율(0 초과 100 이하, % 단위) 필수
const PartnerDealSchema = z.object({
  stage: z.enum(["received", "contacted", "negotiating", "contracted", "declined"]),
  contractType: z.enum(["commission", "wholesale", "other"]).nullable().optional(),
  commissionRate: z.coerce.number().gt(0).max(100).nullable().optional(),
  contractMemo: z.string().trim().max(2000).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional()
}).superRefine((input, context) => {
  if (input.stage !== "contracted") return;
  if (!input.contractType) context.addIssue({ code: "custom", message: "계약 형태(수수료 위탁·일반 도소매·기타)를 골라 주세요.", path: ["contractType"] });
  if (input.contractType === "commission" && input.commissionRate == null) context.addIssue({ code: "custom", message: "수수료율(%)을 입력해 주세요.", path: ["commissionRate"] });
});
const ProductDisplayOrderSchema = z.object({
  items: z.array(z.object({
    id: z.string().trim().min(1),
    displayOrder: z.coerce.number().int().min(-100000000).max(100000000)
  })).min(1).max(5000)
});
// 옵션 묶음(migration 033): 단일 상품 여러 개를 공개 단가표에서 카드 하나 + 옵션 팝업으로 보여 줍니다.
const ProductGroupSchema = z.object({
  name: z.string().trim().min(1).max(160),
  imageUrl: z.string().trim().max(1200).nullable().optional(),
  categoryId: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  shippingNote: z.string().trim().max(1000).nullable().optional(),
  materialsUrl: z.string().trim().max(1200).nullable().optional(),
  items: z.array(z.object({
    productId: z.string().trim().min(1).max(80),
    optionLabel: z.string().trim().max(120).nullable().optional()
  })).min(1).max(200)
});
const ProductGroupAssignSchema = z.object({
  productIds: z.array(z.string().trim().min(1).max(80)).min(1).max(500),
  groupId: z.string().trim().min(1).max(80).nullable()
});
const ProductGroupExclusionSchema = z.object({
  productIds: z.array(z.string().trim().min(1).max(80)).min(1).max(500),
  excluded: z.boolean()
});
const SupplierSchema = z.object({
  name: z.string().trim().min(1).max(160),
  businessNumber: z.string().trim().max(40).nullable().optional(),
  representative: z.string().trim().max(80).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().max(160).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  memo: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().optional()
});
// 공급사 센터 로그인 계정(마스터가 만들어 줌). 비밀번호는 서버에서 해시만 저장하고 로그에 남기지 않습니다.
const SupplierAccountCreateSchema = z.object({
  username: z.string().trim().min(1).max(60),
  password: z.string().min(1).max(128),
  commissionRate: z.number().min(0).max(100).nullable().optional(),
  settlementCycle: z.enum(["monthly", "weekly", "daily"]).optional()
});
const SupplierAccountUpdateSchema = z.object({
  password: z.string().min(1).max(128).nullable().optional(),
  isActive: z.boolean().optional(),
  commissionRate: z.number().min(0).max(100).nullable().optional(),
  settlementCycle: z.enum(["monthly", "weekly", "daily"]).optional()
});
const SupplierApproveSchema = z.object({
  aPrice: z.number().int().min(0).max(100_000_000).nullable().optional(),
  generalPrice: z.number().int().min(0).max(100_000_000).nullable().optional(),
  costPrice: z.number().int().min(0).max(100_000_000).nullable().optional(),
  productCode: z.string().trim().max(80).nullable().optional(),
  categoryId: z.string().trim().max(80).nullable().optional(),
  shippingType: z.enum(["domestic", "overseas"]).nullable().optional(),
  shippingPolicyId: z.string().trim().max(80).nullable().optional(),
  isVisible: z.boolean().optional(),
  note: z.string().trim().max(1000).nullable().optional()
});
const SupplierRejectSchema = z.object({ reason: z.string().trim().max(1000).nullable().optional() });
const SupplierRequestStatusQuery = z.enum(["pending", "approved", "rejected", "cancelled", "all"]);
const ShippingPolicySchema = z.object({
  name: z.string().trim().min(1).max(160),
  shippingType: z.enum(["domestic", "overseas"]),
  courier: z.string().trim().max(120).nullable().optional(),
  fee: z.coerce.number().int().nonnegative().optional(),
  feeLabel: z.string().trim().max(120).optional(),
  freeShippingThreshold: z.coerce.number().int().nonnegative().nullable().optional(),
  feeType: z.enum(["free", "paid", "conditional"]).optional(),
  feeBasis: z.enum(["order", "quantity", "weight"]).optional(),
  jejuExtraFee: z.coerce.number().int().nonnegative().max(1_000_000).optional(),
  islandExtraFee: z.coerce.number().int().nonnegative().max(1_000_000).optional(),
  returnFee: z.coerce.number().int().nonnegative().max(1_000_000).nullable().optional(),
  exchangeFee: z.coerce.number().int().nonnegative().max(1_000_000).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  // 발주오라형 배송비 유형(migration 025)
  rateType: z.enum(SHIPPING_RATE_TYPES).nullable().optional(),
  rateTiers: z.object({
    tiers: z.array(z.object({ upTo: z.coerce.number().int().min(2).max(1_000_000_000), fee: z.coerce.number().int().nonnegative().max(10_000_000) })).max(20),
    last: z.object({ fee: z.coerce.number().int().nonnegative().max(10_000_000), repeat: z.boolean() })
  }).nullable().optional(),
  unitLabel: z.enum(SHIPPING_UNIT_LABELS).nullable().optional(),
  freeWholeOrder: z.boolean().optional(),
  policyCode: z.string().trim().max(20).regex(/^[A-Za-z0-9]*$/, "배송비 코드는 영문·숫자만 쓸 수 있습니다.").nullable().optional()
}).superRefine((value, context) => {
  if (!value.rateType) return;
  // 발주오라와 같이 정책명은 텍스트·숫자(공백 포함) 20자까지
  if (value.name.length > 20 || !/^[가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9\s_\-()]+$/.test(value.name)) {
    context.addIssue({ code: "custom", path: ["name"], message: "배송비 정책명은 한글·영문·숫자(공백·_·-·괄호 가능)로 20자까지 입력해 주세요." });
  }
  if (value.rateType === "fixed" && !(value.fee && value.fee > 0)) {
    context.addIssue({ code: "custom", path: ["fee"], message: "고정배송비를 입력해 주세요." });
  }
  if (["amount", "quantity", "unit"].includes(value.rateType)) {
    const problem = value.rateTiers ? validateRateTiers(value.rateTiers) : "배송비 구간을 입력해 주세요.";
    if (problem) context.addIssue({ code: "custom", path: ["rateTiers"], message: problem });
  }
});

// 배송 정책 입력 오류는 어떤 칸이 문제인지 알려 줍니다.
function shippingPolicyError(error: z.ZodError) {
  return error.issues.find((issue) => issue.code === "custom" || issue.message.includes("배송비"))?.message ?? "배송 정책 입력값을 확인해 주세요.";
}

export const catalogRouter = new Hono();
// 관리자 저장이 성공하면 공개 단가표 "바뀜 표시"를 새로 적습니다(화면은 이 표시가 바뀔 때만 전체 목록을 다시 받음, services/catalog-version.ts).
catalogRouter.use("/admin/*", catalogRevisionMiddleware);

function errorResponse(c: Context, error: unknown) {
  if (error instanceof DatabaseError) {
    if (error.status === 400) return c.json(apiFailure(error.code, error.message), 400);
    if (error.status === 404) return c.json(apiFailure(error.code, error.message), 404);
    if (error.status === 409) return c.json(apiFailure(error.code, error.message), 409);
    if (error.status === 403) return c.json(apiFailure(error.code, error.message), 403);
    if (error.status === 503) return c.json(apiFailure("SERVICE_UNAVAILABLE", error.message), 503);
    return c.json(apiFailure(error.code, error.message), 502);
  }
  throw error;
}

// 공개 단가표 전체: 같은 버전이면 서버가 만들어 둔 응답을 그대로 보냅니다(응답에 catalogVersion 포함).
// 가격 잠금(2026-12-19, services/price-lock.ts): 관리자가 '가격은 로그인한 회원만'을 켜면 로그인한 셀러·관리자·공급사 계정이 아닐 때 가격 칸을 0으로.
const publicCatalogHandler = async (c: Context) => {
  const body = await publicCatalogBody();
  const access = await sellerAccess(c);
  if (access.pricesGated) c.header("Cache-Control", "private, no-store");
  return c.body(access.canSeePrices ? body : lockedCatalogBody(body), 200, { "Content-Type": "application/json; charset=UTF-8" });
};
const PRICE_LOGIN_MESSAGE = "가격은 회원가입·로그인한 셀러만 볼 수 있어요.";
catalogRouter.get("", publicRoute, publicCatalogHandler);
catalogRouter.get("/", publicRoute, publicCatalogHandler);
// 공개 단가표 버전(아주 가벼움): 화면이 1분마다 묻고, 바뀌었을 때만 전체 목록을 다시 받습니다.
catalogRouter.get("/version", publicRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    return c.json(apiSuccess({ version: await getCatalogVersion() }));
  } catch {
    return c.json(apiSuccess({ version: null }));
  }
});
catalogRouter.get("/monthly-activity", publicRoute, async (c) => {
  const type = c.req.query("type") === "sold_out" ? "sold_out" : "new_product";
  return c.json(apiSuccess(await getMonthlyActivity(type)));
});
catalogRouter.get("/price-history", publicRoute, async (c) => {
  const data = await getPublicPriceHistory();
  const access = await sellerAccess(c);
  if (access.pricesGated) c.header("Cache-Control", "private, no-store");
  return c.json(apiSuccess(access.canSeePrices ? data : { ...data, priceHistory: lockPriceHistoryRows(data.priceHistory), pricesLocked: true }));
});
catalogRouter.get("/initial", publicRoute, async (c) => {
  const data = await getPublicCatalogInitial();
  const access = await sellerAccess(c);
  if (access.pricesGated) c.header("Cache-Control", "private, no-store");
  return c.json(apiSuccess(access.canSeePrices ? data : lockCatalogData(data)));
});
catalogRouter.get("/guide", publicRoute, async (c) => c.json(apiSuccess(await getPublicGuideSettings())));
catalogRouter.get("/notices", publicRoute, async (c) => c.json(apiSuccess(await getPublicNotices())));
// 팝업(2026-12-14): 공개 단가표(위탁셀러)에 지금 띄울 팝업 — 누구나. 공급사 센터 팝업은 공급사 로그인 뒤 /api/supplier/popups.
// 들어올 때마다 부르므로 Vercel 앞단에서 30초 재사용(관리자가 고치면 늦어도 1~2분 안에 보임). 읽지 못하면 팝업 없이(재사용 안 함).
catalogRouter.get("/popups", publicRoute, async (c) => {
  try {
    const popups = await livePopups("public");
    c.header("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=60");
    return c.json(apiSuccess({ popups }));
  } catch (error) {
    console.warn("[site-popups] public read failed", error instanceof Error ? error.message : String(error));
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess({ popups: [] }));
  }
});
// 주간 추천 상품(2026-12-25, 공개 /pick — 카톡 단톡방 링크, 2026-12-30부터 매주 월요일): ?set=YYYYMMDD 회차(시작 월요일, 없으면 오늘이 든 게시 회차(월요일 ~ 그 주 일요일) → 자동 추천).
// preview=1은 관리자·공급사 계정만 게시 전 회차를 봄. 가격 잠금이면 공개 단가표와 같이 가격 0 · 사람마다 달라 앞단 재사용 끔.
// 2026-12-26 세 번째 요청("TOP 10은 회원 가입한 사람만 — 가입 유도"): 잠금(관리자 > 셀러 회원 '추천 상품', 기본 켬)이 걸리면 로그인한
// 회원·관리자·공급사 계정만 상품을 받고, 손님에게는 상품 없이 401 SELLER_LOGIN_REQUIRED(화면은 가입 안내). 카톡 링크 미리보기는 그대로.
const PICKS_LOGIN_MESSAGE = "주간 추천 TOP 10은 회원만 볼 수 있어요. 로그인하거나 회원가입해 주세요.";
catalogRouter.get("/picks", publicRoute, async (c) => {
  const access = await sellerAccess(c);
  if (!access.canSeePicks) {
    c.header("Cache-Control", "private, no-store");
    return c.json(apiFailure("SELLER_LOGIN_REQUIRED", PICKS_LOGIN_MESSAGE), 401);
  }
  const preview = c.req.query("preview") === "1" && Boolean(access.staff);
  try {
    const view = await getPublicPicks({ set: c.req.query("set") || null, preview });
    const personal = access.pricesGated || access.picksGated || preview;
    c.header("Cache-Control", personal ? "private, no-store" : "public, max-age=0, s-maxage=30, stale-while-revalidate=60");
    return c.json(apiSuccess(access.canSeePrices ? view : lockPicksView(view)));
  } catch (error) {
    c.header("Cache-Control", "no-store");
    return errorResponse(c, error);
  }
});
catalogRouter.get("/operations", publicRoute, async (c) => c.json(apiSuccess(await getCatalogOperationsOverview(c.req.header("x-forwarded-for") || c.req.header("x-real-ip")))));

// 가격변동 공지 엑셀(누구나 받기): days=2026-10-22,2026-10-21 (한국 날짜, 오늘 포함 최근 4일만)
catalogRouter.get("/price-changes/export", publicRoute, async (c) => {
  if (!(await sellerAccess(c)).canSeePrices) return c.json(apiFailure("SELLER_LOGIN_REQUIRED", PRICE_LOGIN_MESSAGE), 401);
  const days = (c.req.query("days") || "").split(",").map((day) => day.trim()).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)).slice(0, 7);
  if (days.length === 0) return c.json(apiFailure("INVALID_INPUT", "받을 날짜를 골라 주세요."), 400);
  const { bytes, filename } = await buildPriceChangeNoticeWorkbook(days);
  return c.body(bytes, 200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "no-store"
  });
});

// 옵션 팝업(누구나): 상품이 들어 있는 옵션 묶음의 안내 문구와 옵션별 최근 7일 가격 흐름(일반공급가·수강생 단가, 원가 제외)
catalogRouter.get("/options/:productId", publicRoute, async (c) => {
  const detail = await getPublicProductOptions(c.req.param("productId"));
  if (!detail) return c.json(apiFailure("NOT_FOUND", "상품을 찾을 수 없습니다."), 404);
  c.header("Cache-Control", "no-store");
  const access = await sellerAccess(c);
  return c.json(apiSuccess(access.canSeePrices ? detail : lockOptionsDetail(detail)));
});

// "이 상품 엑셀 다운로드"(누구나): 옵션별 공급가 표(원가·매입처 제외)
catalogRouter.get("/options/:productId/export", publicRoute, async (c) => {
  if (!(await sellerAccess(c)).canSeePrices) return c.json(apiFailure("SELLER_LOGIN_REQUIRED", PRICE_LOGIN_MESSAGE), 401);
  const origin = new URL(c.req.url).origin;
  const workbook = await buildProductOptionsWorkbook(c.req.param("productId"), origin);
  if (!workbook) return c.json(apiFailure("NOT_FOUND", "상품을 찾을 수 없습니다."), 404);
  return c.body(workbook.bytes, 200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(workbook.filename)}`,
    "Cache-Control": "no-store"
  });
});

// 공급사 사용방법 화면: 운영 기준·영상 목록(관리자 > 사용방법 관리, 빈 칸은 기본값)
catalogRouter.get("/supplier-guide", publicRoute, async (c) => c.json(apiSuccess({ guide: await getSupplierGuide() })));
catalogRouter.get("/seller-guide", publicRoute, async (c) => c.json(apiSuccess({ guide: await getSellerGuide() })));

// 농수산물 백과사전 기기 옮기기 코드(migration 031): 내 후보·체크리스트를 코드로 저장·불러오기. 로그인 없이 쓰고 개인정보는 받지 않습니다.
const PRODUCE_ID = z.string().regex(/^[a-z0-9-]{1,60}$/);
const EncyclopediaSaveSchema = z.object({
  favorites: z.array(PRODUCE_ID).max(400),
  checks: z.record(PRODUCE_ID, z.array(z.boolean()).max(12)).refine((value) => Object.keys(value).length <= 400)
});

// 저장 표가 없거나(DB 준비 전) DB가 실패하면 내부 오류 문구를 그대로 보내지 않고 안내만 돌려줍니다.
const syncStorageFailure = (c: Context, error: unknown, action: string) => {
  if (isMissingSyncTable(error)) {
    return c.json(apiFailure("SYNC_NOT_READY", "기기 옮기기 코드는 운영 배포 후 쓸 수 있어요. 내 후보는 이 기기에 그대로 저장돼요."), 503);
  }
  console.error(`[encyclopedia-sync] ${action} failed: ${error instanceof Error ? error.name : "error"}`);
  return c.json(apiFailure("SYNC_FAILED", "저장 서버에 잠시 문제가 있어요. 잠시 뒤 다시 시도해 주세요."), 500);
};

catalogRouter.post("/encyclopedia/sync", publicRoute, async (c) => {
  const parsed = EncyclopediaSaveSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "저장할 내용을 확인해 주세요."), 400);
  const clientKey = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip") || "local";
  if (!allowSyncCreate(clientKey)) return c.json(apiFailure("TOO_MANY_REQUESTS", "코드를 너무 많이 만들었어요. 잠시 뒤 다시 시도해 주세요."), 429);
  try {
    const save = await createEncyclopediaSave(parsed.data);
    return c.json(apiSuccess(save), 201);
  } catch (error) {
    return syncStorageFailure(c, error, "create");
  }
});

catalogRouter.get("/encyclopedia/sync/:code", publicRoute, async (c) => {
  const code = normalizeSyncCode(c.req.param("code"));
  if (!code) return c.json(apiFailure("INVALID_CODE", "코드 6자리를 확인해 주세요."), 400);
  c.header("Cache-Control", "no-store");
  try {
    const save = await getEncyclopediaSave(code);
    if (!save) return c.json(apiFailure("NOT_FOUND", "그 코드로 저장된 후보가 없어요."), 404);
    return c.json(apiSuccess(save));
  } catch (error) {
    return syncStorageFailure(c, error, "load");
  }
});

// 백과사전 네이버 검색량(관리자가 모아 둔 값). 없으면 빈 목록입니다.
catalogRouter.get("/produce-search", publicRoute, async (c) => {
  c.header("Cache-Control", "public, max-age=300");
  return c.json(apiSuccess(await readProduceSearchStats()));
});

catalogRouter.get("/admin/produce-search/status", adminRoute, async (c) => {
  const config = naverSearchConfig();
  const stats = await readProduceSearchStats();
  return c.json(apiSuccess({
    searchAd: Boolean(config.searchAd),
    datalab: Boolean(config.datalab),
    envNames: NAVER_SEARCH_ENV,
    missing: missingNaverEnv(),
    updatedAt: stats.updatedAt,
    keywordCount: Object.keys(stats.keywords).length
  }));
});

// 관리자 "연결 확인": 검색어 하나로 두 API를 불러 보기만 합니다(저장하지 않음, 키 값은 돌려주지 않음).
catalogRouter.post("/admin/produce-search/check", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  return c.json(apiSuccess(await checkNaverSearch()));
});

const ProduceSearchRefreshSchema = z.object({ keywords: z.array(z.string().trim().min(1).max(40)).min(1).max(25) });
catalogRouter.post("/admin/produce-search/refresh", adminRoute, async (c) => {
  const parsed = ProduceSearchRefreshSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "검색어는 한 번에 1~25개까지 보낼 수 있어요."), 400);
  try {
    return c.json(apiSuccess(await refreshProduceSearch(parsed.data.keywords)));
  } catch (error) {
    if (error instanceof NaverSearchError) return c.json(apiFailure("NAVER_SEARCH_FAILED", error.message), error.status as 409 | 502);
    throw error;
  }
});

catalogRouter.put("/encyclopedia/sync/:code", publicRoute, async (c) => {
  const code = normalizeSyncCode(c.req.param("code"));
  if (!code) return c.json(apiFailure("INVALID_CODE", "코드 6자리를 확인해 주세요."), 400);
  const parsed = EncyclopediaSaveSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "저장할 내용을 확인해 주세요."), 400);
  try {
    const save = await updateEncyclopediaSave(code, parsed.data);
    if (!save) return c.json(apiFailure("NOT_FOUND", "그 코드로 저장된 후보가 없어요."), 404);
    return c.json(apiSuccess(save));
  } catch (error) {
    return syncStorageFailure(c, error, "save");
  }
});

const pdfHeaders = (filename: string, download: boolean, cache = "no-store") => ({
  "Content-Type": "application/pdf",
  "Content-Disposition": `${download ? "attachment" : "inline"}; filename="proposal.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  "Cache-Control": cache
});

// 누구나 받을 수 있는 공급사 입점 제안서(업체명 없는 인쇄용 원본, 배포마다 같은 파일이라 잠시 캐시)
catalogRouter.get("/partner-proposal", publicRoute, async (c) => {
  try {
    const { bytes, filename } = await buildPartnerProposal(null);
    return c.body(bytes as unknown as ArrayBuffer, 200, pdfHeaders(filename, c.req.query("download") === "1", "public, max-age=300, s-maxage=3600"));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/sourcing", publicRoute, async (c) => {
  const parsed = SourcingSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "필수 입력값을 확인해 주세요."), 400);
  return c.json(apiSuccess({ request: await createSourcingRequest(parsed.data) }), 201);
});

// 입점 신청(2026-12-19 네 번째 요청 "입점도 회원가입을 하고 신청하는 방법으로"): 관리자 > 셀러 회원 '입점 신청은 회원만'이 켜져 있으면
// 로그인한 회원(아이디 가입 · 카카오 가입은 가입 마무리까지)만 — 신청서 상세에 어느 회원이 냈는지 한 줄 남깁니다(연락처는 남기지 않음 — 신청서에 따로 씀).
const PARTNER_LOGIN_MESSAGE = "입점 신청은 회원가입·로그인한 뒤에 할 수 있어요.";
catalogRouter.post("/partner", publicRoute, async (c) => {
  const access = await sellerAccess(c);
  if (!access.canApplyPartner) return c.json(apiFailure("SELLER_LOGIN_REQUIRED", PARTNER_LOGIN_MESSAGE), 401);
  const parsed = PartnerSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    const label = PARTNER_FIELD_LABELS[field];
    const message = field === "email" ? "이메일 주소를 확인해 주세요." : field === "agreePrivacy" ? "개인정보 수집·이용에 동의해 주세요." : field === "contact" ? "휴대폰 번호를 확인해 주세요(8자 이상)." : label ? `'${label}' 칸을 확인해 주세요.` : "필수 입력값을 확인해 주세요.";
    // 막힌 신청을 나중에 확인할 수 있게 어느 칸이 문제였는지만 남깁니다(입력값·개인정보는 남기지 않음).
    console.warn(`[partner] rejected: invalid ${field || "body"}`);
    return c.json(apiFailure("INVALID_INPUT", message), 400);
  }
  const { agreePrivacy: _agree, website, hp_extra: hiddenExtra, referenceUrl: rawHomepage, details, ...input } = parsed.data;
  const homepage = normalizeHomepage(rawHomepage);
  const homepageNote = rawHomepage?.trim() && !homepage ? `홈페이지·스토어(입력값): ${rawHomepage.trim()}` : null;
  const memberNote = access.loggedIn && access.member
    ? access.member.provider === SELLER_LOCAL_PROVIDER
      ? `셀러 회원으로 신청: ${sellerDisplayName(access.member)} (아이디 ${access.member.providerId} · 셀러 회원 ${access.member.id.slice(0, 8)})`
      : `카카오 회원으로 신청: ${access.member.nickname || "닉네임 없음"} (셀러 회원 ${access.member.id.slice(0, 8)})`
    : null;
  const keptDetails = homepageNote || memberNote ? [details?.trim(), homepageNote, memberNote].filter(Boolean).join("\n\n") : details;
  const request = await createPartnerRequest(
    { ...input, details: keptDetails, referenceUrl: homepage },
    { hiddenFieldFilled: Boolean(website?.trim() || hiddenExtra?.trim()) }
  );
  return c.json(apiSuccess({ request: { id: request.id, emailStatus: request.emailStatus, notifyStatus: request.notifyStatus } }), 201);
});

catalogRouter.get("/admin", adminRoute, async (c) => c.json(apiSuccess(await getAdminCatalog())));

catalogRouter.get("/admin/products", adminRoute, async (c) => c.json(apiSuccess(await getAdminProductsCatalog({ preview: c.req.query("preview") === "1" }))));

catalogRouter.get("/admin/categories/summary", adminRoute, async (c) => c.json(apiSuccess(await getAdminCategoriesSummary())));
// DB센터에만 있는 카테고리 정리 · 발주오라와 같은지 확인(2026-11-30 '📦 기타' 지우기): 보기(바꾸지 않음) · 상품 옮기기(60개씩) · 빈 카테고리 지우기
catalogRouter.get("/admin/categories/cleanup", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getCategoryCleanup()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/categories/cleanup/move", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as { moves?: Array<{ productId: string; categoryId: string }>; keepOnSale?: boolean } | null;
  if (!body || !Array.isArray(body.moves)) return c.json(apiFailure("INVALID_INPUT", "옮길 상품을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await moveCleanupProducts({ moves: body.moves, keepOnSale: body.keepOnSale !== false }, user?.username || user?.email || "admin")));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/categories/cleanup/finish", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null) as { categoryIds?: string[]; subcategoryIds?: string[] } | null;
  if (!body || (!Array.isArray(body.categoryIds) && !Array.isArray(body.subcategoryIds))) return c.json(apiFailure("INVALID_INPUT", "지울 카테고리를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await finishCategoryCleanup({ categoryIds: body.categoryIds ?? [], subcategoryIds: body.subcategoryIds ?? [] })));
  } catch (error) {
    return errorResponse(c, error);
  }
});


catalogRouter.get("/admin/groups", adminRoute, async (c) => c.json(apiSuccess(await getAdminProductGroups())));
catalogRouter.get("/admin/groups/memberships", adminRoute, async (c) => c.json(apiSuccess(await getProductGroupMemberships())));
catalogRouter.get("/admin/groups/suggestions", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getProductGroupSuggestions()));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 상품을 기존 묶음에 넣기(groupId) / 묶음에서 빼기(groupId null): 상품 등록·상품 리스트 일괄 작업
catalogRouter.post("/admin/groups/assign", adminRoute, async (c) => {
  const parsed = ProductGroupAssignSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "묶음에 넣을 상품을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await assignProductsToGroup(parsed.data.productIds, parsed.data.groupId)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// "따로 보이기"(자동 묶음에서 빼기) 켜기/끄기
catalogRouter.post("/admin/groups/exclusions", adminRoute, async (c) => {
  const parsed = ProductGroupExclusionSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "따로 보일 상품을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await setProductGroupExclusions(parsed.data.productIds, parsed.data.excluded)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 자동 묶음 모두 저장(2026-11-30): keys를 주면 그 자동 묶음만. 저장한 뒤 발주오라 묶음과 똑같은 묶음은 바로 연결합니다(읽은 적이 있으면).
catalogRouter.post("/admin/groups/save-auto", adminRoute, async (c) => {
  const parsed = z.object({ keys: z.array(z.string().trim().min(1).max(400)).max(5000).optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "저장할 자동 묶음을 확인해 주세요."), 400);
  try {
    const result = await saveAutoGroups(parsed.data.keys ?? null);
    await refreshBundleLinks().catch((error) => console.warn("[product-groups] bundle links refresh failed:", error instanceof Error ? error.message : String(error)));
    return c.json(apiSuccess(result));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/groups", adminRoute, async (c) => {
  const parsed = ProductGroupSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "옵션 묶음 입력값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveProductGroup(null, parsed.data)), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/groups/:id", adminRoute, async (c) => {
  const parsed = ProductGroupSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "옵션 묶음 입력값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveProductGroup(c.req.param("id"), parsed.data)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.delete("/admin/groups/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ group: await removeProductGroup(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 목록 + 공급사 센터 로그인 계정·연결된 상품 수(migration 032 전에는 계정 없이) + 정산 방식(공급사 id → 판매수수료/일반 도매·수수료율·주기)
// 영구 삭제한 공급사는 2026-12-25부터 이 목록에 넣지 않고 '삭제된 공급사' 탭(GET /admin/suppliers/deleted)에서 따로 읽습니다.
catalogRouter.get("/admin/suppliers", adminRoute, async (c) => {
  const [base, extras, directory] = await Promise.all([getSuppliers(), getSupplierAdminExtras(), loadSettlementDirectory()]);
  const settlements = Object.fromEntries([...directory.byId.entries()].map(([id, item]) => [id, { type: item.type, commissionRate: item.commissionRate, cycle: item.cycle, weekStart: item.weekStart ?? "mon", explicit: item.explicit, updatedAt: item.updatedAt, updatedBy: item.updatedBy }]));
  // 입점 정보·축하 메일 상태(2026-12-17): 공급사 줄 배지('입점 정보 냄' · '서류 N/2' · '아이디 만들기 기다림')
  const supplierIds = (base.suppliers as Array<{ id: string }>).map((item) => item.id);
  // 공급 계약서(2026-12-29): 서명한 적이 있는 공급사의 지금 상태 · 마지막 서명 때(배지 '계약서 서명' · '다시 서명 필요')
  const [onboardingRows, inviteRows, contractRows] = await Promise.all([
    supplierOnboardingSummaries(supplierIds).catch(() => new Map()),
    supplierInviteStates(supplierIds).catch(() => new Map()),
    supplierContractStates(supplierIds, directory.byId).catch((error) => {
      console.warn("[supply-contract] list states failed", error instanceof Error ? error.message : String(error));
      return new Map();
    })
  ]);
  const onboarding = Object.fromEntries([...onboardingRows.entries()]);
  const invites = Object.fromEntries([...inviteRows.entries()].filter(([, invite]) => invite.status !== "none" && invite.status !== "used"));
  const contracts = Object.fromEntries([...contractRows.entries()]);
  return c.json(apiSuccess({ ...base, ...extras, settlements, onboarding, invites, contracts }));
});

// 공급사 관리 > '삭제된 공급사' 탭(2026-12-25 관리자 요청 — 공급사 목록 칸 대신 탭으로): 영구 삭제한 공급사 이름·지운 때·지운 사람·지운 기록 수(읽기만)
catalogRouter.get("/admin/suppliers/deleted", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    return c.json(apiSuccess({ deletedSuppliers: await listDeletedSuppliers() }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 입점 정보(2026-12-17): 공급사가 첫 로그인 때 낸 정보 · 서류(사업자등록증·통장 사본) · 입점 축하 메일 상태
catalogRouter.get("/admin/suppliers/:id/onboarding", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    return c.json(apiSuccess(await getSupplierOnboardingAdmin(c.req.param("id"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 서류 사진 보기: 로그인한 관리자에게만 사진 내용을 직접 보냄(공개 주소 없음 · 캐시 안 함)
catalogRouter.get("/admin/suppliers/:id/documents/:kind", adminRoute, async (c) => {
  try {
    const file = await readSupplierDocument(c.req.param("id"), c.req.param("kind"), "admin");
    return c.body(file.bytes, 200, supplierDocumentHeaders(file));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급 계약서(2026-12-29): 지금 계약서(거래 조건·당사자·확인값) · 서명 기록(서명 그림·동의 문구·접속 주소·브라우저 · 확인값 검사) · 서명 요청 상태
catalogRouter.get("/admin/suppliers/:id/contract", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    return c.json(apiSuccess(await getSupplierContractAdmin(c.req.param("id"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 서명 요청: 다음 로그인 때 공급사 화면에 서명 창(닫을 수 없음)을 띄움 — 지금 조건으로 이미 서명했으면 409
catalogRouter.post("/admin/suppliers/:id/contract/request", adminRoute, async (c) => {
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await requestSupplierContractSignature(c.req.param("id"), user.username || user.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 입점 축하 메일(아이디·비밀번호 만들기 링크) 보내기 · 다시 보내기 — 응답의 link는 관리자만(카카오톡으로 보낼 때)
const SupplierInviteSchema = z.object({ email: z.string().trim().max(160).nullable().optional() });
catalogRouter.post("/admin/suppliers/:id/invite", adminRoute, async (c) => {
  const parsed = SupplierInviteSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "이메일 주소를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await sendSupplierInvite(c.req.param("id"), { email: parsed.data.email }, user.username || user.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 정산 방식 저장(2026-11-25): 판매수수료(수수료율) · 일반 도매(매입), 지급 주기(주 정산 · 월 정산 · 2026-11-26 매일 정산),
// 주 정산 기간(2026-12-02: 월~일 "mon" · 화~월 "tue", 2026-12-07부터 수~화 "wed" … 일~토 "sun" — 보내지 않으면 저장한 값 그대로)
const SupplierSettlementSchema = z.object({
  type: z.enum(["commission", "wholesale"]),
  commissionRate: z.number().min(0).max(100).optional(),
  cycle: z.enum(["weekly", "monthly", "daily"]),
  weekStart: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]).optional()
});

catalogRouter.put("/admin/suppliers/:id/settlement", adminRoute, async (c) => {
  const parsed = SupplierSettlementSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "정산 방식·수수료율(0~100%)·지급 주기·주 정산 기간을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    const saved = await saveSupplierSettlementSettings(c.req.param("id"), parsed.data, user.username || user.email || null);
    return c.json(apiSuccess({ settlement: { type: saved.type, commissionRate: saved.commissionRate, cycle: saved.cycle, weekStart: saved.weekStart ?? "mon", explicit: saved.explicit, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy } }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/suppliers", adminRoute, async (c) => {
  const parsed = SupplierSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "매입처 정보를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ supplier: await createSupplier(parsed.data) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/suppliers/:id", adminRoute, async (c) => {
  const parsed = SupplierSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "매입처 정보를 확인해 주세요."), 400);
  try {
    const previousName = (await getSuppliers(true)).suppliers.find((item) => item.id === c.req.param("id"))?.name;
    const supplier = await updateSupplier(c.req.param("id"), parsed.data);
    // 이름을 바꾸면 상품·판매 내역의 공급사 이름도 함께 바꿉니다(공급사 센터 연결 유지).
    if (previousName && previousName !== supplier.name) await renameSupplierLinks(previousName, supplier.name);
    return c.json(apiSuccess({ supplier }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/suppliers/:id/account", adminRoute, async (c) => {
  const parsed = SupplierAccountCreateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "아이디·비밀번호를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ account: await createSupplierAccount(c.req.param("id"), parsed.data) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/suppliers/:id/account", adminRoute, async (c) => {
  const parsed = SupplierAccountUpdateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "계정 설정을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ account: await updateSupplierAccount(c.req.param("id"), parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.delete("/admin/suppliers/:id/account", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ deleted: await deleteSupplierAccount(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 변경 요청(상품 수정·신규 등록): 승인하면 상품에 반영합니다.
catalogRouter.get("/admin/supplier-requests/summary", adminRoute, async (c) => {
  c.header("Cache-Control", "no-store");
  // profileChanges = 공급사가 사업자등록번호·정산 계좌를 등록·변경했는데 관리자가 아직 확인하지 않은 알림 수(2026-11-27)
  // soldOut·soldOutLatest = 승인 대기 중인 공급사 품절 요청 수 · 최근 3건(2026-12-29, 관리자 화면 오른쪽 아래 알림 창)
  const [pending, profileChanges, soldOut] = await Promise.all([pendingSupplierRequestCount(), countUncheckedProfileChanges(), pendingSoldOutRequests()]);
  return c.json(apiSuccess({ ...pending, profileChanges, ...soldOut }));
});

// 공급사 정보 변경 알림(2026-11-27 관리자 요청 "공급사가 사업자등록번호·정산 계좌를 바꾸면 관리자에게 '공급사가 변경했다' 알림 로그"):
// scope=unchecked(확인 전만, 기본) · all(최근 기록). 계좌는 끝 4자리만 남아 있습니다. migration 038 전에는 available false.
const ProfileChangeScope = z.enum(["unchecked", "all"]);

catalogRouter.get("/admin/supplier-profile-changes", adminRoute, async (c) => {
  const scope = ProfileChangeScope.safeParse(c.req.query("scope") || "unchecked");
  if (!scope.success) return c.json(apiFailure("INVALID_INPUT", "보기 방식을 확인해 주세요."), 400);
  const limit = Number(c.req.query("limit") || 30);
  c.header("Cache-Control", "no-store");
  return c.json(apiSuccess(await listSupplierProfileChanges({ scope: scope.data, limit })));
});

const ProfileChangeCheckSchema = z.object({ ids: z.array(z.string().trim().min(1).max(80)).max(200).optional() });

catalogRouter.post("/admin/supplier-profile-changes/check", adminRoute, async (c) => {
  const parsed = ProfileChangeCheckSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "확인할 알림을 다시 골라 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await checkSupplierProfileChanges(parsed.data.ids ?? null, user.username || user.email || null)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.get("/admin/supplier-requests", adminRoute, async (c) => {
  const status = SupplierRequestStatusQuery.safeParse(c.req.query("status") || "pending");
  try {
    c.header("Cache-Control", "no-store");
    return c.json(apiSuccess(await listAdminSupplierRequests(status.success ? status.data : "pending")));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/supplier-requests/:id/approve", adminRoute, async (c) => {
  const parsed = SupplierApproveSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "승인 내용을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await approveSupplierRequest(c.req.param("id"), parsed.data, user.username || user.email)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/supplier-requests/:id/reject", adminRoute, async (c) => {
  const parsed = SupplierRejectSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "반려 사유를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await rejectSupplierRequest(c.req.param("id"), parsed.data.reason, user.username || user.email)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.delete("/admin/suppliers/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ supplier: await removeSupplier(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 공급사 영구 삭제(2026-12-08): 지울 것 미리 보기(아무것도 지우지 않음) · 지우기(공급사 이름을 그대로 입력해 확인). 공개 단가표 버전은 올리지 않음.
catalogRouter.get("/admin/suppliers/:id/purge", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ purge: await previewSupplierPurge({ supplierId: c.req.param("id") }) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

const SupplierPurgeSchema = z.object({ confirmName: z.string().trim().min(1).max(120) });

catalogRouter.post("/admin/suppliers/:id/purge", adminRoute, async (c) => {
  const parsed = SupplierPurgeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "지울 공급사 이름을 그대로 입력해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    const result = await purgeSupplier({ supplierId: c.req.param("id"), confirmName: parsed.data.confirmName }, user.username || user.email || null);
    return c.json(apiSuccess({ purge: result }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.get("/admin/shipping-policies", adminRoute, async (c) => c.json(apiSuccess(await getShippingPolicies())));

catalogRouter.post("/admin/shipping-policies", adminRoute, async (c) => {
  const parsed = ShippingPolicySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", shippingPolicyError(parsed.error)), 400);
  try {
    return c.json(apiSuccess({ policy: await createShippingPolicy(parsed.data) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/shipping-policies/:id", adminRoute, async (c) => {
  const parsed = ShippingPolicySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", shippingPolicyError(parsed.error)), 400);
  try {
    return c.json(apiSuccess({ policy: await updateShippingPolicy(c.req.param("id"), parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.delete("/admin/shipping-policies/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ policy: await removeShippingPolicy(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.get("/admin/notices", adminRoute, async (c) => c.json(apiSuccess(await getAdminNoticesCatalog())));

catalogRouter.get("/admin/history", adminRoute, async (c) => c.json(apiSuccess(await getAdminHistoryCatalog())));

catalogRouter.get("/admin/sourcing", adminRoute, async (c) => c.json(apiSuccess(await getAdminSourcingCatalog())));

catalogRouter.get("/admin/overview", adminRoute, async (c) => {
  const [overview, baljuora] = await Promise.all([getAdminOverview(), getBaljuoraHomeSummary()]);
  return c.json(apiSuccess({ overview, baljuora }));
});

// 운영 홈(2026-11-24): 매출처(셀러)·공급사 총수와 30일 전 대비 증감, 아이디(로그인 계정)마다 저장하는 화면 배치
catalogRouter.get("/admin/member-stats", adminRoute, async (c) => c.json(apiSuccess(await getMemberStats())));
catalogRouter.get("/admin/home-layout", adminRoute, async (c) => c.json(apiSuccess({ layout: await getAdminHomeLayout(c.var.currentUser.id) })));
catalogRouter.put("/admin/home-layout", adminRoute, async (c) => {
  const layout = await saveAdminHomeLayout(c.var.currentUser.id, await c.req.json().catch(() => null));
  if (!layout) return c.json(apiFailure("VALIDATION_ERROR", "화면 배치 형식이 올바르지 않아요."), 400);
  return c.json(apiSuccess({ layout }));
});
catalogRouter.delete("/admin/home-layout", adminRoute, async (c) => c.json(apiSuccess(await resetAdminHomeLayout(c.var.currentUser.id))));

// 관리자 계정(2026-11-24, 서브 마스터 MD): 같은 권한(role admin)의 계정 만들기·비밀번호 새로 정하기·지우기·내 비밀번호 바꾸기
function adminAccountResponse(c: Context, error: unknown) {
  if (error instanceof AdminAccountError) {
    const status = error.status === 403 || error.status === 404 || error.status === 409 ? error.status : 400;
    return c.json(apiFailure(status === 400 ? "VALIDATION_ERROR" : status === 403 ? "FORBIDDEN" : status === 404 ? "NOT_FOUND" : "CONFLICT", error.message), status);
  }
  throw error;
}
catalogRouter.get("/admin/admins", adminRoute, async (c) => c.json(apiSuccess({ admins: await listAdminAccounts(c.var.currentUser.id) })));
catalogRouter.post("/admin/admins", adminRoute, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return c.json(apiSuccess({ admin: await createAdminAccount(body, c.var.currentUser.id) }), 201);
  } catch (error) {
    return adminAccountResponse(c, error);
  }
});
catalogRouter.post("/admin/admins/me/password", adminRoute, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return c.json(apiSuccess(await changeOwnAdminPassword(c.var.currentUser.id, body.currentPassword, body.newPassword, c.var.session?.id)));
  } catch (error) {
    return adminAccountResponse(c, error);
  }
});
catalogRouter.put("/admin/admins/:id/password", adminRoute, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return c.json(apiSuccess(await resetAdminPassword(c.req.param("id"), body.password, c.var.currentUser.id)));
  } catch (error) {
    return adminAccountResponse(c, error);
  }
});
catalogRouter.delete("/admin/admins/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await deleteAdminAccount(c.req.param("id"), c.var.currentUser.id)));
  } catch (error) {
    return adminAccountResponse(c, error);
  }
});


catalogRouter.get("/admin/products/export", adminRoute, async (c) => {
  const mode = c.req.query("mode") === "bulk" ? "bulk" : "list";
  const rawIds = c.req.query("ids") || "";
  const ids = rawIds.split(",").map((id) => id.trim()).filter(Boolean);
  if (mode === "list" && ids.length > 5000) {
    return c.json(apiFailure("INVALID_INPUT", "한 번에 최대 5,000개 상품까지 선택할 수 있습니다."), 400);
  }
  const workbook = mode === "bulk" ? await buildBulkProductWorkbook() : await buildProductListWorkbook(ids.length > 0 ? ids : undefined);
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const filename = mode === "bulk"
    ? `상품일괄변경_${today}.xlsx`
    : `${ids.length > 0 ? "선택상품리스트" : "상품리스트"}_${today}.xlsx`;
  return c.body(workbook, 200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "no-store"
  });
});

catalogRouter.post("/admin/products/export-selected", adminRoute, async (c) => {
  const parsed = z.object({
    ids: z.array(z.string().trim().min(1)).min(1).max(5000)
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(apiFailure("INVALID_INPUT", "다운로드할 상품을 하나 이상 선택해 주세요."), 400);
  }
  // 체크한 상품은 발주오라 "대량상품등록_양식"으로 내려받습니다.
  const workbook = await buildBaljuoraRegisterWorkbook(parsed.data.ids);
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return c.body(workbook, 200, {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`발주오라_대량상품등록_${today}.xlsx`)}`,
    "Cache-Control": "no-store"
  });
});

// 체크한 상품만 일괄변경 양식으로(2026-12-03 관리자 요청 "원가·수강생 단가·기본가를 엑셀로 한 번에"):
// 상품 리스트 선택 막대 '엑셀로 가격 바꾸기' → 받은 파일의 원가·수강생 단가·기본가(일반공급가) 칸을 고쳐 '엑셀 업로드'로 올리면 세 가격이 한 번에 바뀝니다.
// 파일만 만들고 상품은 바꾸지 않아 공개 단가표 버전을 올리지 않습니다(catalog-version NON_CATALOG_ADMIN_PATH).
catalogRouter.post("/admin/products/export-bulk", adminRoute, async (c) => {
  const parsed = z.object({
    ids: z.array(z.string().trim().min(1)).min(1).max(5000)
  }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(apiFailure("INVALID_INPUT", "엑셀로 받을 상품을 하나 이상(최대 5,000개) 체크해 주세요."), 400);
  }
  try {
    const workbook = await buildBulkProductWorkbook(parsed.data.ids);
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    return c.body(workbook, 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`상품가격변경_선택${parsed.data.ids.length}개_${today}.xlsx`)}`,
      "Cache-Control": "no-store"
    });
  } catch (error) {
    if (error instanceof DatabaseError) return errorResponse(c, error);
    throw error;
  }
});

// 단가관리 엑셀에서 반영할 가격 항목(쉼표 구분: cost,a,general). 없으면 세 항목 모두 반영합니다.
function priceFieldsFrom(value: unknown): PriceField[] | undefined {
  if (typeof value !== "string") return undefined;
  const allowed = new Set<string>(ALL_PRICE_FIELDS);
  return value.split(",").map((item) => item.trim()).filter((item): item is PriceField => allowed.has(item));
}

// 공급사 단가표: 미리보기에서 입력한 마진(%)과 신규 등록 여부. 마진은 0~90% 범위만 받습니다.
function contractOptionsFrom(form: FormData): ContractOptions {
  const margin = (key: string, fallback: number) => {
    const raw = form.get(key);
    if (typeof raw !== "string" || raw.trim() === "") return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > 90) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "마진은 0~90% 사이로 입력해 주세요.", 400);
    }
    return Math.round(value * 10) / 10;
  };
  const createMissing = form.get("createMissing");
  // 미리보기에서 행마다 입력한 신규 상품코드(JSON { "행번호": "코드" })
  let newCodes: Record<string, string> | undefined;
  const rawCodes = form.get("newCodes");
  if (typeof rawCodes === "string" && rawCodes.trim()) {
    try {
      const parsed = JSON.parse(rawCodes) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        newCodes = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === "string" && value.trim()).slice(0, 5000).map(([key, value]) => [key, String(value).trim().slice(0, 80)]));
      }
    } catch {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "입력한 상품코드를 읽지 못했습니다. 다시 시도해 주세요.", 400);
    }
  }
  return {
    aMargin: margin("aMargin", DEFAULT_CONTRACT_OPTIONS.aMargin),
    generalMargin: margin("generalMargin", DEFAULT_CONTRACT_OPTIONS.generalMargin),
    createMissing: typeof createMissing === "string" ? createMissing === "true" : DEFAULT_CONTRACT_OPTIONS.createMissing,
    newCodes
  };
}

catalogRouter.post("/admin/products/import-preview", adminRoute, async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!file || typeof file === "string") {
    return c.json(apiFailure("INVALID_FILE", "엑셀 파일을 선택해 주세요."), 400);
  }
  if (file.size > 5 * 1024 * 1024) {
    return c.json(apiFailure("FILE_TOO_LARGE", "엑셀 파일은 5MB 이하만 업로드할 수 있습니다."), 400);
  }
  try {
    const preview = await previewBulkProductWorkbook(new Uint8Array(await file.arrayBuffer()), priceFieldsFrom(form.get("priceFields")), contractOptionsFrom(form));
    return c.json(apiSuccess(preview));
  } catch (error) {
    if (error instanceof DatabaseError) return errorResponse(c, error);
    throw error;
  }
});

catalogRouter.post("/admin/products/import-apply", adminRoute, async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!file || typeof file === "string") {
    return c.json(apiFailure("INVALID_FILE", "엑셀 파일을 선택해 주세요."), 400);
  }
  if (file.size > 5 * 1024 * 1024) {
    return c.json(apiFailure("FILE_TOO_LARGE", "엑셀 파일은 5MB 이하만 업로드할 수 있습니다."), 400);
  }
  try {
    const user = c.var.currentUser;
    const result = await applyBulkProductWorkbook(
      new Uint8Array(await file.arrayBuffer()),
      user.username || user.email,
      priceFieldsFrom(form.get("priceFields")),
      contractOptionsFrom(form)
    );
    return c.json(apiSuccess(result));
  } catch (error) {
    if (error instanceof DatabaseError) return errorResponse(c, error);
    throw error;
  }
});

// 팝업 관리(2026-12-14, 관리자 > 공지·운영 > 팝업 관리): 목록 · 만들기 · 고치기 · 켜기/끄기 · 순서 · 지우기 · 이미지 올리기.
// 공개 단가표 상품 자료와 상관없어 바뀜 표시를 올리지 않습니다(catalog-version.ts NON_CATALOG_ADMIN_PATH).
function popupEditor(c: Context) {
  const user = c.var.currentUser;
  return user?.name || user?.username || user?.email || null;
}
catalogRouter.get("/admin/popups", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await listSitePopupsAdmin()));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.post("/admin/popups", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(apiSuccess({ popup: await createSitePopup(body, popupEditor(c)) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.put("/admin/popups/order", adminRoute, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === "string").slice(0, 100) : null;
  if (!ids) return c.json(apiFailure("INVALID_INPUT", "팝업 순서를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await reorderSitePopups(ids)));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.post("/admin/popups/image-upload", adminRoute, async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json(apiFailure("INVALID_FILE", "팝업 이미지를 선택해 주세요."), 400);
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
    return c.json(apiFailure("INVALID_FILE_TYPE", "팝업 이미지는 JPG·PNG·WEBP·GIF만 올릴 수 있어요."), 400);
  }
  if (file.size >= 5 * 1024 * 1024) return c.json(apiFailure("FILE_TOO_LARGE", "팝업 이미지는 5MB 미만만 올릴 수 있어요."), 400);
  try {
    const user = c.var.currentUser;
    const stored = await storagePut(`catalog/popups/${Date.now()}-${file.name}`, new Uint8Array(await file.arrayBuffer()), file.type, { userId: user.id });
    return c.json(apiSuccess({ file: stored }), 201);
  } catch (error) {
    if (error instanceof StorageError) return c.json(apiFailure(error.code, error.message), error.status as 400 | 404 | 502 | 503);
    throw error;
  }
});
catalogRouter.put("/admin/popups/:id/active", adminRoute, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { isActive?: unknown } | null;
  if (typeof body?.isActive !== "boolean") return c.json(apiFailure("INVALID_INPUT", "켜기·끄기 값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ popup: await setSitePopupActive(c.req.param("id"), body.isActive, popupEditor(c)) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.put("/admin/popups/:id", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(apiSuccess({ popup: await updateSitePopup(c.req.param("id"), body, popupEditor(c)) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.delete("/admin/popups/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await deleteSitePopup(c.req.param("id"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 주간 추천 상품 관리(2026-12-25, 관리자 > 공지·운영 > 추천 상품): 회차(월요일 ~ 그 주 일요일, 2026-12-30 전에는 2주) 목록·자동 후보 · 상품 찾기 · 만들기 · 고치기 · 게시 켜기/끄기 · 지우기.
// 공개 단가표 상품 자료와 상관없어 바뀜 표시를 올리지 않습니다(catalog-version.ts NON_CATALOG_ADMIN_PATH).
catalogRouter.get("/admin/picks", adminRoute, async (c) => {
  try {
    // membersOnly: 공개 /pick 회원 전용 잠금이 걸려 있는지(카톡 글 끝 줄·안내, 2026-12-26)
    const access = await sellerAccess(c);
    return c.json(apiSuccess({ ...(await getPicksAdmin()), membersOnly: access.picksGated }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
// 품절·가격 변동 카톡 안내(2026-12-27, 관리자 > 공지·팝업 > 품절·가격 카톡): 날짜마다 품절 상품 이름 · 가격이 바뀐 상품 수(읽기만).
// membersOnly: 가격 회원 잠금이 걸려 있는지(가격 변동 카톡 글 끝 줄). GET만이라 공개 단가표 바뀜 표시와 상관없습니다.
catalogRouter.get("/admin/kakao-notices", adminRoute, async (c) => {
  try {
    const access = await sellerAccess(c);
    return c.json(apiSuccess({ ...(await getKakaoNoticesView()), membersOnly: access.pricesGated }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
// 카톡 상품 안내 이미지(2026-12-28): 그날 품절·재입고·신규·가격 인상·인하 + 주간 TOP 10 자료 · 설정 저장 · TOP 10 사진 받기(관리자만).
catalogRouter.get("/admin/kakao-cardnews", adminRoute, async (c) => {
  try {
    const access = await sellerAccess(c);
    return c.json(apiSuccess({ ...(await getKakaoCardnewsView(c.req.query("day") ?? null)), membersOnly: access.pricesGated }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
const CardnewsSettingsBody = z.object({ settings: z.record(z.string(), z.unknown()), baseUpdatedAt: z.string().max(40).nullable().optional() });
catalogRouter.put("/admin/kakao-cardnews/settings", adminRoute, async (c) => {
  const parsed = CardnewsSettingsBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "설정 값이 올바르지 않아요."), 400);
  try {
    return c.json(apiSuccess({ settings: await saveCardnewsSettings(parsed.data.settings, parsed.data.baseUpdatedAt ?? null, popupEditor(c)) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.get("/admin/kakao-cardnews/image", adminRoute, async (c) => {
  try {
    const image = await fetchCardnewsImage(c.req.query("u") ?? "");
    return new Response(image.bytes, {
      headers: {
        "Content-Type": image.contentType,
        "Cache-Control": "private, max-age=600",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox"
      }
    });
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.get("/admin/picks/candidates", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ items: await searchPickCandidates(c.req.query("q") || "") }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.post("/admin/picks", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(apiSuccess({ issue: await createPickIssue(body, popupEditor(c)) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.put("/admin/picks/:id/published", adminRoute, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { published?: unknown } | null;
  if (typeof body?.published !== "boolean") return c.json(apiFailure("INVALID_INPUT", "게시 켜기·끄기 값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ issue: await setPickIssuePublished(c.req.param("id"), body.published, popupEditor(c)) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.put("/admin/picks/:id", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(apiSuccess({ issue: await updatePickIssue(c.req.param("id"), body, popupEditor(c)) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
catalogRouter.delete("/admin/picks/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await deletePickIssue(c.req.param("id"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/products/image-upload", adminRoute, async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return c.json(apiFailure("INVALID_FILE", "상품 이미지를 선택해 주세요."), 400);
  if (!["image/jpeg", "image/png"].includes(file.type)) {
    return c.json(apiFailure("INVALID_FILE_TYPE", "상품 이미지는 JPEG 또는 PNG만 업로드할 수 있습니다."), 400);
  }
  if (file.size >= 5 * 1024 * 1024) {
    return c.json(apiFailure("FILE_TOO_LARGE", "상품 이미지는 5MB 미만만 업로드할 수 있습니다."), 400);
  }
  try {
    const user = c.var.currentUser;
    const stored = await storagePut(`catalog/products/${Date.now()}-${file.name}`, new Uint8Array(await file.arrayBuffer()), file.type, { userId: user.id });
    return c.json(apiSuccess({ file: stored }), 201);
  } catch (error) {
    if (error instanceof StorageError) return c.json(apiFailure(error.code, error.message), error.status as 400 | 404 | 502 | 503);
    throw error;
  }
});

catalogRouter.post("/admin/groups/image-upload", adminRoute, async (c) => {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return c.json(apiFailure("INVALID_FILE", "묶음상품 대표 이미지를 선택해 주세요."), 400);
  if (!["image/jpeg", "image/png"].includes(file.type)) {
    return c.json(apiFailure("INVALID_FILE_TYPE", "대표 이미지는 JPEG 또는 PNG만 업로드할 수 있습니다."), 400);
  }
  if (file.size >= 5 * 1024 * 1024) {
    return c.json(apiFailure("FILE_TOO_LARGE", "대표 이미지는 5MB 미만만 업로드할 수 있습니다."), 400);
  }
  try {
    const user = c.var.currentUser;
    const stored = await storagePut(`catalog/groups/${Date.now()}-${file.name}`, new Uint8Array(await file.arrayBuffer()), file.type, { userId: user.id });
    return c.json(apiSuccess({ file: stored }), 201);
  } catch (error) {
    if (error instanceof StorageError) return c.json(apiFailure(error.code, error.message), error.status as 400 | 404 | 502 | 503);
    throw error;
  }
});

// 잘 팔리는 순 자동 진열(2026-11-30): 미리보기(GET, 아무것도 바꾸지 않음) · 적용(POST, 진열순서 바꿈) · 설정만 저장(PUT, 공개 단가표 바뀜 표시 없음)
catalogRouter.get("/admin/products/display-order/auto", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getAutoDisplayOrder({
      periodDays: c.req.query("periodDays"),
      metric: c.req.query("metric"),
      unavailableLast: c.req.query("unavailableLast"),
      categoryOrder: c.req.query("categoryOrder")
    })));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/products/display-order/auto", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return c.json(apiFailure("INVALID_INPUT", "자동 진열 설정을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await applyAutoDisplayOrder(body, user?.username || user?.email || "admin", "admin")));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/products/display-order/auto/settings", adminRoute, async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return c.json(apiFailure("INVALID_INPUT", "자동 진열 설정을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await saveAutoDisplayOrderSettings(body)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/products/display-order", adminRoute, async (c) => {
  const parsed = ProductDisplayOrderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "상품 노출순서 입력값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess(await updateProductDisplayOrder(parsed.data.items)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 상품 정보 칸 저장(상품을 저장한 뒤). 표가 없으면(037 전, 운영 DB를 쓰는 미리보기) 상품은 저장하고 안내만 돌려줍니다.
// 상품 창 '함께 넣을 카테고리'(migration 040): 보냈을 때만 저장. 표가 없으면(040 전, 운영 DB를 쓰는 미리보기) 상품은 저장하고 안내만.
async function saveCategoryLinksAfterProduct(productId: string, links: string[] | undefined) {
  if (links === undefined) return { categoryLinksWarning: null as string | null };
  if (!(await categoryTreeReady())) return { categoryLinksWarning: CATEGORY_TREE_NOT_READY_MESSAGE };
  const unknown = await replaceCategoryLinks(productId, links, "admin");
  return { categoryLinks: (await loadCategoryLinks([productId])).get(productId) ?? [], categoryLinksWarning: unknown.length > 0 ? `찾지 못한 카테고리 ${unknown.length}개는 빼고 저장했어요(다른 화면에서 지운 카테고리).` : null };
}

async function saveExtrasAfterProduct(productId: string, extras: z.infer<typeof ProductExtrasSchema> | undefined) {
  if (!extras) return { extras: undefined, extrasWarning: null as string | null };
  try {
    return { extras: await saveEditableProductExtras(productId, extras), extrasWarning: null };
  } catch (error) {
    if (isMissingExtrasTable(error) || (error instanceof DatabaseError && error.message === EXTRAS_NOT_READY_MESSAGE)) return { extras: undefined, extrasWarning: EXTRAS_NOT_READY_MESSAGE };
    throw error;
  }
}

catalogRouter.post("/admin/products", adminRoute, async (c) => {
  const parsed = ProductSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", productInputMessage(parsed.error)), 400);
  // 신규 상품은 상품코드가 꼭 있어야 합니다(발주오라·단가관리 코드와 1:1).
  if (!parsed.data.productCode?.trim()) return c.json(apiFailure("INVALID_INPUT", "상품코드를 입력해 주세요."), 400);
  const extrasProblem = productExtrasProblems(parsed.data.extras)[0];
  if (extrasProblem) return c.json(apiFailure("INVALID_INPUT", extrasProblem), 400);
  try {
    const { extras, categoryLinks, ...input } = parsed.data;
    const product = await createProduct(input);
    return c.json(apiSuccess({ product, ...await saveExtrasAfterProduct(product.id, extras), ...await saveCategoryLinksAfterProduct(product.id, categoryLinks) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 상품 수정 창: 상품 정보 칸(발주오라 상품 등록 화면과 같은 칸). ready false = DB 업데이트(037) 전.
catalogRouter.get("/admin/products/:id/extras", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess(await getProductExtras(c.req.param("id"))));
  } catch (error) {
    return errorResponse(c, error);
  }
});

const BulkUpdateSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(500),
  changes: z.object({
    isVisible: z.boolean().optional(),
    isSoldOut: z.boolean().optional(),
    isSeasonEnded: z.boolean().optional(),
    categoryId: z.string().trim().min(1).optional(),
    shippingPolicyId: z.string().trim().min(1).nullable().optional(),
    courier: z.string().trim().max(100).nullable().optional(),
    supplierName: z.string().trim().max(160).nullable().optional(),
    notes: z.string().trim().max(3000).nullable().optional(),
    packaging: z.string().trim().max(500).nullable().optional(),
    imageUrl: z.string().trim().max(2048).nullable().optional(),
    season: z.object({
      isAlwaysOnSale: z.boolean(),
      saleStartMonth: z.coerce.number().int().min(1).max(12).nullable(),
      saleEndMonth: z.coerce.number().int().min(1).max(12).nullable()
    }).refine((value) => value.isAlwaysOnSale || (value.saleStartMonth != null && value.saleEndMonth != null), { message: "판매 시작월과 종료월을 함께 선택해 주세요." }).optional(),
    // 원가 기준 가격(수강생 단가 = 원가 + %, 일반공급가 = 원가 + %, 10원 단위 올림)
    pricing: z.object({
      aPercent: z.number().refine(isValidMarkupPercent, { message: "수강생 단가 %는 0보다 크고 300 이하(소수 첫째 자리까지)로 넣어 주세요." }).nullable().optional(),
      generalPercent: z.number().refine(isValidMarkupPercent, { message: "일반공급가 %는 0보다 크고 300 이하(소수 첫째 자리까지)로 넣어 주세요." }).nullable().optional()
    }).refine((value) => Boolean(value.aPercent || value.generalPercent), { message: "원가 기준 가격은 수강생 단가나 일반공급가 중 하나 이상 골라 주세요." }).optional()
  }).refine((value) => Object.keys(value).length > 0, { message: "변경할 항목을 하나 이상 선택해 주세요." })
});

catalogRouter.post("/admin/products/bulk-update", adminRoute, async (c) => {
  const parsed = BulkUpdateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", parsed.error.issues[0]?.message || "일괄 변경 입력값을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    return c.json(apiSuccess(await bulkUpdateProducts([...new Set(parsed.data.ids)], parsed.data.changes, user.username || user.email)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/products/:id", adminRoute, async (c) => {
  const parsed = ProductSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", productInputMessage(parsed.error)), 400);
  const extrasProblem = productExtrasProblems(parsed.data.extras)[0];
  if (extrasProblem) return c.json(apiFailure("INVALID_INPUT", extrasProblem), 400);
  try {
    const user = c.var.currentUser;
    const { extras, categoryLinks, ...input } = parsed.data;
    const product = await updateProduct(c.req.param("id"), input, user.username || user.email);
    return c.json(apiSuccess({ product, ...await saveExtrasAfterProduct(product.id, extras), ...await saveCategoryLinksAfterProduct(product.id, categoryLinks) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

const BulkDeleteSchema = z.object({ ids: z.array(z.string().trim().min(1)).min(1).max(500) });

catalogRouter.post("/admin/products/bulk-delete", adminRoute, async (c) => {
  const parsed = BulkDeleteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "삭제할 상품을 1~500개 선택해 주세요."), 400);
  try {
    return c.json(apiSuccess(await removeProducts(parsed.data.ids)));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.delete("/admin/products/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ product: await removeProduct(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/categories", adminRoute, async (c) => {
  const parsed = CategorySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "카테고리 입력값을 확인해 주세요."), 400);
  return c.json(apiSuccess({ category: await createCategory(parsed.data) }), 201);
});

catalogRouter.put("/admin/categories/:id", adminRoute, async (c) => {
  const parsed = CategorySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "카테고리 입력값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ category: await updateCategory(c.req.param("id"), parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.delete("/admin/categories/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ category: await removeCategory(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.get("/admin/subcategories", adminRoute, async (c) => c.json(apiSuccess({ subcategories: await listSubcategories() })));

catalogRouter.post("/admin/subcategories", adminRoute, async (c) => {
  const parsed = SubcategorySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "카테고리 이름을 확인해 주세요(1~50자)."), 400);
  try {
    return c.json(apiSuccess({ subcategory: await createSubcategory(parsed.data) }), 201);
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/subcategories/:id", adminRoute, async (c) => {
  const parsed = SubcategoryUpdateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "2차 카테고리 이름을 확인해 주세요(1~50자)."), 400);
  try {
    return c.json(apiSuccess({ subcategory: await updateSubcategory(c.req.param("id"), parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.delete("/admin/subcategories/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ subcategory: await removeSubcategory(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/notices", adminRoute, async (c) => {
  const parsed = NoticeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공지 입력값을 확인해 주세요."), 400);
  return c.json(apiSuccess({ notice: await createNotice(parsed.data) }), 201);
});

catalogRouter.put("/admin/notices/:id", adminRoute, async (c) => {
  const parsed = NoticeSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "공지 입력값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ notice: await updateNotice(c.req.param("id"), parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/settings", adminRoute, async (c) => {
  const parsed = SettingSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "설정 입력값을 확인해 주세요."), 400);
  return c.json(apiSuccess({ setting: await saveSetting(parsed.data.key, parsed.data.value) }));
});

catalogRouter.get("/admin/partner/:id/proposal", adminRoute, async (c) => {
  try {
    const { bytes, filename } = await getPartnerProposalForRequest(c.req.param("id"));
    return c.body(bytes as unknown as ArrayBuffer, 200, pdfHeaders(filename, true));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/partner/:id/deal", adminRoute, async (c) => {
  const parsed = PartnerDealSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", parsed.error.issues[0]?.message || "진행 단계 입력값을 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ request: await updatePartnerDeal(c.req.param("id"), parsed.data) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 입점 성공 → 공급사로 등록(이름이 같은 공급사가 있으면 연결)하고 계약 형태대로 정산 방식을 맞춥니다(2026-11-25).
const PartnerSupplierSchema = z.object({
  name: z.string().trim().max(160).nullable().optional(),
  cycle: z.enum(["weekly", "monthly", "daily"]).nullable().optional()
});

catalogRouter.post("/admin/partner/:id/register-supplier", adminRoute, async (c) => {
  const parsed = PartnerSupplierSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "매입처명·지급 주기를 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    const result = await registerPartnerSupplier(c.req.param("id"), parsed.data, user.username || user.email || null);
    return c.json(apiSuccess({ ...result, request: await getPartnerRequestView(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 입점 승인(2026-12-17 관리자 요청 "승인 버튼을 누르면 공급사 메일로 입점 축하 + 아이디·비밀번호를 직접 정하게"):
// 공급사로 등록(이름이 같으면 연결 · 계약대로 정산 방식) → 입점 축하 메일. 이미 계정이 있으면 메일은 건너뜀.
const PartnerApproveSchema = PartnerSupplierSchema.extend({ email: z.string().trim().max(160).nullable().optional() });
catalogRouter.post("/admin/partner/:id/approve", adminRoute, async (c) => {
  const parsed = PartnerApproveSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "매입처명·지급 주기·이메일을 확인해 주세요."), 400);
  try {
    const user = c.var.currentUser;
    const by = user.username || user.email || null;
    const requestId = c.req.param("id");
    const register = await registerPartnerSupplier(requestId, { name: parsed.data.name, cycle: parsed.data.cycle }, by);
    const before = await getPartnerRequestView(requestId);
    let invite: Awaited<ReturnType<typeof sendSupplierInvite>> | null = null;
    if (!before.supplierLink?.hasAccount) {
      invite = await sendSupplierInvite(register.supplierId, { email: parsed.data.email, requestId, fallbackEmail: before.email }, by);
    }
    return c.json(apiSuccess({ ...register, invite: invite?.invite ?? null, link: invite?.link ?? null, mail: invite?.mail ?? null, request: await getPartnerRequestView(requestId) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.post("/admin/partner/:id/proposal-mail", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ request: await resendPartnerProposal(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

catalogRouter.put("/admin/sourcing/:id", adminRoute, async (c) => {
  const parsed = StatusSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(apiFailure("INVALID_INPUT", "처리 상태를 확인해 주세요."), 400);
  try {
    return c.json(apiSuccess({ request: await updateSourcingStatus(c.req.param("id"), parsed.data.status) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});

// 입점 신청·소싱 요청 완전 삭제(관리자 전용, 되돌릴 수 없음): 입점 신청이면 진행 단계 기록도 함께 지웁니다.
catalogRouter.delete("/admin/sourcing/:id", adminRoute, async (c) => {
  try {
    return c.json(apiSuccess({ deleted: await deleteSourcingRequest(c.req.param("id")) }));
  } catch (error) {
    return errorResponse(c, error);
  }
});
