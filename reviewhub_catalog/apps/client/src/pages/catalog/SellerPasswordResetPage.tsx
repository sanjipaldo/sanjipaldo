// 셀러 회원 새 비밀번호 정하기(/account/reset#t=…, 2026-12-24 관리자 요청 "비밀번호 초기화 하는것도 있어야 할 것 같고"):
// - 로그인 창 '아이디·비밀번호 찾기'로 받은 메일의 버튼으로 들어옵니다(관리자 '비밀번호 초기화'는 2026-12-24 두 번째 요청부터 임시 비밀번호 메일 — 첫 로그인 때 새 비밀번호 창).
// - 링크 토큰은 주소 # 뒤에 있어 서버 기록에 남지 않고, 읽자마자 주소에서 지웁니다(새로 고쳐도 이 탭에서는 이어지게 sessionStorage).
// - 링크는 30분 동안 한 번만: 새 비밀번호를 정하면 그 회원의 다른 기기 로그인은 모두 끝나고, 이 기기는 바로 로그인됩니다.
// - 공개 화면 틀(PageFrame) 없이 한 장 카드(PC·휴대폰·다크). API는 lib/seller-session.ts(apiFetch)로만.
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle, CircleAlert, Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { SELLER_PASSWORD_MAX, SELLER_PASSWORD_MIN, SELLER_RESET_LINK_MINUTES, sellerPasswordProblem } from "@repo/shared/seller-account";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import { PUBLIC_TALK_URL } from "@/lib/public-menu";
import {
  SellerAuthError,
  checkSellerPasswordReset,
  completeSellerPasswordReset,
  rememberSellerId,
  sellerOpenHref
} from "@/lib/seller-session";
import "./seller-password-reset.css";

export const SELLER_RESET_TOKEN_KEY = "doogo:seller-reset-token";

/** 주소 #t= 에서 토큰을 꺼내고 주소에서는 지움(새로 고쳐도 이 탭에서는 이어지게 sessionStorage에) */
export function takeSellerResetToken(): string {
  let token = "";
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    token = hash.get("t")?.trim() ?? "";
    if (token) {
      sessionStorage.setItem(SELLER_RESET_TOKEN_KEY, token);
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    } else {
      token = sessionStorage.getItem(SELLER_RESET_TOKEN_KEY) ?? "";
    }
  } catch {
    // 저장이 막힌 브라우저: 주소의 토큰만 씀
  }
  return token;
}

function forgetResetToken() {
  try { sessionStorage.removeItem(SELLER_RESET_TOKEN_KEY); } catch { /* 저장 막힘 */ }
}

// 멈춤 화면: 링크를 더 쓸 수 없을 때(서버 코드마다 제목·안내). 그 밖의 오류(인터넷 끊김 등)는 서버·연결 문구 그대로.
type StopCode = "RESET_INVALID" | "RESET_EXPIRED" | "RESET_USED" | "BLOCKED" | "RESET_UNAVAILABLE" | "ERROR";
const STOP_TEXT: Record<Exclude<StopCode, "ERROR">, { title: string; body: string }> = {
  RESET_INVALID: {
    title: "링크를 확인할 수 없어요",
    body: "메일의 '새 비밀번호 정하기' 버튼을 다시 눌러 주세요. 주소를 복사했다면 끝까지 모두 붙여 넣었는지 확인해 주세요. 그래도 안 되면 '메일 다시 받기'로 새 링크를 받아 주세요."
  },
  RESET_EXPIRED: {
    title: "링크 시간이 지났어요",
    body: `비밀번호 재설정 링크는 받은 뒤 ${SELLER_RESET_LINK_MINUTES}분 동안만 쓸 수 있어요. '메일 다시 받기'로 새 링크를 받아 주세요.`
  },
  RESET_USED: {
    title: "이미 쓴 링크예요",
    body: "이 링크를 보낸 뒤 비밀번호가 이미 바뀌었어요. 새 비밀번호로 로그인하거나, 생각나지 않으면 메일을 다시 받아 주세요."
  },
  BLOCKED: {
    title: "이용이 막힌 계정이에요",
    body: "이 계정은 비밀번호를 바꿀 수 없어요. 1:1 톡상담으로 두고푸드에 문의해 주세요."
  },
  RESET_UNAVAILABLE: {
    title: "지금은 비밀번호를 바꿀 수 없어요",
    body: "잠시 뒤 다시 시도해 주세요. 급하면 1:1 톡상담으로 알려 주세요."
  }
};
// 서버가 이 코드로 답하면 링크 자체를 더 쓸 수 없음 → 멈춤 화면
const LINK_STOP_CODES = new Set<string>(Object.keys(STOP_TEXT));

type Stop = { code: StopCode; message: string };

function stopOf(failure: unknown): Stop {
  if (failure instanceof SellerAuthError && failure.code && LINK_STOP_CODES.has(failure.code)) {
    return { code: failure.code as StopCode, message: failure.message };
  }
  return { code: "ERROR", message: failure instanceof Error && failure.message ? failure.message : "잠시 뒤 다시 시도해 주세요." };
}

const seoulTime = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" }).format(date);
};

function Rule({ ok, text }: { ok: boolean; text: string }) {
  return <li className={ok ? "is-ok" : ""}>{ok ? <CheckCircle2 size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}{text}</li>;
}

export function SellerPasswordResetPage() {
  const logoSrc = useBrandLogoSrc();
  const [token] = useState(takeSellerResetToken);
  const [link, setLink] = useState<{ username: string; expiresAt: string } | null>(null);
  const [stop, setStop] = useState<Stop | null>(token ? null : { code: "RESET_INVALID", message: "" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    document.title = "새 비밀번호 정하기 · 두고푸드";
    if (!token) return;
    let active = true;
    void checkSellerPasswordReset(token)
      .then((view) => { if (active) setLink(view); })
      .catch((failure) => {
        if (!active) return;
        const next = stopOf(failure);
        if (next.code !== "ERROR") forgetResetToken();
        setStop(next);
      });
    return () => { active = false; };
  }, [token]);

  const username = link?.username ?? "";
  const checks = useMemo(() => ({
    length: password.length >= SELLER_PASSWORD_MIN && password.length <= SELLER_PASSWORD_MAX && !/\s/.test(password),
    mix: [/[a-zA-Z]/, /\d/, /[^a-zA-Z\d]/].filter((pattern) => pattern.test(password)).length >= 2,
    noId: password.length > 0 && (!username || !password.toLowerCase().includes(username)),
    same: password.length > 0 && password === confirm
  }), [password, confirm, username]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !link) return;
    const problem = sellerPasswordProblem(password, username) ?? (password !== confirm ? "새 비밀번호가 서로 달라요. 확인 칸을 다시 써 주세요." : null);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await completeSellerPasswordReset(token, password);
      forgetResetToken();
      rememberSellerId(username);
      setDone(username);
    } catch (failure) {
      if (failure instanceof SellerAuthError && failure.code && LINK_STOP_CODES.has(failure.code)) {
        forgetResetToken();
        setStop(stopOf(failure));
      } else {
        setError(failure instanceof Error && failure.message ? failure.message : "비밀번호를 바꾸지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      }
    } finally {
      setBusy(false);
    }
  };

  const body = () => {
    if (done !== null) {
      return (
        <div className="spr-done" role="status">
          <span className="spr-icon" aria-hidden="true"><ShieldCheck size={28} /></span>
          <h1>새 비밀번호로 바꿨어요</h1>
          <p>아이디 <b className="spr-username">{done}</b>의 비밀번호를 바꿨어요.</p>
          <p className="spr-note">이 기기는 바로 로그인됐어요. 다른 기기에서는 새 비밀번호로 다시 로그인해 주세요.</p>
          {/* 새로 고쳐 들어가야 위 줄·가격이 회원 상태로 바로 바뀝니다 */}
          <a className="spr-primary" href="/">두고푸드 DB센터로 가기</a>
        </div>
      );
    }
    if (stop) {
      const used = stop.code === "RESET_USED";
      return (
        <div className="spr-stop" role="alert">
          <span className="spr-icon is-stop" aria-hidden="true">{used ? <KeyRound size={26} /> : <CircleAlert size={26} />}</span>
          <h1>{stop.code === "ERROR" ? "링크를 확인하지 못했어요" : STOP_TEXT[stop.code].title}</h1>
          <p>{stop.code === "ERROR" ? stop.message : STOP_TEXT[stop.code].body}</p>
          <div className="spr-actions">
            {stop.code === "ERROR"
              ? <button type="button" className="spr-primary" onClick={() => window.location.reload()}>다시 시도</button>
              : stop.code === "BLOCKED" || stop.code === "RESET_UNAVAILABLE"
                ? <a className="spr-primary" href={PUBLIC_TALK_URL} target="_blank" rel="noreferrer">1:1 톡상담</a>
                : used
                  ? <a className="spr-primary" href={sellerOpenHref("login")}>로그인하러 가기</a>
                  : <a className="spr-primary" href={sellerOpenHref("find")}>메일 다시 받기</a>}
            {used && <a className="spr-secondary" href={sellerOpenHref("find")}>메일 다시 받기</a>}
            <a className="spr-secondary" href="/">두고푸드 DB센터로</a>
          </div>
        </div>
      );
    }
    if (!link) return <div className="spr-loading" role="status"><div className="spinner" /><span>링크를 확인하는 중…</span></div>;
    const until = seoulTime(link.expiresAt);
    return (
      <>
        <div className="spr-hero">
          <span className="spr-icon" aria-hidden="true"><KeyRound size={26} /></span>
          <h1>새 비밀번호 정하기</h1>
          <p>아이디 <b className="spr-username">{username}</b>의 비밀번호를 새로 정해 주세요.</p>
        </div>
        <form className="spr-form" onSubmit={(event) => void submit(event)} noValidate>
          {/* 비밀번호 관리자가 어느 아이디의 비밀번호인지 알게(화면에는 보이지 않음) */}
          <input className="spr-hidden-id" type="text" name="username" value={username} autoComplete="username" readOnly tabIndex={-1} aria-hidden="true" />
          <div className="spr-field">
            <label htmlFor="spr-password">새 비밀번호</label>
            <span className="spr-password">
              <input
                id="spr-password"
                name="new-password"
                type={show ? "text" : "password"}
                value={password}
                onChange={(event) => { setPassword(event.target.value); setError(""); }}
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={SELLER_PASSWORD_MAX}
                placeholder={`${SELLER_PASSWORD_MIN}자 이상`}
                aria-describedby="spr-rules"
                autoFocus
              />
              <button type="button" onClick={() => setShow((value) => !value)} aria-label={show ? "비밀번호 숨기기" : "비밀번호 보기"} aria-pressed={show}>
                {show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </span>
          </div>
          <div className="spr-field">
            <label htmlFor="spr-confirm">새 비밀번호 확인</label>
            <input
              id="spr-confirm"
              name="confirm-password"
              type={show ? "text" : "password"}
              value={confirm}
              onChange={(event) => { setConfirm(event.target.value); setError(""); }}
              autoComplete="new-password"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={SELLER_PASSWORD_MAX}
              placeholder="한 번 더 써 주세요"
            />
          </div>
          <ul className="spr-rules" id="spr-rules" aria-label="확인할 것">
            <Rule ok={checks.length} text={`${SELLER_PASSWORD_MIN}자 이상(빈칸 없이)`} />
            <Rule ok={checks.mix} text="영문·숫자·특수문자 중 두 가지" />
            <Rule ok={checks.noId} text="아이디는 넣지 않기" />
            <Rule ok={checks.same} text="확인 칸과 같아요" />
          </ul>
          {error && <p className="spr-error" role="alert">{error}</p>}
          <button type="submit" className="spr-primary" disabled={busy}>{busy ? "바꾸는 중…" : "새 비밀번호로 바꾸기"}</button>
          <p className="spr-foot">
            {until ? `이 링크는 ${until}까지 한 번만 쓸 수 있어요. ` : "이 링크는 한 번만 쓸 수 있어요. "}
            바꾸면 다른 기기의 로그인은 모두 끝나요.
          </p>
        </form>
      </>
    );
  };

  return (
    <main className="spr-page">
      <section className="spr-card">
        <header className="spr-brand">
          <a href="/" aria-label="두고푸드 DB센터 처음 화면"><img src={logoSrc} alt="두고푸드" /></a>
          <span>회원 비밀번호</span>
        </header>
        {body()}
      </section>
      <p className="spr-help">
        도움이 필요하면 <a href={PUBLIC_TALK_URL} target="_blank" rel="noreferrer">1:1 톡상담</a>으로 알려 주세요.
      </p>
    </main>
  );
}
