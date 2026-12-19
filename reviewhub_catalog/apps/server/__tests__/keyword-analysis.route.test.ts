// 위탁셀러 키워드 분석(2026-12-19): 네이버 검색광고 키워드 도구 · 데이터랩 검색어 트렌드 · 쇼핑인사이트(성별·연령) · 검색 API(쇼핑·블로그·카페).
// 실제 네이버 대신 가짜 응답을 씁니다(키 값은 테스트용 가짜). 로그인 잠금 · 자료마다 따로 실패 · 개발자센터 ↔ API HUB 넘어가기 ·
// 24시간 저장 · 하루 한도 · 두고푸드 상품(가격은 볼 수 있을 때만)을 확인합니다.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../_core/create-app";
import { executeSql } from "../_core/db";
import { applyMigrations, resetDatabase, signUpAndGetToken } from "../_test/helpers";
import {
  KEYWORD_DAILY_LIMIT,
  cleanKeyword,
  contentCompetition,
  estimateTrendVolumes,
  formatMonthSpan,
  keywordKeyOf,
  keywordSeason,
  productCompetition,
  shareOf,
  trailingMonths,
  type KeywordAnalysisView
} from "@repo/shared/keyword-analysis";
import { resetKeywordAnalysisForTest } from "../services/keyword-analysis";
import { resetSellerMembersForTest } from "../services/seller-members";

const ENV_NAMES = ["NAVER_SEARCHAD_API_KEY", "NAVER_SEARCHAD_SECRET_KEY", "NAVER_SEARCHAD_CUSTOMER_ID", "NAVER_DATALAB_CLIENT_ID", "NAVER_DATALAB_CLIENT_SECRET", "NAVER_SEARCH_CLIENT_ID", "NAVER_SEARCH_CLIENT_SECRET", "KAKAO_REST_API_KEY"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  await applyMigrations();
});

beforeEach(async () => {
  await resetDatabase();
  for (const table of ["seller_sessions", "seller_members", "keyword_search_logs", "keyword_analyses", "product_options", "products"]) await executeSql(`DELETE FROM ${table}`);
  await executeSql("DELETE FROM content_settings WHERE key = 'seller_gate'");
  savedEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
  for (const name of ENV_NAMES) delete process.env[name];
  process.env.NAVER_SEARCHAD_API_KEY = "test-access";
  process.env.NAVER_SEARCHAD_SECRET_KEY = "test-secret";
  process.env.NAVER_SEARCHAD_CUSTOMER_ID = "123";
  process.env.NAVER_DATALAB_CLIENT_ID = "devClientId1234567890";
  process.env.NAVER_DATALAB_CLIENT_SECRET = "dev-secret";
  resetSellerMembersForTest();
  resetKeywordAnalysisForTest();
});

afterEach(() => {
  for (const name of ENV_NAMES) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function adminToken() {
  const user = await signUpAndGetToken(app);
  await executeSql("UPDATE user SET role = ?, emailVerified = 1 WHERE id = ?", ["admin", user.userId!]);
  return user.token;
}

// 고구마처럼 가을~겨울에 많이 찾는 검색어(1~12월 비율)
const SEASON = [70, 40, 25, 15, 12, 10, 12, 30, 55, 85, 100, 90];

type Options = { developers403?: Array<"gender" | "age" | "shop" | "blog" | "cafe" | "trend">; hubOk?: boolean; shopping403Everywhere?: boolean };
const calls: string[] = [];

function fakeNaver(options: Options = {}) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    const isDevelopers = url.startsWith("https://openapi.naver.com/");
    const isHub = url.startsWith("https://naverapihub.apigw.ntruss.com/");
    if (url.startsWith("https://api.searchad.naver.com/keywordstool")) {
      return json({
        keywordList: [
          { relKeyword: "고구마", monthlyPcQcCnt: 14300, monthlyMobileQcCnt: 65300, monthlyAvePcClkCnt: 55.8, monthlyAveMobileClkCnt: 392.1, monthlyAvePcCtr: 0.39, monthlyAveMobileCtr: 0.6, plAvgDepth: 15, compIdx: "높음" },
          { relKeyword: "꿀고구마", monthlyPcQcCnt: 3000, monthlyMobileQcCnt: 21000, compIdx: "높음" },
          { relKeyword: "호박고구마", monthlyPcQcCnt: 2100, monthlyMobileQcCnt: 15000, compIdx: "중간" },
          { relKeyword: "감자", monthlyPcQcCnt: "< 10", monthlyMobileQcCnt: 40, compIdx: "낮음" }
        ]
      });
    }
    const family = url.includes("/datalab/search") || url.includes("/search-trend/") ? "trend"
      : url.includes("/keyword/gender") ? "gender"
        : url.includes("/keyword/age") ? "age"
          : url.includes("shop") ? "shop"
            : url.includes("blog") ? "blog"
              : url.includes("cafearticle") ? "cafe" : "other";
    if (isDevelopers) {
      expect(headers["X-Naver-Client-Id"]).toBe("devClientId1234567890");
      if (options.developers403?.includes(family as never) || (options.shopping403Everywhere && (family === "gender" || family === "age"))) {
        return json({ errorMessage: "Scope Status Invalid", errorCode: "024" }, 403);
      }
    }
    if (isHub) {
      if (!options.hubOk || (options.shopping403Everywhere && (family === "gender" || family === "age"))) return json({ error: { errorCode: "401", message: "Unauthorized" } }, 401);
      expect(headers["X-NCP-APIGW-API-KEY-ID"]).toBe("devClientId1234567890");
    }
    if (family === "trend") {
      const start = String(body.startDate);
      const months = Array.from({ length: 36 }, (_, index) => {
        const date = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 + index, 1));
        const month = date.getUTCMonth() + 1;
        // 올해가 작년보다 10% 많이 찾음
        const growth = index >= 24 ? 1.1 : 1;
        return { period: date.toISOString().slice(0, 10), ratio: Math.min(100, SEASON[month - 1] * growth) };
      });
      return json({ results: [{ title: "고구마", keywords: ["고구마"], data: months }] });
    }
    if (family === "gender") {
      expect(body).toMatchObject({ category: "50000006", keyword: "고구마", timeUnit: "month" });
      const months = trailingMonths(new Date(), 12).months;
      return json({ results: [{ title: "고구마", data: months.flatMap((month, index) => [
        { period: `${month}-01`, group: "f", ratio: 60 + index },
        { period: `${month}-01`, group: "m", ratio: 20 + index / 2 }
      ]) }] });
    }
    if (family === "age") {
      const months = trailingMonths(new Date(), 12).months;
      const weights: Record<string, number> = { "10": 2, "20": 10, "30": 30, "40": 35, "50": 18, "60": 5 };
      return json({ results: [{ title: "고구마", data: months.flatMap((month) => Object.entries(weights).map(([group, ratio]) => ({ period: `${month}-01`, group, ratio }))) }] });
    }
    if (family === "shop") {
      return json({
        total: 526753,
        items: [
          { title: "해남 <b>고구마</b> 5kg", link: "http://smartstore.naver.com/a", image: "http://shopping-phinf.pstatic.net/a.jpg", lprice: "15900", mallName: "해남농원", category2: "농산물", category3: "고구마" },
          { title: "꿀<b>고구마</b> &amp; 밤고구마 3kg", link: "https://b", image: null, lprice: "12900", mallName: "산지직송", category2: "농산물", category3: "고구마" },
          { title: "고구마 말랭이", link: "https://c", lprice: "9900", mallName: "간식몰", category2: "가공식품", category3: "건과류" }
        ]
      });
    }
    if (family === "blog") return json({ total: 1280000, items: [] });
    if (family === "cafe") return json({ total: 640000, items: [] });
    return json({ message: "not found" }, 404);
  }));
}

async function analyze(query: string, headers: Record<string, string> = {}) {
  const response = await app.request(`/api/keyword/analyze?q=${encodeURIComponent(query)}`, { headers });
  return { response, body: (await response.json()) as { ok: boolean; data: KeywordAnalysisView; error?: { code: string; message: string } } };
}

describe("키워드 분석 공용 계산", () => {
  it("검색어 정리 · 추정 검색수 · 시즌 · 경쟁강도 · 나눔", () => {
    expect(cleanKeyword("  밤  고구마<script>  ")).toBe("밤 고구마 script");
    expect(keywordKeyOf(" Apple 망고 ")).toBe("apple망고");
    expect(cleanKeyword("가".repeat(40))).toHaveLength(30);
    expect(estimateTrendVolumes(1000, [50, 100, 25])).toEqual([2000, 4000, 1000]);
    expect(estimateTrendVolumes(1000, [50, 100, 0])).toEqual([667, 1333, 0]);
    expect(estimateTrendVolumes(0, [1])).toBeNull();
    const trend = Array.from({ length: 24 }, (_, index) => ({ month: `20${25 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`, ratio: SEASON[index % 12] * (index >= 12 ? 1.1 : 1) }));
    const season = keywordSeason(trend, 9)!;
    expect(season.peaks).toEqual([1, 10, 11, 12]);
    expect(season.peakStart).toBe(10);
    expect(season.start).toBe(9);
    expect(season.nowLevel).toBe("rising");
    expect(season.yoy).toBe(10);
    expect(formatMonthSpan(season.peaks)).toBe("10~1월");
    expect(formatMonthSpan([3, 4, 8])).toBe("3~4월 · 8월");
    expect(keywordSeason(trend, 6)!.nowLevel).toBe("low");
    expect(keywordSeason(Array.from({ length: 12 }, (_, index) => ({ month: `2026-${String(index + 1).padStart(2, "0")}`, ratio: 90 + (index % 3) })), 5)!.steady).toBe(true);
    expect(productCompetition(526753, 79600)).toMatchObject({ ratio: 6.62, level: "high", label: "높음" });
    expect(productCompetition(1000, 5000)).toMatchObject({ level: "very-low" });
    expect(productCompetition(0, 5000)).toBeNull();
    expect(contentCompetition(1280000, 79600)?.level).toBe("very-high");
    expect(shareOf([["f", 2], ["m", 1]])).toEqual([{ group: "f", share: 66.7 }, { group: "m", share: 33.3 }]);
    expect(trailingMonths(new Date("2026-12-19T03:00:00Z"), 36)).toMatchObject({ startDate: "2023-12-01", endDate: "2026-11-30" });
  });
});

describe("키워드 분석 API", () => {
  it("로그인하지 않으면 401 · 관리자는 바로 · 자료를 모두 모아 한 화면 자료로", async () => {
    fakeNaver();
    const anonymous = await analyze("고구마");
    expect(anonymous.response.status).toBe(401);
    expect(anonymous.body.error?.code).toBe("SELLER_LOGIN_REQUIRED");
    const token = await adminToken();
    const { response, body } = await analyze("고구마", { Authorization: `Bearer ${token}` });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const data = body.data;
    expect(data.keyword).toBe("고구마");
    expect(data.cached).toBe(false);
    expect(Object.values(data.sources).every((state) => state.status === "ok")).toBe(true);
    expect(data.volume).toEqual({ pc: 14300, mobile: 65300, total: 79600 });
    expect(data.ads).toEqual({ compIdx: "높음", pcClicks: 55.8, mobileClicks: 392.1, pcCtr: 0.39, mobileCtr: 0.6, depth: 15 });
    expect(data.related.map((row) => row.keyword)).toEqual(["꿀고구마", "호박고구마", "감자"]);
    expect(data.related[2]).toMatchObject({ pc: 5, mobile: 40, total: 45 });
    expect(data.trend).toHaveLength(36);
    expect(data.trend!.at(-1)!.month).toBe(trailingMonths(new Date(), 36).months.at(-1));
    expect(data.gender!.female).toBeGreaterThan(70);
    expect(data.gender!.female + data.gender!.male).toBeCloseTo(100, 5);
    expect(data.ages!.map((row) => row.group)).toEqual(["10", "20", "30", "40", "50", "60"]);
    expect(data.ages!.find((row) => row.group === "40")!.share).toBe(35);
    expect(data.clicks).toHaveLength(12);
    expect(Math.max(...data.clicks!.map((point) => point.ratio))).toBe(100);
    expect(data.shop).toMatchObject({ total: 526753, prices: { min: 9900, max: 15900, avg: 12900, median: 12900, count: 3 } });
    expect(data.shop!.categories[0]).toEqual({ name: "고구마", count: 2 });
    expect(data.shop!.items[0]).toMatchObject({ title: "해남 고구마 5kg", price: 15900, mall: "해남농원", image: "https://shopping-phinf.pstatic.net/a.jpg", link: "https://smartstore.naver.com/a" });
    expect(data.shop!.items[1].title).toBe("꿀고구마 & 밤고구마 3kg");
    expect(data.content).toEqual({ blog: 1280000, cafe: 640000 });
    expect(data.usage).toEqual({ used: 0, limit: null });
    // 기록·저장
    const saved = await executeSql("SELECT keyword, hits FROM keyword_analyses");
    expect(saved.rows[0]).toMatchObject({ keyword: "고구마", hits: 1 });
    expect((await executeSql("SELECT count(*) AS count FROM keyword_search_logs")).rows[0].count).toBe(1);

    // 두 번째는 저장한 결과(네이버에 다시 묻지 않음)
    const before = calls.length;
    const again = await analyze("고 구마", { Authorization: `Bearer ${token}` });
    expect(again.body.data.cached).toBe(true);
    expect(calls.length).toBe(before);
    // 관리자 fresh=1은 새로
    await app.request(`/api/keyword/analyze?q=${encodeURIComponent("고구마")}&fresh=1`, { headers: { Authorization: `Bearer ${token}` } });
    expect(calls.length).toBeGreaterThan(before);
  });

  it("개발자센터가 거절하면 NAVER API HUB로 · 쇼핑인사이트만 안 되면 나머지는 그대로(짧게 저장)", async () => {
    fakeNaver({ developers403: ["gender", "age"], hubOk: true });
    const token = await adminToken();
    let result = await analyze("고구마", { Authorization: `Bearer ${token}` });
    expect(result.body.data.sources.shopping.status).toBe("ok");
    expect(calls.some((url) => url.startsWith("https://naverapihub.apigw.ntruss.com/shopping/v1/category/keyword/gender"))).toBe(true);
    expect(result.body.data.gender).not.toBeNull();

    await executeSql("DELETE FROM keyword_analyses");
    resetKeywordAnalysisForTest();
    fakeNaver({ shopping403Everywhere: true, hubOk: true });
    result = await analyze("고구마", { Authorization: `Bearer ${token}` });
    const data = result.body.data;
    expect(data.sources.shopping.status).toBe("failed");
    expect(data.sources.shopping.message).toContain("사용 신청");
    expect(data.gender).toBeNull();
    expect(data.volume?.total).toBe(79600);
    expect(data.sources.trend.status).toBe("ok");
    expect(data.sources.shop.status).toBe("ok");
    // 일부를 못 받은 결과는 2시간만 씀
    await executeSql("UPDATE keyword_analyses SET fetchedAt = ?", [new Date(Date.now() - 3 * 3600_000).toISOString()]);
    const before = calls.length;
    await analyze("고구마", { Authorization: `Bearer ${token}` });
    expect(calls.length).toBeGreaterThan(before);
  });

  it("키가 하나도 없으면 자료마다 '키 없음'으로 200", async () => {
    for (const name of ENV_NAMES) delete process.env[name];
    fakeNaver();
    const token = await adminToken();
    const { response, body } = await analyze("사과", { Authorization: `Bearer ${token}` });
    expect(response.status).toBe(200);
    expect(Object.values(body.data.sources).map((state) => state.status)).toEqual(["missing", "missing", "missing", "missing", "missing"]);
    expect(calls).toHaveLength(0);
  });

  it("잠금을 끄면 누구나(가격 잠금이 켜져 있으면 두고푸드 상품 가격은 빼고) · 회원 하루 한도", async () => {
    fakeNaver();
    await executeSql("INSERT INTO categories (id, name, shippingType, sortOrder, isActive) VALUES ('cat-farm', '🥕 농산', 'domestic', 20, 1) ON CONFLICT(id) DO NOTHING");
    await executeSql("INSERT INTO products (id, productCode, name, imageUrl, supplierName, costPrice, aPrice, generalPrice, salePrice, salePriceMode, shippingType, categoryId, isVisible, isSoldOut, isAlwaysOnSale, displayOrder) VALUES ('p-1', 'PD-1', '해남 꿀 고구마 5kg', NULL, '해남농원', 9000, 15000, 16500, NULL, 'autonomous', 'domestic', 'cat-farm', 1, 0, 1, 1), ('p-2', 'PD-2', '감자 3kg', NULL, '강원농원', 5000, 7000, 8000, NULL, 'autonomous', 'domestic', 'cat-farm', 1, 0, 1, 2)");
    // 2026-12-19 네 번째 요청부터: 잠금 설정은 v2로 저장(v가 없는 예전 설정은 새 기본값 = 모두 잠금) · 가격 잠금은 카카오 키가 있을 때만 걸림
    process.env.KAKAO_REST_API_KEY = "test-rest-key";
    await executeSql("INSERT INTO content_settings (key, value, updatedAt) VALUES ('seller_gate', ?, ?)", [JSON.stringify({ prices: true, keyword: false, encyclopedia: true, partner: true, v: 2 }), new Date().toISOString()]);
    resetSellerMembersForTest();
    const { response, body } = await analyze("꿀고구마");
    expect(response.status).toBe(200);
    expect(body.data.pricesLocked).toBe(true);
    expect(body.data.products).toEqual([{ id: "p-1", name: "해남 꿀 고구마 5kg", imageUrl: null, categoryName: "🥕 농산", isSoldOut: false, generalPrice: null, aPrice: null }]);
    expect(body.data.usage).toEqual({ used: 1, limit: 10 });

    // 로그인한 회원: 하루 50개(같은 검색어는 다시 세지 않음)
    await executeSql("INSERT INTO seller_members (id, provider, providerId, status, termsAgreedAt, privacyAgreedAt, createdAt, updatedAt) VALUES ('m-1', 'kakao', '9001', 'active', ?, ?, ?, ?)", [new Date().toISOString(), new Date().toISOString(), new Date().toISOString(), new Date().toISOString()]);
    const crypto = await import("node:crypto");
    const token = "a".repeat(43);
    await executeSql("INSERT INTO seller_sessions (id, memberId, createdAt, expiresAt) VALUES (?, 'm-1', ?, ?)", [crypto.createHash("sha256").update(token).digest("hex"), new Date().toISOString(), new Date(Date.now() + 86400_000).toISOString()]);
    const cookie = { cookie: `doogo_seller=${token}` };
    const now = new Date().toISOString();
    for (let index = 0; index < KEYWORD_DAILY_LIMIT - 1; index += 1) {
      await executeSql("INSERT INTO keyword_search_logs (memberId, keyword, fresh, createdAt) VALUES ('m-1', ?, 0, ?)", [`검색어${index}`, now]);
    }
    let member = await analyze("고구마", cookie);
    expect(member.response.status).toBe(200);
    expect(member.body.data.usage).toEqual({ used: 50, limit: 50 });
    expect(member.body.data.products).toEqual([expect.objectContaining({ id: "p-1", generalPrice: 16500, aPrice: 15000 })]);
    member = await analyze("고구마", cookie);
    expect(member.response.status).toBe(200);
    const over = await analyze("감자", cookie);
    expect(over.response.status).toBe(429);
    expect(over.body.error?.code).toBe("DAILY_LIMIT");
    expect((await executeSql("SELECT keywordCount FROM seller_members WHERE id = 'm-1'")).rows[0].keywordCount).toBe(2);
    const popular = (await (await app.request("/api/keyword/popular", { headers: cookie })).json()) as { data: { keywords: Array<{ keyword: string; count: number }> } };
    expect(popular.data.keywords[0]).toEqual({ keyword: "고구마", count: 2 });
  });
});
