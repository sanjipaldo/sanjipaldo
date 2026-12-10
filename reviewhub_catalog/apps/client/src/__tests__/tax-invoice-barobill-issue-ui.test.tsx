// 세금계산서 메뉴 매출처 '바로빌로 발행'(2026-12-10 바로빌 2단계): 발행 방법 · 확인 창(시험/운영 안내 · 메일 보낼 곳 · 못 보내는 까닭) →
// 발행(남은 것 이어서) → 결과(발행 파랑 · 실패 빨강) → 가산세가 있어도 발급 · 바로빌 발행 내역(상태·승인번호·발행 취소·바로빌에서 보기) · 매입처에는 없음.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { TaxInvoiceIssuePanel } from "@/pages/admin/tax-invoice-issue";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: (data as { message?: string })?.message ?? "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

type Call = { url: URL; method: string; body: Record<string, unknown> | undefined };
const calls: Call[] = [];
function stubApi(handler: (url: URL, method: string, body: Record<string, unknown> | undefined) => Response | undefined) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    calls.push({ url, method, body });
    return handler(url, method, body) ?? json({ message: "없는 주소" }, 404);
  }));
}
const BASE = "/api/baljuora/admin/tax-invoices";
const callsTo = (path: string, method = "GET") => calls.filter((call) => call.url.pathname === `${BASE}${path}` && call.method === method);

const zero = { count: 0, issued: 0, prepared: 0, supply: 0, tax: 0, total: 0 };
const item = (partial: Record<string, unknown>) => ({ partnerKey: "k", businessNumber: "1234567890", ceoName: "김대표", email: null, supply: 0, tax: 0, total: 0, itemSummary: null, receiptType: "01", paid: null, status: null, method: null, approvalNumber: null, changed: false, settlementIssued: false, recordId: null, issuedAt: null, ...partial });
const salesMonth = {
  ready: true, side: "sales", month: "2026-11", writeDate: "20261130", supplierProblems: [], lineCount: 4,
  items: [
    item({ kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", businessNumber: "3334455556", ceoName: "이대표", supply: 30000, tax: 3000, total: 33000, itemSummary: "홍삼정" }),
    item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 90000, total: 90000, itemSummary: "사과 5kg 외 1건", email: "green@example.com" })
  ],
  orphans: [], skipped: [], totals: zero, byKind: { taxable: { ...zero, count: 1, total: 33000 }, exempt: { ...zero, count: 1, total: 90000 } }, pending: 2, batches: []
};
const purchaseMonth = {
  ready: true, side: "purchase", month: "2026-11", writeDate: "20261130", supplierProblems: [], lineCount: null,
  items: [item({ kind: "commission", partnerKey: "sup-spring", partnerName: "봄날농원", supply: 8182, tax: 818, total: 9000, receiptType: "02", paid: false })],
  orphans: [], skipped: [], totals: zero, byKind: { commission: { ...zero, count: 1, total: 9000 } }, pending: 1, batches: []
};

const docBase = { attempt: 1, side: "sales", month: "2026-11", businessNumber: "3334455556", recordId: null, supply: 30000, tax: 3000, total: 33000, writeDate: "20261130", receiptType: "01", createdBy: "admin", code: null, message: null, ntsSendKey: null, ntsResult: null, ntsSendDT: null, ntsResultDT: null, issueDT: null, checkedAt: null, cancelledAt: null, cancelledBy: null };
function doc(partial: Record<string, unknown>) {
  return { ...docBase, mgtKey: "DT0001", env: "test", kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", email: "me@doogo.test", createdAt: "2026-12-10T01:00:00.000Z", result: "issued", state: 3014, ntsState: 1, ...partial };
}
const docsView = (env: "test" | "live", docs: unknown[], extra: Record<string, unknown> = {}) => ({ env, side: "sales", month: "2026-11", docs, checkedAt: null, needsCheck: false, ...extra });

const previewItem = (partial: Record<string, unknown>) => ({ businessNumber: "3334455556", writeDate: "20261130", receiptType: "01", itemCount: 1, itemSummary: "홍삼정", buyerEmail: null, blocked: null, warnings: [], lastDoc: null, ...partial });
function preview(env: "test" | "live") {
  return {
    env, side: "sales", month: "2026-11", writeDate: "20261130", supplierProblems: [], notReady: null, notFound: 0, issuable: 2,
    testEmail: env === "test" ? "me@doogo.test" : null,
    items: [
      previewItem({ kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", supply: 30000, tax: 3000, total: 33000, sendTo: env === "test" ? "me@doogo.test" : null, warnings: env === "live" ? ["거래처 메일 주소가 없어 세금계산서 메일은 가지 않아요(국세청에는 전송돼요)."] : [] }),
      previewItem({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", businessNumber: "1234567890", supply: 90000, tax: 0, total: 90000, itemCount: 2, itemSummary: "사과 5kg 외 1건", buyerEmail: "green@example.com", sendTo: env === "test" ? "me@doogo.test" : "green@example.com" })
    ]
  };
}

const outcome = (partial: Record<string, unknown>) => ({ partnerName: "건강상회", ok: partial.result === "issued", mgtKey: null, code: null, message: "", late: false, ...partial });

beforeEach(() => {
  vi.restoreAllMocks();
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("매출처 '바로빌로 발행'", () => {
  it("시험 서버: 확인 창(시험 안내·메일 보낼 곳) → 발행 → 남은 것 이어서 → 결과 → 가산세가 있어도 발급 → 닫으면 이 달 다시 읽음", async () => {
    let issueRound = 0;
    stubApi((url, method, body) => {
      if (url.pathname === `${BASE}/month`) return json(salesMonth);
      if (url.pathname === `${BASE}/barobill/docs`) return json(docsView("test", []));
      if (url.pathname === `${BASE}/barobill/preview` && method === "POST") return json(preview("test"));
      if (url.pathname === `${BASE}/barobill/issue` && method === "POST") {
        issueRound += 1;
        if (body?.force) return json({ env: "test", batchId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", outcomes: [outcome({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", result: "issued", mgtKey: "DT0003", message: "시험 서버에 발행했어요(국세청으로 가지 않아요)." })], remaining: [], docs: docsView("test", [doc({}), doc({ mgtKey: "DT0003", kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓" })]) });
        if (issueRound === 1) return json({ env: "test", batchId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", outcomes: [outcome({ kind: "taxable", partnerKey: "s-health", result: "issued", mgtKey: "DT0001", message: "시험 서버에 발행했어요(국세청으로 가지 않아요)." })], remaining: [{ kind: "exempt", partnerKey: "s-green" }], docs: docsView("test", [doc({})]) });
        return json({ env: "test", batchId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", outcomes: [outcome({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", result: "failed", code: -26012, late: true, message: "발급 기한이 지나 가산세가 예상돼요." })], remaining: [], docs: docsView("test", [doc({}), doc({ mgtKey: "DT0002", kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", result: "failed", state: null, ntsState: null, code: -26012, message: "발급 기한이 지나 가산세가 예상돼요." })]) });
      }
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="sales" month="2026-11" />);
    const radio = await screen.findByRole("radio", { name: /바로빌로 발행/ });
    // 시험/운영 표시(발행 내역 응답의 env)
    await waitFor(() => expect(within(radio).getByText("시험")).toBeTruthy());
    fireEvent.click(radio);
    expect(radio.getAttribute("aria-checked")).toBe("true");
    expect(window.localStorage.getItem("doogo:tax-invoice-channel")).toBe("barobill");
    expect(screen.getByText(/국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가요/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "바로빌 발행 내역" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /발행 전 2건 모두 발행/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("시험 서버로 발행해요");
    expect(callsTo("/barobill/preview", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", targets: [{ kind: "taxable", partnerKey: "s-health" }, { kind: "exempt", partnerKey: "s-green" }] });
    // 메일은 시험 메일로 · 거래처 메일로는 보내지 않음을 보여 줌
    expect(within(dialog).getAllByText(/메일 → me@doogo.test/)).toHaveLength(2);
    expect(within(dialog).getByText(/거래처 메일\(green@example.com\)로는 보내지 않아요/)).toBeTruthy();
    // 미리보기만으로는 발행하지 않음
    expect(callsTo("/barobill/issue", "POST")).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: /시험 서버로 2장 발행/ }));
    await within(dialog).findByText("실패 1");
    const issues = callsTo("/barobill/issue", "POST");
    expect(issues).toHaveLength(2);
    expect(issues[0]!.body).toMatchObject({ side: "sales", month: "2026-11", force: false, batchId: null, targets: [{ kind: "taxable", partnerKey: "s-health" }, { kind: "exempt", partnerKey: "s-green" }] });
    // 남은 것만 같은 묶음으로 이어서
    expect(issues[1]!.body).toMatchObject({ targets: [{ kind: "exempt", partnerKey: "s-green" }], batchId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" });
    expect(within(dialog).getByText("발행 1")).toBeTruthy();
    expect(within(dialog).getByText("발급 기한이 지나 가산세가 예상돼요.")).toBeTruthy();

    // 가산세가 있어도 발급(확인 창 → force)
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);
    fireEvent.click(within(dialog).getByRole("button", { name: /가산세가 있어도 발급 \(1\)/ }));
    await waitFor(() => expect(callsTo("/barobill/issue", "POST")).toHaveLength(3));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("가산세가 나올 수 있어요"));
    expect(callsTo("/barobill/issue", "POST")[2]!.body).toMatchObject({ force: true, targets: [{ kind: "exempt", partnerKey: "s-green" }] });
    await within(dialog).findByText("발행 2");

    const monthCalls = callsTo("/month").length;
    fireEvent.click(within(dialog).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(callsTo("/month").length).toBeGreaterThan(monthCalls));
    // 발행 내역에 바로 보임(발행 응답의 docs)
    const panel = screen.getByRole("region", { name: "바로빌 발행 내역" });
    expect(within(panel).getAllByText(/발행 완료 · 국세청 전송 전/).length).toBeGreaterThan(0);
  });

  it("운영: 확인 창 운영 안내 · 발행 내역 상태·승인번호 · 발행 취소(확인 창) · 바로빌에서 보기 · 줄 칩 · 확인한 지 오래면 저절로 상태 확인", async () => {
    window.localStorage.setItem("doogo:tax-invoice-channel", "barobill");
    const liveDocs = [
      doc({ env: "live", mgtKey: "DG0001", recordId: "r-health" }),
      doc({ env: "live", mgtKey: "DG0002", kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", total: 90000, recordId: "r-green", ntsState: 4, ntsSendKey: "20261130-41000012-12345678", email: "green@example.com" }),
      doc({ env: "live", mgtKey: "DG0003", partnerKey: "s-x", partnerName: "실패상회", result: "failed", state: null, ntsState: null, code: -11204, message: "공급받는자 주소가 비었거나 잘못되었어요." })
    ];
    stubApi((url, method, body) => {
      if (url.pathname === `${BASE}/month`) return json(salesMonth);
      if (url.pathname === `${BASE}/barobill/docs`) return json(docsView("live", liveDocs, { needsCheck: true }));
      if (url.pathname === `${BASE}/barobill/check` && method === "POST") return json(docsView("live", liveDocs, { checkedAt: "2026-12-10T02:00:00.000Z" }));
      if (url.pathname === `${BASE}/barobill/preview` && method === "POST") return json(preview("live"));
      if (url.pathname === `${BASE}/barobill/cancel` && method === "POST") return json(docsView("live", liveDocs.map((row) => (row.mgtKey === body?.mgtKey ? { ...row, result: "cancelled", state: 5031 } : row)), { checkedAt: "2026-12-10T02:00:00.000Z" }));
      if (url.pathname === `${BASE}/barobill/doc-url` && method === "POST") return json({ url: "https://www.barobill.co.kr/popup?x=1", env: "live" });
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="sales" month="2026-11" />);
    const panel = await screen.findByRole("region", { name: "바로빌 발행 내역" });
    expect(within(panel).getByText("운영")).toBeTruthy();
    // 확인한 지 오래돼 화면을 열 때 한 번 저절로 상태 확인(운영은 확인 뒤 이 달을 다시 읽음)
    await waitFor(() => expect(callsTo("/barobill/check", "POST")).toHaveLength(1));
    await waitFor(() => expect(callsTo("/month").length).toBeGreaterThanOrEqual(2));
    expect(within(panel).getByText("발행 완료 · 국세청 전송 전")).toBeTruthy();
    expect(within(panel).getByText("국세청 전송 완료")).toBeTruthy();
    expect(within(panel).getByText("승인 20261130-41000012-12345678")).toBeTruthy();
    expect(within(panel).getByText("발행 실패")).toBeTruthy();
    expect(within(panel).getByText("공급받는자 주소가 비었거나 잘못되었어요.")).toBeTruthy();
    // 줄에도 바로빌 단계 칩(운영은 국세청 단계만 짧게 — 기록 칩이 '바로빌 발행')
    const groups = screen.getByRole("list", { name: "거래처별 세금계산서" });
    expect(within(groups).getByText("국세청 전송 완료")).toBeTruthy();
    expect(within(groups).getByText("국세청 전송 전")).toBeTruthy();
    // 국세청 전송 전 한 장만 발행 취소 버튼 · 실패한 것은 바로빌에서 보기 없음
    expect(within(panel).getAllByRole("button", { name: /발행 취소/ })).toHaveLength(1);
    expect(within(panel).getAllByRole("button", { name: /바로빌에서 보기/ })).toHaveLength(2);

    // 바로빌에서 보기: 누르는 순간 빈 창 → 받은 주소로
    const fakeWindow = { closed: false, opener: {}, document: { title: "", body: { textContent: "" } }, location: { href: "" }, close: vi.fn() };
    const openSpy = vi.fn(() => fakeWindow);
    vi.stubGlobal("open", openSpy);
    fireEvent.click(within(panel).getAllByRole("button", { name: /바로빌에서 보기/ })[0]!);
    await waitFor(() => expect(fakeWindow.location.href).toBe("https://www.barobill.co.kr/popup?x=1"));
    expect(openSpy).toHaveBeenCalledWith("about:blank", "_blank");
    expect(callsTo("/barobill/doc-url", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", mgtKey: "DG0001" });

    // 발행 취소: 확인 창 → 취소 → 내역·이 달 다시
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);
    const before = callsTo("/month").length;
    fireEvent.click(within(panel).getByRole("button", { name: /발행 취소/ }));
    await waitFor(() => expect(callsTo("/barobill/cancel", "POST")).toHaveLength(1));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("거래처에 취소 메일"));
    expect(callsTo("/barobill/cancel", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", mgtKey: "DG0001" });
    await waitFor(() => expect(within(panel).getByText("발행 취소")).toBeTruthy());
    await waitFor(() => expect(callsTo("/month").length).toBeGreaterThan(before));
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("발행 취소했어요"));

    // 운영 확인 창 안내
    fireEvent.click(within(groups).getAllByRole("button", { name: /^다시 발행$|^발행$/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("실제 세금계산서가 발행돼요");
    expect(within(dialog).getByText(/다음 영업일 오후 2시에 국세청으로 전송돼요/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /2장 바로빌로 발행/ })).toBeTruthy();
  });

  it("매입처 탭에는 바로빌이 없고 저장된 바로빌 선택은 클로브로 보임 · 바로빌 내역을 부르지 않음", async () => {
    window.localStorage.setItem("doogo:tax-invoice-channel", "barobill");
    stubApi((url) => {
      if (url.pathname === `${BASE}/month`) return json(purchaseMonth);
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="purchase" month="2026-11" />);
    const group = await screen.findByRole("radiogroup", { name: "발행 방법" });
    expect(within(group).queryByRole("radio", { name: /바로빌/ })).toBeNull();
    expect(within(group).getByRole("radio", { name: /클로브로 발행/ }).getAttribute("aria-checked")).toBe("true");
    expect(callsTo("/barobill/docs")).toHaveLength(0);
    expect(screen.queryByRole("region", { name: "바로빌 발행 내역" })).toBeNull();
  });
});
