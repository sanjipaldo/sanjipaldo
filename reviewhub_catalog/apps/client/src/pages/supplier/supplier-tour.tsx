// 공급사 센터 첫 사용 안내(2026-12-17 관리자 요청 "처음 로그인하면 메뉴마다 튜토리얼 · 언제든 북마크하라고 강력하게 · 대시보드에
// 북마크 빠르게 하는 버튼 · 상품은 두고푸드가 올리고 품절은 공급사가 표시 → 두고푸드가 품절 처리 · 소통은 카카오톡 단톡방"):
// - SupplierTour(튜토리얼): 메뉴마다 한 장씩(왼쪽 메뉴 · 휴대폰 아래 탭을 밝게 비춤). 끝내거나 건너뛰면 서버에 기록(다른 기기에서도 다시 안 뜸),
//   대시보드 '튜토리얼 다시 보기' · 화면 오른쪽 아래 '튜토리얼 다시 보기'(TutorialReplayButton)로 언제든 다시.
// - 2026-12-29 관리자 요청 "각 메뉴를 설명하는 튜토리얼 · 상품은 두고푸드 팀이 등록하고, 공급사가 새 상품을 요청하면 MD팀이 문제없으면 바로 승인해
//   두고푸드 도매몰에 올림 · 얼마 팔렸는지·잘 팔리는 상품·월 매출·정산일·이번 달 판매 · 품절 요청 → 두고푸드에 알림 → 바로 품절 처리 ·
//   계약 조건(물품 대금 + 배송비 100%는 매주 월요일, 판매 수수료 10%(배송비 제외)는 다음 달 1~3일)도 튜토리얼로 · 오른쪽 아래 '튜토리얼 다시 보기'":
//   단계 글은 supplierTourSteps(정산 방식)가 공급사마다 계약 조건(지급일·발주 기간·수수료율 — 계약서와 같은 공용 규칙 supply-contract.ts)으로 만듦.
//   공급사에게 보이는 글이라 주문 프로그램 이름(도매몰 시스템)은 쓰지 않고 '두고푸드 도매몰'이라고 씀.
// - BookmarkButton: 브라우저는 웹 화면이 즐겨찾기를 직접 넣는 것을 막아 두어서(보안), PC는 Ctrl+D(맥 ⌘+D) 안내 + 주소 복사,
//   휴대폰은 '홈 화면에 추가'(앱 설치 창이 되면 바로) 안내를 띄웁니다.
// - SupplierStartCard: 대시보드 맨 위 '꼭 알아 두세요'(카카오톡 단톡방 · 품절 요청 · 정산 계좌 · 세금계산서 이메일 · 즐겨찾기)
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  BellRing,
  Boxes,
  CircleQuestionMark,
  ClipboardList,
  Copy,
  HandCoins,
  LayoutDashboard,
  LineChart,
  MessagesSquare,
  PackagePlus,
  Sparkles,
  Star,
  UserRound,
  Wallet,
  X
} from "lucide-react";
import { toast } from "sonner";
import {
  supplyContractPayDayText,
  supplyContractPayoutSpanText,
  supplyContractRateText,
  supplyContractTermsOf
} from "@repo/shared/supply-contract";
import { promptAppInstall, useAppInstall } from "@/lib/app-install";
import { supplierPost } from "./supplier-api";
import "./supplier-tour.css";

type TourStep = { key: string; targets: string[]; title: string; body: ReactNode; icon: ReactNode; mobileHint?: string };
/** 공급사 정산 방식(서버 /me의 settlement) — 없으면 기본(판매수수료 10% · 매주 월요일) */
export type SupplierTourSettlement = { type?: unknown; commissionRate?: unknown; cycle?: unknown; weekStart?: unknown } | null | undefined;

const MOBILE_MENU_HINT = "휴대폰에서는 왼쪽 아래 ‘메뉴’ 안에 있어요.";

/** 튜토리얼 단계(2026-12-29 다시 씀) — 정산·수수료 글은 이 공급사의 계약 조건으로 */
export function supplierTourSteps(settlement?: SupplierTourSettlement): TourStep[] {
  const terms = supplyContractTermsOf(settlement ?? null);
  const commission = terms.type === "commission";
  const payDay = supplyContractPayDayText(terms.cycle, terms.weekStart);
  const span = supplyContractPayoutSpanText(terms.cycle, terms.weekStart);
  const rate = supplyContractRateText(terms.commissionRate);
  return [
    {
      key: "welcome",
      targets: [],
      icon: <Sparkles size={22} />,
      title: "두고푸드 공급사 센터에 오신 걸 환영해요",
      body: <>상품 등록 요청 · 품절 요청 · 판매 · 정산까지, 메뉴마다 무엇을 하는지 1분이면 둘러볼 수 있어요. 다시 보고 싶으면 언제든 화면 <b>오른쪽 아래 ‘튜토리얼 다시 보기’</b>를 눌러 주세요.</>
    },
    {
      key: "home",
      targets: ["home"],
      icon: <LayoutDashboard size={22} />,
      title: "대시보드",
      body: <>내 상품이 <b>얼마나 팔렸는지</b> 한눈에 봐요. 최근 7일 주문, <b>이번 달 판매 금액(월 매출)</b>, 날짜별 그래프·판매 달력, <b>잘 팔린 상품 TOP 5</b>, <b>다음 정산일과 금액</b>이 모두 여기 있어요. 로그인하면 늘 여기서 시작해요.</>
    },
    {
      key: "products",
      targets: ["products"],
      icon: <Boxes size={22} />,
      title: "내 상품",
      body: <>상품은 <b>두고푸드 MD팀이 등록</b>해요. 품절이 나면 여기서 <b>‘품절 요청’</b>을 눌러 주세요. 두고푸드에 바로 알림이 가고, 두고푸드 팀이 <b>바로 품절 처리</b>해요. 가격·정보를 바꿀 때는 ‘변경 요청’을 눌러요.</>
    },
    {
      key: "create",
      targets: ["create"],
      icon: <PackagePlus size={22} />,
      title: "신규 상품 등록 요청",
      body: <>새 상품을 팔고 싶으면 <b>‘상품 등록 요청’</b>으로 상품 정보·가격·사진을 보내 주세요. 두고푸드 MD팀이 확인하고 <b>문제가 없으면 바로 승인</b>해 <b>두고푸드 도매몰에 상품을 올려</b> 드려요.</>,
      mobileHint: MOBILE_MENU_HINT
    },
    {
      key: "requests",
      targets: ["requests"],
      icon: <ClipboardList size={22} />,
      title: "변경 요청 내역",
      body: <>보낸 품절·가격·정보 변경 요청과 신규 상품 등록 요청이 승인됐는지 확인해요. 승인 대기 중인 요청은 고치거나 취소할 수 있어요.</>
    },
    {
      key: "salesStatus",
      targets: ["salesStatus"],
      icon: <LineChart size={22} />,
      title: "판매 현황",
      body: <>내 상품 주문이 지금 어디까지 갔는지(주문접수·배송중·배송완료)와 날짜별 판매, <b>어떤 상품이 잘 팔리는지</b>(상품별 판매 순위)를 봐요.</>,
      mobileHint: MOBILE_MENU_HINT
    },
    {
      key: "sales",
      targets: ["sales"],
      icon: <Wallet size={22} />,
      title: "판매·정산",
      body: <>달마다 <b>얼마 팔았는지</b>, 날짜별 판매·반품, 상품 판매 순위와 <b>정산 금액·입금일</b>을 확인해요. 정산 대금은 <b>등록하신 통장으로</b> 보내 드려요.</>
    },
    {
      key: "money",
      targets: [],
      icon: <HandCoins size={22} />,
      title: "정산은 이렇게 받아요",
      body: commission
        ? <><b>{payDay}</b>, {span}의 <b>물품 대금 100% + 배송비 100%</b>를 보내 드려요. 대신 한 달 <b>총 매출액(배송비 제외)의 {rate}%</b>는 판매·마케팅 대행 수수료로 <b>다음 달 1~3일(매월 3일까지)</b> 두고푸드로 보내 주세요. 금액과 날짜는 대시보드 <b>‘두고푸드 계약 조건’</b>과 판매 수수료 칸에서 늘 볼 수 있어요.</>
        : <><b>{payDay}</b>, {span}의 <b>물품 대금(공급가 × 판매 수량) + 배송비</b>를 보내 드려요. 매입형(도매)이라 <b>판매 수수료는 없어요</b>. 금액과 날짜는 대시보드 <b>‘두고푸드 계약 조건’</b>에서 늘 볼 수 있어요.</>
    },
    {
      key: "account",
      targets: ["account"],
      icon: <UserRound size={22} />,
      title: "내 정보",
      body: <>사업자 정보·정산 계좌·서류·비밀번호를 바꾸고, <b>서명한 공급 계약서</b>를 다시 볼 수 있어요. 세금계산서는 <b>적어 주신 이메일로</b> 홈택스에서 받아요.</>,
      mobileHint: MOBILE_MENU_HINT
    },
    {
      key: "kakao",
      targets: [],
      icon: <MessagesSquare size={22} />,
      title: "소통은 카카오톡 단톡방에서",
      body: <><b>정산 · CS · 세금계산서 · 신규 상품</b> 등은 모두 <b>카카오톡 단톡방</b>에서 이야기해요. 단톡방 초대는 두고푸드 담당자가 보내 드려요.</>
    },
    {
      key: "bookmark",
      targets: ["bookmark"],
      icon: <Star size={22} />,
      title: "꼭 즐겨찾기 해 두세요!",
      body: <>공급사 센터를 <b>즐겨찾기</b>에 넣어 두면 언제든 바로 들어올 수 있어요. 대시보드의 <b>‘즐겨찾기 추가’</b> 버튼을 눌러 주세요. 이 안내는 화면 <b>오른쪽 아래 ‘튜토리얼 다시 보기’</b>로 언제든 다시 볼 수 있어요.</>
    }
  ];
}

/** 기본 계약 조건(판매수수료 10% · 매주 월요일)의 단계 — 테스트·미리 보기용 */
export const SUPPLIER_TOUR_STEPS: TourStep[] = supplierTourSteps();

const DONE_KEY = "doogo:supplier-tour-done";

/** 이 기기에서 둘러보기를 끝냈는지(서버 기록이 늦을 때를 대비) */
export function tourDoneHere(supplierId: string) {
  try {
    return (JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]") as string[]).includes(supplierId);
  } catch {
    return false;
  }
}

function rememberTourDone(supplierId: string) {
  try {
    const list = JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]") as string[];
    if (!list.includes(supplierId)) localStorage.setItem(DONE_KEY, JSON.stringify([...list, supplierId].slice(-20)));
  } catch {
    // 저장 막힘
  }
}

function visibleRect(element: Element) {
  const rect = element.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) return null;
  const style = window.getComputedStyle(element);
  if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return null;
  return rect;
}

/** 단계의 대상: 왼쪽 메뉴([data-tour]) → 휴대폰 아래 탭(.app-tabbar [data-tab]) 중 지금 보이는 것 */
function findTarget(targets: string[]) {
  for (const key of targets) {
    const candidates = [...document.querySelectorAll(`[data-tour="${key}"], .app-tabbar [data-tab="${key}"]`)];
    for (const element of candidates) {
      const rect = visibleRect(element);
      if (rect) return rect;
    }
  }
  return null;
}

type Box = { top: number; left: number; width: number; height: number };

export function SupplierTour({ supplierId, settlement, onClose }: { supplierId: string; settlement?: SupplierTourSettlement; onClose: (completed: boolean) => void }) {
  // 정산 방식 칸 값으로만 다시 만듦(부모가 그릴 때마다 새 객체를 줘도 단계가 바뀌지 않게)
  const type = settlement?.type;
  const commissionRate = settlement?.commissionRate;
  const cycle = settlement?.cycle;
  const weekStart = settlement?.weekStart;
  const steps = useMemo(() => supplierTourSteps({ type, commissionRate, cycle, weekStart }), [type, commissionRate, cycle, weekStart]);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = steps[Math.min(index, steps.length - 1)];
  const last = index >= steps.length - 1;

  const measure = useCallback(() => {
    const rect = findTarget(step.targets);
    setBox(rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null);
  }, [step]);

  useLayoutEffect(() => { measure(); }, [measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [measure]);

  const finish = useCallback((completed: boolean) => {
    rememberTourDone(supplierId);
    void supplierPost("/onboarding/tour", {}).catch(() => undefined);
    onClose(completed);
  }, [onClose, supplierId]);

  const stepCount = steps.length;
  useEffect(() => { cardRef.current?.querySelector<HTMLButtonElement>(".stour-next")?.focus({ preventScroll: true }); }, [index]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(false);
      else if (event.key === "ArrowRight") setIndex((value) => Math.min(stepCount - 1, value + 1));
      else if (event.key === "ArrowLeft") setIndex((value) => Math.max(0, value - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finish, stepCount]);

  // 카드 자리: 대상이 왼쪽 메뉴면 그 오른쪽, 아래 탭이면 그 위, 대상이 없으면 가운데
  const placement = useMemo(() => {
    if (!box) return { mode: "center" as const, style: {} };
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const cardW = Math.min(360, viewportW - 32);
    if (box.left + box.width + 16 + cardW <= viewportW && viewportW > 720) {
      const top = Math.min(Math.max(16, box.top + box.height / 2 - 120), viewportH - 300);
      return { mode: "side" as const, style: { top, left: box.left + box.width + 16, width: cardW } };
    }
    if (box.top > viewportH / 2) {
      return { mode: "above" as const, style: { bottom: viewportH - box.top + 14, left: 16, right: 16 } };
    }
    return { mode: "below" as const, style: { top: box.top + box.height + 14, left: 16, right: 16 } };
  }, [box]);

  const pad = 6;
  return (
    <div className={`stour is-${placement.mode}`} role="dialog" aria-modal="true" aria-labelledby="stour-title" aria-describedby="stour-body">
      {box
        ? <div className="stour-spot" aria-hidden="true" style={{ top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 }} />
        : <div className="stour-dim" aria-hidden="true" />}
      <div ref={cardRef} className="stour-card" style={placement.style}>
        <div className="stour-head">
          <span className="stour-icon" aria-hidden="true">{step.icon}</span>
          <span className="stour-count">{index + 1} / {steps.length}</span>
          <button type="button" className="stour-close" onClick={() => finish(false)} aria-label="튜토리얼 닫기"><X size={18} /></button>
        </div>
        <h2 id="stour-title">{step.title}</h2>
        <p id="stour-body">{step.body}</p>
        {!box && step.mobileHint && <p className="stour-hint">{step.mobileHint}</p>}
        <div className="stour-dots" aria-hidden="true">{steps.map((item, dot) => <i key={item.key} className={dot === index ? "is-on" : dot < index ? "is-done" : ""} />)}</div>
        <div className="stour-actions">
          {index === 0 ? <button type="button" className="stour-skip" onClick={() => finish(false)}>건너뛰기</button> : <button type="button" className="stour-prev" onClick={() => setIndex((value) => value - 1)}>이전</button>}
          <button type="button" className="stour-next" onClick={() => (last ? finish(true) : setIndex((value) => value + 1))}>{last ? "시작하기" : index === 0 ? "둘러보기" : "다음"}</button>
        </div>
      </div>
    </div>
  );
}

/** 화면 오른쪽 아래 '튜토리얼 다시 보기'(2026-12-29) — 공급사 센터 모든 메뉴, 다른 창이 떠 있지 않을 때만(SupplierCenter가 정함) */
export function TutorialReplayButton({ onClick }: { onClick: () => void }) {
  // 떠 있는 동안 오른쪽 아래 알림(sonner)이 이 버튼 위로 올라가게 <html>에 표시(supplier-tour.css)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("has-tour-fab");
    return () => root.classList.remove("has-tour-fab");
  }, []);
  return (
    <button type="button" className="stour-fab" onClick={onClick}>
      <CircleQuestionMark size={18} aria-hidden="true" />
      <span>튜토리얼 다시 보기</span>
    </button>
  );
}

// ── 즐겨찾기 ────────────────────────────────────────────────────────
const BOOKMARK_KEY = "doogo:supplier-bookmarked";

export function bookmarkedHere() {
  try {
    return localStorage.getItem(BOOKMARK_KEY) === "1";
  } catch {
    return false;
  }
}

function isMac() {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

export function BookmarkButton({ compact = false, onDone }: { compact?: boolean; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const install = useAppInstall("supplier");
  const mobile = install.platform.mobile;
  const loginUrl = typeof window === "undefined" ? "https://doogofood.site/supplier" : `${window.location.origin}/supplier`;
  const close = (marked: boolean) => {
    setOpen(false);
    if (marked) {
      try { localStorage.setItem(BOOKMARK_KEY, "1"); } catch { /* 저장 막힘 */ }
      toast.success("좋아요! 이제 즐겨찾기에서 바로 들어올 수 있어요.");
      onDone?.();
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(loginUrl);
      toast.success("주소를 복사했어요.");
    } catch {
      window.prompt("아래 주소를 길게 눌러 복사해 주세요.", loginUrl);
    }
  };
  const installNow = async () => {
    const result = await promptAppInstall("supplier");
    if (result === "accepted") close(true);
    else if (result === "unavailable") toast("브라우저 메뉴에서 ‘홈 화면에 추가’를 눌러 주세요.");
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button type="button" className={`stour-bookmark${compact ? " is-compact" : ""}`} data-tour="bookmark" onClick={() => setOpen(true)}>
        <Star size={16} aria-hidden="true" /> 즐겨찾기 추가
      </button>
      {open && (
        <div className="stour-bm-overlay" role="presentation" onMouseDown={() => setOpen(false)}>
          <section className="stour-bm" role="dialog" aria-modal="true" aria-labelledby="stour-bm-title" onMouseDown={(event) => event.stopPropagation()}>
            <button type="button" className="stour-close" onClick={() => setOpen(false)} aria-label="닫기"><X size={18} /></button>
            <span className="stour-icon" aria-hidden="true"><Star size={22} /></span>
            <h2 id="stour-bm-title">공급사 센터 즐겨찾기 추가</h2>
            {mobile ? (
              <>
                <p>휴대폰은 <b>홈 화면에 추가</b>하면 앱처럼 바로 열려요.</p>
                {install.canPrompt
                  ? <button type="button" className="stour-next" onClick={() => void installNow()}>홈 화면에 추가하기</button>
                  : <ol className="stour-bm-steps">
                    <li>{install.platform.os === "ios" ? "아래 공유 버튼(네모에 화살표)을 눌러요" : "브라우저 메뉴(⋮ 또는 ≡)를 눌러요"}</li>
                    <li><b>홈 화면에 추가</b>(또는 ‘현재 페이지 추가 → 홈 화면’)를 눌러요</li>
                    <li>홈 화면의 두고푸드 아이콘으로 들어와요</li>
                  </ol>}
                <Link className="stour-bm-more" to="/supplier/account#app" onClick={() => setOpen(false)}>기기별 자세한 방법 보기</Link>
              </>
            ) : (
              <>
                <p>키보드에서 아래 두 키를 함께 누르면 <b>즐겨찾기에 바로 추가</b>돼요.</p>
                <div className="stour-keys" aria-label={isMac() ? "Command 키와 D 키" : "Ctrl 키와 D 키"}><kbd>{isMac() ? "⌘ Command" : "Ctrl"}</kbd><span>+</span><kbd>D</kbd></div>
                <p className="stour-bm-tip">즐겨찾기 막대가 안 보이면 <kbd>{isMac() ? "⌘" : "Ctrl"}</kbd> + <kbd>Shift</kbd> + <kbd>B</kbd>를 눌러 켜 주세요. 웹 화면이 즐겨찾기를 대신 넣는 것은 브라우저가 막아 두어서 이렇게 안내해 드려요.</p>
              </>
            )}
            <div className="stour-bm-url"><span>{loginUrl.replace(/^https?:\/\//, "")}</span><button type="button" onClick={() => void copy()}><Copy size={14} aria-hidden="true" /> 주소 복사</button></div>
            <div className="stour-actions">
              <button type="button" className="stour-prev" onClick={() => setOpen(false)}>나중에</button>
              <button type="button" className="stour-next" onClick={() => close(true)}>추가했어요</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

/** 대시보드 맨 위 '꼭 알아 두세요' */
export function SupplierStartCard({ onReplayTour }: { onReplayTour: () => void }) {
  const [marked, setMarked] = useState(bookmarkedHere);
  return (
    <section className="admin-card stour-start" aria-labelledby="stour-start-title">
      <div className="stour-start-head">
        <span className="stour-icon" aria-hidden="true"><BellRing size={20} /></span>
        <div>
          <h2 id="stour-start-title">꼭 알아 두세요</h2>
          <p>두고푸드 공급사 센터는 이렇게 써요. 언제든 <b>즐겨찾기</b>로 바로 들어와 확인해 주세요.</p>
        </div>
        <div className="stour-start-actions">
          {!marked ? <BookmarkButton onDone={() => setMarked(true)} /> : <span className="stour-marked"><Star size={14} aria-hidden="true" /> 즐겨찾기 했어요</span>}
          <button type="button" className="stour-replay" onClick={onReplayTour}><Sparkles size={15} aria-hidden="true" /> 튜토리얼 다시 보기</button>
        </div>
      </div>
      <ul className="stour-start-list">
        <li className="is-kakao"><MessagesSquare size={18} aria-hidden="true" /><span><b>소통은 카카오톡 단톡방에서</b> 정산 · CS · 세금계산서 · 신규 상품 등은 모두 카카오톡 단톡방에서 이야기해요.</span></li>
        <li><Boxes size={18} aria-hidden="true" /><span><b>상품은 두고푸드가 올려요</b> 품절이 나면 <Link to="/supplier/products">내 상품</Link>에서 ‘품절 요청’ → 두고푸드가 확인하고 바로 품절 처리해요.</span></li>
        <li><Wallet size={18} aria-hidden="true" /><span><b>정산 · 세금계산서</b> 정산 대금은 등록한 통장으로, 세금계산서는 적어 주신 이메일로 받아요(<Link to="/supplier/account">내 정보</Link>에서 확인).</span></li>
      </ul>
    </section>
  );
}
