// 관리자 로그인 직후 멈춤(2026-12-06 관리자 신고 "마스터로 로그인했다고 나온 뒤 1분쯤 아무 버튼도 안 눌린다 — 휴대폰 삼성 인터넷").
// ① 로그인에 성공하면 운영 홈 주소를 새로 엶(화면 안 이동 대신 — 새로 불러온 운영 홈은 바로 눌렸던 운영 기록과 같은 상태), 알림은 새 화면에서 한 번
// ② 휴대폰에서 알림을 누른 손가락이 취소되면 sonner 알림이 '밀어서 닫는 중'에 멈춰 사라지지 않던 것 → pointerup을 대신 보내 풀어 줌
// ③ 관리자 화면 멈춤 기록: 화면이 보이는 동안 2.5초 넘게 멈췄거나 누른 뒤 1초 넘게 기다린 입력이 있을 때만, 멈춤을 알아챈 2초 뒤(또는 화면을 떠날 때) · 한 화면 최대 2번 · 시간 숫자만
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "sonner";
import {
  ADMIN_LOGIN_NOTICE_KEY,
  ADMIN_LOGIN_NOTICE_TTL_MS,
  loginSurvivesReload,
  openAdminAfterLogin,
  peekAdminLoginNotice,
  rememberAdminLoginNotice,
  takeAdminLoginNotice
} from "@/lib/admin-login-handoff";
import { browserLabel, createFreezeWatch, describeTarget, FREEZE_FLUSH_DELAY_MS, FREEZE_WATCH_MS, shouldReportFreeze, type FreezeReport, type FreezeWatchEnv } from "@/lib/freeze-watch";
import { releaseCancelledToastTouch } from "@/lib/toast-touch";

const auth = vi.hoisted(() => ({
  token: "token-1",
  signIn: vi.fn(),
  getSession: vi.fn(),
  refetch: vi.fn(),
  session: null as null | { user: { id: string } },
  isPending: false
}));
const api = vi.hoisted(() => ({ role: "admin", calls: [] as string[] }));

vi.mock("@/lib/auth", () => ({
  authClient: {
    useSession: () => ({ data: auth.session, isPending: auth.isPending, refetch: auth.refetch }),
    signIn: { username: auth.signIn },
    getSession: auth.getSession,
    signOut: vi.fn(async () => undefined)
  },
  clearAuthToken: vi.fn(),
  getAuthToken: () => auth.token
}));

/** 개인 정보 보호 모드처럼 localStorage 쓰기가 막힌 브라우저 — 저장소 확인 칸 쓰기가 실패함(다른 칸은 메모리에 둠) */
function blockLocalStorage() {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === "doogo:storage-probe") throw new DOMException("blocked", "SecurityError");
      items.set(key, String(value));
    },
    removeItem: (key: string) => { items.delete(key); },
    clear: () => items.clear(),
    key: () => null,
    length: 0
  });
}

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(async (path: string) => {
    api.calls.push(path);
    if (path === "/me/profile") return new Response(JSON.stringify({ ok: true, data: { profile: { role: api.role } } }), { status: 200 });
    return new Response(JSON.stringify({ ok: false }), { status: 404 });
  })
}));

beforeEach(() => {
  window.sessionStorage.clear();
  auth.token = "token-1";
  auth.session = null;
  auth.isPending = false;
  auth.signIn.mockReset().mockResolvedValue({ data: { token: "token-1", user: { id: "reviewhub-master-admin" } }, error: null });
  auth.getSession.mockReset().mockResolvedValue({ data: { user: { id: "reviewhub-master-admin" } } });
  auth.refetch.mockReset().mockResolvedValue(undefined);
  api.role = "admin";
  api.calls = [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("로그인 뒤 운영 홈을 새로 열기(lib/admin-login-handoff.ts)", () => {
  it("토큰이 저장소에 남아 있으면 주소를 새로 열고(뒤로 가기에 로그인 화면 없음) 알림은 새 화면에 남김 · 관리자 주소만", () => {
    const replace = vi.fn();
    expect(openAdminAfterLogin("/admin/home", "마스터 관리자로 로그인했습니다.", { replace, persisted: () => true })).toBe("reload");
    expect(replace).toHaveBeenCalledWith("/admin/home");
    expect(peekAdminLoginNotice()).toBe(true);
    expect(takeAdminLoginNotice()).toBe("마스터 관리자로 로그인했습니다.");
    expect(takeAdminLoginNotice()).toBeNull();
    // 저장이 막혀 토큰이 메모리에만 있으면 새로 열면 로그아웃 → 화면 안에서 넘어감
    expect(openAdminAfterLogin("/admin/home", "x", { replace, persisted: () => false })).toBe("spa");
    // 관리자 주소가 아니면 열지 않음
    expect(openAdminAfterLogin("https://example.com/admin/home", "x", { replace, persisted: () => true })).toBe("spa");
    expect(openAdminAfterLogin("/supplier/home", "x", { replace, persisted: () => true })).toBe("spa");
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("새로 열어도 로그인이 이어지는지: 토큰이 있고 localStorage에 쓸 수 있을 때만(시험 칸은 남기지 않음)", () => {
    expect(loginSurvivesReload()).toBe(true);
    expect(window.localStorage.getItem("doogo:storage-probe")).toBeNull();
    auth.token = "";
    expect(loginSurvivesReload()).toBe(false);
    auth.token = "token-1";
    blockLocalStorage();
    expect(loginSurvivesReload()).toBe(false);
  });

  it("알림은 1분 안에 연 화면에서만 · 깨진 값은 버림", () => {
    const now = 1_000_000;
    rememberAdminLoginNotice("A", now);
    expect(takeAdminLoginNotice(now + ADMIN_LOGIN_NOTICE_TTL_MS + 1)).toBeNull();
    expect(window.sessionStorage.getItem(ADMIN_LOGIN_NOTICE_KEY)).toBeNull();
    rememberAdminLoginNotice("B", now);
    expect(peekAdminLoginNotice(now + 5000)).toBe(true);
    expect(takeAdminLoginNotice(now + 5000)).toBe("B");
    window.sessionStorage.setItem(ADMIN_LOGIN_NOTICE_KEY, "{oops");
    expect(takeAdminLoginNotice(now)).toBeNull();
  });
});

describe("관리자 로그인 화면(AdminLoginPage)", () => {
  async function submitLogin() {
    const { AdminLoginPage } = await import("@/pages/admin/CatalogAdmin");
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <Toaster />
        <Routes>
          <Route path="/admin" element={<AdminLoginPage />} />
          <Route path="/admin/home" element={<p>운영 홈(화면 안 이동)</p>} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText("아이디"), { target: { value: "admin" } });
    fireEvent.change(screen.getByLabelText("비밀번호"), { target: { value: "pw-for-test" } });
    fireEvent.click(screen.getByRole("button", { name: "로그인" }));
  }

  it("로그인에 성공하면 운영 홈 주소를 새로 열고(location.replace) '마스터 관리자로 로그인했습니다'는 새 화면 몫으로 남김", async () => {
    const replace = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, replace } as unknown as Location);
    await submitLogin();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/admin/home"));
    expect(auth.signIn).toHaveBeenCalledWith({ username: "admin", password: "pw-for-test" });
    expect(api.calls).toContain("/me/profile");
    expect(takeAdminLoginNotice()).toBe("마스터 관리자로 로그인했습니다.");
    // 새로 여는 동안은 '대시보드로 이동 중…'
    expect(screen.getByText("대시보드로 이동 중…")).toBeTruthy();
    expect(screen.queryByText("운영 홈(화면 안 이동)")).toBeNull();
  });

  it("저장이 막힌 브라우저(토큰이 메모리에만)는 예전처럼 화면 안에서 넘어가고 알림을 바로 보여 줌", async () => {
    blockLocalStorage();
    const replace = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, replace } as unknown as Location);
    await submitLogin();
    await screen.findByText("운영 홈(화면 안 이동)");
    expect(replace).not.toHaveBeenCalled();
    await screen.findByText("마스터 관리자로 로그인했습니다.");
    expect(window.sessionStorage.getItem(ADMIN_LOGIN_NOTICE_KEY)).toBeNull();
  });
});

describe("휴대폰 알림 손가락 취소(lib/toast-touch.ts)", () => {
  it("알림을 누른 손가락이 취소되면(pointercancel) sonner가 '밀어서 닫는 중'에 멈추지 않게 pointerup을 대신 보냄", async () => {
    render(<Toaster />);
    act(() => { toast.success("마스터 관리자로 로그인했습니다."); });
    const toastEl = (await screen.findByText("마스터 관리자로 로그인했습니다.")).closest("[data-sonner-toast]") as HTMLElement;
    expect(toastEl).toBeTruthy();
    const stop = releaseCancelledToastTouch(document);
    const target = toastEl.querySelector("[data-title]") ?? toastEl;
    target.setPointerCapture = () => undefined;
    // 풀어 주는 코드가 없을 때: 멈춤(sonner 그대로의 동작)
    stop();
    act(() => { fireEvent.pointerDown(target, { pointerId: 7, clientX: 10, clientY: 10 }); });
    expect(toastEl.getAttribute("data-swiping")).toBe("true");
    act(() => { fireEvent.pointerCancel(target, { pointerId: 7 }); });
    await act(async () => { await Promise.resolve(); });
    expect(toastEl.getAttribute("data-swiping")).toBe("true");
    act(() => { fireEvent.pointerUp(target, { pointerId: 7 }); });
    expect(toastEl.getAttribute("data-swiping")).toBe("false");
    // 풀어 주는 코드가 있을 때: 취소 뒤 바로 원래대로
    const stop2 = releaseCancelledToastTouch(document);
    act(() => { fireEvent.pointerDown(target, { pointerId: 8, clientX: 10, clientY: 10 }); });
    expect(toastEl.getAttribute("data-swiping")).toBe("true");
    act(() => { fireEvent.pointerCancel(target, { pointerId: 8 }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(toastEl.getAttribute("data-swiping")).toBe("false");
    stop2();
    act(() => { toast.dismiss(); });
  });

  it("알림 밖에서 온 취소는 건드리지 않음", async () => {
    const stop = releaseCancelledToastTouch(document);
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    const seen = vi.fn();
    outside.addEventListener("pointerup", seen);
    fireEvent.pointerCancel(outside, { pointerId: 3 });
    await Promise.resolve();
    expect(seen).not.toHaveBeenCalled();
    stop();
    outside.remove();
  });
});

describe("관리자 화면 멈춤 기록(lib/freeze-watch.ts)", () => {
  function fakeEnv(overrides: Partial<FreezeWatchEnv> = {}) {
    let now = 1000;
    let visible = true;
    let tick: (() => void) | null = null;
    let nextTimer = 10;
    const timers = new Map<number, { fn: () => void; ms: number }>();
    const fire = (ms: number) => {
      for (const [id, timer] of [...timers]) {
        if (timer.ms !== ms) continue;
        timers.delete(id);
        timer.fn();
      }
    };
    const listeners: { visibility?: () => void; pagehide?: () => void } = {};
    const observers: Partial<Record<"longtask" | "event" | "first-input" | "long-animation-frame", (entries: PerformanceEntry[]) => void>> = {};
    const sent: FreezeReport[] = [];
    const env: FreezeWatchEnv = {
      now: () => now,
      setInterval: (fn) => { tick = fn; return 1; },
      clearInterval: () => { tick = null; },
      setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
      clearTimeout: (id) => { timers.delete(id as number); },
      visible: () => visible,
      onVisibilityChange: (fn) => { listeners.visibility = fn; return () => { delete listeners.visibility; }; },
      onPageHide: (fn) => { listeners.pagehide = fn; return () => { delete listeners.pagehide; }; },
      observe: (type, fn) => { observers[type] = fn; return () => { delete observers[type]; }; },
      context: () => ({ path: "/admin/home", nav: "navigate", fromLogin: true, browser: "SamsungBrowser 26.0 · Chrome 122 · Android 14", mobile: true, viewport: "384x854", memoryGb: 8, cores: 8 }),
      pathNow: () => "/admin/home",
      heapMb: () => 120,
      send: (report) => sent.push(report),
      ...overrides
    };
    return {
      env,
      sent,
      observers,
      advance(ms: number) { now += ms; },
      runTick() { tick?.(); },
      ticks(count: number, ms = 500) { for (let i = 0; i < count; i += 1) { now += ms; tick?.(); } },
      setVisible(value: boolean) { visible = value; listeners.visibility?.(); },
      /** 3분 끝 */
      end() { fire(FREEZE_WATCH_MS); },
      /** 멈춤을 알아챈 2초 뒤 보내기 */
      flushes() { fire(FREEZE_FLUSH_DELAY_MS); },
      pendingFlush() { return [...timers.values()].some((timer) => timer.ms === FREEZE_FLUSH_DELAY_MS); },
      pagehide() { listeners.pagehide?.(); }
    };
  }
  /** 0.5초 시계가 (멈춘 시간 + 0.5초) 뒤에 돎 = 그만큼 멈춤 */
  function freeze(fake: ReturnType<typeof fakeEnv>, ms: number) {
    fake.advance(ms + 500);
    fake.runTick();
  }

  it("화면이 보이는 동안 4.2초 멈췄으면 알아챈 2초 뒤에 바로 보냄(early) — 경로·로그인 직후·브라우저·시간 숫자만", () => {
    const fake = fakeEnv();
    createFreezeWatch(fake.env);
    fake.ticks(4);
    freeze(fake, 4200);
    expect(fake.pendingFlush()).toBe(true);
    fake.ticks(3);
    fake.observers.longtask?.([{ name: "self", entryType: "longtask", startTime: 3000, duration: 4100 } as PerformanceEntry]);
    fake.observers.event?.([
      { name: "pointerdown", entryType: "event", startTime: 3200, duration: 4300, processingStart: 7300, processingEnd: 7350, target: document.createElement("button") } as unknown as PerformanceEntry,
      { name: "click", entryType: "event", startTime: 9000, duration: 40, processingStart: 9001, processingEnd: 9005 } as unknown as PerformanceEntry
    ]);
    // 2초를 기다리는 동안 늦게 온 긴 작업·입력 기록까지 모음(그 사이 보내기는 하나만)
    expect(fake.sent).toHaveLength(0);
    fake.flushes();
    expect(fake.sent).toHaveLength(1);
    const report = fake.sent[0];
    expect(report.reason).toBe("early");
    expect(report.maxGapMs).toBe(4200);
    expect(report.gaps).toEqual([{ at: 2000, ms: 4200 }]);
    expect(report.longTasks).toMatchObject({ count: 1, totalMs: 4100, maxMs: 4100 });
    expect(report.slowInputs).toEqual([{ name: "pointerdown", at: 3200, ms: 4300, delay: 4100, target: "button" }]);
    expect(report).toMatchObject({ path: "/admin/home", fromLogin: true, nav: "navigate", mobile: true, heapMb: 120 });
    expect(JSON.stringify(report)).not.toMatch(/token|password|email|admin@/i);
    // 새 멈춤이 없으면 3분 끝·화면을 떠날 때 다시 보내지 않음
    fake.ticks(3);
    fake.end();
    fake.pagehide();
    expect(fake.sent).toHaveLength(1);
  });

  // 2026-12-06 두 번째(휴대폰 기록: 운영 홈을 연 뒤 약 2초에 긴 작업 하나가 13~17초): 긴 화면 그리기(LoAF)의 코드·스타일·배치 시간과
  // 오래 걸린 코드 이름(파일 이름만 — 주소·검색어 버림), 화면 환경을 함께 보냄
  it("긴 화면 그리기(LoAF) 가장 긴 3개 — 코드 시간 · 스타일·배치 시간 · 오래 걸린 코드 3개(파일 이름·함수·위치) + 화면 환경", () => {
    const env = { dark: true, theme: "dark", dpr: 2.63, rootFont: 16, sheets: 9, rules: 13200, nodes: 640, widgets: 1, imgs: 2 };
    const fake = fakeEnv({ envInfo: () => env });
    createFreezeWatch(fake.env);
    fake.ticks(2);
    freeze(fake, 13421);
    const loaf = (startTime: number, duration: number, extra: Record<string, unknown> = {}) => ({ name: "long-animation-frame", entryType: "long-animation-frame", startTime, duration, ...extra }) as unknown as PerformanceEntry;
    fake.observers["long-animation-frame"]?.([
      loaf(100, 120),
      loaf(3232, 13441, {
        blockingDuration: 13391,
        styleAndLayoutStart: 3232 + 141,
        renderStart: 3232 + 131,
        scripts: [
          { duration: 30, forcedStyleAndLayoutDuration: 0, invokerType: "event-listener", invoker: "MessagePort.onmessage", sourceURL: "https://doogofood.site/assets/index-Db5ViuqN.js?v=1#x", sourceFunctionName: "D", sourceCharPosition: 4360 },
          { duration: 90, forcedStyleAndLayoutDuration: 80, invokerType: "user-callback", invoker: "FrameRequestCallback", sourceURL: "https://doogofood.site/assets/AdminHomeBoard-x.js", sourceFunctionName: "measure", sourceCharPosition: 120 },
          { duration: 5, invokerType: "classic-script", invoker: "", sourceURL: "", sourceFunctionName: "", sourceCharPosition: -1 },
          { duration: 1, invokerType: "classic-script", invoker: "", sourceURL: "", sourceFunctionName: "", sourceCharPosition: -1 }
        ]
      }),
      loaf(20000, 400), loaf(21000, 300), loaf(22000, 250)
    ]);
    fake.flushes();
    const report = fake.sent[0];
    expect(report.frames).toHaveLength(3);
    expect(report.frames?.map((frame) => frame.ms)).toEqual([13441, 400, 300]);
    const [big] = report.frames!;
    expect(big).toMatchObject({ at: 3232, ms: 13441, block: 13391, script: 126, style: 13300, render: 13310 });
    expect(big.scripts).toEqual([
      { ms: 90, fsl: 80, type: "user-callback", inv: "FrameRequestCallback", src: "AdminHomeBoard-x.js:measure:120" },
      { ms: 30, fsl: 0, type: "event-listener", inv: "MessagePort.onmessage", src: "index-Db5ViuqN.js:D:4360" },
      { ms: 5, fsl: 0, type: "classic-script", inv: "", src: "::-1" }
    ]);
    expect(report.env).toEqual(env);
    expect(JSON.stringify(report)).not.toContain("doogofood.site");
  });

  it("화면 환경을 읽다 오류가 나도 기록은 보냄(환경 칸만 빠짐)", () => {
    const fake = fakeEnv({ envInfo: () => { throw new Error("no"); } });
    createFreezeWatch(fake.env);
    fake.ticks(2);
    freeze(fake, 3000);
    fake.flushes();
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].env).toBeUndefined();
    expect(fake.sent[0].frames).toBeUndefined();
  });

  it("2.5초 넘는 멈춤이 또 있으면 한 번 더(한 화면에 최대 2번) · 기다리던 보내기는 화면을 떠날 때 바로(end)", () => {
    const fake = fakeEnv();
    createFreezeWatch(fake.env);
    fake.ticks(2);
    freeze(fake, 3000);
    fake.flushes();
    expect(fake.sent.map((report) => report.reason)).toEqual(["early"]);
    fake.ticks(2);
    freeze(fake, 2000); // 2.5초 아래 멈춤은 적기만 하고 다시 보내지 않음
    expect(fake.pendingFlush()).toBe(false);
    fake.ticks(2);
    freeze(fake, 41_000);
    expect(fake.pendingFlush()).toBe(true);
    fake.pagehide();
    expect(fake.pendingFlush()).toBe(false);
    expect(fake.sent.map((report) => report.reason)).toEqual(["early", "end"]);
    expect(fake.sent[1].gaps.map((gap) => gap.ms)).toEqual([3000, 2000, 41_000]);
    expect(fake.sent[1].maxGapMs).toBe(41_000);
    // 처음 보낸 기록은 그때 값 그대로(나중 멈춤이 끼어들지 않음)
    expect(fake.sent[0].gaps.map((gap) => gap.ms)).toEqual([3000]);
  });

  it("세 번째 멈춤은 보내지 않음(최대 2번)", () => {
    const fake = fakeEnv();
    createFreezeWatch(fake.env);
    fake.ticks(1);
    freeze(fake, 3000);
    fake.flushes();
    fake.ticks(1);
    freeze(fake, 4000);
    fake.flushes();
    fake.ticks(1);
    freeze(fake, 5000);
    expect(fake.pendingFlush()).toBe(false);
    fake.end();
    expect(fake.sent.map((report) => report.reason)).toEqual(["early", "early"]);
  });

  it("다른 앱·탭을 보고 온 시간(화면 숨김)은 멈춤이 아님 · 멈춘 적 없으면 보내지 않음", () => {
    const fake = fakeEnv();
    createFreezeWatch(fake.env);
    fake.ticks(3);
    fake.setVisible(false);
    fake.advance(60_000);
    fake.setVisible(true);
    fake.runTick();
    fake.ticks(3);
    freeze(fake, 2000); // 1.5~2.5초 멈춤은 적기만 함
    expect(fake.pendingFlush()).toBe(false);
    fake.end();
    expect(fake.sent).toHaveLength(0);
  });

  it("화면을 떠나면(pagehide) 그때까지 잰 것으로 보냄 · 누른 뒤 1초 넘게 기다린 입력만 있어도 보냄", () => {
    const fake = fakeEnv();
    createFreezeWatch(fake.env);
    fake.ticks(2);
    fake.observers["first-input"]?.([{ name: "pointerdown", entryType: "first-input", startTime: 1500, duration: 1400, processingStart: 2800, processingEnd: 2810, target: null } as unknown as PerformanceEntry]);
    expect(fake.pendingFlush()).toBe(true);
    fake.pagehide();
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].reason).toBe("end");
    expect(fake.sent[0].slowInputs[0]).toMatchObject({ name: "pointerdown", delay: 1300 });
    expect(fake.sent[0].maxGapMs).toBe(0);
    fake.flushes();
    expect(fake.sent).toHaveLength(1);
  });

  it("보내는 기준·브라우저 이름·누른 곳 이름", () => {
    expect(shouldReportFreeze({ maxGapMs: 2499, slowInputs: [], longTasks: { count: 0, totalMs: 0, maxMs: 0, top: [] } })).toBe(false);
    expect(shouldReportFreeze({ maxGapMs: 2500, slowInputs: [], longTasks: { count: 0, totalMs: 0, maxMs: 0, top: [] } })).toBe(true);
    expect(shouldReportFreeze({ maxGapMs: 0, slowInputs: [], longTasks: { count: 20, totalMs: 8000, maxMs: 900, top: [] } })).toBe(true);
    expect(browserLabel("Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36")).toBe("SamsungBrowser 26.0 · Chrome 122 · Android 14");
    expect(browserLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1")).toBe("Safari 17.5 · iOS 17_5");
    const bar = document.createElement("nav");
    bar.className = "app-tabbar";
    const button = document.createElement("button");
    button.className = "is-active extra third";
    button.textContent = "비밀 글자";
    bar.appendChild(button);
    document.body.appendChild(bar);
    expect(describeTarget(button)).toBe("button.is-active.extra[tabbar]");
    bar.remove();
  });
});
