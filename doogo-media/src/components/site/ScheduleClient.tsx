"use client";

import { useRef, useState } from "react";
import CalendarGrid, { type CalView } from "@/components/CalendarGrid";
import type { DayCell } from "@/lib/calendar";
import { useSiteUI } from "./SiteUI";
import { useModalBehavior } from "./useModal";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function ScheduleClient({ view, minDate, maxDate }: { view: CalView; minDate: string; maxDate: string }) {
  const { openQuote } = useSiteUI();
  const [booking, setBooking] = useState<{ date: string; team?: string } | null>(null);

  const pickable = (c: DayCell) => c.state !== "past" && c.state !== "full" && c.state !== "out";

  return (
    <>
      <CalendarGrid view={view} pickable={pickable} selected={booking?.date} onPick={(c) => setBooking({ date: c.date, team: c.openTeam })} />
      <div className="sch-cta">
        <p>
          <b>날짜를 누르면 바로 예약 요청</b>을 보낼 수 있어요. 촬영팀이 확인 후 확정 연락드려요. 가격이 먼저 궁금하면 견적부터 받아보세요.
        </p>
        <div className="btns">
          <button type="button" className="btn btn-primary" onClick={() => setBooking({ date: "" })}>
            촬영 예약 요청
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => openQuote({ from: "schedule" })}>
            견적 먼저 받기
          </button>
        </div>
        <p className="sch-foot">예약 현황은 실시간으로 반영돼요. 확정 전 일정은 ‘가부킹’으로 표시돼요.</p>
      </div>
      {booking && <BookingModal init={booking} minDate={minDate} maxDate={maxDate} onClose={() => setBooking(null)} />}
    </>
  );
}

function BookingModal({ init, minDate, maxDate, onClose }: { init: { date: string; team?: string }; minDate: string; maxDate: string; onClose: () => void }) {
  const [team, setTeam] = useState(init.team || "");
  const [dur, setDur] = useState("");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [doneDate, setDoneDate] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const startedAt = useRef(Date.now());
  const sheetRef = useModalBehavior(onClose);

  async function submit() {
    const f = formRef.current;
    if (!f) return;
    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value || "").trim();
    const consent = (f.elements.namedItem("consent") as HTMLInputElement | null)?.checked;
    if (!val("date")) return setErr("희망 날짜를 골라 주세요.");
    if (val("date") < minDate || val("date") > maxDate) return setErr("예약 가능한 기간의 날짜를 골라 주세요.");
    if (!team) return setErr("촬영 종류(사진/영상)를 골라 주세요.");
    if (!val("company")) return setErr("회사·브랜드명을 입력해 주세요.");
    if (!val("name")) return setErr("담당자 성함을 입력해 주세요.");
    if (!EMAIL_RE.test(val("email"))) return setErr("회사 이메일을 정확히 입력해 주세요.");
    if (!consent) return setErr("개인정보 수집·이용에 동의해 주세요.");
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: val("date"),
          team,
          duration: dur || "미정",
          company: val("company"),
          name: val("name"),
          phone: val("phone"),
          email: val("email"),
          memo: val("memo"),
          website: val("website"),
          startedAt: startedAt.current,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; dateLabel?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || "잠시 후 다시 시도해 주세요.");
      setDoneDate(data.dateLabel || val("date"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "전송에 실패했어요.");
    } finally {
      setSending(false);
    }
  }

  const chips = (opts: string[], cur: string, set: (v: string) => void) => (
    <div className="chips">
      {opts.map((o) => (
        <button key={o} type="button" className="chip" aria-pressed={cur === o} onClick={() => set(o)}>
          {o}
        </button>
      ))}
    </div>
  );

  return (
    <div className="qp" role="presentation">
      <button type="button" className="dim" aria-label="닫기" tabIndex={-1} onClick={onClose} />
      <aside className="sheet" role="dialog" aria-modal="true" aria-labelledby="bkTitle" ref={sheetRef}>
        <div className="grab" aria-hidden="true">
          <span />
        </div>
        <div className="head">
          <strong id="bkTitle">촬영 예약 요청</strong>
          <button type="button" className="close" aria-label="닫기" onClick={onClose}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="bar">
          <i style={{ width: doneDate ? "100%" : "50%" }} />
        </div>
        <form className="body" ref={formRef} noValidate onSubmit={(e) => e.preventDefault()}>
          {!doneDate ? (
            <div className="q" style={{ gap: 14 }}>
              <p style={{ margin: 0, color: "var(--sub)", fontSize: 14 }}>요청을 보내면 촬영팀이 일정을 확인하고 확정 연락을 드려요.</p>
              <label className="fld">
                희망 날짜
                <input type="date" name="date" min={minDate} max={maxDate} defaultValue={init.date} required />
              </label>
              <div className="fld">
                <span>촬영</span>
                {chips(["사진", "영상", "사진+영상"], team, setTeam)}
              </div>
              <div className="fld">
                <span>길이</span>
                {chips(["원데이", "하프", "미정"], dur, setDur)}
              </div>
              <label className="fld">
                회사·브랜드명
                <input name="company" maxLength={120} autoComplete="organization" placeholder="예: 두고코스메틱" />
              </label>
              <div className="row2">
                <label className="fld">
                  담당자
                  <input name="name" maxLength={60} autoComplete="name" />
                </label>
                <label className="fld">
                  휴대폰 (선택)
                  <input name="phone" maxLength={40} inputMode="tel" autoComplete="tel" />
                </label>
              </div>
              <label className="fld">
                회사 이메일
                <input name="email" type="email" maxLength={200} inputMode="email" autoComplete="email" placeholder="name@brand.com" />
              </label>
              <label className="fld">
                요청 내용 (선택)
                <textarea name="memo" rows={3} maxLength={1000} placeholder="제품 수, 모델 유무, 원하는 무드 등" />
              </label>
              <label className="agree">
                <input type="checkbox" name="consent" />
                <span>
                  <strong>[필수]</strong> 예약 확인 연락을 위한 회사명·담당자·연락처 수집·이용에 동의해요. (보유 1년, 요청 시 즉시 파기)
                </span>
              </label>
            </div>
          ) : (
            <div className="done">
              <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#0078FF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M8 12.5l2.5 2.5L16 9.5" />
              </svg>
              <h3>예약 요청이 접수됐어요</h3>
              <p className="bk-done" style={{ padding: 0 }}>
                <b>{doneDate}</b> 촬영 예약 요청을 받았어요.
                <br />
                입력하신 메일로 접수 안내를 보냈고, 촬영팀이 일정 확인 후 확정 연락드릴게요.
              </p>
            </div>
          )}
          {err && (
            <p className="err" role="alert">
              {err}
            </p>
          )}
          <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hp" aria-hidden="true" />
        </form>
        <div className="foot">
          {!doneDate ? (
            <button type="button" className="btn btn-dark" style={{ width: "100%" }} onClick={submit} disabled={sending}>
              {sending ? "보내는 중…" : "예약 요청 보내기"}
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" style={{ width: "100%" }} onClick={onClose}>
              닫기
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
