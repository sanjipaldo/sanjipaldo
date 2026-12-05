"use client";

import { startTransition, useActionState } from "react";
import { loginAction } from "../actions";

export default function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, null);
  return (
    <form
      className="ad-form"
      onSubmit={(e) => {
        // 비밀번호가 틀려도 아이디는 그대로 남도록 직접 제출
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
    >
      <label className="ad-f">
        아이디
        <input type="text" name="username" autoComplete="username" required autoFocus />
      </label>
      <label className="ad-f">
        비밀번호
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
      {state?.message && (
        <p className="ad-msg err" role="alert" style={{ margin: 0 }}>
          {state.message}
        </p>
      )}
      <button type="submit" className="ad-btn" disabled={pending}>
        {pending ? "확인 중…" : "로그인"}
      </button>
    </form>
  );
}
