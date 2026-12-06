// 미리 부른 응답 보관함(2026-12-06 관리자 요청 "관리자 페이지 로딩이 느리다 — 많이 잡아먹는 부분을 정확히 찾아 예전처럼 빠르게").
// index.html 첫 스크립트가 앱 파일(약 2.4MB)을 받고 읽는 동안 관리자 화면 첫 요청(로그인 확인·관리자 확인·운영 홈 배치·칸 자료)을
// 먼저 보내 window.__doogoPrefetch에 둡니다. 화면은 같은 주소(URL)의 응답을 한 번만 꺼내 쓰고, 없거나 30초가 지났으면 평소처럼 부릅니다.
// 이 파일은 다른 파일을 불러오지 않습니다(lib/auth.ts가 써서, 서로 불러오는 고리가 생기지 않게).
// 직접 fetch: better-auth(로그인 확인)가 원래 하던 요청을 그대로 넘기는 통로라 apiFetch 대신 fetch를 씁니다(eslint 규칙 예외, lib/api.ts와 같이).
export const PREFETCH_FRESH_MS = 30_000;

type PrefetchBag = { at: number; items: Record<string, Promise<Response> | undefined> };
type RuntimeWindow = Window & { __doogoPrefetch?: PrefetchBag; __SKYBASE_APP_CONFIG__?: { apiBaseUrl?: string } };

function bag(): PrefetchBag | null {
  if (typeof window === "undefined") return null;
  const value = (window as RuntimeWindow).__doogoPrefetch;
  return value && value.items ? value : null;
}

function normalizeUrl(url: string) {
  return url.endsWith("?") ? url.slice(0, -1) : url;
}

/** 미리 부른 응답을 한 번만 꺼냅니다(꺼내면 지움). 없거나 오래됐으면 null → 평소처럼 부르세요. */
export function takePrefetchedUrl(url: string): Promise<Response> | null {
  const store = bag();
  if (!store) return null;
  const key = normalizeUrl(url);
  const hit = store.items[key];
  if (!hit) return null;
  delete store.items[key];
  return Date.now() - store.at > PREFETCH_FRESH_MS ? null : hit;
}

/**
 * API 경로("/me/profile")로 꺼내기. 주소 만드는 규칙은 lib/api-base.ts apiUrl과 같습니다(빌드 때 주소 > app-config.js > 같은 사이트) —
 * 보관함이 있을 때만 계산해, 보관함이 없는 화면·시험에서는 window.location을 읽지 않습니다.
 */
export function takePrefetchedApi(path: string): Promise<Response> | null {
  if (!bag()) return null;
  const config = (window as RuntimeWindow).__SKYBASE_APP_CONFIG__ ?? {};
  const raw = import.meta.env.VITE_API_BASE_URL ?? config.apiBaseUrl ?? "";
  const base = String(raw || window.location.origin).replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const apiPath = normalizedPath === "/api" || normalizedPath.startsWith("/api/") ? normalizedPath : `/api${normalizedPath}`;
  return takePrefetchedUrl(`${base}${apiPath}`);
}

/** better-auth fetch 대신 쓰기: GET이고 미리 부른 응답이 있으면 그것을, 아니면 그대로 fetch. */
export function fetchWithPrefetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method === "GET") {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const hit = takePrefetchedUrl(url);
    if (hit) return hit;
  }
  return fetch(input, init);
}
