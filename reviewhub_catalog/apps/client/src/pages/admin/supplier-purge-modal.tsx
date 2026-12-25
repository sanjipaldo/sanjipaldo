// 공급사 영구 삭제 창(2026-12-08 관리자 요청 "브로식당 공급사 전체 다 영구 삭제 + 정산서 부분도 브로식당 꺼는 전체 삭제").
// 공급사 관리에서 '중지'한 공급사에만 '영구 삭제' 버튼이 보이고(잘못 누르지 않게 두 단계), 이 창은
// 서버가 센 '지우는 것'·'남기는 것'을 보여 준 뒤 공급사 이름을 그대로 입력해야 지웁니다(되돌릴 수 없음).
// 서버: GET/POST /api/catalog/admin/suppliers/:id/purge (services/supplier-purge.ts)
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ShieldCheck, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { AdminSheetModal } from "./admin-sheet-modal";
import { jsonInit, readData } from "./sales-admin-shared";
import "./supplier-purge.css";

export type SupplierPurgeView = {
  name: string;
  supplierId: string | null;
  items: { key: string; label: string; count: number }[];
  keepItems: { key: string; label: string; count: number }[];
  total: number;
  alreadyDeleted: boolean;
};

/** 띄어쓰기·(주) 등은 무시하고 같은 이름인지(서버 supplierNameKey와 같은 규칙) */
export function samePurgeName(typed: string, name: string) {
  const key = (value: string) => value.toLowerCase().replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").replace(/[^0-9a-z가-힣]/g, "");
  return key(typed).length > 0 && key(typed) === key(name);
}

export function SupplierPurgeModal({ supplier, onClose, onDone }: {
  supplier: { id: string; name: string };
  onClose: () => void;
  onDone: (name: string) => void;
}) {
  const [view, setView] = useState<SupplierPurgeView | null>(null);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const response = await apiFetch(`/catalog/admin/suppliers/${encodeURIComponent(supplier.id)}/purge`);
        const data = await readData<{ purge: SupplierPurgeView }>(response);
        if (alive) setView(data.purge);
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : "지울 기록을 세지 못했어요.");
      }
    })();
    return () => { alive = false; };
  }, [supplier.id]);

  const ready = Boolean(view) && samePurgeName(typed, view?.name ?? supplier.name);
  const submit = async () => {
    if (!view || !ready || busy) return;
    setBusy(true);
    try {
      const response = await apiFetch(`/catalog/admin/suppliers/${encodeURIComponent(supplier.id)}/purge`, jsonInit("POST", { confirmName: typed }));
      const data = await readData<{ purge: SupplierPurgeView }>(response);
      // 2026-12-25: 지운 공급사는 공급사 관리 '삭제된 공급사' 탭(DeletedSuppliersAdmin)에 남음
      toast.success(`${data.purge.name}을(를) 영구 삭제했어요. 기록 ${data.purge.total.toLocaleString("ko-KR")}건을 지웠어요.`, { description: "공급사 관리 › '삭제된 공급사' 탭에서 볼 수 있어요." });
      onDone(data.purge.name);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "영구 삭제하지 못했어요.");
      setBusy(false);
    }
  };

  const shown = view?.items.filter((item) => item.count > 0) ?? [];
  const empty = view ? view.items.length - shown.length : 0;
  return (
    <AdminSheetModal
      kicker="공급사 영구 삭제"
      title={`${supplier.name} 영구 삭제`}
      description="이 공급사의 DB센터 기록을 모두 지워요. 지운 기록은 되돌릴 수 없어요."
      onClose={busy ? () => undefined : onClose}
      className="spg-modal"
      footer={(
        <div className="spg-foot">
          <button type="button" className="outline-button" onClick={onClose} disabled={busy}>닫기</button>
          <button type="button" className="spg-danger" onClick={() => void submit()} disabled={!ready || busy}>
            <Trash2 size={15} aria-hidden="true" /> {busy ? "지우는 중…" : "영구 삭제"}
          </button>
        </div>
      )}
    >
      {!view && !error && <div className="admin-loading inline"><div className="spinner" /><span>지울 기록을 세는 중…</span></div>}
      {error && <p className="spg-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>}
      {view && (
        <>
          <p className="spg-warn"><AlertTriangle size={16} aria-hidden="true" /><span><b>되돌릴 수 없어요.</b> 정산 기록·입금 기록·발급한 정산서·세금계산서 기록·정산서 발송내역까지 모두 지워요.</span></p>
          <section className="spg-section" aria-label="지우는 것">
            <h3>지우는 것 <b>{view.total.toLocaleString("ko-KR")}건</b></h3>
            {shown.length === 0 ? <p className="spg-none">지울 기록이 없어요. 이름만 영구 삭제 목록에 적어요.</p> : (
              <ul className="spg-list">
                {shown.map((item) => <li key={item.key}><span>{item.label}</span><b>{item.count.toLocaleString("ko-KR")}</b></li>)}
              </ul>
            )}
            {empty > 0 && shown.length > 0 && <p className="spg-none">그 밖 {empty}가지는 기록이 없어요.</p>}
          </section>
          <section className="spg-section is-keep" aria-label="남기는 것">
            <h3>남기는 것</h3>
            <ul className="spg-list">
              {view.keepItems.map((item) => <li key={item.key}><span>{item.label}</span><b>{item.count.toLocaleString("ko-KR")}</b></li>)}
            </ul>
          </section>
          <p className="spg-info"><ShieldCheck size={15} aria-hidden="true" /><span>주문 동기화가 이 이름으로 공급사를 다시 만들지 않고, 정산 표·오늘 지급할 것·정산 메일에도 다시 나오지 않아요. 같은 이름으로 공급사를 직접 다시 등록하면 다시 보여요. 홈택스·바로빌에 이미 발행한 세금계산서와 발주오라 매입처는 바뀌지 않아요.</span></p>
          <label className="spg-confirm">
            <span>확인을 위해 공급사 이름 <b>{view.name}</b>을(를) 그대로 입력해 주세요</span>
            <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={view.name} autoComplete="off" disabled={busy}
              onKeyDown={(event) => { if (event.key === "Enter") void submit(); }} aria-label="지울 공급사 이름" />
          </label>
        </>
      )}
    </AdminSheetModal>
  );
}
