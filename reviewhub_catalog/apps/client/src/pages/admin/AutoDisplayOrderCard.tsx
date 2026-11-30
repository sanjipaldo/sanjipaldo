// '잘 팔리는 순으로 자동 진열' 칸(2026-11-30 관리자 요청 "잘 판매되는 순으로 진열 · 농수산물 우선 · 관리자 진열에서 잘 나가는 순 자동 진열 버튼을 분류 순으로").
// 상품 진열순서 설정 화면 맨 위. 주문 동기화로 가져온 발주오라 주문을 세어(서버 GET /api/catalog/admin/products/display-order/auto, 바꾸지 않음)
// 분류 순서 → 분류 안 잘 팔리는 순으로 바뀔 모습을 먼저 보여 주고, '이 순서로 진열하기'(POST)를 눌러야 진열순서가 바뀝니다.
// '주문 동기화가 끝날 때마다 자동으로 다시 진열'(PUT …/auto/settings)을 켜 두면 주문 동기화 뒤 서버가 같은 설정으로 다시 진열합니다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Boxes, Loader2, RotateCcw, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api";
import "./auto-display-order.css";

type Metric = "orders" | "quantity" | "amount";
type Settings = { periodDays: number; metric: Metric; categoryOrder: string[]; unavailableLast: boolean; autoAfterSync: boolean };
type Stat = { orders: number; quantity: number; amount: number; sellers: number };
type TopItem = { productId: string; name: string; productCode: string | null; imageUrl: string | null; groupSize: number; available: boolean; stat: Stat; from: number; to: number };
type CategorySummary = { id: string | null; name: string; products: number; selling: number; unavailable: number; top: TopItem[] };
type Last = { at: string; by: string | null; trigger: "admin" | "sync"; changed: number; visible: number; selling: number; from: string; to: string; periodDays: number; metric: Metric };
export type AutoDisplayOrderView = {
  saved: Settings;
  settings: Settings;
  period: { from: string; to: string };
  sales: { earliest: string | null; latest: string | null; lines: number; syncedAt: string | null };
  categories: Array<{ id: string; name: string; shippingType: string }>;
  defaultCategoryOrder: string[];
  plan: { visible: number; hidden: number; selling: number; unavailable: number; changed: number; categories: CategorySummary[] };
  last: Last | null;
};

const PERIODS = [7, 30, 90];
const METRICS: Array<{ value: Metric; label: string }> = [
  { value: "orders", label: "주문 건수" },
  { value: "quantity", label: "판매 수량" },
  { value: "amount", label: "판매 금액" }
];
const METRIC_LABEL: Record<Metric, string> = { orders: "주문 건수", quantity: "판매 수량", amount: "판매 금액" };

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
  if (!response.ok || !payload?.ok) throw new Error(payload?.error?.message || "요청을 처리하지 못했습니다.");
  return payload.data as T;
}

function dayText(key: string | null) {
  if (!key) return "";
  const [, month, day] = key.split("-").map(Number);
  return `${month}월 ${day}일`;
}

function timeText(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value.includes("T") || value.endsWith("Z") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" }).format(date);
}

function statText(stat: Stat) {
  if (stat.orders === 0 && stat.quantity === 0) return "판매 없음";
  return `주문 ${stat.orders.toLocaleString("ko-KR")}건 · ${stat.quantity.toLocaleString("ko-KR")}개 · ${stat.amount.toLocaleString("ko-KR")}원`;
}

function sameOrder(first: string[], second: string[]) {
  return first.length === second.length && first.every((id, index) => second[index] === id);
}

function queryOf(settings: Settings) {
  const params = new URLSearchParams({
    periodDays: String(settings.periodDays),
    metric: settings.metric,
    unavailableLast: settings.unavailableLast ? "1" : "0",
    categoryOrder: settings.categoryOrder.join(",")
  });
  return params.toString();
}

export function AutoDisplayOrderCard({ onApplied }: { onApplied?: () => void | Promise<void> }) {
  const [view, setView] = useState<AutoDisplayOrderView | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [savingAuto, setSavingAuto] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async (settings: Settings | null) => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const path = settings ? `/catalog/admin/products/display-order/auto?${queryOf(settings)}` : "/catalog/admin/products/display-order/auto";
      const next = await readData<AutoDisplayOrderView>(await apiFetch(path, { silent: true }));
      if (id !== requestId.current) return;
      if (!next?.plan || !Array.isArray(next.categories) || !next.saved) throw new Error("자동 진열 미리보기를 불러오지 못했습니다.");
      setView(next);
      setError("");
      if (!settings) setDraft({ ...next.saved, categoryOrder: next.categories.map((category) => category.id) });
    } catch (loadError) {
      if (id === requestId.current) setError(loadError instanceof Error ? loadError.message : "자동 진열 미리보기를 불러오지 못했습니다.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(null);
  }, [load]);

  // 설정을 바꾸면 0.3초 뒤 미리보기를 다시 계산(서버는 바꾸지 않음)
  const draftKey = draft ? queryOf(draft) : "";
  const firstDraft = useRef(true);
  useEffect(() => {
    if (!draft) return;
    if (firstDraft.current) {
      firstDraft.current = false;
      return;
    }
    const timer = window.setTimeout(() => void load(draft), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const categoryName = useMemo(() => new Map((view?.categories ?? []).map((category) => [category.id, category])), [view?.categories]);

  const update = (patch: Partial<Settings>) => setDraft((current) => (current ? { ...current, ...patch } : current));

  const moveCategory = (index: number, direction: -1 | 1) => {
    if (!draft) return;
    const target = index + direction;
    if (target < 0 || target >= draft.categoryOrder.length) return;
    const next = [...draft.categoryOrder];
    [next[index], next[target]] = [next[target], next[index]];
    update({ categoryOrder: next });
  };

  const resetCategories = () => {
    if (!view) return;
    const known = new Set(view.categories.map((category) => category.id));
    update({ categoryOrder: view.defaultCategoryOrder.filter((id) => known.has(id)) });
  };

  const toggleAuto = async (enabled: boolean) => {
    if (!draft) return;
    setSavingAuto(true);
    try {
      const saved = await readData<{ settings: Settings }>(await apiFetch("/catalog/admin/products/display-order/auto/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, autoAfterSync: enabled })
      }));
      setDraft((current) => (current ? { ...current, autoAfterSync: saved.settings.autoAfterSync } : current));
      setView((current) => (current ? { ...current, saved: saved.settings } : current));
      toast.success(enabled ? "주문 동기화가 끝날 때마다 잘 팔리는 순으로 다시 진열해요." : "자동 진열을 껐어요. 진열순서는 직접 정한 순서 그대로예요.");
    } catch (saveError) {
      toast.error(saveError instanceof Error ? saveError.message : "자동 진열 설정을 저장하지 못했습니다.");
    } finally {
      setSavingAuto(false);
    }
  };

  const apply = async () => {
    if (!draft || !view) return;
    const ok = window.confirm(`잘 팔리는 순으로 진열할까요?\n\n· 기간: 최근 ${draft.periodDays}일 · 기준: ${METRIC_LABEL[draft.metric]}\n· 분류 순서: ${draft.categoryOrder.slice(0, 4).map((id) => categoryName.get(id)?.name ?? "").filter(Boolean).join(" → ")}${draft.categoryOrder.length > 4 ? " → …" : ""}\n· 상품 ${view.plan.changed.toLocaleString("ko-KR")}개의 진열순서가 바뀌고, 전체 단가표와 카테고리 화면에 바로 같은 순서로 보여요.`);
    if (!ok) return;
    setApplying(true);
    try {
      const result = await readData<{ last: Last; settings: Settings }>(await apiFetch("/catalog/admin/products/display-order/auto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft)
      }));
      toast.success(result.last.changed > 0 ? `상품 ${result.last.changed.toLocaleString("ko-KR")}개의 진열순서를 잘 팔리는 순으로 바꿨어요.` : "이미 잘 팔리는 순서예요.");
      await load(draft);
      await onApplied?.();
    } catch (applyError) {
      toast.error(applyError instanceof Error ? applyError.message : "자동 진열을 하지 못했습니다.");
    } finally {
      setApplying(false);
    }
  };

  if (!view || !draft) {
    return (
      <section className="admin-card ado-card" aria-busy={!error}>
        <div className="ado-head"><span className="ado-icon"><TrendingUp size={19} /></span><div><h2>잘 팔리는 순으로 자동 진열</h2><p>{error || "판매 자료를 세는 중…"}</p></div></div>
        {error && <button type="button" className="ado-secondary" onClick={() => void load(null)}>다시 불러오기</button>}
      </section>
    );
  }

  const noSales = view.sales.lines === 0;
  const changedSettings = !sameOrder(draft.categoryOrder, view.categories.map((category) => category.id)) || draft.periodDays !== view.saved.periodDays || draft.metric !== view.saved.metric || draft.unavailableLast !== view.saved.unavailableLast;

  return (
    <section className="admin-card ado-card" aria-label="잘 팔리는 순으로 자동 진열">
      <div className="ado-head">
        <span className="ado-icon"><TrendingUp size={19} /></span>
        <div>
          <h2>잘 팔리는 순으로 자동 진열</h2>
          <p>주문 동기화로 가져온 발주오라 주문을 세어 <b>분류 순서대로</b>, 분류 안에서는 <b>잘 팔리는 상품부터</b> 진열해요. 전체 단가표와 카테고리 화면에 같은 순서로 보여요.</p>
        </div>
      </div>

      {noSales
        ? <p className="ado-data is-warn">아직 판매 자료가 없어요. 운영 홈 '주문 동기화'를 먼저 해 주세요. 지금 진열하면 분류 순서대로만 줄 세워요.</p>
        : <p className="ado-data">판매 자료 {dayText(view.sales.earliest)} ~ {dayText(view.sales.latest)}{view.sales.syncedAt ? ` · 마지막 주문 동기화 ${timeText(view.sales.syncedAt)}` : ""} · 이번 계산 {dayText(view.period.from)} ~ {dayText(view.period.to)}</p>}

      <div className="ado-controls">
        <div className="ado-field">
          <span>기간</span>
          <div className="ado-seg" role="group" aria-label="판매 기간">
            {PERIODS.map((days) => <button type="button" key={days} className={draft.periodDays === days ? "is-active" : ""} aria-pressed={draft.periodDays === days} onClick={() => update({ periodDays: days })}>최근 {days}일</button>)}
          </div>
        </div>
        <div className="ado-field">
          <span>기준</span>
          <div className="ado-seg" role="group" aria-label="잘 팔리는 기준">
            {METRICS.map((metric) => <button type="button" key={metric.value} className={draft.metric === metric.value ? "is-active" : ""} aria-pressed={draft.metric === metric.value} onClick={() => update({ metric: metric.value })}>{metric.label}</button>)}
          </div>
        </div>
        <label className="ado-check">
          <input type="checkbox" checked={draft.unavailableLast} onChange={(event) => update({ unavailableLast: event.target.checked })} />
          품절·시즌종료 상품은 분류 맨 뒤로
        </label>
      </div>

      <div className="ado-body">
        <div className="ado-cats">
          <div className="ado-cats-head">
            <strong>분류 순서</strong>
            <button type="button" className="ado-link" onClick={resetCategories}><RotateCcw size={13} /> 농수산물 먼저(기본)</button>
          </div>
          <ol className="ado-cat-list">
            {draft.categoryOrder.map((id, index) => {
              const category = categoryName.get(id);
              if (!category) return null;
              return (
                <li key={id}>
                  <b>{index + 1}</b>
                  <span className="ado-cat-name">{category.name}</span>
                  <em>{category.shippingType === "overseas" ? "해외" : "국내"}</em>
                  <button type="button" onClick={() => moveCategory(index, -1)} disabled={index === 0} aria-label={`${category.name} 위로`}><ArrowUp size={14} /></button>
                  <button type="button" onClick={() => moveCategory(index, 1)} disabled={index === draft.categoryOrder.length - 1} aria-label={`${category.name} 아래로`}><ArrowDown size={14} /></button>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="ado-preview" aria-live="polite">
          <div className="ado-preview-head">
            <strong>미리보기 {loading && <Loader2 size={14} className="ado-spin" aria-label="계산 중" />}</strong>
            <span>노출 상품 {view.plan.visible.toLocaleString("ko-KR")}개 · 판매 있는 상품 {view.plan.selling.toLocaleString("ko-KR")}개 · 순서가 바뀌는 상품 <b>{view.plan.changed.toLocaleString("ko-KR")}개</b>{view.plan.hidden > 0 ? ` · 숨김 ${view.plan.hidden.toLocaleString("ko-KR")}개는 맨 뒤` : ""}</span>
          </div>
          <div className="ado-preview-grid">
            {view.plan.categories.map((summary, index) => (
              <article key={summary.id ?? "none"} className="ado-preview-cat">
                <header>
                  <b>{index + 1}</b>
                  <strong>{summary.name}</strong>
                  <small>상품 {summary.products.toLocaleString("ko-KR")} · 판매 {summary.selling.toLocaleString("ko-KR")}{summary.unavailable > 0 ? ` · 품절·시즌종료 ${summary.unavailable.toLocaleString("ko-KR")}` : ""}</small>
                </header>
                <ol>
                  {summary.top.map((item) => (
                    <li key={item.productId} className={item.available ? "" : "is-unavailable"}>
                      <span className="ado-rank">{item.to}</span>
                      {item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span className="ado-thumb"><Boxes size={14} /></span>}
                      <div>
                        <strong>{item.name}</strong>
                        <small>{statText(item.stat)}{item.groupSize > 1 ? ` · 옵션 ${item.groupSize}개` : ""}{!item.available ? " · 품절·시즌종료" : ""}</small>
                        {item.from !== item.to && <small className="ado-move">지금 {item.from.toLocaleString("ko-KR")}번째 → {item.to.toLocaleString("ko-KR")}번째</small>}
                      </div>
                    </li>
                  ))}
                </ol>
              </article>
            ))}
          </div>
        </div>
      </div>

      <div className="ado-actions">
        <label className="ado-switch">
          <input type="checkbox" role="switch" checked={draft.autoAfterSync} disabled={savingAuto} onChange={(event) => void toggleAuto(event.target.checked)} />
          <span>주문 동기화가 끝날 때마다 자동으로 다시 진열</span>
        </label>
        <button type="button" className="primary-action ado-apply" onClick={() => void apply()} disabled={applying || loading}>
          {applying ? <><Loader2 size={16} className="ado-spin" /> 진열하는 중…</> : <><TrendingUp size={16} /> 이 순서로 진열하기</>}
        </button>
      </div>
      <p className="ado-note">{draft.autoAfterSync ? "자동 진열이 켜져 있어요. 직접 바꾼 순서는 다음 주문 동기화 때 다시 잘 팔리는 순으로 바뀌어요." : "자동 진열은 꺼져 있어요. 버튼을 누를 때만 진열순서가 바뀌어요."}{changedSettings ? " 바꾼 설정은 '이 순서로 진열하기'를 누르면 저장돼요." : ""}</p>
      {view.last && (
        <p className="ado-last">마지막 자동 진열 {timeText(view.last.at)} · {view.last.trigger === "sync" ? "주문 동기화 뒤 자동" : `관리자${view.last.by ? `(${view.last.by})` : ""}`} · 최근 {view.last.periodDays}일 {METRIC_LABEL[view.last.metric]} · 순서 바뀐 상품 {view.last.changed.toLocaleString("ko-KR")}개</p>
      )}
    </section>
  );
}
