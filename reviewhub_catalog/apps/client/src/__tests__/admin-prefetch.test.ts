// 관리자 화면 첫 요청 미리 보내기(2026-12-06 관리자 요청 "관리자 페이지 로딩이 느리다 — 많이 잡아먹는 부분을 정확히 찾아 예전처럼 빠르게"):
// index.html 첫 스크립트가 앱 파일을 받는 동안 로그인 확인·관리자 확인·운영 홈 배치·칸 자료를 보내 두고(window.__doogoPrefetch),
// 화면은 같은 주소의 응답을 한 번만 꺼내 씁니다(lib/prefetch-bag.ts · lib/admin-prefetch.ts). 없거나 30초가 지났으면 평소처럼 부릅니다.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { apiFetchPrefetched, writeAdminHomePrefetchHint, ADMIN_HOME_PREFETCH_KEY } from "@/lib/admin-prefetch";
import { fetchWithPrefetch, takePrefetchedUrl, PREFETCH_FRESH_MS } from "@/lib/prefetch-bag";
import { apiUrl } from "@/lib/api-base";
import { salesRangeFor } from "@/pages/admin/sales-widgets";
import { seoulDateKey } from "@repo/shared/supplier-portal";

type Bag = { at: number; items: Record<string, Promise<Response> | undefined> };
const win = window as Window & { __doogoPrefetch?: Bag };

const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]).find((body) => body.includes("__doogoPrefetch"));

type RunOptions = { pathname: string; search?: string; token?: string | null; hint?: unknown; period?: string | null; apiBaseUrl?: string; fetchImpl?: (url: string) => Promise<Response> };
function runInline({ pathname, search = "", token = "tok-123", hint, period = null, apiBaseUrl, fetchImpl }: RunOptions) {
  const store: Record<string, string> = {};
  if (token) store["better-auth-token"] = token;
  if (hint !== undefined) store["doogo:admin-home-prefetch"] = JSON.stringify(hint);
  if (period) store["doogo:admin-home-period"] = period;
  const fakeWindow: Record<string, unknown> = apiBaseUrl ? { __SKYBASE_APP_CONFIG__: { apiBaseUrl } } : {};
  const fetch = vi.fn((url: string) => (fetchImpl ? fetchImpl(url) : Promise.resolve(new Response("{}"))));
  new Function("window", "location", "localStorage", "fetch", inlineScript as string)(
    fakeWindow,
    { pathname, search, origin: "https://doogofood.site" },
    { getItem: (key: string) => store[key] ?? null },
    fetch
  );
  const urls = fetch.mock.calls.map(([url]) => String(url));
  const headers = fetch.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1]?.headers);
  return { urls, headers, bag: fakeWindow.__doogoPrefetch as Bag | undefined };
}

const site = (path: string) => `https://doogofood.site/api${path}`;

beforeEach(() => {
  apiFetch.mockReset();
  apiFetch.mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: { from: "apiFetch" } })));
  delete win.__doogoPrefetch;
  window.localStorage.clear();
});

afterEach(() => {
  delete win.__doogoPrefetch;
  vi.useRealTimers();
});

describe("index.html 첫 스크립트 — 관리자 화면 첫 요청 미리 보내기", () => {
  it("운영 홈(/admin/home): 로그인 확인·관리자 확인·메뉴 숫자·배치·동기화 상태·기본 3칸 자료(발주오라 숫자·이번 달 판매)를 한꺼번에, 로그인 표를 붙여 보냅니다", () => {
    expect(inlineScript).toBeTruthy();
    const today = seoulDateKey();
    const { urls, headers, bag } = runInline({ pathname: "/admin/home" });
    expect(urls).toEqual([
      site("/auth/get-session"),
      site("/me/profile"),
      site("/catalog/admin/supplier-requests/summary"),
      site("/catalog/admin/home-layout"),
      site("/baljuora/admin/ops-sync"),
      site("/baljuora/admin/sales/official"),
      site(`/baljuora/admin/sales/summary?from=${today.slice(0, 7)}-01&to=${today}`)
    ]);
    expect(headers.every((value) => (value as Record<string, string>).Authorization === "Bearer tok-123")).toBe(true);
    expect(Object.keys(bag?.items ?? {})).toEqual(urls);
  });

  it("운영 홈이 적어 둔 칸 자료만 보냅니다(상품 현황·매출처 칸이 있고 발주오라·판매 칸이 없는 배치)", () => {
    const { urls } = runInline({ pathname: "/admin/home/", hint: { official: false, sales: false, overview: true, members: true } });
    expect(urls).toEqual([site("/auth/get-session"), site("/me/profile"), site("/catalog/admin/supplier-requests/summary"), site("/catalog/admin/home-layout"), site("/baljuora/admin/ops-sync"), site("/catalog/admin/overview"), site("/catalog/admin/member-stats")]);
  });

  it("판매 기간(오늘·이번 주)은 운영 홈 판매 칸과 같은 규칙(salesRangeFor)으로 — 날짜가 달라도 같은 주소", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const at of ["2026-12-06T03:00:00Z", "2026-11-30T15:30:00Z", "2026-12-01T14:59:00Z", "2027-01-03T16:00:00Z"]) {
      vi.setSystemTime(new Date(at));
      const today = seoulDateKey();
      for (const period of ["today", "week", "month"] as const) {
        const range = salesRangeFor(period, today);
        const { urls } = runInline({ pathname: "/admin/home", period });
        expect(urls.at(-1)).toBe(site(`/baljuora/admin/sales/summary?from=${range.from}&to=${range.to}`));
      }
    }
  });

  it("다른 관리자 메뉴는 로그인 확인·관리자 확인·메뉴 숫자만, 로그인 화면·공개 화면·로그인 표 없음·로그인 연결 주소는 아무것도 보내지 않습니다", () => {
    expect(runInline({ pathname: "/admin/products" }).urls).toEqual([site("/auth/get-session"), site("/me/profile"), site("/catalog/admin/supplier-requests/summary")]);
    expect(runInline({ pathname: "/admin" }).urls).toEqual([]);
    expect(runInline({ pathname: "/admin/" }).urls).toEqual([]);
    expect(runInline({ pathname: "/" }).urls).toEqual([]);
    expect(runInline({ pathname: "/supplier/home" }).urls).toEqual([]);
    expect(runInline({ pathname: "/admin/home", token: null }).urls).toEqual([]);
    expect(runInline({ pathname: "/admin/home", search: "?login_token=abc&ts=1" }).bag).toBeUndefined();
  });

  it("API 주소 설정(app-config.js)이 있으면 그 주소로, 요청이 실패해도 스크립트는 오류 없이 끝납니다", async () => {
    const { urls } = runInline({ pathname: "/admin/products", apiBaseUrl: "https://api.example.test/" });
    expect(urls).toEqual(["https://api.example.test/api/auth/get-session", "https://api.example.test/api/me/profile", "https://api.example.test/api/catalog/admin/supplier-requests/summary"]);
    const failing = runInline({ pathname: "/admin/products", fetchImpl: () => Promise.reject(new TypeError("offline")) });
    // 받아 쓰는 쪽에는 실패가 그대로 전해짐(평소 요청과 같은 오류 처리)
    await expect(failing.bag?.items[site("/me/profile")]).rejects.toThrow("offline");
  });
});

describe("미리 부른 응답 받아 쓰기(lib/prefetch-bag.ts · lib/admin-prefetch.ts)", () => {
  it("같은 주소의 응답을 한 번만 쓰고, 다음에는 평소처럼 apiFetch로 부릅니다", async () => {
    const prefetched = new Response(JSON.stringify({ ok: true, data: { from: "prefetch" } }));
    win.__doogoPrefetch = { at: Date.now(), items: { [apiUrl("/me/profile")]: Promise.resolve(prefetched) } };
    expect(await apiFetchPrefetched("/me/profile")).toBe(prefetched);
    expect(apiFetch).not.toHaveBeenCalled();
    await apiFetchPrefetched("/me/profile");
    expect(apiFetch).toHaveBeenCalledWith("/me/profile");
  });

  it("30초가 지난 응답·GET이 아닌 요청·없는 주소는 쓰지 않습니다", async () => {
    win.__doogoPrefetch = { at: Date.now() - PREFETCH_FRESH_MS - 1, items: { [apiUrl("/catalog/admin/home-layout")]: Promise.resolve(new Response("{}")) } };
    await apiFetchPrefetched("/catalog/admin/home-layout", { silent: true });
    expect(apiFetch).toHaveBeenCalledTimes(1);
    win.__doogoPrefetch = { at: Date.now(), items: { [apiUrl("/catalog/admin/home-layout")]: Promise.resolve(new Response("{}")) } };
    await apiFetchPrefetched("/catalog/admin/home-layout", { method: "PUT", body: "{}" });
    expect(apiFetch).toHaveBeenCalledTimes(2);
    // PUT은 미리 부른 응답을 꺼내지 않아 GET이 그대로 씀
    expect(takePrefetchedUrl(apiUrl("/catalog/admin/home-layout"))).not.toBeNull();
    expect(takePrefetchedUrl(apiUrl("/nothing"))).toBeNull();
  });

  it("로그인 확인(better-auth fetch)도 같은 주소의 GET이면 미리 부른 응답을 한 번 씁니다(빈 ? 꼬리는 같은 주소)", async () => {
    const realFetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("net"));
    const session = new Response(JSON.stringify({ session: { id: "s" } }));
    win.__doogoPrefetch = { at: Date.now(), items: { [apiUrl("/auth/get-session")]: Promise.resolve(session) } };
    expect(await fetchWithPrefetch(`${apiUrl("/auth/get-session")}?`, { method: "GET" })).toBe(session);
    expect(realFetch).not.toHaveBeenCalled();
    await fetchWithPrefetch(apiUrl("/auth/get-session"));
    await fetchWithPrefetch(apiUrl("/auth/sign-out"), { method: "POST" });
    expect(realFetch).toHaveBeenCalledTimes(2);
    realFetch.mockRestore();
  });

  it("운영 홈이 적어 두는 미리 보낼 자료(이 기기에만)", () => {
    writeAdminHomePrefetchHint({ official: true, sales: false, overview: true, members: false });
    expect(JSON.parse(window.localStorage.getItem(ADMIN_HOME_PREFETCH_KEY) ?? "null")).toEqual({ official: true, sales: false, overview: true, members: false });
  });
});
