// 환불 송금(2026-12-17 관리자 요청 "매출처 취소·반품 환불을 은행에서 하나하나 송금하는 게 귀찮다 — DB센터에서 송금할 수 있게"):
// 바로빌에는 송금 기능이 없어 DB센터는 환불할 것 모으기 · 매출처 환불 계좌 기억 · 대량이체 엑셀 · '송금했어요' · 통장 확인을 돕습니다.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RefundItemView, RefundSellerView, SellerRefundsView } from "@repo/shared/seller-refunds";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { RefundsAdmin } from "@/pages/admin/RefundsAdmin";

type Call = { url: string; method: string; body: unknown };
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message: data } }), { status, headers: { "Content-Type": "application/json" } });
}
function stubApi(handler: (url: string, method: string, body: unknown) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = init?.body ?? null;
    calls.push({ url, method, body: typeof raw === "string" ? JSON.parse(raw) : raw });
    return handler(url, method, typeof raw === "string" ? JSON.parse(raw) : raw) ?? json("없는 주소", 404);
  }));
  return calls;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const fn of [toastMock, toastMock.success, toastMock.error]) fn.mockClear();
});

function item(partial: Partial<RefundItemView>): RefundItemView {
  return {
    key: "line-1|2026-12-10T01:00:00.000Z|cancel", lineId: "line-1", orderId: "order-1", saleDate: "2026-12-09", productName: "시험 사과 5kg", supplierName: "시험농장",
    type: "cancel", csStatus: "confirmed", quantity: 1, requestedAt: "2026-12-10T01:00:00.000Z", confirmedAt: "2026-12-10T02:00:00.000Z",
    amount: 23_000, goods: 20_000, shipping: 3_000, status: "todo", transferId: null, skippedReason: null,
    ...partial
  };
}
function seller(partial: Partial<RefundSellerView>): RefundSellerView {
  return { sellerKey: "id:seller-a", sellerName: "시험셀러A", account: null, items: [], todoAmount: 0, todoCount: 0, waitingAmount: 0, waitingCount: 0, sentAmount: 0, sentCount: 0, ...partial };
}

const A_ITEMS = [
  item({}),
  item({ key: "line-2|2026-12-11T01:00:00.000Z|return", lineId: "line-2", productName: "시험 배 3kg", type: "return", amount: 15_000, goods: 18_000, shipping: -3_000 })
];
const B_ITEMS = [item({ key: "line-3|2026-12-12T01:00:00.000Z|cancel", lineId: "line-3", productName: "시험 귤 10kg", amount: 30_000, goods: 30_000, shipping: 0, status: "waiting", csStatus: "received", confirmedAt: null })];

function viewOf(tab: SellerRefundsView["tab"] = "todo"): SellerRefundsView {
  return {
    from: "2026-10-18", to: "2026-12-17", tab,
    sellers: [
      seller({ items: A_ITEMS, todoAmount: 38_000, todoCount: 2, account: { bankName: "국민은행", accountNumber: "123-456-789012", accountHolder: "시험셀러A", updatedAt: "2026-12-01T00:00:00.000Z" } }),
      seller({ sellerKey: "name:시험셀러B", sellerName: "시험셀러B", items: B_ITEMS, waitingAmount: 30_000, waitingCount: 1 })
    ],
    totals: { todoAmount: 38_000, todoCount: 2, todoSellers: 1, waitingAmount: 30_000, waitingCount: 1, sentAmount: 12_000, sentCount: 1, confirmedCount: 1, missingAccounts: 1 },
    transfers: [
      {
        id: "tr-1", sellerKey: "id:seller-c", sellerName: "시험셀러C", amount: 12_000, date: "2026-12-05", itemKeys: ["x"], accountLabel: "농협은행 ···1234 (예금주 시험셀러C)", memo: null, by: "관리자", at: "2026-12-05T03:00:00.000Z", status: "confirmed", bankMatch: { id: "bank-1", date: "2026-12-05", amount: 12_000, name: "시험셀러C" },
        items: [{ key: "x", type: "cancel", productName: "시험 감 5kg", quantity: 2, amount: 12_000, goods: 9_000, shipping: 3_000, requestedAt: "2026-12-04T05:17:00.000Z", confirmedAt: "2026-12-04T07:00:00.000Z", saleDate: "2026-12-03", supplierName: "시험농장", orderId: "order-x" }],
        missingItems: 0
      },
      { id: "tr-2", sellerKey: "id:seller-d", sellerName: "시험셀러D", amount: 8_000, date: "2026-12-16", itemKeys: ["y", "z"], accountLabel: null, memo: null, by: "관리자", at: "2026-12-16T03:00:00.000Z", status: "sent", bankMatch: null,
        items: [{ key: "y", type: "return", productName: "시험 무 10kg", quantity: 1, amount: 8_000, goods: 8_000, shipping: 0, requestedAt: "2026-12-15T01:00:00.000Z", confirmedAt: null, saleDate: "2026-12-12", supplierName: null, orderId: "order-y" }],
        missingItems: 1
      }
    ],
    csReady: true, bankReady: true, bankSyncedAt: "2026-12-17T00:10:00.000Z"
  };
}

describe("환불 송금 화면", () => {
  it("바로빌 송금이 없다는 안내 · 숫자 카드 3개 · 매출처마다 환불 줄과 계좌", async () => {
    stubApi((url) => (url.includes("/api/baljuora/admin/refunds?") ? json(viewOf()) : undefined));
    render(<RefundsAdmin />);
    expect(await screen.findByRole("heading", { name: "환불 송금" })).toBeTruthy();
    expect(screen.getByText("바로빌에는 송금(이체) 기능이 없어요.")).toBeTruthy();
    expect(screen.getByText("38,000원")).toBeTruthy();
    expect(screen.getByText(/1곳 · 2건 · 계좌 없는 곳 1/)).toBeTruthy();
    const a = screen.getByRole("region", { name: "시험셀러A 환불" });
    expect(within(a).getByText(/국민은행 123-456-789012 · 예금주 시험셀러A/)).toBeTruthy();
    expect(within(a).getByText("23,000원")).toBeTruthy();
    expect(within(a).getByText(/상품 20,000원 \+ 배송비 3,000원/)).toBeTruthy();
    expect(within(a).getByText(/상품 18,000원 − 배송비 3,000원/)).toBeTruthy();
    const b = screen.getByRole("region", { name: "시험셀러B 환불" });
    expect(within(b).getByRole("button", { name: /환불 계좌 적기/ })).toBeTruthy();
    expect(within(b).getByText("발주오라 처리 전 1건")).toBeTruthy();
  });

  it("계좌를 적으면 매출처마다 기억(PUT /refunds/account)", async () => {
    const calls = stubApi((url, method) => {
      if (url.includes("/api/baljuora/admin/refunds?")) return json(viewOf());
      if (url.endsWith("/api/baljuora/admin/refunds/account") && method === "PUT") return json({ account: null });
      return undefined;
    });
    render(<RefundsAdmin />);
    const b = await screen.findByRole("region", { name: "시험셀러B 환불" });
    fireEvent.click(within(b).getByRole("button", { name: /환불 계좌 적기/ }));
    fireEvent.change(within(b).getByLabelText("은행"), { target: { value: "신한은행" } });
    fireEvent.change(within(b).getByLabelText("계좌번호"), { target: { value: "110-222-333333" } });
    fireEvent.change(within(b).getByLabelText("예금주"), { target: { value: "시험셀러B" } });
    fireEvent.click(within(b).getByRole("button", { name: "계좌 저장" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("시험셀러B 환불 계좌를 저장했어요. 다음부터 그대로 써요."));
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ sellerKey: "name:시험셀러B", sellerName: "시험셀러B", bankName: "신한은행", accountNumber: "110-222-333333", accountHolder: "시험셀러B" });
    // 저장 뒤 목록을 새로 읽음
    await waitFor(() => expect(calls.filter((call) => call.url.includes("/refunds?")).length).toBeGreaterThanOrEqual(2));
  });

  it("체크하면 합계 · 대량이체 엑셀 받기 · '송금했어요'로 표시", async () => {
    const createObjectURL = vi.fn(() => "blob:bulk");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const calls = stubApi((url, method) => {
      if (url.includes("/api/baljuora/admin/refunds?")) return json(viewOf());
      if (url.endsWith("/api/baljuora/admin/refunds/bulk-file") && method === "POST") return new Response(new Blob(["xlsx"]), { status: 200, headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
      if (url.endsWith("/api/baljuora/admin/refunds/sent") && method === "POST") return json({ transfer: { id: "tr-new" } }, 201);
      return undefined;
    });
    try {
      render(<RefundsAdmin />);
      const a = await screen.findByRole("region", { name: "시험셀러A 환불" });
      fireEvent.click(within(a).getByLabelText("시험셀러A 환불 모두 고르기"));
      const pickbar = screen.getByRole("region", { name: "고른 환불" });
      expect(pickbar.textContent).toContain("2건");
      expect(pickbar.textContent).toContain("38,000원");
      fireEvent.click(within(pickbar).getByRole("button", { name: /대량이체 엑셀 받기/ }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(calls.find((call) => call.url.endsWith("/refunds/bulk-file"))?.body).toEqual({ keys: A_ITEMS.map((value) => value.key) });
      expect(createObjectURL).toHaveBeenCalled();
      expect(toastMock.success.mock.calls.at(-1)?.[0]).toContain("대량이체 엑셀을 받았어요");

      fireEvent.click(within(a).getByRole("button", { name: /송금했어요/ }));
      await waitFor(() => expect(calls.some((call) => call.url.endsWith("/refunds/sent"))).toBe(true));
      expect(calls.find((call) => call.url.endsWith("/refunds/sent"))?.body).toEqual({ sellerKey: "id:seller-a", keys: A_ITEMS.map((value) => value.key) });
      await waitFor(() => expect(toastMock.success.mock.calls.at(-1)?.[0]).toContain("시험셀러A 38,000원 '송금했어요'로 표시했어요"));
      expect(screen.queryByRole("region", { name: "고른 환불" })).toBeNull();
    } finally {
      click.mockRestore();
    }
  });

  it("대량이체 파일을 못 만들면(계좌 없는 매출처) 서버 글 그대로", async () => {
    stubApi((url, method) => {
      if (url.includes("/api/baljuora/admin/refunds?")) return json(viewOf());
      if (url.endsWith("/api/baljuora/admin/refunds/bulk-file") && method === "POST") return json("환불 계좌가 없는 매출처가 있어요: 시험셀러B", 400);
      return undefined;
    });
    render(<RefundsAdmin />);
    const b = await screen.findByRole("region", { name: "시험셀러B 환불" });
    fireEvent.click(within(b).getByLabelText("시험 귤 10kg 환불 고르기"));
    fireEvent.click(within(screen.getByRole("region", { name: "고른 환불" })).getByRole("button", { name: /대량이체 엑셀 받기/ }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("환불 계좌가 없는 매출처가 있어요: 시험셀러B"));
  });

  it("'송금 안 함' · 송금 기록(통장 확인된 것은 되돌리기 없음, 아직이면 되돌리기) · 탭을 바꾸면 그 탭으로 다시 읽기", async () => {
    const calls = stubApi((url, method) => {
      if (url.includes("/api/baljuora/admin/refunds?")) return json(viewOf(url.includes("tab=all") ? "all" : "todo"));
      if (url.endsWith("/api/baljuora/admin/refunds/skip") && method === "POST") return json({ changed: 1 });
      if (url.endsWith("/api/baljuora/admin/refunds/undo") && method === "POST") return json({ undone: true });
      return undefined;
    });
    render(<RefundsAdmin />);
    const a = await screen.findByRole("region", { name: "시험셀러A 환불" });
    fireEvent.click(within(within(a).getByText("시험 사과 5kg").closest("tr") as HTMLElement).getByRole("button", { name: /송금 안 함/ }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/refunds/skip"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/refunds/skip"))?.body).toEqual({ keys: [A_ITEMS[0].key], reason: "송금 안 함(예치금 등)", clear: false });

    const transfers = screen.getByRole("region", { name: "송금 기록" });
    const confirmed = within(transfers).getByText("시험셀러C").closest("li") as HTMLElement;
    expect(within(confirmed).getByText("통장 확인")).toBeTruthy();
    expect(within(confirmed).queryByRole("button", { name: /되돌리기/ })).toBeNull();
    const sent = within(transfers).getByText("시험셀러D").closest("li") as HTMLElement;
    fireEvent.click(within(sent).getByRole("button", { name: /되돌리기/ }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("'송금했어요'를 되돌렸어요."));
    expect(calls.find((call) => call.url.endsWith("/refunds/undo"))?.body).toEqual({ transferId: "tr-2" });

    fireEvent.click(screen.getByRole("tab", { name: "전체" }));
    await waitFor(() => expect(calls.some((call) => call.url.includes("/refunds?tab=all"))).toBe(true));
  });

  it("목록 위 '송금할 것 모두 고르기'(매출처 전체) → '고른 N건 송금했어요'(확인) → POST /refunds/sent-bulk {keys} 한 번 · 고르기 풀림(2026-12-24)", async () => {
    const confirm = vi.fn<(message?: string) => boolean>(() => true);
    vi.stubGlobal("confirm", confirm);
    const calls = stubApi((url, method) => {
      if (url.includes("/api/baljuora/admin/refunds?")) return json(viewOf());
      if (url.endsWith("/api/baljuora/admin/refunds/sent-bulk") && method === "POST") return json({ sellers: 2, count: 3, amount: 68_000, transfers: [] });
      return undefined;
    });
    render(<RefundsAdmin />);
    await screen.findByRole("region", { name: "시험셀러A 환불" });
    const every = screen.getByLabelText("매출처 전체 송금할 것 모두 고르기") as HTMLInputElement;
    expect(every.closest("label")?.textContent).toContain("매출처 2곳 · 3건 · 68,000원");
    fireEvent.click(every);
    const pickbar = screen.getByRole("region", { name: "고른 환불" });
    expect(pickbar.textContent).toContain("3건");
    expect(pickbar.textContent).toContain("2곳");
    expect(pickbar.textContent).toContain("68,000원");
    expect((screen.getByLabelText("매출처 전체 송금할 것 모두 고르기") as HTMLInputElement).checked).toBe(true);
    // 하나를 빼면 '일부 고름'
    fireEvent.click(screen.getByLabelText("시험 귤 10kg 환불 고르기"));
    expect((screen.getByLabelText("매출처 전체 송금할 것 모두 고르기") as HTMLInputElement).indeterminate).toBe(true);
    fireEvent.click(screen.getByLabelText("시험 귤 10kg 환불 고르기"));

    fireEvent.click(within(screen.getByRole("region", { name: "고른 환불" })).getByRole("button", { name: "고른 3건 송금했어요" }));
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("고른 환불 3건(매출처 2곳 · 합계 68,000원)");
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("발주오라 처리 전 1건도 함께");
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("환불 계좌를 안 적은 곳 1곳");
    await waitFor(() => expect(calls.filter((call) => call.url.endsWith("/refunds/sent-bulk"))).toHaveLength(1));
    expect(calls.find((call) => call.url.endsWith("/refunds/sent-bulk"))?.body).toEqual({ keys: [...A_ITEMS.map((value) => value.key), B_ITEMS[0].key] });
    // 매출처 카드의 한 곳 '송금했어요'는 부르지 않음
    expect(calls.some((call) => call.url.endsWith("/refunds/sent"))).toBe(false);
    await waitFor(() => expect(toastMock.success.mock.calls.at(-1)?.[0]).toContain("2곳 · 3건 · 68,000원을 '송금했어요'로 표시했어요"));
    expect(screen.queryByRole("region", { name: "고른 환불" })).toBeNull();

    // 확인 창에서 취소하면 보내지 않음
    confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByLabelText("매출처 전체 송금할 것 모두 고르기"));
    fireEvent.click(within(screen.getByRole("region", { name: "고른 환불" })).getByRole("button", { name: /송금했어요/ }));
    expect(calls.filter((call) => call.url.endsWith("/refunds/sent-bulk"))).toHaveLength(1);
  });

  it("송금 기록 줄을 누르면 펼침: 송금한 날 · 표시한 때 · 계좌 · 통장 확인 · 요청(취소/반품 · 요청 시각) · 상품 · 주문일 · 수량 · 금액 · 모두 펼치기(2026-12-24)", async () => {
    // 화면은 이 기기 시각으로 보여 줌(테스트 컴퓨터 시간대와 상관없게 같은 식으로 셈)
    const local = (iso: string) => {
      const date = new Date(iso);
      return `${date.getMonth() + 1}.${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    };
    stubApi((url) => (url.includes("/api/baljuora/admin/refunds?") ? json(viewOf()) : undefined));
    render(<RefundsAdmin />);
    const transfers = await screen.findByRole("region", { name: "송금 기록" });
    const rowC = within(transfers).getByText("시험셀러C").closest("li") as HTMLElement;
    // 접힌 줄에도 무슨 상품인지 한 줄
    expect(rowC.textContent).toContain("시험 감 5kg");
    expect(within(transfers).getByText("시험셀러D").closest("li")?.textContent).toContain("시험 무 10kg 외 1건");
    const toggle = within(rowC).getByRole("button", { name: /시험셀러C/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const detail = within(rowC).getByRole("region", { name: "시험셀러C 송금 자세히" });
    expect(detail.textContent).toContain("2026.12.05 (토)");
    expect(detail.textContent).toContain(`${local("2026-12-05T03:00:00.000Z")} · 관리자`);
    expect(detail.textContent).toContain("농협은행 ···1234 (예금주 시험셀러C)");
    expect(detail.textContent).toContain("2026.12.05 (토) 출금 12,000원 · 시험셀러C");
    const row = within(detail).getByText("시험 감 5kg").closest("tr") as HTMLElement;
    expect(row.textContent).toContain("취소");
    expect(row.textContent).toContain(`요청 ${local("2026-12-04T05:17:00.000Z")} · 처리 ${local("2026-12-04T07:00:00.000Z")}`);
    expect(row.textContent).toContain("주문 12.03 · 시험농장");
    expect(row.textContent).toContain("2개");
    expect(row.textContent).toContain("12,000원");
    expect(row.textContent).toContain("상품 9,000원 + 배송비 3,000원");
    expect(detail.textContent).toContain("합계 1건");
    // 아직 통장 확인 전 · 주문 줄에서 찾지 못한 요청
    fireEvent.click(within(transfers).getByRole("button", { name: "모두 펼치기" }));
    const detailD = within(transfers).getByRole("region", { name: "시험셀러D 송금 자세히" });
    expect(detailD.textContent).toContain("아직 못 찾았어요 · 바로빌 통장 출금에서 12.15~12.23 같은 금액을 찾아요");
    expect(detailD.textContent).toContain("계좌를 적기 전에 표시함");
    expect(detailD.textContent).toContain("반품");
    expect(detailD.textContent).toContain("요청 1건은 주문 줄에서 찾지 못했어요");
    fireEvent.click(within(transfers).getByRole("button", { name: "모두 접기" }));
    expect(within(transfers).queryByRole("region", { name: /송금 자세히/ })).toBeNull();
  });

  it("주문 동기화로 취소·반품 요청을 아직 못 읽었으면 안내, 비었으면 '지금 송금할 환불이 없어요'", async () => {
    stubApi((url) => (url.includes("/api/baljuora/admin/refunds?") ? json({ ...viewOf(), sellers: [], transfers: [], csReady: false }) : undefined));
    render(<RefundsAdmin />);
    expect(await screen.findByText(/운영 홈 '주문 동기화'를 한 번 해 주세요/)).toBeTruthy();
    expect(screen.getByText("지금 송금할 환불이 없어요.")).toBeTruthy();
  });
});
