import Link from "next/link";
import { all } from "@/lib/db";
import type { BookingRow } from "@/lib/notify";
import { BOOKING_STATUS, dayLabel, kst } from "@/lib/admin-shared";

export const metadata = { title: "예약 관리" };

const PAGE = 30;
const TABS = ["requested", "tentative", "confirmed", "done", "cancelled"];

export default async function BookingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const status = TABS.includes(sp.status || "") ? sp.status! : "";
  const q = (sp.q || "").trim().slice(0, 60);
  const page = Math.max(1, Number(sp.page) || 1);

  const where: string[] = [];
  const args: Array<string | number> = [];
  if (status) {
    where.push("status = ?");
    args.push(status);
  }
  if (q) {
    where.push("(company LIKE ? OR name LIKE ? OR email LIKE ? OR phone LIKE ? OR memo LIKE ?)");
    const like = `%${q}%`;
    args.push(like, like, like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  // 요청 대기는 촬영일 가까운 순, 나머지는 최근 접수 순
  const order = status === "requested" || status === "confirmed" || status === "tentative" ? "date ASC, id ASC" : "id DESC";
  const rows = await all<BookingRow>(`SELECT * FROM bookings ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, [...args, PAGE + 1, (page - 1) * PAGE]);
  const hasMore = rows.length > PAGE;
  const list = rows.slice(0, PAGE);
  const counts = await all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM bookings GROUP BY status");
  const cnt = Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>;
  const total = counts.reduce((a, c) => a + c.n, 0);

  const href = (p: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    const merged = { status, q, ...p };
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "page" && Number(v) === 1)) u.set(k, String(v));
    const s = u.toString();
    return `/admin/bookings${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <div className="ad-head">
        <div>
          <h1>예약 관리</h1>
          <p>고객이 촬영 일정표에서 요청한 예약이에요. 확정하면 일정표에 바로 반영돼요.</p>
        </div>
      </div>
      <div className="ad-filters">
        <nav className="ad-tabs" aria-label="상태">
          <Link href={href({ status: "", page: 1 })} className={!status ? "on" : ""}>
            전체 <span className="n">{total}</span>
          </Link>
          {TABS.map((t) => (
            <Link key={t} href={href({ status: t, page: 1 })} className={status === t ? "on" : ""}>
              {BOOKING_STATUS[t]} <span className="n">{cnt[t] || 0}</span>
            </Link>
          ))}
        </nav>
        <form className="ad-search" action="/admin/bookings">
          {status && <input type="hidden" name="status" value={status} />}
          <input type="search" name="q" defaultValue={q} placeholder="업체명·이름·연락처 검색" aria-label="검색" />
          <button type="submit" className="ad-btn sm">
            검색
          </button>
        </form>
      </div>
      <section className="ad-card">
        {list.length === 0 ? (
          <p className="ad-empty">{q ? "검색 결과가 없어요." : "해당하는 예약이 없어요."}</p>
        ) : (
          <div className="ad-table-wrap">
            <table className="ad-table cards">
              <thead>
                <tr>
                  <th>촬영일</th>
                  <th>업체 / 담당자</th>
                  <th>촬영</th>
                  <th>연락처</th>
                  <th>상태</th>
                  <th>접수</th>
                </tr>
              </thead>
              <tbody>
                {list.map((b) => (
                  <tr key={b.id}>
                    <td className="nowrap c-a">
                      <b>{dayLabel(b.date)}</b>
                      {b.start_time && <div className="muted">{b.start_time}{b.end_time ? `~${b.end_time}` : ""}</div>}
                    </td>
                    <td className="c-main">
                      <Link href={`/admin/bookings/${b.id}`} className="row">
                        {b.company || "(업체명 없음)"}
                      </Link>
                      <div className="muted">{b.name}</div>
                    </td>
                    <td className="nowrap c-sum">
                      {b.team}
                      <div className="muted">{b.duration}</div>
                    </td>
                    <td className="nowrap c-l">
                      {b.phone}
                      <div className="muted">{b.email}</div>
                    </td>
                    <td className="c-b">
                      <span className={`bdg ${b.status}`}>{BOOKING_STATUS[b.status] || b.status}</span>
                    </td>
                    <td className="muted nowrap c-r">{kst(b.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(page > 1 || hasMore) && (
          <div className="ad-actions" style={{ justifyContent: "center", marginTop: 16 }}>
            {page > 1 && (
              <Link className="ad-btn ghost sm" href={href({ page: page - 1 })}>
                ← 이전
              </Link>
            )}
            <span className="muted" style={{ fontSize: 13, color: "var(--muted)" }}>
              {page} 페이지
            </span>
            {hasMore && (
              <Link className="ad-btn ghost sm" href={href({ page: page + 1 })}>
                다음 →
              </Link>
            )}
          </div>
        )}
      </section>
    </>
  );
}
