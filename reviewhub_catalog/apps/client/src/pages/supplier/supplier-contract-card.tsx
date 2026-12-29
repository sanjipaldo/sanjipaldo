// 공급사 센터 내 정보 '공급 계약서' 칸(2026-12-29): 서명한 계약서 다시 보기·인쇄, 서명 전·다시 서명할 때는 '서명하기'.
// 계약서 글(공용 supply-contract)은 무거워서 이 칸은 가볍게 두고, 창(SupplyContractDialog)은 버튼을 누를 때 불러옵니다.
// 공급사에게 보이는 화면이라 주문 프로그램 이름(도매몰 시스템)은 쓰지 않습니다.
import { lazy, Suspense, useState } from "react";
import { FileText, PenLine } from "lucide-react";
import type { SupplyContractStatus, SupplyContractView } from "@repo/shared/supply-contract";
import { Icon3D } from "@/components/icon3d/Icon3D";
import type { SupplierProfile } from "./supplier-api";

const SupplyContractDialog = lazy(() => import("./supplier-contract-sign").then((module) => ({ default: module.SupplyContractDialog })));

/** 상태 이름 — 공용 SUPPLY_CONTRACT_STATUS_LABELS와 같음(테스트로 확인). 이 칸이 공용 계약서 파일을 불러오지 않으려고 따로 둡니다 */
export const CONTRACT_CARD_STATUS_LABELS: Record<SupplyContractStatus, string> = {
  unsigned: "서명 전",
  signed: "서명 완료",
  outdated: "새 계약서 서명 필요",
  terms_changed: "거래 조건이 바뀜 · 다시 서명 필요"
};

/** "2026년 12월 29일"(한국 날짜) */
export function contractCardDateText(iso: string | null | undefined) {
  const time = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(time)) return "";
  const kst = new Date(time + 9 * 60 * 60 * 1000);
  return `${kst.getUTCFullYear()}년 ${kst.getUTCMonth() + 1}월 ${kst.getUTCDate()}일`;
}

/** 계약서 창을 불러오는 동안 보이는 창(입점 마무리 서명 창·내 정보 계약서 창 공용) */
export function ContractLoadingDialog() {
  return (
    <div className="sup-payout-overlay sob-overlay scs-overlay" role="presentation">
      <section className="sup-payout-modal sob-modal scs-modal" role="dialog" aria-modal="true" aria-label="두고푸드 물품 공급 계약서">
        <p className="scs-loading" role="status">계약서를 불러오는 중…</p>
      </section>
    </div>
  );
}

function cardNote(status: SupplyContractStatus, requested: boolean) {
  if (status === "signed") return "";
  if (requested) return "두고푸드가 계약서 서명을 요청했어요. 계약서를 읽고 서명해 주세요.";
  if (status === "terms_changed") return "서명한 뒤 거래 조건이 바뀌었어요. 바뀐 계약서를 확인하고 다시 서명해 주세요.";
  if (status === "outdated") return "서명한 뒤 새 계약서가 나왔어요. 바뀐 계약서를 확인하고 다시 서명해 주세요.";
  return "아직 서명하지 않았어요. 계약서를 읽고 서명해 주세요.";
}

/** 내 정보 '공급 계약서' 칸 — 서버가 계약서 상태를 주지 않으면(운영 배포 전) 보이지 않음 */
export function SupplierContractCard({ profile, onContractSaved }: { profile: SupplierProfile; onContractSaved: (view: SupplyContractView) => void }) {
  const [open, setOpen] = useState<null | "view" | "sign">(null);
  const contract = profile.contract;
  if (!contract || !contract.ready) return null;
  const signed = contract.status === "signed";
  const resign = contract.status === "outdated" || contract.status === "terms_changed";
  const note = cardNote(contract.status, Boolean(contract.requestedAt));
  return (
    <section className="admin-card scs-card">
      <div className="card-heading">
        <Icon3D name="handshake" tone="page" size="sm" className="card-heading-3d" />
        <div><h2>공급 계약서</h2><p>두고푸드와 맺은 물품 공급 계약서예요. 서명한 계약서는 언제든 다시 보고, 인쇄하거나 PDF로 저장할 수 있어요.</p></div>
      </div>
      <dl className="sup-info-list">
        <div><dt>상태</dt><dd><span className={`scs-card-status is-${contract.status}`}>{CONTRACT_CARD_STATUS_LABELS[contract.status]}</span></dd></div>
        {contract.signedAt && <div><dt>{signed ? "서명한 날" : "마지막 서명"}</dt><dd>{contractCardDateText(contract.signedAt)}</dd></div>}
        <div><dt>계약서 버전</dt><dd>{contract.version}</dd></div>
      </dl>
      {note && <p className={contract.requestedAt || resign ? "scs-card-note is-warn" : "scs-card-note"}>{note}</p>}
      <div className="scs-card-actions">
        <button type="button" className="scs-card-btn" onClick={() => setOpen("view")}><FileText size={16} aria-hidden="true" /> 계약서 보기·인쇄</button>
        {!signed && <button type="button" className="primary-action scs-card-btn is-primary" onClick={() => setOpen("sign")}><PenLine size={16} aria-hidden="true" /> {resign ? "다시 서명하기" : "서명하기"}</button>}
      </div>
      {open && (
        <Suspense fallback={<ContractLoadingDialog />}>
          <SupplyContractDialog supplierName={profile.supplier.name} startSign={open === "sign"} onSigned={onContractSaved} onClose={() => setOpen(null)} />
        </Suspense>
      )}
    </section>
  );
}
