// 잘 팔리는 순 자동 진열(2026-11-30 관리자 요청 "잘 판매되는 순으로 진열 · 농수산물 우선 · 관리자 진열에서 잘 나가는 순 자동 진열 버튼을 분류 순으로").
// 주문 동기화로 가져온 발주오라 판매 줄(baljuora_sales_lines)을 상품별로 세어 공용 규칙(packages/shared/src/auto-display-order.ts)으로
// 진열순서(products.displayOrder)를 다시 매깁니다. 공개 단가표·카테고리 화면은 진열순서를 그대로 보여 줍니다.
// - 미리보기(GET)는 아무것도 바꾸지 않고, 관리자가 '이 순서로 진열하기'를 눌러야(POST) 바뀝니다.
// - '주문 동기화가 끝날 때마다 자동으로 다시 진열'을 켜 두면 판매를 끝까지 받은 뒤(finalizeSalesSync) 같은 설정으로 다시 진열합니다.
// - 설정·마지막 결과: baljuora_sync_store `display_order_auto` = { settings, last }
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "../_core/db";
import { baljuoraSalesLines, baljuoraSyncStore, categories, contentSettings, externalProductLinks, productOptions, products } from "../db/schema";
import { SALES_EXCLUDED_STATUSES } from "@repo/shared/baljuora-sales";
import { PRODUCT_GROUP_EXCLUSIONS_KEY, parseGroupExclusions } from "@repo/shared/product-groups";
import { seoulDateKey } from "@repo/shared/supplier-portal";
import {
  defaultCategoryOrder,
  normalizeAutoOrderSettings,
  planAutoDisplayOrder,
  resolveCategoryOrder,
  type AutoOrderGroup,
  type AutoOrderPlan,
  type AutoOrderSettings,
  type AutoOrderStat
} from "@repo/shared/auto-display-order";
import { autoGroupSummaries, loadPublicGroupRows, summarizePublicGroups } from "./product-groups";

export const STORE_DISPLAY_ORDER_AUTO = "display_order_auto";
const PROVIDER = "baljuora";
const UPDATE_CHUNK = 200;

export type AutoOrderLast = {
  at: string;
  by: string | null;
  trigger: "admin" | "sync";
  changed: number;
  visible: number;
  selling: number;
  from: string;
  to: string;
  periodDays: number;
  metric: AutoOrderSettings["metric"];
};
type AutoOrderState = { settings: AutoOrderSettings; last: AutoOrderLast | null };

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function readState(): Promise<AutoOrderState> {
  const rows = await getDb().select().from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, STORE_DISPLAY_ORDER_AUTO)).limit(1);
  const raw = parseJson<Partial<AutoOrderState>>(rows[0]?.value, {});
  return { settings: normalizeAutoOrderSettings(raw.settings), last: raw.last ?? null };
}

async function writeState(state: AutoOrderState) {
  const value = JSON.stringify(state);
  const updatedAt = new Date().toISOString();
  await getDb().insert(baljuoraSyncStore).values({ key: STORE_DISPLAY_ORDER_AUTO, value, updatedAt })
    .onConflictDoUpdate({ target: baljuoraSyncStore.key, set: { value, updatedAt } });
}

function addDays(key: string, days: number) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function autoOrderPeriod(periodDays: number, today = seoulDateKey()) {
  return { from: addDays(today, -(periodDays - 1)), to: today };
}

/** 기간 안 상품별 판매(매출로 치는 상태 · 남은 수량이 있는 줄). 판매 줄에 DB센터 상품이 없으면 발주오라 연결로 찾습니다. */
export async function loadProductSalesStats(from: string, to: string): Promise<Map<string, AutoOrderStat>> {
  const L = baljuoraSalesLines;
  const counted = sql`(${L.status} IS NULL OR lower(${L.status}) NOT IN (${sql.join(SALES_EXCLUDED_STATUSES.map((status) => sql`${status}`), sql`, `)}))`;
  const key = sql<string>`coalesce(${L.productId}, 'bj:' || ${L.baljuoraProductId})`;
  const rows = await getDb().select({
    key,
    productId: sql<string | null>`max(${L.productId})`,
    baljuoraProductId: sql<string | null>`max(${L.baljuoraProductId})`,
    orders: sql<number>`count(distinct coalesce(${L.orderId}, ${L.id}))`,
    quantity: sql<number>`coalesce(sum(${L.netQuantity}), 0)`,
    amount: sql<number>`coalesce(sum(${L.amount}), 0)`,
    sellers: sql<number>`count(distinct ${L.sellerId})`
  }).from(L)
    .where(and(gte(L.saleDate, from), lte(L.saleDate, to), counted, sql`${L.netQuantity} > 0`, sql`(${L.productId} IS NOT NULL OR ${L.baljuoraProductId} IS NOT NULL)`))
    .groupBy(key);
  const unlinked = [...new Set(rows.filter((row) => !row.productId && row.baljuoraProductId).map((row) => row.baljuoraProductId!))];
  const linkMap = new Map<string, string>();
  for (let start = 0; start < unlinked.length; start += 400) {
    const part = unlinked.slice(start, start + 400);
    const links = await getDb().select({ externalProductId: externalProductLinks.externalProductId, productId: externalProductLinks.productId })
      .from(externalProductLinks).where(and(eq(externalProductLinks.provider, PROVIDER), inArray(externalProductLinks.externalProductId, part)));
    for (const link of links) linkMap.set(link.externalProductId, link.productId);
  }
  const stats = new Map<string, AutoOrderStat>();
  for (const row of rows) {
    const productId = row.productId ?? (row.baljuoraProductId ? linkMap.get(row.baljuoraProductId) : undefined);
    if (!productId) continue;
    const current = stats.get(productId) ?? { orders: 0, quantity: 0, amount: 0, sellers: 0 };
    stats.set(productId, {
      orders: current.orders + Number(row.orders ?? 0),
      quantity: current.quantity + Number(row.quantity ?? 0),
      amount: current.amount + Number(row.amount ?? 0),
      sellers: current.sellers + Number(row.sellers ?? 0)
    });
  }
  return stats;
}

/** 판매 자료가 있는 기간(가장 오래된·최근 주문일, 줄 수, 마지막으로 받은 때) */
async function loadSalesRange() {
  const rows = await getDb().select({
    earliest: sql<string | null>`min(${baljuoraSalesLines.saleDate})`,
    latest: sql<string | null>`max(${baljuoraSalesLines.saleDate})`,
    lines: sql<number>`count(*)`,
    syncedAt: sql<string | null>`max(${baljuoraSalesLines.updatedAt})`
  }).from(baljuoraSalesLines);
  const row = rows[0];
  return { earliest: row?.earliest ?? null, latest: row?.latest ?? null, lines: Number(row?.lines ?? 0), syncedAt: row?.syncedAt ?? null };
}

async function loadPlanInput() {
  const db = getDb();
  const [productRows, optionRows, categoryRows, groupRows, exclusionRows] = await Promise.all([
    db.select({
      id: products.id,
      name: products.name,
      productCode: products.productCode,
      imageUrl: products.imageUrl,
      categoryId: products.categoryId,
      shippingType: products.shippingType,
      generalPrice: products.generalPrice,
      isVisible: products.isVisible,
      isSoldOut: products.isSoldOut,
      isSeasonEnded: products.isSeasonEnded,
      isAlwaysOnSale: products.isAlwaysOnSale,
      saleStartMonth: products.saleStartMonth,
      saleEndMonth: products.saleEndMonth,
      displayOrder: products.displayOrder
    }).from(products).where(sql`${products.deletedAt} IS NULL`).orderBy(asc(products.displayOrder), desc(products.updatedAt)),
    db.select({ productId: productOptions.productId, isSoldOut: productOptions.isSoldOut }).from(productOptions),
    db.select({ id: categories.id, name: categories.name, shippingType: categories.shippingType, sortOrder: categories.sortOrder, isActive: categories.isActive }).from(categories).orderBy(asc(categories.shippingType), asc(categories.sortOrder)),
    loadPublicGroupRows(),
    db.select({ value: contentSettings.value }).from(contentSettings).where(eq(contentSettings.key, PRODUCT_GROUP_EXCLUSIONS_KEY)).limit(1)
  ]);
  const optionsByProduct = new Map<string, Array<{ isSoldOut: boolean }>>();
  for (const option of optionRows) {
    const list = optionsByProduct.get(option.productId) ?? [];
    list.push({ isSoldOut: Boolean(option.isSoldOut) });
    optionsByProduct.set(option.productId, list);
  }
  const planProducts = productRows.map((row) => ({ ...row, options: optionsByProduct.get(row.id) ?? [] }));
  // 공개 단가표와 같은 묶음(저장한 묶음 + 자동 묶음, 노출 상품만)
  const visibleRows = productRows.filter((row) => row.isVisible);
  const visibleIds = new Set(visibleRows.map((row) => row.id));
  const groups: AutoOrderGroup[] = [
    ...summarizePublicGroups(groupRows, visibleIds).map((group) => ({ id: group.id, productIds: group.productIds, categoryId: group.categoryId })),
    ...autoGroupSummaries(visibleRows, new Set(groupRows.map((row) => row.productId)), new Set(parseGroupExclusions(exclusionRows[0]?.value)))
      .map((group) => ({ id: group.id, productIds: group.productIds, categoryId: group.categoryId }))
  ];
  return { products: planProducts, categories: categoryRows, groups };
}

async function buildPlan(settings: AutoOrderSettings, topPerCategory = 5) {
  const today = seoulDateKey();
  const period = autoOrderPeriod(settings.periodDays, today);
  const [input, stats] = await Promise.all([loadPlanInput(), loadProductSalesStats(period.from, period.to)]);
  const plan = planAutoDisplayOrder({ ...input, stats, settings, month: Number(today.slice(5, 7)), topPerCategory });
  return { plan, period, categories: input.categories };
}

function publicCategories(rows: Array<{ id: string; name: string; shippingType: string; sortOrder: number; isActive: boolean }>, settings: AutoOrderSettings) {
  const order = resolveCategoryOrder(rows, settings.categoryOrder);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    list: order.map((id) => byId.get(id)!).map((row) => ({ id: row.id, name: row.name, shippingType: row.shippingType })),
    defaultOrder: defaultCategoryOrder(rows)
  };
}

function planSummary(plan: AutoOrderPlan) {
  return { visible: plan.visible, hidden: plan.hidden, selling: plan.selling, unavailable: plan.unavailable, changed: plan.changed, categories: plan.categories };
}

/** 미리보기: 저장한 설정에 화면에서 바꾼 값을 얹어 계산만 합니다(아무것도 바꾸지 않음). */
export async function getAutoDisplayOrder(query: Record<string, string | undefined> = {}) {
  const state = await readState();
  const override: Record<string, unknown> = {};
  if (query.periodDays) override.periodDays = Number(query.periodDays);
  if (query.metric) override.metric = query.metric;
  if (query.unavailableLast) override.unavailableLast = query.unavailableLast === "1" || query.unavailableLast === "true";
  if (query.categoryOrder !== undefined) override.categoryOrder = query.categoryOrder.split(",").map((id) => id.trim()).filter(Boolean);
  const settings = normalizeAutoOrderSettings(override, state.settings);
  const [{ plan, period, categories: categoryRows }, range] = await Promise.all([buildPlan(settings), loadSalesRange()]);
  const { list, defaultOrder } = publicCategories(categoryRows, settings);
  return {
    saved: state.settings,
    settings,
    period,
    sales: range,
    categories: list,
    defaultCategoryOrder: defaultOrder,
    plan: planSummary(plan),
    last: state.last
  };
}

async function writeDisplayOrders(changes: Array<{ id: string; displayOrder: number }>) {
  const db = getDb();
  const statements = [];
  for (let start = 0; start < changes.length; start += UPDATE_CHUNK) {
    const part = changes.slice(start, start + UPDATE_CHUNK);
    const cases = sql.join(part.map((change) => sql`when ${change.id} then ${change.displayOrder}`), sql` `);
    statements.push(db.update(products).set({ displayOrder: sql`case ${products.id} ${cases} else ${products.displayOrder} end` }).where(inArray(products.id, part.map((change) => change.id))));
  }
  if (statements.length === 0) return;
  await db.batch(statements as [typeof statements[number], ...typeof statements]);
}

/** 적용: 진열순서를 바꾸고 설정·마지막 결과를 저장합니다. */
export async function applyAutoDisplayOrder(input: unknown, by: string | null, trigger: "admin" | "sync" = "admin") {
  const state = await readState();
  const settings = normalizeAutoOrderSettings(input, state.settings);
  const { plan, period } = await buildPlan(settings);
  await writeDisplayOrders(plan.changes);
  const last: AutoOrderLast = { at: new Date().toISOString(), by, trigger, changed: plan.changed, visible: plan.visible, selling: plan.selling, from: period.from, to: period.to, periodDays: settings.periodDays, metric: settings.metric };
  await writeState({ settings, last });
  console.info("[display-order] auto", JSON.stringify({ trigger, changed: plan.changed, visible: plan.visible, hidden: plan.hidden, selling: plan.selling, periodDays: settings.periodDays, metric: settings.metric }));
  return { settings, last, plan: planSummary(plan) };
}

/** 설정만 저장(자동 진열 켜기·끄기 등). 진열순서는 바꾸지 않습니다. */
export async function saveAutoDisplayOrderSettings(input: unknown) {
  const state = await readState();
  const settings = normalizeAutoOrderSettings(input, state.settings);
  await writeState({ settings, last: state.last });
  return { settings, last: state.last };
}

/** 주문 동기화(판매를 끝까지 받음) 뒤: 자동 진열을 켜 두었으면 다시 진열합니다. 실패해도 동기화는 그대로 둡니다. */
export async function autoArrangeAfterSalesSync() {
  try {
    const state = await readState();
    if (!state.settings.autoAfterSync) return null;
    const result = await applyAutoDisplayOrder(state.settings, "주문 동기화", "sync");
    return result.last;
  } catch (error) {
    console.error("[display-order] auto after sync failed", error instanceof Error ? error.message : String(error));
    return null;
  }
}

