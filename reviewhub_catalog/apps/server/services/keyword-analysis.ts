// 위탁셀러 키워드 분석(2026-12-19) — 검색어 하나로 네이버 자료를 모아 한 화면에 보여 줍니다(공개 상단 메뉴 '키워드 분석' /keyword).
//   ① 네이버 검색광고 키워드 도구(showDetail=1): 월간 검색수 PC·모바일 · 경쟁 정도 · 월평균 클릭수·클릭률 · 평균 노출 광고 수 · 연관 키워드
//   ② 데이터랩 검색어 트렌드: 지난달까지 36개월 월별 비율 → ①의 검색수에 맞춰 달마다 추정 검색수(곡선 그래프·시즌)
//   ③ 데이터랩 쇼핑인사이트(식품 분야 50000006): 키워드 성별·연령 클릭 비율(12개월) → 성별·연령 나눔 + 쇼핑 클릭 추이
//   ④ 네이버 검색 API: 쇼핑 상품 수·앞쪽 상품 가격·분류 · 블로그·카페 글 수
// 키는 백과사전 검색량과 같은 Vercel 환경 변수(NAVER_SEARCHAD_* · NAVER_DATALAB_*)를 쓰고, 검색 API용 키를 따로 받았으면
// NAVER_SEARCH_CLIENT_ID·NAVER_SEARCH_CLIENT_SECRET도 씁니다. 키마다 네이버 개발자센터(openapi.naver.com)와
// NAVER API HUB(naverapihub.apigw.ntruss.com)에 차례로 묻고(401·403·404면 다음 곳), 통한 곳을 1시간 기억합니다.
// 자료마다 따로 받아 하나가 안 돼도 나머지는 보여 줍니다(sources에 까닭). 결과는 keyword_analyses에 24시간 저장(migration 046).
import { and, asc, eq, gte, sql } from "drizzle-orm";
import {
  KEYWORD_CACHE_HOURS,
  KEYWORD_DAILY_LIMIT,
  KEYWORD_RETRY_HOURS,
  KEYWORD_SHOPPING_MONTHS,
  KEYWORD_SOURCE_KEYS,
  KEYWORD_TREND_MONTHS,
  NAVER_FOOD_CATEGORY,
  keywordKeyOf,
  seoulDayStart,
  shareOf,
  trailingMonths,
  type KeywordAnalysisData,
  type KeywordProductView,
  type KeywordRelated,
  type KeywordShopItem,
  type KeywordSourceKey,
  type KeywordSourceState
} from "@repo/shared/keyword-analysis";
import { getDb } from "../_core/db";
import { categories, keywordAnalyses, keywordSearchLogs, products, sellerMembers } from "../db/schema";
import { countValue, naverSearchConfig, searchAdSignature } from "./naver-search";
import { sellerTablesReady } from "./seller-members";

type Env = Record<string, string | undefined>;
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const CALL_TIMEOUT_MS = 9_000;
const HOUR_MS = 60 * 60 * 1000;

export class KeywordLimitError extends Error {
  constructor(readonly limit: number) {
    super(`오늘은 검색어 ${limit}개까지 분석할 수 있어요. 내일 다시 분석해 주세요(오늘 본 검색어는 다시 볼 수 있어요).`);
  }
}

class SourceError extends Error {
  constructor(readonly state: KeywordSourceState["status"], message: string) {
    super(message);
  }
}

async function timedFetch(fetcher: Fetcher, url: string, init: RequestInit, label: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
  } catch {
    throw new SourceError("failed", `${label} 서버에 연결하지 못했어요.`);
  } finally {
    clearTimeout(timer);
  }
}

// ① 검색광고 키워드 도구

type KeywordToolRow = {
  relKeyword?: string;
  monthlyPcQcCnt?: unknown;
  monthlyMobileQcCnt?: unknown;
  monthlyAvePcClkCnt?: unknown;
  monthlyAveMobileClkCnt?: unknown;
  monthlyAvePcCtr?: unknown;
  monthlyAveMobileCtr?: unknown;
  plAvgDepth?: unknown;
  compIdx?: string;
};

const decimal = (value: unknown) => {
  const number = typeof value === "number" ? value : Number(String(value ?? "").replace(/[,\s<]/g, ""));
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
};

async function fetchKeywordTool(key: string, config: NonNullable<ReturnType<typeof naverSearchConfig>["searchAd"]>, fetcher: Fetcher) {
  const uri = "/keywordstool";
  const timestamp = String(Date.now());
  const response = await timedFetch(fetcher, `https://api.searchad.naver.com${uri}?hintKeywords=${encodeURIComponent(key)}&showDetail=1`, {
    headers: {
      "X-Timestamp": timestamp,
      "X-API-KEY": config.apiKey,
      "X-Customer": config.customerId,
      "X-Signature": searchAdSignature(config.secret, timestamp, "GET", uri)
    }
  }, "네이버 검색광고 API");
  if (!response.ok) {
    if (response.status === 400) throw new SourceError("empty", "네이버 검색광고가 이 검색어를 받지 않았어요(기호·너무 긴 검색어).");
    throw new SourceError("failed", response.status === 401 || response.status === 403
      ? `네이버 검색광고 API가 키를 받지 않았어요(${response.status}).`
      : response.status === 429 ? "네이버 검색광고 API 호출이 많아요(429). 잠시 뒤 다시 시도해 주세요." : `네이버 검색광고 API 응답 오류(${response.status})`);
  }
  const body = (await response.json().catch(() => ({}))) as { keywordList?: KeywordToolRow[] };
  const rows = (body.keywordList ?? []).map((row) => {
    const pc = countValue(row.monthlyPcQcCnt);
    const mobile = countValue(row.monthlyMobileQcCnt);
    return { row, key: keywordKeyOf(row.relKeyword ?? ""), keyword: String(row.relKeyword ?? ""), pc, mobile, total: pc + mobile };
  });
  const own = rows.find((item) => item.key === key);
  const related: KeywordRelated[] = rows
    .filter((item) => item.key && item.key !== key)
    .sort((first, second) => second.total - first.total)
    .slice(0, 30)
    .map((item) => ({ keyword: item.keyword, pc: item.pc, mobile: item.mobile, total: item.total, compIdx: item.row.compIdx ?? null }));
  return {
    volume: own ? { pc: own.pc, mobile: own.mobile, total: own.total } : { pc: 0, mobile: 0, total: 0 },
    ads: own ? {
      compIdx: own.row.compIdx ?? null,
      pcClicks: decimal(own.row.monthlyAvePcClkCnt),
      mobileClicks: decimal(own.row.monthlyAveMobileClkCnt),
      pcCtr: decimal(own.row.monthlyAvePcCtr),
      mobileCtr: decimal(own.row.monthlyAveMobileCtr),
      depth: decimal(own.row.plAvgDepth)
    } : null,
    related,
    found: Boolean(own)
  };
}

// ②③④ 네이버 개발자센터 · NAVER API HUB

type Provider = "developers" | "hub" | "ncp";
type Credential = { clientId: string; clientSecret: string };
const PROVIDER_LABELS: Record<Provider, string> = { developers: "네이버 개발자센터", hub: "NAVER API HUB", ncp: "네이버 클라우드 AI·NAVER API" };

export const NAVER_OPEN_ENDPOINTS = {
  trend: {
    developers: "https://openapi.naver.com/v1/datalab/search",
    hub: "https://naverapihub.apigw.ntruss.com/search-trend/v1/search",
    ncp: "https://naveropenapi.apigw.ntruss.com/datalab/v1/search"
  },
  gender: {
    developers: "https://openapi.naver.com/v1/datalab/shopping/category/keyword/gender",
    hub: "https://naverapihub.apigw.ntruss.com/shopping/v1/category/keyword/gender"
  },
  age: {
    developers: "https://openapi.naver.com/v1/datalab/shopping/category/keyword/age",
    hub: "https://naverapihub.apigw.ntruss.com/shopping/v1/category/keyword/age"
  },
  shop: {
    developers: "https://openapi.naver.com/v1/search/shop.json",
    hub: "https://naverapihub.apigw.ntruss.com/search/v1/shop"
  },
  blog: {
    developers: "https://openapi.naver.com/v1/search/blog.json",
    hub: "https://naverapihub.apigw.ntruss.com/search/v1/blog"
  },
  cafe: {
    developers: "https://openapi.naver.com/v1/search/cafearticle.json",
    hub: "https://naverapihub.apigw.ntruss.com/search/v1/cafearticle"
  }
} as const satisfies Record<string, Partial<Record<Provider, string>>>;
type Family = keyof typeof NAVER_OPEN_ENDPOINTS;

export function naverOpenCredentials(env: Env = process.env): Credential[] {
  const read = (name: string) => env[name]?.trim() ?? "";
  const list: Credential[] = [];
  const add = (clientId: string, clientSecret: string) => {
    if (clientId && clientSecret && !list.some((item) => item.clientId === clientId)) list.push({ clientId, clientSecret });
  };
  add(read("NAVER_DATALAB_CLIENT_ID"), read("NAVER_DATALAB_CLIENT_SECRET"));
  add(read("NAVER_SEARCH_CLIENT_ID"), read("NAVER_SEARCH_CLIENT_SECRET"));
  return list;
}

// 네이버 클라우드 Client ID는 소문자·숫자 10자리라 먼저 물어볼 곳을 고릅니다(백과사전 검색량과 같은 규칙).
function providerOrder(credential: Credential): Provider[] {
  return /^[a-z0-9]{10}$/.test(credential.clientId) ? ["hub", "ncp", "developers"] : ["developers", "hub", "ncp"];
}

function providerHeaders(provider: Provider, credential: Credential): Record<string, string> {
  return provider === "developers"
    ? { "X-Naver-Client-Id": credential.clientId, "X-Naver-Client-Secret": credential.clientSecret }
    : { "X-NCP-APIGW-API-KEY-ID": credential.clientId, "X-NCP-APIGW-API-KEY": credential.clientSecret };
}

const working = new Map<Family, { credential: string; provider: Provider; at: number }>();

/** 테스트용 */
export function resetKeywordAnalysisForTest() {
  working.clear();
  anonymousUsage.clear();
}

async function callFamily(family: Family, credentials: Credential[], build: (base: string) => { url: string; init: RequestInit }, fetcher: Fetcher): Promise<unknown> {
  if (credentials.length === 0) throw new SourceError("missing", "네이버 데이터랩·검색 API 키가 아직 없어요.");
  const endpoints = NAVER_OPEN_ENDPOINTS[family] as Partial<Record<Provider, string>>;
  const attempts: Array<[Credential, Provider]> = [];
  const known = working.get(family);
  if (known && Date.now() - known.at < HOUR_MS) {
    const credential = credentials.find((item) => item.clientId === known.credential);
    if (credential && endpoints[known.provider]) attempts.push([credential, known.provider]);
  }
  for (const credential of credentials) {
    for (const provider of providerOrder(credential)) {
      if (!endpoints[provider] || attempts.some(([item, used]) => item === credential && used === provider)) continue;
      attempts.push([credential, provider]);
    }
  }
  const tried: string[] = [];
  for (const [credential, provider] of attempts) {
    const { url, init } = build(endpoints[provider] as string);
    const response = await timedFetch(fetcher, url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), ...providerHeaders(provider, credential) } }, PROVIDER_LABELS[provider]);
    if (response.ok) {
      working.set(family, { credential: credential.clientId, provider, at: Date.now() });
      return response.json().catch(() => ({}));
    }
    tried.push(`${PROVIDER_LABELS[provider]} ${response.status}`);
    if (response.status === 429) throw new SourceError("failed", `네이버 API 하루 호출 한도를 넘었어요(${tried.join(" · ")}). 내일 다시 받아요.`);
    if (![401, 403, 404].includes(response.status)) break;
  }
  throw new SourceError("failed", `네이버가 받지 않았어요(${tried.join(" · ")}). 네이버 개발자센터(또는 NAVER API HUB) 앱에서 이 API 사용 신청을 확인해 주세요.`);
}

const jsonPost = (body: unknown) => (base: string) => ({ url: base, init: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } });

type GroupPoint = { period?: string; group?: string; ratio?: number };
type DatalabBody = { results?: Array<{ title?: string; data?: GroupPoint[] }> };

async function fetchTrend(keyword: string, key: string, credentials: Credential[], now: Date, fetcher: Fetcher) {
  const { startDate, endDate, months } = trailingMonths(now, KEYWORD_TREND_MONTHS);
  const keywords = [...new Set([keyword, key])].slice(0, 2);
  const body = await callFamily("trend", credentials, jsonPost({ startDate, endDate, timeUnit: "month", keywordGroups: [{ groupName: key, keywords }] }), fetcher) as DatalabBody;
  const ratios = new Map<string, number>();
  for (const point of body.results?.[0]?.data ?? []) {
    const month = String(point.period ?? "").slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(month)) ratios.set(month, Number(point.ratio) || 0);
  }
  if (ratios.size === 0) throw new SourceError("empty", "찾는 사람이 너무 적어 검색량 추이가 없어요.");
  return months.map((month) => ({ month, ratio: Math.round((ratios.get(month) ?? 0) * 10) / 10 }));
}

async function fetchShopping(keyword: string, credentials: Credential[], now: Date, fetcher: Fetcher) {
  const { startDate, endDate, months } = trailingMonths(now, KEYWORD_SHOPPING_MONTHS);
  const request = { startDate, endDate, timeUnit: "month", category: NAVER_FOOD_CATEGORY, keyword };
  const [genderBody, ageBody] = await Promise.all([
    callFamily("gender", credentials, jsonPost(request), fetcher) as Promise<DatalabBody>,
    callFamily("age", credentials, jsonPost(request), fetcher).catch((error: unknown) => error) as Promise<DatalabBody | unknown>
  ]);
  const genderPoints = genderBody.results?.[0]?.data ?? [];
  if (genderPoints.length === 0) throw new SourceError("empty", "네이버 쇼핑(식품)에서 이 검색어로 클릭한 자료가 없어요.");
  const byGroup = new Map<string, number>();
  const byMonth = new Map<string, number>();
  for (const point of genderPoints) {
    const ratio = Number(point.ratio) || 0;
    byGroup.set(String(point.group), (byGroup.get(String(point.group)) ?? 0) + ratio);
    const month = String(point.period ?? "").slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + ratio);
  }
  const shares = shareOf([["f", byGroup.get("f") ?? 0], ["m", byGroup.get("m") ?? 0]]);
  const gender = shares.length ? { female: shares[0].share, male: shares[1].share } : null;
  const peak = Math.max(...byMonth.values(), 0);
  const clicks = peak > 0 ? months.map((month) => ({ month, ratio: Math.round(((byMonth.get(month) ?? 0) / peak) * 1000) / 10 })) : null;
  let ages: KeywordAnalysisData["ages"] = null;
  const ageData = (ageBody && typeof ageBody === "object" && !(ageBody instanceof Error) ? (ageBody as DatalabBody).results?.[0]?.data : null) ?? [];
  if (ageData.length > 0) {
    const ageTotals = new Map<string, number>();
    for (const point of ageData) {
      const group = String(point.group ?? "");
      if (!/^(10|20|30|40|50|60)$/.test(group)) continue;
      ageTotals.set(group, (ageTotals.get(group) ?? 0) + (Number(point.ratio) || 0));
    }
    const list = shareOf(["10", "20", "30", "40", "50", "60"].map((group) => [group, ageTotals.get(group) ?? 0] as [string, number]));
    ages = list.length ? list : null;
  }
  return { gender, ages, clicks };
}

const stripTags = (value: unknown) => String(value ?? "")
  .replace(/<[^>]*>/g, "")
  .replace(/&quot;/g, "\"")
  .replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ")
  .trim();

const httpsUrl = (value: unknown) => {
  const text = String(value ?? "").trim();
  return /^https?:\/\//.test(text) ? text.replace(/^http:\/\//, "https://").slice(0, 500) : null;
};

type ShopItem = { title?: string; link?: string; image?: string; lprice?: string; mallName?: string; category1?: string; category2?: string; category3?: string; category4?: string };

async function fetchShop(keyword: string, credentials: Credential[], fetcher: Fetcher) {
  const body = await callFamily("shop", credentials, (base) => ({ url: `${base}?query=${encodeURIComponent(keyword)}&display=40&start=1&sort=sim`, init: {} }), fetcher) as { total?: number; items?: ShopItem[] };
  const items = body.items ?? [];
  const prices = items.map((item) => Number(item.lprice) || 0).filter((price) => price > 0).sort((first, second) => first - second);
  const categoryCount = new Map<string, number>();
  for (const item of items) {
    const name = stripTags(item.category3 || item.category2 || "");
    if (name) categoryCount.set(name, (categoryCount.get(name) ?? 0) + 1);
  }
  const shopItems: KeywordShopItem[] = items.slice(0, 5).map((item) => ({
    title: stripTags(item.title).slice(0, 80),
    price: Number(item.lprice) || 0,
    mall: stripTags(item.mallName).slice(0, 40),
    image: httpsUrl(item.image),
    link: httpsUrl(item.link),
    category: [item.category2, item.category3].map(stripTags).filter(Boolean).join(" > ") || null
  }));
  return {
    total: Number(body.total) || 0,
    prices: prices.length ? {
      min: prices[0],
      max: prices[prices.length - 1],
      avg: Math.round(prices.reduce((sum, price) => sum + price, 0) / prices.length),
      median: prices[Math.floor(prices.length / 2)],
      count: prices.length
    } : null,
    categories: [...categoryCount.entries()].sort((first, second) => second[1] - first[1]).slice(0, 4).map(([name, count]) => ({ name, count })),
    items: shopItems
  };
}

async function fetchContentCount(family: "blog" | "cafe", keyword: string, credentials: Credential[], fetcher: Fetcher) {
  const body = await callFamily(family, credentials, (base) => ({ url: `${base}?query=${encodeURIComponent(keyword)}&display=1`, init: {} }), fetcher) as { total?: number };
  return Number(body.total) || 0;
}

const errorState = (error: unknown): KeywordSourceState => error instanceof SourceError
  ? { status: error.state, message: error.message }
  : { status: "failed", message: "자료를 받지 못했어요." };

// 네이버에서 새로 모으기(저장하지 않음)
export async function collectKeywordAnalysis(keyword: string, options: { env?: Env; fetcher?: Fetcher; now?: Date } = {}): Promise<KeywordAnalysisData> {
  const env = options.env ?? process.env;
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? new Date();
  const key = keywordKeyOf(keyword);
  const searchAd = naverSearchConfig(env).searchAd;
  const credentials = naverOpenCredentials(env);
  const sources = Object.fromEntries(KEYWORD_SOURCE_KEYS.map((source) => [source, { status: "ok" } as KeywordSourceState])) as Record<KeywordSourceKey, KeywordSourceState>;
  const [toolResult, trendResult, shoppingResult, shopResult, blogResult, cafeResult] = await Promise.allSettled([
    searchAd ? fetchKeywordTool(key, searchAd, fetcher) : Promise.reject(new SourceError("missing", "네이버 검색광고 API 키가 아직 없어요.")),
    fetchTrend(keyword, key, credentials, now, fetcher),
    fetchShopping(keyword, credentials, now, fetcher),
    fetchShop(keyword, credentials, fetcher),
    fetchContentCount("blog", keyword, credentials, fetcher),
    fetchContentCount("cafe", keyword, credentials, fetcher)
  ]);
  const data: KeywordAnalysisData = {
    keyword,
    key,
    fetchedAt: now.toISOString(),
    sources,
    volume: null,
    ads: null,
    trend: null,
    clicks: null,
    gender: null,
    ages: null,
    shop: null,
    content: null,
    related: []
  };
  if (toolResult.status === "fulfilled") {
    data.volume = toolResult.value.volume;
    data.ads = toolResult.value.ads;
    data.related = toolResult.value.related;
    if (!toolResult.value.found) sources.searchAd = { status: "empty", message: "찾는 사람이 너무 적어 검색수가 없어요." };
  } else sources.searchAd = errorState(toolResult.reason);
  if (trendResult.status === "fulfilled") data.trend = trendResult.value;
  else sources.trend = errorState(trendResult.reason);
  if (shoppingResult.status === "fulfilled") {
    data.gender = shoppingResult.value.gender;
    data.ages = shoppingResult.value.ages;
    data.clicks = shoppingResult.value.clicks;
  } else sources.shopping = errorState(shoppingResult.reason);
  if (shopResult.status === "fulfilled") data.shop = shopResult.value;
  else sources.shop = errorState(shopResult.reason);
  if (blogResult.status === "fulfilled" || cafeResult.status === "fulfilled") {
    data.content = {
      blog: blogResult.status === "fulfilled" ? blogResult.value : null,
      cafe: cafeResult.status === "fulfilled" ? cafeResult.value : null
    };
  } else sources.content = errorState(blogResult.reason);
  console.info(`[keyword-analysis] fetched ${JSON.stringify({ chars: [...key].length, sources: Object.fromEntries(Object.entries(sources).map(([name, state]) => [name, state.status])) })}`);
  return data;
}

const cacheHours = (data: KeywordAnalysisData) =>
  Object.values(data.sources).every((state) => state.status === "ok" || state.status === "empty") ? KEYWORD_CACHE_HOURS : KEYWORD_RETRY_HOURS;

async function readCached(key: string) {
  const row = (await getDb().select().from(keywordAnalyses).where(eq(keywordAnalyses.keyword, key)).limit(1))[0];
  if (!row) return null;
  try {
    return { data: JSON.parse(row.payload) as KeywordAnalysisData, fetchedAt: row.fetchedAt };
  } catch {
    return null;
  }
}

// 익명(키워드 분석 잠금을 끈 때) 하루 한도: 서버 메모리에 접속 주소마다(서버가 여러 대면 대략)
const ANONYMOUS_DAILY_LIMIT = 10;
const anonymousUsage = new Map<string, { day: string; keys: Set<string> }>();

export type KeywordRequester = { memberId: string | null; staff: boolean; ip: string | null };

async function usageOf(requester: KeywordRequester, key: string, now: Date) {
  const { day, startIso } = seoulDayStart(now);
  if (requester.staff) return { used: 0, limit: null as number | null, already: true, day };
  if (requester.memberId) {
    if (!(await sellerTablesReady())) return { used: 0, limit: KEYWORD_DAILY_LIMIT, already: true, day };
    const rows = await getDb()
      .select({ keyword: keywordSearchLogs.keyword })
      .from(keywordSearchLogs)
      .where(and(eq(keywordSearchLogs.memberId, requester.memberId), gte(keywordSearchLogs.createdAt, startIso)))
      .groupBy(keywordSearchLogs.keyword);
    const keys = new Set(rows.map((row) => row.keyword));
    return { used: keys.size, limit: KEYWORD_DAILY_LIMIT, already: keys.has(key), day };
  }
  const ip = requester.ip || "unknown";
  const entry = anonymousUsage.get(ip);
  const keys = entry && entry.day === day ? entry.keys : new Set<string>();
  return { used: keys.size, limit: ANONYMOUS_DAILY_LIMIT, already: keys.has(key), day };
}

// 검색어 분석: 저장한 결과가 있으면 그것, 없거나 오래됐으면 네이버에서 새로(관리자는 fresh로 바로 새로)
export async function analyzeKeyword(keyword: string, requester: KeywordRequester, options: { fresh?: boolean; env?: Env; fetcher?: Fetcher; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const key = keywordKeyOf(keyword);
  const usage = await usageOf(requester, key, now);
  if (usage.limit !== null && !usage.already && usage.used >= usage.limit) throw new KeywordLimitError(usage.limit);
  const ready = await sellerTablesReady();
  let cached = ready ? await readCached(key) : null;
  if (cached && (options.fresh || now.getTime() - Date.parse(cached.fetchedAt) > cacheHours(cached.data) * HOUR_MS)) cached = null;
  const data = cached?.data ?? await collectKeywordAnalysis(keyword, { env: options.env, fetcher: options.fetcher, now });
  const at = now.toISOString();
  if (ready) {
    const db = getDb();
    if (!cached) {
      const payload = JSON.stringify(data);
      await db.insert(keywordAnalyses).values({ keyword: key, payload, fetchedAt: data.fetchedAt, hits: 1 })
        .onConflictDoUpdate({ target: keywordAnalyses.keyword, set: { payload, fetchedAt: data.fetchedAt, hits: sql`${keywordAnalyses.hits} + 1` } });
    } else {
      await db.update(keywordAnalyses).set({ hits: sql`${keywordAnalyses.hits} + 1` }).where(eq(keywordAnalyses.keyword, key));
    }
    await db.insert(keywordSearchLogs).values({ memberId: requester.memberId, keyword: key, fresh: cached ? 0 : 1, createdAt: at });
    if (requester.memberId) {
      await db.update(sellerMembers).set({ keywordCount: sql`${sellerMembers.keywordCount} + 1`, lastKeywordAt: at }).where(eq(sellerMembers.id, requester.memberId));
    }
  }
  if (!requester.staff && !requester.memberId) {
    const ip = requester.ip || "unknown";
    const entry = anonymousUsage.get(ip);
    const keys = entry && entry.day === usage.day ? entry.keys : new Set<string>();
    keys.add(key);
    if (anonymousUsage.size > 2000) anonymousUsage.clear();
    anonymousUsage.set(ip, { day: usage.day, keys });
  }
  const used = usage.already ? usage.used : usage.used + 1;
  return { data, cached: Boolean(cached), usage: { used: usage.limit === null ? 0 : used, limit: usage.limit } };
}

// 두고푸드 공개 상품 중 이름에 검색어가 든 것(띄어쓰기 무시) — 가격은 볼 수 있을 때만
export async function keywordProducts(key: string, canSeePrices: boolean, limit = 8): Promise<KeywordProductView[]> {
  if (!key) return [];
  const pattern = `%${key.replace(/[%_]/g, "")}%`;
  const rows = await getDb()
    .select({
      id: products.id,
      name: products.name,
      imageUrl: products.imageUrl,
      isSoldOut: products.isSoldOut,
      generalPrice: products.generalPrice,
      aPrice: products.aPrice,
      categoryName: categories.name
    })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(eq(products.isVisible, true), sql`${products.deletedAt} IS NULL`, sql`lower(replace(${products.name}, ' ', '')) like ${pattern}`))
    .orderBy(asc(products.isSoldOut), asc(products.displayOrder))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    imageUrl: row.imageUrl ?? null,
    categoryName: row.categoryName ?? null,
    isSoldOut: Boolean(row.isSoldOut),
    generalPrice: canSeePrices ? row.generalPrice : null,
    aPrice: canSeePrices ? (row.aPrice && row.aPrice > 0 ? row.aPrice : row.generalPrice) : null
  }));
}
