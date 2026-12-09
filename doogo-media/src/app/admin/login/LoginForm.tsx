"use client";

import { startTransition, useActionState } from "react";
import PasswordInput from "@/components/admin/PasswordInput";
import { loginAction } from "../actions";

export default function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, null);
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
        <PasswordInput name="password" autoComplete="current-password" placeholder="비밀번호를 입력해 주세요" />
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
