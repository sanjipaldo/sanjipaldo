import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";
import Link from "next/link";
import { addDays, BOOKING_HORIZON_DAYS, freeWeekdaysNext3Weeks, getMonthView, monthFromOffset, todayKST } from "@/lib/calendar";
import ScheduleClient from "@/components/site/ScheduleClient";
import { QuoteButton } from "@/components/site/SiteUI";

export const metadata: Metadata = pageMeta(
  "촬영 일정 · 스튜디오 예약",
  "서울 가산 두고미디어 스튜디오의 촬영 가능 날짜를 확인하고 바로 예약 요청하세요. 사진·영상 팀 일정이 실시간으로 반영돼요.",
  "/schedule",
);

const MAX_OFFSET = 2;

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const sp = await searchParams;
  const offset = Math.max(0, Math.min(MAX_OFFSET, Number(sp.m) || 0));
  const { year, month } = monthFromOffset(offset);
  const [view, free] = await Promise.all([getMonthView(year, month), freeWeekdaysNext3Weeks()]);
  const today = todayKST();

  return (
    <>
      <section className="phead">
        <div className="wrap">
          <Link className="crumb" href="/">
            ← 홈
          </Link>
          <p className="kicker">SCHEDULE</p>
          <h1 className="h2">촬영 일정</h1>
          <p className="lead">
            촬영 예약 현황이에요. 비어 있는 날은 촬영이 가능해요. 앞으로 3주 안에 <strong>평일 {free}일</strong>이 비어 있어요.
          </p>
        </div>
      </section>
      <section className="sch">
        <div className="wrap">
          <ul className="sch-legend" aria-label="표시 안내">
            <li>
              <i className="dot" />
              예약 가능
            </li>
            <li>
              <i className="dot half" />
              일부 예약 (빈 팀·시간은 가능)
            </li>
            <li>
              <i className="dot full" />
              사진·영상 모두 마감
            </li>
            <li>
              <i className="dot tent" />
              가부킹 (확정 전, 일정 협의 가능)
            </li>
            <li>
              <i className="dot meet" />
              미팅 (촬영은 가능)
            </li>
          </ul>
          <div className="sch-layout">
            <div>
              <div className="sch-mhead">
                {offset > 0 ? (
                  <Link className="mnav-btn" href={offset - 1 === 0 ? "/schedule" : `/schedule?m=${offset - 1}`}>
                    ← {offset - 1 === 0 ? "이번 달" : "이전 달"}
                  </Link>
                ) : (
                  <span className="mnav-btn off" aria-hidden="true">
                    ← 이번 달
                  </span>
                )}
                <h2>
                  {year}년 {month}월
                </h2>
                {offset < MAX_OFFSET ? (
                  <Link className="mnav-btn" href={`/schedule?m=${offset + 1}`} aria-label="다음 달">
                    다음 달 →
                  </Link>
                ) : (
                  <span className="mnav-btn off" aria-hidden="true">
                    다음 달 →
                  </span>
                )}
              </div>
              <ScheduleClient view={view} minDate={today} maxDate={addDays(today, BOOKING_HORIZON_DAYS)} />
            </div>
            <aside className="sch-side">
              <h3>예약은 이렇게 확정돼요</h3>
              <p>
                1. 날짜를 골라 예약 요청을 보내요.
                <br />
                2. 촬영팀이 일정을 확인하고 메일·문자로 연락드려요.
                <br />
                3. 예약금 50% 입금 시 일정이 확정돼요.
              </p>
              <p style={{ fontSize: 13, color: "var(--muted)" }}>가격이 먼저 궁금하다면 견적표를 확인해 보세요.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Link className="btn btn-dark btn-sm" href="/price">
                  견적표 보기
                </Link>
                <QuoteButton className="btn btn-ghost btn-sm" mode="guide">
                  메일로 받기
                </QuoteButton>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}
