// 관리자 > 공급사·입점 > 세금계산서(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 메뉴 — 위에 매출처·매입처, 버튼을 누르면 발행,
// 기록, 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에"). 예전 '세금계산서 신고'(2026-11-23, 발주오라 도매몰 묶음 — 매출처 홈택스 엑셀)를
// 이 메뉴의 매출처 탭으로 옮겼습니다(주소 /admin/taxInvoices 그대로).
//  · 매출처 탭: 셀러에게 보내는 세금계산서(과세)·계산서(면세 · 해외 상품) — 발주오라 판매로 매출처별 한 달 합계 · 이번 달은 오늘까지 기간 발행
//  · 매입처 탭: 공급사에게 보내는 판매 수수료 세금계산서(두고푸드 → 공급사) + 공급사가 보내야 하는 물품 대금 세금계산서 받기(tax-invoice-goods.tsx)
//  · 2026-12-10 관리자 요청 "클로브 기능은 전부 삭제 — 바로빌 하나만": 발행은 바로빌(확인 창 → 발행 → 국세청 전송 상태), 홈택스 엑셀은 바로빌이 안 될 때만
//  · 같은 날 "12월 것도 동기화할 때마다 보이게": 처음 여는 달 = 이번 달(진행 중) · 지난달·이번 달 바로 가기 · 지난달 발행 전이 남았으면 알림
//  · 아래 '발행 기록': 기간(몇 월 ~ 몇 월) · 구분 · 상태 · 검색
//  · 2026-12-11 관리자 요청 "모든 영역이 똑같이 생겨서 윤곽도 없고 가독성이 안 좋아": 칸마다 색 하나 · 위쪽 색 띠 · 하는 일 꼬리표
//    (준비 → 발행 → 받기 → 안내 → 기록, tax-invoice-section.tsx · tax-invoice-sections.css) · 목록은 10개씩 쪽 나누기(components/list-paging.tsx)
//  · 같은 날 "이미 발행 완료된 건은 완료 부분에 정확하게, 발행해야 할 것들은 따로 — 메뉴 하나로 충분하면 하나로": 매출처/매입처 탭 아래
//    큰 스위치 '발행할 것 N건 · 발행 완료 N장'(주소 ?view=done). 발행할 것 = 준비 칸 · 발행 전/대기 줄 · 발행 버튼 · 물품 대금 확인할 것 · 발행 순서,
//    발행 완료 = 발행 완료 줄(되돌리기) · 기간 발행 기록 · 바로빌 발행 내역(국세청 전송) · 받은 물품 대금 · 발행 기록(여러 달)
//  · 같은 날 세금계산서 점검("10월부터 발주오라와 금액이 같은지 다시 확인"): 매출처 탭에 '발주오라 매출처 정산과 비교'(tax-invoice-baljuora-check.tsx)
//  · 2026-12-14 "공급사에 돈을 보낸 뒤 세금계산서를 깜빡하는 경우 — 통장 출금마다 받았는지 대조(바로빌로 자동)": 처음에는 매입처 탭 물품 대금
//    칸 위 '통장 출금 ↔ 세금계산서 대조'였고, 같은 날 두 번째 요청("메뉴를 따로 — 실시간 월별로 쭉 대조")으로 관리자 메뉴 '출금 대조'
//    (/admin/purchaseReconcile · PurchaseReconcileAdmin.tsx)로 옮겼습니다. 이 화면은 발행 순서 안내에서 그 메뉴로 이어 줍니다.
//  · 2026-12-24 "레이아웃이 너무 복잡해서 딱 화면을 봤을 때 무엇을 어떻게 해야 할지 모르겠어 — 매출처는 우리 상품을 산 사람들이니
//    (주)두고홀딩스가 매출처에 발행": 발행할 것 보기는 위에서부터 ① '할 일' 카드(tax-invoice-steps.tsx — 3단계와 지금 상태 · 버튼 하나씩)
//    ② 발행 목록 ③ (매입처) 물품 대금 받기 ④ '발행 전 준비 · 확인'(판매 불러오기 · 발주오라 비교(접힘) · 공급자 정보 · 바로빌 연결)
//    ⑤ 접은 '발행 순서 자세히'. 탭에는 누가 누구에게 내는지(공급자 = 우리 회사 → 셀러)를 적었어요. 칸의 기능·주소·API는 그대로.
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Building2, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, FileCheck2, ListChecks } from "lucide-react";
import { toast } from "sonner";
import { type HometaxSettings } from "@repo/shared/baljuora-sales";
import { nextMonthKey, seoulDateKey } from "@repo/shared/supplier-portal";
import { formatTaxBusinessNumber, TAX_INVOICE_SIDE_LABELS, TAX_INVOICE_SIDES, type TaxInvoiceSide } from "@repo/shared/tax-invoice-records";
import { apiFetch } from "@/lib/api";
import { SalesSyncCard, jsonInit, monthLabel, readData, won, type SalesSyncState } from "./sales-admin-shared";
import { TaxInvoiceIssuePanel, type TaxIssueMode, type TaxViewCounts } from "./tax-invoice-issue";
import { TaxInvoiceGoodsPanel, type GoodsReceiptCounts } from "./tax-invoice-goods";
import { TaxInvoiceHistory } from "./tax-invoice-history";
import { BarobillConnectionCard, type BarobillReadyState } from "./tax-invoice-barobill";
import { TaxInvoiceBaljuoraCheck, type BaljuoraCheckSummary } from "./tax-invoice-baljuora-check";
import { TaxTodoSteps, type TaxStepTarget, type TaxSupplierState } from "./tax-invoice-steps";
import "./sales-admin.css";
import "./tax-invoice.css";
import "./tax-invoice-sections.css";

const SUPPLIER_FIELDS: Array<{ key: keyof HometaxSettings["supplier"]; label: string; placeholder: string; required?: boolean; wide?: boolean }> = [
  { key: "businessNumber", label: "사업자등록번호", placeholder: "숫자 10자리", required: true },
  { key: "companyName", label: "상호", placeholder: "(주)두고홀딩스", required: true },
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

// 공급자(우리 회사 — 세금계산서를 내는 쪽) 정보 · 발급 설정(매출처·매입처 세금계산서 공용 — 예전 '세금계산서 신고' 화면 그대로)
// onLoaded: 맨 위 '할 일' 카드가 공급자 이름·빈 칸을 보여 주게(2026-12-24)
function SupplierSettingsCard({ onSaved, onLoaded }: { onSaved: () => void; onLoaded?: (state: TaxSupplierState) => void }) {
  const [draft, setDraft] = useState<HometaxSettings | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void (async () => {
      try {
        const loaded = await readData<{ settings: HometaxSettings }>(await apiFetch("/baljuora/admin/hometax/settings", { silent: true }));
        setDraft(loaded.settings);
        setOpen(supplierProblems(loaded.settings).length > 0);
        onLoaded?.({ companyName: loaded.settings.supplier.companyName, problems: supplierProblems(loaded.settings) });
      } catch {
        // 설정을 못 읽어도 발행 칸은 그대로(서버가 공급자 정보가 없으면 막음)
      }
    })();
  }, [onLoaded]);
  if (!draft) return null;
  const problems = supplierProblems(draft);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const saved = await readData<{ settings: HometaxSettings }>(await apiFetch("/baljuora/admin/hometax/settings", jsonInit("PUT", draft)));
      setDraft(saved.settings);
      onLoaded?.({ companyName: saved.settings.supplier.companyName, problems: supplierProblems(saved.settings) });
      toast.success("공급자 정보·발급 설정을 저장했어요.");
      onSaved();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className={`admin-card sa-settings tix-sec ${problems.length > 0 ? "is-blocked" : ""}`} data-sec="supplier">
      <button type="button" className="sa-settings-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="tix-sec-icon" aria-hidden="true"><Building2 size={20} strokeWidth={2.2} /></span>
        <span><strong><em className="tix-sec-tag">준비</em>공급자(우리 회사) 정보 · 발급 설정</strong><small>{problems.length > 0 ? `먼저 채워 주세요: ${problems.join(", ")}` : `${draft.supplier.companyName} · ${formatTaxBusinessNumber(draft.supplier.businessNumber)} · ${draft.receiptType === "01" ? "영수" : "청구"} · 과세 금액 부가세 ${draft.vatIncluded ? "포함" : "별도"} · 수수료 부가세 ${draft.commissionVatIncluded ? "포함" : "별도"}`}</small></span>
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

/** 탭 아래 작은 글씨: 누가 누구에게 내는지(2026-12-24 — 매출처는 우리 회사가 셀러에게 발행) */
function sideHint(side: TaxInvoiceSide, issuer: string) {
  return side === "sales" ? `셀러에게 발행 · ${issuer} → 우리 상품을 산 셀러` : "공급사와 주고받기 · 판매 수수료 발행 · 물품 대금 받기";
}

/** '할 일' 카드 버튼 → 그 칸으로 내려가기(jsdom 등 scrollIntoView 가 없으면 그냥 둠) */
function scrollToStep(target: TaxStepTarget) {
  const element = document.getElementById(`tix-go-${target}`);
  if (element && typeof element.scrollIntoView === "function") element.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function TaxInvoiceAdmin() {
  const [params, setParams] = useSearchParams();
  const tab: TaxInvoiceSide = params.get("tab") === "purchase" ? "purchase" : "sales";
  const view: TaxIssueMode = params.get("view") === "done" ? "done" : "todo";
  // 스위치 숫자: 발행 칸이 읽은 달 자료로(구분·달이 지금 보는 것과 같을 때만 보여 줌)
  const [counts, setCounts] = useState<{ key: string; counts: TaxViewCounts } | null>(null);
  const takeCounts = useCallback((next: TaxViewCounts, scope: { side: TaxInvoiceSide; month: string }) => setCounts({ key: `${scope.side}|${scope.month}`, counts: next }), []);
  // 2026-12-10부터 이번 달(진행 중)을 먼저 보여 줘요 — 주문 동기화할 때마다 오늘까지 판매가 새로 계산돼요. 지난달은 바로 가기·알림으로.
  const [month, setMonth] = useState(() => seoulDateKey().slice(0, 7));
  // 지난달에 아직 발행하지 않은 것(이번 달을 볼 때만 한 번 물어봄 — 다음 달 10일까지 발행)
  const [lastPending, setLastPending] = useState<{ month: string; side: TaxInvoiceSide; pending: number } | null>(null);
  const [sync, setSync] = useState<SalesSyncState>(null);
  // '할 일' 카드가 쓰는 칸마다의 상태(각 칸이 읽은 것을 알려 줌 — 이 화면이 따로 다시 묻지 않음)
  const [supplier, setSupplier] = useState<TaxSupplierState | null>(null);
  const [barobill, setBarobill] = useState<BarobillReadyState | null>(null);
  const [check, setCheck] = useState<BaljuoraCheckSummary | null>(null);
  const [goods, setGoods] = useState<GoodsReceiptCounts | null>(null);
  const [checkOpen, setCheckOpen] = useState(0);
  const [howtoOpen, setHowtoOpen] = useState(false);
  // panelRevision: 공급자 정보 저장·판매 불러오기처럼 바깥에서 바뀌면 발행 칸을 새로 계산(다시 그림)
  // historyRevision: 발행·상태 바꾸기까지 무엇이든 바뀌면 아래 발행 기록을 다시 읽음(발행 칸은 스스로 다시 읽어 깜빡이지 않게)
  const [panelRevision, setPanelRevision] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  // issueRevision: 발행 기록에서 상태를 바꾸는 등 발행 칸 밖에서 기록이 바뀌면 발행 칸(발행할 것·발행 완료)이 조용히 다시 읽음
  const [issueRevision, setIssueRevision] = useState(0);
  const issueChanged = useCallback(() => {
    setHistoryRevision((value) => value + 1);
    setIssueRevision((value) => value + 1);
  }, []);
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

  const lastMonth = nextMonthKey(thisMonth, -1);
  useEffect(() => {
    if (month !== thisMonth) return;
    let alive = true;
    void (async () => {
      try {
        const view = await readData<{ pending: number }>(await apiFetch(`/baljuora/admin/tax-invoices/month?side=${tab}&month=${lastMonth}`, { silent: true }));
        if (alive) setLastPending({ month: lastMonth, side: tab, pending: Number(view.pending) || 0 });
      } catch {
        if (alive) setLastPending(null);
      }
    })();
    return () => { alive = false; };
  }, [month, thisMonth, lastMonth, tab, historyRevision, issueRevision]);
  const showLastPending = month === thisMonth && lastPending && lastPending.side === tab && lastPending.month === lastMonth && lastPending.pending > 0;
  const deadline = `${Number(thisMonth.slice(5))}월 10일`;

  const pickTab = (next: TaxInvoiceSide) => {
    const copy = new URLSearchParams(params);
    if (next === "sales") copy.delete("tab");
    else copy.set("tab", next);
    setParams(copy, { replace: true });
  };
  const pickView = (next: TaxIssueMode) => {
    const copy = new URLSearchParams(params);
    if (next === "todo") copy.delete("view");
    else copy.set("view", next);
    setParams(copy, { replace: true });
  };
  const shownCounts = counts && counts.key === `${tab}|${month}` ? counts.counts : null;
  const issuer = supplier?.companyName.trim() || "우리 회사";
  const goStep = (target: TaxStepTarget) => {
    if (target === "check") setCheckOpen((value) => value + 1);
    scrollToStep(target);
  };
  const checkCard = tab === "sales"
    ? <div className="tix-anchor" id="tix-go-check"><TaxInvoiceBaljuoraCheck key={`check-${month}-${panelRevision}`} month={month} collapsible openKey={checkOpen} onSummary={setCheck} /></div>
    : null;

  return (
    <div className="sa-page tix-page">
      <div className="admin-page-heading">
        <div><span>TAX INVOICE</span><h1>세금계산서</h1><p>매출처(셀러)에게 내는 세금계산서·계산서와 매입처(공급사) 판매 수수료 세금계산서를 <b>바로빌로</b> 발행하고, 공급사 물품 대금 세금계산서를 받았는지 봐요. 통장 출금과 맞춰 보기는 <Link to="/admin/purchaseReconcile">출금 대조</Link> 메뉴예요.</p></div>
        <div className="tix-month-box">
          <div className="sa-month" role="group" aria-label="발행할 달">
            <button type="button" onClick={() => setMonth(nextMonthKey(month, -1))} aria-label="이전 달"><ChevronLeft size={17} /></button>
            <strong>{monthLabel(month)}{month === thisMonth ? <em className="tix-month-live">진행 중</em> : null}</strong>
            <button type="button" onClick={() => setMonth(nextMonthKey(month, 1))} aria-label="다음 달" disabled={month >= thisMonth}><ChevronRight size={17} /></button>
          </div>
          <div className="tix-month-quick" role="group" aria-label="달 바로 가기">
            <button type="button" className={month === lastMonth ? "is-on" : ""} onClick={() => setMonth(lastMonth)} aria-pressed={month === lastMonth}>지난달 {monthLabel(lastMonth)}</button>
            <button type="button" className={month === thisMonth ? "is-on" : ""} onClick={() => setMonth(thisMonth)} aria-pressed={month === thisMonth}>이번 달 {monthLabel(thisMonth)} · 진행 중</button>
          </div>
        </div>
      </div>

      <div className="tix-tabs" role="tablist" aria-label="세금계산서 받는 곳">
        {TAX_INVOICE_SIDES.map((side) => (
          <button key={side} type="button" role="tab" aria-selected={tab === side} className={tab === side ? "is-on" : ""} onClick={() => pickTab(side)}>
            <strong>{TAX_INVOICE_SIDE_LABELS[side]}</strong>
            <small>{sideHint(side, issuer)}</small>
          </button>
        ))}
      </div>

      <div className="tix-views" role="tablist" aria-label="발행할 것 · 발행 완료">
        {(["todo", "done"] as const).map((value) => {
          const count = shownCounts ? (value === "todo" ? shownCounts.todo : shownCounts.done) : null;
          const total = shownCounts ? (value === "todo" ? shownCounts.todoTotal : shownCounts.doneTotal) : null;
          return (
            <button key={value} type="button" role="tab" aria-selected={view === value} className={`tix-view is-${value}${view === value ? " is-on" : ""}`} onClick={() => pickView(value)}>
              <span className="tix-view-icon" aria-hidden="true">{value === "todo" ? <ClipboardList size={21} strokeWidth={2.2} /> : <FileCheck2 size={21} strokeWidth={2.2} />}</span>
              <span className="tix-view-text">
                <strong>{value === "todo" ? "발행할 것" : "발행 완료"}</strong>
                <small>{count === null || total === null ? "세는 중…" : value === "todo" ? (count > 0 ? `${monthLabel(month)} 아직 발행 전 · ${won(total)}` : `${monthLabel(month)} 남은 것 없음`) : `${monthLabel(month)} 발행한 세금계산서 · ${won(total)}`}</small>
              </span>
              <b className="tix-view-count">{count === null ? "–" : `${count.toLocaleString("ko-KR")}${value === "todo" ? "건" : "장"}`}</b>
            </button>
          );
        })}
      </div>

      {view === "todo" && showLastPending && (
        <div className="tix-last-pending" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span><b>{monthLabel(lastMonth)}</b> 발행 전 {lastPending!.pending.toLocaleString("ko-KR")}건이 남았어요 — {deadline}까지 발행해 주세요.</span>
          <button type="button" className="outline-button" onClick={() => setMonth(lastMonth)}>{monthLabel(lastMonth)} 발행하러 가기</button>
        </div>
      )}
      {view === "todo" && (
        <TaxTodoSteps side={tab} month={month} inProgress={month === thisMonth} sync={sync} check={check} counts={shownCounts} goods={goods} supplier={supplier} barobill={barobill} onGo={goStep} />
      )}
      <div role="tabpanel" id="tix-go-issue" aria-label={`${TAX_INVOICE_SIDE_LABELS[tab]} 세금계산서 — ${view === "todo" ? "발행할 것" : "발행 완료"}`} key={`${tab}-${view}-${panelRevision}`}>
        <TaxInvoiceIssuePanel side={tab} month={month} mode={view} onCounts={takeCounts} onChanged={issueChanged} refreshKey={issueRevision} />
      </div>
      {tab === "purchase" && <div className="tix-anchor" id="tix-go-goods"><TaxInvoiceGoodsPanel key={`goods-${view}-${panelRevision}`} month={month} mode={view} onPickMonth={setMonth} onCounts={setGoods} /></div>}

      {view === "todo" && (
        <section className="tix-prep" id="tix-go-prep" aria-label="발행 전 준비 · 확인">
          <div className="tix-prep-head">
            <h2>발행 전 준비 · 확인</h2>
            <p>평소에는 열어 볼 필요 없어요 — 위 '할 일'에 확인 필요가 보일 때 여기서 고쳐요.</p>
          </div>
          {tab === "sales" && <div className="tix-anchor" id="tix-go-sync"><SalesSyncCard sync={sync} onDone={() => { void loadSync(); refreshAll(); }} compact /></div>}
          {checkCard}
          <SupplierSettingsCard onSaved={refreshAll} onLoaded={setSupplier} />
          <BarobillConnectionCard refreshKey={panelRevision} onState={setBarobill} />
        </section>
      )}

      {view === "todo" && (
        <section className={`admin-card sa-settings sa-howto tix-sec tix-howto`} data-sec="howto">
          <button type="button" className="sa-settings-toggle" onClick={() => setHowtoOpen(!howtoOpen)} aria-expanded={howtoOpen}>
            <span className="tix-sec-icon" aria-hidden="true"><ListChecks size={20} strokeWidth={2.2} /></span>
            <span><strong><em className="tix-sec-tag">안내</em>발행 순서 자세히</strong><small>{tab === "sales" ? "처음이거나 헷갈릴 때 펼쳐 보세요 — 매출처 세금계산서·계산서를 내는 순서예요." : "처음이거나 헷갈릴 때 펼쳐 보세요 — 판매 수수료·물품 대금 세금계산서를 챙기는 순서예요."}</small></span>
            <ChevronDown size={16} className={howtoOpen ? "sa-rotate" : ""} aria-hidden="true" />
          </button>
          {howtoOpen && (
            <ol>
              {tab === "sales"
                ? <li><b>주문 동기화</b>(또는 아래 불러오기)로 판매를 최신으로 맞춥니다(취소·반품 반영). 이번 달은 오늘까지, 지난달은 한 달 전체가 계산돼요.</li>
                : <li>공급사 정산의 <b>판매 수수료</b> 탭에서 수수료를 확인합니다(입금받은 공급사는 영수, 아직이면 청구로 들어가요). 정산서마다 내는 판매 수수료는 정산서 창에서 바로빌로 발행해요.</li>}
              <li>거래처를 눌러 <b>날짜별 내역·금액 계산·세금계산서 양식</b>을 확인합니다{tab === "sales" ? "(과세 상품은 세금계산서, 면세·해외 상품은 계산서 — 둘 다 산 매출처는 줄이 2개)" : ""}.</li>
              {tab === "sales" && <li><b>바로 받아야 하는 매출처</b>: 이번 달 줄의 <b>지금까지 발행</b>을 누르면 1일(또는 지난번 다음 날)부터 오늘까지 한 장으로 나가요. 다음에 누르면 그다음 날부터 이어서 나가요.</li>}
              <li><b>바로빌로 발행</b>: 확인 창에서 받는 곳·기간·금액·메일을 보고 발행하면 바로빌이 바로 발행해 거래처 메일로 보내요(국세청에는 '바로빌 연결' 칸의 국세청 전송설정대로 — 발급 즉시 또는 다음 영업일 오후 2시). 낸 것은 위 <b>발행 완료</b>로 옮겨 가요 — 거기 '바로빌 발행 내역'에서 전송 상태·승인번호를 보고, 국세청 전송 전이면 발행 취소할 수 있어요(그 뒤에는 수정세금계산서). 시험 서버일 때는 국세청으로 가지 않아요.</li>
              <li>지난달 것은 <b>다음 달 10일까지</b> 발행해요 — 이번 달을 보고 있을 때 지난달 발행 전이 남았으면 위에 알림이 떠요.</li>
              {tab === "purchase" && <li><b>통장 출금 ↔ 세금계산서 대조</b>는 <Link to="/admin/purchaseReconcile">출금 대조</Link> 메뉴에서 해요: 바로빌이 하나은행 출금과 홈택스 매입 세금계산서를 가져와 달마다·공급사마다 보낸 돈과 받은 세금계산서를 맞춰 보고, <b>확인 필요</b> 출금은 어디에 보낸 돈인지 정하고 <b>미발행</b>은 공급사에 발행을 요청해요.</li>}
              {tab === "purchase" && <li><b>공급사 물품 대금 세금계산서</b>: 판매 대금을 보낸(지급 완료) 정산마다 공급사가 우리 회사에 세금계산서를 보냈는지 위 칸에서 봐요. 운영 서버에서는 홈택스 세금계산서와 맞은 것을 저절로 <b>발행 확인</b>하고, 맞춰지지 않은 것은 홈택스 매입 목록에서 확인해 직접 눌러요(받은 것은 '발행 완료'로).</li>}
              <li>바로빌이 안 될 때만: 발행 칸 아래 <b>홈택스 엑셀</b>을 받아 홈택스 › 전자(세금)계산서 › 발급 › <b>일괄발급</b>에 올린 뒤 <b>발행 완료로 표시</b>를 누릅니다.</li>
            </ol>
          )}
        </section>
      )}

      {view === "done" && checkCard}
      {view === "done" && <TaxInvoiceHistory side={tab} refreshKey={historyRevision} onChanged={() => setIssueRevision((value) => value + 1)} />}
    </div>
  );
}
