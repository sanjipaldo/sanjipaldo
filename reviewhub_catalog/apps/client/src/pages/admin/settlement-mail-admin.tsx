// 정산일 아침 8시 공급사 자동 메일(2026-11-30 관리자 요청 "정산날이 되면 아침 8시에 공급사 등록 메일로 '오늘 정산 이렇게 예정이다'
// 자동 메일, cs.doogo@gmail.com에서"). 공급사 정산 맨 위 '오늘 지급할 것' 아래 한 줄(SettlementMailStrip) → '자세히' 창:
// 켜기·끄기 · 보내는 주소 · 오늘 보낼 공급사와 상태(보냄·보낼 예정·실패·이메일 없음) · 메일 미리보기 · 지금 보내기 · 최근 실행.
// 2026-12-01: '보낸 N곳 모두 다시 보내기'(이미 보낸 곳에 지금 양식 — 정산서 다운로드 버튼·PDF·엑셀 첨부 — 으로 한 번 더, 한 번 누르면 이 창에서는
// 다시 보낸 곳을 빼고 셈). 같은 날 '판매 수수료 청구 메일'(매월 1일 · 판매수수료 공급사에게 지난달 판매 대금 × 수수료율 입금 요청) 칸:
// 켜기·끄기 · (주) 두고홀딩스 입금 계좌 넣기 · 이번 달 보낼 곳 · 미리보기 · 보내기(서버 settlement-mail.ts planFeeMail · commission-mail.ts).
// 서버 /api/settlement-mail/admin… (services/settlement-mail.ts). 서버가 아직 없으면(배포 전 미리보기) 이 줄은 그리지 않아요.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, Eye, Landmark, Mail, MailWarning, Pencil, RotateCcw, Send } from "lucide-react";
import { toast } from "sonner";
import type { SettlementRecordKind } from "@repo/shared/supplier-portal";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, readData, won } from "./sales-admin-shared";
import { dayTitle, periodTitle } from "./settlement-labels";
import "./settlement-mail.css";

type MailItem = {
  kind: Exclude<SettlementRecordKind, "fee">;
  period: string;
  start: string;
  end: string;
  payoutFrom: string;
  payoutTo: string;
  type: "commission" | "wholesale";
  commissionRate: number;
  payoutAmount: number;
  carry: number;
  suggested: number;
};
export type SettlementMailTarget = {
  supplierName: string;
  supplierId: string | null;
  emails: string[];
  amount: number;
  status: "pending" | "sent" | "failed" | "no-email";
  sentAt: string | null;
  sentTo: string[];
  tries: number;
  error: string | null;
  items: MailItem[];
};
type FeeRun = { month: string | null; targets: number; sent: number; failed: number; noEmail: number; leftover: number; billed?: number; note?: string | null };
type MailRun = { at: string; date: string; trigger: "cron" | "admin"; by: string | null; targets: number; sent: number; failed: number; noEmail: number; leftover: number; off?: boolean; note?: string | null; fee?: FeeRun };
export type FeeAccount = { bankName: string; accountNumber: string; accountHolder: string };
export type FeeMailTarget = {
  supplierName: string;
  supplierId: string | null;
  emails: string[];
  netAmount: number;
  commissionRate: number;
  commission: number;
  /** 입금할 금액(부가세 설정대로) */
  amount: number;
  feeStatus: "pending" | "paid";
  status: SettlementMailTarget["status"];
  sentAt: string | null;
  sentTo: string[];
  tries: number;
  error: string | null;
};
type FeeInfo = { enabled: boolean; account: FeeAccount | null; month: string | null; dueFrom: string | null; dueTo: string | null; next: string | null; vatIncluded: boolean; targets: FeeMailTarget[] };
export type SettlementMailStatusData = {
  today: string;
  hour: number;
  enabled: boolean;
  transport: "resend" | "smtp" | "none";
  from: string | null;
  replyTo: string;
  dailySkipped: number;
  targets: SettlementMailTarget[];
  runs: MailRun[];
  /** 판매 수수료 청구 메일(2026-12-01 — 예전 서버면 없음) */
  fee?: FeeInfo;
};
type Preview = { title: string; mail: "settlement" | "fee"; sample: boolean; to: string[]; subject: string; html: string; attachments?: string[]; accountMissing?: boolean };
type SendResult = { at?: string; sent: number; failed: number; leftover: number; note?: string | null; fee?: FeeRun };
type MailKind = "settlement" | "fee";

const STATUS_TEXT: Record<SettlementMailTarget["status"], string> = { sent: "보냄", pending: "보낼 예정", failed: "보내지 못함", "no-email": "이메일 없음" };

/** "오전 8:03" */
function clock(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" });
}

function counts(data: SettlementMailStatusData) {
  const by = (status: SettlementMailTarget["status"]) => data.targets.filter((target) => target.status === status).length;
  return { sent: by("sent"), pending: by("pending"), failed: by("failed"), noEmail: by("no-email") };
}

function feeCounts(fee: FeeInfo | undefined) {
  const targets = fee?.month ? fee.targets : [];
  const by = (status: SettlementMailTarget["status"]) => targets.filter((target) => target.status === status).length;
  return { total: targets.length, sent: by("sent"), pending: by("pending"), failed: by("failed"), noEmail: by("no-email") };
}

/** 지금 보내기로 나갈 판매 수수료 정산서(켜져 있고 계좌가 있을 때만) */
function feeUnsent(fee: FeeInfo | undefined) {
  if (!fee?.enabled || !fee.account) return 0;
  const count = feeCounts(fee);
  return count.pending + count.failed;
}

function stripSummary(data: SettlementMailStatusData) {
  if (!data.enabled) return { tone: "off", text: "꺼져 있어요 · 정산일에 메일을 보내지 않아요" };
  if (data.transport === "none") return { tone: "warn", text: "메일 발송 설정이 없어 보내지 못해요" };
  const fee = feeCounts(data.fee);
  const feeWarn = fee.total > 0 && data.fee?.enabled && !data.fee.account;
  const feeText = fee.total > 0 && data.fee?.enabled
    ? (feeWarn ? `수수료 정산서 ${fee.total}곳 · 입금 계좌를 넣어 주세요` : `수수료 정산서 ${fee.sent}곳 보냄${fee.pending + fee.failed > 0 ? ` · 보낼 곳 ${fee.pending + fee.failed}` : ""}`)
    : null;
  if (data.targets.length === 0) {
    if (feeText) return { tone: feeWarn || fee.failed > 0 ? "warn" : fee.pending > 0 ? "todo" : "done", text: feeText };
    return { tone: "idle", text: `${dayTitle(data.today)} 보낼 정산 메일 없음` };
  }
  const count = counts(data);
  const parts = [
    `오늘 ${count.sent}곳 보냄`,
    count.pending > 0 ? `보낼 곳 ${count.pending}` : null,
    count.failed > 0 ? `실패 ${count.failed}` : null,
    count.noEmail > 0 ? `이메일 없음 ${count.noEmail}` : null,
    feeText
  ].filter(Boolean);
  return { tone: count.failed > 0 || count.noEmail > 0 || feeWarn ? "warn" : count.pending > 0 || fee.pending > 0 ? "todo" : "done", text: parts.join(" · ") };
}

/** "2026-11" → "11월" */
const monthLabel = (month: string) => `${Number(month.slice(5, 7))}월`;
/** "2027-01-01" → "2026-12"(그 날짜의 지난달) */
function previousMonth(dateKey: string) {
  const [year, month] = dateKey.split("-").map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}
/** 입금 기간 "12월 1~3일" */
function dueLabel(from: string | null, to: string | null) {
  if (!from || !to) return "";
  return `${Number(from.slice(5, 7))}월 ${Number(from.slice(8, 10))}~${Number(to.slice(8, 10))}일`;
}

export function SettlementMailStrip() {
  const [data, setData] = useState<SettlementMailStatusData | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await readData<SettlementMailStatusData>(await apiFetch("/settlement-mail/admin", { silent: true }));
      if (!result || !Array.isArray(result.targets)) throw new Error("응답 모양이 달라요.");
      setData(result);
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (!data) return null;
  const summary = stripSummary(data);
  return (
    <>
      <button type="button" className={`smail-strip is-${summary.tone}`} onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span className="smail-strip-icon" aria-hidden="true">{summary.tone === "warn" ? <MailWarning size={16} /> : <Mail size={16} />}</span>
        <span className="smail-strip-text"><b>정산일 자동 메일</b><span>매일 오전 {data.hour}시</span><em>{summary.text}</em></span>
        <span className="smail-strip-go">자세히</span>
      </button>
      {open && <SettlementMailSheet data={data} onClose={() => setOpen(false)} onReload={load} />}
    </>
  );
}

function TargetCard({ target, busy, onPreview, onSend }: { target: SettlementMailTarget; busy: boolean; onPreview: () => void; onSend: (resend: boolean) => void }) {
  return (
    <li className={`smail-card is-${target.status}`}>
      <div className="smail-card-head">
        <strong>{target.supplierName}</strong>
        <span className={`smail-chip is-${target.status}`}>
          {target.status === "sent" ? <CheckCircle2 size={13} aria-hidden="true" /> : target.status === "pending" ? <Clock3 size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
          {STATUS_TEXT[target.status]}{target.status === "sent" && target.sentAt ? ` · ${clock(target.sentAt)}` : ""}
        </span>
      </div>
      <ul className="smail-items">
        {target.items.map((item) => (
          <li key={`${item.kind}|${item.period}`}><span>{periodTitle(item.kind, item.period)}</span><b>{won(item.suggested)}</b></li>
        ))}
      </ul>
      {target.emails.length > 0 ? (
        <p className="smail-to"><Mail size={13} aria-hidden="true" /><span>{target.emails.join(", ")}</span></p>
      ) : (
        <p className="smail-to is-missing">
          <MailWarning size={13} aria-hidden="true" />
          <span>공급사 관리에 이메일이 없어요.{" "}{target.supplierId ? <Link to={`/admin/suppliers?supplier=${encodeURIComponent(target.supplierId)}`}>이메일 넣기 ›</Link> : "공급사 관리에 먼저 등록해 주세요."}</span>
        </p>
      )}
      {target.status === "failed" && <p className="smail-error">{target.error ?? "보내지 못했어요"}{target.tries > 0 ? ` · ${target.tries}번 시도` : ""}</p>}
      <div className="smail-actions">
        <button type="button" className="outline-button" onClick={onPreview}><Eye size={14} aria-hidden="true" /> 미리보기</button>
        {target.emails.length > 0 && (
          target.status === "sent"
            ? <button type="button" className="outline-button" onClick={() => onSend(true)} disabled={busy}><RotateCcw size={14} aria-hidden="true" /> 다시 보내기</button>
            : <button type="button" className="primary-action" onClick={() => onSend(false)} disabled={busy}><Send size={14} aria-hidden="true" /> 보내기</button>
        )}
      </div>
    </li>
  );
}

/** (주) 두고홀딩스 입금 계좌 — 판매 수수료(영업 대행) 정산서에 그대로 적혀 나가요(관리자만 보는 화면) */
function FeeAccountBox({ account, onSaved }: { account: FeeAccount | null; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(!account);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<FeeAccount>(account ?? { bankName: "", accountNumber: "", accountHolder: "(주) 두고홀딩스" });
  useEffect(() => {
    setEditing(!account);
    if (account) setForm(account);
  }, [account]);

  const save = async () => {
    setSaving(true);
    try {
      await readData(await apiFetch("/settlement-mail/admin/fee-account", jsonInit("PUT", { bankName: form.bankName.trim(), accountNumber: form.accountNumber.trim(), accountHolder: form.accountHolder.trim() })));
      toast.success("판매 수수료 입금 계좌를 저장했어요.");
      await onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  if (account && !editing) {
    return (
      <div className="smail-account">
        <Landmark size={16} aria-hidden="true" />
        <p><span>입금 받을 계좌</span><b>{account.bankName} {account.accountNumber}</b><em>예금주 {account.accountHolder}</em></p>
        <button type="button" className="outline-button" onClick={() => setEditing(true)}><Pencil size={13} aria-hidden="true" /> 바꾸기</button>
      </div>
    );
  }
  const ready = form.bankName.trim() && form.accountNumber.trim() && form.accountHolder.trim();
  return (
    <form className="smail-account-form" onSubmit={(event) => { event.preventDefault(); if (ready) void save(); }}>
      {!account && <p className="smail-account-warn"><AlertTriangle size={14} aria-hidden="true" /> 입금 받을 계좌를 넣어야 판매 수수료 정산서가 나가요. 정산서에 그대로 적혀요.</p>}
      <div className="smail-account-fields">
        <label><span>은행</span><input value={form.bankName} onChange={(event) => setForm({ ...form, bankName: event.target.value })} placeholder="예: 기업은행" maxLength={30} /></label>
        <label><span>계좌번호</span><input value={form.accountNumber} onChange={(event) => setForm({ ...form, accountNumber: event.target.value })} placeholder="숫자와 - 만" inputMode="numeric" maxLength={40} /></label>
        <label><span>예금주</span><input value={form.accountHolder} onChange={(event) => setForm({ ...form, accountHolder: event.target.value })} maxLength={40} /></label>
      </div>
      <div className="smail-account-actions">
        {account && <button type="button" className="outline-button" onClick={() => { setForm(account); setEditing(false); }}>취소</button>}
        <button type="submit" className="primary-action" disabled={!ready || saving}>{saving ? "저장 중…" : "계좌 저장"}</button>
      </div>
    </form>
  );
}

function FeeTargetCard({ target, month, busy, onPreview, onSend }: { target: FeeMailTarget; month: string; busy: boolean; onPreview: () => void; onSend: (resend: boolean) => void }) {
  return (
    <li className={`smail-card is-${target.status}`}>
      <div className="smail-card-head">
        <strong>{target.supplierName}</strong>
        <span className={`smail-chip is-${target.status}`}>
          {target.status === "sent" ? <CheckCircle2 size={13} aria-hidden="true" /> : target.status === "pending" ? <Clock3 size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
          {STATUS_TEXT[target.status]}{target.status === "sent" && target.sentAt ? ` · ${clock(target.sentAt)}` : ""}
        </span>
      </div>
      <ul className="smail-items">
        <li><span>{monthLabel(month)} 판매 수수료 · 입금 요청</span><b>{won(target.amount)}</b></li>
        <li className="is-sub"><span>판매 대금 {won(target.netAmount)} × {target.commissionRate}%</span><span>{target.feeStatus === "paid" ? "청구함 · 입금 대기" : "청구 전"}</span></li>
      </ul>
      {target.emails.length > 0 ? (
        <p className="smail-to"><Mail size={13} aria-hidden="true" /><span>{target.emails.join(", ")}</span></p>
      ) : (
        <p className="smail-to is-missing">
          <MailWarning size={13} aria-hidden="true" />
          <span>공급사 관리에 이메일이 없어요.{" "}{target.supplierId ? <Link to={`/admin/suppliers?supplier=${encodeURIComponent(target.supplierId)}`}>이메일 넣기 ›</Link> : "공급사 관리에 먼저 등록해 주세요."}</span>
        </p>
      )}
      {target.status === "failed" && <p className="smail-error">{target.error ?? "보내지 못했어요"}{target.tries > 0 ? ` · ${target.tries}번 시도` : ""}</p>}
      <div className="smail-actions">
        <button type="button" className="outline-button" onClick={onPreview}><Eye size={14} aria-hidden="true" /> 미리보기</button>
        {target.emails.length > 0 && (
          target.status === "sent"
            ? <button type="button" className="outline-button" onClick={() => onSend(true)} disabled={busy}><RotateCcw size={14} aria-hidden="true" /> 다시 보내기</button>
            : <button type="button" className="primary-action" onClick={() => onSend(false)} disabled={busy}><Send size={14} aria-hidden="true" /> 보내기</button>
        )}
      </div>
    </li>
  );
}

export function SettlementMailSheet({ data, onClose, onReload }: { data: SettlementMailStatusData; onClose: () => void; onReload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  // '모두 다시 보내기'를 누른 실행 시각(서버 시각) — 그 뒤에 보낸 곳은 다시 보낸 것으로 보고 버튼 수에서 뺌
  const [resentAt, setResentAt] = useState<string | null>(null);
  const count = counts(data);
  const fee = data.fee;
  const feeCount = feeCounts(fee);
  const unsent = count.pending + count.failed + feeUnsent(fee);
  // 입금 계좌가 없어 아직 못 보내는 판매 수수료 정산서
  const feeWaiting = fee?.enabled && !fee.account ? feeCount.pending + feeCount.failed : 0;
  const canSend = data.transport !== "none";
  const sentTargets = data.targets.filter((target) => target.status === "sent" && target.emails.length > 0);
  const resendWaiting = resentAt ? sentTargets.filter((target) => !target.sentAt || target.sentAt < resentAt) : sentTargets;

  const toggle = async (enabled: boolean, field: "enabled" | "feeEnabled" = "enabled") => {
    setBusy(true);
    try {
      await readData(await apiFetch("/settlement-mail/admin/settings", jsonInit("PUT", { [field]: enabled })));
      const name = field === "feeEnabled" ? "판매 수수료 청구 메일" : "정산일 자동 메일";
      toast.success(enabled ? `${name}을 켰어요.` : `${name}을 껐어요.`);
      await onReload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const openPreview = async (supplierName: string | null, mail: MailKind = "settlement") => {
    try {
      const params = new URLSearchParams();
      if (supplierName) params.set("supplier", supplierName);
      if (mail === "fee") params.set("mail", "fee");
      const query = params.toString() ? `?${params.toString()}` : "";
      const result = await readData<Omit<Preview, "title" | "mail">>(await apiFetch(`/settlement-mail/admin/preview${query}`, { silent: true }));
      const title = mail === "fee" ? `판매 수수료(영업 대행) 정산서 · ${supplierName ?? "예시"}` : supplierName ?? "예시 메일";
      setPreview({ ...result, mail, title });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "미리보기를 불러오지 못했습니다.");
    }
  };

  const send = async (suppliers: string[] | null, resend = false, bulk = false, mail?: MailKind) => {
    const names = suppliers ?? [];
    const label = names.length === 1
      ? `'${names[0]}'에`
      : bulk
        ? `이미 보낸 ${names.length}곳(${names.slice(0, 3).join(", ")}${names.length > 3 ? ` 외 ${names.length - 3}곳` : ""})에`
        : `아직 보내지 않은 ${unsent}곳에`;
    const what = mail === "fee" ? "판매 수수료(영업 대행) 정산서" : "정산 예정 메일";
    const again = resend ? (mail === "fee" ? "\n이미 보낸 수수료 정산서를 한 번 더 보내요." : "\n이미 보낸 메일을 지금 양식(정산서 다운로드 버튼 · 거래명세서 PDF·엑셀 첨부)으로 한 번 더 보내요.") : "";
    if (!window.confirm(`${label} ${what}${mail === "fee" ? "를" : "을"} 지금 보낼까요?${again}`)) return;
    setBusy(true);
    try {
      const body = suppliers ? { suppliers, resend, ...(mail ? { mail } : {}) } : {};
      const result = await readData<SendResult>(await apiFetch("/settlement-mail/admin/send", jsonInit("POST", body)));
      if (bulk && result.at) setResentAt(result.at);
      const sent = result.sent + (result.fee?.sent ?? 0);
      const failed = result.failed + (result.fee?.failed ?? 0);
      const leftover = result.leftover + (result.fee?.note ? 0 : result.fee?.leftover ?? 0);
      if (failed > 0) toast.error(`${sent}곳 보냄 · ${failed}곳은 보내지 못했어요.`);
      else if (leftover > 0) toast.error(`${sent}곳 보냄 · ${leftover}곳은 시간이 모자라 아직 못 보냈어요. 버튼을 한 번 더 눌러 주세요.`);
      else if (sent > 0) toast.success(mail === "fee" ? `${sent}곳에 판매 수수료(영업 대행) 정산서를 보냈어요.` : `${sent}곳에 정산 예정 메일을 보냈어요.`);
      else toast.message(result.fee?.note ?? result.note ?? "보낼 메일이 없어요.");
      await onReload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "보내지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminSheetModal
      kicker={`매일 오전 ${data.hour}시 자동`}
      title={preview ? `메일 미리보기 · ${preview.title}` : "정산일 자동 메일"}
      description={preview ? undefined : "지급일이 된 주 정산(월요일 · 지난주 판매분)·월 정산(1~3일 · 지난달 판매분) 공급사에게 공급사 관리에 등록된 이메일로 정산서(입금 예정 금액·정산 내역·상품별 판매 · 정산서 다운로드 버튼)와 거래명세서 PDF·엑셀 파일을 보내요. 매월 1일에는 판매수수료 공급사에게 판매 수수료(영업 대행) 정산서도 보내요. 같은 메일은 한 번만 보내요."}
      onClose={onClose}
      wide
      className="smail-modal"
      footer={preview ? (
        <div className="smail-foot">
          <button type="button" className="outline-button" onClick={() => setPreview(null)}><ArrowLeft size={15} aria-hidden="true" /> 목록으로</button>
          <button type="button" className="outline-button" onClick={onClose}>닫기</button>
        </div>
      ) : (
        <div className="smail-foot">
          <span>{unsent > 0 ? <>아직 보내지 않은 곳 <b>{unsent}곳</b></> : feeWaiting > 0 ? <>수수료 정산서 <b>{feeWaiting}곳</b>은 입금 계좌를 넣으면 보낼 수 있어요</> : "오늘 보낼 메일을 모두 보냈어요"}</span>
          <div>
            <button type="button" className="outline-button" onClick={onClose}>닫기</button>
            {unsent > 0 && <button type="button" className="primary-action" onClick={() => void send(null)} disabled={busy || !canSend}><Send size={15} aria-hidden="true" /> 지금 보내기</button>}
          </div>
        </div>
      )}
    >
      {preview ? (
        <div className="smail-preview">
          <dl>
            <div><dt>받는 사람</dt><dd>{preview.sample ? "예시(실제로 보내지 않아요)" : preview.to.join(", ")}</dd></div>
            <div><dt>보내는 사람</dt><dd>{data.from ?? "메일 발송 설정 없음"}</dd></div>
            <div><dt>제목</dt><dd>{preview.subject}</dd></div>
            <div><dt>첨부</dt><dd>{preview.mail === "fee" ? "없음(수수료 정산서는 파일을 붙이지 않아요)" : preview.attachments && preview.attachments.length > 0 ? preview.attachments.join(", ") : "없음(거래명세서를 만들지 못하면 본문에 안내해요)"}</dd></div>
            {preview.accountMissing && <div><dt>입금 계좌</dt><dd className="is-warn">아직 없어요 — 계좌를 넣어야 수수료 정산서가 나가요</dd></div>}
          </dl>
          <iframe title="정산 메일 미리보기" sandbox="" srcDoc={preview.html} />
        </div>
      ) : (
        <div className="smail-body">
          <section className="smail-setting" aria-label="자동 메일 설정">
            <label className="smail-switch">
              <input type="checkbox" role="switch" checked={data.enabled} disabled={busy} onChange={(event) => void toggle(event.target.checked)} />
              <span aria-hidden="true" />
              <b>{data.enabled ? "자동 메일 켜짐" : "자동 메일 꺼짐"}</b>
            </label>
            {data.transport === "none" ? (
              <p className="smail-sender is-missing"><AlertTriangle size={14} aria-hidden="true" /> 메일 발송 설정(SMTP_USER·SMTP_PASS)이 없어 보내지 못해요. Vercel 환경 변수를 확인해 주세요.</p>
            ) : (
              <p className="smail-sender"><span>보내는 주소 <b>{data.from}</b></span><span>답장 받는 주소 <b>{data.replyTo}</b></span></p>
            )}
            <Link to="/admin/settlementMails" className="smail-history-link">지금까지 보낸 메일은 <b>정산서 발송내역</b>에서 볼 수 있어요 ›</Link>
          </section>

          <section className="smail-today" aria-label="오늘 보낼 정산 메일">
            <h3>{dayTitle(data.today)} 보낼 정산 메일 <b>{data.targets.length}곳</b></h3>
            {data.dailySkipped > 0 && <p className="smail-note">매일 정산 {data.dailySkipped}곳은 그날 판매분이 낮에 정해져 아침 메일에서 빼요.</p>}
            {sentTargets.length > 0 && (
              resendWaiting.length > 0 ? (
                <div className="smail-resend">
                  <p><b>오늘 보낸 {resendWaiting.length}곳</b>에 정산서를 지금 양식(정산서 다운로드 버튼 · 거래명세서 PDF·엑셀 첨부)으로 한 번 더 보낼 수 있어요.</p>
                  <button type="button" className="outline-button" onClick={() => void send(resendWaiting.map((target) => target.supplierName), true, true, "settlement")} disabled={busy || !canSend}>
                    <RotateCcw size={14} aria-hidden="true" /> 보낸 {resendWaiting.length}곳 모두 다시 보내기
                  </button>
                </div>
              ) : (
                <p className="smail-resend is-done"><CheckCircle2 size={14} aria-hidden="true" /> 오늘 보낸 {sentTargets.length}곳에 다시 보냈어요.</p>
              )
            )}
            {data.targets.length === 0 ? (
              <div className="smail-empty">
                <CheckCircle2 size={26} aria-hidden="true" />
                <strong>오늘 지급일인 주 정산·월 정산 공급사가 없어요.</strong>
                <p>주 정산은 월요일, 월 정산은 1~3일에 메일이 나가요.</p>
                <button type="button" className="outline-button" onClick={() => void openPreview(null)}><Eye size={14} aria-hidden="true" /> 예시 메일 미리보기</button>
              </div>
            ) : (
              <ul className="smail-list">
                {data.targets.map((target) => (
                  <TargetCard key={target.supplierName} target={target} busy={busy || !canSend} onPreview={() => void openPreview(target.supplierName)} onSend={(resend) => void send([target.supplierName], resend, false, "settlement")} />
                ))}
              </ul>
            )}
          </section>

          {fee && (
            <section className="smail-fee" aria-label="판매 수수료 청구 메일">
              <div className="smail-fee-head">
                <h3>판매 수수료 청구 메일 <span>매월 1일 오전 {data.hour}시</span></h3>
                <label className="smail-switch is-small">
                  <input type="checkbox" role="switch" aria-label="판매 수수료 청구 메일 켜기" checked={fee.enabled} disabled={busy} onChange={(event) => void toggle(event.target.checked, "feeEnabled")} />
                  <span aria-hidden="true" />
                  <b>{fee.enabled ? "켜짐" : "꺼짐"}</b>
                </label>
              </div>
              <p className="smail-note">판매수수료로 계약한 공급사에게 지난달 물품 대금(배송비 제외) × 수수료율을 1~3일에 입금해 달라는 '판매 수수료(영업 대행) 정산서'를 보내요(주 정산 공급사는 정산서 빗금 칸의 주별 판매 수수료를 합산한 내역도 함께){fee.vatIncluded ? "(부가세 포함 금액)" : "(부가세 10% 더한 금액)"}. 보내면 '판매 수수료 청구' 상태가 청구함으로 바뀌어요.</p>
              <FeeAccountBox account={fee.account} onSaved={onReload} />
              {fee.month ? (
                <>
                  <h4 className="smail-fee-title">{monthLabel(fee.month)} 판매분 수수료 정산서 <b>{feeCount.total}곳</b><span>입금 {dueLabel(fee.dueFrom, fee.dueTo)}</span></h4>
                  {fee.targets.length === 0 ? (
                    <p className="smail-note">청구할 판매 수수료가 없어요(판매가 없거나 이미 입금 확인했어요).</p>
                  ) : (
                    <ul className="smail-list">
                      {fee.targets.map((target) => (
                        <FeeTargetCard key={target.supplierName} target={target} month={fee.month!} busy={busy || !canSend || !fee.account} onPreview={() => void openPreview(target.supplierName, "fee")} onSend={(resend) => void send([target.supplierName], resend, false, "fee")} />
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <div className="smail-fee-next">
                  <span><Clock3 size={14} aria-hidden="true" /> {fee.next ? `다음 수수료 정산서 ${dayTitle(fee.next)} 오전 ${data.hour}시 · ${monthLabel(previousMonth(fee.next))} 판매분` : "다음 수수료 정산서는 다음 달 1일에 나가요"}</span>
                  <button type="button" className="outline-button" onClick={() => void openPreview(null, "fee")}><Eye size={14} aria-hidden="true" /> 예시 수수료 정산서 미리보기</button>
                </div>
              )}
            </section>
          )}

          {data.runs.length > 0 && (
            <section className="smail-runs" aria-label="최근 실행">
              <h3>최근 실행</h3>
              <ul>
                {data.runs.map((run) => (
                  <li key={`${run.at}|${run.trigger}`}>
                    <span>{dayTitle(run.date)} {clock(run.at)} · {run.trigger === "cron" ? "자동" : `직접${run.by ? `(${run.by})` : ""}`}</span>
                    <em>{run.off ? "꺼져 있어 안 보냄" : [`보냄 ${run.sent}`, run.failed ? `실패 ${run.failed}` : null, run.noEmail ? `이메일 없음 ${run.noEmail}` : null, run.leftover ? `남음 ${run.leftover}` : null, run.fee && (run.fee.sent || run.fee.failed || run.fee.leftover) ? `수수료 정산서 ${run.fee.sent}${run.fee.failed ? ` · 수수료 정산서 실패 ${run.fee.failed}` : ""}${run.fee.leftover ? ` · 수수료 정산서 못 보냄 ${run.fee.leftover}` : ""}` : null].filter(Boolean).join(" · ")}</em>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </AdminSheetModal>
  );
}

