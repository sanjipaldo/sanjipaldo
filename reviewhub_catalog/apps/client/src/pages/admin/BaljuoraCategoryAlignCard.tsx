// '발주오라 카테고리와 똑같이 맞추기' 칸(2026-11-30 관리자 요청 "DB센터 카테고리를 발주오라와 똑같이 — 브랜드별까지, 상품도 브랜드별로
// 들어가는 것까지 똑같이. 한 상품이 두 카테고리에 있을 수 있으니 여러 카테고리에 넣되 전체 상품에서는 하나로").
// 마지막 비교 때 읽은 발주오라 카테고리 트리와 상품 카테고리를 기준으로 무엇이 바뀌는지 먼저 보여 주고(GET /api/baljuora/admin/categories/align),
// 관리자가 확인하면 끝날 때까지 맞춥니다(POST …/align/run 되풀이). 발주오라는 바꾸지 않습니다. 상품 카테고리 화면·동기화 화면에 함께 둡니다.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, FolderTree, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import "./baljuora-category-align.css";

type AlignTotals = { createdCategories: number; renamed: number; moved: number; products: number; linksChanged: number; primaryMoved: number; failed: number };
type AlignFailure = { kind: "category" | "product"; id: string; name: string; error: string };
export type CategoryAlignPreview = {
  ready: boolean;
  compared: boolean;
  lastCompareAt: string | null;
  baljuoraCategoryCount: number;
  tree: {
    creates: Array<{ path: string; depth: number; shippingType: string | null }>;
    renames: Array<{ from: string; to: string; depth: number }>;
    moves: Array<{ name: string; fromPath: string; toPath: string }>;
    reorders?: Array<{ name: string; depth: number; from: number; to: number }>;
    doogoOnly: string[];
    notes: Array<{ path: string; reason: string }>;
  };
  products: {
    linked: number;
    known: number;
    change: number;
    linksChange: number;
    primaryMove: number;
    brandOnly: number;
    shippingKept: number;
    multi: number;
    emptyInBaljuora: number;
    unknownIds: number;
    samples: Array<{ id: string; name: string; from: string[]; to: string[]; primaryFrom: string | null; primaryTo: string | null }>;
  };
  pending: number;
  run: { startedAt: string; by: string; totals: AlignTotals; treeDone: boolean; busy: boolean } | null;
  last: { startedAt: string; finishedAt: string; by: string; totals: AlignTotals; failures: AlignFailure[]; doogoOnly: number } | null;
};

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
  if (!response.ok || !payload?.ok) throw new Error(payload?.error?.message || "요청을 처리하지 못했습니다.");
  return payload.data as T;
}

function timeText(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" }).format(date);
}

export function BaljuoraCategoryAlignCard({ onDone, compact = false, disabled = false }: { onDone?: () => void | Promise<void>; compact?: boolean; disabled?: boolean }) {
  const [preview, setPreview] = useState<CategoryAlignPreview | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<AlignTotals | null>(null);
  const cancelled = useRef(false);

  const load = useCallback(async () => {
    try {
      setError("");
      setPreview(await readData<CategoryAlignPreview>(await apiFetch("/baljuora/admin/categories/align", { silent: true })));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "발주오라 카테고리 비교를 불러오지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { cancelled.current = true; };
  }, [load]);

  const run = async () => {
    if (!preview || running) return;
    const lines = [
      "발주오라 카테고리와 똑같이 맞출까요? 발주오라는 바꾸지 않아요.",
      "",
      `· 새로 만들 카테고리 ${preview.tree.creates.length}개 · 이름 바꿀 카테고리 ${preview.tree.renames.length}개 · 옮길 카테고리 ${preview.tree.moves.length}개`,
      `· 카테고리가 바뀔 상품 ${preview.products.change.toLocaleString("ko-KR")}개(대표 카테고리 바뀜 ${preview.products.primaryMove.toLocaleString("ko-KR")}개)`,
      `· 여러 카테고리(예: 국내 건강식품 + 브랜드별)에 드는 상품 ${preview.products.multi.toLocaleString("ko-KR")}개`,
      "",
      "DB센터에만 있는 카테고리는 지우지 않아요. 공개 단가표 카테고리 버튼에도 바로 반영돼요."
    ];
    if (!window.confirm(lines.join("\n"))) return;
    setRunning(true);
    cancelled.current = false;
    try {
      for (let round = 0; round < 80 && !cancelled.current; round += 1) {
        const step = await readData<{ done: boolean; busy: boolean; preview: CategoryAlignPreview }>(await apiFetch("/baljuora/admin/categories/align/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }));
        setPreview(step.preview);
        setProgress(step.preview.run?.totals ?? step.preview.last?.totals ?? null);
        if (step.done) {
          const totals = step.preview.last?.totals;
          toast.success(totals
            ? `발주오라와 카테고리를 맞췄어요 · 새 카테고리 ${totals.createdCategories}개 · 상품 ${totals.linksChanged.toLocaleString("ko-KR")}개${totals.failed ? ` · 실패 ${totals.failed}건` : ""}`
            : "발주오라와 카테고리를 맞췄어요.");
          await onDone?.();
          break;
        }
        if (step.busy) await new Promise((resolve) => window.setTimeout(resolve, 3000));
      }
    } catch (runError) {
      toast.error(runError instanceof Error ? runError.message : "카테고리를 맞추지 못했습니다.");
      void load();
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const stop = async () => {
    cancelled.current = true;
    try {
      setPreview(await readData<CategoryAlignPreview>(await apiFetch("/baljuora/admin/categories/align/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })));
    } catch (stopError) {
      toast.error(stopError instanceof Error ? stopError.message : "멈추지 못했습니다.");
    }
  };

  const head = (
    <div className="bca-head">
      <span className="bca-icon"><FolderTree size={18} aria-hidden="true" /></span>
      <div>
        <h2>발주오라 카테고리와 똑같이 맞추기</h2>
        <p>마지막으로 읽은 발주오라 카테고리(브랜드별 포함 3단계)를 DB센터에 똑같이 만들고, 상품도 발주오라와 같은 카테고리에 넣어요. 한 상품이 여러 카테고리에 있어도 전체 상품에서는 한 번만 보여요. 발주오라는 바꾸지 않아요.</p>
      </div>
      <button type="button" className="bca-refresh" onClick={() => void load()} disabled={running} aria-label="다시 불러오기"><RefreshCw size={15} /></button>
    </div>
  );

  if (error) return <section className={`admin-card bca-card${compact ? " is-compact" : ""}`}>{head}<p className="bca-note is-error">{error}</p></section>;
  if (!preview) return <section className={`admin-card bca-card${compact ? " is-compact" : ""}`}>{head}<p className="bca-note"><Loader2 size={14} className="bca-spin" /> 발주오라 카테고리와 비교하는 중…</p></section>;

  if (!preview.ready) {
    return <section className={`admin-card bca-card${compact ? " is-compact" : ""}`}>{head}<p className="bca-note">운영 배포(DB 업데이트 040)가 끝나면 쓸 수 있어요.</p></section>;
  }
  if (!preview.compared) {
    return (
      <section className={`admin-card bca-card${compact ? " is-compact" : ""}`}>
        {head}
        <p className="bca-note">발주오라 카테고리를 아직 읽지 않았어요. <Link to="/admin/sync">발주오라 동기화</Link>에서 '발주오라 상품 불러오기(비교)'를 먼저 해 주세요.</p>
      </section>
    );
  }
  const { tree, products } = preview;
  const done = preview.pending === 0;
  const totals = progress;
  return (
    <section className={`admin-card bca-card${compact ? " is-compact" : ""}${done ? " is-done" : ""}`}>
      {head}
      <p className="bca-sub">마지막으로 읽은 발주오라: {timeText(preview.lastCompareAt) || "-"} · 발주오라 카테고리 {preview.baljuoraCategoryCount.toLocaleString("ko-KR")}개 · 연결 상품 {products.linked.toLocaleString("ko-KR")}개</p>
      {done ? (
        <p className="bca-ok"><CheckCircle2 size={16} aria-hidden="true" /> 발주오라와 카테고리가 같아요{preview.last ? ` · 마지막으로 맞춘 때 ${timeText(preview.last.finishedAt)}` : ""}</p>
      ) : (
        <ul className="bca-stats">
          <li><strong>{tree.creates.length.toLocaleString("ko-KR")}</strong><span>새로 만들 카테고리</span></li>
          <li><strong>{(tree.renames.length + tree.moves.length + (tree.reorders?.length ?? 0)).toLocaleString("ko-KR")}</strong><span>이름·자리·순서 맞출 카테고리</span></li>
          <li><strong>{products.change.toLocaleString("ko-KR")}</strong><span>카테고리가 바뀔 상품</span><small>대표 카테고리 바뀜 {products.primaryMove.toLocaleString("ko-KR")}</small></li>
          <li><strong>{products.multi.toLocaleString("ko-KR")}</strong><span>여러 카테고리 상품</span><small>예: 국내 건강식품 + 브랜드별</small></li>
        </ul>
      )}
      {(tree.creates.length > 0 || tree.renames.length > 0 || tree.moves.length > 0 || (tree.reorders?.length ?? 0) > 0 || products.samples.length > 0 || tree.doogoOnly.length > 0) && (
        <details className="bca-details">
          <summary>무엇이 바뀌는지 자세히 보기</summary>
          {tree.creates.length > 0 && (
            <div className="bca-block"><h3>새로 만들 카테고리 {tree.creates.length}개</h3><ul>{tree.creates.slice(0, 80).map((item) => <li key={item.path} style={{ paddingLeft: `${(item.depth - 1) * 14}px` }}>{item.path}{item.depth === 1 && item.shippingType ? <em>{item.shippingType === "overseas" ? "해외배송" : "국내배송"}</em> : null}</li>)}</ul>{tree.creates.length > 80 && <small>외 {tree.creates.length - 80}개</small>}</div>
          )}
          {tree.renames.length > 0 && (
            <div className="bca-block"><h3>발주오라 이름으로 바꿀 카테고리 {tree.renames.length}개</h3><ul>{tree.renames.map((item) => <li key={`${item.from}-${item.to}`}>{item.from} → <b>{item.to}</b></li>)}</ul></div>
          )}
          {(tree.reorders?.length ?? 0) > 0 && (
            <div className="bca-block"><h3>발주오라 순서로 맞출 카테고리 {tree.reorders!.length}개</h3><ul>{tree.reorders!.map((item) => <li key={`${item.name}-${item.to}`}>{item.name}</li>)}</ul></div>
          )}
          {tree.moves.length > 0 && (
            <div className="bca-block"><h3>발주오라 자리로 옮길 카테고리 {tree.moves.length}개</h3><ul>{tree.moves.map((item) => <li key={item.fromPath}>{item.fromPath} → <b>{item.toPath}</b></li>)}</ul></div>
          )}
          {products.samples.length > 0 && (
            <div className="bca-block">
              <h3>카테고리가 바뀔 상품(먼저 {products.samples.length}개)</h3>
              <ul className="bca-products">
                {products.samples.map((item) => (
                  <li key={item.id}>
                    <strong>{item.name}</strong>
                    <span>{item.from.join(", ")} → <b>{item.to.join(" · ")}</b></span>
                    {item.primaryFrom && item.primaryTo && <small>대표 카테고리 {item.primaryFrom} → {item.primaryTo}</small>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(products.brandOnly > 0 || products.shippingKept > 0 || products.unknownIds > 0) && (
            <div className="bca-block"><h3>대표 카테고리를 그대로 두는 상품</h3><ul>
              {products.brandOnly > 0 && <li>발주오라에서 브랜드별에만 있는 상품 {products.brandOnly}개 — 대표 카테고리는 지금 그대로, 브랜드 카테고리만 넣어요.</li>}
              {products.shippingKept > 0 && <li>발주오라 카테고리의 배송유형이 상품과 다른 상품 {products.shippingKept}개 — 대표 카테고리는 그대로.</li>}
              {products.unknownIds > 0 && <li>발주오라 트리에 없는 카테고리 {products.unknownIds}개는 빼고 맞춰요(발주오라 상품 불러오기를 다시 하면 읽어 와요).</li>}
            </ul></div>
          )}
          {tree.doogoOnly.length > 0 && (
            <div className="bca-block is-muted"><h3>DB센터에만 있는 카테고리 {tree.doogoOnly.length}개(지우지 않음)</h3><ul>{tree.doogoOnly.slice(0, 40).map((path) => <li key={path}>{path}</li>)}</ul><small>상품 동기화의 카테고리 맞추기로 발주오라에 보내거나, 필요 없으면 상품 카테고리에서 지우세요.</small></div>
          )}
        </details>
      )}
      {preview.last && preview.last.failures.length > 0 && (
        <div className="bca-failures"><strong>지난번에 맞추지 못한 것 {preview.last.totals.failed}건</strong><ul>{preview.last.failures.slice(0, 6).map((item) => <li key={`${item.kind}-${item.id}`}>{item.name}: {item.error}</li>)}</ul></div>
      )}
      <div className="bca-actions">
        {running ? (
          <>
            <span className="bca-progress"><Loader2 size={15} className="bca-spin" /> 맞추는 중…{totals ? ` 카테고리 ${totals.createdCategories}개 만듦 · 상품 ${totals.products.toLocaleString("ko-KR")}개 맞춤` : ""}</span>
            <button type="button" className="bca-secondary" onClick={() => void stop()}>멈추기</button>
          </>
        ) : (
          <>
            {!done && <button type="button" className="bca-primary" onClick={() => void run()} disabled={disabled}>{preview.run ? "이어서 맞추기" : "발주오라와 똑같이 맞추기"}</button>}
            {preview.run && !preview.run.busy && <button type="button" className="bca-secondary" onClick={() => void stop()}>처음부터 다시 계산</button>}
          </>
        )}
      </div>
    </section>
  );
}
