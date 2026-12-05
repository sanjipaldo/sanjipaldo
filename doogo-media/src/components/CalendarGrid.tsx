"use client";

import type { DayCell } from "@/lib/calendar";

export type CalView = { year: number; month: number; leading: number; cells: DayCell[] };

const WD = ["일", "월", "화", "수", "목", "금", "토"];

export function stateText(c: DayCell): string {
  switch (c.state) {
    case "past":
      return "지난 날";
    case "full":
      return "예약 마감";
    case "free":
      return "가능";
    case "out":
      return "예약 오픈 전";
    default:
      return "";
  }
}

/** 공개 일정·관리자 일정에서 함께 쓰는 달력 */
export default function CalendarGrid({
  view,
  pickable,
  selected,
  onPick,
  showNotes,
}: {
  view: CalView;
  pickable: (c: DayCell) => boolean;
  selected?: string | null;
  onPick?: (c: DayCell) => void;
  showNotes?: boolean;
}) {
  return (
    <div className="sch-grid" role="grid" aria-label={`${view.year}년 ${view.month}월`}>
      {WD.map((w, i) => (
        <div key={w} className={`wd${i === 0 ? " sun" : i === 6 ? " sat" : ""}`} role="columnheader">
          {w}
        </div>
      ))}
      {Array.from({ length: view.leading }, (_, i) => (
        <div key={`e${i}`} className="cell empty" aria-hidden="true" />
      ))}
      {view.cells.map((c) => {
        const can = pickable(c);
        const cls = ["cell", c.state, c.isToday ? "today" : "", can ? "pick" : "", selected === c.date ? "sel" : ""].filter(Boolean).join(" ");
        const label = `${c.day}일 ${[stateText(c), ...c.slots.map((s) => `${s.label} ${s.time}`), c.openTeam ? `${c.openTeam} 가능` : ""].filter(Boolean).join(", ")}`;
        return (
          <div
            key={c.date}
            className={cls}
            role="gridcell"
            aria-label={label}
            tabIndex={can ? 0 : undefined}
            onClick={can && onPick ? () => onPick(c) : undefined}
            onKeyDown={
              can && onPick
                ? (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onPick(c);
                    }
                  }
                : undefined
            }
          >
            <span className="num">{c.day}</span>
            <span className="tags">
              {(c.state === "free" || c.state === "full" || c.state === "out") && <span className="st">{stateText(c)}</span>}
              {c.state !== "past" &&
                c.slots.map((s) => (
                  <span className={`sl ${s.kind}`} key={s.id}>
                    <b>{s.label}</b> <span className="tm">{s.time}</span>
                    {showNotes && s.note ? <span style={{ display: "block", opacity: 0.8 }}>{s.note}</span> : null}
                  </span>
                ))}
              {c.openTeam && <span className="op">{c.openTeam} 가능</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}
