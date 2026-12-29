// 관리자 공급사 관리 → 입점 정보 창 '공급 계약서'(2026-12-29): 공급사가 서명한 두고푸드 물품 공급 계약서(서명 그림·서명한 분·때·동의 문구·
// 서명 때 접속 기록·원본 확인)를 보고 크게 보기·인쇄(브라우저 인쇄로 PDF 저장)하며, 아직 서명하지 않았거나 계약서·거래 조건이 바뀌었으면
// '서명 요청하기'(공급사가 다음에 공급사 센터에 들어오면 닫을 수 없는 서명 창이 뜸)를 보냅니다.
// 창을 열 때 읽기만 합니다(요청은 버튼을 눌렀을 때만).
import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, FileText, Printer, Send, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import {
  SUPPLY_CONTRACT_STATUS_LABELS,
  SUPPLY_SIGNATURE_TYPE_LABELS,
  supplyContractDateTimeText,
  type SupplyContractAdminView,
  type SupplyContractSignatureView
} from "@repo/shared/supply-contract";
import { apiFetch } from "@/lib/api";
import { openSupplyContractPrint, printSignedContract } from "@/lib/supply-contract-print";
import "./supplier-contract-admin.css";

type LoadState = { status: "loading" } | { status: "ok"; view: SupplyContractAdminView } | { status: "error"; message: string };

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({ ok: false }))) as { ok: boolean; data: T; error?: { message?: string } };
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "요청을 처리하지 못했습니다.");
  return payload.data;
}

function signerText(signature: SupplyContractSignatureView) {
  return signature.signerTitle ? `${signature.signerName} · ${signature.signerTitle}` : signature.signerName;
}

/** 서명 요청·서명 창 안내 한 줄(서명을 마쳤으면 없음) */
export function contractRequestLine(view: SupplyContractAdminView): { tone: "wait" | "todo"; text: string } | null {
  if (!view.ready || view.status === "signed") return null;
  if (view.mustSign && view.requestedAt) {
    const by = view.requestedBy ? ` (${view.requestedBy})` : "";
    return { tone: "wait", text: `${supplyContractDateTimeText(view.requestedAt)}에 서명을 요청했어요${by}. 공급사가 다음에 공급사 센터에 들어오면 서명 창이 떠요.` };
  }
  if (view.mustSign) return { tone: "wait", text: "새로 입점한 공급사라 공급사 센터에 처음 들어올 때 서명 창이 떠요." };
  if (view.status === "unsigned") return { tone: "todo", text: "아직 서명하지 않았어요. '서명 요청하기'를 누르면 공급사가 다음에 들어올 때 서명 창이 떠요." };
  if (view.status === "terms_changed") return { tone: "todo", text: "서명한 뒤 거래 조건(정산 방식·수수료 등)이 바뀌었어요. '서명 요청하기'를 누르면 바뀐 계약서로 다시 서명하게 돼요." };
  return { tone: "todo", text: "서명한 뒤 새 계약서가 나왔어요. '서명 요청하기'를 누르면 새 계약서로 다시 서명하게 돼요." };
}

function SignatureMark({ signature }: { signature: SupplyContractSignatureView }) {
  return (
    <div className="sca-mark">
      {signature.signatureType === "draw" && signature.signatureImage
        ? <img src={signature.signatureImage} alt={`${signature.signerName} 서명`} />
        : <span className="sca-typed">{signature.signatureText || signature.signerName}</span>}
    </div>
  );
}

function VerifiedText({ verified }: { verified: boolean | undefined }) {
  if (verified === undefined) return <>-</>;
  return verified
    ? <span className="sca-ok"><BadgeCheck size={15} aria-hidden="true" /> 서명한 그대로예요</span>
    : <span className="sca-warn"><ShieldAlert size={15} aria-hidden="true" /> 서명한 뒤 글이 달라졌어요(확인 필요)</span>;
}

/** 입점 정보 창 맨 아래 '공급 계약서' 칸 */
export function SupplierContractAdminSection({ supplierId, supplierName }: { supplierId: string; supplierName: string }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const base = `/catalog/admin/suppliers/${encodeURIComponent(supplierId)}/contract`;

  const load = useCallback(async () => {
    try {
      const view = await readData<SupplyContractAdminView>(await apiFetch(base, { silent: true }));
      setState({ status: "ok", view });
    } catch (failure) {
      setState({ status: "error", message: failure instanceof Error ? failure.message : "공급 계약서를 불러오지 못했습니다." });
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  const request = async (view: SupplyContractAdminView) => {
    const again = Boolean(view.mustSign && view.requestedAt);
    if (!window.confirm(`${supplierName}에 공급 계약서 서명을 ${again ? "다시 " : ""}요청할까요?\n공급사가 다음에 공급사 센터에 들어오면 계약서 서명 창이 떠요. 서명을 마쳐야 다른 화면을 쓸 수 있어요.`)) return;
    setBusy(true);
    try {
      const next = await readData<SupplyContractAdminView>(await apiFetch(`${base}/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        silent: true
      }));
      setState({ status: "ok", view: next });
      toast.success("계약서 서명을 요청했어요. 공급사가 다음에 들어오면 서명 창이 떠요.");
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "서명을 요청하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const view = state.status === "ok" ? state.view : null;
  const latest = view?.signatures[0] ?? null;
  const older = view ? view.signatures.slice(1) : [];
  const line = view ? contractRequestLine(view) : null;
  const headNote = !view
    ? "두고푸드 물품 공급 계약서"
    : view.status === "signed" && latest
      ? `서명 완료 · ${supplyContractDateTimeText(latest.signedAt)}`
      : SUPPLY_CONTRACT_STATUS_LABELS[view.status];

  return (
    <section className="soa-info sca" aria-label="공급 계약서">
      <div className="soa-info-head">
        <b>공급 계약서</b>
        <small>{headNote}</small>
      </div>
      {state.status === "loading" && <p className="sca-wait" role="status">공급 계약서를 불러오는 중…</p>}
      {state.status === "error" && (
        <p className="sca-error" role="alert">
          <span>{state.message}</span>
          <button type="button" onClick={() => { setState({ status: "loading" }); void load(); }}>다시 불러오기</button>
        </p>
      )}
      {view && (
        <>
          <div className="sca-status-line">
            <span className={`sca-status is-${view.status}`}>{SUPPLY_CONTRACT_STATUS_LABELS[view.status]}</span>
            <span className="sca-version">지금 계약서 버전 {view.current.version}</span>
          </div>
          {!view.ready && <p className="sca-note">계약서 서명은 운영 배포를 마친 뒤에 쓸 수 있어요. 지금은 계약서 내용만 볼 수 있어요.</p>}
          {line && <p className={`sca-note is-${line.tone}`}>{line.text}</p>}
          {latest && (
            <div className="sca-signed">
              <SignatureMark signature={latest} />
              <dl className="soa-list sca-list">
                <div><dt>서명한 분</dt><dd>{signerText(latest)}</dd></div>
                <div><dt>서명 방법</dt><dd>{SUPPLY_SIGNATURE_TYPE_LABELS[latest.signatureType]}</dd></div>
                <div><dt>서명한 때</dt><dd>{supplyContractDateTimeText(latest.signedAt)}</dd></div>
                <div><dt>계약서 버전</dt><dd>{latest.version}</dd></div>
                <div><dt>서명한 아이디</dt><dd>{latest.accountUsername || "-"}</dd></div>
                <div><dt>원본 확인</dt><dd><VerifiedText verified={latest.verified} /></dd></div>
                <div className="is-wide"><dt>동의 문구</dt><dd>“{latest.agreePhrase}”</dd></div>
                <div className="is-wide"><dt>접속 주소</dt><dd>{latest.ip || "-"}</dd></div>
                <div className="is-wide"><dt>브라우저</dt><dd className="sca-ua">{latest.userAgent || "-"}</dd></div>
              </dl>
            </div>
          )}
          <div className="sca-actions">
            {latest && <button type="button" className="sca-btn" onClick={() => printSignedContract(latest)}><Printer size={15} aria-hidden="true" /> 서명한 계약서 보기·인쇄</button>}
            {(!latest || view.status !== "signed") && (
              <button type="button" className="sca-btn" onClick={() => openSupplyContractPrint({ version: view.current.version, rows: view.current.rows, parties: view.current.parties })}>
                <FileText size={15} aria-hidden="true" /> 지금 계약서 보기·인쇄
              </button>
            )}
            {view.status !== "signed" && (
              <button type="button" className="sca-btn is-primary" onClick={() => void request(view)} disabled={busy || !view.ready}>
                <Send size={15} aria-hidden="true" /> {busy ? "요청하는 중…" : view.mustSign && view.requestedAt ? "다시 요청하기" : "서명 요청하기"}
              </button>
            )}
          </div>
          {older.length > 0 && (
            <details className="sca-history">
              <summary>예전 서명 {older.length}건</summary>
              <ul>
                {older.map((signature) => (
                  <li key={signature.id}>
                    <span>{supplyContractDateTimeText(signature.signedAt)} · {signerText(signature)} · 버전 {signature.version}{signature.verified === false ? " · 확인 필요" : ""}</span>
                    <button type="button" onClick={() => printSignedContract(signature)}><Printer size={14} aria-hidden="true" /> 보기·인쇄</button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
