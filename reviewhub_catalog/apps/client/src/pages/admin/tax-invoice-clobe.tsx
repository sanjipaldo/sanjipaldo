// 클로브 발행 요청 창(2026-12-05 두 번째 요청 "클로브(MCP 연결됨)를 통해 세금계산서를 발행"):
// DB센터 서버는 클로브를 직접 부를 수 없어(클로브는 관리자가 연결한 Claude만 씀), 발행할 세금계산서를 '클로브 발행 대기'로 기록하고
// 이 창에서 Claude에게 보낼 문구(서명한 요청 주소 포함, 72시간)를 복사하거나 Claude 새 대화로 엽니다.
// Claude는 클로브 미리보기(공급자·공급받는자·작성일·품목·금액·받는 이메일·중복·지연 발급)를 먼저 보여 주고, 관리자가 확인한 뒤에만 발행합니다.
import { useState } from "react";
import { Bot, CheckCircle2, ClipboardCopy, ExternalLink, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { taxInvoiceMonthLabel, type TaxInvoiceSide } from "@repo/shared/tax-invoice-records";
import { AdminSheetModal } from "./admin-sheet-modal";
import { won } from "./sales-admin-shared";
import "./tax-invoice-detail.css";

export type ClobeRequestInfo = {
  batchId: string;
  side: TaxInvoiceSide;
  month: string;
  count: number;
  total: number;
  url: string | null;
  text: string | null;
  expiresAt: string | null;
  reason?: string | null;
};

/** Claude 새 대화 주소(문구를 채워서 엶 — 채워지지 않으면 붙여 넣기) */
export function claudeNewChatUrl(text: string) {
  return `https://claude.ai/new?q=${encodeURIComponent(text)}`;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ClobeRequestModal({ info, preparedIds, busy, onClose, onMarkIssued }: {
  info: ClobeRequestInfo;
  /** 이 요청 중 아직 '클로브 발행 대기'인 기록(발행 완료로 표시용) */
  preparedIds: string[];
  busy: boolean;
  onClose: () => void;
  onMarkIssued: (ids: string[]) => void;
}) {
  const [copied, setCopied] = useState(false);
  const until = info.expiresAt ? new Date(info.expiresAt).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : null;
  const copy = async () => {
    if (!info.text) return;
    const ok = await copyText(info.text);
    setCopied(ok);
    if (ok) toast.success("문구를 복사했어요. 클로브가 연결된 Claude 대화에 붙여 넣어 주세요.");
    else toast.error("복사가 막혔어요. 아래 칸을 길게 눌러 직접 복사해 주세요.");
  };
  const openClaude = async () => {
    if (!info.text) return;
    await copyText(info.text);
    window.open(claudeNewChatUrl(info.text), "_blank", "noopener");
  };

  return (
    <AdminSheetModal
      kicker={`${taxInvoiceMonthLabel(info.month)} · ${info.side === "sales" ? "매출처" : "매입처(판매 수수료)"}`}
      title="클로브로 발행 요청을 만들었어요"
      description={`${info.count.toLocaleString("ko-KR")}건 · 합계 ${won(info.total)} — '클로브 발행 대기'로 기록했어요.`}
      onClose={onClose}
      className="tic-modal"
      footer={(
        <div className="tic-foot">
          {preparedIds.length > 0 && (
            <button type="button" className="outline-button" disabled={busy} onClick={() => onMarkIssued(preparedIds)}>
              <CheckCircle2 size={15} aria-hidden="true" /> 클로브 발행 끝 · 발행 완료로 표시 ({preparedIds.length.toLocaleString("ko-KR")}건)
            </button>
          )}
          <button type="button" className="primary-action" onClick={onClose}>닫기</button>
        </div>
      )}
    >
      {info.text ? (
        <div className="tic-body">
          <ol className="tic-steps">
            <li>
              <b>문구를 Claude에게 보내요</b>
              <span>클로브가 연결된 Claude 대화(지금 쓰는 Claude 또는 새 대화)에 붙여 넣어요.</span>
              <div className="tic-actions">
                <button type="button" className="primary-action" onClick={() => void copy()}><ClipboardCopy size={15} aria-hidden="true" /> {copied ? "복사했어요" : "문구 복사"}</button>
                <button type="button" className="outline-button" onClick={() => void openClaude()}><Bot size={15} aria-hidden="true" /> Claude 새 대화로 열기 <ExternalLink size={13} aria-hidden="true" /></button>
              </div>
            </li>
            <li>
              <b>클로브 미리보기를 확인해요</b>
              <span>Claude가 공급자·공급받는자·작성일자·품목·금액·받는 이메일과 중복·지연 발급 안내를 먼저 보여 줘요. 맞으면 "발행해"라고 답해요 — 확인 전에는 발행하지 않아요.</span>
            </li>
            <li>
              <b>발행되면 DB센터에 저절로 적혀요</b>
              <span>Claude가 발행한 건마다 완료 링크를 열면 이 화면이 '발행 완료'(승인번호 포함)로 바뀌어요. 안 바뀌면 아래 '발행 완료로 표시'를 눌러요.</span>
            </li>
          </ol>
          <label className="tic-text">
            <span>Claude에게 보낼 문구</span>
            <textarea readOnly value={info.text} rows={6} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <p className="tic-note"><ShieldCheck size={14} aria-hidden="true" /> 요청 주소는 {until ? `${until}까지` : "72시간"} 쓸 수 있고, 읽기만 돼요(주소만으로는 발행되지 않음). 지나면 이 칸의 '요청 문구 다시 보기'로 새 주소를 받아요. 클로브에 전자세금계산서용 공동인증서가 등록돼 있어야 발행돼요.</p>
        </div>
      ) : (
        <p className="sa-notice is-warn"><span>{info.reason ?? "요청 주소를 만들지 못했어요."} 기록은 '클로브 발행 대기'로 남았어요 — 홈택스 엑셀로 바꿔 발행할 수 있어요.</span></p>
      )}
    </AdminSheetModal>
  );
}
