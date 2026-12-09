import { CODE_MINUTES, PASSWORD_MIN, RESET_MINUTES, getAccount, requireAdmin } from "@/lib/auth";
import { recoveryAddress } from "@/lib/admin-account";
import { mailConfig } from "@/lib/mail";
import { ActionForm } from "@/components/admin/Forms";
import PasswordInput from "@/components/admin/PasswordInput";
import { changePasswordAction, logoutOthersAction, saveProfileAction, sendResetLinkAction } from "../../account-actions";
import EmailVerify from "./EmailVerify";

export const metadata = { title: "내 계정" };

/** SQLite datetime('now')(UTC) → 한국 시간 */
function ko(v: string | null, withTime = true): string {
  if (!v) return "";
  const d = new Date(`${v.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return v;
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", ...(withTime ? { timeStyle: "short" as const } : {}) }).format(d);
}

export default async function AccountPage() {
  await requireAdmin();
  const acc = await getAccount();
  const mail = mailConfig();
  const rec = recoveryAddress(acc);
  const pendingActive = Boolean(acc.pendingEmail && acc.pendingExpiresAt && acc.pendingExpiresAt > Date.now());
  const display = acc.name || acc.username;

  return (
    <>
      <div className="ad-head">
        <div>
          <h1>내 계정</h1>
          <p>마스터 관리자 계정의 개인정보와 비밀번호, 비밀번호 찾기 이메일을 관리해요.</p>
        </div>
      </div>

      <section className="ad-card ac-top">
        <span className="av" aria-hidden="true">
          {display.slice(0, 1).toUpperCase()}
        </span>
        <div className="t">
          <p className="nm">
            <b>{display}</b>
            <span className="ac-badge">MASTER</span>
          </p>
          <p className="meta">
            아이디 <b>{acc.username}</b>
            <span aria-hidden="true">·</span>
            비밀번호 {acc.passwordChangedAt ? `${ko(acc.passwordChangedAt)} 변경` : "처음 설정 그대로"}
            <span aria-hidden="true">·</span>
            찾기 이메일 {acc.email ? "인증됨" : rec.to ? "알림 주소 사용 중" : "없음"}
          </p>
        </div>
      </section>

      <div className="ad-grid2">
        <div>
          <section className="ad-card" id="profile">
            <h2>기본 정보</h2>
            <p className="sub">관리자 화면과 안내 메일에 표시되는 정보예요. 회원가입 없이 이 마스터 계정 하나로만 관리해요.</p>
            <ActionForm action={saveProfileAction} submitLabel="정보 저장" submitClass="ad-btn accent">
              <label className="ad-f">
                아이디
                <input type="text" value={acc.username} readOnly disabled />
                <span className="help">로그인 아이디는 바꿀 수 없어요.</span>
              </label>
              <div className="ad-row">
                <label className="ad-f">
                  이름
                  <input type="text" name="name" defaultValue={acc.name} maxLength={40} placeholder="예) 홍길동" autoComplete="name" />
                </label>
                <label className="ad-f">
                  휴대폰 번호
                  <input type="tel" name="phone" defaultValue={acc.phone} maxLength={20} placeholder="010-1234-5678" inputMode="tel" autoComplete="tel" />
                </label>
              </div>
            </ActionForm>
          </section>

          <section className="ad-card" id="password">
            <h2>비밀번호 변경</h2>
            <p className="sub">
              영문과 숫자를 섞어 {PASSWORD_MIN}자 이상으로 정해 주세요. 바꾸면 다른 기기에서는 자동으로 로그아웃되고, 비밀번호 찾기 이메일로 변경 알림이 가요.
            </p>
            {!acc.hasStoredPassword && (
              <div className="ad-alert" style={{ marginTop: -2 }}>
                지금은 서버에 처음 설정한 비밀번호로 로그인하고 있어요. 여기서 바꾸면 그다음부터는 <b>새 비밀번호</b>로만 로그인해요.
              </div>
            )}
            <ActionForm action={changePasswordAction} submitLabel="비밀번호 변경" submitClass="ad-btn accent" resetOnSuccess>
              <label className="ad-f">
                현재 비밀번호
                <PasswordInput name="current" autoComplete="current-password" placeholder="지금 쓰는 비밀번호" />
              </label>
              <label className="ad-f">
                새 비밀번호
                <PasswordInput name="password" autoComplete="new-password" placeholder={`영문+숫자 ${PASSWORD_MIN}자 이상`} minLength={PASSWORD_MIN} />
              </label>
              <label className="ad-f">
                새 비밀번호 확인
                <PasswordInput name="confirm" autoComplete="new-password" placeholder="한 번 더 입력해 주세요" minLength={PASSWORD_MIN} />
              </label>
            </ActionForm>
          </section>
        </div>

        <div>
          <section className="ad-card" id="email">
            <h2>비밀번호 찾기 이메일</h2>
            <p className="sub">비밀번호를 잊었을 때 재설정 링크를 받을 주소예요. 인증번호로 확인한 주소만 등록돼요.</p>
            <EmailVerify
              current={acc.email}
              verifiedAt={ko(acc.emailVerifiedAt, false)}
              pending={pendingActive ? acc.pendingEmail : ""}
              fallback={rec.source === "notify" ? rec.to : ""}
              smtpReady={mail.smtpReady}
              codeMinutes={CODE_MINUTES}
            />
          </section>

          <section className="ad-card" id="reset">
            <h2>비밀번호 재설정 메일</h2>
            <p className="sub">
              로그인한 상태에서도 재설정 링크를 메일로 받을 수 있어요. 링크는 {RESET_MINUTES}분 동안 한 번만 쓸 수 있고, 로그인 화면의 ‘비밀번호를 잊으셨나요?’와 같은
              메일이 가요.
            </p>
            <ActionForm action={sendResetLinkAction} submitLabel="재설정 링크 보내기" submitClass="ad-btn ghost">
              <p className="ac-help" style={{ margin: 0 }}>
                받는 주소: <b>{rec.to || "없음 (먼저 이메일을 등록해 주세요)"}</b>
              </p>
            </ActionForm>
          </section>

          <section className="ad-card" id="sessions">
            <h2>로그인 기기</h2>
            <p className="sub">다른 PC나 휴대폰에 로그인된 상태가 걱정되면 한 번에 해제할 수 있어요. 지금 쓰는 이 기기는 그대로 유지돼요.</p>
            <ActionForm action={logoutOthersAction} submitLabel="다른 기기 모두 로그아웃" submitClass="ad-btn ghost">
              <p className="ac-help" style={{ margin: 0 }}>
                로그인은 12시간 동안 유지돼요.
              </p>
            </ActionForm>
          </section>
        </div>
      </div>
    </>
  );
}
