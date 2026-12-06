"use client";

import { startTransition, useActionState, useState } from "react";
import { loginAction } from "../actions";

export default function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, null);
  const [show, setShow] = useState(false);
  return (
    <form
      className="lg-form"
      onSubmit={(e) => {
        // 비밀번호가 틀려도 아이디는 그대로 남도록 직접 제출
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
    >
      <label className="lg-f">
        <span>아이디</span>
        <input type="text" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="아이디를 입력해 주세요" required autoFocus />
      </label>
      <label className="lg-f">
        <span>비밀번호</span>
        <span className="pw">
          <input
            type={show ? "text" : "password"}
            name="password"
            autoComplete="current-password"
            placeholder="비밀번호를 입력해 주세요"
            required
          />
          <button type="button" className="eye" onClick={() => setShow((v) => !v)} aria-label={show ? "비밀번호 숨기기" : "비밀번호 보기"}>
            {show ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 3l18 18" />
                <path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2.5 12 2.5 12s3.5 7 9.5 7a9.7 9.7 0 0 0 5-1.4" />
                <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            )}
          </button>
        </span>
      </label>
      {state?.message && (
        <p className="lg-err" role="alert">
          {state.message}
        </p>
      )}
      <button type="submit" className="lg-btn" disabled={pending}>
        {pending ? "확인 중…" : "로그인"}
      </button>
    </form>
  );
}
