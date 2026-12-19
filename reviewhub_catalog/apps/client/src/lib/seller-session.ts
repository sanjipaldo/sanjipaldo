// 위탁셀러 카카오 1초 회원가입 · 로그인 상태(2026-12-19). 공개 화면 위 줄(로그인 칩)·가격 잠금·키워드 분석이 같이 씁니다.
// 로그인은 서버 쿠키(doogo_seller, HttpOnly)로만 하고, 이 파일은 상태(/api/seller-auth/me)를 한 번 받아 나눠 씁니다.
// 로그인·로그아웃·가입 마무리 뒤에는 가격이 들어 있는 화면 자료를 다시 받아야 해서 화면을 새로 엽니다.
import { useEffect, useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/api";
import { apiUrl } from "@/lib/api-base";
import type { SellerMeView, SellerStatusView } from "@repo/shared/keyword-analysis";

// 로그인 창을 연 까닭(창 첫 줄 글·혜택 줄이 바뀜). 2026-12-19 네 번째 요청: 백과사전·입점 신청도 카카오 회원만.
export type SellerLoginReason = "price" | "keyword" | "menu" | "encyclopedia" | "partner";
export const SELLER_LOGIN_EVENT = "doogo:seller-login";
export const SELLER_ACCOUNT_EVENT = "doogo:seller-account";

type Store = { status: SellerStatusView | null; loading: boolean; failed: boolean };
let store: Store = { status: null, loading: false, failed: false };
const listeners = new Set<() => void>();
let inflight: Promise<SellerStatusView | null> | null = null;

function emit(next: Store) {
  store = next;
  for (const listener of listeners) listener();
}

export async function refreshSellerStatus(): Promise<SellerStatusView | null> {
  if (inflight) return inflight;
  emit({ ...store, loading: true });
  inflight = (async () => {
    try {
      const response = await apiFetch("/seller-auth/me", { silent: true, cache: "no-store" });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: SellerStatusView } | null;
      const status = response.ok && payload?.ok && payload.data ? payload.data : null;
      emit({ status, loading: false, failed: !status });
      return status;
    } catch {
      emit({ ...store, loading: false, failed: true });
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 지금 알고 있는 셀러 상태(이벤트 처리처럼 화면을 다시 그리기 전에 읽을 때) */
export function sellerStatusNow(): SellerStatusView | null {
  return store.status;
}

// 상태를 받을 때까지 기다리는 약속(한 번만 만듦) — 백과사전 잠금(seller-lock.tsx)이 React use()로 화면을 잠깐 멈춰 둘 때 씁니다.
let statusWait: Promise<void> | null = null;
export function waitForSellerStatus(): Promise<void> {
  if (statusWait) return statusWait;
  statusWait = new Promise<void>((resolve) => {
    const check = () => {
      if (!store.status && !store.failed) return;
      listeners.delete(check);
      resolve();
    };
    listeners.add(check);
    if (!store.loading) void refreshSellerStatus();
    check();
  });
  return statusWait;
}

// 화면이 처음 쓸 때 한 번 받습니다.
export function useSellerStatus() {
  const snapshot = useSyncExternalStore(subscribe, () => store, () => store);
  useEffect(() => {
    if (!store.status && !store.loading && !store.failed) void refreshSellerStatus();
  }, []);
  return snapshot;
}

/** 테스트용 */
export function setSellerStatusForTest(status: SellerStatusView | null) {
  inflight = null;
  emit({ status, loading: false, failed: false });
}

export const sellerSignedIn = (status: SellerStatusView | null | undefined): status is SellerStatusView & { member: SellerMeView } =>
  Boolean(status?.member?.consented);

// 로그인 창 열기(가격 칸·키워드 분석·위 줄 버튼이 부름)
export function openSellerLogin(reason: SellerLoginReason = "menu") {
  window.dispatchEvent(new CustomEvent(SELLER_LOGIN_EVENT, { detail: reason }));
}

export function openSellerAccount() {
  window.dispatchEvent(new CustomEvent(SELLER_ACCOUNT_EVENT));
}

// 카카오 로그인 화면으로(로그인 뒤 지금 화면으로 돌아옴)
export function sellerKakaoLoginUrl(returnPath?: string) {
  const back = returnPath ?? `${window.location.pathname}${window.location.search}`;
  return apiUrl(`/seller-auth/kakao/start?return=${encodeURIComponent(back)}`);
}

export function startKakaoLogin(returnPath?: string) {
  window.location.assign(sellerKakaoLoginUrl(returnPath));
}

// 입점 신청(2026-12-19 네 번째 요청 "입점하는 것조차 회원가입을 하고 신청"): 로그인하고 돌아오면 신청서가 바로 열리게
// 돌아올 주소에 ?open=partner를 붙입니다. 공개 화면 틀(PublicCatalog PageFrame)이 회원이면 신청서를 열고 이 표시를 지웁니다.
export const PARTNER_OPEN_PARAM = "open";
export const PARTNER_OPEN_VALUE = "partner";

export function partnerReturnPath() {
  const params = new URLSearchParams(window.location.search);
  params.set(PARTNER_OPEN_PARAM, PARTNER_OPEN_VALUE);
  return `${window.location.pathname}?${params.toString()}`;
}

/** 주소에 입점 신청 표시(?open=partner)가 있으면 그 표시를 뺀 나머지 쿼리(…?a=1 또는 "")를, 없으면 null */
export function searchWithoutPartnerOpen(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get(PARTNER_OPEN_PARAM) !== PARTNER_OPEN_VALUE) return null;
  params.delete(PARTNER_OPEN_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

export type SellerLoginResult = "welcome" | "ok" | "cancel" | "blocked" | "expired" | "error" | "unready";
const LOGIN_RESULTS: SellerLoginResult[] = ["welcome", "ok", "cancel", "blocked", "expired", "error", "unready"];

// 카카오에서 돌아온 결과(#seller-login=…)를 한 번 읽고 주소에서 지웁니다.
export function takeSellerLoginResult(): SellerLoginResult | null {
  const match = window.location.hash.match(/^#seller-login=([a-z]+)$/);
  if (!match) return null;
  const result = LOGIN_RESULTS.includes(match[1] as SellerLoginResult) ? (match[1] as SellerLoginResult) : null;
  try {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  } catch {
    // 주소를 못 바꿔도 결과는 씁니다.
  }
  return result;
}

async function postJson(path: string, method: "POST" | "PUT", body?: unknown) {
  const response = await apiFetch(path, {
    method,
    silent: true,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
  if (!response.ok || !payload?.ok) throw new Error(payload?.error?.message ?? "잠시 뒤 다시 시도해 주세요.");
  return payload;
}

export async function submitSellerConsent(marketing: boolean) {
  await postJson("/seller-auth/consent", "POST", { terms: true, privacy: true, marketing });
}

export async function updateSellerMarketing(agreed: boolean) {
  await postJson("/seller-auth/marketing", "PUT", { agreed });
  await refreshSellerStatus();
}

export async function sellerLogout() {
  await postJson("/seller-auth/logout", "POST");
}

export async function sellerWithdraw() {
  await postJson("/seller-auth/withdraw", "POST");
}

// 가격이 든 화면 자료를 다시 받게 새로 엽니다(로그인 상태가 바뀐 뒤). 새로 연 뒤 보여 줄 알림은 이 탭에만 잠깐 적어 둡니다.
export const SELLER_NOTE_KEY = "doogo:seller-note";
let reloadPage = () => window.location.reload();

/** 테스트용: 화면 새로 열기 대신 부를 함수 */
export function setSellerReloadForTest(next: () => void) {
  reloadPage = next;
}

export function reloadForSellerChange(note?: string) {
  if (note) {
    try {
      window.sessionStorage.setItem(SELLER_NOTE_KEY, note);
    } catch {
      // 저장이 막혀도 새로 열기는 합니다.
    }
  }
  reloadPage();
}

export function takeSellerNote(): string | null {
  try {
    const note = window.sessionStorage.getItem(SELLER_NOTE_KEY);
    if (note) window.sessionStorage.removeItem(SELLER_NOTE_KEY);
    return note;
  } catch {
    return null;
  }
}
