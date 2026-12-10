// 공급사 정산서 = 발주오라 매입처관리대장 · 정산서 수정(2026-12-04) 화면 시험:
// 정산 표 위 '정산서 금액 기준' 한 줄 · 지급 합계 칸 아래 맞춤/수정 표시 · '정산서 수정' 창 · 공급사 센터 날짜 세부내역의 '정산 조정' 줄.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), toast), Toaster: () => null }));
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { LedgerMatchLine, LedgerModeStrip, SettlementAdjustModal, StatementRowChips, parseSignedWon, type LedgerMatch } from "@/pages/admin/supplier-settlement-adjust";
import { SupplierDayDetail } from "@/pages/supplier/supplier-day-detail";

function json(data: unknown, status = 200, message = "잠시 후 다시 시도해 주세요.") {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: { message } }), { status, headers: { "Content-Type": "application/json" } });
}

const SUPPLIER = "장부맞춤상회(테스트)";
const TARGET = { kind: "weekly" as const, period: "2026-11-09", supplierName: SUPPLIER, periodLabel: "11월 2주" };

const ledgerState = (mode: "baljuora" | "doogo" = "baljuora") => ({
  mode, ready: true, readAt: "2026-12-04T03:00:00.000Z", from: "2026-11-01", to: "2026-12-04", complete: true, error: null,
  listed: 2, suppliers: 1, matched: 1, undated: 0, incomplete: 0
});

const baseMatch: LedgerMatch = {
  mode: "baljuora", coverage: "full", baljuoraPurchase: 35500, readFrom: "2026-11-02", readTo: "2026-11-15",
  doogoPayout: 36000, autoAdjust: -500, manualGoods: 0, manualShipping: 0, adjust: null
};

function adjustView(overrides: Record<string, unknown> = {}) {
  return {
    kind: "weekly", period: "2026-11-09", recordKey: "w:2026-11-09", supplierName: SUPPLIER, supplierId: "sup-ledger",
    type: "wholesale", commissionRate: 10, start: "2026-11-09", end: "2026-11-15", payoutFrom: "2026-11-16", payoutTo: "2026-11-16",
    status: "pending",
    current: { goods: 29500, shipping: 6000, payout: 35500, commission: 0 },
    doogo: { goods: 30000, shipping: 6000 },
    autoAdjust: -500, manualGoods: 0, manualShipping: 0,
    match: baseMatch,
    baljuora: {
      ready: true, mode: "baljuora", coverage: "full", purchase: 35500, readAt: "2026-12-04T03:00:00.000Z", readFrom: "2026-11-02", readTo: "2026-11-15",
      sums: { purchase: 37500, cancel: 0, return: -2000, voucher: 0, payment: 30000, other: 0 }, undated: 0,
      lines: [
        { date: "2026-11-09", kind: "purchase", type: "발주", purchase: 23000, payment: 0, balance: 23000, code: "P-1109" },
        { date: "2026-11-11", kind: "purchase", type: "발주", purchase: 14500, payment: 0, balance: 37500, code: "P-1111" },
        { date: "2026-11-12", kind: "payment", type: "지급", purchase: 0, payment: 30000, balance: 7500, code: null },
        { date: "2026-11-13", kind: "return", type: "반품", purchase: -2000, payment: 0, balance: 5500, code: null }
      ]
    },
    adjust: null,
    cycle: "weekly",
    range: {
      from: "2026-11-09", to: "2026-11-15", regularStart: "2026-11-09", regularEnd: "2026-11-15", regularPayoutFrom: "2026-11-16", regularPayoutTo: "2026-11-16",
      days: 7, extraDays: [], previewing: false, error: null, defaultPayoutFrom: "2026-11-16", defaultPayoutTo: "2026-11-16",
      previous: { recordKey: "w:2026-11-02", period: "2026-11-02", start: "2026-11-02", end: "2026-11-08", statement: null },
      next: { recordKey: "w:2026-11-16", period: "2026-11-16", start: "2026-11-16", end: "2026-11-22", statement: null },
      suggestedFrom: null, today: "2026-12-07"
    },
    effects: { taken: [], given: [], blocked: null, warnings: [] },
    canIssue: true,
    issueBlocked: null,
    daily: [
      { date: "2026-11-09", baljuora: 23000, doogo: 23000, auto: 0, statement: 23000, extra: false },
      { date: "2026-11-11", baljuora: 12500, doogo: 13000, auto: -500, statement: 12500, extra: false }
    ],
    statement: null,
    fee: null,
    mailTo: ["ledger@example.com"],
    ...overrides
  };
}

function issuedStatement(overrides: Record<string, unknown> = {}) {
  return {
    from: "2026-11-09", to: "2026-11-15", payoutFrom: "2026-11-16", payoutTo: "2026-11-16",
    issuedAt: "2026-12-07T06:00:00.000Z", issuedBy: "관리자", version: 1, note: "",
    snapshot: { goods: 29500, shipping: 6000, payout: 35500, commission: 0, baljuora: 35500, doogo: 36000, autoAdjust: -500, manual: 0, days: 7, extraDays: [] },
    changedAfterIssue: false,
    mail: null,
    fee: null,
    history: [{ at: "2026-12-07T06:00:00.000Z", by: "관리자", action: "issue", from: "2026-11-09", to: "2026-11-15", payout: 35500 }],
    ...overrides
  };
}

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const putCalls = () => apiFetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT");
const bodyOf = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body));

const confirm = vi.fn((_message?: string) => true);
beforeEach(() => {
  confirm.mockReset();
  confirm.mockReturnValue(true);
  vi.stubGlobal("confirm", confirm);
});

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  vi.unstubAllGlobals();
});

describe("정산서 금액 기준(정산 표 위 한 줄)", () => {
  it("마지막으로 읽은 매입처관리대장을 보여 주고, 'DB센터 계산 그대로'를 고르면 확인 뒤 바꾸고 표를 다시 불러옵니다", async () => {
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/settlements/ledger" && init?.method === "PUT") return json(ledgerState(JSON.parse(String(init.body)).mode));
      if (path === "/baljuora/admin/settlements/ledger") return json(ledgerState());
      return json(null, 404);
    });
    const onChanged = vi.fn();
    render(<LedgerModeStrip onChanged={onChanged} />);
    const strip = await screen.findByRole("region", { name: "정산서 금액 기준" });
    expect(strip.textContent).toContain("마지막으로 읽은 매입처관리대장");
    expect(strip.textContent).toContain("매입처 1곳");
    const baljuora = within(strip).getByRole("radio", { name: "발주오라 매입처관리대장과 같게" });
    const doogo = within(strip).getByRole("radio", { name: "DB센터 계산 그대로" });
    expect(baljuora.getAttribute("aria-checked")).toBe("true");

    // 이미 고른 기준을 다시 누르면 아무것도 하지 않음
    fireEvent.click(baljuora);
    expect(putCalls()).toHaveLength(0);

    fireEvent.click(doogo);
    await waitFor(() => expect(doogo.getAttribute("aria-checked")).toBe("true"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(bodyOf(putCalls()[0])).toEqual({ mode: "doogo" });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(strip.className).toContain("is-doogo");
  });

  it("확인 창에서 취소하면 바꾸지 않고, 043 전(운영 배포 전)이면 안내 문구를 보여 줍니다", async () => {
    confirm.mockReturnValue(false);
    apiFetch.mockImplementation(async () => json({ ...ledgerState(), ready: false, readAt: null }));
    render(<LedgerModeStrip onChanged={vi.fn()} />);
    const strip = await screen.findByRole("region", { name: "정산서 금액 기준" });
    expect(strip.textContent).toContain("운영 배포 뒤 주문 동기화 때부터");
    fireEvent.click(within(strip).getByRole("radio", { name: "DB센터 계산 그대로" }));
    expect(putCalls()).toHaveLength(0);
  });

  it("상태를 못 읽으면(권한·서버 오류) 줄을 그리지 않습니다", async () => {
    apiFetch.mockImplementation(async () => json(null, 500));
    const { container } = render(<LedgerModeStrip onChanged={vi.fn()} />);
    await waitFor(() => expect(container.querySelector(".ssl-strip")).toBeNull());
  });
});

describe("지급 합계 칸 아래 맞춤·수정 표시", () => {
  it("발주오라 매입 · 맞춤 ± · 수정 ± · 고친 뒤 판매가 바뀜", () => {
    const { container, rerender } = render(<LedgerMatchLine match={baseMatch} />);
    expect(container.textContent).toContain("발주오라 매입 35,500원");
    expect(container.textContent).toContain("맞춤 −500원");

    rerender(<LedgerMatchLine match={{ ...baseMatch, autoAdjust: 0, baljuoraPurchase: 36000 }} />);
    expect(container.querySelector(".ssl-chip.is-same")?.textContent).toContain("36,000원");
    expect(container.textContent).not.toContain("맞춤");

    rerender(<LedgerMatchLine match={{ ...baseMatch, manualGoods: 500, manualShipping: -1000, adjust: { reason: "회수비 공급사 부담", updatedAt: "2026-12-04T03:10:00.000Z", updatedBy: null, target: { goods: 30000, shipping: 5000 }, basePayout: 35500, baseChanged: true } }} />);
    expect(container.querySelector(".ssl-chip.is-manual")?.textContent).toBe("수정 −500원");
    expect(container.querySelector(".ssl-chip.is-manual")?.getAttribute("title")).toBe("회수비 공급사 부담");
    expect(container.textContent).toContain("고친 뒤 판매 금액이 바뀌었어요");

    rerender(<LedgerMatchLine match={{ ...baseMatch, baljuoraPurchase: null, coverage: "none", autoAdjust: 0 }} />);
    expect(container.textContent).toContain("발주오라 매입 아직 없음");
    rerender(<LedgerMatchLine match={{ ...baseMatch, baljuoraPurchase: null, coverage: "undated", autoAdjust: 0 }} />);
    expect(container.textContent).toContain("발주오라 장부 날짜 확인 필요");

    // DB센터 계산 그대로 + 수정 없음 → 아무것도 없음 · 판매 수수료 탭(없음)
    rerender(<LedgerMatchLine match={{ ...baseMatch, mode: "doogo" }} />);
    expect(container.textContent).toBe("");
    rerender(<LedgerMatchLine match={null} />);
    expect(container.textContent).toBe("");
  });
});

describe("정산서 수정 창", () => {
  it("parseSignedWon: 숫자·앞의 − 만 읽음", () => {
    expect(parseSignedWon("29,500")).toBe(29500);
    expect(parseSignedWon("-1,000원")).toBe(-1000);
    expect(parseSignedWon("−2000")).toBe(-2000);
    expect(parseSignedWon("")).toBeNull();
    expect(parseSignedWon("원")).toBeNull();
  });

  it("세 금액을 나란히 보여 주고, 물품 대금·배송비를 고치면 이유가 있어야 발급 → 정산서와 함께 저장 · 같은 금액으로 다시 그림", async () => {
    let saved: Record<string, unknown> | null = null;
    const issuedAdjust = { goodsDelta: 500, shippingDelta: -1000, reason: "12/3 반품 회수비 공급사 부담", base: { goods: 29500, shipping: 6000, payout: 35500 }, target: { goods: 30000, shipping: 5000 }, updatedAt: "2026-12-04T03:10:00.000Z", updatedBy: "관리자", history: [], baseChanged: false };
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/settlements/statement" && init?.method === "POST") {
        saved = JSON.parse(String(init.body));
        return json(adjustView({
          current: { goods: 30000, shipping: 5000, payout: 35000, commission: 0 },
          manualGoods: 500, manualShipping: -1000,
          adjust: issuedAdjust,
          statement: issuedStatement({ snapshot: { ...issuedStatement().snapshot, payout: 35000 } })
        }));
      }
      if (path.startsWith("/baljuora/admin/settlements/adjust")) return json(adjustView());
      return json(null, 404);
    });
    const onSaved = vi.fn();
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={onSaved} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("DB센터 계산(판매 줄)");
    expect(apiFetch.mock.calls[0][0]).toBe(`/baljuora/admin/settlements/adjust?${new URLSearchParams({ kind: "weekly", period: "2026-11-09", supplier: SUPPLIER }).toString()}`);
    expect(dialog.textContent).toContain(`${SUPPLIER} 정산서`);
    expect(dialog.textContent).toContain("35,500원"); // 발주오라 · 지급 정산서
    expect(dialog.textContent).toContain("36,000원"); // DB센터 계산
    expect(dialog.textContent).toContain("발주오라 맞춤 −500원");
    expect(dialog.textContent).toContain("매입처관리대장과 같아요");
    expect(field("고친 뒤 물품 대금").value).toBe("29,500");
    expect(field("고친 뒤 배송비").value).toBe("6,000");

    const issue = within(dialog).getByRole("button", { name: /정산서 발급/ });
    expect((issue as HTMLButtonElement).disabled).toBe(false); // 아직 발급 전이라 지금 금액 그대로도 발급할 수 있음

    fireEvent.change(field("고친 뒤 물품 대금"), { target: { value: "30000" } });
    fireEvent.change(field("고친 뒤 배송비"), { target: { value: "5,000원" } });
    expect(field("고친 뒤 물품 대금").value).toBe("30,000");
    expect(field("고친 뒤 배송비").value).toBe("5,000");
    expect(dialog.textContent).toContain("35,000원");
    expect(dialog.textContent).toContain("수정 전보다 −500원");
    expect(dialog.textContent).toContain("(필수)");
    expect((issue as HTMLButtonElement).disabled).toBe(true); // 이유 없음

    fireEvent.change(within(dialog).getByRole("textbox", { name: /고친 이유/ }), { target: { value: "12/3 반품 회수비 공급사 부담" } });
    expect((issue as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(issue);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(saved).toEqual({ kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, from: "2026-11-09", to: "2026-11-15", goodsAmount: 30000, shippingFee: 5000, reason: "12/3 반품 회수비 공급사 부담" });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toContain("11.9(월) ~ 11.15(일) 판매분으로 정산서를 발급할까요?");
    expect(confirm.mock.calls[0][0]).toContain("지급 합계 35,000원");
    expect(toast.success).toHaveBeenCalled();
    // 저장한 금액으로 다시 그림 · 고친 기록 · 고친 금액 지우기 · 발급한 정산서
    expect(field("고친 뒤 물품 대금").value).toBe("30,000");
    expect(dialog.textContent).toContain("고친 기록");
    expect(dialog.textContent).toContain("물품 대금 +500원 · 배송비 −1,000원 — 12/3 반품 회수비 공급사 부담");
    expect(within(dialog).getByRole("button", { name: /고친 금액 지우기/ })).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: /발급한 정산서/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("빠르게 채우기: 발주오라 매입으로(이유 채움) · DB센터 계산으로 · 처음 값", async () => {
    apiFetch.mockImplementation(async () => json(adjustView({ current: { goods: 30000, shipping: 6000, payout: 36000, commission: 0 }, autoAdjust: 0, match: { ...baseMatch, mode: "doogo", autoAdjust: 0 } })));
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("DB센터 계산(판매 줄)");
    expect(dialog.textContent).toContain("'DB센터 계산 그대로'라 발주오라 맞춤은 더하지 않아요");

    fireEvent.click(within(dialog).getByRole("button", { name: "합계를 매입처관리대장 35,500원으로" }));
    expect(field("고친 뒤 물품 대금").value).toBe("29,500");
    expect(field("고친 뒤 배송비").value).toBe("6,000");
    expect((within(dialog).getByRole("textbox", { name: /고친 이유/ }) as HTMLTextAreaElement).value).toBe("발주오라 매입처관리대장 금액(35,500원)으로");
    expect((within(dialog).getByRole("button", { name: /정산서 발급/ }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(field("고친 뒤 배송비"), { target: { value: "0" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "DB센터 계산으로" }));
    expect([field("고친 뒤 물품 대금").value, field("고친 뒤 배송비").value]).toEqual(["30,000", "6,000"]);
    fireEvent.change(field("고친 뒤 물품 대금"), { target: { value: "1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "처음 값" }));
    expect(field("고친 뒤 물품 대금").value).toBe("30,000");
  });

  it("이미 지급한 정산을 고치면 한 번 더 묻고, 되돌리기는 확인 뒤 reset을 보냅니다 · 고친 뒤 판매가 바뀌면 알림", async () => {
    const adjusted = adjustView({
      status: "paid",
      current: { goods: 30000, shipping: 5000, payout: 35000, commission: 0 }, manualGoods: 500, manualShipping: -1000,
      adjust: { goodsDelta: 500, shippingDelta: -1000, reason: "회수비", base: { goods: 29500, shipping: 6000, payout: 35500 }, target: { goods: 30000, shipping: 5000 }, updatedAt: "2026-12-04T03:10:00.000Z", updatedBy: null, history: [{ at: "2026-12-04T03:00:00.000Z", by: null, goodsDelta: 0, shippingDelta: -500, reason: "처음" }, { at: "2026-12-04T03:10:00.000Z", by: null, goodsDelta: 500, shippingDelta: -1000, reason: "회수비" }], baseChanged: true }
    });
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT") return json(JSON.parse(String(init.body)).reset ? adjustView({ status: "paid" }) : adjusted);
      return json(adjusted);
    });
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("고친 기록");
    expect(dialog.textContent).toContain("이미 지급 완료인 정산이라 판매 기간은 바꿀 수 없어요");
    expect(within(dialog).queryByLabelText("판매 기간 시작일")).toBeNull();
    expect(dialog.textContent).toContain("고친 뒤 판매 금액이 바뀌었어요(고칠 때 35,500원)");
    expect(dialog.querySelectorAll(".ssl-history li")).toHaveLength(1); // 지난 기록(마지막 빼고)

    // 지급 완료 정산 고치기 → 한 번 더 묻고, 취소하면 보내지 않음
    confirm.mockReturnValueOnce(false);
    fireEvent.change(field("고친 뒤 물품 대금"), { target: { value: "31000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /정산서 금액 고치기/ }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(putCalls()).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: /고친 금액 지우기/ }));
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    expect(bodyOf(putCalls()[0])).toEqual({ kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, reset: true });
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: /고친 금액 지우기/ })).toBeNull());
    expect(field("고친 뒤 물품 대금").value).toBe("29,500");
  });

  it("발주오라 장부가 없으면 '아직 없음'과 이유, 매입처관리대장 줄 · 불러오기 실패면 다시 불러오기", async () => {
    let fail = true;
    apiFetch.mockImplementation(async () => {
      if (fail) {
        fail = false;
        return json(null, 400, "정산 시작(2026-11-01) 전 기간은 고칠 수 없습니다.");
      }
      return json(adjustView({ baljuora: { ...adjustView().baljuora, purchase: null, coverage: "none", lines: [], readAt: null }, daily: [{ date: "2026-11-09", baljuora: null, doogo: 23000, auto: 0, statement: 23000, extra: false }] }));
    });
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    expect((await within(dialog).findByRole("alert")).textContent).toContain("정산 시작(2026-11-01) 전 기간은 고칠 수 없습니다.");
    fireEvent.click(within(dialog).getByRole("button", { name: /다시 불러오기/ }));
    await within(dialog).findByText("아직 없음");
    expect(dialog.textContent).toContain("운영 홈 '주문 동기화'를 하면");
    expect(within(dialog).queryByRole("button", { name: /합계를 매입처관리대장/ })).toBeNull();
    expect(dialog.querySelector(".ssl-daily-table")?.textContent).toContain("읽지 않음");
    expect(dialog.textContent).toContain("이 기간에 읽은 줄이 없어요.");
  });

  it("매입처관리대장 줄 표: 발주·지급·반품과 합계", async () => {
    apiFetch.mockImplementation(async () => json(adjustView()));
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("발주오라 매입처관리대장 줄 4개");
    const rows = Array.from(dialog.querySelectorAll(".ssl-ledger-table tbody tr"));
    expect(rows.map((row) => row.className)).toEqual(["is-purchase", "is-purchase", "is-payment", "is-return"]);
    expect(rows[3].textContent).toContain("-2,000원");
    expect(dialog.querySelector(".ssl-sums")?.textContent).toContain("반품·교환 -2,000원");
    expect(dialog.querySelector(".ssl-sums")?.textContent).toContain("지급 30,000원");
  });
});

describe("정산서 발급 · 메일 · 판매 수수료 세금계산서(2026-12-07)", () => {
  const postCalls = (path: string) => apiFetch.mock.calls.filter(([url, init]) => url === path && (init as RequestInit | undefined)?.method === "POST");

  it("판매 기간을 바꾸면 그 기간으로 다시 센 미리보기(빠지는 날은 다음 정산) → 확인 창에 오가는 날 → 발급 → 메일 단계로", async () => {
    const preview = adjustView({
      start: "2026-11-10", end: "2026-11-16", payoutFrom: "2026-11-17", payoutTo: "2026-11-17",
      current: { goods: 31000, shipping: 6000, payout: 37000, commission: 0 },
      range: { ...adjustView().range, from: "2026-11-10", to: "2026-11-16", previewing: true, defaultPayoutFrom: "2026-11-17", defaultPayoutTo: "2026-11-17" },
      effects: {
        taken: [{ date: "2026-11-16", recordKey: "w:2026-11-16", label: "11.16~11.22 정산", status: "pending", statement: false }],
        given: [{ date: "2026-11-09", recordKey: "w:2026-11-16", label: "11.16~11.22 정산", status: "pending", statement: false }],
        blocked: null, warnings: []
      },
      daily: [
        { date: "2026-11-11", baljuora: 12500, doogo: 13000, auto: -500, statement: 12500, extra: false },
        { date: "2026-11-16", baljuora: 24500, doogo: 24000, auto: 500, statement: 24500, extra: false }
      ]
    });
    const issued = adjustView({
      ...preview,
      range: { ...preview.range, previewing: false },
      effects: { taken: [], given: [], blocked: null, warnings: [] },
      statement: issuedStatement({ from: "2026-11-10", to: "2026-11-16", payoutFrom: "2026-11-17", payoutTo: "2026-11-17", snapshot: { ...issuedStatement().snapshot, payout: 37000 } })
    });
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/settlements/statement") return json(issued);
      if (path.includes("from=2026-11-10")) return json(preview);
      return json(adjustView());
    });
    const onSaved = vi.fn();
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={onSaved} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("DB센터 계산(판매 줄)");
    expect(dialog.querySelector(".ssl-range-title")?.textContent).toBe("11.9(월) ~ 11.15(일)");
    expect(Array.from(dialog.querySelectorAll(".ssl-steps li")).map((item) => item.className)).toEqual(["is-now", "is-todo", "is-todo"]);
    // 날짜별 비교: 다른 날 표시
    expect(dialog.querySelectorAll(".ssl-daily-table tbody tr.is-diff")).toHaveLength(1);
    expect(dialog.textContent).toContain("다른 날 1일");

    fireEvent.change(within(dialog).getByLabelText("판매 기간 시작일"), { target: { value: "2026-11-10" } });
    fireEvent.change(within(dialog).getByLabelText("판매 기간 끝날"), { target: { value: "2026-11-16" } });
    await waitFor(() => expect(dialog.querySelector(".ssl-range-title")?.textContent).toBe("11.10(화) ~ 11.16(월)"));
    const previewCall = apiFetch.mock.calls.find(([url]) => String(url).includes("from=2026-11-10"));
    expect(String(previewCall?.[0])).toContain("&from=2026-11-10&to=2026-11-16");
    expect(dialog.textContent).toContain("미리보기 · 저장 전");
    expect(dialog.textContent).toContain("빠지는 날: 11.9 → 11.16~11.22 정산에 들어가요");
    expect(dialog.textContent).toContain("가져오는 날: 11.16 ← 11.16~11.22 정산에서 빠져요");
    expect(postCalls("/baljuora/admin/settlements/statement")).toHaveLength(0); // 미리보기는 저장 안 함

    fireEvent.click(within(dialog).getByRole("button", { name: /정산서 발급/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0]).toContain("11.10(화) ~ 11.16(월) 판매분으로 정산서를 발급할까요?");
    expect(confirm.mock.calls[0][0]).toContain("빠지는 날: 11.9 → 11.16~11.22 정산에 들어가요");
    expect(bodyOf(postCalls("/baljuora/admin/settlements/statement")[0])).toEqual({ kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, from: "2026-11-10", to: "2026-11-16" });
    expect(dialog.textContent).toContain("발급한 기간");
    expect(dialog.querySelector(".ssl-issued")?.textContent).toContain("11.10(화) ~ 11.16(월) 판매분 · 11월 17일");
    expect(Array.from(dialog.querySelectorAll(".ssl-steps li")).map((item) => item.className)).toEqual(["is-done", "is-done", "is-now"]);
    expect((within(dialog).getByRole("button", { name: /정산서 메일 보내기/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(dialog).getByRole("button", { name: /발급 취소/ })).toBeTruthy();
  });

  it("앞 정산서 다음 날부터 · 기간 오류 · 발급 막힘(지급 완료한 정산의 날짜)이면 버튼이 꺼지고 까닭", async () => {
    const blocked = adjustView({
      range: { ...adjustView().range, from: "2026-11-07", to: "2026-11-15", previewing: true, suggestedFrom: "2026-11-08" },
      canIssue: false,
      issueBlocked: "이미 지급 완료한 11.2~11.8 정산의 날짜(11.7~11.8)가 오가요. 그 정산의 지급 완료를 되돌리거나 기간을 다시 골라 주세요."
    });
    apiFetch.mockImplementation(async (path: string) => json(path.includes("from=") ? blocked : adjustView({ range: { ...adjustView().range, suggestedFrom: "2026-11-08" } })));
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("DB센터 계산(판매 줄)");
    fireEvent.click(within(dialog).getByRole("button", { name: /앞 정산서 다음 날\(11\.8\(일\)\)부터/ }));
    await waitFor(() => expect(String(apiFetch.mock.calls.at(-1)?.[0])).toContain("from=2026-11-08&to=2026-11-15"));
    await within(dialog).findByText(/이미 지급 완료한 11.2~11.8 정산의 날짜/);
    expect((within(dialog).getByRole("button", { name: /정산서 발급/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("메일: 받는 곳 확인 → 보냄 표시 · 다시 발급하면 '다시 보내야 해요' · 이메일이 없으면 공급사 관리 안내", async () => {
    const issued = adjustView({ statement: issuedStatement() });
    const mailed = adjustView({ statement: issuedStatement({ mail: { sentAt: "2026-12-07T06:10:00.000Z", to: ["ledger@example.com"], by: "관리자", payout: 35500, version: 1, stale: false } }) });
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/baljuora/admin/settlements/statement/mail") return json({ sent: true, to: ["ledger@example.com"], files: ["정산서.pdf"], view: mailed });
      return json(issued);
    });
    const { unmount } = render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={vi.fn()} />);
    let dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("DB센터 계산(판매 줄)");
    expect(dialog.textContent).toContain("받는 곳 ledger@example.com");
    fireEvent.click(within(dialog).getByRole("button", { name: /정산서 메일 보내기/ }));
    await waitFor(() => expect(postCalls("/baljuora/admin/settlements/statement/mail")).toHaveLength(1));
    expect(confirm.mock.calls[0][0]).toContain("ledger@example.com");
    expect(confirm.mock.calls[0][0]).toContain("거래명세서 PDF·엑셀");
    await within(dialog).findByText(/ledger@example.com로 보냈어요/);
    expect(within(dialog).getByRole("button", { name: /정산서 메일 다시 보내기/ })).toBeTruthy();
    unmount();

    // 다시 발급해 금액이 바뀐 뒤(stale) · 이메일 없음
    apiFetch.mockImplementation(async () => json(adjustView({ mailTo: [], statement: issuedStatement({ version: 2, mail: { sentAt: "2026-12-07T06:10:00.000Z", to: ["old@example.com"], by: null, payout: 35000, version: 1, stale: true } }) })));
    render(<MemoryRouter><SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={vi.fn()} /></MemoryRouter>);
    dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("DB센터 계산(판매 줄)");
    expect(dialog.textContent).toContain("다시 보내 주세요");
    expect(dialog.textContent).toContain("공급사 관리에서 이메일을 넣어 주세요");
    expect(within(dialog).getByRole("link", { name: /공급사 관리/ }).getAttribute("href")).toBe("/admin/suppliers?supplier=sup-ledger");
    expect((within(dialog).getByRole("button", { name: /정산서 메일 다시 보내기/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(dialog.querySelector(".ssl-steps li:nth-child(3)")?.className).toBe("is-warn");
  });

  it("판매수수료 공급사: 바로빌로 발행 → 바로빌 확인 창(매입처 · 이 정산서 한 장) → 발행 → 바로빌 발행 · 이미 월 청구한 날은 빼요", async () => {
    const fee = { rate: 10, goodsAmount: 32000, commission: 3200, days: ["2026-11-09", "2026-11-11"], excludedDays: ["2026-11-30"], billedMonths: ["2026-11"] };
    const base = { type: "commission", fee, statement: issuedStatement({ mail: { sentAt: "2026-12-07T06:10:00.000Z", to: ["ledger@example.com"], by: null, payout: 35500, version: 1, stale: false } }) };
    const partnerKey = `${SUPPLIER}#w:2026-11-09`;
    const record = (status: string) => ({ status, method: "barobill", approvalNumber: null, issuedAt: status === "issued" ? "2026-12-07" : null, totalAmount: 3520, batchId: "11111111-2222-3333-4444-555555555555" });
    const feeStatement = (status: string) => ({ ...base.statement, fee: { recordId: "rec-1", batchId: "11111111-2222-3333-4444-555555555555", channel: "barobill", writeDate: "2026-11-15", commission: 3200, supply: 3200, tax: 320, days: fee.days, excludedDays: [], at: "2026-12-07T06:20:00.000Z", by: null, record: record(status), barobill: { month: "2026-11", partnerKey } } });
    const docs = (issued: boolean) => ({ env: "live", side: "purchase", month: "2026-11", checkedAt: null, needsCheck: false, docs: issued ? [{ mgtKey: "DR01ABCDEF", attempt: 1, env: "live", side: "purchase", month: "2026-11", kind: "commission", partnerKey, partnerName: SUPPLIER, businessNumber: "1234567890", recordId: "rec-1", supply: 3200, tax: 320, total: 3520, writeDate: "20261115", receiptType: "02", email: "ledger@example.com", result: "issued", state: 3014, ntsState: 1, ntsSendKey: null, ntsResult: null, ntsSendDT: null, ntsResultDT: null, issueDT: null, code: null, message: null, createdAt: "2026-12-07T06:30:00.000Z", createdBy: "admin", checkedAt: null, cancelledAt: null, cancelledBy: null }] : [] });
    let status = "none";
    apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/baljuora/admin/settlements/statement/fee") {
        status = "prepared";
        return json({ recordId: "rec-1", batchId: "11111111-2222-3333-4444-555555555555", channel: "barobill", amounts: { supply: 3200, tax: 320, total: 3520 }, barobill: { side: "purchase", month: "2026-11", target: { kind: "commission", partnerKey } }, view: adjustView({ ...base, statement: feeStatement("prepared") }) });
      }
      if (path === "/baljuora/admin/tax-invoices/barobill/preview") {
        return json({ env: "live", side: "purchase", month: "2026-11", writeDate: "20261115", supplierProblems: [], notReady: null, notFound: 0, missing: [], issuable: 1, testEmail: null, inProgress: false, limitDate: null,
          items: [{ kind: "commission", partnerKey, partnerName: SUPPLIER, businessNumber: "1234567890", supply: 3200, tax: 320, total: 3520, writeDate: "20261115", receiptType: "02", itemCount: 1, itemSummary: "판매대행·마케팅대행 수수료(11.9~11.15 판매분)", sendTo: "ledger@example.com", buyerEmail: "ledger@example.com", blocked: null, warnings: [], lastDoc: null, range: null, note: "정산서 11.9~11.15", overseas: 0 }] });
      }
      if (path === "/baljuora/admin/tax-invoices/barobill/issue") {
        status = "issued";
        return json({ env: "live", batchId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", outcomes: [{ kind: "commission", partnerKey, partnerName: SUPPLIER, result: "issued", ok: true, mgtKey: "DR01ABCDEF", code: null, message: "바로빌로 발행했어요.", late: false, range: null }], remaining: [], docs: docs(true) });
      }
      if (path === "/baljuora/admin/tax-invoices/status") {
        status = JSON.parse(String(init?.body)).status;
        return json({ updated: 1, warnings: [] });
      }
      return json(adjustView({ ...base, statement: status === "none" ? base.statement : feeStatement(status) }));
    });
    const onSaved = vi.fn();
    render(<SettlementAdjustModal target={TARGET} onClose={vi.fn()} onSaved={onSaved} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("판매 수수료 세금계산서");
    expect(dialog.querySelector(".ssl-fee")?.textContent).toContain("판매 수수료 3,200원 · 물품 대금 32,000원 × 10% · 판매 날짜 2일");
    expect(dialog.querySelector(".ssl-fee")?.textContent).toContain("11월은 이미 월 판매 수수료로 청구해 11.30 판매분은 빼요");
    expect(dialog.querySelector(".ssl-steps li:nth-child(4)")?.className).toBe("is-now");
    // 클로브는 없음 · 홈택스 엑셀은 바로빌이 안 될 때만
    expect(dialog.textContent).not.toContain("클로브");
    expect(within(dialog).getByRole("button", { name: "홈택스 엑셀로(바로빌이 안 될 때)" })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "바로빌로 발행" }));
    expect(confirm.mock.calls.at(-1)?.[0]).toContain("바로빌로 발행할까요?");
    await waitFor(() => expect(postCalls("/baljuora/admin/settlements/statement/fee")).toHaveLength(1));
    expect(bodyOf(postCalls("/baljuora/admin/settlements/statement/fee")[0])).toEqual({ kind: "weekly", period: "2026-11-09", supplierName: SUPPLIER, channel: "barobill" });
    // 바로빌 확인 창이 정산서 창 위에 열림(세금계산서 메뉴 매입처와 같은 창)
    const barobill = await screen.findByRole("dialog", { name: "2026년 11월 판매 수수료 세금계산서 바로빌 발행" });
    await waitFor(() => expect(postCalls("/baljuora/admin/tax-invoices/barobill/preview")).toHaveLength(1));
    expect(bodyOf(postCalls("/baljuora/admin/tax-invoices/barobill/preview")[0])).toEqual({ side: "purchase", month: "2026-11", targets: [{ kind: "commission", partnerKey }] });
    await within(barobill).findByText("정산서 11.9~11.15", { exact: false });
    expect(dialog.textContent).toContain("바로빌 발행 전");
    // Esc는 맨 위(바로빌) 창만 닫음
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /바로빌 발행/ })).toBeNull());
    expect(screen.getByRole("dialog")).toBe(dialog);

    // 다시 '바로빌로 발행'(기록은 그대로 · 같은 창) → 발행
    fireEvent.click(within(dialog).getByRole("button", { name: "바로빌로 발행" }));
    const again = await screen.findByRole("dialog", { name: "2026년 11월 판매 수수료 세금계산서 바로빌 발행" });
    expect(postCalls("/baljuora/admin/settlements/statement/fee")).toHaveLength(1);
    fireEvent.click(await within(again).findByRole("button", { name: "1장 바로빌로 발행" }));
    await waitFor(() => expect(postCalls("/baljuora/admin/tax-invoices/barobill/issue")).toHaveLength(1));
    expect(bodyOf(postCalls("/baljuora/admin/tax-invoices/barobill/issue")[0])).toMatchObject({ side: "purchase", month: "2026-11", targets: [{ kind: "commission", partnerKey }], force: false });
    // 발행을 마치면 정산서 창이 기록을 다시 읽어 '바로빌 발행'
    await waitFor(() => expect(dialog.querySelector(".ssl-fee .ssl-chip")?.textContent).toBe("발행 완료 · 12.7"));
    expect(dialog.textContent).toContain("바로빌로 발행했어요. 국세청 전송 상태·승인번호·발행 취소는 세금계산서 메뉴");
    expect(dialog.querySelector(".ssl-steps li:nth-child(4)")?.className).toBe("is-done");
    expect(onSaved).toHaveBeenCalled();
    // 바로빌로 낸 것은 '발행 완료 되돌리기'·'세금계산서 취소' 대신 바로빌 발행 내역에서
    expect(within(dialog).queryByRole("button", { name: /발행 완료 되돌리기/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /세금계산서 취소/ })).toBeNull();
    expect(postCalls("/baljuora/admin/tax-invoices/status")).toHaveLength(0);
  });

  it("정산 표 줄 표시: 정산서 기간 · 메일 · 세금계산서 · 넘어온 날", () => {
    const { container } = render(<StatementRowChips commission statement={{ from: "2026-11-10", to: "2026-11-16", payoutFrom: "2026-11-17", payoutTo: "2026-11-17", issuedAt: "2026-12-07T06:00:00.000Z", issuedBy: null, version: 1, issuedPayout: 37000, changedAfterIssue: true, mail: { sentAt: "2026-12-07T06:10:00.000Z", to: ["a@b.c"], stale: true }, fee: { recordId: "r", channel: "barobill", commission: 3200, at: "2026-12-07T06:20:00.000Z" } }} extraDays={["2026-11-02"]} />);
    expect(container.textContent).toContain("정산서 11.10(화) ~ 11.16(월) · 발급 뒤 금액 바뀜");
    expect(container.textContent).toContain("메일 다시 보내야 함");
    expect(container.textContent).toContain("세금계산서 3,200원");
    expect(container.textContent).toContain("+ 11.2 넘어온 날");
    cleanup();
    const empty = render(<StatementRowChips commission={false} statement={null} extraDays={[]} />);
    expect(empty.container.textContent).toBe("");
  });
});

describe("공급사 센터 날짜 세부내역 '정산 조정' 줄", () => {
  it("수량·단가 없이 금액만 · '발주오라' 글자 없음", async () => {
    apiFetch.mockImplementation(async (path: string) => {
      if (path === "/supplier/sales/day?date=2026-11-15") {
        return json({
          date: "2026-11-15", type: "wholesale", settings: { type: "wholesale", commissionRate: 10, cycle: "weekly" },
          lines: [
            { key: "adjust:manual", adjust: true, productId: null, productCode: null, imageUrl: null, productName: "정산 조정", unitPrice: null, quantity: 0, netQuantity: 0, orders: 0, saleAmount: 500, returnAmount: 0, returnQuantity: 0, netAmount: 500, shippingFee: -1000, costMissing: false }
          ],
          totals: { date: "2026-11-15", saleAmount: 500, saleQuantity: 0, returnAmount: 0, returnQuantity: 0, orderCount: 0, netAmount: 500, goodsAmount: 500, shippingFee: -1000, payoutAmount: -500, costMissing: 0 }
        });
      }
      return json(null, 404);
    });
    render(<SupplierDayDetail date="2026-11-15" settings={{ type: "wholesale", commissionRate: 10, cycle: "weekly", weekStart: "mon" } as never} />);
    const toggle = screen.getByRole("button", { name: "세부내역 보기" });
    fireEvent.click(toggle);
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!) as HTMLElement;
    const item = await waitFor(() => {
      const found = panel.querySelector("li.is-adjust");
      if (!found) throw new Error("정산 조정 줄 없음");
      return found as HTMLElement;
    });
    expect(item.textContent).toContain("정산 조정");
    expect(item.textContent).toContain("두고푸드가 이 기간 정산 금액을 맞췄어요");
    expect(item.textContent).toContain("공급 금액 조정+500원");
    expect(item.textContent).toContain("배송비 조정-1,000원");
    expect(item.textContent).not.toMatch(/×|개/);
    expect(panel.textContent).not.toContain("발주오라");
  });
});
