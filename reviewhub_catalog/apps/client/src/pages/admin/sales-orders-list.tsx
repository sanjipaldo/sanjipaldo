// 최근 주문 목록 공용 조각(2026-12-08 관리자 요청 "최근 7일간 주문 현황 칸을 누르면 팝업 대신 밑으로 펼쳐지게, 각 칸(탭)을 누르면 그 밑 데이터가
// 바뀌게 — 마스터뿐 아니라 공급사 버전도"): 운영 홈·판매 현황(관리자, variant "admin")과 공급사 센터 대시보드·판매 현황(variant "supplier")이 같이 씁니다.
// 줄 모양은 예전 팝업(sales-orders-modal.tsx — 지금은 운영 홈 주문 동기화 요약 칩만 씀)과 같습니다: 날짜별 묶음 · 주문 시각 늦은 순 · 20줄씩.
// 공급사 화면은 매출처(셀러)·공급사 줄 대신 정산 방식대로의 금액(판매 금액 · 공급 금액)과 배송비만 보여 주고, 주문 프로그램 이름은 쓰지 않습니다.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, ChevronUp, Search, Store, Truck } from "lucide-react";
import { SheetPager } from "./admin-sheet-modal";
import { SalesThumb } from "./sales-widgets";
import "./sales-orders-modal.css";
import "./sales-orders-inline.css";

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

export const SALES_ORDER_TAB_ORDER: SalesOrderTab[] = ["all", "pending", "accepted", "purchased", "preparing", "shipping", "delivered", "cs", "other"];

/** '최근 7일간 주문 현황' 칸 이름 → 목록 탭(취소·반품·교환 접수는 취소·반품 처리된 줄) */
export function salesOrderTabFor(key: string): SalesOrderTab {
  if (key === "total") return "all";
  if (key === "cancelled" || key === "returned" || key === "exchanged" || key === "cs") return "cs";
  return (SALES_ORDER_TAB_ORDER as string[]).includes(key) ? key as SalesOrderTab : "all";
}

/** 목록 한 줄(관리자 줄은 매출처·공급사·매출 배송비, 공급사 줄은 공급사 배송비) */
export type SalesOrderRow = {
  id: string;
  orderNumber: string;
  saleDate: string;
  orderedAt: string | null;
  statusKey: string;
  statusLabel: string;
  productName: string;
  imageUrl: string | null;
  quantity: number;
  netQuantity: number;
  csQuantity: number;
  // 관리자 = 공급가 × 남은 수량 · 공급사 = 정산 방식대로(일반 도매인데 공급가를 모르면 null)
  amount: number | null;
  sellerName?: string | null;
  supplierName?: string | null;
  salesShippingFee?: number;
  shippingFee?: number;
};

export type SalesOrderPage = {
  from: string;
  to: string;
  status: SalesOrderTab;
  q: string;
  counts: Record<SalesOrderTab, number>;
  total: number;
  page: number;
  size: number;
  pages: number;
  items: SalesOrderRow[];
  // 공급사 목록만: 정산 방식(금액 이름이 바뀜)
  type?: "commission" | "wholesale";
};

/** 목록 불러오기(관리자 /baljuora/admin/sales/orders · 공급사 /supplier/orders — 쿼리는 같음) */
export type SalesOrderLoader = (params: URLSearchParams) => Promise<SalesOrderPage>;

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const count = (value: number) => value.toLocaleString("ko-KR");
const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;

export function salesOrderDateLabel(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return `${month}월 ${day}일 (${WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]})`;
}

export function salesOrderShortDate(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}.${day}`;
}

function timeLabel(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" });
}

function groupByDate(items: SalesOrderRow[]) {
  const groups: Array<{ date: string; items: SalesOrderRow[] }> = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.date === item.saleDate) last.items.push(item);
    else groups.push({ date: item.saleDate, items: [item] });
  }
  return groups;
}

/** 검색어(입력을 멈추고 0.3초 뒤) */
export function useDebouncedQuery(input: string) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.replace(/\s+/g, " ").trim()), 300);
    return () => window.clearTimeout(timer);
  }, [input]);
  return query;
}

/** 탭 · 검색 · 쪽에 맞는 목록을 불러옵니다(늦게 온 예전 응답은 버림). */
export function useSalesOrderList({ load, tab, from, to, since, query, page, size = 20 }: { load: SalesOrderLoader; tab: SalesOrderTab; from: string; to: string; since?: string | null; query: string; page: number; size?: number }) {
  const [data, setData] = useState<SalesOrderPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ status: tab, from, to, page: String(page), size: String(size) });
    // '최근 7일'이 주문 시각으로 정해지면(2026-11-29 4차) 그 시각 뒤 주문만
    if (since) params.set("since", since);
    if (query) params.set("q", query);
    loadRef.current(params)
      .then((next) => { if (alive) setData(next); })
      .catch((failure: unknown) => { if (alive) setError(failure instanceof Error ? failure.message : "주문 목록을 불러오지 못했어요."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tab, query, page, from, to, since, size]);
  return { data, error, loading };
}

/** 날짜별 묶음 목록(줄마다 사진 · 상품명 · 주문 시각·주문번호 · 상태 · (관리자) 매출처 → 공급사 · 수량 · 금액 · 배송비) */
export function SalesOrderDays({ items, variant, amountLabel }: { items: SalesOrderRow[]; variant: "admin" | "supplier"; amountLabel?: string }) {
  return (
    <>
      {groupByDate(items).map((group) => (
        <section key={group.date} className="som-day" aria-label={salesOrderDateLabel(group.date)}>
          <h3 className="som-day-head">{salesOrderDateLabel(group.date)}</h3>
          <ul>
            {group.items.map((item) => {
              const shipping = variant === "admin" ? item.salesShippingFee ?? 0 : item.netQuantity > 0 ? item.shippingFee ?? 0 : 0;
              return (
                <li key={item.id} className={`som-row${item.csQuantity > 0 ? " has-cs" : ""}${variant === "supplier" ? " is-supplier" : ""}`}>
                  <SalesThumb src={item.imageUrl} size={44} />
                  <div className="som-main">
                    <strong className="som-name">{item.productName}</strong>
                    <span className="som-meta">{[timeLabel(item.orderedAt), `주문번호 ${item.orderNumber}`].filter(Boolean).join(" · ")}</span>
                  </div>
                  <span className={`som-status is-${item.statusKey}`}>{item.statusLabel}</span>
                  {variant === "admin" && (
                    <div className="som-route">
                      <span title="주문한 매출처(셀러)"><Store size={14} aria-hidden="true" /><em>매출처</em><b>{item.sellerName || "(매출처 미지정)"}</b></span>
                      <ArrowRight size={13} className="som-arrow" aria-hidden="true" />
                      <span title="상품을 보내는 공급사(매입처)"><Truck size={14} aria-hidden="true" /><em>공급사</em><b>{item.supplierName || "(공급사 미지정)"}</b></span>
                    </div>
                  )}
                  <div className="som-numbers">
                    <span className="som-qty">{count(item.quantity)}개{item.csQuantity > 0 ? <em className="som-cs">취소·반품 {count(item.csQuantity)}개</em> : null}</span>
                    <span className="som-amount">
                      {amountLabel && <em>{amountLabel}</em>}
                      <b>{item.amount === null ? "공급가 확인 중" : won(item.amount)}</b>
                      {shipping > 0 ? <small>배송비 {won(shipping)}</small> : null}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}

/**
 * 칸 아래로 펼쳐지는 주문 목록(2026-12-08): 위 상태 칸이 탭이라 여기에는 탭 줄 없이 고른 상태 이름 · 줄 수 · 기간 · 검색 · 접기 · 목록 · 쪽.
 * 처음 펼칠 때 목록이 화면 아래에 있으면 목록 머리까지 부드럽게 내려 주고, 쪽을 넘기면 목록 머리가 보이게 올려 줍니다.
 */
export function SalesOrdersInline({ id, tab, from, to, since = null, load, variant, onClose, unit = "줄", note }: {
  id: string;
  tab: SalesOrderTab;
  from: string;
  to: string;
  since?: string | null;
  load: SalesOrderLoader;
  variant: "admin" | "supplier";
  onClose: () => void;
  unit?: string;
  note?: string;
}) {
  const [input, setInput] = useState("");
  const query = useDebouncedQuery(input);
  const [page, setPage] = useState(1);
  const panelRef = useRef<HTMLElement>(null);
  const revealed = useRef(false);
  useEffect(() => { setPage(1); }, [tab, query]);
  const { data, error, loading } = useSalesOrderList({ load, tab, from, to, since, query, page });

  // 처음 펼친 목록이 화면 아래쪽에 가려져 있으면 목록 머리가 보이게(휴대폰은 칸 아래가 화면 밖인 때가 많음)
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || revealed.current || !data) return;
    revealed.current = true;
    const top = panel.getBoundingClientRect().top;
    if (top > window.innerHeight * 0.72) window.scrollBy({ top: top - Math.min(140, window.innerHeight * 0.22), behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [data]);

  const goPage = (next: number) => {
    setPage(next);
    const panel = panelRef.current;
    if (panel && panel.getBoundingClientRect().top < 64) window.scrollBy({ top: panel.getBoundingClientRect().top - 84 });
  };
  const label = tab === "all" ? "전체" : SALES_ORDER_TAB_LABELS[tab];
  const total = data && data.status === tab ? data.counts[tab] : null;
  const amountLabel = variant === "supplier" ? (data?.type === "wholesale" ? "공급 금액" : "판매 금액") : undefined;
  const range = from === to ? salesOrderShortDate(from) : `${salesOrderShortDate(from)} ~ ${salesOrderShortDate(to)}`;

  return (
    <section ref={panelRef} id={id} className={`soi-panel is-${tab}`} aria-label={`${label} 주문 목록`}>
      <div className="soi-head">
        <div className="soi-title">
          <span className={`soi-badge is-${tab}`}>{label}</span>
          <strong>주문 목록</strong>
          <b aria-live="polite">{total === null ? "·" : `${count(total)}${unit}`}</b>
          <small>{range}</small>
        </div>
        <label className="som-search soi-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={input} onChange={(event) => setInput(event.target.value)} placeholder={variant === "admin" ? "상품명·매출처·공급사 검색" : "상품명 검색"} aria-label="주문 검색" />
        </label>
        <button type="button" className="soi-close" onClick={onClose} aria-controls={id} aria-label="주문 목록 접기"><ChevronUp size={16} aria-hidden="true" /><span>접기</span></button>
      </div>
      <div className={`som-list${loading ? " is-loading" : ""}`} aria-busy={loading}>
        {error && !data && <p className="som-empty"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>}
        {!error && !data && <p className="som-empty">불러오는 중…</p>}
        {data && data.items.length === 0 && (
          <p className="som-empty">{query ? `'${query}'에 맞는 주문이 없어요.` : `${label === "전체" ? "" : `${label} `}주문이 없어요.`}</p>
        )}
        {data && <SalesOrderDays items={data.items} variant={variant} amountLabel={amountLabel} />}
        {error && data && <p className="som-error"><AlertTriangle size={14} aria-hidden="true" /> {error}</p>}
      </div>
      {data && <SheetPager page={data.page} pages={data.pages} total={data.total} size={data.size} onPage={goPage} label={unit} />}
      {note && <p className="som-note">{note}</p>}
    </section>
  );
}

function prefersReducedMotion() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}
