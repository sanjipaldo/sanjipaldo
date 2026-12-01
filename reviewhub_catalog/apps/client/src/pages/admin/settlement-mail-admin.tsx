// 정산일 아침 8시 공급사 자동 메일(2026-11-30 관리자 요청 "정산날이 되면 아침 8시에 공급사 등록 메일로 '오늘 정산 이렇게 예정이다'
// 자동 메일, cs.doogo@gmail.com에서"). 공급사 정산 맨 위 '오늘 지급할 것' 아래 한 줄(SettlementMailStrip) → '자세히' 창:
// 켜기·끄기 · 보내는 주소 · 오늘 보낼 공급사와 상태(보냄·보낼 예정·실패·이메일 없음) · 메일 미리보기 · 지금 보내기 · 최근 실행.
// 2026-12-01: '보낸 N곳 모두 다시 보내기'(이미 보낸 곳에 지금 양식 — 정산서 다운로드 버튼·PDF·엑셀 첨부 — 으로 한 번 더, 한 번 누르면 이 창에서는
// 다시 보낸 곳을 빼고 셈).
// 서버 /api/settlement-mail/admin… (services/settlement-mail.ts). 서버가 아직 없으면(배포 전 미리보기) 이 줄은 그리지 않아요.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, Eye, Mail, MailWarning, RotateCcw, Send } from "lucide-react";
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
type MailRun = { at: string; date: string; trigger: "cron" | "admin"; by: string | null; targets: number; sent: number; failed: number; noEmail: number; leftover: number; off?: boolean; note?: string | null };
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
};
type Preview = { title: string; sample: boolean; to: string[]; subject: string; html: string; attachments?: string[] };
type SendResult = { at?: string; sent: number; failed: number; leftover: number; note?: string | null };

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

function stripSummary(data: SettlementMailStatusData) {
  if (!data.enabled) return { tone: "off", text: "꺼져 있어요 · 정산일에 메일을 보내지 않아요" };
  if (data.transport === "none") return { tone: "warn", text: "메일 발송 설정이 없어 보내지 못해요" };
  if (data.targets.length === 0) return { tone: "idle", text: `${dayTitle(data.today)} 보낼 정산 메일 없음` };
  const count = counts(data);
  const parts = [
    `오늘 ${count.sent}곳 보냄`,
    count.pending > 0 ? `보낼 곳 ${count.pending}` : null,
    count.failed > 0 ? `실패 ${count.failed}` : null,
    count.noEmail > 0 ? `이메일 없음 ${count.noEmail}` : null
  ].filter(Boolean);
  return { tone: count.failed > 0 || count.noEmail > 0 ? "warn" : count.pending > 0 ? "todo" : "done", text: parts.join(" · ") };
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

export function SettlementMailSheet({ data, onClose, onReload }: { data: SettlementMailStatusData; onClose: () => void; onReload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  // '모두 다시 보내기'를 누른 실행 시각(서버 시각) — 그 뒤에 보낸 곳은 다시 보낸 것으로 보고 버튼 수에서 뺌
  const [resentAt, setResentAt] = useState<string | null>(null);
  const count = counts(data);
  const unsent = count.pending + count.failed;
  const canSend = data.transport !== "none";
  const sentTargets = data.targets.filter((target) => target.status === "sent" && target.emails.length > 0);
  const resendWaiting = resentAt ? sentTargets.filter((target) => !target.sentAt || target.sentAt < resentAt) : sentTargets;

  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      await readData(await apiFetch("/settlement-mail/admin/settings", jsonInit("PUT", { enabled })));
      toast.success(enabled ? "정산일 자동 메일을 켰어요." : "정산일 자동 메일을 껐어요.");
      await onReload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const openPreview = async (target: SettlementMailTarget | null) => {
    try {
      const query = target ? `?supplier=${encodeURIComponent(target.supplierName)}` : "";
      const result = await readData<Omit<Preview, "title">>(await apiFetch(`/settlement-mail/admin/preview${query}`, { silent: true }));
      setPreview({ ...result, title: target ? target.supplierName : "예시 메일" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "미리보기를 불러오지 못했습니다.");
    }
  };

  const send = async (suppliers: string[] | null, resend = false, bulk = false) => {
    const names = suppliers ?? [];
    const label = names.length === 1
      ? `'${names[0]}'에`
      : bulk
        ? `이미 보낸 ${names.length}곳(${names.slice(0, 3).join(", ")}${names.length > 3 ? ` 외 ${names.length - 3}곳` : ""})에`
        : `아직 보내지 않은 ${unsent}곳에`;
    if (!window.confirm(`${label} 정산 예정 메일을 지금 보낼까요?${resend ? "\n이미 보낸 메일을 지금 양식(정산서 다운로드 버튼 · 거래명세서 PDF·엑셀 첨부)으로 한 번 더 보내요." : ""}`)) return;
    setBusy(true);
    try {
      const result = await readData<SendResult>(await apiFetch("/settlement-mail/admin/send", jsonInit("POST", suppliers ? { suppliers, resend } : {})));
      if (bulk && result.at) setResentAt(result.at);
      if (result.failed > 0) toast.error(`${result.sent}곳 보냄 · ${result.failed}곳은 보내지 못했어요.`);
      else if (result.leftover > 0) toast.error(`${result.sent}곳 보냄 · ${result.leftover}곳은 시간이 모자라 아직 못 보냈어요. 버튼을 한 번 더 눌러 주세요.`);
      else if (result.sent > 0) toast.success(`${result.sent}곳에 정산 예정 메일을 보냈어요.`);
      else toast.message(result.note ?? "보낼 메일이 없어요.");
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
      description={preview ? undefined : "지급일이 된 주 정산(월요일 · 지난주 판매분)·월 정산(1~3일 · 지난달 판매분) 공급사에게 공급사 관리에 등록된 이메일로 정산서(입금 예정 금액·정산 내역·상품별 판매 · 정산서 다운로드 버튼)와 거래명세서 PDF·엑셀 파일을 보내요. 같은 정산은 한 번만 보내요."}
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
          <span>{unsent > 0 ? <>아직 보내지 않은 곳 <b>{unsent}곳</b></> : "오늘 보낼 메일을 모두 보냈어요"}</span>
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
            <div><dt>첨부</dt><dd>{preview.attachments && preview.attachments.length > 0 ? preview.attachments.join(", ") : "없음(거래명세서를 만들지 못하면 본문에 안내해요)"}</dd></div>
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
          </section>

          <section className="smail-today" aria-label="오늘 보낼 정산 메일">
            <h3>{dayTitle(data.today)} 보낼 정산 메일 <b>{data.targets.length}곳</b></h3>
            {data.dailySkipped > 0 && <p className="smail-note">매일 정산 {data.dailySkipped}곳은 그날 판매분이 낮에 정해져 아침 메일에서 빼요.</p>}
            {sentTargets.length > 0 && (
              resendWaiting.length > 0 ? (
                <div className="smail-resend">
                  <p><b>오늘 보낸 {resendWaiting.length}곳</b>에 정산서를 지금 양식(정산서 다운로드 버튼 · 거래명세서 PDF·엑셀 첨부)으로 한 번 더 보낼 수 있어요.</p>
                  <button type="button" className="outline-button" onClick={() => void send(resendWaiting.map((target) => target.supplierName), true, true)} disabled={busy || !canSend}>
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
                  <TargetCard key={target.supplierName} target={target} busy={busy || !canSend} onPreview={() => void openPreview(target)} onSend={(resend) => void send([target.supplierName], resend)} />
                ))}
              </ul>
            )}
          </section>

          {data.runs.length > 0 && (
            <section className="smail-runs" aria-label="최근 실행">
              <h3>최근 실행</h3>
              <ul>
                {data.runs.map((run) => (
                  <li key={`${run.at}|${run.trigger}`}>
                    <span>{dayTitle(run.date)} {clock(run.at)} · {run.trigger === "cron" ? "자동" : `직접${run.by ? `(${run.by})` : ""}`}</span>
                    <em>{run.off ? "꺼져 있어 안 보냄" : [`보냄 ${run.sent}`, run.failed ? `실패 ${run.failed}` : null, run.noEmail ? `이메일 없음 ${run.noEmail}` : null, run.leftover ? `남음 ${run.leftover}` : null].filter(Boolean).join(" · ")}</em>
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

