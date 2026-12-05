// 발주오라 관리자 창을 하나로 다시 씁니다(2026-11-27 관리자 요청 "휴대폰(삼성 인터넷)에서는 책갈피를 누르기 어렵다 —
// DB센터가 연 발주오라 창 오른쪽 아래에 동기화 아이콘이 있으면 언제든 동기화할 수 있겠다").
//
// DB센터(doogofood.site)는 브라우저 보안 때문에 다른 사이트(console.baljuora.com) 창 안에서 아무것도 실행할 수 없어,
// 그 창에서 책갈피 '두고푸드 동기화'를 처음 한 번은 눌러야 합니다. 한 번 누른 창에는 책갈피 스크립트(1.12.0)가 남아
// 오른쪽 아래 '동기화' 버튼을 띄우고, 주소 뒤 #doogo-sync=코드가 바뀌면 그 작업을 바로 시작합니다.
// 그래서 DB센터는 늘 같은 이름의 창(doogo-baljuora)으로 열고(예전: 매번 새 탭 + noopener), 책갈피가 알려 준 그 창의 지금 경로로
// 코드를 보내 주소의 # 뒤만 바뀌게 합니다(경로가 다르면 창이 새로 열려 책갈피를 다시 눌러야 함).
// 책갈피는 이 창(DB센터)에 "켜져 있음 · 지금 경로 · 상태"만 postMessage로 알립니다(작업 코드·토큰·값 없음).
import { useSyncExternalStore } from "react";
import { BALJUORA_CONSOLE_ORIGIN, BALJUORA_DEFAULT_MERCHANT_SLUG } from "@repo/shared/baljuora-sync";

export const BALJUORA_WINDOW_NAME = "doogo-baljuora";
export const RUNNER_MESSAGE_TYPE = "doogo-runner";
const STORE_KEY = "doogo:baljuora-runner";
// 책갈피가 켜진 창 정보는 12시간까지만 씁니다. 그 사이 창이 닫혔으면 그 경로로 새 창이 열립니다(발주오라 화면이라 괜찮음).
export const RUNNER_KEEP_MS = 12 * 3600_000;

export type BaljuoraRunnerState = "ready" | "idle" | "running" | "done" | "error";
export type BaljuoraRunnerBeat = { version: string; state: BaljuoraRunnerState; path: string; search: string; at: number };

const STATES = new Set<string>(["ready", "idle", "running", "done", "error"]);
let current: BaljuoraRunnerBeat | null | undefined;
const subscribers = new Set<() => void>();
let listening = false;

// 경로는 발주오라 화면 경로만: "/주소이름/..." (영문·숫자·-·_·/, 200자까지)
export function cleanRunnerPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (!/^\/[A-Za-z0-9_\-/]{1,200}$/.test(path) || path.includes("//")) return null;
  return path;
}

// 쿼리(?…)는 # 뒤만 바뀌게 하려면 그대로 있어야 해서 받습니다(500자까지, # 없이).
function cleanRunnerSearch(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("?") || value.length > 500 || value.includes("#") || /\s/.test(value)) return "";
  return value;
}

function cleanBeat(value: unknown): BaljuoraRunnerBeat | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const path = cleanRunnerPath(data.path);
  const at = Number(data.at);
  if (!path || !Number.isFinite(at) || typeof data.state !== "string" || !STATES.has(data.state)) return null;
  return { version: typeof data.version === "string" ? data.version.slice(0, 20) : "", state: data.state as BaljuoraRunnerState, path, search: cleanRunnerSearch(data.search), at };
}

function readStored(): BaljuoraRunnerBeat | null {
  try {
    const raw = window.sessionStorage.getItem(STORE_KEY);
    return raw ? cleanBeat(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function setBeat(beat: BaljuoraRunnerBeat | null) {
  current = beat;
  try {
    if (beat) window.sessionStorage.setItem(STORE_KEY, JSON.stringify(beat));
    else window.sessionStorage.removeItem(STORE_KEY);
  } catch {
    // 저장이 막힌 브라우저: 이 화면에서만 기억합니다.
  }
  subscribers.forEach((notify) => notify());
}

// 발주오라 창(책갈피)이 보낸 알림만 받습니다: 보낸 곳이 console.baljuora.com이고 type이 doogo-runner일 때.
export function handleRunnerMessage(event: Pick<MessageEvent, "origin" | "data">) {
  if (event.origin !== BALJUORA_CONSOLE_ORIGIN) return false;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object" || data.type !== RUNNER_MESSAGE_TYPE) return false;
  if (data.state === "gone") {
    setBeat(null);
    return true;
  }
  const beat = cleanBeat({ ...data, at: Date.now() });
  if (!beat) return false;
  setBeat(beat);
  markRunnerSeen();
  return true;
}

const onMessage = (event: MessageEvent) => { handleRunnerMessage(event); };

// 관리자 화면이 열려 있는 동안 발주오라 창의 알림(·책갈피 시험)을 듣습니다(관리자 틀 CatalogAdmin에서 한 번).
export function listenBaljuoraRunner() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("message", onMessage);
  window.addEventListener(BOOKMARKLET_TEST_EVENT, onBookmarkletTest);
}

// 책갈피가 켜진 발주오라 창(12시간 안에 알림을 받은 창) 정보 — 없으면 null
export function baljuoraRunner(now = Date.now()): BaljuoraRunnerBeat | null {
  if (current === undefined) current = typeof window === "undefined" ? null : readStored();
  if (!current || now - current.at > RUNNER_KEEP_MS) return null;
  return current;
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}

export function useBaljuoraRunner() {
  return useSyncExternalStore(subscribe, () => baljuoraRunner(), () => null);
}

// 코드가 든 발주오라 주소(…/<주소 이름>/dashboard#doogo-sync=코드)를 책갈피가 켜진 창의 지금 경로로 바꿉니다.
// 같은 주소 이름(가게) 아래 경로일 때만 — 로그인 화면 등은 쓰지 않고 원래 주소 그대로.
export function baljuoraWindowUrl(consoleUrl: string, runner: BaljuoraRunnerBeat | null = baljuoraRunner()): string {
  if (!runner) return consoleUrl;
  let url: URL;
  try {
    url = new URL(consoleUrl);
  } catch {
    return consoleUrl;
  }
  if (url.origin !== BALJUORA_CONSOLE_ORIGIN) return consoleUrl;
  const slug = url.pathname.split("/")[1];
  if (!slug || runner.path.split("/")[1] !== slug || /log-?in|sign-?in|log-?out|auth/i.test(runner.path)) return consoleUrl;
  url.pathname = runner.path;
  url.search = runner.search;
  return url.toString();
}

// 발주오라 관리자 창 열기: 늘 같은 이름의 창으로(이미 열려 있으면 그 창에 코드만 보냄 → 책갈피가 켜진 창이면 바로 시작)
// 관리자 위 줄 '발주오라' 버튼(2026-12-02 관리자 요청 "'오늘 운영' 대신 발주오라 두고푸드 관리자 페이지로 가는 버튼"):
// 발주오라 관리자 주소 이름(동기화 설정, 기본 doogobiz24)은 작업 창을 열 때 받은 주소에서 기억해 둡니다(이 기기 브라우저에만).
const SLUG_KEY = "doogo:baljuora-slug";
const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function rememberBaljuoraSlug(consoleUrl: string) {
  try {
    const url = new URL(consoleUrl);
    const slug = url.pathname.split("/")[1] ?? "";
    if (url.origin === BALJUORA_CONSOLE_ORIGIN && SLUG_PATTERN.test(slug)) window.localStorage.setItem(SLUG_KEY, slug);
  } catch {
    // 기억하지 못해도 기본 주소로 엽니다.
  }
}

/** 발주오라 두고푸드 관리자 첫 화면(대시보드) 주소 */
export function baljuoraHomeUrl() {
  let slug = BALJUORA_DEFAULT_MERCHANT_SLUG;
  try {
    const saved = window.localStorage.getItem(SLUG_KEY);
    if (saved && SLUG_PATTERN.test(saved)) slug = saved;
  } catch {
    // 저장소를 못 읽으면 기본 주소 이름
  }
  return `${BALJUORA_CONSOLE_ORIGIN}/${slug}/dashboard`;
}

// 발주오라 창으로 작업을 마지막으로 보낸(창을 열거나 다시 연) 때(2026-12-05 "동기화가 계속 돌아가는데 완료가 안 된다"):
// 운영 홈이 "보낸 지 15초가 지나도 발주오라 창이 받지 않았어요"를 알릴 때 기준으로 씁니다(이 탭에서만, 저장 안 함).
let openedAt = 0;

export function baljuoraOpenedAt() {
  return openedAt;
}

/** 발주오라 창으로 작업을 보냈다고 적습니다(창 열기·파이어폭스에서 열기 링크). */
export function markBaljuoraOpened(at = Date.now()) {
  openedAt = at;
  subscribers.forEach((notify) => notify());
}

export function useBaljuoraOpenedAt() {
  return useSyncExternalStore(subscribe, baljuoraOpenedAt, () => 0);
}

/** 책갈피가 켜진 창으로 기억한 정보를 지웁니다(그 창이 작업을 받지 않았을 때 — 다음 알림이 오면 다시 기억). */
export function forgetBaljuoraRunner() {
  if (baljuoraRunner()) setBeat(null);
}

export function openBaljuoraWindow(consoleUrl: string): Window | null {
  listenBaljuoraRunner();
  rememberBaljuoraSlug(consoleUrl);
  markBaljuoraOpened();
  let opened: Window | null = null;
  try {
    opened = window.open(baljuoraWindowUrl(consoleUrl), BALJUORA_WINDOW_NAME);
  } catch {
    opened = null;
  }
  try {
    opened?.focus();
  } catch {
    // 창을 앞으로 가져오지 못해도 코드는 이미 보냈습니다.
  }
  return opened;
}

// 작업을 만든 뒤 알림 문구: 책갈피가 켜진 발주오라 창이 있으면 "그 창에서 바로 시작", 없으면 화면마다 쓰던 문구
export function runnerOpenMessage(fallback: string) {
  return baljuoraRunner()
    ? "발주오라 창으로 작업을 보냈어요. 오른쪽 아래 동기화 버튼이 켜진 창이라 그 창에서 바로 시작돼요(책갈피를 다시 누르지 않아도 돼요)."
    : fallback;
}

// 책갈피(북마클릿) 주소: 발주오라 관리자 창에 DB센터의 동기화 스크립트를 불러옵니다(누를 때마다 새로 받음 ?t=).
// 삼성 인터넷(2026-11-28 관리자 신고 "삼성 인터넷에서는 발주오라 창에 동기화 버튼이 안 생긴다")은
//  ① 북마크 주소에 띄어쓰기가 있으면 저장하지 않고 2048자까지만 받으며
//  ② 북마크 목록에서 누르면 실행하지 않고, 주소창에 북마크 이름을 쳐서 별(★)이 붙은 줄을 눌러야 실행하는데
//  ③ 그때도 주소가 끝에 //% 로 끝나지 않으면 실행 대신 검색해 버리는 경우가 있습니다
// (갤럭시에서 확인한 공개 프로젝트 relaxedbrownie/eruda-tools 의 삼성 브라우저용 짧은 북마클릿과 같은 방식).
// 그래서 한글은 \uXXXX, 띄어쓰기·따옴표·중괄호 등은 %XX로 바꿔 영문·숫자·기호만 남기고 끝에 //% 를 붙입니다(PC 브라우저도 같은 주소로 동작).
const BOOKMARKLET_SAFE = /^[A-Za-z0-9!$&'()*+,\-./:;=?@[\]_~]$/;
export const BOOKMARKLET_MAX_LENGTH = 2048;

function asciiJs(text: string) {
  return text.replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function encodeBookmarklet(code: string) {
  return Array.from(code).map((char) => (BOOKMARKLET_SAFE.test(char) ? char : encodeURIComponent(char))).join("");
}

export function bookmarkletHref(origin: string) {
  const failed = asciiJs("두고푸드 동기화 스크립트를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.");
  const code = `!function(){var o=${JSON.stringify(origin)};window.__doogoSyncOrigin=o;var s=document.createElement("script");s.src=o+"/baljuora-sync.js?t="+Date.now();s.onerror=function(){alert("${failed}")};(document.head||document.documentElement).appendChild(s)}();`;
  return `javascript:${encodeBookmarklet(code)}//%`;
}

// ─── 책갈피 시험하기(책갈피 1.12.1) ─────────────────────────────────────────────
// 휴대폰에서 북마크를 만든 뒤 DB센터 화면에서 먼저 눌러 보면, 책갈피 스크립트가 발주오라 대신 이 화면에 이 이벤트를 보내고
// DB센터는 "책갈피가 잘 작동해요"를 보여 줍니다(이 기기에 마지막 확인 시각을 기억).
export const BOOKMARKLET_TEST_EVENT = "doogo-bookmarklet-test";
const BOOKMARKLET_OK_KEY = "doogo:bookmarklet-ok";
export type BookmarkletCheck = { version: string; at: number };
const checkSubscribers = new Set<() => void>();
const testCallbacks = new Set<(check: BookmarkletCheck) => void>();
let lastCheck: BookmarkletCheck | null | undefined;

function readCheck(): BookmarkletCheck | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(BOOKMARKLET_OK_KEY) ?? "null");
    return parsed && typeof parsed.at === "number" ? { version: String(parsed.version ?? "").slice(0, 20), at: parsed.at } : null;
  } catch {
    return null;
  }
}

export function bookmarkletCheck(): BookmarkletCheck | null {
  if (lastCheck === undefined) lastCheck = typeof window === "undefined" ? null : readCheck();
  return lastCheck;
}

const onBookmarkletTest = (event: Event) => {
  // 같은 화면에서 실행된 책갈피 스크립트만 보냅니다(다른 사이트는 이 창에 이벤트를 보낼 수 없음).
  event.preventDefault();
  const detail = (event as CustomEvent<{ version?: unknown }>).detail;
  lastCheck = { version: typeof detail?.version === "string" ? detail.version.slice(0, 20) : "", at: Date.now() };
  try {
    window.localStorage.setItem(BOOKMARKLET_OK_KEY, JSON.stringify(lastCheck));
  } catch {
    // 저장이 막힌 브라우저: 이 화면에서만 보입니다.
  }
  checkSubscribers.forEach((notify) => notify());
  testCallbacks.forEach((callback) => callback(lastCheck as BookmarkletCheck));
};

// 책갈피 시험이 성공하면 부를 함수(관리자 틀이 알림을 띄움). 돌려준 함수로 해제.
export function whenBookmarkletTested(callback: (check: BookmarkletCheck) => void) {
  testCallbacks.add(callback);
  return () => { testCallbacks.delete(callback); };
}

function subscribeCheck(notify: () => void) {
  checkSubscribers.add(notify);
  return () => { checkSubscribers.delete(notify); };
}

export function useBookmarkletCheck() {
  return useSyncExternalStore(subscribeCheck, () => bookmarkletCheck(), () => null);
}

// ─── 휴대폰에서 발주오라 창을 열기 전 '할 일' 안내 ────────────────────────────────
// 휴대폰은 창이 열리면 바로 그 창으로 넘어가 DB센터 안내를 볼 수 없어서, 책갈피가 켜진 창이 없으면 열기 전에 할 일을 보여 줍니다.
const OPEN_GUIDE_HIDDEN_KEY = "doogo:baljuora-open-guide-hidden";

export function openGuideHidden() {
  try {
    return window.localStorage.getItem(OPEN_GUIDE_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function setOpenGuideHidden(hidden: boolean) {
  try {
    if (hidden) window.localStorage.setItem(OPEN_GUIDE_HIDDEN_KEY, "1");
    else window.localStorage.removeItem(OPEN_GUIDE_HIDDEN_KEY);
  } catch {
    // 저장이 막힌 브라우저: 다음에도 안내가 나옵니다.
  }
}

// ─── 자동 동기화 스크립트 · 파이어폭스로 열기(2026-11-29) ─────────────────────────
// 관리자 신고 "삼성 인터넷에서는 책갈피를 넣어도 아무 반응이 없다 — 휴대폰으로 동기화를 아예 못 한다": 삼성 인터넷은 북마크 목록에서
// 누른 javascript: 북마크를 실행하지 않습니다. 그래서 휴대폰 파이어폭스 + Violentmonkey(무료 부가 기능)에 자동 동기화 스크립트
// (public/doogo-sync.user.js)를 한 번 설치해 두면, 발주오라 창이 열릴 때마다 동기화 스크립트가 저절로 실행되게 했습니다.
//  ① 그 스크립트는 DB센터 화면(<html data-doogo-userscript="버전">)에도 표시를 남겨, 이 브라우저에서는 책갈피 안내 없이 바로 엽니다.
//  ② 삼성 인터넷에서 DB센터를 쓰면 '파이어폭스에서 열기'(안드로이드 intent 주소)로 발주오라 창만 파이어폭스에서 엽니다.
//     작업 코드는 주소 ?doogo-sync=코드로 넘깁니다(intent 주소의 # 자리는 #Intent;…가 씀).
export const USERSCRIPT_PATH = "/doogo-sync.user.js";
export const USERSCRIPT_ATTRIBUTE = "data-doogo-userscript";
export const FIREFOX_PACKAGE = "org.mozilla.firefox";
export const FIREFOX_STORE_URL = "https://play.google.com/store/apps/details?id=org.mozilla.firefox";
export const VIOLENTMONKEY_URL = "https://addons.mozilla.org/ko/android/addon/violentmonkey/";
const OPEN_IN_KEY = "doogo:baljuora-open-in";
const preferenceSubscribers = new Set<() => void>();

// 이 브라우저에 자동 동기화 스크립트가 설치돼 있으면 그 버전(없으면 null)
export function userscriptVersion(): string | null {
  if (typeof document === "undefined" || !document.documentElement) return null;
  const value = document.documentElement.getAttribute(USERSCRIPT_ATTRIBUTE);
  return value && /^[0-9][0-9.]{0,11}$/.test(value) ? value : null;
}

function subscribeUserscript(notify: () => void) {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return () => undefined;
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [USERSCRIPT_ATTRIBUTE] });
  return () => observer.disconnect();
}

export function useUserscriptVersion() {
  return useSyncExternalStore(subscribeUserscript, userscriptVersion, () => null);
}

// 발주오라 주소를 파이어폭스로 여는 안드로이드 intent 주소. # 뒤(#doogo-sync=코드)는 ?doogo-sync=코드로 옮깁니다(인텐트가 # 뒤를 씀).
export function firefoxIntentUrl(url: string, fallbackUrl?: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.protocol !== "https:") return url;
  const fragment = parsed.hash.replace(/^#/, "");
  const query = [parsed.search.replace(/^\?/, ""), fragment].filter(Boolean).join("&");
  const fallback = fallbackUrl ? `;S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}` : "";
  return `intent://${parsed.host}${parsed.pathname}${query ? `?${query}` : ""}#Intent;scheme=https;package=${FIREFOX_PACKAGE}${fallback};end`;
}

// '이 휴대폰은 파이어폭스로 자동 동기화'(이 기기에 기억) — 켜면 발주오라 창을 열 때 '파이어폭스에서 열기'를 먼저 보여 줍니다.
export function openInFirefoxPreferred() {
  try {
    return window.localStorage.getItem(OPEN_IN_KEY) === "firefox";
  } catch {
    return false;
  }
}

export function setOpenInFirefox(on: boolean) {
  try {
    if (on) window.localStorage.setItem(OPEN_IN_KEY, "firefox");
    else window.localStorage.removeItem(OPEN_IN_KEY);
  } catch {
    // 저장이 막힌 브라우저: 이 화면에서만 바뀝니다.
  }
  preferenceSubscribers.forEach((notify) => notify());
}

function subscribePreference(notify: () => void) {
  preferenceSubscribers.add(notify);
  return () => { preferenceSubscribers.delete(notify); };
}

export function useOpenInFirefox() {
  return useSyncExternalStore(subscribePreference, openInFirefoxPreferred, () => false);
}

// ─── 이 기기 동기화 준비(운영 홈 '이 기기에서 동기화 준비' 칸, 2026-11-29) ─────────────────
// 관리자 요청 "메인 홈에서도 책갈피를 복사하고 코드를 넣을 수 있게 — 그 휴대폰에 동기화가 완벽하게 되어 있으면 그 칸은 안 보이게".
// 이 기기가 준비됐다고 보는 때(하나라도): ① 이 브라우저에 자동 동기화 스크립트가 있음 ② '이 휴대폰은 파이어폭스로 자동 동기화'를 켬
// ③ 이 기기에서 연 발주오라 창에서 동기화 스크립트가 실제로 돌았음(그 창의 알림을 받음 — 이 기기에 기억, 12시간 안 알림도)
// ④ 이 기기에서 책갈피 시험이 성공함 ⑤ 칸의 '숨기기'를 누름. 값은 이 기기 브라우저에만 있고 서버에는 보내지 않습니다.
const SYNC_READY_KEY = "doogo:sync-device-ready";
export type SyncReadyReason = "userscript" | "firefox" | "runner" | "bookmarklet" | "manual";
type SyncReadyFlag = { how: "runner" | "manual"; at: number };
let readyFlag: SyncReadyFlag | null | undefined;
const readySubscribers = new Set<() => void>();

function readReadyFlag(): SyncReadyFlag | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SYNC_READY_KEY) ?? "null");
    return parsed && (parsed.how === "runner" || parsed.how === "manual") && typeof parsed.at === "number" ? { how: parsed.how, at: parsed.at } : null;
  } catch {
    return null;
  }
}

function storedReadyFlag(): SyncReadyFlag | null {
  if (readyFlag === undefined) readyFlag = typeof window === "undefined" ? null : readReadyFlag();
  return readyFlag;
}

function writeReadyFlag(flag: SyncReadyFlag | null) {
  readyFlag = flag;
  try {
    if (flag) window.localStorage.setItem(SYNC_READY_KEY, JSON.stringify(flag));
    else window.localStorage.removeItem(SYNC_READY_KEY);
  } catch {
    // 저장이 막힌 브라우저: 이 화면에서만 기억합니다.
  }
  readySubscribers.forEach((notify) => notify());
}

// 발주오라 창(책갈피·자동 동기화 스크립트)의 알림을 받은 기기 = 동기화가 실제로 도는 기기
function markRunnerSeen() {
  if (storedReadyFlag()?.how === "runner") return;
  writeReadyFlag({ how: "runner", at: Date.now() });
}

// 운영 홈 칸의 '숨기기'(이 기기만). false면 기억을 지워 다시 보이게(다른 조건이 맞으면 그대로 숨김).
export function setSyncSetupHidden(hidden: boolean) {
  if (hidden) {
    if (!storedReadyFlag()) writeReadyFlag({ how: "manual", at: Date.now() });
  } else {
    writeReadyFlag(null);
  }
}

// 이 기기가 동기화 준비됐으면 그 이유, 아니면 null
export function syncDeviceReady(): SyncReadyReason | null {
  if (userscriptVersion()) return "userscript";
  if (openInFirefoxPreferred()) return "firefox";
  const flag = storedReadyFlag();
  if (flag?.how === "runner" || baljuoraRunner()) return "runner";
  if (bookmarkletCheck()) return "bookmarklet";
  return flag?.how === "manual" ? "manual" : null;
}

function subscribeReady(notify: () => void) {
  const offs = [subscribe(notify), subscribeCheck(notify), subscribePreference(notify), subscribeUserscript(notify)];
  readySubscribers.add(notify);
  return () => {
    offs.forEach((off) => off());
    readySubscribers.delete(notify);
  };
}

export function useSyncDeviceReady() {
  return useSyncExternalStore(subscribeReady, syncDeviceReady, () => null);
}

// 테스트용: 기억한 창 정보·책갈피 시험 기록을 지웁니다.
export function resetBaljuoraRunnerForTest() {
  current = undefined;
  openedAt = 0;
  lastCheck = undefined;
  readyFlag = undefined;
  try {
    window.sessionStorage.removeItem(STORE_KEY);
    window.localStorage.removeItem(SYNC_READY_KEY);
    window.localStorage.removeItem(BOOKMARKLET_OK_KEY);
    window.localStorage.removeItem(OPEN_GUIDE_HIDDEN_KEY);
    window.localStorage.removeItem(OPEN_IN_KEY);
    if (typeof document !== "undefined") document.documentElement.removeAttribute(USERSCRIPT_ATTRIBUTE);
  } catch {
    // 무시
  }
}
