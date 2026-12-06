// 관리자 화면 첫 요청을 한꺼번에(2026-12-06 관리자 요청 "관리자 페이지 로딩이 느리다 — 많이 잡아먹는 부분을 정확히 찾아 예전처럼 빠르게").
// 예전에는 앱 파일을 다 읽은 뒤에야 로그인 확인(get-session) → 관리자 확인(/me/profile) → 운영 홈 숫자(overview, 보이는 칸이 쓰지 않아도) →
// 운영 홈 코드 → 칸 배치 → 칸 자료를 하나씩 차례로 불러, 한국 ↔ 미국 서버 왕복(약 0.2초 + 서버 시간)이 5~6번 쌓였습니다.
// 이제 index.html 첫 스크립트가 앱 파일을 받는 동안 이 요청들을 함께 보내고(lib/prefetch-bag.ts), 화면은 같은 응답을 한 번만 받아 씁니다.
// 권한은 그대로: 서버가 요청마다 관리자 로그인을 확인하고, 화면은 로그인 확인(AdminGuard)이 끝난 뒤에만 그립니다.
import { apiFetch, type ApiFetchInit } from "@/lib/api";
import { takePrefetchedApi } from "@/lib/prefetch-bag";

/** 운영 홈이 지금 배치에 필요한 자료를 적어 두는 곳 — index.html 첫 스크립트가 읽어 미리 부릅니다(이 기기에만). */
export const ADMIN_HOME_PREFETCH_KEY = "doogo:admin-home-prefetch";

export type AdminHomePrefetchHint = { official: boolean; sales: boolean; overview: boolean; members: boolean };

/** 미리 부른 응답이 있으면 그것을(한 번만), 없으면 apiFetch로 평소처럼 */
export function apiFetchPrefetched(path: string, init?: ApiFetchInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const hit = method === "GET" ? takePrefetchedApi(path) : null;
  if (hit) return hit;
  return init === undefined ? apiFetch(path) : apiFetch(path, init);
}

export function writeAdminHomePrefetchHint(hint: AdminHomePrefetchHint) {
  try {
    window.localStorage.setItem(ADMIN_HOME_PREFETCH_KEY, JSON.stringify(hint));
  } catch {
    // 저장이 막힌 브라우저는 미리 부르기만 못 합니다(화면은 평소처럼 부름).
  }
}
