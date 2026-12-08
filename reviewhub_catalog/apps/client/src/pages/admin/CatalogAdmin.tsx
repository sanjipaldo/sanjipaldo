import { FormEvent, Fragment, lazy, Suspense, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Boxes,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronsLeft,
  GripVertical,
  ChevronsRight,
  ChevronRight,
  ClipboardList,
  Download,
  FileSpreadsheet,
  LogOut,
  Menu,
  PackagePlus,
  Pencil,
  Copy,
  Plus,
  Save,
  Search,
  ShieldCheck,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  Upload,
  X,
  LayoutDashboard,
  DatabaseBackup,
  Eye,
  EyeOff,
  ExternalLink,
  ArrowUpRight,
  FileText,
  Mail,
  KeyRound,
  Layers,
  BarChart3,
  HandCoins,
  BadgePercent
} from "lucide-react";
import { toast } from "sonner";
import { PageSizeInput, readStoredPageSize } from "@/components/PageSizeInput";
import { apiFetch } from "@/lib/api";
import { apiFetchPrefetched } from "@/lib/admin-prefetch";
import { startVisibleInterval } from "@/lib/visible-interval";
import { baljuoraPriceCells, isLegacyBaljuoraRecord, type BaljuoraProductPrices } from "@/lib/baljuora-editor-prices";
import type { SupplierAccountView } from "./SupplierPortalAdmin";
import { SettlementBadge, SupplierSettlementFields, parseSettlementDraft, saveSupplierSettlement, settlementDraft, type SettlementDraft, type SupplierSettlementView } from "./SupplierSettlementFields";
import type { ProductExtrasStatus } from "./ProductExtrasSection";
import { COURIER_SUGGESTIONS, DOMESTIC_REGIONS, ORIGIN_KINDS, emptyProductExtras, hasProductExtras, type ProductExtras } from "@repo/shared/product-extras";
import { isSupplierAccount } from "@/components/auth/AdminGuard";
import { AppInstallChip } from "@/components/app-install/AppInstall";
import { AppTabBar, TopbarHomeLogo, type AppTab } from "@/components/navigation/AppTabBar";
import { Icon2D, Icon3D, MenuIcon3D } from "@/components/icon3d/Icon3D";
import { ADMIN_ROLE_ICON, ADMIN_SECTION_ICONS, type SectionIcon } from "@/lib/section-icons";
import { AdminSettingsPage } from "./AdminSettingsPage";
import { SupplierProfileAlert, SupplierProfileChangeLog } from "./supplier-profile-alerts";
import { RATE_TYPE_LABELS, RATE_TYPE_OPTIONS, SHIPPING_UNIT_LABELS, effectiveRate, rangeUnit, rateTierLines } from "@/lib/shipping-rates";
import { authClient, clearAuthToken } from "@/lib/auth";
import { openAdminAfterLogin, takeAdminLoginNotice } from "@/lib/admin-login-handoff";
import { startFreezeWatch } from "@/lib/freeze-watch";
import { SUPPLY_STATUS_LABELS, supplyStatus, type SupplyStatus } from "@/lib/supply-status";
import { GroupTag, ProductGroupField, SINGLE_GROUP_VALUE, suggestGroupFor, useGroupMemberships } from "./product-group-tools";
import { PARTNER_CONTRACT_LABELS, PARTNER_CONTRACT_TYPES, PARTNER_STAGES, PARTNER_STAGE_LABELS, partnerContractSummary, type PartnerContractType, type PartnerStage } from "@repo/shared/partner-deal";
import { DEFAULT_SUPPLIER_GUIDE, SUPPLIER_GUIDE_SETTING_KEY, SUPPLIER_TERM_LABELS, SUPPLIER_VIDEO_GROUPS, hasSupplierDemo, parseSupplierGuide, supplierVideoEmbed, type SupplierGuideSettings, type SupplierGuideTerms, type SupplierGuideVideo } from "@repo/shared/supplier-guide";
import { SELLER_GUIDE_SETTING_KEY, SELLER_VIDEO_GROUPS, hasSellerDemo, parseSellerGuide, type SellerGuideSettings } from "@repo/shared/seller-guide";
import { baljuoraNumbers, sortByBaljuoraOrder } from "@/lib/baljuora-number";
import { catalogCategoryTree, categoryTreeOptions, extraCategoryPaths, linkedRootsByShipping, productInCategory } from "@/lib/category-filter";
import { editorCategoryChips, linksFromEditorChips } from "@repo/shared/category-tree";
import { DEFAULT_MARKUP, costMarkupPrice, isValidMarkupPercent, markupPercentOf } from "@repo/shared/price-markup";
import { ProductCategoryLinksField } from "./product-category-links";
import { baljuoraHomeUrl, listenBaljuoraRunner, whenBookmarkletTested } from "@/lib/baljuora-window";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import "@/components/navigation/topbar-tools.css";
import { NEW_PRODUCT_DEFAULT_DAYS, NEW_PRODUCT_MAX_DAYS, NEW_PRODUCT_SETTING_KEY, createdDayKey, newProductDayKeys, parseNewProductSettings, relativeDayName, seoulDayKey, shortDayLabel } from "@/lib/new-products";
import type { AdminCatalogData, Category, GuideContent, Notice, PriceHistory, Product, ProductGroup, ProductOption, ShippingPolicy, ShippingRateTiers, ShippingRateType, ShippingType, SourcingRequest, Supplier } from "../catalog/types";

type AdminSection = "home" | "products" | "newProducts" | "bundles" | "sort" | "categories" | "shippingPolicies" | "suppliers" | "supplierRequests" | "notices" | "usageGuide" | "encyclopedia" | "history" | "sourcing" | "sync" | "backup" | "sales" | "salesAnalysis" | "buyers" | "taxInvoices" | "settlements" | "settlementMails" | "admins" | "settings";

// 공급사 센터 관련 관리자 화면(변경 요청 검토 · 공급사 계정 창)은 처음 열 때만 불러옵니다.
const SupplierRequestsAdmin = lazy(() => import("./SupplierPortalAdmin").then((module) => ({ default: module.SupplierRequestsAdmin })));
const SupplierAccountModal = lazy(() => import("./SupplierPortalAdmin").then((module) => ({ default: module.SupplierAccountModal })));
// 공급사 영구 삭제 창(2026-12-08) — 중지한 공급사의 '영구 삭제'를 누를 때만 받음
const SupplierPurgeModal = lazy(() => import("./supplier-purge-modal").then((module) => ({ default: module.SupplierPurgeModal })));
// 옵션 묶음 관리(migration 033): 페이지와 "옵션 묶기" 창은 필요할 때만 불러옵니다.
const ProductGroupsAdmin = lazy(() => import("./ProductGroupsAdmin").then((module) => ({ default: module.ProductGroupsAdmin })));
// 발주오라 동기화(2026-11-22): 책갈피로 로그인해 둔 발주오라 관리자 창에서 실행하는 수동 동기화 화면(처음 열 때 불러옴)
const BaljuoraSyncAdmin = lazy(() => import("./BaljuoraSyncAdmin").then((module) => ({ default: module.BaljuoraSyncAdmin })));
const SelectionGroupModal = lazy(() => import("./ProductGroupsAdmin").then((module) => ({ default: module.SelectionGroupModal })));
// 발주오라 판매·매출처·홈택스 신고·공급사 정산(2026-11-23, migration 036): 처음 열 때 불러옵니다.
const SalesDashboardAdmin = lazy(() => import("./SalesDashboardAdmin").then((module) => ({ default: module.SalesDashboardAdmin })));
// 매출 분석(2026-12-07): 일·주·월 매출과 전월·작년 대비 · 방향 잡기(처음 열 때 불러옴)
const SalesAnalysisAdmin = lazy(() => import("./SalesAnalysisAdmin").then((module) => ({ default: module.SalesAnalysisAdmin })));
const BuyersAdmin = lazy(() => import("./BuyersAdmin").then((module) => ({ default: module.BuyersAdmin })));
const TaxInvoiceAdmin = lazy(() => import("./TaxInvoiceAdmin").then((module) => ({ default: module.TaxInvoiceAdmin })));
const SupplierSettlementsAdmin = lazy(() => import("./SupplierSettlementsAdmin").then((module) => ({ default: module.SupplierSettlementsAdmin })));
const SettlementMailHistoryAdmin = lazy(() => import("./SettlementMailHistoryAdmin").then((module) => ({ default: module.SettlementMailHistoryAdmin })));
// 운영 홈(2026-11-24: 판매 요약·매출처·공급사·칸 편집)과 관리자 계정(서브 마스터)은 처음 열 때 불러옵니다.
const loadAdminHomeBoard = () => import("./AdminHomeBoard");
const AdminHomeBoard = lazy(loadAdminHomeBoard);
// 운영 홈 주소로 열면 운영 홈 화면 코드도 로그인 확인과 함께 바로 받기 시작합니다(2026-12-06 속도 개선 — 예전에는 로그인 확인 → 운영 홈 숫자를 다 받은 뒤에야 받기 시작).
if (typeof window !== "undefined" && /^\/admin\/home\/?$/.test(window.location.pathname)) void loadAdminHomeBoard().catch(() => undefined);
const AdminAccountsAdmin = lazy(() => import("./AdminAccountsAdmin").then((module) => ({ default: module.AdminAccountsAdmin })));
// 운영 홈에서 쓰지 않는 무거운 칸(상품 카테고리·백과사전 검색·자동 진열·상품 정보 칸·입점 공급사 등록·가격 엑셀 창, 합쳐 약 300KB)은
// 처음 열 때 불러옵니다 — 관리자 화면을 열 때마다 읽는 앱 파일을 줄이려고(2026-12-06 관리자 속도 개선).
const CategoriesAdmin = lazy(() => import("./CategoriesAdmin").then((module) => ({ default: module.CategoriesAdmin })));
const EncyclopediaSearchAdmin = lazy(() => import("./EncyclopediaSearchAdmin").then((module) => ({ default: module.EncyclopediaSearchAdmin })));
const AutoDisplayOrderCard = lazy(() => import("./AutoDisplayOrderCard").then((module) => ({ default: module.AutoDisplayOrderCard })));
const loadProductExtrasSection = () => import("./ProductExtrasSection").then((module) => ({ default: module.ProductExtrasSection }));
const ProductExtrasSection = lazy(loadProductExtrasSection);
const PartnerSupplierPanel = lazy(() => import("./PartnerSupplierPanel").then((module) => ({ default: module.PartnerSupplierPanel })));
const BulkPriceExcelModal = lazy(() => import("./bulk-price-excel").then((module) => ({ default: module.BulkPriceExcelModal })));
type ProductOptionDraft = Pick<ProductOption, "id" | "name" | "costPrice" | "aPrice" | "generalPrice" | "salePrice" | "salePriceMode" | "isSoldOut" | "sortOrder">;
type BulkWorkbookPreview = {
  totalRows: number;
  matchedRows: number;
  affectedProducts: number;
  changes: Array<{
    row: number;
    productName: string;
    optionName: string | null;
    field: string;
    before: string | number | boolean | null;
    after: string | number | boolean | null;
  }>;
  errors: Array<{ row: number; message: string }>;
  warnings: string[];
  format?: "bulk" | "baljuora" | "danga" | "contract";
  priceFields?: PriceField[];
  newProducts?: number;
  contract?: ContractOptions;
  restoredProducts?: number;
  needsCode?: Array<{ row: number; name: string }>;
};

type PriceField = "cost" | "a" | "general";

// 공급사 단가표 업로드: 관리자가 정하는 마진(%)과 없는 상품 신규 등록 여부(브라우저에 마지막 값을 기억)
type ContractOptions = { aMargin: number; generalMargin: number; createMissing: boolean };
const CONTRACT_OPTIONS_KEY = "doogo-contract-options";
const DEFAULT_CONTRACT_OPTIONS: ContractOptions = { aMargin: 10, generalMargin: 20, createMissing: true };
function readContractOptions(): ContractOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(CONTRACT_OPTIONS_KEY) || "null") as Partial<ContractOptions> | null;
    if (!saved) return DEFAULT_CONTRACT_OPTIONS;
    const margin = (value: unknown, fallback: number) => (typeof value === "number" && value >= 0 && value <= 90 ? value : fallback);
    return {
      aMargin: margin(saved.aMargin, DEFAULT_CONTRACT_OPTIONS.aMargin),
      generalMargin: margin(saved.generalMargin, DEFAULT_CONTRACT_OPTIONS.generalMargin),
      createMissing: typeof saved.createMissing === "boolean" ? saved.createMissing : DEFAULT_CONTRACT_OPTIONS.createMissing
    };
  } catch {
    return DEFAULT_CONTRACT_OPTIONS;
  }
}
// 서버 계산과 같은 식: 판매가 기준 마진 이상이 되는 끝자리 00원 금액(마진이 2%p 넘게 커지는 저가 상품만 50원 단위)
function contractPrice(cost: number, marginPercent: number) {
  const tenths = Math.round(marginPercent * 10);
  const roundUp = (unit: number) => Math.ceil((cost * 1000) / ((1000 - tenths) * unit)) * unit;
  const hundreds = roundUp(100);
  const marginTenths = hundreds > 0 ? ((hundreds - cost) * 1000) / hundreds : 0;
  return marginTenths > tenths + 20 ? roundUp(50) : hundreds;
}

// 신규 등록 상품코드 입력: 엑셀에 상품코드 열이 없을 때 행마다 코드를 넣습니다(멈추면 0.6초 뒤 미리보기 다시 계산).
function NewCodeInputs({ rows, value, disabled, onChange }: { rows: Array<{ row: number; name: string }>; value: Record<string, string>; disabled: boolean; onChange: (next: Record<string, string>) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>(value);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const update = (row: number, raw: string) => {
    const next = { ...draft, [String(row)]: raw.replace(/[^A-Za-z0-9_-]/g, "") };
    setDraft(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(next), 600);
  };
  return (
    <div className="new-code-fields" role="group" aria-label="신규 등록 상품코드 입력">
      <strong>신규 등록 상품코드 입력 <small>데이터센터에 없는 상품은 상품코드가 있어야 등록됩니다(발주오라·단가관리 코드)</small></strong>
      {rows.map((item) => <label key={item.row}><span>{item.row}행 · {item.name}</span><input value={draft[String(item.row)] ?? ""} onChange={(event) => update(item.row, event.target.value)} placeholder="예: ass00061" disabled={disabled} aria-label={`${item.row}행 ${item.name} 상품코드`} /></label>)}
    </div>
  );
}

// 마진 입력: 입력하는 동안은 화면 값만 바꾸고, 멈추면(0.5초) 미리보기를 다시 계산합니다.
function ContractMarginControls({ value, disabled, onChange }: { value: ContractOptions; disabled: boolean; onChange: (next: ContractOptions) => void }) {
  const [draft, setDraft] = useState({ aMargin: String(value.aMargin), generalMargin: String(value.generalMargin) });
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const parse = (raw: string) => {
    const number = Number(raw);
    return raw.trim() !== "" && Number.isFinite(number) && number >= 0 && number <= 90 ? Math.round(number * 10) / 10 : null;
  };
  const aMargin = parse(draft.aMargin);
  const generalMargin = parse(draft.generalMargin);
  const update = (key: "aMargin" | "generalMargin", raw: string) => {
    const next = { ...draft, [key]: raw };
    setDraft(next);
    window.clearTimeout(timer.current);
    const nextA = parse(next.aMargin);
    const nextGeneral = parse(next.generalMargin);
    if (nextA === null || nextGeneral === null) return;
    timer.current = window.setTimeout(() => onChange({ ...value, aMargin: nextA, generalMargin: nextGeneral }), 500);
  };
  const example = 5250;
  const marginText = (price: number) => `${(((price - example) / price) * 100).toFixed(1)}%`;
  return (
    <div className="contract-margin-fields" role="group" aria-label="마진 설정">
      <strong>마진 설정</strong>
      <label>수강생 단가<span className="contract-margin-input"><input type="number" inputMode="decimal" min={0} max={90} step={0.1} value={draft.aMargin} disabled={disabled} onChange={(event) => update("aMargin", event.target.value)} aria-label="수강생 단가 마진(%)" />%</span></label>
      <label>일반공급가<span className="contract-margin-input"><input type="number" inputMode="decimal" min={0} max={90} step={0.1} value={draft.generalMargin} disabled={disabled} onChange={(event) => update("generalMargin", event.target.value)} aria-label="일반공급가 마진(%)" />%</span></label>
      <label className="contract-create-missing"><input type="checkbox" checked={value.createMissing} disabled={disabled} onChange={(event) => onChange({ ...value, createMissing: event.target.checked })} /> 데이터센터에 없는 상품은 신규 등록</label>
      <small>{aMargin === null || generalMargin === null ? "마진은 0~90% 사이로 입력해 주세요." : `예) 원가 ${example.toLocaleString("ko-KR")}원 → 수강생 단가 ${contractPrice(example, aMargin).toLocaleString("ko-KR")}원(마진 ${marginText(contractPrice(example, aMargin))}) · 일반공급가 ${contractPrice(example, generalMargin).toLocaleString("ko-KR")}원(마진 ${marginText(contractPrice(example, generalMargin))}). 입력한 마진 이상으로, 끝자리 00원(저가 상품은 50원)에 맞춰 올립니다.`}</small>
    </div>
  );
}

const emptyData: AdminCatalogData = { categories: [], products: [], notices: [], priceHistory: [], recentSoldOutIssues: [], sourcingRequests: [], settings: {} };
// Keep the last successful admin payload in memory while navigating between
// console sections. The server still revalidates in the background, but a
// revisited list can render immediately instead of showing the full-page
// loader again.
const adminDataCache = new Map<AdminSection, AdminCatalogData>();
const fallbackGuide: GuideContent = {
  highlights: [
    "두고푸드 상품은 상품별 마감시간을 기준으로 순차 출고됩니다.",
    "발주 전 최신 단가와 출고 가능 여부를 반드시 확인해 주세요."
  ],
  orderInfo: [
    { label: "발주 마감", value: "상품별 마감시간 이전 주문은 당일 접수됩니다." },
    { label: "송장 안내", value: "출고 당일 오후부터 송장번호가 순차 등록됩니다." },
    { label: "발주 원칙", value: "상품명·옵션·수취인 정보를 정확히 확인해 주세요." }
  ],
  orderMethod: [
    "상품 단가표에서 상품과 옵션별 가격을 확인합니다.",
    "수취인 정보와 요청 옵션을 정확히 작성합니다.",
    "출고 및 송장 등록 여부를 확인합니다."
  ],
  csSummary: "고객 수령 후 24시간 이내 접수된 건을 기준으로 확인합니다.",
  csHow: "송장사진·상품 전체사진·문제 부위 사진과 상세 내용을 함께 준비해 주세요.",
  csRules: [
    "필수 사진이나 상세 내용이 부족하면 처리가 제한될 수 있습니다.",
    "단순 변심이나 맛에 대한 주관적 사유는 교환·환불 대상이 아닙니다.",
    "주소·연락처 오기재와 수취 거부로 인한 반송은 보상되지 않습니다."
  ],
  etc: [
    { label: "세금계산서", value: "발행 일정과 방식은 관리자 공지를 확인해 주세요." },
    { label: "상품 이미지", value: "두고푸드 상품 판매 목적에 한해 사용할 수 있습니다." },
    { label: "최소 주문수량", value: "기본 1개이며 상품별 조건이 우선 적용됩니다." }
  ],
  faq: [
    { q: "주말에도 발주할 수 있나요?", a: "주말 주문은 다음 영업일 마감 전 주문과 함께 순차 처리됩니다." },
    { q: "송하인 주소와 번호를 비워도 되나요?", a: "정확한 배송 안내를 위해 발주 시 송하인 정보를 함께 입력해 주세요." },
    { q: "판매가는 자유롭게 정할 수 있나요?", a: "공급가는 두고푸드가 안내하며 최종 판매가는 판매자가 결정합니다." }
  ]
};

function parseGuide(value?: string): GuideContent {
  if (!value) return fallbackGuide;
  try {
    const parsed = JSON.parse(value) as Partial<GuideContent>;
    return {
      highlights: parsed.highlights ?? fallbackGuide.highlights,
      orderInfo: parsed.orderInfo ?? fallbackGuide.orderInfo,
      orderMethod: parsed.orderMethod ?? fallbackGuide.orderMethod,
      csSummary: parsed.csSummary ?? fallbackGuide.csSummary,
      csHow: parsed.csHow ?? fallbackGuide.csHow,
      csRules: parsed.csRules ?? fallbackGuide.csRules,
      etc: parsed.etc ?? fallbackGuide.etc,
      faq: parsed.faq ?? fallbackGuide.faq
    };
  } catch {
    return fallbackGuide;
  }
}

// 상품 편집 화면의 이미지 미리보기: 불러오지 못하면(잘못된 주소 등) 바로 알려 줍니다.
function ProductImagePreview({ url, onClear }: { url: string; onClear: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return (
    <span className={`product-image-preview ${failed ? "failed" : ""}`}>
      {failed ? <span className="product-image-broken">이미지를 불러올 수 없습니다.<br />주소를 확인하거나 다시 업로드해 주세요.</span> : <img src={url} alt="상품 이미지 미리보기" onError={() => setFailed(true)} />}
      <span className="product-image-preview-meta"><b>{failed ? "미리보기 실패" : "미리보기"}</b><button type="button" onClick={onClear}>이미지 지우기</button></span>
    </span>
  );
}

type BulkField = "pricing" | "isVisible" | "isSoldOut" | "categoryId" | "shippingPolicyId" | "courier" | "supplierName" | "season" | "imageUrl" | "notes" | "packaging";
type BulkPricingProduct = Pick<Product, "id" | "name" | "costPrice" | "aPrice" | "generalPrice">;

// 선택한 상품 일괄 변경(발주오라 "상품 일괄 변경"과 같은 방식: 체크한 항목만 바뀝니다).
function BulkEditModal({ ids, products = [], categories, shippingPolicies, suppliers, preset, onClose, onDone }: { ids: string[]; products?: BulkPricingProduct[]; categories: Category[]; shippingPolicies: ShippingPolicy[]; suppliers: Supplier[]; preset?: "seasonInfo" | "pricing"; onClose: () => void; onDone: () => void }) {
  const [enabled, setEnabled] = useState<Record<BulkField, boolean>>({ pricing: preset === "pricing", isVisible: false, isSoldOut: false, categoryId: false, shippingPolicyId: false, courier: false, supplierName: false, season: preset === "seasonInfo", imageUrl: false, notes: preset === "seasonInfo", packaging: false });
  // 원가 기준 가격(2026-11-30 관리자 요청 "상품 일괄 변경도 원가 기준 10%(수강생 단가) · 20%(일반공급가)를 버튼으로 빠르게"): 10원 단위 올림
  const [markupA, setMarkupA] = useState(String(DEFAULT_MARKUP.aPrice));
  const [markupGeneral, setMarkupGeneral] = useState(String(DEFAULT_MARKUP.generalPrice));
  const [applyA, setApplyA] = useState(true);
  const [applyGeneral, setApplyGeneral] = useState(true);
  const [isVisible, setIsVisible] = useState(true);
  // 판매 상태: 판매중 / 품절 / 시즌종료(관리자 지정)
  const [saleStatus, setSaleStatus] = useState<SupplyStatus>("on_sale");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [shippingPolicyId, setShippingPolicyId] = useState("");
  const [courier, setCourier] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [alwaysOnSale, setAlwaysOnSale] = useState(false);
  const [startMonth, setStartMonth] = useState(1);
  const [endMonth, setEndMonth] = useState(12);
  const [imageUrl, setImageUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [packaging, setPackaging] = useState("");
  const [pickingEnd, setPickingEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const imageRef = useRef<HTMLInputElement>(null);
  const toggle = (field: BulkField) => setEnabled((current) => ({ ...current, [field]: !current[field] }));
  const selectedCount = Object.values(enabled).filter(Boolean).length;
  const aPercent = applyA ? Number(markupA) : null;
  const generalPercent = applyGeneral ? Number(markupGeneral) : null;
  const pricingValid = (aPercent !== null || generalPercent !== null) && (aPercent === null || isValidMarkupPercent(aPercent)) && (generalPercent === null || isValidMarkupPercent(generalPercent));
  const pricingWithCost = products.filter((product) => (product.costPrice ?? 0) > 0);
  const pricingNoCost = products.length - pricingWithCost.length;

  const upload = async (file: File) => {
    if (!["image/jpeg", "image/png"].includes(file.type) || file.size >= 5 * 1024 * 1024) {
      toast.error("상품 이미지는 5MB 미만 JPEG 또는 PNG만 올릴 수 있습니다.");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const payload = await readData<{ file: { downloadUrl: string } }>(await apiFetch("/catalog/admin/products/image-upload", { method: "POST", body: form }));
      setImageUrl(payload.file.downloadUrl);
      setEnabled((current) => ({ ...current, imageUrl: true }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "이미지 업로드에 실패했습니다.");
    } finally {
      setUploading(false);
      if (imageRef.current) imageRef.current.value = "";
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selectedCount === 0 || busy) return;
    const changes: Record<string, unknown> = {};
    if (enabled.pricing) {
      if (!pricingValid) {
        toast.error("원가 기준 가격: 수강생 단가나 일반공급가 중 하나 이상 고르고, %는 0보다 크고 300 이하로 넣어 주세요.");
        return;
      }
      changes.pricing = { aPercent, generalPercent };
    }
    if (enabled.isVisible) changes.isVisible = isVisible;
    if (enabled.isSoldOut) {
      changes.isSoldOut = saleStatus === "sold_out";
      changes.isSeasonEnded = saleStatus === "season_ended";
    }
    if (enabled.categoryId) changes.categoryId = categoryId;
    if (enabled.shippingPolicyId) changes.shippingPolicyId = shippingPolicyId || null;
    if (enabled.courier) changes.courier = courier.trim() || null;
    if (enabled.supplierName) changes.supplierName = supplierName || null;
    if (enabled.season) changes.season = { isAlwaysOnSale: alwaysOnSale, saleStartMonth: alwaysOnSale ? null : startMonth, saleEndMonth: alwaysOnSale ? null : endMonth };
    if (enabled.imageUrl) changes.imageUrl = imageUrl.trim() || null;
    if (enabled.notes) changes.notes = notes.trim() || null;
    if (enabled.packaging) changes.packaging = packaging.trim() || null;
    const pricingText = enabled.pricing ? `\n원가 기준 가격: ${[aPercent ? `수강생 단가 = 원가 +${aPercent}%` : null, generalPercent ? `일반공급가 = 원가 +${generalPercent}%` : null].filter(Boolean).join(" · ")}(10원 단위 올림)${pricingNoCost > 0 ? `\n원가가 없는 상품 ${pricingNoCost.toLocaleString("ko-KR")}개는 가격을 바꾸지 않아요.` : ""}` : "";
    if (!window.confirm(`선택한 ${ids.length.toLocaleString("ko-KR")}개 상품의 ${selectedCount}개 항목을 변경할까요?${pricingText}`)) return;
    setBusy(true);
    try {
      // 서버 시간 제한을 넘지 않도록 100개씩 나눠 저장합니다.
      let skipped = 0;
      let updated = 0;
      for (let index = 0; index < ids.length; index += 100) {
        const result = await readData<{ updated: number; pricing?: { changed: number; skipped: number } }>(await apiFetch("/catalog/admin/products/bulk-update", { method: "POST", silent: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ids.slice(index, index + 100), changes }) }));
        updated += result?.updated ?? 0;
        skipped += result?.pricing?.skipped ?? 0;
      }
      if (enabled.pricing && skipped > 0) toast.success(`${updated.toLocaleString("ko-KR")}개 상품을 일괄 변경했습니다. 원가가 없는 ${skipped.toLocaleString("ko-KR")}개는 가격을 바꾸지 않았어요.`);
      else toast.success(`${ids.length.toLocaleString("ko-KR")}개 상품을 일괄 변경했습니다.`);
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "일괄 변경에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const row = (field: BulkField, label: string, control: React.ReactNode) => (
    <div className={`bulk-edit-row ${enabled[field] ? "on" : ""}`}>
      <label className="bulk-edit-check"><input type="checkbox" checked={enabled[field]} onChange={() => toggle(field)} /> {label}</label>
      <fieldset disabled={!enabled[field]}>{control}</fieldset>
    </div>
  );
  const months = Array.from({ length: 12 }, (_, index) => index + 1);
  // 달력 버튼: 처음 누른 달 = 시작, 다음에 누른 달 = 끝(10월 → 2월처럼 해를 넘겨도 됨)
  const pickMonth = (month: number) => {
    if (!pickingEnd) {
      setStartMonth(month);
      setEndMonth(month);
      setPickingEnd(true);
    } else {
      setEndMonth(month);
      setPickingEnd(false);
    }
  };
  const inRange = (month: number) => startMonth <= endMonth ? month >= startMonth && month <= endMonth : month >= startMonth || month <= endMonth;
  const rangeLength = startMonth <= endMonth ? endMonth - startMonth + 1 : 12 - startMonth + 1 + endMonth;
  const seasonControl = (
    <div className="bulk-season-picker">
      <label className="bulk-edit-inline"><input type="checkbox" checked={alwaysOnSale} onChange={(event) => setAlwaysOnSale(event.target.checked)} /> 연중 판매(제철 없음)</label>
      <div className={`bulk-month-grid ${alwaysOnSale ? "disabled" : ""}`} role="group" aria-label="제철 월 선택">
        {months.map((month) => <button type="button" key={month} disabled={alwaysOnSale} className={`${inRange(month) ? "in" : ""} ${month === startMonth ? "start" : ""} ${month === endMonth ? "end" : ""}`} onClick={() => pickMonth(month)} aria-pressed={inRange(month)}>{month}월</button>)}
      </div>
      <p className="bulk-season-summary">{alwaysOnSale ? "연중 판매로 표시됩니다." : <><b>{startMonth}월 ~ {endMonth}월</b> ({rangeLength}개월) · {pickingEnd ? "끝나는 달을 눌러 주세요." : "시작 달부터 다시 누르면 새로 고릅니다."}</>}</p>
    </div>
  );

  const pricingControl = (
    <div className="bulk-pricing">
      <div className="bulk-pricing-lines">
        <div className="bulk-pricing-line">
          <label className="bulk-edit-inline"><input type="checkbox" checked={applyA} onChange={(event) => setApplyA(event.target.checked)} /> 수강생 단가</label>
          <span>= 원가 +</span>
          <input type="number" min="0.1" max="300" step="0.1" inputMode="decimal" value={markupA} disabled={!applyA} onChange={(event) => setMarkupA(event.target.value)} aria-label="수강생 단가: 원가에 더할 %" />
          <span>%</span>
        </div>
        <div className="bulk-pricing-line">
          <label className="bulk-edit-inline"><input type="checkbox" checked={applyGeneral} onChange={(event) => setApplyGeneral(event.target.checked)} /> 일반공급가</label>
          <span>= 원가 +</span>
          <input type="number" min="0.1" max="300" step="0.1" inputMode="decimal" value={markupGeneral} disabled={!applyGeneral} onChange={(event) => setMarkupGeneral(event.target.value)} aria-label="일반공급가: 원가에 더할 %" />
          <span>%</span>
        </div>
        <button type="button" className="bulk-pricing-reset" onClick={() => { setMarkupA(String(DEFAULT_MARKUP.aPrice)); setMarkupGeneral(String(DEFAULT_MARKUP.generalPrice)); setApplyA(true); setApplyGeneral(true); }}>기본값 · 수강생 +{DEFAULT_MARKUP.aPrice}% · 일반 +{DEFAULT_MARKUP.generalPrice}%</button>
      </div>
      <p className="bulk-pricing-note">원가 기준 · 10원 단위 올림 · 바뀐 가격은 가격변동 이력에 남아요{pricingNoCost > 0 ? <b> · 원가가 없는(0원) 상품 {pricingNoCost.toLocaleString("ko-KR")}개는 가격을 바꾸지 않아요</b> : null}</p>
      {pricingValid && pricingWithCost.length > 0 && (
        <ul className="bulk-pricing-preview" aria-label="바뀔 가격 예시">
          {pricingWithCost.slice(0, 3).map((product) => {
            const nextA = aPercent ? costMarkupPrice(product.costPrice, aPercent) : null;
            const nextGeneral = generalPercent ? costMarkupPrice(product.costPrice, generalPercent) : null;
            return (
              <li key={product.id}>
                <strong>{product.name}</strong>
                <span>원가 {formatPrice(product.costPrice ?? 0)}{nextA !== null ? <> · 수강생 {formatPrice(product.aPrice)} → <b>{formatPrice(nextA)}</b></> : null}{nextGeneral !== null ? <> · 일반 {formatPrice(product.generalPrice)} → <b>{formatPrice(nextGeneral)}</b></> : null}</span>
              </li>
            );
          })}
          {pricingWithCost.length > 3 && <li className="is-more">외 {(pricingWithCost.length - 3).toLocaleString("ko-KR")}개</li>}
        </ul>
      )}
    </div>
  );

  return (
    <div className="editor-overlay" role="presentation">
      <form className="editor-panel bulk-edit-panel" onSubmit={submit}>
        <div className="editor-header"><div><span>BULK EDIT</span><h2>상품 일괄 변경</h2><p className="bulk-edit-sub">선택한 상품 {ids.length.toLocaleString("ko-KR")}개 · 체크한 항목만 바뀝니다.</p></div><button type="button" onClick={onClose} aria-label="닫기"><X size={20} /></button></div>
        <div className="bulk-edit-body">
          {row("pricing", "원가 기준 가격", pricingControl)}
          {row("season", "제철 월(판매기간)", seasonControl)}
          {row("notes", "상품 안내", <textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="관리용 메모 (공개 단가표에는 보이지 않아요 · 비우면 삭제)" />)}
          {row("packaging", "포장 안내", <input value={packaging} onChange={(event) => setPackaging(event.target.value)} placeholder="예: 전용박스, 선물박스 + 외피박스 (비우면 삭제)" />)}
          {row("imageUrl", "상품 이미지", <div className="bulk-edit-image"><input value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="https://... 또는 업로드 (비우면 이미지 삭제)" /><button type="button" onClick={() => imageRef.current?.click()} disabled={uploading}><Upload size={14} /> {uploading ? "업로드 중…" : "JPEG/PNG 업로드"}</button><input ref={imageRef} type="file" accept="image/jpeg,image/png" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }} />{imageUrl && <img src={imageUrl} alt="일괄 변경 이미지 미리보기" />}</div>)}
          {row("isVisible", "노출설정", <div className="bulk-edit-choices"><label><input type="radio" checked={isVisible} onChange={() => setIsVisible(true)} /> 노출</label><label><input type="radio" checked={!isVisible} onChange={() => setIsVisible(false)} /> 미노출</label></div>)}
          {row("isSoldOut", "판매 상태", <div className="bulk-edit-choices">{(["on_sale", "sold_out", "season_ended"] as const).map((value) => <label key={value}><input type="radio" checked={saleStatus === value} onChange={() => setSaleStatus(value)} /> {value === "season_ended" ? "시즌종료" : SUPPLY_STATUS_LABELS[value]}</label>)}</div>)}
          {row("categoryId", "카테고리", <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>{categories.map((category) => <option key={category.id} value={category.id}>{category.shippingType === "overseas" ? "[해외] " : ""}{category.name}</option>)}</select>)}
          {row("shippingPolicyId", "배송정책", <select value={shippingPolicyId} onChange={(event) => setShippingPolicyId(event.target.value)}><option value="">정책 연결 해제(직접 입력)</option>{shippingPolicies.map((policy) => <option key={policy.id} value={policy.id}>{policy.shippingType === "overseas" ? "[해외] " : ""}{policy.name}</option>)}</select>)}
          {row("courier", "택배사", <input value={courier} onChange={(event) => setCourier(event.target.value)} placeholder="비우면 택배사 삭제" />)}
          {row("supplierName", "공급사(매입처)", <select value={supplierName} onChange={(event) => setSupplierName(event.target.value)}><option value="">미지정</option>{suppliers.filter((supplier) => supplier.isActive).map((supplier) => <option key={supplier.id} value={supplier.name}>{supplier.name}</option>)}</select>)}
        </div>
        <div className="editor-footer"><button type="button" onClick={onClose}>취소</button><button className="primary-action" type="submit" disabled={busy || selectedCount === 0}><Save size={16} /> {busy ? "변경 중…" : selectedCount === 0 ? "변경할 항목을 체크하세요" : `${selectedCount}개 항목 변경하기`}</button></div>
      </form>
    </div>
  );
}

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  // 서버가 알려 준 실패 이유(예: 어떤 입력값이 잘못됐는지)를 그대로 보여 줍니다.
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "데이터 처리에 실패했습니다.");
  return payload.data;
}

function formatPrice(value: number) {
  return `${value.toLocaleString("ko-KR")}원`;
}

function formatDateTime(value: string) {
  const normalized = value.length === 10
    ? `${value}T00:00:00+09:00`
    : value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}.${part("month")}.${part("day")} (${part("weekday")}) ${part("hour")}:${part("minute")}`;
}

function priceFieldLabel(field: "costPrice" | "aPrice" | "generalPrice" | "salePrice") {
  return field === "costPrice" ? "원가" : field === "aPrice" ? "수강생 단가" : field === "generalPrice" ? "일반공급가" : "지정 판매가";
}

function marginRate(aPrice: number | undefined, costPrice: number | undefined) {
  if (!aPrice || aPrice <= 0 || !costPrice || costPrice < 0) return null;
  return Math.max(0, ((aPrice - costPrice) / aPrice) * 100);
}

// 1개 판매 시 마진 금액(수강생 단가 − 원가). 원가·수강생 단가가 없으면 계산하지 않습니다.
function marginAmount(aPrice: number | undefined, costPrice: number | undefined) {
  if (!aPrice || aPrice <= 0 || !costPrice || costPrice < 0) return null;
  return aPrice - costPrice;
}

function formatSignedPrice(value: number) {
  return `${value < 0 ? "-" : ""}${Math.abs(value).toLocaleString("ko-KR")}원`;
}

function effectiveAPrice(aPrice: number | null | undefined, generalPrice: number) {
  return typeof aPrice === "number" && aPrice > 0 ? aPrice : generalPrice;
}

function lowestProductAPrice(product: Product) {
  if (product.options.length === 0) return effectiveAPrice(product.aPrice, product.generalPrice);
  return Math.min(...product.options.map((option) => effectiveAPrice(option.aPrice, option.generalPrice)));
}

function lowestProductGeneralPrice(product: Product) {
  if (product.options.length === 0) return product.generalPrice;
  return Math.min(...product.options.map((option) => option.generalPrice));
}

function buildPageNumbers(total: number, current: number) {
  const visible = new Set<number>([1, total]);
  for (let value = Math.max(1, current - 2); value <= Math.min(total, current + 2); value += 1) visible.add(value);
  const sorted = Array.from(visible).sort((first, second) => first - second);
  const result: Array<number | "ellipsis"> = [];
  sorted.forEach((value, index) => {
    if (index > 0 && sorted[index - 1] !== value - 1) result.push("ellipsis");
    result.push(value);
  });
  return result;
}


function DoogoLogo({ light = false }: { light?: boolean }) {
  const logo = useBrandLogoSrc();
  return <img data-image-slot={light ? "brand.doogo-food.logo-white" : "brand.doogo-food.logo-color"} className={`doogo-logo ${light ? "light" : ""}`} src={light ? "/assets/brand/doogo-food-logo-white.png" : logo} alt="두고푸드" width="156" height="52" />;
}

export function AdminLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  // 로그인 전에 열려던 관리자 화면(예: 입점 신청 알림 메일의 "관리자에서 보기")으로 돌아갑니다. 관리자 주소만 허용.
  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const returnTo = from?.pathname && /^\/admin\/[A-Za-z]/.test(from.pathname) ? `${from.pathname}${from.search ?? ""}` : "/admin/home";
  const { data: session, isPending, refetch: refetchSession } = authClient.useSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);

  if (isPending) return <div className="admin-loading"><div className="spinner" /><span>보안 세션 확인 중…</span></div>;
  if (session?.user && !redirecting) return <Navigate to={returnTo} replace />;
  if (redirecting) return <div className="admin-loading"><div className="spinner" /><span>대시보드로 이동 중…</span></div>;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const result = await authClient.signIn.username({ username, password });
      if (result.error) throw new Error(result.error.message || "아이디 또는 비밀번호를 확인해 주세요.");

      // Mark the handoff before refetching. The session atom updates during
      // this await, so the reverse guard must not start a second navigation
      // while this submit handler is completing the protected-route handoff.
      setRedirecting(true);

      // On slower mobile browsers the bearer token can be persisted before
      // Better Auth's session store publishes its new value. Refresh the
      // session before routing so AdminGuard does not briefly see a guest and
      // bounce the successful login back to /admin.
      await refetchSession();
      const refreshed = await authClient.getSession();
      if (!refreshed.data?.user) {
        throw new Error("로그인 세션을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }

      // 공급사 계정이 이 화면에서 로그인하면 공급사 센터로 보냅니다(관리자 권한은 역할로만 판단, 그대로).
      const role = await apiFetch("/me/profile", { silent: true })
        .then(async (response) => (response.ok ? ((await response.json()) as { data?: { profile?: { role?: string } } }).data?.profile?.role : undefined))
        .catch(() => undefined);
      if (role && role !== "admin") {
        if (await isSupplierAccount()) {
          toast.success("공급사 계정이라 공급사 센터로 이동합니다.");
          navigate("/supplier/home", { replace: true });
          return;
        }
        await authClient.signOut().catch(() => undefined);
        clearAuthToken();
        await refetchSession();
        throw new Error("관리자 권한이 없는 계정입니다.");
      }

      // 운영 홈 주소를 새로 엽니다(2026-12-06 "로그인했다고 나온 뒤 1분 동안 아무 버튼도 안 눌림" — lib/admin-login-handoff.ts).
      // 알림은 새로 연 화면에서 보여 주고, 저장이 막힌 브라우저만 예전처럼 화면 안에서 넘어갑니다.
      const loginMessage = "마스터 관리자로 로그인했습니다.";
      if (openAdminAfterLogin(returnTo, loginMessage) === "reload") return;
      toast.success(loginMessage);
      navigate(returnTo, { replace: true });
    } catch (error) {
      setRedirecting(false);
      toast.error(error instanceof Error ? error.message : "로그인에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    // 관리자 로그인만 왼쪽에 실사 농가 사진을 둡니다(2026-11-24, wise-theme.css "관리자(마스터) 로그인"). 사진 위라 흰 로고를 씁니다.
    <main className="admin-login-page master-login-page">
      <section className="login-brand-panel">
        <Link to="/" className="public-brand"><DoogoLogo light /></Link>
        <div><span className="login-kicker">MASTER CONSOLE</span><h1>상품과 가격 변동을<br /><mark className="hero-highlight">한 곳에서</mark> 관리하세요.</h1><p>상품 등록부터 카테고리, 공지, 소싱 요청과 가격 이력까지 연결된 운영 공간입니다.</p></div>
        <div className="login-brand-footer">
          <small>© 2026 DOOGO FOOD</small>
          <div className="login-landing-actions">
            <button type="button" onClick={() => { if (window.history.length > 1) navigate(-1); else navigate("/"); }}>← 뒤로가기</button>
            <Link to="/" aria-label="공개 상품 DB로 돌아가기"><span className="login-link-long">공개 상품 DB로 돌아가기</span><span className="login-link-short">공개 DB</span></Link>
          </div>
        </div>
      </section>
      <section className="login-form-panel">
        <form onSubmit={submit} className="login-card">
          <span className="login-icon"><ShieldCheck size={24} /></span>
          <h2>마스터 관리자</h2>
          <p>관리자 계정으로 로그인해 주세요.</p>
          <label htmlFor="admin-username">아이디<input id="admin-username" name="username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required /></label>
          <label htmlFor="admin-password">비밀번호<input id="admin-password" name="password" value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" required /></label>
          <button type="submit" disabled={submitting}>{submitting ? "확인 중…" : "로그인"}</button>
        </form>
      </section>
    </main>
  );
}

// 마스터 관리자 메뉴(2026-11-22 정리): 발주오라 API를 전제로 만든 "상품 변경전·상품 변경완료·발주오라 연동(API 키)"과
// 주문 자료가 들어오지 않던 "통계"를 빼고, 실제로 동작하는 "발주오라 동기화" 하나로 합쳤습니다.
type AdminNavGroup = "product" | "baljuora" | "supplier" | "operations";
const adminNavGroupLabels: Record<AdminNavGroup, string> = { product: "상품 관리", baljuora: "발주오라 도매몰", supplier: "공급사·입점", operations: "공지·운영" };
// 메뉴 줄 아이콘(lib/section-icons.ts): 2026-12-06 다섯 번째 요청으로 다시 3D 그림(MenuIcon3D) — 왼쪽 메뉴·휴대폰 메뉴 서랍만, 화면 안 아이콘은 2D
const ADMIN_ICONS: Record<AdminSection, SectionIcon> = ADMIN_SECTION_ICONS;
const adminNav: Array<{ section: AdminSection; label: string; group?: AdminNavGroup }> = [
  { section: "home", label: "홈" },
  { section: "products", label: "상품 리스트", group: "product" },
  { section: "bundles", label: "옵션 묶음 관리", group: "product" },
  { section: "newProducts", label: "신규상품 관리", group: "product" },
  { section: "sort", label: "상품 진열순서 설정", group: "product" },
  { section: "categories", label: "상품 카테고리", group: "product" },
  { section: "shippingPolicies", label: "배송 정책", group: "product" },
  { section: "history", label: "가격변동 이력", group: "product" },
  { section: "sync", label: "발주오라 동기화", group: "baljuora" },
  { section: "sales", label: "판매 현황", group: "baljuora" },
  { section: "salesAnalysis", label: "매출 분석", group: "baljuora" },
  { section: "buyers", label: "매출처(셀러)", group: "baljuora" },
  { section: "suppliers", label: "공급사 관리", group: "supplier" },
  { section: "settlements", label: "공급사 정산", group: "supplier" },
  // 정산서 발송내역(2026-12-01): 정산일 자동 메일로 보낸 정산서·판매 수수료 청구서 기록(날짜·검색, 누르면 보낸 메일 그대로)
  { section: "settlementMails", label: "정산서 발송내역", group: "supplier" },
  // 세금계산서(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 — 위에 매출처·매입처, 버튼 한 번으로 발행, 기록·몇 월~몇 월 검색"):
  // 예전 발주오라 도매몰 묶음의 '세금계산서 신고'(매출처 홈택스 엑셀)를 이 메뉴 매출처 탭으로 옮김(주소 /admin/taxInvoices 그대로)
  { section: "taxInvoices", label: "세금계산서", group: "supplier" },
  { section: "supplierRequests", label: "변경 요청", group: "supplier" },
  { section: "sourcing", label: "입점·소싱 요청", group: "supplier" },
  { section: "notices", label: "공지·필독", group: "operations" },
  { section: "usageGuide", label: "사용방법 관리", group: "operations" },
  { section: "encyclopedia", label: "백과사전 검색량", group: "operations" },
  { section: "backup", label: "DB 백업", group: "operations" },
  { section: "admins", label: "관리자 계정", group: "operations" },
  // 마이페이지 · 설정(2026-11-26): 앱으로 설치(홈 화면에 추가) — 묶음 밖이라 묶음을 접어도 보입니다.
  { section: "settings", label: "설정" }
];

// 왼쪽 메뉴 묶음을 접어 둔 상태는 이 기기에 기억합니다(노트북처럼 화면이 낮으면 잘 안 쓰는 묶음을 접어 한 화면에 맞춤).
const ADMIN_NAV_GROUPS_KEY = "doogo:admin:nav-groups";
function readAdminNavGroups(): Record<AdminNavGroup, boolean> {
  const open = { product: true, baljuora: true, supplier: true, operations: true };
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(ADMIN_NAV_GROUPS_KEY) ?? "null");
    if (!saved || typeof saved !== "object") return open;
    const record = saved as Partial<Record<AdminNavGroup, unknown>>;
    return { product: record.product !== false, baljuora: record.baljuora !== false, supplier: record.supplier !== false, operations: record.operations !== false };
  } catch {
    return open;
  }
}

const blankProduct = {
  id: "",
  productCode: "",
  name: "",
  imageUrl: "",
  origin: "국내산",
  supplierName: "",
  costPrice: 0,
  aPrice: 0,
  generalPrice: 0,
  salePrice: null as number | null,
  salePriceMode: "autonomous" as "autonomous" | "fixed",
  saleStartMonth: null as number | null,
  saleEndMonth: null as number | null,
  isAlwaysOnSale: false,
  shippingFee: "무료",
  releaseInfo: "",
  notes: "",
  optionsInfo: "",
  packaging: "",
  courier: "",
  shippingPolicyId: null as string | null,
  shippingType: "domestic" as ShippingType,
  categoryId: "",
  isVisible: true,
  isSoldOut: false,
  isSeasonEnded: false,
  options: [] as ProductOptionDraft[]
};

type ProductDraft = typeof blankProduct;

// 상품 창 저장 때 보내는 상품 정보 칸(관리자가 고치는 칸만. 인증·상품 분류는 발주오라에서 가져온 값이라 보내지 않음)
function editableExtras(value: ProductExtras) {
  const editable: Partial<ProductExtras> = { ...value };
  delete editable.certificationKinds;
  delete editable.taxonomyItemId;
  delete editable.taxonomyName;
  return editable;
}
// 복사본: 상품마다 하나뿐인 칸(관리코드·바코드)은 비웁니다.
function copiedExtras(value: ProductExtras): ProductExtras {
  return { ...value, managementCode: null, barcode: null };
}
const ORIGIN_SUGGESTIONS = [...ORIGIN_KINDS, ...DOMESTIC_REGIONS.map((region) => `국내산 ${region}`)];

const seasonalCategoryNames = new Set(["농산", "수산", "축산", "선물세트", "식품"]);

function plainCategoryName(name: string) {
  return name.replace(/^[^\p{L}\p{N}[]+\s*/u, "").trim();
}

function isHealthCategory(category?: Category) {
  return Boolean(category && plainCategoryName(category.name).includes("건강식품"));
}

function isSeasonalCategory(category?: Category) {
  return Boolean(category && seasonalCategoryNames.has(plainCategoryName(category.name)));
}

// 제철 적용 여부: 제철 카테고리이거나, 카테고리와 상관없이 상품에 제철 월이 지정된 경우
// 이번 달(한국 시간) — 판매기간으로 시즌 종료를 판단할 때 씁니다.
function seoulCurrentMonth() {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "numeric" }).format(new Date()));
}

function seasonApplies(product: Pick<Product, "isAlwaysOnSale" | "saleStartMonth" | "saleEndMonth">, category?: Category) {
  return isSeasonalCategory(category) || Boolean(!product.isAlwaysOnSale && product.saleStartMonth && product.saleEndMonth);
}

export function CatalogAdmin({ section }: { section: AdminSection }) {
  const navigate = useNavigate();
  // 로그인한 관리자 이름(메인 마스터 "마스터 관리자", 서브 마스터는 만들 때 정한 이름 — 2026-11-24 관리자 계정)
  const { data: adminSession } = authClient.useSession();
  const adminName = adminSession?.user?.name || "관리자";
  const isPrimaryAdmin = adminSession?.user?.id === "reviewhub-master-admin";
  const cachedData = adminDataCache.get(section);
  const [data, setData] = useState<AdminCatalogData>(cachedData ?? emptyData);
  // 운영 홈은 자기 칸 자료를 스스로 부르므로(AdminHomeBoard) 이 틀이 기다리지 않습니다(2026-12-06 속도 개선).
  const [loading, setLoading] = useState(() => section === "home" ? false : !cachedData);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // 공급사 변경 요청 중 승인 대기 건수(왼쪽 메뉴 "변경 요청" 옆 숫자, 1분마다 새로 확인)
  const [supplierPending, setSupplierPending] = useState(0);
  // 공급사가 사업자등록번호·정산 계좌를 등록·변경했는데 아직 확인하지 않은 알림 수(2026-11-27)
  const [profileChanges, setProfileChanges] = useState(0);
  const [openNavGroups, setOpenNavGroups] = useState<Record<AdminNavGroup, boolean>>(readAdminNavGroups);
  // 메뉴 목록은 왼쪽 칸 안에서 따로 스크롤됩니다. 위·아래에 메뉴가 더 있으면 그쪽을 흐리게 보여 줍니다.
  const navRef = useRef<HTMLElement>(null);
  const [navScroll, setNavScroll] = useState({ up: false, down: false });
  const updateNavScroll = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const up = nav.scrollTop > 2;
    const down = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 2;
    setNavScroll((current) => (current.up === up && current.down === down ? current : { up, down }));
  }, []);

  // 책갈피를 누른 발주오라 창이 보내는 "켜져 있음 · 지금 경로" 알림을 관리자 화면 어디서든 받아 둡니다(책갈피 1.12.0).
  useEffect(() => { listenBaljuoraRunner(); }, []);
  // 로그인 직후 새로 연 화면이면 '마스터 관리자로 로그인했습니다'를 한 번 보여 주고(lib/admin-login-handoff.ts),
  // 이 화면을 연 뒤 3분 동안 화면이 멈추면(손가락으로 눌러도 반응이 늦음) 그 시간만 서버 기록에 남깁니다(lib/freeze-watch.ts, 2026-12-06).
  useEffect(() => {
    startFreezeWatch();
    const notice = takeAdminLoginNotice();
    if (notice) toast.success(notice);
  }, []);
  // DB센터 화면에서 책갈피를 시험 삼아 실행하면(휴대폰 주소창 ★ 줄) 경고창 대신 이 알림으로 알려 줍니다(책갈피 1.12.1).
  useEffect(() => whenBookmarkletTested(() => {
    toast.success("책갈피가 잘 작동해요! 이제 DB센터 버튼으로 열린 발주오라 관리자 창에서 똑같이 실행해 주세요.", { duration: 8000 });
  }), []);

  // Keep the page underneath the drawer from moving while the mobile menu is
  // open. The drawer itself remains the scroll container so every menu item
  // stays reachable on shorter mobile screens.
  useEffect(() => {
    if (!sidebarOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [sidebarOpen]);

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    // Bundles load only their group payload on demand. Fetching the complete
    // 2,347-product catalog here made the bundle list wait for data it never
    // renders.
    // 운영 홈(home)도 자기 칸 자료를 스스로 부릅니다 — 예전에는 여기서 운영 홈 숫자(overview)를 다 받을 때까지 화면 전체가 '데이터 불러오는 중'이었음(2026-12-06).
    const childOwnsData = new Set<AdminSection>(["home", "bundles", "shippingPolicies", "suppliers", "supplierRequests", "sync", "backup", "encyclopedia", "sales", "salesAnalysis", "buyers", "taxInvoices", "settlements", "settlementMails", "admins", "settings"]);
    if (childOwnsData.has(section)) {
      if (!silent) setLoading(false);
      return;
    }
    try {
      const endpoint = section === "products"
        ? "/catalog/admin/products?preview=1"
        : section === "bundles" || section === "sort"
          ? "/catalog/admin/products"
          : section === "categories"
            ? "/catalog/admin/categories/summary"
        : section === "notices" || section === "usageGuide"
          ? "/catalog/admin/notices"
          : section === "history"
            ? "/catalog/admin/history"
            : section === "sourcing"
              ? "/catalog/admin/sourcing"
              : "/catalog/admin";
      const response = await apiFetch(endpoint);
      let next = await readData<AdminCatalogData | { categories: Category[] }>(response);
      if (section === "products" && "products" in next && next.products.length === 0 && next.catalogTotals?.productCount) {
        const fallbackResponse = await apiFetch("/catalog/admin", { silent: true });
        if (fallbackResponse.ok) {
          next = await readData<AdminCatalogData>(fallbackResponse);
        }
      }
      if (section === "categories") {
        const nextData = { ...data, categories: (next as { categories: Category[] }).categories };
        adminDataCache.set(section, nextData);
        setData(nextData);
      } else {
        const nextData = next as AdminCatalogData;
        adminDataCache.set(section, nextData);
        setData(nextData);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "관리 데이터를 불러오지 못했습니다.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [section]);

  useEffect(() => {
    const nextCachedData = adminDataCache.get(section);
    if (section !== "home") setData(nextCachedData ?? emptyData);
    setLoading(section === "home" ? false : !nextCachedData && section !== "bundles");
    void refresh(Boolean(section === "home" || nextCachedData || section === "bundles"));
  }, [refresh, section]);

  useEffect(() => {
    const current = adminNav.find((item) => item.section === section)?.group;
    if (current) setOpenNavGroups((state) => (state[current] ? state : { ...state, [current]: true }));
  }, [section]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ADMIN_NAV_GROUPS_KEY, JSON.stringify(openNavGroups));
    } catch {
      /* 저장이 막힌 브라우저는 이 화면에서만 기억 */
    }
  }, [openNavGroups]);

  // 화면 높이가 바뀌거나 묶음을 접고 펴면 "메뉴가 더 있음" 표시를 다시 계산합니다.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    updateNavScroll();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateNavScroll);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [openNavGroups, updateNavScroll]);

  // 지금 연 메뉴가 메뉴 칸 밖(아래쪽)에 있으면 보이는 곳으로 옮깁니다(예: 주소로 바로 연 "DB 백업").
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("a.active");
    if (!nav || !active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < nav.scrollTop || bottom > nav.scrollTop + nav.clientHeight) {
      nav.scrollTop = Math.max(0, top - (nav.clientHeight - active.offsetHeight) / 2);
    }
    updateNavScroll();
  }, [openNavGroups, section, updateNavScroll]);

  const refreshSupplierPending = useCallback(async () => {
    try {
      // 관리자 화면을 열 때 index.html 첫 스크립트가 미리 보낸 응답이 있으면 처음 한 번은 그것을(2026-12-06 속도 개선)
      const response = await apiFetchPrefetched("/catalog/admin/supplier-requests/summary", { silent: true });
      if (!response.ok) return;
      const payload = (await response.json()) as { ok?: boolean; data?: { pending?: number; profileChanges?: number } };
      if (payload.ok) {
        setSupplierPending(Number(payload.data?.pending ?? 0));
        setProfileChanges(Number(payload.data?.profileChanges ?? 0));
      }
    } catch {
      // 메뉴 숫자만 못 그릴 뿐 화면은 그대로 씁니다.
    }
  }, []);

  useEffect(() => {
    void refreshSupplierPending();
    // 관리자 화면을 열어 두기만 한 숨은 탭에서는 서버를 부르지 않습니다(화면이 보일 때만 1분마다).
    return startVisibleInterval(() => void refreshSupplierPending(), 60 * 1000);
  }, [refreshSupplierPending]);

  const signOut = async () => {
    await authClient.signOut();
    clearAuthToken();
    navigate("/admin", { replace: true });
  };

  // 휴대폰 아래 탭(2026-12-01): 메뉴(모든 메뉴, 맨 왼쪽 — 2026-12-03 이름 '전체' → '메뉴') · 상품(상품 관리) · 홈(가운데) · 판매(발주오라 도매몰) · 정산(공급사·입점)
  const currentGroup = adminNav.find((item) => item.section === section)?.group;
  const mobileTabs: AppTab[] = [
    { key: "products", label: "상품", icon: Boxes, to: "/admin/products", active: currentGroup === "product" },
    { key: "home", label: "홈", icon: LayoutDashboard, to: "/admin/home", active: section === "home" },
    { key: "sales", label: "판매", icon: BarChart3, to: "/admin/sales", active: currentGroup === "baljuora" },
    { key: "settlements", label: "정산", icon: HandCoins, to: "/admin/settlements", active: currentGroup === "supplier" }
  ];

  return (
    <div className="admin-shell">
      <aside id="admin-menu-sheet" className={`admin-sidebar is-master ${sidebarOpen ? "open" : ""}`}>
        <div className="admin-brand"><Link to="/admin/home" aria-label="관리자 홈으로 이동"><DoogoLogo /></Link><button onClick={() => setSidebarOpen(false)} aria-label="메뉴 닫기"><X size={20} /></button></div>
        <div className="admin-role"><span className="admin-role-icon is-3d tone-green" aria-hidden="true"><MenuIcon3D name={ADMIN_ROLE_ICON} size={22} /></span><span><small>{isPrimaryAdmin ? "MASTER" : "SUB MASTER"}</small><strong>{adminName}</strong></span></div>
        <Link to="/admin/products" className="admin-sidebar-primary" onClick={() => setSidebarOpen(false)}><Plus size={17} /> 상품 등록</Link>
        <nav ref={navRef} onScroll={updateNavScroll} className={`${navScroll.up ? "can-scroll-up" : ""} ${navScroll.down ? "can-scroll-down" : ""}`} aria-label="관리자 메뉴">
          {adminNav.map((item, index) => {
            const previousGroup = adminNav[index - 1]?.group;
            const groupCaption = item.group && item.group !== previousGroup
              ? <button
                type="button"
                className={`nav-caption nav-group-caption ${openNavGroups[item.group] ? "open" : ""}`}
                onClick={() => setOpenNavGroups((state) => ({ ...state, [item.group!]: !state[item.group!] }))}
                aria-expanded={openNavGroups[item.group]}
              >
                <span>{adminNavGroupLabels[item.group]}</span>
                <ChevronDown size={14} />
              </button>
              : null;
            const groupOpen = !item.group || openNavGroups[item.group];
            const badge = item.section === "supplierRequests" && supplierPending > 0 ? <span className="admin-nav-badge" aria-label={`승인 대기 ${supplierPending}건`}>{supplierPending}</span>
              : item.section === "suppliers" && profileChanges > 0 ? <span className="admin-nav-badge" aria-label={`공급사 정보 변경 알림 ${profileChanges}건`}>{profileChanges}</span> : null;
            return <Fragment key={item.section}>{groupCaption}{groupOpen && <Link to={`/admin/${item.section}`} className={`${section === item.section ? "active" : ""} ${item.group ? "nav-child" : ""}`} data-group={item.group ?? "home"} aria-current={section === item.section ? "page" : undefined} onClick={() => setSidebarOpen(false)}><span className={`admin-nav-icon is-3d tone-${ADMIN_ICONS[item.section].tone}`} aria-hidden="true"><MenuIcon3D name={ADMIN_ICONS[item.section].name} size={22} /></span><span className="admin-nav-label">{item.label}</span>{badge}</Link>}</Fragment>;
          })}
        </nav>
        <div className="sidebar-bottom"><Link to="/" onClick={() => setSidebarOpen(false)} title="공개 페이지 보기"><Truck size={17} /> 공개 페이지</Link><button onClick={() => void signOut()}><LogOut size={17} /> 로그아웃</button></div>
      </aside>
      {sidebarOpen && <button className="admin-sidebar-backdrop" type="button" onClick={() => setSidebarOpen(false)} aria-label="관리자 메뉴 닫기" />}
      <main className="admin-main">
        <header className="admin-topbar"><TopbarHomeLogo to="/admin/home" label="두고푸드 운영 홈으로" onNavigate={() => setSidebarOpen(false)} /><button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="메뉴 열기"><Menu size={21} /></button><div><strong>{adminNav.find((item) => item.section === section)?.label}</strong><span>DOOGO FOOD 상품 정보 운영</span></div><div className="admin-topbar-tools">
          <AppInstallChip area="admin" />
          {/* 위 줄 버튼(2026-12-03 관리자 요청 "발주오라 / 마스터 관리자 / 달 순서로, 더 깔끔하게"): 같은 높이·모양의 칩(topbar-tools.css) — 2026-12-06부터 2D 선 아이콘 */}
          <a className="topbar-tool is-baljuora" href={baljuoraHomeUrl()} target="_blank" rel="noopener noreferrer" title="발주오라 두고푸드 관리자 페이지(새 창)" aria-label="발주오라 두고푸드 관리자 페이지 새 창으로 열기"><Icon2D name="shopping-cart" size={18} className="topbar-tool-icon" /><span className="topbar-tool-text">발주오라</span><ArrowUpRight size={14} strokeWidth={2.5} className="topbar-tool-arrow" aria-hidden="true" /></a>
          <Link to="/admin/settings" className="topbar-tool is-account" title="마이페이지 · 설정" aria-label={`${adminName} · 마이페이지 설정`}><Icon2D name="shield" size={18} className="topbar-tool-icon" /><span className="topbar-tool-text">{adminName}</span></Link>
          <ThemeToggle look="chip" />
        </div></header>
        <div className="admin-content">
          {loading ? <div className="admin-loading inline"><div className="spinner" /><span>데이터 불러오는 중…</span></div> : (
            <>
              {section === "home" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>운영 홈을 불러오는 중…</span></div>}><AdminHomeBoard /></Suspense>}
              {section === "products" && <ProductsAdmin data={data} refresh={refresh} updateData={setData} />}
              {section === "bundles" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>옵션 묶음을 불러오는 중…</span></div>}><ProductGroupsAdmin /></Suspense>}
              {section === "newProducts" && <NewProductsAdmin data={data} refresh={refresh} />}
              {section === "sort" && <ProductsAdmin data={data} refresh={refresh} updateData={setData} sortOnly />}
              {section === "categories" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>상품 카테고리를 불러오는 중…</span></div>}><CategoriesAdmin data={data} refresh={refresh} /></Suspense>}
              {section === "shippingPolicies" && <ShippingPoliciesAdmin />}
              {section === "suppliers" && <SuppliersAdmin onProfileChecked={() => void refreshSupplierPending()} />}
              {section === "supplierRequests" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>변경 요청을 불러오는 중…</span></div>}><SupplierRequestsAdmin onChanged={() => void refreshSupplierPending()} /></Suspense>}
              {section === "notices" && <NoticesAdmin data={data} refresh={refresh} />}
              {section === "usageGuide" && <UsageGuideAdmin data={data} refresh={refresh} />}
              {section === "encyclopedia" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>백과사전 검색을 불러오는 중…</span></div>}><EncyclopediaSearchAdmin /></Suspense>}
              {section === "history" && <HistoryAdmin data={data} />}
              {section === "sourcing" && <SourcingAdmin data={data} refresh={refresh} />}
              {section === "sync" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>발주오라 동기화를 불러오는 중…</span></div>}><BaljuoraSyncAdmin /></Suspense>}
              {section === "backup" && <BackupAdmin />}
              {section === "settlementMails" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>정산서 발송내역을 불러오는 중…</span></div>}><SettlementMailHistoryAdmin /></Suspense>}
              {section === "admins" && <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>관리자 계정을 불러오는 중…</span></div>}><AdminAccountsAdmin /></Suspense>}
              {section === "settings" && <AdminSettingsPage name={adminName} username={(adminSession?.user as { username?: string | null } | undefined)?.username ?? null} isPrimary={isPrimaryAdmin} onSignOut={() => void signOut()} />}
              {(section === "sales" || section === "salesAnalysis" || section === "buyers" || section === "taxInvoices" || section === "settlements") && (
                <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>불러오는 중…</span></div>}>
                  {section === "sales" && <SalesDashboardAdmin />}
                  {section === "salesAnalysis" && <SalesAnalysisAdmin />}
                  {section === "buyers" && <BuyersAdmin />}
                  {section === "taxInvoices" && <TaxInvoiceAdmin />}
                  {section === "settlements" && <SupplierSettlementsAdmin />}
                </Suspense>
              )}
            </>
          )}
        </div>
      </main>
      <AppTabBar
        label="관리자 아래 메뉴"
        tabs={mobileTabs}
        menu={{
          label: "메뉴",
          ariaLabel: "전체 메뉴",
          icon: Menu,
          open: sidebarOpen,
          onToggle: () => setSidebarOpen((open) => !open),
          onClose: () => setSidebarOpen(false),
          current: !mobileTabs.some((tab) => tab.active),
          badge: supplierPending + profileChanges,
          controls: "admin-menu-sheet"
        }}
      />
      {/* 공급사가 사업자등록번호·정산 계좌를 바꾸면 오른쪽 아래 알림 창(2026-11-27) — 공급사 관리 화면에서는 아래 기록 칸이 대신 */}
      {section !== "suppliers" && <SupplierProfileAlert count={profileChanges} onChecked={() => void refreshSupplierPending()} />}
    </div>
  );
}

type ProductStatusFilter = "all" | "selling" | "visible" | "hidden" | "soldout" | "seasonended";
type BaljuoraProductOrder = { index: Map<string, number>; comparedAt: string | null; exact: number; linked: number };
const PRODUCT_SORT_KEY = "doogo:admin-products-sort";

function ProductsAdmin({ data, refresh, updateData, sortOnly = false }: { data: AdminCatalogData; refresh: (silent?: boolean) => Promise<void>; updateData: Dispatch<SetStateAction<AdminCatalogData>>; sortOnly?: boolean }) {
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("all");
  const [shippingFilter, setShippingFilter] = useState<"all" | ShippingType>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const currentMonth = seoulCurrentMonth();
  // 상품 창의 '발주오라 상품 정보' 칸은 따로 받는 파일이라(2026-12-06 속도 개선), 상품 리스트가 뜬 뒤 미리 받아 두어 상품 창을 열 때 기다리지 않게 합니다.
  useEffect(() => {
    if (sortOnly) return;
    const timer = window.setTimeout(() => void loadProductExtrasSection().catch(() => undefined), 1500);
    return () => window.clearTimeout(timer);
  }, [sortOnly]);
  // 카테고리 트리(1차 > 2차 > 3차)와 상품 여러 카테고리(migration 040): 거르기는 대표 카테고리 또는 함께 넣은 카테고리(그 위 칸 포함), 목록에는 상품 한 번
  const categoryTree = useMemo(() => catalogCategoryTree(data.categories, data.subcategories), [data.categories, data.subcategories]);
  const linkedRoots = useMemo(() => linkedRootsByShipping(categoryTree, data.products), [categoryTree, data.products]);
  // 상품 창 '함께 넣을 카테고리' 칩(대표 카테고리 말고). touched = 고쳤을 때만 저장 본문에 넣음
  const [linkChips, setLinkChips] = useState<{ key: string; chips: string[]; touched: boolean } | null>(null);
  // 오늘 운영 팝업의 "품절 전환" 링크(/admin/products?status=soldout)로 들어오면 품절 상품만 보여 줍니다.
  const [statusFilter, setStatusFilter] = useState<ProductStatusFilter>(() => {
    try {
      const status = new URLSearchParams(window.location.search).get("status");
      return status === "soldout" || status === "visible" || status === "seasonended" || status === "selling" || status === "hidden" ? status : "all";
    } catch {
      return "all";
    }
  });
  const [pageSize, setPageSize] = useState(() => readStoredPageSize("admin-products", 10));
  const [page, setPage] = useState(1);
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(() => new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState<false | "all" | "seasonInfo" | "pricing">(false);
  // 옵션 묶음(migration 033): 상품마다 들어 있는 묶음, "옵션 묶기" 창, 상품 등록 창의 묶음 선택
  const groupTools = useGroupMemberships();
  const [groupSelectionOpen, setGroupSelectionOpen] = useState(false);
  // 선택 막대 '엑셀로 가격 바꾸기' 창(체크한 상품만 일괄변경 양식 받기 → 원가·수강생 단가·기본가 고치기 → 올리기, 2026-12-03)
  const [priceExcelOpen, setPriceExcelOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState("");
  const [originalGroupId, setOriginalGroupId] = useState("");
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProductDraft | null>(null);
  // 상품 수정 창: 이 상품이 발주오라에 어떤 가격으로 저장돼 있는지(마지막 비교·동기화 때 읽은 값)
  const [baljuoraPrices, setBaljuoraPrices] = useState<{ productId: string; data: BaljuoraProductPrices | null } | null>(null);
  const editingProductId = editing?.id ?? "";
  useEffect(() => {
    if (!editingProductId) {
      setBaljuoraPrices(null);
      return;
    }
    let cancelled = false;
    setBaljuoraPrices(null);
    void (async () => {
      try {
        const data = await readData<BaljuoraProductPrices>(await apiFetch(`/baljuora/admin/products/${encodeURIComponent(editingProductId)}`, { silent: true }));
        if (!cancelled) setBaljuoraPrices({ productId: editingProductId, data });
      } catch {
        // 동기화 표가 아직 없거나 잠깐 실패해도 수정 창은 그대로 씁니다(발주오라 값만 안 보임).
        if (!cancelled) setBaljuoraPrices({ productId: editingProductId, data: null });
      }
    })();
    return () => { cancelled = true; };
  }, [editingProductId]);
  // 상품 창 > 발주오라 상품 정보(과세 여부·관리코드·바코드 등, migration 037). key = 상품 id(신규·복사는 "new").
  // 불러오지 못했으면(error) 저장 때 보내지 않고, 표가 없으면(missing, 운영 배포 전) 다른 칸만 저장합니다.
  const [extrasState, setExtrasState] = useState<{ key: string; status: ProductExtrasStatus; value: ProductExtras; touched: boolean } | null>(null);
  useEffect(() => {
    if (!editingProductId) return;
    let cancelled = false;
    setExtrasState({ key: editingProductId, status: "loading", value: emptyProductExtras(), touched: false });
    void (async () => {
      try {
        const result = await readData<{ ready: boolean; extras: ProductExtras }>(await apiFetch(`/catalog/admin/products/${encodeURIComponent(editingProductId)}/extras`, { silent: true }));
        if (!cancelled) setExtrasState({ key: editingProductId, status: result.ready ? "ready" : "missing", value: result.extras, touched: false });
      } catch {
        if (!cancelled) setExtrasState({ key: editingProductId, status: "error", value: emptyProductExtras(), touched: false });
      }
    })();
    return () => { cancelled = true; };
  }, [editingProductId]);
  // "복사"로 연 신규 등록 창이면 원본 상품명·상품코드를 기억해 안내합니다.
  const [copySource, setCopySource] = useState<{ name: string; productCode: string } | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [sortItems, setSortItems] = useState<Product[]>([]);
  const [sortOriginalOrder, setSortOriginalOrder] = useState<Record<string, number>>({});
  const [sortPositionValues, setSortPositionValues] = useState<number[]>([]);
  const [sortQuery, setSortQuery] = useState("");
  const [sortCategory, setSortCategory] = useState("all");
  const [sortPageSize, setSortPageSize] = useState(() => readStoredPageSize("admin-sort", 10));
  const [sortPage, setSortPage] = useState(1);
  const [sortSaving, setSortSaving] = useState(false);
  const [draggedSortProductId, setDraggedSortProductId] = useState<string | null>(null);
  const sortDragRef = useRef<string | null>(null);
  const [dragOverSortProductId, setDragOverSortProductId] = useState<string | null>(null);
  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const [bulkPreview, setBulkPreview] = useState<BulkWorkbookPreview | null>(null);
  // 단가관리 엑셀: 반영할 가격 항목(매입원가·수강생 단가·공급가)
  const [priceFields, setPriceFields] = useState<PriceField[]>(["cost", "a", "general"]);
  const [contractOptions, setContractOptions] = useState<ContractOptions>(readContractOptions);
  // 공급사 단가표: 행마다 입력한 신규 상품코드(파일을 새로 고르면 비웁니다)
  const [newCodes, setNewCodes] = useState<Record<string, string>>({});
  const [excelBusy, setExcelBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [shippingPolicies, setShippingPolicies] = useState<ShippingPolicy[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [hydrating, setHydrating] = useState(false);
  useEffect(() => {
    void apiFetch("/catalog/admin/shipping-policies", { silent: true }).then(async (response) => {
      if (!response.ok) return;
      const payload = await readData<{ policies: ShippingPolicy[] }>(response);
      setShippingPolicies(payload.policies);
    }).catch(() => undefined);
    void apiFetch("/catalog/admin/suppliers", { silent: true }).then(async (response) => {
      if (!response.ok) return;
      const payload = await readData<{ suppliers: Supplier[] }>(response);
      setSuppliers(payload.suppliers);
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!data.isPartial || hydrating) return;
    setHydrating(true);
    void apiFetch("/catalog/admin/products", { silent: true })
      .then(async (response) => {
        if (!response.ok) return;
        const payload = await readData<AdminCatalogData>(response);
        updateData(payload);
        adminDataCache.set("products", payload);
      })
      .catch(() => undefined)
      .finally(() => setHydrating(false));
  }, [data.isPartial, hydrating, updateData]);
  const filteredProducts = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return data.products.filter((product) => {
      const category = data.categories.find((item) => item.id === product.categoryId);
      const matchesQuery = !normalized || `${product.name} ${product.productCode || ""}`.toLowerCase().includes(normalized);
      const matchesShipping = shippingFilter === "all" || product.shippingType === shippingFilter;
      const matchesCategory = categoryFilter === "all" || productInCategory(categoryTree, product, categoryFilter);
      const matchesMonth = month === "all" || !seasonApplies(product, category) || product.isAlwaysOnSale || (product.saleStartMonth !== null && product.saleEndMonth !== null && (product.saleStartMonth <= product.saleEndMonth ? Number(month) >= product.saleStartMonth && Number(month) <= product.saleEndMonth : Number(month) >= product.saleStartMonth || Number(month) <= product.saleEndMonth));
      const matchesStatus = statusFilter === "all"
        || (statusFilter === "visible" && product.isVisible)
        || (statusFilter === "hidden" && !product.isVisible)
        // 판매중 = 품절도 시즌종료(직접 지정)도 아님 — 발주오라 '판매중'과 같은 기준(발주오라와 똑같이 맞추기와 같음)
        || (statusFilter === "selling" && !product.isSoldOut && !product.isSeasonEnded)
        || (statusFilter === "soldout" && (product.isSoldOut || product.options?.some((option) => option.isSoldOut)))
        || (statusFilter === "seasonended" && supplyStatus(product, seasonApplies(product, category), currentMonth) === "season_ended");
      return matchesQuery && matchesShipping && matchesCategory && matchesMonth && matchesStatus;
    });
  }, [categoryFilter, categoryTree, currentMonth, data.categories, data.products, month, query, shippingFilter, statusFilter]);
  // 발주오라 번호(2026-11-27 관리자 요청 "줄 앞 숫자를 발주오라처럼 · 전체 상품에서 맨 위 2998, 맨 아래 1 · 상품 숫자까지 똑같이"):
  // 발주오라 상품 리스트는 등록일시 최신순이고 줄 앞 숫자 = 지금 목록의 상품 수 − 순서입니다. 서버가 DB센터 상품을 같은 순서(발주오라 등록일시
  // → 같은 때 등록이면 비교 때 발주오라 목록 순서)로 주면, 지금 목록(검색·거르기 뒤) 안에서 같은 식으로 번호를 붙입니다. 목록 순서도 기본은
  // 발주오라 순서이고 '노출순서'로 바꿀 수 있습니다(이 기기에 기억).
  const [baljuoraOrder, setBaljuoraOrder] = useState<BaljuoraProductOrder | null>(null);
  useEffect(() => {
    if (sortOnly) return;
    let cancelled = false;
    void apiFetch("/baljuora/admin/product-order", { silent: true }).then(async (response) => {
      if (!response.ok) return;
      const payload = await readData<{ ids: string[]; comparedAt: string | null; exact: number; linked: number; total: number }>(response);
      if (!cancelled) setBaljuoraOrder({ index: new Map(payload.ids.map((id, position) => [id, position])), comparedAt: payload.comparedAt, exact: payload.exact, linked: payload.linked });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [sortOnly, data.products.length]);
  const [productSort, setProductSort] = useState<"baljuora" | "display">(() => {
    try {
      return window.localStorage.getItem(PRODUCT_SORT_KEY) === "display" ? "display" : "baljuora";
    } catch {
      return "baljuora";
    }
  });
  const changeProductSort = (value: "baljuora" | "display") => {
    setProductSort(value);
    try {
      window.localStorage.setItem(PRODUCT_SORT_KEY, value);
    } catch {
      // 저장이 막힌 브라우저는 이 화면에서만 기억합니다.
    }
  };
  // 발주오라 순서로 줄 세운 지금 목록(서버 순서에 없는 상품 = 방금 등록한 상품은 맨 위) → 번호 = 목록 상품 수 − 순서
  const baljuoraSorted = useMemo(() => (baljuoraOrder ? sortByBaljuoraOrder(filteredProducts, baljuoraOrder.index) : null), [baljuoraOrder, filteredProducts]);
  const baljuoraNumber = useMemo(() => baljuoraNumbers(baljuoraSorted ?? []), [baljuoraSorted]);
  const products = productSort === "baljuora" && baljuoraSorted ? baljuoraSorted : filteredProducts;
  const pageCount = Math.max(1, Math.ceil(products.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedProducts = products.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const productOrderMap = useMemo(() => {
    const ordered = [...data.products].sort((first, second) => {
      const firstOrder = first.displayOrder ?? Number.MAX_SAFE_INTEGER;
      const secondOrder = second.displayOrder ?? Number.MAX_SAFE_INTEGER;
      return firstOrder - secondOrder || first.name.localeCompare(second.name);
    });
    return new Map(ordered.map((product, index) => [product.id, index + 1]));
  }, [data.products]);
  const currentPageProductIds = useMemo(() => pagedProducts.map((product) => product.id), [pagedProducts]);
  const selectedOnCurrentPage = currentPageProductIds.filter((id) => selectedProductIds.has(id)).length;
  const allCurrentPageSelected = currentPageProductIds.length > 0 && selectedOnCurrentPage === currentPageProductIds.length;
  const pageNumbers = buildPageNumbers(pageCount, currentPage).filter((value): value is number => value !== "ellipsis");
  useEffect(() => {
    setPage(1);
  }, [query, month, shippingFilter, categoryFilter, statusFilter, pageSize, productSort]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);
  const visibleCategories = data.categories.filter((category) => shippingFilter === "all" || category.shippingType === shippingFilter);
  const showProductStatus = (status: "all" | "visible" | "soldout" | "seasonended") => {
    setQuery("");
    setMonth("all");
    setShippingFilter("all");
    setCategoryFilter("all");
    setStatusFilter(status);
    window.requestAnimationFrame(() => document.getElementById("admin-product-list")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const toggleProductSelection = (productId: string) => {
    setSelectedProductIds((current) => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };
  // 검색·필터 결과 전체 선택/해제(페이지와 관계없이). 예: "곶감" 검색 → 13개 한 번에 선택
  const filteredProductIds = useMemo(() => products.map((product) => product.id), [products]);
  const allFilteredSelected = filteredProductIds.length > 0 && filteredProductIds.every((id) => selectedProductIds.has(id));
  const toggleAllFiltered = () => {
    setSelectedProductIds((current) => {
      const next = new Set(current);
      if (allFilteredSelected) filteredProductIds.forEach((id) => next.delete(id));
      else filteredProductIds.forEach((id) => next.add(id));
      return next;
    });
  };
  const [quickBusy, setQuickBusy] = useState(false);
  // 선택 바의 빠른 변경(품절/판매중/노출/숨김): 확인 한 번으로 바로 적용
  const quickBulkUpdate = async (changes: { isSoldOut?: boolean; isSeasonEnded?: boolean; isVisible?: boolean }, label: string) => {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0 || quickBusy) return;
    if (!window.confirm(`선택한 ${ids.length.toLocaleString("ko-KR")}개 상품을 '${label}'(으)로 변경할까요?`)) return;
    setQuickBusy(true);
    try {
      for (let index = 0; index < ids.length; index += 100) {
        await readData(await apiFetch("/catalog/admin/products/bulk-update", { method: "POST", silent: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ids.slice(index, index + 100), changes }) }));
      }
      toast.success(`${ids.length.toLocaleString("ko-KR")}개 상품을 '${label}'(으)로 변경했습니다.`);
      setSelectedProductIds(new Set());
      void refresh(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "일괄 변경에 실패했습니다.");
    } finally {
      setQuickBusy(false);
    }
  };
  const toggleCurrentPageSelection = () => {
    setSelectedProductIds((current) => {
      const next = new Set(current);
      if (allCurrentPageSelected) {
        currentPageProductIds.forEach((id) => next.delete(id));
      } else {
        currentPageProductIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };
  const sortFilteredProducts = useMemo(() => {
    const normalized = sortQuery.trim().toLowerCase();
    return sortItems.filter((product) => (
      (sortCategory === "all" || product.categoryId === sortCategory)
      && (!normalized || `${product.name} ${product.productCode || ""}`.toLowerCase().includes(normalized))
    ));
  }, [sortCategory, sortItems, sortQuery]);
  const sortPageCount = Math.max(1, Math.ceil(sortFilteredProducts.length / sortPageSize));
  const sortCurrentPage = Math.min(sortPage, sortPageCount);
  const sortPagedProducts = sortFilteredProducts.slice((sortCurrentPage - 1) * sortPageSize, sortCurrentPage * sortPageSize);
  const sortPageNumbers = Array.from({ length: sortPageCount }, (_, index) => index + 1)
    .filter((value) => value === 1 || value === sortPageCount || Math.abs(value - sortCurrentPage) <= 2);

  useEffect(() => {
    setSortPage(1);
  }, [sortCategory, sortPageSize, sortQuery]);

  const openSortManager = () => {
    const ordered = [...data.products].sort((first, second) => {
      const firstOrder = first.displayOrder ?? Number.MAX_SAFE_INTEGER;
      const secondOrder = second.displayOrder ?? Number.MAX_SAFE_INTEGER;
      return firstOrder - secondOrder;
    });
    const positionValues = ordered.map((product, index) => product.displayOrder ?? ((index + 1) * 10));
    setSortItems(ordered);
    setSortPositionValues(positionValues);
    setSortOriginalOrder(Object.fromEntries(ordered.map((product, index) => [product.id, positionValues[index]])));
    setSortQuery("");
    setSortCategory("all");
    setSortPageSize(10);
    setSortPage(1);
    setSortOpen(true);
  };

  // 진열순서 전용 화면: 처음 열 때와 저장 후 최신 상품 순서로 다시 불러옵니다.
  const [sortNeedsInit, setSortNeedsInit] = useState(sortOnly);
  useEffect(() => {
    if (!sortOnly || !sortNeedsInit || data.products.length === 0) return;
    openSortManager();
    setSortNeedsInit(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortOnly, sortNeedsInit, data.products]);

  const moveSortProduct = (productId: string, direction: "up" | "down" | "top") => {
    setSortItems((current) => {
      const sourceIndex = current.findIndex((product) => product.id === productId);
      if (sourceIndex < 0) return current;
      if (direction === "top") {
        if (sourceIndex === 0) return current;
        const next = [...current];
        const [selected] = next.splice(sourceIndex, 1);
        next.unshift(selected);
        return next;
      }
      const visibleIds = sortFilteredProducts.map((product) => product.id);
      const visibleIndex = visibleIds.indexOf(productId);
      const targetId = direction === "up" ? visibleIds[visibleIndex - 1] : visibleIds[visibleIndex + 1];
      if (!targetId) return current;
      const targetIndex = current.findIndex((product) => product.id === targetId);
      if (targetIndex < 0) return current;
      const next = [...current];
      [next[sourceIndex], next[targetIndex]] = [next[targetIndex], next[sourceIndex]];
      return next;
    });
    if (direction === "top") setSortPage(1);
  };

  const moveSortProductBefore = (draggedId: string, targetId: string) => {
    if (draggedId === targetId) return;
    setSortItems((current) => {
      const sourceIndex = current.findIndex((product) => product.id === draggedId);
      const targetIndex = current.findIndex((product) => product.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) return current;
      const next = [...current];
      const [dragged] = next.splice(sourceIndex, 1);
      // 끌어다 놓은 상품이 대상 상품의 자리를 차지합니다(아래로 옮기면 대상 뒤, 위로 옮기면 대상 앞).
      next.splice(targetIndex, 0, dragged);
      return next;
    });
  };

  // 손잡이(⋮⋮)를 눌러 끄는 방식: 마우스·터치 모두 동작하도록 포인터 이벤트를 사용합니다(모바일은 HTML 드래그앤드롭 미지원).
  const findSortTargetId = (x: number, y: number) =>
    (document.elementFromPoint(x, y)?.closest("[data-sort-id]") as HTMLElement | null)?.dataset.sortId ?? null;

  const handleSortPointerDown = (event: ReactPointerEvent<HTMLElement>, productId: string) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    sortDragRef.current = productId;
    setDraggedSortProductId(productId);
    setDragOverSortProductId(null);
  };

  const handleSortPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const draggedId = sortDragRef.current;
    if (!draggedId) return;
    const targetId = findSortTargetId(event.clientX, event.clientY);
    setDragOverSortProductId(targetId && targetId !== draggedId ? targetId : null);
    const list = event.currentTarget.closest(".display-order-list");
    if (list && list.scrollHeight > list.clientHeight) {
      const rect = list.getBoundingClientRect();
      if (event.clientY < rect.top + 48) list.scrollTop -= 14;
      else if (event.clientY > rect.bottom - 48) list.scrollTop += 14;
    } else if (event.clientY < 120) {
      window.scrollBy(0, -14);
    } else if (event.clientY > window.innerHeight - 90) {
      window.scrollBy(0, 14);
    }
  };

  const handleSortPointerEnd = (event: ReactPointerEvent<HTMLElement>, cancelled = false) => {
    const draggedId = sortDragRef.current;
    sortDragRef.current = null;
    if (draggedId && !cancelled) {
      const targetId = findSortTargetId(event.clientX, event.clientY);
      if (targetId) moveSortProductBefore(draggedId, targetId);
    }
    setDraggedSortProductId(null);
    setDragOverSortProductId(null);
  };

  const saveDisplayOrder = async () => {
    const items = sortItems.map((product, index) => ({
      id: product.id,
      displayOrder: sortPositionValues[index] ?? ((index + 1) * 10)
    })).filter((item) => sortOriginalOrder[item.id] !== item.displayOrder);
    if (items.length === 0) {
      toast.info("변경된 노출순서가 없습니다.");
      return;
    }
    setSortSaving(true);
    try {
      const response = await apiFetch("/catalog/admin/products/display-order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items })
      });
      if (!response.ok) return;
      toast.success(`${items.length}개 상품의 노출순서를 저장했습니다.`);
      setSortOpen(false);
      await refresh();
      if (sortOnly) setSortNeedsInit(true);
    } finally {
      setSortSaving(false);
    }
  };

  const productDraft = (product: Product): ProductDraft => ({
    id: product.id,
    productCode: product.productCode || "",
    name: product.name,
    imageUrl: product.imageUrl || "",
    origin: product.origin || "",
    supplierName: product.supplierName || "",
    costPrice: product.costPrice ?? 0,
    aPrice: product.aPrice,
    generalPrice: product.generalPrice,
    salePrice: product.salePrice ?? null,
    salePriceMode: product.salePriceMode ?? "autonomous",
    saleStartMonth: product.saleStartMonth ?? null,
    saleEndMonth: product.saleEndMonth ?? null,
    isAlwaysOnSale: product.isAlwaysOnSale ?? false,
    shippingFee: product.shippingFee,
    releaseInfo: product.releaseInfo || "",
    notes: product.notes || "",
    optionsInfo: product.optionsInfo || "",
    packaging: product.packaging || "",
    courier: product.courier || "",
    shippingPolicyId: product.shippingPolicyId ?? null,
    shippingType: product.shippingType,
    categoryId: product.categoryId,
    isVisible: product.isVisible,
    isSoldOut: product.isSoldOut,
    isSeasonEnded: product.isSeasonEnded ?? false,
    options: (product.options ?? []).map((option) => ({
      id: option.id,
      name: option.name,
      costPrice: option.costPrice ?? 0,
      aPrice: option.aPrice,
      generalPrice: option.generalPrice,
      salePrice: option.salePrice ?? null,
      salePriceMode: option.salePriceMode ?? product.salePriceMode ?? "autonomous",
      isSoldOut: option.isSoldOut,
      sortOrder: option.sortOrder
    }))
  });
  const startEdit = (product?: Product) => {
    setCopySource(null);
    setLinkChips({ key: product?.id ?? "new", chips: product ? editorCategoryChips(product) : [], touched: false });
    if (!product) setExtrasState({ key: "new", status: "ready", value: emptyProductExtras(), touched: false });
    setEditing(product ? productDraft(product) : { ...blankProduct, categoryId: data.categories[0]?.id || "" });
    // 옵션 묶음 칸: 저장한 묶음 ID / "따로 보이기" / ""(자동으로 묶기)
    const groupId = product ? groupTools.memberships[product.id]?.groupId ?? (groupTools.excluded.has(product.id) ? SINGLE_GROUP_VALUE : "") : "";
    setEditingGroupId(groupId);
    setOriginalGroupId(groupId);
  };
  // 복사: 원본 값을 그대로 채운 "신규 상품 등록" 창을 엽니다. 상품코드는 중복될 수 없어 "원본코드-1"(비어 있는 번호)을 제안합니다.
  const suggestCopyCode = (code: string) => {
    const base = code.trim();
    if (!base) return "";
    const used = new Set(data.products.map((product) => (product.productCode || "").trim()));
    let index = 1;
    while (used.has(`${base}-${index}`)) index += 1;
    return `${base}-${index}`;
  };
  const toCopyDraft = (draft: ProductDraft): ProductDraft => ({
    ...draft,
    id: "",
    productCode: suggestCopyCode(draft.productCode),
    options: []
  });
  const startCopy = (product: Product) => {
    setCopySource({ name: product.name, productCode: product.productCode || "" });
    setEditing(toCopyDraft(productDraft(product)));
    // 복사본도 원본과 같은 카테고리들에 넣습니다(저장하면 함께 넣은 카테고리도 새 상품에)
    const copiedChips = editorCategoryChips(product);
    setLinkChips({ key: "new", chips: copiedChips, touched: copiedChips.length > 0 });
    // 원본의 상품 정보 칸도 복사합니다(관리코드·바코드는 비움).
    setExtrasState({ key: "new", status: "loading", value: emptyProductExtras(), touched: false });
    void (async () => {
      try {
        const result = await readData<{ ready: boolean; extras: ProductExtras }>(await apiFetch(`/catalog/admin/products/${encodeURIComponent(product.id)}/extras`, { silent: true }));
        const value = copiedExtras(result.extras);
        setExtrasState((state) => state && state.key === "new" && state.status === "loading" ? { key: "new", status: result.ready ? "ready" : "missing", value, touched: hasProductExtras(value) } : state);
      } catch {
        setExtrasState((state) => state && state.key === "new" && state.status === "loading" ? { key: "new", status: "ready", value: emptyProductExtras(), touched: false } : state);
      }
    })();
    // 복사본은 원본과 같은 묶음(같은 상품의 다른 사이즈)에 넣도록 미리 골라 둡니다.
    setEditingGroupId(groupTools.memberships[product.id]?.groupId ?? "");
    setOriginalGroupId("");
  };
  const copyEditing = () => {
    if (!editing) return;
    setCopySource({ name: editing.name, productCode: editing.productCode });
    setExtrasState((state) => {
      const value = state && state.status === "ready" ? copiedExtras(state.value) : emptyProductExtras();
      return { key: "new", status: state?.status === "missing" ? "missing" : "ready", value, touched: hasProductExtras(value) };
    });
    setEditing(toCopyDraft(editing));
    setLinkChips((current) => ({ key: "new", chips: current?.chips ?? [], touched: (current?.chips.length ?? 0) > 0 }));
    setOriginalGroupId("");
    toast.success("복사본을 만들었습니다. 상품코드를 확인한 뒤 저장하면 새 상품으로 등록됩니다.");
    window.requestAnimationFrame(() => document.querySelector(".editor-panel")?.scrollTo({ top: 0, behavior: "smooth" }));
  };
  const closeEditor = () => { setEditing(null); setCopySource(null); };

  const editingCategory = editing ? data.categories.find((category) => category.id === editing.categoryId) : undefined;
  const editingHealthProduct = isHealthCategory(editingCategory);
  const editingExtras = editing && extrasState && extrasState.key === (editing.id || "new") ? extrasState : null;
  // 마지막으로 읽은 발주오라 값(연결된 상품만): 판매 상태·상품 정보 칸 옆에 '발주오라: …'로 보여 줍니다.
  const editingBaljuora = editing?.id && baljuoraPrices?.productId === editing.id && baljuoraPrices.data?.linked ? baljuoraPrices.data : null;

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing || saving) return;
    const editingId = editing.id;
    setSaving(true);
    try {
      // 상품 정보 칸은 불러온 뒤 고쳤을 때만 함께 보냅니다(못 불러왔으면 저장된 값을 건드리지 않음).
      const extras = editingExtras && editingExtras.status === "ready" && editingExtras.touched ? editableExtras(editingExtras.value) : undefined;
      // 함께 넣을 카테고리(migration 040)도 고쳤을 때만(칩 + 대표 카테고리 — 칩 중 대표 카테고리 아래 칸이 없으면 대표 카테고리 자체도)
      const categoryLinks = linkChips && linkChips.key === (editingId || "new") && linkChips.touched && data.categoryLinksReady === true
        ? linksFromEditorChips(categoryTree, editing.categoryId, linkChips.chips)
        : undefined;
      const response = await apiFetch(editingId ? `/catalog/admin/products/${editingId}` : "/catalog/admin/products", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...editing, ...(extras ? { extras } : {}), ...(categoryLinks ? { categoryLinks } : {}) })
      });
      const payload = await readData<{ product: Product; extrasWarning?: string | null; categoryLinks?: string[]; categoryLinksWarning?: string | null }>(response);
      if (payload.extrasWarning) toast.info(payload.extrasWarning);
      if (payload.categoryLinksWarning) toast.info(payload.categoryLinksWarning);
      const previousLinks = data.products.find((product) => product.id === payload.product.id)?.categoryLinks;
      const savedLinks = payload.categoryLinks ?? previousLinks;
      payload.product = { ...payload.product, ...(savedLinks && savedLinks.length > 0 ? { categoryLinks: savedLinks } : {}) };
      // 옵션 묶음을 바꿨으면 상품 저장 뒤에 묶음에 넣거나 빼거나 "따로 보이기"를 바꿉니다(실패해도 상품 저장은 그대로).
      if (groupTools.ready && editingGroupId !== originalGroupId) {
        try {
          const productIds = [payload.product.id];
          const groupRequest = async (path: string, body: unknown) => readData(await apiFetch(path, { method: "POST", silent: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
          if (editingGroupId === SINGLE_GROUP_VALUE) await groupRequest("/catalog/admin/groups/exclusions", { productIds, excluded: true });
          else if (editingGroupId) await groupRequest("/catalog/admin/groups/assign", { productIds, groupId: editingGroupId });
          else if (originalGroupId === SINGLE_GROUP_VALUE) await groupRequest("/catalog/admin/groups/exclusions", { productIds, excluded: false });
          else await groupRequest("/catalog/admin/groups/assign", { productIds, groupId: null });
          void groupTools.reload();
        } catch (groupError) {
          toast.error(groupError instanceof Error ? `상품은 저장했지만 옵션 묶음을 바꾸지 못했습니다: ${groupError.message}` : "상품은 저장했지만 옵션 묶음을 바꾸지 못했습니다.");
        }
      }
      updateData((current) => {
        const exists = current.products.some((product) => product.id === payload.product.id);
        const products = exists
          ? current.products.map((product) => product.id === payload.product.id ? payload.product : product)
          : [...current.products, payload.product];
        products.sort((first, second) => (first.displayOrder ?? Number.MAX_SAFE_INTEGER) - (second.displayOrder ?? Number.MAX_SAFE_INTEGER));
        return { ...current, products };
      });
      toast.success(editingId ? "상품과 가격 이력이 저장되었습니다." : copySource ? "복사한 상품을 새로 등록했습니다. 상품 리스트 맨 위에 있습니다." : "신규 상품이 등록되었습니다.");
      closeEditor();
      void refresh(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "상품을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const uploadProductImage = async (file: File) => {
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      toast.error("상품 이미지는 JPEG 또는 PNG만 업로드할 수 있습니다.");
      return;
    }
    if (file.size >= 5 * 1024 * 1024) {
      toast.error("상품 이미지는 5MB 미만만 업로드할 수 있습니다.");
      return;
    }
    setImageBusy(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await apiFetch("/catalog/admin/products/image-upload", { method: "POST", body: form });
      const payload = await readData<{ file: { downloadUrl: string } }>(response);
      setEditing((current) => current ? { ...current, imageUrl: payload.file.downloadUrl } : current);
      toast.success("상품 이미지를 업로드했습니다.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "상품 이미지 업로드에 실패했습니다.");
    } finally {
      setImageBusy(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  };

  const remove = async (product: Product) => {
    if (!window.confirm(`'${product.name}' 상품을 삭제할까요?`)) return;
    const response = await apiFetch(`/catalog/admin/products/${product.id}`, { method: "DELETE" });
    if (!response.ok) return;
    toast.success("상품을 삭제했습니다.");
    await refresh();
  };

  // 선택한 상품 일괄 삭제(개별 삭제와 같은 방식: 공개 단가표에서 사라지고 삭제 표시만 남음)
  const bulkDelete = async () => {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0 || quickBusy) return;
    const names = data.products.filter((product) => selectedProductIds.has(product.id)).slice(0, 5).map((product) => `· ${product.name}`).join("\n");
    if (!window.confirm(`선택한 ${ids.length.toLocaleString("ko-KR")}개 상품을 삭제할까요?\n\n${names}${ids.length > 5 ? `\n외 ${(ids.length - 5).toLocaleString("ko-KR")}개` : ""}\n\n삭제한 상품은 공개 단가표와 상품 리스트에서 사라집니다.`)) return;
    setQuickBusy(true);
    try {
      for (let index = 0; index < ids.length; index += 100) {
        await readData(await apiFetch("/catalog/admin/products/bulk-delete", { method: "POST", silent: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ids.slice(index, index + 100) }) }));
      }
      toast.success(`${ids.length.toLocaleString("ko-KR")}개 상품을 삭제했습니다.`);
      setSelectedProductIds(new Set());
      void refresh(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "상품을 삭제하지 못했습니다.");
      void refresh(true);
    } finally {
      setQuickBusy(false);
    }
  };

  const downloadWorkbook = async (mode: "list" | "bulk") => {
    setExcelBusy(true);
    try {
      const response = await apiFetch(`/catalog/admin/products/export?mode=${mode}`);
      if (!response.ok) return;
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      anchor.href = url;
      anchor.download = mode === "bulk" ? `상품일괄변경_${today}.xlsx` : `상품리스트_${today}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success(mode === "bulk" ? "일괄변경 양식을 다운로드했습니다." : "상품 리스트를 다운로드했습니다.");
    } finally {
      setExcelBusy(false);
    }
  };

  const downloadSelectedWorkbook = async () => {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0) {
      toast.info("엑셀로 받을 상품을 먼저 체크해 주세요.");
      return;
    }
    setExcelBusy(true);
    try {
      const response = await apiFetch("/catalog/admin/products/export-selected", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids })
      });
      if (!response.ok) return;
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      anchor.href = url;
      anchor.download = `발주오라_대량상품등록_${today}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success(`체크한 ${ids.length.toLocaleString("ko-KR")}개 상품을 발주오라 대량상품등록 양식으로 다운로드했습니다.`);
    } finally {
      setExcelBusy(false);
    }
  };

  // 체크한 상품만 일괄변경 양식(원가·수강생 단가·기본가(일반공급가) 칸)으로 받기 — 고쳐서 '엑셀 업로드'로 올리면 세 가격이 한 번에 바뀝니다.
  const downloadSelectedBulkWorkbook = async () => {
    const ids = Array.from(selectedProductIds);
    if (ids.length === 0) {
      toast.info("엑셀로 받을 상품을 먼저 체크해 주세요.");
      return false;
    }
    setExcelBusy(true);
    try {
      const response = await apiFetch("/catalog/admin/products/export-bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids })
      });
      if (!response.ok) return false;
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      anchor.href = url;
      anchor.download = `상품가격변경_선택${ids.length}개_${today}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success(`체크한 ${ids.length.toLocaleString("ko-KR")}개 상품 양식을 받았어요. 원가·수강생 단가·기본가 칸을 고친 뒤 올려 주세요.`);
      return true;
    } finally {
      setExcelBusy(false);
    }
  };

  const previewWorkbook = async (file: File, fields: PriceField[] = priceFields, contract: ContractOptions = contractOptions, codes: Record<string, string> = newCodes) => {
    setExcelBusy(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("priceFields", fields.join(","));
      form.set("aMargin", String(contract.aMargin));
      form.set("generalMargin", String(contract.generalMargin));
      form.set("createMissing", String(contract.createMissing));
      form.set("newCodes", JSON.stringify(codes));
      const response = await apiFetch("/catalog/admin/products/import-preview", { method: "POST", body: form });
      const preview = await readData<BulkWorkbookPreview>(response);
      setBulkFile(file);
      setBulkPreview(preview);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "엑셀 파일을 확인하지 못했습니다.");
    } finally {
      setExcelBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const updateContractOptions = (next: ContractOptions) => {
    setContractOptions(next);
    try { localStorage.setItem(CONTRACT_OPTIONS_KEY, JSON.stringify(next)); } catch { /* 저장 실패해도 이번 업로드에는 그대로 씁니다. */ }
    if (bulkFile) void previewWorkbook(bulkFile, priceFields, next);
  };

  const updateNewCodes = (next: Record<string, string>) => {
    setNewCodes(next);
    if (bulkFile) void previewWorkbook(bulkFile, priceFields, contractOptions, next);
  };

  const applyWorkbook = async () => {
    if (!bulkFile || !bulkPreview || bulkPreview.errors.length > 0) return;
    const newCount = bulkPreview.newProducts ?? 0;
    const restoreCount = bulkPreview.restoredProducts ?? 0;
    if (!window.confirm(`${bulkPreview.affectedProducts}개 상품 가격 변경${newCount > 0 ? `, ${newCount}개 상품 신규 등록` : ""}${restoreCount > 0 ? `, 삭제된 상품 ${restoreCount}개 복원` : ""}을 적용할까요?`)) return;
    setExcelBusy(true);
    try {
      const form = new FormData();
      form.set("file", bulkFile);
      form.set("priceFields", priceFields.join(","));
      form.set("aMargin", String(contractOptions.aMargin));
      form.set("generalMargin", String(contractOptions.generalMargin));
      form.set("createMissing", String(contractOptions.createMissing));
      form.set("newCodes", JSON.stringify(newCodes));
      const response = await apiFetch("/catalog/admin/products/import-apply", { method: "POST", body: form });
      if (!response.ok) return;
      toast.success("엑셀 일괄변경을 적용하고 가격변동 이력을 기록했습니다.");
      setBulkFile(null);
      setBulkPreview(null);
      await refresh();
    } finally {
      setExcelBusy(false);
    }
  };

  // 노출순서 편집 본문: 상품 리스트의 팝업과 "상품 진열순서 설정" 전용 화면에서 함께 사용합니다.
  const sortEditorBody = (
    <>
  <div className="display-order-toolbar">
    <div className="search-field"><Search size={17} /><input value={sortQuery} onChange={(event) => setSortQuery(event.target.value)} placeholder="상품명·상품코드 검색" /></div>
    <select value={sortCategory} onChange={(event) => setSortCategory(event.target.value)} aria-label="노출순서 카테고리 필터"><option value="all">전체 카테고리</option>{data.categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select>
    <PageSizeInput value={sortPageSize} onChange={setSortPageSize} label="노출순서 페이지당 상품 수" prefix="" suffix="개씩 보기" storageKey="admin-sort" />
  </div>
  <div className="display-order-list">
    {sortPagedProducts.map((product) => {
      const globalIndex = sortItems.findIndex((item) => item.id === product.id);
      const visibleIndex = sortFilteredProducts.findIndex((item) => item.id === product.id);
      const category = data.categories.find((item) => item.id === product.categoryId);
      return (
        <article
          key={product.id}
          data-sort-id={product.id}
          className={`${draggedSortProductId === product.id ? "dragging" : ""}${dragOverSortProductId === product.id ? " drag-over" : ""}`.trim()}
        >
          <strong className="display-order-rank">{globalIndex + 1}</strong>
          {product.imageUrl ? <img src={product.imageUrl} alt="" /> : <span className="admin-image-placeholder"><Boxes size={19} /></span>}
          <div className="display-order-product"><strong>{product.name}</strong><small>{product.productCode || product.id} · {category?.name || "카테고리 미지정"}</small><small className="display-order-drag-hint">⋮⋮ 손잡이를 끌어 순서 변경</small></div>
          <div className="display-order-controls">
            <button
              type="button"
              className="display-order-handle"
              aria-label={`${product.name} 끌어서 순서 변경`}
              onPointerDown={(event) => handleSortPointerDown(event, product.id)}
              onPointerMove={handleSortPointerMove}
              onPointerUp={(event) => handleSortPointerEnd(event)}
              onPointerCancel={(event) => handleSortPointerEnd(event, true)}
            ><GripVertical size={18} /></button>
            <button type="button" onClick={() => moveSortProduct(product.id, "top")} disabled={globalIndex === 0}>맨 위</button>
            <button type="button" onClick={() => moveSortProduct(product.id, "up")} disabled={visibleIndex === 0} aria-label={`${product.name} 위로 이동`}><ArrowUp size={16} /></button>
            <button type="button" onClick={() => moveSortProduct(product.id, "down")} disabled={visibleIndex === sortFilteredProducts.length - 1} aria-label={`${product.name} 아래로 이동`}><ArrowDown size={16} /></button>
          </div>
        </article>
      );
    })}
    {sortPagedProducts.length === 0 && <div className="empty-state"><Search size={25} /><strong>조건에 맞는 상품이 없습니다.</strong></div>}
  </div>
  <div className="catalog-pagination admin-product-pagination display-order-pagination">
    <span>{sortFilteredProducts.length === 0 ? "0개" : `${(sortCurrentPage - 1) * sortPageSize + 1}–${Math.min(sortCurrentPage * sortPageSize, sortFilteredProducts.length)}개`} <small>/ 총 {sortFilteredProducts.length}개</small></span>
    <nav aria-label="노출순서 상품 페이지">
      <button type="button" onClick={() => setSortPage((value) => Math.max(1, value - 1))} disabled={sortCurrentPage === 1} aria-label="이전 페이지"><ChevronLeft size={15} /></button>
      {sortPageNumbers.map((value, index) => <Fragment key={value}>{index > 0 && sortPageNumbers[index - 1] !== value - 1 ? <span>…</span> : null}<button type="button" className={value === sortCurrentPage ? "active" : ""} onClick={() => setSortPage(value)}>{value}</button></Fragment>)}
      <button type="button" onClick={() => setSortPage((value) => Math.min(sortPageCount, value + 1))} disabled={sortCurrentPage === sortPageCount} aria-label="다음 페이지"><ChevronRight size={15} /></button>
    </nav>
  </div>
    </>
  );

  if (sortOnly) {
    return (
      <>
        <div className="admin-page-heading"><div><span>DISPLAY ORDER</span><h1>상품 진열순서 설정</h1><p>⋮⋮ 손잡이를 끌거나 맨 위·↑·↓ 버튼으로 순서를 바꾼 뒤 저장하세요. 전체 단가표와 각 카테고리에 같은 순서로 적용됩니다.</p></div></div>
        <Suspense fallback={null}><AutoDisplayOrderCard onApplied={async () => { await refresh(); setSortNeedsInit(true); }} /></Suspense>
        <section className="admin-card display-order-page">
          {sortEditorBody}
          <div className="editor-footer"><button type="button" onClick={() => setSortNeedsInit(true)} disabled={sortSaving}>변경 취소</button><button className="primary-action" type="button" onClick={() => void saveDisplayOrder()} disabled={sortSaving}><Save size={16} /> {sortSaving ? "저장 중…" : "노출순서 저장"}</button></div>
        </section>
      </>
    );
  }

  return (
    <>
      <div className="admin-page-heading"><div><span>PRODUCT MANAGEMENT</span><h1>{sortOnly ? "상품 진열순서 설정" : "상품 리스트"}</h1><p>{sortOnly ? "전체·카테고리에서 공통으로 적용되는 노출 순서를 설정합니다." : "상품은 간결하게 노출하고 사이즈별 옵션과 가격은 한 화면에서 관리합니다."}</p></div><div className="admin-heading-actions">{!sortOnly && <><button className="display-order-action" type="button" onClick={openSortManager}><ArrowUp size={17} /> 노출순서 관리</button><button className="primary-action" onClick={() => startEdit()}><PackagePlus size={17} /> 신규 상품 등록</button><button className="display-order-action excel-bulk-action" type="button" onClick={() => fileInputRef.current?.click()} disabled={excelBusy} title="공급사 단가표·발주오라 엑셀로 가격 변경·신규 등록"><Upload size={17} /> 엑셀 대량 업로드</button></>}</div></div>
      <div className="admin-stat-grid">
        <button type="button" className={`admin-stat-card has-stat-icon featured ${statusFilter === "all" ? "selected" : ""}`} onClick={() => showProductStatus("all")}><div><span>등록 상품</span><strong>{(data.catalogTotals?.productCount ?? data.products.length).toLocaleString("ko-KR")}</strong><small>전체 상품 DB와 동일한 원본</small></div><Icon3D name="package" tone="page" className="stat-card-3d" /></button>
        <button type="button" className={`admin-stat-card has-stat-icon ${statusFilter === "visible" ? "selected" : ""}`} onClick={() => showProductStatus("visible")}><div><span>노출 상품</span><strong>{(data.catalogTotals?.visibleProductCount ?? data.products.filter((item) => item.isVisible).length).toLocaleString("ko-KR")}</strong><small>공개 단가표 상품 보기</small></div><Icon3D name="eyes" tone="blue" className="stat-card-3d" /></button>
        <button type="button" className={`admin-stat-card has-stat-icon ${statusFilter === "soldout" ? "selected" : ""}`} onClick={() => showProductStatus("soldout")}><div><span>품절 상품·옵션</span><strong>{(data.catalogTotals?.soldOutProductCount ?? (data.products.filter((item) => item.isSoldOut).length + data.products.reduce((total, item) => total + (item.options?.filter((option) => option.isSoldOut).length ?? 0), 0))).toLocaleString("ko-KR")}</strong><small>{hydrating ? "전체 상품 목록 준비 중…" : "판매 중지 상품 보기"}</small></div><Icon3D name="cross-mark" tone="rose" className="stat-card-3d" /></button>
        <Link className="admin-stat-card has-stat-icon" to="/admin/history"><div><span>최근 가격변동</span><strong>{(data.priceHistoryCount ?? data.priceHistory.length).toLocaleString("ko-KR")}</strong><small>변경 이력 바로가기</small></div><Icon3D name="mantelpiece-clock" tone="slate" className="stat-card-3d" /></Link>
      </div>
      <section className="admin-card">
        <div className="excel-sync-panel">
          <div>
            <span className="excel-icon"><FileSpreadsheet size={21} /></span>
            <div><strong>발주오라형 엑셀 상품 관리</strong><small>발주오라 상품리스트 엑셀을 올리면 가격·품절·노출이 반영되고 새 상품은 등록돼요(가격 변경은 가격변동 이력에 기록).</small>
              {/* 콤팩트(2026-12-05): 긴 설명은 접어 두고 엑셀 종류별로 나눠 보여 줌(내용은 그대로) */}
              <details className="excel-sync-more"><summary>엑셀 종류별 쓰는 법</summary><ul>
                <li><b>일괄변경 양식</b> — 받은 파일에서 원가(매입원가)·수강생 단가·기본가(일반공급가) 칸을 고쳐 올리면 고친 칸만 한 번에 바뀌어요. 상품을 체크하면 아래 선택 막대 "엑셀로 가격 바꾸기"로 체크한 상품만 받을 수 있어요.</li>
                <li><b>단가관리(danga-admin) "엑셀 일괄변경" 파일</b> — 그대로 올리면 매입원가·수강생 단가(단가관리의 황금농부 수강생 그룹 공급가)·공급가를 골라 한 번에 바꿔요.</li>
                <li><b>공급사 "단가표" 엑셀</b> — "엑셀 대량 업로드"로 올리면 공급가(A급단가가 있으면 A급단가)를 원가로 넣고, 미리보기에서 입력한 마진(기본 수강생 단가 10%·일반공급가 20%) 이상으로 끝자리 00원에 맞춰 계산해요. 없는 상품은 새로 등록해요.</li>
              </ul></details></div>
          </div>
          <div className="excel-actions">
            <button type="button" className="selected-excel-action" title="체크한 상품을 발주오라 대량상품등록 양식으로 받습니다" onClick={() => void downloadSelectedWorkbook()} disabled={excelBusy || selectedProductIds.size === 0}><Download size={15} /> 선택 상품 {selectedProductIds.size > 0 ? `(${selectedProductIds.size})` : ""} 다운로드</button>
            <button onClick={() => void downloadWorkbook("list")} disabled={excelBusy}><Download size={15} /> 상품 리스트</button>
            <button onClick={() => void downloadWorkbook("bulk")} disabled={excelBusy} title="전체 상품을 일괄변경 양식으로 받습니다(체크한 상품만은 선택 막대 '엑셀로 가격 바꾸기')"><FileSpreadsheet size={15} /> 일괄변경 양식</button>
            <button className="excel-upload-action" onClick={() => fileInputRef.current?.click()} disabled={excelBusy}><Upload size={15} /> 엑셀 업로드</button>
            <input ref={fileInputRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) { setNewCodes({}); void previewWorkbook(file, priceFields, contractOptions, {}); } }} />
          </div>
        </div>
        <div className="admin-toolbar product-filter-toolbar">
          <div className="search-field"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상품명·상품코드 검색" /></div>
          <select value={shippingFilter} onChange={(event) => { setShippingFilter(event.target.value as "all" | ShippingType); setCategoryFilter("all"); }}><option value="all">전체 배송</option><option value="domestic">국내배송</option><option value="overseas">해외배송</option></select>
          <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="카테고리"><option value="all">전체 카테고리</option>{categoryTreeOptions(categoryTree, data.categories, shippingFilter, shippingFilter === "all" ? undefined : linkedRoots[shippingFilter]).map((option) => <option value={option.id} key={option.id} title={option.path}>{option.label}</option>)}</select>
          <select className="admin-month-filter" value={month} onChange={(event) => setMonth(event.target.value)}><option value="all">전체 판매월</option>{Array.from({ length: 12 }, (_, index) => index + 1).map((value) => <option key={value} value={String(value)}>{value}월 상품</option>)}</select>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as ProductStatusFilter)}><option value="all">전체 상태</option><option value="selling">판매중 상품</option><option value="soldout">품절 상품</option><option value="visible">노출 상품</option><option value="hidden">숨김(미노출) 상품</option><option value="seasonended">시즌종료 상품</option></select>
          <select className="product-sort-select" value={productSort} onChange={(event) => changeProductSort(event.target.value as "baljuora" | "display")} aria-label="목록 순서" title="발주오라 순서 = 발주오라 상품 리스트처럼 최근 등록한 상품이 위(줄 앞 번호가 큰 순서)"><option value="baljuora">발주오라 순서(최근 등록순)</option><option value="display">노출순서</option></select>
          <PageSizeInput value={pageSize} onChange={setPageSize} label="페이지당 상품 수" suffix="개씩 보기" storageKey="admin-products" />
          <button type="button" className="filter-reset" onClick={() => { setQuery(""); setShippingFilter("all"); setCategoryFilter("all"); setMonth("all"); setStatusFilter("all"); }}>초기화</button>
          <span>총 {(data.isPartial ? data.catalogTotals?.productCount ?? products.length : products.length).toLocaleString("ko-KR")}개{hydrating ? " · 전체 목록 준비 중" : ""}</span>
        </div>
        <div className="bulk-select-row">
          <label className="bulk-select-all"><input type="checkbox" checked={allFilteredSelected} ref={(element) => { if (element) element.indeterminate = !allFilteredSelected && filteredProductIds.some((id) => selectedProductIds.has(id)); }} onChange={toggleAllFiltered} disabled={filteredProductIds.length === 0} /> 검색 결과 전체 선택 <b>{filteredProductIds.length.toLocaleString("ko-KR")}개</b></label>
        </div>
        {/* 선택 바가 마지막 줄을 가리지 않게 바 아래 빈칸(2026-12-06: 예전 .admin-content:has(.bulk-selection-bar) 규칙 대신) */}
        {selectedProductIds.size > 0 && !bulkEditOpen && <div className="bulk-selection-spacer" aria-hidden="true" />}
        {selectedProductIds.size > 0 && !bulkEditOpen && <div className="bulk-selection-bar" role="region" aria-label="선택한 상품 일괄 작업">
          <div className="bulk-bar-head">
            <strong className="bulk-bar-count"><b>{selectedProductIds.size.toLocaleString("ko-KR")}</b>개 선택됨</strong>
            <button type="button" className="bulk-bar-clear" onClick={() => setSelectedProductIds(new Set())} disabled={quickBusy}>선택 해제</button>
            <div className="bulk-main-actions">{groupTools.ready && <button type="button" className="bulk-group-action" onClick={() => setGroupSelectionOpen(true)} disabled={quickBusy} title="고른 상품을 공개 단가표에서 카드 하나의 옵션으로 묶습니다"><Layers size={15} /> 옵션 묶기</button>}<button type="button" className="bulk-delete" onClick={() => void bulkDelete()} disabled={quickBusy}><Trash2 size={15} /> 선택 삭제</button><button type="button" className="primary-action" onClick={() => setBulkEditOpen("all")} disabled={quickBusy}><Pencil size={15} /> 상세 일괄 변경</button></div>
          </div>
          <div className="bulk-quick-actions" role="group" aria-label="빠른 변경">
            <span className="bulk-quick-label">빠른 변경</span>
            <div className="bulk-quick-group is-status">
              <button type="button" disabled={quickBusy} onClick={() => void quickBulkUpdate({ isSoldOut: false, isSeasonEnded: false }, "판매중")}>판매중</button>
              <button type="button" disabled={quickBusy} onClick={() => void quickBulkUpdate({ isSoldOut: true, isSeasonEnded: false }, "품절")}>품절</button>
              <button type="button" disabled={quickBusy} onClick={() => void quickBulkUpdate({ isSoldOut: false, isSeasonEnded: true }, "시즌종료")}>시즌종료</button>
              <button type="button" disabled={quickBusy} onClick={() => void quickBulkUpdate({ isVisible: true }, "노출")}>노출</button>
              <button type="button" disabled={quickBusy} onClick={() => void quickBulkUpdate({ isVisible: false }, "숨김")}>숨김</button>
            </div>
            <div className="bulk-quick-group is-more">
              <button type="button" className="bulk-season-quick" disabled={quickBusy} onClick={() => setBulkEditOpen("seasonInfo")}><CalendarDays size={15} /> 제철 월·상품 안내</button>
              <button type="button" className="bulk-price-quick" disabled={quickBusy} onClick={() => setBulkEditOpen("pricing")} title="원가 기준: 수강생 단가 = 원가 +10% · 일반공급가 = 원가 +20% (10원 단위 올림)"><BadgePercent size={15} /> 원가 기준 가격</button>
              <button type="button" className="bulk-excel-quick" disabled={quickBusy || excelBusy} onClick={() => setPriceExcelOpen(true)} title="체크한 상품만 엑셀(일괄변경 양식)로 받아 원가·수강생 단가·기본가를 고친 뒤 올리면 세 가격이 한 번에 바뀝니다"><FileSpreadsheet size={15} /> 엑셀로 가격 바꾸기</button>
            </div>
          </div>
        </div>}
        <div className="admin-table-wrap product-admin-table-wrap" id="admin-product-list"><table className="admin-table product-admin-table"><thead><tr><th className="product-select-column">{baljuoraSorted && <span className="product-no-head" title="발주오라 번호: 발주오라 상품 리스트 줄 앞 숫자와 같아요(지금 목록에서 최근 등록한 상품이 가장 큰 번호)">No.</span>}<label className="product-select-control"><input type="checkbox" ref={(element) => { if (element) element.indeterminate = selectedOnCurrentPage > 0 && !allCurrentPageSelected; }} checked={allCurrentPageSelected} onChange={toggleCurrentPageSelection} aria-label="현재 페이지 상품 전체 선택" /><span>선택</span></label></th><th>상품정보</th><th>노출순서</th><th>배송/카테고리</th><th>판매기간</th><th>매입처</th><th>원가</th><th>수강생 단가</th><th>일반공급가</th><th>판매가</th><th>마진(1개)</th><th>상태</th><th>관리</th></tr></thead><tbody>
          {pagedProducts.map((product) => {
            const options = product.options ?? [];
            const representativeOption = options.length > 0
              ? options.reduce((lowest, option) => effectiveAPrice(option.aPrice, option.generalPrice) < effectiveAPrice(lowest.aPrice, lowest.generalPrice) ? option : lowest, options[0])
              : null;
            const minimumAPrice = lowestProductAPrice(product);
            const minimumGeneralPrice = lowestProductGeneralPrice(product);
            const category = data.categories.find((item) => item.id === product.categoryId);
            // 공개 단가표와 같은 규칙으로 판매 상태를 정하고, 품절·시즌 종료는 분홍색 그라데이션 행으로 보여 줍니다.
            const rowStatus = supplyStatus(product, seasonApplies(product, category), currentMonth);
            const costPrice = representativeOption?.costPrice ?? product.costPrice ?? 0;
            const margin = marginRate(minimumAPrice, costPrice);
            const marginWon = marginAmount(minimumAPrice, costPrice);
            const expanded = expandedProductId === product.id;
            // 옵션 단가 패널: PC는 표 아래 펼침 행, 모바일은 옵션 버튼 바로 아래에 같은 내용을 보여줍니다.
            const optionPanel = expanded && options.length > 0 ? (
              <div className="admin-option-panel">
                        <div className="admin-option-panel-heading"><div><span>OPTION PRICE</span><strong>{product.name} 옵션 단가</strong></div><small>옵션별 원가와 수강생 단가 마진을 한눈에 확인할 수 있습니다.</small></div>
                        <div className="admin-option-list">
                          {options.map((option) => {
                            const optionMargin = marginRate(effectiveAPrice(option.aPrice, option.generalPrice), option.costPrice);
                            return <article key={option.id}>{product.imageUrl ? <img src={product.imageUrl} alt="" /> : <span className="admin-image-placeholder"><Boxes size={18} /></span>}<div className="admin-option-name"><strong>{option.name}</strong><small>{product.name}</small></div><div><span>원가</span><b className="cost-price">{formatPrice(option.costPrice ?? 0)}</b></div><div><span>수강생 단가</span><b className="admin-a-price">{formatPrice(effectiveAPrice(option.aPrice, option.generalPrice))}</b></div><div><span>일반공급가</span><b className="admin-general-price">{formatPrice(option.generalPrice)}</b></div><div><span>판매가</span><b className="admin-sale-price">{option.salePriceMode === "fixed" ? option.salePrice === null ? "미설정" : formatPrice(option.salePrice) : "자율"}</b></div><div><span>마진율</span><em className="prominent">{optionMargin !== null ? `${Math.round(optionMargin)}%` : "-"}</em></div><div><span>상태</span><b className={option.isSoldOut ? "admin-option-sold-out" : ""}>{option.isSoldOut ? "품절" : "판매중"}</b></div></article>;
                          })}
                        </div>
                      </div>
            ) : null;
            return (
              <Fragment key={product.id}>
                <tr className={`${expanded ? "expanded " : ""}${rowStatus !== "on_sale" ? `is-unavailable is-${rowStatus}` : ""}`.trim()}>
                  <td className="product-select-cell" data-label="선택">{baljuoraNumber.has(product.id) && <span className="product-no" title="발주오라 번호(발주오라 상품 리스트 줄 앞 숫자와 같음)" aria-label={`발주오라 번호 ${baljuoraNumber.get(product.id)}`}>{baljuoraNumber.get(product.id)}</span>}<label className="product-select-control"><input type="checkbox" checked={selectedProductIds.has(product.id)} onChange={() => toggleProductSelection(product.id)} aria-label={`${product.name} 선택`} /><span>선택</span></label></td>
                  <td className="admin-product-primary"><div className="admin-product-cell">{product.imageUrl ? <img src={product.imageUrl} alt="" /> : <span className="admin-image-placeholder"><Boxes size={24} aria-hidden="true" /></span>}<div className="admin-product-copy"><strong>{product.name}</strong><small>{product.productCode || product.id} · {product.origin || "-"}</small><GroupTag membership={groupTools.memberships[product.id]} auto={groupTools.auto[product.id]} excluded={groupTools.excluded.has(product.id)} />{options.length > 0 && <button type="button" className="admin-option-toggle" onClick={() => setExpandedProductId(expanded ? null : product.id)} aria-expanded={expanded}>{expanded ? "옵션 접기" : `옵션 ${options.length}개 보기`} <ChevronRight size={14} /></button>}</div></div>{optionPanel && <div className="admin-inline-options">{optionPanel}</div>}</td>
                  <td data-label="노출순서"><strong className="display-order-number">{productOrderMap.get(product.id) ?? "-"}</strong></td>
                  <td data-label="배송·카테고리"><strong>{product.shippingType === "domestic" ? "국내배송" : "해외배송"}</strong><small>{category?.name || "-"}</small>{(() => {
                    // 함께 넣은 카테고리(대표 카테고리 말고): '+N 카테고리'에 마우스를 올리면(휴대폰은 누르면) 경로
                    const extra = extraCategoryPaths(categoryTree, product).filter((path) => path !== category?.name);
                    return extra.length > 0 ? <small className="product-category-more" title={extra.join("\n")} onClick={() => toast.info(extra.join(" · "))}>+{extra.length} 카테고리</small> : null;
                  })()}</td>
                  <td data-label="판매기간"><strong>{seasonApplies(product, category) ? product.isAlwaysOnSale ? "상시 판매" : `${product.saleStartMonth || "-"}월 ~ ${product.saleEndMonth || "-"}월` : "상시"}</strong><small>{seasonApplies(product, category) ? product.isAlwaysOnSale ? "연중 판매" : "월별 제철상품" : "제철 월 미지정"}</small></td>
                  <td data-label="매입처"><strong>{product.supplierName || "미지정"}</strong></td>
                  <td data-label="원가"><b className="cost-price">{formatPrice(costPrice)}</b></td>
                  <td data-label="수강생 단가"><b className="admin-a-price">{formatPrice(minimumAPrice)}</b><small>{options.length > 0 ? "옵션 최저 수강생 단가" : "기본 수강생 단가"}</small></td>
                  <td data-label="일반공급가"><b className="admin-general-price">{formatPrice(minimumGeneralPrice)}</b><small>{options.length > 0 ? "옵션 최저가" : "기본가"}</small></td>
                  <td data-label="판매가"><b className="admin-sale-price">{product.salePriceMode === "fixed" ? product.salePrice === null ? "미설정" : formatPrice(product.salePrice) : "자율"}</b><small>{product.salePriceMode === "fixed" ? "지정 판매가" : "판매자 자율"}</small></td>
                  <td data-label="마진(1개)">{margin !== null && marginWon !== null ? <div className="margin-cell"><strong className="margin-rate prominent">{Math.round(margin)}%</strong><span className={`margin-amount ${marginWon < 0 ? "negative" : ""}`}>개당 {formatSignedPrice(marginWon)}</span></div> : <small>계산 대기</small>}</td>
                  <td data-label="상태"><span className={`status-pill ${product.isVisible ? "active" : ""}`}>{product.isVisible ? "노출" : "숨김"}</span><span className={`status-pill ${rowStatus !== "on_sale" ? "danger" : ""}`}>{rowStatus === "season_ended" ? "시즌종료" : SUPPLY_STATUS_LABELS[rowStatus]}</span></td>
                  <td data-label="관리"><div className="row-actions product-row-actions"><button type="button" onClick={() => startEdit(product)}><Pencil size={15} /> 수정</button><button type="button" className="copy-action" onClick={() => startCopy(product)} aria-label={`${product.name} 복사`}><Copy size={15} /> 복사</button><button type="button" className="danger" onClick={() => void remove(product)} aria-label={`${product.name} 삭제`}><Trash2 size={15} /> 삭제</button></div></td>
                </tr>
                {expanded && options.length > 0 && (
                  <tr className="admin-option-detail-row">
                    <td colSpan={13}>
                      {optionPanel}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody></table>{products.length === 0 && <div className="empty-state"><Boxes size={28} /><strong>조건에 맞는 상품이 없습니다.</strong><span>다른 요약 카드나 전체 상태를 선택해 주세요.</span></div>}</div>
        <div className="catalog-pagination admin-product-pagination">
          <span>{products.length === 0 ? "0개" : `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, products.length)}개`} <small>/ 총 {products.length}개</small></span>
          <nav aria-label="상품 목록 페이지">
            <button type="button" onClick={() => setPage(1)} disabled={currentPage === 1} aria-label="첫 페이지"><ChevronsLeft size={15} /></button>
            <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1} aria-label="이전 페이지"><ChevronLeft size={15} /></button>
            {pageNumbers.map((value, index) => <Fragment key={value}>{index > 0 && pageNumbers[index - 1] !== value - 1 ? <span>…</span> : null}<button type="button" className={value === currentPage ? "active" : ""} onClick={() => setPage(value)}>{value}</button></Fragment>)}
            <button type="button" onClick={() => setPage((value) => Math.min(pageCount, value + 1))} disabled={currentPage === pageCount} aria-label="다음 페이지"><ChevronRight size={15} /></button>
            <button type="button" onClick={() => setPage(pageCount)} disabled={currentPage === pageCount} aria-label="마지막 페이지"><ChevronsRight size={15} /></button>
          
          </nav>
        </div>
      </section>
      {sortOpen && !sortOnly && (
        <div className="editor-overlay" role="presentation" onMouseDown={() => setSortOpen(false)}>
          <section className="display-order-modal" role="dialog" aria-modal="true" aria-labelledby="display-order-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="editor-header">
              <div><span>DISPLAY ORDER</span><h2 id="display-order-title">상품 노출순서 관리</h2><p>저장한 순서는 전체 단가표와 각 카테고리 목록에 동일하게 적용됩니다.</p></div>
              <button type="button" onClick={() => setSortOpen(false)} aria-label="노출순서 관리 닫기"><X size={21} /></button>
            </div>
            {sortEditorBody}
            <div className="editor-footer"><button type="button" onClick={() => setSortOpen(false)}>취소</button><button className="primary-action" type="button" onClick={() => void saveDisplayOrder()} disabled={sortSaving}><Save size={16} /> {sortSaving ? "저장 중…" : "노출순서 저장"}</button></div>
          </section>
        </div>
      )}
      {editing && <div className="editor-overlay"><form className="editor-panel" onSubmit={save}><div className="editor-header"><div><span>PRODUCT EDITOR</span><h2>{editing.id ? "상품 수정" : copySource ? "상품 복사 등록" : "신규 상품 등록"}</h2></div><button type="button" onClick={closeEditor} disabled={saving} aria-label="닫기"><X size={21} /></button></div><div className="editor-grid">
        {(() => {
          // 판매 상태·공개 노출은 맨 위에서 바로 고릅니다. 시즌종료를 고르면 공개 단가표에 "시즌 종료"(분홍색 행)로 보입니다.
          const current: SupplyStatus = editing.isSoldOut ? "sold_out" : editing.isSeasonEnded ? "season_ended" : "on_sale";
          const autoSeasonEnded = current === "on_sale" && supplyStatus({ ...editing, isSoldOut: false, isSeasonEnded: false }, seasonApplies(editing, editingCategory), seoulCurrentMonth()) === "season_ended";
          const pick = (value: SupplyStatus) => setEditing({ ...editing, isSoldOut: value === "sold_out", isSeasonEnded: value === "season_ended" });
          return (
            <div className="full editor-status-panel">
              <div className="editor-status-group">
                <span>판매 상태</span>
                <div className="editor-status-options" role="radiogroup" aria-label="판매 상태">
                  {(["on_sale", "sold_out", "season_ended"] as const).map((value) => (
                    <label key={value} className={`editor-status-option is-${value}${current === value ? " active" : ""}`}>
                      <input type="radio" name="product-sale-status" checked={current === value} onChange={() => pick(value)} />
                      {value === "season_ended" ? "시즌종료" : SUPPLY_STATUS_LABELS[value]}
                    </label>
                  ))}
                </div>
                <small>{current === "sold_out" ? "공개 단가표·관리자 리스트에 분홍색 행 + 품절로 보이고, 품절이슈 메뉴에 올라갑니다." : current === "season_ended" ? "판매기간과 상관없이 공개 단가표·관리자 리스트에 분홍색 행 + 시즌 종료로 보입니다." : autoSeasonEnded ? "판매중으로 저장해도 이번 달이 판매기간 밖이라 공개 화면에는 시즌 종료(분홍색 행)로 보입니다." : "흰색 행 · 판매중으로 보입니다."}</small>
              </div>
              <label className={`editor-visible-toggle${editing.isVisible ? " active" : ""}`}>
                <input type="checkbox" checked={editing.isVisible} onChange={(event) => setEditing({ ...editing, isVisible: event.target.checked })} />
                <span><b>공개 노출</b><small>{editing.isVisible ? "공개 단가표에 보입니다." : "숨김 · 공개 단가표에 보이지 않습니다."}</small></span>
              </label>
              <p className="editor-status-sync">
                발주오라 동기화: <b>판매 상태</b>(품절·시즌종료) → 발주오라 <b>품절</b>, <b>공개 노출</b> → 발주오라 <b>도매몰 노출</b>로 맞춰져요.
                {editingBaljuora && typeof editingBaljuora.isSoldOut === "boolean" && typeof editingBaljuora.isVisible === "boolean" && <> 마지막으로 읽은 발주오라: <b>{editingBaljuora.isSoldOut ? "품절" : "판매중"}</b> · <b>{editingBaljuora.isVisible ? "도매몰 노출" : "도매몰 숨김"}</b></>}
              </p>
            </div>
          );
        })()}
        {copySource && !editing.id && <div className="full editor-copy-notice"><Copy size={16} /><div><strong>‘{copySource.name}’ 상품을 그대로 복사했습니다.</strong><span>상품코드는 중복될 수 없어 {editing.productCode ? <>“{editing.productCode}”로 바꿔 두었습니다</> : "비워 두었습니다"}. 발주오라 상품코드와 맞게 확인한 뒤 저장하면 새 상품으로 등록됩니다{copySource.productCode ? ` (원본 코드 ${copySource.productCode})` : ""}.</span></div></div>}
        <label>상품코드<input value={editing.productCode} onChange={(event) => setEditing({ ...editing, productCode: event.target.value })} placeholder="예: ass00057 (필수)" required={!editing.id} /></label>
        <label className="full">상품명<input value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} required /></label>
        <label>배송유형<select value={editing.shippingType} onChange={(event) => { const shippingType = event.target.value as ShippingType; const category = data.categories.find((item) => item.shippingType === shippingType); const health = isHealthCategory(category); setEditing({ ...editing, shippingType, categoryId: category?.id || "", shippingPolicyId: null, salePriceMode: health ? "fixed" : editing.salePriceMode, options: editing.options.map((option) => ({ ...option, salePriceMode: health ? "fixed" : option.salePriceMode })) }); }}><option value="domestic">국내배송</option><option value="overseas">해외배송</option></select></label>
        <label>카테고리<select value={editing.categoryId} onChange={(event) => { const category = data.categories.find((item) => item.id === event.target.value); const health = isHealthCategory(category); setEditing({ ...editing, categoryId: event.target.value, salePriceMode: health ? "fixed" : editing.salePriceMode, options: editing.options.map((option) => ({ ...option, salePriceMode: health ? "fixed" : option.salePriceMode })) }); }} required>{data.categories.filter((item) => item.shippingType === editing.shippingType).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <ProductCategoryLinksField
          tree={categoryTree}
          primaryId={editing.categoryId}
          chips={linkChips && linkChips.key === (editing.id || "new") ? linkChips.chips : []}
          onChange={(next) => setLinkChips({ key: editing.id || "new", chips: next, touched: true })}
          ready={data.categoryLinksReady === true}
        />
        {(() => {
          // 가격 칸(2026-11-23 관리자 요청): 원가 → 수강생 단가 → 일반공급가를 위에서 아래로 두고,
          // 수강생 단가·일반공급가 모두 원가 기준 마진(%·개당 금액)을 바로 옆에 보여 줍니다.
          const setPrice = (key: "costPrice" | "aPrice" | "generalPrice", value: number) => setEditing({ ...editing, ...(key === "costPrice" ? { costPrice: value } : key === "aPrice" ? { aPrice: value } : { generalPrice: value }) });
          // 원가 기준 자동 가격(2026-11-30 관리자 요청 "10%·20% 버튼 — 원가 기준 10% = 수강생 단가, 20% = 일반공급가"): 10원 단위 올림
          const canMarkup = editing.costPrice > 0;
          const applyMarkup = (key: "aPrice" | "generalPrice") => {
            const price = costMarkupPrice(editing.costPrice, DEFAULT_MARKUP[key]);
            if (price !== null) setPrice(key, price);
          };
          const applyBothMarkups = () => {
            const aPrice = costMarkupPrice(editing.costPrice, DEFAULT_MARKUP.aPrice);
            const generalPrice = costMarkupPrice(editing.costPrice, DEFAULT_MARKUP.generalPrice);
            if (aPrice !== null && generalPrice !== null) setEditing({ ...editing, aPrice, generalPrice });
          };
          const rows = [
            { key: "costPrice", label: "원가", value: editing.costPrice },
            { key: "aPrice", label: "수강생 단가", value: editing.aPrice },
            { key: "generalPrice", label: "일반공급가", value: editing.generalPrice }
          ] as const;
          // 발주오라 값(2026-11-23): 원가 ↔ 매입원가, 수강생 단가 ↔ 황금농부 수강생 개별공급가, 일반공급가 ↔ 공급가.
          // 입력 중인 값과 바로 비교해 같음/다름을 보여 줍니다. 다름 = 저장 후 동기화 화면 '보낼 변경'에 올라오는 칸.
          const baljuora = editing.id && baljuoraPrices?.productId === editing.id ? baljuoraPrices.data : null;
          const cells = baljuora?.linked ? baljuoraPriceCells(editing, baljuora) : null;
          const differs = cells ? rows.filter((row) => cells[row.key].status === "diff").map((row) => row.label) : [];
          const statusText = { same: "같음", diff: "다름", unknown: "못 읽음", none: "" } as const;
          return (
            <div className={`full editor-price-block${cells ? " has-baljuora" : ""}`} role="group" aria-labelledby="editor-price-title">
              <div className="editor-price-head"><strong id="editor-price-title">가격</strong><small>원가를 기준으로 수강생 단가·일반공급가 마진이 자동 계산됩니다.</small><button type="button" className="editor-price-auto" onClick={applyBothMarkups} disabled={!canMarkup} title={canMarkup ? "원가 기준: 수강생 단가 = 원가 +10% · 일반공급가 = 원가 +20% (10원 단위 올림)" : "원가를 먼저 넣어 주세요"}>원가 기준 한 번에 · 수강생 +{DEFAULT_MARKUP.aPrice}% · 일반 +{DEFAULT_MARKUP.generalPrice}%</button>{cells && baljuora && <span className="editor-price-bj-head" title="발주오라 값은 서버가 발주오라를 다시 읽지 않고, 마지막 ‘발주오라와 비교’·동기화 때 읽은 값입니다.">발주오라 값 · {baljuora.syncedAt ? `${formatDateTime(baljuora.syncedAt)} 비교·동기화 기준` : "마지막 비교 기준"}</span>}</div>
              {rows.map((row) => {
                const amount = row.key === "costPrice" ? null : marginAmount(row.value, editing.costPrice);
                // 원가보다 낮게 받으면 마이너스 마진을 그대로(빨간색) 보여 줍니다.
                const rate = amount === null ? null : (amount / row.value) * 100;
                const markup = row.key === "costPrice" ? null : markupPercentOf(row.value, editing.costPrice);
                const inputId = `editor-price-${row.key}`;
                return (
                  <div key={row.key} className={`editor-price-row is-${row.key}`}>
                    <label className="editor-price-label" htmlFor={inputId}>{row.label}</label>
                    <span className="editor-price-field">
                      <span className="editor-price-input"><input id={inputId} type="number" min="0" inputMode="numeric" value={row.value} onChange={(event) => setPrice(row.key, Number(event.target.value))} required /><em>원</em></span>
                      {row.key !== "costPrice" && (
                        <button type="button" className="editor-price-quick" onClick={() => applyMarkup(row.key)} disabled={!canMarkup} title={canMarkup ? `원가 ${formatPrice(editing.costPrice)} +${DEFAULT_MARKUP[row.key]}% = ${formatPrice(costMarkupPrice(editing.costPrice, DEFAULT_MARKUP[row.key]) ?? 0)}(10원 단위 올림)` : "원가를 먼저 넣어 주세요"} aria-label={`${row.label}를 원가 +${DEFAULT_MARKUP[row.key]}%로`}>원가 +{DEFAULT_MARKUP[row.key]}%</button>
                      )}
                    </span>
                    {row.key === "costPrice"
                      ? <span className="editor-price-margin is-base">마진 계산 기준</span>
                      : <span className={`editor-price-margin${amount !== null && amount < 0 ? " is-negative" : ""}${amount === null ? " is-empty" : ""}`}>{amount === null || rate === null ? "원가를 넣으면 마진이 보여요" : <><b>{rate.toFixed(1)}%</b> 마진{markup !== null ? <> · 원가 {markup >= 0 ? "+" : ""}{markup.toFixed(1)}%</> : null} · 개당 {formatSignedPrice(amount)}</>}</span>}
                    {cells && (() => {
                      const cell = cells[row.key];
                      return (
                        <span className={`editor-price-bj is-${cell.status}`}>
                          <span className="editor-price-bj-caption">발주오라 {cell.caption}</span>
                          <span className="editor-price-bj-value">{cell.value !== null ? <b>{formatPrice(cell.value)}</b> : <em>{cell.note}</em>}{cell.value !== null && cell.note && <em>{cell.note}</em>}</span>
                          {cell.status !== "none" && <span className="editor-price-bj-status">{statusText[cell.status]}</span>}
                        </span>
                      );
                    })()}
                  </div>
                );
              })}
              {baljuora && !baljuora.linked && <p className="editor-price-bj-foot is-muted">발주오라와 아직 연결되지 않은 상품이에요. <b>발주오라 동기화</b> 메뉴에서 ‘발주오라와 비교’를 하면 상품코드로 연결되고, 여기에 발주오라 가격이 보여요.</p>}
              {cells && baljuora && isLegacyBaljuoraRecord(baljuora) && <p className="editor-price-bj-foot is-muted">발주오라 값이 예전 비교 기록이라 매입원가·황금농부 수강생 값을 읽지 못했어요. 이 상품을 <b>발주오라 동기화</b>로 보내거나 <b>발주오라 상품 불러오기(비교)</b>를 다시 하면 실제 값으로 바뀌어요.</p>}
              {cells && differs.length > 0 && <p className="editor-price-bj-foot is-diff"><b>{differs.join(" · ")}</b>가 발주오라와 달라요. 저장한 뒤 <b>발주오라 동기화 → 보낼 변경</b>에서 보내면 두고도매몰 가격도 같이 바뀌어요.</p>}
            </div>
          );
        })()}
        <label>판매가 정책<select value={editingHealthProduct ? "fixed" : editing.salePriceMode} disabled={editingHealthProduct} onChange={(event) => setEditing({ ...editing, salePriceMode: event.target.value as "autonomous" | "fixed" })}><option value="autonomous">자율 판매가</option><option value="fixed">지정 판매가</option></select><small>{editingHealthProduct ? "건강식품은 지정 판매가만 사용할 수 있습니다." : "판매자가 자유롭게 정하거나 지정가를 안내할 수 있습니다."}</small></label>
        <label>지정 판매가<input type="number" min="0" value={editing.salePrice ?? ""} disabled={(editingHealthProduct ? "fixed" : editing.salePriceMode) !== "fixed"} onChange={(event) => setEditing({ ...editing, salePrice: event.target.value ? Number(event.target.value) : null })} placeholder="지정 판매가 입력" /></label>
          <label>판매 시작월<select value={editing.isAlwaysOnSale ? "always" : editing.saleStartMonth ?? ""} onChange={(event) => event.target.value === "always" ? setEditing({ ...editing, isAlwaysOnSale: true, saleStartMonth: null, saleEndMonth: null }) : setEditing({ ...editing, isAlwaysOnSale: false, saleStartMonth: event.target.value ? Number(event.target.value) : null })}><option value="">미설정</option><option value="always">상시 판매</option>{Array.from({ length: 12 }, (_, index) => index + 1).map((month) => <option key={month} value={month}>{month}월</option>)}</select><small>상시 판매를 선택하면 종료월은 사용할 수 없습니다.</small></label>
          <label>판매 종료월<select value={editing.saleEndMonth ?? ""} disabled={editing.isAlwaysOnSale} onChange={(event) => setEditing({ ...editing, saleEndMonth: event.target.value ? Number(event.target.value) : null })}><option value="">{editing.isAlwaysOnSale ? "상시 판매 (선택 불가)" : "미설정"}</option>{Array.from({ length: 12 }, (_, index) => index + 1).map((month) => <option key={month} value={month}>{month}월</option>)}</select></label>
        <label className="full">상품 이미지<input value={editing.imageUrl} onChange={(event) => setEditing({ ...editing, imageUrl: event.target.value })} placeholder="https://... 또는 아래 업로드" /><span className="image-upload-row"><button type="button" onClick={() => imageInputRef.current?.click()} disabled={imageBusy}><Upload size={14} /> {imageBusy ? "업로드 중…" : "JPEG/PNG 업로드"}</button><input ref={imageInputRef} type="file" accept="image/jpeg,image/png" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadProductImage(file); }} /></span>{editing.imageUrl ? <ProductImagePreview url={editing.imageUrl} onClear={() => setEditing({ ...editing, imageUrl: "" })} /> : <small className="product-image-empty">이미지를 올리거나 주소를 넣으면 여기에서 미리 볼 수 있습니다.</small>}</label>
        <label>공급사(매입처)<select value={editing.supplierName} onChange={(event) => setEditing({ ...editing, supplierName: event.target.value })}><option value="">미지정</option>{editing.supplierName && !suppliers.some((supplier) => supplier.name === editing.supplierName) && <option value={editing.supplierName}>{editing.supplierName} (기존 입력)</option>}{suppliers.filter((supplier) => supplier.isActive).map((supplier) => <option value={supplier.name} key={supplier.id}>{supplier.name}</option>)}</select><small>공급사 관리에서 등록한 공급사를 고르면, 그 공급사가 공급사 센터에서 이 상품을 보고 변경을 요청할 수 있어요.</small></label>
        <label>원산지<input value={editing.origin} list="product-origin-suggestions" onChange={(event) => setEditing({ ...editing, origin: event.target.value })} placeholder="예: 국내산 경북" /><datalist id="product-origin-suggestions">{ORIGIN_SUGGESTIONS.map((option) => <option key={option} value={option} />)}</datalist><small className="editor-field-hint">발주오라 형식: 국내산 경북 · 수입산 중국 · 원양산 · 상세설명 참조{editingBaljuora?.extra?.originText !== undefined && (editingBaljuora.extra.originText ?? "") !== editing.origin.trim() ? ` · 발주오라: ${editingBaljuora.extra.originText || "비어 있음"}` : ""}</small></label>
        <label>배송 정책<select value={editing.shippingPolicyId ?? ""} onChange={(event) => {
          const policyId = event.target.value || null;
          const policy = shippingPolicies.find((item) => item.id === policyId);
          setEditing({
            ...editing,
            shippingPolicyId: policyId,
            shippingFee: policy ? `${policy.name}${policy.feeLabel ? ` [${policy.feeLabel}]` : ""}` : editing.shippingFee,
            courier: policy?.courier || editing.courier
          });
        }}><option value="">직접 입력</option>{shippingPolicies.filter((policy) => policy.shippingType === editing.shippingType && policy.isActive).map((policy) => <option value={policy.id} key={policy.id}>{policy.name} · {policy.feeLabel}</option>)}</select><small>정책을 선택하면 배송비와 택배사가 자동으로 반영됩니다.</small></label>
        <label>배송비<input value={editing.shippingFee} onChange={(event) => setEditing({ ...editing, shippingFee: event.target.value })} /></label>
        <label>출고 안내<input value={editing.releaseInfo} onChange={(event) => setEditing({ ...editing, releaseInfo: event.target.value })} /></label>
        <label>택배사<input value={editing.courier} list="product-courier-suggestions" onChange={(event) => setEditing({ ...editing, courier: event.target.value })} /><datalist id="product-courier-suggestions">{COURIER_SUGGESTIONS.map((option) => <option key={option} value={option} />)}</datalist></label>
        <label>포장방법<input value={editing.packaging} onChange={(event) => setEditing({ ...editing, packaging: event.target.value })} /></label>
        <label className="full">참고사항<textarea rows={4} value={editing.notes} onChange={(event) => setEditing({ ...editing, notes: event.target.value })} /></label>
        <Suspense fallback={<div className="full admin-loading inline"><div className="spinner" /><span>발주오라 상품 정보 칸을 여는 중…</span></div>}>
          <ProductExtrasSection
            value={editingExtras?.value ?? emptyProductExtras()}
            status={editingExtras?.status ?? "loading"}
            taxableDefault={editingHealthProduct}
            baljuora={editingBaljuora ? { extra: editingBaljuora.extra ?? null, isTaxable: editingBaljuora.isTaxable ?? null } : null}
            onChange={(next) => setExtrasState((state) => state ? { ...state, value: next, touched: true } : state)}
          />
        </Suspense>
        {groupTools.ready && <ProductGroupField value={editingGroupId} onChange={setEditingGroupId} groups={groupTools.groups} suggestion={suggestGroupFor(editing, data.products.filter((product) => product.id !== editing.id), groupTools.memberships)} autoMembership={editing.id ? groupTools.auto[editing.id] : undefined} isNew={!editing.id} />}
      </div><div className="editor-footer">{editing.id && <button type="button" className="editor-copy-button" onClick={copyEditing} disabled={saving} title="지금 입력한 값 그대로 새 상품으로 복사합니다(원본은 바뀌지 않음)"><Copy size={16} /> 복사</button>}<button type="button" onClick={closeEditor} disabled={saving}>취소</button><button className="primary-action" type="submit" disabled={saving}><Save size={16} /> {saving ? "빠르게 저장 중…" : copySource && !editing.id ? "복사본 저장하기" : "저장하기"}</button></div></form></div>}
      {groupSelectionOpen && (
        <Suspense fallback={null}>
          <SelectionGroupModal
            products={data.products.filter((product) => selectedProductIds.has(product.id))}
            groups={groupTools.groups}
            memberships={groupTools.memberships}
            excluded={groupTools.excluded}
            categories={data.categories}
            onClose={() => setGroupSelectionOpen(false)}
            onDone={() => { setGroupSelectionOpen(false); setSelectedProductIds(new Set()); void groupTools.reload(); }}
          />
        </Suspense>
      )}
      {priceExcelOpen && selectedProductIds.size > 0 && (() => {
        const chosen = data.products.filter((product) => selectedProductIds.has(product.id));
        return <Suspense fallback={null}><BulkPriceExcelModal
          productCount={selectedProductIds.size}
          rowCount={chosen.reduce((sum, product) => sum + 1 + (product.options?.length ?? 0), 0) + Math.max(0, selectedProductIds.size - chosen.length)}
          busy={excelBusy}
          onDownload={downloadSelectedBulkWorkbook}
          onUpload={() => { setPriceExcelOpen(false); fileInputRef.current?.click(); }}
          onClose={() => setPriceExcelOpen(false)}
        /></Suspense>;
      })()}
      {bulkEditOpen && <BulkEditModal ids={Array.from(selectedProductIds)} products={data.products.filter((product) => selectedProductIds.has(product.id))} categories={data.categories} shippingPolicies={shippingPolicies} suppliers={suppliers} preset={bulkEditOpen === "seasonInfo" || bulkEditOpen === "pricing" ? bulkEditOpen : undefined} onClose={() => setBulkEditOpen(false)} onDone={() => { setBulkEditOpen(false); setSelectedProductIds(new Set()); void refresh(true); }} />}
      {bulkPreview && <div className="editor-overlay"><section className="excel-preview-panel"><div className="editor-header"><div><span>EXCEL PREVIEW</span><h2>상품 일괄변경 미리보기</h2></div><button type="button" onClick={() => { setBulkPreview(null); setBulkFile(null); }} aria-label="닫기"><X size={21} /></button></div>
        <div className="excel-preview-summary"><article><span>읽은 행</span><strong>{bulkPreview.totalRows}</strong></article><article><span>매칭 행</span><strong>{bulkPreview.matchedRows}</strong></article><article><span>변경 상품</span><strong>{bulkPreview.affectedProducts}</strong></article><article><span>변경 항목</span><strong>{bulkPreview.changes.length}</strong></article>{bulkPreview.newProducts ? <article><span>신규 상품</span><strong>{bulkPreview.newProducts}</strong></article> : null}{bulkPreview.restoredProducts ? <article><span>복원 상품</span><strong>{bulkPreview.restoredProducts}</strong></article> : null}</div>
        {bulkPreview.format === "contract" && <ContractMarginControls value={contractOptions} disabled={excelBusy} onChange={updateContractOptions} />}
        {bulkPreview.format === "contract" && (bulkPreview.needsCode?.length ?? 0) > 0 && <NewCodeInputs key={bulkFile?.name ?? "codes"} rows={bulkPreview.needsCode ?? []} value={newCodes} disabled={excelBusy} onChange={updateNewCodes} />}
        {(bulkPreview.format === "danga" || bulkPreview.format === "contract") && <div className="excel-price-fields" role="group" aria-label="반영할 가격 항목"><strong>반영할 항목</strong>{(bulkPreview.format === "contract" ? [["cost", "원가 (공급사 공급가·A급단가)"], ["a", `수강생 단가 (마진 ${contractOptions.aMargin}% 이상)`], ["general", `일반공급가 (마진 ${contractOptions.generalMargin}% 이상)`]] as Array<[PriceField, string]> : [["cost", "매입원가"], ["a", "수강생 단가 (단가관리 황금농부 수강생 그룹)"], ["general", "공급가"]] as Array<[PriceField, string]>).map(([field, label]) => <label key={field}><input type="checkbox" checked={priceFields.includes(field)} disabled={excelBusy} onChange={(event) => { const next = event.target.checked ? [...priceFields, field] : priceFields.filter((item) => item !== field); setPriceFields(next); if (bulkFile) void previewWorkbook(bulkFile, next); }} /> {label}</label>)}</div>}
        {bulkPreview.errors.length > 0 && <div className="excel-error-list"><strong>수정이 필요한 행</strong>{bulkPreview.errors.map((error) => <p key={`${error.row}-${error.message}`}>{error.row}행 · {error.message}</p>)}</div>}
        <div className="excel-change-list">{bulkPreview.changes.length === 0 ? <p className="excel-empty">변경되는 값이 없습니다.</p> : bulkPreview.changes.slice(0, 100).map((change, index) => <div key={`${change.row}-${change.field}-${index}`}><span>{change.row}행</span><strong>{change.productName}{change.optionName ? <small>{change.optionName}</small> : null}</strong><em>{change.field}</em><del>{typeof change.before === "number" ? change.before.toLocaleString("ko-KR") : String(change.before ?? "-")}</del><ChevronRight size={14} /><b>{typeof change.after === "number" ? change.after.toLocaleString("ko-KR") : String(change.after ?? "-")}</b></div>)}</div>
        <div className="excel-warning-list">{bulkPreview.warnings.map((warning) => <p key={warning}>• {warning}</p>)}</div>
        <div className="editor-footer"><button type="button" onClick={() => { setBulkPreview(null); setBulkFile(null); }}>취소</button><button className="primary-action" type="button" onClick={() => void applyWorkbook()} disabled={excelBusy || bulkPreview.errors.length > 0 || bulkPreview.changes.length === 0}><Upload size={16} /> {excelBusy ? "적용 중…" : "변경 적용"}</button></div>
      </section></div>}
    </>
  );
}

// 배송 정책: 발주오라 "배송비 정책 등록"과 같은 5가지 유형(고정·무료·금액별·수량별·단위별)으로 관리합니다.
type TierDraft = { upTo: string; fee: string };
// 발주오라 정책명(예: 표고버섯_가정용)처럼 한글·영문·숫자와 공백·_·-·괄호를 받습니다.
const POLICY_NAME_PATTERN = /^[가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9\s_\-()]+$/;

function ShippingPoliciesAdmin() {
  const [policies, setPolicies] = useState<ShippingPolicy[]>([]);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<ShippingPolicy | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [shippingType, setShippingType] = useState<ShippingType>("domestic");
  const [rateType, setRateType] = useState<ShippingRateType>("fixed");
  const [fixedFee, setFixedFee] = useState("");
  const [freeWholeOrder, setFreeWholeOrder] = useState(false);
  const [unitLabel, setUnitLabel] = useState<string>("개");
  const [tiers, setTiers] = useState<TierDraft[]>([{ upTo: "", fee: "" }]);
  const [lastFee, setLastFee] = useState("");
  const [lastRepeat, setLastRepeat] = useState(false);
  const [regionOn, setRegionOn] = useState(false);
  const [jejuExtraFee, setJejuExtraFee] = useState("");
  const [islandExtraFee, setIslandExtraFee] = useState("");
  const [policyCode, setPolicyCode] = useState("");
  const [courier, setCourier] = useState("");
  const [returnFee, setReturnFee] = useState("");
  const [exchangeFee, setExchangeFee] = useState("");
  const [description, setDescription] = useState("");
  const load = async () => {
    const response = await apiFetch("/catalog/admin/shipping-policies");
    if (response.ok) setPolicies((await readData<{ policies: ShippingPolicy[] }>(response)).policies);
  };
  useEffect(() => { void load(); }, []);
  const close = () => { setEditing(null); setFormOpen(false); };
  const digits = (value: number | null | undefined) => (value == null ? "" : String(value));
  const open = (policy?: ShippingPolicy) => {
    const rate = policy ? effectiveRate(policy) : null;
    setFormOpen(true);
    setEditing(policy ?? null);
    setName(policy?.name ?? "");
    setShippingType(policy?.shippingType ?? "domestic");
    setRateType(rate?.rateType ?? "fixed");
    setFixedFee(rate?.rateType === "fixed" && rate.fee ? String(rate.fee) : "");
    setFreeWholeOrder(policy?.freeWholeOrder ?? false);
    setUnitLabel(rate?.unitLabel || "개");
    setTiers(rate?.tiers?.tiers.length ? rate.tiers.tiers.map((tier) => ({ upTo: String(tier.upTo), fee: String(tier.fee) })) : [{ upTo: "", fee: "" }]);
    setLastFee(rate?.tiers ? String(rate.tiers.last.fee) : "");
    setLastRepeat(rate?.tiers?.last.repeat ?? false);
    setRegionOn(Boolean(policy && (policy.jejuExtraFee > 0 || policy.islandExtraFee > 0)));
    setJejuExtraFee(policy?.jejuExtraFee ? String(policy.jejuExtraFee) : "");
    setIslandExtraFee(policy?.islandExtraFee ? String(policy.islandExtraFee) : "");
    setPolicyCode(policy?.policyCode ?? "");
    setCourier(policy?.courier ?? "");
    setReturnFee(digits(policy?.returnFee));
    setExchangeFee(digits(policy?.exchangeFee));
    setDescription(policy?.description ?? "");
  };
  const won = (value: string) => Math.max(0, Math.floor(Number(value.replace(/[^0-9]/g, "")) || 0));
  const optionalWon = (value: string) => (value.trim() === "" ? null : won(value));
  // 금액 입력칸은 발주오라처럼 3,000 형식으로 보여 주고, 저장 값은 숫자만 씁니다.
  const comma = (value: string) => (value === "" ? "" : Number(value).toLocaleString("ko-KR"));
  const onlyDigits = (value: string) => value.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "");
  const tiered = rateType === "amount" || rateType === "quantity" || rateType === "unit";
  const unit = rangeUnit(rateType, unitLabel);
  // 각 구간의 시작값: 첫 구간은 1, 다음 구간은 앞 구간의 끝값
  const tierStart = (index: number) => (index === 0 ? 1 : won(tiers[index - 1]?.upTo ?? "") || null);
  const lastStart = won(tiers.at(-1)?.upTo ?? "") || null;
  const updateTier = (index: number, key: keyof TierDraft, value: string) => setTiers((current) => current.map((tier, i) => (i === index ? { ...tier, [key]: onlyDigits(value) } : tier)));
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 20 || !POLICY_NAME_PATTERN.test(trimmedName)) { toast.error("배송비 정책명은 한글·영문·숫자(공백·_·-·괄호 가능)로 20자까지 입력해 주세요."); return; }
    if (policyCode && !/^[A-Za-z0-9]{1,20}$/.test(policyCode)) { toast.error("배송비 코드는 영문·숫자로 20자까지 입력해 주세요."); return; }
    if (rateType === "fixed" && !won(fixedFee)) { toast.error("고정배송비를 입력해 주세요."); return; }
    let rateTiers: ShippingRateTiers | null = null;
    if (tiered) {
      let previous = 1;
      for (const [index, tier] of tiers.entries()) {
        const upTo = won(tier.upTo);
        if (!upTo || upTo <= previous) { toast.error(`${index + 1}번째 구간의 범위를 ${previous.toLocaleString("ko-KR")}${unit}보다 크게 입력해 주세요.`); return; }
        if (tier.fee.trim() === "") { toast.error(`${index + 1}번째 구간의 배송비를 입력해 주세요.`); return; }
        previous = upTo;
      }
      // 조건 반복하기를 켜면 마지막 줄 배송비는 없습니다(위 구간을 반복 적용).
      if (!lastRepeat && lastFee.trim() === "") { toast.error("마지막 구간의 배송비를 입력해 주세요."); return; }
      rateTiers = { tiers: tiers.map((tier) => ({ upTo: won(tier.upTo), fee: won(tier.fee) })), last: { fee: lastRepeat ? 0 : won(lastFee), repeat: lastRepeat } };
    }
    if (regionOn && !won(jejuExtraFee) && !won(islandExtraFee)) { toast.error("제주 또는 도서산간 추가배송비를 입력해 주세요."); return; }
    const payload = {
      name: trimmedName,
      shippingType,
      rateType,
      fee: rateType === "fixed" ? won(fixedFee) : 0,
      rateTiers,
      unitLabel: rateType === "unit" ? unitLabel : null,
      freeWholeOrder: rateType === "free" ? freeWholeOrder : false,
      policyCode: policyCode.trim() || null,
      jejuExtraFee: regionOn ? won(jejuExtraFee) : 0,
      islandExtraFee: regionOn ? won(islandExtraFee) : 0,
      courier: courier.trim() || null,
      returnFee: optionalWon(returnFee),
      exchangeFee: optionalWon(exchangeFee),
      description: description.trim() || null,
      isActive: true
    };
    setSaving(true);
    try {
      const response = await apiFetch(editing ? `/catalog/admin/shipping-policies/${editing.id}` : "/catalog/admin/shipping-policies", { method: editing ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (!response.ok) return;
      toast.success("배송 정책을 저장했습니다."); close(); await load();
    } finally {
      setSaving(false);
    }
  };
  const remove = async (policy: ShippingPolicy) => {
    if (!window.confirm(`'${policy.name}' 배송 정책을 삭제할까요?`)) return;
    const response = await apiFetch(`/catalog/admin/shipping-policies/${policy.id}`, { method: "DELETE" });
    if (response.ok) { toast.success("배송 정책을 삭제했습니다."); if (editing?.id === policy.id) close(); await load(); }
  };
  const keyword = query.trim().toLowerCase();
  const visible = policies.filter((policy) => !keyword || policy.name.toLowerCase().includes(keyword) || (policy.policyCode ?? "").toLowerCase().includes(keyword));
  const feeCell = (policy: ShippingPolicy) => {
    const rate = effectiveRate(policy);
    if (rate.rateType === "free") return <><strong>무료</strong>{policy.freeWholeOrder && <small>주문 전체 무료</small>}</>;
    if (rate.rateType === "fixed" || !rate.tiers) return <strong>{formatPrice(rate.fee)}</strong>;
    return <span className="policy-tier-lines">{rateTierLines(rate.rateType, rate.tiers, rate.unitLabel).map((line) => <small key={line}>{line}</small>)}</span>;
  };
  const regionCell = (policy: ShippingPolicy) => (policy.jejuExtraFee || policy.islandExtraFee ? `제주 +${formatPrice(policy.jejuExtraFee)} · 도서산간 +${formatPrice(policy.islandExtraFee)}` : "없음");
  return <><div className="admin-page-heading"><div><span>SHIPPING POLICY</span><h1>배송 정책</h1><p>발주오라와 같은 방식(고정·무료·금액별·수량별·단위별)으로 배송비 정책을 등록하고 상품에 연결합니다.</p></div><button className="primary-action" type="button" onClick={() => open()}><Plus size={16} /> 배송 정책 등록</button></div>
    <section className="admin-card">
      <div className="admin-toolbar"><div className="search-field"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="배송정책명·배송비코드 검색" aria-label="배송 정책 검색" /></div><span className="admin-count">총 {visible.length.toLocaleString("ko-KR")}개</span></div>
      {visible.length === 0 ? <div className="empty-admin">{policies.length === 0 ? "등록된 배송 정책이 없습니다. \"배송 정책 등록\"으로 추가해 주세요." : "검색 결과가 없습니다."}</div> : <div className="admin-table-wrap"><table className="admin-table stackable-table shipping-policy-table"><thead><tr><th>배송비코드</th><th>배송정책</th><th>유형</th><th>대표 배송비</th><th>제주/도서산간</th><th>등록일시</th><th>적용 상품</th><th>관리</th></tr></thead><tbody>
        {visible.map((policy) => { const rate = effectiveRate(policy); return <tr key={policy.id}>
          <td data-label="배송비코드">{policy.policyCode || "-"}</td>
          <td data-label="배송정책" className="stack-wide"><strong>{policy.name}</strong><small>{policy.shippingType === "domestic" ? "국내배송" : "해외배송"}{policy.courier ? ` · ${policy.courier}` : ""}</small></td>
          <td data-label="유형"><span className={`policy-type-badge ${rate.rateType}`}>{RATE_TYPE_LABELS[rate.rateType]}</span></td>
          <td data-label="대표 배송비" className="stack-wide">{feeCell(policy)}</td>
          <td data-label="제주/도서산간">{regionCell(policy)}</td>
          <td data-label="등록일시">{formatDateTime(policy.createdAt)}</td>
          <td data-label="적용 상품">{(policy.productCount ?? 0).toLocaleString("ko-KR")}개</td>
          <td data-label="관리" className="stack-wide"><div className="row-actions"><button type="button" onClick={() => open(policy)}><Pencil size={14} /> 수정</button><button type="button" className="danger" onClick={() => void remove(policy)} disabled={(policy.productCount ?? 0) > 0} title={(policy.productCount ?? 0) > 0 ? "상품이 연결된 정책은 삭제할 수 없습니다." : undefined}><Trash2 size={14} /> 삭제</button></div></td>
        </tr>; })}
      </tbody></table></div>}
    </section>
    {formOpen && <div className="editor-overlay"><form className="editor-panel shipping-policy-editor" onSubmit={save}><div className="editor-header"><div><span>SHIPPING POLICY</span><h2>{editing ? "배송비 정책 상세" : "배송비 정책 등록"}</h2></div><button type="button" onClick={close} aria-label="닫기"><X size={20} /></button></div>
      <div className="editor-grid policy-form">
        <div className="policy-row"><span className="policy-label">배송비 정책명</span><div className="policy-control"><input value={name} onChange={(event) => setName(event.target.value)} maxLength={20} placeholder="텍스트, 숫자만 가능(최대 20자)" required /><small>*매출처에게 노출됩니다</small></div></div>
        <div className="policy-row"><span className="policy-label">배송유형</span><div className="policy-control"><select value={shippingType} onChange={(event) => setShippingType(event.target.value as ShippingType)}><option value="domestic">국내배송</option><option value="overseas">해외배송</option></select><small>같은 배송유형의 상품에만 연결할 수 있습니다</small></div></div>
        <div className="policy-row"><span className="policy-label">배송비 유형 선택</span><div className="policy-control"><div className="policy-type-tabs" role="radiogroup" aria-label="배송비 유형">{RATE_TYPE_OPTIONS.map((option) => <button key={option.value} type="button" role="radio" aria-checked={rateType === option.value} className={rateType === option.value ? "active" : ""} onClick={() => setRateType(option.value)}>{option.label}</button>)}</div></div></div>
        <div className="policy-row"><span className="policy-label">배송비 설정</span><div className="policy-control">
          {rateType === "fixed" && <div className="policy-inline"><span>주문 금액에 관계없이</span><input className="policy-money" value={comma(fixedFee)} onChange={(event) => setFixedFee(onlyDigits(event.target.value))} inputMode="numeric" placeholder="배송비 입력" /><span>원</span></div>}
          {rateType === "free" && <label className="policy-check"><input type="checkbox" checked={freeWholeOrder} onChange={(event) => setFreeWholeOrder(event.target.checked)} /> 이 배송정책이 포함된 주문건은 배송비를 함께 무료로 처리합니다.</label>}
          {tiered && <div className="policy-tier-table" role="table" aria-label="배송비 구간">
            <div className="policy-tier-head" role="row"><span role="columnheader">범위</span><span role="columnheader">배송비</span><span role="columnheader">추가/삭제</span></div>
            {tiers.map((tier, index) => <div className="policy-tier-row" role="row" key={index}>
              <span className="policy-range" role="cell">
                <b>{tierStart(index)?.toLocaleString("ko-KR") ?? "-"}</b>
                {rateType === "unit" && index === 0 ? <select value={unitLabel} onChange={(event) => setUnitLabel(event.target.value)} aria-label="단위">{SHIPPING_UNIT_LABELS.map((label) => <option key={label} value={label}>{label}</option>)}</select> : <em>{unit}</em>}
                <em>이상 ~</em><input value={comma(tier.upTo)} onChange={(event) => updateTier(index, "upTo", event.target.value)} inputMode="numeric" placeholder="범위 입력" aria-label={`${index + 1}번째 구간 끝`} /><em>{unit} 미만</em>
              </span>
              <span className="policy-fee" role="cell"><input value={comma(tier.fee)} onChange={(event) => updateTier(index, "fee", event.target.value)} inputMode="numeric" placeholder="배송비 입력" aria-label={`${index + 1}번째 구간 배송비`} /><em>원</em></span>
              <span className="policy-tier-action" role="cell">{index === 0
                ? <button type="button" onClick={() => setTiers((current) => (current.length >= 20 ? current : [...current, { upTo: "", fee: "" }]))} disabled={tiers.length >= 20}>추가</button>
                : <button type="button" className="danger" onClick={() => setTiers((current) => current.filter((_, i) => i !== index))}>삭제</button>}</span>
            </div>)}
            <div className="policy-tier-row policy-tier-last" role="row">
              <span className="policy-range" role="cell"><b>{lastStart?.toLocaleString("ko-KR") ?? ""}</b><em>{unit} 이상</em><label className="policy-check"><input type="checkbox" checked={lastRepeat} onChange={(event) => setLastRepeat(event.target.checked)} /> 조건 반복하기</label></span>
              <span className="policy-fee" role="cell">{!lastRepeat && <><input value={comma(lastFee)} onChange={(event) => setLastFee(onlyDigits(event.target.value))} inputMode="numeric" placeholder="배송비 입력" aria-label="마지막 구간 배송비" /><em>원</em></>}</span>
              <span className="policy-tier-action" role="cell" />
            </div>
          </div>}
        </div></div>
        <div className="policy-row"><span className="policy-label">제주/도서산간<br />'추가'배송비 설정</span><div className="policy-control">
          <div className="policy-radio" role="radiogroup" aria-label="제주/도서산간 추가배송비"><label><input type="radio" checked={regionOn} onChange={() => setRegionOn(true)} /> 있음</label><label><input type="radio" checked={!regionOn} onChange={() => setRegionOn(false)} /> 없음</label></div>
          {regionOn && <div className="policy-region-block">
            <div className="policy-region-table" role="table" aria-label="제주/도서산간 추가배송비">
              <div className="policy-region-head" role="row"><span role="columnheader">지역명</span><span role="columnheader">추가되는 배송비</span></div>
              <div className="policy-region-row" role="row"><span role="cell">제주지역</span><span role="cell"><input className="policy-money" value={comma(jejuExtraFee)} onChange={(event) => setJejuExtraFee(onlyDigits(event.target.value))} inputMode="numeric" placeholder="추가배송비" aria-label="제주지역 추가배송비" /><em>원</em></span></div>
              <div className="policy-region-row" role="row"><span role="cell">도서산간지역</span><span role="cell"><input className="policy-money" value={comma(islandExtraFee)} onChange={(event) => setIslandExtraFee(onlyDigits(event.target.value))} inputMode="numeric" placeholder="추가배송비" aria-label="도서산간지역 추가배송비" /><em>원</em></span></div>
            </div>
            <p className="policy-region-note">*제주지역은 주문 시 주소에 '제주'라는 글자가 들어가면 부과됩니다.<br />*도서산간지역은 우편번호를 기준으로 부과됩니다.</p>
          </div>}
        </div></div>
        <div className="policy-row"><span className="policy-label">배송비 코드</span><div className="policy-control"><input value={policyCode} onChange={(event) => setPolicyCode(event.target.value.replace(/[^A-Za-z0-9]/g, ""))} maxLength={20} placeholder="영문, 숫자만 가능 (최대 20자)" readOnly={Boolean(editing?.policyCode)} className={editing?.policyCode ? "policy-code-locked" : undefined} /><small>*미입력시 임의부여</small></div></div>
        <details className="policy-extra" open={Boolean(courier || returnFee || exchangeFee || description)}>
          <summary>단가표 안내용 추가 정보 (선택)</summary>
          <div className="policy-extra-grid">
            <label>택배사<input value={courier} onChange={(event) => setCourier(event.target.value)} placeholder="예: CJ대한통운" /></label>
            <label>반품 배송비(편도, 원)<input value={returnFee} onChange={(event) => setReturnFee(event.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder="비우면 미표시" /></label>
            <label>교환 배송비(왕복, 원)<input value={exchangeFee} onChange={(event) => setExchangeFee(event.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder="비우면 미표시" /></label>
            <label className="full">설명<textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} placeholder="단가표 배송비 안내 팝업에 함께 표시됩니다" /></label>
          </div>
        </details>
      </div>
      <div className="editor-actions policy-save">{editing && <button type="button" className="policy-delete" onClick={() => void remove(editing)} disabled={saving || (editing.productCount ?? 0) > 0} title={(editing.productCount ?? 0) > 0 ? "상품이 연결된 정책은 삭제할 수 없습니다." : undefined}>삭제하기</button>}<button type="submit" className="primary-action" disabled={saving}>{saving ? "저장 중…" : "저장하기"}</button></div></form></div>}</>;
}

function SuppliersAdmin({ onProfileChecked }: { onProfileChecked?: () => void }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  // 공급사 센터 로그인 계정(공급사 id → 계정)·연결된 상품 수(매입처 이름 → 개수). migration 032 전이면 portalReady=false.
  const [accounts, setAccounts] = useState<Record<string, SupplierAccountView>>({});
  const [productCounts, setProductCounts] = useState<Record<string, number>>({});
  // 정산 방식(공급사 id → 판매수수료/일반 도매·수수료율·지급 주기, 2026-11-25)
  const [settlements, setSettlements] = useState<Record<string, SupplierSettlementView>>({});
  const [settlement, setSettlement] = useState<SettlementDraft>(() => settlementDraft());
  const [portalReady, setPortalReady] = useState(true);
  const [accountTarget, setAccountTarget] = useState<Supplier | null>(null);
  // 영구 삭제(2026-12-08): 창을 열 공급사 · 영구 삭제한 공급사 이름(주문 동기화가 다시 등록하지 않음)
  const [purgeTarget, setPurgeTarget] = useState<Supplier | null>(null);
  const [deletedSuppliers, setDeletedSuppliers] = useState<{ name: string; deletedAt: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [businessNumber, setBusinessNumber] = useState("");
  const [representative, setRepresentative] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [memo, setMemo] = useState("");

  // silent: 계정 창에서 저장한 뒤처럼 목록을 그대로 둔 채 새 값만 받아 옵니다.
  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const response = await apiFetch("/catalog/admin/suppliers");
      if (response.ok) {
        const result = await readData<{ suppliers: Supplier[]; accounts?: SupplierAccountView[]; productCounts?: Record<string, number>; portalReady?: boolean; settlements?: Record<string, SupplierSettlementView>; deletedSuppliers?: { name: string; deletedAt: string }[] }>(response);
        setSuppliers(result.suppliers);
        setDeletedSuppliers(result.deletedSuppliers ?? []);
        setSettlements(result.settlements ?? {});
        setAccounts(Object.fromEntries((result.accounts ?? []).map((account) => [account.supplierId, account])));
        setProductCounts(result.productCounts ?? {});
        setPortalReady(result.portalReady !== false);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "공급처를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const reset = () => {
    setEditing(null);
    setFormOpen(false);
    setName("");
    setBusinessNumber("");
    setRepresentative("");
    setPhone("");
    setEmail("");
    setAddress("");
    setMemo("");
    setSettlement(settlementDraft());
  };

  const open = (supplier?: Supplier) => {
    setEditing(supplier ?? null);
    setFormOpen(true);
    setName(supplier?.name ?? "");
    setBusinessNumber(supplier?.businessNumber ?? "");
    setRepresentative(supplier?.representative ?? "");
    setPhone(supplier?.phone ?? "");
    setEmail(supplier?.email ?? "");
    setAddress(supplier?.address ?? "");
    setMemo(supplier?.memo ?? "");
    setSettlement(settlementDraft(supplier ? settlements[supplier.id] : null));
  };

  // 입점 신청 화면의 "공급사 관리에서 보기"(?supplier=)·"공급사 센터 계정(ID) 만들기"(?account=)로 들어오면 그 공급사를 바로 엽니다(한 번만).
  const location = useLocation();
  const navigate = useNavigate();
  const deepLinkDone = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (loading || deepLinkDone.current) return;
    const params = new URLSearchParams(location.search);
    const accountId = params.get("account");
    const supplierId = params.get("supplier");
    if (!accountId && !supplierId) return;
    deepLinkDone.current = true;
    const target = suppliers.find((item) => item.id === (accountId ?? supplierId));
    if (!target) toast.error("공급사를 찾지 못했어요. 목록에서 골라 주세요.");
    else if (accountId) setAccountTarget(target);
    else openRef.current(target);
    navigate("/admin/suppliers", { replace: true });
  }, [loading, location.search, suppliers, navigate]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      parseSettlementDraft(settlement);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "정산 방식을 확인해 주세요.");
      return;
    }
    const payload = { name, businessNumber: businessNumber || null, representative: representative || null, phone: phone || null, email: email || null, address: address || null, memo: memo || null, isActive: true };
    const response = await apiFetch(editing ? `/catalog/admin/suppliers/${editing.id}` : "/catalog/admin/suppliers", {
      method: editing ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) return;
    const supplierId = editing?.id ?? (await readData<{ supplier: Supplier }>(response).then((result) => result.supplier.id).catch(() => null));
    if (supplierId) {
      try {
        await saveSupplierSettlement(supplierId, settlement);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "정산 방식을 저장하지 못했습니다.");
      }
    }
    toast.success(editing ? "공급처 정보를 수정했습니다." : "공급처를 등록했습니다.");
    reset();
    await load();
  };

  const remove = async (supplier: Supplier) => {
    if (!window.confirm(`${supplier.name} 공급처를 사용 중지할까요? 기존 상품의 매입처 정보는 유지됩니다.`)) return;
    const response = await apiFetch(`/catalog/admin/suppliers/${supplier.id}`, { method: "DELETE" });
    if (response.ok) {
      toast.success("공급처를 사용 중지했습니다. 정산 기록까지 모두 지우려면 '영구 삭제'를 눌러 주세요.");
      await load();
    }
  };

  return <><div className="admin-page-heading"><div><span>SUPPLIER MANAGEMENT</span><h1>공급사 관리</h1><p>상품에 연결할 공급사(매입처) 정보와 공급사 센터 로그인 계정을 관리합니다. 상품의 매입처를 이 공급사로 지정하면 공급사 센터에 그 상품이 보여요.</p></div><button className="primary-action" type="button" onClick={() => open()}><Plus size={16} /> 신규 등록</button></div>
    <section className="supplier-admin-card admin-card">
      <div className="supplier-admin-toolbar"><div><strong>공급사 리스트</strong><span>상품 편집기에서 선택할 수 있는 활성 공급사 {suppliers.filter((supplier) => supplier.isActive).length}개 · 공급사 센터 계정 {Object.keys(accounts).length}개</span></div><span className="supplier-admin-note">공급사 센터 로그인 주소: {window.location.origin}/supplier</span></div>
      {deletedSuppliers.length > 0 && <p className="supplier-deleted-note"><b>영구 삭제한 공급사</b><span>{deletedSuppliers.map((item) => `${item.name}${item.deletedAt ? `(${Number(item.deletedAt.slice(5, 7))}.${Number(item.deletedAt.slice(8, 10))})` : ""}`).join(" · ")}</span><span>주문 동기화가 다시 등록하지 않고 정산에도 나오지 않아요 · 같은 이름으로 다시 등록하면 다시 보여요</span></p>}
      {loading ? <div className="admin-loading inline"><div className="spinner" /><span>공급처를 불러오는 중…</span></div> : suppliers.length === 0 ? <div className="empty-state"><Store size={28} /><strong>등록된 공급처가 없습니다.</strong><span>신규 등록 버튼으로 첫 매입처를 추가해 주세요.</span></div> : <div className="admin-table-wrap supplier-table-wrap"><table className="admin-table supplier-table stackable-table"><thead><tr><th>번호</th><th>매입처명</th><th>사업자등록번호</th><th>대표자</th><th>담당자 연락처</th><th>주소</th><th>상품 수</th><th>정산 방식</th><th>공급사 센터 계정</th><th>상태</th><th>관리</th></tr></thead><tbody>{suppliers.map((supplier, index) => {
        const account = accounts[supplier.id];
        return <tr key={supplier.id}><td data-label="번호">{suppliers.length - index}</td><td data-label="매입처명" className="stack-wide"><strong>{supplier.name}</strong>{supplier.memo && <small>{supplier.memo}</small>}</td><td data-label="사업자등록번호">{supplier.businessNumber || "-"}</td><td data-label="대표자">{supplier.representative || "-"}</td><td data-label="담당자 연락처">{supplier.phone || "-"}</td><td data-label="주소" className="stack-wide">{supplier.address || "-"}</td><td data-label="상품 수"><strong>{(productCounts[supplier.name] ?? 0).toLocaleString("ko-KR")}개</strong></td><td data-label="정산 방식"><SettlementBadge value={settlements[supplier.id]} /></td><td data-label="공급사 센터 계정">{account ? <span className="supplier-account-cell"><strong>{account.username}</strong><span className={`status-pill ${account.isActive ? "active" : "danger"}`}>{account.isActive ? "로그인 가능" : "멈춤"}</span></span> : <span className="supplier-account-none">{portalReady ? "계정 없음" : "운영 배포 후"}</span>}</td><td data-label="상태"><span className={`status-pill ${supplier.isActive ? "active" : "danger"}`}>{supplier.isActive ? "사용" : "중지"}</span></td><td data-label="관리"><div className="row-actions"><button type="button" onClick={() => open(supplier)}><Pencil size={14} /> 수정</button><button type="button" className="supplier-account-button" onClick={() => setAccountTarget(supplier)}><KeyRound size={14} /> {account ? "계정" : "계정 만들기"}</button>{supplier.isActive && <button type="button" className="danger" onClick={() => void remove(supplier)}><Trash2 size={14} /> 중지</button>}{!supplier.isActive && <button type="button" className="danger supplier-purge-button" onClick={() => setPurgeTarget(supplier)}><Trash2 size={14} /> 영구 삭제</button>}</div></td></tr>;
      })}</tbody></table></div>}
    </section>
    {/* 공급사가 공급사 센터에서 사업자등록번호·정산 계좌를 등록·변경한 기록(2026-11-27) */}
    <SupplierProfileChangeLog onChecked={onProfileChecked} />
    {formOpen && <div className="editor-overlay" role="presentation" onMouseDown={reset}><form className="editor-panel supplier-editor" onSubmit={save} onMouseDown={(event) => event.stopPropagation()}><div className="editor-header"><div><span>SUPPLIER REGISTER</span><h2>{editing ? "매입처 수정" : "매입처 신규 등록"}</h2><p>상품에서 선택할 매입처 기본정보를 입력합니다.</p></div><button type="button" onClick={reset} aria-label="공급처 등록 닫기"><X size={20} /></button></div><div className="editor-grid"><label>매입처명*<input value={name} onChange={(event) => setName(event.target.value)} placeholder="상호명을 입력해 주세요." required /></label><label>대표자 성함<input value={representative} onChange={(event) => setRepresentative(event.target.value)} placeholder="대표자 성함" /></label><label>사업자등록번호<input value={businessNumber} onChange={(event) => setBusinessNumber(event.target.value)} placeholder="사업자등록번호" /></label><label>담당자 휴대폰번호<input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="010-0000-0000" /></label><label>담당자 이메일<input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="example@company.com" /></label><label className="full">주소<input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="주소를 입력해 주세요." /></label><label className="full">비고<textarea value={memo} onChange={(event) => setMemo(event.target.value)} rows={4} placeholder="배송·정산·연락 가능 시간 등 참고사항" /></label><section className="full ssf-section" aria-label="정산 방식"><h3>정산 방식</h3><p>입점 때 두 가지 중 하나를 골라요. 가능하면 판매수수료 10%로 맞추면 매출의 10%가 바로 두고푸드 수익으로 잡혀요.</p><SupplierSettlementFields value={settlement} onChange={setSettlement} idPrefix={editing ? `sup-${editing.id}` : "sup-new"} /></section></div><div className="editor-footer"><button type="button" onClick={reset}>취소</button><button className="primary-action" type="submit"><Save size={16} /> 저장하기</button></div></form></div>}
    {purgeTarget && <Suspense fallback={null}><SupplierPurgeModal supplier={purgeTarget} onClose={() => setPurgeTarget(null)} onDone={() => { setPurgeTarget(null); void load(true); }} /></Suspense>}
    {accountTarget && <Suspense fallback={null}><SupplierAccountModal supplier={accountTarget} account={accounts[accountTarget.id] ?? null} settlement={settlements[accountTarget.id] ?? null} portalReady={portalReady} productCount={productCounts[accountTarget.name] ?? 0} onClose={() => setAccountTarget(null)} onChanged={() => void load(true)} /></Suspense>}
  </>;
}


function NoticesAdmin({ data, refresh }: { data: AdminCatalogData; refresh: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [editingNoticeId, setEditingNoticeId] = useState<string | null>(null);
  const [noticeImageBusy, setNoticeImageBusy] = useState(false);
  const noticeImageInputRef = useRef<HTMLInputElement>(null);
  const [guide, setGuide] = useState<GuideContent>(() => parseGuide(data.settings.guide_sections));
  const [savingGuide, setSavingGuide] = useState(false);
  useEffect(() => {
    setGuide(parseGuide(data.settings.guide_sections));
  }, [data.settings.guide_sections]);
  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const response = await apiFetch(editingNoticeId ? `/catalog/admin/notices/${editingNoticeId}` : "/catalog/admin/notices", { method: editingNoticeId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, content, imageUrl: imageUrl || null, youtubeUrl: youtubeUrl || null, isPinned: editingNoticeId ? data.notices.find((notice) => notice.id === editingNoticeId)?.isPinned : false, isActive: true }) });
    if (!response.ok) return;
    setTitle(""); setContent(""); setImageUrl(""); setYoutubeUrl(""); setEditingNoticeId(null);
    toast.success(editingNoticeId ? "공지를 수정했습니다." : "공지를 등록했습니다.");
    await refresh();
  };
  const toggle = async (notice: Notice) => {
    const response = await apiFetch(`/catalog/admin/notices/${notice.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: notice.title, content: notice.content, imageUrl: notice.imageUrl || null, youtubeUrl: notice.youtubeUrl || null, isPinned: notice.isPinned, isActive: !notice.isActive }) });
    if (response.ok) await refresh();
  };
  const uploadNoticeImage = async (file: File) => {
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      toast.error("공지 이미지는 JPEG 또는 PNG만 업로드할 수 있습니다.");
      return;
    }
    if (file.size >= 5 * 1024 * 1024) {
      toast.error("공지 이미지는 5MB 미만만 업로드할 수 있습니다.");
      return;
    }
    setNoticeImageBusy(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await apiFetch("/catalog/admin/products/image-upload", { method: "POST", body: form });
      const payload = await readData<{ file: { downloadUrl: string } }>(response);
      setImageUrl(payload.file.downloadUrl);
      toast.success("공지 이미지를 업로드했습니다.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "공지 이미지 업로드에 실패했습니다.");
    } finally {
      setNoticeImageBusy(false);
      if (noticeImageInputRef.current) noticeImageInputRef.current.value = "";
    }
  };
  const saveGuide = async () => {
    setSavingGuide(true);
    try {
      const response = await apiFetch("/catalog/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "guide_sections", value: JSON.stringify(guide) }) });
      if (!response.ok) return;
      toast.success("필독사항과 FAQ를 저장했습니다.");
      await refresh();
    } finally {
      setSavingGuide(false);
    }
  };
  const updateStringList = (key: "highlights" | "orderMethod" | "csRules", index: number, value: string) => {
    setGuide({ ...guide, [key]: guide[key].map((item, itemIndex) => itemIndex === index ? value : item) });
  };
  const removeStringList = (key: "highlights" | "orderMethod" | "csRules", index: number) => {
    setGuide({ ...guide, [key]: guide[key].filter((_, itemIndex) => itemIndex !== index) });
  };
  return (
    <>
      <div className="admin-page-heading"><div><span>CONTENT</span><h1>공지 · 필독사항</h1><p>공개 페이지의 공지, 발주 안내, CS 기준과 FAQ를 모두 관리합니다.</p></div><button className="primary-action" onClick={() => void saveGuide()} disabled={savingGuide}><Save size={16} /> {savingGuide ? "저장 중…" : "전체 안내 저장"}</button></div>
      <div className="notice-admin-grid">
        <section className="admin-card notice-manager"><div className="card-heading"><Icon3D name="loudspeaker" tone="page" size="sm" className="card-heading-3d" /><div><h2>{editingNoticeId ? "공지 수정" : "공지 등록"}</h2><p>텍스트·이미지·YouTube 주소를 함께 저장합니다.</p></div></div><form className="stack-form" onSubmit={create}><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="공지 제목" required /><textarea value={content} onChange={(event) => setContent(event.target.value)} rows={5} placeholder="공지 내용" required /><input value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="공지 이미지 URL (선택)" /><div className="image-upload-row"><button type="button" onClick={() => noticeImageInputRef.current?.click()} disabled={noticeImageBusy}><Upload size={14} /> {noticeImageBusy ? "업로드 중…" : "공지 이미지 업로드"}</button><input ref={noticeImageInputRef} type="file" accept="image/jpeg,image/png" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadNoticeImage(file); }} />{imageUrl && <img src={imageUrl} alt="공지 이미지 미리보기" />}</div><input value={youtubeUrl} onChange={(event) => setYoutubeUrl(event.target.value)} inputMode="url" placeholder="YouTube 영상 URL (youtu.be 또는 youtube.com)" /><small className="notice-youtube-help">공개 팝업에는 공지 제목 → YouTube 영상 → 본문 순서로 표시됩니다.</small><div className="notice-form-actions"><button className="primary-action" type="submit"><Plus size={16} /> {editingNoticeId ? "공지 수정" : "공지 등록"}</button>{editingNoticeId && <button type="button" onClick={() => { setEditingNoticeId(null); setTitle(""); setContent(""); setImageUrl(""); setYoutubeUrl(""); }}>취소</button>}</div></form><div className="admin-notice-list">{data.notices.map((notice) => <div key={notice.id}><span className={`status-pill ${notice.isActive ? "active" : ""}`}>{notice.isActive ? "노출" : "숨김"}</span><div><strong>{notice.title}</strong><small>{notice.content}</small>{notice.youtubeUrl && <em className="notice-media-chip">YouTube 포함</em>}</div><div className="notice-row-actions"><button onClick={() => { setEditingNoticeId(notice.id); setTitle(notice.title); setContent(notice.content); setImageUrl(notice.imageUrl || ""); setYoutubeUrl(notice.youtubeUrl || ""); }}>수정</button><button onClick={() => void toggle(notice)}>{notice.isActive ? "숨기기" : "노출"}</button></div></div>)}</div></section>
        <div className="guide-editor-stack">
          <section className="admin-card guide-editor-card">
            <div className="card-heading"><Icon3D name="memo" tone="page" size="sm" className="card-heading-3d" /><div><h2>상단 필독 문구</h2><p>필독사항 첫 화면에서 가장 강조되는 문구입니다.</p></div></div>
            <div className="repeat-editor">{guide.highlights.map((item, index) => <div key={`highlight-${index}`}><input value={item} onChange={(event) => updateStringList("highlights", index, event.target.value)} /><button onClick={() => removeStringList("highlights", index)} aria-label="필독 문구 삭제"><Trash2 size={15} /></button></div>)}</div>
            <button className="add-line" onClick={() => setGuide({ ...guide, highlights: [...guide.highlights, ""] })}><Plus size={15} /> 문구 추가</button>
          </section>
          <section className="admin-card guide-editor-card">
            <div className="card-heading"><Icon3D name="delivery-truck" tone="page" size="sm" className="card-heading-3d" /><div><h2>발주 정보</h2><p>발주 마감, 송장, 발주 원칙 등의 항목을 편집합니다.</p></div></div>
            <div className="pair-editor">{guide.orderInfo.map((item, index) => <div key={`order-info-${index}`}><input value={item.label} onChange={(event) => setGuide({ ...guide, orderInfo: guide.orderInfo.map((row, rowIndex) => rowIndex === index ? { ...row, label: event.target.value } : row) })} placeholder="항목명" /><textarea value={item.value} onChange={(event) => setGuide({ ...guide, orderInfo: guide.orderInfo.map((row, rowIndex) => rowIndex === index ? { ...row, value: event.target.value } : row) })} rows={2} placeholder="내용" /><button onClick={() => setGuide({ ...guide, orderInfo: guide.orderInfo.filter((_, rowIndex) => rowIndex !== index) })} aria-label="발주 정보 삭제"><Trash2 size={15} /></button></div>)}</div>
            <button className="add-line" onClick={() => setGuide({ ...guide, orderInfo: [...guide.orderInfo, { label: "", value: "" }] })}><Plus size={15} /> 발주 정보 추가</button>
          </section>
          <section className="admin-card guide-editor-card">
            <div className="card-heading"><Icon3D name="package" tone="page" size="sm" className="card-heading-3d" /><div><h2>발주 방법</h2><p>공개 페이지에 순서대로 표시됩니다.</p></div></div>
            <div className="repeat-editor numbered">{guide.orderMethod.map((item, index) => <div key={`method-${index}`}><span>{index + 1}</span><input value={item} onChange={(event) => updateStringList("orderMethod", index, event.target.value)} /><button onClick={() => removeStringList("orderMethod", index)} aria-label="발주 방법 삭제"><Trash2 size={15} /></button></div>)}</div>
            <button className="add-line" onClick={() => setGuide({ ...guide, orderMethod: [...guide.orderMethod, ""] })}><Plus size={15} /> 단계 추가</button>
          </section>
          <section className="admin-card guide-editor-card">
            <div className="card-heading"><Icon3D name="question" tone="page" size="sm" className="card-heading-3d" /><div><h2>CS 안내</h2><p>접수 기준, 접수 방법과 처리 규칙을 관리합니다.</p></div></div>
            <div className="stack-form"><label>접수 기준<input value={guide.csSummary} onChange={(event) => setGuide({ ...guide, csSummary: event.target.value })} /></label><label>접수 방법<textarea rows={3} value={guide.csHow} onChange={(event) => setGuide({ ...guide, csHow: event.target.value })} /></label></div>
            <div className="repeat-editor">{guide.csRules.map((item, index) => <div key={`rule-${index}`}><input value={item} onChange={(event) => updateStringList("csRules", index, event.target.value)} /><button onClick={() => removeStringList("csRules", index)} aria-label="CS 규칙 삭제"><Trash2 size={15} /></button></div>)}</div>
            <button className="add-line" onClick={() => setGuide({ ...guide, csRules: [...guide.csRules, ""] })}><Plus size={15} /> CS 규칙 추가</button>
          </section>
          <section className="admin-card guide-editor-card">
            <div className="card-heading"><Icon3D name="clipboard" tone="page" size="sm" className="card-heading-3d" /><div><h2>기타 안내</h2><p>세금계산서, 상품 이미지, 배송비 등의 안내입니다.</p></div></div>
            <div className="pair-editor">{guide.etc.map((item, index) => <div key={`etc-${index}`}><input value={item.label} onChange={(event) => setGuide({ ...guide, etc: guide.etc.map((row, rowIndex) => rowIndex === index ? { ...row, label: event.target.value } : row) })} placeholder="항목명" /><textarea value={item.value} onChange={(event) => setGuide({ ...guide, etc: guide.etc.map((row, rowIndex) => rowIndex === index ? { ...row, value: event.target.value } : row) })} rows={2} placeholder="내용" /><button onClick={() => setGuide({ ...guide, etc: guide.etc.filter((_, rowIndex) => rowIndex !== index) })} aria-label="기타 안내 삭제"><Trash2 size={15} /></button></div>)}</div>
            <button className="add-line" onClick={() => setGuide({ ...guide, etc: [...guide.etc, { label: "", value: "" }] })}><Plus size={15} /> 기타 안내 추가</button>
          </section>
          <section className="admin-card guide-editor-card faq-editor-card">
            <div className="card-heading"><Icon3D name="question" tone="page" size="sm" className="card-heading-3d" /><div><h2>FAQ 편집</h2><p>질문과 답변을 추가하거나 삭제할 수 있습니다.</p></div></div>
            <div className="faq-editor-list">{guide.faq.map((item, index) => <article key={`faq-${index}`}><div className="faq-editor-number">Q{index + 1}</div><label>질문<input value={item.q} onChange={(event) => setGuide({ ...guide, faq: guide.faq.map((row, rowIndex) => rowIndex === index ? { ...row, q: event.target.value } : row) })} /></label><label>답변<textarea rows={3} value={item.a} onChange={(event) => setGuide({ ...guide, faq: guide.faq.map((row, rowIndex) => rowIndex === index ? { ...row, a: event.target.value } : row) })} /></label><button onClick={() => setGuide({ ...guide, faq: guide.faq.filter((_, rowIndex) => rowIndex !== index) })} aria-label={`${index + 1}번 FAQ 삭제`}><Trash2 size={15} /></button></article>)}</div>
            <button className="add-line" onClick={() => setGuide({ ...guide, faq: [...guide.faq, { q: "", a: "" }] })}><Plus size={15} /> FAQ 추가</button>
          </section>
        </div>
      </div>
    </>
  );
}

// 신규상품 관리: 공개 "신규상품" 메뉴에 보일 기간(최근 N일)과 제외할 상품을 정합니다.
// 상품을 새로 등록하면(신규 상품 등록·엑셀 대량 업로드) 등록일 기준으로 자동으로 올라가고, 단가표에서 숨김인 상품은 노출을 켜야 보입니다.
function NewProductsAdmin({ data, refresh }: { data: AdminCatalogData; refresh: (silent?: boolean) => Promise<void> }) {
  const saved = useMemo(() => parseNewProductSettings(data.settings?.[NEW_PRODUCT_SETTING_KEY]), [data.settings]);
  const [days, setDays] = useState(saved.days);
  const [hidden, setHidden] = useState<string[]>(saved.hidden);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [pickedDay, setPickedDay] = useState("all");
  useEffect(() => { setDays(saved.days); setHidden(saved.hidden); }, [saved]);
  const todayKey = seoulDayKey(new Date());
  const dayKeys = useMemo(() => newProductDayKeys(todayKey, days), [days, todayKey]);
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  const categoryNameById = useMemo(() => new Map(data.categories.map((category) => [category.id, category.name])), [data.categories]);
  const inWindow = useMemo(() => {
    const daySet = new Set(dayKeys);
    return data.products
      .filter((product) => daySet.has(createdDayKey(product.createdAt)))
      .sort((first, second) => (second.createdAt > first.createdAt ? 1 : second.createdAt < first.createdAt ? -1 : 0));
  }, [data.products, dayKeys]);
  const statusOf = (product: Product) => (hiddenSet.has(product.id) ? "excluded" : !product.isVisible ? "invisible" : "public");
  const counts = {
    total: inWindow.length,
    public: inWindow.filter((product) => statusOf(product) === "public").length,
    invisible: inWindow.filter((product) => statusOf(product) === "invisible").length,
    excluded: inWindow.filter((product) => statusOf(product) === "excluded").length
  };
  const normalized = query.replace(/\s+/g, "").toLowerCase();
  const selectedDay = pickedDay === "all" || dayKeys.includes(pickedDay) ? pickedDay : "all";
  const rows = inWindow.filter((product) => (selectedDay === "all" || createdDayKey(product.createdAt) === selectedDay)
    && (!normalized || `${product.name}${product.productCode ?? ""}`.replace(/\s+/g, "").toLowerCase().includes(normalized)));

  const save = async (next: { days: number; hidden: string[] }, message: string) => {
    // 기간이 지난 상품 id는 저장할 때 정리합니다(목록이 계속 쌓이지 않도록).
    const keepIds = new Set(data.products.filter((product) => new Set(newProductDayKeys(todayKey, NEW_PRODUCT_MAX_DAYS)).has(createdDayKey(product.createdAt))).map((product) => product.id));
    const value = JSON.stringify({ days: next.days, hidden: next.hidden.filter((id) => keepIds.has(id)) });
    setSaving(true);
    try {
      const response = await apiFetch("/catalog/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: NEW_PRODUCT_SETTING_KEY, value }) });
      if (!response.ok) return;
      toast.success(message);
      await refresh(true);
    } finally {
      setSaving(false);
    }
  };
  const toggleHidden = (product: Product) => {
    const nextHidden = hiddenSet.has(product.id) ? hidden.filter((id) => id !== product.id) : [...hidden, product.id];
    setHidden(nextHidden);
    void save({ days: saved.days, hidden: nextHidden }, hiddenSet.has(product.id) ? `'${product.name}'을 신규상품에 다시 보이게 했습니다.` : `'${product.name}'을 신규상품에서 뺐습니다.`);
  };
  const statusLabel = { public: "신규상품에 보임", invisible: "단가표 숨김(안 보임)", excluded: "신규상품에서 제외" } as const;

  return (
    <>
      <div className="admin-page-heading"><div><span>NEW ARRIVALS</span><h1>신규상품 관리</h1><p>공개 사이트 "신규상품" 메뉴에는 최근 {saved.days}일(오늘 포함, 한국 날짜) 안에 등록된 상품이 등록일별로 자동으로 보입니다. 기간을 바꾸거나 특정 상품을 뺄 수 있습니다.</p></div><a className="new-products-admin-link" href="/new-products" target="_blank" rel="noreferrer"><ExternalLink size={15} /> 공개 화면 보기</a></div>
      <section className="admin-card new-products-admin-settings">
        <div className="new-products-admin-stats">
          <div><span>기간 안 신규 등록</span><strong>{counts.total.toLocaleString("ko-KR")}<small>개</small></strong></div>
          <div className="public"><span>신규상품에 보임</span><strong>{counts.public.toLocaleString("ko-KR")}<small>개</small></strong></div>
          <div><span>단가표 숨김(안 보임)</span><strong>{counts.invisible.toLocaleString("ko-KR")}<small>개</small></strong></div>
          <div><span>신규상품에서 제외</span><strong>{counts.excluded.toLocaleString("ko-KR")}<small>개</small></strong></div>
        </div>
        <form className="new-products-admin-days" onSubmit={(event) => { event.preventDefault(); void save({ days, hidden }, `신규상품 노출 기간을 최근 ${days}일로 저장했습니다.`); }}>
          <label>신규상품 노출 기간<span><input type="number" min={1} max={NEW_PRODUCT_MAX_DAYS} value={days} onChange={(event) => setDays(Math.min(NEW_PRODUCT_MAX_DAYS, Math.max(1, Math.round(Number(event.target.value) || NEW_PRODUCT_DEFAULT_DAYS))))} /> 일</span></label>
          <button type="submit" className="primary-action" disabled={saving || days === saved.days}><Save size={15} /> {saving ? "저장 중…" : "기간 저장"}</button>
          <small>1~{NEW_PRODUCT_MAX_DAYS}일, 기본 {NEW_PRODUCT_DEFAULT_DAYS}일. 등록일이 기간을 지나면 신규상품 메뉴에서 자동으로 빠집니다(단가표에는 그대로 있음).</small>
        </form>
      </section>
      <section className="admin-card">
        <div className="new-products-admin-tabs" role="tablist" aria-label="등록일">
          <button type="button" className={selectedDay === "all" ? "active" : ""} onClick={() => setPickedDay("all")}>전체 <small>{inWindow.length}</small></button>
          {dayKeys.map((day, index) => (
            <button type="button" key={day} className={selectedDay === day ? "active" : ""} onClick={() => setPickedDay(day)}>{relativeDayName(index)} {shortDayLabel(day)} <small>{inWindow.filter((product) => createdDayKey(product.createdAt) === day).length}</small></button>
          ))}
        </div>
        <div className="history-filter-toolbar"><div className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상품명·상품코드 검색" /></div><span>{rows.length}개</span></div>
        <div className="admin-table-wrap">
          <table className="admin-table new-products-admin-table">
            <thead><tr><th>등록일</th><th>상품</th><th>카테고리</th><th>수강생 단가 / 일반공급가</th><th>공개 상태</th><th>신규상품 표시</th></tr></thead>
            <tbody>
              {rows.map((product) => {
                const status = statusOf(product);
                const day = createdDayKey(product.createdAt);
                return (
                  <tr key={product.id} className={`status-${status}`}>
                    <td data-label="등록일"><strong>{shortDayLabel(day)}</strong><small>{formatDateTime(product.createdAt)}</small></td>
                    <td data-label="상품" className="history-product-cell"><span className="history-product-image">{product.imageUrl ? <img src={product.imageUrl} alt="" /> : <Boxes size={16} />}</span><span><strong>{product.name}</strong><small>{product.productCode || "코드 없음"}</small></span></td>
                    <td data-label="카테고리">{categoryNameById.get(product.categoryId ?? "") ?? "📦 기타"}</td>
                    <td data-label="수강생 단가 / 일반공급가">{formatPrice(product.aPrice || product.generalPrice)} / {formatPrice(product.generalPrice)}</td>
                    <td data-label="공개 상태"><span className={`new-product-status is-${status}`}>{statusLabel[status]}</span>{status === "invisible" && <small className="new-product-status-hint">상품 리스트에서 노출을 켜면 보입니다.</small>}</td>
                    <td data-label="신규상품 표시"><button type="button" className="new-product-toggle" onClick={() => toggleHidden(product)} disabled={saving}>{hiddenSet.has(product.id) ? <><Eye size={14} /> 다시 보이기</> : <><EyeOff size={14} /> 신규상품에서 빼기</>}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <div className="empty-admin">이 기간에 등록된 상품이 없습니다.</div>}
        </div>
      </section>
    </>
  );
}

function HistoryAdmin({ data }: { data: AdminCatalogData }) {
  const [historyData, setHistoryData] = useState<AdminCatalogData>(data);
  const [groups, setGroups] = useState<ProductGroup[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("all");
  const [pageSize, setPageSize] = useState(() => readStoredPageSize("admin-history", 5));
  const [page, setPage] = useState(1);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    void apiFetch("/catalog/admin/history", { silent: true })
      .then(async (response) => {
        if (!response.ok) return;
        const next = await readData<AdminCatalogData>(response);
        if (active) setHistoryData(next);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    void apiFetch("/catalog/admin/groups", { silent: true })
      .then(async (response) => {
        if (!response.ok) return;
        const next = await readData<{ groups: ProductGroup[] }>(response);
        if (active) setGroups(next.groups);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const grouped = useMemo<HistoryAdminGroup[]>(() => {
    const groups = new Map<string, HistoryAdminGroup>();
    historyData.priceHistory.forEach((history) => {
      const key = `${history.productId}|${history.optionId || "base"}|${history.changedAt}`;
      const current = groups.get(key);
      if (current) current.changes.push(history);
      else groups.set(key, {
        key,
        productId: history.productId,
        productName: history.productName,
        optionName: history.optionName,
        changedAt: history.changedAt,
        changes: [history]
      });
    });
    return Array.from(groups.values()).sort((first, second) => second.changedAt.localeCompare(first.changedAt));
  }, [historyData.priceHistory]);

  const filtered = useMemo(() => grouped.filter((history) => {
    const haystack = `${history.productName} ${history.optionName || ""} ${history.changes.map((change) => priceFieldLabel(change.field)).join(" ")}`.toLowerCase();
    const monthValue = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "2-digit" }).format(new Date(history.changedAt.includes("T") ? history.changedAt : `${history.changedAt.replace(" ", "T")}Z`));
    return (!query.trim() || haystack.includes(query.trim().toLowerCase())) && (month === "all" || monthValue === month.padStart(2, "0"));
  }), [grouped, month, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => { setPage(1); }, [query, month, pageSize]);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);

  const groupByProductId = useMemo(() => {
    const mapping = new Map<string, ProductGroup>();
    groups.forEach((group) => group.items.forEach((item) => mapping.set(item.productId, group)));
    return mapping;
  }, [groups]);

  const historySections = useMemo(() => {
    const sections = new Map<string, { id: string; title: string; imageUrl: string | null; isBundle: boolean; histories: HistoryAdminGroup[] }>();
    paged.forEach((history) => {
      const group = groupByProductId.get(history.productId);
      const id = group?.id ?? "ungrouped";
      const current = sections.get(id);
      if (current) {
        current.histories.push(history);
      } else {
        sections.set(id, {
          id,
          title: group?.name ?? "일반 상품 변경",
          imageUrl: group?.imageUrl ?? history.changes[0]?.productImageUrl ?? null,
          isBundle: Boolean(group),
          histories: [history]
        });
      }
    });
    return Array.from(sections.values()).sort((first, second) => Number(second.isBundle) - Number(first.isBundle));
  }, [groupByProductId, paged]);

  const renderHistoryRow = (history: HistoryAdminGroup) => {
    const increased = history.changes.some((change) => change.newPrice > change.oldPrice);
    const decreased = history.changes.some((change) => change.newPrice < change.oldPrice);
    const tone = increased && !decreased ? "increase" : !increased && decreased ? "decrease" : "mixed";
    return (
      <tr className={tone} key={history.key}>
        <td data-label="변경일시">{formatDateTime(history.changedAt)}</td>
        <td data-label="상품·옵션" className="history-product-cell"><span className="history-product-image">{history.changes[0]?.productImageUrl ? <img src={history.changes[0].productImageUrl} alt="" /> : <Boxes size={16} />}</span><span><strong>{history.productName}</strong>{history.optionName ? <small>{history.optionName}</small> : null}</span></td>
        <td data-label="변경 항목"><div className="history-change-stack">{history.changes.map((change) => <span className={`status-pill ${change.newPrice > change.oldPrice ? "increase" : "decrease"}`} key={change.id}>{priceFieldLabel(change.field)} {change.newPrice > change.oldPrice ? "인상" : "인하"}</span>)}</div></td>
        <td data-label="이전 가격"><div className="history-change-stack">{history.changes.map((change) => <del key={change.id}>{formatPrice(change.oldPrice)}</del>)}</div></td>
        <td data-label="변경 가격"><div className="history-change-stack">{history.changes.map((change) => <b className="history-new-price" key={change.id}>{formatPrice(change.newPrice)}</b>)}</div></td>
        <td data-label="증감액"><div className="history-change-stack">{history.changes.map((change) => { const increasedChange = change.newPrice > change.oldPrice; return <strong className={`history-difference ${increasedChange ? "increase" : "decrease"}`} key={change.id}>{increasedChange ? <ArrowUp size={14} /> : <ArrowDown size={14} />}{formatPrice(Math.abs(change.newPrice - change.oldPrice))}</strong>; })}</div></td>
        <td data-label="관리자">{history.changes[0]?.changedBy || "-"}</td>
      </tr>
    );
  };

  return (
    <>
      <div className="admin-page-heading"><div><span>AUDIT LOG</span><h1>가격변동 이력</h1><p>한 번의 저장에서 여러 가격이 바뀌어도 상품·옵션별로 한 건으로 묶어 표시합니다.</p></div></div>
      <section className="admin-card">
        {historyLoading ? <div className="admin-loading inline compact"><div className="spinner" /><span>가격변동 이력을 불러오는 중…</span></div> : <>
          <div className="history-filter-toolbar"><div className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상품명·옵션명 검색" /></div><select value={month} onChange={(event) => setMonth(event.target.value)}><option value="all">전체 월</option>{Array.from({ length: 12 }, (_, index) => index + 1).map((value) => <option key={value} value={String(value)}>{value}월</option>)}</select><PageSizeInput value={pageSize} onChange={setPageSize} label="가격변동 이력 페이지당 표시 수" suffix="개" storageKey="admin-history" /><span>{filtered.length}건</span></div>
          <div className="history-group-list">
            {historySections.map((section) => {
              const expanded = expandedGroups[section.id] ?? false;
              return <section className={`history-group-card ${expanded ? "open" : ""}`} key={section.id}>
                <button type="button" className="history-group-heading" onClick={() => setExpandedGroups((state) => ({ ...state, [section.id]: !expanded }))} aria-expanded={expanded}>
                  <span className="history-group-image">{section.imageUrl ? <img src={section.imageUrl} alt="" /> : <Boxes size={18} />}</span>
                  <span><small>{section.isBundle ? "옵션 묶음" : "일반 상품"}</small><strong>{section.title}</strong><em>{section.histories.length}건의 가격변동</em></span>
                  <ChevronDown size={18} />
                </button>
                {expanded && <div className="history-group-body"><div className="admin-table-wrap history-admin-wrap"><table className="admin-table history-admin-table"><thead><tr><th>변경일시</th><th>상품·옵션</th><th>변경 항목</th><th>이전 가격</th><th>변경 가격</th><th>증감액</th><th>관리자</th></tr></thead><tbody>{section.histories.map(renderHistoryRow)}</tbody></table></div></div>}
              </section>;
            })}
            {historySections.length === 0 && <div className="empty-admin">조건에 맞는 가격변동 이력이 없습니다.</div>}
          </div>
          {filtered.length > 0 && <div className="catalog-pagination admin-history-pagination"><span>{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)}개 <small>/ 총 {filtered.length}건</small></span><nav aria-label="가격변동 이력 페이지"><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1} aria-label="이전 가격변동 이력 페이지"><ChevronLeft size={15} /></button>{Array.from({ length: pageCount }, (_, index) => index + 1).map((value) => <button type="button" className={value === currentPage ? "active" : ""} key={value} onClick={() => setPage(value)}>{value}</button>)}<button type="button" onClick={() => setPage((value) => Math.min(pageCount, value + 1))} disabled={currentPage === pageCount} aria-label="다음 가격변동 이력 페이지"><ChevronRight size={15} /></button></nav></div>}
        </>}
      </section>
    </>
  );
}

type HistoryAdminGroup = {
  key: string;
  productId: string;
  productName: string;
  optionName: string | null;
  changedAt: string;
  changes: PriceHistory[];
};

// 입점 신청 진행 단계 필터: "active" = 연락 완료 + 상담·협의 중(공급사 DB 요약의 "진행 중")
const matchesStage = (stage: PartnerStage, filter: "all" | "active" | PartnerStage) => filter === "all" || (filter === "active" ? stage === "contacted" || stage === "negotiating" : stage === filter);

function SourcingAdmin({ data, refresh }: { data: AdminCatalogData; refresh: () => Promise<void> }) {
  const [sourcingData, setSourcingData] = useState<AdminCatalogData>(data);
  const [sourcingLoading, setSourcingLoading] = useState(data.sourcingRequests.length === 0);
  // 알림 메일의 "관리자에서 보기"(/admin/sourcing?partner=신청 id)로 오면 입점 신청 탭에서 그 신청 상세를 엽니다.
  const [deepLinkId] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get("partner");
    } catch {
      return null;
    }
  });
  const deepLinkHandled = useRef(false);
  const [kind, setKind] = useState<"sourcing" | "partner">(() => (deepLinkId ? "partner" : "sourcing"));
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | SourcingRequest["status"]>("all");
  // 입점 신청은 진행 단계(접수 → 연락 완료 → 상담·협의 중 → 입점 성공/거래 실패)로 나눠 봅니다. "active" = 연락 완료 + 상담·협의 중
  const [stageFilter, setStageFilter] = useState<"all" | "active" | PartnerStage>("all");
  const [selectedRequest, setSelectedRequest] = useState<SourcingRequest | null>(null);
  const [pageSize, setPageSize] = useState(() => readStoredPageSize("admin-requests", 5));
  const [page, setPage] = useState(1);
  const loadSourcing = async () => {
    setSourcingLoading(true);
    try {
      const response = await apiFetch("/catalog/admin/sourcing", { silent: true });
      if (response.ok) {
        const next = await readData<AdminCatalogData>(response);
        // 다른 메뉴에 갔다 돌아올 때 지운·바뀐 신청이 잠깐 예전 값으로 보이지 않게 캐시도 맞춥니다.
        adminDataCache.set("sourcing", next);
        setSourcingData(next);
      }
    } finally {
      setSourcingLoading(false);
    }
  };
  useEffect(() => { void loadSourcing(); }, []);
  useEffect(() => {
    if (!deepLinkId || deepLinkHandled.current || sourcingLoading) return;
    const target = sourcingData.sourcingRequests.find((request) => request.id === deepLinkId);
    if (!target) return;
    deepLinkHandled.current = true;
    setSelectedRequest(target);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("partner");
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {
      // 주소 정리는 못 해도 상세는 열립니다.
    }
  }, [deepLinkId, sourcingLoading, sourcingData.sourcingRequests]);

  const statusLabel = (value: SourcingRequest["status"]) => (
    value === "received" ? "접수" : value === "reviewing" ? "검토중" : "완료"
  );

  const typeOf = (request: SourcingRequest) => request.requestType ?? "sourcing";
  const stageOf = (request: SourcingRequest): PartnerStage => request.deal?.stage ?? "received";
  const kindRequests = useMemo(() => sourcingData.sourcingRequests.filter((request) => typeOf(request) === kind), [sourcingData.sourcingRequests, kind]);
  const requestNumber = useMemo(() => new Map(kindRequests.map((request, index) => [request.id, `${kind === "partner" ? "PT" : "SR"}-${String(kindRequests.length - index).padStart(4, "0")}`])), [kindRequests, kind]);
  const filtered = useMemo(() => kindRequests.filter((request) => {
    const keyword = query.trim().toLowerCase();
    const matchesQuery = !keyword || `${request.productName} ${request.requesterName} ${request.contact} ${request.desiredPrice || ""} ${request.details || ""} ${request.companyName || ""} ${request.email || ""} ${request.businessType || ""} ${request.deal?.contractMemo || ""}`.toLowerCase().includes(keyword);
    const matchesStatus = kind === "partner" ? matchesStage(stageOf(request), stageFilter) : status === "all" || request.status === status;
    return matchesQuery && matchesStatus;
  }), [kindRequests, query, status, stageFilter, kind]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedRequests = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => {
    setPage(1);
  }, [query, status, stageFilter, pageSize, kind]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const counts = {
    all: kindRequests.length,
    received: kindRequests.filter((request) => request.status === "received").length,
    reviewing: kindRequests.filter((request) => request.status === "reviewing").length,
    completed: kindRequests.filter((request) => request.status === "completed").length
  };
  const stageCounts = Object.fromEntries([["all", kindRequests.length], ...PARTNER_STAGES.map((stage) => [stage, kindRequests.filter((request) => stageOf(request) === stage).length])]) as Record<"all" | PartnerStage, number>;
  // 공급사 DB 요약: 새 신청(연락 전) · 진행 중 · 입점 성공 · 거래 실패. 누르면 그 묶음만 보여 줍니다.
  const partnerContracts = kindRequests.filter((request) => request.deal?.stage === "contracted");
  const partnerGroups = [
    { key: "received", filter: "received" as const, label: "새 신청", count: stageCounts.received, unit: "건", hint: "연락 전 · 알림 메일로 먼저 확인" },
    { key: "active", filter: "active" as const, label: "진행 중", count: stageCounts.contacted + stageCounts.negotiating, unit: "곳", hint: [`연락 완료 ${stageCounts.contacted}`, `상담·협의 중 ${stageCounts.negotiating}`] },
    { key: "contracted", filter: "contracted" as const, label: "입점 성공", count: stageCounts.contracted, unit: "곳", hint: [`수수료 위탁 ${partnerContracts.filter((request) => request.deal?.contractType === "commission").length}`, `매입 ${partnerContracts.filter((request) => request.deal?.contractType === "wholesale").length}`, `기타 ${partnerContracts.filter((request) => request.deal?.contractType === "other").length}`] },
    { key: "declined", filter: "declined" as const, label: "거래 실패", count: stageCounts.declined, unit: "곳", hint: "실패 사유는 상담·계약 메모에" }
  ];
  // 입점 신청 DB를 엑셀(CSV, 한글 깨짐 방지 BOM)로 내려받습니다: 진행 단계·계약 조건·상담 메모 포함
  const exportPartnersCsv = () => {
    const cell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const header = ["접수번호", "접수일", "업체명", "업종", "주요 상품", "담당자", "연락처", "이메일", "진행 단계", "계약 형태", "수수료율(%)", "연락일", "종료일", "상담 메모", "업체 정보·소개", "홈페이지", "공급사 등록", "공급사 센터 아이디"];
    const rows = filtered.map((request) => {
      const deal = request.deal;
      return [
        requestNumber.get(request.id), request.createdAt.slice(0, 10), request.companyName, request.businessType, request.productName, request.requesterName, request.contact, request.email,
        PARTNER_STAGE_LABELS[stageOf(request)], deal?.stage === "contracted" && deal.contractType ? PARTNER_CONTRACT_LABELS[deal.contractType] : "", deal?.stage === "contracted" && deal.contractType === "commission" ? deal.commissionRate ?? "" : "",
        deal?.contactedAt?.slice(0, 10), deal?.closedAt?.slice(0, 10), deal?.contractMemo, request.details, request.referenceUrl,
        request.supplierLink?.linked ? request.supplierLink.supplierName : "", request.supplierLink?.linked ? request.supplierLink.username ?? "" : ""
      ].map(cell).join(",");
    });
    const blob = new Blob([`\uFEFF${[header.map(cell).join(","), ...rows].join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `두고푸드_입점신청_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const kindCounts = {
    sourcing: sourcingData.sourcingRequests.filter((request) => typeOf(request) === "sourcing").length,
    partner: sourcingData.sourcingRequests.filter((request) => typeOf(request) === "partner").length
  };
  const mailLabel = (value: SourcingRequest["emailStatus"]) => value === "sent" ? "제안서 메일 발송" : value === "failed" ? "메일 발송 실패" : value === "skipped" ? "메일 미발송" : "-";
  const [proposalBusy, setProposalBusy] = useState<"" | "pdf" | "mail">("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  // 신청서 업체명이 들어간 입점 제안서 PDF를 내려받습니다.
  const downloadProposal = async (request: SourcingRequest) => {
    setProposalBusy("pdf");
    try {
      const response = await apiFetch(`/catalog/admin/partner/${request.id}/proposal`);
      if (!response.ok) throw new Error("제안서 PDF를 만들지 못했습니다.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `두고푸드_입점제안서_${(request.companyName || request.productName).replace(/[\\/:*?"<>|]+/g, " ").slice(0, 40)}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "제안서 PDF를 받지 못했습니다.");
    } finally {
      setProposalBusy("");
    }
  };
  const mailProposal = async (request: SourcingRequest) => {
    setProposalBusy("mail");
    try {
      const response = await apiFetch(`/catalog/admin/partner/${request.id}/proposal-mail`, { method: "POST" });
      const payload = await readData<{ request: SourcingRequest }>(response);
      setSelectedRequest((current) => ({ ...payload.request, deal: current?.deal ?? payload.request.deal ?? null }));
      if (payload.request.emailStatus === "sent") toast.success(`${payload.request.email}(으)로 입점 제안서를 보냈습니다.`);
      else if (payload.request.emailStatus === "skipped") toast.error("메일 발송 설정(Gmail 앱 비밀번호 SMTP_USER·SMTP_PASS 또는 RESEND_API_KEY)이 없어 보내지 못했습니다. 제안서 PDF를 받아 직접 보내 주세요.");
      else toast.error("메일 발송에 실패했습니다. 잠시 뒤 다시 시도하거나 PDF를 받아 직접 보내 주세요.");
      await loadSourcing();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "제안서 메일을 보내지 못했습니다.");
    } finally {
      setProposalBusy("");
    }
  };
  // 테스트로 넣은 신청 등 필요 없는 요청을 완전히 지웁니다(관리자 전용 API, 입점 신청이면 진행 단계·상담 메모도 함께 삭제, 되돌릴 수 없음).
  const removeRequest = async (request: SourcingRequest) => {
    const partner = typeOf(request) === "partner";
    const name = partner ? request.companyName || request.productName : request.productName;
    const kindLabel = partner ? "입점 신청" : "소싱 요청";
    const detail = partner ? "진행 단계·계약 조건·상담 메모까지 모두 지워지고 되돌릴 수 없습니다." : "삭제하면 되돌릴 수 없습니다.";
    if (!window.confirm(`'${name}' ${kindLabel}을 삭제할까요?\n\n${detail}`)) return;
    setDeleteBusy(true);
    let deleted = false;
    try {
      const response = await apiFetch(`/catalog/admin/sourcing/${encodeURIComponent(request.id)}`, { method: "DELETE" });
      await readData<{ deleted: { id: string } }>(response);
      deleted = true;
      toast.success(`'${name}' ${kindLabel}을 삭제했습니다.`);
      setSelectedRequest(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "삭제하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setDeleteBusy(false);
    }
    // 화면 전체 새로고침(refresh)은 로딩 화면을 거치며 탭이 "소싱 요청"으로 돌아가므로, 목록만 다시 불러와 보던 탭·필터를 유지합니다.
    // (목록을 못 불러와도 삭제는 이미 끝났으므로 실패 안내를 띄우지 않습니다.)
    if (deleted) await loadSourcing().catch(() => undefined);
  };
  const isPartner = kind === "partner";

  const update = async (request: SourcingRequest, status: SourcingRequest["status"]) => {
    const response = await apiFetch(`/catalog/admin/sourcing/${request.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
    if (!response.ok) return;
    toast.success("처리 상태를 변경했습니다.");
    setSelectedRequest((current) => current?.id === request.id ? { ...current, status, updatedAt: new Date().toISOString() } : current);
    await Promise.all([loadSourcing(), refresh()]);
  };
  return (
    <>
      <div className="admin-page-heading"><div><span>PARTNER & SOURCING</span><h1>입점·소싱 요청</h1><p>소싱 요청과 입점 신청을 탭으로 나눠 확인하고, 상세 팝업에서 처리 상태를 관리합니다.</p></div></div>
      <div className="request-kind-tabs" role="tablist" aria-label="요청 종류">
        <button type="button" role="tab" aria-selected={kind === "sourcing"} className={kind === "sourcing" ? "active" : ""} onClick={() => { setKind("sourcing"); setStatus("all"); setStageFilter("all"); }}><PackagePlus size={17} /> 소싱 요청 <small>{kindCounts.sourcing}</small></button>
        <button type="button" role="tab" aria-selected={kind === "partner"} className={kind === "partner" ? "active" : ""} onClick={() => { setKind("partner"); setStatus("all"); setStageFilter("all"); }}><Store size={17} /> 입점 신청 <small>{kindCounts.partner}</small></button>
      </div>
      {isPartner && kindRequests.length > 0 && (
        <div className="partner-db-summary" aria-label="공급사 DB 요약">
          {partnerGroups.map((group) => (
            <button key={group.key} type="button" className={`partner-db-card is-${group.key}${stageFilter === group.filter ? " active" : ""}`} onClick={() => setStageFilter(stageFilter === group.filter ? "all" : group.filter)} aria-pressed={stageFilter === group.filter}>
              <span>{group.label}</span>
              <strong>{group.count.toLocaleString("ko-KR")}<small>{group.unit}</small></strong>
              {/* 숫자 항목("기타 0")은 줄이 바뀌어도 이름과 숫자가 떨어지지 않게 묶습니다 */}
              <em>{Array.isArray(group.hint) ? group.hint.flatMap((part, index) => index > 0 ? [" · ", <span key={part}>{part}</span>] : [<span key={part}>{part}</span>]) : group.hint}</em>
            </button>
          ))}
        </div>
      )}
      <section className="admin-card request-board-card">
        <div className="request-board-toolbar">
          {isPartner ? (
            <div className="request-status-tabs partner-stage-tabs" aria-label="입점 신청 진행 단계 필터">
              {(["all", ...PARTNER_STAGES] as const).map((value) => (
                <button className={`${stageFilter === value ? "active" : ""} ${value === "all" ? "" : `is-${value}`}`} key={value} onClick={() => setStageFilter(value)}>
                  {value === "all" ? "전체" : PARTNER_STAGE_LABELS[value]}<small>{stageCounts[value]}</small>
                </button>
              ))}
            </div>
          ) : (
            <div className="request-status-tabs" aria-label="소싱 요청 상태 필터">
              {([
                ["all", "전체"],
                ["received", "접수"],
                ["reviewing", "검토중"],
                ["completed", "완료"]
              ] as const).map(([value, label]) => (
                <button className={status === value ? "active" : ""} key={value} onClick={() => setStatus(value)}>
                  {label}<small>{counts[value]}</small>
                </button>
              ))}
            </div>
          )}
          <div className="request-board-controls"><div className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={isPartner ? "업체명·상품·담당자·이메일 검색" : "상품명·요청자·연락처 검색"} /></div><PageSizeInput value={pageSize} onChange={setPageSize} label="입점·소싱 요청 페이지당 표시 수" suffix="개" storageKey="admin-requests" />{isPartner && <button type="button" className="request-export-button" onClick={exportPartnersCsv} disabled={filtered.length === 0}><Download size={15} /> 엑셀(CSV) 받기</button>}</div>
        </div>
        {sourcingLoading ? <div className="admin-loading inline compact"><div className="spinner" /><span>소싱 요청을 불러오는 중…</span></div> : kindRequests.length === 0 ? (
          <div className="empty-admin"><ClipboardList size={28} /><strong>{isPartner ? "접수된 입점 신청이 없습니다." : "접수된 소싱 요청이 없습니다."}</strong></div>
        ) : filtered.length === 0 ? (
          <div className="empty-admin"><Search size={28} /><strong>검색 조건에 맞는 요청이 없습니다.</strong></div>
        ) : (
          <div className="request-board-scroll">
            <table className="request-board-table">
              {isPartner
                ? <thead><tr><th>접수번호</th><th>진행 단계</th><th>업체·주요 상품</th><th>업종</th><th>계약 조건</th><th>담당자</th><th>핸드폰 번호</th><th>이메일</th><th>접수일</th><th>관리</th></tr></thead>
                : <thead><tr><th>접수번호</th><th>상태</th><th>요청 상품·내용</th><th>요청자</th><th>핸드폰 번호</th><th>희망가</th><th>접수일</th><th>관리</th></tr></thead>}
              <tbody>
                {pagedRequests.map((request, index) => (
                  <tr key={request.id} tabIndex={0} onClick={() => setSelectedRequest(request)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setSelectedRequest(request); }}>
                    <td data-label="접수번호"><span className="request-number">{requestNumber.get(request.id)}</span></td>
                    {isPartner
                      ? <td data-label="진행 단계"><span className={`partner-stage-pill is-${stageOf(request)}`}>{PARTNER_STAGE_LABELS[stageOf(request)]}</span></td>
                      : <td data-label="상태"><span className={`request-status ${request.status}`}>{statusLabel(request.status)}</span></td>}
                    {isPartner ? <>
                      <td data-label="업체·주요 상품"><div className="request-product"><strong>{request.companyName || "-"}</strong><small>{request.productName}</small></div></td>
                      <td data-label="업종"><span className="request-type-chip">{request.businessType || "-"}</span></td>
                      <td data-label="계약 조건">{partnerContractSummary(request.deal) ? <strong className="partner-contract-summary">{partnerContractSummary(request.deal)}</strong> : <span className="partner-contract-empty">-</span>}{request.supplierLink?.linked ? <span className="partner-supplier-badge" title={`공급사 관리: ${request.supplierLink.supplierName}`}>공급사 등록{request.supplierLink.hasAccount ? " · 계정" : ""}</span> : null}</td>
                      <td data-label="담당자"><strong>{request.requesterName}</strong></td>
                      <td data-label="핸드폰 번호"><a className="request-contact" href={`tel:${request.contact.replace(/[^0-9+]/g, "")}`} onClick={(event) => event.stopPropagation()}>{request.contact}</a></td>
                      <td data-label="이메일"><div className="request-email"><a href={`mailto:${request.email ?? ""}`} title={request.email ?? undefined} onClick={(event) => event.stopPropagation()}>{request.email || "-"}</a><small className={`mail-status ${request.emailStatus ?? ""}`}>{mailLabel(request.emailStatus)}</small></div></td>
                    </> : <>
                      <td data-label="요청 상품"><div className="request-product"><strong>{request.productName}</strong><small>{request.details || "상세 요청 없음"}</small></div></td>
                      <td data-label="요청자"><strong>{request.requesterName}</strong></td>
                      <td data-label="핸드폰 번호"><a className="request-contact" href={`tel:${request.contact.replace(/[^0-9+]/g, "")}`}>{request.contact}</a></td>
                      <td data-label="희망가">{request.desiredPrice || "-"}</td>
                    </>}
                    <td data-label="접수일">{request.createdAt.slice(0, 10)}</td>
                    <td data-label="관리"><button className="request-board-action" onClick={(event) => { event.stopPropagation(); setSelectedRequest(request); }}>상세보기 <ChevronRight size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {filtered.length > 0 && <div className="catalog-pagination admin-request-pagination"><span>{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)}개 <small>/ 총 {filtered.length}개</small></span><nav aria-label="소싱 요청 페이지"><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1} aria-label="이전 소싱 요청 페이지"><ChevronLeft size={15} /></button>{Array.from({ length: pageCount }, (_, index) => index + 1).map((value) => <button type="button" className={value === currentPage ? "active" : ""} key={value} onClick={() => setPage(value)}>{value}</button>)}<button type="button" onClick={() => setPage((value) => Math.min(pageCount, value + 1))} disabled={currentPage === pageCount} aria-label="다음 소싱 요청 페이지"><ChevronRight size={15} /></button></nav></div>}
      </section>
      {selectedRequest && (
        <div className="editor-overlay" role="presentation" onMouseDown={() => setSelectedRequest(null)}>
          <section className="request-detail-modal" role="dialog" aria-modal="true" aria-labelledby="sourcing-detail-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="editor-header">
              <div><span>{typeOf(selectedRequest) === "partner" ? "PARTNER APPLICATION DETAIL" : "SOURCING REQUEST DETAIL"}</span><h2 id="sourcing-detail-title">{typeOf(selectedRequest) === "partner" ? selectedRequest.companyName || selectedRequest.productName : selectedRequest.productName}</h2></div>
              <button type="button" onClick={() => setSelectedRequest(null)} aria-label="소싱 요청 상세 닫기"><X size={21} /></button>
            </div>
            <dl className="request-detail-grid">
              <div><dt>현재 상태</dt><dd><span className={`request-status ${selectedRequest.status}`}>{statusLabel(selectedRequest.status)}</span></dd></div>
              <div><dt>접수일시</dt><dd>{selectedRequest.createdAt.slice(0, 16).replace("T", " ")}</dd></div>
              {typeOf(selectedRequest) === "partner" ? <>
                <div><dt>업종</dt><dd>{selectedRequest.businessType || "-"}</dd></div>
                <div><dt>주요 상품</dt><dd>{selectedRequest.productName}</dd></div>
                <div><dt>담당자</dt><dd>{selectedRequest.requesterName}</dd></div>
                <div><dt>연락처</dt><dd><a href={`tel:${selectedRequest.contact.replace(/[^0-9+]/g, "")}`}>{selectedRequest.contact}</a></dd></div>
                <div><dt>이메일</dt><dd>{selectedRequest.email ? <a href={`mailto:${selectedRequest.email}`}>{selectedRequest.email}</a> : "-"}</dd></div>
                <div><dt>자동 안내 메일</dt><dd>{mailLabel(selectedRequest.emailStatus)}{selectedRequest.emailSentAt ? ` · ${selectedRequest.emailSentAt.slice(0, 16).replace("T", " ")}` : ""}</dd></div>
                <div><dt>홈페이지·스토어</dt><dd>{selectedRequest.referenceUrl ? <a href={selectedRequest.referenceUrl} target="_blank" rel="noreferrer">링크 열기</a> : "-"}</dd></div>
              </> : <>
                <div><dt>요청자</dt><dd>{selectedRequest.requesterName}</dd></div>
                <div><dt>연락처</dt><dd>{selectedRequest.contact}</dd></div>
                <div><dt>희망 공급가</dt><dd>{selectedRequest.desiredPrice || "-"}</dd></div>
                <div><dt>참고 URL</dt><dd>{selectedRequest.referenceUrl ? <a href={selectedRequest.referenceUrl} target="_blank" rel="noreferrer">참고 링크 열기</a> : "-"}</dd></div>
              </>}
            </dl>
            <p className="request-detail-note">{selectedRequest.details || (typeOf(selectedRequest) === "partner" ? "업체·상품 소개가 입력되지 않았습니다." : "상세 요청이 입력되지 않았습니다.")}</p>
            {typeOf(selectedRequest) === "partner" && (
              <div className="request-proposal-actions">
                <div><strong><FileText size={16} /> 입점 제안서</strong><small>인쇄용 입점 제안서(A4 가로 13쪽: 판매 수수료 10%·정산 달력·주문 처리·CS) 표지에 신청 업체명이 들어갑니다.</small></div>
                <button type="button" onClick={() => void downloadProposal(selectedRequest)} disabled={proposalBusy !== ""}><Download size={15} /> {proposalBusy === "pdf" ? "만드는 중…" : "제안서 PDF 받기"}</button>
                <button type="button" className="primary" onClick={() => void mailProposal(selectedRequest)} disabled={proposalBusy !== "" || !selectedRequest.email}><Mail size={15} /> {proposalBusy === "mail" ? "보내는 중…" : selectedRequest.emailStatus === "sent" ? "제안서 메일 다시 보내기" : "제안서 메일 보내기"}</button>
              </div>
            )}
            {typeOf(selectedRequest) === "partner" ? (
              <>
                <PartnerDealEditor
                  key={`${selectedRequest.id}-${selectedRequest.deal?.updatedAt ?? "new"}`}
                  request={selectedRequest}
                  onSaved={async (next) => { setSelectedRequest(next); await loadSourcing(); }}
                />
                {/* 입점 성공 → 공급사 등록·정산 방식·계정(2026-11-25) */}
                <Suspense fallback={<div className="admin-loading inline"><div className="spinner" /><span>공급사 등록 칸을 여는 중…</span></div>}>
                  <PartnerSupplierPanel
                    key={`${selectedRequest.id}-supplier-${selectedRequest.supplierLink?.supplierId ?? "none"}-${selectedRequest.deal?.updatedAt ?? "new"}`}
                    request={selectedRequest}
                    onSaved={async (next) => { setSelectedRequest(next); await loadSourcing(); }}
                  />
                </Suspense>
              </>
            ) : (
              <div className="request-detail-actions">
                {([
                  ["received", "접수"],
                  ["reviewing", "검토중"],
                  ["completed", "완료"]
                ] as const).map(([value, label]) => (
                  <button className={selectedRequest.status === value ? "active" : ""} key={value} onClick={() => void update(selectedRequest, value)}>{label}</button>
                ))}
              </div>
            )}
            <div className="request-delete-zone">
              <div>
                <strong>{typeOf(selectedRequest) === "partner" ? "이 입점 신청 삭제" : "이 소싱 요청 삭제"}</strong>
                <small>{typeOf(selectedRequest) === "partner" ? "테스트로 넣은 신청처럼 필요 없는 기록을 완전히 지웁니다. 진행 단계·상담 메모도 함께 지워지고 되돌릴 수 없습니다." : "테스트로 넣은 요청처럼 필요 없는 기록을 완전히 지웁니다. 되돌릴 수 없습니다."}</small>
              </div>
              <button type="button" className="request-delete-button" onClick={() => void removeRequest(selectedRequest)} disabled={deleteBusy}><Trash2 size={15} /> {deleteBusy ? "삭제 중…" : "삭제하기"}</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

// 입점 신청 진행 단계·계약 조건 편집: 접수 → 연락 완료 → 상담·협의 중 → 입점 성공(수수료 % / 일반 도소매 / 기타) 또는 거래 실패
function PartnerDealEditor({ request, onSaved }: { request: SourcingRequest; onSaved: (request: SourcingRequest) => Promise<void> }) {
  const deal = request.deal ?? null;
  const [stage, setStage] = useState<PartnerStage>(deal?.stage ?? "received");
  const [contractType, setContractType] = useState<PartnerContractType | "">(deal?.contractType ?? "");
  const [rate, setRate] = useState(deal?.commissionRate != null ? String(deal.commissionRate) : "");
  const [memo, setMemo] = useState(deal?.contractMemo ?? "");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const stepIndex = PARTNER_STAGES.indexOf(stage);
  const formatAt = (value?: string | null) => (value ? value.slice(0, 16).replace("T", " ") : "-");
  const save = async () => {
    if (stage === "contracted" && !contractType) { toast.error("계약 형태(수수료 위탁·일반 도소매·기타)를 골라 주세요."); return; }
    const rateNumber = Number(rate);
    if (stage === "contracted" && contractType === "commission" && (!rate.trim() || !Number.isFinite(rateNumber) || rateNumber <= 0 || rateNumber > 100)) { toast.error("수수료율을 0보다 크고 100 이하인 %로 입력해 주세요."); return; }
    setSaving(true);
    try {
      const response = await apiFetch(`/catalog/admin/partner/${request.id}/deal`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage,
          contractType: stage === "contracted" ? contractType || null : null,
          commissionRate: stage === "contracted" && contractType === "commission" ? rateNumber : null,
          contractMemo: memo.trim() || null,
          note: note.trim() || null
        })
      });
      const payload = await readData<{ request: SourcingRequest }>(response);
      toast.success(`진행 단계를 "${PARTNER_STAGE_LABELS[stage]}"(으)로 저장했습니다.`);
      setNote("");
      await onSaved(payload.request);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "진행 단계를 저장하지 못했습니다. 운영 배포(migration 030) 전 미리보기에서는 저장할 수 없습니다.");
    } finally {
      setSaving(false);
    }
  };
  const history = [...(deal?.history ?? [])].reverse();
  return (
    <section className="partner-deal-editor" aria-label="입점 진행 단계">
      <div className="partner-deal-head"><strong>진행 단계</strong><small>연락·상담·계약 결과를 단계별로 기록합니다. 입점 성공이면 계약 형태와 수수료율을, 거래 실패면 사유를 메모에 남겨 주세요.</small></div>
      <ol className="partner-stage-stepper">
        {PARTNER_STAGES.map((value, index) => (
          <li key={value}>
            <button type="button" className={`is-${value}${stage === value ? " is-current" : ""}${value !== "declined" && stage !== "declined" && index < stepIndex ? " is-done" : ""}`} onClick={() => setStage(value)} aria-pressed={stage === value}>
              <b>{value === "declined" ? "×" : index + 1}</b>{PARTNER_STAGE_LABELS[value]}
            </button>
          </li>
        ))}
      </ol>
      {stage === "contracted" && (
        <div className="partner-contract-form">
          <span className="partner-contract-label">계약 형태</span>
          <div className="partner-contract-types" role="radiogroup" aria-label="계약 형태">
            {PARTNER_CONTRACT_TYPES.map((type) => (
              <label key={type} className={contractType === type ? "is-active" : ""}><input type="radio" name="partner-contract-type" checked={contractType === type} onChange={() => setContractType(type)} /> {PARTNER_CONTRACT_LABELS[type]}</label>
            ))}
          </div>
          {contractType === "commission" && (
            <label className="partner-rate-field">수수료율
              <span><input type="number" inputMode="decimal" min="0.1" max="100" step="0.1" value={rate} onChange={(event) => setRate(event.target.value)} placeholder="예: 10" /> %</span>
              <span className="partner-rate-presets">{[5, 7, 10, 12, 15].map((value) => <button type="button" key={value} className={Number(rate) === value ? "is-active" : ""} onClick={() => setRate(String(value))}>{value}%</button>)}</span>
            </label>
          )}
        </div>
      )}
      <label className="partner-memo-field">상담·계약 메모<textarea rows={3} maxLength={2000} value={memo} onChange={(event) => setMemo(event.target.value)} placeholder="통화 내용, 계약 조건 협의 내용, 거래 실패 사유 등" /></label>
      <label className="partner-memo-field">이번 변경 기록(선택)<input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} placeholder="예: 11/7 대표님과 통화, 다음 주 샘플 발송" /></label>
      <div className="partner-deal-dates"><span>연락일 <b>{formatAt(deal?.contactedAt)}</b></span><span>입점 성공·거래 실패일 <b>{formatAt(deal?.closedAt)}</b></span><span>현재 <b>{partnerContractSummary(deal) || PARTNER_STAGE_LABELS[deal?.stage ?? "received"]}</b></span></div>
      <div className="partner-deal-save"><button type="button" className="primary-action" onClick={() => void save()} disabled={saving}><Save size={16} /> {saving ? "저장 중…" : "진행 상황 저장"}</button></div>
      {history.length > 0 && (
        <ol className="partner-deal-history" aria-label="진행 기록">
          {history.map((item, index) => (
            <li key={`${item.at}-${index}`}><time>{formatAt(item.at)}</time><span className={`partner-stage-pill is-${item.stage}`}>{PARTNER_STAGE_LABELS[item.stage]}</span>{item.stage === "contracted" && item.contractType ? <b>{partnerContractSummary({ stage: "contracted", contractType: item.contractType, commissionRate: item.commissionRate ?? null })}</b> : null}{item.memo ? <small>{item.memo}</small> : null}</li>
          ))}
        </ol>
      )}
    </section>
  );
}

// 관리자 > 사용방법 관리: 공급사 사용방법 화면이 쓰는 운영 기준과 사용법 영상 목록(content_settings "supplier_guide"). 입점 제안서 PDF는 디자인된 고정 문서입니다.
// 사용방법 관리: 공급사(운영 기준 + 사용법 영상) · 위탁셀러(사용법 영상) 탭. 공개 "사용방법" 화면이 이 값을 씁니다.
function UsageGuideAdmin({ data, refresh }: { data: AdminCatalogData; refresh: (silent?: boolean) => Promise<void> }) {
  const [audience, setAudience] = useState<"supplier" | "seller">("supplier");
  const supplier = audience === "supplier";
  return (
    <>
      <div className="admin-page-heading"><div><span>USAGE GUIDE</span><h1>사용방법 관리</h1><p>{supplier ? <>공개 사이트 "사용방법 &gt; 공급사" 화면이 아래 운영 기준을 그대로 씁니다. 비워 두면 기본 문구가 들어갑니다. 입점 제안서 PDF(인쇄용 13쪽)는 디자인된 고정 문서라 여기 값이 들어가지 않으니, 내용을 바꾸려면 개발 요청으로 다시 만들어 주세요.</> : <>공개 사이트 "사용방법 &gt; 위탁셀러" 화면의 사용법 영상 목록입니다. 발주 마감·송장 안내·CS 기준 문구는 "공지·필독" 메뉴의 공지사항 설정(발주 안내·CS 기준)을 함께 씁니다.</>}</p></div>
        <div className="usage-admin-links"><a href={supplier ? "/how-to/supplier" : "/how-to/seller"} target="_blank" rel="noreferrer"><ExternalLink size={15} /> 공개 화면 보기</a>{supplier && <a href="/api/catalog/partner-proposal" target="_blank" rel="noreferrer"><FileText size={15} /> 제안서 PDF 보기</a>}</div>
      </div>
      <div className="request-kind-tabs usage-admin-tabs" role="tablist" aria-label="사용방법 대상">
        <button type="button" role="tab" aria-selected={supplier} className={supplier ? "active" : ""} onClick={() => setAudience("supplier")}><Store size={17} /> 공급사</button>
        <button type="button" role="tab" aria-selected={!supplier} className={!supplier ? "active" : ""} onClick={() => setAudience("seller")}><ShoppingCart size={17} /> 위탁셀러</button>
      </div>
      {supplier ? <SupplierGuideAdmin data={data} refresh={refresh} /> : <SellerGuideAdmin data={data} refresh={refresh} />}
    </>
  );
}

// 사용법 영상 목록 편집(공급사·위탁셀러 공용): 묶음·제목·길이·설명·영상 주소, 순서 바꾸기·삭제·추가(최대 30개)
function GuideVideoEditor({ videos, groups, hasDemo, demoNote, onChange }: {
  videos: SupplierGuideVideo[];
  groups: readonly string[];
  hasDemo: (id: string) => boolean;
  demoNote: string;
  onChange: (videos: SupplierGuideVideo[]) => void;
}) {
  const setVideo = (index: number, patch: Partial<SupplierGuideVideo>) => onChange(videos.map((video, position) => position === index ? { ...video, ...patch } : video));
  const moveVideo = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= videos.length) return;
    const next = [...videos];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  const removeVideo = (index: number) => onChange(videos.filter((_, position) => position !== index));
  const addVideo = () => onChange([...videos, { id: `video-${Date.now().toString(36)}`, group: groups[Math.min(2, groups.length - 1)] ?? "", title: "새 영상", description: "", url: "", duration: "" }].slice(0, 30));
  const embedLabel = (url: string, id: string) => {
    if (!url.trim()) return hasDemo(id) ? { text: "주소 없음 · 기본 안내 영상(애니메이션) 재생", tone: "ok" } : { text: "주소 없음 · 준비 중으로 보임", tone: "muted" };
    const kind = supplierVideoEmbed(url).kind;
    return kind === "youtube" ? { text: "YouTube 영상", tone: "ok" } : kind === "vimeo" ? { text: "Vimeo 영상", tone: "ok" } : kind === "file" ? { text: "영상 파일", tone: "ok" } : kind === "link" ? { text: "링크(새 창으로 열림)", tone: "warn" } : { text: "https:// 주소를 확인해 주세요", tone: "bad" };
  };
  return (
    <section className="admin-card usage-admin-card">
      <div className="card-heading"><Icon3D name="clapper-board" tone="page" size="sm" className="card-heading-3d" /><div><h2>사용법 영상 ({videos.length}/30)</h2><p>{demoNote}</p></div></div>
      <div className="usage-admin-videos">
        {videos.map((video, index) => {
          const status = embedLabel(video.url, video.id);
          return (
            <article key={video.id} className="usage-admin-video">
              <span className="usage-admin-video-no">{index + 1}</span>
              <div className="usage-admin-video-fields">
                <label><span>묶음</span><select value={video.group} onChange={(event) => setVideo(index, { group: event.target.value })}>{[...groups, ...(groups.includes(video.group) ? [] : [video.group])].map((group) => <option key={group} value={group}>{group}</option>)}</select></label>
                <label><span>제목</span><input maxLength={80} value={video.title} onChange={(event) => setVideo(index, { title: event.target.value })} /></label>
                <label><span>길이</span><input maxLength={10} value={video.duration} placeholder="0:35" onChange={(event) => setVideo(index, { duration: event.target.value })} /></label>
                <label className="is-wide"><span>설명</span><input maxLength={160} value={video.description} onChange={(event) => setVideo(index, { description: event.target.value })} /></label>
                <label className="is-wide"><span>영상 주소</span><input maxLength={500} value={video.url} placeholder="https://youtu.be/… 또는 https://…/guide.mp4" onChange={(event) => setVideo(index, { url: event.target.value })} /><small className={`usage-embed-${status.tone}`}>{status.text}</small></label>
              </div>
              <div className="usage-admin-video-actions">
                <button type="button" onClick={() => moveVideo(index, -1)} disabled={index === 0} aria-label={`${video.title} 위로`}><ArrowUp size={14} /></button>
                <button type="button" onClick={() => moveVideo(index, 1)} disabled={index === videos.length - 1} aria-label={`${video.title} 아래로`}><ArrowDown size={14} /></button>
                <button type="button" className="danger" onClick={() => removeVideo(index)} aria-label={`${video.title} 삭제`}><Trash2 size={14} /></button>
              </div>
            </article>
          );
        })}
        <button type="button" className="usage-admin-add" onClick={addVideo} disabled={videos.length >= 30}><Plus size={15} /> 영상 추가</button>
      </div>
    </section>
  );
}

const cleanGuideVideos = (videos: SupplierGuideVideo[]) => videos.filter((video) => video.title.trim()).map((video) => ({ ...video, title: video.title.trim(), url: video.url.trim() }));

async function saveGuideSetting(key: string, value: unknown) {
  const response = await apiFetch("/catalog/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, value: JSON.stringify(value) }) });
  await readData(response);
}

function SupplierGuideAdmin({ data, refresh }: { data: AdminCatalogData; refresh: (silent?: boolean) => Promise<void> }) {
  const savedValue = data.settings?.[SUPPLIER_GUIDE_SETTING_KEY];
  const [draft, setDraft] = useState<SupplierGuideSettings>(() => parseSupplierGuide(savedValue));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setDraft(parseSupplierGuide(savedValue));
  }, [savedValue, dirty]);
  const termKeys = Object.keys(SUPPLIER_TERM_LABELS) as Array<keyof SupplierGuideTerms>;
  const setTerm = (key: keyof SupplierGuideTerms, value: string) => { setDirty(true); setDraft((current) => ({ ...current, [key]: value })); };
  const save = async () => {
    setSaving(true);
    try {
      await saveGuideSetting(SUPPLIER_GUIDE_SETTING_KEY, { ...draft, videos: cleanGuideVideos(draft.videos) } satisfies SupplierGuideSettings);
      setDirty(false);
      toast.success("공급사 사용방법 설정을 저장했습니다.");
      await refresh(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "설정을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <section className="admin-card usage-admin-card">
        <div className="card-heading"><Icon3D name="clipboard" tone="page" size="sm" className="card-heading-3d" /><div><h2>운영 기준(주문 처리·정산)</h2><p>마감 시간·정산 주기·지급일·판매 수수료 등을 실제 계약 조건에 맞게 확인해 주세요. 저장하면 사용방법 화면에 바로 반영됩니다.</p></div></div>
        <div className="usage-admin-terms">
          {termKeys.map((key) => (
            <label key={key} className={key === "taxInvoice" || key === "deductions" || key === "returnPolicy" || key === "settlementBasis" || key === "settlementOption" || key === "commission" || key === "settlementPayDay" ? "is-wide" : ""}>
              <span>{SUPPLIER_TERM_LABELS[key]}</span>
              {key === "taxInvoice" || key === "deductions" || key === "returnPolicy" || key === "commission" || key === "settlementOption"
                ? <textarea rows={2} maxLength={300} value={draft[key]} placeholder={DEFAULT_SUPPLIER_GUIDE[key]} onChange={(event) => setTerm(key, event.target.value)} />
                : <input maxLength={300} value={draft[key]} placeholder={DEFAULT_SUPPLIER_GUIDE[key]} onChange={(event) => setTerm(key, event.target.value)} />}
            </label>
          ))}
        </div>
      </section>
      <GuideVideoEditor
        videos={draft.videos}
        groups={SUPPLIER_VIDEO_GROUPS}
        hasDemo={hasSupplierDemo}
        demoNote="YouTube(일부 공개 가능)·Vimeo 주소나 mp4 영상 주소를 넣으면 공급사 화면에서 바로 재생됩니다. 주소가 없으면 기본 안내 영상 6편(메일 발주·송장 회신·정산 애니메이션)이 재생되고, 기본 영상이 없는 항목은 ‘영상 준비 중’으로 보입니다."
        onChange={(videos) => { setDirty(true); setDraft((current) => ({ ...current, videos })); }}
      />
      <div className="usage-admin-savebar">
        <button type="button" onClick={() => { setDirty(true); setDraft({ ...DEFAULT_SUPPLIER_GUIDE, videos: draft.videos }); }}>운영 기준 기본값으로</button>
        <button type="button" className="primary-action" onClick={() => void save()} disabled={saving}><Save size={16} /> {saving ? "저장 중…" : dirty ? "변경 내용 저장" : "저장하기"}</button>
      </div>
    </>
  );
}

function SellerGuideAdmin({ data, refresh }: { data: AdminCatalogData; refresh: (silent?: boolean) => Promise<void> }) {
  const savedValue = data.settings?.[SELLER_GUIDE_SETTING_KEY];
  const [draft, setDraft] = useState<SellerGuideSettings>(() => parseSellerGuide(savedValue));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setDraft(parseSellerGuide(savedValue));
  }, [savedValue, dirty]);
  const save = async () => {
    setSaving(true);
    try {
      await saveGuideSetting(SELLER_GUIDE_SETTING_KEY, { videos: cleanGuideVideos(draft.videos) } satisfies SellerGuideSettings);
      setDirty(false);
      toast.success("위탁셀러 사용법 영상을 저장했습니다.");
      await refresh(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "설정을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <GuideVideoEditor
        videos={draft.videos}
        groups={SELLER_VIDEO_GROUPS}
        hasDemo={hasSellerDemo}
        demoNote="YouTube·Vimeo 주소나 mp4 영상 주소를 넣으면 위탁셀러 화면에서 바로 재생됩니다. 주소가 없으면 기본 안내 영상 8편(단가표·도매몰 주문 입력·엑셀 주문·송장·취소·반품 애니메이션)이 재생되고, 기본 영상이 없는 항목은 ‘영상 준비 중’으로 보입니다."
        onChange={(videos) => { setDirty(true); setDraft({ videos }); }}
      />
      <div className="usage-admin-savebar">
        <button type="button" onClick={() => { setDirty(true); setDraft(parseSellerGuide(null)); }}>기본 영상 목록으로</button>
        <button type="button" className="primary-action" onClick={() => void save()} disabled={saving}><Save size={16} /> {saving ? "저장 중…" : dirty ? "변경 내용 저장" : "저장하기"}</button>
      </div>
    </>
  );
}

type BackupFileItem = { pathname: string; size: number; uploadedAt: string };
type BackupOverview = { storageConfigured: boolean; keepDays: number; files: BackupFileItem[] };

function formatBytes(value: number) {
  if (value < 1024) return `${value}B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)}KB`;
  return `${(value / 1024 / 1024).toFixed(1)}MB`;
}

async function saveResponseFile(response: Response, fallbackName: string) {
  const disposition = response.headers.get("Content-Disposition") || "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] || fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function BackupAdmin() {
  const [overview, setOverview] = useState<BackupOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"" | "run" | "export" | string>("");

  const load = async () => {
    setLoading(true);
    try {
      setOverview(await readData<BackupOverview>(await apiFetch("/backup/admin")));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "백업 목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const runNow = async () => {
    setBusy("run");
    try {
      const result = await readData<{ file: BackupFileItem; tables: Record<string, number> }>(await apiFetch("/backup/admin/run", { method: "POST" }));
      toast.success(`백업을 저장했습니다. (상품 ${(result.tables.products ?? 0).toLocaleString("ko-KR")}건 포함)`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "백업을 저장하지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const exportNow = async () => {
    setBusy("export");
    try {
      const response = await apiFetch("/backup/admin/export");
      if (!response.ok) { await readData(response); return; }
      await saveResponseFile(response, "doogofood-db-backup.json.gz");
      toast.success("현재 DB 백업 파일을 내려받았습니다.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "백업 파일을 만들지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const download = async (file: BackupFileItem) => {
    setBusy(file.pathname);
    try {
      const response = await apiFetch(`/backup/admin/download?path=${encodeURIComponent(file.pathname)}`);
      if (!response.ok) { await readData(response); return; }
      await saveResponseFile(response, file.pathname.split("/").pop() || "backup.json.gz");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "백업 파일을 내려받지 못했습니다.");
    } finally {
      setBusy("");
    }
  };

  const files = overview?.files ?? [];
  const latest = files[0];

  return <><div className="admin-page-heading"><div><span>DATABASE BACKUP</span><h1>DB 백업</h1><p>상품·카테고리·가격변동·공지·입점/소싱 요청 등 운영 데이터를 매일 새벽 3시(한국시간)에 자동으로 백업합니다.</p></div><div className="backup-heading-actions"><button type="button" onClick={() => void exportNow()} disabled={busy !== ""}><Download size={16} /> {busy === "export" ? "만드는 중…" : "지금 내려받기"}</button>{overview?.storageConfigured && <button className="primary-action" type="button" onClick={() => void runNow()} disabled={busy !== ""}><DatabaseBackup size={16} /> {busy === "run" ? "백업 중…" : "지금 백업 저장"}</button>}</div></div>
    <section className="admin-card backup-card">
      <div className="backup-summary">
        <div><span>자동 백업</span><strong>{overview?.storageConfigured ? "매일 03:00" : "저장소 미연결"}</strong><small>{overview?.storageConfigured ? `최근 ${overview.keepDays}개 보관 · 비공개 저장소` : "지금 내려받기만 사용할 수 있습니다."}</small></div>
        <div><span>마지막 백업</span><strong>{latest ? formatDateTime(latest.uploadedAt) : "-"}</strong><small>{latest ? formatBytes(latest.size) : "아직 저장된 백업이 없습니다."}</small></div>
        <div><span>보관 중</span><strong>{files.length}개</strong><small>로그인 계정·API 키는 백업에서 제외</small></div>
      </div>
      {loading ? <div className="admin-loading inline"><div className="spinner" /><span>백업 목록을 불러오는 중…</span></div> : files.length === 0 ? <div className="empty-state"><DatabaseBackup size={28} /><strong>저장된 백업이 없습니다.</strong><span>{overview?.storageConfigured ? "매일 새벽 자동으로 쌓이며, \"지금 백업 저장\"으로 바로 만들 수도 있습니다." : "\"지금 내려받기\"로 현재 데이터를 파일로 받아 보관해 주세요."}</span></div> : <div className="admin-table-wrap"><table className="admin-table backup-table stackable-table"><thead><tr><th>백업 파일</th><th>저장 시각</th><th>크기</th><th>관리</th></tr></thead><tbody>{files.map((file) => <tr key={file.pathname}><td data-label="백업 파일" className="stack-wide"><strong>{file.pathname.split("/").pop()}</strong></td><td data-label="저장 시각">{formatDateTime(file.uploadedAt)}</td><td data-label="크기">{formatBytes(file.size)}</td><td data-label="관리" className="stack-wide"><div className="row-actions"><button type="button" onClick={() => void download(file)} disabled={busy !== ""}><Download size={14} /> {busy === file.pathname ? "받는 중…" : "내려받기"}</button></div></td></tr>)}</tbody></table></div>}
      <p className="backup-note">백업 파일(.json.gz)은 복원용 원본 데이터입니다. 복원이 필요하면 해당 파일을 전달해 주세요. 원가 등 비공개 정보가 들어 있으니 외부에 공유하지 마세요.</p>
    </section>
  </>;
}
