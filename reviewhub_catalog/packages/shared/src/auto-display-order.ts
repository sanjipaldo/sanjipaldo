// 잘 팔리는 순 자동 진열(2026-11-30 관리자 요청 "DB센터에서 노출될 때 잘 판매되는 데이터를 가져올 수 있으니 잘 판매되는 순으로 진열 ·
// 농수산물을 우선으로 · 관리자 메인 상품 진열에서도 잘 나가는 순으로 자동 진열 버튼을 (분류) 순으로").
// 공개 단가표·카테고리 화면은 상품 진열순서(products.displayOrder) 그대로 보여 주므로, 진열순서를 다음 순서로 다시 매깁니다.
//   ① 분류(대표 카테고리) 순서 — 기본은 농산 → 수산(농수산물 먼저) → 나머지 카테고리 순서(국내 → 해외) → 📦 기타
//   ② 분류 안: (켜면) 판매중 먼저 · 품절·시즌종료는 뒤 → 기간 안 판매(주문 건수·판매 수량·판매 금액 중 고른 기준)가 많은 순
//      → 판매가 없는 상품은 지금 진열순서 그대로
//   ③ 옵션 묶음(저장한 묶음 + 자동 묶음)은 공개 단가표에서 카드 하나라 묶음 상품의 판매를 더해 한 덩어리로 줄 세움
//   ④ 숨김(미노출) 상품은 맨 뒤(지금 순서 그대로)
// 서버(apps/server/services/auto-display-order.ts)가 판매 수를 세어 넘기고, 이 파일은 계산만 합니다(테스트하기 쉽게).
import { isReservedCategoryName } from "./category-tree";
import { plainCategoryName, seasonApplies, supplyStatus } from "./supply-status";

export type AutoOrderMetric = "orders" | "quantity" | "amount";
export const AUTO_ORDER_METRICS: AutoOrderMetric[] = ["orders", "quantity", "amount"];
export const AUTO_ORDER_METRIC_LABELS: Record<AutoOrderMetric, string> = { orders: "주문 건수", quantity: "판매 수량", amount: "판매 금액" };
export const AUTO_ORDER_PERIODS = [7, 30, 90] as const;

export type AutoOrderSettings = {
  periodDays: number;
  metric: AutoOrderMetric;
  /** 분류(1차 카테고리 id) 순서. 비어 있거나 빠진 카테고리는 기본 순서(defaultCategoryOrder)로 뒤에 붙음 */
  categoryOrder: string[];
  /** 품절·시즌종료 상품은 분류 안에서 뒤로 */
  unavailableLast: boolean;
  /** 주문 동기화(판매 불러오기)가 끝날 때마다 이 설정으로 다시 진열 */
  autoAfterSync: boolean;
};

export const DEFAULT_AUTO_ORDER_SETTINGS: AutoOrderSettings = { periodDays: 30, metric: "orders", categoryOrder: [], unavailableLast: true, autoAfterSync: false };

export function normalizeAutoOrderSettings(raw: unknown, base: AutoOrderSettings = DEFAULT_AUTO_ORDER_SETTINGS): AutoOrderSettings {
  const record = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const period = Number(record.periodDays);
  const metric = typeof record.metric === "string" && (AUTO_ORDER_METRICS as string[]).includes(record.metric) ? record.metric as AutoOrderMetric : base.metric;
  const order = Array.isArray(record.categoryOrder)
    ? [...new Set(record.categoryOrder.filter((id): id is string => typeof id === "string" && id.trim().length > 0 && id.length <= 80).map((id) => id.trim()))].slice(0, 100)
    : base.categoryOrder;
  return {
    periodDays: (AUTO_ORDER_PERIODS as readonly number[]).includes(period) ? period : base.periodDays,
    metric,
    categoryOrder: order,
    unavailableLast: typeof record.unavailableLast === "boolean" ? record.unavailableLast : base.unavailableLast,
    autoAfterSync: typeof record.autoAfterSync === "boolean" ? record.autoAfterSync : base.autoAfterSync
  };
}

export type AutoOrderCategory = { id: string; name: string; shippingType: string; sortOrder: number; isActive?: boolean };

// 농수산물 먼저(이모지를 뺀 이름이 이 이름으로 시작하는 카테고리, 이 순서대로)
export const PRODUCE_FIRST_NAMES = ["농산", "수산"];

function produceRank(name: string) {
  const plain = plainCategoryName(name);
  const index = PRODUCE_FIRST_NAMES.findIndex((prefix) => plain.startsWith(prefix));
  return index < 0 ? PRODUCE_FIRST_NAMES.length : index;
}

/** 기본 분류 순서: 농산 → 수산 → (국내 → 해외, 카테고리 순서) → 📦 기타·미분류 */
export function defaultCategoryOrder(categories: AutoOrderCategory[]): string[] {
  return categories
    .filter((category) => category.isActive !== false)
    .map((category, index) => ({ category, index }))
    .sort((first, second) => {
      const a = first.category;
      const b = second.category;
      return Number(isReservedCategoryName(a.name)) - Number(isReservedCategoryName(b.name))
        || produceRank(a.name) - produceRank(b.name)
        || (a.shippingType === b.shippingType ? 0 : a.shippingType === "domestic" ? -1 : b.shippingType === "domestic" ? 1 : a.shippingType.localeCompare(b.shippingType))
        || a.sortOrder - b.sortOrder
        || first.index - second.index;
    })
    .map(({ category }) => category.id);
}

/** 저장한 분류 순서(있는 카테고리만) + 빠진 카테고리는 기본 순서로 뒤에 */
export function resolveCategoryOrder(categories: AutoOrderCategory[], saved: string[]): string[] {
  const defaults = defaultCategoryOrder(categories);
  const known = new Set(defaults);
  const head = saved.filter((id) => known.has(id));
  const seen = new Set(head);
  return [...head, ...defaults.filter((id) => !seen.has(id))];
}

export type AutoOrderProduct = {
  id: string;
  name: string;
  productCode?: string | null;
  imageUrl?: string | null;
  categoryId: string | null;
  isVisible: boolean;
  isSoldOut: boolean;
  isSeasonEnded?: boolean;
  isAlwaysOnSale?: boolean;
  saleStartMonth: number | null;
  saleEndMonth: number | null;
  options?: Array<{ isSoldOut: boolean }>;
  displayOrder: number | null;
};
export type AutoOrderStat = { orders: number; quantity: number; amount: number; sellers: number };
export type AutoOrderGroup = { id: string; productIds: string[]; categoryId?: string | null };

export const EMPTY_AUTO_ORDER_STAT: AutoOrderStat = { orders: 0, quantity: 0, amount: 0, sellers: 0 };

export type AutoOrderTopItem = {
  productId: string;
  name: string;
  productCode: string | null;
  imageUrl: string | null;
  groupSize: number;
  available: boolean;
  stat: AutoOrderStat;
  /** 공개 상품(노출) 안에서 지금 몇 번째 → 바뀐 뒤 몇 번째(1부터) */
  from: number;
  to: number;
};
export type AutoOrderCategorySummary = {
  id: string | null;
  name: string;
  products: number;
  selling: number;
  unavailable: number;
  top: AutoOrderTopItem[];
};
export type AutoOrderPlan = {
  /** 바뀐 뒤 순서(노출 상품 → 숨김 상품) */
  order: string[];
  /** 진열순서가 바뀌는 상품만 */
  changes: Array<{ id: string; displayOrder: number }>;
  categories: AutoOrderCategorySummary[];
  visible: number;
  hidden: number;
  selling: number;
  unavailable: number;
  changed: number;
};

type Unit = {
  ids: string[];
  categoryId: string | null;
  available: boolean;
  stat: AutoOrderStat;
  position: number;
  lead: AutoOrderProduct;
};

function addStat(target: AutoOrderStat, value: AutoOrderStat | undefined) {
  if (!value) return target;
  return { orders: target.orders + value.orders, quantity: target.quantity + value.quantity, amount: target.amount + value.amount, sellers: target.sellers + value.sellers };
}

function metricValue(stat: AutoOrderStat, metric: AutoOrderMetric) {
  return metric === "orders" ? stat.orders : metric === "quantity" ? stat.quantity : stat.amount;
}

function statOf(stats: Map<string, AutoOrderStat> | Record<string, AutoOrderStat>, id: string): AutoOrderStat | undefined {
  return stats instanceof Map ? stats.get(id) : stats[id];
}

/**
 * products: 지운 상품을 뺀 모든 상품을 **지금 진열순서대로**(서버 쿼리 순서 = displayOrder → 최근 수정) 넘깁니다.
 * groups: 공개 단가표 묶음(저장한 묶음 + 자동 묶음, 노출 상품만). month: 한국 기준 이번 달(시즌종료 판단).
 */
export function planAutoDisplayOrder(input: {
  products: AutoOrderProduct[];
  categories: AutoOrderCategory[];
  stats: Map<string, AutoOrderStat> | Record<string, AutoOrderStat>;
  groups: AutoOrderGroup[];
  settings: AutoOrderSettings;
  month: number;
  topPerCategory?: number;
}): AutoOrderPlan {
  const { products, categories, stats, groups, settings, month } = input;
  const topLimit = input.topPerCategory ?? 5;
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const order = resolveCategoryOrder(categories, settings.categoryOrder);
  const categoryRank = new Map(order.map((id, index) => [id, index]));
  const position = new Map(products.map((product, index) => [product.id, index]));
  const visible = products.filter((product) => product.isVisible);
  const hidden = products.filter((product) => !product.isVisible);
  const visibleById = new Map(visible.map((product) => [product.id, product]));
  const available = (product: AutoOrderProduct) => {
    const category = product.categoryId ? categoryById.get(product.categoryId) : undefined;
    return supplyStatus(product, seasonApplies(product, category?.name ?? null), month) === "on_sale";
  };

  // 묶음(노출 상품 2개 이상이 남은 것만 한 덩어리, 한 상품은 첫 묶음에만)
  const units: Unit[] = [];
  const grouped = new Set<string>();
  for (const group of groups) {
    const members = group.productIds.filter((id) => visibleById.has(id) && !grouped.has(id));
    if (members.length === 0) continue;
    members.forEach((id) => grouped.add(id));
    const sorted = [...members].sort((first, second) => (position.get(first) ?? 0) - (position.get(second) ?? 0));
    const lead = visibleById.get(sorted[0])!;
    const groupCategory = group.categoryId && categoryRank.has(group.categoryId) ? group.categoryId : lead.categoryId;
    const memberStats = new Map(sorted.map((id) => [id, statOf(stats, id) ?? EMPTY_AUTO_ORDER_STAT]));
    // 묶음 안 순서: 잘 팔리는 옵션 먼저(같으면 지금 순서) — 공개 화면 옵션 순서와는 상관없고 관리자 진열순서 목록에서만 보임
    const ids = [...sorted].sort((first, second) => metricValue(memberStats.get(second)!, settings.metric) - metricValue(memberStats.get(first)!, settings.metric) || (position.get(first) ?? 0) - (position.get(second) ?? 0));
    units.push({
      ids,
      categoryId: groupCategory,
      available: ids.some((id) => available(visibleById.get(id)!)),
      stat: ids.reduce((total, id) => addStat(total, memberStats.get(id)), EMPTY_AUTO_ORDER_STAT),
      position: position.get(sorted[0]) ?? 0,
      lead: visibleById.get(ids[0])!
    });
  }
  for (const product of visible) {
    if (grouped.has(product.id)) continue;
    units.push({ ids: [product.id], categoryId: product.categoryId, available: available(product), stat: statOf(stats, product.id) ?? EMPTY_AUTO_ORDER_STAT, position: position.get(product.id) ?? 0, lead: product });
  }

  const rankOf = (unit: Unit) => (unit.categoryId !== null && categoryRank.has(unit.categoryId) ? categoryRank.get(unit.categoryId)! : order.length);
  units.sort((first, second) => (
    rankOf(first) - rankOf(second)
    || (settings.unavailableLast ? Number(second.available) - Number(first.available) : 0)
    || metricValue(second.stat, settings.metric) - metricValue(first.stat, settings.metric)
    || second.stat.orders - first.stat.orders
    || second.stat.quantity - first.stat.quantity
    || second.stat.amount - first.stat.amount
    || second.stat.sellers - first.stat.sellers
    || first.position - second.position
  ));

  const visibleOrder = units.flatMap((unit) => unit.ids);
  const nextOrder = [...visibleOrder, ...hidden.map((product) => product.id)];
  const beforeVisible = new Map(visible.map((product, index) => [product.id, index + 1]));
  const afterVisible = new Map(visibleOrder.map((id, index) => [id, index + 1]));
  const byId = new Map(products.map((product) => [product.id, product]));
  const changes: Array<{ id: string; displayOrder: number }> = [];
  nextOrder.forEach((id, index) => {
    const displayOrder = (index + 1) * 10;
    if (byId.get(id)?.displayOrder !== displayOrder) changes.push({ id, displayOrder });
  });

  // 분류별 요약(분류 순서대로, 상품이 있는 분류만)
  const summaries = new Map<string, AutoOrderCategorySummary>();
  for (const unit of units) {
    const key = unit.categoryId !== null && categoryRank.has(unit.categoryId) ? unit.categoryId : "";
    const category = key ? categoryById.get(key) : undefined;
    const summary = summaries.get(key) ?? { id: key || null, name: category?.name ?? "카테고리 없음", products: 0, selling: 0, unavailable: 0, top: [] };
    summary.products += unit.ids.length;
    if (metricValue(unit.stat, settings.metric) > 0) summary.selling += unit.ids.length;
    if (!unit.available) summary.unavailable += unit.ids.length;
    if (summary.top.length < topLimit) {
      summary.top.push({
        productId: unit.lead.id,
        name: unit.lead.name,
        productCode: unit.lead.productCode ?? null,
        imageUrl: unit.lead.imageUrl ?? null,
        groupSize: unit.ids.length,
        available: unit.available,
        stat: unit.stat,
        from: Math.min(...unit.ids.map((id) => beforeVisible.get(id) ?? 0)),
        to: Math.min(...unit.ids.map((id) => afterVisible.get(id) ?? 0))
      });
    }
    summaries.set(key, summary);
  }

  const selling = units.filter((unit) => metricValue(unit.stat, settings.metric) > 0).reduce((total, unit) => total + unit.ids.length, 0);
  const unavailable = units.filter((unit) => !unit.available).reduce((total, unit) => total + unit.ids.length, 0);
  return {
    order: nextOrder,
    changes,
    categories: [...summaries.values()],
    visible: visible.length,
    hidden: hidden.length,
    selling,
    unavailable,
    changed: changes.length
  };
}
