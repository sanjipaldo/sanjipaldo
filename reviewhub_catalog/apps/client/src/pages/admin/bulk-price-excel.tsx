// 상품 리스트 선택 막대 '엑셀로 가격 바꾸기'(2026-12-03 관리자 요청 "엑셀로 가격 일괄 변경할 때 원가·수강생 단가·기본가를 한 번에"):
// ① 체크한 상품만 담은 일괄변경 양식 받기(POST /api/catalog/admin/products/export-bulk)
// ② 엑셀에서 E 원가(매입원가) · F 수강생 단가 · G 기본가(일반공급가) 칸 고치기
// ③ 고친 파일 올리기 → 기존 '엑셀 업로드' 미리보기 → 변경 적용(세 가격이 한 번에, 가격변동 이력에 남음).
// 받기·올리기는 상품 리스트(CatalogAdmin)가 하고, 이 창은 순서 안내와 버튼만 그립니다(PC 가운데 창 · 720px 이하 전체 화면 시트).
import { useState } from "react";
import { CheckCircle2, Download, Upload } from "lucide-react";
import { AdminSheetModal } from "./admin-sheet-modal";
import "./bulk-price-excel.css";

// 일괄변경 양식의 가격 칸(서버 catalog-excel.ts BULK_HEADERS 5·6·7번째 칸과 같은 이름·자리)
export const PRICE_EXCEL_COLUMNS = [
  { letter: "E", name: "원가(매입원가)" },
  { letter: "F", name: "수강생 단가" },
  { letter: "G", name: "기본가(일반공급가)" }
] as const;

export function BulkPriceExcelModal({ productCount, rowCount, busy, onDownload, onUpload, onClose }: {
  productCount: number;
  /** 양식 줄 수(상품 + 옵션) */
  rowCount: number;
  busy: boolean;
  /** 받기에 성공하면 true */
  onDownload: () => Promise<boolean>;
  onUpload: () => void;
  onClose: () => void;
}) {
  const [downloaded, setDownloaded] = useState(false);
  const count = productCount.toLocaleString("ko-KR");
  return (
    <AdminSheetModal
      kicker="EXCEL"
      title="엑셀로 가격 한 번에 바꾸기"
      description={<>체크한 상품 <b>{count}개</b>의 원가·수강생 단가·기본가를 엑셀에서 고쳐 한 번에 바꿔요.</>}
      onClose={onClose}
      className="bpx-dialog"
      footer={<button type="button" className="bpx-close" onClick={onClose}>닫기</button>}
    >
      <ol className="bpx-steps">
        <li className={downloaded ? "is-done" : undefined}>
          <span className="bpx-step-no" aria-hidden="true">{downloaded ? <CheckCircle2 size={18} /> : 1}</span>
          <div className="bpx-step-body">
            <strong>양식 받기</strong>
            <p>체크한 상품만 담은 일괄변경 양식이에요{rowCount > productCount ? ` · 옵션이 있는 상품은 옵션마다 한 줄(모두 ${rowCount.toLocaleString("ko-KR")}줄)` : ""}.</p>
            <button
              type="button"
              className="bpx-primary"
              disabled={busy}
              onClick={async () => { if (await onDownload()) setDownloaded(true); }}
            >
              <Download size={16} aria-hidden="true" /> {busy ? "받는 중…" : downloaded ? "다시 받기" : `체크한 상품 ${count}개 받기`}
            </button>
            {downloaded && <small className="bpx-done" role="status">받았어요 · 다운로드 폴더의 '상품가격변경_선택{productCount}개_…' 파일을 엑셀로 여세요.</small>}
          </div>
        </li>
        <li>
          <span className="bpx-step-no" aria-hidden="true">2</span>
          <div className="bpx-step-body">
            <strong>엑셀에서 가격 고치기</strong>
            <div className="bpx-columns" role="list" aria-label="고칠 칸">
              {PRICE_EXCEL_COLUMNS.map((column) => (
                <span key={column.letter} role="listitem"><b>{column.letter}</b>{column.name}</span>
              ))}
            </div>
            <p>바꿀 가격만 고치세요. 세 칸을 함께 고치면 세 가격이 한 번에 바뀌고, 값을 지운 칸은 바뀌지 않아요. 상품코드·식별ID(수정금지) 칸은 그대로 두세요.</p>
          </div>
        </li>
        <li>
          <span className="bpx-step-no" aria-hidden="true">3</span>
          <div className="bpx-step-body">
            <strong>고친 파일 올리기</strong>
            <p>미리보기에서 바뀌는 값을 확인하고 '변경 적용'을 누르면 끝이에요. 바뀐 가격은 가격변동 이력에 남고, 발주오라에는 '상품 동기화'로 보내요.</p>
            <button type="button" className="bpx-secondary" disabled={busy} onClick={onUpload}>
              <Upload size={16} aria-hidden="true" /> 고친 파일 올리기
            </button>
          </div>
        </li>
      </ol>
    </AdminSheetModal>
  );
}
