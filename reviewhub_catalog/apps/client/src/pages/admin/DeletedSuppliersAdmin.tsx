// 관리자 > 공급사 관리 > '삭제된 공급사' 탭(2026-12-25 관리자 요청 "공급사 목록에 영구 삭제한 것들이 나오는데 굳이 이렇게 표현하지 말고
// 탭으로 '삭제된 공급사' 하나 더 만들면 더 깔끔할 것 같다"). 예전에는 공급사 목록 위 점선 칸(.supplier-deleted-note)에 이름만 보였습니다.
// 영구 삭제한 공급사(supplier-purge-modal.tsx로 지움)의 이름 · 지운 때 · 지운 사람 · 지운 기록 수를 최근에 지운 것부터 보여 주고, 읽기만 합니다.
// 서버: GET /api/catalog/admin/suppliers/deleted(관리자) — services/supplier-purge.ts listDeletedSuppliers.
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Archive, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import { readData } from "./sales-admin-shared";
import "./deleted-suppliers.css";

export type DeletedSupplierRow = {
  name: string;
  deletedAt: string;
  by: string | null;
  total: number;
  items: { key: string; label: string; count: number }[];
};

/** 지운 때(한국 시각) — 날짜 줄 "2026년 12월 8일 (화)" · 시각 줄 "오후 3:12" */
export function deletedAtParts(value: string) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return { day: value || "-", time: "" };
  // 요일은 따로 읽어 괄호로(브라우저가 "2026년 12월 8일 화"처럼 붙여 쓰는 것을 다른 화면과 같은 "(화)" 모양으로)
  const day = date.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" });
  const weekday = date.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" });
  return { day: `${day} (${weekday})`, time: date.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" }) };
}

export function DeletedSuppliersAdmin() {
  const [rows, setRows] = useState<DeletedSupplierRow[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await readData<{ deletedSuppliers?: DeletedSupplierRow[] }>(await apiFetch("/catalog/admin/suppliers/deleted", { silent: true }));
      setRows(data.deletedSuppliers ?? []);
      setFailed(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "삭제된 공급사를 불러오지 못했어요.";
      setFailed(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <div className="admin-page-heading">
        <div><span>DELETED SUPPLIERS</span><h1>삭제된 공급사</h1><p>영구 삭제한 공급사와 지운 때 · 지운 기록을 모아 봐요. 이 화면은 보기만 하고, 지운 기록은 되돌릴 수 없어요.</p></div>
      </div>
      <section className="supplier-admin-card admin-card dsp-card">
        <div className="supplier-admin-toolbar">
          <div><strong>삭제된 공급사 리스트</strong><span>{rows ? `영구 삭제한 공급사 ${rows.length.toLocaleString("ko-KR")}곳 · 최근에 지운 것부터` : "영구 삭제한 공급사 · 최근에 지운 것부터"}</span></div>
        </div>
        <p className="dsp-note"><ShieldCheck size={15} aria-hidden="true" /><span>주문 동기화가 이 이름으로 공급사를 다시 만들지 않고, 정산 표 · 오늘 지급할 것 · 정산 메일에도 나오지 않아요. 발주오라 주문 줄(판매 현황)과 상품은 그대로 남아요. 같은 이름으로 공급사를 직접 다시 등록하면 이 목록에서 빠지고 정산에도 다시 나와요.</span></p>
        {loading && !rows ? (
          <div className="admin-loading inline"><div className="spinner" /><span>삭제된 공급사를 불러오는 중…</span></div>
        ) : !rows ? (
          <div className="empty-state dsp-empty">
            <AlertTriangle size={28} aria-hidden="true" />
            <strong>삭제된 공급사를 불러오지 못했어요.</strong>
            <span>{failed}</span>
            <button type="button" className="dsp-retry" onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> 다시 불러오기</button>
          </div>
        ) : rows.length === 0 ? (
          <div className="empty-state dsp-empty">
            <Archive size={28} aria-hidden="true" />
            <strong>영구 삭제한 공급사가 없어요.</strong>
            <span>공급사 목록에서 '중지'한 공급사를 '영구 삭제'하면 여기에 남아요.</span>
          </div>
        ) : (
          <div className="admin-table-wrap supplier-table-wrap">
            <table className="admin-table dsp-table stackable-table">
              <thead><tr><th>번호</th><th>공급사명</th><th>삭제한 때</th><th>삭제한 사람</th><th>지운 기록</th></tr></thead>
              <tbody>
                {rows.map((row, index) => {
                  const when = deletedAtParts(row.deletedAt);
                  return (
                    <tr key={`${row.name}-${row.deletedAt}`}>
                      <td data-label="번호" className="dsp-no">{rows.length - index}</td>
                      <td data-label="공급사명" className="dsp-name stack-wide"><strong>{row.name}</strong><span className="dsp-badge">영구 삭제</span></td>
                      <td data-label="삭제한 때" className="dsp-when"><strong>{when.day}</strong>{when.time && <small>{when.time}</small>}</td>
                      <td data-label="삭제한 사람" className="dsp-by">{row.by || "-"}</td>
                      <td data-label="지운 기록" className="dsp-records stack-wide">
                        {row.items.length === 0 ? (
                          <span className="dsp-none">지운 기록 없음 · 이름만 목록에 남김</span>
                        ) : (
                          <details className="dsp-detail">
                            <summary><b>{row.total.toLocaleString("ko-KR")}건</b><span>{row.items.length}가지 · 자세히</span></summary>
                            <ul className="dsp-list">
                              {row.items.map((item) => <li key={item.key}><span>{item.label}</span><b>{item.count.toLocaleString("ko-KR")}</b></li>)}
                            </ul>
                          </details>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
