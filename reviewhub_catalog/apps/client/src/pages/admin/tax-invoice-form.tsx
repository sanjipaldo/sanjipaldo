// 세금계산서 양식 미리보기(2026-12-05 두 번째 요청 "세금계산서 양식이 이런 식으로 나간다는 샘플 양식도 — 클로브 화면처럼"):
// 국세청 전자세금계산서(과세 · 빨간 선)·전자계산서(면세 · 파란 선) 모양 — 승인번호 · 공급자/공급받는자 · 작성일자·공급가액·세액 ·
// 품목(월·일·품목·규격·수량·단가·공급가액·세액·비고) · 합계금액·영수/청구. 발행 전 내용이라 '미리보기' 표시(승인번호는 발행 뒤 생김).
// 휴대폰은 공급자·공급받는자를 위아래로, 품목은 규격·단가·비고를 줄여 화면 안에 맞춤.
import type { TaxInvoiceDetailItem, TaxInvoiceKind, TaxInvoiceParty, TaxInvoiceStatus } from "@repo/shared/tax-invoice-records";
import { formatTaxBusinessNumber } from "@repo/shared/tax-invoice-records";

const num = (value: number | null | undefined) => (value === null || value === undefined ? "" : Math.round(value).toLocaleString("ko-KR"));

function dateText(writeDate: string | null) {
  return writeDate && /^\d{8}$/.test(writeDate) ? `${writeDate.slice(0, 4)}-${writeDate.slice(4, 6)}-${writeDate.slice(6, 8)}` : "그 달 말일";
}

function PartyBlock({ title, party, tone }: { title: string; party: TaxInvoiceParty; tone: "supplier" | "receiver" }) {
  const empty = <span className="tif-empty">없음</span>;
  return (
    <section className={`tif-party is-${tone}`} aria-label={title}>
      <h4 className="tif-party-title">{title}</h4>
      <dl className="tif-party-grid">
        <dt>등록번호</dt>
        <dd className="tif-strong">{party.businessNumber ? formatTaxBusinessNumber(party.businessNumber) : empty}</dd>
        <dt>상호</dt>
        <dd>{party.companyName || empty}</dd>
        <dt>성명</dt>
        <dd>{party.ceoName || empty}</dd>
        <dt>사업장</dt>
        <dd className="tif-wide">{party.address || empty}</dd>
        <dt>업태</dt>
        <dd>{party.businessType || empty}</dd>
        <dt>종목</dt>
        <dd>{party.businessItem || empty}</dd>
        <dt>이메일</dt>
        <dd className="tif-wide">{party.email || empty}</dd>
      </dl>
    </section>
  );
}

export function TaxInvoiceFormPreview({ kind, month, supplier, receiver, writeDate, items, supply, tax, total, receiptType, approvalNumber, status }: {
  kind: TaxInvoiceKind;
  month: string;
  supplier: TaxInvoiceParty;
  receiver: TaxInvoiceParty;
  writeDate: string | null;
  items: TaxInvoiceDetailItem[];
  supply: number;
  tax: number;
  total: number;
  receiptType: "01" | "02";
  approvalNumber?: string | null;
  status?: TaxInvoiceStatus | null;
}) {
  const exempt = kind === "exempt";
  const title = exempt ? "전자계산서" : "전자세금계산서";
  const monthNumber = String(Number(month.slice(5, 7)));
  const issued = status === "issued";
  return (
    <figure className={`tif-form ${exempt ? "is-exempt" : "is-taxable"}`} aria-label={`${title} 미리보기`}>
      <div className="tif-head">
        <div className="tif-title">
          <span className="tif-title-row"><strong>{title}</strong>{!issued && <span className="tif-badge">미리보기</span>}</span>
          <span className="tif-sub">{exempt ? "면세 · 세액 없음" : "과세 · 부가세 10%"}</span>
        </div>
        <dl className="tif-approval">
          <dt>승인번호</dt>
          <dd>{approvalNumber || (issued ? "발행 완료(승인번호 미입력)" : "발행하면 국세청이 붙여요")}</dd>
        </dl>
      </div>

      <div className="tif-parties">
        <PartyBlock title="공급자" party={supplier} tone="supplier" />
        <PartyBlock title="공급받는자" party={receiver} tone="receiver" />
      </div>

      <dl className={`tif-sum ${exempt ? "is-exempt" : ""}`}>
        <div><dt>작성일자</dt><dd>{dateText(writeDate)}</dd></div>
        <div><dt>공급가액</dt><dd className="tif-num">{num(supply)}</dd></div>
        {!exempt && <div><dt>세액</dt><dd className="tif-num">{num(tax)}</dd></div>}
        <div className="tif-sum-note"><dt>수정사유</dt><dd>—</dd></div>
      </dl>

      <div className="tif-items-wrap">
        <table className="tif-items">
          <thead>
            <tr>
              <th scope="col" className="tif-col-date">월·일</th>
              <th scope="col" className="tif-col-name">품목</th>
              <th scope="col" className="tif-col-spec">규격</th>
              <th scope="col" className="tif-col-qty">수량</th>
              <th scope="col" className="tif-col-price">단가</th>
              <th scope="col" className="tif-col-supply">공급가액</th>
              {!exempt && <th scope="col" className="tif-col-tax">세액</th>}
              <th scope="col" className="tif-col-note">비고</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={`${item.name}-${index}`}>
                <td className="tif-col-date">{monthNumber}/{Number(item.day) || item.day}</td>
                <td className="tif-col-name">{item.name}</td>
                <td className="tif-col-spec">{item.spec}</td>
                <td className="tif-col-qty tif-num">{num(item.quantity)}</td>
                <td className="tif-col-price tif-num">{num(item.unitPrice)}</td>
                <td className="tif-col-supply tif-num">{num(item.supply)}</td>
                {!exempt && <td className="tif-col-tax tif-num">{num(item.tax)}</td>}
                <td className="tif-col-note">{item.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="tif-foot">
        <dl>
          <div className="tif-total"><dt>합계금액</dt><dd className="tif-num">{num(total)}</dd></div>
          {/* 결제 수단 칸은 비워서 보냄(홈택스 엑셀·클로브 요청 모두) */}
          <div><dt>현금</dt><dd /></div>
          <div><dt>수표</dt><dd /></div>
          <div><dt>어음</dt><dd /></div>
          <div><dt>외상미수금</dt><dd /></div>
        </dl>
        <p className="tif-receipt">이 금액을 <b>{receiptType === "02" ? "청구" : "영수"}</b> 함</p>
      </div>
    </figure>
  );
}
