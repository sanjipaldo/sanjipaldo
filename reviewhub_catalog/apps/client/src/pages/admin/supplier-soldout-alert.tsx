// 공급사 품절 요청 알림(2026-12-29 관리자 요청 "공급사가 상품 품절을 올리면 마스터 쪽에 알림이 울리고 두고푸드 팀이 바로 품절 처리"):
// - SupplierSoldOutAlert: 관리자 화면 오른쪽 아래(휴대폰은 아래 탭 위)에 뜨는 빨간 알림 창. 승인 대기 중인 품절 요청이 있을 때만,
//   최근 3건(상품 · 공급사 · 요청한 때)과 '변경 요청에서 승인하면 바로 품절' 안내, '품절 처리하러 가기'(변경 요청 화면).
//   닫기(×)는 새 품절 요청이 올 때까지 숨김(지금 보이는 요청을 기억 — 새 요청이 오거나 같은 상품을 다시 요청하면 다시 보임).
// - AdminFloatAlerts: 오른쪽 아래 알림 창 모음 — 품절 요청 창과 공급사 정보 변경 창(supplier-profile-alerts.tsx)이 함께 뜨면 위아래로 쌓임.
// 숫자·목록은 관리자 화면 틀이 1분마다 받는 /catalog/admin/supplier-requests/summary의 soldOut·soldOutLatest입니다(CatalogAdmin.tsx).
import { type ReactNode, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, PackageX, X } from "lucide-react";
import { changeTime } from "./supplier-profile-alerts";
import "./supplier-soldout-alert.css";

export type SupplierSoldOutBrief = { id: string; supplierName: string; productName: string; requestedAt: string; withOtherChanges?: boolean };

const keyOf = (item: SupplierSoldOutBrief) => `${item.id}@${item.requestedAt}`;

/** 요약 응답의 soldOutLatest를 화면에서 쓸 모양으로(모르는 값은 버림) */
export function readSoldOutLatest(value: unknown): SupplierSoldOutBrief[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.productName !== "string") return [];
    return [{
      id: row.id,
      supplierName: typeof row.supplierName === "string" ? row.supplierName : "",
      productName: row.productName,
      requestedAt: typeof row.requestedAt === "string" ? row.requestedAt : "",
      withOtherChanges: row.withOtherChanges === true
    }];
  });
}

/** 관리자 화면 오른쪽 아래 '공급사 품절 요청' 알림 창 */
export function SupplierSoldOutAlert({ count, latest }: { count: number; latest: SupplierSoldOutBrief[] }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  if (count <= 0 || latest.length === 0 || latest.every((item) => hidden.has(keyOf(item)))) return null;
  const more = count - latest.length;
  return (
    <aside className="sso-alert" role="status" aria-live="polite" aria-label="공급사 품절 요청 알림">
      <header>
        <span className="sso-alert-icon" aria-hidden="true"><PackageX size={18} /></span>
        <div><strong>공급사 품절 요청</strong><small>공급사가 품절을 알렸어요 · {count.toLocaleString("ko-KR")}건</small></div>
        <button type="button" className="sso-alert-close" onClick={() => setHidden(new Set(latest.map(keyOf)))} aria-label="알림 창 닫기(새 품절 요청이 오면 다시 보여요)"><X size={17} /></button>
      </header>
      <ol className="sso-alert-list">
        {latest.map((item) => (
          <li key={item.id}>
            <div className="sso-alert-row"><b>{item.productName}</b>{item.requestedAt && <time dateTime={item.requestedAt}>{changeTime(item.requestedAt)}</time>}</div>
            <span className="sso-alert-who">{item.supplierName || "공급사"} · 품절 요청{item.withOtherChanges ? " · 다른 변경도 함께" : ""}</span>
          </li>
        ))}
      </ol>
      {more > 0 && <p className="sso-alert-more">외 {more.toLocaleString("ko-KR")}건은 변경 요청에서 볼 수 있어요.</p>}
      <p className="sso-alert-hint">변경 요청에서 <b>승인</b>하면 바로 품절로 바뀌어요.</p>
      <div className="sso-alert-actions">
        <Link to="/admin/supplierRequests" className="primary-action sso-alert-go">품절 처리하러 가기 <ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
    </aside>
  );
}

/** 오른쪽 아래 알림 창 모음 — 둘 이상 뜨면 위아래로 쌓임(supplier-soldout-alert.css) */
export function AdminFloatAlerts({ children }: { children: ReactNode }) {
  return <div className="admin-float-alerts">{children}</div>;
}
