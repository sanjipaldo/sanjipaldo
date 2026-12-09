"use client";

import Link from "next/link";
import { startTransition, useActionState } from "react";
import PasswordInput from "@/components/admin/PasswordInput";
import { resetPasswordAction } from "../account-actions";

export default function ResetForm({ token, min }: { token: string; min: number }) {
  const [state, action, pending] = useActionState(resetPasswordAction, null);
  if (state?.ok) {
    return (
      <div className="lg-done" role="status">
        <p className="ok">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
          비밀번호를 바꿨어요
        </p>
        <p className="t">{state.message}</p>
        <Link href="/admin/login" className="lg-btn as-link">
          로그인하기
        </Link>
      </div>
    );
  }
  return (
    <form
      className="lg-form"
      onSubmit={(e) => {
        // 규칙에 안 맞아도 입력한 내용이 지워지지 않도록 직접 제출
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
    >
      <input type="hidden" name="token" value={token} />
      <label className="lg-f">
        <span>새 비밀번호</span>
        <PasswordInput name="password" autoComplete="new-password" placeholder={`영문+숫자 ${min}자 이상`} minLength={min} />
      </label>
      <label className="lg-f">
        <span>새 비밀번호 확인</span>
        <PasswordInput name="confirm" autoComplete="new-password" placeholder="한 번 더 입력해 주세요" minLength={min} />
      </label>
      {state?.message && (
        <p className="lg-err" role="alert">
          {state.message}
        </p>
      )}
      <button type="submit" className="lg-btn" disabled={pending}>
        {pending ? "바꾸는 중…" : "비밀번호 바꾸기"}
      </button>
    </form>
  );
}
