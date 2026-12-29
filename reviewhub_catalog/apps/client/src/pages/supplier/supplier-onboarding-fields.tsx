// 공급사 입점 정보 칸 · 서류 사진 칸(2026-12-29) — 두 화면이 같은 칸·같은 검사 규칙을 씁니다.
// - 공급사 가입 화면(/supplier/join, SupplierJoinPage.tsx): 가입 링크 토큰으로 서류를 올림(로그인 전)
// - 첫 로그인 입점 정보 창 · 내 정보 '입점 정보' 칸(supplier-onboarding.tsx): 로그인한 공급사 계정으로 서류를 올림
// 서류 올리기(upload)·올린 사진 읽기(loadImage)는 쓰는 화면이 넘겨줍니다(가입 화면은 올린 사진을 다시 읽는 길이 없어 이름·크기만).
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import { Camera, FileImage, Landmark, Upload } from "lucide-react";
import { toast } from "sonner";
import { parseBusinessNumber, parseRequiredBankAccount } from "@repo/shared/supplier-profile";
import {
  SUPPLIER_DOC_ACCEPT,
  SUPPLIER_DOC_LABELS,
  SUPPLIER_INFO_LABELS,
  checkOnboardingField,
  fileSizeText,
  supplierDocProblem,
  type SupplierDocKind,
  type SupplierDocView,
  type SupplierInfoField,
  type SupplierOnboardingInfo
} from "@repo/shared/supplier-onboarding";
import "./supplier-onboarding.css";

export type OnboardingTextKey = SupplierInfoField | "businessNumber" | "bankName" | "accountNumber" | "accountHolder";
export type OnboardingDraft = Record<OnboardingTextKey, string>;
export type OnboardingErrors = Partial<Record<OnboardingTextKey, string>>;

/** 화면 칸 값(입점 정보 + 사업자등록번호 + 정산 계좌) */
export function onboardingDraftOf(source: {
  info: SupplierOnboardingInfo;
  businessNumber: string | null;
  bank: { bankName: string; accountNumber: string; accountHolder: string } | null;
}): OnboardingDraft {
  return {
    ...source.info,
    businessNumber: source.businessNumber ?? "",
    bankName: source.bank?.bankName ?? "",
    accountNumber: source.bank?.accountNumber ?? "",
    accountHolder: source.bank?.accountHolder ?? ""
  };
}

/** 사업자등록번호 쓰는 동안 123-45-67890 모양으로 */
export function formatBusinessInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

export const ONBOARDING_LABELS: Record<OnboardingTextKey, string> = { ...SUPPLIER_INFO_LABELS, businessNumber: "사업자등록번호", bankName: "은행", accountNumber: "계좌번호", accountHolder: "예금주" };
const PLACEHOLDERS: Record<OnboardingTextKey, string> = {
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
const HINTS: Partial<Record<OnboardingTextKey, string>> = {
  businessNumber: "사업자등록증에 있는 숫자 10자리",
  taxEmail: "이 이메일로 홈택스 세금계산서를 받아요",
  accountNumber: "한 번 더 확인해 주세요. 정산 대금이 이 계좌로 들어가요.",
  homepage: "선택 · 스마트스토어 주소도 괜찮아요"
};
const INPUT_MODE: Partial<Record<OnboardingTextKey, "numeric" | "tel" | "email" | "url">> = { businessNumber: "numeric", csPhone: "tel", mobile: "tel", taxEmail: "email", homepage: "url", accountNumber: "numeric" };

/** 칸 순서(틀린 칸 찾기 · 처음 커서 둘 칸) */
export const ONBOARDING_ORDER: OnboardingTextKey[] = ["businessNumber", "representative", "bizType", "bizItem", "address", "csPhone", "mobile", "taxEmail", "homepage", "bankName", "accountNumber", "accountHolder"];

/** 칸마다 무엇이 틀렸는지(저장 전에 화면에서 먼저 — 서버도 같은 규칙으로 한 번 더) */
export function checkOnboardingDraft(draft: OnboardingDraft): OnboardingErrors {
  const errors: OnboardingErrors = {};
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

/** 글자 칸 하나(이름·안내·틀린 까닭) */
export function OnboardingTextField({ idBase, name, value, error, onChange, wide = false, list }: {
  idBase: string;
  name: OnboardingTextKey;
  value: string;
  error?: string;
  onChange: (name: OnboardingTextKey, value: string) => void;
  wide?: boolean;
  list?: string;
}) {
  const inputId = `${idBase}-${name}`;
  const hint = HINTS[name];
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;
  return (
    <div className={`sob-field${wide ? " is-wide" : ""}${error ? " has-error" : ""}`}>
      <label htmlFor={inputId}>{ONBOARDING_LABELS[name]}{name === "homepage" ? <span className="sob-optional">선택</span> : null}</label>
      <input
        id={inputId}
        name={name}
        value={value}
        onChange={(event) => onChange(name, event.target.value)}
        placeholder={PLACEHOLDERS[name]}
        inputMode={INPUT_MODE[name]}
        type={name === "taxEmail" ? "email" : "text"}
        autoComplete="off"
        list={list}
        maxLength={name === "address" ? 200 : name === "homepage" ? 300 : 120}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
      />
      {error ? <small className="sob-error" id={`${inputId}-error`} role="alert">{error}</small> : hint ? <small id={`${inputId}-hint`}>{hint}</small> : null}
    </div>
  );
}

/** 서류 사진 한 장: 지금 올린 것(이름·크기) · 보기 · 바꾸기. 고르면 바로 올라감 */
/** '사업자등록증' → '사업자등록증을', 받침이 없으면 '를' — 알림 글이 '을(를)'로 보이지 않게 */
function withObjectParticle(word: string) {
  const code = word.trim().charCodeAt(word.trim().length - 1) - 0xac00;
  if (!(code >= 0 && code <= 11171)) return `${word}을(를)`;
  return `${word}${code % 28 === 0 ? "를" : "을"}`;
}

export function DocField({ kind, doc, onUploaded, error, upload, loadImage }: {
  kind: SupplierDocKind;
  doc: SupplierDocView | undefined;
  onUploaded: (doc: SupplierDocView) => void;
  error?: string;
  /** 고른 파일 올리기(가입 화면: 가입 링크 토큰 · 공급사 센터: 로그인한 계정) */
  upload: (kind: SupplierDocKind, file: File) => Promise<SupplierDocView>;
  /** 이미 올린 사진 내용 읽기(없으면 이름·크기만 보여 줌) */
  loadImage?: (kind: SupplierDocKind) => Promise<Blob>;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const label = SUPPLIER_DOC_LABELS[kind];

  // 이미 올린 사진은 서버에서 내용을 받아 작은 그림으로(올린 직후에는 고른 파일 그대로) — 공개 주소 없음
  useEffect(() => {
    if (!doc || preview || !loadImage) return;
    let active = true;
    void loadImage(kind).then((image) => { if (active) setPreview(URL.createObjectURL(image)); }).catch(() => undefined);
    return () => { active = false; };
  }, [doc, kind, preview, loadImage]);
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
      const saved = await upload(kind, file);
      setPreview(URL.createObjectURL(file));
      onUploaded(saved);
      toast.success(`${withObjectParticle(label)} 올렸어요.`);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : `${withObjectParticle(label)} 올리지 못했어요.`;
      setProblem(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const shown = problem ?? error ?? null;
  return (
    <div className={`sob-doc${doc ? " has-file" : ""}${shown ? " has-error" : ""}`} data-doc={kind}>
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
