"use client";

import Link from "next/link";
import { useActionState } from "react";
import { forgotPasswordAction } from "../account-actions";

export default function ForgotForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, null);
  if (state?.ok) {
    return (
      <div className="lg-done" role="status">
        <p className="ok">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
          메일을 확인해 주세요
        </p>
        <p className="t">{state.message}</p>
        <p className="t sub">메일이 오지 않으면 몇 분 뒤 다시 요청하거나, 사이트 관리 담당자에게 문의해 주세요.</p>
        <Link href="/admin/login" className="lg-btn as-link">
          로그인 화면으로
        </Link>
      </div>
    );
  }
  return (
    <form action={action} className="lg-form">
      <label className="lg-f">
        <span>아이디 또는 이메일</span>
        <input type="text" name="identifier" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="예) admin" required autoFocus maxLength={200} />
      </label>
      {state?.message && (
        <p className="lg-err" role="alert">
          {state.message}
        </p>
      )}
      <button type="submit" className="lg-btn" disabled={pending}>
        {pending ? "확인 중…" : "재설정 링크 받기"}
      </button>
      <p className="lg-links">
        <Link href="/admin/login">← 로그인으로 돌아가기</Link>
      </p>
    </form>
  );
}
