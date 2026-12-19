// 위탁셀러 카카오 1초 회원가입·로그인 화면(2026-12-19).
// - SellerHeaderChip: 공개 화면 위 줄 '로그인'(카카오) · 가입 마무리 · 내 정보(닉네임)
// - SellerAuthHost: 공개 화면 틀(PageFrame)에 한 번 — 로그인 창 · 가입 마무리(동의) 창 · 내 정보 창 · 카카오에서 돌아온 결과 알림
// - PriceLockedBlock: 가격 잠금일 때 가격 자리에 '로그인하고 가격 보기'
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BookOpen, ChevronDown, FileText, Handshake, LineChart, Lock, LogOut, Megaphone, MessageCircle, ShieldCheck, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import {
  SELLER_ACCOUNT_EVENT,
  SELLER_LOGIN_EVENT,
  openSellerAccount,
  openSellerLogin,
  partnerReturnPath,
  reloadForSellerChange,
  sellerLogout,
  sellerStatusNow,
  sellerWithdraw,
  startKakaoLogin,
  submitSellerConsent,
  takeSellerLoginResult,
  takeSellerNote,
  updateSellerMarketing,
  useSellerStatus,
  type SellerLoginReason
} from "@/lib/seller-session";
import type { SellerStatusView } from "@repo/shared/keyword-analysis";
import { SELLER_TERMS } from "./seller-terms";
import "./seller-auth.css";

export function KakaoSymbol({ size = 18 }: { size?: number }) {
  return (
    <svg className="kakao-symbol" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 3.2C6.6 3.2 2.3 6.6 2.3 10.8c0 2.7 1.8 5.1 4.5 6.4l-.9 3.4c-.1.3.3.6.6.4l4-2.6c.5.1 1 .1 1.5.1 5.4 0 9.7-3.4 9.7-7.7S17.4 3.2 12 3.2z" fill="currentColor" />
    </svg>
  );
}

function SellerSheet({ titleId, onClose, className, children }: { titleId: string; onClose: () => void; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const dialogs = Array.from(document.querySelectorAll('[aria-modal="true"]'));
      if (dialogs[dialogs.length - 1] === ref.current) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return createPortal(
    <div className="seller-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} className={`seller-sheet${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <button type="button" className="seller-sheet-close" onClick={onClose} aria-label="닫기"><X size={18} aria-hidden="true" /></button>
        {children}
      </div>
    </div>,
    document.body
  );
}

const REASON_TEXT: Record<SellerLoginReason, string> = {
  price: "공급가는 로그인한 셀러에게만 보여 드려요.",
  keyword: "키워드 분석은 로그인한 셀러만 쓸 수 있어요.",
  encyclopedia: "백과사전은 카카오 회원만 볼 수 있어요.",
  partner: "입점 신청은 카카오 회원가입 뒤에 할 수 있어요. 가입을 마치면 신청서가 바로 열려요.",
  menu: "가입하면 이런 걸 바로 쓸 수 있어요."
};

type Benefit = { key: string; icon: ReactNode; tone: string; title: string; text: string };

// 셀러(위탁 판매)용 혜택 — 공급가 · 키워드 분석 · 백과사전 · 소식(선택)
const SELLER_BENEFITS: Benefit[] = [
  { key: "price", icon: <Wallet size={18} aria-hidden="true" />, tone: "is-price", title: "공급가 확인", text: "일반공급가·수강생 단가·최근 7일 가격 흐름" },
  { key: "keyword", icon: <LineChart size={18} aria-hidden="true" />, tone: "is-keyword", title: "키워드 분석", text: "네이버 검색량·잘 팔리는 달·경쟁강도·성별·연령" },
  { key: "encyclopedia", icon: <BookOpen size={18} aria-hidden="true" />, tone: "is-book", title: "농축수산·건강식품 백과사전", text: "제철 달력·산지·보관법·고민별 원료와 판매 문구" },
  { key: "news", icon: <Megaphone size={18} aria-hidden="true" />, tone: "is-news", title: "신상품·특가 소식", text: "원하면 카카오톡으로 먼저 받아요(선택)" }
];

// 입점 신청(공급사)용 — 가입 → 신청서 → 제안서 → 상담
const PARTNER_BENEFITS: Benefit[] = [
  { key: "apply", icon: <Handshake size={18} aria-hidden="true" />, tone: "is-price", title: "입점 신청서 바로 열기", text: "가입을 마치면 이 화면에서 신청서가 바로 열려요" },
  { key: "proposal", icon: <FileText size={18} aria-hidden="true" />, tone: "is-keyword", title: "입점 제안서(PDF)", text: "주문 처리·정산 방법을 정리한 제안서를 이메일로 받아요" },
  { key: "talk", icon: <MessageCircle size={18} aria-hidden="true" />, tone: "is-news", title: "담당 MD 상담", text: "검토 뒤 카카오톡·전화로 연락드려요" }
];

// 로그인 창을 연 까닭의 혜택을 맨 위에(백과사전에서 열면 백과사전 줄부터)
function benefitsFor(reason: SellerLoginReason): Benefit[] {
  if (reason === "partner") return PARTNER_BENEFITS;
  const first = SELLER_BENEFITS.find((item) => item.key === reason);
  return first ? [first, ...SELLER_BENEFITS.filter((item) => item !== first)] : SELLER_BENEFITS;
}

function SellerLoginSheet({ reason, status, onClose }: { reason: SellerLoginReason; status: SellerStatusView | null; onClose: () => void }) {
  const titleId = useId();
  const ready = Boolean(status?.kakaoReady);
  const [going, setGoing] = useState(false);
  return (
    <SellerSheet titleId={titleId} onClose={onClose} className={`seller-login-sheet is-${reason}`}>
      <span className="seller-sheet-eyebrow">{reason === "partner" ? "두고푸드 입점 신청" : "두고푸드 셀러 회원"}</span>
      <h2 id={titleId}>카카오로 1초 만에 가입하고<br />바로 시작하세요</h2>
      <p className="seller-sheet-lead">{REASON_TEXT[reason]}</p>
      <ul className="seller-benefits">
        {benefitsFor(reason).map((item) => (
          <li key={item.key}><span className={`seller-benefit-icon ${item.tone}`}>{item.icon}</span><span><b>{item.title}</b><small>{item.text}</small></span></li>
        ))}
      </ul>
      <button
        type="button"
        className="kakao-login-button"
        disabled={!ready || going}
        onClick={() => {
          setGoing(true);
          // 입점 신청에서 열었으면 돌아왔을 때 신청서가 바로 열리게(?open=partner)
          startKakaoLogin(reason === "partner" ? partnerReturnPath() : undefined);
        }}
      >
        <KakaoSymbol size={20} />
        <span>{!ready ? "카카오 로그인 준비 중이에요" : going ? "카카오로 이동하는 중…" : "카카오로 1초 회원가입·로그인"}</span>
      </button>
      <p className="seller-sheet-note">
        {ready ? "처음이면 가입, 이미 가입했으면 바로 로그인돼요. 따로 아이디·비밀번호를 만들지 않아요." : "곧 열려요. 급하면 두고푸드 카카오톡 채널로 문의해 주세요."}
      </p>
    </SellerSheet>
  );
}

function SellerConsentSheet({ status, onClose }: { status: SellerStatusView; onClose: () => void }) {
  const titleId = useId();
  const [checked, setChecked] = useState<Record<string, boolean>>({ terms: false, privacy: false, marketing: false });
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const allChecked = SELLER_TERMS.every((term) => checked[term.key]);
  const requiredOk = SELLER_TERMS.filter((term) => term.required).every((term) => checked[term.key]);
  const name = status.member?.nickname || "셀러";
  const save = async () => {
    setSaving(true);
    try {
      await submitSellerConsent(Boolean(checked.marketing));
      reloadForSellerChange("consented");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "가입을 마치지 못했어요. 다시 눌러 주세요.");
      setSaving(false);
    }
  };
  return (
    <SellerSheet titleId={titleId} onClose={onClose} className="seller-consent-sheet">
      <span className="seller-sheet-eyebrow">거의 다 됐어요</span>
      <h2 id={titleId}>가입을 마무리해 주세요</h2>
      <p className="seller-sheet-lead"><b>{name}</b>님, 아래 동의만 하면 끝나요.</p>
      <label className="seller-consent-all">
        <input type="checkbox" checked={allChecked} onChange={(event) => setChecked(Object.fromEntries(SELLER_TERMS.map((term) => [term.key, event.target.checked])))} />
        <span>모두 동의합니다 <small>(선택 항목 포함)</small></span>
      </label>
      <ul className="seller-consent-list">
        {SELLER_TERMS.map((term) => (
          <li key={term.key} className={open === term.key ? "is-open" : ""}>
            <div className="seller-consent-row">
              <label>
                <input type="checkbox" checked={Boolean(checked[term.key])} onChange={(event) => setChecked((current) => ({ ...current, [term.key]: event.target.checked }))} />
                <span><em className={term.required ? "is-required" : "is-optional"}>{term.required ? "[필수]" : "[선택]"}</em> {term.title}<small>{term.summary}</small></span>
              </label>
              <button type="button" className="seller-consent-more" aria-expanded={open === term.key} onClick={() => setOpen(open === term.key ? null : term.key)}>
                보기 <ChevronDown size={14} aria-hidden="true" />
              </button>
            </div>
            {open === term.key && <ul className="seller-consent-detail">{term.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
          </li>
        ))}
      </ul>
      <button type="button" className="seller-primary-button" disabled={!requiredOk || saving} onClick={() => void save()}>
        {saving ? "마무리하는 중…" : requiredOk ? "동의하고 시작하기" : "[필수] 두 가지에 동의해 주세요"}
      </button>
      <button type="button" className="seller-text-button" onClick={onClose}>나중에 할게요</button>
    </SellerSheet>
  );
}

function SellerAccountSheet({ status, onClose }: { status: SellerStatusView; onClose: () => void }) {
  const titleId = useId();
  const member = status.member!;
  const [busy, setBusy] = useState<null | "marketing" | "logout" | "withdraw">(null);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const run = async (kind: "marketing" | "logout" | "withdraw", task: () => Promise<void>) => {
    setBusy(kind);
    try {
      await task();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "잠시 뒤 다시 시도해 주세요.");
    } finally {
      setBusy(null);
    }
  };
  const joined = member.createdAt ? new Date(member.createdAt).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" }) : "";
  return (
    <SellerSheet titleId={titleId} onClose={onClose} className="seller-account-sheet">
      <div className="seller-account-head">
        <SellerAvatar status={status} size={52} />
        <div>
          <h2 id={titleId}>{member.nickname || "셀러 회원"}</h2>
          <p>{member.email || "카카오 계정으로 로그인"}{joined && <small> · {joined} 가입</small>}</p>
        </div>
      </div>
      <div className="seller-account-row">
        <span><b>신상품·특가 소식 받기</b><small>카카오톡·문자·이메일 · 언제든 끌 수 있어요</small></span>
        <button
          type="button"
          role="switch"
          aria-checked={member.marketingAgreed}
          className={`seller-switch${member.marketingAgreed ? " is-on" : ""}`}
          disabled={busy !== null}
          onClick={() => void run("marketing", async () => {
            await updateSellerMarketing(!member.marketingAgreed);
            toast.success(member.marketingAgreed ? "소식 받기를 껐어요." : "소식 받기를 켰어요.");
          })}
        >
          <span aria-hidden="true" />
        </button>
      </div>
      {status.channelUrl && member.channelRelation !== "ADDED" && (
        <a className="seller-channel-link" href={status.channelUrl} target="_blank" rel="noopener noreferrer"><span className="kakao-badge"><KakaoSymbol size={16} /></span> 두고푸드 카카오톡 채널 친구 추가</a>
      )}
      <button type="button" className="seller-outline-button" disabled={busy !== null} onClick={() => void run("logout", async () => {
        await sellerLogout();
        reloadForSellerChange("logout");
      })}>
        <LogOut size={16} aria-hidden="true" /> {busy === "logout" ? "로그아웃하는 중…" : "로그아웃"}
      </button>
      {!confirmWithdraw ? (
        <button type="button" className="seller-text-button is-danger" onClick={() => setConfirmWithdraw(true)}>회원 탈퇴</button>
      ) : (
        <div className="seller-withdraw-confirm" role="alert">
          <p>정말 탈퇴할까요? 가입 정보(닉네임·이메일·전화번호 등)가 바로 지워지고 되돌릴 수 없어요.</p>
          <div>
            <button type="button" className="seller-text-button" onClick={() => setConfirmWithdraw(false)}>그만두기</button>
            <button type="button" className="seller-danger-button" disabled={busy !== null} onClick={() => void run("withdraw", async () => {
              await sellerWithdraw();
              reloadForSellerChange("withdrawn");
            })}>{busy === "withdraw" ? "탈퇴하는 중…" : "탈퇴하기"}</button>
          </div>
        </div>
      )}
    </SellerSheet>
  );
}

function SellerAvatar({ status, size = 28 }: { status: SellerStatusView; size?: number }) {
  const [broken, setBroken] = useState(false);
  const image = status.member?.profileImage;
  const initial = (status.member?.nickname || "셀").slice(0, 1);
  return image && !broken
    ? <img className="seller-avatar" src={image} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span className="seller-avatar is-initial" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-hidden="true">{initial}</span>;
}

// 위 줄 칩(2026-12-19 네 번째 요청 "로그인하는 게 없더라 — 카카오 로그인만"): 로그인 전이면 늘 노란 '로그인'(카카오 키가 아직 없으면
// 눌렀을 때 '준비 중' 안내) · 가입 마무리 · 내 정보. 관리자·공급사 계정은 그대로 둡니다(가격·메뉴를 다 봄).
// 상태를 받기 전에는 같은 크기의 빈칸(위 줄이 흔들리지 않게), 받지 못했으면 로그인 칩.
export function SellerHeaderChip() {
  const { status, failed } = useSellerStatus();
  if (!status && !failed) return <span className="seller-chip is-login is-placeholder" aria-hidden="true"><KakaoSymbol size={16} /> <span>로그인</span></span>;
  if (status?.staff) return null;
  if (status?.member && !status.member.consented) {
    return <button type="button" className="seller-chip is-pending" onClick={() => openSellerLogin("menu")} aria-label="가입 마무리" title="카카오 회원가입 마무리"><ShieldCheck size={15} aria-hidden="true" /> <span className="seller-chip-text">가입 마무리</span></button>;
  }
  if (status?.member) {
    return (
      <button type="button" className="seller-chip is-member" onClick={openSellerAccount} aria-label={`${status.member.nickname || "셀러 회원"} 내 정보`} title={`${status.member.nickname || "셀러 회원"} 내 정보`}>
        <SellerAvatar status={status} size={24} />
        <span className="seller-chip-name">{status.member.nickname || "내 정보"}</span>
        <span className="seller-chip-short" aria-hidden="true">내 정보</span>
      </button>
    );
  }
  return <button type="button" className="seller-chip is-login" onClick={() => openSellerLogin("menu")} aria-label="카카오로 로그인" title="카카오로 1초 회원가입·로그인"><KakaoSymbol size={16} /> <span>로그인</span></button>;
}

// 휴대폰 더보기 칸 맨 위 회원 칸: 로그인 전 = 카카오 1초 가입·로그인 · 가입 마무리 전 = 가입 마무리 · 회원 = 얼굴·닉네임·내 정보
export function SellerMenuCard({ onPick }: { onPick: () => void }) {
  const { status, failed } = useSellerStatus();
  if (status?.staff || (!status && !failed)) return null;
  const pick = (open: () => void) => () => {
    onPick();
    open();
  };
  if (status?.member?.consented) {
    return (
      <div className="seller-menu-card is-member">
        <SellerAvatar status={status} size={40} />
        <span className="seller-menu-text">
          <b>{status.member.nickname || "셀러 회원"}님</b>
          <small>두고푸드 셀러 회원 · 공급가·키워드 분석·백과사전을 모두 볼 수 있어요</small>
        </span>
        <button type="button" className="seller-menu-button is-outline" onClick={pick(openSellerAccount)}>내 정보</button>
      </div>
    );
  }
  if (status?.member) {
    return (
      <div className="seller-menu-card is-pending">
        <span className="seller-menu-icon" aria-hidden="true"><ShieldCheck size={20} /></span>
        <span className="seller-menu-text">
          <b>가입 마무리가 남았어요</b>
          <small>동의 한 번이면 공급가·키워드 분석·백과사전이 열려요</small>
        </span>
        <button type="button" className="seller-menu-button is-pending" onClick={pick(() => openSellerLogin("menu"))}>가입 마무리</button>
      </div>
    );
  }
  return (
    <div className="seller-menu-card is-guest">
      <span className="seller-menu-text">
        <b>카카오로 1초 가입·로그인</b>
        <small>공급가 · 키워드 분석 · 백과사전은 카카오 회원이면 바로 볼 수 있어요</small>
      </span>
      <button type="button" className="seller-menu-button is-kakao" onClick={pick(() => openSellerLogin("menu"))}>
        <KakaoSymbol size={18} /> 카카오로 시작하기
      </button>
    </div>
  );
}

const RESULT_TOASTS: Record<string, { kind: "success" | "info" | "error"; text: string }> = {
  ok: { kind: "success", text: "로그인했어요. 공급가·키워드 분석·백과사전을 모두 볼 수 있어요." },
  cancel: { kind: "info", text: "카카오 로그인을 그만뒀어요." },
  blocked: { kind: "error", text: "이용이 막힌 계정이에요. 두고푸드에 문의해 주세요." },
  expired: { kind: "error", text: "로그인 시간이 지났어요. 한 번 더 눌러 주세요." },
  error: { kind: "error", text: "카카오 로그인을 마치지 못했어요. 잠시 뒤 다시 시도해 주세요." },
  unready: { kind: "info", text: "카카오 로그인 준비 중이에요. 조금만 기다려 주세요." },
  consented: { kind: "success", text: "가입을 마쳤어요! 이제 공급가·키워드 분석·백과사전을 볼 수 있어요." },
  logout: { kind: "info", text: "로그아웃했어요." },
  withdrawn: { kind: "info", text: "탈퇴했어요. 그동안 고마웠어요." }
};

function showResultToast(key: string) {
  const item = RESULT_TOASTS[key];
  if (!item) return;
  if (item.kind === "success") toast.success(item.text);
  else if (item.kind === "error") toast.error(item.text);
  else toast(item.text);
}

export function SellerAuthHost() {
  const { status } = useSellerStatus();
  const [login, setLogin] = useState<SellerLoginReason | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const welcome = useRef(false);

  useEffect(() => {
    const onLogin = (event: Event) => {
      const reason = ((event as CustomEvent<SellerLoginReason>).detail ?? "menu") as SellerLoginReason;
      // 화면을 다시 그리기 전에도 맞게(입점 신청이 상태를 새로 받은 바로 뒤에 부를 때) 가게의 지금 값을 읽습니다.
      const current = sellerStatusNow();
      if (current?.member && !current.member.consented) setConsentOpen(true);
      else if (current?.member) setAccountOpen(true);
      else setLogin(reason);
    };
    const onAccount = () => setAccountOpen(true);
    window.addEventListener(SELLER_LOGIN_EVENT, onLogin);
    window.addEventListener(SELLER_ACCOUNT_EVENT, onAccount);
    const result = takeSellerLoginResult();
    if (result === "welcome") welcome.current = true;
    else if (result) showResultToast(result);
    const note = takeSellerNote();
    if (note) showResultToast(note);
    return () => {
      window.removeEventListener(SELLER_LOGIN_EVENT, onLogin);
      window.removeEventListener(SELLER_ACCOUNT_EVENT, onAccount);
    };
  }, []);

  // 카카오에서 처음 가입하고 돌아오면 가입 마무리 창을 바로 엽니다.
  useEffect(() => {
    if (!welcome.current || !status) return;
    welcome.current = false;
    if (status.member && !status.member.consented) setConsentOpen(true);
    else if (status.member) showResultToast("ok");
  }, [status]);

  return (
    <>
      {login && <SellerLoginSheet reason={login} status={status} onClose={() => setLogin(null)} />}
      {consentOpen && status?.member && <SellerConsentSheet status={status} onClose={() => setConsentOpen(false)} />}
      {accountOpen && status?.member?.consented && <SellerAccountSheet status={status} onClose={() => setAccountOpen(false)} />}
    </>
  );
}

// 가격 잠금일 때 가격 자리에 넣는 칸(상품 카드 · 옵션 팝업 · 가격변동)
export function PriceLockedBlock({ variant = "card", label }: { variant?: "card" | "panel" | "inline"; label?: string }) {
  const { status } = useSellerStatus();
  const pending = Boolean(status?.member && !status.member.consented);
  return (
    <div className={`price-locked is-${variant}`}>
      <span className="price-locked-icon" aria-hidden="true"><Lock size={variant === "inline" ? 13 : 15} /></span>
      <span className="price-locked-text">
        <b>{label ?? (pending ? "가입 마무리 후 가격이 보여요" : "공급가는 로그인 후 보여요")}</b>
        {variant !== "inline" && <small>카카오로 1초 회원가입하면 바로 보여요</small>}
      </span>
      <button type="button" className="price-locked-button" onClick={() => openSellerLogin("price")}>
        <KakaoSymbol size={14} /> {pending ? "가입 마무리" : "가격 보기"}
      </button>
    </div>
  );
}
