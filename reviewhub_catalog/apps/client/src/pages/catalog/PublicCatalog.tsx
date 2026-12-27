import { FormEvent, Fragment, type ReactNode, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  Bell,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  ChevronRight,
  ChevronUp,
  CircleHelp,
  Clock3,
  Download,
  ExternalLink,
  ImageOff,
  Info,
  PackageCheck,
  PackageSearch,
  PackageX,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  Truck,
  WalletCards,
  X,
  Handshake,
  Megaphone,
  Mail
} from "lucide-react";
import { toast } from "sonner";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import { apiFetch } from "@/lib/api";
import { startVisibleInterval } from "@/lib/visible-interval";
import { useCatalogVersionRef, watchCatalogVersion } from "./catalog-updates";
import type { CatalogData, GuideContent, Notice, OperationsOverview, PriceHistory, Product, PublicShippingPolicy, ShippingType, SoldOutIssue } from "./types";
import { PageSizeInput, readStoredPageSize } from "@/components/PageSizeInput";
import { noticeDayParam } from "@repo/shared/kakao-notices";
import { isMonthInSeason, seasonApplies } from "@repo/shared/supply-status";
import { ProductThumb, formatPrice, salePriceLabel, seasonLabel, shippingFeeSummary, shippingInfoRows } from "./catalog-format";
import { CatalogProductGrid, buildCatalogCards, catalogOptionCount } from "./product-cards";
import { MARGIN_OPEN_EVENT, type MarginPrefill, openMarginCalculator } from "@/lib/margin-open";
import { FloatingActions, KAKAO_CHANNEL_URL } from "./FloatingActions";
import { SupplierReturnBar } from "../supplier/supplier-return";
import { SitePopupHost } from "@/components/site-popup/SitePopupHost";
import { PriceLockedBlock, SellerAuthHost } from "@/components/seller/SellerAuth";
import { PublicHeader } from "@/components/public-nav/PublicNav";
import { PickTopBanner, TodayOperationCard, WeatherClockCard } from "./home-operations";
import { notePricesLocked, usePricesLocked } from "@/lib/price-lock";
import { openSellerLogin, refreshSellerStatus, searchWithoutPartnerOpen, sellerMustChangePassword, sellerStatusNow, useSellerStatus } from "@/lib/seller-session";

// 마진계산기 팝업은 처음 열 때 따로 불러옵니다(단가표 첫 화면 용량을 늘리지 않음).
const loadMarginCalculator = () => import("./MarginCalculator");
const MarginCalculatorModal = lazy(() => loadMarginCalculator().then((module) => ({ default: module.MarginCalculatorModal })));
import { NEW_PRODUCT_SETTING_KEY, createdDayKey, newProductDayKeys, parseNewProductSettings, relativeDayName, selectNewProducts, seoulDayKey, shortDayLabel } from "@/lib/new-products";
import { catalogCategoryTree, childChips, linkedRootsByShipping, productInCategory, type CategoryTreeIndex } from "@/lib/category-filter";
import { hidesSeasonSection } from "@/lib/season-section";
import "./notice-board.css";


// 메인 홈 "이번 달 제철 백과사전" 미리보기(품목 데이터는 따로 불러와 단가표 첫 화면을 무겁게 하지 않습니다)
// 메인 홈 제철 백과사전 미리보기는 2026-11-24 관리자 요청으로 잠시 뺐습니다(아래 CatalogHome의 주석과 함께 풀면 다시 보임).
// const EncyclopediaTeaser = lazy(() => import("./EncyclopediaTeaser"));

const fallbackGuideContent: GuideContent = {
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
    { q: "기존 주문 후 추가 주문이 생겼어요.", a: "추가 상품만 별도 주문으로 접수해 주세요." },
    { q: "판매가는 자유롭게 정할 수 있나요?", a: "공급가는 두고푸드가 안내하며 최종 판매가는 판매자가 결정합니다." }
  ]
};

const fallbackData: CatalogData = {
  categories: [
    { id: "cat-domestic-farm", name: "🥕 농산", shippingType: "domestic", sortOrder: 10, isActive: true },
    { id: "cat-domestic-seafood", name: "🐟 수산", shippingType: "domestic", sortOrder: 20, isActive: true },
    { id: "cat-domestic-livestock", name: "🥩 축산", shippingType: "domestic", sortOrder: 30, isActive: true },
    { id: "cat-domestic-gift", name: "🎁 선물세트", shippingType: "domestic", sortOrder: 40, isActive: true },
    { id: "cat-domestic-food", name: "🥫 식품", shippingType: "domestic", sortOrder: 50, isActive: true },
    { id: "cat-domestic-health", name: "💊 건강식품", shippingType: "domestic", sortOrder: 60, isActive: true },
    { id: "cat-overseas-health", name: "✈️ 해외 건강식품", shippingType: "overseas", sortOrder: 70, isActive: true }
  ],
  products: [
    {
      id: "muskmelon-gift",
      productCode: "ass635",
      name: "머스크메론세트 5kg (2수)",
      imageUrl: null,
      origin: "국내산",
      aPrice: 27000,
      generalPrice: 29700,
      salePrice: null,
      salePriceMode: "autonomous",
      saleStartMonth: 6,
      saleEndMonth: 10,
      isAlwaysOnSale: false,
      shippingFee: "무료 · 도서산간 추가",
      releaseInfo: "평일 오전 10시 마감",
      notes: "선물용 패키지, 산지 수확 상황에 따라 출고일이 달라질 수 있습니다.",
      optionsInfo: "2수 · 총 5kg 내외",
      packaging: "선물박스 + 외피박스",
      courier: "CJ대한통운",
      shippingType: "domestic",
      categoryId: "cat-domestic-gift",
      isVisible: true,
      isSoldOut: false,
      createdAt: "2026-09-10",
      updatedAt: "2026-09-13",
      options: [
        { id: "option-muskmelon-2", productId: "muskmelon-gift", name: "2수 · 총 5kg 내외", aPrice: 27000, generalPrice: 29700, salePrice: null, salePriceMode: "autonomous", isSoldOut: false, sortOrder: 10, createdAt: "2026-09-10", updatedAt: "2026-09-13" },
        { id: "option-muskmelon-3", productId: "muskmelon-gift", name: "3수 · 총 6kg 내외", aPrice: 33500, generalPrice: 36500, salePrice: null, salePriceMode: "autonomous", isSoldOut: false, sortOrder: 20, createdAt: "2026-09-10", updatedAt: "2026-09-13" }
      ]
    },
    {
      id: "shine-muscat",
      productCode: "ass634",
      name: "샤인머스캣 2kg 4~5수",
      imageUrl: null,
      origin: "국내산",
      aPrice: 9500,
      generalPrice: 11000,
      salePrice: null,
      salePriceMode: "autonomous",
      saleStartMonth: 8,
      saleEndMonth: 10,
      isAlwaysOnSale: false,
      shippingFee: "무료 · 제주/도서산간 추가",
      releaseInfo: "평일 오전 9시 40분 마감",
      notes: "산지 수확 후 순차 출고됩니다.",
      optionsInfo: "2kg · 4~5수",
      packaging: "전용박스",
      courier: "CJ대한통운",
      shippingType: "domestic",
      categoryId: "cat-domestic-farm",
      isVisible: true,
      isSoldOut: false,
      createdAt: "2026-09-10",
      updatedAt: "2026-09-13",
      options: [
        { id: "option-shine-2", productId: "shine-muscat", name: "2kg · 4~5수", aPrice: 9500, generalPrice: 11000, salePrice: null, salePriceMode: "autonomous", isSoldOut: false, sortOrder: 10, createdAt: "2026-09-10", updatedAt: "2026-09-13" },
        { id: "option-shine-4", productId: "shine-muscat", name: "4kg · 8~10수", aPrice: 18500, generalPrice: 20900, salePrice: null, salePriceMode: "autonomous", isSoldOut: false, sortOrder: 20, createdAt: "2026-09-10", updatedAt: "2026-09-13" }
      ]
    }
  ],
  notices: [
    { id: "notice-cutoff", title: "발주 마감시간 안내", content: "평일 오전 9시 30분까지 접수된 주문은 당일~2일 이내 출고됩니다.", isPinned: true, isActive: true, createdAt: "2026-09-13", updatedAt: "2026-09-13" },
    { id: "notice-price", title: "가격 변동 확인 필수", content: "농수산물과 해외 상품은 시세 및 환율에 따라 공급가가 변동될 수 있습니다.", isPinned: false, isActive: true, createdAt: "2026-09-13", updatedAt: "2026-09-13" }
  ],
  priceHistory: [
    { id: "history-1", productId: "shine-muscat", productName: "샤인머스캣 2kg 4~5수", optionId: "option-shine-2", optionName: "2kg · 4~5수", field: "generalPrice", oldPrice: 11500, newPrice: 11000, changedBy: "admin", changedAt: "2026-09-13 09:20:00", productImageUrl: null }
  ],
  recentSoldOutIssues: [],
  settings: {
    guide: "상품별 마감시간을 반드시 확인해 주세요.\n주문 정보의 수령인·연락처·주소 오기재로 인한 반송은 보상되지 않습니다.\n신선식품 CS는 수령 후 24시간 이내에 사진을 첨부해 접수해 주세요.",
    guide_sections: JSON.stringify(fallbackGuideContent),
    sourcing_intro: "찾으시는 상품이 목록에 없다면 상품명과 희망 조건을 남겨 주세요."
  }
};

export const emptyCatalogData: CatalogData = {
  ...fallbackData,
  products: [],
  notices: [],
  priceHistory: [],
  recentSoldOutIssues: []
};

function formatDate(value: string) {
  const normalized = value.length === 10
    ? `${value}T00:00:00+09:00`
    : value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short"
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}.${part("month")}.${part("day")} (${part("weekday")})`;
}

// 한국 시간 기준 날짜 키(YYYY-MM-DD)와 "2026년 10월 22일 목요일" 표기
function seoulDateKey(value: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

function seoulFullDate(value: Date) {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", weekday: "long" }).format(value);
}

function historyDateKey(value: string) {
  const normalized = value.length === 10 ? `${value}T00:00:00+09:00` : value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? "" : seoulDateKey(date);
}

// 공개 가격변동 날짜 탭: 오늘 + 지난 3일(한국 날짜). 예) 10/22 → 10/22·10/21·10/20·10/19
function recentDayKeys(todayKey: string, pastDays = 3) {
  const noon = new Date(`${todayKey}T12:00:00+09:00`).getTime();
  return Array.from({ length: pastDays + 1 }, (_, index) => seoulDateKey(new Date(noon - index * 24 * 60 * 60 * 1000)));
}

function dayTabLabel(dayKey: string) {
  const date = new Date(`${dayKey}T12:00:00+09:00`);
  const weekday = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" }).format(date);
  return `${Number(dayKey.slice(5, 7))}.${Number(dayKey.slice(8, 10))}(${weekday})`;
}

function PageNumbers({ page, totalPages, onChange, label }: { page: number; totalPages: number; onChange: (page: number) => void; label: string }) {
  if (totalPages <= 1) return null;
  const pageNumbers = Array.from({ length: totalPages }, (_, index) => index + 1)
    .filter((value) => value === 1 || value === totalPages || Math.abs(value - page) <= 2);
  return (
    <nav className="price-change-pagination" aria-label={label}>
      <button type="button" onClick={() => onChange(1)} disabled={page === 1} aria-label="첫 페이지"><ChevronsLeft size={16} /></button>
      <button type="button" onClick={() => onChange(Math.max(1, page - 1))} disabled={page === 1} aria-label="이전 페이지"><ChevronLeft size={16} /></button>
      {pageNumbers.map((value, index) => <Fragment key={value}>{index > 0 && pageNumbers[index - 1] !== value - 1 && <span>…</span>}<button type="button" className={value === page ? "active" : ""} onClick={() => onChange(value)} aria-current={value === page ? "page" : undefined}>{value}</button></Fragment>)}
      <button type="button" onClick={() => onChange(Math.min(totalPages, page + 1))} disabled={page === totalPages} aria-label="다음 페이지"><ChevronRight size={16} /></button>
      <button type="button" onClick={() => onChange(totalPages)} disabled={page === totalPages} aria-label="마지막 페이지"><ChevronsRight size={16} /></button>
    </nav>
  );
}

// 검색어는 띄어쓰기·대소문자를 무시하고 상품명·옵션명·상품코드에서 찾습니다.
const searchKey = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, "").toLowerCase();

export function parseGuideContent(value?: string): GuideContent {
  if (!value) return fallbackGuideContent;
  try {
    const parsed = JSON.parse(value) as Partial<GuideContent>;
    return {
      highlights: parsed.highlights ?? fallbackGuideContent.highlights,
      orderInfo: parsed.orderInfo ?? fallbackGuideContent.orderInfo,
      orderMethod: parsed.orderMethod ?? fallbackGuideContent.orderMethod,
      csSummary: parsed.csSummary ?? fallbackGuideContent.csSummary,
      csHow: parsed.csHow ?? fallbackGuideContent.csHow,
      csRules: parsed.csRules ?? fallbackGuideContent.csRules,
      etc: parsed.etc ?? fallbackGuideContent.etc,
      faq: parsed.faq ?? fallbackGuideContent.faq
    };
  } catch {
    return fallbackGuideContent;
  }
}

function BrandLogo({ light = false }: { light?: boolean }) {
  const logo = useBrandLogoSrc();
  return (
    <img
      data-image-slot={light ? "brand.doogo-food.logo-white" : "brand.doogo-food.logo-color"}
      className={`doogo-logo ${light ? "light" : ""}`}
      src={light ? "/assets/brand/doogo-food-logo-white.png" : logo}
      alt="두고푸드"
      width="156"
      height="52"
    />
  );
}

// "미분류"(migration 027부터 "📦 기타") 카테고리는 이름을 "📦 기타"로 보여 주고 목록 맨 뒤(해외 건강식품 다음)에 둡니다.
const ETC_CATEGORY_NAME = "📦 기타";
function isEtcCategory(name: string) {
  const plain = name.replace(/^[^\p{L}\p{N}]+\s*/u, "").trim();
  return plain === "기타" || plain === "미분류";
}

type CategoryChip = { key: string; name: string; ids: string[] };
// 카테고리 버튼: 같은 이름은 하나로 묶고(국내·해외 "기타"가 둘이어도 버튼 하나), "기타"는 항상 마지막.
// alsoRoots: 1차 배송유형이 달라도 그 배송유형 상품이 함께 넣은 카테고리로 들어 있는 1차(예: 브랜드별에 든 해외배송 상품) — migration 040
// 버튼 순서 = 카테고리 순서(sortOrder) — 국내·해외 1차가 섞여도 발주오라 카테고리 순서 그대로(2026-11-30, 예: 🚚 국내 건강식품 → ✈️ 해외 건강식품 → 🌍 브랜드별 → 🛒 해외직구)
function buildCategoryChips(categories: CatalogData["categories"], shippingType: "all" | ShippingType, alsoRoots?: Set<string>): CategoryChip[] {
  const chips: CategoryChip[] = [];
  const etcIds: string[] = [];
  const ordered = categories.map((category, index) => ({ category, index })).sort((first, second) => (first.category.sortOrder ?? 0) - (second.category.sortOrder ?? 0) || first.index - second.index).map(({ category }) => category);
  for (const category of ordered) {
    if (shippingType !== "all" && category.shippingType !== shippingType && !alsoRoots?.has(category.id)) continue;
    if (isEtcCategory(category.name)) {
      etcIds.push(category.id);
      continue;
    }
    const same = chips.find((chip) => chip.name === category.name);
    if (same) same.ids.push(category.id);
    else chips.push({ key: category.id, name: category.name, ids: [category.id] });
  }
  if (etcIds.length > 0) chips.push({ key: "etc", name: ETC_CATEGORY_NAME, ids: etcIds });
  return chips;
}

// 가격변동·품절이슈 카테고리 버튼(2026-12-22 관리자 요청 "가격·품절도 신규상품처럼 상품 카테고리") — 신규상품과 같은 규칙:
// 그 기간 전체(가격변동 최근 4일 · 품절이슈 최근 7일)를 카테고리마다 세어, 한 건이라도 있는 카테고리만 개수와 함께 보여 줍니다.
// 날짜 탭·검색·인상/인하와 상관없이 세고, 여러 카테고리에 든 상품은 그 카테고리 버튼마다 한 번씩 셉니다.
type CountedCategoryChip = CategoryChip & { count: number };
function countCategoryChips<T>(chips: CategoryChip[], items: T[], tree: CategoryTreeIndex, productOf: (item: T) => Pick<Product, "categoryId" | "categoryLinks"> | undefined): CountedCategoryChip[] {
  const products = items.map(productOf);
  return chips
    .map((chip) => ({ ...chip, count: products.reduce((total, product) => total + (product && productInCategory(tree, product, chip.ids) ? 1 : 0), 0) }))
    .filter((chip) => chip.count > 0);
}

// 신규상품 카테고리 줄과 같은 모양(.category-chips) — '전체 카테고리' + 카테고리 이름 · 개수
function CategoryFilterChips({ chips, value, onChange, label }: { chips: CountedCategoryChip[]; value: string; onChange: (key: string) => void; label: string }) {
  if (chips.length === 0) return null;
  const selected = chips.some((chip) => chip.key === value) ? value : "all";
  return (
    <div className="category-chips" role="group" aria-label={label}>
      <button type="button" className={selected === "all" ? "active" : ""} aria-pressed={selected === "all"} onClick={() => onChange("all")}>전체 카테고리</button>
      {chips.map((chip) => (
        <button key={chip.key} type="button" className={selected === chip.key ? "active" : ""} aria-pressed={selected === chip.key} onClick={() => onChange(chip.key)}>
          {chip.name} <small>{chip.count.toLocaleString("ko-KR")}</small>
        </button>
      ))}
    </div>
  );
}

// 가격변동·품절이슈 월별 제철상품(2026-12-23 관리자 요청 "월별 제철상품 칸도 가격·품절에") — 단가표·신규상품과 같은 기준:
// 제철 카테고리이면서 상시 판매이거나, 고른 달이 판매기간 안인 상품
function inSaleMonth(product: Pick<Product, "categoryId" | "isAlwaysOnSale" | "saleStartMonth" | "saleEndMonth">, month: number, categoryNameById: Map<string, string>) {
  return seasonApplies(product, categoryNameById.get(product.categoryId ?? "")) && (product.isAlwaysOnSale || isMonthInSeason(month, product.saleStartMonth, product.saleEndMonth));
}

// 같은 상품은 한 번만(제철 칸의 'N월 제철 N개 상품'·품목 키워드는 상품 수로 셈 — 같은 상품이 여러 번 바뀌거나 품절돼도 한 번)
function uniqueProducts(list: Array<Product | undefined>) {
  const seen = new Map<string, Product>();
  for (const product of list) if (product && !seen.has(product.id)) seen.set(product.id, product);
  return [...seen.values()];
}

// 고른 카테고리·달을 요약 줄과 빈 화면 문구에 이어 붙임(고르지 않으면 예전 문구 그대로)
function boardFilterText(chipName: string | undefined, month: number | "all") {
  const monthName = month === "all" ? "" : `${month}월 제철`;
  const both = Boolean(chipName && monthName);
  return {
    label: [chipName, monthName].filter(Boolean).join(" "),
    reset: both ? "전체 카테고리와 월 '전체'를 눌러" : chipName ? "전체 카테고리를 눌러" : "월 '전체'를 눌러",
    other: both ? "다른 날짜 탭이나 카테고리·월을 눌러 확인해 주세요." : chipName ? "다른 날짜 탭이나 카테고리를 눌러 확인해 주세요." : monthName ? "다른 날짜 탭이나 월을 눌러 확인해 주세요." : "다른 날짜 탭을 눌러 확인해 주세요."
  };
}

function normalizeCatalogData(data: CatalogData) {
  const categories = [
    ...data.categories.filter((category) => !isEtcCategory(category.name)),
    ...data.categories.filter((category) => isEtcCategory(category.name)).map((category) => ({ ...category, name: ETC_CATEGORY_NAME }))
  ];
  return {
    ...data,
    categories,
    products: data.products.map((product) => ({
      ...product,
      salePrice: product.salePrice ?? null,
      salePriceMode: product.salePriceMode ?? "autonomous",
      saleStartMonth: product.saleStartMonth ?? null,
      saleEndMonth: product.saleEndMonth ?? null,
      isAlwaysOnSale: product.isAlwaysOnSale ?? false,
      options: (product.options ?? []).map((option) => ({
        ...option,
        salePrice: option.salePrice ?? null,
        salePriceMode: option.salePriceMode ?? product.salePriceMode ?? "autonomous"
      }))
    })),
    priceHistory: data.priceHistory.map((history) => ({
      ...history,
      productImageUrl: history.productImageUrl ?? null
    })),
    recentSoldOutIssues: (data.recentSoldOutIssues ?? []).map((issue) => ({
      ...issue,
      productImageUrl: issue.productImageUrl ?? null
    }))
  };
}

export async function loadCatalog() {
  try {
    // 가격 잠금(2026-12-19): 관리자·공급사 계정은 로그인 표를, 셀러 회원은 쿠키를 함께 보내 가격을 받습니다.
    const response = await apiFetch("/catalog", { silent: true });
    if (!response.ok) return null;
    const payload = (await response.json()) as { ok?: boolean; data?: CatalogData };
    if (!payload.ok || !payload.data) return null;
    notePricesLocked(payload.data.pricesLocked);
    return normalizeCatalogData(payload.data);
  } catch {
    return null;
  }
}

// 가격변동 화면용 최근 4일 가격변동(단가표 응답과 분리해 단가표가 무거워지지 않게 합니다).
async function loadPriceHistory() {
  try {
    const response = await apiFetch("/catalog/price-history", { silent: true });
    if (!response.ok) return null;
    const payload = (await response.json()) as { ok?: boolean; data?: { priceHistory: PriceHistory[]; pricesLocked?: boolean } };
    if (!payload.ok || !payload.data) return null;
    notePricesLocked(payload.data.pricesLocked);
    return payload.data.priceHistory.map((history) => ({ ...history, productImageUrl: history.productImageUrl ?? null }));
  } catch {
    return null;
  }
}

async function loadCatalogInitial() {
  const response = await apiFetch("/catalog/initial", { silent: true });
  if (!response.ok) return null;
  const payload = (await response.json()) as { ok?: boolean; data?: CatalogData };
  if (!payload.ok || !payload.data) return null;
  notePricesLocked(payload.data.pricesLocked);
  return normalizeCatalogData(payload.data);
}

async function loadOperations() {
  const response = await apiFetch("/catalog/operations", { auth: false, silent: true });
  if (!response.ok) return null;
  const payload = (await response.json()) as { ok?: boolean; data?: OperationsOverview };
  return payload.ok ? payload.data ?? null : null;
}

export async function loadGuideSettings() {
  const response = await apiFetch("/catalog/guide", { auth: false, silent: true });
  if (!response.ok) return null;
  const payload = (await response.json()) as { ok?: boolean; data?: { settings?: CatalogData["settings"] } };
  return payload.ok ? payload.data?.settings ?? null : null;
}

async function loadNotices() {
  const response = await apiFetch("/catalog/notices", { auth: false, silent: true });
  if (!response.ok) return null;
  const payload = (await response.json()) as { ok?: boolean; data?: { notices?: Notice[] } };
  return payload.ok ? payload.data?.notices ?? null : null;
}

// 공지 정렬 기준: 날짜(표시하는 수정일) 최신순. 공지사항 화면(/guide)과 메인 홈 공지가 같은 기준을 씁니다.
function noticeTime(notice: Notice) {
  const value = notice.updatedAt.includes("T") ? notice.updatedAt : `${notice.updatedAt.replace(" ", "T")}Z`;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

// 필독 공지 1개 + 나머지 운영 공지(최신순, 가장 최근 공지 = "★ 최신")
function splitNotices(notices: Notice[]) {
  const pinnedNotice = notices.find((notice) => notice.isPinned);
  const generalNotices = notices.filter((notice) => notice.id !== pinnedNotice?.id).sort((first, second) => noticeTime(second) - noticeTime(first));
  return { pinnedNotice, generalNotices, latestNoticeId: generalNotices[0]?.id };
}



// 제철 적용 여부·판매기간 규칙은 서버(상품 엑셀)와 같이 쓰는 공용 모듈에 있습니다.
export { seasonApplies };

function priceFieldLabel(field: PriceHistory["field"]) {
  if (field === "aPrice") return "수강생 단가";
  if (field === "generalPrice") return "일반공급가";
  return "지정 판매가";
}

export function seoulMonth(value: Date) {
  return Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    month: "numeric"
  }).format(value));
}

// 위 줄(머리글) · 위 메뉴: components/public-nav/PublicNav.tsx(구성 lib/public-menu.ts — 2026-12-19 위탁셀러 · 공급사 나눠 보기)
function BrandHeader() {
  return <PublicHeader logo={<BrandLogo />} />;
}

// "가격·품절" 메뉴 안의 두 화면(가격변동 · 품절이슈)을 오가는 탭
function PriceAlertTabs({ active, soldOutCount }: { active: "price" | "soldout"; soldOutCount?: number }) {
  return (
    <nav className="price-alert-tabs" aria-label="가격·품절">
      <Link to="/notices" className={active === "price" ? "active" : ""} aria-current={active === "price" ? "page" : undefined}><TrendingUp size={16} aria-hidden="true" /> 가격변동</Link>
      <Link to="/sold-out" className={active === "soldout" ? "active" : ""} aria-current={active === "soldout" ? "page" : undefined}><Ban size={16} strokeWidth={2.4} aria-hidden="true" /> 품절이슈{soldOutCount ? <b>{soldOutCount.toLocaleString("ko-KR")}</b> : null}</Link>
    </nav>
  );
}

export function PageFrame({ children }: { children: ReactNode }) {
  const [sourcingOpen, setSourcingOpen] = useState(false);
  useEffect(() => {
    const open = () => setSourcingOpen(true);
    window.addEventListener("doogo:sourcing-open", open);
    return () => window.removeEventListener("doogo:sourcing-open", open);
  }, []);
  const [partnerOpen, setPartnerOpen] = useState(false);
  // 입점 신청(2026-12-19 네 번째 요청 "입점하는 것조차 회원가입을 하고 신청"): 회원만(2026-12-20부터 아이디·비밀번호 간편 회원가입) —
  // 로그인 전이면 신청서 대신 로그인 창(가입·로그인하고 돌아오면 주소의 ?open=partner로 신청서가 바로 열림). 서버도 POST /catalog/partner에서 한 번 더 막습니다.
  const { status: sellerStatus } = useSellerStatus();
  const openPartner = useCallback(() => {
    if (sellerStatusNow()?.canApplyPartner === false) openSellerLogin("partner");
    else setPartnerOpen(true);
  }, []);
  useEffect(() => {
    window.addEventListener("doogo:partner-open", openPartner);
    return () => window.removeEventListener("doogo:partner-open", openPartner);
  }, [openPartner]);
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (!sellerStatus) return;
    const rest = searchWithoutPartnerOpen(location.search);
    if (rest === null) return;
    // (카카오 키가 있을 때) 카카오에서 처음 가입하고 돌아왔으면 가입 마무리(동의)가 먼저 — 마치면 화면을 새로 열어 다시 여기로 옵니다.
    if (sellerStatus.member && !sellerStatus.member.consented) return;
    if (sellerStatus.canApplyPartner !== false) setPartnerOpen(true);
    // 표시만 지웁니다. # 뒤는 지금 주소창 값(카카오 결과 #seller-login=…은 SellerAuthHost가 이미 지웠음 — 라우터가 기억한 옛 값을 되살리지 않게)
    navigate({ pathname: location.pathname, search: rest, hash: window.location.hash }, { replace: true });
  }, [sellerStatus, location.pathname, location.search, navigate]);
  const partnerNeedsLogin = useCallback(() => {
    setPartnerOpen(false);
    void refreshSellerStatus().then(() => openSellerLogin("partner"));
  }, []);
  // 마진계산기 팝업: 오른쪽 아래 버튼(빈 계산기 = 지난번 입력 그대로) · 단가표 "계산"(그 상품 공급가·배송비를 채움)
  const [marginOpen, setMarginOpen] = useState<{ prefill: MarginPrefill | null } | null>(null);
  const closeMargin = useCallback(() => setMarginOpen(null), []);
  useEffect(() => {
    const open = (event: Event) => setMarginOpen({ prefill: (event as CustomEvent<MarginPrefill | null>).detail ?? null });
    window.addEventListener(MARGIN_OPEN_EVENT, open);
    return () => window.removeEventListener(MARGIN_OPEN_EVENT, open);
  }, []);
  return (
    <div className="public-app">
      <SupplierReturnBar />
      <BrandHeader />
      {children}
      {/* 팝업(2026-12-14): 관리자 > 팝업 관리에서 '공개 단가표(위탁셀러)'를 고른 게시 중인 팝업 — 첫 화면 뒤에 묻고, 있을 때만 팝업 파일을 받음.
          임시 비밀번호로 로그인한 동안('새 비밀번호를 정해 주세요' 창, 2026-12-24)은 기다렸다가 바꾼 뒤에 띄웁니다. */}
      <SitePopupHost audience="public" paused={sellerMustChangePassword(sellerStatus)} />
      {/* 위탁셀러 회원가입·로그인 창(2026-12-19 카카오 → 2026-12-20 아이디·비밀번호 간편 회원가입) */}
      <SellerAuthHost />
      <footer className="public-footer">
        <div className="footer-top footer-compact-row">
          <div className="footer-brand-block">
            <BrandLogo />
            <div><strong>두고푸드 데이터 센터</strong><span>위탁셀러를 위한 실시간 상품/단가 정보센터</span></div>
          </div>
        <nav className="footer-link-groups" aria-label="푸터 바로가기">
          <div>
            <h3>상품 정보</h3>
            <Link to="/">상품 단가표</Link>
            <Link to="/new-products">신규상품</Link>
            <Link to="/notices">가격변동</Link>
            <Link to="/sold-out">품절이슈</Link>
            <Link to="/encyclopedia">농축수산 백과사전</Link>
            <Link to="/encyclopedia/health">건강식품 백과사전</Link>
            <Link to="/keyword">키워드 분석</Link>
            <Link to="/margin">마진계산기</Link>
            <Link to="/how-to/supplier">사용방법(공급사)</Link>
            <Link to="/guide">공지사항</Link>
          </div>
          <div>
            <h3>두고푸드</h3>
            <a href="https://www.doogofood.com/" target="_blank" rel="noreferrer">공식홈페이지 <ExternalLink size={13} /></a>
            <a href="https://shop.baljuora.com/doogofood" target="_blank" rel="noreferrer">도매몰 <ExternalLink size={13} /></a>
          </div>
          <div>
            <h3>고객 지원</h3>
            <a href={KAKAO_CHANNEL_URL} target="_blank" rel="noreferrer">1:1 상담 <ExternalLink size={13} /></a>
            <button type="button" onClick={() => setSourcingOpen(true)}>소싱 요청</button>
            <button type="button" onClick={openPartner}>입점 신청</button>
            <Link to="/admin">관리자센터</Link>
          </div>
        </nav>
        </div>
        <div className="footer-bottom">
          <div className="footer-business-info">
            <p><span>(주) 두고홀딩스</span> <b>|</b> <span>대표: 문원오</span> <b>|</b> <span>사업자등록번호: 726-87-03167</span> <b>|</b> <span>통신판매업신고: 제 2024-세종아름 0878호</span></p>
            <p><span>주소: 세종특별자치시 갈매로 353 에비뉴힐 5층 5023호</span> <span>(우) 30121</span></p>
          </div>
          <small>© 2026 DOOGO FOOD. 상품 정보는 최신 공지와 단가표를 기준으로 확인해 주세요.</small>
        </div>
      </footer>
      <FloatingActions onSourcing={() => setSourcingOpen(true)} onMargin={() => openMarginCalculator()} onPrefetchMargin={() => void loadMarginCalculator()} />
      {sourcingOpen && <SourcingModal onClose={() => setSourcingOpen(false)} />}
      {partnerOpen && <PartnerModal onClose={() => setPartnerOpen(false)} onLoginRequired={partnerNeedsLogin} />}
      {marginOpen && (
        <Suspense fallback={null}>
          <MarginCalculatorModal prefill={marginOpen.prefill} onClose={closeMargin} />
        </Suspense>
      )}
    </div>
  );
}

function NoticeModal({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return (
    <div className="public-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="public-modal notice-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`notice-title-${notice.id}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="public-modal-close" onClick={onClose} aria-label="공지 닫기"><X size={20} /></button>
        <span className="modal-icon"><Bell size={22} /></span>
        <span className="section-kicker">MUST READ</span>
        <h2 id={`notice-title-${notice.id}`}>{notice.title}</h2>
        {notice.youtubeUrl && <div className="notice-video-wrap"><iframe src={notice.youtubeUrl} title={`${notice.title} 영상`} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></div>}
        <p className="notice-modal-content">{notice.content}</p>
        {notice.imageUrl && <img className="notice-modal-image" src={notice.imageUrl} alt={`${notice.title} 안내 이미지`} />}
        <button className="modal-confirm" onClick={onClose}>확인했습니다</button>
      </section>
    </div>
  );
}

// 배송비 한 줄 요약
// - 배송 정책이 연결된 상품: "배송비 무료" 또는 "배송비 유료(기본 배송비)"
// - 배송 정책이 없는 상품: "배송비 확인"(누르면 상품에 적힌 배송비 문구를 팝업으로 안내)
// 배송비 ? 버튼 팝업: 무료/유료, 유료 방식, 무료 조건, 제주·도서산간 추가배송비, 반품·교환 배송비
export function ShippingInfoModal({ product, policy, onClose }: { product: Product; policy?: PublicShippingPolicy; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  const summary = shippingFeeSummary(product, policy);
  const rows = shippingInfoRows(product, policy);
  return (
    <div className="public-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="shipping-info-modal" role="dialog" aria-modal="true" aria-labelledby="shipping-info-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="public-modal-close" onClick={onClose} aria-label="배송비 안내 닫기"><X size={20} /></button>
        <span className="section-kicker">SHIPPING</span>
        <h2 id="shipping-info-title">배송비 안내</h2>
        <p className="shipping-info-product">{product.name}</p>
        <strong className={`shipping-info-headline ${summary.kind}`}>배송비 {summary.text}</strong>
        <dl className="shipping-info-list">{rows.map(([label, value]) => <div key={label} className={value.includes("\n") ? "multi" : undefined}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {policy?.description && <p className="shipping-info-note">{policy.description}</p>}
        {!policy && <p className="shipping-info-note">이 상품은 배송 정책이 아직 정해지지 않았습니다. 정확한 배송비와 제주·도서산간 추가배송비는 1:1 상담으로 문의해 주세요.</p>}
      </section>
    </div>
  );
}

// 소싱 요청 입력 항목(팝업·소싱 페이지 공용). 서버로 보내는 필드 이름은 기존과 같습니다.
function SourcingFormFields({ compact = false }: { compact?: boolean }) {
  return (
    <>
      <fieldset className="sourcing-group">
        <legend><span>1</span> 찾는 상품</legend>
        <label><span className="field-label">찾는 상품명 <em aria-hidden="true">필수</em></span><input name="productName" required placeholder="예: 제주 감귤 선물세트 5kg" /></label>
        <div className="form-two">
          <label><span className="field-label">희망 공급가</span><input name="desiredPrice" placeholder="예: 20,000원 이하" /></label>
          <label><span className="field-label">참고 URL</span><input name="referenceUrl" type="url" inputMode="url" placeholder="https://" /></label>
        </div>
        <label><span className="field-label">상세 요청</span><textarea name="details" rows={compact ? 3 : 5} placeholder="규격·수량·포장·희망 출고일·판매 채널 등을 적어 주시면 더 빨리 찾아드려요." /></label>
      </fieldset>
      <fieldset className="sourcing-group">
        <legend><span>2</span> 연락받을 정보</legend>
        <div className="form-two">
          <label><span className="field-label">요청자명 <em aria-hidden="true">필수</em></span><input name="requesterName" required placeholder="상호 또는 이름" autoComplete="name" /></label>
          <label><span className="field-label">연락처 <em aria-hidden="true">필수</em></span><input name="contact" required placeholder="휴대폰 또는 이메일" autoComplete="tel" /></label>
        </div>
        <small className="sourcing-privacy">입력한 연락처는 소싱 결과 안내에만 사용됩니다.</small>
      </fieldset>
    </>
  );
}

function SourcingSteps() {
  return (
    <ol className="sourcing-steps" aria-label="진행 순서">
      <li><b>1</b> 요청 접수</li>
      <li><b>2</b> MD 검토</li>
      <li><b>3</b> 연락 안내</li>
    </ol>
  );
}

function SourcingModal({ onClose }: { onClose: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const form = new FormData(event.currentTarget);
      const response = await apiFetch("/catalog/sourcing", {
        method: "POST",
        auth: false,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(form.entries()))
      });
      if (!response.ok) throw new Error("요청을 저장하지 못했습니다.");
      setSubmitted(true);
      toast.success("소싱 요청이 접수되었습니다.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "소싱 요청에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <div className="public-modal-backdrop is-sheet" role="presentation" onMouseDown={onClose}>
      <section className="public-modal sourcing-modal" role="dialog" aria-modal="true" aria-labelledby="sourcing-modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" className="public-modal-close" onClick={onClose} aria-label="소싱 요청 닫기"><X size={20} /></button>
        <header className="sourcing-modal-head">
          <span className="modal-icon"><PackageSearch size={22} /></span>
          <div>
            <span className="section-kicker">PRODUCT REQUEST</span>
            <h2 id="sourcing-modal-title">소싱해주세요!</h2>
            <p>찾는 상품을 알려주시면 두고푸드 MD가 공급처를 찾아 연락드립니다.</p>
          </div>
        </header>
        {submitted ? (
          <div className="modal-submitted sourcing-done">
            <span className="sourcing-done-icon"><Send size={24} /></span>
            <strong>요청이 접수되었습니다.</strong>
            <p>MD가 검토 후 입력하신 연락처로 안내드립니다. 보통 영업일 기준 1~2일 안에 연락드려요.</p>
            <button className="modal-confirm" onClick={onClose}>닫기</button>
          </div>
        ) : (
          <form className="sourcing-form sourcing-modal-form" onSubmit={submit}>
            <SourcingSteps />
            <SourcingFormFields compact />
            <div className="sourcing-submit-bar">
              <button type="submit" disabled={submitting}>{submitting ? "접수 중…" : "소싱 요청 보내기"} <Send size={16} /></button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

// 홈 입점 안내 배너: 농가·수산·브랜드사 입점 신청 창을 엽니다.
// 메인 홈(단가표) 운영 현황·입점 배너 아래 공지사항: 필독 공지 + 최신 운영 공지 3개(가장 최근은 "★ 최신").
// 2026-11-24부터 메인 홈 공지 칸만 흰색 목록 디자인입니다(wise-theme.css 맨 아래 "메인 홈 공지사항 흰색 디자인", /guide 화면은 그대로).
// 공지를 누르면 공지사항 탭으로 넘어가 그 공지가 바로 열리고, "공지사항 바로보기"는 공지사항 탭으로 갑니다.
// 메인 홈 공지사항: 공지 줄·필독 띠를 누르면 공지사항 화면으로 넘어가지 않고 홈 그 자리에서 공지 팝업(NoticeModal)을 엽니다(2026-11-16).
function HomeNoticeBoard({ notices }: { notices: Notice[] }) {
  const { pinnedNotice, generalNotices, latestNoticeId } = useMemo(() => splitNotices(notices), [notices]);
  const [openNotice, setOpenNotice] = useState<Notice | null>(null);
  const closeNotice = useCallback(() => setOpenNotice(null), []);
  if (!pinnedNotice && generalNotices.length === 0) return null;
  return (
    <section className="home-notice-board" aria-labelledby="home-notice-title">
      <div className="home-notice-head">
        <div className="home-notice-title">
          <span className="home-notice-icon" aria-hidden="true"><Megaphone size={22} /></span>
          <div><span className="section-kicker">NOTICE</span><h2 id="home-notice-title">공지사항</h2><p>주문 전에 두고푸드 운영 공지를 먼저 확인해 주세요.</p></div>
        </div>
        <Link className="home-notice-more" to="/guide" aria-label="공지사항 바로보기"><span className="home-notice-more-label">공지사항 </span>바로보기 <ChevronRight size={17} /></Link>
      </div>
      {pinnedNotice && (
        <button className="must-read-banner page" type="button" onClick={() => setOpenNotice(pinnedNotice)} aria-haspopup="dialog">
          <span><Bell size={17} /><b>필독 공지</b></span>
          <div><strong>{pinnedNotice.title}</strong><small>누르면 바로 전체 내용을 확인합니다.</small></div>
          <ChevronRight size={18} />
        </button>
      )}
      {generalNotices.length > 0 && (
        <div className="notice-list home-notice-list">
          {generalNotices.slice(0, 3).map((notice, index) => (
            <button className={`notice-row-button notice-accent-${(index % 3) + 1}${notice.id === latestNoticeId ? " is-latest" : ""}`} type="button" key={notice.id} onClick={() => setOpenNotice(notice)} aria-haspopup="dialog">
              <span>{notice.id === latestNoticeId && <em className="notice-latest-badge"><Star size={12} aria-hidden="true" /> 최신</em>}{formatDate(notice.updatedAt)}</span>
              <div><h3>{notice.title}</h3><p>{notice.content}</p></div>
              <ChevronRight size={18} />
            </button>
          ))}
        </div>
      )}
      {/* 팝업은 body에 바로 그려 홈 카드의 테두리·그림자와 상관없이 화면 전체 위에 뜹니다. */}
      {openNotice && createPortal(<NoticeModal notice={openNotice} onClose={closeNotice} />, document.body)}
    </section>
  );
}

function PartnerBanner() {
  return (
    <section className="partner-banner" aria-label="입점 신청 안내">
      <span className="partner-banner-icon"><Handshake size={24} /></span>
      <div className="partner-banner-copy">
        <span className="section-kicker">PARTNER WITH DOOGO FOOD</span>
        <strong>좋은 상품을 가진 농가·수산·브랜드사를 찾습니다</strong>
        <p>두고푸드 위탁셀러 채널로 판로를 넓혀 보세요. 신청서를 남기면 담당 MD가 검토 후 연락드립니다.</p>
      </div>
      <button type="button" className="partner-banner-cta" onClick={() => window.dispatchEvent(new CustomEvent("doogo:partner-open"))}>입점 신청하기 <ChevronRight size={18} /></button>
    </section>
  );
}

const PARTNER_TYPES = ["농가", "수산", "축산", "가공식품", "건강식품", "브랜드사", "기타"] as const;

// 입점 신청서(소싱 요청과 같은 관리자 게시판에 "입점"으로 쌓이고, 입력한 이메일로 접수 안내 + 공급사 입점 제안서 PDF가 발송됩니다).
function PartnerModal({ onClose, onLoginRequired }: { onClose: () => void; onLoginRequired: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<{ email: string; mailed: boolean } | null>(null);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const formElement = event.currentTarget;
      // 브라우저 자동 완성이 봇 차단용 숨은 칸까지 채웠으면 비웁니다(사람의 자동 완성은 :autofill로 표시되고, 봇이 스크립트로 넣은 값은 그대로 둡니다).
      const trap = formElement.elements.namedItem("hp_extra");
      if (trap instanceof HTMLInputElement && trap.value && [":autofill", ":-webkit-autofill"].some((selector) => {
        try {
          return trap.matches(selector);
        } catch {
          return false;
        }
      })) trap.value = "";
      const form = new FormData(formElement);
      const body = { ...Object.fromEntries(form.entries()), agreePrivacy: form.get("agreePrivacy") === "on" };
      const response = await apiFetch("/catalog/partner", {
        method: "POST",
        auth: false,
        silent: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: { request?: { emailStatus?: string | null } }; error?: { code?: string; message?: string } } | null;
      // 회원만 신청할 수 있는데 로그인이 풀렸으면(서버 401) 신청서 대신 로그인 창
      if (response.status === 401 && payload?.error?.code === "SELLER_LOGIN_REQUIRED") {
        toast(payload.error.message || "입점 신청은 회원가입·로그인한 뒤에 할 수 있어요.");
        onLoginRequired();
        return;
      }
      if (!response.ok || !payload?.ok) throw new Error(payload?.error?.message || "입점 신청을 저장하지 못했습니다.");
      setSubmitted({ email: String(form.get("email") || ""), mailed: payload.data?.request?.emailStatus === "sent" });
      toast.success("입점 신청이 접수되었습니다.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "입점 신청에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <div className="public-modal-backdrop is-sheet" role="presentation" onMouseDown={onClose}>
      <section className="public-modal sourcing-modal partner-modal" role="dialog" aria-modal="true" aria-labelledby="partner-modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" className="public-modal-close" onClick={onClose} aria-label="입점 신청 닫기"><X size={20} /></button>
        <header className="sourcing-modal-head">
          <span className="modal-icon"><Handshake size={22} /></span>
          <div>
            <span className="section-kicker">PARTNER APPLICATION</span>
            <h2 id="partner-modal-title">입점 신청</h2>
            <p>농가·수산·축산·가공식품·건강식품·브랜드사 누구나 신청할 수 있습니다. 신청하면 주문 처리·정산 방법을 정리한 <b>입점 제안서(PDF)</b>를 이메일로 보내 드리고, 담당 MD가 검토 후 연락드립니다.</p>
          </div>
        </header>
        {submitted ? (
          <div className="modal-submitted sourcing-done">
            <span className="sourcing-done-icon"><Mail size={24} /></span>
            <strong>입점 신청이 접수되었습니다.</strong>
            <p>{submitted.mailed ? <>입점 제안서(PDF)와 접수 안내를 <b>{submitted.email}</b>(으)로 보내드렸습니다. </> : <>입점 제안서(PDF)는 아래 버튼으로 바로 받아 보실 수 있습니다. </>}담당 MD가 검토 후 영업일 기준 2~3일 안에 연락드립니다.</p>
            <div className="partner-done-actions">
              <a className="partner-proposal-download" href="/api/catalog/partner-proposal?download=1" download="두고푸드_공급사_입점제안서.pdf"><Download size={16} /> 입점 제안서 PDF 받기</a>
              <Link className="partner-guide-link" to="/how-to/supplier" onClick={onClose}>공급사 사용방법 보기 <ChevronRight size={15} /></Link>
            </div>
            <button className="modal-confirm" onClick={onClose}>닫기</button>
          </div>
        ) : (
          <form className="sourcing-form sourcing-modal-form" onSubmit={submit}>
            <ol className="sourcing-steps" aria-label="진행 순서"><li><b>1</b> 신청서 접수</li><li><b>2</b> MD 검토</li><li><b>3</b> 입점 상담</li></ol>
            <fieldset className="sourcing-group">
              <legend><span>1</span> 업체 정보</legend>
              <div className="form-two">
                <label><span className="field-label">업체명(상호) <em aria-hidden="true">필수</em></span><input name="companyName" required maxLength={120} placeholder="예: 영동 햇살농원" autoComplete="organization" /></label>
                <label><span className="field-label">업종 <em aria-hidden="true">필수</em></span><select name="businessType" required defaultValue=""><option value="" disabled>선택해 주세요</option>{PARTNER_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
              </div>
              <label><span className="field-label">주요 상품 <em aria-hidden="true">필수</em></span><input name="productName" required maxLength={200} placeholder="예: 영동 곶감 반건시, 샤인머스캣 2kg" /></label>
              <div className="form-two">
                <label><span className="field-label">대표자명</span><input name="representative" maxLength={60} autoComplete="off" /></label>
                <label><span className="field-label">사업자등록번호</span><input name="businessNumber" maxLength={20} inputMode="numeric" placeholder="000-00-00000" /></label>
              </div>
              <div className="form-two">
                <label><span className="field-label">출고지(지역)</span><input name="shipFrom" maxLength={120} placeholder="예: 충북 영동군" /></label>
                <label><span className="field-label">월 공급 가능 물량</span><input name="monthlyVolume" maxLength={120} placeholder="예: 하루 200박스 / 월 3,000kg" /></label>
              </div>
              <label><span className="field-label">현재 판매 채널</span><input name="salesChannels" maxLength={200} placeholder="예: 스마트스토어, 쿠팡, 자사몰, 오프라인 납품" /></label>
              <label><span className="field-label">홈페이지·스토어 주소</span><input name="referenceUrl" type="text" inputMode="url" maxLength={500} placeholder="https:// (예: smartstore.naver.com/…)" /></label>
              <label><span className="field-label">업체·상품 소개</span><textarea name="details" rows={3} maxLength={3000} placeholder="생산 규모, 월 공급 가능 물량, 인증(GAP·HACCP 등), 희망 공급가 등을 적어 주세요." /></label>
            </fieldset>
            <fieldset className="sourcing-group">
              <legend><span>2</span> 담당자 연락처</legend>
              <div className="form-two">
                <label><span className="field-label">담당자명 <em aria-hidden="true">필수</em></span><input name="requesterName" required maxLength={80} autoComplete="name" /></label>
                <label><span className="field-label">휴대폰 번호 <em aria-hidden="true">필수</em></span><input name="contact" required inputMode="tel" maxLength={40} placeholder="010-0000-0000" autoComplete="tel" /></label>
              </div>
              <label><span className="field-label">이메일 <em aria-hidden="true">필수</em></span><input name="email" type="email" required maxLength={160} placeholder="입점 제안서(PDF)를 받을 주소" autoComplete="email" /></label>
              {/* 봇 차단용 숨은 칸: 화면에서 완전히 숨겨(display:none) 브라우저 자동 완성이 채우지 않게 합니다(예전 이름 website는 자동 완성이 채워 신청이 막혔음). */}
              <div className="partner-honeypot" aria-hidden="true"><input name="hp_extra" tabIndex={-1} autoComplete="off" /></div>
              <label className="partner-agree"><input type="checkbox" name="agreePrivacy" required /> <span>입점 상담을 위해 업체명·담당자명·연락처·이메일을 수집·이용하는 데 동의합니다. (상담 완료 후 1년 보관)</span></label>
            </fieldset>
            <div className="sourcing-submit-bar">
              <button type="submit" disabled={submitting}>{submitting ? "접수 중…" : "입점 신청 보내기"} <Send size={16} /></button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

// 단가표의 "배송 / 카테고리 / 판매기간" 칸과 같은 정보 한 줄(가격변동·품절 이슈 카드 공통)
function ProductInfoLine({ product, categoryName, policy }: { product: Product; categoryName?: string; policy?: PublicShippingPolicy }) {
  const shippingSummary = shippingFeeSummary(product, policy);
  return (
    <div className="price-change-info" aria-label="배송 / 카테고리 / 판매기간">
      <span className={`delivery-badge ${product.shippingType}`}>{product.shippingType === "domestic" ? "국내배송" : "해외배송"}</span>
      {categoryName && <strong>{categoryName}</strong>}
      <span className={`price-change-shipping ${shippingSummary.kind}`}>배송비 <b>{shippingSummary.text}</b></span>
      <span className="season-badge"><CalendarRange size={12} /> {seasonLabel(product, categoryName)}</span>
    </div>
  );
}

function PriceChangeCard({
  history,
  product,
  todayKey,
  categoryName,
  policy
}: {
  history: PriceHistoryGroup;
  product?: Product;
  todayKey?: string;
  categoryName?: string;
  policy?: PublicShippingPolicy;
}) {
  // 단가표와 같은 정보: 배송 / 카테고리 / 판매기간, 판매가(건강식품 등 지정 판매가 · 농수산물은 자율)
  const salePolicy = product ? salePriceLabel(product.salePriceMode, product.salePrice) : null;
  const saleChanged = history.changes.some((change) => change.field === "salePrice");
  const dayKey = historyDateKey(history.changedAt);
  const yesterdayKey = todayKey ? seoulDateKey(new Date(new Date(`${todayKey}T12:00:00+09:00`).getTime() - 24 * 60 * 60 * 1000)) : "";
  const dayLabel = todayKey && dayKey === todayKey ? "오늘" : yesterdayKey && dayKey === yesterdayKey ? "어제" : "";
  const increased = history.changes.some((change) => change.newPrice > change.oldPrice);
  const decreased = history.changes.some((change) => change.newPrice < change.oldPrice);
  const pricesLocked = usePricesLocked();
  return (
    <article className={`price-change-card ${increased && !decreased ? "increase" : !increased && decreased ? "decrease" : "mixed"}`}>
      <div className="history-thumb-wrap">
        {product
          ? <ProductThumb product={product} />
          : <div className="product-thumb product-thumb-empty"><ImageOff size={22} /><span>이미지 준비중</span></div>}
      </div>
      <div className="price-change-copy">
        <div className="price-change-meta">
          <time>{formatDate(history.changedAt)}</time>
          {dayLabel && <span className={`price-change-day ${dayLabel === "오늘" ? "today" : ""}`}>{dayLabel}</span>}
          <span className={`change-direction-badge ${increased && !decreased ? "increase" : !increased && decreased ? "decrease" : "mixed"}`}>
            {increased && !decreased ? <ArrowUpRight size={13} /> : !increased && decreased ? <ArrowDownRight size={13} /> : <TrendingUp size={13} />}
            {increased && !decreased ? "인상" : !increased && decreased ? "인하" : "변동"}
          </span>
        </div>
        <strong>{history.productName}</strong>
        <small>{history.optionName ? `옵션 · ${history.optionName}` : "상품 기본가격"} · 한 번의 저장에서 변경됨</small>
        {product && <ProductInfoLine product={product} categoryName={categoryName} policy={policy} />}
      </div>
      <div className="price-change-fields">
          {pricesLocked && <PriceLockedBlock variant="inline" label="바뀐 가격은 로그인 후 보여요" />}
          {!pricesLocked && history.changes.map((change) => {
            const changeIncreased = change.newPrice > change.oldPrice;
            const difference = Math.abs(change.newPrice - change.oldPrice);
            return <div className="price-change-field" key={change.id}><span>{priceFieldLabel(change.field)}</span><del>{formatPrice(change.oldPrice)}</del><ChevronRight size={14} /><b>{formatPrice(change.newPrice)}</b><em className={`change-difference ${changeIncreased ? "increase" : "decrease"}`}>{changeIncreased ? "+" : "-"}{formatPrice(difference)} 변동</em></div>;
          })}
          {salePolicy && !saleChanged && product && !pricesLocked && (
            <div className={`price-change-field sale-static sale-${product.salePriceMode}`}><span>판매가</span><b>{salePolicy.main}</b><small>{salePolicy.sub}</small></div>
          )}
      </div>
    </article>
  );
}

type PriceHistoryGroup = {
  key: string;
  productId: string;
  productName: string;
  optionId: string | null;
  optionName: string | null;
  changedAt: string;
  changes: PriceHistory[];
};

function groupPriceHistories(histories: PriceHistory[]) {
  const groups = new Map<string, PriceHistoryGroup>();
  histories.forEach((history) => {
    // A single save uses one changedAt for all fields. Grouping here avoids
    // showing the same product twice when 수강생 단가 and 일반공급가 changed together.
    const key = `${history.productId}|${history.optionId || "base"}|${history.changedAt}`;
    const current = groups.get(key);
    if (current) {
      current.changes.push(history);
    } else {
      groups.set(key, {
        key,
        productId: history.productId,
        productName: history.productName,
        optionId: history.optionId,
        optionName: history.optionName,
        changedAt: history.changedAt,
        changes: [history]
      });
    }
  });
  return Array.from(groups.values()).sort((first, second) => second.changedAt.localeCompare(first.changedAt));
}

function PriceChangeBoard({
  histories,
  products,
  pageSize = 5,
  query = "",
  todayKey,
  dayKeys = [],
  selectedDay = "all",
  onSelectDay,
  onQuery,
  categories = [],
  subcategories,
  policies = []
}: {
  histories: PriceHistory[];
  products: Product[];
  pageSize?: number;
  query?: string;
  todayKey?: string;
  dayKeys?: string[];
  selectedDay?: string;
  onSelectDay?: (day: string) => void;
  onQuery?: (value: string) => void;
  categories?: CatalogData["categories"];
  subcategories?: CatalogData["subcategories"];
  policies?: PublicShippingPolicy[];
}) {
  const categoryNameById = useMemo(() => new Map(categories.map((category) => [category.id, category.name])), [categories]);
  const policyById = useMemo(() => new Map(policies.map((policy) => [policy.id, policy])), [policies]);
  const [page, setPage] = useState(1);
  const [displayPageSize, setDisplayPageSize] = useState(pageSize);
  // 첫 화면은 미리 만든(prerender) 화면과 같게 그리고, 브라우저에 저장된 보기 개수는 그 뒤에 적용합니다.
  useEffect(() => { setDisplayPageSize(readStoredPageSize("public-price-changes", pageSize, 200)); }, [pageSize]);
  const [direction, setDirection] = useState<"all" | "increase" | "decrease">("all");
  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const allGroupedHistories = useMemo(() => groupPriceHistories(histories), [histories]);
  // 카테고리 버튼: 최근 4일 가격변동 전체를 카테고리마다 셈(신규상품과 같은 규칙). 고른 카테고리는 날짜 탭·요약·인상/인하·목록에 함께 걸립니다.
  const categoryTree = useMemo(() => catalogCategoryTree(categories, subcategories), [categories, subcategories]);
  const categoryChips = useMemo(
    () => countCategoryChips(buildCategoryChips(categories, "all"), allGroupedHistories, categoryTree, (history) => productById.get(history.productId)),
    [allGroupedHistories, categories, categoryTree, productById]
  );
  const [categoryKey, setCategoryKey] = useState("all");
  const activeChip = categoryChips.find((chip) => chip.key === categoryKey);
  // 월별 제철상품(신규상품과 같은 칸·규칙): 고른 달의 제철 상품 가격변동만. 건강식품·브랜드별·해외직구 카테고리를 고르면 칸을 숨기고 달로 거르지 않음.
  const [saleMonth, setSaleMonth] = useState<number | "all">("all");
  const currentMonth = todayKey ? Number(todayKey.slice(5, 7)) : 0;
  const hideSeason = hidesSeasonSection({ categoryName: activeChip?.name ?? null, shippingType: "all", categories });
  const monthFilter = hideSeason ? "all" : saleMonth;
  const seasonProducts = useMemo(() => uniqueProducts(allGroupedHistories.map((history) => productById.get(history.productId))), [allGroupedHistories, productById]);
  const categoryHistories = useMemo(() => (activeChip || monthFilter !== "all")
    ? allGroupedHistories.filter((history) => {
      const product = productById.get(history.productId);
      if (!product) return false;
      if (activeChip && !productInCategory(categoryTree, product, activeChip.ids)) return false;
      return monthFilter === "all" || inSaleMonth(product, monthFilter, categoryNameById);
    })
    : allGroupedHistories, [activeChip, allGroupedHistories, categoryNameById, categoryTree, monthFilter, productById]);
  const normalizedQuery = searchKey(query);
  const searchedHistories = useMemo(() => normalizedQuery
    ? categoryHistories.filter((history) => [history.productName, history.optionName, productById.get(history.productId)?.productCode].some((value) => searchKey(value).includes(normalizedQuery)))
    : categoryHistories, [categoryHistories, normalizedQuery, productById]);
  // 날짜 탭(한국 날짜)별 개수와 고른 날짜의 변동
  const dayCounts = useMemo(() => {
    const counts = new Map<string, number>();
    searchedHistories.forEach((history) => {
      const key = historyDateKey(history.changedAt);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return counts;
  }, [searchedHistories]);
  const groupedHistories = useMemo(() => selectedDay === "all"
    ? searchedHistories
    : searchedHistories.filter((history) => historyDateKey(history.changedAt) === selectedDay), [searchedHistories, selectedDay]);
  useEffect(() => { setPage(1); }, [normalizedQuery, selectedDay, categoryKey, monthFilter]);
  const filteredHistories = useMemo(() => groupedHistories.filter((history) => {
    const hasIncrease = history.changes.some((change) => change.newPrice > change.oldPrice);
    const hasDecrease = history.changes.some((change) => change.newPrice < change.oldPrice);
    return direction === "all" || (direction === "increase" && hasIncrease) || (direction === "decrease" && hasDecrease);
  }), [direction, groupedHistories]);
  const totalPages = Math.max(1, Math.ceil(filteredHistories.length / displayPageSize));
  const currentPage = Math.min(page, totalPages);
  const visible = filteredHistories.slice((currentPage - 1) * displayPageSize, currentPage * displayPageSize);
  const increaseCount = groupedHistories.filter((history) => history.changes.some((change) => change.newPrice > change.oldPrice)).length;
  const decreaseCount = groupedHistories.filter((history) => history.changes.some((change) => change.newPrice < change.oldPrice)).length;
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  if (histories.length === 0 && dayKeys.length === 0) {
    return <div className="price-change-empty"><PackageCheck size={24} /><strong>최근 가격변동이 없습니다.</strong><span>가격이 변경되면 상품과 옵션 단위로 표시됩니다.</span></div>;
  }
  const selectedLabel = selectedDay === "all" ? "최근 4일" : selectedDay === todayKey ? "오늘" : dayTabLabel(selectedDay);
  const filterText = boardFilterText(activeChip?.name, monthFilter);
  return (
    <>
      {dayKeys.length > 0 && (
        <div className="price-day-tabs" role="tablist" aria-label="가격변동 날짜">
          {dayKeys.map((day, index) => (
            <button key={day} type="button" role="tab" aria-selected={selectedDay === day} className={selectedDay === day ? "active" : ""} onClick={() => onSelectDay?.(day)}>
              <span>{index === 0 ? "오늘" : index === 1 ? "어제" : `${index}일 전`}</span>
              <strong>{dayTabLabel(day)}</strong>
              <small>{(dayCounts.get(day) ?? 0).toLocaleString("ko-KR")}건</small>
            </button>
          ))}
          <button type="button" role="tab" aria-selected={selectedDay === "all"} className={selectedDay === "all" ? "active" : ""} onClick={() => onSelectDay?.("all")}>
            <span>전체</span>
            <strong>최근 4일</strong>
            <small>{searchedHistories.length.toLocaleString("ko-KR")}건</small>
          </button>
        </div>
      )}
      {dayKeys.length > 0 && (
        <p className="price-day-summary">
          <b>{selectedLabel}</b>{filterText.label && <> <b>{filterText.label}</b></>} 가격변동 {groupedHistories.length.toLocaleString("ko-KR")}건 · <span className="increase">인상 {increaseCount.toLocaleString("ko-KR")}건</span> · <span className="decrease">인하 {decreaseCount.toLocaleString("ko-KR")}건</span>
        </p>
      )}
      <div className="price-board-toolbar">
      <div className="price-direction-filter" aria-label="가격변동 방향 필터">
        <button className={direction === "all" ? "active" : ""} onClick={() => { setDirection("all"); setPage(1); }}>
          전체 <small>{groupedHistories.length}</small>
        </button>
        <button className={`increase ${direction === "increase" ? "active" : ""}`} onClick={() => { setDirection("increase"); setPage(1); }}>
          <ArrowUpRight size={15} /> 인상 <small>{increaseCount}</small>
        </button>
        <button className={`decrease ${direction === "decrease" ? "active" : ""}`} onClick={() => { setDirection("decrease"); setPage(1); }}>
          <ArrowDownRight size={15} /> 인하 <small>{decreaseCount}</small>
        </button>
      </div>
      <PageSizeInput value={displayPageSize} onChange={(value) => { setDisplayPageSize(value); setPage(1); }} label="가격변동 페이지당 표시 수" suffix="개" max={200} storageKey="public-price-changes" />
      </div>
      <CategoryFilterChips chips={categoryChips} value={categoryKey} onChange={setCategoryKey} label="가격변동 카테고리" />
      {!hideSeason && allGroupedHistories.length > 0 && <SeasonMonthFilter products={seasonProducts} categories={categories} saleMonth={saleMonth} onSaleMonth={setSaleMonth} currentMonth={currentMonth} query={query} onQuery={(value) => onQuery?.(value)} />}
      {visible.length > 0 ? (
        <div className="price-change-list">
          {visible.map((history) => (
            <PriceChangeCard
              key={history.key}
              history={history}
              product={productById.get(history.productId)}
              todayKey={todayKey}
              categoryName={(() => { const categoryId = productById.get(history.productId)?.categoryId; return categoryId ? categoryNameById.get(categoryId) : undefined; })()}
              policy={(() => { const policyId = productById.get(history.productId)?.shippingPolicyId; return policyId ? policyById.get(policyId) : undefined; })()}
            />
          ))}
        </div>
      ) : (
        normalizedQuery
          ? <div className="price-change-empty"><Search size={24} /><strong>“{query.trim()}” 검색 결과가 없습니다.</strong><span>{filterText.label ? `${filterText.label}에서 찾지 못했어요. ${filterText.reset} 다시 찾아보세요.` : "최근 3일간 이 상품의 가격변동이 없거나 검색어가 다릅니다."}</span></div>
          : selectedDay !== "all" && (dayCounts.get(selectedDay) ?? 0) === 0
            ? <div className="price-change-empty"><PackageCheck size={24} /><strong>{selectedLabel} {filterText.label ? `${filterText.label} ` : ""}가격변동이 없습니다.</strong><span>{filterText.other}</span></div>
            : <div className="price-change-empty"><PackageCheck size={24} /><strong>선택한 가격변동이 없습니다.</strong><span>전체 버튼을 누르면 모든 가격변동을 확인할 수 있습니다.</span></div>
      )}
      <PageNumbers page={currentPage} totalPages={totalPages} onChange={setPage} label="가격변동 페이지" />
    </>
  );
}

// 품절이슈 날짜 탭: 오늘 + 지난 7일(한국 날짜). 품절 기록은 7일(168시간) 동안 보이므로 7일 전 탭은 기록이 있을 때만 보여 줍니다.
const SOLD_OUT_PAST_DAYS = 7;

function seoulTimeLabel(value: string) {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

function soldOutDaysAgo(dayKey: string, todayKey?: string) {
  if (!dayKey || !todayKey) return null;
  return Math.round((new Date(`${todayKey}T12:00:00+09:00`).getTime() - new Date(`${dayKey}T12:00:00+09:00`).getTime()) / (24 * 60 * 60 * 1000));
}

// 단가표에서 숨긴 상품도 "배송 · 카테고리 · 배송비 · 판매기간" 줄을 보여 주도록, 품절 기록에 실린 상품 정보로 채웁니다.
function issueInfoProduct(issue: SoldOutIssue): Product | undefined {
  if (!issue.shippingType) return undefined;
  return {
    id: issue.productId,
    productCode: issue.productCode ?? null,
    name: issue.productName,
    imageUrl: issue.productImageUrl,
    shippingType: issue.shippingType,
    categoryId: issue.categoryId ?? null,
    shippingPolicyId: issue.shippingPolicyId ?? null,
    saleStartMonth: issue.saleStartMonth ?? null,
    saleEndMonth: issue.saleEndMonth ?? null,
    isAlwaysOnSale: issue.isAlwaysOnSale ?? false,
    isSoldOut: true,
    options: []
  } as unknown as Product;
}

function SoldOutIssueBoard({
  issues: allIssues,
  products = [],
  pageSize = 5,
  query = "",
  todayKey,
  dayKeys = [],
  selectedDay = "all",
  onSelectDay,
  onQuery,
  categories = [],
  subcategories,
  policies = [],
  loading = false
}: {
  issues: SoldOutIssue[];
  products?: Product[];
  pageSize?: number;
  query?: string;
  todayKey?: string;
  dayKeys?: string[];
  selectedDay?: string;
  onSelectDay?: (day: string) => void;
  onQuery?: (value: string) => void;
  categories?: CatalogData["categories"];
  subcategories?: CatalogData["subcategories"];
  policies?: PublicShippingPolicy[];
  loading?: boolean;
}) {
  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const categoryNameById = useMemo(() => new Map(categories.map((category) => [category.id, category.name])), [categories]);
  const policyById = useMemo(() => new Map(policies.map((policy) => [policy.id, policy])), [policies]);
  const [page, setPage] = useState(1);
  const [displayPageSize, setDisplayPageSize] = useState(pageSize);
  useEffect(() => { setDisplayPageSize(readStoredPageSize("public-sold-out-issues", pageSize, 200)); }, [pageSize]);
  const [shipping, setShipping] = useState<"all" | ShippingType>("all");
  const shippingOf = (issue: SoldOutIssue) => productById.get(issue.productId)?.shippingType ?? issue.shippingType;
  // 카테고리 버튼: 최근 7일 품절이슈 전체(고른 배송유형)를 카테고리마다 셈(신규상품과 같은 규칙 — 배송유형을 바꾸면 '전체 카테고리'로).
  // 단가표에서 숨긴 상품은 품절 기록에 실린 카테고리로 셉니다. 고른 카테고리는 날짜 탭·요약·배송유형 숫자·목록에 함께 걸립니다.
  const categoryTree = useMemo(() => catalogCategoryTree(categories, subcategories), [categories, subcategories]);
  const issueProducts = useMemo(() => new Map(allIssues.map((issue) => [issue.id, productById.get(issue.productId) ?? issueInfoProduct(issue)] as const)), [allIssues, productById]);
  const linkedRoots = useMemo(() => linkedRootsByShipping(categoryTree, [...issueProducts.values()].filter((product): product is Product => Boolean(product))), [categoryTree, issueProducts]);
  const categoryChips = useMemo(() => {
    const shown = shipping === "all" ? allIssues : allIssues.filter((issue) => (productById.get(issue.productId)?.shippingType ?? issue.shippingType) === shipping);
    return countCategoryChips(buildCategoryChips(categories, shipping, shipping === "all" ? undefined : linkedRoots[shipping]), shown, categoryTree, (issue) => issueProducts.get(issue.id));
  }, [allIssues, categories, categoryTree, issueProducts, linkedRoots, productById, shipping]);
  const [categoryKey, setCategoryKey] = useState("all");
  const activeChip = categoryChips.find((chip) => chip.key === categoryKey);
  // 월별 제철상품(신규상품과 같은 칸·규칙): 고른 달의 제철 상품 품절만. 건강식품·브랜드별·해외직구 카테고리나
  // 해외배송(해외 카테고리가 모두 그런 카테고리일 때)을 고르면 칸을 숨기고 달로 거르지 않음. 배송유형을 바꿔도 고른 달은 그대로(신규상품과 같게).
  const [saleMonth, setSaleMonth] = useState<number | "all">("all");
  const currentMonth = todayKey ? Number(todayKey.slice(5, 7)) : 0;
  const hideSeason = hidesSeasonSection({ categoryName: activeChip?.name ?? null, shippingType: shipping, categories });
  const monthFilter = hideSeason ? "all" : saleMonth;
  const seasonProducts = useMemo(() => uniqueProducts([...issueProducts.values()]), [issueProducts]);
  const categoryIssues = useMemo(() => (activeChip || monthFilter !== "all")
    ? allIssues.filter((issue) => {
      const product = issueProducts.get(issue.id);
      if (!product) return false;
      if (activeChip && !productInCategory(categoryTree, product, activeChip.ids)) return false;
      return monthFilter === "all" || inSaleMonth(product, monthFilter, categoryNameById);
    })
    : allIssues, [activeChip, allIssues, categoryNameById, categoryTree, issueProducts, monthFilter]);
  const chooseShipping = (next: "all" | ShippingType) => {
    setShipping(next);
    setCategoryKey("all");
    setPage(1);
  };
  const normalizedQuery = searchKey(query);
  const searchedIssues = useMemo(() => normalizedQuery
    ? categoryIssues.filter((issue) => [issue.productName, issue.optionName, issue.productCode ?? productById.get(issue.productId)?.productCode].some((value) => searchKey(value).includes(normalizedQuery)))
    : categoryIssues, [categoryIssues, normalizedQuery, productById]);
  const countByDay = (list: SoldOutIssue[]) => {
    const counts = new Map<string, number>();
    list.forEach((issue) => { const key = historyDateKey(issue.createdAt); counts.set(key, (counts.get(key) ?? 0) + 1); });
    return counts;
  };
  const dayCounts = useMemo(() => countByDay(searchedIssues), [searchedIssues]);
  const allDayCounts = useMemo(() => countByDay(allIssues), [allIssues]);
  const visibleDayKeys = dayKeys.filter((day, index) => index < SOLD_OUT_PAST_DAYS || (allDayCounts.get(day) ?? 0) > 0);
  const dayIssues = useMemo(() => selectedDay === "all"
    ? searchedIssues
    : searchedIssues.filter((issue) => historyDateKey(issue.createdAt) === selectedDay), [searchedIssues, selectedDay]);
  useEffect(() => { setPage(1); }, [normalizedQuery, selectedDay, categoryKey, monthFilter]);
  const domesticCount = dayIssues.filter((issue) => shippingOf(issue) === "domestic").length;
  const overseasCount = dayIssues.filter((issue) => shippingOf(issue) === "overseas").length;
  const filteredIssues = shipping === "all" ? dayIssues : dayIssues.filter((issue) => shippingOf(issue) === shipping);
  const totalPages = Math.max(1, Math.ceil(filteredIssues.length / displayPageSize));
  const currentPage = Math.min(page, totalPages);
  const visible = filteredIssues.slice((currentPage - 1) * displayPageSize, currentPage * displayPageSize);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const selectedLabel = selectedDay === "all" ? "최근 7일" : selectedDay === todayKey ? "오늘" : dayTabLabel(selectedDay);
  const filterText = boardFilterText(activeChip?.name, monthFilter);
  return (
    <>
      {visibleDayKeys.length > 0 && (
        <div className="price-day-tabs sold-out-day-tabs" role="tablist" aria-label="품절 날짜" style={{ gridTemplateColumns: `repeat(${visibleDayKeys.length + 1}, minmax(0, 1fr))` }}>
          {visibleDayKeys.map((day, index) => (
            <button key={day} type="button" role="tab" aria-selected={selectedDay === day} className={selectedDay === day ? "active" : ""} onClick={() => onSelectDay?.(day)}>
              <span>{index === 0 ? "오늘" : index === 1 ? "어제" : `${index}일 전`}</span>
              <strong>{dayTabLabel(day)}</strong>
              <small>{(dayCounts.get(day) ?? 0).toLocaleString("ko-KR")}건</small>
            </button>
          ))}
          <button type="button" role="tab" aria-selected={selectedDay === "all"} className={selectedDay === "all" ? "active" : ""} onClick={() => onSelectDay?.("all")}>
            <span>전체</span>
            <strong>최근 7일</strong>
            <small>{searchedIssues.length.toLocaleString("ko-KR")}건</small>
          </button>
        </div>
      )}
      {visibleDayKeys.length > 0 && (
        <p className="price-day-summary">
          <b>{selectedLabel}</b>{filterText.label && <> <b>{filterText.label}</b></>} 품절 {dayIssues.length.toLocaleString("ko-KR")}건 · 국내배송 {domesticCount.toLocaleString("ko-KR")}건 · 해외배송 {overseasCount.toLocaleString("ko-KR")}건
        </p>
      )}
      <div className="price-board-toolbar">
        <div className="price-direction-filter sold-out-shipping-filter" aria-label="품절이슈 배송유형 필터">
          <button type="button" className={shipping === "all" ? "active" : ""} onClick={() => chooseShipping("all")}>전체 <small>{dayIssues.length}</small></button>
          <button type="button" className={`domestic ${shipping === "domestic" ? "active" : ""}`} onClick={() => chooseShipping("domestic")}>국내배송 <small>{domesticCount}</small></button>
          <button type="button" className={`overseas ${shipping === "overseas" ? "active" : ""}`} onClick={() => chooseShipping("overseas")}>해외배송 <small>{overseasCount}</small></button>
        </div>
        <PageSizeInput value={displayPageSize} onChange={(value) => { setDisplayPageSize(value); setPage(1); }} label="품절이슈 페이지당 표시 수" suffix="개" max={200} storageKey="public-sold-out-issues" />
      </div>
      <CategoryFilterChips chips={categoryChips} value={categoryKey} onChange={setCategoryKey} label="품절이슈 카테고리" />
      {!hideSeason && allIssues.length > 0 && <SeasonMonthFilter products={seasonProducts} categories={categories} saleMonth={saleMonth} onSaleMonth={setSaleMonth} currentMonth={currentMonth} query={query} onQuery={(value) => onQuery?.(value)} />}
      {visible.length > 0 ? (
        <div className="price-change-list sold-out-change-list">
          {visible.map((issue) => {
            const product = productById.get(issue.productId);
            const categoryId = product?.categoryId ?? issue.categoryId ?? undefined;
            const policyId = product?.shippingPolicyId ?? issue.shippingPolicyId ?? undefined;
            return (
              <SoldOutIssueCard
                key={issue.id}
                issue={issue}
                product={product}
                todayKey={todayKey}
                categoryName={categoryId ? categoryNameById.get(categoryId) : undefined}
                policy={policyId ? policyById.get(policyId) : undefined}
              />
            );
          })}
        </div>
      ) : loading ? (
        <div className="price-change-empty"><div className="spinner" /><strong>품절이슈를 불러오는 중입니다…</strong><span>잠시만 기다려 주세요.</span></div>
      ) : (
        normalizedQuery
          ? <div className="price-change-empty"><Search size={24} /><strong>“{query.trim()}” 품절이슈가 없습니다.</strong><span>{filterText.label ? `${filterText.label}에서 찾지 못했어요. ${filterText.reset} 다시 찾아보세요.` : "최근 7일간 이 상품이 품절되지 않았거나 검색어가 다릅니다."}</span></div>
          : allIssues.length === 0
            ? <div className="price-change-empty"><PackageCheck size={24} /><strong>최근 7일 품절 처리 상품이 없습니다.</strong><span>관리자에서 품절 처리된 상품이 이곳에 표시됩니다.</span></div>
            : selectedDay !== "all" && (dayCounts.get(selectedDay) ?? 0) === 0
              ? <div className="price-change-empty"><PackageCheck size={24} /><strong>{selectedLabel} {filterText.label ? `${filterText.label} ` : ""}품절이슈가 없습니다.</strong><span>{filterText.other}</span></div>
              : <div className="price-change-empty"><PackageCheck size={24} /><strong>선택한 품절이슈가 없습니다.</strong><span>전체 버튼을 누르면 모든 품절이슈를 확인할 수 있습니다.</span></div>
      )}
      <PageNumbers page={currentPage} totalPages={totalPages} onChange={setPage} label="품절이슈 페이지" />
    </>
  );
}

// 가격변동 카드와 같은 모양: 썸네일(품절 띠) · 날짜/오늘/품절 뱃지 · 상품명 · 배송/카테고리/판매기간 줄 · 아래 줄에 품절 처리일·현재 상태
function SoldOutIssueCard({ issue, product, todayKey, categoryName, policy }: { issue: SoldOutIssue; product?: Product; todayKey?: string; categoryName?: string; policy?: PublicShippingPolicy }) {
  const dayKey = historyDateKey(issue.createdAt);
  const daysAgo = soldOutDaysAgo(dayKey, todayKey);
  const dayLabel = daysAgo === 0 ? "오늘" : daysAgo === 1 ? "어제" : "";
  const when = daysAgo === null ? "" : daysAgo <= 0 ? "오늘 품절" : daysAgo === 1 ? "어제 품절" : `${daysAgo}일 전 품절`;
  const time = seoulTimeLabel(issue.createdAt);
  const infoProduct = product ?? issueInfoProduct(issue);
  const code = issue.productCode ?? product?.productCode;
  return (
    <article className="price-change-card sold-out">
      <div className="history-thumb-wrap sold-out-thumb-wrap">
        {product
          ? <ProductThumb product={product} />
          : issue.productImageUrl
            ? <img className="product-thumb" src={issue.productImageUrl} alt={issue.productName} width="112" height="112" />
            : <div className="product-thumb product-thumb-empty"><ImageOff size={22} /><span>이미지 준비중</span></div>}
        <span className="thumb-sold-out" aria-hidden="true">품절</span>
      </div>
      <div className="price-change-copy">
        <div className="price-change-meta">
          <time dateTime={dayKey}>{formatDate(issue.createdAt)}</time>
          {dayLabel && <span className={`price-change-day ${dayLabel === "오늘" ? "today" : ""}`}>{dayLabel}</span>}
          <span className="change-direction-badge sold-out"><Ban size={13} strokeWidth={2.6} aria-hidden="true" /> {issue.status}</span>
        </div>
        <strong>{issue.productName}</strong>
        <small>{issue.optionName ? `옵션 · ${issue.optionName}` : code ? `상품코드 ${code}` : "상품 전체"} · 공급처 사정으로 품절 처리</small>
        {infoProduct && <ProductInfoLine product={infoProduct} categoryName={categoryName} policy={policy} />}
      </div>
      <div className="price-change-fields">
        <div className="price-change-field sale-static sold-out-field"><span>품절 처리</span><b>{dayKey ? dayTabLabel(dayKey) : formatDate(issue.createdAt)}{time ? ` ${time}` : ""}</b><small>{when}</small></div>
        <div className="price-change-field sale-static sold-out-field is-status"><span>현재 상태</span><b>품절</b><small>판매중으로 바뀌면 바로 빠집니다</small></div>
      </div>
    </article>
  );
}

// 운영 현황 "이번 달 상품 현황" 숫자를 누르면 그 숫자에 들어간 상품 목록을 보여 줍니다(숫자와 같은 기준).
type MonthlyActivityType = "new_product" | "sold_out";
type MonthlyActivityItem = { productId: string; name: string; productCode: string | null; imageUrl: string | null; isVisible: boolean; isSoldOut: boolean; createdAt: string };

function MonthlyActivityModal({ type, monthLabel, onClose, onPick }: { type: MonthlyActivityType; monthLabel: string; onClose: () => void; onPick: (name: string) => void }) {
  const [items, setItems] = useState<MonthlyActivityItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  // 운영 현황은 1초마다 다시 그려지므로, 닫기 함수가 바뀌어도 목록을 다시 받지 않도록 ref로 둡니다.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    let active = true;
    void apiFetch(`/catalog/monthly-activity?type=${type}`, { auth: false, silent: true })
      .then(async (response) => {
        if (!response.ok) throw new Error("load");
        const payload = (await response.json()) as { ok?: boolean; data?: { items: MonthlyActivityItem[] } };
        if (active) setItems(payload.data?.items ?? []);
      })
      .catch(() => { if (active) setFailed(true); });
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onCloseRef.current(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => { active = false; window.removeEventListener("keydown", closeOnEscape); };
  }, [type]);
  const isNew = type === "new_product";
  const title = `${monthLabel} ${isNew ? "신규 상품" : "품절 전환 (시즌완료)"}`;
  return (
    <div className="public-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="shipping-info-modal monthly-activity-modal" role="dialog" aria-modal="true" aria-labelledby="monthly-activity-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="public-modal-close" onClick={onClose} aria-label="닫기"><X size={20} /></button>
        <span className="section-kicker">{isNew ? "NEW PRODUCTS" : "SOLD OUT"}</span>
        <h2 id="monthly-activity-title">{title} {items && <small>{items.length.toLocaleString("ko-KR")}개</small>}</h2>
        <p className="shipping-info-product">{isNew ? "이번 달에 새로 등록된 상품입니다. 상품을 누르면 단가표에서 바로 보여 드립니다." : "이번 달에 품절로 바뀐 상품입니다(상품마다 가장 최근 품절 시각). 판매중인 상품을 누르면 단가표에서 바로 보여 드립니다."}</p>
        {!items && !failed && <div className="monthly-activity-loading"><div className="spinner" /><span>불러오는 중…</span></div>}
        {failed && <div className="monthly-activity-empty">목록을 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.</div>}
        {items && items.length === 0 && <div className="monthly-activity-empty">이번 달 {isNew ? "신규 상품" : "품절 전환 상품"}이 없습니다.</div>}
        {items && items.length > 0 && (
          <ul className="monthly-activity-list">
            {items.map((item) => {
              const status = !item.isVisible ? { label: "단가표 숨김", tone: "muted" } : item.isSoldOut ? { label: "품절", tone: "soldout" } : isNew ? { label: "판매중", tone: "on" } : { label: "재입고(판매중)", tone: "on" };
              const content = (
                <>
                  <img src={item.imageUrl || "/assets/products/placeholder.webp"} alt="" loading="lazy" />
                  <span className="monthly-activity-name"><strong>{item.name}</strong><small>{formatDate(item.createdAt)} {isNew ? "등록" : "품절"}{item.productCode ? ` · ${item.productCode}` : ""}</small></span>
                  <em className={`monthly-activity-status is-${status.tone}`}>{status.label}</em>
                </>
              );
              return (
                <li key={`${item.productId}-${item.createdAt}`}>
                  {item.isVisible
                    ? <button type="button" onClick={() => { onPick(item.name); onClose(); }} aria-label={`${item.name} 단가표에서 보기`}>{content}<ChevronRight size={16} aria-hidden="true" /></button>
                    : <div className="is-disabled">{content}</div>}
                </li>
              );
            })}
          </ul>
        )}
        <Link className="monthly-activity-link" to={isNew ? "/new-products" : "/sold-out"} onClick={onClose}>{isNew ? "신규상품 메뉴에서 날짜별로 보기" : "품절이슈 메뉴에서 날짜별로 보기"} <ChevronRight size={15} /></Link>
      </section>
    </div>
  );
}

function OperationsBoard({
  operations,
  clock,
  onPickProduct
}: {
  operations: OperationsOverview | null;
  clock: Date | null;
  onPickProduct?: (name: string) => void;
}) {
  const [activityType, setActivityType] = useState<MonthlyActivityType | null>(null);
  return (
    <section className="operations-overview" aria-label="오늘의 운영 현황">
      {/* 날씨 · 날짜 · 시간(3D 날씨) · 오늘 두고푸드 운영 — home-operations.tsx(2026-12-19 네 번째 요청) */}
      <WeatherClockCard operations={operations} clock={clock} />
      <TodayOperationCard operations={operations} />
      {/* 격주 추천 TOP 10 배너(2026-12-26 세 번째 요청 — 오늘 운영 ↔ 이번 달 상품 현황 사이, PC·태블릿은 카드 줄 아래 한 줄) */}
      <PickTopBanner />
      <article className="operations-card monthly-card">
        <div className="operations-card-heading"><CalendarRange size={18} /><div><span>이번 달 상품 현황</span><strong>{clock ? `${seoulMonth(clock)}월 실시간 집계` : "월간 현황 확인 중"}</strong></div></div>
        <div className="monthly-stat-list">
          <button type="button" onClick={() => setActivityType("new_product")} aria-label="이번 달 신규 상품 목록 보기"><PackageCheck size={18} /><span>신규 상품</span><strong>{operations?.monthlyStats.newProducts ?? 0}<small>개</small></strong><ChevronRight className="monthly-stat-more" size={15} aria-hidden="true" /></button>
          <button type="button" onClick={() => setActivityType("sold_out")} aria-label="이번 달 품절 전환 상품 목록 보기"><PackageX size={18} /><span>품절 전환 (시즌완료)</span><strong>{operations?.monthlyStats.soldOutChanges ?? 0}<small>개</small></strong><ChevronRight className="monthly-stat-more" size={15} aria-hidden="true" /></button>
        </div>
        <small className="monthly-stat-hint">숫자를 누르면 해당 상품을 볼 수 있습니다.</small>
      </article>
      {activityType && <MonthlyActivityModal type={activityType} monthLabel={clock ? `${seoulMonth(clock)}월` : "이번 달"} onClose={() => setActivityType(null)} onPick={(name) => onPickProduct?.(name)} />}
    </section>
  );
}

// 휴대폰에서 처음 보여 줄 제철 품목 키워드 수(나머지는 "더보기")
const SEASON_KEYWORD_PREVIEW = 8;

// 주문 가능 여부 안내(2026-11-22 관리자 요청 "흰색·분홍색 카드 뜻이 자세히 안 보면 안 보임"):
// 카드 모양을 그대로 줄인 그림 + "주문 가능 / 주문 불가"를 나란히 보여 줍니다. 단가표·신규상품 공용.
function OrderLegend() {
  return (
    <div className="order-legend" role="note" aria-label="카드 색으로 보는 주문 가능 여부">
      <div className="order-legend-item available">
        <span className="order-legend-card" aria-hidden="true"><i><Check size={13} strokeWidth={3.2} /></i></span>
        <span className="order-legend-text"><strong>주문 가능</strong><small>흰색 카드 · 지금 판매중</small></span>
      </div>
      <div className="order-legend-item unavailable">
        <span className="order-legend-card" aria-hidden="true"><i><Ban size={13} strokeWidth={2.8} /></i></span>
        <span className="order-legend-text"><strong>주문 불가</strong><small>분홍색 카드 · 품절 또는 시즌 종료</small></span>
      </div>
    </div>
  );
}

// 월별 제철상품(월 버튼 · SEASON TIP · "N월 제철" 품목 키워드). 단가표와 신규상품이 함께 씁니다.
function SeasonMonthFilter({
  products,
  categories,
  saleMonth,
  onSaleMonth,
  currentMonth,
  query,
  onQuery
}: {
  products: Product[];
  categories: CatalogData["categories"];
  saleMonth: number | "all";
  onSaleMonth: (month: number | "all") => void;
  currentMonth: number;
  query: string;
  onQuery: (value: string) => void;
}) {
  // 제철 정보: 선택한 달(전체면 이번 달)에 판매기간이 걸친 제철 상품을 품목명 기준으로 묶어 보여줍니다.
  const highlightMonth = saleMonth === "all" ? currentMonth : saleMonth;
  const keywordRowRef = useRef<HTMLDivElement>(null);
  // 휴대폰(720px 이하)은 품목 키워드를 좌우로 밀지 않고 두세 줄로 펼쳐 보여 주고, 나머지는 "더보기"로 엽니다.
  const [keywordsOpen, setKeywordsOpen] = useState(false);
  useEffect(() => { setKeywordsOpen(false); }, [highlightMonth]);
  // 좌우로 더 밀 수 있을 때만 화살표를 켭니다.
  const [keywordScroll, setKeywordScroll] = useState({ left: false, right: false });
  useEffect(() => {
    const row = keywordRowRef.current;
    if (!row) return;
    const update = () => {
      const next = { left: row.scrollLeft > 2, right: row.scrollLeft + row.clientWidth < row.scrollWidth - 2 };
      setKeywordScroll((current) => (current.left === next.left && current.right === next.right ? current : next));
    };
    update();
    row.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(row);
    return () => { row.removeEventListener("scroll", update); observer?.disconnect(); };
  }, [highlightMonth, products]);
  const seasonalHighlights = useMemo(() => {
    if (!highlightMonth) return { total: 0, byCategory: [] as Array<{ name: string; count: number }>, keywords: [] as Array<{ keyword: string; count: number }> };
    const inSeason = products.filter((product) => {
      const category = categories.find((item) => item.id === product.categoryId);
      if (!seasonApplies(product, category?.name) || product.isAlwaysOnSale) return false;
      if (!product.saleStartMonth || !product.saleEndMonth) return false;
      return isMonthInSeason(highlightMonth, product.saleStartMonth, product.saleEndMonth);
    });
    const categoryCounts = new Map<string, number>();
    const keywordCounts = new Map<string, number>();
    for (const product of inSeason) {
      const category = categories.find((item) => item.id === product.categoryId);
      const categoryName = category?.name ?? "기타";
      categoryCounts.set(categoryName, (categoryCounts.get(categoryName) ?? 0) + 1);
      const keyword = product.name.replace(/[[(].*?[\])]/g, " ").split(/\s+/).find((token) => /[가-힣A-Za-z]{2,}/.test(token))?.replace(/[^가-힣A-Za-z]/g, "") ?? "";
      if (keyword.length >= 2) keywordCounts.set(keyword, (keywordCounts.get(keyword) ?? 0) + 1);
    }
    return {
      total: inSeason.length,
      byCategory: [...categoryCounts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      // 품목 키워드는 모두 보여 주고(많으면 좌우로 밀어서 봄), 너무 많을 때만 상위 80개로 자릅니다.
      keywords: [...keywordCounts.entries()].map(([keyword, count]) => ({ keyword, count })).sort((a, b) => b.count - a.count).slice(0, 80)
    };
  }, [products, categories, highlightMonth]);
  return (
    <div className="month-filter">
      <span><CalendarRange size={15} /> 월별 제철상품</span>
      <div>
        <button className={saleMonth === "all" ? "active" : ""} onClick={() => onSaleMonth("all")}>전체</button>
        {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
          <button key={month} className={saleMonth === month ? "active" : month === currentMonth ? "current" : ""} onClick={() => onSaleMonth(month)}>{month}월</button>
        ))}
      </div>
      <small>월을 고르면 그 달에 판매하는 제철 상품만 보입니다. 제철 월이 없는 상시 판매 상품은 '전체'에서 확인하세요.</small>
      <strong className="season-prep-message"><span>SEASON TIP</span> 미리미리 제철 시즌이 되기 전에, 판매 상품을 준비해보세요!</strong>
      {highlightMonth > 0 && (
        <div className="season-highlight" aria-live="polite">
          <div className="season-highlight-title">
            <strong>{highlightMonth}월 제철</strong>
            {seasonalHighlights.total > 0 ? <b className="season-highlight-total">{seasonalHighlights.total.toLocaleString("ko-KR")}개 상품</b> : <span>등록된 제철 상품이 없습니다.</span>}
          </div>
          {seasonalHighlights.byCategory.length > 0 && (
            <ul className="season-highlight-categories" aria-label={`${highlightMonth}월 제철 카테고리별 상품 수`}>
              {seasonalHighlights.byCategory.map((item) => <li key={item.name}>{item.name}<b>{item.count.toLocaleString("ko-KR")}</b></li>)}
            </ul>
          )}
          {seasonalHighlights.keywords.length > 0 && (
            <div className="season-keyword-slider">
            <button type="button" className="season-keyword-arrow prev" disabled={!keywordScroll.left} onClick={() => keywordRowRef.current?.scrollBy({ left: -Math.max(240, (keywordRowRef.current?.clientWidth ?? 600) * 0.8), behavior: "smooth" })} aria-label="제철 품목 왼쪽으로"><ChevronLeft size={18} /></button>
            <div className={`season-highlight-keywords${keywordsOpen ? "" : " is-collapsed"}`} ref={keywordRowRef}>
              {seasonalHighlights.keywords.map((item) => (
                <button type="button" key={item.keyword} className={query.trim() === item.keyword ? "active" : ""} onClick={() => onQuery(query.trim() === item.keyword ? "" : item.keyword)} aria-pressed={query.trim() === item.keyword}>
                  {item.keyword}<small>{item.count}</small>
                </button>
              ))}
              {seasonalHighlights.keywords.length > SEASON_KEYWORD_PREVIEW && (
                <button type="button" className="season-keyword-more" onClick={() => setKeywordsOpen((open) => !open)} aria-expanded={keywordsOpen}>
                  {keywordsOpen ? "접기" : `+${seasonalHighlights.keywords.length - SEASON_KEYWORD_PREVIEW}개 더보기`}
                </button>
              )}
            </div>
            <button type="button" className="season-keyword-arrow next" disabled={!keywordScroll.right} onClick={() => keywordRowRef.current?.scrollBy({ left: Math.max(240, (keywordRowRef.current?.clientWidth ?? 600) * 0.8), behavior: "smooth" })} aria-label="제철 품목 오른쪽으로"><ChevronRight size={18} /></button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function CatalogHome() {
  const [data, setData] = useState<CatalogData>(emptyCatalogData);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [fullLoadFailed, setFullLoadFailed] = useState(false);
  const retryFullLoad = useRef<() => void>(() => undefined);
  const [operations, setOperations] = useState<OperationsOverview | null>(null);
  const [clock, setClock] = useState<Date | null>(null);
  const [query, setQuery] = useState("");
  const [shippingType, setShippingType] = useState<"all" | ShippingType>("all");
  const [categoryId, setCategoryId] = useState("all");
  // 고른 1차 아래 칸(2차·3차, migration 040): 상품이 들어 있는 칸만 버튼으로 한 줄 더 보여 줍니다(예: 브랜드별 > 국내 건강식품 > 광동365).
  const [subCategoryIds, setSubCategoryIds] = useState<string[] | null>(null);
  const [leafCategoryIds, setLeafCategoryIds] = useState<string[] | null>(null);
  const pickCategory = (next: string) => {
    setCategoryId(next);
    setSubCategoryIds(null);
    setLeafCategoryIds(null);
  };
  const [saleMonth, setSaleMonth] = useState<number | "all">("all");
  const [catalogPageSize, setCatalogPageSize] = useState(12);
  useEffect(() => { setCatalogPageSize(readStoredPageSize("public-catalog", 12, 200)); }, []);
  const [currentPage, setCurrentPage] = useState(1);
  const [shippingInfo, setShippingInfo] = useState<{ product: Product; policy?: PublicShippingPolicy } | null>(null);
  const policyById = useMemo(() => new Map((data.shippingPolicies ?? []).map((policy) => [policy.id, policy])), [data.shippingPolicies]);
  // 백과사전 "단가표에서 보기"(/?q=품목명): 필터를 풀고 그 이름으로 찾은 뒤 단가표로 이동합니다.
  const location = useLocation();
  const linkedQuery = new URLSearchParams(location.search).get("q")?.trim() ?? "";
  useEffect(() => {
    if (!linkedQuery) return;
    setShippingType("all");
    setCategoryId("all");
    setSaleMonth("all");
    setQuery(linkedQuery);
    // 상품·공지·백과사전 미리보기가 늦게 그려지면 단가표 위치가 내려가므로, 직접 스크롤하기 전까지 몇 번 다시 맞춥니다.
    let alignedY: number | null = null;
    const align = () => {
      if (alignedY !== null && Math.abs(window.scrollY - alignedY) > 4) return;
      const table = document.querySelector("#price-table");
      if (!table) return;
      // 부드러운 스크롤(CSS)은 도중에 아래 내용이 늘면 엉뚱한 곳에 멈추므로 바로 옮깁니다.
      table.scrollIntoView({ block: "start", behavior: "instant" });
      alignedY = window.scrollY;
    };
    const timers = [250, 800, 1600, 3000].map((wait) => window.setTimeout(align, wait));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [linkedQuery]);

  const catalogVersionRef = useCatalogVersionRef(data.catalogVersion);
  useEffect(() => {
    let active = true;
    const refreshCatalog = async () => {
      const initial = await loadCatalogInitial();
      if (!active) return;
      if (initial) {
        setData(initial);
        setCatalogLoading(false);
      }
      // 전체 상품을 못 받으면(일시 오류) 잠시 뒤 다시 시도하고, 그래도 안 되면 안내와 "다시 불러오기"를 보여 줍니다.
      for (const wait of [0, 2000, 5000, 10000]) {
        if (wait) await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (!active) return;
        const next = await loadCatalog();
        if (!active) return;
        if (next) {
          setData(next);
          setCatalogLoading(false);
          setFullLoadFailed(false);
          return;
        }
      }
      setCatalogLoading(false);
      setFullLoadFailed(true);
    };
    void refreshCatalog();
    const reloadCatalog = () => {
      void loadCatalog().then((next) => {
        if (active && next) {
          setData(next);
          setFullLoadFailed(false);
        }
      });
    };
    retryFullLoad.current = reloadCatalog;
    // 화면이 보일 때만 1분마다(그리고 창에 돌아올 때) '바뀐 게 있는지'만 묻고, 바뀌었을 때만 전체 목록을 다시 받습니다(catalog-updates.ts).
    const stopWatching = watchCatalogVersion({ currentVersion: () => catalogVersionRef.current, onChange: reloadCatalog });
    return () => {
      active = false;
      stopWatching();
    };
  }, [catalogVersionRef]);

  useEffect(() => {
    let active = true;
    const refreshOperations = () => {
      void loadOperations().then((next) => {
        if (active && next) setOperations(next);
      });
    };
    refreshOperations();
    setClock(new Date());
    // 운영 현황(날씨·선과장·이번 달 현황)은 화면이 보일 때만 5분마다 새로 받습니다(서버도 5분 동안 같은 값을 다시 씀).
    const stopOperations = startVisibleInterval(refreshOperations, 5 * 60 * 1000);
    const clockTimer = window.setInterval(() => setClock(new Date()), 1000);
    return () => {
      active = false;
      stopOperations();
      window.clearInterval(clockTimer);
    };
  }, []);

  // 카테고리 트리(1차 > 2차 > 3차)와 상품 여러 카테고리(migration 040): 상품은 대표 카테고리 또는 함께 넣은 카테고리로 찾고, 목록에는 한 번만
  const categoryTree = useMemo(() => catalogCategoryTree(data.categories, data.subcategories), [data.categories, data.subcategories]);
  const linkedRoots = useMemo(() => linkedRootsByShipping(categoryTree, data.products), [categoryTree, data.products]);
  const visibleCategories = useMemo(() => buildCategoryChips(data.categories, shippingType, shippingType === "all" ? undefined : linkedRoots[shippingType]), [data.categories, linkedRoots, shippingType]);
  const selectedChip = categoryId === "all" ? null : visibleCategories.find((chip) => chip.key === categoryId) ?? null;
  const chipProducts = useMemo(() => (selectedChip
    ? data.products.filter((product) => (shippingType === "all" || product.shippingType === shippingType) && productInCategory(categoryTree, product, selectedChip.ids))
    : []), [categoryTree, data.products, selectedChip, shippingType]);
  const subChips = useMemo(() => (selectedChip ? childChips(categoryTree, selectedChip.ids, chipProducts) : []), [categoryTree, chipProducts, selectedChip]);
  const leafChips = useMemo(() => (subCategoryIds ? childChips(categoryTree, subCategoryIds, chipProducts) : []), [categoryTree, chipProducts, subCategoryIds]);
  const narrowIds = leafCategoryIds ?? subCategoryIds ?? selectedChip?.ids ?? null;
  // 건강식품·브랜드별·해외직구(농수산물이 아닌 카테고리)를 고르면 월별 제철상품 칸을 숨기고 고른 달로도 거르지 않음(2026-11-30)
  const hideSeason = hidesSeasonSection({ categoryName: selectedChip?.name ?? null, shippingType, categories: data.categories });
  const monthFilter = hideSeason ? "all" : saleMonth;
  const filteredProducts = useMemo(() => data.products.filter((product) => {
    const normalized = query.trim().toLowerCase();
    const category = data.categories.find((item) => item.id === product.categoryId)?.name ?? "";
    return (shippingType === "all" || product.shippingType === shippingType)
      && (!narrowIds || productInCategory(categoryTree, product, narrowIds))
      && (monthFilter === "all" || (
        seasonApplies(product, category)
        && (product.isAlwaysOnSale || isMonthInSeason(monthFilter, product.saleStartMonth, product.saleEndMonth))
      ))
      && (!normalized || `${product.name} ${product.origin ?? ""} ${category}`.toLowerCase().includes(normalized));
  }), [categoryTree, data.categories, data.products, narrowIds, query, monthFilter, shippingType]);
  // 옵션 묶음으로 묶은 상품은 카드 하나로 보여 주므로, 쪽 나누기도 카드 기준입니다.
  const catalogCards = useMemo(() => buildCatalogCards(filteredProducts, data.products, data.groups), [data.groups, data.products, filteredProducts]);
  const totalPages = Math.max(1, Math.ceil(catalogCards.length / catalogPageSize));
  const paginatedCards = useMemo(() => {
    const startIndex = (currentPage - 1) * catalogPageSize;
    return catalogCards.slice(startIndex, startIndex + catalogPageSize);
  }, [catalogCards, catalogPageSize, currentPage]);
  const catalogOptionTotal = catalogOptionCount(catalogCards);
  const visiblePageNumbers = useMemo(() => {
    const pageWindowSize = 5;
    let startPage = Math.max(1, currentPage - Math.floor(pageWindowSize / 2));
    const endPage = Math.min(totalPages, startPage + pageWindowSize - 1);
    startPage = Math.max(1, endPage - pageWindowSize + 1);
    return Array.from({ length: Math.max(0, endPage - startPage + 1) }, (_, index) => startPage + index);
  }, [currentPage, totalPages]);

  useEffect(() => {
    setCurrentPage(1);
  }, [categoryId, subCategoryIds, leafCategoryIds, query, saleMonth, shippingType, catalogPageSize]);

  useEffect(() => {
    if (totalPages > 0 && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const changeCatalogPage = (page: number) => {
    if (page < 1 || page > totalPages || page === currentPage) return;
    setCurrentPage(page);
    window.requestAnimationFrame(() => {
      document.querySelector("#price-table")?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start"
      });
    });
  };


  const catalogItemCount = data.products.reduce((total, product) => total + Math.max(1, product.options?.length ?? 0), 0);
  const catalogTotalCount = data.catalogTotals?.productCount ?? catalogItemCount;
  const recentChangeCount = data.priceHistoryCount ?? data.priceHistory.length;
  const currentMonth = clock ? seoulMonth(clock) : 0;
  return (
    <PageFrame>
      <main className="catalog-main">
        <OperationsBoard operations={operations} clock={clock} onPickProduct={(name) => {
          // 고른 상품만 보이도록 필터를 풀고 상품명으로 찾은 뒤 단가표로 이동합니다.
          setShippingType("all");
          setCategoryId("all");
          setSaleMonth("all");
          setQuery(name);
          window.requestAnimationFrame(() => document.querySelector("#price-table")?.scrollIntoView({ behavior: "smooth", block: "start" }));
        }} />
        {/* 입점 안내 배너는 운영 현황(날씨) 바로 아래, 공지사항 위에 둡니다(2026-11-24 관리자 요청). */}
        <PartnerBanner />
        <HomeNoticeBoard notices={data.notices} />
        {/* N월 제철 백과사전 미리보기: 2026-11-24 관리자 요청으로 메인 홈에서 잠시 뺐습니다(백과사전 메뉴는 그대로).
            다시 보이려면 아래 줄과 파일 위쪽 EncyclopediaTeaser lazy import의 주석을 풀면 됩니다.
        <Suspense fallback={null}><EncyclopediaTeaser products={data.products} categories={data.categories} /></Suspense>
        */}
        <section className="catalog-hero">
          <div>
            <span className="hero-eyebrow"><Sparkles size={14} /> 판매자를 위한 실시간 상품 정보</span>
            <h1>좋은 먹거리 <mark className="hero-highlight">신선함</mark> 그대로</h1>
            <p>생산자와 판매자를 연결하고, 필요한 먹거리를 빠르게 공급하는,<br className="hero-motto-break" /> 대한민국 도매 플랫폼 두고푸드.</p>
          </div>
          <div className="hero-summary">
            <div><strong>{catalogTotalCount.toLocaleString("ko-KR")}</strong><span>등록 상품</span></div>
            <div><strong>{data.categories.length}</strong><span>카테고리</span></div>
            <div><strong>{recentChangeCount}</strong><span>최근 변동</span></div>
          </div>
        </section>
        <section className="catalog-panel" id="price-table">
          <div className="section-heading table-heading">
            <div><span className="section-kicker">PRODUCT LIST</span><h2>상품 단가표</h2><p>상품을 누르면 옵션별 공급가·최근 7일 가격 흐름·배송 안내를 한 번에 볼 수 있습니다.</p></div>
            <div className="catalog-table-tools">
              <span className="result-count">총 {catalogCards.length.toLocaleString("ko-KR")}개 상품{catalogOptionTotal > catalogCards.length && <small> · 옵션 {catalogOptionTotal.toLocaleString("ko-KR")}개</small>}</span>
              <PageSizeInput value={catalogPageSize} onChange={setCatalogPageSize} label="페이지당 상품 수" suffix="개" max={200} presets={[8, 12, 20, 40, 80]} storageKey="public-catalog" className="page-size-control" />
            </div>
          </div>
          <div className="filter-toolbar">
            <div className="search-field"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상품명, 원산지 검색" /></div>
            <div className="segmented-control" aria-label="배송 유형">
              {(["all", "domestic", "overseas"] as const).map((value) => (
                <button key={value} className={shippingType === value ? "active" : ""} onClick={() => { setShippingType(value); pickCategory("all"); }}>
                  {value === "all" ? "전체" : value === "domestic" ? "국내배송" : "해외배송"}
                </button>
              ))}
            </div>
          </div>
          <div className="category-chips">
            <button className={categoryId === "all" ? "active" : ""} onClick={() => pickCategory("all")}>전체 카테고리</button>
            {visibleCategories.map((chip) => <button key={chip.key} className={categoryId === chip.key ? "active" : ""} onClick={() => pickCategory(chip.key)}>{chip.name}</button>)}
          </div>
          {selectedChip && subChips.length > 0 && (
            <div className="category-chips is-sub" aria-label={`${selectedChip.name} 아래 카테고리`}>
              <button className={!subCategoryIds ? "active" : ""} onClick={() => { setSubCategoryIds(null); setLeafCategoryIds(null); }}>전체 <small>{chipProducts.length}</small></button>
              {subChips.map((chip) => <button key={chip.id} className={subCategoryIds?.[0] === chip.ids[0] ? "active" : ""} onClick={() => { setSubCategoryIds(chip.ids); setLeafCategoryIds(null); }}>{chip.name} <small>{chip.count}</small></button>)}
            </div>
          )}
          {subCategoryIds && leafChips.length > 0 && (
            <div className="category-chips is-sub is-leaf" aria-label="아래 카테고리">
              <button className={!leafCategoryIds ? "active" : ""} onClick={() => setLeafCategoryIds(null)}>전체</button>
              {leafChips.map((chip) => <button key={chip.id} className={leafCategoryIds?.[0] === chip.ids[0] ? "active" : ""} onClick={() => setLeafCategoryIds(chip.ids)}>{chip.name} <small>{chip.count}</small></button>)}
            </div>
          )}
          {!hideSeason && <SeasonMonthFilter products={data.products} categories={data.categories} saleMonth={saleMonth} onSaleMonth={setSaleMonth} currentMonth={currentMonth} query={query} onQuery={setQuery} />}
          <OrderLegend />
          {fullLoadFailed && data.isPartial && (
            <div className="catalog-partial-warning" role="status">
              <strong>전체 상품을 아직 불러오지 못해 일부({data.products.length}개)만 보이고 있습니다.</strong>
              <button type="button" onClick={() => { setFullLoadFailed(false); retryFullLoad.current(); }}>다시 불러오기</button>
            </div>
          )}
          <div className="catalog-table-wrap">
            <CatalogProductGrid
              cards={paginatedCards}
              categories={data.categories}
              policyById={policyById}
              currentMonth={currentMonth}
              onShipping={setShippingInfo}
            />
            {catalogLoading ? <div className="catalog-loading-state"><div className="spinner" /><strong>최신 상품을 불러오고 있습니다.</strong><span>이전 상품 대신 현재 데이터만 표시합니다.</span></div> : filteredProducts.length === 0 && <div className="empty-state"><PackageSearch size={30} /><strong>조건에 맞는 상품이 없습니다.</strong><span>검색어나 카테고리를 변경해 주세요.</span></div>}
          </div>
          {totalPages > 1 && (
            <div className="catalog-pagination">
              <span className="catalog-pagination-summary">
                {(currentPage - 1) * catalogPageSize + 1}-{Math.min(currentPage * catalogPageSize, catalogCards.length)}
                <small> / 총 {catalogCards.length}개</small>
              </span>
              <nav aria-label="상품 단가표 페이지">
                <button
                  type="button"
                  className="catalog-page-step catalog-page-edge"
                  onClick={() => changeCatalogPage(1)}
                  disabled={currentPage === 1}
                  aria-label="첫 상품 페이지"
                >
                  <ChevronsLeft size={16} /><span>처음</span>
                </button>
                <button
                  type="button"
                  className="catalog-page-step"
                  onClick={() => changeCatalogPage(currentPage - 1)}
                  disabled={currentPage === 1}
                  aria-label="이전 상품 페이지"
                >
                  <ChevronLeft size={16} /><span>이전</span>
                </button>
                <div className="catalog-page-numbers">
                  {visiblePageNumbers.map((page, index) => (
                    <Fragment key={page}>
                      {index > 0 && <span aria-hidden="true">/</span>}
                      <button
                        type="button"
                        className={currentPage === page ? "active" : ""}
                        onClick={() => changeCatalogPage(page)}
                        aria-current={currentPage === page ? "page" : undefined}
                        aria-label={`${page}페이지`}
                      >
                        {page}
                      </button>
                    </Fragment>
                  ))}
                </div>
                <button
                  type="button"
                  className="catalog-page-step"
                  onClick={() => changeCatalogPage(currentPage + 1)}
                  disabled={currentPage === totalPages}
                  aria-label="다음 상품 페이지"
                >
                  <span>다음</span><ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  className="catalog-page-step catalog-page-edge"
                  onClick={() => changeCatalogPage(totalPages)}
                  disabled={currentPage === totalPages}
                  aria-label="마지막 상품 페이지"
                >
                  <span>마지막</span><ChevronsRight size={16} />
                </button>
              </nav>
            </div>
          )}
        </section>
      </main>
      {shippingInfo && <ShippingInfoModal product={shippingInfo.product} policy={shippingInfo.policy} onClose={() => setShippingInfo(null)} />}
    </PageFrame>
  );
}

export function GuidePage() {
  const [settings, setSettings] = useState<CatalogData["settings"] | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [faqPage, setFaqPage] = useState(1);
  const [faqQuery, setFaqQuery] = useState("");
  const [noticePage, setNoticePage] = useState(1);
  const [selectedNotice, setSelectedNotice] = useState<Notice | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    void loadGuideSettings().then((next) => next && setSettings(next));
    void loadNotices().then((next) => next && setNotices(next));
  }, []);
  // 메인 홈 공지에서 넘어오면(?notice=공지 id) 그 공지를 바로 열고, 주소의 notice는 지웁니다(뒤로 가기는 홈으로).
  const requestedNoticeId = new URLSearchParams(location.search).get("notice");
  useEffect(() => {
    if (!requestedNoticeId || notices.length === 0) return;
    const target = notices.find((notice) => notice.id === requestedNoticeId);
    if (target) setSelectedNotice(target);
    navigate({ pathname: location.pathname, search: "" }, { replace: true });
  }, [requestedNoticeId, notices, navigate, location.pathname]);
  useEffect(() => {
    setNoticePage(1);
  }, [notices.length]);
  const guide = settings ? parseGuideContent(settings.guide_sections) : { ...fallbackGuideContent, faq: [] };
  const faqPageSize = 5;
  // FAQ 검색: 질문·답변에서 띄어쓰기·대소문자 무시하고 찾습니다.
  const normalizedFaqQuery = searchKey(faqQuery);
  const matchedFaq = normalizedFaqQuery ? guide.faq.filter((item) => searchKey(`${item.q} ${item.a}`).includes(normalizedFaqQuery)) : guide.faq;
  const faqPageCount = Math.max(1, Math.ceil(matchedFaq.length / faqPageSize));
  const visibleFaq = matchedFaq.slice((faqPage - 1) * faqPageSize, faqPage * faqPageSize);
  // 운영 공지는 날짜(표시하는 수정일) 기준 최신순, 가장 최근 공지는 "★ 최신"으로 강조합니다.
  const { pinnedNotice, generalNotices, latestNoticeId } = splitNotices(notices);
  // 공지사항 화면(2026-11-30 관리자 요청 "공지사항스러운 느낌이 안 나고 정리정돈이 안 된 느낌 — 들어왔을 때 정리정돈 잘 되어 있고 가독성 좋게,
  // 내용은 그대로"): 게시판처럼 구분 · 제목(한 줄 미리보기) · 등록일 줄, 필독 공지는 맨 위 고정, 셀러 가이드는 같은 모양의 카드로.
  const noticePageSize = 6;
  const noticePageCount = Math.max(1, Math.ceil(generalNotices.length / noticePageSize));
  const visibleGeneralNotices = generalNotices.slice((noticePage - 1) * noticePageSize, noticePage * noticePageSize);
  const noticeTotal = generalNotices.length + (pinnedNotice ? 1 : 0);
  const orderIcons = [Clock3, Truck, WalletCards];
  const noticeRow = (notice: Notice, kind: "pinned" | "latest" | "normal") => (
    <li key={notice.id}>
      <button className={`nb-row is-${kind}`} type="button" onClick={() => setSelectedNotice(notice)}>
        <span className={`nb-tag is-${kind}`}>{kind === "pinned" ? <><Bell size={12} aria-hidden="true" /> 필독</> : kind === "latest" ? <><Star size={12} aria-hidden="true" /> 최신</> : "공지"}</span>
        <span className="nb-title">
          <strong>{notice.title}</strong>
          {notice.content && <small>{notice.content}</small>}
        </span>
        <time className="nb-date" dateTime={notice.updatedAt}>{formatDate(notice.updatedAt)}</time>
        <ChevronRight className="nb-go" size={17} aria-hidden="true" />
      </button>
    </li>
  );
  return (
    <PageFrame>
      <main className="content-page nb-page">
        <header className="nb-hero">
          <span className="section-kicker">NOTICE & SELLER GUIDE</span>
          <h1>공지사항</h1>
          <p>두고푸드 운영 공지와 판매 전 반드시 확인해야 할 발주·배송·CS 기준을 한곳에서 확인하세요.</p>
          <nav className="nb-jump" aria-label="공지사항 바로가기">
            <a href="#nb-notices"><Megaphone size={15} aria-hidden="true" /> 운영 공지{noticeTotal > 0 && <b>{noticeTotal}</b>}</a>
            <a href="#nb-must"><ShieldCheck size={15} aria-hidden="true" /> 셀러 필독사항</a>
            <a href="#nb-order"><PackageSearch size={15} aria-hidden="true" /> 발주·배송</a>
            <a href="#nb-cs"><CircleHelp size={15} aria-hidden="true" /> CS 요청</a>
            <a href="#nb-etc"><Info size={15} aria-hidden="true" /> 기타 안내</a>
            <a href="#nb-faq"><Search size={15} aria-hidden="true" /> 자주 묻는 질문</a>
          </nav>
        </header>

        {(pinnedNotice || generalNotices.length > 0) && (
          <section className="nb-card nb-board" id="nb-notices" aria-labelledby="nb-notices-title">
            <div className="nb-head">
              <span className="nb-head-icon" aria-hidden="true"><Megaphone size={19} /></span>
              <div><span className="nb-kicker">NOTICE</span><h2 id="nb-notices-title">운영 공지</h2></div>
              <p>제목을 누르면 이미지·영상이 포함된 전체 내용을 볼 수 있어요.</p>
            </div>
            <div className="nb-table-head" aria-hidden="true"><span>구분</span><span>제목</span><span>등록일</span></div>
            <ul className="nb-list">
              {pinnedNotice && noticeRow(pinnedNotice, "pinned")}
              {visibleGeneralNotices.map((notice) => noticeRow(notice, notice.id === latestNoticeId ? "latest" : "normal"))}
            </ul>
            {noticePageCount > 1 && <nav className="nb-pagination" aria-label="운영 공지 페이지">{Array.from({ length: noticePageCount }, (_, index) => index + 1).map((value) => <button type="button" key={value} className={noticePage === value ? "active" : ""} onClick={() => setNoticePage(value)} aria-current={noticePage === value ? "page" : undefined}>{value}</button>)}</nav>}
          </section>
        )}

        <section className="nb-card nb-must" id="nb-must" aria-labelledby="nb-must-title">
          <div className="nb-head">
            <span className="nb-head-icon" aria-hidden="true"><ShieldCheck size={19} /></span>
            <div><span className="nb-kicker">MUST READ</span><h2 id="nb-must-title">셀러 필독사항</h2></div>
            <p>주문하기 전에 꼭 확인해 주세요.</p>
          </div>
          <ul className="nb-checklist">{guide.highlights.map((line) => <li key={line}><Check size={16} aria-hidden="true" /><span>{line}</span></li>)}</ul>
          <dl className="nb-facts" id="nb-order">
            {guide.orderInfo.map((item, index) => {
              const Icon = orderIcons[index] ?? Info;
              return <div key={`${item.label}-${index}`}><dt><Icon size={17} aria-hidden="true" />{item.label}</dt><dd>{item.value}</dd></div>;
            })}
          </dl>
        </section>

        <div className="nb-columns">
          <section className="nb-card" aria-labelledby="nb-method-title">
            <div className="nb-head">
              <span className="nb-head-icon" aria-hidden="true"><PackageSearch size={19} /></span>
              <div><span className="nb-kicker">ORDER</span><h2 id="nb-method-title">발주 방법</h2></div>
            </div>
            <ol className="nb-steps">{guide.orderMethod.map((item, index) => <li key={item}><span aria-hidden="true">{index + 1}</span><p>{item}</p></li>)}</ol>
          </section>
          <section className="nb-card" id="nb-cs" aria-labelledby="nb-cs-title">
            <div className="nb-head">
              <span className="nb-head-icon" aria-hidden="true"><CircleHelp size={19} /></span>
              <div><span className="nb-kicker">CS GUIDE</span><h2 id="nb-cs-title">CS 요청 안내</h2></div>
            </div>
            <p className="nb-lead">{guide.csSummary}</p>
            <p className="nb-text">{guide.csHow}</p>
            <ul className="nb-bullets">{guide.csRules.map((rule) => <li key={rule}>{rule}</li>)}</ul>
          </section>
        </div>

        <section className="nb-card" id="nb-etc" aria-labelledby="nb-etc-title">
          <div className="nb-head">
            <span className="nb-head-icon" aria-hidden="true"><Info size={19} /></span>
            <div><span className="nb-kicker">INFORMATION</span><h2 id="nb-etc-title">기타 안내</h2></div>
          </div>
          <dl className="nb-etc">{guide.etc.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
        </section>

        <section className="nb-card nb-faq" id="nb-faq" aria-labelledby="nb-faq-title">
          <div className="nb-head">
            <span className="nb-head-icon" aria-hidden="true"><CircleHelp size={19} /></span>
            <div><span className="nb-kicker">FAQ</span><h2 id="nb-faq-title">자주 묻는 질문</h2></div>
            <div className="search-field faq-search nb-faq-search"><Search size={16} /><input type="search" value={faqQuery} onChange={(event) => { setFaqQuery(event.target.value); setFaqPage(1); setOpenFaq(null); }} placeholder="궁금한 내용 검색 (예: 세금계산서, 반품)" aria-label="자주 묻는 질문 검색" />{faqQuery && <button type="button" className="search-clear" onClick={() => { setFaqQuery(""); setFaqPage(1); }} aria-label="검색어 지우기"><X size={15} /></button>}</div>
          </div>
          {normalizedFaqQuery && <p className="faq-search-result">“{faqQuery.trim()}” 검색 결과 {matchedFaq.length}개</p>}
          <div className="nb-faq-list">
            {visibleFaq.map((item, index) => {
              const absoluteIndex = (faqPage - 1) * faqPageSize + index;
              const open = openFaq === absoluteIndex;
              return (
                <article key={`${item.q}-${absoluteIndex}`} className={open ? "is-open" : ""}>
                  <button type="button" onClick={() => setOpenFaq(open ? null : absoluteIndex)} aria-expanded={open}>
                    <b aria-hidden="true">Q</b><span>{item.q}</span>{open ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
                  </button>
                  {open && <div className="nb-faq-answer"><b aria-hidden="true">A</b><p>{item.a}</p></div>}
                </article>
              );
            })}
          </div>
          {settings && normalizedFaqQuery && matchedFaq.length === 0 && <div className="faq-empty"><Search size={20} /><strong>“{faqQuery.trim()}”에 맞는 질문이 없습니다.</strong><span>다른 단어로 찾거나 1:1 상담으로 문의해 주세요.</span></div>}
          {!settings && <div className="faq-loading"><div className="spinner" /><span>최신 FAQ를 불러오는 중입니다.</span></div>}
          {faqPageCount > 1 && <nav className="nb-pagination" aria-label="FAQ 페이지">{Array.from({ length: faqPageCount }, (_, index) => index + 1).map((value) => <button type="button" key={value} className={faqPage === value ? "active" : ""} onClick={() => { setFaqPage(value); setOpenFaq(null); }} aria-current={faqPage === value ? "page" : undefined}>{value}</button>)}</nav>}
        </section>
      </main>
      {selectedNotice && <NoticeModal notice={selectedNotice} onClose={() => setSelectedNotice(null)} />}
    </PageFrame>
  );
}

export function NoticesPage() {
  const [data, setData] = useState<CatalogData>(emptyCatalogData);
  const [histories, setHistories] = useState<PriceHistory[] | null>(null);
  useEffect(() => {
    let active = true;
    // 가격변동은 처음 한 번 받고, 그 뒤에는 아래 단가표 버전 확인에서 바뀌었을 때만 다시 받습니다.
    void loadPriceHistory().then((next) => { if (active && next) setHistories(next); });
    return () => { active = false; };
  }, []);
  const [query, setQuery] = useState("");
  // 오늘 날짜는 접속 기기 시계와 상관없이 한국 시간으로 표시하고, 자정이 지나면 바로 바뀝니다.
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    setToday(new Date());
    const timer = window.setInterval(() => setToday(new Date()), 30 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const todayKey = today ? seoulDateKey(today) : undefined;
  const dayKeys = useMemo(() => (todayKey ? recentDayKeys(todayKey) : []), [todayKey]);
  // 처음에는 "오늘" 탭을 보여 줍니다. 고른 날짜가 범위를 벗어나면(자정 지남) 다시 오늘로 맞춥니다.
  // 카톡 가격 변동 안내 링크(?day=YYYY-MM-DD, 2026-12-27)로 열면 그 날짜 탭부터 — 최근 4일 밖이면 오늘.
  const location = useLocation();
  const [pickedDay, setPickedDay] = useState(() => noticeDayParam(location.search));
  const selectedDay = pickedDay === "all" || dayKeys.includes(pickedDay) ? pickedDay : todayKey ?? "all";
  const [downloading, setDownloading] = useState(false);
  const pricesLocked = usePricesLocked();
  const downloadNotice = async () => {
    const days = selectedDay === "all" ? dayKeys : [selectedDay];
    if (days.length === 0) return;
    if (pricesLocked) {
      openSellerLogin("price");
      return;
    }
    setDownloading(true);
    try {
      const response = await apiFetch(`/catalog/price-changes/export?days=${days.join(",")}`);
      if (!response.ok) throw new Error("가격변동 엑셀을 만들지 못했습니다.");
      const blob = await response.blob();
      const short = (day: string) => day.slice(5).replace("-", "");
      const filename = days.length === 1 ? `${short(days[0])} 가격변동 공지.xlsx` : `${short(days[days.length - 1])}-${short(days[0])} 가격변동 공지.xlsx`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`${filename}을 내려받았습니다.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "가격변동 엑셀을 내려받지 못했습니다.");
    } finally {
      setDownloading(false);
    }
  };
  const downloadLabel = selectedDay === "all" ? "최근 4일" : selectedDay === todayKey ? "오늘" : dayTabLabel(selectedDay);
  const catalogVersionRef = useCatalogVersionRef(data.catalogVersion);
  useEffect(() => {
    let active = true;
    const reloadCatalog = () => {
      void loadCatalog().then((next) => {
        if (active && next) setData(next);
      });
    };
    const reloadHistory = () => {
      void loadPriceHistory().then((next) => {
        if (active && next) setHistories(next);
      });
    };
    reloadCatalog();
    const stopWatching = watchCatalogVersion({
      currentVersion: () => catalogVersionRef.current,
      onChange: () => {
        reloadCatalog();
        reloadHistory();
      }
    });
    return () => {
      active = false;
      stopWatching();
    };
  }, [catalogVersionRef]);
  return (
    <PageFrame>
      <main className="content-page">
        <PriceAlertTabs active="price" soldOutCount={data.recentSoldOutIssues.length} />
        <div className="content-hero notice-hero">
          <div><span className="section-kicker">DAILY PRICE BOARD</span><h1>가격변동</h1><p>경매장 시세판처럼 오늘과 지난 3일간 상품별 변동 가격을 날짜별로 정확하게 확인할 수 있습니다.</p></div>
          <div className="notice-hero-actions">
            <button type="button" className="price-notice-download" onClick={() => void downloadNotice()} disabled={downloading || dayKeys.length === 0}><Download size={17} /> {downloading ? "만드는 중…" : "가격변동 엑셀 다운받기"}</button>
            <small>{downloadLabel} 가격변동·품절을 카톡 공지용 표로 받습니다.</small>
          </div>
        </div>
        <section className="history-page-panel is-price">
          <div className="section-heading"><div><span className="section-kicker">PRICE HISTORY</span><h2>날짜별 가격변동</h2><p>상품 썸네일, 상품명, 옵션명과 변경 전후 금액을 함께 표시합니다.</p></div>{today && <div className="today-date-badge" aria-live="polite"><CalendarRange size={16} /><span>오늘</span><strong>{seoulFullDate(today)}</strong></div>}</div>
          <div className="history-search-bar">
            <div className="search-field"><Search size={17} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상품명·상품코드 검색" aria-label="가격변동 상품 검색" />{query && <button type="button" className="search-clear" onClick={() => setQuery("")} aria-label="검색어 지우기"><X size={15} /></button>}</div>
          </div>
          <PriceChangeBoard histories={histories ?? data.priceHistory} products={data.products} pageSize={5} query={query} todayKey={todayKey} dayKeys={dayKeys} selectedDay={selectedDay} onSelectDay={setPickedDay} onQuery={setQuery} categories={data.categories} subcategories={data.subcategories} policies={data.shippingPolicies ?? []} />
        </section>
        <Link className="sold-out-shortcut" to="/sold-out">
          <span className="sold-out-shortcut-icon"><Ban size={20} strokeWidth={2.4} aria-hidden="true" /></span>
          <span className="sold-out-shortcut-copy"><span className="section-kicker">SUPPLY ALERT</span><strong>최근 7일 품절이슈 <b>{data.recentSoldOutIssues.length.toLocaleString("ko-KR")}건</b></strong><small>품절된 상품은 "품절이슈" 메뉴에서 날짜별로 확인할 수 있습니다.</small></span>
          <span className="sold-out-shortcut-go">품절이슈 보기 <ChevronRight size={16} /></span>
        </Link>
      </main>
    </PageFrame>
  );
}

export function SoldOutIssuesPage() {
  const [data, setData] = useState<CatalogData>(emptyCatalogData);
  const [loading, setLoading] = useState(true);
  const catalogVersionRef = useCatalogVersionRef(data.catalogVersion);
  useEffect(() => {
    let active = true;
    const reloadCatalog = () => {
      void loadCatalog().then((next) => {
        if (!active) return;
        if (next) setData(next);
        setLoading(false);
      });
    };
    reloadCatalog();
    const stopWatching = watchCatalogVersion({ currentVersion: () => catalogVersionRef.current, onChange: reloadCatalog });
    return () => {
      active = false;
      stopWatching();
    };
  }, [catalogVersionRef]);
  const [query, setQuery] = useState("");
  // 오늘 날짜는 접속 기기 시계와 상관없이 한국 시간으로 표시하고, 자정이 지나면 바로 바뀝니다.
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    setToday(new Date());
    const timer = window.setInterval(() => setToday(new Date()), 30 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const todayKey = today ? seoulDateKey(today) : undefined;
  const dayKeys = useMemo(() => (todayKey ? recentDayKeys(todayKey, SOLD_OUT_PAST_DAYS) : []), [todayKey]);
  // 처음에는 "오늘" 탭을 보여 줍니다. 고른 날짜가 범위를 벗어나면(자정 지남) 다시 오늘로 맞춥니다.
  // 카톡 품절 안내 링크(?day=YYYY-MM-DD, 2026-12-27)로 열면 그 날짜 탭부터 — 최근 7일 밖이면 오늘.
  const location = useLocation();
  const [pickedDay, setPickedDay] = useState(() => noticeDayParam(location.search));
  const selectedDay = pickedDay === "all" || dayKeys.includes(pickedDay) ? pickedDay : todayKey ?? "all";
  return (
    <PageFrame>
      <main className="content-page">
        <PriceAlertTabs active="soldout" soldOutCount={data.recentSoldOutIssues.length} />
        <div className="content-hero notice-hero sold-out-hero">
          <div><span className="section-kicker">SUPPLY ALERT</span><h1>품절이슈</h1><p>공급처 사정으로 품절 처리된 상품을 처리일 기준 최근 7일간 날짜별로 정확하게 확인할 수 있습니다.</p></div>
          <div className="notice-hero-actions">
            <span className="sold-out-retention-chip"><Ban size={16} strokeWidth={2.4} aria-hidden="true" /> 최근 7일 품절 {data.recentSoldOutIssues.length.toLocaleString("ko-KR")}건</span>
            <small>다시 판매중이 되면 바로 빠지고, 7일이 지나면 자동으로 정리됩니다.</small>
          </div>
        </div>
        <section className="history-page-panel is-soldout">
          <div className="section-heading"><div><span className="section-kicker">SOLD OUT HISTORY</span><h2>날짜별 품절이슈</h2><p>상품 썸네일, 상품명과 품절 처리된 날짜·시간을 함께 표시합니다.</p></div>{today && <div className="today-date-badge" aria-live="polite"><CalendarRange size={16} /><span>오늘</span><strong>{seoulFullDate(today)}</strong></div>}</div>
          <div className="history-search-bar">
            <div className="search-field"><Search size={17} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상품명·상품코드 검색" aria-label="품절 상품 검색" />{query && <button type="button" className="search-clear" onClick={() => setQuery("")} aria-label="검색어 지우기"><X size={15} /></button>}</div>
          </div>
          <SoldOutIssueBoard issues={data.recentSoldOutIssues} products={data.products} pageSize={5} query={query} todayKey={todayKey} dayKeys={dayKeys} selectedDay={selectedDay} onSelectDay={setPickedDay} onQuery={setQuery} categories={data.categories} subcategories={data.subcategories} policies={data.shippingPolicies ?? []} loading={loading} />
        </section>
      </main>
    </PageFrame>
  );
}

export function NewProductsPage() {
  const [data, setData] = useState<CatalogData>(emptyCatalogData);
  const [loading, setLoading] = useState(true);
  const catalogVersionRef = useCatalogVersionRef(data.catalogVersion);
  useEffect(() => {
    let active = true;
    const reloadCatalog = () => {
      void loadCatalog().then((next) => {
        if (!active) return;
        if (next) setData(next);
        setLoading(false);
      });
    };
    reloadCatalog();
    const stopWatching = watchCatalogVersion({ currentVersion: () => catalogVersionRef.current, onChange: reloadCatalog });
    return () => {
      active = false;
      stopWatching();
    };
  }, [catalogVersionRef]);
  // 오늘(한국 날짜)은 접속 기기 시간대와 상관없이 맞추고, 자정이 지나면 바로 바뀝니다.
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    setToday(new Date());
    const timer = window.setInterval(() => setToday(new Date()), 30 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const todayKey = today ? seoulDayKey(today) : "";
  const [query, setQuery] = useState("");
  const [shippingType, setShippingType] = useState<"all" | ShippingType>("all");
  const [categoryId, setCategoryId] = useState("all");
  // 처음 들어오면 "오늘" 탭(한국 날짜)을 엽니다.
  const [pickedDay, setPickedDay] = useState("");
  const [saleMonth, setSaleMonth] = useState<number | "all">("all");
  const [pageSize, setPageSize] = useState(12);
  useEffect(() => { setPageSize(readStoredPageSize("public-new-products", 12, 200)); }, []);
  const [page, setPage] = useState(1);
  const [shippingInfo, setShippingInfo] = useState<{ product: Product; policy?: PublicShippingPolicy } | null>(null);
  const policyById = useMemo(() => new Map((data.shippingPolicies ?? []).map((policy) => [policy.id, policy])), [data.shippingPolicies]);
  const categoryNameById = useMemo(() => new Map(data.categories.map((category) => [category.id, category.name])), [data.categories]);
  const settings = useMemo(() => parseNewProductSettings(data.settings?.[NEW_PRODUCT_SETTING_KEY]), [data.settings]);
  const dayKeys = useMemo(() => (todayKey ? newProductDayKeys(todayKey, settings.days) : []), [settings.days, todayKey]);
  const newProducts = useMemo(() => (todayKey ? selectNewProducts(data.products, settings, todayKey) : []), [data.products, settings, todayKey]);
  const normalizedQuery = searchKey(query);
  const categoryTree = useMemo(() => catalogCategoryTree(data.categories, data.subcategories), [data.categories, data.subcategories]);
  const linkedRoots = useMemo(() => linkedRootsByShipping(categoryTree, newProducts), [categoryTree, newProducts]);
  const allChips = useMemo(() => buildCategoryChips(data.categories, "all").concat(buildCategoryChips(data.categories, "domestic", linkedRoots.domestic), buildCategoryChips(data.categories, "overseas", linkedRoots.overseas)), [data.categories, linkedRoots]);
  const allChipIds = useMemo(() => new Map(allChips.map((chip) => [chip.key, chip.ids] as const)), [allChips]);
  // 단가표와 같게: 건강식품·브랜드별·해외직구를 고르면 월별 제철상품 칸을 숨기고 고른 달로 거르지 않음(2026-11-30)
  const hideSeason = hidesSeasonSection({ categoryName: categoryId === "all" ? null : allChips.find((chip) => chip.key === categoryId)?.name ?? categoryNameById.get(categoryId) ?? null, shippingType, categories: data.categories });
  const monthFilter = hideSeason ? "all" : saleMonth;
  const searched = useMemo(() => newProducts.filter((product) => (
    (shippingType === "all" || product.shippingType === shippingType)
    && (categoryId === "all" || productInCategory(categoryTree, product, allChipIds.get(categoryId) ?? [categoryId]))
    // 월별 제철상품: 단가표와 같은 기준(제철 카테고리이면서 상시 판매이거나 고른 달이 판매기간 안)
    && (monthFilter === "all" || (
      seasonApplies(product, categoryNameById.get(product.categoryId ?? ""))
      && (product.isAlwaysOnSale || isMonthInSeason(monthFilter, product.saleStartMonth, product.saleEndMonth))
    ))
    && (!normalizedQuery || [product.name, product.productCode, product.origin, categoryNameById.get(product.categoryId ?? "")].some((value) => searchKey(value).includes(normalizedQuery)))
  )), [allChipIds, categoryId, categoryNameById, categoryTree, newProducts, normalizedQuery, monthFilter, shippingType]);
  const dayCounts = useMemo(() => {
    const counts = new Map<string, number>();
    searched.forEach((product) => {
      const key = createdDayKey(product.createdAt);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return counts;
  }, [searched]);
  const selectedDay = pickedDay === "all" || dayKeys.includes(pickedDay) ? pickedDay : todayKey || "all";
  const latestDayWithProducts = dayKeys.find((day) => (dayCounts.get(day) ?? 0) > 0);
  const visibleProducts = useMemo(() => (selectedDay === "all" ? searched : searched.filter((product) => createdDayKey(product.createdAt) === selectedDay)), [searched, selectedDay]);
  // 신규상품이 있는 카테고리만 버튼으로 보여 줍니다(개수 포함).
  const categoryChips = useMemo(() => {
    // 상품마다 한 번(여러 카테고리에 든 상품도 그 카테고리 버튼마다 한 번씩 셈)
    const shown = newProducts.filter((product) => shippingType === "all" || product.shippingType === shippingType);
    return buildCategoryChips(data.categories, shippingType, shippingType === "all" ? undefined : linkedRoots[shippingType])
      .map((chip) => ({ ...chip, count: shown.reduce((total, product) => total + (productInCategory(categoryTree, product, chip.ids) ? 1 : 0), 0) }))
      .filter((chip) => chip.count > 0);
  }, [categoryTree, data.categories, linkedRoots, newProducts, shippingType]);
  const categorySummary = useMemo(() => {
    const counts = new Map<string, number>();
    visibleProducts.forEach((product) => {
      const name = categoryNameById.get(product.categoryId ?? "") ?? ETC_CATEGORY_NAME;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    return [...counts.entries()].sort((first, second) => second[1] - first[1]).slice(0, 6);
  }, [categoryNameById, visibleProducts]);
  // 옵션 묶음으로 묶은 신규상품은 카드 하나로(옵션은 묶음 전체) 보여 주고, 쪽 나누기도 카드 기준입니다.
  const newProductCards = useMemo(() => buildCatalogCards(visibleProducts, data.products, data.groups), [data.groups, data.products, visibleProducts]);
  const totalPages = Math.max(1, Math.ceil(newProductCards.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedCards = useMemo(() => newProductCards.slice((currentPage - 1) * pageSize, currentPage * pageSize), [currentPage, newProductCards, pageSize]);
  useEffect(() => { setPage(1); }, [categoryId, normalizedQuery, pageSize, saleMonth, selectedDay, shippingType]);
  const currentMonth = today ? seoulMonth(today) : 0;
  const selectedLabel = selectedDay === "all" ? `최근 ${settings.days}일` : selectedDay === todayKey ? "오늘" : shortDayLabel(selectedDay);
  const changePage = (next: number) => {
    setPage(next);
    window.requestAnimationFrame(() => document.querySelector("#new-product-table")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  return (
    <PageFrame>
      <main className="content-page new-products-page">
        <div className="content-hero notice-hero">
          <div><span className="section-kicker">NEW ARRIVALS</span><h1>신규상품</h1><p>최근 {settings.days}일 동안 두고푸드에 새로 등록된 상품만 모았습니다. 등록일별로 확인하고 바로 판매를 준비해 보세요.</p></div>
          {today && (
            <div className="notice-hero-actions">
              <div className="today-date-badge" aria-live="polite"><CalendarRange size={16} /><span>오늘</span><strong>{seoulFullDate(today)}</strong></div>
              <small>최근 {settings.days}일 신규상품 {newProducts.length.toLocaleString("ko-KR")}개</small>
            </div>
          )}
        </div>
        <section className="catalog-panel" id="new-product-table">
          <div className="section-heading table-heading">
            <div><span className="section-kicker">NEW PRODUCTS</span><h2>날짜별 신규상품</h2><p>단가표와 같은 카드로 보여 줍니다. 상품을 누르면 옵션별 공급가와 가격 흐름을 볼 수 있습니다.</p></div>
            <div className="catalog-table-tools">
              <span className="result-count">{selectedLabel} {visibleProducts.length.toLocaleString("ko-KR")}개</span>
              <PageSizeInput value={pageSize} onChange={setPageSize} label="페이지당 상품 수" suffix="개" max={200} presets={[8, 12, 20, 40, 80]} storageKey="public-new-products" className="page-size-control" />
            </div>
          </div>
          {dayKeys.length > 0 && (
            <div className="price-day-tabs new-product-day-tabs" role="tablist" aria-label="신규상품 등록일">
              {dayKeys.map((day, index) => (
                <button key={day} type="button" role="tab" aria-selected={selectedDay === day} className={`${selectedDay === day ? "active" : ""} ${index === 0 ? "is-today" : ""}`.trim()} onClick={() => setPickedDay(day)}>
                  <span>{relativeDayName(index)}</span><strong>{shortDayLabel(day)}</strong><small>{(dayCounts.get(day) ?? 0).toLocaleString("ko-KR")}개</small>
                </button>
              ))}
              <button type="button" role="tab" aria-selected={selectedDay === "all"} className={selectedDay === "all" ? "active" : ""} onClick={() => setPickedDay("all")}>
                <span>전체</span><strong>최근 {settings.days}일</strong><small>{searched.length.toLocaleString("ko-KR")}개</small>
              </button>
            </div>
          )}
          {dayKeys.length > 0 && (
            <p className="price-day-summary">
              <b>{selectedLabel}</b> 신규상품 {visibleProducts.length.toLocaleString("ko-KR")}개{categorySummary.length > 0 && <> · {categorySummary.map(([name, count]) => `${name} ${count}`).join(" · ")}</>}
            </p>
          )}
          <div className="filter-toolbar">
            <div className="search-field"><Search size={17} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="상품명·상품코드·원산지 검색" aria-label="신규상품 검색" />{query && <button type="button" className="search-clear" onClick={() => setQuery("")} aria-label="검색어 지우기"><X size={15} /></button>}</div>
            <div className="segmented-control" aria-label="배송 유형">
              {(["all", "domestic", "overseas"] as const).map((value) => (
                <button key={value} className={shippingType === value ? "active" : ""} onClick={() => { setShippingType(value); setCategoryId("all"); }}>
                  {value === "all" ? "전체" : value === "domestic" ? "국내배송" : "해외배송"}
                </button>
              ))}
            </div>
          </div>
          {categoryChips.length > 0 && (
            <div className="category-chips">
              <button className={categoryId === "all" ? "active" : ""} onClick={() => setCategoryId("all")}>전체 카테고리</button>
              {categoryChips.map((chip) => <button key={chip.key} className={categoryId === chip.key ? "active" : ""} onClick={() => setCategoryId(chip.key)}>{chip.name} <small>{chip.count}</small></button>)}
            </div>
          )}
          {!hideSeason && <SeasonMonthFilter products={newProducts} categories={data.categories} saleMonth={saleMonth} onSaleMonth={setSaleMonth} currentMonth={currentMonth} query={query} onQuery={setQuery} />}
          <OrderLegend />
          <div className="catalog-table-wrap">
            <CatalogProductGrid
              cards={pagedCards}
              categories={data.categories}
              policyById={policyById}
              currentMonth={currentMonth}
              onShipping={setShippingInfo}
              renderBadge={(product) => {
                const day = createdDayKey(product.createdAt);
                const index = dayKeys.indexOf(day);
                return <span className="new-product-badge"><Sparkles size={12} aria-hidden="true" /> NEW · {day ? shortDayLabel(day) : ""} 등록{index >= 0 && index <= 1 ? ` (${relativeDayName(index)})` : ""}</span>;
              }}
            />
            {loading ? <div className="catalog-loading-state"><div className="spinner" /><strong>신규상품을 불러오고 있습니다.</strong><span>잠시만 기다려 주세요.</span></div>
              : visibleProducts.length === 0 && (
                <div className="empty-state"><PackageSearch size={30} /><strong>{normalizedQuery ? `“${query.trim()}” 신규상품이 없습니다.` : `${selectedLabel} 등록된 신규상품이 없습니다.`}</strong><span>다른 날짜 탭이나 카테고리를 눌러 확인해 주세요.</span>{!normalizedQuery && selectedDay !== "all" && latestDayWithProducts && latestDayWithProducts !== selectedDay && <button type="button" className="new-product-jump" onClick={() => setPickedDay(latestDayWithProducts)}>가장 최근 신규상품 보기 · {shortDayLabel(latestDayWithProducts)} {(dayCounts.get(latestDayWithProducts) ?? 0).toLocaleString("ko-KR")}개</button>}</div>
              )}
          </div>
          <PageNumbers page={currentPage} totalPages={totalPages} onChange={changePage} label="신규상품 페이지" />
        </section>
      </main>
      {shippingInfo && <ShippingInfoModal product={shippingInfo.product} policy={shippingInfo.policy} onClose={() => setShippingInfo(null)} />}
    </PageFrame>
  );
}

export function SourcingPage() {
  const [settings, setSettings] = useState<CatalogData["settings"]>(fallbackData.settings);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    void loadGuideSettings().then((next) => next && setSettings(next));
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    try {
      const response = await apiFetch("/catalog/sourcing", {
        method: "POST",
        auth: false,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(form.entries()))
      });
      if (!response.ok) throw new Error("요청을 저장하지 못했습니다.");
      setSubmitted(true);
      toast.success("소싱 요청이 접수되었습니다.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "소싱 요청에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageFrame>
      <main className="content-page sourcing-page">
        <div className="content-hero"><span className="section-kicker">PRODUCT REQUEST</span><h1>소싱해주세요!</h1><p>{settings.sourcing_intro || fallbackData.settings.sourcing_intro}</p></div>
        {submitted ? (
          <section className="submitted-card"><div><Send size={28} /></div><h2>요청이 접수되었습니다.</h2><p>마스터 관리자가 확인 후 입력하신 연락처로 안내드립니다.</p><Link to="/">상품 목록으로 돌아가기</Link></section>
        ) : (
          <form className="sourcing-form" onSubmit={submit}>
            <SourcingSteps />
            <SourcingFormFields />
            <div className="sourcing-submit-bar">
              <button type="submit" disabled={submitting}>{submitting ? "접수 중…" : "소싱 요청 보내기"} <Send size={16} /></button>
            </div>
          </form>
        )}
      </main>
    </PageFrame>
  );
}
