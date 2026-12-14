// 팝업을 이 기기에서 다시 볼지(2026-12-14 팝업): '오늘 하루 안 보기'는 오늘(한국 날짜)까지 이 브라우저에(localStorage),
// 닫기(X)는 이 탭을 쓰는 동안만(sessionStorage) 기억합니다. 서버로 보내지 않고, 저장이 막힌 브라우저는 그냥 다시 보여 줍니다.
import { popupTodayKey, type SitePopupView } from "@repo/shared/site-popups";

export const POPUP_HIDE_TODAY_KEY = "doogo:popup-hide-today";
export const POPUP_CLOSED_KEY = "doogo:popup-closed";

function readMap(storage: Storage | null, key: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(key) ?? "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

function writeMap(storage: Storage | null, key: string, value: Record<string, string>) {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // 저장이 막힌 브라우저(개인 정보 보호 모드 등)는 기억하지 않습니다.
  }
}

function local(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function session(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** '오늘 하루 안 보기': 오늘 날짜를 적어 둠(지난 날짜 기록은 함께 지움) */
export function hidePopupToday(id: string, today = popupTodayKey()) {
  const map = readMap(local(), POPUP_HIDE_TODAY_KEY);
  const next = Object.fromEntries(Object.entries(map).filter(([, day]) => day >= today));
  next[id] = today;
  writeMap(local(), POPUP_HIDE_TODAY_KEY, next);
}

/** 닫기(X)·링크 누름: 이 탭을 쓰는 동안 다시 띄우지 않음 */
export function closePopupForSession(id: string) {
  const map = readMap(session(), POPUP_CLOSED_KEY);
  map[id] = "1";
  writeMap(session(), POPUP_CLOSED_KEY, map);
}

/** 이 기기에서 지금 보여 줄 팝업(오늘 안 보기·이 탭에서 닫은 것 빼고, 받은 순서 그대로) */
export function visiblePopups(popups: SitePopupView[], today = popupTodayKey()) {
  const hidden = readMap(local(), POPUP_HIDE_TODAY_KEY);
  const closed = readMap(session(), POPUP_CLOSED_KEY);
  return popups.filter((popup) => hidden[popup.id] !== today && !closed[popup.id]);
}
