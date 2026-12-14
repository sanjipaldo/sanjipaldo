// 통합 로그인 화면(2026-12-14 관리자 요청 "마스터 센터 / 공급사 센터를 따로 URL로 하지 말고 하나의 관리자 페이지 — 위에 탭(첫 번째 공급사,
// 오른쪽 마스터) · 공급사 문구 · 아래 뒤로가기 · 공급사 사용방법 · 공개 상품 DB로 돌아가기"):
// /supplier·/admin 같은 화면 · 처음 고른 탭 · 탭 바꾸기(글·키보드) · 어느 탭에서 로그인해도 계정 종류대로(마스터 → 운영 홈 새로 열기, 공급사 → 공급사 센터)
// · 틀린 비밀번호·권한 없는 계정 안내 · 다른 계정으로 로그인해 있을 때.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CENTER_LOGIN_TAB_KEY, initialLoginTab } from "@/lib/center-login";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

const auth = vi.hoisted(() => ({
  token: "token-1",
  session: null as null | { user: { id: string } },
  isPending: false,
  signIn: vi.fn(),
  getSession: vi.fn(),
  refetch: vi.fn(),
  signOut: vi.fn(async () => undefined)
}));
vi.mock("@/lib/auth", () => ({
  authClient: {
    useSession: () => ({ data: auth.session, isPending: auth.isPending, refetch: auth.refetch }),
    signIn: { username: auth.signIn },
    getSession: auth.getSession,
    signOut: auth.signOut
  },
  clearAuthToken: vi.fn(),
  getAuthToken: () => auth.token
}));

const api = vi.hoisted(() => ({ role: "user", supplierName: null as string | null, calls: [] as string[] }));
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(async (path: string) => {
    api.calls.push(path);
    if (path === "/me/profile") return json({ ok: true, data: { profile: { role: api.role } } });
    if (path === "/supplier/me") {
      return api.supplierName
        ? json({ ok: true, data: { supplier: { id: "s1", name: api.supplierName }, account: { id: "a1", username: "dami" } } })
        : json({ ok: false, error: { message: "공급사 계정이 아니에요. 두고푸드에서 받은 공급사 아이디로 로그인해 주세요." } }, 403);
    }
    return json({ ok: false }, 404);
  })
}));

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  auth.token = "token-1";
  auth.session = null;
  auth.isPending = false;
  auth.signIn.mockReset().mockResolvedValue({ data: { token: "token-1", user: { id: "u1" } }, error: null });
  auth.getSession.mockReset().mockResolvedValue({ data: { user: { id: "u1" } } });
  auth.refetch.mockReset().mockResolvedValue(undefined);
  auth.signOut.mockClear();
  api.role = "user";
  api.supplierName = null;
  api.calls = [];
  toastMock.success.mockClear();
  toastMock.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderAt(path: "/admin" | "/supplier") {
  const { CenterLoginPage } = await import("@/pages/login/CenterLoginPage");
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<CenterLoginPage entry="admin" />} />
        <Route path="/supplier" element={<CenterLoginPage entry="supplier" />} />
        <Route path="/admin/home" element={<p>운영 홈 화면</p>} />
        <Route path="/supplier/home" element={<p>공급사 대시보드 화면</p>} />
        <Route path="/how-to/supplier" element={<p>공급사 사용방법 화면</p>} />
        <Route path="/" element={<p>공개 상품 DB 화면</p>} />
      </Routes>
    </MemoryRouter>
  );
}

const tab = (name: "공급사" | "마스터") => screen.getByRole("tab", { name });

function login(username: string, password: string) {
  fireEvent.change(screen.getByLabelText("아이디"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("비밀번호"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "로그인" }));
}

describe("통합 로그인 화면", () => {
  it("/supplier: 위 탭(첫 번째 공급사 · 오른쪽 마스터) · 공급사 문구 · 아래 뒤로가기·공급사 사용방법·공개 상품 DB로 돌아가기", async () => {
    await renderAt("/supplier");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((item) => item.textContent)).toEqual(["공급사", "마스터"]);
    expect(tab("공급사").getAttribute("aria-selected")).toBe("true");
    expect(tab("마스터").getAttribute("aria-selected")).toBe("false");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("cl-tab-supplier");

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("내 상품과 정산을한눈에 확인하세요.");
    expect(heading.querySelector("mark")?.textContent).toBe("한눈에");
    expect(screen.getByText("두고푸드에 공급하는 상품의 공급가·권장 판매가, 이번 달 판매와 정산 입금일을 한 곳에서 봅니다. 상품 수정·신규 등록은 요청을 보내면 두고푸드가 확인 후 반영해요.")).toBeTruthy();
    expect(screen.getByText("SUPPLIER CENTER")).toBeTruthy();
    expect(screen.getByText("두고푸드에서 받은 공급사 아이디로 로그인해 주세요.")).toBeTruthy();
    expect(screen.getByText(/회원가입 없이 두고푸드가 계정을 만들어 드려요/)).toBeTruthy();

    // 아래 버튼 3개: 뒤로가기 · 공급사 사용방법(/how-to/supplier) · 공개 상품 DB로 돌아가기(/)
    expect(screen.getByRole("button", { name: "뒤로가기" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "공급사 사용방법" }).getAttribute("href")).toBe("/how-to/supplier");
    expect(screen.getByRole("link", { name: "공개 상품 DB로 돌아가기" }).getAttribute("href")).toBe("/");
    fireEvent.click(screen.getByRole("link", { name: "공급사 사용방법" }));
    expect(await screen.findByText("공급사 사용방법 화면")).toBeTruthy();
  });

  it("탭 바꾸기: 마스터를 누르면 안내 글·이름표가 바뀌고, ←·→ 키로도 옮김", async () => {
    await renderAt("/supplier");
    fireEvent.click(tab("마스터"));
    expect(tab("마스터").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("관리자 계정으로 로그인해 주세요.")).toBeTruthy();
    expect(screen.getByText("MASTER CONSOLE")).toBeTruthy();
    expect(screen.queryByText("두고푸드에서 받은 공급사 아이디로 로그인해 주세요.")).toBeNull();
    // 공급사 문구(왼쪽 제목)는 그대로
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("내 상품과 정산을");

    fireEvent.keyDown(tab("마스터"), { key: "ArrowLeft" });
    expect(tab("공급사").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("공급사"));
    fireEvent.keyDown(tab("공급사"), { key: "End" });
    expect(tab("마스터").getAttribute("aria-selected")).toBe("true");
    expect(tab("마스터").tabIndex).toBe(0);
    expect(tab("공급사").tabIndex).toBe(-1);
  });

  it("처음 고른 탭: /supplier는 늘 공급사 · /admin은 이 기기에서 마지막으로 쓴 탭(처음이면 첫 번째 공급사)", async () => {
    expect(initialLoginTab("supplier", "master")).toBe("supplier");
    expect(initialLoginTab("admin", null)).toBe("supplier");
    expect(initialLoginTab("admin", "master")).toBe("master");

    window.localStorage.setItem(CENTER_LOGIN_TAB_KEY, "master");
    await renderAt("/admin");
    expect(tab("마스터").getAttribute("aria-selected")).toBe("true");
    cleanup();
    await renderAt("/supplier");
    expect(tab("공급사").getAttribute("aria-selected")).toBe("true");
  });

  it("공급사 탭 + 공급사 아이디 → 공급사 센터 · 공급사 정보부터 물음 · 이 기기는 다음에 공급사 탭", async () => {
    api.supplierName = "농업회사법인 다미 주식회사";
    await renderAt("/admin");
    expect(tab("공급사").getAttribute("aria-selected")).toBe("true");
    login("  dami  ", "pw-for-test");
    expect(await screen.findByText("공급사 대시보드 화면")).toBeTruthy();
    expect(auth.signIn).toHaveBeenCalledWith({ username: "dami", password: "pw-for-test" });
    expect(api.calls[0]).toBe("/supplier/me");
    expect(toastMock.success).toHaveBeenCalledWith("농업회사법인 다미 주식회사 공급사 센터에 로그인했어요.");
    expect(window.localStorage.getItem(CENTER_LOGIN_TAB_KEY)).toBe("supplier");
  });

  it("마스터 탭 + 마스터 아이디 → 운영 홈 주소를 새로 엶(로그인 직후 멈춤 방지 그대로) · 역할부터 물음", async () => {
    api.role = "admin";
    const replace = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, replace } as unknown as Location);
    await renderAt("/admin");
    fireEvent.click(tab("마스터"));
    login("admin", "pw-for-test");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/admin/home"));
    expect(api.calls[0]).toBe("/me/profile");
    expect(screen.getByText("대시보드로 이동 중…")).toBeTruthy();
    expect(window.localStorage.getItem(CENTER_LOGIN_TAB_KEY)).toBe("master");
  });

  it("탭과 다른 계정이어도 그 계정 화면으로: 공급사 탭 + 마스터 아이디 → 운영 홈 · 마스터 탭 + 공급사 아이디 → 공급사 센터", async () => {
    api.role = "admin";
    const replace = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, replace } as unknown as Location);
    await renderAt("/supplier");
    login("admin", "pw-for-test");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/admin/home"));
    cleanup();

    api.role = "user";
    api.supplierName = "봄날농원";
    await renderAt("/admin");
    fireEvent.click(tab("마스터"));
    login("spring", "pw-for-test");
    expect(await screen.findByText("공급사 대시보드 화면")).toBeTruthy();
  });

  it("틀린 비밀번호는 한국어 안내 · 공급사도 마스터도 아닌 계정은 로그아웃하고 안내", async () => {
    auth.signIn.mockResolvedValueOnce({ data: null, error: { status: 401, code: "INVALID_USERNAME_OR_PASSWORD", message: "Invalid username or password" } });
    await renderAt("/admin");
    fireEvent.click(tab("마스터"));
    login("admin", "wrong");
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("아이디 또는 비밀번호가 맞지 않아요."));
    expect(screen.getByRole("button", { name: "로그인" })).toBeTruthy();

    login("someone", "pw-for-test");
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("관리자 권한이 없는 계정입니다."));
    expect(auth.signOut).toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "마스터" })).toBeTruthy();
  });

  it("/supplier에 마스터로 로그인한 채 오면 안내(관리자 화면으로 · 로그아웃) · /admin에 로그인한 채 오면 예전처럼 운영 홈으로", async () => {
    auth.session = { user: { id: "master" } };
    api.role = "admin";
    await renderAt("/supplier");
    expect(await screen.findByText("마스터 관리자 계정으로 로그인되어 있어요. 공급사 센터는 공급사 아이디로 로그인해 주세요.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "관리자 화면으로" }).getAttribute("href")).toBe("/admin/home");
    expect(screen.getByRole("button", { name: "로그아웃" })).toBeTruthy();
    cleanup();

    await renderAt("/admin");
    expect(await screen.findByText("운영 홈 화면")).toBeTruthy();
  });
});
