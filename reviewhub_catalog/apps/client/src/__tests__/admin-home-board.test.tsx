// 관리자 운영 홈(2026-11-24): 판매 요약·매출처·공급사 증감·상품 현황 등 칸(위젯), 칸 빼기·넣기·순서 바꾸기(아이디마다 서버 저장),
// 날짜별 판매 막대 금액 말풍선, 잘 팔린 상품 썸네일.
// 2026-12-06 네 번째 요청 "모바일·PC 모두 주문현황 / 기간별매출 / 상품판매 TOP 10만 — 3개만 무조건 켜지게": 기본 배치는
// 최근 7일간 주문 현황 · 기간별 매출 · 상품 판매 TOP 10(동기화 버튼은 머리), 그 전에 저장한 배치(표시 'home-v2'까지)는 한 번 새 기본으로
// (known에 HOME_LAYOUT_MARK 'home-v3'가 있는 배치만 그대로). 아래 시험 대부분은 예전 기본 14칸(FULL_LAYOUT)을 저장해 둔 아이디로 칸 내용을 봅니다.
// 같은 날 속도 개선: 운영 홈 숫자(overview)는 그 숫자를 쓰는 칸이 화면에 있을 때만 부르고, 다음에 열 때 미리 보낼 자료를 이 기기에 적어 둡니다.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("@/lib/auth", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "u-admin", name: "마스터 관리자" } }, isPending: false }), signOut: async () => undefined },
  clearAuthToken: () => undefined
}));
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { AdminHomeBoard, DEFAULT_HOME_LAYOUT, HOME_LAYOUT_MARK, HOME_WIDGETS, normalizeHomeLayout } from "@/pages/admin/AdminHomeBoard";
import { resetBaljuoraRunnerForTest, setSyncSetupHidden } from "@/lib/baljuora-window";
import type { AdminHomeData } from "@/pages/catalog/types";
import { DEFAULT_SALES_BASIS } from "@repo/shared/baljuora-dashboard";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data: body }), { status, headers: { "Content-Type": "application/json" } });
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const monthStart = `${today.slice(0, 7)}-01`;

const totals = { amount: 9_921_066, quantity: 632, orders: 332, buyers: 38, cost: 9_628_040, returnAmount: 1_213_455, lines: 631 };
const summary = {
  from: monthStart,
  to: today,
  today,
  hasData: true,
  totals,
  previous: { from: "2026-10-08", to: "2026-10-31", amount: 6_116_000, orders: 200 },
  pending: { count: 0, amount: 0 },
  todaySales: {
    totals: { ...totals, amount: 673_663, orders: 18 },
    topProducts: [
      { key: "p1", productId: "p1", name: "지리산 도라지 진액 30포", supplierName: "대현에덴", categoryName: "건강식품", amount: 104_500, quantity: 11, orders: 3, imageUrl: "https://img.test/doraji.jpg" },
      { key: "p2", productId: null, name: "발주오라에만 있는 김", supplierName: null, categoryName: "DB센터 미연결 상품", amount: 58_410, quantity: 3, orders: 1, imageUrl: null }
    ]
  },
  // 매달 1일에는 이달 첫날 = 오늘이라 같은 날짜 막대가 둘이 되지 않게(2026-12-01 테스트가 1일에만 실패하던 것)
  daily: [{ date: monthStart, amount: 1_234_500, orders: 21, quantity: 40 }, ...(today === monthStart ? [] : [{ date: today, amount: 673_663, orders: 18, quantity: 30 }])],
  topProducts: [{ key: "p1", productId: "p1", name: "지리산 도라지 진액 30포", supplierName: "대현에덴", categoryName: "건강식품", amount: 862_500, quantity: 69, orders: 21, imageUrl: "https://img.test/doraji.jpg" }],
  topSuppliers: [{ name: "대현에덴", amount: 5_510_000, quantity: 432, products: 50 }],
  categories: [{ categoryId: "cat-health", categoryName: "건강식품", amount: 5_870_000, quantity: 465 }],
  topBuyers: [{ key: "b1", name: "나도건강", amount: 3_460_000, orders: 99, quantity: 270 }],
  // 두고푸드 수익 나눠 보기(2026-11-25)
  breakdown: {
    commission: { amount: 8_921_066, fee: 892_107, suppliers: 12, minRate: 10, maxRate: 10 },
    wholesale: { amount: 1_000_000, cost: 820_000, margin: 180_000, suppliers: 2, costMissing: 0 },
    shipping: { received: 99_000, paid: 72_000, margin: 27_000 },
    unassigned: { amount: 0, suppliers: 0 },
    profit: 1_099_107
  },
  sync: null
};

const memberStats = {
  asOf: today,
  since: "2026-10-25",
  buyers: { total: 816, previous: 783, change: 33, changeRate: 4.2, basis: "joined", recent: 33, activeBuyers: 38 },
  suppliers: { total: 52, previous: 53, change: -1, changeRate: -1.9, basis: "snapshot", recent: 0, accounts: 3 }
};

const overview: AdminHomeData = {
  overview: {
    productCount: 2076,
    visibleProductCount: 1837,
    soldOutProductCount: 235,
    priceHistoryCount: 3958,
    sourcingCounts: { received: 2, reviewing: 3, completed: 3 },
    recentNotices: [{ id: "n1", title: "발주 마감시간 안내", isPinned: true, updatedAt: "2026-09-26T00:00:00Z" }]
  } as AdminHomeData["overview"],
  baljuora: { ready: true, linkedCount: 2071, lastCompareAt: null, lastPushAt: "2026-11-24T06:01:00Z", lastPushSummary: null }
};

// 예전 기본 14칸(2026-12-06 전) — '+ 칸 추가'로 다시 넣을 수 있는 칸들
const FULL_LAYOUT = ["sales-kpi", "baljuora-recent", "baljuora-periods", "baljuora-sellers", "baljuora-products", "members", "catalog-stats", "sales-today", "sales-daily", "sales-top10", "sourcing", "baljuora", "notices", "rank-buyers"];
const ALL_WIDGET_IDS = HOME_WIDGETS.map((widget) => widget.id as string);
/** 새 기본 뒤에 저장한 배치(표시 있음) */
const marked = (visible: string[], sizes: Record<string, string> = {}) => ({ visible, known: [...ALL_WIDGET_IDS, HOME_LAYOUT_MARK], sizes });

let savedLayout: unknown = null;
const puts: Array<{ visible: string[]; sizes: Record<string, string> }> = [];

beforeEach(() => {
  savedLayout = null;
  puts.length = 0;
  window.localStorage.clear();
  apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.startsWith("/baljuora/admin/sales/summary")) return json(summary);
    if (path === "/catalog/admin/member-stats") return json(memberStats);
    if (path === "/catalog/admin/home-layout") {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        puts.push(body);
        savedLayout = body;
        return json({ layout: body });
      }
      if (init?.method === "DELETE") {
        savedLayout = null;
        return json({ reset: true });
      }
      return json({ layout: savedLayout });
    }
    return json({}, 404);
  });
});

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  vi.useRealTimers();
});

function renderBoard() {
  return render(<MemoryRouter><AdminHomeBoard overview={overview} /></MemoryRouter>);
}

function widgetOrder(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(".ahb-widget")).map((element) => element.dataset.widget);
}

describe("운영 홈 배치 규칙", () => {
  it("기본 배치는 주문 현황·기간별 매출·상품 판매 TOP 10 세 칸(2026-12-06 네 번째) — 그 전에 저장한 배치(표시 없음·'home-v2')는 한 번 새 기본으로, 표시가 있으면 그대로", () => {
    const three = ["baljuora-recent", "baljuora-periods", "sales-top10"];
    expect(DEFAULT_HOME_LAYOUT).toEqual(three);
    expect(HOME_LAYOUT_MARK).toBe("home-v3");
    expect(normalizeHomeLayout(null)).toEqual({ visible: three, sizes: {} });
    // 예전 14칸·예전에 고쳐 둔 배치 모두(known에 표시 없음) → 새 기본
    expect(normalizeHomeLayout({ visible: FULL_LAYOUT, known: ALL_WIDGET_IDS, sizes: { notices: "full" } })).toEqual({ visible: three, sizes: {} });
    expect(normalizeHomeLayout({ visible: ["notices"], known: [] as string[], sizes: {} }).visible).toEqual(three);
    // 바로 앞 기본(2칸, 표시 'home-v2') 때 저장한 배치도 한 번 새 기본으로 — "3개만 무조건 켜지게"
    expect(normalizeHomeLayout({ visible: ["baljuora-recent"], known: [...ALL_WIDGET_IDS, "home-v2"], sizes: {} })).toEqual({ visible: three, sizes: {} });
    expect(normalizeHomeLayout({ visible: FULL_LAYOUT, known: [...ALL_WIDGET_IDS, "home-v2"], sizes: { notices: "full" } })).toEqual({ visible: three, sizes: {} });
    // 새 기본 뒤에 '화면 편집'으로 저장한 배치는 그대로(칸을 다 뺀 배치도)
    expect(normalizeHomeLayout(marked(FULL_LAYOUT, { notices: "full" }))).toEqual({ visible: FULL_LAYOUT, sizes: { notices: "full" } });
    expect(normalizeHomeLayout(marked([])).visible).toEqual([]);
    expect(HOME_LAYOUT_MARK).toMatch(/^[a-z0-9][a-z0-9-]{1,39}$/);
  });

  it("표시가 있는 배치: 모르는 칸은 빼고, 저장 뒤 새로 생긴 기본 칸은 끝에 붙입니다", () => {
    const next = normalizeHomeLayout({ visible: ["notices", "unknown-widget", "sales-kpi", "notices"], known: ["notices", "sales-kpi", "members", HOME_LAYOUT_MARK], sizes: { notices: "full", "sales-kpi": "tiny" } });
    expect(next.visible).toEqual(["notices", "sales-kpi", "baljuora-recent", "baljuora-periods", "sales-top10"]);
    expect(next.sizes).toEqual({ notices: "full" });
  });

  it("예전 한 칸 '발주오라 대시보드'를 저장한 배치는 그 자리에 부분별 칸 4개로, 빼 두었던 배치는 4칸도 빼 둔 그대로(2026-12-02)", () => {
    const known = ["sales-kpi", "baljuora-dashboard", "members", "catalog-stats", "sales-today", "sales-daily", "sales-top10", "sourcing", "baljuora", "notices", "rank-buyers", "rank-suppliers", "rank-categories", HOME_LAYOUT_MARK];
    const kept = normalizeHomeLayout({ visible: ["members", "baljuora-dashboard", "sales-kpi"], known, sizes: { "baljuora-dashboard": "half", members: "full" } });
    expect(kept.visible).toEqual(["members", "baljuora-recent", "baljuora-periods", "baljuora-sellers", "baljuora-products", "sales-kpi"]);
    expect(kept.sizes).toEqual({ members: "full" });
    const removed = normalizeHomeLayout({ visible: ["members", "sales-kpi"], known, sizes: {} });
    expect(removed.visible).toEqual(["members", "sales-kpi"]);
    // 나눈 칸 하나만 뺀 새 배치는 그대로(나머지 3칸만)
    const partial = normalizeHomeLayout(marked(["baljuora-recent", "baljuora-sellers", "sales-kpi"], { "baljuora-sellers": "full" }));
    expect(partial.visible).toEqual(["baljuora-recent", "baljuora-sellers", "sales-kpi"]);
    expect(partial.sizes).toEqual({ "baljuora-sellers": "full" });
  });
});

describe("운영 홈", () => {
  it("기본(2026-12-06 네 번째): 머리의 동기화 버튼 칸 + 주문 현황·기간별 매출·상품 판매 TOP 10 — 매출처 수·운영 홈 숫자는 부르지 않고, '+ 칸 추가'로 다른 칸을 넣을 수 있어요", async () => {
    const { container } = render(<MemoryRouter><AdminHomeBoard /></MemoryRouter>);
    await waitFor(() => expect(apiFetch.mock.calls.some(([path]) => path === "/catalog/admin/home-layout")).toBe(true));
    await waitFor(() => expect(widgetOrder(container)).toEqual(["baljuora-recent", "baljuora-periods", "sales-top10"]));
    for (const id of ["baljuora-recent", "baljuora-periods", "sales-top10"]) expect(container.querySelector(`[data-widget="${id}"]`)?.className).toContain("size-full");
    // 상품 판매 TOP 10이 판매 칸이라 판매 기간 버튼이 보이고, 이번 달 판매를 한 번 부릅니다.
    expect(screen.getByRole("group", { name: "판매 기간" })).toBeTruthy();
    expect(screen.getByText(/기본은 동기화와 주문 현황 · 기간별 매출 · 상품 판매 TOP 10만 보여요/)).toBeTruthy();
    expect((await screen.findAllByText("지리산 도라지 진액 30포")).length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const paths = apiFetch.mock.calls.map(([path]) => String(path));
    expect(paths.filter((path) => path.startsWith("/baljuora/admin/sales/summary"))).toEqual([`/baljuora/admin/sales/summary?from=${monthStart}&to=${today}`]);
    expect(paths).not.toContain("/catalog/admin/member-stats");
    // 속도 개선: 보이는 칸이 쓰지 않는 운영 홈 숫자(상품 현황·요청·공지)는 부르지 않음 · 발주오라 숫자는 두 칸이 한 번만 불러 나눠 씀
    expect(paths).not.toContain("/catalog/admin/overview");
    expect(paths.filter((path) => path === "/baljuora/admin/sales/official")).toHaveLength(1);
    // 다음에 열 때 index.html 첫 스크립트가 미리 보낼 자료(이 기기에만)
    expect(JSON.parse(window.localStorage.getItem("doogo:admin-home-prefetch") ?? "null")).toEqual({ official: true, sales: true, overview: false, members: false });
    // 다른 칸은 '+ 칸 추가'에 그대로 — 상품 현황을 넣으면 그때 운영 홈 숫자를 한 번 부름 · 저장한 배치에 새 기본 표시
    fireEvent.click(screen.getByRole("button", { name: `칸 추가 (${HOME_WIDGETS.length - 3})` }));
    fireEvent.click(within(screen.getByText("상품 현황", { selector: ".ahb-add-list strong" }).closest("li")!).getByRole("button", { name: /넣기/ }));
    expect(widgetOrder(container)).toEqual(["baljuora-recent", "baljuora-periods", "sales-top10", "catalog-stats"]);
    await waitFor(() => expect(apiFetch.mock.calls.filter(([path]) => path === "/catalog/admin/overview")).toHaveLength(1));
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem("doogo:admin-home-prefetch") ?? "null")?.overview).toBe(true));
    await waitFor(() => expect(puts.length).toBeGreaterThan(0), { timeout: 2000 });
    expect(puts.at(-1)?.visible).toEqual(["baljuora-recent", "baljuora-periods", "sales-top10", "catalog-stats"]);
    expect((puts.at(-1) as { known?: string[] } | undefined)?.known).toContain(HOME_LAYOUT_MARK);
  });

  it("상품 현황 칸이 있으면 운영 홈 숫자를 직접 불러 보여 주고, 못 받으면 '다시 불러오기'(2026-12-06 속도 개선 — 관리자 틀이 먼저 기다리지 않음)", async () => {
    savedLayout = marked(["catalog-stats"]);
    let fail = true;
    const base = apiFetch.getMockImplementation()!;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/catalog/admin/overview") return fail ? json({ message: "잠시 뒤 다시" }, 500) : json(overview);
      return base(path, init);
    });
    render(<MemoryRouter><AdminHomeBoard /></MemoryRouter>);
    const retry = await screen.findByRole("button", { name: "다시 불러오기" });
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByText("2,076")).toBeTruthy();
    expect(apiFetch.mock.calls.filter(([path]) => path === "/catalog/admin/overview")).toHaveLength(2);
  });

  it("판매 요약·매출처·공급사 증감·상품 현황·공지를 보여 주고 '데이터센터가 오늘도…' 띠는 없습니다(예전 14칸을 넣어 둔 아이디)", async () => {
    savedLayout = marked(FULL_LAYOUT);
    const { container } = renderBoard();
    expect(await screen.findByText("9,921,066원")).toBeTruthy();
    expect(widgetOrder(container)).toEqual(FULL_LAYOUT);
    expect(screen.queryByText(/데이터센터가 오늘도 준비되어 있습니다/)).toBeNull();
    // 판매 요약: 두고푸드 예상 수익 + 판매수수료 예상 · 일반 도매 · 배송비 차익 · 공급사에 줄 배송비(100%)
    const kpi = container.querySelector<HTMLElement>('[data-widget="sales-kpi"]')!;
    expect(within(kpi).getByText("두고푸드 예상 수익")).toBeTruthy();
    expect(within(kpi).getByText("1,099,107원")).toBeTruthy();
    expect(within(kpi).getByText("892,107원")).toBeTruthy();
    expect(within(kpi).getByText(/마진 180,000원 \(원가 820,000원\)/)).toBeTruthy();
    expect(within(kpi).getByText("27,000원")).toBeTruthy();
    expect(within(kpi).getByText("72,000원")).toBeTruthy();
    // 매출처·공급사 증감
    const members = container.querySelector<HTMLElement>('[data-widget="members"]')!;
    expect(await within(members).findByText("816")).toBeTruthy();
    expect(within(members).getByText(/증가 4.2%/)).toBeTruthy();
    expect(within(members).getByText(/하락 1.9%/)).toBeTruthy();
    expect(within(members).getByText(/최근 30일 새로 가입 33곳 · 주문한 셀러 38곳/)).toBeTruthy();
    // 상품 현황·입점·발주오라·최근 공지는 그대로
    expect(screen.getByText("2,076")).toBeTruthy();
    expect(screen.getByText("입점·소싱 요청")).toBeTruthy();
    expect(screen.getByText("2,071개")).toBeTruthy();
    expect(screen.getByText("발주 마감시간 안내")).toBeTruthy();
    // 잘 팔린 상품 썸네일(이미지가 없는 상품은 상자 그림)
    const today = container.querySelector<HTMLElement>('[data-widget="sales-today"]')!;
    expect(today.querySelector('img.sa-thumb')?.getAttribute("src")).toBe("https://img.test/doraji.jpg");
    expect(today.querySelectorAll(".sa-thumb.is-empty").length).toBe(1);
  });

  it("기간 줄 바로 아래(동기화 진행 칸 위)에 '이 기기에서 동기화 준비'(책갈피 주소 복사·코드 칸)가 있고, 동기화가 된 기기에서는 보이지 않습니다", async () => {
    resetBaljuoraRunnerForTest();
    savedLayout = marked(FULL_LAYOUT);
    const view = renderBoard();
    await screen.findByText("9,921,066원");
    const card = view.container.querySelector<HTMLElement>(".bjw-home")!;
    expect(card).toBeTruthy();
    expect(view.container.querySelector(".ahb-heading")?.nextElementSibling).toBe(card);
    expect(within(card).getByRole("button", { name: /책갈피 주소 복사/ })).toBeTruthy();
    expect((within(card).getByLabelText("책갈피 주소(코드)") as HTMLInputElement).value.startsWith("javascript:")).toBe(true);
    view.unmount();
    // 이 기기에서 숨겼거나 책갈피 시험 성공·발주오라 창 알림을 받은 기기(= 준비된 기기)
    setSyncSetupHidden(true);
    const again = renderBoard();
    await screen.findByText("9,921,066원");
    expect(again.container.querySelector(".bjw-home")).toBeNull();
    resetBaljuoraRunnerForTest();
  });

  it("날짜별 판매 막대에 마우스를 올리면 그날 판매 금액을 원 단위로 보여 줍니다", async () => {
    savedLayout = marked(FULL_LAYOUT);
    const { container } = renderBoard();
    await screen.findByText("9,921,066원");
    const chart = container.querySelector<HTMLElement>('[data-widget="sales-daily"]')!;
    const firstBar = within(chart).getAllByRole("button").find((button) => button.getAttribute("aria-label")?.includes("판매 1,234,500원"))!;
    fireEvent.mouseEnter(firstBar);
    const tip = chart.querySelector(".sa-bar-tip");
    expect(tip?.textContent).toContain("1,234,500원");
    expect(tip?.textContent).toContain("주문 21건");
  });

  it("휴대폰에서 막대를 누르면 말풍선이 바로 닫히지 않습니다(누른 직후 크롬이 보내는 mouseleave 무시)", async () => {
    savedLayout = marked(FULL_LAYOUT);
    const { container } = renderBoard();
    await screen.findByText("9,921,066원");
    const chart = container.querySelector<HTMLElement>('[data-widget="sales-daily"]')!;
    const bars = chart.querySelector<HTMLElement>(".sa-bars")!;
    const firstBar = within(chart).getAllByRole("button").find((button) => button.getAttribute("aria-label")?.includes("판매 1,234,500원"))!;
    fireEvent.touchStart(firstBar);
    fireEvent.click(firstBar);
    fireEvent.mouseLeave(bars);
    expect(chart.querySelector(".sa-bar-tip")?.textContent).toContain("1,234,500원");
    // 마우스로 보던 때는 그대로 막대 밖으로 나가면 닫힘
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 5_000);
    fireEvent.mouseEnter(firstBar);
    fireEvent.mouseLeave(bars);
    expect(chart.querySelector(".sa-bar-tip")).toBeNull();
    clock.mockRestore();
  });

  it("칸을 빼고 다시 넣고 순서를 바꾸면 이 아이디 배치로 서버에 저장합니다", async () => {
    savedLayout = marked(FULL_LAYOUT);
    const { container } = renderBoard();
    await screen.findByText("9,921,066원");
    fireEvent.click(screen.getByRole("button", { name: "최근 공지 빼기" }));
    expect(widgetOrder(container)).not.toContain("notices");
    fireEvent.click(screen.getByRole("button", { name: /칸 추가/ }));
    fireEvent.click(within(screen.getByText("최근 공지", { selector: ".ahb-add-list strong" }).closest("li")!).getByRole("button", { name: /넣기/ }));
    expect(widgetOrder(container).at(-1)).toBe("notices");
    fireEvent.click(screen.getByRole("button", { name: "판매 요약 뒤로" }));
    // 예전 기본 14칸의 두 번째 칸은 발주오라 대시보드 '최근 7일간 주문 현황'(2026-12-02 부분별 칸)
    expect(widgetOrder(container).slice(0, 2)).toEqual(["baljuora-recent", "sales-kpi"]);
    await waitFor(() => expect(puts.length).toBeGreaterThan(0), { timeout: 2000 });
    expect(puts.at(-1)?.visible.slice(0, 2)).toEqual(["baljuora-recent", "sales-kpi"]);
    expect(puts.at(-1)?.visible.at(-1)).toBe("notices");
    // 이 기기에도 기억해서 다음에 바로 그 배치로 그립니다.
    expect(JSON.parse(window.localStorage.getItem("doogo:admin-home-layout:u-admin") ?? "{}").visible.slice(0, 2)).toEqual(["baljuora-recent", "sales-kpi"]);
  });

  it("저장한 배치(서버)대로 그리고, 기본 배치로 되돌릴 수 있습니다", async () => {
    savedLayout = marked(["notices", "sales-kpi"], { notices: "full" });
    const { container } = renderBoard();
    await waitFor(() => expect(widgetOrder(container)).toEqual(["notices", "sales-kpi"]));
    expect(container.querySelector('[data-widget="notices"]')?.className).toContain("size-full");
    fireEvent.click(screen.getByRole("button", { name: /화면 편집/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /기본 배치로/ })); });
    expect(widgetOrder(container)).toEqual(DEFAULT_HOME_LAYOUT);
    expect(apiFetch.mock.calls.some(([path, init]) => path === "/catalog/admin/home-layout" && (init as RequestInit | undefined)?.method === "DELETE")).toBe(true);
  });
});

// 2026-12-02 두 번째 요청 "하나로 합쳐진 칸을 3개로 쪼개서 각각 화면 편집할 수 있게 · 기간별 매출·매출처 TOP도 3D로":
// 발주오라 대시보드가 부분별 칸 4개(최근 7일간 주문 현황 · 기간별 매출 · 매출처 TOP · 상품별 매출)로 나뉘고, 숫자는 한 번만 불러와 나눠 씁니다.
describe("운영 홈 발주오라 대시보드 부분별 칸(2026-12-02)", () => {
  const ourPeriod = (values: Partial<Record<string, number>>) => ({ sales: 0, purchase: 0, margin: 0, orders: 0, quantity: 0, gross: 0, shipping: 0, csAmount: 0, csLines: 0, purchaseGross: 0, purchaseShipping: 0, purchaseCs: 0, ...values });
  const thisMonth = { key: "thisMonth", label: "이번달", sales: 1_000_000, purchase: 900_000, margin: 100_000, orders: 40, cs: 2, gross: 980_000, shipping: 60_000, csAmount: 40_000, voucher: 0, purchaseGross: 880_000, purchaseShipping: 50_000, purchaseCs: 30_000, purchaseVoucher: 0 };
  const rankPeriod = { key: "thisMonth", from: monthStart, to: today, label: "이번달" };
  const official = {
    available: true,
    today,
    basis: DEFAULT_SALES_BASIS,
    basisText: "배송비 포함 · 주문 상품 줄 수 · 취소·반품 줄도 셈 · 주문대기 뺌",
    calibration: null,
    view: {
      at: "2026-12-02T00:12:00.000Z",
      recentOrders: { items: [{ key: "total", label: "전체주문", count: 20 }, { key: "shipping", label: "배송중", count: 8 }, { key: "delivered", label: "배송완료", count: 12 }, { key: "returned", label: "반품", count: 1 }] },
      periods: [thisMonth],
      topSellers: { period: rankPeriod, rows: [{ name: "나도건강", orders: 12, amount: 400_000 }, { name: "티젠아이", orders: 8, amount: 250_000 }] },
      topProducts: { period: rankPeriod, rows: [{ name: "토종 천마 70ml 30포", quantity: null, orders: 9, amount: 112_500 }] },
      errors: []
    },
    ours: {
      periods: [{ ...thisMonth, ours: ourPeriod({ sales: 1_000_000, purchase: 900_000, margin: 100_000, orders: 40, csLines: 2, gross: 980_000, shipping: 60_000, csAmount: 40_000, purchaseGross: 880_000, purchaseShipping: 50_000, purchaseCs: 30_000 }) }],
      sellers: [
        { name: "나도건강", orders: 12, amount: 400_000, ours: { name: "나도건강", orders: 12, quantity: 30, amount: 400_000 } },
        { name: "티젠아이", orders: 8, amount: 250_000, ours: { name: "티젠아이", orders: 7, quantity: 20, amount: 250_000 } }
      ],
      products: [{ name: "토종 천마 70ml 30포", quantity: null, orders: 9, amount: 112_500, imageUrl: null, ours: { name: "토종 천마 70ml 30포", orders: 9, quantity: 9, amount: 112_500 } }]
    },
    recentOurs: { from: "2026-11-26", to: today, total: 20, orders: 15, cancelled: 0, csLines: 1, byStatus: [{ status: "shipping", label: "배송중", lines: 8 }, { status: "delivered", label: "배송완료", lines: 12 }] }
  };
  const officialCalls = () => apiFetch.mock.calls.filter(([path]) => path === "/baljuora/admin/sales/official").length;

  it("네 칸이 숫자를 한 번만 불러와 나눠 쓰고, 칸마다 같음/다름 · 3D 카드 · 메달 — 칸 하나만 빼도 나머지는 그대로", async () => {
    const base = apiFetch.getMockImplementation()!;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => (path === "/baljuora/admin/sales/official" ? json(official) : base(path, init)));
    savedLayout = marked(FULL_LAYOUT);
    const { container } = renderBoard();
    const part = (id: string) => container.querySelector<HTMLElement>(`[data-widget="${id}"]`)!;
    await waitFor(() => expect(part("baljuora-recent")?.querySelector(".bod-tile")).toBeTruthy());
    expect(within(part("baljuora-recent")).getByRole("heading", { name: "최근 7일간 주문 현황" })).toBeTruthy();
    expect(officialCalls()).toBe(1);
    // 예전 기본 14칸: 판매 요약 바로 아래 4칸 · 최근 7일·기간별 매출은 한 줄 전체, 매출처 TOP·상품별 매출은 반 칸씩
    expect(widgetOrder(container).slice(0, 5)).toEqual(["sales-kpi", "baljuora-recent", "baljuora-periods", "baljuora-sellers", "baljuora-products"]);
    expect(part("baljuora-periods").className).toContain("size-full");
    expect(part("baljuora-sellers").className).toContain("size-half");
    expect(part("baljuora-products").className).toContain("size-half");
    // 최근 7일: 상태 칸 3개 모두 같음 · 3D 그림 · 업데이트 시각
    const recent = part("baljuora-recent");
    expect(within(recent).getByText(/DB센터와 모두 같음 · 3칸/)).toBeTruthy();
    expect(recent.querySelectorAll(".bod-tile")).toHaveLength(3);
    expect(within(recent).getByText(/발주오라 .* 업데이트/)).toBeTruthy();
    // 기간별 매출: 큰 숫자 3D 카드 4개(주문건수·실매출·실매입·마진) + 실매출·실매입 내역 + 계산 기준
    const periods = part("baljuora-periods");
    expect(within(periods).getByRole("heading", { name: "기간별 매출" })).toBeTruthy();
    expect(Array.from(periods.querySelectorAll(".bod-kpi em")).map((node) => node.textContent)).toEqual(["주문건수", "실매출", "실매입", "마진"]);
    expect(within(periods).getByText("1,000,000")).toBeTruthy();
    expect(within(periods).getByText("40건")).toBeTruthy();
    expect(Array.from(periods.querySelectorAll(".bod-breakdown-card h4")).map((node) => node.textContent)).toEqual(["실매출 내역", "실매입 내역"]);
    expect(within(periods).getByText(/DB센터 계산 기준: 배송비 포함/)).toBeTruthy();
    // 매출처 TOP: 1·2등 금·은 번호(2026-12-06 3D 메달 → 2D) · 티젠아이 주문 DB센터 7(다름)
    const sellers = part("baljuora-sellers");
    expect(within(sellers).getByRole("heading", { name: "매출처 TOP 2" })).toBeTruthy();
    expect(Array.from(sellers.querySelectorAll(".bod-no.is-top")).map((node) => [node.className, node.textContent])).toEqual([["bod-no is-top is-1", "1"], ["bod-no is-top is-2", "2"]]);
    expect(sellers.querySelector(".bod-no img")).toBeNull();
    expect(within(sellers).getByText("DB센터 7")).toBeTruthy();
    expect(within(sellers).getByText(/1칸이 DB센터와 달라요/)).toBeTruthy();
    // 상품별 매출: 주문 9건 · 사진 없으면 상자 그림
    const products = part("baljuora-products");
    expect(within(products).getByText("9건")).toBeTruthy();
    expect(products.querySelector(".sa-thumb.is-empty")).toBeTruthy();
    // 기간별 매출 칸만 빼기 — 다른 세 칸은 그대로
    fireEvent.click(screen.getByRole("button", { name: "기간별 매출 빼기" }));
    expect(widgetOrder(container)).not.toContain("baljuora-periods");
    expect(widgetOrder(container).filter((id) => id?.startsWith("baljuora-"))).toEqual(["baljuora-recent", "baljuora-sellers", "baljuora-products"]);
    // 한 칸의 다시 불러오기 = 네 칸 함께 새 숫자
    fireEvent.click(within(sellers).getByRole("button", { name: "매출처 TOP 2 다시 불러오기" }));
    await waitFor(() => expect(officialCalls()).toBe(2));
  });

  it("주문 동기화 전(숫자 없음)에는 칸마다 주문 동기화 안내, 발주오라 칸이 화면에 없으면 숫자를 부르지 않아요", async () => {
    const base = apiFetch.getMockImplementation()!;
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => (path === "/baljuora/admin/sales/official" ? json({ available: false, basis: DEFAULT_SALES_BASIS, basisText: "배송비 포함", calibration: null }) : base(path, init)));
    savedLayout = marked(FULL_LAYOUT);
    const first = renderBoard();
    const sellers = await waitFor(() => {
      const node = first.container.querySelector<HTMLElement>('[data-widget="baljuora-sellers"] .bod-empty');
      expect(node?.textContent).toContain("매출처 TOP 숫자가 여기 그대로 보이고");
      return node;
    });
    expect(sellers).toBeTruthy();
    first.unmount();
    apiFetch.mockClear();
    savedLayout = marked(["notices", "sales-kpi"]);
    window.localStorage.clear();
    const second = renderBoard();
    await waitFor(() => expect(widgetOrder(second.container)).toEqual(["notices", "sales-kpi"]));
    await screen.findByText("9,921,066원");
    expect(officialCalls()).toBe(0);
  });
});
