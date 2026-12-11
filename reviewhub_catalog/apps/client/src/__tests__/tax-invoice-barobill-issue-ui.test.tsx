// 세금계산서 메뉴 '바로빌로 발행'(2026-12-10 바로빌 2단계 · 같은 날 "클로브 삭제 — 바로빌 하나만" · 기간 발행 · 매입처): 확인 창(시험/운영 안내 · 메일 보낼 곳 ·
// 못 보내는 까닭) → 발행(남은 것 이어서) → 결과(발행 파랑 · 실패 빨강) → 가산세가 있어도 발급 · 바로빌 발행 내역(상태·승인번호·발행 취소·바로빌에서 보기) ·
// 매입처 판매 수수료 · 이번 달(진행 중) 기간 끝날 고르기.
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
    const { container, rerender } = render(<TaxInvoiceIssuePanel side="sales" month="2026-11" />);
    // 발행 방법 고르기 없이 바로빌 하나 · 시험/운영 표시(발행 내역 응답의 env) · 발행 내역 칸은 '발행 완료' 보기에
    await screen.findByRole("region", { name: "2026년 11월 매출처 세금계산서·계산서" });
    const line = container.querySelector(".tix-barobill-line") as HTMLElement;
    await waitFor(() => expect(within(line).getByText("시험")).toBeTruthy());
    expect(screen.queryByRole("region", { name: "바로빌 발행 내역" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(within(line).getByText(/국세청으로 가지 않고, 메일은 '시험 발행 받는 메일'로 가요/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "2026년 11월 발행 전 2건 모두 바로빌로 발행" }));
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
    // '발행 완료' 보기의 발행 내역에 바로 보임(발행 응답의 docs — 같은 칸 그대로 보기만 바꿈)
    rerender(<TaxInvoiceIssuePanel side="sales" month="2026-11" mode="done" />);
    const panel = await screen.findByRole("region", { name: "바로빌 발행 내역" });
    expect(within(panel).getAllByText(/발행 완료 · 국세청 전송 전/).length).toBeGreaterThan(0);
  });

  it("운영: 확인 창 운영 안내 · 발행 내역 상태·승인번호 · 발행 취소(확인 창) · 바로빌에서 보기 · 줄 칩 · 확인한 지 오래면 저절로 상태 확인", async () => {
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
    const { unmount } = render(<TaxInvoiceIssuePanel side="sales" month="2026-11" mode="done" />);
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
    // 국세청 전송 전 한 장만 발행 취소 버튼 · 전송 완료는 수정 발급 · 실패한 것은 바로빌에서 보기 없음
    expect(within(panel).getAllByRole("button", { name: /발행 취소/ })).toHaveLength(1);
    expect(within(panel).getAllByRole("button", { name: /수정 발급/ })).toHaveLength(1);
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

    // '발행할 것' 보기 줄에도 바로빌 단계 칩(운영은 국세청 단계만 짧게 — 기록 칩이 '바로빌 발행') · 운영 확인 창 안내
    unmount();
    render(<TaxInvoiceIssuePanel side="sales" month="2026-11" />);
    const groups = await screen.findByRole("list", { name: "거래처별 세금계산서" });
    await waitFor(() => expect(within(groups).getByText("국세청 전송 완료")).toBeTruthy());
    expect(within(groups).getByText("국세청 전송 전")).toBeTruthy();
    fireEvent.click(within(groups).getAllByRole("button", { name: /^다시 발행$|^발행$/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("실제 세금계산서가 발행돼요");
    // 국세청 전송은 바로빌 '국세청 전송설정'대로(2026-12-11 두고 계정은 발급 즉시 전송 — 고정 '다음 영업일 오후 2시' 문구 없앰)
    expect(within(dialog).getByText(/국세청에는 '바로빌 연결' 칸의/)).toBeTruthy();
    expect(within(dialog).getByText(/국세청에 전송되기 전에만/)).toBeTruthy();
    expect(within(dialog).queryByText(/다음 영업일 오후 2시에 국세청으로 전송돼요/)).toBeNull();
    expect(within(dialog).getByRole("button", { name: /2장 바로빌로 발행/ })).toBeTruthy();
  });

  it("매입처: 판매 수수료 '발행' → 확인 창(공급사 메일 · 청구 · 기간 칸 없음) · 매입처 바로빌 발행 내역", async () => {
    stubApi((url, method, body) => {
      if (url.pathname === `${BASE}/month`) return json(purchaseMonth);
      if (url.pathname === `${BASE}/barobill/docs`) return json({ ...docsView("test", []), side: "purchase" });
      if (url.pathname === `${BASE}/barobill/preview` && method === "POST") {
        return json({ env: "live", side: "purchase", month: "2026-11", writeDate: "20261130", supplierProblems: [], notReady: null, notFound: 0, missing: [], issuable: 1, testEmail: null, inProgress: false, limitDate: null,
          items: [previewItem({ kind: "commission", partnerKey: "sup-spring", partnerName: "봄날농원", businessNumber: "2223344444", supply: 8182, tax: 818, total: 9000, receiptType: "02", itemSummary: "판매대행·마케팅대행 수수료(11월분)", buyerEmail: "spring@example.com", sendTo: "spring@example.com", warnings: ["아직 수수료를 입금받지 않아 청구(02)로 나가요."] })] });
      }
      void body;
      return undefined;
    });
    const { unmount } = render(<TaxInvoiceIssuePanel side="purchase" month="2026-11" mode="done" />);
    const donePanel = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서 — 발행 완료" });
    expect(await within(donePanel).findByRole("region", { name: "바로빌 발행 내역" })).toBeTruthy();
    expect(callsTo("/barobill/docs").at(-1)!.url.searchParams.get("side")).toBe("purchase");
    unmount();
    render(<TaxInvoiceIssuePanel side="purchase" month="2026-11" />);
    const panel = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서" });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(within(panel).getByText("입금 전 · 청구")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "발행" }));
    const dialog = await screen.findByRole("dialog", { name: "2026년 11월 판매 수수료 세금계산서 바로빌 발행" });
    await within(dialog).findByText("실제 세금계산서가 발행돼요");
    expect(callsTo("/barobill/preview", "POST")[0]!.body).toEqual({ side: "purchase", month: "2026-11", targets: [{ kind: "commission", partnerKey: "sup-spring" }] });
    expect(within(dialog).getByText(/발행하면 바로 공급사 메일로 가고/)).toBeTruthy();
    expect(within(dialog).getByText(/메일 → spring@example.com/)).toBeTruthy();
    expect(within(dialog).getByText(/· 청구/)).toBeTruthy();
    expect(within(dialog).getByText("아직 수수료를 입금받지 않아 청구(02)로 나가요.")).toBeTruthy();
    // 매입처는 기간 끝날 칸 없음
    expect(within(dialog).queryByLabelText("세금계산서 기간 끝날")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "1장 바로빌로 발행" })).toBeTruthy();
  });

  it("이번 달(진행 중): 줄 '지금까지 발행' → 확인 창 기간 끝날(오늘까지) → 끝날을 앞당기면 다시 확인 · 이번에 낼 것이 없는 거래처는 까닭", async () => {
    const decemberMonth = {
      ...salesMonth, month: "2026-12", writeDate: "20261205", inProgress: true, today: "2026-12-05", limitDate: "2026-12-05",
      items: [
        item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 26000, total: 26000, itemSummary: "사과 5kg", range: { from: "2026-12-04", to: "2026-12-05" }, firstOpen: "2026-12-04",
          periods: [{ recordId: "r-dec-green", from: "2026-12-01", to: "2026-12-03", status: "issued", method: "barobill", supply: 38000, tax: 0, total: 38000, issuedAt: "2026-12-04", approvalNumber: null, currentTotal: 38000, changed: false }] }),
        item({ kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", businessNumber: "3334455556", supply: 30000, tax: 3000, total: 33000, range: { from: "2026-12-01", to: "2026-12-05" }, firstOpen: "2026-12-01", periods: [] })
      ]
    };
    stubApi((url, method, body) => {
      if (url.pathname === `${BASE}/month`) return json(decemberMonth);
      if (url.pathname === `${BASE}/barobill/docs`) return json({ ...docsView("test", []), month: "2026-12" });
      if (url.pathname === `${BASE}/barobill/preview` && method === "POST") {
        const target = (body?.targets as Array<{ kind: string; partnerKey: string; to?: string }>)[0]!;
        const to = target.to ?? "2026-12-05";
        if (to < "2026-12-04") {
          return json({ env: "test", side: "sales", month: "2026-12", writeDate: "20261205", supplierProblems: [], notReady: null, notFound: 1, issuable: 0, testEmail: "me@doogo.test", inProgress: true, limitDate: "2026-12-05", items: [],
            missing: [{ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", reason: "12월 1일 ~ 12월 3일까지는 이미 발행했어요 — 끝날을 12월 4일 뒤로 골라 주세요." }] });
        }
        return json({ env: "test", side: "sales", month: "2026-12", writeDate: "20261205", supplierProblems: [], notReady: null, notFound: 0, missing: [], issuable: 1, testEmail: "me@doogo.test", inProgress: true, limitDate: "2026-12-05",
          items: [previewItem({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", businessNumber: "1234567890", supply: to === "2026-12-04" ? 13000 : 26000, tax: 0, total: to === "2026-12-04" ? 13000 : 26000, writeDate: to.replace(/-/g, ""), range: { from: "2026-12-04", to }, sendTo: "me@doogo.test" })] });
      }
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="sales" month="2026-12" />);
    const panel = await screen.findByRole("region", { name: "2026년 12월 매출처 세금계산서·계산서" });
    expect(within(panel).getByText("2026년 12월 · 진행 중 · 12월 1일 ~ 12월 5일")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: /모두 바로빌로 발행/ })).toBeNull();
    const green = within(panel).getByRole("button", { name: "그린마켓 자세히 보기" }).closest(".tix-group") as HTMLElement;
    expect(within(green).getByText(/12월 4일 ~ 12월 5일 \(오늘까지\)/)).toBeTruthy();
    expect(green.querySelector(".tix-period-hint")?.textContent).toContain("앞서 발행: 12월 1일 ~ 12월 3일");

    fireEvent.click(within(green).getByRole("button", { name: "지금까지 발행" }));
    const dialog = await screen.findByRole("dialog", { name: "2026년 12월 세금계산서 시험 발행" });
    await within(dialog).findByText(/12월 4일 ~ 12월 5일/);
    expect(callsTo("/barobill/preview", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-12", targets: [{ kind: "exempt", partnerKey: "s-green" }] });
    const end = within(dialog).getByLabelText("세금계산서 기간 끝날") as HTMLInputElement;
    expect(end.value).toBe("2026-12-05");
    expect(end.max).toBe("2026-12-05");
    expect(within(dialog).getByText(/이번 달은 진행 중이라/)).toBeTruthy();
    expect(within(dialog).getByText(/작성일자 2026.12.05/)).toBeTruthy();

    // 끝날을 4일로 → 다시 확인(to 4일) → 13,000원 · 작성일자 4일
    fireEvent.change(end, { target: { value: "2026-12-04" } });
    await waitFor(() => expect(callsTo("/barobill/preview", "POST")).toHaveLength(2));
    expect(callsTo("/barobill/preview", "POST")[1]!.body).toEqual({ side: "sales", month: "2026-12", targets: [{ kind: "exempt", partnerKey: "s-green", to: "2026-12-04" }] });
    await within(dialog).findByText(/작성일자 2026.12.04/);
    // 이미 낸 날(3일) 앞이면 낼 것이 없다는 까닭
    fireEvent.change(within(dialog).getByLabelText("세금계산서 기간 끝날"), { target: { value: "2026-12-02" } });
    const missing = await within(dialog).findByRole("list", { name: "이번에 낼 것이 없는 세금계산서" });
    expect(within(missing).getByText(/12월 1일 ~ 12월 3일까지는 이미 발행했어요/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "시험 서버로 0장 발행" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// ─── 2026-12-11 "국세청 전송 전이면 여기서 바로 취소 · 국세청에 간 뒤에는 수정 계산서 발급" ───
describe("발행 완료 줄: 발행 취소(국세청 전송 전) · 수정세금계산서(전송 뒤)", () => {
  const NTS = "202612104100001212345678";
  const issuedPeriod = (recordId: string, total: number, currentTotal: number, supply: number, tax: number) => ({ recordId, from: "2026-11-01", to: "2026-11-30", status: "issued", method: "barobill", supply, tax, total, issuedAt: "2026-12-10", approvalNumber: null, currentTotal, changed: currentTotal !== total });
  const doneMonth = {
    ...salesMonth,
    items: [
      item({ kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", businessNumber: "3334455556", ceoName: "이대표", supply: 30000, tax: 3000, total: 33000, itemSummary: "홍삼정", status: "issued", method: "barobill", recordId: "r-health", issuedAt: "2026-12-10", approvalNumber: NTS, periods: [issuedPeriod("r-health", 33000, 22000, 30000, 3000)] }),
      item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 90000, total: 90000, itemSummary: "사과 5kg 외 1건", status: "issued", method: "barobill", recordId: "r-green", issuedAt: "2026-12-10", periods: [issuedPeriod("r-green", 90000, 90000, 90000, 0)] })
    ],
    pending: 0
  };
  const healthDoc = doc({ env: "live", mgtKey: "DGHEALTH0001", recordId: "r-health", ntsState: 4, ntsSendKey: NTS });
  const greenDoc = doc({ env: "live", mgtKey: "DGGREEN0001", kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", businessNumber: "1234567890", recordId: "r-green", supply: 90000, tax: 0, total: 90000, email: "green@example.com" });
  const modDoc = doc({ env: "live", mgtKey: "DM01HEALTH0001", recordId: null, supply: -10000, tax: -1000, total: -11000, writeDate: "20261211", modify: { code: "2", part: "delta", originalMgtKey: "DGHEALTH0001", originalNtsSendKey: NTS, recordId: "r-health", batchId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } });

  function modifyPreview(code: string, amount: number | null) {
    const value = amount ?? -11000;
    const lines = code === "1"
      ? [{ part: "cancel", writeDate: "20261130", supply: -30000, tax: -3000, total: -33000, itemCount: 1, itemSummary: "홍삼정", buyerName: "건강상회", businessNumber: "3334455556" }, { part: "correct", writeDate: "20261130", supply: 20000, tax: 2000, total: 22000, itemCount: 1, itemSummary: "홍삼정", buyerName: "건강상회", businessNumber: "3334455556" }]
      : [{ part: "delta", writeDate: "20261211", supply: Math.round(value / 1.1), tax: value - Math.round(value / 1.1), total: value, itemCount: 1, itemSummary: "공급가액 감소분(11.30 발행분)", buyerName: "건강상회", businessNumber: "3334455556" }];
    return { env: "live", side: "sales", month: "2026-11", code, original: { mgtKey: "DGHEALTH0001", kind: "taxable", partnerName: "건강상회", businessNumber: "3334455556", writeDate: "20261130", receiptType: "01", supply: 30000, tax: 3000, total: 33000, ntsSendKey: NTS }, net: { supply: 30000, tax: 3000, total: 33000 }, current: { supply: 20000, tax: 2000, total: 22000 }, lines, sendTo: null, blocked: null, warnings: ["거래처 메일 주소가 없어 수정세금계산서 메일은 가지 않아요(국세청에는 전송돼요)."], defaults: { amount: -11000, writeDate: "2026-12-11" }, minDate: "2026-11-30", maxDate: "2026-12-11" };
  }

  it("국세청 전송 전 줄 '발행 취소' → 확인 → 취소 → 이 달 다시 읽음 · 바로빌로 낸 줄은 '되돌리기' 대신 · 거절되면(이미 전송) 내역을 다시 읽어 '수정 발급'", async () => {
    // 거절되면 국세청 전송 키가 생긴 한 장으로 바뀜(ntsSendKey null → 문자열)
    let green: Omit<typeof greenDoc, "ntsSendKey"> & { ntsSendKey: string | null } = { ...greenDoc };
    let refuse = false;
    stubApi((url, method, body) => {
      if (url.pathname === `${BASE}/month`) return json(doneMonth);
      if (url.pathname === `${BASE}/barobill/docs`) return json(docsView("live", [healthDoc, green]));
      if (url.pathname === `${BASE}/barobill/cancel` && method === "POST") {
        if (refuse) {
          green = { ...green, ntsState: 4, ntsSendKey: "202612104100001299990000" };
          return json({ message: "국세청으로 이미 전송했거나 전송 중이라 취소할 수 없어요. 고치려면 이 세금계산서의 '수정 발급'으로 수정세금계산서를 내 주세요." }, 409);
        }
        return json(docsView("live", [healthDoc, { ...green, result: "cancelled", state: 5031 }]));
      }
      void body;
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="sales" month="2026-11" mode="done" />);
    const list = await screen.findByRole("list", { name: "발행 완료한 세금계산서" });
    const cancel = await within(list).findByRole("button", { name: "그린마켓 계산서(면세) 발행 취소" });
    // 바로빌로 낸 줄은 DB센터 표시만 바꾸는 '되돌리기' 대신 바로빌 동작
    expect(within(list).queryByRole("button", { name: /발행 완료 되돌리기/ })).toBeNull();
    expect(within(list).getByRole("button", { name: "건강상회 세금계산서(과세) 수정세금계산서 발급" })).toBeTruthy();

    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    fireEvent.click(cancel);
    expect(String((confirmSpy.mock.calls[0] as unknown[])[0])).toContain("국세청으로 보내기 전이라 취소할 수 있어요");
    expect(callsTo("/barobill/cancel", "POST")).toHaveLength(0);
    confirmSpy.mockReturnValue(true);
    await waitFor(() => expect((cancel as HTMLButtonElement).disabled).toBe(false));
    const before = callsTo("/month").length;
    fireEvent.click(cancel);
    await waitFor(() => expect(callsTo("/barobill/cancel", "POST")).toHaveLength(1));
    expect(callsTo("/barobill/cancel", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", mgtKey: "DGGREEN0001" });
    await waitFor(() => expect(callsTo("/month").length).toBeGreaterThan(before));
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("발행 취소했어요"));

    // 이미 국세청으로 갔으면 거절 → 내역을 다시 읽어 그 줄에 '수정 발급'
    cleanup();
    green = { ...greenDoc };
    refuse = true;
    render(<TaxInvoiceIssuePanel side="sales" month="2026-11" mode="done" />);
    const list2 = await screen.findByRole("list", { name: "발행 완료한 세금계산서" });
    const docsBefore = callsTo("/barobill/docs").length;
    fireEvent.click(await within(list2).findByRole("button", { name: "그린마켓 계산서(면세) 발행 취소" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining("수정 발급")));
    await waitFor(() => expect(callsTo("/barobill/docs").length).toBeGreaterThan(docsBefore));
    expect(await within(list2).findByRole("button", { name: "그린마켓 계산서(면세) 수정세금계산서 발급" })).toBeTruthy();
  });

  it("이번 달 기간 발행(12.1~12.10)을 바로빌로 냈으면 기간 줄에 '발행 취소' · 줄 '되돌리기'는 숨김(씽포유) — 발행 내역을 읽기 전에도 · 홈택스로 표시한 줄은 되돌리기 그대로", async () => {
    const decPeriod = (recordId: string, method: string, to: string, total: number) => ({ recordId, from: "2026-12-01", to, status: "issued", method, supply: total, tax: 0, total, issuedAt: "2026-12-11", approvalNumber: null, currentTotal: total, changed: false });
    const decMonth = {
      ...salesMonth, month: "2026-12", writeDate: "20261210", pending: 0,
      items: [
        item({ kind: "taxable", partnerKey: "s-sing", partnerName: "씽포유", businessNumber: "4622401391", ceoName: "김인상", supply: 3182, tax: 318, total: 3500, itemSummary: "배송비", status: "issued", method: "barobill", recordId: "r-sing", issuedAt: "2026-12-11", periods: [{ ...decPeriod("r-sing", "barobill", "2026-12-10", 3500), supply: 3182, tax: 318 }] }),
        item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 90000, total: 90000, status: "issued", method: "hometax_file", recordId: "r-green12", issuedAt: "2026-12-06", periods: [decPeriod("r-green12", "hometax_file", "2026-12-05", 90000)] })
      ]
    };
    const singDoc = doc({ env: "live", month: "2026-12", mgtKey: "DGSING0001", partnerKey: "s-sing#p:2026-12-01~2026-12-10", partnerName: "씽포유", businessNumber: "4622401391", recordId: "r-sing", supply: 3182, tax: 318, total: 3500, writeDate: "20261210", email: null });
    let releaseDocs: () => void = () => {};
    const docsGate = new Promise<void>((resolve) => { releaseDocs = resolve; });
    stubApi((url) => {
      if (url.pathname === `${BASE}/month`) return json(decMonth);
      // 바로빌 발행 내역은 늦게 옴 — 그 사이에도 바로빌로 낸 줄에 '되돌리기'가 보이지 않아야
      if (url.pathname === `${BASE}/barobill/docs`) return docsGate.then(() => json({ ...docsView("live", [singDoc]), month: "2026-12" })) as unknown as Response;
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="sales" month="2026-12" mode="done" />);
    const list = await screen.findByRole("list", { name: "발행 완료한 세금계산서" });
    const sing = (await within(list).findByRole("button", { name: "씽포유 자세히 보기" })).closest(".tix-group") as HTMLElement;
    const green = within(list).getByRole("button", { name: "그린마켓 자세히 보기" }).closest(".tix-group") as HTMLElement;
    expect(within(sing).queryByRole("button", { name: /되돌리기/ })).toBeNull();
    expect(within(green).getByRole("button", { name: "그린마켓 계산서(면세) 발행 완료 되돌리기" })).toBeTruthy();
    expect(within(green).getByRole("button", { name: /^그린마켓 12월 1일 ~ 12월 5일 발행 완료 되돌리기$/ })).toBeTruthy();

    releaseDocs();
    const cancel = await within(sing).findByRole("button", { name: /^씽포유 12월 1일 ~ 12월 10일 발행 취소$/ });
    expect(cancel.closest(".tix-periods")).toBeTruthy();
    expect(within(sing).queryByRole("button", { name: /되돌리기/ })).toBeNull();
    expect(within(sing).queryByRole("button", { name: /수정세금계산서 발급/ })).toBeNull();
  });

  it("'수정 발급' → 창: 사유 고르기 · 금액(지금 − 발행) · 작성일자 → 낼 장 확인 → 발행 → 줄 아래 수정분 · 판매가 바뀐 안내 사라짐 · 가산세면 같은 묶음으로 다시", async () => {
    let docs = [healthDoc, { ...greenDoc, ntsState: 4, ntsSendKey: "202612104100001299990000" }];
    let modifyRound = 0;
    stubApi((url, method, body) => {
      if (url.pathname === `${BASE}/month`) return json(doneMonth);
      if (url.pathname === `${BASE}/barobill/docs`) return json(docsView("live", docs));
      if (url.pathname === `${BASE}/barobill/modify/preview` && method === "POST") return json(modifyPreview(String(body?.code), typeof body?.amount === "number" ? body.amount : null));
      if (url.pathname === `${BASE}/barobill/modify` && method === "POST") {
        modifyRound += 1;
        if (modifyRound === 1) return json({ env: "live", batchId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", outcomes: [outcome({ kind: "taxable", partnerKey: "s-health", result: "failed", code: -26012, late: true, message: "발급 기한이 지나 가산세가 예상돼요." })], docs: docsView("live", docs) });
        docs = [...docs, modDoc];
        return json({ env: "live", batchId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", outcomes: [outcome({ kind: "taxable", partnerKey: "s-health", result: "issued", mgtKey: "DM01HEALTH0001", message: "수정세금계산서(공급가액 변동 · 늘거나 준 금액)를 발행했어요." })], docs: docsView("live", docs) });
      }
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="sales" month="2026-11" mode="done" />);
    const list = await screen.findByRole("list", { name: "발행 완료한 세금계산서" });
    const health = (await within(list).findByRole("button", { name: "건강상회 자세히 보기" })).closest(".tix-group") as HTMLElement;
    // 판매가 바뀜(발행 33,000 → 지금 22,000) 안내 + 그 자리 '수정 발급'
    await waitFor(() => expect(health.querySelector(".tix-period-warn")?.textContent).toContain("지금 22,000원 · 발행 33,000원 · 차이 −11,000원"));

    fireEvent.click(within(health).getByRole("button", { name: "건강상회 세금계산서(과세) 수정세금계산서 발급" }));
    const dialog = await screen.findByRole("dialog", { name: "건강상회 수정세금계산서" });
    await waitFor(() => expect(callsTo("/barobill/modify/preview", "POST")).toHaveLength(1));
    expect(callsTo("/barobill/modify/preview", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", mgtKey: "DGHEALTH0001", code: "2" });
    // 기본 = 공급가액 변동 · 금액은 지금 − 발행(−11,000) · 작성일자 오늘
    expect((within(dialog).getByRole("radio", { name: /공급가액 변동/ }) as HTMLInputElement).checked).toBe(true);
    await waitFor(() => expect((within(dialog).getByLabelText("늘거나 준 금액") as HTMLInputElement).value).toBe("-11000"));
    expect((within(dialog).getByLabelText("수정세금계산서 작성일자") as HTMLInputElement).value).toBe("2026-12-11");
    const lines = within(dialog).getByRole("list", { name: "낼 수정세금계산서" });
    expect(within(lines).getByText("늘거나 준 금액")).toBeTruthy();
    expect(within(lines).getByText("−11,000원")).toBeTruthy();
    expect(within(dialog).getByText(NTS)).toBeTruthy();

    // 착오·정정 = 2장(취소분 −33,000 · 올바른 것 22,000)
    fireEvent.click(within(dialog).getByRole("radio", { name: /기재사항 착오·정정/ }));
    await waitFor(() => expect(callsTo("/barobill/modify/preview", "POST").at(-1)!.body).toMatchObject({ code: "1" }));
    expect(await within(dialog).findByText("당초분 취소(−)")).toBeTruthy();
    expect(within(dialog).getByText("올바른 세금계산서(+)")).toBeTruthy();
    expect(within(dialog).queryByLabelText("늘거나 준 금액")).toBeNull();

    // 다시 공급가액 변동 · 금액을 고치면 그 금액으로 다시 확인
    fireEvent.click(within(dialog).getByRole("radio", { name: /공급가액 변동/ }));
    await waitFor(() => expect((within(dialog).getByLabelText("늘거나 준 금액") as HTMLInputElement).value).toBe("-11000"));
    fireEvent.change(within(dialog).getByLabelText("늘거나 준 금액"), { target: { value: "-5,500" } });
    await waitFor(() => expect(callsTo("/barobill/modify/preview", "POST").at(-1)!.body).toMatchObject({ code: "2", amount: -5500 }));
    fireEvent.change(within(dialog).getByLabelText("늘거나 준 금액"), { target: { value: "-11000" } });
    await waitFor(() => expect(callsTo("/barobill/modify/preview", "POST").at(-1)!.body).toMatchObject({ code: "2", amount: -11000 }));

    // 발행: 확인 창 → 가산세 → 같은 묶음으로 '가산세가 있어도 발급'
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);
    fireEvent.click(await within(dialog).findByRole("button", { name: "수정세금계산서 1장 발행" }));
    expect(String((confirmSpy.mock.calls[0] as unknown[])[0])).toContain("수정 사유: 공급가액 변동");
    await waitFor(() => expect(callsTo("/barobill/modify", "POST")).toHaveLength(1));
    expect(callsTo("/barobill/modify", "POST")[0]!.body).toMatchObject({ side: "sales", month: "2026-11", mgtKey: "DGHEALTH0001", code: "2", amount: -11000, writeDate: "2026-12-11", force: false, batchId: null });
    fireEvent.click(await within(dialog).findByRole("button", { name: /가산세가 있어도 발급/ }));
    await waitFor(() => expect(callsTo("/barobill/modify", "POST")).toHaveLength(2));
    expect(callsTo("/barobill/modify", "POST")[1]!.body).toMatchObject({ force: true, batchId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
    expect(await within(dialog).findByText(/수정세금계산서\(공급가액 변동 · 늘거나 준 금액\)를 발행했어요/)).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 줄 아래 수정분(−11,000원) · 발행 + 수정 = 지금 판매(22,000원)라 판매가 바뀐 안내는 사라짐
    const mods = await within(health).findByRole("list", { name: "수정세금계산서" });
    expect(within(mods).getByText("−11,000원")).toBeTruthy();
    expect(mods.textContent).toContain("공급가액 변동 · 늘거나 준 금액");
    expect(health.querySelector(".tix-period-warn")).toBeNull();
    // 발행 내역에도 '수정' 표시
    const panel = screen.getByRole("region", { name: "바로빌 발행 내역" });
    expect(within(panel).getByText("수정 · 공급가액 변동")).toBeTruthy();
  });

  // 2026-12-11 씽포유: 발행·국세청 전송 뒤 100% 환불 — 고칠 금액이 아니라 거래가 없어졌으니 '계약의 해제'로 안내하고 그 사유로 창을 엶
  it("100% 취소·환불: '판매가 모두 취소·환불됐어요(지금 0원)' · '수정 발급'은 계약의 해제로 열림 · 창에 '모두 취소·환불 · 차이 −33,000원' → 낸 뒤 안내 사라짐", async () => {
    const refundedMonth = { ...doneMonth, items: [{ ...doneMonth.items[0]!, periods: [issuedPeriod("r-health", 33000, 0, 30000, 3000)] }, doneMonth.items[1]!] };
    const cancelMod = doc({ env: "live", mgtKey: "DM01HEALTH0001", recordId: null, supply: -30000, tax: -3000, total: -33000, writeDate: "20261211", modify: { code: "4", part: "cancel", originalMgtKey: "DGHEALTH0001", originalNtsSendKey: NTS, recordId: "r-health", batchId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" } });
    let docs = [healthDoc, { ...greenDoc, ntsState: 4, ntsSendKey: "202612104100001299990000" }];
    const preview = (code: string) => ({
      ...modifyPreview(code, -33000),
      current: { supply: 0, tax: 0, total: 0 },
      defaults: { amount: -33000, writeDate: "2026-12-11" },
      lines: code === "4" ? [{ part: "cancel", writeDate: "20261211", supply: -30000, tax: -3000, total: -33000, itemCount: 1, itemSummary: "홍삼정", buyerName: "건강상회", businessNumber: "3334455556" }] : modifyPreview(code, -33000).lines,
      warnings: code === "4" ? [] : ["이 기간 판매가 모두 취소·환불돼 지금 판매는 0원이에요 — 거래가 취소된 것이면 '계약의 해제'(당초분 전액 −)가 맞아요."]
    });
    stubApi((url, method, body) => {
      if (url.pathname === `${BASE}/month`) return json(refundedMonth);
      if (url.pathname === `${BASE}/barobill/docs`) return json(docsView("live", docs));
      if (url.pathname === `${BASE}/barobill/modify/preview` && method === "POST") return json(preview(String(body?.code)));
      if (url.pathname === `${BASE}/barobill/modify` && method === "POST") {
        docs = [...docs, cancelMod];
        return json({ env: "live", batchId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", outcomes: [outcome({ kind: "taxable", partnerKey: "s-health", result: "issued", mgtKey: "DM01HEALTH0001", message: "수정세금계산서(계약의 해제 · 당초분 취소(−))를 발행했어요." })], docs: docsView("live", docs) });
      }
      return undefined;
    });
    render(<TaxInvoiceIssuePanel side="sales" month="2026-11" mode="done" />);
    const list = await screen.findByRole("list", { name: "발행 완료한 세금계산서" });
    const health = (await within(list).findByRole("button", { name: "건강상회 자세히 보기" })).closest(".tix-group") as HTMLElement;
    await waitFor(() => expect(health.querySelector(".tix-period-warn")?.textContent).toContain("판매가 모두 취소·환불됐어요(지금 0원 · 발행 33,000원)"));
    expect(health.querySelector(".tix-period-warn")?.textContent).toContain("'계약의 해제'(당초분 전액 −)");

    fireEvent.click(within(health).getByRole("button", { name: "건강상회 세금계산서(과세) 수정세금계산서 발급" }));
    const dialog = await screen.findByRole("dialog", { name: "건강상회 수정세금계산서" });
    await waitFor(() => expect(callsTo("/barobill/modify/preview", "POST")).toHaveLength(1));
    expect(callsTo("/barobill/modify/preview", "POST")[0]!.body).toMatchObject({ mgtKey: "DGHEALTH0001", code: "4" });
    expect((within(dialog).getByRole("radio", { name: /계약의 해제/ }) as HTMLInputElement).checked).toBe(true);
    expect(await within(dialog).findByText("모두 취소·환불 · 차이 −33,000원")).toBeTruthy();
    // 공급가액 변동을 고르면 기본 금액 −33,000원(예전에는 0원) + 계약의 해제 안내
    fireEvent.click(within(dialog).getByRole("radio", { name: /공급가액 변동/ }));
    await waitFor(() => expect((within(dialog).getByLabelText("늘거나 준 금액") as HTMLInputElement).value).toBe("-33000"));
    expect(await within(dialog).findByText(/거래가 취소된 것이면 '계약의 해제'/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: /계약의 해제/ }));
    await waitFor(() => expect(callsTo("/barobill/modify/preview", "POST").at(-1)!.body).toMatchObject({ code: "4" }));

    vi.stubGlobal("confirm", vi.fn(() => true));
    fireEvent.click(await within(dialog).findByRole("button", { name: "수정세금계산서 1장 발행" }));
    await waitFor(() => expect(callsTo("/barobill/modify", "POST")).toHaveLength(1));
    expect(callsTo("/barobill/modify", "POST")[0]!.body).toMatchObject({ mgtKey: "DGHEALTH0001", code: "4" });
    expect(await within(dialog).findByText(/계약의 해제 · 당초분 취소/)).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 발행 33,000 + 계약의 해제 −33,000 = 0원 = 지금 판매 → 안내 사라짐
    await within(health).findByRole("list", { name: "수정세금계산서" });
    expect(health.querySelector(".tix-period-warn")).toBeNull();
  });
});
