// 입점 성공 → 공급사 등록·정산 방식·공급사 센터 계정(2026-11-25 관리자 요청: 입점 신청 → 상담으로 정산 방식 결정 → ID를 만들고 계약대로 세팅).
// 입점 신청 상세의 진행 단계 아래에 보입니다. 저장한 진행 단계가 "입점 성공"이고 계약 형태가 있을 때만 보입니다.
// ① 공급사로 등록(이름이 같은 공급사가 있으면 연결) ② 계약대로 정산 방식 저장 ③ 공급사 센터 계정(ID)
// 2026-12-17 관리자 요청 "승인 버튼을 누르면 공급사 메일로 입점 축하 + 아이디·비밀번호를 직접 정하게": '입점 승인'이 ①②와 함께
// 입점 축하 메일(아이디·비밀번호 만들기 링크, 14일)을 보냅니다. 공급사가 만든 아이디가 곧 공급사 센터 계정 — ③이 저절로 채워짐.
// 메일을 못 보냈거나 카카오톡으로 보내고 싶으면 '링크 복사'. 관리자가 직접 만들기(공급사 관리)도 그대로 남겨 둡니다.
// 2026-12-29 관리자 요청 "MD가 '공급사 계약서 전달' 버튼을 누르면 자동으로 메일이 날아가고, 공급사는 메일 링크로 가입": 버튼 이름을
// '공급사 계약서 전달'로 바꿨고(같은 서버 API) 메일에는 공급 계약서 핵심 조건 + 가입 링크(아이디·비밀번호 · 정산 계좌 · 세금계산서 이메일 · 서류)가 들어가요.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Copy, KeyRound, Link2, Mail, Send, Store } from "lucide-react";
import { SUPPLIER_INVITE_STATUS_LABELS, type SupplierInviteView } from "@repo/shared/supplier-onboarding";
import { toast } from "sonner";
import { parsePartnerProfile, partnerContractSummary, settlementMatchesContract, type PartnerSupplierSettlement } from "@repo/shared/partner-deal";
import { SUPPLIER_CYCLE_LABELS, settlementCycleOf, settlementSettingsLabel, type SupplierSettlementCycle } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import type { SourcingRequest } from "../catalog/types";
import "./partner-supplier.css";

type RegisterResult = { created: boolean; reactivated: boolean; filled: string[]; settlementApplied: boolean; supplierId: string; supplierName: string; request: SourcingRequest };
type ApproveResult = RegisterResult & { invite: SupplierInviteView | null; link: string | null; mail: "sent" | "failed" | "skipped" | null };
type InviteResult = { invite: SupplierInviteView; link: string; mail: "sent" | "failed" | "skipped" };

function shortTime(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("링크를 복사했어요. 카카오톡 등으로 공급사에게 보내 주세요.");
  } catch {
    window.prompt("아래 링크를 길게 눌러 복사해 주세요.", text);
  }
}

/** 공급사 계약서 전달 메일(가입 링크) 상태 줄 + 전달·다시 전달·링크 복사 */
function InviteBox({ supplierId, invite, defaultEmail, lastLink, onSent }: {
  supplierId: string;
  invite: SupplierInviteView | null | undefined;
  defaultEmail: string;
  lastLink: string | null;
  onSent: (result: InviteResult) => Promise<void>;
}) {
  const [email, setEmail] = useState(invite?.email ?? defaultEmail);
  const [busy, setBusy] = useState(false);
  const status = invite?.status ?? "none";
  const send = async () => {
    setBusy(true);
    try {
      const result = await readData<InviteResult>(await apiFetch(`/catalog/admin/suppliers/${encodeURIComponent(supplierId)}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() || null })
      }));
      if (result.mail === "sent") toast.success(`공급사 계약서를 메일로 전달했어요(${result.invite.email}).`);
      else toast.warning("메일을 보내지 못했어요. 아래 '링크 복사'로 카카오톡에 보내 주세요.");
      await onSent(result);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "공급사 계약서를 전달하지 못했어요.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`partner-invite is-${status}`}>
      <p className="partner-invite-state">
        <Mail size={14} aria-hidden="true" />
        <b>공급사 계약서 전달</b>
        <span>{SUPPLIER_INVITE_STATUS_LABELS[status]}</span>
        {invite?.sentAt && <small>{shortTime(invite.sentAt)} · {invite.email}{invite.sendCount > 1 ? ` · ${invite.sendCount}번째` : ""}{invite.expiresAt && status !== "used" ? ` · ${shortTime(invite.expiresAt).replace(/ \d\d:\d\d$/, "")}까지` : ""}</small>}
      </p>
      {status !== "used" && (
        <div className="partner-invite-form">
          <label className="partner-memo-field">받을 이메일
            <input type="email" value={email} maxLength={160} onChange={(event) => setEmail(event.target.value)} placeholder="supplier@company.co.kr" />
          </label>
          <button type="button" className={status === "none" ? "primary-action" : "secondary-action"} onClick={() => void send()} disabled={busy}>
            <Send size={15} aria-hidden="true" /> {busy ? "전달하는 중…" : status === "none" ? "공급사 계약서 전달" : "계약서 다시 전달(새 링크)"}
          </button>
          {lastLink && <button type="button" className="secondary-action" onClick={() => void copyText(lastLink)}><Copy size={14} aria-hidden="true" /> 링크 복사</button>}
        </div>
      )}
      {status !== "used" && <small className="partner-invite-help">메일에는 공급 계약서 핵심 조건과 가입 링크가 들어가요. 공급사가 링크에서 아이디·비밀번호 · 정산 계좌 · 세금계산서 이메일 · 사업자등록증·통장 사본을 모두 넣으면 공급사 센터 계정이 돼요(링크 14일 · 다시 전달하면 예전 링크는 막혀요).</small>}
    </div>
  );
}

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "요청을 처리하지 못했습니다.");
  return payload.data;
}

function settlementText(settlement: PartnerSupplierSettlement | null) {
  if (!settlement) return "정산 방식 없음";
  return `${settlementSettingsLabel(settlement)}${settlement.explicit ? "" : " (기본값)"}`;
}

export function PartnerSupplierPanel({ request, onSaved }: { request: SourcingRequest; onSaved: (request: SourcingRequest) => Promise<void> }) {
  const deal = request.deal ?? null;
  const link = request.supplierLink ?? null;
  const profile = useMemo(() => parsePartnerProfile(request.details), [request.details]);
  const [name, setName] = useState(link?.supplierName ?? request.companyName ?? "");
  const [cycle, setCycle] = useState<SupplierSettlementCycle>(link?.settlement?.explicit ? link.settlement.cycle : "weekly");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(request.email ?? "");
  const [lastLink, setLastLink] = useState<string | null>(null);
  if (!deal || deal.stage !== "contracted" || !deal.contractType) return null;

  const linked = Boolean(link?.linked);
  const contract = partnerContractSummary(deal);
  // 계약 형태 "기타"는 정산 방식을 자동으로 맞추지 않습니다(공급사 관리에서 고름).
  const autoSettlement = deal.contractType !== "other";
  const matches = linked && settlementMatchesContract(deal, link?.settlement);
  const sameName = !linked && link && link.supplierName === name.trim();
  const register = async () => {
    if (!linked && !name.trim()) {
      toast.error("매입처명(공급사 이름)을 입력해 주세요.");
      return;
    }
    setBusy(true);
    try {
      const result = await readData<RegisterResult>(await apiFetch(`/catalog/admin/partner/${request.id}/register-supplier`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() || null, cycle })
      }));
      const parts = [
        result.created ? `'${result.supplierName}' 공급사를 등록했어요` : linked ? `'${result.supplierName}' 정산 방식을 계약대로 맞췄어요` : `'${result.supplierName}' 공급사와 연결했어요`,
        result.filled.length > 0 ? `신청서에서 ${result.filled.join("·")}을(를) 채웠어요` : "",
        result.reactivated ? "사용 중으로 바꿨어요" : ""
      ].filter(Boolean);
      toast.success(`${parts.join(" · ")}. ${result.request.supplierLink?.hasAccount ? "" : "이제 공급사 센터 계정(ID)을 만들어 주세요."}`.trim());
      await onSaved(result.request);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "공급사로 등록하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  // 공급사 계약서 전달 = 공급사 등록(정산 방식) + 공급사 계약서 전달 메일(가입 링크) — 2026-12-29 전 이름 '입점 승인 · 축하 메일 보내기'
  const approve = async () => {
    if (!linked && !name.trim()) {
      toast.error("매입처명(공급사 이름)을 입력해 주세요.");
      return;
    }
    setBusy(true);
    try {
      const result = await readData<ApproveResult>(await apiFetch(`/catalog/admin/partner/${request.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() || null, cycle, email: email.trim() || null })
      }));
      setLastLink(result.link);
      const registered = result.created ? `'${result.supplierName}' 공급사를 등록했어요` : `'${result.supplierName}' 공급사와 연결했어요`;
      if (!result.invite) toast.success(`${registered}. 이미 공급사 센터 계정이 있어 메일은 보내지 않았어요.`);
      else if (result.mail === "sent") toast.success(`${registered} · 공급사 계약서를 메일로 전달했어요(${result.invite.email}).`);
      else toast.warning(`${registered}. 메일은 보내지 못했어요 — '링크 복사'로 카카오톡에 보내 주세요.`);
      await onSaved(result.request);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "공급사 계약서를 전달하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const step = (done: boolean, current: boolean) => (done ? "is-done" : current ? "is-current" : "");
  return (
    <section className="partner-supplier-panel" aria-label="공급사 등록·정산 방식·계정">
      <div className="partner-deal-head">
        <strong>공급사 등록 · 정산 방식 · 계정</strong>
        <small>입점 성공한 업체를 공급사로 등록하면 계약({contract})대로 정산 방식이 맞춰지고, 공급사 센터 계정(ID)을 만들어 줄 수 있어요.</small>
      </div>
      <ol className="partner-supplier-steps">
        <li className={step(linked, !linked)}><b>{linked ? <CheckCircle2 size={14} aria-hidden="true" /> : "1"}</b>공급사 등록{linked && link ? <small>{link.supplierName}</small> : null}</li>
        <li className={step(linked && (matches || !autoSettlement), linked && !matches && autoSettlement)}><b>{linked && (matches || !autoSettlement) ? <CheckCircle2 size={14} aria-hidden="true" /> : "2"}</b>정산 방식<small>{autoSettlement ? (linked && link ? settlementText(link.settlement) : contract) : "기타 계약 · 공급사 관리에서 고르기"}</small></li>
        <li className={step(Boolean(link?.hasAccount), linked && !link?.hasAccount)}><b>{link?.hasAccount ? <CheckCircle2 size={14} aria-hidden="true" /> : "3"}</b>공급사 센터 계정{link?.hasAccount ? <small>아이디 {link.username}</small> : linked && link?.invite && link.invite.status !== "none" ? <small>{SUPPLIER_INVITE_STATUS_LABELS[link.invite.status]}</small> : null}</li>
      </ol>

      {!linked ? (
        <div className="partner-supplier-form">
          <label className="partner-memo-field">매입처명(공급사 이름)
            <input value={name} maxLength={160} onChange={(event) => setName(event.target.value)} placeholder="발주오라·상품의 매입처명과 같게" />
          </label>
          {autoSettlement && (
            <label className="partner-memo-field">정산(지급) 주기
              <select value={cycle} onChange={(event) => setCycle(settlementCycleOf(event.target.value, "weekly"))}>
                <option value="weekly">{SUPPLIER_CYCLE_LABELS.weekly} · 월~일 판매분을 다음 주 월요일에 지급</option>
                <option value="monthly">{SUPPLIER_CYCLE_LABELS.monthly} · 한 달 판매분을 다음 달 1~3일에 지급</option>
                <option value="daily">{SUPPLIER_CYCLE_LABELS.daily} · 그날 판매분을 그날 지급(입금 확인 후 출고)</option>
              </select>
            </label>
          )}
          <p className="partner-supplier-fill">
            신청서에서 채울 정보 · 대표자 <b>{profile.representative || "없음"}</b> · 사업자등록번호 <b>{profile.businessNumber || "없음"}</b> · 연락처 <b>{request.contact || "없음"}</b> · 이메일 <b>{request.email || "없음"}</b>
            <span>이미 공급사에 적힌 칸은 덮어쓰지 않아요.</span>
          </p>
          {sameName && link && <p className="partner-supplier-note"><Link2 size={14} aria-hidden="true" /> 이름이 같은 공급사 '{link.supplierName}'가 이미 있어요 — 새로 만들지 않고 이 공급사와 연결해요{link.isActive ? "" : "(사용 중지 상태 → 사용 중으로 바꿈)"}.</p>}
          <label className="partner-memo-field">계약서 받을 이메일
            <input type="email" value={email} maxLength={160} onChange={(event) => setEmail(event.target.value)} placeholder="supplier@company.co.kr" />
          </label>
          <p className="partner-supplier-fill partner-approve-note">
            <b>공급사 계약서 전달</b>을 누르면 공급사로 등록{autoSettlement ? "하고 계약대로 정산 방식을 맞춘 뒤" : "한 뒤"} 이 이메일로 <b>공급 계약서와 가입 링크</b>를 보내요. 공급사가 링크에서 <b>아이디·비밀번호 · 정산 계좌 · 세금계산서 이메일 · 사업자등록증·통장 사본</b>을 모두 넣으면 공급사 센터 계정이 되고, 처음 로그인해 적은 정보를 확인한 뒤 <b>계약서에 서명하면 최종 입점</b>이에요.
          </p>
          <div className="partner-supplier-actions">
            <button type="button" className="primary-action" onClick={() => void approve()} disabled={busy}>
              <Send size={16} aria-hidden="true" /> {busy ? "전달하는 중…" : "공급사 계약서 전달"}
            </button>
            <button type="button" className="secondary-action" onClick={() => void register()} disabled={busy}>
              <Store size={15} aria-hidden="true" /> {sameName ? "연결만 하기(메일 없이)" : "공급사 등록만 하기(메일 없이)"}
            </button>
          </div>
        </div>
      ) : link ? (
        <div className="partner-supplier-linked">
          <p className="partner-supplier-summary"><b>{link.supplierName}</b><span>{settlementText(link.settlement)}</span></p>
          {autoSettlement && !matches && <p className="partner-supplier-warn"><AlertTriangle size={14} aria-hidden="true" /> 정산 방식이 계약({contract})과 달라요 — 아래 "정산 방식 계약대로 맞추기"를 눌러 주세요.</p>}
          {link.taxProblems.length > 0 && <p className="partner-supplier-warn"><AlertTriangle size={14} aria-hidden="true" /> 세금계산서 정보 부족: {link.taxProblems.join(", ")} — 공급사 관리에서 채워 주세요(판매 수수료 세금계산서에 필요).</p>}
          <div className="partner-supplier-actions">
            {autoSettlement && !matches && (
              <button type="button" className="secondary-action" onClick={() => void register()} disabled={busy}>{busy ? "맞추는 중…" : "정산 방식 계약대로 맞추기"}</button>
            )}
            <Link className="secondary-action" to={`/admin/suppliers?supplier=${encodeURIComponent(link.supplierId)}`}>공급사 관리에서 보기</Link>
            {link.hasAccount
              ? <span className="partner-supplier-account"><KeyRound size={14} aria-hidden="true" /> 계정 있음 · {link.username}{link.invite?.status === "used" && link.invite.usedAt ? " · 공급사가 직접 만듦" : ""}</span>
              : <Link className="secondary-action" to={`/admin/suppliers?account=${encodeURIComponent(link.supplierId)}`}><KeyRound size={15} aria-hidden="true" /> 계정 직접 만들기</Link>}
          </div>
          {!link.hasAccount && (
            <InviteBox
              supplierId={link.supplierId}
              invite={link.invite}
              defaultEmail={request.email ?? ""}
              lastLink={lastLink}
              onSent={async (result) => {
                setLastLink(result.link);
                await onSaved({ ...request, supplierLink: { ...link, invite: result.invite } });
              }}
            />
          )}
        </div>
      ) : null}
    </section>
  );
}
