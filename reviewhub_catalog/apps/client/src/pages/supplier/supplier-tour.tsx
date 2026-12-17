// 공급사 센터 첫 사용 안내(2026-12-17 관리자 요청 "처음 로그인하면 메뉴마다 튜토리얼 · 언제든 북마크하라고 강력하게 · 대시보드에
// 북마크 빠르게 하는 버튼 · 상품은 두고푸드가 올리고 품절은 공급사가 표시 → 두고푸드가 품절 처리 · 소통은 카카오톡 단톡방"):
// - SupplierTour: 메뉴마다 한 장씩(왼쪽 메뉴 · 휴대폰 아래 탭을 밝게 비춤). 끝내거나 건너뛰면 서버에 기록(다른 기기에서도 다시 안 뜸),
//   대시보드 '사용법 다시 보기'로 언제든 다시.
// - BookmarkButton: 브라우저는 웹 화면이 즐겨찾기를 직접 넣는 것을 막아 두어서(보안), PC는 Ctrl+D(맥 ⌘+D) 안내 + 주소 복사,
//   휴대폰은 '홈 화면에 추가'(앱 설치 창이 되면 바로) 안내를 띄웁니다.
// - SupplierStartCard: 대시보드 맨 위 '꼭 알아 두세요'(카카오톡 단톡방 · 품절 요청 · 정산 계좌 · 세금계산서 이메일 · 즐겨찾기)
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, Boxes, ClipboardList, Copy, LayoutDashboard, LineChart, MessagesSquare, PackagePlus, Sparkles, Star, UserRound, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { promptAppInstall, useAppInstall } from "@/lib/app-install";
import { supplierPost } from "./supplier-api";
import "./supplier-tour.css";

type TourStep = { key: string; targets: string[]; title: string; body: ReactNode; icon: ReactNode; mobileHint?: string };

export const SUPPLIER_TOUR_STEPS: TourStep[] = [
  {
    key: "welcome",
    targets: [],
    icon: <Sparkles size={22} />,
    title: "두고푸드 공급사 센터에 오신 걸 환영해요",
    body: <>메뉴마다 무엇을 하는지 1분이면 둘러볼 수 있어요. 처음 한 번만 봐 주세요.</>
  },
  {
    key: "home",
    targets: ["home"],
    icon: <LayoutDashboard size={22} />,
    title: "대시보드",
    body: <>최근 7일 주문 현황, 이번 정산 금액과 지급일, 잘 팔린 상품을 한눈에 봐요. 로그인하면 늘 여기서 시작해요.</>
  },
  {
    key: "products",
    targets: ["products"],
    icon: <Boxes size={22} />,
    title: "내 상품",
    body: <>상품은 <b>두고푸드가 먼저 올려요.</b> 품절이 나면 여기서 <b>‘품절 요청’</b>을 눌러 주세요. 두고푸드가 확인하고 <b>바로 품절 처리</b>해요. 가격·정보를 바꿀 때는 ‘변경 요청’을 눌러요.</>
  },
  {
    key: "requests",
    targets: ["requests"],
    icon: <ClipboardList size={22} />,
    title: "변경 요청 내역",
    body: <>보낸 품절·가격·정보 변경 요청이 승인됐는지 확인해요. 승인 대기 중인 요청은 고치거나 취소할 수 있어요.</>
  },
  {
    key: "salesStatus",
    targets: ["salesStatus"],
    icon: <LineChart size={22} />,
    title: "판매 현황",
    body: <>내 상품 주문이 지금 어디까지 갔는지(주문접수·배송중·배송완료)와 판매 흐름을 봐요.</>,
    mobileHint: "휴대폰에서는 왼쪽 아래 ‘메뉴’ 안에 있어요."
  },
  {
    key: "sales",
    targets: ["sales"],
    icon: <Wallet size={22} />,
    title: "판매·정산",
    body: <>날짜별 판매·반품과 정산 금액·지급일을 확인해요. 정산 대금은 <b>등록하신 통장으로</b> 보내 드려요.</>
  },
  {
    key: "account",
    targets: ["account"],
    icon: <UserRound size={22} />,
    title: "내 정보",
    body: <>사업자 정보·정산 계좌·서류·비밀번호를 바꿔요. 세금계산서는 <b>적어 주신 이메일로</b> 홈택스에서 받아요.</>,
    mobileHint: "휴대폰에서는 왼쪽 아래 ‘메뉴’ 안에 있어요."
  },
  {
    key: "create",
    targets: ["create"],
    icon: <PackagePlus size={22} />,
    title: "상품 등록 요청",
    body: <>새 상품을 올리고 싶으면 여기서 요청해 주세요. 두고푸드가 확인하고 등록해요.</>,
    mobileHint: "휴대폰에서는 왼쪽 아래 ‘메뉴’ 안에 있어요."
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
    body: <>공급사 센터를 <b>즐겨찾기</b>에 넣어 두면 언제든 바로 들어올 수 있어요. 대시보드의 <b>‘즐겨찾기 추가’</b> 버튼을 눌러 주세요.</>
  }
];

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

export function SupplierTour({ supplierId, onClose }: { supplierId: string; onClose: (completed: boolean) => void }) {
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = SUPPLIER_TOUR_STEPS[index];
  const last = index === SUPPLIER_TOUR_STEPS.length - 1;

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

  useEffect(() => { cardRef.current?.querySelector<HTMLButtonElement>(".stour-next")?.focus({ preventScroll: true }); }, [index]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(false);
      else if (event.key === "ArrowRight") setIndex((value) => Math.min(SUPPLIER_TOUR_STEPS.length - 1, value + 1));
      else if (event.key === "ArrowLeft") setIndex((value) => Math.max(0, value - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finish]);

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
          <span className="stour-count">{index + 1} / {SUPPLIER_TOUR_STEPS.length}</span>
          <button type="button" className="stour-close" onClick={() => finish(false)} aria-label="사용법 둘러보기 닫기"><X size={18} /></button>
        </div>
        <h2 id="stour-title">{step.title}</h2>
        <p id="stour-body">{step.body}</p>
        {!box && step.mobileHint && <p className="stour-hint">{step.mobileHint}</p>}
        <div className="stour-dots" aria-hidden="true">{SUPPLIER_TOUR_STEPS.map((item, dot) => <i key={item.key} className={dot === index ? "is-on" : dot < index ? "is-done" : ""} />)}</div>
        <div className="stour-actions">
          {index === 0 ? <button type="button" className="stour-skip" onClick={() => finish(false)}>건너뛰기</button> : <button type="button" className="stour-prev" onClick={() => setIndex((value) => value - 1)}>이전</button>}
          <button type="button" className="stour-next" onClick={() => (last ? finish(true) : setIndex((value) => value + 1))}>{last ? "시작하기" : index === 0 ? "둘러보기" : "다음"}</button>
        </div>
      </div>
    </div>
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
          <button type="button" className="stour-replay" onClick={onReplayTour}><Sparkles size={15} aria-hidden="true" /> 사용법 다시 보기</button>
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
