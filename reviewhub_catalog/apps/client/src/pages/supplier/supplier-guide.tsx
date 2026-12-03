// 공급사 센터 위 줄 "공급사 안내" 버튼(2026-11-26 관리자 요청).
// - 두고푸드 공급사 설명서를 새 탭으로 엽니다. 공급사 센터(로그인한 공급사)에만 있는 버튼입니다.
// - 설명서 원본: apps/server/assets/guide/supplier-guide.html → scripts/render-supplier-guide-pdf.mjs 로 PDF를 만들고,
//   관리자가 DocSend에 올린 링크를 아래 상수에 넣습니다(2026-11-26 관리자가 전달). 비우면 눌렀을 때 "준비 중" 안내만 보여 줍니다.
import { toast } from "sonner";
import { icon3dSrc } from "@/components/icon3d/Icon3D";

export const SUPPLIER_GUIDE_PDF_URL = "https://docsend.com/view/ggjdri9ntqcikrhn";

export const SUPPLIER_GUIDE_PENDING_MESSAGE = "공급사 설명서(PDF)를 준비하고 있어요. 곧 여기서 열어 볼 수 있어요.";

// 위 줄 칩 모양은 관리자 '발주오라' 버튼과 같은 3D 칩(2026-12-03, components/navigation/topbar-tools.css) + 3D 책 그림.
function GuideContent() {
  return <><img className="topbar-tool-3d" src={icon3dSrc("open-book")} alt="" width="22" height="22" decoding="async" draggable={false} /><span className="topbar-tool-text">공급사 안내</span></>;
}

export function SupplierGuideButton({ url = SUPPLIER_GUIDE_PDF_URL }: { url?: string }) {
  const href = url.trim();
  if (href) {
    return (
      <a className="topbar-tool is-guide sup-guide-chip" href={href} target="_blank" rel="noopener noreferrer" title="두고푸드 공급사 설명서를 새 창으로 열어요">
        <GuideContent />
      </a>
    );
  }
  return (
    <button type="button" className="topbar-tool is-guide sup-guide-chip" onClick={() => toast(SUPPLIER_GUIDE_PENDING_MESSAGE)}>
      <GuideContent />
    </button>
  );
}
