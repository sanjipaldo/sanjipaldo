// 세금계산서 화면 단순화(2026-12-24 관리자 요청 "레이아웃이 너무 복잡해서 딱 화면을 봤을 때 무엇을 어떻게 해야 할지 모르겠어 —
// 매출처는 우리 상품을 산 사람들이니 (주)두고홀딩스가 매출처에 세금계산서를 발행"): 맨 위 '할 일' 3단계 카드 · 바로 아래 발행 목록 ·
// 아래 '발행 전 준비 · 확인'(판매 불러오기 · 발주오라 비교(접힘) · 공급자 정보 · 바로빌 연결) · 접은 '발행 순서 자세히'.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { TaxInvoiceAdmin } from "@/pages/admin/TaxInvoiceAdmin";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

const zero = { count: 0, issued: 0, prepared: 0, supply: 0, tax: 0, total: 0 };
const item = (partial: Record<string, unknown>) => ({ partnerKey: "k", businessNumber: "1234567890", ceoName: "김대표", email: null, supply: 0, tax: 0, total: 0, itemSummary: null, receiptType: "01", paid: null, status: null, changed: false, settlementIssued: false, recordId: null, issuedAt: null, ...partial });

const decemberSales = {
  ready: true, side: "sales", month: "2026-12", writeDate: "20261224", supplierProblems: [], lineCount: 3, inProgress: true, today: "2026-12-24", limitDate: "2026-12-24", overseasLines: 0, overseasCategories: [],
  items: [
    item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 26000, total: 26000, itemSummary: "사과 5kg", range: { from: "2026-12-01", to: "2026-12-24" }, firstOpen: "2026-12-01", periods: [] }),
    item({ kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", supply: 30000, tax: 3000, total: 33000, itemSummary: "홍삼정", range: { from: "2026-12-01", to: "2026-12-24" }, firstOpen: "2026-12-01", periods: [] })
  ],
  orphans: [], skipped: [], totals: zero, byKind: { taxable: { ...zero, count: 1, total: 33000 }, exempt: { ...zero, count: 1, total: 26000 } }, pending: 2, batches: []
};

const purchaseMonth = {
  ready: true, side: "purchase", month: "2026-12", writeDate: "20261224", supplierProblems: [], lineCount: null, inProgress: true,
  items: [item({ kind: "commission", partnerKey: "sup-spring", partnerName: "봄날농원", supply: 8182, tax: 818, total: 9000, itemSummary: "판매대행·마케팅대행 수수료(12월분)", receiptType: "02", paid: false })],
  orphans: [], skipped: [], totals: zero, byKind: { commission: { count: 1, issued: 0, prepared: 0, supply: 8182, tax: 818, total: 9000 } }, pending: 1, batches: []
};

const checkView = (differs: number) => ({
  month: "2026-12", readAt: "2026-12-24T00:30:00.000Z", complete: true, error: null, fieldsOk: true, syncCovers: true,
  lastSync: { at: "2026-12-24T00:30:00.000Z", start: "2026-10-01", end: "2026-12-24", complete: true },
  rows: [],
  totals: { baljuora: 59000, ledger: 59000, invoice: 59000, voucher: 0, buyers: 2, same: 40, explained: 3, differs }
});

const barobillStatus = (ready: boolean) => ({
  env: "test", keyReady: true, corpNum: "1112233333", settings: { userId: "doogo_holdings", contactName: "", contactPhone: "", testEmail: "" }, problems: ready ? [] : ["두고홀딩스 바로빌 아이디를 넣어 주세요(세금계산서 발행·바로빌 화면 열기에 써요)."], checkedAt: "2026-12-24T01:05:00.000Z",
  connection: { ok: true, code: null, message: "연결 확인" }, balance: 45200,
  certificate: { ok: true, code: null, message: "인증서", expireDate: "2027-03-31" },
  ntsOption: { taxation: 1, taxationLateAllowed: false, exemption: 1, exemptionLateAllowed: false },
  accounts: [{ id: "doogo_holdings", name: "정산 담당" }],
  account: { ok: true, code: null, message: "아이디 확인", userId: "doogo_holdings", how: "exact" },
  ready
});

const goodsView = {
  month: "2026-12", rows: [], totals: { count: 4, amount: 400000, waiting: 2, reported: 1, confirmed: 1 }, open: { count: 3, amount: 300000, oldest: "2026-12-02", months: ["2026-12"] }
};

function stub(options: { supplier?: Partial<{ businessNumber: string; ceoName: string }>; differs?: number; barobillReady?: boolean } = {}) {
  const supplier = { businessNumber: "111-22-33333", branchNumber: "", companyName: "(주)두고홀딩스", ceoName: "두대표", address: "서울", businessType: "도소매", businessItem: "농산물", email: "tax@doogo.test", ...options.supplier };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost");
    const path = url.pathname;
    if (path === "/api/baljuora/admin/hometax/settings") return json({ settings: { supplier, receiptType: "01", vatIncluded: true, includeShipping: true, commissionVatIncluded: true } });
    if (path === "/api/baljuora/admin/sales/summary") return json({ sync: { at: "2026-12-24T00:30:00.000Z", jobId: "j1", start: "2026-10-01", end: "2026-12-24", complete: true, lines: 1182, buyers: 955, error: null } });
    if (path === "/api/baljuora/admin/tax-invoices/month") return json(url.searchParams.get("side") === "purchase" ? purchaseMonth : url.searchParams.get("month") === "2026-12" ? decemberSales : { ...decemberSales, month: url.searchParams.get("month"), items: [], pending: 0 });
    if (path === "/api/baljuora/admin/tax-invoices/barobill/docs") return json({ env: "test", side: url.searchParams.get("side"), month: url.searchParams.get("month"), docs: [], checkedAt: null, needsCheck: false });
    if (path === "/api/baljuora/admin/tax-invoices/barobill") return json(barobillStatus(options.barobillReady ?? true));
    if (path === "/api/baljuora/admin/tax-invoices/baljuora-check") return json(checkView(options.differs ?? 0));
    if (path === "/api/baljuora/admin/tax-invoices/goods") return json(goodsView);
    return json({ message: "없는 주소" }, 404);
  }));
}

function renderPage(entry = "/admin/taxInvoices") {
  return render(<MemoryRouter initialEntries={[entry]}><TaxInvoiceAdmin /></MemoryRouter>);
}

const stepItems = (card: HTMLElement) => Array.from(card.querySelectorAll<HTMLElement>(".tix-steps-list > li"));

const scrolled: string[] = [];
beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T03:00:00.000Z"));
  scrolled.length = 0;
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value(this: Element) { scrolled.push(this.id); } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("세금계산서 화면 — 할 일 3단계(2026-12-24)", () => {
  it("매출처: 우리 회사가 셀러에게 발행 · 3단계 상태 · 발행 목록이 바로 아래 · 준비 칸은 아래 · 발주오라 비교는 접힘 · 발행 순서는 접힘", async () => {
    stub();
    renderPage();

    const card = await screen.findByRole("region", { name: "2026년 12월 매출처 할 일" });
    expect(within(card).getByRole("heading", { name: "매출처 세금계산서, 이 순서로 하면 돼요" })).toBeTruthy();
    // 누가 누구에게: 공급자 정보의 상호(우리 회사) → 우리 상품을 산 셀러
    await waitFor(() => expect(card.textContent).toContain("(주)두고홀딩스(공급자)가 우리 상품을 산 셀러(매출처)에게"));
    const salesTab = screen.getByRole("tab", { name: /매출처/ });
    expect(salesTab.querySelector("small")?.textContent).toBe("셀러에게 발행 · (주)두고홀딩스 → 우리 상품을 산 셀러");

    await waitFor(() => expect(stepItems(card)[2]!.textContent).toContain("발행할 것 2건"));
    const [sync, check, issue] = stepItems(card);
    expect(sync!.className).toContain("is-ok");
    expect(sync!.textContent).toContain("판매를 최신으로 맞춰요");
    expect(sync!.textContent).toContain("마지막 불러오기");
    await waitFor(() => expect(check!.textContent).toContain("40곳 같음 · 3곳 까닭 확인"));
    expect(check!.className).toContain("is-ok");
    expect(issue!.className).toContain("is-todo");
    expect(within(issue!).getByRole("button", { name: "발행하러 가기" })).toBeTruthy();
    await waitFor(() => expect(card.querySelector(".tix-steps-prep")?.textContent).toContain("바로빌 연결 · 시험 준비 완료"));
    expect(card.querySelector(".tix-steps-prep")?.textContent).toContain("공급자 정보 · (주)두고홀딩스");
    expect(card.querySelector(".tix-steps-prep.is-blocked")).toBeNull();

    // 위에서 아래로: 할 일 → 발행 목록 → 준비 · 확인 → 발행 순서
    const panel = screen.getByRole("tabpanel");
    const prep = screen.getByRole("region", { name: "발행 전 준비 · 확인" });
    expect(card.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.compareDocumentPosition(prep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(prep).getByText("발주오라에서 판매·매출처 불러오기")).toBeTruthy();
    const checkRegion = within(prep).getByRole("region", { name: "발주오라 매출처 정산과 비교" });
    expect(checkRegion.className).toContain("is-folded");
    expect(checkRegion.querySelector(".tbc-totals")).toBeNull();

    // '비교 보기' → 그 칸으로 내려가고 펼침
    fireEvent.click(within(check!).getByRole("button", { name: /비교 보기/ }));
    expect(scrolled).toContain("tix-go-check");
    await waitFor(() => expect(checkRegion.className).not.toContain("is-folded"));
    expect(within(checkRegion).getByRole("button", { name: /접기/ }).getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(within(issue!).getByRole("button", { name: "발행하러 가기" }));
    expect(scrolled).toContain("tix-go-issue");

    const howto = screen.getByRole("button", { name: /발행 순서 자세히/ });
    expect(howto.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(howto);
    expect(howto.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/로 판매를 최신으로 맞춥니다/)).toBeTruthy();
  });

  it("발주오라와 다른 매출처가 있으면 2단계가 '확인 필요'이고 비교 칸이 처음부터 펼쳐져요", async () => {
    stub({ differs: 2 });
    renderPage();
    const card = await screen.findByRole("region", { name: "2026년 12월 매출처 할 일" });
    await waitFor(() => expect(stepItems(card)[1]!.className).toContain("is-warn"));
    expect(stepItems(card)[1]!.textContent).toContain("2곳 확인 필요");
    const checkRegion = screen.getByRole("region", { name: "발주오라 매출처 정산과 비교" });
    await waitFor(() => expect(checkRegion.className).not.toContain("is-folded"));
  });

  it("공급자 정보가 비면 3단계가 막히고 발행 준비 줄이 빨개져요 — '준비 칸 보기'는 준비 칸으로", async () => {
    stub({ supplier: { businessNumber: "", ceoName: "" } });
    renderPage();
    const card = await screen.findByRole("region", { name: "2026년 12월 매출처 할 일" });
    await waitFor(() => expect(stepItems(card)[2]!.textContent).toContain("공급자(우리 회사) 정보를 먼저 채워 주세요: 사업자등록번호, 대표자 성명"));
    expect(stepItems(card)[2]!.className).toContain("is-warn");
    expect(card.querySelector(".tix-steps-prep.is-blocked")).toBeTruthy();
    fireEvent.click(within(stepItems(card)[2]!).getByRole("button", { name: /준비 칸 보기/ }));
    expect(scrolled).toContain("tix-go-prep");
    // 공급자 정보 칸은 준비 칸 안에서 펼친 채
    const prep = screen.getByRole("region", { name: "발행 전 준비 · 확인" });
    expect(within(prep).getByRole("textbox", { name: /사업자등록번호/ })).toBeTruthy();
  });

  it("바로빌 연결이 안 됐으면 3단계가 '바로빌 연결을 먼저 확인'으로 막혀요", async () => {
    stub({ barobillReady: false });
    renderPage();
    const card = await screen.findByRole("region", { name: "2026년 12월 매출처 할 일" });
    await waitFor(() => expect(stepItems(card)[2]!.textContent).toContain("바로빌 연결을 먼저 확인해 주세요"));
    expect(card.querySelector(".tix-steps-prep")?.textContent).toContain("바로빌 연결 · 확인 필요");
  });

  it("매입처: 판매 수수료 확인 → 바로빌로 발행 → 공급사 물품 대금 받기(확인할 것 수)", async () => {
    stub();
    renderPage("/admin/taxInvoices?tab=purchase");
    const card = await screen.findByRole("region", { name: "2026년 12월 매입처 할 일" });
    expect(within(card).getByRole("heading", { name: "매입처 세금계산서, 이 순서로 하면 돼요" })).toBeTruthy();
    const [fee, issue, goods] = stepItems(card);
    expect(within(fee!).getByRole("link", { name: /공급사 정산 열기/ }).getAttribute("href")).toBe("/admin/settlements");
    await waitFor(() => expect(issue!.textContent).toContain("발행할 것 1건"));
    await waitFor(() => expect(goods!.textContent).toContain("확인할 것 3건 · 아직 안 옴 2 · 공급사 알림 1"));
    expect(goods!.className).toContain("is-todo");
    // 매입처는 판매 불러오기 · 발주오라 비교 칸이 없음
    const prep = screen.getByRole("region", { name: "발행 전 준비 · 확인" });
    expect(within(prep).queryByText("발주오라에서 판매·매출처 불러오기")).toBeNull();
    expect(within(prep).queryByRole("region", { name: "발주오라 매출처 정산과 비교" })).toBeNull();
    fireEvent.click(within(goods!).getByRole("button", { name: /확인하러 가기/ }));
    expect(scrolled).toContain("tix-go-goods");
  });

  it("발행 완료 보기에는 할 일 카드 · 준비 칸이 없어요", async () => {
    stub();
    renderPage("/admin/taxInvoices?view=done");
    await screen.findByRole("tabpanel");
    expect(screen.queryByRole("region", { name: "2026년 12월 매출처 할 일" })).toBeNull();
    expect(screen.queryByRole("region", { name: "발행 전 준비 · 확인" })).toBeNull();
  });
});
