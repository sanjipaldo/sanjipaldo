// 2026-11-27 관리자 요청 화면:
// ① 상품 리스트 '발주오라 번호' — 발주오라 상품 리스트처럼 지금 목록에서 최근 등록한 상품이 가장 큰 번호(전체 2,998개면 맨 위 2998, 맨 아래 1)
// ② '발주오라 새로 읽고 맞추기' — 비교(새로 읽기)가 끝나면 저절로 '발주오라와 똑같이 맞추기'(노출 1,865 vs 1,864 같은 차이를 맞춤)
// ③ '발주오라 대시보드' 칸 — 주문 동기화 때 읽은 발주오라 대시보드 숫자 그대로 + DB센터 계산과 칸마다 비교(같으면 ✓, 다르면 DB센터 숫자)
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { baljuoraNumbers, sortByBaljuoraOrder } from "@/lib/baljuora-number";
import { BaljuoraReconcileCard, type AlignView, type ReconcileView } from "@/pages/admin/BaljuoraReconcileCard";
import { BaljuoraOfficialPanel, type OfficialDashboardData } from "@/pages/admin/BaljuoraOfficialPanel";
import { SalesKpiCards } from "@/pages/admin/sales-widgets";
import { DEFAULT_SALES_BASIS } from "@repo/shared/baljuora-dashboard";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "실패" } }), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  apiFetch.mockReset();
  toastMock.info.mockReset();
  toastMock.success.mockReset();
  window.sessionStorage.clear();
});

describe("상품 리스트 발주오라 번호", () => {
  const items = ["하이웰", "네이처맥스", "감귤", "새로 등록", "DB센터만"].map((name) => ({ id: name }));
  // 서버 순서(최근 등록이 앞): 네이처맥스 → 감귤 → DB센터만 → 하이웰. '새로 등록'은 서버 순서에 없음(방금 등록)
  const order = new Map([["네이처맥스", 0], ["감귤", 1], ["DB센터만", 2], ["하이웰", 3]]);

  it("전체 목록: 최근 등록이 위, 맨 위 번호 = 목록 상품 수, 맨 아래(가장 먼저 등록) = 1", () => {
    const sorted = sortByBaljuoraOrder(items, order);
    expect(sorted.map((item) => item.id)).toEqual(["새로 등록", "네이처맥스", "감귤", "DB센터만", "하이웰"]);
    expect([...baljuoraNumbers(sorted)]).toEqual([["새로 등록", 5], ["네이처맥스", 4], ["감귤", 3], ["DB센터만", 2], ["하이웰", 1]]);
  });

  it("거른 목록(예: 노출 상품만)은 그 목록 안에서 다시 번호를 붙입니다 — 발주오라 '노출' 거르기처럼", () => {
    const visibleOnly = items.filter((item) => item.id !== "감귤" && item.id !== "새로 등록");
    const numbers = baljuoraNumbers(sortByBaljuoraOrder(visibleOnly, order));
    expect([...numbers]).toEqual([["네이처맥스", 3], ["DB센터만", 2], ["하이웰", 1]]);
  });
});

describe("발주오라 새로 읽고 맞추기", () => {
  const counts = (total: number, selling: number, soldOut: number, visible: number) => ({ total, selling, soldOut, seasonEnded: 0, visible, hidden: total - visible });
  const view: ReconcileView = {
    compared: true,
    lastCompareAt: "2026-11-27T11:36:00.000Z",
    baljuora: { total: 2998, selling: 1844, soldOut: 1154, visible: 1865, hidden: 1133, hiddenSoldOut: 1100, source: "compare" },
    doogo: { total: 2998, selling: 1844, soldOut: 1154, seasonEnded: 0, visible: 1865, hidden: 1133, hiddenSoldOut: 1100, deleted: 40 },
    linked: 2998,
    doogoOnly: { total: 0, visible: 0, hidden: 0 },
    baljuoraOnly: { total: 0, deleted: 0, deletedLinked: 0, never: 0, selling: 0, soldOut: 0, visible: 0, hidden: 0, hiddenSoldOut: 0, sameName: 0, importIds: [] },
    soldOut: { doogoSellingBaljuoraSoldOut: 0, doogoSoldOutBaljuoraSelling: 0, productIds: [] },
    visible: { doogoHiddenBaljuoraVisible: 0, doogoVisibleBaljuoraHidden: 0 }
  };
  const pendingNone = { sameName: 0, sameNameReview: 0, imports: 0, importRestore: 0, orphans: 0, states: 0, stateDetail: { soldOut: 0, restock: 0, seasonToSoldOut: 0, show: 0, hide: 0 }, total: 0 };
  const align = (overrides: Partial<AlignView> = {}): AlignView => ({
    compared: true,
    lastCompareAt: "2026-11-27T11:36:00.000Z",
    bundles: 0,
    doogo: counts(2998, 1844, 1154, 1865),
    baljuora: { ...counts(2998, 1844, 1154, 1865), unknown: 0 },
    linked: 2998,
    doogoOnly: { total: 0, visible: 0, soldOut: 0 },
    pending: pendingNone,
    matched: true,
    run: null,
    last: null,
    ...overrides
  });

  it("누르면 비교 작업을 만들고(책갈피 안내), 그 뒤에 끝난 비교가 보이면 확인 없이 저절로 맞추고 한 번만 부릅니다", async () => {
    const confirm = vi.fn((_message?: string) => true);
    vi.stubGlobal("confirm", confirm);
    const onCompare = vi.fn(async () => undefined);
    const onChanged = vi.fn(async () => undefined);
    let current = align();
    let runs = 0;
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/reconcile") return json(view);
      if (path === "/baljuora/admin/align") return json(current);
      if (path === "/baljuora/admin/align/run") {
        runs += 1;
        return json({ done: true, busy: false, view: align({ lastCompareAt: current.lastCompareAt, doogo: counts(2998, 1844, 1154, 1864), baljuora: { ...counts(2998, 1844, 1154, 1864), unknown: 0 } }) });
      }
      throw new Error(`unexpected ${path}`);
    });
    const { rerender } = render(<BaljuoraReconcileCard stamp={1} disabled={false} onChanged={onChanged} onCompare={onCompare} />);
    await screen.findByText(/발주오라와 상품 수가 같아요/);
    fireEvent.click(screen.getByRole("button", { name: "발주오라 새로 읽고 맞추기" }));
    expect(String(confirm.mock.calls[0]?.[0])).toContain("발주오라 상품을 새로 읽고");
    await waitFor(() => expect(onCompare).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/책갈피 '두고푸드 동기화'를 눌러 주세요/)).toBeTruthy();
    expect(runs).toBe(0);
    // 책갈피로 새로 읽기가 끝남 → 동기화 화면이 다시 불러옴(stamp) → 저절로 맞추기
    current = align({ lastCompareAt: new Date(Date.now() + 1000).toISOString(), pending: { ...pendingNone, states: 1, stateDetail: { ...pendingNone.stateDetail, hide: 1 }, total: 1 }, matched: false });
    rerender(<BaljuoraReconcileCard stamp={2} disabled={false} onChanged={onChanged} onCompare={onCompare} />);
    await waitFor(() => expect(runs).toBe(1));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(toastMock.info).toHaveBeenCalledWith(expect.stringContaining("새로 읽었어요"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(window.sessionStorage.getItem("doogo:baljuora-align-after-compare")).toBeNull();
    // 한 번 더 그려도 다시 맞추지 않음
    rerender(<BaljuoraReconcileCard stamp={3} disabled={false} onChanged={onChanged} onCompare={onCompare} />);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runs).toBe(1);
  });

  it("취소하면 비교 작업을 만들지 않습니다", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false));
    const onCompare = vi.fn();
    apiFetch.mockImplementation(async (path: string) => json(path === "/baljuora/admin/reconcile" ? view : align()));
    render(<BaljuoraReconcileCard stamp={1} disabled={false} onChanged={vi.fn()} onCompare={onCompare} />);
    fireEvent.click(await screen.findByRole("button", { name: "발주오라 새로 읽고 맞추기" }));
    expect(onCompare).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("doogo:baljuora-align-after-compare")).toBeNull();
  });
});

describe("발주오라 대시보드 칸", () => {
  const ourPeriod = (values: Partial<Record<string, number>>) => ({ sales: 0, purchase: 0, margin: 0, orders: 0, quantity: 0, gross: 0, shipping: 0, csAmount: 0, csLines: 0, purchaseGross: 0, purchaseShipping: 0, purchaseCs: 0, ...values });
  // 관리자가 보낸 발주오라 월별 통계 2026-11(이번달) + 오늘(DB센터 계산이 한 칸 다름)
  const november = { orders: 413, cs: 41, gross: 12240622, shipping: 1203600, csAmount: 1402725, voucher: 0, purchaseGross: 11811870, purchaseShipping: 1126600, purchaseCs: 1287750, purchaseVoucher: 0 };
  const data: OfficialDashboardData = {
    available: true,
    today: "2026-11-29",
    basis: DEFAULT_SALES_BASIS,
    basisText: "배송비 포함 · 주문 상품 줄 수 · 취소·반품 줄도 셈 · 주문대기 뺌",
    calibration: { basis: DEFAULT_SALES_BASIS, at: "2026-11-29T03:24:09.000Z", score: 9, total: 10 },
    view: {
      at: "2026-11-29T03:24:09.000Z",
      recentOrders: { items: [{ key: "purchased", label: "발주완료", count: 2 }, { key: "shipping", label: "배송중", count: 48 }, { key: "delivered", label: "배송완료", count: 86 }, { key: "total", label: "전체주문", count: 144 }, { key: "cancelled", label: "취소", count: 26 }, { key: "returned", label: "반품", count: 9 }] },
      periods: [
        { key: "today", label: "오늘", sales: 219710, purchase: 213300, margin: 6410, orders: 7, cs: 0, gross: 210710, shipping: 9000, csAmount: 0, voucher: 0, purchaseGross: 205300, purchaseShipping: 8000, purchaseCs: 0, purchaseVoucher: 0 },
        { key: "thisMonth", label: "이번달", sales: 12041497, purchase: 11650720, margin: 390777, ...november }
      ],
      topSellers: { period: { key: "thisMonth", from: "2026-11-01", to: "2026-11-29", label: "이번달" }, rows: [{ name: "나도건강", orders: 102, amount: 4257500 }, { name: "티젠아이", orders: 38, amount: 2794300 }] },
      topProducts: null,
      errors: [{ endpoint: "statistics/top-products", status: 500, message: "Internal Server Error" }]
    },
    ours: {
      periods: [
        { key: "today", label: "오늘", sales: 219710, purchase: 213300, margin: 6410, orders: 7, cs: 0, gross: 210710, shipping: 9000, csAmount: 0, voucher: 0, purchaseGross: 205300, purchaseShipping: 8000, purchaseCs: 0, purchaseVoucher: 0, ours: ourPeriod({ sales: 216710, purchase: 213300, margin: 3410, orders: 7, gross: 210710, shipping: 6000, purchaseGross: 205300, purchaseShipping: 8000 }) },
        { key: "thisMonth", label: "이번달", sales: 12041497, purchase: 11650720, margin: 390777, ...november, ours: ourPeriod({ sales: 12041497, purchase: 11650720, margin: 390777, orders: 413, csLines: 41, gross: 12240622, shipping: 1203600, csAmount: 1402725, purchaseGross: 11811870, purchaseShipping: 1126600, purchaseCs: 1287750 }) }
      ],
      sellers: [
        { name: "나도건강", orders: 102, amount: 4257500, ours: { name: "나도건강", orders: 102, quantity: 301, amount: 4257500 } },
        { name: "티젠아이", orders: 38, amount: 2794300, ours: { name: "티젠아이", orders: 36, quantity: 97, amount: 2794300 } }
      ],
      products: []
    },
    recentOurs: { from: "2026-11-23", to: "2026-11-29", total: 144, orders: 120, cancelled: 26, csLines: 35, byStatus: [{ status: "purchased", label: "발주완료", lines: 2 }, { status: "shipping", label: "배송중", lines: 47 }, { status: "delivered", label: "배송완료", lines: 86 }] }
  };

  const orderList = (status: string) => ({
    from: "2026-11-23",
    to: "2026-11-29",
    status,
    q: "",
    counts: { all: 144, pending: 0, accepted: 0, purchased: 2, preparing: 0, shipping: 47, delivered: 86, cancelled: 3, cs: 35, other: 0 },
    total: status === "shipping" ? 47 : 144,
    page: 1,
    size: 20,
    pages: status === "shipping" ? 3 : 8,
    items: [
      { id: "l-1", orderNumber: "7K2Q9M", saleDate: "2026-11-29", orderedAt: "2026-11-29T03:10:00.000Z", status, statusKey: status === "cs" ? "delivered" : status, statusLabel: status === "cs" ? "배송완료" : "배송중", productName: "토종 천마 70ml 30포", productCode: "PD-1", productId: "p-1", imageUrl: null, sellerName: "나도건강", supplierName: "지리산마천농협", quantity: 2, netQuantity: status === "cs" ? 1 : 2, csQuantity: status === "cs" ? 1 : 0, unitPrice: 10000, amount: status === "cs" ? 10000 : 20000, salesShippingFee: 3000 },
      { id: "l-2", orderNumber: "H3ND8P", saleDate: "2026-11-28", orderedAt: "2026-11-28T05:00:00.000Z", status, statusKey: status === "cs" ? "delivered" : status, statusLabel: status === "cs" ? "배송완료" : "배송중", productName: "관절건강 MSM 30포", productCode: null, productId: null, imageUrl: null, sellerName: "티젠아이", supplierName: "바른건강", quantity: 1, netQuantity: 1, csQuantity: 0, unitPrice: 5000, amount: 5000, salesShippingFee: 0 }
    ]
  });

  it("발주오라 숫자를 그대로 보여 주고, DB센터 계산과 같으면 ✓, 다르면 DB센터 숫자를 붙입니다 — 기간 탭·월별 통계 줄", async () => {
    apiFetch.mockImplementation(async () => json(data));
    render(<BaljuoraOfficialPanel stamp={1} />);
    expect(await screen.findByRole("heading", { name: "발주오라 대시보드" })).toBeTruthy();
    const recent = screen.getByLabelText("최근 7일간 주문 현황");
    expect(within(recent).getByText("144")).toBeTruthy();
    // 배송중: 발주오라 48 · DB센터 47 → 다름
    expect(within(recent).getByText("DB센터 47")).toBeTruthy();
    // 취소·반품·교환 접수는 발주오라 숫자만(비교 안 함) + DB센터 취소·반품 처리 줄
    expect(within(recent).getByRole("button", { name: /반품\s*9/ })).toBeTruthy();
    expect(within(recent).getByText("DB센터 취소·반품 처리 35줄")).toBeTruthy();
    expect(screen.getByText("4,257,500")).toBeTruthy();
    // 기간별 매출: 처음에는 이번달 — 발주오라 월별 통계와 같은 줄
    const statement = screen.getByRole("tabpanel", { name: "이번달 매출" });
    // 2026-12-02 두 번째 요청: 큰 숫자 카드 4개(주문건수·실매출·실매입·마진, 아이콘·색 — 2026-12-06부터 2D 선 아이콘) + 실매출·실매입 내역 — 숫자는 한 번씩만
    expect(Array.from(statement.querySelectorAll(".bod-kpi em")).map((node) => node.textContent)).toEqual(["주문건수", "실매출", "실매입", "마진"]);
    expect(Array.from(statement.querySelectorAll(".bod-kpi svg.bod-ic")).map((node) => node.getAttribute("class")?.match(/lucide-[a-z0-9-]+/)?.[0])).toEqual(["lucide-receipt", "lucide-wallet", "lucide-package", "lucide-trending-up"]);
    expect(statement.querySelector(".bod-kpi img")).toBeNull();
    expect(Array.from(statement.querySelectorAll(".bod-breakdown-card h4")).map((node) => node.textContent)).toEqual(["실매출 내역", "실매입 내역"]);
    expect(within(statement).getByText("12,041,497")).toBeTruthy();
    expect(within(statement).getByText("413건")).toBeTruthy();
    expect(within(statement).getByText("41건")).toBeTruthy();
    expect(within(statement).getByText("12,240,622")).toBeTruthy();
    expect(within(statement).getByText("−1,402,725")).toBeTruthy();
    expect(within(statement).getByText("11,650,720")).toBeTruthy();
    expect(within(statement).getByText("390,777")).toBeTruthy();
    expect(within(statement).queryByText(/DB센터 \d/)).toBeNull();
    // 오늘 탭: 배송비·실매출·마진이 DB센터와 다름
    fireEvent.click(screen.getByRole("tab", { name: /오늘/ }));
    const todayPanel = screen.getByRole("tabpanel", { name: "오늘 매출" });
    expect(within(todayPanel).getByText("219,710")).toBeTruthy();
    expect(within(todayPanel).getByText("DB센터 6,000")).toBeTruthy();
    expect(within(todayPanel).getByText("DB센터 216,710")).toBeTruthy();
    expect(within(todayPanel).getByText("DB센터 3,410")).toBeTruthy();
    // 티젠아이 주문건: 발주오라 38 · DB센터 36
    expect(screen.getByText("DB센터 36")).toBeTruthy();
    expect(screen.getAllByText("DB센터와 같음").length).toBeGreaterThanOrEqual(5);
    // 전체 요약: 다른 칸 수
    expect(screen.getByText(/칸이 DB센터와 달라요/)).toBeTruthy();
    expect(screen.getByText(/상품별 매출은\(는\) 발주오라 응답을 아직 읽지 못했어요/)).toBeTruthy();
    expect(screen.getByText(/DB센터 계산 기준: 배송비 포함 · 주문 상품 줄 수/)).toBeTruthy();
  });

  it("상품별 매출: 오늘 잘 팔린 상품처럼 순위 옆에 썸네일(사진이 없으면 상자 그림) · '주문' 숫자를 센 방식은 계산 기준에", async () => {
    const withProducts: OfficialDashboardData = {
      ...data,
      productCountText: "주문 수량(개)",
      view: { ...data.view, topProducts: { period: { key: "thisMonth", from: "2026-11-01", to: "2026-11-29", label: "이번달" }, rows: [{ name: "지리산마천농협 토종 천마 프리미엄 70ml 30포", quantity: null, orders: 88, amount: 1178000 }, { name: "[본] (★가정용) 부사 사과 (29-31과) 5kg", quantity: null, orders: 59, amount: 489250 }] }, errors: [] },
      ours: {
        ...data.ours,
        productCount: "grossQuantity",
        products: [
          { name: "지리산마천농협 토종 천마 프리미엄 70ml 30포", quantity: null, orders: 88, amount: 1178000, imageUrl: "https://img.example/tm.jpg", ours: { name: "지리산마천농협 토종 천마 프리미엄 70ml 30포", orders: 88, quantity: 86, amount: 1178000, lines: 26, distinct: 25, grossQuantity: 88 } },
          { name: "[본] (★가정용) 부사 사과 (29-31과) 5kg", quantity: null, orders: 59, amount: 489250, imageUrl: null, ours: { name: "[본] (★가정용) 부사 사과 (29-31과) 5kg", orders: 59, quantity: 59, amount: 489250, lines: 59, distinct: 59, grossQuantity: 59 } }
        ]
      }
    };
    apiFetch.mockImplementation(async () => json(withProducts));
    const { container } = render(<BaljuoraOfficialPanel stamp={1} />);
    expect(await screen.findByRole("heading", { name: "상품별 매출" })).toBeTruthy();
    const rows = [...container.querySelectorAll(".bod-rank.is-products li")];
    expect(rows).toHaveLength(2);
    // 1위: 사진 · 이름 · 주문 88건 ✓ · 금액 ✓ / 2위: 사진 없음 → 상자 그림
    expect(rows[0]!.querySelector("img.sa-thumb")?.getAttribute("src")).toBe("https://img.example/tm.jpg");
    expect(within(rows[0] as HTMLElement).getByText("88건")).toBeTruthy();
    expect(within(rows[0] as HTMLElement).queryByText(/DB센터 \d/)).toBeNull();
    expect(rows[1]!.querySelector(".sa-thumb.is-empty")).toBeTruthy();
    expect(rows[1]!.querySelector("img.sa-thumb")).toBeNull();
    // 1·2등은 금·은 번호(2026-12-02 3D 메달 → 2026-12-06 2D) + 1등 대비 막대
    expect(rows[0]!.querySelector(".bod-no.is-top.is-1")?.textContent).toBe("1");
    expect(rows[1]!.querySelector(".bod-no.is-top.is-2")?.textContent).toBe("2");
    expect((rows[0]!.querySelector(".bod-share i") as HTMLElement).style.width).toBe("100%");
    expect((rows[1]!.querySelector(".bod-share i") as HTMLElement).style.width).toBe("42%");
    expect(screen.getByText(/상품별 매출 '주문' 숫자: 주문 수량\(개\)/)).toBeTruthy();
  });

  it("최근 7일 주문 현황 칸을 누르면 팝업 대신 칸 아래로 주문 목록이 펼쳐지고(2026-12-08), 다른 칸을 누르면 그 상태로 바뀌고, 다시 누르면 접혀요 — 검색·쪽 이동, 받는 사람 대신 매출처·공급사", async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/baljuora/admin/sales/orders")) {
        const status = new URLSearchParams(path.split("?")[1]).get("status") ?? "all";
        return json(orderList(status));
      }
      return json(data);
    });
    render(<BaljuoraOfficialPanel stamp={1} />);
    const recent = await screen.findByLabelText("최근 7일간 주문 현황");
    expect(within(recent).getByText(/칸을 누르면 아래에 주문 목록/)).toBeTruthy();
    const shipping = within(recent).getByRole("button", { name: /배송중/ });
    expect(shipping.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(shipping);
    // 팝업(dialog)이 아니라 칸 아래 목록
    const panel = await within(recent).findByRole("region", { name: "배송중 주문 목록" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(shipping.getAttribute("aria-expanded")).toBe("true");
    expect(shipping.className).toContain("is-active");
    expect(shipping.getAttribute("aria-controls")).toBe(panel.id);
    await waitFor(() => expect(within(panel).getByText("토종 천마 70ml 30포")).toBeTruthy());
    const firstCall = apiFetch.mock.calls.map((call) => String(call[0])).find((path) => path.startsWith("/baljuora/admin/sales/orders"))!;
    expect(firstCall).toContain("status=shipping");
    expect(firstCall).toContain("from=2026-11-23");
    expect(firstCall).toContain("to=2026-11-29");
    expect(firstCall).toContain("size=20");
    // 머리: 고른 상태 · 줄 수 · 기간(탭 줄은 없음 — 위 칸이 탭)
    expect(within(panel).getByText("47줄")).toBeTruthy();
    expect(within(panel).getByText("11.23 ~ 11.29")).toBeTruthy();
    expect(within(panel).queryByRole("tablist")).toBeNull();
    // 날짜별 묶음 · 매출처 → 공급사 · 수량 · 금액 · 주문번호
    expect(within(panel).getByRole("heading", { name: "11월 29일 (일)" })).toBeTruthy();
    expect(within(panel).getByText("나도건강")).toBeTruthy();
    expect(within(panel).getByText("지리산마천농협")).toBeTruthy();
    expect(within(panel).getByText(/주문번호 7K2Q9M/)).toBeTruthy();
    expect(within(panel).getByText("20,000원")).toBeTruthy();
    expect(within(panel).getByText("1–20줄 / 총 47줄")).toBeTruthy();
    // 다른 칸(취소·반품 접수 칩)을 누르면 같은 자리 목록이 그 상태로
    fireEvent.click(within(recent).getByRole("button", { name: /취소\s*\d/ }));
    const csPanel = await within(recent).findByRole("region", { name: "취소·반품 주문 목록" });
    await waitFor(() => expect(within(csPanel).getByText("취소·반품 1개")).toBeTruthy());
    expect(apiFetch.mock.calls.some((call) => String(call[0]).includes("status=cs"))).toBe(true);
    expect(shipping.getAttribute("aria-expanded")).toBe("false");
    // 검색은 입력을 멈춘 뒤 보냄
    fireEvent.change(within(csPanel).getByLabelText("주문 검색"), { target: { value: "티젠" } });
    await waitFor(() => expect(apiFetch.mock.calls.some((call) => String(call[0]).includes(`q=${encodeURIComponent("티젠")}`))).toBe(true));
    // 쪽 이동
    fireEvent.click(within(csPanel).getByRole("button", { name: "다음 쪽" }));
    await waitFor(() => expect(apiFetch.mock.calls.some((call) => String(call[0]).includes("page=2"))).toBe(true));
    // 접기 버튼 → 목록 사라짐, 다시 같은 칸을 두 번 누르면 펼쳤다 접힘
    fireEvent.click(within(csPanel).getByRole("button", { name: "주문 목록 접기" }));
    await waitFor(() => expect(within(recent).queryByRole("region")).toBeNull());
    fireEvent.click(shipping);
    await within(recent).findByRole("region", { name: "배송중 주문 목록" });
    fireEvent.click(shipping);
    await waitFor(() => expect(within(recent).queryByRole("region")).toBeNull());
  });

  it("취소·반품 금액이 다르고 그 기간 줄을 예전 동기화로만 받았으면 '다음 주문 동기화 때 발주오라 금액으로' 안내(3차, 책갈피 1.13.0)", async () => {
    // 운영 신고 숫자: 발주오라 취소·반품 1,402,725 · DB센터 1,424,395(전량 취소 줄 배송비를 모두 환불로 짐작) · 매입 1,287,750 · 1,309,450
    const thisMonth = data.ours.periods[1]!;
    const guessed: OfficialDashboardData = {
      ...data,
      csCoverage: { thisMonth: { lines: 414, exact: 0 }, today: { lines: 7, exact: 0 } },
      ours: { ...data.ours, periods: [data.ours.periods[0]!, { ...thisMonth, ours: { ...thisMonth.ours, csAmount: 1424395, purchaseCs: 1309450, sales: 12057327, purchase: 11666520, margin: 390807 } }] }
    } as OfficialDashboardData;
    apiFetch.mockImplementation(async () => json(guessed));
    const { unmount } = render(<BaljuoraOfficialPanel stamp={1} />);
    const statement = await screen.findByRole("tabpanel", { name: "이번달 매출" });
    expect(within(statement).getByText("DB센터 1,424,395")).toBeTruthy();
    expect(screen.getByText(/취소·반품 금액은 다음 주문 동기화 때 발주오라 금액\(배송비 환불·회수비 포함\)을 그대로 가져와 맞춰요/)).toBeTruthy();
    // 오늘 탭은 취소·반품이 같아 안내 없음
    fireEvent.click(screen.getByRole("tab", { name: /오늘/ }));
    expect(screen.queryByText(/취소·반품 금액은 다음 주문 동기화 때/)).toBeNull();
    unmount();
    // 발주오라 금액을 읽은 줄로 계산했으면(모두 exact) 안내 없음
    apiFetch.mockImplementation(async () => json({ ...data, csCoverage: { thisMonth: { lines: 413, exact: 413 } } }));
    render(<BaljuoraOfficialPanel stamp={2} />);
    await screen.findByRole("tabpanel", { name: "이번달 매출" });
    expect(screen.queryByText(/취소·반품 금액은 다음 주문 동기화 때/)).toBeNull();
  });

  it("아직 주문 동기화로 읽은 숫자가 없으면 주문 동기화를 누르라고 안내합니다", async () => {
    apiFetch.mockImplementation(async () => json({ available: false, basis: DEFAULT_SALES_BASIS, basisText: "배송비 포함 · 주문 상품 줄 수 · 취소·반품 줄도 셈 · 주문대기 뺌", calibration: null }));
    render(<BaljuoraOfficialPanel />);
    expect(await screen.findByText(/주문 동기화/)).toBeTruthy();
    expect(screen.getByText(/여기 그대로 보이고/)).toBeTruthy();
  });
});

describe("판매 요약 카드(발주오라 월별 통계와 같은 칸)", () => {
  const base = {
    from: "2026-11-01",
    to: "2026-11-29",
    today: "2026-11-29",
    hasData: true,
    totals: { amount: 12041497, quantity: 980, orders: 413, buyers: 40, cost: 0, returnAmount: 1402725, lines: 413, gross: 12240622, shipping: 1203600, csLines: 41, purchase: 11650720 },
    previous: { from: "2026-10-01", to: "2026-10-29", amount: 10000000, orders: 300 },
    pending: { count: 0, amount: 0 },
    todaySales: { totals: { amount: 0, quantity: 0, orders: 0, buyers: 0, cost: 0, returnAmount: 0, lines: 0 }, topProducts: [] },
    daily: [],
    topProducts: [],
    topSuppliers: [],
    categories: [],
    topBuyers: [],
    sync: null
  };

  it("발주오라 기간과 같으면 발주오라 숫자 + '발주오라와 같음', 판매 금액은 매출 + 배송비 − 취소·반품", () => {
    const official = { key: "thisMonth", label: "이번달", at: "2026-11-29T03:24:09.000Z", day: "2026-11-29", from: "2026-11-01", to: "2026-11-29", sales: 12041497, purchase: 11650720, margin: 390777, orders: 413, cs: 41, gross: 12240622, shipping: 1203600, csAmount: 1402725 };
    render(<SalesKpiCards summary={{ ...base, official, breakdown: { commission: { amount: 0, fee: 0, suppliers: 0, minRate: null, maxRate: null }, wholesale: { amount: 0, cost: 0, margin: 0, suppliers: 0, costMissing: 0 }, shipping: { received: 0, paid: 0, margin: 0 }, unassigned: { amount: 0, suppliers: 0 }, profit: 500000 } }} />);
    expect(screen.getByText("12,041,497원")).toBeTruthy();
    expect(screen.getByText("413건")).toBeTruthy();
    expect(screen.getAllByText("발주오라와 같음").length).toBe(2);
    const calc = screen.getByLabelText("판매 금액 계산");
    expect(within(calc).getByText("12,240,622원")).toBeTruthy();
    expect(within(calc).getByText("1,203,600원")).toBeTruthy();
    expect(within(calc).getByText("1,402,725원")).toBeTruthy();
    expect(screen.getByText(/취소·반품 41건/)).toBeTruthy();
    expect(screen.getByText(/발주오라 마진 390,777원/)).toBeTruthy();
  });

  it("DB센터 계산이 다르면 발주오라 숫자를 보여 주고 DB센터 계산을 아래에 붙입니다", () => {
    const official = { key: "thisMonth", label: "이번달", at: "2026-11-29T03:24:09.000Z", day: "2026-11-29", from: "2026-11-01", to: "2026-11-29", sales: 12041497, purchase: 11650720, margin: 390777, orders: 413, cs: 41, gross: 12240622, shipping: 1203600, csAmount: 1402725 };
    render(<SalesKpiCards summary={{ ...base, totals: { ...base.totals, amount: 10886227, orders: 372 }, official }} />);
    expect(screen.getByText("12,041,497원")).toBeTruthy();
    expect(screen.getByText("DB센터 계산 10,886,227원")).toBeTruthy();
    expect(screen.getByText("DB센터 계산 372건")).toBeTruthy();
  });
});
