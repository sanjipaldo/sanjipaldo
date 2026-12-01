// 다크 모드 / 기본 모드(2026-12-02 관리자 요청 "DB센터 메인 홈·관리자·공개 화면 전부, 버튼만 누르면 다크 모드 / 기본 모드로").
// - 고른 모드는 이 기기 브라우저(localStorage doogo:theme)에 기억합니다. 처음에는 기본 모드(지금 화면 그대로).
// - <html data-theme="dark" class="dark">와 color-scheme을 바꾸면 CSS(postcss-doogo-dark가 만든 다크 규칙 + dark-theme.css)가 색을 바꿉니다.
// - 첫 화면이 깜빡이지 않게 index.html 머리의 작은 스크립트가 같은 규칙으로 먼저 켭니다(아래 applyTheme와 같게 고칠 것).
import { useSyncExternalStore } from "react";

export type ThemeMode = "light" | "dark";

export const THEME_STORAGE_KEY = "doogo:theme";
// 휴대폰 브라우저 위 줄 색(meta theme-color): 기본 모드는 예전 그대로, 다크 모드는 다크 바탕색
export const LIGHT_THEME_COLOR = "#159565";
export const DARK_THEME_COLOR = "#0b111b";

const listeners = new Set<() => void>();
let current: ThemeMode | null = null;
let storageBound = false;

function readStored(): ThemeMode {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function fromDocument(): ThemeMode {
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

/** <html>에 모드를 적용합니다(index.html 첫 스크립트와 같은 일). */
export function applyTheme(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", mode);
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", mode === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
}

function emit() {
  for (const listener of listeners) listener();
}

function bindStorage() {
  if (storageBound || typeof window === "undefined") return;
  storageBound = true;
  // 다른 탭에서 바꾸면 이 탭도 따라갑니다.
  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const next: ThemeMode = event.newValue === "dark" ? "dark" : "light";
    if (next === current) return;
    current = next;
    applyTheme(next);
    emit();
  });
}

export function getTheme(): ThemeMode {
  if (current === null) current = typeof window === "undefined" ? "light" : fromDocument() === "dark" ? "dark" : readStored();
  return current;
}

export function setTheme(mode: ThemeMode) {
  current = mode;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // 기억하지 못해도 지금 화면은 바뀝니다.
  }
  applyTheme(mode);
  emit();
}

export function toggleTheme() {
  setTheme(getTheme() === "dark" ? "light" : "dark");
}

function subscribe(listener: () => void) {
  bindStorage();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTheme(): ThemeMode {
  return useSyncExternalStore(subscribe, getTheme, () => "light");
}

/** 앱을 시작할 때 한 번: 기억한 모드를 <html>에 맞춥니다(index.html 스크립트가 못 돈 경우 대비). */
export function initTheme() {
  const mode = getTheme();
  applyTheme(mode);
  bindStorage();
  return mode;
}

/** 시험용: 기억한 값을 다시 읽게 합니다. */
export function resetThemeForTest() {
  current = null;
}
