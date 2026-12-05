// 세금계산서 메뉴(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 — 위에 매출처·매입처, 버튼을 누르면 발행, 기록이 보이고,
// 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에"): 탭 · 원클릭 발행(기록 + 홈택스 엑셀) · 발행 완료로 표시 · 발행 기록 기간·검색·상태 바꾸기.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { TaxInvoiceAdmin } from "@/pages/admin/TaxInvoiceAdmin";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: (data as { message?: string })?.message ?? "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

type Call = { url: URL; method: string; body: unknown };
const calls: Call[] = [];
function stubApi(handler: (url: URL, method: string, body: unknown) => Response | undefined) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    return handler(url, method, body) ?? json({ message: "없는 주소" }, 404);
  }));
}
const callsTo = (path: string, method = "GET") => calls.filter((call) => call.url.pathname === `/api${path}` && call.method === method);

const SETTINGS = { supplier: { businessNumber: "111-22-33333", branchNumber: "", companyName: "두고푸드", ceoName: "두대표", address: "서울", businessType: "도소매", businessItem: "농산물", email: "tax@doogo.test" }, receiptType: "01", vatIncluded: true, includeShipping: true, commissionVatIncluded: true };
const zero = { count: 0, issued: 0, prepared: 0, supply: 0, tax: 0, total: 0 };
const item = (partial: Record<string, unknown>) => ({ partnerKey: "k", businessNumber: "1234567890", ceoName: "김대표", email: null, supply: 0, tax: 0, total: 0, itemSummary: null, receiptType: "01", paid: null, status: null, changed: false, settlementIssued: false, recordId: null, issuedAt: null, ...partial });

function salesMonth(state: "fresh" | "prepared" | "issued") {
  const status = state === "fresh" ? null : state;
  const items = [
    item({ kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", businessNumber: "3334455556", ceoName: "이대표", supply: 30000, tax: 3000, total: 33000, itemSummary: "홍삼정", status, recordId: status ? "r-health" : null, issuedAt: state === "issued" ? "2026-12-05" : null }),
    item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 90000, total: 90000, itemSummary: "사과 5kg 외 1건", status, recordId: status ? "r-green" : null, issuedAt: state === "issued" ? "2026-12-05" : null })
  ];
  const kind = (total: number) => ({ count: 1, issued: state === "issued" ? 1 : 0, prepared: state === "prepared" ? 1 : 0, supply: total, tax: 0, total });
  return {
    ready: true, side: "sales", month: "2026-11", writeDate: "20261130", supplierProblems: [], lineCount: 4, items, orphans: [],
    skipped: [{ partnerName: "해변상점", kind: "taxable", total: 33000, reasons: ["대표자 성명"] }],
    totals: zero, byKind: { taxable: kind(33000), exempt: kind(90000) }, pending: state === "fresh" ? 2 : state === "prepared" ? 2 : 0,
    batches: state === "fresh" ? [] : [{ id: "11111111-2222-4333-8444-555555555555", createdAt: "2026-12-05T01:00:00.000Z", createdBy: "admin", files: [{ kind: "taxable", part: 1, parts: 1, count: 1 }, { kind: "exempt", part: 1, parts: 1, count: 1 }], count: 2, issued: state === "issued" ? 2 : 0 }]
  };
}

const purchaseMonth = {
  ready: true, side: "purchase", month: "2026-11", writeDate: "20261130", supplierProblems: [], lineCount: null,
  items: [item({ kind: "commission", partnerKey: "sup-spring", partnerName: "봄날농원", businessNumber: "2223344444", ceoName: "봄대표", supply: 8182, tax: 818, total: 9000, itemSummary: "판매대행·마케팅대행 수수료(11월분)", receiptType: "02", paid: false })],
  orphans: [], skipped: [], totals: zero, byKind: { commission: { count: 1, issued: 0, prepared: 0, supply: 8182, tax: 818, total: 9000 } }, pending: 1, batches: []
};

function historyList(params: URLSearchParams) {
  const records = [
    { id: "r-green", batchId: "b1", side: "sales", kind: "exempt", month: "2026-11", partnerKey: "s-green", partnerName: "그린마켓", businessNumber: "1234567890", ceoName: "김대표", email: null, writeDate: "20261130", receiptType: "01", supplyAmount: 90000, taxAmount: 0, totalAmount: 90000, itemSummary: null, status: "prepared", method: "hometax_file", issuedAt: null, approvalNumber: null, note: null, createdAt: "2026-12-05T01:00:00.000Z", createdBy: "admin", updatedAt: "2026-12-05T01:00:00.000Z", updatedBy: "admin" },
    { id: "r-spring", batchId: "b2", side: "purchase", kind: "commission", month: "2026-10", partnerKey: "sup-spring", partnerName: "봄날농원", businessNumber: "2223344444", ceoName: "봄대표", email: null, writeDate: "20261031", receiptType: "02", supplyAmount: 8182, taxAmount: 818, totalAmount: 9000, itemSummary: null, status: "issued", method: "hometax_file", issuedAt: "2026-11-03", approvalNumber: null, note: null, createdAt: "2026-11-03T01:00:00.000Z", createdBy: "admin", updatedAt: "2026-11-03T01:00:00.000Z", updatedBy: "admin" }
  ];
  const q = params.get("q") ?? "";
  const side = params.get("side");
  const items = records.filter((row) => (!side || row.side === side) && (!q || row.partnerName.includes(q)));
  const totals = { count: items.length, issued: items.filter((row) => row.status === "issued").length, prepared: items.filter((row) => row.status === "prepared").length, supply: items.reduce((sum, row) => sum + row.supplyAmount, 0), tax: items.reduce((sum, row) => sum + row.taxAmount, 0), total: items.reduce((sum, row) => sum + row.totalAmount, 0) };
  return {
    ready: true, from: params.get("from"), to: params.get("to"), page: 1, size: 20, total: items.length, totals, items,
    months: [
      { month: "2026-12", sales: { taxable: zero, exempt: zero }, purchase: { commission: zero } },
      { month: "2026-11", sales: { taxable: zero, exempt: { count: 1, issued: 0, prepared: 1, supply: 90000, tax: 0, total: 90000 } }, purchase: { commission: zero } },
      { month: "2026-10", sales: { taxable: zero, exempt: zero }, purchase: { commission: { count: 1, issued: 1, prepared: 0, supply: 8182, tax: 818, total: 9000 } } },
      { month: "2026-09", sales: { taxable: zero, exempt: zero }, purchase: { commission: zero } },
      { month: "2026-08", sales: { taxable: zero, exempt: zero }, purchase: { commission: zero } }
    ]
  };
}

function Location() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(entry = "/admin/taxInvoices") {
  return render(<MemoryRouter initialEntries={[entry]}><TaxInvoiceAdmin /><Location /></MemoryRouter>);
}

function standardApi(state: { sales: "fresh" | "prepared" | "issued" }) {
  stubApi((url, method, body) => {
    if (url.pathname === "/api/baljuora/admin/hometax/settings") return json({ settings: SETTINGS });
    if (url.pathname === "/api/baljuora/admin/sales/summary") return json({ sync: { at: "2026-12-05T00:00:00.000Z", jobId: "j1", start: "2026-10-01", end: "2026-12-05", complete: true, lines: 4, buyers: 3, error: null } });
    if (url.pathname === "/api/baljuora/admin/tax-invoices/month") return json(url.searchParams.get("side") === "purchase" ? purchaseMonth : salesMonth(state.sales));
    if (url.pathname === "/api/baljuora/admin/tax-invoices/issue" && method === "POST") {
      state.sales = "prepared";
      return json({ batch: { id: "11111111-2222-4333-8444-555555555555", side: (body as { side: string }).side, month: "2026-11", count: 2, kinds: { taxable: 1, exempt: 1, commission: 0 }, files: [{ kind: "taxable", part: 1, parts: 1, count: 1 }, { kind: "exempt", part: 1, parts: 1, count: 1 }] }, alreadyIssued: [], skipped: [] });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices/file") return new Response(new Blob(["xlsx"]), { status: 200, headers: { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`홈택스_${url.searchParams.get("kind")}.xlsx`)}` } });
    if (url.pathname === "/api/baljuora/admin/tax-invoices/status" && method === "POST") {
      if ((body as { status: string }).status === "issued") state.sales = "issued";
      return json({ updated: (body as { ids: string[] }).ids.length, issuedAt: "2026-12-05", warnings: [] });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices") return json(historyList(url.searchParams));
    return undefined;
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T03:00:00.000Z")); // 한국 12월 5일 낮 12시 — 매월 초 지난달(11월)을 발행
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:test", revokeObjectURL: () => undefined }));
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("세금계산서 메뉴", () => {
  it("매출처 탭: 지난달 거래처 목록 → 원클릭 발행(기록 + 엑셀 두 개) → 발행 완료로 표시", async () => {
    const state = { sales: "fresh" as "fresh" | "prepared" | "issued" };
    standardApi(state);
    renderPage();

    expect(screen.getByRole("heading", { name: "세금계산서" })).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.querySelector("strong")?.textContent)).toEqual(["매출처", "매입처"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");

    const panel = await screen.findByRole("region", { name: "2026년 11월 매출처 세금계산서·계산서" });
    expect(within(panel).getByText("2026년 11월 · 작성일자 2026.11.30")).toBeTruthy();
    const list = within(panel).getByRole("list", { name: "거래처별 세금계산서" });
    expect(within(list).getAllByRole("listitem").map((row) => row.querySelector("strong")?.textContent)).toEqual(["건강상회", "그린마켓"]);
    expect(within(list).getAllByText("아직 발행 전")).toHaveLength(2);
    expect(within(panel).getByText("정보가 모자라 뺀 거래처 1곳")).toBeTruthy();
    expect(within(panel).getByText("해변상점")).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: /2026년 11월 세금계산서 발행 \(2건\)/ }));
    await waitFor(() => expect(within(panel).getByRole("button", { name: /발행 완료로 표시 \(2건\)/ })).toBeTruthy());
    expect(callsTo("/baljuora/admin/tax-invoices/issue", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11" });
    // 발행 칸은 다시 그리지 않고(깜빡임 없음) 한 번만 다시 읽고, 아래 발행 기록도 다시 읽음
    expect(callsTo("/baljuora/admin/tax-invoices/month")).toHaveLength(2);
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices")).toHaveLength(2));
    expect(callsTo("/baljuora/admin/tax-invoices/file").map((call) => `${call.url.searchParams.get("kind")}:${call.url.searchParams.get("part")}`)).toEqual(["taxable:1", "exempt:1"]);
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("2026년 11월 세금계산서 2건을 기록하고 홈택스 엑셀을 내려받아요"));
    expect(within(panel).getAllByText("홈택스 올리기 전")).toHaveLength(2);
    expect(within(panel).getByRole("button", { name: /세금계산서\(과세\) · 1건/ })).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: /발행 완료로 표시 \(2건\)/ }));
    await waitFor(() => expect(within(panel).getByRole("button", { name: /2026년 11월 모두 발행 완료/ })).toBeTruthy());
    expect(callsTo("/baljuora/admin/tax-invoices/status", "POST")[0]!.body).toEqual({ ids: ["r-health", "r-green"], status: "issued" });
    expect(within(panel).getAllByText("발행 완료 · 12.05")).toHaveLength(2);
    expect((within(panel).getByRole("button", { name: /모두 발행 완료/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("매입처 탭: 판매 수수료 세금계산서 · 입금 전이면 청구 · 주소에 탭이 남음", async () => {
    standardApi({ sales: "fresh" });
    renderPage();
    await screen.findByRole("region", { name: /매출처 세금계산서·계산서/ });

    fireEvent.click(screen.getByRole("tab", { name: /매입처/ }));
    expect(screen.getByTestId("location").textContent).toBe("?tab=purchase");
    const panel = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서" });
    expect(within(panel).getByText("봄날농원")).toBeTruthy();
    expect(within(panel).getByText("입금 전 · 청구")).toBeTruthy();
    expect(within(panel).getByText("9,000원")).toBeTruthy();
    expect(callsTo("/baljuora/admin/tax-invoices/month").at(-1)!.url.searchParams.get("side")).toBe("purchase");
    // 매입처 탭에서는 판매 불러오기 칸을 보이지 않고, 발행 기록도 매입처만
    expect(screen.queryByText("발주오라에서 판매·매출처 불러오기")).toBeNull();
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices").at(-1)!.url.searchParams.get("side")).toBe("purchase"));
  });

  it("발행 기록: 몇 월 ~ 몇 월 · 달마다 합계 · 검색 · 기간 바로 고르기 · 고른 줄 상태 바꾸기", async () => {
    standardApi({ sales: "prepared" });
    renderPage();
    const history = await screen.findByRole("region", { name: "세금계산서 발행 기록" });
    await within(history).findByText("2026년 1월 ~ 2026년 12월");
    // 매출처 탭에서 열면 매출처만
    const first = callsTo("/baljuora/admin/tax-invoices")[0]!.url.searchParams;
    expect([first.get("from"), first.get("to"), first.get("side"), first.get("page"), first.get("size")]).toEqual(["2026-01", "2026-12", "sales", "1", "20"]);

    // 구분을 '매출처 + 매입처'로 → 두 줄
    fireEvent.change(within(history).getByRole("combobox", { name: "구분" }), { target: { value: "all" } });
    await waitFor(() => expect(within(history).getAllByRole("row").filter((row) => row.closest("tbody"))).toHaveLength(2));
    const months = within(history).getByRole("table", { name: "달마다 발행 합계" });
    expect(within(months).getByText("1건 · 90,000원")).toBeTruthy();
    expect(within(months).getByText("모두 발행 완료")).toBeTruthy();
    // 첫 기록(10월)보다 앞선 빈 달은 접고 한 줄 안내, 그 뒤 빈 달(12월)은 '발행 기록 없음' 한 줄
    expect(within(months).getAllByRole("row").map((row) => row.querySelector(".tix-month-label")?.textContent).filter(Boolean)).toEqual(["2026년 12월", "2026년 11월", "2026년 10월"]);
    expect(within(months).getByText("발행 기록 없음")).toBeTruthy();
    expect(within(history).getByText("2026년 8월 ~ 2026년 9월은 발행 기록이 없어요.")).toBeTruthy();
    expect(within(history).getByText("합계 99,000원")).toBeTruthy();

    // 기간 바로 고르기
    fireEvent.click(within(history).getByRole("button", { name: "최근 3개월" }));
    await waitFor(() => {
      const params = callsTo("/baljuora/admin/tax-invoices").at(-1)!.url.searchParams;
      expect([params.get("from"), params.get("to")]).toEqual(["2026-10", "2026-12"]);
    });
    expect(within(history).getByRole("button", { name: "최근 3개월" }).className).toContain("is-on");

    // 검색(0.3초 뒤)
    fireEvent.change(within(history).getByRole("searchbox", { name: "검색" }), { target: { value: "봄날" } });
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices").at(-1)!.url.searchParams.get("q")).toBe("봄날"), { timeout: 2000 });
    await waitFor(() => expect(within(history).getAllByRole("row").filter((row) => row.closest("tbody"))).toHaveLength(1));

    // 고른 줄 → 발행 전으로
    fireEvent.click(within(history).getByRole("checkbox", { name: "봄날농원 고르기" }));
    const bar = within(history).getByRole("toolbar", { name: "고른 기록 바꾸기" });
    expect(within(bar).getByText("1건 고름")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "발행 전으로" }));
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/status", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/status", "POST")[0]!.body).toEqual({ ids: ["r-spring"], status: "prepared" });
    expect(toastMock.success).toHaveBeenCalledWith("1건을 '홈택스 올리기 전'으로 바꿨어요.");
    // 바꾼 뒤에는 고른 것이 풀림
    await waitFor(() => expect(within(history).queryByRole("toolbar")).toBeNull());

    // 취소는 확인 창에서 '아니오'면 그대로
    fireEvent.click(within(history).getByRole("checkbox", { name: "봄날농원 고르기" }));
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    fireEvent.click(within(within(history).getByRole("toolbar")).getByRole("button", { name: "취소" }));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("홈택스에서 수정(마이너스) 발행"));
    expect(callsTo("/baljuora/admin/tax-invoices/status", "POST")).toHaveLength(1);
  });

  it("044 표가 없으면(운영 배포 전) 금액만 보이고 발행 버튼은 막힘 · 공급자 정보가 없으면 먼저 채우라고", async () => {
    stubApi((url) => {
      if (url.pathname === "/api/baljuora/admin/hometax/settings") return json({ settings: { ...SETTINGS, supplier: { ...SETTINGS.supplier, businessNumber: "", ceoName: "" } } });
      if (url.pathname === "/api/baljuora/admin/sales/summary") return json({ sync: null });
      if (url.pathname === "/api/baljuora/admin/tax-invoices/month") return json({ ...salesMonth("fresh"), ready: false, supplierProblems: ["사업자등록번호", "대표자 성명"] });
      if (url.pathname === "/api/baljuora/admin/tax-invoices") return json({ ...historyList(url.searchParams), ready: false, items: [], total: 0, totals: zero });
      return undefined;
    });
    renderPage();
    const panel = await screen.findByRole("region", { name: /매출처 세금계산서·계산서/ });
    expect(within(panel).getByText(/운영 배포 뒤/)).toBeTruthy();
    expect(within(panel).getByText(/공급자\(두고푸드\) 정보를 먼저 채워 주세요: 사업자등록번호, 대표자 성명/)).toBeTruthy();
    expect((within(panel).getByRole("button", { name: /세금계산서 발행 \(2건\)/ }) as HTMLButtonElement).disabled).toBe(true);
    // 공급자 정보 칸은 처음부터 펼쳐짐
    expect(await screen.findByText("먼저 채워 주세요: 사업자등록번호, 대표자 성명")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /사업자등록번호/ })).toBeTruthy();
    const history = screen.getByRole("region", { name: "세금계산서 발행 기록" });
    expect(await within(history).findByText("발행 기록은 운영 배포 뒤부터 쌓여요(새 표 migration 044).")).toBeTruthy();
  });
});
