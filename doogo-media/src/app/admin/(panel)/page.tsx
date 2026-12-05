import Link from "next/link";
import { all, one } from "@/lib/db";
import { adminConfig } from "@/lib/auth";
import { mailConfig } from "@/lib/mail";
import { addDays, freeWeekdaysNext3Weeks, todayKST } from "@/lib/calendar";
import type { BookingRow, InquiryRow } from "@/lib/notify";
import { BOOKING_STATUS, INQUIRY_STATUS, INQUIRY_TYPE, dayLabel, kst } from "@/lib/admin-shared";

export const metadata = { title: "대시보드" };

async function count(sql: string, args: Array<string | number> = []) {
  return (await one<{ n: number }>(sql, args))?.n || 0;
}

export default async function Dashboard() {
  const today = todayKST();
  const in14 = addDays(today, 14);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [requested, upcomingCount, newInq, monthInq, failedMails, freeDays] = await Promise.all([
    count("SELECT COUNT(*) AS n FROM bookings WHERE status = 'requested'"),
    count("SELECT COUNT(*) AS n FROM bookings WHERE status IN ('confirmed','tentative') AND date BETWEEN ? AND ?", [today, in14]),
    count("SELECT COUNT(*) AS n FROM inquiries WHERE status = 'new'"),
    count("SELECT COUNT(*) AS n FROM inquiries WHERE date(created_at, '+9 hours') >= ?", [monthStart]),
    count("SELECT COUNT(*) AS n FROM messages WHERE status = 'failed' AND created_at >= datetime('now', '-7 days')"),
    freeWeekdaysNext3Weeks(),
  ]);
  const [pending, upcoming, inquiries] = await Promise.all([
    all<BookingRow>("SELECT * FROM bookings WHERE status = 'requested' ORDER BY date ASC, id ASC LIMIT 8"),
    all<BookingRow>("SELECT * FROM bookings WHERE status IN ('confirmed','tentative') AND date >= ? ORDER BY date ASC, start_time ASC LIMIT 8", [today]),
    all<InquiryRow>("SELECT * FROM inquiries ORDER BY id DESC LIMIT 8"),
  ]);
  const mail = mailConfig();
  const admin = adminConfig();

  return (
    <>
      <div className="ad-head">
        <div>
          <h1>대시보드</h1>
          <p>오늘 {dayLabel(today)} · 새로 들어온 예약과 문의를 먼저 확인하세요.</p>
        </div>
        <div className="ad-actions">
          <Link href="/admin/schedule" className="ad-btn ghost sm">
            일정표 보기
          </Link>
          <Link href="/schedule" target="_blank" className="ad-btn ghost sm">
            고객용 예약 화면 ↗
          </Link>
        </div>
      </div>

      {!mail.smtpReady && (
        <div className="ad-alert">
          <b>메일 발송 설정이 아직 없어요.</b> 지금은 예약·문의가 관리자 화면에만 쌓이고, 고객 자동 회신과 관리자 알림 메일은 나가지 않아요(발송 기록만 저장).
          환경 변수 <code>SMTP_HOST</code> · <code>SMTP_USER</code> · <code>SMTP_PASS</code> · <code>ADMIN_NOTIFY_EMAIL</code>을 넣으면 바로 발송돼요.{" "}
          <Link href="/admin/settings#mail" style={{ textDecoration: "underline" }}>
            메일 설정 보기
          </Link>
        </div>
      )}
      {mail.smtpReady && mail.notify.length === 0 && (
        <div className="ad-alert">
          <b>알림 받을 이메일이 없어요.</b> <code>ADMIN_NOTIFY_EMAIL</code>에 문의 알림을 받을 주소를 넣어 주세요.
        </div>
      )}
      {failedMails > 0 && (
        <div className="ad-alert red">
          최근 7일 동안 메일 발송 실패가 <b>{failedMails}건</b> 있어요. 각 예약·문의 화면의 메일 기록에서 확인하고 직접 답변해 주세요.
        </div>
      )}
      {admin.usingDevDefault && (
        <div className="ad-alert">
          개발용 기본 계정으로 로그인했어요. 배포 전에 <code>ADMIN_USERNAME</code> · <code>ADMIN_PASSWORD</code> · <code>AUTH_SECRET</code>을 꼭 설정해 주세요.
        </div>
      )}

      <div className="ad-kpis">
        <Link href="/admin/bookings?status=requested" className={`ad-kpi${requested ? " hot" : ""}`}>
          <span className="l">확인 대기 예약</span>
          <span className="v">
            {requested}
            <small>건</small>
          </span>
          <span className="h">고객이 일정표에서 요청한 예약</span>
        </Link>
        <Link href="/admin/bookings?status=confirmed" className="ad-kpi">
          <span className="l">2주 안 촬영</span>
          <span className="v">
            {upcomingCount}
            <small>건</small>
          </span>
          <span className="h">확정·가예약 포함</span>
        </Link>
        <Link href="/admin/inquiries?status=new" className={`ad-kpi${newInq ? " hot" : ""}`}>
          <span className="l">답변 전 문의</span>
          <span className="v">
            {newInq}
            <small>건</small>
          </span>
          <span className="h">견적·1:1 문의 신규 접수</span>
        </Link>
        <Link href="/admin/schedule" className="ad-kpi">
          <span className="l">3주 안 빈 평일</span>
          <span className="v">
            {freeDays}
            <small>일</small>
          </span>
          <span className="h">이번 달 문의 {monthInq}건</span>
        </Link>
      </div>

      <div className="ad-grid2">
        <div>
          <section className="ad-card">
            <h2>
              확인 대기 중인 예약 <Link href="/admin/bookings?status=requested">전체 보기 →</Link>
            </h2>
            {pending.length === 0 ? (
              <p className="ad-empty">새 예약 요청이 없어요.</p>
            ) : (
              <ul className="ad-list">
                {pending.map((b) => (
                  <li key={b.id}>
                    <span className="d">{dayLabel(b.date)}</span>
                    <span className="t">
                      <Link href={`/admin/bookings/${b.id}`}>
                        <b>{b.company || b.name}</b> · {b.team} · {b.duration}
                      </Link>
                    </span>
                    <span className="m">{kst(b.created_at)} 접수</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="ad-card">
            <h2>
              다가오는 촬영 <Link href="/admin/schedule">일정표 →</Link>
            </h2>
            {upcoming.length === 0 ? (
              <p className="ad-empty">확정된 촬영이 없어요.</p>
            ) : (
              <ul className="ad-list">
                {upcoming.map((b) => (
                  <li key={b.id}>
                    <span className="d">{dayLabel(b.date)}</span>
                    <span className="t">
                      <Link href={`/admin/bookings/${b.id}`}>
                        <b>{b.company || b.name}</b> · {b.team}
                        {b.start_time ? ` · ${b.start_time}${b.end_time ? `~${b.end_time}` : ""}` : ""}
                      </Link>
                    </span>
                    <span className={`bdg ${b.status}`}>{BOOKING_STATUS[b.status] || b.status}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section className="ad-card">
          <h2>
            최근 문의 <Link href="/admin/inquiries">전체 보기 →</Link>
          </h2>
          {inquiries.length === 0 ? (
            <p className="ad-empty">아직 들어온 문의가 없어요.</p>
          ) : (
            <ul className="ad-list">
              {inquiries.map((q) => (
                <li key={q.id}>
                  <span className={`bdg t-${q.type}`}>{INQUIRY_TYPE[q.type] || q.type}</span>
                  <span className="t">
                    <Link href={`/admin/inquiries/${q.id}`}>
                      <b>{q.brand || q.name || q.email}</b>
                    </Link>
                    <span className="muted" style={{ display: "block", fontSize: 12.5, color: "var(--muted)" }}>
                      {kst(q.created_at)}
                    </span>
                  </span>
                  <span className={`bdg ${q.status}`}>{INQUIRY_STATUS[q.status] || q.status}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
