// 공급사 센터(/supplier, 2026-11-20 관리자 요청).
// - 마스터 관리자가 만들어 준 공급사 아이디·비밀번호로 로그인합니다(회원가입 없음).
// - 화면 틀은 마스터 관리자와 같은 모양(왼쪽 메뉴 · 위 제목 줄 · 카드)입니다.
// - 메뉴: 대시보드 · 내 상품 · 변경 요청 내역 · 판매 현황(2026-12-08, 보기만 — 내 상품 주문 상태·판매 흐름) · 판매·정산 · 내 정보, 왼쪽 위 "상품 등록 요청".
// - 위 줄 오른쪽: "공급사 안내"(두고푸드 공급사 설명서 PDF, supplier-guide.tsx) · 공급사 이름.
// - 사업자등록번호 · 정산 계좌가 없으면 들어오자마자 닫을 수 없는 입력 팝업(supplier-payout.tsx, 2026-11-27), 내 정보에서 수정.
// - 2026-12-17 입점 정보(supplier-onboarding.tsx): 사업자등록증·통장 사본 사진 + 대표자·업태·종목·주소·고객센터·휴대폰·세금계산서 이메일·홈페이지까지
//   한 창에서. 입점 축하 메일로 아이디를 만든 공급사는 다 낼 때까지 닫을 수 없고, 예전부터 쓰던 공급사는 '나중에 할게요'(하루 뒤 다시).
//   다 내면(또는 이미 다 있으면) 튜토리얼(supplier-tour.tsx)이 한 번 뜨고, 대시보드 '꼭 알아 두세요'에서 즐겨찾기·다시 보기.
// - 2026-12-29 공급 계약서(supplier-contract-sign.tsx): 서버 /me의 contract.mustSign이면 입점 정보 다음에 닫을 수 없는 계약서 서명 창
//   (마우스·손가락 서명 또는 이름 입력 + 동의 문구 직접 입력). 서명해야 튜토리얼·팝업이 이어짐. 계약서 글이 무거워 창을 열 때만 불러옴.
// - 2026-12-29 가입 링크(/supplier/join)로 정보·서류를 이미 낸 공급사의 첫 로그인: ① 입점 정보 확인(칸이 채워진 창 · 닫을 수 없음)
//   → ② 계약서 서명(= 최종 입점) → 튜토리얼이 꼭 열림(처음 서명한 바로 그때는 예전에 둘러봤어도 다시).
// - 2026-12-29 튜토리얼 다시 쓰기: 메뉴마다 설명 + 정산 받는 방법(이 공급사의 계약 조건) · 모든 메뉴 화면 오른쪽 아래 '튜토리얼 다시 보기'
//   (TutorialReplayButton — 입점 정보·계약서·튜토리얼·상품 등록 요청 창이 떠 있는 동안은 숨김).
// - 왼쪽 아래 "공급사 사용방법"·"공개 단가표 보기"로 공개 화면에 가면 그 화면 맨 위에 "공급사 화면으로 돌아가기"가 생깁니다(supplier-return.tsx).
// 공급사에게 보이는 화면이라 주문 프로그램 이름(도매몰 시스템)은 쓰지 않습니다.
import { type FormEvent, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  BookOpen,
  Boxes,
  CircleAlert,
  ClipboardList,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PackagePlus,
  ShieldAlert,
  Truck,
  Wallet,
  X
} from "lucide-react";
import { toast } from "sonner";
import { RequireAuth } from "@/components/auth/route-guards";
import { checkSupplierAccess, rememberLoginTab, signOutEverywhere } from "@/lib/center-login";
import { CenterLoginPage } from "../login/CenterLoginPage";
import { SitePopupHost } from "@/components/site-popup/SitePopupHost";
import {
  cycleHintOf,
  SUPPLIER_CYCLE_LABELS,
  SUPPLIER_PASSWORD_MIN,
  SUPPLIER_PASSWORD_RECOMMENDED,
  SUPPLIER_RETURN_POLICY,
  SUPPLIER_SETTLEMENT_TYPE_LABELS,
  settlementPlanText
} from "@repo/shared/supplier-portal";
import { shortDateTime, supplierGet, supplierPost, type SupplierPayout, type SupplierProfile, type SupplierRequestItem } from "./supplier-api";
import { SupplierGuideButton } from "./supplier-guide";
import { AppInstallCard, AppInstallChip } from "@/components/app-install/AppInstall";
import { AppTabBar, TopbarHomeLogo, type AppTab } from "@/components/navigation/AppTabBar";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Icon2D, Icon3D, MenuIcon3D } from "@/components/icon3d/Icon3D";
import { SUPPLIER_ROLE_ICON, SUPPLIER_SECTION_ICONS, type SectionIcon } from "@/lib/section-icons";
import "@/components/navigation/topbar-tools.css";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import { rememberSupplierReturn } from "./supplier-return";
import { CreateRequestModal, SupplierProducts } from "./SupplierProducts";
import { SupplierRequests } from "./SupplierRequests";
import { SupplierSales } from "./SupplierSales";
import { SupplierSalesStatus } from "./SupplierSalesStatus";
import { SupplierHome, settlementOf } from "./supplier-dashboard";
import { SupplierPayoutCard, SupplierPayoutGate } from "./supplier-payout";
import { ONBOARDING_CONFIRM_STEP, SupplierOnboardingCard, SupplierOnboardingGate, onboardingSnoozed } from "./supplier-onboarding";
import { ContractLoadingDialog, SupplierContractCard } from "./supplier-contract-card";
import { SupplierStartCard, SupplierTour, TutorialReplayButton, tourDoneHere } from "./supplier-tour";
import { onboardingNeedsConfirm, type SupplierOnboardingView } from "@repo/shared/supplier-onboarding";
import type { SupplyContractView } from "@repo/shared/supply-contract";
import "./supplier-center.css";

// 공급 계약서 서명 창(2026-12-29) — 서명할 공급사에게만 필요해 그때 불러옴(계약서 글이 큼)
const SupplyContractGate = lazy(() => import("./supplier-contract-sign").then((module) => ({ default: module.SupplyContractGate })));

export const SUPPLIER_SECTIONS = ["home", "products", "requests", "salesStatus", "sales", "account"] as const;
export type SupplierSection = (typeof SUPPLIER_SECTIONS)[number];

// 메뉴 그림은 3D(2026-12-03 관리자 요청 "마스터·공급사 화면을 같은 디자인으로", lib/section-icons.ts — 페이지 제목 받침과 같은 그림)
const SUPPLIER_ICONS: Record<SupplierSection, SectionIcon> = SUPPLIER_SECTION_ICONS;
const supplierNav: Array<{ section: SupplierSection; label: string }> = [
  { section: "home", label: "대시보드" },
  { section: "products", label: "내 상품" },
  { section: "requests", label: "변경 요청 내역" },
  { section: "salesStatus", label: "판매 현황" },
  { section: "sales", label: "판매·정산" },
  { section: "account", label: "내 정보" }
];

function DoogoLogo() {
  const logo = useBrandLogoSrc();
  return <img data-image-slot="brand.doogo-food.logo-color" className="doogo-logo" src={logo} alt="두고푸드" width="156" height="52" />;
}

// ── 로그인 화면(/supplier) ──────────────────────────────────────────────
// 2026-12-14부터 마스터 로그인과 한 화면(위 탭: 공급사 · 마스터 — pages/login/CenterLoginPage.tsx). /supplier로 오면 '공급사' 탭부터.
export function SupplierLoginPage() {
  return <CenterLoginPage entry="supplier" />;
}

// ── /supplier/:section ─────────────────────────────────────────────────
export function SupplierCenterRoute() {
  const { section } = useParams();
  if (!section || !(SUPPLIER_SECTIONS as readonly string[]).includes(section)) return <Navigate to="/supplier/home" replace />;
  return <RequireAuth redirectTo="/supplier"><SupplierAccessGate section={section as SupplierSection} /></RequireAuth>;
}

type GateState =
  | { status: "loading" }
  | { status: "ok"; profile: SupplierProfile }
  | { status: "guest" }
  | { status: "blocked"; message: string; admin: boolean; unavailable: boolean };

function SupplierAccessGate({ section }: { section: SupplierSection }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [state, setState] = useState<GateState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    void checkSupplierAccess().then((access) => {
      if (!active) return;
      if (access.state === "supplier") setState({ status: "ok", profile: access.profile });
      else if (access.state === "guest") setState({ status: "guest" });
      else setState({ status: "blocked", message: access.message, admin: access.state === "admin", unavailable: access.state === "unavailable" });
    });
    return () => { active = false; };
  }, []);

  if (state.status === "loading") return <div className="admin-loading"><div className="spinner" /><span>공급사 센터를 여는 중…</span></div>;
  if (state.status === "guest") return <Navigate to="/supplier" replace state={{ from: location }} />;
  if (state.status === "blocked") {
    const signOut = async () => {
      await signOutEverywhere();
      navigate("/supplier", { replace: true });
    };
    return (
      <main className="sup-blocked">
        <section className="login-card">
          <span className="login-icon"><CircleAlert size={24} /></span>
          <h2>{state.unavailable ? "곧 열려요" : "공급사 센터를 열 수 없어요"}</h2>
          <p>{state.message}</p>
          <div className="sup-blocked-actions">
            {state.admin && <Link className="primary-action" to="/admin/home">관리자 화면으로</Link>}
            <button type="button" onClick={() => void signOut()}><LogOut size={15} /> 로그아웃하고 다시 로그인</button>
            <Link to="/">공개 상품 DB</Link>
          </div>
        </section>
      </main>
    );
  }
  return (
    <SupplierShell
      section={section}
      profile={state.profile}
      onPayoutSaved={(payout) => setState((current) => current.status === "ok" ? { status: "ok", profile: withPayout(current.profile, payout) } : current)}
      onOnboardingSaved={(view) => setState((current) => current.status === "ok" ? { status: "ok", profile: withOnboarding(current.profile, view) } : current)}
      onContractSaved={(view) => setState((current) => current.status === "ok" ? { status: "ok", profile: withContract(current.profile, view) } : current)}
    />
  );
}

/** 서명한(또는 서명할 필요가 없다고 확인한) 공급 계약서 상태를 화면 정보에 반영 */
function withContract(profile: SupplierProfile, view: SupplyContractView): SupplierProfile {
  return {
    ...profile,
    contract: { ready: view.ready, status: view.status, mustSign: view.mustSign, version: view.version, signedAt: view.signature?.signedAt ?? null, requestedAt: view.requestedAt }
  };
}

/** 저장한 입점 정보를 화면 정보에 반영(사업자등록번호 · 정산 계좌 · 대표자 · 주소도 같이) */
function withOnboarding(profile: SupplierProfile, view: SupplierOnboardingView): SupplierProfile {
  const payout: SupplierPayout | undefined = profile.payout
    ? { businessNumber: view.businessNumber, bank: view.bank, missing: view.missing.filter((key): key is "businessNumber" | "bank" => key === "businessNumber" || key === "bank") }
    : undefined;
  return {
    ...profile,
    supplier: { ...profile.supplier, businessNumber: view.businessNumber, representative: view.info.representative || profile.supplier.representative, address: view.info.address || profile.supplier.address },
    ...(payout ? { payout } : {}),
    onboarding: view
  };
}

/** 저장한 사업자등록번호 · 정산 계좌를 화면 정보에 반영(공급사 정보의 사업자등록번호도 같이) */
function withPayout(profile: SupplierProfile, payout: SupplierPayout): SupplierProfile {
  return { ...profile, supplier: { ...profile.supplier, businessNumber: payout.businessNumber }, payout };
}

// ── 화면 틀(마스터 관리자와 같은 모양) ──────────────────────────────────
function SupplierShell({ section, profile, onPayoutSaved, onOnboardingSaved, onContractSaved }: {
  section: SupplierSection;
  profile: SupplierProfile;
  onPayoutSaved: (payout: SupplierPayout) => void;
  onOnboardingSaved: (view: SupplierOnboardingView) => void;
  onContractSaved: (view: SupplyContractView) => void;
}) {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const supplierId = profile.supplier.id;
  // 입점 정보 창(2026-12-17): 빠진 칸이 있으면 — 축하 메일로 만든 계정이거나 사업자등록번호·정산 계좌가 없으면 닫을 수 없음
  const onboarding = profile.onboarding ?? null;
  const payoutMissing = (profile.payout?.missing.length ?? 0) > 0;
  const onboardingMissing = (onboarding?.missing.length ?? 0) > 0;
  // 가입 링크에서 정보를 이미 낸 공급사(2026-12-29): 첫 로그인에 '입점 정보 확인' — 빠진 칸이 없어도 닫을 수 없음
  const needsConfirm = onboardingNeedsConfirm(onboarding);
  const onboardingBlocking = Boolean(onboarding && ((onboardingMissing && (onboarding.required || payoutMissing)) || needsConfirm));
  const [later, setLater] = useState(() => onboardingSnoozed(supplierId));
  const showOnboarding = Boolean(onboarding && ((onboardingMissing && (onboardingBlocking || !later)) || needsConfirm));
  const showLegacyPayout = !onboarding && payoutMissing;
  // 공급 계약서(2026-12-29): 서명해야 하면 입점 정보(·예전 필수 정보) 창 다음에 닫을 수 없는 서명 창
  const contract = profile.contract ?? null;
  const mustSign = Boolean(contract?.ready && contract.mustSign);
  const showContract = mustSign && !showOnboarding && !showLegacyPayout;
  // 이번에 처음 서명하는 창이 열렸는지 — 서명을 마치면(최종 입점) 튜토리얼을 꼭 띄움
  const firstSignShown = useRef(false);
  useEffect(() => {
    if (showContract && contract?.status === "unsigned") firstSignShown.current = true;
  }, [showContract, contract?.status]);
  // 튜토리얼: 창이 없고 아직 안 봤으면 한 번 저절로 · 처음 서명한 바로 그때는 꼭(대시보드 '꼭 알아 두세요'·화면 오른쪽 아래에서 다시 보기)
  const [tourOpen, setTourOpen] = useState(false);
  const tourStarted = useRef(false);
  useEffect(() => {
    if (tourStarted.current || !onboarding || showOnboarding || showLegacyPayout || showContract) return;
    const justSigned = firstSignShown.current && contract?.status === "signed";
    if (!justSigned && (onboarding.tourDoneAt || tourDoneHere(supplierId))) return;
    // 0.5초 안에 화면 정보가 또 바뀌면 다시 셈(열기로 정한 것은 실제로 열 때 적음)
    const timer = window.setTimeout(() => {
      tourStarted.current = true;
      setTourOpen(true);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [onboarding, showOnboarding, showLegacyPayout, showContract, supplierId, contract?.status]);
  const [createOpen, setCreateOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);

  // 통합 로그인 화면(2026-12-14)이 이 기기에서는 '공급사' 탭을 먼저 고르게(/admin으로 들어와도)
  useEffect(() => { rememberLoginTab("supplier"); }, []);

  useEffect(() => {
    if (!sidebarOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [sidebarOpen]);

  useEffect(() => {
    let active = true;
    void supplierGet<{ requests: SupplierRequestItem[] }>("/requests")
      .then((data) => { if (active) setPendingCount(data.requests.filter((request) => request.status === "pending").length); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [reloadKey]);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [section]);

  const changed = useCallback(() => setReloadKey((value) => value + 1), []);
  const openCreate = useCallback(() => {
    setSidebarOpen(false);
    setCreateOpen(true);
  }, []);

  const signOut = async () => {
    await signOutEverywhere();
    navigate("/supplier", { replace: true });
  };

  const current = supplierNav.find((item) => item.section === section);
  // 휴대폰 아래 탭(2026-12-01): 메뉴(내 정보·상품 등록 요청·사용방법·로그아웃, 맨 왼쪽 — 2026-12-03 이름 '전체' → '메뉴') · 내 상품 · 홈(가운데) · 요청 내역 · 판매·정산
  const mobileTabs: AppTab[] = [
    { key: "products", label: "내 상품", icon: Boxes, to: "/supplier/products", active: section === "products" },
    { key: "home", label: "홈", icon: LayoutDashboard, to: "/supplier/home", active: section === "home" },
    { key: "requests", label: "요청 내역", icon: ClipboardList, to: "/supplier/requests", active: section === "requests", badge: pendingCount },
    // 판매·정산은 돈 주머니 3D 그림(관리자 '판매' 탭은 오르는 그래프 — AppTabBar TAB_IMAGES · 2026-12-06 다섯 번째 요청으로 아래 탭 다시 3D)
    { key: "sales", label: "판매·정산", icon: Wallet, to: "/supplier/sales", active: section === "sales", image: "money-bag" }
  ];
  return (
    <div className="admin-shell supplier-shell">
      {/* 왼쪽 메뉴는 마스터 관리자와 같은 모양(is-master 규칙 — 흰 바탕 · 메뉴 아이콘 · 지금 메뉴 검은 알약, 2026-12-03 · 2026-12-06 다섯 번째 요청으로 메뉴 아이콘 다시 3D) */}
      <aside id="supplier-menu-sheet" className={`admin-sidebar is-master ${sidebarOpen ? "open" : ""}`} aria-label="공급사 센터 메뉴">
        <div className="admin-brand"><Link to="/supplier/home" aria-label="공급사 대시보드로 이동"><DoogoLogo /></Link><button onClick={() => setSidebarOpen(false)} aria-label="메뉴 닫기"><X size={20} /></button></div>
        <div className="admin-role"><span className="admin-role-icon is-3d tone-violet" aria-hidden="true"><MenuIcon3D name={SUPPLIER_ROLE_ICON} size={22} /></span><span><small>SUPPLIER</small><strong>{profile.supplier.name}</strong></span></div>
        <button type="button" className="admin-sidebar-primary" data-tour="create" onClick={openCreate}><PackagePlus size={16} /> 상품 등록 요청</button>
        <nav>
          {supplierNav.map((item) => {
            const badge = item.section === "requests" && pendingCount > 0 ? <span className="admin-nav-badge sup-nav-badge" aria-label={`승인 대기 ${pendingCount}건`}>{pendingCount}</span> : null;
            return <Link key={item.section} to={`/supplier/${item.section}`} data-tour={item.section} className={section === item.section ? "active" : ""} aria-current={section === item.section ? "page" : undefined} onClick={() => setSidebarOpen(false)}><span className={`admin-nav-icon is-3d tone-${SUPPLIER_ICONS[item.section].tone}`} aria-hidden="true"><MenuIcon3D name={SUPPLIER_ICONS[item.section].name} size={22} /></span><span className="admin-nav-label">{item.label}</span>{badge}</Link>;
          })}
        </nav>
        <div className="sidebar-bottom is-stacked">
          <Link to="/how-to/supplier" onClick={() => { setSidebarOpen(false); rememberSupplierReturn(`/supplier/${section}`); }}><BookOpen size={17} /> 공급사 사용방법</Link>
          <Link to="/" onClick={() => { setSidebarOpen(false); rememberSupplierReturn(`/supplier/${section}`); }}><Truck size={17} /> 공개 단가표 보기</Link>
          <button type="button" onClick={() => void signOut()}><LogOut size={17} /> 로그아웃</button>
        </div>
      </aside>
      {sidebarOpen && <button className="admin-sidebar-backdrop" type="button" onClick={() => setSidebarOpen(false)} aria-label="공급사 메뉴 닫기" />}
      <main className="admin-main">
        <header className="admin-topbar">
          <TopbarHomeLogo to="/supplier/home" label="공급사 대시보드로" onNavigate={() => setSidebarOpen(false)} />
          <button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="메뉴 열기"><Menu size={21} /></button>
          <div><strong>{current?.label}</strong><span>DOOGO FOOD 공급사 센터</span></div>
          {/* 위 줄 버튼(2026-12-03): 관리자와 같은 3D 칩 — 공급사 안내 → 공급사 이름 → 달(다크 모드) */}
          <div className="admin-topbar-tools">
            <AppInstallChip area="supplier" />
            <SupplierGuideButton />
            <Link to="/supplier/account" className="topbar-tool is-account sup-chip" title="내 정보" aria-label={`${profile.supplier.name} · 내 정보`}><Icon2D name="convenience-store" size={18} className="topbar-tool-icon" /><span className="topbar-tool-text sup-chip-name">{profile.supplier.name}</span></Link>
            <ThemeToggle look="chip" />
          </div>
        </header>
        <div className="admin-content">
          {section === "home" && <SupplierHome profile={profile} reloadKey={reloadKey} onCreate={openCreate} notice={<SupplierStartCard onReplayTour={() => setTourOpen(true)} />} />}
          {section === "products" && <SupplierProducts reloadKey={reloadKey} onCreate={openCreate} onChanged={changed} />}
          {section === "requests" && <SupplierRequests reloadKey={reloadKey} onChanged={changed} />}
          {section === "salesStatus" && <SupplierSalesStatus />}
          {section === "sales" && <SupplierSales />}
          {section === "account" && <SupplierAccount profile={profile} onPayoutSaved={onPayoutSaved} onOnboardingSaved={onOnboardingSaved} onContractSaved={onContractSaved} />}
        </div>
      </main>
      <AppTabBar
        label="공급사 센터 아래 메뉴"
        tabs={mobileTabs}
        menu={{
          label: "메뉴",
          ariaLabel: "전체 메뉴",
          icon: Menu,
          open: sidebarOpen,
          onToggle: () => setSidebarOpen((open) => !open),
          onClose: () => setSidebarOpen(false),
          current: !mobileTabs.some((tab) => tab.active),
          controls: "supplier-menu-sheet"
        }}
      />
      {/* 사업자등록번호 · 정산 계좌가 없으면(또는 사업자등록번호가 틀리면) 저장할 때까지 닫을 수 없는 팝업 */}
      {showLegacyPayout && <SupplierPayoutGate profile={profile} onSaved={onPayoutSaved} onSignOut={() => void signOut()} />}
      {/* 입점 정보 창(2026-12-17) — 저장하면 튜토리얼로 이어짐 · 가입 링크로 정보를 낸 공급사는 '입점 정보 확인'(2026-12-29) */}
      {showOnboarding && onboarding && (
        <SupplierOnboardingGate
          supplierId={supplierId}
          view={onboarding}
          blocking={onboardingBlocking}
          contractNext={mustSign}
          confirm={needsConfirm}
          onSaved={onOnboardingSaved}
          onLater={() => setLater(true)}
          onSignOut={() => void signOut()}
        />
      )}
      {/* 공급 계약서 서명 창(2026-12-29) — 입점 정보 다음 단계, 서명하면 닫히고 튜토리얼로 이어짐 */}
      {showContract && (
        <Suspense fallback={<ContractLoadingDialog />}>
          <SupplyContractGate supplierName={profile.supplier.name} initialStatus={contract?.status} infoLabel={onboarding?.prefilledAt ? ONBOARDING_CONFIRM_STEP : undefined} onDone={onContractSaved} onSignOut={() => void signOut()} />
        </Suspense>
      )}
      {tourOpen && !showOnboarding && !showContract && (
        <SupplierTour
          supplierId={supplierId}
          settlement={settlementOf(profile)}
          onClose={(completed) => {
            setTourOpen(false);
            if (onboarding && !onboarding.tourDoneAt) onOnboardingSaved({ ...onboarding, tourDoneAt: new Date().toISOString() });
            if (completed) toast.success("튜토리얼을 마쳤어요.", { description: "오른쪽 아래 '튜토리얼 다시 보기'로 언제든 다시 볼 수 있어요. 대시보드의 '즐겨찾기 추가'도 꼭 눌러 주세요!" });
          }}
        />
      )}
      {/* 화면 오른쪽 아래 '튜토리얼 다시 보기'(2026-12-29) — 입력·서명·튜토리얼·상품 등록 요청 창이 떠 있는 동안은 숨김 */}
      {!(showLegacyPayout || showOnboarding || showContract || tourOpen || createOpen) && <TutorialReplayButton onClick={() => setTourOpen(true)} />}
      {/* 팝업(2026-12-14): 관리자 > 팝업 관리에서 '공급사 센터'를 고른 게시 중인 팝업 — 위 입력 팝업·튜토리얼·상품 등록 요청 창이 열려 있는 동안은 기다림 */}
      <SitePopupHost audience="supplier" paused={showLegacyPayout || showOnboarding || showContract || tourOpen || createOpen} />
      {createOpen && (
        <CreateRequestModal
          onClose={() => setCreateOpen(false)}
          onSaved={() => {
            setCreateOpen(false);
            changed();
            if (section !== "requests") toast("요청은 '변경 요청 내역'에서 확인할 수 있어요.", { action: { label: "내역 보기", onClick: () => navigate("/supplier/requests") } });
          }}
        />
      )}
    </div>
  );
}

// ── 대시보드 ────────────────────────────────────────────────────────────
// ── 내 정보 ─────────────────────────────────────────────────────────────
function SupplierAccount({ profile, onPayoutSaved, onOnboardingSaved, onContractSaved }: { profile: SupplierProfile; onPayoutSaved: (payout: SupplierPayout) => void; onOnboardingSaved: (view: SupplierOnboardingView) => void; onContractSaved: (view: SupplyContractView) => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const { supplier, account } = profile;
  const settlement = settlementOf(profile);
  // 입점 정보 칸(2026-12-17)이 있으면 대표자·주소는 그 칸에서 보여 줘요(여기서는 담당자 연락처만)
  const infoRows: Array<[string, string | null]> = profile.onboarding ? [
    ["업체명", supplier.name],
    ["담당자 연락처", supplier.phone],
    ["담당자 이메일", supplier.email]
  ] : [
    ["업체명", supplier.name],
    ["대표자", supplier.representative],
    // 사업자등록번호는 아래 '사업자등록번호 · 정산 계좌' 칸에서 공급사가 직접 고칩니다(2026-11-27). 예전 서버면 여기 그대로.
    ...(profile.payout ? [] : [["사업자등록번호", supplier.businessNumber] as [string, string | null]]),
    ["담당자 연락처", supplier.phone],
    ["담당자 이메일", supplier.email],
    ["주소", supplier.address]
  ];

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword.length < SUPPLIER_PASSWORD_MIN) {
      toast.error(`새 비밀번호는 ${SUPPLIER_PASSWORD_MIN}자 이상 입력해 주세요.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("새 비밀번호와 확인 칸이 서로 달라요.");
      return;
    }
    setSaving(true);
    try {
      await supplierPost("/password", { currentPassword, newPassword });
      toast.success("비밀번호를 바꿨어요. 다른 기기에서는 다시 로그인해야 해요.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "비밀번호를 바꾸지 못했어요.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="admin-page-heading">
        <div><span>MY ACCOUNT</span><h1>내 정보</h1><p>사업자등록번호·정산 계좌, 공급사 정보와 정산 방식, 로그인 비밀번호를 관리합니다.</p></div>
      </div>
      <div className="sup-account-grid">
        {profile.onboarding
          ? <SupplierOnboardingCard view={profile.onboarding} onSaved={onOnboardingSaved} />
          : profile.payout && <SupplierPayoutCard profile={profile} onSaved={onPayoutSaved} />}
        {/* 공급 계약서(2026-12-29) — 서명한 계약서 보기·인쇄 · 서명 전이면 서명하기 */}
        <SupplierContractCard profile={profile} onContractSaved={onContractSaved} />
        <section className="admin-card">
          <div className="card-heading"><Icon3D name="convenience-store" tone="page" size="sm" className="card-heading-3d" /><div><h2>공급사 정보</h2><p>정보가 바뀌었으면 두고푸드 담당자에게 알려 주세요.</p></div></div>
          <dl className="sup-info-list">{infoRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "-"}</dd></div>)}</dl>
        </section>
        <section className="admin-card">
          <div className="card-heading"><Icon3D name="money-bag" tone="page" size="sm" className="card-heading-3d" /><div><h2>계정·정산</h2><p>정산 방식과 수수료는 두고푸드와 계약한 기준이에요.</p></div></div>
          <dl className="sup-info-list">
            <div><dt>아이디</dt><dd>{account.username}</dd></div>
            <div><dt>정산 방식</dt><dd>{SUPPLIER_SETTLEMENT_TYPE_LABELS[settlement.type]}</dd></div>
            <div><dt>지급 주기</dt><dd>{SUPPLIER_CYCLE_LABELS[settlement.cycle] ?? settlement.cycle} · {cycleHintOf(settlement.cycle, settlement.weekStart)}</dd></div>
            {settlement.type === "commission" && <div><dt>판매 수수료</dt><dd>{settlement.commissionRate}% · 다음 달 1~3일</dd></div>}
            <div><dt>마지막 접속</dt><dd>{shortDateTime(account.lastLoginAt)}</dd></div>
          </dl>
          <p className="sup-card-note">{settlementPlanText(settlement)}</p>
          <p className="sup-policy"><ShieldAlert size={15} aria-hidden="true" /><span>{SUPPLIER_RETURN_POLICY}</span></p>
        </section>
        <form className="admin-card sup-password-card" onSubmit={submit}>
          <div className="card-heading"><Icon3D name="key" tone="page" size="sm" className="card-heading-3d" /><div><h2>비밀번호 바꾸기</h2><p>바꾸면 이 기기를 뺀 다른 기기는 로그아웃돼요.</p></div></div>
          <div className="editor-grid sup-password-grid">
            <label className="full">지금 비밀번호<input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required /></label>
            <label>새 비밀번호<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={SUPPLIER_PASSWORD_MIN} maxLength={128} required /><small>{SUPPLIER_PASSWORD_RECOMMENDED}자 이상, 영문·숫자를 섞으면 더 안전해요.</small></label>
            <label>새 비밀번호 확인<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" maxLength={128} required /></label>
          </div>
          <div className="sup-password-actions"><button className="primary-action" type="submit" disabled={saving}><KeyRound size={16} /> {saving ? "바꾸는 중…" : "비밀번호 바꾸기"}</button></div>
        </form>
        {/* 앱으로 설치(홈 화면에 추가, 2026-11-26) — 위 줄 '앱 설치' 칩이 이 칸(#app)으로 옵니다 */}
        <AppInstallCard area="supplier" />
      </div>
    </>
  );
}
