// 공급사 센터 '최근 7일간 주문 현황'(2026-12-08 관리자 요청 "마스터뿐 아니라 공급사 버전도 — 그들의 주문건이 들어오면 상단에 그렇게 보여지게,
// 해당 공급사가 공급한 상품의 데이터만"): 대시보드 맨 위와 '판매 현황' 메뉴 맨 위에 둡니다. 운영 홈과 같은 상태 칸(order-status-tiles.tsx)이 탭이라
// 칸을 누르면 칸 아래로 내 상품 주문 목록이 펼쳐지고(sales-orders-list.tsx SalesOrdersInline), 다른 칸을 누르면 바뀌고, 다시 누르면 접힙니다.
// 숫자·목록은 서버가 로그인한 공급사 줄만 셉니다(/api/supplier/orders/recent · /orders). 매출처(셀러) 이름은 보이지 않고, 금액은 정산 방식대로
// (판매수수료 = 판매 단가 × 수량 · 일반 도매 = 공급가 × 수량). 공급사에게 보이는 화면이라 주문 프로그램 이름은 쓰지 않습니다. 보기만 하는 칸이에요.
import { useCallback, useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CircleAlert } from "lucide-react";
import { koreanRange } from "@/lib/date-range-text";
import { Icon3D } from "@/components/icon3d/Icon3D";
import { FLOW_KEYS, FLOW_LABELS, OrderStatusTiles } from "../admin/order-status-tiles";
import { SalesOrdersInline, salesOrderTabFor, type SalesOrderLoader, type SalesOrderPage } from "../admin/sales-orders-list";
import { shortDateTime, supplierGet, type SupplierRecentOrdersView } from "./supplier-api";

/** 공급사 주문 목록(/supplier/orders — 공급사 이름은 보내지 않고 서버가 로그인한 공급사로 거름) */
export const supplierOrderLoader: SalesOrderLoader = (params) => supplierGet<SalesOrderPage>(`/orders?${params.toString()}`);

export function SupplierRecentOrders({ showMore = false }: { showMore?: boolean }) {
  const [data, setData] = useState<SupplierRecentOrdersView | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const panelId = `sup-orders-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const pick = useCallback((key: string) => setActiveKey((current) => (current === key ? null : key)), []);
  const close = useCallback(() => setActiveKey(null), []);

  useEffect(() => {
    let active = true;
    void supplierGet<SupplierRecentOrdersView>("/orders/recent")
      .then((value) => { if (active) { setData(value); setError(""); } })
      .catch((failure) => { if (active) setError(failure instanceof Error ? failure.message : "주문 현황을 불러오지 못했어요."); });
    return () => { active = false; };
  }, [retry]);

  const tiles = data ? FLOW_KEYS.map((key) => ({ key, label: FLOW_LABELS[key], value: key === "total" ? data.counts.all : data.counts[key] ?? 0 })) : [];
  const wholesale = data?.type === "wholesale";
  const empty = data ? data.counts.all === 0 && data.counts.cs === 0 : false;
  return (
    <section className="admin-card sup-orders-card" aria-label="최근 7일간 주문 현황">
      <div className="card-heading">
        <Icon3D name="clipboard" tone="page" size="sm" className="card-heading-3d" />
        <div>
          <h2>최근 7일간 주문 현황</h2>
          <p>{data ? `${koreanRange(data.from, data.to)} · ` : ""}내 상품 주문 · 칸을 누르면 아래에 주문 목록</p>
        </div>
        {showMore && <Link to="/supplier/salesStatus">판매 현황 <ArrowRight size={13} /></Link>}
      </div>
      {error && !data ? (
        <div className="admin-home-unavailable"><CircleAlert size={17} aria-hidden="true" /> {error} <button type="button" className="sup-retry" onClick={() => setRetry((value) => value + 1)}>다시 불러오기</button></div>
      ) : !data ? (
        <div className="admin-loading inline"><div className="spinner" /><span>주문 현황을 불러오는 중…</span></div>
      ) : (
        <div className="sup-orders-body">
          <OrderStatusTiles
            tiles={tiles}
            cs={[{ key: "cs", label: "취소·반품", value: data.counts.cs ?? 0, icon: "cross-mark" }]}
            csNote={data.syncedAt ? <span className="bod-cs-ours">{shortDateTime(data.syncedAt)} 기준</span> : undefined}
            activeKey={activeKey}
            onPick={pick}
            panelId={panelId}
          />
          {empty && !activeKey && <p className="sup-orders-empty">최근 7일 동안 들어온 내 상품 주문이 없어요. 두고푸드에 주문이 들어오면 상태별 숫자가 자동으로 채워져요.</p>}
          {activeKey && (
            <SalesOrdersInline
              id={panelId}
              tab={salesOrderTabFor(activeKey)}
              from={data.from}
              to={data.to}
              since={data.since}
              load={supplierOrderLoader}
              variant="supplier"
              unit="건"
              onClose={close}
              note={`${wholesale ? "공급 금액 = 공급가" : "판매 금액 = 판매 단가"} × 남은 수량(취소·반품 뺌) · 배송비는 주문에 붙은 배송비예요. 두고푸드가 주문을 불러올 때마다 상태가 새로 바뀌어요. 정산 금액은 '판매·정산'에서 확인해 주세요.`}
            />
          )}
        </div>
      )}
    </section>
  );
}
