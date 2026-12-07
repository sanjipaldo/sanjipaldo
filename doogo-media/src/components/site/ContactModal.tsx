"use client";

import { useRef, useState } from "react";
import { useModalBehavior } from "./useModal";
import { CONTACT_CATEGORIES } from "@/lib/inquiry";

const CATEGORIES: readonly string[] = CONTACT_CATEGORIES;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function ContactModal({
  init,
  onClose,
}: {
  init: { message?: string; category?: string };
  onClose: () => void;
}) {
  const [category, setCategory] = useState(init.category || "촬영 견적");
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const startedAt = useRef(Date.now());
  const sheetRef = useModalBehavior(onClose);

  async function submit() {
    const f = formRef.current;
    if (!f) return;
    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value || "").trim();
    const consent = (f.elements.namedItem("consent") as HTMLInputElement | null)?.checked;
    if (!val("name")) return setErr("담당자 성함을 입력해 주세요.");
    if (!EMAIL_RE.test(val("email"))) return setErr("답변 받을 이메일 주소를 정확히 입력해 주세요.");
    if (val("message").length < 5) return setErr("문의 내용을 조금 더 자세히 적어 주세요.");
    if (!consent) return setErr("개인정보 수집·이용에 동의해 주세요.");
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          brand: val("brand"),
          name: val("name"),
          email: val("email"),
          phone: val("phone"),
          message: val("message"),
          website: val("website"),
          startedAt: startedAt.current,
          page: location.pathname,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || "잠시 후 다시 시도해 주세요.");
      setDone(val("email"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "전송에 실패했어요.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="qp" role="presentation">
      <button type="button" className="dim" aria-label="닫기" tabIndex={-1} onClick={onClose} />
      <aside className="sheet" role="dialog" aria-modal="true" aria-labelledby="ctTitle" ref={sheetRef}>
        <div className="grab" aria-hidden="true">
          <span />
        </div>
        <div className="head">
          <strong id="ctTitle">1:1 문의</strong>
          <button type="button" className="close" aria-label="닫기" onClick={onClose}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="bar">
          <i style={{ width: done ? "100%" : "50%" }} />
        </div>
        <form className="body" ref={formRef} noValidate onSubmit={(e) => e.preventDefault()}>
          {!done ? (
            <div className="q" style={{ gap: 14 }}>
              <p className="reward">
                남겨주신 문의는 <b>담당자가 직접 확인</b>하고 <b>이메일로 답변</b>드려요
              </p>
              <h3>무엇이 궁금하세요?</h3>
              <div className="chips">
                {CATEGORIES.map((c) => (
                  <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
                    {c}
                  </button>
                ))}
              </div>
              <label className="fld">
                <span>
                  회사·브랜드명 <small>선택</small>
                </span>
                <input name="brand" autoComplete="organization" maxLength={120} placeholder="예: 두고코스메틱" />
              </label>
              <div className="row2">
                <label className="fld">
                  <span>
                    담당자 <small className="req">필수</small>
                  </span>
                  <input name="name" autoComplete="name" maxLength={60} />
                </label>
                <label className="fld">
                  <span>
                    연락처 <small>선택</small>
                  </span>
                  <input name="phone" inputMode="tel" autoComplete="tel" maxLength={40} placeholder="010-0000-0000" />
                </label>
              </div>
              <label className="fld">
                <span>
                  이메일 <small className="req">필수 · 답변이 이 주소로 가요</small>
                </span>
                <input name="email" type="email" inputMode="email" autoComplete="email" maxLength={200} placeholder="name@brand.com" />
              </label>
              <label className="fld">
                <span>
                  문의 내용 <small className="req">필수</small>
                </span>
                <textarea name="message" rows={5} maxLength={3000} defaultValue={init.message || ""} placeholder="원하는 작업(촬영·광고·브랜딩·라이브 등), 일정, 예산을 자유롭게 적어 주세요." />
              </label>
              <label className="agree">
                <input type="checkbox" name="consent" />
                <span>
                  <strong>[필수]</strong> 문의 답변을 위한 개인정보(이름·이메일·연락처) 수집·이용에 동의해요. (보유 1년, 요청 시 즉시 파기){" "}
                  <a href="/privacy" target="_blank" style={{ textDecoration: "underline" }}>
                    처리방침
                  </a>
                </span>
              </label>
            </div>
          ) : (
            <div className="done">
              <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#D50830" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M8 12.5l2.5 2.5L16 9.5" />
              </svg>
              <h3>문의가 접수됐어요</h3>
              <p>
                <b>{done}</b> 로 접수 확인 메일을 보내드렸어요.
                <br />
                촬영팀이 내용을 확인한 뒤 이 메일로 답변드릴게요.
              </p>
              <p className="spam">메일이 안 보이면 스팸함이나 프로모션함도 확인해 주세요.</p>
            </div>
          )}
          {err && (
            <p className="err" role="alert">
              {err}
            </p>
          )}
          <input className="hp" type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
        </form>
        <div className="foot">
          {!done ? (
            <button type="button" className="btn btn-dark" style={{ width: "100%" }} onClick={submit} disabled={sending}>
              {sending ? "보내는 중…" : "문의 보내기"}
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
