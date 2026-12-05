import Link from "next/link";
import { notFound } from "next/navigation";
import { all, one } from "@/lib/db";
import { mailConfig } from "@/lib/mail";
import type { BookingRow } from "@/lib/notify";
import { deleteBooking, saveBookingMemo, updateBookingStatus } from "../../../actions";
import { ActionForm, ConfirmForm } from "@/components/admin/Forms";
import { MailLog, ReplyBox } from "@/components/admin/MailParts";
import { BLOCK_KIND, BLOCK_TEAM, BOOKING_STATUS, dayLabel, kst, telHref } from "@/lib/admin-shared";

export const metadata = { title: "예약 상세" };

type Blk = { id: number; date: string; kind: string; team: string; start_time: string | null; end_time: string | null; note: string | null; booking_id: number | null };

export default async function BookingDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id: idStr } = await params;
  const id = Number(idStr);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const b = await one<BookingRow>("SELECT * FROM bookings WHERE id = ?", [id]);
  if (!b) notFound();
  const sameDay = await all<Blk>("SELECT * FROM schedule_blocks WHERE date = ? AND (booking_id IS NULL OR booking_id != ?) ORDER BY start_time", [b.date, id]);
  const mail = mailConfig();
  const who = b.company || b.name || "고객";

  return (
    <>
      <Link href="/admin/bookings" className="ad-back">
        ← 예약 목록
      </Link>
      <div className="ad-head">
        <div>
          <h1>
            {dayLabel(b.date)} · {who}
          </h1>
          <p>
            <span className={`bdg ${b.status}`}>{BOOKING_STATUS[b.status] || b.status}</span> &nbsp;접수 {kst(b.created_at, true)}
          </p>
        </div>
        <ConfirmForm action={deleteBooking} id={b.id} label="예약 삭제" confirmText="이 예약을 삭제할까요? 일정표와 메일 기록도 함께 지워져요." />
      </div>

      <div className="ad-grid2">
        <div>
          <section className="ad-card">
            <h2>예약 내용</h2>
            <dl className="ad-dl">
              <dt>희망 날짜</dt>
              <dd>
                <b>{dayLabel(b.date)}</b> ({b.date})
              </dd>
              <dt>촬영</dt>
              <dd>{b.team}</dd>
              <dt>길이</dt>
              <dd>{b.duration}</dd>
              <dt>시간</dt>
              <dd>{b.start_time ? `${b.start_time}${b.end_time ? ` ~ ${b.end_time}` : ""}` : "협의 전"}</dd>
              <dt>업체명</dt>
              <dd>{b.company || "-"}</dd>
              <dt>담당자</dt>
              <dd>{b.name || "-"}</dd>
              <dt>연락처</dt>
              <dd>{b.phone ? <a href={telHref(b.phone)}>{b.phone}</a> : "-"}</dd>
              <dt>이메일</dt>
              <dd>
                <a href={`mailto:${b.email}`}>{b.email}</a>
              </dd>
              <dt>요청 사항</dt>
              <dd>{b.memo || "-"}</dd>
            </dl>
          </section>

          <ReplyBox
            target="booking"
            id={b.id}
            to={b.email}
            smtpReady={mail.smtpReady}
            defaultSubject={`[두고미디어] ${dayLabel(b.date)} 촬영 예약 관련 안내드려요`}
            defaultBody={`${who}님, 안녕하세요. 두고미디어 촬영팀입니다.\n\n요청해 주신 ${dayLabel(b.date)} ${b.team || ""} 촬영 건으로 연락드려요.\n\n\n감사합니다.\n두고미디어 촬영팀 드림`}
          />
          <MailLog target="booking" id={b.id} />
        </div>

        <div>
          <section className="ad-card">
            <h2>예약 처리</h2>
            <p className="sub">확정·가예약으로 바꾸면 촬영 일정표에 바로 표시되고, 취소하면 일정표에서 빠져요.</p>
            <ActionForm action={updateBookingStatus} submitLabel="저장하기" submitClass="ad-btn accent">
              <input type="hidden" name="id" value={b.id} />
              <label className="ad-f">
                상태
                <select name="status" defaultValue={b.status}>
                  {Object.entries(BOOKING_STATUS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <div className="ad-row">
                <label className="ad-f">
                  촬영 날짜
                  <input type="date" name="date" defaultValue={b.date} required />
                </label>
                <label className="ad-f">
                  촬영 팀
                  <select name="team" defaultValue={b.team || "사진"}>
                    <option value="사진">사진</option>
                    <option value="영상">영상</option>
                    <option value="사진+영상">사진+영상</option>
                  </select>
                </label>
              </div>
              <div className="ad-row">
                <label className="ad-f">
                  시작
                  <input type="time" name="start_time" defaultValue={b.start_time || ""} />
                </label>
                <label className="ad-f">
                  종료
                  <input type="time" name="end_time" defaultValue={b.end_time || ""} />
                </label>
              </div>
              <label className="ad-check">
                <input type="checkbox" name="notify" value="1" defaultChecked={b.status === "requested"} /> 확정·가예약·취소 안내 메일을 고객에게 보내기
              </label>
              <label className="ad-f">
                안내 메일에 덧붙일 말 (선택)
                <textarea name="message" rows={3} placeholder="예: 촬영 당일 10시까지 스튜디오로 와 주세요. 주차는 건물 지하 2층이에요." />
              </label>
            </ActionForm>
          </section>

          <section className="ad-card">
            <h2>같은 날 다른 일정</h2>
            {sameDay.length === 0 ? (
              <p className="ad-empty" style={{ padding: "8px 0" }}>
                이 날은 다른 일정이 없어요.
              </p>
            ) : (
              <ul className="ad-blocks">
                {sameDay.map((s) => (
                  <li key={s.id}>
                    <span className="d">{BLOCK_KIND[s.kind] || s.kind}</span>
                    <span className="t">
                      {BLOCK_TEAM[s.team] || s.team} {s.start_time ? `· ${s.start_time}${s.end_time ? `~${s.end_time}` : ""}` : ""}
                      {s.note && <small>{s.note}</small>}
                    </span>
                    {s.booking_id && (
                      <Link href={`/admin/bookings/${s.booking_id}`} className="ad-btn ghost sm">
                        예약 보기
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ad-card">
            <h2>내부 메모</h2>
            <ActionForm action={saveBookingMemo} submitLabel="메모 저장" submitClass="ad-btn ghost">
              <input type="hidden" name="id" value={b.id} />
              <label className="ad-f">
                <span className="sr-only">메모</span>
                <textarea name="admin_memo" defaultValue={b.admin_memo || ""} rows={5} placeholder="고객에게 보이지 않아요. 통화 내용, 예약금 입금 여부 등을 적어 두세요." />
              </label>
            </ActionForm>
          </section>
        </div>
      </div>
    </>
  );
}
