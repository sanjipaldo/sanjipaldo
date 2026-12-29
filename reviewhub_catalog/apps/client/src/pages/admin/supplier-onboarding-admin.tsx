// 관리자 공급사 관리 → '입점 정보'(2026-12-17 관리자 요청 "공급사가 다 쓰면 그 데이터도 마스터 관리자 페이지에 들어오게"):
// 공급사가 첫 로그인 때 낸 사업자 정보·연락처·세금계산서 이메일·정산 계좌와 사업자등록증·통장 사본 사진(공개 주소 없이 서버가 관리자에게만 사진 내용을 보냄)을 보고,
// 아직 아이디가 없으면 입점 축하 메일(아이디·비밀번호 만들기 링크)을 보내거나 다시 보냅니다.
// 2026-12-29부터 버튼 이름은 '공급사 계약서 전달'(메일 = 공급 계약서 핵심 조건 + 가입 링크, 같은 서버 API).
import { useCallback, useEffect, useState } from "react";
import { Copy, ExternalLink, FileImage, Mail, Send, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  SUPPLIER_DOC_KINDS,
  SUPPLIER_DOC_LABELS,
  SUPPLIER_INVITE_STATUS_LABELS,
  SUPPLIER_ONBOARDING_MISSING_LABELS,
  fileSizeText,
  type SupplierDocKind,
  type SupplierInviteView,
  type SupplierOnboardingView
} from "@repo/shared/supplier-onboarding";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { SupplierContractAdminSection } from "./supplier-contract-admin";
import "./supplier-onboarding-admin.css";

type AdminOnboarding = { supplierId: string; onboarding: SupplierOnboardingView; invite: SupplierInviteView; username: string | null; joinEnabled: boolean };

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "요청을 처리하지 못했습니다.");
  return payload.data;
}

function timeText(iso: string | null | undefined) {
  if (!iso) return "-";
  const date = new Date(iso);
  return `${date.getFullYear()}.${date.getMonth() + 1}.${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function DocPreview({ supplierId, kind, has }: { supplierId: string; kind: SupplierDocKind; has: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // 서버가 로그인한 관리자에게만 사진 내용을 보냄(공개 주소 없음) → 이 화면 안 그림 주소(blob:)로 보여 주고 닫으면 풀어 줌
  useEffect(() => {
    if (!has) return;
    let active = true;
    let made: string | null = null;
    void apiFetch(`/catalog/admin/suppliers/${encodeURIComponent(supplierId)}/documents/${kind}`, { silent: true })
      .then(async (response) => {
        if (!response.ok) await readData<never>(response); // 서버가 보낸 문구로 오류
        return response.blob();
      })
      .then((image) => {
        if (!active) return;
        made = URL.createObjectURL(image);
        setUrl(made);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [supplierId, kind, has]);
  if (!has) return <div className="soa-doc is-missing"><FileImage size={26} aria-hidden="true" /><span>{SUPPLIER_DOC_LABELS[kind]}<br />아직 안 올림</span></div>;
  return (
    <a className="soa-doc" href={url ?? undefined} target="_blank" rel="noreferrer" aria-label={`${SUPPLIER_DOC_LABELS[kind]} 크게 보기`} onClick={(event) => { if (!url) event.preventDefault(); }}>
      {url ? <img src={url} alt={SUPPLIER_DOC_LABELS[kind]} /> : <span className="soa-doc-wait">{failed ? "불러오지 못함" : "불러오는 중…"}</span>}
      <b>{SUPPLIER_DOC_LABELS[kind]} <ExternalLink size={12} aria-hidden="true" /></b>
    </a>
  );
}

export function SupplierOnboardingAdminModal({ supplier, onClose, onChanged }: { supplier: { id: string; name: string; email?: string | null }; onClose: () => void; onChanged?: () => void }) {
  const [data, setData] = useState<AdminOnboarding | null>(null);
  const [error, setError] = useState("");
  const [email, setEmail] = useState(supplier.email ?? "");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await readData<AdminOnboarding>(await apiFetch(`/catalog/admin/suppliers/${encodeURIComponent(supplier.id)}/onboarding`, { silent: true }));
      setData(next);
      if (next.invite.email) setEmail((current) => current || next.invite.email || "");
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "입점 정보를 불러오지 못했습니다.");
    }
  }, [supplier.id]);
  useEffect(() => { void load(); }, [load]);

  const send = async () => {
    setBusy(true);
    try {
      const result = await readData<{ invite: SupplierInviteView; link: string; mail: string }>(await apiFetch(`/catalog/admin/suppliers/${encodeURIComponent(supplier.id)}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() || null })
      }));
      setLink(result.link);
      if (result.mail === "sent") toast.success(`공급사 계약서를 메일로 전달했어요(${result.invite.email}).`);
      else toast.warning("메일을 보내지 못했어요. '링크 복사'로 카카오톡에 보내 주세요.");
      await load();
      onChanged?.();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "공급사 계약서를 전달하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success("링크를 복사했어요.");
    } catch {
      window.prompt("아래 링크를 길게 눌러 복사해 주세요.", link);
    }
  };

  const view = data?.onboarding;
  const invite = data?.invite;
  const rows: Array<[string, string | null | undefined, boolean?]> = view ? [
    ["사업자등록번호", view.businessNumber],
    ["대표자", view.info.representative],
    ["업태", view.info.bizType],
    ["종목", view.info.bizItem],
    ["사업장 주소", view.info.address, true],
    ["고객센터 번호", view.info.csPhone],
    ["휴대폰 번호", view.info.mobile],
    ["세금계산서 이메일", view.info.taxEmail, true],
    ["회사 홈페이지", view.info.homepage, true],
    ["정산 계좌", view.bank ? `${view.bank.bankName} ${view.bank.accountNumber} · 예금주 ${view.bank.accountHolder}` : null, true]
  ] : [];

  return (
    <AdminSheetModal
      kicker="SUPPLIER ONBOARDING"
      title={`${supplier.name} · 입점 정보`}
      description="공급사가 공급사 센터에 처음 로그인할 때 낸 정보와 서류예요. 공급사가 바꾸면 '공급사 정보 변경' 알림에도 남아요."
      onClose={onClose}
      wide
      className="soa-modal"
      footer={<button type="button" className="secondary-action" onClick={onClose}>닫기</button>}
    >
      {error && <p className="soa-error" role="alert">{error}</p>}
      {!data && !error && <div className="admin-loading inline"><div className="spinner" /><span>입점 정보를 불러오는 중…</span></div>}
      {data && view && invite && (
        <div className="soa-body">
          <section className={`soa-account is-${invite.status}`}>
            <div className="soa-account-head">
              {data.username ? <ShieldCheck size={18} aria-hidden="true" /> : <Mail size={18} aria-hidden="true" />}
              <div>
                <b>{data.username ? `공급사 센터 아이디 ${data.username}` : "아직 공급사 센터 아이디가 없어요"}</b>
                <small>공급사 계약서 전달 · {SUPPLIER_INVITE_STATUS_LABELS[invite.status]}{invite.sentAt ? ` · ${timeText(invite.sentAt)} · ${invite.email}` : ""}{invite.expiresAt && invite.status === "sent" ? ` · ${timeText(invite.expiresAt).slice(0, 10)}까지` : ""}</small>
              </div>
            </div>
            {!data.username && (
              <div className="soa-invite-form">
                <label>받을 이메일<input type="email" value={email} maxLength={160} onChange={(event) => setEmail(event.target.value)} placeholder="supplier@company.co.kr" /></label>
                <button type="button" className="primary-action" onClick={() => void send()} disabled={busy || !data.joinEnabled}><Send size={15} aria-hidden="true" /> {busy ? "전달하는 중…" : invite.status === "none" ? "공급사 계약서 전달" : "계약서 다시 전달(새 링크)"}</button>
                {link && <button type="button" className="secondary-action" onClick={() => void copy()}><Copy size={14} aria-hidden="true" /> 링크 복사</button>}
                {!data.joinEnabled && <small className="soa-invite-off">지금은 아이디 만들기 링크를 만들 수 없어요(서버 설정 확인이 필요해요). 공급사 관리의 '계정'으로 직접 만들어 주세요.</small>}
              </div>
            )}
          </section>
          <section className="soa-info">
            <div className="soa-info-head">
              <b>입점 정보</b>
              <small>{view.submittedAt ? `처음 낸 때 ${timeText(view.submittedAt)}${view.updatedAt && view.updatedAt !== view.submittedAt ? ` · 마지막으로 바꾼 때 ${timeText(view.updatedAt)}` : ""}` : "아직 내지 않았어요"}</small>
            </div>
            {view.missing.length > 0 && <p className="soa-missing">빠진 칸: {view.missing.map((key) => SUPPLIER_ONBOARDING_MISSING_LABELS[key]).join(" · ")}</p>}
            <dl className="soa-list">
              {rows.map(([label, value, wide]) => <div key={label} className={wide ? "is-wide" : undefined}><dt>{label}</dt><dd className={value ? undefined : "is-missing"}>{value || "미등록"}</dd></div>)}
            </dl>
          </section>
          <section className="soa-docs" aria-label="서류 사진">
            {SUPPLIER_DOC_KINDS.map((kind) => (
              <div key={kind} className="soa-doc-wrap">
                <DocPreview supplierId={supplier.id} kind={kind} has={Boolean(view.docs[kind])} />
                {view.docs[kind] && <small>{view.docs[kind]?.name} · {fileSizeText(view.docs[kind]?.size ?? 0)} · {timeText(view.docs[kind]?.uploadedAt)}</small>}
              </div>
            ))}
          </section>
          {/* 공급 계약서(2026-12-29) — 서명한 계약서 보기·인쇄 · 서명 요청 */}
          <SupplierContractAdminSection supplierId={supplier.id} supplierName={supplier.name} />
        </div>
      )}
    </AdminSheetModal>
  );
}
