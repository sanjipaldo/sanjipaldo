"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { cancelEmailCodeAction, confirmEmailCodeAction, removeRecoveryEmailAction, sendEmailCodeAction } from "../../account-actions";
import { Submit } from "@/components/admin/Forms";

/** 비밀번호 찾기 이메일: 인증번호 6자리로 확인한 주소만 등록돼요 */
export default function EmailVerify({
  current,
  verifiedAt,
  pending,
  fallback,
  smtpReady,
  codeMinutes,
}: {
  current: string;
  verifiedAt: string;
  pending: string;
  fallback: string;
  smtpReady: boolean;
  codeMinutes: number;
}) {
  const [sendState, sendAction, sending] = useActionState(sendEmailCodeAction, null);
  const [codeState, codeAction, checking] = useActionState(confirmEmailCodeAction, null);
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (sendState?.message) setMsg({ ok: Boolean(sendState.ok), text: sendState.message });
  }, [sendState]);
  useEffect(() => {
    if (codeState?.message) setMsg({ ok: Boolean(codeState.ok), text: codeState.message });
  }, [codeState]);
  // 인증을 마치면 입력 칸을 닫아요
  useEffect(() => setEditing(false), [current]);

  // 틀려도 입력한 내용이 지워지지 않도록 직접 제출
  const keep = (fn: (fd: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => fn(fd));
  };

  const codeStep = Boolean(pending);
  const showEmailForm = !codeStep && (!current || editing);

  return (
    <div className="ac-email">
      {current ? (
        <div className="ac-mail-now">
          <span className="ac-ok">인증됨</span>
          <b>{current}</b>
          {verifiedAt && <small>{verifiedAt} 인증</small>}
        </div>
      ) : (
        <div className="ad-alert" style={{ margin: 0 }}>
          아직 등록한 이메일이 없어요.{" "}
          {fallback ? (
            <>
              지금은 관리자 알림 주소 <b>{fallback}</b>(으)로 재설정 메일이 가요.
            </>
          ) : (
            <b>재설정 메일을 받을 주소가 없으니 꼭 등록해 주세요.</b>
          )}
        </div>
      )}

      {!smtpReady && <p className="ac-help">메일 발송(SMTP)이 설정되지 않아 인증 메일을 보낼 수 없어요. 사이트 설정 › 메일 발송 설정을 먼저 확인해 주세요.</p>}

      {current && !editing && !codeStep && (
        <div className="ad-actions">
          <button type="button" className="ad-btn ghost sm" onClick={() => setEditing(true)}>
            다른 이메일로 바꾸기
          </button>
          <form
            action={removeRecoveryEmailAction}
            onSubmit={(e) => {
              if (!window.confirm("비밀번호 찾기 이메일 등록을 해제할까요?")) e.preventDefault();
            }}
          >
            <Submit label="등록 해제" className="ad-btn danger sm" />
          </form>
        </div>
      )}

      {showEmailForm && (
        <form className="ad-form" onSubmit={keep(sendAction)}>
          <label className="ad-f">
            {current ? "새 이메일" : "이메일"}
            <span className="ac-inline">
              <input type="email" name="email" required maxLength={200} placeholder="name@example.com" autoComplete="email" />
              <button type="submit" className="ad-btn" disabled={sending || !smtpReady}>
                {sending ? "보내는 중…" : "인증번호 받기"}
              </button>
            </span>
            <span className="help">입력한 주소로 인증번호 6자리를 보내요. 확인을 마치면 이 주소로 비밀번호 재설정 메일이 가요.</span>
          </label>
          {current && (
            <div>
              <button type="button" className="ac-link" onClick={() => setEditing(false)}>
                취소
              </button>
            </div>
          )}
        </form>
      )}

      {codeStep && (
        <div className="ac-code">
          <p className="ac-help">
            <b>{pending}</b> (으)로 보낸 인증번호 6자리를 입력해 주세요. ({codeMinutes}분 유효)
          </p>
          <form className="ac-inline" onSubmit={keep(codeAction)}>
            <input
              type="text"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              placeholder="000000"
              className="ac-code-in"
              aria-label="인증번호 6자리"
            />
            <button type="submit" className="ad-btn accent" disabled={checking}>
              {checking ? "확인 중…" : "확인"}
            </button>
          </form>
          <div className="ac-sub-actions">
            <form action={sendAction}>
              <input type="hidden" name="email" value={pending} />
              <button type="submit" className="ac-link" disabled={sending}>
                {sending ? "보내는 중…" : "인증번호 다시 받기"}
              </button>
            </form>
            <form action={cancelEmailCodeAction}>
              <button type="submit" className="ac-link">
                취소
              </button>
            </form>
          </div>
        </div>
      )}

      {msg && (
        <p className={`ad-msg ${msg.ok ? "ok" : "err"}`} role="status">
          {msg.text}
        </p>
      )}
    </div>
  );
}
