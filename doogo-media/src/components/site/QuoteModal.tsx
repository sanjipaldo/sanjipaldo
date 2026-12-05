"use client";

import { useEffect, useRef, useState } from "react";
import type { QuoteOpen } from "./SiteUI";
import { useModalBehavior } from "./useModal";

const SERVICES = ["제품 연출", "모델 화보", "숏폼·SNS 영상", "브랜드필름·TVC"];
const SCALES = ["1~2개 품목", "3~5개 품목", "6개 이상", "아직 몰라요"];
const WHENS = ["2주 이내", "1개월 이내", "여유 있어요", "단가만 먼저 알아보는 중"];

const MAX_FILES = 3;
const MAX_TOTAL = 4 * 1024 * 1024; // 서버리스 요청 한도를 고려한 총 용량
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Step = 1 | 2 | 3 | "guide" | "done";

export default function QuoteModal({ init, onClose }: { init: QuoteOpen; onClose: () => void }) {
  const presetServices = (init.services || []).filter(Boolean);
  const [step, setStep] = useState<Step>(init.mode === "guide" ? "guide" : presetServices.length ? 2 : 1);
  const [sub, setSub] = useState<"scale" | "when">("scale");
  const [services, setServices] = useState<string[]>(presetServices);
  const [scale, setScale] = useState("");
  const [when, setWhen] = useState("");
  const [showAddMore, setShowAddMore] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [doneMode, setDoneMode] = useState<"quote" | "guide">("quote");
  const startedAt = useRef(Date.now());
  const formRef = useRef<HTMLFormElement>(null);
  const sheetRef = useModalBehavior(onClose);

  const progress = step === 1 ? 12 : step === 2 ? (sub === "scale" ? 40 : 66) : step === 3 ? 90 : step === "guide" ? 70 : 100;

  useEffect(() => {
    setErr("");
  }, [step, sub]);

  function toggleService(v: string, single = false) {
    if (single) {
      setServices([v]);
      setTimeout(() => setStep(2), 200);
      return;
    }
    setServices((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur.filter((x) => x !== "아직 고민 중"), v]));
  }

  function pickScale(v: string) {
    setScale(v);
    setTimeout(() => setSub("when"), 200);
  }
  function pickWhen(v: string) {
    setWhen(v);
    setTimeout(() => {
      setStep(3);
      setTimeout(() => (formRef.current?.elements.namedItem("brand") as HTMLInputElement | null)?.focus(), 60);
    }, 200);
  }

  function next() {
    if (step === 1) {
      if (!services.length) return setErr("필요한 작업을 하나 이상 골라주세요.");
      setStep(2);
    } else if (step === 2) {
      if (sub === "scale") {
        if (!scale) return setErr("작업 규모를 골라주세요.");
        setSub("when");
      } else {
        if (!when) return setErr("필요한 시기를 골라주세요.");
        setStep(3);
      }
    } else if (step === 3) {
      void submit("quote");
    }
  }
  function back() {
    if (step === 2 && sub === "when") setSub("scale");
    else if (step === 2) setStep(1);
    else if (step === 3) {
      setStep(2);
      setSub("when");
    } else if (step === "guide") setStep(1);
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const merged = [...files, ...Array.from(list)].slice(0, MAX_FILES);
    const total = merged.reduce((a, f) => a + f.size, 0);
    if (total > MAX_TOTAL) {
      setErr("첨부 파일은 합계 4MB까지 올릴 수 있어요. 큰 파일은 '참고 링크'에 공유 링크로 넣어 주세요.");
      return;
    }
    setErr("");
    setFiles(merged);
  }

  async function submit(mode: "quote" | "guide") {
    const f = formRef.current;
    if (!f) return;
    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value || "").trim();
    const checked = (n: string) => Boolean((f.elements.namedItem(n) as HTMLInputElement | null)?.checked);
    const fd = new FormData();
    if (mode === "quote") {
      if (!val("brand")) return setErr("브랜드명을 입력해 주세요.");
      if (!EMAIL_RE.test(val("email"))) return setErr("이메일 주소를 정확히 입력해 주세요.");
      if (!checked("consentPrivacy")) return setErr("개인정보 수집·이용에 동의해 주세요.");
      fd.set("brand", val("brand"));
      fd.set("email", val("email"));
      fd.set("phone", val("phone"));
      fd.set("link", val("link"));
      fd.set("consentMarketing", checked("consentMarketing") ? "1" : "0");
      fd.set("services", JSON.stringify(services));
      fd.set("scale", scale);
      fd.set("when", when);
      files.forEach((file) => fd.append("files", file));
    } else {
      if (!val("gBrand")) return setErr("회사·브랜드명을 입력해 주세요.");
      if (!EMAIL_RE.test(val("gEmail"))) return setErr("회사 이메일 주소를 정확히 입력해 주세요.");
      if (!checked("gConsentPrivacy")) return setErr("회사명·이메일 수집·이용에 동의해 주세요.");
      fd.set("brand", val("gBrand"));
      fd.set("email", val("gEmail"));
      fd.set("consentMarketing", checked("gConsentMarketing") ? "1" : "0");
      fd.set("services", JSON.stringify(services));
    }
    fd.set("mode", mode);
    fd.set("website", val("website"));
    fd.set("startedAt", String(startedAt.current));
    fd.set("page", typeof location !== "undefined" ? location.pathname : "");
    if (init.ref) fd.set("ref", JSON.stringify(init.ref));
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/quote", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || "잠시 후 다시 시도해 주세요.");
      try {
        localStorage.setItem("dm_quoted", String(Date.now()));
      } catch {}
      setDoneMode(mode);
      setStep("done");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "전송에 실패했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setSending(false);
    }
  }

  const chip = (v: string, on: boolean, onClick: () => void) => (
    <button key={v} type="button" className="chip" aria-pressed={on} onClick={onClick}>
      {v}
    </button>
  );

  return (
    <div className="qp" role="presentation">
      <button type="button" className="dim" aria-label="닫기" tabIndex={-1} onClick={onClose} />
      <aside className="sheet" role="dialog" aria-modal="true" aria-labelledby="qpTitle" ref={sheetRef}>
        <div className="grab" aria-hidden="true">
          <span />
        </div>
        <div className="head">
          <strong id="qpTitle">{step === "guide" ? "견적표 받기" : "1분 견적 요청"}</strong>
          <button type="button" className="close" aria-label="닫기" onClick={onClose}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#111" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="bar">
          <i style={{ width: `${progress}%` }} />
        </div>
        <form className="body" ref={formRef} noValidate onSubmit={(e) => e.preventDefault()}>
          {init.ref && step !== "done" && (
            <div className="badge-ref">
              {init.ref.thumb ? <img src={init.ref.thumb} alt="" /> : <span className="sw" style={{ background: "var(--grad)" }} />}
              <span>
                참고한 작업<b>{init.ref.title}</b>
              </span>
            </div>
          )}

          {step === 1 && (
            <div className="q">
              <p className="reward">
                완료 즉시 <b>단가표·견적 계산기</b>를 메일로 보내드려요
              </p>
              <span className="stepno">1 / 3</span>
              <h3>어떤 작업이 필요하세요?</h3>
              <div className="chips">
                {[...SERVICES, "아직 고민 중"].map((v) => chip(v, services.includes(v), () => toggleService(v, true)))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="q" style={{ gap: 18 }}>
              {sub === "scale" && (
                <>
                  <div className="q">
                    <h4 style={{ fontSize: 16 }}>함께 문의할 작업이 있으면 더 골라주세요</h4>
                    <div className="chips">{SERVICES.map((v) => chip(v, services.includes(v), () => toggleService(v)))}</div>
                  </div>
                  <div className="q">
                    <span className="stepno">2 / 3</span>
                    <h4>작업 규모는 어느 정도예요?</h4>
                    <div className="chips grid2">{SCALES.map((v) => chip(v, scale === v, () => pickScale(v)))}</div>
                  </div>
                </>
              )}
              {sub === "when" && (
                <div className="q">
                  <span className="stepno">3 / 3</span>
                  <h4>언제쯤 필요하세요?</h4>
                  <div className="chips grid2">{WHENS.map((v) => chip(v, when === v, () => pickWhen(v)))}</div>
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="q" style={{ gap: 14 }}>
              <span className="stepno">마지막 단계</span>
              <h3>견적표를 어디로 보내드릴까요?</h3>
              <div>
                <button type="button" className="addsvc-btn" aria-expanded={showAddMore} onClick={() => setShowAddMore((v) => !v)}>
                  + 다른 작업도 함께 문의
                </button>
                {showAddMore && (
                  <div className="chips" style={{ marginTop: 10 }}>
                    {SERVICES.map((v) => chip(v, services.includes(v), () => toggleService(v)))}
                  </div>
                )}
              </div>
              <label className="fld">
                <span>
                  브랜드명 <small className="req">필수</small>
                </span>
                <input name="brand" type="text" autoComplete="organization" placeholder="예: 두고코스메틱" maxLength={120} />
              </label>
              <label className="fld">
                <span>
                  이메일 주소 <small className="req">필수 · 견적표가 바로 발송돼요</small>
                </span>
                <input name="email" type="email" autoComplete="email" inputMode="email" placeholder="name@brand.com" maxLength={200} />
              </label>
              <label className="fld">
                <span>
                  휴대폰 번호 <small>선택 · 메일 확인이 안 될 때만 문자 드려요 (영업 전화 없음)</small>
                </span>
                <input name="phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="010-0000-0000" maxLength={40} />
              </label>
              <label className="fld">
                <span>
                  참고 링크 <small>선택</small>
                </span>
                <input name="link" type="text" placeholder="자사몰 주소, 레퍼런스 링크 등" maxLength={500} />
              </label>
              <div className="fld">
                <span>
                  기획안·레퍼런스 파일 <small>선택 · 최대 3개, 합계 4MB (큰 파일은 참고 링크로)</small>
                </span>
                <label className="filebtn">
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.ppt,.pptx,.key,.doc,.docx,.hwp,.hwpx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.heic,.zip"
                    onChange={(e) => {
                      addFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <span>+ 파일 첨부</span>
                </label>
                {files.length > 0 && (
                  <ul className="filelist">
                    {files.map((f, i) => (
                      <li key={i}>
                        <span>
                          {f.name} · {(f.size / 1024 / 1024).toFixed(1)}MB
                        </span>
                        <button type="button" aria-label="삭제" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <label className="agree">
                <input type="checkbox" name="consentPrivacy" />
                <span>
                  <strong>[필수]</strong> 견적 안내를 위한 개인정보(브랜드명·이메일·연락처) 수집·이용에 동의해요.
                </span>
              </label>
              <details className="more-info">
                <summary>내용 보기</summary>
                목적: 견적 안내 및 상담 회신 · 항목: 브랜드명, 이메일, 연락처(선택), 참고 링크·첨부 파일(선택) · 보유 기간: 상담 종료 후 1년 (요청 시 즉시
                파기) · 동의를 거부할 수 있으나, 거부 시 견적 안내를 받을 수 없어요.{" "}
                <a href="/privacy" target="_blank">
                  개인정보처리방침
                </a>
              </details>
              <label className="agree">
                <input type="checkbox" name="consentMarketing" />
                <span>
                  <strong>[선택]</strong> 새 포트폴리오·제안서 소식을 메일로 받을게요. (광고성 정보 수신 동의)
                </span>
              </label>
              <details className="more-info">
                <summary>내용 보기</summary>
                목적: 새 포트폴리오·제안서 등 광고성 정보 메일 발송 · 항목: 브랜드명, 이메일 · 보유 기간: 동의 철회 시까지 · 동의하지 않아도 견적 안내는 그대로
                받을 수 있어요.
              </details>
            </div>
          )}

          {step === "guide" && (
            <div className="q" style={{ gap: 14 }}>
              <h3>{init.from === "nudge" ? "견적표·단가표 바로 받기" : "견적표만 먼저 받아보세요"}</h3>
              <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: "var(--sub)" }}>
                회사명과 이메일만 남기면 바로 보내드려요. 회사에서 천천히 보셔도 돼요.
              </p>
              <label className="fld">
                회사·브랜드명
                <input name="gBrand" type="text" autoComplete="organization" placeholder="예: 두고코스메틱" maxLength={120} />
              </label>
              <label className="fld">
                회사 이메일 주소
                <input name="gEmail" type="email" autoComplete="email" inputMode="email" placeholder="name@brand.com" maxLength={200} />
              </label>
              <label className="agree">
                <input type="checkbox" name="gConsentPrivacy" />
                <span>
                  <strong>[필수]</strong> 견적표 발송을 위한 회사명·이메일 수집·이용에 동의해요.
                </span>
              </label>
              <details className="more-info">
                <summary>내용 보기</summary>
                목적: 견적표 발송 · 항목: 회사·브랜드명, 이메일 · 보유 기간: 1년 (요청 시 즉시 파기) · 동의를 거부할 수 있으나, 거부 시 견적표를 받을 수 없어요.
              </details>
              <label className="agree">
                <input type="checkbox" name="gConsentMarketing" />
                <span>
                  <strong>[선택]</strong> 새 포트폴리오·제안서 소식을 메일로 받을게요. (광고성 정보 수신 동의)
                </span>
              </label>
              <div className="gconfirm" role="note">
                <strong>요청 전에 확인해 주세요</strong>
                견적표를 요청하시면 입력하신 <b>회사명·이메일</b>이 두고미디어 담당자에게 <b>바로 알림으로 전달</b>되고, 담당자가 확인 후 연락드릴 수 있어요.
              </div>
            </div>
          )}

          {step === "done" && (
            <div className="done">
              <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#e8195a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M8 12.5l2.5 2.5L16 9.5" />
              </svg>
              <h3>요청이 접수됐어요</h3>
              <p>
                {doneMode === "guide"
                  ? "입력하신 메일로 견적표·단가표를 보내드렸어요. 천천히 보시고 궁금한 점은 메일로 회신 주세요."
                  : "입력하신 메일로 견적표를 보내드렸어요. 촬영팀이 내용을 확인한 뒤 맞춤 구성과 견적을 메일로 회신드릴게요."}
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
          {(step === 1 || step === 2 || step === 3) && (
            <>
              <div className="nav">
                {step !== 1 && (
                  <button type="button" className="btn btn-ghost back" onClick={back}>
                    이전
                  </button>
                )}
                <button type="button" className="btn btn-dark" onClick={next} disabled={sending}>
                  {step === 3 ? (sending ? "보내는 중…" : "견적표 받기") : "다음"}
                </button>
              </div>
              {step === 3 ? (
                <span className="note">제출하면 바로 패키지 단가표와 예상 견적 계산기 링크를 메일로 보내드려요 · 영업 전화 없음</span>
              ) : (
                <button type="button" className="textlink" onClick={() => setStep("guide")}>
                  지금 작성이 어렵다면 → 견적표만 받기
                </button>
              )}
            </>
          )}
          {step === "guide" && (
            <>
              <button type="button" className="btn btn-dark" style={{ width: "100%" }} onClick={() => submit("guide")} disabled={sending}>
                {sending ? "보내는 중…" : "견적표 받기"}
              </button>
              {init.mode !== "guide" && (
                <button type="button" className="textlink" onClick={back}>
                  ← 상세 견적 요청으로 돌아가기
                </button>
              )}
            </>
          )}
          {step === "done" && (
            <>
              <a className="btn btn-dark" style={{ width: "100%" }} href="/price" target="_blank" rel="noopener">
                견적표 바로 보기
              </a>
              <button type="button" className="btn btn-ghost" style={{ width: "100%" }} onClick={onClose}>
                포트폴리오 계속 보기
              </button>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
