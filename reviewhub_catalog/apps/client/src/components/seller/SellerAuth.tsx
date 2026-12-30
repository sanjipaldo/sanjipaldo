// 위탁셀러 로그인·회원가입 화면(2026-12-19 카카오 1초 회원가입 → 2026-12-20 관리자 요청 "카카오 대신 일반 회원가입 — 아이디·비밀번호 /
// 이메일 / 성함 / 핸드폰 번호만" → 같은 날 두 번째 요청 "탭 말고 로그인이 바로 보이고, 회원가입은 밑의 '회원가입하기' 버튼으로,
// 그 위에 카카오 1초 회원가입(보내 준 KeepGrow 레이아웃) — 일단은 카카오만"):
// 로그인 창 = 로고 · 로그인 · 노란 '카카오 1초 로그인 / 회원가입'(서버에 카카오 키가 없으면 누를 때 '준비 중 · 일반 회원가입으로' 팝업) · 가입 혜택 배너 ·
// 또는 · 기존 회원이신가요?(아이디·비밀번호 로그인) · '회원가입하기' → 회원가입 화면(뒤로 · 카카오로 1초 회원가입 · 아이디 가입 칸 · 동의).
// 2026-12-24 관리자 요청 "비밀번호 초기화 하는것도 있어야 할 것 같고": 로그인 칸 아래 '아이디·비밀번호 찾기' → 찾기 화면(가입한 이메일 → 맞는 회원이
// 있으면 아이디와 재설정 링크를 메일로, 답은 늘 같음). 링크를 연 화면은 pages/catalog/SellerPasswordResetPage.tsx(/account/reset).
// 같은 날 두 번째 요청 "초기화하면 임시 비밀번호로 들어온 위탁셀러에게 비밀번호를 바꾸라는 팝업 → 셀러가 최종 변경": 관리자가 비밀번호를 초기화해
// 임시 비밀번호로 로그인하면 닫을 수 없는 '새 비밀번호를 정해 주세요' 창(SellerTempPasswordGate)이 다른 창보다 먼저 뜹니다.
// - SellerHeaderChip: 공개 화면 위 줄 '로그인' · (카카오) 가입 마무리 · 내 정보(성함)
// - SellerAuthHost: 공개 화면 틀(PageFrame)에 한 번 — 로그인·회원가입 창 · (카카오) 가입 마무리 창 · 내 정보 창 · 결과 알림
// - PriceLockedBlock: 가격 잠금일 때 가격 자리에 '로그인하고 가격 보기' · SellerJoinActions: 잠금 화면 '로그인 / 회원가입' 버튼
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  MailCheck,
  ShieldCheck,
  UserPlus,
  UserRound,
  X
} from "lucide-react";
import { toast } from "sonner";
import {
  cleanSellerEmail,
  cleanSellerUsername,
  formatPhoneTyping,
  sellerDisplayName,
  sellerEmailProblem,
  sellerPasswordProblem,
  sellerSignupProblem,
  sellerUsernameProblem,
  SELLER_RESET_LINK_MINUTES
} from "@repo/shared/seller-account";
import type { SellerStatusView } from "@repo/shared/keyword-analysis";
import {
  SELLER_ACCOUNT_EVENT,
  SELLER_LOGIN_EVENT,
  SellerAuthError,
  afterSellerAuth,
  changeSellerPassword,
  checkSellerUsername,
  openSellerAccount,
  openSellerLogin,
  partnerReturnPath,
  readSellerHint,
  reloadForSellerChange,
  rememberSellerId,
  rememberedSellerId,
  requestSellerPasswordReset,
  sellerLogin,
  sellerLoginRequestOf,
  sellerLogout,
  sellerMustChangePassword,
  sellerSignup,
  sellerStatusNow,
  sellerStatusUnknown,
  sellerWithdraw,
  startKakaoLogin,
  submitSellerConsent,
  takeSellerLoginResult,
  takeSellerNote,
  takeSellerOpenRequest,
  updateSellerMarketing,
  useSellerChip,
  useSellerStatus,
  waitForSellerStatus,
  type SellerAuthTab,
  type SellerLoginReason,
  type SellerLoginRequest
} from "@/lib/seller-session";
import { PUBLIC_TALK_URL } from "@/lib/public-menu";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import { Public3D, type Public3DName } from "@/components/public-nav/Public3D";
import { SELLER_TERMS, type SellerTermBlock } from "./seller-terms";
import "./seller-auth.css";

export function KakaoSymbol({ size = 18 }: { size?: number }) {
  return (
    <svg className="kakao-symbol" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 3.2C6.6 3.2 2.3 6.6 2.3 10.8c0 2.7 1.8 5.1 4.5 6.4l-.9 3.4c-.1.3.3.6.6.4l4-2.6c.5.1 1 .1 1.5.1 5.4 0 9.7-3.4 9.7-7.7S17.4 3.2 12 3.2z" fill="currentColor" />
    </svg>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// 닫을 수 없는 창에서 Tab이 뒤 화면으로 나가지 않게(맨 끝 ↔ 맨 앞으로 돎)
function keepFocusInside(box: HTMLElement, event: KeyboardEvent) {
  const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((item) => item.getAttribute("tabindex") !== "-1");
  if (!items.length) {
    event.preventDefault();
    box.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const inside = active instanceof Node && active !== box && box.contains(active);
  if (event.shiftKey && (!inside || active === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (!inside || active === last)) {
    event.preventDefault();
    first.focus();
  }
}

// 창 틀(PC 가운데 · 휴대폰 아래에서 올라오는 시트). locked면 닫을 수 없습니다 — 닫기 단추·Esc·바깥 누르기 없음, Tab도 창 안에서만
// (임시 비밀번호로 로그인했을 때 '새 비밀번호를 정해 주세요' 창).
function SellerSheet({ titleId, onClose, className, locked = false, children }: { titleId: string; onClose: () => void; className?: string; locked?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const lockedRef = useRef(locked);
  useEffect(() => {
    onCloseRef.current = onClose;
    lockedRef.current = locked;
  }, [onClose, locked]);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" && event.key !== "Tab") return;
      const dialogs = Array.from(document.querySelectorAll('[aria-modal="true"]'));
      const box = ref.current;
      if (!box || dialogs[dialogs.length - 1] !== box) return;
      if (event.key === "Tab") {
        if (lockedRef.current) keepFocusInside(box, event);
        return;
      }
      if (!lockedRef.current) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return createPortal(
    <div className={`seller-sheet-backdrop${locked ? " is-locked" : ""}`} onMouseDown={(event) => { if (!locked && event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} className={`seller-sheet${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        {!locked && <button type="button" className="seller-sheet-close" onClick={onClose} aria-label="닫기"><X size={18} aria-hidden="true" /></button>}
        {children}
      </div>
    </div>,
    document.body
  );
}

const REASON_TEXT: Record<SellerLoginReason, string> = {
  price: "공급가는 회원에게만 보여 드려요.",
  keyword: "키워드 분석은 회원만 쓸 수 있어요.",
  encyclopedia: "백과사전은 회원만 볼 수 있어요.",
  partner: "입점 신청은 회원가입 뒤에 할 수 있어요. 가입을 마치면 신청서가 바로 열려요.",
  picks: "주간 추천 TOP 10은 회원만 볼 수 있어요.",
  menu: "가입하면 공급가·키워드 분석·백과사전을 바로 볼 수 있어요."
};

// 로그인 창 가입 혜택 배너(KeepGrow '지금 가입하면' 자리) — 회원이 되면 열리는 것. 창을 연 까닭의 것을 맨 앞에(백과사전에서 열면 백과사전부터).
type Perk = { key: string; art: Public3DName; label: string };
const SELLER_PERKS: Perk[] = [
  { key: "price", art: "clipboard", label: "공급가" },
  { key: "keyword", art: "chart-increasing", label: "키워드 분석" },
  { key: "encyclopedia", art: "books", label: "백과사전" }
];
// 입점 신청(공급사)용 — 가입 → 신청서 → 제안서 → 상담
const PARTNER_PERKS: Perk[] = [
  { key: "apply", art: "handshake", label: "입점 신청서" },
  { key: "proposal", art: "package", label: "입점 제안서" },
  { key: "talk", art: "speech-balloon", label: "담당 MD 상담" }
];

// 주간 추천 TOP 10(2026-12-26, 2026-12-30 전 이름 '격주 추천')에서 열면 추천 TOP 10을 맨 앞에(배너 그림 자리는 셋)
const PICK_PERK: Perk = { key: "picks", art: "trophy", label: "추천 TOP 10" };

function perksFor(reason: SellerLoginReason): Perk[] {
  if (reason === "partner") return PARTNER_PERKS;
  if (reason === "picks") return [PICK_PERK, ...SELLER_PERKS.slice(0, 2)];
  const first = SELLER_PERKS.find((item) => item.key === reason);
  return first ? [first, ...SELLER_PERKS.filter((item) => item !== first)] : SELLER_PERKS;
}

function SellerPerkBanner({ reason }: { reason: SellerLoginReason }) {
  const perks = perksFor(reason);
  return (
    <div className="seller-perk-banner">
      <div className="seller-perk-copy">
        <small>{reason === "partner" ? "가입하면 바로" : "지금 가입하면"}</small>
        <b>{perks.map((item) => item.label).join(" · ")}</b>
        <span>{reason === "partner" ? "입점 신청서가 바로 열려요" : "모두 바로 볼 수 있어요"}</span>
      </div>
      <div className="seller-perk-art" aria-hidden="true">
        {perks.map((item, index) => <Public3D key={item.key} name={item.art} size={44} className={`is-${index + 1}`} />)}
      </div>
    </div>
  );
}

// 카카오 키가 아직 없을 때 카카오 버튼을 누르면 뜨는 팝업(2026-12-20 관리자 요청 "카카오톡 1초 회원가입을 눌렀을 때는 준비 중이라고
// 팝업창 띄워 줘. 그리고 일반 회원가입으로 하세요 라고"). 로그인 창 위에 한 겹 더 — Esc·바깥 누르기·'닫기'는 이 팝업만 닫고,
// '일반 회원가입하기'는 회원가입 화면(아이디 칸)으로. 회원 표가 없는 DB(canJoin false)면 가입 버튼 없이 '준비 중'만.
function KakaoSoonDialog({ canJoin, onJoin, onClose }: { canJoin: boolean; onJoin: () => void; onClose: () => void }) {
  const titleId = useId();
  const textId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    firstRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 맨 위 창만 닫기(뒤의 로그인 창은 그대로)
      const dialogs = Array.from(document.querySelectorAll('[aria-modal="true"]'));
      if (dialogs[dialogs.length - 1] === ref.current) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Tab은 팝업 버튼 안에서만 돌기
  const keepFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    if (buttons.length === 0) return;
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  return createPortal(
    <div className="seller-soon-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} className="seller-soon" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId} onKeyDown={keepFocus}>
        <span className="seller-soon-badge" aria-hidden="true"><KakaoSymbol size={30} /></span>
        <span className="seller-soon-pill">준비 중</span>
        <h3 id={titleId}>카카오 1초 회원가입은<br />준비 중이에요</h3>
        {canJoin ? (
          <p id={textId}>지금은 <b>일반 회원가입</b>으로 해 주세요.<br />아이디·비밀번호, 성함, 휴대폰 번호, 이메일만 받아요.<br />이미 회원이면 아이디로 로그인하면 돼요.</p>
        ) : (
          <p id={textId}>회원가입도 준비 중이에요. 잠시 뒤 다시 시도해 주세요.</p>
        )}
        <div className="seller-soon-actions">
          {canJoin && (
            <button ref={firstRef} type="button" className="seller-primary-button" onClick={onJoin}>
              <UserPlus size={18} aria-hidden="true" /> 일반 회원가입하기
            </button>
          )}
          <button ref={canJoin ? undefined : firstRef} type="button" className="seller-outline-button" onClick={onClose}>닫기</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// 노란 '카카오 1초 로그인 / 회원가입'(카카오 디자인 가이드: 말풍선은 왼쪽 끝 · 글자는 가운데). 처음이면 카카오에서 가입 → 가입 마무리(동의),
// 이미 가입했으면 바로 로그인. 서버에 카카오 키가 없으면(kakaoReady false) 카카오로 보내지 않고 '준비 중' 팝업(KakaoSoonDialog)을 띄웁니다.
function KakaoQuickButton({ reason, ready, label, compact = false, canJoin, onJoin }: { reason: SellerLoginReason; ready: boolean; label: string; compact?: boolean; canJoin: boolean; onJoin: () => void }) {
  const [going, setGoing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [soon, setSoon] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const go = () => {
    setGoing(true);
    // 입점 신청에서 열었으면 돌아왔을 때 신청서가 바로 열리게(?open=partner)
    startKakaoLogin(reason === "partner" ? partnerReturnPath() : undefined);
  };
  return (
    <div className="seller-kakao-block">
      <button
        ref={buttonRef}
        type="button"
        className={`kakao-login-button seller-kakao-quick${compact ? " is-compact" : ""}`}
        disabled={going || checking}
        aria-busy={checking || undefined}
        aria-haspopup={ready ? undefined : "dialog"}
        onClick={() => {
          if (ready) {
            go();
            return;
          }
          // 상태를 받기 전에 연 로그인 창(2026-12-28)이면 카카오가 준비됐는지 받은 뒤에 정합니다 — 준비됐는데 '준비 중'이 뜨지 않게.
          if (sellerStatusUnknown()) {
            setChecking(true);
            void waitForSellerStatus().then(() => {
              if (!mounted.current) return;
              setChecking(false);
              if (sellerStatusNow()?.kakaoReady) go();
              else setSoon(true);
            });
            return;
          }
          setSoon(true);
        }}
      >
        <KakaoSymbol size={20} />
        <span>{going ? "카카오로 이동하는 중…" : label}</span>
      </button>
      {soon && (
        <KakaoSoonDialog
          canJoin={canJoin}
          onClose={() => {
            setSoon(false);
            buttonRef.current?.focus({ preventScroll: true });
          }}
          onJoin={() => {
            setSoon(false);
            onJoin();
          }}
        />
      )}
    </div>
  );
}

function errorMessage(error: unknown, fallback = "잠시 뒤 다시 시도해 주세요.") {
  return error instanceof Error && error.message ? error.message : fallback;
}

// 칸 하나(이름 · 입력 · 아래 안내/오류)
function SellerField({ id, label, hint, error, ok, children }: { id: string; label: string; hint?: ReactNode; error?: string | null; ok?: string | null; children: ReactNode }) {
  return (
    <div className={`seller-field${error ? " is-error" : ok ? " is-ok" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? <p className="seller-field-note is-error" id={`${id}-note`} role="alert">{error}</p>
        : ok ? <p className="seller-field-note is-ok" id={`${id}-note`}><Check size={13} aria-hidden="true" /> {ok}</p>
          : hint ? <p className="seller-field-note" id={`${id}-note`}>{hint}</p> : null}
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, placeholder, invalid, inputRef }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
  invalid?: boolean;
  inputRef?: (element: HTMLInputElement | null) => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <span className="seller-password">
      <input
        ref={inputRef}
        id={id}
        type={shown ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        maxLength={64}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={`${id}-note`}
      />
      <button type="button" className="seller-password-toggle" onClick={() => setShown((current) => !current)} aria-label={shown ? "비밀번호 숨기기" : "비밀번호 보기"} aria-pressed={shown}>
        {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </span>
  );
}

type ConsentKey = SellerTermBlock["key"];
type ConsentState = Record<ConsentKey, boolean>;
const NO_CONSENT: ConsentState = { age14: false, terms: false, privacy: false, marketing: false };

// 동의 칸(모두 동의 + 한 줄씩 · '보기'를 누르면 내용)
function SellerConsents({ checked, onChange, error }: { checked: ConsentState; onChange: (next: ConsentState) => void; error?: string | null }) {
  const [open, setOpen] = useState<ConsentKey | null>(null);
  const allChecked = SELLER_TERMS.every((term) => checked[term.key]);
  return (
    <div className={`seller-consents${error ? " is-error" : ""}`}>
      <label className="seller-consent-all">
        <input type="checkbox" checked={allChecked} onChange={(event) => onChange(Object.fromEntries(SELLER_TERMS.map((term) => [term.key, event.target.checked])) as ConsentState)} />
        <span>모두 동의합니다 <small>(선택 항목 포함)</small></span>
      </label>
      <ul className="seller-consent-list">
        {SELLER_TERMS.map((term) => (
          <li key={term.key} className={open === term.key ? "is-open" : ""}>
            <div className="seller-consent-row">
              <label>
                <input type="checkbox" checked={checked[term.key]} onChange={(event) => onChange({ ...checked, [term.key]: event.target.checked })} />
                <span><span className="seller-consent-title"><em className={term.required ? "is-required" : "is-optional"}>{term.required ? "[필수]" : "[선택]"}</em> {term.title}</span><small>{term.summary}</small></span>
              </label>
              {term.lines.length > 0 && (
                <button type="button" className="seller-consent-more" aria-expanded={open === term.key} onClick={() => setOpen(open === term.key ? null : term.key)}>
                  보기 <ChevronDown size={14} aria-hidden="true" />
                </button>
              )}
            </div>
            {open === term.key && <ul className="seller-consent-detail">{term.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
          </li>
        ))}
      </ul>
      {error && <p className="seller-field-note is-error" role="alert">{error}</p>}
    </div>
  );
}

type IdState = { status: "idle" | "checking" | "ok" | "taken" | "invalid"; message: string | null };
type JoinField = "username" | "password" | "password2" | "name" | "phone" | "email" | "consent";

// 간편 회원가입(한 화면): 아이디 · 비밀번호(확인) · 성함 · 휴대폰 번호 · 이메일 · 동의
function SellerJoinForm({ reason }: { reason: SellerLoginReason }) {
  const base = useId();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [consent, setConsent] = useState<ConsentState>(NO_CONSENT);
  const [errors, setErrors] = useState<Partial<Record<JoinField, string>>>({});
  const [idState, setIdState] = useState<IdState>({ status: "idle", message: null });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const inputs = useRef<Partial<Record<JoinField, HTMLInputElement | null>>>({});
  const checkSeq = useRef(0);
  const fieldId = (field: JoinField) => `${base}-${field}`;

  // 아이디: 쓰기를 멈추면 0.45초 뒤 쓸 수 있는지 확인
  useEffect(() => {
    const value = cleanSellerUsername(username);
    if (!value) {
      setIdState({ status: "idle", message: null });
      return;
    }
    const problem = sellerUsernameProblem(value);
    if (problem) {
      setIdState({ status: "invalid", message: problem });
      return;
    }
    const seq = ++checkSeq.current;
    setIdState({ status: "checking", message: "아이디를 확인하는 중이에요…" });
    const timer = window.setTimeout(() => {
      checkSellerUsername(value)
        .then((result) => {
          if (seq !== checkSeq.current) return;
          setIdState(result.available ? { status: "ok", message: result.message } : { status: "taken", message: result.message });
        })
        .catch(() => {
          if (seq === checkSeq.current) setIdState({ status: "idle", message: null });
        });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [username]);

  const clearError = (field: JoinField) => setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));

  const focusField = (field: JoinField) => {
    const element = field === "consent" ? document.getElementById(`${base}-consents`) : inputs.current[field];
    element?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (element instanceof HTMLInputElement) element.focus({ preventScroll: true });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    const input = {
      username: cleanSellerUsername(username),
      password,
      name,
      email,
      phone,
      age14: consent.age14,
      terms: consent.terms,
      privacy: consent.privacy,
      marketing: consent.marketing
    };
    const problem = sellerSignupProblem(input);
    let field: JoinField | null = problem ? problem.field : null;
    let message = problem?.message ?? null;
    if (!problem && idState.status === "taken") {
      field = "username";
      message = idState.message;
    } else if (!problem && password2 !== password) {
      field = "password2";
      message = "비밀번호가 서로 달라요. 한 번 더 확인해 주세요.";
    }
    if (field && message) {
      setErrors({ [field]: message });
      focusField(field);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await sellerSignup({ ...input, website });
      rememberSellerId(input.username);
      afterSellerAuth(reason, "joined");
    } catch (error) {
      const failure = error instanceof SellerAuthError ? error : null;
      const target = failure?.field as JoinField | undefined;
      if (target && target !== "consent" && inputs.current[target]) {
        setErrors({ [target]: failure!.message });
        if (target === "username") setIdState({ status: "taken", message: failure!.message });
        focusField(target);
      } else if (target === "consent") {
        setErrors({ consent: failure!.message });
        focusField("consent");
      } else {
        setFormError(errorMessage(error, "가입하지 못했어요. 잠시 뒤 다시 시도해 주세요."));
      }
      setBusy(false);
    }
  };

  const idError = errors.username ?? (idState.status === "invalid" || idState.status === "taken" ? idState.message : null);
  const idOk = !errors.username && idState.status === "ok" ? idState.message : null;
  const idHint = idState.status === "checking" ? idState.message : "영문 소문자·숫자·밑줄(_) 4~20자";
  const register = (field: JoinField) => (element: HTMLInputElement | null) => { inputs.current[field] = element; };

  return (
    <form className="seller-auth-form is-join" onSubmit={(event) => void submit(event)} noValidate>
      <SellerField id={fieldId("username")} label="아이디" hint={idHint} error={idError} ok={idOk}>
        <input
          ref={register("username")}
          id={fieldId("username")}
          name="username"
          value={username}
          onChange={(event) => { setUsername(event.target.value.replace(/\s/g, "")); clearError("username"); }}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={20}
          placeholder="예: doogoseller"
          aria-invalid={Boolean(idError) || undefined}
          aria-describedby={`${fieldId("username")}-note`}
        />
      </SellerField>
      <SellerField id={fieldId("password")} label="비밀번호" hint="영문·숫자·특수문자 중 두 가지 이상, 8자 이상" error={errors.password}>
        <PasswordInput id={fieldId("password")} inputRef={register("password")} value={password} onChange={(value) => { setPassword(value); clearError("password"); }} autoComplete="new-password" placeholder="8자 이상" invalid={Boolean(errors.password)} />
      </SellerField>
      <SellerField id={fieldId("password2")} label="비밀번호 확인" error={errors.password2} ok={password2 && password2 === password && !errors.password2 ? "비밀번호가 같아요" : null}>
        <PasswordInput id={fieldId("password2")} inputRef={register("password2")} value={password2} onChange={(value) => { setPassword2(value); clearError("password2"); }} autoComplete="new-password" placeholder="한 번 더 써 주세요" invalid={Boolean(errors.password2)} />
      </SellerField>
      <div className="seller-field-pair">
        <SellerField id={fieldId("name")} label="성함" error={errors.name}>
          <input ref={register("name")} id={fieldId("name")} name="name" value={name} onChange={(event) => { setName(event.target.value); clearError("name"); }} autoComplete="name" maxLength={30} placeholder="홍길동" aria-invalid={Boolean(errors.name) || undefined} aria-describedby={`${fieldId("name")}-note`} />
        </SellerField>
        <SellerField id={fieldId("phone")} label="휴대폰 번호" error={errors.phone}>
          <input ref={register("phone")} id={fieldId("phone")} name="phone" type="tel" inputMode="numeric" value={phone} onChange={(event) => { setPhone(formatPhoneTyping(event.target.value)); clearError("phone"); }} autoComplete="tel" maxLength={13} placeholder="010-1234-5678" aria-invalid={Boolean(errors.phone) || undefined} aria-describedby={`${fieldId("phone")}-note`} />
        </SellerField>
      </div>
      <SellerField id={fieldId("email")} label="이메일" error={errors.email}>
        <input ref={register("email")} id={fieldId("email")} name="email" type="email" inputMode="email" value={email} onChange={(event) => { setEmail(event.target.value.trim()); clearError("email"); }} autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={100} placeholder="name@example.com" aria-invalid={Boolean(errors.email) || undefined} aria-describedby={`${fieldId("email")}-note`} />
      </SellerField>
      {/* 사람에게는 보이지 않는 칸(자동 가입 프로그램 막기) */}
      <div className="seller-hp" aria-hidden="true">
        <label>홈페이지<input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} /></label>
      </div>
      <div id={`${base}-consents`}>
        <SellerConsents checked={consent} onChange={(next) => { setConsent(next); clearError("consent"); }} error={errors.consent} />
      </div>
      {formError && <p className="seller-form-error" role="alert">{formError}</p>}
      <button type="submit" className="seller-primary-button" disabled={busy}>
        {busy ? "가입하는 중…" : reason === "partner" ? "가입하고 입점 신청하기" : "가입하고 바로 시작하기"}
      </button>
    </form>
  );
}

// 로그인: 아이디 · 비밀번호(이 기기에서 쓴 아이디는 채워 둠)
function SellerLoginForm({ reason }: { reason: SellerLoginReason }) {
  const base = useId();
  const [username, setUsername] = useState(() => rememberedSellerId());
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setError("아이디와 비밀번호를 써 주세요.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await sellerLogin(username.trim(), password);
      rememberSellerId(username);
      afterSellerAuth(reason, result.temp ? "temp" : "ok");
    } catch (failure) {
      setError(errorMessage(failure, "로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요."));
      setPassword("");
      setBusy(false);
    }
  };
  return (
    <form className="seller-auth-form is-login" onSubmit={(event) => void submit(event)} noValidate>
      <SellerField id={`${base}-username`} label="아이디">
        <input id={`${base}-username`} name="username" value={username} onChange={(event) => { setUsername(event.target.value.replace(/\s/g, "")); setError(null); }} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={20} placeholder="아이디" aria-describedby={`${base}-username-note`} />
      </SellerField>
      <SellerField id={`${base}-password`} label="비밀번호">
        <PasswordInput id={`${base}-password`} value={password} onChange={(value) => { setPassword(value); setError(null); }} autoComplete="current-password" placeholder="비밀번호" />
      </SellerField>
      {error && <p className="seller-form-error" role="alert">{error}</p>}
      <button type="submit" className="seller-primary-button" disabled={busy}>{busy ? "로그인하는 중…" : reason === "partner" ? "로그인하고 입점 신청하기" : "로그인"}</button>
    </form>
  );
}

// 아이디·비밀번호 찾기(2026-12-24): 가입한 이메일 → 그 이메일로 가입한 아이디 회원(이용 중)이 있으면 재설정 링크 메일(30분 · 한 번만).
// 메일에 아이디도 적혀 있어 아이디를 잊었을 때도 씁니다. 서버의 답은 맞는 회원이 있든 없든 같습니다(누가 가입했는지 알려 주지 않게).
function SellerFindView({ titleId, onBack }: { titleId: string; onBack: () => void }) {
  const base = useId();
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ email: string; message: string } | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const clean = cleanSellerEmail(email);
    const problem = clean ? sellerEmailProblem(clean) : "가입한 이메일을 써 주세요.";
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await requestSellerPasswordReset({ email: clean, ...(website ? { website } : {}) });
      setSent({ email: clean, message: result.message });
    } catch (failure) {
      setError(errorMessage(failure, "메일을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="seller-back" onClick={onBack}><ChevronLeft size={18} aria-hidden="true" /> 로그인으로</button>
      <h2 id={titleId}>아이디·비밀번호 찾기</h2>
      {sent ? (
        <>
          <div className="seller-find-sent" role="status">
            <span className="seller-find-sent-icon" aria-hidden="true"><MailCheck size={26} /></span>
            <b>메일함을 확인해 주세요</b>
            <span className="seller-find-sent-email">{sent.email}</span>
            <p>{sent.message}</p>
          </div>
          <button type="button" className="seller-primary-button" onClick={onBack}>로그인으로 돌아가기</button>
          <button type="button" className="seller-text-button" onClick={() => setSent(null)}>다른 이메일로 다시 받기</button>
        </>
      ) : (
        <>
          <p className="seller-sheet-lead">가입할 때 쓴 이메일을 써 주세요. 아이디와 비밀번호를 새로 정하는 링크를 메일로 보내 드려요.</p>
          <form className="seller-auth-form is-find" onSubmit={(event) => void submit(event)} noValidate>
            <SellerField id={`${base}-email`} label="가입한 이메일" hint={`링크는 ${SELLER_RESET_LINK_MINUTES}분 동안 한 번만 쓸 수 있어요.`}>
              <input
                id={`${base}-email`}
                name="email"
                type="email"
                inputMode="email"
                value={email}
                onChange={(event) => { setEmail(event.target.value.replace(/\s/g, "")); setError(null); }}
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={100}
                placeholder="you@example.com"
                aria-invalid={error ? true : undefined}
                aria-describedby={`${base}-email-note`}
              />
            </SellerField>
            <div className="seller-hp" aria-hidden="true">
              <label>홈페이지<input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} /></label>
            </div>
            {error && <p className="seller-form-error" role="alert">{error}</p>}
            <button type="submit" className="seller-primary-button" disabled={busy}>{busy ? "보내는 중…" : "재설정 메일 받기"}</button>
          </form>
        </>
      )}
      <p className="seller-auth-help">
        가입한 이메일이 생각나지 않거나 메일이 오지 않으면 <a href={PUBLIC_TALK_URL} target="_blank" rel="noreferrer">1:1 톡상담</a>으로 알려 주세요. 확인 뒤 임시 비밀번호를 드려요.
      </p>
    </>
  );
}

// 로그인 창(위 줄 '로그인' · 가격 잠금 · 키워드 분석 · 백과사전 · 입점 신청이 엶). 처음에는 늘 로그인 화면, '회원가입하기'를 누르면 회원가입 화면,
// '아이디·비밀번호 찾기'를 누르면 찾기 화면(2026-12-24).
function SellerLoginSheet({ reason, initialTab, status, onClose }: { reason: SellerLoginReason; initialTab?: SellerAuthTab; status: SellerStatusView | null; onClose: () => void }) {
  const titleId = useId();
  const logo = useBrandLogoSrc();
  const [view, setView] = useState<SellerAuthTab>(initialTab ?? "login");
  // 카카오 '준비 중' 팝업의 '일반 회원가입하기' → 회원가입 화면 아이디 칸으로(누를 때마다 1씩)
  const [joinFocus, setJoinFocus] = useState(0);
  const signupReady = status?.signupReady !== false;
  const kakaoReady = Boolean(status?.kakaoReady);
  const goJoin = () => {
    setView("join");
    setJoinFocus((count) => count + 1);
  };
  // '아이디·비밀번호 찾기'를 누르면 이메일 칸부터(다른 화면에서 찾기 칸으로 바로 열 때는 휴대폰 자판이 갑자기 올라오지 않게 그대로)
  const [findFocus, setFindFocus] = useState(0);
  const goFind = () => {
    setView("find");
    setFindFocus((count) => count + 1);
  };
  // 로그인 ↔ 회원가입을 바꾸면 창 맨 위부터
  useEffect(() => {
    const sheet = document.getElementById(titleId)?.closest(".seller-sheet");
    if (sheet) sheet.scrollTop = 0;
  }, [view, titleId]);
  useEffect(() => {
    if (!joinFocus) return;
    const sheet = document.getElementById(titleId)?.closest(".seller-sheet");
    sheet?.querySelector<HTMLInputElement>(".seller-auth-form.is-join input[name='username']")?.focus({ preventScroll: true });
  }, [joinFocus, titleId]);
  useEffect(() => {
    if (!findFocus) return;
    const sheet = document.getElementById(titleId)?.closest(".seller-sheet");
    sheet?.querySelector<HTMLInputElement>(".seller-auth-form.is-find input[name='email']")?.focus({ preventScroll: true });
  }, [findFocus, titleId]);
  const notice = reason !== "menu" ? <p className="seller-reason"><Lock size={13} aria-hidden="true" /> {REASON_TEXT[reason]}</p> : null;
  const wait = <p className="seller-auth-wait" role="status">회원가입 준비 중이에요. 잠시 뒤 다시 시도해 주세요.</p>;
  return (
    <SellerSheet titleId={titleId} onClose={onClose} className={`seller-login-sheet is-${reason} is-${view}`}>
      {view === "login" ? (
        <>
          <img className="seller-sheet-logo" src={logo} alt="두고푸드" width={86} height={30} />
          {notice}
          <h2 id={titleId}>로그인</h2>
          <p className="seller-sheet-lead">아이디와 비밀번호 입력하기 귀찮으시죠?<br />1초 회원가입으로 입력 없이 간편하게 로그인하세요.</p>
          <KakaoQuickButton reason={reason} ready={kakaoReady} label="카카오 1초 로그인 / 회원가입" canJoin={signupReady} onJoin={goJoin} />
          <SellerPerkBanner reason={reason} />
          <span className="seller-auth-or"><span>또는</span></span>
          <div className="seller-login-block">
            <span className="seller-member-pill">기존 회원이신가요?</span>
            {signupReady ? <SellerLoginForm key="login" reason={reason} /> : wait}
            {signupReady && (
              <p className="seller-find-line">
                아이디·비밀번호가 생각나지 않으세요? <button type="button" onClick={goFind}>아이디·비밀번호 찾기</button>
              </p>
            )}
          </div>
          <div className="seller-join-cta">
            <span>아직 회원이 아니신가요?</span>
            <button type="button" className="seller-outline-button" onClick={() => setView("join")} disabled={!signupReady}>
              <UserPlus size={17} aria-hidden="true" /> 회원가입하기
            </button>
          </div>
        </>
      ) : view === "find" ? (
        <SellerFindView titleId={titleId} onBack={() => setView("login")} />
      ) : (
        <>
          <button type="button" className="seller-back" onClick={() => setView("login")}><ChevronLeft size={18} aria-hidden="true" /> 로그인으로</button>
          {notice}
          <h2 id={titleId}>회원가입</h2>
          <p className="seller-sheet-lead">아이디·비밀번호 · 성함 · 휴대폰 번호 · 이메일만 받아요.</p>
          <KakaoQuickButton reason={reason} ready={kakaoReady} label="카카오로 1초 회원가입" compact canJoin={signupReady} onJoin={goJoin} />
          <span className="seller-auth-or"><span>또는 아이디로 가입</span></span>
          {signupReady ? <SellerJoinForm key="join" reason={reason} /> : wait}
          <p className="seller-join-login">이미 회원이세요? <button type="button" onClick={() => setView("login")}>로그인</button></p>
        </>
      )}
    </SellerSheet>
  );
}

// 두고푸드 카카오톡 채널 친구(2026-12-20 관리자 요청 "1초 회원가입을 하는 순간 두고푸드 카카오 채널 친구가 자동으로"):
// 카카오 동의 화면에서 '채널 추가'에 동의해 이미 친구면 "친구가 되었어요", 아니면 채널 추가 링크(채널 ID를 넣었을 때만).
// 아이디 가입 회원은 카카오 관계를 모르니 링크만 보여요.
function SellerChannelLine({ status }: { status: SellerStatusView }) {
  const member = status.member;
  if (!member) return null;
  if (member.channelRelation === "ADDED") {
    return (
      <p className="seller-channel-done" role="note">
        <span className="kakao-badge"><KakaoSymbol size={16} /></span>
        <span><b><Check size={15} aria-hidden="true" /> 두고푸드 카카오톡 채널 친구가 되었어요</b><small>신상품·특가 소식을 카카오톡으로 받아요</small></span>
      </p>
    );
  }
  if (!status.channelUrl) return null;
  return <a className="seller-channel-link" href={status.channelUrl} target="_blank" rel="noopener noreferrer"><span className="kakao-badge"><KakaoSymbol size={16} /></span> 두고푸드 카카오톡 채널 친구 추가</a>;
}

// 카카오로 처음 가입한 회원의 가입 마무리(동의)
function SellerConsentSheet({ status, onClose }: { status: SellerStatusView; onClose: () => void }) {
  const titleId = useId();
  const [checked, setChecked] = useState<ConsentState>(NO_CONSENT);
  const [saving, setSaving] = useState(false);
  const requiredOk = SELLER_TERMS.filter((term) => term.required).every((term) => checked[term.key]);
  const name = sellerDisplayName(status.member);
  const save = async () => {
    setSaving(true);
    try {
      await submitSellerConsent(Boolean(checked.marketing));
      reloadForSellerChange("consented");
    } catch (error) {
      toast.error(errorMessage(error, "가입을 마치지 못했어요. 다시 눌러 주세요."));
      setSaving(false);
    }
  };
  return (
    <SellerSheet titleId={titleId} onClose={onClose} className="seller-consent-sheet">
      <span className="seller-sheet-eyebrow">거의 다 됐어요</span>
      <h2 id={titleId}>가입을 마무리해 주세요</h2>
      <p className="seller-sheet-lead"><b>{name}</b>님, 아래 동의만 하면 끝나요.</p>
      <SellerChannelLine status={status} />
      <SellerConsents checked={checked} onChange={setChecked} />
      <button type="button" className="seller-primary-button" disabled={!requiredOk || saving} onClick={() => void save()}>
        {saving ? "마무리하는 중…" : requiredOk ? "동의하고 시작하기" : "[필수] 항목에 동의해 주세요"}
      </button>
      <button type="button" className="seller-text-button" onClick={onClose}>나중에 할게요</button>
    </SellerSheet>
  );
}

// 내 정보 > 비밀번호 바꾸기(아이디 가입 회원만). 임시 비밀번호로 들어온 동안은 '새 비밀번호를 정해 주세요' 창이 먼저 떠서 여기를 쓰지 않습니다.
function PasswordChangeBox({ username }: { username: string }) {
  const base = useId();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [next2, setNext2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = !current ? "지금 비밀번호를 써 주세요." : sellerPasswordProblem(next, username) ?? (next !== next2 ? "새 비밀번호가 서로 달라요." : next === current ? "지금 비밀번호와 다르게 해 주세요." : null);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changeSellerPassword(current, next);
      toast.success("비밀번호를 바꿨어요. 다른 기기의 로그인은 끝냈어요.");
      setCurrent("");
      setNext("");
      setNext2("");
      setOpen(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <button type="button" className="seller-outline-button" onClick={() => setOpen(true)}>
        <KeyRound size={16} aria-hidden="true" /> 비밀번호 바꾸기
      </button>
    );
  }
  return (
    <form className="seller-password-box" onSubmit={(event) => void submit(event)} noValidate>
      <b>비밀번호 바꾸기</b>
      <SellerField id={`${base}-current`} label="지금 비밀번호">
        <PasswordInput id={`${base}-current`} value={current} onChange={(value) => { setCurrent(value); setError(null); }} autoComplete="current-password" />
      </SellerField>
      <SellerField id={`${base}-next`} label="새 비밀번호" hint="영문·숫자·특수문자 중 두 가지 이상, 8자 이상">
        <PasswordInput id={`${base}-next`} value={next} onChange={(value) => { setNext(value); setError(null); }} autoComplete="new-password" />
      </SellerField>
      <SellerField id={`${base}-next2`} label="새 비밀번호 확인">
        <PasswordInput id={`${base}-next2`} value={next2} onChange={(value) => { setNext2(value); setError(null); }} autoComplete="new-password" />
      </SellerField>
      {error && <p className="seller-form-error" role="alert">{error}</p>}
      <div className="seller-password-actions">
        <button type="button" className="seller-text-button" onClick={() => { setOpen(false); setError(null); }}>그만두기</button>
        <button type="submit" className="seller-primary-button" disabled={busy}>{busy ? "바꾸는 중…" : "비밀번호 바꾸기"}</button>
      </div>
    </form>
  );
}

// 임시 비밀번호로 로그인한 동안(2026-12-24 관리자 요청 "초기 비밀번호는 다시 비밀번호 변경하라고 팝업창이 뜨고, 위탁셀러가 비번을 최종 변경"):
// 닫을 수 없는 '새 비밀번호를 정해 주세요' 창. 받은 임시 비밀번호는 다시 묻지 않습니다(서버가 임시 기록이면 지금 비밀번호 확인을 건너뜀 —
// 임시 비밀번호와 같은 새 비밀번호는 서버가 거절). 바꾸면 다른 기기의 로그인은 끝나고 상태를 새로 받아 창이 닫혀요. 로그아웃만 따로 할 수 있어요.
function SellerTempPasswordGate({ username, onDone }: { username: string; onDone: () => void }) {
  const titleId = useId();
  const base = useId();
  const firstRef = useRef<HTMLInputElement | null>(null);
  const [next, setNext] = useState("");
  const [next2, setNext2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "save" | "logout">(null);
  useEffect(() => {
    // PC(마우스)는 바로 쓸 수 있게 첫 칸에 커서 · 휴대폰은 자판이 안내를 가리지 않게 그대로(창 틀이 창에 초점을 둠)
    if (window.matchMedia?.("(pointer: fine)")?.matches) firstRef.current?.focus({ preventScroll: true });
  }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = sellerPasswordProblem(next, username) ?? (next !== next2 ? "새 비밀번호가 서로 달라요." : null);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy("save");
    setError(null);
    try {
      await changeSellerPassword("", next);
      toast.success("새 비밀번호로 바꿨어요. 다음부터 새 비밀번호로 로그인해 주세요.");
      onDone();
    } catch (failure) {
      setError(errorMessage(failure, "비밀번호를 바꾸지 못했어요. 잠시 뒤 다시 시도해 주세요."));
      setBusy(null);
    }
  };
  const logout = async () => {
    if (busy) return;
    setBusy("logout");
    try {
      await sellerLogout();
      reloadForSellerChange("logout");
    } catch (failure) {
      toast.error(errorMessage(failure));
      setBusy(null);
    }
  };
  return (
    <SellerSheet titleId={titleId} onClose={() => undefined} locked className="seller-temp-gate">
      <span className="seller-temp-badge"><KeyRound size={15} aria-hidden="true" /> 임시 비밀번호로 로그인했어요</span>
      <h2 id={titleId}>새 비밀번호를 정해 주세요</h2>
      <p className="seller-sheet-lead">계속하려면 직접 정한 비밀번호로 바꿔 주세요. 다음부터는 새 비밀번호로 로그인해요.</p>
      <p className="seller-temp-id"><UserRound size={16} aria-hidden="true" /><span>아이디</span><b>{username}</b></p>
      <form className="seller-auth-form" onSubmit={(event) => void submit(event)} noValidate>
        {/* 비밀번호 저장 프로그램이 어느 아이디의 새 비밀번호인지 알게 */}
        <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
        <SellerField id={`${base}-next`} label="새 비밀번호" hint="영문·숫자·특수문자 중 두 가지 이상, 8자 이상">
          <PasswordInput id={`${base}-next`} inputRef={(element) => { firstRef.current = element; }} value={next} onChange={(value) => { setNext(value); setError(null); }} autoComplete="new-password" placeholder="8자 이상" />
        </SellerField>
        <SellerField id={`${base}-next2`} label="새 비밀번호 확인">
          <PasswordInput id={`${base}-next2`} value={next2} onChange={(value) => { setNext2(value); setError(null); }} autoComplete="new-password" placeholder="한 번 더 써 주세요" />
        </SellerField>
        {error && <p className="seller-form-error" role="alert">{error}</p>}
        <button type="submit" className="seller-primary-button" disabled={busy !== null}>{busy === "save" ? "바꾸는 중…" : "새 비밀번호로 바꾸기"}</button>
      </form>
      <div className="seller-temp-foot">
        <span>새 비밀번호로 바꾸면 이 창이 닫혀요.</span>
        <button type="button" className="seller-text-button" onClick={() => void logout()} disabled={busy !== null}>
          <LogOut size={14} aria-hidden="true" /> {busy === "logout" ? "로그아웃하는 중…" : "로그아웃"}
        </button>
      </div>
    </SellerSheet>
  );
}

function SellerAccountSheet({ status, onClose }: { status: SellerStatusView; onClose: () => void }) {
  const titleId = useId();
  const member = status.member!;
  const [busy, setBusy] = useState<null | "marketing" | "logout" | "withdraw">(null);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const local = member.provider === "local";
  const run = async (kind: "marketing" | "logout" | "withdraw", task: () => Promise<void>) => {
    setBusy(kind);
    try {
      await task();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };
  const joined = member.createdAt ? new Date(member.createdAt).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" }) : "";
  return (
    <SellerSheet titleId={titleId} onClose={onClose} className="seller-account-sheet">
      <div className="seller-account-head">
        <SellerAvatar name={sellerDisplayName(member)} image={member.profileImage} size={52} />
        <div>
          <h2 id={titleId}>{sellerDisplayName(member)}</h2>
          <p>{local && member.username ? `아이디 ${member.username}` : "카카오로 가입"}{joined && <small> · {joined} 가입</small>}</p>
        </div>
      </div>
      {(member.email || member.phone) && (
        <dl className="seller-account-info">
          {member.phone && <div><dt>휴대폰</dt><dd>{member.phone}</dd></div>}
          {member.email && <div><dt>이메일</dt><dd>{member.email}</dd></div>}
        </dl>
      )}
      <div className="seller-account-row">
        <span><b>신상품·특가 소식 받기</b><small>문자·이메일 · 언제든 끌 수 있어요</small></span>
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
      {local && member.username && <PasswordChangeBox username={member.username} />}
      <SellerChannelLine status={status} />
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
          <p>정말 탈퇴할까요? 가입 정보(성함·이메일·휴대폰 번호 등)가 바로 지워지고 되돌릴 수 없어요.</p>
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

// 프로필 사진(없거나 못 받으면 이름 첫 글자). 사진 주소가 바뀌면(기억 → 서버 값) 다시 받아 봅니다.
function SellerAvatar({ name, image, size = 28 }: { name: string; image: string | null | undefined; size?: number }) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  return image && brokenSrc !== image
    ? <img className="seller-avatar" src={image} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBrokenSrc(image)} />
    : <span className="seller-avatar is-initial" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-hidden="true">{name.slice(0, 1)}</span>;
}

// 위 줄 칩: 로그인 전이면 늘 '로그인'(누르면 로그인·간편 회원가입 창) · (카카오) 가입 마무리 · 내 정보.
// 관리자·공급사 계정으로 볼 때도 손님과 똑같이 보입니다(2026-12-20 관리자 요청 "관리자·공급사도 메인 홈페이지는 다 보이게" — 예전에는 숨겼음).
// 2026-12-28 관리자 요청 "로그인 버튼이 조금 늦게 떠서, 딱 들어가면 로그인 버튼 바로 뜰 수 있게": 예전에는 상태(/api/seller-auth/me)를 받을 때까지
// 같은 크기의 빈칸이었는데, 이제 상태를 받기 전에도 '로그인'을 바로 그립니다(미리 그린 홈 HTML에도 들어가 첫 화면부터 보임). 이 기기에서
// 지난번 회원이었으면 그때 이름·사진으로 회원 칩을 먼저 그리고, 상태를 받으면 서버 값으로 맞춥니다(lib/seller-session.ts useSellerChip).
export function SellerHeaderChip() {
  const { view } = useSellerChip();
  if (view.kind === "pending") {
    return <button type="button" className="seller-chip is-pending" onClick={() => openSellerLogin("menu")} aria-label="가입 마무리" title="회원가입 마무리"><ShieldCheck size={15} aria-hidden="true" /> <span className="seller-chip-text">가입 마무리</span></button>;
  }
  if (view.kind === "member") {
    return (
      <button type="button" className="seller-chip is-member" onClick={openSellerAccount} aria-label={`${view.name} 내 정보`} title={`${view.name} 내 정보`}>
        <SellerAvatar name={view.name} image={view.image} size={24} />
        <span className="seller-chip-name">{view.name}</span>
        <span className="seller-chip-short" aria-hidden="true">내 정보</span>
      </button>
    );
  }
  return <button type="button" className="seller-chip is-login" onClick={() => openSellerLogin("menu")} aria-label="로그인 · 회원가입" title="로그인 · 카카오 1초 회원가입"><UserRound size={16} aria-hidden="true" /> <span>로그인</span></button>;
}

// 휴대폰 더보기 칸 맨 위 회원 칸: 로그인 전 = 로그인 · 회원가입 · (카카오) 가입 마무리 전 = 가입 마무리 · 회원 = 성함·내 정보
// (관리자·공급사 계정으로 볼 때도 손님과 똑같이 — 2026-12-20). 상태를 받기 전에도 위 줄 칩과 같은 모습(2026-12-28 — 예전에는 빈칸).
export function SellerMenuCard({ onPick }: { onPick: () => void }) {
  const { view } = useSellerChip();
  const pick = (open: () => void) => () => {
    onPick();
    open();
  };
  if (view.kind === "member") {
    return (
      <div className="seller-menu-card is-member">
        <SellerAvatar name={view.name} image={view.image} size={40} />
        <span className="seller-menu-text">
          <b>{view.name}님</b>
          <small>두고푸드 셀러 회원 · 공급가·키워드 분석·백과사전을 모두 볼 수 있어요</small>
        </span>
        <button type="button" className="seller-menu-button is-outline" onClick={pick(openSellerAccount)}>내 정보</button>
      </div>
    );
  }
  if (view.kind === "pending") {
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
        <b>로그인 · 회원가입</b>
        <small>공급가 · 키워드 분석 · 백과사전은 회원이면 바로 볼 수 있어요</small>
      </span>
      <div className="seller-menu-actions">
        <button type="button" className="seller-menu-button is-join" onClick={pick(() => openSellerLogin("menu", "login"))}>
          <UserRound size={17} aria-hidden="true" /> 로그인
        </button>
        <button type="button" className="seller-menu-button is-outline" onClick={pick(() => openSellerLogin("menu", "join"))}>회원가입</button>
      </div>
    </div>
  );
}

const RESULT_TOASTS: Record<string, { kind: "success" | "info" | "error"; text: string }> = {
  ok: { kind: "success", text: "로그인했어요. 공급가·키워드 분석·백과사전을 모두 볼 수 있어요." },
  joined: { kind: "success", text: "가입을 마쳤어요! 이제 공급가·키워드 분석·백과사전을 볼 수 있어요." },
  cancel: { kind: "info", text: "카카오 로그인을 그만뒀어요." },
  blocked: { kind: "error", text: "이용이 막힌 계정이에요. 두고푸드에 문의해 주세요." },
  expired: { kind: "error", text: "로그인 시간이 지났어요. 한 번 더 눌러 주세요." },
  error: { kind: "error", text: "카카오 로그인을 마치지 못했어요. 잠시 뒤 다시 시도해 주세요." },
  unready: { kind: "info", text: "카카오 1초 로그인은 아직 준비 중이에요. 아이디로 로그인하거나 회원가입해 주세요." },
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
  const { status, failed } = useSellerStatus();
  const [login, setLogin] = useState<{ reason: SellerLoginReason; tab?: SellerAuthTab } | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const welcome = useRef(false);
  // 임시 비밀번호로 로그인한 동안은 '새 비밀번호를 정해 주세요' 창만(2026-12-24). 새 비밀번호로 바꾸면 상태를 새로 받지 못했어도 닫히게 tempDone.
  // 창이 떠 있는 동안 들어온 다른 창 열기 요청은 버립니다(바꾼 뒤 갑자기 뜨지 않게).
  const [tempDone, setTempDone] = useState(false);
  const tempUsername = !tempDone && sellerMustChangePassword(status) ? status?.member?.username ?? null : null;
  const gateOpen = useRef(false);
  useEffect(() => {
    gateOpen.current = tempUsername !== null;
  }, [tempUsername]);
  // 다른 화면(비밀번호 재설정 페이지의 '비밀번호 찾기 다시 하기')에서 주소 #seller-open=find 로 왔으면 상태를 받은 뒤 그 칸으로 엶
  const openRequest = useRef<SellerAuthTab | null>(null);
  // 상태를 받기 전에 '로그인'을 눌러 연 로그인 창(2026-12-28 — 칩을 상태보다 먼저 그림). 받은 상태가 회원이면 맞는 창으로 바꿉니다.
  const loginBeforeStatus = useRef(false);

  useEffect(() => {
    // 누른 사람에게 맞는 창: 가입 마무리 전 → 가입 마무리 · 회원 → 내 정보 · 손님 → 로그인
    const openFor = (current: SellerStatusView | null, request: SellerLoginRequest) => {
      if (current?.member && !current.member.consented) setConsentOpen(true);
      else if (current?.member) setAccountOpen(true);
      else setLogin(request);
    };
    // 상태를 받기 전에 누른 칩: 이 기기 기억으로 그린 회원 칩이면 상태를 받을 때까지 기다렸다가 맞는 창을 엽니다(받지 못하면 로그인 창).
    const afterStatus = (request: SellerLoginRequest) => {
      void waitForSellerStatus().then(() => {
        if (!gateOpen.current) openFor(sellerStatusNow(), request);
      });
    };
    const onLogin = (event: Event) => {
      if (gateOpen.current) return;
      const request = sellerLoginRequestOf((event as CustomEvent<unknown>).detail);
      if (sellerStatusUnknown()) {
        if (readSellerHint()) afterStatus(request);
        else {
          // 기억이 없으면 손님일 때가 많아 로그인 창을 바로 엽니다(아래 효과가 회원이면 바꿈).
          loginBeforeStatus.current = true;
          setLogin(request);
        }
        return;
      }
      // 화면을 다시 그리기 전에도 맞게(입점 신청이 상태를 새로 받은 바로 뒤에 부를 때) 가게의 지금 값을 읽습니다.
      openFor(sellerStatusNow(), request);
    };
    const onAccount = () => {
      if (gateOpen.current) return;
      if (sellerStatusUnknown()) afterStatus({ reason: "menu" });
      else setAccountOpen(true);
    };
    window.addEventListener(SELLER_LOGIN_EVENT, onLogin);
    window.addEventListener(SELLER_ACCOUNT_EVENT, onAccount);
    const result = takeSellerLoginResult();
    if (result === "welcome") welcome.current = true;
    else if (result) showResultToast(result);
    const note = takeSellerNote();
    if (note) showResultToast(note);
    const open = takeSellerOpenRequest();
    if (open) openRequest.current = open;
    return () => {
      window.removeEventListener(SELLER_LOGIN_EVENT, onLogin);
      window.removeEventListener(SELLER_ACCOUNT_EVENT, onAccount);
    };
  }, []);

  // 카카오에서 처음 가입하고 돌아오면 가입 마무리 창을 바로 엽니다.
  useEffect(() => {
    if (!status) return;
    if (welcome.current) {
      welcome.current = false;
      if (status.member && !status.member.consented) setConsentOpen(true);
      else if (status.member) showResultToast("ok");
    }
  }, [status]);

  useEffect(() => {
    const tab = openRequest.current;
    if (!tab || (!status && !failed)) return;
    openRequest.current = null;
    if (!status?.member) setLogin({ reason: "menu", tab });
  }, [status, failed]);

  // 상태를 받기 전에 연 로그인 창인데 이미 로그인한 기기였으면 로그인 창을 닫고 내 정보(가입 마무리 전이면 가입 마무리)를 엽니다.
  useEffect(() => {
    if (!loginBeforeStatus.current || (!status && !failed)) return;
    loginBeforeStatus.current = false;
    if (!status?.member) return;
    setLogin(null);
    if (gateOpen.current) return;
    if (status.member.consented) setAccountOpen(true);
    else setConsentOpen(true);
  }, [status, failed]);

  const closeLogin = () => {
    loginBeforeStatus.current = false;
    setLogin(null);
  };

  if (tempUsername) {
    return (
      <SellerTempPasswordGate
        username={tempUsername}
        onDone={() => {
          setTempDone(true);
          setLogin(null);
          setConsentOpen(false);
          setAccountOpen(false);
        }}
      />
    );
  }
  return (
    <>
      {login && <SellerLoginSheet reason={login.reason} initialTab={login.tab} status={status} onClose={closeLogin} />}
      {consentOpen && status?.member && <SellerConsentSheet status={status} onClose={() => setConsentOpen(false)} />}
      {accountOpen && status?.member?.consented && <SellerAccountSheet status={status} onClose={() => setAccountOpen(false)} />}
    </>
  );
}

// 잠금 화면(백과사전 · 키워드 분석) 아래 버튼: '로그인 / 회원가입'(로그인 창 — 맨 위 카카오 1초 로그인) + 처음이면 '회원가입하기'(회원가입 화면).
// ready가 false면(회원 표가 아직 없는 DB) 누를 수 없게 '회원가입 준비 중'.
export function SellerJoinActions({ reason, ready = true, className }: { reason: SellerLoginReason; ready?: boolean; className?: string }) {
  return (
    <div className={`seller-join-actions${className ? ` ${className}` : ""}`}>
      <button type="button" className="seller-join-button" onClick={() => openSellerLogin(reason, "login")} disabled={!ready}>
        <UserRound size={20} aria-hidden="true" /> <span>{ready ? "로그인 / 회원가입" : "회원가입 준비 중이에요"}</span>
      </button>
      {ready && (
        <p className="seller-join-login">
          처음이세요? <button type="button" onClick={() => openSellerLogin(reason, "join")}>회원가입하기</button>
        </p>
      )}
    </div>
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
        {variant !== "inline" && <small>로그인·회원가입하면 바로 보여요</small>}
      </span>
      <button type="button" className="price-locked-button" onClick={() => openSellerLogin("price")}>
        <UserRound size={14} aria-hidden="true" /> {pending ? "가입 마무리" : "가격 보기"}
      </button>
    </div>
  );
}
