"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/app/admin/actions";

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/** 서버 액션 폼: 저장 결과 메시지를 버튼 옆에 보여줘요 */
export function ActionForm({
  action,
  children,
  submitLabel = "저장",
  submitClass = "ad-btn",
  className = "ad-form",
  resetOnSuccess = false,
  extraActions,
  actionsClass = "ad-actions",
}: {
  action: Action;
  children: React.ReactNode;
  submitLabel?: string;
  submitClass?: string;
  className?: string;
  resetOnSuccess?: boolean;
  extraActions?: React.ReactNode;
  actionsClass?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  // form action 속성을 쓰면 React가 제출 뒤 입력값을 지워 버려요.
  // 실패했을 때 쓰던 내용이 남도록 직접 제출해요.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => formAction(fd));
  };
  return (
    <form ref={ref} onSubmit={onSubmit} className={className}>
      {children}
      <div className={actionsClass}>
        <button type="submit" className={submitClass} disabled={pending}>
          {pending ? "처리 중…" : submitLabel}
        </button>
        {extraActions}
        {state?.message && (
          <span className={`ad-msg ${state.ok ? "ok" : "err"}`} role="status">
            {state.message}
          </span>
        )}
      </div>
    </form>
  );
}

export function Submit({ label, className = "ad-btn" }: { label: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? "처리 중…" : label}
    </button>
  );
}

/** 삭제처럼 되돌릴 수 없는 작업: 한 번 더 묻고 실행 */
export function ConfirmForm({
  action,
  id,
  label,
  confirmText,
  className = "ad-btn danger sm",
}: {
  action: (fd: FormData) => void | Promise<void>;
  id: number;
  label: string;
  confirmText: string;
  className?: string;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(confirmText)) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <Submit label={label} className={className} />
    </form>
  );
}
