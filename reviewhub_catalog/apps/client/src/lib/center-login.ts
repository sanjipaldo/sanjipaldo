// 통합 로그인(2026-12-14 관리자 요청 "마스터 센터 / 공급사 센터를 따로 하지 말고 하나의 화면 — 위에 탭: 첫 번째 공급사, 오른쪽 마스터")에서
// 로그인 화면(pages/login/CenterLoginPage.tsx)과 공급사 센터(pages/supplier/SupplierCenter.tsx)가 함께 쓰는 작은 도우미입니다.
// 공개 화면·관리자 첫 화면 묶음에도 들어가므로 공급사 센터의 다른 파일은 불러오지 않습니다(타입만).
import { apiFetch } from "@/lib/api";
import { authClient, clearAuthToken } from "@/lib/auth";
import { forgetSupplierReturn } from "@/pages/supplier/supplier-return";
import type { SupplierProfile } from "@/pages/supplier/supplier-api";

/** 로그인 카드 위 탭: 왼쪽(첫 번째) 공급사 · 오른쪽 마스터 */
export type CenterLoginTab = "supplier" | "master";
/** 로그인 화면이 열린 주소: /admin(· /auth) 또는 /supplier — 같은 화면이고 처음 고른 탭만 다름 */
export type CenterLoginEntry = "admin" | "supplier";

/** 이 기기에서 마지막으로 쓴 탭(로그인 성공 · 마스터/공급사 화면을 열 때 적음) */
export const CENTER_LOGIN_TAB_KEY = "doogo:login-tab";

export function readLoginTab(): CenterLoginTab | null {
  try {
    const value = window.localStorage.getItem(CENTER_LOGIN_TAB_KEY);
    return value === "supplier" || value === "master" ? value : null;
  } catch {
    return null;
  }
}

export function rememberLoginTab(tab: CenterLoginTab) {
  try {
    if (window.localStorage.getItem(CENTER_LOGIN_TAB_KEY) !== tab) window.localStorage.setItem(CENTER_LOGIN_TAB_KEY, tab);
  } catch {
    // 저장이 막힌 브라우저(개인 정보 보호 모드 등)는 기억하지 않고 지나갑니다.
  }
}

/**
 * 처음 고른 탭: /supplier로 들어오면 공급사 · /admin이면 이 기기에서 마지막으로 쓴 탭, 처음 쓰는 기기는 첫 번째 탭(공급사).
 * 어느 탭에서 로그인해도 계정 종류대로 맞는 화면으로 가므로(마스터 → 운영 홈 · 공급사 → 공급사 센터) 탭은 안내 글만 바꿉니다.
 */
export function initialLoginTab(entry: CenterLoginEntry, remembered: CenterLoginTab | null = readLoginTab()): CenterLoginTab {
  if (entry === "supplier") return "supplier";
  return remembered ?? "supplier";
}

// ── 로그인한 계정이 공급사 계정인지 확인 ────────────────────────────────
export type SupplierAccessResult =
  | { state: "supplier"; profile: SupplierProfile }
  | { state: "guest" }
  | { state: "admin" | "other" | "unavailable"; message: string };

export async function checkSupplierAccess(): Promise<SupplierAccessResult> {
  let response: Response;
  try {
    response = await apiFetch("/supplier/me", { silent: true });
  } catch {
    return { state: "other", message: "인터넷 연결을 확인한 뒤 다시 시도해 주세요." };
  }
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; data?: SupplierProfile; error?: { message?: string } } | null;
  if (response.ok && payload?.ok && payload.data) return { state: "supplier", profile: payload.data };
  if (response.status === 401) return { state: "guest" };
  const message = payload?.error?.message || "";
  if (response.status === 503) return { state: "unavailable", message: message || "공급사 센터는 운영 배포가 끝난 뒤 쓸 수 있어요." };
  if (await isAdminAccount()) return { state: "admin", message: "마스터 관리자 계정으로 로그인되어 있어요. 공급사 센터는 공급사 아이디로 로그인해 주세요." };
  return { state: "other", message: message || "공급사 계정이 아니에요. 두고푸드에서 받은 공급사 아이디로 로그인해 주세요." };
}

/** 로그인한 계정이 마스터·서브 마스터(역할 admin)인지 — 모르면 false */
export async function isAdminAccount() {
  try {
    const response = await apiFetch("/me/profile", { silent: true });
    if (!response.ok) return false;
    const body = (await response.json().catch(() => null)) as { data?: { profile?: { role?: string } } } | null;
    return body?.data?.profile?.role === "admin";
  } catch {
    return false;
  }
}

export async function signOutEverywhere() {
  await authClient.signOut().catch(() => undefined);
  clearAuthToken();
  forgetSupplierReturn();
}

export function loginErrorMessage(error: { message?: string; status?: number; code?: string } | null | undefined) {
  if (!error) return "로그인하지 못했어요. 잠시 후 다시 시도해 주세요.";
  if (error.status === 401 || error.code === "INVALID_USERNAME_OR_PASSWORD" || /invalid/i.test(error.message ?? "")) return "아이디 또는 비밀번호가 맞지 않아요.";
  if (error.status === 429) return "로그인 시도가 많아요. 잠시 후 다시 시도해 주세요.";
  return error.message || "로그인하지 못했어요. 잠시 후 다시 시도해 주세요.";
}

/** 로그인한 뒤 갈 곳: 마스터(운영 홈) · 공급사(공급사 센터) · 어느 쪽도 아님(안내) */
export type CenterLoginTarget =
  | { kind: "admin" }
  | { kind: "supplier"; name: string }
  | { kind: "none"; message: string };

/**
 * 방금 로그인한 계정이 어디로 갈지. 고른 탭 쪽을 먼저 물어(마스터 탭이면 역할, 공급사 탭이면 공급사 정보) 보통은 요청 한 번입니다.
 * 탭과 다른 계정이어도 그 계정의 화면으로 보냅니다(예: 공급사 탭에서 마스터 아이디 → 운영 홈).
 */
export async function centerLoginTarget(tab: CenterLoginTab): Promise<CenterLoginTarget> {
  if (tab === "master") {
    if (await isAdminAccount()) return { kind: "admin" };
    const access = await checkSupplierAccess();
    if (access.state === "supplier") return { kind: "supplier", name: access.profile.supplier.name };
    if (access.state === "admin") return { kind: "admin" };
    if (access.state === "unavailable") return { kind: "none", message: access.message };
    return { kind: "none", message: "관리자 권한이 없는 계정입니다." };
  }
  const access = await checkSupplierAccess();
  if (access.state === "supplier") return { kind: "supplier", name: access.profile.supplier.name };
  if (access.state === "admin") return { kind: "admin" };
  if (access.state === "guest") return { kind: "none", message: "로그인 상태를 확인하지 못했어요. 다시 시도해 주세요." };
  return { kind: "none", message: access.message };
}
