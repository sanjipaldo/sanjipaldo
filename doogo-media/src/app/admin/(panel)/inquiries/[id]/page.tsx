import Link from "next/link";
import { pageLabel } from "@/lib/inquiry";
import { notFound } from "next/navigation";
import { all, one, parseJSON } from "@/lib/db";
import { mailConfig } from "@/lib/mail";
import type { InquiryRow } from "@/lib/notify";
import { type QuoteLine, won } from "@/lib/pricing";
import { deleteInquiry, saveInquiryMemo, updateInquiryStatus } from "../../../actions";
import { ActionForm, ConfirmForm } from "@/components/admin/Forms";
import { MailLog, ReplyBox } from "@/components/admin/MailParts";
import { INQUIRY_STATUS, INQUIRY_TYPE, dayLabel, kst, telHref } from "@/lib/admin-shared";

export const metadata = { title: "문의 상세" };

function fmtSize(n: number) {
  if (n > 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(n / 1024))}KB`;
}

function safeUrl(v: string | null): string | null {
  if (!v) return null;
  const s = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export default async function InquiryDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = await params;
  const id = Number(idStr);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const q = await one<InquiryRow>("SELECT * FROM inquiries WHERE id = ?", [id]);
  if (!q) notFound();
  const files = await all<{ id: number; filename: string; size: number }>("SELECT id, filename, size FROM attachments WHERE inquiry_id = ? ORDER BY id", [id]);
  const services = parseJSON<string[]>(q.services, []);
  const ref = parseJSON<{ title?: string; thumb?: string; kind?: string } | null>(q.ref_work, null);
  const lines = parseJSON<QuoteLine[]>(q.estimate_items, []);
  const link = safeUrl(q.link);
  const mail = mailConfig();
  const who = q.brand || q.name || "고객";
  const typeLabel = INQUIRY_TYPE[q.type] || q.type;

  const defaultBody =
    q.type === "contact"
      ? `${who}님, 안녕하세요. 두고미디어 촬영팀입니다.\n\n남겨 주신 문의 확인했어요.\n\n\n추가로 궁금하신 점은 이 메일에 답장 주세요.\n감사합니다.\n두고미디어 촬영팀 드림`
      : `${who}님, 안녕하세요. 두고미디어 촬영팀입니다.\n\n요청해 주신 촬영 견적을 정리해 드려요.\n\n■ 구성\n- \n\n■ 견적 (VAT 별도)\n- \n\n일정이 정해지면 촬영 일정표에서 날짜를 골라 예약 요청해 주세요.\n감사합니다.\n두고미디어 촬영팀 드림`;

  return (
    <>
      <Link href="/admin/inquiries" className="ad-back">
        ← 문의 목록
      </Link>
      <div className="ad-head">
        <div>
          <h1>
            {who} <span style={{ fontSize: 16, fontWeight: 700, color: "var(--muted)" }}>· {typeLabel}</span>
          </h1>
          <p>
            <span className={`bdg ${q.status}`}>{INQUIRY_STATUS[q.status] || q.status}</span> &nbsp;접수 {kst(q.created_at, true)}
            {q.page ? ` · ${pageLabel(q.page)}에서 접수` : ""}
          </p>
        </div>
        <ConfirmForm action={deleteInquiry} id={q.id} label="문의 삭제" confirmText="이 문의를 삭제할까요? 첨부파일과 메일 기록도 함께 지워져요." />
      </div>

      <div className="ad-grid2">
        <div>
          <section className="ad-card">
            <h2>문의 내용</h2>
            <dl className="ad-dl">
              <dt>종류</dt>
              <dd>
                <span className={`bdg t-${q.type}`}>{typeLabel}</span>
              </dd>
              {q.brand && (
                <>
                  <dt>브랜드</dt>
                  <dd>{q.brand}</dd>
                </>
              )}
              {q.name && (
                <>
                  <dt>이름</dt>
                  <dd>{q.name}</dd>
                </>
              )}
              <dt>이메일</dt>
              <dd>
                <a href={`mailto:${q.email}`}>{q.email}</a>
              </dd>
              <dt>연락처</dt>
              <dd>{q.phone ? <a href={telHref(q.phone)}>{q.phone}</a> : "-"}</dd>
              {q.category && (
                <>
                  <dt>문의 분류</dt>
                  <dd>{q.category}</dd>
                </>
              )}
              {services.length > 0 && (
                <>
                  <dt>필요한 촬영</dt>
                  <dd>
                    <span className="ad-chips">
                      {services.map((s) => (
                        <span key={s}>{s}</span>
                      ))}
                    </span>
                  </dd>
                </>
              )}
              {q.scale && (
                <>
                  <dt>규모</dt>
                  <dd>{q.scale}</dd>
                </>
              )}
              {q.when_text && (
                <>
                  <dt>희망 시기</dt>
                  <dd>{q.when_text}</dd>
                </>
              )}
              {q.preferred_date && (
                <>
                  <dt>희망 날짜</dt>
                  <dd>
                    {dayLabel(q.preferred_date)} ({q.preferred_date})
                  </dd>
                </>
              )}
              {q.link && (
                <>
                  <dt>링크</dt>
                  <dd>
                    {link ? (
                      <a href={link} target="_blank" rel="noreferrer noopener">
                        {q.link}
                      </a>
                    ) : (
                      q.link
                    )}
                  </dd>
                </>
              )}
              {ref?.title && (
                <>
                  <dt>참고한 작업</dt>
                  <dd>{ref.title}</dd>
                </>
              )}
              {q.message && (
                <>
                  <dt>내용</dt>
                  <dd>{q.message}</dd>
                </>
              )}
              <dt>마케팅 수신</dt>
              <dd>{q.consent_marketing ? "동의" : "미동의"}</dd>
            </dl>
          </section>

          {lines.length > 0 && (
            <section className="ad-card">
              <h2>고객이 계산한 견적</h2>
              <table className="ad-lines">
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}>
                      <td>
                        {l.label}
                        {l.qty ? <span style={{ color: "var(--muted)" }}> × {l.qty}{l.unit || ""}</span> : null}
                      </td>
                      <td>{won(l.amount)}</td>
                    </tr>
                  ))}
                  {q.estimate_total !== null && (
                    <tr className="sum">
                      <td>예상 합계 (VAT 별도)</td>
                      <td>{won(q.estimate_total)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          )}

          {files.length > 0 && (
            <section className="ad-card">
              <h2>첨부파일</h2>
              <ul className="ad-blocks">
                {files.map((f) => (
                  <li key={f.id}>
                    <span className="t">
                      {f.filename} <small>{fmtSize(f.size)}</small>
                    </span>
                    <a className="ad-btn ghost sm" href={`/api/admin/attachments/${f.id}`}>
                      내려받기
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <ReplyBox
            target="inquiry"
            id={q.id}
            to={q.email}
            smtpReady={mail.smtpReady}
            showMarkReplied
            defaultSubject={`[두고미디어] 문의하신 내용 답변드려요`}
            defaultBody={defaultBody}
          />
          <MailLog target="inquiry" id={q.id} />
        </div>

        <div>
          <section className="ad-card">
            <h2>처리 상태</h2>
            <ActionForm action={updateInquiryStatus} submitLabel="상태 저장" submitClass="ad-btn accent">
              <input type="hidden" name="id" value={q.id} />
              <label className="ad-f">
                <span className="sr-only">상태</span>
                <select name="status" defaultValue={q.status}>
                  {Object.entries(INQUIRY_STATUS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </ActionForm>
          </section>
          <section className="ad-card">
            <h2>바로 하기</h2>
            <div className="ad-actions">
              <a className="ad-btn ghost sm" href="#reply">
                메일 답변 쓰기
              </a>
              <a className="ad-btn ghost sm" href={`mailto:${q.email}?subject=${encodeURIComponent("[두고미디어] 문의 답변")}`}>
                내 메일 프로그램으로
              </a>
              {q.phone && (
                <a className="ad-btn ghost sm" href={telHref(q.phone)}>
                  전화 걸기
                </a>
              )}
            </div>
          </section>
          <section className="ad-card">
            <h2>내부 메모</h2>
            <ActionForm action={saveInquiryMemo} submitLabel="메모 저장" submitClass="ad-btn ghost">
              <input type="hidden" name="id" value={q.id} />
              <label className="ad-f">
                <span className="sr-only">메모</span>
                <textarea name="admin_memo" defaultValue={q.admin_memo || ""} rows={5} placeholder="고객에게 보이지 않아요." />
              </label>
            </ActionForm>
          </section>
        </div>
      </div>
    </>
  );
}
