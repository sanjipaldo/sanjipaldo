// 공급사 정산 = 발주오라 매입처관리대장 · 정산 시작 2026-11-01(2026-12-01 관리자 요청): 공용 규칙(정산 시작일·기간 이름·지난 정산 차이 글자·
// 거래명세서 취소·반품 줄 이름)과 관리자 공급사 정산 화면(11월 앞으로 못 감 · 취소·반품만 있는 주 · '지난 정산 취소·반품 빼기' · 거래명세서 반품 줄).
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { earliestSettlementPeriod, formatPeriodLabel, settlementAmounts, settlementPeriodBeforeStart, SETTLEMENT_START_DATE } from "@repo/shared/supplier-portal";
import { invoiceLineCsLabel, invoiceWindow, type SupplierInvoice } from "@repo/shared/supplier-invoice";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { carryLabel, periodTitle } from "@/pages/admin/settlement-labels";
import { SupplierSettlementsAdmin } from "@/pages/admin/SupplierSettlementsAdmin";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("정산 시작일·기간 이름·지난 정산 차이(공용 규칙)", () => {
  it("2026-11-01부터: 그 전에 끝나는 기간은 보이지 않고, 11월 1일이 든 주는 11월 1일부터", () => {
    expect(SETTLEMENT_START_DATE).toBe("2026-11-01");
    expect([earliestSettlementPeriod("weekly"), earliestSettlementPeriod("daily"), earliestSettlementPeriod("monthly"), earliestSettlementPeriod("fee")]).toEqual(["2026-10-26", "2026-11-01", "2026-11", "2026-11"]);
    expect([settlementPeriodBeforeStart("monthly", "2026-10"), settlementPeriodBeforeStart("monthly", "2026-11"), settlementPeriodBeforeStart("weekly", "2026-10-19"), settlementPeriodBeforeStart("weekly", "2026-10-26"), settlementPeriodBeforeStart("daily", "2026-10-31")]).toEqual([true, false, true, false, true]);
    expect(periodTitle("weekly", "2026-10-26")).toBe("11월 1일(일) 판매분");
    expect(periodTitle("weekly", "2026-11-02")).toBe("11.2 ~ 11.8 판매분");
    expect(formatPeriodLabel({ start: "2026-10-26", end: "2026-11-01" })).toBe("11.1");
    expect(formatPeriodLabel({ start: "2026-11-02", end: "2026-11-08" })).toBe("11.2 ~ 11.8");
    expect(invoiceWindow("weekly", "2026-10-26")).toEqual({ start: "2026-11-01", end: "2026-11-01", payoutStart: "2026-11-02", payoutEnd: "2026-11-02" });
    expect(invoiceWindow("monthly", "2026-11").start).toBe("2026-11-01");
  });

  it("취소·반품만 있는 기간은 0원 아래 그대로(수수료는 0원) · 지난 정산 차이 글자 · 거래명세서 취소·반품 줄 이름", () => {
    expect(settlementAmounts({ saleAmount: 0, returnAmount: 20000, netAmount: -20000, costAmount: -16500, costReturnAmount: 16500, costMissing: 0, shippingFee: -3500, shippingReceived: -3500 }, { type: "wholesale", commissionRate: 0 })).toMatchObject({ goodsAmount: -16500, shippingFee: -3500, payoutAmount: -20000, commission: 0 });
    expect(settlementAmounts({ saleAmount: 0, returnAmount: 20000, netAmount: -20000, costAmount: 0, costReturnAmount: 0, costMissing: 0, shippingFee: 0, shippingReceived: 0 }, { type: "commission", commissionRate: 10 })).toMatchObject({ goodsAmount: -20000, commission: 0 });
    expect(carryLabel(13000, 13000)).toBe("지난 정산 취소·반품 13,000원 빼기");
    expect(carryLabel(8000, 13000)).toBe("지난 정산 취소·반품 13,000원 빼기 · 지난 정산 덜 보냄 5,000원");
    expect(carryLabel(5320)).toBe("지난 정산 더 보냄 5,320원");
    expect(carryLabel(-14500, 0)).toBe("지난 정산 덜 보냄 14,500원");
    expect(invoiceLineCsLabel({ kind: "return", orderDate: "2026-10-27", date: "2026-11-05" })).toBe("반품 · 10.27 주문분");
    expect(invoiceLineCsLabel({ kind: "cancel", orderDate: "2026-11-16", date: "2026-11-16" })).toBe("취소");
    expect(invoiceLineCsLabel({ kind: "order", orderDate: "2026-11-16", date: "2026-11-16" })).toBeNull();
    expect(invoiceLineCsLabel({ date: "2026-11-16" })).toBeNull();
  });
});

const base = { registered: true, hasAccount: true, explicit: true, saleAmount: 0, returnAmount: 0, costAmount: 0, costMissing: 0, quantity: 0, orders: 0, paidAt: null, doneAt: null, memo: null, updatedAt: null, updatedBy: null, recorded: null, changedAfterRecord: false, status: "pending", commission: 0, commissionRate: 0, type: "wholesale", cycle: "weekly" };
function weekly(period: string) {
  const first = period === "2026-11-02";
  return {
    kind: "weekly", period, start: period < "2026-11-01" ? "2026-11-01" : period, end: "2026-11-08", payoutFrom: "2026-11-09", payoutTo: "2026-11-09", closed: true, settlementStart: "2026-11-01", beforeStart: false,
    rows: first ? [
      // 반품만 있는 주(공급사가 돌려줄 금액)와 그 앞 주 반품을 이번에 빼는 공급사
      { ...base, supplierName: "주간상회", supplierId: "sup-w", netAmount: -12000, goodsAmount: -10000, shippingFee: -3000, payoutAmount: -13000, netIncome: -13000, doogoProfit: -2000, carryBefore: 0, carryMinus: 0 },
      { ...base, supplierName: "다음상회", supplierId: "sup-n", quantity: 2, orders: 1, netAmount: 24000, goodsAmount: 20000, shippingFee: 3000, payoutAmount: 23000, netIncome: 23000, doogoProfit: 4000, carryBefore: 13000, carryMinus: 13000 }
    ] : [],
    totals: { netAmount: 0, goodsAmount: 0, shippingFee: 0, payoutAmount: 10000, commission: 0, doogoProfit: 0, done: 0, paid: 0, pending: first ? 1 : 0, paidAmount: 0, paidDiff: 0 },
    otherCycle: { suppliers: 0, payoutAmount: 0, byCycle: {} },
    invoice: null,
    pendingDays: [],
    sync: null
  };
}

function invoiceData(): SupplierInvoice {
  const party = { name: "", brand: "", businessNumber: "", ceoName: "", address: "", phone: "", email: "", businessType: "", businessItem: "", website: "" };
  return {
    number: "DF-W261102-ABCDE", issueDate: "2026-11-09", kind: "weekly", period: "2026-11-02", start: "2026-11-02", end: "2026-11-08", payoutStart: "2026-11-09", payoutEnd: "2026-11-09",
    supplierName: "다음상회", settings: { type: "wholesale", commissionRate: 0, cycle: "weekly" }, status: "pending", paidAt: null,
    from: { ...party, name: "(주) 두고홀딩스", brand: "DOOGO FOOD" },
    to: { ...party, name: "다음상회", supplierId: "sup-n", registered: true },
    bank: { bankName: "국민은행", accountNumber: "123-45-678901", accountHolder: "다음상회" },
    lines: [
      { id: "l1", kind: "order", date: "2026-11-03", orderDate: "2026-11-03", processedAt: null, orderedAt: "2026-11-03T01:00:00Z", orderId: "ORD-1", orderNumber: "7K2Q9M", buyer: "하루마켓", productCode: null, productName: "귤 5kg", orderedQuantity: 2, quantity: 2, returnQuantity: 0, unitPrice: 10000, amount: 20000, shippingFee: 3000, total: 23000, costMissing: false },
      { id: "l0:return:2026-11-05:1", kind: "return", date: "2026-11-05", orderDate: "2026-10-27", processedAt: "2026-11-05T01:24:00.000Z", orderedAt: "2026-10-27T00:15:00Z", orderId: "ORD-0", orderNumber: "A3XN8P", buyer: "봄상회", productCode: null, productName: "메모리 유산균 30캡슐", orderedQuantity: 0, quantity: -3, returnQuantity: 3, unitPrice: 5500, amount: -16500, shippingFee: -3500, total: -20000, costMissing: false }
    ],
    days: [
      { date: "2026-11-03", lines: 1, orders: 1, quantity: 2, goodsAmount: 20000, shippingFee: 3000, total: 23000 },
      { date: "2026-11-05", lines: 1, orders: 0, quantity: -3, goodsAmount: -16500, shippingFee: -3500, total: -20000 }
    ],
    totals: { goodsAmount: 3500, shippingFee: -500, total: 3000, quantity: -1, returnQuantity: 3, orders: 1, lines: 2, costMissing: 0 },
    settlement: { goodsAmount: 3500, shippingFee: -500, payoutAmount: 3000, matches: true },
    commission: null,
    warnings: [],
    notes: ["발주는 주문한 날 주문 수량 그대로, 취소·반품은 처리한 날 마이너스(−) 줄로 적습니다."]
  };
}

describe("관리자 공급사 정산: 정산 시작일 · 취소·반품만 있는 주 · 거래명세서 반품 줄", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-09T03:00:00.000Z"));
  });

  it("지난주(11.2~11.8): 마이너스 지급 합계 안내·지급 완료 막힘·'지난 정산 취소·반품 빼기', 앞 주(11월 1일)에서 더 앞으로 못 감, 거래명세서 반품 줄", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      urls.push(url);
      if (url.includes("/settlements/due")) return json({ today: "2026-11-09", items: [], totals: { today: { count: 0, amount: 0, suggested: 0 }, overdue: { count: 0, amount: 0, suggested: 0 } } });
      if (url.includes("/settlements/invoice")) return json(invoiceData());
      if (url.includes("/settlement-mail/admin")) return json(null, 404);
      const period = /period=([0-9-]+)/.exec(url)?.[1] ?? "2026-11-02";
      if (url.includes("/baljuora/admin/settlements")) return json(weekly(period));
      return new Response(JSON.stringify({ ok: false, error: { message: "없는 주소" } }), { status: 404, headers: { "Content-Type": "application/json" } });
    }));
    render(<MemoryRouter><SupplierSettlementsAdmin /></MemoryRouter>);
    fireEvent.click(screen.getByRole("tab", { name: /주 정산 지급/ })); // 첫 화면은 '오늘 지급'(2026-12-08) — 주 정산 표로
    expect(await screen.findByText("취소·반품만 있어 공급사가 돌려줄 금액 · 다음 지급에서 빼요")).toBeTruthy();
    expect(screen.getByText("-13,000원")).toBeTruthy();
    expect(screen.getByText("지난 정산 취소·반품 13,000원 빼기")).toBeTruthy();
    // 돌려받을 금액인 주는 '지급 완료로'를 누를 수 없음
    const minusRow = screen.getByText("주간상회").closest("tr")!;
    expect((within(minusRow).getByRole("button", { name: "지급 완료로" }) as HTMLButtonElement).disabled).toBe(true);

    // 거래명세서: 10월 주문을 11월 5일에 반품한 줄은 마이너스 줄 + "반품 · 10.27 주문분"
    fireEvent.click(screen.getByRole("button", { name: "다음상회 거래명세서 보기" }));
    const dialog = await screen.findByRole("dialog", { name: "다음상회" });
    expect(await within(dialog).findByText("반품 · 10.27 주문분")).toBeTruthy();
    // 반품 줄 금액과 그날 소계(11월 5일은 반품만)
    expect(within(dialog).getAllByText("-16,500").length).toBe(2);
    fireEvent.click(within(dialog).getAllByRole("button", { name: /닫기/ })[0]!);

    // 앞 주(11월 1일이 든 주)까지만 — 그 앞으로는 못 감
    const previous = screen.getByRole("button", { name: "지난주" }) as HTMLButtonElement;
    expect(previous.disabled).toBe(false);
    fireEvent.click(previous);
    expect(await screen.findByText("11월 1일(일) 판매분")).toBeTruthy();
    await waitFor(() => expect(urls.some((url) => url.includes("kind=weekly&period=2026-10-26"))).toBe(true));
    expect((screen.getByRole("button", { name: "지난주" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
