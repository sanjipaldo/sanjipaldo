// 공급사 센터 '최근 7일간 주문 현황'·'판매 현황'(2026-12-08 관리자 요청 "마스터뿐 아니라 공급사 버전도 — 칸을 누르면 아래로 펼쳐지게,
// 해당 공급사가 공급한 상품의 판매 내용만"): 상태 칸 = 탭(누르면 아래 목록, 다른 칸이면 바뀜, 다시 누르면 접힘), 매출처·주문 프로그램 이름 없음,
// 일반 도매는 '공급 금액', 판매 현황은 기간 단추·합계·날짜별·상품별.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }), Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { SupplierRecentOrders } from "@/pages/supplier/supplier-orders";
import { SupplierSalesStatus } from "@/pages/supplier/SupplierSalesStatus";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: "잠시 후 다시 시도해 주세요." } }), { status, headers: { "Content-Type": "application/json" } });
}

const counts = { all: 9, pending: 0, accepted: 1, purchased: 2, preparing: 0, shipping: 4, delivered: 2, cancelled: 1, cs: 2, other: 0 };

function orderList(status: string, type: "commission" | "wholesale") {
  return {
    from: "2026-12-01", to: "2026-12-08", since: null, status, q: "", counts, total: counts[status as keyof typeof counts] ?? 0, page: 1, size: 20, pages: 1, type,
    items: [
      { id: "s-1", orderNumber: "D4M0Q7", saleDate: "2026-12-08", orderedAt: "2026-12-08T02:00:00.000Z", statusKey: status === "cs" ? "cancelled" : status, statusLabel: status === "cs" ? "취소" : "배송중", productName: "[다] [정품] 노지 감귤 9kg(꼬마/2S미만)", imageUrl: null, quantity: 2, netQuantity: status === "cs" ? 0 : 2, csQuantity: status === "cs" ? 2 : 0, unitPrice: type === "wholesale" ? 18000 : 24300, amount: status === "cs" ? 0 : type === "wholesale" ? 36000 : 48600, shippingFee: 4000 }
    ]
  };
}

function mockApi(type: "commission" | "wholesale" = "commission") {
  apiFetch.mockImplementation(async (path: string) => {
    if (path === "/supplier/orders/recent") return json({ from: "2026-12-01", to: "2026-12-08", since: null, counts, syncedAt: "2026-12-08T11:18:00.000Z", type });
    if (path.startsWith("/supplier/orders?")) return json(orderList(new URLSearchParams(path.split("?")[1]).get("status") ?? "all", type));
    if (path.startsWith("/supplier/sales/status")) {
      const params = new URLSearchParams(path.split("?")[1]);
      return json({
        from: params.get("from"), to: params.get("to"), today: "2026-12-08", type, commissionRate: 10, syncedAt: "2026-12-08T11:18:00.000Z",
        totals: { saleAmount: 190000, returnAmount: 17800, netAmount: 172200, quantity: 9, returnQuantity: 1, netQuantity: 8, orders: 8, lines: 9, shippingFee: 16000, costMissing: type === "wholesale" ? 1 : 0 },
        days: [{ date: "2026-12-01", saleAmount: 24300, returnAmount: 0, netAmount: 24300, quantity: 1, returnQuantity: 0, orders: 1, lines: 1, shippingFee: 0 }],
        products: [{ key: "a", productName: "[다] [정품] 노지 감귤 9kg(꼬마/2S미만)", imageUrl: null, quantity: 6, returnQuantity: 0, netQuantity: 6, saleAmount: 145800, returnAmount: 0, netAmount: 145800, lines: 5 }],
        productCount: 3
      });
    }
    return json(null, 404);
  });
}

beforeEach(() => {
  apiFetch.mockReset();
});

afterEach(() => cleanup());

describe("공급사 최근 7일간 주문 현황(2026-12-08)", () => {
  it("상태 칸을 누르면 아래로 내 상품 주문 목록이 펼쳐지고, 다른 칸이면 바뀌고, 다시 누르면 접혀요 — 매출처 이름 없이 판매 금액·배송비", async () => {
    mockApi("commission");
    render(<MemoryRouter><SupplierRecentOrders showMore /></MemoryRouter>);
    const card = await screen.findByRole("region", { name: "최근 7일간 주문 현황" });
    await waitFor(() => expect(within(card).getByRole("button", { name: /전체주문\s*9/ })).toBeTruthy());
    expect(within(card).getByText(/12월 1일 ~ 12월 8일 · 내 상품 주문 · 칸을 누르면 아래에 주문 목록/)).toBeTruthy();
    expect(within(card).getByRole("link", { name: /판매 현황/ }).getAttribute("href")).toBe("/supplier/salesStatus");
    // 칩 줄은 칩 하나(이름 겹침 없음) + 기준 시각
    expect(card.querySelector(".bod-cs-title")).toBeNull();
    expect(within(card).getByRole("button", { name: /취소·반품\s*2/ })).toBeTruthy();
    expect(within(card).getByText(/기준$/)).toBeTruthy();
    const shipping = within(card).getByRole("button", { name: /배송중\s*4/ });
    fireEvent.click(shipping);
    const panel = await within(card).findByRole("region", { name: "배송중 주문 목록" });
    expect(shipping.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(within(panel).getByText("[다] [정품] 노지 감귤 9kg(꼬마/2S미만)")).toBeTruthy());
    const call = apiFetch.mock.calls.map((item) => String(item[0])).find((path) => path.startsWith("/supplier/orders?"))!;
    expect(call).toContain("status=shipping");
    expect(call).toContain("from=2026-12-01");
    expect(call).not.toContain("supplier=");
    expect(within(panel).getByText("4건")).toBeTruthy();
    expect(within(panel).getByText("판매 금액")).toBeTruthy();
    expect(within(panel).getByText("48,600원")).toBeTruthy();
    expect(within(panel).getByText("배송비 4,000원")).toBeTruthy();
    expect(within(panel).getByPlaceholderText("상품명 검색")).toBeTruthy();
    // 매출처(셀러)·공급사 줄 없음, 주문 프로그램 이름 없음
    expect(panel.querySelector(".som-route")).toBeNull();
    expect(card.textContent).not.toMatch(/매출처|발주오라|DB센터/);
    // 취소·반품 칩 → 같은 자리 목록이 바뀜(배송중 칸은 풀림)
    fireEvent.click(within(card).getByRole("button", { name: /취소·반품\s*2/ }));
    const csPanel = await within(card).findByRole("region", { name: "취소·반품 주문 목록" });
    await waitFor(() => expect(within(csPanel).getByText("취소·반품 2개")).toBeTruthy());
    expect(shipping.getAttribute("aria-expanded")).toBe("false");
    // 같은 칩을 다시 누르면 접힘
    fireEvent.click(within(card).getByRole("button", { name: /취소·반품\s*2/ }));
    await waitFor(() => expect(within(card).queryByRole("region", { name: /주문 목록/ })).toBeNull());
  });

  it("일반 도매 공급사는 금액 이름이 '공급 금액'(공급가 × 남은 수량)이에요", async () => {
    mockApi("wholesale");
    render(<MemoryRouter><SupplierRecentOrders /></MemoryRouter>);
    const card = await screen.findByRole("region", { name: "최근 7일간 주문 현황" });
    fireEvent.click(await within(card).findByRole("button", { name: /전체주문\s*9/ }));
    const panel = await within(card).findByRole("region", { name: "전체 주문 목록" });
    await waitFor(() => expect(within(panel).getByText("공급 금액")).toBeTruthy());
    expect(within(panel).getByText("36,000원")).toBeTruthy();
    expect(within(panel).getByText(/공급 금액 = 공급가 × 남은 수량/)).toBeTruthy();
    expect(within(card).queryByRole("link", { name: /판매 현황/ })).toBeNull();
  });
});

describe("공급사 판매 현황(2026-12-08)", () => {
  it("맨 위 주문 현황 + 기간 단추(기본 이번 달) · 합계 카드 · 상품별 판매 — 주문 프로그램 이름·매출처 없음", async () => {
    mockApi("commission");
    render(<MemoryRouter><SupplierSalesStatus /></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "판매 현황", level: 1 })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "최근 7일간 주문 현황" })).toBeTruthy();
    const stats = await screen.findByLabelText("기간 판매 합계");
    expect(within(stats).getByText("172,200원")).toBeTruthy();
    expect(within(stats).getByText("9건")).toBeTruthy();
    expect(within(stats).getByText("8개")).toBeTruthy();
    expect(within(stats).getByText("16,000원")).toBeTruthy();
    expect(screen.getByRole("button", { name: "이번 달", pressed: true })).toBeTruthy();
    expect(screen.getByText("145,800원")).toBeTruthy();
    expect(screen.getByRole("link", { name: /판매·정산/ }).getAttribute("href")).toBe("/supplier/sales");
    const first = apiFetch.mock.calls.map((item) => String(item[0])).find((path) => path.startsWith("/supplier/sales/status"))!;
    expect(first).toMatch(/from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}/);
    // 기간 바꾸기 → 다시 부름
    fireEvent.click(screen.getByRole("button", { name: "지난달" }));
    await waitFor(() => expect(apiFetch.mock.calls.filter((item) => String(item[0]).startsWith("/supplier/sales/status")).length).toBe(2));
    // 직접 고르기: 92일을 넘기면 끝날을 맞춤
    fireEvent.click(screen.getByRole("button", { name: "직접 고르기" }));
    const fromInput = screen.getByLabelText("시작일") as HTMLInputElement;
    expect(fromInput.min).toBe("2026-11-01");
    expect(document.body.textContent).not.toMatch(/발주오라|DB센터|매출처/);
  });

  it("일반 도매: '공급 금액' 카드와 공급가를 모르는 판매 안내", async () => {
    mockApi("wholesale");
    render(<MemoryRouter><SupplierSalesStatus /></MemoryRouter>);
    const stats = await screen.findByLabelText("기간 판매 합계");
    expect(within(stats).getByText("공급 금액")).toBeTruthy();
    expect(screen.getByText(/공급가를 아직 모르는 판매 1줄/)).toBeTruthy();
  });
});
