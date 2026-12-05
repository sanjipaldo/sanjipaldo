import Link from "next/link";
import { getMonthView, todayKST } from "@/lib/calendar";
import ScheduleAdmin from "@/components/admin/ScheduleAdmin";

export const metadata = { title: "촬영 일정" };

export default async function AdminSchedule({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [ty, tm] = todayKST().split("-").map(Number);
  let year = Number(sp.y) || ty;
  let month = Number(sp.m) || tm;
  if (month < 1 || month > 12 || year < 2020 || year > 2100) {
    year = ty;
    month = tm;
  }
  const view = await getMonthView(year, month);
  const prev = month === 1 ? { y: year - 1, m: 12 } : { y: year, m: month - 1 };
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };

  return (
    <>
      <div className="ad-head">
        <div>
          <h1>촬영 일정</h1>
          <p>여기 등록한 일정이 고객용 촬영 일정표에 그대로 보여요. 고객 화면에는 메모가 보이지 않아요.</p>
        </div>
        <Link href="/schedule" target="_blank" className="ad-btn ghost sm">
          고객 화면 보기 ↗
        </Link>
      </div>
      <ScheduleAdmin
        view={view}
        today={todayKST()}
        prevHref={`/admin/schedule?y=${prev.y}&m=${prev.m}`}
        nextHref={`/admin/schedule?y=${next.y}&m=${next.m}`}
        todayHref="/admin/schedule"
      />
    </>
  );
}
