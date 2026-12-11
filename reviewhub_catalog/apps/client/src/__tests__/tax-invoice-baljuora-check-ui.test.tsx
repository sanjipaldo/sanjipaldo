// 세금계산서 매출처 탭 '발주오라 매출처 정산과 비교'(2026-12-11 관리자 요청 "내가 DB센터에서 세금계산서를 발행하니, 잘못 계산되면 세금으로 손해 —
// 10월부터 발주오라와 금액이 같은지 다시 확인"): 매출처마다 발주오라 합계 · DB센터 세금계산서 · 차이 까닭(달 넘긴 취소·반품 · 매출전표 · 주문대기).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SellerCheckRow, SellerCheckView } from "@repo/shared/seller-settlement";
import { TaxInvoiceBaljuoraCheck } from "@/pages/admin/tax-invoice-baljuora-check";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: (data as { message?: string })?.message ?? "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

const requested: string[] = [];
function stubCheck(handler: (month: string) => Response) {
  requested.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    requested.push(`${url.pathname}?${url.searchParams.toString()}`);
    if (url.pathname !== "/api/baljuora/admin/tax-invoices/baljuora-check") return json({ message: "없는 주소" }, 404);
    return handler(url.searchParams.get("month") ?? "");
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const row = (partial: Partial<SellerCheckRow> & Pick<SellerCheckRow, "name" | "status">): SellerCheckRow => ({
  buyerKey: partial.name, baljuora: null, ledger: 0, invoice: 0, diff: 0, dataMatch: true, reasons: [], ...partial
});

const ROWS: SellerCheckRow[] = [
  row({ name: "해변상점", status: "differs", baljuora: { sales: 66000, cs: 0, voucher: 0, total: 66000 }, ledger: 33000, invoice: 33000, diff: 33000, dataMatch: false }),
  row({ name: "새매장", status: "onlyBaljuora", baljuora: { sales: 10000, cs: 0, voucher: 0, total: 10000 }, diff: 10000, dataMatch: false }),
  row({
    name: "그린마켓", status: "explained", baljuora: { sales: 93000, cs: 0, voucher: 0, total: 93000 }, ledger: 93000, invoice: 55000, diff: 38000,
    reasons: [{ kind: "csLater", amount: 38000, count: 1, samples: [{ orderDate: "2026-11-20", csDate: "2026-12-01", productName: "배 7kg", amount: 38000, type: "return" }] }]
  }),
  row({ name: "건강상회", status: "explained", baljuora: { sales: 36000, cs: 0, voucher: -13800, total: 22200 }, ledger: 36000, invoice: 36000, diff: -13800, reasons: [{ kind: "voucher", amount: -13800 }] }),
  row({ name: "바른식당", status: "same", baljuora: { sales: 26000, cs: 0, voucher: 0, total: 26000 }, ledger: 26000, invoice: 26000 })
];

const view = (partial: Partial<SellerCheckView> = {}): SellerCheckView => ({
  month: "2026-11",
  readAt: "2026-12-11T02:59:00.000Z",
  complete: true,
  error: null,
  fieldsOk: true,
  syncCovers: true,
  lastSync: { at: "2026-12-11T02:59:00.000Z", start: "2026-10-01", end: "2026-12-11", complete: true },
  rows: ROWS,
  totals: { baljuora: 217200, ledger: 188000, invoice: 150000, voucher: -13800, buyers: 5, same: 1, explained: 2, differs: 2 },
  ...partial
});

describe("발주오라 매출처 정산과 비교", () => {
  it("요약(같음·까닭 확인·확인 필요) · 다른 매출처만 먼저 · 숫자가 다른 매출처 경고 · 달 넘긴 반품 줄 · 매출전표 · 같은 매출처도 보기", async () => {
    stubCheck(() => json(view()));
    render(<TaxInvoiceBaljuoraCheck month="2026-11" />);
    const section = screen.getByRole("region", { name: "발주오라 매출처 정산과 비교" });
    await waitFor(() => expect(within(section).getByLabelText("비교 결과")).toBeTruthy());
    expect(requested).toEqual(["/api/baljuora/admin/tax-invoices/baljuora-check?month=2026-11"]);
    const summary = within(section).getByLabelText("비교 결과");
    expect(summary.textContent).toContain("1곳 같음");
    expect(summary.textContent).toContain("2곳 까닭 확인");
    expect(summary.textContent).toContain("2곳 확인 필요");
    expect(section.textContent).toContain("2026년 11월 매출처 정산");
    expect(section.textContent).toContain("주문 동기화 때 읽음");

    // 합계: 발주오라 217,200 · 세금계산서 150,000 · 차이 +67,200 · 그중 전표 −13,800
    const totals = section.querySelector(".tbc-totals")!;
    expect(totals.textContent).toContain("발주오라 합계217,200원");
    expect(totals.textContent).toContain("DB센터 세금계산서 합계150,000원");
    expect(totals.textContent).toContain("+67,200원");
    expect(totals.textContent).toContain("그중 발주오라 매출전표−13,800원");

    // 같은 매출처(바른식당)는 처음에는 숨김
    const names = () => Array.from(section.querySelectorAll(".tbc-row strong")).map((node) => node.textContent);
    expect(names()).toEqual(["해변상점", "새매장", "그린마켓", "건강상회"]);
    const sea = section.querySelector(".tbc-row.is-differs") as HTMLElement;
    expect(within(sea).getByText("확인 필요")).toBeTruthy();
    expect(sea.textContent).toContain("발주오라 매출처 정산66,000원");
    expect(sea.querySelector(".tbc-alert")?.textContent).toContain("DB센터 판매 줄(발주오라 방식 33,000원)과 발주오라 66,000원가 달라요");
    const onlyBaljuora = section.querySelector(".tbc-row.is-onlyBaljuora") as HTMLElement;
    expect(within(onlyBaljuora).getByText("DB센터에 판매 없음")).toBeTruthy();

    const green = Array.from(section.querySelectorAll(".tbc-row")).find((node) => node.textContent?.includes("그린마켓")) as HTMLElement;
    expect(within(green).getByText("차이 까닭 확인됨")).toBeTruthy();
    expect(green.querySelector(".tbc-alert")).toBeNull();
    expect(green.textContent).toContain("11월 주문을 다음 달 뒤에 취소·반품 1건 38,000원");
    expect(green.querySelector(".tbc-samples")?.textContent).toContain("11.20 주문 → 12.1 반품");
    expect(green.querySelector(".tbc-samples")?.textContent).toContain("배 7kg");
    expect(green.querySelector(".tbc-samples")?.textContent).toContain("−38,000원");
    const health = Array.from(section.querySelectorAll(".tbc-row")).find((node) => node.textContent?.includes("건강상회")) as HTMLElement;
    expect(health.textContent).toContain("발주오라 매출전표 -13,800원");
    expect(health.textContent).toContain("−13,800원");

    fireEvent.click(within(section).getByRole("button", { name: "같은 매출처도 보기 (1곳)" }));
    expect(names()).toEqual(["해변상점", "새매장", "그린마켓", "건강상회", "바른식당"]);
    expect(within(section.querySelector(".tbc-row.is-same") as HTMLElement).getByText("발주오라와 같음")).toBeTruthy();
    fireEvent.click(within(section).getByRole("button", { name: "다른 곳만 보기" }));
    expect(names()).toHaveLength(4);
  });

  it("발주오라 숫자를 아직 못 읽은 달은 DB센터 판매 줄(발주오라 방식)로만 견주고 주문 동기화를 안내 · 동기화 기간 밖이면 알려 줌", async () => {
    stubCheck(() => json(view({
      readAt: null, complete: false, fieldsOk: false, syncCovers: false,
      lastSync: { at: "2026-12-01T00:00:00.000Z", start: "2026-11-01", end: "2026-12-01", complete: true },
      rows: [
        row({ name: "그린마켓", status: "explained", ledger: 93000, invoice: 55000, diff: 38000, dataMatch: null, reasons: [{ kind: "csLater", amount: 38000, count: 1, samples: [] }] }),
        row({ name: "바른식당", status: "same", ledger: 26000, invoice: 26000, dataMatch: null })
      ],
      totals: { baljuora: 0, ledger: 119000, invoice: 81000, voucher: 0, buyers: 0, same: 0, explained: 0, differs: 0 }
    })));
    render(<TaxInvoiceBaljuoraCheck month="2026-10" />);
    const section = screen.getByRole("region", { name: "발주오라 매출처 정산과 비교" });
    await waitFor(() => expect(section.textContent).toContain("아직 읽지 않았어요"));
    expect(within(section).queryByLabelText("비교 결과")).toBeNull();
    expect(section.textContent).toContain("2026년 10월은 마지막 주문 동기화 기간(11.1~12.1) 밖이에요");
    expect(section.querySelector(".tbc-totals")?.textContent).toContain("발주오라 방식(DB센터 계산)119,000원");
    expect(section.querySelector(".tbc-totals")?.textContent).toContain("+38,000원");
    const green = section.querySelector(".tbc-row") as HTMLElement;
    expect(within(green).getByText("달 넘긴 취소·반품")).toBeTruthy();
    expect(green.textContent).toContain("발주오라 방식(DB센터 계산)93,000원");
  });

  it("모두 같으면 한 줄로 · 금액 칸을 못 읽었거나 기간 조건이 의심되면 비교를 쉰다고 · 불러오지 못하면 오류 줄", async () => {
    stubCheck(() => json(view({ rows: [ROWS[4]!], totals: { baljuora: 26000, ledger: 26000, invoice: 26000, voucher: 0, buyers: 1, same: 1, explained: 0, differs: 0 } })));
    const { unmount } = render(<TaxInvoiceBaljuoraCheck month="2026-11" />);
    await waitFor(() => expect(screen.getByText("매출처 1곳 모두 발주오라와 금액이 같아요.")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /같은 매출처도 보기/ })).toBeNull();
    unmount();

    stubCheck(() => json(view({ fieldsOk: false })));
    const second = render(<TaxInvoiceBaljuoraCheck month="2026-11" />);
    await waitFor(() => expect(screen.getByText(/금액 칸을 읽지 못했어요/)).toBeTruthy());
    expect(screen.queryByLabelText("비교 결과")).toBeNull();
    second.unmount();

    stubCheck(() => json(view({ error: "발주오라가 이 달과 앞 달에 똑같은 숫자를 줘 기간 조건이 먹지 않은 것 같아요 — 비교를 쉬어요." })));
    const third = render(<TaxInvoiceBaljuoraCheck month="2026-11" />);
    await waitFor(() => expect(screen.getByText(/기간 조건이 먹지 않은 것 같아요/)).toBeTruthy());
    expect(screen.queryByLabelText("비교 결과")).toBeNull();
    third.unmount();

    stubCheck(() => json({ message: "달을 YYYY-MM 형식으로 골라 주세요." }, 400));
    render(<TaxInvoiceBaljuoraCheck month="2026-11" />);
    expect((await screen.findByRole("alert")).textContent).toContain("달을 YYYY-MM 형식으로 골라 주세요.");
  });

  it("달을 바꾸면 그 달을 다시 불러옴", async () => {
    stubCheck((month) => json(view({ month, rows: [], totals: { baljuora: 0, ledger: 0, invoice: 0, voucher: 0, buyers: 0, same: 0, explained: 0, differs: 0 } })));
    const { rerender } = render(<TaxInvoiceBaljuoraCheck month="2026-11" />);
    await waitFor(() => expect(screen.getByText("2026년 11월 판매가 없어요.")).toBeTruthy());
    rerender(<TaxInvoiceBaljuoraCheck month="2026-12" />);
    await waitFor(() => expect(screen.getByText("2026년 12월 판매가 없어요.")).toBeTruthy());
    expect(requested).toEqual([
      "/api/baljuora/admin/tax-invoices/baljuora-check?month=2026-11",
      "/api/baljuora/admin/tax-invoices/baljuora-check?month=2026-12"
    ]);
  });
});
