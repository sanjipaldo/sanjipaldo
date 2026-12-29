// 공급사 입점 정보(2026-12-17 관리자 요청 "아이디로 처음 들어오면 사업자등록증·고객센터 번호·사업자번호·대표자·세금계산서 이메일·
// 사업자 주소·업태·종목·휴대폰·홈페이지·정산 계좌·통장 사본을 다 받고, 첨부는 JPG·PNG 5MB 미만(PDF 안 됨)"):
// - OnboardingForm: 세 묶음(사업자 정보 · 연락처 · 정산 계좌) + 서류 사진 두 장(고르면 바로 올라감)
// - SupplierOnboardingGate: 공급사 센터에 들어왔는데 빠진 칸이 있으면 뜨는 창. 입점 축하 메일로 아이디를 만든 공급사(required)와
//   사업자등록번호·정산 계좌가 없는 공급사는 닫을 수 없고(로그아웃만), 예전부터 쓰던 공급사는 '나중에 할게요'(하루 뒤 다시)
// - SupplierOnboardingCard: 내 정보의 '입점 정보' 칸(보기 → 수정)
// - 2026-12-29 공급 계약서: 서명이 남은 공급사는 창 위에 ① 입점 정보 등록 → ② 공급 계약서 서명 단계가 보이고, 저장하면 계약서 서명 창으로(SupplierCenter.tsx)
// - 2026-12-29 가입 링크에서 정보·서류를 이미 낸 공급사(prefilledAt, 아직 confirmedAt 없음)는 같은 창이 '입점 정보 확인'(`confirm`):
//   칸이 모두 채워진 채로 열리고 '정보가 맞아요 · 계약서 서명하기'를 누르면 확인이 끝나 계약서 서명 창으로(닫을 수 없음, 로그아웃만)
// 저장하면 정산 대금은 이 통장으로, 세금계산서는 이 이메일로 — 두고푸드 관리자 화면에 '공급사가 변경' 알림이 남습니다.
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { BadgeCheck, Building2, Camera, FileImage, Landmark, LogOut, Pencil, Phone, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { COMMON_BANKS } from "@repo/shared/supplier-invoice";
import {
  SUPPLIER_DOC_LABELS,
  SUPPLIER_DOC_RULE_TEXT,
  SUPPLIER_ONBOARDING_MISSING_LABELS,
  type SupplierDocKind,
  type SupplierDocView,
  type SupplierOnboardingView
} from "@repo/shared/supplier-onboarding";
import { supplierDocumentImage, supplierPut, uploadSupplierDocument } from "./supplier-api";
import { ContractSteps } from "./supplier-contract-steps";
import {
  DocField,
  ONBOARDING_ORDER,
  OnboardingTextField,
  checkOnboardingDraft,
  formatBusinessInput,
  onboardingDraftOf,
  type OnboardingDraft,
  type OnboardingErrors,
  type OnboardingTextKey
} from "./supplier-onboarding-fields";
import "./supplier-onboarding.css";

export function OnboardingForm({ view, submitLabel, onSaved, onCancel, autoFocus = false }: {
  view: SupplierOnboardingView;
  submitLabel: string;
  onSaved: (next: SupplierOnboardingView, changed: string[]) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<OnboardingDraft>(() => onboardingDraftOf(view));
  const [docs, setDocs] = useState(view.docs);
  const [errors, setErrors] = useState<OnboardingErrors>({});
  const [docErrors, setDocErrors] = useState<Partial<Record<SupplierDocKind, string>>>({});
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const initialRef = useRef(draft);

  useEffect(() => {
    if (!autoFocus) return;
    const first = ONBOARDING_ORDER.find((key) => key !== "homepage" && !initialRef.current[key].trim()) ?? "businessNumber";
    formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus({ preventScroll: true });
  }, [autoFocus]);

  const change = (key: OnboardingTextKey, value: string) => {
    setDraft((current) => ({ ...current, [key]: key === "businessNumber" ? formatBusinessInput(value) : value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkOnboardingDraft(draft);
    const missingDocs: Partial<Record<SupplierDocKind, string>> = {};
    if (!docs.businessLicense) missingDocs.businessLicense = "사업자등록증 사진을 올려 주세요.";
    if (!docs.bankbook) missingDocs.bankbook = "통장 사본 사진을 올려 주세요.";
    setErrors(found);
    setDocErrors(missingDocs);
    const firstError = ONBOARDING_ORDER.find((key) => found[key]);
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

  const field = (key: OnboardingTextKey, options: { wide?: boolean; list?: string } = {}) => (
    <OnboardingTextField key={key} idBase={id} name={key} value={draft[key]} error={errors[key]} onChange={change} wide={options.wide} list={options.list} />
  );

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
        <DocField kind="businessLicense" doc={docs.businessLicense} onUploaded={onDoc} error={docErrors.businessLicense} upload={uploadSupplierDocument} loadImage={supplierDocumentImage} />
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
        <DocField kind="bankbook" doc={docs.bankbook} onUploaded={onDoc} error={docErrors.bankbook} upload={uploadSupplierDocument} loadImage={supplierDocumentImage} />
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

/** 가입 링크에서 정보를 적은 공급사의 첫 단계 이름(단계 표시 · 계약서 서명 창도 같이) */
export const ONBOARDING_CONFIRM_STEP = "입점 정보 확인";

/** 공급사 센터에 들어오자마자: 입점 정보 창(가입 링크로 정보를 낸 공급사는 '입점 정보 확인') */
export function SupplierOnboardingGate({ supplierId, view, blocking, contractNext = false, confirm = false, onSaved, onLater, onSignOut }: {
  supplierId: string;
  view: SupplierOnboardingView;
  blocking: boolean;
  /** 저장한 뒤 공급 계약서 서명 단계가 이어지면(2026-12-29) — 단계 표시 · '저장하고 다음 단계로' */
  contractNext?: boolean;
  /** 가입 링크에서 이미 적은 정보를 첫 로그인에 확인(2026-12-29) — 칸이 채워진 채로 · '정보가 맞아요' · 닫을 수 없음 */
  confirm?: boolean;
  onSaved: (next: SupplierOnboardingView) => void;
  onLater: () => void;
  onSignOut: () => void;
}) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);
  // 확인 창은 칸이 모두 차 있어 첫 칸 대신 제목에 포커스(휴대폰 자판이 바로 올라오지 않게)
  useEffect(() => {
    if (confirm) headingRef.current?.focus({ preventScroll: true });
  }, [confirm]);
  const missing = view.missing.map((key) => SUPPLIER_ONBOARDING_MISSING_LABELS[key]);
  const kicker = confirm
    ? "가입을 마쳤어요 · 마지막 확인"
    : view.required ? "두고푸드 입점을 축하드려요 · 처음 한 번만" : "입점 정보를 채워 주세요";
  const submitLabel = confirm
    ? contractNext ? "정보가 맞아요 · 계약서 서명하기" : "정보가 맞아요 · 시작하기"
    : contractNext ? "저장하고 다음 단계로" : blocking ? "저장하고 시작하기" : "저장하기";
  const savedText = confirm
    ? contractNext ? "정보를 확인했어요. 이제 공급 계약서에 서명해 주세요." : "정보를 확인했어요. 이제 공급사 센터를 둘러볼게요."
    : contractNext ? "입점 정보를 저장했어요. 이제 공급 계약서에 서명해 주세요." : "입점 정보를 저장했어요. 이제 공급사 센터를 둘러볼게요.";
  return (
    <div className="sup-payout-overlay sob-overlay" role="presentation">
      <section className={`sup-payout-modal sob-modal${confirm ? " is-confirm" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="sob-head">
          <span className="sob-head-icon" aria-hidden="true"><ShieldCheck size={22} /></span>
          <div>
            <span className="sob-kicker">{kicker}</span>
            <h2 id={titleId} ref={headingRef} tabIndex={confirm ? -1 : undefined}>{confirm ? ONBOARDING_CONFIRM_STEP : "입점 정보 등록"}</h2>
            {confirm
              ? <p>가입할 때 적어 주신 정보예요. <b>맞는지 확인</b>하고 {contractNext ? "계약서 서명으로 넘어가 주세요" : "시작해 주세요"}. 바뀐 칸이 있으면 여기서 고친 뒤 눌러 주세요.</p>
              : <p>{view.supplierName}의 사업자 정보·연락처·정산 계좌와 <b>사업자등록증 · 통장 사본</b> 사진을 한 번에 받아요. 등록한 뒤에도 <b>내 정보</b>에서 언제든 바꿀 수 있어요.</p>}
            {missing.length > 0 && <p className="sob-missing">아직 없는 칸: {missing.join(" · ")}</p>}
          </div>
        </header>
        {contractNext && <ContractSteps current="info" infoLabel={confirm ? ONBOARDING_CONFIRM_STEP : undefined} />}
        <OnboardingForm
          view={view}
          submitLabel={submitLabel}
          autoFocus={!confirm}
          onSaved={(next) => {
            toast.success(savedText);
            onSaved(next);
          }}
        />
        {blocking || confirm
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
