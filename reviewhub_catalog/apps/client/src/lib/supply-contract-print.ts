// 두고푸드 물품 공급 계약서 크게 보기·인쇄(2026-12-29): 새 창에 A4 모양 계약서(브라우저 인쇄로 PDF 저장).
// 공급사 센터(서명 창 · 내 정보 '공급 계약서')와 관리자 입점 정보 창 '공급 계약서'가 함께 씀.
// 자료가 이미 화면에 있을 때 버튼을 누른 그 자리에서 부름 — 기다린 뒤 새 창을 열면 휴대폰 브라우저가 막을 수 있어요.
import { toast } from "sonner";
import {
  buildSupplyContractHtml,
  type ContractTermRow,
  type SupplyContractParties,
  type SupplyContractSignatureView
} from "@repo/shared/supply-contract";
import { LOGO_COLOR } from "@/lib/brand-logo";

export type SupplyContractPrintInput = { version: string; rows: ContractTermRow[]; parties: SupplyContractParties | null; signature?: SupplyContractSignatureView | null };

/** 계약서를 새 창에 A4 모양으로 열어 인쇄·PDF 저장(새 창이 막히면 HTML 파일로 내려받기) */
export function openSupplyContractPrint(input: SupplyContractPrintInput) {
  const signature = input.signature ?? null;
  const html = buildSupplyContractHtml({
    version: input.version,
    rows: input.rows,
    parties: input.parties,
    signature: signature
      ? {
        signerName: signature.signerName,
        signerTitle: signature.signerTitle,
        signatureType: signature.signatureType,
        signatureImage: signature.signatureImage,
        signatureText: signature.signatureText,
        agreePhrase: signature.agreePhrase,
        signedAt: signature.signedAt,
        contentHash: signature.contentHash
      }
      : null,
    // 새 창(blob 주소)은 상대 주소를 못 읽어 로고는 절대 주소로
    logoSrc: `${window.location.origin}${LOGO_COLOR}`,
    toolbar: true,
    draftNote: signature ? undefined : "아직 서명하지 않은 계약서예요. 공급사 센터에서 서명하면 서명이 들어간 계약서로 다시 볼 수 있어요."
  });
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const opened = window.open(url, "_blank");
  if (opened) {
    try {
      opened.opener = null;
    } catch {
      // 다른 창 — 그대로 둠
    }
  } else {
    const link = document.createElement("a");
    link.href = url;
    link.download = `두고푸드_물품공급계약서_${input.version}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast.info("새 창이 막혀 있어 계약서를 파일로 내려받았어요. 파일을 열어 인쇄하거나 PDF로 저장해 주세요.");
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** 서명한 계약서(서명 당시의 거래 조건·당사자 그대로) 보기·인쇄 */
export function printSignedContract(signature: SupplyContractSignatureView) {
  openSupplyContractPrint({ version: signature.version, rows: signature.rows, parties: signature.parties, signature });
}
