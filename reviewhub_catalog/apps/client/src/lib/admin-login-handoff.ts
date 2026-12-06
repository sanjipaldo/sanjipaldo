// 관리자 로그인 직후 운영 홈으로 넘어가는 방식(2026-12-06 관리자 신고 "마스터로 로그인했다고 나온 뒤 1분쯤 아무 버튼도 안 눌린다 —
// 휴대폰 삼성 인터넷"). 운영 기록(한국 시각 15:23 공개 홈 → 같은 분에 로그인 → 15:24 운영 홈을 새로 불러온 뒤 15:25 메뉴 열림)을 보면
// 로그인 화면에서 화면 안 이동(SPA)으로 넘어간 운영 홈은 멈췄고, 새로 불러온 운영 홈은 눌렸습니다.
// 그래서 로그인에 성공하면 운영 홈 주소를 새로 엽니다(location.replace — 뒤로 가기에 로그인 화면이 남지 않음):
// 공개 홈에서 받아 둔 전체 상품 자료·미리 그린 홈 화면·로그인 칸·키보드·알림 창을 끌고 가지 않고, 새로 고친 화면과 같은 상태로 시작합니다.
// '마스터 관리자로 로그인했습니다' 알림은 새로 연 화면에서 한 번 보여 줍니다(이 탭 sessionStorage, 1분 안).
// 저장이 막힌 브라우저(토큰이 메모리에만 있음)는 새로 열면 로그아웃되므로 예전처럼 화면 안에서 넘어갑니다.
import { getAuthToken } from "@/lib/auth";

export const ADMIN_LOGIN_NOTICE_KEY = "doogo:admin-login-notice";
const STORAGE_PROBE_KEY = "doogo:storage-probe";

/**
 * 로그인 토큰이 있고 이 브라우저 저장소(localStorage)에 쓸 수 있는지 — 그러면 lib/auth.ts의 setAuthToken이 토큰을 저장소에도 적어 둬
 * 화면을 새로 열어도 로그인이 이어집니다. 개인 정보 보호 모드 등으로 저장이 막혔으면 false(토큰이 메모리에만 있어 새로 열면 로그아웃).
 * 토큰을 직접 읽거나 쓰지 않고 시험 칸으로만 확인합니다(토큰 저장은 lib/auth.ts 몫).
 */
export function loginSurvivesReload() {
  if (!getAuthToken()) return false;
  try {
    // 저장소를 꺼내는 것만으로 오류가 나는 브라우저도 있어(쿠키·사이트 데이터 막힘) 꺼내기부터 감쌈
    const storage = typeof localStorage === "undefined" ? null : localStorage;
    if (!storage) return false;
    storage.setItem(STORAGE_PROBE_KEY, "1");
    storage.removeItem(STORAGE_PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}
/** 새로 연 화면에서 알림을 보여 줄 수 있는 시간(이보다 늦게 열린 화면은 로그인 직후가 아님) */
export const ADMIN_LOGIN_NOTICE_TTL_MS = 60_000;

function session(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** 새로 열 화면에 보여 줄 로그인 알림을 남깁니다. 남기지 못하면 false. */
export function rememberAdminLoginNotice(message: string, now = Date.now()) {
  try {
    const storage = session();
    if (!storage) return false;
    storage.setItem(ADMIN_LOGIN_NOTICE_KEY, JSON.stringify({ message, at: now }));
    return storage.getItem(ADMIN_LOGIN_NOTICE_KEY) !== null;
  } catch {
    return false;
  }
}

/** 남겨 둔 로그인 알림을 한 번만 꺼냅니다(꺼내면 지움, 1분 지난 것은 버림). */
export function takeAdminLoginNotice(now = Date.now()): string | null {
  try {
    const storage = session();
    const raw = storage?.getItem(ADMIN_LOGIN_NOTICE_KEY);
    if (!storage || !raw) return null;
    storage.removeItem(ADMIN_LOGIN_NOTICE_KEY);
    const parsed = JSON.parse(raw) as { message?: unknown; at?: unknown };
    const at = Number(parsed?.at);
    if (typeof parsed?.message !== "string" || !Number.isFinite(at) || now - at < 0 || now - at > ADMIN_LOGIN_NOTICE_TTL_MS) return null;
    return parsed.message;
  } catch {
    return null;
  }
}

/** 이 화면이 로그인 직후 새로 연 화면인지(알림을 꺼내기 전에 봄 — 화면 멈춤 기록에 씀) */
export function peekAdminLoginNotice(now = Date.now()) {
  try {
    const raw = session()?.getItem(ADMIN_LOGIN_NOTICE_KEY);
    if (!raw) return false;
    const at = Number((JSON.parse(raw) as { at?: unknown })?.at);
    return Number.isFinite(at) && now - at >= 0 && now - at <= ADMIN_LOGIN_NOTICE_TTL_MS;
  } catch {
    return false;
  }
}

export type AdminLoginHandoff = "reload" | "spa";

/**
 * 로그인에 성공한 뒤 운영 홈(또는 열려던 관리자 화면)으로 넘어갑니다.
 * 토큰이 저장소에 남아 있으면 주소를 새로 열고("reload" — 알림은 남길 수 있을 때만 새 화면에서), 아니면 화면 안에서 넘어갈 수 있게 "spa"를 돌려줍니다.
 * returnTo는 부르는 쪽이 관리자 주소(/admin/…)로 이미 걸렀고, 여기서도 한 번 더 봅니다.
 */
export function openAdminAfterLogin(returnTo: string, message: string, deps: { replace?: (url: string) => void; persisted?: () => boolean } = {}): AdminLoginHandoff {
  const persisted = deps.persisted ?? loginSurvivesReload;
  if (!/^\/admin\/[A-Za-z]/.test(returnTo) || !persisted()) return "spa";
  rememberAdminLoginNotice(message);
  const replace = deps.replace ?? ((url: string) => window.location.replace(url));
  replace(returnTo);
  return "reload";
}
