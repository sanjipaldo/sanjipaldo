// 통합 로그인 화면(2026-12-14 관리자 요청 "마스터 센터 / 공급사 센터를 따로따로 URL로 하지 말고 하나의 관리자 페이지 — 위에 탭을 만들어
// 첫 번째 탭은 공급사, 오른쪽은 마스터. 화면 사진은 마스터 것을 써도 되는데 문구는 공급사 것이 훨씬 좋아 공급사 문구로, 밑에는
// 뒤로가기 · 공급사 사용방법 · 공개 상품 DB로 돌아가기").
// - /admin · /auth · /supplier 모두 이 화면입니다(예전 주소·북마크·메일 링크·공급사 앱 그대로). 처음 고른 탭만 다름(lib/center-login.ts).
// - 어느 탭에서 로그인해도 계정 종류대로 갑니다: 마스터·서브 마스터 → 운영 홈(로그인 직후 새로 열기 — lib/admin-login-handoff.ts),
//   공급사 → 공급사 센터. 탭은 안내 글·도움말·먼저 확인할 순서만 바꿉니다(관리자 권한 검사는 서버·AdminGuard 그대로).
// - 왼쪽: 예전 마스터 로그인의 실사 농가 사진 + 공급사 로그인 문구. 오른쪽: 탭 + 아이디·비밀번호.
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, CircleAlert, ShieldCheck, Store } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth";
import { openAdminAfterLogin } from "@/lib/admin-login-handoff";
import {
  centerLoginTarget,
  checkSupplierAccess,
  initialLoginTab,
  loginErrorMessage,
  rememberLoginTab,
  signOutEverywhere,
  type CenterLoginEntry,
  type CenterLoginTab
} from "@/lib/center-login";
import "./center-login.css";

const TABS: Array<{ key: CenterLoginTab; label: string; lead: string; help: string; kicker: string }> = [
  {
    key: "supplier",
    label: "공급사",
    kicker: "SUPPLIER CENTER",
    lead: "두고푸드에서 받은 공급사 아이디로 로그인해 주세요.",
    help: "아이디·비밀번호를 잊으셨으면 두고푸드 담당자에게 문의해 주세요. 회원가입 없이 두고푸드가 계정을 만들어 드려요."
  },
  {
    key: "master",
    label: "마스터",
    kicker: "MASTER CONSOLE",
    lead: "관리자 계정으로 로그인해 주세요.",
    help: "서브 마스터(MD) 계정은 마스터 관리자가 '관리자 계정' 메뉴에서 만들어 드려요."
  }
];

type Redirecting = null | "admin" | "supplier";

export function CenterLoginPage({ entry }: { entry: CenterLoginEntry }) {
  const navigate = useNavigate();
  const location = useLocation();
  // 로그인 전에 열려던 화면(예: 입점 신청 알림 메일의 "관리자에서 보기", 공급사 정산 메일)으로 돌아갑니다 — 그 센터 주소만 허용.
  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const adminReturn = from?.pathname && /^\/admin\/[A-Za-z]/.test(from.pathname) ? `${from.pathname}${from.search ?? ""}` : "/admin/home";
  const supplierReturn = from?.pathname && /^\/supplier\/[a-z]/.test(from.pathname) ? `${from.pathname}${from.search ?? ""}` : "/supplier/home";
  const { data: session, isPending, refetch: refetchSession } = authClient.useSession();
  const [tab, setTab] = useState<CenterLoginTab>(() => initialLoginTab(entry));
  // 공급사 가입 화면(SupplierJoinPage)의 '로그인하기'는 만든 아이디를 넘겨 줍니다 — 아이디를 채우고 비밀번호 칸에서 시작
  const [joinedUsername] = useState(() => {
    const value = (location.state as { username?: unknown } | null)?.username;
    return typeof value === "string" ? value.trim().slice(0, 60) : "";
  });
  const [username, setUsername] = useState(joinedUsername);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState<Redirecting>(null);
  const [sessionCheck, setSessionCheck] = useState<"idle" | "checking" | "done">("idle");
  const [notice, setNotice] = useState<{ message: string; admin: boolean } | null>(null);
  const tabRefs = useRef<Record<CenterLoginTab, HTMLButtonElement | null>>({ supplier: null, master: null });
  const userId = session?.user?.id;

  // 공급사 주소(/supplier)로 왔는데 이미 로그인해 있으면: 공급사 계정이면 바로 공급사 센터로, 아니면 안내(마스터 계정이면 '관리자 화면으로').
  // 관리자 주소(/admin)는 예전처럼 바로 관리자 화면으로 넘기고, 공급사 계정이면 AdminGuard가 공급사 센터로 보냅니다.
  useEffect(() => {
    if (entry !== "supplier" || isPending || submitting || redirecting) return;
    if (!userId) {
      setSessionCheck("idle");
      return;
    }
    let active = true;
    setSessionCheck("checking");
    void checkSupplierAccess().then((access) => {
      if (!active) return;
      if (access.state === "supplier") {
        navigate(supplierReturn, { replace: true });
        return;
      }
      setNotice(access.state === "guest" ? null : { message: access.message, admin: access.state === "admin" });
      setSessionCheck("done");
    });
    return () => { active = false; };
  }, [entry, isPending, userId, submitting, redirecting, navigate, supplierReturn]);

  if (isPending) return <div className="admin-loading"><div className="spinner" /><span>{entry === "admin" ? "보안 세션 확인 중…" : "로그인 상태를 확인하는 중…"}</span></div>;
  if (redirecting === "admin") return <div className="admin-loading"><div className="spinner" /><span>대시보드로 이동 중…</span></div>;
  if (redirecting === "supplier") return <div className="admin-loading"><div className="spinner" /><span>공급사 센터로 이동 중…</span></div>;
  if (entry === "admin" && session?.user && !submitting) return <Navigate to={adminReturn} replace />;
  if (entry === "supplier" && userId && sessionCheck !== "done" && !submitting) return <div className="admin-loading"><div className="spinner" /><span>로그인 상태를 확인하는 중…</span></div>;

  const current = TABS.find((item) => item.key === tab) ?? TABS[0];

  const chooseTab = (next: CenterLoginTab, focus = false) => {
    setTab(next);
    if (focus) tabRefs.current[next]?.focus();
  };
  // 탭 키보드: ←·→로 옮기고 Home·End로 처음·끝
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const order = TABS.map((item) => item.key);
    const index = order.indexOf(tab);
    const next = event.key === "ArrowRight" ? order[(index + 1) % order.length]
      : event.key === "ArrowLeft" ? order[(index + order.length - 1) % order.length]
        : event.key === "Home" ? order[0]
          : event.key === "End" ? order[order.length - 1]
            : null;
    if (!next) return;
    event.preventDefault();
    chooseTab(next, true);
  };

  const goBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate("/");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setNotice(null);
    try {
      // 다른 계정으로 로그인해 있었으면(예: 마스터로 로그인한 채 공급사 아이디로 들어오기) 먼저 나갑니다.
      if (userId) await signOutEverywhere();
      const result = await authClient.signIn.username({ username: username.trim(), password });
      if (result.error) throw new Error(loginErrorMessage(result.error));

      // 느린 휴대폰 브라우저는 토큰을 저장한 뒤에도 로그인 상태가 늦게 바뀝니다 — 새로 받아 확인한 뒤 넘어갑니다(예전 마스터 로그인과 같음).
      await refetchSession();
      const refreshed = await authClient.getSession();
      if (!refreshed.data?.user) throw new Error("로그인 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.");

      const target = await centerLoginTarget(tab);
      if (target.kind === "admin") {
        rememberLoginTab("master");
        setRedirecting("admin");
        // 운영 홈 주소를 새로 엽니다(2026-12-06 "로그인했다고 나온 뒤 1분 동안 아무 버튼도 안 눌림"). 저장이 막힌 브라우저만 화면 안에서 넘어감.
        const loginMessage = "마스터 관리자로 로그인했습니다.";
        if (openAdminAfterLogin(adminReturn, loginMessage) === "reload") return;
        toast.success(loginMessage);
        navigate(adminReturn, { replace: true });
        return;
      }
      if (target.kind === "supplier") {
        rememberLoginTab("supplier");
        setRedirecting("supplier");
        toast.success(`${target.name} 공급사 센터에 로그인했어요.`);
        navigate(supplierReturn, { replace: true });
        return;
      }
      await signOutEverywhere();
      await refetchSession();
      throw new Error(target.message);
    } catch (failure) {
      setRedirecting(null);
      toast.error(failure instanceof Error ? failure.message : "로그인하지 못했어요.");
    } finally {
      setSubmitting(false);
    }
  };

  const signOutNow = async () => {
    await signOutEverywhere();
    await refetchSession();
    setNotice(null);
    toast.success("로그아웃했어요. 다시 로그인해 주세요.");
  };

  return (
    <main className="admin-login-page center-login-page" data-tab={tab}>
      <section className="login-brand-panel">
        <Link to="/" className="public-brand" aria-label="두고푸드 공개 상품 DB">
          <img data-image-slot="brand.doogo-food.logo-white" className="doogo-logo light" src="/assets/brand/doogo-food-logo-white.png" alt="두고푸드" width="156" height="52" />
        </Link>
        <div className="cl-copy">
          <span className="login-kicker">{current.kicker}</span>
          <h1>내 상품과 정산을<br /><mark className="hero-highlight">한눈에</mark> 확인하세요.</h1>
          <p>두고푸드에 공급하는 상품의 공급가·권장 판매가, 이번 달 판매와 정산 입금일을 한 곳에서 봅니다. 상품 수정·신규 등록은 요청을 보내면 두고푸드가 확인 후 반영해요.</p>
        </div>
        <div className="login-brand-footer">
          <small>© 2026 DOOGO FOOD</small>
          <div className="login-landing-actions">
            <button type="button" onClick={goBack} aria-label="뒤로가기"><ArrowLeft size={15} aria-hidden="true" /><span className="cl-long">뒤로가기</span><span className="cl-short">뒤로</span></button>
            <Link to="/how-to/supplier" aria-label="공급사 사용방법"><span className="cl-long">공급사 사용방법</span><span className="cl-short">사용방법</span></Link>
            <Link to="/" aria-label="공개 상품 DB로 돌아가기"><span className="cl-long">공개 상품 DB로 돌아가기</span><span className="cl-short">공개 DB</span></Link>
          </div>
        </div>
      </section>
      <section className="login-form-panel">
        <form onSubmit={submit} className="login-card cl-card">
          <div className="cl-tabs" role="tablist" aria-label="로그인할 곳">
            {TABS.map((item) => {
              const selected = item.key === tab;
              const Icon = item.key === "supplier" ? Store : ShieldCheck;
              return (
                <button
                  key={item.key}
                  ref={(node) => { tabRefs.current[item.key] = node; }}
                  type="button"
                  role="tab"
                  id={`cl-tab-${item.key}`}
                  className="cl-tab"
                  aria-selected={selected}
                  aria-controls="cl-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => chooseTab(item.key)}
                  onKeyDown={onTabKey}
                >
                  <span className="cl-tab-icon" aria-hidden="true"><Icon size={17} /></span>
                  {item.label}
                </button>
              );
            })}
          </div>
          <div id="cl-panel" className="cl-panel" role="tabpanel" aria-labelledby={`cl-tab-${tab}`}>
            <p className="cl-lead">{current.lead}</p>
            {notice && (
              <div className="cl-notice" role="status">
                <CircleAlert size={17} aria-hidden="true" />
                <div>
                  <span>{notice.message}</span>
                  <div>
                    {notice.admin && <Link to="/admin/home">관리자 화면으로</Link>}
                    <button type="button" onClick={() => void signOutNow()}>로그아웃</button>
                  </div>
                </div>
              </div>
            )}
            <label htmlFor="center-username">아이디<input id="center-username" name="username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required /></label>
            <label htmlFor="center-password">비밀번호<input id="center-password" name="password" value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" required autoFocus={Boolean(joinedUsername)} /></label>
            <button type="submit" className="cl-submit" disabled={submitting}>{submitting ? "확인 중…" : "로그인"}</button>
            <p className="cl-help">{current.help}</p>
          </div>
        </form>
      </section>
    </main>
  );
}
