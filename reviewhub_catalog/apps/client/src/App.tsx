import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import NotFound from "./pages/not-found/Index";
import { AdminGuard } from "./components/auth/AdminGuard";
import { AdminLoginPage, CatalogAdmin } from "./pages/admin/CatalogAdmin";
import { CenterLoginPage } from "./pages/login/CenterLoginPage";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { appAreaOf, applyAppHead, registerAppServiceWorker } from "./lib/app-install";
import { CatalogHome, GuidePage, NewProductsPage, NoticesPage, PageFrame, SoldOutIssuesPage, SourcingPage } from "./pages/catalog/PublicCatalog";
import { EncyclopediaGate } from "./pages/catalog/seller-lock";

const queryClient = new QueryClient();

// 백과사전은 품목 데이터가 커서 들어갈 때 따로 불러옵니다.
const EncyclopediaHomePage = lazy(() => import("./pages/catalog/Encyclopedia").then((module) => ({ default: module.EncyclopediaHomePage })));
const EncyclopediaCalendarPage = lazy(() => import("./pages/catalog/Encyclopedia").then((module) => ({ default: module.EncyclopediaCalendarPage })));
const EncyclopediaFavoritesPage = lazy(() => import("./pages/catalog/Encyclopedia").then((module) => ({ default: module.EncyclopediaFavoritesPage })));
const EncyclopediaDetailPage = lazy(() => import("./pages/catalog/Encyclopedia").then((module) => ({ default: module.EncyclopediaDetailPage })));
const EncyclopediaFinderPage = lazy(() => import("./pages/catalog/EncyclopediaFinder").then((module) => ({ default: module.EncyclopediaFinderPage })));
const HealthHomePage = lazy(() => import("./pages/catalog/HealthEncyclopedia").then((module) => ({ default: module.HealthHomePage })));
const HealthConcernPage = lazy(() => import("./pages/catalog/HealthEncyclopedia").then((module) => ({ default: module.HealthConcernPage })));
const HealthIngredientsPage = lazy(() => import("./pages/catalog/HealthEncyclopedia").then((module) => ({ default: module.HealthIngredientsPage })));
const HealthIngredientPage = lazy(() => import("./pages/catalog/HealthEncyclopedia").then((module) => ({ default: module.HealthIngredientPage })));
const HealthGuidePage = lazy(() => import("./pages/catalog/HealthEncyclopedia").then((module) => ({ default: module.HealthGuidePage })));
const MarginCalculatorPage = lazy(() => import("./pages/catalog/MarginCalculator").then((module) => ({ default: module.MarginCalculatorPage })));
const KeywordAnalysisPage = lazy(() => import("./pages/catalog/KeywordAnalysis").then((module) => ({ default: module.KeywordAnalysisPage })));
// 주간 추천 상품(2026-12-25, 판매 도구 ▾ 맨 위 · 단톡방 카톡 링크 · 월요일 시작 회차 — 2026-12-30부터 일주일, 그 전 2주)
const MonthlyPicksPage = lazy(() => import("./pages/catalog/MonthlyPicks").then((module) => ({ default: module.MonthlyPicksPage })));
// 사용방법(공급사·셀러 안내 + 데모 화면, 약 330KB)은 들어갈 때 따로 불러옵니다 — 관리자·공개 단가표 첫 화면이 읽을 앱 파일을 줄이려고(2026-12-06 관리자 속도 개선).
const SupplierGuidePage = lazy(() => import("./pages/catalog/UsageGuide").then((module) => ({ default: module.SupplierGuidePage })));
const SellerGuidePage = lazy(() => import("./pages/catalog/UsageGuide").then((module) => ({ default: module.SellerGuidePage })));
const GuideDemoRender = lazy(() => import("./pages/catalog/GuideDemo").then((module) => ({ default: module.GuideDemoRender })));
// 공급사 센터(/supplier/:section)는 공급사만 쓰므로 들어갈 때 따로 불러옵니다. 로그인 화면(/supplier)은 2026-12-14부터 마스터와 같은
// 통합 로그인(pages/login/CenterLoginPage.tsx — 위 탭: 공급사 · 마스터)이라 공급사 센터 파일을 받지 않고 바로 그립니다.
const SupplierCenterRoute = lazy(() => import("./pages/supplier/SupplierCenter").then((module) => ({ default: module.SupplierCenterRoute })));
// 입점 축하 메일의 아이디·비밀번호 만들기(2026-12-17, 로그인 없이 — 공급사 센터 코드와 따로 받음)
const SupplierJoinPage = lazy(() => import("./pages/supplier/SupplierJoinPage").then((module) => ({ default: module.SupplierJoinPage })));
// 셀러 회원 새 비밀번호 정하기(2026-12-24, 비밀번호 재설정 메일의 링크 — 로그인 없이, 공개 화면 틀 없이 한 장)
const SellerPasswordResetPage = lazy(() => import("./pages/catalog/SellerPasswordResetPage").then((module) => ({ default: module.SellerPasswordResetPage })));

function LazyPage({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<PageFrame><main className="content-page"><div className="catalog-loading-state"><div className="spinner" /><strong>화면을 여는 중입니다.</strong></div></main></PageFrame>}>
      {children}
    </Suspense>
  );
}

// 백과사전(2026-12-19 네 번째 요청): 회원만(2026-12-20부터 아이디·비밀번호 간편 회원가입) — 로그인 전이면 백과사전 파일을 받지 않고 잠금 화면(seller-lock.tsx)
function EncyclopediaPage({ children }: { children: ReactNode }) {
  return <LazyPage><EncyclopediaGate>{children}</EncyclopediaGate></LazyPage>;
}

function LazySupplierPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="admin-loading"><div className="spinner" /><span>공급사 센터를 여는 중…</span></div>}>{children}</Suspense>;
}

// 관리자·공급사 센터 화면이면 앱(홈 화면에 추가)용 manifest와 서비스 워커, 공개 화면이면 예전 manifest(lib/app-install.ts)
function AppHeadSync() {
  const { pathname } = useLocation();
  useEffect(() => {
    const area = appAreaOf(pathname);
    applyAppHead(area);
    if (area) registerAppServiceWorker(area);
  }, [pathname]);
  return null;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Sonner />
      <BrowserRouter>
        <AppHeadSync />
        <Routes>
          <Route path="/" element={<CatalogHome />} />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/new-products" element={<NewProductsPage />} />
          <Route path="/notices" element={<NoticesPage />} />
          <Route path="/sold-out" element={<SoldOutIssuesPage />} />
          <Route path="/encyclopedia" element={<EncyclopediaPage><EncyclopediaHomePage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/calendar" element={<EncyclopediaPage><EncyclopediaCalendarPage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/finder" element={<EncyclopediaPage><EncyclopediaFinderPage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/favorites" element={<EncyclopediaPage><EncyclopediaFavoritesPage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/health" element={<EncyclopediaPage><HealthHomePage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/health/ingredients" element={<EncyclopediaPage><HealthIngredientsPage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/health/guide" element={<EncyclopediaPage><HealthGuidePage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/health/concern/:id" element={<EncyclopediaPage><HealthConcernPage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/health/ingredient/:id" element={<EncyclopediaPage><HealthIngredientPage /></EncyclopediaPage>} />
          <Route path="/encyclopedia/:id" element={<EncyclopediaPage><EncyclopediaDetailPage /></EncyclopediaPage>} />
          <Route path="/how-to" element={<Navigate to="/how-to/supplier" replace />} />
          <Route path="/how-to/supplier" element={<LazyPage><SupplierGuidePage /></LazyPage>} />
          <Route path="/how-to/seller" element={<LazyPage><SellerGuidePage /></LazyPage>} />
          <Route path="/sourcing" element={<SourcingPage />} />
          <Route path="/margin" element={<LazyPage><MarginCalculatorPage /></LazyPage>} />
          <Route path="/keyword" element={<LazyPage><KeywordAnalysisPage /></LazyPage>} />
          <Route path="/pick" element={<LazyPage><MonthlyPicksPage /></LazyPage>} />
          <Route path="/account/reset" element={<Suspense fallback={<div className="admin-loading"><div className="spinner" /><span>화면을 여는 중…</span></div>}><SellerPasswordResetPage /></Suspense>} />
          <Route path="/auth" element={<AdminLoginPage />} />
          <Route path="/admin" element={<AdminLoginPage />} />
          <Route path="/admin/home" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="home" /></AdminGuard>} />
          <Route path="/admin/products" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="products" /></AdminGuard>} />
          <Route path="/admin/bundles" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="bundles" /></AdminGuard>} />
          <Route path="/admin/newProducts" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="newProducts" /></AdminGuard>} />
          <Route path="/admin/sort" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="sort" /></AdminGuard>} />
          {/* 2026-11-22 메뉴 정리: 예전 발주오라 전송 현황·통계 주소는 새 화면으로 보냅니다 */}
          <Route path="/admin/changes" element={<Navigate to="/admin/sync" replace />} />
          <Route path="/admin/transmissions" element={<Navigate to="/admin/sync" replace />} />
          <Route path="/admin/categories" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="categories" /></AdminGuard>} />
          <Route path="/admin/shippingPolicies" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="shippingPolicies" /></AdminGuard>} />
          <Route path="/admin/suppliers" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="suppliers" /></AdminGuard>} />
          <Route path="/admin/supplierRequests" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="supplierRequests" /></AdminGuard>} />
          <Route path="/admin/deletedSuppliers" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="deletedSuppliers" /></AdminGuard>} />
          <Route path="/admin/sales" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="sales" /></AdminGuard>} />
          <Route path="/admin/salesAnalysis" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="salesAnalysis" /></AdminGuard>} />
          <Route path="/admin/buyers" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="buyers" /></AdminGuard>} />
          <Route path="/admin/taxInvoices" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="taxInvoices" /></AdminGuard>} />
          <Route path="/admin/purchaseReconcile" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="purchaseReconcile" /></AdminGuard>} />
          <Route path="/admin/bankAccount" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="bankAccount" /></AdminGuard>} />
          <Route path="/admin/refunds" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="refunds" /></AdminGuard>} />
          <Route path="/admin/members" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="members" /></AdminGuard>} />
          <Route path="/admin/settlements" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="settlements" /></AdminGuard>} />
          <Route path="/admin/settlementMails" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="settlementMails" /></AdminGuard>} />
          <Route path="/admin/admins" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="admins" /></AdminGuard>} />
          <Route path="/admin/notices" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="notices" /></AdminGuard>} />
          <Route path="/admin/popups" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="popups" /></AdminGuard>} />
          <Route path="/admin/picks" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="picks" /></AdminGuard>} />
          <Route path="/admin/kakaoNotices" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="kakaoNotices" /></AdminGuard>} />
          <Route path="/admin/usageGuide" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="usageGuide" /></AdminGuard>} />
          <Route path="/admin/encyclopedia" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="encyclopedia" /></AdminGuard>} />
          <Route path="/admin/history" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="history" /></AdminGuard>} />
          <Route path="/admin/sourcing" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="sourcing" /></AdminGuard>} />
          <Route path="/admin/sync" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="sync" /></AdminGuard>} />
          <Route path="/admin/backup" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="backup" /></AdminGuard>} />
          {/* 마이페이지 · 설정(2026-11-26): 앱으로 설치(홈 화면에 추가) */}
          <Route path="/admin/settings" element={<AdminGuard redirectTo="/admin"><CatalogAdmin section="settings" /></AdminGuard>} />
          <Route path="/supplier" element={<CenterLoginPage entry="supplier" />} />
          <Route path="/supplier/join" element={<LazySupplierPage><SupplierJoinPage /></LazySupplierPage>} />
          <Route path="/supplier/:section" element={<LazySupplierPage><SupplierCenterRoute /></LazySupplierPage>} />
          {/* 개발 서버 전용: 사용법 안내 영상을 mp4로 뽑을 때 쓰는 화면(scripts/render-guide-videos.mjs) */}
          {import.meta.env.DEV && <Route path="/dev/guide-demo/:id" element={<LazyPage><GuideDemoRender /></LazyPage>} />}
          {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
