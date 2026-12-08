// 공급사 센터 > 판매 현황(2026-12-08 관리자 요청 "판매 현황 공급사 버전도 만들어서, 그들이 처리하는 건 아무것도 없고 그들이 공급한 제품이 어떻게
// 되고 있는지 보여지게만 — 해당 공급사가 공급한 상품의 판매 내용만"): 보기만 하는 화면입니다.
//  ① 최근 7일간 주문 현황(supplier-orders.tsx — 상태 칸을 누르면 아래로 내 상품 주문 목록)
//  ② 기간(오늘·어제·이번 주·이번 달·지난달·직접 고르기 92일까지) 판매 합계 · 날짜별 판매 막대 · 상품별 판매 순위(썸네일)
// 숫자는 서버가 로그인한 공급사 상품 줄로만 셉니다(/api/supplier/sales/status). 주문일 기준 · 취소·반품은 처리한 날 · 금액은 정산 방식대로
// (판매수수료 = 판매 금액, 일반 도매 = 공급가 × 수량 — 두고푸드 판매가는 오지 않음). 정산(발주일 기준)은 '판매·정산'에서 봅니다.
// 공급사에게 보이는 화면이라 주문 프로그램 이름은 쓰지 않습니다.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CalendarDays, CircleAlert, Info } from "lucide-react";
import { SETTLEMENT_START_DATE, addDays, seoulDateKey } from "@repo/shared/supplier-portal";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { koreanRange } from "@/lib/date-range-text";
import { DailySalesChart, salesRangeFor, type SalesPreset } from "../admin/sales-widgets";
import "../admin/sales-admin.css";
import { count, shortDateTime, supplierGet, won, type SalesRankItem, type SupplierSalesStatusView } from "./supplier-api";
import { StatValue, TopProducts } from "./supplier-dashboard";
import { SupplierRecentOrders } from "./supplier-orders";

const PRESETS: Array<{ key: SalesPreset; label: string }> = [
  { key: "today", label: "오늘" },
  { key: "yesterday", label: "어제" },
  { key: "week", label: "이번 주" },
  { key: "month", label: "이번 달" },
  { key: "lastMonth", label: "지난달" },
  { key: "custom", label: "직접 고르기" }
];

// 서버와 같은 한도(SUPPLIER_SALES_STATUS_MAX_DAYS)
const MAX_DAYS = 92;

/** 직접 고른 기간: 정산 시작일 ~ 오늘 안, 92일까지(끝을 옮기면 시작을, 시작을 옮기면 끝을 맞춤) */
function clampRange(next: { from: string; to: string }, moved: "from" | "to", today: string) {
  let from = next.from < SETTLEMENT_START_DATE ? SETTLEMENT_START_DATE : next.from;
  let to = next.to > today ? today : next.to;
  if (from > to) {
    if (moved === "from") to = from;
    else from = to;
  }
  if (addDays(from, MAX_DAYS - 1) < to) {
    if (moved === "from") to = addDays(from, MAX_DAYS - 1);
    else from = addDays(to, -(MAX_DAYS - 1));
  }
  return { from, to };
}

export function SupplierSalesStatus() {
  const today = seoulDateKey();
  const [preset, setPreset] = useState<SalesPreset>("month");
  const [custom, setCustom] = useState(() => salesRangeFor("month", today));
  const [data, setData] = useState<SupplierSalesStatusView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const range = preset === "custom" ? custom : salesRangeFor(preset, today);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void supplierGet<SupplierSalesStatusView>(`/sales/status?from=${range.from}&to=${range.to}`)
      .then((value) => { if (active) { setData(value); setError(""); } })
      .catch((failure) => { if (active) setError(failure instanceof Error ? failure.message : "판매 현황을 불러오지 못했어요."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [range.from, range.to, retry]);

  const commission = data?.type !== "wholesale";
  const amountLabel = commission ? "판매 금액" : "공급 금액";
  const totals = data?.totals;
  const chart = data ? { from: data.from, to: data.to, today: data.today, daily: data.days.map((day) => ({ date: day.date, amount: day.netAmount, orders: day.lines, quantity: day.quantity - day.returnQuantity })) } : null;
  const ranking: SalesRankItem[] = (data?.products ?? []).map((item) => ({ productId: null, productCode: item.key, productName: item.productName, quantity: item.quantity, amount: item.saleAmount, returnQuantity: item.returnQuantity, returnAmount: item.returnAmount, netAmount: item.netAmount, netQuantity: item.netQuantity, imageUrl: item.imageUrl }));
  const hasSales = Boolean(totals && (totals.lines > 0 || totals.returnQuantity > 0 || totals.netAmount !== 0));
  const rangeText = koreanRange(range.from, range.to, { year: true });

  return (
    <>
      <div className="admin-page-heading">
        <div><span>SALES STATUS</span><h1>판매 현황</h1><p>두고푸드에서 판매된 내 상품의 주문 상태와 판매 흐름을 봐요. 보기만 하는 화면이에요 — 정산 금액은 '판매·정산'에서 확인해 주세요.</p></div>
      </div>
      <SupplierRecentOrders />

      <div className="sa-period sup-status-period" role="group" aria-label="판매 기간">
        {PRESETS.map((item) => <button key={item.key} type="button" className={preset === item.key ? "is-active" : ""} aria-pressed={preset === item.key} onClick={() => setPreset(item.key)}>{item.label}</button>)}
        {preset === "custom" ? (
          <span className="sa-period-dates">
            <input type="date" value={custom.from} min={SETTLEMENT_START_DATE} max={today} onChange={(event) => event.target.value && setCustom(clampRange({ ...custom, from: event.target.value }, "from", today))} aria-label="시작일" />
            <span>~</span>
            <input type="date" value={custom.to} min={SETTLEMENT_START_DATE} max={today} onChange={(event) => event.target.value && setCustom(clampRange({ ...custom, to: event.target.value }, "to", today))} aria-label="끝일" />
          </span>
        ) : <span className="sa-period-label"><CalendarDays size={15} aria-hidden="true" /> {rangeText}</span>}
      </div>

      {error && !data ? (
        <section className="admin-card"><div className="empty-state"><CircleAlert size={28} /><strong>판매 현황을 불러오지 못했어요.</strong><span>{error}</span><button type="button" className="sup-retry" onClick={() => setRetry((value) => value + 1)}>다시 불러오기</button></div></section>
      ) : !data || !totals || !chart ? (
        <div className="admin-loading inline"><div className="spinner" /><span>판매 현황을 불러오는 중…</span></div>
      ) : (
        <div className={`sup-status-stack${loading ? " sa-dim" : ""}`}>
          <section className="admin-home-stat-grid sup-status-stats" aria-label="기간 판매 합계">
            <div className="admin-home-stat featured has-stat-icon"><span>{amountLabel}</span><StatValue text={won(totals.netAmount)} /><small>{commission ? "판매" : "공급"} {won(totals.saleAmount)} · 취소·반품 {won(totals.returnAmount)}</small><Icon3D name="money-bag" tone="green" className="stat-card-3d" /></div>
            <div className="admin-home-stat has-stat-icon"><span>주문</span><StatValue text={count(totals.lines, "건")} /><small>내 상품 {count(data.productCount, "가지")} 팔렸어요</small><Icon3D name="receipt" tone="violet" className="stat-card-3d" /></div>
            <div className="admin-home-stat has-stat-icon"><span>판매 수량</span><StatValue text={count(totals.netQuantity)} /><small>주문 {count(totals.quantity)} · 취소·반품 {count(totals.returnQuantity)}</small><Icon3D name="package" tone="amber" className="stat-card-3d" /></div>
            <div className="admin-home-stat has-stat-icon"><span>배송비</span><StatValue text={won(totals.shippingFee)} /><small>주문에 붙은 배송비 · 정산 때 100% 함께</small><Icon3D name="delivery-truck" tone="blue" className="stat-card-3d" /></div>
          </section>
          {totals.costMissing > 0 && <p className="sa-notice"><Info size={15} aria-hidden="true" /><span>공급가를 아직 모르는 판매 {count(totals.costMissing, "줄")}은 공급 금액에서 빠져 있어요. 두고푸드가 공급가를 확인하면 채워져요.</span></p>}

          <div className="sup-dash-sales">
            <section className="admin-card sup-dash-chart">
              <div className="card-heading"><Icon3D name="bar-chart" tone="page" size="sm" className="card-heading-3d" /><div><h2>날짜별 {amountLabel}</h2><p>{rangeText} · 막대에 마우스를 올리거나 누르면 그날 금액이 보여요</p></div></div>
              {hasSales ? <DailySalesChart summary={chart} /> : <div className="admin-home-unavailable"><CalendarDays size={17} aria-hidden="true" /> 이 기간에는 내 상품 판매가 없어요.</div>}
            </section>
            <section className="admin-card">
              <div className="card-heading"><Icon3D name="trophy" tone="page" size="sm" className="card-heading-3d" /><div><h2>상품별 판매</h2><p>{amountLabel}이 큰 순서 TOP {Math.min(10, ranking.length) || 10}{data.productCount > ranking.length ? ` · 전체 ${count(data.productCount, "가지")}` : ""}</p></div></div>
              {ranking.length === 0 ? <div className="admin-home-unavailable"><CalendarDays size={17} aria-hidden="true" /> 이 기간에 팔린 내 상품이 없어요.</div> : <TopProducts items={ranking} amountLabel={amountLabel} />}
            </section>
          </div>
          <p className="sup-card-note sup-status-note">
            주문일 기준이에요(취소·반품은 처리한 날). 정산은 발주일 기준이라 <Link to="/supplier/sales">판매·정산 <ArrowRight size={12} aria-hidden="true" /></Link> 금액과 조금 다를 수 있어요.
            {data.syncedAt ? ` 두고푸드가 주문을 불러올 때마다 새로 바뀌어요(마지막 ${shortDateTime(data.syncedAt)}).` : " 두고푸드가 주문을 불러올 때마다 새로 바뀌어요."}
          </p>
        </div>
      )}
    </>
  );
}
