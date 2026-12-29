// 공급사 입점 정보(2026-12-17 관리자 요청 "아이디로 처음 들어오면 사업자등록증·고객센터 번호·사업자번호·대표자·세금계산서 이메일·
// 사업자 주소·업태·종목·휴대폰·홈페이지·정산 계좌·통장 사본을 다 받고, 첨부는 JPG·PNG 5MB 미만(PDF 안 됨)"):
// - OnboardingForm: 세 묶음(사업자 정보 · 연락처 · 정산 계좌) + 서류 사진 두 장(고르면 바로 올라감)
// - SupplierOnboardingGate: 공급사 센터에 들어왔는데 빠진 칸이 있으면 뜨는 창. 입점 축하 메일로 아이디를 만든 공급사(required)와
//   사업자등록번호·정산 계좌가 없는 공급사는 닫을 수 없고(로그아웃만), 예전부터 쓰던 공급사는 '나중에 할게요'(하루 뒤 다시)
// - SupplierOnboardingCard: 내 정보의 '입점 정보' 칸(보기 → 수정)
// - 2026-12-29 공급 계약서: 서명이 남은 공급사는 창 위에 ① 입점 정보 등록 → ② 공급 계약서 서명 단계가 보이고, 저장하면 계약서 서명 창으로(SupplierCenter.tsx)
// 저장하면 정산 대금은 이 통장으로, 세금계산서는 이 이메일로 — 두고푸드 관리자 화면에 '공급사가 변경' 알림이 남습니다.
import { type ChangeEvent, type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { BadgeCheck, Building2, Camera, FileImage, Landmark, LogOut, Pencil, Phone, ShieldCheck, Upload } from "lucide-react";
import { toast } from "sonner";
import { COMMON_BANKS } from "@repo/shared/supplier-invoice";
import { parseBusinessNumber, parseRequiredBankAccount } from "@repo/shared/supplier-profile";
import {
  SUPPLIER_DOC_ACCEPT,
  SUPPLIER_DOC_LABELS,
  SUPPLIER_DOC_RULE_TEXT,
  SUPPLIER_INFO_LABELS,
  SUPPLIER_ONBOARDING_MISSING_LABELS,
  checkOnboardingField,
  fileSizeText,
  supplierDocProblem,
  type SupplierDocKind,
  type SupplierDocView,
  type SupplierInfoField,
  type SupplierOnboardingView
} from "@repo/shared/supplier-onboarding";
import { supplierDocumentImage, supplierPut, uploadSupplierDocument } from "./supplier-api";
import { ContractSteps } from "./supplier-contract-steps";
import "./supplier-onboarding.css";

type TextKey = SupplierInfoField | "businessNumber" | "bankName" | "accountNumber" | "accountHolder";
type Draft = Record<TextKey, string>;

function draftOf(view: SupplierOnboardingView): Draft {
  return {
    ...view.info,
    businessNumber: view.businessNumber ?? "",
    bankName: view.bank?.bankName ?? "",
    accountNumber: view.bank?.accountNumber ?? "",
    accountHolder: view.bank?.accountHolder ?? ""
  };
}

function formatBusinessInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

const LABELS: Record<TextKey, string> = { ...SUPPLIER_INFO_LABELS, businessNumber: "사업자등록번호", bankName: "은행", accountNumber: "계좌번호", accountHolder: "예금주" };
const PLACEHOLDERS: Record<TextKey, string> = {
  businessNumber: "123-45-67890",
  representative: "사업자등록증의 대표자 이름",
  bizType: "예: 도소매, 제조",
  bizItem: "예: 농산물, 건강기능식품",
  address: "사업자등록증의 사업장 주소",
  csPhone: "예: 1588-1234 또는 031-123-4567",
  mobile: "010-1234-5678",
  taxEmail: "tax@company.co.kr",
  homepage: "www.company.co.kr (없으면 비워 두세요)",
  bankName: "예: 농협은행",
  accountNumber: "숫자와 - 만",
  accountHolder: "통장 이름"
};
const HINTS: Partial<Record<TextKey, string>> = {
  businessNumber: "사업자등록증에 있는 숫자 10자리",
  taxEmail: "이 이메일로 홈택스 세금계산서를 받아요",
  accountNumber: "한 번 더 확인해 주세요. 정산 대금이 이 계좌로 들어가요.",
  homepage: "선택 · 스마트스토어 주소도 괜찮아요"
};
const INPUT_MODE: Partial<Record<TextKey, "numeric" | "tel" | "email" | "url">> = { businessNumber: "numeric", csPhone: "tel", mobile: "tel", taxEmail: "email", homepage: "url", accountNumber: "numeric" };

/** 칸마다 무엇이 틀렸는지(저장 전에 화면에서 먼저) */
function checkDraft(draft: Draft): Partial<Record<TextKey, string>> {
  const errors: Partial<Record<TextKey, string>> = {};
  const number = parseBusinessNumber(draft.businessNumber);
  if (number.error) errors.businessNumber = number.error;
  for (const field of Object.keys(SUPPLIER_INFO_LABELS) as SupplierInfoField[]) {
    const checked = checkOnboardingField(field, draft[field]);
    if (checked.error) errors[field] = checked.error;
  }
  if (!draft.bankName.trim()) errors.bankName = "은행 이름을 써 주세요.";
  if (!draft.accountNumber.trim()) errors.accountNumber = "계좌번호를 써 주세요.";
  if (!draft.accountHolder.trim()) errors.accountHolder = "예금주를 써 주세요.";
  const bank = parseRequiredBankAccount(draft);
  if (bank.error && !errors.bankName && !errors.accountNumber && !errors.accountHolder) {
    if (/예금주/.test(bank.error)) errors.accountHolder = bank.error;
    else if (/은행/.test(bank.error)) errors.bankName = bank.error;
    else errors.accountNumber = bank.error;
  }
  return errors;
}

const ORDER: TextKey[] = ["businessNumber", "representative", "bizType", "bizItem", "address", "csPhone", "mobile", "taxEmail", "homepage", "bankName", "accountNumber", "accountHolder"];

/** 서류 사진 한 장: 지금 올린 것(이름·크기) · 보기 · 바꾸기. 고르면 바로 올라감 */
function DocField({ kind, doc, onUploaded, error }: { kind: SupplierDocKind; doc: SupplierDocView | undefined; onUploaded: (doc: SupplierDocView) => void; error?: string }) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const label = SUPPLIER_DOC_LABELS[kind];

  // 이미 올린 사진은 서버에서 내용을 받아 작은 그림으로(올린 직후에는 고른 파일 그대로) — 공개 주소 없음
  useEffect(() => {
    if (!doc || preview) return;
    let active = true;
    void supplierDocumentImage(kind).then((image) => { if (active) setPreview(URL.createObjectURL(image)); }).catch(() => undefined);
    return () => { active = false; };
  }, [doc, kind, preview]);
  // 바꾸거나 화면을 닫으면 예전 그림 주소(blob:)를 풀어 줌
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const found = supplierDocProblem({ name: file.name, type: file.type, size: file.size });
    if (found) {
      setProblem(found);
      toast.error(found);
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      const saved = await uploadSupplierDocument(kind, file);
      setPreview(URL.createObjectURL(file));
      onUploaded(saved);
      toast.success(`${label}을(를) 올렸어요.`);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : `${label}을(를) 올리지 못했어요.`;
      setProblem(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const shown = problem ?? error ?? null;
  return (
    <div className={`sob-doc${doc ? " has-file" : ""}${shown ? " has-error" : ""}`}>
      <div className="sob-doc-thumb" aria-hidden="true">
        {preview ? <img src={preview} alt="" /> : kind === "bankbook" ? <Landmark size={22} /> : <FileImage size={22} />}
      </div>
      <div className="sob-doc-body">
        <label htmlFor={id}>{label} <em>필수</em></label>
        {doc ? <small className="sob-doc-meta">{doc.name} · {fileSizeText(doc.size)}</small> : <small className="sob-doc-meta">아직 올리지 않았어요</small>}
        {shown && <small className="sob-doc-error" role="alert">{shown}</small>}
      </div>
      <div className="sob-doc-actions">
        {preview && <a className="sob-doc-view" href={preview} target="_blank" rel="noreferrer">보기</a>}
        <button type="button" className={doc ? "sob-doc-change" : "sob-doc-upload"} onClick={() => inputRef.current?.click()} disabled={busy}>
          {busy ? "올리는 중…" : doc ? <><Camera size={14} aria-hidden="true" /> 바꾸기</> : <><Upload size={14} aria-hidden="true" /> 사진 올리기</>}
        </button>
        <input ref={inputRef} id={id} type="file" accept={SUPPLIER_DOC_ACCEPT} className="sob-doc-input" onChange={(event) => void pick(event)} />
      </div>
    </div>
  );
}

export function OnboardingForm({ view, submitLabel, onSaved, onCancel, autoFocus = false }: {
  view: SupplierOnboardingView;
  submitLabel: string;
  onSaved: (next: SupplierOnboardingView, changed: string[]) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => draftOf(view));
  const [docs, setDocs] = useState(view.docs);
  const [errors, setErrors] = useState<Partial<Record<TextKey, string>>>({});
  const [docErrors, setDocErrors] = useState<Partial<Record<SupplierDocKind, string>>>({});
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const initialRef = useRef(draft);

  useEffect(() => {
    if (!autoFocus) return;
    const first = ORDER.find((key) => key !== "homepage" && !initialRef.current[key].trim()) ?? "businessNumber";
    formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus({ preventScroll: true });
  }, [autoFocus]);

  const change = (key: TextKey, value: string) => {
    setDraft((current) => ({ ...current, [key]: key === "businessNumber" ? formatBusinessInput(value) : value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkDraft(draft);
    const missingDocs: Partial<Record<SupplierDocKind, string>> = {};
    if (!docs.businessLicense) missingDocs.businessLicense = "사업자등록증 사진을 올려 주세요.";
    if (!docs.bankbook) missingDocs.bankbook = "통장 사본 사진을 올려 주세요.";
    setErrors(found);
    setDocErrors(missingDocs);
    const firstError = ORDER.find((key) => found[key]);
    if (firstError) {
      formRef.current?.querySelector<HTMLInputElement>(`[name="${firstError}"]`)?.focus();
      return;
    }
    if (Object.keys(missingDocs).length > 0) {
      formRef.current?.querySelector<HTMLElement>(".sob-doc.has-error, .sob-doc:not(.has-file)")?.scrollIntoView({ behavior: "smooth", block: "center" });
      toast.error(Object.values(missingDocs).join(" "));
      return;
    }
    setSaving(true);
    try {
      const data = await supplierPut<{ onboarding: SupplierOnboardingView; changed: string[] }>("/onboarding", draft);
      onSaved(data.onboarding, data.changed);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  };

  const field = (key: TextKey, options: { wide?: boolean; list?: string } = {}) => {
    const describedBy = errors[key] ? `${id}-${key}-error` : HINTS[key] ? `${id}-${key}-hint` : undefined;
    return (
      <div className={`sob-field${options.wide ? " is-wide" : ""}${errors[key] ? " has-error" : ""}`} key={key}>
        <label htmlFor={`${id}-${key}`}>{LABELS[key]}{key === "homepage" ? <span className="sob-optional">선택</span> : null}</label>
        <input
          id={`${id}-${key}`}
          name={key}
          value={draft[key]}
          onChange={(event) => change(key, event.target.value)}
          placeholder={PLACEHOLDERS[key]}
          inputMode={INPUT_MODE[key]}
          type={key === "taxEmail" ? "email" : "text"}
          autoComplete="off"
          list={options.list}
          maxLength={key === "address" ? 200 : key === "homepage" ? 300 : 120}
          aria-invalid={Boolean(errors[key])}
          aria-describedby={describedBy}
        />
        {errors[key] ? <small className="sob-error" id={`${id}-${key}-error`} role="alert">{errors[key]}</small> : HINTS[key] ? <small id={`${id}-${key}-hint`}>{HINTS[key]}</small> : null}
      </div>
    );
  };

  const onDoc = (doc: SupplierDocView) => {
    setDocs((current) => ({ ...current, [doc.kind]: doc }));
    setDocErrors((current) => ({ ...current, [doc.kind]: undefined }));
  };

  return (
    <form ref={formRef} className="sob-form" onSubmit={(event) => void submit(event)} noValidate>
      <p className="sob-rule"><Camera size={15} aria-hidden="true" /><span><b>서류 사진</b> {SUPPLIER_DOC_RULE_TEXT}</span></p>
      <fieldset className="sob-group">
        <legend><Building2 size={16} aria-hidden="true" /> 사업자 정보</legend>
        <div className="sob-grid">
          <div className="sob-field is-wide sob-readonly"><span>업체명</span><b>{view.supplierName}</b></div>
          {field("businessNumber")}
          {field("representative")}
          {field("bizType")}
          {field("bizItem")}
          {field("address", { wide: true })}
        </div>
        <DocField kind="businessLicense" doc={docs.businessLicense} onUploaded={onDoc} error={docErrors.businessLicense} />
      </fieldset>
      <fieldset className="sob-group">
        <legend><Phone size={16} aria-hidden="true" /> 연락처 · 세금계산서</legend>
        <div className="sob-grid">
          {field("csPhone")}
          {field("mobile")}
          {field("taxEmail", { wide: true })}
          {field("homepage", { wide: true })}
        </div>
      </fieldset>
      <fieldset className="sob-group">
        <legend><Landmark size={16} aria-hidden="true" /> 정산 받을 계좌</legend>
        <div className="sob-grid">
          {field("bankName", { list: `${id}-banks` })}
          {field("accountHolder")}
          {field("accountNumber", { wide: true })}
        </div>
        <datalist id={`${id}-banks`}>{COMMON_BANKS.map((name) => <option key={name} value={name} />)}</datalist>
        <DocField kind="bankbook" doc={docs.bankbook} onUploaded={onDoc} error={docErrors.bankbook} />
      </fieldset>
      <p className="sob-promise"><BadgeCheck size={16} aria-hidden="true" /><span>저장하면 <b>정산 대금은 이 통장으로</b> 보내 드리고, <b>세금계산서는 적어 주신 이메일로</b> 홈택스에서 받으세요.</span></p>
      <div className="sob-actions">
        {onCancel && <button type="button" className="sob-cancel" onClick={onCancel} disabled={saving}>취소</button>}
        <button type="submit" className="primary-action sob-submit" disabled={saving}><ShieldCheck size={17} aria-hidden="true" /> {saving ? "저장하는 중…" : submitLabel}</button>
      </div>
    </form>
  );
}

const SNOOZE_KEY = "doogo:supplier-onboarding-later";
/** '나중에 할게요'를 누른 지 하루 안이면 true(이 기기만) */
export function onboardingSnoozed(supplierId: string, now = Date.now()) {
  try {
    const saved = JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? "{}") as Record<string, number>;
    return typeof saved[supplierId] === "number" && now - saved[supplierId] < 24 * 3_600_000;
  } catch {
    return false;
  }
}
function snooze(supplierId: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? "{}") as Record<string, number>;
    saved[supplierId] = Date.now();
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(saved));
  } catch {
    // 저장 막힘 — 이번 화면에서만 닫힘
  }
}

/** 공급사 센터에 들어오자마자: 입점 정보 창 */
export function SupplierOnboardingGate({ supplierId, view, blocking, contractNext = false, onSaved, onLater, onSignOut }: {
  supplierId: string;
  view: SupplierOnboardingView;
  blocking: boolean;
  /** 저장한 뒤 공급 계약서 서명 단계가 이어지면(2026-12-29) — 단계 표시 · '저장하고 다음 단계로' */
  contractNext?: boolean;
  onSaved: (next: SupplierOnboardingView) => void;
  onLater: () => void;
  onSignOut: () => void;
}) {
  const titleId = useId();
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);
  const missing = view.missing.map((key) => SUPPLIER_ONBOARDING_MISSING_LABELS[key]);
  return (
    <div className="sup-payout-overlay sob-overlay" role="presentation">
      <section className="sup-payout-modal sob-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="sob-head">
          <span className="sob-head-icon" aria-hidden="true"><ShieldCheck size={22} /></span>
          <div>
            <span className="sob-kicker">{view.required ? "두고푸드 입점을 축하드려요 · 처음 한 번만" : "입점 정보를 채워 주세요"}</span>
            <h2 id={titleId}>입점 정보 등록</h2>
            <p>{view.supplierName}의 사업자 정보·연락처·정산 계좌와 <b>사업자등록증 · 통장 사본</b> 사진을 한 번에 받아요. 등록한 뒤에도 <b>내 정보</b>에서 언제든 바꿀 수 있어요.</p>
            {missing.length > 0 && <p className="sob-missing">아직 없는 칸: {missing.join(" · ")}</p>}
          </div>
        </header>
        {contractNext && <ContractSteps current="info" />}
        <OnboardingForm
          view={view}
          submitLabel={contractNext ? "저장하고 다음 단계로" : blocking ? "저장하고 시작하기" : "저장하기"}
          autoFocus
          onSaved={(next) => {
            toast.success(contractNext ? "입점 정보를 저장했어요. 이제 공급 계약서에 서명해 주세요." : "입점 정보를 저장했어요. 이제 공급사 센터를 둘러볼게요.");
            onSaved(next);
          }}
        />
        {blocking
          ? <button type="button" className="sup-payout-signout" onClick={onSignOut}><LogOut size={14} aria-hidden="true" /> 지금은 로그아웃</button>
          : <button type="button" className="sup-payout-signout" onClick={() => { snooze(supplierId); onLater(); }}>나중에 할게요(내일 다시 알려 드려요)</button>}
      </section>
    </div>
  );
}

function InfoRow({ label, value, wide }: { label: string; value: ReactNode; wide?: boolean }) {
  return <div className={wide ? "is-wide" : undefined}><dt>{label}</dt><dd className={value ? undefined : "is-missing"}>{value || "미등록"}</dd></div>;
}

function DocChip({ kind, doc }: { kind: SupplierDocKind; doc: SupplierDocView | undefined }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    // 새 창은 누른 바로 그때 열어야 막히지 않아요(사진은 받은 뒤 채움)
    const win = window.open("about:blank", "_blank");
    setBusy(true);
    try {
      const url = URL.createObjectURL(await supplierDocumentImage(kind));
      if (win) win.location.href = url;
      else window.location.href = url;
      // 새 창이 사진을 다 읽은 뒤 그림 주소를 풀어 줌
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (failure) {
      win?.close();
      toast.error(failure instanceof Error ? failure.message : "서류를 열지 못했어요.");
    } finally {
      setBusy(false);
    }
  };
  if (!doc) return <span className="sob-chip is-missing"><FileImage size={14} aria-hidden="true" /> {SUPPLIER_DOC_LABELS[kind]} 미등록</span>;
  return <button type="button" className="sob-chip" onClick={() => void open()} disabled={busy}><FileImage size={14} aria-hidden="true" /> {SUPPLIER_DOC_LABELS[kind]} 보기</button>;
}

/** 내 정보: 입점 정보 보기 → 수정 */
export function SupplierOnboardingCard({ view, onSaved }: { view: SupplierOnboardingView; onSaved: (next: SupplierOnboardingView) => void }) {
  const [editing, setEditing] = useState(false);
  const info = view.info;
  return (
    <section className="admin-card sob-card" id="onboarding" aria-labelledby="sob-card-title">
      <div className="card-heading">
        <span className="sob-card-icon" aria-hidden="true"><ShieldCheck size={18} /></span>
        <div><h2 id="sob-card-title">입점 정보 · 정산 계좌</h2><p>정산 대금은 이 통장으로, 세금계산서는 이 이메일로 받아요. 바꾸면 두고푸드 담당자에게도 알림이 가요.</p></div>
        {!editing && <button type="button" className="sup-payout-edit" onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" /> 수정</button>}
      </div>
      {editing ? (
        <OnboardingForm
          view={view}
          submitLabel="저장"
          autoFocus
          onCancel={() => setEditing(false)}
          onSaved={(next, changed) => {
            toast.success(changed.length ? "저장했어요. 다음 정산·세금계산서부터 바뀐 정보로 처리해요." : "바뀐 내용이 없어요.");
            setEditing(false);
            onSaved(next);
          }}
        />
      ) : (
        <>
          {view.missing.length > 0 && <p className="sob-missing">아직 없는 칸: {view.missing.map((key) => SUPPLIER_ONBOARDING_MISSING_LABELS[key]).join(" · ")}</p>}
          <dl className="sup-info-list sob-info-list">
            <InfoRow label="사업자등록번호" value={view.businessNumber} />
            <InfoRow label="대표자" value={info.representative} />
            <InfoRow label="업태" value={info.bizType} />
            <InfoRow label="종목" value={info.bizItem} />
            <InfoRow label="사업장 주소" value={info.address} wide />
            <InfoRow label="고객센터 번호" value={info.csPhone} />
            <InfoRow label="휴대폰 번호" value={info.mobile} />
            <InfoRow label="세금계산서 이메일" value={info.taxEmail} wide />
            <InfoRow label="회사 홈페이지" value={info.homepage ? <a href={info.homepage} target="_blank" rel="noreferrer">{info.homepage.replace(/^https?:\/\//, "")}</a> : null} wide />
            <InfoRow label="정산 계좌" value={view.bank ? `${view.bank.bankName} ${view.bank.accountNumber} · ${view.bank.accountHolder}` : null} wide />
          </dl>
          <div className="sob-chips"><DocChip kind="businessLicense" doc={view.docs.businessLicense} /><DocChip kind="bankbook" doc={view.docs.bankbook} /></div>
        </>
      )}
    </section>
  );
}
