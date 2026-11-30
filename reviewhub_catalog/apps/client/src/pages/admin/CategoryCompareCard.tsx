// '발주오라와 카테고리 비교 · DB센터에만 있는 카테고리 지우기' 칸(2026-11-30 관리자 요청 "발주오라에는 기타 카테고리가 없다 — 국내배송 기타·
// 해외배송 기타를 DB센터에서 아예 삭제하고, 최종적으로 발주오라랑 카테고리가 동일한지 체크"). 상품 카테고리 화면 맨 위 맞추기 칸 아래.
// 보기(GET /api/catalog/admin/categories/cleanup)는 아무것도 바꾸지 않습니다. 지울 카테고리를 고르면 안 상품마다 옮길 곳을 제안하고
// (발주오라 카테고리 → 이름이 같은 상품 → 같은 공급사 상품 → 직접 고르기), '옮기고 지우기'를 눌러야 상품을 옮긴 뒤(60개씩) 빈 카테고리를 지웁니다.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes, CheckCircle2, GitCompareArrows, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import "./category-compare.css";

type Why = "baljuora" | "baljuoraBrand" | "sameName" | "sameSupplier" | "pick";
type CleanupProduct = { id: string; name: string; productCode: string | null; imageUrl: string | null; isVisible: boolean; shippingType: "domestic" | "overseas"; from: string; suggestion: { to: string | null; why: Why }; seasonRisk: boolean };
export type CategoryCleanupView = {
  ready: boolean;
  compare: {
    compared: boolean;
    lastCompareAt: string | null;
    baljuoraCategoryCount: number;
    doogo: { level1: number; level2: number; level3: number };
    doogoOnly: Array<{ id: string; path: string; level: number; reserved: boolean; shippingType: string | null; products: number }>;
    baljuoraOnly: string[];
    renames: Array<{ from: string; to: string }>;
    moves: Array<{ name: string; from: string; to: string }>;
    reorders?: Array<{ name: string; depth: number }>;
    productDiffs: number;
    same: boolean;
  };
  candidates: Array<{ id: string; name: string; shippingType: "domestic" | "overseas"; reserved: boolean; products: number }>;
  subcategories: Array<{ id: string; path: string; products: number }>;
  targets: Array<{ id: string; name: string; shippingType: "domestic" | "overseas"; seasonal: boolean }>;
  products: CleanupProduct[];
};

const WHY_LABEL: Record<Why, string> = {
  baljuora: "발주오라 카테고리",
  baljuoraBrand: "발주오라 브랜드별에만 있음",
  sameName: "이름이 같은 상품",
  sameSupplier: "같은 공급사 상품",
  pick: "직접 고르기"
};
const GROUPS: Array<{ key: "baljuora" | "similar" | "pick"; title: string; hint: string }> = [
  { key: "baljuora", title: "발주오라 카테고리로 옮겨요", hint: "발주오라에 들어 있는 카테고리 그대로" },
  { key: "similar", title: "비슷한 상품이 있는 카테고리로 옮겨요", hint: "이름이 같은 상품·같은 공급사 상품이 가장 많은 카테고리" },
  { key: "pick", title: "옮길 곳을 골라 주세요", hint: "발주오라 카테고리도 비슷한 상품도 없는 상품" }
];
const SHOW_STEP = 40;
const MOVE_CHUNK = 50;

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

function groupOf(why: Why): "baljuora" | "similar" | "pick" {
  if (why === "baljuora" || why === "baljuoraBrand") return "baljuora";
  if (why === "sameName" || why === "sameSupplier") return "similar";
  return "pick";
}

const shipLabel = (type: string | null) => (type === "overseas" ? "해외배송" : "국내배송");

export function CategoryCompareCard({ onDone }: { onDone?: () => void | Promise<void> }) {
  const [view, setView] = useState<CategoryCleanupView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [roots, setRoots] = useState<Set<string>>(new Set());
  const [subs, setSubs] = useState<Set<string>>(new Set());
  const [dest, setDest] = useState<Record<string, string>>({});
  const [keepOnSale, setKeepOnSale] = useState(true);
  const [shown, setShown] = useState<Record<string, number>>({});
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ moved: number; keptOnSale: number; failed: Array<{ id: string; name: string; error: string }>; deleted: string[]; blocked: Array<{ name: string; reason: string }> } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await readData<CategoryCleanupView>(await apiFetch("/catalog/admin/categories/cleanup", { silent: true }));
      if (!next?.compare || !Array.isArray(next.products) || !Array.isArray(next.candidates)) throw new Error("카테고리 비교를 불러오지 못했습니다.");
      setView(next);
      setError("");
      setRoots(new Set(next.candidates.filter((item) => item.reserved).map((item) => item.id)));
      setSubs(new Set());
      setDest(Object.fromEntries(next.products.map((product) => [product.id, product.suggestion.to ?? ""])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "카테고리 비교를 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const targetsByShip = useMemo(() => ({
    domestic: (view?.targets ?? []).filter((target) => target.shippingType === "domestic"),
    overseas: (view?.targets ?? []).filter((target) => target.shippingType === "overseas")
  }), [view?.targets]);
  const selectedProducts = useMemo(() => (view?.products ?? []).filter((product) => roots.has(product.from)), [view?.products, roots]);
  const missing = selectedProducts.filter((product) => !dest[product.id]);
  const grouped = useMemo(() => {
    const map: Record<"baljuora" | "similar" | "pick", CleanupProduct[]> = { baljuora: [], similar: [], pick: [] };
    for (const product of selectedProducts) map[groupOf(product.suggestion.why)].push(product);
    return map;
  }, [selectedProducts]);
  // 제안한 카테고리 그대로일 때 시즌 종료로 바뀔 수 있는 상품 수(직접 바꾼 곳은 서버가 옮길 때 같은 규칙으로 '상시 판매' 처리)
  const seasonRisks = selectedProducts.filter((product) => product.seasonRisk && dest[product.id] === product.suggestion.to).length;

  const toggle = (set: Set<string>, id: string, apply: (next: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    apply(next);
  };

  const bulkPick = (shippingType: "domestic" | "overseas", categoryId: string) => {
    if (!categoryId) return;
    setDest((current) => {
      const next = { ...current };
      for (const product of grouped.pick) if (product.shippingType === shippingType) next[product.id] = categoryId;
      return next;
    });
  };

  const run = async () => {
    if (!view) return;
    const rootIds = [...roots];
    const subIds = [...subs];
    if (rootIds.length === 0 && subIds.length === 0) return;
    if (missing.length > 0) {
      toast.error(`옮길 곳을 고르지 않은 상품이 ${missing.length}개 있어요.`);
      return;
    }
    const names = [
      ...view.candidates.filter((item) => roots.has(item.id)).map((item) => `${item.name}(${shipLabel(item.shippingType)})`),
      ...view.subcategories.filter((item) => subs.has(item.id)).map((item) => item.path)
    ];
    const ok = window.confirm(`상품 ${selectedProducts.length.toLocaleString("ko-KR")}개를 고른 카테고리로 옮기고, 아래 카테고리 ${names.length}개를 지울까요?\n\n${names.join("\n")}\n\n지운 카테고리는 되돌릴 수 없어요(상품은 지워지지 않고 옮긴 카테고리에 그대로 있어요).`);
    if (!ok) return;
    const moves = selectedProducts.map((product) => ({ productId: product.id, categoryId: dest[product.id] }));
    const totals = { moved: 0, keptOnSale: 0, failed: [] as Array<{ id: string; name: string; error: string }> };
    setRunning({ done: 0, total: moves.length });
    setResult(null);
    try {
      for (let start = 0; start < moves.length; start += MOVE_CHUNK) {
        const part = moves.slice(start, start + MOVE_CHUNK);
        const moved = await readData<{ moved: number; unchanged: number; keptOnSale: number; failed: Array<{ id: string; name: string; error: string }> }>(await apiFetch("/catalog/admin/categories/cleanup/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ moves: part, keepOnSale })
        }));
        totals.moved += moved.moved + moved.unchanged;
        totals.keptOnSale += moved.keptOnSale;
        totals.failed.push(...moved.failed);
        setRunning({ done: Math.min(moves.length, start + part.length), total: moves.length });
      }
      const finished = await readData<{ deleted: Array<{ id: string; name: string }>; subDeleted: Array<{ id: string; path: string }>; blocked: Array<{ id: string; name: string; reason: string }> }>(await apiFetch("/catalog/admin/categories/cleanup/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryIds: rootIds, subcategoryIds: subIds })
      }));
      const deleted = [...finished.deleted.map((item) => item.name), ...finished.subDeleted.map((item) => item.path)];
      setResult({ ...totals, deleted, blocked: finished.blocked.map((item) => ({ name: item.name, reason: item.reason })) });
      if (deleted.length > 0) toast.success(`카테고리 ${deleted.length}개를 지웠어요.`);
      if (finished.blocked.length > 0 || totals.failed.length > 0) toast.error("지우지 못한 카테고리나 옮기지 못한 상품이 있어요. 아래 내용을 확인해 주세요.");
      await load();
      await onDone?.();
    } catch (runError) {
      toast.error(runError instanceof Error ? runError.message : "카테고리를 정리하지 못했습니다.");
    } finally {
      setRunning(null);
    }
  };

  if (!view) {
    return (
      <section className="admin-card ccc-card" aria-busy={!error}>
        <div className="ccc-head"><span className="ccc-icon"><GitCompareArrows size={19} /></span><div><h2>발주오라와 카테고리 비교</h2><p>{error || "비교하는 중…"}</p></div></div>
        {error && <button type="button" className="ccc-secondary" onClick={() => void load()}>다시 불러오기</button>}
      </section>
    );
  }

  const { compare } = view;
  const reorders = compare.reorders ?? [];
  const diffCount = compare.doogoOnly.length + compare.baljuoraOnly.length + compare.renames.length + compare.moves.length + reorders.length + (compare.productDiffs > 0 ? 1 : 0);
  const selectedCount = roots.size + subs.size;

  return (
    <section className={`admin-card ccc-card${compare.same ? " is-same" : ""}`} aria-label="발주오라와 카테고리 비교">
      <div className="ccc-head">
        <span className="ccc-icon"><GitCompareArrows size={19} /></span>
        <div>
          <h2>발주오라와 카테고리 비교</h2>
          <p>마지막 '발주오라 상품 불러오기(비교)'{compare.lastCompareAt ? `(${timeText(compare.lastCompareAt)})` : ""}로 읽은 발주오라 카테고리와 DB센터 카테고리를 견줘요.</p>
        </div>
        <button type="button" className="ccc-refresh" onClick={() => void load()} disabled={loading || Boolean(running)} aria-label="다시 비교"><RefreshCw size={15} className={loading ? "ccc-spin" : ""} /></button>
      </div>

      {!compare.compared && <p className="ccc-note">발주오라 카테고리를 아직 읽지 않았어요. 발주오라 동기화 화면에서 '발주오라 상품 불러오기(비교)'를 먼저 해 주세요. 📦 기타는 지금도 지울 수 있어요.</p>}
      {compare.same
        ? <p className="ccc-ok"><CheckCircle2 size={17} /> DB센터와 발주오라 카테고리가 똑같아요 · 1차 {compare.doogo.level1} · 2차 {compare.doogo.level2} · 3차 {compare.doogo.level3}</p>
        : compare.compared && <p className="ccc-diff">다른 곳 {diffCount.toLocaleString("ko-KR")}곳 · DB센터 1차 {compare.doogo.level1} · 2차 {compare.doogo.level2} · 3차 {compare.doogo.level3} / 발주오라 카테고리 {compare.baljuoraCategoryCount}개</p>}

      {(compare.doogoOnly.length > 0 || compare.baljuoraOnly.length > 0 || compare.renames.length > 0 || compare.moves.length > 0 || reorders.length > 0 || compare.productDiffs > 0) && (
        <ul className="ccc-diffs">
          {compare.doogoOnly.length > 0 && (
            <li>
              <strong>DB센터에만 있어요 {compare.doogoOnly.length}</strong>
              <span>{compare.doogoOnly.map((item) => <em key={item.id} className={item.reserved ? "is-reserved" : ""}>{item.path}{item.level === 1 ? ` · ${shipLabel(item.shippingType)}` : ""} · 상품 {item.products.toLocaleString("ko-KR")}</em>)}</span>
            </li>
          )}
          {compare.baljuoraOnly.length > 0 && <li><strong>발주오라에만 있어요 {compare.baljuoraOnly.length}</strong><span>{compare.baljuoraOnly.slice(0, 20).map((path) => <em key={path}>{path}</em>)}</span><small>위 '발주오라와 똑같이 맞추기'로 DB센터에 만들어요.</small></li>}
          {compare.renames.length > 0 && <li><strong>이름이 달라요 {compare.renames.length}</strong><span>{compare.renames.slice(0, 20).map((item) => <em key={`${item.from}-${item.to}`}>{item.from} → {item.to}</em>)}</span><small>위 '발주오라와 똑같이 맞추기'로 맞춰요.</small></li>}
          {compare.moves.length > 0 && <li><strong>자리가 달라요 {compare.moves.length}</strong><span>{compare.moves.slice(0, 20).map((item) => <em key={item.name + item.to}>{item.from} → {item.to}</em>)}</span><small>위 '발주오라와 똑같이 맞추기'로 맞춰요.</small></li>}
          {reorders.length > 0 && <li><strong>순서가 달라요 {reorders.length}</strong><span>{reorders.slice(0, 20).map((item) => <em key={item.name}>{item.name}</em>)}</span><small>위 '발주오라와 똑같이 맞추기'로 발주오라 순서에 맞춰요.</small></li>}
          {compare.productDiffs > 0 && <li><strong>상품 카테고리가 달라요</strong><span><em>상품 {compare.productDiffs.toLocaleString("ko-KR")}개</em></span><small>위 '발주오라와 똑같이 맞추기'로 맞춰요.</small></li>}
        </ul>
      )}

      {(view.candidates.length > 0 || view.subcategories.length > 0) && (
        <div className="ccc-cleanup">
          <h3><Trash2 size={15} /> DB센터에만 있는 카테고리 지우기</h3>
          <p>발주오라에 없는 카테고리예요. 고른 카테고리 안 상품을 다른 카테고리로 옮긴 뒤 카테고리를 지워요. 상품은 지워지지 않아요.</p>
          <div className="ccc-pick-list">
            {view.candidates.map((item) => (
              <label key={item.id} className="ccc-pick">
                <input type="checkbox" checked={roots.has(item.id)} onChange={() => toggle(roots, item.id, setRoots)} disabled={Boolean(running)} />
                <span><b>{item.name}</b> · {shipLabel(item.shippingType)} · 상품 {item.products.toLocaleString("ko-KR")}개{item.reserved ? " · 분류 전 모음" : ""}</span>
              </label>
            ))}
            {view.subcategories.map((item) => (
              <label key={item.id} className="ccc-pick">
                <input type="checkbox" checked={subs.has(item.id)} onChange={() => toggle(subs, item.id, setSubs)} disabled={Boolean(running)} />
                <span><b>{item.path}</b> · 상품 {item.products.toLocaleString("ko-KR")}개 · 지우면 상품은 위 칸에 남아요</span>
              </label>
            ))}
          </div>

          {selectedProducts.length > 0 && (
            <div className="ccc-products">
              {GROUPS.map((group) => {
                const list = grouped[group.key];
                if (list.length === 0) return null;
                const limit = shown[group.key] ?? SHOW_STEP;
                const ships = [...new Set(list.map((product) => product.shippingType))];
                return (
                  <details key={group.key} className="ccc-group" open={group.key === "pick" || list.length <= 12}>
                    <summary><strong>{group.title} {list.length.toLocaleString("ko-KR")}</strong><small>{group.hint}</small></summary>
                    {group.key === "pick" && (
                      <div className="ccc-bulk">
                        {ships.map((ship) => (
                          <label key={ship}>
                            <span>{shipLabel(ship)} 상품 모두</span>
                            <select defaultValue="" onChange={(event) => bulkPick(ship, event.target.value)} aria-label={`${shipLabel(ship)} 상품 모두 옮길 카테고리`}>
                              <option value="">카테고리 고르기</option>
                              {targetsByShip[ship].map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}
                            </select>
                          </label>
                        ))}
                      </div>
                    )}
                    <ul>
                      {list.slice(0, limit).map((product) => (
                        <li key={product.id} className={dest[product.id] ? "" : "is-missing"}>
                          {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <span className="ccc-thumb"><Boxes size={14} /></span>}
                          <div className="ccc-product">
                            <strong>{product.name}</strong>
                            <small>{product.productCode || "상품코드 없음"}{product.isVisible ? "" : " · 숨김"} · {WHY_LABEL[product.suggestion.why]}{product.seasonRisk && dest[product.id] === product.suggestion.to ? " · 제철 카테고리라 판매기간이 없으면 시즌 종료로 보여요" : ""}</small>
                          </div>
                          <select value={dest[product.id] ?? ""} onChange={(event) => setDest((current) => ({ ...current, [product.id]: event.target.value }))} aria-label={`${product.name} 옮길 카테고리`} disabled={Boolean(running)}>
                            <option value="">카테고리 고르기</option>
                            {targetsByShip[product.shippingType].map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}
                          </select>
                        </li>
                      ))}
                    </ul>
                    {list.length > limit && <button type="button" className="ccc-more" onClick={() => setShown((current) => ({ ...current, [group.key]: limit + SHOW_STEP }))}>{(list.length - limit).toLocaleString("ko-KR")}개 더 보기</button>}
                  </details>
                );
              })}
              <label className="ccc-keep">
                <input type="checkbox" checked={keepOnSale} onChange={(event) => setKeepOnSale(event.target.checked)} />
                판매기간이 없는 판매중 상품을 제철 카테고리(농산·수산·축산·선물세트·식품)로 옮길 때는 '상시 판매'로 두기{seasonRisks > 0 ? ` (${seasonRisks}개)` : ""} — 지금처럼 판매중으로 보여요
              </label>
            </div>
          )}

          <div className="ccc-actions">
            {running
              ? <span className="ccc-progress"><Loader2 size={15} className="ccc-spin" /> 옮기는 중 {running.done.toLocaleString("ko-KR")} / {running.total.toLocaleString("ko-KR")}</span>
              : <button type="button" className="ccc-danger" onClick={() => void run()} disabled={selectedCount === 0 || missing.length > 0}>
                {selectedProducts.length > 0 ? `상품 ${selectedProducts.length.toLocaleString("ko-KR")}개 옮기고 카테고리 ${selectedCount}개 지우기` : `카테고리 ${selectedCount}개 지우기`}
              </button>}
            {missing.length > 0 && !running && <small className="ccc-warn">옮길 곳을 고르지 않은 상품 {missing.length.toLocaleString("ko-KR")}개</small>}
          </div>
        </div>
      )}

      {result && (
        <div className="ccc-result">
          {result.deleted.length > 0 && <p className="ccc-ok"><CheckCircle2 size={16} /> 지운 카테고리: {result.deleted.join(", ")}</p>}
          <p>옮긴 상품 {result.moved.toLocaleString("ko-KR")}개{result.keptOnSale > 0 ? ` · 상시 판매로 둔 상품 ${result.keptOnSale}개` : ""}</p>
          {result.failed.length > 0 && <ul className="ccc-fail">{result.failed.slice(0, 10).map((item) => <li key={item.id}>{item.name}: {item.error}</li>)}</ul>}
          {result.blocked.length > 0 && <ul className="ccc-fail">{result.blocked.map((item) => <li key={item.name}>{item.name}: {item.reason}</li>)}</ul>}
        </div>
      )}
    </section>
  );
}
