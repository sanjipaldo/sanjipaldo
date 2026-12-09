import { getSettings, SETTING_FIELDS } from "@/lib/settings";
import { mailConfig } from "@/lib/mail";
import { adminConfig } from "@/lib/auth";
import { saveSettingsAction, sendTestMail } from "../../actions";
import { ActionForm } from "@/components/admin/Forms";

export const metadata = { title: "사이트 설정" };

export default async function SettingsPage() {
  const s = await getSettings();
  const mail = mailConfig();
  const admin = adminConfig();
  const missing = [
    !process.env.SMTP_HOST && "SMTP_HOST",
    !process.env.SMTP_USER && "SMTP_USER",
    !process.env.SMTP_PASS && "SMTP_PASS",
    mail.notify.length === 0 && "ADMIN_NOTIFY_EMAIL",
  ].filter(Boolean) as string[];

  return (
    <>
      <div className="ad-head">
        <div>
          <h1>사이트 설정</h1>
          <p>메인 문구, 회사 정보, 히어로 영상 같은 사이트 내용을 바꿀 수 있어요. 저장하면 바로 반영돼요.</p>
        </div>
      </div>

      <div className="ad-grid2">
        <ActionForm
          action={saveSettingsAction}
          submitLabel="설정 저장"
          submitClass="ad-btn accent"
          className="ad-form ad-settings"
          actionsClass="ad-actions ad-sticky"
        >
          {SETTING_FIELDS.map((g) => (
            <section className="ad-card" key={g.group} style={{ marginTop: 0 }}>
              <fieldset className="ad-form">
                <legend>{g.group}</legend>
                {g.fields.map((f) => (
                  <label className="ad-f" key={f.key}>
                    {f.label}
                    {f.type === "textarea" ? (
                      <textarea name={f.key} defaultValue={s[f.key]} rows={f.key === "about_body" || f.key === "client_logos" ? 6 : 3} />
                    ) : (
                      <input type="text" inputMode={f.type === "url" ? "url" : undefined} name={f.key} defaultValue={s[f.key]} />
                    )}
                    {f.help && <span className="help">{f.help}</span>}
                  </label>
                ))}
              </fieldset>
            </section>
          ))}
        </ActionForm>

        <div>
          <section className="ad-card" id="mail">
            <h2>메일 발송 설정</h2>
            {mail.smtpReady ? (
              <div className="ad-alert ok" style={{ marginBottom: 14 }}>
                메일 발송이 켜져 있어요. 보내는 주소: <b>{mail.from}</b>
              </div>
            ) : (
              <div className="ad-alert" style={{ marginBottom: 14 }}>
                아직 메일이 발송되지 않아요. 서버 환경 변수에 아래 값을 넣고 다시 배포해 주세요.
                <br />
                빠진 값: {missing.map((m) => <code key={m} style={{ marginRight: 4 }}>{m}</code>)}
              </div>
            )}
            <dl className="ad-dl">
              <dt>SMTP 서버</dt>
              <dd>{mail.host || "-"}</dd>
              <dt>보내는 주소</dt>
              <dd>{mail.from || "-"}</dd>
              <dt>알림 받는 주소</dt>
              <dd>{mail.notify.length ? mail.notify.join("\n") : "-"}</dd>
              <dt>고객 답장 주소</dt>
              <dd>{mail.replyTo || "-"}</dd>
            </dl>
            <p className="sub" style={{ marginTop: 12 }}>
              Gmail·구글 워크스페이스는 SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, 비밀번호 자리에 ‘앱 비밀번호’를 넣으면 돼요. 네이버 웍스·다음 메일도 같은 방식으로 쓸 수
              있어요.
            </p>
            <ActionForm action={sendTestMail} submitLabel="테스트 메일 보내기" submitClass="ad-btn ghost">
              <label className="ad-f">
                받을 주소
                <input type="email" name="to" defaultValue={mail.notify[0] || ""} placeholder="test@example.com" />
              </label>
            </ActionForm>
          </section>

          <section className="ad-card">
            <h2>자동 메일 흐름</h2>
            <ul className="ad-list" style={{ fontSize: 13.5 }}>
              <li>
                <span className="t" style={{ whiteSpace: "normal" }}>
                  <b>1:1 문의</b> → 고객: “촬영팀이 확인한 뒤 이 메일 주소로 답변드릴게요” / 회사: 문의 내용 알림
                </span>
              </li>
              <li>
                <span className="t" style={{ whiteSpace: "normal" }}>
                  <b>1분 견적·견적표</b> → 고객: 견적표 요약 + “촬영팀이 확인 후 맞춤 견적 회신” / 회사: 요청 내용 + 첨부파일
                </span>
              </li>
              <li>
                <span className="t" style={{ whiteSpace: "normal" }}>
                  <b>견적 계산기</b> → 고객: 계산한 항목과 합계 / 회사: 같은 내용 알림
                </span>
              </li>
              <li>
                <span className="t" style={{ whiteSpace: "normal" }}>
                  <b>촬영 예약</b> → 고객: 예약 요청 접수 확인 / 회사: 예약 알림. 확정·가예약·취소 시 안내 메일(선택)
                </span>
              </li>
            </ul>
          </section>

          <section className="ad-card">
            <h2>관리자 계정</h2>
            {admin.usingDevDefault ? (
              <div className="ad-alert" style={{ margin: 0 }}>
                지금은 개발용 기본 계정이에요. 배포할 때 <code>ADMIN_USERNAME</code> · <code>ADMIN_PASSWORD</code> · <code>AUTH_SECRET</code>(32자 이상)을 설정하세요.
              </div>
            ) : (
              <p className="sub" style={{ margin: 0 }}>
                이름·휴대폰 번호, 비밀번호 변경, 비밀번호 찾기 이메일은 <a href="/admin/account" style={{ color: "var(--ink)", fontWeight: 700, textDecoration: "underline" }}>내 계정</a>에서 관리해요.
              </p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
