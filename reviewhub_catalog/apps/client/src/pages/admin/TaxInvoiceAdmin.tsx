// 관리자 > 공급사·입점 > 세금계산서(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 메뉴 — 위에 매출처·매입처, 버튼을 누르면 발행,
// 기록, 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에"). 예전 '세금계산서 신고'(2026-11-23, 발주오라 도매몰 묶음 — 매출처 홈택스 엑셀)를
// 이 메뉴의 매출처 탭으로 옮겼습니다(주소 /admin/taxInvoices 그대로).
//  · 매출처 탭: 셀러에게 보내는 세금계산서(과세)·계산서(면세) — 발주오라 판매로 매출처별 한 달 합계
//  · 매입처 탭: 공급사에게 보내는 판매 수수료 세금계산서 — 판매수수료 방식 공급사의 한 달 수수료
//  · 둘 다 '세금계산서 발행' 한 번 = 발행 기록 + 홈택스 일괄발급 엑셀(홈택스에 올리면 국세청 발행 → '발행 완료로 표시')
//  · 아래 '발행 기록': 기간(몇 월 ~ 몇 월) · 구분 · 상태 · 검색
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight, FileSpreadsheet, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { type HometaxSettings } from "@repo/shared/baljuora-sales";
import { nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";
import { formatTaxBusinessNumber, TAX_INVOICE_SIDE_HINTS, TAX_INVOICE_SIDE_LABELS, TAX_INVOICE_SIDES, type TaxInvoiceSide } from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import { SalesSyncCard, jsonInit, monthLabel, readData, type SalesSyncState } from "./sales-admin-shared";
import { TaxInvoiceIssuePanel } from "./tax-invoice-issue";
import { TaxInvoiceHistory } from "./tax-invoice-history";
import { BarobillConnectionCard } from "./tax-invoice-barobill";
import "./sales-admin.css";
import "./tax-invoice.css";

const SUPPLIER_FIELDS: Array<{ key: keyof HometaxSettings["supplier"]; label: string; placeholder: string; required?: boolean; wide?: boolean }> = [
  { key: "businessNumber", label: "사업자등록번호", placeholder: "숫자 10자리", required: true },
  { key: "companyName", label: "상호", placeholder: "두고푸드", required: true },
  { key: "ceoName", label: "대표자 성명", placeholder: "대표자", required: true },
  { key: "branchNumber", label: "종사업장번호", placeholder: "없으면 비움" },
  { key: "businessType", label: "업태", placeholder: "예: 도소매" },
  { key: "businessItem", label: "종목", placeholder: "예: 농축수산물" },
  { key: "email", label: "이메일", placeholder: "발급 내역을 받을 이메일" },
  { key: "address", label: "사업장 주소", placeholder: "사업장 주소", wide: true }
];

function supplierProblems(settings: HometaxSettings) {
  const problems: string[] = [];
  if (settings.supplier.businessNumber.replace(/\D/g, "").length !== 10) problems.push("사업자등록번호");
  if (!settings.supplier.companyName.trim()) problems.push("상호");
  if (!settings.supplier.ceoName.trim()) problems.push("대표자 성명");
  return problems;
}

// 공급자(두고푸드) 정보 · 발급 설정(매출처·매입처 세금계산서 공용 — 예전 '세금계산서 신고' 화면 그대로)
function SupplierSettingsCard({ onSaved }: { onSaved: () => void }) {
  const [draft, setDraft] = useState<HometaxSettings | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void (async () => {
      try {
        const loaded = await readData<{ settings: HometaxSettings }>(await apiFetch("/baljuora/admin/hometax/settings", { silent: true }));
        setDraft(loaded.settings);
        setOpen(supplierProblems(loaded.settings).length > 0);
      } catch {
        // 설정을 못 읽어도 발행 칸은 그대로(서버가 공급자 정보가 없으면 막음)
      }
    })();
  }, []);
  if (!draft) return null;
  const problems = supplierProblems(draft);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const saved = await readData<{ settings: HometaxSettings }>(await apiFetch("/baljuora/admin/hometax/settings", jsonInit("PUT", draft)));
      setDraft(saved.settings);
      toast.success("공급자 정보·발급 설정을 저장했어요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className={`admin-card sa-settings ${problems.length > 0 ? "is-blocked" : ""}`}>
      <button type="button" className="sa-settings-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Settings2 size={18} aria-hidden="true" />
        <span><strong>공급자(두고푸드) 정보 · 발급 설정</strong><small>{problems.length > 0 ? `먼저 채워 주세요: ${problems.join(", ")}` : `${draft.supplier.companyName} · ${formatTaxBusinessNumber(draft.supplier.businessNumber)} · ${draft.receiptType === "01" ? "영수" : "청구"} · 과세 금액 부가세 ${draft.vatIncluded ? "포함" : "별도"} · 수수료 부가세 ${draft.commissionVatIncluded ? "포함" : "별도"}`}</small></span>
        <ChevronDown size={16} className={open ? "sa-rotate" : ""} aria-hidden="true" />
      </button>
      {open && (
        <form onSubmit={(event) => void save(event)}>
          <div className="sa-form-grid">
            {SUPPLIER_FIELDS.map((field) => (
              <label key={field.key} className={field.wide ? "is-wide" : ""}>
                <span>{field.label}{field.required && <b aria-hidden="true"> *</b>}</span>
                <input value={draft.supplier[field.key]} onChange={(event) => setDraft({ ...draft, supplier: { ...draft.supplier, [field.key]: event.target.value } })} placeholder={field.placeholder} required={field.required} />
              </label>
            ))}
            <label>
              <span>매출처 영수 / 청구</span>
              <select value={draft.receiptType} onChange={(event) => setDraft({ ...draft, receiptType: event.target.value === "02" ? "02" : "01" })}>
                <option value="01">영수(01) · 대가를 받은 경우</option>
                <option value="02">청구(02) · 아직 못 받은 경우</option>
              </select>
            </label>
            <label>
              <span>과세 상품 금액</span>
              <select value={draft.vatIncluded ? "in" : "out"} onChange={(event) => setDraft({ ...draft, vatIncluded: event.target.value === "in" })}>
                <option value="in">부가세 포함(공급가액 = 금액 ÷ 1.1)</option>
                <option value="out">부가세 별도(세액 = 금액 × 10%)</option>
              </select>
            </label>
            <label>
              <span>판매 수수료 금액</span>
              <select value={draft.commissionVatIncluded ? "in" : "out"} onChange={(event) => setDraft({ ...draft, commissionVatIncluded: event.target.value === "in" })}>
                <option value="in">부가세 포함(공급가액 = 수수료 ÷ 1.1)</option>
                <option value="out">부가세 별도(세액 = 수수료 × 10%)</option>
              </select>
            </label>
            <label className="sa-check"><input type="checkbox" checked={draft.includeShipping} onChange={(event) => setDraft({ ...draft, includeShipping: event.target.checked })} /> 매출처가 낸 배송비를 품목 "배송비"로 넣기</label>
          </div>
          <div className="sa-modal-actions"><button type="submit" className="primary-action" disabled={saving}>설정 저장</button></div>
        </form>
      )}
    </section>
  );
}

export function TaxInvoiceAdmin() {
  const [params, setParams] = useSearchParams();
  const tab: TaxInvoiceSide = params.get("tab") === "purchase" ? "purchase" : "sales";
  // 매월 초에 지난달을 발행하므로 지난달을 먼저 보여 줍니다.
  const [month, setMonth] = useState(() => nextMonthKey(seoulDateKey().slice(0, 7), -1));
  const [sync, setSync] = useState<SalesSyncState>(null);
  // panelRevision: 공급자 정보 저장·판매 불러오기처럼 바깥에서 바뀌면 발행 칸을 새로 계산(다시 그림)
  // historyRevision: 발행·상태 바꾸기까지 무엇이든 바뀌면 아래 발행 기록을 다시 읽음(발행 칸은 스스로 다시 읽어 깜빡이지 않게)
  const [panelRevision, setPanelRevision] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const refreshAll = () => { setPanelRevision((value) => value + 1); setHistoryRevision((value) => value + 1); };
  const thisMonth = seoulDateKey().slice(0, 7);

  const loadSync = useCallback(async () => {
    try {
      setSync((await readData<{ sync: SalesSyncState }>(await apiFetch(`/baljuora/admin/sales/summary?from=${month}-01&to=${month}-01`, { silent: true }))).sync);
    } catch {
      // 판매 불러오기 상태를 못 읽어도 화면은 그대로
    }
  }, [month]);
  useEffect(() => { void loadSync(); }, [loadSync]);

  const pickTab = (next: TaxInvoiceSide) => {
    const copy = new URLSearchParams(params);
    if (next === "sales") copy.delete("tab");
    else copy.set("tab", next);
    setParams(copy, { replace: true });
  };

  return (
    <div className="sa-page tix-page">
      <div className="admin-page-heading">
        <div><span>TAX INVOICE</span><h1>세금계산서</h1><p>매출처(셀러) 세금계산서·계산서와 매입처(공급사) 판매 수수료 세금계산서를 <b>버튼 한 번</b>으로 발행 준비하고, 몇 월에 어떻게 발행했는지 기록으로 봐요.</p></div>
        <div className="sa-month" role="group" aria-label="발행할 달">
          <button type="button" onClick={() => setMonth(nextMonthKey(month, -1))} aria-label="이전 달"><ChevronLeft size={17} /></button>
          <strong>{monthLabel(month)}</strong>
          <button type="button" onClick={() => setMonth(nextMonthKey(month, 1))} aria-label="다음 달" disabled={month >= thisMonth}><ChevronRight size={17} /></button>
        </div>
      </div>

      <div className="tix-tabs" role="tablist" aria-label="세금계산서 받는 곳">
        {TAX_INVOICE_SIDES.map((side) => (
          <button key={side} type="button" role="tab" aria-selected={tab === side} className={tab === side ? "is-on" : ""} onClick={() => pickTab(side)}>
            <strong>{TAX_INVOICE_SIDE_LABELS[side]}</strong>
            <small>{TAX_INVOICE_SIDE_HINTS[side]}</small>
          </button>
        ))}
      </div>

      {tab === "sales" && <SalesSyncCard sync={sync} onDone={() => { void loadSync(); refreshAll(); }} compact />}
      <SupplierSettingsCard onSaved={refreshAll} />
      <BarobillConnectionCard refreshKey={panelRevision} />
      <div role="tabpanel" aria-label={`${TAX_INVOICE_SIDE_LABELS[tab]} 세금계산서`} key={`${tab}-${panelRevision}`}>
        <TaxInvoiceIssuePanel side={tab} month={month} onChanged={() => setHistoryRevision((value) => value + 1)} />
      </div>

      <section className="admin-card sa-howto tix-howto">
        <h2><FileSpreadsheet size={18} aria-hidden="true" /> 매월 초 발행 순서</h2>
        <ol>
          {tab === "sales"
            ? <li>지난달 판매를 <b>불러오기</b>로 최신으로 맞춥니다(취소·반품 반영).</li>
            : <li>공급사 정산의 <b>판매 수수료</b> 탭에서 지난달 수수료를 확인합니다(입금 확인한 공급사는 영수, 아직이면 청구로 들어가요).</li>}
          <li>거래처를 눌러 <b>날짜별 내역·금액 계산·세금계산서 양식</b>을 확인합니다(과세·면세를 다 산 매출처는 줄이 2개).</li>
          <li><b>클로브로 발행</b>(추천): 모두 발행 · 고른 것 발행 · 줄마다 '발행'을 누르면 나오는 문구를 Claude에게 보내고, 클로브 미리보기를 확인해 "발행해"라고 답하면 국세청으로 발행되고 여기 저절로 <b>발행 완료</b>로 적혀요.</li>
          {tab === "sales" && <li><b>바로빌로 발행</b>으로 바꾸면: 확인 창에서 받는 곳·금액·메일을 보고 발행하면 바로빌이 바로 발행해 거래처 메일로 보내요(다음 영업일 오후 2시 국세청 전송). '바로빌 발행 내역'에서 전송 상태·승인번호를 보고, 전송 전이면 발행 취소할 수 있어요. 시험 서버일 때는 국세청으로 가지 않아요.</li>}
          <li><b>홈택스 엑셀</b>로 바꾸면: 내려받은 엑셀을 홈택스 › 전자(세금)계산서 › 발급 › <b>일괄발급</b>에 올려 발급한 뒤 여기서 <b>발행 완료로 표시</b>를 누릅니다{tab === "purchase" ? "(공급사 정산·공급사 센터에도 발행 완료로 보여요)" : ""}.</li>
        </ol>
      </section>

      <TaxInvoiceHistory side={tab} refreshKey={historyRevision} />
    </div>
  );
}
