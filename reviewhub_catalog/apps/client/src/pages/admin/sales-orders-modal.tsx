// 최근 주문 목록 팝업(2026-11-29 관리자 요청 "최근 7일간 주문 현황 버튼을 누르면 어떤 상품이 어떻게 배송되고 있고, 누구한테 가고 있는지 —
// 날짜·상품을 탭으로"). 2026-12-08 관리자 요청("팝업 대신 밑으로 펼쳐지게")으로 운영 홈·판매 현황 '최근 7일간 주문 현황' 칸은 칸 아래로 펼치는
// 목록(sales-orders-list.tsx SalesOrdersInline)을 쓰고, 이 팝업은 운영 홈 주문 동기화 완료 요약의 상태 칩만 씁니다(줄 모양·불러오기는 같은 조각).
// 주문 동기화로 받은 주문 상품 줄을 상태 탭(발주오라 주문 관리와 같은 이름)·검색·20개씩 쪽으로 보여 주고(API /baljuora/admin/sales/orders),
// 받는 사람 이름·연락처·주소·송장번호는 DB센터에 저장하지 않아(개인 정보) '누구한테'는 주문한 매출처(셀러)까지 보여 줍니다.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal, SheetPager } from "./admin-sheet-modal";
import { readData } from "./sales-admin-shared";
import { SALES_ORDER_TAB_LABELS, SALES_ORDER_TAB_ORDER, SalesOrderDays, salesOrderShortDate, useDebouncedQuery, useSalesOrderList, type SalesOrderLoader, type SalesOrderPage, type SalesOrderTab } from "./sales-orders-list";
import "./sales-orders-modal.css";

export { SALES_ORDER_TAB_LABELS, salesOrderTabFor, type SalesOrderTab } from "./sales-orders-list";

/** 관리자 주문 목록(/baljuora/admin/sales/orders) */
export const adminSalesOrderLoader: SalesOrderLoader = async (params) => readData<SalesOrderPage>(await apiFetch(`/baljuora/admin/sales/orders?${params.toString()}`, { silent: true }));

export function SalesOrdersModal({ from, to, since = null, initialTab = "all", onClose, title = "최근 7일 주문" }: { from: string; to: string; since?: string | null; initialTab?: SalesOrderTab; onClose: () => void; title?: string }) {
  const [tab, setTab] = useState<SalesOrderTab>(initialTab);
  const [input, setInput] = useState("");
  const query = useDebouncedQuery(input);
  const [page, setPage] = useState(1);
  const listRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const { data, error, loading } = useSalesOrderList({ load: adminSalesOrderLoader, tab, from, to, since, query, page });

  useEffect(() => { setPage(1); }, [tab, query]);
  // 휴대폰처럼 탭 줄이 좁으면 고른 탭이 보이게 가운데로(배송중 칸을 눌러 열었을 때 등)
  useEffect(() => {
    const strip = tabsRef.current;
    const active = strip?.querySelector<HTMLElement>(".som-tab.is-active");
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft = Math.max(0, active.offsetLeft - strip.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2);
  }, [tab, data]);

  const goPage = (next: number) => {
    setPage(next);
    listRef.current?.closest(".asm-body")?.scrollTo({ top: 0 });
  };
  const counts = data?.counts;
  const tabs = SALES_ORDER_TAB_ORDER.filter((key) => key !== "other" || (counts?.other ?? 0) > 0);

  return (
    <AdminSheetModal
      wide
      className="som-dialog"
      kicker="주문 동기화로 받은 주문"
      title={`${title} · ${salesOrderShortDate(from)} ~ ${salesOrderShortDate(to)}`}
      description="상태별로 어떤 상품이 어느 매출처(셀러) 주문으로, 어느 공급사에서 나가는지 보여요."
      onClose={onClose}
      footer={<button type="button" className="primary-action" onClick={onClose}>닫기</button>}
    >
      <div className="som-tools">
        <div ref={tabsRef} className="som-tabs" role="tablist" aria-label="주문 상태">
          {tabs.map((key) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={`som-tab${tab === key ? " is-active" : ""}${key === "cs" ? " is-cs" : ""}`} onClick={() => setTab(key)}>
              {SALES_ORDER_TAB_LABELS[key]}<b>{counts ? counts[key].toLocaleString("ko-KR") : "·"}</b>
            </button>
          ))}
        </div>
        <label className="som-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={input} onChange={(event) => setInput(event.target.value)} placeholder="상품명·매출처·공급사 검색" aria-label="주문 검색" />
        </label>
      </div>
      <div ref={listRef} className={`som-list${loading ? " is-loading" : ""}`} aria-busy={loading}>
        {error && !data && <p className="som-empty"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>}
        {!error && !data && <p className="som-empty">불러오는 중…</p>}
        {data && data.items.length === 0 && (
          <p className="som-empty">{query ? `'${query}'에 맞는 주문이 없어요.` : `${SALES_ORDER_TAB_LABELS[tab]} 주문이 없어요.`}</p>
        )}
        {data && <SalesOrderDays items={data.items} variant="admin" />}
        {error && data && <p className="som-error"><AlertTriangle size={14} aria-hidden="true" /> {error}</p>}
      </div>
      {data && <SheetPager page={data.page} pages={data.pages} total={data.total} size={data.size} onPage={goPage} label="줄" />}
      <p className="som-note">금액 = 공급가 × 남은 수량(취소·반품 뺌). 받는 사람 이름·연락처·주소와 송장번호는 DB센터에 저장하지 않아요(개인 정보) — 배송지·송장은 발주오라 주문 관리에서 확인해 주세요.</p>
    </AdminSheetModal>
  );
}
