// 관리자 화면 멈춤 기록(2026-12-06 관리자 신고 "마스터로 로그인했다고 나온 뒤 1분쯤 아무 버튼도 안 눌린다 — 휴대폰 삼성 인터넷").
// 개발 환경(PC 크롬으로 휴대폰 흉내·CPU 4~6배 느리게)에서는 같은 순서로 해도 1초 안에 눌려 원인을 끝까지 확인하지 못했습니다.
// 그래서 관리자 화면을 연 뒤 3분 동안 아래만 재고, 멈춘 적이 있을 때만 서버 기록(`[admin-diag] freeze`)에 보냅니다:
//  ① 화면이 멈춘 시간 — 0.5초마다 도는 시계가 1.5초 넘게 늦은 때(화면이 보이는 동안만, 다른 앱·탭을 본 시간은 뺌)
//  ② 긴 작업(longtask) 수·합계·가장 긴 것
//  ③ 누른 뒤 0.2초 넘게 늦은 손가락·키 입력(Event Timing — 입력 종류·늦은 시간·누른 곳의 태그와 class 이름)
// 보내는 조건: 2.5초 넘게 멈췄거나 누른 뒤 1초 넘게 기다린 입력이 있었거나 긴 작업 합계가 8초를 넘음.
// 보내는 때: 멈춤을 알아챈 2초 뒤(reason "early" — 화면을 떠날 때만 보내면 새로 고침 순간에 기록이 사라질 수 있어서)와
// 3분이 끝나거나 화면을 떠날 때(reason "end"). 한 화면에서 최대 2번, 두 번째는 2.5초 넘는 멈춤이 또 있었을 때만.
// 보내는 것: 경로(주소의 / 뒤만)·열린 방식·로그인 직후인지·브라우저 이름과 버전·화면 크기·기기 메모리·시간 숫자.
// 아이디·이름·이메일·상품·주문 자료·누른 글자·화면 글자는 보내지 않습니다. 서버는 기록만 남기고 저장하지 않습니다(apps/server/routes/admin-diag.route.ts).
// 2026-12-06 두 번째(휴대폰 기록: 운영 홈을 연 뒤 약 2초에 긴 작업 하나가 13~17초 — 개발 환경에서는 같은 숫자·사진·글꼴로도 0.3초 안이라 원인을
// 기기에서 봐야 함): 긴 화면 그리기(Long Animation Frame, 크롬 123+·삼성 인터넷)마다 ④ 코드 시간·스타일·배치(화면 그리기) 시간과 가장 오래 걸린
// 코드 3개(파일 이름·함수 이름·위치·부른 곳 종류 — 우리 화면 코드 이름만)와 ⑤ 화면 환경(다크 모드·화면 배율·글자 크기·스타일 규칙 수·화면 요소 수·
// 운영 홈 칸 수·그림 수)을 함께 보냅니다. 이것으로 '코드가 오래 돈 것'인지 '화면 그리기(스타일·배치)가 오래 걸린 것'인지와 어느 함수인지 가릅니다.
import { apiFetch } from "@/lib/api";
import { peekAdminLoginNotice } from "@/lib/admin-login-handoff";

export const FREEZE_WATCH_MS = 3 * 60 * 1000;
export const FREEZE_TICK_MS = 500;
/** 이만큼 늦은 시계는 '멈춤'으로 적음 */
export const FREEZE_GAP_MS = 1500;
/** 보내는 조건 */
export const FREEZE_REPORT_GAP_MS = 2500;
export const FREEZE_REPORT_INPUT_DELAY_MS = 1000;
export const FREEZE_REPORT_LONG_TASK_TOTAL_MS = 8000;
/** 멈춤을 알아챈 뒤 이만큼 기다렸다 보냄(늦게 오는 입력·긴 작업 기록까지 모으려고) */
export const FREEZE_FLUSH_DELAY_MS = 2000;
/** 한 화면(문서)에서 보내는 기록 수 */
export const FREEZE_MAX_REPORTS = 2;
const SLOW_INPUT_MS = 200;
const MAX_ITEMS = 10;

export type FreezeReport = {
  v: 1;
  /** early = 멈춤을 알아챈 2초 뒤 · end = 3분이 끝나거나 화면을 떠날 때 */
  reason: "early" | "end";
  path: string;
  pathNow: string;
  nav: string;
  fromLogin: boolean;
  watchedMs: number;
  startedAtMs: number;
  browser: string;
  mobile: boolean;
  viewport: string;
  memoryGb: number | null;
  cores: number | null;
  heapMb: number | null;
  hiddenCount: number;
  maxGapMs: number;
  gaps: Array<{ at: number; ms: number }>;
  longTasks: { count: number; totalMs: number; maxMs: number; top: Array<{ at: number; ms: number }> };
  slowInputs: Array<{ name: string; at: number; ms: number; delay: number; target: string }>;
  /** 가장 긴 화면 그리기 3개(LoAF) — script = 코드 시간 합, style = 스타일·배치 시작부터 끝까지, render = 화면 그리기 시작부터 끝까지 */
  frames?: FreezeFrame[];
  /** 보낼 때 화면 환경(숫자·켜짐 여부만) */
  env?: FreezeEnvInfo;
};

export type FreezeFrame = {
  at: number;
  ms: number;
  block: number;
  script: number;
  style: number;
  render: number;
  scripts: Array<{ ms: number; fsl: number; type: string; inv: string; src: string }>;
};

export type FreezeEnvInfo = {
  dark: boolean;
  theme: string;
  dpr: number;
  rootFont: number;
  sheets: number;
  rules: number;
  nodes: number;
  widgets: number;
  imgs: number;
};

type LoafScript = { duration?: number; forcedStyleAndLayoutDuration?: number; invokerType?: string; invoker?: string; sourceURL?: string; sourceFunctionName?: string; sourceCharPosition?: number };
type LoafEntry = PerformanceEntry & { blockingDuration?: number; renderStart?: number; styleAndLayoutStart?: number; scripts?: LoafScript[] };
const FRAME_MIN_MS = 200;
const MAX_FRAMES = 3;

/** 긴 화면 그리기 하나를 보낼 모양으로(파일은 이름만 — 주소·검색어는 버림) */
export function describeFrame(entry: LoafEntry): FreezeFrame {
  const end = entry.startTime + entry.duration;
  const scripts = (entry.scripts ?? []).map((script) => {
    const file = String(script.sourceURL ?? "").split(/[?#]/)[0].split("/").pop() ?? "";
    const where = `${file}:${String(script.sourceFunctionName ?? "").slice(0, 40)}:${Number(script.sourceCharPosition ?? -1)}`;
    return {
      ms: Math.round(script.duration ?? 0),
      fsl: Math.round(script.forcedStyleAndLayoutDuration ?? 0),
      type: String(script.invokerType ?? "").slice(0, 24),
      inv: String(script.invoker ?? "").slice(0, 60),
      src: where.slice(0, 100)
    };
  });
  return {
    at: Math.round(entry.startTime),
    ms: Math.round(entry.duration),
    block: Math.round(entry.blockingDuration ?? 0),
    script: scripts.reduce((sum, script) => sum + script.ms, 0),
    style: entry.styleAndLayoutStart ? Math.max(0, Math.round(end - entry.styleAndLayoutStart)) : 0,
    render: entry.renderStart ? Math.max(0, Math.round(end - entry.renderStart)) : 0,
    scripts: scripts.sort((a, b) => b.ms - a.ms).slice(0, 3)
  };
}

type EventTimingEntry = PerformanceEntry & { processingStart?: number; processingEnd?: number; target?: Node | null; interactionId?: number };

/** 브라우저 이름·버전만(예: "SamsungBrowser 26.0 · Chrome 122 · Android 14") — 전체 UA 문자열은 보내지 않음 */
export function browserLabel(ua: string) {
  const parts: string[] = [];
  const pick = (re: RegExp, name: string) => {
    const match = ua.match(re);
    if (match) parts.push(`${name} ${match[1]}`);
  };
  pick(/SamsungBrowser\/([\d.]+)/, "SamsungBrowser");
  pick(/Whale\/([\d.]+)/, "Whale");
  pick(/EdgA?\/([\d.]+)/, "Edge");
  pick(/Firefox\/([\d.]+)/, "Firefox");
  pick(/(?:Chrome|CriOS)\/(\d+)/, "Chrome");
  if (!parts.length) pick(/Version\/([\d.]+).*Safari/, "Safari");
  pick(/Android ([\d.]+)/, "Android");
  pick(/(?:iPhone|CPU) OS ([\d_]+)/, "iOS");
  return parts.join(" · ").slice(0, 120) || "unknown";
}

/** 누른 곳: 태그 + 첫 class 이름 두 개까지(글자·주소는 넣지 않음) */
export function describeTarget(node: Node | null | undefined) {
  if (!node || node.nodeType !== 1) return "";
  const element = node as Element;
  const classes = typeof element.className === "string" ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
  const owner = element.closest?.("[data-sonner-toast]") ? "[toast]" : element.closest?.(".app-tabbar") ? "[tabbar]" : "";
  return `${element.tagName.toLowerCase()}${classes.map((name) => `.${name}`).join("")}${owner}`.slice(0, 80);
}

export function shouldReportFreeze(report: Pick<FreezeReport, "maxGapMs" | "slowInputs" | "longTasks">) {
  return report.maxGapMs >= FREEZE_REPORT_GAP_MS
    || report.slowInputs.some((input) => input.delay >= FREEZE_REPORT_INPUT_DELAY_MS)
    || report.longTasks.totalMs >= FREEZE_REPORT_LONG_TASK_TOTAL_MS;
}

export type FreezeWatchEnv = {
  now: () => number;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  visible: () => boolean;
  onVisibilityChange: (fn: () => void) => () => void;
  onPageHide: (fn: () => void) => () => void;
  observe: (type: "longtask" | "event" | "first-input" | "long-animation-frame", fn: (entries: PerformanceEntry[]) => void) => () => void;
  /** 보낼 때 화면 환경(없으면 보내지 않음) */
  envInfo?: () => FreezeEnvInfo | null;
  context: () => Pick<FreezeReport, "path" | "nav" | "fromLogin" | "browser" | "mobile" | "viewport" | "memoryGb" | "cores">;
  pathNow: () => string;
  heapMb: () => number | null;
  send: (report: FreezeReport) => void;
  windowMs?: number;
};

/** 시험·실제 공용: 재기 시작하고, 멈춤이 있었으면 알아챈 2초 뒤에(없었으면 끝날 때 3분·화면을 떠날 때도) 보냄. 돌려주는 함수는 지금 끝내기. */
export function createFreezeWatch(env: FreezeWatchEnv) {
  const startedAt = env.now();
  const context = env.context();
  let last = startedAt;
  let lastVisibilityChange = Number.NEGATIVE_INFINITY;
  let hiddenCount = 0;
  let done = false;
  const gaps: FreezeReport["gaps"] = [];
  let maxGapMs = 0;
  const longTasks = { count: 0, totalMs: 0, maxMs: 0, top: [] as Array<{ at: number; ms: number }> };
  const slowInputs: FreezeReport["slowInputs"] = [];
  const seenInputs = new Set<string>();
  const frames: FreezeFrame[] = [];
  /** 보내는 조건(2.5초)을 넘은 멈춤 수 · 보낸 기록 수 · 보낼 때의 멈춤 수 · 기다리는 보내기 */
  let bigGaps = 0;
  let sentCount = 0;
  let sentBigGaps = 0;
  let flushTimer: unknown = null;

  const snapshot = (reason: FreezeReport["reason"]): FreezeReport => ({
    v: 1,
    reason,
    ...context,
    pathNow: env.pathNow(),
    watchedMs: Math.round(env.now() - startedAt),
    startedAtMs: Math.round(startedAt),
    heapMb: env.heapMb(),
    hiddenCount,
    maxGapMs,
    gaps: gaps.slice(),
    longTasks: { ...longTasks, top: longTasks.top.slice() },
    slowInputs: slowInputs.slice().sort((a, b) => a.at - b.at),
    ...(frames.length ? { frames: frames.slice() } : {}),
    ...(() => {
      try {
        const info = env.envInfo?.();
        return info ? { env: info } : {};
      } catch {
        return {};
      }
    })()
  });
  /** 보낼 것이 있음: 아직 2번 안 보냈고 보내는 조건을 넘었고, 처음이거나 지난번 뒤에 2.5초 넘는 멈춤이 또 있었음 */
  const hasNews = () => sentCount < FREEZE_MAX_REPORTS
    && shouldReportFreeze({ maxGapMs, slowInputs, longTasks })
    && (sentCount === 0 || bigGaps > sentBigGaps);
  const flush = (reason: FreezeReport["reason"]) => {
    if (!hasNews()) return;
    sentCount += 1;
    sentBigGaps = bigGaps;
    env.send(snapshot(reason));
  };
  const scheduleFlush = () => {
    if (done || flushTimer !== null || !hasNews()) return;
    flushTimer = env.setTimeout(() => {
      flushTimer = null;
      if (!done) flush("early");
    }, FREEZE_FLUSH_DELAY_MS);
  };

  const tick = () => {
    const now = env.now();
    const late = now - last - FREEZE_TICK_MS;
    // 화면이 보이는 동안 시계가 늦었으면 멈춤(그 사이 다른 앱·탭으로 갔다 왔으면 브라우저가 일부러 늦춘 것이라 뺌)
    if (late >= FREEZE_GAP_MS && env.visible() && lastVisibilityChange < last) {
      const ms = Math.round(late);
      maxGapMs = Math.max(maxGapMs, ms);
      if (gaps.length < MAX_ITEMS) gaps.push({ at: Math.round(last - startedAt), ms });
      if (ms >= FREEZE_REPORT_GAP_MS) bigGaps += 1;
      last = now;
      scheduleFlush();
      return;
    }
    last = now;
  };
  const interval = env.setInterval(tick, FREEZE_TICK_MS);
  const stopVisibility = env.onVisibilityChange(() => {
    lastVisibilityChange = env.now();
    last = lastVisibilityChange;
    if (!env.visible()) hiddenCount += 1;
  });
  const stopLongTasks = env.observe("longtask", (entries) => {
    for (const entry of entries) {
      const ms = Math.round(entry.duration);
      longTasks.count += 1;
      longTasks.totalMs += ms;
      longTasks.maxMs = Math.max(longTasks.maxMs, ms);
      longTasks.top.push({ at: Math.round(entry.startTime), ms });
      longTasks.top.sort((a, b) => b.ms - a.ms);
      longTasks.top.length = Math.min(longTasks.top.length, 5);
    }
    scheduleFlush();
  });
  const onInputs = (entries: PerformanceEntry[]) => {
    for (const raw of entries) {
      const entry = raw as EventTimingEntry;
      const delay = Math.max(0, Math.round((entry.processingStart ?? entry.startTime) - entry.startTime));
      const ms = Math.round(entry.duration);
      if (ms < SLOW_INPUT_MS && delay < SLOW_INPUT_MS) continue;
      const key = `${entry.name}:${Math.round(entry.startTime)}`;
      if (seenInputs.has(key)) continue;
      seenInputs.add(key);
      const item = { name: entry.name.slice(0, 24), at: Math.round(entry.startTime), ms, delay, target: describeTarget(entry.target) };
      if (slowInputs.length < MAX_ITEMS) slowInputs.push(item);
      else {
        // 가장 덜 늦은 것을 더 늦은 것으로 바꿈(가장 나쁜 입력이 남게)
        const weakest = slowInputs.reduce((min, current, index) => (current.delay < slowInputs[min].delay ? index : min), 0);
        if (item.delay > slowInputs[weakest].delay) slowInputs[weakest] = item;
      }
    }
    scheduleFlush();
  };
  const stopEvents = env.observe("event", onInputs);
  const stopFirstInput = env.observe("first-input", onInputs);
  // 긴 화면 그리기(LoAF): 0.2초 넘는 것 중 가장 긴 3개만
  const stopFrames = env.observe("long-animation-frame", (entries) => {
    for (const raw of entries) {
      if (raw.duration < FRAME_MIN_MS) continue;
      frames.push(describeFrame(raw as LoafEntry));
      frames.sort((a, b) => b.ms - a.ms);
      frames.length = Math.min(frames.length, MAX_FRAMES);
    }
  });

  const finish = () => {
    if (done) return;
    done = true;
    tick();
    env.clearInterval(interval);
    env.clearTimeout(timer);
    if (flushTimer !== null) env.clearTimeout(flushTimer);
    flushTimer = null;
    stopVisibility();
    stopPageHide();
    stopLongTasks();
    stopEvents();
    stopFirstInput();
    stopFrames();
    // 아직 보내지 않은 멈춤(기다리던 보내기 포함)만 보냄
    flush("end");
  };
  const timer = env.setTimeout(finish, env.windowMs ?? FREEZE_WATCH_MS);
  const stopPageHide = env.onPageHide(finish);
  return finish;
}

function navigationType() {
  try {
    const entry = performance.getEntriesByType?.("navigation")?.[0] as (PerformanceEntry & { type?: string }) | undefined;
    return (entry?.type ?? "unknown").slice(0, 16);
  } catch {
    return "unknown";
  }
}

let running = false;

/** 관리자 화면(CatalogAdmin)이 한 번 부름 — 화면을 연(문서를 새로 연) 뒤 한 번만 잼 */
export function startFreezeWatch(send: (report: FreezeReport) => void = sendFreezeReport) {
  if (running || typeof window === "undefined" || typeof document === "undefined") return;
  running = true;
  const supported = typeof PerformanceObserver === "function" ? (PerformanceObserver.supportedEntryTypes ?? []) : [];
  createFreezeWatch({
    now: () => performance.now(),
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id as number),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    visible: () => document.visibilityState === "visible",
    onVisibilityChange: (fn) => {
      document.addEventListener("visibilitychange", fn);
      return () => document.removeEventListener("visibilitychange", fn);
    },
    onPageHide: (fn) => {
      window.addEventListener("pagehide", fn);
      return () => window.removeEventListener("pagehide", fn);
    },
    observe: (type, fn) => {
      if (!supported.includes(type)) return () => undefined;
      try {
        const observer = new PerformanceObserver((list) => fn(list.getEntries()));
        observer.observe(type === "event" ? ({ type, buffered: true, durationThreshold: 104 } as PerformanceObserverInit) : { type, buffered: true });
        return () => observer.disconnect();
      } catch {
        return () => undefined;
      }
    },
    context: () => ({
      path: window.location.pathname.slice(0, 80),
      nav: navigationType(),
      fromLogin: peekAdminLoginNotice(),
      browser: browserLabel(navigator.userAgent ?? ""),
      mobile: /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent ?? ""),
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      memoryGb: typeof (navigator as { deviceMemory?: number }).deviceMemory === "number" ? (navigator as { deviceMemory?: number }).deviceMemory ?? null : null,
      cores: typeof navigator.hardwareConcurrency === "number" ? navigator.hardwareConcurrency : null
    }),
    pathNow: () => window.location.pathname.slice(0, 80),
    envInfo: () => {
      let rules = 0;
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          rules += sheet.cssRules.length;
        } catch {
          // 다른 주소의 스타일(글꼴 등)은 셀 수 없음
        }
      }
      const root = document.documentElement;
      return {
        dark: typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches,
        theme: (root.getAttribute("data-theme") ?? "").slice(0, 8),
        dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
        rootFont: Math.round(parseFloat(getComputedStyle(root).fontSize || "0") * 10) / 10,
        sheets: document.styleSheets.length,
        rules,
        nodes: document.getElementsByTagName("*").length,
        widgets: document.querySelectorAll(".ahb-widget").length,
        imgs: document.images.length
      };
    },
    heapMb: () => {
      const memory = (performance as { memory?: { usedJSHeapSize?: number } }).memory;
      return typeof memory?.usedJSHeapSize === "number" ? Math.round(memory.usedJSHeapSize / 1048576) : null;
    },
    send
  });
}

/** 서버 기록으로 보냄(관리자만 받는 주소, 화면을 떠나는 중에도 보내지게 keepalive) */
export function sendFreezeReport(report: FreezeReport) {
  void apiFetch("/admin-diag/freeze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(report),
    keepalive: true,
    silent: true
  }).catch(() => undefined);
}

/** 시험 전용 */
export function resetFreezeWatchForTest() {
  running = false;
}
