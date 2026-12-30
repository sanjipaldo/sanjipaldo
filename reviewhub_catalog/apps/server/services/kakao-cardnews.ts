import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import {
  DEFAULT_CARDNEWS_SETTINGS,
  cardnewsDirectionOf,
  normalizeCardnewsSettings,
  type CardnewsCategory,
  type CardnewsItem,
  type CardnewsPicks,
  type CardnewsPriceChange,
  type CardnewsPriceRow,
  type CardnewsSavedSettings,
  type KakaoCardnewsView
} from "@repo/shared/kakao-cardnews";
import { DatabaseError, getDb } from "../_core/db";
import { baljuoraSyncStore, catalogActivityLogs, categories, contentSettings, productOptions, products } from "../db/schema";
import { getPublicPriceChangeNoticeData, historyDayKey, publicPriceHistoryDayKeys, seoulDayKey } from "./catalog";
import { publicCatalogBody } from "./catalog-version";
import { getPickBriefs } from "./monthly-picks";

// 카톡 상품 안내 이미지(2026-12-28, 관리자 > 공지·팝업 > '품절·가격 카톡' 아래 칸): 고른 날짜(품절·가격 카톡 글과 같은 4일)에
//  ① 품절 — 품절 카톡 글·공개 품절이슈와 같은 규칙(지금도 품절인 상품 · 숨긴 상품도 · 지운 상품 빼고) + 옵션 품절은 지금도 품절인 옵션만
//  ② 재입고·판매 재개 — 그날 재입고 기록 중 지금 공개·판매 중인 상품(옵션)만, 지금 가격과 함께
//  ③ 신규 상품 — 그날 등록한 공개 상품 중 판매 중이고 신규상품 화면에서 숨기지 않은 상품
//  ④ 가격 인상·인하 — 그날 가격변동(수강생 단가·일반공급가, 하루 처음 → 마지막)을 공개 상품만. 수강생 단가 0원은 '일반공급가와 같음'이라
//     실제 수강생 단가로 바꿔 셈(0원 → 5,000원 같은 줄이 생기지 않게), 0원이 끼어 있는 칸은 뺌
//  ⑤ 주간 인기 TOP 10 — 공개 /pick과 같은 회차·자동 추천(못 읽으면 null)
// 을 모읍니다. 읽기만 하고, 이미지는 화면이 그립니다(공용 규칙 packages/shared/src/kakao-cardnews.ts).
// 관리자 설정(뺄 카테고리·상품, TOP 10 넣는 날, 신규 칸, 맨 아래 글)은 baljuora_sync_store `kakao_cardnews_settings`(마이그레이션 없음).

export const KAKAO_CARDNEWS_SETTINGS_KEY = "kakao_cardnews_settings";
const DAY_MS = 86_400_000;
const WRITE_TRIES = 4;
const ID_CHUNK = 400;
const LOG_LIMIT = 5000;
const PRICE_FIELDS = ["aPrice", "generalPrice"] as const;
type PriceField = (typeof PRICE_FIELDS)[number];

type ProductRow = {
  id: string;
  name: string;
  imageUrl: string | null;
  categoryId: string | null;
  aPrice: number;
  generalPrice: number;
  isVisible: boolean;
  isSoldOut: boolean;
  isSeasonEnded: boolean;
  deletedAt: string | null;
};
type OptionRow = { id: string; productId: string; name: string; aPrice: number; generalPrice: number; isSoldOut: boolean; sortOrder: number };

function effectivePrice(aPrice: number, generalPrice: number) {
  return aPrice > 0 ? aPrice : generalPrice;
}

function keyOf(productId: string, optionId: string | null | undefined) {
  return `${productId}|${optionId ?? ""}`;
}

function nameOf(productName: string, optionName: string | null | undefined) {
  return optionName ? `${productName} · ${optionName}` : productName;
}

function byName<T extends { name: string }>(first: T, second: T) {
  return first.name.localeCompare(second.name, "ko");
}

function chunked<T>(items: T[]) {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += ID_CHUNK) parts.push(items.slice(index, index + ID_CHUNK));
  return parts;
}

// createdAt이 ISO("…T…Z")와 "YYYY-MM-DD HH:MM:SS" 두 모양이라 SQL에서는 앞뒤 하루씩 넉넉히 고르고, 정확한 날짜는 historyDayKey로 맞춥니다.
function looseDayRange(day: string) {
  const start = Date.parse(`${day}T00:00:00+09:00`);
  return { from: new Date(start - DAY_MS).toISOString(), to: new Date(start + 2 * DAY_MS).toISOString() };
}

async function loadProducts(ids: string[]) {
  const map = new Map<string, ProductRow>();
  if (ids.length === 0) return map;
  const db = getDb();
  for (const part of chunked(ids)) {
    const rows = await db.select({
      id: products.id, name: products.name, imageUrl: products.imageUrl, categoryId: products.categoryId,
      aPrice: products.aPrice, generalPrice: products.generalPrice,
      isVisible: products.isVisible, isSoldOut: products.isSoldOut, isSeasonEnded: products.isSeasonEnded, deletedAt: products.deletedAt
    }).from(products).where(inArray(products.id, part));
    for (const row of rows) map.set(row.id, { ...row, imageUrl: row.imageUrl ?? null, categoryId: row.categoryId ?? null, deletedAt: row.deletedAt ?? null });
  }
  return map;
}

async function loadOptions(productIds: string[]) {
  const byId = new Map<string, OptionRow>();
  const byProduct = new Map<string, OptionRow[]>();
  if (productIds.length === 0) return { byId, byProduct };
  const db = getDb();
  for (const part of chunked(productIds)) {
    const rows = await db.select({
      id: productOptions.id, productId: productOptions.productId, name: productOptions.name,
      aPrice: productOptions.aPrice, generalPrice: productOptions.generalPrice, isSoldOut: productOptions.isSoldOut, sortOrder: productOptions.sortOrder
    }).from(productOptions).where(inArray(productOptions.productId, part)).orderBy(asc(productOptions.productId), asc(productOptions.sortOrder));
    for (const row of rows) {
      byId.set(row.id, row);
      const list = byProduct.get(row.productId) ?? [];
      list.push(row);
      byProduct.set(row.productId, list);
    }
  }
  return { byId, byProduct };
}

/** 상품 지금 가격: 수강생 단가(0원이면 일반공급가) → 0원이면 옵션 중 가장 싼 값 → 그래도 없으면 null */
function productPrice(product: ProductRow, options: OptionRow[] | undefined) {
  const own = effectivePrice(product.aPrice, product.generalPrice);
  if (own > 0) return own;
  const prices = (options ?? []).map((option) => effectivePrice(option.aPrice, option.generalPrice)).filter((price) => price > 0);
  return prices.length > 0 ? Math.min(...prices) : null;
}

function isOnSale(product: ProductRow | undefined): product is ProductRow {
  return Boolean(product && product.isVisible && !product.deletedAt && !product.isSoldOut && !product.isSeasonEnded);
}

function isPublic(product: ProductRow | undefined): product is ProductRow {
  return Boolean(product && product.isVisible && !product.deletedAt);
}

async function readNewProductsHidden() {
  try {
    const row = (await getDb().select({ value: contentSettings.value }).from(contentSettings).where(eq(contentSettings.key, "new_products")).limit(1))[0];
    if (!row?.value) return new Set<string>();
    const parsed = JSON.parse(row.value) as { hidden?: unknown } | null;
    return new Set(Array.isArray(parsed?.hidden) ? parsed.hidden.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set<string>();
  }
}

type HistoryRow = Awaited<ReturnType<typeof getPublicPriceChangeNoticeData>>["histories"][number];

// 한 상품(옵션)의 그날 가격 칸: 그날 바뀌었으면 처음 값 → 마지막 값, 아니면 그날 끝 값(뒤 날짜에 바뀌었으면 그 첫 변동 전 값, 없으면 지금 값).
function fieldSpan(histories: HistoryRow[], field: PriceField, day: string, current: number) {
  const mine = histories.filter((history) => history.field === field).sort((a, b) => (a.changedAt < b.changedAt ? -1 : a.changedAt > b.changedAt ? 1 : 0));
  const onDay = mine.filter((history) => historyDayKey(history.changedAt) === day);
  if (onDay.length > 0) return { start: onDay[0].oldPrice, end: onDay[onDay.length - 1].newPrice, changed: true };
  const later = mine.find((history) => historyDayKey(history.changedAt) > day);
  const value = later ? later.oldPrice : current;
  return { start: value, end: value, changed: false };
}

function changeOf(start: number, end: number): CardnewsPriceChange | null {
  if (start === end || start <= 0 || end <= 0) return null;
  return { oldPrice: start, newPrice: end };
}

function priceRowsFor(
  day: string,
  histories: HistoryRow[],
  productMap: Map<string, ProductRow>,
  optionMap: Map<string, OptionRow>
): CardnewsPriceRow[] {
  const byKey = new Map<string, HistoryRow[]>();
  const changedKeys = new Set<string>();
  for (const history of histories) {
    if (!(PRICE_FIELDS as readonly string[]).includes(history.field)) continue;
    const key = keyOf(history.productId, history.optionId);
    const list = byKey.get(key) ?? [];
    list.push(history);
    byKey.set(key, list);
    if (historyDayKey(history.changedAt) === day) changedKeys.add(key);
  }
  const rows: CardnewsPriceRow[] = [];
  for (const key of changedKeys) {
    const list = byKey.get(key) ?? [];
    const first = list[0];
    const product = productMap.get(first.productId);
    if (!isPublic(product)) continue;
    const option = first.optionId ? optionMap.get(first.optionId) : undefined;
    if (first.optionId && (!option || option.productId !== product.id)) continue;
    const currentA = option ? option.aPrice : product.aPrice;
    const currentG = option ? option.generalPrice : product.generalPrice;
    const a = fieldSpan(list, "aPrice", day, currentA);
    const g = fieldSpan(list, "generalPrice", day, currentG);
    const studentStart = effectivePrice(a.start, g.start);
    const studentEnd = effectivePrice(a.end, g.end);
    const row: CardnewsPriceRow = {
      key,
      productId: product.id,
      categoryId: product.categoryId,
      name: nameOf(product.name, option ? option.name : first.optionName),
      imageUrl: product.imageUrl,
      direction: "up",
      aPrice: changeOf(studentStart, studentEnd),
      generalPrice: g.changed ? changeOf(g.start, g.end) : null
    };
    const direction = cardnewsDirectionOf(row);
    if (!direction) continue;
    rows.push({ ...row, direction });
  }
  return rows.sort(byName);
}

async function loadPicks(now: number): Promise<CardnewsPicks | null> {
  try {
    return await getPickBriefs(now);
  } catch (error) {
    console.warn("[kakao-cardnews] picks unavailable:", error instanceof Error ? error.message.slice(0, 120) : "unknown");
    return null;
  }
}

/** 화면 자료(가격 회원 잠금 여부 membersOnly는 라우트가 붙임) */
export async function getKakaoCardnewsView(dayParam?: string | null, now = Date.now()): Promise<Omit<KakaoCardnewsView, "membersOnly">> {
  const days = publicPriceHistoryDayKeys(now);
  const today = seoulDayKey(now);
  const day = typeof dayParam === "string" && days.includes(dayParam) ? dayParam : today;
  const range = looseDayRange(day);
  const db = getDb();
  const [notice, logs, hiddenNew, settings, picks, categoryRows] = await Promise.all([
    // 뒤 날짜 가격 변동까지 읽어야 그날 끝 가격을 알 수 있어 4일을 모두 읽습니다.
    getPublicPriceChangeNoticeData(days, now),
    db.select({
      productId: catalogActivityLogs.productId, optionId: catalogActivityLogs.optionId, optionName: catalogActivityLogs.optionName,
      eventType: catalogActivityLogs.eventType, createdAt: catalogActivityLogs.createdAt
    }).from(catalogActivityLogs)
      .where(and(
        inArray(catalogActivityLogs.eventType, ["restocked", "new_product"]),
        gte(catalogActivityLogs.createdAt, range.from),
        lt(catalogActivityLogs.createdAt, range.to)
      ))
      .orderBy(desc(catalogActivityLogs.createdAt))
      .limit(LOG_LIMIT),
    readNewProductsHidden(),
    readCardnewsSettings(),
    loadPicks(now),
    db.select({ id: categories.id, name: categories.name, isActive: categories.isActive })
      .from(categories).orderBy(asc(categories.shippingType), asc(categories.sortOrder))
  ]);
  const dayLogs = logs.filter((log) => historyDayKey(log.createdAt) === day);
  const soldIssues = notice.soldOut.filter((issue) => historyDayKey(issue.createdAt) === day);
  const dayHistoryIds = notice.histories.filter((history) => historyDayKey(history.changedAt) === day).map((history) => history.productId);
  const productIds = [...new Set([...dayLogs.map((log) => log.productId), ...soldIssues.map((issue) => issue.productId), ...dayHistoryIds])];
  const [productMap, excludedMap, { byId: optionMap, byProduct: optionsByProduct }] = await Promise.all([
    loadProducts(productIds),
    // 설정에서 뺀 상품 이름(다른 날 목록의 상품도 화면 칩에 이름으로 보이게)
    loadProducts(settings.excludeProductIds),
    loadOptions(productIds)
  ]);

  // ① 품절
  const soldOut: CardnewsItem[] = [];
  const soldSeen = new Set<string>();
  for (const issue of soldIssues) {
    const key = keyOf(issue.productId, issue.optionId);
    if (soldSeen.has(key)) continue;
    const option = issue.optionId ? optionMap.get(issue.optionId) : undefined;
    if (issue.optionId && (!option || option.productId !== issue.productId || !option.isSoldOut)) continue;
    soldSeen.add(key);
    soldOut.push({
      key,
      productId: issue.productId,
      categoryId: issue.categoryId ?? null,
      name: nameOf(issue.productName, option ? option.name : issue.optionName),
      imageUrl: issue.productImageUrl ?? null,
      price: null
    });
  }
  soldOut.sort(byName);

  // ③ 신규 상품(먼저 정해 재입고와 겹치지 않게)
  const newProducts: CardnewsItem[] = [];
  const newIds = new Set<string>();
  for (const log of dayLogs) {
    if (log.eventType !== "new_product" || newIds.has(log.productId) || hiddenNew.has(log.productId)) continue;
    const product = productMap.get(log.productId);
    if (!isOnSale(product)) continue;
    newIds.add(product.id);
    newProducts.push({
      key: keyOf(product.id, null),
      productId: product.id,
      categoryId: product.categoryId,
      name: product.name,
      imageUrl: product.imageUrl,
      price: productPrice(product, optionsByProduct.get(product.id))
    });
  }
  newProducts.sort(byName);

  // ② 재입고·판매 재개(같은 상품·옵션은 가장 늦은 기록 한 번)
  const restocked: CardnewsItem[] = [];
  const restockSeen = new Set<string>();
  for (const log of dayLogs) {
    if (log.eventType !== "restocked") continue;
    const key = keyOf(log.productId, log.optionId);
    if (restockSeen.has(key)) continue;
    restockSeen.add(key);
    const product = productMap.get(log.productId);
    if (!isOnSale(product)) continue;
    if (!log.optionId && newIds.has(product.id)) continue;
    const option = log.optionId ? optionMap.get(log.optionId) : undefined;
    if (log.optionId && (!option || option.productId !== product.id || option.isSoldOut)) continue;
    const optionPrice = option ? effectivePrice(option.aPrice, option.generalPrice) : 0;
    restocked.push({
      key,
      productId: product.id,
      categoryId: product.categoryId,
      name: nameOf(product.name, option ? option.name : log.optionName),
      imageUrl: product.imageUrl,
      price: option ? (optionPrice > 0 ? optionPrice : null) : productPrice(product, optionsByProduct.get(product.id))
    });
  }
  restocked.sort(byName);

  // ④ 가격 인상·인하 — 그날 새로 등록한 상품은 '가격이 바뀐 상품'이 아니라 빼요(등록하고 바로 고친 가격).
  const createdOnDay = new Set(dayLogs.filter((log) => log.eventType === "new_product").map((log) => log.productId));
  const priceRows = priceRowsFor(day, notice.histories, productMap, optionMap).filter((row) => !createdOnDay.has(row.productId));
  const up = priceRows.filter((row) => row.direction === "up");
  const down = priceRows.filter((row) => row.direction === "down");

  // 뺄 카테고리 고르기: 사용 중인 카테고리 + 이날 목록·TOP 10에 나온 카테고리
  const usedCategories = new Set<string>();
  for (const item of [...soldOut, ...restocked, ...newProducts, ...priceRows]) if (item.categoryId) usedCategories.add(item.categoryId);
  for (const group of picks?.groups ?? []) for (const pick of group.items) if (pick.categoryId) usedCategories.add(pick.categoryId);
  const categoryList: CardnewsCategory[] = categoryRows
    .filter((category) => category.isActive || usedCategories.has(category.id))
    .map((category) => ({ id: category.id, name: category.name }));

  return {
    today,
    day,
    days,
    soldOut,
    restocked,
    newProducts,
    up,
    down,
    picks,
    categories: categoryList,
    settings,
    excludedProducts: settings.excludeProductIds.flatMap((id) => {
      const product = excludedMap.get(id);
      return product ? [{ id, name: product.name }] : [];
    }),
    generatedAt: new Date(now).toISOString()
  };
}

// ── 관리자 설정 ─────────────────────────────────────────────────────
function isMissingStore(error: unknown) {
  const texts = [error instanceof Error ? error.message : String(error), (error as { cause?: { message?: string } })?.cause?.message ?? ""];
  return texts.some((message) => message.includes("no such table") && message.includes("baljuora_sync_store"));
}

type SettingsRow = { settings: CardnewsSavedSettings; updatedAt: string | null };

function defaultSaved(): CardnewsSavedSettings {
  return { ...DEFAULT_CARDNEWS_SETTINGS, excludeCategoryIds: [], excludeProductIds: [], updatedAt: null, updatedBy: null };
}

async function readSettingsRow(): Promise<SettingsRow> {
  try {
    const row = (await getDb().select({ value: baljuoraSyncStore.value, updatedAt: baljuoraSyncStore.updatedAt })
      .from(baljuoraSyncStore).where(eq(baljuoraSyncStore.key, KAKAO_CARDNEWS_SETTINGS_KEY)).limit(1))[0];
    if (!row) return { settings: defaultSaved(), updatedAt: null };
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(row.value) as Record<string, unknown> | null;
    } catch {
      parsed = null;
    }
    const updatedBy = typeof parsed?.updatedBy === "string" && parsed.updatedBy.trim() ? parsed.updatedBy.trim().slice(0, 80) : null;
    return { settings: { ...normalizeCardnewsSettings(parsed), updatedAt: row.updatedAt, updatedBy }, updatedAt: row.updatedAt };
  } catch (error) {
    if (isMissingStore(error)) return { settings: defaultSaved(), updatedAt: null };
    throw error;
  }
}

export async function readCardnewsSettings(): Promise<CardnewsSavedSettings> {
  return (await readSettingsRow()).settings;
}

/** 저장: 화면이 읽은 때(baseUpdatedAt)와 지금 저장된 때가 다르면 다른 관리자가 먼저 바꾼 것이라 409 */
export async function saveCardnewsSettings(input: unknown, baseUpdatedAt: string | null, updatedBy: string | null): Promise<CardnewsSavedSettings> {
  if (!input || typeof input !== "object") throw new DatabaseError("DATABASE_QUERY_FAILED", "설정 값이 올바르지 않아요.", 400);
  const settings = normalizeCardnewsSettings(input);
  const editor = updatedBy?.trim() ? updatedBy.trim().slice(0, 80) : null;
  const db = getDb();
  for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
    const row = await readSettingsRow();
    if ((row.updatedAt ?? null) !== (baseUpdatedAt ?? null)) {
      throw new DatabaseError("DATABASE_QUERY_FAILED", "다른 관리자가 먼저 설정을 바꿨어요. 화면을 새로 고친 뒤 다시 저장해 주세요.", 409);
    }
    let updatedAt = new Date().toISOString();
    if (row.updatedAt && updatedAt <= row.updatedAt) updatedAt = new Date(Date.parse(row.updatedAt) + 1).toISOString();
    const value = JSON.stringify({ ...settings, updatedBy: editor });
    if (row.updatedAt === null) {
      const inserted = await db.insert(baljuoraSyncStore).values({ key: KAKAO_CARDNEWS_SETTINGS_KEY, value, updatedAt })
        .onConflictDoNothing().returning({ key: baljuoraSyncStore.key });
      if (inserted.length > 0) return { ...settings, updatedAt, updatedBy: editor };
      continue;
    }
    const updated = await db.update(baljuoraSyncStore).set({ value, updatedAt })
      .where(and(eq(baljuoraSyncStore.key, KAKAO_CARDNEWS_SETTINGS_KEY), eq(baljuoraSyncStore.updatedAt, row.updatedAt)))
      .returning({ key: baljuoraSyncStore.key });
    if (updated.length > 0) return { ...settings, updatedAt, updatedBy: editor };
  }
  throw new DatabaseError("DATABASE_QUERY_FAILED", "다른 관리자가 먼저 설정을 바꿨어요. 화면을 새로 고친 뒤 다시 저장해 주세요.", 409);
}

// ── TOP 10 상품 사진 받기 ───────────────────────────────────────────
// 화면이 캔버스에 상품 사진을 그리려면 같은 출처의 사진이어야 해(다른 출처 사진은 PNG로 저장할 수 없음) 서버가 대신 받아 넘깁니다.
// 공개 단가표에 있는 상품·옵션·묶음 사진 주소만 받고(아무 주소나 받는 통로가 되지 않게), 내부 주소·이미지가 아닌 파일·4MB 넘는 파일은 막습니다.
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const MAX_REDIRECTS = 3;
let imageAllow: { body: string; urls: Set<string> } | null = null;

function blockedHost(hostname: string) {
  const host = hostname.toLowerCase();
  return host.startsWith("[")
    || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    || host.endsWith(".internal")
    || host.endsWith(".local")
    || host.endsWith(".localhost");
}

function imageProblem(status: number, message: string): never {
  throw new DatabaseError("DATABASE_QUERY_FAILED", message, status);
}

async function allowedImageUrls(now: number) {
  const body = await publicCatalogBody(now);
  if (imageAllow && imageAllow.body === body) return imageAllow.urls;
  const urls = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) urls.add(value.trim());
  };
  try {
    const parsed = JSON.parse(body) as { data?: { products?: Array<{ imageUrl?: unknown; options?: Array<{ imageUrl?: unknown }> }>; groups?: Array<{ imageUrl?: unknown }> } };
    for (const product of parsed.data?.products ?? []) {
      add(product.imageUrl);
      for (const option of product.options ?? []) add(option.imageUrl);
    }
    for (const group of parsed.data?.groups ?? []) add(group.imageUrl);
  } catch {
    // 공개 단가표를 읽지 못하면 아무 사진도 받지 않습니다.
  }
  imageAllow = { body, urls };
  return urls;
}

export async function fetchCardnewsImage(raw: string, now = Date.now()) {
  const url = typeof raw === "string" ? raw.trim() : "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    imageProblem(400, "사진 주소가 올바르지 않아요.");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || blockedHost(parsed.hostname)) imageProblem(400, "이 주소의 사진은 불러올 수 없어요.");
  const allowed = await allowedImageUrls(now);
  if (!allowed.has(url)) imageProblem(404, "공개 단가표에 있는 상품 사진만 불러올 수 있어요.");
  let target = parsed;
  let response: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    try {
      response = await fetch(target.toString(), { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    } catch {
      imageProblem(502, `상품 사진(${target.hostname})을 받지 못했어요. 잠시 뒤 다시 해 주세요.`);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) imageProblem(502, "상품 사진 주소가 너무 여러 번 바뀌어 받지 못했어요.");
      let next: URL;
      try {
        next = new URL(location, target);
      } catch {
        imageProblem(502, "상품 사진 주소가 올바르지 않아요.");
      }
      if (!["http:", "https:"].includes(next.protocol) || blockedHost(next.hostname)) imageProblem(400, "이 주소의 사진은 불러올 수 없어요.");
      target = next;
      continue;
    }
    break;
  }
  if (!response || !response.ok) imageProblem(502, `상품 사진을 받지 못했어요(${target.hostname} 응답 ${response?.status ?? "없음"}).`);
  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES.has(contentType)) imageProblem(400, "JPG·PNG·WEBP·GIF 사진만 불러올 수 있어요.");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > IMAGE_MAX_BYTES) imageProblem(400, "사진이 4MB보다 커서 불러오지 못했어요.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > IMAGE_MAX_BYTES) imageProblem(400, "사진이 4MB보다 커서 불러오지 못했어요.");
  return { bytes, contentType };
}

/** 시험에서 쓰기: 사진 허용 목록 기억을 비움 */
export function resetKakaoCardnewsForTest() {
  imageAllow = null;
}
