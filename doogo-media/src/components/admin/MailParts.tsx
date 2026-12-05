import { all } from "@/lib/db";
import { sendReply } from "@/app/admin/actions";
import { ActionForm } from "./Forms";
import { MAIL_KIND, MAIL_STATUS, kst } from "@/lib/admin-shared";

type Msg = { id: number; kind: string; to_email: string; subject: string; body: string; status: string; error: string | null; created_at: string };

/** 이 예약·문의로 오간 메일 기록 */
export async function MailLog({ target, id }: { target: "inquiry" | "booking"; id: number }) {
  const rows = await all<Msg>("SELECT * FROM messages WHERE target_type = ? AND target_id = ? ORDER BY id DESC", [target, id]);
  return (
    <section className="ad-card">
      <h2>메일 기록</h2>
      {rows.length === 0 ? (
        <p className="ad-empty" style={{ padding: "10px 0" }}>
          아직 보낸 메일이 없어요.
        </p>
      ) : (
        <ul className="ad-mails">
          {rows.map((m) => (
            <li key={m.id}>
              <div className="top">
                <span className={`bdg ${m.status}`}>{MAIL_STATUS[m.status] || m.status}</span>
                <b>{MAIL_KIND[m.kind] || m.kind}</b>
                <span>→ {m.to_email || "(받는 주소 없음)"}</span>
                <span style={{ marginLeft: "auto" }}>{kst(m.created_at)}</span>
              </div>
              {m.error && m.status !== "sent" && <div className={`merr ${m.status}`}>{m.error}</div>}
              <details>
                <summary>{m.subject}</summary>
                <pre>{m.body}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 고객에게 메일로 답변 보내기 */
export function ReplyBox({
  target,
  id,
  to,
  defaultSubject,
  defaultBody,
  smtpReady,
  showMarkReplied,
}: {
  target: "inquiry" | "booking";
  id: number;
  to: string;
  defaultSubject: string;
  defaultBody: string;
  smtpReady: boolean;
  showMarkReplied?: boolean;
}) {
  return (
    <section className="ad-card" id="reply">
      <h2>메일로 답변하기</h2>
      <p className="sub">
        받는 사람: <b>{to}</b>
        {!smtpReady && " · 지금은 메일 설정(SMTP)이 없어 실제로 발송되지 않고 기록만 남아요."}
      </p>
      <ActionForm action={sendReply} submitLabel="답변 메일 보내기" submitClass="ad-btn accent" resetOnSuccess>
        <input type="hidden" name="target" value={target} />
        <input type="hidden" name="id" value={id} />
        <label className="ad-f">
          제목
          <input type="text" name="subject" defaultValue={defaultSubject} required maxLength={200} />
        </label>
        <label className="ad-f">
          내용
          <textarea name="body" defaultValue={defaultBody} required rows={10} style={{ minHeight: 220 }} />
          <span className="help">빈 줄로 문단이 나뉘어요. 고객이 이 메일에 답장하면 알림 받는 주소로 돌아와요.</span>
        </label>
        {showMarkReplied && (
          <label className="ad-check">
            <input type="checkbox" name="markReplied" value="1" defaultChecked /> 보내고 나서 ‘답변 완료’로 바꾸기
          </label>
        )}
      </ActionForm>
    </section>
  );
}
