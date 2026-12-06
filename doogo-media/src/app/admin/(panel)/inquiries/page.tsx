import Link from "next/link";
import { all } from "@/lib/db";
import { parseJSON } from "@/lib/db";
import type { InquiryRow } from "@/lib/notify";
import { won } from "@/lib/pricing";
import { INQUIRY_STATUS, INQUIRY_TYPE, kst } from "@/lib/admin-shared";

export const metadata = { title: "문의 관리" };

const PAGE = 30;
const TYPES = ["contact", "quote", "guide", "price"];
const STATUSES = ["new", "in_progress", "replied", "closed"];

function summary(q: InquiryRow): string {
  if (q.type === "contact") return [q.category, (q.message || "").slice(0, 60)].filter(Boolean).join(" · ");
  if (q.type === "price") return q.estimate_total ? `예상 ${won(q.estimate_total)}` : "견적 계산기";
  const services = parseJSON<string[]>(q.services, []);
  return [services.join(", "), q.scale, q.when_text].filter(Boolean).join(" · ");
}

export default async function InquiriesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const type = TYPES.includes(sp.type || "") ? sp.type! : "";
  const status = STATUSES.includes(sp.status || "") ? sp.status! : "";
  const q = (sp.q || "").trim().slice(0, 60);
  const page = Math.max(1, Number(sp.page) || 1);

  const where: string[] = [];
  const args: Array<string | number> = [];
  if (type) {
    where.push("type = ?");
    args.push(type);
  }
  if (status) {
    where.push("status = ?");
    args.push(status);
  }
  if (q) {
    where.push("(brand LIKE ? OR name LIKE ? OR email LIKE ? OR phone LIKE ? OR message LIKE ?)");
    const like = `%${q}%`;
    args.push(like, like, like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const rows = await all<InquiryRow>(`SELECT * FROM inquiries ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...args, PAGE + 1, (page - 1) * PAGE]);
  const hasMore = rows.length > PAGE;
  const list = rows.slice(0, PAGE);
  const tc = await all<{ type: string; n: number }>(`SELECT type, COUNT(*) AS n FROM inquiries ${status ? "WHERE status = ?" : ""} GROUP BY type`, status ? [status] : []);
  const typeCnt = Object.fromEntries(tc.map((c) => [c.type, c.n])) as Record<string, number>;
  const typeTotal = tc.reduce((a, c) => a + c.n, 0);
  const sc = await all<{ status: string; n: number }>(`SELECT status, COUNT(*) AS n FROM inquiries ${type ? "WHERE type = ?" : ""} GROUP BY status`, type ? [type] : []);
  const statusCnt = Object.fromEntries(sc.map((c) => [c.status, c.n])) as Record<string, number>;
  const statusTotal = sc.reduce((a, c) => a + c.n, 0);

  const href = (p: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    const merged = { type, status, q, ...p };
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "page" && Number(v) === 1)) u.set(k, String(v));
    const s = u.toString();
    return `/admin/inquiries${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <div className="ad-head">
        <div>
          <h1>문의 관리</h1>
          <p>1:1 문의, 1분 견적, 견적표 받기, 견적 계산기로 들어온 요청이에요. 접수되면 고객에게 자동 회신 메일이 나가요.</p>
        </div>
      </div>
      <div className="ad-filters">
        <nav className="ad-tabs" aria-label="종류">
          <Link href={href({ type: "", page: 1 })} className={!type ? "on" : ""}>
            전체 <span className="n">{typeTotal}</span>
          </Link>
          {TYPES.map((t) => (
            <Link key={t} href={href({ type: t, page: 1 })} className={type === t ? "on" : ""}>
              {INQUIRY_TYPE[t]} <span className="n">{typeCnt[t] || 0}</span>
            </Link>
          ))}
        </nav>
        <form className="ad-search" action="/admin/inquiries">
          {type && <input type="hidden" name="type" value={type} />}
          {status && <input type="hidden" name="status" value={status} />}
          <input type="search" name="q" defaultValue={q} placeholder="브랜드·이름·이메일 검색" aria-label="검색" />
          <button type="submit" className="ad-btn sm">
            검색
          </button>
        </form>
      </div>
      <nav className="ad-tabs" aria-label="처리 상태" style={{ marginBottom: 14 }}>
        <Link href={href({ status: "", page: 1 })} className={!status ? "on" : ""}>
          모든 상태 <span className="n">{statusTotal}</span>
        </Link>
        {STATUSES.map((s) => (
          <Link key={s} href={href({ status: s, page: 1 })} className={status === s ? "on" : ""}>
            {INQUIRY_STATUS[s]} <span className="n">{statusCnt[s] || 0}</span>
          </Link>
        ))}
      </nav>
      <section className="ad-card">
        {list.length === 0 ? (
          <p className="ad-empty">{q ? "검색 결과가 없어요." : "해당하는 문의가 없어요."}</p>
        ) : (
          <div className="ad-table-wrap">
            <table className="ad-table cards">
              <thead>
                <tr>
                  <th>종류</th>
                  <th>브랜드 / 이름</th>
                  <th>내용</th>
                  <th>이메일</th>
                  <th>상태</th>
                  <th>접수</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="c-a">
                      <span className={`bdg t-${r.type}`}>{INQUIRY_TYPE[r.type] || r.type}</span>
                    </td>
                    <td className="c-main">
                      <Link href={`/admin/inquiries/${r.id}`} className="row">
                        {r.brand || r.name || "(이름 없음)"}
                      </Link>
                      {r.brand && r.name && <div className="muted">{r.name}</div>}
                    </td>
                    <td className="muted c-sum" style={{ maxWidth: 340 }}>
                      {summary(r)}
                    </td>
                    <td className="muted c-l">{r.email}</td>
                    <td className="c-b">
                      <span className={`bdg ${r.status}`}>{INQUIRY_STATUS[r.status] || r.status}</span>
                    </td>
                    <td className="muted nowrap c-r">{kst(r.created_at)}</td>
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
            <span style={{ fontSize: 13, color: "var(--muted)" }}>{page} 페이지</span>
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
