"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  COMBO_HALF,
  COMBO_ONE,
  EXTRA_NEGOTIATION,
  OPTION_GROUPS,
  PHOTO_GUIDE,
  PHOTO_PACKAGES,
  POLICIES,
  PRICE_NOTES,
  VIDEO_EXCLUDES,
  VIDEO_INCLUDES,
  VIDEO_PACKAGES,
  calculateQuote,
  type Opt,
  type Pkg,
} from "@/lib/pricing";
import { placeholderGradient } from "@/lib/portfolio-shared";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Info = {
  companyEn: string;
  tagline: string;
  address: string;
  email: string;
  instagram: string;
  validDays: string;
  studio: Array<{ label: string; image: string }>;
  studioSub: string;
};

export default function PriceCalculator({ info, year }: { info: Info; year: number }) {
  const [pk, setPk] = useState<Record<string, number>>({});
  const [op, setOp] = useState<Record<string, number>>({});
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const startedAt = useRef(Date.now());

  const quote = useMemo(() => calculateQuote({ packages: pk, options: op }), [pk, op]);
  const summary = quote.lines.length ? quote.lines.map((l) => (l.qty ? `${l.label} × ${l.qty}${l.unit || ""}` : l.label)).join(", ") : "선택된 항목 없음";

  const togglePkg = (p: Pkg) => setPk((cur) => ({ ...cur, [p.id]: cur[p.id] ? 0 : 1 }));
  const setQty = (id: string, n: number) => setPk((cur) => ({ ...cur, [id]: n }));
  const stepOpt = (o: Opt, d: number) => setOp((cur) => ({ ...cur, [o.id]: Math.max(0, Math.min(999, (cur[o.id] || 0) + d)) }));
  const toggleOpt = (o: Opt) => setOp((cur) => ({ ...cur, [o.id]: cur[o.id] ? 0 : 1 }));

  async function submit() {
    const f = formRef.current;
    if (!f) return;
    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value || "").trim();
    if (!val("name")) return setErr("이름을 입력해 주세요.");
    if (!val("phone")) return setErr("연락처를 입력해 주세요.");
    if (!EMAIL_RE.test(val("email"))) return setErr("이메일을 정확히 입력해 주세요.");
    if (!(f.elements.namedItem("consent") as HTMLInputElement).checked) return setErr("개인정보 수집·이용에 동의해 주세요.");
    setSending(true);
    setErr("");
    try {
      const res = await fetch("/api/price-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: val("name"),
          phone: val("phone"),
          email: val("email"),
          brand: val("brand"),
          date: val("date"),
          message: val("message"),
          selection: { packages: pk, options: op },
          website: val("website"),
          startedAt: startedAt.current,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || "잠시 후 다시 시도해 주세요.");
      setDone(val("email"));
      try {
        localStorage.setItem("dm_quoted", String(Date.now()));
      } catch {}
    } catch (e) {
      setErr(e instanceof Error ? e.message : "전송에 실패했어요.");
    } finally {
      setSending(false);
    }
  }

  const pkgCard = (p: Pkg) => {
    const on = (pk[p.id] || 0) > 0;
    return (
      <div
        key={p.id}
        className={`pkg${on ? " on" : ""}`}
        role="checkbox"
        aria-checked={on}
        tabIndex={0}
        onClick={() => togglePkg(p)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            togglePkg(p);
          }
        }}
      >
        {p.best && <span className="best">BEST</span>}
        <div className="top">
          <span className="cb" aria-hidden="true">
            {on && (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            )}
          </span>
          <div>
            <div className="nm">{p.name}</div>
            <div className="ds">{p.desc}</div>
          </div>
        </div>
        <div className="price">
          {p.price.toLocaleString("ko-KR")}
          <small>원</small>
        </div>
        {p.sub && <div className="psub">{p.sub}</div>}
        {p.discount && <div className="disc">{p.discount}</div>}
        <ul>
          {p.features.map((f, i) => (
            <li key={f} className={p.strongLast && i === p.features.length - 1 ? "strong" : ""}>
              {f}
            </li>
          ))}
        </ul>
        {p.qty && on && (
          <div className="qty" onClick={(e) => e.stopPropagation()}>
            촬영 횟수
            <select value={pk[p.id]} onChange={(e) => setQty(p.id, Number(e.target.value))} aria-label={`${p.label} 촬영 횟수`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}회
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    );
  };

  const optRow = (o: Opt) => {
    if (o.kind === "qty") {
      const n = op[o.id] || 0;
      return (
        <div className="opt" key={o.id}>
          <div>
            <div className="on">{o.name}</div>
            <div className="nt">{o.note}</div>
          </div>
          <div className="stepper">
            <button type="button" aria-label={`${o.name} 줄이기`} onClick={() => stepOpt(o, -1)}>
              −
            </button>
            <output aria-live="polite">{n}</output>
            <button type="button" aria-label={`${o.name} 늘리기`} onClick={() => stepOpt(o, 1)}>
              +
            </button>
            <span>{o.unit}</span>
          </div>
        </div>
      );
    }
    return (
      <div className="opt" key={o.id}>
        <label className="opt-check">
          <input type="checkbox" checked={Boolean(op[o.id])} onChange={() => toggleOpt(o)} />
          <span>
            <span className="on">{o.name}</span>
            <span className="nt" style={{ display: "block" }}>
              {o.note}
            </span>
          </span>
        </label>
        {o.kind === "percent" && <span className="pct">+{o.percent}%</span>}
      </div>
    );
  };

  return (
    <>
      <aside className="pr-float" aria-label="예상 견적">
        <span className="l">예상 견적 (VAT 별도)</span>
        <span className="v">
          {quote.total.toLocaleString("ko-KR")}
          <small>원</small>
        </span>
        <span className="c">{quote.lines.length ? `${quote.lines.length}개 항목 선택` : "선택된 항목 없음"}</span>
        <a href="#request">견적 요청하기 →</a>
      </aside>

      <div className="pr-head">
        <p className="brand">{info.companyEn}</p>
        <p className="eng">COMMERCIAL PHOTOGRAPHY &amp; VIDEOGRAPHY</p>
        <p className="tag">{info.tagline}</p>
        <hr />
        <p className="doc">서비스 안내 및 견적서</p>
        <p className="yr">{year}</p>
      </div>

      <section className="pr-sec">
        <h2>01. 사진 촬영 패키지</h2>
        <div className="pkgs">{PHOTO_PACKAGES.map(pkgCard)}</div>
        <div className="callout">
          <b>📸 촬영 가이드</b>
          {PHOTO_GUIDE.map((g) => (
            <div key={g}>· {g}</div>
          ))}
        </div>
      </section>

      <section className="pr-sec">
        <h2>
          02. 영상 촬영 패키지 <small>Standard Only</small>
        </h2>
        <div className="pkgs">{VIDEO_PACKAGES.map(pkgCard)}</div>
        <div className="callout">
          <b>🎬 포함 내역</b>
          <div>{VIDEO_INCLUDES}</div>
          <div className="s">{VIDEO_EXCLUDES}</div>
        </div>
      </section>

      <section className="pr-sec">
        <h2>
          03. 사진 + 영상 패키지 <small>동시 촬영 할인</small>
        </h2>
        <h3 className="sub">HALF-DAY (4시간)</h3>
        <div className="pkgs">{COMBO_HALF.map(pkgCard)}</div>
        <h3 className="sub">ONE-DAY (8시간)</h3>
        <div className="pkgs">{COMBO_ONE.map(pkgCard)}</div>
        <div className="callout yellow">
          <b>💡 왜 All-in-One이 유리한가요?</b>
          <div>사진과 영상을 동시에 촬영하면 세팅·조명·연출을 공유할 수 있어 현장 효율이 높아집니다.</div>
          <div>별도 촬영 대비 시간과 비용 모두 절약됩니다.</div>
        </div>
      </section>

      <section className="pr-sec">
        <h2>
          04. 추가 옵션 <small>필요한 옵션과 수량을 선택하세요</small>
        </h2>
        <div className="opts">
          {OPTION_GROUPS.map((g) => (
            <div className="opt-group" key={g.title} style={g.title === "기타" ? { gridColumn: "1 / -1", borderTop: "1px solid #ddd", paddingTop: 20 } : undefined}>
              <h4>{g.title}</h4>
              <div style={g.title === "기타" ? { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", columnGap: 36 } : undefined}>
                {g.items.map(optRow)}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="pr-sec">
        <h2>05. 진행 규정</h2>
        <div className="policies">
          {POLICIES.map((p) => (
            <div className="policy" key={p.title}>
              <h4>
                {p.icon} {p.title}
              </h4>
              {p.lines.map((l) => (
                <div key={l}>{l}</div>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="pr-sec">
        <h2>06. 별도 협의 항목</h2>
        <p style={{ margin: "0 0 14px", fontSize: 15, color: "#333" }}>{EXTRA_NEGOTIATION}</p>
        <div className="callout">
          <b>ℹ️ 참고</b>
          {PRICE_NOTES.map((n) => (
            <div key={n}>· {n}</div>
          ))}
        </div>
      </section>

      <section className="pr-sec">
        <h2>07. 스튜디오 시설 안내</h2>
        <p style={{ margin: 0, fontSize: 15, color: "#333" }}>{info.studioSub}</p>
        <div className="facil">
          {info.studio.map((s, i) => (
            <figure key={i} style={s.image ? undefined : { background: placeholderGradient(i + 3) }}>
              {s.image && <img src={s.image} alt={s.label} loading="lazy" />}
              <figcaption>{s.label}</figcaption>
            </figure>
          ))}
        </div>
        <div className="checks">
          {["대형 공간", "대형 호리존", "화물 엘리베이터", "주차 가능", "메이크업룸", "라운지"].map((c) => (
            <span key={c}>✓ {c}</span>
          ))}
        </div>
      </section>

      <section className="pr-sec" id="request" style={{ scrollMarginTop: 90 }}>
        <form className="pr-form" ref={formRef} noValidate onSubmit={(e) => e.preventDefault()}>
          <h2>📋 견적 요청하기</h2>
          <div className="pr-sum">
            <span className="l">예상 견적 (VAT 별도)</span>
            <span className="v">
              {quote.total.toLocaleString("ko-KR")}
              <small>원</small>
            </span>
            {quote.lines.length ? (
              <ul>
                {quote.lines.map((l, i) => (
                  <li key={i}>
                    · {l.label}
                    {l.qty ? ` × ${l.qty}${l.unit || ""}` : ""} — {l.amount.toLocaleString("ko-KR")}원
                  </li>
                ))}
              </ul>
            ) : (
              <span className="l">선택된 항목이 없습니다 (위에서 패키지·옵션을 골라 주세요)</span>
            )}
          </div>
          <div style={{ textAlign: "center" }}>
            <Link className="btn btn-ghost btn-sm" href="/schedule" style={{ borderRadius: 0 }}>
              📅 스케줄 확인하기
            </Link>
          </div>
          {!done ? (
            <>
              <div className="row2">
                <label className="fld">
                  <span>
                    이름 <small className="req">*</small>
                  </span>
                  <input name="name" placeholder="홍길동" maxLength={60} autoComplete="name" />
                </label>
                <label className="fld">
                  <span>
                    연락처 <small className="req">*</small>
                  </span>
                  <input name="phone" placeholder="010-1234-5678" maxLength={40} inputMode="tel" autoComplete="tel" />
                </label>
              </div>
              <div className="row2">
                <label className="fld">
                  <span>
                    이메일 <small className="req">*</small>
                  </span>
                  <input name="email" type="email" placeholder="example@company.com" maxLength={200} inputMode="email" autoComplete="email" />
                </label>
                <label className="fld">
                  회사/브랜드명
                  <input name="brand" placeholder="회사 또는 브랜드명" maxLength={120} autoComplete="organization" />
                </label>
              </div>
              <label className="fld">
                희망 촬영일
                <input name="date" type="date" />
              </label>
              <label className="fld">
                추가 요청사항
                <textarea name="message" rows={3} maxLength={2000} placeholder="촬영할 제품 종류, 특별 요청사항 등을 적어주세요" />
              </label>
              <label className="agree">
                <input type="checkbox" name="consent" />
                <span>
                  <strong>[필수]</strong> 견적 회신을 위한 개인정보(이름·연락처·이메일) 수집·이용에 동의해요. (보유 1년, 요청 시 즉시 파기)
                </span>
              </label>
              {err && (
                <p className="err" role="alert">
                  {err}
                </p>
              )}
              <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hp" aria-hidden="true" />
              <button type="button" className="btn btn-dark" onClick={submit} disabled={sending}>
                {sending ? "보내는 중…" : "견적 요청 보내기"}
              </button>
            </>
          ) : (
            <div className="done">
              <h3>견적 요청이 접수됐어요</h3>
              <p>
                <b>{done}</b> 로 선택하신 견적 내역을 보내드렸어요.
                <br />
                촬영팀이 확인 후 맞춤 견적을 회신드릴게요.
              </p>
            </div>
          )}
          <div className="pr-warn">
            ⚠️ 본 견적은 <b>예상 견적</b>이며, 실제 상담 시 촬영 내용과 요구사항에 따라 달라질 수 있습니다.
          </div>
        </form>
      </section>

      <div className="pr-foot">
        <div className="brand">{info.companyEn}</div>
        {info.address && <div>{info.address}</div>}
        {info.email && <div>{info.email}</div>}
        {info.instagram && <div>{info.instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//, "@").replace(/\/$/, "")}</div>}
        <div style={{ fontSize: 12, color: "#999", marginTop: 10 }}>본 견적서의 유효기간은 발행일로부터 {info.validDays}일입니다.</div>
      </div>
      <p className="sr-only" aria-live="polite">
        예상 견적 {quote.total.toLocaleString("ko-KR")}원, {summary}
      </p>
    </>
  );
}
