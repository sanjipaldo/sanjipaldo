// '최근 7일간 주문 현황' 상태 칸(2026-12-08 관리자 요청 "칸을 누르면 팝업 대신 밑으로 펼쳐지게 — 각 칸(탭)을 누르면 그 밑 데이터가 바뀌게,
// 공급사 버전도"): 칸 하나가 탭 하나입니다. 누르면 칸이 골라진 모양(진한 테두리·아래 줄)이 되고 아래 목록(sales-orders-list.tsx SalesOrdersInline)이
// 그 상태로 바뀌며, 고른 칸을 다시 누르면 접힙니다. 운영 홈·판매 현황(BaljuoraOfficialPanel — ✓/DB센터 숫자를 check로 넘김)과
// 공급사 센터(supplier-orders.tsx — 비교 표시 없음)가 같이 씁니다. 모양은 예전 칸 그대로(baljuora-official.css .bod-tile · 2D 선 아이콘).
import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Icon2D, type Icon3DName } from "@/components/icon3d/Icon3D";
import "./baljuora-official.css";

export const FLOW_KEYS = ["total", "pending", "accepted", "purchased", "preparing", "shipping", "delivered"] as const;
export type FlowKey = (typeof FLOW_KEYS)[number];
export const CS_KEYS = ["cancelled", "returned", "exchanged"] as const;
export type CsKey = (typeof CS_KEYS)[number];
export const FLOW_LABELS: Record<FlowKey, string> = { total: "전체주문", pending: "주문대기", accepted: "주문접수", purchased: "발주완료", preparing: "배송준비중", shipping: "배송중", delivered: "배송완료" };
// 상태 칸 아이콘(2D 선 아이콘 — Icon3D.tsx ICON_2D 이름)
export const FLOW_ICONS: Record<FlowKey, Icon3DName> = { total: "shopping-cart", pending: "hourglass", accepted: "inbox-tray", purchased: "memo", preparing: "package", shipping: "delivery-truck", delivered: "house-garden" };
export const CS_ICONS: Record<CsKey, Icon3DName> = { cancelled: "cross-mark", returned: "return-arrow", exchanged: "repeat" };

export type StatusTile = { key: FlowKey; label: string; value: number; check?: ReactNode };
export type CsChip = { key: string; label: string; value: number; icon: Icon3DName };

const count = (value: number) => value.toLocaleString("ko-KR");

export function OrderStatusTiles({ tiles, cs, csTitle, csNote, activeKey, onPick, panelId }: {
  tiles: StatusTile[];
  cs: CsChip[];
  // 칩 줄 앞 이름(운영 홈 "취소·반품·교환 접수") — 공급사 칸처럼 칩 이름이 같으면 비움
  csTitle?: string;
  csNote?: ReactNode;
  activeKey: string | null;
  onPick: (key: string) => void;
  panelId: string;
}) {
  return (
    <>
      <div className={`bod-tiles${activeKey ? " has-active" : ""}`}>
        {tiles.map((tile) => {
          const active = activeKey === tile.key;
          return (
            <button
              key={tile.key}
              type="button"
              className={`bod-tile is-${tile.key}${tile.key === "total" ? " is-total" : ""}${active ? " is-active" : ""}`}
              onClick={() => onPick(tile.key)}
              aria-expanded={active}
              aria-controls={panelId}
              title={active ? `${tile.label} 주문 목록 접기` : `${tile.label} 주문 목록 아래에 펼치기`}
            >
              <span className="bod-tile-icon"><Icon2D name={FLOW_ICONS[tile.key]} size={tile.key === "total" ? 22 : 18} className="bod-ic" /></span>
              <em>{tile.label}</em>
              <b>{count(tile.value)}</b>
              {tile.check}
              {active ? <ChevronDown size={14} className="bod-tile-go" aria-hidden="true" /> : <ChevronRight size={14} className="bod-tile-go" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {(cs.length > 0 || csNote) && (
        <div className="bod-cs">
          {csTitle && <span className="bod-cs-title">{csTitle}</span>}
          {cs.map((chip) => {
            const active = activeKey === chip.key;
            return (
              <button key={chip.key} type="button" className={`bod-cs-chip is-${chip.key}${active ? " is-active" : ""}`} onClick={() => onPick(chip.key)} aria-expanded={active} aria-controls={panelId} title={active ? "취소·반품 주문 목록 접기" : "취소·반품 처리된 주문 목록 아래에 펼치기"}>
                <Icon2D name={chip.icon} size={15} className="bod-ic" />{chip.label}<b>{count(chip.value)}</b>
              </button>
            );
          })}
          {csNote}
        </div>
      )}
    </>
  );
}
