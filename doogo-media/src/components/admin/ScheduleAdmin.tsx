"use client";

import Link from "next/link";
import { useState } from "react";
import CalendarGrid, { type CalView } from "@/components/CalendarGrid";
import { addScheduleBlock, deleteScheduleBlock } from "@/app/admin/actions";
import { ActionForm, ConfirmForm } from "./Forms";
import { BLOCK_KIND, BLOCK_TEAM, dayLabel } from "@/lib/admin-shared";

export default function ScheduleAdmin({
  view,
  today,
  prevHref,
  nextHref,
  todayHref,
}: {
  view: CalView;
  today: string;
  prevHref: string;
  nextHref: string;
  todayHref: string;
}) {
  const defaultDate = view.cells.find((c) => c.date >= today)?.date || view.cells[0]?.date || today;
  const [date, setDate] = useState(defaultDate);
  const slots = view.cells.flatMap((c) => c.slots.map((s) => ({ ...s, date: c.date })));

  return (
    <div className="ad-grid2">
      <section className="ad-card ad-cal">
        <div className="sch-mhead">
          <h2 style={{ margin: 0 }}>
            {view.year}년 {view.month}월
          </h2>
          <div className="nav">
            <Link href={prevHref} className="ad-btn ghost sm" aria-label="이전 달">
              ‹
            </Link>
            <Link href={todayHref} className="ad-btn ghost sm">
              이번 달
            </Link>
            <Link href={nextHref} className="ad-btn ghost sm" aria-label="다음 달">
              ›
            </Link>
          </div>
        </div>
        <CalendarGrid view={view} pickable={() => true} selected={date} onPick={(c) => setDate(c.date)} showNotes />
        <div className="ad-legend">
          <span>
            <i style={{ background: "#fff" }} /> 비어 있음
          </span>
          <span>
            <i style={{ background: "#f4f3ff", borderColor: "#d9d5ff" }} /> 한 팀만 가능
          </span>
          <span>
            <i style={{ background: "var(--accent)", borderColor: "var(--accent)" }} /> 마감
          </span>
          <span>
            <i style={{ background: "repeating-linear-gradient(135deg,#f6f4ff 0 3px,#fff 3px 6px)" }} /> 가부킹
          </span>
          <span>
            <i style={{ background: "#fffbef", borderColor: "#f2e0a6" }} /> 미팅
          </span>
          <span>날짜를 누르면 ‘일정 추가’에 그 날짜가 들어가요.</span>
        </div>
      </section>

      <div>
        <section className="ad-card">
          <h2>일정 추가</h2>
          <p className="sub">
            예약 요청을 확정하면 자동으로 들어가요. 외부 촬영·미팅·휴무처럼 직접 막아야 하는 날만 여기서 추가하세요. ‘사진+영상’ 촬영이나 휴무는 그날 예약을 마감해요.
          </p>
          <ActionForm action={addScheduleBlock} submitLabel="일정 추가" submitClass="ad-btn accent">
            <div className="ad-row">
              <label className="ad-f">
                날짜
                <input type="date" name="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </label>
              <label className="ad-f">
                ~까지 (여러 날)
                <input type="date" name="until" min={date} />
              </label>
            </div>
            <div className="ad-row">
              <label className="ad-f">
                종류
                <select name="kind" defaultValue="shoot">
                  {Object.entries(BLOCK_KIND).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ad-f">
                팀
                <select name="team" defaultValue="both">
                  {Object.entries(BLOCK_TEAM).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="ad-row">
              <label className="ad-f">
                시작
                <input type="time" name="start_time" />
              </label>
              <label className="ad-f">
                종료
                <input type="time" name="end_time" />
              </label>
            </div>
            <label className="ad-f">
              메모 (관리자만 보여요)
              <input type="text" name="note" maxLength={200} placeholder="예: OO브랜드 외부 촬영" />
            </label>
          </ActionForm>
        </section>

        <section className="ad-card">
          <h2>
            {view.month}월 등록된 일정 <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 600 }}>{slots.length}건</span>
          </h2>
          {slots.length === 0 ? (
            <p className="ad-empty" style={{ padding: "8px 0" }}>
              이 달에는 등록된 일정이 없어요.
            </p>
          ) : (
            <ul className="ad-blocks">
              {slots.map((s) => (
                <li key={s.id}>
                  <span className="d">{dayLabel(s.date)}</span>
                  <span className="t">
                    <b>{BLOCK_KIND[s.kind] || s.kind}</b> · {BLOCK_TEAM[s.team] || s.team}
                    {s.time ? ` · ${s.time}` : ""}
                    {s.note && <small>{s.note}</small>}
                  </span>
                  {s.booking_id ? (
                    <Link href={`/admin/bookings/${s.booking_id}`} className="ad-btn ghost sm">
                      예약 보기
                    </Link>
                  ) : (
                    <ConfirmForm action={deleteScheduleBlock} id={s.id} label="삭제" confirmText="이 일정을 삭제할까요?" />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
