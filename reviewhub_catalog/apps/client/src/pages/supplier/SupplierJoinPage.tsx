// 공급사 가입(/supplier/join#t=…) — 2026-12-17 처음(아이디·비밀번호만) · 2026-12-29 관리자 요청으로 다시 씀:
// "입점하고 싶다고 하면 그 업체한테 URL(공급사 회원 가입 링크)을 주고, 거기에 원하는 ID·비밀번호, 정산받을 계좌번호·은행·세금계산서 이메일,
//  사업자등록증 사본·통장 사본 첨부까지 다 입력해야 공급사로 입점이 들어가고 … 가입이 끝나면 ID·비밀번호로 들어와 앞서 쓴 정보는 자동 완성,
//  대신 공급사 계약서에 서명해야 최종 승인"
// - '공급사 계약서 전달' 메일의 버튼으로 들어옵니다. 링크 토큰은 주소 # 뒤에 있어 서버 기록에 남지 않고, 읽자마자 주소에서 지웁니다(이 탭에만 기억).
// - 다섯 단계: ① 아이디·비밀번호('다음'에서 서버에 쓸 수 있는 아이디인지 물어봄) ② 사업자 정보 + 사업자등록증 사진 ③ 연락처·세금계산서 이메일
//   ④ 정산 계좌 + 통장 사본 사진 ⑤ 확인(적은 내용 · 계약 주요 조건 · 계약서 미리 보기) → 가입하기. 칸·서류 부품은 첫 로그인 창과 같은 supplier-onboarding-fields.tsx.
// - 서류 사진은 고르는 순간 서류마다 따로 올립니다(Vercel 요청 크기 한도) — 화면을 새로 열어도 이 링크로 올린 서류는 그대로(`join.docs`).
// - 가입해도 바로 로그인하지 않습니다: '로그인하기' → 공급사 로그인 화면(아이디 채워 둠) → 첫 로그인에 적어 준 정보 확인 → 공급 계약서 서명(최종 승인) → 튜토리얼.
import { type FormEvent, lazy, type ReactNode, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Building2,
  Camera,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Landmark,
  LogIn,
  Mail,
  Phone,
  ShieldCheck,
  Store,
  X
} from "lucide-react";
import {
  SUPPLIER_DOC_KINDS,
  SUPPLIER_DOC_LABELS,
  SUPPLIER_DOC_RULE_TEXT,
  SUPPLIER_JOIN_PASSWORD_MIN,
  joinPasswordProblem,
  joinUsernameProblem,
  type SupplierDocKind,
  type SupplierDocView,
  type SupplierJoinView
} from "@repo/shared/supplier-onboarding";
import { supplyContractKeyLines, type SupplyContractPreviewView } from "@repo/shared/supply-contract";
import { COMMON_BANKS } from "@repo/shared/supplier-invoice";
import { apiFetch } from "@/lib/api";
import { rememberLoginTab, signOutEverywhere } from "@/lib/center-login";
import { useBrandLogoSrc } from "@/lib/brand-logo";
import {
  DocField,
  ONBOARDING_LABELS,
  ONBOARDING_ORDER,
  OnboardingTextField,
  checkOnboardingDraft,
  formatBusinessInput,
  onboardingDraftOf,
  type OnboardingDraft,
  type OnboardingErrors,
  type OnboardingTextKey
} from "./supplier-onboarding-fields";
import "./supplier-join.css";

// 계약서 본문은 '미리 보기'를 누를 때만 받음(가입 화면 첫 파일을 가볍게)
const SupplyContractPreviewPaper = lazy(() => import("./supplier-contract-sign").then((module) => ({ default: module.SupplyContractPreviewPaper })));

const TOKEN_KEY = "doogo:supplier-join-token";
const JSON_HEADERS = { "Content-Type": "application/json" };

/** 주소 #t= 에서 토큰을 꺼내고 주소에서는 지움(새로 고쳐도 이 탭에서는 이어지게 sessionStorage에) */
export function takeJoinToken(): string {
  let token = "";
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    token = hash.get("t")?.trim() ?? "";
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    } else {
      token = sessionStorage.getItem(TOKEN_KEY) ?? "";
    }
  } catch {
    // 저장이 막힌 브라우저: 주소의 토큰만 씀
  }
  return token;
}

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.");
  return payload.data;
}

function untilText(iso: string) {
  const date = new Date(iso);
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

const STOP_TEXT: Record<Exclude<SupplierJoinView["status"], "ok" | "used">, { title: string; body: string }> = {
  expired: { title: "링크 기간이 지났어요", body: "가입 링크는 14일 동안 쓸 수 있어요. 받으신 메일에 답장하시거나 두고푸드 담당자에게 다시 보내 달라고 말씀해 주세요." },
  replaced: { title: "새 링크를 보내 드렸어요", body: "더 최근에 받은 공급사 계약서 전달 메일이 있어요. 가장 최근 메일의 '계약서 확인하고 가입하기' 버튼을 눌러 주세요." },
  invalid: { title: "링크를 확인할 수 없어요", body: "메일의 '계약서 확인하고 가입하기' 버튼을 다시 눌러 주세요. 주소를 복사했다면 끝까지 모두 붙여 넣었는지 확인해 주세요." },
  disabled: { title: "지금은 가입할 수 없어요", body: "잠시 후 다시 시도해 주세요. 계속 안 되면 두고푸드 담당자에게 알려 주세요." },
  stopped: { title: "거래가 멈춘 공급사예요", body: "두고푸드 담당자에게 문의해 주세요." }
};

type StepKey = "account" | "business" | "contact" | "bank" | "review";
const STEPS: Array<{ key: StepKey; label: string; title: string; hint: string }> = [
  { key: "account", label: "아이디", title: "아이디·비밀번호 만들기", hint: "공급사 센터에 로그인할 때 쓸 아이디와 비밀번호예요." },
  { key: "business", label: "사업자", title: "사업자 정보", hint: "사업자등록증에 적힌 그대로 적어 주세요. 세금계산서와 공급 계약서에 들어가요." },
  { key: "contact", label: "연락처", title: "연락처 · 세금계산서", hint: "주문·정산 연락을 받을 번호와 세금계산서를 받을 이메일이에요." },
  { key: "bank", label: "정산 계좌", title: "정산 받을 계좌", hint: "두고푸드가 정산 대금을 보내 드릴 통장이에요. 통장 사본과 같은지 확인해 주세요." },
  { key: "review", label: "확인", title: "확인하고 가입하기", hint: "적은 내용과 계약 주요 조건을 확인한 뒤 가입해 주세요." }
];
const STEP_INDEX: Record<StepKey, number> = { account: 0, business: 1, contact: 2, bank: 3, review: 4 };
type FieldStep = "business" | "contact" | "bank";
const STEP_FIELDS: Record<FieldStep, OnboardingTextKey[]> = {
  business: ["businessNumber", "representative", "bizType", "bizItem", "address"],
  contact: ["csPhone", "mobile", "taxEmail", "homepage"],
  bank: ["bankName", "accountHolder", "accountNumber"]
};
const STEP_DOC: Partial<Record<StepKey, SupplierDocKind>> = { business: "businessLicense", bank: "bankbook" };
const DOC_STEP: Record<SupplierDocKind, StepKey> = { businessLicense: "business", bankbook: "bank" };
const WIDE_FIELDS: ReadonlySet<OnboardingTextKey> = new Set<OnboardingTextKey>(["address", "taxEmail", "homepage", "accountNumber"]);

function isFieldStep(key: StepKey): key is FieldStep {
  return key === "business" || key === "contact" || key === "bank";
}

function stepOfField(key: OnboardingTextKey): FieldStep {
  if (STEP_FIELDS.business.includes(key)) return "business";
  if (STEP_FIELDS.contact.includes(key)) return "contact";
  return "bank";
}

function docMissingText(kind: SupplierDocKind) {
  return `${SUPPLIER_DOC_LABELS[kind]} 사진을 올려 주세요.`;
}

/** 위 단계 표시(지난 단계는 눌러서 돌아감 · 휴대폰은 지금 단계 이름만) */
function JoinSteps({ current, onPick }: { current: number; onPick: (index: number) => void }) {
  return (
    <ol className="sjn-steps" aria-label="가입 단계">
      {STEPS.map((step, index) => {
        const inner = <><b>{index < current ? <CheckCircle2 size={14} aria-hidden="true" /> : index + 1}</b><span>{step.label}</span></>;
        return (
          <li key={step.key} className={index < current ? "is-done" : index === current ? "is-current" : ""} aria-current={index === current ? "step" : undefined}>
            {index < current
              ? <button type="button" onClick={() => onPick(index)} aria-label={`${index + 1}단계 ${step.label}(으)로 돌아가기`}>{inner}</button>
              : <span className="sjn-step-item">{inner}</span>}
          </li>
        );
      })}
    </ol>
  );
}

const JOURNEY = ["가입", "로그인", "계약서 서명", "튜토리얼"];
/** 가입이 끝난 뒤 할 일(가입 ✓ → 로그인 → 계약서 서명 → 튜토리얼) */
function JourneySteps() {
  return (
    <ol className="sjn-journey" aria-label="앞으로 할 일">
      {JOURNEY.map((label, index) => (
        <li key={label} className={index === 0 ? "is-done" : index === 1 ? "is-current" : ""} aria-current={index === 1 ? "step" : undefined}>
          <b>{index === 0 ? <CheckCircle2 size={14} aria-hidden="true" /> : index + 1}</b><span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

function Rule({ ok, text }: { ok: boolean; text: string }) {
  return <li className={ok ? "is-ok" : ""}>{ok ? <CheckCircle2 size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}{text}</li>;
}

/** 확인 단계의 묶음 하나(제목 · 고치기 · 칸들) */
function SummaryBlock({ icon, title, onEdit, rows }: { icon: ReactNode; title: string; onEdit: () => void; rows: Array<[string, ReactNode]> }) {
  return (
    <section className="sjn-summary-block">
      <header>
        <h3>{icon}{title}</h3>
        <button type="button" className="sjn-edit" onClick={onEdit} aria-label={`${title} 고치기`}>고치기</button>
      </header>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value === "" || value === null || value === undefined ? <span className="sjn-empty">비워 둠</span> : value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type PreviewState = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; contract: SupplyContractPreviewView };

/** 가입 전 공급 계약서 미리 보기(지금 거래 조건으로 채운 계약서 · 서명은 로그인한 뒤) */
function ContractPreviewDialog({ token, onClose }: { token: string; onClose: () => void }) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<PreviewState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ status: "loading" });
    void apiFetch("/supplier-join/contract", { method: "POST", auth: false, silent: true, headers: JSON_HEADERS, body: JSON.stringify({ token }) })
      .then((response) => readData<{ contract: SupplyContractPreviewView }>(response))
      .then((data) => { if (active) setState({ status: "ok", contract: data.contract }); })
      .catch((failure) => { if (active) setState({ status: "error", message: failure instanceof Error ? failure.message : "계약서를 불러오지 못했어요." }); });
    return () => { active = false; };
  }, [token, attempt]);

  // Esc로 닫기 · 뒤 화면 스크롤 잠금 · 닫으면 연 버튼으로 돌아감
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      opener?.focus();
    };
  }, [onClose]);

  const loading = <div className="sjn-loading"><div className="spinner" /><span>계약서를 불러오는 중…</span></div>;
  return (
    <div className="sjn-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="sjn-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="sjn-dialog-head">
          <div>
            <p>가입 전에 읽어 보세요</p>
            <h2 id={titleId}>{state.status === "ok" ? state.contract.title : "공급 계약서 미리 보기"}</h2>
          </div>
          <button ref={closeRef} type="button" className="sjn-dialog-close" onClick={onClose} aria-label="계약서 미리 보기 닫기"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="sjn-dialog-body">
          {state.status === "loading" && loading}
          {state.status === "error" && (
            <div className="sjn-dialog-error" role="alert">
              <p>{state.message}</p>
              <button type="button" className="sjn-secondary" onClick={() => setAttempt((value) => value + 1)}>다시 불러오기</button>
            </div>
          )}
          {state.status === "ok" && (
            <Suspense fallback={loading}>
              <SupplyContractPreviewPaper
                version={state.contract.version}
                rows={state.contract.rows}
                parties={state.contract.parties}
                note="지금 거래 조건으로 채운 계약서예요. 서명은 가입하고 로그인한 뒤에 해요."
              />
            </Suspense>
          )}
        </div>
        <footer className="sjn-dialog-foot">
          <p>서명은 가입하고 처음 로그인할 때 해요.</p>
          <button type="button" className="sjn-primary" onClick={onClose}>확인했어요</button>
        </footer>
      </section>
    </div>
  );
}

type DocMap = Partial<Record<SupplierDocKind, SupplierDocView>>;
type DocErrors = Partial<Record<SupplierDocKind, string>>;

export function SupplierJoinPage() {
  const navigate = useNavigate();
  const logoSrc = useBrandLogoSrc();
  const idBase = useId();
  const cardRef = useRef<HTMLElement>(null);
  const [token] = useState(takeJoinToken);
  const [join, setJoin] = useState<SupplierJoinView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState(0);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [draft, setDraft] = useState<OnboardingDraft | null>(null);
  const [errors, setErrors] = useState<OnboardingErrors>({});
  const [docs, setDocs] = useState<DocMap>({});
  const [docErrors, setDocErrors] = useState<DocErrors>({});
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [done, setDone] = useState<{ username: string; supplierName: string } | null>(null);
  // 미리 보기 창의 Esc·포커스 효과가 화면이 다시 그려질 때마다 다시 돌지 않게 같은 함수를 넘김
  const closePreview = useCallback(() => setPreviewOpen(false), []);

  useEffect(() => {
    document.title = "공급사 가입 · 두고푸드";
    if (!token) {
      setJoin({ status: "invalid" });
      return;
    }
    let active = true;
    void apiFetch("/supplier-join/info", { method: "POST", auth: false, silent: true, headers: JSON_HEADERS, body: JSON.stringify({ token }) })
      .then((response) => readData<{ join: SupplierJoinView }>(response))
      .then((data) => {
        if (!active) return;
        setJoin(data.join);
        if (data.join.status === "ok") {
          setUsername(data.join.suggestion);
          setDocs(data.join.docs ?? {});
          // 입점 신청 때 적은 사업자 정보·연락처는 미리 채움 — 정산 계좌는 공급사가 직접 적음(채우지 않음)
          const prefill = data.join.prefill;
          setDraft(onboardingDraftOf({ info: prefill.info, businessNumber: prefill.businessNumber ? formatBusinessInput(prefill.businessNumber) : null, bank: null }));
        }
      })
      .catch((failure) => { if (active) setLoadError(failure instanceof Error ? failure.message : "링크를 확인하지 못했어요."); });
    return () => { active = false; };
  }, [token]);

  const cleanUsername = username.trim().toLowerCase();
  const checks = {
    username: !joinUsernameProblem(cleanUsername),
    length: password.length >= SUPPLIER_JOIN_PASSWORD_MIN,
    mix: /[A-Za-z]/.test(password) && /\d/.test(password),
    same: password.length > 0 && password === confirm
  };

  /** 단계를 옮기고 맨 위로 — 고칠 칸이 있으면 그 칸에, 없으면 단계 제목에 초점 */
  const goStep = (index: number, focusName?: string) => {
    setStep(index);
    setSubmitError("");
    window.setTimeout(() => {
      const card = cardRef.current;
      if (!card) return;
      try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* 오래된 브라우저 */ }
      const target = focusName
        ? card.querySelector<HTMLElement>(`[name="${focusName}"]`) ?? card.querySelector<HTMLElement>(`.sob-doc[data-doc="${focusName}"] button`)
        : card.querySelector<HTMLElement>(".sjn-step-title");
      target?.focus({ preventScroll: !focusName });
    }, 0);
  };

  const change = (key: OnboardingTextKey, value: string) => {
    setDraft((current) => (current ? { ...current, [key]: key === "businessNumber" ? formatBusinessInput(value) : value } : current));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setSubmitError("");
  };

  const onDoc = (doc: SupplierDocView) => {
    setDocs((current) => ({ ...current, [doc.kind]: doc }));
    setDocErrors((current) => {
      const next = { ...current };
      delete next[doc.kind];
      return next;
    });
    setSubmitError("");
  };

  const upload = async (kind: SupplierDocKind, file: File) => {
    const form = new FormData();
    form.append("token", token);
    form.append("file", file);
    const data = await readData<{ document: SupplierDocView }>(await apiFetch(`/supplier-join/documents/${kind}`, { method: "POST", auth: false, silent: true, body: form }));
    return data.document;
  };

  /** 아이디·비밀번호 칸 확인(서버에 묻기 전) — 틀린 까닭과 고칠 칸 */
  const accountProblem = (): { message: string; field: "username" | "password" | "confirm" } | null => {
    const usernameProblem = joinUsernameProblem(cleanUsername);
    if (usernameProblem) return { message: usernameProblem, field: "username" };
    const passwordProblem = joinPasswordProblem(password, cleanUsername);
    if (passwordProblem) return { message: passwordProblem, field: "password" };
    if (password !== confirm) return { message: "비밀번호와 확인 칸이 서로 달라요.", field: "confirm" };
    return null;
  };

  const checkAccount = async () => {
    const problem = accountProblem();
    if (problem) {
      setAccountError(problem.message);
      goStep(0, problem.field);
      return;
    }
    setBusy(true);
    setAccountError("");
    let available = false;
    try {
      const data = await readData<{ check: { username: string; available: boolean; message: string | null } }>(await apiFetch("/supplier-join/username", {
        method: "POST",
        auth: false,
        silent: true,
        headers: JSON_HEADERS,
        body: JSON.stringify({ token, username: cleanUsername })
      }));
      available = data.check.available;
      if (!available) setAccountError(data.check.message ?? "이 아이디는 쓸 수 없어요. 다른 아이디를 정해 주세요.");
    } catch (failure) {
      setAccountError(failure instanceof Error ? failure.message : "아이디를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
    if (available) goStep(1);
    else goStep(0, "username");
  };

  /** 사업자·연락처·정산 계좌 단계 확인 — 그 단계 칸·서류만 */
  const checkFieldStep = (key: FieldStep, current: OnboardingDraft) => {
    const all = checkOnboardingDraft(current);
    const stepErrors: OnboardingErrors = {};
    for (const field of STEP_FIELDS[key]) if (all[field]) stepErrors[field] = all[field];
    setErrors(stepErrors);
    const kind = STEP_DOC[key];
    const missing = kind && !docs[kind] ? kind : null;
    if (kind) {
      setDocErrors((previous) => {
        const next = { ...previous };
        if (missing) next[kind] = docMissingText(kind);
        else delete next[kind];
        return next;
      });
    }
    const firstField = STEP_FIELDS[key].find((field) => stepErrors[field]);
    if (firstField) {
      goStep(STEP_INDEX[key], firstField);
      return false;
    }
    if (missing) {
      goStep(STEP_INDEX[key], missing);
      return false;
    }
    return true;
  };

  /** 서버가 거절한 까닭으로 고칠 단계 찾기 */
  const showServerProblem = (message: string) => {
    if (/아이디|비밀번호/.test(message)) {
      setAccountError(message);
      goStep(0, /비밀번호/.test(message) && !/아이디/.test(message) ? "password" : "username");
      return;
    }
    if (/사진을 올려/.test(message)) {
      const kinds = SUPPLIER_DOC_KINDS.filter((kind) => message.includes(SUPPLIER_DOC_LABELS[kind]));
      if (kinds.length > 0) {
        setDocs((current) => {
          const next = { ...current };
          for (const kind of kinds) delete next[kind];
          return next;
        });
        setDocErrors(Object.fromEntries(kinds.map((kind) => [kind, docMissingText(kind)])) as DocErrors);
        goStep(STEP_INDEX[DOC_STEP[kinds[0]]], kinds[0]);
        return;
      }
    }
    const field = ONBOARDING_ORDER.find((key) => message.includes(ONBOARDING_LABELS[key]));
    if (field) {
      setErrors({ [field]: message });
      goStep(STEP_INDEX[stepOfField(field)], field);
      return;
    }
    setSubmitError(message);
  };

  const submitJoin = async (current: OnboardingDraft) => {
    // 앞 단계로 돌아가 고쳤을 수 있으니 모두 다시 확인
    const problem = accountProblem();
    if (problem) {
      setAccountError(problem.message);
      goStep(0, problem.field);
      return;
    }
    const all = checkOnboardingDraft(current);
    const firstBad = ONBOARDING_ORDER.find((key) => all[key]);
    if (firstBad) {
      setErrors(all);
      goStep(STEP_INDEX[stepOfField(firstBad)], firstBad);
      return;
    }
    const missingDoc = SUPPLIER_DOC_KINDS.find((kind) => !docs[kind]);
    if (missingDoc) {
      setDocErrors({ [missingDoc]: docMissingText(missingDoc) });
      goStep(STEP_INDEX[DOC_STEP[missingDoc]], missingDoc);
      return;
    }
    setBusy(true);
    setSubmitError("");
    try {
      const result = await readData<{ username: string; supplierName: string }>(await apiFetch("/supplier-join", {
        method: "POST",
        auth: false,
        silent: true,
        headers: JSON_HEADERS,
        body: JSON.stringify({ token, username: cleanUsername, password, ...current })
      }));
      try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* 저장 막힘 */ }
      // 다른 계정으로 로그인해 있었으면 나가 둠 — 로그인 화면에서 만든 아이디로 들어오게
      await signOutEverywhere().catch(() => undefined);
      rememberLoginTab("supplier");
      setPassword("");
      setConfirm("");
      setDone(result);
      try { window.scrollTo({ top: 0 }); } catch { /* 오래된 브라우저 */ }
    } catch (failure) {
      showServerProblem(failure instanceof Error ? failure.message : "가입하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const next = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !draft) return;
    const key = STEPS[step].key;
    if (key === "account") {
      await checkAccount();
      return;
    }
    if (key === "review") {
      await submitJoin(draft);
      return;
    }
    if (isFieldStep(key) && checkFieldStep(key, draft)) goStep(step + 1);
  };

  const field = (key: OnboardingTextKey, list?: string) => draft && (
    <OnboardingTextField key={key} idBase={idBase} name={key} value={draft[key]} error={errors[key]} onChange={change} wide={WIDE_FIELDS.has(key)} list={list} />
  );

  const docField = (kind: SupplierDocKind) => (
    <DocField kind={kind} doc={docs[kind]} onUploaded={onDoc} error={docErrors[kind]} upload={upload} />
  );

  const docRule = <p className="sob-rule"><Camera size={15} aria-hidden="true" /><span><b>서류 사진</b> {SUPPLIER_DOC_RULE_TEXT}</span></p>;

  const stepBody = (view: Extract<SupplierJoinView, { status: "ok" }>, current: OnboardingDraft) => {
    const key = STEPS[step].key;
    if (key === "account") {
      return (
        <>
          <div className="sjn-field">
            <label htmlFor="sjn-username">아이디</label>
            <input id="sjn-username" name="username" value={username} onChange={(event) => { setUsername(event.target.value.toLowerCase()); setAccountError(""); }} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={30} placeholder="영문 소문자·숫자 3~30자" aria-describedby="sjn-username-rule" />
            <small id="sjn-username-rule">영문 소문자·숫자·밑줄(_)·마침표(.)로 3~30자 · 로그인할 때 써요</small>
          </div>
          <div className="sjn-field">
            <label htmlFor="sjn-password">비밀번호</label>
            <span className="sjn-password">
              <input id="sjn-password" name="password" type={showPassword ? "text" : "password"} value={password} onChange={(event) => { setPassword(event.target.value); setAccountError(""); }} autoComplete="new-password" maxLength={128} placeholder={`${SUPPLIER_JOIN_PASSWORD_MIN}자 이상, 영문과 숫자 섞기`} />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 보기"}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </span>
          </div>
          <div className="sjn-field">
            <label htmlFor="sjn-confirm">비밀번호 확인</label>
            <input id="sjn-confirm" name="confirm" type={showPassword ? "text" : "password"} value={confirm} onChange={(event) => { setConfirm(event.target.value); setAccountError(""); }} autoComplete="new-password" maxLength={128} placeholder="한 번 더 써 주세요" />
          </div>
          <ul className="sjn-rules" aria-label="확인할 것">
            <Rule ok={checks.username} text="아이디 모양(영문 소문자·숫자 3~30자)" />
            <Rule ok={checks.length} text={`비밀번호 ${SUPPLIER_JOIN_PASSWORD_MIN}자 이상`} />
            <Rule ok={checks.mix} text="영문과 숫자를 함께" />
            <Rule ok={checks.same} text="비밀번호 확인이 같아요" />
          </ul>
          {accountError && <p className="sjn-error" role="alert">{accountError}</p>}
        </>
      );
    }
    if (key === "business") {
      return (
        <>
          <div className="sob-grid">
            <div className="sob-field is-wide sob-readonly"><span>업체명</span><b>{view.supplierName}</b></div>
            {field("businessNumber")}
            {field("representative")}
            {field("bizType")}
            {field("bizItem")}
            {field("address")}
          </div>
          {docRule}
          {docField("businessLicense")}
        </>
      );
    }
    if (key === "contact") {
      return (
        <div className="sob-grid">
          {field("csPhone")}
          {field("mobile")}
          {field("taxEmail")}
          {field("homepage")}
        </div>
      );
    }
    if (key === "bank") {
      return (
        <>
          <div className="sob-grid">
            {field("bankName", `${idBase}-banks`)}
            {field("accountHolder")}
            {field("accountNumber")}
          </div>
          <datalist id={`${idBase}-banks`}>{COMMON_BANKS.map((name) => <option key={name} value={name} />)}</datalist>
          {docRule}
          {docField("bankbook")}
        </>
      );
    }
    const docRow = (kind: SupplierDocKind): [string, ReactNode] => {
      const doc = docs[kind];
      return [SUPPLIER_DOC_LABELS[kind], doc ? <span className="sjn-doc-ok"><CheckCircle2 size={14} aria-hidden="true" /> {doc.name}</span> : ""];
    };
    return (
      <>
        <div className="sjn-summary">
          <SummaryBlock icon={<KeyRound size={16} aria-hidden="true" />} title="아이디" onEdit={() => goStep(0)} rows={[["아이디", <b key="u" className="sjn-username">{cleanUsername}</b>], ["비밀번호", "정해 두었어요"]]} />
          <SummaryBlock
            icon={<Building2 size={16} aria-hidden="true" />}
            title="사업자 정보"
            onEdit={() => goStep(STEP_INDEX.business)}
            rows={[
              ["업체명", view.supplierName],
              [ONBOARDING_LABELS.businessNumber, current.businessNumber],
              [ONBOARDING_LABELS.representative, current.representative],
              [`${ONBOARDING_LABELS.bizType} · ${ONBOARDING_LABELS.bizItem}`, [current.bizType, current.bizItem].filter((value) => value.trim()).join(" · ")],
              [ONBOARDING_LABELS.address, current.address],
              docRow("businessLicense")
            ]}
          />
          <SummaryBlock
            icon={<Phone size={16} aria-hidden="true" />}
            title="연락처 · 세금계산서"
            onEdit={() => goStep(STEP_INDEX.contact)}
            rows={[
              [ONBOARDING_LABELS.csPhone, current.csPhone],
              [ONBOARDING_LABELS.mobile, current.mobile],
              [ONBOARDING_LABELS.taxEmail, current.taxEmail],
              [ONBOARDING_LABELS.homepage, current.homepage]
            ]}
          />
          <SummaryBlock
            icon={<Landmark size={16} aria-hidden="true" />}
            title="정산 받을 계좌"
            onEdit={() => goStep(STEP_INDEX.bank)}
            rows={[
              [ONBOARDING_LABELS.bankName, current.bankName],
              [ONBOARDING_LABELS.accountNumber, current.accountNumber],
              [ONBOARDING_LABELS.accountHolder, current.accountHolder],
              docRow("bankbook")
            ]}
          />
        </div>
        <section className="sjn-terms" aria-labelledby={`${idBase}-terms`}>
          <h3 id={`${idBase}-terms`}><FileText size={16} aria-hidden="true" /> 공급 계약 주요 조건</h3>
          {view.terms && (
            <ul>
              {supplyContractKeyLines(view.terms).map((line) => (
                <li key={line.key}><span>{line.label}</span><b>{line.text}</b></li>
              ))}
            </ul>
          )}
          <button type="button" className="sjn-secondary" onClick={() => setPreviewOpen(true)}><FileText size={15} aria-hidden="true" /> 공급 계약서 미리 보기</button>
        </section>
        <p className="sob-promise"><BadgeCheck size={16} aria-hidden="true" /><span>가입하면 <b>정산 대금은 이 통장으로</b> 보내 드리고, <b>세금계산서는 적어 주신 이메일로</b> 홈택스에서 받으세요.</span></p>
        <p className="sjn-next-note"><ShieldCheck size={16} aria-hidden="true" /><span>가입한 뒤 만든 아이디로 로그인하면 적어 주신 정보를 한 번 더 확인하고 <b>공급 계약서에 서명</b>해요. 서명하면 두고푸드 공급사로 최종 승인돼요.</span></p>
        {submitError && <p className="sjn-error" role="alert">{submitError}</p>}
      </>
    );
  };

  const body = () => {
    if (loadError) return <div className="sjn-stop"><h1>링크를 확인하지 못했어요</h1><p>{loadError}</p><button type="button" className="sjn-primary" onClick={() => window.location.reload()}>다시 시도</button></div>;
    if (!join) return <div className="sjn-loading"><div className="spinner" /><span>링크를 확인하는 중…</span></div>;
    if (done) {
      return (
        <div className="sjn-done" role="status">
          <span className="sjn-done-icon" aria-hidden="true"><ShieldCheck size={30} /></span>
          <h1>가입이 끝났어요</h1>
          <p><b>{done.supplierName}</b> 공급사 센터 아이디는 <b className="sjn-username">{done.username}</b>예요.</p>
          <JourneySteps />
          <p className="sjn-note">만든 아이디·비밀번호로 로그인하면 <b>공급 계약서 서명</b> 화면이 열려요. 서명하면 두고푸드 공급사로 최종 승인되고, 공급사 센터 사용법(튜토리얼)이 이어져요.</p>
          <button type="button" className="sjn-primary" onClick={() => navigate("/supplier", { replace: true, state: { username: done.username } })}><LogIn size={16} aria-hidden="true" /> 로그인하기</button>
        </div>
      );
    }
    if (join.status === "used") {
      return (
        <div className="sjn-stop">
          <span className="sjn-done-icon" aria-hidden="true"><KeyRound size={28} /></span>
          <h1>이미 가입했어요</h1>
          <p>{join.supplierName}{join.username ? <> · 아이디 <b className="sjn-username">{join.username}</b></> : null}</p>
          <p className="sjn-note">만든 아이디로 로그인해 주세요. 비밀번호를 잊으셨으면 두고푸드 담당자에게 새 비밀번호를 정해 달라고 말씀해 주세요.</p>
          <Link className="sjn-primary" to="/supplier" replace state={join.username ? { username: join.username } : undefined}>로그인하러 가기</Link>
        </div>
      );
    }
    if (join.status !== "ok") {
      const text = STOP_TEXT[join.status];
      return (
        <div className="sjn-stop">
          <h1>{text.title}</h1>
          <p>{text.body}</p>
          <a className="sjn-secondary" href="mailto:cs.doogo@gmail.com"><Mail size={15} aria-hidden="true" /> cs.doogo@gmail.com</a>
        </div>
      );
    }
    if (!draft) return <div className="sjn-loading"><div className="spinner" /><span>링크를 확인하는 중…</span></div>;
    const current = STEPS[step];
    const last = step === STEPS.length - 1;
    const submitLabel = busy
      ? (current.key === "account" ? "아이디 확인 중…" : "가입하는 중…")
      : last ? "가입하기" : "다음";
    return (
      <>
        <div className={`sjn-hero${step > 0 ? " is-compact" : ""}`}>
          <span className="sjn-hero-icon" aria-hidden="true"><Store size={24} /></span>
          <p className="sjn-kicker">두고푸드 공급사 가입</p>
          <h1>{join.supplierName}</h1>
          {step === 0 && <p>공급사 센터에서 쓸 <b>아이디·비밀번호</b>와 정산·세금계산서에 필요한 정보를 적어 주세요. 가입한 뒤 로그인해 <b>공급 계약서에 서명</b>하면 입점이 끝나요.</p>}
        </div>
        <JoinSteps current={step} onPick={(index) => goStep(index)} />
        <form className="sjn-form" onSubmit={(event) => void next(event)} noValidate>
          <div className="sjn-step-head">
            <p className="sjn-step-count">{step + 1} / {STEPS.length}</p>
            <h2 className="sjn-step-title" tabIndex={-1}>{current.title}</h2>
            <p className="sjn-step-hint">{current.hint}</p>
          </div>
          {stepBody(join, draft)}
          <div className="sjn-nav">
            {step > 0 && <button type="button" className="sjn-back" onClick={() => goStep(step - 1)} disabled={busy}><ArrowLeft size={16} aria-hidden="true" /> 이전</button>}
            <button type="submit" className="sjn-primary" disabled={busy}>
              {submitLabel}{!busy && !last && <ArrowRight size={16} aria-hidden="true" />}
            </button>
          </div>
          <p className="sjn-foot">이 링크는 {untilText(join.expiresAt)}까지 쓸 수 있어요{join.emailHint ? ` · ${join.emailHint} 주소로 보낸 링크예요` : ""}.</p>
        </form>
        {previewOpen && <ContractPreviewDialog token={token} onClose={closePreview} />}
      </>
    );
  };

  return (
    <main className="sjn-page">
      <section ref={cardRef} className={`sjn-card${join?.status === "ok" && !done ? " is-wide" : ""}`}>
        <header className="sjn-brand"><img src={logoSrc} alt="두고푸드" /><span>공급사 센터</span></header>
        {body()}
      </section>
    </main>
  );
}
