// 두고푸드 물품 공급 계약서 서명(2026-12-29 관리자 요청 "공급사가 처음 로그인할 때 계좌번호·사업자등록증 등을 적잖아. 그때 이 계약서도
// 마우스 또는 글씨로 서명하게끔 하고, '이 공급사 계약서에 동의하였습니다'를 타이핑하면 최종 입점"):
// - SupplyContractDocument: 계약서 본문(당사자·조항·[별표] 거래 조건표) — 글은 공용 규칙 `@repo/shared/supply-contract` 그대로
// - SignaturePad: 마우스·손가락·펜으로 그리는 서명(투명 바탕 + 진한 잉크 PNG — 서버가 그림 크기·잉크를 한 번 더 봄)
// - SupplyContractSignForm: 서명 방법(직접 그리기 · 이름 입력) + 서명하는 분 + 동의 문구(붙여넣기 안 됨) → POST /api/supplier/contract/sign
// - SupplyContractGate: 입점 정보 다음 단계 창. 닫을 수 없고 '지금은 로그아웃'만 — 서명해야 공급사 센터를 씀(서버 /me의 contract.mustSign)
// - SupplyContractDialog: 내 정보 '공급 계약서' 칸(supplier-contract-card.tsx)에서 여는 닫을 수 있는 창 — 서명한 계약서 보기·인쇄, 서명 전·다시 서명할 때는 서명까지
// - SupplyContractPreviewPaper: 공급사 가입 화면(SupplierJoinPage.tsx)의 '공급 계약서 미리 보기' 창 안 — 로그인 전, 서명 없이 읽기·크게 보기·인쇄만
// - 단계 표시(① 입점 정보 등록 → ② 공급 계약서 서명)는 가벼운 supplier-contract-steps.tsx — 이 파일은 공급사 센터가 서명 창·계약서 창을 열 때만 불러옴
// - 계약서 크게 보기·인쇄(새 창, 브라우저 인쇄로 PDF 저장)는 `@/lib/supply-contract-print`(관리자 입점 정보 창도 같이 씀)
import { type FormEvent, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, Eraser, FileSignature, LogOut, PenLine, Printer, RefreshCw, Type, X } from "lucide-react";
import { toast } from "sonner";
import {
  SUPPLY_CONTRACT_AGREE_PHRASE,
  SUPPLY_CONTRACT_COMPANY,
  SUPPLY_SIGNATURE_MAX_CHARS,
  SUPPLY_SIGNER_NAME_MAX,
  SUPPLY_SIGNER_TITLE_MAX,
  SUPPLY_SIGNATURE_TYPE_LABELS,
  cleanSignerName,
  isAgreePhraseOk,
  paragraphMark,
  supplyContractDateText,
  supplyContractDateTimeText,
  supplyContractDoc,
  supplyContractSignProblem,
  type ContractPart,
  type ContractTermRow,
  type SupplyContractParties,
  type SupplyContractParty,
  type SupplyContractSignInput,
  type SupplyContractSignatureType,
  type SupplyContractSignatureView,
  type SupplyContractStatus,
  type SupplyContractView
} from "@repo/shared/supply-contract";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import { openSupplyContractPrint, printSignedContract } from "@/lib/supply-contract-print";
import { SupplierApiError, supplierGet, supplierPost } from "./supplier-api";
import { ContractSteps } from "./supplier-contract-steps";
import "./supplier-onboarding.css";
import "./supplier-contract-sign.css";

// ── 계약서 본문 ─────────────────────────────────────────────────────────

function PartyBox({ title, party, fallbackName }: { title: string; party: SupplyContractParty | null; fallbackName: string }) {
  const value = (text: string | undefined) => (text ? text : <span className="scs-blank" aria-label="비어 있음" />);
  return (
    <section className="scs-party">
      <h4>{title}</h4>
      <dl>
        <dt>상호</dt><dd>{value(party?.name || fallbackName)}</dd>
        <dt>대표자</dt><dd>{value(party?.representative)}</dd>
        <dt>사업자등록번호</dt><dd>{value(party?.businessNumber)}</dd>
        <dt>주소</dt><dd>{value(party?.address)}</dd>
      </dl>
    </section>
  );
}

function TermPart({ part }: { part: ContractPart }) {
  if (typeof part === "string") return <>{part}</>;
  if ("box" in part) return <span className="scs-box" aria-hidden="true" />;
  return <span className="scs-fill" style={{ minWidth: `${part.fill}em` }} aria-hidden="true" />;
}

/** 계약서 본문(공급사 센터 안에서 읽는 모양 — 인쇄용 HTML `buildSupplyContractHtml`과 같은 글·같은 순서) */
export function SupplyContractDocument({ version, rows, parties }: { version: string; rows: ContractTermRow[]; parties: SupplyContractParties | null }) {
  const logo = useBrandLogoSrc();
  const doc = supplyContractDoc(version) ?? supplyContractDoc();
  if (!doc) return null;
  return (
    <article className="scs-doc" aria-label={doc.title}>
      <header className="scs-doc-head">
        <img src={logo} alt="두고푸드" />
        <span>표준 계약서<br />버전 {doc.version}</span>
      </header>
      <h3 className="scs-doc-title">{doc.title}</h3>
      <p className="scs-doc-sub">{doc.subtitle}</p>
      <div className="scs-parties">
        <PartyBox title="회사" party={parties?.company ?? null} fallbackName={SUPPLY_CONTRACT_COMPANY} />
        <PartyBox title="공급사" party={parties?.supplier ?? null} fallbackName="" />
      </div>
      <p className="scs-preamble">{doc.preamble}</p>
      <section className="scs-highlights">
        <h4>핵심 조건 요약</h4>
        <ul>{doc.highlights.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
      {doc.articles.map((article) => (
        <section className="scs-article" key={article.no}>
          <h4>제{article.no}조 ({article.title})</h4>
          {article.paragraphs.map((paragraph, index) => {
            const mark = paragraphMark(index, article.paragraphs.length);
            return (
              <div className="scs-para-block" key={index}>
                <p className={mark ? "scs-para is-marked" : "scs-para"}>{mark ? `${mark} ` : ""}{paragraph.text}</p>
                {paragraph.items?.length
                  ? <ol className="scs-items">{paragraph.items.map((item, itemIndex) => <li key={itemIndex}>{itemIndex + 1}. {item}</li>)}</ol>
                  : null}
              </div>
            );
          })}
        </section>
      ))}
      <section className="scs-schedule">
        <h4>[별표] 거래 조건표</h4>
        <table className="scs-terms">
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>{row.lines.map((line, lineIndex) => <div className="scs-term-line" key={lineIndex}>{line.map((part, partIndex) => <TermPart part={part} key={partIndex} />)}</div>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="scs-closing">{doc.closing}</p>
    </article>
  );
}

// ── 서명 그리기 ──────────────────────────────────────────────────────────

type Point = [number, number];

const INK = "#111827";
const LINE_WIDTH = 2.6;
// 이보다 짧게 그리면(점 하나·짧은 줄) 서명으로 받지 않음 — 서버 잉크 검사(40점)보다 넉넉하게
const MIN_STROKE_PX = 36;
const MAX_PIXEL_RATIO = 2;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function inkStyle(context: CanvasRenderingContext2D) {
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = LINE_WIDTH;
  context.strokeStyle = INK;
  context.fillStyle = INK;
}

function drawDot(context: CanvasRenderingContext2D, at: Point, width: number, height: number) {
  context.beginPath();
  context.arc(at[0] * width, at[1] * height, LINE_WIDTH / 2, 0, Math.PI * 2);
  context.fill();
}

function drawStroke(context: CanvasRenderingContext2D, points: Point[], width: number, height: number) {
  if (points.length === 0) return;
  if (points.length === 1) {
    drawDot(context, points[0], width, height);
    return;
  }
  context.beginPath();
  context.moveTo(points[0][0] * width, points[0][1] * height);
  for (let index = 1; index < points.length; index += 1) context.lineTo(points[index][0] * width, points[index][1] * height);
  context.stroke();
}

type PadNote = "short" | "big" | null;

/** 마우스·손가락·펜 서명 칸. 다 그릴 때마다 PNG data URL(짧거나 비면 null)을 알려 줌 */
export function SignaturePad({ onChange, disabled }: { onChange: (dataUrl: string | null) => void; disabled?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokes = useRef<Point[][]>([]);
  const active = useRef<{ id: number; points: Point[] } | null>(null);
  const travelled = useRef(0);
  const size = useRef({ width: 0, height: 0 });
  const [hasInk, setHasInk] = useState(false);
  const [note, setNote] = useState<PadNote>(null);

  // 칸 크기에 맞춰 다시 그림(크기가 바뀌면 캔버스가 비므로 모든 획을 다시)
  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    const ratio = Math.min(MAX_PIXEL_RATIO, Math.max(1, window.devicePixelRatio || 1));
    const pixelWidth = Math.round(rect.width * ratio);
    const pixelHeight = Math.round(rect.height * ratio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, rect.width, rect.height);
    inkStyle(context);
    const all = active.current ? [...strokes.current, active.current.points] : strokes.current;
    for (const stroke of all) drawStroke(context, stroke, rect.width, rect.height);
    size.current = { width: rect.width, height: rect.height };
    return context;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    paint();
    if (typeof ResizeObserver === "undefined") {
      const onResize = () => { paint(); };
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    const observer = new ResizeObserver(() => { paint(); });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [paint]);

  const contextNow = () => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (size.current.width !== rect.width || size.current.height !== rect.height || canvas.width === 0) return paint();
    const context = canvas.getContext("2d");
    if (context) inkStyle(context);
    return context;
  };

  const exportSignature = (): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    let url = "";
    try {
      url = canvas.toDataURL("image/png");
    } catch {
      return null;
    }
    if (url.startsWith("data:image/png") && url.length <= SUPPLY_SIGNATURE_MAX_CHARS) return url;
    // 너무 크면 화면 크기(1배)로 한 번 더
    const { width, height } = size.current;
    if (!(width > 0 && height > 0)) return null;
    const small = document.createElement("canvas");
    small.width = Math.round(width);
    small.height = Math.round(height);
    const context = small.getContext("2d");
    if (!context) return null;
    inkStyle(context);
    for (const stroke of strokes.current) drawStroke(context, stroke, small.width, small.height);
    const smaller = small.toDataURL("image/png");
    return smaller.startsWith("data:image/png") && smaller.length <= SUPPLY_SIGNATURE_MAX_CHARS ? smaller : null;
  };

  const emit = () => {
    if (travelled.current < MIN_STROKE_PX) {
      setNote("short");
      onChange(null);
      return;
    }
    const url = exportSignature();
    setNote(url ? null : "big");
    onChange(url);
  };

  const pointIn = (rect: DOMRect, clientX: number, clientY: number): Point => [clamp01((clientX - rect.left) / rect.width), clamp01((clientY - rect.top) / rect.height)];

  const handleDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (disabled || active.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 잡지 못해도 그리기는 됨
    }
    const point = pointIn(rect, event.clientX, event.clientY);
    active.current = { id: event.pointerId, points: [point] };
    const context = contextNow();
    if (context) drawDot(context, point, rect.width, rect.height);
    if (!hasInk) setHasInk(true);
  };

  const handleMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const stroke = active.current;
    if (!stroke || stroke.id !== event.pointerId) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const native = event.nativeEvent;
    const coalesced = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const samples: Array<{ clientX: number; clientY: number }> = coalesced.length ? coalesced : [event];
    const context = contextNow();
    for (const sample of samples) {
      const point = pointIn(rect, sample.clientX, sample.clientY);
      const last = stroke.points[stroke.points.length - 1];
      const distance = Math.hypot((point[0] - last[0]) * rect.width, (point[1] - last[1]) * rect.height);
      if (distance < 0.8) continue;
      travelled.current += distance;
      stroke.points.push(point);
      if (context) {
        context.beginPath();
        context.moveTo(last[0] * rect.width, last[1] * rect.height);
        context.lineTo(point[0] * rect.width, point[1] * rect.height);
        context.stroke();
      }
    }
  };

  const finish = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const stroke = active.current;
    if (!stroke || stroke.id !== event.pointerId) return;
    active.current = null;
    strokes.current.push(stroke.points);
    emit();
  };

  const clear = () => {
    strokes.current = [];
    active.current = null;
    travelled.current = 0;
    setHasInk(false);
    setNote(null);
    paint();
    onChange(null);
  };

  const noteText = note === "short"
    ? "조금 더 크게, 이름 전체를 서명해 주세요."
    : note === "big"
      ? "서명 그림이 너무 커요. 지우고 다시 그려 주세요."
      : "마우스·손가락·펜 모두 돼요. 칸 안에 크게 써 주세요.";

  return (
    <div className={`scs-pad-wrap${disabled ? " is-disabled" : ""}`}>
      <div className="scs-pad">
        <span className="scs-pad-line" aria-hidden="true" />
        <canvas
          ref={canvasRef}
          className="scs-pad-canvas"
          role="img"
          aria-label="서명 칸 — 마우스나 손가락으로 서명해 주세요. 그리기가 어려우면 위에서 '이름 입력'을 고르세요."
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={finish}
          onPointerCancel={finish}
        />
        {!hasInk && <span className="scs-pad-hint" aria-hidden="true"><PenLine size={16} /> 여기에 서명해 주세요</span>}
      </div>
      <div className="scs-pad-foot">
        <small className={note ? "is-warn" : undefined} role="status" aria-live="polite">{noteText}</small>
        <button type="button" className="scs-pad-clear" onClick={clear} disabled={disabled || !hasInk}><Eraser size={14} aria-hidden="true" /> 지우고 다시 쓰기</button>
      </div>
    </div>
  );
}

// ── 서명 양식 ────────────────────────────────────────────────────────────

type ProblemField = "name" | "title" | "sign" | "phrase";

function problemField(problem: string): ProblemField | null {
  if (problem.startsWith("동의 문구")) return "phrase";
  if (problem.includes("직위")) return "title";
  if (problem.includes("이름")) return "name";
  if (problem.includes("서명")) return "sign";
  return null;
}

/** 서명 방법 · 서명하는 분 · 서명 · 동의 문구 → 서명 */
export function SupplyContractSignForm({ view, submitLabel, successText, onSigned, onStale }: {
  view: SupplyContractView;
  submitLabel?: string;
  /** 서명을 마친 뒤 알림 글(기본: 입점 환영) */
  successText?: string;
  onSigned: (next: SupplyContractView) => void;
  /** 계약서가 그사이 바뀌었다고 하면(409) 새로 읽기 */
  onStale: () => Promise<void> | void;
}) {
  const id = useId();
  const [method, setMethod] = useState<SupplyContractSignatureType>("draw");
  const [signerName, setSignerName] = useState(() => cleanSignerName(view.parties.supplier.representative).slice(0, SUPPLY_SIGNER_NAME_MAX));
  const [signerTitle, setSignerTitle] = useState("");
  const [drawn, setDrawn] = useState<string | null>(null);
  const [padKey, setPadKey] = useState(0);
  const [phrase, setPhrase] = useState("");
  const [pasteBlocked, setPasteBlocked] = useState(false);
  const [error, setError] = useState<{ field: ProblemField | null; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const phraseRef = useRef<HTMLInputElement | null>(null);
  const signRef = useRef<HTMLDivElement | null>(null);
  const phraseOk = isAgreePhraseOk(phrase);
  const typedName = cleanSignerName(signerName);

  useEffect(() => {
    if (!error?.field) return;
    if (error.field === "name") nameRef.current?.focus();
    else if (error.field === "title") titleRef.current?.focus();
    else if (error.field === "phrase") phraseRef.current?.focus();
    else signRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [error]);

  const blockPaste = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setPasteBlocked(true);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (method === "draw" && !drawn) {
      setError({ field: "sign", text: "서명 칸에 마우스나 손가락으로 서명해 주세요." });
      return;
    }
    const input: SupplyContractSignInput = {
      version: view.version,
      contentHash: view.contentHash,
      signerName: typedName,
      signerTitle: cleanSignerName(signerTitle) || null,
      signatureType: method,
      signatureImage: method === "draw" ? drawn : null,
      agreePhrase: phrase
    };
    const problem = supplyContractSignProblem(input);
    if (problem) {
      setError({ field: problemField(problem), text: problem });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await supplierPost<{ contract: SupplyContractView }>("/contract/sign", input);
      toast.success(successText ?? "공급 계약서 서명을 마쳤어요. 두고푸드 입점을 환영해요!");
      onSigned(result.contract);
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : "서명을 저장하지 못했어요. 잠시 뒤 다시 해 주세요.";
      if (err instanceof SupplierApiError && err.status === 409) {
        // 그사이 계약서·거래 조건이 바뀜 — 새 계약서를 읽고, 서명·동의 문구는 다시 받음
        setPhrase("");
        setDrawn(null);
        setPadKey((key) => key + 1);
        setError({ field: null, text: message });
        await onStale();
      } else {
        setError({ field: err instanceof SupplierApiError && err.status === 400 ? problemField(message) : null, text: message });
      }
    } finally {
      setSaving(false);
    }
  };

  const fieldClass = (field: ProblemField, extra = "") => `sob-field${extra}${error?.field === field ? " has-error" : ""}`;

  return (
    <form className="scs-form" onSubmit={(event) => void submit(event)} noValidate>
      <fieldset className="sob-group scs-group">
        <legend><FileSignature size={16} aria-hidden="true" /> 서명하기</legend>
        <div className="scs-methods" role="radiogroup" aria-label="서명 방법">
          <label className={method === "draw" ? "is-on" : undefined}>
            <input type="radio" name={`${id}-method`} value="draw" checked={method === "draw"} onChange={() => setMethod("draw")} disabled={saving} />
            <PenLine size={18} aria-hidden="true" />
            <span><b>직접 그리기</b><small>마우스·손가락·펜</small></span>
          </label>
          <label className={method === "typed" ? "is-on" : undefined}>
            <input type="radio" name={`${id}-method`} value="typed" checked={method === "typed"} onChange={() => setMethod("typed")} disabled={saving} />
            <Type size={18} aria-hidden="true" />
            <span><b>이름 입력</b><small>입력한 이름이 서명이 돼요</small></span>
          </label>
        </div>
        <div className="sob-grid">
          <div className={fieldClass("name")}>
            <label htmlFor={`${id}-name`}>서명하는 분 이름</label>
            <input
              ref={nameRef}
              id={`${id}-name`}
              value={signerName}
              maxLength={SUPPLY_SIGNER_NAME_MAX}
              autoComplete="name"
              placeholder="예: 홍길동"
              onChange={(event) => setSignerName(event.target.value)}
              aria-invalid={error?.field === "name" || undefined}
              disabled={saving}
            />
            <small>보통 대표자 이름으로 서명해요.</small>
          </div>
          <div className={fieldClass("title")}>
            <label htmlFor={`${id}-title`}>직위<span className="sob-optional">선택</span></label>
            <input
              ref={titleRef}
              id={`${id}-title`}
              value={signerTitle}
              maxLength={SUPPLY_SIGNER_TITLE_MAX}
              placeholder="예: 대표"
              onChange={(event) => setSignerTitle(event.target.value)}
              aria-invalid={error?.field === "title" || undefined}
              disabled={saving}
            />
          </div>
        </div>
        <div className={`scs-sign-area${error?.field === "sign" ? " has-error" : ""}`} ref={signRef}>
          {method === "draw"
            ? <SignaturePad key={padKey} onChange={setDrawn} disabled={saving} />
            : (
              <div className="scs-typed" aria-live="polite">
                <span className="scs-typed-label">서명 미리 보기</span>
                <span className={typedName ? "scs-typed-sign" : "scs-typed-sign is-empty"}>{typedName || "이름을 적으면 여기에 서명이 보여요"}</span>
              </div>
            )}
        </div>
      </fieldset>

      <fieldset className={`sob-group scs-group scs-agree${error?.field === "phrase" ? " has-error" : ""}`}>
        <legend><Check size={16} aria-hidden="true" /> 동의 문구 입력</legend>
        <p className="scs-agree-guide">
          아래 문구를 칸에 <b>직접 입력</b>해 주세요. 띄어쓰기·마침표는 상관없어요.
          <strong className="scs-agree-phrase" aria-hidden="true">{SUPPLY_CONTRACT_AGREE_PHRASE}</strong>
        </p>
        <div className="sob-field scs-agree-field">
          <label htmlFor={`${id}-phrase`} className="sr-only">동의 문구: {SUPPLY_CONTRACT_AGREE_PHRASE}</label>
          <input
            ref={phraseRef}
            id={`${id}-phrase`}
            value={phrase}
            placeholder="여기에 직접 입력해 주세요"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={100}
            onChange={(event) => setPhrase(event.target.value)}
            onPaste={blockPaste}
            onDrop={blockPaste}
            aria-invalid={error?.field === "phrase" || undefined}
            aria-describedby={`${id}-phrase-state`}
            disabled={saving}
          />
          <small id={`${id}-phrase-state`} className={phraseOk ? "scs-agree-ok" : pasteBlocked ? "scs-agree-warn" : undefined} aria-live="polite">
            {phraseOk
              ? <><Check size={14} aria-hidden="true" /> 동의 문구가 맞아요</>
              : pasteBlocked
                ? "붙여넣기는 안 돼요. 한 글자씩 직접 입력해 주세요."
                : "붙여넣기는 안 돼요."}
          </small>
        </div>
      </fieldset>

      {error && <p className="scs-error" role="alert">{error.text}</p>}
      <button type="submit" className="primary-action sob-submit scs-submit" disabled={saving}>
        <FileSignature size={17} aria-hidden="true" /> {saving ? "서명하는 중…" : submitLabel ?? "계약서에 서명하고 입점 마치기"}
      </button>
      <p className="scs-legal">
        서명하면 종이 계약서에 서명·날인한 것과 같은 효력이 있어요(전자서명법·전자문서법). 서명 일시·접속 정보(IP)·계약서 내용 확인값이 함께 보관되고(제3조),
        서명한 계약서는 공급사 센터 <b>내 정보</b>에서 언제든 보고 인쇄할 수 있어요.
      </p>
    </form>
  );
}

// ── 서명 창 ──────────────────────────────────────────────────────────────

function ContractPaper({ label = "계약서 전문", note, version, rows, parties, onPrint }: {
  label?: string;
  note: string;
  version: string;
  rows: ContractTermRow[];
  parties: SupplyContractParties | null;
  /** 크게 보기·인쇄 — 자료가 화면에 있으니 누른 자리에서 바로 새 창 */
  onPrint: () => void;
}) {
  return (
    <section className="scs-paper" aria-label={label}>
      <div className="scs-paper-bar">
        <div>
          <strong>{label}</strong>
          <small>{note}</small>
        </div>
        <button type="button" className="scs-print" onClick={onPrint}>
          <Printer size={15} aria-hidden="true" /> 크게 보기·인쇄
        </button>
      </div>
      <div className="scs-doc-scroll" tabIndex={0} role="region" aria-label="계약서 내용(위아래로 넘겨 읽기)">
        <SupplyContractDocument version={version} rows={rows} parties={parties} />
      </div>
    </section>
  );
}

/** 지금 계약서(서명 전 초안) 크게 보기·인쇄 */
function printDraft(view: SupplyContractView) {
  openSupplyContractPrint({ version: view.version, rows: view.rows, parties: view.parties });
}

/**
 * 공급사 가입 화면의 '공급 계약서 미리 보기'(2026-12-29 — 로그인 전 · 서명 없이 읽기만).
 * 가입 화면이 이 파일을 창을 열 때만 불러옵니다. 크게 보기·인쇄는 자료가 화면에 있으니 누른 자리에서 바로 새 창.
 */
export function SupplyContractPreviewPaper({ version, rows, parties, note }: {
  version: string;
  rows: ContractTermRow[];
  parties: SupplyContractParties | null;
  note: string;
}) {
  return <ContractPaper note={note} version={version} rows={rows} parties={parties} onPrint={() => openSupplyContractPrint({ version, rows, parties })} />;
}

type GateState = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; view: SupplyContractView };

function gateKicker(status: SupplyContractStatus, requested: boolean) {
  if (status === "terms_changed") return "거래 조건이 바뀌었어요 · 다시 서명해 주세요";
  if (status === "outdated") return "새 계약서가 나왔어요 · 다시 서명해 주세요";
  if (requested) return "두고푸드가 계약서 서명을 요청했어요";
  return "마지막 단계 · 공급 계약서 서명";
}

/** 입점 정보 다음: 닫을 수 없는 공급 계약서 서명 창(로그아웃만) */
/**
 * 업체 이름 + '와/과': 끝 글자에 받침이 있으면 '과'("봄날농원과"), 없으면 '와'("하나로와").
 * 끝 괄호·따옴표는 건너뛰고("봄날(주)와"), 숫자는 읽는 소리로("GS25와"), 한글·숫자로 끝나지 않으면 "와(과)".
 */
export function nameWithAnd(name: string) {
  const text = name.trim() || "공급사";
  const last = text.replace(/[\s)\]}）」』"'”’]+$/u, "").slice(-1);
  const code = last.charCodeAt(0) - 0xac00;
  let particle = "와(과)";
  if (code >= 0 && code < 11172) particle = code % 28 ? "과" : "와";
  else if (last === "㈜") particle = "와";
  else if (/^[0-9]$/.test(last)) particle = "2459".includes(last) ? "와" : "과";
  return `${text}${particle}`;
}

export function SupplyContractGate({ supplierName, initialStatus, infoLabel, onDone, onSignOut }: {
  supplierName: string;
  /** 공급사 센터가 이미 아는 서명 상태(/me) — 불러오는 동안 단계 표시를 정함 */
  initialStatus?: SupplyContractStatus;
  /** 단계 표시 첫 칸 이름 — 가입 링크에서 정보를 적은 공급사는 '입점 정보 확인'(2026-12-29) */
  infoLabel?: string;
  /** 서명했거나 서명할 필요가 없을 때(서버가 mustSign=false) — 공급사 센터의 계약서 상태를 바꿈 */
  onDone: (view: SupplyContractView) => void;
  onSignOut: () => void;
}) {
  const titleId = useId();
  const [state, setState] = useState<GateState>({ status: "loading" });
  const doneRef = useRef(onDone);
  useEffect(() => { doneRef.current = onDone; }, [onDone]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);

  const load = useCallback(async () => {
    try {
      const view = await supplierGet<SupplyContractView>("/contract");
      if (!view.ready || !view.mustSign) {
        doneRef.current(view);
        return;
      }
      setState({ status: "ok", view });
    } catch (err) {
      setState({ status: "error", message: err instanceof Error && err.message ? err.message : "계약서를 불러오지 못했어요." });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const view = state.status === "ok" ? state.view : null;
  const status = view?.status ?? initialStatus ?? "unsigned";
  const resign = status !== "unsigned";
  return (
    <div className="sup-payout-overlay sob-overlay scs-overlay" role="presentation">
      <section className="sup-payout-modal sob-modal scs-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="sob-head">
          <span className="sob-head-icon" aria-hidden="true"><FileSignature size={22} /></span>
          <div>
            <span className="sob-kicker">{gateKicker(status, Boolean(view?.requestedAt))}</span>
            <h2 id={titleId}>두고푸드 물품 공급 계약서</h2>
            <p>
              {nameWithAnd(supplierName)} {SUPPLY_CONTRACT_COMPANY}가 맺는 공급 계약서예요.{" "}
              {resign
                ? <>바뀐 계약서를 확인하고 <b>다시 서명</b>해 주시면 공급사 센터를 계속 쓸 수 있어요.</>
                : <>계약서를 읽고 <b>서명 + 동의 문구 입력</b>을 마치면 입점이 마무리돼요.</>}
            </p>
          </div>
        </header>
        {!resign && <ContractSteps current="contract" infoLabel={infoLabel} />}
        {state.status === "loading" && <p className="scs-loading" role="status">계약서를 불러오는 중…</p>}
        {state.status === "error" && (
          <div className="scs-load-error" role="alert">
            <p>{state.message}</p>
            <button type="button" onClick={() => { setState({ status: "loading" }); void load(); }}><RefreshCw size={14} aria-hidden="true" /> 다시 불러오기</button>
          </div>
        )}
        {view && (
          <>
            <ContractPaper version={view.version} rows={view.rows} parties={view.parties} note={`버전 ${view.version} · 끝까지 읽은 뒤 서명해 주세요`} onPrint={() => printDraft(view)} />
            <SupplyContractSignForm
              view={view}
              submitLabel={resign ? "다시 서명하기" : undefined}
              successText={resign ? "바뀐 계약서에 다시 서명했어요. 고마워요!" : undefined}
              onSigned={(next) => doneRef.current(next)}
              onStale={load}
            />
          </>
        )}
        <button type="button" className="sup-payout-signout" onClick={onSignOut}><LogOut size={14} aria-hidden="true" /> 지금은 로그아웃</button>
      </section>
    </div>
  );
}

// ── 내 정보 '공급 계약서' — 닫을 수 있는 보기·서명 창 ────────────────────

/** 서명한 내용(서명 그림 또는 이름 서명 · 서명한 분 · 서명 방법 · 때 · 동의 문구) */
function SignedSummary({ signature }: { signature: SupplyContractSignatureView }) {
  const drawn = signature.signatureType === "draw" && signature.signatureImage;
  return (
    <section className="scs-signed" aria-label="서명한 내용">
      <div className="scs-signed-mark">
        {drawn
          ? <img src={signature.signatureImage as string} alt={`${signature.signerName} 서명`} />
          : <span className="scs-typed-sign">{signature.signatureText || signature.signerName}</span>}
      </div>
      <dl className="scs-signed-list">
        <div><dt>서명한 분</dt><dd>{signature.signerName}{signature.signerTitle ? ` · ${signature.signerTitle}` : ""}</dd></div>
        <div><dt>서명 방법</dt><dd>{SUPPLY_SIGNATURE_TYPE_LABELS[signature.signatureType]}</dd></div>
        <div><dt>서명한 때</dt><dd>{supplyContractDateTimeText(signature.signedAt)}</dd></div>
        <div><dt>계약서 버전</dt><dd>{signature.version}</dd></div>
        <div className="is-wide"><dt>동의 문구</dt><dd><Check size={14} aria-hidden="true" /> {signature.agreePhrase}</dd></div>
      </dl>
    </section>
  );
}

function dialogKicker(view: SupplyContractView | null) {
  if (!view) return "공급 계약서";
  if (!view.ready) return "준비 중";
  if (view.status === "signed") return view.signature ? `서명 완료 · ${supplyContractDateText(view.signature.signedAt)}` : "서명 완료";
  if (view.status === "unsigned") return view.requestedAt ? "두고푸드가 계약서 서명을 요청했어요" : "아직 서명 전이에요";
  return gateKicker(view.status, Boolean(view.requestedAt));
}

/** 내 정보 '공급 계약서' 칸에서 여는 창: 서명한 계약서 보기·인쇄, 서명 전·다시 서명할 때는 서명까지(닫기 · Esc) */
export function SupplyContractDialog({ supplierName, startSign = false, onSigned, onClose }: {
  supplierName: string;
  /** '서명하기'로 열었으면 바로 서명 칸 */
  startSign?: boolean;
  /** 서명을 마치면 — 공급사 센터의 계약서 상태를 바꿈(창은 서명한 계약서 보기로 바뀜) */
  onSigned: (view: SupplyContractView) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<GateState>({ status: "loading" });
  const [signing, setSigning] = useState(startSign);
  const closeRef = useRef(onClose);
  const signedRef = useRef(onSigned);
  useEffect(() => {
    closeRef.current = onClose;
    signedRef.current = onSigned;
  }, [onClose, onSigned]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      // 한글 입력 중(조합 중) Esc는 글자 취소라 창을 닫지 않음
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const load = useCallback(async () => {
    try {
      setState({ status: "ok", view: await supplierGet<SupplyContractView>("/contract") });
    } catch (err) {
      setState({ status: "error", message: err instanceof Error && err.message ? err.message : "계약서를 불러오지 못했어요." });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const view = state.status === "ok" ? state.view : null;
  const signature = view?.signature ?? null;
  const status = view?.status ?? "unsigned";
  const canSign = Boolean(view?.ready) && status !== "signed";
  const resign = status !== "unsigned";
  return (
    <div className="sup-payout-overlay sob-overlay scs-overlay" role="presentation">
      <section ref={panelRef} tabIndex={-1} className="sup-payout-modal sob-modal scs-modal scs-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button type="button" className="scs-close" onClick={onClose} aria-label="계약서 창 닫기"><X size={18} aria-hidden="true" /></button>
        <header className="sob-head">
          <span className="sob-head-icon" aria-hidden="true"><FileSignature size={22} /></span>
          <div>
            <span className="sob-kicker">{dialogKicker(view)}</span>
            <h2 id={titleId}>두고푸드 물품 공급 계약서</h2>
            <p>
              {status === "signed"
                ? <>{nameWithAnd(supplierName)} {SUPPLY_CONTRACT_COMPANY}가 맺은 공급 계약서예요. 서명한 그대로 언제든 다시 보고, 인쇄하거나 PDF로 저장할 수 있어요.</>
                : <>{nameWithAnd(supplierName)} {SUPPLY_CONTRACT_COMPANY}가 맺는 공급 계약서예요. 계약서를 읽고 <b>서명 + 동의 문구 입력</b>을 마치면 서명이 끝나요.</>}
            </p>
          </div>
        </header>
        {state.status === "loading" && <p className="scs-loading" role="status">계약서를 불러오는 중…</p>}
        {state.status === "error" && (
          <div className="scs-load-error" role="alert">
            <p>{state.message}</p>
            <button type="button" onClick={() => { setState({ status: "loading" }); void load(); }}><RefreshCw size={14} aria-hidden="true" /> 다시 불러오기</button>
          </div>
        )}
        {view && !view.ready && <p className="scs-dialog-note" role="status">계약서 서명은 아직 준비 중이에요. 준비되면 여기에서 보고 서명할 수 있어요.</p>}
        {view && view.ready && canSign && signing && (
          <>
            <ContractPaper version={view.version} rows={view.rows} parties={view.parties} note={`버전 ${view.version} · 끝까지 읽은 뒤 서명해 주세요`} onPrint={() => printDraft(view)} />
            <SupplyContractSignForm
              view={view}
              submitLabel={resign ? "다시 서명하기" : "서명하기"}
              successText={resign ? "바뀐 계약서에 다시 서명했어요. 고마워요!" : "공급 계약서 서명을 마쳤어요. 고마워요!"}
              onSigned={(next) => {
                setSigning(false);
                setState({ status: "ok", view: next });
                signedRef.current(next);
              }}
              onStale={load}
            />
          </>
        )}
        {view && view.ready && !(canSign && signing) && (
          <>
            {canSign && (
              <div className="scs-dialog-alert">
                <p>
                  {status === "unsigned"
                    ? "아직 서명하지 않았어요. 계약서를 읽고 서명해 주세요."
                    : status === "terms_changed"
                      ? "서명한 뒤 거래 조건이 바뀌었어요. 바뀐 계약서를 확인하고 다시 서명해 주세요."
                      : "서명한 뒤 새 계약서가 나왔어요. 바뀐 계약서를 확인하고 다시 서명해 주세요."}
                </p>
                <button type="button" className="primary-action" onClick={() => setSigning(true)}><PenLine size={15} aria-hidden="true" /> {resign ? "다시 서명하기" : "서명하기"}</button>
              </div>
            )}
            {signature && <SignedSummary signature={signature} />}
            {signature
              ? <ContractPaper label="서명한 계약서 전문" version={signature.version} rows={signature.rows} parties={signature.parties} note={`${supplyContractDateText(signature.signedAt)} 서명 · 버전 ${signature.version}`} onPrint={() => printSignedContract(signature)} />
              : <ContractPaper version={view.version} rows={view.rows} parties={view.parties} note={`버전 ${view.version} · 서명 전 계약서`} onPrint={() => printDraft(view)} />}
          </>
        )}
        <button type="button" className="sup-payout-signout scs-dialog-close" onClick={onClose}><X size={14} aria-hidden="true" /> 닫기</button>
      </section>
    </div>
  );
}
