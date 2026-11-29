// 최근 주문 목록 팝업(2026-11-29 관리자 요청 "최근 7일간 주문 현황 버튼을 누르면 어떤 상품이 어떻게 배송되고 있고, 누구한테 가고 있는지 —
// 날짜·상품을 탭으로"): 운영 홈·판매 현황 '발주오라 대시보드' 칸과 운영 홈 주문 동기화 요약의 상태 버튼이 같이 씁니다.
// 주문 동기화로 받은 주문 상품 줄을 상태 탭(발주오라 주문 관리와 같은 이름)·검색·20개씩 쪽으로 보여 주고(API /baljuora/admin/sales/orders),
// 받는 사람 이름·연락처·주소·송장번호는 DB센터에 저장하지 않아(개인 정보) '누구한테'는 주문한 매출처(셀러)까지 보여 줍니다.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Search, Store, Truck } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal, SheetPager } from "./admin-sheet-modal";
import { readData, won } from "./sales-admin-shared";
import { SalesThumb } from "./sales-widgets";
import "./sales-orders-modal.css";

export type SalesOrderTab = "all" | "pending" | "accepted" | "purchased" | "preparing" | "shipping" | "delivered" | "cancelled" | "cs" | "other";

export const SALES_ORDER_TAB_LABELS: Record<SalesOrderTab, string> = {
  all: "전체",
  pending: "주문대기",
  accepted: "주문접수",
  purchased: "발주완료",
  preparing: "배송준비중",
  shipping: "배송중",
  delivered: "배송완료",
  cancelled: "취소",
  cs: "취소·반품",
  other: "기타"
};

const TAB_ORDER: SalesOrderTab[] = ["all", "pending", "accepted", "purchased", "preparing", "shipping", "delivered", "cs", "other"];

/** 발주오라 대시보드 '최근 7일간 주문 현황' 칸 이름 → 목록 탭(취소·반품·교환 접수는 취소·반품 처리된 줄) */
export function salesOrderTabFor(key: string): SalesOrderTab {
  if (key === "total") return "all";
  if (key === "cancelled" || key === "returned" || key === "exchanged") return "cs";
  return (TAB_ORDER as string[]).includes(key) ? key as SalesOrderTab : "all";
}

type SalesOrderItem = {
  id: string;
  orderNumber: string;
  saleDate: string;
  orderedAt: string | null;
  status: string | null;
  statusKey: string;
  statusLabel: string;
  productName: string;
  productCode: string | null;
  productId: string | null;
  imageUrl: string | null;
  sellerName: string | null;
  supplierName: string | null;
  quantity: number;
  netQuantity: number;
  csQuantity: number;
  unitPrice: number;
  amount: number;
  salesShippingFee: number;
};

type SalesOrderList = {
  from: string;
  to: string;
  status: SalesOrderTab;
  q: string;
  counts: Record<SalesOrderTab, number>;
  total: number;
  page: number;
  size: number;
  pages: number;
  items: SalesOrderItem[];
};

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const count = (value: number) => value.toLocaleString("ko-KR");

function dateLabel(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return `${month}월 ${day}일 (${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]})`;
}

function shortDate(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}.${day}`;
}

function timeLabel(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" });
}

function groupByDate(items: SalesOrderItem[]) {
  const groups: Array<{ date: string; items: SalesOrderItem[] }> = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.date === item.saleDate) last.items.push(item);
    else groups.push({ date: item.saleDate, items: [item] });
  }
  return groups;
}

export function SalesOrdersModal({ from, to, since = null, initialTab = "all", onClose, title = "최근 7일 주문" }: { from: string; to: string; since?: string | null; initialTab?: SalesOrderTab; onClose: () => void; title?: string }) {
  const [tab, setTab] = useState<SalesOrderTab>(initialTab);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SalesOrderList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  // 검색은 입력을 멈추고 0.3초 뒤에
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.replace(/\s+/g, " ").trim()), 300);
    return () => window.clearTimeout(timer);
  }, [input]);
  useEffect(() => { setPage(1); }, [tab, query]);
  // 휴대폰처럼 탭 줄이 좁으면 고른 탭이 보이게 가운데로(배송중 칸을 눌러 열었을 때 등)
  useEffect(() => {
    const strip = tabsRef.current;
    const active = strip?.querySelector<HTMLElement>(".som-tab.is-active");
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft = Math.max(0, active.offsetLeft - strip.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2);
  }, [tab, data]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ status: tab, from, to, page: String(page), size: "20" });
    // 발주오라 '최근 7일'이 주문 시각으로 정해지면(2026-11-29 4차) 그 시각 뒤 주문만
    if (since) params.set("since", since);
    if (query) params.set("q", query);
    apiFetch(`/baljuora/admin/sales/orders?${params.toString()}`, { silent: true })
      .then((response) => readData<SalesOrderList>(response))
      .then((next) => { if (alive) setData(next); })
      .catch((failure: unknown) => { if (alive) setError(failure instanceof Error ? failure.message : "주문 목록을 불러오지 못했어요."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tab, query, page, from, to, since]);

  const goPage = (next: number) => {
    setPage(next);
    listRef.current?.closest(".asm-body")?.scrollTo({ top: 0 });
  };
  const counts = data?.counts;
  const tabs = TAB_ORDER.filter((key) => key !== "other" || (counts?.other ?? 0) > 0);

  return (
    <AdminSheetModal
      wide
      className="som-dialog"
      kicker="주문 동기화로 받은 주문"
      title={`${title} · ${shortDate(from)} ~ ${shortDate(to)}`}
      description="상태별로 어떤 상품이 어느 매출처(셀러) 주문으로, 어느 공급사에서 나가는지 보여요."
      onClose={onClose}
      footer={<button type="button" className="primary-action" onClick={onClose}>닫기</button>}
    >
      <div className="som-tools">
        <div ref={tabsRef} className="som-tabs" role="tablist" aria-label="주문 상태">
          {tabs.map((key) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={`som-tab${tab === key ? " is-active" : ""}${key === "cs" ? " is-cs" : ""}`} onClick={() => setTab(key)}>
              {SALES_ORDER_TAB_LABELS[key]}<b>{counts ? count(counts[key]) : "·"}</b>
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
        {data && groupByDate(data.items).map((group) => (
          <section key={group.date} className="som-day" aria-label={dateLabel(group.date)}>
            <h3 className="som-day-head">{dateLabel(group.date)}</h3>
            <ul>
              {group.items.map((item) => (
                <li key={item.id} className={`som-row${item.csQuantity > 0 ? " has-cs" : ""}`}>
                  <SalesThumb src={item.imageUrl} size={44} />
                  <div className="som-main">
                    <strong className="som-name">{item.productName}</strong>
                    <span className="som-meta">{[timeLabel(item.orderedAt), `주문번호 ${item.orderNumber}`].filter(Boolean).join(" · ")}</span>
                  </div>
                  <span className={`som-status is-${item.statusKey}`}>{item.statusLabel}</span>
                  <div className="som-route">
                    <span title="주문한 매출처(셀러)"><Store size={14} aria-hidden="true" /><em>매출처</em><b>{item.sellerName || "(매출처 미지정)"}</b></span>
                    <ArrowRight size={13} className="som-arrow" aria-hidden="true" />
                    <span title="상품을 보내는 공급사(매입처)"><Truck size={14} aria-hidden="true" /><em>공급사</em><b>{item.supplierName || "(공급사 미지정)"}</b></span>
                  </div>
                  <div className="som-numbers">
                    <span className="som-qty">{count(item.quantity)}개{item.csQuantity > 0 ? <em className="som-cs">취소·반품 {count(item.csQuantity)}개</em> : null}</span>
                    <span className="som-amount"><b>{won(item.amount)}</b>{item.salesShippingFee > 0 ? <small>배송비 {won(item.salesShippingFee)}</small> : null}</span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {error && data && <p className="som-error"><AlertTriangle size={14} aria-hidden="true" /> {error}</p>}
      </div>
      {data && <SheetPager page={data.page} pages={data.pages} total={data.total} size={data.size} onPage={goPage} label="줄" />}
      <p className="som-note">금액 = 공급가 × 남은 수량(취소·반품 뺌). 받는 사람 이름·연락처·주소와 송장번호는 DB센터에 저장하지 않아요(개인 정보) — 배송지·송장은 발주오라 주문 관리에서 확인해 주세요.</p>
    </AdminSheetModal>
  );
}
