// 공급사 아이디·비밀번호 만들기(/supplier/join#t=…, 2026-12-17 관리자 요청 "승인하면 공급사 메일로 입점 축하 +
// 원하는 아이디·비밀번호를 직접 적게, 그 값이 그대로 공급사 센터 로그인 계정"):
// - 입점 축하 메일의 버튼으로 들어옵니다. 링크 토큰은 주소 # 뒤에 있어 서버 기록에 남지 않고, 읽자마자 주소에서 지웁니다(이 탭에만 기억).
// - 만들면 바로 로그인해 공급사 센터로 → 입점 정보 창(사업자등록증·통장 사본 등) → 사용법 둘러보기.
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, Circle, Eye, EyeOff, KeyRound, Mail, PartyPopper, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  SUPPLIER_JOIN_PASSWORD_MIN,
  joinPasswordProblem,
  joinUsernameProblem,
  type SupplierJoinView
} from "@repo/shared/supplier-onboarding";
import { apiFetch } from "@/lib/api";
import { authClient } from "@/lib/auth";
import { rememberLoginTab, signOutEverywhere } from "@/lib/center-login";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import "./supplier-join.css";

const TOKEN_KEY = "doogo:supplier-join-token";

/** 주소 #t= 에서 토큰을 꺼내고 주소에서는 지움(새로 고쳐도 이 탭에서는 이어지게 sessionStorage에) */
export function takeJoinToken(): string {
  let token = "";
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    token = hash.get("t")?.trim() ?? "";
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    } else {
      token = sessionStorage.getItem(TOKEN_KEY) ?? "";
    }
  } catch {
    // 저장이 막힌 브라우저: 주소의 토큰만 씀
  }
  return token;
}

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.");
  return payload.data;
}

function untilText(iso: string) {
  const date = new Date(iso);
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

const STOP_TEXT: Record<Exclude<SupplierJoinView["status"], "ok" | "used">, { title: string; body: string }> = {
  expired: { title: "링크 기간이 지났어요", body: "아이디 만들기 링크는 14일 동안 쓸 수 있어요. 받으신 메일에 답장하시거나 두고푸드 담당자에게 다시 보내 달라고 말씀해 주세요." },
  replaced: { title: "새 링크를 보내 드렸어요", body: "더 최근에 받은 입점 축하 메일이 있어요. 가장 최근 메일의 '아이디·비밀번호 만들기' 버튼을 눌러 주세요." },
  invalid: { title: "링크를 확인할 수 없어요", body: "메일의 '아이디·비밀번호 만들기' 버튼을 다시 눌러 주세요. 주소를 복사했다면 끝까지 모두 붙여 넣었는지 확인해 주세요." },
  disabled: { title: "지금은 아이디를 만들 수 없어요", body: "잠시 후 다시 시도해 주세요. 계속 안 되면 두고푸드 담당자에게 알려 주세요." },
  stopped: { title: "거래가 멈춘 공급사예요", body: "두고푸드 담당자에게 문의해 주세요." }
};

type Step = 1 | 2 | 3;
function JoinSteps({ current }: { current: Step }) {
  const steps: Array<[Step, string]> = [[1, "아이디 만들기"], [2, "입점 정보 등록"], [3, "사용법 둘러보기"]];
  return (
    <ol className="sjn-steps" aria-label="시작 순서">
      {steps.map(([step, label]) => (
        <li key={step} className={step < current ? "is-done" : step === current ? "is-current" : ""} aria-current={step === current ? "step" : undefined}>
          <b>{step < current ? <CheckCircle2 size={14} aria-hidden="true" /> : step}</b>{label}
        </li>
      ))}
    </ol>
  );
}

function Rule({ ok, text }: { ok: boolean; text: string }) {
  return <li className={ok ? "is-ok" : ""}>{ok ? <CheckCircle2 size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}{text}</li>;
}

export function SupplierJoinPage() {
  const navigate = useNavigate();
  const logoSrc = useBrandLogoSrc();
  const [token] = useState(takeJoinToken);
  const [join, setJoin] = useState<SupplierJoinView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ username: string; supplierName: string; signedIn: boolean } | null>(null);

  useEffect(() => {
    document.title = "공급사 아이디 만들기 · 두고푸드";
    if (!token) {
      setJoin({ status: "invalid" });
      return;
    }
    let active = true;
    void apiFetch("/supplier-join/info", { method: "POST", auth: false, silent: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })
      .then((response) => readData<{ join: SupplierJoinView }>(response))
      .then((data) => {
        if (!active) return;
        setJoin(data.join);
        if (data.join.status === "ok") setUsername(data.join.suggestion);
      })
      .catch((failure) => { if (active) setLoadError(failure instanceof Error ? failure.message : "링크를 확인하지 못했어요."); });
    return () => { active = false; };
  }, [token]);

  const cleanUsername = username.trim().toLowerCase();
  const checks = useMemo(() => ({
    username: !joinUsernameProblem(cleanUsername),
    length: password.length >= SUPPLIER_JOIN_PASSWORD_MIN,
    mix: /[A-Za-z]/.test(password) && /\d/.test(password),
    same: password.length > 0 && password === confirm
  }), [cleanUsername, password, confirm]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = joinUsernameProblem(cleanUsername) ?? joinPasswordProblem(password, cleanUsername) ?? (password !== confirm ? "비밀번호와 확인 칸이 서로 달라요." : null);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await readData<{ username: string; supplierName: string }>(await apiFetch("/supplier-join", {
        method: "POST",
        auth: false,
        silent: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, username: cleanUsername, password })
      }));
      try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* 저장 막힘 */ }
      // 바로 로그인(다른 계정으로 로그인해 있었으면 먼저 나감)
      let signedIn = false;
      try {
        await signOutEverywhere().catch(() => undefined);
        const login = await authClient.signIn.username({ username: result.username, password });
        signedIn = !login.error;
      } catch {
        signedIn = false;
      }
      rememberLoginTab("supplier");
      setDone({ ...result, signedIn });
      if (signedIn) {
        toast.success(`${result.supplierName} 공급사 센터 아이디를 만들었어요.`);
        window.setTimeout(() => navigate("/supplier/home", { replace: true }), 1400);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "아이디를 만들지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const body = () => {
    if (loadError) return <div className="sjn-stop"><h1>링크를 확인하지 못했어요</h1><p>{loadError}</p><button type="button" className="sjn-primary" onClick={() => window.location.reload()}>다시 시도</button></div>;
    if (!join) return <div className="sjn-loading"><div className="spinner" /><span>링크를 확인하는 중…</span></div>;
    if (done) {
      return (
        <div className="sjn-done" role="status">
          <span className="sjn-done-icon" aria-hidden="true"><ShieldCheck size={30} /></span>
          <h1>아이디를 만들었어요</h1>
          <p><b>{done.supplierName}</b> 공급사 센터 아이디는 <b className="sjn-username">{done.username}</b>예요.</p>
          <JoinSteps current={2} />
          {done.signedIn
            ? <p className="sjn-note">공급사 센터로 이동하는 중이에요. 처음 들어가면 입점 정보(사업자등록증·통장 사본 등)를 등록해 주세요.</p>
            : <p className="sjn-note">아래 버튼으로 로그인해 주세요. 처음 들어가면 입점 정보(사업자등록증·통장 사본 등)를 등록해 주세요.</p>}
          <Link className="sjn-primary" to={done.signedIn ? "/supplier/home" : "/supplier"} replace>{done.signedIn ? "공급사 센터로 가기" : "로그인하러 가기"}</Link>
        </div>
      );
    }
    if (join.status === "used") {
      return (
        <div className="sjn-stop">
          <span className="sjn-done-icon" aria-hidden="true"><KeyRound size={28} /></span>
          <h1>이미 아이디를 만들었어요</h1>
          <p>{join.supplierName}{join.username ? <> · 아이디 <b className="sjn-username">{join.username}</b></> : null}</p>
          <p className="sjn-note">비밀번호를 잊으셨으면 두고푸드 담당자에게 새 비밀번호를 정해 달라고 말씀해 주세요.</p>
          <Link className="sjn-primary" to="/supplier" replace>로그인하러 가기</Link>
        </div>
      );
    }
    if (join.status !== "ok") {
      const text = STOP_TEXT[join.status];
      return (
        <div className="sjn-stop">
          <h1>{text.title}</h1>
          <p>{text.body}</p>
          <a className="sjn-secondary" href="mailto:cs.doogo@gmail.com"><Mail size={15} aria-hidden="true" /> cs.doogo@gmail.com</a>
        </div>
      );
    }
    return (
      <>
        <div className="sjn-hero">
          <span className="sjn-hero-icon" aria-hidden="true"><PartyPopper size={26} /></span>
          <p className="sjn-kicker">두고푸드 입점을 축하드려요</p>
          <h1>{join.supplierName}</h1>
          <p>공급사 센터에서 쓸 <b>아이디와 비밀번호</b>를 직접 만들어 주세요. 이 아이디로 정산·주문·상품을 확인해요.</p>
        </div>
        <JoinSteps current={1} />
        <form className="sjn-form" onSubmit={(event) => void submit(event)} noValidate>
          <div className="sjn-field">
            <label htmlFor="sjn-username">아이디</label>
            <input id="sjn-username" value={username} onChange={(event) => { setUsername(event.target.value.toLowerCase()); setError(""); }} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={30} placeholder="영문 소문자·숫자 3~30자" aria-describedby="sjn-username-rule" />
            <small id="sjn-username-rule">영문 소문자·숫자·밑줄(_)·마침표(.)로 3~30자 · 로그인할 때 써요</small>
          </div>
          <div className="sjn-field">
            <label htmlFor="sjn-password">비밀번호</label>
            <span className="sjn-password">
              <input id="sjn-password" type={showPassword ? "text" : "password"} value={password} onChange={(event) => { setPassword(event.target.value); setError(""); }} autoComplete="new-password" maxLength={128} placeholder={`${SUPPLIER_JOIN_PASSWORD_MIN}자 이상, 영문과 숫자 섞기`} />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 보기"}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </span>
          </div>
          <div className="sjn-field">
            <label htmlFor="sjn-confirm">비밀번호 확인</label>
            <input id="sjn-confirm" type={showPassword ? "text" : "password"} value={confirm} onChange={(event) => { setConfirm(event.target.value); setError(""); }} autoComplete="new-password" maxLength={128} placeholder="한 번 더 써 주세요" />
          </div>
          <ul className="sjn-rules" aria-label="확인할 것">
            <Rule ok={checks.username} text="아이디 모양(영문 소문자·숫자 3~30자)" />
            <Rule ok={checks.length} text={`비밀번호 ${SUPPLIER_JOIN_PASSWORD_MIN}자 이상`} />
            <Rule ok={checks.mix} text="영문과 숫자를 함께" />
            <Rule ok={checks.same} text="비밀번호 확인이 같아요" />
          </ul>
          {error && <p className="sjn-error" role="alert">{error}</p>}
          <button type="submit" className="sjn-primary" disabled={busy}>{busy ? "만드는 중…" : "아이디 만들고 시작하기"}</button>
          <p className="sjn-foot">이 링크는 {untilText(join.expiresAt)}까지 쓸 수 있어요{join.emailHint ? ` · ${join.emailHint}로 보낸 링크예요` : ""}.</p>
        </form>
      </>
    );
  };

  return (
    <main className="sjn-page">
      <section className="sjn-card">
        <header className="sjn-brand"><img src={logoSrc} alt="두고푸드" /><span>공급사 센터</span></header>
        {body()}
      </section>
    </main>
  );
}
