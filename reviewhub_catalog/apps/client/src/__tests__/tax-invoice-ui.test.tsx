// 세금계산서 메뉴(2026-12-05 관리자 요청 "정산 메뉴 밑에 세금계산서 — 위에 매출처·매입처, 버튼을 누르면 발행, 기록이 보이고,
// 몇 월부터 몇 월까지 어떻게 발행했는지 한 방에"): 탭 · 발행(바로빌 확인 창) · 바로빌이 안 될 때 홈택스 엑셀 · 발행 완료로 표시 · 발행 기록 기간·검색·상태 바꾸기.
// 2026-12-10 "클로브는 전부 삭제 — 바로빌 하나만" · "12월(이번 달)도 동기화할 때마다 보이게" · 매입처 물품 대금 세금계산서 받기.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { TaxInvoiceAdmin } from "@/pages/admin/TaxInvoiceAdmin";
import { TaxInvoiceDetailModal } from "@/pages/admin/tax-invoice-detail";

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
    item({ kind: "taxable", partnerKey: "s-health", partnerName: "건강상회", businessNumber: "3334455556", ceoName: "이대표", supply: 30000, tax: 3000, total: 33000, itemSummary: "홍삼정", status, method: status ? "hometax_file" : null, recordId: status ? "r-health" : null, issuedAt: state === "issued" ? "2026-12-05" : null }),
    item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 90000, total: 90000, itemSummary: "사과 5kg 외 1건", status, method: status ? "hometax_file" : null, recordId: status ? "r-green" : null, issuedAt: state === "issued" ? "2026-12-05" : null })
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

// 이번 달(12월 · 진행 중): 오늘(12월 5일)까지 — 그린마켓은 1~3일을 바로빌로 냈고 4~5일이 남음
const decemberMonth = {
  ready: true, side: "sales", month: "2026-12", writeDate: "20261205", supplierProblems: [], lineCount: 3, inProgress: true, today: "2026-12-05", limitDate: "2026-12-05", overseasLines: 1, overseasCategories: ["🛒 해외직구"],
  items: [
    item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 26000, total: 26000, itemSummary: "사과 5kg", range: { from: "2026-12-04", to: "2026-12-05" }, firstOpen: "2026-12-04",
      periods: [{ recordId: "r-dec-green", from: "2026-12-01", to: "2026-12-03", status: "issued", method: "barobill", supply: 38000, tax: 0, total: 38000, issuedAt: "2026-12-04", approvalNumber: null, currentTotal: 38000, changed: false }] }),
    item({ kind: "exempt", partnerKey: "s-health", partnerName: "건강상회", businessNumber: "3334455556", ceoName: "이대표", supply: 33000, total: 33000, itemSummary: "홍삼정", overseas: 1, range: { from: "2026-12-01", to: "2026-12-05" }, firstOpen: "2026-12-01", periods: [] })
  ],
  orphans: [], skipped: [], totals: zero, byKind: { taxable: zero, exempt: { ...zero, count: 2, total: 59000 } }, pending: 2, batches: []
};

// 12월 그린마켓 1~3일 운영 발행(국세청 전송 완료) — 칩은 그 기간 줄에만(아직 발행 전인 4~5일 줄에는 붙지 않음)
const greenDecemberDoc = {
  mgtKey: "DG7B2E4C9A1D3F5E6A8B0C2D", attempt: 1, env: "live", side: "sales", kind: "exempt", month: "2026-12", partnerKey: "s-green", partnerName: "그린마켓", businessNumber: "1234567890",
  recordId: "r-dec-green", supply: 38000, tax: 0, total: 38000, writeDate: "20261203", receiptType: "01", email: null, createdAt: "2026-12-04T01:00:00.000Z", createdBy: "admin",
  result: "issued", code: 1, message: null, state: 3014, ntsState: 4, ntsSendKey: "20261203-41000012-55555555", ntsResult: null, ntsSendDT: null, ntsResultDT: null, issueDT: null, checkedAt: null, cancelledAt: null, cancelledBy: null
};
const barobillDocs = (side: string, month: string) => ({ env: "test", side, month, docs: side === "sales" && month === "2026-12" ? [greenDecemberDoc] : [], checkedAt: null, needsCheck: false });

function standardApi(state: { sales: "fresh" | "prepared" | "issued" }) {
  stubApi((url, method, body) => {
    if (url.pathname === "/api/baljuora/admin/hometax/settings") return json({ settings: SETTINGS });
    if (url.pathname === "/api/baljuora/admin/sales/summary") return json({ sync: { at: "2026-12-05T00:00:00.000Z", jobId: "j1", start: "2026-10-01", end: "2026-12-05", complete: true, lines: 4, buyers: 3, error: null } });
    if (url.pathname === "/api/baljuora/admin/tax-invoices/month") {
      if (url.searchParams.get("side") === "purchase") return json(purchaseMonth);
      return json(url.searchParams.get("month") === "2026-12" ? decemberMonth : salesMonth(state.sales));
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/docs") return json(barobillDocs(url.searchParams.get("side") ?? "sales", url.searchParams.get("month") ?? ""));
    if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/preview" && method === "POST") {
      const asked = (body as { targets: Array<{ kind: string; partnerKey: string }> }).targets;
      return json({ env: "test", side: "sales", month: (body as { month: string }).month, writeDate: "20261130", supplierProblems: [], notReady: null, notFound: 0, missing: [], issuable: asked.length, testEmail: "me@doogo.test", inProgress: false, limitDate: "2026-11-30",
        items: asked.map((target) => ({ kind: target.kind, partnerKey: target.partnerKey, partnerName: target.partnerKey, businessNumber: "1234567890", supply: 1000, tax: 0, total: 1000, writeDate: "20261130", receiptType: "01", itemCount: 1, itemSummary: null, sendTo: "me@doogo.test", buyerEmail: null, blocked: null, warnings: [], lastDoc: null, range: { from: "2026-11-01", to: "2026-11-30" }, note: null, overseas: 0 })) });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices/issue" && method === "POST") {
      state.sales = "prepared";
      return json({ batch: { id: "11111111-2222-4333-8444-555555555555", side: (body as { side: string }).side, month: "2026-11", count: 2, kinds: { taxable: 1, exempt: 1, commission: 0 }, totals: { ...zero, count: 2, total: 123000 }, files: [{ kind: "taxable", part: 1, parts: 1, count: 1 }, { kind: "exempt", part: 1, parts: 1, count: 1 }] }, alreadyIssued: [], notFound: 0, skipped: [] });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices/file") return new Response(new Blob(["xlsx"]), { status: 200, headers: { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`홈택스_${url.searchParams.get("kind")}.xlsx`)}` } });
    if (url.pathname === "/api/baljuora/admin/tax-invoices/status" && method === "POST") {
      const next = (body as { status: string }).status;
      if (next === "issued") state.sales = "issued";
      if (next === "prepared" && state.sales === "issued") state.sales = "prepared";
      return json({ updated: (body as { ids: string[] }).ids.length, issuedAt: "2026-12-05", warnings: [] });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices") return json(historyList(url.searchParams));
    return undefined;
  });
}

beforeEach(() => {
  window.localStorage.clear();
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
  it("처음 열면 이번 달(진행 중) · 지난달 발행 전 알림 → 지난달로 · 원클릭은 바로빌 확인 창 · 바로빌이 안 될 때 홈택스 엑셀 → 발행 완료로 표시", async () => {
    const state = { sales: "fresh" as "fresh" | "prepared" | "issued" };
    standardApi(state);
    renderPage();

    expect(screen.getByRole("heading", { name: "세금계산서" })).toBeTruthy();
    const tabs = within(screen.getByRole("tablist", { name: "세금계산서 받는 곳" })).getAllByRole("tab");
    expect(tabs.map((tab) => tab.querySelector("strong")?.textContent)).toEqual(["매출처", "매입처"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    // 2026-12-11 "발행 완료된 건은 완료 부분에, 발행해야 할 것은 따로": 한 메뉴 안에서 '발행할 것 · 발행 완료' 두 보기(처음은 발행할 것)
    const views = within(screen.getByRole("tablist", { name: "발행할 것 · 발행 완료" })).getAllByRole("tab");
    expect(views.map((tab) => tab.querySelector("strong")?.textContent)).toEqual(["발행할 것", "발행 완료"]);
    expect(views[0]!.getAttribute("aria-selected")).toBe("true");

    // 이번 달(12월) 진행 중: 오늘까지 · 한 번에 모두 내는 버튼 대신 '지금까지 발행'
    const december = await screen.findByRole("region", { name: "2026년 12월 매출처 세금계산서·계산서" });
    expect(within(december).getByText("2026년 12월 · 진행 중 · 12월 1일 ~ 12월 5일")).toBeTruthy();
    expect(screen.getByRole("group", { name: "발행할 달" }).querySelector("strong")?.textContent).toBe("2026년 12월진행 중");
    expect(screen.getByRole("button", { name: "이번 달 2026년 12월 · 진행 중" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(december).queryByRole("button", { name: /모두 바로빌로 발행/ })).toBeNull();
    expect(within(december).getByText(/이번 달은 진행 중이라 한 번에 모두 내지 않아요/)).toBeTruthy();
    expect(within(december).getAllByRole("button", { name: "지금까지 발행" })).toHaveLength(2);
    // 그린마켓: 1~3일은 바로빌로 냈고(발행 완료 보기에) 이번에는 4~5일 — 발행할 것에는 앞서 낸 기간을 한 줄로만
    const green = within(december).getByRole("button", { name: "그린마켓 자세히 보기" }).closest(".tix-group") as HTMLElement;
    expect(within(green).getByText(/12월 4일 ~ 12월 5일 \(오늘까지\)/)).toBeTruthy();
    expect(within(green).queryByRole("list", { name: "발행한 기간" })).toBeNull();
    expect(green.querySelector(".tix-period-hint")?.textContent).toBe("앞서 발행: 12월 1일 ~ 12월 3일 · 1장 · 38,000원 — 자세히는 '발행 완료'에서");
    // 국세청 전송 칩(1~3일 발행)은 아직 발행 전인 4~5일 줄에 붙지 않음 — 바로빌 내역을 읽은 뒤(시험 표시)에도
    await waitFor(() => expect(within(december.querySelector(".tix-barobill-line") as HTMLElement).getByText("시험")).toBeTruthy());
    expect(within(green.querySelector(".tix-row-state") as HTMLElement).queryByText("국세청 전송 완료")).toBeNull();
    expect(within(green.querySelector(".tix-row-state") as HTMLElement).getByText("아직 발행 전")).toBeTruthy();
    // 스위치 숫자: 발행할 것 2건(그린마켓 4~5일 · 건강상회) · 발행 완료 1장(그린마켓 1~3일)
    await waitFor(() => expect(views.map((tab) => tab.querySelector(".tix-view-count")?.textContent)).toEqual(["2건", "1장"]));
    // 바로빌 발행 내역·발행 기록은 '발행 완료' 보기에
    expect(screen.queryByRole("region", { name: "바로빌 발행 내역" })).toBeNull();
    expect(screen.queryByRole("region", { name: "세금계산서 발행 기록" })).toBeNull();
    // 해외 상품 안내
    expect(within(december).getByText(/해외 상품\(🛒 해외직구\) 판매 1줄은 과세 여부와 상관없이/)).toBeTruthy();
    expect(within(december).getByText(/해외 상품 1줄 포함/)).toBeTruthy();

    // 지난달(11월)에 발행 전이 남았으면 알림 → 지난달로
    // (테스트의 주소 표시 <output>도 status 역할이라 글자로 찾음)
    const reminder = (await screen.findByText(/발행 전 2건이 남았어요/)).closest(".tix-last-pending") as HTMLElement;
    expect(reminder.getAttribute("role")).toBe("status");
    expect(reminder.textContent).toContain("2026년 11월 발행 전 2건이 남았어요 — 12월 10일까지 발행해 주세요.");
    fireEvent.click(within(reminder).getByRole("button", { name: "2026년 11월 발행하러 가기" }));
    const panel = await screen.findByRole("region", { name: "2026년 11월 매출처 세금계산서·계산서" });
    expect(document.querySelector(".tix-last-pending")).toBeNull();
    expect(screen.getByRole("button", { name: "지난달 2026년 11월" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(panel).getByText("2026년 11월 · 작성일자 2026.11.30")).toBeTruthy();
    const list = within(panel).getByRole("list", { name: "거래처별 세금계산서" });
    // 거래처 묶음(합계 큰 순): 그린마켓 90,000 → 건강상회 33,000
    expect([...list.querySelectorAll(".tix-group-name strong")].map((node) => node.textContent)).toEqual(["그린마켓", "건강상회"]);
    expect(within(list).getAllByText("아직 발행 전")).toHaveLength(2);
    expect(within(panel).getByText("정보가 모자라 뺀 거래처 1곳")).toBeTruthy();
    expect(within(panel).getByText("해변상점")).toBeTruthy();
    // 발행 방법 고르기(클로브·홈택스)는 없음 — 바로빌 하나 · 발행 내역은 '발행 완료'에
    expect(within(panel).queryByRole("radiogroup")).toBeNull();
    expect(within(panel).queryByText(/클로브/)).toBeNull();
    expect(within(panel).queryByRole("region", { name: "바로빌 발행 내역" })).toBeNull();

    // 원클릭 = 바로빌 확인 창(바로 보내지 않음)
    fireEvent.click(within(panel).getByRole("button", { name: "2026년 11월 발행 전 2건 모두 바로빌로 발행" }));
    const dialog = await screen.findByRole("dialog", { name: "2026년 11월 세금계산서 시험 발행" });
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", targets: [{ kind: "taxable", partnerKey: "s-health" }, { kind: "exempt", partnerKey: "s-green" }] });
    expect(callsTo("/baljuora/admin/tax-invoices/barobill/issue", "POST")).toHaveLength(0);
    fireEvent.click(within(dialog).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 바로빌이 안 될 때: 접은 칸의 홈택스 엑셀 → 기록 + 엑셀 두 개
    const fallback = panel.querySelector(".tix-fallback") as HTMLDetailsElement;
    expect(fallback.querySelector("summary")?.textContent).toContain("바로빌이 안 될 때 — 홈택스 엑셀로 받기");
    fireEvent.click(fallback.querySelector("summary")!);
    fireEvent.click(within(fallback).getByRole("button", { name: /발행 전 2건 홈택스 엑셀/ }));
    await waitFor(() => expect(within(fallback).getByRole("button", { name: /발행 완료로 표시 \(2건\)/ })).toBeTruthy());
    expect(callsTo("/baljuora/admin/tax-invoices/issue", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11" });
    expect(callsTo("/baljuora/admin/tax-invoices/file").map((call) => `${call.url.searchParams.get("kind")}:${call.url.searchParams.get("part")}`)).toEqual(["taxable:1", "exempt:1"]);
    expect(toastMock.success).toHaveBeenCalledWith(expect.stringContaining("2026년 11월 세금계산서 2건을 기록하고 홈택스 엑셀을 내려받아요"));
    expect(within(panel).getAllByText("홈택스 올리기 전")).toHaveLength(2);
    expect(within(fallback).getByRole("button", { name: /세금계산서\(과세\) · 1건/ })).toBeTruthy();

    fireEvent.click(within(fallback).getByRole("button", { name: /발행 완료로 표시 \(2건\)/ }));
    await waitFor(() => expect(within(panel).getByRole("button", { name: /2026년 11월 모두 발행 완료/ })).toBeTruthy());
    expect(callsTo("/baljuora/admin/tax-invoices/status", "POST")[0]!.body).toEqual({ ids: ["r-health", "r-green"], status: "issued" });
    expect((within(panel).getByRole("button", { name: /모두 발행 완료/ }) as HTMLButtonElement).disabled).toBe(true);
    // 발행 완료한 줄은 '발행할 것'에서 빠지고 '발행 완료'로(스위치 숫자 0건 · 2장)
    expect(within(panel).queryByRole("list", { name: "거래처별 세금계산서" })).toBeNull();
    expect(within(panel).getByText("2026년 11월에 발행할 세금계산서가 없어요 — 모두 발행했어요(발행 완료 2장은 '발행 완료'에서).")).toBeTruthy();
    // 스위치 숫자는 이 칸이 달을 다시 읽은 뒤 한 번 더 그려져서 기다림
    await waitFor(() => expect(views.map((tab) => tab.querySelector(".tix-view-count")?.textContent)).toEqual(["0건", "2장"]));

    // 잘못 눌렀으면 알림의 '되돌리기'(10초)로 바로 — 같은 기록을 발행 전으로 → 다시 '발행 완료로 표시'할 수 있음
    const marked = toastMock.success.mock.calls.find(([message]) => message === "2건을 발행 완료로 표시했어요.");
    expect(marked?.[1]).toMatchObject({ duration: 10_000, action: { label: "되돌리기" } });
    (marked![1] as unknown as { action: { onClick: () => void } }).action.onClick();
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/status", "POST").at(-1)!.body).toEqual({ ids: ["r-health", "r-green"], status: "prepared" }));
    expect(toastMock.success).toHaveBeenCalledWith("2건을 발행 완료 전으로 되돌렸어요. 다시 발행할 수 있어요.");
    await waitFor(() => expect(within(panel).getAllByText("홈택스 올리기 전")).toHaveLength(2));
    expect(within(fallback).getByRole("button", { name: /발행 완료로 표시 \(2건\)/ })).toBeTruthy();
  });

  it("이번 달 줄의 '지금까지 발행' → 바로빌 확인 창(그 거래처 · 오늘까지) · 이번 달 바로 가기", async () => {
    standardApi({ sales: "fresh" });
    renderPage();
    const december = await screen.findByRole("region", { name: "2026년 12월 매출처 세금계산서·계산서" });
    const green = within(december).getByRole("button", { name: "그린마켓 자세히 보기" }).closest(".tix-group") as HTMLElement;
    fireEvent.click(within(green).getByRole("button", { name: "지금까지 발행" }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-12", targets: [{ kind: "exempt", partnerKey: "s-green" }] });
    fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 지난달로 갔다가 '이번 달'로 돌아옴
    fireEvent.click(screen.getByRole("button", { name: "지난달 2026년 11월" }));
    await screen.findByRole("region", { name: "2026년 11월 매출처 세금계산서·계산서" });
    fireEvent.click(screen.getByRole("button", { name: "이번 달 2026년 12월 · 진행 중" }));
    expect(await screen.findByRole("region", { name: "2026년 12월 매출처 세금계산서·계산서" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "다음 달" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("매입처 탭: 판매 수수료 세금계산서(바로빌) · 입금 전이면 청구 · 주소에 탭 · 공급사 물품 대금 세금계산서 받기", async () => {
    const goods = { confirmed: false };
    standardApi({ sales: "fresh" });
    const base = (globalThis.fetch as unknown as { getMockImplementation: () => (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> }).getMockImplementation();
    const goodsRows = () => [
      { supplierName: "바다상회", supplierType: "wholesale", typeLabel: "일반 도매", kind: "weekly", period: "2026-11-30", recordKey: "w:2026-11-30", start: "2026-11-30", end: "2026-12-06", paidOn: "2026-11-26", daysSincePaid: 9, info: { status: "waiting", amount: 43000, approvalNo: null, issuedOn: null, reportedAt: null, confirmedAt: null } },
      { supplierName: "봄날농원", supplierType: "commission", typeLabel: "판매수수료 10%", kind: "monthly", period: "2026-11", recordKey: "2026-11", start: "2026-11-01", end: "2026-11-30", paidOn: "2026-12-01", daysSincePaid: 4, info: goods.confirmed ? { status: "confirmed", amount: 1157000, approvalNo: "20261201-41000012-34567890", issuedOn: "2026-12-01", reportedAt: "2026-12-02T01:00:00.000Z", confirmedAt: "2026-12-05T03:00:00.000Z" } : { status: "reported", amount: 1157000, approvalNo: "20261201-41000012-34567890", issuedOn: "2026-12-01", reportedAt: "2026-12-02T01:00:00.000Z", confirmedAt: null } }
    ];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.pathname === "/api/baljuora/admin/tax-invoices/goods") {
        calls.push({ url, method, body: undefined });
        const rows = url.searchParams.get("month") === "2026-12" ? goodsRows() : [];
        const waiting = rows.filter((row) => row.info.status === "waiting").length;
        const reported = rows.filter((row) => row.info.status === "reported").length;
        return json({ month: url.searchParams.get("month"), rows, totals: { count: rows.length, amount: rows.reduce((sum, row) => sum + row.info.amount, 0), waiting, reported, confirmed: rows.length - waiting - reported }, open: { count: waiting + reported + 1, amount: 2000000, oldest: "2026-11-24", months: ["2026-11", "2026-12"] } });
      }
      if (url.pathname === "/api/baljuora/admin/settlements/goods-invoice" && method === "PUT") {
        const body = JSON.parse(String(init?.body));
        calls.push({ url, method, body });
        goods.confirmed = body.status === "confirmed";
        return json({ goodsInvoice: null });
      }
      return base(input, init);
    }));
    renderPage();
    await screen.findByRole("region", { name: /매출처 세금계산서·계산서/ });

    fireEvent.click(screen.getByRole("tab", { name: /매입처/ }));
    expect(screen.getByTestId("location").textContent).toBe("?tab=purchase");
    const panel = await screen.findByRole("region", { name: "2026년 12월 매입처 판매 수수료 세금계산서" });
    expect(within(panel).getByText("봄날농원")).toBeTruthy();
    expect(within(panel).getByText("입금 전 · 청구")).toBeTruthy();
    expect(within(panel).getByText("9,000원")).toBeTruthy();
    expect(callsTo("/baljuora/admin/tax-invoices/month").at(-1)!.url.searchParams.get("side")).toBe("purchase");
    // 줄 칩용 바로빌 내역은 매입처로 읽지만, 발행 내역 칸은 '발행 완료' 보기에
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/barobill/docs").at(-1)!.url.searchParams.get("side")).toBe("purchase"));
    expect(within(panel).queryByRole("region", { name: "바로빌 발행 내역" })).toBeNull();
    // 매입처 탭에서는 판매 불러오기 칸을 보이지 않음
    expect(screen.queryByText("발주오라에서 판매·매출처 불러오기")).toBeNull();

    // 판매 수수료 '발행' → 바로빌 확인 창(매입처)
    fireEvent.click(within(panel).getByRole("button", { name: "발행" }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")[0]!.body).toEqual({ side: "purchase", month: "2026-12", targets: [{ kind: "commission", partnerKey: "sup-spring" }] });
    // 매입처는 기간 끝날 칸이 없음
    expect(within(screen.getByRole("dialog")).queryByLabelText("세금계산서 기간 끝날")).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 공급사 물품 대금 세금계산서 받기: 보낸 판매 대금마다 · 아직 안 옴 · 다른 달 확인 전
    const goodsPanel = await screen.findByRole("region", { name: "2026년 12월 공급사 물품 대금 세금계산서 받기" });
    await within(goodsPanel).findByText("바다상회");
    expect(within(goodsPanel).getByText(/2건 · 1,200,000원/)).toBeTruthy();
    expect(within(goodsPanel).getByText("일반 도매 · 11.30~12.6 판매분")).toBeTruthy();
    expect(within(goodsPanel).getByText("9일 전 · 아직 안 옴")).toBeTruthy();
    expect(within(goodsPanel).getByText("세금계산서 발행 대기")).toBeTruthy();
    expect(within(goodsPanel).getByText("공급사 발행 알림 · 확인 필요")).toBeTruthy();
    expect(within(goodsPanel).getByText(/다른 달에도 아직 받았다고 확인하지 않은 것이/).textContent).toContain("1건");

    // 봄날농원(공급사 발행 알림) → 발행 확인 → 홈택스에서 본 뒤 '발행 완료로 표시'
    fireEvent.click(within(goodsPanel).getByRole("button", { name: "봄날농원 세금계산서 발행 확인" }));
    const confirmDialog = await screen.findByRole("dialog", { name: "봄날농원 세금계산서 확인" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: /발행 완료로 표시/ }));
    await waitFor(() => expect(callsTo("/baljuora/admin/settlements/goods-invoice", "PUT")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/settlements/goods-invoice", "PUT")[0]!.body).toEqual({ supplierName: "봄날농원", kind: "monthly", period: "2026-11", status: "confirmed", approvalNo: "20261201-41000012-34567890", issuedOn: "2026-12-01" });
    expect(toastMock.success).toHaveBeenCalledWith("봄날농원: 세금계산서를 받았다고 표시했어요.");
    // 받은 것은 '확인할 것'에서 빠지고 '발행 완료' 보기의 '받음'으로
    await waitFor(() => expect(within(goodsPanel).queryByText("봄날농원")).toBeNull());
    expect(within(goodsPanel).getByText("바다상회")).toBeTruthy();

    // '발행 완료' 보기: 판매 수수료 발행 완료 칸 · 바로빌 발행 내역(매입처) · 받은 물품 대금 세금계산서 · 발행 기록(매입처만)
    fireEvent.click(within(screen.getByRole("tablist", { name: "발행할 것 · 발행 완료" })).getByRole("tab", { name: /발행 완료/ }));
    expect(screen.getByTestId("location").textContent).toBe("?tab=purchase&view=done");
    const donePanel = await screen.findByRole("region", { name: "2026년 12월 매입처 판매 수수료 세금계산서 — 발행 완료" });
    expect(within(donePanel).getByText("2026년 12월에 발행 완료한 세금계산서가 아직 없어요.")).toBeTruthy();
    expect(await within(donePanel).findByRole("region", { name: "바로빌 발행 내역" })).toBeTruthy();
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices").at(-1)!.url.searchParams.get("side")).toBe("purchase"));
    const received = await screen.findByRole("region", { name: "2026년 12월 공급사 물품 대금 세금계산서 받음" });
    await within(received).findByText("봄날농원");
    expect(within(received).queryByText("바다상회")).toBeNull();
    expect(within(received).getByText("세금계산서 발행 완료")).toBeTruthy();
    // 되돌리기(확인 창) → 발행 대기로 → '받음'에서 빠짐
    vi.stubGlobal("confirm", vi.fn(() => true));
    fireEvent.click(within(received).getByRole("button", { name: "봄날농원 세금계산서 발행 완료 되돌리기" }));
    await waitFor(() => expect(callsTo("/baljuora/admin/settlements/goods-invoice", "PUT")).toHaveLength(2));
    expect(callsTo("/baljuora/admin/settlements/goods-invoice", "PUT")[1]!.body).toMatchObject({ supplierName: "봄날농원", status: "waiting" });
    expect(await within(received).findByText("2026년 12월에 받았다고 확인한 물품 대금 세금계산서가 아직 없어요.")).toBeTruthy();

    // 다시 '발행할 것' → 다른 달 보기 → 그 달로
    fireEvent.click(within(screen.getByRole("tablist", { name: "발행할 것 · 발행 완료" })).getByRole("tab", { name: /발행할 것/ }));
    expect(screen.getByTestId("location").textContent).toBe("?tab=purchase");
    const backGoods = await screen.findByRole("region", { name: "2026년 12월 공급사 물품 대금 세금계산서 받기" });
    fireEvent.click(await within(backGoods).findByRole("button", { name: "2026년 11월 보기" }));
    await screen.findByRole("region", { name: "2026년 11월 공급사 물품 대금 세금계산서 받기" });
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/goods").at(-1)!.url.searchParams.get("month")).toBe("2026-11"));
    expect(await screen.findByText(/2026년 11월에 지급 완료\(입금 기록\)한 공급사 정산이 없어요/)).toBeTruthy();
  });

  it("발행 기록('발행 완료' 보기): 몇 월 ~ 몇 월 · 달마다 합계 · 검색 · 기간 바로 고르기 · 고른 줄 상태 바꾸기", async () => {
    standardApi({ sales: "prepared" });
    renderPage("/admin/taxInvoices?view=done");
    const history = await screen.findByRole("region", { name: "세금계산서 발행 기록" });
    await within(history).findByText("2026년 1월 ~ 2026년 12월");
    // 매출처 탭에서 열면 매출처만 · 처음은 발행 완료만 · 10줄씩(2026-12-11)
    const first = callsTo("/baljuora/admin/tax-invoices")[0]!.url.searchParams;
    expect([first.get("from"), first.get("to"), first.get("side"), first.get("status"), first.get("page"), first.get("size")]).toEqual(["2026-01", "2026-12", "sales", "issued", "1", "10"]);
    // 상태 '전체(취소 빼고)'로
    fireEvent.change(within(history).getByRole("combobox", { name: "상태" }), { target: { value: "all" } });
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices").at(-1)!.url.searchParams.get("status")).toBeNull());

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
    expect(toastMock.success).toHaveBeenCalledWith("1건을 발행 전으로 바꿨어요.");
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
    expect((within(panel).getByRole("button", { name: /발행 전 2건 모두 바로빌로 발행/ }) as HTMLButtonElement).disabled).toBe(true);
    // 공급자 정보 칸은 처음부터 펼쳐짐
    expect(await screen.findByText("먼저 채워 주세요: 사업자등록번호, 대표자 성명")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /사업자등록번호/ })).toBeTruthy();
    // 발행 기록은 '발행 완료' 보기에
    expect(screen.queryByRole("region", { name: "세금계산서 발행 기록" })).toBeNull();
    fireEvent.click(within(screen.getByRole("tablist", { name: "발행할 것 · 발행 완료" })).getByRole("tab", { name: /발행 완료/ }));
    const history = await screen.findByRole("region", { name: "세금계산서 발행 기록" });
    expect(await within(history).findByText("발행 기록은 운영 배포 뒤부터 쌓여요(새 표 migration 044).")).toBeTruthy();
  });
});

// ─── 두 번째 요청(2026-12-05): 사업자 묶음(과세·면세 두 줄) · 체크·전체 선택 · 단건/일괄 · 거래처 팝업 (2026-12-10부터 발행은 바로빌 확인 창) ───
import { countTaxFilters, filterTaxGroups, groupTaxItemsByPartner } from "@/lib/tax-invoice-groups";

function groupedMonth(state: { tzenExempt: "none" | "prepared" | "issued" }) {
  const exemptStatus = state.tzenExempt === "none" ? null : state.tzenExempt === "prepared" ? "prepared" : "issued";
  const items = [
    item({ kind: "taxable", partnerKey: "s-tzen", partnerName: "티젠아이", businessNumber: "4567890123", ceoName: "정대표", email: "tzen@example.com", supply: 32727, tax: 3273, total: 36000, itemSummary: "홍삼정, 배송비" }),
    item({ kind: "exempt", partnerKey: "s-tzen", partnerName: "티젠아이", businessNumber: "4567890123", ceoName: "정대표", email: "tzen@example.com", supply: 90000, total: 90000, itemSummary: "사과 5kg, 배 7kg", status: exemptStatus, method: exemptStatus ? "barobill" : null, recordId: exemptStatus ? "r-tzen-exempt" : null, issuedAt: state.tzenExempt === "issued" ? "2026-12-05" : null, approvalNumber: state.tzenExempt === "issued" ? "20261130-41000099-00000001" : null }),
    item({ kind: "exempt", partnerKey: "s-green", partnerName: "그린마켓", supply: 26000, total: 26000, itemSummary: "사과 5kg" })
  ];
  return {
    ready: true, side: "sales", month: "2026-11", writeDate: "20261130", supplierProblems: [], lineCount: 4, items, orphans: [], skipped: [],
    totals: zero, byKind: { taxable: { ...zero, count: 1, total: 36000 }, exempt: { ...zero, count: 2, total: 116000 } }, pending: items.filter((row) => row.status !== "issued").length,
    batches: []
  };
}

const PARTY = { businessNumber: "4567890123", companyName: "티젠아이", ceoName: "정대표", address: "경기도 성남시 1 2층", businessType: "도소매", businessItem: "식품", email: "tzen@example.com" };
const DETAIL = {
  side: "sales", month: "2026-11", writeDate: "20261130",
  supplier: { businessNumber: "7268703167", companyName: "주식회사 두고홀딩스", ceoName: "두대표", address: "서울", businessType: "도소매", businessItem: "농산물", email: "tax@doogo.test" },
  partner: { ...PARTY, key: "s-tzen", name: "티젠아이", problems: [] },
  invoices: [
    { kind: "taxable", supply: 32727, tax: 3273, total: 36000, productGross: 33000, shippingTotal: 3000, productCount: 1, receiptType: "01", status: null, method: null, recordId: null, issuedAt: null, approvalNumber: null, changed: false,
      items: [{ day: "30", name: "홍삼정", spec: "", quantity: 1, unitPrice: 30000, supply: 30000, tax: 3000, note: "" }, { day: "30", name: "배송비", spec: "", quantity: null, unitPrice: null, supply: 2727, tax: 273, note: "" }] },
    { kind: "exempt", supply: 90000, tax: 0, total: 90000, productGross: 90000, shippingTotal: 0, productCount: 2, receiptType: "01", status: null, method: null, recordId: null, issuedAt: null, approvalNumber: null, changed: false,
      items: [{ day: "30", name: "사과 5kg", spec: "", quantity: 2, unitPrice: 26000, supply: 52000, tax: 0, note: "" }, { day: "30", name: "배 7kg", spec: "", quantity: 1, unitPrice: 38000, supply: 38000, tax: 0, note: "" }] }
  ],
  days: [
    { date: "2026-11-03", amount: 90000, shippingFee: 0, lines: [
      { kind: "exempt", name: "사과 5kg", orderNo: "100231", quantity: 2, netQuantity: 2, unitPrice: 26000, amount: 52000, shippingFee: 0 },
      { kind: "exempt", name: "배 7kg", orderNo: "100231", quantity: 1, netQuantity: 1, unitPrice: 38000, amount: 38000, shippingFee: 0 }
    ] },
    { date: "2026-11-17", amount: 33000, shippingFee: 3000, lines: [{ kind: "taxable", name: "홍삼정", orderNo: "100877", quantity: 3, netQuantity: 1, unitPrice: 33000, amount: 33000, shippingFee: 3000 }] }
  ],
  truncated: false,
  settings: { vatIncluded: true, includeShipping: true, commissionVatIncluded: true },
  commission: null
};

// 2026-12-11 씽포유: 100% 환불한 주문 — 줄은 0개 · 0원이고 배송비는 '모두 환불'(세금계산서 없음) · 일부만 돌려준 배송비는 남은 금액과 함께
describe("거래처 팝업 — 취소·환불한 배송비(2026-12-11 씽포유)", () => {
  it("100% 환불한 줄은 '배송비 3,500원 모두 환불' · 일부 환불은 '배송비 1,670원 · 3,000원 중 1,330원 환불' · 날짜 합계는 남은 배송비만", async () => {
    stubApi((url) => {
      if (url.pathname !== "/api/baljuora/admin/tax-invoices/detail") return undefined;
      return json({
        ...DETAIL,
        month: "2026-12",
        partner: { ...PARTY, key: "s-sing", name: "씽포유", companyName: "씽포유", problems: [] },
        invoices: [{ ...DETAIL.invoices[0]!, supply: 32427, tax: 3243, total: 35670, productGross: 34000, shippingTotal: 1670 }],
        days: [
          { date: "2026-12-02", amount: 34000, shippingFee: 1670, lines: [
            { kind: "taxable", name: "홍삼정", orderNo: "120202", quantity: 1, netQuantity: 0, unitPrice: 44000, amount: 0, shippingFee: 0, shippingCharged: 3500 },
            { kind: "taxable", name: "홍삼젤리", orderNo: "120203", quantity: 2, netQuantity: 2, unitPrice: 17000, amount: 34000, shippingFee: 1670, shippingCharged: 3000 }
          ] }
        ]
      });
    });
    render(<TaxInvoiceDetailModal side="sales" month="2026-12" partnerKey="s-sing" busy={false} onClose={() => {}} onIssue={() => {}} onMarkIssued={() => {}} onRevert={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "씽포유" });
    await within(dialog).findByText("날짜별 구매 내역");
    const refunded = within(dialog).getByText("홍삼정", { selector: ".tid-line strong" }).closest(".tid-line") as HTMLElement;
    expect(refunded.textContent).toContain("주문 1개 · 취소·반품 1개 → 0개");
    expect(within(refunded).getByText("배송비 3,500원 모두 환불").className).toContain("is-refund");
    const partial = within(dialog).getByText("홍삼젤리", { selector: ".tid-line strong" }).closest(".tid-line") as HTMLElement;
    expect(within(partial).getByText("배송비 1,670원")).toBeTruthy();
    expect(within(partial).getByText("3,000원 중 1,330원 환불").className).toContain("is-refund");
    expect(within(dialog).getByText("34,000원 + 배송비 1,670원")).toBeTruthy();
  });
});

function groupedApi(state: { tzenExempt: "none" | "prepared" | "issued" }) {
  stubApi((url, method, body) => {
    if (url.pathname === "/api/baljuora/admin/hometax/settings") return json({ settings: SETTINGS });
    if (url.pathname === "/api/baljuora/admin/sales/summary") return json({ sync: null });
    if (url.pathname === "/api/baljuora/admin/tax-invoices/month") return json(groupedMonth(state));
    if (url.pathname === "/api/baljuora/admin/tax-invoices/detail") return json(DETAIL);
    if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/docs") return json(barobillDocs("sales", url.searchParams.get("month") ?? ""));
    if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/preview" && method === "POST") {
      const asked = (body as { targets: Array<{ kind: string; partnerKey: string }> }).targets;
      return json({ env: "test", side: "sales", month: "2026-11", writeDate: "20261130", supplierProblems: [], notReady: null, notFound: 0, missing: [], issuable: asked.length, testEmail: "me@doogo.test", inProgress: false, limitDate: "2026-11-30",
        items: asked.map((target) => ({ kind: target.kind, partnerKey: target.partnerKey, partnerName: target.partnerKey === "s-tzen" ? "티젠아이" : "그린마켓", businessNumber: "4567890123", supply: 1000, tax: 0, total: 1000, writeDate: "20261130", receiptType: "01", itemCount: 1, itemSummary: null, sendTo: "me@doogo.test", buyerEmail: null, blocked: null, warnings: [], lastDoc: null, range: { from: "2026-11-01", to: "2026-11-30" }, note: null, overseas: 0 })) });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices/status" && method === "POST") {
      state.tzenExempt = "issued";
      return json({ updated: (body as { ids: string[] }).ids.length, issuedAt: "2026-12-05", warnings: [] });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices") return json({ ...historyList(url.searchParams), items: [], total: 0, totals: zero });
    return undefined;
  });
}

describe("세금계산서 — 사업자 묶음 · 체크 · 거래처 팝업 · 바로빌", () => {
  it("묶음 규칙: 같은 사업자의 과세·면세는 한 묶음(과세 → 면세) · 합계 큰 순 · 검색·상태 거르기", () => {
    const rows = groupedMonth({ tzenExempt: "prepared" }).items as unknown as Array<Parameters<typeof groupTaxItemsByPartner>[0][number]>;
    const groups = groupTaxItemsByPartner([...rows].reverse());
    expect(groups.map((group) => [group.name, group.total, group.items.map((row) => row.kind)])).toEqual([["티젠아이", 126000, ["taxable", "exempt"]], ["그린마켓", 26000, ["exempt"]]]);
    expect(filterTaxGroups(groups, "그린", "all").map((group) => group.name)).toEqual(["그린마켓"]);
    expect(filterTaxGroups(groups, "890123", "all").map((group) => group.name)).toEqual(["티젠아이"]);
    expect(filterTaxGroups(groups, "정대표", "all").map((group) => group.name)).toEqual(["티젠아이"]);
    expect(filterTaxGroups(groups, "", "waiting").map((group) => [group.name, group.items.map((row) => row.kind)])).toEqual([["티젠아이", ["exempt"]]]);
    expect(countTaxFilters(rows)).toEqual({ all: 3, todo: 2, waiting: 1, done: 0 });
  });

  it("과세·면세를 다 산 사업자는 줄 2개 · 전체 선택 → 고른 3건 바로빌로(확인 창) · 바로빌 발행 전 줄은 '다시 발행'", async () => {
    const state = { tzenExempt: "none" as "none" | "prepared" | "issued" };
    groupedApi(state);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "지난달 2026년 11월" }));

    const panel = await screen.findByRole("region", { name: "2026년 11월 매출처 세금계산서·계산서" });
    const list = within(panel).getByRole("list", { name: "거래처별 세금계산서" });
    const groups = [...list.children] as HTMLElement[];
    expect(groups.map((group) => group.querySelector(".tix-group-name strong")?.textContent)).toEqual(["티젠아이", "그린마켓"]);
    // 티젠아이: 세금계산서(과세)·계산서(면세) 두 줄 + 합계
    expect([...groups[0]!.querySelectorAll(".tix-row-title strong")].map((node) => node.textContent)).toEqual(["세금계산서", "계산서"]);
    expect(within(groups[0]!).getByText(/과세 \+ 면세 2장/)).toBeTruthy();
    expect(within(groups[0]!).getByText("126,000원")).toBeTruthy();
    expect(within(groups[0]!).getByText(/공급가액 32,727원 · 세액 3,273원/)).toBeTruthy();
    expect(within(groups[0]!).getByText(/공급가액 90,000원 · 세액 없음/)).toBeTruthy();
    expect([...groups[1]!.querySelectorAll(".tix-row")]).toHaveLength(1);

    // 전체 선택 → 3건 · 아래 막대
    fireEvent.click(within(panel).getByRole("checkbox", { name: /전체 선택/ }));
    const bar = within(panel).getByRole("toolbar", { name: "고른 세금계산서" });
    expect(within(bar).getByText("3건")).toBeTruthy();
    expect(within(bar).getByText(/152,000원/)).toBeTruthy();
    // 하나 빼면 2건
    fireEvent.click(within(panel).getByRole("checkbox", { name: "그린마켓 계산서(면세) 고르기" }));
    expect(within(bar).getByText("2건")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("checkbox", { name: "그린마켓 계산서(면세) 고르기" }));

    fireEvent.click(within(bar).getByRole("button", { name: "고른 3건 바로빌로 발행" }));
    const modal = await screen.findByRole("dialog", { name: "2026년 11월 세금계산서 시험 발행" });
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")[0]!.body).toEqual({
      side: "sales", month: "2026-11",
      targets: [{ kind: "taxable", partnerKey: "s-tzen" }, { kind: "exempt", partnerKey: "s-tzen" }, { kind: "exempt", partnerKey: "s-green" }]
    });
    expect(await within(modal).findByRole("button", { name: "시험 서버로 3장 발행" })).toBeTruthy();
    // 클로브·홈택스 엑셀로 가는 요청은 없음
    expect(callsTo("/baljuora/admin/tax-invoices/issue", "POST")).toHaveLength(0);
    fireEvent.click(within(modal).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 창을 닫으면 고른 것이 풀림
    expect(within(panel).queryByRole("toolbar")).toBeNull();
  });

  it("줄마다 단건 발행 · 상태 거르기(발행 대기 = 바로빌 발행 전) · 검색", async () => {
    const state = { tzenExempt: "prepared" as "none" | "prepared" | "issued" };
    groupedApi(state);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "지난달 2026년 11월" }));
    const panel = await screen.findByRole("region", { name: "2026년 11월 매출처 세금계산서·계산서" });

    // 거르기: 발행 대기 1 → 티젠아이 면세만(바로빌 발행 전 · '다시 발행')
    fireEvent.click(within(panel).getByRole("tab", { name: /발행 대기/ }));
    const list = within(panel).getByRole("list", { name: "거래처별 세금계산서" });
    expect([...list.querySelectorAll(".tix-row-title strong")].map((node) => node.textContent)).toEqual(["계산서"]);
    expect(within(list).getByText("바로빌 발행 전")).toBeTruthy();
    expect(within(list).getByRole("button", { name: "다시 발행" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("tab", { name: /^발행할 것 전체/ }));
    // 검색
    fireEvent.change(within(panel).getByRole("searchbox", { name: "거래처 검색" }), { target: { value: "그린" } });
    expect([...list.querySelectorAll(".tix-group-name strong")].map((node) => node.textContent)).toEqual(["그린마켓"]);
    fireEvent.click(within(list).getByRole("button", { name: "발행" }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", targets: [{ kind: "exempt", partnerKey: "s-green" }] });
  });

  it("거래처를 누르면 팝업: 날짜별 구매 내역 · 이렇게 계산했어요 · 세금계산서 양식(과세 ↔ 면세 탭) · 이 건 발행", async () => {
    groupedApi({ tzenExempt: "none" });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "지난달 2026년 11월" }));
    const panel = await screen.findByRole("region", { name: "2026년 11월 매출처 세금계산서·계산서" });
    fireEvent.click(within(panel).getByRole("button", { name: "티젠아이 자세히 보기" }));
    const dialog = await screen.findByRole("dialog", { name: "티젠아이" });
    await within(dialog).findByText("날짜별 구매 내역");
    expect(callsTo("/baljuora/admin/tax-invoices/detail")[0]!.url.searchParams.toString()).toBe("side=sales&month=2026-11&partner=s-tzen");
    expect(within(dialog).getByText(/456-78-90123 · 대표 정대표 · tzen@example.com/)).toBeTruthy();

    // 첫 탭 = 세금계산서(과세): 11월 17일 홍삼정(3개 중 2개 취소·반품) · 계산 · 전자세금계산서 양식
    const tabs = within(dialog).getAllByRole("tab");
    expect(tabs.map((tab) => tab.querySelector("strong")?.textContent)).toEqual(["세금계산서(과세)", "계산서(면세)"]);
    expect(within(dialog).getByText("11월 17일 (화)")).toBeTruthy();
    expect(within(dialog).queryByText("11월 3일 (화)")).toBeNull();
    expect(within(dialog).getByText(/취소·반품 2개/)).toBeTruthy();
    const calc = within(dialog).getByRole("region", { name: "금액 계산" });
    expect(within(calc).getByText("상품 합계 (1가지)")).toBeTruthy();
    expect(within(calc).getByText("+ 배송비")).toBeTruthy();
    expect(within(calc).getByText("세액(10%)")).toBeTruthy();
    expect(within(calc).getByText("3,273원")).toBeTruthy();
    const form = within(dialog).getByRole("figure", { name: "전자세금계산서 미리보기" });
    expect(within(form).getByText("726-87-03167")).toBeTruthy();
    expect(within(form).getByText("456-78-90123")).toBeTruthy();
    expect(within(form).getByText("2026-11-30")).toBeTruthy();
    expect(within(form).getByText("홍삼정")).toBeTruthy();
    expect(within(form).getByText("영수")).toBeTruthy();
    expect(within(dialog).getByText(/바로빌로 발행하면 공급받는자 이메일\(tzen@example.com\)로 보내져요/)).toBeTruthy();

    // 면세 탭 → 11월 3일 사과·배 · 세액 없음 · 전자계산서
    fireEvent.click(tabs[1]!);
    expect(within(dialog).getByText("11월 3일 (화)")).toBeTruthy();
    expect(within(dialog).queryByText("11월 17일 (화)")).toBeNull();
    expect(within(dialog).getByText("세액(면세)")).toBeTruthy();
    expect(within(dialog).getByRole("figure", { name: "전자계산서 미리보기" })).toBeTruthy();

    // 이 건 바로빌로 발행 → 팝업 닫히고 바로빌 확인 창
    fireEvent.click(within(dialog).getByRole("button", { name: "이 건 바로빌로 발행" }));
    await screen.findByRole("dialog", { name: "2026년 11월 세금계산서 시험 발행" });
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/barobill/preview", "POST")[0]!.body).toEqual({ side: "sales", month: "2026-11", targets: [{ kind: "exempt", partnerKey: "s-tzen" }] });
    expect(screen.queryByRole("dialog", { name: "티젠아이" })).toBeNull();
  });
});

// ─── 2026-12-06: 발행 완료 되돌리기("발행완료라고 하면 뒤로 돌아갈 수가 없는데 … 돌릴 수 있게") — 11월은 예전 클로브 기록 ───
function issuedPurchase(reverted: Set<string>) {
  const rows = [
    { key: "sup-sea", name: "바다상회", supply: 589127, tax: 58913, total: 648040, approval: "20261201-41000099-00000009" },
    { key: "sup-spring", name: "봄날농원", supply: 105182, tax: 10518, total: 115700, approval: null },
    { key: "sup-hill", name: "언덕농장", supply: 11745, tax: 1175, total: 12920, approval: null }
  ];
  const items = rows.map((row) => {
    const back = reverted.has(row.key);
    return item({ kind: "commission", partnerKey: row.key, partnerName: row.name, businessNumber: "2223344444", ceoName: "대표", supply: row.supply, tax: row.tax, total: row.total, itemSummary: "판매대행·마케팅대행 수수료(11월분)", receiptType: "02", paid: false, status: back ? "prepared" : "issued", method: "clobe", recordId: `r-${row.key}`, issuedAt: back ? null : "2026-12-06", approvalNumber: row.approval });
  });
  const issued = items.filter((row) => row.status === "issued").length;
  return {
    ready: true, side: "purchase", month: "2026-11", writeDate: "20261130", supplierProblems: [], lineCount: null, items, orphans: [], skipped: [],
    totals: zero, byKind: { commission: { ...zero, count: 3, issued, total: 776660 } }, pending: 3 - issued, batches: []
  };
}

function springDetail(reverted: boolean) {
  return {
    ...DETAIL,
    side: "purchase",
    partner: { ...PARTY, businessNumber: "2223344444", companyName: "봄날농원", ceoName: "대표", key: "sup-spring", name: "봄날농원", problems: [] },
    invoices: [{ kind: "commission", supply: 105182, tax: 10518, total: 115700, productGross: 115700, shippingTotal: 0, productCount: 1, receiptType: "02", status: reverted ? "prepared" : "issued", method: "clobe", recordId: "r-sup-spring", issuedAt: reverted ? null : "2026-12-06", approvalNumber: null, changed: false,
      items: [{ day: "30", name: "판매대행·마케팅대행 수수료(11월분)", spec: "", quantity: null, unitPrice: null, supply: 105182, tax: 10518, note: "" }] }],
    days: [],
    commission: { saleAmount: 1157000, returnAmount: 0, netAmount: 1157000, rate: 10, commission: 115700, paid: false }
  };
}

function revertApi(reverted: Set<string>) {
  stubApi((url, method, body) => {
    if (url.pathname === "/api/baljuora/admin/hometax/settings") return json({ settings: SETTINGS });
    if (url.pathname === "/api/baljuora/admin/sales/summary") return json({ sync: null });
    if (url.pathname === "/api/baljuora/admin/tax-invoices/month") return json(url.searchParams.get("side") === "purchase" ? issuedPurchase(reverted) : salesMonth("issued"));
    if (url.pathname === "/api/baljuora/admin/tax-invoices/detail") return json(springDetail(reverted.has("sup-spring")));
    if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/docs") return json(barobillDocs("purchase", url.searchParams.get("month") ?? ""));
    if (url.pathname === "/api/baljuora/admin/tax-invoices/revert" && method === "POST") {
      const targets = (body as { targets: Array<{ partnerKey: string }> }).targets;
      targets.forEach((target) => reverted.add(target.partnerKey));
      return json({ reverted: targets.length, records: targets.length, settlementOnly: 0, notIssued: 0, withApproval: targets.filter((target) => target.partnerKey === "sup-sea").length, warnings: [] });
    }
    if (url.pathname === "/api/baljuora/admin/tax-invoices") return json({ ...historyList(url.searchParams), items: [], total: 0, totals: zero });
    return undefined;
  });
}

const rowOf = (panel: HTMLElement, name: string) => within(panel).getByRole("button", { name: `${name} 자세히 보기` }).closest(".tix-group") as HTMLElement;

describe("세금계산서 — 발행 완료 되돌리기(2026-12-06 · 2026-12-11부터 '발행 완료' 보기에서)", () => {
  const viewTab = (name: RegExp) => within(screen.getByRole("tablist", { name: "발행할 것 · 발행 완료" })).getByRole("tab", { name });
  const viewCounts = () => within(screen.getByRole("tablist", { name: "발행할 것 · 발행 완료" })).getAllByRole("tab").map((tab) => tab.querySelector(".tix-view-count")?.textContent);

  it("발행 완료한 줄마다 '되돌리기' → 확인 창('아니오'면 그대로) → 발행 전으로 돌아가 '발행할 것'에서 '다시 발행'(바로빌)", async () => {
    const reverted = new Set<string>();
    revertApi(reverted);
    renderPage("/admin/taxInvoices?tab=purchase&view=done");
    fireEvent.click(await screen.findByRole("button", { name: "지난달 2026년 11월" }));
    const panel = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서 — 발행 완료" });
    // 발행 완료 3건: 발행 버튼 없이 '되돌리기' · 체크는 됨 · 발행 버튼 묶음(모두 발행)은 '발행할 것'에만
    expect(within(panel).getAllByRole("button", { name: /발행 완료 되돌리기$/ })).toHaveLength(3);
    expect(within(panel).queryByRole("button", { name: "발행" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /모두 바로빌로 발행|모두 발행 완료/ })).toBeNull();
    expect((within(panel).getByRole("checkbox", { name: "봄날농원 판매 수수료 세금계산서 고르기" }) as HTMLInputElement).disabled).toBe(false);
    expect(within(rowOf(panel, "바다상회")).getByText("승인 20261201-41000099-00000009")).toBeTruthy();
    await waitFor(() => expect(viewCounts()).toEqual(["0건", "3장"]));

    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmSpy);
    const button = within(panel).getByRole("button", { name: "봄날농원 판매 수수료 세금계산서 발행 완료 되돌리기" });
    expect(button.textContent).toBe("되돌리기");
    fireEvent.click(button);
    const text = String((confirmSpy.mock.calls[0] as unknown[])[0]);
    expect(text).toContain("봄날농원 판매 수수료 세금계산서의 '발행 완료'를 되돌릴까요?");
    expect(text).toContain("발행 전으로 돌아가 다시 발행할 수 있어요.");
    expect(text).toContain("홈택스·바로빌에서 실제로 발행한 세금계산서는 취소되지 않아요.");
    expect(text).not.toContain("승인번호가 있는");
    expect(callsTo("/baljuora/admin/tax-invoices/revert", "POST")).toHaveLength(0);

    confirmSpy.mockReturnValue(true);
    fireEvent.click(button);
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/revert", "POST")).toHaveLength(1));
    expect(callsTo("/baljuora/admin/tax-invoices/revert", "POST")[0]!.body).toEqual({ side: "purchase", month: "2026-11", targets: [{ kind: "commission", partnerKey: "sup-spring" }] });
    expect(toastMock.success).toHaveBeenCalledWith("1건의 발행 완료를 되돌렸어요. 다시 발행할 수 있어요.");
    // 다시 읽은 뒤: 봄날농원은 '발행 완료'에서 빠지고 '발행할 것'으로 · 나머지는 그대로
    await waitFor(() => expect(within(panel).queryByRole("button", { name: "봄날농원 자세히 보기" })).toBeNull());
    expect(within(panel).getAllByRole("button", { name: /발행 완료 되돌리기$/ })).toHaveLength(2);
    await waitFor(() => expect(viewCounts()).toEqual(["1건", "2장"]));

    // '발행 완료' 줄 고르기 → 되돌리기만(2)
    fireEvent.click(within(panel).getByRole("checkbox", { name: /이 쪽 모두 선택/ }));
    const doneBar = within(panel).getByRole("toolbar", { name: "고른 세금계산서" });
    expect(within(doneBar).getByText("2건")).toBeTruthy();
    expect(within(doneBar).queryByRole("button", { name: /바로빌로 발행/ })).toBeNull();
    expect(within(doneBar).getByRole("button", { name: /발행 완료 되돌리기 \(2\)/ })).toBeTruthy();

    // '발행할 것': 봄날농원 '발행 전(예전 클로브 요청)' + '다시 발행' · 고르면 발행(1) · 발행 완료로 표시(1)
    fireEvent.click(viewTab(/발행할 것/));
    const todo = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서" });
    await waitFor(() => expect(rowOf(todo, "봄날농원").querySelector(".tix-chip.is-prepared")?.textContent).toBe("발행 전(예전 클로브 요청)"));
    expect(within(rowOf(todo, "봄날농원")).getByRole("button", { name: "다시 발행" })).toBeTruthy();
    expect(within(todo).getByRole("button", { name: "2026년 11월 발행 전 1건 모두 바로빌로 발행" })).toBeTruthy();
    expect(within(todo).queryByRole("button", { name: "바다상회 자세히 보기" })).toBeNull();
    fireEvent.click(within(todo).getByRole("checkbox", { name: /전체 선택/ }));
    const bar = within(todo).getByRole("toolbar", { name: "고른 세금계산서" });
    expect(within(bar).getByText("1건")).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "고른 1건 바로빌로 발행" })).toBeTruthy();
    expect(within(bar).getByRole("button", { name: /발행 완료로 표시 \(1\)/ })).toBeTruthy();
    expect(within(bar).queryByRole("button", { name: /되돌리기/ })).toBeNull();
  });

  it("발행 완료 보기 → 이 쪽 모두 선택 → '발행 완료 되돌리기 (3)' · 승인번호가 있으면 확인 창에서 한 번 더 알림", async () => {
    const reverted = new Set<string>();
    revertApi(reverted);
    renderPage("/admin/taxInvoices?tab=purchase&view=done");
    fireEvent.click(await screen.findByRole("button", { name: "지난달 2026년 11월" }));
    const panel = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서 — 발행 완료" });
    fireEvent.click(within(panel).getByRole("checkbox", { name: /이 쪽 모두 선택/ }));
    const bar = within(panel).getByRole("toolbar", { name: "고른 세금계산서" });
    expect(within(bar).getByText("3건")).toBeTruthy();
    // 발행 완료만 골랐으니 '발행' 버튼은 없고 되돌리기만
    expect(within(bar).queryByRole("button", { name: /고른 .*건 바로빌로 발행/ })).toBeNull();
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);
    fireEvent.click(within(bar).getByRole("button", { name: /발행 완료 되돌리기 \(3\)/ }));
    const text = String((confirmSpy.mock.calls[0] as unknown[])[0]);
    expect(text).toContain("고른 3건의 '발행 완료'를 되돌릴까요?");
    expect(text).toContain("승인번호가 있는 1건은 국세청에 발행된 세금계산서예요. 다시 발행하면 같은 세금계산서가 한 번 더 나가요");
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/revert", "POST")).toHaveLength(1));
    expect((callsTo("/baljuora/admin/tax-invoices/revert", "POST")[0]!.body as { targets: unknown[] }).targets).toEqual([
      { kind: "commission", partnerKey: "sup-sea" }, { kind: "commission", partnerKey: "sup-spring" }, { kind: "commission", partnerKey: "sup-hill" }
    ]);
    expect(toastMock.success).toHaveBeenCalledWith("3건의 발행 완료를 되돌렸어요. 다시 발행할 수 있어요.");
    await waitFor(() => expect(within(panel).queryByRole("toolbar")).toBeNull());
    expect(await within(panel).findByText("2026년 11월에 발행 완료한 세금계산서가 아직 없어요.")).toBeTruthy();
    // 되돌린 뒤 바다상회의 승인번호는 '발행할 것'에서 '예전 승인'으로 흐리게(국세청 세금계산서는 그대로라는 뜻)
    fireEvent.click(viewTab(/발행할 것/));
    const todo = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서" });
    await waitFor(() => expect(within(rowOf(todo, "바다상회")).getByText("예전 승인 20261201-41000099-00000009")).toBeTruthy());
  });

  it("거래처 팝업: 발행 완료한 건은 '발행 완료 되돌리기' → 확인 → 팝업 닫히고 '발행할 것'으로", async () => {
    const reverted = new Set<string>();
    revertApi(reverted);
    renderPage("/admin/taxInvoices?tab=purchase&view=done");
    fireEvent.click(await screen.findByRole("button", { name: "지난달 2026년 11월" }));
    const panel = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서 — 발행 완료" });
    fireEvent.click(within(panel).getByRole("button", { name: "봄날농원 자세히 보기" }));
    const dialog = await screen.findByRole("dialog", { name: "봄날농원" });
    await within(dialog).findByText("이렇게 계산했어요");
    expect(within(dialog).queryByRole("button", { name: /바로빌로 발행/ })).toBeNull();
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);
    fireEvent.click(within(dialog).getByRole("button", { name: /발행 완료 되돌리기/ }));
    expect(String((confirmSpy.mock.calls[0] as unknown[])[0])).toContain("봄날농원 판매 수수료 세금계산서의 '발행 완료'를 되돌릴까요?");
    await waitFor(() => expect(callsTo("/baljuora/admin/tax-invoices/revert", "POST")[0]!.body).toEqual({ side: "purchase", month: "2026-11", targets: [{ kind: "commission", partnerKey: "sup-spring" }] }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "봄날농원" })).toBeNull());
    await waitFor(() => expect(within(panel).queryByRole("button", { name: "봄날농원 자세히 보기" })).toBeNull());
    fireEvent.click(viewTab(/발행할 것/));
    const todo = await screen.findByRole("region", { name: "2026년 11월 매입처 판매 수수료 세금계산서" });
    await waitFor(() => expect(rowOf(todo, "봄날농원").querySelector(".tix-chip.is-prepared")?.textContent).toBe("발행 전(예전 클로브 요청)"));
  });
});

// 2026-12-24 "환불을 하면 세금계산서를 발행할 이유가 없다 — (주) 두고홀딩스가 환불한 것을 세금계산서로 내면 잘못 발행":
// 발주오라 처리 전 취소·반품은 세금계산서에서 빼고, 뺀 것을 발행 칸·줄·거래처 팝업에 보여 줌 · 송금했는데 발주오라가 거절한 건은 확인 알림
describe("환불할 매출은 세금계산서에서 뺌(2026-12-24)", () => {
  function holdApi(december: unknown) {
    stubApi((url) => {
      if (url.pathname === "/api/baljuora/admin/hometax/settings") return json({ settings: SETTINGS });
      if (url.pathname === "/api/baljuora/admin/sales/summary") return json({ sync: null });
      if (url.pathname === "/api/baljuora/admin/tax-invoices/month") return json(url.searchParams.get("month") === "2026-12" ? december : salesMonth("issued"));
      if (url.pathname === "/api/baljuora/admin/tax-invoices/barobill/docs") return json(barobillDocs(url.searchParams.get("side") ?? "sales", url.searchParams.get("month") ?? ""));
      if (url.pathname === "/api/baljuora/admin/tax-invoices") return json({ ...historyList(url.searchParams), items: [], total: 0, totals: zero });
      return undefined;
    });
  }

  it("발행 칸: 처리 전 취소·반품을 뺐다는 안내(그중 환불함) · 송금했는데 발주오라가 거절한 건 확인 알림 · 그 거래처 줄에 뺀 금액", async () => {
    const december = {
      ...decemberMonth,
      refundHold: { count: 3, amount: 110500, refundedCount: 2, refundedAmount: 80500, withdrawnSentCount: 1, withdrawnSentAmount: 33000 },
      items: decemberMonth.items.map((row) => (row.partnerKey === "s-health" ? { ...row, refundHold: { count: 2, amount: 63000, refundedCount: 0, refundedAmount: 0 } } : row))
    };
    holdApi(december);
    renderPage();
    const panel = await screen.findByRole("region", { name: "2026년 12월 매출처 세금계산서·계산서" });
    const notice = panel.querySelector(".tix-refund-hold-notice") as HTMLElement;
    expect(notice.textContent).toContain("발주오라에서 아직 처리 전인 취소·반품 3건 · 110,500원은 세금계산서에서 뺐어요(그중 2건 · 80,500원은 환불 송금으로 이미 돌려줬어요). 환불하는 매출로 세금계산서를 내지 않으려는 거예요.");
    const warn = within(panel).getByText(/철회·거절된 취소·반품이/).closest(".sa-notice") as HTMLElement;
    expect(warn.className).toContain("is-warn");
    expect(warn.textContent).toContain("1건 · 33,000원 있어요. 판매가 그대로라 세금계산서에는 넣었어요.");
    const health = within(panel).getByRole("button", { name: "건강상회 자세히 보기" }).closest(".tix-group") as HTMLElement;
    expect(health.querySelector(".tix-refund-hold")?.textContent).toBe(" · 처리 전 취소·반품 2건 · 63,000원 뺌");
    const green = within(panel).getByRole("button", { name: "그린마켓 자세히 보기" }).closest(".tix-group") as HTMLElement;
    expect(green.querySelector(".tix-refund-hold")).toBeNull();
  });

  it("뺀 것이 없으면 안내도 없음", async () => {
    holdApi({ ...decemberMonth, refundHold: null });
    renderPage();
    const panel = await screen.findByRole("region", { name: "2026년 12월 매출처 세금계산서·계산서" });
    expect(panel.querySelector(".tix-refund-hold-notice")).toBeNull();
    expect(within(panel).queryByText(/철회·거절된 취소·반품이/)).toBeNull();
    expect(panel.querySelector(".tix-refund-hold")).toBeNull();
  });

  it("거래처 팝업: 처리 전 취소·반품을 뺀 줄 꼬리표(환불함) · 송금했는데 발주오라가 철회한 줄은 확인 꼬리표", async () => {
    stubApi((url) => {
      if (url.pathname !== "/api/baljuora/admin/tax-invoices/detail") return undefined;
      return json({
        ...DETAIL,
        month: "2026-12",
        days: [
          { date: "2026-12-02", amount: 66000, shippingFee: 6000, lines: [
            { kind: "taxable", name: "홍삼정 2개", orderNo: "120202", quantity: 2, netQuantity: 1, unitPrice: 33000, amount: 33000, shippingFee: 6000, shippingCharged: 3000, refundHold: { count: 1, amount: 30000, refunded: 1 } },
            { kind: "taxable", name: "홍삼정 1개", orderNo: "120203", quantity: 1, netQuantity: 1, unitPrice: 33000, amount: 33000, shippingFee: 0, refundHold: { count: 0, amount: 0, refunded: 0, withdrawnSent: 1 } },
            { kind: "taxable", name: "홍삼젤리", orderNo: "120204", quantity: 1, netQuantity: 1, unitPrice: 17000, amount: 17000, shippingFee: 0 }
          ] }
        ]
      });
    });
    render(<TaxInvoiceDetailModal side="sales" month="2026-12" partnerKey="s-tzen" busy={false} onClose={() => {}} onIssue={() => {}} onMarkIssued={() => {}} onRevert={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "티젠아이" });
    await within(dialog).findByText("날짜별 구매 내역");
    const held = within(dialog).getByText("홍삼정 2개", { exact: false, selector: ".tid-line strong" }).closest(".tid-line") as HTMLElement;
    expect(held.querySelector(".tid-tag.is-refund-hold")?.textContent).toBe("처리 전 취소·반품 30,000원 뺌 · 환불함");
    expect(held.querySelector(".tid-tag.is-refund-check")).toBeNull();
    const rejected = within(dialog).getByText("홍삼정 1개", { exact: false, selector: ".tid-line strong" }).closest(".tid-line") as HTMLElement;
    expect(rejected.querySelector(".tid-tag.is-refund-hold")).toBeNull();
    expect(rejected.querySelector(".tid-tag.is-refund-check")?.textContent).toBe("송금했는데 발주오라 철회 · 확인");
    const plain = within(dialog).getByText("홍삼젤리", { exact: false, selector: ".tid-line strong" }).closest(".tid-line") as HTMLElement;
    expect(plain.querySelector(".tid-tag")).toBeNull();
  });
});
