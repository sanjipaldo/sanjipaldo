// 위탁셀러 회원가입 · 로그인 상태(2026-12-19 카카오 1초 회원가입 → 2026-12-20 아이디·비밀번호 일반 회원가입이 기본).
// 공개 화면 위 줄(로그인 칩)·가격 잠금·키워드 분석·백과사전·입점 신청이 같이 씁니다.
// 로그인은 서버 쿠키(doogo_seller, HttpOnly)로만 하고, 이 파일은 상태(/api/seller-auth/me)를 한 번 받아 나눠 씁니다.
// 가입·로그인·로그아웃 뒤에는 가격이 들어 있는 화면 자료를 다시 받아야 해서 화면을 새로 엽니다.
import { useEffect, useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/api";
import { apiUrl } from "@/lib/api-base";
import type { SellerMeView, SellerStatusView } from "@repo/shared/keyword-analysis";
import { sellerDisplayName, type SellerSignupField, type SellerSignupInput } from "@repo/shared/seller-account";

// 로그인 창을 연 까닭(창 첫 줄 글·혜택 줄이 바뀜). 2026-12-19 네 번째 요청: 백과사전·입점 신청도 회원만.
export type SellerLoginReason = "price" | "keyword" | "menu" | "encyclopedia" | "partner" | "picks";
// 로그인 창에서 처음 보여 줄 칸(간편 회원가입 · 로그인 · 2026-12-24 아이디·비밀번호 찾기)
export type SellerAuthTab = "join" | "login" | "find";
const SELLER_AUTH_TABS: SellerAuthTab[] = ["join", "login", "find"];
export type SellerLoginRequest = { reason: SellerLoginReason; tab?: SellerAuthTab };
export const SELLER_LOGIN_EVENT = "doogo:seller-login";
export const SELLER_ACCOUNT_EVENT = "doogo:seller-account";

type Store = { status: SellerStatusView | null; loading: boolean; failed: boolean };
let store: Store = { status: null, loading: false, failed: false };
const listeners = new Set<() => void>();
let inflight: Promise<SellerStatusView | null> | null = null;

function emit(next: Store) {
  store = next;
  // 상태를 받았거나 못 받았으면 index.html 첫 스크립트가 붙인 '로그인 잠깐 숨김' 표시를 뗍니다(아래 SELLER_HINT_CLASS).
  if (next.status || next.failed) clearSellerHintMark();
  for (const listener of listeners) listener();
}

// 위 줄 로그인 칩을 화면과 함께 바로(2026-12-28 관리자 요청 "로그인 버튼이 조금 늦게 떠서, 딱 들어가면 로그인 버튼 바로 뜰 수 있게"):
// 예전에는 상태(/api/seller-auth/me)를 받을 때까지 칩 자리를 비워 둬서(앱 파일 받기 → 화면 → 상태 요청 → 답) 휴대폰에서 늦게 떴습니다.
// 이제 상태를 받기 전에는 손님처럼 '로그인'을 바로 그리고(미리 그린 홈 HTML에도 들어가 첫 화면부터 보임), 이 기기에서 지난번에
// 회원이었으면 그때 이름·프로필 사진으로 회원 칩을 먼저 그립니다(상태를 받으면 서버 값으로 바로 맞추고 이 기억도 고침).
// 기억에는 보이는 이름·사진 주소·적은 때만 넣고 아이디·연락처·비밀번호는 넣지 않습니다. 로그아웃·탈퇴하면 지웁니다.
// 같은 규칙: index.html 첫 스크립트 — 기억이 있으면 <html class="seller-hint">로 미리 그린 '로그인'을 상태를 받을 때까지 숨김
// (회원에게 '로그인'이 깜빡이지 않게, CSS components/seller/seller-auth.css).
export const SELLER_HINT_KEY = "doogo:seller-hint";
export const SELLER_HINT_CLASS = "seller-hint";
/** 로그인 쿠키(doogo_seller)와 같은 60일 — 더 오래된 기억은 쓰지 않습니다. */
export const SELLER_HINT_MAX_DAYS = 60;
const DAY_MS = 86_400_000;

export type SellerHint = { kind: "member"; name: string; image: string | null } | { kind: "pending" };
type StoredSellerHint = { kind?: unknown; name?: unknown; image?: unknown; at?: unknown };

/** 이 기기에 적어 둔 지난번 회원 모습 — 없거나 60일이 지났거나 모양이 틀리면 null(index.html 첫 스크립트와 같은 규칙) */
export function parseSellerHint(raw: string | null, now = Date.now()): SellerHint | null {
  if (!raw) return null;
  let value: StoredSellerHint | null = null;
  try {
    value = JSON.parse(raw) as StoredSellerHint | null;
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || typeof value.at !== "number") return null;
  const age = now - value.at;
  if (age < -DAY_MS || age > SELLER_HINT_MAX_DAYS * DAY_MS) return null;
  if (value.kind === "pending") return { kind: "pending" };
  if (value.kind !== "member" || typeof value.name !== "string" || !value.name.trim()) return null;
  const image = typeof value.image === "string" && /^https?:\/\//i.test(value.image) ? value.image : null;
  return { kind: "member", name: value.name.trim().slice(0, 40), image };
}

function storedSellerHint(): string | null {
  try {
    return window.localStorage.getItem(SELLER_HINT_KEY);
  } catch {
    return null;
  }
}

// useSyncExternalStore가 같은 값이면 같은 객체를 받게(저장된 글자가 바뀔 때만 다시 읽음)
let hintRaw: string | null | undefined;
let hintValue: SellerHint | null = null;
function hintSnapshot(): SellerHint | null {
  const raw = storedSellerHint();
  if (raw !== hintRaw) {
    hintRaw = raw;
    hintValue = parseSellerHint(raw);
  }
  return hintValue;
}

/** 지금 이 기기에 적어 둔 지난번 회원 모습(상태를 받기 전에 누른 칩을 어떻게 열지 정할 때 — SellerAuthHost) */
export function readSellerHint(): SellerHint | null {
  return hintSnapshot();
}

function rememberSellerHint(status: SellerStatusView) {
  const member = status.member;
  try {
    if (member?.consented) {
      window.localStorage.setItem(SELLER_HINT_KEY, JSON.stringify({ kind: "member", name: sellerDisplayName(member), image: member.profileImage ?? null, at: Date.now() }));
    } else if (member) {
      window.localStorage.setItem(SELLER_HINT_KEY, JSON.stringify({ kind: "pending", at: Date.now() }));
    } else {
      window.localStorage.removeItem(SELLER_HINT_KEY);
    }
  } catch {
    // 저장이 막혀도 칩은 받은 상태대로 그립니다.
  }
}

/** 로그아웃·탈퇴: 다음에 열 때 회원 칩을 먼저 그리지 않게 기억을 지웁니다. */
export function forgetSellerHint() {
  try {
    window.localStorage.removeItem(SELLER_HINT_KEY);
  } catch {
    // 저장이 막혔으면 지울 것도 없습니다.
  }
}

function clearSellerHintMark() {
  if (typeof document === "undefined") return;
  document.documentElement.classList.remove(SELLER_HINT_CLASS);
}

export async function refreshSellerStatus(): Promise<SellerStatusView | null> {
  if (inflight) return inflight;
  emit({ ...store, loading: true });
  inflight = (async () => {
    try {
      const response = await apiFetch("/seller-auth/me", { silent: true, cache: "no-store" });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: SellerStatusView } | null;
      const status = response.ok && payload?.ok && payload.data ? payload.data : null;
      if (status) rememberSellerHint(status);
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

/**
 * 관리자가 비밀번호를 초기화해 임시 비밀번호로 로그인한 아이디 회원인지(2026-12-24) — 그동안은 닫을 수 없는
 * '새 비밀번호를 정해 주세요' 창이 먼저 뜨고(SellerAuthHost), 공지 팝업(SitePopupHost)은 기다립니다.
 */
export function sellerMustChangePassword(status: SellerStatusView | null | undefined): boolean {
  const member = status?.member;
  return Boolean(member?.tempPassword && member.provider === "local" && member.username);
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

/** 상태를 아직 받지 못했고(받는 중이거나 시작 전) 실패하지도 않았는지 */
export function sellerStatusUnknown(): boolean {
  return !store.status && !store.failed;
}

/** 위 줄 칩·더보기 회원 칸이 그릴 모습 */
export type SellerChipView = { kind: "member"; name: string; image: string | null } | { kind: "pending" } | { kind: "guest" };

/**
 * 받은 상태가 있으면 그대로(회원 · 가입 마무리 전 · 손님), 받지 못했으면 손님('로그인'),
 * 받기 전이면 이 기기 기억(지난번 회원 모습) — 기억도 없으면 손님('로그인'을 바로 — 2026-12-28).
 */
export function sellerChipViewOf(status: SellerStatusView | null, failed: boolean, hint: SellerHint | null): SellerChipView {
  const member = status?.member;
  if (member?.consented) return { kind: "member", name: sellerDisplayName(member), image: member.profileImage ?? null };
  if (member) return { kind: "pending" };
  if (status || failed || !hint) return { kind: "guest" };
  return hint.kind === "member" ? { kind: "member", name: hint.name, image: hint.image } : { kind: "pending" };
}

/**
 * 위 줄 칩·더보기 회원 칸이 쓰는 모습(2026-12-28). 서버에서 미리 그린 홈 HTML과 그 HTML을 이어받는 첫 그림(hydrate)은
 * 기억을 읽지 않은 손님 모습이라 서로 같고, 이어받은 바로 뒤 기억이 있으면 회원 칩으로 다시 그립니다.
 */
export function useSellerChip(): { status: SellerStatusView | null; view: SellerChipView } {
  const { status, failed } = useSellerStatus();
  const hint = useSyncExternalStore(subscribe, hintSnapshot, () => null);
  return { status, view: sellerChipViewOf(status, failed, hint) };
}

/** 테스트용 */
export function setSellerStatusForTest(status: SellerStatusView | null) {
  inflight = null;
  emit({ status, loading: false, failed: false });
}

export const sellerSignedIn = (status: SellerStatusView | null | undefined): status is SellerStatusView & { member: SellerMeView } =>
  Boolean(status?.member?.consented);

// 로그인 창 열기(가격 칸·키워드 분석·위 줄 버튼이 부름) — tab을 주면 그 칸부터(안 주면 이 기기에서 로그인한 적이 있으면 로그인, 없으면 간편 회원가입)
export function openSellerLogin(reason: SellerLoginReason = "menu", tab?: SellerAuthTab) {
  const detail: SellerLoginRequest = tab ? { reason, tab } : { reason };
  window.dispatchEvent(new CustomEvent(SELLER_LOGIN_EVENT, { detail }));
}

/** 로그인 창 열기 알림 → 까닭·처음 칸(예전처럼 까닭 글자만 보낸 알림도 받음) */
export function sellerLoginRequestOf(detail: unknown): SellerLoginRequest {
  if (typeof detail === "string") return { reason: detail as SellerLoginReason };
  const value = (detail && typeof detail === "object" ? detail : {}) as Partial<SellerLoginRequest>;
  return { reason: value.reason ?? "menu", ...(value.tab && SELLER_AUTH_TABS.includes(value.tab) ? { tab: value.tab } : {}) };
}

// 공개 화면 틀(PageFrame)이 없는 화면(비밀번호 재설정 페이지)에서 로그인 창을 그 칸으로 열 때: 첫 화면 주소 뒤 #seller-open=find
const SELLER_OPEN_HASH = "seller-open";
export const sellerOpenHref = (tab: SellerAuthTab, path = "/") => `${path}#${SELLER_OPEN_HASH}=${tab}`;

/** 주소 뒤 #seller-open=… 을 한 번 읽고 지웁니다(SellerAuthHost가 로그인 창을 그 칸으로 엶). */
export function takeSellerOpenRequest(): SellerAuthTab | null {
  const match = window.location.hash.match(new RegExp(`^#${SELLER_OPEN_HASH}=([a-z]+)$`));
  if (!match || !SELLER_AUTH_TABS.includes(match[1] as SellerAuthTab)) return null;
  try {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  } catch {
    // 주소를 못 바꿔도 창은 엽니다.
  }
  return match[1] as SellerAuthTab;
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

// 아이디·비밀번호 일반 회원가입(2026-12-20) ───────────────────────────

/** 서버가 막은 까닭 — field가 있으면 가입 창이 그 칸 아래에 보여 줍니다. */
export class SellerAuthError extends Error {
  constructor(message: string, readonly code?: string, readonly field?: SellerSignupField) {
    super(message);
    this.name = "SellerAuthError";
  }
}

async function authRequest<T>(path: string, method: "POST" | "PUT", body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await apiFetch(path, { method, silent: true, cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new SellerAuthError("인터넷 연결을 확인하고 다시 눌러 주세요.");
  }
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { code?: string; message?: string; field?: SellerSignupField } } | null;
  if (!response.ok || !payload?.ok) throw new SellerAuthError(payload?.error?.message ?? "잠시 뒤 다시 시도해 주세요.", payload?.error?.code, payload?.error?.field);
  return payload.data as T;
}

export async function checkSellerUsername(username: string): Promise<{ available: boolean; message: string }> {
  const response = await apiFetch(`/seller-auth/check-id?u=${encodeURIComponent(username)}`, { silent: true, cache: "no-store" });
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: { available: boolean; message: string } } | null;
  if (!response.ok || !payload?.ok || !payload.data) throw new SellerAuthError("아이디를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.");
  return payload.data;
}

export async function sellerSignup(input: SellerSignupInput & { website?: string }) {
  await authRequest("/seller-auth/signup", "POST", input);
}

export async function sellerLogin(username: string, password: string): Promise<{ temp: boolean }> {
  const data = await authRequest<{ temp?: boolean }>("/seller-auth/login", "POST", { username, password });
  return { temp: Boolean(data?.temp) };
}

/**
 * 비밀번호 바꾸기 — 내 정보에서는 지금 비밀번호를 함께 보냅니다.
 * 관리자가 초기화한 임시 비밀번호로 로그인한 동안('새 비밀번호를 정해 주세요' 창)은 current를 비워 보내면 서버가 지금 비밀번호를 묻지 않습니다.
 */
export async function changeSellerPassword(current: string, next: string) {
  await authRequest("/seller-auth/password", "PUT", current ? { current, next } : { next });
  await refreshSellerStatus();
}

// 아이디·비밀번호 찾기(2026-12-24 관리자 요청 "비밀번호 초기화 하는것도 있어야 할 것 같고") ─────────────
// 로그인 창 '아이디·비밀번호 찾기' → 가입한 이메일로 재설정 링크(/account/reset#t=…, 30분 · 한 번만) → 새 비밀번호 → 이 기기 로그인.

/** 가입한 이메일(+ 아이디, 모르면 비움)로 재설정 메일 — 맞는 회원이 있든 없든 서버의 답은 늘 같습니다. */
export async function requestSellerPasswordReset(input: { email: string; username?: string; website?: string }): Promise<{ message: string }> {
  return authRequest<{ message: string }>("/seller-auth/password-reset/request", "POST", input);
}

/** 재설정 페이지가 처음 열릴 때: 아직 쓸 수 있는 링크인지 + 어느 아이디인지 */
export async function checkSellerPasswordReset(token: string): Promise<{ username: string; expiresAt: string }> {
  return authRequest<{ username: string; expiresAt: string }>("/seller-auth/password-reset/check", "POST", { token });
}

/** 새 비밀번호로 바꾸기 — 서버가 그 회원의 다른 로그인을 모두 끝내고 이 기기만 로그인시킵니다. */
export async function completeSellerPasswordReset(token: string, password: string): Promise<void> {
  await authRequest("/seller-auth/password-reset", "POST", { token, password });
  await refreshSellerStatus();
}

// 이 기기에서 마지막으로 로그인한 아이디(다음에 로그인 칸을 먼저 보여 주고 아이디를 채워 둠 — 비밀번호는 저장하지 않음)
export const SELLER_LAST_ID_KEY = "doogo:seller-last-id";

export function rememberedSellerId(): string {
  try {
    return window.localStorage.getItem(SELLER_LAST_ID_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberSellerId(username: string) {
  try {
    window.localStorage.setItem(SELLER_LAST_ID_KEY, username.trim().toLowerCase());
  } catch {
    // 저장이 막혀도 로그인은 됩니다.
  }
}

/** 가입·로그인을 마친 뒤: 입점 신청에서 열었으면 신청서가 바로 열리는 주소로, 아니면 지금 화면을 새로 엽니다(가격이 든 자료를 다시 받게). */
export function afterSellerAuth(reason: SellerLoginReason, note: "ok" | "joined" | "temp") {
  if (reason === "partner") {
    try {
      window.sessionStorage.setItem(SELLER_NOTE_KEY, note);
    } catch {
      // 알림만 빠짐
    }
    window.location.assign(partnerReturnPath());
    return;
  }
  reloadForSellerChange(note);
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
  forgetSellerHint();
}

export async function sellerWithdraw() {
  await postJson("/seller-auth/withdraw", "POST");
  forgetSellerHint();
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
